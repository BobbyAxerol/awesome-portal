/**
 * S11-B5 (BR-76) · the continuation of an experiment's head, read inside the
 * caller's unit of work (the continuation route, route 12 and the experiment
 * read share it so one rule decides everywhere).
 *
 * What it never does: write, call upstream, or answer for a probe head (a
 * probe has no remaining node; null).
 */

import { isBatchSpec, runBudgetOf } from "./batch.logic";
import { approvalWithRevocation, batchViewOf, readBatchNodeFacts } from "./batch.read";
import { CONTINUATION_ROWS_READ, continuationOf } from "./continuation.logic";
import type { AiNativeBatchContinuation } from "./experiments.contract";
import type { AiNativeExperimentsTx, BatchContinuationRow, ExperimentRow } from "./experiments.store";

/** The derived continuation of the experiment's head revision, or null when the head is absent or a probe. */
export async function readContinuation(tx: AiNativeExperimentsTx, experiment: Pick<ExperimentRow, "experiment_id" | "workspace_id" | "session_id">,
  nowUtcMs: number, runBudgetLimit: number,
  /** In place of the stored rows: what a START would read (the continuation route's pre-check; nothing is written). */
  rows?: readonly BatchContinuationRow[]): Promise<AiNativeBatchContinuation | null> {
  const head = await tx.headPlanRevision(experiment.experiment_id);
  if (!head || !isBatchSpec(head.spec)) return null;
  const facts = await readBatchNodeFacts(tx, head);
  const revoked = await approvalWithRevocation(tx, head.plan_revision_id);
  const controls = await tx.controlsOfExperiment(experiment.experiment_id, 64);
  const view = batchViewOf({ plan: head, facts, approval: revoked.approval, revokedAtUtcMs: revoked.revokedAtUtcMs, controls, nowUtcMs });
  const budget = await tx.runBudgetFacts(experiment.workspace_id, experiment.session_id ? { sessionId: experiment.session_id } : { experimentId: experiment.experiment_id });
  const stored = rows ?? await tx.continuationsOfExperiment(experiment.experiment_id, CONTINUATION_ROWS_READ);
  return continuationOf({
    experimentId: experiment.experiment_id,
    rows: stored,
    headPlanRevisionId: head.plan_revision_id,
    headApproval: revoked.approval,
    revokedAtUtcMs: revoked.revokedAtUtcMs,
    controls,
    views: view.views,
    runBudget: runBudgetOf(budget, nowUtcMs, runBudgetLimit),
    nowUtcMs,
    // S11-F1 (Q1-OBS-3): stored rows only; the START pre-check's hypothetical row is the caller's own (a member under its unit).
    ...(rows ? {} : await approverMembership(tx, experiment.workspace_id, stored)),
  });
}

/** S11-F1 (Q1-OBS-3): the membership start of the newest START's person, when the store can tell (absent = rule not evaluated). */
export async function approverMembership(tx: AiNativeExperimentsTx, workspaceId: string, rows: readonly BatchContinuationRow[])
  : Promise<{ approverMemberSinceUtcMs?: number | null }> {
  const latest = rows[0];
  if (!latest || latest.action !== "START" || !tx.memberSince) return {};
  return { approverMemberSinceUtcMs: await tx.memberSince(workspaceId, latest.actor_user_id) };
}
