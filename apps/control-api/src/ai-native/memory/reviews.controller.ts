/**
 * S7-B1 routes S7-1 `POST reviews` (202 new attempt · 200 replay) and S7-2
 * `GET reviews/{reviewId}` (derived state, ETag `private, no-cache`).
 *
 * Order of checks: feature gate (404 `AI_NATIVE_NOT_ENABLED`), reviews gate
 * (404 `AI_NATIVE_REVIEWS_NOT_ENABLED`), Portal session (401), origin + CSRF
 * on the write, zod `safeParse` (400), then membership / ownership inside the
 * service (one neutral 404). No Portal user outlives the response: the model
 * exchange runs in the turn worker with ids only.
 */

import { requestAuthorityOf } from "../authority/session-authority"; // A3-E
import { Body, Controller, Get, Inject, Param, Post, Req, Res, UseFilters, UseGuards } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import type { ControlApiConfig } from "../../config";
import { SessionGuard } from "../../facade/session.guard";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeEnabledGuard } from "../ai-native-enabled.guard";
import { AiNativeReviewIdSchema } from "../session.contract";
import { AiNativeReviewRequestV1RequestSchema } from "./memory.contract";
import {
  type AiNativeMemoryHttpRequest,
  AiNativeMemoryErrorFilter,
  AiNativeReviewsEnabledGuard,
  assertMemoryMutation,
  invalidMemoryRequest,
  sendTagged,
} from "./memory.http";
import { AiNativeReviewsService } from "./reviews.service";

@UseGuards(AiNativeEnabledGuard, AiNativeReviewsEnabledGuard, SessionGuard)
@UseFilters(AiNativeMemoryErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeReviewsController {
  constructor(
    @Inject(AiNativeReviewsService) private readonly reviews: AiNativeReviewsService,
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
  ) {}

  @Post("reviews")
  async request(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Body() body: unknown) {
    assertMemoryMutation(request, this.config);
    const parsed = AiNativeReviewRequestV1RequestSchema.safeParse(body);
    if (!parsed.success) invalidMemoryRequest();
    const receipt = await this.reviews.request({ actorUserId: request.portalUser.userId, authority: requestAuthorityOf(request.portalSession) /* A3-E */ },
      request.portalWorkspaceId, parsed.data);
    return reply.code(receipt.replayed ? 200 : 202).send(receipt);
  }

  @Get("reviews/:reviewId")
  async get(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Param("reviewId") rawReviewId: string) {
    if (!AiNativeReviewIdSchema.safeParse(rawReviewId).success) invalidMemoryRequest();
    const { body, etag } = await this.reviews.get({ actorUserId: request.portalUser.userId }, request.portalWorkspaceId, rawReviewId);
    return sendTagged(reply, request, etag, body);
  }
}
