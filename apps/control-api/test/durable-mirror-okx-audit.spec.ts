/**
 * EX-2 / EDS-06 & EDS-07 Paper OKX (`PAPER_OKX_SWAP`) reader resolution fixes + read-only Durable Mirror audit tests.
 * Uses unit mocks / fake Pool clients (no Docker/PostgreSQL daemon required).
 */
import type { Pool, PoolClient } from "pg";
import { describe, expect, it, vi } from "vitest";
import type { ControlApiConfig } from "../src/config";
import type { AuthSession, PortalUser } from "../src/domain";
import { auditDurableMirrorScope } from "../src/execution/durable-mirror-audit";
import { ExecutionDurableMirrorIntegrityController } from "../src/execution/durable-mirror-integrity.controller";
import { durableMirrorKnownRelationKeys, entityKeyFor, type ExecutionDurableMirrorRepository } from "../src/execution/durable-mirror.repository";
import type { ExecutionDurableFinancialRepository } from "../src/execution/durable-financial.repository";
import { ExecutionFinancialChartController } from "../src/execution/financial-chart.controller";
import { ExecutionFinancialChartService } from "../src/execution/financial-chart.service";
import type { ExecutionFinancialQueryCursorRepository } from "../src/execution/financial-query-cursor.repository";
import { LocalQueryAnalyticsService } from "../src/execution/local-query-analytics.service";
import { Portfolio360LocalService } from "../src/execution/portfolio360-local.service";
import { ExecutionProfileHistoryService } from "../src/execution/profile-history.service";
import { profileProjectionCatalog } from "../src/execution/profile-projection.catalog";
import type { ExecutionProfileProjectionRepository } from "../src/execution/profile-projection.repository";
import { ExecutionScopedRuntimeManifestService } from "../src/execution/scoped-runtime-manifest.service";
import { ManagerModelService } from "../src/execution-v2/manager-model.service";
import { ManagerSeriesService } from "../src/execution-v2/manager-series.service";
import type { ExecutionReadScopes } from "../src/execution-v2/read-scope";
import type { WorkspacesRepository } from "../src/repos/workspaces";
import { testConfig } from "./harness";

const WORKSPACE_ID = "ws_okx_audit";
const SOURCE_WS = "ws_okx_source";

function okxConfig(over: Partial<ControlApiConfig> = {}): ControlApiConfig {
  return testConfig({
    FEATURE_EXECUTION_EDGE: "true",
    EXECUTION_EDGE_PRIVATE_KEY_FILE: "/run/secrets/test/delegation.pem",
    EXECUTION_EDGE_CA_FILE: "/run/secrets/test/ca.crt",
    EXECUTION_EDGE_CLIENT_CERT_FILE: "/run/secrets/test/client.crt",
    EXECUTION_EDGE_CLIENT_KEY_FILE: "/run/secrets/test/client.key",
    FEATURE_EXECUTION_LOCAL_PROJECTION: "true",
    EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID: WORKSPACE_ID,
    EXECUTION_LOCAL_PROJECTION_STALE_CEILING_MS: "300000",
    FEATURE_EXECUTION_CURRENT_SOURCE_PAPER: "false",
    EXECUTION_EDGE_PAPER_PROFILE_ID: "PAPER_BINANCE_USDM",
    FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_OKX: "true",
    EXECUTION_EDGE_PAPER_OKX_PROFILE_ID: "PAPER_OKX_SWAP",
    EXECUTION_EDGE_PAPER_OKX_ORIGIN: "https://okx-paper-edge.internal",
    EXECUTION_EDGE_PAPER_OKX_AUDIENCE: "portal-execution-edge-paper-okx",
    FEATURE_EXECUTION_DURABLE_MIRROR: "true",
    FEATURE_EXECUTION_DURABLE_MIRROR_READS: "true",
    ...over,
  });
}

function principal() {
  return {
    user: { userId: "user_1", username: "bobby", displayName: "Bobby", role: "ADMIN" } as PortalUser,
    session: { sessionId: "sess_1", tokenHash: "hash", expiresAt: new Date(Date.now() + 60_000) } as unknown as AuthSession,
    workspaceId: WORKSPACE_ID,
  };
}

