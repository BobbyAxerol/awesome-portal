# API_AND_TOOL — AI Native Loop, ANX-01 slice (session · task · turn · events · interaction · context · usage)

status: PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22) · 2026-10-19 · authority for the ANX-01 code packages. Sources: V11 §8.2–§8.4, §9, §10.2, §12.11, §14.9; PACK 01_IA §16.4, §17, §18, §19; spec 00 §5, spec 01 §5; SNAP patterns (`run-library.controller.ts`, `progress.controller.ts` SSE, `etag.ts`, `bounded-read.ts`, `scheduler-outbox.service.ts`, migration 045 style, `test/harness.ts`).

## 1. Placement and conventions

| Item | Decision |
|---|---|
| Backend module | `apps/control-api/src/ai-native/**`, NestJS, registered in `app.module.ts` (controllers + providers, additive hunk), guarded by `SessionGuard`; feature flag `FEATURE_AI_NATIVE` (`config.ts` zod enum, default `"false"`); when off every route answers `404` with code `AI_NATIVE_NOT_ENABLED` and the frontend hides the entry |
| Route prefix | `/api/v1/quantbt/ai-native/*` (same-origin, session-scoped like research); CSRF header `x-portal-csrf` on every write (reuse `CSRF_HEADER` from `auth/cookies.ts`) |
| Contracts | zod in `src/ai-native/*.contract.ts`; openapi `packages/contracts/openapi/ai-native-session.openapi.json` (operationIds below); generated `generated/ai-native-session.d.ts` via `generate:ai-native-session`; frontend alias `@portal/contracts-ai-native-session` |
| Errors | `AiNativeError(code, message, status)` like `ResearchRunLibraryError`; codes `AI_NATIVE_<SURFACE>_<KIND>`; 403 and 404 share one neutral message (F-04 rule); 401 → session expired |
| DB | schema `ai_native`, tables prefixed `ai_native_` inside it is not needed: schema name is the prefix; migration `1723680000145_ai-native-session-v1.sql` (was `1723680000100_…` until 2026-10-23; renamed to 145/146/147 on 2026-10-23, DX-87); runtime role grants identical to research pattern; no FK into `research.*` in ANX-01 (refs stored as text + `ref_kind`) |
| Reads | ETag + `private, no-cache` through `sendRevalidatable`; read admission through a new `BoundedResearchReadAdmission` instance owned by the module (not the research one) |
| Writes | short transaction + `ai_native.outbox` row; idempotency by `(workspace_id, idempotency_key)` unique; CAS by `expected_revision` → `409 AI_NATIVE_REVISION_CONFLICT` |
| Ids | `ses_`, `tsk_`, `trn_`, `att_`, `evt_`, `int_`, `ctx_`, `chk_`, `usg_` + 20 base32 chars, server-generated; never parsed by the browser |
| Time | UTC ms integers in JSON (`*_utc_ms`); DB `timestamptz` |
| Numbers | token counters integers; any money is a decimal string; missing = `null` + `availability` enum, never 0 |

## 2. Tables (migration v1, as implemented — DX-36)

Migration `1723680000145_ai-native-session-v1.sql`. Columns below are the implemented v1 (DX-36 wrote back the extra table `command_receipts` and the extra columns the code needed); every `*_at` is `timestamptz`, every id is `xxx_` + 20 base32 characters checked by a `CHECK`.

```
ai_native.sessions         (session_id pk, workspace_id → workspaces, owner_user_id → portal_users, title, mode ASK|BUILD, status ACTIVE|ARCHIVED,
                            context_revision int, snapshot_revision bigint, created_at, updated_at, last_activity_at)
ai_native.session_context  (session_id → sessions, context_revision int ≥ 1, context_manifest_ref ctx_… unique, mode ASK|BUILD,
                            manifest jsonb  -- ContextManifest ten components, each {state: UNBOUND|BOUND|STALE|DENIED, ref, digest, summary}
                            , pinned_refs jsonb, created_by, created_at; pk (session_id, context_revision))
ai_native.tasks            (task_id pk, session_id → sessions, kind CHAT|ANALYSIS|AUTHORING|EXPERIMENT|REVIEW, state  -- axis Task (01_IA §17.1)
                            , state_reason, binding jsonb  -- immutable task binding {context_revision, context_manifest_id, mode, pinned_refs}
                            , created_by, created_at, updated_at, stopped_at)
ai_native.turns            (turn_id pk, task_id → tasks, session_id → sessions, role USER|AGENT, client_message_id, text, context_manifest_ref,
                            status PENDING|STREAMING|COMPLETED|FAILED|CANCELLED, created_at, completed_at;
                            unique (session_id, client_message_id); check role = USER ⇔ client_message_id not null)
ai_native.turn_attempts    (attempt_id pk, turn_id → turns (the AGENT turn), ordinal 1…1000, bridge_version, request_key unique,
                            status PENDING|STREAMING|AWAITING_TOOL_RESULTS|AWAITING_INTERACTION|COMPLETED|FAILED|CANCELLED, terminal_reason,
                            bridge_last_sequence bigint  -- last bridge sequence persisted; a replay at or below it is a no-op
                            , started_at, ended_at, prefix_fingerprint, context_plan jsonb; unique (turn_id, ordinal))
ai_native.events           (event_id pk, session_id → sessions, sequence bigint ≥ 1, task_id, turn_id, attempt_id, type (§5, incl. turn.accepted),
                            payload jsonb ≤ 128 KiB, schema_version 'ai_native.event.v1', created_at; unique (session_id, sequence))
                            -- monotonic and gapless per session (max+1 under the session row lock); the SSE stream and the Activity read use it
ai_native.interactions     (interaction_id pk, session_id → sessions, task_id → tasks, turn_id → turns, attempt_id → turn_attempts,
                            bridge_interaction_ref  -- the bridge's own card id, sent back by the gateway only
                            , revision int ≥ 1, context_revision int, kind CLARIFICATION|SUGGESTION, status AWAITING_USER|ANSWERED|SKIPPED|SUPERSEDED,
                            card jsonb  -- ai_native.user_interaction.v1
                            , answer jsonb, answered_by, answered_at, created_at)
ai_native.checkpoints      (checkpoint_id pk, task_id → tasks, turn_id → turns, attempt_id → turn_attempts, kind TOOL_REQUEST|TOOL_RESULT|INTERACTION|STOP|COMPACTION,
                            tool_call_id, payload jsonb, created_at; unique (attempt_id, kind, tool_call_id) where tool_call_id is not null)
                            -- a retry (DX-30) reuses an earlier attempt's TOOL_RESULT of the same turn and writes its own row {dispatched:false, reused_checkpoint_id}
ai_native.usage_receipts   (usage_id pk, attempt_id → turn_attempts, provider_request_ref, receipt_ref, usage_revision int ≥ 1, cumulative bool, final bool,
                            ordinary_input_tokens, cache_read_input_tokens, cache_write_input_tokens, output_tokens  -- bigint, NULL = not reported
                            , availability REPORTED|PARTIAL|NOT_REPORTED|UNKNOWN, pricing_ref, raw_ref, created_at;
                            unique (attempt_id, provider_request_ref, usage_revision))
ai_native.outbox           (outbox_id pk, session_id → sessions, kind TURN_START|TURN_CONTINUE_INTERACTION, payload jsonb ≤ 4 KiB, created_at, claimed_at, acked_at)
                            -- send and retry write TURN_START {attempt_id}; an interaction reply writes TURN_CONTINUE_INTERACTION
ai_native.audit_log        (audit_id pk, workspace_id → workspaces, actor_user_id, operation_id aiNative…V1, effect_class, target_ref,
                            outcome APPLIED|REPLAYED|NOT_APPLIED, reason_code, created_at)
ai_native.command_receipts (workspace_id → workspaces, idempotency_key, operation_id, actor_user_id, request_digest sha256:…, response jsonb ≤ 256 KiB,
                            created_at; pk (workspace_id, idempotency_key))   -- §1 idempotency; a replay returns `response` with replayed=true
```
Indexes: `(workspace_id, last_activity_at desc, session_id desc)` and `(workspace_id, owner_user_id, last_activity_at desc, session_id desc)` on sessions; `(session_id, created_at desc, task_id desc)` on tasks; `(session_id, created_at desc, turn_id desc)` on turns; `(session_id, status, created_at desc)` on interactions; `(task_id, created_at)` and `(turn_id, kind, tool_call_id) where tool_call_id is not null` on checkpoints; `(created_at, outbox_id) where acked_at is null` on outbox; `(workspace_id, created_at desc)` on audit_log. Guard trigger: `events` and `usage_receipts` are append-only (UPDATE/DELETE raise `55000`), as research migration 042 does for the descriptor registry. Runtime role `portal_research_runtime` (DX-20): SELECT + INSERT on every table, UPDATE only on the mutable workflow columns (sessions title/mode/status/revisions/times; tasks state/state_reason/updated_at/stopped_at; turns text/status/completed_at; turn_attempts bridge_version/status/terminal_reason/bridge_last_sequence/started_at/ended_at; interactions status/answer/answered_by/answered_at; outbox claimed_at/acked_at), never DELETE.

## 3. Operations (openapi `ai-native-session`, eleven operations)

| operationId | Method path | Effect class | Body / query | Response | Notes |
|---|---|---|---|---|---|
| `aiNativeSessionListV1` | `GET /api/v1/quantbt/ai-native/sessions?workspace_id&cursor&limit` | READ_AUTHORIZED | keyset by `last_activity_at desc, session_id desc`, limit ≤ 50; `workspace_id` defaults to the Portal session's workspace | `{ workspace_id, items[], next_cursor, coverage, etag, as_of_utc_ms }` | 00 Resume rows; `workspace_id` is always published (DX-28), also on an empty page |
| `aiNativeSessionCreateV1` | `POST …/sessions` | APPLY_WORKSPACE (session write) | `{ workspace_id?, title?, mode, initial_context?: { refs[] }, idempotency_key }` | `201 { session, replayed }` | first `Send` on 01 creates it; `workspace_id` absent → `portalWorkspaceId` of the Portal session, membership checked either way (DX-28) |
| `aiNativeSessionSnapshotGetV1` | `GET …/sessions/{sid}/snapshot?view_context_id` | READ_AUTHORIZED | | `SessionSnapshot` (§4) with ETag | one read model per session + view context |
| `aiNativeSessionEventsStreamV1` | `GET …/sessions/{sid}/events?after_seq` (+ `Last-Event-ID`) | READ_AUTHORIZED | SSE | events `ai_native.event` with `id: <sequence>`; `ai_native.gap` terminal on backpressure | same shape rules as research progress stream; ≤ 20 viewers per session |
| `aiNativeSessionContextPatchV1` | `PATCH …/sessions/{sid}/context` | READ_AUTHORIZED (context revision) | `{ expected_revision, pin?: ref[], unpin?: ref[], mode? }` | `{ context_revision, manifest, pinned_refs }` | `409 AI_NATIVE_REVISION_CONFLICT` on CAS miss; running task not retargeted; ref kinds include `CLOCK` and `RANGE` (DX-32): DATASET, SYMBOL, CLOCK and RANGE bind the `data` component |
| `aiNativeMessageSendV1` | `POST …/sessions/{sid}/messages` | CHAT / READ_AUTHORIZED | `{ client_message_id, idempotency_key, text, mode, attachments?: ref[], context_revision }` | `202 { turn, task, attempt, replayed }` | replay returns the same receipt (`replayed: true`); persists the USER turn as a `turn.accepted` event (DX-29); a send while a task is RUNNING / WAITING_APPROVAL / WAITING_RESOURCE / PAUSED is `409 AI_NATIVE_TASK_BUSY` (DX-37); a send while WAITING_INPUT supersedes the open question |
| `aiNativeTurnRetryV1` | `POST …/turns/{turnId}/retry` | CHAT | `{ idempotency_key }` | `202 { turn, task, attempt, replayed }` | DX-30: a new attempt (next ordinal) of the same AGENT turn after a FAILED or CANCELLED last attempt; same user turn, task binding and context plan; tool receipts and checkpoints of the earlier attempt are reused, never re-run; `turnId` is the agent turn (`attempt.turn_id`), a user turn id resolves to the agent turn of its task; `409 AI_NATIVE_TURN_NOT_RETRYABLE` when the last attempt is not FAILED/CANCELLED or a newer message exists, `409 AI_NATIVE_TASK_BUSY` when another task runs, `404 AI_NATIVE_TURN_NOT_FOUND` (neutral) otherwise; offered in the snapshot as action `turns.retry` with `target_ref` = the agent turn (DX-52) |
| `aiNativeTaskControlV1` | `POST …/tasks/{tid}/control` | task control (§7.3) | `{ control: STOP\|PAUSE\|RESUME\|BRANCH\|STEER, idempotency_key, note? }` | `{ task, applied: bool, reason_code, replayed }` | `STOP` cancels the model attempt only; never a run |
| `aiNativeInteractionReplyV1` | `POST …/interactions/{interactionId}/reply` | CONTEXT_ONLY | `{ revision, answers: { question_id, option_ids[], free_text }[], skipped?: bool, idempotency_key }` (DX-23: `free_text` is `string \| null`, `skipped` at the top level, same as the bridge `interaction_result.v1`) | `{ interaction, turn, replayed }` | `409 AI_NATIVE_INTERACTION_SUPERSEDED` for stale revision; never grants compute |
| `aiNativeUsageGetV1` | `GET …/sessions/{sid}/usage` | READ_AUTHORIZED | | totals per task / attempt with `availability` | Details / Context `model` row |
| `aiNativeActivityListV1` | `GET …/sessions/{sid}/activity?after_seq&limit` | READ_AUTHORIZED | page of typed events | `{ items[], next_after_seq, has_more, event_cursor }` | Activity tab after reload; `turn.accepted` gives the user turn text back (DX-29) |

