/**
 * S11-C2 · provider smoke runner (addendum A: §5.5, CA-22): runs the
 * conformance scenarios against whichever adapter the configuration selects,
 * without any change to the workflow of screens 00–06.
 *
 *   npm run build
 *   node dist/ai-native/provider/conformance/smoke.cli.js            # test adapter (default)
 *   AI_NATIVE_SMOKE_ADAPTER=bridge \
 *   AI_NATIVE_SMOKE_BRIDGE_MODULE=dist/ai-native/bridge/provider/adapter.module.js \
 *   AI_NATIVE_EGRESS_POLICY='{"schema_version":"ai_native.egress_policy.v1","rules":[…]}' \
 *   node dist/ai-native/provider/conformance/smoke.cli.js --json
 *
 * Bridge lane: the module must export either `createSmokeBridge()` returning
 * an `AgentBridgePort`, or `AI_NATIVE_PROVIDER_ADAPTERS` (the Nest providers
 * Bobby's PR registers) with a `useValue`, a `useClass` without constructor
 * arguments or a `useFactory` without `inject` for `AI_NATIVE_PROVIDER_ADAPTER`.
 * Anything else is reported, never guessed. Scripted scenarios are NOT_RUN in
 * the bridge lane (they need scripted model events); the live-capable ones run
 * with unscripted checks only. Exit code 0 when no scenario FAILed.
 *
 * What it never does: open a listener, read a secret itself (the adapter
 * module owns its connection), write a file, or report a real provider PASS
 * for a scripted scenario.
 */

import { isAbsolute, resolve } from "node:path";

import type { AgentBridgePort } from "../../bridge/contract";
import { AI_NATIVE_PROVIDER_ADAPTER } from "../provider.tokens";
import { formatSmokeSummary, runProviderSmoke, type SmokeOptions } from "./scenarios";

export const DEFAULT_SMOKE_BRIDGE_MODULE = resolve(__dirname, "../../bridge/provider/adapter.module.js");

interface ProviderLike {
  provide?: unknown;
  useValue?: unknown;
  useClass?: new () => unknown;
  useFactory?: () => unknown;
  inject?: unknown[];
}

/** The bridge a module offers for the smoke lane, or a reason it cannot be used. */
export function bridgeFromModule(module: Record<string, unknown>): { ok: true; make: () => AgentBridgePort } | { ok: false; reason: string } {
  if (typeof module.createSmokeBridge === "function") return { ok: true, make: () => (module.createSmokeBridge as () => AgentBridgePort)() };
  const providers = module.AI_NATIVE_PROVIDER_ADAPTERS;
  if (!Array.isArray(providers)) return { ok: false, reason: "the module exports neither createSmokeBridge nor AI_NATIVE_PROVIDER_ADAPTERS" };
  const entry = (providers as ProviderLike[]).find((item) => item && typeof item === "object" && item.provide === AI_NATIVE_PROVIDER_ADAPTER);
  if (!entry) return { ok: false, reason: "AI_NATIVE_PROVIDER_ADAPTERS binds no AI_NATIVE_PROVIDER_ADAPTER" };
  if (entry.useValue !== undefined) return { ok: true, make: () => entry.useValue as AgentBridgePort };
  if (entry.useFactory && (!entry.inject || entry.inject.length === 0)) return { ok: true, make: () => (entry.useFactory as () => AgentBridgePort)() };
  if (entry.useClass && entry.useClass.length === 0) return { ok: true, make: () => new (entry.useClass as new () => AgentBridgePort)() };
  return { ok: false, reason: "the adapter provider needs injected dependencies; export createSmokeBridge() for the smoke lane" };
}

export async function main(argv: readonly string[], env: NodeJS.ProcessEnv): Promise<number> {
  const json = argv.includes("--json");
  const only = argv.find((arg) => arg.startsWith("--only="))?.slice("--only=".length).split(",").filter(Boolean);
  const lane = env.AI_NATIVE_SMOKE_ADAPTER === "bridge" ? "BRIDGE" : "TEST_ADAPTER";
  const options: SmokeOptions = { lane, ...(only && only.length > 0 ? { only } : {}) };
  if (lane === "BRIDGE") {
    const path = env.AI_NATIVE_SMOKE_BRIDGE_MODULE ? (isAbsolute(env.AI_NATIVE_SMOKE_BRIDGE_MODULE) ? env.AI_NATIVE_SMOKE_BRIDGE_MODULE : resolve(process.cwd(), env.AI_NATIVE_SMOKE_BRIDGE_MODULE))
      : DEFAULT_SMOKE_BRIDGE_MODULE;
    let loaded: Record<string, unknown> | null = null;
    try {
      loaded = (await import(path)) as Record<string, unknown>;
    } catch (error) {
      process.stdout.write(`bridge module not loadable (${path}): ${error instanceof Error ? error.message : String(error)}; scenarios NOT_RUN (BR-10)\n`);
    }
    const resolved = loaded ? bridgeFromModule(loaded) : null;
    if (resolved && !resolved.ok) process.stdout.write(`bridge module not usable: ${resolved.reason}; scenarios NOT_RUN\n`);
    if (resolved?.ok) options.bridge = resolved.make;
    options.policy = env.AI_NATIVE_EGRESS_POLICY ?? "";
  }
  const summary = await runProviderSmoke(options);
  process.stdout.write(`${json ? JSON.stringify(summary, null, 2) : formatSmokeSummary(summary)}\n`);
  return summary.totals.FAIL === 0 ? 0 : 1;
}

if (require.main === module) {
  main(process.argv.slice(2), process.env).then((code) => {
    process.exitCode = code;
  }, (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    process.exitCode = 2;
  });
}
