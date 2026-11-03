/**
 * AI Native Loop — snapshot → words (01_IA §17.1, §17.5; spec 00 §4, 01 §4).
 *
 * Pure functions, no fetching. Each chip names exactly one axis: Task is never
 * merged with Approval, Evidence or Review, and no single "Ready" chip spans
 * them. Every label is a projection of a server value at one snapshot
 * revision; nothing here counts, sums or infers a state the server did not
 * send.
 *
 * Two rules from the pack that are easy to lose:
 *
 *  - an axis the server leaves `null` is shown as a typed absence (`UNBOUND`,
 *    `NO_PLAN`…), never as `0`, `-` or `N/A`;
 *  - an enum value this client does not know keeps its raw value and reads
 *    `<value> · not supported by this client` (01_IA §16.8); it is never
 *    mapped to a completed or healthy state. S9-F12 (F12-A1-6): on the
 *    approval / evidence / review / draft chips it reads `unknown state ·
 *    not supported by this client` and the raw value goes to Details only.
 */

import type {
  ActionReasonCode,
  AiNativeEvent,
  ContextComponent,
  ContextComponentKey,
  ContextManifest,
  Session,
  SnapshotAxes,
  TaskState,
  TurnFailedPayload,
  UsageSummaryLine,
} from "../api/types";
import { CONTEXT_COMPONENT_KEYS } from "../api/types";
// S8-A1
import type { AiNativeProviderAxis } from "../api/types";
import { policyRow, providerRow } from "./provider";
// end S8-A1

export type AxisName =
  | "task"
  | "approval"
  | "plan"
  | "node"
  | "run"
  | "evidence"
  | "review"
  | "proposal"
  | "draft_validation";

export type ChipTone = "teal" | "gold" | "green" | "red" | "grey" | "plain";

export interface AxisChip {
  axis: AxisName;
  /** The axis name as the pack spells it in a row (`task`, `evidence`…). */
  label: string;
  /** The server's value verbatim, or the typed absence word. */
  value: string;
  tone: ChipTone;
  /** True when the server sent no value for this axis (a typed absence). */
  absent: boolean;
  /** One sentence for the accessible title: why it is absent, or what it means. */
  title: string;
  /** S9-F12 (F12-A1-6): the server's raw value when this client does not know it; shown only in Details, never in the chip. */
  raw?: string | null;
}

export const TASK_STATES: readonly TaskState[] = [
  "IDLE",
  "RUNNING",
  "WAITING_INPUT",
  "WAITING_APPROVAL",
  "WAITING_RESOURCE",
  "PAUSED",
  "STOPPED",
  "COMPLETED",
  "FAILED",
] as const;

const TASK_TONE: Record<TaskState, ChipTone> = {
  IDLE: "plain",
  RUNNING: "teal",
  WAITING_INPUT: "gold",
  WAITING_APPROVAL: "gold",
  WAITING_RESOURCE: "gold",
  PAUSED: "plain",
  STOPPED: "plain",
  COMPLETED: "green",
  FAILED: "red",
};

/** A raw enum value this client does not know (01_IA §16.8). */
export function unsupported(value: string): string {
  return `${value} · not supported by this client`;
}

// S9-F12 (F12-A1-6)
/** The typed label of an axis value this client does not know; the raw value goes to Details only. */
export const UNKNOWN_STATE = "unknown state";
/**
 * S12-A3I (A3 §13.2): the chip word of a step that waits for the person's own confirmation of a change or a registration
 * (02 Apply, 03 Register DRAFT). "awaiting approval" is kept for the compute approval of 04 (Approve & run) only.
 */
export const AWAITING_CONFIRMATION = "awaiting confirmation";
const UNKNOWN_STATE_VALUE = `${UNKNOWN_STATE} · not supported by this client`;

/** The values this client knows per enum axis. Exhaustive by type: a new contract value fails the build here. */
const KNOWN_APPROVAL: Record<SnapshotAxes["approval"], true> = { NONE: true, VALID: true, EXPIRED: true, REVOKED: true, SCOPE_MISMATCH: true, AUTH_REQUIRED: true };
const KNOWN_EVIDENCE: Record<SnapshotAxes["evidence"], true> = { UNBOUND: true, NOT_OBSERVED: true,
  /* S11-C4 (BR-34, F5-30): readout on — derived from the persisted evidence reads of the selected run and lane. */
  PENDING: true, AVAILABLE: true, PARTIAL: true, UNAVAILABLE_IN_LANE: true, ABSENT: true };
const KNOWN_REVIEW: Record<SnapshotAxes["review"], true> = { NOT_REQUESTED: true, WAITING_EVIDENCE: true, GENERATING: true, READY: true, FAILED_PROVIDER: true, STALE: true };
const KNOWN_DRAFT: Record<SnapshotAxes["draft_validation"], true> = { NOT_CHECKED: true, CHECKING: true, PASS: true, FAIL: true, STALE: true, EXPIRED: true };

/** A chip whose value the client does not know: the typed label, grey, absent, the raw value kept for Details. */
function unknownAxisChip(axis: AxisName, label: string, raw: string, what: string): AxisChip {
  return { axis, label, value: UNKNOWN_STATE_VALUE, tone: "grey", absent: true, title: `${what} · a value this client does not know · the server's value is in the manifest details`, raw };
}

function knownValue(known: Record<string, true>, value: unknown): value is string {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(known, value);
}
// end S9-F12

// S10-A1 (F13-03)
/** The review axis as a row value: the server's value when this client knows it, else the typed `unknown state` words (raw value in the title only). */
export function reviewAxisText(value: unknown): { text: string; known: boolean } {
  return knownValue(KNOWN_REVIEW, value) ? { text: value, known: true } : { text: UNKNOWN_STATE_VALUE, known: false };
}
// end S10-A1

