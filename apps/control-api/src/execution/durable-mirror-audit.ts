import type { Pool, PoolClient } from "pg";
import type { ControlApiConfig } from "../config";
import { durableMirrorMode, type DurableMirrorMode } from "./durable-mirror-mode";
import { profileProjectionCatalog } from "./profile-projection.catalog";
import type { ProjectionEnvironment } from "./profile-projection.repository";

/**
 * EX-2 / EDS-06 read-only completeness, parity, and freshness audit.
 *
 * Executes strictly inside `REPEATABLE READ READ ONLY` with a terminal `ROLLBACK`
 * and performs zero mutations, zero source calls, and returns aggregate facts only
 * (never cursors, row payloads, entity keys, or DSNs).
 */
export const DURABLE_MIRROR_AUDIT_RANGE_RELATIONS = Object.freeze([
  "manager.performance:performance_snapshots",
  "manager.performance:account_equity_snapshots",
  "manager.performance:portfolio_equity_snapshots",
  "manager.fills:fills",
  "manager.risk:risk_grants",
  "manager.risk:sizing_decisions",
] as const);

export type DurableMirrorAuditConfig = Pick<
  ControlApiConfig,
  | "FEATURE_EXECUTION_DURABLE_MIRROR"
  | "FEATURE_EXECUTION_DURABLE_MIRROR_READS"
  | "EXECUTION_LOCAL_PROJECTION_STALE_CEILING_MS"
>;

export type DurableMirrorAuditBlocker =
  | "MIRROR_WRITE_DISABLED"
  | "MIRROR_NEVER_MEASURED"
  | "MIRROR_REVISION_STALE"
  | "SNAPSHOT_MIRROR_MISMATCH"
  | "RANGE_LAG_BEHIND_LEGACY"
  | "INTEGRITY_GAPS_OR_CONFLICTS_PRESENT"
  | "REQUIRED_RELATIONS_MISSING";

export interface DurableMirrorRangeParityRow {
  readonly relation_key: string;
  readonly legacy_rows: string;
  readonly mirror_rows: string;
  readonly legacy_oldest_ts: string | null;
  readonly legacy_newest_ts: string | null;
  readonly mirror_oldest_ts: string | null;
  readonly mirror_newest_ts: string | null;
  readonly mirror_lag_rows: string;
  readonly mirror_behind_newest_ms: number | null;
}

export interface DurableMirrorRelationObservationAudit {
  readonly relation_key: string;
  readonly availability: "AVAILABLE" | "UNAVAILABLE";
  readonly completeness: "COMPLETE" | "PARTIAL" | "UNKNOWN";
  readonly freshness: "FRESH" | "AGING" | "STALE" | "UNKNOWN";
  readonly reason_code: string | null;
  readonly as_of: string | null;
  readonly item_count: number;
}

export interface DurableMirrorAuditReport {
  readonly schema_version: "portal.execution.durable-mirror-audit.v1";
  readonly read_only: true;
  readonly scope: Readonly<{ workspace_id: string; environment: ProjectionEnvironment; profile_id: string }>;
  readonly durable_mirror_mode: DurableMirrorMode;
  readonly verdict: "GO_READY_FOR_MIRROR_READS" | "NO_GO";
  readonly blocking_reasons: readonly DurableMirrorAuditBlocker[];
  readonly current_revision: Readonly<{
    read_model_revision: string;
    batch_id: string;
    projection_epoch: string;
    projection_sequence: number;
    payload_digest: string;
    received_at: string;
    source_as_of: string | null;
    age_ms: number;
    stale: boolean;
  }> | null;
  readonly snapshot_parity: Readonly<{
    snapshot_present: boolean;
    snapshot_payload_digest: string | null;
    snapshot_projection_epoch: string | null;
    snapshot_last_refresh_at: string | null;
    matches_current_revision: boolean;
  }>;
  readonly catalog_coverage: Readonly<{
    expected_relations: number;
    observed_relations: number;
    missing_relation_keys: readonly string[];
    observations: readonly DurableMirrorRelationObservationAudit[];
  }>;
  readonly range_parity: readonly DurableMirrorRangeParityRow[];
  readonly integrity: Readonly<{
    gap_findings_total: number;
    current_batch_gap_findings_total: number;
    historical_gap_findings_total: number;
    conflict_findings_total: number;
    current_batch_conflict_findings_total: number;
    findings: ReadonlyArray<{
      kind: "GAP" | "CONFLICT";
      relation_key: string;
      reason_code: string;
      findings: number;
      current_batch_findings: number;
      first_detected_at: string | null;
      last_detected_at: string | null;
    }>;
  }>;
}

