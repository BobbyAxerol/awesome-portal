/**
 * S8-B1 · capability read and profile selection (DX-236).
 *
 * One `getCapabilities` per `(workspace_id, actor_user_id, egress_policy_digest)`
 * through the bound bridge (the validating boundary under the flag), with a
 * transient server-resolved actor context instead of `"default"`; cached
 * `AI_NATIVE_CAPABILITY_TTL_MS`, dropped by a new `capability_revision`,
 * `AUTH_REVOKED`, a consent or a preference change; never shared across
 * actors (HF-V1-14, HF-V1-20). A profile is admitted ⇔ a CONNECTED
 * connection with the same auth / billing mode ∧ `runtime_label ≠
 * NOT_ENABLED` ∧ a compatible contract ∧ the egress policy does not deny
 * CONVERSATION for it. Selection: session preference → deployment default →
 * the only admitted profile → the first admitted in bridge order (recorded
 * BRIDGE_ORDER). A preferred or default profile that is not admitted fails
 * `PROVIDER_PROFILE_UNAVAILABLE`: never another profile, connection or
 * account (HF-V1-16, UXB-T093, G:1200).
 *
 * What it never does: project a `connection_ref`; call the bridge inside a
 * snapshot GET (the axis reads `lastRead`, an in-process memo); answer 500
 * for a missing bridge (typed absence); or pass a PortalUser to the bridge.
 *
 * S11-C2 (F11-07, BR-100, BR-103): the cache is bounded
 * (`CAPABILITY_CACHE_MAX_ENTRIES`) and keyed by an explicit invalidation key
 * shared by every instance: the newest migration 164 row of (workspace,
 * actor). `invalidatePersisted` appends such a row for a server-side fact
 * (AUTH_REVOKED, another capability revision, a lost membership, a binding
 * whose actor is not its session owner), so a second instance drops its
 * entry at its next read instead of waiting out the TTL. With no provider
 * store bound the key is absent and the S8 per-instance cache stands. The
 * capability read's `connection_ref` comes from the optional
 * `AI_NATIVE_CONNECTION_RESOLVER` (an invalid handle → typed absence, no
 * bridge call), else `"default"`.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AI_NATIVE_BRIDGE } from "../ai-native.tokens";
import type { AgentBridgePort, BridgeConnectionV1, BridgeModelProfileV1, Capabilities } from "../bridge/contract";
import { BRIDGE_REF_PATTERN } from "../bridge/contract"; // S11-C2 (BR-103)
import { newAiNativeId } from "../ids"; // S11-C2 (F11-07)
import { AiNativeClock } from "../clock";
import { sha256Digest } from "../context/canonical";
import type { AiNativeProviderSelectionSource } from "../session.contract";
import { AiNativeActorContextService } from "./actor-context";
import { EgressPolicy, egressAdmitsConversation, type EgressClassRules } from "./egress";
import type {
  AiNativeCapabilityAbsence,
  AiNativeProfileNotAdmittedReason,
  AiNativeProviderCapabilities,
} from "./provider.contract";
import { contractCompatibility, ProviderCapabilityError, ValidatingBridge } from "./validating-bridge";
// S11-C2 (F11-07, BR-100, BR-103): the shared invalidation key and the optional connection resolver.
import { AI_NATIVE_CONNECTION_RESOLVER, AI_NATIVE_PROVIDER_STORE } from "./provider.tokens";
import type { AiNativeProviderStore, ProviderCacheInvalidationReason } from "./provider.store";

/** S11-C2 (BR-103, proposed CI-14): resolves the actor's own connection handle before any binding exists; null = keep "default". */
export interface AiNativeConnectionResolver {
  connectionRefFor(scope: { workspaceId: string; actorUserId: string }): Promise<string | null>;
}

/** S11-C2 (BR-103): the handle a capability read sends when no resolver answers (S8-B1 DX-3). */
export const CAPABILITY_DEFAULT_CONNECTION_REF = "default";
/** S11-C2 (F11-07): the most cached reads one instance keeps (oldest dropped first). */
export const CAPABILITY_CACHE_MAX_ENTRIES = 1_024;

