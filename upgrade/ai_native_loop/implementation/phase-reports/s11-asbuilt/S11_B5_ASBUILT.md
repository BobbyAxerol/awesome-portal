# S11-B5 as-built · experiments: human-only READY, consented batch continuation, review retry, stranded intents + screen 04 wiring

Tree: private APFS clone of 5939a3a5 at `scratchpad/sb_s11_b5`. No installs, no listeners, no network, no commits.
Git: read-only, with one slip. While building the scope diff I ran `git add -N .` in the sandbox clone, which writes to the index. I undid it straight away with `git reset -q -- <the 10 new paths>`. `git diff --cached` is now empty and the 10 files are untracked again, the same as before the slip. Nothing was committed and no other tree was touched. Reported here so the lead knows.
Scope guard: `IMPL/scope_check.py --manifest IMPL/SCOPE_MANIFEST.yaml --diff scratchpad/s11b5_scope/ns.txt --patch scratchpad/s11b5_scope/patch.diff` → rows=34 failed=0 result=PASS (all `editable`).
Whitespace: every A/M file ends with exactly one newline and has no trailing whitespace. No hex colours, `tabIndex` or `scrollIntoView` in new FE code.
OpenAPI: hand patch through `scratchpad/s11b5tools/patch_openapi.py` (idempotent, run twice), then `../s7b1/tools/post_patch.py`. Result: sha256-16 `66fe6d6bc97d7391`, +246/−1 (the −1 is the `AiNativeExperimentsError` description).
d.ts: regenerated **locally** with `npm run generate:ai-native-session` (openapi-typescript, offline) so the FE compiles. The output is the generator's alone (sha256-16 `e64c830320b1dc77`, +95/−2). The lead regenerates it authoritatively at merge.

## Files (34: 10 A · 24 M · 0 D)

- control-api src (A): `experiments/continuation.logic.ts`, `experiments/continuation.read.ts`, `experiments/dispatch/continuation.service.ts`, `experiments/stranded.ts`.
- control-api src (M): `experiments/{experiments.contract,experiments.store,experiments.memory-store,experiments.repository,experiments.service,experiments.axis,compiler}.ts`,
  `experiments/dispatch/{batch.controller,dispatch-remaining.service,dispatch.errors,command-read.service}.ts`, `ai-native.module.ts` (provider).
  Shared hunks are marked `S11-B5`:
  - `session.contract.ts`: two `ActionId` values after `research.cancel_run`;
  - `ids.ts`: prefix `bcn`;
  - `commands.ts`: operation id `aiNativeExperimentContinuationV1`.
- migration (A): `migrations/1723680000162_ai-native-batch-continuation-v1.sql`.
- control-api tests (A): `test/ai-native-s11-b5.spec.ts` (22 tests) and `test/ai-native-s11-b5.db.spec.ts` (4 tests; they skip without `TEST_DATABASE_URL`).
- control-api tests (M):
  - `test/ai-native-session.contract.spec.ts`: ActionId list and operation list, marked;
  - `test/ai-native-flag-off.spec.ts`: route counts 81→82, EXPERIMENTS 15→16, DISPATCH 3→4, BATCH 5→6, all marked, plus one appended S11-B5 block;
  - `test/ai-native-upgrade.db.spec.ts`: `S11_B5_TABLES`, `S11_B5_FUNCTIONS`, two named constraints, and the AI Native name regex widened to `16[0-9]`, all marked.
- contracts (M): `openapi/ai-native-session.openapi.json`, `generated/ai-native-session.d.ts` (local regen, see above).
- frontend (A): `state/verifyContinuation.ts`, `state/verifyInputs.ts`, `__tests__/s11B5.test.tsx` (7 tests).
- frontend (M): `screens/VerifyProbe.tsx` (04), `screens/ReadResults.tsx` (05 Retry review and prepare rows, F5-27), `api/experimentsClient.ts` (route), `api/types.ts` (aliases, marked).

## Items

Failing-first evidence for the backend: `scratchpad/s11b5tools/failfirst.sh` → `failfirst.txt`. It puts the pushed 5939a3a5 version of each item's existing source file back, runs that item's tests in the new spec, then restores the file (byte-checked).
- BR-71 (`compiler.ts`): 3 failed / 3 tests → 3 passed.
- F8-10 (`command-read.service.ts`, `experiments.service.ts`): 5 failed / 6 → 6 passed. The pure `strandedCandidate` row passes both ways because `stranded.ts` is new.
- BR-76:
  - `dispatch-remaining.service.ts` alone: 5 failed / 9 → 9 passed;
  - `experiments.service.ts` alone: 5 failed / 9 → 9 passed;
  - `experiments.axis.ts` alone: the affordance row fails 1 / 1 → passes.

