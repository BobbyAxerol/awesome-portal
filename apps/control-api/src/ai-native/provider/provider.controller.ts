/**
 * S8-B1 routes S8-1…S8-5 (DX-236, DX-239, DX-240):
 * `GET provider/capabilities`, `POST sessions/{sessionId}/provider`,
 * `POST provider/consents`, `POST provider/consents/{consentId}/revoke`,
 * `GET provider/consents`.
 *
 * Order of checks: feature gate (404 `AI_NATIVE_NOT_ENABLED`), provider gate
 * (404 `AI_NATIVE_PROVIDER_NOT_ENABLED` while `FEATURE_AI_NATIVE_PROVIDER` is
 * off), Portal session (401), origin + CSRF on writes, zod `safeParse` (400;
 * an unknown data class 422 `EGRESS_CLASS_INVALID`), then membership and
 * session ownership inside the service (one neutral 404). GETs answer an
 * ETag with `private, no-cache`. The capability read is a bounded bridge
 * call inside this request; a missing bridge is a typed absence, never 500.
 */

import { Body, type CanActivate, Controller, Get, Inject, Injectable, Param, Post, Query, Req, Res, UseFilters, UseGuards } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import type { ControlApiConfig } from "../../config";
import { SessionGuard } from "../../facade/session.guard";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeEnabledGuard } from "../ai-native-enabled.guard";
import { AiNativeError } from "../ai-native.error";
import { type AiNativeMemoryHttpRequest, AiNativeMemoryErrorFilter, assertMemoryMutation, sendTagged } from "../memory/memory.http";
import { AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, AiNativeEgressConsentIdSchema, AiNativeSessionIdSchema } from "../session.contract";
import {
  AiNativeEgressConsentCreateV1RequestSchema,
  AiNativeEgressConsentListV1RequestSchema,
  AiNativeEgressConsentRevokeV1RequestSchema,
  AiNativeProviderCapabilitiesGetV1RequestSchema,
  AiNativeSessionProviderSetV1RequestSchema,
} from "./provider.contract";
import { AiNativeProviderService } from "./provider.service";

/** DX-233: `FEATURE_AI_NATIVE_PROVIDER` off → 404 `AI_NATIVE_PROVIDER_NOT_ENABLED` before the session guard. */
@Injectable()
export class AiNativeProviderEnabledGuard implements CanActivate {
  constructor(@Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE_PROVIDER">) {}

  canActivate(): boolean {
    if (this.config.FEATURE_AI_NATIVE_PROVIDER !== "true") throw new AiNativeError("AI_NATIVE_PROVIDER_NOT_ENABLED", AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, 404);
    return true;
  }
}

function invalid(): never {
  throw new AiNativeError("AI_NATIVE_SESSION_INVALID", "Invalid AI Native request.", 400);
}

@UseGuards(AiNativeEnabledGuard, AiNativeProviderEnabledGuard, SessionGuard)
@UseFilters(AiNativeMemoryErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeProviderController {
  constructor(
    @Inject(AiNativeProviderService) private readonly provider: AiNativeProviderService,
    @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "PORTAL_PUBLIC_ORIGIN">,
  ) {}

  @Get("provider/capabilities")
  async capabilities(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Query() rawQuery: unknown) {
    const parsed = AiNativeProviderCapabilitiesGetV1RequestSchema.safeParse(rawQuery ?? {});
    if (!parsed.success) invalid();
    const { body, etag } = await this.provider.capabilitiesOf({ actorUserId: request.portalUser.userId }, parsed.data.session_id);
    return sendTagged(reply, request, etag, body);
  }

  @Post("sessions/:sessionId/provider")
  async setPreference(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Param("sessionId") rawSessionId: string, @Body() body: unknown) {
    assertMemoryMutation(request, this.config);
    if (!AiNativeSessionIdSchema.safeParse(rawSessionId).success) invalid();
    const parsed = AiNativeSessionProviderSetV1RequestSchema.safeParse(body);
    if (!parsed.success) invalid();
    const result = await this.provider.setPreference({ actorUserId: request.portalUser.userId }, rawSessionId, parsed.data);
    return reply.code(200).send(result);
  }

  @Post("provider/consents")
  async createConsent(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Body() body: unknown) {
    assertMemoryMutation(request, this.config);
    const parsed = AiNativeEgressConsentCreateV1RequestSchema.safeParse(body);
    if (!parsed.success) {
      if (parsed.error.issues.some((issue) => issue.path[0] === "classes")) {
        throw new AiNativeError("EGRESS_CLASS_INVALID", "The data classes are not valid.", 422);
      }
      invalid();
    }
    const result = await this.provider.createConsent({ actorUserId: request.portalUser.userId }, parsed.data);
    return reply.code(result.replayed ? 200 : 201).send(result);
  }

  @Post("provider/consents/:consentId/revoke")
  async revokeConsent(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Param("consentId") rawConsentId: string, @Body() body: unknown) {
    assertMemoryMutation(request, this.config);
    if (!AiNativeEgressConsentIdSchema.safeParse(rawConsentId).success) invalid();
    const parsed = AiNativeEgressConsentRevokeV1RequestSchema.safeParse(body);
    if (!parsed.success) invalid();
    const result = await this.provider.revokeConsent({ actorUserId: request.portalUser.userId }, rawConsentId, parsed.data);
    return reply.code(200).send(result);
  }

  @Get("provider/consents")
  async listConsents(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Query() rawQuery: unknown) {
    const parsed = AiNativeEgressConsentListV1RequestSchema.safeParse(rawQuery ?? {});
    if (!parsed.success) invalid();
    const { body, etag } = await this.provider.listConsents({ actorUserId: request.portalUser.userId }, parsed.data.session_id, parsed.data.cursor);
    return sendTagged(reply, request, etag, body);
  }
}
