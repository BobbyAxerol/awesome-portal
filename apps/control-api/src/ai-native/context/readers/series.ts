/**
 * S2-B2 reader of V11 §12 group `series_episodes`: one named evidence series
 * of a pinned run, as a historical read (`researchEvidenceSeriesGetV1`,
 * kinds EQUITY_OOS, MONTHLY_RETURNS, ROLLING_RETURNS_20, RETURN_DISTRIBUTION,
 * ROLLING_SHARPE_63, ROLLING_BETA_63) or a retained current-source read
 * (`researchCurrentSourceEvidenceSeriesGetV1`, kinds EQUITY, RETURNS,
 * POSITIONS, MONTHLY_RETURNS, ROLLING_RETURNS_20, RETURN_DISTRIBUTION).
 *
 * A series is published already bounded by the upstream (≤ 192 historical
 * points, ≤ 2 000 current-source points) with its own `source_sample`
 * (`source_observation_count`, `emitted_point_count`, `sampling`). The read
 * says `sampled: true` whenever the emitted points are not the full source
 * relation (a sampling other than FULL, or fewer points than observations);
 * points are passed on verbatim and never resampled, interpolated or
 * recomputed. The tool pages the points by offset.
 *
 * `ResearchSeriesReader` calls `ResearchEvidenceService.series` and
 * `ResearchCurrentSourceService.evidenceSeries` in-process (read-only
 * import). `FixtureSeriesReader` answers NOT_AVAILABLE_IN_FIXTURE: no
 * contracts fixture validates as a whole series response.
 *
 * What it never does: it never writes, never recomputes a point, never
 * fills a gap, never turns an unavailable series into an empty AVAILABLE
 * one, and never tells a forbidden run from a missing one.
 */

import { Inject, Injectable } from "@nestjs/common";

import {
  ResearchCurrentSourceEvidenceSeriesResponseSchema,
  ResearchCurrentSourceNotApplicableResponseSchema,
} from "../../../research/current-source.contract";
import { ResearchCurrentSourceService } from "../../../research/current-source.service";
import type { ResearchEvidenceSeriesKind } from "../../../research/evidence.contract";
import { ResearchEvidenceService } from "../../../research/evidence.service";
import { WorkspacesRepository } from "../../../repos/workspaces";
import { absenceOf, guardedRead, notAvailable, rowsAt, validated, type ReaderPage } from "./paging";
import { AiNativeReadError, makeReadReceipt, type ReaderInput, type ReaderSourceKind, type ReadResult } from "./receipt";
import type { ResearchLane } from "./search";
import { seriesOfProducer } from "./evidence";

export const AI_NATIVE_SERIES_READER = Symbol("AI_NATIVE_SERIES_READER");

export const HISTORICAL_SERIES_KINDS = ["EQUITY_OOS", "MONTHLY_RETURNS", "ROLLING_RETURNS_20", "RETURN_DISTRIBUTION", "ROLLING_SHARPE_63", "ROLLING_BETA_63"] as const;
export const CURRENT_SOURCE_SERIES_KINDS = ["EQUITY", "RETURNS", "POSITIONS", "MONTHLY_RETURNS", "ROLLING_RETURNS_20", "RETURN_DISTRIBUTION"] as const;
export const SERIES_KINDS = [...new Set([...HISTORICAL_SERIES_KINDS, ...CURRENT_SOURCE_SERIES_KINDS])] as [string, ...string[]];
export type CurrentSourceSeriesKind = (typeof CURRENT_SOURCE_SERIES_KINDS)[number];

export interface SeriesReadInput extends ReaderInput {
  runId: string;
  lane: ResearchLane;
  kind: string;
}

export interface AiNativeSeriesReader {
  readonly kind: ReaderSourceKind;
  read(input: SeriesReadInput): Promise<ReadResult<ReaderPage>>;
}

/** True when the kind belongs to the lane's published enum. */
export function seriesKindInLane(lane: ResearchLane, kind: string): boolean {
  return lane === "HISTORICAL"
    ? (HISTORICAL_SERIES_KINDS as readonly string[]).includes(kind)
    : (CURRENT_SOURCE_SERIES_KINDS as readonly string[]).includes(kind);
}

/**
 * `sampled` is the upstream's own word, not a judgement: true for a sampling
 * other than FULL / NOT_APPLICABLE, or when fewer points were emitted than
 * the source observed; null when the upstream published no sample facts.
 */
export function seriesSampled(sample: { source_observation_count: number | null; emitted_point_count: number; sampling: string | null } | undefined): boolean | null {
  if (!sample) return null;
  if (sample.sampling !== null && sample.sampling !== "FULL" && sample.sampling !== "NOT_APPLICABLE") return true;
  if (sample.source_observation_count !== null && sample.emitted_point_count < sample.source_observation_count && sample.sampling !== "NOT_APPLICABLE") return true;
  if (sample.sampling === null) return null;
  return false;
}

