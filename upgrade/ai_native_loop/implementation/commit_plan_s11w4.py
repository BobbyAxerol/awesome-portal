#!/usr/bin/env python3
"""S11 wave 4 (addendum V1.1-A1: last T asks F1 + CL-08 close-out docs) commits on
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
    ("feat(ai-native): S11 wave 4 control-api (brief revisions, baseline comparability, effort level, membership stop)",
     "Session brief read + append-only revisions with CAS on seq (migration 167 ai_native.session_briefs, behind\n"
     "CONTEXT_V1), baseline comparability read with five typed facts and values NOT_COMPUTED (READOUT), axes.effort_level\n"
     "E0..E4 from stored task / plan kind with typed absence, sticky continuation STOP APPROVER_MEMBERSHIP_ENDED (Q1-OBS-3).\n"
     "Migration numbered 167 so a database already at 166 accepts it. R2 ledger 351 routes (append-only).",
     [f"{BE}/**", "apps/control-api/migrations/1723680000167_*",
      "upgrade/upgrade_frontend_plan_hifi/hifi_execution_loop/r2_ledger/capability-inventory.v1.json"]),
    ("feat(ai-native): S11 wave 4 contracts (openapi, d.ts, brief and baseline samples, snapshot)",
     "Brief and baseline routes in the session openapi, d.ts regenerated, five new samples, snapshot 651.",
     ["packages/contracts/**"]),
    ("feat(ai-native): S11 wave 4 frontend (01 Edit brief, 05 Compare with baseline, Context level row)",
     "Brief card and dialog from the server affordance (redraw only from the re-read, 409 keeps the text), 05 Compare with\n"
     "baseline dialog of facts, Context brief / level rows, membership-stop words.",
     [f"{FE}/**"], "exclude_fe_tests"),
    ("test(ai-native): S11 wave 4 lanes (control-api, PostgreSQL, frontend, strict browser lane)",
     "S11-F1 specs and DB spec, flag-off 98 routes, upgrade spec 167, frontend tests, strict lane walkers\n"
     "s11f-* (123 / 123 PASS fixture on the Mac), VS-G journey notes brought up to S11.",
     ["apps/control-api/test/ai-native*", "apps/control-api/test/ai-native-journeys/**", f"{FE}/__tests__/**",
      "apps/portal/frontend/e2e/ai-native/**"]),
    ("docs(ai-native): S11 close-out (hand-off to Bobby pre-provider, registers, CA-23 result, strict-lane receipts)",
     "HANDOFF_TO_BOBBY_PRE_PROVIDER, S11_CLOSEOUT, S11_CA23_RESULT, remap / registers / open items regenerated,\n"
     "acceptance matrix locators re-pinned, S11 strict-lane receipts under evidence/browser/s11-final.",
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