export function taskChip(state: string | null): AxisChip {
  if (state === null) {
    return { axis: "task", label: "task", value: "none yet", tone: "grey", absent: true, title: "no task in this session yet" };
  }
  const known = (TASK_STATES as readonly string[]).includes(state);
  return {
    axis: "task",
    label: "task",
    value: known ? state : unsupported(state),
    tone: known ? TASK_TONE[state as TaskState] : "grey",
    absent: false,
    title: "Task axis · what the agent task is doing",
  };
}

/** Typed absence words per nullable axis. */
const ABSENT: Record<"plan" | "node" | "run" | "proposal", { value: string; title: string }> = {
  plan: { value: "NO_PLAN", title: "no experiment plan on this branch" },
  node: { value: "NO_NODE", title: "no plan node selected" },
  run: { value: "UNBOUND", title: "no run selected" },
  proposal: { value: "NO_PROPOSAL", title: "no proposal in this scope" },
};

/** The nine axes of one snapshot, each its own chip, in 01_IA §17.1 order. */
// S11-C4 (BR-34, F5-30)
/** Derived evidence values that are a typed absence, not a read value. */
const DERIVED_EVIDENCE_ABSENT: ReadonlySet<string> = new Set(["PENDING", "UNAVAILABLE_IN_LANE", "ABSENT"]);

/** The derived evidence chip's title: which persisted read it came from, its code and lane state verbatim (never a metric). */
function derivedEvidenceTitle(detail: NonNullable<SnapshotAxes["evidence_detail"]>): string {
  const from = detail.source === "READ_RECEIPT" ? "the newest persisted evidence receipt" : "the newest persisted evidence card";
  return ["Evidence readiness", `from ${from} of the selected run and lane`, ...(detail.code ? [detail.code] : []), ...(detail.lane_state ? [detail.lane_state] : [])].join(" · ");
}
// end S11-C4

export function snapshotAxisChips(axes: SnapshotAxes): AxisChip[] {
  const nullable = (axis: "plan" | "node" | "run" | "proposal", value: unknown): AxisChip =>
    value === null || value === undefined
      ? { axis, label: axis, value: ABSENT[axis].value, tone: "grey", absent: true, title: ABSENT[axis].title }
      : { axis, label: axis, value: String(value), tone: "plain", absent: false, title: `${axis} axis` };
  // S5-A1: S5-B1 widened plan / node / run from placeholders to objects; each chip names the server's ids and enum verbatim.
  const bound = (axis: "plan" | "node" | "run", value: string, title: string): AxisChip => ({ axis, label: axis, value, tone: "plain", absent: false, title });
  const plan = axes.plan
    ? bound("plan", `${axes.plan.plan_revision_id} · ${axes.plan.compilation_status}${axes.plan.derived === "CURRENT" ? "" : ` · ${axes.plan.derived}`}`, `plan axis · revision ${axes.plan.seq} of ${axes.plan.experiment_id}`)
    : nullable("plan", null);
  const node = axes.node ? bound("node", `${axes.node.node_id} · ${axes.node.state}`, `node axis · command ${axes.node.command_id ?? "none yet"}`) : nullable("node", null);
  const run = axes.run
    ? bound("run", axes.run.run_id, `run axis · linked from the upstream receipt · link ${axes.run.link_verified ? "verified" : "not verified yet"}`)
    : nullable("run", null);
  // end S5-A1
  // S9-F12 (F12-A1-6): an approval / evidence / review / draft value this client does not know reads `unknown state` (raw in Details only).
  const approvalKnown = knownValue(KNOWN_APPROVAL, axes.approval);
  const evidenceKnown = knownValue(KNOWN_EVIDENCE, axes.evidence);
  const reviewKnown = knownValue(KNOWN_REVIEW, axes.review);
  const draftKnown = knownValue(KNOWN_DRAFT, axes.draft_validation);
  // end S9-F12
  return [
    taskChip(axes.task),
    !approvalKnown ? unknownAxisChip("approval", "approval", String(axes.approval), "Approval effective") : {
      axis: "approval",
      label: "approval",
      value: axes.approval,
      tone: "plain",
      absent: false,
      title: axes.approval === "NONE" ? "Approval effective · nothing needs approval in this session" : `Approval effective · ${axes.approval}`,
    },
    plan,
    node,
    run,
    !evidenceKnown ? unknownAxisChip("evidence", "evidence", String(axes.evidence), "Evidence readiness") : {
      axis: "evidence",
      label: "evidence",
      value: axes.evidence,
      tone: "grey",
      absent: axes.evidence === "UNBOUND" || DERIVED_EVIDENCE_ABSENT.has(axes.evidence), // S11-C4
      title: axes.evidence === "UNBOUND" ? "Evidence readiness · no run, profile or source bound" : axes.evidence_detail ? derivedEvidenceTitle(axes.evidence_detail) : "Evidence readiness · a run is linked · read on the command",
    },
    !reviewKnown ? unknownAxisChip("review", "review", String(axes.review), "Review") : { axis: "review", label: "review", value: axes.review, tone: "grey", absent: false, title: "Review · nothing to review without evidence" },
    nullable("proposal", axes.proposal),
    !draftKnown ? unknownAxisChip("draft_validation", "draft", String(axes.draft_validation), "Draft validation") : { axis: "draft_validation", label: "draft", value: axes.draft_validation, tone: "grey", absent: false, title: "Draft validation · no workspace draft checked" },
  ];
}

/** The axes 01 shows (spec 01 §4: no plan, node or run axis on 01). */
export const START_RESEARCH_AXES: readonly AxisName[] = ["task", "approval", "evidence", "review", "draft_validation"];

