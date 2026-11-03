/**
 * S3-B1 · market context bindings and bounded bars (DX-92, DX-93; V11 §15.3,
 * §11.2 `POST /market-context/resolve`, `GET /market-context/{ref}/bars`).
 *
 * Three resolvers, one binding shape:
 * - VENUE: public venue klines through `ExecutionMarketCandlesService`
 *   (read-only import; bounded, cached, flag-gated). Availability is probed
 *   at the range edges; gaps are learned while reading pages, never filled.
 * - DATASET: the research dataset index metadata and (A3 U-R5) bounded
 *   bars of the approved HMD reader (`research.dataset-bars.v1`, the source a
 *   run's P08 snapshot is sealed from). Both need a `PortalUser`: the
 *   request's on the user-facing route; on the agent path, and for every bar
 *   read, the reading actor re-read by id (BR-20 `readerPerson`) after a
 *   workspace membership check. The binding pins the source revision; a read
 *   against another revision is refused (resolve again). Only closed bars
 *   are served; the unclosed tail ends the read, it is never a gap.
 * - FIXTURE: `fixture-600 · seed 20261008`, only behind
 *   `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE`, labelled FIXTURE everywhere.
 *
 * What this service never does: generate or fill a price, resample, round a
 * decimal, read a registered alpha, tell a foreign binding from a missing one
 * (one neutral answer), or return more than 2 048 bars per page / 8 192 bars
 * per scan.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import type { PortalUser } from "../../domain";
import { ResearchDatasetBarsError } from "../../research/dataset-bars.client";
import { MARKET_CANDLE_INTERVAL_MS, type MarketCandleInterval } from "../../execution/market-candles.service";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AiNativeClock } from "../clock";
import { sha256Digest } from "../context/canonical";
import { readerPerson } from "../context/readers/reader-person";
import { AI_NATIVE_RUNNER_ACTOR_RESOLVER, type AiNativeRunnerActorResolver } from "../experiments/dispatch/runner-actor";
import { newAiNativeId } from "../ids";
import {
  AI_NATIVE_ANALYSIS_LIMITS,
  AiNativeMarketBindingSchema,
  type AiNativeBar,
  type AiNativeBarGap,
  type AiNativeBarsPage,
  type AiNativeMarketAvailability,
  type AiNativeMarketBinding,
  type AiNativeMarketResolveRequest,
  type AiNativeUtcRange,
} from "../session.contract";
import { AI_NATIVE_ANALYSIS_STORE, analysisNotReadable, type AiNativeAnalysisStore, type AiNativeAnalysisTx } from "./analysis.store";
import {
  AI_NATIVE_DATASET_BARS,
  AI_NATIVE_DATASET_METADATA,
  AI_NATIVE_VENUE_CANDLES,
  type AiNativeDatasetBarsPort,
  type AiNativeDatasetBarsRead,
  type AiNativeDatasetMetadataPort,
  type AiNativeVenueCandlesPort,
} from "./analysis.ports";
import { gapsWithin } from "./episodes.engine";
import { FIXTURE_SNAPSHOT_REF, fixtureAvailability, fixtureBars } from "./market-fixture";

/** Upper bound of a binding's range, in bars (pages and scans walk inside it). */
export const MAXIMUM_BINDING_BARS = 200_000;
export const MARKET_RESOLVE_OPERATION_ID = "aiNativeMarketContextResolveV1";
export const MARKET_BARS_OPERATION_ID = "aiNativeMarketContextBarsV1";
export const MARKET_EPISODES_OPERATION_ID = "aiNativeMarketContextEpisodesV1";

export class MarketRangeUnavailable extends AiNativeError {
  constructor(message: string, readonly availableRange: AiNativeUtcRange | null) {
    super("MARKET_RANGE_UNAVAILABLE", message, 409);
    this.name = "MarketRangeUnavailable";
  }
}

export class MarketSourceUnavailable extends AiNativeError {
  constructor(message: string, readonly retryAfterMs: number) {
    super("ANALYSIS_RESOURCE_UNAVAILABLE", message, 503);
    this.name = "MarketSourceUnavailable";
  }
}

