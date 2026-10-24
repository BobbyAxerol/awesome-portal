/**
 * S8 usage v2 contract (DX-246…DX-248; schemas owned by S8-B1, semantics by
 * S8-D1): receipt facts (migration 156 row shape), the pricing snapshot file
 * format Bobby configures, the actor usage summary of route S8-6 and its
 * per-operation schemas. The cost, metric, attempt provider and receipt facts
 * projections are declared in `session.contract.ts` (the usage summary
 * carries them) and re-exported here.
 *
 * What these shapes never do: hold a float, a percentage or an example
 * price; turn an unknown counter or a subscription into 0 (UNKNOWN /
 * SUBSCRIPTION_QUOTA_NOT_PRICED); or sum receipt replays.
 */

import { z } from "zod";

import {
  AiNativeDecimalAmountSchema,
  AiNativeRefSchema,
  AiNativeUsageAvailabilitySchema,
  AiNativeUsageCostSchema,
  AiNativeUsageCountersSchema,
  AiNativeUsageIdSchema,
  AiNativeUsageMetricsSchema,
  AiNativeWorkspaceIdSchema,
} from "../session.contract";

export {
  AiNativeAttemptProviderSchema,
  AiNativeCostReasonSchema,
  AiNativeDecimalAmountSchema,
  AiNativeReceiptFactsSchema,
  AiNativeUsageCostSchema,
  AiNativeUsageMetricSchema,
  AiNativeUsageMetricsSchema,
} from "../session.contract";
export type {
  AiNativeAttemptProvider,
  AiNativeCostReason,
  AiNativeReceiptFacts,
  AiNativeUsageCost,
  AiNativeUsageMetric,
  AiNativeUsageMetrics,
} from "../session.contract";

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const UtcMsSchema = z.number().int().nonnegative().max(MAX_SAFE);
const CountSchema = z.number().int().nonnegative().max(MAX_SAFE);
const UsageBasisSchema = z.enum(["REPORTED", "DERIVED", "CONFIRMED_ABSENT", "UNKNOWN"]);

/** DX-246: one `usage_receipt_facts` row per inserted receipt (migration 156, D1); a replay writes nothing. */
export const AiNativeReceiptFactsRowSchema = z.object({
  usage_id: AiNativeUsageIdSchema,
  model_profile_ref: AiNativeRefSchema,
  mapping_version: AiNativeRefSchema,
  usage_schema_ref: AiNativeRefSchema,
  receipt_availability: z.enum(["REPORTED", "PARTIAL", "NOT_REPORTED", "ESTIMATED"]),
  cache_outcome: z.enum(["NO_CACHE_SUPPORT", "USAGE_NOT_REPORTED", "COLD_WRITE", "PARTIAL_READ", "WARM_READ", "CACHE_OPTION_REJECTED", "NO_READ_NO_WRITE", "UNKNOWN"]),
  category_basis: z.object({ ordinary_input: UsageBasisSchema, cache_read: UsageBasisSchema, cache_write: UsageBasisSchema, output: UsageBasisSchema }).strict(),
  cache_write_buckets: z.array(z.object({ bucket_ref: AiNativeRefSchema, tokens: CountSchema }).strict()).max(16),
  reasoning_tokens_in_output: CountSchema.nullable(),
  cost_state: z.enum(["UNKNOWN", "SUBSCRIPTION_QUOTA_NOT_PRICED", "PRICEABLE_BY_SNAPSHOT"]),
  pricing_ref: AiNativeRefSchema.nullable(),
  created_at_utc_ms: UtcMsSchema,
}).strict();

/**
 * DX-247 (CI-08, Q-22): the pricing snapshot file at
 * `AI_NATIVE_PRICING_SNAPSHOT_PATH`; prices per million tokens as decimal
 * strings. Absent or unreadable → every cost UNKNOWN PRICING_NOT_CONFIGURED.
 */
export const AiNativePricingSnapshotSchema = z.object({
  schema_version: z.literal("ai_native.pricing_snapshot.v1"),
  pricing_ref: AiNativeRefSchema,
  version: AiNativeRefSchema,
  effective_from_utc_ms: UtcMsSchema,
  currency: z.string().regex(/^[A-Z]{3}$/),
  scale: z.number().int().min(0).max(18),
  per_million: z.object({
    uncached_input: AiNativeDecimalAmountSchema,
    cache_read: AiNativeDecimalAmountSchema,
    cache_write_buckets: z.record(AiNativeRefSchema, AiNativeDecimalAmountSchema),
    cache_write_default: AiNativeDecimalAmountSchema.nullable(),
    output: AiNativeDecimalAmountSchema,
  }).strict(),
}).strict();

