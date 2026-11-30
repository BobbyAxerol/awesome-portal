/**
 * S11-F1 · the session research brief (01 `Edit brief`; A: §3.1; spec 01 §2,
 * 01-A08).
 *
 * The brief of a session is its newest revision; a session without one has
 * every field `not set`. `brief.save` is published on the read with its
 * affordance and re-checked here (DX-304): the owner of the session, a member
 * of its workspace, saves a full replacement of the four fields against the
 * revision read (`expected_seq`, CAS); a moved brief is a typed 409 with the
 * current revision and nothing is written. A replay of the same key answers
 * the stored receipt. Each save is a gapless append-only revision with a
 * receipt and an audit row in one unit.
 *
 * What this service never does: edit or delete a past revision, touch a turn,
 * a task or the context revision (a saved brief is not a pin; pinning stays
 * `context.update`), call a provider, or keep a Portal user.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AI_NATIVE_STORE } from "../ai-native.tokens";
import { AiNativeClock } from "../clock";
import { audit, ownedSession, priorReceipt, requestDigest, storeReceipt } from "../commands";
import { newAiNativeId } from "../ids";
import { AiNativeMemoryError } from "../memory/memory.http";
import type { AiNativeActionAffordance } from "../session.contract";
import { etagOf } from "../session.service";
import type { AiNativeStore, BriefRevisionRow } from "../session.store";
import {
  AI_NATIVE_BRIEF_HISTORY_LIMIT,
  type AiNativeBrief,
  type AiNativeBriefRevision,
  AiNativeBriefSaveResultSchema,
  type AiNativeBriefSaveRequest,
  type AiNativeBriefSaveResult,
  AiNativeBriefSchema,
} from "./briefs.contract";

const SAVE_OPERATION_ID = "aiNativeSessionBriefSaveV1" as const;

export type BriefsConfig = Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_CONTEXT_V1">;

/** The public shape of a stored revision. */
export function toPublicBriefRevision(row: BriefRevisionRow): AiNativeBriefRevision {
  return {
    brief_revision_id: row.brief_revision_id,
    seq: row.seq,
    fields: { question: row.question, data: row.data, keep_unchanged: row.keep_unchanged, scope: row.scope },
    author_user_id: row.author_user_id,
    created_at_utc_ms: row.created_at_utc_ms,
  };
}

function notEnabled(): AiNativeError {
  return new AiNativeError("AI_NATIVE_CONTEXT_V1_NOT_ENABLED", "AI Native resource was not found.", 404);
}

@Injectable()
export class AiNativeBriefsService {
  constructor(
    @Inject(AI_NATIVE_STORE) private readonly store: AiNativeStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Optional() @Inject(CONTROL_API_CONFIG) private readonly config: BriefsConfig | null = null,
  ) {}

  /** The brief rides context v1 (it is a session context artifact). */
  enabled(): boolean {
    return this.config?.FEATURE_AI_NATIVE === "true" && this.config.FEATURE_AI_NATIVE_CONTEXT_V1 === "true";
  }

