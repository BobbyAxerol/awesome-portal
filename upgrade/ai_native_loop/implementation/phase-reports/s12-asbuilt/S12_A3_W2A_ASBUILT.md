# W2A as-built: U-R4 one occupancy authority, permit resource eligibility and authority, the missing fault specs (A3 §6.2, §6.3, §6.6, §11.2)

Clone `SP/w2a`, base `bb8c18e2`. Nothing is committed. The patch is the work tree with the new files added intent-to-add: `SP/a3/W2A.patch` (`git diff --binary bb8c18e2`). Logs are in `SP/a3/W2A_logs/`. The base copy used for the red runs is `SP/w2a_red` (bb8c18e2 plus only the new test files).
Migration number used: **1723680000201** (`ai_native.compute_places`). The dev cell was not touched.

## 1. Files changed

Codes: U-R4 = one occupancy authority (A3 §6.2, §11.2). PERMIT = resource eligibility and the authority check at the dispatch permit (§6.3, A3-E §2). F66 = §6.6 fault specs. TEST = test only. **OUT** = outside the ai-native paths.

| File | Code | Reason |
|---|---|---|
| **OUT, new** `apps/control-api/src/research/compute-occupancy.ts` | U-R4 | Policy v1 (2 units per workspace; a HEAVY job and an analysis are 1 unit each; INTERACTIVE and BACKGROUND are 0; HEAVY limit 1; a place lasts 300 s). Pure `heavyRefusal` / `analysisRefusal`. The one SQL both deciders run (`COMPUTE_OCCUPANCY_COUNTS_SQL`). The read body. `researchSchedulerLockKey`. **The scope guard marks this path read_only (new file). The lead must add a manifest entry.** |
| **OUT** `apps/control-api/src/research/repository.ts` (additive only: 0 deleted lines, guard PASS) | U-R4 | `claimNextDurableJob` (:3100): under the existing workspace scheduler lock and after expired-lease recovery, a HEAVY candidate also needs a unit of the workspace total (analyses count) and no live place ranked ahead of it. When capacity refuses a requested HEAVY job, `holdCapacityPlace` (:3222) records or renews that job's place and writes a `JOB_CAPACITY_PLACE` event to the job ledger. A claim ends the place (:3152). `computeOccupancy(scope)` (:3254) is the scope-only read (read-only transaction, membership checked, 403 for a non-member). |
| **OUT** `apps/control-api/src/research/run-create.service.ts` (additive only) | U-R4 | `occupancy(scope)` (:585): checks the producer flag, maps 403, takes no PortalUser and has no browser route. |
| `migrations/1723680000201_ai-native-compute-occupancy-place-v1.sql` (shared hot: migrations) | U-R4 | `ai_native.compute_places` (PK workspace+job, refs-only `job_id`, `place_until`, `refusal`, `renewals`). Runtime grants: SELECT and INSERT, plus UPDATE of 3 columns. There is no ALTER of any research table: the scope guard forbids it, so the first version, a column on `research.jobs`, was moved here. |
| `src/ai-native/analysis/analysis.store.ts`, `analysis.repository.ts` | U-R4 | Optional `computeOccupancy(ws, now)`. It takes the workspace's Research scheduler lock after the governor lock (Research never takes the governor lock, so lock order is acyclic) and runs the shared SQL. The memory store has no Research tables, so it keeps S12 behaviour. |
| `src/ai-native/analysis/governor.service.ts` | U-R4 | `tryAcquire` (:172): after the cell cap and fair share, it needs one unit of the workspace total. While a HEAVY create holds a live place, it keeps one unit free for that create. The new reason is `WORKSPACE_CAPACITY`: the attempt stays QUEUED and the outbox retries it (existing WAIT path, no outbox change). |
| `src/ai-native/experiments/dispatch/run-admission.port.ts`, `real-run-admission.ts` | U-R4 | Optional `occupancy(scope)`. The REAL binding passes the producer read through verbatim and types any refusal. FIXTURE has none, so it is not consulted. |
| `src/ai-native/experiments/dispatch/pacing.service.ts` | U-R4 | When the actor's own count allows a dispatch, the verdict consults the occupancy (`capacityRefusal` :216). No unit for a new HEAVY job, or a waiting create ranked ahead → DEFER `COMPUTE_CAPACITY_HELD`. Refused, failed or overrun → DEFER `PACING_STATUS_NOT_READABLE`. |
| `src/ai-native/experiments/dispatch/gates.ts` | PERMIT | `DISPATCH_PERMIT_CHECKS` gains `authority` (:128) and `resource` (:139). `PermitAuthorityFact`, `PermitResourceFact`, `PERMIT_OCCUPANCY_MAX_AGE_MS` (15 s) and `WAIT_PERMIT_REASONS` are new. Callers that pass no extensions (routes 9/12, continuation, reconcile) are unchanged. |
| `src/ai-native/experiments/dispatch/dispatcher.service.ts` | PERMIT | `permitExtensions` (:227) reads the occupancy and, for work with its own binding, the binding's account facts (`AI_NATIVE_AUTHORITY_FACTS`, optional injection). It runs before the D0 and D3 transactions and never inside them. D0 and D3 use `dispatchPermitRefusal`. A wait reason → READY with that reason, lease released, nothing sent (:311, :394). An authority refusal → FAILED_BEFORE_ADMISSION. |
| `src/ai-native/experiments/experiments.ports.ts`, `dispatch/dispatch-now.ts`, `dispatch/dispatch-remaining.service.ts`, `dispatch/batch-runner.service.ts` | PERMIT | `authorityBinding` is threaded from the runner's `candidate.authority_binding` (DURABLE_GRANT) to the dispatcher context, so the permit applies A3-E's `authorityRefusal(binding, facts, "DISPATCH", now, expect)` again at D0 and just before the send. |
| `src/ai-native/experiments/dispatch/dispatch.errors.ts` | U-R4 | Copy of the pacing 409 for `COMPUTE_CAPACITY_HELD`. |
| FE `src/features/ai-native/state/verify.ts`, `state/verifyBatch.ts`, `screens/VerifyProbe.tsx` | U-R4, PERMIT | The 4 wait reasons are pacing waits on 04 (chip, wait line, message, Next line) and never failures. The text says what the wait is on and shows the code verbatim. The S12 sentences are unchanged. |
| `test/ai-native-w2a-occupancy.spec.ts` (new, 9) | TEST | Behaviour: pacing plus occupancy, the permit at D0 and D3, and the runner grant. It imports only base symbols, so it fails on behaviour at base. |
| `test/ai-native-w2a-occupancy-policy.spec.ts` (new, 12) | TEST | Policy table, governor, the two permit checks, the REAL binding. |
| `test/ai-native-w2a-occupancy.db.spec.ts` (new, 6) | TEST | PostgreSQL: claim plus governor plus places (§2). |
| `test/ai-native-w2a-intent-faults.db.spec.ts` (new, 2) | F66 | PostgreSQL: same key with a different payload run concurrently, and retention past the TTL, at the producer. It is named `ai-native-*` so it stays inside the editable test glob. |
| `test/ai-native-a3d-reconcile.spec.ts` | TEST | The permit id list now ends `…, "binding", "authority", "resource"`. |
| `test/ai-native-upgrade.db.spec.ts` (hot for every migration packet) | TEST | Regex takes `20[0-9]`. `W2A_TABLES = ["compute_places"]` is added to `NEW_TABLES`. |
| FE `__tests__/w2aCapacityWait.test.ts` (new, 2) | TEST | Selectors and copy. |
| FE `e2e/ai-native/real/qe-w2a-same-key-different-payload.real-spec.ts`, `qe-w2a-intent-retention.real-spec.ts` (new) | F66 | Real specs, written, not run (§4). |

