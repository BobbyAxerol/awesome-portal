/**
 * S8-B1 · the provider hooks the gateway calls under
 * `FEATURE_AI_NATIVE_PROVIDER` (DX-236…DX-239, DX-242); with the flag off
 * (or the token unbound) the gateway runs the S7 path byte for byte.
 *
 * - `prepare` (in the turn worker, before `startTurn` / `resumeTurn` / a
 *   continuation): the actor's capability read, the profile (an existing
 *   binding's, else the DX-236 order), one append-only binding row per
 *   attempt (system unit; its id becomes `actor_context_ref`), then the
 *   egress check of the stored plan's classes: unknown block → refused,
 *   DENIED → `EGRESS_POLICY_DENIED`, a CONSENT_REQUIRED class without a valid
 *   consent → `EGRESS_CONSENT_REQUIRED` (WAIT_USER). Continuations and
 *   resumes also re-check membership; a loss there asks the gateway to
 *   cancel the model turn (POLICY) and submit nothing (HF-V1-15, H:647).
 * - `checkTool` (before a tool runs): the tool's class must be admitted for
 *   the bound profile; otherwise the gateway answers DENIED with no
 *   execution, no receipt and no exposure row, and the model continues.
 * - `observe`: `AUTH_REVOKED` and a new capability revision drop the actor's
 *   cached capability read.
 *
 * What it never does: fall back to another profile, connection or account;
 * infer consent from an approval, a preference or a capability; hold a
 * PortalUser (every read is scope-only); or call the bridge besides the
 * bounded capability read.
 */

import { Inject, Injectable } from "@nestjs/common";

import type { BridgeEvent, BridgeModelProfileV1, Capabilities } from "../bridge/contract";
import { AiNativeClock } from "../clock";
import { newAiNativeId } from "../ids";
import type { AiNativeEgressClass } from "../session.contract";
import type { AttemptRow, SessionRow } from "../session.store";
import { AiNativeCapabilityService, type CapabilityRead } from "./capability.service";
import { classesOfPlan, toolEgressClass } from "./egress-classes";
import { evaluateEgress, type EgressClassRules } from "./egress";
import { AI_NATIVE_PROVIDER_STORE } from "./provider.tokens";
import { consentValid, PROVIDER_CONSENT_SCAN_LIMIT, type AiNativeProviderStore, type AiNativeProviderTx, type EgressConsentRow, type ProviderBindingRow } from "./provider.store";

/** The failure payload the gateway records (the public `turn.failed` codes, DX-242). */
export interface ProviderFailure {
  code: "PROVIDER_UNAVAILABLE" | "CAPABILITY_UNSUPPORTED" | "PROVIDER_CONTRACT_INCOMPATIBLE" | "PROVIDER_PROFILE_UNAVAILABLE"
    | "EGRESS_CONSENT_REQUIRED" | "EGRESS_POLICY_DENIED" | "EGRESS_CLASS_UNKNOWN";
  retryable: boolean;
  consumer_action: "WAIT_USER" | "NONE";
  side_effect_state: "NONE_DISPATCHED";
  retry_after_seconds: null;
  message_safe: string;
}

export type PreparePhase = "START" | "RECOVER" | "CONTINUE";

export interface PreparedProvider {
  ok: true;
  capabilities: Capabilities;
  profile: BridgeModelProfileV1;
  binding: ProviderBindingRow;
  rules: EgressClassRules;
}

export type PrepareOutcome =
  | PreparedProvider
  /** `cancel`: a continuation lost its membership or consent; the gateway cancels the model turn (POLICY) and submits nothing. */
  | { ok: false; failure: ProviderFailure; cancel: false }
  | { ok: false; cancel: true; reason: "MEMBERSHIP_REVOKED" | "EGRESS_CONSENT_REQUIRED" | "EGRESS_POLICY_DENIED" | "EGRESS_CLASS_UNKNOWN" | "PROVIDER_PROFILE_UNAVAILABLE" };

export type ToolEgressVerdict =
  | { ok: true }
  | { ok: false; code: "EGRESS_CONSENT_REQUIRED" | "EGRESS_POLICY_DENIED" | "EGRESS_CLASS_UNKNOWN"; dataClass: AiNativeEgressClass | null; message_safe: string };

export interface ProviderAttemptScope {
  session: SessionRow;
  attempt: AttemptRow;
}

const fail = (code: ProviderFailure["code"], message: string, waitUser = false): ProviderFailure => ({
  code, retryable: false, consumer_action: waitUser ? "WAIT_USER" : "NONE", side_effect_state: "NONE_DISPATCHED", retry_after_seconds: null, message_safe: message,
});

