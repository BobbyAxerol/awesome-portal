/**
 * S2-B2 reader of V11 §12 group `execution_replay_native`: the Replay of one
 * pinned run in six views, each its own upstream operation and receipt:
 *
 * - `HISTORICAL` → `researchReplayDetailGetV1` (bounded OOS equity sample
 *   window, `equity_replay.items`, sampled when `sampling` is not FULL);
 * - `CURRENT_SOURCE` → `researchCurrentSourceReplayGetV1` (`replay.rows`);
 * - `TRANSITIONS` → `researchCurrentSourceReplayTransitionsGetV1` (`rows`,
 *   target transitions settled at the close, never fills);
 * - `CHILD_AUDIT` → `researchCurrentSourceReplayChildAuditGetV1` (one fold's
 *   `records`, the upstream `truncated` kept);
 * - `WINDOW_OBSERVATIONS` / `WINDOW_EXECUTION` → `researchWindowObservationsGetV1`
 *   / `researchNativeExecutionRecordsGetV1` (retained window custody, `rows`).
 * - S10-C1 (BR-27, F5-01): `WINDOW_ANALYTICS` → `researchWindowAnalyticsGetV1`
 *   (the window's analytics row, `rows`); `WINDOW_COMPARE` →
 *   `researchWindowCompareGetV1` (two pinned runs, one document, no rows);
 *   `CHILD_AUDIT_COMPANION` → `researchChildAuditCompanionGetV1` (retained
 *   source lifecycle records, `rows`); `FIXED_OBSERVATIONS` →
 *   `researchFixedReplayObservationsGetV1` (fixed OOS retained observations,
 *   `rows`). Each through its in-process service with the scope only; the
 *   tool answers them only while `FEATURE_AI_NATIVE_CONTEXT_V1` is on.
 *
 * `ResearchReplayReader` calls `ResearchReplayService.detail`,
 * `ResearchCurrentSourceService.replay/replayTransitions/replayChildAudit` and
 * `ResearchWindowExecutionService.read` in-process (read-only import) with the
 * window/cursor arguments the upstream query accepts; upstream cursors stay
 * opaque and are passed back verbatim. NOT_APPLICABLE answers and upstream
 * availabilities other than AVAILABLE are typed absences.
 *
 * `FixtureReplayReader` serves the matching `research-replay.*` /
 * `research-current-source.replay*` / `research-window-execution.*` valid
 * fixtures bound to the pinned run (FIXTURE), one upstream page each.
 *
 * What it never does: it never writes, never starts or cancels a run, never
 * turns a target transition into a fill, never resamples or recomputes a
 * point, and never tells a forbidden run from a missing one.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import {
  ResearchCurrentSourceChildAuditQuerySchema,
  ResearchCurrentSourceNotApplicableResponseSchema,
  ResearchCurrentSourceReplayChildAuditResponseSchema,
  ResearchCurrentSourceReplayQuerySchema,
  ResearchCurrentSourceReplayResponseSchema,
  ResearchCurrentSourceReplayTransitionsResponseSchema,
  ResearchCurrentSourceTransitionsQuerySchema,
} from "../../../research/current-source.contract";
import { ResearchCurrentSourceService } from "../../../research/current-source.service";
import { ResearchReplayReadQuerySchema, ResearchReplayResponseSchema } from "../../../research/replay.contract";
// S10-C1 (BR-27, F5-01): the companion services, read-only imports called with the scope only.
import { ChildAuditCompanionPageSchema } from "../../../research/child-audit-companion.contract";
import { ResearchChildAuditCompanionService } from "../../../research/child-audit-companion.service";
import { FixedReplayCompanionPageSchema } from "../../../research/fixed-replay-companion.contract";
import { ResearchFixedReplayCompanionService } from "../../../research/fixed-replay-companion.service";
import { ResearchReplayService } from "../../../research/replay.service";
import { WindowExecutionPageSchema, WindowExecutionQuerySchema } from "../../../research/window-execution.contract";
import { ResearchWindowExecutionService } from "../../../research/window-execution.service";
import { WorkspacesRepository } from "../../../repos/workspaces";
import { absenceOf, guardedRead, notAvailable, readResearchFixture, rebind, rowsAt, validated, type ReaderPage, type UpstreamQuery } from "./paging";
import { PublicWindowCompareSchema } from "./public-shapes"; // S11-C4 (BR-113)
import { AiNativeReadError, makeReadReceipt, type ReadAbsence, type ReaderInput, type ReaderSourceKind, type ReadResult } from "./receipt";

export const AI_NATIVE_REPLAY_READER = Symbol("AI_NATIVE_REPLAY_READER");

export const REPLAY_VIEWS = ["HISTORICAL", "CURRENT_SOURCE", "TRANSITIONS", "CHILD_AUDIT", "WINDOW_OBSERVATIONS", "WINDOW_EXECUTION",
  /* S10-C1 (BR-27, F5-01) */ "WINDOW_ANALYTICS", "WINDOW_COMPARE", "CHILD_AUDIT_COMPANION", "FIXED_OBSERVATIONS"] as const;
