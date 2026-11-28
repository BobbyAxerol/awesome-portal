#!/usr/bin/env python3
"""S11 CL-08 record commit (push facts, Draft PR route) on
the server workspace, after the wave-4 files are copied over the wave-3 head 839e2f02 and the docs copy. Same discipline
as commit_plan.py: explicit paths, `git diff --cached --check`, hook by hand, author Vuong, trailer, never --no-verify,
nothing pushed. `--dry-run` lists files per commit.
"""
from __future__ import annotations
import argparse, fnmatch, os, subprocess, sys, tempfile

IMPL = "upgrade/ai_native_loop/implementation"
FE = "apps/portal/frontend/src/features/ai-native"
BE = "apps/control-api/src/ai-native"
AUTHOR = ["-c", "user.name=Vuong", "-c", "user.email=<author e-mail>"]
TRAILER = "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"

COMMITS = [
    ("docs(ai-native): S11 record the push and the Draft PR route",
     "Hand-off, close-out and COMMIT_PLAN record the docs head 2de007c4, the final full-range guard (1 021 rows, the\n"
     "same 14 expected FAIL) and that thanhvuong opens the Draft PR into dev (no gh CLI on the hosts).",
     [f"{IMPL}/**"]),
]


def git(*args: str) -> str:
    return subprocess.run(["git", *args], check=True, text=True, capture_output=True).stdout


def pending_paths() -> list[str]:
    out = git("status", "--porcelain=v1", "--untracked-files=all", "-z")
    return sorted({e[3:] for e in out.split("\0") if len(e) > 3})


def match(path: str, glob: str) -> bool:
    return path.startswith(glob[:-3] + "/") if glob.endswith("/**") else fnmatch.fnmatchcase(path, glob)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    if not os.path.exists(".git"):
        print("run from the repository root"); return 2
    base = git("rev-parse", "HEAD").strip()
    for n, entry in enumerate(COMMITS, start=1):
        subject, body, globs = entry[0], entry[1], entry[2]
        pre = entry[3] if len(entry) > 3 else None
        chosen = [p for p in pending_paths() if any(match(p, g) for g in globs)]
        if pre == "exclude_fe_tests":  # unused in S9
            chosen = [p for p in chosen if not p.startswith(f"{FE}/__tests__/")]
        print(f"\n[{n:02d}] {subject}")
        if not chosen:
            print("  no pending paths; skipped"); continue
        for p in chosen:
            print(f"  {p}")
        if a.dry_run:
            continue
        subprocess.run(["git", "add", "--", *chosen], check=True)
        subprocess.run(["git", "diff", "--cached", "--check"], check=True)
        subprocess.run(["bash", ".githooks/pre-commit"], check=True)
        with tempfile.NamedTemporaryFile("w", suffix=".msg", delete=False) as fh:
            fh.write(f"{subject}\n\n{body}\n\n{TRAILER}\n"); msg = fh.name
        try:
            subprocess.run(["git", *AUTHOR, "commit", "-q", "-F", msg], check=True)
        finally:
            os.unlink(msg)
        print("  committed", git("rev-parse", "--short", "HEAD").strip())
    left = pending_paths()
    print("\nleft uncommitted:", len(left))
    for p in left[:40]:
        print("  ", p)
    if not a.dry_run:
        print(git("log", "--oneline", f"{base}..HEAD"))
    return 1 if left and not a.dry_run else 0


if __name__ == "__main__":
    sys.exit(main())
