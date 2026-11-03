/**
 * S5-B1 same-origin routes 1–6 (`/api/v1/quantbt/ai-native/*`, openapi
 * `ai-native-session`): experiments, plan compile / read and the approval
 * (dispatch intent). Routes 7–9 (command read, reconcile, retry dispatch)
 * belong to S5-B2 (`dispatch/**`).
 *
 * Order of checks on every route: `FEATURE_AI_NATIVE` (404
 * `AI_NATIVE_NOT_ENABLED`), `FEATURE_AI_NATIVE_EXPERIMENTS` (404
 * `AI_NATIVE_EXPERIMENTS_NOT_ENABLED`), route 6 also
 * `FEATURE_AI_NATIVE_DISPATCH` (404 `AI_NATIVE_DISPATCH_NOT_ENABLED`), Portal
 * session (401), origin + CSRF on writes, zod `safeParse` (typed 400
 * `AI_NATIVE_EXPERIMENTS_INVALID`), then the upstream dependency flags
 * (DX-155, 409 `DISPATCH_DEPENDENCY_REQUIRED`) before any write, membership,
 * and ownership inside the service transaction (one neutral 404 / 403
 * message for missing, foreign and denied). GETs revalidate with an ETag and
 * `private, no-cache`; writes answer `no-store`.
 *
 * The PortalUser of the request is handed to the compile reads and to the
 * dispatcher for that call only (Q-02); nothing here keeps it.
 *
 * What these routes never do: take an id, seq, digest, author, state, actor,
 * expiry or workspace of record from the browser; preflight on a read; turn
 * a 202 into "a run exists" (`202 · dispatch intent · not a run`); or turn a
 * 409 into a silent overwrite (the current head rides on the refusal).
 *
 * S6-B1: routes 10 (`remaining-plan`) and 11 (`steer`) behind
 * `FEATURE_AI_NATIVE_BATCH` as well (404 `AI_NATIVE_BATCH_NOT_ENABLED` before
 * the session guard, `AiNativeBatchEnabledGuard`, reused by S6-B2); routes
 * 4 / 6 / 3 are widened in the service (batch spec, batch receipt, detail).
 */

import {
  type ArgumentsHost,
  Body,
  type CanActivate,
  Catch,
  Controller,
  type ExceptionFilter,
  Get,
  Inject,
  Injectable,
  Optional,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";

import { constantTimeEqual, sha256 } from "../../auth/argon";
import { csrfCookieFrom, CSRF_HEADER, originAllowed } from "../../auth/cookies";
import type { ControlApiConfig } from "../../config";
import type { AuthSession, PortalUser } from "../../domain";
import { SessionGuard } from "../../facade/session.guard";
import { newUlid } from "../../id";
import { ifNoneMatchWeakly } from "../../research/etag";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeEnabledGuard } from "../ai-native-enabled.guard";
import { aiNativeErrorBody } from "../ai-native-error.filter";
import { AiNativeError } from "../ai-native.error";
import { AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, AiNativeExperimentIdSchema, AiNativePlanRevisionIdSchema } from "../session.contract";
import {
  AiNativeExperimentApproveV1RequestSchema,
  AiNativeExperimentCreateV1RequestSchema,
  AiNativeExperimentFullVerificationRecordV1RequestSchema, // A3 W2D
  AiNativeExperimentGetV1RequestSchema,
  AiNativeExperimentListV1RequestSchema,
  AiNativePlanCompileV1RequestSchema,
  AiNativePlanGetV1RequestSchema,
  // S6-B1
  AiNativePlanSteerV1RequestSchema,
  AiNativeRemainingPlanV1RequestSchema,
} from "./experiments.contract";
import { experimentsErrorDetails } from "./experiments.errors";
import { AiNativeExperimentsService } from "./experiments.service";
import { AiNativeFullVerificationService } from "./full-verification.service"; // A3 W2D

interface AiNativeExperimentsHttpRequest extends FastifyRequest {
  portalUser: PortalUser;
  portalWorkspaceId: string;
  portalSession: AuthSession & { csrfSecretHash: string };
}

