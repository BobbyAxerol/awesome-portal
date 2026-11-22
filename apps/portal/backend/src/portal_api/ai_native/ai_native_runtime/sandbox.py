"""Sandbox profile of one AI Native worker process (BR-38 / BR-46 / F6-10, BR-53).

``config/sandbox.json`` names, per subject, what a worker process may use:
a non-root uid, no egress, read-only mounts except the job directory, at most
``pids_max`` processes of its uid, memory / CPU / wall / output caps. This
module applies what one process on this host can apply and reports each
limit with the result's enforcement vocabulary (ENFORCED / BEST_EFFORT /
NOT_ENFORCED / NOT_APPLICABLE):

* identity — started as root, the process drops to ``run_as_uid`` /
  ``run_as_gid`` (groups cleared) before anything else runs, and refuses to
  continue as root when the drop fails; started non-root it already is.
* ``RLIMIT_NPROC`` = ``pids_max`` (no new process: a fork bomb fails at its
  first fork), ``RLIMIT_CORE`` = 0. Memory, CPU, file size and descriptors
  stay with the worker's own ``limits.apply_rlimits`` (S3, unchanged).
* an audit guard (``sys.addaudithook``, which cannot be removed once added):
  socket creation / connect / bind / name resolution, process creation
  (``os.fork``, ``os.exec``, ``os.posix_spawn``, ``os.system``,
  ``subprocess.Popen``, ...), native library loading (``ctypes.dlopen``) and
  any write, rename, remove, link or mode change outside the writable roots
  raise ``PermissionError`` before the system call. It is in-process, hence
  BEST_EFFORT: the container's network namespace and read-only mounts are
  the real enforcement and stay NOT_PROVEN without a container runtime.

What it never does: kill another process, read the environment beyond what
it clears, widen a limit the worker set, or claim a limit it did not apply.
"""

from __future__ import annotations

import json
import os
import resource
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Iterable

CONFIG_PATH = Path(__file__).resolve().parent / "config" / "sandbox.json"
PROFILES_SCHEMA = "ai_native.sandbox_profiles.v1"

ENFORCED = "ENFORCED"
BEST_EFFORT = "BEST_EFFORT"
NOT_ENFORCED = "NOT_ENFORCED"
NOT_APPLICABLE = "NOT_APPLICABLE"

#: Keys this module adds to a result's ``enforcement`` record (the worker's own keys are kept as written).
ENFORCEMENT_KEYS = ("non_root", "rlimit_nproc", "egress_guard", "fs_write_guard", "spawn_guard")

_INT_FIELDS = ("run_as_uid", "run_as_gid", "pids_max", "memory_bytes", "cpu_ms", "wall_ms", "output_bytes", "nofile_max",
               "kill_grace_ms", "sigkill_after_ms")


class SandboxRefused(RuntimeError):
    """The process cannot be made safe enough to run the job (e.g. still root after the drop)."""


@dataclass(frozen=True)
class Profile:
    name: str
    subject: str
    launcher: str
    run_as_uid: int
    run_as_gid: int
    egress: str
    read_only_mounts: tuple[str, ...]
    writable_mounts: tuple[str, ...]
    pids_max: int
    memory_bytes: int
    cpu_ms: int
    wall_ms: int
    output_bytes: int
    nofile_max: int
    kill_grace_ms: int
    sigkill_after_ms: int


def load_profiles(path: Path | None = None) -> dict[str, Profile]:
    """Every profile of the config file, validated (closed fields, positive integers, egress NONE)."""
    raw = json.loads((path or CONFIG_PATH).read_text(encoding="utf-8"))
    if raw.get("schema_version") != PROFILES_SCHEMA or not isinstance(raw.get("profiles"), dict):
        raise ValueError("sandbox profiles: unexpected document")
    out: dict[str, Profile] = {}
    for name, body in raw["profiles"].items():
        if not isinstance(body, dict):
            raise ValueError(f"sandbox profile {name}: not an object")
        for key in _INT_FIELDS:
            if not isinstance(body.get(key), int) or isinstance(body.get(key), bool) or body[key] < 0:
                raise ValueError(f"sandbox profile {name}: {key} must be a non-negative integer")
        if body.get("egress") != "NONE":
            raise ValueError(f"sandbox profile {name}: egress must be NONE")
        if body.get("run_as_uid") == 0 or body.get("run_as_gid") == 0:
            raise ValueError(f"sandbox profile {name}: never root")
        out[name] = Profile(
            name=name, subject=str(body["subject"]), launcher=str(body["launcher"]), egress="NONE",
            read_only_mounts=tuple(str(item) for item in body.get("read_only_mounts", [])),
            writable_mounts=tuple(str(item) for item in body.get("writable_mounts", [])),
            **{key: int(body[key]) for key in _INT_FIELDS},
        )
    return out


