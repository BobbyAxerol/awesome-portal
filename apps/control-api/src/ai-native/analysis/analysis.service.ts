/**
 * S3-B1 · analysis jobs (DX-91, DX-94, DX-97; V11 §11.2 `POST /analyses`,
 * `GET /analyses/{aid}`, §15.2, §19.4).
 *
 * create / rerun / get / list / rows of declared analyses, the synchronous
 * episode scan (persisted as an IN_PROCESS_TS attempt when a session is
 * named), the session allowance and its `approval` interaction, the approval
 * answer hook, and the snapshot compute axis.
 *
 * Order of a write: runner configured (else 503) → session owned by the actor
 * in the workspace (else one neutral 404) → spec checks (formula grammar,
 * binding of the workspace, cursor inside the range) → idempotent replay →
 * allowance (beyond it: an `approval` interaction is opened and the call is
 * refused 409 `ANALYSIS_ALLOWANCE_EXHAUSTED`) → one transaction writing the
 * analysis, its QUEUED attempt, the outbox row and the audit row → the
 * dispatcher is woken.
 *
 * What this service never does: report RUNNING before a worker or the
 * in-process evaluator started, require a registered alpha, read or write a
 * QuantBT run, let an interaction answer grant anything but the one analysis
 * the approval describes, widen `labels_allowed` (it is false for causal
 * authoring tasks), or reuse an old attempt's artifacts as a new attempt's.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { Inject, Injectable, Logger, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AI_NATIVE_STORE } from "../ai-native.tokens";
import { AiNativeClock } from "../clock";
import { canonicalJson, sha256Digest } from "../context/canonical";
import { AiNativeEventsFanout } from "../events.fanout";
import { newAiNativeId } from "../ids";
import { toPublicEvent, toPublicInteraction } from "../projection";
import {
  AI_NATIVE_ANALYSIS_DEFINITION_VERSIONS,
  AI_NATIVE_ANALYSIS_LIMITS,
  AI_NATIVE_FORMULA_FUNCTIONS,
  AiNativeAnalysisSpecSchema,
  type AiNativeAnalysis,
  type AiNativeAnalysisAttempt,
  type AiNativeAnalysisCancelResult,
  type AiNativeAnalysisCreateRequest,
  type AiNativeAnalysisEstimate,
  type AiNativeAnalysisListPage,
  type AiNativeAnalysisSpec,
  type AiNativeArtifactManifest,
  type AiNativeArtifactRowsPage,
  type AiNativeComputeAxis,
  type AiNativeEpisodeRequest,
  type AiNativeEpisodeSet,
  type AiNativeInteractionApproval,
  type AiNativeMarketBinding,
} from "../session.contract";
import type { AiNativeStore, EventDraft, InteractionRow, TaskKind } from "../session.store";
import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup, resolveFromRepository } from "./analysis.ingest";
import {
  AI_NATIVE_ANALYSIS_TRANSPORT,
  AI_NATIVE_PREVIEW_ANALYSIS_KIND, // A3 §9.3
  isPreviewAnalysis,
  type AiNativeAnalysesSummary, // A3 §9.3
  type AiNativeAnalysisTransport,
  type AiNativeApprovalHandler,
  type AiNativeComputeAxisReader,
  type AiNativeTaskStopHook,
} from "./analysis.ports";
import {
  AI_NATIVE_ANALYSIS_STORE,
  analysisNotReadable,
  TERMINAL_ANALYSIS_STATUSES,
  type AiNativeAnalysisStore,
  type AiNativeAnalysisTx,
  type AnalysisRow,
  type ArtifactManifestRow,
  type AttemptStateRow,
} from "./analysis.store";
import { decimalOf, InvalidBarsError, predicateWindow, scanEpisodes } from "./episodes.engine";
import { checkFormula, FORMULA_BAR_COLUMNS } from "./formula";
import { AI_NATIVE_FAIR_SHARE, AiNativeAnalysisGovernor, latestStates, type AllowanceUsage } from "./governor.service"; // S11-C4: AI_NATIVE_FAIR_SHARE
import { AiNativeMarketContextService, MARKET_EPISODES_OPERATION_ID, parseBarsCursor, type MarketScan } from "./market-context.service";
// S11-B4 (BR-112, F6-13)
import {
  AI_NATIVE_EVALUATION_SCOPE,
  type AiNativeEvaluationScopeReader,
  AiNativeCutoffRefused,
  CAUSAL_TASK_KINDS,
  causalCutoffRefusal,
  effectiveScope,
  requestedWindow,
} from "../context/cutoff";
// S11-F2 (A 3.4): `analysis.find_counterexamples` published on the snapshot and re-checked on the scan that names its analysis.
import type { AiNativeActionAffordance, AiNativeContextRef } from "../session.contract";
import type { AiNativeAnalysisStatus } from "../session.contract"; // S11-K4
import { AI_NATIVE_BUDGET_PREFERENCES, defaultAnalysisBudget, effectiveAnalysisSpec, type AnalysisBudgetPreferenceReader } from "./effective-budget"; // A3-E
import { counterexampleAffordance, counterexampleCandidate, counterexampleGate, counterexampleRefusal, type CounterexampleCandidate } from "./counterexamples.logic";
// end S11-F2

export const ANALYSIS_CREATE_OPERATION_ID = "aiNativeAnalysisCreateV1";
export const ANALYSIS_RERUN_OPERATION_ID = "aiNativeAnalysisRerunV1";
export const ANALYSIS_APPROVAL_OPERATION_ID = "aiNativeAnalysisApprovalV1";
/** S10-B1 (BR-43): the cancel route's operation and the two control-side reasons of a cancelled attempt. */
export const ANALYSIS_CANCEL_OPERATION_ID = "aiNativeAnalysisCancelV1";
export const ANALYSIS_CANCEL_REASONS = { USER: "USER_CANCELLED", TASK_STOP: "TASK_STOPPED" } as const;
export const ANALYSIS_LIST_PAGE = 50;
/** S11-B3 (F14-06): the task STOP scan pages the whole session (50 per page) up to this many pages (10 000 analyses), then stops typed in the log. */
export const TASK_STOP_SCAN_PAGES_MAX = 200;
/** The question id of every analysis approval card. */
export const APPROVAL_QUESTION_ID = "analysis_allowance";
const WORKER_IMAGE = "ai_native_analysis (apps/portal/backend/src/portal_api/ai_native)";
/** An approval card keeps the exact request server-side; it must fit the 64 KiB interaction card bound. */
const APPROVAL_CARD_MAX_CHARS = 60_000;

export const DEFAULT_ANALYSIS_BUDGET = Object.freeze({
  cpu_ms: AI_NATIVE_ANALYSIS_LIMITS.cpuMs,
  wall_ms: AI_NATIVE_ANALYSIS_LIMITS.wallMs,
  memory_bytes: AI_NATIVE_ANALYSIS_LIMITS.memoryBytes,
  output_bytes: AI_NATIVE_ANALYSIS_LIMITS.outputBytes,
});

export type AnalysisServiceConfig = Pick<ControlApiConfig,
  "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_ANALYSIS" | "FEATURE_AI_NATIVE_FIXTURE_EVIDENCE" | "AI_NATIVE_ARTIFACT_ROOT">
  /* S11-B4 (BR-112): the causal cutoff refusal rides context v1 (absent = off, the S10 behaviour). */
  & Partial<Pick<ControlApiConfig, "FEATURE_AI_NATIVE_CONTEXT_V1">>;

export interface AnalysisActor {
  actorUserId: string;
  workspaceId: string;
}

/** Who asks and from where; the gateway fills the tool fields from the live attempt. */
export interface AnalysisOrigin {
  origin: "USER" | "AGENT" | "APPROVAL";
  taskId: string | null;
  taskKind: TaskKind | null;
  turnId?: string | null;
  attemptId?: string | null;
  allowanceGrantRef?: string | null;
}

/** 409 beyond the allowance; `interactionId` names the approval opened (null when none could be opened). */
export class AnalysisAllowanceExhausted extends AiNativeError {
  constructor(
    readonly interactionId: string | null,
    readonly estimate: AiNativeAnalysisEstimate,
    readonly nextActionId: "interactions.reply" | "conversation.send" | "analysis.rescope",
  ) {
    super("ANALYSIS_ALLOWANCE_EXHAUSTED", interactionId
      ? "This session's analysis allowance is spent; an approval was requested. Nothing was run."
      : "This session's analysis allowance is spent and no approval could be opened here; ask in the conversation or rescope. Nothing was run.", 409);
    this.name = "AnalysisAllowanceExhausted";
  }
}

/** 503: nothing would run the job (no runner configured) or the source is temporarily unavailable. */
export class AnalysisResourceUnavailable extends AiNativeError {
  constructor(message: string, readonly retryAfterMs: number, readonly queuePosition: number | null = null) {
    super("ANALYSIS_RESOURCE_UNAVAILABLE", message, 503);
    this.name = "AnalysisResourceUnavailable";
  }
}

function invalid(message: string): AiNativeError {
  return new AiNativeError("AI_NATIVE_ANALYSIS_INVALID", message, 400);
}

