/**
 * Test-only payloads shaped by the generated contract types. Never imported by
 * product code (the boundary test checks that).
 */
import type { ActionAffordance, AiNativeEvent, Session, SessionListPage, SessionSnapshot } from "../api/types";

export const SID = "ses_aaaaaaaaaaaaaaaaaaaa";
export const TID = "tsk_aaaaaaaaaaaaaaaaaaaa";
export const TRN = "trn_aaaaaaaaaaaaaaaaaaaa";
export const ATT = "att_aaaaaaaaaaaaaaaaaaaa";
/** The AGENT turn of the same message (DX-35): never the user turn id. */
export const AGENT_TRN = "trn_bbbbbbbbbbbbbbbbbbbb";

const unbound = { state: "UNBOUND" as const, ref: null, digest: null, summary: null };

export function affordance(patch: Partial<ActionAffordance> = {}): ActionAffordance {
  return {
    action_id: "conversation.send",
    target_ref: null,
    context_revision: 1,
    enabled: true,
    reason_code: "AI_NATIVE_REASON_NONE",
    required_inputs: [],
    approval_requirement: "NONE",
    effect_class: "CHAT",
    cost_summary: null,
    navigation_target: null,
    ...patch,
  };
}

export function snapshot(patch: Partial<SessionSnapshot> = {}): SessionSnapshot {
  return {
    schema_version: "ai_native.session_snapshot.v1",
    session_id: SID,
    view_context_id: "view-1",
    snapshot_revision: 4,
    event_cursor: 0,
    server_time_utc_ms: 1760000000000,
    observed_at_utc_ms: 1760000000000,
    workspace_id: "ws1",
    context: {
      revision: 1,
      mode: "ASK",
      manifest: {
        actor: { state: "BOUND", ref: "actor-1", digest: null, summary: "signed-in actor" },
        intent: unbound,
        source: unbound,
        data: unbound,
        runtime: unbound,
        parameter: unbound,
        evaluation: unbound,
        evidence: unbound,
        ui: unbound,
        instruction: unbound,
      },
      pinned_refs: [],
    },
    selected: { task_id: null, turn_id: null, run_ref: null, lane: null, revision: null },
    axes: {
      task: "WAITING_INPUT",
      approval: "NONE",
      plan: null,
      node: null,
      run: null,
      evidence: "UNBOUND",
      review: "NOT_REQUESTED",
      proposal: null,
      draft_validation: "NOT_CHECKED",
    },
    counts: { turns: 0, tasks_active: 0, interactions_awaiting: 0 },
    available_actions: [affordance()],
    pending_attention: [],
    artifact_refs: [],
    usage_summary: { availability: "UNKNOWN", input_total_tokens: null, output_tokens: null },
    ...patch,
  };
}

export function session(patch: Partial<Session> = {}): Session {
  return {
    session_id: SID,
    workspace_id: "ws1",
    title: "Gate timing question",
    mode: "ASK",
    status: "ACTIVE",
    context_revision: 1,
    snapshot_revision: 4,
    event_cursor: 7,
    task_state: "WAITING_INPUT",
    counts: { turns: 3, tasks_active: 1, interactions_awaiting: 0 },
    created_at_utc_ms: 1760000000000,
    updated_at_utc_ms: 1760000000000,
    last_activity_at_utc_ms: 1760000900000,
    ...patch,
  };
}

export function listPage(items: Session[], patch: Partial<SessionListPage> = {}): SessionListPage {
  return {
    schema_version: "ai_native.session_list.v1",
    workspace_id: "ws1",
    items,
    next_cursor: null,
    coverage: "COMPLETE",
    etag: "\"list-1\"",
    as_of_utc_ms: 1760000900000,
    ...patch,
  };
}

let seq = 0;
export function resetSeq(): void {
  seq = 0;
}

function envelope(sequence: number) {
  return {
    schema_version: "ai_native.event.v1" as const,
    event_id: `evt_${String(sequence).padStart(20, "a").slice(-20)}`,
    session_id: SID,
    sequence,
    task_id: TID,
    turn_id: TRN,
    attempt_id: ATT,
    created_at_utc_ms: 1760000000000 + sequence * 1000,
  };
}

export function ev(type: AiNativeEvent["type"], payload: Record<string, unknown>, sequence?: number): AiNativeEvent {
  const s = sequence ?? (seq += 1);
  return { ...envelope(s), type, payload } as unknown as AiNativeEvent;
}

/** A Response for fetch mocks. */
export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(status === 304 ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}