def profile_for_subject(subject: str, profiles: dict[str, Profile] | None = None) -> Profile:
    for profile in (profiles or load_profiles()).values():
        if profile.subject == subject:
            return profile
    raise ValueError(f"no sandbox profile for subject {subject!r}")


# ------------------------------------------------------------------ identity


def plan_identity(euid: int, profile: Profile) -> tuple[str, str]:
    """What the identity step does for this euid: ``("DROP", …)`` as root, ``("KEEP", …)`` otherwise (pure; tested)."""
    if euid == 0:
        return "DROP", f"root → uid {profile.run_as_uid} gid {profile.run_as_gid}"
    return "KEEP", f"already non-root (uid {euid})"


def apply_identity(profile: Profile, *, geteuid: Callable[[], int] = os.geteuid,
                   setgroups: Callable[[list[int]], None] | None = None,
                   setgid: Callable[[int], None] | None = None,
                   setuid: Callable[[int], None] | None = None) -> dict[str, str]:
    """Drop root to the profile identity; raise ``SandboxRefused`` when the process would stay root."""
    action, detail = plan_identity(geteuid(), profile)
    if action == "KEEP":
        return {"state": ENFORCED, "detail": detail}
    try:
        (setgroups or os.setgroups)([])
        (setgid or os.setgid)(profile.run_as_gid)
        (setuid or os.setuid)(profile.run_as_uid)
    except (OSError, AttributeError) as exc:
        raise SandboxRefused(f"could not drop root: {type(exc).__name__}") from exc
    if geteuid() == 0:
        raise SandboxRefused("still root after the identity drop")
    return {"state": ENFORCED, "detail": detail}


# ------------------------------------------------------------------- rlimits


def _lower(which: int, soft: int) -> dict[str, str]:
    try:
        cur_soft, cur_hard = resource.getrlimit(which)
        target = soft if cur_hard == resource.RLIM_INFINITY else min(soft, cur_hard)
        if cur_soft != resource.RLIM_INFINITY and cur_soft < target:
            target = cur_soft  # never widen
        resource.setrlimit(which, (target, cur_hard))
        got = resource.getrlimit(which)[0]
        return {"state": ENFORCED if got == target else NOT_ENFORCED, "detail": f"soft={got}"}
    except (ValueError, OSError) as exc:
        return {"state": NOT_ENFORCED, "detail": f"setrlimit refused: {type(exc).__name__}"}


def apply_process_limits(profile: Profile) -> dict[str, dict[str, str]]:
    """``RLIMIT_NPROC`` (pids) and ``RLIMIT_CORE``; the worker applies memory / CPU / fsize / nofile itself."""
    out = {"rlimit_nproc": _lower(resource.RLIMIT_NPROC, profile.pids_max) if hasattr(resource, "RLIMIT_NPROC")
           else {"state": NOT_ENFORCED, "detail": "RLIMIT_NPROC unavailable"}}
    _lower(resource.RLIMIT_CORE, 0)
    return out


# --------------------------------------------------------------- audit guard

_SPAWN_EVENTS = frozenset({
    "os.fork", "os.forkpty", "os.exec", "os.posix_spawn", "os.spawn", "os.system", "os.startfile", "os.kill", "os.killpg",
    "subprocess.Popen", "pty.spawn",
})
_NETWORK_EVENTS = frozenset({
    "socket.__new__", "socket.connect", "socket.bind", "socket.getaddrinfo", "socket.gethostbyname", "socket.gethostbyaddr",
    "socket.gethostname", "socket.getnameinfo", "socket.sendmsg", "socket.sendto", "socket.sethostname",
})
_NATIVE_EVENTS = frozenset({"ctypes.dlopen", "ctypes.dlsym", "ctypes.addressof", "ctypes.call_function"})
#: Path events and the argument positions that name a written path.
_PATH_EVENTS: dict[str, tuple[int, ...]] = {
    "os.rename": (0, 1), "os.remove": (0,), "os.rmdir": (0,), "os.mkdir": (0,), "os.symlink": (0, 1), "os.link": (0, 1),
    "os.truncate": (0,), "os.chmod": (0,), "os.chown": (0,), "os.utime": (0,), "os.chflags": (0,), "os.lchflags": (0,),
    "os.setxattr": (0,), "os.removexattr": (0,), "shutil.rmtree": (0,), "shutil.move": (0, 1), "shutil.copyfile": (1,),
    "shutil.copytree": (1,), "os.mkfifo": (0,), "os.mknod": (0,),
}
_WRITE_FLAGS = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND


