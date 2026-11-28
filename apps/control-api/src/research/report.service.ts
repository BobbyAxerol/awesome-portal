/** P18 sealed Report assembly and bounded, restart-safe export transformer. */

import { createHash } from "node:crypto";

import { Inject, Injectable, Optional } from "@nestjs/common";
import { enrichedAvailability } from "./enriched-analysis.contract";

import { ControlApiConfig } from "../config";
import { CONTROL_API_CONFIG } from "../tokens";
import type { ResearchScope } from "./contracts";
import { ResearchCurrentSourcePageQuerySchema, type ResearchCurrentSourceNotApplicableResponse } from "./current-source.contract";
import { currentSourceExecutionRecipes } from "./current-source-profile";
import { executionRecipe } from "./execution-recipes";
import { ResearchCurrentSourceError } from "./current-source.error";
import { ResearchCurrentSourceService } from "./current-source.service";
import { ResearchEvidenceSeriesKindSchema } from "./evidence.contract";
import { ResearchEvidenceService } from "./evidence.service";
import { ResearchFreezeService } from "./freeze.service";
import { canonicalResearchJson } from "./preflight.service";
import { ResearchReplayService } from "./replay.service";
import {
  AVAILABLE,
  NOT_PUBLISHED,
  failedCore,
  fixedFinalAudit,
  fixedProfileCore,
  retainedCore,
  retainedFinalAudit,
  type Availability,
  type ReportAuditRelation,
} from "./report-core-v2";
import type { ResearchProgressSnapshot } from "./progress.contract";
import {
  ResearchReportDetailResponseSchema,
  ResearchReportExportStatusSchema,
  ResearchReportFrozenCoreFailedSchema,
  ResearchReportFrozenCoreV2Schema,
  ResearchReportUnavailableResponseSchema,
  type ResearchReportDetailResponse,
  type ResearchReportReadResponse,
  type ResearchReportUnavailableResponse,
  type ResearchReportExportFormat,
  type ResearchReportExportStatus,
  type ResearchReportFrozenCore,
} from "./report.contract";
import { ResearchReportError } from "./report.error";
import {
  ResearchReportRepository,
  type ClaimedResearchReportExport,
  type ResearchReportExportJob,
  type StoredResearchReport,
} from "./report.repository";
import { ResearchSearchService } from "./search.service";
import { ResearchSplitService } from "./split.service";
import { memoizedResearchJsonDigest } from "./memoized-json-digest";
import { ExactJsonCalculationMemo } from "./exact-json-calculation-memo";
import { finalAuditTargetApplicable } from "./final-audit.contract";
import { ResearchNativeReadService } from "./native-read.service";
import { ResearchWindowExecutionService } from "./window-execution.service";
import { NativeCustodySchema } from "./native-read.contract";
import { sha256ResearchJson } from "./preflight.service";

/**
 * A3 U-R2 (BR-21) · server-only answer of `readStored` (no public route).
 * `build_action` is the action that may build the missing report, or null
 * when none does: the Report screen read (`researchReportDetailGetV1`) may
 * materialize or repair it; a run still in progress builds it at its
 * terminal callback (`researchProgressGetV1` follows the run).
 */
export interface ResearchStoredReportAbsence {
  state: "NOT_STORED";
  run_id: string;
  run_state: string;
  reason_code: "RUN_NOT_TERMINAL" | "RUN_RECOVERY_REQUIRED" | "RUN_TERMINAL_WITHOUT_REPORT" | "REPORT_NOT_STORED"
    | "REPORT_REPAIR_RETRYING" | "REPORT_REPAIR_FAILED" | "NATIVE_REPORT_NOT_DELIVERED";
  build_action: { kind: "OPEN_REPORT" | "AWAIT_RUN_TERMINAL"; operation_id: string; may_materialize: boolean } | null;
  repair_failure_code?: string;
}
export type ResearchStoredReportRead = { state: "STORED"; report: ResearchReportDetailResponse } | ResearchStoredReportAbsence;
const OPEN_REPORT = Object.freeze({ kind: "OPEN_REPORT", operation_id: "researchReportDetailGetV1", may_materialize: true } as const);
const AWAIT_RUN_TERMINAL = Object.freeze({ kind: "AWAIT_RUN_TERMINAL", operation_id: "researchProgressGetV1", may_materialize: false } as const);

/** Which sealed read model a report is assembled from; the run's P10 profile decides. */
export type ResearchReportLane = "P04_FIXED_PROFILE" | "RS02_RETAINED_CURRENT_SOURCE";