function encodeCursor(value: Record<string, string | number>): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function decodeCursor(cursor: string): Record<string, unknown> {
  try {
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw invalid("The cursor is not valid for this list.");
}

/** The code artifact of a job: the rendered definition and its digest (DX-91). */
export function renderCode(spec: AiNativeAnalysisSpec): { definition_version: string; rendered: string; digest: string } {
  const rendered = canonicalJson({ kind: spec.kind, definition_version: spec.definition_version, parameters: spec.parameters });
  return { definition_version: spec.definition_version, rendered, digest: sha256Digest(rendered) };
}

/** Governor upper bound before a run (V11 §19.4: estimate ≠ actual); each value capped by the attempt budget. */
export function estimateOf(spec: AiNativeAnalysisSpec, bars: number | null): AiNativeAnalysisEstimate {
  const values = bars ?? Object.values(spec.inputs.series).reduce((total, series) => total + series.length, 0);
  const cpu = Math.min(spec.budget.cpu_ms, 200 + values);
  return {
    cpu_ms: cpu,
    wall_ms: Math.min(spec.budget.wall_ms, cpu * 2 + 1_000),
    memory_bytes: Math.min(spec.budget.memory_bytes, 67_108_864 + values * 2_048),
    output_bytes: Math.min(spec.budget.output_bytes, 65_536 + values * 256),
    bars,
  };
}

/**
 * S10-B1 (F6-12, DX-S10-B1-4): a kind this build declares but whose stored
 * definition version it no longer runs (a rerun or an approved request of a
 * spec written by another build) is refused typed before anything is queued
 * or charged; the worker would only refuse it after dispatch.
 */
export function assertKindRunnable(spec: Pick<AiNativeAnalysisSpec, "kind" | "definition_version">): void {
  const declared = (AI_NATIVE_ANALYSIS_DEFINITION_VERSIONS as Record<string, string>)[spec.kind];
  if (declared === undefined || declared !== spec.definition_version) {
    throw new AiNativeError("ANALYSIS_KIND_UNSUPPORTED", `${spec.kind} runs ${declared ?? "no definition"} here, not ${spec.definition_version}; nothing was queued.`.slice(0, 500), 422);
  }
}

@Injectable()
export class AiNativeAnalysisService implements AiNativeApprovalHandler, AiNativeComputeAxisReader, /* S10-B1 */ AiNativeTaskStopHook {
  private readonly logger = new Logger("AiNativeAnalysisService");

  constructor(
    @Inject(AI_NATIVE_ANALYSIS_STORE) private readonly store: AiNativeAnalysisStore,
    @Inject(AI_NATIVE_STORE) private readonly sessions: AiNativeStore,
    @Inject(AiNativeMarketContextService) private readonly market: AiNativeMarketContextService,
    @Inject(AiNativeAnalysisGovernor) private readonly governor: AiNativeAnalysisGovernor,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: AnalysisServiceConfig,
    @Inject(AiNativeAnalysisWakeup) private readonly wakeup: AiNativeAnalysisWakeup,
    @Inject(AI_NATIVE_ANALYSIS_TRANSPORT) private readonly transport: AiNativeAnalysisTransport,
    @Optional() @Inject(AiNativeEventsFanout) private readonly fanout: AiNativeEventsFanout | null = null,
    /* S10-B1 (BR-40, BR-43): transitions are announced and control-side cancels written through the ingest; absent → neither. */
    @Optional() @Inject(AiNativeAnalysisIngestService) private readonly ingest: AiNativeAnalysisIngestService | null = null,
    /* S11-B4 (BR-112): the session's evaluation scope for the causal cutoff refusal; absent → every session CAUSAL. */
    @Optional() @Inject(AI_NATIVE_EVALUATION_SCOPE) private readonly scopes: AiNativeEvaluationScopeReader | null = null,
    /* A3-E (A3 §11.3): the person's saved budget (Settings' budget_effective); absent → no setting (the request / ceiling, unpinned). */
    @Optional() @Inject(AI_NATIVE_BUDGET_PREFERENCES) private readonly budgets: AnalysisBudgetPreferenceReader | null = null,
  ) {}

  /**
   * S11-B4 (BR-112, F6-13): a causal task (AUTHORING) in a CAUSAL session reads
   * no bar past `t_open + interval ≤ cutoff` and asks for no label cutoff past
   * the binding's; refused typed before anything is read, queued or charged.
   * Context v1 off → no check (the S10 narrowing of `labels_allowed` stays).
   */
  /** S11-B4 (F6-13): true when the cutoff rule binds this task kind's reads (context v1 on, causal kind); tool summaries then name it. */
  cutoffRuleApplies(taskKind: TaskKind | null): boolean {
    return this.config.FEATURE_AI_NATIVE_CONTEXT_V1 === "true" && taskKind !== null && CAUSAL_TASK_KINDS.has(taskKind);
  }

  async assertCausalCutoff(actor: AnalysisActor, sessionId: string | null, taskKind: TaskKind | null, binding: AiNativeMarketBinding,
    cursorFrom: string | null, bars: number | null, requestedCutoffUtcMs: number | null): Promise<void> {
    if (this.config.FEATURE_AI_NATIVE_CONTEXT_V1 !== "true" || taskKind === null || !CAUSAL_TASK_KINDS.has(taskKind)) return;
    const scope = sessionId && this.scopes ? await this.scopes.effectiveScope(actor, sessionId) : effectiveScope([]);
    const window = requestedWindow(binding.range, binding.interval_ms, parseBarsCursor(cursorFrom, binding),
      Math.min(bars ?? AI_NATIVE_ANALYSIS_LIMITS.scanBarsMax, AI_NATIVE_ANALYSIS_LIMITS.scanBarsMax));
    const refusal = causalCutoffRefusal({ taskKind, scope, bindingRef: binding.binding_ref, cutoffUtcMs: binding.cutoff_utc_ms, intervalMs: binding.interval_ms,
      windowStartUtcMs: window.start, windowEndUtcMs: window.end, requestedCutoffUtcMs });
    if (refusal) throw new AiNativeCutoffRefused(refusal);
  }

  enabled(): boolean {
    return this.config.FEATURE_AI_NATIVE === "true" && this.config.FEATURE_AI_NATIVE_ANALYSIS === "true";
  }

  // ------------------------------------------------------------------ writes

  async create(actor: AnalysisActor, request: AiNativeAnalysisCreateRequest, origin: AnalysisOrigin): Promise<{ analysis: AiNativeAnalysis; replayed: boolean }> {
    if (!this.transport.available()) {
      throw new AnalysisResourceUnavailable("No analysis runner is configured in this deployment; nothing was queued.", 60_000);
    }
    const asked = AiNativeAnalysisSpecSchema.parse(request.spec);
    assertKindRunnable(asked); // S10-B1 (F6-12)
    // A3-E (A3 §11.3): one effective budget for every origin, pinned here (the digest, the reservation and the job carry it).
    const budget = this.budgets ? effectiveAnalysisSpec(asked, origin.origin, await this.budgets.analysisBudgetOf(actor.actorUserId)) : null;
    const spec = budget?.spec ?? asked;
    const specDigest = sha256Digest(spec);
    const prepared = await this.store.withActor(actor, "read", async (tx) => {
      const prior = await tx.findAnalysisByKey(actor.workspaceId, actor.actorUserId, request.idempotency_key);
      if (prior) {
        if (prior.spec_digest !== specDigest || prior.session_id !== request.session_id) {
          throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was used for a different analysis.", 409);
        }
        return { replay: prior } as const;
      }
      await this.ownedSession(tx, actor, request.session_id);
      await this.assertQueuedShare(tx, actor); // S11-C4 (BR-12): backpressure before anything is checked further or queued
      const binding = await this.checkSpec(tx, actor.workspaceId, spec);
      const usage = origin.allowanceGrantRef ? null : await this.governor.allowanceUsage(tx, request.session_id);
      return { replay: null, binding, usage } as const;
    });
    if (prepared.replay) return { analysis: await this.get(actor, prepared.replay.analysis_id), replayed: true };
    // S11-B4 (BR-112): the causal cutoff, before the allowance (nothing is charged or opened for a refused request).
    if (prepared.binding) {
      await this.assertCausalCutoff(actor, request.session_id, origin.taskKind, prepared.binding, spec.inputs.cursor_from, spec.inputs.max_bars, spec.cutoff_utc_ms);
    }
    const estimate = estimateOf(spec, this.barsOf(spec, prepared.binding));
    if (prepared.usage && !this.governor.withinAllowance(prepared.usage, estimate)) {
      await this.refuseOverAllowance(actor, request.session_id, origin, spec, estimate, prepared.usage);
    }
    const now = this.clock.now();
    const analysisId = newAiNativeId("an");
    const attemptId = newAiNativeId("ana");
    const row: AnalysisRow = {
      analysis_id: analysisId,
      workspace_id: actor.workspaceId,
      session_id: request.session_id,
      task_id: origin.taskId,
      actor_user_id: actor.actorUserId,
      origin: origin.origin,
      kind: spec.kind,
      definition_version: spec.definition_version,
      spec,
      spec_digest: specDigest,
      code_digest: renderCode(spec).digest,
      binding_ref: spec.inputs.binding_ref,
      source_kind: this.sourceKindOf(prepared.binding),
      labels_allowed: spec.labels_allowed && origin.taskKind !== "AUTHORING",
      estimate,
      allowance_grant_ref: origin.allowanceGrantRef ?? null,
      idempotency_key: request.idempotency_key,
      created_at_utc_ms: now,
      ...(budget ? { budget_ref: budget.ref, budget_basis: budget.basis } : {}), // A3-E (migration 196)
    };
    await this.store.withActor(actor, "write", async (tx) => {
      await tx.insertAnalysis(row);
      await this.queueAttempt(tx, row, attemptId, 1, 1, now);
      await tx.insertAudit({ audit_id: newAiNativeId("aud"), workspace_id: actor.workspaceId, actor_user_id: actor.actorUserId,
        operation_id: ANALYSIS_CREATE_OPERATION_ID, effect_class: "ANALYZE_BOUNDED", target_ref: analysisId, outcome: "APPLIED",
        reason_code: origin.allowanceGrantRef ? "ANALYSIS_APPROVED_BEYOND_ALLOWANCE" : null, created_at: now });
    });
    this.wakeup.wake();
    await this.ingest?.announce(attemptId); // S10-B1 (BR-40): QUEUED
    return { analysis: await this.get(actor, analysisId), replayed: false };
  }

  // S11-C4 (BR-12, BR-74 AI side): a person with the fair-share bound of attempts already waiting is refused typed (503, retry later); nothing is queued.
  private async assertQueuedShare(tx: AiNativeAnalysisTx, actor: AnalysisActor): Promise<void> {
    if (await this.governor.overQueuedShare(tx, actor.workspaceId, actor.actorUserId)) {
      throw new AnalysisResourceUnavailable(
        `You already have ${AI_NATIVE_FAIR_SHARE.queuedPerOwnerMax} analyses waiting for a slot; nothing was queued. Try again when one has started.`, 30_000);
    }
  }
  // end S11-C4

  /** `Rerun · same binding`: a new attempt of the same spec; earlier attempts and their artifacts stay. */
  async rerun(actor: AnalysisActor, analysisId: string, idempotencyKey: string, origin: AnalysisOrigin): Promise<{ analysis: AiNativeAnalysis; replayed: boolean }> {
    if (!this.transport.available()) {
      throw new AnalysisResourceUnavailable("No analysis runner is configured in this deployment; nothing was queued.", 60_000);
    }
    const digest = sha256Digest({ operation: ANALYSIS_RERUN_OPERATION_ID, analysisId });
    const prepared = await this.store.withActor(actor, "read", async (tx) => {
      const analysis = await this.readable(tx, actor, analysisId);
      const prior = await tx.findCommandReceipt(actor.workspaceId, idempotencyKey);
      if (prior) {
        if (prior.operation_id !== ANALYSIS_RERUN_OPERATION_ID || prior.request_digest !== digest) {
          throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was used for a different request.", 409);
        }
        return { replay: true, analysis } as const;
      }
      const states = await tx.attemptStates([analysisId]);
      const latest = latestStates(states);
      if ([...latest.values()].some((state) => !TERMINAL_ANALYSIS_STATUSES.has(state.status))) {
        throw new AiNativeError("ANALYSIS_RESULT_CONFLICT", "An attempt of this analysis is still queued or running.", 409);
      }
      if (analysis.binding_ref) await this.market.bindingIn(tx, actor.workspaceId, analysis.binding_ref);
      await this.assertQueuedShare(tx, actor); // S11-C4 (BR-12)
      const usage = await this.governor.allowanceUsage(tx, analysis.session_id);
      const ordinal = Math.max(...states.map((state) => state.ordinal)) + 1;
      const fencing = Math.max(...states.map((state) => state.fencing_token)) + 1;
      return { replay: false, analysis, usage, ordinal, fencing } as const;
    });
    if (prepared.replay) return { analysis: await this.get(actor, analysisId), replayed: true };
    const { analysis } = prepared;
    assertKindRunnable(analysis.spec); // S10-B1 (F6-12): before the allowance, so nothing is charged or opened
    if (!analysis.allowance_grant_ref && !this.governor.withinAllowance(prepared.usage, analysis.estimate)) {
      await this.refuseOverAllowance(actor, analysis.session_id, origin, analysis.spec, analysis.estimate, prepared.usage);
    }
    if (prepared.ordinal > 1_000) throw invalid("This analysis has too many attempts.");
    const now = this.clock.now();
    const attemptId = newAiNativeId("ana");
    await this.store.withActor(actor, "write", async (tx) => {
      await this.queueAttempt(tx, analysis, attemptId, prepared.ordinal, prepared.fencing, now);
      await tx.insertCommandReceipt({ workspace_id: actor.workspaceId, idempotency_key: idempotencyKey, operation_id: ANALYSIS_RERUN_OPERATION_ID,
        actor_user_id: actor.actorUserId, request_digest: digest, response: { analysis_id: analysisId, attempt_id: attemptId }, created_at_utc_ms: now });
      await tx.insertAudit({ audit_id: newAiNativeId("aud"), workspace_id: actor.workspaceId, actor_user_id: actor.actorUserId,
        operation_id: ANALYSIS_RERUN_OPERATION_ID, effect_class: "ANALYZE_BOUNDED", target_ref: analysisId, outcome: "APPLIED", reason_code: null, created_at: now });
    });
    this.wakeup.wake();
    await this.ingest?.announce(attemptId); // S10-B1 (BR-40): QUEUED
    return { analysis: await this.get(actor, analysisId), replayed: false };
  }

  /**
   * Synchronous episode scan (`POST market-context/{ref}/episodes`, tool
   * `market.find_episodes`): ≤ 8 192 bars per call in TypeScript, cursor
   * beyond. With a session it is persisted as an EPISODES analysis whose one
   * attempt ran IN_PROCESS_TS (QUEUED → RUNNING → SUCCEEDED, each at the time
   * it happened) and counts toward the allowance.
   */
  async episodes(actor: AnalysisActor, bindingRef: string, request: AiNativeEpisodeRequest, origin: AnalysisOrigin): Promise<AiNativeEpisodeSet> {
    if (request.scan.binding_ref !== bindingRef) throw invalid("The scan names a different market context than the path.");
    const window = predicateWindow(request.predicate);
    if (window === "INVALID_WINDOW") throw invalid("The predicate window must be an integer from 2 to 512.");
    const binding = await this.market.binding(actor, bindingRef);
    const cursorFrom = request.scan.cursor_from ?? null;
    parseBarsCursor(cursorFrom, binding);
    await this.assertCausalCutoff(actor, request.session_id ?? null, origin.taskKind, binding, cursorFrom, request.scan.max_bars ?? null, null); // S11-B4 (BR-112)
    const labelsAllowed = request.labels_allowed && origin.taskKind !== "AUTHORING";
    // A3-E (A3 §11.3): the scan names no budget; it takes the person's setting where set, else the ceiling (was DEFAULT_ANALYSIS_BUDGET).
    const pinned = this.budgets ? defaultAnalysisBudget(await this.budgets.analysisBudgetOf(actor.actorUserId)) : null;
    const spec = AiNativeAnalysisSpecSchema.parse({
      question: `Episode scan: ${request.predicate.feature} ${request.predicate.op} ${request.predicate.value}`,
      kind: "EPISODES",
      definition_version: AI_NATIVE_ANALYSIS_DEFINITION_VERSIONS.EPISODES,
      inputs: { binding_ref: bindingRef, cursor_from: cursorFrom, max_bars: request.scan.max_bars ?? null, series: {}, scalars: {} },
      budget: pinned?.budget ?? DEFAULT_ANALYSIS_BUDGET,
      seed: null,
      cutoff_utc_ms: binding.cutoff_utc_ms,
      labels_allowed: request.labels_allowed,
      parameters: { predicate: request.predicate, overlap_policy: request.overlap_policy, horizon_bars: request.horizon_bars ?? null },
    });
    const sessionId = request.session_id ?? null;
    // S11-F2 (A 3.4, DX-304): a counterexample scan re-checks the `analysis.find_counterexamples` gate on the analysis it names, before any scan.
    const counterOf = request.counter_of_analysis_id;
    if (counterOf !== undefined) {
      if (!sessionId) throw invalid("A counterexample scan names the session of the analysis it negates.");
      await this.store.withActor(actor, "read", async (tx) => {
        const facts = await tx.sessionFacts(sessionId);
        if (!facts || facts.owner_user_id !== actor.actorUserId || facts.workspace_id !== actor.workspaceId) throw analysisNotReadable();
        const row = await tx.getAnalysis(counterOf);
        if (!row || row.session_id !== sessionId || row.workspace_id !== actor.workspaceId || isPreviewAnalysis(row)) throw analysisNotReadable();
        const [candidate] = await this.counterexampleCandidates(tx, [row]);
        const refusal = candidate
          ? counterexampleRefusal({ candidate, pins: facts.pinned_refs, predicate: request.predicate, bindingRef })
          : { message: `AI_NATIVE_REASON_NO_EPISODE_ANALYSIS · ${counterOf} has no attempt yet · nothing was scanned.` };
        if (refusal) throw new AiNativeError("AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED", refusal.message, 409);
      });
    }
    // end S11-F2
    let usage: AllowanceUsage | null = null;
    if (sessionId) {
      usage = await this.store.withActor(actor, "read", async (tx) => {
        await this.ownedSession(tx, actor, sessionId);
        return this.governor.allowanceUsage(tx, sessionId);
      });
    }
    const estimate = estimateOf(spec, this.barsOf(spec, binding));
    if (sessionId && usage && !origin.allowanceGrantRef && !this.governor.withinAllowance(usage, estimate)) {
      await this.refuseOverAllowance(actor, sessionId, origin, spec, estimate, usage);
    }
    const queuedAt = this.clock.now();
    const scan = await this.market.scan(binding, cursorFrom, request.scan.max_bars, { reader: actor }); // A3 U-R5: a DATASET scan reads as this actor
    const startedAt = this.clock.now();
    const cpuBefore = process.cpuUsage();
    let result: ReturnType<typeof scanEpisodes>;
    try {
      result = scanEpisodes({
      bars: scan.bars, intervalMs: binding.interval_ms, rangeStartUtcMs: binding.range.start_inclusive_utc_ms, predicate: request.predicate,
      window, overlapPolicy: request.overlap_policy, horizonBars: request.horizon_bars ?? null, labelsAllowed,
      cutoffUtcMs: binding.cutoff_utc_ms, eventsMax: AI_NATIVE_ANALYSIS_LIMITS.eventsMax,
      });
    } catch (error) {
      if (error instanceof InvalidBarsError) {
        throw new AiNativeError("ANALYSIS_INPUT_BARS_INVALID", `The source published an inconsistent bar at ${error.tOpenUtcMs}; nothing was scanned.`, 422);
      }
      throw error;
    }
    const cpu = process.cpuUsage(cpuBefore);
    const endedAt = this.clock.now();
    const set = this.episodeSetOf(binding, scan, result, request, labelsAllowed, endedAt);
    if (!sessionId) return set;

    const analysisId = newAiNativeId("an");
    const attemptId = newAiNativeId("ana");
    const rows = set.events.map((event) => ({
      t_utc_ms: event.t_utc_ms, index: event.index, feature_value: event.feature_value,
      forward_return: event.forward?.return ?? null, label_available: event.forward?.label_available ?? false,
    }));
    let inline = rows;
    while (inline.length > 0 && Buffer.byteLength(canonicalJson(inline), "utf8") > AI_NATIVE_ANALYSIS_LIMITS.inlineBytesMax) inline = inline.slice(0, Math.floor(inline.length * 0.9));
    const cut = inline.length < rows.length;
    const usageMeasured = { elapsed_ms: Math.max(0, endedAt - startedAt), cpu_ms: Math.round((cpu.user + cpu.system) / 1_000), rss_peak_bytes: process.memoryUsage().rss, io_read_bytes: null, io_write_bytes: null };
    const row: AnalysisRow = {
      analysis_id: analysisId, workspace_id: actor.workspaceId, session_id: sessionId, task_id: origin.taskId, actor_user_id: actor.actorUserId,
      origin: origin.origin, kind: "EPISODES", definition_version: spec.definition_version, spec, spec_digest: sha256Digest(spec),
      code_digest: renderCode(spec).digest, binding_ref: bindingRef, source_kind: this.sourceKindOf(binding), labels_allowed: labelsAllowed,
      estimate, allowance_grant_ref: origin.allowanceGrantRef ?? null, idempotency_key: request.idempotency_key ?? null, created_at_utc_ms: queuedAt,
      ...(pinned ? { budget_ref: pinned.ref, budget_basis: pinned.basis } : {}), // A3-E (migration 196)
    };
    const base = { attempt_id: attemptId, analysis_id: analysisId, ordinal: 1, runner: "IN_PROCESS_TS" as const, fencing_token: 1, detail: null, reason_code: null };
    const persisted = { ...set, analysis_id: analysisId };
    await this.store.withActor(actor, "write", async (tx) => {
      if (request.idempotency_key) {
        const prior = await tx.findAnalysisByKey(actor.workspaceId, actor.actorUserId, request.idempotency_key);
        if (prior) throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was already used; read the earlier analysis.", 409);
      }
      await tx.insertAnalysis(row);
      await tx.insertAttemptState({ ...base, seq: 1, status: "QUEUED", at_utc_ms: queuedAt });
      await tx.insertAttemptState({ ...base, seq: 2, status: "RUNNING", at_utc_ms: startedAt });
      await tx.insertAttemptState({
        ...base, seq: 3, status: "SUCCEEDED", at_utc_ms: endedAt,
        detail: {
          stdout_tail: "", stderr_tail: "", usage: usageMeasured, reproducibility: null,
          coverage: { state: set.coverage, bars_scanned: set.scanned_range.bars_scanned, next_cursor: set.next_cursor },
          episode_set: persisted, failure: null, bars_digest: scan.digest,
        },
      });
      await tx.insertArtifact({
        artifact_id: newAiNativeId("art"), workspace_id: actor.workspaceId, analysis_id: analysisId, attempt_id: attemptId, artifact_key: "events",
        kind: "TABLE", schema_version: "ai_native.artifact.table.v1", title: "Matched events",
        state: "READY", columns: ["t_utc_ms", "index", "feature_value", "forward_return", "label_available"], rows_count: rows.length,
        digest: sha256Digest(inline), size_bytes: Buffer.byteLength(canonicalJson(inline), "utf8"), storage_ref: null, inline_rows: inline,
        coverage: cut || set.coverage === "PARTIAL" ? "PARTIAL" : "COMPLETE", truncated: cut, not_persisted_reason: null, created_at_utc_ms: endedAt,
        rows_dropped: cut ? rows.length - inline.length : null, // S11-B3 (F14-01): the matched events past the inline cap
      });
      await tx.insertAudit({ audit_id: newAiNativeId("aud"), workspace_id: actor.workspaceId, actor_user_id: actor.actorUserId,
        operation_id: MARKET_EPISODES_OPERATION_ID, effect_class: "ANALYZE_BOUNDED", target_ref: analysisId, outcome: "APPLIED", reason_code: null, created_at: endedAt });
    });
    await this.ingest?.announce(attemptId); // S10-B1 (BR-40): the in-process attempt ended SUCCEEDED
    return persisted;
  }

  // ------------------------------------------------------------------- reads

  async get(actor: AnalysisActor, analysisId: string): Promise<AiNativeAnalysis> {
    return this.store.withActor(actor, "read", async (tx) => this.view(tx, await this.readable(tx, actor, analysisId)));
  }

  /** Wait (bounded) until the latest attempt is terminal or the time is up; the tool path uses it. */
  async awaitSettled(actor: AnalysisActor, analysisId: string, timeoutMs: number, signal?: AbortSignal): Promise<AiNativeAnalysis> {
    const deadline = this.clock.now() + timeoutMs;
    for (;;) {
      const analysis = await this.get(actor, analysisId);
      if (TERMINAL_ANALYSIS_STATUSES.has(analysis.status) || this.clock.now() >= deadline || signal?.aborted) return analysis;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  async list(actor: AnalysisActor, sessionId: string, cursor: string | undefined): Promise<AiNativeAnalysisListPage> {
    let before: { createdAtUtcMs: number; analysisId: string } | null = null;
    if (cursor) {
      const decoded = decodeCursor(cursor);
      if (typeof decoded.c !== "number" || typeof decoded.a !== "string" || decoded.s !== sessionId) throw invalid("The cursor is not valid for this list.");
      before = { createdAtUtcMs: decoded.c, analysisId: decoded.a };
    }
    return this.store.withActor(actor, "read", async (tx) => {
      await this.ownedSession(tx, actor, sessionId);
      // S4-B2 (DX-119): internal ALPHA_PREVIEW rows share the table but never this list; skip them and keep paging honest.
      const rows: AnalysisRow[] = [];
      let boundary = before;
      for (let round = 0; round < 20 && rows.length <= ANALYSIS_LIST_PAGE; round += 1) {
        const batch = await tx.listAnalyses(sessionId, boundary, ANALYSIS_LIST_PAGE + 1);
        rows.push(...batch.filter((row) => !isPreviewAnalysis(row)));
        const last = batch.at(-1);
        if (batch.length <= ANALYSIS_LIST_PAGE || !last) break;
        boundary = { createdAtUtcMs: last.created_at_utc_ms, analysisId: last.analysis_id };
      }
      const page = rows.slice(0, ANALYSIS_LIST_PAGE);
      const latest = latestStates(await tx.attemptStates(page.map((row) => row.analysis_id)));
      const items = page.map((row) => {
        const states = [...latest.values()].filter((state) => state.analysis_id === row.analysis_id).sort((a, b) => b.ordinal - a.ordinal);
        const current = states[0]!;
        return {
          analysis_id: row.analysis_id, kind: row.kind, question: row.spec.question, status: current.status, attempts: states.length,
          binding_ref: row.binding_ref, created_at_utc_ms: row.created_at_utc_ms, updated_at_utc_ms: Math.max(...states.map((state) => state.at_utc_ms)),
        };
      });
      const last = page.at(-1);
      const continuation = rows.length > ANALYSIS_LIST_PAGE && last ? encodeCursor({ s: sessionId, c: last.created_at_utc_ms, a: last.analysis_id }) : null;
      return {
        schema_version: "ai_native.analysis_list.v1" as const,
        session_id: sessionId,
        items,
        as_of_utc_ms: this.clock.now(),
        complete: continuation === null,
        continuation,
        etag: `W/"ailist_${sha256Digest(items.map((item) => [item.analysis_id, item.status, item.attempts, item.updated_at_utc_ms])).slice(7, 47)}"`,
      };
    });
  }

  /** Persisted rows beyond the inline rows of one READY staged artifact (spec 02 `Next page`). */
  async rows(actor: AnalysisActor, analysisId: string, cursor: string): Promise<AiNativeArtifactRowsPage> {
    const decoded = decodeCursor(cursor);
    if (typeof decoded.r !== "string" || typeof decoded.o !== "number" || !Number.isSafeInteger(decoded.o) || decoded.o < 0) {
      throw invalid("The cursor is not valid for these rows.");
    }
    const artifactId = decoded.r;
    const offset = decoded.o;
    const artifact = await this.store.withActor(actor, "read", async (tx) => {
      await this.readable(tx, actor, analysisId);
      const row = await tx.getArtifact(artifactId);
      if (!row || row.analysis_id !== analysisId || row.state !== "READY" || row.storage_ref === null) throw analysisNotReadable();
      return row;
    });
    const root = this.config.AI_NATIVE_ARTIFACT_ROOT ? resolveFromRepository(this.config.AI_NATIVE_ARTIFACT_ROOT) : null;
    if (!root) throw new AnalysisResourceUnavailable("Persisted rows are not readable in this deployment.", 60_000);
    let lines: string[];
    try {
      lines = readFileSync(join(root, artifact.storage_ref!), "utf8").split("\n").filter((line) => line.length > 0);
    } catch {
      throw new AnalysisResourceUnavailable("Persisted rows are not readable right now.", 5_000);
    }
    const rows: Record<string, string | number | boolean | null>[] = [];
    let bytes = 0;
    for (let index = offset; index < lines.length && rows.length < AI_NATIVE_ANALYSIS_LIMITS.inlineRowsMax; index += 1) {
      bytes += Buffer.byteLength(lines[index]!, "utf8");
      if (bytes > AI_NATIVE_ANALYSIS_LIMITS.inlineBytesMax && rows.length > 0) break;
      rows.push(JSON.parse(lines[index]!) as Record<string, string | number | boolean | null>);
    }
    const nextOffset = offset + rows.length;
    const next = nextOffset < lines.length ? encodeCursor({ r: artifactId, o: nextOffset }) : null;
    return {
      schema_version: "ai_native.artifact_rows.v1",
      analysis_id: analysisId,
      artifact_id: artifactId,
      offset,
      rows,
      rows_count: lines.length,
      next_cursor: next,
      coverage: next === null && !artifact.truncated ? "COMPLETE" : "PARTIAL",
      etag: `W/"airows_${sha256Digest([artifactId, offset, artifact.digest]).slice(7, 47)}"`,
    };
  }

  /** DX-96 compute axis for the snapshot; null when the analysis flag is off. */
  async axis(actorUserId: string, workspaceId: string, sessionId: string): Promise<AiNativeComputeAxis | null> {
    if (!this.enabled()) return null;
    try {
      return await this.store.withActor({ actorUserId, workspaceId }, "read", (tx) => this.governor.computeAxis(tx, sessionId));
    } catch {
      // The snapshot never fails because the analysis store is unavailable; the axis is simply absent.
      return null;
    }
  }

  // A3 §9.3 (Resume summary)
  /** The analyses facts a Resume row draws for a list page: two reads, the list's rules (previews left out, the newest attempt's status). */
  async summaries(actorUserId: string, workspaceId: string, sessionIds: readonly string[]): Promise<ReadonlyMap<string, AiNativeAnalysesSummary> | null> {
    if (!this.enabled()) return null;
    const facts = await this.store.withActor({ actorUserId, workspaceId }, "read", async (tx) => {
      const tallies = await tx.analysisTalliesOfSessions(sessionIds, AI_NATIVE_PREVIEW_ANALYSIS_KIND);
      return { tallies, states: await tx.attemptStates(tallies.map((row) => row.newest_analysis_id)) };
    });
    const latest = [...latestStates(facts.states).values()];
    const out = new Map<string, AiNativeAnalysesSummary>(sessionIds.map((id) => [id, { count: 0, newest_status: null }]));
    for (const tally of facts.tallies) {
      const current = latest.filter((state) => state.analysis_id === tally.newest_analysis_id).sort((a, b) => b.ordinal - a.ordinal)[0] ?? null;
      out.set(tally.session_id, { count: tally.count, newest_status: current?.status ?? null });
    }
    return out;
  }
  // end A3 §9.3

  // S11-F2 (A 3.4)
  /** The `analysis.find_counterexamples` affordance of the session (newest negatable analysis vs the snapshot's market pin); null when off. */
  async counterexamples(actorUserId: string, workspaceId: string, sessionId: string, contextRevision: number,
    pins: readonly AiNativeContextRef[]): Promise<AiNativeActionAffordance | null> {
    if (!this.enabled()) return null;
    try {
      const candidate = await this.store.withActor({ actorUserId, workspaceId }, "read", async (tx) => {
        const rows = (await tx.listAnalyses(sessionId, null, ANALYSIS_LIST_PAGE)).filter((row) => !isPreviewAnalysis(row));
        return counterexampleCandidate(await this.counterexampleCandidates(tx, rows));
      });
      return counterexampleAffordance(counterexampleGate(candidate, pins), contextRevision);
    } catch {
      // The snapshot never fails because the analysis store is unavailable; the row is simply absent.
      return null;
    }
  }

  /** Newest-first rows with the status of their newest attempt (a row with no attempt is left out). */
  private async counterexampleCandidates(tx: AiNativeAnalysisTx, rows: readonly AnalysisRow[]): Promise<CounterexampleCandidate[]> {
    if (rows.length === 0) return [];
    const latest = [...latestStates(await tx.attemptStates(rows.map((row) => row.analysis_id))).values()];
    return rows.flatMap((row) => {
      const current = latest.filter((state) => state.analysis_id === row.analysis_id).sort((a, b) => b.ordinal - a.ordinal)[0];
      return current ? [{ analysis_id: row.analysis_id, binding_ref: row.binding_ref, status: current.status, spec: row.spec }] : [];
    });
  }
  // end S11-F2

  // ------------------------------------------------------------ S10-B1 cancel

  /**
   * S10-B1 (BR-43, DX-294): cancel attempt `ordinal` of an analysis of the
   * actor's session. QUEUED → the runner is asked first (a job it already
   * started), else the control side writes CANCELLED and releases the slot
   * (once); RUNNING → SIGTERM through the runner, the attempt ends through
   * the worker's CANCELLED path (or CANCELLED by control when no result is
   * written); a CANCELLED attempt answers ALREADY_CANCELLED; any other
   * terminal state is 409 ANALYSIS_ATTEMPT_TERMINAL; RUNNING with no live
   * process here is 409 ANALYSIS_CANCEL_NOT_AVAILABLE (it ends at its wall
   * limit). Unknown and foreign attempts share the neutral 404.
   * S11-B3 (F14-04): RUNNING with no live process here, on a transport whose
   * runners honour stored requests (`durableCancel`), stores one durable
   * cancel request keyed by the attempt (any replica's dispatcher stops the
   * process it holds) and answers CANCEL_REQUESTED; a second request writes
   * nothing and answers `replayed: true`. 409 only when no runner can see it.
   */
  async cancel(actor: AnalysisActor, analysisId: string, ordinal: number, reason: string = ANALYSIS_CANCEL_REASONS.USER): Promise<AiNativeAnalysisCancelResult> {
    const target = await this.store.withActor(actor, "read", async (tx) => {
      const analysis = await this.readable(tx, actor, analysisId);
      const rows = (await tx.attemptStates([analysisId])).filter((row) => row.ordinal === ordinal).sort((a, b) => a.seq - b.seq);
      const latest = rows.at(-1);
      if (!latest) throw analysisNotReadable();
      return { analysis, latest };
    });
    const { outcome, replayed } = await this.cancelAttempt(actor, target.analysis, target.latest, reason);
    return {
      schema_version: "ai_native.analysis_cancel.v1",
      analysis_id: analysisId,
      attempt_id: target.latest.attempt_id,
      attempt_ordinal: ordinal,
      outcome,
      replayed, // S11-B3: also true for a repeated durable request
      analysis: await this.get(actor, analysisId),
    };
  }

  /**
   * S10-B1 (DX-294): the task STOP hook — cancel every live analysis the task started; never throws, returns what it did.
   * S11-B3 (F14-06): pages the session's analyses until the last page (one short read unit per page, the page's live attempts
   * cancelled before the next page is read), bounded by TASK_STOP_SCAN_PAGES_MAX; the S10 scan stopped after 4 pages.
   */
  async onTaskStopped(input: { actorUserId: string; workspaceId: string; sessionId: string; taskId: string }): Promise<Array<{ attempt_id: string; outcome: string }>> {
    if (!this.enabled()) return [];
    const actor = { actorUserId: input.actorUserId, workspaceId: input.workspaceId };
    const done: Array<{ attempt_id: string; outcome: string }> = [];
    try {
      type Boundary = { createdAtUtcMs: number; analysisId: string };
      let boundary: Boundary | null = null;
      for (let page = 0; page < TASK_STOP_SCAN_PAGES_MAX; page += 1) {
        const scanned: { live: Array<{ analysis: AnalysisRow; latest: AttemptStateRow }>; next: Boundary | null } = await this.store.withActor(actor, "read", async (tx) => {
          if (page === 0) await this.ownedSession(tx, actor, input.sessionId);
          const batch = await tx.listAnalyses(input.sessionId, boundary, ANALYSIS_LIST_PAGE + 1);
          const own = batch.slice(0, ANALYSIS_LIST_PAGE).filter((row) => row.task_id === input.taskId && !isPreviewAnalysis(row));
          const latest = own.length > 0 ? latestStates(await tx.attemptStates(own.map((row) => row.analysis_id))) : new Map<string, AttemptStateRow>();
          const last = batch.at(ANALYSIS_LIST_PAGE - 1);
          return {
            live: [...latest.values()].filter((row) => !TERMINAL_ANALYSIS_STATUSES.has(row.status))
              .map((row) => ({ analysis: own.find((item) => item.analysis_id === row.analysis_id)!, latest: row })),
            next: batch.length > ANALYSIS_LIST_PAGE && last ? { createdAtUtcMs: last.created_at_utc_ms, analysisId: last.analysis_id } : null,
          };
        });
        for (const item of scanned.live) {
          try {
            done.push({ attempt_id: item.latest.attempt_id, outcome: (await this.cancelAttempt(actor, item.analysis, item.latest, ANALYSIS_CANCEL_REASONS.TASK_STOP)).outcome });
          } catch (error) {
            done.push({ attempt_id: item.latest.attempt_id, outcome: error instanceof AiNativeError ? error.code : "UNEXPECTED" });
          }
        }
        if (!scanned.next) return done;
        boundary = scanned.next;
      }
      this.logger.warn(`task stop scanned ${TASK_STOP_SCAN_PAGES_MAX} pages of the session's analyses and stopped; later pages were not cancelled`);
    } catch (error) {
      this.logger.warn(`task stop did not cancel analyses: ${error instanceof AiNativeError ? error.code : "UNEXPECTED"}`);
    }
    return done;
  }

  private async cancelAttempt(actor: AnalysisActor, analysis: AnalysisRow, latest: AttemptStateRow, reason: string)
    : Promise<{ outcome: AiNativeAnalysisCancelResult["outcome"]; replayed: boolean }> {
    const audit = (outcome: "APPLIED" | "NOT_APPLIED" | "REPLAYED", code: string | null) => this.store.withActor(actor, "write", (tx) => tx.insertAudit({
      audit_id: newAiNativeId("aud"), workspace_id: actor.workspaceId, actor_user_id: actor.actorUserId, operation_id: ANALYSIS_CANCEL_OPERATION_ID,
      effect_class: "ANALYZE_BOUNDED", target_ref: latest.attempt_id, outcome, reason_code: code, created_at: this.clock.now() })).catch(() => undefined);
    if (latest.status === "CANCELLED") {
      await audit("REPLAYED", null);
      return { outcome: "ALREADY_CANCELLED", replayed: true };
    }
    if (TERMINAL_ANALYSIS_STATUSES.has(latest.status)) {
      await audit("NOT_APPLIED", "ANALYSIS_ATTEMPT_TERMINAL");
      throw new AiNativeError("ANALYSIS_ATTEMPT_TERMINAL", `This attempt already ended ${latest.status}; nothing was cancelled.`, 409);
    }
    if (this.transport.cancel?.(latest.attempt_id, reason)) {
      await audit("APPLIED", reason);
      return { outcome: "CANCEL_REQUESTED", replayed: false };
    }
    if (latest.status === "QUEUED" && this.ingest) {
      const written = await this.ingest.failByControl(latest.attempt_id, "CANCELLED", reason, "The attempt was cancelled before a worker started it.", "TERMINAL_RESULT");
      if (written) {
        await audit("APPLIED", reason);
        return { outcome: "CANCELLED", replayed: false };
      }
      // It moved meanwhile: answer from its state now.
      const now = await this.store.withActor(actor, "read", async (tx) => (await tx.attemptStatesOf(latest.attempt_id)).at(-1) ?? null);
      if (now && now.seq !== latest.seq) return this.cancelAttempt(actor, analysis, now, reason);
    }
    // S11-B3 (F14-04): a RUNNING attempt another replica (or a deployed worker) holds: one durable request every runner honours.
    if (latest.status === "RUNNING" && this.transport.durableCancel) {
      const stored = await this.store.withActor(actor, "write", (tx) => tx.insertCancelRequest({
        attempt_id: latest.attempt_id, analysis_id: analysis.analysis_id, workspace_id: analysis.workspace_id, actor_user_id: actor.actorUserId,
        reason_code: reason, requested_at_utc_ms: this.clock.now(),
      }));
      await audit(stored ? "APPLIED" : "REPLAYED", reason);
      this.wakeup.wake(); // this replica's dispatcher looks at once; the others at their cadence
      return { outcome: "CANCEL_REQUESTED", replayed: !stored };
    }
    await audit("NOT_APPLIED", "ANALYSIS_CANCEL_NOT_AVAILABLE");
    throw new AiNativeError("ANALYSIS_CANCEL_NOT_AVAILABLE", "No running worker of this attempt is reachable from here; it ends at its wall limit and its slot is released then.", 409);
  }

  // --------------------------------------------------------------- approvals

  /**
   * The answer hook (DX-97): `approve` creates exactly the stored request as
   * an APPROVAL-origin analysis outside the allowance (idempotent on the
   * interaction id); `deny` creates nothing and records the refusal.
   */
  async onApprovalAnswered(interactionId: string): Promise<void> {
    const interaction = await this.sessions.withSystem((tx) => tx.getInteraction(interactionId));
    if (!interaction || interaction.kind !== "APPROVAL" || interaction.status !== "ANSWERED") return;
    const pending = (interaction.card as { pending?: { spec?: unknown; session_id?: string; workspace_id?: string; actor_user_id?: string; task_id?: string | null; task_kind?: TaskKind | null } }).pending;
    if (!pending?.spec || !pending.session_id || !pending.workspace_id || !pending.actor_user_id) return;
    const answers = ((interaction.answer?.answers ?? []) as { question_id: string; option_ids: string[] }[]);
    const approved = answers.some((answer) => answer.question_id === APPROVAL_QUESTION_ID && answer.option_ids.includes("approve"));
    const actor = { actorUserId: pending.actor_user_id, workspaceId: pending.workspace_id };
    if (!approved) {
      await this.store.withActor(actor, "write", (tx) => tx.insertAudit({ audit_id: newAiNativeId("aud"), workspace_id: actor.workspaceId,
        actor_user_id: actor.actorUserId, operation_id: ANALYSIS_APPROVAL_OPERATION_ID, effect_class: "ANALYZE_BOUNDED", target_ref: interactionId,
        outcome: "NOT_APPLIED", reason_code: "ANALYSIS_APPROVAL_DENIED", created_at: this.clock.now() })).catch(() => undefined);
      return;
    }
    try {
      await this.create(actor, { session_id: pending.session_id, spec: pending.spec as AiNativeAnalysisSpec, idempotency_key: `approval-${interactionId}` }, {
        origin: "APPROVAL", taskId: pending.task_id ?? null, taskKind: pending.task_kind ?? null, allowanceGrantRef: interactionId,
      });
    } catch (error) {
      // The approval stays recorded; a binding that vanished or a runner that is gone leaves nothing queued.
      this.logger.warn(`approved analysis not created: ${error instanceof AiNativeError ? error.code : "UNEXPECTED"}`);
    }
  }

  // ----------------------------------------------------------------- helpers

  private async refuseOverAllowance(actor: AnalysisActor, sessionId: string, origin: AnalysisOrigin, spec: AiNativeAnalysisSpec,
    estimate: AiNativeAnalysisEstimate, usage: AllowanceUsage): Promise<never> {
    const approval: AiNativeInteractionApproval = {
      subject: "ANALYSIS_ALLOWANCE",
      analysis_kind: spec.kind,
      request_summary: `${spec.kind} · ${spec.question}`.slice(0, 300),
      estimate,
      allowance: { analyses_used: usage.analysesUsed, analyses_limit: usage.analysesLimit, cpu_ms_used: usage.cpuMsUsed, cpu_ms_limit: usage.cpuMsLimit },
    };
    const interactionId = await this.openApproval(actor, sessionId, origin, spec, approval);
    throw new AnalysisAllowanceExhausted(interactionId, estimate, interactionId ? "interactions.reply" : "conversation.send");
  }

  /**
   * Open one `approval` interaction (server-authored, never from the bridge).
   * The agent path attaches it to the live attempt (the turn ends WAITING_INPUT);
   * the user path attaches it to the latest task when that task is not busy
   * or stopped, moving it to WAITING_INPUT. Returns null when none can be opened.
   */
  private async openApproval(actor: AnalysisActor, sessionId: string, origin: AnalysisOrigin, spec: AiNativeAnalysisSpec,
    approval: AiNativeInteractionApproval): Promise<string | null> {
    const card = {
      title: "Approve one more analysis?",
      questions: [{
        id: APPROVAL_QUESTION_ID,
        type: "single_choice",
        prompt: "This session's analysis allowance is spent. Approving runs exactly the analysis described here; nothing else.",
        options: [
          { id: "approve", label: "Approve this analysis", description: approval.request_summary.slice(0, 300) },
          { id: "deny", label: "Deny" },
        ],
        allow_free_text: false,
        required: true,
      }],
      approval,
      pending: { spec, session_id: sessionId, workspace_id: actor.workspaceId, actor_user_id: actor.actorUserId, task_id: origin.taskId, task_kind: origin.taskKind },
    };
    if (JSON.stringify(card).length > APPROVAL_CARD_MAX_CHARS) return null;
    const outcome = await this.sessions.withActor({ actorUserId: actor.actorUserId, workspaceId: actor.workspaceId }, "write", async (tx) => {
      const session = await tx.lockSession(sessionId);
      if (!session || session.owner_user_id !== actor.actorUserId || session.workspace_id !== actor.workspaceId) return null;
      const task = origin.taskId ? await tx.getTask(origin.taskId) : await tx.latestTask(sessionId);
      if (!task || task.session_id !== sessionId) return null;
      const agentTurn = origin.turnId ? await tx.getTurn(origin.turnId) : await tx.agentTurnOfTask(task.task_id);
      const attempt = origin.attemptId ? await tx.getAttempt(origin.attemptId) : await tx.latestAttemptOfTask(task.task_id);
      if (!agentTurn || !attempt) return null;
      const live = origin.origin === "AGENT" && origin.attemptId !== undefined && origin.attemptId !== null;
      if (!live && !["IDLE", "COMPLETED", "WAITING_INPUT"].includes(task.state)) return null;
      const now = this.clock.now();
      for (const row of await tx.awaitingInteractions(sessionId)) {
        if (row.kind === "APPROVAL") await tx.updateInteraction(row.interaction_id, { status: "SUPERSEDED" });
      }
      const interaction: InteractionRow = {
        interaction_id: newAiNativeId("int"), session_id: sessionId, task_id: task.task_id, turn_id: agentTurn.turn_id, attempt_id: attempt.attempt_id,
        bridge_interaction_ref: "server_analysis_approval", revision: 1, context_revision: task.binding.context_revision, kind: "APPROVAL",
        status: "AWAITING_USER", card, answer: null, answered_by: null, answered_at: null, created_at: now,
      };
      await tx.insertInteraction(interaction);
      const drafts: EventDraft[] = [{ task_id: task.task_id, turn_id: agentTurn.turn_id, attempt_id: attempt.attempt_id, type: "interaction.requested",
        payload: { interaction: toPublicInteraction(interaction) } }];
      if (!live && task.state !== "WAITING_INPUT") {
        await tx.updateTask(task.task_id, { state: "WAITING_INPUT", state_reason: "AWAITING_ANALYSIS_APPROVAL", updated_at: now });
        drafts.push({ task_id: task.task_id, turn_id: null, attempt_id: null, type: "task.state_changed",
          payload: { task_id: task.task_id, from: task.state, to: "WAITING_INPUT", reason_code: "AWAITING_ANALYSIS_APPROVAL" } });
      }
      const appended = await tx.appendEvents(sessionId, drafts, now);
      return { interactionId: interaction.interaction_id, events: appended };
    });
    if (!outcome) return null;
    this.fanout?.publish(sessionId, outcome.events.map(toPublicEvent));
    return outcome.interactionId;
  }

  private async ownedSession(tx: AiNativeAnalysisTx, actor: AnalysisActor, sessionId: string): Promise<void> {
    const facts = await tx.sessionFacts(sessionId);
    if (!facts || facts.owner_user_id !== actor.actorUserId || facts.workspace_id !== actor.workspaceId) throw analysisNotReadable();
  }

  /** The analysis when its session is the actor's in this workspace; one neutral 404 otherwise. */
  private async readable(tx: AiNativeAnalysisTx, actor: AnalysisActor, analysisId: string): Promise<AnalysisRow> {
    const analysis = await tx.getAnalysis(analysisId);
    // S4-B2 (DX-119): a preview's internal analysis row is read only through the preview API, never here (get, rerun, rows, receipts).
    if (!analysis || analysis.workspace_id !== actor.workspaceId || isPreviewAnalysis(analysis)) throw analysisNotReadable();
    await this.ownedSession(tx, actor, analysis.session_id);
    return analysis;
  }

  /** V11 §11.4 minimum binding and the DX-91 grammar; returns the binding a candle kind reads. */
  private async checkSpec(tx: AiNativeAnalysisTx, workspaceId: string, spec: AiNativeAnalysisSpec): Promise<AiNativeMarketBinding | null> {
    let binding: AiNativeMarketBinding | null = null;
    if (spec.inputs.binding_ref !== null) {
      const row = await tx.getBinding(spec.inputs.binding_ref);
      if (!row || row.workspace_id !== workspaceId) {
        throw new AiNativeError("MARKET_BINDING_NOT_RESOLVABLE", "The market context is not resolvable here; resolve one first.", 422);
      }
      binding = row.body;
      parseBarsCursor(spec.inputs.cursor_from, binding);
    }
    if (spec.kind === "EPISODES" || spec.kind === "EVENT_STUDY") {
      if (predicateWindow(spec.parameters.predicate) === "INVALID_WINDOW") throw invalid("The predicate window must be an integer from 2 to 512.");
    }
    if (spec.kind === "FORMULA") {
      const declared = [...Object.keys(spec.inputs.series), ...Object.keys(spec.inputs.scalars)];
      const reserved = new Set<string>([...AI_NATIVE_FORMULA_FUNCTIONS, ...(binding ? FORMULA_BAR_COLUMNS : [])]);
      const clash = declared.find((name) => reserved.has(name));
      if (clash || new Set(declared).size !== declared.length) {
        throw new AiNativeError("ANALYSIS_FORMULA_INVALID", `The input name ${clash ?? "given twice"} collides with a function, a bar column or another input.`, 422);
      }
      const checked = checkFormula(spec.parameters.expression, [...declared, ...(binding ? FORMULA_BAR_COLUMNS : [])]);
      if (!checked.ok) throw new AiNativeError("ANALYSIS_FORMULA_INVALID", `${checked.reason}: ${checked.detail}`.slice(0, 500), 422);
    }
    return binding;
  }

  private barsOf(spec: AiNativeAnalysisSpec, binding: AiNativeMarketBinding | null): number | null {
    if (!binding) return null;
    const from = parseBarsCursor(spec.inputs.cursor_from, binding);
    const slots = Math.ceil((binding.range.end_exclusive_utc_ms - from) / binding.interval_ms);
    return Math.min(slots, spec.inputs.max_bars ?? AI_NATIVE_ANALYSIS_LIMITS.scanBarsMax, AI_NATIVE_ANALYSIS_LIMITS.scanBarsMax);
  }

  private sourceKindOf(binding: AiNativeMarketBinding | null): "REAL" | "FIXTURE" {
    if (binding) return binding.source_kind === "FIXTURE" ? "FIXTURE" : "REAL";
    return this.config.FEATURE_AI_NATIVE_FIXTURE_EVIDENCE === "true" ? "FIXTURE" : "REAL";
  }

  private async queueAttempt(tx: AiNativeAnalysisTx, analysis: AnalysisRow, attemptId: string, ordinal: number, fencing: number, now: number): Promise<void> {
    await tx.insertAttemptState({ attempt_id: attemptId, seq: 1, analysis_id: analysis.analysis_id, ordinal, runner: "WORKER", fencing_token: fencing,
      status: "QUEUED", reason_code: null, detail: null, at_utc_ms: now });
    await tx.insertOutbox({ outbox_id: newAiNativeId("obx"), workspace_id: analysis.workspace_id, analysis_id: analysis.analysis_id, attempt_id: attemptId,
      subject: "ai_native.analysis.v1", payload: { analysis_id: analysis.analysis_id, attempt_id: attemptId, fencing_token: fencing },
      created_at_utc_ms: now, claimed_at_utc_ms: null, claim_owner: null, acked_at_utc_ms: null });
  }

  private episodeSetOf(binding: AiNativeMarketBinding, scan: MarketScan, result: ReturnType<typeof scanEpisodes>, request: AiNativeEpisodeRequest,
    labelsAllowed: boolean, now: number): AiNativeEpisodeSet {
    const stopBar = result.stoppedEarly ? scan.bars[result.barsScanned] : undefined;
    const nextCursor = stopBar ? `t:${stopBar.t_open_utc_ms}` : scan.nextCursor;
    const end = stopBar ? stopBar.t_open_utc_ms : scan.nextCursor ? Number(scan.nextCursor.slice(2)) : binding.range.end_exclusive_utc_ms;
    const gaps = scan.gaps.filter((gap) => gap.start_inclusive_utc_ms < end);
    return {
      schema_version: "ai_native.episode_set.v1",
      binding_ref: binding.binding_ref,
      definition_version: "episodes.v1",
      predicate: request.predicate,
      overlap_policy: request.overlap_policy,
      horizon_bars: request.horizon_bars ?? null,
      labels_allowed: labelsAllowed,
      counts: result.counts,
      scanned_range: { start_inclusive_utc_ms: scan.scanStartUtcMs, end_exclusive_utc_ms: end, bars_scanned: result.barsScanned },
      excluded_gaps: gaps.map((gap) => ({ ...gap, end_exclusive_utc_ms: Math.min(gap.end_exclusive_utc_ms, end),
        missing_bars: Math.round((Math.min(gap.end_exclusive_utc_ms, end) - gap.start_inclusive_utc_ms) / binding.interval_ms) })).filter((gap) => gap.missing_bars > 0),
      events: result.events,
      coverage: nextCursor === null && gaps.length === 0 ? "COMPLETE" : "PARTIAL",
      next_cursor: nextCursor,
      analysis_id: null,
      as_of_utc_ms: now,
    };
  }

  /** The public view: every attempt (old ones kept), every manifest, queue positions, usage vs estimate. */
  private async view(tx: AiNativeAnalysisTx, analysis: AnalysisRow): Promise<AiNativeAnalysis> {
    const states = await tx.attemptStates([analysis.analysis_id]);
    const byAttempt = new Map<string, AttemptStateRow[]>();
    for (const state of states) byAttempt.set(state.attempt_id, [...(byAttempt.get(state.attempt_id) ?? []), state]);
    const attempts: AiNativeAnalysisAttempt[] = [];
    for (const [attemptId, rows] of [...byAttempt.entries()].sort((a, b) => a[1][0]!.ordinal - b[1][0]!.ordinal)) {
      rows.sort((a, b) => a.seq - b.seq);
      const first = rows[0]!;
      const current = rows.at(-1)!;
      const terminal = TERMINAL_ANALYSIS_STATUSES.has(current.status) ? current : null;
      const detail = (terminal?.detail ?? {}) as Record<string, unknown>;
      const running = rows.find((row) => row.status === "RUNNING");
      const reservation = await tx.reservationOf(attemptId);
      attempts.push({
        attempt_id: attemptId,
        ordinal: first.ordinal,
        runner: first.runner,
        status: current.status,
        terminal_reason: terminal?.reason_code ?? null,
        queue_position: current.status === "QUEUED" ? await this.governor.queuePosition(tx, attemptId) : null,
        reservation_ref: reservation?.reservation_id ?? null,
        transitions: rows.map((row) => ({ status: row.status, at_utc_ms: row.at_utc_ms, reason_code: row.reason_code })),
        stdout_tail: terminal ? String(detail.stdout_tail ?? "") : null,
        stderr_tail: terminal ? String(detail.stderr_tail ?? "") : null,
        usage: (detail.usage ?? null) as AiNativeAnalysisAttempt["usage"],
        reproducibility: (detail.reproducibility ?? null) as AiNativeAnalysisAttempt["reproducibility"],
        coverage: (detail.coverage ?? null) as AiNativeAnalysisAttempt["coverage"],
        bars_digest: typeof detail.bars_digest === "string" ? detail.bars_digest : null,
        // S3-B1-F1: null for in-process attempts, control-side terminals and rows ingested before the field existed.
        enforcement: (detail.enforcement ?? null) as AiNativeAnalysisAttempt["enforcement"],
        created_at_utc_ms: first.at_utc_ms,
        started_at_utc_ms: running?.at_utc_ms ?? null,
        ended_at_utc_ms: terminal?.at_utc_ms ?? null,
      });
    }
    const latest = attempts.at(-1)!;
    const latestDetail = (states.filter((row) => row.attempt_id === latest.attempt_id).sort((a, b) => b.seq - a.seq)[0]?.detail ?? {}) as Record<string, unknown>;
    const manifests = (await tx.artifacts(analysis.analysis_id)).map((row) => this.manifestOf(row));
    const primary = manifests.find((item) => item.attempt_id === latest.attempt_id && item.next_cursor !== null);
    const updated = Math.max(analysis.created_at_utc_ms, ...states.map((row) => row.at_utc_ms));
    const body: Omit<AiNativeAnalysis, "etag"> = {
      schema_version: "ai_native.analysis.v1",
      analysis_id: analysis.analysis_id,
      workspace_id: analysis.workspace_id,
      session_id: analysis.session_id,
      task_id: analysis.task_id,
      origin: analysis.origin,
      spec: analysis.spec,
      spec_digest: analysis.spec_digest,
      code: { definition_version: analysis.definition_version, digest: analysis.code_digest, image: latest.reproducibility
        ? `${latest.reproducibility.worker_package}@${latest.reproducibility.worker_version}`.slice(0, 120) : WORKER_IMAGE,
        // S3-B1-F1: the same canonical string the job carried (renderCode is deterministic over the immutable spec; digest = sha256 of it).
        rendered: renderCode(analysis.spec).rendered },
      source_kind: analysis.source_kind,
      labels_allowed: analysis.labels_allowed,
      status: latest.status,
      attempts,
      artifacts: manifests,
      estimate: analysis.estimate,
      usage: latest.usage,
      coverage: latest.coverage?.state ?? null,
      episode_set: (latestDetail.episode_set ?? null) as AiNativeAnalysis["episode_set"],
      cursor: primary?.next_cursor ?? null,
      created_at_utc_ms: analysis.created_at_utc_ms,
      updated_at_utc_ms: updated,
    };
    // S11-K4 (F2 leftover, DX-304): `analysis.find_counterexamples` on this analysis, the gate `episodes()` re-checks for `counter_of_analysis_id`.
    const actions = await this.analysisActions(tx, analysis, latest.status);
    const etag = `W/"aian_${sha256Digest([analysis.analysis_id, states.length, manifests.length, attempts.map((item) => [item.status, item.queue_position]),
      ...(actions ? [actions.map((item) => [item.action_id, item.enabled, item.reason_code, item.target_ref, item.context_revision])] : [])]).slice(7, 47)}"`;
    return { ...body, ...(actions ? { available_actions: actions } : {}), etag };
  }

  // S11-K4 (F2 leftover)
  /** The per-analysis rows (analysis flag on): this analysis as the counterexample candidate, gated by the session's market pin. */
  private async analysisActions(tx: AiNativeAnalysisTx, analysis: AnalysisRow, status: AiNativeAnalysisStatus): Promise<AiNativeActionAffordance[] | null> {
    if (!this.enabled()) return null;
    const facts = await tx.sessionFacts(analysis.session_id);
    const candidate: CounterexampleCandidate = { analysis_id: analysis.analysis_id, binding_ref: analysis.binding_ref, status, spec: analysis.spec };
    return [counterexampleAffordance(counterexampleGate(candidate, facts?.pinned_refs ?? []), facts?.context_revision ?? 0)];
  }
  // end S11-K4

  private manifestOf(row: ArtifactManifestRow): AiNativeArtifactManifest {
    const inlineCount = row.inline_rows?.length ?? 0;
    const more = row.state === "READY" && row.storage_ref !== null && row.rows_count !== null && row.rows_count > inlineCount;
    return {
      artifact_id: row.artifact_id,
      attempt_id: row.attempt_id,
      artifact_key: row.artifact_key,
      kind: row.kind,
      schema_version: row.schema_version,
      title: row.title,
      state: row.state,
      columns: row.columns,
      rows_count: row.rows_count,
      digest: row.digest,
      size_bytes: row.size_bytes,
      inline_rows: row.inline_rows,
      next_cursor: more ? encodeCursor({ r: row.artifact_id, o: inlineCount }) : null,
      coverage: row.coverage,
      truncated: row.truncated,
      not_persisted_reason: row.not_persisted_reason,
      created_at_utc_ms: row.created_at_utc_ms,
      // S11-B3 (F14-01): published only when counted; never on NOT_PERSISTED (the migration 160 CHECK).
      ...(row.rows_dropped !== null && row.rows_dropped !== undefined && row.state !== "NOT_PERSISTED" ? { rows_dropped: row.rows_dropped } : {}),
    };
  }
}

export { decimalOf };
