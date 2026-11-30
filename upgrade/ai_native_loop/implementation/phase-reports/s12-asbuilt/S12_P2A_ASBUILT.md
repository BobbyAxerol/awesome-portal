# S12 P2A as-built: durable batch runner, task controls, interaction cancel, Loop Map counts

Agent sandbox at `b9e6b650`, merged by the lead (see `../S12_P2_P4.md`). Contract delta written first: `S12_P2A_CONTRACT_DELTA.md` (updated at the end with two as-built corrections: the driver rule and where STEER is delivered).

## 1. Files changed

### Migration (new)
- `apps/control-api/migrations/1723680000171_ai-native-runner-controls-cancel-v1.sql`: changes the `ai_native` schema only.
  - `interactions_status_v2_check` is replaced by `interactions_status_v3_check`, which adds CANCELLED.
  - New `cancelled_at` / `cancelled_by` columns with `interactions_cancel_shape_check`, plus a column UPDATE grant.
  - The 145 inline `checkpoints_kind_check` is replaced by `checkpoints_kind_v2_check`, which adds CONTROL.
  - New `task_steer_notes` table: delivered once, delivery guard 55000, no delete.
  - New `batch_runner_instances` table holding heartbeats.
  - New `batch_runner_leases` table: the lease plus a fencing token and the last step outcome. A target guard rejects another experiment's START and a token going backwards (23514). No delete. Column-level grants.

### New source
- `src/ai-native/experiments/runner.logic.ts`: pure rules.
  - The three-axis projection `runnerStatusOf`: consent_state / execution_state / runner_presence, plus driver.
  - `runnerActorRefusal`: person gone, inactive or archived, password change pending, or not ADMIN for REAL runs.
  - The step and re-lease keys.
  - Constants: tick 5 s, presence window 90 s, 4 experiments per pass.
- `src/ai-native/experiments/dispatch/runner.store.ts` (the port), `runner.memory-store.ts` and `runner.repository.ts` (PostgreSQL). Operations: heartbeat, retire, candidates, claim (only on expiry; token +1), settle (only if the token still holds), leaseOf, newestHeartbeat.
- `src/ai-native/experiments/dispatch/runner-actor.ts`: `PortalUserRunnerActorResolver`, which wraps the existing public `UsersRepository.findById` (read-only). DI token `AI_NATIVE_RUNNER_ACTOR_RESOLVER`.
- `src/ai-native/experiments/dispatch/batch-runner.service.ts`: the runner.
  - Runs in the turn-worker interval/kick/shared-pass pattern, and only when deployed.
  - Each pass: heartbeat → candidates → claim → step → settle.
  - A step re-reads the continuation under the actor unit, re-reads and re-checks the person, then calls route 12 `dispatchRemaining` with the shared key and a fence that throws `RunnerLeaseLost`.
  - It also serves `status()` for the status route.
- `src/ai-native/experiments/dispatch/runner.controller.ts`: `GET experiments/:id/continuation/runner`.
- `src/ai-native/steer-notes.ts`: reads pending notes and marks them delivered.
- `src/ai-native/loop/loop-summary.service.ts`, `loop-summary.controller.ts`: `GET loop/summary`.

### Edited source
- `dispatch/dispatch-remaining.service.ts`: optional `fence(tx, now)`, called inside the claim transaction, after the prior-receipt check and before eligibility. Existing callers are unchanged.
- `dispatch/continuation.service.ts`: kicks the runner after a non-replayed START.
- `experiments.store.ts`, `experiments.memory-store.ts` and `experiments.repository.ts` gain:
  - `runnerLeaseHolds`, which re-reads the lease FOR UPDATE.
  - `loopExperimentCounts`.
  - The memory `exclusive()` unit, plus runner and observation state.
- `experiments.contract.ts`: appended S12-P2A block with the runner status schemas.
- `continuation.logic.ts`: header comment only. The S11-B5 rule "no background executor" no longer holds.
- `session.contract.ts`:
  - Interaction status gains CANCELLED, with an optional `cancellation` block and a refine.
  - The `interaction.answered` payload gains CANCELLED.
  - Appended blocks: the cancel request/result and the loop summary.
- `session.store.ts`, `session.memory-store.ts` and `session.repository.ts`:
  - CANCELLED columns, the CONTROL checkpoint kind.
  - `latestControlCheckpoint`, `insertSteerNote`, `pendingSteerNotes`, `markSteerNotesDelivered`, `loopSessionCounts`.
