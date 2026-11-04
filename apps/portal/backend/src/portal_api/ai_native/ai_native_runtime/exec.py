"""CLI: run one worker launcher inside its sandbox profile, in this process.

    python3 -I -B <worker_dir>/sandbox_exec.py --profile analysis_v1 --job-dir DIR \
        [--extra-writable DIR] -- <worker_dir>/worker.py --job ... --out ... --artifact-dir ...

Order (``sandbox.py``): identity (drop root or refuse) → ``RLIMIT_NPROC`` /
``RLIMIT_CORE`` → umask 077 → the audit guard (writes only under the job
directory) → the launcher runs in this same process (``runpy``), so the
guard and the limits hold for every line of it. When the launcher wrote a
result file (``--out``) whose ``enforcement`` record exists, this module adds
its own keys (``non_root``, ``rlimit_nproc``, ``egress_guard``,
``fs_write_guard``, ``spawn_guard``) and rewrites it atomically inside the
job directory; the worker's own keys are never changed.

Exit codes: the launcher's own code; ``2`` command-line error; ``5`` the
sandbox refused to start (still root, unknown profile, launcher outside the
worker directory) — nothing ran.
"""

from __future__ import annotations

import argparse
import json
import os
import runpy
import sys
from pathlib import Path
from typing import Any

from . import sandbox

WORKER_DIR = Path(__file__).resolve().parent.parent
EXIT_REFUSED = 5


def _parse(argv: list[str]) -> tuple[argparse.Namespace, list[str]]:
    if "--" not in argv:
        raise SystemExit(2)
    split = argv.index("--")
    parser = argparse.ArgumentParser(prog="sandbox_exec.py", add_help=False)
    parser.add_argument("--profile", required=True)
    parser.add_argument("--job-dir", required=True)
    parser.add_argument("--extra-writable", action="append", default=[])
    try:
        args = parser.parse_args(argv[:split])
    except SystemExit:
        raise SystemExit(2) from None
    target = argv[split + 1:]
    if not target:
        raise SystemExit(2)
    return args, target


def _out_file(target_args: list[str]) -> Path | None:
    for index, value in enumerate(target_args):
        if value == "--out" and index + 1 < len(target_args):
            return Path(target_args[index + 1])
    return None


def _merge_into_result(out: Path | None, entries: dict[str, dict[str, str]]) -> None:
    if out is None or not out.is_file():
        return
    try:
        result: dict[str, Any] = json.loads(out.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    if not isinstance(result, dict) or not sandbox.merge_enforcement(result, entries):
        return
    tmp = out.with_name(out.name + ".sandbox.tmp")
    tmp.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    os.replace(tmp, out)


def enter(profile_name: str, job_dir: Path, extra_writable: list[str] | tuple[str, ...] = ()) -> dict[str, dict[str, str]]:
    """Apply one profile to this process (identity, process limits, umask, audit guard); returns the enforcement entries."""
    profiles = sandbox.load_profiles()
    if profile_name not in profiles:
        raise sandbox.SandboxRefused(f"unknown profile {profile_name!r}")
    profile = profiles[profile_name]
    if not job_dir.is_dir():
        raise sandbox.SandboxRefused("the job directory does not exist")
    entries: dict[str, dict[str, str]] = {"non_root": sandbox.apply_identity(profile)}
    entries.update(sandbox.apply_process_limits(profile))
    os.umask(0o077)
    entries.update(sandbox.install_guard([job_dir, *extra_writable]))
    return entries


def main(argv: list[str] | None = None) -> int:
    try:
        args, target = _parse(list(sys.argv[1:] if argv is None else argv))
    except SystemExit as exc:
        return int(exc.code or 2)
    job_dir = Path(args.job_dir).resolve()
    launcher = Path(target[0]).resolve()
    try:
        launchers = {profile.launcher for profile in sandbox.load_profiles().values()}
        if launcher.parent != WORKER_DIR or launcher.name not in launchers:
            raise sandbox.SandboxRefused("the launcher is not a worker launcher of this directory")
        entries = enter(args.profile, job_dir, args.extra_writable)
    except sandbox.SandboxRefused as exc:
        print(f"sandbox refused: {exc}", file=sys.stderr)
        return EXIT_REFUSED
    print("sandbox: " + " ".join(f"{name}={value['state']}" for name, value in sorted(entries.items())), file=sys.stderr)
    sys.argv = [str(launcher), *target[1:]]
    code = 0
    try:
        runpy.run_path(str(launcher), run_name="__main__")
    except SystemExit as exc:
        code = exc.code if isinstance(exc.code, int) else (0 if exc.code is None else 1)
    _merge_into_result(_out_file(target[1:]), entries)
    return code


__all__ = ["EXIT_REFUSED", "WORKER_DIR", "enter", "main"]
