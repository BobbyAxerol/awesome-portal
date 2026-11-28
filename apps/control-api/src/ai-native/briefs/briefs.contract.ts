/**
 * S11-F1 · the session research brief (01 `Edit brief`; addendum A: §3.1
 * "lưu brief"; spec 01 §2 "Save brief: session + expected brief revision",
 * 01-A08 "Save brief twice concurrently: CAS; second gets 409 and reload").
 *
 * A brief is a versioned session artifact with the four hi-fi fields
 * (`question`, `data`, `keep unchanged`, `scope`). Each save appends a gapless
 * revision (a full replacement of the four fields, never a patch of a past
 * one); the user's read revision is the CAS. The zod schemas mirror the
 * openapi components of `ai-native-session.openapi.json` one to one.
 *
 * What these shapes never carry: turn text (a brief never edits a past turn),
 * a source byte, a metric value or a bar.
 */

import { z } from "zod";

import { AiNativeActionAffordanceSchema, AiNativeIdempotencyKeySchema, AiNativeSessionIdSchema } from "../session.contract";

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const UtcMsSchema = z.number().int().nonnegative().max(MAX_SAFE);
const SeqSchema = z.number().int().min(1).max(2_147_483_647);

export const AiNativeBriefRevisionIdSchema = z.string().length(24).regex(/^sbr_[a-z2-7]{20}$/);

/** Revisions a read lists (newest first, the head included). */
export const AI_NATIVE_BRIEF_HISTORY_LIMIT = 20;

/** A brief field: null = not set; text is never blank. */
const fieldOf = (max: number) => z.string().min(1).max(max).regex(/\S/).nullable();

/** The four fields of the hi-fi brief card; a save replaces all four. */
export const AiNativeBriefFieldsSchema = z.object({
  question: fieldOf(2_000),
  data: fieldOf(500),
  keep_unchanged: fieldOf(2_000),
  scope: fieldOf(2_000),
}).strict();

export const AiNativeBriefRevisionSchema = z.object({
  brief_revision_id: AiNativeBriefRevisionIdSchema,
  seq: SeqSchema,
  fields: AiNativeBriefFieldsSchema,
  author_user_id: z.string().min(1).max(256),
  created_at_utc_ms: UtcMsSchema,
}).strict();

/** `GET sessions/{sessionId}/brief`: the head revision, the history and the `brief.save` affordance. */
export const AiNativeBriefSchema = z.object({
  schema_version: z.literal("ai_native.session_brief.v1"),
  session_id: AiNativeSessionIdSchema,
  /** The head revision's seq; 0 = no brief was saved yet (every field reads `not set`). */
  seq: z.number().int().min(0).max(2_147_483_647),
  head: AiNativeBriefRevisionSchema.nullable(),
  history: z.array(AiNativeBriefRevisionSchema).max(AI_NATIVE_BRIEF_HISTORY_LIMIT),
  /** False when older revisions exist beyond the history read. */
  complete: z.boolean(),
  available_actions: z.array(AiNativeActionAffordanceSchema).max(4),
  etag: z.string().min(1).max(160),
  as_of_utc_ms: UtcMsSchema,
}).strict();

export const AiNativeBriefSaveRequestSchema = z.object({
  /** The brief revision the user read (0 = none yet): a moved brief is 409 AI_NATIVE_BRIEF_REVISION_CONFLICT. */
  expected_seq: z.number().int().min(0).max(2_147_483_647),
  fields: AiNativeBriefFieldsSchema,
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeBriefSaveResultSchema = z.object({
  schema_version: z.literal("ai_native.session_brief_save.v1"),
  revision: AiNativeBriefRevisionSchema,
  replayed: z.boolean(),
}).strict();

/** `GET sessions/{sessionId}/brief` takes no query. */
export const AiNativeSessionBriefGetV1RequestSchema = z.object({}).strict();
export const AiNativeSessionBriefGetV1ResponseSchema = AiNativeBriefSchema;
/** `POST sessions/{sessionId}/brief/revisions`. */
export const AiNativeSessionBriefSaveV1RequestSchema = AiNativeBriefSaveRequestSchema;
export const AiNativeSessionBriefSaveV1ResponseSchema = AiNativeBriefSaveResultSchema;

export type AiNativeBriefFields = z.infer<typeof AiNativeBriefFieldsSchema>;
export type AiNativeBriefRevision = z.infer<typeof AiNativeBriefRevisionSchema>;
export type AiNativeBrief = z.infer<typeof AiNativeBriefSchema>;
export type AiNativeBriefSaveRequest = z.infer<typeof AiNativeBriefSaveRequestSchema>;
export type AiNativeBriefSaveResult = z.infer<typeof AiNativeBriefSaveResultSchema>;