Every write: `SessionGuard`, CSRF, zod `safeParse` → `400 AI_NATIVE_<X>_INVALID`, workspace membership check, audit row.

- **One message = two turns (DX-35).** The receipt's `turn` is the USER turn as sent; `attempt` hangs on the AGENT turn, so `attempt.turn_id` is the agent turn id and never equals `turn.turn_id`. Every agent event (`turn.started`, `text.delta`, tool, usage, `turn.completed|failed|cancelled`) carries the agent `turn_id`; only `turn.accepted` carries the user `turn_id` (with `attempt_id: null`). A retry receipt returns the same user `turn` and the new `attempt`.
- **Affordance reasons (DX-31).** `ActionAffordance.reason_code` is the closed enum `ActionReasonCode`: `AI_NATIVE_REASON_{NO_SESSION, NO_WORKSPACE, NO_TASK, TASK_BUSY, TASK_NOT_RUNNING, INTERACTION_STALE, FLAG_OFF, NOT_IN_PHASE, PERMISSION, PROVIDER_UNAVAILABLE, BUDGET, NONE}`; `NONE` exactly when `enabled` (zod refines it), any other value names why not; optional `reason_detail` (1…240 chars) is a server sentence for a details disclosure. ANX-01 emits `NONE`, `TASK_BUSY` (Send while a task is busy, Stop stays offered — DX-37), `NO_TASK`, `TASK_NOT_RUNNING` and `INTERACTION_STALE`; the browser uses `NO_SESSION` for its own pre-session controls. `TaskControlResult.reason_code`, `task.state_reason` and event reason codes stay open `ReasonCode` strings.
- **Error codes.** `AI_NATIVE_NOT_ENABLED`, `…_SESSION_{INVALID,NOT_FOUND,UNAVAILABLE}`, `…_SNAPSHOT_INVALID`, `…_EVENTS_{INVALID,CAPACITY}`, `…_CONTEXT_INVALID`, `…_MESSAGE_INVALID`, `…_TASK_{INVALID,NOT_FOUND,BUSY}`, `…_TURN_{INVALID,NOT_FOUND,NOT_RETRYABLE}`, `…_INTERACTION_{INVALID,NOT_FOUND,SUPERSEDED}`, `…_USAGE_INVALID`, `…_ACTIVITY_INVALID`, `…_REVISION_CONFLICT`, `…_IDEMPOTENCY_CONFLICT`, `…_CSRF_REJECTED` (23). The busy case moved from `AI_NATIVE_REVISION_CONFLICT` to `AI_NATIVE_TASK_BUSY` (DX-37); a stale context revision and an archived session stay `AI_NATIVE_REVISION_CONFLICT`.

## 4. SessionSnapshot (fixture shape C05 of the pack, trimmed to ANX-01)

```
{ schema_version: "ai_native.session_snapshot.v1", session_id, view_context_id, snapshot_revision, event_cursor,
  server_time_utc_ms, observed_at_utc_ms, workspace_id,
  context: { revision, manifest: { actor, intent, source, data, runtime, parameter, evaluation, evidence, ui, instruction }  // each {state, ref?, digest?, summary?}
            , pinned_refs[] },
  selected: { task_id?, turn_id?, run_ref?, lane?, revision? },
  axes: { task: TaskState, approval: "NONE", plan: null, node: null, run: null, evidence: "UNBOUND", review: "NOT_REQUESTED", proposal: null, draft_validation: "NOT_CHECKED" },
  counts: { turns, tasks_active, interactions_awaiting },
  available_actions: ActionAffordance[],   // action_id, target_ref, context_revision, enabled, reason_code, required_inputs[], approval_requirement, effect_class, cost_summary?, navigation_target?
  pending_attention: [ { kind: "INTERACTION"|"PROVIDER_FAILED"|"STOPPED", ref } ],
  artifact_refs: [], usage_summary: { availability, input_total_tokens?, output_tokens? } }
```
`available_actions` in ANX-01: `conversation.send`, `context.update`, `tasks.control`, `interactions.reply`, `navigation.resolve`, and `turns.retry` (DX-52, effect CHAT, `required_inputs ["idempotency_key"]`, `target_ref` = the agent turn) only while the latest task's last attempt is FAILED or CANCELLED and the task is `WAITING_INPUT` (recoverable failure) or `STOPPED` (stop, DX-39) — never from a non-recoverable `FAILED` task; `conversation.send.target_ref` is always null; later phases append.

## 5. SSE event types (ai_native.event.v1 payload tagged union)

`turn.accepted` (DX-29: the USER turn at send — payload `turn_id, task_id, client_message_id, text, mode, created_at_utc_ms`; envelope `turn_id` = user turn, `attempt_id` null; first event of every message), `turn.started`, `text.delta` (batched ≥ 150 ms or 400 chars), `tool.call.requested`, `tool.call.completed`, `interaction.requested`, `interaction.answered`, `usage.updated`, `turn.completed`, `turn.failed`, `turn.cancelled`, `task.state_changed`, `context.updated`, `snapshot.invalidated`. Each event row carries `sequence`; the browser resumes with `after_seq`; a missing range → client fetches the snapshot, never replays side effects. A retry (DX-30) appends `task.state_changed` (`FAILED|STOPPED → RUNNING`, `reason_code USER_RETRY`) on the new attempt; the new attempt's events carry its own `attempt_id`, and a reused tool receipt appears as one `tool.call.completed` (no `tool.call.requested`) with the earlier `operation_receipt_ref`.

## 6. Gateway and bridge (in-process)

```ts
interface AgentBridgePort {               // src/ai-native/bridge/contract.ts; shape = PROVIDER_BRIDGE_CONTRACT_V1 §4 (DX-25)
  getCapabilities(ctx: { connectionRef; actorContextRef }): Promise<Capabilities>;
  startTurn(req: BridgeRequest): Promise<TurnHandle>;             // one model exchange step (STEPWISE_CONTINUATION)
  streamTurn(h: TurnHandle, afterSequence?: number): AsyncIterable<BridgeEvent>;
  submitToolResults(h: TurnHandle, results: ToolResult[]): Promise<SubmitAck>;   // then streamTurn again
  submitInteractionResult(h: TurnHandle, r: InteractionResult): Promise<SubmitAck>;
  cancelModelTurn(h: TurnHandle, reason: "USER"|"POLICY"|"BUDGET"): Promise<CancelOutcome>;
  getTurnStatus(h: TurnHandle): Promise<TurnStatus>;
  resumeTurn(h: TurnHandle, lastSequence: number): Promise<ResumeOutcome>;
}
```
`FixtureBridge` replays `bridge/fixtures/transcript_*.json` chosen by a `fixture:` directive in the user text (dev only, behind `FEATURE_AI_NATIVE_FIXTURE_BRIDGE`), default `plain_text`. The gateway (`AgentGateway`) owns: tool allowlist per effect class, `ContextManifest` resolution, policy check before every `startTurn`/continuation, checkpoint before any side effect, interaction persistence, usage upsert, event persistence (every bridge event → `ai_native.events` with sequence), stop handling. ANX-01 tools: `research.read_session_context` (READ) only; later phases register more.

## 7. Context compiler v0

Input: session context manifest, instruction pack ref (`core-policy@0.1.0`, content digest), tool subset, retained turns (last N by budget), current message. Output: `ContextDeliveryPlan` (schema `context_delivery_plan.v1`) with ordered blocks `TRUSTED_POLICY → TRUSTED_RUNTIME_REFERENCE → APPROVED_SKILL → UNTRUSTED_REFERENCE_DATA → CURRENT_TASK_DATA`, token estimate per block (chars/4 estimate, flagged `estimate: true`), `prefix_fingerprint` = sha256 of the stable blocks' digests in order. Never includes `now`, request ids or the user message in stable blocks. Stored on `turn_attempts.context_plan`.

## 8. Usage consumer

Upsert by `(attempt_id, provider_request_ref, usage_revision)`; cumulative snapshots replace, non-cumulative add; `input_total = ordinary + cache_read + cache_write` only when all three `REPORTED`; else `availability: PARTIAL|UNKNOWN` and totals `null`. Reconnect never double counts (fixture `transcript_reconnect` → 2950).

## 9. Frontend (ANX-01 scope)