/** S8-6 (DX-248): the actor's own sessions in one workspace within the window (≤ 200 sessions, `complete` false beyond). */
export const AiNativeActorUsageSummarySchema = z.object({
  schema_version: z.literal("ai_native.actor_usage.v1"),
  workspace_id: AiNativeWorkspaceIdSchema,
  from_utc_ms: UtcMsSchema,
  to_utc_ms: UtcMsSchema,
  sessions: z.number().int().nonnegative().max(200),
  availability: AiNativeUsageAvailabilitySchema,
  counters: AiNativeUsageCountersSchema,
  cost: AiNativeUsageCostSchema,
  metrics: AiNativeUsageMetricsSchema,
  complete: z.boolean(),
  as_of_utc_ms: UtcMsSchema,
}).strict();

/** S8-6 `GET usage/actor?workspace_id&from_utc_ms`. */
export const AiNativeActorUsageGetV1RequestSchema = z.object({
  workspace_id: AiNativeWorkspaceIdSchema,
  from_utc_ms: z.coerce.number().int().nonnegative().max(MAX_SAFE).optional(),
}).strict();
export const AiNativeActorUsageGetV1ResponseSchema = AiNativeActorUsageSummarySchema;

/**
 * S11-B4 (BR-101, A: §8): usage totals by the capability the codebase already
 * has. `WORKSPACE` is answered only to an actor holding the existing Portal
 * ADMIN role (the cross-user predicate of `mayActivateResearchAlpha` /
 * `mayCancelAs`); anyone else asking for it gets their own sessions with
 * `scope_reason: WORKSPACE_TOTALS_NOT_PERMITTED`. No new aggregate permission.
 */
export const AiNativeUsageTotalsSchema = z.object({
  schema_version: z.literal("ai_native.usage_totals.v1"),
  workspace_id: AiNativeWorkspaceIdSchema,
  scope_requested: z.enum(["ACTOR", "WORKSPACE"]),
  scope_applied: z.enum(["ACTOR", "WORKSPACE"]),
  scope_reason: z.enum(["WORKSPACE_TOTALS_NOT_PERMITTED"]).nullable(),
  from_utc_ms: UtcMsSchema,
  to_utc_ms: UtcMsSchema,
  sessions: z.number().int().nonnegative().max(200),
  /** Distinct session owners counted (1 or 0 for ACTOR). */
  actors: z.number().int().nonnegative().max(200),
  availability: AiNativeUsageAvailabilitySchema,
  counters: AiNativeUsageCountersSchema,
  cost: AiNativeUsageCostSchema,
  metrics: AiNativeUsageMetricsSchema,
  complete: z.boolean(),
  as_of_utc_ms: UtcMsSchema,
}).strict().superRefine((value, context) => {
  if ((value.scope_reason !== null) !== (value.scope_requested === "WORKSPACE" && value.scope_applied === "ACTOR")) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["scope_reason"], message: "a reason exactly when a workspace request is answered with the actor's own totals" });
  }
});

/** S11-B4 (BR-101) `GET usage/totals?workspace_id&from_utc_ms&scope`. */
export const AiNativeUsageTotalsGetV1RequestSchema = z.object({
  workspace_id: AiNativeWorkspaceIdSchema,
  from_utc_ms: z.coerce.number().int().nonnegative().max(MAX_SAFE).optional(),
  scope: z.enum(["ACTOR", "WORKSPACE"]).default("ACTOR"),
}).strict();
export const AiNativeUsageTotalsGetV1ResponseSchema = AiNativeUsageTotalsSchema;
export type AiNativeUsageTotals = z.infer<typeof AiNativeUsageTotalsSchema>;

export type AiNativeReceiptFactsRow = z.infer<typeof AiNativeReceiptFactsRowSchema>;
export type AiNativePricingSnapshot = z.infer<typeof AiNativePricingSnapshotSchema>;
export type AiNativeActorUsageSummary = z.infer<typeof AiNativeActorUsageSummarySchema>;
