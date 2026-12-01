import { describe, expect, it, vi } from "vitest";
import { ControlApiConfig } from "../src/config";
import {
  ExecutionSubjectActivityService,
  SubjectActivityError,
  strategyTimeframe,
} from "../src/execution/subject-activity.service";
import { ExecutionSubjectActivityController } from "../src/execution/subject-activity.controller";
import type {
  ExecutionProfileProjectionRepository,
  ProfileProjectionDocument,
  ProfileProjectionSnapshot,
  ProjectionRelation,
  ProjectionScalar,
} from "../src/execution/profile-projection.repository";
import type { ExecutionDurableMirrorRepository } from "../src/execution/durable-mirror.repository";
import { ExecutionProfileProjectionRepository as ProjectionRepository } from "../src/execution/profile-projection.repository";
import type { Pool } from "pg";
import { testConfig } from "./harness";

const workspaceId = "ws_subject_activity";
const profileId = "PAPER_SUBJECT_PROFILE";
type Row = Record<string, ProjectionScalar>;

function config(): ControlApiConfig {
  return {
    ...testConfig(),
    FEATURE_EXECUTION_LOCAL_PROJECTION: "true",
    FEATURE_EXECUTION_DURABLE_MIRROR: "true",
    FEATURE_EXECUTION_DURABLE_MIRROR_READS: "true",
    FEATURE_EXECUTION_CURRENT_SOURCE_PAPER: "true",
    FEATURE_EXECUTION_CURRENT_SOURCE_SANDBOX: "true",
    FEATURE_EXECUTION_CURRENT_SOURCE_LIVE: "true",
    EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID: workspaceId,
    EXECUTION_EDGE_PAPER_PROFILE_ID: profileId,
    EXECUTION_EDGE_SANDBOX_PROFILE_ID: "SANDBOX_SUBJECT_PROFILE",
    EXECUTION_EDGE_LIVE_PROFILE_ID: "LIVE_SUBJECT_PROFILE",
    EXECUTION_LOCAL_PROJECTION_STALE_CEILING_MS: 60_000,
    QUERY_CURSOR_ACTIVE_KEY_ID: "subject-k1",
    QUERY_CURSOR_KEYS_JSON: JSON.stringify({ "subject-k1": "01234567890123456789012345678901" }),
    QUERY_CURSOR_TTL_SECONDS: 900,
  } as ControlApiConfig;
}

function relation(name: string, rows: readonly Row[], availability: "AVAILABLE" | "UNAVAILABLE" = "AVAILABLE"): ProjectionRelation {
  return {
    source_id: "manager.current", relation: name, availability, reason_code: availability === "AVAILABLE" ? null : "SOURCE_GAP",
    as_of: "2026-09-07T12:00:00.000Z", freshness: "FRESH", completeness: "COMPLETE",
    items: rows.map((fields) => ({
      lineage: { workspace_id: workspaceId, profile_id: profileId, source_contract_revision: "manager-v2.current.v1" },
      fields,
    })),
  };
}

function snapshot(): ProfileProjectionSnapshot {
  const document: ProfileProjectionDocument = {
    schema_version: "portal.execution.profile-projection.v1",
    workspace_id: workspaceId,
    environment: "paper",
    profile_id: profileId,
    source_contract_revision: "manager-v2.current.v1",
    relations: {
      "manager.strategies:strategies": relation("strategies", [{ strategy_id: "adaptive_hma_cpp_00115m", active: true }]),
      "manager.deployments:strategy_deployments": relation("strategy_deployments", [{ strategy_id: "adaptive_hma_cpp_00115m", account_id: "acc_a", venue: "BINANCE" }]),
      "manager.orders:orders": relation("orders", []),
      "manager.fills:fills": relation("fills", []),
    },
  };
  const now = new Date();
  return {
    document,
    sourceEpoch: "manager-epoch",
    sourceCursor: "must-not-leak",
    sourceAsOf: new Date("2026-09-07T12:00:00.000Z"),
    receivedAt: now,
    lastSuccessfulRefreshAt: now,
    completeness: "COMPLETE",
    projectionEpoch: "portal-epoch",
    projectionSequence: 7,
    payloadDigest: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    sourceCatalogueSha256: null,
  };
}

