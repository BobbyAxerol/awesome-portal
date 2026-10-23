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
 * What it never does: read a request, a clock or the database (the caller
 * passes facts), or select a pack a model asked for.
 */

import type { AiNativeContextRef } from "../../session.contract";
import type { TaskKind } from "../../session.store";
import { CORE_POLICY_V010, CORE_POLICY_V020, type InstructionPack, RUNTIME_PACKS, SKILL_PACKS } from "./registry";
import type { AiNativeRuntimeRoute } from "./skills";

export interface PackSelectionInput {
  contextV1: boolean;
  taskKind: TaskKind;
  route: AiNativeRuntimeRoute | null;
  hasOutcomeUnknownCommand: boolean;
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
  return true;
}

export function selectPacks(input: PackSelectionInput): PackSelection {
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
 */
export function runtimeRouteOf(pinnedRefs: readonly AiNativeContextRef[]): AiNativeRuntimeRoute | null {
  return pinnedRefs.some((ref) => ref.ref_kind === "DRAFT") ? "IMPORTED_SIGNAL_NOTIONAL_V1" : null;
}
