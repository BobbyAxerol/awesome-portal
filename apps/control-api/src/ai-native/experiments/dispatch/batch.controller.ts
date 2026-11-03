/**
 * S6-B2 same-origin routes 12–15 (`/api/v1/quantbt/ai-native/*`, openapi
 * `ai-native-session`, S6_COMMON §Routes):
 * - 12 `POST experiments/{experimentId}/dispatch`
 *   (`aiNativeExperimentDispatchRemainingV1`, `Run the rest`): also
 *   `FEATURE_AI_NATIVE_DISPATCH` and `FEATURE_AI_NATIVE_BATCH`; 202 after the
 *   bounded synchronous dispatch of one node, 200 replay;
 * - 13 `POST experiments/{experimentId}/controls`
 *   (`aiNativeExperimentControlV1`): `FEATURE_AI_NATIVE_BATCH`; 200 receipt;
 * - 14 `POST approvals/{approvalId}/revoke` (`aiNativeApprovalRevokeV1`):
 *   `FEATURE_AI_NATIVE_BATCH`; 200 receipt;
 * - 15 `POST commands/{commandId}/cancel-run` (`aiNativeCommandRunCancelV1`):
 *   `FEATURE_AI_NATIVE_RUN_CANCEL` (404 `AI_NATIVE_RUN_CANCEL_NOT_ENABLED`
 *   before the session guard; the REAL-runtime check is the service's);
 *   202 receipt, 200 replay.
 * - S11-B5 (BR-76) `POST experiments/{experimentId}/continuation`
 *   (`aiNativeExperimentContinuationV1`) on the route 12 controller (dispatch
 *   and batch flags): START / STOP of the consented continuation; 200
 *   receipt (a replay answers the same derived continuation).
 *
 * Order of checks as routes 7–9: flags (404 before the session guard),
 * Portal session (401), origin + CSRF, id grammar and zod `safeParse` (typed
 * 400 `AI_NATIVE_EXPERIMENTS_INVALID`), then ownership, seq and gates inside
 * the service (one neutral 404 / 403). Writes answer `no-store`.
 *
 * The PortalUser of the request goes to the pacing read, the dispatcher and
 * the upstream cancel for that call only (Q-02); nothing here keeps it.
 */

import { requestAuthorityOf } from "../../authority/session-authority"; // A3-E
import { Body, type CanActivate, Controller, Inject, Injectable, Param, Post, Req, Res, UseFilters, UseGuards } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import type { ControlApiConfig } from "../../../config";
import { SessionGuard } from "../../../facade/session.guard";
import { CONTROL_API_CONFIG } from "../../../tokens";
import { AiNativeEnabledGuard } from "../../ai-native-enabled.guard";
import { AiNativeError } from "../../ai-native.error";
import { AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, AiNativeApprovalIdSchema, AiNativeCommandIdSchema, AiNativeExperimentIdSchema } from "../../session.contract";
import {
  AiNativeApprovalRevokeV1RequestSchema,
  AiNativeCommandRunCancelV1RequestSchema,
  AiNativeExperimentControlV1RequestSchema,
  AiNativeExperimentDispatchRemainingV1RequestSchema,
  AiNativeExperimentContinuationV1RequestSchema, // S11-B5
} from "../experiments.contract";
import { AiNativeBatchEnabledGuard, AiNativeDispatchEnabledGuard, AiNativeExperimentsEnabledGuard } from "../experiments.controller";
import { actorOf, AiNativeCommandsErrorFilter, type AiNativeCommandsHttpRequest, assertMutationSecurity, invalid, requestIdOf } from "./commands.controller";
import { AiNativeExperimentControlsService } from "./controls.service";
import { AiNativeDispatchRemainingService } from "./dispatch-remaining.service";
import { AiNativeApprovalRevokeService } from "./revoke.service";
import { AiNativeRunCancelService } from "./run-cancel.service";
import { AiNativeBatchContinuationService } from "./continuation.service"; // S11-B5

