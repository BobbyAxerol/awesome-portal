/**
 * A3 U-R4 (A3 §6.2, §11.2; BR-12, BR-74) · one occupancy authority for the compute of a workspace: QuantBT runs
 * (manual New Run and AI Native dispatch, both through the P10 producer and the P06 scheduler) and AI Native
 * analyses (the `analysis_v1` governor).
 *
 * The authority is not a new table. It is the P06 workspace scheduler lock (`research.scheduler:<workspace>`) over
 * the two lease-owned rows that already exist: a HEAVY job's current worker attempt (lease epoch, `expires_at`,
 * heartbeat) and an analysis attempt's ACTIVE reservation (released once, `lease_expires_utc_ms`). Every decision that
 * takes a unit takes that lock first: the Research claim (`claimNextDurableJob`) and the analysis acquisition
 * (`AiNativeAnalysisGovernor.tryAcquire`, after its own governor lock; Research never takes the governor lock, so the
 * order is acyclic). Both read the same counts with the same SQL (`COMPUTE_OCCUPANCY_COUNTS_SQL`), so the total is
 * one number, never two limiters summed after the fact.
 *
 * Units (policy v1): a HEAVY job is 1 unit, an analysis attempt is 1 unit, INTERACTIVE and BACKGROUND jobs are 0 (the
 * P06 viewer-interaction classes, unchanged). A workspace holds at most `workspaceUnits` (2); inside it the P06 class
 * limit stays (one HEAVY claim per workspace) and the governor's cell cap stays (`AI_NATIVE_ANALYSIS_MAX_ACTIVE`).
 * With the defaults (1 HEAVY + 1 analysis) the total binds as soon as a second analysis of the workspace would join a
 * run or another analysis.
 *
 * Fairness (no starvation of a manual create behind AI work, nor of one researcher behind another): a HEAVY claim of
 * a specific job that capacity refuses gives the job a bounded PLACE (`ai_native.compute_places`, migration 201: now +
 * `placeSeconds`), renewed by every same-intent retry and ended when the job is claimed or leaves the queue. While a
 * place is live, (1) no other HEAVY job ranked after it in the P06 fair order (requester's `last_claimed_at`, then
 * age) may be claimed, and (2) an analysis may take a unit only if one unit stays for the waiting HEAVY job once the
 * running ones end. The place lapses on its own when nobody retries it, so an abandoned create never holds others
 * back. This is the bounded, fenced equivalent of a deferred re-claim: the P10 dispatch needs the requester's own
 * request (PortalUser) and is never replayed in the background.
 *
 * Stale occupancy: a HEAVY attempt whose lease expired without a journaled terminal fact is counted stale, not
 * active (the next claim's `recoverExpiredDurableJobsInTransaction` retries it under a new lease epoch); one that
 * journaled its terminal fact stays active until P11 settles it (E10). An ACTIVE analysis reservation past its lease
 * is stale (the governor sweep fails its attempt). A stale row never holds a unit and is never released here.
 *
 * What this module never does: write, take a lock, call the network, read a PortalUser, or decide anything about
 * fees, results or the engine. Pure, except for the SQL text it exports.
 */

export const RESEARCH_COMPUTE_OCCUPANCY_POLICY_V1 = Object.freeze({
  schemaVersion: "research.compute-occupancy.v1" as const,
  workspaceUnits: 2,
  heavyUnits: 1,
  analysisUnits: 1,
  heavyLimit: 1,
  /** How long a capacity-refused HEAVY job keeps its place without a retry (the P06 maximum lease). */
  placeSeconds: 300,
});

/** The P06 workspace scheduler lock every unit decision takes first (`pg_advisory_xact_lock(hashtextextended(key, 0))`). */
export function researchSchedulerLockKey(workspaceId: string): string {
  return `research.scheduler:${workspaceId}`;
}

/** The counts of one workspace at one instant, all under the scheduler lock (or one read-only snapshot). */
export interface ComputeOccupancyCounts {
  heavyActive: number;
  analysisActive: number;
  /** Live places of HEAVY jobs ranked before the job (or the new job) being decided; 0 when none. */
  placesAhead: number;
  /** Every live place of the workspace (any rank); the analysis side yields to these. */
  placesLive: number;
}

export type ComputeOccupancyRefusal = "HEAVY_SLOT_HELD" | "WORKSPACE_UNITS_HELD" | "PLACE_AHEAD" | "RESEARCH_PLACE_WAITING";

