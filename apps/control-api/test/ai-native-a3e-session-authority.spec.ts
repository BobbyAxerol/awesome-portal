/**
 * A3-E · session authority of AI Native work (A3 §10.1–§10.2; DX-431,
 * DX-436 (1), DX-S12-P2A-1), no database.
 *
 * One test per row of the A3 §10.2 table, plus the binding itself:
 * - the binding a person's request writes names the Portal session id and
 *   the account generation, never a token or cookie;
 * - close tab / transient disconnect: nothing revokes, the turn finishes;
 * - Portal session expired / logout: no new tool, read or provider send on
 *   that session (the turn is cancelled by policy, task STOPPED with the
 *   reason, nothing dispatched or submitted); a card answered from a new
 *   live session continues under that session's binding;
 * - membership revoked: refused at the gateway (the S11-B2 path, kept) and
 *   by the binding rule the dispatch permit shares;
 * - provider stream open: a session that ends while the model streams gets
 *   no tool run from the buffered tool call and no submission;
 * - admitted QuantBT run: the session rule never cancels a run (model turn
 *   only, `quantbt_effect: NONE_MODEL_TURN_ONLY`);
 * - finite batch with a durable grant: logout does not stop it, an account
 *   generation change, an inactive person, a lost membership or the grant's
 *   expiry do (pure rule; the runner wiring is in the runner spec).
 * Fail-closed: with the reader wired an attempt with no binding is refused.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  authorityRefusal,
  grantBindingOf,
  parseAuthorityBinding,
  sessionBindingOf,
  type AiNativeAuthorityBinding,
  type AiNativeAuthorityFactsReader,
  type AuthorityFacts,
  type PortalSessionFacts,
} from "../src/ai-native/authority/session-authority";
import type {
  AgentBridgePort,
  BridgeEvent,
  BridgeRequest,
  CancelReason,
  InteractionResult,
  ToolResult,
  TurnHandle,
} from "../src/ai-native/bridge/contract";
import { DEFAULT_FIXTURE_DIR, FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { AttemptRow, OutboxRow } from "../src/ai-native/session.store";

const WS = "ws_a3e_auth";
const USER_ID = "usr_a3e_auth";
const T0 = 1_790_000_000_000;
const SESSION_A = { portalSessionId: "ses_a3eaaaaaaaaaaaaaaaaaaa", userGeneration: 3, absoluteExpiresAtUtcMs: T0 + 8 * 3_600_000 };
const SESSION_B = { portalSessionId: "ses_a3ebbbbbbbbbbbbbbbbbbb", userGeneration: 3, absoluteExpiresAtUtcMs: T0 + 8 * 3_600_000 };
const ACTOR_A = { actorUserId: USER_ID, authority: SESSION_A };
const ACTOR_B = { actorUserId: USER_ID, authority: SESSION_B };

class StepClock extends AiNativeClock {
  t = T0;
  override now(): number {
    this.t += 5;
    return this.t;
  }
}

/** The Portal facts as the reader would read them now; tests flip them between steps. */
class FakeFacts implements AiNativeAuthorityFactsReader {
  user: NonNullable<AuthorityFacts["user"]> | null = { status: "ACTIVE", mustChangePassword: false, sessionVersion: 3, archivedAt: null };
  sessions = new Map<string, PortalSessionFacts>([
    [SESSION_A.portalSessionId, this.live()],
    [SESSION_B.portalSessionId, this.live()],
  ]);
  calls = 0;

  live(): PortalSessionFacts {
    return { user_id: USER_ID, state: "ACTIVE", session_version: 3, idle_expires_at_utc_ms: T0 + 1_800_000, absolute_expires_at_utc_ms: T0 + 8 * 3_600_000 };
  }

  async facts(binding: AiNativeAuthorityBinding): Promise<AuthorityFacts> {
    this.calls += 1;
    return { user: this.user, session: binding.portal_session_id ? this.sessions.get(binding.portal_session_id) ?? null : undefined };
  }

  logout(id: string) {
    this.sessions.set(id, { ...this.live(), state: "REVOKED" });
  }
}

