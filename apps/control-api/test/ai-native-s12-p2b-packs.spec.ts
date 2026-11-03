/**
 * S12-P2B · A2 §13.3 runtime-specific instruction packs (QE-T065, QE-T066)
 * and the research.diagnose guidance (QE-T052), without a database.
 *
 * Proves: the imported signal-notional route has its own pack rebuilt from the
 * real p17 contract (adapter binding, execution profile and recipe budgets),
 * with version, digest and resolution by ref + digest; the retired 1.0.0 still
 * resolves by its published digest and is never selected; a runtime pack is
 * resolved by an execution profile through the recipe table (every p17 profile
 * → the imported pack, every P04 Delta profile → the built-in pack, the
 * FULL-03 Delta adapter → no pack, never a borrowed one); across every task
 * kind, route, scope and recovery flag an imported task never gets the
 * built-in pack and a built-in task never gets the imported pack; no runtime
 * pack names a tool outside its task subset or a write beyond a proposal or
 * preview, states the restricted policy for the engine, or lets the
 * entrypoint read a later bar. research.diagnose: every task kind the gateway
 * offers it to selects a skill that names it, and that guidance names exactly
 * the published argument fields and intents.
 */

import { describe, expect, it } from "vitest";

import { DIAGNOSTIC_INTENTS } from "../src/ai-native/context/reasoning";
import { resolvePack } from "../src/ai-native/context/packs/loader";
import { PACK_REGISTRY, packByRef, RUNTIME_PACKS } from "../src/ai-native/context/packs/registry";
import { runtimeRouteOf, selectPacks } from "../src/ai-native/context/packs/select";
import { sha256Digest } from "../src/ai-native/context/canonical";
import { RESEARCH_DIAGNOSE_MAX_RUNS, ResearchDiagnoseArgumentsSchema } from "../src/ai-native/gateway/diagnose.args";
import { AI_NATIVE_TOOL_CATALOG, checkToolCall, toolsForTask } from "../src/ai-native/gateway/policy";
import type { TaskKind } from "../src/ai-native/session.store";
import { executionRecipes } from "../src/research/execution-recipes";
import { IMPORTED_ALPHA_ADAPTER_CONTRACT, IMPORTED_ALPHA_ADAPTER_ID, IMPORTED_ALPHA_PROFILE_ID } from "../src/research/imported-alpha.profile";
import { P04_DELTA_ADAPTER_ID, P04_DELTA_ALPHA_ID, P04_DELTA_ALPHA_VERSION_ID } from "../src/research/p04-delta.binding";

const selectModule = () => import("../src/ai-native/context/packs/select");

const ALL_FLAGS = {
  FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_DRAFTS: "true", FEATURE_AI_NATIVE_PREVIEW: "true", FEATURE_AI_NATIVE_AUTHORING: "true",
  FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_REVIEWS: "true",
  FEATURE_AI_NATIVE_CONTEXT_V1: "true",
} as const;
const KINDS: readonly TaskKind[] = ["CHAT", "ANALYSIS", "AUTHORING", "EXPERIMENT", "REVIEW"];
const ROUTES = ["IMPORTED_SIGNAL_NOTIONAL_V1", "BUILTIN_DELTA_RSI_V1", null] as const;
const IMPORTED_V110 = "runtime:imported_signal_notional_v1:1.1.0";
const IMPORTED_CURRENT = "runtime:imported_signal_notional_v1:1.2.0"; // A3-C (F10): 1.1.0 retired, still resolvable
const IMPORTED_V100 = "runtime:imported_signal_notional_v1:1.0.0";
const BUILTIN_V100 = "runtime:builtin_delta_rsi_v1:1.0.0";
/** Digests as published before S12 (packages/contracts/ai-native/evals/packs-manifest.v1.json at b9e6b650). */
const PUBLISHED = {
  [IMPORTED_V100]: "sha256:3696f4e9f06d1e55b0cc9793bdc14dea692a4921939711eed8f17987ca21261b",
  "skill:readout_reviewer:1.0.0": "sha256:a8ddd73ca36cb59e22c1c91206f7c58e47ea4db1e3b296b52601d45a073750a6",
  /* A3-H: published at 9d618e51 (five intents), retired when PRIOR_ATTEMPTS joined the intents. */
  "skill:readout_reviewer:1.1.0": "sha256:62f8447855e30b1f4dd92fa7b3c2cd9413d5dffe8b8fbdf6288bbdf5a450bb5b",
  [BUILTIN_V100]: "sha256:f4c8ba1cb873e93a74d69b1e54e63d99d76858195b63307b791f933e49adbda5",
} as const;
const toolsOfTask = (kind: TaskKind) => toolsForTask(kind, "BUILD", ALL_FLAGS).map((tool) => tool.name);
const effectOf = (name: string) => AI_NATIVE_TOOL_CATALOG.find((tool) => tool.name === name)?.effect_class;

