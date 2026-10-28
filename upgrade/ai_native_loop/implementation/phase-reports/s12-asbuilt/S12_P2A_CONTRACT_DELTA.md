# S12 P2A · contract delta (for the FE agent)

Status: PROPOSED by P2A (thanhvuong owns AI Native API, A1/A2 §2.1). All additions are
appended blocks; no existing field is renamed or removed. Base: b9e6b650.
All routes live under `/api/v1/quantbt/ai-native`, same-origin, Portal session (401),
`x-portal-csrf` + Origin on writes, typed 400 on a bad body, neutral 404 on a resource
the actor cannot read. Numbers are integers; `*_utc_ms` epoch ms; absent = `null`
plus a reason, never `0`.

Error codes: **no new error code**. Refusals reuse `AI_NATIVE_INTERACTION_SUPERSEDED`,
`AI_NATIVE_INTERACTION_EXPIRED`, `AI_NATIVE_INTERACTION_NOT_FOUND`,
`AI_NATIVE_INTERACTION_INVALID`, `AI_NATIVE_TASK_INVALID`, `AI_NATIVE_SESSION_INVALID`,
`AI_NATIVE_SESSION_NOT_FOUND`, `EXPERIMENT_NOT_READABLE` (existing lists unchanged).

---

## 1 · Batch continuation runner (QF-04-14, QE-T036, A2 §9.6)

New read · `GET experiments/{experimentId}/continuation/runner`
operationId `aiNativeExperimentContinuationRunnerGetV1` · flags as route 12 (AI Native,
experiments, dispatch, batch → 404 `AI_NATIVE_*_NOT_ENABLED` when off) · ETag,
`private, no-cache` · zod `AiNativeBatchRunnerStatusSchema` (experiments.contract.ts).

```jsonc
{
  "schema_version": "ai_native.batch_runner_status.v1",
  "experiment_id": "xpt_…",
  "continuation": AiNativeBatchContinuation | null,   // unchanged S11-B5 object; null = head is not a batch
  "consent_state": "NONE" | "ACTIVE" | "STOPPED" | "EXPIRED" | "REVOKED",
  "consent_reason_code": string | null,               // e.g. USER_STOPPED, PLAN_SUPERSEDED, APPROVAL_EXPIRED, APPROVAL_REVOKED, APPROVER_MEMBERSHIP_ENDED
  "execution_state": "IDLE" | "STEPPING" | "WAITING_RESOURCE" | "WAITING_APPROVAL" | "DONE" | "FAILED",
  "execution_reason_code": string | null,             // see table below
  "runner_presence": {
    "state": "PRESENT" | "ABSENT" | "NOT_DEPLOYED",
    "heartbeat_at_utc_ms": int | null,               // newest runner heartbeat (PRESENT / ABSENT), null when NOT_DEPLOYED or never seen
    "reason_code": string | null                      // NOT_DEPLOYED: RUNNER_FLAGS_OFF | RUNNER_DEPENDENCY_REQUIRED | RUNNER_ACTOR_RESOLVER_ABSENT; ABSENT: RUNNER_HEARTBEAT_STALE | RUNNER_NEVER_SEEN
  },
  "driver": "BACKEND_RUNNER" | "PAGE_FALLBACK" | "NONE",
  "last_step": {                                      // the runner's last attempt on this experiment, or null
    "at_utc_ms": int,
    "outcome": "STEPPED" | "REPLAYED" | "DEFERRED" | "HELD" | "STOPPED" | "DONE" | "REFUSED" | "ACTOR_INELIGIBLE" | "LEASE_LOST",
    "reason_code": string | null,
    "node_id": "nod_…" | null
  } | null,
  "as_of_utc_ms": int
}
```

Mapping rules (server-side, FE renders as given):

