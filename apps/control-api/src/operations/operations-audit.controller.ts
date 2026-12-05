import { Controller, Get, Header, Inject, Query, Req, UseGuards } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import type { PortalUser } from "../domain";
import { SessionGuard } from "../facade/session.guard";
import { GovernanceError } from "../governance/governance.service";
import { WorkspacesRepository } from "../repos/workspaces";
import { OperationsAuditService } from "./operations-audit.service";

interface AuditRequest extends FastifyRequest {
  portalUser: PortalUser;
  portalWorkspaceId: string;
}

/** Serves `GET /api/v1/execution/operations/audit` for authenticated workspace members. */
@UseGuards(SessionGuard)
@Controller("/api/v1/execution/operations/audit")
export class OperationsAuditController {
  constructor(
    @Inject(OperationsAuditService) private readonly audit: OperationsAuditService,
    @Inject(WorkspacesRepository) private readonly workspaces: WorkspacesRepository,
  ) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  async list(@Req() request: AuditRequest, @Query() raw: unknown) {
    const parsed = this.audit.parseQuery(raw);
    const workspaceId = parsed.workspaceId ?? request.portalWorkspaceId;
    if (!workspaceId) {
      throw new GovernanceError("EXECUTION_READ_NOT_AVAILABLE", "Workspace is unavailable or not authorized.", 404);
    }
    const member = await this.workspaces.isMember(workspaceId, request.portalUser.userId);
    if (!member) {
      throw new GovernanceError("EXECUTION_READ_NOT_AVAILABLE", "Workspace is unavailable or not authorized.", 404);
    }
    return this.audit.list(workspaceId, raw);
  }
}