- Mount: `apps/portal/frontend/src/features/quantbt/QuantBTModule.tsx` additive route `ai-native/*` placed before `:tab`, and (DX-34) `ai-native(/.*)?` added to the `RESEARCH_SCREEN` pattern so AI Native routes drop the module header and the legacy 4 s `runs` / `strategies` reads; `aiNative.css` then gives the 01 frame the full content box (`.portal-content:has(.an-shell) { padding: 0; max-width: none }`, height `calc(100vh - var(--topbar-h))`); module `src/features/ai-native/AiNativeModule.tsx` with routes `/` (00 Loop Map), `/start` (01), `/s/:sessionId` (01 bound to a session), later `/s/:sid/write|refine|verify|read|next`.
- Stores (React context + react-query, no new dependency): `WorkspaceStore` (snapshot, selected scope), `ConversationStore` (turns, partial text, composer draft in sessionStorage keyed by user+session), `ViewStateStore` (focus, tabs, pane sizes in localStorage), `ActionDispatcher` (allowlisted `action_id` → client call with idempotency keys), `EventStream` (SSE with `after_seq` resume, gap → snapshot).
- Client `aiNativeClient.ts` with named operations only, ETag/304 via `Fresh` pattern of `evidenceClient.ts`, refusal mapping reusing `researchRefusal.ts` with `AI_NATIVE_*` codes, `ResearchState` vocabulary (`loading/empty/partial/stale/denied/unavailable/failed-retryable/terminal/available`).
- Layout per hi-fi 01 (`AI Native 01 Start Research.dc.html`): header rows (identity line, route chip, status chip), left rail (Layers / Tools), chart column (ANX-01: typed `UNBOUND` placeholder with the range bar), agent column (Conversation / Activity / Context tabs; composer with Ask / Build / Send / Stop and context chips), dock (Source / Inputs / Problems / Plots / Console tabs; ANX-01 shows typed absence), footer. English copy; numbers mono; tokens from `styles/tokens.css` only (no new hex; `tokens.test.ts` must pass).
- 00 Loop Map: `landing` (sessions list from `aiNativeSessionListV1`, `Start a conversation`, `Resume →`), `empty` (no history), capability card reads existing Atlas + datasets (`researchFoundationAtlasGetV1`, `researchDatasetCatalogGetV1` names from A1), `errors` typed states.
- 01 Start research: `empty` (Choose data card reading the dataset catalog; composer), `template` deferred to ANX-04 (needs drafts) → shows the card with `disabled_reason`, `agent` (streaming turn from the fixture bridge, Activity rows, Context rows), `recover` (reconnect with cursor; `provider unavailable` typed; Retry turn).
- F1 behaviour (DX-28…DX-37): Send is enabled before a session exists, also in an empty workspace — the create names the workspace the snapshot or the list page published and otherwise omits it (DX-28); the user turn and its text come back after a reload from `turn.accepted`, agent bubbles are keyed by attempt and carry the agent turn id (DX-29, DX-35); `Retry turn` dispatches `turns.retry` (DX-52; F1 used `conversation.send`) with the failed agent turn id → `aiNativeTurnRetryV1`, never a new message, and the second attempt renders as `attempt 2` under the failed one (DX-30); disabled reasons read one copy table keyed by `ActionReasonCode`, `reason_detail` sits in a `<details>` disclosure (DX-31); the data selection pins `DATASET`, `SYMBOL`, `CLOCK` and a range-bar `RANGE` preset through `context.update` (DX-32); while a task is busy Send shows the `TASK_BUSY` reason and Stop stays offered, and a `409 AI_NATIVE_TASK_BUSY` reads its own sentence (DX-37).
- Tests: vitest for state mapping, action affordance rendering, SSE resume (`after_seq`), CAS 409 handling, scope isolation of query keys (user A/B), composer draft persistence; `tokens.test.ts` and `navigation.test.ts` stay green.

## 10. Acceptance ids covered in ANX-01

HF-V1-04 (chat without alpha), HF-V1-06 (partial tool args never dispatched), HF-V1-07 (question option / free text / skip), HF-V1-08 (reply from a stale tab → 409), HF-V1-14 (user A/B isolation), HF-V11-01 (no baseline → docs only), HF-V11-14 (deterministic prefix), HF-V11-23 (usage idempotent on reconnect), UXB rows of 00 and 01 marked MOCKED in `05_ACCEPTANCE.md` §1 move to IMPLEMENTED only with a test locator.

## 11. F2 amendments (2026-10-19, after QA round 1)

| Area | Change | Decision |
|---|---|---|
| §4 snapshot | `context.mode` (`ASK`\|`BUILD`) is required in the snapshot; `context.update` carries `mode`; the browser restores it on reload | F2-05 |
| §4 affordances | `conversation.send.target_ref` names the agent turn to retry while the task is `WAITING_INPUT` after a FAILED/CANCELLED attempt; a separate action `turns.retry` replaces this in F3 | DX-52 |
| §5 events | `snapshot.invalidated` payload `{ snapshot_revision, reason_code: CONTEXT_UPDATED \| TASK_STATE_CHANGED \| ATTEMPT_ENDED, components?: ContextComponentKey[] }`, emitted in the same write as the cause; the browser refetches the snapshot only on this event | F2-04 |
| §6 gateway | After a recoverable attempt failure (provider unavailable, quota, timeout, cancel) the task is `WAITING_INPUT` with `state_reason` = the bare provider code; `FAILED` only when the consumer action is `NONE` or a non-retryable `RECONNECT_CONNECTION` | DX-47, DX-51 |
| §4 context | Component states `STALE` (an invalidation touched the component; cleared by re-pin) and `DENIED` (pin refused by `AI_NATIVE_REF_ACCESS`; the ref is not echoed) are produced by the backend. In ANX-01 the access check admits every ref and no upstream watcher calls `invalidateRefs`: both states exist in the contract, neither is reachable until ANX-02 binds a resolver | F2-07 |
| §9 frontend | Composer is one row `+ · Ask/Build · note · (Back to layout) · Stop · Send` with a fixed-height reason line below; Activity controls one row with one grouped reason; Context tab curated rows then a `manifest` disclosure; `model` row opens the usage read; header chip and Activity rows use the lowercase Task words of spec 01 §4; Choose data card keeps its selection and defaults the clock to the catalog's first clock; range presets disabled until a dataset is pinned | DX-40…DX-50 |

### F3 amendments (2026-10-19, after QA round 2: N1–N3, DX-52)

| Area | Change | Decision |
|---|---|---|
| §4 affordances | Action id `turns.retry` (effect CHAT) appended to `ActionId` (zod, openapi, d.ts); emitted by `policy.ts` with `target_ref` = the agent turn when the latest attempt is FAILED/CANCELLED and the task is `WAITING_INPUT` or `STOPPED`; `conversation.send` carries no retry target any more (supersedes the F2 §4 row above); browser dispatcher allowlist has six ids and `Retry turn` dispatches `turns.retry` | DX-52 |
| §5 events | `snapshot.invalidated.reason_code` is the closed enum `InvalidationReason` = `CONTEXT_UPDATED \| INTERACTION_CHANGED \| TASK_STATE_CHANGED \| ATTEMPT_ENDED` (first that applies, in this order); `INTERACTION_CHANGED` when the append's transaction created (`interaction.requested`), answered (`interaction.answered`) or superseded (new message, Stop, cancelled attempt) an interaction row — both stores record the row write per transaction, since a supersede has no event of its own | N3 |
| §9 frontend | `interaction.requested` / `interaction.answered` update the card at once; until the snapshot's `event_cursor` reaches the `interaction.requested` sequence, an `AWAITING_USER` card gets the reply affordance on the event's word (server re-checks, `409 AI_NATIVE_INTERACTION_SUPERSEDED`) | N3 |
| §9 frontend | Composer reason line: `flex: none`, wraps to two lines at most (`-webkit-line-clamp: 2`, full text in `title`), the `details` disclosure under it with `flex: none`; the typed `chart UNBOUND · no bars read` chip moves from the chart toolbar to a status strip directly under it (`.an-chart-status`, range-bar typography) | N1, N2 |

## 12. S1b amendments (2026-10-23, NA-05 slice: DX-62…DX-68)

| Item | As implemented | Locator |
|---|---|---|
| Tool catalog | `research.read_evidence` (READ_AUTHORIZED, `ai_native.tool.read_evidence.args.v1`: `{ run_id /^rrun_[a-f0-9]{32}$/, sections?: distinct of core \| availability \| summary }`) joins `research.read_session_context`; the catalog table in `gateway/policy.ts` stays the only registration point and now carries `request_summary` per row | `SB:BE/gateway/policy.ts` |
| Pin gate | The executor accepts the call only when `run_id` is a pinned `RUN` ref of the session; otherwise `ToolRefusal` → outcome DENIED, `failure_code TOOL_REF_NOT_PINNED`, nothing read (the request checkpoint already exists, so `operation_receipt_ref` is non-null) | `SB:BE/gateway/tools.ts`, DX-62, DX-S1B-B-3 |
| Evidence reader port | `AiNativeEvidenceReader` (`context/evidence-reader.ts`, token `AI_NATIVE_EVIDENCE_READER`): `ResearchEvidenceReader` re-checks `WorkspacesRepository.isMember` on every read (DX-68) then calls the upstream `ResearchEvidenceService.hub` in-process without a PortalUser (claims `NOT_READ`); `FixtureEvidenceReader` serves `packages/contracts/ai-native/bridge/evidence/research_evidence_hub.fixture.json` labelled FIXTURE. Chosen by `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE` (default false); the snapshot publishes `evidence_source` and its ETag includes it | DX-63, DX-S1B-B-2 |
| Error mapping | 404 / 403 → `EVIDENCE_NOT_READABLE` (one neutral message); other `ResearchEvidenceError` incl. feature off → `EVIDENCE_UNAVAILABLE`; non-research errors stay `TOOL_EXECUTION_FAILED`; no retry inside the tool | DX-65, DX-S1B-B-4 |
| Card in the event | `AiNativeEvidenceCard` (`kind, source_kind, run_id, workspace_id, revision, etag, readiness, availability, as_of_utc_ms, read_at_utc_ms, data{dataset_id,symbol,timeframe,oos_observation_count}, claims: NOT_READ, open_path`) is stored in the `tool.call.completed` payload and in the TOOL_RESULT checkpoint, carried over on retry; content stays bounded at 8 192 chars with an honest `truncated` (sections written availability, summary, core so a cut drops core first) | DX-64, DX-S1B-B-1 |
| Contract | Components `EvidenceSourceKind`, `EvidenceAvailability`, `AiNativeEvidenceCard`; optional `SessionSnapshot.evidence_source`, optional `ToolCallCompletedPayload.card`; all additive, operations unchanged (eleven) | `packages/contracts/openapi/ai-native-session.openapi.json` |
| Fixtures | `transcript_read_evidence.json` (pins `rrun_0a05…beef`, sections availability+summary, END_TURN) selected by `fixture:read_evidence`; the legacy `read_tool` / `timeout` / `reconnect` transcripts still call the tool with `{evidence_ref}` and now fail as `TOOL_ARGUMENTS_INVALID` (DX-67) | `bridge/fixtures/` |
| Frontend | Conversation entry kind `evidence` folded from Activity; `EvidenceCard` (label REAL / FIXTURE, verbatim values, typed absences, link to `/research/quantbt/runs/<id>/evidence`); `ChooseRunCard` pins `{ ref_kind: "RUN", ref }` through `context.update` reusing `useRunLibrary` (read-only import), mounted on screen 01 under ChooseDataCard; `EvidenceSourceNotice` when `evidence_source` is FIXTURE | DX-66, DX-S1B-A-1…9 |


## 13. S2 tool catalog (2026-10-23, ANX-02 wave 1: DX-69…DX-78)

Source: the S2 wave 1 change set over `bb6d3165` (`patches/s2w1-over-bb6d3165.patch`, sha256-16 `a54b6c232494c0e0`, 37 files); catalog rows in `gateway/policy.ts`, argument schemas in `gateway/read-tools-1.args.ts` and `read-tools-2.args.ts`, executors in `read-tools-1.ts`, `read-tools-2.ts` and the NA-05 branch of `tools.ts`, readers in `context/readers/*.ts`. Every tool is `READ_AUTHORIZED`, every argument schema is strict and named `ai_native.tool.<name>.args.v1`; the argument schemas are not published in the openapi (DX-S2-B2-15). Readers call the upstream services in-process with `{ workspaceId, actorUserId }` after `WorkspacesRepository.isMember` (DX-68 pattern); nothing is cached across actors. Paths below are relative to `apps/control-api/src/ai-native/`.

### 13.1 Tools

Common to every row: arguments failing the strict schema → `TOOL_ARGUMENTS_INVALID`; 404, 403 or a revoked membership → `READ_NOT_READABLE` with one neutral message; any other `Research*Error`, or no reader bound → `READ_UNAVAILABLE`; anything else → `TOOL_EXECUTION_FAILED`. Pin column: `RUN` = `run_id` must be a pinned RUN ref of the session, `ALPHA` = `alpha_id` must be a pinned ALPHA ref; a missing pin → outcome DENIED, `failure_code TOOL_REF_NOT_PINNED`, no reader call. Content is bounded JSON ≤ 8 192 characters written most important first; `truncated` and `complete` are honest.

