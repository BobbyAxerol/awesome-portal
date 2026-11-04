/**
 * S11-E1 (C3 leftover, BR-108) · `GET /api/v1/quantbt/ai-native/ops/metrics`
 * (`aiNativeOpsMetricsGetV1`).
 *
 * Order of checks: feature gate (404 `AI_NATIVE_NOT_ENABLED` while
 * FEATURE_AI_NATIVE is off), Portal session (401), then the existing Portal
 * ADMIN role decided here (a boolean crosses into the read service; no
 * Portal user goes further). A non-admin caller gets `NOT_PERMITTED` with no
 * values. ETag with `private, no-cache`; If-None-Match answers 304.
 */

import { Controller, Get, Inject, Req, Res, UseFilters, UseGuards } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import { SessionGuard } from "../../facade/session.guard";
import { AiNativeEnabledGuard } from "../ai-native-enabled.guard";
import { type AiNativeMemoryHttpRequest, AiNativeMemoryErrorFilter, sendTagged } from "../memory/memory.http";
import { AiNativeOpsMetricsReadService } from "./ops-metrics.read";

@UseGuards(AiNativeEnabledGuard, SessionGuard)
@UseFilters(AiNativeMemoryErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeOpsMetricsController {
  constructor(@Inject(AiNativeOpsMetricsReadService) private readonly metrics: AiNativeOpsMetricsReadService) {}

  @Get("ops/metrics")
  read(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply) {
    const { body, etag } = this.metrics.read(request.portalUser.role === "ADMIN");
    return sendTagged(reply, request, etag, body);
  }
}
