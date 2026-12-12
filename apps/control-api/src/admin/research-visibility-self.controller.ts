import { Controller, Get, Header, Inject, Req, UseGuards } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import type { PortalUser } from "../domain";
import { SessionGuard } from "../facade/session.guard";
import { ResearchVisibilityService } from "./research-visibility.service";

interface AuthedRequest extends FastifyRequest {
  portalUser: PortalUser;
}

/**
 * Self-readable effective Research / cross-workspace visibility endpoint.
 * Behind `SessionGuard` only so non-owner users can inspect their own effective scope
 * in `/administration/my-access` and `/administration/profile-access`.
 */
@UseGuards(SessionGuard)
@Controller("/api/admin/research-visibility/self")
export class ResearchVisibilitySelfController {
  constructor(
    @Inject(ResearchVisibilityService) private readonly service: ResearchVisibilityService,
  ) {}

  @Header("Cache-Control", "no-store")
  @Get()
  async self(@Req() request: AuthedRequest) {
    return this.service.self(request.portalUser.userId, request.portalUser.username);
  }
}