/* -------------------------------------------------------------------------
 * Affordance reasons (DX-31)
 * ---------------------------------------------------------------------- */

/**
 * The screen's words for every affordance reason the contract publishes
 * (DX-31). Exhaustive by type: a new enum value is a contract change and
 * fails the build here until it has its sentence.
 */
// S11-A1 (sweep): the brief is sent with the first message; no route writes a brief revision (E1 field request in S11_A1_ASBUILT).
// S11-F1: the server now writes brief revisions on a session (`brief.save`); before the first Send there is no session to save on.
export const BRIEF_NOT_WRITABLE = "no session yet · the first Send creates the session; a brief is saved on it";

export const ACTION_REASON_SENTENCES: Record<ActionReasonCode, string> = {
  AI_NATIVE_REASON_NO_SESSION: "no session yet · the first Send creates it",
  AI_NATIVE_REASON_NO_WORKSPACE: "no workspace is bound to this view",
  AI_NATIVE_REASON_NO_TASK: "agent idle · no task in this session yet",
  AI_NATIVE_REASON_TASK_BUSY: "the agent is answering · Stop it or wait for the reply",
  AI_NATIVE_REASON_TASK_NOT_RUNNING: "agent idle · nothing running",
  AI_NATIVE_REASON_INTERACTION_STALE: "no open question · it was answered or replaced",
  AI_NATIVE_REASON_FLAG_OFF: "AI Native is switched off here",
  AI_NATIVE_REASON_NOT_IN_PHASE: "not offered at this step", // S11-A1 (sweep): the server's detail names the step; no phase is blamed
  AI_NATIVE_REASON_PERMISSION: "your role cannot do this here",
  AI_NATIVE_REASON_PROVIDER_UNAVAILABLE: "no AI provider is connected",
  AI_NATIVE_REASON_BUDGET: "the model budget for this session is used up",
  AI_NATIVE_REASON_NONE: "available",
  /* S4-B1 (DX-127): authoring affordances; the S4 screen packages refine the copy. */
  AI_NATIVE_REASON_NO_DRAFT: "no draft yet · create one or pick a source",
  AI_NATIVE_REASON_NO_PROPOSAL: "no open proposal",
  AI_NATIVE_REASON_ALREADY_APPLIED: "already applied · it is a checkpoint now",
  AI_NATIVE_REASON_PROPOSAL_STALE: "the draft moved since this proposal · ask for a new one",
  AI_NATIVE_REASON_HEAD_REGISTERED: "these bytes are registered · start a child draft",
  AI_NATIVE_REASON_SOURCE_EMPTY: "the draft is empty",
  AI_NATIVE_REASON_NO_MARKET_BINDING: "pin a market context first",
  AI_NATIVE_REASON_VALIDATION_REQUIRED: "check the candidate first",
  AI_NATIVE_REASON_VALIDATION_STALE: "the source changed since the last check · check again",
  // S5-A1
  /* S5-B1 (DX-145, DX-151, DX-154, DX-155): experiment affordances; spec 04 §8.4 words where it has them. */
  AI_NATIVE_REASON_NO_EXPERIMENT: "no experiment yet · pick a registered version or Prepare experiment on 03",
  AI_NATIVE_REASON_NO_COMMAND: "nothing dispatched yet · approve first",
  AI_NATIVE_REASON_PLAN_INCOMPLETE: "PLAN_INCOMPLETE · resolve the missing inputs",
  AI_NATIVE_REASON_PLAN_SUPERSEDED: "a newer plan revision exists · approve that one",
  AI_NATIVE_REASON_APPROVAL_VALID: "approved · nothing to approve again",
  AI_NATIVE_REASON_APPROVAL_EXPIRED: "APPROVAL_EXPIRED · Prepare experiment again · new revision",
  AI_NATIVE_REASON_DEPENDENCY_REQUIRED: "DEPENDENCY_REQUIRED · QuantBT dispatch is not enabled here · chat still works",
  AI_NATIVE_REASON_PROBE_ALLOWANCE_EXHAUSTED: "probe allowance used for this session · nothing dispatched",
  AI_NATIVE_REASON_RETRY_NOT_YET: "retry after TTL · no automatic retry",
  AI_NATIVE_REASON_RECONCILE_NOT_APPLICABLE: "nothing to reconcile · the outcome is known",
  // end S5-A1
  // S6-A1
  /* S6-B1 (DX-173…DX-180, DX-186): batch affordances; spec 04 §8.4 words where it has them. */
  AI_NATIVE_REASON_DISPATCH_PAUSED: "dispatch paused · Resume, then Run the rest",
  AI_NATIVE_REASON_NOT_PAUSED: "dispatch is not paused · nothing to resume",
  AI_NATIVE_REASON_APPROVAL_REVOKED: "APPROVAL_REVOKED · Review remaining work · new approval",
  AI_NATIVE_REASON_PACING_RUN_ACTIVE: "another AI run is active · one node per request",
  AI_NATIVE_REASON_NOTHING_REMAINING: "nothing left to run in this plan",
  AI_NATIVE_REASON_RUN_BUDGET_EXHAUSTED: "RUN_BUDGET_EXHAUSTED · the session run budget is used · nothing dispatched",
  AI_NATIVE_REASON_REUSE_UNAVAILABLE: "REUSE_UNAVAILABLE · PAUSE_FOR_REVIEW · no fresh run replaces it",
  AI_NATIVE_REASON_STEER_NOT_APPLICABLE: "nothing to steer · no node of this plan is still to run",
  AI_NATIVE_REASON_CANCEL_NOT_AVAILABLE: "cancel run · NOT_AVAILABLE · Run Progress only",
  AI_NATIVE_REASON_RUN_TERMINAL: "the run is terminal · nothing to cancel",
  // end S6-A1
  // S7-A2
  /* S7-B1 (DX-213): readout, review and memory affordances; spec 05 / 06 §8.4 words where they have them. */
  AI_NATIVE_REASON_EVIDENCE_NOT_READY: "evidence pending · no scoped run has published evidence yet",
  AI_NATIVE_REASON_REVIEW_IN_PROGRESS: "review generating · wait for this attempt",
  AI_NATIVE_REASON_REVIEW_BUDGET_EXHAUSTED: "REVIEW_BUDGET_EXHAUSTED · the review attempts of this scope are used",
  AI_NATIVE_REASON_NO_ALPHA: "no alpha pinned · a record belongs to an alpha profile",
  AI_NATIVE_REASON_DECISION_NOT_PROPOSED: "no open decision proposal",
  AI_NATIVE_REASON_RECORD_NOT_RETRACTABLE: "this record cannot be retracted · accepted decisions keep their history",
  AI_NATIVE_REASON_CAPSULE_TARGET_NOT_ENABLED: "capsule export · workspace download only",
  AI_NATIVE_REASON_NO_REGISTERED_VERSION: "needs a registered version",
  // end S7-A2
  // S8-A1
  /* S8-B1 (DX-241, DX-251): provider switch, consent and retry reasons; the hi-fi draws none, so `[SUY RA]` except RECONNECT (brief copy for AUTH_REVOKED). */
  AI_NATIVE_REASON_SINGLE_PROVIDER: "one admitted provider · nothing to switch to",
  AI_NATIVE_REASON_PROVIDER_NOT_ADMITTED: "no other provider is admitted by the egress policy",
  AI_NATIVE_REASON_EGRESS_CONSENT_REQUIRED: "egress consent needed · allow the data classes for this provider first",
  AI_NATIVE_REASON_PROVIDER_RECONNECT_REQUIRED: "provider access revoked · reconnect in provider settings",
  AI_NATIVE_REASON_PROVIDER_INCOMPATIBLE: "provider contract not supported",
  // end S8-A1
  // S11-B4 (BR-85, BR-112): branch and evaluation scope reasons
  AI_NATIVE_REASON_NO_SETTLED_TURN: "no turn of this session has ended yet · a branch starts from a settled turn",
  AI_NATIVE_REASON_BRANCH_DEPTH_EXCEEDED: "a branch chain is at most 8 levels deep",
  AI_NATIVE_REASON_SCOPE_ALREADY_RETROSPECTIVE: "already retrospective · a new causal evaluation is a new session",
  // end S11-B4
  // S11-F2 (A 3.4): `analysis.find_counterexamples` reasons
  AI_NATIVE_REASON_NO_EPISODE_ANALYSIS: "no finished episode analysis yet · Analyze this runs on 02 Write",
  AI_NATIVE_REASON_NOT_COMPARABLE: "not comparable · align the binding first",
  // end S11-F2
};

