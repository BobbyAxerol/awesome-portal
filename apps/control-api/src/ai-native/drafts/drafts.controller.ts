/**
 * S4-B1 same-origin routes 1–11 (`/api/v1/quantbt/ai-native/*`, openapi
 * `ai-native-session`): workspace drafts, immutable revisions, restore (Undo),
 * proposals list / read / apply / reject.
 *
 * Order of checks on every route: `FEATURE_AI_NATIVE` (404
 * `AI_NATIVE_NOT_ENABLED`), `FEATURE_AI_NATIVE_DRAFTS` (404
 * `AI_NATIVE_DRAFTS_NOT_ENABLED`), Portal session (401), origin + CSRF on
 * writes, zod `safeParse` (typed 400 `AI_NATIVE_DRAFTS_INVALID`), then
 * membership first and ownership inside the service transaction (one neutral
 * 404 / 403 message for missing, foreign and denied). GETs revalidate with an
 * ETag and `private, no-cache`; writes answer `no-store`.
 *
 * What these routes never do: take an id, seq, digest, author, state or
 * workspace from the browser; register, activate or preview; return a
 * database text, a path or another workspace's bytes; or turn a 409 into a
 * silent overwrite (the current head rides on the refusal instead).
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
import { ifNoneMatchWeakly } from "../../research/etag";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeEnabledGuard } from "../ai-native-enabled.guard";
import { aiNativeErrorBody } from "../ai-native-error.filter";
import { AiNativeError } from "../ai-native.error";
import {
  AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE,
  AiNativeDraftIdSchema,
  AiNativeDraftRevisionIdSchema,
  AiNativeProposalIdSchema,
} from "../session.contract";
import {
  AiNativeDraftCreateV1RequestSchema,
  AiNativeDraftGetV1RequestSchema,
  AiNativeDraftListV1RequestSchema,
  AiNativeDraftRestoreV1RequestSchema,
  AiNativeDraftRevisionCreateV1RequestSchema,
  AiNativeDraftRevisionGetV1RequestSchema,
  AiNativeDraftRevisionListV1RequestSchema,
  AiNativeProposalApplyV1RequestSchema,
  AiNativeProposalGetV1RequestSchema,
  AiNativeProposalListV1RequestSchema,
  AiNativeProposalRejectV1RequestSchema,
  /* S11-B1 */ AiNativeDraftColdEntryGetV1RequestSchema,
  /* S11-B1 */ AiNativeDraftRevisionContractGetV1RequestSchema,
  /* A3 U-R3 */ AiNativeAlphaVersionIdSchema,
  /* A3 U-R3 */ AiNativeRegisteredSourceGetV1RequestSchema,
} from "./drafts.contract";
import { draftsErrorDetails } from "./drafts.errors";
import { etagOf } from "./drafts.logic";
import { AiNativeDraftsService } from "./drafts.service";
import { AiNativeProposalsService } from "./proposals.service";

interface AiNativeDraftsHttpRequest extends FastifyRequest {
  portalUser: PortalUser;
  portalWorkspaceId: string;
  portalSession: AuthSession & { csrfSecretHash: string };
}