export function notResolvable(message: string): AiNativeError {
  return new AiNativeError("MARKET_BINDING_NOT_RESOLVABLE", message, 422);
}

/** A typed absence for the agent path when a resolver needs a PortalUser (BR-20 pattern). */
export class MarketNotAvailableInProcess extends AiNativeError {
  constructor() {
    super("MARKET_BINDING_NOT_RESOLVABLE", "Dataset bindings are resolved from the data picker; the agent cannot read dataset metadata.", 422);
    this.name = "MarketNotAvailableInProcess";
  }
}

export interface MarketActor {
  actorUserId: string;
  workspaceId: string;
}

/** A3 U-R5: what a DATASET read answered for, so a consumer can cite it (source revision, clock, each read's content digest). */
export interface AiNativeMarketReadReceipt {
  operation_id: "researchDatasetBarsV1";
  dataset_id: string;
  source_digest: string;
  dataset_release_id: string | null;
  reader_version: string | null;
  clock_basis: "UTC_FIXED_INTERVAL_OPEN_TIME_V1";
  interval_convention: "OPEN_TIME_HALF_OPEN_V1";
  closed_bar_policy: "INTERVAL_END_AT_OR_BEFORE_AS_OF_V1";
  value_encoding: "FLOAT64_SHORTEST_DECIMAL_V1";
  units: "NOT_PUBLISHED";
  as_of_utc_ms: number;
  content_digests: string[];
  /** First slot not served because its interval had not closed at `as_of_utc_ms`; null when the read reached its end. */
  unclosed_from_utc_ms: number | null;
}

/** Options of a scan: who reads (the ACL and the signed person of a DATASET read), and warmup bars before the start, kept apart. */
export interface MarketScanOptions {
  reader?: MarketActor;
  warmupBars?: number;
}

/** Bars of one bounded scan, ready for an episode scan or a job. */
export interface MarketScan {
  binding: AiNativeMarketBinding;
  bars: AiNativeBar[];
  gaps: AiNativeBarGap[];
  scanStartUtcMs: number;
  /** Open time after the last bar read, or null at the range end. */
  nextCursor: string | null;
  coverage: "COMPLETE" | "PARTIAL";
  digest: string;
  /** S10-C1 (BR-42, F6-02): when the last page was read (UTC ms); optional for scans built elsewhere. */
  asOfUtcMs?: number;
  /** A3 U-R5: DATASET scans only. */
  receipt?: AiNativeMarketReadReceipt;
  /** A3 U-R5: bars in `[startUtcMs, scanStartUtcMs)` when warmup was asked for; never mixed into `bars`. */
  warmup?: { startUtcMs: number; bars: AiNativeBar[]; gaps: AiNativeBarGap[] };
}

interface BarsRead {
  bars: AiNativeBar[];
  nextUtcMs: number | null;
  reasonCode: string | null;
  /** End of the slots this read accounts for (gaps are counted up to it): the closed end of a DATASET read. */
  coveredEndUtcMs?: number;
  dataset?: AiNativeDatasetBarsRead;
}

export function parseBarsCursor(cursor: string | undefined | null, binding: AiNativeMarketBinding): number {
  if (cursor === undefined || cursor === null) return binding.range.start_inclusive_utc_ms;
  const match = /^t:([0-9]{1,16})$/.exec(cursor);
  const value = match ? Number(match[1]) : Number.NaN;
  if (!Number.isSafeInteger(value) || value < binding.range.start_inclusive_utc_ms || value >= binding.range.end_exclusive_utc_ms
    || (value - binding.range.start_inclusive_utc_ms) % binding.interval_ms !== 0) {
    throw new AiNativeError("AI_NATIVE_ANALYSIS_INVALID", "The cursor does not belong to this market context.", 400);
  }
  return value;
}

