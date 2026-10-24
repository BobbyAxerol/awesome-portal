/**
 * S2-B3 same-origin routes (`/api/v1/quantbt/ai-native/*`, openapi
 * `ai-native-session`): the Alpha Research Profile, observation / assessment /
 * decision records, decision acceptance, and a session's exposure ledger.
 *
 * Order of checks on every route, as the session controller: feature gate
 * (404 `AI_NATIVE_NOT_ENABLED`), Portal session (401), origin + CSRF on
 * writes, zod `safeParse` (typed 400 `AI_NATIVE_PROFILE_INVALID`), then
 * membership / ownership inside the service transaction (one neutral 404
 * `AI_NATIVE_NOT_READABLE` for missing, foreign and denied alike). GETs
 * revalidate with an ETag and `private, no-cache`.
 *
 * What these routes never do: write an exposure (the gateway does, at
 * delivery), take an author, review status, decision state or id from the
 * browser, or turn a user acceptance into an evidence, claim or registry
 * change.
 */

import {
  type ArgumentsHost,
  Body,
  Catch,
  Controller,
  type ExceptionFilter,
  Get,
  HttpCode,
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
  AiNativeAlphaIdSchema,
  AiNativeAssessmentCreateV1RequestSchema,
  AiNativeDecisionAcceptV1RequestSchema,
  AiNativeDecisionCreateV1RequestSchema,
  AiNativeDecisionIdSchema,
  AiNativeExposureListV1RequestSchema,
  AiNativeObservationCreateV1RequestSchema,
  AiNativeProfileGetV1RequestSchema,
  AiNativeSessionIdSchema,
} from "../session.contract";
import { AiNativeExposureService } from "./exposure.service";
import { AiNativeProfileConflict, AiNativeProfileService } from "./profile.service";
// S7-B1 (S7-4…S7-6, DX-207, DX-208, DX-210)
import { AiNativeLineageService } from "../memory/lineage.service";
import {
  AiNativeDecisionRejectV1RequestSchema,
  AiNativeProfileRecordIdSchema,
  AiNativeProfileRecordRetractV1RequestSchema,
  AiNativeResearchLineageGetV1RequestSchema,
} from "../memory/memory.contract";
import { AiNativeReadoutEnabledGuard, assertMemoryMutation, memoryDetailsOf } from "../memory/memory.http";
// S10-B2 (DX-295, BR-33, BR-84)
import {
  AiNativeProfileCoreApproveV1RequestSchema,
  AiNativeProfileCoreEntryCreateV1RequestSchema,
  AiNativeProfileRecordAcceptV1RequestSchema,
} from "../memory/memory.contract";

interface AiNativeProfileHttpRequest extends FastifyRequest {
  portalUser: PortalUser;
  portalWorkspaceId: string;
  portalSession: AuthSession & { csrfSecretHash: string };
}

/**
 * The module envelope (`aiNativeErrorBody`) for every `AiNativeError`; a
 * `PROFILE_REVISION_CONFLICT` adds `current_profile_revision` and
 * `merge_view` (V11 §17.5) and nothing else.
 */
@Catch(AiNativeError)
export class AiNativeProfileErrorFilter implements ExceptionFilter {
  catch(exception: AiNativeError, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const reply = context.getResponse<FastifyReply>();
    const request = context.getRequest<FastifyRequest>();
    const body = aiNativeErrorBody(exception, request);
    if (exception instanceof AiNativeProfileConflict) {
      void reply.status(409).send({
        ...body,
        current_profile_revision: exception.currentProfileRevision,
        merge_view: { accepted_since: exception.acceptedSince },
      });
      return;
    }
    // S7-B1: a finding refusal (value check, STRENGTH / note guards) carries its typed details; 403 / 404 never do.
    const details = exception.status === 403 || exception.status === 404 ? null : memoryDetailsOf(exception);
    void reply.status(exception.status).send(details ? { ...body, details } : body);
  }
}

function sendTagged(reply: FastifyReply, request: FastifyRequest, etag: string, body: unknown) {
  reply.header("cache-control", "private, no-cache");
  reply.header("etag", etag);
  if (ifNoneMatchWeakly(request.headers["if-none-match"], etag)) return reply.code(304).send();
  return reply.send(body);
}

