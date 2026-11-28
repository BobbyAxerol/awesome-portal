/**
 * AI Native policy v0: permission by effect class, not by screen
 * (01_IA §18.1, handoff §8.2), the ANX-01 tool catalog (plus the NA-05
 * `research.read_evidence` READ tool), and the
 * `available_actions` affordances of a session snapshot (01_IA §17.3).
 *
 * What it never does: it never lets the model grant itself approval,
 * dispatch, export, activation or a write to the workspace; Build mode never
 * applies anything by itself; an interaction answer never widens what the
 * model may call; and an affordance's `enabled` is a hint for the browser,
 * never a licence — every write is re-checked by the service.
 */

import { z } from "zod";

import { toolValidationFeedback } from "./tool-validation-feedback";

import type {
  AiNativeActionAffordance,
  AiNativeActionReasonCode,
  AiNativeContextComponentKey,
  AiNativeSessionMode,
  AiNativeTaskState,
} from "../session.contract";
import type { AiNativeSendAction } from "../session.contract"; // S10-C1 (BR-94)
import { AI_NATIVE_CONTEXT_COMPONENT_KEYS, AiNativeEvidenceRunIdSchema } from "../session.contract";
import {
  ListRunsArgumentsSchema,
  ReadAlphaArgumentsSchema,
  ReadCapabilitiesArgumentsSchema,
  ReadEvidenceBundleArgumentsSchema,
  ReadRunSpecArgumentsSchema,
  ReadSplitArgumentsSchema,
} from "./read-tools-1.args";
import {
  ReadCompareArgumentsSchema,
  ReadFreezeArgumentsSchema,
  ReadLineageArgumentsSchema,
  ReadReleaseCandidateArgumentsSchema,
  ReadReplayArgumentsSchema,
  ReadReportArgumentsSchema,
  ReadSearchArgumentsSchema,
  ReadSeriesArgumentsSchema,
  SearchLexicalArgumentsSchema,
} from "./read-tools-2.args";
import {
  AnalysisExecuteArgumentsSchema,
  MarketFindEpisodesArgumentsSchema,
  MarketReadBarsArgumentsSchema,
  MarketResolveContextArgumentsSchema,
} from "../analysis/analysis.tools.args";
import { DraftProposeChangeArgumentsSchema, DraftReadArgumentsSchema } from "../drafts/drafts.tools.args";
import { AuthoringReadValidationArgumentsSchema, PreviewRequestArgumentsSchema } from "../authoring/authoring.tools.args";
// S5-B1 (DX-153): experiment tool argument schemas.
import { ExperimentsPrepareArgumentsSchema, ExperimentsReadArgumentsSchema } from "../experiments/experiments.tools.args";
// S6-B1 (DX-185): steer / review remaining tool argument schemas.
import { ExperimentsReviewRemainingArgumentsSchema, ExperimentsSteerArgumentsSchema } from "../experiments/experiments.tools.args";
// S7-B1 (DX-204, DX-206)
import {
  DecisionsProposeArgumentsSchema,
  ObservationsProposeArgumentsSchema,
  ProfilesReadArgumentsSchema,
  ReadoutsReadArgumentsSchema,
  ReviewsSubmitArgumentsSchema,
} from "../memory/memory.tools.args";
import type { TaskKind } from "../session.store";
import { ReadRunProgressArgumentsSchema } from "./read-tools-3.args"; // S10-C1 (BR-27)
import { ResearchDiagnoseArgumentsSchema } from "./diagnose.args"; // S11-K1 (A: §4.2, R1)
import { ReadAlphaSourceArgumentsSchema } from "./read-alpha-source.args"; // A3 U-R3 (BR-11)
import { REPORT_READ_HAS_SIDE_EFFECT_MESSAGE, sideEffectReadOffered, sideEffectReadRefused } from "./side-effect-reads"; // S11-K2 (A: 7.3c)

/** 01_IA §18.1 effect classes (the public contract carries the ANX-01 subset). */
export type PolicyEffectClass =
  | "CHAT"
  | "READ_AUTHORIZED"
  | "CONTEXT_ONLY"
  | "TASK_CONTROL"
  | "ANALYZE_BOUNDED"
  | "PREVIEW_CANDIDATE"
  | "PROPOSE_CHANGE"
  | "APPLY_WORKSPACE"
  | "REGISTER_DRAFT"
  | "PREPARE_EXPERIMENT"
  | "APPROVE_DISPATCH"
  /* S6-B1 (DX-185): cancel a linked run — a person only, never self-granted. */
  | "RUN_CONTROL"
  | "ACCEPT_DECISION"
  | "EXPORT_NEW_PROVIDER"
  | "ACTIVATE_PUBLISH_BROKER_WRITE";

export type PolicyVerdict = { allowed: true } | { allowed: false; reason_code: string };

const ALLOW: PolicyVerdict = { allowed: true };
const deny = (reason_code: string): PolicyVerdict => ({ allowed: false, reason_code });

/**
 * What the model may invoke as a tool in each mode. Rows marked user-only are
 * Portal actions of a person (an explicit click with its own receipt); the
 * model never reaches them through a tool call.
 */
const MODEL_MATRIX: Record<PolicyEffectClass, Record<AiNativeSessionMode, PolicyVerdict>> = {
  CHAT: { ASK: ALLOW, BUILD: ALLOW },
  READ_AUTHORIZED: { ASK: ALLOW, BUILD: ALLOW },
  CONTEXT_ONLY: { ASK: ALLOW, BUILD: ALLOW },
  TASK_CONTROL: { ASK: deny("USER_ACTION_ONLY"), BUILD: deny("USER_ACTION_ONLY") },
  ANALYZE_BOUNDED: { ASK: ALLOW, BUILD: ALLOW },
  PREVIEW_CANDIDATE: { ASK: deny("BUILD_MODE_REQUIRED"), BUILD: ALLOW },
  PROPOSE_CHANGE: { ASK: ALLOW, BUILD: ALLOW },
  APPLY_WORKSPACE: { ASK: deny("USER_ACTION_ONLY"), BUILD: deny("USER_ACTION_ONLY") },
  REGISTER_DRAFT: { ASK: deny("USER_ACTION_ONLY"), BUILD: deny("USER_ACTION_ONLY") },
  PREPARE_EXPERIMENT: { ASK: ALLOW, BUILD: ALLOW },
  APPROVE_DISPATCH: { ASK: deny("NEVER_SELF_GRANTED"), BUILD: deny("NEVER_SELF_GRANTED") },
  // S6-B1 (DX-185)
  RUN_CONTROL: { ASK: deny("NEVER_SELF_GRANTED"), BUILD: deny("NEVER_SELF_GRANTED") },
  ACCEPT_DECISION: { ASK: deny("USER_ACTION_ONLY"), BUILD: deny("USER_ACTION_ONLY") },
  EXPORT_NEW_PROVIDER: { ASK: deny("NEVER_AUTOMATIC"), BUILD: deny("NEVER_AUTOMATIC") },
  ACTIVATE_PUBLISH_BROKER_WRITE: { ASK: deny("NOT_IN_AGENT_CATALOG"), BUILD: deny("NOT_IN_AGENT_CATALOG") },
};

