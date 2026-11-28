/**
 * S3-B1 · analysis job dispatch (DX-95, DX-96).
 *
 * `AiNativeAnalysisOutboxService.flush` claims `ai_native.job_outbox` rows in
 * creation order, takes an analysis_v1 reservation for each (the governor
 * serializes the decision), builds the job document — the spec, the bars the
 * spec reads (fetched and digested here, outside any transaction), the
 * effective `labels_allowed`, the cutoff, the budget and the rendered code —
 * and publishes it on `ai_native.analysis.v1` through the bound transport.
 * Over capacity it gives the claim back and stops: the attempt stays QUEUED
 * with its queue position. A job that cannot be built (bars unavailable,
 * inconsistent bars) ends FAILED typed and releases its reservation.
 *
 * What it never does: mark an attempt RUNNING (only the worker's report or
 * the runner's observed spawn does), retry a publish in a tight loop (a
 * failed publish releases the reservation and leaves the claim to expire),
 * hold a transaction across a bar read or a publish, or run while
 * `FEATURE_AI_NATIVE` is off or both `FEATURE_AI_NATIVE_ANALYSIS` and
 * (S4-B2) `FEATURE_AI_NATIVE_PREVIEW` are off.
 *
 * S11-B3 (F14-04, BR-36): each pass (the existing cadence: the 5 s sweep
 * timer and every wake-up) also lets the transport ingest what its runners
 * reported (`poll`) and stops the processes this replica holds whose attempt
 * has a stored cancel request — no new timer, no new executor.
 *
 * S11-C4 (BR-12): when a slot is free but the governor's fair order puts the
 * claimed attempt behind another person's, the claim is kept for the rest of
 * the pass (the next claim is tried) and given back at its end.
 */

import { randomBytes } from "node:crypto";

import { Inject, Injectable, Logger, Optional, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AiNativeClock } from "../clock";
import { AiNativeRuntimeSwitch } from "../runtime-switch";
import { AI_NATIVE_ANALYSIS_LIMITS } from "../session.contract";
import { AiNativeAnalysisJobSchema, type AiNativeAnalysisJob } from "./analysis.contract";
import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup } from "./analysis.ingest";
import type { AiNativePreviewJob } from "../authoring/authoring.contract";
import {
  AI_NATIVE_ANALYSIS_SUBJECT,
  AI_NATIVE_ANALYSIS_TRANSPORT,
  AI_NATIVE_PREVIEW_JOB_BUILDER,
  AI_NATIVE_PREVIEW_SUBJECT,
  isPreviewAnalysis,
  type AiNativeAnalysisTransport,
  type AiNativePreviewJobBuilder,
} from "./analysis.ports";
import { renderCode } from "./analysis.service";
import { AI_NATIVE_ANALYSIS_STORE, TERMINAL_ANALYSIS_STATUSES, type AiNativeAnalysisStore, type AnalysisRow, type JobOutboxRow } from "./analysis.store";
import { firstInvalidBar } from "./episodes.engine";
import { AiNativeAnalysisGovernor } from "./governor.service";
import { AiNativeMarketContextService } from "./market-context.service";

export const AI_NATIVE_ANALYSIS_OUTBOX_LEASE_MS = 120_000;
export const AI_NATIVE_ANALYSIS_SWEEP_MS = 5_000;
/** S12-P7 (DX-331): what a reader sees when a job could not be handed to a worker. */
const DISPATCH_FAILED_DETAIL = "The job could not be handed to a worker; nothing was run. Run it again as a new attempt.";

export type DispatchConfig = Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_ANALYSIS"> & Partial<Pick<ControlApiConfig, "FEATURE_AI_NATIVE_PREVIEW">>
  /* S11-B4 (F6-13): context v1 carries the cutoff rule into the job's label bound. */
  & Partial<Pick<ControlApiConfig, "FEATURE_AI_NATIVE_CONTEXT_V1">>;