@Injectable()
export class AiNativeMarketContextService {
  constructor(
    @Inject(AI_NATIVE_ANALYSIS_STORE) private readonly store: AiNativeAnalysisStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE_FIXTURE_EVIDENCE">,
    @Optional() @Inject(AI_NATIVE_VENUE_CANDLES) private readonly venue: AiNativeVenueCandlesPort | null = null,
    @Optional() @Inject(AI_NATIVE_DATASET_METADATA) private readonly datasets: AiNativeDatasetMetadataPort | null = null,
    @Optional() @Inject(AI_NATIVE_DATASET_BARS) private readonly datasetBars: AiNativeDatasetBarsPort | null = null,
    @Optional() @Inject(AI_NATIVE_RUNNER_ACTOR_RESOLVER) private readonly people: Pick<AiNativeRunnerActorResolver, "resolve"> | null = null,
  ) {}

  /** `portalUser` is present on the user-facing route only; the agent path passes null. */
  async resolve(actor: MarketActor, request: AiNativeMarketResolveRequest, portalUser: PortalUser | null): Promise<{ binding: AiNativeMarketBinding; replayed: boolean }> {
    const digest = sha256Digest({ ...request, idempotency_key: undefined });
    const prior = await this.store.withActor(actor, "read", (tx) => tx.findBindingByKey(actor.workspaceId, actor.actorUserId, request.idempotency_key));
    if (prior) {
      if (prior.request_digest !== digest) throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was used for a different market context.", 409);
      return { binding: prior.body, replayed: true };
    }
    const intervalMs = MARKET_CANDLE_INTERVAL_MS[request.timeframe as MarketCandleInterval];
    const { start_inclusive_utc_ms: start, end_exclusive_utc_ms: end } = request.range;
    if ((end - start) % intervalMs !== 0 || start % intervalMs !== 0) throw notResolvable("The range must start and end on bar boundaries of the timeframe.");
    const expectedBars = (end - start) / intervalMs;
    if (expectedBars > MAXIMUM_BINDING_BARS) throw notResolvable(`The range holds more than ${MAXIMUM_BINDING_BARS} bars; choose a shorter range.`);

    let availability: AiNativeMarketAvailability;
    let snapshot: AiNativeMarketBinding["snapshot"];
    let operations: string[];
    if (request.source_kind === "FIXTURE") {
      if (this.config.FEATURE_AI_NATIVE_FIXTURE_EVIDENCE !== "true") throw notResolvable("Fixture bars are not enabled in this deployment.");
      const span = fixtureAvailability(intervalMs);
      const first = Math.max(start, span.first);
      const lastExclusive = Math.min(end, span.endExclusive);
      if (first >= lastExclusive) {
        throw new MarketRangeUnavailable("The fixture snapshot has no bar in this range.", { start_inclusive_utc_ms: span.first, end_exclusive_utc_ms: span.endExclusive });
      }
      const bars = fixtureBars(intervalMs).bars.filter((bar) => bar.t_open_utc_ms >= start && bar.t_open_utc_ms < end);
      const gaps = gapsWithin(bars, intervalMs, start, end);
      availability = {
        state: gaps.length === 0 ? "AVAILABLE" : "PARTIAL",
        first_available_utc_ms: bars[0]?.t_open_utc_ms ?? null,
        last_available_utc_ms: bars.at(-1)?.t_open_utc_ms ?? null,
        expected_bars: expectedBars,
        gaps_known: true,
        gaps,
        reason_code: gaps.length === 0 ? null : "FIXTURE_KNOWN_GAP",
      };
      snapshot = { ref: FIXTURE_SNAPSHOT_REF, digest: fixtureBars(intervalMs).digest };
      operations = ["aiNativeMarketFixtureV1"];
    } else if (request.source_kind === "VENUE") {
      if (!this.venue) throw notResolvable("Venue candles are not available in this deployment.");
      const query = { venue: request.venue!, symbol: request.symbol, interval: request.timeframe as MarketCandleInterval };
      const [head, tail] = [
        await this.venue.candles({ ...query, fromMs: start, toMs: end - 1, limit: 1 }, this.clock.now()),
        await this.venue.candles({ ...query, fromMs: null, toMs: end - 1, limit: 1 }, this.clock.now()),
      ];
      for (const envelope of [head, tail]) {
        if (envelope.state === "UNAVAILABLE") {
          if (envelope.retryable) throw new MarketSourceUnavailable(`Venue candles are unavailable right now (${envelope.reason_code ?? "UNKNOWN"}); retry shortly.`, 5_000);
          throw notResolvable(`Venue candles cannot be read (${envelope.reason_code ?? "UNKNOWN"}).`);
        }
      }
      const firstBar = head.candles[0] ?? null;
      const lastBar = tail.candles.at(-1) ?? null;
      if (!firstBar || !lastBar || firstBar.t >= end || lastBar.t < start) {
        throw new MarketRangeUnavailable(`The venue has no bar of ${request.symbol} in this range (${head.reason_code ?? tail.reason_code ?? "NONE_IN_WINDOW"}).`, null);
      }
      availability = {
        state: firstBar.t === start && lastBar.t === end - intervalMs ? "AVAILABLE" : "PARTIAL",
        first_available_utc_ms: firstBar.t,
        last_available_utc_ms: lastBar.t,
        expected_bars: expectedBars,
        gaps_known: false,
        gaps: [],
        reason_code: null,
      };
      snapshot = { ref: `${request.venue} ${head.source.endpoint} ${head.source.instrument}`.slice(0, 200), digest: null };
      operations = ["executionMarketCandlesV1"];
    } else {
      const person = portalUser ?? await this.personOf(actor.actorUserId).catch(() => null);
      if (!person || !this.datasets) throw new MarketNotAvailableInProcess();
      let metadata;
      try {
        metadata = await this.datasets.metadata(person, {
          workspace_id: actor.workspaceId, dataset_id: request.dataset_id!, symbol: request.symbol, timeframe: request.timeframe,
          start_utc_ms: start, end_exclusive_utc_ms: end, warmup_bars: 0,
        });
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (status === 400) throw notResolvable("The dataset, symbol or timeframe is not in the catalog.");
        throw new MarketSourceUnavailable("Dataset metadata is unavailable right now; retry shortly.", 5_000);
      }
      if (metadata.availability !== "AVAILABLE") {
        const verified = metadata.verified_range ?? null;
        throw new MarketRangeUnavailable(`The dataset does not publish this range (${metadata.reason_code ?? "NOT_PUBLISHED"}).`,
          verified ? { start_inclusive_utc_ms: verified.start_utc_ms, end_exclusive_utc_ms: verified.end_exclusive_utc_ms } : null);
      }
      const bars = metadata.bars ?? 0;
      availability = {
        state: bars === expectedBars ? "AVAILABLE" : "PARTIAL",
        first_available_utc_ms: metadata.first_bar_utc_ms,
        last_available_utc_ms: metadata.last_bar_utc_ms,
        expected_bars: expectedBars,
        gaps_known: false,
        gaps: [],
        reason_code: bars === expectedBars ? null : "DATASET_BARS_FEWER_THAN_EXPECTED",
      };
      const revision = metadata.catalog_revision;
      snapshot = {
        ref: `dataset ${request.dataset_id} ${revision ?? "catalog revision not published"}`.slice(0, 200),
        digest: revision !== null && /^sha256:[0-9a-f]{64}$/.test(revision) ? revision : null,
      };
      operations = ["researchDatasetBarMetadataV1"];
      if (this.datasetBars) {
        // A3 U-R5: one first-bar read pins the source revision every later page is read against.
        const probe = await this.datasetRead(person, {
          dataset_id: request.dataset_id!, symbol: request.symbol, timeframe: request.timeframe, start_utc_ms: start,
          end_exclusive_utc_ms: end, warmup_bars: 0, max_bars: 1, expected_source_digest: null,
        });
        const release = probe.source.dataset_release_id ?? "release not published";
        snapshot = {
          ref: `dataset ${request.dataset_id} ${release} · index ${revision ?? "not published"}`.slice(0, 200),
          digest: probe.source.source_digest,
        };
        operations = ["researchDatasetBarMetadataV1", "researchDatasetBarsV1"];
      }
    }

    const now = this.clock.now();
    const binding = AiNativeMarketBindingSchema.parse({
      schema_version: "ai_native.market_binding.v1",
      binding_ref: newAiNativeId("mkt"),
      workspace_id: actor.workspaceId,
      source_kind: request.source_kind,
      venue: request.venue ?? null,
      dataset_id: request.dataset_id ?? null,
      symbol: request.symbol,
      timeframe: request.timeframe,
      interval_ms: intervalMs,
      range: request.range,
      clock: "UTC",
      cutoff_utc_ms: request.cutoff_utc_ms ?? null,
      selection_label: request.selection_label ?? null,
      snapshot,
      availability,
      resolver: { operation_ids: operations },
      acl: { workspace_id: actor.workspaceId, actor_user_id: actor.actorUserId },
      resolved_at_utc_ms: now,
    });
    await this.store.withActor(actor, "write", async (tx) => {
      await tx.insertBinding({
        binding_ref: binding.binding_ref, workspace_id: actor.workspaceId, actor_user_id: actor.actorUserId, source_kind: binding.source_kind,
        body: binding, idempotency_key: request.idempotency_key, request_digest: digest, created_at_utc_ms: now,
      });
      await tx.insertAudit({ audit_id: newAiNativeId("aud"), workspace_id: actor.workspaceId, actor_user_id: actor.actorUserId,
        operation_id: MARKET_RESOLVE_OPERATION_ID, effect_class: "READ_AUTHORIZED", target_ref: binding.binding_ref, outcome: "APPLIED",
        reason_code: null, created_at: now });
    });
    return { binding, replayed: false };
  }