/** Valid consents of (actor, workspace, profile) under the current digest, newest first (bounded). */
export async function validConsentsOf(tx: AiNativeProviderTx, workspaceId: string, actorUserId: string, modelProfileRef: string, digest: string): Promise<EgressConsentRow[]> {
  const rows = (await tx.listConsents(workspaceId, actorUserId, null, PROVIDER_CONSENT_SCAN_LIMIT)).filter((row) => row.model_profile_ref === modelProfileRef);
  const revoked = new Set((await tx.revocationsOf(rows.map((row) => row.consent_id))).map((row) => row.consent_id));
  return rows.filter((row) => consentValid(row, revoked.has(row.consent_id), digest));
}

/** The consent ids that cover `needed` (newest first) and the classes they cover. */
export function coverage(consents: readonly EgressConsentRow[], needed: ReadonlySet<AiNativeEgressClass>): { ids: string[]; classes: Set<AiNativeEgressClass> } {
  const ids: string[] = [];
  const classes = new Set<AiNativeEgressClass>();
  for (const consent of consents) {
    const adds = consent.classes.filter((name) => needed.has(name) && !classes.has(name));
    if (adds.length === 0) continue;
    ids.push(consent.consent_id);
    for (const name of adds) classes.add(name);
    if (ids.length >= 16) break;
  }
  return { ids, classes };
}

@Injectable()
export class AiNativeProviderGateway {
  constructor(
    @Inject(AiNativeCapabilityService) readonly capabilities: AiNativeCapabilityService,
    @Inject(AI_NATIVE_PROVIDER_STORE) private readonly store: AiNativeProviderStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
  ) {}

  enabled(): boolean {
    return this.capabilities.enabled();
  }

  /** Selection + binding + egress before any byte leaves (DX-236, DX-237, DX-239 a / c). */
  async prepare(scope: ProviderAttemptScope, phase: PreparePhase): Promise<PrepareOutcome> {
    const { session, attempt } = scope;
    const cancel = (reason: Extract<PrepareOutcome, { cancel: true }>["reason"]): PrepareOutcome => ({ ok: false, cancel: true, reason });
    if (phase !== "START") {
      const member = await this.store.withSystem((unit) => unit.session.isMember(session.workspace_id, session.owner_user_id));
      if (!member) return cancel("MEMBERSHIP_REVOKED");
    }
    const read = await this.capabilities.read(session.workspace_id, session.owner_user_id);
    const absent = this.absenceFailure(read);
    if (absent) return phase === "CONTINUE" ? cancel("PROVIDER_PROFILE_UNAVAILABLE") : { ok: false, failure: absent, cancel: false };
    const digest = this.capabilities.policy.digest;
    return this.store.withSystem(async (unit) => {
      const existing = await unit.provider.bindingOfAttempt(attempt.attempt_id);
      let entry = existing ? read.profiles.find((item) => item.admitted && item.profile.model_profile_ref === existing.model_profile_ref) ?? null : null;
      let source: ProviderBindingRow["selection_source"] | null = existing?.selection_source ?? null;
      if (existing && !entry) {
        // A bound profile that is not admitted any more: no continuation or resume on another profile (H:592, HF-V1-16).
        return phase === "CONTINUE" ? cancel("PROVIDER_PROFILE_UNAVAILABLE")
          : { ok: false, cancel: false, failure: fail("PROVIDER_PROFILE_UNAVAILABLE", "The AI provider profile of this attempt is not available any more; nothing was sent.", true) };
      }
      if (!existing) {
        const preference = await unit.provider.latestPreference(session.session_id);
        const selection = this.capabilities.select(read, preference?.model_profile_ref ?? null);
        if (!selection.ok) {
          return { ok: false, cancel: false, failure: selection.code === "PROVIDER_PROFILE_UNAVAILABLE"
            ? fail("PROVIDER_PROFILE_UNAVAILABLE", "The chosen AI provider profile is not available; nothing was sent and no other profile was used.", true)
            : fail("CAPABILITY_UNSUPPORTED", "No enabled model profile is available; nothing was sent.") };
        }
        entry = selection.entry;
        source = selection.source;
      }
      const profile = entry!.profile;
      const plan = classesOfPlan(attempt.context_plan);
      const needed = new Set(plan.classes.filter((name) => entry!.rules[name] === "CONSENT_REQUIRED"));
      const consents = needed.size > 0 ? await validConsentsOf(unit.provider, session.workspace_id, session.owner_user_id, profile.model_profile_ref, digest) : [];
      const covered = coverage(consents, needed);
      const binding: ProviderBindingRow = existing ?? {
        binding_id: newAiNativeId("acx"),
        attempt_id: attempt.attempt_id,
        session_id: session.session_id,
        workspace_id: session.workspace_id,
        actor_user_id: session.owner_user_id,
        connection_owner: entry!.connection!.connection_owner,
        model_profile_ref: profile.model_profile_ref,
        runtime_label: profile.runtime_label === "REAL_PROVIDER" ? "REAL_PROVIDER" : "TEST_ADAPTER",
        capability_revision: read.capabilities!.capability_revision,
        policy_revision: read.capabilities!.policy_revision,
        contract_version: read.capabilities!.contract.contract_version,
        egress_policy_digest: digest,
        consent_ids: covered.ids,
        selection_source: source!,
        created_at_utc_ms: this.clock.now(),
      };
      if (!existing) await unit.provider.insertBinding(binding);
      if (plan.unknown.length > 0) {
        return phase === "CONTINUE" ? cancel("EGRESS_CLASS_UNKNOWN")
          : { ok: false, cancel: false, failure: fail("EGRESS_CLASS_UNKNOWN", "Part of the context has no egress class; nothing was sent.") };
      }
      const verdict = evaluateEgress(entry!.rules, plan.classes, covered.classes);
      if (verdict.denied.length > 0) {
        return phase === "CONTINUE" ? cancel("EGRESS_POLICY_DENIED")
          : { ok: false, cancel: false, failure: fail("EGRESS_POLICY_DENIED", `The egress policy does not allow ${verdict.denied.join(", ")} for this provider; nothing was sent.`) };
      }
      if (verdict.missing.length > 0) {
        return phase === "CONTINUE" ? cancel("EGRESS_CONSENT_REQUIRED")
          : { ok: false, cancel: false, failure: fail("EGRESS_CONSENT_REQUIRED", `Allow ${verdict.missing.join(", ")} for this provider to continue; nothing was sent.`, true) };
      }
      const connection = entry!.connection!;
      return { ok: true, capabilities: { ...read.capabilities!, connections: [connection] }, profile, binding, rules: entry!.rules };
    });
  }

