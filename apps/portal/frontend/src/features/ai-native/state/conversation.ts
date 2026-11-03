/**
 * AI Native Loop — conversation projection (pure).
 *
 * Folds the session's typed events (Activity read, then the stream) into what
 * the Conversation, Activity and footer render. Events update projections
 * only: nothing here dispatches, retries or replays a command.
 *
 * Rules kept here:
 *
 *  - an event at or below the applied sequence is ignored (duplicates after a
 *    reconnect never double a message, an Activity row or a usage figure);
 *  - one message is two turns (DX-35): the USER turn comes from its own
 *    `turn.accepted` event (DX-29), with its text, so a reload restores it;
 *    agent events carry the AGENT turn id and never stand in for the user's;
 *  - the conversation renders in sequence order (B1): every entry — a user
 *    message, an agent text segment, a question card, the recover card — keeps
 *    the sequence of the event that introduced it, so a question sits where it
 *    was asked and the answer's continuation comes after it;
 *  - agent text is the concatenation of `text.delta` payloads of one attempt
 *    and one bridge step, in sequence order (B2): a new `step_index` after a
 *    question opens a new segment of the same attempt, drawn under a thin
 *    separator and `answering` while it streams (B3); a step that produced no
 *    text yet and has nothing after it is reused, so a tool round does not
 *    leave an empty segment behind;
 *  - a retry (DX-30) is a second attempt of the same agent turn, shown as its
 *    own bubble (`attempt 2`) under the failed or stopped one (DX-39);
 *  - an agent event whose task has no user turn in this view (history cut)
 *    keeps a typed absence for the user's text, never an invented one;
 *  - `interaction.requested` / `interaction.answered` update the card at once
 *    (F3 N3): a snapshot read before the question was asked cannot speak
 *    about it, so until its cursor reaches that event the open card is
 *    answerable on the event's word — the server re-checks every reply;
 *  - an evidence card (NA-05) is a `tool.call.completed` event whose payload
 *    carries `card`: it sits at that event's sequence like a question card,
 *    its values are the persisted payload's, verbatim, and a reload rebuilds
 *    it from the Activity read — no card is cached on this side. A tool call
 *    without a card (failed, denied) stays an Activity row only.
 *  - S3: an analysis receipt (`ANALYSIS_RECEIPT`, the card of `analysis.execute`
 *    and `market.find_episodes`) is folded the same way, once per tool call;
 *    it names the analysis, never stands in for it — the screen reads the
 *    analysis itself for its current status.
 */

import { KNOWN_EVENT_TYPES } from "../api/eventStream";
import type {
  ActionAffordance,
  AiNativeAnalysisReceipt,
  AiNativeEvent,
  AiNativePreviewReceiptCard, // S4-A1
  AiNativeProposalCard, // S4-A1
  AiNativeEvidenceCard,
  AiNativeExperimentPlanCard, // S10-A1
  AiNativeReadReceipt,
  Interaction,
  RuntimeLabel,
  TurnAcceptedPayload,
  TurnFailedPayload,
  ToolCallCompletedPayload,
  TurnReceipt,
} from "../api/types";
import { activityRow, unknownActivityRow, type ActivityRow } from "./axes";

export type TurnView =
  | "SENDING"
  | "PENDING"
  | "STREAMING"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED";

export interface ConversationTurn {
  /**
   * `user:<turn_id>`, `local:<client_message_id>`, `user-task:<task_id>` (text
   * absent), `agent:<attempt_id|turn_id>` (first segment of an attempt) or
   * `agent:<attempt>#<step>` (a continuation segment).
   */
  key: string;
  role: "USER" | "AGENT";
  /** USER: the user turn id. AGENT: the agent turn id (`attempt.turn_id`), never the user's (DX-35). */
  turnId: string | null;
  taskId: string | null;
  attemptId: string | null;
  /** AGENT: 1 for the first attempt of its turn, 2 after one retry… USER: 1. */
  attemptIndex: number;
  clientMessageId: string | null;
  /** USER: the text as sent, or null when no read returned it. AGENT: deltas of this segment so far. */
  text: string | null;
  status: TurnView;
  atUtcMs: number | null;
  failure: TurnFailedPayload | null;
  /** AGENT: the bridge step this segment carries. USER: 0. */
  stepIndex: number;
  /** AGENT: a later segment of the same attempt (after a question or tool results). */
  continuation: boolean;
  /** Render position: the sequence of the event that introduced this entry (local turns sit after the cursor). */
  order: number;
  /**
   * S12-A3I (owner's demo, review_submit in a chat turn): AGENT, the tool calls of this segment the gateway did not complete
   * (DENIED, FAILED, CANCELLED, TIMED_OUT), drawn with the reply so its words never stand for a result the server refused.
   */
  refusedCalls?: RefusedCall[];
}