/** S11-C2 (F11-07): where an invalidation came from (the session / attempt it was observed on, when any). */
export interface CapabilityInvalidationScope {
  workspaceId: string;
  actorUserId: string;
  sessionId?: string | null;
  attemptId?: string | null;
}

export type ProviderCapabilityConfig = Pick<ControlApiConfig,
  "FEATURE_AI_NATIVE_PROVIDER" | "AI_NATIVE_EGRESS_POLICY" | "AI_NATIVE_DEFAULT_MODEL_PROFILE" | "AI_NATIVE_CAPABILITY_TTL_MS">
  & Partial<Pick<ControlApiConfig, "AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY">>; // A3-W3B (QF-SH-33)

export interface CapabilityProfile {
  profile: BridgeModelProfileV1;
  connection: BridgeConnectionV1 | null;
  admitted: boolean;
  reason: AiNativeProfileNotAdmittedReason | null;
  rules: EgressClassRules;
}

export interface CapabilityRead {
  workspaceId: string;
  actorUserId: string;
  source: "BRIDGE" | "NONE";
  absence: AiNativeCapabilityAbsence | null;
  capabilities: Capabilities | null;
  contract: (Capabilities["contract"] & { compatible: boolean; incompatibility: string | null }) | null;
  bridgeVersion: string | null;
  profiles: CapabilityProfile[];
  egressPolicyDigest: string;
  asOfUtcMs: number;
}

export type ProfileSelection =
  | { ok: true; entry: CapabilityProfile; source: Exclude<AiNativeProviderSelectionSource, "NONE"> }
  | { ok: false; code: "PROVIDER_PROFILE_UNAVAILABLE"; preferred: string; source: "SESSION_PREFERENCE" | "DEPLOYMENT_DEFAULT" }
  | { ok: false; code: "NO_ADMITTED_PROFILE" };

export const OPTIONAL_INTEGRATIONS = Object.freeze(["PORTAL_MCP", "EXTERNAL_MARKET_MCP", "DELEGATED_RESEARCH", "SECONDARY_PROVIDER"] as const);

const DEFAULT_CONFIG: ProviderCapabilityConfig = {
  FEATURE_AI_NATIVE_PROVIDER: "false",
  AI_NATIVE_EGRESS_POLICY: "",
  AI_NATIVE_DEFAULT_MODEL_PROFILE: "",
  AI_NATIVE_CAPABILITY_TTL_MS: 60_000,
};

/** The session service's strong ETag grammar (`etagOf`), local to avoid an import cycle with the snapshot axis. */
export function providerEtag(kind: string, facts: unknown): string {
  return `"an-${kind}-${sha256Digest(facts).slice(7, 39)}"`;
}

const keyOf = (workspaceId: string, actorUserId: string, digest: string) => `${workspaceId}\u0000${actorUserId}\u0000${digest}`;

/**
 * S11-K3 (C-L5): the real profiles of a read that are connected and compatible but have no operator egress rule:
 * nothing may leave for them, so a send through them is refused at `prepare` (EGRESS_POLICY_DENIED, not configured).
 * The capability read already marks them not admitted (`EGRESS_NOT_ADMITTED`); this names them for the affordances.
 */
export function egressNotConfiguredProfiles(read: CapabilityRead, policy: EgressPolicy): string[] {
  return read.profiles
    .filter((entry) => !entry.admitted && entry.reason === "EGRESS_NOT_ADMITTED" && entry.profile.runtime_label === "REAL_PROVIDER" && !policy.configuredFor(entry.profile))
    .map((entry) => entry.profile.model_profile_ref);
}

/** S11-K3 (C-L5): the profile a send would need but whose egress is not configured (selection failed because of it), or null. */
export function sendBlockedByEgress(read: CapabilityRead, selection: ProfileSelection, policy: EgressPolicy): string | null {
  if (selection.ok || read.absence !== null) return null;
  const blocked = egressNotConfiguredProfiles(read, policy);
  if (selection.code === "PROVIDER_PROFILE_UNAVAILABLE") return blocked.includes(selection.preferred) ? selection.preferred : null;
  return blocked[0] ?? null;
}