  /** DX-239 b: the tool's class must be admitted for the bound profile before it runs. */
  async checkTool(binding: ProviderBindingRow, rules: EgressClassRules, toolName: string): Promise<ToolEgressVerdict> {
    const dataClass = toolEgressClass(toolName);
    if (dataClass === null) return { ok: false, code: "EGRESS_CLASS_UNKNOWN", dataClass: null, message_safe: "This tool has no egress class; nothing was dispatched." };
    const rule = rules[dataClass];
    if (rule === "ALLOWED") return { ok: true };
    if (rule === "DENIED") return { ok: false, code: "EGRESS_POLICY_DENIED", dataClass, message_safe: `The egress policy does not allow ${dataClass} for this provider; nothing was dispatched.` };
    const consents = await this.store.withSystem((unit) => validConsentsOf(unit.provider, binding.workspace_id, binding.actor_user_id, binding.model_profile_ref, this.capabilities.policy.digest));
    if (consents.some((row) => row.classes.includes(dataClass))) return { ok: true };
    return { ok: false, code: "EGRESS_CONSENT_REQUIRED", dataClass, message_safe: `Allow ${dataClass} for this provider to use this tool; nothing was dispatched.` };
  }

  /** `AUTH_REVOKED` or a capability revision other than the bound one drops the actor's cached capability read. */
  observe(session: SessionRow, event: BridgeEvent, binding: ProviderBindingRow | null): void {
    if (event.type === "turn.failed" && event.payload.error.code === "AUTH_REVOKED") this.capabilities.invalidate(session.owner_user_id);
    if (event.type === "turn.started" && binding && event.payload.capability_revision !== binding.capability_revision) this.capabilities.invalidate(session.owner_user_id);
  }

  private absenceFailure(read: CapabilityRead): ProviderFailure | null {
    switch (read.absence) {
      case null:
        return null;
      case "PROVIDER_CONTRACT_INCOMPATIBLE":
        return fail("PROVIDER_CONTRACT_INCOMPATIBLE", "The AI provider speaks another bridge contract version; nothing was sent.");
      case "CAPABILITY_REFUSED":
        return fail("CAPABILITY_UNSUPPORTED", "The AI provider's capabilities were refused by policy; nothing was sent.");
      case "PROVIDER_NOT_CONNECTED":
        return fail("PROVIDER_UNAVAILABLE", "No AI provider connection is connected; nothing was sent.");
      default:
        return fail("PROVIDER_UNAVAILABLE", "No AI provider is connected for this workspace; nothing was sent.");
    }
  }
}
