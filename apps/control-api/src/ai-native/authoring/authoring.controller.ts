/**
 * S4-B2 same-origin routes 12–19 (`/api/v1/quantbt/ai-native/*`, openapi
 * `ai-native-session`): previews (create, read with points paging, list per
 * draft), Check candidate (validation create / read), Register as draft
 * (registration create / read) and the authoring sources list.
 *
 * Order of checks: `FEATURE_AI_NATIVE` (404 `AI_NATIVE_NOT_ENABLED`), the area
 * flag (preview routes: `FEATURE_AI_NATIVE_PREVIEW` + `FEATURE_AI_NATIVE_DRAFTS`,
 * 404 `AI_NATIVE_PREVIEW_NOT_ENABLED`; authoring routes:
 * `FEATURE_AI_NATIVE_AUTHORING` + `FEATURE_AI_NATIVE_DRAFTS`, 404
 * `AI_NATIVE_AUTHORING_NOT_ENABLED`), Portal session (401), origin + CSRF on
 * writes, zod `safeParse` (typed 400), then membership / ownership inside the
 * service. GETs revalidate with an ETag and `private, no-cache`; writes answer
 * `no-store`.
 *
 * What these routes never do: take a preview / validation / registration id,
 * a digest of record, an outcome or a workspace from the browser; activate a
 * registered alpha; call upstream Import without the Portal user of the
 * request; or return a metric, an evidence href or a database text.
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
import { analysisErrorDetails } from "../analysis/analysis.controller";
import { AnalysisResourceUnavailable } from "../analysis/analysis.service";
import { MarketSourceUnavailable } from "../analysis/market-context.service";
import { draftsErrorDetails } from "../drafts/drafts.errors";
import {
  AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE,
  AiNativeDraftIdSchema,
  AiNativePreviewIdSchema,
  AiNativeTestPreviewIdSchema,
  AiNativeRegistrationIdSchema,
  AiNativeValidationIdSchema,
} from "../session.contract";
import {
  AiNativeAuthoringRegistrationCreateV1RequestSchema,
  AiNativeAuthoringRegistrationGetV1RequestSchema,
  AiNativeAuthoringSourcesListV1RequestSchema,
  AiNativeAuthoringValidationCreateV1RequestSchema,
  AiNativeAuthoringValidationGetV1RequestSchema,
  /* S11-B1 (BR-61) */ AiNativeAuthoringValidationLatestGetV1RequestSchema,
  AiNativePreviewCreateV1RequestSchema,
  AiNativePreviewGetV1RequestSchema,
  AiNativePreviewListV1RequestSchema,
} from "./authoring.contract";
import { AuthoringUpstreamRefused, etagOfAuthoring } from "./authoring.logic";
import { AiNativePreviewService, /* S11-B1 (BR-60) */ PreviewPinsRequired } from "./preview.service";
import { AiNativeRegistrationService } from "./registration.service";
import { AiNativeSourcesService } from "./sources.service";
import { AiNativeValidationService } from "./validation.service";

interface AiNativeAuthoringHttpRequest extends FastifyRequest {
  portalUser: PortalUser;
  portalWorkspaceId: string;
  portalSession: AuthSession & { csrfSecretHash: string };
}

type FlagConfig = Pick<ControlApiConfig, "FEATURE_AI_NATIVE_DRAFTS" | "FEATURE_AI_NATIVE_PREVIEW" | "FEATURE_AI_NATIVE_AUTHORING">;

/** `FEATURE_AI_NATIVE_PREVIEW` (with drafts) off: 404 before the session guard (DX-128). */
@Injectable()
export class AiNativePreviewEnabledGuard implements CanActivate {
  constructor(@Inject(CONTROL_API_CONFIG) private readonly config: FlagConfig) {}

  canActivate(): boolean {
    if (this.config.FEATURE_AI_NATIVE_PREVIEW !== "true" || this.config.FEATURE_AI_NATIVE_DRAFTS !== "true") {
      throw new AiNativeError("AI_NATIVE_PREVIEW_NOT_ENABLED", AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, 404);
    }
    return true;
  }
}

/** `FEATURE_AI_NATIVE_AUTHORING` (with drafts) off: 404 before the session guard (DX-128). */
@Injectable()
export class AiNativeAuthoringEnabledGuard implements CanActivate {
  constructor(@Inject(CONTROL_API_CONFIG) private readonly config: FlagConfig) {}