export function modelMayInvoke(effect: PolicyEffectClass, mode: AiNativeSessionMode): PolicyVerdict {
  return MODEL_MATRIX[effect][mode];
}

// ------------------------------------------------------------------ catalog

export interface ToolDefinition<A extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  /* S3-B1: ANALYZE_BOUNDED added for analysis.execute and market.find_episodes (DX-91). */
  /* S4-B1 (DX-126): PREVIEW_CANDIDATE (preview.request, S4-B2) and PROPOSE_CHANGE (draft.propose_change). */
  /* S5-B1 (DX-153): PREPARE_EXPERIMENT (experiments.prepare, DRAFT plan only); APPROVE_DISPATCH is never a tool. */
  effect_class: Extract<PolicyEffectClass, "READ_AUTHORIZED" | "ANALYZE_BOUNDED" | "PREVIEW_CANDIDATE" | "PROPOSE_CHANGE" | "PREPARE_EXPERIMENT">;
  /**
   * S4-B1 (DX-126, Q-07): modes this tool is offered and dispatched in, on top
   * of the effect-class matrix (absent = every mode the matrix allows). A tool
   * outside its modes is refused `BUILD_MODE_REQUIRED` before anything runs.
   */
  modes?: readonly AiNativeSessionMode[];
  /**
   * S7-B1 (DX-204): task kinds this tool is offered in (absent = every kind).
   * `toolsForMode` leaves such a tool out unless the caller names one of the
   * kinds; the executor refuses it in any other task.
   */
  task_kinds?: readonly TaskKind[];
  arguments: A;
  arguments_schema_ref: string;
  /** The `tool.call.requested` summary the reader sees; never echoes arguments. */
  request_summary: string;
}

const ReadSessionContextArgumentsSchema = z.object({
  components: z.array(z.enum(AI_NATIVE_CONTEXT_COMPONENT_KEYS)).min(1).max(10).optional(),
}).strict();

export type ReadSessionContextArguments = { components?: AiNativeContextComponentKey[] };

/**
 * Sections of one Evidence Hub read the model may ask for (NA-05). S2 appends
 * the C06 `metrics`, the registry v3 `oos_performance` and `claims`.
 */
export const READ_EVIDENCE_SECTIONS = ["core", "availability", "summary", "metrics", "claims", "oos_performance"] as const;
export type ReadEvidenceSection = (typeof READ_EVIDENCE_SECTIONS)[number];

/**
 * `ai_native.tool.read_evidence.args.v1`: one run id, never a path, a
 * workspace or an actor (the gateway supplies both from the session). The
 * executor reads it only when it equals a pinned `RUN` ref of the session.
 */
const ReadEvidenceArgumentsSchema = z.object({
  run_id: AiNativeEvidenceRunIdSchema,
  sections: z.array(z.enum(READ_EVIDENCE_SECTIONS)).min(1).max(READ_EVIDENCE_SECTIONS.length)
    .refine((items) => new Set(items).size === items.length, "sections must be distinct")
    .optional(),
}).strict();

export type ReadEvidenceArguments = { run_id: string; sections?: ReadEvidenceSection[] };

