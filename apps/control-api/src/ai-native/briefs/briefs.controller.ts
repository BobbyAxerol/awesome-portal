/**
 * S11-F1 routes: the session research brief `GET sessions/{sessionId}/brief`
 * and `POST sessions/{sessionId}/brief/revisions` (01 `Edit brief`).
 *
 * Order of checks: feature gate (404 `AI_NATIVE_NOT_ENABLED`), the context v1
 * gate (404 `AI_NATIVE_CONTEXT_V1_NOT_ENABLED`), Portal session (401), origin
 * + CSRF on the write, zod `safeParse` (400), then ownership and membership
 * inside the service (one neutral 404). A replay answers 200 with the stored
 * receipt, a new revision 201, a moved brief 409 with `current_brief_seq`.
 */

import { Body, Controller, Get, Inject, Param, Post, Query, Req, Res, UseFilters, UseGuards } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import type { ControlApiConfig } from "../../config";
import { SessionGuard } from "../../facade/session.guard";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeEnabledGuard } from "../ai-native-enabled.guard";
import { AiNativeContextV1EnabledGuard } from "../experiments/view-selection.controller";
import { type AiNativeMemoryHttpRequest, AiNativeMemoryErrorFilter, assertMemoryMutation, invalidMemoryRequest, sendTagged } from "../memory/memory.http";
import { AiNativeSessionIdSchema } from "../session.contract";
import { AiNativeSessionBriefGetV1RequestSchema, AiNativeSessionBriefSaveV1RequestSchema } from "./briefs.contract";
import { AiNativeBriefsService } from "./briefs.service";

function sessionIdOf(raw: string): string {
  if (!AiNativeSessionIdSchema.safeParse(raw).success) invalidMemoryRequest();
  return raw;
}

@UseGuards(AiNativeEnabledGuard, AiNativeContextV1EnabledGuard, SessionGuard)
@UseFilters(AiNativeMemoryErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeBriefController {
  constructor(
    @Inject(AiNativeBriefsService) private readonly briefs: AiNativeBriefsService,
    @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "PORTAL_PUBLIC_ORIGIN">,
  ) {}

  @Get("sessions/:sessionId/brief")
  async read(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Param("sessionId") rawSessionId: string, @Query() rawQuery: unknown) {
    const sessionId = sessionIdOf(rawSessionId);
    if (!AiNativeSessionBriefGetV1RequestSchema.safeParse(rawQuery ?? {}).success) invalidMemoryRequest();
    const { body, etag } = await this.briefs.read({ actorUserId: request.portalUser.userId }, request.portalWorkspaceId, sessionId);
    return sendTagged(reply, request, etag, body);
  }

  @Post("sessions/:sessionId/brief/revisions")
  async save(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Param("sessionId") rawSessionId: string, @Body() body: unknown) {
    assertMemoryMutation(request, this.config);
    const sessionId = sessionIdOf(rawSessionId);
    const parsed = AiNativeSessionBriefSaveV1RequestSchema.safeParse(body);
    if (!parsed.success) invalidMemoryRequest();
    const result = await this.briefs.save({ actorUserId: request.portalUser.userId }, request.portalWorkspaceId, sessionId, parsed.data);
    return reply.code(result.replayed ? 200 : 201).header("cache-control", "no-store").send(result);
  }
}
