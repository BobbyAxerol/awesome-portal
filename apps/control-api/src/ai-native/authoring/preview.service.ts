/**
 * S4-B2 · previews of a draft revision or an open proposal (DX-119…DX-123;
 * guide `G:1081-1093`, `G:1331-1343`; routes 12–14, tool `preview.request`).
 *
 * A preview is one internal S3 analysis row of kind ALPHA_PREVIEW (definition
 * `alpha_preview.v1`) with its QUEUED attempt and its outbox row, written in
 * the same transaction as the `pv_` / `vt_` row; the S3 dispatcher, governor
 * slot (shared, Q-04), transport, ingress and artifacts run it unchanged and
 * the job document is built at dispatch by `preview.jobs.ts`. Previews have
 * their own allowance (`AI_NATIVE_PREVIEW_ALLOWANCE`, default 30 per session
 * `[SUY RA]`, 409 `PREVIEW_ALLOWANCE_EXHAUSTED`, no approval interaction).
 *
 * Order of a create: drafts + preview flags (controller / tool) → runner
 * available (else 503) → membership, draft, target, baseline, session of the
 * actor, MARKET binding VENUE / FIXTURE of the workspace → pins ≤ 12 (422
 * `PREVIEW_PINS_INVALID`) → runtime pack `research.alpha-source.v1` with the
 * notional output (else 422 `PREVIEW_RUNTIME_UNSUPPORTED` naming the pack,
 * HF-V11-13) → the window read with the S3 scan (≤ 2 048 evaluated bars, ≤
 * 4 096 lead-in) → one transaction: idempotent replay, reuse of an identical
 * SUCCEEDED preview (new `pv_` with `reused_from_preview_id`, no job, DX-122)
 * or allowance + analysis + attempt + outbox + preview → QUEUED older requests
 * of the scope are cancelled `PREVIEW_SUPERSEDED` → the dispatcher is woken.
 *
 * Read model: status = the attempt status (or SUPERSEDED: a newer request of
 * the scope arrived before it finished; it never becomes current), `current`
 * = the newest SUCCEEDED, not superseded preview of its scope whose target is
 * still the head or the open proposal; series points page through the S3
 * artifact rows; the ALPHA_CONTRACT and loader receipt verbatim.
 *
 * What this service never does: report a metric, a link or a QuantBT result
 * (every read says "Preview — not a QuantBT result", HF-V1-21), show a
 * warmup bar as 0, read DATASET bars other than as the requesting actor (A3 U-R5), let the public analysis API
 * see the internal rows, count a preview in the analysis allowance, or
 * write a draft, revision or proposal.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AiNativeClock } from "../clock";
import { sha256Digest } from "../context/canonical";
import type { TaskKind } from "../session.store";
import { newAiNativeId } from "../ids";
import { AI_NATIVE_ANALYSIS_LIMITS, AI_NATIVE_PREVIEW_LABEL, type AiNativePreviewAxis, type AiNativePreviewMode } from "../session.contract";
import { resolveFromRepository, AiNativeAnalysisWakeup } from "../analysis/analysis.ingest";
import {
  AI_NATIVE_ANALYSIS_TRANSPORT,
  AI_NATIVE_PREVIEW_ANALYSIS_KIND,
  AI_NATIVE_PREVIEW_SUBJECT,
  type AiNativeAnalysisTransport,
} from "../analysis/analysis.ports";
import { AiNativeAnalysisService, AnalysisResourceUnavailable, DEFAULT_ANALYSIS_BUDGET } from "../analysis/analysis.service";
import { TERMINAL_ANALYSIS_STATUSES, type AiNativeAnalysisTx, type AnalysisRow, type ArtifactManifestRow, type JobOutboxRow } from "../analysis/analysis.store";
import { AiNativeAnalysisGovernor, latestStates } from "../analysis/governor.service";
import { AiNativeMarketContextService } from "../analysis/market-context.service";
import { bindingDigest, latestProposalState } from "../drafts/drafts.logic";
/* S11-B1 (BR-60) */
import { declarationOf, parseAlphaContract, pinRequirements, type DeclaredScalar } from "../drafts/contract-parse";
import type { DraftPreviewPins } from "../drafts/drafts.ports";
import type { RevisionHeaderRow } from "../drafts/drafts.store";
import {
  AI_NATIVE_PREVIEW_DEFINITION_VERSION,
  AI_NATIVE_PREVIEW_LIMITS,
  AiNativePreviewSchema,
  AiNativePreviewSpecSchema,
  type AiNativePreview,
  type AiNativePreviewCreateRequest,
  type AiNativePreviewListPage,
  type AiNativePreviewSeries,
  type AiNativePreviewSpec,
  type AiNativePreviewSummary,
} from "./authoring.contract";
import {
  attemptFacts,
  declaredRuntime,
  decodeAuthoringCursor,
  deriveScope,
  e2Of,
  encodeAuthoringCursor,
  etagOfAuthoring,
  expectedSeries,
  loaderOf,
  pinsDigestOf,
  PREVIEW_SERIES_ARTIFACTS,
  PREVIEW_SUPERSEDED_REASON,
  readPreviewWindow,
  seriesPoints,
  textArtifactJson,
  type ScopeEntry,
  type ScopeVerdict,
} from "./authoring.logic";
import { AI_NATIVE_AUTHORING_STORE, previewNotReadable, type AiNativeAuthoringStore, type AiNativeAuthoringTx, type PreviewRow } from "./authoring.store";
import { AiNativeAuthoringInvalidation } from "./authoring.invalidation";

