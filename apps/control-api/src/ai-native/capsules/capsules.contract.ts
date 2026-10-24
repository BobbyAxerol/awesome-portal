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
  AiNativeActionAffordanceSchema, // S11-B4 (BR-116)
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

// ---------------------------------------------------------------- S11-B4 · list, selection, import (BR-116, BR-83)

/** S11-B4 (BR-116): server limits of a capsule selection (the export request's own zod bounds). */
export const AI_NATIVE_CAPSULE_SELECTION_LIMITS = Object.freeze({ records: 32, runs: 9, experiments: 4 });
/** S11-B4 (BR-116): capsules per list page (newest first). */
export const AI_NATIVE_CAPSULE_LIST_PAGE = 20;

export const AiNativeCapsuleImportIdSchema = z.string().length(24).regex(/^cim_[a-z2-7]{20}$/);
/** S11-B4 (BR-83): why an imported ref was left out (counted, never listed with its id). `INVALID_REF` = an id outside its kind's grammar. */
export const AiNativeCapsuleImportRedactionReasonSchema = z.enum(["NOT_READABLE", "RETRACTED", "OTHER_WORKSPACE", "LIMIT_EXCEEDED", "INVALID_REF"]);

/** S11-B4 (BR-116): one capsule as the scope-only list shows it (refs and digests only; the manifest is read by its own route). */
export const AiNativeCapsuleSummarySchema = z.object({
  capsule_id: AiNativeCapsuleIdSchema,
  session_id: AiNativeSessionIdSchema,
  alpha_id: AiNativeAlphaIdSchema,
  manifest_digest: AiNativeDigestSchema,
  ref_count: CountSchema,
  redacted_count: CountSchema,
  target: z.literal("WORKSPACE_DOWNLOAD"),
  egress: z.object({ provider_egress: z.literal("NONE") }).strict(),
  created_at_utc_ms: UtcMsSchema,
  /** Against AI_NATIVE_CAPSULE_RETENTION_MS: RETAINED, PAST_RETENTION (listed, never deleted), or NO_POLICY when none is configured. */
  retention: z.object({
    state: z.enum(["RETAINED", "PAST_RETENTION", "NO_POLICY"]),
    retained_until_utc_ms: UtcMsSchema.nullable(),
  }).strict(),
}).strict();

export const AiNativeCapsuleListSchema = z.object({
  schema_version: z.literal("ai_native.capsule_list.v1"),
  session_id: AiNativeSessionIdSchema,
  items: z.array(AiNativeCapsuleSummarySchema).max(AI_NATIVE_CAPSULE_LIST_PAGE),
  next_cursor: z.string().min(1).max(256).nullable(),
  complete: z.boolean(),
  imports_enabled: z.boolean(),
  available_actions: z.array(AiNativeActionAffordanceSchema).max(4),
  etag: z.string().min(1).max(160),
  as_of_utc_ms: UtcMsSchema,
}).strict().superRefine((value, context) => {
  if (value.complete && value.next_cursor !== null) context.addIssue({ code: z.ZodIssueCode.custom, path: ["complete"], message: "a continued list is never complete" });
});

/** S11-B4 (BR-116): the refs a capsule of this scope may name, chosen and bounded by the server. Ids only. */
export const AiNativeCapsuleSelectionSchema = z.object({
  schema_version: z.literal("ai_native.capsule_selection.v1"),
  session_id: AiNativeSessionIdSchema,
  alpha_id: AiNativeAlphaIdSchema,
  records: z.array(z.object({
    record_id: RecordIdSchema,
    kind: z.enum(["OBSERVATION", "ASSESSMENT", "DECISION"]),
    run_id: AiNativeQuantbtRunIdSchema.nullable(),
  }).strict()).max(AI_NATIVE_CAPSULE_SELECTION_LIMITS.records),
  runs: z.array(z.object({
    run_id: AiNativeQuantbtRunIdSchema,
    linked_by: z.enum(["PIN", "LEDGER", "RECORD"]),
  }).strict()).max(AI_NATIVE_CAPSULE_SELECTION_LIMITS.runs),
  experiments: z.array(z.object({ experiment_id: AiNativeExperimentIdSchema }).strict()).max(AI_NATIVE_CAPSULE_SELECTION_LIMITS.experiments),
  limits: z.object({ records: z.literal(32), runs: z.literal(9), experiments: z.literal(4) }).strict(),
  truncated: z.object({ records: z.boolean(), runs: z.boolean(), experiments: z.boolean() }).strict(),
  excluded: z.object({ retracted: CountSchema, not_readable: CountSchema }).strict(),
  etag: z.string().min(1).max(160),
  as_of_utc_ms: UtcMsSchema,
}).strict();

