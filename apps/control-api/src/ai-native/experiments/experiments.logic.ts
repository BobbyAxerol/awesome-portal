/**
 * S5-B1 · pure projections of the experiments module, shared with S5-B2:
 * rows → public shapes (experiment, plan revision, header, approval, command
 * summary), the computed approval effectiveness (DX-145, never stored), the
 * effective command state (a DISPATCHING command with an expired lease reads
 * OUTCOME_UNKNOWN, DX-147 W2/W4), retry classes and next actions (C08), the
 * derived plan state (SUPERSEDED / CLOSED, DX-142), ETags and list cursors.
 *
 * What it never does: write, re-map a native run status, report a run that
 * no upstream receipt linked, or carry a Portal user.
 */

import { z } from "zod";

import { AiNativeError } from "../ai-native.error";
import { sha256Digest } from "../context/canonical";
import type {
  AiNativeActionId,
  AiNativeApprovalEffective,
  AiNativeCommandState,
  AiNativeNodeState,
  AiNativePlanDerived,
} from "../session.contract";
import {
  AiNativeApprovalSchema,
  AiNativeCommandSummarySchema,
  AiNativeExperimentSchema,
  AiNativePlanRevisionSchema,
  type AiNativeApproval,
  type AiNativeCommandSummary,
  type AiNativeExperiment,
  type AiNativePlanRevision,
  type AiNativePlanRevisionHeader,
  type AiNativeRetryClass,
} from "./experiments.contract";
import type { ApprovalRow, CommandRow, CommandStateRow, ExperimentRow, PlanNodeRow, PlanRevisionRow, ReconcileRow, ReuseVerificationRow } from "./experiments.store";
// S6-B1: batch read model (revocation-aware effectiveness, batch node fields, derived comparisons).
import { approvalEffectiveWithRevocation, batchRevisionExtras, isBatchSpec, toPublicNode } from "./batch.logic";

/** Strong, opaque ETag over the facts a representation depends on. */
export function etagOf(kind: string, facts: unknown): string {
  return `"an-${kind}-${sha256Digest(facts).slice(7, 39)}"`;
}

const TERMINAL: ReadonlySet<AiNativeCommandState> = new Set(["ADMITTED", "FAILED_BEFORE_ADMISSION", "RUN_LINK_MISMATCH"]);

export function isTerminalCommandState(state: AiNativeCommandState): boolean {
  return TERMINAL.has(state);
}

/** DX-145: VALID until the server expiry; a dispatch call without a valid session answers AUTH_REQUIRED (S5-B2). Never stored. */
export function approvalEffective(row: Pick<ApprovalRow, "expires_at_utc_ms">, nowUtcMs: number): AiNativeApprovalEffective {
  return nowUtcMs < row.expires_at_utc_ms ? "VALID" : "EXPIRED";
}

export function toApproval(row: ApprovalRow, nowUtcMs: number, /* S6-B1 (DX-179) */ revokedAtUtcMs: number | null = null): AiNativeApproval {
  return AiNativeApprovalSchema.parse({
    approval_id: row.approval_id,
    experiment_id: row.experiment_id,
    plan_revision_id: row.plan_revision_id,
    execution_manifest_digest: row.execution_manifest_digest,
    node_ids: row.node_ids,
    actor_user_id: row.actor_user_id,
    session_id: row.session_id,
    issued_at_utc_ms: row.issued_at_utc_ms,
    expires_at_utc_ms: row.expires_at_utc_ms,
    effective: revokedAtUtcMs === null ? approvalEffective(row, nowUtcMs) : approvalEffectiveWithRevocation(row, nowUtcMs, revokedAtUtcMs),
    consent: row.consent,
    budget: row.budget,
    policy_version: row.policy_version,
  });
}

export function toExperiment(row: ExperimentRow, head: PlanRevisionRow | null, actorUserId: string): AiNativeExperiment {
  const body = {
    schema_version: "ai_native.experiment.v1" as const,
    experiment_id: row.experiment_id,
    workspace_id: row.workspace_id,
    owner_actor_user_id: row.owner_user_id,
    session_id: row.session_id,
    question: row.question,
    hypothesis: row.hypothesis,
    origin: row.origin,
    head_plan_revision_id: head?.plan_revision_id ?? null,
    created_at_utc_ms: row.created_at_utc_ms,
  };
  return AiNativeExperimentSchema.parse({ ...body, etag: etagOf("experiment", [body, actorUserId]) });
}