  /** The binding when it belongs to the actor's workspace; one neutral 404 otherwise. */
  async binding(actor: MarketActor, bindingRef: string): Promise<AiNativeMarketBinding> {
    return this.store.withActor(actor, "read", (tx) => this.bindingIn(tx, actor.workspaceId, bindingRef));
  }

  async bindingIn(tx: AiNativeAnalysisTx, workspaceId: string, bindingRef: string): Promise<AiNativeMarketBinding> {
    const row = await tx.getBinding(bindingRef);
    if (!row || row.workspace_id !== workspaceId) throw analysisNotReadable();
    return row.body;
  }

  /** One bounded page (≤ 2 048 bars, default 512). */
  async barsPage(actor: MarketActor, bindingRef: string, cursor: string | undefined, limit: number): Promise<AiNativeBarsPage> {
    const binding = await this.binding(actor, bindingRef);
    return this.pageOf(binding, cursor, Math.min(limit, AI_NATIVE_ANALYSIS_LIMITS.barsPageMax), actor);
  }

  /** `reader` is who reads a DATASET page (its ACL and signed person); the binding's resolver when absent. */
  async pageOf(binding: AiNativeMarketBinding, cursor: string | undefined, limit: number, reader?: MarketActor): Promise<AiNativeBarsPage> {
    const from = parseBarsCursor(cursor, binding);
    const read = await this.read(binding, from, limit, reader);
    const pageEnd = read.coveredEndUtcMs ?? read.nextUtcMs ?? binding.range.end_exclusive_utc_ms;
    const gaps = gapsWithin(read.bars, binding.interval_ms, from, pageEnd);
    const next = read.nextUtcMs === null ? null : `t:${read.nextUtcMs}`;
    const page: AiNativeBarsPage = {
      schema_version: "ai_native.bars_page.v1",
      binding_ref: binding.binding_ref,
      source_kind: binding.source_kind,
      symbol: binding.symbol,
      timeframe: binding.timeframe,
      interval_ms: binding.interval_ms,
      range: binding.range,
      cursor: cursor ?? null,
      bars: read.bars,
      coverage: next === null && gaps.length === 0 && read.reasonCode === null ? "COMPLETE" : "PARTIAL",
      next_cursor: next,
      sampling: "NONE",
      gaps,
      reason_code: read.reasonCode,
      as_of_utc_ms: this.clock.now(),
      etag: "",
    };
    page.etag = `W/"aibars_${sha256Digest([binding.binding_ref, page.cursor, limit, sha256Digest(read.bars), gaps, read.reasonCode]).slice(7, 47)}"`;
    return page;
  }

