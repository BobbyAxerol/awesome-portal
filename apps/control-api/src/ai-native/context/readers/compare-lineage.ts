/**
 * S2-B2 readers of V11 §12 group `compare_lineage`, both keyed by a pinned
 * alpha:
 *
 * - `research.read_compare` → `researchCompareGetV1` through
 *   `ResearchCompareService.detail(scope, alphaId, query)` in one of the
 *   upstream modes `attempts`, `markets` or `pair` (a pair names exactly two
 *   runs; the tool requires both to be pinned RUN refs as well);
 * - `research.read_lineage` → `researchAttemptLineageGetV1` through
 *   `ResearchLineageService.read(scope, alphaId, query)` (newest page first,
 *   older pages only through the upstream's own signed `older_cursor`).
 *
 * The lineage read is made without a PortalUser (none is fabricated), so
 * the Engine Atlas routes the upstream joins for a user are its own typed
 * absence; nothing else of the lineage depends on the user.
 *
 * `FixtureCompareReader` / `FixtureLineageReader` serve
 * `research-compare.{attempts,markets,pair-ok}.valid.json` and
 * `research-attempt-lineage.healthy.valid.json` with `alpha.alpha_id` bound
 * to the pinned alpha (FIXTURE), one upstream page each.
 *
 * What it never does: it never writes, never compares runs the session has
 * not pinned, never recomputes a correlation or a metric, never collapses a
 * refused pair into an empty one, and never tells a forbidden alpha from a
 * missing one.
 */

import { Inject, Injectable } from "@nestjs/common";

import { ResearchCompareQuerySchema, ResearchCompareResponseSchema } from "../../../research/compare.contract";
import { ResearchCompareService } from "../../../research/compare.service";
import { ResearchAttemptLineageQuerySchema, ResearchAttemptLineageResponseSchema } from "../../../research/lineage.contract";
import { ResearchLineageService } from "../../../research/lineage.service";
import { WorkspacesRepository } from "../../../repos/workspaces";
import { absenceOf, guardedRead, readResearchFixture, rowsAt, validated, type ReaderPage, type UpstreamQuery } from "./paging";
import { AiNativeReadError, makeReadReceipt, type ReaderInput, type ReaderSourceKind, type ReadResult } from "./receipt";

export const AI_NATIVE_COMPARE_READER = Symbol("AI_NATIVE_COMPARE_READER");
export const AI_NATIVE_LINEAGE_READER = Symbol("AI_NATIVE_LINEAGE_READER");

export type CompareMode = "attempts" | "markets" | "pair";

export const COMPARE_FIXTURES: Record<CompareMode, string> = {
  attempts: "research-compare.attempts.valid.json",
  markets: "research-compare.markets.valid.json",
  pair: "research-compare.pair-ok.valid.json",
};
export const LINEAGE_FIXTURE = "research-attempt-lineage.healthy.valid.json";
export const LINEAGE_UPSTREAM_LIMIT = 128;

export interface CompareReadInput extends ReaderInput {
  alphaId: string;
  mode: CompareMode;
  /** Exactly two run ids in `pair` mode, none otherwise. */
  runIds: readonly string[];
}

export interface LineageReadInput extends ReaderInput {
  alphaId: string;
  /** `{ cursor? }`: the upstream's own `coverage.older_cursor`, verbatim. */
  query: UpstreamQuery;
}

export interface AiNativeCompareReader {
  readonly kind: ReaderSourceKind;
  read(input: CompareReadInput): Promise<ReadResult<ReaderPage>>;
}

export interface AiNativeLineageReader {
  readonly kind: ReaderSourceKind;
  read(input: LineageReadInput): Promise<ReadResult<ReaderPage>>;
}

/** Bind `alpha.alpha_id` of a fixture body to the pinned alpha (FIXTURE only). */
function rebindAlpha(raw: unknown, alphaId: string): unknown {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const body = raw as Record<string, unknown>;
  const alpha = body.alpha;
  if (alpha === null || typeof alpha !== "object" || Array.isArray(alpha)) return raw;
  return { ...body, alpha: { ...(alpha as Record<string, unknown>), alpha_id: alphaId } };
}

function alphaIdOf(body: Record<string, unknown>): unknown {
  return (body.alpha as { alpha_id?: unknown } | undefined)?.alpha_id;
}

