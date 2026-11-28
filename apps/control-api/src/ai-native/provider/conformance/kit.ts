/**
 * A3-H (A3 §14.3) · the provider smoke kit as data, built from the code it describes so it cannot drift from it:
 * `node dist/ai-native/provider/conformance/smoke.cli.js --kit` prints it (no scenario runs unless `--kit=receipts`).
 *
 * It names the one integration entry point (the bridge module path and the exports the loader accepts), the contract
 * and schema versions, the canonical request / event / error fixtures, the two-line registration hunk, the capability
 * document, the callbacks the adapter calls (content pull, actor context), the configuration switches of the three modes,
 * the smoke commands with their exit codes, and, per scenario id, the receipts the host stores and checks (HOST) beside
 * the adapter's own statements (ADAPTER_STATEMENT, debugging only). The prose companion is
 * `upgrade/ai_native_loop/implementation/PROVIDER_INTEGRATION_KIT.md`.
 *
 * What it never does: load a bridge module, read a secret or an env value, open a listener, or call a provider.
 */

import { readdirSync } from "node:fs";

import { BRIDGE_CONTRACT_VERSION, BRIDGE_SCHEMA_VERSIONS } from "../../bridge/contract";
import { DEFAULT_FIXTURE_DIR } from "../../bridge/fixture-bridge";
import { AI_NATIVE_ORCHESTRATION } from "../orchestration";
import { CONFORMANCE_SCENARIOS, runProviderSmoke } from "./scenarios";

export const PROVIDER_KIT_SCHEMA_VERSION = "ai_native.provider_kit.v1";

/** The two additive lines of the registration point (provider.tokens.ts, Q-20 / CI-09). */
export const PROVIDER_KIT_REGISTRATION = Object.freeze([
  'import { AI_NATIVE_PROVIDER_ADAPTERS } from "./bridge/provider/adapter.module";',
  "...AI_NATIVE_PROVIDER_ADAPTERS,            // inside AI_NATIVE_PROVIDERS (ai-native.module.ts)",
]);

/** The smoke runner's exit codes (mirrors `SMOKE_EXIT` in smoke.cli.ts; the kit spec checks they agree). */
export const PROVIDER_KIT_EXIT_CODES = Object.freeze({ 0: "at least one row PASSed and none FAILed", 1: "a row FAILed", 2: "the runner itself threw",
  3: "nothing ran (PASS 0 · FAIL 0); --allow-not-run turns it into 0" });

export interface ProviderKitScenario {
  id: string;
  lane: "SCRIPTED" | "LIVE_CAPABLE";
  /** The stored facts the host checks (test adapter lane), by check name; filled by `providerKit({ receipts: true })`. */
  host_checks?: string[];
  adapter_statements?: string[];
  /** What a native provider gets in the bridge lane. */
  bridge_lane: "RUNS_UNSCRIPTED_CHECKS" | "NOT_RUN_SCRIPTED";
}

export async function providerKit(options: { receipts?: boolean } = {}) {
  let receipts: Map<string, { host: string[]; said: string[] }> | null = null;
  if (options.receipts) {
    const summary = await runProviderSmoke();
    receipts = new Map(summary.results.map((row) => [row.id, {
      host: row.checks.filter((check) => check.basis === "HOST").map((check) => check.name),
      said: row.checks.filter((check) => check.basis === "ADAPTER_STATEMENT").map((check) => check.name),
    }]));
  }
  const fixtures = readdirSync(DEFAULT_FIXTURE_DIR).filter((file) => file.endsWith(".json")).sort();
  return {
    schema_version: PROVIDER_KIT_SCHEMA_VERSION,
    entry_point: {
      module: "dist/ai-native/bridge/provider/adapter.module.js (AI_NATIVE_SMOKE_BRIDGE_MODULE overrides)",
      exports: ["createSmokeBridge(): AgentBridgePort", "AI_NATIVE_PROVIDER_ADAPTERS binding AI_NATIVE_PROVIDER_ADAPTER (useValue, useFactory without inject, or a zero-argument useClass)"],
      port: "AgentBridgePort: getCapabilities, startTurn, streamTurn, submitToolResults, submitInteractionResult, cancelModelTurn, getTurnStatus, resumeTurn",
    },
    contract: { version: BRIDGE_CONTRACT_VERSION, schemas: { ...BRIDGE_SCHEMA_VERSIONS }, orchestration: AI_NATIVE_ORCHESTRATION },
    examples: { directory: "packages/contracts/ai-native/bridge/fixtures", request_and_events: "transcript_read_tool.json", capabilities: "capabilities.json", files: fixtures },
    registration: [...PROVIDER_KIT_REGISTRATION],
    callbacks: ["materialize({ actor_context_ref, turn_id, attempt_id, request_key }) on AI_NATIVE_CONTEXT_MATERIALIZER (content pull; a refusal maps through materializeRefusalToBridgeError)",
      "resolve(actor_context_ref) on AI_NATIVE_ACTOR_CONTEXT (scope only, never a credential)"],
    switches: {
      off: { FEATURE_AI_NATIVE_PROVIDER: "false" },
      test: { FEATURE_AI_NATIVE_PROVIDER: "true", FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" },
      live: { FEATURE_AI_NATIVE_PROVIDER: "true", FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "true", FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "false",
        AI_NATIVE_EGRESS_POLICY: "<policy JSON, ai_native.egress_policy.v1>", AI_NATIVE_CAPABILITY_TTL_MS: "1000–3600000 (default 60000)", AI_NATIVE_BRIDGE_CALL_TIMEOUT_MS: "default 15000" },
      smoke: { AI_NATIVE_SMOKE_ADAPTER: "bridge", AI_NATIVE_SMOKE_BRIDGE_MODULE: "<module path>", AI_NATIVE_SMOKE_LIVE_CHECKS: "all | capability,usage,cache,auth",
        AI_NATIVE_SMOKE_REVOKED_CONNECTION_REF: "<a revoked handle, L4 only>" },
    },
    commands: [
      { run: "node dist/ai-native/provider/conformance/smoke.cli.js", expect: "test adapter lane: PASS 18 · FAIL 0 · NOT_RUN 0, exit 0" },
      { run: "AI_NATIVE_SMOKE_ADAPTER=bridge node dist/ai-native/provider/conformance/smoke.cli.js", expect: "no module: PASS 0 · FAIL 0 · NOT_RUN 22, exit 3 (0 with --allow-not-run)" },
      { run: "AI_NATIVE_SMOKE_ADAPTER=bridge AI_NATIVE_SMOKE_BRIDGE_MODULE=<module> AI_NATIVE_SMOKE_LIVE_CHECKS=all node dist/ai-native/provider/conformance/smoke.cli.js --json",
        expect: "S01 and S10 run with unscripted checks, L1–L4 run; the other 16 scenarios NOT_RUN (scripted)" },
    ],
    exit_codes: { ...PROVIDER_KIT_EXIT_CODES },
    scenarios: CONFORMANCE_SCENARIOS.map((scenario): ProviderKitScenario => ({
      id: scenario.id,
      lane: scenario.lane,
      ...(receipts ? { host_checks: receipts.get(scenario.id)?.host ?? [], adapter_statements: receipts.get(scenario.id)?.said ?? [] } : {}),
      bridge_lane: scenario.lane === "LIVE_CAPABLE" ? "RUNS_UNSCRIPTED_CHECKS" : "NOT_RUN_SCRIPTED",
    })),
  };
}