  /** Up to `maxBars` (≤ 8 192) bars from `cursorFrom`, walking pages; never fills a gap. */
  async scan(binding: AiNativeMarketBinding, cursorFrom: string | null | undefined, maxBars: number | null | undefined, options: MarketScanOptions = {}): Promise<MarketScan> {
    const limit = Math.min(maxBars ?? AI_NATIVE_ANALYSIS_LIMITS.scanBarsMax, AI_NATIVE_ANALYSIS_LIMITS.scanBarsMax);
    const start = parseBarsCursor(cursorFrom, binding);
    const warmupBars = Math.min(Math.max(0, Math.trunc(options.warmupBars ?? 0)), AI_NATIVE_ANALYSIS_LIMITS.barsPageMax);
    const bars: AiNativeBar[] = [];
    const datasetReads: AiNativeDatasetBarsRead[] = [];
    let warmup: MarketScan["warmup"];
    let from: number | null = start;
    let coveredEnd: number | null = null;
    let unclosed = false;
    let first = true;
    // A3 U-R5: `maxBars` counts bars, so a gap would carry the scan past the slot window the causal check admitted. When
    // that window ends at or before the binding cutoff, the scan never reads a bar whose interval ends after the cutoff.
    const rangeEnd = binding.range.end_exclusive_utc_ms;
    const cutoffEnd = binding.cutoff_utc_ms === null ? null : Math.floor(binding.cutoff_utc_ms / binding.interval_ms) * binding.interval_ms;
    const slotEnd = Math.min(rangeEnd, start + limit * binding.interval_ms);
    const stopAt = cutoffEnd !== null && slotEnd <= cutoffEnd && cutoffEnd < rangeEnd ? cutoffEnd : rangeEnd;
    while (from !== null && from < stopAt && bars.length < limit) {
      const read: BarsRead = await this.read(binding, from, Math.min(AI_NATIVE_ANALYSIS_LIMITS.barsPageMax, limit - bars.length), options.reader,
        first ? warmupBars : 0, stopAt);
      first = false;
      if (read.dataset) datasetReads.push(read.dataset);
      bars.push(...read.bars);
      coveredEnd = read.coveredEndUtcMs ?? null;
      if (read.dataset?.viewport.unclosed_from_utc_ms != null) unclosed = true;
      if (read.reasonCode !== null && read.bars.length === 0) break;
      from = read.nextUtcMs;
    }
    if (warmupBars > 0) {
      const warmupStart = Math.max(0, start - warmupBars * binding.interval_ms);
      const section = datasetReads[0]?.warmup;
      const lead = section
        ? section.bars.map((bar) => ({ ...bar, source_kind: "DATASET" as const }))
        : (await this.read(binding, warmupStart, warmupBars, options.reader, 0, start)).bars.filter((bar) => bar.t_open_utc_ms < start);
      warmup = { startUtcMs: warmupStart, bars: lead, gaps: gapsWithin(lead, binding.interval_ms, warmupStart, start) };
    }
    if (from === null && stopAt < rangeEnd && !unclosed) from = stopAt;
    const nextCursor = from === null ? null : `t:${from}`;
    const scanEnd = from ?? coveredEnd ?? rangeEnd;
    const gaps = gapsWithin(bars, binding.interval_ms, start, scanEnd);
    const last = datasetReads.at(-1);
    return {
      binding,
      bars,
      gaps,
      scanStartUtcMs: start,
      nextCursor,
      coverage: nextCursor === null && gaps.length === 0 && !unclosed ? "COMPLETE" : "PARTIAL",
      digest: sha256Digest(bars),
      asOfUtcMs: this.clock.now(), // S10-C1 (F6-02)
      ...(last ? { receipt: this.receiptOf(binding, datasetReads, last.viewport.unclosed_from_utc_ms) } : {}),
      ...(warmup ? { warmup } : {}),
    };
  }

