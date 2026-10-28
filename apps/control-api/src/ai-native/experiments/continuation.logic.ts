/**
 * S11-B5 (BR-76; addendum A: §6.3, CA-14) · the consented continuation of a
 * finite approved batch, derived on read from stored facts only.
 *
 * A START row is the approving person's consent to dispatch the remaining
 * EXECUTE nodes of one approval one at a time without a click. Nothing here
 * dispatches: the browser page that holds the user session asks route 12 for
 * each next node (`continuation_id` in the body), and route 12 re-checks this
 * derivation under the experiment lock (DX-304) before it mints or leases a
 * command. The continuation never holds a Portal user, never re-dispatches
 * an OUTCOME_UNKNOWN node and never goes around the canonical client intent
 * of a node (each node keeps its own `ainl.<cmd>` key). S12-P2A (QF-04-14):
 * a durable backend runner (`dispatch/batch-runner.service.ts`) now sends the
 * same route-12 step with the same key while no page is open; the page path
 * stays the labelled fallback (S11-B5 said: no background executor, Q-02).
 *
 * Order of the rules (the first that applies wins):
 * 1. no row → NONE; the newest row a STOP → STOPPED with its reason;
 * 1b. S11-F1 (Q1-OBS-3): the START's person is no member of the workspace
 *    now, or their current membership began after the START (lost and
 *    restored) → STOPPED `APPROVER_MEMBERSHIP_ENDED` (sticky: the consent
 *    belonged to the membership that ended; a new START is a new consent);
 * 2. the START's revision is no longer the head, or the head approval is
 *    another one → STOPPED `PLAN_SUPERSEDED` (steer, remaining plan);
 * 3. the approval revoked → STOPPED `APPROVAL_REVOKED`; expired → STOPPED
 *    `APPROVAL_EXPIRED`;
 * 4. a pause recorded at or after the START, or dispatch paused now →
 *    STOPPED `DISPATCH_PAUSED` (sticky: a resume needs a new START);
 * 5. an approved node whose command settled FAILED_BEFORE_ADMISSION or
 *    RUN_LINK_MISMATCH at or after the START → STOPPED `NODE_NEEDS_REVIEW`
 *    (the plan's stop policy `on_node_failure: PAUSE_FOR_REVIEW`);
 * 6. the run budget exceeded → STOPPED `RUN_BUDGET_EXHAUSTED`;
 * 7. an approved node OUTCOME_UNKNOWN → HELD `RECONCILE_REQUIRED`; an
 *    approved node WAITING_RESOURCE → HELD `NODE_WAITING_RESOURCE` (no
 *    automatic retry; it resumes once the user's reconcile or retry clears
 *    it);
 * 8. no approved EXECUTE node waits for a dispatch → DONE
 *    `NOTHING_REMAINING`; else ACTIVE with the next node.
 *
 * What it never does: write, call upstream, read a manual run, decide
 * pacing (route 12 reads it live), or treat a deferred step as a stop.
 */

import { approvalEffectiveWithRevocation } from "./batch.logic";
import type { AiNativeBatchContinuation, AiNativeNodeView, AiNativeRunBudget } from "./experiments.contract";
import type { ApprovalRow, BatchContinuationRow, ExperimentControlRow } from "./experiments.store";

/** Continuation rows an experiment read takes (newest first). */
export const CONTINUATION_ROWS_READ = 16;

/** The reason a person's STOP row carries. */
export const CONTINUATION_USER_STOPPED = "USER_STOPPED" as const;
/** S11-F1 (Q1-OBS-3): the derived stop when the START's person left the workspace (or rejoined after the START). */
export const CONTINUATION_APPROVER_MEMBERSHIP_ENDED = "APPROVER_MEMBERSHIP_ENDED" as const;

export interface ContinuationFacts {
  experimentId: string;
  /** Newest first. */
  rows: readonly BatchContinuationRow[];
  headPlanRevisionId: string | null;
  headApproval: Pick<ApprovalRow, "approval_id" | "expires_at_utc_ms" | "node_ids"> | null;
  revokedAtUtcMs: number | null;
  /** Newest first. */
  controls: readonly Pick<ExperimentControlRow, "seq" | "control" | "at_utc_ms">[];
  /** The head nodes as the batch read model shows them (dispatch order). */
  views: readonly AiNativeNodeView[];
  runBudget: AiNativeRunBudget | null;
  nowUtcMs: number;
  /** S11-F1 (Q1-OBS-3): when the newest START's person's current membership began; null = not a member; absent = not evaluated. */
  approverMemberSinceUtcMs?: number | null;
}

const FAILED_FOR_REVIEW = new Set(["FAILED_BEFORE_ADMISSION", "RUN_LINK_MISMATCH"]);