export const PREVIEW_CREATE_OPERATION_ID = "aiNativePreviewCreateV1";
/** The newest previews of a scope the latest-request-wins derivation reads. */
const SCOPE_WINDOW = 50;
/** S11 wave 5: pages `latestPins` may read (20 × 50 = 1 000 newest TARGET previews of a draft). */
const PINS_PAGE_LIMIT = 20;

export type PreviewConfig = Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_DRAFTS" | "FEATURE_AI_NATIVE_PREVIEW"
  | "AI_NATIVE_PREVIEW_PYTHON" | "AI_NATIVE_PREVIEW_ALLOWANCE" | "AI_NATIVE_ARTIFACT_ROOT">;

export interface PreviewActor {
  actorUserId: string;
  workspaceId: string;
}

export interface PreviewOrigin {
  origin: "USER" | "AGENT" | "VALIDATION";
  taskId: string | null;
  /* S12-P16 (F29): the task kind of an agent's preview, for the causal cutoff (absent → none). */
  taskKind?: TaskKind | null;
}

/** 409 beyond the preview allowance; no approval interaction is opened (spec 02 §5 "approval none"). */
export function previewAllowanceExhausted(used: number, limit: number): AiNativeError {
  return new AiNativeError("PREVIEW_ALLOWANCE_EXHAUSTED", `This session used its ${limit} preview jobs (${used}); nothing was queued. Reused previews stay available.`, 409);
}

function invalid(message: string): AiNativeError {
  return new AiNativeError("AI_NATIVE_PREVIEW_INVALID", message, 400);
}

/**
 * S11-B1 (BR-60): the source declares parameters the request does not pin
 * (422 `AI_NATIVE_PREVIEW_PINS_REQUIRED`), or pins a fixed one to another value (422
 * `PREVIEW_PINS_INVALID`). `details` name the missing pins and the declared
 * fixed values; nothing is queued and no default is invented for a range.
 */
export class PreviewPinsRequired extends AiNativeError {
  constructor(readonly role: "CANDIDATE" | "BASELINE", readonly missing: string[], readonly fixedMismatch: Array<{ name: string; declared: DeclaredScalar }>,
    readonly fixed: Record<string, DeclaredScalar>) {
    super(missing.length > 0 ? "AI_NATIVE_PREVIEW_PINS_REQUIRED" : "PREVIEW_PINS_INVALID",
      (missing.length > 0
        ? `The ${role === "BASELINE" ? "baseline" : "source"} declares ${missing.join(", ")} in ALPHA_CONTRACT; pin ${missing.length === 1 ? "it" : "each of them"} (a range has no default). Nothing was queued.`
        : `A fixed parameter is pinned to another value than ALPHA_CONTRACT declares (${fixedMismatch.map((item) => item.name).join(", ")}). Nothing was queued.`).slice(0, 1_000),
      422);
    this.name = "PreviewPinsRequired";
  }

  details(): Record<string, unknown> {
    return { pins_role: this.role, missing_pins: this.missing, fixed_mismatch: this.fixedMismatch.map((item) => item.name), fixed_pins: this.fixed };
  }
}

interface ResolvedSource {
  text: string;
  digest: string;
  bindingDigest: string;
}

interface ScopeInfo {
  verdicts: Map<string, ScopeVerdict>;
  entries: Map<string, ScopeEntry>;
  currentId: string | null;
  runningId: string | null;
  newest: ScopeEntry | null;
}

@Injectable()
export class AiNativePreviewService {
  constructor(
    @Inject(AI_NATIVE_AUTHORING_STORE) private readonly store: AiNativeAuthoringStore,
    @Inject(AiNativeMarketContextService) private readonly market: Pick<AiNativeMarketContextService, "scan">,
    @Inject(AiNativeAnalysisGovernor) private readonly governor: Pick<AiNativeAnalysisGovernor, "queuePosition">,
    @Inject(AiNativeAnalysisWakeup) private readonly wakeup: AiNativeAnalysisWakeup,
    @Inject(AI_NATIVE_ANALYSIS_TRANSPORT) private readonly transport: Pick<AiNativeAnalysisTransport, "available">,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: PreviewConfig,
    @Optional() @Inject(AiNativeAuthoringInvalidation) private readonly drafts: Pick<AiNativeAuthoringInvalidation, "invalidate"> | null = null,
    /* S12-P16 (F29): the causal cutoff of a task's preview windows; absent → no check. */
    @Optional() @Inject(AiNativeAnalysisService) private readonly cutoff: Pick<AiNativeAnalysisService, "assertCausalCutoff"> | null = null,
  ) {}

  enabled(): boolean {
    return this.config.FEATURE_AI_NATIVE === "true" && this.config.FEATURE_AI_NATIVE_DRAFTS === "true" && this.config.FEATURE_AI_NATIVE_PREVIEW === "true";
  }

  /** Q-01 / DX-S4-C1-2: RESEARCH_CHILD only when the preview interpreter is configured (the portal backend runtime). */
  loaderPreferred(): "RESEARCH_CHILD" | "DEFINITION_FILE" {
    return this.config.AI_NATIVE_PREVIEW_PYTHON ? "RESEARCH_CHILD" : "DEFINITION_FILE";
  }

  // ------------------------------------------------------------------ create