class ScriptedBridge implements AgentBridgePort {
  readonly submittedTools: ToolResult[][] = [];
  readonly starts: string[] = [];
  readonly cancels: CancelReason[] = [];
  private step = 0;

  constructor(private readonly steps: Array<(handle: TurnHandle) => BridgeEvent[]>) {}

  async getCapabilities() {
    return JSON.parse(readFileSync(resolve(DEFAULT_FIXTURE_DIR, "capabilities.json"), "utf8"));
  }

  async startTurn(req: BridgeRequest): Promise<TurnHandle> {
    this.starts.push(req.attempt_id);
    return { turnId: req.turn_id, attemptId: req.attempt_id, requestKey: req.request_key };
  }

  async *streamTurn(handle: TurnHandle): AsyncIterable<BridgeEvent> {
    const events = this.steps[this.step]?.(handle) ?? [];
    this.step += 1;
    for (const event of events) yield event;
  }

  async submitToolResults(_handle: TurnHandle, results: readonly ToolResult[]) {
    this.submittedTools.push([...results]);
    return { accepted: true as const, duplicate: false };
  }

  async submitInteractionResult(_handle: TurnHandle, _result: InteractionResult) {
    return { accepted: true as const, duplicate: false };
  }

  async cancelModelTurn(_handle: TurnHandle, reason: CancelReason) {
    this.cancels.push(reason);
    return { requested_by: reason, provider_stop: "CONFIRMED" as const, quantbt_effect: "NONE_MODEL_TURN_ONLY" as const, partial_usage_receipt_id: null };
  }

  async getTurnStatus() {
    return { state: "UNKNOWN" as const, last_sequence: 0, resumable: false, capability_revision: "cap_rev_0001" };
  }

  async resumeTurn(req: BridgeRequest): Promise<TurnHandle> {
    return { turnId: req.turn_id, attemptId: req.attempt_id, requestKey: req.request_key };
  }
}

function ev<T extends BridgeEvent["type"]>(handle: TurnHandle, sequence: number, type: T, payload: Extract<BridgeEvent, { type: T }>["payload"], stepIndex = 0): BridgeEvent {
  return { schema_version: "ai_native.agent_bridge.event.v1", event_id: `evt_a3e_${sequence}`, turn_id: handle.turnId, attempt_id: handle.attemptId,
    sequence, step_index: stepIndex, type, payload } as BridgeEvent;
}

const started = (handle: TurnHandle, sequence: number, stepIndex = 0, continuation: "NONE" | "TOOL_RESULTS" = "NONE") =>
  ev(handle, sequence, "turn.started", { model_profile_ref: "profile_test_adapter_a", capability_revision: "cap_rev_0001", bridge_version: "bridge_test_0.1.0",
    provider_request_ref: `preq_${sequence}`, continuation_of: continuation }, stepIndex);

/** One attempt that calls the session-context read once and completes after the result; `onStep(0)` runs as the stream opens. */
function toolBridge(onStep?: () => void) {
  return new ScriptedBridge([
    (h) => {
      onStep?.();
      return [started(h, 1), ev(h, 2, "tool.call.completed", { tool_call_id: "tc_a3e_1", name: "research.read_session_context", arguments: {}, arguments_complete: true }),
        ev(h, 3, "turn.completed", { terminal_reason: "AWAITING_TOOL_RESULTS", pending_tool_call_ids: ["tc_a3e_1"], pending_interaction_id: null,
          final_usage_receipt_id: null, notices: [] })];
    },
    (h) => [started(h, 4, 1, "TOOL_RESULTS"), ev(h, 5, "turn.completed", { terminal_reason: "END_TURN", pending_tool_call_ids: [], pending_interaction_id: null,
      final_usage_receipt_id: null, notices: [] }, 1)],
  ]);
}

