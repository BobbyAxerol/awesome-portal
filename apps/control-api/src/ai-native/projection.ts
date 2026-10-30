/**
 * Row → public DTO projections of the AI Native session API.
 *
 * Each projection only renames and narrows: it never invents a state, never
 * fills a missing counter with 0, and never forwards a column the contract
 * does not name (no bridge interaction ref, no context plan, no request key,
 * no tool output). The session snapshot is a projection of persisted facts,
 * not a second authority.
 */

import type {
  AiNativeActionAffordance,
  AiNativeProposalAxisState,
  AiNativeEvent,
  AiNativeInteraction,
  AiNativeSession,
  AiNativeSessionSnapshot,
  AiNativeTask,
  AiNativeTurn,
  AiNativeTurnAttempt,
  AiNativeEvidenceSourceKind,
} from "./session.contract";
// S11-C4 (BR-34, F5-30)
import {
  AiNativeToolCardSchema,
  type AiNativeContextRef,
  type AiNativeEvidenceAxis,
  type AiNativeEvidenceDetail,
  type AiNativeReadLane,
  type AiNativeToolCard,
} from "./session.contract";
import { availableActions } from "./gateway/policy";
import type {
  AttemptRow,
  EventRow,
  InteractionRow,
  SessionContextRow,
  SessionListRow,
  SessionRow,
  SessionTallies,
  SessionUsageRow,
  TaskRow,
  TurnRow,
} from "./session.store";
import { aggregateUsage, coveredAvailability } from "./usage/usage-consumer";

export function toPublicSession(row: SessionRow, tallies: SessionTallies, taskState: AiNativeTask["state"] | null): AiNativeSession {
  return {
    session_id: row.session_id,
    workspace_id: row.workspace_id,
    title: row.title,
    mode: row.mode,
    status: row.status,
    context_revision: row.context_revision,
    snapshot_revision: row.snapshot_revision,
    event_cursor: tallies.event_cursor,
    task_state: taskState,
    counts: { turns: tallies.turns, tasks_active: tallies.tasks_active, interactions_awaiting: tallies.interactions_awaiting },
    created_at_utc_ms: row.created_at,
    updated_at_utc_ms: row.updated_at,
    last_activity_at_utc_ms: row.last_activity_at,
  };
}

export function toPublicSessionListItem(row: SessionListRow): AiNativeSession {
  return toPublicSession(row, row, row.task_state);
}

export function toPublicTask(row: TaskRow): AiNativeTask {
  return {
    task_id: row.task_id,
    session_id: row.session_id,
    kind: row.kind,
    state: row.state,
    state_reason: row.state_reason,
    binding: {
      context_revision: row.binding.context_revision,
      context_manifest_id: row.binding.context_manifest_id,
      mode: row.binding.mode,
      pinned_refs: row.binding.pinned_refs,
    },
    created_at_utc_ms: row.created_at,
    updated_at_utc_ms: row.updated_at,
    stopped_at_utc_ms: row.stopped_at,
  };
}

export function toPublicTurn(row: TurnRow): AiNativeTurn {
  return {
    turn_id: row.turn_id,
    task_id: row.task_id,
    session_id: row.session_id,
    role: row.role,
    client_message_id: row.client_message_id,
    text: row.text,
    context_manifest_id: row.context_manifest_ref,
    status: row.status,
    created_at_utc_ms: row.created_at,
    completed_at_utc_ms: row.completed_at,
  };
}

export function toPublicAttempt(row: AttemptRow): AiNativeTurnAttempt {
  return {
    attempt_id: row.attempt_id,
    turn_id: row.turn_id,
    ordinal: row.ordinal,
    bridge_version: row.bridge_version,
    status: row.status,
    terminal_reason: row.terminal_reason,
    prefix_fingerprint: row.prefix_fingerprint,
    started_at_utc_ms: row.started_at,
    ended_at_utc_ms: row.ended_at,
  };
}