| tool | pin | arguments | upstream method → receipt `operation_id` | lane | paging | typed absences carried | extra error codes |
|---|---|---|---|---|---|---|---|
| `research.read_evidence` (NA-05, extended) | RUN | `run_id`, `sections?` distinct of `core` \| `availability` \| `summary` \| `metrics` \| `claims` \| `oos_performance`; default stays the original three | `ResearchEvidenceService.hub` → `researchEvidenceHubGetV1` | historical only | none; card is the `EVIDENCE` card | `claims: "NOT_READ"` on the card = methodology claims (needs a PortalUser, BR-20); `OOS_PERFORMANCE_NOT_IN_RESPONSE`; C06 states verbatim incl. `PENDING_SOURCE_CALLBACK` | none |
| `research.read_alpha` | ALPHA | `alpha_id` `^[a-z][a-z0-9-]{2,63}$` | `ResearchAlphaImportService.list` / `listPage` → `researchAlphaRegistryListV1` · REAL reads as the session owner (DX-431) and hands `registry`, `registry_entries`, `draft_sources`, `draft_sources_cut` (DX-432); FIXTURE `research-alpha-import.registry.valid.json` | none | none | `NOT_AVAILABLE_IN_PROCESS`; source bytes `SOURCE_READ_NOT_PUBLISHED` / `NOT_PUBLISHED` (GAP-A2-09) | none |
| `research.read_capabilities` | none (workspace) | `{}` | `ResearchFoundationService.journey(scope, query)` → `researchJourneyGetV1`, ETag kept; `atlas` not read; FIXTURE `research-foundation.journey-v5.valid.json` | none | none; never `complete` | `NOT_AVAILABLE_IN_PROCESS` for the atlas | none |
| `research.read_run_spec` | RUN | `run_id` | `ResearchProgressService.requestedSpec(scope, runId)` → `researchRunRequestedSpecGetV1`; digest as `ref.revision`; live progress not read | none | none | progress `NOT_AVAILABLE_IN_PROCESS`; FIXTURE `FIXTURE_NOT_PUBLISHED` | none |
| `research.list_runs` | none (workspace) | `q?` 1–96, `status?` 1–7, `mode?` 1–8, `alpha?` 1–32, `ids?` 1–50, `cursor?` ≤ 2 048, `limit?` 1–50 default 10 | `ResearchRunLibraryService.list(scope, query)` with the upstream `ResearchRunLibraryQuerySchema` → `researchRunLibraryListV1` | none | upstream `cursor`; `complete` only when there is no next page; rows written one by one; `filter_catalog` inline ≤ 1 500 characters else `NOT_INLINED` + `truncated` | `RUN_LIBRARY_QUERY_INVALID` (query not read); FIXTURE `FIXTURE_NOT_PUBLISHED` | none |
| `research.read_evidence_bundle` | RUN | `run_id`, `lane?` default `HISTORICAL`, `series_kinds?` 1–6 (refused with `CURRENT_SOURCE`) | HISTORICAL `ResearchEvidenceService.bundle` → `researchEvidenceHubGetV1`; CURRENT_SOURCE `ResearchCurrentSourceService.evidence` → `researchCurrentSourceEvidenceGetV1`; FIXTURE reuses the NA-05 hub fixture | explicit, one per call | none; series reported as facts, values `NOT_INLINED_READ_SERIES_TOOL` | `NOT_APPLICABLE` (current-source); FIXTURE current-source `FIXTURE_NOT_PUBLISHED`; lane state on 409 | `READ_LANE_CONFLICT` |
| `research.read_split` | RUN | `run_id`, `lane` required | HISTORICAL `ResearchSplitService.detail` → `researchSplitDetailGetV1`; CURRENT_SOURCE `currentSource.split` → `researchCurrentSourceSplitGetV1`; FIXTURE `research-current-source.split.valid.json` with the run id rewritten | explicit | none | `NOT_APPLICABLE`, `NOT_RETAINED_TERMINAL`; historical FIXTURE `FIXTURE_NOT_PUBLISHED`; lane state on 409 | `READ_LANE_CONFLICT` |
| `research.read_search` | RUN | `run_id`, `lane`, `fold?` (historical: integer 1–256), `limit?` 1–200 default 25, `continuation?` (excludes `fold`) | HISTORICAL `ResearchSearchService.detail` → `researchSearchDetailGetV1`; CURRENT_SOURCE `currentSource.search` → `researchCurrentSourceSearchGetV1` | explicit | upstream page 200 trials + row offset in the continuation | `NOT_APPLICABLE`, `NATIVE_SEARCH_LEDGER_NOT_PUBLISHED`, `FIXTURE_SINGLE_PAGE`; historical FIXTURE `NOT_AVAILABLE_IN_FIXTURE` | `READ_LANE_CONFLICT`, `READ_CONTINUATION_INVALID` |
| `research.read_freeze` | RUN | `run_id`, `lane`, `view?` `FREEZE` \| `WHAT_IF_BASIS` (current-source only), `fold?` 1–256 (historical freeze only), `limit?`, `continuation?` | HISTORICAL `ResearchFreezeService.detail` → `researchFreezeDetailGetV1`; CURRENT_SOURCE `currentSource.freeze` and `currentSource.whatIfBasis` → `researchCurrentSourceFreezeGetV1`; never `verify` | explicit | sections paged; what-if trials paged | `FIXTURE_SINGLE_PAGE`; historical and what-if FIXTURE `NOT_AVAILABLE_IN_FIXTURE`; local `WhatIfBasisSchema` mirror (BR-22) | `READ_LANE_CONFLICT`, `READ_CONTINUATION_INVALID` |
| `research.read_replay` | RUN | `run_id`, `view` `HISTORICAL` \| `CURRENT_SOURCE` \| `TRANSITIONS` \| `CHILD_AUDIT` \| `WINDOW_OBSERVATIONS` \| `WINDOW_EXECUTION`; at most one of `cursor` / `before` / `at` / `at_ordinal` / `at_utc_ms`; `fold`, `window` `IS` \| `OOS` \| `HOLDOUT` \| `FULL_SAMPLE`, `record_kind` (WINDOW_EXECUTION), `limit?`, `continuation?` | `ResearchReplayService.detail` → `researchReplayDetailGetV1`; `currentSource.replay` → `researchCurrentSourceReplayGetV1`; `replayTransitions` → `researchCurrentSourceReplayTransitionsGetV1`; `replayChildAudit` → `researchCurrentSourceReplayChildAuditGetV1`; `ResearchWindowExecutionService.read` → `researchWindowObservationsGetV1` / `researchNativeExecutionRecordsGetV1` | HISTORICAL / CURRENT_SOURCE by view; window views carry no lane (DX-S2-B2-12) | upstream page 100 (historical), 200 (current-source, transitions, window views), 64 (child audit); upstream `next_cursor` followed verbatim | `FIXTURE_SINGLE_PAGE`; `WINDOW_EXECUTION` FIXTURE `NOT_AVAILABLE_IN_FIXTURE`; window `ANALYTICS` not exposed (DX-S2-B2-13) | `READ_LANE_CONFLICT`, `READ_CONTINUATION_INVALID` |
| `research.read_series` | RUN | `run_id`, `lane`, `kind` checked against the lane (historical `EQUITY_OOS`, `MONTHLY_RETURNS`, `ROLLING_RETURNS_20`, `RETURN_DISTRIBUTION`, `ROLLING_SHARPE_63`, `ROLLING_BETA_63`; current-source `EQUITY`, `RETURNS`, `POSITIONS`, `MONTHLY_RETURNS`, `ROLLING_RETURNS_20`, `RETURN_DISTRIBUTION`), `limit?` default 100, `continuation?` | `ResearchEvidenceService.series` → `researchEvidenceSeriesGetV1`; `currentSource.evidenceSeries` → `researchCurrentSourceEvidenceSeriesGetV1` | explicit | points by row; `ai_native_sampled` flag beside the unchanged body; never resampled | `NOT_APPLICABLE`, upstream availability states; FIXTURE `NOT_AVAILABLE_IN_FIXTURE` | `READ_LANE_CONFLICT`, `READ_CONTINUATION_INVALID` |
| `research.read_compare` | ALPHA, and both `run_ids` as RUN in mode `pair` | `alpha_id`, `mode` `attempts` \| `markets` \| `pair`, `run_ids[2]` (pair only, distinct), `continuation?` | `ResearchCompareService.detail(scope, alphaId, query)` → `researchCompareGetV1` | none | sections paged | a refused pair carried as its upstream refusal code; `FIXTURE_SINGLE_PAGE` | `READ_CONTINUATION_INVALID` |
| `research.read_lineage` | ALPHA | `alpha_id`, `limit?` 1–128, `continuation?` | `ResearchLineageService` → `researchAttemptLineageGetV1`, newest first, then the upstream `older_cursor`; no PortalUser passed | none | attempts by row | `FIXTURE_SINGLE_PAGE` | `READ_CONTINUATION_INVALID` |
| `research.read_report` | RUN | `run_id`, `continuation?` | `ResearchReportService.read(scope, runId)` → `researchReportDetailGetV1`; never materialize or export by the AI side. **Side effect (DX-77, BR-21):** the upstream read itself may claim and materialize a missing WFO report (LW-02 local repair) on the `FEATURE_RESEARCH_CURRENT_SOURCE` path and the native-profile absence path, exactly as the Portal GET does; it never invokes QuantBT | none | the 82 KB fixture pages out completely in ≤ 8 192-character pages | 409 `RESEARCH_REPORT_NOT_READY` → SUCCEEDED with a pending absence (DX-S2-B2-11); report-unavailable answer carried as its typed absence | `READ_CONTINUATION_INVALID` |
| `research.read_release_candidate` | RUN | `run_id`, `view?` `COMPOSE` \| `PACK`, `continuation?` | `ResearchReleaseCandidateService.detail` → `researchReleaseCandidateComposeGetV1`; `.pack` → `researchReleaseCandidatePackGetV1`; never `patchDraft` or `seal` | none | sections paged | PACK of an unsealed candidate `RELEASE_CANDIDATE_NOT_SEALED_LOCAL` (no pack read); PACK FIXTURE `NOT_AVAILABLE_IN_FIXTURE` | `READ_CONTINUATION_INVALID` |
| `research.search_lexical` | none (workspace) | `query` 2–200, `kinds?` of `RUN` \| `ALPHA` \| `ALPHA_VERSION` \| `MODE` \| `STRATEGY` \| `REASON_CODE` \| `PARAMETER`, `limit?` 1–50 | derived per-workspace index (§13.3); receipt `operation_id` = the source read, `researchRunLibraryListV1` (REAL) or `researchAttemptLineageGetV1` (FIXTURE) | none | none; ≤ 50 hits | `LEXICAL_INDEX_STALE`, `LEXICAL_INDEX_CAPPED`, `LEXICAL_HITS_CAPPED` | none |

Paging rules of the B2 tools (DX-S2-B2-1, DX-S2-B2-2): the continuation token carries the upstream maximum page position plus a row offset and is bound to tool + ref + view; a token minted for another call → `READ_CONTINUATION_INVALID`; upstream cursors travel verbatim; `complete=true` only on the last page; a budget cut sets `truncated`; an oversize scalar becomes `not_inlined` and the read is never complete; a token that cannot hold its cursors answers `CONTINUATION_NOT_ENCODABLE` (BR-26). FIXTURE reads are rebound to the pinned id and served as one page (DX-S2-B2-3).

Request summaries (DX-76) are the `request_summary` column of `gateway/policy.ts`; each result summary appends why the read is not complete (`content cut`, `more pages`, or the absence code).

Open on the catalog: the `request_summary` of `research.read_report` reads "nothing is exported" and does not yet name the DX-77 side effect; recorded here and in BR-21, catalog wording change OPEN for the lead.

### 13.2 Receipt contract (DX-70)

