/**
 * S2 reader · V11 §12 group `evidence_claims`: the evidence of one run in
 * one lane, plus the C06 metric wrapper (GAP-A2-14) that every evidence
 * tool uses for `metrics[]` and `oos_performance.metrics[]`.
 *
 * Lanes are separate operations with separate receipts and are never merged
 * (HF-V11-05): HISTORICAL calls `ResearchEvidenceService.bundle(scope, run,
 * kinds)` (the Hub and the named series behind one repository revision
 * fence); CURRENT_SOURCE calls `ResearchCurrentSourceService.evidence(scope,
 * run)` (the retained RS-02 lane). A current-source 409 with its
 * `lane_state` becomes a typed LANE_CONFLICT carried as data; a
 * NOT_APPLICABLE response is a typed absence, never an empty result.
 *
 * Series values are not inlined here (points belong to `research.read_series`);
 * the bundle reports each requested kind's availability and source sample,
 * so its receipt is never complete when series were asked for.
 *
 * C06: `{ metric_id, value_decimal, unit, state, native_reason_code,
 * evidence_ref }` per registry metric, values verbatim (decimal strings
 * untouched, null kept), every upstream availability state kept as is
 * (`PENDING_SOURCE_CALLBACK` and `LEGACY_METADATA_ONLY` included), and the
 * Hub's `enriched_analysis` metrics never merged in.
 *
 * FIXTURE: HISTORICAL serves the NA-05 Hub fixture (`FixtureEvidenceReader`,
 * run id rewritten) with series typed `FIXTURE_NOT_PUBLISHED`; no contracts
 * fixture validates as a current-source evidence response, so that lane
 * answers `FIXTURE_NOT_PUBLISHED`.
 *
 * What it never does: it never computes a metric, never reads methodology
 * claims without a user (the Hub's `claims[]` stays absent, BR-20), never
 * retries, and never caches across actors.
 */

import { Inject, Injectable } from "@nestjs/common";

import {
  ResearchCurrentSourceEvidenceResponseSchema,
  ResearchCurrentSourceNotApplicableResponseSchema,
  type ResearchCurrentSourceEvidenceResponse,
  type ResearchCurrentSourceNotApplicableResponse,
} from "../../../research/current-source.contract";
import { ResearchCurrentSourceService } from "../../../research/current-source.service";
import {
  ResearchEvidenceSeriesResponseSchema,
  type ResearchEvidenceHubResponse,
  type ResearchEvidenceSeriesKind,
} from "../../../research/evidence.contract";
import { ResearchEvidenceService } from "../../../research/evidence.service";
import { WorkspacesRepository } from "../../../repos/workspaces";
import type { AiNativeReadLane } from "../../session.contract";
import { AiNativeEvidenceReadError, FixtureEvidenceReader, hubOfProducer } from "../evidence-reader";
import { readProducerPayload } from "../producer-compat";
import {
  AiNativeReadError,
  assertReaderMember,
  classifyResearchReadError,
  makeReadReceipt,
  type ReaderInput,
  type ReaderSourceKind,
  type ReadResult,
} from "./receipt";

export const AI_NATIVE_EVIDENCE_BUNDLE_READER = Symbol("AI_NATIVE_EVIDENCE_BUNDLE_READER");
export const EVIDENCE_HUB_OPERATION_ID = "researchEvidenceHubGetV1";
export const CURRENT_SOURCE_EVIDENCE_OPERATION_ID = "researchCurrentSourceEvidenceGetV1";

// ---------------------------------------------------------------- C06 wrapper

/** One C06 cell (PACK 05 §6, GAP-A2-14): the published value or its typed absence, never a zero. */
export interface C06MetricCell {
  metric_id: string;
  value_decimal: string | null;
  unit: string;
  state: string;
  native_reason_code: string | null;
  evidence_ref: string;
}

interface RegistryMetric {
  key: string;
  unit: string;
  value: string | null;
  availability: { state: string; reason_code: string | null };
}

/** `<run>@<revision>#<lane>/<registry>/<metric>`: which run, revision and lane a value came from. */
const SERIES_SHAPE = (ResearchEvidenceSeriesResponseSchema._def.schema as typeof ResearchEvidenceSeriesResponseSchema._def.schema).shape;

/**
 * A3-C item 2 (C4): the consumer read of one historical series body: unknown keys quarantined and counted as drift, every
 * known field strict (no optional component is dropped: points, counts and sampling are all critical to a chart).
 */