/** ANX-01 READ tools; later phases append through this table only (NA-05 adds `research.read_evidence`). */
export const AI_NATIVE_TOOL_CATALOG: readonly ToolDefinition[] = Object.freeze([
  {
    name: "research.read_session_context",
    effect_class: "READ_AUTHORIZED",
    arguments: ReadSessionContextArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.read_session_context.args.v1",
    request_summary: "Read the session context",
  },
  {
    name: "research.read_evidence",
    effect_class: "READ_AUTHORIZED",
    arguments: ReadEvidenceArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.read_evidence.args.v1",
    request_summary: "Read the evidence of a pinned run",
  },
  // S2-B1 (ANX-02, V11 §12 groups 1-6): one tool per read surface (DX-69); executors in read-tools-1.ts.
  {
    name: "research.read_alpha",
    effect_class: "READ_AUTHORIZED",
    arguments: ReadAlphaArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.read_alpha.args.v1",
    request_summary: "Read the registry versions of a pinned alpha; source text is not readable",
  },
  {
    name: "research.read_capabilities",
    effect_class: "READ_AUTHORIZED",
    arguments: ReadCapabilitiesArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.read_capabilities.args.v1",
    request_summary: "Read the Research journey of this workspace; the engine atlas is not read",
  },
  {
    name: "research.read_run_spec",
    effect_class: "READ_AUTHORIZED",
    arguments: ReadRunSpecArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.read_run_spec.args.v1",
    request_summary: "Read the requested spec of a pinned run; live progress is not read",
  },
  {
    name: "research.list_runs",
    effect_class: "READ_AUTHORIZED",
    arguments: ListRunsArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.list_runs.args.v1",
    request_summary: "List one page of the Run Library; one page is not all runs",
  },
  {
    name: "research.read_evidence_bundle",
    effect_class: "READ_AUTHORIZED",
    arguments: ReadEvidenceBundleArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.read_evidence_bundle.args.v1",
    request_summary: "Read the evidence of a pinned run in one lane; series values are not inlined",
  },
  {
    name: "research.read_split",
    effect_class: "READ_AUTHORIZED",
    arguments: ReadSplitArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.read_split.args.v1",
    request_summary: "Read the split of a pinned run in one lane",
  },
  // S2-B2 rows below this line.
  // S2-B2 (ANX-02, V11 §12 groups 7-12 + lexical discovery, DX-69/DX-71); executors in read-tools-2.ts.
  {
    name: "research.read_search",
    effect_class: "READ_AUTHORIZED",
    arguments: ReadSearchArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.read_search.args.v1",
    request_summary: "Read one page of search trials of a pinned run in one lane; one page is not the whole ledger",
  },
  {
    name: "research.read_freeze",
    effect_class: "READ_AUTHORIZED",
    arguments: ReadFreezeArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.read_freeze.args.v1",
    request_summary: "Read the frozen selection of a pinned run in one lane; bytes are not re-verified",
  },
  {
    name: "research.read_replay",
    effect_class: "READ_AUTHORIZED",
    arguments: ReadReplayArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.read_replay.args.v1",
    request_summary: "Read one window of one replay view of a pinned run; transitions are not fills",
  },
  {
    name: "research.read_series",
    effect_class: "READ_AUTHORIZED",
    arguments: ReadSeriesArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.read_series.args.v1",
    request_summary: "Read one page of points of one series of a pinned run; sampled series stay sampled",
  },
  {
    name: "research.read_compare",
    effect_class: "READ_AUTHORIZED",
    arguments: ReadCompareArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.read_compare.args.v1",
    request_summary: "Read one compare mode of a pinned alpha; a pair needs both runs pinned",
  },
  {
    name: "research.read_lineage",
    effect_class: "READ_AUTHORIZED",
    arguments: ReadLineageArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.read_lineage.args.v1",
    request_summary: "Read one page of attempt lineage of a pinned alpha, newest first; one page is not all attempts",
  },
  {
    name: "research.read_report",
    effect_class: "READ_AUTHORIZED",
    arguments: ReadReportArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.read_report.args.v1",
    request_summary: "Read the stored report of a pinned run or its typed absence with the action that builds one; nothing is built, repaired or exported (A3 U-R2; DX-77)",
  },
  {
    name: "research.read_release_candidate",
    effect_class: "READ_AUTHORIZED",
    arguments: ReadReleaseCandidateArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.read_release_candidate.args.v1",
    request_summary: "Read the release candidate composition or sealed pack of a pinned run; nothing is sealed",
  },
  {
    name: "research.search_lexical",
    effect_class: "READ_AUTHORIZED",
    arguments: SearchLexicalArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.search_lexical.args.v1",
    request_summary: "Search identifiers of this workspace by token prefix, the parts of a hyphenated id included (at most 50 hits); not a semantic search",
  },
  // S3-B1 (ANX-03, DX-91…DX-97): market context reads and bounded analyses; executors in analysis/analysis.tools.ts.
  {
    name: "market.resolve_context",
    effect_class: "READ_AUTHORIZED",
    arguments: MarketResolveContextArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.market_resolve_context.args.v1",
    request_summary: "Resolve a market context (symbol, timeframe, UTC range); the user pins it before it is read",
  },
  {
    name: "market.read_bars",
    effect_class: "READ_AUTHORIZED",
    arguments: MarketReadBarsArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.market_read_bars.args.v1",
    request_summary: "Read one bounded page of bars of a pinned market context; values verbatim",
  },
  {
    name: "market.find_episodes",
    effect_class: "ANALYZE_BOUNDED",
    arguments: MarketFindEpisodesArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.market_find_episodes.args.v1",
    request_summary: "Scan a pinned market context for episodes (at most 8 192 bars); counts toward the analysis allowance",
  },
  {
    name: "analysis.execute",
    effect_class: "ANALYZE_BOUNDED",
    arguments: AnalysisExecuteArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.analysis_execute.args.v1",
    request_summary: "Run one declared bounded analysis; counts toward the analysis allowance; never arbitrary code",
  },
  // S4-B1 (ANX-04, DX-126): workspace drafts; executors in drafts/drafts.tools.ts. S4-B2 rows below the B1 block.
  {
    name: "draft.read",
    effect_class: "READ_AUTHORIZED",
    arguments: DraftReadArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.draft_read.args.v1",
    request_summary: "Read numbered lines of one revision of a pinned draft; one page is not the whole file",
  },
  {
    name: "draft.propose_change",
    effect_class: "PROPOSE_CHANGE",
    modes: ["BUILD"],
    arguments: DraftProposeChangeArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.draft_propose_change.args.v1",
    request_summary: "Propose line edits on the exact base revision of a pinned draft (Build only); nothing is applied until the user applies it",
  },
  // S4-B2 rows below this line.
  // S4-B2 (ANX-04, DX-122, DX-124, DX-126): preview and Check candidate reads; executors in authoring/authoring.tools.ts.
  {
    name: "preview.request",
    effect_class: "PREVIEW_CANDIDATE",
    modes: ["BUILD"],
    arguments: PreviewRequestArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.preview_request.args.v1",
    request_summary: "Preview indicator values of a pinned draft on a pinned market window (Build only); a preview is not a QuantBT result",
  },
  {
    name: "authoring.read_validation",
    effect_class: "READ_AUTHORIZED",
    arguments: AuthoringReadValidationArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.authoring_read_validation.args.v1",
    request_summary: "Read the Check candidate record of a pinned draft's bytes; nothing is checked or registered",
  },
  // S5-B1 (ANX-05, DX-153): experiments; executors in experiments/experiments.tools.ts. Compile, approve,
  // reconcile and retry are Portal actions of the user and are never in this catalog (HF-V1-09).
  {
    name: "experiments.prepare",
    effect_class: "PREPARE_EXPERIMENT",
    arguments: ExperimentsPrepareArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.experiments_prepare.args.v1",
    request_summary: "Prepare a DRAFT plan of one QuantBT probe on a pinned alpha or draft; nothing is compiled, approved or run",
  },
  {
    name: "experiments.read",
    effect_class: "READ_AUTHORIZED",
    arguments: ExperimentsReadArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.experiments_read.args.v1",
    request_summary: "Read the plan, approval and command facts of a pinned experiment; a plan is not a run",
  },
  // S6-B1 (ANX-06, DX-185): DRAFT revisions only; approve, dispatch_remaining, pause / resume, approvals.revoke,
  // research.cancel_run, reconcile and retry are Portal actions of the user and are never in this catalog (HF-V1-09).
  {
    name: "experiments.steer",
    effect_class: "PREPARE_EXPERIMENT",
    arguments: ExperimentsSteerArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.experiments_steer.args.v1",
    request_summary: "Prepare a DRAFT steer of a pinned batch experiment's plan; nothing is compiled, approved or run",
  },
  {
    name: "experiments.review_remaining",
    effect_class: "PREPARE_EXPERIMENT",
    arguments: ExperimentsReviewRemainingArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.experiments_review_remaining.args.v1",
    request_summary: "Prepare a DRAFT remaining plan of a pinned batch experiment; carried nodes keep their commands, nothing is approved or run",
  },
  // S7-B1 (ANX-07, DX-204, DX-206): agent memory; executors in memory/memory.tools.ts. Accept, reject, retract,
  // reviews.request, observations.create, decisions.create and capsules.prepare_export are the user's acts and are never
  // in this catalog (HF-V1-09).
  {
    name: "reviews.submit",
    effect_class: "PROPOSE_CHANGE",
    task_kinds: ["REVIEW"],
    arguments: ReviewsSubmitArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.reviews_submit.args.v1",
    request_summary: "Submit this review's findings as proposals after deterministic source checks; prose is stored as not machine-checked",
  },
  {
    name: "observations.propose",
    effect_class: "PROPOSE_CHANGE",
    arguments: ObservationsProposeArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.observations_propose.args.v1",
    request_summary: "Propose one observation about a pinned alpha; present values are checked against the Evidence Hub, nothing is recorded until the user acts",
  },
  {
    name: "decisions.propose",
    effect_class: "PROPOSE_CHANGE",
    arguments: DecisionsProposeArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.decisions_propose.args.v1",
    request_summary: "Propose one decision about a pinned alpha; only the user accepts or rejects it",
  },
  {
    name: "profiles.read",
    effect_class: "READ_AUTHORIZED",
    arguments: ProfilesReadArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.profiles_read.args.v1",
    request_summary: "Read the research profile of a pinned alpha; retracted records are tombstones",
  },
  {
    name: "readouts.read",
    effect_class: "READ_AUTHORIZED",
    arguments: ReadoutsReadArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.readouts_read.args.v1",
    request_summary: "Read the deterministic readout of a pinned experiment or run of this session; nothing upstream is read",
  },
  // S10-C1 (BR-27): offered to context v1 task subsets only (`task_kinds` keeps it out of every ANX-01 compile; TOOL_FLAGS needs CONTEXT_V1).
  {
    name: "research.read_run_progress",
    effect_class: "READ_AUTHORIZED",
    task_kinds: ["CHAT", "ANALYSIS", "AUTHORING", "EXPERIMENT"],
    arguments: ReadRunProgressArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.read_run_progress.args.v1",
    request_summary: "Read the console lines or the Run Library sparkline of a pinned run; live progress state is not read",
  },
  // S11-K1 (A: §4.2, R1): the research reasoning pipeline as a read; offered to context v1 ANALYSIS / EXPERIMENT / REVIEW subsets only.
  {
    name: "research.diagnose",
    effect_class: "READ_AUTHORIZED",
    task_kinds: ["ANALYSIS", "EXPERIMENT", "REVIEW"],
    arguments: ResearchDiagnoseArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.research_diagnose.args.v1",
    request_summary: "Plan one diagnostic question about a pinned alpha: scope, retrieval steps with failed and rejected runs, comparability and the stored hypotheses' evidence; nothing is recorded or run",
  },
  // A3 U-R3 (BR-11): the registered bytes of a pinned version, also one registered outside AI Native; context v1 subsets only (TOOL_FLAGS).
  {
    name: "research.read_alpha_source",
    effect_class: "READ_AUTHORIZED",
    task_kinds: ["CHAT", "ANALYSIS", "AUTHORING", "EXPERIMENT"],
    arguments: ReadAlphaSourceArgumentsSchema,
    arguments_schema_ref: "ai_native.tool.read_alpha_source.args.v1",
    request_summary: "Read numbered lines of the registered source of a pinned alpha version with its digest and provenance; registered bytes are never changed",
  },
]);

