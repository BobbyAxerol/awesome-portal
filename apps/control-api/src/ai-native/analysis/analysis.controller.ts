/**
 * S3-B1 same-origin routes (`/api/v1/quantbt/ai-native/*`, openapi
 * `ai-native-session`): market context binding, bounded bars pages, the
 * synchronous episode scan, and analysis jobs (create, read, list, rerun,
 * persisted rows beyond the inline cap).
 *
 * Order of checks on every route: `FEATURE_AI_NATIVE` (404
 * `AI_NATIVE_NOT_ENABLED`), `FEATURE_AI_NATIVE_ANALYSIS` (404
 * `AI_NATIVE_ANALYSIS_NOT_ENABLED`, so the analysis surface can be off on its
 * own), Portal session (401), origin + CSRF on writes, zod `safeParse` (typed
 * 400 `AI_NATIVE_ANALYSIS_INVALID`), then membership and ownership inside the
 * service transaction (one neutral 404 for missing, foreign and denied).
 * GETs revalidate with an ETag and `private, no-cache`.
 *
 * What these routes never do: report RUNNING before the worker or the runner
 * observed it, return a number the source did not publish (no zero for an
 * absent value), take a workspace, actor, labels permission or allowance
 * grant from the browser, or reach a venue / dataset outside the bounded
 * reads of the market context service.
 */

import {
  type ArgumentsHost,
  Body,
  type CanActivate,
  Catch,
  Controller,
  type ExceptionFilter,
  Get,
  HttpCode,
  Inject,
  Injectable,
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
import { ifNoneMatchWeakly } from "../../research/etag";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeEnabledGuard } from "../ai-native-enabled.guard";
import { aiNativeErrorBody } from "../ai-native-error.filter";
import { AiNativeError } from "../ai-native.error";
import {
  AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE,
  AiNativeAnalysisAttemptOrdinalSchema,
  AiNativeAnalysisCancelV1RequestSchema,
  AiNativeAnalysisCreateV1RequestSchema,
  AiNativeAnalysisGetV1RequestSchema,
  AiNativeAnalysisIdSchema,
  AiNativeAnalysisListV1RequestSchema,
  AiNativeAnalysisRerunV1RequestSchema,
  AiNativeAnalysisRowsV1RequestSchema,
  AiNativeMarketBindingIdSchema,
  AiNativeMarketContextBarsV1RequestSchema,
  AiNativeMarketContextEpisodesV1RequestSchema,
  AiNativeMarketContextGetV1RequestSchema,
  AiNativeMarketContextResolveV1RequestSchema,
} from "../session.contract";
import { AiNativeAnalysisService, AnalysisAllowanceExhausted, AnalysisResourceUnavailable } from "./analysis.service";
import { AiNativeMarketContextService, MarketRangeUnavailable, MarketSourceUnavailable } from "./market-context.service";
import { AiNativeCutoffRefused } from "../context/cutoff"; // S11-B4 (BR-112)

interface AiNativeAnalysisHttpRequest extends FastifyRequest {
  portalUser: PortalUser;
  portalWorkspaceId: string;
  portalSession: AuthSession & { csrfSecretHash: string };
}

