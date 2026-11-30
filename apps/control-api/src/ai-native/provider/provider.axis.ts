/**
 * S8-B1 · the snapshot widening of DX-241, merged by the session service like
 * the S4…S7 axes: `axes.provider`, the affordances `provider.select`,
 * `provider.consent`, `provider.consent_revoke`, the `turns.retry` reason
 * widening (`PROVIDER_RECONNECT_REQUIRED` after AUTH_REVOKED,
 * `EGRESS_CONSENT_REQUIRED` while classes are missing) and the
 * `EGRESS_CONSENT` attention row.
 *
 * Derived from persisted rows only (the session's latest binding, its
 * preference, the latest attempt's stored plan and tool-time refusals, the
 * actor's consents, the deployment policy) plus the in-process memo of the
 * actor's last capability read: never a bridge call inside the snapshot GET
 * (S7 Q-18 pattern). With `FEATURE_AI_NATIVE_PROVIDER` off it answers null
 * and the snapshot keeps the S7 shape byte for byte. A read failure never
 * fails the snapshot (null). No PortalUser.
 */

import { Inject, Injectable } from "@nestjs/common";

import type {
  AiNativeActionAffordance,
  AiNativeActionReasonCode,
  AiNativeEgressClass,
  AiNativePendingAttention,
  AiNativeProviderAxis,
} from "../session.contract";
import { AiNativeCapabilityService, type CapabilityRead } from "./capability.service";
import { sendBlockedByEgress } from "./capability.service"; // S11-K3 (C-L5)
import { AI_NATIVE_SEND_ACTIONS } from "../session.contract"; // S11-K3 (C-L5)
import { EGRESS_CLASSES, type EgressClassRules } from "./egress";
import { classesOfPlan } from "./egress-classes";
import { validConsentsOf } from "./gateway-hooks";
import { AI_NATIVE_PROVIDER_STORE } from "./provider.tokens";
import type { AiNativeProviderStore } from "./provider.store";

export interface AiNativeProviderAxisResult {
  axis: AiNativeProviderAxis;
  actions: AiNativeActionAffordance[];
  attention: AiNativePendingAttention[];
  /** Applies the `turns.retry` reason widening to the merged affordance list. */
  adjust(actions: AiNativeActionAffordance[]): AiNativeActionAffordance[];
}

export interface AiNativeProviderAxisReader {
  read(actorUserId: string, workspaceId: string, sessionId: string, contextRevision: number): Promise<AiNativeProviderAxisResult | null>;
}

const BUSY = new Set(["RUNNING", "WAITING_APPROVAL", "WAITING_RESOURCE", "PAUSED"]);

function stateOfRead(read: CapabilityRead): AiNativeProviderAxis["state"] {
  switch (read.absence) {
    case "PROVIDER_ADAPTER_NOT_REGISTERED":
      return "ADAPTER_NOT_REGISTERED";
    case "PROVIDER_CONTRACT_INCOMPATIBLE":
    case "CAPABILITY_REFUSED":
      return "INCOMPATIBLE";
    case "PROVIDER_NOT_CONNECTED":
    case "BRIDGE_UNAVAILABLE":
      return "NOT_CONNECTED";
    default:
      return "NOT_CONNECTED";
  }
}

@Injectable()
export class AiNativeProviderAxisService implements AiNativeProviderAxisReader {
  constructor(
    @Inject(AI_NATIVE_PROVIDER_STORE) private readonly store: AiNativeProviderStore,
    @Inject(AiNativeCapabilityService) private readonly capabilities: AiNativeCapabilityService,
  ) {}

  async read(actorUserId: string, workspaceId: string, sessionId: string, contextRevision: number): Promise<AiNativeProviderAxisResult | null> {
    if (!this.capabilities.enabled()) return null;
    try {
      return await this.compute(actorUserId, workspaceId, sessionId, contextRevision);
    } catch {
      return null;
    }
  }