export function usedUnits(counts: Pick<ComputeOccupancyCounts, "heavyActive" | "analysisActive">,
  policy = RESEARCH_COMPUTE_OCCUPANCY_POLICY_V1): number {
  return counts.heavyActive * policy.heavyUnits + counts.analysisActive * policy.analysisUnits;
}

/** Why one more HEAVY job may not be claimed now, or null (class limit, then the workspace total, then the fair order). */
export function heavyRefusal(counts: ComputeOccupancyCounts, policy = RESEARCH_COMPUTE_OCCUPANCY_POLICY_V1): ComputeOccupancyRefusal | null {
  if (counts.heavyActive >= policy.heavyLimit) return "HEAVY_SLOT_HELD";
  if (usedUnits(counts, policy) + policy.heavyUnits > policy.workspaceUnits) return "WORKSPACE_UNITS_HELD";
  if (counts.placesAhead > 0) return "PLACE_AHEAD";
  return null;
}

/**
 * Why one more analysis of this workspace may not take a unit now, or null: the total, then (while a HEAVY job holds a
 * place) the unit that must stay for it once the running HEAVY jobs end. The governor's cell cap is checked by the
 * governor before this.
 */
export function analysisRefusal(counts: ComputeOccupancyCounts, policy = RESEARCH_COMPUTE_OCCUPANCY_POLICY_V1): ComputeOccupancyRefusal | null {
  if (usedUnits(counts, policy) + policy.analysisUnits > policy.workspaceUnits) return "WORKSPACE_UNITS_HELD";
  if (counts.placesLive > 0 && (counts.analysisActive + 1) * policy.analysisUnits + policy.heavyUnits > policy.workspaceUnits) {
    return "RESEARCH_PLACE_WAITING";
  }
  return null;
}

/**
 * The counts of workspace `$1` at UTC milliseconds `$2` (the caller's clock for analysis leases; Research leases use
 * the database clock). Parameters: `$1` workspace id, `$2` now in UTC ms, `$3` the job being decided (or NULL),
 * `$4` the requester ranked for a new job (or NULL; with `$3` NULL the new job ranks last of `$4`'s jobs). Columns:
 * heavy_active, heavy_stale, analysis_active, analysis_stale, places_live, places_ahead, actor_units.
 */
export const COMPUTE_OCCUPANCY_COUNTS_SQL = `
  WITH heavy AS (
    SELECT j.job_id, j.requested_by_user_id,
           (wa.worker_attempt_id IS NULL OR wa.expires_at > clock_timestamp() OR EXISTS (
              SELECT 1 FROM research.run_progress_events e
               WHERE e.workspace_id = j.workspace_id AND e.run_id = j.run_id
                 AND e.worker_attempt_id = wa.worker_attempt_id
                 AND e.event_type IN ('run_completed', 'run_failed'))) AS live
      FROM research.jobs j
      LEFT JOIN research.worker_attempts wa
        ON wa.workspace_id = j.workspace_id AND wa.worker_attempt_id = j.current_worker_attempt_id
     WHERE j.workspace_id = $1 AND j.queue_class = 'HEAVY' AND j.state IN ('CLAIMED', 'RUNNING', 'CANCEL_REQUESTED')
  ), analysis AS (
    SELECT r.lease_expires_utc_ms > $2::bigint AS live, x.actor_user_id
      FROM ai_native.resource_reservations r
      JOIN ai_native.analyses x ON x.analysis_id = r.analysis_id
     WHERE r.workspace_id = $1 AND r.profile = 'analysis_v1' AND r.state = 'ACTIVE'
  ), ranked AS (
    SELECT w.job_id, COALESCE(f.last_claimed_at, '-infinity'::timestamptz) AS served, w.created_at
      FROM ai_native.compute_places p
      JOIN research.jobs w ON w.workspace_id = p.workspace_id AND w.job_id = p.job_id
      LEFT JOIN research.scheduler_fairness f
        ON f.workspace_id = w.workspace_id AND f.requested_by_user_id = w.requested_by_user_id
     WHERE p.workspace_id = $1 AND p.place_until > clock_timestamp()
       AND w.queue_class = 'HEAVY' AND w.state IN ('QUEUED', 'RETRY_WAIT')
  ), subject AS (
    SELECT COALESCE(
             (SELECT f.last_claimed_at FROM research.scheduler_fairness f
               WHERE f.workspace_id = $1
                 AND f.requested_by_user_id = COALESCE((SELECT s.requested_by_user_id FROM research.jobs s
                                                         WHERE s.workspace_id = $1 AND s.job_id = $3::text), $4::text)),
             '-infinity'::timestamptz) AS served,
           COALESCE((SELECT s.created_at FROM research.jobs s WHERE s.workspace_id = $1 AND s.job_id = $3::text), 'infinity'::timestamptz) AS created_at,
           COALESCE($3::text, '~') AS job_id
  )
  SELECT
    (SELECT count(*) FROM heavy WHERE live)::int AS heavy_active,
    (SELECT count(*) FROM heavy WHERE NOT live)::int AS heavy_stale,
    (SELECT count(*) FROM analysis WHERE live)::int AS analysis_active,
    (SELECT count(*) FROM analysis WHERE NOT live)::int AS analysis_stale,
    (SELECT count(*) FROM ranked)::int AS places_live,
    (SELECT count(*) FROM ranked, subject
      WHERE ranked.job_id <> subject.job_id
        AND (ranked.served, ranked.created_at, ranked.job_id) < (subject.served, subject.created_at, subject.job_id))::int AS places_ahead,
    ((SELECT count(*) FROM heavy WHERE live AND requested_by_user_id = $4::text)
      + (SELECT count(*) FROM analysis WHERE live AND actor_user_id = $4::text))::int AS actor_units`;