describe("EX-2 PAPER_OKX_SWAP Durable Mirror reader resolution", () => {
  it("ExecutionFinancialChartService resolves PAPER_OKX_SWAP for paper equity-chart & risk-decisions", async () => {
    const cfg = okxConfig();
    const series = vi.fn(async () => ({
      state: "EMPTY" as const,
      reasonCode: null,
      revision: {
        readModelRevision: "rev_1",
        projectionEpoch: "ep_1",
        projectionSequence: 1,
        payloadDigest: `sha256:${"a".repeat(64)}`,
        sourceCatalogueSha256: null,
      },
      observation: {
        availability: "AVAILABLE" as const,
        completeness: "COMPLETE" as const,
        freshness: "FRESH" as const,
        asOf: new Date("2026-11-29T00:00:00Z"),
        receivedAt: new Date("2026-11-29T00:00:01Z"),
      },
      sourceRows: "0",
      numericRows: "0",
      rejectedRows: "0",
      seriesCount: "0",
      oldestAvailableAt: null,
      newestAvailableAt: null,
      points: [],
      downsample: null,
    }));
    const revision = vi.fn(async () => null);
    const authorize = vi.fn(async () => ({ mode: "LEGACY_COMPATIBILITY" as const }));
    const deliver = vi.fn(async (_scope: unknown, fn: () => Promise<unknown>) => fn());
    const chartService = new ExecutionFinancialChartService(
      cfg,
      { revision, series } as unknown as ExecutionDurableFinancialRepository,
      {} as unknown as ExecutionDurableMirrorRepository,
      {} as unknown as ExecutionFinancialQueryCursorRepository,
      { authorize, deliver } as unknown as ExecutionReadScopes,
    );

    const out = await chartService.chart(principal(), {
      environment: "paper",
      subject: { kind: "account", id: "acc_okx_1" },
      metric: "equity",
      fromMs: null,
      toMs: null,
      viewportPx: 640,
      includeBenchmark: false,
    });
    expect(out.profile_id).toBe("PAPER_OKX_SWAP");
    expect(revision).toHaveBeenCalledWith(expect.objectContaining({ profileId: "PAPER_OKX_SWAP" }));
    expect(authorize).toHaveBeenCalledWith(
      expect.anything(),
      { environment: "paper", profileId: "PAPER_OKX_SWAP" },
      expect.anything(),
    );
    expect(series).toHaveBeenCalledWith(expect.objectContaining({ profileId: "PAPER_OKX_SWAP" }));
  });

  it("ExecutionProfileHistoryService resolves PAPER_OKX_SWAP in readAuthorized", async () => {
    const cfg = okxConfig();
    const snapshotMetadata = vi.fn(async () => null);
    const readTimeSeriesHistory = vi.fn(async () => ({ rows: [], hasMore: false }));
    const historyPageCoverage = vi.fn(async () => ({ rowCount: 0, oldestTs: null, newestTs: null }));
    const authorize = vi.fn(async () => ({ mode: "LEGACY_COMPATIBILITY" as const }));
    const deliver = vi.fn(async (_scope: unknown, fn: () => Promise<unknown>) => fn());
    const svc = new ExecutionProfileHistoryService(
      cfg,
      {
        snapshotMetadata,
        timeSeriesHistory: readTimeSeriesHistory,
        timeSeriesHistoryCoverage: historyPageCoverage,
      } as unknown as ExecutionProfileProjectionRepository,
      { authorize, deliver } as unknown as ExecutionReadScopes,
    );

    const res = await svc.readAuthorized(principal(), "paper", "manager.performance:account_equity_snapshots", {});
    expect(res.profile_id).toBe("PAPER_OKX_SWAP");
    expect(snapshotMetadata).toHaveBeenCalledWith(WORKSPACE_ID, "paper", "PAPER_OKX_SWAP");
    expect(authorize).toHaveBeenCalledWith(
      expect.anything(),
      { environment: "paper", profileId: "PAPER_OKX_SWAP" },
      expect.anything(),
    );
  });

  it("ExecutionDurableMirrorIntegrityController defaults paper to PAPER_OKX_SWAP and supports explicit profile_id", async () => {
    const cfg = okxConfig();
    const integrity = vi.fn(async (scope: { profileId: string }) => ({
      state: "READY" as const,
      reason_code: null,
      measured_revision: `rev_${scope.profileId}`,
      measured_at_ms: 1700000000000,
      read_at_ms: 1700000001000,
      gap_findings: 0,
      conflict_findings: 0,
      total_findings: 0,
      findings: [],
    }));
    const controller = new ExecutionDurableMirrorIntegrityController(
      { integrity } as unknown as ExecutionDurableMirrorRepository,
      { canReadExecution: async () => true } as unknown as WorkspacesRepository,
      cfg,
      { selectionMode: async () => "LEGACY_COMPATIBILITY" } as unknown as ExecutionReadScopes,
    );

    const req = {
      portalUser: principal().user,
      portalWorkspaceId: WORKSPACE_ID,
      portalSession: principal().session,
    } as never;

    await controller.integrity(req, { environment: "paper" });
    expect(integrity).toHaveBeenLastCalledWith({ workspaceId: WORKSPACE_ID, environment: "paper", profileId: "PAPER_OKX_SWAP" });

    await controller.integrity(req, { environment: "paper", profile_id: "PAPER_BINANCE_USDM" });
    expect(integrity).toHaveBeenLastCalledWith({ workspaceId: WORKSPACE_ID, environment: "paper", profileId: "PAPER_BINANCE_USDM" });

    const unconfigured = await controller.integrity(req, { environment: "paper", profile_id: "PAPER_DNSE_VNM" });
    expect(unconfigured).toMatchObject({ state: "UNAVAILABLE", reason_code: "EDS06_MIRROR_PROFILE_NOT_CONFIGURED" });
  });

  it("ExecutionScopedRuntimeManifestService resolves PAPER_OKX_SWAP even when PAPER_BINANCE_USDM flag is false", async () => {
    const cfg = okxConfig({ EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID: SOURCE_WS });
    const snapshotMetadata = vi.fn(async () => ({
      lastSuccessfulRefreshAt: new Date(Date.now() - 1_000),
      payloadDigest: `sha256:${"a".repeat(64)}`,
      projectionEpoch: "ep_1",
      projectionSequence: 1,
      sourceCatalogueSha256: null,
    }));
    const refreshHealthObservation = vi.fn(async () => ({ state: "HEALTHY" as const, reasonCode: null }));
    const integrity = vi.fn(async () => ({
      state: "READY" as const,
      reason_code: null,
      measured_revision: "11111111-1111-1111-1111-111111111111",
      measured_at_ms: Date.now() - 1_000,
      read_at_ms: Date.now(),
      gap_findings: 0,
      conflict_findings: 0,
      total_findings: 0,
      findings: [],
    }));
    const scopes = {
      coreSelectionMode: vi.fn(async () => "SCOPED_V2" as const),
      selectionMode: vi.fn(async () => "SCOPED_V2" as const),
      authorizeTechnicalProfile: vi.fn(async (_p: unknown, b: unknown) => ({ mode: "SCOPED_V2", binding: b })),
      deliver: vi.fn(async (_s: unknown, fn: () => Promise<unknown>) => fn()),
    } as unknown as ExecutionReadScopes;

    const svc = new ExecutionScopedRuntimeManifestService(
      cfg,
      scopes,
      { canReadExecution: async () => true } as unknown as WorkspacesRepository,
      { snapshotMetadata, refreshHealthObservation } as unknown as ExecutionProfileProjectionRepository,
      { integrity } as unknown as ExecutionDurableMirrorRepository,
    );

    const out = await svc.manifest(principal(), "paper");
    expect(out.local_projection.profiles).toEqual([
      expect.objectContaining({ environment: "paper", profile_id: "PAPER_OKX_SWAP", state: "HEALTHY", health: "OBSERVED" }),
    ]);
    expect(out.durable_mirror[0]).toMatchObject({ environment: "paper", profile_id: "PAPER_OKX_SWAP", state: "READY" });
    expect(snapshotMetadata).toHaveBeenCalledWith(SOURCE_WS, "paper", "PAPER_OKX_SWAP");
    expect(integrity).toHaveBeenCalledWith({ workspaceId: SOURCE_WS, environment: "paper", profileId: "PAPER_OKX_SWAP" });
  });
});