  private async compute(actorUserId: string, workspaceId: string, sessionId: string, contextRevision: number): Promise<AiNativeProviderAxisResult> {
    const digest = this.capabilities.policy.digest;
    const memo = this.capabilities.lastRead(workspaceId, actorUserId);
    const facts = await this.store.withActor({ actorUserId, workspaceId }, "read", async ({ session, provider }) => {
      const binding = await provider.latestBinding(sessionId);
      const preference = await provider.latestPreference(sessionId);
      const task = await session.latestTask(sessionId);
      const attempt = task ? await session.latestAttemptOfTask(task.task_id) : null;
      const agentTurn = task ? await session.agentTurnOfTask(task.task_id) : null;
      const attemptBinding = attempt ? await provider.bindingOfAttempt(attempt.attempt_id) : null;
      const denials = attempt ? await provider.toolEgressDenials(attempt.attempt_id) : [];
      const busy = (await session.activeTasks(sessionId)).some((row) => BUSY.has(row.state));
      const profileRef = attemptBinding?.model_profile_ref ?? binding?.model_profile_ref ?? null;
      const consents = profileRef ? await validConsentsOf(provider, workspaceId, actorUserId, profileRef, digest) : [];
      const anyValid = (await provider.listConsents(workspaceId, actorUserId, null, 50));
      const revoked = new Set((await provider.revocationsOf(anyValid.map((row) => row.consent_id))).map((row) => row.consent_id));
      const revocable = anyValid.find((row) => !revoked.has(row.consent_id) && row.egress_policy_digest === digest) ?? null;
      return { binding, preference, task, attempt, agentTurn, attemptBinding, denials, busy, consents, revocable };
    });

    const selection = memo ? this.capabilities.select(memo, facts.preference?.model_profile_ref ?? null) : null;
    const binding = facts.binding;
    const state: AiNativeProviderAxis["state"] = binding
      ? binding.runtime_label
      : memo
        ? memo.absence !== null
          ? stateOfRead(memo)
          : selection?.ok ? (selection.entry.profile.runtime_label === "REAL_PROVIDER" ? "REAL_PROVIDER" : "TEST_ADAPTER") : "NOT_CONNECTED"
        : "NOT_OBSERVED";

    // Missing classes of the latest attempt: its stored plan's CONSENT_REQUIRED classes and its tool-time consent refusals, minus valid consents.
    let missing: AiNativeEgressClass[] = [];
    const bound = facts.attemptBinding;
    if (bound && facts.attempt) {
      const rules = this.rulesFor(memo, bound.model_profile_ref, bound.runtime_label);
      const consented = new Set(facts.consents.flatMap((row) => row.classes));
      const wanted = new Set<AiNativeEgressClass>([
        ...classesOfPlan(facts.attempt.context_plan).classes.filter((name) => rules[name] === "CONSENT_REQUIRED"),
        ...facts.denials.filter((row) => row.code === "EGRESS_CONSENT_REQUIRED").map((row) => row.data_class),
      ]);
      missing = EGRESS_CLASSES.filter((name) => wanted.has(name) && !consented.has(name));
    }

    const axis: AiNativeProviderAxis = {
      state,
      model_profile_ref: binding?.model_profile_ref ?? (selection?.ok ? selection.entry.profile.model_profile_ref : facts.preference?.model_profile_ref ?? null),
      runtime_label: binding ? binding.runtime_label : selection?.ok ? selection.entry.profile.runtime_label : null,
      selection_source: binding?.selection_source ?? (selection?.ok ? selection.source : null),
      consent_missing_classes: missing,
      egress_policy_digest: this.capabilities.policy.digest,
    };

    const base = { context_revision: contextRevision, approval_requirement: "CONFIRMATION" as const, cost_summary: null, navigation_target: null, effect_class: "EXPORT_NEW_PROVIDER" as const };
    const admittedCount = memo ? memo.profiles.filter((entry) => entry.admitted).length : 0;
    const selectReason: { reason_code: AiNativeActionReasonCode; reason_detail?: string } = facts.busy
      ? { reason_code: "AI_NATIVE_REASON_TASK_BUSY", reason_detail: "the provider changes at the next attempt once the task ends" }
      : admittedCount >= 2
        ? { reason_code: "AI_NATIVE_REASON_NONE" }
        : admittedCount === 1
          ? { reason_code: "AI_NATIVE_REASON_SINGLE_PROVIDER", reason_detail: "one provider profile is admitted by policy" }
          : { reason_code: "AI_NATIVE_REASON_PROVIDER_NOT_ADMITTED", reason_detail: memo ? "no provider profile is admitted" : "providers not read yet" };
    const actions: AiNativeActionAffordance[] = [
      { ...base, action_id: "provider.select", target_ref: null, enabled: selectReason.reason_code === "AI_NATIVE_REASON_NONE", ...selectReason,
        required_inputs: ["model_profile_ref", "idempotency_key"] },
      { ...base, action_id: "provider.consent", target_ref: missing.length > 0 ? axis.model_profile_ref : null, enabled: missing.length > 0,
        ...(missing.length > 0 ? { reason_code: "AI_NATIVE_REASON_NONE" as const } : { reason_code: "AI_NATIVE_REASON_NOT_IN_PHASE" as const, reason_detail: "no data class waits for consent" }),
        required_inputs: ["classes", "idempotency_key"] },
      { ...base, action_id: "provider.consent_revoke", target_ref: facts.revocable?.consent_id ?? null, enabled: facts.revocable !== null,
        ...(facts.revocable ? { reason_code: "AI_NATIVE_REASON_NONE" as const } : { reason_code: "AI_NATIVE_REASON_NOT_IN_PHASE" as const, reason_detail: "no valid consent to revoke" }),
        required_inputs: ["idempotency_key"] },
    ];
    const attention: AiNativePendingAttention[] = missing.length > 0 && axis.model_profile_ref ? [{ kind: "EGRESS_CONSENT", ref: axis.model_profile_ref }] : [];

    // S11-K3 (C-L5, DX-304): a send that `prepare` would refuse because no egress policy names the profile is not offered.
    const egressBlocked = memo && selection ? sendBlockedByEgress(memo, selection, this.capabilities.policy) : null;
    const authRevoked = facts.attempt?.status === "FAILED" && facts.attempt.terminal_reason === "AUTH_REVOKED";
    const retryTurn = facts.agentTurn?.turn_id ?? null;
    const adjust = (list: AiNativeActionAffordance[]): AiNativeActionAffordance[] => {
      const out = list.map((action) => {
        // S11-K3 (C-L5): re-checked at prepare (the same verdict); the reason names the missing policy, nothing else changes.
        if (egressBlocked && action.enabled && (AI_NATIVE_SEND_ACTIONS as readonly string[]).includes(action.action_id)) {
          return { ...action, enabled: false, reason_code: "AI_NATIVE_REASON_PROVIDER_NOT_ADMITTED" as const,
            reason_detail: `no egress policy is configured for ${egressBlocked}; nothing may leave the workspace` };
        }
        if (action.action_id !== "turns.retry") return action;
        if (authRevoked) return { ...action, enabled: false, reason_code: "AI_NATIVE_REASON_PROVIDER_RECONNECT_REQUIRED" as const, reason_detail: "reconnect the provider account first" };
        if (missing.length > 0) return { ...action, enabled: false, reason_code: "AI_NATIVE_REASON_EGRESS_CONSENT_REQUIRED" as const, reason_detail: `allow ${missing.join(", ")} first` };
        return action;
      });
      if (authRevoked && retryTurn && !out.some((action) => action.action_id === "turns.retry")) {
        out.push({ context_revision: contextRevision, approval_requirement: "NONE", cost_summary: null, navigation_target: null, action_id: "turns.retry", target_ref: retryTurn,
          enabled: false, reason_code: "AI_NATIVE_REASON_PROVIDER_RECONNECT_REQUIRED", reason_detail: "reconnect the provider account first", required_inputs: ["idempotency_key"], effect_class: "CHAT" });
      }
      return out;
    };
    return { axis, actions, attention, adjust };
  }

  /** Rules of the bound profile: from the last capability read when it lists it, else the policy on the binding's facts. */
  private rulesFor(memo: CapabilityRead | null, modelProfileRef: string, runtimeLabel: "TEST_ADAPTER" | "REAL_PROVIDER"): EgressClassRules {
    const entry = memo?.profiles.find((item) => item.profile.model_profile_ref === modelProfileRef);
    return entry ? entry.rules : this.capabilities.policy.rulesFor({ model_profile_ref: modelProfileRef, runtime_label: runtimeLabel, billing_mode: "UNKNOWN" });
  }
}
