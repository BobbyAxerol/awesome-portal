/**
 * S8 provider contract (S8_COMMON §Frozen contract, DX-236…DX-241; schemas
 * owned by S8-B1): the sanitized capability read, the session provider
 * preference, egress consents and their page, the per-attempt provider
 * binding and the actor context an in-process adapter resolves, plus the
 * per-operation schemas of routes S8-1…S8-5. The zod schemas mirror the
 * openapi components of `ai-native-session.openapi.json` one to one; the
 * axis, class and selection enums live in `session.contract.ts` (the snapshot
 * carries them) and are re-exported here.
 *
 * What these shapes never do: carry a `connection_ref`, a secret, a token or
 * a provider payload; claim that a NOT_ENABLED profile is admitted or
 * connected; fill an unknown limit with 0; or let a consent be inferred from
 * an approval, a preference or a capability (a consent is its own row).
 */

import { z } from "zod";

import {
  AiNativeAttemptIdSchema,
  AiNativeDigestSchema,
  AiNativeEgressClassSchema,
  AiNativeEgressConsentIdSchema,
  AiNativeEgressRevocationIdSchema,
  AiNativeEgressRuleSchema,
  AiNativeIdempotencyKeySchema,
  AiNativeProviderBindingIdSchema,
  AiNativeProviderPreferenceIdSchema,
  AiNativeProviderSelectionSourceSchema,
  AiNativeRefSchema,
  AiNativeSessionIdSchema,
  AiNativeWorkspaceIdSchema,
} from "../session.contract";
import {
  BridgeAuthModeSchema,
  BridgeBillingModeSchema,
  BridgeBuiltInToolsPolicySchema,
  BridgeCacheIsolationSchema,
  BridgeCacheSupportSchema,
  BridgeCacheUsageReportingSchema,
  BridgeCacheWriteCategorySchema,
  BridgeConnectionOwnerSchema,
  BridgeConnectionStateSchema,
  BridgeFeaturesSchema,
  BridgeLimitsSchema,
  BridgeRuntimeLabelSchema,
} from "./bridge.schemas";

export {
  AiNativeEgressClassSchema,
  AiNativeEgressRuleSchema,
  AiNativeProviderAxisSchema,
  AiNativeProviderSelectionSourceSchema,
} from "../session.contract";
export type { AiNativeEgressClass, AiNativeEgressRule, AiNativeProviderAxis, AiNativeProviderSelectionSource } from "../session.contract";

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const UtcMsSchema = z.number().int().nonnegative().max(MAX_SAFE);
const ActorUserIdSchema = z.string().min(1).max(256);
const uniqueClasses = (items: readonly string[]) => new Set(items).size === items.length;

/** DX-236: why a capability read carries no admitted profile at all. */
export const AiNativeCapabilityAbsenceSchema = z.enum([
  "PROVIDER_NOT_CONNECTED",
  "PROVIDER_ADAPTER_NOT_REGISTERED",
  "BRIDGE_UNAVAILABLE",
  "PROVIDER_CONTRACT_INCOMPATIBLE",
  "CAPABILITY_REFUSED",
]);
/** DX-236: why one profile is not admitted (first that applies in this order). */
export const AiNativeProfileNotAdmittedReasonSchema = z.enum(["RUNTIME_NOT_ENABLED", "CONNECTION_NOT_CONNECTED", "CONTRACT_INCOMPATIBLE", "EGRESS_NOT_ADMITTED"]);
/** The rule of every class for one profile under the deployment policy (DX-238). */
export const AiNativeEgressClassRulesSchema = z.object(Object.fromEntries(AiNativeEgressClassSchema.options.map((name) => [name, AiNativeEgressRuleSchema])) as Record<z.infer<typeof AiNativeEgressClassSchema>, typeof AiNativeEgressRuleSchema>).strict();
/** DX-241 / G:1797: optional integrations are listed, never enabled, in S8. */
export const AiNativeOptionalIntegrationSchema = z.object({
  id: z.enum(["PORTAL_MCP", "EXTERNAL_MARKET_MCP", "DELEGATED_RESEARCH", "SECONDARY_PROVIDER"]),
  state: z.literal("NOT_ENABLED"),
}).strict();

