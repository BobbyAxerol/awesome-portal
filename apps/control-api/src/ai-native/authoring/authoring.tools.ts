/**
 * S4-B2 · executors of the two authoring tools (DX-126), appended to
 * `aiNativeToolRegistry()` with pin scope DRAFT (`draft_id` must be a pinned
 * DRAFT ref; the shared gate refuses otherwise):
 *
 * - `preview.request` (PREVIEW_CANDIDATE, Build only — the effect-class
 *   matrix refuses it in Ask with `BUILD_MODE_REQUIRED`): the `binding_ref`
 *   must also be a pinned MARKET ref (checked here before anything runs). One
 *   preview through `AiNativePreviewService.create` with origin AGENT and one
 *   idempotency key per tool call; the call waits a bounded time for a
 *   terminal status. The card is `PREVIEW_RECEIPT`; content carries status,
 *   series coverage and the loader, never a point value, a metric or a link.
 * - `authoring.read_validation` (READ_AUTHORIZED): the Check candidate record
 *   of a pinned draft (by id, or the latest on a revision / the head); the card
 *   is a `workspace_draft` READ_RECEIPT of `aiNativeAuthoringValidationGetV1`.
 *   S11-B1 (F7-03): the content adds the head's Check candidate / Register
 *   prerequisites from `AiNativeValidationService.prerequisites` (the same
 *   pure gates the snapshot gives the UI), so the agent offers the user the
 *   action with its exact reason; both stay the user's clicks (BR-52).
 *
 * Services resolve per call through `AI_NATIVE_AUTHORING_TOOL_SERVICES`;
 * without them, or with the area flag off, both tools fail typed and read or
 * queue nothing.
 *
 * What it never does: check, register or apply (those are the user's
 * clicks), take scope from arguments, or describe a preview as a QuantBT
 * result.
 */

import { sha256Digest } from "../context/canonical";
import { AiNativeCutoffRefused } from "../context/cutoff"; // S12-P16 (F29)
import { AiNativeError } from "../ai-native.error";
import type { AiNativePreviewReceiptCard, AiNativeReadReceipt } from "../session.contract";
import { AI_NATIVE_PREVIEW_LABEL, AiNativePreviewReceiptCardSchema, AiNativeReadReceiptSchema } from "../session.contract";
import { writeBoundedSections, type ToolReaderResolver, type ToolRegistryEntry } from "../gateway/tool-registry";
// Used inside functions only (tools.ts → tool-registry.ts → this file → tools.ts, the read-tools-N pattern).
import { ToolFailure, ToolOutcomeError, ToolRefusal, type ToolExecutionContext, type ToolExecutionOutput } from "../gateway/tools";
import type { AiNativePreview, AiNativeValidation } from "./authoring.contract";
import type { AuthoringReadValidationArguments, PreviewRequestArguments } from "./authoring.tools.args";
import type { AiNativePreviewService } from "./preview.service";
import type { AiNativeValidationService } from "./validation.service";

/** DI token: `{ previews, validations }` for the tool executors (bound in `ai-native.module.ts`). */
export const AI_NATIVE_AUTHORING_TOOL_SERVICES = Symbol("AI_NATIVE_AUTHORING_TOOL_SERVICES");

export interface AiNativeAuthoringToolServices {
  previews: Pick<AiNativePreviewService, "enabled" | "create" | "awaitSettled">;
  validations: Pick<AiNativeValidationService, "enabled" | "get" | "latestOfRevision"> & Partial<Pick<AiNativeValidationService, "prerequisites">>; // S11-B1 (F7-03)
}

/** The longest `preview.request` waits for a terminal preview. */
export const PREVIEW_REQUEST_MAX_WAIT_MS = 60_000;
const AUTHORING_TOOL_MAX_CHARS = 8_192;

export const PREVIEW_TOOLS_NOT_ENABLED_MESSAGE = "Previews are not enabled in this deployment; nothing was queued.";
export const AUTHORING_TOOLS_NOT_ENABLED_MESSAGE = "Check candidate is not enabled in this deployment; nothing was read.";
export const AUTHORING_TOOLS_UNAVAILABLE_MESSAGE = "The authoring service is not available here; nothing was read or queued.";
export const PREVIEW_MARKET_NOT_PINNED_MESSAGE = "Pin the market context in Context before previewing on it.";