/** `FEATURE_AI_NATIVE_EXPERIMENTS` off: 404 before the session guard, like the module gate. */
@Injectable()
export class AiNativeExperimentsEnabledGuard implements CanActivate {
  constructor(@Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE_EXPERIMENTS">) {}

  canActivate(): boolean {
    if (this.config.FEATURE_AI_NATIVE_EXPERIMENTS !== "true") {
      throw new AiNativeError("AI_NATIVE_EXPERIMENTS_NOT_ENABLED", AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, 404);
    }
    return true;
  }
}

/** `FEATURE_AI_NATIVE_DISPATCH` off: approval (route 6) and B2's dispatch routes answer 404 before the session guard. */
@Injectable()
export class AiNativeDispatchEnabledGuard implements CanActivate {
  constructor(@Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE_DISPATCH">) {}

  canActivate(): boolean {
    if (this.config.FEATURE_AI_NATIVE_DISPATCH !== "true") {
      throw new AiNativeError("AI_NATIVE_DISPATCH_NOT_ENABLED", AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, 404);
    }
    return true;
  }
}

/** S6-B1: `FEATURE_AI_NATIVE_BATCH` off: the batch routes (10–14) answer 404 before the session guard; batch history stays readable. */
@Injectable()
export class AiNativeBatchEnabledGuard implements CanActivate {
  constructor(@Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE_BATCH">) {}

  canActivate(): boolean {
    if (this.config.FEATURE_AI_NATIVE_BATCH !== "true") {
      throw new AiNativeError("AI_NATIVE_BATCH_NOT_ENABLED", AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, 404);
    }
    return true;
  }
}

/** The module envelope plus `experimentsErrorDetails`; `retry-after` only when upstream gave one. */
@Catch(AiNativeError)
export class AiNativeExperimentsErrorFilter implements ExceptionFilter {
  catch(exception: AiNativeError, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const reply = context.getResponse<FastifyReply>();
    const request = context.getRequest<FastifyRequest>();
    const details = experimentsErrorDetails(exception);
    if (typeof details?.retry_after_seconds === "number") reply.header("retry-after", String(Math.max(1, Math.ceil(details.retry_after_seconds))));
    void reply.status(exception.status).send(details ? { ...aiNativeErrorBody(exception, request), details } : aiNativeErrorBody(exception, request));
  }
}

function sendTagged(reply: FastifyReply, request: FastifyRequest, etag: string, body: unknown) {
  reply.header("cache-control", "private, no-cache");
  reply.header("etag", etag);
  if (ifNoneMatchWeakly(request.headers["if-none-match"], etag)) return reply.code(304).send();
  return reply.send(body);
}

function sendWrite(reply: FastifyReply, status: number, body: unknown) {
  return reply.code(status).header("cache-control", "no-store").send(body);
}

function actorOf(request: AiNativeExperimentsHttpRequest) {
  return { actorUserId: request.portalUser.userId, workspaceId: request.portalWorkspaceId };
}

function invalid(): never {
  throw new AiNativeError("AI_NATIVE_EXPERIMENTS_INVALID", "Invalid AI Native experiments request.", 400);
}

function requestIdOf(request: FastifyRequest): string {
  const value = request.headers["x-request-id"];
  return typeof value === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(value) ? value : newUlid("req");
}

/** The same origin + double-submit CSRF proof as the session controller's writes. */
function assertMutationSecurity(request: AiNativeExperimentsHttpRequest, publicOrigin: string): void {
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

function experimentId(raw: string): void {
  if (!AiNativeExperimentIdSchema.safeParse(raw).success) invalid();
}

/** Routes 1–5. */
@UseGuards(AiNativeEnabledGuard, AiNativeExperimentsEnabledGuard, SessionGuard)
@UseFilters(AiNativeExperimentsErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeExperimentsController {
  constructor(
    @Inject(AiNativeExperimentsService) private readonly experiments: AiNativeExperimentsService,
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
    /* A3 W2D: absent (a focused test module) → the route answers the neutral 404 of a disabled feature. */
    @Optional() @Inject(AiNativeFullVerificationService) private readonly fullVerifications: AiNativeFullVerificationService | null = null,
  ) {}

  /** Route 1 `aiNativeExperimentCreateV1`: 201 (+ revision 1 compiled when `spec` is given) · 200 replay. */
  @Post("experiments")
  async create(@Req() request: AiNativeExperimentsHttpRequest, @Res() reply: FastifyReply, @Body() body: unknown) {
    assertMutationSecurity(request, this.config.PORTAL_PUBLIC_ORIGIN);
    const parsed = AiNativeExperimentCreateV1RequestSchema.safeParse(body);
    if (!parsed.success) invalid();
    const { result, replayed } = await this.experiments.create(request.portalUser, actorOf(request), parsed.data);
    return sendWrite(reply, replayed ? 200 : 201, result);
  }

  /** Route 2 `aiNativeExperimentListV1`. */
  @Get("experiments")
  async list(@Req() request: AiNativeExperimentsHttpRequest, @Res() reply: FastifyReply, @Query() rawQuery: unknown) {
    const query = AiNativeExperimentListV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) invalid();
    const page = await this.experiments.list(actorOf(request), query.data);
    return sendTagged(reply, request, page.etag, page);
  }

  /** Route 3 `aiNativeExperimentGetV1`: experiment + revision headers + approvals + command summaries (database only). */
  @Get("experiments/:experimentId")
  async get(@Req() request: AiNativeExperimentsHttpRequest, @Res() reply: FastifyReply, @Param("experimentId") raw: string, @Query() rawQuery: unknown) {
    experimentId(raw);
    if (!AiNativeExperimentGetV1RequestSchema.safeParse(rawQuery ?? {}).success) invalid();
    const detail = await this.experiments.get(actorOf(request), raw);
    return sendTagged(reply, request, detail.etag, detail);
  }

  /** Route 4 `aiNativePlanCompileV1`: compile a new revision on the user's session (CAS on head). */
  @Post("experiments/:experimentId/plans")
  async compile(@Req() request: AiNativeExperimentsHttpRequest, @Res() reply: FastifyReply, @Param("experimentId") raw: string, @Body() body: unknown) {
    assertMutationSecurity(request, this.config.PORTAL_PUBLIC_ORIGIN);
    experimentId(raw);
    const parsed = AiNativePlanCompileV1RequestSchema.safeParse(body);
    if (!parsed.success) invalid();
    const { plan, replayed } = await this.experiments.compile(request.portalUser, actorOf(request), raw, parsed.data);
    return sendWrite(reply, replayed ? 200 : 201, plan);
  }

  /**
   * A3 W2D (A3 §7.1, §7.6) `aiNativeExperimentFullVerificationRecordV1`: record the run made from `Send to full verification` on this
   * experiment (201 · 200 replay or the row already recorded). The server reads the link, both requested specs and the Research lineage first.
   */
  @Post("experiments/:experimentId/full-verifications")
  async recordFullVerification(@Req() request: AiNativeExperimentsHttpRequest, @Res() reply: FastifyReply, @Param("experimentId") raw: string, @Body() body: unknown) {
    assertMutationSecurity(request, this.config.PORTAL_PUBLIC_ORIGIN);
    experimentId(raw);
    const parsed = AiNativeExperimentFullVerificationRecordV1RequestSchema.safeParse(body);
    if (!parsed.success) invalid();
    if (!this.fullVerifications) throw new AiNativeError("AI_NATIVE_EXPERIMENTS_NOT_ENABLED", AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, 404);
    const { receipt, replayed } = await this.fullVerifications.record(actorOf(request), raw, parsed.data);
    return sendWrite(reply, replayed ? 200 : 201, receipt);
  }

  /** Route 5 `aiNativePlanGetV1`: never compiles, never preflights. */
  @Get("plans/:planRevisionId")
  async plan(@Req() request: AiNativeExperimentsHttpRequest, @Res() reply: FastifyReply, @Param("planRevisionId") raw: string, @Query() rawQuery: unknown) {
    if (!AiNativePlanRevisionIdSchema.safeParse(raw).success) invalid();
    if (!AiNativePlanGetV1RequestSchema.safeParse(rawQuery ?? {}).success) invalid();
    const plan = await this.experiments.plan(actorOf(request), raw);
    return sendTagged(reply, request, plan.etag, plan);
  }
}

/** Route 6, behind the dispatch flag as well. */
@UseGuards(AiNativeEnabledGuard, AiNativeExperimentsEnabledGuard, AiNativeDispatchEnabledGuard, SessionGuard)
@UseFilters(AiNativeExperimentsErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeExperimentApprovalsController {
  constructor(
    @Inject(AiNativeExperimentsService) private readonly experiments: AiNativeExperimentsService,
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
  ) {}

  /**
   * Route 6 `aiNativeExperimentApproveV1`: 202 `AiNativeApprovalReceipt`
   * (`202 · dispatch intent · not a run`, `run: null`) after the synchronous
   * dispatch attempt bounded by `AI_NATIVE_DISPATCH_TIMEOUT_MS`; 200 on an
   * idempotent replay or the natural dedupe of the same plan revision.
   */
  @Post("experiments/:experimentId/approvals")
  async approve(@Req() request: AiNativeExperimentsHttpRequest, @Res() reply: FastifyReply, @Param("experimentId") raw: string, @Body() body: unknown) {
    assertMutationSecurity(request, this.config.PORTAL_PUBLIC_ORIGIN);
    experimentId(raw);
    const parsed = AiNativeExperimentApproveV1RequestSchema.safeParse(body);
    if (!parsed.success) invalid();
    const { receipt, replayed } = await this.experiments.approve(request.portalUser, actorOf(request), raw, parsed.data, requestIdOf(request));
    return sendWrite(reply, replayed ? 200 : 202, receipt);
  }
}

/** S6-B1 · routes 10 and 11 (DX-175, DX-176): derived revisions by the copy path (no upstream read), behind the batch flag. */
@UseGuards(AiNativeEnabledGuard, AiNativeExperimentsEnabledGuard, AiNativeBatchEnabledGuard, SessionGuard)
@UseFilters(AiNativeExperimentsErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeExperimentBatchController {
  constructor(
    @Inject(AiNativeExperimentsService) private readonly experiments: AiNativeExperimentsService,
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
  ) {}

  /** Route 10 `aiNativeRemainingPlanV1`: 201 PlanRevision · 200 replay; carried nodes keep their command keys (UXB-T049). */
  @Post("experiments/:experimentId/remaining-plan")
  async remainingPlan(@Req() request: AiNativeExperimentsHttpRequest, @Res() reply: FastifyReply, @Param("experimentId") raw: string, @Body() body: unknown) {
    assertMutationSecurity(request, this.config.PORTAL_PUBLIC_ORIGIN);
    experimentId(raw);
    const parsed = AiNativeRemainingPlanV1RequestSchema.safeParse(body);
    if (!parsed.success) invalid();
    const { plan, replayed } = await this.experiments.remainingPlan(actorOf(request), raw, parsed.data);
    return sendWrite(reply, replayed ? 200 : 201, plan);
  }

  /** Route 11 `aiNativePlanSteerV1`: 201 PlanRevision · 200 replay; a new revision, a new digest and a new approval. */
  @Post("experiments/:experimentId/steer")
  async steer(@Req() request: AiNativeExperimentsHttpRequest, @Res() reply: FastifyReply, @Param("experimentId") raw: string, @Body() body: unknown) {
    assertMutationSecurity(request, this.config.PORTAL_PUBLIC_ORIGIN);
    experimentId(raw);
    const parsed = AiNativePlanSteerV1RequestSchema.safeParse(body);
    if (!parsed.success) invalid();
    const { plan, replayed } = await this.experiments.steer(actorOf(request), raw, parsed.data);
    return sendWrite(reply, replayed ? 200 : 201, plan);
  }
}
