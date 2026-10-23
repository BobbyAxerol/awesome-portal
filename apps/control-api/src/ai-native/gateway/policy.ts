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

import type {
  AiNativeActionAffordance,
  AiNativeActionReasonCode,
  AiNativeContextComponentKey,
  AiNativeSessionMode,
  AiNativeTaskState,
} from "../session.contract";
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
    request_summary: "Read the sealed report of a pinned run or its typed absence; nothing is exported (the upstream read may run its bounded local repair of a missing WFO report, never QuantBT; DX-77)",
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
    request_summary: "Search identifiers of this workspace by token prefix (at most 50 hits); not a semantic search",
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
]);

export type ToolCheck =
  | { ok: true; tool: ToolDefinition; arguments: Record<string, unknown> }
  | { ok: false; outcome: "DENIED" | "FAILED"; failure_code: string; message_safe: string };

/**
 * Gate of every model tool call before anything runs: complete arguments
 * only (HF-V1-06), catalog membership, effect class allowed for the task's
 * mode, and a strict argument schema. A refusal is never dispatched.
 */
export function checkToolCall(
  call: { name: unknown; arguments: unknown; arguments_complete: unknown },
  mode: AiNativeSessionMode,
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
  const parsed = tool.arguments.safeParse(call.arguments);
  if (!parsed.success) {
    return { ok: false, outcome: "FAILED", failure_code: "TOOL_ARGUMENTS_INVALID", message_safe: "Tool arguments failed validation; nothing was dispatched." };
  }
  return { ok: true, tool, arguments: parsed.data as Record<string, unknown> };
}

/** The tool subset offered to the model for a mode (stable order for the context plan). */
export function toolsForMode(mode: AiNativeSessionMode): ToolDefinition[] {
  return AI_NATIVE_TOOL_CATALOG.filter((tool) => modelMayInvoke(tool.effect_class, mode).allowed && (tool.modes === undefined || tool.modes.includes(mode)));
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