| Item | As implemented | Locator |
|---|---|---|
| Shape | `{ kind: "READ_RECEIPT", operation_id ^research[A-Za-z0-9]{2,120}$, group, source_kind REAL \| FIXTURE, ref { run_id?, alpha_id?, lane?, revision?, etag? } strict, read_at_utc_ms, complete, continuation string 1–2 048 \| null, truncated, row_count? 0–1 000 000, absence? { code, detail 1–500, lane_state? } }` | `session.contract.ts` `AiNativeReadReceiptSchema` |
| Honesty rule | `complete: true` is refused when `truncated` is true or `continuation` is non-null (zod `superRefine`; openapi `if/then`) | same; openapi `AiNativeReadReceipt` |
| Groups | 13 values: the twelve V11 §12.6 groups plus `lexical_discovery` | `AI_NATIVE_READ_GROUPS` |
| Lanes and lane states | `HISTORICAL` \| `CURRENT_SOURCE`; lane states `PENDING_SOURCE`, `PENDING_RETENTION`, `NOT_RETAINED_LEGACY`, `NOT_RETAINED_TERMINAL` carried verbatim | `AiNativeReadLaneSchema`, `AiNativeReadLaneStateSchema` |
| Card union | `ToolCallCompletedPayload.card` = `AiNativeToolCard` = `EVIDENCE` \| `READ_RECEIPT` (openapi `oneOf`, additive) | openapi, generated d.ts, `contracts-snapshot.json` |
| Persistence | the receipt is the card of `tool.call.completed` and of the TOOL_RESULT checkpoint; a FAILED call with a 409 lane refusal keeps its receipt as the card (DX-S2-B1-8); a reused result keeps an `EVIDENCE` card only on success and a `READ_RECEIPT` card always | `gateway/agent-gateway.ts`, `tools.ts` `ToolReadFailure` |
| Helpers | `makeReadReceipt`, `markReceiptTruncated`, `classifyResearchReadError`, `assertReaderMember`, `readContractFixture` (bare basename, no `..`; DX-78) | `context/readers/receipt.ts` |
| Registry | lazy `name → { pin, execute }`, `ToolPinScope` `WORKSPACE` \| `RUN(run_id)` \| `ALPHA(alpha_id)`, `assertToolPinned`, `writeBoundedSections`, `writeBoundedRows`, `REGISTRY_MAXIMUM_INLINE_CHARS` 8 192 | `gateway/tool-registry.ts` |
| Fixture flag | `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE` selects every research reader through `fixtureOrReal(token, RealClass, fixtureFactory)`; one session never mixes REAL and FIXTURE (DX-72, DX-75) | `ai-native.module.ts`, `config.ts` comment |

### 13.3 Lexical index semantics (DX-71, HF-V11-12, HF-V11-19)

| Item | As implemented | Locator |
|---|---|---|
| Tables | migration `1723680000146_ai-native-rag-v1.sql`: `ai_native.lexical_index_builds` (`build_id` `lxb_…`, `workspace_id` FK workspaces, `source_kind`, `source_revision` `lx1_<sha256>`, `watermark_utc_ms`, `built_at_utc_ms`, `entry_count` ≤ 5 000, `complete`, `built_by`; indexes by workspace and newest build) and `ai_native.lexical_index` (`build_id` FK, `workspace_id`, `entry_key`, `kind`, `text` ≤ 512, `source_operation`, `source_revision`, `ref_run_id`, `ref_alpha_id`, `watermark_utc_ms`, `built_at_utc_ms`; PK `(build_id, entry_key)`) | migration 146 |
| Guards | insert trigger refuses an entry whose workspace or revision differs from its build (SQLSTATE 23514); append-only triggers on both tables as migration 145; runtime role `SELECT, INSERT` only; no FK into `research.*` | migration 146 |
| REAL build | up to 100 Run Library pages × 50 rows, capped at 5 000 entries: runs, labels, alphas, alpha versions, modes, strategies, reason codes; plus parameter names and absence codes seen in this workspace's receipts, at most 500, held in process memory (DX-S2-B2-9) | `lexical-index.ts` |
| FIXTURE build | from the lineage and compare fixtures into the in-memory store only (DX-S2-B2-6) | `lexical-index.ts` |
| Invalidation | before each search the first Run Library page is read and fingerprinted; rebuild when the fingerprint moved or the build is older than 15 min, at most once per minute per workspace; meanwhile the old build is served with `LEXICAL_INDEX_STALE`, `complete=false` (DX-S2-B2-4, BR-23) | `LEXICAL_REBUILD_MIN_INTERVAL_MS`, `LEXICAL_MAXIMUM_BUILD_AGE_MS` |
| Search | case-insensitive token-prefix AND over `text`; DB pre-filter with bound parameters; ranking by kind; ≤ 50 hits each with `source_operation` and ref | `lexical-index.ts` |
| ACL | membership checked before the build and before the search; a non-member probes nothing; entries never cross workspaces (memory test and DB spec) | `ai-native-readers-2.spec.ts`, `ai-native-rag.db.spec.ts` |
| Caps | `LEXICAL_INDEX_CAPPED` when a build hit 5 000 entries or 100 pages; `LEXICAL_HITS_CAPPED` when more entries matched than returned | `lexical-index.ts` |
| Receipt | `operation_id` = source read, `ref.revision` = fingerprint, `ref.etag` = build id, `complete` only without any absence (DX-S2-B2-8) | `lexical-index.ts` |
| Retention | none; superseded builds stay until an owner-role job exists (BR-24) | migration 146 header |

### 13.4 `research.read_evidence` section extension (DX-S2-B1-7)

| Item | Before (S1b, §12) | After (S2 wave 1) |
|---|---|---|
| `sections` enum | `core`, `availability`, `summary` | adds `metrics`, `claims`, `oos_performance` |
| Default when `sections` is omitted | the three original sections | unchanged |
| Write order under the 8 192 budget | availability, summary, core | availability, metrics, oos_performance, claims, summary, core; a cut drops core first |
| `metrics` | not written | C06 wrapper cells from `metrics[]`: `{ metric_id, value_decimal \| null, unit, state, native_reason_code, evidence_ref }`, values verbatim, `PENDING_SOURCE_CALLBACK` and `LEGACY_METADATA_ONLY` kept (GAP-A2-14) |
| `oos_performance` | not written | C06 cells from `oos_performance.metrics[]`; `OOS_PERFORMANCE_NOT_IN_RESPONSE` when the hub omits it |
| `claims` | not written | the run claim of the hub response; the card's `claims: "NOT_READ"` still means methodology claims, which need a PortalUser (BR-20) |
| Card | `EVIDENCE` | unchanged (`EVIDENCE`, not `READ_RECEIPT`) |
| Catalog | `READ_EVIDENCE_SECTIONS` 3 values | 6 values; six B1 rows follow `read_evidence`, then the nine B2 rows after the "S2-B2 rows below this line" marker |

## 14. Profile and exposure operations (2026-10-23, ANX-02 wave 2: DX-80…DX-87, DX-S2-B3-1…15)

Authority: S2_W2_COMMON frozen contract; guide v1.1 §17.3–§17.6; spec 05 §5 `Save lesson`. Code: `apps/control-api/src/ai-native/profile/*.ts` (controller 189 lines, service 512, repository 402, exposure service 198, memory store 157 for tests only), migration `1723680000147_ai-native-profile-v1.sql` (171 lines), openapi `ai-native-session.openapi.json` (six operations added, seventeen in total). Nothing here ran on PostgreSQL or a live Nest boot at writing (server DB lane NOT_RUN).

### 14.1 Guards, in order, on every route

| Step | Refusal | Note |
|---|---|---|
| `FEATURE_AI_NATIVE` | 404 `AI_NATIVE_NOT_ENABLED` | same as the session routes |
| `SessionGuard` | 401 | Portal session |
| origin and CSRF, POST only | 403 `AI_NATIVE_CSRF_REJECTED` | header `x-portal-csrf`; copy of the session controller check (DX-S2-B3-1) |
| zod body / query | 400 `AI_NATIVE_PROFILE_INVALID` | DX-S2-B3-2 |
| membership inside the transaction | 404 `AI_NATIVE_NOT_READABLE`, one neutral message | missing, foreign and denied read the same (F-04) |
| store unavailable | 503 | |

Controller `AiNativeProfileController` with `@UseFilters(AiNativeProfileErrorFilter)` under `/api/v1/quantbt/ai-native` (`profile.controller.ts:100-101`); `app.module.ts` untouched, the controller joins `AI_NATIVE_CONTROLLERS`; six rows appended to the R2 capability inventory (`route_count` 264 → 270).

### 14.2 Operations

| Method and path | operationId | Request | Success | Errors besides §14.1 |
|---|---|---|---|---|
| `GET profiles/{alphaId}` | `aiNativeProfileGetV1` | query `cursor?`; header `If-None-Match` | 200 `AiNativeAlphaProfile` + `ETag`, or 304 | ALPHA ref access after membership (DX-S2-B3-14, BR-29) |
| `POST observations` | `aiNativeObservationCreateV1` | `AiNativeObservationCreateRequest` { alpha_id, run_id, session_id, assertion, value, method, scope, refs, idempotency_key? } | 201 `AiNativeObservation`, `review_status RECORDED`, author `USER` | 422 `PROFILE_REF_NOT_RESOLVABLE`, 422 `OBSERVATION_VALUE_UNSOURCED`, 409 `AI_NATIVE_IDEMPOTENCY_CONFLICT` |
| `POST assessments` | `aiNativeAssessmentCreateV1` | `AiNativeAssessmentCreateRequest` { alpha_id, hypothesis, rivals, observation_ids, evidence_status, reasoning_summary, scope, refs, idempotency_key? } | 201 `AiNativeAssessment` | 422 `ASSESSMENT_EVIDENCE_INSUFFICIENT`, 422 `PROFILE_REF_NOT_RESOLVABLE`, 409 idempotency |
| `POST decisions` | `aiNativeDecisionCreateV1` | `AiNativeDecisionCreateRequest` { alpha_id, decision, rationale, refs, assessment_ids, idempotency_key? } | 201 `AiNativeDecision`, always `PROPOSED` | 422 `PROFILE_REF_NOT_RESOLVABLE`, 409 idempotency |
| `POST decisions/{decisionId}/accept` | `aiNativeDecisionAcceptV1` | `AiNativeDecisionAcceptRequest` { expected_profile_revision: `prv_…` \| null, idempotency_key? } | 200 `AiNativeDecisionAcceptResult` { schema_version, decision, profile_revision } | 409 `PROFILE_REVISION_CONFLICT` with `current_profile_revision` + `merge_view.accepted_since[]` (`AiNativeProfileConflictError`); 409 `DECISION_NOT_PROPOSED`, checked first; 409 `AI_NATIVE_REVISION_CONFLICT` after one retry of a concurrent write |
| `GET sessions/{sessionId}/exposures` | `aiNativeExposureListV1` | query `cursor?`; header `If-None-Match` | 200 `AiNativeExposurePage` { schema_version, session_id, items ≤ 50, as_of_utc_ms, complete, continuation, etag }, or 304 | cursor of another session refused |

Idempotency (DX-S2-B3-3): the four POSTs take an optional key; a replay with the same body returns the stored receipt through `command_receipts`; the same key with another body is 409. Every write appends an `audit_log` row (`PROPOSE_CHANGE`, `ACCEPT_DECISION`).

### 14.3 Record contracts (zod `session.contract.ts`, openapi components)