/** The sentence for a reason code; a value newer than this client keeps its raw value (01_IA §16.8). */
export function reasonText(reasonCode: ActionReasonCode | string | null): string {
  if (!reasonCode) return "not available";
  return (ACTION_REASON_SENTENCES as Record<string, string>)[reasonCode] ?? unsupported(reasonCode);
}

/* -------------------------------------------------------------------------
 * Activity rows and the header activity chip
 * ---------------------------------------------------------------------- */

export interface ActivityRow {
  sequence: number;
  /** The event type the row was read from (`tool.call.completed`…): lets 05's Details audit group rows without reading the words. */
  type: string;
  atUtcMs: number | null;
  /** A lowercase Task label (spec 01 §4, DX-44): never a raw enum, never an approval or review word. */
  label: string;
  tone: ChipTone;
  detail: string;
  /** The raw event and enum values, for the accessible title (DX-44: the raw enum stays here). */
  title: string;
}

/**
 * Spec 01 §4 Task labels (DX-44). Activity rows and the header chip read only
 * these words (plus the failure words below); the raw value goes to `title`.
 */
export const TASK_LABELS = {
  fetching: "fetching context",
  waiting: "waiting for input",
  context: "context updated",
  draft: "draft created",
  provider: "provider unavailable",
  answering: "answering",
  done: "done",
} as const;

const TASK_STATE_LABEL: Record<TaskState, string> = {
  IDLE: TASK_LABELS.waiting,
  RUNNING: TASK_LABELS.answering,
  WAITING_INPUT: TASK_LABELS.waiting,
  WAITING_APPROVAL: TASK_LABELS.waiting,
  WAITING_RESOURCE: TASK_LABELS.answering,
  PAUSED: TASK_LABELS.waiting,
  STOPPED: TASK_LABELS.waiting,
  COMPLETED: TASK_LABELS.done,
  FAILED: TASK_LABELS.provider,
};

/* S8-A1: exhaustive over the turn-failed codes (DX-242), so a new code fails the build here until it has its words. */
const FAILURE_WORDS: Record<TurnFailedPayload["code"], string> = {
  PROVIDER_UNAVAILABLE: TASK_LABELS.provider,
  QUOTA_EXCEEDED: "quota limited",
  TIMEOUT: "turn timed out",
  MALFORMED_TOOL_CALL: "tool call rejected",
  CANCELLED: "agent stopped",
  CONTEXT_TOO_LARGE: "context too large",
  CAPABILITY_UNSUPPORTED: "capability unsupported",
  AUTH_REVOKED: "provider access revoked",
  // S8-A1
  /* S8-B1 (DX-242): consumer-side refusals before any byte leaves; words `[SUY RA copy]`. */
  EGRESS_CONSENT_REQUIRED: "egress consent needed",
  EGRESS_POLICY_DENIED: "not allowed for this provider",
  PROVIDER_PROFILE_UNAVAILABLE: "selected model unavailable",
  PROVIDER_CONTRACT_INCOMPATIBLE: "provider contract not supported",
  EGRESS_CLASS_UNKNOWN: "data class not classified",
  // end S8-A1
};
const FAILURE_LABEL: Record<string, string> = FAILURE_WORDS;
/** S8-A1: every turn-failed code this client words, for exhaustiveness tests. */
export const FAILURE_CODES = Object.keys(FAILURE_WORDS) as TurnFailedPayload["code"][];

