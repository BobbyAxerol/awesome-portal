/**
 * S7 capsule export contract (S7_COMMON DX-220; schemas owned by S7-B1, the
 * service by S7-B2): a refs-only manifest of a research scope exported to the
 * workspace (`WORKSPACE_DOWNLOAD`), its receipt and the per-operation schemas
 * of routes S7-7 / S7-8. The zod schemas mirror the openapi components of
 * `ai-native-session.openapi.json` one to one.
 *
 * What these shapes never do: carry a text body, a metric value, source
 * bytes or bars (refs, ids, states and digests only), name a provider or an
 * external recipient as a reachable target (any target other than
 * WORKSPACE_DOWNLOAD is refused 409 `CAPSULE_TARGET_NOT_ENABLED`, BR-83), or
 * claim an egress other than NONE.
 */

import { z } from "zod";

import {
  AiNativeAlphaIdSchema,
  AiNativeCapsuleIdSchema,
  AiNativeDigestSchema,
  AiNativeExperimentIdSchema,
  AiNativeIdempotencyKeySchema,
  AiNativePlanRevisionIdSchema,
  AiNativeQuantbtRunIdSchema,
  AiNativeReadLaneSchema,
  AiNativeSessionIdSchema,
} from "../session.contract";

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const UtcMsSchema = z.number().int().nonnegative().max(MAX_SAFE);
const CountSchema = z.number().int().nonnegative().max(1_000_000);
const RecordIdSchema = z.string().length(24).regex(/^(obs|asm|dcn)_[a-z2-7]{20}$/);

/** DX-220 [SUY RA]: the targets a request may name; only WORKSPACE_DOWNLOAD is enabled in S7. */
export const AiNativeCapsuleTargetSchema = z.enum(["WORKSPACE_DOWNLOAD", "PROVIDER", "EXTERNAL_RECIPIENT"]);
/** DX-220: why a ref was left out of a manifest (counted, never listed with its body). */
export const AiNativeCapsuleRedactionReasonSchema = z.enum(["NOT_READABLE", "RETRACTED", "OTHER_WORKSPACE", "LIMIT_EXCEEDED"]);

export const AiNativeCapsuleExportRequestSchema = z.object({
  session_id: AiNativeSessionIdSchema,
  selection: z.object({
    alpha_id: AiNativeAlphaIdSchema,
    experiment_ids: z.array(AiNativeExperimentIdSchema).max(4),
    run_ids: z.array(AiNativeQuantbtRunIdSchema).max(9),
    record_ids: z.array(RecordIdSchema).max(32),
    include_decisions: z.boolean(),
  }).strict(),
  target: AiNativeCapsuleTargetSchema,
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeCapsuleManifestSchema = z.object({
  schema_version: z.literal("ai_native.capsule_manifest.v1"),
  capsule_id: AiNativeCapsuleIdSchema,
  session_id: AiNativeSessionIdSchema,
  alpha_id: AiNativeAlphaIdSchema,
  refs: z.array(z.object({
    kind: z.enum(["OBSERVATION", "ASSESSMENT", "DECISION", "EXPERIMENT", "PLAN_REVISION", "RUN", "ALPHA_VERSION", "WORKSPACE_DRAFT"]),
    id: z.string().min(1).max(200),
    state: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/).nullable(),
    body_digest: AiNativeDigestSchema.nullable(),
  }).strict()).max(256),
  source_refs: z.array(z.object({ ref: z.string().min(1).max(200), digest: AiNativeDigestSchema }).strict()).max(16),
  protocol_kinds: z.array(z.enum(["FIXED_WINDOW_PROBE", "FIXED_WINDOW_BATCH"])).max(2),
  evidence_scope: z.array(z.object({
    run_id: AiNativeQuantbtRunIdSchema,
    lane: AiNativeReadLaneSchema.nullable(),
    revision: z.string().min(1).max(200).nullable(),
  }).strict()).max(9),
  plan_revisions: z.array(z.object({
    plan_revision_id: AiNativePlanRevisionIdSchema,
    requested_spec_digests: z.array(z.string().regex(/^[0-9a-f]{64}$/)).max(9),
  }).strict()).max(8),
  limit_codes: z.array(z.string().regex(/^[A-Z][A-Z0-9_]{2,159}$/)).max(12),
  exposure_policy_counts: z.object({ exposed: CountSchema, requires_review: CountSchema }).strict(),
  redactions: z.object({
    count: CountSchema,
    by_reason: z.object({ NOT_READABLE: CountSchema, RETRACTED: CountSchema, OTHER_WORKSPACE: CountSchema, LIMIT_EXCEEDED: CountSchema }).strict(),
  }).strict(),
  manifest_digest: AiNativeDigestSchema,
  created_at_utc_ms: UtcMsSchema,
}).strict();

export const AiNativeCapsuleExportReceiptSchema = z.object({
  schema_version: z.literal("ai_native.capsule_export.v1"),
  capsule_id: AiNativeCapsuleIdSchema,
  manifest_digest: AiNativeDigestSchema,
  ref_count: CountSchema,
  redacted_count: CountSchema,
  target: z.literal("WORKSPACE_DOWNLOAD"),
  egress: z.object({ provider_egress: z.literal("NONE") }).strict(),
  actor_user_id: z.string().min(1).max(256),
  created_at_utc_ms: UtcMsSchema,
  replayed: z.boolean(),
}).strict();

/** S7-7 `POST /capsules/exports`. */
export const AiNativeCapsuleExportCreateV1RequestSchema = AiNativeCapsuleExportRequestSchema;
export const AiNativeCapsuleExportCreateV1ResponseSchema = AiNativeCapsuleExportReceiptSchema;
/** S7-8 `GET /capsules/exports/{capsuleId}` takes no query; creator only. */
export const AiNativeCapsuleExportGetV1RequestSchema = z.object({}).strict();
export const AiNativeCapsuleExportGetV1ResponseSchema = AiNativeCapsuleManifestSchema;

export type AiNativeCapsuleTarget = z.infer<typeof AiNativeCapsuleTargetSchema>;
export type AiNativeCapsuleRedactionReason = z.infer<typeof AiNativeCapsuleRedactionReasonSchema>;
export type AiNativeCapsuleExportRequest = z.infer<typeof AiNativeCapsuleExportRequestSchema>;
export type AiNativeCapsuleManifest = z.infer<typeof AiNativeCapsuleManifestSchema>;
export type AiNativeCapsuleExportReceipt = z.infer<typeof AiNativeCapsuleExportReceiptSchema>;
