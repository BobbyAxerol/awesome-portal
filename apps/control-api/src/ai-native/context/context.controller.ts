/**
 * S7-B2 route S7-9 `GET sessions/{sessionId}/compactions` (DX-216): the
 * COMPACTION checkpoints of a session, newest first, ids only, ETag
 * `private, no-cache`.
 *
 * Order of checks: feature gate (404 `AI_NATIVE_NOT_ENABLED`), Portal session
 * (401), zod `safeParse` of the path and query (400), then owner + membership
 * inside the service (one neutral 404). No flag of its own: while
 * `FEATURE_AI_NATIVE_CONTEXT_V1` is off nothing writes a COMPACTION and the
 * page is empty. It never returns turn text, prose or tool output.
 */

import { Controller, Get, Inject, Param, Query, Req, Res, UseFilters, UseGuards } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import { SessionGuard } from "../../facade/session.guard";
import { AiNativeEnabledGuard } from "../ai-native-enabled.guard";
import { type AiNativeMemoryHttpRequest, AiNativeMemoryErrorFilter, invalidMemoryRequest, sendTagged } from "../memory/memory.http";
import { AiNativeSessionIdSchema } from "../session.contract";
import { AiNativeCompactionListV1RequestSchema } from "./context.contract";
import { AiNativeContextService } from "./context.service";

@UseGuards(AiNativeEnabledGuard, SessionGuard)
@UseFilters(AiNativeMemoryErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeContextController {
  constructor(@Inject(AiNativeContextService) private readonly contexts: AiNativeContextService) {}

  @Get("sessions/:sessionId/compactions")
  async compactions(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Param("sessionId") rawSessionId: string, @Query() rawQuery: unknown) {
    if (!AiNativeSessionIdSchema.safeParse(rawSessionId).success) invalidMemoryRequest();
    const query = AiNativeCompactionListV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) invalidMemoryRequest();
    const { body, etag } = await this.contexts.compactions({ actorUserId: request.portalUser.userId }, rawSessionId, query.data.cursor);
    return sendTagged(reply, request, etag, body);
  }
}
