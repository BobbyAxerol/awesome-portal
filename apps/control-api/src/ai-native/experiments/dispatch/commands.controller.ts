/**
 * S5-B2 same-origin routes 7–9 (`/api/v1/quantbt/ai-native/commands/*`,
 * openapi `ai-native-session`, S5_COMMON §Routes; guards per DX-155):
 * - 7 `GET commands/{commandId}` (`aiNativeCommandGetV1`): command read with
 *   a live run observation; `FEATURE_AI_NATIVE` + `FEATURE_AI_NATIVE_EXPERIMENTS`.
 * - 8 `POST commands/{commandId}/reconcile` (`aiNativeCommandReconcileV1`):
 *   same flags; run-id verify and lookup work with dispatch off, the replay
 *   step checks `FEATURE_AI_NATIVE_DISPATCH` inside the service.
 * - 9 `POST commands/{commandId}/dispatch` (`aiNativeCommandRetryDispatchV1`):
 *   also `FEATURE_AI_NATIVE_DISPATCH` (404 `AI_NATIVE_DISPATCH_NOT_ENABLED`).
 *
 * Order of checks: flags (404 before the session guard), Portal session
 * (401), origin + CSRF on writes, id grammar and zod `safeParse` (typed 400
 * `AI_NATIVE_EXPERIMENTS_INVALID`), then membership, ownership and the seq
 * inside the service transaction (one neutral 404 / 403 message). GET
 * revalidates with an ETag (the observation time is outside it) and
 * `private, no-cache`; writes answer `no-store`. Upstream failures are
 * command states with native fields, never an HTTP error of these routes.
 *
 * The PortalUser of the request is handed to the services for that call
 * only (Q-02); nothing here keeps it. S6-B2 exports the request helpers and
 * the error filter for routes 12–15 (`batch.controller.ts`).
 */