export type ToolCheck =
  | { ok: true; tool: ToolDefinition; arguments: Record<string, unknown> }
  | { ok: false; outcome: "DENIED" | "FAILED"; failure_code: string; message_safe: string;
      /** A3 (W2E §6): the catalog tool a call named whose arguments failed, so the subset check can still refuse it first. */
      tool_name?: string };

/**
 * Gate of every model tool call before anything runs: complete arguments
 * only (HF-V1-06), catalog membership, effect class allowed for the task's
 * mode, and a strict argument schema. A refusal is never dispatched.
 */
export function checkToolCall(
  call: { name: unknown; arguments: unknown; arguments_complete: unknown },
  mode: AiNativeSessionMode,
  /* S11-B2 (F14-02): the attempt's task kind; the gateway always passes it (null = unknown, refused for a kind-scoped tool), undefined = no kind check. */
  taskKind?: TaskKind | null,
): ToolCheck {
  if (call.arguments_complete !== true || call.arguments === null || typeof call.arguments !== "object" || Array.isArray(call.arguments)) {
    return { ok: false, outcome: "FAILED", failure_code: "TOOL_ARGUMENTS_INCOMPLETE", message_safe: "Tool arguments were incomplete; nothing was dispatched." };
  }
  const tool = AI_NATIVE_TOOL_CATALOG.find((entry) => entry.name === call.name);
  if (!tool) {
    return { ok: false, outcome: "DENIED", failure_code: "TOOL_NOT_IN_CATALOG", message_safe: "This tool is not available in this phase; nothing was dispatched." };
  }
  const verdict = modelMayInvoke(tool.effect_class, mode);
  if (!verdict.allowed) {
    return { ok: false, outcome: "DENIED", failure_code: verdict.reason_code, message_safe: "This tool is not allowed in the current mode; nothing was dispatched." };
  }
  // S4-B1 (Q-07): a tool-level mode restriction on top of the matrix (`draft.propose_change` is Build only: Ask never edits).
  if (tool.modes !== undefined && !tool.modes.includes(mode)) {
    return { ok: false, outcome: "DENIED", failure_code: "BUILD_MODE_REQUIRED", message_safe: "This tool works in Build mode only; nothing was dispatched." };
  }
  // S11-B2 (F14-02): a tool's task kinds hold on every attempt, a v0 attempt without a recorded subset included.
  if (taskKind !== undefined && tool.task_kinds !== undefined && (taskKind === null || !tool.task_kinds.includes(taskKind))) {
    return { ok: false, outcome: "DENIED", failure_code: "TOOL_NOT_IN_TASK_KIND", message_safe: "This tool is not offered in this kind of task; nothing was dispatched." };
  }
  const parsed = tool.arguments.safeParse(call.arguments);
  if (!parsed.success) {
    return { ok: false, outcome: "FAILED", failure_code: "TOOL_ARGUMENTS_INVALID", message_safe: toolValidationFeedback(tool.arguments, parsed.error),
      tool_name: tool.name };
  }
  return { ok: true, tool, arguments: parsed.data as Record<string, unknown> };
}