describe("S12-P2B · A2 §13.3 runtime packs per profile (QE-T065)", () => {
  it("QE-T065 runtime pack per profile: the imported pack states the p17 contract, carries version + digest, and resolves only by its digest", () => {
    const pack = packByRef(IMPORTED_CURRENT)!;
    expect(pack).toMatchObject({ kind: "RUNTIME", version: "1.2.0", owner: "T", applies_to: { task_kinds: ["AUTHORING"], route: "IMPORTED_SIGNAL_NOTIONAL_V1", condition: "ALWAYS" } });
    expect(pack.digest).toBe(sha256Digest(pack.content));
    expect(resolvePack(IMPORTED_CURRENT, pack.digest)).toMatchObject({ state: "RESOLVED" });
    expect(resolvePack(IMPORTED_CURRENT, PUBLISHED[IMPORTED_V100])).toEqual({ state: "REFUSED", reason: "PACK_DIGEST_MISMATCH" });
    const recipe = executionRecipes.find((row) => row.profile_id === IMPORTED_ALPHA_PROFILE_ID)!;
    const descriptor = recipe.descriptor as unknown as Record<string, unknown> & { child_limits: { max_source_bytes: number; max_signal_points: number } };
    for (const fact of [IMPORTED_ALPHA_PROFILE_ID, IMPORTED_ALPHA_ADAPTER_CONTRACT.adapter_id, IMPORTED_ALPHA_ADAPTER_CONTRACT.source_contract,
      IMPORTED_ALPHA_ADAPTER_CONTRACT.context_contract, IMPORTED_ALPHA_ADAPTER_CONTRACT.output_contract, IMPORTED_ALPHA_ADAPTER_CONTRACT.execution_route,
      IMPORTED_ALPHA_ADAPTER_CONTRACT.engine_release_id, IMPORTED_ALPHA_ADAPTER_CONTRACT.security_policy, String(descriptor.protocol), String(descriptor.parameter_mode),
      String(descriptor.child_limits.max_source_bytes), String(descriptor.child_limits.max_signal_points), String((recipe.budgets as { max_warmup_bars: number }).max_warmup_bars),
      "ALPHA_CONTRACT", "warmup_bars", "required_columns", "timestamp_utc_ms", "bar_index", "signal_notional", "random_seed"]) {
      expect(pack.content, fact).toContain(fact);
    }
    // Timing and causality: the history ends at the current bar and is called after the bar closed (never a later bar).
    expect(pack.content).toContain("up to and including the current bar");
    expect(pack.content).toContain("History never holds a later bar.");
    expect(pack.content).toContain("called once per bar after that bar closed");
  });

  it("retired imported 1.0.0 resolves: same digest as published, never selected", () => {
    const retired = packByRef(IMPORTED_V100)!;
    expect(retired.digest).toBe(PUBLISHED[IMPORTED_V100]);
    expect(resolvePack(IMPORTED_V100, PUBLISHED[IMPORTED_V100])).toMatchObject({ state: "RESOLVED" });
    // A3-C (F10): 1.1.0 is retired the same way: never selected, still resolvable by its unchanged digest.
    expect(packByRef(IMPORTED_V110)).toMatchObject({ applies_to: { task_kinds: [], condition: "NOT_AUTO_SELECTED" } });
    expect(resolvePack(IMPORTED_V110, packByRef(IMPORTED_V110)!.digest)).toMatchObject({ state: "RESOLVED" });
    expect(retired.applies_to).toEqual({ task_kinds: [], route: "IMPORTED_SIGNAL_NOTIONAL_V1", condition: "NOT_AUTO_SELECTED" });
    expect(packByRef(BUILTIN_V100)!.digest).toBe(PUBLISHED[BUILTIN_V100]); // the built-in pack is unchanged
    for (const kind of KINDS) for (const route of ROUTES) {
      expect(selectPacks({ contextV1: true, taskKind: kind, route, hasOutcomeUnknownCommand: true, evaluationScope: "CAUSAL" }).runtime?.ref).not.toBe(IMPORTED_V100);
    }
  });

  it("resolves the runtime pack by execution profile through the recipe table: p17 → imported, P04 → built-in, FULL-03 → none, unknown → refused", async () => {
    const { runtimeRouteOfProfile, runtimePackForProfile } = await selectModule();
    let imported = 0;
    let builtin = 0;
    let none = 0;
    for (const recipe of executionRecipes) {
      const adapter = (recipe.descriptor as { adapter_id?: string }).adapter_id;
      const resolution = runtimeRouteOfProfile(recipe.profile_id);
      expect(resolution.adapter_id, recipe.profile_id).toBe(adapter ?? null);
      const pack = runtimePackForProfile("AUTHORING", recipe.profile_id);
      if (adapter === IMPORTED_ALPHA_ADAPTER_ID) {
        imported += 1;
        expect(resolution, recipe.profile_id).toMatchObject({ route: "IMPORTED_SIGNAL_NOTIONAL_V1", reason: "RESOLVED" });
        expect(pack?.ref, recipe.profile_id).toBe(IMPORTED_CURRENT);
      } else if (adapter === P04_DELTA_ADAPTER_ID) {
        builtin += 1;
        expect(resolution, recipe.profile_id).toMatchObject({ route: "BUILTIN_DELTA_RSI_V1", reason: "RESOLVED" });
        expect(pack?.ref, recipe.profile_id).toBe(BUILTIN_V100);
      } else {
        none += 1;
        expect(resolution, recipe.profile_id).toMatchObject({ route: null, reason: "NO_RUNTIME_PACK_FOR_ADAPTER" });
        expect(pack, recipe.profile_id).toBeNull();
      }
      for (const kind of KINDS.filter((item) => item !== "AUTHORING")) expect(runtimePackForProfile(kind, recipe.profile_id), `${kind} ${recipe.profile_id}`).toBeNull();
    }
    expect(imported).toBeGreaterThan(1); // fixed and search p17 profiles
    expect(builtin).toBeGreaterThan(0);
    expect(none).toBeGreaterThan(0); // FULL-03 Delta: its declared contract differs from P04's; no pack is borrowed
    expect(runtimeRouteOfProfile("p99.not-a-profile.v1")).toEqual({ profile_id: "p99.not-a-profile.v1", adapter_id: null, route: null, reason: "PROFILE_NOT_REGISTERED" });
  });
});

