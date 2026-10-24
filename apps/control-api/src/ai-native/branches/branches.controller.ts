/**
 * S11-B4 routes: research branches (BR-85) `POST` / `GET
 * sessions/{sessionId}/branches` and the evaluation scope (BR-112) `GET
 * sessions/{sessionId}/evaluation-scope` and `POST
 * sessions/{sessionId}/evaluation-scope/retrospective`.
 *
 * Order of checks: feature gate (404 `AI_NATIVE_NOT_ENABLED`), the branch
 * gate (404 `AI_NATIVE_BRANCHES_NOT_ENABLED` while
 * `FEATURE_AI_NATIVE_BRANCHES` or `FEATURE_AI_NATIVE_CONTEXT_V1` is off) or
 * the context v1 gate (404 `AI_NATIVE_CONTEXT_V1_NOT_ENABLED`), Portal session
 * (401), origin + CSRF on writes, zod `safeParse` (400), then ownership and
 * membership inside the service (one neutral 404). A replay answers 200 with
 * the stored receipt, a new branch 201, a scope switch 201.
 */

import { Body, type CanActivate, Controller, Get, Inject, Injectable, Param, Post, Query, Req, Res, UseFilters, UseGuards } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import type { ControlApiConfig } from "../../config";
import { SessionGuard } from "../../facade/session.guard";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeEnabledGuard } from "../ai-native-enabled.guard";
import { AiNativeError } from "../ai-native.error";
import { AiNativeContextV1EnabledGuard } from "../experiments/view-selection.controller";
import { type AiNativeMemoryHttpRequest, AiNativeMemoryErrorFilter, assertMemoryMutation, invalidMemoryRequest, sendTagged } from "../memory/memory.http";
import { AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, AiNativeSessionIdSchema } from "../session.contract";
import {
  AiNativeEvaluationScopeGetV1RequestSchema,
  AiNativeEvaluationScopeSwitchV1RequestSchema,
  AiNativeSessionBranchCreateV1RequestSchema,
  AiNativeSessionBranchListV1RequestSchema,
} from "./branches.contract";
import { AiNativeBranchesService } from "./branches.service";

/** BR-85: `FEATURE_AI_NATIVE_BRANCHES` (needs `FEATURE_AI_NATIVE_CONTEXT_V1`) off → 404 `AI_NATIVE_BRANCHES_NOT_ENABLED` before the session guard. */
@Injectable()
export class AiNativeBranchesEnabledGuard implements CanActivate {
  constructor(@Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE_BRANCHES" | "FEATURE_AI_NATIVE_CONTEXT_V1">) {}

  canActivate(): boolean {
    if (this.config.FEATURE_AI_NATIVE_BRANCHES !== "true" || this.config.FEATURE_AI_NATIVE_CONTEXT_V1 !== "true") {
      throw new AiNativeError("AI_NATIVE_BRANCHES_NOT_ENABLED", AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, 404);
    }
    return true;
  }
}

function sessionIdOf(raw: string): string {
  if (!AiNativeSessionIdSchema.safeParse(raw).success) invalidMemoryRequest();
  return raw;
}

@UseGuards(AiNativeEnabledGuard, AiNativeBranchesEnabledGuard, SessionGuard)
@UseFilters(AiNativeMemoryErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeBranchesController {
  constructor(
    @Inject(AiNativeBranchesService) private readonly branches: AiNativeBranchesService,
    @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "PORTAL_PUBLIC_ORIGIN">,
  ) {}

  @Post("sessions/:sessionId/branches")
  async create(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Param("sessionId") rawSessionId: string, @Body() body: unknown) {
    assertMemoryMutation(request, this.config);
    const sessionId = sessionIdOf(rawSessionId);
    const parsed = AiNativeSessionBranchCreateV1RequestSchema.safeParse(body);
    if (!parsed.success) invalidMemoryRequest();
    const result = await this.branches.create({ actorUserId: request.portalUser.userId }, request.portalWorkspaceId, sessionId, parsed.data);
    return reply.code(result.replayed ? 200 : 201).header("cache-control", "no-store").send(result);
  }

  @Get("sessions/:sessionId/branches")
  async list(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Param("sessionId") rawSessionId: string, @Query() rawQuery: unknown) {
    const sessionId = sessionIdOf(rawSessionId);
    if (!AiNativeSessionBranchListV1RequestSchema.safeParse(rawQuery ?? {}).success) invalidMemoryRequest();
    const { body, etag } = await this.branches.list({ actorUserId: request.portalUser.userId }, request.portalWorkspaceId, sessionId);
    return sendTagged(reply, request, etag, body);
  }
}

@UseGuards(AiNativeEnabledGuard, AiNativeContextV1EnabledGuard, SessionGuard)
@UseFilters(AiNativeMemoryErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeEvaluationScopeController {
  constructor(
    @Inject(AiNativeBranchesService) private readonly branches: AiNativeBranchesService,
    @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "PORTAL_PUBLIC_ORIGIN">,
  ) {}

  @Get("sessions/:sessionId/evaluation-scope")
  async read(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Param("sessionId") rawSessionId: string, @Query() rawQuery: unknown) {
    const sessionId = sessionIdOf(rawSessionId);
    if (!AiNativeEvaluationScopeGetV1RequestSchema.safeParse(rawQuery ?? {}).success) invalidMemoryRequest();
    const { body, etag } = await this.branches.scope({ actorUserId: request.portalUser.userId }, request.portalWorkspaceId, sessionId);
    return sendTagged(reply, request, etag, body);
  }

  @Post("sessions/:sessionId/evaluation-scope/retrospective")
  async switchRetrospective(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Param("sessionId") rawSessionId: string, @Body() body: unknown) {
    assertMemoryMutation(request, this.config);
    const sessionId = sessionIdOf(rawSessionId);
    const parsed = AiNativeEvaluationScopeSwitchV1RequestSchema.safeParse(body);
    if (!parsed.success) invalidMemoryRequest();
    const result = await this.branches.switchRetrospective({ actorUserId: request.portalUser.userId }, request.portalWorkspaceId, sessionId, parsed.data);
    return reply.code(result.replayed ? 200 : 201).header("cache-control", "no-store").send(result);
  }
}