/** One row of `COMPUTE_OCCUPANCY_COUNTS_SQL`. */
export interface ComputeOccupancyRow {
  heavy_active: number | string;
  heavy_stale: number | string;
  analysis_active: number | string;
  analysis_stale: number | string;
  places_live: number | string;
  places_ahead: number | string;
  actor_units: number | string;
}

/** The scope-only occupancy read (`ResearchRunCreateService.occupancy`): counts only, never another person's id. */
export interface ResearchComputeOccupancy {
  schema_version: "research.compute-occupancy.v1";
  workspace_id: string;
  observed_at_utc_ms: number;
  policy: { workspace_units: number; heavy_units: number; analysis_units: number; heavy_limit: number; place_seconds: number };
  used_units: number;
  heavy_active: number;
  analysis_active: number;
  stale: { heavy: number; analysis: number };
  places_live: number;
  /** Live places ranked before a new HEAVY job of the reading actor. */
  places_ahead_of_actor: number;
  /** Units the reading actor holds now (its HEAVY jobs and its analyses). */
  actor_units: number;
  /** Whether a new HEAVY job of the reading actor could be claimed now, and why not. */
  heavy_eligible: boolean;
  heavy_refusal: ComputeOccupancyRefusal | null;
}

const count = (value: number | string): number => {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error("Research occupancy returned an unsafe count.");
  return parsed;
};

export function countsOf(row: ComputeOccupancyRow): ComputeOccupancyCounts & { heavyStale: number; analysisStale: number; actorUnits: number } {
  return {
    heavyActive: count(row.heavy_active), analysisActive: count(row.analysis_active), placesAhead: count(row.places_ahead),
    placesLive: count(row.places_live), heavyStale: count(row.heavy_stale), analysisStale: count(row.analysis_stale), actorUnits: count(row.actor_units),
  };
}

/** The read body of one row for the reading scope (pure). */
export function occupancyBody(workspaceId: string, observedAtUtcMs: number, row: ComputeOccupancyRow,
  policy = RESEARCH_COMPUTE_OCCUPANCY_POLICY_V1): ResearchComputeOccupancy {
  const counts = countsOf(row);
  const refusal = heavyRefusal(counts, policy);
  return {
    schema_version: policy.schemaVersion,
    workspace_id: workspaceId,
    observed_at_utc_ms: observedAtUtcMs,
    policy: { workspace_units: policy.workspaceUnits, heavy_units: policy.heavyUnits, analysis_units: policy.analysisUnits,
      heavy_limit: policy.heavyLimit, place_seconds: policy.placeSeconds },
    used_units: usedUnits(counts, policy),
    heavy_active: counts.heavyActive,
    analysis_active: counts.analysisActive,
    stale: { heavy: counts.heavyStale, analysis: counts.analysisStale },
    places_live: counts.placesLive,
    places_ahead_of_actor: counts.placesAhead,
    actor_units: counts.actorUnits,
    heavy_eligible: refusal === null,
    heavy_refusal: refusal,
  };
}