/** One tool call that did not succeed, as `tool.call.completed` reported it. */
export interface RefusedCall {
  /** `<task_id>/<tool_call_id>`. */
  key: string;
  name: string;
  outcome: string;
  failureCode: string | null;
  summary: string | null;
}

/** S12-P30A (walk-through #23): how much of the first message names a session. */
export const SESSION_TITLE_MAX = 80;

/** The session's title from the person's own first message: its first line, spaces closed up. `text` is already trimmed and not empty. */
export function sessionTitleOf(text: string): string {
  const line = text.trim().split("\n")[0].replace(/\s+/g, " ").trim();
  return [...line].slice(0, SESSION_TITLE_MAX).join("");
}

/** S12-P13: the identity of one tool call in a session (the event's task, then the call id; a task-less event keeps the id alone). */
export function callKeyOf(taskId: string | null | undefined, toolCallId: string): string {
  return taskId ? `${taskId}/${toolCallId}` : toolCallId;
}

/** One evidence card of the conversation, at the sequence of the `tool.call.completed` that carried it. */
export interface EvidenceEntry {
  /** `evidence:<task_id>/<tool_call_id>` (S12-P13: a call id is unique within its task only). */
  key: string;
  toolCallId: string;
  card: AiNativeEvidenceCard;
  sequence: number;
  atUtcMs: number;
}

/** One read receipt of the conversation (S2), at the sequence of the `tool.call.completed` that carried it. */
export interface ReceiptEntry {
  /** `receipt:<task_id>/<tool_call_id>` (S12-P13: a call id is unique within its task only). */
  key: string;
  toolCallId: string;
  /** The tool's name as the event published it (`research.read_evidence`…). */
  toolName: string;
  outcome: ToolCallCompletedPayload["outcome"];
  receipt: AiNativeReadReceipt;
  sequence: number;
  atUtcMs: number;
  taskId: string | null;
  turnId: string | null;
}

/** One analysis receipt of the conversation (S3), at the sequence of the `tool.call.completed` that carried it. */
export interface AnalysisReceiptEntry {
  /** `analysis:<task_id>/<tool_call_id>` (S12-P13: a call id is unique within its task only). */
  key: string;
  toolCallId: string;
  toolName: string;
  outcome: ToolCallCompletedPayload["outcome"];
  receipt: AiNativeAnalysisReceipt;
  sequence: number;
  atUtcMs: number;
}

// S4-A1: the authoring cards of draft.propose_change (PROPOSAL) and preview.request (PREVIEW_RECEIPT).
/** One authoring card (S4), at the sequence of the `tool.call.completed` that carried it. */
export interface AuthoringCardEntry {
  /** `authoring:<task_id>/<tool_call_id>` (S12-P13: a call id is unique within its task only). */
  key: string;
  toolCallId: string;
  toolName: string;
  card: AiNativeProposalCard | AiNativePreviewReceiptCard;
  sequence: number;
  atUtcMs: number;
}
// end S4-A1

// S10-A1 (F8-06): the agent's experiment plan cards (`experiments.prepare` / steer tools), drawn on 04 beside the plan read.
/** One EXPERIMENT_PLAN card, at the sequence of the `tool.call.completed` that carried it. */
export interface PlanCardEntry {
  /** `plan:<task_id>/<tool_call_id>` (S12-P13: a call id is unique within its task only). */
  key: string;
  toolCallId: string;
  toolName: string;
  card: AiNativeExperimentPlanCard;
  sequence: number;
  atUtcMs: number;
}

/** The experiment plan card a `tool.call.completed` payload carries, when it carries one. */
export function planCardOf(payload: ToolCallCompletedPayload): AiNativeExperimentPlanCard | null {
  const card = payload.card as { kind?: string } | undefined | null;
  return card !== undefined && card !== null && card.kind === "EXPERIMENT_PLAN" ? (card as AiNativeExperimentPlanCard) : null;
}
// end S10-A1