/** The Task-axis words for a failed attempt (provider unavailable, quota limited…). */
export function failureLabel(code: string): string {
  return FAILURE_LABEL[code] ?? unsupported(code);
}

/**
 * The lowercase label of a Task state (DX-44). A FAILED task with a known
 * failure code reads that failure's words; an unknown state keeps its raw value.
 */
export function taskLabel(state: string | null, reason: string | null = null): string {
  if (state === null) return TASK_LABELS.waiting;
  if (state === "FAILED" && reason && FAILURE_LABEL[reason]) return FAILURE_LABEL[reason];
  return (TASK_STATE_LABEL as Record<string, string>)[state] ?? unsupported(state);
}

const TASK_REASON_WORDS: Record<string, string> = {
  USER_RETRY: "retry · a new attempt of the same turn",
  USER_STOP: "stopped by you · no QuantBT effect",
  USER_ANSWERED: "answer recorded · the agent continues",
  SUPERSEDED_BY_NEW_MESSAGE: "replaced by a new message",
  AWAITING_USER_ANSWER: "a question is open",
  MODEL_TURN_CANCELLED: "model turn stopped · no QuantBT effect",
  INTERACTION_REFUSED_BY_POLICY: "a question was refused by policy",
};

function taskReasonWords(to: string, from: string | null, reason: string | null): string {
  if (reason && TASK_REASON_WORDS[reason]) return TASK_REASON_WORDS[reason];
  if (reason && FAILURE_LABEL[reason]) {
    return to === "WAITING_INPUT" ? `${FAILURE_LABEL[reason]} · retry available · your input is kept` : `${FAILURE_LABEL[reason]} · turn not produced`;
  }
  if (reason) return `reason ${reason}`;
  return from === null ? "new message · task opened" : "state changed";
}

/**
 * One Activity row per observable step, or null for events that are not
 * steps (the accepted user message and text deltas belong to the
 * conversation, usage to the Context row, snapshot invalidation to the store).
 */
export function activityRow(event: AiNativeEvent): ActivityRow | null {
  const base = { sequence: event.sequence, type: event.type, atUtcMs: event.created_at_utc_ms };
  switch (event.type) {
    case "turn.started": {
      const continued = event.payload.continuation_of !== "NONE";
      return {
        ...base,
        label: continued ? TASK_LABELS.answering : TASK_LABELS.fetching,
        tone: "teal",
        detail: `step ${event.payload.step_index} · ${event.payload.runtime_label} · ${continued ? `after ${event.payload.continuation_of}` : "new turn"}`,
        title: `turn.started · step ${event.payload.step_index} · continuation_of ${event.payload.continuation_of}`,
      };
    }
    case "tool.call.requested":
      return {
        ...base,
        label: TASK_LABELS.fetching,
        tone: "teal",
        detail: `tool ${event.payload.name} · ${event.payload.effect_class} · arguments complete`,
        title: `tool.call.requested · ${event.payload.name}`,
      };
    case "tool.call.completed":
      return {
        ...base,
        label: TASK_LABELS.fetching,
        tone: event.payload.outcome === "SUCCEEDED" ? "plain" : "red",
        detail: `tool ${event.payload.name} · ${event.payload.outcome}${event.payload.truncated ? " · truncated" : ""}`,
        title: `tool.call.completed · ${event.payload.outcome}${event.payload.failure_code ? ` · ${event.payload.failure_code}` : ""}`,
      };
    case "interaction.requested":
      return {
        ...base,
        label: TASK_LABELS.waiting,
        tone: "gold",
        detail: `question · ${event.payload.interaction.title}`,
        title: `interaction.requested · ${event.payload.interaction.status}`,
      };
    case "interaction.answered":
      return {
        ...base,
        label: TASK_LABELS.answering,
        tone: "teal",
        detail: `${event.payload.status === "SKIPPED" ? "question skipped" : event.payload.status === "CANCELLED" ? "question cancelled · no answer recorded" /* S12-P4B (QF-SH-13) */ : "answer recorded"} · revision ${event.payload.revision}`,
        title: `interaction.answered · ${event.payload.status}`,
      };
    case "turn.completed": {
      const reason = event.payload.terminal_reason;
      const words =
        reason === "END_TURN"
          ? { label: TASK_LABELS.done, tone: "green" as ChipTone, detail: "answer complete" }
          : reason === "AWAITING_INTERACTION"
            ? { label: TASK_LABELS.waiting, tone: "gold" as ChipTone, detail: "the agent asked a question" }
            : reason === "AWAITING_TOOL_RESULTS"
              ? { label: TASK_LABELS.fetching, tone: "teal" as ChipTone, detail: "tool results go back to the model" }
              : reason === "MAX_OUTPUT_TOKENS"
                ? { label: TASK_LABELS.done, tone: "red" as ChipTone, detail: "output cut at limit" }
                : reason === "BUDGET_REACHED"
                  ? { label: TASK_LABELS.done, tone: "red" as ChipTone, detail: "budget reached" }
                  : { label: TASK_LABELS.done, tone: "grey" as ChipTone, detail: unsupported(reason) };
      return {
        ...base,
        ...words,
        detail: `${words.detail}${event.payload.notices.length > 0 ? ` · ${event.payload.notices.join(" · ")}` : ""}`,
        title: `turn.completed · ${reason}`,
      };
    }
    case "turn.failed":
      return {
        ...base,
        label: failureLabel(event.payload.code),
        tone: "red",
        detail: event.payload.retryable ? "turn not produced · retry available · your input is kept" : "turn not produced · your input is kept",
        title: `turn.failed · ${event.payload.code} · ${event.payload.consumer_action}`,
      };
    case "turn.cancelled":
      return {
        ...base,
        label: TASK_LABELS.waiting,
        tone: "plain",
        detail: `${event.payload.requested_by === "USER" ? "stopped by you" : `stopped by ${event.payload.requested_by.toLowerCase()}`} · provider stop ${event.payload.provider_stop} · no QuantBT effect`,
        title: `turn.cancelled · requested by ${event.payload.requested_by}`,
      };
    case "task.state_changed": {
      const known = (TASK_STATES as readonly string[]).includes(event.payload.to);
      return {
        ...base,
        label: taskLabel(event.payload.to, event.payload.reason_code),
        tone: known ? TASK_TONE[event.payload.to] : "grey",
        detail: taskReasonWords(event.payload.to, event.payload.from, event.payload.reason_code),
        title: `task.state_changed · ${event.payload.from ?? "none"} → ${event.payload.to}${event.payload.reason_code ? ` · ${event.payload.reason_code}` : ""}`,
      };
    }
    case "context.updated":
      return {
        ...base,
        label: TASK_LABELS.context,
        tone: "plain",
        detail: `context revision ${event.payload.context_revision} · ${event.payload.changed_components.join(" · ") || "no component changed"}`,
        title: `context.updated · revision ${event.payload.context_revision}`,
      };
    case "turn.accepted":
    case "text.delta":
    case "usage.updated":
    case "snapshot.invalidated":
      return null;
  }
}

