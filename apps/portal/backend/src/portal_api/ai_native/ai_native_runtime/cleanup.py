"""Staging / orphan cleanup of an AI Native artifact root (S11-B3, BR-107).

Under ``AI_NATIVE_ARTIFACT_ROOT`` the control-api keeps two kinds of files:

* finalized artifacts ``<root>/<workspace>/<analysis>/<artifact>.jsonl`` —
  workspace data, referenced by ``ai_native.artifact_manifests.storage_ref``;
  this tool never lists, opens or deletes them;
* working files: ``<root>/staging/<analysis>/<attempt>/`` (job.json,
  result.json, stderr.log, artifacts the ingest did not move) and
  ``<root>/transport/{acked,tmp}/`` markers of the file staging transport.

A candidate is a staging attempt directory or an acked / temp transport file
whose newest modification is older than ``--min-age-hours`` (default 72)
and that no live transport claim names (a claim without a result is a
running job). S11-K3 (C-L9): a staging attempt is a candidate only when its
state is terminal and ingested — ``transport/acked/<attempt>.json`` exists
(the control-api moves the result marker there after ingest). A queued job
(``jobs/``), a claimed one (``claims/`` without a result), a result not yet
ingested (``results/``) and an attempt with no transport marker at all (the
ingest state is not provable from files, e.g. the in-process local runner)
are never deleted, whatever their age; each is reported skipped with its
reason (``QUEUED``, ``LIVE_CLAIM``, ``RESULT_NOT_INGESTED``, ``NOT_ACKED``).
An acked marker is kept while its staging attempt is still there
(``STAGING_PRESENT``), so the evidence that the attempt was ingested is
never removed before the attempt itself. Symbolic links are never followed or deleted; every candidate
is re-checked to resolve inside ``staging/`` or ``transport/`` of the root.
Each run stops at ``--max-entries`` (default 500) or ``--max-bytes``
(default 1 GiB), whichever comes first.

Dry run by default: it prints the JSON report
(``ai_native.cleanup_report.v1``) and deletes nothing; ``--apply`` deletes
exactly the reported candidates. It is a mechanism for the dev cell and the
runbook (README "Staging cleanup"); the retention policy and its owner on a
shared cell stay with Bobby (A: §8 Q-19), so it was not run on any shared
cell.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import stat
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

REPORT_SCHEMA = "ai_native.cleanup_report.v1"
DEFAULT_MIN_AGE_HOURS = 72
DEFAULT_MAX_ENTRIES = 500
DEFAULT_MAX_BYTES = 1_073_741_824


@dataclass
class Candidate:
    path: Path
    kind: str
    bytes: int
    age_hours: float


def _newest_and_size(path: Path) -> tuple[float, int, bool]:
    """Newest mtime, total bytes and whether a symlink sits anywhere below (lstat only, never followed)."""
    info = os.lstat(path)
    if stat.S_ISLNK(info.st_mode):
        return info.st_mtime, 0, True
    if not stat.S_ISDIR(info.st_mode):
        return info.st_mtime, info.st_size, False
    newest, total, link = info.st_mtime, 0, False
    for base, dirs, files in os.walk(path, followlinks=False):
        for name in dirs + files:
            entry = os.lstat(os.path.join(base, name))
            if stat.S_ISLNK(entry.st_mode):
                link = True
            newest = max(newest, entry.st_mtime)
            if stat.S_ISREG(entry.st_mode):
                total += entry.st_size
    return newest, total, link


def _live_claims(root: Path) -> set[str]:
    claims, results = root / "transport" / "claims", root / "transport" / "results"
    if not claims.is_dir():
        return set()
    return {name[:-5] for name in os.listdir(claims) if name.endswith(".json") and not (results / name).exists()}


def _attempts_in(directory: Path) -> set[str]:
    """Attempt ids with a ``<attempt>.json`` marker in one transport directory (a symlinked directory counts as none)."""
    if not directory.is_dir() or os.path.islink(directory):
        return set()
    return {name[:-5] for name in os.listdir(directory) if name.endswith(".json") and not name.endswith(".claim.json")}


def _transport_state(root: Path) -> dict[str, set[str]]:
    """S11-K3 (C-L9): which attempts the file staging transport knows in each state (acked wins over every earlier state)."""
    transport = root / "transport"
    return {name: _attempts_in(transport / name) for name in ("jobs", "claims", "running", "results", "acked")}


def _not_ingested_reason(attempt: str, state: dict[str, set[str]], live: set[str]) -> str | None:
    """None when the attempt is terminal and ingested (acked); otherwise why its staging must stay."""
    if attempt in state["acked"]:
        return None
    if attempt in state["results"]:
        return "RESULT_NOT_INGESTED"
    if attempt in live or attempt in state["claims"] or attempt in state["running"]:
        return "LIVE_CLAIM"
    if attempt in state["jobs"]:
        return "QUEUED"
    return "NOT_ACKED"


def _inside(path: Path, base: Path) -> bool:
    real, top = Path(os.path.realpath(path)), Path(os.path.realpath(base))
    return real != top and top in real.parents


def scan(root: Path, min_age_hours: float, max_entries: int, max_bytes: int, now: float | None = None) -> tuple[list[Candidate], list[dict[str, str]]]:
    """The candidates of one run (oldest first, capped) and the entries it skipped with a reason."""
    now = time.time() if now is None else now
    live = _live_claims(root)
    state = _transport_state(root)  # S11-K3 (C-L9)
    staged: set[str] = set()
    found: list[Candidate] = []
    skipped: list[dict[str, str]] = []
    staging = root / "staging"
    if staging.is_dir() and not os.path.islink(staging):
        for analysis in sorted(os.listdir(staging)):
            adir = staging / analysis
            if os.path.islink(adir) or not adir.is_dir():
                skipped.append({"path": str(adir.relative_to(root)), "reason": "NOT_A_DIRECTORY"})
                continue
            for attempt in sorted(os.listdir(adir)):
                path = adir / attempt
                rel = str(path.relative_to(root))
                staged.add(attempt)  # S11-K3 (C-L9): any staging entry keeps its acked marker
                if os.path.islink(path) or not path.is_dir() or not _inside(path, staging):
                    skipped.append({"path": rel, "reason": "NOT_A_DIRECTORY"})
                    continue
                newest, size, link = _newest_and_size(path)
                if link:
                    skipped.append({"path": rel, "reason": "SYMLINK_INSIDE"})
                    continue
                # S11-K3 (C-L9): only a terminal, ingested attempt may go; a queued job or an unread result never does.
                reason = _not_ingested_reason(attempt, state, live)
                if reason is not None:
                    skipped.append({"path": rel, "reason": reason})
                    continue
                age = (now - newest) / 3600.0
                if age >= min_age_hours:
                    found.append(Candidate(path=path, kind="STAGING_ATTEMPT", bytes=size, age_hours=round(age, 2)))
    for sub, kind in (("acked", "TRANSPORT_ACKED"), ("tmp", "TRANSPORT_TMP")):
        base = root / "transport" / sub
        if not base.is_dir() or os.path.islink(base):
            continue
        for name in sorted(os.listdir(base)):
            path = base / name
            info = os.lstat(path)
            if not stat.S_ISREG(info.st_mode) or not _inside(path, root / "transport"):
                skipped.append({"path": str(path.relative_to(root)), "reason": "NOT_A_REGULAR_FILE"})
                continue
            # S11-K3 (C-L9): an acked marker outlives its staging attempt (it is the proof the attempt was ingested).
            owner = name[: -len(".claim.json")] if name.endswith(".claim.json") else name[:-5] if name.endswith(".json") else None
            if sub == "acked" and owner is not None and owner in staged:
                skipped.append({"path": str(path.relative_to(root)), "reason": "STAGING_PRESENT"})
                continue
            age = (now - info.st_mtime) / 3600.0
            if age >= min_age_hours:
                found.append(Candidate(path=path, kind=kind, bytes=info.st_size, age_hours=round(age, 2)))
    found.sort(key=lambda item: (-item.age_hours, str(item.path)))
    picked: list[Candidate] = []
    total = 0
    for candidate in found:
        if len(picked) >= max_entries or total + candidate.bytes > max_bytes:
            skipped.append({"path": str(candidate.path.relative_to(root)), "reason": "RUN_CAP_REACHED"})
            continue
        picked.append(candidate)
        total += candidate.bytes
    return picked, skipped


def apply(candidates: list[Candidate], root: Path) -> list[str]:
    """Delete exactly these candidates (re-checked: inside the root's working dirs, no symlink); returns what was removed."""
    removed: list[str] = []
    for candidate in candidates:
        path = candidate.path
        if os.path.islink(path) or not (_inside(path, root / "staging") or _inside(path, root / "transport")):
            continue
        if candidate.kind == "STAGING_ATTEMPT":
            if _newest_and_size(path)[2]:
                continue
            shutil.rmtree(path)
        else:
            os.unlink(path)
        removed.append(str(path.relative_to(root)))
    return removed


def report(root: Path, candidates: list[Candidate], skipped: list[dict[str, str]], mode: str, removed: list[str], args: Any) -> dict[str, Any]:
    return {
        "schema_version": REPORT_SCHEMA,
        "mode": mode,
        "root": str(root),
        "limits": {"min_age_hours": args.min_age_hours, "max_entries": args.max_entries, "max_bytes": args.max_bytes},
        "candidates": [{"path": str(item.path.relative_to(root)), "kind": item.kind, "bytes": item.bytes, "age_hours": item.age_hours} for item in candidates],
        "totals": {"entries": len(candidates), "bytes": sum(item.bytes for item in candidates)},
        "removed": removed,
        "skipped": skipped,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="cleanup_staging.py")
    parser.add_argument("--root", required=True)
    parser.add_argument("--min-age-hours", type=float, default=DEFAULT_MIN_AGE_HOURS)
    parser.add_argument("--max-entries", type=int, default=DEFAULT_MAX_ENTRIES)
    parser.add_argument("--max-bytes", type=int, default=DEFAULT_MAX_BYTES)
    parser.add_argument("--apply", action="store_true")
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:
        return int(exc.code or 2)
    root = Path(args.root).resolve()
    if not root.is_dir() or root == Path(root.anchor) or args.min_age_hours < 1 or args.max_entries < 1 or args.max_bytes < 1:
        print("cleanup: --root must be a directory other than / and every limit at least 1", file=sys.stderr)
        return 2
    candidates, skipped = scan(root, args.min_age_hours, args.max_entries, args.max_bytes)
    removed = apply(candidates, root) if args.apply else []
    print(json.dumps(report(root, candidates, skipped, "APPLY" if args.apply else "DRY_RUN", removed, args), indent=2))
    return 0


__all__ = ["REPORT_SCHEMA", "Candidate", "apply", "main", "scan"]