/** The last stopped or failed attempt, while no later attempt started. `turnId` is the AGENT turn a retry targets. */
export interface RecoverPoint {
  turnId: string | null;
  taskId: string | null;
  attemptId: string | null;
  sequence: number;
}

export interface ConversationProjection {
  lastSeq: number;
  turns: ConversationTurn[];
  /** Latest known copy of each interaction, by id. */
  interactions: Record<string, Interaction>;
  /** Interaction ids in the order they were asked. */
  interactionOrder: string[];
  /** The sequence each interaction was asked at (its render position). */
  interactionAt: Record<string, number>;
  /** Evidence cards in the order their tool calls completed (NA-05). */
  evidence: EvidenceEntry[];
  /** Read receipts in the order their tool calls completed (S2). */
  receipts: ReceiptEntry[];
  /** Analysis receipts in the order their tool calls completed (S3). */
  analysisReceipts: AnalysisReceiptEntry[];
  /** S4-A1: proposal and preview receipt cards in the order their tool calls completed. */
  authoringCards: AuthoringCardEntry[];
  /** S10-A1 (F8-06): experiment plan cards in the order their tool calls completed (optional: older projections lack it). */
  planCards?: PlanCardEntry[];
  activity: ActivityRow[];
  /** The most recent failed attempt, while no later turn superseded it. */
  lastFailure: (RecoverPoint & { payload: TurnFailedPayload }) | null;
  /** The most recent stopped attempt of the latest task (DX-39), while no later attempt started. */
  lastCancelled: (RecoverPoint & { requestedBy: string }) | null;
  /** Shown verbatim (HF-V1-05): a test adapter is never labelled a provider. */
  runtimeLabel: RuntimeLabel | null;
}

export const EMPTY_PROJECTION: ConversationProjection = {
  lastSeq: 0,
  turns: [],
  interactions: {},
  interactionOrder: [],
  interactionAt: {},
  evidence: [],
  receipts: [],
  analysisReceipts: [],
  authoringCards: [],
  planCards: [], // S10-A1
  activity: [],
  lastFailure: null,
  lastCancelled: null,
  runtimeLabel: null,
};

function attemptBase(event: Pick<AiNativeEvent, "attempt_id" | "turn_id" | "event_id">): string {
  return `agent:${event.attempt_id ?? event.turn_id ?? event.event_id}`;
}

function segmentsOf(turns: readonly ConversationTurn[], base: string): ConversationTurn[] {
  return turns.filter((turn) => turn.role === "AGENT" && (turn.key === base || turn.key.startsWith(`${base}#`)));
}

function patchTurn(turns: ConversationTurn[], key: string, patch: (turn: ConversationTurn) => ConversationTurn): ConversationTurn[] {
  return turns.map((turn) => (turn.key === key ? patch(turn) : turn));
}

/** Is anything (another turn, a question card) placed after this entry? */
function hasLaterEntry(state: ConversationProjection, order: number): boolean {
  return (
    state.turns.some((turn) => turn.order > order) ||
    Object.values(state.interactionAt).some((at) => at > order) ||
    state.evidence.some((entry) => entry.sequence > order) ||
    state.receipts.some((entry) => entry.sequence > order) ||
    state.analysisReceipts.some((entry) => entry.sequence > order)
  );
}

/** The first segment of an attempt (with the user-turn placeholder when the message is out of view). */
function openAttempt(state: ConversationProjection, event: AiNativeEvent, stepIndex: number): ConversationProjection {
  const base = attemptBase(event);
  let turns = state.turns;
  /* The user's message of this task is not in this view (history cut): keep its
     place with a typed absence. Never borrow the agent turn id for it (DX-35). */
  if (event.task_id && !turns.some((turn) => turn.role === "USER" && turn.taskId === event.task_id)) {
    turns = [
      ...turns,
      {
        key: `user-task:${event.task_id}`,
        role: "USER",
        turnId: null,
        taskId: event.task_id,
        attemptId: null,
        attemptIndex: 1,
        clientMessageId: null,
        text: null,
        status: "COMPLETED",
        atUtcMs: null,
        failure: null,
        stepIndex: 0,
        continuation: false,
        order: event.sequence - 0.5,
      },
    ];
  }
  const attempts = new Set(
    event.turn_id ? turns.filter((turn) => turn.role === "AGENT" && turn.turnId === event.turn_id).map((turn) => turn.attemptId) : [],
  );
  return {
    ...state,
    turns: [
      ...turns,
      {
        key: base,
        role: "AGENT",
        turnId: event.turn_id,
        taskId: event.task_id,
        attemptId: event.attempt_id,
        attemptIndex: attempts.size + 1,
        clientMessageId: null,
        text: null,
        status: "STREAMING",
        atUtcMs: event.created_at_utc_ms,
        failure: null,
        stepIndex,
        continuation: false,
        order: event.sequence,
      },
    ],
  };
}