interface RevisionRow {
  read_model_revision: string;
  batch_id: string;
  projection_epoch: string;
  projection_sequence: string;
  payload_digest: string;
  received_at: Date | string;
  source_as_of: Date | string | null;
}

interface SnapshotMetaRow {
  payload_digest: string;
  projection_epoch: string;
  projection_sequence: string;
  last_successful_refresh_at: Date | string;
}

interface ObservationRow {
  relation_key: string;
  availability: "AVAILABLE" | "UNAVAILABLE";
  completeness: "COMPLETE" | "PARTIAL" | "UNKNOWN";
  freshness: "FRESH" | "AGING" | "STALE" | "UNKNOWN";
  reason_code: string | null;
  as_of: Date | string | null;
  item_count: number | string;
}

interface RangeAggRow {
  relation_key: string;
  row_count: string;
  oldest_ts: Date | string | null;
  newest_ts: Date | string | null;
}

interface IntegrityGroupRow {
  relation_key: string;
  reason_code: string;
  findings: string;
  current_batch_findings: string;
  first_detected_at: Date | string | null;
  last_detected_at: Date | string | null;
}

const toIso = (value: Date | string | null | undefined): string | null => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
};

const toEpochMs = (value: Date | string | null | undefined): number | null => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.getTime() : null;
};

async function queryRangeAgg(
  client: Pick<PoolClient, "query">,
  table: "execution_timeseries_history" | "execution_durable_mirror_range_rows",
  scope: { workspaceId: string; environment: ProjectionEnvironment; profileId: string },
  relationKeys: readonly string[],
): Promise<Map<string, RangeAggRow>> {
  const result = await client.query<RangeAggRow>(
    `SELECT relation_key,
            count(*)::text AS row_count,
            min(ts) AS oldest_ts,
            max(ts) AS newest_ts
       FROM ${table}
      WHERE workspace_id=$1 AND environment=$2 AND profile_id=$3
        AND relation_key = ANY($4::text[])
      GROUP BY relation_key`,
    [scope.workspaceId, scope.environment, scope.profileId, [...relationKeys]],
  );
  return new Map(result.rows.map((row) => [row.relation_key, row]));
}