export type ReplayView = (typeof REPLAY_VIEWS)[number];
/** S10-C1: the views added by BR-27 (answered only while `FEATURE_AI_NATIVE_CONTEXT_V1` is on). */
export const REPLAY_VIEWS_S10: readonly ReplayView[] = ["WINDOW_ANALYTICS", "WINDOW_COMPARE", "CHILD_AUDIT_COMPANION", "FIXED_OBSERVATIONS"];

/** Upstream page sizes this reader asks for (each within the upstream maximum). */
export const REPLAY_UPSTREAM_LIMIT: Record<ReplayView, number> = {
  HISTORICAL: 100,
  CURRENT_SOURCE: 200,
  TRANSITIONS: 200,
  CHILD_AUDIT: 64,
  WINDOW_OBSERVATIONS: 200,
  WINDOW_EXECUTION: 200,
  // S10-C1
  WINDOW_ANALYTICS: 200,
  WINDOW_COMPARE: 1,
  CHILD_AUDIT_COMPANION: 200,
  FIXED_OBSERVATIONS: 200,
};

export const REPLAY_FIXTURES: Record<ReplayView, string> = {
  HISTORICAL: "research-replay.p04-real.first-window.valid.json",
  CURRENT_SOURCE: "research-current-source.replay.fold0.valid.json",
  TRANSITIONS: "research-current-source.replay-transitions.valid.json",
  CHILD_AUDIT: "research-current-source.replay-child-audit.fold0.valid.json",
  // S11-C4 (F5-04, BR-25): observations come from the fixture whose rows are OBSERVATION rows (the holdout fixture holds an ANALYTICS row,
  // it was served here before); consumer-fixtures.manifest.json pins both by sha256.
  WINDOW_OBSERVATIONS: "research-window-execution.active-levels.synthetic.valid.json",
  WINDOW_EXECUTION: "",
  // S10-C1: no contracts fixture holds a window comparison; the companions' AVAILABLE fixtures seal
  // their run id into a manifest digest, so the fixtures that still validate when bound to the pinned run are used.
  // S11-C4 (F5-04, BR-25): the holdout fixture's one row is the window's ANALYTICS row.
  WINDOW_ANALYTICS: "research-window-execution.holdout.synthetic.valid.json",
  WINDOW_COMPARE: "",
  CHILD_AUDIT_COMPANION: "research-child-audit-companion.legacy-sample.valid.json",
  FIXED_OBSERVATIONS: "research-fixed-replay-companion.not-applicable.valid.json",
};