export function seriesOfProducer(raw: unknown, runId: string, kind: string) {
  const read = readProducerPayload(ResearchEvidenceSeriesResponseSchema, raw, {
    operationId: "researchEvidenceSeriesGetV1",
    critical: { schema_version: SERIES_SHAPE.schema_version, run_id: SERIES_SHAPE.run_id, kind: SERIES_SHAPE.kind, revision: SERIES_SHAPE.revision,
      availability: SERIES_SHAPE.availability },
    versionKeys: ["schema_version"],
    expectedRunId: runId,
    quarantineOptional: false,
  });
  return read.ok && read.data.kind !== kind ? { ok: false as const, code: "PRODUCER_PROVENANCE_MISMATCH" as const, path: "$.kind" } : read;
}

export function evidenceRef(runId: string, revision: string | null, lane: AiNativeReadLane, path: string): string {
  return `${runId}@${revision ?? "UNREVISIONED"}#${lane}/${path}`;
}

export function c06Cells(runId: string, revision: string | null, registry: "metrics" | "oos_performance", metrics: readonly RegistryMetric[]): C06MetricCell[] {
  return metrics.map((metric) => ({
    metric_id: metric.key,
    value_decimal: metric.value,
    unit: metric.unit,
    state: metric.availability.state,
    native_reason_code: metric.availability.reason_code,
    evidence_ref: evidenceRef(runId, revision, "HISTORICAL", `${registry}/${metric.key}`),
  }));
}

/** The Hub's registry v1/v2 `metrics[]` as C06 cells. */
export function hubMetricCells(hub: ResearchEvidenceHubResponse): C06MetricCell[] {
  return c06Cells(hub.run_id, hub.revision, "metrics", hub.metrics);
}

/** The Hub's registry v3 `oos_performance` with C06 cells, or its typed absence when the responder predates it. */
export function hubOosPerformance(hub: ResearchEvidenceHubResponse): Record<string, unknown> {
  const oos = hub.oos_performance;
  if (!oos) return { state: "NOT_PUBLISHED", reason_code: "OOS_PERFORMANCE_NOT_IN_RESPONSE" };
  return {
    registry_version: oos.registry_version,
    availability: oos.availability,
    scope_locator: oos.scope_locator,
    report_locator: oos.report_locator,
    return_sample: oos.return_sample,
    metrics: c06Cells(hub.run_id, hub.revision, "oos_performance", oos.metrics),
  };
}

/** The Hub's run claim, and the methodology claims typed absent when the Hub was read without a user (BR-20). */
export function hubClaims(hub: ResearchEvidenceHubResponse): Record<string, unknown> {
  return {
    claim: hub.claim,
    methodology_claims: hub.claims ?? { state: "NOT_AVAILABLE_IN_PROCESS", reason: "Methodology claims need a signed-in user context; they were not read." },
  };
}

// ---------------------------------------------------------------- bundle reader

export interface EvidenceBundleReadInput extends ReaderInput {
  runId: string;
  lane: AiNativeReadLane;
  seriesKinds: readonly ResearchEvidenceSeriesKind[];
}

export interface EvidenceSeriesFacts {
  kind: ResearchEvidenceSeriesKind;
  availability: { state: string; reason_code: string | null } | { state: "FIXTURE_NOT_PUBLISHED"; reason_code: null };
  source_sample: unknown;
  revision: string | null;
}

export type EvidenceBundleData =
  | { lane: "HISTORICAL"; hub: ResearchEvidenceHubResponse; series: EvidenceSeriesFacts[]; candle_overview: unknown }
  | { lane: "CURRENT_SOURCE"; evidence: ResearchCurrentSourceEvidenceResponse | ResearchCurrentSourceNotApplicableResponse | null };

export interface AiNativeEvidenceBundleReader {
  readonly kind: ReaderSourceKind;
  read(input: EvidenceBundleReadInput): Promise<ReadResult<EvidenceBundleData>>;
}

function historicalReceipt(source: ReaderSourceKind, input: EvidenceBundleReadInput, hub: ResearchEvidenceHubResponse) {
  return makeReadReceipt({
    operation_id: EVIDENCE_HUB_OPERATION_ID,
    group: "evidence_claims",
    source_kind: source,
    ref: { run_id: input.runId, lane: "HISTORICAL", revision: hub.revision, etag: hub.etag },
    read_at_utc_ms: input.nowUtcMs,
    // Series values are left to `research.read_series`: asked-for series make this read incomplete.
    complete: input.seriesKinds.length === 0,
  });
}

function currentSourceAbsent(evidence: ResearchCurrentSourceNotApplicableResponse) {
  return {
    code: evidence.availability.reason_code,
    detail: `current-source evidence is NOT_APPLICABLE for profile ${evidence.lane.run_profile}`,
  };
}

@Injectable()
export class ResearchEvidenceBundleReader implements AiNativeEvidenceBundleReader {
  readonly kind = "REAL" as const;

  constructor(
    @Inject(ResearchEvidenceService) private readonly evidence: Pick<ResearchEvidenceService, "bundle">,
    @Inject(ResearchCurrentSourceService) private readonly currentSource: Pick<ResearchCurrentSourceService, "evidence">,
    @Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember">,
  ) {}

