/**
 * S7-B2 context reads: the COMPACTION page of a session (route S7-9, DX-216)
 * and the attempt `context` facts on the usage read (DX-219).
 *
 * Both are reads of stored rows only: a compaction is projected from its
 * checkpoint payload (ids, states, receipts, closure counts; never turn text)
 * and an attempt's context is the `context_plan.context` the planner stored
 * (never recompiled). Owner + current membership, else the one neutral 404.
 * What this service never does: report an unknown cache counter as 0 (usage
 * counters stay `null` + availability), call a provider, or keep a Portal user.
 */

import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AiNativeClock } from "../clock";
import { ownedSession } from "../commands";
import type { AiNativeUsageSummary } from "../session.contract";
import { etagOf } from "../session.service";
import type { CheckpointRow } from "../session.store";
import { canonicalJson, sha256Digest } from "./canonical";
import type { CompactionPayload } from "./compaction";
import { attemptContextOf } from "./context-planner";
import { type AiNativeCompaction, type AiNativeCompactionPage, AiNativeCompactionPageSchema, AiNativeCompactionSchema } from "./context.contract";
import { AI_NATIVE_CONTEXT_READ_LIMITS, AI_NATIVE_CONTEXT_STORE, type AiNativeContextStore, type CompactionBoundary } from "./context.store";

const CompactionCursorSchema = z.object({
  v: z.literal(1),
  s: z.string().regex(/^ses_[a-z2-7]{20}$/),
  t: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  id: z.string().regex(/^chk_[a-z2-7]{20}$/),
}).strict();

export function encodeCompactionCursor(sessionId: string, boundary: CompactionBoundary): string {
  return Buffer.from(JSON.stringify({ v: 1, s: sessionId, t: boundary.createdAt, id: boundary.checkpointId }), "utf8").toString("base64url");
}

/** A cursor of another session, or one that does not decode, is a typed 400. */
export function decodeCompactionCursor(sessionId: string, cursor: string | undefined): CompactionBoundary | null {
  if (cursor === undefined) return null;
  let raw: unknown = null;
  try {
    raw = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    raw = null;
  }
  const parsed = CompactionCursorSchema.safeParse(raw);
  if (!parsed.success || parsed.data.s !== sessionId) throw new AiNativeError("AI_NATIVE_PROFILE_INVALID", "The compaction cursor is not valid.", 400);
  return { createdAt: parsed.data.t, checkpointId: parsed.data.id };
}

/** The browser projection of one COMPACTION checkpoint: ids only (DX-216); a payload that does not fit the contract is never served. */
export function toPublicCompaction(row: CheckpointRow): AiNativeCompaction {
  const payload = row.payload as unknown as CompactionPayload;
  const parsed = AiNativeCompactionSchema.safeParse({
    checkpoint_id: row.checkpoint_id,
    task_id: row.task_id,
    turn_id: row.turn_id,
    created_at_utc_ms: row.created_at,
    covers: payload?.covers,
    previous_compaction_id: payload?.previous_compaction_id ?? null,
    working_state: payload?.working_state,
    exposure_closure: payload?.exposure_closure
      ? { exposure_count: payload.exposure_closure.exposure_ids.length, policy: payload.exposure_closure.policy, truncated: payload.exposure_closure.truncated }
      : undefined,
    digest: payload?.digest,
  });
  if (!parsed.success) throw AiNativeError.unavailable("A stored compaction is not readable right now.");
  return parsed.data;
}

@Injectable()
export class AiNativeContextService {
  constructor(
    @Inject(AI_NATIVE_CONTEXT_STORE) private readonly store: AiNativeContextStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE_CONTEXT_V1">,
  ) {}

  /** DX-219 applies while context v1 is on; off, the usage body stays ANX-01 byte for byte. */
  contextEnabled(): boolean {
    return this.config.FEATURE_AI_NATIVE_CONTEXT_V1 === "true";
  }

  /** S7-9: COMPACTION checkpoints of the session, newest first, ≤ 50 per page. */
  async compactions(actor: { actorUserId: string }, sessionId: string, cursor: string | undefined): Promise<{ body: AiNativeCompactionPage; etag: string }> {
    const before = decodeCompactionCursor(sessionId, cursor);
    const limit = AI_NATIVE_CONTEXT_READ_LIMITS.compactionPage;
    const rows = await this.store.withActor({ actorUserId: actor.actorUserId }, "read", async (unit) => {
      await ownedSession(unit.session, actor.actorUserId, sessionId);
      return unit.context.compactionsOf(sessionId, before, limit + 1);
    });
    const page = rows.slice(0, limit);
    const more = rows.length > limit;
    const last = page.at(-1);
    const items = page.map(toPublicCompaction);
    const etag = etagOf("compactions", [sessionId, cursor ?? null, items.map((item) => item.checkpoint_id), actor.actorUserId]);
    const body = AiNativeCompactionPageSchema.parse({
      schema_version: "ai_native.compaction_page.v1",
      session_id: sessionId,
      items,
      as_of_utc_ms: this.clock.now(),
      complete: !more,
      continuation: more && last ? encodeCompactionCursor(sessionId, { createdAt: last.created_at, checkpointId: last.checkpoint_id }) : null,
      etag,
    });
    return { body, etag };
  }

  /**
   * DX-219: each attempt row of the usage summary gains the `context` its plan
   * stored (absent for an ANX-01 plan); counters and availability are left as
   * the usage service computed them (unknown cache categories stay null).
   */
  async widenUsage(actor: { actorUserId: string }, sessionId: string, body: AiNativeUsageSummary, etag: string): Promise<{ body: AiNativeUsageSummary; etag: string }> {
    const plans = await this.store.withActor({ actorUserId: actor.actorUserId }, "read", async (unit) => {
      await ownedSession(unit.session, actor.actorUserId, sessionId);
      return unit.context.attemptPlans(sessionId, AI_NATIVE_CONTEXT_READ_LIMITS.attemptPlans);
    });
    const contexts = new Map(plans.map((row) => [row.attempt_id, attemptContextOf(row.context_plan)]));
    const widened: AiNativeUsageSummary = {
      ...body,
      tasks: body.tasks.map((task) => ({
        ...task,
        attempts: task.attempts.map((attempt) => {
          const context = contexts.get(attempt.attempt_id) ?? null;
          return context ? { ...attempt, context } : attempt;
        }),
      })),
    };
    const digest = sha256Digest(canonicalJson([...contexts.entries()].filter(([, context]) => context !== null).sort(([left], [right]) => (left < right ? -1 : 1))));
    return { body: widened, etag: etagOf("usage-context", [etag, digest]) };
  }
}
