/**
 * S4-B2 · strict v1 argument schemas of the two authoring tools (DX-126;
 * catalog rows in `gateway/policy.ts`, executors in `authoring.tools.ts`).
 * Arguments never carry a workspace, an actor, a session, an idempotency key,
 * a digest of record or an outcome: the gateway supplies scope from the live
 * attempt and the services resolve every digest server-side.
 *
 * This file imports only the contracts so `policy.ts` can load it without the
 * services (no import cycle).
 */

import { z } from "zod";

import { AiNativeDraftIdSchema, AiNativeDraftRevisionIdSchema, AiNativeValidationIdSchema } from "../session.contract";
import { AI_NATIVE_PREVIEW_REQUEST_FIELDS, previewModeRules } from "./authoring.contract";

/**
 * `ai_native.tool.preview_request.args.v1`: one preview of a pinned draft on a
 * pinned MARKET context (Build only). The same fields as route 12 without the
 * session and the idempotency key (one key per tool call, server-side).
 */
export const PreviewRequestArgumentsSchema = z.object({
  draft_id: AiNativeDraftIdSchema,
  ...AI_NATIVE_PREVIEW_REQUEST_FIELDS,
}).strict().superRefine(previewModeRules);

/**
 * `ai_native.tool.authoring_read_validation.args.v1`: the Check candidate
 * record of a pinned draft — one validation by id, or the latest on a
 * revision (the head when absent). Read only; it never runs a check.
 */
export const AuthoringReadValidationArgumentsSchema = z.object({
  draft_id: AiNativeDraftIdSchema,
  validation_id: AiNativeValidationIdSchema.optional(),
  revision_id: AiNativeDraftRevisionIdSchema.optional(),
}).strict().refine((value) => value.validation_id === undefined || value.revision_id === undefined, "name a validation or a revision, not both");

export type PreviewRequestArguments = z.infer<typeof PreviewRequestArgumentsSchema>;
export type AuthoringReadValidationArguments = z.infer<typeof AuthoringReadValidationArgumentsSchema>;