/** DX-142: SUPERSEDED when a newer revision exists; CLOSED when this revision's node command reached a terminal state. */
export function planDerived(row: PlanRevisionRow, headSeq: number, commandState: AiNativeCommandState | null): AiNativePlanDerived {
  if (row.seq < headSeq) return "SUPERSEDED";
  if (commandState !== null && isTerminalCommandState(commandState)) return "CLOSED";
  return "CURRENT";
}

export function toPlanRevision(row: PlanRevisionRow, nodes: readonly PlanNodeRow[], derived: AiNativePlanDerived, actorUserId: string,
  /* S6-B1 (DX-170): the newest reuse checks of the revision's REUSE nodes (batch only). */ verifications: readonly ReuseVerificationRow[] = []): AiNativePlanRevision {
  const batch = isBatchSpec(row.spec);
  const own = nodes.filter((node) => node.plan_revision_id === row.plan_revision_id).sort((l, r) => l.dispatch_order - r.dispatch_order);
  const extras = batch ? batchRevisionExtras(row, own) : null;
  const body = {
    schema_version: "ai_native.experiment-plan.v1" as const,
    plan_revision_id: row.plan_revision_id,
    experiment_id: row.experiment_id,
    seq: row.seq,
    parent_plan_revision_id: row.parent_plan_revision_id,
    author: row.author === "AGENT" && row.task_id && row.turn_id
      ? { kind: "AGENT" as const, task_id: row.task_id, turn_id: row.turn_id }
      : { kind: "USER" as const },
    compilation_status: row.compilation_status,
    derived,
    spec: row.spec,
    protocol: { kind: batch ? "FIXED_WINDOW_BATCH" as const : "FIXED_WINDOW_PROBE" as const, fold_refs: [] },
    nodes: own.map((node) => toPublicNode(node, batch, verifications)),
    missing: row.missing,
    refusals: row.refusals,
    comparability: row.comparability,
    comparability_absence_reason: row.comparability_absence_reason,
    budget: row.budget,
    execution_manifest_digest: row.execution_manifest_digest,
    runtime: row.runtime,
    created_at_utc_ms: row.created_at_utc_ms,
    ...(extras ?? {}),
  };
  const verified = batch ? body.nodes.map((node) => node.reuse?.verification.verification_id ?? null) : [];
  return AiNativePlanRevisionSchema.parse({ ...body, etag: etagOf("plan", batch ? [row.plan_revision_id, derived, actorUserId, verified] : [row.plan_revision_id, derived, actorUserId]) });
}

export function toPlanHeader(row: PlanRevisionRow, derived: AiNativePlanDerived): AiNativePlanRevisionHeader {
  return {
    plan_revision_id: row.plan_revision_id,
    seq: row.seq,
    compilation_status: row.compilation_status,
    derived,
    author_kind: row.author,
    execution_manifest_digest: row.execution_manifest_digest,
    runtime: row.runtime,
    created_at_utc_ms: row.created_at_utc_ms,
  };
}

/** The newest state row of one command (seq descending), or null. */
export function latestStateOf(commandId: string, states: readonly CommandStateRow[]): CommandStateRow | null {
  let latest: CommandStateRow | null = null;
  for (const row of states) if (row.command_id === commandId && (!latest || row.seq > latest.seq)) latest = row;
  return latest;
}

/** DX-147: a DISPATCHING command whose lease expired (or was released) reads OUTCOME_UNKNOWN; nothing is written by a read. */
export function effectiveCommandState(command: CommandRow, latest: CommandStateRow, nowUtcMs: number, options: { dispatchTimedOut?: boolean } = {}): AiNativeCommandState {
  if (latest.state !== "DISPATCHING") return latest.state;
  const leaseLive = command.lease_owner !== null && command.lease_expires_at_utc_ms !== null && command.lease_expires_at_utc_ms > nowUtcMs;
  return leaseLive && !options.dispatchTimedOut ? "DISPATCHING" : "OUTCOME_UNKNOWN";
}

function leaseLive(command: CommandRow, nowUtcMs: number): boolean {
  return command.lease_owner !== null && command.lease_expires_at_utc_ms !== null && command.lease_expires_at_utc_ms > nowUtcMs;
}

