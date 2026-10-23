/**
 * S2-B3 exposure ledger (V11 §17.6, S2_W2_COMMON DX-81).
 *
 * `recordExposures` is the write hook: the gateway calls it inside the one
 * transaction that appends a `tool.call.completed` event, so a card that
 * reached the model context and its exposure row commit or roll back
 * together. One row per persisted event that carries a card (an NA-05
 * `EVIDENCE` card or an S2 `READ_RECEIPT`), channel `TOOL`, delivered at the
 * commit clock. The policy is conservative: `EXPOSURE_REQUIRES_REVIEW`
 * whenever the read was incomplete, truncated or carried a typed absence;
 * `EXPOSED` only for a complete, untruncated read with no absence.
 *
 * `AiNativeExposureService.list` is the only read of a session's ledger for
 * the browser: owner + current membership, otherwise the one neutral
 * `AI_NATIVE_NOT_READABLE` answer (F-04). What this file never does: write
 * an exposure from a browser request, infer `holdout_untouched` for an alpha,
 * drop a delivery because the UI did not open its card, or parse a value.
 */

import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";

import { AiNativeError } from "../ai-native.error";
import { AI_NATIVE_STORE } from "../ai-native.tokens";
import { AiNativeClock } from "../clock";
import { sha256Digest } from "../context/canonical";
import { EVIDENCE_HUB_OPERATION_ID } from "../context/readers/evidence";
import { newAiNativeId } from "../ids";
import {
  AiNativeToolCardSchema,
  type AiNativeExposurePage,
  type AiNativeExposurePolicy,
  type AiNativeProfileRefTarget,
  type AiNativeToolCard,
} from "../session.contract";
import type { AiNativeStore, AiNativeTx, EventRow, ExposureBoundary, ExposureRow } from "../session.store";

/** S3-B1: the operation an `ANALYSIS_RECEIPT` exposure names (the analysis read the receipt summarises). */
export const ANALYSIS_RECEIPT_OPERATION_ID = "aiNativeAnalysisGetV1";

/** Page size of every exposure list (the profile uses the same bound). */
export const EXPOSURE_PAGE_LIMIT = 50;

/** The facts the policy reads; nothing else decides it. */
export interface ExposureFacts {
  complete: boolean;
  truncated: boolean;
  hasAbsence: boolean;
}

/** V11 §17.6: an incomplete, truncated or absent read is never confirmed as plainly exposed. */
export function exposurePolicy(facts: ExposureFacts): AiNativeExposurePolicy {
  return facts.complete && !facts.truncated && !facts.hasAbsence ? "EXPOSED" : "EXPOSURE_REQUIRES_REVIEW";
}

/**
 * S4-B1: the cards that describe a read delivered to the model. A `PROPOSAL`
 * or `PREVIEW_RECEIPT` card is a write the model asked for (a proposal, a
 * preview job), not a read, so it is not an exposure (V11 §17.6).
 */
/* S5-B1: an `EXPERIMENT_PLAN` card is a plan the agent wrote (a write), not a read; it is not an exposure either. */
/* S7-B1 (DX-206): a `MEMORY_PROPOSAL` card names records the agent proposed (a write), not a read; it is not an exposure. */
export type ExposedToolCard = Exclude<AiNativeToolCard, { kind: "PROPOSAL" | "PREVIEW_RECEIPT" | "EXPERIMENT_PLAN" | "MEMORY_PROPOSAL" }>;

/** The ledger fields one card yields; `truncated` also counts the event's own truncation flag. */
export function exposureFieldsOfCard(card: AiNativeToolCard, eventTruncated: boolean): Pick<
  ExposureRow,
  "operation_id" | "group" | "source_kind" | "ref" | "complete" | "truncated" | "lane_state" | "policy"
