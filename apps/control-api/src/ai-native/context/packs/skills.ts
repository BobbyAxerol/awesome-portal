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

import { IMPORTED_ALPHA_ADAPTER_CONTRACT, IMPORTED_ALPHA_PROFILE_ID } from "../../../research/imported-alpha.profile";
import { executionRecipe } from "../../../research/execution-recipes"; // S12-P2B (A2 §13.3): the p17 recipe budgets
import type { TaskKind } from "../../session.store";
// S11-C1 (A: §4.3): the built-in route's public binding facts (data only; no kernel code or path).
import { P04_DELTA_ADAPTER_ID, P04_DELTA_ALPHA_VERSION_ID, P04_DELTA_DECLARED_CONTRACT, P04_DELTA_FIXED_PARAMETERS } from "../../../research/p04-delta.binding";
import { AI_NATIVE_CUTOFF_RULE } from "../cutoff";
// S12-P2B (QE-T052): the diagnose argument schema and intents the REVIEW guidance is generated from.
import { RESEARCH_DIAGNOSE_MAX_RUNS, ResearchDiagnoseArgumentsSchema } from "../../gateway/diagnose.args";
import { DIAGNOSTIC_INTENTS } from "../reasoning";

/**
 * The runtime route a session works on (DX-214 route condition). S11-C1 (A: §4.3): one pack per admitted route, each
 * built from that route's own public profile, so no route's knowledge is presented as QuantBT-wide.
 */
export type AiNativeRuntimeRoute = "IMPORTED_SIGNAL_NOTIONAL_V1" | "BUILTIN_DELTA_RSI_V1";

/**
 * Extra condition of a pack on top of its task kinds. S11-C1 (F15-02): the two evaluation scope conditions select a
 * pack by the session's effective scope (CAUSAL / RETROSPECTIVE), so the rule is read before the first tool call.
 */
export type PackCondition = "ALWAYS" | "OUTCOME_UNKNOWN_COMMAND" | "NOT_AUTO_SELECTED" | "CAUSAL_SCOPE" | "RETROSPECTIVE_SCOPE";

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

/**
 * S12-P2B (QE-T052): the argument guidance of `research.diagnose`, built from its published zod schema (field names,
 * the intent vocabulary and the run bound), so a skill can never describe a field the tool does not take.
 */
export const DIAGNOSE_ARGUMENT_GUIDANCE = [
  "alpha_id (the pinned alpha, required)",
  `intent (required, one of ${DIAGNOSTIC_INTENTS.join(", ")})`,
  `run_ids (the scoped runs, at most ${RESEARCH_DIAGNOSE_MAX_RUNS})`,
  "baseline_run_id (the baseline run of a comparison)",
  "experiment_id (the pinned experiment)",
  "hypothesis_id (one stored hypothesis to check)",
].join("; ");
const DIAGNOSE_GUIDED_FIELDS = ["alpha_id", "intent", "run_ids", "baseline_run_id", "experiment_id", "hypothesis_id"] as const;
if (Object.keys(ResearchDiagnoseArgumentsSchema.shape).sort().join(",") !== [...DIAGNOSE_GUIDED_FIELDS].sort().join(",")) {
  throw new Error("AI Native research.diagnose guidance does not match its argument schema.");
}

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
    version: "1.2.0", // A3-H: the intent list gained PRIOR_ATTEMPTS (A3 §8.6); 1.1.0 and 1.0.0 stay registered, retired (READOUT_REVIEWER_V110_RETIRED, _V100_)
    applies_to: { task_kinds: ["REVIEW"], route: null, condition: "ALWAYS" },
    source_basis: ["G:1189", "G:1777-1791", /* S12-P2B */ "gateway/diagnose.args.ts", "context/diagnose.ts"],
    required_tools: ["readouts.read", "profiles.read", "research.read_evidence", "reviews.submit", /* S12-P2B */ "research.diagnose"],
    output_expectations: ["observation, assessment and decision proposals that answer the original question with refs", "what to keep, the limits and the next test",
      /* S12-P2B */ "for a why question, the research.diagnose verdict of each hypothesis with its coverage and exclusions, before a proposal relies on it"],
    forbidden_claims: ["a decision upgrades a claim", "a finding value that the Hub did not return at the cited revision",
      /* S12-P2B */ "a research.diagnose verdict is a recorded decision"],
    body: [
      "Skill: readout reviewer.",
      "Answer the original question of the experiment from canonical outcomes and current refs, then propose the next step.",
      "Findings are proposals with refs; the user records, accepts or retracts them.",
      // S12-P2B (QE-T052): guidance generated from the published argument schema, so it never names a field the tool does not take.
      `Use research.diagnose when the review asks why a stored hypothesis or a run held up or not. Its arguments: ${DIAGNOSE_ARGUMENT_GUIDANCE}.`,
      "It records nothing and runs nothing: cite its coverage and the items it excluded, and read the sources it names before a proposal relies on a verdict.",
    ],
    changelog: [...FIRST, { version: "1.1.0", note: "S12-P2B (QE-T052): names research.diagnose with argument guidance generated from its schema." },
      { version: "1.2.0", note: "A3-H (A3 §8.6): the generated guidance names the sixth intent, PRIOR_ATTEMPTS." }],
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
  // S12-P2B (A2 §13.3): retired by 1.1.0 (contract-derived grammar, context, output and timing); kept registered and never selected,
  // so a plan recorded with 1.0.0 still resolves by ref + digest (the S11-K4 precedent). Content and digest unchanged.
  applies_to: { task_kinds: [], route: "IMPORTED_SIGNAL_NOTIONAL_V1", condition: "NOT_AUTO_SELECTED" },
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

