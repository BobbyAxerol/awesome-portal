/**
 * S7-B2 routes S7-7 `POST capsules/exports` and S7-8
 * `GET capsules/exports/{capsuleId}` (DX-220).
 *
 * Order of checks: feature gate (404 `AI_NATIVE_NOT_ENABLED`), capsule gate
 * (404 `AI_NATIVE_CAPSULES_NOT_ENABLED` while `FEATURE_AI_NATIVE_CAPSULES` or
 * `FEATURE_AI_NATIVE_READOUT` is off), Portal session (401), origin + CSRF
 * on the write, zod `safeParse` (400), then membership and session ownership
 * inside the service (one neutral 404). A replay answers 200 with the stored
 * receipt, a new export 201. It never sends a provider anything.
 *
 * S11-B4 (BR-116, BR-83): `GET capsules/exports?session_id&cursor` (the
 * scope-only list), `GET capsules/selection?session_id&alpha_id` (the refs a
 * capsule may name, server-bounded), and, behind
 * `FEATURE_AI_NATIVE_CAPSULE_IMPORT` (404 `AI_NATIVE_CAPSULE_IMPORT_NOT_ENABLED`
 * before the session guard), `POST capsules/imports` / `GET
 * capsules/imports/{importId}`.
 */

import { Body, type CanActivate, Controller, Get, Inject, Injectable, Param, Post, Query, Req, Res, UseFilters, UseGuards } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import type { ControlApiConfig } from "../../config";
import { SessionGuard } from "../../facade/session.guard";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeEnabledGuard } from "../ai-native-enabled.guard";
import { AiNativeError } from "../ai-native.error";
import { type AiNativeMemoryHttpRequest, AiNativeMemoryErrorFilter, assertMemoryMutation, invalidMemoryRequest, sendTagged } from "../memory/memory.http";
import { AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, AiNativeCapsuleIdSchema } from "../session.contract";
import {
  AiNativeCapsuleExportCreateV1RequestSchema,
  AiNativeCapsuleExportGetV1RequestSchema,
  // S11-B4 (BR-116, BR-83)
  AiNativeCapsuleExportListV1RequestSchema,
  AiNativeCapsuleImportCreateV1RequestSchema,
  AiNativeCapsuleImportGetV1RequestSchema,
  AiNativeCapsuleImportIdSchema,
  AiNativeCapsuleSelectionGetV1RequestSchema,
} from "./capsules.contract";
import { AiNativeCapsulesService } from "./capsules.service";