  /**
   * Bars in `[from, end)` (the range end unless a warmup read names its own), at most `limit`; `nextUtcMs` is the
   * first slot not read, null at the range end. `warmupBars` applies to a DATASET read only (its own section).
   */
  private async read(binding: AiNativeMarketBinding, from: number, limit: number, reader?: MarketActor, warmupBars = 0,
    endExclusive?: number): Promise<BarsRead> {
    const end = endExclusive ?? binding.range.end_exclusive_utc_ms;
    if (binding.source_kind === "DATASET") return this.readDataset(binding, from, end, limit, reader, warmupBars);
    if (binding.source_kind === "FIXTURE") {
      const all = fixtureBars(binding.interval_ms).bars;
      const bars = all.filter((bar) => bar.t_open_utc_ms >= from && bar.t_open_utc_ms < end).slice(0, limit);
      const last = bars.at(-1);
      const remaining = all.some((bar) => bar.t_open_utc_ms > (last?.t_open_utc_ms ?? from - 1) && bar.t_open_utc_ms < end);
      const next = last && bars.length === limit && remaining && last.t_open_utc_ms + binding.interval_ms < end ? last.t_open_utc_ms + binding.interval_ms : null;
      return { bars, nextUtcMs: next, reasonCode: null };
    }
    if (!this.venue) throw new MarketSourceUnavailable("Venue candles are not available in this deployment.", 60_000);
    const envelope = await this.venue.candles({
      venue: binding.venue!, symbol: binding.symbol, interval: binding.timeframe as MarketCandleInterval, fromMs: from, toMs: end - 1, limit,
    }, this.clock.now());
    if (envelope.state === "UNAVAILABLE") {
      if (envelope.retryable) throw new MarketSourceUnavailable(`Venue candles are unavailable right now (${envelope.reason_code ?? "UNKNOWN"}); retry shortly.`, 5_000);
      throw new MarketRangeUnavailable(`Venue candles cannot be read (${envelope.reason_code ?? "UNKNOWN"}).`, null);
    }
    const bars: AiNativeBar[] = envelope.candles
      .filter((candle) => candle.t >= from && candle.t < end)
      .slice(0, limit)
      .map((candle) => ({ t_open_utc_ms: candle.t, open: candle.o, high: candle.h, low: candle.l, close: candle.c, volume: candle.v, source_kind: "VENUE" as const }));
    const last = bars.at(-1);
    // A page cut by the limit or by the venue read's own budget continues after its last bar; it is never called the end.
    const cut = bars.length === limit || envelope.coverage.truncated;
    const next = last && cut && last.t_open_utc_ms + binding.interval_ms < end ? last.t_open_utc_ms + binding.interval_ms : null;
    return { bars, nextUtcMs: next, reasonCode: envelope.state === "EMPTY" ? envelope.reason_code : null };
  }