import {
  type ArgumentsHost,
  Body,
  Catch,
  Controller,
  type ExceptionFilter,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";

import { constantTimeEqual, sha256 } from "../../../auth/argon";
import { csrfCookieFrom, CSRF_HEADER, originAllowed } from "../../../auth/cookies";
import type { ControlApiConfig } from "../../../config";
import type { AuthSession, PortalUser } from "../../../domain";
import { SessionGuard } from "../../../facade/session.guard";
import { newUlid } from "../../../id";
import { ifNoneMatchWeakly } from "../../../research/etag";
import { CONTROL_API_CONFIG } from "../../../tokens";
import { AiNativeEnabledGuard } from "../../ai-native-enabled.guard";
import { aiNativeErrorBody } from "../../ai-native-error.filter";
import { AiNativeError } from "../../ai-native.error";
import { AiNativeCommandIdSchema } from "../../session.contract";
import {
  AiNativeCommandGetV1RequestSchema,
  AiNativeCommandReconcileV1RequestSchema,
  AiNativeCommandRetryDispatchV1RequestSchema,
} from "../experiments.contract";
import { AiNativeDispatchEnabledGuard, AiNativeExperimentsEnabledGuard } from "../experiments.controller";
import { AiNativeCommandReadService } from "./command-read.service";
import { commandsErrorDetails } from "./dispatch.errors";
import { AiNativeCommandsService } from "./reconcile.service";

export interface AiNativeCommandsHttpRequest extends FastifyRequest {
  portalUser: PortalUser;
  portalWorkspaceId: string;
  portalSession: AuthSession & { csrfSecretHash: string };
}

/** The module envelope plus the command `details` (current seq, retry after, flags). */
@Catch(AiNativeError)
export class AiNativeCommandsErrorFilter implements ExceptionFilter {
  catch(exception: AiNativeError, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const reply = context.getResponse<FastifyReply>();
    const request = context.getRequest<FastifyRequest>();
    const details = commandsErrorDetails(exception);
    if (typeof details?.retry_after_seconds === "number") reply.header("retry-after", String(Math.max(1, Math.ceil(details.retry_after_seconds))));
    void reply.status(exception.status).send(details ? { ...aiNativeErrorBody(exception, request), details } : aiNativeErrorBody(exception, request));
  }
}

export function invalid(): never {
  throw new AiNativeError("AI_NATIVE_EXPERIMENTS_INVALID", "Invalid AI Native experiments request.", 400);
}

function commandId(raw: string): void {
  if (!AiNativeCommandIdSchema.safeParse(raw).success) invalid();
}

export function actorOf(request: AiNativeCommandsHttpRequest) {
  return { actorUserId: request.portalUser.userId, workspaceId: request.portalWorkspaceId };
}

export function requestIdOf(request: FastifyRequest): string {
  const value = request.headers["x-request-id"];
  return typeof value === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(value) ? value : newUlid("req");
}

/** The same origin + double-submit CSRF proof as the experiments controller's writes. */
export function assertMutationSecurity(request: AiNativeCommandsHttpRequest, publicOrigin: string): void {
  const origin = request.headers.origin;
  if (typeof origin !== "string" || !originAllowed(request, publicOrigin)) {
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

/** Routes 7 and 8. */
@UseGuards(AiNativeEnabledGuard, AiNativeExperimentsEnabledGuard, SessionGuard)
@UseFilters(AiNativeCommandsErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeCommandsController {
  constructor(
    @Inject(AiNativeCommandReadService) private readonly reads: AiNativeCommandReadService,
    @Inject(AiNativeCommandsService) private readonly commands: AiNativeCommandsService,
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
  ) {}

  /** Route 7 `aiNativeCommandGetV1`: store facts + live observation; nothing persisted. */
  @Get("commands/:commandId")
  async get(@Req() request: AiNativeCommandsHttpRequest, @Res() reply: FastifyReply, @Param("commandId") raw: string, @Query() rawQuery: unknown) {
    commandId(raw);
    if (!AiNativeCommandGetV1RequestSchema.safeParse(rawQuery ?? {}).success) invalid();
    const read = await this.reads.read(request.portalUser, actorOf(request), raw);
    reply.header("cache-control", "private, no-cache");
    reply.header("etag", read.etag);
    if (ifNoneMatchWeakly(request.headers["if-none-match"], read.etag)) return reply.code(304).send();
    return reply.send(read);
  }

  /** Route 8 `aiNativeCommandReconcileV1`: 200 `{ reconcile, command }` (one `rcl_` per call; replay answers the stored one). */
  @Post("commands/:commandId/reconcile")
  async reconcile(@Req() request: AiNativeCommandsHttpRequest, @Res() reply: FastifyReply, @Param("commandId") raw: string, @Body() body: unknown) {
    assertMutationSecurity(request, this.config.PORTAL_PUBLIC_ORIGIN);
    commandId(raw);
    const parsed = AiNativeCommandReconcileV1RequestSchema.safeParse(body);
    if (!parsed.success) invalid();
    const result = await this.commands.reconcile(request.portalUser, actorOf(request), raw, parsed.data, requestIdOf(request));
    return reply.code(200).header("cache-control", "no-store").send(result);
  }
}

/** Route 9, behind the dispatch flag as well. */
@UseGuards(AiNativeEnabledGuard, AiNativeExperimentsEnabledGuard, AiNativeDispatchEnabledGuard, SessionGuard)
@UseFilters(AiNativeCommandsErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeCommandDispatchController {
  constructor(
    @Inject(AiNativeCommandsService) private readonly commands: AiNativeCommandsService,
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
  ) {}

  /** Route 9 `aiNativeCommandRetryDispatchV1`: 202 `202 · dispatch intent · not a run` after the bounded synchronous dispatch; 200 replay. */
  @Post("commands/:commandId/dispatch")
  async dispatch(@Req() request: AiNativeCommandsHttpRequest, @Res() reply: FastifyReply, @Param("commandId") raw: string, @Body() body: unknown) {
    assertMutationSecurity(request, this.config.PORTAL_PUBLIC_ORIGIN);
    commandId(raw);
    const parsed = AiNativeCommandRetryDispatchV1RequestSchema.safeParse(body);
    if (!parsed.success) invalid();
    const { result, replayed } = await this.commands.retryDispatch(request.portalUser, actorOf(request), raw, parsed.data, requestIdOf(request));
    return reply.code(replayed ? 200 : 202).header("cache-control", "no-store").send(result);
  }
}