/** A row for an event type the client does not know (kept, never parsed). */
export function unknownActivityRow(sequence: number, type: string): ActivityRow {
  return { sequence, type, atUtcMs: null, label: unsupported(type), tone: "grey", detail: "event kept · not interpreted", title: type };
}

/**
 * The header activity chip: the last Activity row's label (RV45-01). With no
 * row yet it reads the Task axis in the same lowercase words (DX-44); the raw
 * value is the title.
 */
export function headerActivity(rows: readonly ActivityRow[], task: string | null): { label: string; tone: ChipTone; title: string } {
  const last = rows.length > 0 ? rows[rows.length - 1] : null;
  if (last) return { label: last.label, tone: last.tone, title: `last Activity row · ${last.title}` };
  if (task === null || task === "IDLE" || task === "WAITING_INPUT") {
    return { label: TASK_LABELS.waiting, tone: "gold", title: `task ${task ?? "none yet"}` };
  }
  const chip = taskChip(task);
  return { label: taskLabel(task), tone: chip.tone, title: `task ${chip.value}` };
}

/* -------------------------------------------------------------------------
 * Selected work, identity line, context rows
 * ---------------------------------------------------------------------- */

/** The data the next turn reads: each part is pinned through `context.update` (DX-32). */
export interface DataSelection {
  datasetId: string;
  symbol: string | null;
  clock: string | null;
  /** A range preset of the range bar (`1M`, `YTD`…), a context pin only: no bar is read. */
  range: string | null;
}

export function selectionLabel(selection: DataSelection | null): string | null {
  if (!selection) return null;
  return [selection.datasetId, [selection.symbol, selection.clock].filter(Boolean).join(" "), selection.range ? `range ${selection.range}` : null]
    .filter(Boolean)
    .join(" · ");
}

/** `selected · …` (spec 01 §8.4): what the next turn and actions read. */
export function selectedWork(selection: DataSelection | null, manifest: ContextManifest | null): string {
  const local = selectionLabel(selection);
  const state = manifest?.data.state;
  if (local && (state === "STALE" || state === "DENIED")) return `selected · ${local} · data ${state}`;
  if (local) return `selected · ${local} · data only`;
  const data = manifest?.data;
  if (data && data.state === "BOUND") return `selected · ${data.summary ?? data.ref ?? "data"} · data only`;
  return "selected · nothing · chat ready";
}

export interface ContextRowView {
  key: string;
  value: string;
  absent: boolean;
  title: string;
  /** The component state when the row reads one (F2-07: STALE and DENIED are drawn, not hidden). */
  state?: ContextComponent["state"];
}

const UNBOUND_TITLE: Record<ContextComponentKey, string> = {
  actor: "actor context not resolved",
  intent: "no task question recorded",
  source: "no source pinned",
  data: "nothing selected · optional for chat",
  runtime: "no engine release bound",
  parameter: "no parameters declared",
  evaluation: "no evaluation window selected",
  evidence: "no run evidence bound",
  ui: "no chart selection",
  instruction: "no instruction pack resolved",
};

function componentValue(component: ContextComponent): string {
  const label = component.summary ?? component.ref;
  return label ? `${component.state} · ${label}` : component.state;
}

function componentTitle(key: string, component: ContextComponent): string {
  if (component.state === "DENIED") return `${key} · DENIED · a pinned ref is not readable here; unpin it or ask for access`;
  if (component.state === "STALE") return `${key} · STALE · the pinned ref changed upstream; pin it again to refresh${component.digest ? ` · digest ${component.digest}` : ""}`;
  return component.digest ? `digest ${component.digest}` : `${key} · ${component.state}`;
}

/** The ten ContextManifest rows, each with its typed state (01_IA §16.4). */
export function contextRows(manifest: ContextManifest | null): ContextRowView[] {
  return CONTEXT_COMPONENT_KEYS.map((key) => {
    const component = manifest ? manifest[key] : null;
    if (!component || component.state === "UNBOUND") {
      return { key, value: "UNBOUND", absent: true, title: UNBOUND_TITLE[key], state: "UNBOUND" as const };
    }
    return {
      key,
      value: componentValue(component),
      absent: component.state === "DENIED",
      title: componentTitle(key, component),
      state: component.state,
    };
  });
}