function bound(readers: ToolReaderResolver): AiNativeAuthoringToolServices {
  const services = readers.get<AiNativeAuthoringToolServices>(AI_NATIVE_AUTHORING_TOOL_SERVICES);
  if (!services) throw new ToolFailure("AI_NATIVE_SESSION_UNAVAILABLE", AUTHORING_TOOLS_UNAVAILABLE_MESSAGE);
  return services;
}

function actorOf(context: ToolExecutionContext) {
  return { actorUserId: context.actorUserId, workspaceId: context.workspaceId };
}

/** One key per (attempt, tool call): a replayed call reads the same preview instead of queuing a second one. */
function idempotencyKeyOf(context: ToolExecutionContext, tool: string): string {
  return `tool:${sha256Digest([tool, context.attemptId ?? "none", context.toolCallId ?? String(context.nowUtcMs)]).slice(7, 47)}`;
}

/** A typed service error becomes a typed tool failure with the same code; 403/404 keep their one neutral message. */
function asToolFailure(error: unknown): never {
  if (error instanceof ToolOutcomeError) throw error;
  if (error instanceof AiNativeCutoffRefused) throw new ToolRefusal(error.code, error.message.slice(0, 500)); // S12-P16 (F29): as market.read_bars
  if (error instanceof AiNativeError && (error.status < 500 || error.status === 503)) throw new ToolFailure(error.code, error.message.slice(0, 500));
  throw error;
}

export function previewReceiptOf(preview: AiNativePreview): AiNativePreviewReceiptCard {
  return AiNativePreviewReceiptCardSchema.parse({
    kind: "PREVIEW_RECEIPT",
    preview_id: preview.preview_id,
    draft_id: preview.draft_id,
    mode: preview.mode,
    status: preview.status,
    current: preview.current,
    source_digest: preview.source_digest,
    label: AI_NATIVE_PREVIEW_LABEL,
  });
}

async function requestPreview(args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const request = args as PreviewRequestArguments;
  if (!context.pinnedRefs.some((ref) => ref.ref_kind === "MARKET" && ref.ref === request.binding_ref)) {
    throw new ToolRefusal("TOOL_REF_NOT_PINNED", PREVIEW_MARKET_NOT_PINNED_MESSAGE);
  }
  const { previews } = bound(readers);
  if (!previews.enabled()) throw new ToolFailure("AI_NATIVE_PREVIEW_NOT_ENABLED", PREVIEW_TOOLS_NOT_ENABLED_MESSAGE);
  if (!context.sessionId) throw new ToolFailure("AI_NATIVE_SESSION_UNAVAILABLE", AUTHORING_TOOLS_UNAVAILABLE_MESSAGE);
  let preview: AiNativePreview;
  let replayed: boolean;
  try {
    const created = await previews.create(actorOf(context), { ...request, session_id: context.sessionId, idempotency_key: idempotencyKeyOf(context, "preview.request") },
      { origin: "AGENT", taskId: context.taskId ?? null, taskKind: context.taskKind ?? null });
    replayed = created.replayed;
    preview = await previews.awaitSettled(actorOf(context), created.preview.preview_id, PREVIEW_REQUEST_MAX_WAIT_MS, context.signal);
  } catch (error) {
    asToolFailure(error);
  }
  const card = previewReceiptOf(preview);
  const written = writeBoundedSections({
    preview_id: preview.preview_id,
    label: AI_NATIVE_PREVIEW_LABEL,
    mode: preview.mode,
    status: preview.status,
    current: preview.current,
    request_seq: preview.request_seq,
    source_digest: preview.source_digest,
    reused_from_preview_id: preview.reused_from_preview_id,
    replayed,
    queue_position: preview.queue_position,
    terminal_reason: preview.terminal_reason,
    failure: preview.failure,
    next_step: "This is a preview of indicator values on the pinned window, not a QuantBT result. Checking and registering are the user's clicks.",
  }, [["series", preview.series.map((series) => ({ role: series.role, state: series.state, rows_count: series.points_page.rows_count, coverage: series.points_page.coverage }))],
    ["loader", preview.loader], ["e2", preview.e2]], AUTHORING_TOOL_MAX_CHARS);
  return {
    content: written.content,
    truncated: written.truncated,
    card,
    summary: preview.reused_from_preview_id
      ? `Preview ${preview.preview_id} reused ${preview.reused_from_preview_id} (${preview.status}); nothing new ran`
      : `Preview ${preview.preview_id} ${preview.mode}: ${preview.status}${preview.current ? ", current" : ""}`,
  };
}