> {
  // S4-B1: callers skip these kinds first (`exposureRowsFor`); reaching here is a programming error, never a ledger row.
  if (card.kind === "PROPOSAL" || card.kind === "PREVIEW_RECEIPT" || card.kind === "EXPERIMENT_PLAN" || /* S7-B1 */ card.kind === "MEMORY_PROPOSAL") {
    throw new Error(`a ${card.kind} card is not an exposure`);
  }
  if (card.kind === "READ_RECEIPT") {
    const truncated = card.truncated || eventTruncated;
    const ref: AiNativeProfileRefTarget = { ...card.ref };
    return {
      operation_id: card.operation_id,
      group: card.group,
      source_kind: card.source_kind,
      ref,
      complete: card.complete,
      truncated,
      lane_state: card.absence?.lane_state ?? null,
      // S7-B1 (DX-206, BR-31): a profile / readout read that carried a PRESENT value is indirect evidence and always requires review.
      policy: card.indirect_evidence === true
        ? "EXPOSURE_REQUIRES_REVIEW"
        : exposurePolicy({ complete: card.complete, truncated, hasAbsence: card.absence !== undefined }),
    };
  }
  if (card.kind === "ANALYSIS_RECEIPT") {
    // S3-B1: an analysis result reached the model; complete only for a SUCCEEDED, COMPLETE, untruncated attempt.
    const truncated = card.truncated || eventTruncated;
    const complete = card.status === "SUCCEEDED" && card.coverage === "COMPLETE";
    const ref: AiNativeProfileRefTarget = {
      analysis_id: card.analysis_id,
      ...(card.binding_ref !== null ? { binding_ref: card.binding_ref } : {}),
    };
    return {
      operation_id: ANALYSIS_RECEIPT_OPERATION_ID,
      group: "analysis_results",
      source_kind: card.source_kind,
      ref,
      complete,
      truncated,
      lane_state: null,
      policy: exposurePolicy({ complete, truncated, hasAbsence: card.terminal_reason !== null }),
    };
  }
  // NA-05 evidence card: complete only when the Hub said COMPLETE and AVAILABLE; claims are NOT_READ.
  const complete = card.readiness === "COMPLETE" && card.availability.state === "AVAILABLE";
  const ref: AiNativeProfileRefTarget = {
    run_id: card.run_id,
    ...(card.revision !== null ? { revision: card.revision } : {}),
    ...(card.etag !== null ? { etag: card.etag } : {}),
  };
  return {
    operation_id: EVIDENCE_HUB_OPERATION_ID,
    group: "evidence_claims",
    source_kind: card.source_kind,
    ref,
    complete,
    truncated: eventTruncated,
    lane_state: null,
    policy: exposurePolicy({ complete, truncated: eventTruncated, hasAbsence: card.availability.state !== "AVAILABLE" }),
  };
}

/**
 * Pure mapping from appended events to ledger rows: one row per
 * `tool.call.completed` whose payload carries a card that parses. A card that
 * does not parse cannot name its operation and is not ledgered (it is never
 * persisted by the gateway either).
 */
export function exposureRowsFor(
  session: { session_id: string; workspace_id: string },
  events: readonly EventRow[],
  deliveredAtUtcMs: number,
): ExposureRow[] {
  const rows: ExposureRow[] = [];
  for (const event of events) {
    if (event.type !== "tool.call.completed" || event.payload.card === undefined) continue;
    const card = AiNativeToolCardSchema.safeParse(event.payload.card);
    if (!card.success) continue;
    // S4-B1: a proposal or preview card is not a read delivered to the model; it is never ledgered.
    if (card.data.kind === "PROPOSAL" || card.data.kind === "PREVIEW_RECEIPT" || card.data.kind === "EXPERIMENT_PLAN") continue;
    // S7-B1 (DX-206): an agent proposal card is a write, never ledgered.
    if (card.data.kind === "MEMORY_PROPOSAL") continue;
    const exposed: ExposedToolCard = card.data;
    const toolCallId = typeof event.payload.tool_call_id === "string" ? event.payload.tool_call_id : null;
    rows.push({
      exposure_id: newAiNativeId("exp"),
      workspace_id: session.workspace_id,
      session_id: session.session_id,
      task_id: event.task_id,
      turn_id: event.turn_id,
      tool_call_id: toolCallId,
      channel: "TOOL",
      ...exposureFieldsOfCard(exposed, event.payload.truncated === true),
      delivered_at_utc_ms: deliveredAtUtcMs,
    });
  }
  return rows;
}

