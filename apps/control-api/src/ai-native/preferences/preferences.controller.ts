/**
 * S12-P2B routes: the actor's own preferences `GET preferences` and
 * `POST preferences/revisions` (A2 §13.7; DX-P2B-05).
 *
 * Order of checks: feature gate (404 `AI_NATIVE_NOT_ENABLED`), Portal session
 * (401), origin + CSRF on the write, zod `safeParse` (400), then the service
 * (CAS 409, limits 422, profile 409). Both answers are `private, no-store`
 * with a strong ETag that folds the user id in; a GET answers 304 on a match.
 * There is no path parameter and no user id in the request: the row key is
 * the session's user, so no request can address another user's preferences.
 */

import { Body, Controller, Get, Inject, Post, Query, Req, Res, UseFilters, UseGuards } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import type { ControlApiConfig } from "../../config";
import { SessionGuard } from "../../facade/session.guard";
import { ifNoneMatchWeakly } from "../../research/etag";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeEnabledGuard } from "../ai-native-enabled.guard";
import { AiNativeError } from "../ai-native.error";
import { type AiNativeMemoryHttpRequest, AiNativeMemoryErrorFilter, assertMemoryMutation } from "../memory/memory.http";
import { AiNativeUserPreferencesGetV1RequestSchema, AiNativeUserPreferencesSaveV1RequestSchema } from "./preferences.contract";
import { AiNativePreferencesService } from "./preferences.service";

function invalid(): never {
  throw new AiNativeError("AI_NATIVE_PREFERENCES_INVALID", "Invalid AI Native request.", 400);
}

@UseGuards(AiNativeEnabledGuard, SessionGuard)
@UseFilters(AiNativeMemoryErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativePreferencesController {
  constructor(
    @Inject(AiNativePreferencesService) private readonly preferences: AiNativePreferencesService,
    @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "PORTAL_PUBLIC_ORIGIN">,
  ) {}

  @Get("preferences")
  async read(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Query() rawQuery: unknown) {
    if (!AiNativeUserPreferencesGetV1RequestSchema.safeParse(rawQuery ?? {}).success) invalid();
    const { body, etag } = await this.preferences.read({ actorUserId: request.portalUser.userId, workspaceId: request.portalWorkspaceId });
    reply.header("cache-control", "private, no-store");
    reply.header("etag", etag);
    if (ifNoneMatchWeakly(request.headers["if-none-match"], etag)) return reply.code(304).send();
    return reply.send(body);
  }

  @Post("preferences/revisions")
  async save(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Body() body: unknown) {
    assertMemoryMutation(request, this.config);
    const parsed = AiNativeUserPreferencesSaveV1RequestSchema.safeParse(body);
    if (!parsed.success) invalid();
    const result = await this.preferences.save({ actorUserId: request.portalUser.userId, workspaceId: request.portalWorkspaceId }, parsed.data);
    return reply.code(result.replayed ? 200 : 201).header("cache-control", "private, no-store").header("etag", result.preferences.etag).send(result);
  }
}