/**
 * The segment of this attempt that carries `stepIndex`, created when needed.
 * Returns the projection and the segment's key.
 */
function ensureSegment(state: ConversationProjection, event: AiNativeEvent, stepIndex: number | null): { state: ConversationProjection; key: string } {
  const base = attemptBase(event);
  const segments = segmentsOf(state.turns, base);
  const current = segments[segments.length - 1];
  if (!current) {
    const next = openAttempt(state, event, stepIndex ?? 0);
    return { state: next, key: base };
  }
  if (stepIndex === null || stepIndex <= current.stepIndex) return { state, key: current.key };
  /* A step that produced no text and has nothing after it (a tool round) is reused. */
  if ((current.text === null || current.text.length === 0) && !hasLaterEntry(state, current.order)) {
    return {
      state: { ...state, turns: patchTurn(state.turns, current.key, (turn) => ({ ...turn, stepIndex, status: "STREAMING" })) },
      key: current.key,
    };
  }
  const key = `${base}#${stepIndex}`;
  return {
    state: {
      ...state,
      turns: [
        ...state.turns,
        {
          ...current,
          key,
          text: null,
          status: "STREAMING",
          atUtcMs: event.created_at_utc_ms,
          failure: null,
          stepIndex,
          continuation: true,
          order: event.sequence,
          refusedCalls: undefined, // S12-A3I: drawn once, on the segment that made the call
        },
      ],
    },
    key,
  };
}

/**
 * The USER turn as the server accepted it (DX-29). It binds the reader's own
 * local copy (same client message id) or fills a placeholder, so a message is
 * shown once whether the receipt, the stream or a reload brings it first. The
 * entry keeps its place.
 */
function acceptUserTurn(turns: ConversationTurn[], payload: TurnAcceptedPayload, sequence: number): ConversationTurn[] {
  const accepted: ConversationTurn = {
    key: `user:${payload.turn_id}`,
    role: "USER",
    turnId: payload.turn_id,
    taskId: payload.task_id,
    attemptId: null,
    attemptIndex: 1,
    clientMessageId: payload.client_message_id,
    text: payload.text,
    status: "COMPLETED",
    atUtcMs: payload.created_at_utc_ms,
    failure: null,
    stepIndex: 0,
    continuation: false,
    order: sequence,
  };
  const index = turns.findIndex(
    (turn) =>
      turn.role === "USER" &&
      (turn.turnId === payload.turn_id ||
        turn.key === `local:${payload.client_message_id}` ||
        turn.key === `user-task:${payload.task_id}`),
  );
  if (index === -1) return [...turns, accepted];
  return turns.map((turn, at) => (at === index ? { ...accepted, order: turn.order } : turn));
}

/** The task of the latest user message in view; a stop of an older task offers no retry. */
function latestUserTask(turns: readonly ConversationTurn[]): string | null {
  let latest: ConversationTurn | null = null;
  for (const turn of turns) if (turn.role === "USER" && (latest === null || turn.order > latest.order)) latest = turn;
  return latest?.taskId ?? null;
}

/** The evidence card a `tool.call.completed` payload carries, when it carries one of the known kind. */
export function evidenceCardOf(payload: ToolCallCompletedPayload): AiNativeEvidenceCard | null {
  const card = payload.card;
  return card !== undefined && card !== null && card.kind === "EVIDENCE" ? card : null;
}