| Contract | Fields | Write guard |
|---|---|---|
| `AiNativeProfileRef` | `operation_id`, `ref { run_id?, alpha_id?, lane?, revision?, etag? }`, `receipt_read_at_utc_ms` integer \| null | names a run or the record's own alpha; resolves when pinned in the cited session, which is the actor's own in the same workspace, else `AI_NATIVE_REF_ACCESS`; foreign or missing session → 422 (DX-S2-B3-5) |
| `AiNativeObservation` | `kind OBSERVATION`, `record_id obs_…`, workspace, alpha, run \| null, session \| null, `assertion` 1–2 000, `value` C06 union \| null, `method` \| null, `scope { lane, window, fold }`, `refs` 1–16, `author`, `review_status`, `created_at_utc_ms` | a PRESENT value needs a ref with non-null `receipt_read_at_utc_ms`, else 422 `OBSERVATION_VALUE_UNSOURCED` (DX-S2-B3-4, BR-32); `value_decimal` stored as the string sent |
| `AiNativeAssessment` | `kind ASSESSMENT`, `asm_…`, hypothesis, rivals 0–8, `observation_ids` 1–32, `evidence_status PENDING \| INCONCLUSIVE \| SUPPORTED_IN_SCOPE \| CONTRADICTED_IN_SCOPE`, `review_status`, `reasoning_summary`, scope, refs, author | SUPPORTED or CONTRADICTED need an observation of the same workspace and alpha with a PRESENT value, else 422 `ASSESSMENT_EVIDENCE_INSUFFICIENT` |
| `AiNativeDecision` | `kind DECISION`, `dcn_…`, `decision CONTINUE \| PAUSE \| DEPRIORITIZE \| REVISE \| ACCEPT_FOR_NEXT_TEST`, rationale, refs, `assessment_ids` 0–16, `state PROPOSED \| ACCEPTED \| SUPERSEDED`, `proposed_by`, `accepted_by`, `accepted_at_utc_ms`, `profile_revision` | created `PROPOSED`; acceptance never changes any evidence or claim state |
| `AiNativeAlphaProfile` | `schema_version ai_native.alpha_profile.v1`, workspace, alpha, `profile_revision`, observations, assessments, decisions, exposures, `as_of_utc_ms`, `complete`, `continuation`, `etag` | newest first, ≤ 50 per list, one alpha-bound cursor with a boundary per list; `complete` only on a first page with no cut (DX-S2-B3-13); exposures only from the actor's own sessions matched by `ref.alpha_id` or by run ids the alpha's records cite (DX-S2-B3-12) |
| `AiNativeExposure` | `exp_…`, workspace, session, task, turn, tool_call, `channel TOOL \| PROMPT \| CARD \| SUMMARY`, `operation_id`, `group`, `source_kind`, `ref`, `complete`, `truncated`, `lane_state`, `delivered_at_utc_ms`, `policy` | written by the server only (DX-81) |

Ids from `ids.ts`: prefixes `obs`, `asm`, `dcn`, `prv`, `exp`. Author comes from the Portal session (`USER`); `AGENT` and `PROPOSED` stay for a later agent write path (DX-S2-B3-6, BR-33).

### 14.4 Memory lifecycle (DX-80, DX-S2-B3-7…9)

| Step | Rows written |
|---|---|
| create decision | one `profile_records` row (kind DECISION) + `decision_states (decision_id, PROPOSED, NULL, actor)` |
| accept against the current revision | `profile_revisions (prv_, revision_seq n+1, decision_id)` + `decision_states (…, ACCEPTED, prv_)`; the previously accepted decision of the alpha gets `decision_states (…, SUPERSEDED, superseding prv_)` |
| accept against a stale revision | nothing; 409 with `accepted_since` = decisions from revisions after the expected one, all when null or unknown, newest first, ≤ 50 |
| two concurrent accepts | `UNIQUE (workspace_id, alpha_id, revision_seq)` lets one win; the loser retries once, then 409 `AI_NATIVE_REVISION_CONFLICT` (no `SELECT … FOR UPDATE` for the runtime role) |
| projection | latest state row per decision; the decision keeps the revision it was accepted under |

### 14.5 Exposure policy and the gateway hook (DX-81, DX-S2-B3-11)

| Item | As implemented | Locator |
|---|---|---|
| When | `AgentGateway.commit()` inside `store.withSystem`, right after `tx.appendEvents` and before return; one READ COMMITTED transaction holding the session row `FOR UPDATE` with the same `now`; SSE fanout after commit | `gateway/agent-gateway.ts:795-797` |
| Which events | every persisted `tool.call.completed` (refused, executed or reused) whose card parses; one TOOL row per such event; a reused result in a retry writes another row | `exposure.service.ts:97` `exposureRowsFor` |
| `READ_RECEIPT` card | operation, group, source kind, ref, complete, truncated, lane state copied verbatim | `exposure.service.ts:54` |
| `EVIDENCE` card (NA-05) | operation `researchEvidenceHubGetV1`, group `evidence_claims`; complete only when the card says COMPLETE and AVAILABLE | same |
| Policy | `EXPOSED` only for a complete, untruncated read with no absence; otherwise `EXPOSURE_REQUIRES_REVIEW`, lane state kept | `exposure.service.ts:49-50`; DB `CHECK` at migration 147 line 90 |
| Atomicity | a failed exposure insert rolls the event back | DB spec `rolls the event back when its exposure row cannot be written (one transaction)` (NOT_RUN) |
| Not written | PROMPT, CARD, SUMMARY channels, context blocks, summary closure, outputs without a card | BR-30, BR-31 |

### 14.6 Migration `1723680000147_ai-native-profile-v1.sql`

| Table | Columns and keys | Guards |
|---|---|---|
| `ai_native.profile_records` | `record_id` PK whose prefix matches `kind`; `workspace_id` FK workspaces; `alpha_id`; `kind OBSERVATION \| ASSESSMENT \| DECISION`; `run_id`; `session_id` FK sessions; `body` jsonb ≤ 262 144 bytes whose `record_id`, `kind`, workspace and alpha equal the columns; `author_user_id`; `author_source USER \| AGENT`; `created_at_utc_ms` bigint; list index newest first per (workspace, alpha, kind) | append-only trigger |
| `ai_native.profile_revisions` | `profile_revision prv_` PK; workspace; alpha; `decision_id` UNIQUE FK records; `revision_seq` ≥ 1; `created_at_utc_ms`; UNIQUE `(workspace_id, alpha_id, revision_seq)` | append-only; target guard: names a DECISION of the same workspace and alpha (SQLSTATE 23514) |
| `ai_native.decision_states` | `decision_id` FK records; `state PROPOSED \| ACCEPTED \| SUPERSEDED`; `profile_revision` FK revisions, NULL exactly for PROPOSED; `actor`; `at_utc_ms`; PK `(decision_id, state)` | append-only; target guard: names a decision record |
| `ai_native.exposure_events` | frozen columns; `"group"`, `channel`, `source_kind`, `policy`, `lane_state` enums; `ref` jsonb ≤ 2 048 bytes; CHECK `EXPOSED` only when complete, not truncated, no lane state; indexes by session and by workspace | append-only; target guard: matches its session's workspace |

All triggers reuse `ai_native.prevent_append_only_mutation()` from migration 145; one new guard function `ai_native.profile_decision_target_guard()`; runtime role `portal_research_runtime` `SELECT, INSERT` only; no FK into `research.*`; the down migration keeps the tables. Open on the file: its header still says "Additive to migrations 100 and 101" (line 5) and "like migration 100" (line 18), and migration 146 line 10 says "100)"; comment-only residue of the DX-87 rename, F5-33.

## 15. Screen 05 reads (2026-10-23, ANX-02 wave 2: DX-82, DX-S2-A1-1…9)

Screen 05 reads its own session (snapshot, activity, receipts) through the ANX-01 client, the profile and exposures through §14, and three Research reads in the browser under the user's own Portal session. It never computes a metric; values print as published (DX-85).

| Read | Upstream operation | Client function, read-only import | Query key | 304 | 409 |
|---|---|---|---|---|---|
| Evidence Hub | `researchEvidenceHubGetV1` `GET /api/v1/quantbt/runs/{runId}/evidence` | `research/evidenceClient.ts` `evidenceApi.hub` | `["ai-native", actor, workspace, "research", "hub", runId]` | revalidated with the held ETag; `NOT_MODIFIED` keeps the held copy; a 304 with no copy re-reads once without a validator | refusal through `toResearchRefusal` |
| Current-source evidence | `researchCurrentSourceEvidenceGetV1` `GET /api/v1/quantbt/runs/{runId}/current-source/evidence` | `evidenceApi.currentSource` | `[…, "research", "current-source", runId]`, enabled only when the lane is CURRENT_SOURCE | a 304 without a validator is an error | `ResearchLaneConflictError` returned as data `{ kind: "conflict", code, laneState }`, applied to this lane only |
| Requested spec (window chip) | `researchRunRequestedSpecGetV1` `GET /api/v1/research/runs/{runId}/requested-spec` | `research/progressClient.ts` `progressApi.requestedSpec` → `retainedLane.ts` `walkForwardOf` | `[…, "research", "requested-spec", runId]` | none | refusal |
| Alpha profile | `aiNativeProfileGetV1` | `api/aiNativeClient.ts` `profile` | `aiNativeKeys.profile(actor, workspace, alphaId)` | ETag | `stale` for profile conflicts (DX-S2-A1-8) |
| Session exposures | `aiNativeExposureListV1` | `aiNativeClient.exposures` | `aiNativeKeys.exposures(actor, workspace, sessionId)` | ETag | none |
| Save lesson | `aiNativeObservationCreateV1` | `aiNativeClient.createObservation` with `idempotency_key` | mutation | n/a | 409 idempotency → refusal copy |

All three Research queries use `retry: false` and `refetchOnWindowFocus: false` (`state/useRunEvidence.ts:66-131`). `useEvidence` and `useRunIdentity` are not reused because they keep a component-state copy and a module map keyed without the actor (DX-S2-A1-9).

Readiness per run and lane: `UNBOUND`, `NOT_READ`, `PENDING`, `ABSENT`, `PARTIAL`, `AVAILABLE`, `UNAVAILABLE_IN_LANE`. Receipts set it; a browser read may upgrade it, never downgrade it; a 409 applies to its own lane only; a historical and a current-source read are never merged (DX-S2-A1-3, 05-A12).

C06 cells (`state/researchEvidence.ts`): historical lane `sharpe`, `max_drawdown_fraction`, `TRADE_COUNT` plus regimes, decay, WFO equity, claim family, certification; `notional unit` and `fill timing` print `not measured · inferred`. A PRESENT cell carries the published value string, unit and `evidence_ref` `<run>@<revision>#<lane>/<registry>/<metric>`, the same grammar as the wave 1 reader (`researchEvidence.ts:49`, `context/readers/evidence.ts:87`; BR-35); an absence keeps the read's state and native reason. Current-source lane: only `max_drawdown_fraction` has a value, unit `FRACTION` taken from the field name (`researchEvidence.ts:197`, F5-19).

### 15.1 Amendments after PV6 and the BR-35 case (amended 2026-10-23, PV6)

- `evidence_ref` on a PRESENT value is checked only as `z.string().min(1).max(200)` (`session.contract.ts:1090`); the server accepts `#HISTORICAL`, `#CURRENT_SOURCE` and `@UNREVISIONED#HISTORICAL/oos_performance/…` alike (`test/ai-native-profile.spec.ts:829`, 3 tests). No grammar check yet: F5-36. Refs may omit `lane`, which is optional; the `available` FE fixture receipt now carries `lane: "HISTORICAL"`.
- Lane change on the wire, as PV6 recorded it: one `context.update` PATCH `{"expected_revision":1,"pin":[{"ref_kind":"UI_SELECTION","ref":"lane:CURRENT_SOURCE"}]}`; `Read historical lane` sends the matching `unpin`. After it resolves, a `role=status` line under `[data-results-head]` reads `lane: <lane> · <readiness>`, for example `lane: current-source · UNAVAILABLE_IN_LANE · 409`; it is empty after a reload.
- Stop agent sends a body `{"control":"STOP","idempotency_key":…}`, which the PV6 stub applied.
- The 05 dock is exactly `QuantBT Results / Source / Plots / Console`; the shell takes an optional `dockLead` prop so 05 shows no `Alpha Editor — Python` label in front.
- Details drawer binding rows come from the session's own facts, verbatim or as a typed absence: source = the pinned ALPHA_VERSION / DRAFT / ALPHA, data = Hub `core.data`, clock = the requested-spec window, exposure = count + policy summary; an `audit` section lists from Activity the tools called with their receipt `operation_id`, approvals, transitions, model turns with usage. `ActivityRow.type` is added in `state/axes.ts` for it.
- Fixture ids in the FE tests follow the contract grammar (DX-88); PV6 API stub bodies were validated against the zod contract, 102 / 102, while Research bodies were served from the FE fixtures without a zod check.