- `message.service.ts`:
  - PAUSE / RESUME / STEER applied through `applyTaskControl`.
  - `cancelInteraction()`.
  - Retry marks steer notes as delivered.
- `gateway/agent-gateway.ts`:
  - `holdIfPaused`: holds at the step start or at AWAITING_TOOL_RESULTS, keeping the held results.
  - `resumeHeld` / recover path: sends the held results once.
  - `releaseCancelled`.
- `commands.ts`, `context/compiler.ts`, `context/context-planner.ts` and `provider/materialize/render.ts`: `steer_notes` go inside the current_task data. Compiler and materializer produce the same digest.
- `projection.ts`: `cancellation` block. `session.controller.ts`: `POST interactions/:id/cancel`. `ids.ts`: prefixes `bri`, `stn`.
- `analysis/analysis.store.ts` and `analysis.repository.ts`: `loopJobCounts`.
- `ai-native.module.ts`: controllers and providers appended.

### Contracts
- `packages/contracts/openapi/ai-native-session.openapi.json`: 3 paths added, now 91. Components added: AiNativeBatchRunnerStatus, InteractionCancelRequest/Result, AiNativeLoopSummary(+Part); the Interaction status / cancellation fields were widened.
- `generated/ai-native-session.d.ts`: regenerated; a re-run gives the same md5.

### Tests
- New: `test/ai-native-s12-p2a-runner.spec.ts` (15), `test/ai-native-s12-p2a-controls.spec.ts` (13), `test/ai-native-s12-p2a.db.spec.ts` (8, skipped without TEST_DATABASE_URL).
- Edited:
  - `ai-native-gateway.spec.ts`: the PAUSE test now asserts that PAUSE is applied, the step held and RESUME continues it.
  - `ai-native-flag-off.spec.ts`: 3 routes added to the gate chains and counts.
  - `ai-native-session.contract.spec.ts`: 3 operation ids.
  - `ai-native-upgrade.db.spec.ts` and `ai-native-s11-k2.db.spec.ts`: 171 objects and the v2 → v3 status CHECK. Both specs failed against the new schema in CI otherwise.

### Matrix
- Sandbox `FEATURE_ACTION_TEST_MATRIX.json` (same `indent=1`, non-ASCII kept, valid JSON).

## 2. Matrix rows closed

All six rows: classification → OK_UNIT_ONLY, status stays NOT_RUN.

| feature_id | was | now | test refs added |
|---|---|---|---|
| QF-04-14 | MISSING | OK_UNIT_ONLY | runner spec 14 + db spec 4 |
| QF-SH-06 Pause | NO_OP | OK_UNIT_ONLY (blocker BE_MISSING cleared) | controls (PAUSE before / during / invalid), gateway, db |
| QF-SH-07 Steer | NO_OP | OK_UNIT_ONLY | controls (STEER delivery, refusals), db |
| QF-SH-08 Resume | NO_OP | OK_UNIT_ONLY | controls, gateway, db |
| QF-SH-13 cancel | MISSING | OK_UNIT_ONLY (CONTRACT_MISSING cleared) | controls ×5, db |
| QF-00-07 Loop Map counts | MISSING | OK_UNIT_ONLY (CONTRACT_MISSING cleared) | controls ×2, runner ×1, db |

The frontend still hard-disables Pause / Steer / Resume, and cancel and loop/summary have no consumer yet. Both are noted in the rows (P4A / P2B scope).

## 3. Decisions (proposed DX)

- **DX-S12-P2A-1 (runner actor).** A real resolver exists: `UsersRepository.findById` (`src/repos/users.ts`), the same read the auth and admin services use. It is bound by default.
  - The runner is deployed when the batch/dispatch/experiment flags and the research dependency flags are on. Otherwise it reports NOT_DEPLOYED, typed `RUNNER_FLAGS_OFF`, `RUNNER_DEPENDENCY_REQUIRED` or `RUNNER_ACTOR_RESOLVER_ABSENT` (when nothing is bound), and steps nothing.
  - No PortalUser is fabricated or kept: the person is re-read on every step and passed to one call only. The test walks the object graph to prove it.
  - **Bobby review:** this is delegated execution beyond the browser session. It needs Bobby's sign-off (BR-76 / Q-02 / OD-1) before deployment.
