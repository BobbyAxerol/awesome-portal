/**
 * S7-B2 (DX-214) · pack selection: task kind + session facts → the core
 * policy, the skills and the runtime pack of one attempt.
 *
 * Table (DX-214): CHAT no skill (HF-V11-18); REVIEW readout_reviewer +
 * evidence_diagnostician + comparison_analyst; EXPERIMENT experiment_planner;
 * AUTHORING runtime_author + causal_reviewer, plus the runtime pack on the
 * imported signal-notional v1 route only (HF-V11-13); ANALYSIS
 * evidence_diagnostician; recovery_assistant joins any kind while the session
 * has an OUTCOME_UNKNOWN command. Flag off: `core-policy:0.1.0`, nothing else.
 * S11-C1 (A: §4.3, F15-02): ANALYSIS adds structured_retrieval + candle_analyst,
 * EXPERIMENT structured_retrieval, REVIEW decision_recorder; the evaluation
 * scope adds its scope pack; a pinned built-in Delta RSI alpha selects the
 * builtin_delta_rsi_v1 runtime pack (CONTEXT_AND_CACHE_POLICY.md §1).
 * What it never does: read a request, a clock or the database (the caller
 * passes facts), or select a pack a model asked for.
 */

import type { AiNativeContextRef } from "../../session.contract";
import type { TaskKind } from "../../session.store";
import { CORE_POLICY_V010, CORE_POLICY_V020, type InstructionPack, RUNTIME_PACKS, SKILL_PACKS } from "./registry";
import type { AiNativeRuntimeRoute } from "./skills";
// S11-C1 (A: §4.3): every selection is composed from a verified registry; the built-in route is keyed by its public ids.
import { P04_DELTA_ALPHA_ID, P04_DELTA_ALPHA_VERSION_ID } from "../../../research/p04-delta.binding";
import { AI_NATIVE_PACK_REGISTRY_CHECK } from "./loader";
// S12-P2B (A2 §13.3): resolve a runtime pack by the execution profile of a binding (the recipe table is the authority).
import { P04_DELTA_ADAPTER_ID } from "../../../research/p04-delta.binding";
import { executionRecipe } from "../../../research/execution-recipes";
import { IMPORTED_ALPHA_ADAPTER_ID } from "../../../research/imported-alpha.profile";

export interface PackSelectionInput {
  contextV1: boolean;
  taskKind: TaskKind;
  route: AiNativeRuntimeRoute | null;
  hasOutcomeUnknownCommand: boolean;
  /* S11-C1 (F15-02): the session's effective evaluation scope; absent → no scope pack (the S7 selection). */
  evaluationScope?: "CAUSAL" | "RETROSPECTIVE" | null;
}

export interface PackSelection {
  instruction: InstructionPack;
  /** Sorted by ref (the compiler keeps that order). */
  skills: InstructionPack[];
  runtime: InstructionPack | null;
}

function applies(pack: InstructionPack, input: PackSelectionInput): boolean {
  const { task_kinds: kinds, route, condition } = pack.applies_to;
  if (!kinds.includes(input.taskKind)) return false;
  if (route !== null && route !== input.route) return false;
  if (condition === "NOT_AUTO_SELECTED") return false;
  if (condition === "OUTCOME_UNKNOWN_COMMAND") return input.hasOutcomeUnknownCommand;
  // S11-C1 (F15-02): a scope pack follows the effective scope (the causal one is limited to causal task kinds by its kinds).
  if (condition === "CAUSAL_SCOPE") return input.evaluationScope === "CAUSAL";
  if (condition === "RETROSPECTIVE_SCOPE") return input.evaluationScope === "RETROSPECTIVE";
  return true;
}

export function selectPacks(input: PackSelectionInput): PackSelection {
  void AI_NATIVE_PACK_REGISTRY_CHECK; // S11-C1: the registry verified at load (a drifted pack fails the module, never a turn)
  if (!input.contextV1) return { instruction: CORE_POLICY_V010, skills: [], runtime: null };
  const skills = SKILL_PACKS.filter((pack) => applies(pack, input)).sort((left, right) => (left.ref < right.ref ? -1 : 1));
  const runtime = RUNTIME_PACKS.find((pack) => applies(pack, input)) ?? null;
  return { instruction: CORE_POLICY_V020, skills, runtime };
}