Failing-first evidence for the FE: `failfirst_fe.sh` → `failfirst_fe.txt`. With the pushed `VerifyProbe.tsx` and `ReadResults.tsx`, 5 of 7 tests fail. The 2 that pass are the pure selector rows, whose modules are new.

| id | what was built | failing-first test | result |
|---|---|---|---|
| BR-71 / F8-01 | **Server:** the compiler now types the issues of a person's windows. A bound is an ISO date or a date-time with an explicit zone; the calendar is checked; a zone-less time is refused. The errors are `PROBE_WINDOW_FORMAT_INVALID`, `PROBE_WINDOW_EMPTY`, `PROBE_WINDOWS_ORDER_INVALID` (IS before OOS before holdout, no overlap) and `PROBE_WINDOWS_SPAN_EXCEEDED` (span over 18 300 days [SUY RA]). The requested spec is built only from valid windows. Through the compile route alone, a person's data, windows, pins and seed reach READY_TO_APPROVE, with no model, no draft and no approval. **04:** an INCOMPLETE or DRAFT single probe shows "your plan inputs · no model": data, four contiguous bounds (IS start · OOS start · holdout start · holdout end), the pins the compiler asked for (`parameter_space_overrides.<name>`) followed by the pins the plan already holds, and the seed. The form mirrors the server rules and puts the issues on the disabled reason. `Check plan` runs through the `experiments.prepare` affordance: `compile` with the expected head, one intent per exact body. Nothing is suggested (BR-65 stays a proposal) | s11-b5 "BR-71" (3); FE "plan inputs" and "BR-71 … compile a probe without a model" | FAIL→PASS |
| BR-76 | **Consented continuation, with no new executor (Q-02).** A new append-only table `batch_continuations` holds START and STOP rows of the approving person, with a gapless seq. The state (NONE / ACTIVE / HELD / STOPPED / DONE) is derived on every read by `continuationOf`, one rule shared by the experiment read, the continuation route and route 12. Rules in order: STOP; head or approval changed → `PLAN_SUPERSEDED` (steer, remaining plan); `APPROVAL_REVOKED`; `APPROVAL_EXPIRED`; a pause now or after START → `DISPATCH_PAUSED` (sticky, a resume needs a new START); an approved node FAILED_BEFORE_ADMISSION or RUN_LINK_MISMATCH after START → `NODE_NEEDS_REVIEW`; run budget exceeded → `RUN_BUDGET_EXHAUSTED`; an OUTCOME_UNKNOWN node → HELD `RECONCILE_REQUIRED`; a WAITING_RESOURCE node → HELD `NODE_WAITING_RESOURCE`; nothing left → DONE; otherwise ACTIVE with the next node. **New route** `POST experiments/{id}/continuation`: START or STOP against `expected_continuation_seq`, with idempotent replay. It refuses typed: a stale seq → `CONTROL_SEQ_CONFLICT`; a wrong head → `PLAN_SUPERSEDED`; an unapproved plan or a probe → `CONTROL_NOT_APPLICABLE`; another approver → neutral 403; the own gates; `DISPATCH_DEPENDENCY_REQUIRED`; `NOTHING_TO_DISPATCH`; `RUN_BUDGET_EXHAUSTED`; START while running and STOP of none → `CONTROL_NOT_APPLICABLE` with `details.continuation`. **Route 12** takes an optional `continuation_id`. In the claim transaction it requires that continuation to be ACTIVE for this approval (409 `CONTROL_NOT_APPLICABLE` + `details.continuation` otherwise), writes the audit reason `CONTINUATION_STEP` and returns `continuation` after the step. Everything else is the click path: gates, pacing, budget, one node, the node's own `ainl.<cmd>` key. **Affordances:** `experiments.start_continuation` (CONFIRMATION, APPROVE_DISPATCH, with a cost line) and `experiments.stop_continuation` (TASK_CONTROL), published with typed reasons only while batch is on; never a model tool. **04:** a `Continue the rest` / `Stop continuing` row driven by the server affordances. The page driver steps only while the server says ACTIVE and route 12 is offered enabled. It sends one request at a time with the key `continue:<continuation_id>:<next_node_id>`, so a double tick or a transit retry replays. A pacing deferral waits 5 / 10 / 20 / 30 s and asks again; any other refusal halts the driver until the server's continuation moves. Copy: "continues while this page is open · one node at a time · stops on any change" | s11-b5 "BR-76" (9 integration + 4 pure / contract / gateway), flag-off S11-B5 row, contract and flag-off counts; FE "BR-76" (2) and selectors | FAIL→PASS |
| F5-27 | Backend: `reviews.request` retry (ordinal 2, no new run) already existed and is pinned by `ai-native-reviews.spec.ts` "retries as ordinal 2"; `experiments.prepare` was already wired. No backend change, so the retry-path files were not touched. 05 FE: the `NOT_AVAILABLE_IN_WAVE` words on Retry review and prepare are replaced by the server fact. With the readout off the server publishes no `reviews.request` row, so `RETRY_REVIEW_REASON` says exactly that. With the readout off, `Quick QuantBT probe` now runs through `experiments.prepare` when the snapshot offers it and the plan axis names the registered source (S10-B1); otherwise it shows the server's reason. `Test this claim` keeps its own gate because it needs the readout's question | FE "F5-27" (copy) and the existing readout / readResults suites (constants by name) | FAIL→PASS |
| F8-10 / BR-63 (AI side) | `stranded.ts` adds a bounded sweep (≤ 16 commands per call), idempotent, run on touch from the command read and the experiment read. It applies to a command that is OUTCOME_UNKNOWN (not yet stranded) or DISPATCHING with an expired lease, has no live lease, and whose last *sent* attempt is at least `RESEARCH_PREFLIGHT_TTL_SECONDS` old: the preflight was minted before the send, so its token has surely expired and no upstream read is needed. The sweep appends ONE row, OUTCOME_UNKNOWN `STRANDED_REPLAY_WINDOW_CLOSED`, under the command lock, with the same fencing token and no lease move, so a late 202 of the original dispatcher still links. CA-13 rows: 503 TRANSPORT_UNKNOWN (intent durable, never claimed), 502 UPSTREAM_REJECTED after commit, a crash in D4 before commit, a timeout after commit followed by a late link, and a double click during a fault. Each one: read before the window → plain OUTCOME_UNKNOWN; after the window → the stranded row exactly once; reconcile → UNKNOWN `LOOKUP_UNAVAILABLE_BR14` with no create; retry refused (pacing first, never a create); authority create calls unchanged. **04:** a stranded command is never reconciled automatically, because the answer cannot change; the manual Reconcile and a stated reason line remain | s11-b5 "F8-10" (6); FE "F8-10" | FAIL→PASS |
| Proposal blocks | BR-13, BR-14, BR-64, BR-65, BR-67, BR-70 / F8-08, BR-72, BR-73, BR-75, F8-11…F8-13: the consumer was re-checked and stays fail-closed (blocks below) | the existing pins (see each block) | PROPOSAL |