describe("S12-P2B · imported vs built-in never share a runtime pack (QE-T066)", () => {
  it("QE-T066 route isolation: across every kind, route, scope and recovery flag, a route only ever selects its own pack, and only for AUTHORING", () => {
    for (const kind of KINDS) for (const route of ROUTES) for (const scope of ["CAUSAL", "RETROSPECTIVE", null] as const) for (const unknown of [false, true]) {
      const runtime = selectPacks({ contextV1: true, taskKind: kind, route, hasOutcomeUnknownCommand: unknown, evaluationScope: scope }).runtime;
      const label = `${kind} ${route} ${scope} ${unknown}`;
      if (kind !== "AUTHORING" || route === null) expect(runtime, label).toBeNull();
      else if (route === "IMPORTED_SIGNAL_NOTIONAL_V1") expect(runtime?.ref, label).toBe(IMPORTED_CURRENT);
      else expect(runtime?.ref, label).toBe(BUILTIN_V100);
      // Flag off: never a runtime pack.
      expect(selectPacks({ contextV1: false, taskKind: kind, route, hasOutcomeUnknownCommand: unknown, evaluationScope: scope }).runtime, label).toBeNull();
    }
    // Pins: a draft is the imported route, the built-in alpha / version the built-in route, an imported alpha id names no route (no guessed pack).
    expect(runtimeRouteOf([{ ref_kind: "DRAFT", ref: "dft_abcdefghijklmnopqrst" }])).toBe("IMPORTED_SIGNAL_NOTIONAL_V1");
    expect(runtimeRouteOf([{ ref_kind: "ALPHA", ref: P04_DELTA_ALPHA_ID }])).toBe("BUILTIN_DELTA_RSI_V1");
    expect(runtimeRouteOf([{ ref_kind: "ALPHA_VERSION", ref: P04_DELTA_ALPHA_VERSION_ID }])).toBe("BUILTIN_DELTA_RSI_V1");
    expect(runtimeRouteOf([{ ref_kind: "ALPHA", ref: "some-imported-alpha" }])).toBeNull();
    // Text: each route's pack names only its own ids; the built-in pack names no imported contract and vice versa.
    const imported = packByRef(IMPORTED_CURRENT)!;
    const builtin = packByRef(BUILTIN_V100)!;
    for (const id of [P04_DELTA_ADAPTER_ID, P04_DELTA_ALPHA_VERSION_ID, P04_DELTA_ALPHA_ID]) expect(imported.content, id).not.toContain(id);
    for (const id of [IMPORTED_ALPHA_ADAPTER_ID, IMPORTED_ALPHA_ADAPTER_CONTRACT.output_contract, IMPORTED_ALPHA_ADAPTER_CONTRACT.context_contract,
      IMPORTED_ALPHA_ADAPTER_CONTRACT.security_policy]) expect(builtin.content, id).not.toContain(id);
  });

  it("no runtime pack contradicts the tool rules or the causal cutoff", () => {
    for (const pack of RUNTIME_PACKS) {
      for (const kind of pack.applies_to.task_kinds) for (const tool of pack.required_tools) expect(toolsOfTask(kind), `${pack.ref} ${tool}`).toContain(tool);
      // A runtime pack expects reads, a proposal and a preview at most: never a registration, a dispatch, a decision or an export.
      for (const tool of pack.required_tools) expect(["READ_AUTHORIZED", "CONTEXT_ONLY", "PROPOSE_CHANGE", "PREVIEW_CANDIDATE"], `${pack.ref} ${tool}`).toContain(effectOf(tool));
      expect(pack.content).not.toMatch(/\b(materiali[sz]e|approve|dispatch|register the|publish)\b/i);
    }
    const imported = packByRef(IMPORTED_CURRENT)!;
    // The restricted policy is the source's, never the engine's (A2 §13.3 "restricted Python on the whole engine" is forbidden).
    expect(imported.content).toContain("applies to this source only");
    expect(imported.content).toContain("it does not describe the engine");
    expect(imported.forbidden_claims).toEqual(expect.arrayContaining(["the restricted-source policy applies to the engine", "the entrypoint can read a bar after the current one"]));
  });
});

