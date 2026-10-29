"""Staging retention probe of the AI Native dev cell (A2 QE-T103; S12-P13).

Runs inside the cell's ``ai-native-worker`` container (python3 -I -B, piped on stdin) with the worker's own cleanup module
(``ai_native_runtime.cleanup``, unchanged):

1. dry run on the live artifact root with the default policy (72 h): the report, and nothing a cleanup could delete is gone
   (every staging attempt directory still there, every finalized artifact file unchanged in size and mtime; the live cell
   keeps writing transport markers and new attempts meanwhile, so the whole tree is not compared);
2. dry run on the live root with ``min_age_hours`` 0 (what a cleanup would take once the attempts are old enough): no
   candidate lies under a workspace directory (finalized artifacts), every staging candidate is acked, nothing changes;
3. ``--apply`` on a private copy of the root under /tmp (never the live root): exactly the dry-run candidates are removed,
   the finalized artifacts and every skipped (not ingested) attempt are still there; the copy is deleted afterwards.

Prints JSON then one line ``retention_probe=PASS|FAIL``. Paths are printed relative to the root; no file content is read
beyond sizes and modification times.
"""
import hashlib
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, "/apps/portal/backend/src/portal_api/ai_native")
from ai_native_runtime import cleanup  # noqa: E402

ROOT = Path(os.environ.get("AI_NATIVE_ARTIFACT_ROOT", "/var/lib/ai-native"))
CAPS = dict(max_entries=500, max_bytes=1_073_741_824)


def tree(root: Path, below: str | None = None) -> str:
    """sha256 over (relative path, size, mtime_ns) of every entry, optionally only below one top-level directory."""
    digest = hashlib.sha256()
    for current, dirs, files in os.walk(root):
        dirs.sort()
        for name in sorted(files) + [d + "/" for d in dirs]:
            path = Path(current) / name.rstrip("/")
            rel = str(path.relative_to(root))
            if below is not None and not (rel == below or rel.startswith(below + "/")):
                continue
            info = os.lstat(path)
            digest.update(f"{rel}\0{info.st_size}\0{info.st_mtime_ns}\n".encode())
    return digest.hexdigest()


def kept(root: Path) -> set[str]:
    """What a cleanup run must never remove here: staging attempt directories and finalized artifact files (with size, mtime)."""
    keys: set[str] = set()
    staging = root / "staging"
    if staging.is_dir():
        keys |= {f"staging/{a}/{t}" for a in os.listdir(staging) if (staging / a).is_dir() for t in os.listdir(staging / a)}
    for space in workspaces(root):
        for current, _dirs, files in os.walk(root / space):
            for name in files:
                info = os.lstat(Path(current) / name)
                keys.add(f"{(Path(current) / name).relative_to(root)}\0{info.st_size}\0{info.st_mtime_ns}")
    return keys


def intact(root: Path, before: set[str]) -> bool:
    return before <= kept(root)


def workspaces(root: Path) -> list[str]:
    return sorted(name for name in os.listdir(root) if name not in ("staging", "transport") and (root / name).is_dir())


def main() -> int:
    out: dict = {"root": str(ROOT)}
    ok = True
    before = kept(ROOT)
    found, skipped = cleanup.scan(ROOT, 72, **CAPS)
    out["live_default"] = {"min_age_hours": 72, "candidates": len(found), "skipped": count(skipped), "nothing_removed": intact(ROOT, before)}
    ok &= out["live_default"]["nothing_removed"]

    found0, skipped0 = cleanup.scan(ROOT, 0, **CAPS)
    spaces = workspaces(ROOT)
    under_ws = [c for c in found0 if str(c.path.relative_to(ROOT)).split("/")[0] in spaces]
    kinds: dict[str, int] = {}
    for c in found0:
        kinds[c.kind] = kinds.get(c.kind, 0) + 1
    acked = {p.name[:-5] for p in (ROOT / "transport" / "acked").glob("*.json")}
    unacked = [c for c in found0 if c.kind == "STAGING_ATTEMPT" and c.path.name not in acked]
    out["live_age0_dry_run"] = {"candidates": kinds, "under_workspace_dirs": len(under_ws), "staging_not_acked": len(unacked),
                                "skipped": count(skipped0), "nothing_removed": intact(ROOT, before)}
    ok &= not under_ws and not unacked and out["live_age0_dry_run"]["nothing_removed"]

    work = Path(tempfile.mkdtemp(prefix="retention-copy-", dir="/tmp"))
    try:
        copy = work / "root"
        shutil.copytree(ROOT, copy, symlinks=True)
        ws_before = {w: tree(copy, w) for w in workspaces(copy)}
        planned, held = cleanup.scan(copy, 0, **CAPS)
        planned_rel = sorted(str(c.path.relative_to(copy)) for c in planned)
        removed = sorted(cleanup.apply(planned, copy))  # apply returns paths relative to the root
        still = [s["path"] for s in held if (copy / s["path"]).exists()]
        gone_kept = [s["path"] for s in held if not (copy / s["path"]).exists()]
        survivors = [p for p in planned_rel if (copy / p).exists()]
        ws_after = {w: tree(copy, w) for w in workspaces(copy)}
        out["copy_apply_age0"] = {"planned": len(planned_rel), "removed": len(removed), "removed_equals_planned": removed == planned_rel,
                                  "planned_still_present": len(survivors), "skipped_still_present": len(still), "skipped_removed": len(gone_kept),
                                  "workspace_dirs": len(ws_after), "workspace_trees_unchanged": ws_before == ws_after}
        ok &= removed == planned_rel and not survivors and not gone_kept and ws_before == ws_after
    finally:
        shutil.rmtree(work)
    out["live_nothing_removed_at_end"] = intact(ROOT, before)
    ok &= out["live_nothing_removed_at_end"]
    print(json.dumps(out, indent=1))
    print(f"retention_probe={'PASS' if ok else 'FAIL'}")
    return 0 if ok else 1


def count(skipped: list[dict[str, str]]) -> dict[str, int]:
    reasons: dict[str, int] = {}
    for entry in skipped:
        reasons[entry["reason"]] = reasons.get(entry["reason"], 0) + 1
    return reasons


if __name__ == "__main__":
    sys.exit(main())
