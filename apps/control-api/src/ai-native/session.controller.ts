/**
 * AI Native ANX-01 same-origin routes (`/api/v1/quantbt/ai-native/*`, openapi
 * `ai-native-session`): sessions, snapshot, SSE events, context, messages,
 * turn retry, task control, interaction reply, usage, activity.
 *
 * Order of checks on every route: feature gate (404 `AI_NATIVE_NOT_ENABLED`),
 * Portal session (401), origin + CSRF on writes, zod `safeParse` (typed 400),
 * then owner / membership inside the service transaction (neutral 404). GETs
 * revalidate with an ETag and `private, no-cache`.
 *
 * The browser never receives a provider payload, provider continuation, a
 * request key, a context plan, tool output, a relation name or SQL, and it
 * never chooses an id. Stop never cancels a QuantBT run.
 */

import { requestAuthorityOf } from "./authority/session-authority"; // A3-E
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";

import { AuthService } from "../auth/auth.service";
import { constantTimeEqual, sha256 } from "../auth/argon";
import { csrfCookieFrom, CSRF_HEADER, originAllowed } from "../auth/cookies";
import type { ControlApiConfig } from "../config";
import type { AuthSession, PortalUser } from "../domain";
import { SessionGuard } from "../facade/session.guard";
import { ifNoneMatchWeakly, sendRevalidatable } from "../research/etag";
import { CONTROL_API_CONFIG } from "../tokens";
import { AiNativeEnabledGuard } from "./ai-native-enabled.guard";
import { aiNativeErrorBody, AiNativeErrorFilter } from "./ai-native-error.filter";
import { AiNativeError } from "./ai-native.error";
import { AiNativeEventsFanout } from "./events.fanout";
import { AiNativeMessageService } from "./message.service";
import {
  type AiNativeErrorCode,
  type AiNativeEvent,
  AiNativeActivityListV1RequestSchema,
  AiNativeInteractionIdSchema,
  AiNativeInteractionCancelV1RequestSchema, // S12-P2A
  AiNativeInteractionReplyV1RequestSchema,
  AiNativeLastEventIdSchema,
  AiNativeMessageSendV1RequestSchema,
  AiNativeSessionContextPatchV1RequestSchema,
  AiNativeSessionCreateV1RequestSchema,
  AiNativeSessionEventsStreamV1RequestSchema,
  AiNativeSessionIdSchema,
  AiNativeSessionListV1RequestSchema,
  AiNativeSessionSnapshotGetV1RequestSchema,
  AiNativeTaskControlV1RequestSchema,
  AiNativeTaskIdSchema,
  AiNativeTurnIdSchema,
  AiNativeTurnRetryV1RequestSchema,
  AiNativeUsageGetV1RequestSchema,
} from "./session.contract";
import { AiNativeSessionService, boundWorkspaceId } from "./session.service";
import { AiNativeRuntimeSwitch } from "./runtime-switch";
// S7-B2 (DX-219): attempt context facts on the usage read.
import { AiNativeContextService } from "./context/context.service";

interface AiNativeHttpRequest extends FastifyRequest {
  portalUser: PortalUser;
  portalWorkspaceId: string;
  portalSession: AuthSession & { csrfSecretHash: string };
}

const STREAM_REPLAY_PAGE = 200;
const STREAM_REPLAY_MAXIMUM_PAGES = 10;
const STREAM_LIVE_BUFFER = 64;
const STREAM_REORDER_WINDOW = 16;
const HEARTBEAT_MS = 15_000;
const AUTH_CHECK_MS = 5_000;

function sendTagged(reply: FastifyReply, request: FastifyRequest, etag: string, body: unknown) {
  reply.header("cache-control", "private, no-cache");
  reply.header("etag", etag);
  if (ifNoneMatchWeakly(request.headers["if-none-match"], etag)) return reply.code(304).send();
  return reply.send(body);
}

