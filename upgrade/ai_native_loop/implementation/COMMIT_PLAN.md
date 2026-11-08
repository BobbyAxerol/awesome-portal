# COMMIT_PLAN — day N and ANX-01 (branch `feat/ai-native/anx-00-01-thanhvuong` on the server workspace)

Rules: one coherent change per commit; `git add <paths>`; `bash .githooks/pre-commit` by hand; `python3 -I upgrade/ai_native_loop/implementation/scope/scope_check.py --manifest … --diff <(git diff --name-status -M -z <BASE>...HEAD)`; commit with `git -c user.name="Vuong" -c user.email="<author e-mail>" commit -F <msg>`; trailer `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`; push at end of day only; never `tmp/`.

| # | Commit subject | Paths | Gate |
|---|---|---|---|
| 1 | `docs(ai-native): import hi-fi pack v5.0-P4 as immutable input` | `upgrade/ai_native_loop/hifi/**` (24 files from bundle 9f8aef86a269849c) + guide v1.1 md | sha of each file matches the bundle |
| 2 | `docs(ai-native): ANX-00 start receipt, scope manifest and scope guard` | `upgrade/ai_native_loop/implementation/{START_RECEIPT.md,scope/SCOPE_MANIFEST.yaml,scope/scope_check.py,scope/test_scope_check.py}` | 35 tests PASS; receipt READY with the real SHA |
| 3 | `docs(ai-native): ANX-00 runtime inventory, integration matrix and gaps` | `RUNTIME_INVENTORY.md`, `INTEGRATION_MATRIX.md`, `INTEGRATION_GAPS.md`, `ANX-00_DECISIONS.md` | inventory re-diffed against the real SHA (descriptor revision, flags) |
| 4 | `docs(ai-native): ANX-00 RAG field manifest and data coverage` | `quantbt_rag_field_manifest.json`, `QUANTBT_RAG_DATA_COVERAGE.md`, `tools/build_manifest.py`, `tools/denominator.py` | manifest rebuilt from the real SHA's openapi; JSON valid |
| 5 | `docs(ai-native): ANX-00 ownership remap and action traceability` | `OWNERSHIP_AND_GAPS.md`, `DOCS_UPDATE_PLAN.md`, `ACTION_TRACEABILITY.md`, `tools/gen_own.py` | — |
| 6 | `docs(ai-native): update P4 hand-off docs to the V1.1 ownership` | pack docs per DOCS_UPDATE_PLAN (06_HANDOFF, 03_BE, 01_IA, 04_PW, 05_ACC, 00_README, specs changelog lines) | scan_md PASS; ids unchanged |
| 7 | `docs: CLAUDE.md follows handoff V1.1 ownership and scope` | `CLAUDE.md` | pre-commit allows CLAUDE.md |
| 8 | `feat(ai-native): session contract, openapi and bridge schemas (ANX-01)` | P0 files + `packages/contracts/package.json` script + `packages/contracts/tooling/snapshot.py` TRACKED block (29 entries) + `verify-generated.sh` last line + regenerated `contracts-snapshot.json` (31 ai-native digests added; `package.json` and `tooling/verify-generated.sh` digests replaced because those tracked files carry the hunks) | contracts `npm test` (1 147 on 7818d563); `snapshot.py --check` "matches all 516 tracked files"; `validate_fixtures.py` 19/19 |
| 9 | `feat(ai-native): migration ai_native v1` | `apps/control-api/migrations/1723680000100_ai-native-session-v1.sql` (renamed to 145/146/147 on 2026-10-23, DX-87) + harness TEST_TABLES hunk | migration spec on the server Postgres cell |
| 10+11 | `feat(ai-native): session services, agent gateway, context compiler, usage consumer and fixture bridge` | every `src/ai-native/**` file except `session.controller.ts` and `ai-native.module.ts` (merged on 2026-10-22 so the commit compiles on its own: the services and the gateway import each other; fixtures already landed in commit 8) | `tsc -p tsconfig.build.json`; ai-native specs |
| 12 | `feat(ai-native): controller, SSE stream and module registration` | `session.controller.ts`, `ai-native.module.ts`, `app.module.ts` hunk (import + `...AI_NATIVE_CONTROLLERS` after `ResearchAlphaVersionPublicationController` + `...AI_NATIVE_PROVIDERS` after `OwnerAccessService`), `config.ts` hunk, and the 11 appended rows in `upgrade/upgrade_frontend_plan_hifi/hifi_execution_loop/r2_ledger/capability-inventory.v1.json` (`route_count` 264; DX-57, BR-19) | build + specs; `src/execution/r2Ledger.test.ts` 22/22 |
| 13 | `test(ai-native): ANX-01 control-api lane HF-V1-06/07/08/14, HF-V11-14/23` | `test/ai-native-*.spec.ts` | PASS (DB specs on the server cell) |
| 14+15 | `feat(ai-native): frontend module, client, stores, shell and screens 00/01` | `features/ai-native/**` except `__tests__/**`, `aiNative.css`, tsconfig alias, QuantBTModule route + RESEARCH_SCREEN hunk, QuantBTSubnav link (merged on 2026-10-22: the module's routes import the screens, so the split would not type-check) | `tsc -b`; vitest; browser check 1280/1440/1680 on 4417 |
| 16 | `test(ai-native): ANX-01 frontend lane` | `features/ai-native/**/*.test.tsx` | PASS; tokens.test offenders unchanged (DX-27) |
| 17 | `docs(ai-native): ANX-01 phase report and API_AND_TOOL / STATE_AND_CONTEXT` | `phase-reports/ANX-01.md`, `API_AND_TOOL.md`, `STATE_AND_CONTEXT.md` | §18.1 template filled, NOT_RUN rows explicit |

Scope guard baseline (DX-59): the pack import (commit 1) adds files the manifest classes `read_only` (frozen hi-fi html + guide); it is Bobby's input (BR-02), not a contributor edit, so `bootstrap.sh` excludes those paths from the day-N guard run and every later guard run uses `<commit 1>...HEAD` as its range.

Runnable form (2026-10-22): `bootstrap.sh` prepares the working tree on the server (branch, pack, docs, patch, scope guard, verification); `commit_plan.py --dry-run` prints the files per commit, `commit_plan.py` stages and commits them in this order (15 commits after the two merges; commits 6 and 7 are skipped when their overlay inputs `pack_docs_v11/` or `CLAUDE.branch.md` are absent). Commit 9's "harness TEST_TABLES hunk" is not needed: the DB spec creates and drops its own schema.

Daily push: after the last green commit of the day. Phase report ANX-00 is commit 3's INTEGRATION_GAPS + a `phase-reports/ANX-00.md` added in commit 5.

## S2 wave 1 (ANX-02 readers, 2026-10-23)

Input: `patches/s2w1-over-bb6d3165.patch`, sha256-16 `a54b6c232494c0e0`, 37 `diff` headers (25 new files, 12 modified), `diff -ruN` with `pushed/` and `sandbox2/` prefixes; `git apply --check -p1` clean on `bb6d3165`. On the server: `git apply -p1 patches/s2w1-over-bb6d3165.patch`, copy `tmp/ai-native-impl/*` to `upgrade/ai_native_loop/implementation/`, scope guard, then `python3 upgrade/ai_native_loop/implementation/commit_plan_s2.py --dry-run` and without the flag. Same discipline as above: explicit paths, `git diff --cached --check`, hook by hand, author Vuong, trailer as in the script, never `--no-verify`, nothing pushed by the script. SHAs: pending until the server run.

| # | Commit subject (from `commit_plan_s2.py`) | Path globs | Files the globs take from the patch | SHA |
|---|---|---|---|---|
| S2-1 | `feat(ai-native): read receipt contract and card union (ANX-02)` | `packages/contracts/openapi/ai-native-session.openapi.json`, `packages/contracts/generated/ai-native-session.d.ts`, `packages/contracts/contracts-snapshot.json`, `packages/contracts/ai-native/**` | 3 (openapi, d.ts, snapshot); nothing under `ai-native/**` in this wave | `fa42f8b7` |
| S2-2 | `feat(ai-native): research readers for V11 groups 1-6 and the tool registry (ANX-02)` | `apps/control-api/src/ai-native/context/readers/receipt.ts`, `…/readers/alpha*.ts`, `…/readers/capabilit*.ts`, `…/readers/run-*.ts`, `…/readers/evidence*.ts`, `…/readers/split*.ts`, `apps/control-api/src/ai-native/gateway/tool-registry.ts` | 8: `receipt`, `alpha`, `capabilities`, `run-library`, `run-spec`, `evidence`, `split`, `tool-registry` | `2122d938` |
| S2-3 | `feat(ai-native): research readers for V11 groups 7-12 and the lexical index (ANX-02)` | `apps/control-api/src/ai-native/**`, `apps/control-api/migrations/1723680000101_ai-native-rag-v1.sql`, `apps/control-api/src/config.ts`, `apps/control-api/src/app.module.ts` | 20: eight B2 readers incl. `paging` and `lexical-index`, `read-tools-1` + args, `read-tools-2` + args, `policy`, `tools`, `agent-gateway`, `session.contract`, `ids`, `ai-native.module`, migration 101, `config.ts`; `app.module.ts` is not in the patch | `9378d068` |
| S2-4 | `test(ai-native): ANX-02 control-api lane (readers 1-12, receipts, index, eval cases)` | `apps/control-api/test/ai-native-*.spec.ts` | 6: `readers-1`, `readers-2`, `rag.db`, `rag-eval` (new), `gateway`, `session.contract` (changed) | `de2db853` |
| S2-5 | `docs(ai-native): ANX-02 field manifest evaluation cases and coverage report (DX-73)` | `upgrade/ai_native_loop/implementation/**` | the docs copy: manifest 0.3.0, `RAG_COVERAGE_REPORT.md`, `tools/gen_coverage_report.py`, `tools/build_manifest.py`, this file, `phase-reports/ANX-02.md`, `API_AND_TOOL.md`, `INTEGRATION_GAPS.md`, `ANX-00_DECISIONS.md`, `QUANTBT_RAG_DATA_COVERAGE.md`, `ACCEPTANCE_UPDATE_ANX02.md`, `F5_TODO.md`, `ACTION_TRACEABILITY.md`, `00_ANX-00_INDEX.md`, `START_RECEIPT.md` | `d309ef36` |

Glob check (S2-PD, simulated `match()` of the script over the 37 patch paths): every path lands in exactly one commit, 3 + 8 + 20 + 6 = 37, none left.

Open for the lead (OI-S2-05): commit S2-2 may not type-check on its own. `gateway/tool-registry.ts` imports `./read-tools-1` and `./read-tools-2`, and `context/readers/evidence.ts` and `split.ts` import `../../session.contract`, all of which land in S2-3. The ANX-01 plan merged commits for the same reason (10+11, 14+15). Options: merge S2-2 into S2-3, or move `tool-registry.ts` and `session.contract.ts` into an earlier commit together with the read-tools files. Not changed here because `commit_plan_s2.py` is outside this package; the gate on the final commit is unaffected.

After the commits, on the server test cell: `TEST_DATABASE_URL=… npx vitest run test/ai-native-rag.db.spec.ts` (4 tests, migration 101); the lead records the result in `phase-reports/ANX-02.md` (row "migration 101 on PostgreSQL", now NOT_RUN) and in `ACCEPTANCE_UPDATE_ANX02.md`.

## S2 wave 2 (ANX-02 profile records, exposure ledger, screen 05, migration renumbering, 2026-10-23)

Input (amended 2026-10-23, PV6): `patches/s2w2-over-ae463ed0.patch`, sha256-16 `a534d626750d142d`, 53 `diff` headers (18 new files, 2 deleted, 33 modified; +9 822 −431), `diff -ruN` with `pushed/` and `sandbox2/` prefixes; `git apply --check -p1` clean on a clean `ae463ed0` worktree. The three files added since the first count are FE `state/axes.ts`, `__tests__/conversation.test.ts` and `__tests__/screens.test.tsx` (F-02, F-03). On the server: apply the patch with `-p1`, copy `tmp/ai-native-impl/*` to `upgrade/ai_native_loop/implementation/`, scope guard, then `python3 upgrade/ai_native_loop/implementation/commit_plan_s2w2.py --dry-run` and without the flag. Same discipline as above. The two deleted migration names must be staged as deletions; `git add -- <path>` of a removed path stages the removal. SHAs: pending until the server run.

| # | Commit subject (from `commit_plan_s2w2.py`) | Path globs | Files the globs take from the patch | SHA |
|---|---|---|---|---|
| W2-1 | `fix(ai-native): renumber the ai-native migrations after the newest upstream one (BR-28)` | the four migration paths `1723680000100/101` (deleted) and `1723680000145/146` (new), `apps/control-api/src/ai-native/context/readers/lexical-index.ts`, `apps/control-api/test/ai-native-rag.db.spec.ts`, `apps/control-api/test/ai-native-session.db.spec.ts`; `session.memory-store.ts` no longer named (amended 2026-10-23, PV6) | 7 | `ea9700be` |
| W2-2 | `feat(ai-native): alpha profile, observation/assessment/decision and exposure contracts (ANX-02 wave 2)` | `packages/contracts/openapi/ai-native-session.openapi.json`, `packages/contracts/generated/ai-native-session.d.ts`, `packages/contracts/contracts-snapshot.json`, `apps/control-api/src/ai-native/session.contract.ts`, `…/ai-native.error.ts`, `…/ids.ts` | 6 | `89476e3e` |
| W2-3 | `feat(ai-native): profile records, decision acceptance with expected revision, exposure ledger (ANX-02 wave 2)` | `apps/control-api/src/ai-native/**`, `apps/control-api/migrations/1723680000147_ai-native-profile-v1.sql`, `upgrade/upgrade_frontend_plan_hifi/hifi_execution_loop/r2_ledger/capability-inventory.v1.json` | 12: five `profile/*.ts`, `ai-native.module`, `gateway/agent-gateway`, `session.memory-store` (amended 2026-10-23, PV6), `session.repository`, `session.store`, migration 147, ledger json | `6b14217b` |
| W2-4 | `feat(ai-native): screen 05 Read results (ANX-02 wave 2)` | `apps/portal/frontend/src/features/ai-native/**` except `__tests__/**` | 20, with `state/axes.ts` (amended 2026-10-23, PV6) | `987eef82` |
| W2-5 | `test(ai-native): ANX-02 wave 2 lanes (profile contract and DB specs, screen 05 fixture views)` | `apps/control-api/test/ai-native-*.spec.ts`, `apps/portal/frontend/src/features/ai-native/__tests__/**` | 8: `ai-native-profile`, `ai-native-profile.db`, `ai-native-session.contract`, `fixtures.ts`, `readResults.test.tsx`, `refusal.test.ts`, `conversation.test.ts`, `screens.test.tsx` (amended 2026-10-23, PV6) | `73d1dc7c` |
| W2-6 | `docs(ai-native): ANX-02 wave 2 report, decisions DX-80..87, gaps BR-28..35, acceptance rows` (amended 2026-10-23, PV6) | `upgrade/ai_native_loop/implementation/**` | the docs copy only | `f78ab7d3` |

Glob check (S2-PD2, the script's own `match()` imported and run over the 50 patch paths in commit order): 8 + 6 + 11 + 19 + 6 = 50, every path in exactly one commit, none left; W2-6 takes nothing from the patch. (amended 2026-10-23, PV6) Rerun by S2-PD3 with the current `commit_plan_s2w2.py` over the 53 paths of `git apply --numstat -p1`: 7 + 6 + 12 + 20 + 8 = 53, every path in exactly one commit, none left; W2-6 takes nothing from the patch.

Notes for the lead:
- W2-1 takes the whole of `session.memory-store.ts` (+18 −1), whose exposure methods need `session.store.ts` from W2-3, so W2-1 may not type-check alone; same rule as F5-06 (lanes run on the wave head). Moving `session.memory-store.ts` to W2-3 would leave only its one comment line out of the rename commit. (amended 2026-10-23, PV6) Done: commit 1 globs no longer name it and it lands in W2-3 (OI-S2-16 CLOSED).
- The W2-6 subject says `gaps BR-28..33`; the docs now carry BR-28…BR-35 (BR-34, BR-35 from the S2-A1 report). Subject wording is the lead's call, `commit_plan_s2w2.py` is outside this package. (amended 2026-10-23, PV6) Done: the subject now says `gaps BR-28..35`.
- After the commits, on the server test cell: `TEST_DATABASE_URL=… npx vitest run test/ai-native-*.spec.ts` (expected 11 files with the three DB specs: `session.db` 6, `rag.db` 4, `profile.db` 6) on a fresh disposable database, so migrations 145–147 run in order after upstream 144; the lead records the result in `phase-reports/ANX-02.md` "Wave 2" and `ACCEPTANCE_UPDATE_ANX02.md` "Wave 2" (both NOT_RUN now). (amended 2026-10-23, PV6) Ran before the commits on the wave-2 patch: 11 files, 245 passed, 0 skipped, the 16 DB tests included; both files record it. SHAs of W2-1…W2-6 stay pending until the server run of `commit_plan_s2w2.py`.

## S3 wave 1 (ANX-03 market context, analysis jobs, governor, Python worker, 2026-10-23)

Input: `patches/s3w1-over-f17ab8e4.patch`, sha256-16 `8847db0e6ec90b27`, 90 `diff` headers (67 new files, 23 modified, 0 deleted; +27 489 −80 by `git apply --numstat -p1`), `diff -ruN` with `pushed/` and `sandbox2/` prefixes over `f17ab8e4`. On the server: `git apply -p1 patches/s3w1-over-f17ab8e4.patch`, copy `tmp/ai-native-impl/*` to `upgrade/ai_native_loop/implementation/`, scope guard, then `python3 upgrade/ai_native_loop/implementation/commit_plan_s3w1.py --dry-run` and without the flag. Same discipline as above: explicit paths, `git diff --cached --check`, hook by hand, author Vuong, never `--no-verify`, nothing pushed by the script. Trailer from this wave on: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` (DX-102).

| # | Commit subject (from `commit_plan_s3w1.py`) | Path globs | Files the globs take from the patch | SHA |
|---|---|---|---|---|
| S3-1 | `feat(ai-native): market binding, bars page, episode and analysis contracts (ANX-03)` | `packages/contracts/openapi/ai-native-session.openapi.json`, `packages/contracts/generated/ai-native-session.d.ts`, `packages/contracts/contracts-snapshot.json`, `packages/contracts/ai-native/analysis/**`, `apps/control-api/src/ai-native/analysis/analysis.contract.ts`, `…/session.contract.ts`, `…/ai-native.error.ts`, `…/ids.ts` | 17: openapi, d.ts, snapshot, 2 schemas + 9 samples, `analysis.contract`, `session.contract`, `ids`; `ai-native.error.ts` unchanged in this wave, so its glob takes nothing | `cf298d2a` |
| S3-2 | `feat(ai-native): market context, analysis jobs, resource governor, dispatch and agent tools (ANX-03)` | `apps/control-api/src/ai-native/**`, `apps/control-api/migrations/1723680000148_ai-native-analysis-v1.sql`, `apps/control-api/src/config.ts`, `upgrade/upgrade_frontend_plan_hifi/hifi_execution_loop/r2_ledger/capability-inventory.v1.json`, `apps/portal/frontend/src/features/ai-native/api/aiNativeRefusal.ts` | 31: 16 remaining `analysis/*.ts`, 11 shared ai-native files (`ai-native.module`, `context/manifest`, `gateway/agent-gateway`, `gateway/policy`, `gateway/tool-registry`, `gateway/tools`, `message.service`, `profile/exposure.service`, `projection`, `session.service`, `session.store`), migration 148, `config.ts`, R2 ledger, `aiNativeRefusal.ts` | `6dce3356` |
| S3-3 | `feat(ai-native): stdlib Python analysis worker package (ANX-03)` | `apps/portal/backend/src/portal_api/ai_native/**` | 18: `worker.py`, `README.md`, 13 `ai_native_analysis/*.py`, `contract/README.md` + 2 bundled schemas | `e48c95f3` |
| S3-4 | `test(ai-native): ANX-03 lanes (analysis contract and DB specs, worker unit tests)` | `apps/control-api/test/ai-native-*.spec.ts`, `apps/portal/backend/tests/ai_native/**`, `apps/portal/frontend/src/features/ai-native/__tests__/refusal.test.ts` | 24: `ai-native-analysis`, `ai-native-analysis.db` (new), `ai-native-profile.db`, `ai-native-readers-2`, `ai-native-session.contract` (changed), 2 worker helpers, 9 worker test modules, 7 `samples/job.c1.*.json`, `refusal.test.ts` | `353a7b8d` |
| S3-5 | `docs(ai-native): ANX-03 wave 1 report, decisions DX-91..99, gaps BR-36.., acceptance rows` | `upgrade/ai_native_loop/implementation/**` | the docs copy only: `phase-reports/ANX-03.md`, `API_AND_TOOL.md` §16, `INTEGRATION_GAPS.md` BR-36…BR-48, `ANX-00_DECISIONS.md` DX-91…DX-103 + package rows, `F6_TODO.md`, `ACTION_TRACEABILITY.md` §9, `00_ANX-00_INDEX.md`, `START_RECEIPT.md`, this file, `commit_plan_s3w1.py`, the patch | `4a8980e6` |

Glob check (S3-PD1, the script's own `match()` imported and run over the 90 paths of `git apply --numstat -p1` in commit order): 17 + 31 + 18 + 24 = 90, every path in exactly one commit, none left; S3-5 takes nothing from the patch.

Notes for the lead:
- S3-1 files import only `zod` and `session.contract.ts` (`analysis/analysis.contract.ts:23-48`); whether the S2 files compile against the widened card, ref and interaction unions before S3-2 lands was not checked `[SUY RA]`; the worker commit S3-3 is independent of TypeScript. Same rule as F5-06: lanes run on the wave head.
- The S3-5 subject says `decisions DX-91..99, gaps BR-36..`; the docs carry DX-91…DX-103 and BR-36…BR-48. Subject wording is the lead's call (F6-19); `commit_plan_s3w1.py` is outside this package.
- After the commits, on the server test cell: `TEST_DATABASE_URL=… npx vitest run test/ai-native-*.spec.ts` (expected 13 files, 288 passed, 0 skipped, migrations 145–148 in order) and the worker `unittest` lane; both ran before the commits on the wave patch (`phase-reports/ANX-03.md` "Tests").

## S3 wave 2 (ANX-03 analysis read model and screen 02 Path B, 2026-10-23)

Input: `patches/s3w2-over-4010ed90.patch`, sha256-16 `aba61486453d1530`, 33 `diff` headers (9 new files, 24 modified, 0 deleted; +6 517 −32 by `git apply --numstat -p1`), `diff -ruN` with `pushed/` and `sandbox2/` prefixes over `4010ed90`. On the server: `git apply -p1 patches/s3w2-over-4010ed90.patch`, copy `tmp/ai-native-impl/*` to `upgrade/ai_native_loop/implementation/`, scope guard, then `python3 upgrade/ai_native_loop/implementation/commit_plan_s3w2.py --dry-run` and without the flag. Same discipline: explicit paths, `git diff --cached --check`, hook by hand, author Vuong, trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` (DX-102), never `--no-verify`, nothing pushed by the script.

| # | Commit subject (from `commit_plan_s3w2.py`) | Files from the patch | SHA |
|---|---|---|---|
| S3W2-1 | `feat(ai-native): analysis read model carries enforcement, rendered code and a typed PLOT_SPEC (ANX-03)` | 9: 4 contracts + 5 `apps/control-api/src/ai-native/**` | `17dc85a7` |
| S3W2-2 | `test(ai-native): enforcement, rendered code and PLOT_SPEC lanes, real worker event study (ANX-03)` | 1: `test/ai-native-analysis.spec.ts` | `9f37da4e` |
| S3W2-3 | `feat(ai-native): screen 02 Write Indicator analysis path (ANX-03)` | 19: FE product files | `7bfa2463` |
| S3W2-4 | `test(ai-native): screen 02 frontend lane and fixture contract test (ANX-03)` | 4: `fixtures.ts`, `readResults.test.tsx`, `writeIndicator.test.tsx`, `writeContract.test.ts` | `04b97fc5` |
| S3W2-5 | `docs(ai-native): ANX-03 wave 2 report, PV7 browser round, decisions DX-104..108` | the docs copy only | `c2f91cf5` |

Glob check (lead, the script's own `match()` over the 33 paths): 9 + 1 + 19 + 4 = 33, every path in exactly one commit. S3W2-5's subject names DX-104..108; the docs also carry DX-109/110 and BR-49 (same subject-wording rule as F6-19).

Ran on the server 2026-10-23: 5 commits `17dc85a7..c2f91cf5` over `4010ed90`, scope guard over the range 41 rows PASS, author Vuong, trailer Opus 5.5; SHAs recorded by a follow-up docs commit.

## S4 wave 1 (ANX-04 drafts, previews, authoring, preview sandbox, ChartAdapter, 2026-10-23)

Input: `patches/s4w1-over-5342fed6.patch`, sha256-16 `8fbee17e953dd5c5`, 109 `diff` headers (77 new, 32 modified; +57 207 −117) over `5342fed6`, plus the one-line DB spec fix of DX-134 made on the server tree. On the server: apply with `-p1`, copy the docs, scope guard, `commit_plan_s4w1.py --dry-run`, then without the flag. Same discipline as every wave; trailer Opus 5.5 (DX-102).

| # | Commit subject (from `commit_plan_s4w1.py`) | SHA |
|---|---|---|
| S4W1-1 | `feat(ai-native): drafts, revisions, proposals and preview/authoring contracts (ANX-04)` | `deeddf49` |
| S4W1-2 | `feat(ai-native): workspace drafts with CAS, proposals Apply/Reject, Undo checkpoints and draft tools (ANX-04)` | `f9cad341` |
| S4W1-3 | `feat(ai-native): previews on the analysis machinery, Check candidate, Register DRAFT and sources (ANX-04)` | `250ba6c0` |
| S4W1-4 | `feat(ai-native): stdlib preview sandbox calling the exact upstream loader (ANX-04)` | `11854315` |
| S4W1-5 | `feat(ai-native): ChartAdapter with an SVG renderer, refusal and axis vocabulary for S4 (ANX-04)` | `2a01ea23` |
| S4W1-6 | `test(ai-native): ANX-04 wave 1 lanes (drafts, authoring, DB specs, preview worker, chart adapter)` | `0a538521` |
| S4W1-7 | `docs(ai-native): ANX-04 wave 1 report, decisions DX-111..134, gaps BR-50..58` | `e758a1b9` |

Ran on the server 2026-10-23: 7 commits `deeddf49..e758a1b9` over `5342fed6`, scope guard over the range 117 rows PASS, author Vuong, trailer Opus 5.5; SHAs recorded by a follow-up docs commit.

## S4 wave 2 (ANX-04 screen 02 Path A, screen 03 Refine, 2026-10-23)

Input: `patches/s4w2-over-a8494f10.patch`, sha256-16 `488f3a556182f245`, 29 `diff` headers (+7 844 −127), frontend feature folder only, over `a8494f10`. On the server: apply, copy the docs, scope guard, `commit_plan_s4w2.py --dry-run`, then without the flag; trailer Opus 5.5.

| # | Commit subject (from `commit_plan_s4w2.py`) | SHA |
|---|---|---|
| S4W2-1 | `feat(ai-native): screen 03 Refine candidate, Check candidate, gates, Problems and Register DRAFT (ANX-04)` | `35247ee3` |
| S4W2-2 | `feat(ai-native): screen 02 Path A source editor, diff, proposal Apply/Reject/Undo and preview layers (ANX-04)` | `7025a020` |
| S4W2-3 | `test(ai-native): screens 02 Path A and 03 Refine lanes and fixture contract tests (ANX-04)` | `6ef6f71a` |
| S4W2-4 | `docs(ai-native): ANX-04 wave 2 report, PV8 browser rounds, decisions DX-135..138, gaps BR-59..62` | `f889f3c5` |

Ran on the server 2026-10-23: 4 commits `35247ee3..f889f3c5` over `a8494f10`, scope guard over the range 36 rows PASS, author Vuong, trailer Opus 5.5; SHAs recorded by a follow-up docs commit.

## S5 (ANX-05 experiments, plans, approval, synchronous dispatch, reconcile, screen 04 Verify, 2026-10-23)

Input: `patches/s5-over-39d139b6.patch`, sha256-16 `10c56f83e77a4af5`, 71 `diff` headers (+18 640 −92), over `39d139b6`. On the server: apply, copy the docs, scope guard, `commit_plan_s5.py --dry-run`, then without the flag; trailer Opus 5.5.

| # | Commit subject (from `commit_plan_s5.py`) | SHA |
|---|---|---|
| S5-1 | `feat(ai-native): experiments, plans, approval and dispatch command contracts (ANX-05)` | `f7f6ff6f` |
| S5-2 | `feat(ai-native): experiment domain, plan compile, one approval per exact plan and agent tools (ANX-05)` | `75e17634` |
| S5-3 | `feat(ai-native): synchronous dispatch, outcome classification, reconcile and command read (ANX-05)` | `64d652a5` |
| S5-4 | `feat(ai-native): screen 04 Verify with Budget summary and Stop agent, entries from 02 and 03 (ANX-05)` | `416d067e` |
| S5-5 | `test(ai-native): ANX-05 lanes (experiments, dispatch, fault matrix, crash windows, screen 04)` | `a1eb5d7b` |
| S5-6 | `docs(ai-native): ANX-05 report, decisions DX-139..165, gaps BR-63..71` | `2296492f` |

Ran on the server 2026-10-23: 6 commits `f7f6ff6f..2296492f` over `39d139b6`, scope guard over the range 78 rows PASS, author Vuong, trailer Opus 5.5; SHAs recorded by a follow-up docs commit.

## S6 (ANX-06 mini batch: compiler, exact reuse, pacing, Run the rest, controls, screen 04 batch, 2026-10-23)

Input: `patches/s6-over-01da24d0.patch`, sha256-16 `e8013442d998ba78`, 76 `diff` headers (+19 727 −387), over `01da24d0`. On the server: apply, copy the docs, scope guard, `commit_plan_s6.py --dry-run`, then without the flag; trailer Opus 5.5.

| # | Commit subject (from `commit_plan_s6.py`) | SHA |
|---|---|---|
| S6-1 | `feat(ai-native): batch experiment contracts, routes 10-15 and samples (ANX-06)` | `ea810cad` |
| S6-2 | `feat(ai-native): batch compiler, exact reuse, steer, remaining plan and batch approval (ANX-06)` | `52acce67` |
| S6-3 | `feat(ai-native): pacing, Run the rest, pause / resume, revoke and cancel run (ANX-06)` | `2b51ea99` |
| S6-4 | `feat(ai-native): screen 04 batch: node table, Approve batch, Run the rest, steer, remaining work, revoke (ANX-06)` | `6a4b6550` |
| S6-5 | `test(ai-native): ANX-06 lanes (batch compile, dispatch, VS-C fault matrix, PostgreSQL, screen 04 batch)` | `163455f1` |
| S6-6 | `docs(ai-native): ANX-06 report, decisions DX-166..198, gaps BR-72..80` | `d3e2d9e2` |

Ran on the server 2026-10-23: 6 commits `ea810cad..d3e2d9e2` over `01da24d0`, scope guard over the range 83 rows PASS, author Vuong, trailer Opus 5.5; SHAs recorded by a follow-up docs commit.

## S7 (ANX-07 readout / lineage: reviews, decisions, lineage, packs, compaction, capsules, screens 05 / 06, 2026-10-23)

Input: `patches/s7-over-80107131.patch`, sha256-16 `8e8feee65793fe07`, 112 `diff` headers (+23 969 −250), over `80107131`. On the server: apply, copy the docs, scope guard, `commit_plan_s7.py --dry-run`, then without the flag; trailer Opus 5.5.

| # | Commit subject (from `commit_plan_s7.py`) | SHA |
|---|---|---|
| S7-1 | `feat(ai-native): readout, review, decision, lineage, context and capsule contracts (ANX-07)` | `bfaf943d` |
| S7-2 | `feat(ai-native): readout and diagnosis, reviews on the turn worker, decision lifecycle, retraction and lineage (ANX-07)` | `8b69f547` |
| S7-3 | `feat(ai-native): instruction packs, task tool subsets, compaction, cache hints and capsule export (ANX-07)` | `ca8595ed` |
| S7-4 | `feat(ai-native): screen 05 readout, review and decision card; screen 06 Next version (ANX-07)` | `91ae5cd8` |
| S7-5 | `test(ai-native): ANX-07 lanes (memory, reviews, context, capsules, PostgreSQL, screens 05 and 06)` | `d6e27b81` |
| S7-6 | `docs(ai-native): ANX-07 report, decisions DX-199..232, gaps BR-81..94` | `6ee11aaa` |

Ran on the server 2026-10-23: 6 commits `bfaf943d..6ee11aaa` over `80107131`, scope guard over the range 119 rows PASS, author Vuong, trailer Opus 5.5; SHAs recorded by a follow-up docs commit.

## S8 (ANX-08 provider consumer: boundary, consent, materializer, usage v2, benchmark, provider UI, 2026-10-23)

Input: `patches/s8-over-a5f1fe97.patch`, sha256-16 `a7d6da89f1a4a9a0`, 119 `diff` headers (+24 933 −94), over `a5f1fe97`. On the server: apply, copy the docs, scope guard, `commit_plan_s8.py --dry-run`, then without the flag; trailer Opus 5.5.

| # | Commit subject (from `commit_plan_s8.py`) | SHA |
|---|---|---|
| S8-1 | `feat(ai-native): provider, consent, materialization and usage v2 contracts (ANX-08)` | `aa7d8414` |
| S8-2 | `feat(ai-native): validating provider boundary, capability and model profile binding, egress policy and consent (ANX-08)` | `b1bc781e` |
| S8-3 | `feat(ai-native): context materializer, usage facts v2, pricing snapshot port and actor usage (ANX-08)` | `e9d6f9a9` |
| S8-4 | `feat(ai-native): provider row, switch, consent card and Details Provider drawer with cost and usage (ANX-08)` | `1197b0ed` |
| S8-5 | `test(ai-native): ANX-08 lanes (provider boundary, conformance, materializer, tool schemas, usage v2, benchmark, provider UI)` | `2fd6eacf` |
| S8-6 | `docs(ai-native): ANX-08 report, decisions DX-233..263, gaps BR-95..106, cost and RAG benchmark` | `3ea1b8fd` |

Ran on the server 2026-10-23: 6 commits `aa7d8414..3ea1b8fd` over `a5f1fe97`, scope guard over the range 128 rows PASS, author Vuong, trailer Opus 5.5; SHAs recorded by a follow-up docs commit.

## S9 (ANX-09 qualification core, operations and hand-off, 2026-10-23)

Input: `patches/s9-over-7fa9910b.patch`, sha256-16 `156a1f3a9093079f`, `diff` headers from `diff -ruN` of the clean `7fa9910b` tree against the S9 tree, converted by `mkpatch.py` (git-style, new files from `/dev/null`), over `7fa9910b` (the S8 SHA record). On the server: apply, copy the docs, apply the final pack appendices (`hifi_appendix/`: `05_ACCEPTANCE` §10 block through `tools/gen_acceptance_matrix.py --apply-acc`, `06_HANDOFF` §11, `00_README` §14) into `upgrade/ai_native_loop/hifi/docs/` (BR-107…BR-112 are already in `INTEGRATION_GAPS.md` since final pass 1), scope guard over the S9 range and over `7818d563..HEAD`, `commit_plan_s9.py --dry-run`, then without the flag; trailer Opus 5.5.

| # | Commit subject (DX-283) | SHA |
|---|---|---|
| S9-1 | `test(ai-native): load and concurrency harness (ANX-09)` | `4a6c690d` |
| S9-2 | `test(ai-native): flag-off, rollback, upgrade and browser lanes (ANX-09)` | `d7bed090` |
| S9-3 | `fix(ai-native): ANX-09 fixes (ref access, receipt read time, evidence_ref, 502, turn worker, screen fixes)` | `889785e5` |
| S9-4 | `docs(ai-native): ANX-09 report, matrix, runbook, compatibility, hand-off` | `299d8a55` |
| S9-5 | `docs(ai-native): record the S9 commit SHAs (ANX-09)` | this commit (its SHA is the branch head after S9) |

Ran on the server 2026-10-24: dry run, then four commits `4a6c690d`, `d7bed090`, `889785e5`, `299d8a55`; scope guard `7fa9910b..299d8a55` 191 rows 0 FAIL and `7818d563..299d8a55` 736 rows 0 FAIL (server 2026-10-24; kernel OK, protected numstat 0); lanes before commit: control-api build 0, AI Native DB lane 46 files / 848 passed / 12 skipped / 1 todo, FE 30 files / 504 passed, twice (server Node v20.20.2, 2026-10-24, same code as the commit tree), `npx vite build` 0, contracts 1 147 passed, snapshot 516 match.

## S10 (thanhvuong-owned closeout after plan v2: live state and control, memory / exposure / profile, worker / samples / reads, frontend, 2026-10-24)

Input: `patches/s10-over-aa9a9939.patch`, sha256-16 `124115081622bc79`, `diff` headers from `diff -ruN` of the clean `aa9a9939` tree against the S10 tree, converted by `mkpatch.py`, over `aa9a9939` (the S9 SHA record). On the server: apply, copy the docs, run `commit_plan_s10.py --dry-run`, then without the flag; scope guard over the S10 range and over `7818d563..HEAD`; trailer Opus 5.5. The lead writes `commit_plan_s10.py`.

| # | Commit subject | Content | SHA |
|---|---|---|---|
| S10-1 | `feat(ai-native): S10 live state, control, memory, exposure, profile and task kinds (control-api)` | B1 + B2 + C1 control-api code, migrations 157 and 158, R2 ledger (329 → 334) | `e3761a52` |
| S10-2 | `feat(ai-native): S10 worker job fields, dispatch samples and contract snapshot coverage` | C1 worker, samples, `packages/contracts/tooling/snapshot.py` (DX-298), session openapi, d.ts, contracts snapshot (631), benchmark fixture | `07276f27` |
| S10-3 | `feat(ai-native): S10 frontend closeout (events, cancel, proposals, core, follow-ups)` | A1 `FE/**` + the lead's PV14 fixes (F13-02, F13-03) | `1e79f663` |
| S10-4 | `test(ai-native): S10 lanes (control-api, PostgreSQL, worker, frontend, browser)` | control-api S10 specs and spec edits (flag-off DB 81, s10-memory, upgrade 154 → latest), worker unittest, FE tests, `e2e/ai-native/**` | `cb18b26d` |
| S10-5 | `docs(ai-native): S10 closeout report, amendments, F14, decisions DX-291..298` | `IMPL/**` incl. `scope/SCOPE_MANIFEST.yaml` (DX-298) | `b41fb199` |
| S10-6 | `docs(ai-native): record the S10 commit SHAs` | SHAs, ran-on-server line | this commit (branch head after S10) |

Ran on the server 2026-10-24: dry run, then five commits `e3761a52`, `07276f27`, `1e79f663`, `cb18b26d`, `b41fb199` + this SHA record; range guard `aa9a9939..b41fb199` 180 rows and `7818d563..b41fb199` 772 rows with the scope directory excluded (as every sprint), 0 FAIL, kernel hash OK; the uncommitted-tree guard listed one protected_shared row, `scope/SCOPE_MANIFEST.yaml` itself — the DX-298 entry approved by thanhvuong. Mac lanes before commit (lead, after merge): control-api AI Native 846 passed / 101 skipped / 1 todo (before A1), FE 32 files 546 passed, contracts 1 147, scope guard over the full S10 delta 158 rows PASS; server lanes: AI Native DB 934 passed / 13 skipped / 1 todo, FE 548 ×2 (Node v20.20.2), `vite build` 0, contracts 1 147, snapshot 631, worker 94 + 56 OK.

## S11 (addendum V1.1-A1: complete everything except the provider, CL-01…CL-08, 2026-10-25)

Input per wave: the merged package tree copied over the previous head on the server (tar of the changed paths), the IMPL docs copied into `upgrade/ai_native_loop/implementation/`, then `commit_plan_s11wN.py --dry-run` and without the flag (explicit paths, `git diff --cached --check`, hook by hand, author Vuong, trailer Opus 5.5, never `--no-verify`). Full-range guard `7818d563...head` with the policy included after each wave.

| # | Commit subject | SHA |
|---|---|---|
| S11-1 | `feat(ai-native): S11 wave 1 control-api (drafts, gateway, worker runtime, branches, capsules, experiments)` | `b3a562a1` |
| S11-2 | `feat(ai-native): S11 wave 1 worker packaging, sandbox, file transport and contracts` | `54a44334` |
| S11-3 | `feat(ai-native): S11 wave 1 frontend (02 / 03 inputs and Path B, 04 plan inputs and continuation, 06 branches and capsules)` | `850acd31` |
| S11-4 | `test(ai-native): S11 wave 1 lanes (control-api, PostgreSQL, worker, frontend)` | `8fcd628c` |
| S11-5 | `docs(ai-native): S11 CL-01 baseline, ownership remap and wave 1 commit plan` | `4fd147ee` |
| S11-6 | `feat(ai-native): S11 wave 2 control-api (RAG coverage, packs, context ledger, provider boundary, ops metrics, readers, fair share)` | `2601281c` |
| S11-7 | `feat(ai-native): S11 wave 2 worker cutoff rule and contracts (evals, consumer fixtures, continuation samples)` | `c1b1899f` |
| S11-8 | `feat(ai-native): S11 wave 2 frontend (05 evidence view helpers, 04 contract pins state, branch re-reads)` | `03d2a0b0` |
| S11-9 | `test(ai-native): S11 wave 2 lanes (control-api, PostgreSQL, journeys, worker, frontend)` | `18d15e62` |
| S11-10 | `docs(ai-native): S11 wave 2 RAG coverage, context policy, provider kit, dev cell, journeys, ops, upstream proposals` | `ae716bbe` |
| S11-11 | `feat(ai-native): S11 wave 3 control-api (evidence cache, attachments, ops metrics read, write counter, own-pins fix)` | `b75dbf3a` |
| S11-12 | `feat(ai-native): S11 wave 3 contracts (openapi, d.ts, continuation sample, snapshot)` | `be04d7a6` |
| S11-13 | `feat(ai-native): S11 wave 3 frontend (no-op sweep, entry resolver, scope banner, 04 / 05 / 06 surfaces)` | `5284ea8e` |
| S11-14 | `test(ai-native): S11 wave 3 lanes (control-api, PostgreSQL, frontend, strict browser lane)` | `834c3172` |
| S11-15 | `docs(ai-native): S11 wave 3 acceptance CA-01..24, CA-23 regression plan, coverage generator` | `839e2f02` |
| S11-16 | `feat(ai-native): S11 wave 4 control-api (brief revisions, baseline comparability, effort level, membership stop)` | `6d5b18c1` |
| S11-17 | `feat(ai-native): S11 wave 4 contracts (openapi, d.ts, brief and baseline samples, snapshot)` | `a88ba494` |
| S11-18 | `feat(ai-native): S11 wave 4 frontend (01 Edit brief, 05 Compare with baseline, Context level row)` | `2025d9f2` |
| S11-19 | `test(ai-native): S11 wave 4 lanes (control-api, PostgreSQL, frontend, strict browser lane)` | `cb9577f9` |
| S11-20 | `docs(ai-native): S11 close-out (hand-off to Bobby pre-provider, registers, CA-23 result, strict-lane receipts)` | `2de007c4` |
| S11-21 | `docs(ai-native): S11 record the push and the Draft PR route` | `b621d17e` (branch head after wave 4; the audits of wave 5 read this tree) |
| S11-22 | `fix(ai-native): S11 wave 5 control-api audit fixes (read_report, question expiry, diagnose, alpha context, guards)` | `ac193076` |
| S11-23 | `fix(ai-native): S11 wave 5 worker, contracts and bridge candidate fixtures` | `c0dee5e7` |
| S11-24 | `fix(ai-native): S11 wave 5 frontend (server-driven actions, typed counts, check states, expired cards)` | `5c9ac345` |
| S11-25 | `test(ai-native): S11 wave 5 lanes (control-api, PostgreSQL, worker, frontend, strict browser lane)` | `322f1308` |
| S11-26 | `docs(ai-native): S11 wave 5 audit close-out (hand-off, registers, decisions, receipts, bridge candidate)` | `6b1173e4` |
| S11-27 | `docs(ai-native): S11 record the wave-5 heads` | this commit (branch head after S11) |

Ran on the server 2026-10-25: waves 1–3 as in `phase-reports/S11_CLOSEOUT.md` §3; wave 4 dry run, then four code commits `6d5b18c1`, `a88ba494`, `2025d9f2`, `cb9577f9` and this docs commit; full-range guard `7818d563...cb9577f9` with the policy included 965 rows, 14 FAIL = the expected policy / immutable-input rows (`S11_CL01_BASELINE.md` §3), every product path PASS, the R2 ledger row `additive_wiring` PASS. Server lanes at `cb9577f9` (Node v20.20.2, test DB): control-api AI Native 1 241 passed / 16 skipped / 1 todo, FE 646 ×2, `vite build` 0, contracts 1 147, snapshot 651, worker OK. Docs head `2de007c4`: full-range guard 1 021 rows, the same 14 FAIL. Pushed to `primus-origin/feat/ai-native/anx-00-01-thanhvuong` (`839e2f02..2de007c4`); the Draft PR into `dev` is opened by thanhvuong (no `gh` CLI on the hosts), never merged by the lead (DX-308). S11-21 `docs(ai-native): S11 record the push and the Draft PR route` (`b621d17e`) was the branch head after wave 4.

Wave 5 (2026-10-25, audit fixes K1 / K2 / K3 / F2, last leftovers K4, docs S11-D3): code head `322f13085b1aa6bb37368382c086c061f2966936`, hand-off docs head `6b1173e4d9d7b2fbb5b22a23f131f5ac7d874915` (S11-26; branch head after S11 = the S11-27 SHA record); full-range guard `7818d563...322f1308` 1 064 rows / 14 expected FAIL at the code head `322f1308`; at the docs head `6b1173e4` 1 154 rows / the same 14 expected FAIL; server lanes at the code head: control-api AI Native 1 337 passed / 17 skipped / 1 todo, vitest exit 0, FE 673 passed ×2, contracts 1 147, snapshot 658, ledger 351; strict browser lane 139 / 139 `PASS · fixture`.

Full 40-character SHAs of every S11 commit (A: §12.1; the short SHAs above are for reading):

| # | SHA | Subject |
|---|---|---|
| S11-1 | `b3a562a1ce6aa1bce65d6c0034d4c746dcb21e20` | `feat(ai-native): S11 wave 1 control-api (drafts, gateway, worker runtime, branches, capsules, experiments)` |
| S11-2 | `54a44334dc532b069bdb68e0c2884613a5b01fac` | `feat(ai-native): S11 wave 1 worker packaging, sandbox, file transport and contracts` |
| S11-3 | `850acd31eb3e9985440fc0e92bcf866ac56d6eb0` | `feat(ai-native): S11 wave 1 frontend (02 / 03 inputs and Path B, 04 plan inputs and continuation, 06 branches and capsules)` |
| S11-4 | `8fcd628c511bce81b11543feba78869bed4e1b47` | `test(ai-native): S11 wave 1 lanes (control-api, PostgreSQL, worker, frontend)` |
| S11-5 | `4fd147ee9be620765a613711f5c589aadc777155` | `docs(ai-native): S11 CL-01 baseline, ownership remap and wave 1 commit plan` |
| S11-6 | `2601281c57faf8b8289d13e6b1db9db0e8812653` | `feat(ai-native): S11 wave 2 control-api (RAG coverage, packs, context ledger, provider boundary, ops metrics, readers, fair share)` |
| S11-7 | `c1b1899f97d1e0229e0079e0f325cef7946dc670` | `feat(ai-native): S11 wave 2 worker cutoff rule and contracts (evals, consumer fixtures, continuation samples)` |
| S11-8 | `03d2a0b0cc3c03222fd087e6aa5f6a8d9f6aa4be` | `feat(ai-native): S11 wave 2 frontend (05 evidence view helpers, 04 contract pins state, branch re-reads)` |
| S11-9 | `18d15e6282462abe5f71d9c46a2a2d81caa55318` | `test(ai-native): S11 wave 2 lanes (control-api, PostgreSQL, journeys, worker, frontend)` |
| S11-10 | `ae716bbe13c8cee657731790eb1fbd734439419f` | `docs(ai-native): S11 wave 2 RAG coverage, context policy, provider kit, dev cell, journeys, ops, upstream proposals` |
| S11-11 | `b75dbf3a9a90dae4d250908ab75e769aaeeb8829` | `feat(ai-native): S11 wave 3 control-api (evidence cache, attachments, ops metrics read, write counter, own-pins fix)` |
| S11-12 | `be04d7a602cc2ee6a568afab603c8227078e63c6` | `feat(ai-native): S11 wave 3 contracts (openapi, d.ts, continuation sample, snapshot)` |
| S11-13 | `5284ea8eb51a7ad8c180c1ea267ff6551dfef370` | `feat(ai-native): S11 wave 3 frontend (no-op sweep, entry resolver, scope banner, 04 / 05 / 06 surfaces)` |
| S11-14 | `834c3172510f7ff94c6c009d6b890f7cd9f6ebdf` | `test(ai-native): S11 wave 3 lanes (control-api, PostgreSQL, frontend, strict browser lane)` |
| S11-15 | `839e2f0283c8bdb7c9812a8618380dddff67deaa` | `docs(ai-native): S11 wave 3 acceptance CA-01..24, CA-23 regression plan, coverage generator` |
| S11-16 | `6d5b18c13d8cf0ef0fd8a92ba64b1de29ddf7cb8` | `feat(ai-native): S11 wave 4 control-api (brief revisions, baseline comparability, effort level, membership stop)` |
| S11-17 | `a88ba494304d6d5350c5e343a3f1cde0e5dc5bc7` | `feat(ai-native): S11 wave 4 contracts (openapi, d.ts, brief and baseline samples, snapshot)` |
| S11-18 | `2025d9f22d9ef6393daccfce20ae04f4ef8929e8` | `feat(ai-native): S11 wave 4 frontend (01 Edit brief, 05 Compare with baseline, Context level row)` |
| S11-19 | `cb9577f9995f7eb4d91663835aef0eed89ed5911` | `test(ai-native): S11 wave 4 lanes (control-api, PostgreSQL, frontend, strict browser lane)` |
| S11-20 | `2de007c4df8144f12c8db93ec42f1a84e9e382ea` | `docs(ai-native): S11 close-out (hand-off to Bobby pre-provider, registers, CA-23 result, strict-lane receipts)` |
| S11-21 | `b621d17eacdaa9578d9db6c693dc1dcac722e4b3` | `docs(ai-native): S11 record the push and the Draft PR route` |
| S11-22 | `ac1930768b92b3e3f2efc99e99d86f67fc99b41a` | `fix(ai-native): S11 wave 5 control-api audit fixes (read_report, question expiry, diagnose, alpha context, guards)` |
| S11-23 | `c0dee5e7d558263bd60947f66e67eb88492852f3` | `fix(ai-native): S11 wave 5 worker, contracts and bridge candidate fixtures` |
| S11-24 | `5c9ac3456242e30967f72e399785dd52c3ee3e6a` | `fix(ai-native): S11 wave 5 frontend (server-driven actions, typed counts, check states, expired cards)` |
| S11-25 | `322f13085b1aa6bb37368382c086c061f2966936` | `test(ai-native): S11 wave 5 lanes (control-api, PostgreSQL, worker, frontend, strict browser lane)` |
| S11-26 | `6b1173e4d9d7b2fbb5b22a23f131f5ac7d874915` | `docs(ai-native): S11 wave 5 audit close-out (hand-off, registers, decisions, receipts, bridge candidate)` |
| S11-27 | this commit (the SHA record; branch head after S11) | `docs(ai-native): S11 record the wave-5 heads` |

## S12 · A2 real E2E qualification (P1…P11)

| # | Full SHA | Subject |
|---|---|---|
| S12-01 | `b9e6b6509a2414f301882b1503aa363337044ef1` | `docs(ai-native): S12 P1 (QE-0) — baseline receipt, QuantBT readiness, activation and action matrices` |
| S12-02 | `e0c9f3e275317650e3934ae8fdfbcde51bb9500f` | `feat(ai-native/control-api): S12 P2A+P2B+P3 — batch runner, task controls, card cancel, loop summary, preferences, consumer gaps, test adapter` |
| S12-03 | `a4b251e6cf93105ae17ab05cafb6d9c7104b8e95` | `feat(contracts): S12 AI Native session contract — five routes, preference codes, packs 1.1.0` |
| S12-04 | `f51d3b6b979d3c8fa2113f8c1bf16d28d32804bd` | `test(ai-native/control-api): S12 P2A/P2B/P3 specs and post-merge fixes` |
| S12-05 | `019473b96f35e91884ef7d63a807783f2e6103c3` | `feat(ai-native/frontend): S12 P4A parity and P4B consumers` |
| S12-06 | `b530872575b5458327d5e355a855d0406e1028f3` | `feat(ai-native/cell): S12 P5 self-hosted dev cell and real browser lane` |
| S12-07 | `d5420fbc5124c7afb1828e251fb36b3286cb30a3` | `docs(ai-native): S12 P2–P4 phase report, as-builts, DX-323…329, matrix 236 rows, R2 ledger` |
| S12-08 | `09594a54171803f8f7ca99819fe25ff83a40af13` | `fix(ai-native/frontend): S12 P6 — name the alpha id at registration review; re-read the snapshot after a write` |
| S12-09 | `ac35061301c58ec879b60d87f78a50a024a0cd3d` | `test(ai-native/e2e): S12 P6 real lanes QE-J01 (manual Delta) and QE-J03/J04 (imported DRAFT → fixed probe)` |
| S12-10 | `e9fba7339c1b5462e067e651510d0bffe41a33eb` | `chore(ai-native/cell): S12 P6 cell.sh index (research dataset index) and DX-330` |
| S12-11 | `ef66464876b6f922bd552ede865eb4d3480c625b` | `test(ai-native/e2e): QE-J04 reads native values through the 05 Evidence Hub hand-off` |
| S12-12 | `bea37fe397fd973260ef3edbf8b3ac5d771173fa` | `test(ai-native/e2e): QE-J04 pins its run on 05 before the Evidence Hub hand-off` |
| S12-13 | `c61262e04121ad8a8b13c2013f41fb943207a4b6` | `docs(ai-native): S12 P5/P6 report — real browser E2E register, QE-J01/J03/J04 receipts, 11 matrix rows at real PASS` |
| S12-14 | `52adfb727b21d6ab5021763a5e1b877008a197c4` | `test(ai-native/e2e): QE-J04 reads the native C06 cells in the 05 Results dock; F4 closed` |
| S12-15 | `785db430d3b316420414885893dd888f36624383` | `fix(ai-native/analysis): a failed publish ends the attempt DISPATCH_FAILED instead of stranding it QUEUED (DX-331)` |
| S12-16 | `bd9366e1a4905e8111c1df401d4fab3f02ac208d` | `test(ai-native/e2e): QE-J02 cold 01 → FORMULA analysis on the worker → draft from analysis (real lane)` |
| S12-17 | `3e14c897b029f77d392f129605964e14c4e355d6` | `fix(ai-native/fe): 05 answers agent questions, 06 reads a fresh accept target, an unedited child stays editable (DX-332…334)` |
| S12-18 | `68283ef6536311c5b2a075042241259381734f16` | `test(ai-native/e2e): QE-J05 agent actions, QE-J08 evidence → next version, QE-J09 permissions and revoke (real lanes)` |
| S12-19 | `34e4f3fe790f69dcf0f5682b1bda1c9922816764` | `fix(ai-native): S12-P7 clear-flow walk-through defects (DX-335)` |
| S12-20 | `b5db8325a19b53a5f3a24ec0d1e307db36faeb5d` | `test(ai-native): real-lane specs QE-J06 / J07 (P7) and QE-J10 / J11 / J12 (P8)` |
| S12-21 | `247c5f184dbd5e317342b80bf5a13d785db44438` | `fix(ai-native): a save during an editor remount leaves no stale source buffer (DX-336)` |
| S12-22 | `ec8bf2935e5a6d474368f403ae1182d076b7c3b1` | `docs(ai-native): S12 P7 + P8 real-lane register, matrix and phase report` (it also carries a real-lane spec change to J06, despite the `docs` type) |
| S12-23 | `b51a5ce767efe32171812f33c53cec646e5d0caf` | `docs(ai-native): S12 P9 hand-off — A2 §18.2 answers, QE-T register, QR layers, baseline receipt` (it also carries the J12 spec change to a DB count, despite the `docs` type) |
| S12-24 | `fa03cb8ba1b096b1e04d0dd9e2327358d3649c6d` | `fix(ai-native): P9 recheck code review defects (DX-337)` (also the J12 spec count) |
| S12-25 | `d40ca041f4b633a7556bc22ee46aa112e0baea17` | `test(ai-native/e2e): QE-J10 waits for the once_then_fail turn's own failure` (spec only; J10 rerun on the fa03cb8b images) |
| S12-26 | `ac45e36529d0925f81644db1d8635e6e82fee7b2` | `docs(ai-native): S12 P9 end-to-end recheck — registers corrected, receipts rerun on fa03cb8b` |
| S12-27 | `8d3a45868f6e6d6a01333e5d36237601868ca4e6` | `fix(ai-native): the read model names the registration lock; second recheck fixes (DX-338)` (contract field, FE, real specs) |
| S12-28 | `fac36687` | `docs(ai-native): S12 P9 second recheck — registers re-graded, receipts rerun on 8d3a4586` |
| S12-29 | `e2ef9889aca3a64b4de4fb40a31bc4c1f353c09a` | `feat(ai-native): S12-P10 receipt evidence, review retry hook, run cancel lane (DX-339…341)` |
| S12-30 | `45b95065aeeb4f4b9f89ff7033dcb55e3513c038` | `feat(ai-native): S12-P10 batch composer, assessment form, chart pan/zoom/timeframe, runtime off switch, F10 cause (DX-342…347)` |
| S12-31 | `d1ac46d7b4becb45e11261a68b85bcbc4995b8f7` | `test(ai-native): S12-P10 QE-J06 composer comboboxes located by role` (spec only; J06 rerun on the 45b95065 images) |
| S12-32 | `afcb7d88ddf3807357155321bfbf74135524b7de` | `test(ai-native): S12-P10 QE-J06 asserts the exact-reuse path` (spec only; J06 rerun on the 45b95065 images) |
| S12-33 | `062fcc1c6531e8027e689bf14017d50388e2902f` | `docs(ai-native): S12-P10 registers re-graded on the 45b95065 receipts (DX-348)` |
| S12-34 | `cc40ca788904e2c87e5318ed0deb02fc2ff98a0a` | `fix(ai-native): S12-P11 — no cancel on a finished run, text never stalls in the buffer` (DX-354, DX-355) |
| S12-35 | `232d0c83f48bce4e0973d66e593fd0cfbee16905` | `fix(ai-native-fe): S12-P11 — real-lane defects on 01–05` (DX-349…353) |
| S12-36 | `ca5dffa754e2e9368bae0c0a408f0286cc7654fd` | `test(ai-native-e2e): S12-P11 — real-lane wave W1–W5, trace redaction, cell worker and hygiene tools` (DX-356, DX-357; this commit alone gives the guard a 15th FAIL, see S12-37) |
| S12-37 | `d2929169f8fc9c6106773c0e9f1259834f03df08` | `chore(ai-native-cell): S12-P11 — leak scan file name the scope guard accepts` |
| S12-38 | `232909d61274bc13ef6eca35a03c3371979d4803` | `fix(ai-native-fe): S12-P11 — 03 review names this draft's head when the gate record is another draft's` (DX-358) |
| S12-39 | `d1113d4a30b8cf18292ef81d601b8055eea6a248` | `chore(ai-native-cell): S12-P11 — sandbox probe reaches the kernel limits; README limits row for the separate worker` |
| S12-40 | `5f4502936552e417cefe38fdd8930ddda2f4e12e` | `docs(ai-native): S12-P11 registers re-graded on the d1113d4a receipts (DX-358)` |
| S12-41 | `afd48dcd674a5ccfb7b068b6f7ef0287436bcd82` | `fix(ai-native): staged artifacts become READY — storage_ref CHECK (migration 181), retry-safe ingest, profile read count` (DX-359, DX-360, DX-362) |
| S12-42 | `2088c7d546dc3eddcf0773585fed0afcfe85bd16` | `fix(ai-native-fe): long sources scroll inside the editor, 04 names a pacing wait, oversize save says why` (DX-361) |
| S12-43 | `5efe9df5dae9292de8b6fcb3ca8b6c1230044705` | `test(ai-native): S12-P12 real-browser specs and the cell's question card TTL switch` |
| S12-44 | `199ea84edfa19833455f6c898c4278c1fcb34d02` | `docs(ai-native): S12-P12 registers re-graded on the 5efe9df5 receipts (DX-363)` |
| S12-45 | `5bb5c0d78853f216cca8898a1cc73d5a3233ff25` | `fix(ai-native): 02 dock keeps Save and Check in view at 1280 × 800; Save reason follows the open draft; one card per call per task` (DX-364, DX-365, DX-366) |
| S12-46 | `a4d0f0fc29b0812c9a4d8788baaa74b66a6984c0` | `test(ai-native): S12-P13 real specs and cell probes — effective flags, cancel, worker faults, retention, restore read` (DX-367, DX-370) |
| S12-47 | `e7485776b241b6692de655bb18538e3ddca11faf` | `docs(ai-native): S12-P13 registers re-graded on the a4d0f0fc receipts (DX-368…370)` |
| S12-48 | `1479f572ac327f34b7a90cf62a8fe33d4c46f9cb` | `fix(ai-native): S12-P14 — admit a worker result only when it is the job's (DX-371, QE-T079)` |
| S12-49 | `6391f7dbac0f2d25d0c88116e18651b42f401f0c` | `feat(ai-native): S12-P14 — owner-only artifact directories (DX-372) and the read_history test scenario (QE-T062)` |
| S12-50 | `220630b99f2439677e0008dc62bca75065ca7f53` | `fix(ai-native): S12-P14 — a checkpoint reads its carried records again (DX-373, QE-T069)` |
| S12-51 | `9c4d2dcdcdcc6cbe857ff8d8dbb8fb768db327b1` | `test(ai-native): S12-P14 — real specs for worker result, finalize crash, history paging, checkpoint records, manual OFF/ON smoke, review recovery` (the review-recovery checks landed inside `qe-j05-agent-actions.real-spec.ts`; no separate review-recovery file is in the commit) |
| S12-52 | `9e9b66fcdfe83a6cea2545064e50445745ed4ce4` | `test(ai-native): S12-P14 — two real specs wait as the person would (closing run)` (DX-374) |
| S12-53 | `5048d5fa60eed5c5b39a213311b558088ae5dc24` | `test(ai-native): S12-P14 — the research smoke compares alpha-wide screens by kept values` (DX-374) |
| S12-54 | `184c3d3a081b832835ce7970a95eae5356b06b38` | `docs(ai-native): S12-P14 registers re-graded on the 9e9b66fc receipts (DX-371…374)` |
| S12-55 | `e98d7a5deecb2afe065cc1a1ec63ab733b4281c4` | `feat(ai-native): S12-P15 — test adapter reads each lane on its own` (DX-381) |
| S12-56 | `144488494b7a80d4eebad8ff16bc3d1fc5e6caf8` | `fix(ai-native): S12-P15 F28 — one active AI run per actor holds under concurrent approvals on PostgreSQL` (DX-376, DX-377) |
| S12-57 | `f73fdb09cf72bbd9cb4adf9e65d4c9b7f1af4621` | `test(ai-native): S12-P15 real specs — gateway lanes, report read-only, dispatch 5xx, field manifest, additive fields, load, quality / cost` |
| S12-58 | `a0d68ffa` | `test(ai-native): S12-P15 — dataset metadata real spec (QE-T005 metadata half)` |
| S12-59 | `cffa3e755f515fe72bb14b360f37156feb2744ce` | `docs(ai-native): S12-P15 registers re-graded on the f73fdb09 receipts (DX-375…381)` |
| S12-60 | `750b26c7` | `fix(ai-native): S12-P16 F29 — the causal cutoff of the pinned MARKET bindings reaches the plan and the note and preview paths` (DX-382) |
| S12-61 | `731361ab` · `ffd6c0a0` · `a74bba24` | `test(ai-native): S12-P16 — causal cutoff real spec (QE-T067, causal half of QE-J09)` and its two corrections |
| S12-62 | `3c47b1408cbc3bdae3bba6246cf9284a3a85de2b` | `fix(ai-native): S12-P16 — a session total never reads REPORTED past an attempt that reported nothing (DX-369 b, QE-T071)` (DX-384) |
| S12-63 | `d4015111` | `test(ai-native): S12-P16 — the concurrent manual spec waits past a HELD continuation` |
| S12-64 | `c795afa3` | `test(ai-native): S12-P16 — the causal cutoff spec runs the analysis half of QE-J09` |
| S12-65 | `fcb11dbc` | `docs(ai-native): S12-P16 registers re-graded on the 3c47b140 receipts (DX-382…384)` |
| S12-66 | `461beabc` | `fix(ai-native): S12-P17 F19 — a DRAFT ref is judged, and the scripted adapter reaches the last two read tools` (DX-385, DX-386) |
| S12-67 | `63912887` | `test(ai-native): S12-P17 gateway read and batch tools on the cell` |
| S12-68 | `267c4869d36cdbeb588e202c1f581967ace0f6ac` | `test(ai-native): S12-P17 Stop after a tool receipt, run progress and readout values` (scenario `receipt_then_stop`, DX-386) |
| S12-69 | `1a900757` | `test(ai-native): S12-P18 — entries of 00, read routes and task controls on the cell; J06 reads its first node from what pacing allowed` |
| S12-70 | `8e3200eb` | `test(ai-native): S12-P18 — Open 05 Read and the event cursor of Resume on the cell` |
| S12-71 | `1c3c558d` | `docs(ai-native): S12-P17 registers re-graded on the 267c4869 receipts (DX-385…387)` |
| S12-72 | `606e9cae` | `fix(ai-native): S12-P19 — defects the real lane found on 01–06, attachments judged, a workspace's own alpha reads before its first run` (DX-388, DX-389) |
| S12-73 | `f774c35f` | `test(ai-native): S12-P19 real specs for the shell, 01–06 and the bar tools` |
| S12-74 | `86450f04b5759aaccd22320b1e193d391ba6a6c2` | `test(ai-native): S12-P21 — closing run corrections: read_more searches a word its token match can reach, four specs fixed` (DX-391) |
| S12-75 | `899ebcab` | `test(ai-native): S12-P21 — two assertions read what the server answers` |
| S12-76 | `b5406fa2` | `test(ai-native): S12-P21 — empty checks an independent grade found, two flaky DB tests` (DX-390, DX-391) |
| S12-77 | `06f9411d` | `docs(ai-native): S12-P19 registers re-graded on the 86450f04 receipts (DX-388…391)` |
| S12-78 | `e1edb2bc` | `fix(ai-native): S12-P20 — defects the last rows found on 00–06 and the gateway` (DX-392) |
| S12-79 | `3e1504d1` | `fix(ai-native): S12-P20 — Regenerate on the head goes out as authoring.request` (DX-392) |
| S12-80 | `5737e24096f323ea3947c97d3afa293e4b7b1d5d` | `test(ai-native): S12-P20 — 22 specs through the rows left` |
| S12-81 | `104e1665` | `test(ai-native): S12-P20 — closing run corrections on the same images` (DX-395) |
| S12-82 | `431353cc` | `test(ai-native): S12-P20 — checks an independent grade found empty` (DX-395) |
| S12-83 | `94969135` | `docs(ai-native): S12-P20 registers re-graded on the 5737e240 receipts (DX-392…395)` |
| S12-84 | `b63f3c85` | `fix(ai-native): S12-P22 — what the short rows lacked` (DX-396) |
| S12-85 | `3db89365` | `test(ai-native): S12-P22 — specs through the rows, retired specs` |
| S12-86 | `b21dcbaa1780c511719d45154d9690fb3f3613ed` | `fix(ai-native): S12-P22 — Drawer keyboard, read_progress scenario, two spec corrections` (DX-399) |
| S12-87 | `4a1b6817` | `test(ai-native): S12-P22 — closing run corrections on the same images` (DX-402) |
| S12-88 | `1bcb518a` | `test(ai-native): S12-P22 — checks an independent grade found empty, stale limitations` (DX-402) |
| S12-89 | `f5da82de` | `docs(ai-native): S12-P22 registers re-graded on the b21dcbaa receipts (DX-396…403)`; carries one in-process test of the repeated id |
| S12-90 | `b45b6991` | `fix(ai-native): S12-P23 — provider kit gaps on the cell, stopped-turn Retry on 02–06` (DX-404, DX-405) |
| S12-91 | `897f230e` | `test(ai-native): S12-P23 — specs for the kit gaps and the stopped-turn Retry` |
| S12-92 | `655fe863` | `fix(ai-native): S12-P24 — a turn the provider marked not retryable names no retry` (DX-406) |
| S12-93 | `85f2ef503b65871c79985d46e5a2f8ffbc655da9` | `test(ai-native): S12-P24 — two P23 specs corrected after their first real run` (DX-409) |
| S12-94 | `d2e6b09d` | `test(ai-native): S12-P24 — align-digest clicks Register before the page reads the moved head` (DX-408) |
| S12-95 | `4784f3c4` | `test(ai-native): S12-P24 — the kit map reads what the store holds, names what it cannot` (DX-408) |
| S12-96 | `f169137c` | `docs(ai-native): S12-P23/P24 registers re-graded on the 85f2ef50 receipts (DX-404…409)` |
| S12-97 | `aabdb252` | `fix(ai-native): S12-P25 — the test adapter states its bridge calls, usage with a cut` (DX-410) |
| S12-98 | `10e1aeec` | `test(ai-native): S12-P25 — the kit's remaining checks on the cell` |
| S12-99 | `0d55ebd1` | `fix(ai-native): S12-P27 — the next action starts from a context write's answered revision` (DX-411) |
| S12-100 | `d589c47bfae120a4263480594affafba2e127fa4` | `test(ai-native): S12-P27 — three spec fixes from the closing run on 10e1aeec` (DX-413) |
| S12-101 | `925d9a81` | `docs(ai-native): S12-P25/P27 registers re-graded on the d589c47b receipts (DX-410…413)` |
| S12-102 | `e691d2b1` | `docs(ai-native): S12-P27 — closing-run counts corrected (DX-414)` |
| S12-103 | `449755f3` | `docs(ai-native): S12-P27 — DX-414 recounts 5737e240 too` |
| S12-104 | `29607a05` | `feat(ai-native): S12-P28 — AI Native Loop is its own sidebar entry under QuantBT Backtest` (DX-415) |
| S12-105 | `2cd7009e` | `feat(ai-native): S12-P28 — links from AI Native to the QuantBT objects it names` (DX-416) |
| S12-106 | `42a024332ceb0d8a63c9d74e39c42590ff5e09e5` | `test(ai-native): S12-P28 — real specs for the sidebar split, the kit's last stored reads` |
| S12-107 | `f807bedd4fb6fa07c2535acae9a79cd7075d68fa` | `test(ai-native): S12-P28 — three spec corrections from the closing run on 42a02433` (DX-418) |
| S12-108 | `6f5884c0f23949e4bcabd216953e53939fd1672c` | `test(ai-native): S12-P28 — S06 reads what the model received` (DX-418) |
| S12-109 | `14460945` | `docs(ai-native): S12-P28 registers re-graded on the 42a02433 receipts (DX-415…418)` |
| S12-110 | `cf9193d4` | `fix(ai-native): S12-P29 — approval states read true on the snapshot; lexical search matches id parts` (DX-423, DX-424) |
| S12-111 | `2de60b15` | `feat(ai-native): S12-P29 — links from QuantBT into AI Native, bounded read after a receipt` (DX-419…422, DX-425) |
| S12-112 | `14029521` | `test(ai-native): S12-P29 — real specs for the reverse links, modelled events and navigation rows` |
| S12-113 | `5888149e` | `fix(ai-native): S12-P29 — a cold view reads no snapshot; the adapter's lexical query` (DX-421) |
| S12-114 | `743e5b50` | `test(ai-native): S12-P29 — closing evidence the independent grade asked for` |
| S12-115 | `49ca7309` | `fix(ai-native): S12-P29 — Send waits past a read replaced twice` (DX-421) |
| S12-116 | `f4f7414c81c12a1ba889a336fc2509d03c01dd93` | `test(ai-native): S12-P29 — the lexical spec waits for the task's end` |
| S12-117 | `d1feea4272ecd5282977970d1066783133b04eb6` | `test(ai-native): S12-P29 — two spec corrections from the closing run on f4f7414c` (DX-426) |
| S12-118 | `37341e72aa9e237c52179490359508c974b4e03b` | `test(ai-native): S12-P29 — the modelled census pages through the run list` (DX-426) |
| S12-119 | `df0060ab` | `docs(ai-native): S12-P29 registers re-graded on the f4f7414c receipts (DX-419…426)` |
| S12-120 | `25e92f80` | `feat(ai-native): S12-P30 — the agent reads alpha and atlas as the session owner` (DX-431, DX-432) |
| S12-121 | `84aa5067` | `feat(ai-native): S12-P30 — walk-through fixes and saved budget defaults applied` (DX-428…430) |
| S12-122 | `26cf69df` | `test(ai-native): S12-P30 — real specs for the Library's next page, cell counts` (DX-434) |
| S12-123 | `bb5fcde5` | `fix(ai-native): S12-P30 — a draft read that failed is typed UPSTREAM` (F66) |
| S12-124 | `55df2b8f` | `test(ai-native): S12-P30 — real specs for what P30 changed` (DX-435) |
| S12-125 | `97dc57aa` | `fix(contracts): S12-P30 — snapshot records the rag-coverage pack it tracks` (F67) |
| S12-126 | `3d130e7c` | `fix(ai-native): S12-P30 — a stream event no longer replaces the snapshot read` (DX-437, F72) |
| S12-127 | `a203d82649713d42655eecf328ef4d327594dd28` | `test(ai-native): S12-P30 — the closing evidence the independent grade asked for` (F68) |
| S12-128 | `5fa6f496fdfff2c6b42e128bbf30a37f5efb01e9` | `test(ai-native): S12-P30 — the decisions spec reads the status line that stays` (F74) |
| S12-129 | `2733b66f134397f528bc6b9c5fc7f62b08c5bfd0` | `docs(ai-native): S12-P30 registers re-graded on the a203d826 receipts (DX-427…438)` |
| S12-130 | `bdf02173` | `fix(ai-native): S12-130 an analyses list read is not replaced by a burst (F73); 02 scope line follows the budget row (F71)` (F73 corrected by DX-439) |
| S12-131 | `0d07db7e` | `test(ai-native): S12-131 two receipt records corrected (F71)` |
| S12-132 | `02cf4128` | `test(ai-native): S12-132 the burst spec reads the analyses list and the last event (F72, F73)` |
| S12-133 | `6f305579860456161c0745c9e6de17281622f01e` | `test(ai-native): S12-133 the burst spec reads the head through context.request` |
| S12-134 | `61ba9a48` | `test(ai-native): S12-134 the burst spec counts a read as aborted only when it has no answer (F75)` |
| S12-135 | `9b39bf31` | `test(ai-native): S12-135 the burst spec's assertion line parses` |
| S12-136 | `9605f857` | `test(ai-native): S12-136 the burst spec compares the page's own snapshot read with the server's` |
| S12-137 | `4d133dc8` | `docs(ai-native): S12-137 comments no longer state F73 as a defect` |
| S12-138 | this commit (P31 docs) | `docs(ai-native): S12-P31 registers on the 6f305579 receipts (DX-439…442)` |

Code head of the tested cell: `6f305579860456161c0745c9e6de17281622f01e` (S12-133). The closing run is on fresh cell volumes (teardown, same env, data snapshot and flags), analysis in the separate worker; S12-134…136 change one spec, rerun on the same images, S12-137 changes comments only, and S12-138 is documentation.

The trailer line of the first section (`Claude Fable 5.1`) is history; commits from S8 on carry `Claude Opus 5.5`.

## S12 · A3 final closeout (all backend except the native provider, FC-01…FC-06, 2026-11-03/04)

Base of this round: `9d618e51b89f481a2bc00f354e5a663d067912ed` (P31 + comments). Waves: FC-01 (A3-01), packets A3-A…I (A3-02…09), wave 2 W2A…W2E (A3-10…16), first closing triage (A3-17), wave 3 W3A…W3C (A3-18…22), second closing triage (A3-23…27), W3E (A3-28…30). Product code head of the closing-3 cell: `35b882fc65a6ec0cd5332cec6dc654b9444725c2` (A3-28); test code head `ed98d9ca13725185b76e7e827d3effc41df9c269` (A3-29); the cell was exported at `1f39275e091240e2e9bcaa8312d95aad418263d8` (A3-30, docs). Every commit: hooks on, `Vuong` author, no `--no-verify`, nothing merged.

| # | Full SHA | Subject |
|---|---|---|
| S12-A3-01 | `204c18fe6e52158089839fe091c8d7c6e590543e` | `docs(ai-native): S12-A3 FC-01 — A3 owner split, AP-01…04, guard rows and one closing manifest (DX-443…446)` |
| S12-A3-02 | `2645d96f85d6171396cabef14c5b4afc3361299d` | `feat(contracts): S12-A3 — session contract for bars, sources, reconcile, authority, origins and summaries` |
| S12-A3-03 | `9e65265e04c3ae36e2fb1339e56fec62332386f5` | `feat(ai-native): S12-A3 — backend the AI Native core needed (U-R1…U-R6, C1–C6, B1–B4, F41, session, budget)` |
| S12-A3-04 | `c4b545b76a669969f12f0e9927e4a4b6ca7228ca` | `feat(portal-api): S12-A3 — bounded research dataset bars and the helper preview port` |
| S12-A3-05 | `79abbaec2481a9dadc107cca0f9d13a7b4b789db` | `feat(ai-native-fe): S12-A3 — screens for the closed backend, DX-400 rows and the UX rulings` |
| S12-A3-06 | `f6fb4a08216f5f40d243be205d53cad365d4cb57` | `test(ai-native): S12-A3 — unit, DB and real specs for the closeout` |
| S12-A3-07 | `20707a889d83e5f9fc19a800330224ee27f4cb2c` | `chore(execution): S12-A3 — n29 pins registry revision 8, two scripts pin Journey 6` |
| S12-A3-08 | `87e4d02d1431f874561a392bee9f1117a857abbf` | `docs(ai-native): S12-A3 — scope entries per path, impact register, packet as-builts (DX-447…456)` |
| S12-A3-09 | `bb8c18e2a09cb70c6ca096b3ed374b2c37da7939` | `docs(ai-native): S12-A3 — scope entry for the Journey 6 upgrade expectation` |
| S12-A3-10 | `5550550f17b089dd132bdd1cbefcb2d68837546e` | `feat(contracts): S12-A3 wave 2 — refusal facts, full-verification record, §8.6 qualification workload` |
| S12-A3-11 | `edee51f52362f523aef57e069788101af0c76064` | `feat(control-api): S12-A3 wave 2 — one compute occupancy, refusal facts, full verification, gateway order` |
| S12-A3-12 | `1bd60388c5f32055cebb040b3b6d9c1b83cd5e83` | `feat(portal-api): S12-A3 wave 2 — worker receipt retry (F12), refusal facts from the child (F10b)` |
| S12-A3-13 | `5186d375a2a29d651fa094ea5bf8869e559b1269` | `feat(portal): S12-A3 wave 2 — cited metric focus, one New Run prefill order, full-verification record on 05` |
| S12-A3-14 | `5e0e9d11cfe0c85756076349dc9fe6cc8ece594b` | `docs(ai-native-loop): S12-A3 wave 2 — DX-457…462, as-builts W2A…W2E, impact rows, scope entries` |
| S12-A3-15 | `f2c79a5b089b83cdc0ea4fb996fd762357f49a3d` | `fix(ai-native): S12-A3 — 03 Branch to edit pins the child draft` |
| S12-A3-16 | `fbf8aa21464aacdc5b5f8049c31f2915d5754397` | `test(ai-native): S12-A3 wave 2 — real specs for W2A…W2E; closing specs moved to A3 behaviour` |
| S12-A3-17 | `26b2b99445036d6996ee5890262ae012cea99cf5` | `docs(ai-native-loop): S12-A3 — first closing triage (DX-463), RAG field inventory §9` |
| S12-A3-18 | `f7865b62a5b613db0f2b6af1fd8616f50b7c13a8` | `feat(control-api): S12-A3 wave 3 — scripted preview with contract pins, second scripted profile, test-adapter consent, pipeable smoke kit` |
| S12-A3-19 | `f7b851a982c64c3bc266d18863bb57bb5971a75b` | `feat(portal): S12-A3 wave 3 — 04 legend and inspector, brush on 03/04, Lineage into 05, Plot helper, registered-elsewhere reason` |
| S12-A3-20 | `0aee77cfeeb4b2b483fca8bcc705b2452725b26b` | `test(ai-native): S12-A3 wave 3 — real specs for the open core rows; closing-2 spec fixes` |
| S12-A3-21 | `379ad21bb07bdae03d2a5eb5c3af4bc56104fc89` | `docs(ai-native-loop): S12-A3 wave 3 — DX-464…469, as-builts W3A…W3C, provider kit §7, impact rows, scope entries` |
| S12-A3-22 | `832aa150686a4802f56f4323b3b6082bffce64d4` | `feat(ai-native): S12-A3 — RAG field manifest 0.6.0 for the Hub's execution refusals; New Run spec on the Context step` |
| S12-A3-23 | `4fe15f8797c994fd30cbbfcff886dbf6b3407fa5` | `fix(portal): S12-A3 — 04 attention-row Reconcile reads the server affordance` |
| S12-A3-24 | `4a0853bc66355f4ff772f3f79445a8e95a67fcf0` | `fix(portal-api): S12-A3 — terminal progress event waits out a Control API restart (F12)` |
| S12-A3-25 | `2f3220ff8272ced185b462b270f5cf034b2ab42c` | `test(ai-native): S12-A3 — second closing triage, ten real-spec fixes` |
| S12-A3-26 | `a0ce65bfb964b78cb47465c78c549cd061ae7b93` | `docs(ai-native-loop): S12-A3 — DX-471/472; cell image carries the preview loader's two definition files` |
| S12-A3-27 | `1a25ad5bfd9c6986188bbc87ac6982f7b9ae45ad` | `fix(portal-api): S12-A3 — keep the original terminal flush line (additive wiring cap)` |
| S12-A3-28 | `35b882fc65a6ec0cd5332cec6dc654b9444725c2` | `fix(portal): S12-A3 W3E — event re-reads never cancel the read in flight; gap recovery per session (F76)` |
| S12-A3-29 | `ed98d9ca13725185b76e7e827d3effc41df9c269` | `test(ai-native): S12-A3 W3E — burst spec with a request classifier and a typed burst receipt` |
| S12-A3-30 | `1f39275e091240e2e9bcaa8312d95aad418263d8` | `docs(ai-native-loop): S12-A3 W3E — stability_burst.sh runner, DX-473…476, as-built, impact note` |
| S12-A3-31 | `3c1564c86ed145fe775013cb8d90136b8c0aef8e` | `fix(ai-native): S12-A3 closing 3 — 03 offers Test parity while the chart shows the head's target; parity previews readable by id` |
| S12-A3-32 | `f64c14a8617486a5a77bc743c496447637d5683e` | `test(ai-native): S12-A3 closing 3 — nine real-spec fixes, the 00–06 walk spec, weak entity-tag comparison in the burst classifier` |
| S12-A3-33 | `74e9957297d046c0155941d04f4549472cc806e0` | `docs(ai-native-loop): S12-A3 — DX-477 (third closing, walk, burst), DX-478 (triage), cell flag slots, test-adapter keys, COMMIT_PLAN §S12-A3` |
| S12-A3-34 | `df1ee61020758eab424bfc74f6b329620dd4d32a` | `test(ai-native): S12-A3 closing 4 — two real-spec fixes (nav-lane pin write, unknown-lookup Q-08 branch)` |
| S12-A3-35 | `64a53939f7dfba58e32bb89508fecec9b868adaa` | `docs(ai-native-loop): S12-A3 closing 4 — registers, report, closing manifest, hand-off §0, phase report (DX-479)` |
| S12-A3-36 | `abb978ab5c73bf15e2c539b31522dbfdc311d4cc` | `docs(ai-native-loop): S12-A3 — COMMIT_PLAN rows 34–36, closing manifest pins the closing-4 spec commit` |
| S12-A3-37 | this commit (audit closure) | `docs(ai-native-loop): S12-A3 audit closure (DX-480) — registers aligned with closing 4, §16.5 columns, receipt totals with failed attempts` |

Code head of the closing-4 cell: `74e9957297d046c0155941d04f4549472cc806e0` (A3-33; product code A3-31, test code A3-32). The two spec fixes the closing-4 reruns used are A3-34 (`df1ee610`, after the run set); the closing-4 docs commit (A3-35) carries the registers, the report, the closing manifest and HANDOFF §0; `CLOSING_MANIFEST.json` pins `test_code_sha` to A3-34 and `docs_sha` to A3-35 (this follow-up only renames the rows).

## S12 · A4 Track T (non-provider QA / CI closeout, QA-01…QA-10, T0 → T_FINAL, 2026-11-05/06)

Base of this round: `404d5f0c76e520650be3e11c61f3342eac63b71a` (T0, the A3 audit closure; A3 base `7818d563` stays the review base). Authority: Bobby's A4 (2026-11-04); the go-ahead and the blanket approval of the manifest entries by Vuong in chat (2026-11-05 / 06, AP-A4-1). Packets A4-A…E were built in their own worktrees from T0 and integrated by the lead on the server checkout through the hooks (one replay per group, no `--no-verify`, no reset, no rebase); every commit is small and carries `Co-Authored-By: Claude Fable 5.1`. Closing 5 ran on `383d1e22` (DX-484); the final closing (closing 6, DX-485) runs on the tested checkout named in `CLOSING_MANIFEST.json`.

| # | Full SHA | Subject |
|---|---|---|
| S12-A4-01 | `b6f13f72adc507c924af96dc5220389b294e5e74` | `test(ai-native): A4-A — F78 is a spec defect: Library row found by data-run-id, QUEUED-row guards, real spec QE-A4A-library-ready` |
| S12-A4-02 | `16af34827811ea68eb92719a24cfe7cea8aec571` | `feat(ai-native): A4-B — F77 heading outline on 00–06 and F63 dock tools enabled exactly when their action row is` |
| S12-A4-03 | `80bdc732c1ee43e7a33d4abf858674fa7ca62301` | `feat(ai-native): A4-C — sizing consistency template → pack → plan → run (QF-03-16) and the decision / DX-400 lineage` |
| S12-A4-04 | `4625704e4b1dcc9cb260e3cac5d1e5f0581d3f46` | `feat(ai-native): A4-D — two-replica worker fencing with a claim-epoch ledger, ADMIN workers read, cell replica slot; Mode 4 / 5 and native imported readiness` |
| S12-A4-05 | `f5ec5d03fb6bcdf00e2fa24280f0e598790d57b4` | `feat(ai-native-loop): A4-E — the closing harness in the repo: clean-checkout bootstrap, lanes with baseline sets, closing runner, review-pack export` |
| S12-A4-06 | `6e804e8db4eb37bb449a443df62734c2ec5710dc` | `feat(contracts): A4-D — GET ops/workers (aiNativeOpsWorkersGetV1) in the AI Native session OpenAPI, generated types, snapshot and zod wire` |
| S12-A4-07 | `712bf56e11488725b452f4cc9a59deadb03df0c1` | `docs(ai-native-loop): A4 Track T wave 1 — scope resolution pack (QA-10), the runLibrary.test.tsx scope entry and approved hunk (AP-A4-1, Vuong in chat)` |
| S12-A4-08 | `82c9b8e59e6dad7c407f12aa323e8e79b8e85a00` | `feat(ai-native-loop): closing runner — the two-replica fencing slot (AR-4, kind worker, WORKER_KILL_HOOK) and qe-p13-provider-off in the adapter-off slot` |
| S12-A4-09 | `88dfddfb43411c98cbb12c906fb95d6a9ac95e00` | `docs(ai-native-loop): A4 wave 1 registers — DX-481, F78 reclassified as a spec defect, F79 / F80 load flakes, lineage columns of the 8 decided rows` |
| S12-A4-10 | `509cd37e1aaf67c00bb849df633f3c62824a9a42` | `test(research): A4 QA-02 — the Research Loop visual lane answers the AI Native availability and run-origins reads; scope entries for the visual baselines` |
| S12-A4-11 | `36de0575aaceec5c4fe783f37b17e3300997437a` | `fix(ai-native): A4 QA-02 — the fixture lane answers the shell's availability, preferences, loop summary, analysis list and continuation runner reads (F83)` |
| S12-A4-12 | `920a68b7719f3ae367cbc9bb7e5f32c3dbb36b79` | `test(visual): A4 QA-02 — 20 baselines re-recorded after a before / after review (9 Portal Map for registry revision 8, 11 Research Loop cells for the AI Native entries)` |
| S12-A4-13 | `ef21fd616361c1ef9939691356d4b93e267a9120` | `fix(ai-native): A4 QA-03 — the dock toolbar wraps instead of scrolling (axe scrollable-region-focusable, no tab-stop attribute), the fixture lane's notional pin, the headings spec` |
| S12-A4-14 | `383d1e22318f93399643775e7f62486548b21f71` | `fix(ai-native-loop): closing runner — the exported cell tree keeps world-readable modes (umask 022); under umask 077 the rootless containers could not read their bind mounts` |
| S12-A4-15 | `08c339c24c5c1af8ec0073344cd0a022a00e1a99` | `revert(ai-native): A4 QA-03 — the dock toolbar scrolls again (the wrap pushed Save below the 1280 × 800 frame, closing 5 qe-p13-dock-1280); F84 stays open for an owner ruling` |
| S12-A4-16 | `81632606080847e76a1a8e9d60bb0df9cc969913` | `test(ai-native): A4-C / A4-D real specs — the requested spec read from the plan's node; the fence job's budget inside AI_NATIVE_ANALYSIS_LIMITS (closing 5)` |
| S12-A4-17 | `8954fd2aa3c2a75fd7d9af8f3494d7c3434191fc` | `fix(ai-native): A4 QA-03 follow-up — Skip to conversation bypass block in the shell (F86); the headings spec asserts it and records the Tab-alone count` |
| S12-A4-18 | `ba2ec36261b1b41b530ca1289fb9f0bcbccc17c5` | `docs(ai-native-loop): A4 registers — closing 5 on 383d1e22 (DX-484), F86, the five A4 as-builts, SCOPE_RESOLUTION_A4 §4, QE-T047 note` |
| S12-A4-19 | `f75ac644758d72518b252ba18c4f7d9bdcba68cc` | `test(ai-native): A4 closing 6 — two real-spec fixes: j05 clicks Check plan only once it is enabled (a pin field drawn after the first fill pass), j08 pins the draft that holds the registration lock` |
| S12-A4-20 | `98257712b9813008201386ea132409340d576229` | `test(ai-native): A4 closing 6 — qe-w5-walkthrough-recheck reads a disabled tool's reason in the same evaluation as the id that names it` |
| S12-A4-21 | `5981ffa13d2f922ac42785751daf60b576aa12cf` | `test(ai-native): A4 closing 6 — qe-p28-nav-split pins the draft that holds the registration lock (as QE-J08)` |
| S12-A4-22 | `b0905e3c0b667c7847933f036ba231cf879c5e0a` | `docs(ai-native-loop): A4 closing 6 on ba2ec362 — registers regenerated from its receipts, DX-485, F87, HANDOFF §0 (A4), phase report S12_A4, COMMIT_PLAN §S12-A4` |
| S12-A4-23 | `83bcac1fd086919446d0fc759808890ff702f03a` (T_FINAL) | `docs(ai-native-loop): A4 — findings F63 and F77 read closed by A4-B, F70 and F79 carry the closing 5 / 6 record` |
| S12-A4-24 | `d0dd8686531b346c983c8c7ee58252807354c125` (the T_FINAL manifest commit) | `docs(ai-native-loop): A4 — CLOSING_MANIFEST.json v2 pins tested ba2ec362, test 5981ffa1 and final hand-off 83bcac1f; COMMIT_PLAN rows 22–24` |
| S12-A4-25 | `33ae981cad0d5f6fcdba659f04726616e063fb1d` (T_FIX, product) | `fix(ai-native): 05 readout tools read the Hub's NOT_PUBLISHED answer for a run in progress as evidence pending (F88)` |
| S12-A4-26 | `98f7c628877d92e08fa6f0698a5e1ece0bdc376d` (T_FIX, test; closing 7 candidate) | `test(ai-native): QE-A4B-dock-05-pending real spec — the pending-evidence state of the 05 readout tools on the cell` |
| S12-A4-27 | `c818f7b37fa205061dc1ea87c3e2f7b5c2de00a8` (T_FIX, product) | `fix(ai-native): 05 reads the Hub again while the pinned run is in progress (A4 T_FIX, F89)` |
| S12-A4-28 | `b6fd5d3800641766b19295347b77164145ad0014` (T_FIX, test; closing 8 candidate) | `test(ai-native): F89 unit — the in-progress Hub re-read predicate, delay and query wiring (A4 T_FIX)` |
| S12-A4-29 | `c969b78854d4e8a48d0d6fdd0a6decf48301c7fb` (T_FIX, test; closing 9 candidate) | `test(ai-native): F90 — the a11y walk waits for the snapshot to offer Send before it Tabs past the composer (A4 T_FIX)` |
| S12-A4-30 | `84d0ac6ad27469a22dd3b2d5b1cd522f50f077b4` (T_FIX, product) | `fix(ai-native): 01 Start entries wait for the session's own drafts.create row (A4 T_FIX, F91)` |
| S12-A4-31 | `c8d89c28ffbaaeacdd1a7a191ba0a57081411d8c` (T_FIX, test; closing 10 pre candidate) | `test(ai-native): F91 unit — with a session whose snapshot is on its way the Start entries wait, nothing is created unpinned (A4 T_FIX)` |
| S12-A4-32 | `ca431a50b34bc8e6b0b10468b97059bc8e0c26ed` (T_FIX, test; closing 10 candidate = tested) | `test(ai-native): F92 — QE-P22A-start-cold registers its own version when the cell has none (A4 T_FIX)` |
| S12-A4-33 | `26e148cf38b2861fee8bd379afaea486e7de4fe5` (T_FIX docs = final_handoff_sha) | `docs(ai-native-loop): A4 T_FIX — audit fixes, F88 / F89 / F90 / F91 / F92, closings 8 / 9 / 10 on b6fd5d38 / c969b788 / ca431a50, registers regenerated, DX-486, HANDOFF §0, S12_A4, COMMIT_PLAN rows 24–34` |
| S12-A4-34 | the manifest commit after it (T_FIX manifest; never names itself) | `docs(ai-native-loop): A4 T_FIX — CLOSING_MANIFEST.json v2 re-pinned to tested ca431a50, product 84d0ac6a, test ca431a50 and final hand-off 26e148cf` |

Code head tested by closing 5: `383d1e22318f93399643775e7f62486548b21f71` (A4-14); its four real failures were answered by A4-15 (revert), A4-16 (two spec fixes) and A4-17 (the bypass block, F86). Code head tested by closing 6: `ba2ec36261b1b41b530ca1289fb9f0bcbccc17c5` (A4-18; product code A4-17, harness A4-14). The three spec fixes the closing-6 reruns used are A4-19…21 (after the run set, run from the cell's export tree against the same cell); A4-22 carries the registers, HANDOFF §0 and the phase report, A4-23 the finding rows the manifest's ledger reads (T_FINAL); `CLOSING_MANIFEST.json` (A4-24) pins `tested_checkout_sha` to A4-18, `test_code_sha` to A4-21 and `final_handoff_sha` to A4-23, never its own sha.
