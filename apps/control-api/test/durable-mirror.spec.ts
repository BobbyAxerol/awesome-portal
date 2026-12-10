import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { buildPool } from "../src/db/pool";
import { ExecutionDurableMirrorRepository } from "../src/execution/durable-mirror.repository";
import { DurableMirrorWriter } from "../src/execution/durable-mirror.contract";
import {
  ExecutionProfileProjectionRepository,
  ProfileProjectionDocument,
  ProjectionCommitInput,
} from "../src/execution/profile-projection.repository";
import { migrateTestDatabase, testConfig, truncateAll } from "./harness";

const workspaceId = "ws_eds06";
const profileId = "PAPER_BINANCE_USDM";
const currentKey = "manager.strategies:strategies";
const rangeKey = "manager.performance:performance_snapshots";

const config = testConfig({
  FEATURE_EXECUTION_EDGE: "true",
  EXECUTION_EDGE_PRIVATE_KEY_FILE: "/run/secrets/test/delegation.pem",
  EXECUTION_EDGE_CA_FILE: "/run/secrets/test/ca.crt",
  EXECUTION_EDGE_CLIENT_CERT_FILE: "/run/secrets/test/client.crt",
  EXECUTION_EDGE_CLIENT_KEY_FILE: "/run/secrets/test/client.key",
  FEATURE_EXECUTION_CURRENT_SOURCE_PAPER: "true",
  EXECUTION_EDGE_PAPER_ORIGIN: "https://paper-edge.internal",
  EXECUTION_EDGE_PAPER_PROFILE_ID: profileId,
  EXECUTION_EDGE_PAPER_AUDIENCE: "portal-execution-edge-paper",
  FEATURE_EXECUTION_LOCAL_PROJECTION: "true",
  EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID: workspaceId,
  EXECUTION_LOCAL_PROJECTION_POLL_INTERVAL_MS: "15000",
  EXECUTION_LOCAL_PROJECTION_LEASE_TTL_MS: "120000",
  FEATURE_EXECUTION_DURABLE_MIRROR: "true",
});

let pool: Pool;
let mirror: ExecutionDurableMirrorRepository;
let repository: ExecutionProfileProjectionRepository;

beforeAll(async () => {
  await migrateTestDatabase(config.DATABASE_URL);
  pool = buildPool(config.DATABASE_URL);
  mirror = new ExecutionDurableMirrorRepository(config, pool);
  repository = new ExecutionProfileProjectionRepository(pool, mirror);
});

beforeEach(async () => truncateAll(pool));
afterAll(async () => pool.end());

