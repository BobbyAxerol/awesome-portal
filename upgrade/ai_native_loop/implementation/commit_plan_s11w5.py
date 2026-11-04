#!/usr/bin/env python3
"""S11 wave 5 (audit fixes after the addendum re-check) commits on
the server workspace, after the wave-5 files are copied over b621d17e and the docs copy. Same discipline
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
    ("fix(ai-native): S11 wave 5 control-api audit fixes (read_report, question expiry, diagnose, alpha context, guards)",
     "Addendum re-check (A: 7.3c, 5.5, 4.4, 4.5, 4.11, 5.3, 5.9, 10.5, 7.3f) and code audit (C-L1..L11): research.read_report\n"
     "refused where its read has a side effect, question cards expire (migration 169), research.diagnose wires the\n"
     "reasoning pipeline, profile open hypotheses / rivals, versioned alpha context block, resolvable budget_ref, positive\n"
     "review scenario, journey C source / retrieval / fixture halves, researcher identity, branch turn pinning, capsule\n"
     "redaction / 404 order, egress-aware send, DB-ordered invalidations, smoke exit 3, guards tightened (migration 170),\n"
     "counterexample affordances, worker 0.1.0 results refused at ingest.",
     [f"{BE}/**", "apps/control-api/src/config.ts", "apps/control-api/migrations/1723680000169_*", "apps/control-api/migrations/1723680000170_*",
      "upgrade/upgrade_frontend_plan_hifi/hifi_execution_loop/r2_ledger/capability-inventory.v1.json"]),
    ("fix(ai-native): S11 wave 5 worker, contracts and bridge candidate fixtures",
     "Worker 0.1.1 version, cleanup keeps unacked attempts, README runbook; openapi / d.ts, bridge 1.1.0-proposed fixtures,\n"
     "hypotheses / counterexample samples, packs manifest, snapshot 658.",
     ["packages/contracts/**", "apps/portal/backend/src/portal_api/ai_native/**"]),
    ("fix(ai-native): S11 wave 5 frontend (server-driven actions, typed counts, check states, expired cards)",
     "01 / 03 / 02 actions from server affordances, typed absence for unpublished counts, scope wording, 06 check loading /\n"
     "refused / empty, 06 keyed by session, expired question cards, chart pane header resize.",
     [f"{FE}/**"], "exclude_fe_tests"),
    ("test(ai-native): S11 wave 5 lanes (control-api, PostgreSQL, worker, frontend, strict browser lane)",
     "K1 / K2 / K3 / K4 / F2 specs and DB specs, journeys C on memory and PostgreSQL, worker tests, frontend tests,\n"
     "strict-lane walkers s11f2-* (139 / 139 PASS fixture on the Mac).",
     ["apps/control-api/test/ai-native*", "apps/control-api/test/ai-native-journeys/**", f"{FE}/__tests__/**",
      "apps/portal/frontend/e2e/ai-native/**", "apps/portal/backend/tests/ai_native/**"]),
    ("docs(ai-native): S11 wave 5 audit close-out (hand-off, registers, decisions, receipts, bridge candidate)",
     "Docs audit B (F/S/R/P findings), addendum audit A doc rows, wave-5 registers and decisions, CA register refreshed,\n"
     "lane receipts (CA-23, final), bridge contract 1.1.0-proposed, commit plans committed.",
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
