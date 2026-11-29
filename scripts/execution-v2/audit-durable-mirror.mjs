#!/usr/bin/env node
/**
 * Read-only EX-2 / EDS-06 Durable Mirror completeness, parity & freshness audit CLI.
 * Connects to EXECUTION_DATABASE_URL, opens REPEATABLE READ READ ONLY, prints redacted JSON,
 * and exits 0 if GO_READY_FOR_MIRROR_READS (or --allow-no-go), 2 if NO_GO, 1 on usage/error.
 */
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RANGE_RELATIONS = [
  'manager.performance:performance_snapshots',
  'manager.performance:account_equity_snapshots',
  'manager.performance:portfolio_equity_snapshots',
  'manager.fills:fills',
  'manager.risk:risk_grants',
  'manager.risk:sizing_decisions',
];

function parseArgs(argv) {
  const out = {
    environment: 'paper',
    profile: 'PAPER_OKX_SWAP',
    workspaceId: process.env.EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID || '',
    databaseUrl: process.env.EXECUTION_DATABASE_URL || '',
    staleCeilingMs: Number(process.env.EXECUTION_LOCAL_PROJECTION_STALE_CEILING_MS || 300_000),
    mirrorWrite: process.env.FEATURE_EXECUTION_DURABLE_MIRROR || process.env.CONTROL_API_FEATURE_EXECUTION_DURABLE_MIRROR || 'false',
    mirrorReads: process.env.FEATURE_EXECUTION_DURABLE_MIRROR_READS || process.env.CONTROL_API_FEATURE_EXECUTION_DURABLE_MIRROR_READS || 'false',
    allowNoGo: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--allow-no-go') { out.allowNoGo = true; continue; }
    const [flag, eqVal] = arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, null];
    const nextVal = () => (eqVal !== null ? eqVal : argv[++i]);
    if (flag === '--environment') out.environment = nextVal();
    else if (flag === '--profile') out.profile = nextVal();
    else if (flag === '--workspace-id') out.workspaceId = nextVal();
    else if (flag === '--database-url') out.databaseUrl = nextVal();
    else if (flag === '--stale-ceiling-ms') out.staleCeilingMs = Number(nextVal());
    else if (flag === '--help' || flag === '-h') {
      console.log('Usage: node scripts/execution-v2/audit-durable-mirror.mjs --workspace-id <id> [--environment paper] [--profile PAPER_OKX_SWAP] [--allow-no-go]');
      process.exit(0);
    } else {
      throw new Error(`UNKNOWN_ARGUMENT:${flag}`);
    }
  }
  if (!out.databaseUrl) throw new Error('EXECUTION_DATABASE_URL_REQUIRED');
  if (!out.workspaceId) throw new Error('WORKSPACE_ID_REQUIRED');
  if (!['paper', 'sandbox', 'live'].includes(out.environment)) throw new Error('ENVIRONMENT_INVALID');
  if (!Number.isSafeInteger(out.staleCeilingMs) || out.staleCeilingMs < 1) throw new Error('STALE_CEILING_INVALID');
  return out;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const here = dirname(fileURLToPath(import.meta.url));
  const require = createRequire(resolve(here, '../../apps/control-api/package.json'));
  const { Pool } = require('pg');
  const pool = new Pool({
    connectionString: opts.databaseUrl,
    max: 1,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 15_000,
    query_timeout: 16_000,
  });

  const client = await pool.connect();
  try {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const revRes = await client.query(
      `SELECT r.read_model_revision::text, r.batch_id::text, r.projection_epoch::text,
              r.projection_sequence::text, b.payload_digest, b.received_at, b.source_as_of
         FROM execution_durable_mirror_revisions r
         JOIN execution_durable_mirror_batches b ON b.batch_id = r.batch_id
        WHERE r.workspace_id=$1 AND r.environment=$2 AND r.profile_id=$3 AND r.is_current=true`,
      [opts.workspaceId, opts.environment, opts.profile],
    );
    const rev = revRes.rows[0] ?? null;

    const snapRes = await client.query(
      `SELECT payload_digest, projection_epoch::text, projection_sequence::text, last_successful_refresh_at
         FROM execution_profile_projection_snapshots
        WHERE workspace_id=$1 AND environment=$2 AND profile_id=$3`,
      [opts.workspaceId, opts.environment, opts.profile],
    );
    const snap = snapRes.rows[0] ?? null;

    const obsRes = rev
      ? await client.query(
          `SELECT relation_key, availability, completeness, freshness, reason_code, as_of, item_count
             FROM execution_durable_mirror_observations
            WHERE batch_id=$1::uuid ORDER BY relation_key ASC`,
          [rev.batch_id],
        )
      : { rows: [] };

    const rangeQuery = (table) => client.query(
      `SELECT relation_key, count(*)::text AS row_count, min(ts) AS oldest_ts, max(ts) AS newest_ts
         FROM ${table}
        WHERE workspace_id=$1 AND environment=$2 AND profile_id=$3 AND relation_key = ANY($4::text[])
        GROUP BY relation_key`,
      [opts.workspaceId, opts.environment, opts.profile, RANGE_RELATIONS],
    );
    const currentBatchId = rev?.batch_id ?? null;
    const integrityAggQuery = (table) => client.query(
      `SELECT relation_key, reason_code, count(*)::text AS findings,
              count(*) FILTER (WHERE $4::uuid IS NOT NULL AND batch_id = $4::uuid)::text AS current_batch_findings,
              min(detected_at) AS first_detected_at, max(detected_at) AS last_detected_at
         FROM ${table}
        WHERE workspace_id=$1 AND environment=$2 AND profile_id=$3
        GROUP BY relation_key, reason_code ORDER BY relation_key ASC, reason_code ASC`,
      [opts.workspaceId, opts.environment, opts.profile, currentBatchId],
    );
    const [legacyRes, mirrorRes, gapsRes, conflictsRes] = await Promise.all([
      rangeQuery('execution_timeseries_history'),
      rangeQuery('execution_durable_mirror_range_rows'),
      integrityAggQuery('execution_durable_mirror_gaps'),
      integrityAggQuery('execution_durable_mirror_conflicts'),
    ]);
    await client.query('ROLLBACK');

    const legacyMap = new Map(legacyRes.rows.map((r) => [r.relation_key, r]));
    const mirrorMap = new Map(mirrorRes.rows.map((r) => [r.relation_key, r]));
    const rangeParity = RANGE_RELATIONS.map((relationKey) => {
      const l = legacyMap.get(relationKey);
      const m = mirrorMap.get(relationKey);
      const lCount = BigInt(l?.row_count ?? '0');
      const mCount = BigInt(m?.row_count ?? '0');
      const lMs = l?.newest_ts ? new Date(l.newest_ts).getTime() : null;
      const mMs = m?.newest_ts ? new Date(m.newest_ts).getTime() : null;
      const behindMs = lCount > 0n && lMs !== null ? (mMs === null ? Number.MAX_SAFE_INTEGER : Math.max(0, lMs - mMs)) : 0;
      return {
        relation_key: relationKey,
        legacy_rows: lCount.toString(),
        mirror_rows: mCount.toString(),
        legacy_newest_ts: l?.newest_ts ? new Date(l.newest_ts).toISOString() : null,
        mirror_newest_ts: m?.newest_ts ? new Date(m.newest_ts).toISOString() : null,
        mirror_lag_rows: lCount > mCount ? (lCount - mCount).toString() : '0',
        mirror_behind_newest_ms: behindMs,
      };
    });

    const ageMs = rev?.received_at ? Math.max(0, Date.now() - new Date(rev.received_at).getTime()) : null;
    const stale = ageMs !== null && ageMs > opts.staleCeilingMs;
    const matchesCurrent = rev !== null && (snap === null || (snap.payload_digest === rev.payload_digest && snap.projection_epoch === rev.projection_epoch));
    const mapFinding = (kind, r) => ({
      kind,
      relation_key: r.relation_key,
      reason_code: r.reason_code,
      findings: Number(r.findings),
      current_batch_findings: Number(r.current_batch_findings ?? 0),
      first_detected_at: r.first_detected_at ? new Date(r.first_detected_at).toISOString() : null,
      last_detected_at: r.last_detected_at ? new Date(r.last_detected_at).toISOString() : null,
    });
    const gapFindings = gapsRes.rows.map((r) => mapFinding('GAP', r));
    const conflictFindings = conflictsRes.rows.map((r) => mapFinding('CONFLICT', r));
    const gapTotal = gapFindings.reduce((s, r) => s + r.findings, 0);
    const currentBatchGapTotal = gapFindings.reduce((s, r) => s + r.current_batch_findings, 0);
    const conflictTotal = conflictFindings.reduce((s, r) => s + r.findings, 0);
    const currentBatchConflictTotal = conflictFindings.reduce((s, r) => s + r.current_batch_findings, 0);
    const mode = opts.mirrorWrite !== 'true' ? 'LEGACY_ONLY' : opts.mirrorReads === 'true' ? 'MIRROR_READ_ACTIVE' : 'DUAL_WRITE_WARMUP';

    const blockers = [];
    if (mode === 'LEGACY_ONLY') blockers.push('MIRROR_WRITE_DISABLED');
    if (!rev) blockers.push('MIRROR_NEVER_MEASURED');
    if (stale) blockers.push('MIRROR_REVISION_STALE');
    if (rev !== null && snap !== null && !matchesCurrent) blockers.push('SNAPSHOT_MIRROR_MISMATCH');
    if (rangeParity.some((r) => BigInt(r.mirror_lag_rows) > 0n || r.mirror_behind_newest_ms > 0)) blockers.push('RANGE_LAG_BEHIND_LEGACY');
    if (currentBatchGapTotal + conflictTotal > 0) blockers.push('INTEGRITY_GAPS_OR_CONFLICTS_PRESENT');
    if (rev !== null && obsRes.rows.length === 0) blockers.push('REQUIRED_RELATIONS_MISSING');

    const report = {
      schema_version: 'portal.execution.durable-mirror-audit.v1',
      read_only: true,
      scope: { workspace_id: opts.workspaceId, environment: opts.environment, profile_id: opts.profile },
      durable_mirror_mode: mode,
      verdict: blockers.length === 0 ? 'GO_READY_FOR_MIRROR_READS' : 'NO_GO',
      blocking_reasons: blockers,
      current_revision: rev ? {
        read_model_revision: rev.read_model_revision,
        projection_epoch: rev.projection_epoch,
        projection_sequence: Number(rev.projection_sequence),
        payload_digest: rev.payload_digest,
        received_at: new Date(rev.received_at).toISOString(),
        age_ms: ageMs,
        stale,
      } : null,
      snapshot_parity: {
        snapshot_present: snap !== null,
        snapshot_payload_digest: snap?.payload_digest ?? null,
        matches_current_revision: matchesCurrent,
      },
      observed_relation_count: obsRes.rows.length,
      range_parity: rangeParity,
      integrity: {
        gap_findings_total: gapTotal,
        current_batch_gap_findings_total: currentBatchGapTotal,
        historical_gap_findings_total: Math.max(0, gapTotal - currentBatchGapTotal),
        conflict_findings_total: conflictTotal,
        current_batch_conflict_findings_total: currentBatchConflictTotal,
        findings: [...gapFindings, ...conflictFindings],
      },
    };
    console.log(JSON.stringify(report, null, 2));
    if (report.verdict !== 'GO_READY_FOR_MIRROR_READS' && !opts.allowNoGo) process.exitCode = 2;
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    client.release();
    await pool.end().catch(() => undefined);
  }
}

main().catch((err) => {
  console.error(JSON.stringify({ error: err?.message || 'AUDIT_FAILED' }));
  process.exit(1);
});