/** `FEATURE_AI_NATIVE_DRAFTS` off: 404 before the session guard, like the module gate (DX-128). */
@Injectable()
export class AiNativeDraftsEnabledGuard implements CanActivate {
  constructor(@Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE_DRAFTS">) {}

  canActivate(): boolean {
    if (this.config.FEATURE_AI_NATIVE_DRAFTS !== "true") throw new AiNativeError("AI_NATIVE_DRAFTS_NOT_ENABLED", AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, 404);
    return true;
  }
}

/** The module envelope plus the typed `details` of a head conflict, a stale base or a registered head; nothing else is added. */
@Catch(AiNativeError)
export class AiNativeDraftsErrorFilter implements ExceptionFilter {
  catch(exception: AiNativeError, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const reply = context.getResponse<FastifyReply>();
    const request = context.getRequest<FastifyRequest>();
    const details = draftsErrorDetails(exception);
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

@UseGuards(AiNativeEnabledGuard, AiNativeDraftsEnabledGuard, SessionGuard)
@UseFilters(AiNativeDraftsErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeDraftsController {
  constructor(
    @Inject(AiNativeDraftsService) private readonly drafts: AiNativeDraftsService,
    @Inject(AiNativeProposalsService) private readonly proposals: AiNativeProposalsService,
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
  ) {}

  // ------------------------------------------------------------------ drafts

  @Post("drafts")
  async create(@Req() request: AiNativeDraftsHttpRequest, @Res() reply: FastifyReply, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    const parsed = AiNativeDraftCreateV1RequestSchema.safeParse(body);
    if (!parsed.success) this.invalid();
    const { draft, replayed } = await this.drafts.create(this.actor(request), parsed.data);
    return sendWrite(reply, replayed ? 200 : 201, draft);
  }

  /* S11-B1 (BR-49): the session-less cold-entry affordances (declared before `drafts/:draftId`; the router prefers the static segment anyway). */
  @Get("drafts/cold-entry")
  async coldEntry(@Req() request: AiNativeDraftsHttpRequest, @Res() reply: FastifyReply, @Query() rawQuery: unknown) {
    if (!AiNativeDraftColdEntryGetV1RequestSchema.safeParse(rawQuery ?? {}).success) this.invalid();
    const entry = await this.drafts.coldEntry(this.actor(request));
    return sendTagged(reply, request, entry.etag, entry);
  }

  @Get("drafts")
  async list(@Req() request: AiNativeDraftsHttpRequest, @Res() reply: FastifyReply, @Query() rawQuery: unknown) {
    const query = AiNativeDraftListV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) this.invalid();
    const page = await this.drafts.list(this.actor(request), query.data);
    return sendTagged(reply, request, page.etag, page);
  }

  @Get("drafts/:draftId")
  async get(@Req() request: AiNativeDraftsHttpRequest, @Res() reply: FastifyReply, @Param("draftId") rawDraftId: string, @Query() rawQuery: unknown) {
    this.draftId(rawDraftId);
    if (!AiNativeDraftGetV1RequestSchema.safeParse(rawQuery ?? {}).success) this.invalid();
    const draft = await this.drafts.get(this.actor(request), rawDraftId);
    return sendTagged(reply, request, draft.etag, draft);
  }

  @Get("drafts/:draftId/revisions")
  async revisions(@Req() request: AiNativeDraftsHttpRequest, @Res() reply: FastifyReply, @Param("draftId") rawDraftId: string, @Query() rawQuery: unknown) {
    this.draftId(rawDraftId);
    const query = AiNativeDraftRevisionListV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) this.invalid();
    const page = await this.drafts.revisions(this.actor(request), rawDraftId, query.data.cursor);
    return sendTagged(reply, request, page.etag, page);
  }

  @Post("drafts/:draftId/revisions")
  async save(@Req() request: AiNativeDraftsHttpRequest, @Res() reply: FastifyReply, @Param("draftId") rawDraftId: string, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    this.draftId(rawDraftId);
    const parsed = AiNativeDraftRevisionCreateV1RequestSchema.safeParse(body);
    if (!parsed.success) this.invalid();
    const { receipt, replayed } = await this.drafts.saveRevision(this.actor(request), rawDraftId, parsed.data);
    return sendWrite(reply, replayed ? 200 : 201, receipt);
  }

  @Get("drafts/:draftId/revisions/:revisionId")
  async revision(@Req() request: AiNativeDraftsHttpRequest, @Res() reply: FastifyReply, @Param("draftId") rawDraftId: string,
    @Param("revisionId") rawRevisionId: string, @Query() rawQuery: unknown) {
    this.draftId(rawDraftId);
    if (!AiNativeDraftRevisionIdSchema.safeParse(rawRevisionId).success) this.invalid();
    if (!AiNativeDraftRevisionGetV1RequestSchema.safeParse(rawQuery ?? {}).success) this.invalid();
    const revision = await this.drafts.revision(this.actor(request), rawDraftId, rawRevisionId);
    // A revision is immutable: its tag is its id and digests, per actor.
    return sendTagged(reply, request, etagOf("revision", [revision.revision_id, revision.source_digest, revision.binding_digest, request.portalUser.userId]), revision);
  }

  /* S11-B1 (BR-60): the static ALPHA_CONTRACT read of one revision; immutable bytes, but the value sources move with previews (ETag covers them). */
  @Get("drafts/:draftId/revisions/:revisionId/contract")
  async revisionContract(@Req() request: AiNativeDraftsHttpRequest, @Res() reply: FastifyReply, @Param("draftId") rawDraftId: string,
    @Param("revisionId") rawRevisionId: string, @Query() rawQuery: unknown) {
    this.draftId(rawDraftId);
    if (!AiNativeDraftRevisionIdSchema.safeParse(rawRevisionId).success) this.invalid();
    if (!AiNativeDraftRevisionContractGetV1RequestSchema.safeParse(rawQuery ?? {}).success) this.invalid();
    const contract = await this.drafts.contract(this.actor(request), rawDraftId, rawRevisionId);
    return sendTagged(reply, request, contract.etag, contract);
  }

  /* A3 U-R3 (BR-11): the registered bytes of one version for the read-only editor, also one registered outside AI Native. */
  @Get("alpha-versions/:alphaVersionId/source")
  async registeredSource(@Req() request: AiNativeDraftsHttpRequest, @Res() reply: FastifyReply, @Param("alphaVersionId") rawVersionId: string,
    @Query() rawQuery: unknown) {
    if (!AiNativeAlphaVersionIdSchema.safeParse(rawVersionId).success) this.invalid();
    const query = AiNativeRegisteredSourceGetV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) this.invalid();
    const source = await this.drafts.registeredSource(this.actor(request), query.data.alpha_id, rawVersionId);
    return sendTagged(reply, request, source.etag, source);
  }