/**
 * The tool subset offered to the model for a mode (stable order for the context plan). S11-K1: this is the ANX-01
 * catalog, so it never holds a context-v1-only tool (`withoutContextV1Only`); the v1 task subsets start from
 * `catalogForMode`.
 */
export function toolsForMode(mode: AiNativeSessionMode, /* S7-B1 (DX-204) */ taskKind: TaskKind | null = null): ToolDefinition[] {
  return withoutContextV1Only(catalogForMode(mode, taskKind)); // S11-K1
}

/** S11-K1: catalog ∩ mode matrix ∩ tool modes ∩ tool task kinds (the S7-B1 `toolsForMode` body), context-v1-only tools included. */
export function catalogForMode(mode: AiNativeSessionMode, taskKind: TaskKind | null): ToolDefinition[] {
  return AI_NATIVE_TOOL_CATALOG.filter((tool) => modelMayInvoke(tool.effect_class, mode).allowed && (tool.modes === undefined || tool.modes.includes(mode))
    && (tool.task_kinds === undefined || (taskKind !== null && tool.task_kinds.includes(taskKind))));
}

// ------------------------------------------------------------ S7-B2 (DX-215) task tool subsets

/** The feature flags a tool subset reads (BR-41); an absent key reads as off, like the executors' own checks. */
export type ToolSubsetFlags = Partial<Record<
  | "FEATURE_AI_NATIVE_ANALYSIS" | "FEATURE_AI_NATIVE_DRAFTS" | "FEATURE_AI_NATIVE_PREVIEW" | "FEATURE_AI_NATIVE_AUTHORING"
  | "FEATURE_AI_NATIVE_EXPERIMENTS" | "FEATURE_AI_NATIVE_BATCH" | "FEATURE_AI_NATIVE_READOUT" | "FEATURE_AI_NATIVE_REVIEWS"
  | /* S10-C1 (BR-27) */ "FEATURE_AI_NATIVE_CONTEXT_V1", string>>;

type SubsetFlag = keyof ToolSubsetFlags;

/** DX-215 / BR-41: the flags each flagged tool needs (the same flags its executor refuses typed without). Unlisted tools need none. */
const TOOL_FLAGS: Readonly<Record<string, readonly SubsetFlag[]>> = Object.freeze({
  "market.resolve_context": ["FEATURE_AI_NATIVE_ANALYSIS"],
  "market.read_bars": ["FEATURE_AI_NATIVE_ANALYSIS"],
  "market.find_episodes": ["FEATURE_AI_NATIVE_ANALYSIS"],
  "analysis.execute": ["FEATURE_AI_NATIVE_ANALYSIS"],
  "draft.read": ["FEATURE_AI_NATIVE_DRAFTS"],
  "draft.propose_change": ["FEATURE_AI_NATIVE_DRAFTS"],
  "preview.request": ["FEATURE_AI_NATIVE_DRAFTS", "FEATURE_AI_NATIVE_PREVIEW"],
  "authoring.read_validation": ["FEATURE_AI_NATIVE_DRAFTS", "FEATURE_AI_NATIVE_AUTHORING"],
  "experiments.prepare": ["FEATURE_AI_NATIVE_EXPERIMENTS"],
  "experiments.read": ["FEATURE_AI_NATIVE_EXPERIMENTS"],
  "experiments.steer": ["FEATURE_AI_NATIVE_EXPERIMENTS", "FEATURE_AI_NATIVE_BATCH"],
  "experiments.review_remaining": ["FEATURE_AI_NATIVE_EXPERIMENTS", "FEATURE_AI_NATIVE_BATCH"],
  "reviews.submit": ["FEATURE_AI_NATIVE_READOUT", "FEATURE_AI_NATIVE_REVIEWS"],
  "observations.propose": ["FEATURE_AI_NATIVE_READOUT"],
  "decisions.propose": ["FEATURE_AI_NATIVE_READOUT"],
  "profiles.read": ["FEATURE_AI_NATIVE_READOUT"],
  "readouts.read": ["FEATURE_AI_NATIVE_READOUT"],
  "research.read_run_progress": ["FEATURE_AI_NATIVE_CONTEXT_V1"], // S10-C1 (BR-27)
  "research.diagnose": ["FEATURE_AI_NATIVE_CONTEXT_V1", "FEATURE_AI_NATIVE_READOUT"], // S11-K1 (R1): the profile and readout it reads need the readout flag
  "research.read_alpha_source": ["FEATURE_AI_NATIVE_CONTEXT_V1"], // A3 U-R3 (BR-11): never in an ANX-01 compile
});

const RESEARCH_READS = [
  "research.read_session_context", "research.read_evidence", "research.read_alpha", "research.read_capabilities", "research.read_run_spec",
  "research.list_runs", "research.read_evidence_bundle", "research.read_split", "research.read_search", "research.read_freeze",
  "research.read_replay", "research.read_series", "research.read_compare", "research.read_lineage", "research.read_report",
  "research.read_release_candidate", "research.search_lexical",
  /* S10-C1 (BR-27) */ "research.read_run_progress",
  /* S11-K1 (R1): offered by task_kinds to ANALYSIS / EXPERIMENT only among these kinds */ "research.diagnose",
  /* A3 U-R3 (BR-11) */ "research.read_alpha_source",
] as const;
const MEMORY_READS_AND_PROPOSALS = ["profiles.read", "readouts.read", "observations.propose", "decisions.propose"] as const;