export async function auditDurableMirrorScope(
  pool: Pick<Pool, "connect">,
  config: DurableMirrorAuditConfig,
  scope: {
    workspaceId: string;
    environment: ProjectionEnvironment;
    profileId: string;
    nowMs?: number;
  },
): Promise<DurableMirrorAuditReport> {
  const nowMs = scope.nowMs ?? Date.now();
  const mode = durableMirrorMode(config);
  const expectedRelationKeys = [...new Set(
    profileProjectionCatalog(scope.environment).map((b) => `${b.sourceId}:${b.relation}`),
  )].sort();

  const client = await pool.connect();
  try {
    await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");

    const revRes = await client.query<RevisionRow>(
      `SELECT r.read_model_revision::text AS read_model_revision,
              r.batch_id::text AS batch_id,
              r.projection_epoch::text AS projection_epoch,
              r.projection_sequence::text AS projection_sequence,
              b.payload_digest,
              b.received_at,
              b.source_as_of
         FROM execution_durable_mirror_revisions r
         JOIN execution_durable_mirror_batches b ON b.batch_id = r.batch_id
        WHERE r.workspace_id=$1 AND r.environment=$2 AND r.profile_id=$3 AND r.is_current=true`,
      [scope.workspaceId, scope.environment, scope.profileId],
    );
    const revRow = revRes.rows[0] ?? null;

    const snapRes = await client.query<SnapshotMetaRow>(
      `SELECT payload_digest,
              projection_epoch::text AS projection_epoch,
              projection_sequence::text AS projection_sequence,
              last_successful_refresh_at
         FROM execution_profile_projection_snapshots
        WHERE workspace_id=$1 AND environment=$2 AND profile_id=$3`,
      [scope.workspaceId, scope.environment, scope.profileId],
    );
    const snapRow = snapRes.rows[0] ?? null;

    const obsRes = revRow
      ? await client.query<ObservationRow>(
          `SELECT relation_key, availability, completeness, freshness, reason_code, as_of, item_count
             FROM execution_durable_mirror_observations
            WHERE batch_id=$1::uuid
            ORDER BY relation_key ASC`,
          [revRow.batch_id],
        )
      : { rows: [] as ObservationRow[] };

    const currentBatchId = revRow?.batch_id ?? null;
    const queryIntegrityAgg = (table: "execution_durable_mirror_gaps" | "execution_durable_mirror_conflicts") =>
      client.query<IntegrityGroupRow>(
        `SELECT relation_key, reason_code, count(*)::text AS findings,
                count(*) FILTER (WHERE $4::uuid IS NOT NULL AND batch_id = $4::uuid)::text AS current_batch_findings,
                min(detected_at) AS first_detected_at, max(detected_at) AS last_detected_at
           FROM ${table}
          WHERE workspace_id=$1 AND environment=$2 AND profile_id=$3
          GROUP BY relation_key, reason_code
          ORDER BY relation_key ASC, reason_code ASC`,
        [scope.workspaceId, scope.environment, scope.profileId, currentBatchId],
      );
    const [legacyMap, mirrorMap, gapsRes, conflictsRes] = await Promise.all([
      queryRangeAgg(client, "execution_timeseries_history", scope, DURABLE_MIRROR_AUDIT_RANGE_RELATIONS),
      queryRangeAgg(client, "execution_durable_mirror_range_rows", scope, DURABLE_MIRROR_AUDIT_RANGE_RELATIONS),
      queryIntegrityAgg("execution_durable_mirror_gaps"),
      queryIntegrityAgg("execution_durable_mirror_conflicts"),
    ]);

    await client.query("ROLLBACK");

    const receivedMs = toEpochMs(revRow?.received_at);
    const ageMs = receivedMs === null ? null : Math.max(0, nowMs - receivedMs);
    const stale = ageMs !== null && ageMs > config.EXECUTION_LOCAL_PROJECTION_STALE_CEILING_MS;

    const currentRevision = revRow
      ? Object.freeze({
          read_model_revision: revRow.read_model_revision,
          batch_id: revRow.batch_id,
          projection_epoch: revRow.projection_epoch,
          projection_sequence: Number(revRow.projection_sequence),
          payload_digest: revRow.payload_digest,
          received_at: toIso(revRow.received_at) ?? new Date(0).toISOString(),
          source_as_of: toIso(revRow.source_as_of),
          age_ms: ageMs ?? 0,
          stale,
        })
      : null;

    const matchesCurrent = revRow !== null && (
      snapRow === null || (
        snapRow.payload_digest === revRow.payload_digest &&
        snapRow.projection_epoch === revRow.projection_epoch
      )
    );

    const observations: DurableMirrorRelationObservationAudit[] = obsRes.rows.map((row) =>
      Object.freeze({
        relation_key: row.relation_key,
        availability: row.availability,
        completeness: row.completeness,
        freshness: row.freshness,
        reason_code: row.reason_code,
        as_of: toIso(row.as_of),
        item_count: Number(row.item_count),
      }),
    );
    const observedSet = new Set(observations.map((o) => o.relation_key));
    const missingRelations = expectedRelationKeys.filter((k) => !observedSet.has(k));

    const rangeParity: DurableMirrorRangeParityRow[] = DURABLE_MIRROR_AUDIT_RANGE_RELATIONS.map((relationKey) => {
      const l = legacyMap.get(relationKey);
      const m = mirrorMap.get(relationKey);
      const lCount = BigInt(l?.row_count ?? "0");
      const mCount = BigInt(m?.row_count ?? "0");
      const lNewMs = toEpochMs(l?.newest_ts);
      const mNewMs = toEpochMs(m?.newest_ts);
      const behindMs = lCount > 0n && lNewMs !== null
        ? (mNewMs === null ? Number.MAX_SAFE_INTEGER : Math.max(0, lNewMs - mNewMs))
        : 0;
      const lagRows = lCount > mCount ? (lCount - mCount).toString() : "0";
      return Object.freeze({
        relation_key: relationKey,
        legacy_rows: lCount.toString(),
        mirror_rows: mCount.toString(),
        legacy_oldest_ts: toIso(l?.oldest_ts),
        legacy_newest_ts: toIso(l?.newest_ts),
        mirror_oldest_ts: toIso(m?.oldest_ts),
        mirror_newest_ts: toIso(m?.newest_ts),
        mirror_lag_rows: lagRows,
        mirror_behind_newest_ms: behindMs,
      });
    });

    const mapFinding = (kind: "GAP" | "CONFLICT", r: IntegrityGroupRow) => ({
      kind,
      relation_key: r.relation_key,
      reason_code: r.reason_code,
      findings: Number(r.findings),
      current_batch_findings: Number(r.current_batch_findings ?? 0),
      first_detected_at: toIso(r.first_detected_at),
      last_detected_at: toIso(r.last_detected_at),
    });
    const gapFindings = gapsRes.rows.map((r) => mapFinding("GAP", r));
    const conflictFindings = conflictsRes.rows.map((r) => mapFinding("CONFLICT", r));
    const gapTotal = gapFindings.reduce((acc, f) => acc + f.findings, 0);
    const currentBatchGapTotal = gapFindings.reduce((acc, f) => acc + f.current_batch_findings, 0);
    const conflictTotal = conflictFindings.reduce((acc, f) => acc + f.findings, 0);
    const currentBatchConflictTotal = conflictFindings.reduce((acc, f) => acc + f.current_batch_findings, 0);

    const blockingReasons: DurableMirrorAuditBlocker[] = [];
    if (mode === "LEGACY_ONLY") blockingReasons.push("MIRROR_WRITE_DISABLED");
    if (!currentRevision) blockingReasons.push("MIRROR_NEVER_MEASURED");
    if (currentRevision?.stale) blockingReasons.push("MIRROR_REVISION_STALE");
    if (revRow !== null && snapRow !== null && !matchesCurrent) blockingReasons.push("SNAPSHOT_MIRROR_MISMATCH");
    if (rangeParity.some((r) => BigInt(r.mirror_lag_rows) > 0n || (r.mirror_behind_newest_ms ?? 0) > 0)) {
      blockingReasons.push("RANGE_LAG_BEHIND_LEGACY");
    }
    if (currentBatchGapTotal + conflictTotal > 0) blockingReasons.push("INTEGRITY_GAPS_OR_CONFLICTS_PRESENT");
    if (missingRelations.length > 0) blockingReasons.push("REQUIRED_RELATIONS_MISSING");

    return Object.freeze({
      schema_version: "portal.execution.durable-mirror-audit.v1",
      read_only: true,
      scope: Object.freeze({
        workspace_id: scope.workspaceId,
        environment: scope.environment,
        profile_id: scope.profileId,
      }),
      durable_mirror_mode: mode,
      verdict: blockingReasons.length === 0 ? "GO_READY_FOR_MIRROR_READS" : "NO_GO",
      blocking_reasons: Object.freeze(blockingReasons),
      current_revision: currentRevision,
      snapshot_parity: Object.freeze({
        snapshot_present: snapRow !== null,
        snapshot_payload_digest: snapRow?.payload_digest ?? null,
        snapshot_projection_epoch: snapRow?.projection_epoch ?? null,
        snapshot_last_refresh_at: toIso(snapRow?.last_successful_refresh_at),
        matches_current_revision: matchesCurrent,
      }),
      catalog_coverage: Object.freeze({
        expected_relations: expectedRelationKeys.length,
        observed_relations: observations.length,
        missing_relation_keys: Object.freeze(missingRelations),
        observations: Object.freeze(observations),
      }),
      range_parity: Object.freeze(rangeParity),
      integrity: Object.freeze({
        gap_findings_total: gapTotal,
        current_batch_gap_findings_total: currentBatchGapTotal,
        historical_gap_findings_total: Math.max(0, gapTotal - currentBatchGapTotal),
        conflict_findings_total: conflictTotal,
        current_batch_conflict_findings_total: currentBatchConflictTotal,
        findings: Object.freeze([...gapFindings, ...conflictFindings]),
      }),
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
