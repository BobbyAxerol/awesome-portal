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
 * S11-K3 (CA-22, C-L7): exit codes `SMOKE_EXIT` — 0 at least one row PASSed
 * and none FAILed; 1 a row FAILed; 2 the runner itself threw; 3 nothing ran
 * (PASS 0 · FAIL 0, e.g. every row NOT_RUN because no bridge module loads),
 * unless `--allow-not-run` is given, which turns that case into 0. A gate
 * that reads the exit code never records green for an empty run. The bridge
 * lane also lists the four live checks (`live-checks.ts`), switched on by
 * `AI_NATIVE_SMOKE_LIVE_CHECKS`; the test adapter lane runs them only when
 * switched on (a self-test of the checks). `loadSmokeBridge` is the one
 * module loader; the benchmark provider lane uses it too.
 *
 * A3-H (A3 §14.3): `--kit` prints the kit as data (`kit.ts`: entry point,
 * contract version, examples, registration hunk, callbacks, switches,
 * commands, exit codes, scenarios) and exits 0 without running anything;
 * `--kit=receipts` also runs the test adapter lane and lists, per scenario,
 * the host checks and the adapter statements.
 *
 * What it never does: open a listener, read a secret itself (the adapter
 * module owns its connection), write a file, or report a real provider PASS
 * for a scripted scenario.
 */

import { isAbsolute, resolve } from "node:path";

import { Logger, type LoggerService } from "@nestjs/common";

import type { AgentBridgePort } from "../../bridge/contract";
import { AI_NATIVE_PROVIDER_ADAPTER } from "../provider.tokens";
import { formatSmokeSummary, runProviderSmoke, type SmokeOptions } from "./scenarios";
// S11-K3 (CA-22, C-L7): live checks, the shared module loader and the exit codes.
import { liveCheckSettingsFromEnv, runLiveChecks, withLiveResults } from "./live-checks";
import { providerKit } from "./kit"; // A3-H (A3 §14.3)

/** S11-K3 (C-L7): the smoke runner's exit codes (documented in the integration kit §7). */
export const SMOKE_EXIT = Object.freeze({ OK: 0, FAILED: 1, RUNNER_ERROR: 2, NOTHING_RAN: 3 } as const);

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

/**
 * S11-K3 (CA-22): load a bridge module the way the smoke runner does (absolute or cwd-relative path; default the
 * registration point). Returns the factory, or null with the line that says why; never guesses.
 */
export async function loadSmokeBridge(modulePath: string | undefined, cwd: string = process.cwd()): Promise<{ make: (() => AgentBridgePort) | null; message: string | null; path: string }> {
  const path = modulePath ? (isAbsolute(modulePath) ? modulePath : resolve(cwd, modulePath)) : DEFAULT_SMOKE_BRIDGE_MODULE;
  let loaded: Record<string, unknown> | null = null;
  try {
    loaded = (await import(path)) as Record<string, unknown>;
  } catch (error) {
    return { make: null, message: `bridge module not loadable (${path}): ${error instanceof Error ? error.message : String(error)}; scenarios NOT_RUN (BR-10)`, path };
  }
  const resolved = bridgeFromModule(loaded);
  return resolved.ok ? { make: resolved.make, message: null, path } : { make: null, message: `bridge module not usable: ${resolved.reason}; scenarios NOT_RUN`, path };
}

/** A3 (closing): Nest log lines go to stderr, so `--json` and `--kit` print only the document on stdout (pipeable as is). */
const STDERR_LOGGER: LoggerService = {
  log: (message: unknown) => { process.stderr.write(`${String(message)}\n`); },
  error: (message: unknown) => { process.stderr.write(`${String(message)}\n`); },
  warn: (message: unknown) => { process.stderr.write(`${String(message)}\n`); },
};

export async function main(argv: readonly string[], env: NodeJS.ProcessEnv): Promise<number> {
  Logger.overrideLogger(STDERR_LOGGER);
  const kit = argv.find((arg) => arg === "--kit" || arg.startsWith("--kit="));
  if (kit) {
    process.stdout.write(`${JSON.stringify(await providerKit({ receipts: kit === "--kit=receipts" }), null, 2)}\n`);
    return SMOKE_EXIT.OK;
  }
  const json = argv.includes("--json");
  const only = argv.find((arg) => arg.startsWith("--only="))?.slice("--only=".length).split(",").filter(Boolean);
  const lane = env.AI_NATIVE_SMOKE_ADAPTER === "bridge" ? "BRIDGE" : "TEST_ADAPTER";
  const options: SmokeOptions = { lane, ...(only && only.length > 0 ? { only } : {}) };
  const notes: string[] = []; // A3 (closing): in --json they are fields of the document, not lines before it
  if (lane === "BRIDGE") {
    // S11-K3 (CA-22): the one loader, shared with the benchmark provider lane.
    const loaded = await loadSmokeBridge(env.AI_NATIVE_SMOKE_BRIDGE_MODULE);
    if (loaded.message && json) notes.push(loaded.message);
    else if (loaded.message) process.stdout.write(`${loaded.message}\n`);
    if (loaded.make) options.bridge = loaded.make;
    options.policy = env.AI_NATIVE_EGRESS_POLICY ?? "";
  }
  const smoke = await runProviderSmoke(options);
  // S11-K3 (CA-22): the live checks (bridge lane: always listed; test adapter lane: only when switched on).
  const settings = liveCheckSettingsFromEnv(env);
  if (settings.unknown.length > 0) {
    const line = `live checks: unknown names ignored: ${settings.unknown.join(", ")}`;
    if (json) notes.push(line);
    else process.stdout.write(`${line}\n`);
  }
  const live = await runLiveChecks({ lane, bridge: options.bridge ?? null, settings, ...(options.only ? { only: options.only } : {}) });
  const summary = withLiveResults(smoke, live);
  process.stdout.write(`${json ? JSON.stringify(notes.length > 0 ? { ...summary, notes } : summary, null, 2) : formatSmokeSummary(summary)}\n`);
  if (summary.totals.FAIL > 0) return SMOKE_EXIT.FAILED;
  // S11-K3 (C-L7): an empty run is never green unless a person says so.
  if (summary.totals.PASS === 0 && !argv.includes("--allow-not-run")) {
    process.stderr.write(`nothing ran (PASS 0 · NOT_RUN ${summary.totals.NOT_RUN}): exit ${SMOKE_EXIT.NOTHING_RAN}; pass --allow-not-run to accept an empty run\n`);
    return SMOKE_EXIT.NOTHING_RAN;
  }
  return SMOKE_EXIT.OK;
}

if (require.main === module) {
  main(process.argv.slice(2), process.env).then((code) => {
    process.exitCode = code;
  }, (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    process.exitCode = 2; // SMOKE_EXIT.RUNNER_ERROR
  });
}
