/**
 * S12 P3 · selecting the provider test adapter by configuration (A2 §12.1,
 * §12.5; QE-T076).
 *
 * `AI_NATIVE_PROVIDER_ADAPTER_MODE` picks what fills the provider adapter slot
 * behind the validating boundary while `FEATURE_AI_NATIVE_PROVIDER_ADAPTER` is
 * on:
 *
 * - `NATIVE` (default): whatever a native adapter module registers under
 *   `AI_NATIVE_PROVIDER_ADAPTER` (none today → typed absence
 *   `PROVIDER_ADAPTER_NOT_REGISTERED`, every turn `PROVIDER_UNAVAILABLE`);
 * - `TEST_ADAPTER`: the scripted test adapter of this package, registered
 *   under its own token so a native module can stay registered: switching back
 *   is the one setting, no UI or domain edit (A2 §12.5).
 *
 * The boot refuses TEST_ADAPTER without the adapter flag, in `paper` / `live`
 * deployments, and with any egress policy set (`config.ts`): the test mode
 * never widens the policy and never carries a REAL_PROVIDER rule.
 *
 * What it never does: bind the test adapter while the mode is NATIVE, let the
 * adapter bypass `providerBridge` / `ValidatingBridge`, or hand it a store, a
 * domain service or a network client (it gets the content pull port only,
 * resolved lazily because the materializer itself depends on the bridge).
 */

import type { Provider } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import type { AgentBridgePort, Capabilities } from "../bridge/contract";
import type { AiNativeContentPullPort } from "../provider/content-port";
import { AI_NATIVE_CONTEXT_MATERIALIZER } from "../provider/provider.tokens";
import { ScriptedTestAdapter, type ScenarioSelectionInput } from "./scripted-adapter";
import { TEST_ADAPTER_SCENARIOS } from "./scenarios";
import { withSecondProfile } from "./capabilities";

export { ScriptedTestAdapter, AGENT_ACTION_GROUPS, parseScenarioDirective, pinnedRefsOf, toolResultsOf, DEFAULT_SCENARIO, REVIEW_SCENARIO } from "./scripted-adapter";
export type { AgentActionGroup, ScenarioStepInput, ScriptedTestAdapterOptions, TestAdapterScenario, ScenarioSelection, ScenarioSelectionInput } from "./scripted-adapter";
export { TEST_ADAPTER_SCENARIOS, scenariosByGroup, FORMULA_ANALYSIS_SPEC } from "./scenarios";
export { scriptedAdapterCapabilities, TEST_ADAPTER_PROFILE_REF, TEST_ADAPTER_CONNECTION_REF, TEST_ADAPTER_SECOND_PROFILE_REF, withSecondProfile } from "./capabilities";

/** The test adapter's own slot (never `AI_NATIVE_PROVIDER_ADAPTER`, which stays the native adapter's). */
export const AI_NATIVE_PROVIDER_TEST_ADAPTER = Symbol("AI_NATIVE_PROVIDER_TEST_ADAPTER");

export const AI_NATIVE_PROVIDER_ADAPTER_MODES = ["NATIVE", "TEST_ADAPTER"] as const;
export type AiNativeProviderAdapterMode = (typeof AI_NATIVE_PROVIDER_ADAPTER_MODES)[number];

type ModeConfig = Partial<Pick<ControlApiConfig, "AI_NATIVE_PROVIDER_ADAPTER_MODE">>;

/** Dev-cell hooks of the test adapter (config, TEST_ADAPTER only). */
export interface ScriptedTestAdapterHooks {
  /** The first review of a pinned ALPHA with this id prefix plays review_model_error (S12-P10, DX-340); "" = off. */
  reviewFailFirstAlphaPrefix?: string;
  /** The exchange loop the capability document declares instead of the adapter's own (S12-P23, the kit's O1); "" = off. */
  exchangeLoopMode?: string;
  /** A3-W3B (QF-SH-32): a second scripted TEST_ADAPTER profile the capability document also lists; "" = off. */
  secondProfile?: string;
}

const FIRST_REVIEW = /^Request review(?: · |$)/;

/** The select hook the hooks describe, read from what the adapter pulled (the user text and the pinned refs); null when no hook is set. */
export function hookSelect(hooks: ScriptedTestAdapterHooks): ((input: ScenarioSelectionInput) => string | null) | undefined {
  const prefix = hooks.reviewFailFirstAlphaPrefix ?? "";
  if (prefix === "") return undefined;
  return (input) =>
    FIRST_REVIEW.test(input.userText) && input.pinned.some((ref) => ref.ref_kind === "ALPHA" && ref.ref.startsWith(prefix)) ? "review_model_error" : null;
}

/** The configured mode (absent → NATIVE, the default of every deployment). */
export function providerAdapterMode(config: ModeConfig): AiNativeProviderAdapterMode {
  return config.AI_NATIVE_PROVIDER_ADAPTER_MODE === "TEST_ADAPTER" ? "TEST_ADAPTER" : "NATIVE";
}

/** What fills the adapter slot `providerBridge` wraps: the test adapter in TEST_ADAPTER mode, else the native registration. */
export function providerAdapterFor(config: ModeConfig, native: AgentBridgePort | null, testAdapter: AgentBridgePort | null): AgentBridgePort | null {
  return providerAdapterMode(config) === "TEST_ADAPTER" ? testAdapter : native;
}

/** A test adapter over a pull port getter and the scenario library (the module's factory; tests use it too). */
export function createScriptedTestAdapter(pull: () => AiNativeContentPullPort | null, hooks: ScriptedTestAdapterHooks = {}): ScriptedTestAdapter {
  const loop = hooks.exchangeLoopMode ?? "";
  const second = hooks.secondProfile ?? "";
  const declare = (doc: Capabilities): Capabilities => {
    const looped = loop === "" ? doc : ({ ...doc, contract: { ...doc.contract, exchange_loop_mode: loop } }) as Capabilities;
    return second === "" ? looped : withSecondProfile(looped, second);
  };
  return new ScriptedTestAdapter({
    pull, scenarios: TEST_ADAPTER_SCENARIOS, select: hookSelect(hooks),
    ...(loop === "" && second === "" ? {} : { capabilities: declare }),
  });
}

/** The Nest providers the module spreads: the test adapter in TEST_ADAPTER mode, null otherwise. */
export const AI_NATIVE_PROVIDER_TEST_ADAPTER_PROVIDERS: Provider[] = [
  {
    provide: AI_NATIVE_PROVIDER_TEST_ADAPTER,
    useFactory: (config: ControlApiConfig, moduleRef: ModuleRef): AgentBridgePort | null =>
      providerAdapterMode(config) === "TEST_ADAPTER"
        ? createScriptedTestAdapter(() => moduleRef.get<AiNativeContentPullPort>(AI_NATIVE_CONTEXT_MATERIALIZER, { strict: false }),
          { reviewFailFirstAlphaPrefix: config.AI_NATIVE_TEST_ADAPTER_REVIEW_FAIL_FIRST_ALPHA_PREFIX, exchangeLoopMode: config.AI_NATIVE_TEST_ADAPTER_EXCHANGE_LOOP_MODE,
            secondProfile: config.AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE })
        : null,
    inject: [CONTROL_API_CONFIG, ModuleRef],
  },
];