/** The read receipt a `tool.call.completed` payload carries, when it carries one (S2). */
export function readReceiptOf(payload: ToolCallCompletedPayload): AiNativeReadReceipt | null {
  const card = payload.card;
  return card !== undefined && card !== null && card.kind === "READ_RECEIPT" ? card : null;
}

/** The analysis receipt a `tool.call.completed` payload carries, when it carries one (S3). */
export function analysisReceiptOf(payload: ToolCallCompletedPayload): AiNativeAnalysisReceipt | null {
  const card = payload.card;
  return card !== undefined && card !== null && card.kind === "ANALYSIS_RECEIPT" ? card : null;
}

// S4-A1
/** The proposal or preview receipt card a `tool.call.completed` payload carries, when it carries one (S4). */
export function authoringCardOf(payload: ToolCallCompletedPayload): AiNativeProposalCard | AiNativePreviewReceiptCard | null {
  const card = payload.card;
  return card !== undefined && card !== null && (card.kind === "PROPOSAL" || card.kind === "PREVIEW_RECEIPT") ? card : null;
}
// end S4-A1

/** Applies one typed event. Idempotent by sequence. */
export function applyEvent(state: ConversationProjection, event: AiNativeEvent): ConversationProjection {
  if (event.sequence <= state.lastSeq) return state;
  const row = activityRow(event);
  let next: ConversationProjection = {
    ...state,
    lastSeq: event.sequence,
    activity: row ? [...state.activity, row] : state.activity,
  };

  switch (event.type) {
    case "turn.accepted":
      next = { ...next, turns: acceptUserTurn(next.turns, event.payload, event.sequence) };
      break;
    case "turn.started": {
      const { state: opened, key } = ensureSegment(next, event, event.payload.step_index);
      next = {
        ...opened,
        turns: patchTurn(opened.turns, key, (turn) => ({ ...turn, status: "STREAMING" })),
        runtimeLabel: event.payload.runtime_label,
        lastFailure: null,
        lastCancelled: null,
      };
      break;
    }
    case "text.delta": {
      const { state: opened, key } = ensureSegment(next, event, event.payload.step_index);
      next = {
        ...opened,
        turns: patchTurn(opened.turns, key, (turn) => ({
          ...turn,
          text: (turn.text ?? "") + event.payload.text,
          status: turn.status === "COMPLETED" ? turn.status : "STREAMING",
        })),
      };
      break;
    }
    case "turn.completed": {
      const { state: opened, key } = ensureSegment(next, event, null);
      next = { ...opened, turns: patchTurn(opened.turns, key, (turn) => ({ ...turn, status: "COMPLETED" })) };
      break;
    }
    case "turn.failed": {
      const { state: opened, key } = ensureSegment(next, event, null);
      next = {
        ...opened,
        turns: patchTurn(opened.turns, key, (turn) => ({ ...turn, status: "FAILED", failure: event.payload })),
        lastFailure: { turnId: event.turn_id, taskId: event.task_id, attemptId: event.attempt_id, sequence: event.sequence, payload: event.payload },
        lastCancelled: null,
      };
      break;
    }
    case "turn.cancelled": {
      const { state: opened, key } = ensureSegment(next, event, null);
      const latestTask = latestUserTask(opened.turns);
      next = {
        ...opened,
        turns: patchTurn(opened.turns, key, (turn) => ({ ...turn, status: "CANCELLED" })),
        /* Only the latest task's stop offers Retry: a superseded task's stop arrives after the new message. */
        lastCancelled:
          latestTask === null || latestTask === event.task_id
            ? { turnId: event.turn_id, taskId: event.task_id, attemptId: event.attempt_id, sequence: event.sequence, requestedBy: event.payload.requested_by }
            : opened.lastCancelled,
        lastFailure: latestTask === null || latestTask === event.task_id ? null : opened.lastFailure,
      };
      break;
    }
    case "interaction.requested": {
      const interaction = event.payload.interaction;
      const known = next.interactions[interaction.interaction_id];
      if (!known || known.revision <= interaction.revision) {
        const fresh = !next.interactionOrder.includes(interaction.interaction_id);
        next = {
          ...next,
          interactions: { ...next.interactions, [interaction.interaction_id]: interaction },
          interactionOrder: fresh ? [...next.interactionOrder, interaction.interaction_id] : next.interactionOrder,
          interactionAt: fresh ? { ...next.interactionAt, [interaction.interaction_id]: event.sequence } : next.interactionAt,
        };
      }
      break;
    }
    case "tool.call.completed": {
      const payload = event.payload as ToolCallCompletedPayload;
      /* S12-P13: a call is its task plus its id (ids repeat across tasks, e.g. the scripted adapter's per-step ids):
         a second read in a later task draws its own card; a second event naming the same call in the same task never does. */
      const call = callKeyOf(event.task_id, payload.tool_call_id);
      // S12-A3I: a call the gateway did not complete is drawn on its attempt's latest segment (once per call).
      if (payload.outcome !== "SUCCEEDED") {
        const segment = segmentsOf(next.turns, attemptBase(event)).at(-1);
        if (segment && !(segment.refusedCalls ?? []).some((item) => item.key === call)) {
          const refused: RefusedCall = { key: call, name: payload.name, outcome: payload.outcome, failureCode: payload.failure_code, summary: payload.summary };
          next = { ...next, turns: patchTurn(next.turns, segment.key, (turn) => ({ ...turn, refusedCalls: [...(turn.refusedCalls ?? []), refused] })) };
        }
      }
      const card = evidenceCardOf(payload);
      /* One card per tool call: a second event naming the same call never draws it twice. */
      if (card !== null && !next.evidence.some((entry) => entry.key === `evidence:${call}`)) {
        next = {
          ...next,
          evidence: [
            ...next.evidence,
            { key: `evidence:${call}`, toolCallId: payload.tool_call_id, card, sequence: event.sequence, atUtcMs: event.created_at_utc_ms },
          ],
        };
      }
      const receipt = readReceiptOf(payload);
      if (receipt !== null && !next.receipts.some((entry) => entry.key === `receipt:${call}`)) {
        next = {
          ...next,
          receipts: [
            ...next.receipts,
            {
              key: `receipt:${call}`,
              toolCallId: payload.tool_call_id,
              toolName: payload.name,
              outcome: payload.outcome,
              receipt,
              sequence: event.sequence,
              atUtcMs: event.created_at_utc_ms,
              taskId: event.task_id,
              turnId: event.turn_id,
            },
          ],
        };
      }
      const analysis = analysisReceiptOf(payload);
      if (analysis !== null && !next.analysisReceipts.some((entry) => entry.key === `analysis:${call}`)) {
        next = {
          ...next,
          analysisReceipts: [
            ...next.analysisReceipts,
            {
              key: `analysis:${call}`,
              toolCallId: payload.tool_call_id,
              toolName: payload.name,
              outcome: payload.outcome,
              receipt: analysis,
              sequence: event.sequence,
              atUtcMs: event.created_at_utc_ms,
            },
          ],
        };
      }
      // S4-A1
      const authoring = authoringCardOf(payload);
      if (authoring !== null && !(next.authoringCards ?? []).some((entry) => entry.key === `authoring:${call}`)) {
        next = {
          ...next,
          authoringCards: [
            ...(next.authoringCards ?? []),
            { key: `authoring:${call}`, toolCallId: payload.tool_call_id, toolName: payload.name, card: authoring, sequence: event.sequence, atUtcMs: event.created_at_utc_ms },
          ],
        };
      }
      // end S4-A1
      // S10-A1 (F8-06)
      const plan = planCardOf(payload);
      if (plan !== null && !(next.planCards ?? []).some((entry) => entry.key === `plan:${call}`)) {
        next = {
          ...next,
          planCards: [...(next.planCards ?? []), { key: `plan:${call}`, toolCallId: payload.tool_call_id, toolName: payload.name, card: plan, sequence: event.sequence, atUtcMs: event.created_at_utc_ms }],
        };
      }
      // end S10-A1
      break;
    }
    case "interaction.answered": {
      const known = next.interactions[event.payload.interaction_id];
      if (known) {
        next = {
          ...next,
          interactions: {
            ...next.interactions,
            [known.interaction_id]: {
              ...known,
              status: event.payload.status,
              answered_at_utc_ms: event.payload.answered_at_utc_ms,
            },
          },
        };
      }
      break;
    }
    default:
      break;
  }
  return next;
}