  @Post("drafts/:draftId/restore")
  async restore(@Req() request: AiNativeDraftsHttpRequest, @Res() reply: FastifyReply, @Param("draftId") rawDraftId: string, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    this.draftId(rawDraftId);
    const parsed = AiNativeDraftRestoreV1RequestSchema.safeParse(body);
    if (!parsed.success) this.invalid();
    const { receipt, replayed } = await this.drafts.restore(this.actor(request), rawDraftId, parsed.data);
    return sendWrite(reply, replayed ? 200 : 201, receipt);
  }

  // --------------------------------------------------------------- proposals

  @Get("drafts/:draftId/proposals")
  async proposalList(@Req() request: AiNativeDraftsHttpRequest, @Res() reply: FastifyReply, @Param("draftId") rawDraftId: string, @Query() rawQuery: unknown) {
    this.draftId(rawDraftId);
    const query = AiNativeProposalListV1RequestSchema.safeParse(rawQuery ?? {});
    if (!query.success) this.invalid();
    const page = await this.proposals.list(this.actor(request), rawDraftId, query.data);
    return sendTagged(reply, request, page.etag, page);
  }

  @Get("proposals/:proposalId")
  async proposal(@Req() request: AiNativeDraftsHttpRequest, @Res() reply: FastifyReply, @Param("proposalId") rawProposalId: string, @Query() rawQuery: unknown) {
    this.proposalId(rawProposalId);
    if (!AiNativeProposalGetV1RequestSchema.safeParse(rawQuery ?? {}).success) this.invalid();
    const proposal = await this.proposals.get(this.actor(request), rawProposalId);
    return sendTagged(reply, request, etagOf("proposal", [proposal, request.portalUser.userId]), proposal);
  }

  @Post("proposals/:proposalId/apply")
  async apply(@Req() request: AiNativeDraftsHttpRequest, @Res() reply: FastifyReply, @Param("proposalId") rawProposalId: string, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    this.proposalId(rawProposalId);
    const parsed = AiNativeProposalApplyV1RequestSchema.safeParse(body);
    if (!parsed.success) this.invalid();
    const { receipt, replayed } = await this.proposals.apply(this.actor(request), rawProposalId, parsed.data);
    return sendWrite(reply, replayed ? 200 : 201, receipt);
  }

  @Post("proposals/:proposalId/reject")
  async reject(@Req() request: AiNativeDraftsHttpRequest, @Res() reply: FastifyReply, @Param("proposalId") rawProposalId: string, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    this.proposalId(rawProposalId);
    const parsed = AiNativeProposalRejectV1RequestSchema.safeParse(body);
    if (!parsed.success) this.invalid();
    const { proposal } = await this.proposals.reject(this.actor(request), rawProposalId, parsed.data);
    return sendWrite(reply, 200, proposal);
  }

  // ----------------------------------------------------------------- helpers

  private actor(request: AiNativeDraftsHttpRequest) {
    return { actorUserId: request.portalUser.userId, workspaceId: request.portalWorkspaceId };
  }

  private draftId(raw: string): void {
    if (!AiNativeDraftIdSchema.safeParse(raw).success) this.invalid();
  }

  private proposalId(raw: string): void {
    if (!AiNativeProposalIdSchema.safeParse(raw).success) this.invalid();
  }

  private invalid(): never {
    throw new AiNativeError("AI_NATIVE_DRAFTS_INVALID", "Invalid AI Native drafts request.", 400);
  }

  /** The same origin + double-submit CSRF proof as the session controller's writes. */
  private assertMutationSecurity(request: AiNativeDraftsHttpRequest): void {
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