export function toPublicInteraction(row: InteractionRow): AiNativeInteraction {
  const card = row.card as { title: string; questions: AiNativeInteraction["questions"]; approval?: AiNativeInteraction["approval"] };
  const answer = row.answer as { answers?: AiNativeInteraction["answers"] } | null;
  if (row.kind === "APPROVAL") {
    // S3-B1 (DX-97): the estimate and allowance are public; the stored request (`card.pending`) never leaves the server.
    return {
      schema_version: "ai_native.user_interaction.v1",
      interaction_id: row.interaction_id,
      task_id: row.task_id,
      turn_id: row.turn_id,
      revision: row.revision,
      context_revision: row.context_revision,
      kind: "approval",
      status: row.status,
      title: card.title,
      questions: card.questions,
      effect: "GRANT_ONE_ANALYSIS",
      answers: answer?.answers && answer.answers.length > 0 ? answer.answers : null,
      answered_at_utc_ms: row.answered_at,
      created_at_utc_ms: row.created_at,
      ...(card.approval ? { approval: card.approval } : {}),
      ...expiryOf(row), // S11-K2 (A: 5.5)
      ...cancellationOf(row), // S12-P2A (QF-SH-13)
    };
  }
  return {
    schema_version: "ai_native.user_interaction.v1",
    interaction_id: row.interaction_id,
    task_id: row.task_id,
    turn_id: row.turn_id,
    revision: row.revision,
    context_revision: row.context_revision,
    kind: row.kind === "CLARIFICATION" ? "clarification" : "suggestion",
    status: row.status,
    title: card.title,
    questions: card.questions,
    effect: "CONTEXT_ONLY",
    answers: answer?.answers && answer.answers.length > 0 ? answer.answers : null,
    answered_at_utc_ms: row.answered_at,
    created_at_utc_ms: row.created_at,
    ...expiryOf(row), // S11-K2 (A: 5.5)
    ...cancellationOf(row), // S12-P2A (QF-SH-13)
  };
}

/** S11-K2 (A: 5.5): the public expiry of an EXPIRED card (absent on every other status). */
function expiryOf(row: InteractionRow): Pick<AiNativeInteraction, "expiry"> {
  if (row.status !== "EXPIRED") return {};
  return { expiry: { reason_code: "INTERACTION_TTL_ELAPSED", expired_at_utc_ms: row.expired_at ?? row.created_at } };
}

/** S12-P2A (QF-SH-13): when a CANCELLED card was cancelled (absent on every other status). */
function cancellationOf(row: InteractionRow): Pick<AiNativeInteraction, "cancellation"> {
  if (row.status !== "CANCELLED") return {};
  return { cancellation: { cancelled_at_utc_ms: row.cancelled_at ?? row.created_at } };
}

export function toPublicEvent(row: EventRow): AiNativeEvent {
  return {
    schema_version: "ai_native.event.v1",
    event_id: row.event_id,
    session_id: row.session_id,
    sequence: row.sequence,
    task_id: row.task_id,
    turn_id: row.turn_id,
    attempt_id: row.attempt_id,
    created_at_utc_ms: row.created_at,
    type: row.type,
    payload: row.payload,
  } as AiNativeEvent;
}

export interface SnapshotFacts {
  session: SessionRow;
  context: SessionContextRow;
  tallies: SessionTallies;
  latestTask: TaskRow | null;
  latestAgentTurn: TurnRow | null;
  latestAttempt: AttemptRow | null;
  awaiting: InteractionRow[];
  usage: SessionUsageRow[];
  /* S12-P16 (DX-369 b): the session's attempts, so a total never reads REPORTED past one that reported nothing (absent → receipts only). */
  attempts?: ReadonlyArray<{ attempt_id: string }>;
  viewContextId: string | null;
  now: number;
  /** NA-05: the kind of the bound evidence reader; null/absent when none is bound. */
  evidenceSource?: AiNativeEvidenceSourceKind | null;
}

