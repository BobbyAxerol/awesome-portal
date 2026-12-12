/** P12 same-origin, session-scoped Run Library read routes. */

import { Controller, Get, Header, Inject, Optional, Param, Query, Req, UseGuards } from "@nestjs/common";
import { FastifyRequest } from "fastify";

import { PortalUser } from "../domain";
import { SessionGuard } from "../facade/session.guard";
import { WorkspacesRepository } from "../repos/workspaces";
import {
  ResearchRunIdSchema,
  ResearchRunLibraryAlphaCatalogueQuerySchema,
  ResearchRunLibraryQuerySchema,
  ResearchRunLibraryWorkspaceQuerySchema,
} from "./run-library.contract";
import { ResearchRunLibraryError } from "./run-library.error";
import { ResearchRunLibraryService } from "./run-library.service";
import { ResearchProgressService } from "./progress.service";
import { resolveResearchWorkspaceAccess } from "./workspace-access";

interface RunLibraryRequest extends FastifyRequest {
  portalUser: PortalUser;
  portalWorkspaceId: string;
}

/**
 * The browser sees only named Screen-01 operations.  It never receives a
 * relation name, database cursor, source lease, worker attempt, artifact path
 * or any input that could turn the persisted reader into a query console.
 */
@UseGuards(SessionGuard)
@Controller("/api/v1/quantbt/runs")
export class ResearchRunLibraryController {
  constructor(
    private readonly service: ResearchRunLibraryService,
    private readonly workspaces: WorkspacesRepository,
    /** E10: the library converges stuck runs before it lists them, like Run Progress. */
    @Optional() @Inject(ResearchProgressService) private readonly progress?: ResearchProgressService,
  ) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  async list(@Req() request: RunLibraryRequest, @Query() rawQuery: unknown) {
    const query = ResearchRunLibraryQuerySchema.safeParse(rawQuery);
    if (!query.success) this.invalid();
    if (!query.data.workspace_id && query.data.scope !== "workspace"
        && typeof this.workspaces.listAccessibleResearchWorkspaces === "function") {
      const accessible = await this.workspaces.listAccessibleResearchWorkspaces(request.portalUser.userId);
      if (accessible.length > 0) {
        const workspaceId = accessible.some((w) => w.workspaceId === request.portalWorkspaceId)
          ? request.portalWorkspaceId
          : accessible[0]!.workspaceId;
        const workspaceIds = accessible.map((w) => w.workspaceId);
        await this.progress?.reconcileBestEffort({ workspaceId, actorUserId: request.portalUser.userId });
        return this.service.list(
          { workspaceId, actorUserId: request.portalUser.userId },
          { ...query.data, scope: query.data.scope ?? "all", workspace_id: workspaceId },
          workspaceIds,
        );
      }
    }
    const workspaceId = await this.workspace(request, query.data.workspace_id);
    await this.progress?.reconcileBestEffort({ workspaceId, actorUserId: request.portalUser.userId });
    return this.service.list(
      { workspaceId, actorUserId: request.portalUser.userId },
      { ...query.data, scope: query.data.scope ?? "workspace", workspace_id: workspaceId },
    );
  }

  @Get("alpha-catalogue")
  @Header("Cache-Control", "private, no-store")
  async alphaCatalogue(@Req() request: RunLibraryRequest, @Query() rawQuery: unknown) {
    const query = ResearchRunLibraryAlphaCatalogueQuerySchema.safeParse(rawQuery);
    if (!query.success) this.invalid();
    if (!query.data.workspace_id && query.data.scope !== "workspace"
        && typeof this.workspaces.listAccessibleResearchWorkspaces === "function") {
      const accessible = await this.workspaces.listAccessibleResearchWorkspaces(request.portalUser.userId);
      if (accessible.length > 0) {
        const workspaceId = accessible.some((w) => w.workspaceId === request.portalWorkspaceId)
          ? request.portalWorkspaceId
          : accessible[0]!.workspaceId;
        return this.service.alphaCatalogue(
          { workspaceId, actorUserId: request.portalUser.userId },
          query.data,
          accessible.map((w) => w.workspaceId),
        );
      }
    }
    const workspaceId = await this.workspace(request, query.data.workspace_id);
    return this.service.alphaCatalogue({ workspaceId, actorUserId: request.portalUser.userId }, query.data);
  }

  @Get(":runId/sparkline")
  @Header("Cache-Control", "private, no-store")
  async sparkline(
    @Req() request: RunLibraryRequest,
    @Param("runId") rawRunId: string,
    @Query() rawQuery: unknown,
  ) {
    if (!ResearchRunIdSchema.safeParse(rawRunId).success) this.invalid();
    const query = ResearchRunLibraryWorkspaceQuerySchema.safeParse(rawQuery);
    if (!query.success) this.invalid();
    const workspaceId = await this.workspace(request, query.data.workspace_id, rawRunId);
    return this.service.sparkline({ workspaceId, actorUserId: request.portalUser.userId }, rawRunId);
  }

  private invalid(): never {
    throw new ResearchRunLibraryError("RESEARCH_RUN_LIBRARY_INVALID", "Invalid Research Run Library request.", 400);
  }

  private async workspace(request: RunLibraryRequest, rawWorkspaceId: string | undefined, runId?: string): Promise<string> {
    const resolved = await resolveResearchWorkspaceAccess(
      this.workspaces,
      rawWorkspaceId,
      request.portalWorkspaceId,
      request.portalUser.userId,
      { runId, mode: "READ" },
    );
    if (!resolved) {
      // Match the other Research readers: an unobservable workspace is a 404,
      // not an existence oracle.  The repository repeats the membership check
      // under its transaction for a race-safe data boundary.
      throw new ResearchRunLibraryError("RESEARCH_RUN_LIBRARY_NOT_FOUND", "Research workspace was not found.", 404);
    }
    return resolved;
  }
}