/**
 * The runtime route of a session [SUY RA]: every S4 workspace draft is source
 * pack `research.alpha-source.v1` with the signal-notional output pack (the
 * only runtime a V1 preview runs, `authoring/authoring.contract.ts`), so a
 * pinned DRAFT puts the session on the imported signal-notional v1 route.
 * S11-C1 (A: §4.3): without a DRAFT, a pin of the built-in Delta RSI alpha or
 * its version puts the session on that route (its own pack); any other pin
 * names no admitted route and loads no runtime pack.
 */
export function runtimeRouteOf(pinnedRefs: readonly AiNativeContextRef[]): AiNativeRuntimeRoute | null {
  if (pinnedRefs.some((ref) => ref.ref_kind === "DRAFT")) return "IMPORTED_SIGNAL_NOTIONAL_V1";
  const builtin = pinnedRefs.some((ref) => (ref.ref_kind === "ALPHA" && ref.ref === P04_DELTA_ALPHA_ID) || (ref.ref_kind === "ALPHA_VERSION" && ref.ref === P04_DELTA_ALPHA_VERSION_ID));
  return builtin ? "BUILTIN_DELTA_RSI_V1" : null;
}

/** S12-P2B (A2 §13.3): the adapter of each admitted runtime route (one route per adapter; every other adapter has no runtime pack). */
export const RUNTIME_ROUTE_OF_ADAPTER: Readonly<Record<string, AiNativeRuntimeRoute>> = Object.freeze({
  [IMPORTED_ALPHA_ADAPTER_ID]: "IMPORTED_SIGNAL_NOTIONAL_V1",
  [P04_DELTA_ADAPTER_ID]: "BUILTIN_DELTA_RSI_V1",
});

export interface RuntimeProfileResolution {
  profile_id: string;
  adapter_id: string | null;
  route: AiNativeRuntimeRoute | null;
  /** RESOLVED = a route; PROFILE_NOT_REGISTERED = no such recipe; NO_RUNTIME_PACK_FOR_ADAPTER = a registered adapter without its own pack (never another route's). */
  reason: "RESOLVED" | "PROFILE_NOT_REGISTERED" | "NO_RUNTIME_PACK_FOR_ADAPTER";
}

/**
 * S12-P2B (A2 §13.3, QE-T065 / QE-T066): the runtime route of an execution profile, read from the recipe table
 * (`executionRecipe(profileId).descriptor.adapter_id`). The imported p17 profiles (fixed and search) resolve to the
 * imported route, the P04 Delta RSI profiles to the built-in route; any other adapter (for example the FULL-03 Delta
 * binding, whose declared contract differs from P04's) resolves to no route: no pack is borrowed across routes.
 */
export function runtimeRouteOfProfile(profileId: string): RuntimeProfileResolution {
  let adapterId: string | null = null;
  try {
    const descriptor = executionRecipe(profileId).descriptor as { adapter_id?: unknown };
    adapterId = typeof descriptor.adapter_id === "string" ? descriptor.adapter_id : null;
  } catch {
    return { profile_id: profileId, adapter_id: null, route: null, reason: "PROFILE_NOT_REGISTERED" };
  }
  const route = adapterId !== null ? RUNTIME_ROUTE_OF_ADAPTER[adapterId] ?? null : null;
  return { profile_id: profileId, adapter_id: adapterId, route, reason: route ? "RESOLVED" : "NO_RUNTIME_PACK_FOR_ADAPTER" };
}

/** S12-P2B (A2 §13.3): the runtime pack a task of `taskKind` gets for an execution profile (context v1), or null. */
export function runtimePackForProfile(taskKind: TaskKind, profileId: string): InstructionPack | null {
  return selectPacks({ contextV1: true, taskKind, route: runtimeRouteOfProfile(profileId).route, hasOutcomeUnknownCommand: false }).runtime;
}
