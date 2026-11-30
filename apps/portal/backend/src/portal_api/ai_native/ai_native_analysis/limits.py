"""Resource limits, wall alarm, network/subprocess denial, stream caps, usage.

Profile ``analysis_v1`` (guide §19.2, DX-96/DX-98): 512 MiB address space,
30 s CPU, 60 s wall, 16 MiB outputs per job, stdout/stderr tails 8 KiB each.

What this module can and cannot prove (guide §19.3): ``setrlimit`` and a
replaced ``socket.socket`` are best effort inside one process. The real
enforcement is the container/cgroup (non-root, no network namespace egress,
read-only mounts, pids/memory/CPU caps), which belongs to the deployment and
is not provable from here. Every limit reports ENFORCED, NOT_ENFORCED (the
kernel refused or ignores it, e.g. RLIMIT_AS on macOS) or SKIPPED
(``--no-rlimit``) in the result ``enforcement`` block; nothing is claimed
that was not applied.

It never kills other processes, never forks, never reads the environment
beyond proxy variables it clears.
"""

from __future__ import annotations

import io
import math
import os
import resource
import signal
import socket
import sys
import time
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any, Callable, Iterator

from .errors import Cancelled, CpuTimeout, WallTimeout

MIB = 1024 * 1024

#: Hard ceilings of profile analysis_v1. A job may ask for less, never more.
#: Field names follow S3-B1 AiNativeAnalysisJobBudgetSchema.
PROFILE_ANALYSIS_V1 = {
    "memory_bytes": 512 * MIB,
    "cpu_ms": 30_000,
    "wall_ms": 60_000,
    "output_bytes": 16 * MIB,
    "inline_rows_max": 2_000,
    "inline_bytes_max": 256 * 1024,
    "stdout_bytes": 8 * 1024,
    "stderr_bytes": 8 * 1024,
}

DEFAULT_BUDGET = dict(PROFILE_ANALYSIS_V1)

#: Grace between the cooperative wall deadline and the SIGALRM backstop.
ALARM_GRACE_MS = 250

PROXY_ENV = ("http_proxy", "https_proxy", "ftp_proxy", "all_proxy", "no_proxy",
             "HTTP_PROXY", "HTTPS_PROXY", "FTP_PROXY", "ALL_PROXY", "NO_PROXY")

ENFORCED = "ENFORCED"
NOT_ENFORCED = "NOT_ENFORCED"
SKIPPED = "SKIPPED"


@dataclass
class Budget:
    wall_ms: int = DEFAULT_BUDGET["wall_ms"]
    cpu_ms: int = DEFAULT_BUDGET["cpu_ms"]
    memory_bytes: int = DEFAULT_BUDGET["memory_bytes"]
    output_bytes: int = DEFAULT_BUDGET["output_bytes"]
    inline_rows_max: int = DEFAULT_BUDGET["inline_rows_max"]
    inline_bytes_max: int = DEFAULT_BUDGET["inline_bytes_max"]
    stdout_bytes: int = DEFAULT_BUDGET["stdout_bytes"]
    stderr_bytes: int = DEFAULT_BUDGET["stderr_bytes"]

    @classmethod
    def from_job(cls, raw: dict[str, Any] | None) -> "Budget":
        """Job budget clamped to the analysis_v1 ceilings (never raised)."""
        raw = raw or {}
        values: dict[str, int] = {}
        for key, default in DEFAULT_BUDGET.items():
            value = raw.get(key, default)
            ceiling = PROFILE_ANALYSIS_V1[key]
            values[key] = max(0, int(min(int(value), int(ceiling))))
        return cls(**values)

    def as_dict(self) -> dict[str, int]:
        return {k: getattr(self, k) for k in DEFAULT_BUDGET}


