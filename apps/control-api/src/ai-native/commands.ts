/**
 * Shared write plumbing: idempotent command receipts keyed by
 * `(workspace_id, idempotency_key)` (API_AND_TOOL §1), audit rows, and the
 * owner check every id-addressed operation runs inside its transaction.
 *
 * A replay returns the stored receipt and re-runs nothing; the same key with a
 * different body or operation is a typed 409, never a silent overwrite. The
 * owner check answers foreign, missing and no-longer-member sessions with the
 * same neutral 404 (F-04).
 */

import type { AiNativeAuthorityBinding } from "./authority/session-authority"; // A3-E
import { markSteerNotesOf, pendingSteerGuidance } from "./steer-notes"; // S12-P2A (QF-SH-07)
import { AiNativeError } from "./ai-native.error";
import { sha256Digest } from "./context/canonical";
import { newAiNativeId } from "./ids";
import type { AiNativeTx, AuditRow, SessionRow } from "./session.store";
// S7-B1 (DX-202, DX-203): the shared agent-turn opener.
import { type CompiledContext, compileContext, type CompileToolEntry } from "./context/compiler";
import { CORE_POLICY_PACK, CORE_POLICY_PACK_DIGEST } from "./context/manifest";
import type { AiNativeSessionMode } from "./session.contract";
import type { AttemptRow, EventDraft, SessionContextRow, TaskKind, TaskRow, TurnRow } from "./session.store";

export type AiNativeOperationId =
  | "aiNativeSessionCreateV1"
  | "aiNativeSessionContextPatchV1"
  | "aiNativeMessageSendV1"
  | "aiNativeTurnRetryV1"
  | "aiNativeTaskControlV1"
  | "aiNativeInteractionReplyV1"
  /* S4-B1 (DX-116): the five keyed writes of the drafts API (routes 1, 6, 7, 10, 11). */
  | "aiNativeDraftCreateV1"
  | "aiNativeDraftRevisionCreateV1"
  | "aiNativeDraftRestoreV1"
  | "aiNativeProposalApplyV1"
  | "aiNativeProposalRejectV1"
  /* S5-B1 (DX-142, DX-145): the keyed writes of the experiments API (routes 1, 4, 6); S5-B2 appends routes 8 and 9. */
  | "aiNativeExperimentCreateV1"
  | "aiNativePlanCompileV1"
  | "aiNativeExperimentApproveV1"
  /* S5-D1 (routes 8 and 9 of S5-B2, DX-149): reconcile and retry dispatch. */
  | "aiNativeCommandReconcileV1"
  | "aiNativeCommandRetryDispatchV1"
  /* S6-B1 (S6_COMMON routes 10–15): remaining plan, steer (S6-B1); dispatch remaining, controls, revoke, cancel run (S6-B2). */
  | "aiNativeRemainingPlanV1"
  | "aiNativePlanSteerV1"
  | "aiNativeExperimentDispatchRemainingV1"
  | "aiNativeExperimentControlV1"
  | "aiNativeApprovalRevokeV1"
  | "aiNativeCommandRunCancelV1"
  /* S7-B1 (S7_COMMON routes S7-1, S7-4, S7-5, S7-7): review request (S7-B1), decision reject and record retract (profile
     store receipts, listed for the shared vocabulary), capsule export (S7-B2). */
  | "aiNativeReviewRequestV1"
  | "aiNativeDecisionRejectV1"
  | "aiNativeProfileRecordRetractV1"
  | "aiNativeCapsuleExportCreateV1"
  /* S8-B1 (S8_COMMON routes S8-2…S8-4): session provider preference, egress consent create and revoke. */
  | "aiNativeSessionProviderSetV1"
  | "aiNativeEgressConsentCreateV1"
  | "aiNativeEgressConsentRevokeV1"
  // S11-B5 (BR-76): start / stop the batch continuation.
  | "aiNativeExperimentContinuationV1"
  /* S11-B4 (BR-85, BR-112, BR-83): branch create, evaluation scope switch, capsule import. */
  | "aiNativeSessionBranchCreateV1"
  | "aiNativeEvaluationScopeSwitchV1"
  | "aiNativeCapsuleImportCreateV1"
  // S11-F1 (01 Edit brief): save a session brief revision.
  | "aiNativeSessionBriefSaveV1"
  // S12-P2A (QF-SH-13): cancel an AWAITING_USER question card.
  | "aiNativeInteractionCancelV1";