/** An event row whose type this client does not know: the cursor advances, nothing is parsed. */
export function applyUnknown(state: ConversationProjection, sequence: number, type: string): ConversationProjection {
  if (sequence <= state.lastSeq) return state;
  return { ...state, lastSeq: sequence, activity: [...state.activity, unknownActivityRow(sequence, type)] };
}

/** Applies an Activity page item, which may carry a type newer than this client. */
export function applyActivityItem(state: ConversationProjection, item: AiNativeEvent): ConversationProjection {
  const type = (item as { type: string }).type;
  if (!(KNOWN_EVENT_TYPES as readonly string[]).includes(type)) return applyUnknown(state, item.sequence, type);
  return applyEvent(state, item);
}

/**
 * The server's copy of an interaction after a reply (B7): it carries the
 * recorded answers, which `interaction.answered` does not. Never older than
 * the copy in hand; never adds a card this view was not asked.
 */
export function adoptInteraction(state: ConversationProjection, interaction: Interaction): ConversationProjection {
  const known = state.interactions[interaction.interaction_id];
  if (!known || known.revision > interaction.revision) return state;
  return { ...state, interactions: { ...state.interactions, [interaction.interaction_id]: { ...known, ...interaction } } };
}

/** The reader's own message while its receipt is pending. */
export function addLocalUserTurn(state: ConversationProjection, clientMessageId: string, text: string): ConversationProjection {
  return {
    ...state,
    turns: [
      ...state.turns,
      {
        key: `local:${clientMessageId}`,
        role: "USER",
        turnId: null,
        taskId: null,
        attemptId: null,
        attemptIndex: 1,
        clientMessageId,
        text,
        status: "SENDING",
        atUtcMs: null,
        failure: null,
        stepIndex: 0,
        continuation: false,
        order: state.lastSeq + 0.75,
      },
    ],
  };
}