  async create(actor: PreviewActor, request: AiNativePreviewCreateRequest, origin: PreviewOrigin): Promise<{ preview: AiNativePreview; replayed: boolean }> {
    const { idempotency_key: key, ...body } = request;
    const requestDigest = sha256Digest({ operation_id: PREVIEW_CREATE_OPERATION_ID, target: request.draft_id, body });
    for (const [name, pins] of [["pins", request.pins], ["baseline_pins", request.baseline_pins ?? {}]] as const) {
      if (Object.keys(pins).length > AI_NATIVE_PREVIEW_LIMITS.pinsMax) {
        throw new AiNativeError("PREVIEW_PINS_INVALID", `At most ${AI_NATIVE_PREVIEW_LIMITS.pinsMax} ${name} are passed to the entrypoint (research_child.py:1110).`, 422);
      }
    }
    const read = await this.store.withActor(actor, "read", async (tx) => {
      const prior = await tx.findCommandReceipt(actor.workspaceId, key);
      if (prior) {
        if (prior.operation_id !== PREVIEW_CREATE_OPERATION_ID || prior.request_digest !== requestDigest) {
          throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was used for a different request.", 409);
        }
        return { replay: String(prior.response.preview_id) } as const;
      }
      const draft = await tx.drafts.getDraft(request.draft_id);
      if (!draft || draft.workspace_id !== actor.workspaceId) throw previewNotReadable();
      const target = await this.resolveTarget(tx, request.draft_id, request.target);
      const baseline = request.baseline_revision_id ? await this.resolveRevision(tx, request.draft_id, request.baseline_revision_id) : null;
      const sessionId = request.session_id ?? draft.session_id;
      if (!sessionId) throw invalid("A preview job lives in a session (its allowance and attempt); name the session.");
      const session = await tx.drafts.sessionFacts(sessionId);
      if (!session || session.owner_user_id !== actor.actorUserId || session.workspace_id !== actor.workspaceId) throw previewNotReadable();
      const binding = await tx.analysis.getBinding(request.binding_ref);
      if (!binding || binding.workspace_id !== actor.workspaceId) {
        throw new AiNativeError("PREVIEW_BINDING_REQUIRED", "Pin a market context of this workspace; nothing was queued.", 422);
      }
      return { replay: null, target, baseline, sessionId, binding: binding.body } as const;
    }, () => previewNotReadable());
    if (read.replay !== null) return { preview: await this.get(actor, read.replay), replayed: true };

    for (const source of [read.target, ...(read.baseline ? [read.baseline] : [])]) {
      const runtime = declaredRuntime(source.text);
      if (!runtime.ok) throw new AiNativeError("PREVIEW_RUNTIME_UNSUPPORTED", `${runtime.reason}; a runtime contract other than imported v1 needs its own pack (HF-V11-13).`.slice(0, 500), 422);
    }
    // S11-B1 (BR-60): every declared parameter is pinned (never `{}` on a source that declares them); a contract that does not read statically leaves the loader the authority.
    for (const [role, source, pins] of [["CANDIDATE", read.target, request.pins], ...(read.baseline ? [["BASELINE", read.baseline, request.baseline_pins ?? request.pins] as const] : [])] as const) {
      const needs = pinRequirements(declarationOf(parseAlphaContract(source.text)), pins);
      if (needs && (needs.missing.length > 0 || needs.fixedMismatch.length > 0)) throw new PreviewPinsRequired(role, needs.missing, needs.fixedMismatch, needs.fixed);
    }
    if (!this.transport.available()) {
      throw new AnalysisResourceUnavailable("No preview runner is configured in this deployment; nothing was queued.", 60_000);
    }
    // S12-P16 (F29): a preview's windows are bars: a causal task's preview stops at the cutoff like market.read_bars, before anything is read or queued.
    for (const item of [request.window, request.second_window]) {
      if (item) await this.cutoff?.assertCausalCutoff(actor, read.sessionId, origin.taskKind ?? null, read.binding, item.cursor_from, item.max_bars, null);
    }
    const window = await readPreviewWindow(this.market, read.binding, request.window, actor);
    const second = request.second_window ? await readPreviewWindow(this.market, read.binding, request.second_window, actor) : null;
    if (request.perturbation && request.perturbation.cutoff_index >= window.evaluation_count) {
      throw invalid(`The perturbation cutoff ${request.perturbation.cutoff_index} is past the ${window.evaluation_count} evaluated bars the window holds.`);
    }
    const spec: AiNativePreviewSpec = AiNativePreviewSpecSchema.parse({
      target: request.target.kind === "WORKSPACE_REVISION"
        ? { kind: "WORKSPACE_REVISION", draft_id: request.draft_id, revision_id: request.target.revision_id, digest: read.target.digest }
        : { kind: "PROPOSAL", proposal_id: request.target.proposal_id, candidate_digest: read.target.digest },
      mode: request.mode,
      baseline: request.baseline_revision_id && read.baseline
        ? { kind: "WORKSPACE_REVISION", draft_id: request.draft_id, revision_id: request.baseline_revision_id, digest: read.baseline.digest } : null,
      pins: request.pins,
      baseline_pins: request.baseline_revision_id ? (request.baseline_pins ?? request.pins) : null,
      binding_ref: request.binding_ref,
      window: request.window,
      second_window: request.second_window ?? null,
      perturbation: request.perturbation ?? null,
      seed: request.seed ?? null,
      plot_binding_digest: read.target.bindingDigest,
    });
    const loader = this.loaderPreferred();
    const reuseKey = sha256Digest({
      mode: spec.mode, source_digest: read.target.digest, baseline_digest: read.baseline?.digest ?? null, pins: spec.pins,
      baseline_pins: spec.baseline_pins, plot_binding_digest: spec.plot_binding_digest, binding_ref: spec.binding_ref,
      window: spec.window, second_window: spec.second_window, perturbation: spec.perturbation, seed: spec.seed, loader,
      bars: [window.digest, second?.digest ?? null],
    });
    const rows = window.rows.length + (second?.rows.length ?? 0);
    const now = this.clock.now();
    const written = await this.store.withActor(actor, "write", async (tx) => {
      const prior = await tx.findCommandReceipt(actor.workspaceId, key);
      if (prior) {
        if (prior.operation_id !== PREVIEW_CREATE_OPERATION_ID || prior.request_digest !== requestDigest) {
          throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was used for a different request.", 409);
        }
        return { previewId: String(prior.response.preview_id), replayed: true, job: false } as const;
      }
      let reusable: PreviewRow | null = null;
      for (const candidate of await tx.reusablePreviews(actor.workspaceId, reuseKey, 10)) {
        const latest = [...latestStates(await tx.analysis.attemptStates([candidate.analysis_id!])).values()].sort((a, b) => b.ordinal - a.ordinal)[0];
        if (latest?.status === "SUCCEEDED") {
          reusable = candidate;
          break;
        }
      }
      if (!reusable) {
        const used = await tx.sessionJobPreviewCount(read.sessionId);
        if (used >= this.config.AI_NATIVE_PREVIEW_ALLOWANCE) throw previewAllowanceExhausted(used, this.config.AI_NATIVE_PREVIEW_ALLOWANCE);
      }
      const previewId = newAiNativeId(spec.mode === "TARGET" ? "pv" : "vt");
      const requestSeq = (await tx.maxRequestSeq(request.draft_id)) + 1;
      const analysisId = reusable ? null : newAiNativeId("an");
      if (analysisId) {
        const attemptId = newAiNativeId("ana");
        const cpu = Math.min(DEFAULT_ANALYSIS_BUDGET.cpu_ms, 500 + rows * 4);
        const analysis = {
          analysis_id: analysisId,
          workspace_id: actor.workspaceId,
          session_id: read.sessionId,
          task_id: origin.taskId,
          actor_user_id: actor.actorUserId,
          origin: origin.origin === "AGENT" ? "AGENT" : "USER",
          kind: AI_NATIVE_PREVIEW_ANALYSIS_KIND,
          definition_version: AI_NATIVE_PREVIEW_DEFINITION_VERSION,
          spec: {
            kind: AI_NATIVE_PREVIEW_ANALYSIS_KIND,
            definition_version: AI_NATIVE_PREVIEW_DEFINITION_VERSION,
            question: AI_NATIVE_PREVIEW_LABEL,
            preview_id: previewId,
            mode: spec.mode,
            inputs: { binding_ref: spec.binding_ref, cursor_from: null, max_bars: null, series: {}, scalars: {} },
            budget: DEFAULT_ANALYSIS_BUDGET,
            seed: spec.seed,
            cutoff_utc_ms: null,
            labels_allowed: false,
            parameters: { reuse_key: reuseKey },
          },
          spec_digest: sha256Digest(spec),
          code_digest: sha256Digest({ source_digest: read.target.digest, baseline_digest: read.baseline?.digest ?? null, loader }),
          binding_ref: spec.binding_ref,
          source_kind: read.binding.source_kind === "FIXTURE" ? "FIXTURE" : "REAL",
          labels_allowed: false,
          estimate: {
            cpu_ms: cpu,
            wall_ms: Math.min(DEFAULT_ANALYSIS_BUDGET.wall_ms, cpu * 2 + 1_000),
            memory_bytes: Math.min(DEFAULT_ANALYSIS_BUDGET.memory_bytes, 67_108_864 + rows * 2_048),
            output_bytes: Math.min(DEFAULT_ANALYSIS_BUDGET.output_bytes, 65_536 + rows * 256),
            bars: rows,
          },
          allowance_grant_ref: null,
          idempotency_key: null,
          created_at_utc_ms: now,
        } as unknown as AnalysisRow;
        await tx.analysis.insertAnalysis(analysis);
        await tx.analysis.insertAttemptState({ attempt_id: attemptId, seq: 1, analysis_id: analysisId, ordinal: 1, runner: "WORKER", fencing_token: 1,
          status: "QUEUED", reason_code: null, detail: null, at_utc_ms: now });
        await tx.analysis.insertOutbox({ outbox_id: newAiNativeId("obx"), workspace_id: actor.workspaceId, analysis_id: analysisId, attempt_id: attemptId,
          subject: AI_NATIVE_PREVIEW_SUBJECT as unknown as JobOutboxRow["subject"], payload: { analysis_id: analysisId, attempt_id: attemptId, fencing_token: 1, preview_id: previewId },
          created_at_utc_ms: now, claimed_at_utc_ms: null, claim_owner: null, acked_at_utc_ms: null });
      }
      await tx.insertPreview({
        preview_id: previewId,
        workspace_id: actor.workspaceId,
        draft_id: request.draft_id,
        session_id: read.sessionId,
        actor_user_id: actor.actorUserId,
        origin: origin.origin,
        mode: spec.mode,
        request_seq: requestSeq,
        spec,
        spec_digest: sha256Digest(spec),
        source_digest: read.target.digest,
        baseline_digest: read.baseline?.digest ?? null,
        pins_digest: pinsDigestOf(spec.pins),
        reuse_key: reuseKey,
        loader_preferred: loader,
        analysis_id: analysisId,
        reused_from_preview_id: reusable?.preview_id ?? null,
        created_at_utc_ms: now,
      });
      await tx.insertCommandReceipt({ workspace_id: actor.workspaceId, idempotency_key: key, operation_id: PREVIEW_CREATE_OPERATION_ID,
        actor_user_id: actor.actorUserId, request_digest: requestDigest, response: { preview_id: previewId }, created_at_utc_ms: now });
      await tx.insertAudit({ audit_id: newAiNativeId("aud"), workspace_id: actor.workspaceId, actor_user_id: actor.actorUserId,
        operation_id: PREVIEW_CREATE_OPERATION_ID, effect_class: "PREVIEW_CANDIDATE", target_ref: previewId, outcome: "APPLIED",
        reason_code: reusable ? "PREVIEW_REUSED" : null, created_at: now });
      return { previewId, replayed: false, job: analysisId !== null, requestSeq } as const;
    }, () => previewNotReadable());
    if (written.replayed) return { preview: await this.get(actor, written.previewId), replayed: true };
    await this.supersedeQueued(request.draft_id, spec.mode, written.requestSeq);
    if (written.job) this.wakeup.wake();
    await this.drafts?.invalidate(actor, read.sessionId).catch(() => null);
    return { preview: await this.get(actor, written.previewId), replayed: false };
  }

