/**
 * S12-P10 (finding F12, DX-344) · the no-restart off switch of AI Native.
 *
 * `AI_NATIVE_RUNTIME_OFF_FILE` names a file. While it exists, every AI Native
 * route answers `404 AI_NATIVE_NOT_ENABLED` (the flag-off answer, through
 * `AiNativeEnabledGuard`), the turn worker, the analysis outbox and the batch
 * runner do not pass, and open event streams end. Creating or removing the
 * file restarts nothing, so a QuantBT run in flight keeps posting progress to
 * control-api; `FEATURE_AI_NATIVE` is read at boot and needs a restart, which
 * aborts such a run (F12). Empty (default) = no switch.
 *
 * What it never does: delete or change a row, a run or an approval, cancel a
 * run, or turn AI Native on when `FEATURE_AI_NATIVE` is off.
 */

import { existsSync } from "node:fs";

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../config";
import { CONTROL_API_CONFIG } from "../tokens";

/** How long one existence check is reused (a stat per request would be cheap, this bounds it under load). */
export const AI_NATIVE_RUNTIME_SWITCH_RECHECK_MS = 1_000;

@Injectable()
export class AiNativeRuntimeSwitch {
  private checkedAt = Number.NEGATIVE_INFINITY;
  private offNow = false;

  constructor(
    @Inject(CONTROL_API_CONFIG) private readonly config: Partial<Pick<ControlApiConfig, "AI_NATIVE_RUNTIME_OFF_FILE">>,
    @Optional() private readonly recheckMs: number = AI_NATIVE_RUNTIME_SWITCH_RECHECK_MS,
  ) {}

  /** True while the configured file exists. */
  off(): boolean {
    const path = this.config.AI_NATIVE_RUNTIME_OFF_FILE ?? "";
    if (path === "") return false;
    const now = Date.now();
    if (now - this.checkedAt >= this.recheckMs) {
      this.offNow = existsSync(path);
      this.checkedAt = now;
    }
    return this.offNow;
  }
}