function readReceipt(fields: Omit<AiNativeReadReceipt, "kind">): AiNativeReadReceipt {
  const parsed = AiNativeReadReceiptSchema.safeParse({ kind: "READ_RECEIPT", ...fields });
  if (!parsed.success) throw new ToolFailure("AI_NATIVE_AUTHORING_INVALID", "The read could not be described; nothing was returned.");
  return parsed.data;
}

async function readValidation(args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const request = args as AuthoringReadValidationArguments;
  const { validations } = bound(readers);
  if (!validations.enabled()) throw new ToolFailure("AI_NATIVE_AUTHORING_NOT_ENABLED", AUTHORING_TOOLS_NOT_ENABLED_MESSAGE);
  let validation: AiNativeValidation | null;
  let revisionId: string;
  let registrationId: string | null = null;
  try {
    if (request.validation_id) {
      validation = await validations.get(actorOf(context), request.validation_id);
      if (validation.draft_id !== request.draft_id) throw new ToolFailure("DRAFT_NOT_READABLE", "This validation is not readable from the pinned draft; nothing was read.");
      revisionId = validation.revision_id;
    } else {
      const latest = await validations.latestOfRevision(actorOf(context), request.draft_id, request.revision_id ?? null);
      validation = latest.validation;
      revisionId = latest.revision_id;
      registrationId = latest.registration_id;
    }
  } catch (error) {
    asToolFailure(error);
  }
  // S11-B1 (F7-03): the head's prerequisites through the UI path's gates; a failure here never hides the record that was read.
  const prerequisites = validations.prerequisites ? await validations.prerequisites(actorOf(context), request.draft_id).catch(() => null) : null;
  const card = readReceipt({
    operation_id: "aiNativeAuthoringValidationGetV1",
    group: "workspace_draft",
    source_kind: "REAL",
    ref: { draft_id: request.draft_id, revision: revisionId },
    read_at_utc_ms: context.nowUtcMs,
    complete: validation !== null,
    continuation: null,
    truncated: false,
    ...(validation === null ? { absence: { code: "VALIDATION_NOT_CHECKED", detail: "These bytes were never checked; Check candidate is the user's click." } } : {}),
  });
  const gates = validation?.upstream_gates?.gates.map((gate) => ({ n: gate.n, name: gate.name, state: gate.state, message: gate.message })) ?? null;
  const written = writeBoundedSections({
    draft_id: request.draft_id,
    revision_id: revisionId,
    validation_id: validation?.validation_id ?? null,
    outcome: validation?.outcome ?? "NOT_CHECKED",
    statement: validation?.statement ?? "These bytes were never checked.",
    source_digest: validation?.source_digest ?? null,
    gate_receipt_id: validation?.upstream_gates?.gate_receipt_id ?? null,
    expired: validation?.expired ?? null,
    registration_id: registrationId,
    next_step: "Read only. Checking again and registering are the user's clicks; gate messages are upstream text, verbatim.",
  }, [["gates", gates], ["e2_preview_ids", validation?.e2_preview_ids ?? []],
    // S11-B1 (F7-03): what the user's Check candidate / Register would need on the head right now (performed by the user, never by the agent).
    ["prerequisites", prerequisites ? {
      head_revision_id: prerequisites.head_revision_id,
      performed_by: "USER",
      check_candidate: { enabled: prerequisites.check.enabled, reason_code: prerequisites.check.reason_code, reason_detail: prerequisites.check.reason_detail ?? null },
      register_draft: { enabled: prerequisites.register.enabled, reason_code: prerequisites.register.reason_code, reason_detail: prerequisites.register.reason_detail ?? null },
    } : null]], AUTHORING_TOOL_MAX_CHARS);
  return {
    content: written.content,
    truncated: written.truncated,
    card: written.truncated ? { ...card, truncated: true, complete: false } : card,
    summary: validation ? `Validation ${validation.validation_id} on ${revisionId}: ${validation.outcome}${validation.expired ? " (expired)" : ""}` : `No check on ${revisionId}`,
  };
}

/** Registry entries (pin scope DRAFT; `preview.request` also checks the MARKET pin inside the executor). */
export const AUTHORING_TOOLS: Readonly<Record<string, ToolRegistryEntry>> = Object.freeze({
  "preview.request": { pin: { kind: "DRAFT", argument: "draft_id" }, execute: requestPreview },
  "authoring.read_validation": { pin: { kind: "DRAFT", argument: "draft_id" }, execute: readValidation },
});