class CancelState:
    """Set by SIGTERM/SIGINT; read cooperatively by :meth:`Deadline.check`.

    The handler only records the request (it never raises), so a termination
    that arrives during JSON load, schema validation, bar parsing or artifact
    writing cannot surface as an exception inside unrelated code. Compute loops
    observe it at their next check and stop with their partial work; a request
    observed outside compute is applied to the final status (CANCELLED).
    """

    def __init__(self) -> None:
        self.requested = False
        self.signum: int | None = None

    def reset(self) -> None:
        self.requested = False
        self.signum = None


CANCEL = CancelState()


def _on_terminate(signum: int, _frame: Any) -> None:
    CANCEL.requested = True
    CANCEL.signum = signum


def install_termination_handlers() -> dict[int, Any]:
    """Install the SIGTERM/SIGINT recorders; returns the previous handlers."""
    previous: dict[int, Any] = {}
    for sig in (signal.SIGTERM, signal.SIGINT):
        try:
            previous[sig] = signal.signal(sig, _on_terminate)
        except (ValueError, OSError):  # not the main thread
            pass
    return previous


def restore_handlers(previous: dict[int, Any]) -> None:
    for sig, handler in previous.items():
        try:
            signal.signal(sig, handler)
        except (ValueError, OSError, TypeError):
            pass


class Deadline:
    """Cooperative wall/CPU deadline checked inside every computation loop.

    Clocks start when the worker process starts its job (``started_*``), so
    JSON loading counts against the wall and CPU budgets as it does for the
    control-api's own timer.
    """

    def __init__(self, wall_ms: int, cpu_ms: int, started_wall: float | None = None,
                 started_cpu: float | None = None):
        self.wall_ms = wall_ms
        self.cpu_ms = cpu_ms
        self.started_wall = time.monotonic() if started_wall is None else started_wall
        self.started_cpu = time.process_time() if started_cpu is None else started_cpu
        self._wall_end = self.started_wall + wall_ms / 1000.0
        self._cpu_end = self.started_cpu + cpu_ms / 1000.0
        self._tick = 0

    def check(self) -> None:
        if CANCEL.requested:
            raise Cancelled(f"termination signal {CANCEL.signum} received")
        self._tick += 1
        now = time.monotonic()
        if now >= self._wall_end:
            raise WallTimeout(f"wall budget {self.wall_ms} ms reached")
        # process_time is a syscall on some hosts; sample every 64 ticks.
        if self._tick % 64 == 0 and time.process_time() >= self._cpu_end:
            raise CpuTimeout(f"cpu budget {self.cpu_ms} ms reached")

    def elapsed_ms(self) -> int:
        return int(round((time.monotonic() - self.started_wall) * 1000))

    def remaining_wall_s(self) -> float:
        return max(0.0, self._wall_end - time.monotonic())


# ---------------------------------------------------------------- rlimits


def _set_limit(which: int, soft: int, hard: int | None = None) -> tuple[str, str]:
    try:
        cur_soft, cur_hard = resource.getrlimit(which)
        new_hard = cur_hard if hard is None else hard
        if cur_hard != resource.RLIM_INFINITY:
            new_hard = min(new_hard, cur_hard) if new_hard != resource.RLIM_INFINITY else cur_hard
            soft = min(soft, cur_hard)
        resource.setrlimit(which, (soft, new_hard))
        got = resource.getrlimit(which)[0]
        if got == soft:
            return ENFORCED, f"soft={soft}"
        return NOT_ENFORCED, f"requested {soft}, kernel kept {got}"
    except (ValueError, OSError) as exc:
        return NOT_ENFORCED, f"setrlimit refused: {type(exc).__name__}"


