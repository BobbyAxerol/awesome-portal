/**
 * S12-P2A (QF-04-14) · `GET experiments/{experimentId}/continuation/runner`
 * (`aiNativeExperimentContinuationRunnerGetV1`): the three-axis projection of
 * the consented continuation (consent / execution / runner presence) and the
 * driver the page must follow. Behind the same flags as route 12 (AI Native,
 * experiments, dispatch, batch → 404 before the session guard), Portal
 * session (401), id grammar and an empty query (typed 400), then membership
 * inside the experiments unit (neutral 404). ETag + `private, no-cache`.
 *
 * What it never does: write, start the runner, or keep the PortalUser.
 */

import { Controller, Get, Inject, Param, Query, Req, Res, UseFilters, UseGuards } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import { SessionGuard } from "../../../facade/session.guard";
import { ifNoneMatchWeakly } from "../../../research/etag";
import { AiNativeEnabledGuard } from "../../ai-native-enabled.guard";
import { AiNativeExperimentIdSchema } from "../../session.contract";
import { AiNativeExperimentContinuationRunnerGetV1RequestSchema } from "../experiments.contract";
import { AiNativeBatchEnabledGuard, AiNativeDispatchEnabledGuard, AiNativeExperimentsEnabledGuard } from "../experiments.controller";
import { etagOf } from "../experiments.logic";
import { AiNativeBatchRunnerService } from "./batch-runner.service";
import { actorOf, AiNativeCommandsErrorFilter, type AiNativeCommandsHttpRequest, invalid } from "./commands.controller";

@UseGuards(AiNativeEnabledGuard, AiNativeExperimentsEnabledGuard, AiNativeDispatchEnabledGuard, AiNativeBatchEnabledGuard, SessionGuard)
@UseFilters(AiNativeCommandsErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeBatchRunnerController {
  constructor(@Inject(AiNativeBatchRunnerService) private readonly runner: AiNativeBatchRunnerService) {}

  @Get("experiments/:experimentId/continuation/runner")
  async status(@Req() request: AiNativeCommandsHttpRequest, @Res() reply: FastifyReply, @Param("experimentId") raw: string, @Query() rawQuery: unknown) {
    if (!AiNativeExperimentIdSchema.safeParse(raw).success) invalid();
    if (!AiNativeExperimentContinuationRunnerGetV1RequestSchema.safeParse(rawQuery ?? {}).success) invalid();
    const body = await this.runner.status(actorOf(request), raw);
    // The ETag ignores `as_of_utc_ms` and a heartbeat moving inside the presence window (PRESENT stays PRESENT).
    const { as_of_utc_ms: _asOf, runner_presence: presence, ...stable } = body;
    const etag = etagOf("batch_runner_status", { ...stable, presence: presence.state, presence_reason: presence.reason_code });
    reply.header("cache-control", "private, no-cache");
    reply.header("etag", etag);
    if (ifNoneMatchWeakly(request.headers["if-none-match"], etag)) return reply.code(304).send();
    return reply.send(body);
  }
}
