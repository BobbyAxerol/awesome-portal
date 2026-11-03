/**
 * S2-B2 reader of V11 §12 group `search_trials`: the Search screen of one
 * pinned run, as a historical read (`researchSearchDetailGetV1`, whose trial
 * rows exist only for a native IS optimization, `native_search.ledger`) or
 * as a retained current-source read (`researchCurrentSourceSearchGetV1`,
 * `ledger.trials`). The two lanes are different operations with different
 * receipts and are never merged (HF-V11-05).
 *
 * `ResearchSearchReader` calls `ResearchSearchService.detail` and
 * `ResearchCurrentSourceService.search` in-process with the session's
 * workspace and actor (read-only import), at the upstream maximum page of
 * 200 trial rows; the tool slices that page into its budget. A current-source
 * NOT_APPLICABLE answer and a historical availability other than AVAILABLE
 * are carried as typed absences; a 409 lane conflict keeps its `lane_state`.
 *
 * `FixtureSearchReader` serves `research-current-source.search-surface.valid.json`
 * with its `run_id` bound to the pinned run, labelled FIXTURE. No contracts
 * fixture validates as a whole historical Search response, so the
 * historical lane answers the typed absence NOT_AVAILABLE_IN_FIXTURE.
 *
 * What it never does: it never writes, never retries, never reads another
 * workspace, never recomputes or reorders a trial, never rounds an
 * objective, and never tells a forbidden run from a missing one.
 */

import { Inject, Injectable } from "@nestjs/common";

import {
  ResearchCurrentSourceNotApplicableResponseSchema,
  ResearchCurrentSourceSearchQuerySchema,
  ResearchCurrentSourceSearchResponseSchema,
} from "../../../research/current-source.contract";
import { ResearchCurrentSourceService } from "../../../research/current-source.service";
import { ResearchSearchReadQuerySchema, ResearchSearchResponseSchema } from "../../../research/search.contract";
import { ResearchSearchService } from "../../../research/search.service";
import { WorkspacesRepository } from "../../../repos/workspaces";
import {
  absenceOf,
  guardedRead,
  notAvailable,
  readResearchFixture,
  rebind,
  rowsAt,
  validated,
  type ReaderPage,
  type UpstreamQuery,
} from "./paging";
import { AiNativeReadError, makeReadReceipt, type ReaderInput, type ReaderSourceKind, type ReadResult } from "./receipt";

export const AI_NATIVE_SEARCH_READER = Symbol("AI_NATIVE_SEARCH_READER");

export type ResearchLane = "HISTORICAL" | "CURRENT_SOURCE";

export const SEARCH_UPSTREAM_PAGE_ROWS = 200;
export const SEARCH_CURRENT_SOURCE_FIXTURE = "research-current-source.search-surface.valid.json";

export interface SearchReadInput extends ReaderInput {
  runId: string;
  lane: ResearchLane;
  /** Upstream positioning: HISTORICAL `{ fold?: number, native_cursor? }`, CURRENT_SOURCE `{ fold?, cursor?, candidate_cursor? }`. */
  query: UpstreamQuery;
}

export interface AiNativeSearchReader {
  readonly kind: ReaderSourceKind;
  read(input: SearchReadInput): Promise<ReadResult<ReaderPage>>;
}

/** Historical Search body → page over `native_search.ledger.rows` (empty when the run published no native study). */
export function historicalSearchPage(body: Record<string, unknown>, input: SearchReadInput, kind: ReaderSourceKind): ReadResult<ReaderPage> {
  const native = body.native_search as { ledger?: { total?: number; next_cursor?: string | null } } | undefined;
  const next = native?.ledger?.next_cursor ? { ...input.query, native_cursor: native.ledger.next_cursor } : null;
  const availability = body.availability as { state: string; reason_code: string | null };
  // A3-C item 5 (A3 §13.2): a fixed profile ran no search, so there are no trials to read: NOT_APPLICABLE, never "unavailable".
  const profile = body.source_profile as { state?: string } | undefined;
  const absence = native ? null : profile?.state === "FIXED_PROFILE_NO_SEARCH" ? {
    code: "FIXED_PROFILE_NO_SEARCH",
    detail: "historical search: NOT_APPLICABLE · this run's profile is fixed and ran no search, so it has no trial ledger to read",
  } : absenceOf(availability, "historical search") ?? {
    code: "NATIVE_SEARCH_LEDGER_NOT_PUBLISHED",
    detail: "historical search: this run published no native trial ledger; the response carries its typed source absences",
  };
  const rowsPath = ["native_search", "ledger", "rows"] as const;
  return {
    receipt: makeReadReceipt({
      operation_id: "researchSearchDetailGetV1",
      group: "search_trials",
      source_kind: kind,
      ref: { run_id: input.runId, lane: "HISTORICAL", revision: body.revision as string | null, etag: body.etag as string | null },
      read_at_utc_ms: input.nowUtcMs,
      complete: next === null,
      row_count: rowsAt(body, rowsPath).length,
      absence,
    }),
    data: { body, rowsPath, query: input.query, next, sourceRowCount: native?.ledger?.total ?? null },
  };
}