/** `FEATURE_AI_NATIVE_ANALYSIS` off: 404 before the session guard, like the module gate. */
@Injectable()
export class AiNativeAnalysisEnabledGuard implements CanActivate {
  constructor(@Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE_ANALYSIS">) {}

  canActivate(): boolean {
    if (this.config.FEATURE_AI_NATIVE_ANALYSIS !== "true") throw new AiNativeError("AI_NATIVE_ANALYSIS_NOT_ENABLED", AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, 404);
    return true;
  }
}

/** The module envelope plus the typed `details` of the analysis errors (V11 §11.6); nothing else is added. */
export function analysisErrorDetails(exception: AiNativeError): Record<string, unknown> | null {
  if (exception instanceof MarketRangeUnavailable) return { available_range: exception.availableRange };
  if (exception instanceof MarketSourceUnavailable) return { retry_after_ms: exception.retryAfterMs };
  if (exception instanceof AnalysisResourceUnavailable) {
    return exception.queuePosition === null ? { retry_after_ms: exception.retryAfterMs } : { retry_after_ms: exception.retryAfterMs, queue_position: exception.queuePosition };
  }
  if (exception instanceof AnalysisAllowanceExhausted) {
    return { interaction_id: exception.interactionId, next_action_id: exception.nextActionId, estimate: exception.estimate };
  }
  // S11-B4 (BR-112): the facts of a causal cutoff refusal (rule, cutoff, interval, the requested end or label cutoff, the scope).
  if (exception instanceof AiNativeCutoffRefused) return { cutoff: exception.facts };
  return null;
}

@Catch(AiNativeError)
export class AiNativeAnalysisErrorFilter implements ExceptionFilter {
  catch(exception: AiNativeError, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const reply = context.getResponse<FastifyReply>();
    const request = context.getRequest<FastifyRequest>();
    const details = analysisErrorDetails(exception);
    if (exception instanceof MarketSourceUnavailable || exception instanceof AnalysisResourceUnavailable) {
      reply.header("retry-after", String(Math.max(1, Math.ceil((details?.retry_after_ms as number) / 1000))));
    }
    void reply.status(exception.status).send(details ? { ...aiNativeErrorBody(exception, request), details } : aiNativeErrorBody(exception, request));
  }
}

function sendTagged(reply: FastifyReply, request: FastifyRequest, etag: string, body: unknown) {
  reply.header("cache-control", "private, no-cache");
  reply.header("etag", etag);
  if (ifNoneMatchWeakly(request.headers["if-none-match"], etag)) return reply.code(304).send();
  return reply.send(body);
}

@UseGuards(AiNativeEnabledGuard, AiNativeAnalysisEnabledGuard, SessionGuard)
@UseFilters(AiNativeAnalysisErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeAnalysisController {
  constructor(
    @Inject(AiNativeMarketContextService) private readonly market: AiNativeMarketContextService,
    @Inject(AiNativeAnalysisService) private readonly analyses: AiNativeAnalysisService,
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
  ) {}

  // ---------------------------------------------------------- market context

  @Post("market-context/resolve")
  @HttpCode(201)
  async resolve(@Req() request: AiNativeAnalysisHttpRequest, @Res() reply: FastifyReply, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    const parsed = AiNativeMarketContextResolveV1RequestSchema.safeParse(body);
    if (!parsed.success) this.invalid();
    const { binding, replayed } = await this.market.resolve(this.actor(request), parsed.data, request.portalUser);
    return reply.code(replayed ? 200 : 201).header("cache-control", "no-store").send(binding);
  }

  @Get("market-context/:bindingRef")
  async binding(@Req() request: AiNativeAnalysisHttpRequest, @Res() reply: FastifyReply, @Param("bindingRef") rawRef: string, @Query() rawQuery: unknown) {
    if (!AiNativeMarketBindingIdSchema.safeParse(rawRef).success) this.invalid();
    if (!AiNativeMarketContextGetV1RequestSchema.safeParse(rawQuery ?? {}).success) this.invalid();
    const binding = await this.market.binding(this.actor(request), rawRef);
    return sendTagged(reply, request, `W/"aimkt_${binding.binding_ref}_${binding.resolved_at_utc_ms}"`, binding);
  }

  @Get("market-context/:bindingRef/bars")
  async bars(@Req() request: AiNativeAnalysisHttpRequest, @Res() reply: FastifyReply, @Param("bindingRef") rawRef: string, @Query() rawQuery: unknown) {
    if (!AiNativeMarketBindingIdSchema.safeParse(rawRef).success) this.invalid();
    const query = AiNativeMarketContextBarsV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) this.invalid();
    const page = await this.market.barsPage(this.actor(request), rawRef, query.data.cursor, query.data.limit);
    return sendTagged(reply, request, page.etag, page);
  }

  @Post("market-context/:bindingRef/episodes")
  @HttpCode(200)
  async episodes(@Req() request: AiNativeAnalysisHttpRequest, @Param("bindingRef") rawRef: string, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    if (!AiNativeMarketBindingIdSchema.safeParse(rawRef).success) this.invalid();
    const parsed = AiNativeMarketContextEpisodesV1RequestSchema.safeParse(body);
    if (!parsed.success || parsed.data.scan.binding_ref !== rawRef) this.invalid();
    return this.analyses.episodes(this.actor(request), rawRef, parsed.data, { origin: "USER", taskId: null, taskKind: null });
  }

  // ---------------------------------------------------------------- analyses

  @Post("analyses")
  async create(@Req() request: AiNativeAnalysisHttpRequest, @Res() reply: FastifyReply, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    const parsed = AiNativeAnalysisCreateV1RequestSchema.safeParse(body);
    if (!parsed.success) this.invalid();
    const { analysis, replayed } = await this.analyses.create(this.actor(request), parsed.data, { origin: "USER", taskId: null, taskKind: null });
    return reply.code(replayed ? 200 : 202).header("cache-control", "no-store").header("location", `/api/v1/quantbt/ai-native/analyses/${analysis.analysis_id}`).send(analysis);
  }

  @Get("analyses")
  async list(@Req() request: AiNativeAnalysisHttpRequest, @Res() reply: FastifyReply, @Query() rawQuery: unknown) {
    const query = AiNativeAnalysisListV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) this.invalid();
    const page = await this.analyses.list(this.actor(request), query.data.session_id, query.data.cursor);
    return sendTagged(reply, request, page.etag, page);
  }