Scope guard (`scope_check.py` with `--patch`, `W2A_logs/scope_check.log`): 29 rows, 1 FAIL, which is the new `src/research/compute-occupancy.ts` (read_only path, needs an entry). `repository.ts` and `run-create.service.ts` pass as additive wiring under `BOBBY-2026-11-03-A3`. The migration passes: its only target is ai_native.

Shared hot files for the lead: `migrations` (201), `test/ai-native-upgrade.db.spec.ts`, `src/research/repository.ts` (claim), `dispatcher.service.ts`, `gates.ts`. `ai-native.module.ts` and contracts are not touched.

## 2. Items

| # | Item | Status | Where | Failed first → passes now |
|---|---|---|---|---|
| 1a | U-R4: one authority. AI analysis is counted where manual admission decides. Resource classes, one total. | **done** | repository.ts:3100; compute-occupancy.ts; governor.service.ts:172; analysis.repository.ts (`computeOccupancy`) | DB "parallel manual + AI": two analyses fill the total → manual HEAVY claim refused with a place → a third analysis yields → the retry claims → run completion frees the unit. DB "race": claim and acquisition contend for the last unit, exactly one wins. At base: `red_base_bb8c18e2_db.log`, 6/6 fail. Now: 6/6 (`db_w2a_occupancy_green.log`, final lane). |
| 1b | Scope-only occupancy read that AI pacing consults | **done** | run-create.service.ts:585; real-run-admission.ts; pacing.service.ts:199/216 | AN "parallel manual + AI DEFERs COMPUTE_CAPACITY_HELD, nothing minted", "PLACE_AHEAD yields", "403/FAILED → NOT_READABLE, ABSENT → S12". At base (`red_base_bb8c18e2_w2a-occupancy.log`): 8/9 fail; the 9th, the page-driven row, is the same at base. Now: 9/9. |
| 1c | Fairness: manual not starved behind AI, nor one researcher behind another | **done, as a bounded place (equivalent to deferred re-claim)** | compute-occupancy.ts header; repository.ts:3222; governor `analysisRefusal` | DB "fairness between researchers": a job ranked after a live place waits. The place lapses on its own (no retry for 300 s). A cancelled queued job loses it. The fair order is the P06 order: requester `last_claimed_at`, then age. A server-side re-dispatch was not built (§5). |
| 1d | Bounded leases with fencing; stale occupancy; worker crash; lease expiry; queued job cancel; admitted run completion; actor quota; no DB transaction across network calls | **done** | SQL `heavy`/`analysis` CTEs (live vs stale); pacing and permit read outside transactions | DB "worker crash": an expired HEAVY lease is stale, not occupancy. The next claim recovers it at epoch 2 and the old worker's heartbeat is rejected. DB "analysis lease past": the stale reservation is never counted, the sweep releases it LEASE_EXPIRED. DB "cancel", "completion" rows. AN "actor quota first": the actor's own active run → `PACING_RUN_ACTIVE` without reading the occupancy. DB "read": `actor_units` per reader, counts only, non-member 403. |
| 2 | Permit: resource eligibility in `DISPATCH_PERMIT_CHECKS`; E's `authorityRefusal` called from the permit | **done** | gates.ts:128/139; dispatcher.service.ts:227/302/359 | AN "unit taken during the preflight → D3 READY COMPUTE_CAPACITY_HELD, no attempt, no create, lease released; once free → ADMITTED, one run". "Stale occupancy → D0 COMPUTE_OCCUPANCY_STALE, no preflight". "Revoke-all between D0 and D3 → ACTOR_GENERATION_CHANGED, nothing sent". "Facts unreadable at D3 → READY AUTHORITY_FACTS_UNAVAILABLE, then admitted". Policy spec: the authority rows (generation, actor mismatch, approval and grant expiry, REPLAY ignored). |
| 3a | Same key + different payload: DB spec on the canonical authority, plus a real spec | **done (DB) / written (real)** | ai-native-w2a-intent-faults.db.spec.ts; qe-w2a-same-key-different-payload.real-spec.ts | Concurrent creates under one intent with different requests → `[INTENT_CONFLICT 409, TRANSPORT_UNKNOWN 503]`, canonical rows 1/1/1/1. This is test-only: the behaviour comes from A3-D, and the spec also passes at base (`red_base_bb8c18e2_db.log`, 2/2). |
| 3b | Retention variant past the TTL (lookup after the intent's retention) | **done (DB) / written (real)** | same DB file; qe-w2a-intent-retention.real-spec.ts | After the TTL and `cleanupExpiredPreflightManifests`, only the bound manifest is kept. The lookup answers BOUND, the same request replays the same run, and another request (with a swept token) gets the typed conflict. An unbound intent whose token was swept is NOT_BOUND closed, and a create with that token writes nothing. Test-only, passes at base. |

Lane counts:
- control-api unit, full (local macOS, no PG; run before the last additive-only refactor of `repository.ts`, unit-equivalent; `lane_control_api_full.log`): **7354 passed, 25 failed, 3016 skipped, 1 todo** (572 files: 419 pass, 67 fail, 86 skipped). All 25 failures are PG-only files (ECONNREFUSED ×72) and the ENOENT/identity class A3-D reported. **0 ai-native files fail.**
- AN and research unit subset on the final code (`lane_an_final.log`): **1745 passed, 0 failed** (102 files).
- New specs: AN 9/9, policy 12/12, A3-D reconcile 18/18.
- Server DB lane, every `research-*`/`ai-native-*` file that uses `TEST_DATABASE_URL` (70 files, flock, 55432):
  - Variant 1, with the place column on `research.jobs` (`db_lane_full_variant1_research_column.log`): 354 passed, 1 failed, 8 skipped. The one failure is `ai-native-s11-g1-journeys` A2, the known lane Python worker failure (A3-D, A3-E).
  - Final code (`db_lane_final.log`): **70 files: 68 passed, 1 failed, 1 skipped. 354 tests passed, 1 failed, 8 skipped.** The one failure is again `ai-native-s11-g1-journeys` A2, the lane's missing Python worker, as at base for A3-D and A3-E. All of these pass: `ai-native-w2a-occupancy.db` 6/6, `ai-native-w2a-intent-faults.db` 2/2, `ai-native-upgrade.db` (201 in the 20x regex, `compute_places` in `NEW_TABLES`), the research scheduler, the producer, and the migration specs.
- FE ai-native (`lane_fe.log`): **90 files, 1298 passed**. FE tsc: only the base errors (TS1149 case collision; `newRun.qa02b.test.tsx` TS7006 exists at base too). Both real specs typecheck (`W2A_logs/tsconfig.w2a-e2e.json`) and list with `playwright.real.config.ts`.
- control-api `tsc -p tsconfig.build.json`: clean.

## 3. Contracts, migrations, flags

- No public OpenAPI change. The new internal read `research.compute-occupancy.v1` has no browser route and no contract file. New reason codes all fit the existing free 1–160-character fields: `COMPUTE_CAPACITY_HELD`, `COMPUTE_OCCUPANCY_NOT_READABLE`, `COMPUTE_OCCUPANCY_STALE` and `AUTHORITY_FACTS_UNAVAILABLE` (command state; pacing receipt for the first), the governor's `WORKSPACE_CAPACITY` (internal), and the `JOB_CAPACITY_PLACE` job event.
- Migration **1723680000201** `ai_native.compute_places`. It is additive and targets ai_native only. Rollback is dropping the table.
- Flags: none. The policy constants are code (`RESEARCH_COMPUTE_OCCUPANCY_POLICY_V1`), because `src/config.ts` is outside the allowed paths. The cell cap `AI_NATIVE_ANALYSIS_MAX_ACTIVE` still applies.

## 4. Proposed DX rows, rows moved, real specs

- **DX-A3W2A-1** (U-R4): one occupancy authority. Both the P06 HEAVY claim and the analysis governor decide on `COMPUTE_OCCUPANCY_COUNTS_SQL` under `research.scheduler:<ws>`. Policy v1 is 2 units per workspace (HEAVY 1, analysis 1, INTERACTIVE and BACKGROUND 0). HEAVY limit is 1 per workspace and the cell analysis cap is kept.
- **DX-A3W2A-2** (fairness): a bounded 300 s place per refused HEAVY create, ranked by the P06 order and renewed by a same-intent retry. Analyses keep one unit for a waiting create. A place lapses unattended.
- **DX-A3W2A-3**: AI pacing consults the scope-only read: DEFER `COMPUTE_CAPACITY_HELD`, and unreadable → `PACING_STATUS_NOT_READABLE`.
- **DX-A3W2A-4** (permit): the `resource` and `authority` checks. Wait reasons leave the command READY. Occupancy older than 15 s is stale. The runner's grant goes through `authorityRefusal` at D0 and D3.
- **DX-A3W2A-5** (§6.6): DB proofs for same key + different payload (concurrent) and retention past the TTL. Two real specs.
- Rows moved: A3-D item 2 (pacing/occupancy) partly → done. Item 3 (resource eligibility at the permit) partly → done. Item 4 (U-R4) partly → done, with the place as the equivalent of deferred re-claim. §6.6 "same key, different payload" and "reuse retention" go from "no real spec / no retention variant" to IMPLEMENTED_PENDING_REAL. BR-12 and BR-74 (the shared manual + AI governor, a proposal since S11-C4) → implemented.
- Real specs for the closing (DOMAIN_API_REAL, cell-admin, Research's own routes, read-only psql, no injected responses):
  - `qe-w2a-same-key-different-payload.real-spec.ts`. It proves that two concurrent creates under one intent with different specs give one run and one typed 409, that repeating both gives the same answers, and that the canonical rows are 1/1/1/1. It cancels its run.
  - `qe-w2a-intent-retention.real-spec.ts`. It proves that after the cell's own preflight TTL (about 10 min of waiting) and the producer cleanup (triggered by up to 30 cheap reused preflights), only the bound manifest is kept, the same request replays (202 `replayed:true`), another request is the 409 conflict, the swept unbound token writes nothing, and the rows are I1 1/1/1/1 and I2 0/0/0/0.
  - No real spec is written for the occupancy itself. It would need two HEAVY creates timed against an analysis on the shared cell. The DB lane is its proof. A closing journey that runs a manual New Run while an AI batch runs (`qe-p12-concurrent-manual`) now exercises the shared total. Expect the manual run to wait behind the batch's HEAVY run, or the batch to DEFER `COMPUTE_CAPACITY_HELD`. Both are serialisation, not failure. That spec already records order as data.

## 5. Blocked / limits

- **Deferred re-claim proper, a server-side dispatch of the waiting manual create, is not built.** The P10 dispatch (`dispatchProduced`) needs the requester's own request (PortalUser, Portal proxy write). A background dispatch would need a stored grant for a person's New Run, which is a session/authority decision (A3 §10.2), not a scheduler change. The equivalent built here is the place: the create keeps its turn for 300 s per retry. The FE New Run copy still says "check again with the same request". It does not show a queue position.
- The AI-side consult is conservative: pacing and the permit defer any new AI dispatch while no HEAVY unit is free, even when the node's recipe is INTERACTIVE (0 units). The AN side does not know the recipe's queue class before the producer.
- A place won by an AI command's refused create (a race the pacing and permit checks make rare) can make a person's create wait up to 300 s.
- The unit model is slots, not CPU, RAM or I/O bytes. Declared memory and CPU stay with each side's own caps.

## 6. Noticed elsewhere

- The scope guard's `migration_rules` forbid any research-table DDL in a migration, so a producer change that needs a column cannot be expressed. Here this forced the place into `ai_native` with a refs-only `job_id`.
- `ai-native-upgrade.db.spec.ts` requires the AI Native migrations to be the last files. A research-named 20x migration would fail its ordering test.
- `s12w2` node_modules is still broken. The `SP/p30be` link works.
- Server lane: run with the `packages/contracts` sync next to `apps/control-api` (done here), or about 20 files fail with ENOENT.
