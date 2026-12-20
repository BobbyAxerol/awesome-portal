"""Worker side of the control-api file staging transport (S11-B3, BR-36 / F6-01, F14-04).

The control-api side is ``apps/control-api/src/ai-native/analysis/file-transport.ts``;
both read the same layout under ``<root>/transport/`` and the same bounds
(``LIMITS``, kept equal by a control-api spec):

* ``workers/<worker>.json`` — this worker's heartbeat, rewritten at every
  loop step (the control-api accepts jobs only while one is fresh, 30 s);
* ``jobs/<attempt>.json`` → ``claims/<attempt>.json`` — a job is claimed by
  an atomic rename, so two workers never run the same attempt;
* ``running/<attempt>.json`` — written once the OS confirmed the spawn;
* ``results/<attempt>.json`` — written when the process ended: exit code,
  wall kill, cancel reason, stderr tail (8 KiB). The worker's own result
  document is the staged ``--out`` file the envelope names;
* ``cancel/<attempt>.json`` — read before the spawn and every 100 ms while
  the process runs: SIGTERM to its process group, SIGKILL 2 s later.

A4-D (QA-07): every marker carries the worker id and the envelope's
``claim_epoch`` (absent = 1). When the control-api took a claim over from a
replica whose heartbeat went stale it offers the attempt again with the next
epoch, a result path ``result.e<n>.json`` and markers named
``<attempt>.e<n>.json``; the control-api admits a result only for the epoch
its claim ledger says this worker holds (a superseded replica's late result is
refused there, not here). The worker id is ``--worker-id``, else the
``WORKER_INSTANCE_ID`` environment value, else ``wk-<hostname>-<boot>``, so
two replicas, and one container before and after a restart, never share one.

The process is ``<python> -I -B sandbox_exec.py --profile <subject's
profile> --job-dir <attempt dir> -- worker.py|preview.py --job … --out …
--artifact-dir …`` with an empty environment except PATH / locale / hash
seed (no proxy, no credential), its own session and process group, killed at
``wall_ms + kill_grace_ms`` (profile, default 10 s).

What it never does: run a job whose envelope names a path outside the root
or an unknown subject, delete a file of the control-api, write anything but
its markers, the heartbeat and the staged files of the attempt, or retry a
job by itself (a job the worker could not run gets a result marker and the
control-api decides).
"""

from __future__ import annotations

import argparse
import json
import os
import re
import signal
import socket
import subprocess
import sys
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

from . import sandbox

#: The bounds of ``file-transport.ts`` ``FILE_TRANSPORT_LIMITS`` (same numbers, checked by the control-api spec).
LIMITS = {
    "maxPendingJobs": 64,
    "maxJobBytes": 33_554_432,
    "maxMarkerBytes": 16_384,
    "heartbeatFreshMs": 30_000,
    "maxScanFiles": 256,
}
DIRS = ("jobs", "claims", "running", "results", "acked", "cancel", "workers", "tmp")
JOB_SCHEMA = "ai_native.transport_job.v1"
RUNNING_SCHEMA = "ai_native.transport_running.v1"
RESULT_SCHEMA = "ai_native.transport_result.v1"
CANCEL_SCHEMA = "ai_native.transport_cancel.v1"
WORKER_SCHEMA = "ai_native.transport_worker.v1"
TAIL_BYTES = 8 * 1024

ATTEMPT_FILE = re.compile(r"^(ana_[a-z2-7]{20})\.json$")
REASON = re.compile(r"^[A-Z][A-Z0-9_]{2,159}$")
WORKER_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$")
WORKER_DIR = Path(__file__).resolve().parent.parent
#: A4-D: claim epochs 1 … 9 (the control-api offers at most 3).
MAX_CLAIM_EPOCH = 9


def default_worker_id() -> str:
    """``WORKER_INSTANCE_ID`` when it is a valid id, else ``wk-<hostname>-<6 hex of this boot>`` (a restart is a new instance)."""
    configured = os.environ.get("WORKER_INSTANCE_ID", "")
    if WORKER_ID.match(configured):
        return configured
    host = re.sub(r"[^A-Za-z0-9_.-]", "-", socket.gethostname())[:40].strip("-.") or "host"
    return f"wk-{host}-{uuid.uuid4().hex[:6]}"