describe("EDS-06 durable current/range mirror", () => {
  it("is dark by default and rejects a read cutover without a write mirror", () => {
    expect(testConfig().FEATURE_EXECUTION_DURABLE_MIRROR).toBe("false");
    expect(testConfig().FEATURE_EXECUTION_DURABLE_MIRROR_READS).toBe("false");
    expect(() => testConfig({ FEATURE_EXECUTION_DURABLE_MIRROR_READS: "true" }))
      .toThrow(/FEATURE_EXECUTION_DURABLE_MIRROR=true/);
  });

  it("commits current/range rows, opaque server-only continuation and one exact revision atomically", async () => {
    const document = projectionDocument();
    const receipt = await commit(document, "source-cursor-secret-1");
    expect(receipt).toMatchObject({ changed: true, projectionSequence: 1 });

    const state = await pool.query<{
      batch_state: string;
      revision_state: string;
      is_current: boolean;
      continuation_authority: string;
      continuation_digest: string;
    }>(
      `SELECT b.state AS batch_state,r.state AS revision_state,r.is_current,
              c.continuation_authority,c.continuation_digest
         FROM execution_durable_mirror_batches b
         JOIN execution_durable_mirror_revisions r ON r.batch_id=b.batch_id
         JOIN execution_durable_mirror_continuations c ON c.last_batch_id=b.batch_id
        WHERE b.workspace_id=$1 AND c.relation_key=$2`,
      [workspaceId, rangeKey],
    );
    expect(state.rows).toHaveLength(1);
    expect(state.rows[0]).toMatchObject({
      batch_state: "COMMITTED",
      revision_state: "COMMITTED",
      is_current: true,
      continuation_authority: "SERVER_ONLY_LEGACY_COORDINATOR",
    });
    expect(state.rows[0]!.continuation_digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(state.rows[0]!.continuation_digest).not.toContain("source-cursor-secret-1");

    const current = await mirror.currentPage({
      workspaceId,
      environment: "paper",
      profileId,
      relationKey: currentKey,
      limit: 1,
    });
    expect(current).toMatchObject({ state: "AVAILABLE", rows: [{ fields: { strategy_id: "alpha_1" } }] });
    expect(current.revision?.projection_sequence).toBe(1);

    const range = await mirror.rangePage({
      workspaceId,
      environment: "paper",
      profileId,
      relationKey: rangeKey,
      resource: { kind: "strategy", id: "alpha_1" },
      limit: 1,
    });
    expect(range).toMatchObject({
      state: "AVAILABLE",
      rows: [{ row_id: "perf_1", fields: { equity: "100.25" } }],
    });
    expect(await mirror.compareCurrentDocument({ document })).toEqual({ state: "MATCH", relation_keys: [] });

    const rawCursorColumns = await pool.query<{ column_name: string }>(
      `SELECT column_name
         FROM information_schema.columns
        WHERE table_schema='public' AND table_name LIKE 'execution_durable_mirror_%'
          AND column_name='source_cursor'`,
    );
    expect(rawCursorColumns.rows).toEqual([]);

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL enable_seqscan=off");
      const plan = await client.query<{ "QUERY PLAN": string }>(
        `EXPLAIN (COSTS OFF)
         SELECT row_id FROM execution_durable_mirror_range_rows
          WHERE workspace_id=$1 AND environment='paper' AND profile_id=$2 AND relation_key=$3
            AND strategy_id=$4 AND ts >= $5::timestamptz
          ORDER BY ts ASC, row_id ASC LIMIT 200`,
        [workspaceId, profileId, rangeKey, "alpha_1", "2026-09-01T00:00:00.000Z"],
      );
      expect(plan.rows.map((row) => row["QUERY PLAN"]).join("\n"))
        .toContain("execution_durable_mirror_range_rows_strategy_time_idx");
    } finally {
      await client.query("ROLLBACK").catch(() => undefined);
      client.release();
    }
  });

  it("retains the accepted catalogue identity with a current and financial range revision", async () => {
    const catalogue = `sha256:${"e".repeat(64)}`;
    const document = cataloguedProjectionDocument(catalogue);
    await repository.commit(document, {
      ...commitInput("source-cursor-catalogue"),
      sourceEpoch: `manager-v2:${profileId}:runtime.v1:${catalogue}`,
    });

    const persisted = await pool.query<{ source_catalogue_sha256: string | null }>(
      `SELECT source_catalogue_sha256
         FROM execution_durable_mirror_batches
        WHERE workspace_id=$1 AND environment='paper' AND profile_id=$2
        ORDER BY received_at DESC
        LIMIT 1`,
      [workspaceId, profileId],
    );
    expect(persisted.rows).toEqual([{ source_catalogue_sha256: catalogue }]);

    const current = await mirror.currentPage({
      workspaceId, environment: "paper", profileId, relationKey: currentKey,
    });
    const range = await mirror.rangePage({
      workspaceId,
      environment: "paper",
      profileId,
      relationKey: rangeKey,
      resource: { kind: "strategy", id: "alpha_1" },
    });
    expect(current.revision?.source_catalogue_sha256).toBe(catalogue);
    expect(range.revision?.source_catalogue_sha256).toBe(catalogue);
  });

  it("deduplicates a repeated accepted page and quarantines a same-key/different-digest range conflict", async () => {
    const document = projectionDocument();
    const first = await commit(document, "source-cursor-secret-1");
    const repeated = await commit(document, "source-cursor-secret-2");
    expect(repeated.changed).toBe(false);
    expect((await pool.query("SELECT count(*)::int AS n FROM execution_durable_mirror_range_rows")).rows[0]?.n).toBe(1);
    const before = await repository.snapshot(workspaceId, "paper", profileId);
    const beforeJournal = await repository.journalAfter(
      workspaceId, "paper", profileId, first.projectionEpoch, 0, 10,
    );

    const conflictingRows = [{
      lineage: document.relations[rangeKey]!.items[0]!.lineage,
      fields: { ...document.relations[rangeKey]!.items[0]!.fields, equity: "100.26" },
    }];
    const changedDocument = projectionDocument({ strategyIds: ["alpha_2"] });
    const quarantinedReceipt = await repository.commit(changedDocument, commitInput("source-cursor-secret-3", {
      [rangeKey]: conflictingRows,
    }));
    expect(quarantinedReceipt).toMatchObject({
      outcome: "QUARANTINED",
      changed: false,
      reasonCode: "EDS09B_DURABLE_OBSERVATION_QUARANTINED",
      projectionEpoch: first.projectionEpoch,
      projectionSequence: first.projectionSequence + 1,
    });
    const after = await repository.snapshot(workspaceId, "paper", profileId);
    expect(after).toMatchObject({
      projectionEpoch: before?.projectionEpoch,
      projectionSequence: before?.projectionSequence,
      payloadDigest: before?.payloadDigest,
      sourceCursor: before?.sourceCursor,
    });
    expect(await repository.journalAfter(
      workspaceId, "paper", profileId, first.projectionEpoch, 0, 10,
    )).toEqual(beforeJournal);

    const range = await pool.query<{ fields: { equity: string } }>(
      `SELECT fields FROM execution_durable_mirror_range_rows
        WHERE workspace_id=$1 AND environment='paper' AND profile_id=$2 AND relation_key=$3 AND row_id='perf_1'`,
      [workspaceId, profileId, rangeKey],
    );
    expect(range.rows[0]?.fields.equity).toBe("100.25");
    const quarantined = await pool.query<{ batches: number; revisions: number; conflicts: number }>(
      `SELECT
         (SELECT count(*)::int FROM execution_durable_mirror_batches WHERE state='QUARANTINED') AS batches,
         (SELECT count(*)::int FROM execution_durable_mirror_revisions WHERE state='QUARANTINED') AS revisions,
         (SELECT count(*)::int FROM execution_durable_mirror_conflicts) AS conflicts`,
    );
    expect(quarantined.rows[0]).toEqual({ batches: 1, revisions: 1, conflicts: 1 });
    expect(await mirror.compareCurrentDocument({ document })).toEqual({ state: "MATCH", relation_keys: [] });
  });

  it("pins a partial current page to its one committed revision without mixing earlier entities", async () => {
    await commit(projectionDocument({ strategyIds: ["alpha_1", "alpha_2"] }), "source-cursor-secret-1");
    const partial = projectionDocument({ strategyIds: ["alpha_2"] });
    partial.relations[currentKey]!.completeness = "PARTIAL";
    await commit(partial, "source-cursor-secret-2");

    const page = await mirror.currentPage({
      workspaceId, environment: "paper", profileId, relationKey: currentKey, limit: 200,
    });
    expect(page.state).toBe("PARTIAL");
    expect(page.reason_code).toBe("EDS06_CURRENT_RELATION_PARTIAL");
    expect(page.revision?.projection_sequence).toBe(2);
    expect(page.rows.map((row) => row.fields.strategy_id)).toEqual(["alpha_2"]);
  });

  it("uses relation-bound signed keysets, keeps profiles isolated, and rolls back snapshot/cursor on a mirror fault", async () => {
    const document = projectionDocument({ strategyIds: ["alpha_1", "alpha_2"] });
    await commit(document, "source-cursor-secret-1");
    const first = await mirror.currentPage({
      workspaceId,
      environment: "paper",
      profileId,
      relationKey: currentKey,
      limit: 1,
    });
    expect(first.next_cursor).toBeTruthy();
    const second = await mirror.currentPage({
      workspaceId,
      environment: "paper",
      profileId,
      relationKey: currentKey,
      limit: 1,
      after: first.next_cursor,
    });
    expect(second.rows).toHaveLength(1);
    expect(second.rows[0]?.fields.strategy_id).toBe("alpha_2");
    const isolated = projectionDocument({ workspace: "ws_other", strategyIds: ["other_alpha"] });
    await repository.commit(isolated, commitInput("other-cursor"));
    expect((await mirror.currentPage({
      workspaceId: "ws_other", environment: "paper", profileId, relationKey: currentKey,
    })).rows[0]?.fields.strategy_id).toBe("other_alpha");
    await expect(mirror.currentPage({
      workspaceId: "ws_other",
      environment: "paper",
      profileId,
      relationKey: currentKey,
      limit: 1,
      after: first.next_cursor,
    })).rejects.toThrow(/Query cursor does not match/);

    const failing: DurableMirrorWriter = {
      commitAcceptedProjection: async () => { throw new Error("EDS06_TEST_MIRROR_FAULT"); },
    };
    const faultRepository = new ExecutionProfileProjectionRepository(pool, failing);
    const faultDocument = projectionDocument({ workspace: "ws_fault", strategyIds: ["fault_alpha"] });
    await expect(faultRepository.commit(faultDocument, commitInput("fault-cursor", {}, [{
      relationKey: rangeKey,
      sourceCursor: "raw-server-only-cursor",
    }]))).rejects.toThrow("EDS06_TEST_MIRROR_FAULT");
    expect(await faultRepository.snapshot("ws_fault", "paper", profileId)).toBeNull();
    expect((await pool.query(
      `SELECT count(*)::int AS n FROM execution_profile_relation_cursors WHERE workspace_id='ws_fault'`,
    )).rows[0]?.n).toBe(0);
  });

  it("deduplicates repeated conflict tuples and emits aggregate conflictSummary", async () => {
    const document = projectionDocument();
    await commit(document, "source-cursor-secret-1");

    const conflictingRows = [{
      lineage: document.relations[rangeKey]!.items[0]!.lineage,
      fields: { ...document.relations[rangeKey]!.items[0]!.fields, equity: "100.26" },
    }];
    const changed = projectionDocument({ strategyIds: ["alpha_2"] });

    const firstQuarantine = await repository.commit(changed, commitInput("source-cursor-secret-2", {
      [rangeKey]: conflictingRows,
    }));
    const secondQuarantine = await repository.commit(changed, commitInput("source-cursor-secret-3", {
      [rangeKey]: conflictingRows,
    }));

    expect(firstQuarantine).toMatchObject({
      outcome: "QUARANTINED",
      reasonCode: "EDS09B_DURABLE_OBSERVATION_QUARANTINED",
      conflictSummary: { total: 1, relations: { [rangeKey]: 1 } },
    });
    expect(secondQuarantine).toMatchObject({
      outcome: "QUARANTINED",
      reasonCode: "EDS09B_DURABLE_OBSERVATION_QUARANTINED",
      conflictSummary: { total: 1, relations: { [rangeKey]: 1 } },
    });

    const conflicts = await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM execution_durable_mirror_conflicts WHERE workspace_id=$1`,
      [workspaceId],
    );
    expect(conflicts.rows[0]?.n).toBe(1);
  });

  it("supports opt-in simulated rollback supersede on paper while keeping live and older timestamps strictly quarantined", async () => {
    const supersedeConfig = testConfig({
      FEATURE_EXECUTION_EDGE: "true",
      EXECUTION_EDGE_PRIVATE_KEY_FILE: "/run/secrets/test/delegation.pem",
      EXECUTION_EDGE_CA_FILE: "/run/secrets/test/ca.crt",
      EXECUTION_EDGE_CLIENT_CERT_FILE: "/run/secrets/test/client.crt",
      EXECUTION_EDGE_CLIENT_KEY_FILE: "/run/secrets/test/client.key",
      FEATURE_EXECUTION_CURRENT_SOURCE_PAPER: "true",
      EXECUTION_EDGE_PAPER_ORIGIN: "https://paper-edge.internal",
      EXECUTION_EDGE_PAPER_PROFILE_ID: profileId,
      EXECUTION_EDGE_PAPER_AUDIENCE: "portal-execution-edge-paper",
      FEATURE_EXECUTION_LOCAL_PROJECTION: "true",
      EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID: workspaceId,
      EXECUTION_LOCAL_PROJECTION_POLL_INTERVAL_MS: "15000",
      EXECUTION_LOCAL_PROJECTION_LEASE_TTL_MS: "120000",
      FEATURE_EXECUTION_DURABLE_MIRROR: "true",
      EXECUTION_DURABLE_MIRROR_SIMULATED_SUPERSEDE: "true",
    });
    const supersedeMirror = new ExecutionDurableMirrorRepository(supersedeConfig, pool);
    const supersedeRepo = new ExecutionProfileProjectionRepository(pool, supersedeMirror);

    const paperInitial = projectionDocument();
    await supersedeRepo.commit(paperInitial, commitInput("cursor-paper-1"));

    // Simulate TS Paper rollback with reused row_id `perf_1` and newer timestamp + value
    const paperRollbackDoc = projectionDocument({ strategyIds: ["alpha_1"] });
    paperRollbackDoc.relations[rangeKey]!.items[0]!.fields = {
      ...paperRollbackDoc.relations[rangeKey]!.items[0]!.fields,
      ts: "2026-09-05T09:00:00.000Z",
      equity: "105.00",
    };
    const supersededReceipt = await supersedeRepo.commit(paperRollbackDoc, {
      ...commitInput("cursor-paper-2"),
      receivedAt: new Date("2026-09-05T09:00:01.000Z"),
    });
    expect(supersededReceipt).toMatchObject({ outcome: "COMMITTED", changed: true });

    const updatedRange = await pool.query<{ fields: { equity: string }; ts: Date }>(
      `SELECT fields, ts FROM execution_durable_mirror_range_rows
        WHERE workspace_id=$1 AND environment='paper' AND profile_id=$2 AND relation_key=$3 AND row_id='perf_1'`,
      [workspaceId, profileId, rangeKey],
    );
    expect(updatedRange.rows[0]?.fields.equity).toBe("105.00");
    expect(updatedRange.rows[0]?.ts.toISOString()).toBe("2026-09-05T09:00:00.000Z");

    const paperConflicts = await pool.query<{ reason_code: string }>(
      `SELECT reason_code FROM execution_durable_mirror_conflicts
        WHERE workspace_id=$1 AND environment='paper' AND profile_id=$2`,
      [workspaceId, profileId],
    );
    expect(paperConflicts.rows).toEqual([{ reason_code: "EDS06_EXACT_RANGE_DIGEST_CONFLICT" }]);

    // Older timestamp rewrite on paper must still quarantine strictly
    const olderPaperDoc = projectionDocument({ strategyIds: ["alpha_1"] });
    olderPaperDoc.relations[rangeKey]!.items[0]!.fields = {
      ...olderPaperDoc.relations[rangeKey]!.items[0]!.fields,
      ts: "2026-09-05T08:30:00.000Z",
      equity: "99.00",
    };
    const olderReceipt = await supersedeRepo.commit(olderPaperDoc, {
      ...commitInput("cursor-paper-3"),
      receivedAt: new Date("2026-09-05T09:01:00.000Z"),
    });
    expect(olderReceipt).toMatchObject({
      outcome: "QUARANTINED",
      reasonCode: "EDS09B_DURABLE_OBSERVATION_QUARANTINED",
    });

    // Exact same (id, ts) payload mutation on paper must still quarantine strictly
    const samePairPaperDoc = projectionDocument({ strategyIds: ["alpha_1"] });
    samePairPaperDoc.relations[rangeKey]!.items[0]!.fields = {
      ...samePairPaperDoc.relations[rangeKey]!.items[0]!.fields,
      ts: "2026-09-05T09:00:00.000Z",
      equity: "106.00",
    };
    const samePairReceipt = await supersedeRepo.commit(samePairPaperDoc, {
      ...commitInput("cursor-paper-4"),
      receivedAt: new Date("2026-09-05T09:02:00.000Z"),
    });
    expect(samePairReceipt).toMatchObject({
      outcome: "QUARANTINED",
      reasonCode: "EDS09B_DURABLE_OBSERVATION_QUARANTINED",
    });
    const afterSamePairRange = await pool.query<{ fields: { equity: string } }>(
      `SELECT fields FROM execution_durable_mirror_range_rows
        WHERE workspace_id=$1 AND environment='paper' AND profile_id=$2 AND relation_key=$3 AND row_id='perf_1'`,
      [workspaceId, profileId, rangeKey],
    );
    expect(afterSamePairRange.rows[0]?.fields.equity).toBe("105.00");

    // Live environment must NEVER supersede even when the flag is enabled and ts is newer
    const liveInitial = projectionDocument();
    liveInitial.environment = "live";
    liveInitial.profile_id = "LIVE_BINANCE_USDM";
    for (const rel of Object.values(liveInitial.relations)) {
      for (const row of rel.items) row.lineage.profile_id = "LIVE_BINANCE_USDM";
    }
    await supersedeRepo.commit(liveInitial, {
      ...commitInput("cursor-live-1"),
      sourceEpoch: "manager-v2:LIVE_BINANCE_USDM:runtime.v1",
    });

    const liveConflictDoc = projectionDocument();
    liveConflictDoc.environment = "live";
    liveConflictDoc.profile_id = "LIVE_BINANCE_USDM";
    for (const rel of Object.values(liveConflictDoc.relations)) {
      for (const row of rel.items) row.lineage.profile_id = "LIVE_BINANCE_USDM";
    }
    liveConflictDoc.relations[rangeKey]!.items[0]!.fields = {
      ...liveConflictDoc.relations[rangeKey]!.items[0]!.fields,
      ts: "2026-09-05T10:00:00.000Z",
      equity: "200.00",
    };
    const liveReceipt = await supersedeRepo.commit(liveConflictDoc, {
      ...commitInput("cursor-live-2"),
      sourceEpoch: "manager-v2:LIVE_BINANCE_USDM:runtime.v1",
      receivedAt: new Date("2026-09-05T10:00:01.000Z"),
    });
    expect(liveReceipt).toMatchObject({
      outcome: "QUARANTINED",
      reasonCode: "EDS09B_DURABLE_OBSERVATION_QUARANTINED",
    });
    const untouchedLive = await pool.query<{ fields: { equity: string } }>(
      `SELECT fields FROM execution_durable_mirror_range_rows
        WHERE workspace_id=$1 AND environment='live' AND profile_id='LIVE_BINANCE_USDM' AND relation_key=$2 AND row_id='perf_1'`,
      [workspaceId, rangeKey],
    );
    expect(untouchedLive.rows[0]?.fields.equity).toBe("100.25");
  });

  it("prunes expired non-current observations while preserving current revision, referenced batches, and integrity", async () => {
    const oldDoc1 = projectionDocument({ strategyIds: ["alpha_1"] });
    await repository.commit(oldDoc1, {
      ...commitInput("cursor-old-1"),
      receivedAt: new Date("2026-09-01T08:00:00.000Z"),
    });
    const oldDoc2 = projectionDocument({ strategyIds: ["alpha_2"] });
    await repository.commit(oldDoc2, {
      ...commitInput("cursor-old-2"),
      receivedAt: new Date("2026-09-02T08:00:00.000Z"),
    });
    const currentDoc = projectionDocument({ strategyIds: ["alpha_3"] });
    await repository.commit(currentDoc, {
      ...commitInput("cursor-current"),
      receivedAt: new Date("2026-09-05T08:00:00.000Z"),
    });

    const beforeObs = await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM execution_durable_mirror_observations WHERE workspace_id=$1`,
      [workspaceId],
    );
    expect(beforeObs.rows[0]?.n).toBe(6);

    const pruned = await mirror.pruneExpiredAuditData(
      pool,
      { workspaceId, environment: "paper", profileId },
      new Date("2026-09-05T08:00:00.000Z"),
      true,
    );
    expect(pruned.observationsDeleted).toBe(4);
    expect(pruned.batchesDeleted).toBeGreaterThanOrEqual(1);

    const afterObs = await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM execution_durable_mirror_observations WHERE workspace_id=$1`,
      [workspaceId],
    );
    expect(afterObs.rows[0]?.n).toBe(2);

    const current = await mirror.currentPage({
      workspaceId, environment: "paper", profileId, relationKey: currentKey,
    });
    expect(current.state).toBe("AVAILABLE");
    expect(current.rows.map((row) => row.fields.strategy_id)).toEqual(["alpha_3"]);
    const range = await mirror.rangePage({
      workspaceId, environment: "paper", profileId, relationKey: rangeKey,
    });
    expect(range.state).toBe("AVAILABLE");
    expect(range.rows).toHaveLength(1);
    expect(await mirror.compareCurrentDocument({ document: currentDoc })).toEqual({ state: "MATCH", relation_keys: [] });
    expect((await mirror.integrity({ workspaceId, environment: "paper", profileId })).state).toBe("READY");
  });
});

async function commit(document: ProfileProjectionDocument, sourceCursor: string) {
  return repository.commit(document, commitInput(sourceCursor));
}

function commitInput(
  sourceCursor: string,
  retainedRangeRows: ProjectionCommitInput["retainedRangeRows"] = {},
  relationCursors: ProjectionCommitInput["relationCursors"] = [{ relationKey: rangeKey, sourceCursor: "raw-server-only-cursor" }],
): ProjectionCommitInput {
  return {
    sourceEpoch: "manager-v2:PAPER_BINANCE_USDM:runtime.v1",
    sourceCursor,
    sourceAsOf: new Date("2026-09-05T08:00:00.000Z"),
    receivedAt: new Date("2026-09-05T08:00:01.000Z"),
    completeness: "COMPLETE",
    retentionSeconds: 3600,
    maximumJournalEntries: 100,
    relationCursors,
    retainedRangeRows,
  };
}

function projectionDocument(input: {
  workspace?: string;
  strategyIds?: readonly string[];
} = {}): ProfileProjectionDocument {
  const workspace = input.workspace ?? workspaceId;
  const strategies = (input.strategyIds ?? ["alpha_1"]).map((strategyId) => ({
    lineage: {
      workspace_id: workspace,
      profile_id: profileId,
      source_contract_revision: "trading-system.portal-execution.manager-v2.runtime.v1",
    },
    fields: { strategy_id: strategyId, alpha_id: strategyId, name: strategyId, mode: "paper", active: true },
  }));
  const performance = {
    lineage: {
      workspace_id: workspace,
      profile_id: profileId,
      source_contract_revision: "trading-system.portal-execution.manager-v2.runtime.v1",
    },
    fields: {
      id: "perf_1",
      ts: "2026-09-05T08:00:00.000Z",
      strategy_id: "alpha_1",
      deployment_id: "dep_1",
      account_id: "acc_1",
      currency: "USDT",
      equity: "100.25",
    },
  };
  return {
    schema_version: "portal.execution.profile-projection.v1",
    workspace_id: workspace,
    environment: "paper",
    profile_id: profileId,
    source_contract_revision: "trading-system.portal-execution.manager-v2.runtime.v1",
    relations: {
      [currentKey]: {
        source_id: "manager.strategies",
        relation: "strategies",
        availability: "AVAILABLE",
        reason_code: null,
        as_of: "2026-09-05T08:00:00.000Z",
        freshness: "FRESH",
        completeness: "COMPLETE",
        items: strategies,
      },
      [rangeKey]: {
        source_id: "manager.performance",
        relation: "performance_snapshots",
        availability: "AVAILABLE",
        reason_code: null,
        as_of: "2026-09-05T08:00:00.000Z",
        freshness: "FRESH",
        completeness: "COMPLETE",
        items: [performance],
      },
    },
  };
}

function cataloguedProjectionDocument(catalogue: string): ProfileProjectionDocument {
  const document = projectionDocument();
  document.source_catalogue_sha256 = catalogue;
  for (const relation of Object.values(document.relations)) {
    relation.source_catalogue_sha256 = catalogue;
    for (const row of relation.items) row.lineage.source_catalogue_sha256 = catalogue;
  }
  return document;
}