  async read(actor: { actorUserId: string }, workspaceId: string, sessionId: string): Promise<{ body: AiNativeBrief; etag: string }> {
    if (!this.enabled()) throw notEnabled();
    const read = await this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "read", async (tx) => {
      const session = await ownedSession(tx, actor.actorUserId, sessionId);
      if (session.workspace_id !== workspaceId) throw AiNativeError.notFound();
      const rows = tx.briefRevisions ? await tx.briefRevisions(sessionId, AI_NATIVE_BRIEF_HISTORY_LIMIT + 1) : null;
      return { session, rows };
    });
    const rows = read.rows ?? [];
    const head = rows[0] ?? null;
    // DX-304: the save is offered to the owner of an ACTIVE session on a store that keeps revisions; the save re-checks every fact.
    const reason: Pick<AiNativeActionAffordance, "reason_code" | "reason_detail"> = read.rows === null
      ? { reason_code: "AI_NATIVE_REASON_NOT_IN_PHASE", reason_detail: "this deployment keeps no brief revisions" }
      : read.session.status !== "ACTIVE"
        ? { reason_code: "AI_NATIVE_REASON_NO_SESSION", reason_detail: "the session is archived · a brief is saved on an active session" }
        : { reason_code: "AI_NATIVE_REASON_NONE" };
    const action: AiNativeActionAffordance = {
      action_id: "brief.save",
      target_ref: sessionId,
      context_revision: read.session.context_revision,
      enabled: reason.reason_code === "AI_NATIVE_REASON_NONE",
      reason_code: reason.reason_code,
      ...(reason.reason_detail ? { reason_detail: reason.reason_detail } : {}),
      required_inputs: ["expected_seq", "fields", "idempotency_key"],
      approval_requirement: "NONE",
      effect_class: "PROPOSE_CHANGE",
      cost_summary: "a new brief revision · no turn edited · no QuantBT run",
      navigation_target: null,
    };
    const history = rows.slice(0, AI_NATIVE_BRIEF_HISTORY_LIMIT).map(toPublicBriefRevision);
    const etag = etagOf("brief", [sessionId, actor.actorUserId, history.map((item) => item.brief_revision_id), action.reason_code, read.session.context_revision]);
    const body = AiNativeBriefSchema.parse({
      schema_version: "ai_native.session_brief.v1",
      session_id: sessionId,
      seq: head?.seq ?? 0,
      head: head ? toPublicBriefRevision(head) : null,
      history,
      complete: rows.length <= AI_NATIVE_BRIEF_HISTORY_LIMIT,
      available_actions: [action],
      etag,
      as_of_utc_ms: this.clock.now(),
    });
    return { body, etag };
  }

  async save(actor: { actorUserId: string }, workspaceId: string, sessionId: string, request: AiNativeBriefSaveRequest): Promise<AiNativeBriefSaveResult> {
    if (!this.enabled()) throw notEnabled();
    const digest = requestDigest(SAVE_OPERATION_ID, sessionId, { ...request, idempotency_key: undefined });
    return this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "write", async (tx) => {
      const session = await ownedSession(tx, actor.actorUserId, sessionId, true);
      if (session.workspace_id !== workspaceId) throw AiNativeError.notFound();
      const prior = await priorReceipt(tx, workspaceId, request.idempotency_key, SAVE_OPERATION_ID, digest);
      if (prior) {
        await audit(tx, { workspace_id: workspaceId, actor_user_id: actor.actorUserId, operation_id: SAVE_OPERATION_ID, effect_class: "PROPOSE_CHANGE",
          target_ref: sessionId, outcome: "REPLAYED", reason_code: null, at: this.clock.now() });
        return AiNativeBriefSaveResultSchema.parse({ ...prior, replayed: true });
      }
      if (!tx.insertBriefRevision || !tx.briefRevisions) throw AiNativeError.unavailable("Brief revisions are not available in this deployment; nothing was written.");
      if (session.status !== "ACTIVE") {
        throw new AiNativeError("AI_NATIVE_BRIEF_NOT_WRITABLE", "This session is archived; a brief is saved on an active session. Nothing was written.", 409);
      }
      const current = (await tx.briefRevisions(sessionId, 1))[0]?.seq ?? 0;
      if (current !== request.expected_seq) {
        throw new AiNativeMemoryError("AI_NATIVE_BRIEF_REVISION_CONFLICT", "The brief changed since it was read; read it again. Nothing was written.", 409,
          { current_brief_seq: current });
      }
      const now = this.clock.now();
      const row: BriefRevisionRow = {
        brief_revision_id: newAiNativeId("sbr"),
        workspace_id: workspaceId,
        session_id: sessionId,
        seq: current + 1,
        question: request.fields.question,
        data: request.fields.data,
        keep_unchanged: request.fields.keep_unchanged,
        scope: request.fields.scope,
        author_user_id: actor.actorUserId,
        created_at_utc_ms: now,
      };
      await tx.insertBriefRevision(row);
      const result = AiNativeBriefSaveResultSchema.parse({ schema_version: "ai_native.session_brief_save.v1", revision: toPublicBriefRevision(row), replayed: false });
      await storeReceipt(tx, { workspaceId, idempotencyKey: request.idempotency_key, operationId: SAVE_OPERATION_ID, actorUserId: actor.actorUserId,
        digest, response: result, at: now });
      await audit(tx, { workspace_id: workspaceId, actor_user_id: actor.actorUserId, operation_id: SAVE_OPERATION_ID, effect_class: "PROPOSE_CHANGE",
        target_ref: row.brief_revision_id, outcome: "APPLIED", reason_code: null, at: now });
      return result;
    });
  }
}