export const REPLAY_OPERATIONS: Record<ReplayView, string> = {
  HISTORICAL: "researchReplayDetailGetV1",
  CURRENT_SOURCE: "researchCurrentSourceReplayGetV1",
  TRANSITIONS: "researchCurrentSourceReplayTransitionsGetV1",
  CHILD_AUDIT: "researchCurrentSourceReplayChildAuditGetV1",
  WINDOW_OBSERVATIONS: "researchWindowObservationsGetV1",
  WINDOW_EXECUTION: "researchNativeExecutionRecordsGetV1",
  // S10-C1 (BR-27, F5-01)
  WINDOW_ANALYTICS: "researchWindowAnalyticsGetV1",
  WINDOW_COMPARE: "researchWindowCompareGetV1",
  CHILD_AUDIT_COMPANION: "researchChildAuditCompanionGetV1",
  FIXED_OBSERVATIONS: "researchFixedReplayObservationsGetV1",
};

/** S10-C1: the read group of each view's operation (the S2 views keep `execution_replay_native`). */
export function replayGroupOf(view: ReplayView): "execution_replay_native" | "evidence_claims" | "compare_lineage" {
  return view === "WINDOW_ANALYTICS" ? "evidence_claims" : view === "WINDOW_COMPARE" ? "compare_lineage" : "execution_replay_native";
}

/**
 * S10-C1: the upstream builds the window comparison inline (no zod export).
 * S11-C4 (BR-113): it is checked against the public contract
 * (`research-window-execution.openapi.json` WindowCompare, `public-shapes.ts`)
 * in place of the S10-C1 local passthrough shape; never repaired.
 */
const WindowCompareShapeSchema = PublicWindowCompareSchema;

export interface ReplayReadInput extends ReaderInput {
  runId: string;
  view: ReplayView;
  /** Upstream positioning (cursor/before/at/at_ordinal, fold, window/fold_id/record_kind/at_utc_ms) for that view. */
  query: UpstreamQuery;
}

export interface AiNativeReplayReader {
  readonly kind: ReaderSourceKind;
  read(input: ReplayReadInput): Promise<ReadResult<ReaderPage>>;
}

function laneOf(view: ReplayView): "HISTORICAL" | "CURRENT_SOURCE" | undefined {
  if (view === "HISTORICAL") return "HISTORICAL";
  if (view === "WINDOW_OBSERVATIONS" || view === "WINDOW_EXECUTION") return undefined;
  // S10-C1: the window views read retained window custody (no lane); the fixed OOS companion belongs to the historical replay.
  if (view === "WINDOW_ANALYTICS" || view === "WINDOW_COMPARE") return undefined;
  if (view === "FIXED_OBSERVATIONS") return "HISTORICAL";
  return "CURRENT_SOURCE";
}

/** S10-C1: the lane of a view's receipt (the tool's failure receipt uses it too). */
export const replayLaneOf = laneOf;

function withoutPositioning(query: UpstreamQuery): UpstreamQuery {
  const { cursor: _c, before: _b, at: _a, at_ordinal: _o, at_utc_ms: _t, ...rest } = query;
  return rest;
}

/** S10-C1 (BR-27): rows path, next cursor, source count and absence of the views added by BR-27. */
function s10Page(body: Record<string, unknown>, view: ReplayView): { rowsPath?: readonly string[]; nextCursor: string | null; sourceRowCount: number | null; absence: ReadAbsence | null } {
  if (view === "WINDOW_COMPARE") {
    const runs = body.runs as Array<{ run_id: string; availability?: { state: string; reason_code?: string | null } }>;
    const missing = runs.map((run) => absenceOf(run.availability, `window of ${run.run_id}`)).find((item) => item !== null) ?? null;
    return { nextCursor: null, sourceRowCount: null, absence: missing };
  }
  const availability = body.availability as { state: string; reason_code: string | null };
  if (view === "WINDOW_ANALYTICS") {
    return { rowsPath: ["rows"], nextCursor: body.next_cursor as string | null, sourceRowCount: (body.counts as { matching: number | null }).matching,
      absence: absenceOf(availability, "window analytics") };
  }
  const counts = body.counts as { matching_filter: number | null };
  return { rowsPath: ["rows"], nextCursor: body.next_cursor as string | null, sourceRowCount: counts.matching_filter,
    absence: absenceOf(availability, view === "CHILD_AUDIT_COMPANION" ? "child audit companion" : "fixed OOS observations") };
}

