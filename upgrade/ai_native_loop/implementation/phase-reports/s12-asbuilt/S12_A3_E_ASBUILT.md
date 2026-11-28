# A3-E as-built · C2 health, session authority, effective budget, F12

Clone `SP/a3e`, base 9d618e51 (not committed: the commit hook path was refused, so the patch is the working tree). Patch: `a3/E.patch` (`git diff --binary 9d618e51`, new files added intent-to-add, 43 files, `git apply --check` clean on `a3base`). Separate, **not applied**: `a3/E_F12_worker_proposal.patch` (Python worker hunk, see item 4). Logs: `a3/E_logs/`.

Summary: C2 done (closing command left for the lead). Session authority done for the chat path and the batch grant; the dispatch permit hook is a shared pure function for A3-D. Effective budget done. F12 partly done: the control-api / AI Native drain is done; the worker retry is a proposal only, because its file is outside my allowed paths.

## 1. Files changed

Outside `ai-native` (marked ★):

| File | A3 code | Why |
|---|---|---|
| ★ `apps/control-api/src/health/health.controller.ts` | C2 | Bounded readyz: one 2 s deadline over pool wait + query, single-flight, client destroyed at the deadline, late client destroyed on arrival; writes its own 503 body (dependency, reason, elapsed, deadline, `request_id`), `cache-control: no-store`, `x-request-id`; liveness untouched |
| ★ `apps/control-api/src/http-error.filter.ts` | C2 | Any `HttpException` 503 now answers `SERVICE_UNAVAILABLE` "Service temporarily unavailable.", never `REQUEST_REJECTED` "Invalid request." (no other 503 thrower exists today) |
| ★ `apps/control-api/test/health.spec.ts` | C2 | Old unit test follows the new contract (connect/release, no throw) |
| ★ `apps/control-api/test/health-readiness-bounded.spec.ts` (new) | C2 | Real `pg.Pool` against a PostgreSQL wire stub on a loopback ephemeral port of the test process (Mac): stall after handshake, stall before handshake, 20 concurrent probes, refused, recovery, HTTP body through the global filter, healthz while not ready |
| ★ `apps/control-api/test/health-readiness.db.spec.ts` (new) | C2 | Real PostgreSQL: ready, a saturated pool answers `POOL_SATURATED` within the bound, 200 sequential probes leave nothing in `pg_stat_activity` |
| `upgrade/ai_native_loop/implementation/cell/ops_check.sh` | C2 / QE-T103 | Fault check now also needs the reason, a `request_id`, no `REQUEST_REJECTED`, and an answer under 5 s (it was 20 s) |
| `src/ai-native/authority/session-authority.ts` (new) | DX-431, DX-436(1), DX-S12-P2A-1 | Binding schema, `sessionBindingOf` / `grantBindingOf` / `requestAuthorityOf`, the pure `authorityRefusal`, read-only `PortalAuthorityFactsReader` (it reads `auth_sessions` and `portal_users`, never touches last-seen and never retires a session) |
| `migrations/1723680000195_ai-native-authority-binding-v1.sql` (new) | same | `turn_attempts.authority_binding` (PORTAL_SESSION only), `batch_continuations.authority_binding` (DURABLE_GRANT, START only); written on insert only, no UPDATE grant |
| `session.service.ts`, `session.controller.ts`, `session.store.ts`, `session.repository.ts`, `commands.ts`, `message.service.ts`, `memory/reviews.controller.ts`, `memory/reviews.service.ts` | same | The request's Portal session (id, `session_version`, absolute expiry) becomes a binding on the attempt (send, retry, review). Card replies and RESUME carry their own binding on the outbox payload |
| `gateway/agent-gateway.ts` | same | Optional reader (8th constructor arg). Checks before start, resume or continuation, before tool results leave (EGRESS), and at every tool call (TOOL). A refusal cancels the model turn by policy: task STOPPED with the reason, nothing sent, `quantbt_effect: NONE_MODEL_TURN_ONLY` |
| `experiments/dispatch/continuation.service.ts`, `batch.controller.ts`, `experiments.store.ts`, `experiments.repository.ts`, `dispatch/runner.store.ts`, `runner.repository.ts`, `runner.memory-store.ts`, `batch-runner.service.ts` | same + F12 | A START writes a DURABLE_GRANT. The runner re-checks it at every step (generation, actor, expiry). Planned drain: `closing` flag, bounded 6 s wait, then retire |
| `gateway/turn-worker.ts` | F12 | `beforeApplicationShutdown` → `drainForShutdown(6 s)`: claims nothing new, waits for held turns, leaves open ones claimed (never acked early) |
| `analysis/effective-budget.ts` (new), `analysis/analysis.service.ts`, `analysis.store.ts`, `analysis.repository.ts`, `preferences/preferences.service.ts` | Effective budget (FC-03b) | One rule for every origin; pinned on the spec and on the row (`budget_ref`, `budget_basis`); `analysisBudgetOf` = Settings' `budget_effective` + seq; the episode scan no longer hard-codes `DEFAULT_ANALYSIS_BUDGET` (`analysis.service.ts:407` at base) |
| `migrations/1723680000196_ai-native-analysis-budget-ref-v1.sql` (new) | same | `analyses.budget_ref` / `budget_basis`, insert-only, set together |
| `ai-native.module.ts` (**hot file**) | same | Two provider lines: `AI_NATIVE_AUTHORITY_FACTS` → `PortalAuthorityFactsReader`, `AI_NATIVE_BUDGET_PREFERENCES` → `AiNativePreferencesService` |
| `test/ai-native-upgrade.db.spec.ts` (**hot for every packet with a migration**) | 195/196 | AI Native regex takes 19x. The new columns and constraints are listed. A3-D (193/194) must add its own entries the same way |
| `test/ai-native-a3e-session-authority.spec.ts`, `test/ai-native-a3e-effective-budget.spec.ts`, `test/ai-native-a3e-authority.db.spec.ts` (new), `test/ai-native-s12-p2a-runner.spec.ts` (6 cases appended) | all | see §2 |
| FE `shell/PreferencesDialog.tsx`, `screens/AnalysisBudget.tsx`, `__tests__/s12P30bPreferences.test.tsx` | Budget copy | Settings says the agent's analysis is capped by these values (lower wins, pinned server-side, applies from the next analysis). "keeps the server's default" is gone |
| FE `e2e/ai-native/real/qe-a3e-session-logout.real-spec.ts` (new), `qe-p30e-preferences-applied.real-spec.ts` (limitation text) | DX-436 | see §4 |