export function buildSnapshot(facts: SnapshotFacts): AiNativeSessionSnapshot {
  const task = facts.latestTask;
  const awaitingForTask = facts.awaiting.find((row) => row.task_id === task?.task_id) ?? null;
  const attention: AiNativeSessionSnapshot["pending_attention"] = facts.awaiting.map((row) => ({ kind: "INTERACTION" as const, ref: row.interaction_id }));
  /* DX-47: a failed model attempt leaves the task WAITING_INPUT when it can be
     retried or answered, FAILED when it cannot; both are a provider failure to attend to. */
  if ((task?.state === "FAILED" || task?.state === "WAITING_INPUT") && facts.latestAttempt?.status === "FAILED") {
    attention.push({ kind: "PROVIDER_FAILED", ref: facts.latestAttempt.attempt_id });
  }
  if (task?.state === "STOPPED") attention.push({ kind: "STOPPED", ref: task.task_id });
  const usage = aggregateUsage(facts.usage);
  return {
    schema_version: "ai_native.session_snapshot.v1",
    session_id: facts.session.session_id,
    view_context_id: facts.viewContextId,
    snapshot_revision: facts.session.snapshot_revision,
    event_cursor: facts.tallies.event_cursor,
    server_time_utc_ms: facts.now,
    observed_at_utc_ms: facts.session.updated_at,
    workspace_id: facts.session.workspace_id,
    context: {
      revision: facts.context.context_revision,
      mode: facts.context.mode,
      manifest: facts.context.manifest,
      pinned_refs: facts.context.pinned_refs,
    },
    selected: {
      task_id: task?.task_id ?? null,
      turn_id: facts.latestAgentTurn?.turn_id ?? null,
      run_ref: null,
      lane: null,
      revision: null,
    },
    axes: {
      task: task?.state ?? "IDLE",
      approval: "NONE",
      plan: null,
      node: null,
      run: null,
      evidence: "UNBOUND",
      review: "NOT_REQUESTED",
      proposal: null,
      draft_validation: "NOT_CHECKED",
    },
    counts: {
      turns: facts.tallies.turns,
      tasks_active: facts.tallies.tasks_active,
      interactions_awaiting: facts.tallies.interactions_awaiting,
    },
    available_actions: availableActions({
      contextRevision: facts.context.context_revision,
      taskId: task?.task_id ?? null,
      taskState: task?.state ?? null,
      awaitingInteractionId: awaitingForTask?.interaction_id ?? facts.awaiting[0]?.interaction_id ?? null,
      retryTurnId: retryableTurn(facts),
    }),
    pending_attention: attention.slice(0, 32),
    artifact_refs: [],
    usage_summary: {
      availability: coveredAvailability(usage.availability, (facts.attempts ?? []).map((attempt) => attempt.attempt_id), facts.usage),
      input_total_tokens: usage.counters.input_total_tokens,
      output_tokens: usage.counters.output_tokens,
    },
    ...(facts.evidenceSource ? { evidence_source: facts.evidenceSource } : {}),
  };
}

/**
 * The agent turn `Retry turn` may target (DX-30, DX-39, DX-47): the latest
 * task's agent turn when its last attempt FAILED or was CANCELLED. Null
 * otherwise — the service re-checks every retry.
 */
function retryableTurn(facts: SnapshotFacts): string | null {
  const attempt = facts.latestAttempt;
  const turn = facts.latestAgentTurn;
  if (!attempt || !turn || attempt.turn_id !== turn.turn_id) return null;
  return attempt.status === "FAILED" || attempt.status === "CANCELLED" ? turn.turn_id : null;
}

// ---------------------------------------------------------- S4-B1 · draft axes

/**
 * S4-B1 (DX-127): what the session snapshot needs to know about the session's
 * draft to offer the authoring affordances. `owned` is whether the actor may
 * write (V1: the draft owner only, DX-112); `locked` is a registered head
 * (DX-118); `proposal` is the latest proposal with its axis state.
 */
export interface DraftAffordanceInput {
  contextRevision: number;
  draft: { draft_id: string; head_seq: number; owned: boolean; locked: boolean } | null;
  proposal: { proposal_id: string; state: AiNativeProposalAxisState } | null;
}

/**
 * The five S4-B1 affordances (S4-B2 adds preview.request, authoring.validate
 * and alpha.register_draft). Every reason is a closed `AI_NATIVE_REASON_*`
 * value; `NONE` exactly when enabled. An affordance is a hint, never a
 * licence: each write is re-checked by its service (owner, CAS, lock, state).
 */