def _memory_limit(memory_bytes: int) -> tuple[str, str]:
    status, detail = _set_limit(resource.RLIMIT_AS, memory_bytes)
    if status == ENFORCED:
        if sys.platform == "darwin":
            # macOS accepts some values but does not enforce RLIMIT_AS.
            return NOT_ENFORCED, "RLIMIT_AS accepted but not enforced by darwin"
        return status, "RLIMIT_AS " + detail
    if hasattr(resource, "RLIMIT_DATA"):
        status2, detail2 = _set_limit(resource.RLIMIT_DATA, memory_bytes)
        if status2 == ENFORCED and sys.platform != "darwin":
            return ENFORCED, "RLIMIT_DATA " + detail2 + " (RLIMIT_AS " + detail + ")"
    return NOT_ENFORCED, "RLIMIT_AS " + detail + ("; darwin ignores RLIMIT_DATA" if sys.platform == "darwin" else "")


def _on_sigxcpu(_signum: int, _frame: Any) -> None:
    raise CpuTimeout("RLIMIT_CPU soft limit reached (SIGXCPU)")


def apply_rlimits(budget: Budget, enabled: bool = True) -> dict[str, dict[str, str]]:
    """Apply process rlimits for the job budget; returns the enforcement map."""
    names = ("rlimit_as", "rlimit_cpu", "rlimit_fsize", "rlimit_nofile", "rlimit_core")
    if not enabled:
        return {n: {"state": SKIPPED, "detail": "--no-rlimit"} for n in names}
    out: dict[str, dict[str, str]] = {}
    state, detail = _memory_limit(budget.memory_bytes)
    out["rlimit_as"] = {"state": state, "detail": detail}
    cpu_soft = int(math.ceil(budget.cpu_ms / 1000.0)) + 1  # backstop after cooperative check
    try:
        signal.signal(signal.SIGXCPU, _on_sigxcpu)
    except (ValueError, OSError, AttributeError):  # not main thread / unsupported
        pass
    state, detail = _set_limit(resource.RLIMIT_CPU, cpu_soft, cpu_soft + 2)
    out["rlimit_cpu"] = {"state": state, "detail": detail}
    try:
        signal.signal(signal.SIGXFSZ, signal.SIG_IGN)  # EFBIG instead of a kill
    except (ValueError, OSError, AttributeError):
        pass
    state, detail = _set_limit(resource.RLIMIT_FSIZE, budget.output_bytes + 4 * MIB)
    out["rlimit_fsize"] = {"state": state, "detail": detail}
    state, detail = _set_limit(resource.RLIMIT_NOFILE, 256)
    out["rlimit_nofile"] = {"state": state, "detail": detail}
    state, detail = _set_limit(resource.RLIMIT_CORE, 0, 0)
    out["rlimit_core"] = {"state": state, "detail": detail}
    return out


def enforcement_line(enf: dict[str, dict[str, str]]) -> str:
    """One stderr line naming every limit and its state (the S3-B1 result has no field for it)."""
    parts = [f"{name}={v['state']}" for name, v in sorted(enf.items())]
    return "limits: " + " ".join(parts)


# ------------------------------------------------------------- wall alarm


def _on_alarm(_signum: int, _frame: Any) -> None:
    raise WallTimeout("wall alarm (SIGALRM backstop)")


def install_wall_alarm(seconds: float) -> dict[str, str]:
    try:
        signal.signal(signal.SIGALRM, _on_alarm)
        signal.setitimer(signal.ITIMER_REAL, max(0.001, seconds))
        return {"state": ENFORCED, "detail": f"ITIMER_REAL {seconds:.3f} s"}
    except (ValueError, OSError, AttributeError) as exc:
        return {"state": NOT_ENFORCED, "detail": f"alarm unavailable: {type(exc).__name__}"}


def clear_wall_alarm() -> None:
    try:
        signal.setitimer(signal.ITIMER_REAL, 0)
    except (ValueError, OSError, AttributeError):
        pass


# ----------------------------------------------------- network/subprocess


class NetworkDenied(OSError):
    pass


def _deny(*_a: Any, **_k: Any) -> Any:
    raise NetworkDenied("network access is denied in the analysis worker")