| continuation.state / reason | consent_state | execution_state (reason) |
|---|---|---|
| NONE | NONE | IDLE |
| ACTIVE, runner lease live now | ACTIVE | STEPPING |
| ACTIVE, last step DEFERRED (pacing) | ACTIVE | WAITING_RESOURCE (`DISPATCH_PACING_ACTIVE`) |
| ACTIVE, last step ACTOR_INELIGIBLE / REFUSED | ACTIVE | FAILED (the step's reason, e.g. `ACTOR_NOT_ACTIVE`, `ACTOR_ROLE_NOT_PERMITTED`, `ACTOR_NOT_FOUND`, `ACTOR_NOT_MEMBER`, a dispatch 409 code) |
| ACTIVE otherwise | ACTIVE | IDLE |
| HELD `NODE_WAITING_RESOURCE` | ACTIVE | WAITING_RESOURCE |
| HELD `RECONCILE_REQUIRED` | ACTIVE | WAITING_APPROVAL (`RECONCILE_REQUIRED`: the person must reconcile) |
| DONE | ACTIVE | DONE |
| STOPPED `APPROVAL_EXPIRED` | EXPIRED | WAITING_APPROVAL (`APPROVAL_EXPIRED`) |
| STOPPED `APPROVAL_REVOKED` / `APPROVER_MEMBERSHIP_ENDED` | REVOKED | IDLE |
| STOPPED `NODE_NEEDS_REVIEW` | STOPPED | FAILED (`NODE_NEEDS_REVIEW`) |
| STOPPED other (`USER_STOPPED`, `PLAN_SUPERSEDED`, `DISPATCH_PAUSED`, `RUN_BUDGET_EXHAUSTED`) | STOPPED | IDLE |

`driver` (as built): `BACKEND_RUNNER` exactly when `runner_presence.state = PRESENT`, consent is
ACTIVE and the continuation is ACTIVE or HELD (a DONE continuation → `NONE`); `PAGE_FALLBACK`
for the same continuation when presence is ABSENT or NOT_DEPLOYED (the
S11-B5 page driver may step, copy must say "fallback · continues while this page is open ·
not durable"); `NONE` otherwise. Consent ACTIVE never claims the backend is running —
only `runner_presence` does.

Both drivers send the same route-12 body and the same key
`continue:<continuation_id>:<next_node_id>` (so a page step and a runner step replay each
other; no double create). The runner's only extra key is a one-time re-lease of a stranded,
never-sent READY command: `continue:<continuation_id>:<next_node_id>:r<lease_token>`.

Existing objects are unchanged: `continuation` on the experiment read, the continuation
receipt and the route-12 result keep their S11-B5 shape (no new keys).

Background runner actor (A2 §5.1/§9.6): the runner acts only for the person whose START row
it continues, re-resolved from the Portal user store by id at each step (exists, ACTIVE, not
archived, no password change pending, ADMIN when the REAL runtime creates runs, still a
member). No fabricated PortalUser, no impersonation. See as-built for the resolver used.

## 2 · tasks.control PAUSE / RESUME / STEER (QF-SH-06..08)

Route and schemas unchanged (`POST tasks/{taskId}/control`, `aiNativeTaskControlV1`,
`{control, idempotency_key, note?}` → `ai_native.task_control.v1 {task, applied, reason_code, replayed}`).
What changes is the effect:

| control | accepted from | effect (applied=true) | refused (applied=false, reason_code) |
|---|---|---|---|
| PAUSE | RUNNING | task → PAUSED (`state_reason` `USER_PAUSE`); the model step in flight finishes; at the next safe point (before tool results go back to the model, or before a not-yet-started attempt starts) nothing is scheduled; `task.state_changed` RUNNING→PAUSED | `TASK_NOT_RUNNING` (any other state), `TASK_ALREADY_TERMINAL` |
| RESUME | PAUSED | task → RUNNING (`USER_RESUME`); the held step is scheduled again (same attempt, same tool receipts, nothing re-run); `task.state_changed` PAUSED→RUNNING | `TASK_NOT_PAUSED`, `TASK_ALREADY_TERMINAL` |
| STEER | RUNNING, PAUSED, WAITING_INPUT | stores the note (no side effect, no state change); the next model attempt compiled in this session (next send / retry) carries it inside its existing `CURRENT_TASK_DATA` (current_task) block as `steer_notes: [{ steer_id, task_id, note, trust: "USER_GUIDANCE" }]` (as built: no separate block, so the stable prefix fingerprint never moves); delivered once (`delivered_attempt_id`) | `STEER_NOTE_REQUIRED` (no `note`), `TASK_ALREADY_TERMINAL`, `TASK_NOT_STEERABLE` |
| BRANCH | — | unchanged: applied=false `BRANCH_USE_BRANCHES_CREATE` (branches on) / `BRANCH_NOT_AVAILABLE` | — |
| STOP | unchanged | unchanged (a PAUSED task can be stopped) | `TASK_ALREADY_TERMINAL` |

A completed model step while PAUSED still completes the task (pause had nothing left to
hold). Send while PAUSED stays `AI_NATIVE_TASK_BUSY` (unchanged). The `tasks.control`
affordance is enabled for PAUSED (unchanged list).

## 3 · Interaction cancel (QF-SH-13)

New write · `POST interactions/{interactionId}/cancel` · operationId
`aiNativeInteractionCancelV1` · 200.

Request `AiNativeInteractionCancelRequestSchema`: `{ "revision": int ≥ 1, "idempotency_key": string }` (strict).
Response `AiNativeInteractionCancelResultSchema`:
`{ "schema_version": "ai_native.interaction_cancel.v1", "interaction": AiNativeInteraction, "task": AiNativeTask, "replayed": bool }`.

`AiNativeInteraction.status` gains `"CANCELLED"`, and an optional
`cancellation: { "cancelled_at_utc_ms": int }` present exactly on a CANCELLED card.
Event `interaction.answered.status` gains `"CANCELLED"` (`answered_at_utc_ms` = cancel time).

Rules: the card must be AWAITING_USER at `revision` with its task WAITING_INPUT, else 409
`AI_NATIVE_INTERACTION_SUPERSEDED`; an EXPIRED card (or one past its TTL, expired in the
same unit) → 409 `AI_NATIVE_INTERACTION_EXPIRED`; unknown / not the owner's → 404
`AI_NATIVE_INTERACTION_NOT_FOUND`. Effect: no answer recorded, **no default action**, nothing
granted (an approval card grants no analysis); the held model attempt is cancelled
(`turn.cancelled` requested_by USER), other open cards of the task are SUPERSEDED, the task →
STOPPED `INTERACTION_CANCELLED`. Idempotent replay with the same key. Enabled exactly when
`interactions.reply` is enabled for that card (same `target_ref`; no new action id).

## 4 · Loop Map counts (QF-00-07, A2 §9.2)

New read · `GET loop/summary?workspace_id=ws_…` (workspace optional → the Portal session's)
· operationId `aiNativeLoopSummaryGetV1` · AI Native flag only · ETag, `private, no-cache`.
Request `AiNativeLoopSummaryGetV1RequestSchema` `{ workspace_id? }`.

```jsonc
{
  "schema_version": "ai_native.loop_summary.v1",
  "workspace_id": "ws_…",
  "scope": "ACTOR",                    // every count is the reader's own rows only, never a workspace total
  "sessions":  { "total": int, "active": int },
  "jobs":      { "analyses": int|null, "previews": int|null, "experiment_nodes": int|null, "experiment_nodes_unobserved": int|null },
  "approvals": { "analysis_approvals": int, "plans_ready": int|null },
  "attention": { "failed": int, "expired": int, "needs_action": int },
  "absent":    [ { "part": "jobs.analyses" | "jobs.previews" | "jobs.experiment_nodes" | "approvals.plans_ready" | "attention.experiments", "reason_code": "FLAG_OFF" } ],
  "as_of_utc_ms": int
}
```

Definitions (actor = reader; ACTIVE sessions the reader owns unless said):
- `sessions.total` all sessions the reader owns in the workspace (the true total behind the paginated history list); `sessions.active` status ACTIVE.
- `jobs.analyses` the reader's analysis jobs whose latest attempt is QUEUED/RUNNING and that back no preview; `jobs.previews` same for jobs backing a preview; `jobs.experiment_nodes` commands of the reader's approvals whose latest state is DISPATCHING, or ADMITTED with no terminal run-status observation; `experiment_nodes_unobserved` the ADMITTED subset with no observation at all (terminality unknown).
- `approvals.analysis_approvals` analysis-approval cards AWAITING_USER; `approvals.plans_ready` experiments the reader owns whose head revision is READY_TO_APPROVE with no approval.
- `attention.failed` sessions whose latest task is FAILED + head-approval commands latest FAILED_BEFORE_ADMISSION / RUN_LINK_MISMATCH; `attention.expired` sessions whose latest task stopped `INTERACTION_EXPIRED` + head approvals expired (not revoked) with an approved node never sent; `attention.needs_action` clarification/suggestion cards AWAITING_USER + the reader's commands latest OUTCOME_UNKNOWN.
- A part whose feature flag is off is `null` and listed in `absent` (FE shows the reason, never `0`). With experiments off, the experiment terms of `attention.*` are left out and `attention.experiments` is listed in `absent`.