export const AiNativeProviderProfileSchema = z.object({
  model_profile_ref: AiNativeRefSchema,
  provider: AiNativeRefSchema,
  model: AiNativeRefSchema,
  transport: AiNativeRefSchema,
  runtime_label: BridgeRuntimeLabelSchema,
  auth_mode: BridgeAuthModeSchema,
  billing_mode: BridgeBillingModeSchema,
  connection_owner: BridgeConnectionOwnerSchema,
  admitted: z.boolean(),
  not_admitted_reason: AiNativeProfileNotAdmittedReasonSchema.nullable(),
  features: BridgeFeaturesSchema,
  limits: BridgeLimitsSchema,
  cache: z.object({
    support: BridgeCacheSupportSchema,
    write_category: BridgeCacheWriteCategorySchema,
    usage_reporting: BridgeCacheUsageReportingSchema,
    isolation_scope: BridgeCacheIsolationSchema,
  }).strict(),
  usage: z.object({ mapping_version: AiNativeRefSchema, cost_reported: z.boolean() }).strict(),
  egress: AiNativeEgressClassRulesSchema,
}).strict().superRefine((value, context) => {
  if (value.admitted !== (value.not_admitted_reason === null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["not_admitted_reason"], message: "a reason exactly when not admitted" });
  }
  if (value.admitted && value.runtime_label === "NOT_ENABLED") {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["admitted"], message: "a NOT_ENABLED profile is never admitted" });
  }
});

/**
 * S8-1 (DX-236): the actor's sanitized capability read. `source NONE` with a
 * typed `absence` when no bridge answered; never a 500 for a missing bridge.
 * Connections are listed by index only (no `connection_ref`).
 */
export const AiNativeProviderCapabilitiesSchema = z.object({
  schema_version: z.literal("ai_native.provider_capabilities.v1"),
  source: z.enum(["BRIDGE", "NONE"]),
  absence: AiNativeCapabilityAbsenceSchema.nullable(),
  bridge_version: AiNativeRefSchema.nullable(),
  contract: z.object({
    contract_version: z.string().regex(/^[0-9]+\.[0-9]+\.[0-9]+(-[a-z0-9.]+)?$/),
    supported_schema_versions: z.array(AiNativeRefSchema).max(16),
    accepts_context_delivery_plan: z.boolean(),
    exchange_loop_mode: z.enum(["SDK_LOOP_WITH_GATEWAY_CALLBACK", "STEPWISE_CONTINUATION"]),
    compatible: z.boolean(),
    incompatibility: z.string().min(1).max(200).nullable(),
  }).strict().nullable(),
  policy_revision: AiNativeRefSchema.nullable(),
  capability_revision: AiNativeRefSchema.nullable(),
  connections: z.array(z.object({
    index: z.number().int().nonnegative().max(7),
    state: BridgeConnectionStateSchema,
    auth_mode: BridgeAuthModeSchema,
    billing_mode: BridgeBillingModeSchema,
    connection_owner: BridgeConnectionOwnerSchema,
  }).strict()).max(8),
  profiles: z.array(AiNativeProviderProfileSchema).max(16),
  built_in_tools_policy: BridgeBuiltInToolsPolicySchema.nullable(),
  selected: z.object({
    model_profile_ref: AiNativeRefSchema.nullable(),
    selection_source: AiNativeProviderSelectionSourceSchema,
  }).strict(),
  egress_policy_digest: AiNativeDigestSchema,
  optional_integrations: z.array(AiNativeOptionalIntegrationSchema).max(8),
  as_of_utc_ms: UtcMsSchema,
  etag: z.string().min(1).max(160),
}).strict().superRefine((value, context) => {
  if (value.source === "NONE" && (value.absence === null || value.contract !== null || value.profiles.length > 0)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["absence"], message: "source NONE carries an absence, no contract and no profile" });
  }
  if (value.absence !== null && value.profiles.some((profile) => profile.admitted)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["profiles"], message: "no profile is admitted while an absence is set" });
  }
});