/**
 * DX-215 task allowlists. CHAT is the ANX-01…S6 conversation, so it keeps
 * every catalog tool a chat could reach (a REVIEW-only tool stays out through
 * `task_kinds`); REVIEW is DX-203's scope-only subset exactly; the other kinds
 * take the reads plus their own family. `ALL` = no allowlist beyond the catalog.
 */
const TASK_ALLOWLIST: Readonly<Record<TaskKind, "ALL" | readonly string[]>> = Object.freeze({
  CHAT: "ALL",
  ANALYSIS: [...RESEARCH_READS, ...MEMORY_READS_AND_PROPOSALS, "market.resolve_context", "market.read_bars", "market.find_episodes", "analysis.execute"],
  AUTHORING: [...RESEARCH_READS, ...MEMORY_READS_AND_PROPOSALS, "market.resolve_context", "market.read_bars", "draft.read", "draft.propose_change",
    "preview.request", "authoring.read_validation"],
  EXPERIMENT: [...RESEARCH_READS, ...MEMORY_READS_AND_PROPOSALS, "draft.read", "experiments.prepare", "experiments.read", "experiments.steer",
    "experiments.review_remaining"],
  REVIEW: ["readouts.read", "profiles.read", "research.read_evidence", "research.read_run_spec", "research.read_compare", "experiments.read", "reviews.submit",
    /* S11-K1 (R1): scope-only like the rest (pinned alpha, profile and readout of this session) */ "research.diagnose"],
});

function flagsOn(tool: ToolDefinition, flags: ToolSubsetFlags): boolean {
  return (TOOL_FLAGS[tool.name] ?? []).every((flag) => flags[flag] === "true");
}

/**
 * DX-215: catalog ∩ mode matrix ∩ task-kind allowlist ∩ enabled flags, in
 * catalog order. `toolsForMode` stays for ANX-01 callers and plans compiled
 * with the flag off.
 */
export function toolsForTask(kind: TaskKind, mode: AiNativeSessionMode, flags: ToolSubsetFlags): ToolDefinition[] {
  const allow = TASK_ALLOWLIST[kind];
  return catalogForMode(mode, kind).filter((tool) => (allow === "ALL" || allow.includes(tool.name)) && flagsOn(tool, flags) // S11-K1: from the full catalog
    && /* S11-K2 (A: 7.3c, BR-21) */ sideEffectReadOffered(tool.name, flags as Readonly<Record<string, unknown>>));
}

/** `tool_catalog:<kind>:<digest16>` (DX-215; `:` instead of `@`, which neither the bridge ref pattern nor `AiNativeRefSchema` admits). */
export function toolSubsetRef(kind: TaskKind, toolsBlockDigest: string): string {
  return `tool_catalog:${kind.toLowerCase()}:${toolsBlockDigest.replace(/^sha256:/, "").slice(0, 16)}`;
}

/** The tool names a v1 attempt recorded in its context plan, or null for a plan compiled without a subset (ANX-01). */
export function recordedToolSubset(contextPlan: unknown): readonly string[] | null {
  const subset = (contextPlan as { tool_subset?: { names?: unknown } } | null)?.tool_subset;
  return Array.isArray(subset?.names) && subset.names.every((name) => typeof name === "string") ? subset.names as string[] : null;
}

/**
 * DX-215 gateway hook: a tool that passed `checkToolCall` but is outside the
 * attempt's recorded subset is refused DENIED `TOOL_NOT_IN_TASK_SUBSET`
 * (nothing dispatched). A plan without a recorded subset keeps the ANX-01 check.
 */
export function checkAttemptSubset(check: ToolCheck, contextPlan: unknown): ToolCheck {
  // A3 (W2E §6): a tool outside the subset is DENIED before its arguments are judged; other refusals stand as they are.
  const name = check.ok ? check.tool.name : check.tool_name;
  if (name === undefined) return check;
  const names = recordedToolSubset(contextPlan);
  if (names === null || names.includes(name)) return check;
  return { ok: false, outcome: "DENIED", failure_code: "TOOL_NOT_IN_TASK_SUBSET", message_safe: "This tool is not offered in this task; nothing was dispatched." };
}

// ------------------------------------------------------------ S11-B2 (F14-02, F6-06 / BR-41) config-aware catalog and gate

/**
 * F14-02: the gateway's flag gate on every attempt (v0 included): a tool
 * whose flags (TOOL_FLAGS, the flags its executor refuses typed without) are
 * not all on is refused DENIED `TOOL_NOT_ENABLED` before anything runs.
 * `null` flags = a wiring without config (old harnesses): no gate here, the
 * executor's typed refusal stays the guard.
 */
export function checkToolFlags(check: ToolCheck, flags: ToolSubsetFlags | null): ToolCheck {
  if (!check.ok || flags === null || flagsOn(check.tool, flags)) return check;
  return { ok: false, outcome: "DENIED", failure_code: "TOOL_NOT_ENABLED", message_safe: "This tool is not enabled in this deployment; nothing was dispatched." };
}

/** F6-06 / BR-41: the ANX-01 tools a deployment flag removes from the offered catalog (the four analysis tools). */
const ANX01_CONFIG_TOOLS: Readonly<Record<string, SubsetFlag>> = Object.freeze({
  "market.resolve_context": "FEATURE_AI_NATIVE_ANALYSIS",
  "market.read_bars": "FEATURE_AI_NATIVE_ANALYSIS",
  "market.find_episodes": "FEATURE_AI_NATIVE_ANALYSIS",
  "analysis.execute": "FEATURE_AI_NATIVE_ANALYSIS",
});

/**
 * F6-06 / BR-41: the catalog an ANX-01 compile offers in this deployment —
 * `toolsForMode` without the four analysis tools while the config says
 * `FEATURE_AI_NATIVE_ANALYSIS` is `"false"` (the parsed config always carries
 * the key). A wiring that does not name the flag keeps the pinned ANX-01 list
 * byte for byte; with the flag on the list is `toolsForMode` exactly. The
 * context v1 planner (`toolsForTask`) drops the same tools, so catalog and
 * planner agree; a call to one is still refused typed (gateway flag gate,
 * then the executor).
 */