@UseGuards(AiNativeEnabledGuard, SessionGuard)
@UseFilters(AiNativeProfileErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeProfileController {
  constructor(
    @Inject(AiNativeProfileService) private readonly profiles: AiNativeProfileService,
    @Inject(AiNativeExposureService) private readonly exposures: AiNativeExposureService,
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
  ) {}

  @Get("profiles/:alphaId")
  async profile(@Req() request: AiNativeProfileHttpRequest, @Res() reply: FastifyReply, @Param("alphaId") rawAlphaId: string, @Query() rawQuery: unknown) {
    const alphaId = AiNativeAlphaIdSchema.safeParse(rawAlphaId);
    if (!alphaId.success) this.invalid();
    const query = AiNativeProfileGetV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) this.invalid();
    const { body, etag } = await this.profiles.profile(this.actor(request), request.portalWorkspaceId, alphaId.data, query.data.cursor);
    return sendTagged(reply, request, etag, body);
  }

  @Post("observations")
  @HttpCode(201)
  async observe(@Req() request: AiNativeProfileHttpRequest, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    const parsed = AiNativeObservationCreateV1RequestSchema.safeParse(body);
    if (!parsed.success) this.invalid();
    return this.profiles.createObservation(this.actor(request), request.portalWorkspaceId, parsed.data);
  }

  @Post("assessments")
  @HttpCode(201)
  async assess(@Req() request: AiNativeProfileHttpRequest, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    const parsed = AiNativeAssessmentCreateV1RequestSchema.safeParse(body);
    if (!parsed.success) this.invalid();
    return this.profiles.createAssessment(this.actor(request), request.portalWorkspaceId, parsed.data);
  }

  @Post("decisions")
  @HttpCode(201)
  async decide(@Req() request: AiNativeProfileHttpRequest, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    const parsed = AiNativeDecisionCreateV1RequestSchema.safeParse(body);
    if (!parsed.success) this.invalid();
    return this.profiles.createDecision(this.actor(request), request.portalWorkspaceId, parsed.data);
  }

  @Post("decisions/:decisionId/accept")
  @HttpCode(200)
  async accept(@Req() request: AiNativeProfileHttpRequest, @Param("decisionId") rawDecisionId: string, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    if (!AiNativeDecisionIdSchema.safeParse(rawDecisionId).success) this.invalid();
    const parsed = AiNativeDecisionAcceptV1RequestSchema.safeParse(body);
    if (!parsed.success) this.invalid();
    return this.profiles.acceptDecision(this.actor(request), request.portalWorkspaceId, rawDecisionId, parsed.data);
  }

  @Get("sessions/:sessionId/exposures")
  async exposureLedger(@Req() request: AiNativeProfileHttpRequest, @Res() reply: FastifyReply, @Param("sessionId") rawSessionId: string, @Query() rawQuery: unknown) {
    if (!AiNativeSessionIdSchema.safeParse(rawSessionId).success) this.invalid();
    const query = AiNativeExposureListV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) this.invalid();
    const { body, etag } = await this.exposures.list(this.actor(request), rawSessionId, query.data.cursor);
    return sendTagged(reply, request, etag, body);
  }

  // --------------------------------------------------------------- helpers

  private actor(request: AiNativeProfileHttpRequest) {
    return { actorUserId: request.portalUser.userId };
  }

  private invalid(): never {
    throw new AiNativeError("AI_NATIVE_PROFILE_INVALID", "Invalid AI Native request.", 400);
  }

  /** The same origin + double-submit CSRF proof as the session controller's writes. */
  private assertMutationSecurity(request: AiNativeProfileHttpRequest): void {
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

/**
 * S7-B1 routes S7-4 `POST decisions/{id}/reject`, S7-5 `POST
 * profile-records/{id}/retract` and S7-6 `GET profiles/{alphaId}/lineage`
 * (DX-207, DX-208, DX-210). Guards: feature gate, readout gate (404
 * `AI_NATIVE_READOUT_NOT_ENABLED` before the session guard), Portal session,
 * then origin + CSRF on the writes and zod. Same envelope as the profile
 * routes (finding / memory details included, never on 403 / 404).
 */
@UseGuards(AiNativeEnabledGuard, AiNativeReadoutEnabledGuard, SessionGuard)
@UseFilters(AiNativeProfileErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeProfileMemoryController {
  constructor(
    @Inject(AiNativeProfileService) private readonly profiles: AiNativeProfileService,
    @Inject(AiNativeLineageService) private readonly lineage: AiNativeLineageService,
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
  ) {}

  /** S7-4 (DX-207): PROPOSED only; a REJECTED state with the optional reason, no profile revision. */
  @Post("decisions/:decisionId/reject")
  @HttpCode(200)
  async reject(@Req() request: AiNativeProfileHttpRequest, @Param("decisionId") rawDecisionId: string, @Body() body: unknown) {
    assertMemoryMutation(request, this.config);
    if (!AiNativeDecisionIdSchema.safeParse(rawDecisionId).success) invalid();
    const parsed = AiNativeDecisionRejectV1RequestSchema.safeParse(body);
    if (!parsed.success) invalid();
    return this.profiles.rejectDecision({ actorUserId: request.portalUser.userId }, request.portalWorkspaceId, rawDecisionId, parsed.data);
  }

  /** S7-5 (DX-208): one retraction per record; the body stays for the user, model-facing reads get a tombstone. */
  @Post("profile-records/:recordId/retract")
  @HttpCode(200)
  async retract(@Req() request: AiNativeProfileHttpRequest, @Param("recordId") rawRecordId: string, @Body() body: unknown) {
    assertMemoryMutation(request, this.config);
    if (!AiNativeProfileRecordIdSchema.safeParse(rawRecordId).success) invalid();
    const parsed = AiNativeProfileRecordRetractV1RequestSchema.safeParse(body);
    if (!parsed.success) invalid();
    return this.profiles.retractRecord({ actorUserId: request.portalUser.userId }, request.portalWorkspaceId, rawRecordId, parsed.data);
  }

  /** S10-B2 (BR-33, DX-295): the owner of the agent's session accepts one AGENT proposal (append-only acceptance row). */
  @Post("profile-records/:recordId/accept")
  @HttpCode(200)
  async acceptRecord(@Req() request: AiNativeProfileHttpRequest, @Param("recordId") rawRecordId: string, @Body() body: unknown) {
    assertMemoryMutation(request, this.config);
    if (!AiNativeProfileRecordIdSchema.safeParse(rawRecordId).success) invalid();
    const parsed = AiNativeProfileRecordAcceptV1RequestSchema.safeParse(body);
    if (!parsed.success) invalid();
    return this.profiles.acceptRecord({ actorUserId: request.portalUser.userId }, request.portalWorkspaceId, rawRecordId, parsed.data);
  }

  /** S10-B2 (BR-84): one draft core idea or invariant (not a profile fact until approved). */
  @Post("profiles/:alphaId/core-entries")
  @HttpCode(201)
  async createCoreEntry(@Req() request: AiNativeProfileHttpRequest, @Param("alphaId") rawAlphaId: string, @Body() body: unknown) {
    assertMemoryMutation(request, this.config);
    const alphaId = AiNativeAlphaIdSchema.safeParse(rawAlphaId);
    if (!alphaId.success) invalid();
    const parsed = AiNativeProfileCoreEntryCreateV1RequestSchema.safeParse(body);
    if (!parsed.success) invalid();
    return this.profiles.createCoreEntry({ actorUserId: request.portalUser.userId }, request.portalWorkspaceId, alphaId.data, parsed.data);
  }

  /** S10-B2 (BR-84, DX-295): approve the whole core set against the revision read (CAS). */
  @Post("profiles/:alphaId/core/approve")
  @HttpCode(200)
  async approveCore(@Req() request: AiNativeProfileHttpRequest, @Param("alphaId") rawAlphaId: string, @Body() body: unknown) {
    assertMemoryMutation(request, this.config);
    const alphaId = AiNativeAlphaIdSchema.safeParse(rawAlphaId);
    if (!alphaId.success) invalid();
    const parsed = AiNativeProfileCoreApproveV1RequestSchema.safeParse(body);
    if (!parsed.success) invalid();
    return this.profiles.approveCore({ actorUserId: request.portalUser.userId }, request.portalWorkspaceId, alphaId.data, parsed.data);
  }

  /** S7-6 (DX-210): research edges derived on read; the registry lifecycle verbatim and apart. */
  @Get("profiles/:alphaId/lineage")
  async researchLineage(@Req() request: AiNativeProfileHttpRequest, @Res() reply: FastifyReply, @Param("alphaId") rawAlphaId: string, @Query() rawQuery: unknown) {
    const alphaId = AiNativeAlphaIdSchema.safeParse(rawAlphaId);
    if (!alphaId.success) invalid();
    const query = AiNativeResearchLineageGetV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) invalid();
    const { body, etag } = await this.lineage.read({ actorUserId: request.portalUser.userId }, request.portalWorkspaceId, alphaId.data, query.data.cursor);
    return sendTagged(reply, request, etag, body);
  }
}

function invalid(): never {
  throw new AiNativeError("AI_NATIVE_PROFILE_INVALID", "Invalid AI Native request.", 400);
}
