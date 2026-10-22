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

import { Inject, Injectable } from "@nestjs/common";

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
import { ResearchReplayService } from "../../../research/replay.service";
import { WindowExecutionPageSchema } from "../../../research/window-execution.contract";
import { ResearchWindowExecutionService } from "../../../research/window-execution.service";
import { WorkspacesRepository } from "../../../repos/workspaces";
import { absenceOf, guardedRead, notAvailable, readResearchFixture, rebind, rowsAt, validated, type ReaderPage, type UpstreamQuery } from "./paging";
import { AiNativeReadError, makeReadReceipt, type ReadAbsence, type ReaderInput, type ReaderSourceKind, type ReadResult } from "./receipt";

export const AI_NATIVE_REPLAY_READER = Symbol("AI_NATIVE_REPLAY_READER");

export const REPLAY_VIEWS = ["HISTORICAL", "CURRENT_SOURCE", "TRANSITIONS", "CHILD_AUDIT", "WINDOW_OBSERVATIONS", "WINDOW_EXECUTION"] as const;
export type ReplayView = (typeof REPLAY_VIEWS)[number];

/** Upstream page sizes this reader asks for (each within the upstream maximum). */
export const REPLAY_UPSTREAM_LIMIT: Record<ReplayView, number> = {
  HISTORICAL: 100,
  CURRENT_SOURCE: 200,
  TRANSITIONS: 200,
  CHILD_AUDIT: 64,
  WINDOW_OBSERVATIONS: 200,
  WINDOW_EXECUTION: 200,
};

export const REPLAY_FIXTURES: Record<ReplayView, string> = {
  HISTORICAL: "research-replay.p04-real.first-window.valid.json",
  CURRENT_SOURCE: "research-current-source.replay.fold0.valid.json",
  TRANSITIONS: "research-current-source.replay-transitions.valid.json",
  CHILD_AUDIT: "research-current-source.replay-child-audit.fold0.valid.json",
  WINDOW_OBSERVATIONS: "research-window-execution.holdout.synthetic.valid.json",
  WINDOW_EXECUTION: "",
};

export const REPLAY_OPERATIONS: Record<ReplayView, string> = {
  HISTORICAL: "researchReplayDetailGetV1",
  CURRENT_SOURCE: "researchCurrentSourceReplayGetV1",
  TRANSITIONS: "researchCurrentSourceReplayTransitionsGetV1",
  CHILD_AUDIT: "researchCurrentSourceReplayChildAuditGetV1",
  WINDOW_OBSERVATIONS: "researchWindowObservationsGetV1",
  WINDOW_EXECUTION: "researchNativeExecutionRecordsGetV1",
};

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
  return "CURRENT_SOURCE";
}

function withoutPositioning(query: UpstreamQuery): UpstreamQuery {
  const { cursor: _c, before: _b, at: _a, at_ordinal: _o, at_utc_ms: _t, ...rest } = query;
  return rest;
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
      group: "execution_replay_native",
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
    default: return validated(WindowExecutionPageSchema, raw);
  }
}

@Injectable()
export class ResearchReplayReader implements AiNativeReplayReader {
  readonly kind = "REAL" as const;

  constructor(
    @Inject(ResearchReplayService) private readonly replay: Pick<ResearchReplayService, "detail">,
    @Inject(ResearchCurrentSourceService) private readonly currentSource: Pick<ResearchCurrentSourceService, "replay" | "replayTransitions" | "replayChildAudit">,
    @Inject(ResearchWindowExecutionService) private readonly windows: Pick<ResearchWindowExecutionService, "read">,
    @Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember">,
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
        default:
          // The upstream validates its own query (window, fold_id, cursor, record_kind, at_utc_ms).
          return this.windows.read(scope, input.runId, { ...input.query, limit }, input.view === "WINDOW_EXECUTION" ? "EXECUTION" : "OBSERVATION", input.signal);
      }
    });
    const body = bodyFor(input.view, raw);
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
    return replayPage(body, input, this.kind, true);
  }
}