  canActivate(): boolean {
    if (this.config.FEATURE_AI_NATIVE_AUTHORING !== "true" || this.config.FEATURE_AI_NATIVE_DRAFTS !== "true") {
      throw new AiNativeError("AI_NATIVE_AUTHORING_NOT_ENABLED", AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, 404);
    }
    return true;
  }
}

/** The typed `details` of an authoring refusal, or null (upstream native code / status, retry, range, head facts). */
export function authoringErrorDetails(exception: AiNativeError): Record<string, unknown> | null {
  if (exception instanceof AuthoringUpstreamRefused) return { native_code: exception.nativeCode, native_status: exception.nativeStatus };
  if (exception instanceof PreviewPinsRequired) return exception.details(); // S11-B1 (BR-60)
  return analysisErrorDetails(exception) ?? draftsErrorDetails(exception);
}

/** The module envelope plus `authoringErrorDetails`; `retry-after` on a 503 that carries a retry. */
@Catch(AiNativeError)
export class AiNativeAuthoringErrorFilter implements ExceptionFilter {
  catch(exception: AiNativeError, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const reply = context.getResponse<FastifyReply>();
    const request = context.getRequest<FastifyRequest>();
    const details = authoringErrorDetails(exception);
    if ((exception instanceof MarketSourceUnavailable || exception instanceof AnalysisResourceUnavailable) && typeof details?.retry_after_ms === "number") {
      reply.header("retry-after", String(Math.max(1, Math.ceil(details.retry_after_ms / 1000))));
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

function sendWrite(reply: FastifyReply, status: number, body: unknown) {
  return reply.code(status).header("cache-control", "no-store").send(body);
}

abstract class AuthoringControllerBase {
  protected constructor(protected readonly config: ControlApiConfig) {}

  protected actor(request: AiNativeAuthoringHttpRequest) {
    return { actorUserId: request.portalUser.userId, workspaceId: request.portalWorkspaceId };
  }

  protected requestId(request: AiNativeAuthoringHttpRequest): string {
    const header = request.headers["x-request-id"];
    return typeof header === "string" && header.length > 0 && header.length <= 128 ? header : newUlid("req");
  }

  protected abstract invalid(): never;

  protected id(schema: { safeParse(value: unknown): { success: boolean } }, raw: string): void {
    if (!schema.safeParse(raw).success) this.invalid();
  }

  /** The same origin + double-submit CSRF proof as the session controller's writes. */
  protected assertMutationSecurity(request: AiNativeAuthoringHttpRequest): void {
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

/** Routes 12–14: previews. */
@UseGuards(AiNativeEnabledGuard, AiNativePreviewEnabledGuard, SessionGuard)
@UseFilters(AiNativeAuthoringErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativePreviewController extends AuthoringControllerBase {
  constructor(
    @Inject(AiNativePreviewService) private readonly previews: AiNativePreviewService,
    @Inject(CONTROL_API_CONFIG) config: ControlApiConfig,
  ) {
    super(config);
  }

  @Post("previews")
  async create(@Req() request: AiNativeAuthoringHttpRequest, @Res() reply: FastifyReply, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    const parsed = AiNativePreviewCreateV1RequestSchema.safeParse(body);
    if (!parsed.success) this.invalid();
    const { preview, replayed } = await this.previews.create(this.actor(request), parsed.data, { origin: "USER", taskId: null });
    // 202: a job was queued; 200: a replay or a reuse of a succeeded preview (nothing new runs).
    return sendWrite(reply, replayed || preview.reused_from_preview_id !== null ? 200 : 202, preview);
  }

  @Get("previews/:previewId")
  async get(@Req() request: AiNativeAuthoringHttpRequest, @Res() reply: FastifyReply, @Param("previewId") rawPreviewId: string, @Query() rawQuery: unknown) {
    /* A3 closing 3 (QF-03-14): a REFACTOR_PARITY / E2 preview is a `vt_` row (preview.service mints `vt` for every non-TARGET mode); it reads here too. */
    this.id(AiNativePreviewIdSchema.or(AiNativeTestPreviewIdSchema), rawPreviewId);
    const query = AiNativePreviewGetV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) this.invalid();
    const preview = await this.previews.get(this.actor(request), rawPreviewId, query.data.points_cursor);
    return sendTagged(reply, request, preview.etag, preview);
  }

  @Get("drafts/:draftId/previews")
  async list(@Req() request: AiNativeAuthoringHttpRequest, @Res() reply: FastifyReply, @Param("draftId") rawDraftId: string, @Query() rawQuery: unknown) {
    this.id(AiNativeDraftIdSchema, rawDraftId);
    const query = AiNativePreviewListV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) this.invalid();
    const page = await this.previews.list(this.actor(request), rawDraftId, query.data);
    return sendTagged(reply, request, page.etag, page);
  }

  protected invalid(): never {
    throw new AiNativeError("AI_NATIVE_PREVIEW_INVALID", "Invalid AI Native preview request.", 400);
  }
}

/** Routes 15–19: Check candidate, Register as draft, sources. */
@UseGuards(AiNativeEnabledGuard, AiNativeAuthoringEnabledGuard, SessionGuard)
@UseFilters(AiNativeAuthoringErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeAuthoringController extends AuthoringControllerBase {
  constructor(
    @Inject(AiNativeValidationService) private readonly validations: AiNativeValidationService,
    @Inject(AiNativeRegistrationService) private readonly registrations: AiNativeRegistrationService,
    @Inject(AiNativeSourcesService) private readonly sources: AiNativeSourcesService,
    @Inject(CONTROL_API_CONFIG) config: ControlApiConfig,
  ) {
    super(config);
  }

  @Post("authoring/validations")
  async validate(@Req() request: AiNativeAuthoringHttpRequest, @Res() reply: FastifyReply, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    const parsed = AiNativeAuthoringValidationCreateV1RequestSchema.safeParse(body);
    if (!parsed.success) this.invalid();
    const { validation, replayed } = await this.validations.create(request.portalUser, this.actor(request), parsed.data, this.requestId(request));
    return sendWrite(reply, replayed ? 200 : 201, validation);
  }

  /* S11-B1 (BR-61): the latest record of one revision, bound to its bytes (FAIL / EXPIRED survive a reload). */
  @Get("authoring/validations")
  async latestValidation(@Req() request: AiNativeAuthoringHttpRequest, @Res() reply: FastifyReply, @Query() rawQuery: unknown) {
    const query = AiNativeAuthoringValidationLatestGetV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) this.invalid();
    const latest = await this.validations.latestForRevision(this.actor(request), query.data.draft_id, query.data.revision_id ?? null);
    return sendTagged(reply, request, latest.etag, latest);
  }

  @Get("authoring/validations/:validationId")
  async validation(@Req() request: AiNativeAuthoringHttpRequest, @Res() reply: FastifyReply, @Param("validationId") rawId: string, @Query() rawQuery: unknown) {
    this.id(AiNativeValidationIdSchema, rawId);
    if (!AiNativeAuthoringValidationGetV1RequestSchema.safeParse(rawQuery ?? {}).success) this.invalid();
    const validation = await this.validations.get(this.actor(request), rawId);
    return sendTagged(reply, request, validation.etag, validation);
  }

  @Post("authoring/registrations")
  async register(@Req() request: AiNativeAuthoringHttpRequest, @Res() reply: FastifyReply, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    const parsed = AiNativeAuthoringRegistrationCreateV1RequestSchema.safeParse(body);
    if (!parsed.success) this.invalid();
    const { receipt, replayed } = await this.registrations.create(request.portalUser, this.actor(request), parsed.data, this.requestId(request));
    return sendWrite(reply, replayed ? 200 : 201, receipt);
  }

  @Get("authoring/registrations/:registrationId")
  async registration(@Req() request: AiNativeAuthoringHttpRequest, @Res() reply: FastifyReply, @Param("registrationId") rawId: string, @Query() rawQuery: unknown) {
    this.id(AiNativeRegistrationIdSchema, rawId);
    if (!AiNativeAuthoringRegistrationGetV1RequestSchema.safeParse(rawQuery ?? {}).success) this.invalid();
    const receipt = await this.registrations.get(this.actor(request), rawId);
    // A registration receipt is immutable: its tag is its id, per actor.
    return sendTagged(reply, request, etagOfAuthoring("registration", [receipt.registration_id, receipt.source_digest, request.portalUser.userId]), receipt);
  }

  @Get("authoring/sources")
  async sourcesList(@Req() request: AiNativeAuthoringHttpRequest, @Res() reply: FastifyReply, @Query() rawQuery: unknown) {
    const query = AiNativeAuthoringSourcesListV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) this.invalid();
    const page = await this.sources.list(request.portalUser, this.actor(request), query.data);
    return sendTagged(reply, request, page.etag, page);
  }

  protected invalid(): never {
    throw new AiNativeError("AI_NATIVE_AUTHORING_INVALID", "Invalid AI Native authoring request.", 400);
  }
}