/** The first approved EXECUTE node still waiting for its dispatch (no command, or a READY command), in dispatch order. */
export function nextContinuationNode(views: readonly AiNativeNodeView[], approvedNodeIds: readonly string[]): AiNativeNodeView | null {
  const approved = new Set(approvedNodeIds);
  return views.find((view) => (view.disposition ?? "EXECUTE") === "EXECUTE" && approved.has(view.node_id) && view.state === "READY"
    && (view.command === null || view.command.state === "READY")) ?? null;
}

/** BR-76: the derived continuation of an experiment's head (pure; rules in the file header). */
export function continuationOf(facts: ContinuationFacts): AiNativeBatchContinuation {
  const latest = facts.rows[0] ?? null;
  // S11-E1 (B5 / C4 leftover): the continuation is named by its START row; a STOP row is an event of it, not a new identity.
  const startRow = latest === null ? null : latest.action === "START" ? latest : facts.rows.find((row) => row.action === "START" && row.approval_id === latest.approval_id) ?? null;
  const base = {
    continuation_id: startRow?.continuation_id ?? latest?.continuation_id ?? null,
    experiment_id: facts.experimentId,
    approval_id: latest?.approval_id ?? null,
    plan_revision_id: latest?.plan_revision_id ?? null,
    seq: latest?.seq ?? 0,
  };
  if (latest === null) return { ...base, state: "NONE", reason_code: null, next_node_id: null, started_at_utc_ms: null, stopped_at_utc_ms: null };
  const startedAt = startRow?.at_utc_ms ?? null;
  const stopped = (reason: string, at: number | null = facts.nowUtcMs) =>
    ({ ...base, state: "STOPPED" as const, reason_code: reason, next_node_id: null, started_at_utc_ms: startedAt, stopped_at_utc_ms: at });
  if (latest.action === "STOP") return stopped(latest.reason_code ?? CONTINUATION_USER_STOPPED, latest.at_utc_ms);

  const startAt = latest.at_utc_ms;
  // S11-F1 (Q1-OBS-3): rule 1b — a consent never outlives the membership it was given under.
  const since = facts.approverMemberSinceUtcMs;
  if (since !== undefined && (since === null || since > startAt)) return stopped(CONTINUATION_APPROVER_MEMBERSHIP_ENDED, since ?? facts.nowUtcMs);
  const approval = facts.headApproval;
  if (facts.headPlanRevisionId !== latest.plan_revision_id || approval === null || approval.approval_id !== latest.approval_id) return stopped("PLAN_SUPERSEDED");
  const effective = approvalEffectiveWithRevocation(approval, facts.nowUtcMs, facts.revokedAtUtcMs);
  if (effective === "REVOKED") return stopped("APPROVAL_REVOKED", facts.revokedAtUtcMs);
  if (effective !== "VALID") return stopped("APPROVAL_EXPIRED", approval.expires_at_utc_ms);
  const pausedNow = facts.controls[0]?.control === "PAUSE_DISPATCH";
  const pauseAfter = facts.controls.find((row) => row.control === "PAUSE_DISPATCH" && row.at_utc_ms >= startAt) ?? null;
  if (pausedNow || pauseAfter) return stopped("DISPATCH_PAUSED", pauseAfter?.at_utc_ms ?? facts.nowUtcMs);

  const approved = new Set(approval.node_ids);
  const own = facts.views.filter((view) => (view.disposition ?? "EXECUTE") === "EXECUTE" && approved.has(view.node_id));
  const failed = own.find((view) => view.command !== null && FAILED_FOR_REVIEW.has(view.command.state) && view.command.updated_at_utc_ms >= startAt
    && view.state !== "PLANNED") ?? null;
  if (failed) return stopped("NODE_NEEDS_REVIEW", failed.command?.updated_at_utc_ms ?? facts.nowUtcMs);
  if (facts.runBudget && facts.runBudget.reserved + facts.runBudget.charged > facts.runBudget.limit) return stopped("RUN_BUDGET_EXHAUSTED");

  const held = (reason: string) => ({ ...base, state: "HELD" as const, reason_code: reason, next_node_id: nextContinuationNode(own, approval.node_ids)?.node_id ?? null,
    started_at_utc_ms: startAt, stopped_at_utc_ms: null });
  if (own.some((view) => view.command?.state === "OUTCOME_UNKNOWN")) return held("RECONCILE_REQUIRED");
  if (own.some((view) => view.command?.state === "WAITING_RESOURCE")) return held("NODE_WAITING_RESOURCE");

  const next = nextContinuationNode(own, approval.node_ids);
  if (next === null) return { ...base, state: "DONE", reason_code: "NOTHING_REMAINING", next_node_id: null, started_at_utc_ms: startAt, stopped_at_utc_ms: null };
  return { ...base, state: "ACTIVE", reason_code: null, next_node_id: next.node_id, started_at_utc_ms: startAt, stopped_at_utc_ms: null };
}

/** True while START would add nothing (an ACTIVE or HELD continuation of this approval exists). */
export function continuationRunning(continuation: Pick<AiNativeBatchContinuation, "state">): boolean {
  return continuation.state === "ACTIVE" || continuation.state === "HELD";
}
