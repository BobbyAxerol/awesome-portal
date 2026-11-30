/**
 * S7 context contract (S7_COMMON DX-216, DX-217, DX-219; schemas owned by
 * S7-B1, compaction / usage semantics by S7-B2): a deterministic COMPACTION
 * checkpoint as the browser reads it (ids only), its page (route S7-9) and
 * the attempt context facts carried on usage rows. The zod schemas mirror the
 * openapi components of `ai-native-session.openapi.json` one to one.
 *
 * What these shapes never do: carry turn text, prose, tool output or a model
 * summary (a compaction is a structured working state of ids, states and
 * receipts), claim a cache hit (the fingerprint is a diagnostic), or report an
 * unknown counter as 0.
 */

import { z } from "zod";

import {
  AiNativeAttemptContextSchema,
  AiNativeCheckpointIdSchema,
  AiNativeContextRefSchema,
  AiNativeDigestSchema,
  AiNativeExposurePolicySchema,
  AiNativeSessionIdSchema,
  AiNativeTaskIdSchema,
  AiNativeTurnIdSchema,
} from "../session.contract";

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const UtcMsSchema = z.number().int().nonnegative().max(MAX_SAFE);
const IdListSchema = (max: number) => z.array(z.string().min(1).max(200)).max(max);

/** DX-216: the working state a compaction keeps; exact ids and receipts from the store, never from prose (H:998). */
export const AiNativeCompactionWorkingStateSchema = z.object({
  pinned_refs: z.array(AiNativeContextRefSchema).max(32),
  experiment_ids: IdListSchema(8),
  plan_revision_ids: IdListSchema(8),
  approval_ids: IdListSchema(8),
  command_ids: IdListSchema(16),
  records: z.array(z.object({
    record_id: z.string().length(24).regex(/^(obs|asm|dcn)_[a-z2-7]{20}$/),
    kind: z.enum(["OBSERVATION", "ASSESSMENT", "DECISION"]),
    state: z.enum(["PROPOSED", "ACCEPTED", "SUPERSEDED", "REJECTED"]).nullable(),
    review_status: z.enum(["RECORDED", "PROPOSED"]).nullable(),
    retracted: z.boolean(),
  }).strict()).max(64),
  tool_receipts: z.array(z.object({
    tool_call_id: z.string().min(1).max(200),
    operation_id: z.string().regex(/^(research|aiNative)[A-Za-z0-9]{2,120}$/),
    ref: z.string().min(1).max(200),
  }).strict()).max(64),
}).strict();

export const AiNativeCompactionSchema = z.object({
  checkpoint_id: AiNativeCheckpointIdSchema,
  task_id: AiNativeTaskIdSchema,
  turn_id: AiNativeTurnIdSchema,
  created_at_utc_ms: UtcMsSchema,
  covers: z.object({
    from_turn_id: AiNativeTurnIdSchema,
    through_turn_id: AiNativeTurnIdSchema,
    turn_count: z.number().int().min(1).max(10_000),
  }).strict(),
  previous_compaction_id: AiNativeCheckpointIdSchema.nullable(),
  working_state: AiNativeCompactionWorkingStateSchema,
  exposure_closure: z.object({
    exposure_count: z.number().int().nonnegative().max(256),
    policy: AiNativeExposurePolicySchema,
    truncated: z.boolean(),
  }).strict(),
  digest: AiNativeDigestSchema,
}).strict();

export const AiNativeCompactionPageSchema = z.object({
  schema_version: z.literal("ai_native.compaction_page.v1"),
  session_id: AiNativeSessionIdSchema,
  items: z.array(AiNativeCompactionSchema).max(50),
  as_of_utc_ms: UtcMsSchema,
  complete: z.boolean(),
  continuation: z.string().min(1).max(2_048).nullable(),
  etag: z.string().min(1).max(160),
}).strict().superRefine((value, context) => {
  if (value.complete && value.continuation !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["complete"], message: "a continued page is never complete" });
  }
});

/** S7-9 `GET /sessions/{sessionId}/compactions` query. */
export const AiNativeCompactionListV1RequestSchema = z.object({ cursor: z.string().min(1).max(2_048).optional() }).strict();
export const AiNativeCompactionListV1ResponseSchema = AiNativeCompactionPageSchema;

/* DX-219: declared in session.contract.ts (the usage row carries it), re-exported here for the context package. */
export { AiNativeAttemptContextSchema };

export type AiNativeCompactionWorkingState = z.infer<typeof AiNativeCompactionWorkingStateSchema>;
export type AiNativeCompaction = z.infer<typeof AiNativeCompactionSchema>;
export type AiNativeCompactionPage = z.infer<typeof AiNativeCompactionPageSchema>;
export type { AiNativeAttemptContext } from "../session.contract";