  @Get("analyses/:analysisId")
  async get(@Req() request: AiNativeAnalysisHttpRequest, @Res() reply: FastifyReply, @Param("analysisId") rawId: string, @Query() rawQuery: unknown) {
    if (!AiNativeAnalysisIdSchema.safeParse(rawId).success) this.invalid();
    if (!AiNativeAnalysisGetV1RequestSchema.safeParse(rawQuery ?? {}).success) this.invalid();
    const analysis = await this.analyses.get(this.actor(request), rawId);
    return sendTagged(reply, request, analysis.etag, analysis);
  }

  @Post("analyses/:analysisId/attempts")
  async rerun(@Req() request: AiNativeAnalysisHttpRequest, @Res() reply: FastifyReply, @Param("analysisId") rawId: string, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    if (!AiNativeAnalysisIdSchema.safeParse(rawId).success) this.invalid();
    const parsed = AiNativeAnalysisRerunV1RequestSchema.safeParse(body);
    if (!parsed.success) this.invalid();
    const { analysis, replayed } = await this.analyses.rerun(this.actor(request), rawId, parsed.data.idempotency_key, { origin: "USER", taskId: null, taskKind: null });
    return reply.code(replayed ? 200 : 202).header("cache-control", "no-store").send(analysis);
  }

  /**
   * S10-B1 (BR-43, DX-294): cancel one attempt (no key: naturally idempotent).
   * 200 CANCELLED / ALREADY_CANCELLED, 202 CANCEL_REQUESTED (the worker's
   * CANCELLED path ends it); 409 ANALYSIS_ATTEMPT_TERMINAL or
   * ANALYSIS_CANCEL_NOT_AVAILABLE; unknown and foreign attempts: neutral 404.
   */
  @Post("analyses/:analysisId/attempts/:attemptOrdinal/cancel")
  async cancel(@Req() request: AiNativeAnalysisHttpRequest, @Res() reply: FastifyReply, @Param("analysisId") rawId: string,
    @Param("attemptOrdinal") rawOrdinal: string, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    if (!AiNativeAnalysisIdSchema.safeParse(rawId).success) this.invalid();
    const ordinal = /^[1-9][0-9]{0,3}$/.test(rawOrdinal) ? AiNativeAnalysisAttemptOrdinalSchema.safeParse(rawOrdinal) : null;
    if (!ordinal?.success) this.invalid();
    if (!AiNativeAnalysisCancelV1RequestSchema.safeParse(body ?? {}).success) this.invalid();
    const result = await this.analyses.cancel(this.actor(request), rawId, ordinal.data);
    return reply.code(result.outcome === "CANCEL_REQUESTED" ? 202 : 200).header("cache-control", "no-store").send(result);
  }

  @Get("analyses/:analysisId/rows")
  async rows(@Req() request: AiNativeAnalysisHttpRequest, @Res() reply: FastifyReply, @Param("analysisId") rawId: string, @Query() rawQuery: unknown) {
    if (!AiNativeAnalysisIdSchema.safeParse(rawId).success) this.invalid();
    const query = AiNativeAnalysisRowsV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) this.invalid();
    const page = await this.analyses.rows(this.actor(request), rawId, query.data.cursor);
    return sendTagged(reply, request, page.etag, page);
  }

  // --------------------------------------------------------------- helpers

  private actor(request: AiNativeAnalysisHttpRequest) {
    return { actorUserId: request.portalUser.userId, workspaceId: request.portalWorkspaceId };
  }

  private invalid(): never {
    throw new AiNativeError("AI_NATIVE_ANALYSIS_INVALID", "Invalid AI Native analysis request.", 400);
  }

  /** The same origin + double-submit CSRF proof as the session controller's writes. */
  private assertMutationSecurity(request: AiNativeAnalysisHttpRequest): void {
    const origin = request.headers.origin;
    if (typeof origin !== "string" || !originAllowed(request, this.config.PORTAL_PUBLIC_ORIGIN)) {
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
}