## 2. Per item

### C2 / QE-T103: done in code; the cell closing is left for the lead
- Cause at base: `health.controller.ts:41` ran `pool.query("SELECT 1")` with no deadline (the pool had `connectionTimeoutMillis` 5 s, but no query timeout on an idle pooled client), so a paused database hung the probe. The 503 was thrown as `ServiceUnavailableException`, and `http-error.filter.ts:132-147` rewrote it to `REQUEST_REJECTED` "Invalid request.". `request_id` was `unknown` unless the caller sent one.
- Fix: the controller writes the body itself (`@Res({ passthrough: true })`). There is one deadline. At the deadline the client is `release(true)`, so its socket closes and no query is left running behind a settled race. A client handed over after the deadline is destroyed on arrival. Concurrent probes share one in-flight check. Fixed reasons: `TIMEOUT | POOL_SATURATED | CONNECTION_REFUSED | CONNECTION_LOST | DATABASE_STARTING_OR_STOPPING | QUERY_FAILED`. The body never carries an error message, host or DSN. A bad or missing `x-request-id` gets `rdy_<24 hex>`.
- Red → green: `c2_red.log` (suite fails: no probe options / bound) → `c2_green.log` (9/9: bounded 7 + health 2). DB lane: `health-readiness.db.spec.ts` 3/3 on the server.
- Body change is additive (`checks.postgres`, `request_id`). `dependencies.postgres` is unchanged. Every consumer found (compose/deploy healthchecks, scripts, ops_check) only reads `r.ok` or `status`/`dependencies`.
- Not run: `ops_check.sh --db-pause/--db-stop`. It pauses or stops the shared cell's PostgreSQL, and no disposable cell copy was available without new ports or images. **Closing command for the lead** (after rebuilding the cell from the integrated head, as cell owner): `bash upgrade/ai_native_loop/implementation/cell/ops_check.sh --db-pause; bash upgrade/ai_native_loop/implementation/cell/ops_check.sh --db-stop`. Expect `readiness_db_pause=PASS` and `readiness_db_stop=PASS`, the body showing `"postgres":"unavailable"`, a reason, a `request_id`, and an answer under 5 s. Expected reasons: `TIMEOUT` for pause, `CONNECTION_REFUSED` or `CONNECTION_LOST` for stop.

### Session authority (DX-431, DX-436(1), DX-S12-P2A-1): done for chat turns and the batch grant
- Cause: `provider/actor-context.ts` and `experiments/dispatch/runner-actor.ts` re-check the account, not the Portal session. `gateway/agent-gateway.ts` only re-checks membership (`ownerIsMember`). A turn kept reading after logout.
- Rule (A3 §10.2), with one test per row:

| Row | Behaviour | Test |
|---|---|---|
| Close tab / transient disconnect | Nothing revokes; the turn completes | `a3e-session-authority` "close tab" |
| Session expired / logout | No new start, resume, continuation, tool or result submission: model turn cancelled POLICY, task STOPPED `PORTAL_SESSION_ENDED` / `PORTAL_SESSION_EXPIRED`, bridge never started | "logout before start", "expired mid-turn", DB spec on the real `auth_sessions` and session repository |
| Revoke-all / password change | `ACTOR_GENERATION_CHANGED` (session_version moved) | "revoke-all", DB facts reader |
| Re-auth | A card answered from a new live session continues under that session; answered from the ended one, it does not | "card answered after logout" |
| Membership revoked | S11-B2 gateway path kept (`MEMBERSHIP_REVOKED`, cache invalidation via `noteMembershipRevoked`); the shared rule also returns it when the caller passes `member: false` | rule table |
| Provider stream open | The buffered tool call is not run and nothing is submitted (`bridge.cancels = [POLICY]`) | "expired mid-turn" |
| Admitted QuantBT run | Never cancelled by this rule (model turn only) | asserted `quantbt_effect` |
| Finite batch with durable grant | Logout does not stop it; generation change, inactive person, password pending, lost membership or approval expiry do | runner spec "A3-E" block (4 cases) |
| No binding | Fail-closed `AUTHORITY_UNBOUND` once the reader is wired; unwired harnesses keep S11 behaviour | two cases |

- Red → green: `session_red.log` (7 failed) → `session_green.log` (13/13, later 15/15 with the drain cases). Runner: `runner_grant_red.log` (2 failed) → `runner_grant_green.log` (21/21).
- Login, CSRF and ACL are not changed. No auth hook was added: the check reads the session row read-only at each effect, so `src/auth/**` is untouched.
- For A3-D: call `authorityRefusal(binding, { user, member }, "DISPATCH", nowUtcMs, { actorUserId, workspaceId })` from `authority/session-authority.ts` in the permit, just before the canonical side effect. The runner's binding is `candidate.authority_binding`. Page-driven dispatch (routes 6/9/12) runs inside the guarded request, so its session is live by construction. Do not add a second session reader. The reader is `AI_NATIVE_AUTHORITY_FACTS`.

### Effective budget (A3 §11.3): done
- Cause: `analysis.service.ts:407` (base) hard-coded `DEFAULT_ANALYSIS_BUDGET` in the episode scan, and the agent tool path took the model's numbers as they came. The Settings budget only pre-filled the manual form.
- Rule (`analysis/effective-budget.ts`):
  - AGENT: each bound is the lower of the model's request and the setting.
  - USER / APPROVAL: the person's explicit form values, or the exact approved request, stand.
  - A request with no budget (the episode scan): the setting, else the ceiling.
  - Above the ceiling: the spec schema refuses it before anything is charged.
  - The resolved values ride the spec, so `spec_digest`, the governor reservation and the worker job all use them. Basis and ref are pinned on the row.
- Mid-task: a later setting never rewrites a queued analysis. A replay of the same key that would now resolve differently returns `AI_NATIVE_IDEMPOTENCY_CONFLICT`. The next request uses the new value.
- Red → green: `budget_red.log` (4 failed) → `budget_green.log` (8/8). FE copy: `fe_copy_red.log` (1 failed against base copy) → `fe_copy_green.log` (26/26).

### F12 (A3 §11.5): partly done
- Done (control-api / AI Native): a planned drain for the turn worker and the batch runner, bounded at 6 s inside Docker's 10 s. Neither claims or steps anything new. Open turns keep their claim and resume from the persisted bridge cursor after the lease; a runner step keeps its lease and is taken over with a higher token. Red → green: `f12_drain_red.log` (3 failed against base behaviour) → `f12_drain.log` (38/38).
  - Regression test, already true at base: an admitted run that Research fails after a control-plane loss reads FAILED, never COMPLETED, and is never replaced (creates = 1 per intent).
  - The runtime off switch (`AI_NATIVE_RUNTIME_OFF_FILE`, DX-344) stays the no-restart path.
- Not done: the actual run loss. Its cause is `apps/portal/backend/src/portal_api/services/research_retained_receipt.py:385-386`, where `_post` turns `URLError` into a terminal error, plus the same class at `PY/workers/durable_worker.py:443-449` (start ack). That file is outside COMMON's editable paths (`apps/portal/backend/**` tests only), and COMMON forbids Python worker semantics. `a3/E_F12_worker_proposal.patch` holds the hunk: retry only a refused connect (`ConnectionRefusedError`, never sent, so never applied), at 0.5/1/2/4/8/8 s (about 23 s, inside the lease). HTTP refusals and post-send timeouts stay terminal. It parses but is not tested and not applied. The start-ack wait needs the same treatment.