/** C08 retry class and the next user actions of an effective state (hints; every write re-checks). */
export function retryOf(state: AiNativeCommandState, reasonCode: string | null, command: CommandRow, nowUtcMs: number)
  : { retry_class: AiNativeRetryClass | null; next_action_ids: AiNativeActionId[] } {
  switch (state) {
    case "READY":
      return leaseLive(command, nowUtcMs) ? { retry_class: null, next_action_ids: [] } : { retry_class: "IDEMPOTENT_COMMAND_RETRY", next_action_ids: ["commands.retry_dispatch"] };
    case "DISPATCHING":
      return { retry_class: null, next_action_ids: [] };
    case "OUTCOME_UNKNOWN":
      return { retry_class: "RECONCILE_FIRST", next_action_ids: ["commands.reconcile", "navigation.resolve"] };
    case "WAITING_RESOURCE":
      return { retry_class: "IDEMPOTENT_COMMAND_RETRY", next_action_ids: ["commands.retry_dispatch"] };
    case "ADMITTED":
      return { retry_class: null, next_action_ids: ["navigation.resolve"] };
    case "RUN_LINK_MISMATCH":
      return { retry_class: "USER_INPUT_REQUIRED", next_action_ids: ["navigation.resolve"] };
    case "FAILED_BEFORE_ADMISSION":
      return reasonCode === "PLAN_BINDING_DRIFTED"
        ? { retry_class: "RECOMPILE_REQUIRED", next_action_ids: ["experiments.prepare"] }
        : reasonCode === "APPROVAL_EXPIRED" || reasonCode === "AUTH_REQUIRED"
          ? { retry_class: "REAUTHORIZE_REQUIRED", next_action_ids: ["experiments.approve"] }
          : { retry_class: "USER_INPUT_REQUIRED", next_action_ids: ["experiments.prepare"] };
  }
}

/**
 * The public summary of one command. `run_id` comes only from the ADMITTED
 * state row (an upstream 202, DX-150); `link_verified` is that row's flag or
 * a later RUN_ID_VERIFY receipt that FOUND the same run.
 */
export function toCommandSummary(input: {
  command: CommandRow;
  states: readonly CommandStateRow[];
  reconciles?: readonly ReconcileRow[];
  nowUtcMs: number;
  dispatchTimedOut?: boolean;
}): AiNativeCommandSummary {
  const { command, nowUtcMs } = input;
  const latest = latestStateOf(command.command_id, input.states);
  if (!latest) throw AiNativeError.unavailable("The command state could not be read; nothing was changed.");
  const linked = input.states.find((row) => row.command_id === command.command_id && row.run_id !== null) ?? null;
  const state = effectiveCommandState(command, latest, nowUtcMs, { dispatchTimedOut: input.dispatchTimedOut });
  const verifiedByReceipt = linked !== null && (input.reconciles ?? []).some((row) => row.command_id === command.command_id
    && row.method === "RUN_ID_VERIFY" && row.answer === "FOUND" && row.run_id === linked.run_id);
  const retry = retryOf(state, latest.reason_code, command, nowUtcMs);
  const runVisible = state === "ADMITTED" || state === "RUN_LINK_MISMATCH";
  return AiNativeCommandSummarySchema.parse({
    command_id: command.command_id,
    node_id: command.node_id,
    approval_id: command.approval_id,
    client_intent_id: command.client_intent_id,
    state,
    seq: latest.seq,
    run_id: runVisible ? linked?.run_id ?? null : null,
    link_verified: runVisible && state === "ADMITTED" && linked !== null && (linked.link_verified || verifiedByReceipt),
    retry_class: retry.retry_class,
    reason_code: latest.reason_code,
    retry_after_seconds: latest.retry_after_seconds,
    next_action_ids: retry.next_action_ids,
    runtime: command.runtime,
    updated_at_utc_ms: latest.at_utc_ms,
  });
}

/** Guide G:282 node axis: PLANNED until a command exists, then the effective command state (same names). */
export function nodeStateOf(commandState: AiNativeCommandState | null): AiNativeNodeState {
  return commandState === null ? "PLANNED" : commandState;
}

// ------------------------------------------------------------------ cursors

const CursorSchema = z.object({ v: z.literal(1), s: z.string().max(400), t: z.number().int().nonnegative(), id: z.string().regex(/^xpt_[a-z2-7]{20}$/) }).strict();

export function encodeExperimentsCursor(scope: string, boundary: { createdAtUtcMs: number; id: string }): string {
  return Buffer.from(JSON.stringify({ v: 1, s: scope, t: boundary.createdAtUtcMs, id: boundary.id }), "utf8").toString("base64url");
}

/** A cursor of another scope, or one that does not decode, is a typed 400. */
export function decodeExperimentsCursor(scope: string, cursor: string | undefined): { createdAtUtcMs: number; id: string } | null {
  if (cursor === undefined) return null;
  let raw: unknown = null;
  try {
    raw = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    raw = null;
  }
  const parsed = CursorSchema.safeParse(raw);
  if (!parsed.success || parsed.data.s !== scope) throw new AiNativeError("AI_NATIVE_EXPERIMENTS_INVALID", "The list cursor is not valid.", 400);
  return { createdAtUtcMs: parsed.data.t, id: parsed.data.id };
}
