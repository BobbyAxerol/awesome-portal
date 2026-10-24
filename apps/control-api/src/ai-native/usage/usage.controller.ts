/**
 * S8-D1 route S8-6 (DX-248, Q-15): `GET usage/actor?workspace_id&from_utc_ms`
 * (`aiNativeActorUsageGetV1`, schema owner S8-B1).
 *
 * Order of checks: feature gate (404 `AI_NATIVE_NOT_ENABLED`), usage v2 gate
 * (404 `AI_NATIVE_USAGE_V2_NOT_ENABLED` while FEATURE_AI_NATIVE_USAGE_V2 is
 * off), Portal session (401), zod `safeParse` (400 `AI_NATIVE_USAGE_INVALID`),
 * then workspace membership inside the service (neutral 404). The answer is
 * the actor's own sessions only (workspace totals wait for a permission the
 * codebase grants, BR-101); ETag with `private, no-cache`.
 *
 * S11-B4 (BR-101): `GET usage/totals` (`aiNativeUsageTotalsGetV1`) answers
 * workspace totals only to the existing Portal ADMIN role; no new permission.
 */

import { type CanActivate, Controller, Get, Inject, Injectable, Query, Req, Res, UseFilters, UseGuards } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import type { ControlApiConfig } from "../../config";
import { SessionGuard } from "../../facade/session.guard";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeEnabledGuard } from "../ai-native-enabled.guard";
import { AiNativeError } from "../ai-native.error";
import { type AiNativeMemoryHttpRequest, AiNativeMemoryErrorFilter, sendTagged } from "../memory/memory.http";
import { AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE } from "../session.contract";
import { AiNativeActorUsageGetV1RequestSchema, /* S11-B4 */ AiNativeUsageTotalsGetV1RequestSchema } from "./usage-v2.contract";
import { AiNativeUsageV2Service } from "./usage-v2.service";

/** DX-233: FEATURE_AI_NATIVE_USAGE_V2 off → 404 `AI_NATIVE_USAGE_V2_NOT_ENABLED` before the session guard. */
@Injectable()
export class AiNativeUsageV2EnabledGuard implements CanActivate {
  constructor(@Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE_USAGE_V2">) {}

  canActivate(): boolean {
    if (this.config.FEATURE_AI_NATIVE_USAGE_V2 !== "true") throw new AiNativeError("AI_NATIVE_USAGE_V2_NOT_ENABLED", AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, 404);
    return true;
  }
}

@UseGuards(AiNativeEnabledGuard, AiNativeUsageV2EnabledGuard, SessionGuard)
@UseFilters(AiNativeMemoryErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeUsageController {
  constructor(@Inject(AiNativeUsageV2Service) private readonly usage: AiNativeUsageV2Service) {}

  @Get("usage/actor")
  async actor(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Query() rawQuery: unknown) {
    const parsed = AiNativeActorUsageGetV1RequestSchema.safeParse(rawQuery ?? {});
    if (!parsed.success) throw new AiNativeError("AI_NATIVE_USAGE_INVALID", "Invalid AI Native request.", 400);
    const { body, etag } = await this.usage.actorUsage({ actorUserId: request.portalUser.userId }, parsed.data.workspace_id, parsed.data.from_utc_ms);
    return sendTagged(reply, request, etag, body);
  }

  /**
   * S11-B4 (BR-101): `GET usage/totals?workspace_id&from_utc_ms&scope`. The workspace scope is answered only for the existing Portal
   * ADMIN role (evaluated here, a boolean crosses into the service); otherwise the actor's own totals with a typed reason.
   */
  @Get("usage/totals")
  async totals(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Query() rawQuery: unknown) {
    const parsed = AiNativeUsageTotalsGetV1RequestSchema.safeParse(rawQuery ?? {});
    if (!parsed.success) throw new AiNativeError("AI_NATIVE_USAGE_INVALID", "Invalid AI Native request.", 400);
    const mayReadWorkspaceTotals = request.portalUser.role === "ADMIN";
    const { body, etag } = await this.usage.totals({ actorUserId: request.portalUser.userId }, parsed.data.workspace_id, parsed.data.from_utc_ms, parsed.data.scope,
      mayReadWorkspaceTotals);
    return sendTagged(reply, request, etag, body);
  }
}