  async read(input: EvidenceBundleReadInput): Promise<ReadResult<EvidenceBundleData>> {
    await assertReaderMember(this.workspaces, input);
    const scope = { workspaceId: input.workspaceId, actorUserId: input.actorUserId };
    if (input.lane === "CURRENT_SOURCE") {
      let raw: unknown;
      try {
        raw = await this.currentSource.evidence(scope, input.runId, input.signal);
      } catch (error) {
        throw classifyResearchReadError(error) ?? error;
      }
      const notApplicable = ResearchCurrentSourceNotApplicableResponseSchema.safeParse(raw);
      const evidence = notApplicable.success ? notApplicable.data : ResearchCurrentSourceEvidenceResponseSchema.safeParse(raw).data;
      if (!evidence || evidence.run_id !== input.runId) throw new AiNativeReadError("UNAVAILABLE");
      return {
        receipt: makeReadReceipt({
          operation_id: CURRENT_SOURCE_EVIDENCE_OPERATION_ID,
          group: "evidence_claims",
          source_kind: "REAL",
          ref: { run_id: input.runId, lane: "CURRENT_SOURCE", revision: evidence.revision, etag: evidence.etag },
          read_at_utc_ms: input.nowUtcMs,
          complete: true,
          absence: notApplicable.success ? currentSourceAbsent(notApplicable.data) : null,
        }),
        data: { lane: "CURRENT_SOURCE", evidence },
      };
    }
    let bundle: Awaited<ReturnType<ResearchEvidenceService["bundle"]>>;
    try {
      bundle = await this.evidence.bundle(scope, input.runId, input.seriesKinds, input.signal);
    } catch (error) {
      throw classifyResearchReadError(error) ?? error;
    }
    // A3-C item 2 (C4): layered consumer reads; a refusal is the typed UNAVAILABLE with its producer code (never a path or a value).
    const hub = hubOfProducer(bundle.hub, input.runId);
    if (!hub.ok) throw new AiNativeReadError("UNAVAILABLE", { code: hub.code, detail: `The producer payload was refused at ${hub.path}.` });
    const series: EvidenceSeriesFacts[] = [];
    for (const kind of input.seriesKinds) {
      const parsed = seriesOfProducer(bundle.series.get(kind), input.runId, kind);
      if (!parsed.ok) throw new AiNativeReadError("UNAVAILABLE", { code: parsed.code, detail: `The producer payload was refused at ${parsed.path}.` });
      series.push({ kind, availability: parsed.data.availability, source_sample: parsed.data.source_sample, revision: parsed.data.revision });
    }
    return {
      receipt: historicalReceipt("REAL", input, hub.data),
      data: { lane: "HISTORICAL", hub: hub.data, series, candle_overview: bundle.candleOverview },
    };
  }
}

export class FixtureEvidenceBundleReader implements AiNativeEvidenceBundleReader {
  readonly kind = "FIXTURE" as const;

  constructor(private readonly hubs: FixtureEvidenceReader = new FixtureEvidenceReader()) {}

  async read(input: EvidenceBundleReadInput): Promise<ReadResult<EvidenceBundleData>> {
    if (input.lane === "CURRENT_SOURCE") {
      return {
        receipt: makeReadReceipt({
          operation_id: CURRENT_SOURCE_EVIDENCE_OPERATION_ID,
          group: "evidence_claims",
          source_kind: "FIXTURE",
          ref: { run_id: input.runId, lane: "CURRENT_SOURCE" },
          read_at_utc_ms: input.nowUtcMs,
          complete: false,
          absence: { code: "FIXTURE_NOT_PUBLISHED", detail: "No contracts fixture publishes current-source evidence; nothing was read." },
        }),
        data: { lane: "CURRENT_SOURCE", evidence: null },
      };
    }
    let hub: ResearchEvidenceHubResponse;
    try {
      hub = (await this.hubs.read({ actorUserId: input.actorUserId, workspaceId: input.workspaceId, runId: input.runId })).hub;
    } catch (error) {
      const compat = error instanceof AiNativeEvidenceReadError ? error.compat : null;
      throw new AiNativeReadError("UNAVAILABLE", compat ? { code: compat.code, detail: `The producer payload was refused at ${compat.path}.` } : null);
    }
    const series: EvidenceSeriesFacts[] = input.seriesKinds.map((kind) => ({
      kind, availability: { state: "FIXTURE_NOT_PUBLISHED", reason_code: null }, source_sample: null, revision: null,
    }));
    return {
      receipt: historicalReceipt("FIXTURE", input, hub),
      data: { lane: "HISTORICAL", hub, series, candle_overview: { state: "FIXTURE_NOT_PUBLISHED" } },
    };
  }
}