export function requestDigest(operationId: AiNativeOperationId, target: string, body: unknown): string {
  return sha256Digest({ operation_id: operationId, target, body });
}

/** The stored response of an earlier identical command, or null when the key is new. */
export async function priorReceipt(
  tx: AiNativeTx,
  workspaceId: string,
  idempotencyKey: string,
  operationId: AiNativeOperationId,
  digest: string,
): Promise<Record<string, unknown> | null> {
  const prior = await tx.findCommandReceipt(workspaceId, idempotencyKey);
  if (!prior) return null;
  if (prior.operation_id !== operationId || prior.request_digest !== digest) {
    throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different request.", 409);
  }
  return prior.response;
}

export async function storeReceipt(
  tx: AiNativeTx,
  row: { workspaceId: string; idempotencyKey: string; operationId: AiNativeOperationId; actorUserId: string; digest: string; response: object; at: number },
): Promise<void> {
  await tx.insertCommandReceipt({
    workspace_id: row.workspaceId,
    idempotency_key: row.idempotencyKey,
    operation_id: row.operationId,
    actor_user_id: row.actorUserId,
    request_digest: row.digest,
    response: row.response as Record<string, unknown>,
    created_at: row.at,
  });
}

export async function audit(
  tx: AiNativeTx,
  row: Omit<AuditRow, "audit_id" | "created_at"> & { at: number },
): Promise<void> {
  const { at, ...rest } = row;
  await tx.insertAudit({ audit_id: newAiNativeId("aud"), created_at: at, ...rest });
}

/** Owner + current membership, or the neutral 404. */
export async function ownedSession(tx: AiNativeTx, actorUserId: string, sessionId: string, lock = false): Promise<SessionRow> {
  const session = lock ? await tx.lockSession(sessionId) : await tx.getSession(sessionId);
  if (!session || session.owner_user_id !== actorUserId || !(await tx.isMember(session.workspace_id, actorUserId))) {
    throw AiNativeError.notFound();
  }
  return session;
}

// ------------------------------------------------------------------ S7-B1 (DX-202, DX-203)

/** Turns a send / review reads for the compiled history (the `message.service` value). */
export const OPEN_TURN_RETAINED_TURNS_READ = 40;

export interface OpenAgentTurnInput {
  sessionId: string;
  actorUserId: string;
  kind: TaskKind;
  mode: AiNativeSessionMode;
  context: SessionContextRow;
  /** The USER turn's client message id (8..128 chars; a review uses `rvw.<review_id>`). */
  clientMessageId: string;
  /** The USER turn text (a review composes it server-side from the action label and scope ids, never model text). */
  text: string;
  tools: readonly CompileToolEntry[];
  fixture: string | null;
  now: number;
  /* S7-B2 (DX-214…DX-218): a context v1 plan the caller prepared in this transaction; absent = the ANX-01 compile below, byte for byte. */
  precompiled?: { compiled: CompiledContext; extra: Record<string, unknown> };
  /** A3-E (A3 §10.1): the Portal session binding of the person's request; written on the attempt only when present. */
  authorityBinding?: AiNativeAuthorityBinding | null;
}

export interface OpenedAgentTurn {
  task: TaskRow;
  userTurn: TurnRow;
  agentTurn: TurnRow;
  attempt: AttemptRow;
  /** `turn.accepted` and `task.state_changed`, for the caller to append with its own events in the same transaction. */
  drafts: EventDraft[];
}

/**
 * S7-B1 (DX-203): one task with its USER and AGENT turns, the first attempt
 * with the compiled context plan and the outbox `TURN_START` row, exactly as
 * `AiNativeMessageService.send` writes them (task, turns, attempt, events,
 * outbox; the same compile call). The caller holds the session lock, checked
 * the busy rule and appends the returned drafts; the turn worker runs the
 * model exchange later without a Portal user. `message.service.ts` is B2's
 * file in S7: its send path is meant to call this helper (one turn opener).
 */