export function seriesPage(body: Record<string, unknown>, input: SeriesReadInput, kind: ReaderSourceKind): ReadResult<ReaderPage> {
  const historical = input.lane === "HISTORICAL";
  const operation = historical ? "researchEvidenceSeriesGetV1" : "researchCurrentSourceEvidenceSeriesGetV1";
  let absence: { code: string; detail: string } | null;
  let rows = 0;
  let sourceRowCount: number | null = null;
  let sampled: boolean | null = null;
  if (body.schema_version === "research.current-source-not-applicable.v1") {
    const lane = body.lane as { reason_code: string; run_profile: string };
    absence = { code: lane.reason_code, detail: `current-source series not applicable: run profile ${lane.run_profile}` };
  } else {
    const sample = body.source_sample as { source_observation_count: number | null; emitted_point_count: number; sampling: string | null };
    sampled = seriesSampled(sample);
    rows = rowsAt(body, ["values"]).length;
    sourceRowCount = sample.emitted_point_count;
    absence = absenceOf(body.availability as { state: string; reason_code: string | null }, `${historical ? "historical" : "current-source"} series ${input.kind}`);
  }
  // The read is annotated, not rewritten: `sampled` sits beside the verbatim upstream body.
  const annotated: Record<string, unknown> = { ...body, ai_native_sampled: sampled };
  return {
    receipt: makeReadReceipt({
      operation_id: operation,
      group: "series_episodes",
      source_kind: kind,
      ref: {
        run_id: input.runId,
        lane: input.lane,
        revision: typeof body.revision === "string" ? body.revision : null,
        etag: typeof body.etag === "string" ? body.etag : null,
      },
      read_at_utc_ms: input.nowUtcMs,
      complete: true,
      row_count: rows,
      absence,
    }),
    data: { body: annotated, rowsPath: ["values"], query: { kind: input.kind }, next: null, sourceRowCount },
  };
}

@Injectable()
export class ResearchSeriesReader implements AiNativeSeriesReader {
  readonly kind = "REAL" as const;

  constructor(
    @Inject(ResearchEvidenceService) private readonly evidence: Pick<ResearchEvidenceService, "series">,
    @Inject(ResearchCurrentSourceService) private readonly currentSource: Pick<ResearchCurrentSourceService, "evidenceSeries">,
    @Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember">,
  ) {}

  async read(input: SeriesReadInput): Promise<ReadResult<ReaderPage>> {
    if (!seriesKindInLane(input.lane, input.kind)) throw new AiNativeReadError("UNAVAILABLE");
    if (input.lane === "HISTORICAL") {
      const raw = await guardedRead(this.workspaces, input, (scope) => this.evidence.series(scope, input.runId, input.kind as ResearchEvidenceSeriesKind, input.signal));
      // A3-C item 2 (C4): the layered consumer read (unknown keys quarantined; known fields strict; provenance checked).
      const read = seriesOfProducer(raw, input.runId, input.kind);
      if (!read.ok) throw new AiNativeReadError("UNAVAILABLE", { code: read.code, detail: `The producer payload was refused at ${read.path}.` });
      const body = read.data as unknown as Record<string, unknown>;
      return seriesPage(body, input, this.kind);
    }
    const raw = await guardedRead(this.workspaces, input, (scope) =>
      this.currentSource.evidenceSeries(scope, input.runId, input.kind as CurrentSourceSeriesKind, input.signal));
    const isNotApplicable = (raw as { schema_version?: string }).schema_version === "research.current-source-not-applicable.v1";
    const body = isNotApplicable
      ? validated(ResearchCurrentSourceNotApplicableResponseSchema, raw)
      : validated(ResearchCurrentSourceEvidenceSeriesResponseSchema, raw);
    if (body.run_id !== input.runId || (!isNotApplicable && body.kind !== input.kind)) throw new AiNativeReadError("UNAVAILABLE");
    return seriesPage(body, input, this.kind);
  }
}

export class FixtureSeriesReader implements AiNativeSeriesReader {
  readonly kind = "FIXTURE" as const;

  async read(input: SeriesReadInput): Promise<ReadResult<ReaderPage>> {
    if (!seriesKindInLane(input.lane, input.kind)) throw new AiNativeReadError("UNAVAILABLE");
    return {
      receipt: makeReadReceipt({
        operation_id: input.lane === "HISTORICAL" ? "researchEvidenceSeriesGetV1" : "researchCurrentSourceEvidenceSeriesGetV1",
        group: "series_episodes",
        source_kind: this.kind,
        ref: { run_id: input.runId, lane: input.lane },
        read_at_utc_ms: input.nowUtcMs,
        complete: true,
        row_count: 0,
        absence: notAvailable("NOT_AVAILABLE_IN_FIXTURE", "no contracts fixture validates as a whole evidence series response"),
      }),
      data: { body: {}, next: null },
    };
  }
}