## Migrations

- `1723680000162_ai-native-batch-continuation-v1.sql` (additive; no earlier object touched):
  - table `ai_native.batch_continuations` with FKs to workspace, experiment, approval and plan revision; `seq ≥ 1`; action START/STOP; reason grammar;
  - named constraints `batch_continuations_reason_shape_check` (START ⇔ no reason) and `batch_continuations_seq_unique (experiment_id, seq)`;
  - index `ai_native_batch_continuations_approval_idx`;
  - trigger function `ai_native.batch_continuation_target_guard()`: the approval belongs to the row's experiment, revision and workspace (23514); the seq is gapless (23505);
  - append-only guard through `ai_native.prevent_append_only_mutation()` (55000);
  - grants: REVOKE ALL, then SELECT and INSERT to `portal_research_runtime`; COMMENT; the down migration retains the rows.
- The upgrade spec lists are extended (tables, function, constraints) and the fresh-database case covers 162 through the widened name regex. The 155…158 slice assertion is unaffected.

## Flags

No new flag (DX-302). The continuation route is guarded by MODULE, EXPERIMENTS, DISPATCH and BATCH, like route 12. The detail `continuation` field and the affordance rows exist only while `FEATURE_AI_NATIVE_BATCH` is on: with it off, the detail body and ETag are byte-identical even when continuation rows exist (flag-off S11-B5 row). The stranded sweep needs commands, so it never runs with dispatch off. `RESEARCH_PREFLIGHT_TTL_SECONDS` is read; it is not new.

## Routes added (for the ledger)

- `POST /api/v1/quantbt/ai-native/experiments/{experimentId}/continuation`: operation `aiNativeExperimentContinuationV1`, PORTAL_MUTATION (CSRF + idempotency key), 200 receipt `ai_native.batch_continuation.v1`; consumer: FE screen 04 (`experimentsApi.continuation`).
- `src/execution/r2Ledger.test.ts` "covers exactly the routes the controllers publish" fails only on this route, as the brief allows. The lead adds the ledger row.
- Route 12 gains an optional body field `continuation_id`; it is not a new route.