describe("S12-P2B · research.diagnose reachable with matching guidance (QE-T052)", () => {
  it("QE-T052 diagnose guidance matches the schema: every kind offered the tool selects a skill naming it; REVIEW's guidance names exactly the published fields and intents", () => {
    for (const kind of KINDS) {
      const offered = toolsOfTask(kind).includes("research.diagnose");
      const skills = selectPacks({ contextV1: true, taskKind: kind, route: null, hasOutcomeUnknownCommand: false, evaluationScope: "CAUSAL" }).skills;
      const naming = skills.filter((skill) => skill.required_tools.includes("research.diagnose"));
      expect(naming.length > 0, kind).toBe(offered);
    }
    expect(toolsOfTask("REVIEW")).toContain("research.diagnose");
    const reviewer = packByRef("skill:readout_reviewer:1.2.0")!; // A3-H: 1.1.0 → 1.2.0
    expect(selectPacks({ contextV1: true, taskKind: "REVIEW", route: null, hasOutcomeUnknownCommand: false }).skills.map((skill) => skill.ref)).toContain(reviewer.ref);
    for (const field of Object.keys(ResearchDiagnoseArgumentsSchema.shape)) expect(reviewer.content, field).toContain(field);
    for (const intent of DIAGNOSTIC_INTENTS) expect(reviewer.content, intent).toContain(intent);
    expect(reviewer.content).toContain(`at most ${RESEARCH_DIAGNOSE_MAX_RUNS}`);
    expect(reviewer.content).toContain("It records nothing and runs nothing");
    // The gateway admits the call the guidance describes in REVIEW, and refuses a field the guidance never names.
    const call = { name: "research.diagnose", arguments: { alpha_id: "alpha-p2b", intent: DIAGNOSTIC_INTENTS[0], run_ids: [`rrun_${"c".repeat(32)}`] }, arguments_complete: true };
    expect(checkToolCall(call, "ASK", "REVIEW")).toMatchObject({ ok: true });
    expect(checkToolCall({ ...call, arguments: { ...call.arguments, workspace_id: "ws_x" } }, "ASK", "REVIEW")).toMatchObject({ ok: false, failure_code: "TOOL_ARGUMENTS_INVALID" });
    expect(checkToolCall(call, "ASK", "CHAT")).toMatchObject({ ok: false });
  });

  it("retired readout_reviewer 1.0.0 resolves: same digest as published, never selected", () => {
    expect(packByRef("skill:readout_reviewer:1.0.0")!.digest).toBe(PUBLISHED["skill:readout_reviewer:1.0.0"]);
    expect(resolvePack("skill:readout_reviewer:1.0.0", PUBLISHED["skill:readout_reviewer:1.0.0"])).toMatchObject({ state: "RESOLVED" });
    for (const kind of KINDS) {
      expect(selectPacks({ contextV1: true, taskKind: kind, route: null, hasOutcomeUnknownCommand: true, evaluationScope: "RETROSPECTIVE" }).skills.map((skill) => skill.ref))
        .not.toContain("skill:readout_reviewer:1.0.0");
    }
    expect(PACK_REGISTRY.filter((pack) => pack.name === "readout_reviewer").map((pack) => pack.version).sort()).toEqual(["1.0.0", "1.1.0", "1.2.0"]);
  });

  it("retired readout_reviewer 1.1.0 resolves: same digest as published, never selected (A3-H)", () => {
    expect(packByRef("skill:readout_reviewer:1.1.0")!.digest).toBe(PUBLISHED["skill:readout_reviewer:1.1.0"]);
    expect(resolvePack("skill:readout_reviewer:1.1.0", PUBLISHED["skill:readout_reviewer:1.1.0"])).toMatchObject({ state: "RESOLVED" });
    for (const kind of KINDS) {
      expect(selectPacks({ contextV1: true, taskKind: kind, route: null, hasOutcomeUnknownCommand: true, evaluationScope: "RETROSPECTIVE" }).skills.map((skill) => skill.ref))
        .not.toContain("skill:readout_reviewer:1.1.0");
    }
    expect(packByRef("skill:readout_reviewer:1.1.0")!.content).not.toContain("PRIOR_ATTEMPTS");
  });
});
