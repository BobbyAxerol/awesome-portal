# S11 · CA-23 regression result (server, same environment)

status: RUN by the lead on primus-research, 2026-10-25 (`RUN_ID s11ca23_20261025010609`), following `S11_CA23_REGRESSION_PLAN.md` steps 0–6 and 8 with one change: raw output in `<server scratch>/ca23` (outside the repository). Node v20.20.2, Python 3.10.12, test cell `127.0.0.1:55432` only, three fresh databases created and dropped. Baseline `5939a3a5f654b54763207bcfa9b95c3cd8dd161c` (S11 start), candidate `839e2f0283c8bdb7c9812a8618380dddff67deaa` (wave 3 head; F1 lands after this run).

| Step | Check | Result |
|---|---|---|
| 1 | Baseline tree by `git archive` beside the candidate; lockfiles | 3 / 3 lockfiles identical, `node_modules` linked |
| 2 | Kernel hash `strategy/main.py` | OK |
| 2 | `git diff --numstat` research / strategy / portal_api (except `ai_native`) and Execution V1 / V2 (except the R2 ledger test), `5939a3a5..CAND` and `7818d563..CAND` | 0 / 0 / 0 / 0 lines |
| 3 | Flag-off memory + PostgreSQL + upgrade specs (candidate, fresh DB) | 3 files, 40 / 40 passed |
| 4 | Manual Backtest smoke: `npx vitest run test/research` (194 files), each tree on its own fresh DB, one worker | base 1 799 passed / 3 skipped; candidate 1 799 passed / 3 skipped; receipt diff added 0, removed 0 |
| 5 | Delta through the public read pipeline: P04 golden (output → persist → API) | 1 / 1 on both trees |
| 5 | Delta FE (freezeDetail, searchDetail, newRun, runLibrary.fidelity, compareDetail) | base 203 passed; candidate 289 passed / 1 failed in the full run, then 310 / 310 (with searchQaS06) on two reruns |
| 6 | Whole frontend suite `TZ=UTC npx vitest run` | base 18 files failed (archive artefacts, below); candidate 4 files / 6 tests failed; receipt diff added 1 (`src/research/searchQaS06.test.tsx`), removed 15 |
| 6 | `tsc -b` outside `features/ai-native` | differs only by base-archive artefacts (14 missing `features/planning` module errors on the base tree); `features/ai-native` errors on the candidate: 0 |

## Classification (DX-270)

- **Candidate-only failure `src/research/searchQaS06.test.tsx`** (focus / roving tab stop): rule (1) research and Execution code unchanged (step 2 = 0); rule (2) the spec imports nothing under AI Native; rule (3) not through the shared wiring; rule (4) it **passes on two reruns** (6 files, 310 / 310 twice). Label: timing flake under full-suite load, baseline debt, not an S11 finding.
- **Candidate failures present on the baseline too**: `src/execution/realtimeProducerConsumer.test.tsx` (5 tests), `src/research/FoldTimeline.test.tsx` and `src/research/LinkedWindowCalendar.test.tsx` (F9-08 `axe-core` absent on the server). Baseline debt, unchanged by S11.
- **Base-only failures (15 files)**: `git archive` exports only `apps/control-api`, `apps/portal`, `packages` and `upgrade/ai_native_loop/implementation`, so the base tree lacks the R2 ledger directory and the Planning embed the base specs import. Artefacts of the sheet, not baseline defects; they make the base side of steps 5–6 weaker, never the candidate side.

## Stays NOT_RUN after this sheet

A real built-in Delta run and a real manual Backtest on a granted cell (BR-66 / BR-04), provider lanes (BR-10), load on the test DB (BR-111), the restore drill (BR-110). Widths and keyboard are covered by the Mac strict lane (Q-24).