function service(over: Partial<ControlApiConfig> = {}) {
  const snap = snapshot();
  // The rows live in the durable mirror. The retained-history doubles stay on
  // the repository so a regression that reaches for them again is visible as a
  // call count, not as a silently empty page.
  const subjectRows = vi.fn(async (
    _scope: { workspaceId: string; environment: string; profileId: string },
    relationKey: string,
    query: { entity?: { field: string; value: string } | null; after?: unknown; limit: number },
  ) => {
    expect(query.entity).toEqual({ field: "strategy_id", value: "adaptive_hma_cpp_00115m" });
    if (relationKey.endsWith("orders")) {
      return {
        rows: [{ rowId: "ord_2", ts: "2026-09-07T12:00:00.000Z", fields: { order_id: "ord_2", strategy_id: "adaptive_hma_cpp_00115m", account_id: "acc_a", status: "FILLED", updated_at: "2026-09-07T12:00:00.000Z" } }],
        hasMore: true,
      };
    }
    return { rows: [], hasMore: false };
  });
  const subjectCoverage = vi.fn(async () => ({ rowCount: 1, oldestTs: "2026-09-07T12:00:00.000Z", newestTs: "2026-09-07T12:00:00.000Z" }));
  const timeSeriesHistory = vi.fn(async () => ({ rows: [], hasMore: false }));
  const timeSeriesHistoryCoverage = vi.fn(async () => ({ rowCount: 0, oldestTs: null, newestTs: null }));
  const repository = { snapshot: vi.fn(async () => snap), timeSeriesHistory, timeSeriesHistoryCoverage };
  const mirror = { subjectRows, subjectCoverage };
  return {
    service: new ExecutionSubjectActivityService(
      { ...config(), ...over } as ControlApiConfig,
      repository as unknown as ExecutionProfileProjectionRepository,
      mirror as unknown as ExecutionDurableMirrorRepository,
    ),
    repository,
    mirror,
  };
}

describe("BR-EX-80 / BR-EX-81 retained subject BFF", () => {
  it("uses a published interval first and otherwise only the known strategy-id suffix", () => {
    expect(strategyTimeframe([{ timeframe: "1H" }], "adaptive_hma_cpp_00115m")).toEqual({ value: "1h", provenance: "PUBLISHED_SOURCE", source_field: "timeframe" });
    expect(strategyTimeframe([{ timeframe: "2h" }], "adaptive_hma_cpp_00115m")).toEqual({ value: "15m", provenance: "DERIVED_STRATEGY_ID_SUFFIX", source_field: null });
    expect(strategyTimeframe([], "no_interval_here")).toEqual({ value: null, provenance: "UNAVAILABLE", source_field: null });
  });

  it("returns newest retained subject rows through a Portal-signed continuation without leaking an Edge cursor", async () => {
    const { service: read, mirror } = service();
    const value = await read.read(
      { workspaceId, userId: "usr_bobby" },
      { environment: "paper", subjectKind: "alpha", subjectId: "adaptive_hma_cpp_00115m", relation: "orders", limit: 1 },
    );
    expect(mirror.subjectRows).toHaveBeenCalledTimes(1);
    expect(value).toMatchObject({
      schema_version: "portal.execution.subject-records.v1",
      authority: "PORTAL_SGP_RETAINED_CURRENT_WINDOW",
      history_semantics: "RETAINED_PORTAL_CURRENT_WINDOW_NOT_AUTHORITATIVE_REPLAY",
      resource: { kind: "alpha", id: "adaptive_hma_cpp_00115m", resolution: "PUBLISHED_STRATEGY_ID" },
      timeframe: { value: "15m", provenance: "DERIVED_STRATEGY_ID_SUFFIX" },
      coverage: { retained_row_count: 1, source_window: "CURRENT_SOURCE_CURSOR_TRAVERSAL" },
      state: "AVAILABLE",
      page: { returned_count: 1, has_more: true },
      records: [{ record_id: "ord_2", values: { order_id: "ord_2" } }],
    });
    const wire = JSON.stringify(value);
    expect(wire).not.toContain("must-not-leak");
    expect(wire).not.toContain("manager.orders");
    expect(wire).not.toContain("payload_digest");
    // KeysetCursorCodec's versioned token is opaque to the product protocol;
    // it is signed by the Portal and cannot be replayed by another user or
    // operation (asserted below).  It is intentionally not an Edge cursor.
    expect((value.page as { next_cursor: string | null }).next_cursor).toMatch(/^kc1\.subject-k1\./);
  });

  it("reads the durable mirror, not the retained-history table the worker stops writing", async () => {
    // The mirror migration left this half undone: once
    // FEATURE_EXECUTION_DURABLE_MIRROR is on the worker writes only the mirror,
    // while this service kept reading execution_timeseries_history — so every
    // subject answered AUTHORITATIVE_EMPTY on dev while 280 fills and 812
    // orders sat in the mirror. assertEnabled() already refuses unless the
    // mirror is on, so reading the old table is wrong in every configuration
    // this service can serve at all.
    const { service: read, repository, mirror } = service();
    const value = await read.read(
      { workspaceId, userId: "usr_bobby" },
      { environment: "paper", subjectKind: "alpha", subjectId: "adaptive_hma_cpp_00115m", relation: "orders", limit: 1 },
    );
    expect(mirror.subjectRows).toHaveBeenCalledTimes(1);
    expect(mirror.subjectCoverage).toHaveBeenCalledTimes(1);
    expect(repository.timeSeriesHistory).not.toHaveBeenCalled();
    expect(repository.timeSeriesHistoryCoverage).not.toHaveBeenCalled();
    // The rows still arrive, which is the whole point of the fix.
    expect((value.records as unknown[]).length).toBe(1);
    expect(value.state).toBe("AVAILABLE");
  });

  it("binds a continuation to the Portal user and exact subject operation", async () => {
    const { service: read } = service();
    const first = await read.read(
      { workspaceId, userId: "usr_bobby" },
      { environment: "paper", subjectKind: "alpha", subjectId: "adaptive_hma_cpp_00115m", relation: "orders", limit: 1 },
    );
    const token = (first.page as { next_cursor: string }).next_cursor;
    await expect(read.read(
      { workspaceId, userId: "usr_stan" },
      { environment: "paper", subjectKind: "alpha", subjectId: "adaptive_hma_cpp_00115m", relation: "orders", limit: 1, after: token },
    )).rejects.toMatchObject({ code: expect.stringMatching(/^EDS12_SUBJECT_ACTIVITY_/) });
  });
});