def marker_name(attempt_id: str, epoch: int) -> str:
    """The marker file of an attempt's claim epoch (epoch 1 keeps the S11 name)."""
    return f"{attempt_id}.json" if epoch == 1 else f"{attempt_id}.e{epoch}.json"


def now_ms() -> int:
    return int(time.time() * 1000)


@dataclass
class Layout:
    root: Path

    @property
    def dir(self) -> Path:
        return self.root / "transport"

    def path(self, name: str, attempt_id: str | None = None, epoch: int = 1) -> Path:
        base = self.dir / name
        return base if attempt_id is None else base / marker_name(attempt_id, epoch)

    def ensure(self) -> None:
        for name in DIRS:
            (self.dir / name).mkdir(parents=True, exist_ok=True)

    def inside(self, relative: str) -> Path:
        """A root-relative path of an envelope; anything that leaves the root raises."""
        full = (self.root / relative).resolve()
        root = self.root.resolve()
        if full != root and root not in full.parents:
            raise ValueError("path outside the root")
        return full

    def write_json(self, target: Path, body: dict[str, Any]) -> None:
        tmp = self.dir / "tmp" / f"{os.getpid()}.{uuid.uuid4().hex}.tmp"
        tmp.write_text(json.dumps(body, ensure_ascii=True, separators=(",", ":")), encoding="utf-8")
        os.replace(tmp, target)

    def read_json(self, target: Path) -> dict[str, Any] | None:
        try:
            if not target.is_file() or target.stat().st_size > LIMITS["maxMarkerBytes"]:
                return None
            body = json.loads(target.read_text(encoding="utf-8"))
            return body if isinstance(body, dict) else None
        except (OSError, ValueError):
            return None

    def listed(self, name: str) -> list[str]:
        base = self.dir / name
        if not base.is_dir():
            return []
        return sorted(entry for entry in os.listdir(base) if ATTEMPT_FILE.match(entry))[: LIMITS["maxScanFiles"]]


@dataclass
class Envelope:
    subject: str
    analysis_id: str
    attempt_id: str
    fencing_token: int
    wall_ms: int
    job_file: Path
    out_file: Path
    artifact_dir: Path
    attempt_dir: Path
    claim_epoch: int = 1


def parse_envelope(layout: Layout, body: dict[str, Any] | None, attempt_id: str, profiles: dict[str, sandbox.Profile]) -> Envelope:
    """Validate a claimed envelope: schema, ids, subject with a profile, paths inside the root under the attempt's staging dir."""
    if not body or body.get("schema_version") != JOB_SCHEMA or body.get("attempt_id") != attempt_id:
        raise ValueError("envelope: unexpected document")
    analysis_id = body.get("analysis_id")
    if not isinstance(analysis_id, str) or not re.match(r"^an_[a-z2-7]{20}$", analysis_id):
        raise ValueError("envelope: analysis id")
    subject = body.get("subject")
    if not any(profile.subject == subject for profile in profiles.values()):
        raise ValueError("envelope: unknown subject")
    fencing, wall = body.get("fencing_token"), body.get("wall_ms")
    if not isinstance(fencing, int) or fencing < 1 or not isinstance(wall, int) or not 1 <= wall <= 600_000:
        raise ValueError("envelope: fencing token or wall budget")
    epoch = body.get("claim_epoch", 1)
    if not isinstance(epoch, int) or isinstance(epoch, bool) or not 1 <= epoch <= MAX_CLAIM_EPOCH:
        raise ValueError("envelope: claim epoch")
    attempt_dir = layout.inside(f"staging/{analysis_id}/{attempt_id}")
    paths = {key: layout.inside(str(body.get(key, ""))) for key in ("job_file", "out_file", "artifact_dir")}
    for path in paths.values():
        if path != attempt_dir and attempt_dir not in path.parents:
            raise ValueError("envelope: a path outside the attempt's staging directory")
    if not paths["job_file"].is_file() or paths["job_file"].stat().st_size > LIMITS["maxJobBytes"]:
        raise ValueError("envelope: job file missing or too large")
    return Envelope(subject=str(subject), analysis_id=analysis_id, attempt_id=attempt_id, fencing_token=fencing, wall_ms=wall,
                    job_file=paths["job_file"], out_file=paths["out_file"], artifact_dir=paths["artifact_dir"], attempt_dir=attempt_dir,
                    claim_epoch=epoch)