def _is_write(mode: Any, flags: Any) -> bool:
    if isinstance(mode, str) and any(ch in mode for ch in "wax+"):
        return True
    return isinstance(flags, int) and flags >= 0 and bool(flags & _WRITE_FLAGS)


def _resolved(path: Any) -> Path | None:
    if isinstance(path, bytes):
        path = os.fsdecode(path)
    if not isinstance(path, (str, os.PathLike)):
        return None  # a descriptor: opened earlier, already checked
    candidate = Path(os.fspath(path))
    if not candidate.is_absolute():
        candidate = Path(os.getcwd()) / candidate
    parent = candidate.parent
    try:
        return Path(os.path.realpath(parent)) / candidate.name
    except OSError:
        return candidate


def _inside(path: Path, roots: Iterable[Path]) -> bool:
    return any(path == root or root in path.parents for root in roots)


@dataclass
class GuardState:
    installed: bool = False
    refused: int = 0


GUARD = GuardState()


def install_guard(writable_roots: Iterable[str | Path], *, deny_network: bool = True, deny_spawn: bool = True,
                  deny_native: bool = True) -> dict[str, dict[str, str]]:
    """Install the audit guard once per process (it can never be removed); returns its enforcement entries."""
    roots = tuple(Path(os.path.realpath(root)) for root in writable_roots)
    if GUARD.installed:
        raise SandboxRefused("the audit guard is already installed in this process")

    def refuse(event: str) -> None:
        GUARD.refused += 1
        raise PermissionError(f"{event} is denied in the AI Native worker sandbox")

    def hook(event: str, args: tuple[Any, ...]) -> None:
        if deny_network and event in _NETWORK_EVENTS:
            refuse(event)
        if deny_spawn and event in _SPAWN_EVENTS:
            refuse(event)
        if deny_native and event in _NATIVE_EVENTS:
            refuse(event)
        if event == "open" and len(args) >= 3 and _is_write(args[1], args[2]):
            target = _resolved(args[0])
            if target is not None and not _inside(target, roots):
                refuse(f"write to {target}")
            return
        positions = _PATH_EVENTS.get(event)
        if positions:
            for index in positions:
                if index < len(args):
                    target = _resolved(args[index])
                    if target is not None and not _inside(target, roots):
                        refuse(f"{event} on {target}")

    sys.addaudithook(hook)
    GUARD.installed = True
    in_process = "in-process audit hook; the container policy is NOT_PROVEN here"
    return {
        "egress_guard": {"state": BEST_EFFORT if deny_network else NOT_APPLICABLE, "detail": f"sockets and name resolution refused ({in_process})"},
        "spawn_guard": {"state": BEST_EFFORT if deny_spawn else NOT_APPLICABLE, "detail": f"process creation and ctypes refused ({in_process})"},
        "fs_write_guard": {"state": BEST_EFFORT, "detail": f"writes outside {', '.join(str(root) for root in roots)} refused ({in_process})"},
    }


def enforcement_states(entries: dict[str, dict[str, str]]) -> dict[str, str]:
    """The ``enforcement`` record values of this module's entries (already in the result vocabulary)."""
    return {name: value["state"] for name, value in entries.items() if value.get("state") in (ENFORCED, BEST_EFFORT, NOT_ENFORCED, NOT_APPLICABLE)}


def merge_enforcement(result: dict[str, Any], entries: dict[str, dict[str, str]], max_keys: int = 16) -> bool:
    """Add this module's states to a result's ``enforcement`` record (the worker's keys win; ≤ 16 keys); True when it changed."""
    current = result.get("enforcement")
    if not isinstance(current, dict):
        return False
    merged = dict(current)
    for name, state in enforcement_states(entries).items():
        if name not in merged and len(merged) < max_keys:
            merged[name] = state
    if merged == current:
        return False
    result["enforcement"] = merged
    return True


__all__ = ["BEST_EFFORT", "CONFIG_PATH", "ENFORCED", "ENFORCEMENT_KEYS", "GUARD", "NOT_APPLICABLE", "NOT_ENFORCED", "Profile",
           "SandboxRefused", "apply_identity", "apply_process_limits", "enforcement_states", "install_guard", "load_profiles",
           "merge_enforcement", "plan_identity", "profile_for_subject"]