@Injectable()
export class AiNativeAnalysisOutboxService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger("AiNativeAnalysisOutbox");
  private readonly owner = `cp_${randomBytes(6).toString("hex")}`;
  private running: Promise<number> | null = null;
  private again = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(AI_NATIVE_ANALYSIS_STORE) private readonly store: AiNativeAnalysisStore,
    @Inject(AiNativeAnalysisGovernor) private readonly governor: AiNativeAnalysisGovernor,
    @Inject(AiNativeMarketContextService) private readonly market: AiNativeMarketContextService,
    @Inject(AI_NATIVE_ANALYSIS_TRANSPORT) private readonly transport: AiNativeAnalysisTransport,
    @Inject(AiNativeAnalysisIngestService) private readonly ingest: AiNativeAnalysisIngestService,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: DispatchConfig,
    @Inject(AiNativeAnalysisWakeup) wakeup: AiNativeAnalysisWakeup,
    /* S4-B2 (DX-119): the preview job builder; absent → a preview attempt ends FAILED typed. */
    @Optional() @Inject(AI_NATIVE_PREVIEW_JOB_BUILDER) private readonly previewJobs: AiNativePreviewJobBuilder | null = null,
    /* S12-P10 (DX-344): the runtime off switch; while off nothing is swept, polled or published. */
    @Optional() @Inject(AiNativeRuntimeSwitch) private readonly runtime: Pick<AiNativeRuntimeSwitch, "off"> | null = null,
  ) {
    wakeup.on(() => this.kick());
  }

  /* S4-B2: the dispatcher also runs when only previews are on (FEATURE_AI_NATIVE_PREVIEW); the analysis API keeps its own gate. */
  private enabled(): boolean {
    return this.config.FEATURE_AI_NATIVE === "true"
      && (this.config.FEATURE_AI_NATIVE_ANALYSIS === "true" || this.config.FEATURE_AI_NATIVE_PREVIEW === "true");
  }

  onApplicationBootstrap(): void {
    if (!this.enabled()) return;
    this.timer = setInterval(() => this.kick(), AI_NATIVE_ANALYSIS_SWEEP_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  kick(): void {
    if (!this.enabled()) return;
    void this.flush().catch((error) => this.logger.error(error instanceof Error ? error.message : "flush failed"));
  }

  /** Dispatch until capacity or the outbox runs out; concurrent callers share one pass. Returns how many jobs were published. */
  flush(): Promise<number> {
    if (!this.enabled() || this.runtime?.off()) return Promise.resolve(0);
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      let published = 0;
      try {
        do {
          this.again = false;
          // S10-B1 (BR-40): an attempt the lease sweep failed is announced like any other transition.
          for (const attemptId of await this.governor.sweep()) await this.ingest.announce(attemptId);
          await this.transport.poll?.().catch((error: unknown) => this.logger.warn(`transport poll failed: ${error instanceof Error ? error.message : "unknown"}`)); // S11-B3 (BR-36)
          await this.honourCancelRequests(); // S11-B3 (F14-04)
          // S11-C4 (BR-12): a claim the fair order puts behind another person's attempt stays claimed for this pass (so the next claim is read) and is given back after it.
          const deferred: string[] = [];
          try {
            for (;;) {
              const now = this.clock.now();
              const [row] = await this.store.withSystem((tx) => tx.claimOutbox(this.owner, 1, now - AI_NATIVE_ANALYSIS_OUTBOX_LEASE_MS, now));
              if (!row) break;
              const outcome = await this.dispatch(row);
              if (outcome === "NO_CAPACITY") break;
              if (outcome === "DEFERRED") deferred.push(row.outbox_id);
              if (outcome === "PUBLISHED") published += 1;
            }
          } finally {
            for (const outboxId of deferred) await this.store.withSystem((tx) => tx.unclaimOutbox(outboxId));
          }
          // end S11-C4
        } while (this.again);
      } finally {
        this.running = null;
      }
      return published;
    })();
    return this.running;
  }

  /** S11-B3 (F14-04): stop every process this replica holds whose attempt has a durable cancel request (idempotent per process). */
  async honourCancelRequests(): Promise<number> {
    const live = this.transport.liveAttempts?.() ?? [];
    if (live.length === 0 || !this.transport.cancel) return 0;
    const requests = await this.store.withSystem((tx) => tx.cancelRequestsOf(live));
    let stopped = 0;
    for (const request of requests) if (this.transport.cancel(request.attempt_id, request.reason_code)) stopped += 1;
    return stopped;
  }

  private async dispatch(row: JobOutboxRow): Promise<"PUBLISHED" | "NO_CAPACITY" | "DEFERRED" | "SKIPPED" | "FAILED"> {
    const now = this.clock.now();
    const admitted = await this.store.withSystem(async (tx) => {
      const analysis = await tx.getAnalysis(row.analysis_id);
      const current = (await tx.attemptStatesOf(row.attempt_id)).at(-1);
      if (!analysis || !current || current.status !== "QUEUED") {
        await tx.ackOutbox(row.outbox_id, now);
        return { kind: "SKIP" as const };
      }
      const acquired = await this.governor.tryAcquire(tx, analysis, row.attempt_id, now);
      if (!acquired.acquired && acquired.reason === "FAIR_SHARE") return { kind: "DEFER" as const }; // S11-C4 (BR-12): kept claimed, given back after the pass
      if (!acquired.acquired && acquired.reason === "RELEASED") return { kind: "END" as const }; // S12-P7 (DX-331)
      if (!acquired.acquired) {
        await tx.unclaimOutbox(row.outbox_id);
        return { kind: "WAIT" as const };
      }
      return { kind: "GO" as const, analysis, ordinal: current.ordinal, fencing: current.fencing_token };
    });
    if (admitted.kind === "SKIP") return "SKIPPED";
    if (admitted.kind === "WAIT") return "NO_CAPACITY";
    if (admitted.kind === "DEFER") return "DEFERRED"; // S11-C4 (BR-12)
    if (admitted.kind === "END") {
      await this.ingest.failByControl(row.attempt_id, "FAILED", "DISPATCH_FAILED", DISPATCH_FAILED_DETAIL, "DISPATCH_FAILED"); // S12-P7 (DX-331)
      return "FAILED";
    }
    let job: AiNativeAnalysisJob | AiNativePreviewJob;
    // S4-B2 (DX-119): an internal ALPHA_PREVIEW analysis gets the preview job document on its own subject.
    const preview = isPreviewAnalysis(admitted.analysis);
    try {
      if (preview && !this.previewJobs) {
        await this.ingest.failByControl(row.attempt_id, "FAILED", "PREVIEW_JOB_BUILDER_UNAVAILABLE", "No preview job builder is bound in this deployment; nothing was run.", "DISPATCH_FAILED");
        return "FAILED";
      }
      job = preview
        ? await this.previewJobs!.build(admitted.analysis.analysis_id, row.attempt_id, admitted.ordinal, admitted.fencing)
        : await this.buildJob(admitted.analysis, row.attempt_id, admitted.ordinal, admitted.fencing);
    } catch (error) {
      const declared = (error as { terminalReason?: unknown }).terminalReason;
      const reason = error instanceof AiNativeError && error.code === "ANALYSIS_INPUT_BARS_INVALID" ? "INPUT_BARS_INVALID"
        : typeof declared === "string" && /^[A-Z][A-Z0-9_]{2,159}$/.test(declared) ? declared : "INPUT_BARS_UNAVAILABLE";
      await this.ingest.failByControl(row.attempt_id, "FAILED", reason,
        reason === "INPUT_BARS_INVALID" ? "The source published an inconsistent bar; nothing was run."
          : reason === "INPUT_BARS_UNAVAILABLE" ? "The bars this analysis reads could not be read; nothing was run."
            : (error instanceof Error ? error.message : "The preview job could not be built; nothing was run."),
        "DISPATCH_FAILED");
      return "FAILED";
    }
    try {
      await this.transport.publish(preview ? AI_NATIVE_PREVIEW_SUBJECT : AI_NATIVE_ANALYSIS_SUBJECT, job);
    } catch {
      // S12-P7 (DX-331): the slot cannot be taken again for this attempt, so it ends now (slot given back, row acked); a rerun is a new attempt.
      await this.ingest.failByControl(row.attempt_id, "FAILED", "DISPATCH_FAILED", DISPATCH_FAILED_DETAIL, "DISPATCH_FAILED");
      return "FAILED";
    }
    await this.store.withSystem(async (tx) => {
      const latest = (await tx.attemptStatesOf(row.attempt_id)).at(-1);
      if (latest && (TERMINAL_ANALYSIS_STATUSES.has(latest.status) || latest.status === "RUNNING" || latest.status === "QUEUED")) {
        await tx.ackOutbox(row.outbox_id, this.clock.now());
      }
    });
    return "PUBLISHED";
  }

  /** The job document (DX-94): spec, bars read now and digested, effective labels, cutoff, budget, rendered code. */
  async buildJob(analysis: AnalysisRow, attemptId: string, ordinal: number, fencing: number): Promise<AiNativeAnalysisJob> {
    const spec = analysis.spec;
    let bars: AiNativeAnalysisJob["bars"] = null;
    let cutoff = spec.cutoff_utc_ms;
    if (spec.inputs.binding_ref !== null) {
      const binding = await this.store.withSystem(async (tx) => (await tx.getBinding(spec.inputs.binding_ref!))?.body ?? null);
      if (!binding || binding.workspace_id !== analysis.workspace_id) throw new AiNativeError("MARKET_BINDING_NOT_RESOLVABLE", "binding missing", 422);
      // A3 U-R5: a DATASET binding is read as the analysis actor (membership and account re-checked at dispatch).
      const scan = await this.market.scan(binding, spec.inputs.cursor_from, spec.inputs.max_bars,
        { reader: { actorUserId: analysis.actor_user_id, workspaceId: analysis.workspace_id } });
      if (firstInvalidBar(scan.bars)) throw new AiNativeError("ANALYSIS_INPUT_BARS_INVALID", "inconsistent bar", 422);
      cutoff = cutoff ?? binding.cutoff_utc_ms;
      bars = {
        binding_ref: binding.binding_ref,
        source_kind: binding.source_kind,
        symbol: binding.symbol,
        timeframe: binding.timeframe,
        interval_ms: binding.interval_ms,
        range_start_utc_ms: binding.range.start_inclusive_utc_ms,
        range_end_exclusive_utc_ms: binding.range.end_exclusive_utc_ms,
        scan_start_utc_ms: scan.scanStartUtcMs,
        bars: scan.bars,
        gaps: scan.gaps,
        coverage: scan.coverage,
        next_cursor: scan.nextCursor,
        digest: scan.digest,
        as_of_utc_ms: scan.asOfUtcMs ?? this.clock.now(), // S10-C1 (BR-42, F6-02)
      };
    }
    return AiNativeAnalysisJobSchema.parse({
      schema_version: "ai_native.analysis_job.v1",
      analysis_id: analysis.analysis_id,
      attempt_id: attemptId,
      attempt_ordinal: ordinal,
      fencing_token: fencing,
      workspace_id: analysis.workspace_id,
      spec,
      labels_allowed: analysis.labels_allowed,
      // S11-C1 (F15-01): the worker applies t_open + interval ≤ cutoff itself (episodes.py `label_allowed`), so the job
      // carries the binding cutoff unchanged under every flag (the S11-B4 job-side shift is dropped; S10 bytes).
      cutoff_utc_ms: cutoff,
      seed: spec.seed,
      bars,
      budget: {
        ...spec.budget,
        inline_rows_max: AI_NATIVE_ANALYSIS_LIMITS.inlineRowsMax,
        inline_bytes_max: AI_NATIVE_ANALYSIS_LIMITS.inlineBytesMax,
        stdout_bytes: AI_NATIVE_ANALYSIS_LIMITS.tailChars,
        stderr_bytes: AI_NATIVE_ANALYSIS_LIMITS.tailChars,
      },
      code: renderCode(spec),
      issued_at_utc_ms: this.clock.now(),
    });
  }
}