@dataclass
class Options:
    root: Path
    python: str = "python3"
    preview_python: str = ""
    worker_id: str = field(default_factory=default_worker_id)
    poll_s: float = 0.1
    idle_s: float = 0.5
    kill_grace_ms: int | None = None  # tests; None → the profile's
    sigkill_after_ms: int | None = None


class TransportWorker:
    def __init__(self, options: Options, clock: Callable[[], int] = now_ms):
        if not WORKER_ID.match(options.worker_id):
            raise ValueError("worker id")
        self.options = options
        self.layout = Layout(options.root)
        self.clock = clock
        self.profiles = sandbox.load_profiles()

    def heartbeat(self) -> None:
        self.layout.ensure()
        self.layout.write_json(self.layout.dir / "workers" / f"{self.options.worker_id}.json",
                               {"schema_version": WORKER_SCHEMA, "worker_id": self.options.worker_id, "at_utc_ms": self.clock(),
                                "profiles": sorted(self.profiles)})

    def claim_next(self) -> str | None:
        """The oldest job this worker could rename into ``claims/`` (another worker may win a race: skipped)."""
        for name in self.layout.listed("jobs"):
            try:
                os.rename(self.layout.dir / "jobs" / name, self.layout.dir / "claims" / name)
            except FileNotFoundError:
                continue
            return name[:-5]
        return None

    def cancel_reason(self, attempt_id: str) -> str | None:
        body = self.layout.read_json(self.layout.path("cancel", attempt_id))
        if body and body.get("schema_version") == CANCEL_SCHEMA and body.get("attempt_id") == attempt_id:
            reason = body.get("reason_code")
            return reason if isinstance(reason, str) and REASON.match(reason) else "USER_CANCELLED"
        return None

    def _result(self, attempt_id: str, exit_code: int | None, killed: bool, cancel_reason: str | None, stderr_tail: str, epoch: int = 1) -> None:
        self.layout.write_json(self.layout.path("results", attempt_id, epoch), {
            "schema_version": RESULT_SCHEMA, "attempt_id": attempt_id, "exit_code": exit_code, "killed": killed,
            "cancel_reason": cancel_reason, "stderr_tail": stderr_tail[-TAIL_BYTES:], "worker_id": self.options.worker_id, "at_utc_ms": self.clock(),
            "claim_epoch": epoch,
        })

    def command(self, envelope: Envelope) -> tuple[list[str], sandbox.Profile]:
        profile = sandbox.profile_for_subject(envelope.subject, self.profiles)
        python = self.options.preview_python if profile.name == "preview_v1" and self.options.preview_python else self.options.python
        return [python, "-I", "-B", str(WORKER_DIR / "sandbox_exec.py"), "--profile", profile.name, "--job-dir", str(envelope.attempt_dir), "--",
                str(WORKER_DIR / profile.launcher), "--job", str(envelope.job_file), "--out", str(envelope.out_file),
                "--artifact-dir", str(envelope.artifact_dir)], profile

    def run_claimed(self, attempt_id: str) -> None:
        """Run one claimed attempt to its result marker (never raises for a bad job: it gets a result marker)."""
        body = self.layout.read_json(self.layout.path("claims", attempt_id))
        raw_epoch = body.get("claim_epoch", 1) if body else 1
        offered = raw_epoch if isinstance(raw_epoch, int) and not isinstance(raw_epoch, bool) and 1 <= raw_epoch <= MAX_CLAIM_EPOCH else 1
        try:
            envelope = parse_envelope(self.layout, body, attempt_id, self.profiles)
        except ValueError as exc:
            self._result(attempt_id, None, False, None, f"transport: job refused ({exc})", offered)
            return
        epoch = envelope.claim_epoch
        reason = self.cancel_reason(attempt_id)
        if reason is not None:
            self._result(attempt_id, None, False, reason, "transport: cancelled before it started", epoch)
            return
        argv, profile = self.command(envelope)
        envelope.artifact_dir.mkdir(parents=True, exist_ok=True)
        stderr_path = envelope.attempt_dir / "stderr.log"
        env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8", "PYTHONDONTWRITEBYTECODE": "1", "PYTHONHASHSEED": "0"}
        if os.environ.get("LD_LIBRARY_PATH"):
            env["LD_LIBRARY_PATH"] = os.environ["LD_LIBRARY_PATH"]
        with open(stderr_path, "wb") as stderr:
            try:
                process = subprocess.Popen(argv, cwd=str(WORKER_DIR), env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=stderr,
                                           start_new_session=True)
            except OSError as exc:
                self._result(attempt_id, None, False, None, f"transport: spawn failed ({type(exc).__name__})", epoch)
                return
            self.layout.write_json(self.layout.path("running", attempt_id, epoch), {"schema_version": RUNNING_SCHEMA, "attempt_id": attempt_id,
                                                                                     "worker_id": self.options.worker_id, "at_utc_ms": self.clock(),
                                                                                     "claim_epoch": epoch})
            grace = profile.kill_grace_ms if self.options.kill_grace_ms is None else self.options.kill_grace_ms
            after = profile.sigkill_after_ms if self.options.sigkill_after_ms is None else self.options.sigkill_after_ms
            deadline = time.monotonic() + (envelope.wall_ms + grace) / 1000.0
            killed, cancel, term_at, last_beat = False, None, None, time.monotonic()
            while process.poll() is None:
                time.sleep(self.options.poll_s)
                if time.monotonic() - last_beat >= 5.0:
                    self.heartbeat()
                    last_beat = time.monotonic()
                if term_at is None:
                    cancel = self.cancel_reason(attempt_id)
                    if cancel is not None or time.monotonic() >= deadline:
                        killed = cancel is None
                        self._signal(process, signal.SIGTERM)
                        term_at = time.monotonic()
                elif time.monotonic() - term_at >= after / 1000.0:
                    self._signal(process, signal.SIGKILL)
            code = process.returncode
        tail = stderr_path.read_bytes()[-TAIL_BYTES:].decode("utf-8", "ignore") if stderr_path.is_file() else ""
        self._result(attempt_id, code if code is not None and code >= 0 else None, killed, cancel, tail, epoch)

    @staticmethod
    def _signal(process: subprocess.Popen[bytes], signum: int) -> None:
        try:
            os.killpg(process.pid, signum)
        except (ProcessLookupError, PermissionError):
            pass

    def loop(self, once: bool = False, max_jobs: int | None = None) -> int:
        done = 0
        while max_jobs is None or done < max_jobs:
            self.heartbeat()
            attempt_id = self.claim_next()
            if attempt_id is None:
                if once:
                    break
                time.sleep(self.options.idle_s)
                continue
            self.run_claimed(attempt_id)
            done += 1
            if once:
                break
        return done


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="transport_worker.py")
    parser.add_argument("--root", required=True)
    parser.add_argument("--python", default="python3")
    parser.add_argument("--preview-python", default="")
    parser.add_argument("--worker-id", default=None)
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--max-jobs", type=int, default=None)
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:
        return int(exc.code or 2)
    root = Path(args.root).resolve()
    if not root.is_dir():
        print("transport: --root is not a directory", file=sys.stderr)
        return 2
    options = Options(root=root, python=args.python, preview_python=args.preview_python)
    if args.worker_id:
        options.worker_id = args.worker_id
    try:
        worker = TransportWorker(options)
    except ValueError as exc:
        print(f"transport: {exc}", file=sys.stderr)
        return 2
    worker.loop(once=args.once, max_jobs=args.max_jobs)
    return 0


__all__ = ["DIRS", "LIMITS", "Envelope", "Layout", "Options", "TransportWorker", "default_worker_id", "main", "marker_name", "parse_envelope"]