/** `FEATURE_AI_NATIVE_RUN_CANCEL` off (default): route 15 answers 404 before the session guard; the S5 copy stays. */
@Injectable()
export class AiNativeRunCancelEnabledGuard implements CanActivate {
  constructor(@Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE_RUN_CANCEL">) {}

  canActivate(): boolean {
    if (this.config.FEATURE_AI_NATIVE_RUN_CANCEL !== "true") {
      throw new AiNativeError("AI_NATIVE_RUN_CANCEL_NOT_ENABLED", AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, 404);
    }
    return true;
  }
}

function grammar(schema: { safeParse(value: unknown): { success: boolean } }, raw: string): void {
  if (!schema.safeParse(raw).success) invalid();
}

/** Route 12, behind the dispatch and batch flags. */
@UseGuards(AiNativeEnabledGuard, AiNativeExperimentsEnabledGuard, AiNativeDispatchEnabledGuard, AiNativeBatchEnabledGuard, SessionGuard)
@UseFilters(AiNativeCommandsErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeExperimentDispatchRemainingController {
  constructor(
    @Inject(AiNativeDispatchRemainingService) private readonly remaining: AiNativeDispatchRemainingService,
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
    /* S11-B5 (BR-76) */ @Inject(AiNativeBatchContinuationService) private readonly continuations: AiNativeBatchContinuationService,
  ) {}

  /** Route 12 `aiNativeExperimentDispatchRemainingV1`: one node per request; `202 · dispatch intent · not a run`; 200 replay. */
  @Post("experiments/:experimentId/dispatch")
  async dispatch(@Req() request: AiNativeCommandsHttpRequest, @Res() reply: FastifyReply, @Param("experimentId") raw: string, @Body() body: unknown) {
    assertMutationSecurity(request, this.config.PORTAL_PUBLIC_ORIGIN);
    grammar(AiNativeExperimentIdSchema, raw);
    const parsed = AiNativeExperimentDispatchRemainingV1RequestSchema.safeParse(body);
    if (!parsed.success) invalid();
    const { result, replayed } = await this.remaining.dispatchRemaining(request.portalUser, actorOf(request), raw, parsed.data, requestIdOf(request));
    return reply.code(replayed ? 200 : 202).header("cache-control", "no-store").send(result);
  }

  /** S11-B5 (BR-76) `aiNativeExperimentContinuationV1`: START / STOP of the consented continuation; never dispatches by itself; 200 receipt. */
  @Post("experiments/:experimentId/continuation")
  async continuation(@Req() request: AiNativeCommandsHttpRequest, @Res() reply: FastifyReply, @Param("experimentId") raw: string, @Body() body: unknown) {
    assertMutationSecurity(request, this.config.PORTAL_PUBLIC_ORIGIN);
    grammar(AiNativeExperimentIdSchema, raw);
    const parsed = AiNativeExperimentContinuationV1RequestSchema.safeParse(body);
    if (!parsed.success) invalid();
    const { receipt } = await this.continuations.continuation(actorOf(request), raw, parsed.data, requestAuthorityOf(request.portalSession) /* A3-E */);
    return reply.code(200).header("cache-control", "no-store").send(receipt);
  }
}

/** Routes 13 and 14, behind the batch flag. */
@UseGuards(AiNativeEnabledGuard, AiNativeExperimentsEnabledGuard, AiNativeBatchEnabledGuard, SessionGuard)
@UseFilters(AiNativeCommandsErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeExperimentControlsController {
  constructor(
    @Inject(AiNativeExperimentControlsService) private readonly controls: AiNativeExperimentControlsService,
    @Inject(AiNativeApprovalRevokeService) private readonly revocations: AiNativeApprovalRevokeService,
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
  ) {}

  /** Route 13 `aiNativeExperimentControlV1`: the acknowledgment; never dispatches, never touches a run. */
  @Post("experiments/:experimentId/controls")
  async control(@Req() request: AiNativeCommandsHttpRequest, @Res() reply: FastifyReply, @Param("experimentId") raw: string, @Body() body: unknown) {
    assertMutationSecurity(request, this.config.PORTAL_PUBLIC_ORIGIN);
    grammar(AiNativeExperimentIdSchema, raw);
    const parsed = AiNativeExperimentControlV1RequestSchema.safeParse(body);
    if (!parsed.success) invalid();
    const { receipt } = await this.controls.control(actorOf(request), raw, parsed.data);
    return reply.code(200).header("cache-control", "no-store").send(receipt);
  }

  /** Route 14 `aiNativeApprovalRevokeV1`: the approving actor only; admitted runs continue. */
  @Post("approvals/:approvalId/revoke")
  async revoke(@Req() request: AiNativeCommandsHttpRequest, @Res() reply: FastifyReply, @Param("approvalId") raw: string, @Body() body: unknown) {
    assertMutationSecurity(request, this.config.PORTAL_PUBLIC_ORIGIN);
    grammar(AiNativeApprovalIdSchema, raw);
    const parsed = AiNativeApprovalRevokeV1RequestSchema.safeParse(body);
    if (!parsed.success) invalid();
    const { receipt } = await this.revocations.revoke(actorOf(request), raw, parsed.data);
    return reply.code(200).header("cache-control", "no-store").send(receipt);
  }
}

/** Route 15, behind its own flag (default off, REAL runtime only). */
@UseGuards(AiNativeEnabledGuard, AiNativeExperimentsEnabledGuard, AiNativeRunCancelEnabledGuard, SessionGuard)
@UseFilters(AiNativeCommandsErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeCommandRunCancelController {
  constructor(
    @Inject(AiNativeRunCancelService) private readonly cancels: AiNativeRunCancelService,
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
  ) {}

  /** Route 15 `aiNativeCommandRunCancelV1`: the upstream receipt verbatim; the command state never changes. */
  @Post("commands/:commandId/cancel-run")
  async cancelRun(@Req() request: AiNativeCommandsHttpRequest, @Res() reply: FastifyReply, @Param("commandId") raw: string, @Body() body: unknown) {
    assertMutationSecurity(request, this.config.PORTAL_PUBLIC_ORIGIN);
    grammar(AiNativeCommandIdSchema, raw);
    const parsed = AiNativeCommandRunCancelV1RequestSchema.safeParse(body);
    if (!parsed.success) invalid();
    const { receipt, replayed } = await this.cancels.cancel(request.portalUser, actorOf(request), raw, parsed.data, requestIdOf(request));
    return reply.code(replayed ? 200 : 202).header("cache-control", "no-store").send(receipt);
  }
}