// ------------------------------------------------------------------ S11-C1 (A: §4.3, F15-02)

const S11_C1_FIRST = [{ version: "1.0.0", note: "S11-C1: first version (A: §4.2-§4.4 task skills and evaluation scope rule in English)." }] as const;

/**
 * S11-C1 (A: §4.3): the task skills the S7 set lacked (structured retrieval, candle analysis, decision recording) and
 * the two evaluation scope packs (F15-02). Comparability, source authoring, causal checks, experiment design and
 * evidence review stay the S7 skills (`comparison_analyst`, `runtime_author`, `causal_reviewer`,
 * `experiment_planner`, `evidence_diagnostician` / `readout_reviewer`).
 */
export const S11_C1_SKILL_PACK_SOURCES: readonly SkillPackSource[] = Object.freeze([
  {
    name: "structured_retrieval",
    version: "1.1.0", // S11-K4: names research.diagnose with when-to-use guidance (1.0.0 stays registered, retired: STRUCTURED_RETRIEVAL_V100_RETIRED)
    // REVIEW keeps DX-203's scope-only subset (no list / lexical / lineage reads), so this skill is not selected there.
    applies_to: { task_kinds: ["ANALYSIS", "EXPERIMENT"], route: null, condition: "ALWAYS" },
    source_basis: ["A: §4.1", "A: §4.2", "G:1141-1175", /* S11-K4 */ "context/diagnose.ts"],
    required_tools: ["research.list_runs", "research.search_lexical", "research.read_run_spec", "research.read_evidence", "research.read_lineage", "research.read_compare",
      /* S11-K4 */ "research.diagnose"],
    output_expectations: ["the scope resolved and the groups read, with what each read covered and what it did not",
      "failed runs, rejected or deprioritised candidates and contradicting evidence kept beside the good runs",
      /* S11-K4 */ "for a why question, the research.diagnose verdict of each hypothesis with its coverage, its exclusions and the sources it names"],
    forbidden_claims: ["one page or the top results are the whole history", "a field the source did not publish, or a value computed in place of one",
      /* S11-K4 */ "a research.diagnose verdict is a recorded decision, or a hypothesis it left open is settled"],
    body: [
      "Skill: structured retrieval.",
      "Work in order: resolve the scope (alpha, versions, runs, windows), read the structured sources that answer the question, check that the results are comparable, then build the evidence you will cite.",
      "Read failed runs, rejected or deprioritised candidates and evidence that contradicts the idea, not only the best runs.",
      "A read that is not complete says so; follow its continuation or state the part you covered. Never present one page as everything.",
      // S11-K4 (K1 leftover): when to use research.diagnose, and when not.
      "Use research.diagnose when the question is why: why an alpha or one of its stored hypotheses looks supported, contradicted, mixed or still open, or why a run or a version did not hold up. Call it on the pinned alpha, with the pinned experiment when there is one.",
      "It resolves the scope, plans the retrieval with failed runs, rejected candidates and contradicting evidence included, checks comparability and classifies each stored hypothesis; it records nothing and runs nothing.",
      "Do not use it for a plain lookup of one run, one spec or one field: read that source directly. Cite its coverage and the items it excluded, and read the sources it names before a claim it cannot carry.",
    ],
    changelog: [...S11_C1_FIRST, { version: "1.1.0", note: "S11-K4: names research.diagnose with when-to-use guidance (why questions; not for a plain lookup)." }],
  },
  {
    name: "candle_analyst",
    version: "1.0.0",
    applies_to: { task_kinds: ["ANALYSIS"], route: null, condition: "ALWAYS" },
    source_basis: ["A: §4.2", "G:1184"],
    required_tools: ["market.resolve_context", "market.read_bars", "market.find_episodes", "analysis.execute"],
    output_expectations: ["the binding, timeframe, window, cutoff and coverage of every candle statement", "event counts with what they do not show"],
    forbidden_claims: ["an analysis result is a backtest, a fill or an engine metric", "raw event counts are an independent sample size"],
    body: [
      "Skill: candle analyst.",
      "Name the market binding, timeframe, window and cutoff of every statement about candles, and the coverage the scan reached.",
      "An analysis describes bars; it never fills, sizes or accounts for a position, and its counts are not an independent sample size.",
    ],
    changelog: S11_C1_FIRST,
  },
  {
    name: "decision_recorder",
    version: "1.0.0",
    applies_to: { task_kinds: ["REVIEW"], route: null, condition: "ALWAYS" },
    source_basis: ["A: §4.2", "G:1777-1791"],
    required_tools: ["reviews.submit", "readouts.read", "profiles.read"],
    output_expectations: ["decision proposals with their refs, scope and the evidence still pending", "an untested hypothesis named untested, with the reason it was not tested"],
    forbidden_claims: ["pending evidence is a fact", "a hypothesis not tested for budget is false", "a decision was recorded because the agent proposed it"],
    body: [
      "Skill: decision recorder.",
      "A decision is a proposal with its refs submitted with the review; the user records, accepts or retracts it.",
      "Supports or contradicts needs evidence in the same scope. Pending evidence stays pending; a test not run for budget leaves the hypothesis untested, never false.",
    ],
    changelog: S11_C1_FIRST,
  },
  {
    name: "evaluation_scope_causal",
    version: "1.0.0",
    applies_to: { task_kinds: ["AUTHORING"], route: null, condition: "CAUSAL_SCOPE" },
    source_basis: ["A: §4.4", "context/cutoff.ts", "S11-B4 BR-112"],
    required_tools: ["market.read_bars", "market.resolve_context"],
    output_expectations: ["every bar, label, note, chart or summary used is inside the cutoff of its binding, or the answer says it was not used"],
    forbidden_claims: ["a bar or label past the cutoff was read in this causal task", "a branch or a new thread cleaned a holdout already used"],
    body: [
      "Evaluation scope: causal.",
      `This task reads only bars that have closed by the binding's cutoff (rule ${AI_NATIVE_CUTOFF_RULE}: t_open + interval <= cutoff); a read past it is refused.`,
      "The cutoff also bounds notes, charts, labels, attachments and summaries; exposure already recorded stays recorded.",
      "Switching to a retrospective scope is the user's explicit action; never work around a refusal.",
    ],
    changelog: S11_C1_FIRST,
  },
  {
    name: "evaluation_scope_retrospective",
    version: "1.0.0",
    applies_to: { task_kinds: ["ANALYSIS", "AUTHORING", "EXPERIMENT", "REVIEW"], route: null, condition: "RETROSPECTIVE_SCOPE" },
    source_basis: ["A: §4.4", "context/cutoff.ts", "S11-B4 BR-112"],
    required_tools: ["research.read_evidence", "research.read_run_spec"],
    output_expectations: ["every result of this session is labelled retrospective"],
    forbidden_claims: ["a retrospective result is point-in-time or out-of-sample proof", "the switch removed earlier exposure"],
    body: [
      "Evaluation scope: retrospective.",
      "The user switched this session to retrospective: reads past the cutoff are allowed and every result carries the retrospective label.",
      "Earlier exposure stays recorded; a retrospective result never proves point-in-time behaviour.",
    ],
    changelog: S11_C1_FIRST,
  },
] satisfies SkillPackSource[]);

