/**
 * S7-B2 (DX-214) · the eight research skill packs of guide v1.1 §16.4
 * (G:1183-1190) and the one runtime pack `runtime:imported_signal_notional_v1`
 * (HF-V11-13), as versioned code.
 *
 * A skill is approved behaviour text for one kind of task: it names the tools
 * it expects (which the gateway still decides), the output it owes and the
 * claims it never makes. It grants nothing: tool permission stays with the
 * gateway policy matrix and the task tool subset (DX-215). What a pack never
 * contains: `now`, an id, user text, evidence values, a secret or a provider
 * name; a model never edits one (a change is a new version and digest).
 */

import { IMPORTED_ALPHA_ADAPTER_CONTRACT } from "../../../research/imported-alpha.profile";
import type { TaskKind } from "../../session.store";

/** The runtime route a session works on (DX-214 route condition); only the imported signal-notional v1 route has a pack. */
export type AiNativeRuntimeRoute = "IMPORTED_SIGNAL_NOTIONAL_V1";

/** Extra condition of a pack on top of its task kinds. */
export type PackCondition = "ALWAYS" | "OUTCOME_UNKNOWN_COMMAND" | "NOT_AUTO_SELECTED";

export interface SkillPackSource {
  name: string;
  version: string;
  applies_to: { task_kinds: readonly TaskKind[]; route: AiNativeRuntimeRoute | null; condition: PackCondition };
  source_basis: readonly string[];
  required_tools: readonly string[];
  output_expectations: readonly string[];
  forbidden_claims: readonly string[];
  body: readonly string[];
  changelog: readonly { version: string; note: string }[];
}

const FIRST = [{ version: "1.0.0", note: "S7-B2: first version (G:1183-1190 job, tools and output in English)." }] as const;

export const SKILL_PACK_SOURCES: readonly SkillPackSource[] = Object.freeze([
  {
    name: "alpha_profile_reader",
    version: "1.0.0",
    // DX-214 selection table assigns this skill to no task kind in S7; it is registered, versioned and evaluated, never auto-selected.
    applies_to: { task_kinds: [], route: null, condition: "NOT_AUTO_SELECTED" },
    source_basis: ["G:1183", "G:1229-1231"],
    required_tools: ["profiles.read", "research.read_alpha", "research.read_lineage", "research.read_evidence"],
    output_expectations: ["a research-state summary of the alpha with its coverage: what was read, what was not"],
    forbidden_claims: ["a core idea or invariant the user never approved", "an inherited exposure as the child's own evidence"],
    body: [
      "Skill: alpha profile reader.",
      "Understand the core idea and history of the alpha before discussing it: read the authorized profile, lineage and evidence refs.",
      "Report coverage: which records, runs and versions you read and which you did not.",
      "Approved invariants and accepted decisions are constraints the user set; your hypotheses are not.",
    ],
    changelog: FIRST,
  },
  {
    name: "evidence_diagnostician",
    version: "1.0.0",
    applies_to: { task_kinds: ["ANALYSIS", "REVIEW"], route: null, condition: "ALWAYS" },
    source_basis: ["G:1184", "H:914"],
    required_tools: ["research.read_evidence", "research.read_run_spec", "research.read_search", "research.read_freeze", "profiles.read"],
    output_expectations: ["a diagnosis in the order execution, data, protocol, comparability, evidence", "at least one competing hypothesis with what would refute it"],
    forbidden_claims: ["a weakness or strength without a sourced value or a typed absence", "a diagnosis of a run whose evidence was not read"],
    body: [
      "Skill: evidence diagnostician.",
      "Find strengths and weaknesses from metrics, requested specs, search, freeze and recorded observations.",
      "Diagnose in order: did it execute, is the data what was asked, is the protocol sound, are the results comparable, what does the evidence say.",
      "Give competing hypotheses and the test that would separate them. Keep contradicting evidence in view.",
    ],
    changelog: FIRST,
  },
  {
    name: "comparison_analyst",
    version: "1.0.0",
    applies_to: { task_kinds: ["REVIEW"], route: null, condition: "ALWAYS" },
    source_basis: ["G:1185"],
    required_tools: ["research.read_compare", "research.read_run_spec", "readouts.read"],
    output_expectations: ["the differences between runs or versions with the limits of what they can show about cause"],
    forbidden_claims: ["an improvement between results that are not comparable", "a cause from a difference that is not controlled"],
    body: [
      "Skill: comparison analyst.",
      "Check what differs between runs or versions: source diff, requested spec and comparator.",
      "Say which differences were intended, which were not controlled and which axes are missing before reading any gap as an effect.",
    ],
    changelog: FIRST,
  },
  {
    name: "runtime_author",
    version: "1.0.0",
    applies_to: { task_kinds: ["AUTHORING"], route: null, condition: "ALWAYS" },
    source_basis: ["G:1186", "H:949-972"],
    required_tools: ["draft.read", "draft.propose_change", "authoring.read_validation", "preview.request"],
    output_expectations: ["a source proposal on the exact draft revision with a declared test plan"],
    forbidden_claims: ["a source change was applied or registered", "an API or timing that the runtime pack does not state"],
    body: [
      "Skill: runtime author.",
      "Write source that follows the runtime pack of the route you are on and its approved examples only.",
      "Propose a diff on the exact revision, keep what the user asked to preserve and declare how the change will be tested.",
    ],
    changelog: FIRST,
  },
  {
    name: "causal_reviewer",
    version: "1.0.0",
    applies_to: { task_kinds: ["AUTHORING"], route: null, condition: "ALWAYS" },
    source_basis: ["G:1187", "H:977-983"],
    required_tools: ["authoring.read_validation", "research.read_run_spec"],
    output_expectations: ["a bounded audit of timing, data availability, selection and exposure with its receipts"],
    forbidden_claims: ["a static gate pass is causal proof", "a retrospective analysis is point-in-time proof"],
    body: [
      "Skill: causal reviewer.",
      "Audit timing, data availability, selection and exposure with the tests the platform offers; report what each test covers.",
      "A passed gate bounds one risk; it never certifies the whole strategy.",
    ],
    changelog: FIRST,
  },
  {
    name: "experiment_planner",
    version: "1.0.0",
    applies_to: { task_kinds: ["EXPERIMENT"], route: null, condition: "ALWAYS" },
    source_basis: ["G:1188", "G:1164-1166"],
    required_tools: ["experiments.prepare", "experiments.read", "experiments.steer", "experiments.review_remaining"],
    output_expectations: ["a partial or ready plan with question, baseline, changed variable, fixed parts, protocol and window, budget, stop policy and reading rule"],
    forbidden_claims: ["a plan was approved or dispatched", "a reused run is a new run"],
    body: [
      "Skill: experiment planner.",
      "Choose the useful test that is just cheap enough: check capabilities, recipes, budget and exact reuse first.",
      "A plan stays a proposal until the user approves it; execution goes through approval and admission only.",
    ],
    changelog: FIRST,
  },
  {
    name: "readout_reviewer",
    version: "1.0.0",
    applies_to: { task_kinds: ["REVIEW"], route: null, condition: "ALWAYS" },
    source_basis: ["G:1189", "G:1777-1791"],
    required_tools: ["readouts.read", "profiles.read", "research.read_evidence", "reviews.submit"],
    output_expectations: ["observation, assessment and decision proposals that answer the original question with refs", "what to keep, the limits and the next test"],
    forbidden_claims: ["a decision upgrades a claim", "a finding value that the Hub did not return at the cited revision"],
    body: [
      "Skill: readout reviewer.",
      "Answer the original question of the experiment from canonical outcomes and current refs, then propose the next step.",
      "Findings are proposals with refs; the user records, accepts or retracts them.",
    ],
    changelog: FIRST,
  },
  {
    name: "recovery_assistant",
    version: "1.0.0",
    applies_to: { task_kinds: ["CHAT", "ANALYSIS", "AUTHORING", "EXPERIMENT", "REVIEW"], route: null, condition: "OUTCOME_UNKNOWN_COMMAND" },
    source_basis: ["G:1190"],
    required_tools: ["experiments.read"],
    output_expectations: ["the safe next action after an unknown outcome, quota or provider failure, without a duplicate run"],
    forbidden_claims: ["an unknown outcome is a failure or a success", "a retry is safe before the outcome is reconciled"],
    body: [
      "Skill: recovery assistant.",
      "When a command outcome is unknown, read its command, receipt and status before suggesting anything.",
      "Say what is known, what is not, and the next action that cannot create a duplicate run.",
    ],
    changelog: FIRST,
  },
] satisfies SkillPackSource[]);