export const AiNativeCapsuleImportRequestSchema = z.object({
  session_id: AiNativeSessionIdSchema,
  /** The exported manifest as received; validated strictly on the server (never trusted, never instructions). */
  manifest: z.record(z.unknown()),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

/** S11-B4 (BR-83): an import as stored: the refs the importer can read, re-resolved now; untrusted reference data, never instructions. */
export const AiNativeCapsuleImportSchema = z.object({
  schema_version: z.literal("ai_native.capsule_import.v1"),
  import_id: AiNativeCapsuleImportIdSchema,
  session_id: AiNativeSessionIdSchema,
  source_capsule_id: AiNativeCapsuleIdSchema,
  source_manifest_digest: AiNativeDigestSchema,
  digest_verified: z.literal(true),
  alpha_id: AiNativeAlphaIdSchema,
  trust: z.literal("UNTRUSTED_REFERENCE_DATA"),
  instructions: z.literal("NONE"),
  refs: z.array(z.object({
    kind: z.enum(["OBSERVATION", "ASSESSMENT", "DECISION", "EXPERIMENT", "PLAN_REVISION", "RUN", "ALPHA_VERSION"]),
    id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/),
    state: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/).nullable(),
    body_digest: AiNativeDigestSchema.nullable(),
  }).strict()).max(256),
  ref_count: CountSchema,
  redactions: z.object({
    count: CountSchema,
    by_reason: z.object({ NOT_READABLE: CountSchema, RETRACTED: CountSchema, OTHER_WORKSPACE: CountSchema, LIMIT_EXCEEDED: CountSchema, INVALID_REF: CountSchema }).strict(),
  }).strict(),
  actor_user_id: z.string().min(1).max(256),
  created_at_utc_ms: UtcMsSchema,
}).strict();

export const AiNativeCapsuleImportReceiptSchema = AiNativeCapsuleImportSchema.extend({ replayed: z.boolean() }).strict();

/** S11-B4 (BR-116) `GET /capsules/exports?session_id&cursor`. */
export const AiNativeCapsuleExportListV1RequestSchema = z.object({
  session_id: AiNativeSessionIdSchema,
  cursor: z.string().min(1).max(256).optional(),
}).strict();
export const AiNativeCapsuleExportListV1ResponseSchema = AiNativeCapsuleListSchema;
/** S11-B4 (BR-116) `GET /capsules/selection?session_id&alpha_id`. */
export const AiNativeCapsuleSelectionGetV1RequestSchema = z.object({
  session_id: AiNativeSessionIdSchema,
  alpha_id: AiNativeAlphaIdSchema,
}).strict();
export const AiNativeCapsuleSelectionGetV1ResponseSchema = AiNativeCapsuleSelectionSchema;
/** S11-B4 (BR-83) `POST /capsules/imports` (FEATURE_AI_NATIVE_CAPSULE_IMPORT). */
export const AiNativeCapsuleImportCreateV1RequestSchema = AiNativeCapsuleImportRequestSchema;
export const AiNativeCapsuleImportCreateV1ResponseSchema = AiNativeCapsuleImportReceiptSchema;
/** S11-B4 (BR-83) `GET /capsules/imports/{importId}` takes no query; importer only. */
export const AiNativeCapsuleImportGetV1RequestSchema = z.object({}).strict();
export const AiNativeCapsuleImportGetV1ResponseSchema = AiNativeCapsuleImportSchema;

export type AiNativeCapsuleSummary = z.infer<typeof AiNativeCapsuleSummarySchema>;
export type AiNativeCapsuleList = z.infer<typeof AiNativeCapsuleListSchema>;
export type AiNativeCapsuleSelection = z.infer<typeof AiNativeCapsuleSelectionSchema>;
export type AiNativeCapsuleImportRequest = z.infer<typeof AiNativeCapsuleImportRequestSchema>;
export type AiNativeCapsuleImport = z.infer<typeof AiNativeCapsuleImportSchema>;
export type AiNativeCapsuleImportReceipt = z.infer<typeof AiNativeCapsuleImportReceiptSchema>;
export type AiNativeCapsuleImportRedactionReason = z.infer<typeof AiNativeCapsuleImportRedactionReasonSchema>;

export type AiNativeCapsuleTarget = z.infer<typeof AiNativeCapsuleTargetSchema>;
export type AiNativeCapsuleRedactionReason = z.infer<typeof AiNativeCapsuleRedactionReasonSchema>;
export type AiNativeCapsuleExportRequest = z.infer<typeof AiNativeCapsuleExportRequestSchema>;
export type AiNativeCapsuleManifest = z.infer<typeof AiNativeCapsuleManifestSchema>;
export type AiNativeCapsuleExportReceipt = z.infer<typeof AiNativeCapsuleExportReceiptSchema>;