describe("EX-2 auditDurableMirrorScope (read-only completeness & freshness verdict)", () => {
  const NOW_MS = Date.parse("2026-11-29T03:00:00.000Z");

  function mockPool(handlers: {
    revRows?: unknown[];
    snapRows?: unknown[];
    obsRows?: unknown[];
    legacyRows?: unknown[];
    mirrorRows?: unknown[];
    gapRows?: unknown[];
    conflictRows?: unknown[];
  }) {
    const queries: string[] = [];
    const client: Pick<PoolClient, "query" | "release"> = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.startsWith("BEGIN") || sql === "ROLLBACK") return { rows: [] } as never;
        if (sql.includes("FROM execution_durable_mirror_revisions r")) return { rows: handlers.revRows ?? [] } as never;
        if (sql.includes("FROM execution_profile_projection_snapshots")) return { rows: handlers.snapRows ?? [] } as never;
        if (sql.includes("FROM execution_durable_mirror_observations")) return { rows: handlers.obsRows ?? [] } as never;
        if (sql.includes("FROM execution_timeseries_history")) return { rows: handlers.legacyRows ?? [] } as never;
        if (sql.includes("FROM execution_durable_mirror_range_rows")) return { rows: handlers.mirrorRows ?? [] } as never;
        if (sql.includes("FROM execution_durable_mirror_gaps")) return { rows: handlers.gapRows ?? [] } as never;
        if (sql.includes("FROM execution_durable_mirror_conflicts")) return { rows: handlers.conflictRows ?? [] } as never;
        return { rows: [] } as never;
      }) as never,
      release: vi.fn(),
    };
    const pool: Pick<Pool, "connect"> = {
      connect: vi.fn(async () => client as PoolClient),
    };
    return { pool, queries, client };
  }

  it("reports NO_GO blockers when mirror write is disabled, never measured, lagged, stale, or has integrity findings", async () => {
    const cfg = okxConfig({ FEATURE_EXECUTION_DURABLE_MIRROR: "false", FEATURE_EXECUTION_DURABLE_MIRROR_READS: "false" });
    const { pool, queries } = mockPool({
      legacyRows: [{
        relation_key: "manager.fills:fills",
        row_count: "200",
        oldest_ts: "2026-11-20T00:00:00Z",
        newest_ts: "2026-11-29T02:55:00Z",
      }],
      mirrorRows: [{
        relation_key: "manager.fills:fills",
        row_count: "50",
        oldest_ts: "2026-11-20T00:00:00Z",
        newest_ts: "2026-11-28T00:00:00Z",
      }],
      gapRows: [{
        relation_key: "manager.fills:fills",
        reason_code: "EDS06_RANGE_ROW_ID_MISSING",
        findings: "2",
        current_batch_findings: "1",
        first_detected_at: new Date("2026-11-29T02:00:00Z"),
        last_detected_at: new Date("2026-11-29T02:55:00Z"),
      }],
    });

    const report = await auditDurableMirrorScope(pool, cfg, {
      workspaceId: WORKSPACE_ID,
      environment: "paper",
      profileId: "PAPER_OKX_SWAP",
      nowMs: NOW_MS,
    });

    expect(queries[0]).toBe("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    expect(queries.at(-1)).toBe("ROLLBACK");
    expect(report.read_only).toBe(true);
    expect(report.durable_mirror_mode).toBe("LEGACY_ONLY");
    expect(report.verdict).toBe("NO_GO");
    expect(report.blocking_reasons).toEqual([
      "MIRROR_WRITE_DISABLED",
      "MIRROR_NEVER_MEASURED",
      "RANGE_LAG_BEHIND_LEGACY",
      "INTEGRITY_GAPS_OR_CONFLICTS_PRESENT",
      "REQUIRED_RELATIONS_MISSING",
    ]);
    expect(report.integrity).toEqual({
      gap_findings_total: 2,
      current_batch_gap_findings_total: 1,
      historical_gap_findings_total: 1,
      conflict_findings_total: 0,
      current_batch_conflict_findings_total: 0,
      findings: [{
        kind: "GAP",
        relation_key: "manager.fills:fills",
        reason_code: "EDS06_RANGE_ROW_ID_MISSING",
        findings: 2,
        current_batch_findings: 1,
        first_detected_at: "2026-11-29T02:00:00.000Z",
        last_detected_at: "2026-11-29T02:55:00.000Z",
      }],
    });
  });

  it("reports GO_READY_FOR_MIRROR_READS when revision is fresh, matches snapshot, covers catalog, zero lag, and zero findings", async () => {
    const cfg = okxConfig({ FEATURE_EXECUTION_DURABLE_MIRROR: "true", FEATURE_EXECUTION_DURABLE_MIRROR_READS: "false" });
    const digest = `sha256:${"b".repeat(64)}`;
    const epoch = "22222222-2222-2222-2222-222222222222";
    const { pool } = mockPool({
      revRows: [{
        read_model_revision: "11111111-1111-1111-1111-111111111111",
        batch_id: "33333333-3333-3333-3333-333333333333",
        projection_epoch: epoch,
        projection_sequence: "42",
        payload_digest: digest,
        received_at: new Date(NOW_MS - 5_000),
        source_as_of: new Date(NOW_MS - 6_000),
      }],
      snapRows: [{
        payload_digest: digest,
        projection_epoch: epoch,
        projection_sequence: "42",
        last_successful_refresh_at: new Date(NOW_MS - 5_000),
      }],
      obsRows: [...new Set(profileProjectionCatalog("paper").map((b) => `${b.sourceId}:${b.relation}`))]
        .sort()
        .map((k) => ({
          relation_key: k,
          availability: "AVAILABLE",
          completeness: "COMPLETE",
          freshness: "FRESH",
          reason_code: null,
          as_of: new Date(NOW_MS - 6_000),
          item_count: 10,
        })),
      legacyRows: [{
        relation_key: "manager.performance:account_equity_snapshots",
        row_count: "7555",
        oldest_ts: "2026-11-16T04:42:00Z",
        newest_ts: "2026-11-29T02:59:00Z",
      }],
      mirrorRows: [{
        relation_key: "manager.performance:account_equity_snapshots",
        row_count: "7555",
        oldest_ts: "2026-11-16T04:42:00Z",
        newest_ts: "2026-11-29T02:59:00Z",
      }],
    });

    const report = await auditDurableMirrorScope(pool, cfg, {
      workspaceId: WORKSPACE_ID,
      environment: "paper",
      profileId: "PAPER_OKX_SWAP",
      nowMs: NOW_MS,
    });
    expect(report.verdict).toBe("GO_READY_FOR_MIRROR_READS");
    expect(report.blocking_reasons).toEqual([]);
    expect(report.current_revision?.stale).toBe(false);
    expect(report.snapshot_parity.matches_current_revision).toBe(true);
    expect(report.catalog_coverage.missing_relation_keys).toEqual([]);
  });

  it("flags MIRROR_REVISION_STALE and SNAPSHOT_MIRROR_MISMATCH accurately", async () => {
    const cfg = okxConfig({ FEATURE_EXECUTION_DURABLE_MIRROR: "true", FEATURE_EXECUTION_DURABLE_MIRROR_READS: "false" });
    const { pool } = mockPool({
      revRows: [{
        read_model_revision: "11111111-1111-1111-1111-111111111111",
        batch_id: "33333333-3333-3333-3333-333333333333",
        projection_epoch: "22222222-2222-2222-2222-222222222222",
        projection_sequence: "1",
        payload_digest: `sha256:${"c".repeat(64)}`,
        received_at: new Date(NOW_MS - 900_000),
        source_as_of: null,
      }],
      snapRows: [{
        payload_digest: `sha256:${"d".repeat(64)}`,
        projection_epoch: "22222222-2222-2222-2222-222222222222",
        projection_sequence: "2",
        last_successful_refresh_at: new Date(NOW_MS - 5_000),
      }],
      obsRows: [],
    });

    const report = await auditDurableMirrorScope(pool, cfg, {
      workspaceId: WORKSPACE_ID,
      environment: "paper",
      profileId: "PAPER_OKX_SWAP",
      nowMs: NOW_MS,
    });
    expect(report.verdict).toBe("NO_GO");
    expect(report.blocking_reasons).toContain("MIRROR_REVISION_STALE");
    expect(report.blocking_reasons).toContain("SNAPSHOT_MIRROR_MISMATCH");
    expect(report.blocking_reasons).toContain("REQUIRED_RELATIONS_MISSING");
  });

  it("allows GO_READY_FOR_MIRROR_READS when only historical gaps exist while failing closed NO_GO on current-batch gaps or conflicts", async () => {
    const cfg = okxConfig({ FEATURE_EXECUTION_DURABLE_MIRROR: "true", FEATURE_EXECUTION_DURABLE_MIRROR_READS: "false" });
    const digest = `sha256:${"e".repeat(64)}`;
    const epoch = "22222222-2222-2222-2222-222222222222";
    const baseHealthy = {
      revRows: [{
        read_model_revision: "11111111-1111-1111-1111-111111111111",
        batch_id: "33333333-3333-3333-3333-333333333333",
        projection_epoch: epoch,
        projection_sequence: "4272",
        payload_digest: digest,
        received_at: new Date(NOW_MS - 1_000),
        source_as_of: new Date(NOW_MS - 2_000),
      }],
      snapRows: [{
        payload_digest: digest,
        projection_epoch: epoch,
        projection_sequence: "4272",
        last_successful_refresh_at: new Date(NOW_MS - 1_000),
      }],
      obsRows: [...new Set(profileProjectionCatalog("paper").map((b) => `${b.sourceId}:${b.relation}`))]
        .sort()
        .map((k) => ({
          relation_key: k,
          availability: "AVAILABLE",
          completeness: "COMPLETE",
          freshness: "FRESH",
          reason_code: null,
          as_of: new Date(NOW_MS - 2_000),
          item_count: 1,
        })),
    };

    const { pool: historicalPool } = mockPool({
      ...baseHealthy,
      gapRows: [{
        relation_key: "manager.current.risk-profiles:risk_profiles",
        reason_code: "EDS06_CURRENT_ENTITY_KEY_MISSING",
        findings: "32263",
        current_batch_findings: "0",
        first_detected_at: new Date("2026-11-26T00:00:00Z"),
        last_detected_at: new Date("2026-11-29T08:37:00Z"),
      }],
    });

    const historicalReport = await auditDurableMirrorScope(historicalPool, cfg, {
      workspaceId: WORKSPACE_ID,
      environment: "paper",
      profileId: "PAPER_OKX_SWAP",
      nowMs: NOW_MS,
    });
    expect(historicalReport.verdict).toBe("GO_READY_FOR_MIRROR_READS");
    expect(historicalReport.blocking_reasons).toEqual([]);
    expect(historicalReport.integrity.gap_findings_total).toBe(32263);
    expect(historicalReport.integrity.current_batch_gap_findings_total).toBe(0);
    expect(historicalReport.integrity.historical_gap_findings_total).toBe(32263);
    expect(historicalReport.integrity.findings[0]).toEqual({
      kind: "GAP",
      relation_key: "manager.current.risk-profiles:risk_profiles",
      reason_code: "EDS06_CURRENT_ENTITY_KEY_MISSING",
      findings: 32263,
      current_batch_findings: 0,
      first_detected_at: "2026-11-26T00:00:00.000Z",
      last_detected_at: "2026-11-29T08:37:00.000Z",
    });

    const { pool: currentGapPool } = mockPool({
      ...baseHealthy,
      gapRows: [{
        relation_key: "manager.current.risk-profiles:risk_profiles",
        reason_code: "EDS06_CURRENT_ENTITY_KEY_MISSING",
        findings: "32264",
        current_batch_findings: "1",
        first_detected_at: new Date("2026-11-26T00:00:00Z"),
        last_detected_at: new Date("2026-11-29T09:00:00Z"),
      }],
    });
    const currentGapReport = await auditDurableMirrorScope(currentGapPool, cfg, {
      workspaceId: WORKSPACE_ID,
      environment: "paper",
      profileId: "PAPER_OKX_SWAP",
      nowMs: NOW_MS,
    });
    expect(currentGapReport.verdict).toBe("NO_GO");
    expect(currentGapReport.blocking_reasons).toEqual(["INTEGRITY_GAPS_OR_CONFLICTS_PRESENT"]);
    expect(currentGapReport.integrity.current_batch_gap_findings_total).toBe(1);

    const { pool: conflictPool } = mockPool({
      ...baseHealthy,
      conflictRows: [{
        relation_key: "manager.fills:fills",
        reason_code: "EDS06_RANGE_DIGEST_CONFLICT",
        findings: "1",
        current_batch_findings: "0",
        first_detected_at: new Date("2026-11-29T01:00:00Z"),
        last_detected_at: new Date("2026-11-29T01:00:00Z"),
      }],
    });
    const conflictReport = await auditDurableMirrorScope(conflictPool, cfg, {
      workspaceId: WORKSPACE_ID,
      environment: "paper",
      profileId: "PAPER_OKX_SWAP",
      nowMs: NOW_MS,
    });
    expect(conflictReport.verdict).toBe("NO_GO");
    expect(conflictReport.blocking_reasons).toEqual(["INTEGRITY_GAPS_OR_CONFLICTS_PRESENT"]);
  });
});

