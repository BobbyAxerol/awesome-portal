/**
 * Feature gate for every AI Native route. With `FEATURE_AI_NATIVE` off the
 * route answers `404 AI_NATIVE_NOT_ENABLED` before the session guard runs, so
 * the surface is indistinguishable from an absent one. It grants nothing when
 * on: the session guard and the services still decide access. S12-P10
 * (DX-344): the runtime off switch gives the same answer without a restart.
 */

import { type CanActivate, Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../config";
import { CONTROL_API_CONFIG } from "../tokens";
import { AiNativeError } from "./ai-native.error";
import { AiNativeRuntimeSwitch } from "./runtime-switch";

@Injectable()
export class AiNativeEnabledGuard implements CanActivate {
  constructor(
    @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE">,
    @Optional() @Inject(AiNativeRuntimeSwitch) private readonly runtime: Pick<AiNativeRuntimeSwitch, "off"> | null = null,
  ) {}

  canActivate(): boolean {
    if (this.config.FEATURE_AI_NATIVE !== "true" || this.runtime?.off()) throw AiNativeError.notFound("AI_NATIVE_NOT_ENABLED");
    return true;
  }
}
