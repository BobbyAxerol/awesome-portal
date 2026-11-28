#!/usr/bin/env python3
"""S11 wave 1 (addendum V1.1-A1: drafts / authoring, gateway / policy, worker / runtime, capsules / branches /
cutoff, experiments) commits on the server workspace, after the wave-1 files are copied over the S10 SHA-record
commit 5939a3a5 and the docs copy. Same discipline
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
    ("feat(ai-native): S11 wave 1 control-api (drafts, gateway, worker runtime, branches, capsules, experiments)",
     "B1 static ALPHA_CONTRACT parse, revision contract read, latest validation, ANALYSIS draft origin, cold-entry\n"
     "affordances (migration 159); B2 send kinds as affordances, one gateway gate on every attempt (task kind, flags,\n"
     "membership), replay before the flag refusal, config-aware ANX-01 catalog, upstream 502 kept on tools; B3 rows_dropped,\n"
     "durable cancel requests, run status projection, preview SSE, file staging transport (migration 160); B4 causal\n"
     "cutoff refusal + evaluation scopes + research branches + capsule list / selection / import + usage totals\n"
     "(migration 161, flags BRANCHES / CAPSULE_IMPORT); B5 human-only READY plan, consented batch continuation,\n"
     "stranded intent sweep (migration 162). R2 ledger 347 routes. DX-299..308.",
     [f"{BE}/**", "apps/control-api/migrations/1723680000159_*", "apps/control-api/migrations/1723680000160_*",
      "apps/control-api/migrations/1723680000161_*", "apps/control-api/migrations/1723680000162_*", "apps/control-api/src/config.ts",
      "upgrade/upgrade_frontend_plan_hifi/hifi_execution_loop/r2_ledger/capability-inventory.v1.json"]),
    ("feat(ai-native): S11 wave 1 worker packaging, sandbox, file transport and contracts",
     "Worker pyproject + package check, sandbox profiles and exec wrapper, file staging transport worker, staging cleanup\n"
     "(dry run by default); openapi hand patches merged, d.ts regenerated, draft samples, cancel samples swapped back,\n"
     "snapshot tracks the new samples (631 -> 637, DX-298 scope).",
     ["apps/portal/backend/src/portal_api/ai_native/**", "packages/contracts/**"]),
    ("feat(ai-native): S11 wave 1 frontend (02 / 03 inputs and Path B, 04 plan inputs and continuation, 06 branches and capsules)",
     "Cold entry Import source, declared version, Inputs provenance and required pins, latest Check after reload, Path B\n"
     "draft from an analysis; send action ids from server affordances; artifact truncation note; 04 plan inputs form and\n"
     "Continue; 05 Retry review; 06 branches, evaluation scope, capsule picker and import; PREVIEW subject re-reads.",
     [f"{FE}/**"], "exclude_fe_tests"),
    ("test(ai-native): S11 wave 1 lanes (control-api, PostgreSQL, worker, frontend)",
     "S11 B1..B5 specs and DB specs, flag-off rows (94 routes), upgrade 154 -> latest with 159..162, worker runtime suite,\n"
     "frontend tests.",
     ["apps/control-api/test/ai-native*", "apps/portal/backend/tests/ai_native/**", f"{FE}/__tests__/**"]),
    ("docs(ai-native): S11 CL-01 baseline, ownership remap and wave 1 commit plan",
     "Full SHAs, DX-298 diff, full-range guard with policy (14 expected FAIL rows reported), remap DX-299, commit plan.",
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
