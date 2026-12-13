import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { FastifyRequest } from "fastify";

import { constantTimeEqual, sha256 } from "../auth/argon";
import { csrfCookieFrom, CSRF_HEADER, originAllowed } from "../auth/cookies";
import { ControlApiConfig } from "../config";
import { PortalUser } from "../domain";
import { SessionGuard } from "../facade/session.guard";
import { WorkspacesRepository } from "../repos/workspaces";
import { CONTROL_API_CONFIG } from "../tokens";
import {
  ResearchAlphaAdmissionDecisionSchema,
  ResearchAlphaAdmissionListQuerySchema,
  ResearchAlphaAdmissionRejectSchema,
  ResearchAlphaAdmissionRequestSchema,
  ResearchAlphaLifecycleMutationSchema,
} from "./alpha-admission.contract";
import { ResearchAlphaAdmissionService } from "./alpha-admission.service";
import { ResearchAlphaImportError } from "./alpha-import.error";
import { resolveResearchWorkspaceAccess } from "./workspace-access";

interface AlphaAdmissionRequest extends FastifyRequest {
  portalUser: PortalUser;
  portalWorkspaceId: string;
  portalSession: { sessionId: string; csrfSecretHash: string };
}

@UseGuards(SessionGuard)
@Controller("/api/v1/research/alpha-admissions")
export class ResearchAlphaAdmissionController {
  constructor(
    @Inject(ResearchAlphaAdmissionService) private readonly service: ResearchAlphaAdmissionService,
    @Inject(WorkspacesRepository) private readonly workspaces: WorkspacesRepository,
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
  ) {}

  @Get("/letters")
  async listLetters(@Req() request: AlphaAdmissionRequest, @Query() rawQuery: unknown) {
    const query = ResearchAlphaAdmissionListQuerySchema.safeParse(rawQuery);
    if (!query.success) {
      throw new ResearchAlphaImportError("RESEARCH_ALPHA_IMPORT_INVALID", "Invalid admission letter query.", 400);
    }
    return this.service.listLetters(
      request.portalUser,
      { workspaceId: request.portalWorkspaceId, actorUserId: request.portalUser.userId },
      { status: query.data.status, alphaId: query.data.alpha_id, limit: query.data.limit },
    );
  }

  @Post("/letters")
  @HttpCode(201)
  async requestLetter(@Req() request: AlphaAdmissionRequest, @Body() body: unknown) {
    this.assertMutationSecurity(request);
    const parsed = ResearchAlphaAdmissionRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchAlphaImportError("RESEARCH_ALPHA_IMPORT_INVALID", "Invalid Alpha Admission Letter payload.", 400);
    }
    const workspaceId = await resolveResearchWorkspaceAccess(
      this.workspaces,
      parsed.data.workspace_id,
      request.portalWorkspaceId,
      request.portalUser.userId,
      { mode: "WRITE", alphaVersionId: parsed.data.alpha_version_id },
    );
    if (!workspaceId) {
      throw new ResearchAlphaImportError("RESEARCH_ALPHA_ADMISSION_NOT_FOUND", "Workspace not found.", 404);
    }
    return this.service.requestLetter(
      request.portalUser,
      { workspaceId, actorUserId: request.portalUser.userId },
      {
        alphaVersionId: parsed.data.alpha_version_id,
        requestSummary: parsed.data.request_summary,
      },
    );
  }

  @Post("/letters/:letter_id/accept")
  @HttpCode(200)
  async acceptLetter(
    @Req() request: AlphaAdmissionRequest,
    @Param("letter_id") letterId: string,
    @Body() body: unknown,
  ) {
    this.assertMutationSecurity(request);
    const parsed = ResearchAlphaAdmissionDecisionSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new ResearchAlphaImportError("RESEARCH_ALPHA_IMPORT_INVALID", "Invalid admission accept payload.", 400);
    }
    return this.service.acceptLetter(request.portalUser, letterId, { note: parsed.data.note });
  }

  @Post("/letters/:letter_id/reject")
  @HttpCode(200)
  async rejectLetter(
    @Req() request: AlphaAdmissionRequest,
    @Param("letter_id") letterId: string,
    @Body() body: unknown,
  ) {
    this.assertMutationSecurity(request);
    const parsed = ResearchAlphaAdmissionRejectSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchAlphaImportError("RESEARCH_ALPHA_IMPORT_INVALID", "Rejection note (>= 4 characters) is required.", 400);
    }
    return this.service.rejectLetter(request.portalUser, letterId, { note: parsed.data.note });
  }

  @Post("/versions/:alpha_version_id/archive")
  @HttpCode(200)
  async archiveVersion(
    @Req() request: AlphaAdmissionRequest,
    @Param("alpha_version_id") alphaVersionId: string,
    @Body() body: unknown,
  ) {
    this.assertMutationSecurity(request);
    const parsed = ResearchAlphaLifecycleMutationSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchAlphaImportError("RESEARCH_ALPHA_IMPORT_INVALID", "Archive rationale note (>= 4 characters) is required.", 400);
    }
    return this.service.archiveOrRetireVersion(request.portalUser, alphaVersionId, "ARCHIVED", { note: parsed.data.note });
  }

  @Post("/versions/:alpha_version_id/retire")
  @HttpCode(200)
  async retireVersion(
    @Req() request: AlphaAdmissionRequest,
    @Param("alpha_version_id") alphaVersionId: string,
    @Body() body: unknown,
  ) {
    this.assertMutationSecurity(request);
    const parsed = ResearchAlphaLifecycleMutationSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchAlphaImportError("RESEARCH_ALPHA_IMPORT_INVALID", "Retire rationale note (>= 4 characters) is required.", 400);
    }
    return this.service.archiveOrRetireVersion(request.portalUser, alphaVersionId, "RETIRED", { note: parsed.data.note });
  }

  private assertMutationSecurity(request: AlphaAdmissionRequest): void {
    const origin = request.headers.origin;
    if (typeof origin !== "string" || !originAllowed(request, this.config.PORTAL_PUBLIC_ORIGIN)) {
      throw new ResearchAlphaImportError("RESEARCH_ALPHA_IMPORT_INVALID", "Request origin is not allowed.", 403);
    }
    const rawHeader = request.headers[CSRF_HEADER];
    const header = typeof rawHeader === "string" ? rawHeader : undefined;
    const cookie = csrfCookieFrom(request);
    if (!header || !cookie || !constantTimeEqual(header, cookie) ||
        !constantTimeEqual(sha256(header), request.portalSession.csrfSecretHash)) {
      throw new ResearchAlphaImportError("RESEARCH_ALPHA_IMPORT_INVALID", "CSRF token is invalid.", 403);
    }
  }
}