/** Current-source Search body (or its NOT_APPLICABLE answer) → page over `ledger.trials`. */
export function currentSourceSearchPage(body: Record<string, unknown>, input: SearchReadInput, kind: ReaderSourceKind, singlePage = false): ReadResult<ReaderPage> {
  if (body.schema_version === "research.current-source-not-applicable.v1") {
    const lane = body.lane as { reason_code: string; run_profile: string };
    return {
      receipt: makeReadReceipt({
        operation_id: "researchCurrentSourceSearchGetV1",
        group: "search_trials",
        source_kind: kind,
        ref: { run_id: input.runId, lane: "CURRENT_SOURCE", revision: body.revision as string, etag: body.etag as string },
        read_at_utc_ms: input.nowUtcMs,
        complete: true,
        row_count: 0,
        absence: { code: lane.reason_code, detail: `current-source search not applicable: run profile ${lane.run_profile}` },
      }),
      data: { body, next: null, sourceRowCount: null },
    };
  }
  const ledger = body.ledger as { source_trial_count: number; page: { next_cursor: string | null; has_more: boolean }; availability: { state: string; reason_code: string | null } };
  const upstreamNext = ledger.page.next_cursor ? { ...input.query, cursor: ledger.page.next_cursor } : null;
  const fixtureHasMore = singlePage && ledger.page.has_more;
  const absence = fixtureHasMore
    ? { code: "FIXTURE_SINGLE_PAGE", detail: "the fixture holds one upstream page; later trial pages are not served in FIXTURE mode" }
    : absenceOf(ledger.availability, "current-source trial ledger");
  const rowsPath = ["ledger", "trials"] as const;
  return {
    receipt: makeReadReceipt({
      operation_id: "researchCurrentSourceSearchGetV1",
      group: "search_trials",
      source_kind: kind,
      ref: { run_id: input.runId, lane: "CURRENT_SOURCE", revision: body.revision as string, etag: body.etag as string },
      read_at_utc_ms: input.nowUtcMs,
      complete: !fixtureHasMore && upstreamNext === null,
      row_count: rowsAt(body, rowsPath).length,
      absence,
    }),
    data: { body, rowsPath, query: input.query, next: singlePage ? null : upstreamNext, sourceRowCount: ledger.source_trial_count },
  };
}

@Injectable()
export class ResearchSearchReader implements AiNativeSearchReader {
  readonly kind = "REAL" as const;

  constructor(
    @Inject(ResearchSearchService) private readonly search: Pick<ResearchSearchService, "detail">,
    @Inject(ResearchCurrentSourceService) private readonly currentSource: Pick<ResearchCurrentSourceService, "search">,
    @Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember">,
  ) {}

  async read(input: SearchReadInput): Promise<ReadResult<ReaderPage>> {
    if (input.lane === "HISTORICAL") {
      // A3-C item 5: no `native_limit`. The producer's own native page is the same 200 rows (`native-read.service.ts` search, limit = 200),
      // and an explicit bound on a run without a native ledger is a 400 (`search.service.ts`), which made every fixed run READ_UNAVAILABLE.
      const query = ResearchSearchReadQuerySchema.safeParse({ ...input.query });
      if (!query.success) throw new AiNativeReadError("UNAVAILABLE");
      const raw = await guardedRead(this.workspaces, input, (scope) => this.search.detail(scope, input.runId, query.data));
      const body = validated(ResearchSearchResponseSchema, raw);
      if (body.run_id !== input.runId) throw new AiNativeReadError("UNAVAILABLE");
      return historicalSearchPage(body, input, this.kind);
    }
    const query = ResearchCurrentSourceSearchQuerySchema.safeParse({ ...input.query, limit: SEARCH_UPSTREAM_PAGE_ROWS });
    if (!query.success) throw new AiNativeReadError("UNAVAILABLE");
    const raw = await guardedRead(this.workspaces, input, (scope) => this.currentSource.search(scope, input.runId, query.data, input.signal));
    const body = (raw as { schema_version?: string }).schema_version === "research.current-source-not-applicable.v1"
      ? validated(ResearchCurrentSourceNotApplicableResponseSchema, raw)
      : validated(ResearchCurrentSourceSearchResponseSchema, raw);
    if (body.run_id !== input.runId) throw new AiNativeReadError("UNAVAILABLE");
    return currentSourceSearchPage(body, input, this.kind);
  }
}

export class FixtureSearchReader implements AiNativeSearchReader {
  readonly kind = "FIXTURE" as const;

  constructor(private readonly dir?: string) {}

  async read(input: SearchReadInput): Promise<ReadResult<ReaderPage>> {
    if (input.lane === "HISTORICAL") {
      return {
        receipt: makeReadReceipt({
          operation_id: "researchSearchDetailGetV1",
          group: "search_trials",
          source_kind: this.kind,
          ref: { run_id: input.runId, lane: "HISTORICAL" },
          read_at_utc_ms: input.nowUtcMs,
          complete: true,
          row_count: 0,
          absence: notAvailable("NOT_AVAILABLE_IN_FIXTURE", "no contracts fixture validates as a whole historical Search response"),
        }),
        data: { body: {}, next: null, sourceRowCount: null },
      };
    }
    const body = validated(ResearchCurrentSourceSearchResponseSchema, rebind(readResearchFixture(SEARCH_CURRENT_SOURCE_FIXTURE, this.dir), "run_id", input.runId));
    return currentSourceSearchPage(body, input, this.kind, true);
  }
}
