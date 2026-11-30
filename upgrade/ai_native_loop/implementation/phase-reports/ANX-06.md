# Phase report ANX-06 · V11 §18.1 template · S6 · mini batch (compiler, exact reuse, pacing, Run the rest, controls, screen 04 batch)

status: PROPOSED · BASELINE_RECEIVED 7818d563 · 2026-10-23 · written by the lead from the S6-PLAN design, the S6-B1, S6-B2 (+B2-F1) and S6-A1 package reports, the PV10 browser round and the lead's lane facts. **Exit gate NOT_MET**: batch runs need a dev cell with an ADMIN identity and the research flags (BR-66, BR-04); everything below runs against stubbed upstream services, a scripted run authority and a labelled FIXTURE runtime.

**Phase / title:**
ANX-06 · mini batch · a `FIXED_WINDOW_BATCH` spec (≤ 3 configs × ≤ 3 window sets = ≤ 9 nodes, one p17 run of one trial per node) compiled on the user's session; node keys `<config>.<window>`; comparisons against the baseline config (intended vs CONFOUNDED vs INSUFFICIENT_BINDING); declared exact reuse re-checked before approve and labelled `snapshot not re-resolved`; steer (cheapest by window span, only / first) and remaining-plan revisions that ask a new approval; one approval for the EXECUTE set with a session run budget; AI-side pacing (at most one active AI run per actor, leased READY commands included); `Run the rest` dispatches one node per user request synchronously; pause / resume under a sequence CAS; revoke by the approving user; in-04 cancel behind `FEATURE_AI_NATIVE_RUN_CANCEL` (default off, REAL only); screen 04 batch mode.

**Base / HEAD:** pushed head `01da24d0` before this sprint. `patches/s6-over-01da24d0.patch` (sha256-16 `e8013442d998ba78`, 76 `diff` headers, +19 727 −387) lands as 6 commits `ea810cad..d3e2d9e2` from `commit_plan_s6.py` (guard over the range 83 rows PASS). HEAD after S6: recorded in `COMMIT_PLAN.md`.

**Scope:** control-api `experiments/**` (contract, batch compiler, batch logic / read, store / repository / memory store, service, controller, axis, tools) and `experiments/dispatch/**` (pacing, gates, dispatch-now helper, dispatch-remaining, controls, revoke, run-cancel, batch controller; dispatcher / reconcile / command-read hunks); migration 152; additive `session.contract.ts`, `ids.ts`, `commands.ts`, `config.ts` (2 flags default off, 4 settings), `session.service.ts`, `session.controller.ts` (snapshot query), `gateway/policy.ts`, `ai-native.module.ts`; contracts openapi (+6 paths, 47 components, 20 widened), d.ts, snapshot, `ai-native/experiments/samples/batch-*` (9); frontend `state/verifyBatch.ts`, `screens/VerifyBatch.tsx`, batch mode in `screens/VerifyProbe.tsx`, refusal / axes vocabularies, client routes 10–15; R2 ledger +6 rows consumed, route_count 308 → 314 (1 existing line changed, DX-198). Protected files changed = 0.

**Lanes (server, S6 tree):**

| Lane | Result |
|---|---|
| control-api ai-native specs with the test DB | 25 files, 519 passed, 1 todo, 0 skipped (migrations 145–152 in order; VS-C on PostgreSQL; controls CAS; leased-READY read; approve while paused) |
| control-api build `tsc -p tsconfig.build.json` | pass |
| contracts snapshot check | 516 tracked files match |
| frontend ai-native + r2Ledger | 23 files, 372 passed (twice); `verifyBatch` 17/17 four times alone |
| frontend build | `npx vite build` pass; `npm run build` stops at `src/research/FoldTimeline.test.tsx` (`axe-core` missing, baseline debt, F9-08) |

Mac: control-api 468 passed / 51 skipped (DB) / 1 todo, VS-C fault matrix PASS on the memory store (a.w1 never re-sent; REUSE nodes 0 commands; 4 runs, 1 per intent, 0 duplicates, 0 stranded; crash windows W1–W5 and T055; budget T091; second actor paced independently; manual runs never read), frontend 372, tsc 0 in ai-native.

**Findings fixed during the sprint:** migration 152 constraint name collided with PostgreSQL's inline CHECK name — every DB suite failed in setup (DX-192); approving while paused would have settled the first node FAILED_BEFORE_ADMISSION (DX-193); two experiments of one actor could both pass pacing between commit and D3 (BR-79 closed in scope, DX-194); cancel reason longer than upstream's 256 (DX-195); on Node 20 a third automatic reconcile fired after a FOUND answer (DX-196); the PostgreSQL VS-C case expected the wrong next node (DX-197).

**Browser evidence (PV10, stub API on 127.0.0.1:4418, headless Chrome, dist14):**
- Round 1 (dist14): 80 steps, every state PASS at 1280 / 1440 / 1680 for ready, waiting and recover, and at 1440 for Run the rest (one POST per double click, 202 line), the pacing and in-flight 409 lines, EXPIRED → Review remaining work → re-approve (carried command and reused run ids unchanged), paused (approve while paused reads READY · DISPATCH_PAUSED as the waiting view), revoke (aria-modal confirm, focus on `Keep approval`, Esc back to `Revoke approval`, ack verbatim), steer only / first, reuse-unavailable and run-budget 409 facts, cancel off (S5 line byte for byte) / on / 409 / 503, selection + `Pinned to run`, FIXTURE labels incl. tooltips. Batch recover reconciled at 2.0 / 7.0 s and stopped after FOUND; S5 regression at 1440 PASS (r04_unknown 2.6 / 7.6 / 22.6 s then manual). One minor BUG — the plan row tooltip dropped `· rev n` — and one unneeded `authoring/sources` read on batch pages; the lead fixed both in `screens/VerifyProbe.tsx` (Mac 372 after). Stub zod 657 ok / 0 fail; console only the refusal-flow 409/503 and catalog-v2 404s. NOT_RUN: the 1440-only states at 1280 / 1680, REAL runtime.

**Lead answers:** Q-01…Q-15 in `S6_OPEN_QUESTIONS` (DX-191).

**Discrepancies vs the hi-fi (A1):** D-4 no automatic continuation (`state/verifyBatch.ts:81`, `screens/VerifyProbe.tsx:1392`); D-5 steer titles name the server's cheapest node, the hi-fi parity node does not exist; D-7 Pause / Resume through route 13 in Activity; D-10 no queue position, `NOT_PUBLISHED · BR-12`; `Revoke approval`, `Pin Results`, `Unpin` have no hi-fi counterpart `[SUY RA]`; Activity `Steer` / `Branch` disabled with reasons; recover needs an explicit node click (F9-07).

**Gaps:** BR-72…BR-78 and BR-80 (BR-79 closed in scope). Follow-ups `F9_TODO.md`.

**Reuse report:** S5 experiments store / repository / service / axis patterns, the S5 dispatcher, classifier, reconcile and lease / fencing (one shared dispatch helper for routes 6, 9 and 12), S5 receipts and idempotency, S5 screen 04 (batch mode inside the same screen, not a fork), `runLabel`, `newestCommand`, the S5 polling and automatic reconcile timers, refusal / axes vocabularies, shell drawer / dialogs / live region; no new dependency.

**NOT_RUN:** every real setup / reuse / progress / cancel / create / preflightGet read; routes 10–15 over HTTP with a real session; UXB-T088…T092 (BR-74); a canonical batch run.

**Next:** S7 per plan v2.
