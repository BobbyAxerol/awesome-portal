/**
 * S7-B1 route S7-3 `GET sessions/{sessionId}/readout` (DX-200): the readout
 * of the selected scope, derived from persisted rows on every read (no
 * upstream call, Q-18), ETag `private, no-cache`.
 *
 * Order of checks: feature gate, readout gate (404
 * `AI_NATIVE_READOUT_NOT_ENABLED`), Portal session (401), zod `safeParse` of
 * the query (400), then ownership inside the service (one neutral 404). An
 * unreadable explicit selection falls back without disclosure.
 */

import { Controller, Get, Inject, Param, Query, Req, Res, UseFilters, UseGuards } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import { SessionGuard } from "../../facade/session.guard";
import { AiNativeEnabledGuard } from "../ai-native-enabled.guard";
import { AiNativeSessionIdSchema } from "../session.contract";
import { AiNativeReadoutGetV1RequestSchema } from "./memory.contract";
import { type AiNativeMemoryHttpRequest, AiNativeMemoryErrorFilter, AiNativeReadoutEnabledGuard, invalidMemoryRequest, sendTagged } from "./memory.http";
import { AiNativeReadoutService } from "./readout.service";

@UseGuards(AiNativeEnabledGuard, AiNativeReadoutEnabledGuard, SessionGuard)
@UseFilters(AiNativeMemoryErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeReadoutController {
  constructor(@Inject(AiNativeReadoutService) private readonly readouts: AiNativeReadoutService) {}

  @Get("sessions/:sessionId/readout")
  async readout(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Param("sessionId") rawSessionId: string, @Query() rawQuery: unknown) {
    if (!AiNativeSessionIdSchema.safeParse(rawSessionId).success) invalidMemoryRequest();
    const query = AiNativeReadoutGetV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) invalidMemoryRequest();
    const { body, etag } = await this.readouts.read({ actorUserId: request.portalUser.userId }, request.portalWorkspaceId, rawSessionId,
      { experimentId: query.data.experiment_id, nodeId: query.data.node_id, runId: query.data.run_id });
    return sendTagged(reply, request, etag, body);
  }
}