/**
 * The curated Context rows of the hi-fi (DX-46): brief, source, data, inputs,
 * run, chips, provider, policy, level — each a projection of the snapshot
 * manifest (or the local selection before a session), with STALE / DENIED
 * kept visible (F2-07). The full manifest stays under the `manifest` section.
 */
export function curatedContextRows(input: {
  manifest: ContextManifest | null;
  dataLabel: string | null;
  chips: readonly string[];
  runtimeLabel: string | null;
  hasSession: boolean;
  /** S8-A1: the snapshot's provider axis; absent (flag off) keeps the S7 rows byte for byte. */
  provider?: AiNativeProviderAxis;
  /** S11-F1: the `brief` row from the brief read (`state/brief.ts` briefContextRow); absent keeps the S11-A1 row. */
  brief?: ContextRowView;
  /** S11-F1: the `level` row from the snapshot's effort level (`state/brief.ts` levelContextRow); absent (context v1 off) keeps the S11-A1 row. */
  level?: ContextRowView;
}): ContextRowView[] {
  const { manifest } = input;
  /* One curated row read from one manifest component; `row` is the hi-fi's row name. */
  const component = (key: ContextComponentKey, row: string, bound: (value: ContextComponent) => string): ContextRowView => {
    const value = manifest?.[key];
    if (!value || value.state === "UNBOUND") return { key: row, value: "UNBOUND", absent: true, title: UNBOUND_TITLE[key], state: "UNBOUND" };
    if (value.state === "BOUND") return { key: row, value: bound(value), absent: false, title: componentTitle(key, value), state: "BOUND" };
    return { key: row, value: componentValue(value), absent: value.state === "DENIED", title: componentTitle(key, value), state: value.state };
  };
  const label = (value: ContextComponent) => value.summary ?? value.ref ?? value.state;
  const data: ContextRowView =
    manifest && manifest.data.state !== "UNBOUND"
      ? component("data", "data", (value) => input.dataLabel ?? label(value))
      : input.dataLabel
        ? {
            key: "data",
            value: input.hasSession ? input.dataLabel : `selected · ${input.dataLabel} · sent at the first Send`,
            absent: false,
            title: "data selection · pinned at the first send",
          }
        : { key: "data", value: "UNBOUND", absent: true, title: UNBOUND_TITLE.data, state: "UNBOUND" };
  const rows: ContextRowView[] = [
    input.brief ?? { key: "brief", value: "empty · not pinned", absent: true, title: BRIEF_NOT_WRITABLE }, // S11-A1 (sweep); S11-F1 brief read
    component("source", "source", label),
    data,
    { key: "inputs", value: "none declared", absent: true, title: "no source · nothing declared" },
    component("evidence", "run", label),
    { key: "chips", value: input.chips.length > 0 ? input.chips.join(" ") : "none", absent: input.chips.length === 0, title: "context chips the next turn reads" },
    {
      key: "provider",
      value: input.runtimeLabel ?? "not reported",
      absent: input.runtimeLabel === null,
      title: "runtime label as the server reports it · a test adapter is never named a provider",
    },
    component("instruction", "policy", label),
    input.level ?? { key: "level", value: "NOT_PUBLISHED · the session snapshot carries no effort level", absent: true, title: "effort level · not a field of the session snapshot" }, // S11-A1 (sweep); S11-F1 effort_level
  ];
  // S8-A1: with the provider axis the `provider` / `policy` rows read it (S01:118, DX-250); without it nothing changes.
  const axis = input.provider;
  if (!axis) return rows;
  return rows.map((row) => (row.key === "provider" ? providerRow(axis) : row.key === "policy" ? policyRow(axis) : row));
  // end S8-A1
}

/** The Context `model` row: usage as reported, never a zero for a missing counter. */
export function usageLine(usage: UsageSummaryLine | null): { value: string; absent: boolean } {
  if (!usage) return { value: "UNKNOWN · no receipt yet", absent: true };
  if (usage.input_total_tokens === null || usage.output_tokens === null) {
    return { value: `${usage.availability} · counters not reported`, absent: true };
  }
  return { value: `${usage.input_total_tokens} in · ${usage.output_tokens} out · ${usage.availability}`, absent: false };
}

/** One usage drill-down line (F2-08): counters as reported, `not reported` for a null one. */
export function countersLine(counters: { input_total_tokens: number | null; output_tokens: number | null }, availability: string): string {
  const input = counters.input_total_tokens === null ? "in not reported" : `${counters.input_total_tokens} in`;
  const output = counters.output_tokens === null ? "out not reported" : `${counters.output_tokens} out`;
  return `${input} · ${output} · ${availability}`;
}

/* -------------------------------------------------------------------------
 * 00 Resume rows
 * ---------------------------------------------------------------------- */

export const NEXT_PLAN_INCOMPLETE = "resolve the plan's missing inputs · 04 Verify";

/**
 * The next valid step a Resume row names, from the session's own task state.
 * S12-P30A (walk-through #24): with the session's axes read, a current
 * INCOMPLETE plan is the next step once nothing runs and no question is open.
 */