export function draftAffordances(input: DraftAffordanceInput): AiNativeActionAffordance[] {
  const base = {
    context_revision: input.contextRevision,
    approval_requirement: "NONE" as const,
    cost_summary: null,
    navigation_target: null,
    effect_class: "APPLY_WORKSPACE" as const,
  };
  const none = { enabled: true, reason_code: "AI_NATIVE_REASON_NONE" as const };
  const off = (reason_code: AiNativeActionAffordance["reason_code"], reason_detail?: string) =>
    ({ enabled: false, reason_code, ...(reason_detail ? { reason_detail } : {}) });
  const draft = input.draft;
  const writable = (): ReturnType<typeof off> | typeof none => {
    if (draft === null) return off("AI_NATIVE_REASON_NO_DRAFT");
    if (!draft.owned) return off("AI_NATIVE_REASON_PERMISSION", "only the draft owner writes in V1");
    if (draft.locked) return off("AI_NATIVE_REASON_HEAD_REGISTERED", "the head is registered · start a child draft");
    return none;
  };
  const proposal = input.proposal;
  const decide = (forReject: boolean): ReturnType<typeof off> | typeof none => {
    const gate = writable();
    if (!gate.enabled) return gate;
    if (proposal === null || proposal.state === "REJECTED" || proposal.state === "SUPERSEDED") return off("AI_NATIVE_REASON_NO_PROPOSAL");
    if (proposal.state === "ACCEPTED") return off("AI_NATIVE_REASON_ALREADY_APPLIED");
    if (proposal.state === "STALE" && !forReject) return off("AI_NATIVE_REASON_PROPOSAL_STALE", "the draft moved since this proposal");
    return none;
  };
  const restore = (): ReturnType<typeof off> | typeof none => {
    const gate = writable();
    if (!gate.enabled) return gate;
    return draft !== null && draft.head_seq > 1 ? none : off("AI_NATIVE_REASON_NOT_IN_PHASE", "no earlier checkpoint to restore");
  };
  return [
    { ...base, action_id: "drafts.create", target_ref: null, ...none, required_inputs: ["origin", "idempotency_key"] },
    { ...base, action_id: "drafts.save_revision", target_ref: draft?.draft_id ?? null, ...writable(),
      required_inputs: ["expected_head_revision_id", "source_text", "idempotency_key"] },
    { ...base, action_id: "draft.restore", target_ref: draft?.draft_id ?? null, ...restore(),
      required_inputs: ["restore_revision_id", "expected_head_revision_id", "idempotency_key"] },
    { ...base, action_id: "proposal.apply", target_ref: proposal?.proposal_id ?? null, ...decide(false),
      required_inputs: ["expected_head_revision_id", "payload_digest", "idempotency_key"] },
    { ...base, action_id: "proposal.reject", target_ref: proposal?.proposal_id ?? null, ...decide(true), required_inputs: ["idempotency_key"] },
  ];
}

// ---------------------------------------------------------- S11-C4 · screen 05 evidence scope (BR-34, F5-30)

/** Newest session events the evidence scope reads (the readout's window, `AI_NATIVE_MEMORY_READ_LIMITS.eventsScanned`). */
export const EVIDENCE_SCOPE_EVENTS_SCANNED = 2_000;
const LANE_PIN_PREFIX = "lane:";

/** The evidence lane a session's view context pins (`UI_SELECTION lane:<LANE>`); historical when it pins none. */
export function laneOfPins(pins: readonly AiNativeContextRef[]): AiNativeReadLane {
  for (const ref of pins) {
    if (ref.ref_kind !== "UI_SELECTION" || !ref.ref.startsWith(LANE_PIN_PREFIX)) continue;
    const lane = ref.ref.slice(LANE_PIN_PREFIX.length);
    if (lane === "HISTORICAL" || lane === "CURRENT_SOURCE") return lane;
  }
  return "HISTORICAL";
}