/** Upstream body of one view → page (rows path, next upstream positioning, typed absence). */
export function replayPage(body: Record<string, unknown>, input: ReplayReadInput, kind: ReaderSourceKind, singlePage = false): ReadResult<ReaderPage> {
  const view = input.view;
  let rowsPath: readonly string[] | undefined;
  let nextCursor: string | null = null;
  let sourceRowCount: number | null = null;
  let absence: ReadAbsence | null = null;
  if (body.schema_version === "research.current-source-not-applicable.v1") {
    const lane = body.lane as { reason_code: string; run_profile: string };
    absence = { code: lane.reason_code, detail: `current-source replay not applicable: run profile ${lane.run_profile}` };
  } else if (view === "HISTORICAL") {
    const window = body.equity_replay as { source_observation_count: number | null; page: { next_cursor: string | null }; availability: { state: string; reason_code: string | null } };
    rowsPath = ["equity_replay", "items"];
    nextCursor = window.page.next_cursor;
    sourceRowCount = window.source_observation_count;
    absence = absenceOf(window.availability, "historical replay window");
  } else if (view === "CURRENT_SOURCE") {
    const replay = body.replay as { source_observation_count: number; page: { next_cursor: string | null } };
    rowsPath = ["replay", "rows"];
    nextCursor = replay.page.next_cursor;
    sourceRowCount = replay.source_observation_count;
    absence = absenceOf(body.availability as { state: string; reason_code: string | null }, "current-source replay");
  } else if (view === "TRANSITIONS") {
    rowsPath = ["rows"];
    nextCursor = (body.page as { next_cursor: string | null }).next_cursor;
    sourceRowCount = body.source_transition_count as number | null;
    const availability = body.availability as { state: string; reason_code: string | null };
    absence = absenceOf({ state: availability.state, reason_code: (body.availability_reason as string | null) ?? availability.reason_code }, "current-source transitions");
  } else if (view === "CHILD_AUDIT") {
    rowsPath = ["records"];
    sourceRowCount = body.source_record_count as number | null;
    absence = absenceOf(body.availability as { state: string; reason_code: string | null }, "current-source child audit")
      ?? (body.truncated === true ? { code: "SOURCE_TRUNCATED_CHILD_AUDIT", detail: "QuantBT published more child-audit records than the bounded fold read returns" } : null);
  } else if ((REPLAY_VIEWS_S10 as readonly string[]).includes(view)) { // S10-C1 (BR-27, F5-01)
    ({ rowsPath, nextCursor, sourceRowCount, absence } = s10Page(body, view));
  } else {
    rowsPath = ["rows"];
    nextCursor = body.next_cursor as string | null;
    sourceRowCount = (body.counts as { matching: number | null }).matching;
    absence = absenceOf(body.availability as { state: string; reason_code: string | null }, "window execution");
  }
  const upstreamNext = nextCursor ? { ...withoutPositioning(input.query), cursor: nextCursor } : null;
  const fixtureHasMore = singlePage && upstreamNext !== null;
  const sourceTruncated = view === "CHILD_AUDIT" && body.truncated === true;
  return {
    receipt: makeReadReceipt({
      operation_id: REPLAY_OPERATIONS[view],
      group: replayGroupOf(view), // S10-C1: the S2 views keep execution_replay_native
      source_kind: kind,
      ref: {
        run_id: input.runId,
        lane: laneOf(view),
        revision: typeof body.revision === "string" ? body.revision : null,
        etag: typeof body.etag === "string" ? body.etag : null,
      },
      read_at_utc_ms: input.nowUtcMs,
      complete: upstreamNext === null && !sourceTruncated,
      row_count: rowsPath ? rowsAt(body, rowsPath).length : 0,
      absence: fixtureHasMore ? { code: "FIXTURE_SINGLE_PAGE", detail: "the fixture holds one upstream page; later pages are not served in FIXTURE mode" } : absence,
    }),
    data: { body, ...(rowsPath ? { rowsPath } : {}), query: input.query, next: singlePage ? null : upstreamNext, sourceRowCount },
  };
}