/** S11-C1 (A: §4.3): the built-in Delta RSI route's pack, for AUTHORING tasks on that route only (its kernel is protected). */
export const BUILTIN_DELTA_RUNTIME_PACK_SOURCE: SkillPackSource = Object.freeze<SkillPackSource>({
  name: "builtin_delta_rsi_v1",
  version: "1.0.0",
  applies_to: { task_kinds: ["AUTHORING"], route: "BUILTIN_DELTA_RSI_V1", condition: "ALWAYS" },
  source_basis: ["research/p04-delta.binding.ts", "STRATEGY_IMPORT_AND_RUNTIME_CONTRACT §3"],
  required_tools: ["research.read_alpha", "research.read_run_spec", "draft.read"],
  output_expectations: ["statements about the built-in alpha limited to its declared contract and fixed parameters"],
  forbidden_claims: ["the built-in kernel can be edited, re-parameterised or re-registered here", "the imported-source contract applies to the built-in route"],
  body: [
    "Runtime pack: built-in Delta RSI v1.",
    `Adapter ${P04_DELTA_ADAPTER_ID}; alpha version ${P04_DELTA_ALPHA_VERSION_ID}; entrypoint ${P04_DELTA_DECLARED_CONTRACT.entrypoint};`
      + ` execution route ${P04_DELTA_DECLARED_CONTRACT.execution.execution_route}; engine release ${P04_DELTA_DECLARED_CONTRACT.execution.engine_release_id}.`,
    `Protocol ${P04_DELTA_DECLARED_CONTRACT.execution.protocol}; parameter mode ${P04_DELTA_DECLARED_CONTRACT.execution.parameter_mode};`
      + ` fixed parameters ${Object.keys(P04_DELTA_FIXED_PARAMETERS).join(", ")}.`,
    "The kernel is protected: discuss it, read its runs and propose a new imported draft; never propose a change to the built-in kernel.",
  ],
  changelog: S11_C1_FIRST,
});