@Injectable()
export class AiNativeCapabilityService {
  readonly policy: EgressPolicy;
  private readonly config: ProviderCapabilityConfig;
  private readonly cache = new Map<string, { read: CapabilityRead; expiresAt: number; /* S11-C2 */ invalidationKey: string | null | symbol }>();
  private readonly memo = new Map<string, CapabilityRead>();
  /** Bridge calls made (tests read it; a snapshot GET never adds one). */
  bridgeReads = 0;

  constructor(
    @Inject(AI_NATIVE_BRIDGE) private readonly bridge: AgentBridgePort,
    @Inject(AiNativeActorContextService) private readonly actorContexts: AiNativeActorContextService,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Optional() @Inject(CONTROL_API_CONFIG) config: ProviderCapabilityConfig | null = null,
    /* S11-C2 (F11-07, BR-100): the shared invalidation key; absent → the S8 per-instance cache. */
    @Optional() @Inject(AI_NATIVE_PROVIDER_STORE) private readonly store: AiNativeProviderStore | null = null,
    /* S11-C2 (BR-103): the actor's own connection handle; absent → "default". */
    @Optional() @Inject(AI_NATIVE_CONNECTION_RESOLVER) private readonly connections: AiNativeConnectionResolver | null = null,
  ) {
    this.config = config ?? DEFAULT_CONFIG;
    // A3-W3B (QF-SH-33): under TEST_ADAPTER the deployment policy is empty (boot) and the test hook's TEST_ADAPTER-only policy applies.
    this.policy = EgressPolicy.fromSetting(this.config.AI_NATIVE_EGRESS_POLICY || (this.config.AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY ?? ""));
  }

  enabled(): boolean {
    return this.config.FEATURE_AI_NATIVE_PROVIDER === "true";
  }

