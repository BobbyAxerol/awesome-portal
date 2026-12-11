import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { FastifyRequest } from "fastify";
import { AuthSession, PortalUser } from "../domain";
import { mutationSecurityDenial } from "../auth/mutation-security";
import { SessionGuard } from "../facade/session.guard";
import { WorkspacesRepository } from "../repos/workspaces";
import { ControlApiConfig } from "../config";
import { CONTROL_API_CONFIG } from "../tokens";
import { ExecutionReadScopeError } from "./read-scope";
import {
  ObservedReadError,
  observedAnalyticsQuery,
  observedArchivedAlphasQuery,
  observedOverviewQuery,
  observedResearchLinkQuery,
  observedResearchLinkUpsertBody,
} from "./observed-read.contract";
import { ObservedReadService } from "./observed-read.service";

interface ObservedRequest extends FastifyRequest {
  portalUser: PortalUser;
  portalSession: AuthSession & { csrfSecretHash?: string };
  portalWorkspaceId: string;
  portalViewerWorkspaceId?: string;
}

const VALID_ALPHA_ID = /^[A-Za-z0-9@._:-]{1,256}$/;

/**
 * Closed named GETs, no relation/URL/SQL selector (same rule as manager-model.controller.ts).
 * Registered only when FEATURE_EXECUTION_OBSERVED_READ is on; the service also refuses when it is off.
 * Same workspace gate as the legacy lists: canReadExecution, pinned to the projection workspace.
 */
@Controller("/api/v1/execution/observed")
@UseGuards(SessionGuard)
export class ObservedReadController {
  constructor(
    @Inject(ObservedReadService) private readonly observed: ObservedReadService,
    @Inject(WorkspacesRepository) private readonly workspaces: WorkspacesRepository,
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
  ) {}