export function toolsForConfig(mode: AiNativeSessionMode, flags: Readonly<Record<string, unknown>>, taskKind: TaskKind | null = null): ToolDefinition[] {
  return toolsForMode(mode, taskKind).filter((tool) => {
    const flag = ANX01_CONFIG_TOOLS[tool.name];
    return (flag === undefined || flags[flag] !== "false") && /* S11-K2 (A: 7.3c, BR-21) */ sideEffectReadOffered(tool.name, flags);
  });
}

/** The tool lists an ANX-01 plan may have been compiled with, for the materializer's digest match (S8-B2 `attemptTools`). */
export function anx01ToolCandidates(mode: AiNativeSessionMode, taskKind: TaskKind): ToolDefinition[][] {
  const off = { FEATURE_AI_NATIVE_ANALYSIS: "false" };
  // S11-K2 (A: 7.3c, BR-21): + the lists a REAL-reader deployment compiled before A3 U-R2 (no research.read_report), with and without
  // the analysis tools, so a plan stored then still materializes; since U-R2 such a deployment compiles the lists above.
  const real = [{ FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "false" }, { FEATURE_AI_NATIVE_ANALYSIS: "false", FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "false" }];
  const beforeReadStored = (tools: ToolDefinition[]) => tools.filter((tool) => tool.name !== "research.read_report");
  return [toolsForMode(mode), toolsForMode(mode, taskKind), toolsForConfig(mode, off), toolsForConfig(mode, off, taskKind),
    ...real.flatMap((flags) => [beforeReadStored(toolsForConfig(mode, flags)), beforeReadStored(toolsForConfig(mode, flags, taskKind))])];
}

// ------------------------------------------------------------ S11-K1 (A: §4.2, R1)

/**
 * The tools added for context v1 task subsets only (every flag list naming FEATURE_AI_NATIVE_CONTEXT_V1). The ANX-01
 * catalog (`toolsForMode`, so `toolsForConfig`, the review fallback and the materializer's ANX-01 candidates) leaves
 * them out, so a v0 catalog stays the list it was; `research.read_run_progress` was already out of every v0 compile
 * (null task kind).
 */
export function withoutContextV1Only(tools: readonly ToolDefinition[]): ToolDefinition[] {
  return tools.filter((tool) => !(TOOL_FLAGS[tool.name] ?? []).includes("FEATURE_AI_NATIVE_CONTEXT_V1"));
}

/**
 * Whether a task kind's subset may offer a catalog tool (catalog ∩ task-kind allowlist ∩ the tool's task kinds), the
 * part of DX-215 that does not depend on the deployment flags; `research.diagnose` marks its plan steps with it. The
 * gateway still decides every call (recorded subset, flags, mode).
 */
export function toolOfferedInTask(kind: TaskKind | null, name: string): boolean {
  const tool = AI_NATIVE_TOOL_CATALOG.find((entry) => entry.name === name);
  if (!tool || kind === null) return false;
  const allow = TASK_ALLOWLIST[kind];
  return (allow === "ALL" || allow.includes(name)) && (tool.task_kinds === undefined || tool.task_kinds.includes(kind));
}

// ------------------------------------------------------------ S10-C1 (BR-94) send action → task kind

/**
 * BR-94: the task kind of a send is chosen by this table of the user action
 * (`action_id` of the send request = the affordance the browser used), never
 * by the model. CHAT is the default. A non-CHAT kind needs its family flag
 * (the flags its tools need first) and context v1, the only compile that has
 * kind packs and kind tool subsets; otherwise the send is refused before
 * anything is written.
 */
const SEND_ACTION_KINDS: Readonly<Record<AiNativeSendAction, { kind: TaskKind; flags: readonly string[] }>> = Object.freeze({
  "conversation.send": { kind: "CHAT", flags: [] },
  "analysis.request": { kind: "ANALYSIS", flags: ["FEATURE_AI_NATIVE_CONTEXT_V1", "FEATURE_AI_NATIVE_ANALYSIS"] },
  "authoring.request": { kind: "AUTHORING", flags: ["FEATURE_AI_NATIVE_CONTEXT_V1", "FEATURE_AI_NATIVE_DRAFTS"] },
  "experiment.request": { kind: "EXPERIMENT", flags: ["FEATURE_AI_NATIVE_CONTEXT_V1", "FEATURE_AI_NATIVE_EXPERIMENTS"] },
});

export type SendActionVerdict = { ok: true; kind: TaskKind } | { ok: false; missing: string[] };

/** The task kind of a send action, or the flags that are off (an absent key reads as off, like the executors' own checks). */
export function classifySendAction(action: AiNativeSendAction | undefined, flags: Readonly<Record<string, unknown>>): SendActionVerdict {
  const entry = SEND_ACTION_KINDS[action ?? "conversation.send"];
  const missing = entry.flags.filter((flag) => flags[flag] !== "true");
  return missing.length === 0 ? { ok: true, kind: entry.kind } : { ok: false, missing };
}

// ------------------------------------------------------------ S11-B2 (BR-114) send kinds as affordances

/** The send actions other than the default `conversation.send` (already offered by `availableActions`), in table order. */
export const SEND_KIND_ACTIONS = ["analysis.request", "authoring.request", "experiment.request"] as const satisfies readonly AiNativeSendAction[];

export interface SendKindAffordanceInput {
  contextRevision: number;
  taskState: AiNativeTaskState | null;
}

/**
 * BR-114: each non-CHAT send action as an affordance, so the browser passes
 * `action_id` only when the server offers it. The reason comes from the same
 * table the send re-checks (`classifySendAction`, flags) and the same busy
 * rule as `conversation.send` (`TASK_BUSY`); the actor's permission is the
 * snapshot read itself (owner + membership) and is checked again by the send.
 * `enabled` stays a hint: the send refuses a kind whose flags are off (409
 * `AI_NATIVE_SEND_ACTION_NOT_ENABLED`) and a busy session (409
 * `AI_NATIVE_TASK_BUSY`) before anything is written.
 */