  /** The actor's capability read (cached per workspace, actor and policy digest). One bounded bridge call on a miss. */
  async read(workspaceId: string, actorUserId: string): Promise<CapabilityRead> {
    const key = keyOf(workspaceId, actorUserId, this.policy.digest);
    const now = this.clock.now();
    const invalidationKey = await this.invalidationKey(workspaceId, actorUserId); // S11-C2 (F11-07)
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > now && cached.invalidationKey === invalidationKey) return cached.read;
    const read = await this.fetch(workspaceId, actorUserId, now);
    this.cache.delete(key);
    if (this.cache.size >= CAPABILITY_CACHE_MAX_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { read, expiresAt: now + this.config.AI_NATIVE_CAPABILITY_TTL_MS, invalidationKey });
    this.memo.set(key, read);
    return read;
  }

  /**
   * S11-C2 (F11-07, BR-100): drop the actor's cached reads here and append one
   * invalidation row so every other instance drops its entry at its next read.
   * Best effort on the row: a failed append still drops the local entry and
   * never fails the caller (the TTL stays the upper bound).
   */
  async invalidatePersisted(scope: CapabilityInvalidationScope, reason: ProviderCacheInvalidationReason): Promise<void> {
    this.invalidate(scope.actorUserId, scope.workspaceId);
    const store = this.store;
    if (!store) return;
    await store.withSystem(async (unit) => {
      if (!unit.provider.insertCacheInvalidation) return;
      await unit.provider.insertCacheInvalidation({
        invalidation_id: newAiNativeId("pci"),
        workspace_id: scope.workspaceId,
        actor_user_id: scope.actorUserId,
        reason,
        session_id: scope.sessionId ?? null,
        attempt_id: scope.sessionId ? scope.attemptId ?? null : null,
        created_at_utc_ms: this.clock.now(),
      });
    }).catch(() => undefined);
  }

  /** S11-C2 (F11-07): the newest invalidation row id of (workspace, actor); null without a store or before any row. */
  private async invalidationKey(workspaceId: string, actorUserId: string): Promise<string | null | symbol> {
    const store = this.store;
    if (!store) return null;
    try {
      // S11-K3 (C-L6): the clock-free key (count + greatest id) when the store offers it; else the S11-C2 newest row id.
      const keyed = await store.withSystem((unit) => unit.provider.cacheInvalidationKey ? unit.provider.cacheInvalidationKey(workspaceId, actorUserId) : Promise.resolve(undefined));
      if (keyed !== undefined) return keyed;
      const row = await store.withSystem((unit) => unit.provider.latestCacheInvalidation ? unit.provider.latestCacheInvalidation(workspaceId, actorUserId) : Promise.resolve(null));
      return row?.invalidation_id ?? null;
    } catch {
      // No cache reuse on failure, even within one millisecond or after clock rollback.
      return Symbol("unreadable-provider-invalidation");
    }
  }

  /** The last read of this actor (any age), without a bridge call; null before the first read. */
  lastRead(workspaceId: string, actorUserId: string): CapabilityRead | null {
    return this.memo.get(keyOf(workspaceId, actorUserId, this.policy.digest)) ?? null;
  }

  /** Drop the actor's cached reads (AUTH_REVOKED, consent, preference, a new capability revision). The memo stays for the axis. */
  invalidate(actorUserId: string, workspaceId?: string): void {
    for (const key of [...this.cache.keys()]) {
      const [workspace, actor] = key.split("\u0000");
      if (actor === actorUserId && (workspaceId === undefined || workspace === workspaceId)) this.cache.delete(key);
    }
  }

  /** DX-236 selection order; a lost preference or default never falls back. */
  select(read: CapabilityRead, preferredProfileRef: string | null): ProfileSelection {
    const admitted = read.profiles.filter((entry) => entry.admitted);
    const named = preferredProfileRef ?? (this.config.AI_NATIVE_DEFAULT_MODEL_PROFILE || null);
    const namedSource = preferredProfileRef ? "SESSION_PREFERENCE" as const : "DEPLOYMENT_DEFAULT" as const;
    if (named !== null) {
      const entry = admitted.find((item) => item.profile.model_profile_ref === named);
      return entry ? { ok: true, entry, source: namedSource } : { ok: false, code: "PROVIDER_PROFILE_UNAVAILABLE", preferred: named, source: namedSource };
    }
    if (admitted.length === 1) return { ok: true, entry: admitted[0], source: "ONLY_ADMITTED" };
    if (admitted.length > 1) return { ok: true, entry: admitted[0], source: "BRIDGE_ORDER" };
    return { ok: false, code: "NO_ADMITTED_PROFILE" };
  }

  /** S8-1 projection: no `connection_ref`; reasons for every profile; optional integrations NOT_ENABLED. */
  project(read: CapabilityRead, preferredProfileRef: string | null): AiNativeProviderCapabilities {
    const selection = this.select(read, preferredProfileRef);
    const selected = selection.ok
      ? { model_profile_ref: selection.entry.profile.model_profile_ref, selection_source: selection.source }
      : selection.code === "PROVIDER_PROFILE_UNAVAILABLE"
        ? { model_profile_ref: selection.preferred, selection_source: selection.source }
        : { model_profile_ref: null, selection_source: "NONE" as const };
    const caps = read.capabilities;
    const body: Omit<AiNativeProviderCapabilities, "etag" | "as_of_utc_ms"> = {
      schema_version: "ai_native.provider_capabilities.v1",
      source: read.source,
      absence: read.absence,
      bridge_version: read.bridgeVersion,
      contract: read.contract
        ? {
          contract_version: read.contract.contract_version,
          supported_schema_versions: read.contract.supported_schema_versions.slice(0, 16),
          accepts_context_delivery_plan: read.contract.accepts_context_delivery_plan,
          exchange_loop_mode: read.contract.exchange_loop_mode,
          compatible: read.contract.compatible,
          incompatibility: read.contract.incompatibility,
        }
        : null,
      policy_revision: caps?.policy_revision ?? null,
      capability_revision: caps?.capability_revision ?? null,
      connections: (caps?.connections ?? []).slice(0, 8).map((connection, index) => ({
        index, state: connection.state, auth_mode: connection.auth_mode, billing_mode: connection.billing_mode, connection_owner: connection.connection_owner,
      })),
      profiles: read.profiles.slice(0, 16).map(({ profile, admitted, reason, rules }) => ({
        model_profile_ref: profile.model_profile_ref,
        provider: profile.provider,
        model: profile.model,
        transport: profile.transport,
        runtime_label: profile.runtime_label,
        auth_mode: profile.auth_mode,
        billing_mode: profile.billing_mode,
        connection_owner: profile.connection_owner,
        admitted,
        not_admitted_reason: reason,
        features: { ...profile.features },
        limits: { ...profile.limits },
        cache: { support: profile.cache.support, write_category: profile.cache.write_category, usage_reporting: profile.cache.usage_reporting, isolation_scope: profile.cache.isolation_scope },
        usage: { mapping_version: profile.usage.mapping_version, cost_reported: profile.usage.cost_reported },
        egress: { ...rules },
      })),
      built_in_tools_policy: caps ? { ...caps.built_in_tools_policy, auto_approved_tools: [] } : null,
      selected,
      egress_policy_digest: read.egressPolicyDigest,
      optional_integrations: OPTIONAL_INTEGRATIONS.map((id) => ({ id, state: "NOT_ENABLED" as const })),
    };
    return { ...body, as_of_utc_ms: read.asOfUtcMs, etag: providerEtag("prov", [read.workspaceId, read.actorUserId, body]) };
  }

  // ---------------------------------------------------------------- helpers

  private async fetch(workspaceId: string, actorUserId: string, now: number): Promise<CapabilityRead> {
    const base = { workspaceId, actorUserId, egressPolicyDigest: this.policy.digest, asOfUtcMs: now };
    let caps: Capabilities;
    // S11-C2 (BR-103): the actor's own handle when a resolver answers one; an invalid handle is a typed absence with no bridge call.
    const resolved = this.connections ? await this.connections.connectionRefFor({ workspaceId, actorUserId }).catch(() => null) : null;
    if (resolved !== null && !BRIDGE_REF_PATTERN.test(resolved)) {
      return { ...base, source: "NONE", absence: "PROVIDER_NOT_CONNECTED", capabilities: null, contract: null, bridgeVersion: null, profiles: [] };
    }
    const connectionRef = resolved ?? CAPABILITY_DEFAULT_CONNECTION_REF;
    try {
      this.bridgeReads += 1;
      caps = await this.actorContexts.withCapabilityContext(workspaceId, actorUserId,
        (actorContextRef) => this.bridge.getCapabilities({ connectionRef, actorContextRef }));
    } catch (error) {
      if (error instanceof ProviderCapabilityError) {
        const contract = error.contract ? { ...error.contract, ...contractCompatibility(error.contract) } : null;
        return { ...base, source: "BRIDGE", absence: error.absence, capabilities: null, contract, bridgeVersion: error.bridgeVersion, profiles: [] };
      }
      const origin = this.bridge instanceof ValidatingBridge ? this.bridge.origin : null;
      const absence: AiNativeCapabilityAbsence = origin === "ADAPTER_NOT_REGISTERED" ? "PROVIDER_ADAPTER_NOT_REGISTERED" : "BRIDGE_UNAVAILABLE";
      return { ...base, source: "NONE", absence, capabilities: null, contract: null, bridgeVersion: null, profiles: [] };
    }
    const compatibility = contractCompatibility(caps.contract);
    const profiles = caps.model_profiles.map((profile): CapabilityProfile => {
      const connection = caps.connections.find((item) => item.state === "CONNECTED" && item.auth_mode === profile.auth_mode && item.billing_mode === profile.billing_mode) ?? null;
      const rules = this.policy.rulesFor(profile);
      const reason: AiNativeProfileNotAdmittedReason | null = profile.runtime_label === "NOT_ENABLED"
        ? "RUNTIME_NOT_ENABLED"
        : connection === null
          ? "CONNECTION_NOT_CONNECTED"
          : !compatibility.compatible
            ? "CONTRACT_INCOMPATIBLE"
            : !egressAdmitsConversation(rules) ? "EGRESS_NOT_ADMITTED" : null;
      return { profile, connection, admitted: reason === null, reason, rules };
    });
    const connected = caps.connections.some((item) => item.state === "CONNECTED");
    return {
      ...base,
      source: "BRIDGE",
      absence: connected ? null : "PROVIDER_NOT_CONNECTED",
      capabilities: caps,
      contract: { ...caps.contract, ...compatibility },
      bridgeVersion: caps.bridge_version,
      profiles: connected ? profiles : profiles.map((entry) => entry.admitted ? { ...entry, admitted: false, reason: "CONNECTION_NOT_CONNECTED" } : entry),
    };
  }
}