/** The pin edit `lane` on a context patch stands for: every lane pin unpinned, the lane pinned unless it is the historical default. */
export function lanePinEdit(pins: readonly AiNativeContextRef[], lane: AiNativeReadLane): { pin: AiNativeContextRef[]; unpin: AiNativeContextRef[] } {
  const unpin = pins.filter((ref) => ref.ref_kind === "UI_SELECTION" && ref.ref.startsWith(LANE_PIN_PREFIX));
  return { pin: lane === "HISTORICAL" ? [] : [{ ref_kind: "UI_SELECTION", ref: `${LANE_PIN_PREFIX}${lane}` }], unpin };
}

export interface EvidenceScope {
  run_id: string;
  lane: AiNativeReadLane;
  state: AiNativeEvidenceAxis;
  revision: string | null;
  detail: AiNativeEvidenceDetail | null;
}

/**
 * The evidence readiness of one run and lane from persisted
 * `tool.call.completed` cards (the rule screen 05 used in the browser,
 * DX-S2-A1-3): the newest `evidence_claims` READ_RECEIPT of that run and lane
 * (a receipt without a lane is historical), or the newest EVIDENCE card of
 * the run for the historical lane, whichever was persisted later. An absence
 * with a lane state → UNAVAILABLE_IN_LANE; a code starting `PENDING` →
 * PENDING; another absence → ABSENT with its code; a cut read → PARTIAL;
 * else AVAILABLE. Nothing read → NOT_OBSERVED. Pure; never a metric.
 */
export function evidenceScopeOf(events: readonly Pick<EventRow, "sequence" | "type" | "payload">[], runId: string, lane: AiNativeReadLane): EvidenceScope {
  let receipt: { sequence: number; card: Extract<AiNativeToolCard, { kind: "READ_RECEIPT" }> } | null = null;
  let evidence: { sequence: number; card: Extract<AiNativeToolCard, { kind: "EVIDENCE" }> } | null = null;
  for (const event of events) {
    if (event.type !== "tool.call.completed" || event.payload.card === undefined) continue;
    const parsed = AiNativeToolCardSchema.safeParse(event.payload.card);
    if (!parsed.success) continue;
    const card = parsed.data;
    if (card.kind === "READ_RECEIPT" && card.group === "evidence_claims" && card.ref.run_id === runId && (card.ref.lane ?? "HISTORICAL") === lane) {
      if (receipt === null || event.sequence > receipt.sequence) receipt = { sequence: event.sequence, card };
    } else if (card.kind === "EVIDENCE" && card.run_id === runId && lane === "HISTORICAL") {
      if (evidence === null || event.sequence > evidence.sequence) evidence = { sequence: event.sequence, card };
    }
  }
  const scope = { run_id: runId, lane };
  if (evidence !== null && (receipt === null || evidence.sequence > receipt.sequence)) {
    const card = evidence.card;
    const available = card.availability.state === "AVAILABLE";
    const code = available ? null : card.availability.reason_code ?? card.availability.state;
    return { ...scope, state: available ? (card.readiness === "COMPLETE" ? "AVAILABLE" : "PARTIAL") : code !== null && code.startsWith("PENDING") ? "PENDING" : "ABSENT",
      revision: card.revision, detail: { source: "EVIDENCE_CARD", read_at_utc_ms: card.read_at_utc_ms, code, lane_state: null } };
  }
  if (receipt === null) return { ...scope, state: "NOT_OBSERVED", revision: null, detail: null };
  const card = receipt.card;
  const detail = (code: string | null, laneState: string | null): AiNativeEvidenceDetail => ({ source: "READ_RECEIPT", read_at_utc_ms: card.read_at_utc_ms, code, lane_state: laneState });
  const revision = card.ref.revision ?? null;
  if (card.absence) {
    if (card.absence.lane_state) return { ...scope, state: "UNAVAILABLE_IN_LANE", revision, detail: detail(card.absence.code, card.absence.lane_state) };
    return { ...scope, state: card.absence.code.startsWith("PENDING") ? "PENDING" : "ABSENT", revision, detail: detail(card.absence.code, null) };
  }
  return { ...scope, state: !card.complete || card.truncated ? "PARTIAL" : "AVAILABLE", revision, detail: detail(null, null) };
}
// end S11-C4