/** Removes a local turn whose send was refused (the composer keeps the text). */
export function dropLocalTurn(state: ConversationProjection, clientMessageId: string): ConversationProjection {
  return { ...state, turns: state.turns.filter((turn) => turn.key !== `local:${clientMessageId}`) };
}

/**
 * Binds a local turn to the server's receipt. `receipt.turn` is the USER turn
 * (DX-35). If an event already introduced this turn id (the stream can be
 * faster than the 202), the local copy gives that row its text and goes away,
 * so the turn is never shown twice.
 */
export function adoptReceipt(state: ConversationProjection, clientMessageId: string, receipt: TurnReceipt): ConversationProjection {
  const turnId = receipt.turn.turn_id;
  const taskId = receipt.task.task_id;
  const local = state.turns.find((turn) => turn.key === `local:${clientMessageId}`);
  const existing = state.turns.find((turn) => turn.role === "USER" && turn.turnId === turnId && turn.key !== `local:${clientMessageId}`);
  const sentText = receipt.turn.text ?? local?.text ?? null;
  if (existing) {
    return {
      ...state,
      turns: state.turns
        .filter((turn) => turn.key !== `local:${clientMessageId}`)
        .map((turn) => (turn === existing ? { ...turn, text: turn.text ?? sentText, clientMessageId, taskId } : turn)),
    };
  }
  const placeholder = local ? state.turns.find((turn) => turn.key === `user-task:${taskId}`) : undefined;
  return {
    ...state,
    turns: state.turns
      /* A typed-absence placeholder for this task is the same message: the local copy replaces it, in its place. */
      .filter((turn) => turn !== placeholder)
      .map((turn) =>
        turn.key === `local:${clientMessageId}`
          ? {
              ...turn,
              key: `user:${turnId}`,
              turnId,
              taskId,
              text: sentText,
              status: receipt.turn.status,
              atUtcMs: receipt.turn.created_at_utc_ms,
              order: placeholder ? Math.min(placeholder.order, turn.order) : turn.order,
            }
          : turn,
      ),
  };
}

/** One rendered entry of the conversation, in sequence order (B1). */
export type ConversationEntry =
  | { kind: "turn"; order: number; turn: ConversationTurn; separated: boolean }
  | { kind: "interaction"; order: number; interaction: Interaction }
  | { kind: "evidence"; order: number; evidence: EvidenceEntry }
  | { kind: "recover"; order: number; recover: "FAILED" | "STOPPED" };

/**
 * The conversation as it is drawn: user messages, agent segments, question
 * cards, evidence cards and the one live recover card, sorted by the sequence that introduced
 * each. An empty segment of an attempt that continued later is not drawn
 * (nothing to read in it). A continuation segment is `separated`.
 */
