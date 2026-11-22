/**
 * A3 W2D (A3 §7.1, §7.6) · the pure rules of a full verification record (`full-verification.service.ts` header):
 * the declared protocol copied from a requested spec, the CLONE_OF relation read from Research attempt lineage,
 * and the public shape of a stored row. Kept apart from the service so the experiment read can map rows without
 * importing the service (no import cycle with `experiments.service.ts`).
 */

import type { AiNativeFullVerification } from "./experiments.contract";
import type { FullVerificationRow } from "./experiments.store";

/** Lineage pages read (newest first, 128 attempts each) before the relation is called not readable. */
export const LINEAGE_PAGES = 4;

type Protocol = FullVerificationRow["protocol"];

/** The requested spec's declared protocol / mode / schedule, verbatim, with the run's execution profile; null when the spec does not name them. */
export function protocolOf(spec: Record<string, unknown> | null, executionProfileId: string | null): Protocol | null {
  const protocol = spec?.protocol;
  const mode = spec?.optimization_mode;
  const schedule = spec?.optimization_schedule;
  if ((protocol !== "three_window_decay" && protocol !== "advanced") || typeof mode !== "string" || mode === "" || mode.length > 80
    || typeof schedule !== "string" || schedule === "" || schedule.length > 80) return null;
  return { protocol, optimization_mode: mode, optimization_schedule: schedule, execution_profile_id: executionProfileId };
}

/** The relation of `runId` to `parentRunId` in one lineage page: CLONE_OF, another relation, or not both on the page. */
export function relationIn(attempts: ReadonlyArray<{ attempt_id: string; parent_attempt_id: string | null; relation_to_parent: string | null; intent_kind: string;
  primary_run: { run_id: string | null } }>, runId: string, parentRunId: string): "CLONE_OF" | "OTHER" | "NOT_FOUND" {
  const child = attempts.find((attempt) => attempt.primary_run.run_id === runId) ?? null;
  const parent = attempts.find((attempt) => attempt.primary_run.run_id === parentRunId) ?? null;
  if (child === null || parent === null) return "NOT_FOUND";
  if (child.parent_attempt_id !== parent.attempt_id || child.relation_to_parent !== null || child.intent_kind === "REPRODUCE_EXISTING") return "OTHER";
  return "CLONE_OF";
}

export function toFullVerification(row: FullVerificationRow): AiNativeFullVerification {
  return {
    verification_id: row.verification_id,
    experiment_id: row.experiment_id,
    plan_revision_id: row.plan_revision_id,
    node_id: row.node_id,
    command_id: row.command_id,
    parent_run_id: row.parent_run_id,
    run_id: row.run_id,
    relation: row.relation,
    alpha_version_id: row.alpha_version_id,
    lane: row.lane,
    protocol: row.protocol,
    recorded_by_actor_user_id: row.actor_user_id,
    recorded_at_utc_ms: row.recorded_at_utc_ms,
  };
}
