/** P13 same-origin Evidence Flow Hub BFF routes. */

import { Controller, Get, Inject, Param, Query, Req, Res, UseGuards } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";

import { SessionGuard } from "../facade/session.guard";
import { WorkspacesRepository } from "../repos/workspaces";
import { resolveResearchWorkspaceAccess } from "./workspace-access";
import type { PortalUser } from "../domain";
import { sendRevalidatable } from "./etag";
import {
  ResearchEvidenceReadQuerySchema,
  ResearchEvidenceRunIdSchema,
  ResearchEvidenceSeriesQuerySchema,
} from "./evidence.contract";
import { ResearchEvidenceError } from "./evidence.error";
import { ResearchEvidenceService } from "./evidence.service";

interface EvidenceRequest extends FastifyRequest {
  portalUser: PortalUser;
  portalWorkspaceId: string;
}
@UseGuards(SessionGuard)
@Controller("/api/v1/quantbt/runs")
export class ResearchEvidenceController {
  constructor(
    @Inject(ResearchEvidenceService) private readonly service: ResearchEvidenceService,
    @Inject(WorkspacesRepository) private readonly workspaces: WorkspacesRepository,
  ) {}

  @Get(":runId/evidence")
  async hub(
    @Req() request: EvidenceRequest,
    @Res() reply: FastifyReply,
    @Param("runId") rawRunId: string,
    @Query() rawQuery: unknown,
  ) {
    const runId = this.runId(rawRunId);
    const query = ResearchEvidenceReadQuerySchema.safeParse(rawQuery);
    if (!query.success) this.invalid();
    const workspaceId = await this.workspace(request, query.data.workspace_id, runId);
    const body = await this.withAbort(request, (signal) => this.service.hub(
      { workspaceId, actorUserId: request.portalUser.userId }, runId, signal, request.portalUser,
    ));
    return this.conditional(reply, request, body);
  }

  @Get(":runId/evidence/series")
  async series(
    @Req() request: EvidenceRequest,
    @Res() reply: FastifyReply,
    @Param("runId") rawRunId: string,
    @Query() rawQuery: unknown,
  ) {
    const runId = this.runId(rawRunId);
    const query = ResearchEvidenceSeriesQuerySchema.safeParse(rawQuery);
    if (!query.success) this.invalid();
    const workspaceId = await this.workspace(request, query.data.workspace_id, runId);
    const body = await this.withAbort(request, (signal) => this.service.series(
      { workspaceId, actorUserId: request.portalUser.userId }, runId, query.data.kind, signal,
    ));
    return this.conditional(reply, request, body);
  }

  /**
   * RF-05 CG-P13-13 · revalidation that survives the gateway.
   *
   * nginx gzip turns a strong `"p13r1_…"` into `W/"p13r1_…"`, so a browser
   * echoes the weak form.  If-None-Match uses the weak comparison (RFC 9110
   * §13.1.2): opaque tags are compared with any `W/` prefix removed, over a
   * comma-separated list, and `*` matches any current representation.  Every
   * 200/304 is `private` and must be revalidated before reuse.
   */
  private conditional(reply: FastifyReply, request: FastifyRequest, body: { etag: string | null }) {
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
    if (!ResearchEvidenceRunIdSchema.safeParse(raw).success) this.invalid();
    return raw;
  }

  private invalid(): never {
    throw new ResearchEvidenceError("RESEARCH_EVIDENCE_INVALID", "Invalid Research Evidence request.", 400);
  }

  private async workspace(request: EvidenceRequest, rawWorkspaceId: string | undefined, runId?: string): Promise<string> {
    const resolved = await resolveResearchWorkspaceAccess(
      this.workspaces,
      rawWorkspaceId,
      request.portalWorkspaceId,
      request.portalUser.userId,
      { runId, mode: "READ" },
    );
    if (!resolved) {
      throw new ResearchEvidenceError("RESEARCH_EVIDENCE_NOT_FOUND", "Research workspace was not found.", 404);
    }
    return resolved;
  }
}
