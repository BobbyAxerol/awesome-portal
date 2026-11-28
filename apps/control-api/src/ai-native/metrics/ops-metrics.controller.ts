/**
 * S11-E1 (C3 leftover, BR-108) · `GET /api/v1/quantbt/ai-native/ops/metrics`
 * (`aiNativeOpsMetricsGetV1`).
 *
 * Order of checks: feature gate (404 `AI_NATIVE_NOT_ENABLED` while
 * FEATURE_AI_NATIVE is off), Portal session (401), then the existing Portal
 * ADMIN role decided here (a boolean crosses into the read service; no
 * Portal user goes further). A non-admin caller gets `NOT_PERMITTED` with no
 * values. ETag with `private, no-cache`; If-None-Match answers 304.
 *
 * A4-D (QA-07, QE-J10) · `GET /api/v1/quantbt/ai-native/ops/workers[?attempt_id]`
 * (`aiNativeOpsWorkersGetV1`): the separate worker instances and the claim
 * fence ledger (`worker-fleet.read.ts`), same gate, session and ADMIN order.
 */

import { Controller, Get, Inject, Optional, Query, Req, Res, UseFilters, UseGuards } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import { SessionGuard } from "../../facade/session.guard";
import { AiNativeEnabledGuard } from "../ai-native-enabled.guard";
import { AiNativeError } from "../ai-native.error";
import { type AiNativeMemoryHttpRequest, AiNativeMemoryErrorFilter, sendTagged } from "../memory/memory.http";
import { AiNativeOpsMetricsReadService } from "./ops-metrics.read";
import { AiNativeWorkerFleetReadService } from "./worker-fleet.read"; // A4-D

@UseGuards(AiNativeEnabledGuard, SessionGuard)
@UseFilters(AiNativeMemoryErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeOpsMetricsController {
  constructor(
    @Inject(AiNativeOpsMetricsReadService) private readonly metrics: AiNativeOpsMetricsReadService,
    /* A4-D: absent (a harness that builds the controller by hand) → the workers read answers 503. */
    @Optional() @Inject(AiNativeWorkerFleetReadService) private readonly fleet: AiNativeWorkerFleetReadService | null = null,
  ) {}

  @Get("ops/metrics")
  read(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply) {
    const { body, etag } = this.metrics.read(request.portalUser.role === "ADMIN");
    return sendTagged(reply, request, etag, body);
  }

  @Get("ops/workers")
  async workers(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Query("attempt_id") attemptId: unknown) {
    if (!this.fleet) throw AiNativeError.unavailable();
    const { body, etag } = await this.fleet.read(request.portalUser.role === "ADMIN", typeof attemptId === "string" ? attemptId : null);
    return sendTagged(reply, request, etag, body);
  }
}
