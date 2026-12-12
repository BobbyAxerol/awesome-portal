/** P14 same-origin Split / chronology BFF route. */

import { Controller, Get, Inject, Param, Query, Req, Res, UseGuards } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";

import { SessionGuard } from "../facade/session.guard";
import { WorkspacesRepository } from "../repos/workspaces";
import { resolveResearchWorkspaceAccess } from "./workspace-access";
import { sendRevalidatable } from "./etag";
import { ResearchSplitReadQuerySchema, ResearchSplitRunIdSchema } from "./split.contract";
import { ResearchSplitError } from "./split.error";
import { ResearchSplitService } from "./split.service";

interface SplitRequest extends FastifyRequest {
  portalUser: { userId: string };
  portalWorkspaceId: string;
}

@UseGuards(SessionGuard)
@Controller("/api/v1/quantbt/runs")
export class ResearchSplitController {
  constructor(
    @Inject(ResearchSplitService) private readonly service: ResearchSplitService,
    @Inject(WorkspacesRepository) private readonly workspaces: WorkspacesRepository,
  ) {}

  @Get(":runId/split")
  async detail(
    @Req() request: SplitRequest,
    @Res() reply: FastifyReply,
    @Param("runId") rawRunId: string,
    @Query() rawQuery: unknown,
  ) {
    const runId = this.runId(rawRunId);
    const query = ResearchSplitReadQuerySchema.safeParse(rawQuery);
    if (!query.success) this.invalid();
    const workspaceId = await this.workspace(request, query.data.workspace_id, runId);
    const body = await this.withAbort(request, (signal) => this.service.detail(
      { workspaceId, actorUserId: request.portalUser.userId }, runId, signal,
    ));
    return sendRevalidatable(reply, request, body);
  }

  private async withAbort<T>(request: FastifyRequest, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const abort = new AbortController();
    const onAborted = () => abort.abort();
    request.raw.once("aborted", onAborted);
    try {
      return await work(abort.signal);
    } finally {
      request.raw.off("aborted", onAborted);
    }
  }

  private runId(raw: string): string {
    if (!ResearchSplitRunIdSchema.safeParse(raw).success) this.invalid();
    return raw;
  }

  private invalid(): never {
    throw new ResearchSplitError("RESEARCH_SPLIT_INVALID", "Invalid Research Split request.", 400);
  }

  private async workspace(request: SplitRequest, rawWorkspaceId: string | undefined, runId?: string): Promise<string> {
    const resolved = await resolveResearchWorkspaceAccess(
      this.workspaces,
      rawWorkspaceId,
      request.portalWorkspaceId,
      request.portalUser.userId,
      { runId, mode: "READ" },
    );
    if (!resolved) {
      throw new ResearchSplitError("RESEARCH_SPLIT_NOT_FOUND", "Research workspace was not found.", 404);
    }
    return resolved;
  }
}