export function nextStep(session: Pick<Session, "task_state" | "counts">,
  /* A3 §9.3: the snapshot's plan axis or the Resume summary's plan (whose `derived` may be unread, null) */
  axes: { plan: (Pick<NonNullable<SnapshotAxes["plan"]>, "compilation_status"> & { derived: NonNullable<SnapshotAxes["plan"]>["derived"] | null }) | null } | null = null): string {
  if (session.counts.interactions_awaiting > 0) return "answer the open question";
  const settled = session.task_state === null || session.task_state === "IDLE" || session.task_state === "WAITING_INPUT" || session.task_state === "COMPLETED";
  if (settled && axes?.plan?.compilation_status === "INCOMPLETE" && axes.plan.derived === "CURRENT") return NEXT_PLAN_INCOMPLETE;
  switch (session.task_state) {
    case null:
      return "send the first message";
    case "RUNNING":
      return "agent working · read Activity";
    case "WAITING_INPUT":
      return "your turn";
    case "WAITING_APPROVAL":
      return "review what needs approval";
    case "WAITING_RESOURCE":
      return "wait for a resource";
    case "PAUSED":
      return "resume the task";
    case "STOPPED":
      return "ask again or resume";
    case "COMPLETED":
      return "ask a follow-up";
    case "FAILED":
      return "retry the turn";
    default:
      return "open the session";
  }
}

// S12-P30A (walk-through #23, #24) · A3 §9.3 (Resume summary)
/**
 * A Resume row's draft, plan and analyses come from the `summary` the
 * session list carries for every row (one bounded batch read per module on
 * the server, never a read per row here). A part the list did not read says
 * so with its reason. Switched off: the analyses row still says `not read`
 * (DX-P30E-2, never "none"); a draft or plan switched off adds no row, as the
 * snapshot had no such axis.
 */
export type ResumeSummary = NonNullable<Session["summary"]>;
type NotRead = Extract<ResumeSummary["draft"], { state: "NOT_READ" }>;

/** S12-P30A: what a row says when its list row carries no summary (an older server). */
export const RESUME_NOT_PUBLISHED = "draft, plan and analyses not in this list · open the session";
/** A3 §9.3: a part the list did not read (UNAVAILABLE): the session's own screen reads it. */
export const RESUME_PART_NOT_READ = "not read by the list · open the session";
/** A3 §9.3: the analyses of a deployment with analysis switched off (DX-P30E-2: never "none"). */
export const RESUME_PART_OFF = "analysis is switched off in this deployment";

/** One `what runs · what happened` row: the axis, the server's value, and what it belongs to (hi-fi 00 `loops`). */
export interface ResumeRowView {
  k: string;
  value: string;
  note: string | null;
  tone: ChipTone;
  title: string;
}

const notReadRow = (k: string, part: NotRead, title: string, offNote: string | null = null): ResumeRowView[] =>
  part.reason_code === "NOT_ENABLED" && offNote === null
    ? []
    : [{ k, value: "not read", note: part.reason_code === "NOT_ENABLED" ? offNote : RESUME_PART_NOT_READ, tone: "grey", title: `${title} · ${part.reason_code} · this says nothing about whether any exist` }];

/** The session's own facts in hi-fi 00 order. A part with nothing to say adds no row; values are the server's, verbatim. */
export function resumeRows(summary: ResumeSummary): ResumeRowView[] {
  const rows: ResumeRowView[] = [];
  const plan = summary.plan.state === "READ" ? summary.plan.plan : null;
  if (plan && plan.approval !== "NONE") {
    rows.push({ k: "approval", value: plan.approval, note: null, tone: plan.approval === "VALID" ? "plain" : "gold", title: "approval of the head plan · as the session list read it" });
  }
  if (summary.draft.state === "NOT_READ") rows.push(...notReadRow("draft", summary.draft, "the session's draft"));
  else if (summary.draft.draft) {
    const draft = summary.draft.draft;
    rows.push({ k: "draft", value: draft.validation, note: `${draft.draft_id} · rev ${draft.head_seq} · ${draft.registration_state}`, tone: "plain", title: "Draft validation · the session's draft head" });
  }
  if (summary.plan.state === "NOT_READ") rows.push(...notReadRow("plan", summary.plan, "the session's plan"));
  else if (plan) {
    const derived = plan.derived !== null && plan.derived !== "CURRENT" ? ` · ${plan.derived}` : "";
    rows.push({ k: "plan", value: plan.compilation_status, note: `rev ${plan.seq}${derived}`, tone: plan.compilation_status === "INCOMPLETE" ? "gold" : "plain",
      title: `the newest experiment's head plan · ${plan.plan_revision_id}${plan.derived === null ? " · approved: whether its run closed is read on 04" : ""}` });
  }
  const title = "the session's newest analysis · status as the server reported it";
  if (summary.analyses.state === "NOT_READ") rows.push(...notReadRow("analysis", summary.analyses, "the session's analyses", RESUME_PART_OFF));
  else if (summary.analyses.count === 0) rows.push({ k: "analysis", value: "none", note: "no analysis in this session", tone: "grey", title });
  else rows.push({ k: "analysis", value: summary.analyses.newest_status ?? "no attempt", note: `${summary.analyses.count} in this session`, tone: "plain", title });
  return rows;
}

/** What tells an untitled session apart, from its own pins and draft (hi-fi 00 names the alpha or draft); null when it has neither. */
export function resumeName(summary: ResumeSummary | null): string | null {
  if (summary === null) return null;
  if (summary.pins.alpha !== null) return `alpha ${summary.pins.alpha}`;
  if (summary.draft.state === "READ" && summary.draft.draft) return `draft ${summary.draft.draft.draft_id}`;
  if (summary.pins.run !== null) return `run ${summary.pins.run}`;
  return summary.pins.dataset !== null ? `data ${summary.pins.dataset}` : null;
}
// end S12-P30A

/** `turns 3 · tasks active 1 · questions open 0` — the snapshot's counts verbatim. */
export function countsLine(counts: Session["counts"]): string {
  return `turns ${counts.turns} · tasks active ${counts.tasks_active} · questions open ${counts.interactions_awaiting}`;
}