## DX-S11-B5-n

- **DX-S11-B5-1 (BR-76, no new executor):** the continuation is consent rows plus a derived state. Each step is a user-session route 12 request sent by the open page, re-checked under the experiment lock. A server-side loop would need a dispatch without a PortalUser, which means a delegated permit at the authority (BR-64 / BR-75). Under Q-02 the module keeps no user past a response, so the page drives and the server decides. When the page closes, the continuation stays ACTIVE but nothing is sent; reopening resumes.
- **DX-S11-B5-2 (error codes):** no new error code or reason code. A stale continuation seq reuses `CONTROL_SEQ_CONFLICT` (`details.current_control_seq` = the continuation seq); a refused START, STOP or step reuses `CONTROL_NOT_APPLICABLE` with `details.continuation`. Affordance reasons reuse the existing `AI_NATIVE_REASON_*` values with `reason_detail`.
- **DX-S11-B5-3 (stopping rules):** steer, supersede, expiry, revoke, pause and a node failure stop the continuation for good; restarting needs a new START. The budget stop is derived and not sticky: it clears if the budget clears, though a new START is still needed after any STOPPED. HELD resumes on its own once the user's reconcile or retry clears the node.
- **DX-S11-B5-4 (F8-10 window rule):** a command is stranded when its last sent attempt is at least `RESEARCH_PREFLIGHT_TTL_SECONDS` old. No upstream read is needed because the preflight is minted before the send. The sweep stores the fact; reconcile stays the next action and answers UNKNOWN BR-14 by itself.
- **DX-S11-B5-5 (BR-71 bounds):** a window bound is an ISO date or a zoned date-time; the span limit of 18 300 days is [SUY RA] (about 50 years). The FE mirrors the server rule only to explain a disabled button; the server stays the authority.
- **DX-S11-B5-6 (F5-27 on 05):** with the readout off, the probe row runs through the S5 `experiments.prepare` with the axis source. This hunk is in 05 beside the Retry review control, so it is outside the "04 + Retry review" file list in spirit; it is marked `S11-B5` and covered by F5-27.

## Proposal blocks (A: §7.2: path · expected vs observed · reproduction · minimum producer change · safe behaviour now)

- **BR-14 / BR-63 (command lookup by intent)**
  - Path: `RS/run-create.service.ts:89`, `:446-449` (admission before the replay lookup); `research.command_dedup` is unused.
  - Expected vs observed: we expect a read of the run by `(workspace, client_intent_id)` at any time; observed, a same-intent re-POST works only inside the 600 s preflight.
  - Reproduction: s11-b5 "503 TRANSPORT_UNKNOWN … stored once"; after the window, reconcile answers UNKNOWN.
  - Minimum producer change: `GET research/runs?client_intent_id=` (owner-scoped) answering the run id or 404, or a lookup step before admission.
  - Safe now: the stranded row, then reconcile UNKNOWN `LOOKUP_UNAVAILABLE_BR14` with an Open Run Library link. Never a re-submit.
- **BR-75 (permit at admission) + server-side continuation**
  - Path: `RS/run-admission.service.ts` checks no AI approval.
  - Expected vs observed: we expect the authority to check approval id, expiry and revocation at its commit boundary; observed, only the D3 gate under our locks checks them.
  - Reproduction: T055 crash windows (S6-B2).
  - Minimum producer change: an optional `permit {approval_id, expires_at_utc_ms, digest}` checked in the run-create transaction. With BR-64 this would also let a server loop continue the batch.
  - Safe now: D3 gate plus the page-driven continuation (DX-S11-B5-1).
- **BR-64 / F8-11 (agent-path reads without a PortalUser)**
  - Expected vs observed: we expect setup-options, catalog and progress reads by actor ids; observed, they need a PortalUser.
  - Minimum producer change: actor-scoped service entries.
  - Safe now: the agent writes DRAFT plans only; the person compiles (BR-71 now gives that person a model-free path).
- **BR-65 / F8-12 (setup options / window suggestions service)**
  - Path: controller-private composition in `RS/run-setup.controller.ts`.
  - Minimum producer change: export the composition as a service.
  - Safe now: the compiler mirrors it behind parity tests; no window is ever suggested on 04.