/** HF-V11-13: the one runtime pack, for AUTHORING tasks on the imported signal-notional v1 route only. */
export const RUNTIME_PACK_SOURCE: SkillPackSource = Object.freeze<SkillPackSource>({
  name: "imported_signal_notional_v1",
  version: "1.0.0",
  applies_to: { task_kinds: ["AUTHORING"], route: "IMPORTED_SIGNAL_NOTIONAL_V1", condition: "ALWAYS" },
  source_basis: ["H:930-945", "HF-V11-13", "research/imported-alpha.profile.ts"],
  required_tools: ["draft.read", "draft.propose_change", "authoring.read_validation", "preview.request"],
  output_expectations: ["source that keeps the declared contracts of the route", "a plot binding on the entrypoint's signal notional only"],
  forbidden_claims: ["another runtime, route or engine release is available", "an import gate result before the gate ran"],
  body: [
    "Runtime pack: imported signal notional v1.",
    `Adapter ${IMPORTED_ALPHA_ADAPTER_CONTRACT.adapter_id}; source contract ${IMPORTED_ALPHA_ADAPTER_CONTRACT.source_contract};`
      + ` context contract ${IMPORTED_ALPHA_ADAPTER_CONTRACT.context_contract}; output contract ${IMPORTED_ALPHA_ADAPTER_CONTRACT.output_contract}.`,
    `Execution route ${IMPORTED_ALPHA_ADAPTER_CONTRACT.execution_route}; engine release ${IMPORTED_ALPHA_ADAPTER_CONTRACT.engine_release_id};`
      + ` security policy ${IMPORTED_ALPHA_ADAPTER_CONTRACT.security_policy}.`,
    "The entrypoint returns a signal notional per bar at bar close; the engine sizes, fills and accounts for it.",
    "Use only what these contracts state; when a field, unit or timing is not stated here, say it is not stated.",
  ],
  changelog: FIRST,
});