/** DX-199: `FEATURE_AI_NATIVE_CAPSULES` (needs `FEATURE_AI_NATIVE_READOUT`) off → 404 `AI_NATIVE_CAPSULES_NOT_ENABLED` before the session guard. */
@Injectable()
export class AiNativeCapsulesEnabledGuard implements CanActivate {
  constructor(@Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE_CAPSULES" | "FEATURE_AI_NATIVE_READOUT">) {}

  canActivate(): boolean {
    if (this.config.FEATURE_AI_NATIVE_CAPSULES !== "true" || this.config.FEATURE_AI_NATIVE_READOUT !== "true") {
      throw new AiNativeError("AI_NATIVE_CAPSULES_NOT_ENABLED", AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, 404);
    }
    return true;
  }
}

@UseGuards(AiNativeEnabledGuard, AiNativeCapsulesEnabledGuard, SessionGuard)
@UseFilters(AiNativeMemoryErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeCapsulesController {
  constructor(
    @Inject(AiNativeCapsulesService) private readonly capsules: AiNativeCapsulesService,
    @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "PORTAL_PUBLIC_ORIGIN">,
  ) {}

  @Post("capsules/exports")
  async create(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Body() body: unknown) {
    assertMemoryMutation(request, this.config);
    const parsed = AiNativeCapsuleExportCreateV1RequestSchema.safeParse(body);
    if (!parsed.success) invalidMemoryRequest();
    const receipt = await this.capsules.create({ actorUserId: request.portalUser.userId }, request.portalWorkspaceId, parsed.data);
    return reply.code(receipt.replayed ? 200 : 201).send(receipt);
  }

  /** S11-B4 (BR-116): the actor's capsules of one session (declared before `:capsuleId`; the paths differ anyway). */
  @Get("capsules/exports")
  async list(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Query() rawQuery: unknown) {
    const parsed = AiNativeCapsuleExportListV1RequestSchema.safeParse(rawQuery ?? {});
    if (!parsed.success) invalidMemoryRequest();
    const { body, etag } = await this.capsules.list({ actorUserId: request.portalUser.userId }, request.portalWorkspaceId, parsed.data.session_id, parsed.data.cursor);
    return sendTagged(reply, request, etag, body);
  }

  /** S11-B4 (BR-116): the server-chosen, bounded refs a capsule of the scope may name. */
  @Get("capsules/selection")
  async selection(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Query() rawQuery: unknown) {
    const parsed = AiNativeCapsuleSelectionGetV1RequestSchema.safeParse(rawQuery ?? {});
    if (!parsed.success) invalidMemoryRequest();
    const { body, etag } = await this.capsules.selection({ actorUserId: request.portalUser.userId }, request.portalWorkspaceId, parsed.data.session_id, parsed.data.alpha_id);
    return sendTagged(reply, request, etag, body);
  }

  @Get("capsules/exports/:capsuleId")
  async read(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Param("capsuleId") rawCapsuleId: string, @Query() rawQuery: unknown) {
    if (!AiNativeCapsuleIdSchema.safeParse(rawCapsuleId).success) invalidMemoryRequest();
    if (!AiNativeCapsuleExportGetV1RequestSchema.safeParse(rawQuery ?? {}).success) invalidMemoryRequest();
    const { body, etag } = await this.capsules.read({ actorUserId: request.portalUser.userId }, request.portalWorkspaceId, rawCapsuleId);
    return sendTagged(reply, request, etag, body);
  }
}

/** S11-B4 (BR-83): `FEATURE_AI_NATIVE_CAPSULE_IMPORT` off → 404 `AI_NATIVE_CAPSULE_IMPORT_NOT_ENABLED` before the session guard. */
@Injectable()
export class AiNativeCapsuleImportEnabledGuard implements CanActivate {
  constructor(@Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE_CAPSULE_IMPORT">) {}

  canActivate(): boolean {
    if (this.config.FEATURE_AI_NATIVE_CAPSULE_IMPORT !== "true") {
      throw new AiNativeError("AI_NATIVE_CAPSULE_IMPORT_NOT_ENABLED", AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, 404);
    }
    return true;
  }
}

/** S11-B4 (BR-83): capsule import, behind the capsules, readout and import flags; the service re-checks the flag (DX-304). */
@UseGuards(AiNativeEnabledGuard, AiNativeCapsulesEnabledGuard, AiNativeCapsuleImportEnabledGuard, SessionGuard)
@UseFilters(AiNativeMemoryErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeCapsuleImportsController {
  constructor(
    @Inject(AiNativeCapsulesService) private readonly capsules: AiNativeCapsulesService,
    @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "PORTAL_PUBLIC_ORIGIN">,
  ) {}

  @Post("capsules/imports")
  async create(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Body() body: unknown) {
    assertMemoryMutation(request, this.config);
    const parsed = AiNativeCapsuleImportCreateV1RequestSchema.safeParse(body);
    if (!parsed.success) invalidMemoryRequest();
    const receipt = await this.capsules.importCapsule({ actorUserId: request.portalUser.userId }, request.portalWorkspaceId, parsed.data);
    return reply.code(receipt.replayed ? 200 : 201).header("cache-control", "no-store").send(receipt);
  }

  @Get("capsules/imports/:importId")
  async read(@Req() request: AiNativeMemoryHttpRequest, @Res() reply: FastifyReply, @Param("importId") rawImportId: string, @Query() rawQuery: unknown) {
    if (!AiNativeCapsuleImportIdSchema.safeParse(rawImportId).success) invalidMemoryRequest();
    if (!AiNativeCapsuleImportGetV1RequestSchema.safeParse(rawQuery ?? {}).success) invalidMemoryRequest();
    const { body, etag } = await this.capsules.readImport({ actorUserId: request.portalUser.userId }, request.portalWorkspaceId, rawImportId);
    return sendTagged(reply, request, etag, body);
  }
}
