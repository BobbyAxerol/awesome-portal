import { Body, Controller, Delete, Get, Header, Inject, Param, Post, Req, UseGuards } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { AuthError } from "../auth/auth.service";
import type { PortalUser } from "../domain";
import { AccountLifecycleService } from "./account-lifecycle.service";
import { AllowDelegatedManager, OwnerAccessGuard } from "./owner-access.guard";
import { ResearchVisibilityError, ResearchVisibilityService } from "./research-visibility.service";

interface AuthedRequest extends FastifyRequest {
  portalUser: PortalUser;
  portalSession: { sessionId: string };
}

const UsernameParam = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);
const UpsertSchema = z
  .object({
    username: UsernameParam,
    scope: z.enum(["ALL_WORKSPACES", "SPECIFIC_WORKSPACES"]),
    access_level: z.enum(["READ_ONLY", "FULL_ACCESS"]),
    workspace_ids: z.array(z.string().min(1).max(128)).max(128).optional(),
    note: z.string().max(240).nullable().optional(),
  })
  .strict();

function failure(error: unknown): AuthError {
  if (error instanceof AuthError) return error;
  if (error instanceof ResearchVisibilityError) {
    return new AuthError(error.reasonCode, error.message, error.status);
  }
  return new AuthError("RESEARCH_VISIBILITY_FAILED", "The research visibility change could not be completed.", 500);
}

/**
 * Owner + delegated manager administrative surface for cross-workspace Research visibility.
 * Follows the exact security model of `ExecutionDefaultGrantsController`:
 * Origin/CSRF + Owner/Delegated-Manager (`OwnerAccessGuard`), Idempotency key + Step-Up on mutations.
 */
@AllowDelegatedManager("administration.profile_access.manage", "administration.users.manage")
@UseGuards(OwnerAccessGuard)
@Controller("/api/admin/research-visibility")
export class ResearchVisibilityController {
  constructor(
    @Inject(ResearchVisibilityService) private readonly service: ResearchVisibilityService,
    @Inject(AccountLifecycleService) private readonly lifecycle: AccountLifecycleService,
  ) {}

  private async mutationPreconditions(request: AuthedRequest): Promise<string> {
    const key = request.headers["x-portal-idempotency-key"];
    if (typeof key !== "string" || !/^[A-Za-z0-9._:-]{8,128}$/.test(key.trim())) {
      throw new AuthError("IDEMPOTENCY_KEY_REQUIRED", "Every access change needs an x-portal-idempotency-key header.", 400);
    }
    if (!(await this.lifecycle.stepUpExpiry(request.portalSession.sessionId))) {
      throw new AuthError("STEP_UP_REQUIRED", "Re-enter your password to confirm this action.", 403);
    }
    return key.trim();
  }

  @Header("Cache-Control", "no-store")
  @Get()
  async list() {
    try {
      return await this.service.listAdminView();
    } catch (error) {
      throw failure(error);
    }
  }

  @Header("Cache-Control", "no-store")
  @Post()
  async upsert(@Req() request: AuthedRequest, @Body() body: unknown) {
    const parsed = UpsertSchema.safeParse(body);
    if (!parsed.success) {
      throw new AuthError("INVALID_REQUEST", "Invalid research visibility grant request.", 422);
    }
    const idempotencyKey = await this.mutationPreconditions(request);
    try {
      return await this.service.upsertGrant({
        actorUserId: request.portalUser.userId,
        username: parsed.data.username,
        scope: parsed.data.scope,
        accessLevel: parsed.data.access_level,
        workspaceIds: parsed.data.workspace_ids,
        note: parsed.data.note ?? null,
        idempotencyKey,
      });
    } catch (error) {
      throw failure(error);
    }
  }

  @Header("Cache-Control", "no-store")
  @Delete("/:username")
  async revoke(@Req() request: AuthedRequest, @Param("username") rawUsername: string) {
    const parsed = UsernameParam.safeParse(rawUsername);
    if (!parsed.success) {
      throw new AuthError("INVALID_REQUEST", "Invalid username.", 422);
    }
    const idempotencyKey = await this.mutationPreconditions(request);
    try {
      return await this.service.revokeGrant({
        actorUserId: request.portalUser.userId,
        username: parsed.data,
        idempotencyKey,
      });
    } catch (error) {
      throw failure(error);
    }
  }
}