- **BR-67 / F8-13 (distinct intent-conflict code)**
  - Observed: `RESEARCH_IDEMPOTENCY_PAYLOAD_CONFLICT` collapses into 409 `RESEARCH_RUN_CREATE_INVALID` (`classify.ts` table).
  - Minimum producer change: keep the native code.
  - Safe now: classified OUTCOME_UNKNOWN; reconcile first; messages are never parsed.
- **BR-70 / F8-08 (AbortSignal on run create)**
  - Expected vs observed: we expect a create to take a signal; observed, a create in flight keeps its user reference after our timeout.
  - Minimum producer change: `create(…, { signal })`.
  - Safe now: after the timeout nothing is stored or started; the late answer only links with the same token. Pinned by the S11-B5 timeout row.
- **BR-13 (admission scope)**
  - Observed: imported versions admit only through p17 with `FEATURE_RESEARCH_IMPORTED_EXECUTION`, and ADMIN is required.
  - Safe now: typed `ADMISSION_NOT_OPEN` / `DISPATCH_DEPENDENCY_REQUIRED`. The START route checks the same dependency flags.
- **BR-72 / BR-73 (authority-confirmed reuse; lookup by spec digest)**
  - Minimum producer change: a reuse read that confirms digests, snapshot, engine and readiness; a workspace lookup by requested-spec digest.
  - Safe now: declared reuse labelled `snapshot not re-resolved`; no suggestion. The continuation never dispatches a REUSE or CARRIED node.

## Leftovers (owner)

- T, F15-01: BR-71 for batches. The batch window sets are not yet validated by the new rules (`batch.logic` compile, B6 scope); the batch form on 04 is not built.
- T, F15-02: when B1's contract read of declared parameters is merged, 04 pins should read it; today they come from the compiler's `missing` paths plus the held pins (BR-71 says "else the existing pins").
- T, F15-03: no samples were added for the continuation receipt. The schemas are covered by `openApiValidator` in the spec; a `packages/contracts/ai-native/continuation/samples/` set can follow.
- T (lead): add the r2 ledger row for the new route; regenerate the d.ts authoritatively.
- PROPOSAL: BR-14, BR-63, BR-64, BR-65, BR-67, BR-70, BR-72, BR-73, BR-75 (above).
- Q-ACCESS: none new.
- NOT_RUN:
  - `ai-native-s11-b5.db.spec.ts` and the upgrade spec on PostgreSQL (no `TEST_DATABASE_URL` on the Mac; the lead runs them on the server test DB);
  - every REAL runtime path (BR-04).

## Verification

- control-api:
  - `npm run build`: 0 errors;
  - `npx tsc --noEmit -p tsconfig.build.json`: 0 errors;
  - `npx vitest run test/ai-native`: 39 files passed, 19 skipped (58); 869 passed / 105 skipped / 1 todo (975). Baseline at 5939a3a5 was 840 passed / 101 skipped / 1 todo.
- frontend:
  - `npx tsc -b`: 0 errors in ai-native; 22 baseline errors in `src/research/**` (casing on a case-insensitive filesystem, S9_COMMON known debt);
  - the vitest run ×2: 33 files, 554 / 555 both runs; the 1 failure is r2Ledger on the new route only.
- contracts: `npm test` 77 files, 1147 / 1147.

## Discrepancies

1. F5-27's backend part was already built in S7 (`reviews.request` retry path, ordinal 2). Only the FE words were stale (`NOT_AVAILABLE_IN_WAVE`).
2. The brief says "sweep stranded QUEUED intents". The AI side cannot see an upstream QUEUED row (that is BR-14), so the sweep keys on our own facts: a sent attempt plus the TTL. The upstream row can stay QUEUED without its id ever being learned. That is recorded as OUTCOME_UNKNOWN, never as "not accepted".
3. Retry dispatch on a stranded command answers 409 `DISPATCH_PACING_ACTIVE` before `COMMAND_NOT_RETRYABLE`, because pacing counts the unknown command as active first. Either way nothing is sent; the spec accepts both.

## Lead audit (2026-10-25)
- Accepted. Continuation is page-driven (one step per open page, key `continue:<cid>:<node>`, pacing deferral respected); no new executor, as DX-S11-B5-1 argues. The 05 prepare hunk (DX-S11-B5-6) is accepted under F5-27.
- Deviation noted: `git add -N .` then reset in the package clone (scratch copy, index restored, nothing committed); harmless, recorded.
- Merged into `../sandbox3`: 7 conflicts resolved by the lead (ids `rso` + `bcn`, module providers, contract types, command-read constructor, upgrade spec lists, openapi tail, flag-off rows). R2 ledger + 1 row.