## 3. Contract changes, migrations, flags
- HTTP: `GET /api/control/readyz` body adds `checks.postgres {state, reason, elapsed_ms, deadline_ms}` and `request_id`, plus headers `cache-control: no-store` and `x-request-id`. The 503 is now the controller's body. Any other `HttpException` 503 is `SERVICE_UNAVAILABLE`. There is no OpenAPI document for readyz in `packages/contracts`.
- AI Native public contracts: unchanged. New `failure_code` / `state_reason` values (`PORTAL_SESSION_ENDED`, `PORTAL_SESSION_EXPIRED`, `ACTOR_GENERATION_CHANGED`, `AUTHORITY_UNBOUND`, `AUTHORITY_FACTS_UNAVAILABLE`, …) fit the existing `^[A-Z][A-Z0-9_]{1,63}$`. Runner `last_reason_code` can be `ACTOR_GENERATION_CHANGED`.
- Migrations: 1723680000195 and 1723680000196 (reserved numbers). Both are additive nullable columns with no UPDATE grant; rollback is dropping them.
- Flags: none new.

## 4. Proposed DX rows, rows moved, real specs
- DX-A3E-1 (C2): readyz bound 2 s, single-flight, destroy-on-deadline, fixed reasons, controller-written 503; filter 503 → `SERVICE_UNAVAILABLE`.
- DX-A3E-2 (DX-436(1) option "store the session and check each step", supersedes the DX-431 limit): PORTAL_SESSION binding on attempt / outbox, DURABLE_GRANT on START; checks at TOOL and EGRESS boundaries; fail-closed `AUTHORITY_UNBOUND`. Limit: a text-only stream already open is not cut mid-text; it stops at its next tool call, submission or resume. In-flight attempts from before migration 195 end typed `AUTHORITY_UNBOUND` once.
- DX-A3E-3 (effective budget): the per-origin rule above, pinning, replay-conflict rule, Settings copy.
- DX-A3E-4 (F12): planned drain 6 s for turn worker and runner; the worker connect-refused retry is a proposal (path rule).
- Moves:
  - QE-T103 health clause → PASS pending the lead's ops_check run.
  - DX-431 / DX-436(1) → implemented.
  - The S12 hand-off "budget mặc định" row → done.
  - F12 → control-plane half done, worker half open.
  - QF-BE-12: the agent half is now honoured.
- Real spec for the closing: `qe-a3e-session-logout.real-spec.ts`. It proves (1) a card answered from a new session after logout continues and COMPLETES, and (2) the logged-out context's reply gets 401. Half (3), a queued turn cancelled `PORTAL_SESSION_ENDED` with bridge `startTurn` 0, races the worker's claim. It records "not shown this run" rather than passing falsely; the unit and DB lanes are the proof for (3).

## 5. Blocked
- C2 cell fault run: needs a pause/stop of a cell PostgreSQL. Not allowed on the shared cell for me; no disposable cell without new images or ports. Resource: lead / cell owner, one `ops_check.sh --db-pause` and `--db-stop` after rebuild.
- F12 worker half: write access to `apps/portal/backend/src/portal_api/services/research_retained_receipt.py` and `PY/workers/durable_worker.py` is outside COMMON §"What you may edit". The proposal patch is ready. Its proof would be `cell.sh compose restart control-api` during a RUNNING probe, followed by reading the run COMPLETED.

## 6. Lane counts and other findings
- Lane counts:
  - control-api non-DB ai-native + health: 81 files, 1525 passed / 11 skipped / 1 todo (`lane_final.log`).
  - Server DB lane (all `ai-native*.db.spec.ts` + health): 36 of 38 files passed, 161 passed / 8 skipped / 1 failed (`db_lane_full.log`).
  - FE ai-native: 75 files, 1201 passed (`fe_lane.log`).
  - control-api `tsc -p tsconfig.build.json`: 0 errors. FE tsc: 22 errors, all in `src/research/**` (macOS case collision `DataDeclaration.ts` / `dataDeclaration.ts`), 0 in ai-native.
- The one DB failure (`ai-native-s11-g1-journeys.db.spec.ts`, A2 "analysis ended FAILED") is identical at base 9d618e51 run from `a3lanes/e_base` (`db_journeys_base.log`). It is environmental: the lane copy has no Python worker. It is not a regression.
- Wrong elsewhere:
  - `s12w2/apps/control-api/node_modules` (the COMMON link target) is incomplete: `@nestjs/common` has no `package.json`, so every spec fails to import. I linked `SP/p30be/apps/control-api/node_modules`, as A3-D did.
  - control-api `tsc -p tsconfig.json` (tests included) reports about 300 pre-existing errors in test files.
