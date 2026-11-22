# JOURNEYS_REPORT · journeys A / B / C, one runner, run once in process (S11-C3)

```text
status:     RUN 2026-10-25 · lane IN_PROCESS_MEMORY (S11-C3; E1 context-v1 variant; S11-K2 journey C rows) and IN_PROCESS_TEST_DB (S11-G1) · report schema ai_native.journeys_report.v1
authority:  A: §10.2 (journeys) · §10.4 · CA-12 · CA-23 · CA-24 ; DX-305 (test adapter), DX-306 (honest lanes)
code:       apps/control-api/test/ai-native-journeys/journeys.harness.ts (runner) · cell.ts (in-process cell) · dev-cell-smoke.mjs (prerequisites)
tests:      apps/control-api/test/ai-native-s11-c3-journeys.spec.ts (2) ; ai-native-s11-e1-journeys.spec.ts (context v1) ; ai-native-s11-g1-journeys.db.spec.ts (2, needs TEST_DATABASE_URL) ; report: AI_NATIVE_JOURNEYS_OUT=<file>
summary:    A PASS 5 / FAIL 0 / BLOCKED 0 · B PASS 1 / FAIL 0 / BLOCKED 7 · C PASS 8 / FAIL 0 / BLOCKED 2 (after S11-K2; C was 4 / 0 / 2 at S11-C3)
```

## How each step is judged

- **In-process steps** run on the real controllers and services over memory stores. They use a real session through the real SessionGuard, `app.inject`-style HTTP, and the real Python worker where the step is analysis.
  - A step that used a fixture is labelled `PASS · fixture`.
  - A step that used the S8 scripted test adapter (scripted model events, real gateway) is labelled `PASS · test adapter`.
- **Live steps** need a dev cell. The harness takes the smoke report and works out the step's verdict:
  - Any prerequisite in the step's `requires` that is not READY gives `BLOCKED` with class `Q_ACCESS`. The reason is `BLOCKED_Q_ACCESS: <id>=<verdict>, …` and `blocked_by` lists the smoke rows.
  - Every prerequisite READY but no cell caller supplied gives `BLOCKED … CELL_CALL_NOT_SUPPLIED`.
  - A failed or blocked earlier step gives `BLOCKED` with class `DEPENDENCY`.
  - A live answer that is not the expected one gives `FAIL` with the route and status in `evidence`. The spec proves this with a caller answering 503 on B2.
- No live step ever passes without a live answer, and no evidence is ever invented.

## This run (smoke offline: NOT_READY, see DEV_CELL_MANIFEST.md §4)

| step | verdict | what |
|---|---|---|
| A1 | PASS · fixture | bind a market context (FIXTURE bars) in a fresh session; a VENUE / DATASET binding needs a cell |
| A2 | PASS | EPISODES analysis on the real Python worker (LocalSubprocessRunner) |
| A3 | PASS | READY artifact manifests with digests, code digest, ETag 304 on re-read |
| A4 | PASS | draft from the analysis: origin ANALYSIS (BR-115), scaffold cites the definition, no contract |
| A5 | PASS | reload reads the same draft and revision; no registry / experiment / run side effect |
| B1 | PASS | template draft and its 4 declared pins (BR-60); values come from the person |
| B2 | BLOCKED Q_ACCESS | native gates through the upstream analyser |
| B3 | BLOCKED Q_ACCESS | register DRAFT before evidence (CA-11) |
| B4 | BLOCKED Q_ACCESS | compile READY_TO_APPROVE, one approval of the exact revision |
| B5 | BLOCKED Q_ACCESS | canonical run ADMITTED with a verified run link (CA-12) |
| B6 | BLOCKED Q_ACCESS | progress / evidence on the right lane and revision |
| B7 | BLOCKED Q_ACCESS | readout with sources |
| B8 | BLOCKED Q_ACCESS | child branch or decision record |
| C1 | PASS · test adapter | chat → scripted tool call → real gateway → real analysis service (ANALYSIS_RECEIPT, origin AGENT) |
| C2 | PASS · test adapter | user question answered through the reply route: CONTEXT_ONLY, never an approval |
| C3 | PASS | reconnect: activity `after_seq` returns exactly the tail; snapshot ETag 304 |
| C4 | PASS · test adapter | agent DRAFT plan through `experiments.prepare`: DRAFT only, no approval, no command |
| C4P | PASS · test adapter | `draft.propose_change` on the pinned draft (Build): a PROPOSAL by the AGENT, draft head unchanged (S11-K2) |
| C4R | PASS · fixture | `research.search_lexical` "alpha-p19": lexical READ_RECEIPT from the FIXTURE lexical source (S11-K2) |
| C5F | PASS · fixture | the person compiles a one-node batch plan on the agent's experiment and approves it: one command ADMITTED on the S6 scripted run authority (labelled test double, S11-K2) |
| C5 | BLOCKED Q_ACCESS | live half: the person approves → canonical run (gates as B4 / B5) |
| C6F | PASS · fixture | `POST /reviews` (experiment + the C5F run) → REVIEW task → scripted `reviews.submit` with a DEPRIORITIZE decision proposal → review READY, output stored, no new approval or run (readiness double `ReviewReadyFixtureEvidence`, S11-K2) |
| C6 | BLOCKED Q_ACCESS | live half: review → decision (gates as B6 / B7) |

**B2 blockers, each a smoke row:**

- MISSING_FLAG: `flag.FEATURE_AI_NATIVE`, `flag.FEATURE_AI_NATIVE_DRAFTS`, `flag.FEATURE_AI_NATIVE_AUTHORING`
- NOT_REACHABLE: `service.control-api`, `service.portal-api`
- MISSING_SERVICE: `service.portal-postgres`
- MISSING_PERMISSION: `identity.ai_native_admin`

**Later steps add more blockers:**

- B4 and C5 add the five research flags, `setting.INTERNAL_PRINCIPAL_SECRET`, `binding.imported_alpha`, EXPERIMENTS and DISPATCH.
- B5 adds nats, minio and quant-worker-py.
- B7 adds READOUT and REVIEWS.
- B8 adds CONTEXT_V1 and BRANCHES.

## Limits (leftovers)

- **Live executors.** B2 and B3 have HTTP executors. B4 and B6–B8 answer FAIL `LIVE_EXECUTOR_NEEDS_CELL_*` if ever reached, so they never pass by accident. Building them needs the cell's real responses (T, after Q-ACCESS).
- **Journey C and context v1.** The S11-C3 run used `FEATURE_AI_NATIVE_CONTEXT_V1=false`; S11-E1 added the context-v1 variant (`ai-native-s11-e1-journeys.spec.ts`, C1–C4 PASS, C5 / C6 BLOCKED, F15-19). S11-K2 sets the five research flags + READOUT + REVIEWS in the journeys cell (as the F9-04 boot does) and adds C4P / C4R / C5F / C6F (DX-S11-K2-9).
- **DB lane.** S11-G1 runs journeys A / B / C and the context-v1 variant on the PostgreSQL repositories (`ai-native-s11-g1-journeys.db.spec.ts`, lane `IN_PROCESS_TEST_DB`, server test DB 2 / 2 at wave 4, F15-21); S11-K2 extended its SQL facts (proposal author, USER plan, 1 approval / 1 command, review output, context v1 attempts 3 → 6); the wave-5 server run is 1 337 passed / 17 skipped / 1 todo, vitest exit 0.
- **Live halves.** C5 / C6 keep their ids and smoke gates; they need a granted cell (BR-66, F15-67).