## 16. Analysis and market context (2026-10-23, ANX-03 S3 wave 1: DX-91…DX-103, DX-S3-B1-1…18, DX-S3-C1-1…11)

Authority: S3_COMMON frozen contract; guide v1.1 §15.1–§15.4, §19.2–§19.4, §11.2, §11.4, §11.6, §10.1–§10.2. Code: `apps/control-api/src/ai-native/analysis/*.ts` (17 files, 4 320 lines), migration `1723680000148_ai-native-analysis-v1.sql` (292 lines), worker `apps/portal/backend/src/portal_api/ai_native/` (`worker.py` + package `ai_native_analysis`), contracts `packages/contracts/ai-native/analysis/`. Locators below are relative to `apps/control-api/src/ai-native/` unless a full path is given. Ran: Mac lane and server DB lane, worker unittest on four Pythons (`phase-reports/ANX-03.md`); not run: a deployment transport, a container, a browser.

### 16.1 Guards, in order, on every public route

| Step | Refusal | Note |
|---|---|---|
| `FEATURE_AI_NATIVE` | 404 `AI_NATIVE_NOT_ENABLED` | as every AI Native route |
| `FEATURE_AI_NATIVE_ANALYSIS` | 404 `AI_NATIVE_ANALYSIS_NOT_ENABLED`, neutral message | `analysis/analysis.controller.ts:82`; independent of the other flags |
| `SessionGuard` | 401 | Portal session |
| origin and CSRF, POST only | 403 `AI_NATIVE_CSRF_REJECTED` | `analysis/analysis.controller.ts:230`, `:237` |
| zod body / query / path | 400 `AI_NATIVE_ANALYSIS_INVALID` | `:223` |
| workspace membership | 404 `ANALYSIS_NOT_READABLE`, one neutral message for missing, foreign and denied | `analysis/analysis.store.ts:221`, `:269` |
| capacity or source unavailable | 503 `ANALYSIS_RESOURCE_UNAVAILABLE` + `Retry-After` | details `queue_position`, `retry_after_ms` |

GETs answer `ETag`, `cache-control: private, no-cache` and 304 on `If-None-Match`; writes answer `no-store`. Errors use the standard envelope plus `AiNativeAnalysisError.details` { `queue_position`, `retry_after_ms`, `available_range`, `interaction_id`, `next_action_id`, `estimate` }. Controller `AiNativeAnalysisController` under `/api/v1/quantbt/ai-native` (`analysis/analysis.controller.ts:123`) joins `AI_NATIVE_CONTROLLERS`; `app.module.ts` untouched; ten rows appended to the R2 capability inventory, `route_count` 270 → 280, nine with `unused_capability: true` until screen 02 lands (DX-S3-B1-16).

### 16.2 Operations

| Method and path | operationId | Request | Success | Errors besides §16.1 |
|---|---|---|---|---|
| `POST market-context/resolve` | `aiNativeMarketContextResolveV1` | `AiNativeMarketResolveRequest` { source_kind, venue?, dataset_id?, symbol, timeframe, range, idempotency_key? } | 201 `AiNativeMarketBinding`, replay 200 | 422 `MARKET_BINDING_NOT_RESOLVABLE`, 409 `MARKET_RANGE_UNAVAILABLE` with `available_range`, 409 idempotency |
| `GET market-context/{bindingRef}` | `aiNativeMarketContextGetV1` | `If-None-Match` | 200 binding / 304 | |
| `GET market-context/{bindingRef}/bars` | `aiNativeMarketContextBarsV1` | `cursor?`, `limit?` ≤ 2 048, default 512 | 200 `AiNativeBarsPage` | 400 cursor of another binding; 409 `MARKET_RANGE_UNAVAILABLE` |
| `POST market-context/{bindingRef}/episodes` | `aiNativeMarketContextEpisodesV1` | `AiNativeEpisodeRequest` { predicate, scan { binding_ref, cursor_from?, max_bars? ≤ 8 192 }, overlap_policy, horizon_bars?, labels_allowed } | 200 `AiNativeEpisodeSet`, synchronous | 422 `ANALYSIS_INPUT_BARS_INVALID`; 400 window outside 2…512 |
| `POST analyses` | `aiNativeAnalysisCreateV1` | `AiNativeAnalysisCreateRequest` (spec: question, kind, definition_version, inputs, parameters, budget, seed?, cutoff, session) | 202 `AiNativeAnalysis` + `Location`, replay 200 | 422 `ANALYSIS_FORMULA_INVALID`, 422 `MARKET_BINDING_NOT_RESOLVABLE`, 409 `ANALYSIS_ALLOWANCE_EXHAUSTED` with `interaction_id` / `next_action_id`, 503 no transport (DX-S3-B1-6) |
| `GET analyses` | `aiNativeAnalysisListV1` | `session_id`, `cursor?` | 200 `AiNativeAnalysisListPage` / 304 | |
| `GET analyses/{analysisId}` | `aiNativeAnalysisGetV1` | `If-None-Match` | 200 `AiNativeAnalysis` (spec, attempts, manifests, tails, usage vs estimate, coverage, rows cursor) / 304 | |
| `POST analyses/{analysisId}/attempts` | `aiNativeAnalysisRerunV1` | `AiNativeAnalysisRerunRequest` { idempotency_key? } | 202 new attempt, old artifacts kept; replay 200 | 409 `ANALYSIS_RESULT_CONFLICT` while an attempt is QUEUED or RUNNING; allowance as create |
| `GET analyses/{analysisId}/rows` | `aiNativeAnalysisRowsV1` | `artifact_id`, `cursor?` | 200 `AiNativeArtifactRowsPage`, ≤ 2 000 rows / 256 KiB | 503 when staged rows are not readable now |
| `POST /internal/ai-native/analysis/{analysisId}/attempts/{attemptId}` | none (`INTENTIONALLY_UNEXPOSED`, consumer WORKER) | `AiNativeAnalysisResultIngest`, body ≤ 1 000 000 bytes, header `x-portal-principal` | 200 | 404 flag off; 503 `ANALYSIS_INGRESS_UNAVAILABLE` without `INTERNAL_PRINCIPAL_SECRET`; 403 `ANALYSIS_INGRESS_FORBIDDEN`; 400 `ANALYSIS_RESULT_INVALID`; 409 stale fencing token or `ANALYSIS_RESULT_CONFLICT` on a second terminal result |

### 16.3 Contracts (zod `session.contract.ts`, `analysis/analysis.contract.ts`; openapi components)

| Contract | Content |
|---|---|
| ids | `mkt_`, `an_`, `ana_`, `art_`, `rsv_` + 20 base32 (`session.contract.ts:503-507`) |
| `AiNativeMarketBinding` | binding ref, source kind, venue or dataset, symbol, timeframe, `AiNativeUtcRange` `[start_inclusive_utc_ms, end_exclusive_utc_ms)`, clock UTC, availability and gaps, resolver operation ids, workspace and actor, `resolved_at_utc_ms` |
| `AiNativeBarsPage` | `schema_version ai_native.bars_page.v1`, binding ref, bars `{ t_open_utc_ms, open, high, low, close, volume, source_kind }` with decimal strings verbatim, coverage, `next_cursor`, sampling, gaps, `as_of_utc_ms`, etag |
| `AiNativeEpisodeRequest` / `AiNativeEpisodeSet` | predicate `{ feature, op, value, params? }` (params only `window`, DX-S3-B1-13); counts `{ candidate, matched, eligible, labeled, censored, overlap_dropped }`, scanned range, excluded gaps, events ≤ 2 048 with optional forward `{ horizon_bars, price_definition, return, label_available }`, coverage, `next_cursor` |
| `AiNativeAnalysisSpec`, `AiNativeAnalysis`, `AiNativeAnalysisAttempt`, `AiNativeArtifactManifest` | immutable spec; attempts with a transition log; manifests kind `TABLE \| SERIES \| PLOT_SPEC \| TEXT \| CODE`, state `STAGED \| READY \| NOT_PERSISTED` with reason; usage `{ elapsed_ms, cpu_ms, rss_peak_bytes, io_read_bytes, io_write_bytes }` vs estimate `{ cpu_ms, wall_ms, memory_bytes, output_bytes, bars }`; reproducibility block |
| card `ANALYSIS_RECEIPT` | `analysis_id`, `attempt_id`, `analysis_kind`, `status`, `terminal_reason`, `source_kind`, `binding_ref`, `coverage`, `truncated`, `queue_position` (only and always for QUEUED), artifacts ≤ 16 `{ artifact_id, kind, state, rows_count }`, `estimate`, `usage`, `read_at_utc_ms`; a truncated result is never COMPLETE (`session.contract.ts:542-573`) |
| interaction `approval` | kind `approval` with effect `GRANT_ONE_ANALYSIS` and an `approval` block, both or neither (`:769-782`) |
| snapshot axis `compute` | optional `{ profile analysis_v1, active, queued, budget { analyses_remaining, cpu_ms_remaining } }` (`:355-363`, `:377`) |
| ref kind `MARKET`; ref fields `binding_ref`, `analysis_id`; read groups `market_context`, `analysis_results`; effect class `ANALYZE_BOUNDED`; operation-id pattern `^(research\|aiNative)…` | additive |
| `AI_NATIVE_ANALYSIS_LIMITS` | CPU 30 000 ms, wall 60 000 ms, memory 536 870 912, output 16 777 216, bars page 512 / 2 048, scan 8 192, events 2 048, inline rows 2 000, inline bytes 262 144, tails 8 192 (`:1573-1585`) |

### 16.4 Tools

Common: arguments failing the strict schema → `TOOL_ARGUMENTS_INVALID`; analysis flag off → `AI_NATIVE_ANALYSIS_NOT_ENABLED` (the catalog still lists them, BR-41); tool idempotency key = sha256(tool, attempt, tool_call_id) (DX-S3-B1-9); the live attempt identity comes from the gateway, never from arguments (`gateway/tools.ts:69`).

| tool | effect | pin | arguments (strict v1, `analysis/analysis.tools.args.ts`) | card | note |
|---|---|---|---|---|---|
| `market.resolve_context` | READ_AUTHORIZED | none | `source_kind`, `venue?`, `dataset_id?`, `symbol`, `timeframe`, `range`, `selection_label?` ≤ 120 | `READ_RECEIPT`, group `market_context`, operation `aiNativeMarketContextResolveV1` | DATASET → 422 `MARKET_BINDING_NOT_RESOLVABLE` in process (BR-39) |
| `market.read_bars` | READ_AUTHORIZED | `MARKET` | `binding_ref`, `cursor?`, `limit?` 1–2 048, default 128 | `READ_RECEIPT`, continuation `t:<t_open_utc_ms>` | content ≤ 8 192 characters |
| `market.find_episodes` | ANALYZE_BOUNDED | `MARKET` | `binding_ref`, `predicate`, `cursor_from?`, `max_bars?` 1–8 192, `overlap_policy?`, `horizon_bars?` 1–512, `labels_allowed?` | `ANALYSIS_RECEIPT` | synchronous; persisted as an analysis with runner `IN_PROCESS_TS` (DX-S3-B1-4); counts against the allowance |
| `analysis.execute` | ANALYZE_BOUNDED | `MARKET` for candle kinds, none for `FORMULA` | `spec` = `AiNativeAnalysisSpec` | `ANALYSIS_RECEIPT` | waits ≤ min(wall + 15 s, 75 s), then reports the current state (`analysis/analysis.tools.ts:67-68`, `:254`); allowance spent → approval opened, tool fails `ANALYSIS_ALLOWANCE_EXHAUSTED`, task `WAITING_INPUT` |