/**
 * The writer and reader are intentionally separate. A writer-only warm-up
 * mirrors new rows while the existing history reader remains on its compatible
 * store; only the explicit READS cutover moves every legacy history reader.
 */
describe("durable mirror history read cutover", () => {
  const capture = () => {
    const queries: string[] = [];
    const pool = {
      query: async (text: string) => {
        queries.push(text);
        return { rows: [{ row_count: "0", oldest_ts: null, newest_ts: null }] };
      },
    };
    return { queries, pool: pool as unknown as Pool };
  };

  it("keeps legacy history reads during writer-only warm-up", async () => {
    const { queries, pool } = capture();
    const repository = new ProjectionRepository(pool, undefined, {
      FEATURE_EXECUTION_DURABLE_MIRROR: "true",
      FEATURE_EXECUTION_DURABLE_MIRROR_READS: "false",
    });
    await repository.timeSeriesHistoryCoverage("ws", "paper", "PAPER_P", "manager.performance:account_equity_snapshots");
    expect(queries[0]).toContain("execution_timeseries_history");
    expect(queries[0]).not.toContain("execution_durable_mirror_range_rows");
  });

  it("reads the mirror only after the explicit read cutover", async () => {
    const { queries, pool } = capture();
    const repository = new ProjectionRepository(pool, undefined, {
      FEATURE_EXECUTION_DURABLE_MIRROR: "true",
      FEATURE_EXECUTION_DURABLE_MIRROR_READS: "true",
    });
    await repository.timeSeriesHistoryCoverage("ws", "paper", "PAPER_P", "manager.performance:account_equity_snapshots");
    expect(queries[0]).toContain("execution_durable_mirror_range_rows");
    expect(queries[0]).not.toContain("execution_timeseries_history");
  });

  it("keeps the legacy table while the mirror is off", async () => {
    const { queries, pool } = capture();
    const repository = new ProjectionRepository(pool, undefined, {
      FEATURE_EXECUTION_DURABLE_MIRROR: "false",
      FEATURE_EXECUTION_DURABLE_MIRROR_READS: "false",
    });
    await repository.timeSeriesHistoryCoverage("ws", "paper", "PAPER_P", "manager.performance:account_equity_snapshots");
    expect(queries[0]).toContain("execution_timeseries_history");
    expect(queries[0]).not.toContain("execution_durable_mirror_range_rows");
  });
});