function bodyFor(view: ReplayView, raw: unknown): Record<string, unknown> {
  if ((raw as { schema_version?: string } | null)?.schema_version === "research.current-source-not-applicable.v1") {
    return validated(ResearchCurrentSourceNotApplicableResponseSchema, raw);
  }
  switch (view) {
    case "HISTORICAL": return validated(ResearchReplayResponseSchema, raw);
    case "CURRENT_SOURCE": return validated(ResearchCurrentSourceReplayResponseSchema, raw);
    case "TRANSITIONS": return validated(ResearchCurrentSourceReplayTransitionsResponseSchema, raw);
    case "CHILD_AUDIT": return validated(ResearchCurrentSourceReplayChildAuditResponseSchema, raw);
    // S10-C1 (BR-27, F5-01)
    case "WINDOW_COMPARE": return validated(WindowCompareShapeSchema, raw);
    case "CHILD_AUDIT_COMPANION": return validated(ChildAuditCompanionPageSchema, raw);
    case "FIXED_OBSERVATIONS": return validated(FixedReplayCompanionPageSchema, raw);
    default: return validated(WindowExecutionPageSchema, raw);
  }
}

@Injectable()
export class ResearchReplayReader implements AiNativeReplayReader {
  readonly kind = "REAL" as const;

  constructor(
    @Inject(ResearchReplayService) private readonly replay: Pick<ResearchReplayService, "detail">,
    @Inject(ResearchCurrentSourceService) private readonly currentSource: Pick<ResearchCurrentSourceService, "replay" | "replayTransitions" | "replayChildAudit">,
    @Inject(ResearchWindowExecutionService) private readonly windows: Pick<ResearchWindowExecutionService, "read"> & Partial<Pick<ResearchWindowExecutionService, "compare">>,
    @Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember">,
    /* S10-C1 (BR-27): companion services; absent → the view is UNAVAILABLE. */
    @Optional() @Inject(ResearchChildAuditCompanionService) private readonly companions: Pick<ResearchChildAuditCompanionService, "page"> | null = null,
    @Optional() @Inject(ResearchFixedReplayCompanionService) private readonly fixedReplay: Pick<ResearchFixedReplayCompanionService, "observations"> | null = null,
  ) {}