def _deny_proc(*_a: Any, **_k: Any) -> Any:
    raise PermissionError("subprocess creation is denied in the analysis worker")


@contextmanager
def sandboxed_process() -> Iterator[dict[str, dict[str, str]]]:
    """Replace socket/subprocess entry points with raising stubs; restore on exit."""
    saved: list[tuple[Any, str, Any]] = []

    def patch(obj: Any, name: str, repl: Callable[..., Any]) -> None:
        if hasattr(obj, name):
            saved.append((obj, name, getattr(obj, name)))
            setattr(obj, name, repl)

    for name in ("socket", "create_connection", "create_server", "getaddrinfo", "socketpair", "fromfd", "gethostbyname"):
        patch(socket, name, _deny)
    import subprocess  # noqa: PLC0415 - imported only to disable it

    for name in ("Popen", "run", "call", "check_call", "check_output", "getoutput", "getstatusoutput"):
        patch(subprocess, name, _deny_proc)
    for name in ("system", "popen", "fork", "forkpty", "execv", "execve", "execvp", "execvpe", "execl", "execle",
                 "execlp", "execlpe", "spawnv", "spawnve", "spawnvp", "spawnvpe", "posix_spawn", "posix_spawnp"):
        patch(os, name, _deny_proc)
    saved_env = {k: os.environ.pop(k) for k in PROXY_ENV if k in os.environ}
    try:
        yield {
            "network": {"state": ENFORCED, "detail": "socket entry points replaced in-process; container egress policy NOT_PROVEN here"},
            "subprocess": {"state": ENFORCED, "detail": "os/subprocess spawn entry points replaced in-process"},
        }
    finally:
        for obj, name, orig in reversed(saved):
            setattr(obj, name, orig)
        os.environ.update(saved_env)


# ------------------------------------------------------------ stream caps


class TailBuffer(io.TextIOBase):
    """Keeps only the last ``cap`` bytes (UTF-8) written; counts the rest."""

    def __init__(self, cap: int):
        self.cap = cap
        self._buf = bytearray()
        self.total = 0

    def writable(self) -> bool:
        return True

    def write(self, s: str) -> int:
        data = s.encode("utf-8", "replace")
        self.total += len(data)
        self._buf.extend(data)
        if len(self._buf) > self.cap:
            del self._buf[: len(self._buf) - self.cap]
        return len(s)

    def tail(self) -> str:
        return bytes(self._buf).decode("utf-8", "ignore")

    @property
    def truncated(self) -> bool:
        return self.total > self.cap


@contextmanager
def captured_streams(stdout_cap: int, stderr_cap: int) -> Iterator[tuple[TailBuffer, TailBuffer]]:
    out, err = TailBuffer(stdout_cap), TailBuffer(stderr_cap)
    old_out, old_err = sys.stdout, sys.stderr
    sys.stdout, sys.stderr = out, err  # type: ignore[assignment]
    try:
        yield out, err
    finally:
        sys.stdout, sys.stderr = old_out, old_err


# ------------------------------------------------------------------ usage


def rss_peak_bytes() -> int:
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    # Linux reports KiB, darwin reports bytes.
    return int(peak if sys.platform == "darwin" else peak * 1024)


def cpu_ms_self() -> int:
    ru = resource.getrusage(resource.RUSAGE_SELF)
    return int(round((ru.ru_utime + ru.ru_stime) * 1000))


@dataclass
class IoCounter:
    read_bytes: int = 0
    write_bytes: int = 0
    notes: list[str] = field(default_factory=list)


def usage_block(deadline: Deadline, io_counter: IoCounter) -> dict[str, Any]:
    return {
        "elapsed_ms": deadline.elapsed_ms(),
        "cpu_ms": cpu_ms_self(),
        "rss_peak_bytes": rss_peak_bytes(),
        "io_read_bytes": io_counter.read_bytes,
        "io_write_bytes": io_counter.write_bytes,
    }