function harness(options: { bridge?: AgentBridgePort; facts?: FakeFacts | null } = {}) {
  const config = { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true", FEATURE_AI_NATIVE_CONTEXT_V1: "false" };
  const store = new AiNativeMemoryStore();
  store.addMember(WS, USER_ID);
  const clock = new StepClock();
  const fanout = new AiNativeEventsFanout();
  const tools = new AiNativeToolExecutor(null);
  const facts = options.facts === undefined ? new FakeFacts() : options.facts;
  const bridge = options.bridge ?? new FixtureBridge({ transcripts: {} });
  const gateway = new AgentGateway(store, bridge, fanout, clock, tools, null, null, facts);
  const worker = new AiNativeTurnWorker(store, gateway, clock, { FEATURE_AI_NATIVE: "false" });
  const sessions = new AiNativeSessionService(store, fanout, clock, undefined, null, null, null, null, null, config as never);
  const messages = new AiNativeMessageService(store, fanout, clock, gateway, worker, config as never, null, null);
  let n = 0;
  const key = (prefix: string) => `${prefix}-${String(++n).padStart(8, "0")}`;
  const session = async () => (await sessions.create(ACTOR_A, { workspace_id: WS, mode: "ASK", idempotency_key: key("create") }, WS)).session.session_id;
  const send = async (sessionId: string, text: string, actor: typeof ACTOR_A | { actorUserId: string } = ACTOR_A) => messages.send(actor, sessionId, {
    client_message_id: key("msg"), idempotency_key: key("send"), text, mode: "ASK",
    context_revision: (await sessions.snapshot(ACTOR_A, sessionId, null)).body.context.revision,
  });
  const attempt = (attemptId: string) => store.state.attempts[attemptId] as AttemptRow;
  return { store, clock, tools, facts, gateway, worker, sessions, messages, key, session, send, attempt, bridge };
}

describe("A3-E · the binding a request writes", () => {
  it("a send persists a PORTAL_SESSION binding on the attempt: session id + account generation + expiry, TOOL and EGRESS only, no token", async () => {
    const h = harness();
    const sessionId = await h.session();
    const sent = await h.send(sessionId, "hello");
    const binding = h.attempt(sent.attempt.attempt_id).authority_binding;
    expect(parseAuthorityBinding(binding)).toEqual({
      schema_version: "ai_native.authority_binding.v1", kind: "PORTAL_SESSION", actor_user_id: USER_ID, workspace_id: WS,
      portal_session_id: SESSION_A.portalSessionId, user_generation: 3, scopes: ["TOOL", "EGRESS"], approval_ref: null, grant_ref: null,
      expires_at_utc_ms: SESSION_A.absoluteExpiresAtUtcMs, bound_at_utc_ms: expect.any(Number),
    });
    expect(JSON.stringify(binding)).not.toMatch(/token|cookie|csrf/i);
    // The binding never reaches the browser: the public receipt and events have no trace of it.
    expect(JSON.stringify(sent)).not.toContain(SESSION_A.portalSessionId);
    expect(JSON.stringify(h.store.state.events)).not.toContain(SESSION_A.portalSessionId);
  });
});

describe("A3-E · A3 §10.2 rows on the chat path", () => {
  it("close tab / transient disconnect: nothing is revoked; the turn runs to completion under its live session", async () => {
    const bridge = toolBridge();
    const h = harness({ bridge });
    const spy = vi.spyOn(h.tools, "execute");
    const sessionId = await h.session();
    const sent = await h.send(sessionId, "read my context");
    await h.worker.drain();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(bridge.submittedTools).toHaveLength(1);
    expect(h.attempt(sent.attempt.attempt_id).status).toBe("COMPLETED");
    expect(h.facts!.calls).toBeGreaterThan(0);
  });

  it("logout before the turn starts: nothing reaches the provider; the model turn is cancelled by policy with PORTAL_SESSION_ENDED", async () => {
    const bridge = toolBridge();
    const h = harness({ bridge });
    const sessionId = await h.session();
    const sent = await h.send(sessionId, "hello");
    h.facts!.logout(SESSION_A.portalSessionId);
    await h.worker.drain();
    expect(bridge.starts).toEqual([]);
    expect(h.attempt(sent.attempt.attempt_id)).toMatchObject({ status: "CANCELLED", terminal_reason: "CANCELLED_BY_POLICY" });
    expect(h.store.state.tasks[sent.task.task_id]).toMatchObject({ state: "STOPPED", state_reason: "PORTAL_SESSION_ENDED" });
    const cancelled = h.store.state.events.find((row) => row.type === "turn.cancelled");
    expect(cancelled?.payload).toMatchObject({ requested_by: "POLICY", quantbt_effect: "NONE_MODEL_TURN_ONLY" });
  });

  it("session expired mid-turn (provider stream open): the buffered tool call is not run, nothing is submitted, typed PORTAL_SESSION_EXPIRED", async () => {
    const h0 = { facts: new FakeFacts() };
    const bridge = toolBridge(() => h0.facts.sessions.set(SESSION_A.portalSessionId, { ...h0.facts.live(), idle_expires_at_utc_ms: T0 }));
    const h = harness({ bridge, facts: h0.facts });
    const spy = vi.spyOn(h.tools, "execute");
    const sessionId = await h.session();
    const sent = await h.send(sessionId, "read my context");
    await h.worker.drain();
    const completed = h.store.state.events.find((row) => row.type === "tool.call.completed");
    expect(completed?.payload).toMatchObject({ outcome: "DENIED", failure_code: "PORTAL_SESSION_EXPIRED" });
    expect(h.store.state.events.some((row) => row.type === "tool.call.requested")).toBe(false);
    expect(spy).not.toHaveBeenCalled();
    expect(bridge.submittedTools).toEqual([]);
    expect(bridge.cancels).toEqual(["POLICY"]);
    expect(h.attempt(sent.attempt.attempt_id)).toMatchObject({ status: "CANCELLED", terminal_reason: "CANCELLED_BY_POLICY" });
    expect(h.store.state.tasks[sent.task.task_id]).toMatchObject({ state: "STOPPED", state_reason: "PORTAL_SESSION_EXPIRED" });
  });

  it("revoke-all / password change (account generation moved) stops the turn's next tool with ACTOR_GENERATION_CHANGED", async () => {
    const facts = new FakeFacts();
    const bridge = toolBridge(() => { facts.user = { ...facts.user!, sessionVersion: 4 }; });
    const h = harness({ bridge, facts });
    const spy = vi.spyOn(h.tools, "execute");
    const sessionId = await h.session();
    const sent = await h.send(sessionId, "read my context");
    await h.worker.drain();
    expect(spy).not.toHaveBeenCalled();
    expect(h.store.state.tasks[sent.task.task_id]).toMatchObject({ state: "STOPPED", state_reason: "ACTOR_GENERATION_CHANGED" });
  });

  it("a card answered after logout from a NEW live session continues under that session; answered from the ended one it does not", async () => {
    const facts = new FakeFacts();
    const h = harness({ facts });
    const submit = vi.spyOn(h.bridge as FixtureBridge, "submitInteractionResult");
    const sessionId = await h.session();
    await h.send(sessionId, "fixture:question_reply what first?");
    await h.worker.drain();
    const interaction = Object.values(h.store.state.interactions).find((row) => row.status === "AWAITING_USER")!;
    facts.logout(SESSION_A.portalSessionId);
    await h.messages.reply(ACTOR_B, interaction.interaction_id, {
      revision: 1, answers: [{ question_id: "research_focus", option_ids: ["gate_timing"], free_text: null }], skipped: false, idempotency_key: h.key("reply"),
    });
    const continued = Object.values(h.store.state.outbox).find((row: OutboxRow) => row.kind === "TURN_CONTINUE_INTERACTION")!;
    expect(parseAuthorityBinding(continued.payload.authority_binding)).toMatchObject({ portal_session_id: SESSION_B.portalSessionId, kind: "PORTAL_SESSION" });
    await h.worker.drain();
    expect(submit).toHaveBeenCalledTimes(1);

    // The same card path from the ended session: the continuation is cancelled before anything is submitted.
    const h2 = harness({ facts: new FakeFacts() });
    const submit2 = vi.spyOn(h2.bridge as FixtureBridge, "submitInteractionResult");
    const s2 = await h2.session();
    const sent2 = await h2.send(s2, "fixture:question_reply what first?");
    await h2.worker.drain();
    const card2 = Object.values(h2.store.state.interactions).find((row) => row.status === "AWAITING_USER")!;
    await h2.messages.reply(ACTOR_A, card2.interaction_id, {
      revision: 1, answers: [{ question_id: "research_focus", option_ids: ["gate_timing"], free_text: null }], skipped: false, idempotency_key: h2.key("reply"),
    });
    h2.facts!.logout(SESSION_A.portalSessionId);
    await h2.worker.drain();
    expect(submit2).not.toHaveBeenCalled();
    expect(h2.store.state.tasks[sent2.task.task_id]).toMatchObject({ state: "STOPPED", state_reason: "PORTAL_SESSION_ENDED" });
  });

  it("fail-closed: with the reader wired, an attempt whose request carried no Portal session is refused AUTHORITY_UNBOUND before the provider", async () => {
    const bridge = toolBridge();
    const h = harness({ bridge });
    const sessionId = await h.session();
    const sent = await h.send(sessionId, "hello", { actorUserId: USER_ID });
    expect(h.attempt(sent.attempt.attempt_id).authority_binding ?? null).toBeNull();
    await h.worker.drain();
    expect(bridge.starts).toEqual([]);
    expect(h.store.state.tasks[sent.task.task_id]).toMatchObject({ state: "STOPPED", state_reason: "AUTHORITY_UNBOUND" });
  });

  it("without the reader (unwired harnesses) the S11 behaviour stays byte for byte: no authority check, the turn completes", async () => {
    const bridge = toolBridge();
    const h = harness({ bridge, facts: null });
    const sessionId = await h.session();
    const sent = await h.send(sessionId, "hello", { actorUserId: USER_ID });
    await h.worker.drain();
    expect(h.attempt(sent.attempt.attempt_id).status).toBe("COMPLETED");
  });
});

describe("A3-E · the shared rule (gateway and dispatch permit)", () => {
  const now = T0 + 60_000;
  const session = sessionBindingOf(SESSION_A, USER_ID, WS, T0)!;
  const grant = grantBindingOf({ authority: SESSION_A, actorUserId: USER_ID, workspaceId: WS, approvalId: "apr_a3e", continuationId: "bcn_a3e",
    approvalExpiresAtUtcMs: T0 + 3_600_000, nowUtcMs: T0 })!;
  const live = new FakeFacts().live();
  const user = { status: "ACTIVE" as const, mustChangePassword: false, sessionVersion: 3, archivedAt: null };

  it("row: session expired / logout → no new work on that session", () => {
    expect(authorityRefusal(session, { user, session: live }, "TOOL", now)).toBeNull();
    expect(authorityRefusal(session, { user, session: { ...live, state: "REVOKED" } }, "TOOL", now)).toBe("PORTAL_SESSION_ENDED");
    expect(authorityRefusal(session, { user, session: null }, "EGRESS", now)).toBe("PORTAL_SESSION_ENDED");
    expect(authorityRefusal(session, { user, session: { ...live, state: "EXPIRED" } }, "TOOL", now)).toBe("PORTAL_SESSION_EXPIRED");
    expect(authorityRefusal(session, { user, session: { ...live, idle_expires_at_utc_ms: now } }, "TOOL", now)).toBe("PORTAL_SESSION_EXPIRED");
    expect(authorityRefusal(session, { user, session: { ...live, absolute_expires_at_utc_ms: now - 1 } }, "TOOL", now)).toBe("PORTAL_SESSION_EXPIRED");
    expect(authorityRefusal(session, { user, session: { ...live, user_id: "usr_other" } }, "TOOL", now)).toBe("PORTAL_SESSION_ENDED");
  });

  it("row: account active is not a session; a session binding never dispatches compute", () => {
    expect(authorityRefusal(session, { user }, "TOOL", now)).toBe("PORTAL_SESSION_ENDED");
    expect(authorityRefusal(session, { user, session: live }, "DISPATCH", now)).toBe("AUTHORITY_SCOPE_NOT_BOUND");
    expect(authorityRefusal(null, { user, session: live }, "TOOL", now)).toBe("AUTHORITY_UNBOUND");
  });

  it("row: membership / permission revoked → refused at every check that reads it", () => {
    expect(authorityRefusal(session, { user, session: live, member: false }, "TOOL", now)).toBe("MEMBERSHIP_REVOKED");
    expect(authorityRefusal(grant, { user, member: false }, "DISPATCH", now)).toBe("MEMBERSHIP_REVOKED");
    expect(authorityRefusal(grant, { user: { ...user, status: "DISABLED" as never } }, "DISPATCH", now)).toBe("ACTOR_NOT_ACTIVE");
    expect(authorityRefusal(grant, { user: { ...user, archivedAt: new Date(T0) } }, "DISPATCH", now)).toBe("ACTOR_NOT_ACTIVE");
    expect(authorityRefusal(grant, { user: null }, "DISPATCH", now)).toBe("ACTOR_NOT_FOUND");
    expect(authorityRefusal(grant, { user: { ...user, mustChangePassword: true } }, "DISPATCH", now)).toBe("ACTOR_PASSWORD_CHANGE_REQUIRED");
  });

  it("row: finite batch with a durable grant runs within its grant only (logout does not stop it; generation, expiry and actor do)", () => {
    expect(authorityRefusal(grant, { user }, "DISPATCH", now)).toBeNull();
    expect(authorityRefusal(grant, { user }, "TOOL", now)).toBe("AUTHORITY_SCOPE_NOT_BOUND");
    expect(authorityRefusal(grant, { user: { ...user, sessionVersion: 4 } }, "DISPATCH", now)).toBe("ACTOR_GENERATION_CHANGED");
    expect(authorityRefusal(grant, { user }, "DISPATCH", T0 + 3_600_000)).toBe("GRANT_EXPIRED");
    expect(authorityRefusal(grant, { user }, "DISPATCH", now, { actorUserId: "usr_other", workspaceId: WS })).toBe("AUTHORITY_ACTOR_MISMATCH");
    expect(grant).toMatchObject({ kind: "DURABLE_GRANT", scopes: ["DISPATCH"], approval_ref: "apr_a3e", grant_ref: "bcn_a3e" });
  });

  it("a stored binding that is not the strict shape reads as none (never widened)", () => {
    expect(parseAuthorityBinding({ ...session, scopes: ["TOOL", "ADMIN"] })).toBeNull();
    expect(parseAuthorityBinding({ ...session, session_token: "x" })).toBeNull();
    expect(parseAuthorityBinding(null)).toBeNull();
  });
});

/** A bridge whose first step never ends until aborted: a turn that is in flight when the process is asked to stop. */
class HangingBridge extends ScriptedBridge {
  release: (() => void) | null = null;
  done = false;
  override async *streamTurn(handle: TurnHandle): AsyncIterable<BridgeEvent> {
    if (this.done) return;
    yield started(handle, 1);
    await new Promise<void>((resolve) => { this.release = resolve; });
  }
}

describe("A3-E · F12 planned drain of the turn worker (A3 §11.5)", () => {
  it("a planned stop claims nothing new, returns within its bound with a turn still open, and leaves that row claimed (not acked) for the next process", async () => {
    const bridge = new HangingBridge([]);
    const h = harness({ bridge, facts: null });
    const sessionId = await h.session();
    await h.send(sessionId, "first");
    const pass = h.worker.drain();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const started = Date.now();
    expect(await h.worker.drainForShutdown(150)).toBe(false);
    expect(Date.now() - started).toBeLessThan(400);
    const rows = Object.values(h.store.state.outbox) as OutboxRow[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ acked_at: null });
    expect(rows[0].claimed_at).not.toBeNull();
    // After the stop a kick claims nothing (a second send's row stays unclaimed for the next process).
    const second = await h.session();
    await h.send(second, "second");
    expect(await h.worker.drain()).toBe(0);
    expect((Object.values(h.store.state.outbox) as OutboxRow[]).filter((row) => row.claimed_at === null)).toHaveLength(1);
    bridge.done = true;
    bridge.release?.();
    await pass.catch(() => undefined);
  });

  it("with nothing in flight the drain answers drained at once", async () => {
    const h = harness({ facts: null });
    expect(await h.worker.drainForShutdown(50)).toBe(true);
  });
});