// ------------------------------------------------------------------ S11-K4 (K1 leftover)

/**
 * S11-K4: `skill:structured_retrieval:1.0.0` exactly as S11-C1 published it (same text, same digest), kept registered and
 * never selected, so a plan recorded before the 1.1.0 bump still resolves by ref + digest (the materializer re-renders
 * every pack block it is handed). The `core-policy:0.1.0` / `0.2.0` precedent: a new version never unregisters the old.
 */
export const STRUCTURED_RETRIEVAL_V100_RETIRED: SkillPackSource = Object.freeze<SkillPackSource>({
  name: "structured_retrieval",
  version: "1.0.0",
  applies_to: { task_kinds: [], route: null, condition: "NOT_AUTO_SELECTED" },
  source_basis: ["A: §4.1", "A: §4.2", "G:1141-1175"],
  required_tools: ["research.list_runs", "research.search_lexical", "research.read_run_spec", "research.read_evidence", "research.read_lineage", "research.read_compare"],
  output_expectations: ["the scope resolved and the groups read, with what each read covered and what it did not",
    "failed runs, rejected or deprioritised candidates and contradicting evidence kept beside the good runs"],
  forbidden_claims: ["one page or the top results are the whole history", "a field the source did not publish, or a value computed in place of one"],
  body: [
    "Skill: structured retrieval.",
    "Work in order: resolve the scope (alpha, versions, runs, windows), read the structured sources that answer the question, check that the results are comparable, then build the evidence you will cite.",
    "Read failed runs, rejected or deprioritised candidates and evidence that contradicts the idea, not only the best runs.",
    "A read that is not complete says so; follow its continuation or state the part you covered. Never present one page as everything.",
  ],
  changelog: S11_C1_FIRST,
});