export function comparePage(body: Record<string, unknown>, input: CompareReadInput, kind: ReaderSourceKind): ReadResult<ReaderPage> {
  const result = body.result as { mode?: string; state?: string; refusal?: { code?: string } | null };
  const refused = result.state === "REFUSED" && result.refusal?.code
    ? { code: result.refusal.code, detail: "compare pair refused by the upstream: the two runs do not share a comparison contract key" }
    : null;
  return {
    receipt: makeReadReceipt({
      operation_id: "researchCompareGetV1",
      group: "compare_lineage",
      source_kind: kind,
      ref: { alpha_id: input.alphaId, revision: body.revision as string, etag: body.etag as string },
      read_at_utc_ms: input.nowUtcMs,
      complete: true,
      absence: refused ?? absenceOf(body.availability as { state: string; reason_code: string | null }, `compare ${input.mode}`),
    }),
    data: { body, next: null, query: { mode: input.mode, ...(input.runIds.length ? { runs: input.runIds.join(",") } : {}) } },
  };
}

export function lineagePage(body: Record<string, unknown>, input: LineageReadInput, kind: ReaderSourceKind, singlePage = false): ReadResult<ReaderPage> {
  const coverage = body.coverage as { state: string; reason_code: string | null; older_cursor: string | null };
  const counts = body.counts as { total_attempts: number };
  const upstreamNext = coverage.older_cursor ? { cursor: coverage.older_cursor } : null;
  const fixtureHasMore = singlePage && upstreamNext !== null;
  return {
    receipt: makeReadReceipt({
      operation_id: "researchAttemptLineageGetV1",
      group: "compare_lineage",
      source_kind: kind,
      ref: { alpha_id: input.alphaId, revision: body.lineage_revision as string, etag: body.etag as string },
      read_at_utc_ms: input.nowUtcMs,
      complete: upstreamNext === null && !fixtureHasMore,
      row_count: rowsAt(body, ["attempts"]).length,
      absence: fixtureHasMore
        ? { code: "FIXTURE_SINGLE_PAGE", detail: "the fixture holds one upstream page; older lineage pages are not served in FIXTURE mode" }
        : null,
    }),
    data: { body, rowsPath: ["attempts"], query: input.query, next: singlePage ? null : upstreamNext, sourceRowCount: counts.total_attempts },
  };
}

@Injectable()
export class ResearchCompareReader implements AiNativeCompareReader {
  readonly kind = "REAL" as const;

  constructor(
    @Inject(ResearchCompareService) private readonly compare: Pick<ResearchCompareService, "detail">,
    @Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember">,
  ) {}

  async read(input: CompareReadInput): Promise<ReadResult<ReaderPage>> {
    const query = ResearchCompareQuerySchema.safeParse({ mode: input.mode, ...(input.runIds.length ? { runs: input.runIds.join(",") } : {}) });
    if (!query.success) throw new AiNativeReadError("UNAVAILABLE");
    const raw = await guardedRead(this.workspaces, input, (scope) => this.compare.detail(scope, input.alphaId, query.data));
    const body = validated(ResearchCompareResponseSchema, raw);
    if (alphaIdOf(body) !== input.alphaId) throw new AiNativeReadError("UNAVAILABLE");
    return comparePage(body, input, this.kind);
  }
}

@Injectable()
export class ResearchLineageReader implements AiNativeLineageReader {
  readonly kind = "REAL" as const;

  constructor(
    @Inject(ResearchLineageService) private readonly lineage: Pick<ResearchLineageService, "read">,
    @Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember">,
  ) {}

  async read(input: LineageReadInput): Promise<ReadResult<ReaderPage>> {
    const query = ResearchAttemptLineageQuerySchema.safeParse({ ...input.query, limit: LINEAGE_UPSTREAM_LIMIT });
    if (!query.success) throw new AiNativeReadError("UNAVAILABLE");
    // No PortalUser is passed: the upstream answers the Engine Atlas routes as its own typed absence.
    const raw = await guardedRead(this.workspaces, input, (scope) => this.lineage.read(scope, input.alphaId, query.data));
    const body = validated(ResearchAttemptLineageResponseSchema, raw);
    if (alphaIdOf(body) !== input.alphaId) throw new AiNativeReadError("UNAVAILABLE");
    return lineagePage(body, input, this.kind);
  }
}

export class FixtureCompareReader implements AiNativeCompareReader {
  readonly kind = "FIXTURE" as const;

  constructor(private readonly dir?: string) {}

  async read(input: CompareReadInput): Promise<ReadResult<ReaderPage>> {
    const body = validated(ResearchCompareResponseSchema, rebindAlpha(readResearchFixture(COMPARE_FIXTURES[input.mode], this.dir), input.alphaId));
    return comparePage(body, input, this.kind);
  }
}

export class FixtureLineageReader implements AiNativeLineageReader {
  readonly kind = "FIXTURE" as const;

  constructor(private readonly dir?: string) {}

  async read(input: LineageReadInput): Promise<ReadResult<ReaderPage>> {
    const body = validated(ResearchAttemptLineageResponseSchema, rebindAlpha(readResearchFixture(LINEAGE_FIXTURE, this.dir), input.alphaId));
    return lineagePage(body, input, this.kind, true);
  }
}