/** S8-2 (DX-240): the session's provider preference; effective at the next attempt only. */
export const AiNativeProviderPreferenceRequestSchema = z.object({
  model_profile_ref: AiNativeRefSchema,
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeProviderPreferenceSchema = z.object({
  schema_version: z.literal("ai_native.provider_preference.v1"),
  preference_id: AiNativeProviderPreferenceIdSchema,
  session_id: AiNativeSessionIdSchema,
  model_profile_ref: AiNativeRefSchema,
  actor_user_id: ActorUserIdSchema,
  created_at_utc_ms: UtcMsSchema,
  replayed: z.boolean(),
}).strict();

/**
 * S8-3 (DX-239): consent per (actor, workspace, model profile, classes) under
 * the current policy digest. `egress_policy_digest` (optional, additive) is
 * the digest the card showed: a different current digest answers 409
 * `EGRESS_POLICY_CHANGED` (re-ask, Q-05).
 */
export const AiNativeEgressConsentRequestSchema = z.object({
  session_id: AiNativeSessionIdSchema,
  model_profile_ref: AiNativeRefSchema,
  classes: z.array(AiNativeEgressClassSchema).min(1).max(8).refine(uniqueClasses, "classes must not repeat"),
  egress_policy_digest: AiNativeDigestSchema.optional(),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

/** S8-4 (DX-239): revoke one's own consent; `session_id` (optional, additive) names the session whose snapshot is invalidated. */
export const AiNativeEgressConsentRevokeRequestSchema = z.object({
  reason: z.string().min(1).max(500).optional(),
  session_id: AiNativeSessionIdSchema.optional(),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeEgressConsentSchema = z.object({
  schema_version: z.literal("ai_native.egress_consent.v1"),
  consent_id: AiNativeEgressConsentIdSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  actor_user_id: ActorUserIdSchema,
  model_profile_ref: AiNativeRefSchema,
  classes: z.array(AiNativeEgressClassSchema).min(1).max(8),
  egress_policy_digest: AiNativeDigestSchema,
  created_at_utc_ms: UtcMsSchema,
  revoked: z.object({
    revocation_id: AiNativeEgressRevocationIdSchema,
    reason: z.string().min(1).max(500).nullable(),
    at_utc_ms: UtcMsSchema,
  }).strict().nullable(),
  /** Not revoked and recorded under the current policy digest (STALE otherwise, Q-05). */
  valid: z.boolean(),
  replayed: z.boolean().optional(),
}).strict();

/** S8-5: the actor's consents in the session's workspace, newest first. */
export const AiNativeEgressConsentPageSchema = z.object({
  schema_version: z.literal("ai_native.egress_consent_page.v1"),
  workspace_id: AiNativeWorkspaceIdSchema,
  egress_policy_digest: AiNativeDigestSchema,
  items: z.array(AiNativeEgressConsentSchema).max(50),
  next_cursor: z.string().min(1).max(2_048).nullable(),
  as_of_utc_ms: UtcMsSchema,
  etag: z.string().min(1).max(160),
}).strict();

/**
 * DX-237: one immutable row per attempt, written by the turn worker before
 * `startTurn` / `resumeTurn` / continuation. Its id is the request's
 * `actor_context_ref`. Internal (and the usage read's provider projection).
 */
export const AiNativeProviderBindingSchema = z.object({
  binding_id: AiNativeProviderBindingIdSchema,
  attempt_id: AiNativeAttemptIdSchema,
  session_id: AiNativeSessionIdSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  actor_user_id: ActorUserIdSchema,
  connection_owner: BridgeConnectionOwnerSchema,
  model_profile_ref: AiNativeRefSchema,
  runtime_label: z.enum(["TEST_ADAPTER", "REAL_PROVIDER"]),
  capability_revision: AiNativeRefSchema,
  policy_revision: AiNativeRefSchema,
  contract_version: z.string().regex(/^[0-9]+\.[0-9]+\.[0-9]+(-[a-z0-9.]+)?$/),
  egress_policy_digest: AiNativeDigestSchema,
  consent_ids: z.array(AiNativeEgressConsentIdSchema).max(16),
  selection_source: z.enum(["SESSION_PREFERENCE", "DEPLOYMENT_DEFAULT", "ONLY_ADMITTED", "BRIDGE_ORDER"]),
  created_at_utc_ms: UtcMsSchema,
}).strict();

/**
 * DX-237 (proposed CI-14): what `AI_NATIVE_ACTOR_CONTEXT.resolve(ref)` answers
 * an in-process adapter: scope only, no PortalUser. ATTEMPT = a binding
 * (`live` false once the attempt is terminal); CAPABILITY_READ = the transient
 * context of one capability read (live only during that call).
 */
export const AiNativeActorContextSchema = z.object({
  schema_version: z.literal("ai_native.actor_context.v1"),
  actor_context_ref: AiNativeRefSchema,
  kind: z.enum(["ATTEMPT", "CAPABILITY_READ"]),
  workspace_id: AiNativeWorkspaceIdSchema,
  actor_user_id: ActorUserIdSchema,
  attempt_id: AiNativeAttemptIdSchema.nullable(),
  model_profile_ref: AiNativeRefSchema.nullable(),
  live: z.boolean(),
}).strict();

/** S8-1 `GET provider/capabilities?session_id`. */
export const AiNativeProviderCapabilitiesGetV1RequestSchema = z.object({ session_id: AiNativeSessionIdSchema }).strict();
export const AiNativeProviderCapabilitiesGetV1ResponseSchema = AiNativeProviderCapabilitiesSchema;
/** S8-2 `POST sessions/{sessionId}/provider`. */
export const AiNativeSessionProviderSetV1RequestSchema = AiNativeProviderPreferenceRequestSchema;
export const AiNativeSessionProviderSetV1ResponseSchema = AiNativeProviderPreferenceSchema;
/** S8-3 `POST provider/consents`. */
export const AiNativeEgressConsentCreateV1RequestSchema = AiNativeEgressConsentRequestSchema;
export const AiNativeEgressConsentCreateV1ResponseSchema = AiNativeEgressConsentSchema;
/** S8-4 `POST provider/consents/{consentId}/revoke`. */
export const AiNativeEgressConsentRevokeV1RequestSchema = AiNativeEgressConsentRevokeRequestSchema;
export const AiNativeEgressConsentRevokeV1ResponseSchema = AiNativeEgressConsentSchema;
/** S8-5 `GET provider/consents?session_id&cursor`. */
export const AiNativeEgressConsentListV1RequestSchema = z.object({
  session_id: AiNativeSessionIdSchema,
  cursor: z.string().min(1).max(2_048).optional(),
}).strict();
export const AiNativeEgressConsentListV1ResponseSchema = AiNativeEgressConsentPageSchema;

export type AiNativeCapabilityAbsence = z.infer<typeof AiNativeCapabilityAbsenceSchema>;
export type AiNativeProfileNotAdmittedReason = z.infer<typeof AiNativeProfileNotAdmittedReasonSchema>;
export type AiNativeEgressClassRules = z.infer<typeof AiNativeEgressClassRulesSchema>;
export type AiNativeProviderProfile = z.infer<typeof AiNativeProviderProfileSchema>;
export type AiNativeProviderCapabilities = z.infer<typeof AiNativeProviderCapabilitiesSchema>;
export type AiNativeProviderPreferenceRequest = z.infer<typeof AiNativeProviderPreferenceRequestSchema>;
export type AiNativeProviderPreference = z.infer<typeof AiNativeProviderPreferenceSchema>;
export type AiNativeEgressConsentRequest = z.infer<typeof AiNativeEgressConsentRequestSchema>;
export type AiNativeEgressConsentRevokeRequest = z.infer<typeof AiNativeEgressConsentRevokeRequestSchema>;
export type AiNativeEgressConsent = z.infer<typeof AiNativeEgressConsentSchema>;
export type AiNativeEgressConsentPage = z.infer<typeof AiNativeEgressConsentPageSchema>;
export type AiNativeProviderBinding = z.infer<typeof AiNativeProviderBindingSchema>;
export type AiNativeActorContext = z.infer<typeof AiNativeActorContextSchema>;