  async read(input: ReplayReadInput): Promise<ReadResult<ReaderPage>> {
    const limit = REPLAY_UPSTREAM_LIMIT[input.view];
    const raw = await guardedRead(this.workspaces, input, async (scope) => {
      switch (input.view) {
        case "HISTORICAL": {
          const query = ResearchReplayReadQuerySchema.safeParse({ ...input.query, limit });
          if (!query.success) throw new AiNativeReadError("UNAVAILABLE");
          return this.replay.detail(scope, input.runId, query.data, input.signal);
        }
        case "CURRENT_SOURCE": {
          const query = ResearchCurrentSourceReplayQuerySchema.safeParse({ ...input.query, limit });
          if (!query.success) throw new AiNativeReadError("UNAVAILABLE");
          return this.currentSource.replay(scope, input.runId, query.data, input.signal);
        }
        case "TRANSITIONS": {
          const query = ResearchCurrentSourceTransitionsQuerySchema.safeParse({ ...input.query, limit });
          if (!query.success) throw new AiNativeReadError("UNAVAILABLE");
          return this.currentSource.replayTransitions(scope, input.runId, query.data, input.signal);
        }
        case "CHILD_AUDIT": {
          const query = ResearchCurrentSourceChildAuditQuerySchema.safeParse(input.query);
          if (!query.success) throw new AiNativeReadError("UNAVAILABLE");
          return this.currentSource.replayChildAudit(scope, input.runId, query.data, input.signal);
        }
        // S10-C1 (BR-27, F5-01): every upstream validates its own query; the scope is the only identity passed.
        case "WINDOW_ANALYTICS":
          return this.windows.read(scope, input.runId, { ...input.query, limit }, "ANALYTICS", input.signal);
        case "WINDOW_COMPARE": {
          const { other_run_id: other, ...query } = input.query;
          const parsed = WindowExecutionQuerySchema.safeParse({ window: "OOS", ...query });
          if (typeof other !== "string" || !parsed.success || !this.windows.compare) throw new AiNativeReadError("UNAVAILABLE");
          return this.windows.compare(scope, [input.runId, other], parsed.data, input.signal);
        }
        case "CHILD_AUDIT_COMPANION":
          if (!this.companions) throw new AiNativeReadError("UNAVAILABLE");
          return this.companions.page(scope, input.runId, { ...input.query, limit }, input.signal);
        case "FIXED_OBSERVATIONS":
          if (!this.fixedReplay) throw new AiNativeReadError("UNAVAILABLE");
          return this.fixedReplay.observations(scope, input.runId, { ...input.query, limit }, input.signal);
        default:
          // The upstream validates its own query (window, fold_id, cursor, record_kind, at_utc_ms).
          return this.windows.read(scope, input.runId, { ...input.query, limit }, input.view === "WINDOW_EXECUTION" ? "EXECUTION" : "OBSERVATION", input.signal);
      }
    });
    const body = bodyFor(input.view, raw);
    // S10-C1: a comparison names both runs in order; every other view names the pinned run.
    if (input.view === "WINDOW_COMPARE") {
      const runs = body.runs as Array<{ run_id: string }>;
      if (runs[0]?.run_id !== input.runId || runs[1]?.run_id !== input.query.other_run_id) throw new AiNativeReadError("UNAVAILABLE");
      return replayPage(body, input, this.kind);
    }
    if (body.run_id !== input.runId) throw new AiNativeReadError("UNAVAILABLE");
    return replayPage(body, input, this.kind);
  }
}

export class FixtureReplayReader implements AiNativeReplayReader {
  readonly kind = "FIXTURE" as const;

  constructor(private readonly dir?: string) {}

  async read(input: ReplayReadInput): Promise<ReadResult<ReaderPage>> {
    const name = REPLAY_FIXTURES[input.view];
    if (!name) {
      return {
        receipt: makeReadReceipt({
          operation_id: REPLAY_OPERATIONS[input.view],
          group: "execution_replay_native",
          source_kind: this.kind,
          ref: { run_id: input.runId },
          read_at_utc_ms: input.nowUtcMs,
          complete: true,
          row_count: 0,
          absence: notAvailable("NOT_AVAILABLE_IN_FIXTURE", "no contracts fixture holds native execution records"),
        }),
        data: { body: {}, next: null },
      };
    }
    const body = bodyFor(input.view, rebind(readResearchFixture(name, this.dir), "run_id", input.runId));
    // S11-C4 (F5-04): a window fixture is served for its own row kind only (never analytics rows as observations).
    const kind = FIXTURE_ROW_KIND[input.view];
    if (kind && ((body.rows as Array<{ kind?: string }> | undefined) ?? []).some((row) => row.kind !== kind)) {
      return {
        receipt: makeReadReceipt({ operation_id: REPLAY_OPERATIONS[input.view], group: replayGroupOf(input.view), source_kind: this.kind, ref: { run_id: input.runId },
          read_at_utc_ms: input.nowUtcMs, complete: true, row_count: 0,
          absence: notAvailable("NOT_AVAILABLE_IN_FIXTURE", `the contracts fixture holds no ${kind} rows`) }),
        data: { body: {}, next: null },
      };
    }
    return replayPage(body, input, this.kind, true);
  }
}

/** S11-C4 (F5-04): the row kind each window fixture view must carry (consumer-fixtures.manifest.json `row_kind`). */
const FIXTURE_ROW_KIND: Partial<Record<ReplayView, "ANALYTICS" | "OBSERVATION">> = { WINDOW_ANALYTICS: "ANALYTICS", WINDOW_OBSERVATIONS: "OBSERVATION" };