function csvCell(value: string | null): string {
  const raw = value ?? "";
  // Spreadsheet formula operators remain dangerous after leading whitespace
  // in a number of consumers, so quote a literal apostrophe before escaping.
  const guarded = /^[\t\r\n ]*[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${guarded.replaceAll('"', '""')}"`;
}

/**
 * Report assembly runs only during the idempotent terminal callback path or a
 * separately invoked recovery job. It reads P13--P17 persisted projections
 * (P04) or the retained current-source projections (Delta WFO); it never
 * calls QuantBT, an artifact path, the source DB, or a live worker.
 */
@Injectable()
export class ResearchReportService {
  private readonly detailCalculations = new ExactJsonCalculationMemo<ResearchReportDetailResponse>();
  constructor(
    private readonly repository: ResearchReportRepository,
    private readonly evidence: ResearchEvidenceService,
    private readonly split: ResearchSplitService,
    private readonly search: ResearchSearchService,
    private readonly freeze: ResearchFreezeService,
    private readonly replay: ResearchReplayService,
    private readonly currentSource: ResearchCurrentSourceService,
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
    @Optional() @Inject(ResearchNativeReadService) private readonly nativeRead?: ResearchNativeReadService,
    @Optional() @Inject(ResearchWindowExecutionService) private readonly windows?: ResearchWindowExecutionService,
  ) {}

  /**
   * Terminal-sidecar hook. A failed/currently incomplete source has no
   * fabricated report; the original terminal journal remains safely retryable.
   */
  async materializeTerminal(
    scope: ResearchScope,
    input: {
      run_id: string;
      event: { event_type: string; sequence?: number; occurred_at_utc_ms?: number; payload?: Record<string, unknown> };
      snapshot?: ResearchProgressSnapshot;
    },
    lane: ResearchReportLane = "P04_FIXED_PROFILE",
  ): Promise<boolean> {
    if (this.config.FEATURE_RESEARCH_REPORTS !== "true") return false;
    if (input.event.event_type === "run_failed") return this.materializeFailureBestEffort(scope, input);
    if (input.event.event_type !== "run_completed") return false;
    if (this.nativeRead) {
      const run=await this.repository.runContext(scope,input.run_id);
      if(run?.profileId && executionRecipe(run.profileId,run.profileDigest).descriptor.schema_version==="research.native-route-profile.v1") {
        await this.nativeRead.prepare(scope,input.run_id);
      }
    }
    if (lane === "RS02_RETAINED_CURRENT_SOURCE" && this.config.FEATURE_RESEARCH_CURRENT_SOURCE !== "true") return false;
    if (lane === "RS02_RETAINED_CURRENT_SOURCE") {
      try {
        await this.materialize(scope, input.run_id, lane);
      } catch (error) {
        const candidate = typeof error === "object" && error !== null && "code" in error
          ? String((error as { code: unknown }).code) : "";
        const failureCode = /^[A-Z][A-Z0-9_]{2,159}$/.test(candidate) ? candidate : "RESEARCH_REPORT_UNAVAILABLE";
        await this.repository.markRepairOutcome(scope, input.run_id, "FAILED", failureCode);
        throw error;
      }
      await this.repository.markRepairOutcome(scope, input.run_id, "SEALED", null).catch(() => undefined);
      return true;
    }
    await this.materialize(scope, input.run_id, lane);
    return true;
  }

  /**
   * X2 · B5 (spec 09 T06): a run that FAILED or was cancelled gets a sheet
   * that says so — sealed from the terminal snapshot P11 just persisted, the
   * same facts Screen 03 shows. Best-effort like the WFO sidecar (W6A-D02):
   * a report must never refuse a run's own terminal lifecycle.
   */
  private async materializeFailureBestEffort(
    scope: ResearchScope,
    input: {
      run_id: string;
      event: { sequence?: number; occurred_at_utc_ms?: number; payload?: Record<string, unknown> };
      snapshot?: ResearchProgressSnapshot;
    },
  ): Promise<boolean> {
    try {
      if (!input.snapshot) return false;
      const payload = input.event.payload ?? {};
      await this.materializeFailure(scope, input.run_id, {
        snapshot: input.snapshot,
        failure: {
          code: typeof payload.code === "string" && payload.code.length > 0 ? payload.code : input.snapshot.failure?.code ?? "UNTYPED_FAILURE",
          message: typeof payload.message === "string" ? payload.message : input.snapshot.failure?.message ?? null,
        },
        terminalSequence: input.event.sequence ?? input.snapshot.latest_sequence,
        failedAtUtcMs: input.event.occurred_at_utc_ms ?? input.snapshot.updated_at_utc_ms,
      });
      return true;
    } catch (error) {
      const code = typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : "UNTYPED";
      process.stderr.write(`${JSON.stringify({ event: "research_report_failed_run_materialize_failed", run_id: input.run_id, code })}\n`);
      return false;
    }
  }

  async materializeFailure(
    scope: ResearchScope,
    runId: string,
    facts: { snapshot: ResearchProgressSnapshot; failure: { code: string; message: string | null }; terminalSequence: number; failedAtUtcMs: number },
  ): Promise<ResearchReportDetailResponse> {
    this.requireEnabled();
    // Identity comes from the P13 hub (the P10 producer + P08 manifest); a
    // hub that cannot answer leaves typed identity absences, never a guess.
    const hub = await this.evidence.bundle(scope, runId, []).then((bundle) => bundle.hub).catch(() => null);
    const core = failedCore({ hub, ...facts });
    const parsed = ResearchReportFrozenCoreFailedSchema.safeParse(core);
    if (!parsed.success) {
      const error = new ResearchReportError("RESEARCH_REPORT_UNAVAILABLE", "Failed-run report is incompatible with the terminal facts.", 503);
      (error as Error & { cause?: unknown }).cause = parsed.error;
      throw error;
    }
    const stored = await this.repository.seal(scope, runId, parsed.data);
    return this.detail(stored);
  }

  /** P19 lineage facts for P18-T10; a repository that cannot answer leaves the final audit typed absent. */
  private async auditRelation(scope: ResearchScope, runId: string): Promise<ReportAuditRelation | null> {
    if (typeof this.repository.auditRelation !== "function") return null;
    return this.repository.auditRelation(scope, runId).catch(() => null);
  }

  async materialize(scope: ResearchScope, runId: string, lane: ResearchReportLane = "P04_FIXED_PROFILE"): Promise<ResearchReportDetailResponse> {
    this.requireEnabled();
    const core = lane === "RS02_RETAINED_CURRENT_SOURCE"
      ? await this.retainedCore(scope, runId)
      : await this.fixedProfileCore(scope, runId);
    const parsed = ResearchReportFrozenCoreV2Schema.safeParse(core);
    if (!parsed.success) {
      const error = new ResearchReportError("RESEARCH_REPORT_UNAVAILABLE", "Report assembly is incompatible with sealed source facts.", 503);
      (error as Error & { cause?: unknown }).cause = parsed.error;
      throw error;
    }
    const stored = await this.repository.seal(scope, runId, parsed.data);
    return this.detail(stored);
  }

  /**
   * W6a · the Delta WFO lane. Every read is the retained current-source
   * projection Screens 04–08 already serve; the P13 hub contributes only its
   * stage timeline and the P10/P08 run identity. A run whose retained seal is
   * absent is not ready — never a report of the P04 hubs it never had.
   */
  private async retainedCore(scope: ResearchScope, runId: string): Promise<unknown> {
    if (this.config.FEATURE_RESEARCH_CURRENT_SOURCE !== "true") {
      throw new ResearchReportError("RESEARCH_REPORT_UNAVAILABLE", "Retained current-source reads are not enabled in this deployment.", 503);
    }
    const page = ResearchCurrentSourcePageQuerySchema.parse({ limit: 1 });
    // Respect the retained reader's two-slot admission. Six concurrent
    // projections of a 6,400-trial run cause this writer to time out its own
    // queue and leave unrelated acquired clients idle during CPU validation.
    // No DB transaction spans these calls; every named reader keeps its own
    // actor/source-revision checks and finite row bounds.
    const [evidence, split, search, freeze, replay, equity] = await (async()=>[
      await this.currentSource.evidence(scope, runId),
      await this.currentSource.split(scope, runId),
      await this.currentSource.search(scope, runId, page),
      await this.currentSource.freeze(scope, runId),
      await this.currentSource.replay(scope, runId, page),
      await this.currentSource.evidenceSeries(scope, runId, "EQUITY"),
    ] as const)().catch((error: unknown) => {
      if (error instanceof ResearchCurrentSourceError && error.status === 409) {
        throw new ResearchReportError("RESEARCH_REPORT_NOT_READY", "Report source facts are not sealed yet.", 409);
      }
      throw error;
    });
    const sealed = <T>(value: T | ResearchCurrentSourceNotApplicableResponse): T => {
      if ((value as { schema_version?: string }).schema_version === "research.current-source-not-applicable.v1") {
        throw new ResearchReportError("RESEARCH_REPORT_NOT_READY", "This run has no retained current-source lane.", 409);
      }
      return value as T;
    };
    const hubBundle = await this.evidence.bundle(scope, runId, []);
    const evidenceRead = sealed(evidence);
    // A failed/cancelled run can now answer S05 with a typed no-seal body.
    // That is not a retained Report input; its independent failed-run Report
    // continues to be assembled from the terminal journal above.
    if (split.schema_version === "research.current-source-split-terminal-absence.v1") {
      throw new ResearchReportError("RESEARCH_REPORT_NOT_READY", "Report source facts are not sealed yet.", 409);
    }
    const parts = await this.repository.sealedArtifactParts(scope, runId, null);
    const reads = {
      hub: hubBundle.hub,
      evidence: evidenceRead,
      split: sealed(split),
      search: sealed(search),
      freeze: sealed(freeze),
      replay: sealed(replay),
      equity: sealed(equity),
      parts,
    };
    return {
      ...retainedCore(reads),
      // X2 · P18-T10: reused original vs linked child, from P19 lineage + QuantBT's child audit.
      final_audit: retainedFinalAudit(runId, await this.auditRelation(scope, runId), reads.freeze, reads.search, reads.replay),
    };
  }

  private async fixedProfileCore(scope: ResearchScope, runId: string): Promise<unknown> {
    const [evidenceBundle, split, search, freeze, replay] = await Promise.all([
      this.evidence.bundle(scope, runId, [ResearchEvidenceSeriesKindSchema.enum.EQUITY_OOS]),
      this.split.detail(scope, runId),
      this.search.detail(scope, runId, {}),
      this.freeze.detail(scope, runId, {}),
      this.replay.detail(scope, runId, { limit: 1 }),
    ]);
    const equity = evidenceBundle.series.get(ResearchEvidenceSeriesKindSchema.enum.EQUITY_OOS);
    if (!equity) throw new ResearchReportError("RESEARCH_REPORT_UNAVAILABLE", "Evidence report series is incomplete.", 503);
    const revisions = {
      evidence_revision: evidenceBundle.hub.revision,
      split_revision: split.revision,
      search_revision: search.revision,
      freeze_revision: freeze.revision,
      replay_revision: replay.revision,
    };
    if (Object.values(revisions).some((value) => value === null)) {
      throw new ResearchReportError("RESEARCH_REPORT_NOT_READY", "Report source facts are not sealed yet.", 409);
    }
    const points = equity.availability.state === "AVAILABLE"
      ? equity.values.map((value) => {
        const point = value as { at_utc_ms?: unknown; equity?: unknown; drawdown_fraction?: unknown };
        if (typeof point.at_utc_ms !== "number" || typeof point.equity !== "string" || typeof point.drawdown_fraction !== "string") {
          throw new ResearchReportError("RESEARCH_REPORT_UNAVAILABLE", "Evidence equity point is incompatible.", 503);
        }
        return { at_utc_ms: point.at_utc_ms, equity: point.equity, drawdown_fraction: point.drawdown_fraction };
      }) : [];
    const core = fixedProfileCore({
      hub: evidenceBundle.hub,
      equity: {
        availability: equity.availability as Availability,
        source_sample: equity.source_sample as { source_observation_count: number | null; emitted_point_count: number; sampling: string | null },
        points,
      },
      split: { revision: split.revision!, availability: split.availability as Availability, protocolKind: split.protocol.kind },
      search: {
        revision: search.revision!,
        sourceProfileState: search.source_profile.state,
        sourceProfileAvailability: search.source_profile.availability as Availability,
        // E14 · 9.7: the same fact Screen 06 prints beside the declared optimizer.
        requestedOptimizerState: search.requested_optimizer.state,
      },
      freeze: {
        revision: freeze.revision!,
        integrityState: freeze.freeze.integrity.state,
        integrityAvailability: freeze.freeze.integrity.availability as Availability,
      },
      replay: { revision: replay.revision!, routeState: replay.route.state },
    });
    const base = {
      ...core,
      final_audit: fixedFinalAudit(runId, await this.auditRelation(scope, runId), {
        split: split.revision!, freeze: freeze.revision!, replay: replay.revision!,
      }),
    };
    const native = this.nativeRead ? await this.nativeRead.read(scope,runId) : null;
    const execution=evidenceBundle.hub.core.native_execution;
    if (!native && !execution) return base;
    if(execution?.optimization&&!native)
      throw new ResearchReportError("RESEARCH_REPORT_NOT_READY","Native optimizer custody is not prepared.",409);
    if(!execution)throw new ResearchReportError("RESEARCH_REPORT_UNAVAILABLE","Native execution facts are not published.",503);
    if (!this.windows) throw new ResearchReportError("RESEARCH_REPORT_UNAVAILABLE","Native window reads are not configured.",503);
    const custody=native?NativeCustodySchema.parse(native.custody):null;
    if(freeze.freeze.integrity.state==="BLOCKED")
      throw new ResearchReportError("RESEARCH_REPORT_UNAVAILABLE","Native Report integrity is blocked.",503);
    if (custody&&(evidenceBundle.hub.core.requested_spec_digest!==custody.requested_spec_digest
      ||evidenceBundle.hub.core.effective_spec_digest!==custody.effective_spec_digest
      ||evidenceBundle.hub.core.dataset_binding_digest!==custody.dataset_binding_digest))
      throw new ResearchReportError("RESEARCH_REPORT_UNAVAILABLE","Native Report source revisions disagree.",503);
    // Three finite local ANALYTICS reads; no market rows, file reads or engine.
    const windowReads=[];
    for (const window of ["IS","OOS","HOLDOUT"] as const) {
      const read=await this.windows.read(scope,runId,{window},"ANALYTICS");
      const analysis=read.rows.find(r=>r.kind==="ANALYTICS");
      if(read.availability.state==="AVAILABLE"&&!analysis)
        throw new ResearchReportError("RESEARCH_REPORT_UNAVAILABLE","Native window analytics is incomplete.",503);
      windowReads.push({window,availability:read.availability,analysis:analysis?.kind==="ANALYTICS"?analysis.payload:null});
    }
    const oos=windowReads.find(w=>w.window==="OOS")!.analysis;
    const metricNames:Record<string,string>={OOS_SHARPE:"sharpe",MAX_DRAWDOWN:"max_drawdown_fraction",TRADES:"trade_count",WIN_RATE:"win_rate",NET_RETURN:"return_fraction",
      MAX_DRAWDOWN_FRACTION:"max_drawdown_fraction",TRADE_COUNT:"trade_count",NET_RETURN_FRACTION:"return_fraction"};
    const fromWindow=(key:string)=>oos?.metrics[metricNames[key]!] as {value:string|null;state:string;reason_code:string|null}|undefined;
    return {...base,report_source:"NATIVE_RETAINED_ENGINE_AUDIT",
      native_report:{schema_version:"research.native-report.v1",kind:native?"NATIVE_OPTIMIZED":"NATIVE_FIXED",execution,
        optimization:custody?.summary??null,freeze:native?this.nativeRead!.freeze(native):null,
        population:custody&&native?{total:custody.trials.length,digest:native.digest,detail_operation:"researchSearchDetailGetV1",pagination:"NATIVE_CURSOR_200_ROW_BOUND"}:null,
        windows:windowReads,authority:"RETAINED_NATIVE_ENGINE_ACCOUNT_AND_IS_OPTIMIZATION_NOT_BROKER_OR_SCALAR_WFO"},
      identity:base.identity.map(p=>custody&&p.key==="selected_params"?{...p,value:custody.selected_parameters_digest,availability:AVAILABLE}:
        custody&&p.key==="optimization"?{...p,qualifier:null}:p),
      passport:base.passport.map(p=>custody&&p.key==="source_profile"?{...p,state:"AVAILABLE",text:custody.execution_profile_id,reason_code:null,availability:AVAILABLE}:
        custody&&p.key==="integrity"?{...p,state:"AVAILABLE",text:"MATCH_AT_PREPARATION",reason_code:null,availability:AVAILABLE}:p),
      headline:base.headline.map(h=>{
        const f=fromWindow(h.key);return f?{...h,scope:"OOS",value:f.value,availability:f.value===null?NOT_PUBLISHED(f.reason_code??"NATIVE_WINDOW_METRIC_NOT_RETAINED"):AVAILABLE}:h;
      }),
      metrics:base.metrics.map(m=>{
        const f=fromWindow(m.key);return f?{...m,value:f.value,scope:"OOS",origin:"SOURCE_DERIVED",
          availability:f.value===null?NOT_PUBLISHED(f.reason_code??"NATIVE_WINDOW_METRIC_NOT_RETAINED"):AVAILABLE}:m;
      }),
      headline_footnote:"Native engine account metrics retain their explicit windows; selected parameters use warmup + IS only. No scalar-WFO certificate or broker history is inferred.",
      artifacts:base.artifacts.map(a=>custody&&a.key==="SELECTION_TRACE"?{...a,digest:custody.summary.sha256,state:"SEALED",part_count:custody.source_parts.length,availability:AVAILABLE}:a),
      provenance:{...base.provenance,line:custody&&native?`Native Report sealed from exact P05 manifest ${custody.manifest_digest} and local population ${native.digest}; account windows and engine journal are not broker lifecycle history.`:
        `Fixed native Report sealed from persisted execution/account windows; no optimizer selection or broker lifecycle is inferred.`},
      source_absences:{...base.source_absences,
        replay_execution_state:{state:"NOT_APPLICABLE",text:null,reason_code:"NATIVE_ENGINE_JOURNAL_IS_NOT_BROKER_LIFECYCLE",availability:{state:"NOT_APPLICABLE",reason_code:"NATIVE_ENGINE_JOURNAL_IS_NOT_BROKER_LIFECYCLE"}}},
      final_audit:{...base.final_audit,kind:"NOT_APPLICABLE",reason_code:"NATIVE_PROTOCOL_IS_NOT_SCALAR_WFO",
        final_audit_run_id:null,audited_run_id:null,relationship:null,optimizer_reinvoked:null,optimizer_basis:null,source_refs:[],folds:[]},
    };
  }

  async read(scope: ResearchScope, runId: string): Promise<ResearchReportReadResponse> {
    this.requireEnabled();
    const stored = await this.repository.read(scope, runId);
    if (stored) return this.detail(stored, (await this.auditRelation(scope,runId))?.verifiedAudit ?? undefined);

    const absence = await this.nativeReportAbsence(scope, runId);
    if (absence) return absence;

    // LW-02: an old or newly completed WFO terminal may have missed its
    // best-effort report sidecar. Repair only a SUCCEEDED, profile-bound run,
    // once per durable 60-second window. The inputs are already-retained
    // Portal reads; this path never invokes QuantBT or opens artifact bytes.
    if (this.config.FEATURE_RESEARCH_CURRENT_SOURCE === "true") {
      const claimed = await this.repository.claimMissingWfo(scope, runId, currentSourceExecutionRecipes().map(row => row.profile_id));
      if (claimed) {
        try {
          const report = await this.materialize(scope, runId, "RS02_RETAINED_CURRENT_SOURCE");
          await this.repository.markRepairOutcome(scope, runId, "SEALED", null).catch(() => undefined);
          return report;
        } catch (error) {
          const candidate = typeof error === "object" && error !== null && "code" in error
            ? String((error as { code: unknown }).code) : "";
          const failureCode = /^[A-Z][A-Z0-9_]{2,159}$/.test(candidate) ? candidate : "RESEARCH_REPORT_UNAVAILABLE";
          await this.repository.markRepairOutcome(scope, runId, "FAILED", failureCode);
          throw new ResearchReportError("RESEARCH_REPORT_UNAVAILABLE", `Report materialization failed (${failureCode}); retry is scheduled.`, 503);
        }
      }
      const retry = await this.repository.repairStatus(scope, runId);
      if (retry?.state === "FAILED") {
        throw new ResearchReportError("RESEARCH_REPORT_UNAVAILABLE", `Report materialization failed (${retry.failureCode ?? "RESEARCH_REPORT_UNAVAILABLE"}); retry is scheduled.`, 503);
      }
      if (retry?.state === "RETRY") {
        throw new ResearchReportError("RESEARCH_REPORT_NOT_READY", "Report materialization is retrying.", 409);
      }
    }
    throw new ResearchReportError("RESEARCH_REPORT_NOT_FOUND", "Research report was not found.", 404);
  }

  /**
   * A3 U-R2 (BR-21): the stored Report, or a typed absence that names the
   * action that builds one. Unlike `read`, it never claims or runs the LW-02
   * repair, never materializes a native report and never writes a repair
   * outcome: only read-only scoped transactions (`read`, `runContext`,
   * `repairStatus`, `auditRelation`). A forbidden or unknown run keeps the
   * same typed error as `read`; an incompatible stored profile stays 503.
   */
  async readStored(scope: ResearchScope, runId: string): Promise<ResearchStoredReportRead> {
    this.requireEnabled();
    const stored = await this.repository.read(scope, runId);
    if (stored) return { state: "STORED", report: this.detail(stored, (await this.auditRelation(scope, runId))?.verifiedAudit ?? undefined) };
    const run = await this.repository.runContext(scope, runId);
    if (!run) throw new ResearchReportError("RESEARCH_REPORT_NOT_FOUND", "Research report was not found.", 404);
    const absent = (reason: ResearchStoredReportAbsence["reason_code"], build: ResearchStoredReportAbsence["build_action"], extra: { repair_failure_code?: string } = {}) =>
      ({ state: "NOT_STORED" as const, run_id: run.runId, run_state: run.state, reason_code: reason, build_action: build, ...extra });
    if (["DRAFT", "QUEUED", "RUNNING", "SEALING"].includes(run.state)) return absent("RUN_NOT_TERMINAL", AWAIT_RUN_TERMINAL);
    if (run.state === "RECOVERY_REQUIRED") return absent("RUN_RECOVERY_REQUIRED", null);
    if (run.state !== "READY") return absent("RUN_TERMINAL_WITHOUT_REPORT", null);
    if (!run.profileId) return absent("REPORT_NOT_STORED", null);
    let native: boolean;
    try { native = executionRecipe(run.profileId, run.profileDigest).descriptor.schema_version === "research.native-route-profile.v1"; }
    catch { throw new ResearchReportError("RESEARCH_REPORT_UNAVAILABLE", "The run's execution profile is incompatible.", 503); }
    if (native) return absent("NATIVE_REPORT_NOT_DELIVERED", OPEN_REPORT);
    const retry = await this.repository.repairStatus(scope, runId);
    if (retry?.state === "FAILED") return absent("REPORT_REPAIR_FAILED", OPEN_REPORT, { repair_failure_code: retry.failureCode ?? "RESEARCH_REPORT_UNAVAILABLE" });
    if (retry?.state === "RETRY") return absent("REPORT_REPAIR_RETRYING", OPEN_REPORT);
    return absent("REPORT_NOT_STORED", OPEN_REPORT);
  }

  async requestExport(scope: ResearchScope, runId: string, format: ResearchReportExportFormat): Promise<ResearchReportExportStatus> {
    this.requireEnabled();
    if (!await this.repository.read(scope, runId)) {
      const native=await this.nativeReportAbsence(scope,runId);
      if(native?.schema_version==="research.report-unavailable.v1")
        throw new ResearchReportError("NATIVE_REPORT_NOT_DELIVERED", "A sealed Report is not published for this native execution profile.", 409);
    }
    const created = await this.repository.requestExport(scope, runId, format);
    return this.exportStatus(created, scope.workspaceId);
  }

  private async nativeReportAbsence(scope: ResearchScope, runId: string): Promise<ResearchReportReadResponse | null> {
    const run = await this.repository.runContext(scope, runId);
    if (!run?.profileId) return null;
    let recipe;
    try { recipe = executionRecipe(run.profileId, run.profileDigest); }
    catch { throw new ResearchReportError("RESEARCH_REPORT_UNAVAILABLE", "The run's execution profile is incompatible.", 503); }
    if (recipe.descriptor.schema_version !== "research.native-route-profile.v1") return null;
    // A prepared native read model permits the existing bounded local repair;
    // GET never prepares private bytes. Unknown/missing old custody stays typed.
    const native=this.nativeRead ? await this.nativeRead.read(scope,runId):null;
    if(native || recipe.public_profile.trial_count.max===1 && this.windows){
      if(await this.repository.claimMissingWfo(scope,runId,[run.profileId])) {
        try{await this.materialize(scope,runId);await this.repository.markRepairOutcome(scope,runId,"SEALED",null);}
        catch(e){await this.repository.markRepairOutcome(scope,runId,"FAILED","RESEARCH_REPORT_UNAVAILABLE");throw e;}
      }
      const report=await this.repository.read(scope,runId);
      if(report)return this.detail(report);
      // A concurrent bounded repair is not a missing run or a GET conflict.
      // Return the existing typed not-yet-delivered representation below.
    }
    const body = {
      schema_version: "research.report-unavailable.v1" as const,
      read_authority: "PORTAL_PERSISTED_RESEARCH" as const,
      run_id: run.runId, display_label: run.displayLabel, run_state: run.state,
      availability: { state: "NOT_PUBLISHED" as const, reason_code: "NATIVE_REPORT_NOT_DELIVERED" as const },
      execution_profile: { id: run.profileId, digest: run.profileDigest },
      as_of_utc_ms: run.updatedAtUtcMs, may_export: false as const,
    };
    return ResearchReportUnavailableResponseSchema.parse({ ...body,
      etag: `"p18a1_${createHash("sha256").update(canonicalResearchJson(body)).digest("hex")}"` });
  }

  async readExport(scope: ResearchScope, runId: string, jobId: string): Promise<ResearchReportExportStatus> {
    this.requireEnabled();
    const stored = await this.repository.readExport(scope, runId, jobId);
    if (!stored) throw new ResearchReportError("RESEARCH_REPORT_NOT_FOUND", "Research report export was not found.", 404);
    return this.exportStatus(stored, scope.workspaceId);
  }

  async download(scope: ResearchScope, runId: string, jobId: string): Promise<{ status: ResearchReportExportStatus; bytes: Buffer }> {
    this.requireEnabled();
    const stored = await this.repository.download(scope, runId, jobId);
    if (!stored) throw new ResearchReportError("RESEARCH_REPORT_NOT_FOUND", "Research report export was not found.", 404);
    const status = this.exportStatus(stored.status, scope.workspaceId);
    if (status.state !== "READY") {
      throw new ResearchReportError("RESEARCH_REPORT_EXPORT_NOT_READY", "Research report export is not ready.", 409);
    }
    return { status, bytes: stored.bytes };
  }

  /** One bounded, explicit worker claim. Deployment controls invocation. */
  async processOneExport(): Promise<{ processed: false } | { processed: true; job: ResearchReportExportStatus }> {
    this.requireEnabled();
    const claim = await this.repository.claimOne(this.config.RESEARCH_REPORT_EXPORT_LEASE_SECONDS);
    if (!claim) return { processed: false };
    try {
      const rendered = this.renderExport(claim);
      const completed = await this.repository.completeClaim(claim, rendered);
      return { processed: true, job: this.exportStatus(completed, claim.workspaceId) };
    } catch (error) {
      // A transform failure is a durable typed outcome. It must not start a
      // source recomputation or retain a partially built disk/scratch file.
      await this.repository.failClaim(claim, this.failureCode(error));
      if (error instanceof ResearchReportError) throw error;
      throw new ResearchReportError("RESEARCH_REPORT_UNAVAILABLE", "Report export transformer failed.", 503);
    }
  }

  private detail(stored: StoredResearchReport, linkedAudit?: import("./final-audit.contract").VerifiedPinnedAudit): ResearchReportDetailResponse {
    const response = {
      schema_version: "research.report-detail.v1" as const,
      source_revision_scope: "CAPTURED_READ_REPRESENTATION" as const,
      final_audit_applicable: finalAuditTargetApplicable("final_audit" in stored.frozenCore ? stored.frozenCore.final_audit : undefined),
      ...(linkedAudit ? { linked_final_audit: linkedAudit } : {}),
      ...(stored.enrichedAnalysis ? { enriched_analysis: stored.enrichedAnalysis } : {}),
      enriched_analysis_availability: enrichedAvailability(stored.enrichedAnalysis),
      read_authority: "PORTAL_PERSISTED_RESEARCH" as const,
      run_id: stored.runId,
      display_label: stored.displayLabel ?? null,
      report_revision: stored.reportRevision,
      sealed_at_utc_ms: stored.sealedAtUtcMs,
      presentation_revision: "research.report-presentation.v1" as const,
      frozen_core: stored.frozenCore,
      approval_annotation: {
        state: stored.annotation.state,
        text: stored.annotation.text,
        source_updated_at_utc_ms: stored.annotation.sourceUpdatedAtUtcMs,
        availability: stored.annotation.state === "AVAILABLE" ? AVAILABLE : NOT_PUBLISHED("P18_APPROVAL_ANNOTATION_NOT_PUBLISHED"),
      },
      exports: {
        formats: ["REPORT_JSON", "REPORT_CSV"] as const,
        maximum_bytes: this.config.RESEARCH_REPORT_EXPORT_MAXIMUM_BYTES,
        // X2 · B5 decision (X2-D09): no bounded, safe path exists for either.
        //  - ARCHIVE of the sealed P05 parts would hand out private retained
        //    bytes, including the OHLCV bars the observation parts carry (P05:
        //    a GET never reopens private artifact bytes; this contract carries
        //    no raw market rows).
        //  - PARQUET of the report rowset needs a pinned Parquet writer; the
        //    Control API ships none and the report is already JSON/CSV exact.
        unavailable_formats: [
          { format: "PARQUET" as const, reason_code: "P18_CONTROL_API_HAS_NO_PINNED_PARQUET_WRITER" },
          { format: "ARCHIVE" as const, reason_code: "P18_ARCHIVE_WOULD_EXPOSE_PRIVATE_P05_BYTES_AND_RAW_MARKET_ROWS" },
        ],
      },
    };
    // The core revision is immutable; the delivered representation also has a
    // mutable annotation and a presentation-only label. A core-only ETag could
    // return 304 after either changed, hiding the new truth from the browser.
    return this.detailCalculations.calculate(response, () => {
      const etag = `"p18r1_${memoizedResearchJsonDigest(response)}"`;
      const parsed = ResearchReportDetailResponseSchema.safeParse({ ...response, etag });
      if (!parsed.success) throw new ResearchReportError("RESEARCH_REPORT_UNAVAILABLE", "Stored report is incompatible.", 503);
      return parsed.data;
    });
  }

  private exportStatus(job: ResearchReportExportJob, workspaceId: string): ResearchReportExportStatus {
    const response = {
      schema_version: "research.report-export.v1" as const,
      job_id: job.jobId,
      run_id: job.runId,
      report_revision: job.reportRevision,
      format: job.format,
      state: job.state,
      requested_at_utc_ms: job.requestedAtUtcMs,
      completed_at_utc_ms: job.completedAtUtcMs,
      size_bytes: job.sizeBytes,
      sha256: job.sha256,
      content_type: job.contentType,
      filename: job.filename,
      download_href: job.state === "READY" ? `/api/v1/quantbt/runs/${job.runId}/report/exports/${job.jobId}/download?workspace_id=${encodeURIComponent(workspaceId)}` : null,
      failure_code: job.failureCode,
    };
    const parsed = ResearchReportExportStatusSchema.safeParse(response);
    if (!parsed.success) throw new ResearchReportError("RESEARCH_REPORT_UNAVAILABLE", "Report export state is incompatible.", 503);
    return parsed.data;
  }

  private renderExport(claim: ClaimedResearchReportExport): {
    bytes: Buffer; sha256: string; contentType: "application/json" | "text/csv"; filename: string;
  } {
    const payload = {
      schema_version: "research.report-export-document.v1",
      report_revision: claim.reportRevision,
      frozen_core_sha256: claim.frozenCoreDigest,
      sealed_at_utc_ms: claim.sealedAtUtcMs,
      presentation_revision: "research.report-presentation.v1",
      frozen_core: claim.frozenCore,
      approval_annotation: claim.annotation,
    };
    const bytes = claim.format === "REPORT_JSON"
      ? Buffer.from(canonicalResearchJson(payload), "utf8")
      : Buffer.from(this.csv(payload), "utf8");
    if (bytes.byteLength > this.config.RESEARCH_REPORT_EXPORT_MAXIMUM_BYTES) {
      throw new ResearchReportError("RESEARCH_REPORT_UNAVAILABLE", "Report export exceeds its declared byte budget.", 503);
    }
    const extension = claim.format === "REPORT_JSON" ? "json" : "csv";
    return {
      bytes,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      contentType: claim.format === "REPORT_JSON" ? "application/json" : "text/csv",
      filename: `quantbt-${claim.runId}-${claim.reportRevision}.${extension}`,
    };
  }

  private csv(payload: { frozen_core: ResearchReportFrozenCore; approval_annotation: ClaimedResearchReportExport["annotation"] }): string {
    const lines = ["section,key,label,value,state,reason_code"];
    if(payload.frozen_core.schema_version==="research.report-frozen-core.v2"&&payload.frozen_core.native_report){
      const native=payload.frozen_core.native_report;
      if(native.freeze&&native.optimization){
      for(const [key,value] of Object.entries(native.freeze.selected_parameters))
        lines.push(["native_parameters",key,key,value,"AVAILABLE",null].map(csvCell).join(","));
      for(const [key,value] of Object.entries({selected_trial_number:String(native.freeze.selected_trial_number),
        selected_trial_ordinal:String(native.freeze.selected_trial_ordinal),selected_trial_scope:native.freeze.selected_trial_scope,
        selected_parameters_digest:native.freeze.selected_parameters_digest,manifest_digest:native.freeze.artifact.manifest_digest,
        selection_method:native.optimization.selection_method,verification_scope:native.freeze.integrity.verification_scope}))
        lines.push(["native_selection",key,key,value,"AVAILABLE",null].map(csvCell).join(","));
      }
      if(native.execution)for(const [key,value] of Object.entries({execution_route:native.execution.execution_route,input_protocol:native.execution.input_protocol,
        fills_count:String(native.execution.fills_count),orders_count:native.execution.orders_count===null?null:String(native.execution.orders_count),
        fees:native.execution.fees.total,funding:native.execution.funding.total,cost_scope:native.execution.cost_scope}))
        lines.push(["native_execution",key,key,value,value===null?"NOT_PUBLISHED":"AVAILABLE",value===null?"NATIVE_RESULT_SERIES_NOT_PUBLISHED":null].map(csvCell).join(","));
      for(const window of native.windows){
        lines.push(["native_window",window.window,window.window,null,window.availability.state,window.availability.reason_code].map(csvCell).join(","));
        if(window.analysis)for(const [key,fact] of Object.entries(window.analysis.metrics) as Array<[string,{value:string|null;state:string;reason_code:string|null}]>)
          lines.push([`native_${window.window}`,key,key,fact.value,fact.state,fact.reason_code].map(csvCell).join(","));
      }
    }
    if (payload.frozen_core.schema_version === "research.report-failed-core.v1") {
      // X2: a failed-run sheet exports its outcome, identity, stages and artifacts — no metric exists.
      const failed = payload.frozen_core;
      lines.push(["outcome", "state", "Outcome", failed.outcome.state, "AVAILABLE", null].map(csvCell).join(","));
      lines.push(["outcome", "headline", "Headline", failed.outcome.headline, "AVAILABLE", null].map(csvCell).join(","));
      lines.push(["outcome", "failure_code", "Failure code", failed.outcome.failure_code, "AVAILABLE", null].map(csvCell).join(","));
      for (const field of failed.identity) {
        lines.push(["identity", field.key, field.label, field.value, field.availability.state, field.availability.reason_code].map(csvCell).join(","));
      }
      for (const stage of failed.stages) {
        lines.push(["stage", stage.key, stage.state, stage.check.text, stage.check.result, stage.check.availability.reason_code].map(csvCell).join(","));
      }
      for (const artifact of failed.artifacts) {
        lines.push(["artifact", artifact.name, artifact.state, artifact.digest, artifact.state, null].map(csvCell).join(","));
      }
      lines.push(["annotation", "approval_annotation", "Approval annotation", payload.approval_annotation.text, payload.approval_annotation.state, payload.approval_annotation.state === "AVAILABLE" ? null : "P18_APPROVAL_ANNOTATION_NOT_PUBLISHED"].map(csvCell).join(","));
      return `${lines.join("\r\n")}\r\n`;
    }
    for (const field of payload.frozen_core.identity) {
      lines.push(["identity", field.key, field.label, field.value, field.availability.state, field.availability.reason_code].map(csvCell).join(","));
    }
    for (const metric of payload.frozen_core.metrics) {
      lines.push(["metric", metric.key, metric.label, metric.value, metric.availability.state, metric.availability.reason_code].map(csvCell).join(","));
    }
    for (const item of payload.frozen_core.headline) {
      lines.push(["headline", item.key, item.label, item.value, item.availability.state, item.availability.reason_code].map(csvCell).join(","));
    }
    const core = payload.frozen_core;
    if (core.schema_version === "research.report-frozen-core.v2") {
      // v2 only: a v1 export stays byte-identical to what it always produced.
      for (const item of core.passport) {
        lines.push(["passport", item.key, item.label, item.text, item.state, item.reason_code].map(csvCell).join(","));
      }
      for (const row of core.folds.rows) {
        for (const [key, label, value] of [
          ["is_sharpe", "IS Sharpe", row.is_sharpe], ["oos_sharpe", "OOS Sharpe", row.oos_sharpe],
          ["decay", "Decay", row.decay], ["contribution_fraction", "Contribution", row.contribution_fraction],
          ["max_drawdown_fraction", "Max drawdown", row.max_drawdown_fraction], ["oos_trades", "OOS trades", row.oos_trades],
        ] as const) {
          lines.push([`fold:${row.fold_id}`, key, label, value.value, value.availability.state, value.availability.reason_code].map(csvCell).join(","));
        }
        lines.push([`fold:${row.fold_id}`, "verdict", "Verdict", row.verdict, "AVAILABLE", null].map(csvCell).join(","));
      }
    }
    lines.push(["annotation", "approval_annotation", "Approval annotation", payload.approval_annotation.text, payload.approval_annotation.state, payload.approval_annotation.state === "AVAILABLE" ? null : "P18_APPROVAL_ANNOTATION_NOT_PUBLISHED"].map(csvCell).join(","));
    return `${lines.join("\r\n")}\r\n`;
  }

  private failureCode(error: unknown): string {
    if (error instanceof ResearchReportError && error.message.includes("byte budget")) return "P18_EXPORT_MAXIMUM_BYTES_EXCEEDED";
    return "P18_EXPORT_TRANSFORM_FAILED";
  }

  private requireEnabled(): void {
    if (this.config.FEATURE_RESEARCH_REPORTS !== "true") {
      throw new ResearchReportError("RESEARCH_REPORT_UNAVAILABLE", "Research Report is not enabled in this deployment.", 503);
    }
  }
}