// ------------------------------------------------------------------ S12-P2B (A2 §13.3, QE-T065 / QE-T066)

const P17_RECIPE = executionRecipe(IMPORTED_ALPHA_PROFILE_ID);
const P17_DESCRIPTOR = P17_RECIPE.descriptor as unknown as {
  profile_id: string; execution_route: string; protocol: string; parameter_mode: string; engine_release_id: string;
  source_contract: string; context_contract: string; output_contract: string;
  child_limits: { max_source_bytes: number; max_signal_points: number };
};
const P17_MAX_WARMUP_BARS = (P17_RECIPE.budgets as { max_warmup_bars: number }).max_warmup_bars;
// The pack states only what the installed profile publishes; a drifted profile fails the module, never one turn.
if (P17_DESCRIPTOR.profile_id !== IMPORTED_ALPHA_PROFILE_ID || P17_DESCRIPTOR.execution_route !== IMPORTED_ALPHA_ADAPTER_CONTRACT.execution_route
  || P17_DESCRIPTOR.output_contract !== IMPORTED_ALPHA_ADAPTER_CONTRACT.output_contract || P17_DESCRIPTOR.context_contract !== IMPORTED_ALPHA_ADAPTER_CONTRACT.context_contract
  || P17_DESCRIPTOR.source_contract !== IMPORTED_ALPHA_ADAPTER_CONTRACT.source_contract || !Number.isSafeInteger(P17_MAX_WARMUP_BARS)) {
  throw new Error("AI Native imported runtime pack: the p17 execution profile does not match the adapter contract.");
}

/**
 * S12-P2B (A2 §13.3, QE-T065 / QE-T066): the imported signal-notional route's pack, rebuilt from the real p17 contract
 * (adapter binding + execution profile `IMPORTED_ALPHA_PROFILE` + recipe budgets, read-only imports; grammar, context and
 * output as the restricted loader enforces them, `portal_api/workers/research_child.py` `_load_imported_entrypoint` and
 * `_run_p17_imported_signal_notional`). Selected for AUTHORING on the imported route only; it never names a built-in id,
 * and the built-in pack never names an imported contract. The restricted-Python policy is stated for the alpha source
 * only, never for the engine; the per-bar history is past-only (never a future bar), which matches the causal cutoff.
 */