export async function openAgentTurn(tx: AiNativeTx, input: OpenAgentTurnInput): Promise<OpenedAgentTurn> {
  const { context, now } = input;
  const task: TaskRow = {
    task_id: newAiNativeId("tsk"),
    session_id: input.sessionId,
    kind: input.kind,
    state: "RUNNING",
    state_reason: null,
    binding: { context_revision: context.context_revision, context_manifest_id: context.context_manifest_ref, mode: input.mode, pinned_refs: context.pinned_refs },
    created_by: input.actorUserId,
    created_at: now,
    updated_at: now,
    stopped_at: null,
  };
  const userTurn: TurnRow = {
    turn_id: newAiNativeId("trn"), task_id: task.task_id, session_id: input.sessionId, role: "USER", client_message_id: input.clientMessageId,
    text: input.text, context_manifest_ref: context.context_manifest_ref, status: "COMPLETED", created_at: now, completed_at: now,
  };
  const agentTurn: TurnRow = {
    turn_id: newAiNativeId("trn"), task_id: task.task_id, session_id: input.sessionId, role: "AGENT", client_message_id: null,
    text: null, context_manifest_ref: context.context_manifest_ref, status: "PENDING", created_at: now + 1, completed_at: null,
  };
  const recent = (await tx.recentTurns(input.sessionId, OPEN_TURN_RETAINED_TURNS_READ))
    .filter((turn): turn is TurnRow & { text: string } => typeof turn.text === "string" && turn.text.length > 0);
  // S12-P2A (QF-SH-07): the session's pending STEER notes ride in the current task block of this attempt (a v1 plan carries its own).
  const steerNotes = input.precompiled ? [] : await pendingSteerGuidance(tx, input.sessionId);
  const compiled = input.precompiled?.compiled ?? compileContext({
    contextManifestRef: context.context_manifest_ref,
    contextRevision: context.context_revision,
    manifest: context.manifest,
    pinnedRefs: context.pinned_refs,
    mode: input.mode,
    instructionPack: { ref: CORE_POLICY_PACK.ref, digest: CORE_POLICY_PACK_DIGEST, chars: CORE_POLICY_PACK.content.length },
    tools: input.tools,
    recentTurns: recent.map((turn) => ({ turn_id: turn.turn_id, role: turn.role, text: turn.text })),
    currentMessage: input.text,
    ...(steerNotes.length > 0 ? { steerNotes } : {}), // S12-P2A (QF-SH-07)
  });
  const attemptId = newAiNativeId("att");
  const attempt: AttemptRow = {
    attempt_id: attemptId,
    turn_id: agentTurn.turn_id,
    ordinal: 1,
    bridge_version: null,
    request_key: `${agentTurn.turn_id}:${attemptId}`,
    status: "PENDING",
    terminal_reason: null,
    bridge_last_sequence: 0,
    started_at: null,
    ended_at: null,
    prefix_fingerprint: compiled.prefix_fingerprint,
    context_plan: { plan: compiled.plan, token_estimates: compiled.token_estimates, retained_turn_ids: compiled.retained_turn_ids, fixture: input.fixture,
      /* S7-B2 */ ...(input.precompiled?.extra ?? {}),
      /* S12-P2A (QF-SH-07) */ ...(steerNotes.length > 0 ? { steer_notes: steerNotes } : {}) },
    ...(input.authorityBinding ? { authority_binding: input.authorityBinding } : {}), // A3-E (migration 195)
  };
  await tx.insertTask(task);
  await tx.insertTurn(userTurn);
  await tx.insertTurn(agentTurn);
  await tx.insertAttempt(attempt);
  await markSteerNotesOf(tx, attempt, now); // S12-P2A (QF-SH-07): delivered to this attempt, once
  await tx.insertOutbox({
    outbox_id: newAiNativeId("obx"), session_id: input.sessionId, kind: "TURN_START", payload: { attempt_id: attemptId }, created_at: now, claimed_at: null, acked_at: null,
  });
  const drafts: EventDraft[] = [
    {
      task_id: task.task_id, turn_id: userTurn.turn_id, attempt_id: null, type: "turn.accepted",
      payload: { turn_id: userTurn.turn_id, task_id: task.task_id, client_message_id: input.clientMessageId, text: input.text, mode: input.mode, created_at_utc_ms: userTurn.created_at },
    },
    { task_id: task.task_id, turn_id: agentTurn.turn_id, attempt_id: attemptId, type: "task.state_changed", payload: { task_id: task.task_id, from: null, to: "RUNNING", reason_code: null } },
  ];
  return { task, userTurn, agentTurn, attempt, drafts };
}
