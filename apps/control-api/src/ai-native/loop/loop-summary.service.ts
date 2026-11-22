/**
 * S12-P2A (QF-00-07, A2 §9.2) · the Loop Map summary: the reader's own jobs,
 * approvals and attention items in one workspace, from the server.
 *
 * Scope: every count is the reader's own rows (sessions they own, analyses
 * they started, approvals they gave, experiments they own); a workspace
 * total is never computed or returned. Membership of the workspace is
 * checked by the session store's unit (neutral 404).
 *
 * Definitions (memory stores and repositories implement the same):
 * - sessions.total: sessions the reader owns in the workspace (the true total
 *   behind the paginated history list); sessions.active: status ACTIVE.
 * - jobs.analyses / jobs.previews: the reader's analysis jobs whose latest
 *   attempt's latest state is QUEUED / RUNNING, split by whether the job
 *   backs a preview. jobs.experiment_nodes: commands of the reader's
 *   approvals whose latest state is DISPATCHING, or ADMITTED without a
 *   terminal run-status observation; experiment_nodes_unobserved: the ADMITTED
 *   ones with no observation at all (terminality unknown, still counted).
 * - approvals.analysis_approvals: analysis-approval cards AWAITING_USER in
 *   the reader's sessions; approvals.plans_ready: experiments the reader owns
 *   whose head revision is READY_TO_APPROVE with no approval.
 * - attention.failed: the reader's ACTIVE sessions whose latest task is
 *   FAILED + commands of the reader's head approvals whose latest state is
 *   FAILED_BEFORE_ADMISSION / RUN_LINK_MISMATCH; attention.expired: ACTIVE
 *   sessions whose latest task stopped INTERACTION_EXPIRED + the reader's head
 *   approvals expired (not revoked) with an approved node never sent;
 *   attention.needs_action: clarification / suggestion cards AWAITING_USER +
 *   the reader's commands OUTCOME_UNKNOWN (reconcile).
 * - A part whose feature flag is off (or whose store cannot read it) is null
 *   and named in `absent` with `FLAG_OFF`; with experiments off the
 *   experiment terms of `attention.*` are left out (`attention.experiments`).
 *
 * What it never does: write, read another person's rows, call upstream, or
 * render an absent part as 0.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AI_NATIVE_STORE } from "../ai-native.tokens";
import { AI_NATIVE_ANALYSIS_STORE, type AiNativeAnalysisStore } from "../analysis/analysis.store";
import { AiNativeClock } from "../clock";
import { AI_NATIVE_EXPERIMENTS_STORE, type AiNativeExperimentsStore, type LoopExperimentCounts } from "../experiments/experiments.store";
import { etagOf } from "../session.service";
import type { AiNativeLoopSummary, AiNativeLoopSummaryPart } from "../session.contract";
import type { AiNativeStore } from "../session.store";

export type LoopSummaryConfig = Partial<Pick<ControlApiConfig, "FEATURE_AI_NATIVE_ANALYSIS" | "FEATURE_AI_NATIVE_PREVIEW" | "FEATURE_AI_NATIVE_EXPERIMENTS">>;

@Injectable()
export class AiNativeLoopSummaryService {
  constructor(
    @Inject(AI_NATIVE_STORE) private readonly sessions: AiNativeStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: LoopSummaryConfig,
    @Optional() @Inject(AI_NATIVE_EXPERIMENTS_STORE) private readonly experiments: AiNativeExperimentsStore | null = null,
    @Optional() @Inject(AI_NATIVE_ANALYSIS_STORE) private readonly analyses: AiNativeAnalysisStore | null = null,
  ) {}

  async summary(actor: { actorUserId: string }, workspaceId: string): Promise<{ body: AiNativeLoopSummary; etag: string }> {
    const scope = { actorUserId: actor.actorUserId, workspaceId };
    const now = this.clock.now();
    const own = await this.sessions.withActor(scope, "read", async (tx) => {
      if (!tx.loopSessionCounts) throw AiNativeError.unavailable("The Loop Map counts are not readable in this deployment.");
      return tx.loopSessionCounts(workspaceId, actor.actorUserId);
    });
    const analysisOn = this.config.FEATURE_AI_NATIVE_ANALYSIS === "true" && this.analyses !== null;
    const previewOn = analysisOn && this.config.FEATURE_AI_NATIVE_PREVIEW === "true";
    const jobs = analysisOn
      ? await this.analyses!.withActor(scope, "read", async (tx) => (tx.loopJobCounts ? tx.loopJobCounts(workspaceId, actor.actorUserId) : null))
      : null;
    const experimentsOn = this.config.FEATURE_AI_NATIVE_EXPERIMENTS === "true" && this.experiments !== null;
    const runs: LoopExperimentCounts | null = experimentsOn
      ? await this.experiments!.withActor(scope, "read", async (tx) => (tx.loopExperimentCounts ? tx.loopExperimentCounts(workspaceId, actor.actorUserId, now) : null))
      : null;

    const absent: AiNativeLoopSummaryPart[] = [];
    if (jobs === null) absent.push("jobs.analyses");
    if (jobs === null || !previewOn) absent.push("jobs.previews");
    if (runs === null) absent.push("jobs.experiment_nodes", "approvals.plans_ready", "attention.experiments");
    const body: AiNativeLoopSummary = {
      schema_version: "ai_native.loop_summary.v1",
      workspace_id: workspaceId,
      scope: "ACTOR",
      sessions: { total: own.sessions_total, active: own.sessions_active },
      jobs: {
        analyses: jobs?.analyses ?? null,
        previews: jobs !== null && previewOn ? jobs.previews : null,
        experiment_nodes: runs?.experiment_nodes ?? null,
        experiment_nodes_unobserved: runs?.experiment_nodes_unobserved ?? null,
      },
      approvals: { analysis_approvals: own.analysis_approvals, plans_ready: runs?.plans_ready ?? null },
      attention: {
        failed: own.failed + (runs?.failed ?? 0),
        expired: own.expired + (runs?.expired ?? 0),
        needs_action: own.needs_action + (runs?.needs_action ?? 0),
      },
      absent: absent.map((part) => ({ part, reason_code: "FLAG_OFF" as const })),
      as_of_utc_ms: now,
    };
    const { as_of_utc_ms: _asOf, ...facts } = body;
    return { body, etag: etagOf("loop_summary", { actor: actor.actorUserId, ...facts }) };
  }
}