export function conversationEntries(state: ConversationProjection): ConversationEntry[] {
  const entries: ConversationEntry[] = [];
  for (const turn of state.turns) {
    /* A later step began, so this empty step is over even when no turn.completed closed it (a tool round before a card). */
    if (turn.role === "AGENT" && (turn.status === "COMPLETED" || turn.status === "STREAMING") && (turn.text === null || turn.text.length === 0)) {
      const base = turn.key.split("#")[0];
      const later = segmentsOf(state.turns, base).some((other) => other.stepIndex > turn.stepIndex);
      if (later) continue;
    }
    entries.push({ kind: "turn", order: turn.order, turn, separated: turn.continuation });
  }
  for (const id of state.interactionOrder) {
    const interaction = state.interactions[id];
    if (interaction) entries.push({ kind: "interaction", order: state.interactionAt[id] ?? state.lastSeq, interaction });
  }
  for (const entry of state.evidence) entries.push({ kind: "evidence", order: entry.sequence, evidence: entry });
  if (state.lastFailure) entries.push({ kind: "recover", order: state.lastFailure.sequence + 0.25, recover: "FAILED" });
  else if (state.lastCancelled) entries.push({ kind: "recover", order: state.lastCancelled.sequence + 0.25, recover: "STOPPED" });
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((left, right) => left.entry.order - right.entry.order || left.index - right.index)
    .map(({ entry }) => entry);
}

/** S12-P23 (F45): who stopped a turn, from its `turn.cancelled` (a policy stop is not the person's). */
export function stoppedByLine(requestedBy: string): string {
  return requestedBy === "USER" ? "stopped by you" : `stopped by ${requestedBy.toLowerCase()}`;
}

/**
 * The agent turn `Retry turn` targets (DX-30, DX-39): the turn of the last
 * failed or stopped attempt, while no later attempt started. Null when
 * nothing failed or stopped, or the event names no turn.
 */
export function retryTarget(state: ConversationProjection): string | null {
  return state.lastFailure?.turnId ?? state.lastCancelled?.turnId ?? null;
}

/** The user's text of the task a failure or stop belongs to, when this view knows it (shown, never re-sent). */
export function failedTurnText(state: ConversationProjection): string | null {
  const point = state.lastFailure ?? state.lastCancelled;
  if (!point || point.taskId === null) return null;
  const user = state.turns.find((turn) => turn.role === "USER" && turn.taskId === point.taskId);
  return user?.text ?? null;
}

/**
 * The reply affordance one question card uses (F3 N3). The snapshot decides
 * once its `event_cursor` has reached the `interaction.requested` event that
 * asked this question. Before that the snapshot predates the card and its
 * `INTERACTION_STALE` would be about an older state, so an `AWAITING_USER`
 * card gets the reply action on the event's word, with the snapshot's own
 * revision fence when it has one. The server still re-checks every reply
 * (`409 AI_NATIVE_INTERACTION_SUPERSEDED`); nothing here marks an answer
 * recorded before the server says so.
 */
export function replyAffordanceFor(
  actions: readonly ActionAffordance[] | null,
  snapshotCursor: number | null,
  interaction: Interaction,
  askedAt: number | null,
): ActionAffordance | null {
  if (actions === null) return null;
  const listed =
    actions.find((action) => action.action_id === "interactions.reply" && action.target_ref === interaction.interaction_id) ??
    actions.find((action) => action.action_id === "interactions.reply") ??
    null;
  const snapshotPredatesCard = askedAt !== null && snapshotCursor !== null && snapshotCursor < askedAt;
  if (!snapshotPredatesCard || interaction.status !== "AWAITING_USER") return listed;
  if (listed !== null && listed.enabled && listed.target_ref === interaction.interaction_id) return listed;
  return {
    action_id: "interactions.reply",
    target_ref: interaction.interaction_id,
    context_revision: listed?.context_revision ?? interaction.context_revision,
    enabled: true,
    reason_code: "AI_NATIVE_REASON_NONE",
    required_inputs: ["answers"],
    approval_requirement: "NONE",
    effect_class: "CONTEXT_ONLY",
    cost_summary: null,
    navigation_target: null,
  };
}
