/**
 * S7-B1 · the snapshot widening of DX-213, merged by the session service like
 * the S4…S6 axes: `axes.review` = the review state of the selected scope (the
 * readout's scope, DX-184 selection) and the S7 affordances
 * (`reviews.request`, `observations.create`, `decisions.create`,
 * `decisions.accept`, `decisions.reject`, `records.retract`,
 * `capsules.prepare_export`, the child `drafts.create` towards 06 Next).
 * S10-B2 (DX-295) adds `records.accept` and `profile_core.approve`.
 * S12-P10 (A2 §9.8) adds `assessments.create` (the person's assessment, gated like `observations.create`).
 *
 * With `FEATURE_AI_NATIVE_READOUT` off it answers null and the snapshot keeps
 * the S6 shape byte for byte (`axes.review` stays NOT_REQUESTED, no row
 * added). A read failure never fails the snapshot (null). Database only: no
 * upstream read, no Portal user.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeClock } from "../clock";
import type { AiNativeActionAffordance, AiNativeActionReasonCode, AiNativeReviewState } from "../session.contract";
import { latestDecisionState } from "../profile/profile.service";
import { sourceAlphasOf } from "./memory.read";
import { AI_NATIVE_MEMORY_STORE, type AiNativeMemoryStore } from "./memory.store";
import { AiNativeReadoutService } from "./readout.service";

export const AI_NATIVE_MEMORY_AXIS = Symbol("AI_NATIVE_MEMORY_AXIS");

export interface AiNativeMemoryAxisReader {
  read(actorUserId: string, workspaceId: string, sessionId: string, contextRevision: number, selection?: { experimentId?: string; nodeId?: string })
    : Promise<{ axes: { review: AiNativeReviewState }; actions: AiNativeActionAffordance[] } | null>;
}

type Row = Pick<AiNativeActionAffordance, "action_id" | "effect_class" | "approval_requirement" | "required_inputs"> & {
  target_ref: string | null;
  reason: { reason_code: AiNativeActionReasonCode; reason_detail?: string };
  navigation_target?: AiNativeActionAffordance["navigation_target"];
};

const NONE = { reason_code: "AI_NATIVE_REASON_NONE" as const };

@Injectable()
export class AiNativeMemoryAxis implements AiNativeMemoryAxisReader {
  constructor(
    @Inject(AI_NATIVE_MEMORY_STORE) private readonly store: AiNativeMemoryStore,
    @Inject(AiNativeReadoutService) private readonly readouts: AiNativeReadoutService,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Optional() @Inject(CONTROL_API_CONFIG)
    private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_READOUT" | "FEATURE_AI_NATIVE_REVIEWS" | "FEATURE_AI_NATIVE_CAPSULES"> | null = null,
  ) {}

  async read(actorUserId: string, workspaceId: string, sessionId: string, contextRevision: number, selection: { experimentId?: string; nodeId?: string } = {}) {
    if (!this.readouts.enabled()) return null;
    try {
      return await this.store.withActor({ actorUserId, workspaceId }, "read", async (unit) => {
        const now = this.clock.now();
        const readout = await this.readouts.readIn(unit, actorUserId, workspaceId, sessionId, { experimentId: selection.experimentId, nodeId: selection.nodeId }, now);
        const session = await unit.session.getSession(sessionId);
        const context = session ? await unit.session.getContext(sessionId, session.context_revision) : null;
        const pinnedAlpha = context?.pinned_refs.find((ref) => ref.ref_kind === "ALPHA")?.ref ?? null;
        const head = readout.scope.plan_revision_id ? await unit.experiments.getPlanRevision(readout.scope.plan_revision_id) : null;
        const sourceAlphas = head ? sourceAlphasOf(head) : [];
        const alphaId = pinnedAlpha ?? sourceAlphas[0] ?? null;
        // The newest PROPOSED decision of the alpha (accept / reject target).
        let proposed: string | null = null;
        if (alphaId) {
          const decisions = await unit.profile.listRecords(workspaceId, alphaId, "DECISION", null, 20);
          const retracted = new Set((decisions.length > 0 ? await unit.profile.retractionsOf(decisions.map((row) => row.record_id)) : []).map((row) => row.record_id));
          const states = decisions.length > 0 ? await unit.profile.decisionStates(decisions.map((row) => row.record_id)) : [];
          proposed = decisions.find((row) => !retracted.has(row.record_id)
            && (latestDecisionState(states.filter((state) => state.decision_id === row.record_id)) ?? "PROPOSED") === "PROPOSED")?.record_id ?? null;
        }
        const busy = (await unit.session.activeTasks(sessionId)).some((task) => ["RUNNING", "WAITING_APPROVAL", "WAITING_RESOURCE", "PAUSED"].includes(task.state));
        const review = readout.review;
        const scopeTarget = readout.scope.experiment_id ?? readout.scope.run_ids[0] ?? null;
        const reviewsOn = this.config?.FEATURE_AI_NATIVE_REVIEWS === "true";
        const reviewReason = !reviewsOn
          ? { reason_code: "AI_NATIVE_REASON_FLAG_OFF" as const, reason_detail: "reviews are not enabled" }
          : readout.scope.run_ids.length === 0 || review.state === "WAITING_EVIDENCE"
            ? { reason_code: "AI_NATIVE_REASON_EVIDENCE_NOT_READY" as const, reason_detail: readout.scope.run_ids.length === 0 ? "no run in this scope yet" : "no scoped run has evidence read in this session yet · ask the agent to read it" }
            : review.state === "GENERATING"
              ? { reason_code: "AI_NATIVE_REASON_REVIEW_IN_PROGRESS" as const }
              : review.budget.used >= review.budget.limit
                ? { reason_code: "AI_NATIVE_REASON_REVIEW_BUDGET_EXHAUSTED" as const, reason_detail: `${review.budget.used} of ${review.budget.limit} attempts used` }
                : busy ? { reason_code: "AI_NATIVE_REASON_TASK_BUSY" as const } : NONE;
        const alphaReason = alphaId ? NONE : { reason_code: "AI_NATIVE_REASON_NO_ALPHA" as const };
        const decisionReason = proposed ? NONE : { reason_code: "AI_NATIVE_REASON_DECISION_NOT_PROPOSED" as const };
        const registered = head ? (("configs" in head.spec ? head.spec.configs.map((config) => config.source) : [head.spec.source])
          .find((source) => source.kind === "REGISTERED_ALPHA_VERSION") ?? null) : null;
        const rows: Row[] = [
          { action_id: "reviews.request", target_ref: scopeTarget, reason: reviewReason, effect_class: "ANALYZE_BOUNDED", approval_requirement: "NONE",
            required_inputs: ["session_id", "scope", "idempotency_key"] },
          { action_id: "observations.create", target_ref: alphaId, reason: alphaReason, effect_class: "PROPOSE_CHANGE", approval_requirement: "NONE",
            required_inputs: ["alpha_id", "assertion", "refs"] },
          { action_id: "decisions.create", target_ref: alphaId, reason: alphaReason, effect_class: "PROPOSE_CHANGE", approval_requirement: "NONE",
            required_inputs: ["alpha_id", "decision", "rationale"] },
          // S12-P10 (A2 §9.8): SUPPORTED / CONTRADICTED still need a PRESENT cited observation, checked on write (422 ASSESSMENT_EVIDENCE_INSUFFICIENT).
          { action_id: "assessments.create", target_ref: alphaId, reason: alphaReason, effect_class: "PROPOSE_CHANGE", approval_requirement: "NONE",
            required_inputs: ["alpha_id", "hypothesis", "observation_ids", "evidence_status", "reasoning_summary"] },
          { action_id: "decisions.accept", target_ref: proposed, reason: decisionReason, effect_class: "ACCEPT_DECISION", approval_requirement: "CONFIRMATION",
            required_inputs: ["expected_profile_revision", "idempotency_key"] },
          { action_id: "decisions.reject", target_ref: proposed, reason: decisionReason, effect_class: "ACCEPT_DECISION", approval_requirement: "CONFIRMATION",
            required_inputs: ["idempotency_key"] },
          { action_id: "records.retract", target_ref: null, reason: alphaReason, effect_class: "APPLY_WORKSPACE", approval_requirement: "CONFIRMATION",
            required_inputs: ["record_id", "reason", "idempotency_key"] },
          // S10-B2 (DX-295): the user accepts an AGENT proposal (per record, like retract) and approves the core idea / invariants (CAS).
          { action_id: "records.accept", target_ref: null, reason: alphaReason, effect_class: "APPLY_WORKSPACE", approval_requirement: "CONFIRMATION",
            required_inputs: ["record_id", "idempotency_key"] },
          { action_id: "profile_core.approve", target_ref: alphaId, reason: alphaReason, effect_class: "APPLY_WORKSPACE", approval_requirement: "CONFIRMATION",
            required_inputs: ["expected_core_revision", "core_idea_entry_id", "invariant_entry_ids", "idempotency_key"] },
          { action_id: "capsules.prepare_export", target_ref: alphaId, effect_class: "EXPORT_NEW_PROVIDER", approval_requirement: "CONFIRMATION",
            reason: this.config?.FEATURE_AI_NATIVE_CAPSULES !== "true" ? { reason_code: "AI_NATIVE_REASON_FLAG_OFF", reason_detail: "capsules are not enabled" }
              : alphaId ? NONE : { reason_code: "AI_NATIVE_REASON_NO_ALPHA" },
            required_inputs: ["selection", "target", "idempotency_key"] },
          { action_id: "drafts.create", target_ref: registered && registered.kind === "REGISTERED_ALPHA_VERSION" ? registered.alpha_version_id : null,
            reason: registered ? NONE : { reason_code: "AI_NATIVE_REASON_NO_REGISTERED_VERSION" }, effect_class: "APPLY_WORKSPACE", approval_requirement: "NONE",
            required_inputs: ["origin", "research_context", "idempotency_key"],
            navigation_target: { target_key: "ai_native_next", ref: sessionId } }, // lead (S7-A1 discrepancy): the 06 route ref is a session id
        ];
        const actions: AiNativeActionAffordance[] = rows.map((row) => ({
          action_id: row.action_id,
          target_ref: row.target_ref,
          context_revision: contextRevision,
          enabled: row.reason.reason_code === "AI_NATIVE_REASON_NONE",
          reason_code: row.reason.reason_code,
          ...(row.reason.reason_detail ? { reason_detail: row.reason.reason_detail } : {}),
          required_inputs: row.required_inputs,
          approval_requirement: row.approval_requirement,
          effect_class: row.effect_class,
          cost_summary: row.action_id === "reviews.request" ? "one model turn · no QuantBT run" : null,
          navigation_target: row.navigation_target ?? null,
        }));
        return { axes: { review: review.state }, actions };
      });
    } catch {
      return null;
    }
  }
}
