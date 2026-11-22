/**
 * S12-P2A (QF-00-07) · `GET /api/v1/quantbt/ai-native/loop/summary`
 * (`aiNativeLoopSummaryGetV1`): the Loop Map's server counts of the reader's
 * own rows. Feature gate (404 `AI_NATIVE_NOT_ENABLED`), Portal session (401),
 * strict query (typed 400 `AI_NATIVE_SESSION_INVALID`), membership inside the
 * store unit (neutral 404). `workspace_id` absent → the Portal session's.
 * ETag + `private, no-cache`.
 */

import { Controller, Get, Inject, Query, Req, Res, UseFilters, UseGuards } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";

import type { PortalUser } from "../../domain";
import { SessionGuard } from "../../facade/session.guard";
import { ifNoneMatchWeakly } from "../../research/etag";
import { AiNativeEnabledGuard } from "../ai-native-enabled.guard";
import { AiNativeErrorFilter } from "../ai-native-error.filter";
import { AiNativeError } from "../ai-native.error";
import { AiNativeLoopSummaryGetV1RequestSchema } from "../session.contract";
import { AiNativeLoopSummaryService } from "./loop-summary.service";

interface AiNativeLoopHttpRequest extends FastifyRequest {
  portalUser: PortalUser;
  portalWorkspaceId: string;
}

@UseGuards(AiNativeEnabledGuard, SessionGuard)
@UseFilters(AiNativeErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeLoopSummaryController {
  constructor(@Inject(AiNativeLoopSummaryService) private readonly loop: AiNativeLoopSummaryService) {}

  @Get("loop/summary")
  async summary(@Req() request: AiNativeLoopHttpRequest, @Res() reply: FastifyReply, @Query() rawQuery: unknown) {
    const query = AiNativeLoopSummaryGetV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) throw new AiNativeError("AI_NATIVE_SESSION_INVALID", "Invalid AI Native request.", 400);
    const { body, etag } = await this.loop.summary({ actorUserId: request.portalUser.userId }, query.data.workspace_id ?? request.portalWorkspaceId);
    reply.header("cache-control", "private, no-cache");
    reply.header("etag", etag);
    if (ifNoneMatchWeakly(request.headers["if-none-match"], etag)) return reply.code(304).send();
    return reply.send(body);
  }
}