  /**
   * DX-122: QUEUED attempts of older requests of the scope that no dispatcher
   * holds yet end CANCELLED `PREVIEW_SUPERSEDED` (outbox acked); a reserved or
   * running one finishes but never becomes current. Best effort: the create
   * already committed.
   */
  private async supersedeQueued(draftId: string, mode: AiNativePreviewMode, newSeq: number): Promise<void> {
    try {
      await this.store.withSystem(async (tx) => {
        const now = this.clock.now();
        for (const older of await tx.listPreviews(draftId, mode, newSeq, SCOPE_WINDOW)) {
          if (!older.analysis_id) continue;
          for (const latest of latestStates(await tx.analysis.attemptStates([older.analysis_id])).values()) {
            if (latest.status !== "QUEUED") continue;
            const reservation = await tx.analysis.reservationOf(latest.attempt_id);
            if (reservation?.state === "ACTIVE") continue;
            await tx.analysis.insertAttemptState({
              ...latest, seq: latest.seq + 1, status: "CANCELLED", reason_code: PREVIEW_SUPERSEDED_REASON,
              detail: { stdout_tail: "", stderr_tail: "", usage: null, reproducibility: null, coverage: null, episode_set: null,
                failure: { code: PREVIEW_SUPERSEDED_REASON, detail: "A newer preview request of this draft and mode arrived before this one started; nothing ran." } },
              at_utc_ms: now,
            });
            const outbox = await tx.analysis.outboxOf(latest.attempt_id);
            if (outbox) await tx.analysis.ackOutbox(outbox.outbox_id, now);
          }
        }
      });
    } catch {
      // A concurrent dispatch won the race; the late result is never current (deriveScope).
    }
  }