describe("EX-2B catalog mirror key completeness & full PAPER_OKX_SWAP profile sync", () => {
  it("covers every relation in paper, sandbox, and live projection catalogs inside Durable Mirror key tables", () => {
    const known = new Set(durableMirrorKnownRelationKeys());
    for (const env of ["paper", "sandbox", "live"] as const) {
      for (const binding of profileProjectionCatalog(env)) {
        const key = `${binding.sourceId}:${binding.relation}`;
        expect(known.has(key), `${env} missing mirror key for ${key}`).toBe(true);
      }
    }
  });

  it("derives entityKeyFor risk_profiles with empty default instrument_id and refuses missing required dimensions", () => {
    const kNull = entityKeyFor("manager.current.risk-profiles:risk_profiles", {
      strategy_id: "strat_okx_1",
      mode: "paper",
      venue: "okx",
      instrument_id: null,
    });
    const kDefault = entityKeyFor("manager.current.risk-profiles:risk_profiles", {
      strategy_id: "strat_okx_1",
      mode: "paper",
      venue: "okx",
      instrument_id: "",
    });
    const kStringNull = entityKeyFor("manager.current.risk-profiles:risk_profiles", {
      strategy_id: "strat_okx_1",
      mode: "paper",
      venue: "okx",
      instrument_id: "null",
    });
    const kInstrument = entityKeyFor("manager.current.risk-profiles:risk_profiles", {
      strategy_id: "strat_okx_1",
      mode: "paper",
      venue: "okx",
      instrument_id: "BTC-USDT-SWAP",
    });
    expect(kNull).toBe('["strat_okx_1","paper","okx",null]');
    expect(kDefault).toBe('["strat_okx_1","paper","okx",""]');
    expect(kStringNull).toBe('["strat_okx_1","paper","okx","null"]');
    expect(kInstrument).toBe('["strat_okx_1","paper","okx","BTC-USDT-SWAP"]');
    expect(new Set([kNull, kDefault, kStringNull, kInstrument]).size).toBe(4);
    expect(entityKeyFor("manager.current.risk-profiles:risk_profiles", {
      strategy_id: "strat_okx_1",
      mode: "paper",
      venue: "okx",
    })).toBeNull();
    expect(entityKeyFor("manager.current.risk-profiles:risk_profiles", {
      strategy_id: "strat_okx_1",
      mode: "paper",
      venue: "okx",
      instrument_id: 123 as never,
    })).toBeNull();
    expect(entityKeyFor("manager.current.risk-profiles:risk_profiles", {
      strategy_id: "",
      mode: "paper",
      venue: "okx",
      instrument_id: null,
    })).toBeNull();
  });

  it("LocalQueryAnalyticsService and Portfolio360LocalService resolve PAPER_OKX_SWAP for paper reads", async () => {
    const cfg = okxConfig({
      FEATURE_EXECUTION_CURRENT_SOURCE_PAPER: "true",
      EXECUTION_EDGE_PAPER_ORIGIN: "https://paper-edge.internal",
      EXECUTION_EDGE_PAPER_AUDIENCE: "portal-execution-edge-paper",
    });
    const fakeSnapshot = {
      projectionEpoch: "ep_okx",
      projectionSequence: 9,
      payloadDigest: `sha256:${"a".repeat(64)}`,
      sourceAsOf: new Date(),
      receivedAt: new Date(),
      lastSuccessfulRefreshAt: new Date(),
      completeness: "COMPLETE" as const,
      sourceCatalogueSha256: null,
      document: {
        relations: {
          "manager.portfolios:portfolios": {
            source_id: "manager.portfolios",
            relation: "portfolios",
            availability: "AVAILABLE" as const,
            completeness: "COMPLETE" as const,
            freshness: "FRESH" as const,
            reason_code: null,
            as_of: new Date().toISOString(),
            items: [{ fields: { portfolio_id: "port_okx_1" } }],
          },
          "manager.deployments:strategy_deployments": {
            source_id: "manager.deployments",
            relation: "strategy_deployments",
            availability: "AVAILABLE" as const,
            completeness: "COMPLETE" as const,
            freshness: "FRESH" as const,
            reason_code: null,
            as_of: new Date().toISOString(),
            items: [{ fields: { portfolio_id: "port_okx_1", strategy_id: "strat_okx_1", deployment_id: "dep_okx_1", account_id: "acc_okx_1" } }],
          },
        },
      },
    };
    const snapshot = vi.fn(async () => fakeSnapshot);
    const portfolioEquityStandings = vi.fn(async () => []);
    const analytics = new LocalQueryAnalyticsService(
      cfg,
      { snapshot, portfolioEquityStandings } as unknown as ExecutionProfileProjectionRepository,
    );
    const p360 = new Portfolio360LocalService(
      analytics,
      cfg,
      { snapshot, portfolioEquityStandings } as unknown as ExecutionProfileProjectionRepository,
    );

    const out = await p360.crossEquity(principal(), "port_okx_1", "paper");
    expect((out.analytics as { panel_state: string }).panel_state).toBe("empty");
    expect(snapshot).toHaveBeenCalledWith(WORKSPACE_ID, "paper", "PAPER_OKX_SWAP");
    expect(portfolioEquityStandings).toHaveBeenCalledWith(
      WORKSPACE_ID,
      "paper",
      "PAPER_OKX_SWAP",
      "manager.performance:portfolio_equity_snapshots",
      undefined,
    );
  });

  it("ManagerModelService and ManagerSeriesService default paper reads to PAPER_OKX_SWAP", () => {
    const cfg = okxConfig();
    const nativeAccount = { scopes: { hasNativeCurrentRelations: () => true } };
    const scopes = {} as ExecutionReadScopes;
    const pool = {} as Pool;
    const modelSvc = new ManagerModelService(pool, scopes, cfg, undefined, nativeAccount as never);
    const seriesSvc = new ManagerSeriesService(pool, scopes, cfg, undefined, nativeAccount as never);

    expect(modelSvc.shouldUseNativeCurrent(principal(), { environment: "paper" })).toBe(true);
    expect(modelSvc.shouldUseNativeCurrent(principal(), { environment: "paper", profile_id: "PAPER_OKX_SWAP" })).toBe(true);
    expect(seriesSvc.shouldUseNativeCurrent(principal(), {
      environment: "paper",
      metric: "NAV",
      subjects: [{ subject_type: "FUND" }],
      window: "7D",
    })).toBe(true);
    expect(seriesSvc.shouldUseNativeCurrent(principal(), {
      environment: "paper",
      profile_id: "PAPER_OKX_SWAP",
      metric: "NAV",
      subjects: [{ subject_type: "FUND" }],
      window: "7D",
    })).toBe(true);
  });

  it("ExecutionFinancialChartController and Service accept allow-listed profile_id=PAPER_OKX_SWAP and refuse unlisted profiles with 400", async () => {
    const cfg = okxConfig({
      FEATURE_EXECUTION_CURRENT_SOURCE_PAPER: "true",
      EXECUTION_EDGE_PAPER_ORIGIN: "https://paper-edge.internal",
      EXECUTION_EDGE_PAPER_AUDIENCE: "portal-execution-edge-paper",
      EXECUTION_PAPER_READ_PROFILE_ID: "PAPER_BINANCE_USDM",
      EXECUTION_PAPER_READ_ALLOWED_PROFILE_IDS: ["PAPER_OKX_SWAP"],
    });
    const series = vi.fn(async () => ({
      state: "EMPTY" as const,
      reasonCode: null,
      revision: {
        readModelRevision: "rev_okx_1",
        projectionEpoch: "ep_okx_1",
        projectionSequence: 2,
        payloadDigest: `sha256:${"b".repeat(64)}`,
        sourceCatalogueSha256: null,
      },
      observation: {
        availability: "AVAILABLE" as const,
        completeness: "COMPLETE" as const,
        freshness: "FRESH" as const,
        asOf: new Date("2026-11-29T00:00:00Z"),
        receivedAt: new Date("2026-11-29T00:00:01Z"),
      },
      sourceRows: "0",
      numericRows: "0",
      rejectedRows: "0",
      seriesCount: "0",
      oldestAvailableAt: null,
      newestAvailableAt: null,
      points: [],
      downsample: null,
    }));
    const chartService = new ExecutionFinancialChartService(
      cfg,
      { revision: vi.fn(async () => null), series } as unknown as ExecutionDurableFinancialRepository,
      {} as unknown as ExecutionDurableMirrorRepository,
      {} as unknown as ExecutionFinancialQueryCursorRepository,
    );
    const controller = new ExecutionFinancialChartController(
      chartService,
      { canReadExecution: async () => true } as unknown as WorkspacesRepository,
      cfg,
    );
    const req = {
      portalUser: principal().user,
      portalWorkspaceId: WORKSPACE_ID,
      portalSession: principal().session,
    } as never;

    const okxRes = await controller.chart(req, {
      environment: "paper",
      profile_id: "PAPER_OKX_SWAP",
      subject_kind: "account",
      subject_id: "acct@v1@paper@okx@acc_1",
      metric: "equity",
      viewport_px: "640",
    });
    expect(okxRes.profile_id).toBe("PAPER_OKX_SWAP");
    expect(series).toHaveBeenCalledWith(expect.objectContaining({ profileId: "PAPER_OKX_SWAP" }));

    await expect(controller.chart(req, {
      environment: "paper",
      profile_id: "PAPER_DNSE_VNM",
      subject_kind: "account",
      subject_id: "acct@v1@paper@okx@acc_1",
      metric: "equity",
      viewport_px: "640",
    })).rejects.toMatchObject({ code: "EDS07_CHART_QUERY_INVALID", status: 400 });
  });
});