export const IMPORTED_RUNTIME_PACK_SOURCE_V110: SkillPackSource = Object.freeze<SkillPackSource>({
  name: "imported_signal_notional_v1",
  version: "1.1.0",
  // A3-C (F10a/F10b): retired by 1.2.0 (the measured unit, timing and refusal); kept registered and never selected, so a plan recorded
  // with 1.1.0 still resolves by ref + digest (the S11-K4 precedent). Content and digest unchanged.
  applies_to: { task_kinds: [], route: "IMPORTED_SIGNAL_NOTIONAL_V1", condition: "NOT_AUTO_SELECTED" },
  source_basis: ["H:930-945", "HF-V11-13", "research/imported-alpha.profile.ts", "research/execution-recipes.ts (p17 budgets)",
    "portal_api/workers/research_child.py (restricted loader, per-bar context, output check)", "A2 §13.3"],
  required_tools: ["draft.read", "draft.propose_change", "authoring.read_validation", "preview.request"],
  output_expectations: ["source that keeps the declared contracts of the route", "a plot binding on the entrypoint's signal notional only",
    "every grammar, context, output or timing statement traced to the contracts named in this pack, or said to be not stated"],
  forbidden_claims: ["another runtime, route or engine release is available", "an import gate result before the gate ran",
    "the restricted-source policy applies to the engine", "the entrypoint can read a bar after the current one", "the built-in Delta RSI contract applies to this route"],
  body: [
    "Runtime pack: imported signal notional v1.",
    `Profile ${P17_DESCRIPTOR.profile_id}; adapter ${IMPORTED_ALPHA_ADAPTER_CONTRACT.adapter_id}; execution route ${P17_DESCRIPTOR.execution_route};`
      + ` engine release ${P17_DESCRIPTOR.engine_release_id}; protocol ${P17_DESCRIPTOR.protocol}; parameter mode ${P17_DESCRIPTOR.parameter_mode}.`,
    `Grammar (source contract ${P17_DESCRIPTOR.source_contract}): one literal ALPHA_CONTRACT dict and an entrypoint function taking exactly one argument,`
      + " either alone (single-function form) or with a few plain functions and stateless helper classes of static methods (definition form);"
      + ` the contract names schema_version ${P17_DESCRIPTOR.source_contract}, the entrypoint, warmup_bars (an integer from 0 to ${P17_MAX_WARMUP_BARS})`
      + ` and required_columns (a non-empty subset of open, high, low, close, volume); at most ${P17_DESCRIPTOR.child_limits.max_source_bytes} bytes of UTF-8 source.`,
    `Security policy ${IMPORTED_ALPHA_ADAPTER_CONTRACT.security_policy} applies to this source only: calls limited to the numeric safe builtins`
      + " (and named helpers in the definition form), no imports, no dunder names, no file, eval or exec; it does not describe the engine.",
    `Context (${P17_DESCRIPTOR.context_contract}): per bar, timestamp_utc_ms, bar_index, history of the required columns from warmup_bars back`
      + " up to and including the current bar, the declared parameters and random_seed. History never holds a later bar.",
    `Output (${P17_DESCRIPTOR.output_contract}): exactly schema_version and signal_notional, a finite number; the first warmup_bars bars are 0.`
      + ` At most ${P17_DESCRIPTOR.child_limits.max_signal_points} bars per run.`,
    "Timing: the entrypoint is called once per bar after that bar closed; the engine sizes, fills and accounts for the notional.",
    "Use only what these contracts state; when a field, unit or timing is not stated here, say it is not stated.",
  ],
  changelog: [...FIRST,
    { version: "1.1.0", note: "S12-P2B: grammar, context, output, timing and limits from the p17 contract and execution profile (A2 §13.3)." }],
});

/**
 * A3-H: `skill:readout_reviewer:1.1.0` exactly as S12-P2B published it (its guidance listed five intents; the published digest is
 * pinned by ai-native-s12-p2b-packs.spec.ts), kept registered and never selected, so a plan recorded before 1.2.0 still resolves.
 */
const DIAGNOSE_ARGUMENT_GUIDANCE_V110 = [
  "alpha_id (the pinned alpha, required)",
  "intent (required, one of VERSION_IMPROVEMENT_WHY, COST_VS_SIGNAL, NO_FILL_CAUSE, PARAMETER_SENSITIVITY, DISCRIMINATING_NEXT_TEST)",
  `run_ids (the scoped runs, at most ${RESEARCH_DIAGNOSE_MAX_RUNS})`,
  "baseline_run_id (the baseline run of a comparison)",
  "experiment_id (the pinned experiment)",
  "hypothesis_id (one stored hypothesis to check)",
].join("; ");
export const READOUT_REVIEWER_V110_RETIRED: SkillPackSource = Object.freeze<SkillPackSource>({
  name: "readout_reviewer",
  version: "1.1.0",
  applies_to: { task_kinds: [], route: null, condition: "NOT_AUTO_SELECTED" },
  source_basis: ["G:1189", "G:1777-1791", "gateway/diagnose.args.ts", "context/diagnose.ts"],
  required_tools: ["readouts.read", "profiles.read", "research.read_evidence", "reviews.submit", "research.diagnose"],
  output_expectations: ["observation, assessment and decision proposals that answer the original question with refs", "what to keep, the limits and the next test",
    "for a why question, the research.diagnose verdict of each hypothesis with its coverage and exclusions, before a proposal relies on it"],
  forbidden_claims: ["a decision upgrades a claim", "a finding value that the Hub did not return at the cited revision", "a research.diagnose verdict is a recorded decision"],
  body: [
    "Skill: readout reviewer.",
    "Answer the original question of the experiment from canonical outcomes and current refs, then propose the next step.",
    "Findings are proposals with refs; the user records, accepts or retracts them.",
    `Use research.diagnose when the review asks why a stored hypothesis or a run held up or not. Its arguments: ${DIAGNOSE_ARGUMENT_GUIDANCE_V110}.`,
    "It records nothing and runs nothing: cite its coverage and the items it excluded, and read the sources it names before a proposal relies on a verdict.",
  ],
  changelog: [...FIRST, { version: "1.1.0", note: "S12-P2B (QE-T052): names research.diagnose with argument guidance generated from its schema." }],
});

