/**
 * S11-F1 route `GET sessions/{sessionId}/baseline-comparability` (05
 * `Compare with baseline`): the comparability of the selected scope's
 * candidate and its declared baseline, derived from persisted rows on every
 * read (no upstream call), ETag `private, no-cache`.
 *
 * Order of checks: feature gate, readout gate (404
 * `AI_NATIVE_READOUT_NOT_ENABLED`), Portal session (401), zod `safeParse` of
 * the query (400), then ownership inside the readout selection (one neutral
 * 404). An unreadable explicit selection falls back without disclosure.
 */

import { Controller, Get, Inject, Param, Query, Req, Res, UseFilters, UseGuards } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import { SessionGuard } from "../../facade/session.guard";
import { AiNativeEnabledGuard } from "../ai-native-enabled.guard";
import { AiNativeSessionIdSchema } from "../session.contract";
import { AiNativeBaselineComparabilityGetV1RequestSchema } from "./baseline.contract";
import { AiNativeBaselineComparabilityService } from "./baseline.service";
import { type AiNativeMemoryHttpRequest, AiNativeMemoryErrorFilter, AiNativeReadoutEnabledGuard, invalidMemoryRequest, sendTagged } from "./memory.http";

@UseGuards(AiNativeEnabledGuard, AiNativeReadoutEnabledGuard, SessionGuard)
@UseFilters(AiNativeMemoryErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeBaselineComparabilityController {
  constructor(@Inject(AiNativeBaselineComparabilityService) private readonly baselines: AiNativeBaselineComparabilityService) {}

  @Get("sessions/:sessionId/baseline-comparability")
  async read(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Param("sessionId") rawSessionId: string, @Query() rawQuery: unknown) {
    if (!AiNativeSessionIdSchema.safeParse(rawSessionId).success) invalidMemoryRequest();
    const query = AiNativeBaselineComparabilityGetV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) invalidMemoryRequest();
    const { body, etag } = await this.baselines.read({ actorUserId: request.portalUser.userId }, request.portalWorkspaceId, rawSessionId,
      { experimentId: query.data.experiment_id, nodeId: query.data.node_id, runId: query.data.run_id });
    return sendTagged(reply, request, etag, body);
  }
}