- **DX-S12-P2A-2 (step re-checks).** Each step re-checks four things:
  - The person: present, ACTIVE, not archived, no password change pending, and ADMIN for REAL runs (FIXTURE runs do not need ADMIN).
  - Membership, through the experiments unit: a 404 maps to `ACTOR_NOT_MEMBER`.
  - The continuation derivation: expiry, revoke, stop, rule 1b, supersede.
  - Route 12's own gates, pacing and budget.

  Refusals become the lease's `last_outcome` / `last_reason_code`. They are never thrown at the user.
- **DX-S12-P2A-3 (lease + fence).** One lease row per experiment. A claim succeeds only on an expired lease and bumps the fencing token. Route 12's claim transaction re-reads the row FOR UPDATE and aborts with LEASE_LOST if the token moved, so the loser writes nothing.
- **DX-S12-P2A-4 (shared keys).** The page and the runner use the same key `continue:<cid>:<node>`, so whichever sends second gets a replay. A stranded READY command is re-leased with the one-time key `continue:<cid>:<node>:r<token>`.
- **DX-S12-P2A-5 (three axes).** consent / execution / presence are reported separately. `driver` is BACKEND_RUNNER only when a runner is PRESENT and the continuation is ACTIVE or HELD. The page path is reported as `PAGE_FALLBACK`.
- **DX-S12-P2A-6 (controls).** Refusals are `applied: false` reasons; no new error codes:
  - PAUSE from RUNNING only.
  - RESUME from PAUSED only.
  - STEER on RUNNING, PAUSED or WAITING_INPUT, with a note required.
  - Reasons: `TASK_NOT_RUNNING`, `TASK_NOT_PAUSED`, `STEER_NOTE_REQUIRED`, `TASK_NOT_STEERABLE`, `TASK_ALREADY_TERMINAL`.
  - BRANCH still answers `BRANCH_USE_BRANCHES_CREATE`.
  - The safe points are the model step start and the tool-results hand-off. A step that is already streaming finishes.
- **DX-S12-P2A-7 (STEER delivery).** The note goes inside the next attempt's existing current_task block as `steer_notes`, so the prefix fingerprint is stable. It is delivered once, and the trust label is USER_GUIDANCE.
- **DX-S12-P2A-8 (cancel).**
  - Uses its own route with `{revision, idempotency_key}`.
  - It is offered beside `interactions.reply`; there is no new action id.
  - A cancel past the TTL expires the card and answers 409 EXPIRED. A stale cancel answers 409 SUPERSEDED.
  - The task ends STOPPED `INTERACTION_CANCELLED`.
  - It never records an answer or default and never grants an analysis.
- **DX-S12-P2A-9 (Loop Map).** A dedicated `GET loop/summary`:
  - scope ACTOR only; no workspace totals.
  - A part whose flag is off is null and listed in `absent` with `FLAG_OFF`; never 0.
  - ADMITTED runs with no observation are counted and reported separately as `experiment_nodes_unobserved`.

## 4. Tests run
- control-api `npx tsc -p tsconfig.json --noEmit`: src clean, and the new or edited test files clean. Errors already present in other test files are unchanged.
- `npx vitest run test/ai-native`: **67 files passed, 34 skipped; 1227 tests passed, 163 skipped, 1 todo.** The skipped ones are DB specs and real-lane journeys.
  - P2A specs: runner 15/15, controls 13/13, db 8 skipped.
- packages/contracts `npm test`: **77 files, 1147 tests passed.** `generate:ai-native-session` is idempotent.

## 5. NOT_DONE
- **DB lane NOT_RUN:** `ai-native-s12-p2a.db.spec.ts`, plus the edited upgrade and k2 DB specs. There is no TEST_DATABASE_URL on the Mac; the lead runs them on the server test DB. The real/E2E lanes are NOT_RUN.
- **Mid-step STEER delivery** into a stream that is already running is not possible without changing `bridge/**`, which is protected. The note waits for the next compiled attempt. An ANX-01 retry reuses its stored plan, so its notes wait for the next compile.
- **Re-pause race:** a RESUME whose TURN_START was already claimed while the task was paused again submits the held results; the next safe point holds. This is documented, not tested.
- **Stranded READY re-lease path:** implemented but not exercised by a test.
- **FE consumers:** the controls UI, the cancel button, the loop/summary counts and the runner status chips are not done here (P4A / P2B scope).
