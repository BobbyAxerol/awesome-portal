import { Controller, Get, Header, Inject, Param, Query, Req, UseGuards } from "@nestjs/common";
import { FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";

import { PortalUser } from "../domain";
import { SessionGuard } from "../facade/session.guard";
import { WorkspacesRepository } from "../repos/workspaces";
import { CONTROL_API_POOL } from "../tokens";
import { ResearchRunIdSchema } from "./run-library.contract";
import { ResearchRunLibraryError } from "./run-library.error";
import { resolveResearchWorkspaceAccess } from "./workspace-access";

interface RunAttributionRequest extends FastifyRequest {
  portalUser: PortalUser;
  portalWorkspaceId: string;
}

const RunAttributionQuerySchema = z.object({
  workspace_id: z.string().regex(/^[A-Za-z0-9._-]{1,128}$/).optional(),
}).strict();

@UseGuards(SessionGuard)
@Controller("/api/v1/quantbt/runs")
export class ResearchRunAttributionController {
  constructor(
    @Inject(CONTROL_API_POOL) private readonly pool: Pool,
    private readonly workspaces: WorkspacesRepository,
  ) {}

  @Get(":runId/attribution")
  @Header("Cache-Control", "private, no-store")
  async attribution(
    @Req() request: RunAttributionRequest,
    @Param("runId") rawRunId: string,
    @Query() rawQuery: unknown,
  ) {
    if (!ResearchRunIdSchema.safeParse(rawRunId).success) {
      throw new ResearchRunLibraryError("RESEARCH_RUN_LIBRARY_INVALID", "Invalid Research run identifier.", 400);
    }
    const query = RunAttributionQuerySchema.safeParse(rawQuery);
    if (!query.success) {
      throw new ResearchRunLibraryError("RESEARCH_RUN_LIBRARY_INVALID", "Invalid Research attribution query.", 400);
    }
    const workspaceId = await resolveResearchWorkspaceAccess(
      this.workspaces,
      query.data.workspace_id,
      request.portalWorkspaceId,
      request.portalUser.userId,
      { runId: rawRunId, mode: "READ" },
    );
    if (!workspaceId) {
      throw new ResearchRunLibraryError("RESEARCH_RUN_LIBRARY_NOT_FOUND", "Research run was not found.", 404);
    }

    const result = await this.pool.query<{
      workspace_id: string;
      workspace_name: string | null;
      run_id: string;
      alpha_id: string | null;
      alpha_version_id: string | null;
      created_by_user_id: string | null;
      created_by_username: string | null;
      created_by_display_name: string | null;
      submitted_at_utc_ms: string | number;
    }>(
      `SELECT w.workspace_id,
              w.name AS workspace_name,
              COALESCE(r.run_id, l.run_id) AS run_id,
              COALESCE(av.alpha_id, l.alpha_id) AS alpha_id,
              COALESCE(a.alpha_version_id, l.alpha_version_id) AS alpha_version_id,
              COALESCE(r.submitted_by_user_id, w.owner_user_id) AS created_by_user_id,
              u.username AS created_by_username,
              COALESCE(NULLIF(trim(u.display_name), ''), u.username) AS created_by_display_name,
              floor(extract(epoch FROM COALESCE(r.created_at, l.created_at, w.created_at)) * 1000)::bigint AS submitted_at_utc_ms
         FROM public.workspaces w
         LEFT JOIN research.runs r
           ON r.workspace_id = w.workspace_id
          AND r.run_id = $2
         LEFT JOIN research.attempts a
           ON a.workspace_id = r.workspace_id
          AND a.attempt_id = r.attempt_id
         LEFT JOIN research.alpha_versions av
           ON av.workspace_id = a.workspace_id
          AND av.alpha_version_id = a.alpha_version_id
         LEFT JOIN research.run_library_rows_v1 l
           ON l.workspace_id = w.workspace_id
          AND l.run_id = $2
         LEFT JOIN public.portal_users u
           ON u.user_id = COALESCE(r.submitted_by_user_id, w.owner_user_id)
        WHERE w.workspace_id = $1
          AND (r.run_id IS NOT NULL OR l.run_id IS NOT NULL)
        LIMIT 1`,
      [workspaceId, rawRunId],
    );

    const row = result.rows[0];
    if (!row) {
      throw new ResearchRunLibraryError("RESEARCH_RUN_LIBRARY_NOT_FOUND", "Research run was not found.", 404);
    }

    return {
      schema_version: "research.run-attribution.v1" as const,
      run_id: row.run_id,
      workspace_id: row.workspace_id,
      workspace_name: row.workspace_name,
      alpha_id: row.alpha_id ?? null,
      alpha_version_id: row.alpha_version_id ?? null,
      created_by: {
        user_id: row.created_by_user_id ?? null,
        username: row.created_by_username ?? null,
        display_name: row.created_by_display_name ?? null,
      },
      submitted_at_utc_ms: Number(row.submitted_at_utc_ms) || 0,
    };
  }
}
