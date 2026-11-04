#!/usr/bin/env python3
"""S11 wave 2 (addendum V1.1-A1: RAG / instructions / context, provider boundary kit, dev cell / journeys / ops,
QuantBT readers / fixtures / fair share) commits on the server workspace, after the wave-2 files are copied over
the wave-1 head 4fd147ee and the docs copy. Same discipline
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
    ("feat(ai-native): S11 wave 2 control-api (RAG coverage, packs, context ledger, provider boundary, ops metrics, readers, fair share)",
     "C1 three-way RAG coverage, reasoning pipeline, skill / runtime packs with digests and evals, context ledger with\n"
     "budget and isolation, lexical flush, lexical retention job (migration 163, dry run); C2 one orchestrator, revoke\n"
     "between events, capability cache TTL + shared invalidation (migration 164), one egress verdict, content pull port,\n"
     "conformance harness + smoke runner, BRANCH_CHANGED; C3 ops metrics registry; C4 evidence axis and lane from\n"
     "receipts, published units, public shape checks, AI-side fair share (migration 166), batch window-set validation.",
     [f"{BE}/**", "apps/control-api/migrations/1723680000163_*", "apps/control-api/migrations/1723680000164_*",
      "apps/control-api/migrations/1723680000166_*"]),
    ("feat(ai-native): S11 wave 2 worker cutoff rule and contracts (evals, consumer fixtures, continuation samples)",
     "Worker applies t_open + interval <= cutoff; diagnostic retrieval / pack evals / RAG coverage, consumer fixtures\n"
     "manifest with provenance, continuation samples; openapi merged, d.ts regenerated, snapshot 637 -> 646 (DX-298 scope).",
     ["apps/portal/backend/src/portal_api/ai_native/**", "packages/contracts/**"]),
    ("feat(ai-native): S11 wave 2 frontend (05 evidence view helpers, 04 contract pins state, branch re-reads)",
     "Readout evidence helpers and lane patch, plan inputs from the revision contract, BRANCH subject re-reads.",
     [f"{FE}/**"], "exclude_fe_tests"),
    ("test(ai-native): S11 wave 2 lanes (control-api, PostgreSQL, journeys, worker, frontend)",
     "C1..C4 specs and DB specs, conformance scenarios, dev-cell smoke and journeys harness (in process), flag-off rows,\n"
     "upgrade 154 -> latest with 163 / 164 / 166, worker cutoff tests, frontend tests.",
     ["apps/control-api/test/ai-native*", "apps/control-api/test/ai-native-journeys/**", "apps/portal/backend/tests/ai_native/**", f"{FE}/__tests__/**"]),
    ("docs(ai-native): S11 wave 2 RAG coverage, context policy, provider kit, dev cell, journeys, ops, upstream proposals",
     "Refreshed RAG coverage + field manifest 0.4.0, CONTEXT_AND_CACHE_POLICY, PROVIDER_INTEGRATION_KIT, DEV_CELL_MANIFEST,\n"
     "JOURNEYS_REPORT, OPS_METRICS_BR108, BACKUP_RESTORE_DRILL_BR110, UPSTREAM_PROPOSALS.",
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