describe("v1.6 Replay gaps: orders/fills read on an OKX-only Paper stack", () => {
  const okxOnly = {
    FEATURE_EXECUTION_CURRENT_SOURCE_PAPER: "false", FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_OKX: "true",
    EXECUTION_EDGE_PAPER_PROFILE_ID: undefined, EXECUTION_EDGE_PAPER_OKX_PROFILE_ID: "PAPER_OKX_SWAP", EXECUTION_PAPER_READ_PROFILE_ID: "PAPER_OKX_SWAP",
  } as Partial<ControlApiConfig>;

  it("serves Paper through the OKX read profile when the Binance Paper flag is off", async () => {
    const { service: read, repository } = service(okxOnly);
    await read.read({ workspaceId, userId: "usr_bobby" }, { environment: "paper", subjectKind: "alpha", subjectId: "adaptive_hma_cpp_00115m", relation: "orders", limit: 1 });
    expect(repository.snapshot).toHaveBeenCalledWith(workspaceId, "paper", "PAPER_OKX_SWAP");
  });

  it("an environment whose profile is not enabled is a typed 503 NOT_ACTIVATED (not a 404 route-missing)", async () => {
    const { service: read } = service({ ...okxOnly, FEATURE_EXECUTION_CURRENT_SOURCE_LIVE: "false" });
    await expect(read.read({ workspaceId, userId: "usr_bobby" }, { environment: "live", subjectKind: "alpha", subjectId: "a1", relation: "fills", limit: 1 }))
      .rejects.toMatchObject({ code: "EDS12_SUBJECT_ACTIVITY_NOT_ACTIVATED", status: 503 });
  });
});

describe("v1.6 Replay gaps: the controller keeps typed codes and names the environment", () => {
  const request = { portalUser: { userId: "usr_bobby" }, portalSession: {}, portalWorkspaceId: workspaceId } as never;
  const make = (canRead: boolean, readAuthorized = vi.fn(async () => ({ ok: true }))) => {
    const canReadExecution = vi.fn(async () => canRead);
    const controller = new ExecutionSubjectActivityController({ readAuthorized } as never, { canReadExecution } as never, config());
    return { controller, canReadExecution, readAuthorized };
  };

  it("asks canReadExecution per environment (a DR-30 scoped grant is judged for that environment)", async () => {
    const { controller, canReadExecution } = make(true);
    await controller.alpha(request, "a1", "orders", { environment: "paper" });
    expect(canReadExecution).toHaveBeenCalledWith(workspaceId, "usr_bobby", "paper");
  });

  it("answers a typed 404 WORKSPACE_NOT_FOUND, not a flattened HttpException", async () => {
    const { controller } = make(false);
    await expect(controller.alpha(request, "a1", "orders", { environment: "paper" })).rejects.toMatchObject({ code: "WORKSPACE_NOT_FOUND", status: 404 });
  });

  it("maps a service refusal to its own typed code and plain message", async () => {
    const refused = vi.fn(async () => { throw new SubjectActivityError("EDS12_SUBJECT_ACTIVITY_NOT_ACTIVATED", 503); });
    const { controller } = make(true, refused as never);
    await expect(controller.alpha(request, "a1", "fills", { environment: "live" })).rejects.toMatchObject({
      code: "EDS12_SUBJECT_ACTIVITY_NOT_ACTIVATED", status: 503, message: expect.stringContaining("not published"),
    });
  });

  it("resolves dual-Paper profile_id on paper and rejects unknown profile_id or non-paper profile_id", async () => {
    const { service: read, repository } = service({
      FEATURE_EXECUTION_CURRENT_SOURCE_PAPER: "true",
      FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_OKX: "true",
      EXECUTION_EDGE_PAPER_PROFILE_ID: "PAPER_BINANCE_USDM",
      EXECUTION_EDGE_PAPER_OKX_PROFILE_ID: "PAPER_OKX_SWAP",
      EXECUTION_PAPER_READ_ALLOWED_PROFILE_IDS: ["PAPER_OKX_SWAP"],
    });
    await read.read({ workspaceId, userId: "usr_bobby" }, { environment: "paper", subjectKind: "alpha", subjectId: "adaptive_hma_cpp_00115m", relation: "orders", limit: 1, profileId: "PAPER_OKX_SWAP" });
    expect(repository.snapshot).toHaveBeenCalledWith(workspaceId, "paper", "PAPER_OKX_SWAP");
    await expect(read.read({ workspaceId, userId: "usr_bobby" }, { environment: "paper", subjectKind: "alpha", subjectId: "adaptive_hma_cpp_00115m", relation: "orders", limit: 1, profileId: "PAPER_UNKNOWN" })).rejects.toMatchObject({ code: "EDS12_SUBJECT_ACTIVITY_QUERY_INVALID", status: 400 });
    const { controller } = make(true);
    await expect(controller.alpha(request, "a1", "orders", { environment: "live", profile_id: "PAPER_OKX_SWAP" })).rejects.toMatchObject({ code: "EDS12_SUBJECT_ACTIVITY_QUERY_INVALID", status: 400 });
  });
});