  /**
   * A3 U-R5: one DATASET page. The reader must still be a member of the binding's workspace and an account that may
   * read now; the read is signed as that person and pinned to the binding's source revision.
   */
  private async readDataset(binding: AiNativeMarketBinding, from: number, end: number, limit: number, readerOrNull: MarketActor | undefined,
    warmupBars: number): Promise<BarsRead> {
    if (!this.datasetBars) {
      return { bars: [], nextUtcMs: null, reasonCode: "DATASET_BARS_NOT_READABLE_IN_CONTROL_API", coveredEndUtcMs: from };
    }
    const reader = readerOrNull ?? { actorUserId: binding.acl.actor_user_id, workspaceId: binding.workspace_id };
    if (reader.workspaceId !== binding.workspace_id) throw analysisNotReadable();
    if (!binding.resolver.operation_ids.includes("researchDatasetBarsV1") || binding.snapshot.digest === null) {
      throw notResolvable("This dataset context was bound before its bars were readable and pins no source revision; resolve it again.");
    }
    await this.store.withActor(reader, "read", async () => undefined);
    const person = await this.personOf(reader.actorUserId);
    if (!person) throw notResolvable("The reading account cannot read dataset bars now.");
    const read = await this.datasetRead(person, {
      dataset_id: binding.dataset_id!, symbol: binding.symbol, timeframe: binding.timeframe, start_utc_ms: from, end_exclusive_utc_ms: end,
      warmup_bars: Math.min(warmupBars, Math.floor(from / binding.interval_ms)), max_bars: Math.min(limit, AI_NATIVE_ANALYSIS_LIMITS.barsPageMax),
      expected_source_digest: binding.snapshot.digest,
    });
    if (read.interval_ms !== binding.interval_ms) throw new MarketSourceUnavailable("The dataset answered another interval; nothing was read.", 60_000);
    const bars: AiNativeBar[] = read.viewport.bars.map((bar) => ({ ...bar, source_kind: "DATASET" as const }));
    const coveredEnd = read.viewport.unclosed_from_utc_ms ?? read.viewport.end_exclusive_utc_ms;
    return {
      bars,
      nextUtcMs: read.viewport.next_start_utc_ms,
      // An empty chunk that continues is a gap (listed), not the end of the read.
      reasonCode: read.viewport.truncated ? null
        : read.reason_code ?? (read.viewport.unclosed_from_utc_ms !== null ? "DATASET_BARS_UNCLOSED_AFTER_AS_OF" : null),
      coveredEndUtcMs: Math.max(from, coveredEnd),
      dataset: read,
    };
  }