  private async gate<T extends { environment: "paper" | "sandbox" | "live"; workspace_id?: string }>(
    request: ObservedRequest,
    raw: unknown,
    schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } },
  ) {
    if (!this.observed.enabled()) throw new ObservedReadError("EXECUTION_OBSERVED_READ_DISABLED", 404);
    const parsed = schema.safeParse(raw ?? {});
    if (!parsed.success) throw new ObservedReadError("EXECUTION_OBSERVED_QUERY_INVALID", 400);
    const query = parsed.data;
    const workspace = query.workspace_id ?? request.portalWorkspaceId;
    if (!(await this.workspaces.canReadExecution(workspace, request.portalUser.userId, query.environment)))
      throw new ExecutionReadScopeError("EXECUTION_READ_NOT_AVAILABLE", 404);
    // The observed lane reads the single retained projection workspace, like resource-read.
    if (!this.config.EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID || workspace !== this.config.EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID)
      throw new ExecutionReadScopeError("EXECUTION_READ_NOT_AVAILABLE", 404);
    return {
      query,
      principal: {
        user: request.portalUser,
        session: request.portalSession,
        workspaceId: workspace,
        viewerWorkspaceId: request.portalViewerWorkspaceId ?? request.portalWorkspaceId,
      },
    };
  }

  @Get("/overview") @Header("Cache-Control", "private, no-store")
  async overview(@Req() request: ObservedRequest, @Query() raw: unknown) {
    const { query, principal } = await this.gate(request, raw, observedOverviewQuery);
    return this.observed.overview(principal, query.environment);
  }

  @Get("/overview/series") @Header("Cache-Control", "private, no-store")
  async overviewSeries(@Req() request: ObservedRequest, @Query() raw: unknown) {
    const { query, principal } = await this.gate(request, raw, observedAnalyticsQuery);
    return this.observed.overviewSeries(principal, query.environment, query.window);
  }

  @Get("/portfolios") @Header("Cache-Control", "private, no-store")
  async portfolios(@Req() request: ObservedRequest, @Query() raw: unknown) {
    const { query, principal } = await this.gate(request, raw, observedAnalyticsQuery);
    return this.observed.portfolios(principal, query.environment, query.window);
  }

  @Get("/alphas") @Header("Cache-Control", "private, no-store")
  async alphas(@Req() request: ObservedRequest, @Query() raw: unknown) {
    const { query, principal } = await this.gate(request, raw, observedAnalyticsQuery);
    return this.observed.alphas(principal, query.environment, query.window);
  }

  @Get("/alphas/archived") @Header("Cache-Control", "private, no-store")
  async archivedAlphas(@Req() request: ObservedRequest, @Query() raw: unknown) {
    if (!this.observed.enabled()) throw new ObservedReadError("EXECUTION_OBSERVED_READ_DISABLED", 404);
    const parsed = observedArchivedAlphasQuery.safeParse(raw ?? {});
    if (!parsed.success) throw new ObservedReadError("EXECUTION_OBSERVED_QUERY_INVALID", 400);
    const workspace = parsed.data.workspace_id ?? request.portalWorkspaceId;
    if (!this.config.EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID || workspace !== this.config.EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID) {
      throw new ExecutionReadScopeError("EXECUTION_READ_NOT_AVAILABLE", 404);
    }
    const allowedEnvs: Array<"paper" | "sandbox" | "live"> = [];
    for (const env of ["paper", "sandbox", "live"] as const) {
      if (await this.workspaces.canReadExecution(workspace, request.portalUser.userId, env)) {
        allowedEnvs.push(env);
      }
    }
    if (allowedEnvs.length === 0) {
      throw new ExecutionReadScopeError("EXECUTION_READ_NOT_AVAILABLE", 404);
    }
    return this.observed.archivedAlphas(
      {
        user: request.portalUser,
        session: request.portalSession,
        workspaceId: workspace,
        viewerWorkspaceId: request.portalViewerWorkspaceId ?? request.portalWorkspaceId,
      },
      allowedEnvs,
    );
  }

  @Get("/alphas/:alphaId") @Header("Cache-Control", "private, no-store")
  async alphaDetail(@Req() request: ObservedRequest, @Param("alphaId") alphaId: string, @Query() raw: unknown) {
    const { query, principal } = await this.gate(request, raw, observedAnalyticsQuery);
    if (!alphaId || !VALID_ALPHA_ID.test(alphaId)) {
      throw new ObservedReadError("EXECUTION_OBSERVED_QUERY_INVALID", 400);
    }
    return this.observed.alphaDetail(principal, query.environment, alphaId, query.window);
  }

  @Get("/alphas/:alphaId/deep") @Header("Cache-Control", "private, no-store")
  async alphaDeep(@Req() request: ObservedRequest, @Param("alphaId") alphaId: string, @Query() raw: unknown) {
    const { query, principal } = await this.gate(request, raw, observedAnalyticsQuery);
    if (!alphaId || !VALID_ALPHA_ID.test(alphaId)) {
      throw new ObservedReadError("EXECUTION_OBSERVED_QUERY_INVALID", 400);
    }
    return this.observed.alphaDeep(principal, query.environment, alphaId, query.window);
  }

  @Get("/portfolios/:portfolioId/deep") @Header("Cache-Control", "private, no-store")
  async portfolioDeep(@Req() request: ObservedRequest, @Param("portfolioId") portfolioId: string, @Query() raw: unknown) {
    const { query, principal } = await this.gate(request, raw, observedAnalyticsQuery);
    if (!portfolioId || !VALID_ALPHA_ID.test(portfolioId)) {
      throw new ObservedReadError("EXECUTION_OBSERVED_QUERY_INVALID", 400);
    }
    return this.observed.portfolioDeep(principal, query.environment, portfolioId, query.window);
  }

  @Get("/alphas/:alphaId/research-link") @Header("Cache-Control", "private, no-store")
  async getAlphaResearchLink(@Req() request: ObservedRequest, @Param("alphaId") alphaId: string, @Query() raw: unknown) {
    const { principal } = await this.gate(request, raw, observedResearchLinkQuery);
    if (!alphaId || !VALID_ALPHA_ID.test(alphaId)) {
      throw new ObservedReadError("EXECUTION_OBSERVED_QUERY_INVALID", 400);
    }
    return this.observed.getAlphaResearchLink(principal, alphaId);
  }

  @Post("/alphas/:alphaId/research-link") @HttpCode(200) @Header("Cache-Control", "private, no-store")
  async upsertAlphaResearchLink(@Req() request: ObservedRequest, @Param("alphaId") alphaId: string, @Body() rawBody: unknown) {
    if (!this.observed.enabled()) throw new ObservedReadError("EXECUTION_OBSERVED_READ_DISABLED", 404);
    const denial = mutationSecurityDenial(request, {
      csrfSecretHash: request.portalSession.csrfSecretHash ?? "",
      allowedOrigin: this.config.PORTAL_PUBLIC_ORIGIN,
    });
    if (denial) throw new ObservedReadError("EXECUTION_OBSERVED_FORBIDDEN", 403);
    if (!alphaId || !VALID_ALPHA_ID.test(alphaId)) {
      throw new ObservedReadError("EXECUTION_OBSERVED_QUERY_INVALID", 400);
    }
    const parsed = observedResearchLinkUpsertBody.safeParse(rawBody ?? {});
    if (!parsed.success) throw new ObservedReadError("EXECUTION_OBSERVED_QUERY_INVALID", 400);
    const body = parsed.data;
    const workspace = body.workspace_id ?? request.portalWorkspaceId;
    if (!(await this.workspaces.canReadExecution(workspace, request.portalUser.userId, body.environment))) {
      throw new ExecutionReadScopeError("EXECUTION_READ_NOT_AVAILABLE", 404);
    }
    if (!this.config.EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID || workspace !== this.config.EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID) {
      throw new ExecutionReadScopeError("EXECUTION_READ_NOT_AVAILABLE", 404);
    }
    return this.observed.upsertAlphaResearchLink(
      {
        user: request.portalUser,
        session: request.portalSession,
        workspaceId: workspace,
        viewerWorkspaceId: request.portalViewerWorkspaceId ?? request.portalWorkspaceId,
      },
      alphaId,
      body,
    );
  }
}