/**
 * A3-C item 4 (A3 §7.4, F10a / F10b): 1.1.0 plus the unit, timing, sizing and refusal of the route, measured on the cell's installed
 * QuantBT 1.1.1 with known inputs through the constructor `_run_p17_imported_signal_notional` uses
 * (`QuantBTEndpoint.signal_notional(initial_capital=20_000, leverage=3, alloc_per_trade=2_000, fee_rate=0.0005, use_funding=False)`):
 * weight 1 holds 2 000 USD (19.4175 units at close 103), filled at the close of the change bar; weights 30 and up are refused
 * `REJECT_INSUFFICIENT_MARGIN` on every bar with flat equity; the shipped 1.0.0 template (fixed 1 000) is refused on all 504 exposed
 * bars, the weight template on none (receipt `a3/C_logs/item4_f10_probes.log`). Engine source read: `quantbt/sizing/modes.py`
 * `scale_signal_notional`, `quantbt/core/vectorized.py` `REJECT_INSUFFICIENT_MARGIN`. No engine or adapter semantics change.
 */
export const IMPORTED_RUNTIME_PACK_SOURCE_V120: SkillPackSource = Object.freeze<SkillPackSource>({
  ...IMPORTED_RUNTIME_PACK_SOURCE_V110,
  version: "1.2.0",
  applies_to: { task_kinds: ["AUTHORING"], route: "IMPORTED_SIGNAL_NOTIONAL_V1", condition: "ALWAYS" },
  source_basis: [...IMPORTED_RUNTIME_PACK_SOURCE_V110.source_basis, "A3-C F10 known-input probes on the installed QuantBT 1.1.1 (sizing/modes.py, core/vectorized.py)"],
  forbidden_claims: [...IMPORTED_RUNTIME_PACK_SOURCE_V110.forbidden_claims, "a run with flat equity had no signal, when its orders may have been refused for margin"],
  body: [
    ...IMPORTED_RUNTIME_PACK_SOURCE_V110.body.slice(0, -2),
    "Timing: the entrypoint is called once per bar after that bar closed; a change of signal_notional is filled at that bar's close and held until the next change.",
    "Unit: signal_notional is a weight, not a currency amount: the engine holds weight × alloc_per_trade (2 000 USD) of notional, sized once per change"
      + " at that bar's close, on a 20 000 USD account at leverage 3, fee 5 bp per side, no funding. A weight of 1 is 2 000 USD; -1 is the same short.",
    "Refusal: an order of 60 000 USD of notional or more (initial capital × leverage; a weight of 30 or more) is refused for margin, on every bar it is asked;"
      + " a run whose orders are all refused completes with flat equity. That is a sizing refusal, not an absence of signal: say so, and size the weight down.",
    IMPORTED_RUNTIME_PACK_SOURCE_V110.body[IMPORTED_RUNTIME_PACK_SOURCE_V110.body.length - 1]!,
  ],
  changelog: [...IMPORTED_RUNTIME_PACK_SOURCE_V110.changelog,
    { version: "1.2.0", note: "A3-C (F10a/F10b): the measured unit (weight × alloc_per_trade), fill timing and margin refusal of the route." }],
});

/**
 * S12-P2B: `skill:readout_reviewer:1.0.0` exactly as S7-B2 published it (same text, same digest), kept registered and never
 * selected, so a plan recorded before the 1.1.0 bump still resolves by ref + digest (the S11-K4 precedent).
 */
export const READOUT_REVIEWER_V100_RETIRED: SkillPackSource = Object.freeze<SkillPackSource>({
  name: "readout_reviewer",
  version: "1.0.0",
  applies_to: { task_kinds: [], route: null, condition: "NOT_AUTO_SELECTED" },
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
});