  // ------------------------------------------------------------------- reads

  async get(actor: PreviewActor, previewId: string, pointsCursor?: string): Promise<AiNativePreview> {
    const cursor = pointsCursor ? this.decodePointsCursor(pointsCursor) : null;
    return this.store.withActor(actor, "read", async (tx) => {
      const row = await tx.getPreview(previewId);
      if (!row || row.workspace_id !== actor.workspaceId) throw previewNotReadable();
      const scope = await this.scope(tx, row.draft_id, row.mode);
      return this.view(tx, row, scope, cursor);
    }, () => previewNotReadable());
  }

  /** Wait (bounded) until the preview is terminal (SUCCEEDED / FAILED / SUPERSEDED / CANCELLED) or the time is up; the tool path uses it. */
  async awaitSettled(actor: PreviewActor, previewId: string, timeoutMs: number, signal?: AbortSignal): Promise<AiNativePreview> {
    const deadline = this.clock.now() + timeoutMs;
    for (;;) {
      const preview = await this.get(actor, previewId);
      if (preview.status !== "QUEUED" && preview.status !== "RUNNING") return preview;
      if (this.clock.now() >= deadline || signal?.aborted) return preview;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  async list(actor: PreviewActor, draftId: string, query: { mode?: AiNativePreviewMode; cursor?: string }): Promise<AiNativePreviewListPage> {
    let beforeSeq: number | null = null;
    if (query.cursor) {
      const decoded = decodeAuthoringCursor(query.cursor, "AI_NATIVE_PREVIEW_INVALID");
      if (decoded.d !== draftId || decoded.m !== (query.mode ?? "") || typeof decoded.s !== "number") throw invalid("The cursor is not valid for this list.");
      beforeSeq = decoded.s;
    }
    return this.store.withActor(actor, "read", async (tx) => {
      const draft = await tx.drafts.getDraft(draftId);
      if (!draft || draft.workspace_id !== actor.workspaceId) throw previewNotReadable();
      const rows = await tx.listPreviews(draftId, query.mode ?? null, beforeSeq, AI_NATIVE_PREVIEW_LIMITS.previewPageMax + 1);
      const page = rows.slice(0, AI_NATIVE_PREVIEW_LIMITS.previewPageMax);
      const scopes = new Map<AiNativePreviewMode, ScopeInfo>();
      for (const mode of new Set<AiNativePreviewMode>(["TARGET", ...page.map((row) => row.mode)])) scopes.set(mode, await this.scope(tx, draftId, mode));
      const items: AiNativePreviewSummary[] = page.map((row) => {
        const verdict = scopes.get(row.mode)!.verdicts.get(row.preview_id) ?? { status: "SUPERSEDED" as const, current: false };
        return {
          preview_id: row.preview_id, mode: row.mode, request_seq: row.request_seq, status: verdict.status, current: verdict.current,
          target: row.spec.target, source_digest: row.source_digest, reused_from_preview_id: row.reused_from_preview_id,
          label: AI_NATIVE_PREVIEW_LABEL, created_at_utc_ms: row.created_at_utc_ms,
        };
      });
      const last = page.at(-1);
      const continuation = rows.length > page.length && last ? encodeAuthoringCursor({ d: draftId, m: query.mode ?? "", s: last.request_seq }) : null;
      const target = scopes.get("TARGET")!;
      return {
        schema_version: "ai_native.preview_list.v1" as const,
        draft_id: draftId,
        mode: query.mode ?? null,
        items,
        current_preview_id: target.currentId,
        running_preview_id: target.runningId,
        as_of_utc_ms: this.clock.now(),
        complete: beforeSeq === null && continuation === null,
        continuation,
        etag: etagOfAuthoring("pvlist", [draftId, query.mode ?? null, query.cursor ?? null, items.map((item) => [item.preview_id, item.status, item.current]), actor.actorUserId]),
      };
    }, () => previewNotReadable());
  }

  /** `AI_NATIVE_DRAFT_PREVIEW_AXIS` (DX-122): the TARGET scope of the session's draft; null when the preview flag is off. */
  async axis(scope: PreviewActor, draft: { draft_id: string; head_revision_id: string }): Promise<AiNativePreviewAxis | null> {
    if (!this.enabled()) return null;
    return this.store.withActor(scope, "read", async (tx) => {
      const info = await this.scope(tx, draft.draft_id, "TARGET");
      const newest = info.newest;
      const state = newest === null ? "NONE" as const : (info.verdicts.get(newest.preview.preview_id)?.status === "SUPERSEDED" ? "CANCELLED" as const : newest.status);
      return { current_preview_id: info.currentId, running_preview_id: info.runningId, state };
    }, () => previewNotReadable());
  }

  /**
   * S11-B1 (BR-60, port `AI_NATIVE_DRAFT_PREVIEW_AXIS.latestPins`): the pins of
   * the newest TARGET preview of these exact bytes per origin (USER = user
   * selected, AGENT = suggested); null when previews are off here. Only the
   * reader's own previews count: a peer's preview of a workspace draft is never
   * presented as the reader's selection (S11-Q1 defect Q1-D1, lead fix).
   */
  async latestPins(scope: PreviewActor, draft: { draft_id: string; source_digest: string }): Promise<DraftPreviewPins | null> {
    if (!this.enabled()) return null;
    return this.store.withActor(scope, "read", async (tx) => {
      // S11 wave 5 (lead, audit A 6.3): page newest-first until both origins are found, so other actors' previews never push the
      // reader's own out of one window; bounded by PINS_PAGE_LIMIT pages (beyond it the pins read as absent, as before).
      const found: Partial<Record<"USER" | "AGENT", PreviewRow>> = {};
      let before: number | null = null;
      for (let page = 0; page < PINS_PAGE_LIMIT && !(found.USER && found.AGENT); page += 1) {
        const rows = await tx.listPreviews(draft.draft_id, "TARGET", before, SCOPE_WINDOW);
        for (const row of rows) {
          if (row.origin === "VALIDATION" || row.source_digest !== draft.source_digest || row.actor_user_id !== scope.actorUserId) continue;
          if (!found[row.origin]) found[row.origin] = row;
        }
        if (rows.length < SCOPE_WINDOW) break;
        before = rows[rows.length - 1]!.request_seq;
      }
      const newest = (origin: "USER" | "AGENT") => {
        const row = found[origin];
        return row ? { preview_id: row.preview_id, pins: { ...row.spec.pins } } : null;
      };
      return { USER: newest("USER"), AGENT: newest("AGENT") };
    }, () => previewNotReadable());
  }

  /** The current TARGET preview's target revision (the affordance reads `CHART_CURRENT` from it). */
  async currentTarget(scope: PreviewActor, draftId: string): Promise<{ preview_id: string; revision_id: string | null; proposal_id: string | null } | null> {
    return this.store.withActor(scope, "read", async (tx) => {
      const info = await this.scope(tx, draftId, "TARGET");
      if (!info.currentId) return null;
      const entry = info.entries.get(info.currentId);
      if (!entry) return null;
      const target = entry.preview.spec.target;
      return { preview_id: info.currentId, revision_id: target.kind === "WORKSPACE_REVISION" ? target.revision_id : null, proposal_id: target.kind === "PROPOSAL" ? target.proposal_id : null };
    }, () => previewNotReadable());
  }

  // ----------------------------------------------------------------- helpers

  private async resolveRevision(tx: AiNativeAuthoringTx, draftId: string, revisionId: string): Promise<ResolvedSource> {
    const revision = await tx.drafts.getRevision(revisionId);
    if (!revision || revision.draft_id !== draftId) throw previewNotReadable();
    return { text: revision.source_text, digest: revision.source_digest, bindingDigest: revision.binding_digest };
  }

  private async resolveTarget(tx: AiNativeAuthoringTx, draftId: string, target: AiNativePreviewCreateRequest["target"]): Promise<ResolvedSource> {
    if (target.kind === "WORKSPACE_REVISION") return this.resolveRevision(tx, draftId, target.revision_id);
    const proposal = await tx.drafts.getProposal(target.proposal_id);
    if (!proposal || proposal.draft_id !== draftId) throw previewNotReadable();
    const state = latestProposalState(await tx.drafts.proposalStates([proposal.proposal_id]), proposal.proposal_id);
    if (state?.state !== "PROPOSED") throw new AiNativeError("PROPOSAL_NOT_OPEN", "Only an open proposal can be previewed; preview the revision it produced instead.", 409);
    const base = await tx.drafts.getRevision(proposal.base_revision_id);
    if (!base) throw previewNotReadable();
    return { text: proposal.candidate_text, digest: proposal.candidate_digest, bindingDigest: bindingDigest(proposal.plot_binding_patch ?? base.plot_binding) };
  }

  /** DX-122 derivation over the newest previews of one `(draft, mode)` scope. */
  private async scope(tx: AiNativeAuthoringTx, draftId: string, mode: AiNativePreviewMode): Promise<ScopeInfo> {
    const rows = await tx.listPreviews(draftId, mode, null, SCOPE_WINDOW);
    const head: RevisionHeaderRow | null = await tx.drafts.headRevision(draftId);
    const entries = new Map<string, ScopeEntry>();
    for (const row of rows) entries.set(row.preview_id, await this.entryOf(tx, row));
    const live = new Map<string, boolean>();
    for (const row of rows) {
      const target = row.spec.target;
      if (target.kind === "WORKSPACE_REVISION") {
        live.set(row.preview_id, head !== null && target.revision_id === head.revision_id);
      } else {
        const proposal = await tx.drafts.getProposal(target.proposal_id);
        const state = proposal ? latestProposalState(await tx.drafts.proposalStates([proposal.proposal_id]), proposal.proposal_id) : null;
        live.set(row.preview_id, proposal !== null && head !== null && state?.state === "PROPOSED" && proposal.base_revision_id === head.revision_id);
      }
    }
    const derived = deriveScope([...entries.values()], (preview) => live.get(preview.preview_id) === true);
    return { ...derived, entries };
  }

  private async entryOf(tx: AiNativeAuthoringTx, row: PreviewRow): Promise<ScopeEntry> {
    if (row.analysis_id) {
      const facts = this.latestAttempt(await tx.analysis.attemptStates([row.analysis_id]));
      return { preview: row, status: facts.latest?.status ?? "QUEUED", reason: facts.latest?.reason_code ?? null, terminalAtUtcMs: facts.terminalAtUtcMs };
    }
    // A reuse is terminal when created, with the status of the job it reuses (SUCCEEDED by construction).
    const origin = row.reused_from_preview_id ? await tx.getPreview(row.reused_from_preview_id) : null;
    const facts = origin?.analysis_id ? this.latestAttempt(await tx.analysis.attemptStates([origin.analysis_id])) : null;
    return { preview: row, status: facts?.latest?.status ?? "FAILED", reason: null, terminalAtUtcMs: row.created_at_utc_ms };
  }

  private latestAttempt(states: Parameters<typeof attemptFacts>[0]): ReturnType<typeof attemptFacts> {
    const latest = [...latestStates(states).values()].sort((a, b) => b.ordinal - a.ordinal)[0];
    return attemptFacts(latest ? states.filter((state) => state.attempt_id === latest.attempt_id) : []);
  }

  private async view(tx: AiNativeAuthoringTx, row: PreviewRow, scope: ScopeInfo, cursor: { r: string; o: number } | null): Promise<AiNativePreview> {
    const verdict = scope.verdicts.get(row.preview_id) ?? { status: "SUPERSEDED" as const, current: false };
    const origin = row.reused_from_preview_id ? await tx.getPreview(row.reused_from_preview_id) : null;
    const analysisId = row.analysis_id ?? origin?.analysis_id ?? null;
    const states = analysisId ? await tx.analysis.attemptStates([analysisId]) : [];
    const facts = this.latestAttempt(states);
    const latest = facts.latest;
    const terminal = latest && TERMINAL_ANALYSIS_STATUSES.has(latest.status) ? latest : null;
    const detail = (terminal?.detail ?? {}) as Record<string, unknown>;
    const artifacts = analysisId && latest ? (await tx.analysis.artifacts(analysisId)).filter((item) => item.attempt_id === latest.attempt_id) : [];
    const byKey = new Map(artifacts.map((item) => [item.artifact_key, item]));
    const contract = textArtifactJson(byKey.get("contract"), "CANDIDATE");
    const loader = loaderOf(textArtifactJson(byKey.get("loader"), "CANDIDATE"));
    const failed = terminal !== null && terminal.status !== "SUCCEEDED" && terminal.status !== "PARTIAL";
    const series: AiNativePreviewSeries[] = [];
    for (const role of expectedSeries(row.mode, row.spec.baseline !== null)) {
      const artifact = byKey.get(PREVIEW_SERIES_ARTIFACTS[role]);
      series.push(this.seriesOf(role, artifact, terminal === null || failed, cursor));
    }
    // A3 U-R6 (BR-51): the helper layers the worker computed for this attempt (`helper_<layer_id>`), in key order; a failed attempt has none.
    for (const artifact of [...byKey.values()].filter((item) => /^helper_[a-z][a-z0-9_]{0,24}$/.test(item.artifact_key)).sort((a, b) => a.artifact_key.localeCompare(b.artifact_key))) {
      series.push({ ...this.seriesOf("HELPER", artifact, terminal === null || failed, cursor), layer_id: artifact.artifact_key.slice("helper_".length) });
    }
    const failure = detail.failure && typeof detail.failure === "object"
      ? { code: String((detail.failure as { code?: unknown }).code ?? terminal?.reason_code ?? "PREVIEW_FAILED"), message: String((detail.failure as { detail?: unknown }).detail ?? "The preview did not complete.").slice(0, 500) }
      : null;
    const queuePosition = latest?.status === "QUEUED" && row.analysis_id ? await this.governor.queuePosition(tx.analysis as AiNativeAnalysisTx, latest.attempt_id) : null;
    const updated = Math.max(row.created_at_utc_ms, ...states.map((state) => state.at_utc_ms));
    const body = {
      schema_version: "ai_native.preview.v1" as const,
      preview_id: row.preview_id,
      draft_id: row.draft_id,
      session_id: row.session_id,
      origin: row.origin,
      request_seq: row.request_seq,
      mode: row.mode,
      spec: row.spec,
      source_digest: row.source_digest,
      baseline_digest: row.baseline_digest,
      pins_digest: row.pins_digest,
      analysis_id: row.analysis_id,
      attempt_id: row.analysis_id ? latest?.attempt_id ?? null : null,
      reused_from_preview_id: row.reused_from_preview_id,
      status: verdict.status,
      terminal_reason: row.analysis_id ? terminal?.reason_code ?? null : null,
      current: verdict.current,
      queue_position: queuePosition,
      contract,
      loader,
      series,
      e2: e2Of(byKey.get("e2")),
      failure: row.analysis_id ? failure : null,
      usage: (detail.usage ?? null) as AiNativePreview["usage"],
      enforcement: (detail.enforcement ?? null) as AiNativePreview["enforcement"],
      label: AI_NATIVE_PREVIEW_LABEL,
      created_at_utc_ms: row.created_at_utc_ms,
      updated_at_utc_ms: updated,
    };
    const etag = etagOfAuthoring("pv", [row.preview_id, states.length, artifacts.length, verdict, queuePosition, cursor]);
    return AiNativePreviewSchema.parse({ ...body, etag });
  }

  private seriesOf(role: keyof typeof PREVIEW_SERIES_ARTIFACTS | "HELPER", artifact: ArtifactManifestRow | undefined, notComputed: boolean,
    cursor: { r: string; o: number } | null): AiNativePreviewSeries {
    const empty = (state: "NOT_PERSISTED" | "NOT_COMPUTED") => ({ role, state, points_page: { points: [], offset: 0, rows_count: null, next_cursor: null, coverage: "PARTIAL" as const } });
    if (notComputed || !artifact) return empty(notComputed ? "NOT_COMPUTED" : "NOT_PERSISTED");
    if (artifact.state !== "READY") return empty("NOT_PERSISTED");
    const inline = artifact.inline_rows ?? [];
    const total = artifact.rows_count ?? inline.length;
    let offset = 0;
    let rows: unknown[] = inline;
    if (cursor && cursor.r === artifact.artifact_id) {
      offset = cursor.o;
      rows = this.stagedRows(artifact, offset);
    }
    const { points, dropped } = seriesPoints(rows);
    const nextOffset = offset + rows.length;
    const more = artifact.storage_ref !== null && nextOffset < total;
    return {
      role,
      state: "READY",
      points_page: {
        points,
        offset,
        rows_count: artifact.rows_count,
        next_cursor: more ? encodeAuthoringCursor({ r: artifact.artifact_id, o: nextOffset }) : null,
        coverage: !more && dropped === 0 && !artifact.truncated && artifact.coverage === "COMPLETE" ? "COMPLETE" : "PARTIAL",
      },
    };
  }

  /** Persisted rows beyond the inline rows of one READY staged artifact (the S3 rows layout, read here because the analysis rows route never serves previews). */
  private stagedRows(artifact: ArtifactManifestRow, offset: number): unknown[] {
    const root = this.config.AI_NATIVE_ARTIFACT_ROOT ? resolveFromRepository(this.config.AI_NATIVE_ARTIFACT_ROOT) : null;
    if (!root || !artifact.storage_ref) throw new AnalysisResourceUnavailable("Persisted preview points are not readable in this deployment.", 60_000);
    let lines: string[];
    try {
      lines = readFileSync(join(root, artifact.storage_ref), "utf8").split("\n").filter((line) => line.length > 0);
    } catch {
      throw new AnalysisResourceUnavailable("Persisted preview points are not readable right now.", 5_000);
    }
    const rows: unknown[] = [];
    let bytes = 0;
    for (let index = offset; index < lines.length && rows.length < AI_NATIVE_PREVIEW_LIMITS.pointsPageMax; index += 1) {
      bytes += Buffer.byteLength(lines[index]!, "utf8");
      if (bytes > AI_NATIVE_ANALYSIS_LIMITS.inlineBytesMax && rows.length > 0) break;
      rows.push(JSON.parse(lines[index]!) as unknown);
    }
    return rows;
  }

  private decodePointsCursor(cursor: string): { r: string; o: number } {
    const decoded = decodeAuthoringCursor(cursor, "AI_NATIVE_PREVIEW_INVALID");
    if (typeof decoded.r !== "string" || !/^art_[a-z2-7]{20}$/.test(decoded.r) || typeof decoded.o !== "number" || !Number.isSafeInteger(decoded.o) || decoded.o < 0) {
      throw invalid("The points cursor is not valid for this preview.");
    }
    return { r: decoded.r, o: decoded.o };
  }
}
