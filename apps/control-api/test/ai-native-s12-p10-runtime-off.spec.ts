/**
 * S12-P10 (finding F12, DX-344) · the no-restart off switch of AI Native.
 *
 * `AI_NATIVE_RUNTIME_OFF_FILE` names a file; while it exists every AI Native
 * route answers 404 AI_NATIVE_NOT_ENABLED (the flag-off answer), and the turn
 * worker, the analysis outbox and the batch runner do not pass. Nothing is
 * restarted, so a QuantBT run in flight keeps posting to control-api.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { AiNativeEnabledGuard } from "../src/ai-native/ai-native-enabled.guard";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeAnalysisOutboxService } from "../src/ai-native/analysis/outbox.service";
import { AiNativeBatchRunnerService } from "../src/ai-native/experiments/dispatch/batch-runner.service";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeRuntimeSwitch } from "../src/ai-native/runtime-switch";
import { testConfig } from "./harness";

const dirs: string[] = [];
function offFile(): { path: string; on: () => void; off: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "an-runtime-"));
  dirs.push(dir);
  const path = join(dir, "runtime-off");
  return { path, on: () => writeFileSync(path, ""), off: () => rmSync(path, { force: true }) };
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A dependency the off path must never touch. */
const untouchable = new Proxy({}, { get: (_target, name) => (name === "then" ? undefined : () => { throw new Error(`touched ${String(name)}`); }) });
const clock = { now: () => 1_000 } as never;

describe("S12-P10 · AI_NATIVE_RUNTIME_OFF_FILE", () => {
  it("config: empty by default; an absolute path is accepted; anything else is refused", () => {
    expect(testConfig().AI_NATIVE_RUNTIME_OFF_FILE).toBe("");
    expect(testConfig({ AI_NATIVE_RUNTIME_OFF_FILE: "/var/lib/ai-native/runtime-off" }).AI_NATIVE_RUNTIME_OFF_FILE).toBe("/var/lib/ai-native/runtime-off");
    expect(() => testConfig({ AI_NATIVE_RUNTIME_OFF_FILE: "relative/off" })).toThrow();
  });

  it("the switch is off only while the file exists (re-read after the recheck window); no path = never off", () => {
    const file = offFile();
    const sw = new AiNativeRuntimeSwitch({ AI_NATIVE_RUNTIME_OFF_FILE: file.path }, 0);
    expect(sw.off()).toBe(false);
    file.on();
    expect(sw.off()).toBe(true);
    file.off();
    expect(sw.off()).toBe(false);
    expect(new AiNativeRuntimeSwitch({ AI_NATIVE_RUNTIME_OFF_FILE: "" }, 0).off()).toBe(false);
  });

  it("the route gate answers the flag-off 404 while the switch is off, and passes again once it is removed", () => {
    const file = offFile();
    const guard = new AiNativeEnabledGuard({ FEATURE_AI_NATIVE: "true" }, new AiNativeRuntimeSwitch({ AI_NATIVE_RUNTIME_OFF_FILE: file.path }, 0));
    expect(guard.canActivate()).toBe(true);
    file.on();
    let refused: unknown = null;
    try {
      guard.canActivate();
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(AiNativeError);
    expect(refused).toMatchObject({ code: "AI_NATIVE_NOT_ENABLED", status: 404 });
    file.off();
    expect(guard.canActivate()).toBe(true);
    // An older wiring without the switch keeps the flag-only gate.
    expect(new AiNativeEnabledGuard({ FEATURE_AI_NATIVE: "true" }).canActivate()).toBe(true);
  });

  it("the turn worker, the analysis outbox and the batch runner do not pass while it is off (nothing read, nothing written)", async () => {
    const file = offFile();
    file.on();
    const sw = new AiNativeRuntimeSwitch({ AI_NATIVE_RUNTIME_OFF_FILE: file.path }, 0);
    const worker = new AiNativeTurnWorker(untouchable as never, untouchable as never, clock, { FEATURE_AI_NATIVE: "true" }, null, sw);
    expect(await worker.drain()).toBe(0);
    const wakeup = { on: () => undefined };
    const outbox = new AiNativeAnalysisOutboxService(untouchable as never, untouchable as never, untouchable as never, untouchable as never, untouchable as never, clock,
      { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true" }, wakeup as never, null, sw);
    expect(await outbox.flush()).toBe(0);
    const runner = new AiNativeBatchRunnerService(untouchable as never, untouchable as never, clock,
      { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_BATCH: "true" } as never,
      untouchable as never, { missingDependencyFlags: () => [], admission: { canCreate: true } } as never, { resolve: async () => null }, sw);
    expect(await runner.pass()).toBe(0);
  });
});
