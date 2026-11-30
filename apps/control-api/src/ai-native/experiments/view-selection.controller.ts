/**
 * S10-B1 (BR-78, DX-S10-B1-6) · `POST /api/v1/quantbt/ai-native/sessions/{sessionId}/view-contexts/{viewContextId}/selection`
 * (operation `aiNativeViewSelectionSetV1`).
 *
 * Order of checks: `FEATURE_AI_NATIVE` (404 `AI_NATIVE_NOT_ENABLED`),
 * `FEATURE_AI_NATIVE_CONTEXT_V1` (404 `AI_NATIVE_CONTEXT_V1_NOT_ENABLED`,
 * before the session guard, so the flag off looks like an absent route),
 * Portal session (401), origin + CSRF, zod `safeParse` (typed 400
 * `AI_NATIVE_SELECTION_INVALID`), then ownership in the service (one neutral
 * 404 `AI_NATIVE_SELECTION_NOT_FOUND` for a missing or foreign session,
 * experiment or node). 200 with the stored selection; `replayed: true` when
 * nothing changed.
 */

import { Body, type CanActivate, Controller, HttpCode, Inject, Injectable, Param, Post, Req, UseFilters, UseGuards } from "@nestjs/common";
import type { FastifyRequest } from "fastify";

import { constantTimeEqual, sha256 } from "../../auth/argon";
import { csrfCookieFrom, CSRF_HEADER, originAllowed } from "../../auth/cookies";
import type { ControlApiConfig } from "../../config";
import type { AuthSession, PortalUser } from "../../domain";
import { SessionGuard } from "../../facade/session.guard";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeEnabledGuard } from "../ai-native-enabled.guard";
import { AiNativeErrorFilter } from "../ai-native-error.filter";
import { AiNativeError } from "../ai-native.error";
import {
  AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE,
  AiNativeSessionIdSchema,
  AiNativeViewContextIdSchema,
  AiNativeViewSelectionSetV1RequestSchema,
} from "../session.contract";
import { AiNativeViewSelectionService } from "./view-selection.service";

interface AiNativeSelectionHttpRequest extends FastifyRequest {
  portalUser: PortalUser;
  portalWorkspaceId: string;
  portalSession: AuthSession & { csrfSecretHash: string };
}

/** `FEATURE_AI_NATIVE_CONTEXT_V1` off: 404 before the session guard, like the module gate. */
@Injectable()
export class AiNativeContextV1EnabledGuard implements CanActivate {
  constructor(@Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE_CONTEXT_V1">) {}

  canActivate(): boolean {
    if (this.config.FEATURE_AI_NATIVE_CONTEXT_V1 !== "true") {
      throw new AiNativeError("AI_NATIVE_CONTEXT_V1_NOT_ENABLED", AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, 404);
    }
    return true;
  }
}

@UseGuards(AiNativeEnabledGuard, AiNativeContextV1EnabledGuard, SessionGuard)
@UseFilters(AiNativeErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeViewSelectionController {
  constructor(
    @Inject(AiNativeViewSelectionService) private readonly selections: AiNativeViewSelectionService,
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
  ) {}

  @Post("sessions/:sessionId/view-contexts/:viewContextId/selection")
  @HttpCode(200)
  async set(@Req() request: AiNativeSelectionHttpRequest, @Param("sessionId") rawSessionId: string, @Param("viewContextId") rawViewContextId: string,
    @Body() body: unknown) {
    this.assertMutationSecurity(request);
    const sessionId = AiNativeSessionIdSchema.safeParse(rawSessionId);
    const viewContextId = AiNativeViewContextIdSchema.safeParse(rawViewContextId);
    const parsed = AiNativeViewSelectionSetV1RequestSchema.safeParse(body);
    if (!sessionId.success || !viewContextId.success || !parsed.success) {
      throw new AiNativeError("AI_NATIVE_SELECTION_INVALID", "Invalid AI Native selection request.", 400);
    }
    return this.selections.set({ actorUserId: request.portalUser.userId, workspaceId: request.portalWorkspaceId }, sessionId.data, viewContextId.data, parsed.data);
  }

  /** The same origin + double-submit CSRF proof as the session controller's writes. */
  private assertMutationSecurity(request: AiNativeSelectionHttpRequest): void {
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