export function sendKindAffordances(input: SendKindAffordanceInput, flags: Readonly<Record<string, unknown>>): AiNativeActionAffordance[] {
  const busy = input.taskState !== null && BUSY.has(input.taskState);
  return SEND_KIND_ACTIONS.map((action) => {
    const verdict = classifySendAction(action, flags);
    const reason: Reason = !verdict.ok
      ? { reason_code: "AI_NATIVE_REASON_FLAG_OFF", reason_detail: `${verdict.missing.join(", ")} off · send it as a message instead` }
      : busy
        ? { reason_code: "AI_NATIVE_REASON_TASK_BUSY", reason_detail: `task ${input.taskState} · stop it or wait for the reply` }
        : NONE;
    return {
      action_id: action,
      target_ref: null,
      context_revision: input.contextRevision,
      enabled: reason === NONE,
      ...reason,
      required_inputs: ["text"],
      approval_requirement: "NONE",
      effect_class: "CHAT",
      cost_summary: null,
      navigation_target: null,
    };
  });
}

// -------------------------------------------------------------- affordances

export interface AffordanceInput {
  contextRevision: number;
  taskId: string | null;
  taskState: AiNativeTaskState | null;
  awaitingInteractionId: string | null;
  /** The agent turn whose last attempt FAILED or was CANCELLED (DX-30); null when nothing can be retried. */
  retryTurnId?: string | null;
}

const BUSY: ReadonlySet<AiNativeTaskState> = new Set(["RUNNING", "WAITING_APPROVAL", "WAITING_RESOURCE", "PAUSED"]);
const CONTROLLABLE: ReadonlySet<AiNativeTaskState> = new Set(["RUNNING", "WAITING_INPUT", "WAITING_APPROVAL", "WAITING_RESOURCE", "PAUSED"]);
/** Task states `turns.retry` is offered from (DX-52): input awaited after a recoverable failure, or stopped (DX-39). */
const RETRY_FROM: ReadonlySet<AiNativeTaskState> = new Set(["WAITING_INPUT", "STOPPED"]);

type Reason = { reason_code: AiNativeActionReasonCode; reason_detail?: string };
const NONE: Reason = { reason_code: "AI_NATIVE_REASON_NONE" };

/**
 * ANX-01 affordances: conversation.send, context.update, tasks.control,
 * interactions.reply, navigation.resolve, and — only when there is something
 * to retry — turns.retry. Every reason is one value of the closed
 * `AI_NATIVE_REASON_*` enum (DX-31); `NONE` exactly when enabled. While a
 * task is busy Send is refused as `TASK_BUSY` and Stop stays offered (DX-37).
 * `turns.retry` (DX-52, effect CHAT) names in `target_ref` the agent turn a
 * `Retry turn` asks a new attempt of, after a FAILED or CANCELLED last attempt
 * (DX-30, DX-39, DX-47), while the task waits for input after a recoverable
 * failure or is STOPPED after a stop — never from a non-recoverable FAILED
 * task, never while busy. `conversation.send` carries no target.
 * Navigation targets use the browser's allowlisted keys (`ai_native_loop`,
 * `ai_native_start`, `ai_native_session`, F2-06).
 */
export function availableActions(input: AffordanceInput): AiNativeActionAffordance[] {
  const base = {
    context_revision: input.contextRevision,
    approval_requirement: "NONE" as const,
    cost_summary: null,
    navigation_target: null,
  };
  const busy = input.taskState !== null && BUSY.has(input.taskState);
  const controllable = input.taskState !== null && CONTROLLABLE.has(input.taskState);
  const send: Reason = busy
    ? { reason_code: "AI_NATIVE_REASON_TASK_BUSY", reason_detail: `task ${input.taskState} · stop it or wait for the reply` }
    : NONE;
  const control: Reason = controllable
    ? NONE
    : input.taskId === null
      ? { reason_code: "AI_NATIVE_REASON_NO_TASK" }
      : { reason_code: "AI_NATIVE_REASON_TASK_NOT_RUNNING", reason_detail: `task ${input.taskState}` };
  const reply: Reason = input.awaitingInteractionId !== null
    ? NONE
    : input.taskId === null
      ? { reason_code: "AI_NATIVE_REASON_NO_TASK" }
      : { reason_code: "AI_NATIVE_REASON_INTERACTION_STALE", reason_detail: "no question is waiting for an answer" };
  const retryTurnId = input.retryTurnId ?? null;
  const actions: AiNativeActionAffordance[] = [
    {
      ...base,
      action_id: "conversation.send",
      target_ref: null,
      enabled: !busy,
      ...send,
      required_inputs: ["text"],
      effect_class: "CHAT",
    },
    {
      ...base,
      action_id: "context.update",
      target_ref: null,
      enabled: true,
      ...NONE,
      required_inputs: ["expected_revision"],
      effect_class: "READ_AUTHORIZED",
    },
    {
      ...base,
      action_id: "tasks.control",
      target_ref: input.taskId,
      enabled: controllable,
      ...control,
      required_inputs: ["control"],
      effect_class: "TASK_CONTROL",
    },
    {
      ...base,
      action_id: "interactions.reply",
      target_ref: input.awaitingInteractionId,
      enabled: input.awaitingInteractionId !== null,
      ...reply,
      required_inputs: ["answers"],
      effect_class: "CONTEXT_ONLY",
    },
    {
      ...base,
      action_id: "navigation.resolve",
      target_ref: null,
      enabled: true,
      ...NONE,
      required_inputs: [],
      effect_class: "READ_AUTHORIZED",
      navigation_target: { target_key: "ai_native_loop", ref: null },
    },
  ];
  if (retryTurnId !== null && input.taskState !== null && RETRY_FROM.has(input.taskState)) {
    actions.push({
      ...base,
      action_id: "turns.retry",
      target_ref: retryTurnId,
      enabled: true,
      ...NONE,
      required_inputs: ["idempotency_key"],
      effect_class: "CHAT",
    });
  }
  return actions;
}

// ------------------------------------------------------------ S11-K2 (A: 7.3c, BR-21) reads with an upstream side effect

/**
 * The gateway rule of `side-effect-reads.ts`: a read tool whose REAL read can
 * write (`research.read_report`, BR-21) is refused DENIED with its typed
 * reason before anything runs, unless the deployment binds the FIXTURE
 * readers. `null` flags (a wiring without config) is refused too.
 */
export function checkToolSideEffect(check: ToolCheck, flags: Readonly<Record<string, unknown>> | null): ToolCheck {
  if (!check.ok) return check;
  const refused = sideEffectReadRefused(check.tool.name, flags);
  if (!refused) return check;
  return { ok: false, outcome: "DENIED", failure_code: refused.reason_code, message_safe: REPORT_READ_HAS_SIDE_EFFECT_MESSAGE };
}