/** DX-81 write hook: call inside the transaction that appended `events`, never after its commit. */
export async function recordExposures(
  tx: Pick<AiNativeTx, "insertExposure">,
  session: { session_id: string; workspace_id: string },
  events: readonly EventRow[],
  deliveredAtUtcMs: number,
): Promise<void> {
  for (const row of exposureRowsFor(session, events, deliveredAtUtcMs)) await tx.insertExposure(row);
}

const ExposureCursorSchema = z.object({
  v: z.literal(1),
  s: z.string().regex(/^ses_[a-z2-7]{20}$/),
  t: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  id: z.string().regex(/^exp_[a-z2-7]{20}$/),
}).strict();

export function encodeExposureCursor(sessionId: string, boundary: ExposureBoundary): string {
  return Buffer.from(JSON.stringify({ v: 1, s: sessionId, t: boundary.deliveredAtUtcMs, id: boundary.exposureId }), "utf8").toString("base64url");
}

/** A cursor of another session, or one that does not decode, is a typed 400. */
export function decodeExposureCursor(sessionId: string, cursor: string | undefined): ExposureBoundary | null {
  if (cursor === undefined) return null;
  let raw: unknown = null;
  try {
    raw = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    raw = null;
  }
  const parsed = ExposureCursorSchema.safeParse(raw);
  if (!parsed.success || parsed.data.s !== sessionId) {
    throw new AiNativeError("AI_NATIVE_PROFILE_INVALID", "The exposure cursor is not valid.", 400);
  }
  return { deliveredAtUtcMs: parsed.data.t, exposureId: parsed.data.id };
}

/** The neutral refusal of every S2-B3 route (403 and 404 alike, F-04). */
export function notReadable(): AiNativeError {
  return new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
}

@Injectable()
export class AiNativeExposureService {
  constructor(
    @Inject(AI_NATIVE_STORE) private readonly store: AiNativeStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
  ) {}

  /** One page of the session's ledger, newest first; a later page is never `complete` (it holds the rest only). */
  async list(actor: { actorUserId: string }, sessionId: string, cursor: string | undefined): Promise<{ body: AiNativeExposurePage; etag: string }> {
    const before = decodeExposureCursor(sessionId, cursor);
    const rows = await this.store.withActor({ actorUserId: actor.actorUserId }, "read", async (tx) => {
      const session = await tx.getSession(sessionId);
      if (!session || session.owner_user_id !== actor.actorUserId || !(await tx.isMember(session.workspace_id, actor.actorUserId))) {
        throw notReadable();
      }
      return tx.listExposures(sessionId, before, EXPOSURE_PAGE_LIMIT + 1);
    });
    const items = rows.slice(0, EXPOSURE_PAGE_LIMIT);
    const cut = rows.length > EXPOSURE_PAGE_LIMIT;
    const last = items[items.length - 1];
    const continuation = cut && last ? encodeExposureCursor(sessionId, { deliveredAtUtcMs: last.delivered_at_utc_ms, exposureId: last.exposure_id }) : null;
    const etag = `"an-exposures-${sha256Digest([sessionId, cursor ?? null, items.map((item) => item.exposure_id), actor.actorUserId]).slice(7, 39)}"`;
    const body: AiNativeExposurePage = {
      schema_version: "ai_native.exposure_page.v1",
      session_id: sessionId,
      items,
      as_of_utc_ms: this.clock.now(),
      complete: cursor === undefined && !cut,
      continuation,
      etag,
    };
    return { body, etag };
  }
}
