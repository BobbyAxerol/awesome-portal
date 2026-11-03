/**
 * A3-G (A3 §12.1 B4, finding F57) · `GET /api/v1/quantbt/ai-native/availability`
 * (`aiNativeAvailabilityGetV1`): whether AI Native serves right now, for the
 * shell that draws its sidebar entry, palette row, Journey cards and deep-link
 * refusal from the registry. Portal session (401) only: this one route is not
 * behind `AiNativeEnabledGuard`, because its whole answer is that gate's state
 * — `FEATURE_AI_NATIVE` off (AI_NATIVE_NOT_ENABLED) or the runtime off switch
 * set (AI_NATIVE_RUNTIME_OFF). `private, no-cache`; no ETag, so a switch flip is
 * seen on the next read.
 *
 * What it never does: read the database, name another flag, or grant
 * anything — every other route keeps its own gate and session checks.
 */

import { Controller, Get, Inject, Optional, Query, Req, Res, UseFilters, UseGuards } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";

import type { ControlApiConfig } from "../../config";
import { SessionGuard } from "../../facade/session.guard";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeErrorFilter } from "../ai-native-error.filter";
import { AiNativeError } from "../ai-native.error";
import { AiNativeRuntimeSwitch } from "../runtime-switch";
import { type AiNativeAvailability, AiNativeAvailabilityGetV1RequestSchema } from "../session.contract";

/** The gate's answer as data: the same two checks `AiNativeEnabledGuard` makes, in its order. */
export function aiNativeAvailability(
  config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE">,
  runtime: Pick<AiNativeRuntimeSwitch, "off"> | null,
): AiNativeAvailability {
  const reason = config.FEATURE_AI_NATIVE !== "true" ? "AI_NATIVE_NOT_ENABLED" : runtime?.off() ? "AI_NATIVE_RUNTIME_OFF" : null;
  return { schema_version: "ai_native.availability.v1", feature_id: "AI_NATIVE_LOOP", state: reason === null ? "AVAILABLE" : "UNAVAILABLE", reason_code: reason };
}

@UseGuards(SessionGuard)
@UseFilters(AiNativeErrorFilter)
@Controller("/api/v1/quantbt/ai-native")
export class AiNativeAvailabilityController {
  constructor(
    @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE">,
    @Optional() @Inject(AiNativeRuntimeSwitch) private readonly runtime: Pick<AiNativeRuntimeSwitch, "off"> | null = null,
  ) {}

  @Get("availability")
  read(@Req() _request: FastifyRequest, @Res() reply: FastifyReply, @Query() rawQuery: unknown) {
    if (!AiNativeAvailabilityGetV1RequestSchema.safeParse(rawQuery ?? {}).success) {
      throw new AiNativeError("AI_NATIVE_SESSION_INVALID", "Invalid AI Native request.", 400);
    }
    reply.header("cache-control", "private, no-cache");
    return reply.send(aiNativeAvailability(this.config, this.runtime));
  }
}
