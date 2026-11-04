/**
 * A3-G (A3 §12.1 B1) · `GET /api/v1/quantbt/ai-native/run-origins?run_ids=a,b`
 * (`aiNativeRunOriginsGetV1`). Feature gate (404 `AI_NATIVE_NOT_ENABLED`),
 * experiments gate (404 `AI_NATIVE_EXPERIMENTS_NOT_ENABLED`), Portal session
 * (401), strict query (typed 400 `AI_NATIVE_SESSION_INVALID`: 1–50 distinct run
 * ids), membership inside the store unit (neutral 404). `workspace_id` absent →
 * the Portal session's; a named one must be it. ETag + `private, no-cache`.
 */

import { Controller, Get, Inject, Query, Req, Res, UseFilters, UseGuards } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";

import type { PortalUser } from "../../domain";
import { SessionGuard } from "../../facade/session.guard";
import { ifNoneMatchWeakly } from "../../research/etag";
import { AiNativeEnabledGuard } from "../ai-native-enabled.guard";
import { AiNativeErrorFilter } from "../ai-native-error.filter";
import { AiNativeError } from "../ai-native.error";
import { AiNativeExperimentsEnabledGuard } from "../experiments/experiments.controller";
import { AiNativeRunOriginsGetV1RequestSchema } from "../session.contract";
import { boundWorkspaceId } from "../session.service";
import { AiNativeRunOriginsService } from "./run-origins.service";

interface AiNativeRunOriginsHttpRequest extends FastifyRequest {
  portalUser: PortalUser;
  portalWorkspaceId: string;
}

@UseGuards(AiNativeEnabledGuard, AiNativeExperimentsEnabledGuard, SessionGuard)
@UseFilters(AiNativeErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeRunOriginsController {
  constructor(@Inject(AiNativeRunOriginsService) private readonly origins: AiNativeRunOriginsService) {}

  @Get("run-origins")
  async read(@Req() request: AiNativeRunOriginsHttpRequest, @Res() reply: FastifyReply, @Query() rawQuery: unknown) {
    const query = AiNativeRunOriginsGetV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) throw new AiNativeError("AI_NATIVE_SESSION_INVALID", "Invalid AI Native request.", 400);
    const workspaceId = boundWorkspaceId(query.data.workspace_id, request.portalWorkspaceId);
    const { body, etag } = await this.origins.read({ actorUserId: request.portalUser.userId }, workspaceId, query.data.run_ids);
    reply.header("cache-control", "private, no-cache");
    reply.header("etag", etag);
    if (ifNoneMatchWeakly(request.headers["if-none-match"], etag)) return reply.code(304).send();
    return reply.send(body);
  }
}