  /** The dataset port with its refusals mapped to the module's typed market errors. */
  private async datasetRead(person: PortalUser, query: Parameters<AiNativeDatasetBarsPort["read"]>[1]): Promise<AiNativeDatasetBarsRead> {
    try {
      return await this.datasetBars!.read(person, query);
    } catch (error) {
      if (!(error instanceof ResearchDatasetBarsError)) throw new MarketSourceUnavailable("Dataset bars are unavailable right now; retry shortly.", 5_000);
      if (error.status === 503) throw new MarketSourceUnavailable(`Dataset bars are unavailable right now (${error.reasonCode}); retry shortly.`, 5_000);
      if (error.reasonCode === "DATASET_BARS_SOURCE_REVISION_CHANGED") {
        throw notResolvable("DATASET_BARS_SOURCE_REVISION_CHANGED · the historical source changed since this context was bound; resolve the context again.");
      }
      if (error.status === 502) throw new MarketSourceUnavailable(`Dataset bars were refused by their contract (${error.reasonCode}).`, 60_000);
      throw notResolvable(`Dataset bars cannot be read for this context (${error.reasonCode}).`);
    }
  }

  private async personOf(actorUserId: string): Promise<PortalUser | null> {
    return readerPerson(this.people, actorUserId);
  }

  private receiptOf(binding: AiNativeMarketBinding, reads: AiNativeDatasetBarsRead[], unclosedFrom: number | null): AiNativeMarketReadReceipt {
    const last = reads.at(-1)!;
    return {
      operation_id: "researchDatasetBarsV1",
      dataset_id: binding.dataset_id!,
      source_digest: last.source.source_digest,
      dataset_release_id: last.source.dataset_release_id,
      reader_version: last.source.reader_version,
      clock_basis: last.clock.basis,
      interval_convention: last.clock.interval_convention,
      closed_bar_policy: last.clock.closed_bar_policy,
      value_encoding: last.units.value_encoding,
      units: last.units.state,
      as_of_utc_ms: last.clock.as_of_utc_ms,
      content_digests: reads.map((read) => read.content_digest),
      unclosed_from_utc_ms: unclosedFrom,
    };
  }
}