@UseGuards(AiNativeEnabledGuard, SessionGuard)
@UseFilters(AiNativeErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeSessionController {
  constructor(
    @Inject(AiNativeSessionService) private readonly sessions: AiNativeSessionService,
    @Inject(AiNativeMessageService) private readonly messages: AiNativeMessageService,
    @Inject(AiNativeEventsFanout) private readonly fanout: AiNativeEventsFanout,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
    /** S7-B2 (DX-219): absent, or its flag off → the ANX-01 usage body. */
    @Optional() @Inject(AiNativeContextService) private readonly contexts: AiNativeContextService | null = null,
    /* S12-P10 (DX-344): an open stream ends when the runtime off switch is set, as a restart would end it; the reconnect meets the 404. */
    @Optional() @Inject(AiNativeRuntimeSwitch) private readonly runtime: Pick<AiNativeRuntimeSwitch, "off"> | null = null,
  ) {}

  @Get("sessions")
  async list(@Req() request: AiNativeHttpRequest, @Res() reply: FastifyReply, @Query() rawQuery: unknown) {
    const query = AiNativeSessionListV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) this.invalid("AI_NATIVE_SESSION_INVALID");
    // S12-P2B (DX-P2B-06): a named workspace must be the Portal session's (neutral 404 otherwise).
    const workspaceId = boundWorkspaceId(query.data.workspace_id, request.portalWorkspaceId);
    const page = await this.sessions.list(this.actor(request), workspaceId, query.data);
    return sendRevalidatable(reply, request, page);
  }

  @Post("sessions")
  @HttpCode(201)
  async create(@Req() request: AiNativeHttpRequest, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    const parsed = AiNativeSessionCreateV1RequestSchema.safeParse(body);
    if (!parsed.success) this.invalid("AI_NATIVE_SESSION_INVALID");
    return this.sessions.create(this.actor(request), parsed.data, request.portalWorkspaceId);
  }

  @Get("sessions/:sessionId/snapshot")
  async snapshot(@Req() request: AiNativeHttpRequest, @Res() reply: FastifyReply, @Param("sessionId") rawSessionId: string, @Query() rawQuery: unknown) {
    const sessionId = this.sessionId(rawSessionId, "AI_NATIVE_SNAPSHOT_INVALID");
    const query = AiNativeSessionSnapshotGetV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) this.invalid("AI_NATIVE_SNAPSHOT_INVALID");
    // S6-B1 (DX-184): optional explicit selection (membership + session ownership are checked by the experiment axis; unreadable falls back).
    const selection = {
      ...(query.data.experiment_id !== undefined ? { experimentId: query.data.experiment_id } : {}),
      ...(query.data.node_id !== undefined ? { nodeId: query.data.node_id } : {}),
    };
    const { body, etag } = await this.sessions.snapshot(this.actor(request), sessionId, query.data.view_context_id ?? null, selection);
    return sendTagged(reply, request, etag, body);
  }

  @Patch("sessions/:sessionId/context")
  async patchContext(@Req() request: AiNativeHttpRequest, @Param("sessionId") rawSessionId: string, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    const sessionId = this.sessionId(rawSessionId, "AI_NATIVE_CONTEXT_INVALID");
    const parsed = AiNativeSessionContextPatchV1RequestSchema.safeParse(body);
    if (!parsed.success) this.invalid("AI_NATIVE_CONTEXT_INVALID");
    return this.sessions.patchContext(this.actor(request), sessionId, parsed.data);
  }

  @Post("sessions/:sessionId/messages")
  @HttpCode(202)
  async send(@Req() request: AiNativeHttpRequest, @Param("sessionId") rawSessionId: string, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    const sessionId = this.sessionId(rawSessionId, "AI_NATIVE_MESSAGE_INVALID");
    const parsed = AiNativeMessageSendV1RequestSchema.safeParse(body);
    if (!parsed.success) this.invalid("AI_NATIVE_MESSAGE_INVALID");
    return this.messages.send(this.actor(request), sessionId, parsed.data);
  }

  /** DX-30: a new attempt of the same agent turn; never a re-send of the text as a new message. */
  @Post("turns/:turnId/retry")
  @HttpCode(202)
  async retry(@Req() request: AiNativeHttpRequest, @Param("turnId") rawTurnId: string, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    if (!AiNativeTurnIdSchema.safeParse(rawTurnId).success) this.invalid("AI_NATIVE_TURN_INVALID");
    const parsed = AiNativeTurnRetryV1RequestSchema.safeParse(body);
    if (!parsed.success) this.invalid("AI_NATIVE_TURN_INVALID");
    return this.messages.retry(this.actor(request), rawTurnId, parsed.data);
  }

  @Post("tasks/:taskId/control")
  @HttpCode(200)
  async control(@Req() request: AiNativeHttpRequest, @Param("taskId") rawTaskId: string, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    if (!AiNativeTaskIdSchema.safeParse(rawTaskId).success) this.invalid("AI_NATIVE_TASK_INVALID");
    const parsed = AiNativeTaskControlV1RequestSchema.safeParse(body);
    if (!parsed.success) this.invalid("AI_NATIVE_TASK_INVALID");
    return this.messages.control(this.actor(request), rawTaskId, parsed.data);
  }

  @Post("interactions/:interactionId/reply")
  @HttpCode(200)
  async reply(@Req() request: AiNativeHttpRequest, @Param("interactionId") rawInteractionId: string, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    if (!AiNativeInteractionIdSchema.safeParse(rawInteractionId).success) this.invalid("AI_NATIVE_INTERACTION_INVALID");
    const parsed = AiNativeInteractionReplyV1RequestSchema.safeParse(body);
    if (!parsed.success) this.invalid("AI_NATIVE_INTERACTION_INVALID");
    return this.messages.reply(this.actor(request), rawInteractionId, parsed.data);
  }

  /** S12-P2A (QF-SH-13) `aiNativeInteractionCancelV1`: close a waiting card with no answer and no default action; the task stops. */
  @Post("interactions/:interactionId/cancel")
  @HttpCode(200)
  async cancelInteraction(@Req() request: AiNativeHttpRequest, @Param("interactionId") rawInteractionId: string, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    if (!AiNativeInteractionIdSchema.safeParse(rawInteractionId).success) this.invalid("AI_NATIVE_INTERACTION_INVALID");
    const parsed = AiNativeInteractionCancelV1RequestSchema.safeParse(body);
    if (!parsed.success) this.invalid("AI_NATIVE_INTERACTION_INVALID");
    return this.messages.cancelInteraction(this.actor(request), rawInteractionId, parsed.data);
  }

  @Get("sessions/:sessionId/usage")
  async usage(@Req() request: AiNativeHttpRequest, @Res() reply: FastifyReply, @Param("sessionId") rawSessionId: string, @Query() rawQuery: unknown) {
    const sessionId = this.sessionId(rawSessionId, "AI_NATIVE_USAGE_INVALID");
    if (!AiNativeUsageGetV1RequestSchema.safeParse(rawQuery ?? {}).success) this.invalid("AI_NATIVE_USAGE_INVALID");
    const usage = await this.sessions.usage(this.actor(request), sessionId);
    // S7-B2 (DX-219): attempt rows gain the stored `context` facts while FEATURE_AI_NATIVE_CONTEXT_V1 is on (no recompute).
    const { body, etag } = this.contexts?.contextEnabled() ? await this.contexts.widenUsage(this.actor(request), sessionId, usage.body, usage.etag) : usage;
    return sendTagged(reply, request, etag, body);
  }

  @Get("sessions/:sessionId/activity")
  async activity(@Req() request: AiNativeHttpRequest, @Res() reply: FastifyReply, @Param("sessionId") rawSessionId: string, @Query() rawQuery: unknown) {
    const sessionId = this.sessionId(rawSessionId, "AI_NATIVE_ACTIVITY_INVALID");
    const query = AiNativeActivityListV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) this.invalid("AI_NATIVE_ACTIVITY_INVALID");
    const { body, etag } = await this.sessions.activity(this.actor(request), sessionId, query.data);
    return sendTagged(reply, request, etag, body);
  }

  /**
   * SSE: `ai_native.event` frames with `id: <sequence>`, resuming strictly
   * after `after_seq` (or `Last-Event-ID` when the query has none). The live
   * subscription opens before the durable replay so nothing falls between
   * them; a full live buffer, a replay longer than the bound, or a write the
   * socket does not accept ends the stream with one terminal `ai_native.gap`
   * and the client reads the snapshot. No unbounded per-viewer queue exists.
   */
  @Get("sessions/:sessionId/events")
  async events(@Req() request: AiNativeHttpRequest, @Res() reply: FastifyReply, @Param("sessionId") rawSessionId: string, @Query() rawQuery: unknown): Promise<void> {
    let close: () => void = () => undefined;
    try {
      const sessionId = this.sessionId(rawSessionId, "AI_NATIVE_EVENTS_INVALID");
      const query = AiNativeSessionEventsStreamV1RequestSchema.safeParse(rawQuery ?? {});
      if (!query.success) this.invalid("AI_NATIVE_EVENTS_INVALID");
      const actor = this.actor(request);
      const afterSequence = this.streamAfterSequence(request, query.data.after_seq);
      if (!(await this.sessions.canRead(actor, sessionId))) throw AiNativeError.notFound();

      let lastSent = afterSequence;
      let loading = true;
      let overflowed = false;
      let closed = false;
      let checking = false;
      let heartbeat: NodeJS.Timeout | undefined;
      let monitor: NodeJS.Timeout | undefined;
      const pending: AiNativeEvent[] = [];
      let unsubscribe: () => void = () => undefined;
      const end = () => {
        if (closed) return;
        closed = true;
        if (heartbeat) clearInterval(heartbeat);
        if (monitor) clearInterval(monitor);
        unsubscribe();
        reply.raw.removeListener("close", end);
      };
      close = end;
      const terminal = (eventType: "ai_native.gap" | "auth.expired", reasonCode: string) => {
        if (closed) return;
        reply.raw.write(`event: ${eventType}\ndata: ${JSON.stringify({
          schema_version: "ai_native.event_stream.v1",
          event_type: eventType,
          terminal: true,
          reconnect_required: false,
          reason_code: reasonCode,
          last_sequence: lastSent,
        })}\n\n`);
        reply.raw.end();
        end();
      };
      // Two commits may publish out of order; hold a few frames until the sequence is contiguous.
      const reorder = new Map<number, AiNativeEvent>();
      const write = (event: AiNativeEvent): boolean => {
        const accepted = reply.raw.write(`id: ${event.sequence}\nevent: ai_native.event\ndata: ${JSON.stringify(event)}\n\n`);
        lastSent = event.sequence;
        if (!accepted) {
          terminal("ai_native.gap", "AI_NATIVE_DOWNSTREAM_BACKPRESSURE");
          return false;
        }
        return true;
      };
      const sendEvent = (event: AiNativeEvent): boolean => {
        if (closed) return false;
        if (event.sequence <= lastSent) return true;
        reorder.set(event.sequence, event);
        for (let next = reorder.get(lastSent + 1); next; next = reorder.get(lastSent + 1)) {
          reorder.delete(next.sequence);
          if (!write(next)) return false;
        }
        if (reorder.size > STREAM_REORDER_WINDOW) {
          // A hole that does not close: never skip silently; the client reads the snapshot.
          terminal("ai_native.gap", "AI_NATIVE_SEQUENCE_GAP");
          return false;
        }
        return true;
      };
      unsubscribe = this.fanout.subscribe(sessionId, (event) => {
        if (closed || event.sequence <= lastSent) return;
        if (loading) {
          if (pending.length >= STREAM_LIVE_BUFFER) overflowed = true;
          else pending.push(event);
          return;
        }
        sendEvent(event);
      });

      const replay: AiNativeEvent[] = [];
      let cursor = afterSequence;
      let truncated = false;
      for (let page = 0; page < STREAM_REPLAY_MAXIMUM_PAGES; page += 1) {
        const batch = await this.sessions.eventsAfter(actor, sessionId, cursor, STREAM_REPLAY_PAGE);
        replay.push(...batch);
        if (batch.length < STREAM_REPLAY_PAGE) break;
        cursor = batch[batch.length - 1].sequence;
        if (page === STREAM_REPLAY_MAXIMUM_PAGES - 1) truncated = true;
      }

      reply.hijack();
      reply.raw.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-store",
        "x-accel-buffering": "no",
        "x-content-type-options": "nosniff",
      });
      reply.raw.once("close", end);
      for (const event of replay) if (!sendEvent(event)) return;
      if (truncated) {
        terminal("ai_native.gap", "AI_NATIVE_REPLAY_TOO_LONG");
        return;
      }
      loading = false;
      if (overflowed) {
        terminal("ai_native.gap", "AI_NATIVE_LIVE_BUFFER_OVERFLOW");
        return;
      }
      for (const event of pending.sort((left, right) => left.sequence - right.sequence)) if (!sendEvent(event)) return;

      heartbeat = setInterval(() => {
        if (closed) return;
        const ok = reply.raw.write(`event: ai_native.heartbeat\ndata: ${JSON.stringify({
          schema_version: "ai_native.event_stream.v1", event_type: "ai_native.heartbeat", terminal: false,
        })}\n\n`);
        if (!ok) terminal("ai_native.gap", "AI_NATIVE_DOWNSTREAM_BACKPRESSURE");
      }, HEARTBEAT_MS);
      heartbeat.unref();
      monitor = setInterval(() => {
        if (closed || checking) return;
        if (this.runtime?.off()) {
          reply.raw.end();
          end();
          return;
        }
        checking = true;
        void Promise.all([
          this.auth.sessions.isActiveLease(request.portalSession.sessionId, request.portalSession.userId, request.portalSession.sessionVersion, new Date()),
          this.sessions.canRead(actor, sessionId),
        ]).then(([active, readable]) => {
          if (!active || !readable) terminal("auth.expired", "AI_NATIVE_SESSION_EXPIRED");
        }).catch(() => {
          reply.raw.end();
          end();
        }).finally(() => {
          checking = false;
        });
      }, AUTH_CHECK_MS);
      monitor.unref();
    } catch (error) {
      close();
      if (!reply.raw.headersSent) {
        const typed = error instanceof AiNativeError ? error : AiNativeError.unavailable("AI Native events are temporarily unavailable.");
        void reply.status(typed.status).send(aiNativeErrorBody(typed, request));
      } else {
        reply.raw.end();
      }
    }
  }

  // --------------------------------------------------------------- helpers

  private actor(request: AiNativeHttpRequest) {
    return { actorUserId: request.portalUser.userId, authority: requestAuthorityOf(request.portalSession) }; // A3-E (A3 §10.1)
  }

  private sessionId(raw: string, code: AiNativeErrorCode): string {
    const parsed = AiNativeSessionIdSchema.safeParse(raw);
    if (!parsed.success) this.invalid(code);
    return parsed.data;
  }

  private invalid(code: AiNativeErrorCode): never {
    throw new AiNativeError(code, "Invalid AI Native request.", 400);
  }

  private streamAfterSequence(request: FastifyRequest, queryCursor: number | undefined): number {
    if (queryCursor !== undefined) return queryCursor;
    const header = request.headers["last-event-id"];
    if (header === undefined || Array.isArray(header)) return 0;
    const parsed = AiNativeLastEventIdSchema.safeParse(header);
    if (!parsed.success || !Number.isSafeInteger(Number(header))) this.invalid("AI_NATIVE_EVENTS_INVALID");
    return Number(header);
  }

  private assertMutationSecurity(request: AiNativeHttpRequest): void {
    const origin = request.headers.origin;
    if (typeof origin !== "string" || !originAllowed(request, this.config.PORTAL_PUBLIC_ORIGIN)) {
      throw new AiNativeError("AI_NATIVE_CSRF_REJECTED", "Request origin is not allowed.", 403);
    }
    const rawHeader = request.headers[CSRF_HEADER];
    const header = typeof rawHeader === "string" ? rawHeader : undefined;
    const cookie = csrfCookieFrom(request);
    if (!header || !cookie || !constantTimeEqual(header, cookie)
      || !constantTimeEqual(sha256(header), request.portalSession.csrfSecretHash)) {
      throw new AiNativeError("AI_NATIVE_CSRF_REJECTED", "CSRF token is invalid.", 403);
    }
  }
}