The MARKET pin is checked in the executors because registry pin scopes are WORKSPACE; the model cannot pin (DX-S3-B1-8). Exposure: an `ANALYSIS_RECEIPT` is ledgered as operation `aiNativeAnalysisGetV1`, group `analysis_results`, `EXPOSED` only for SUCCEEDED + COMPLETE untruncated (`profile/exposure.service.ts`).

### 16.5 Error codes (additive, `session.contract.ts:207-221`)

| Code | Status | Raised by |
|---|---|---|
| `AI_NATIVE_ANALYSIS_NOT_ENABLED` | 404 | flag guard, ingress, tools |
| `AI_NATIVE_ANALYSIS_INVALID` | 400 | zod, cursor of another binding, window outside 2…512 |
| `MARKET_BINDING_NOT_RESOLVABLE` | 422 | unknown symbol or dataset, DATASET in process, no binding for a candle kind |
| `MARKET_RANGE_UNAVAILABLE` | 409 | range outside availability, `details.available_range` |
| `ANALYSIS_KIND_UNSUPPORTED` | 422 declared | declared but never thrown in code; an unknown kind fails zod as 400 `AI_NATIVE_ANALYSIS_INVALID` [SUY RA], F6-12 |
| `ANALYSIS_FORMULA_INVALID` | 422 | static formula check, name collisions (`analysis/analysis.service.ts:656-659`) |
| `ANALYSIS_RESOURCE_UNAVAILABLE` | 503 | no transport, venue retryable failure, staged rows unreadable; `Retry-After` |
| `ANALYSIS_ALLOWANCE_EXHAUSTED` | 409 | allowance spent; `interaction_id` or null + `next_action_id` |
| `ANALYSIS_NOT_READABLE` | 404 | neutral, missing / foreign / denied |
| `ANALYSIS_RESULT_INVALID` | 400 | ingress body or id mismatch |
| `ANALYSIS_RESULT_CONFLICT` | 409 | second terminal result; rerun while active |
| `ANALYSIS_INGRESS_FORBIDDEN` | 403 | foreign principal |
| `ANALYSIS_INGRESS_UNAVAILABLE` | 503 | no `INTERNAL_PRINCIPAL_SECRET` |
| `ANALYSIS_INPUT_BARS_INVALID` | 422 | inconsistent OHLC in a synchronous scan (`analysis/analysis.service.ts:354`) |

Attempt failure codes (in `failure.code` / `terminal_reason`, not envelope codes): `INPUT_BARS_UNAVAILABLE`, `INPUT_BARS_INVALID`, `INPUT_DIGEST_MISMATCH`, `WORKER_RESULT_INVALID`, `WORKER_RESULT_MISSING`, `WORKER_LEASE_EXPIRED`, `RUNNER_SPAWN_FAILED`, `WALL_TIME_LIMIT`, `CPU_TIME_LIMIT`, `WORKER_INTERNAL_ERROR`, `FORMULA_*`, `FORMULA_EVALUATION_FAILED`. The FE refusal map places the 14 envelope codes on existing kinds (`apps/portal/frontend/src/features/ai-native/api/aiNativeRefusal.ts`).

### 16.6 Migration `1723680000148_ai-native-analysis-v1.sql`

| Table | Columns and keys | Guards |
|---|---|---|
| `ai_native.market_bindings` (`:28`) | binding id PK, workspace, source kind, symbol, timeframe, range, availability, `*_utc_ms` bigint | append-only |
| `ai_native.analyses` (`:43`) | immutable spec; `binding_ref` required unless `FORMULA`; `kind` / `definition_version` equal to the spec; `allowance_grant_ref` UNIQUE → interactions | append-only; target guard |
| `ai_native.analysis_attempts` (`:73`) | append-only state log; PK `(attempt_id, seq)`; UNIQUE `(attempt_id, status)`; `seq = 1` iff QUEUED; one terminal row; ordinal guard | append-only; target guard |
| `ai_native.artifact_manifests` (`:96`) | `NOT_PERSISTED` iff reason; relative `storage_ref` without `..`; `inline_rows` jsonb array ≤ 262 144 bytes (`:112`); truncated ⇒ coverage PARTIAL | append-only; target guard |
| `ai_native.resource_reservations` (`:126`) | profile `analysis_v1`, memory, CPU, wall, state, lease | `reservation_release_guard` ACTIVE → RELEASED once (`:258`); no delete (`:261`) |
| `ai_native.job_outbox` (`:145`) | ids only; claim, owner, ack | no delete (`:264`) |

Also widened: `interactions_kind_check` (+APPROVAL), `exposure_events_operation_id_check`, `exposure_events_group_check` (`:160-169`). Grants (`:273-276`): runtime role `portal_research_runtime` SELECT + INSERT on all six; UPDATE only on (`state`, `released_at_utc_ms`, `release_reason`) of reservations and (`claimed_at_utc_ms`, `claim_owner`, `acked_at_utc_ms`) of the outbox; never DELETE. No FK into `research.*`; the down migration keeps the tables. DB spec `apps/control-api/test/ai-native-analysis.db.spec.ts` 3 tests PASS on the server cell.

### 16.7 Config keys (`apps/control-api/src/config.ts:219-236`)

| Key | Default | Effect |
|---|---|---|
| `FEATURE_AI_NATIVE_ANALYSIS` | `false` | routes, ingress and tools; off → 404 / tool failure |
| `FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER` | `false` | binds `LocalSubprocessRunner`; else `UnavailableAnalysisTransport` |
| `AI_NATIVE_ANALYSIS_WORKER_DIR` | `apps/portal/backend/src/portal_api/ai_native` | runner cwd and `worker.py` location (DX-101) |
| `AI_NATIVE_ANALYSIS_PYTHON` | `python3` | interpreter, regex `^[A-Za-z0-9_./-]{1,256}$` |
| `AI_NATIVE_ARTIFACT_ROOT` | `""` | staging and staged artifacts; empty → staged `NOT_PERSISTED` `ARTIFACT_ROOT_NOT_CONFIGURED` |
| `AI_NATIVE_ANALYSIS_ALLOWANCE_ANALYSES` | `5` | per session, 0…100 |
| `AI_NATIVE_ANALYSIS_ALLOWANCE_CPU_MS` | `300000` | per session, 0…3 600 000 |
| `AI_NATIVE_ANALYSIS_MAX_ACTIVE` | `1` | ACTIVE reservations per cell, 1…8 |

`INTERNAL_PRINCIPAL_SECRET` (existing) signs the worker principal; `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE` (existing) governs FIXTURE bindings.

### 16.8 Worker job / result and runner

| Item | Value |
|---|---|
| job schema | `packages/contracts/ai-native/analysis/job.schema.json` (`ai_native.analysis_job.v1`), zod `AiNativeAnalysisJobSchema` (`analysis/analysis.contract.ts:100`); bars inline `AiNativeAnalysisJobBars` (`:55`), budget (`:76`), code record (`:88`) |
| result schema | `packages/contracts/ai-native/analysis/result.schema.json` (`ai_native.analysis_result.v1`), zod `AiNativeAnalysisResultIngestSchema` (`:176`); artifacts out (`:136`); `enforcement` record (`:200`) |
| samples | `samples/job.{candle_features,episodes,event_study,formula}.json`; `samples/result.{episodes.succeeded,failed.formula,partial.truncated,running,timed_out}.json` |
| worker copies | `apps/portal/backend/src/portal_api/ai_native/ai_native_analysis/contract/` byte copies with a drift test; lookup `$AI_NATIVE_ANALYSIS_CONTRACT_DIR` → repo → bundled (DX-S3-C1-1) |
| runner command | `<AI_NATIVE_ANALYSIS_PYTHON> -I <repo>/<AI_NATIVE_ANALYSIS_WORKER_DIR>/worker.py --job <staging>/<analysis_id>/<attempt_id>/job.json --out <staging>/<analysis_id>/<attempt_id>/result.json --artifact-dir <staging>/<analysis_id>/<attempt_id>/artifacts` (`analysis/local-runner.ts:57`) |
| staging | `<AI_NATIVE_ARTIFACT_ROOT>/staging` or `<os tmp>/ai-native-analysis/staging` |
| environment | `PATH`, `LANG` / `LC_ALL=C.UTF-8`, `PYTHONDONTWRITEBYTECODE=1`, `PYTHONHASHSEED=0` only; cwd the worker dir; detached process group (`:100-102`) |
| kill | SIGTERM at wall + 10 s, SIGKILL 2 s later (`:48`, `:113-115`); the worker may overrun wall by ≤ 5 s (DX-S3-C1-9) |
| runner failures | `WORKER_RESULT_INVALID`, `TIMED_OUT` `WALL_TIME_LIMIT`, `WORKER_RESULT_MISSING` for any exit code, `RUNNER_SPAWN_FAILED`; stderr tail ≤ 8 KiB |
| worker exit codes | 0 result written, 2 CLI error, 3 result not writable, 4 job unaddressable |

### 16.9 Dispatch, governor, allowance, artifacts

| Step | As built | Locator |
|---|---|---|
| create | attempt QUEUED + `job_outbox` row in one transaction | `analysis/analysis.service.ts` |
| flush | single-flight; lease sweep; claim one row `FOR UPDATE SKIP LOCKED`, lease 120 s | `analysis/outbox.service.ts:39`, `analysis/analysis.repository.ts:407` |
| reserve | advisory lock `1723680000148`; ≤ `MAX_ACTIVE` ACTIVE; no slot → claim given back, attempt stays QUEUED with `queue_position` | `analysis/analysis.repository.ts:355` |
| build | outside the transaction: bars read and digested, job validated; failure → FAILED `INPUT_BARS_UNAVAILABLE` / `INPUT_BARS_INVALID`, release `DISPATCH_FAILED` | `analysis/outbox.service.ts` |
| publish | sibling port `AI_NATIVE_ANALYSIS_TRANSPORT`; failure → release, claim expires; success → ack; attempt stays QUEUED with `reservation_ref` until RUNNING is observed | `analysis/analysis.ports.ts:26` |
| wake | on create, rerun and terminal ingest; 5 s timer only with both flags | `analysis/outbox.service.ts:40` |
| lease | reservation wall + 30 s; sweep fails expired attempts `WORKER_LEASE_EXPIRED`, a late result 409 | `analysis/governor.service.ts:102` |
| allowance | per session attempts + CPU (usage or estimate) over every session-bound analysis; beyond → `approval` (agent path on the live attempt; user path on the latest IDLE / COMPLETED / WAITING_INPUT task, else 409 with `interaction_id` null and `next_action_id` `conversation.send`); `approve` creates the spec once, origin `APPROVAL`, exempt; `deny` → audit `NOT_APPLIED` `ANALYSIS_APPROVAL_DENIED` | `analysis/analysis.service.ts:117-125`, `:565` |
| artifacts | INLINE canonical JSON ≤ 256 KiB with digest; STAGED hash and size verified, renamed to `<root>/<workspace>/<analysis>/<artifact>.jsonl`, rows by cursor; otherwise and on a 16 MiB overrun `NOT_PERSISTED` with reason | `analysis/analysis.ingest.ts` |

Not in this wave: SSE for analysis transitions (BR-40), cancel route (BR-43), deployment transport (BR-36), DATASET bars (BR-39), container enforcement (BR-38, BR-46).
