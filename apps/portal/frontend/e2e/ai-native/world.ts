/**
 * AI Native lane · the session engine behind the stubs (fixture lane only).
 *
 * One `World` per browser context: sessions, append-only events, tasks /
 * turns / attempts, interactions and usage, with the snapshot, Activity and
 * the event stream projected from them the way `session.service.ts` does
 * (one trailing `snapshot.invalidated` per write, a task moves only through
 * `task.state_changed`, retry only after a FAILED / CANCELLED attempt). Agent
 * turns replay the contract bridge transcripts
 * (`packages/contracts/ai-native/bridge/fixtures/transcript_*.json`) on a
 * timer, never a model. Screens beyond 01 seed their session from the FE
 * fixture builders (`__tests__/fixtures.ts`, typed by the generated contract
 * and parsed with the control-api zod when served) through scenario hooks
 * (`scenarios.ts`); this file never invents a field the contract lacks.
 */
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { ActionAffordance, AiNativeEvent, ContextRef, SessionSnapshot } from "../../src/features/ai-native/api/types";

import { AI_SAMPLES } from "./paths";

/* ----------------------------------------------------------------- ids */

const B32 = "abcdefghijklmnopqrstuvwxyz234567";
export const newId = (prefix: string): string => `${prefix}_${[...randomBytes(20)].map((b) => B32[b % 32]).join("")}`;
export const digestOf = (value: unknown): string =>
  `sha256:${createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex")}`;
export const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
export const now = (): number => Date.now();

/* ---------------------------------------------------------- transcripts */

export interface BridgeEvent {
  schema_version: string;
  type?: string;
  step_index?: number;
  payload?: Record<string, unknown>;
}

const BRIDGE = join(AI_SAMPLES, "bridge", "fixtures");
const PROVIDER_FIXTURES = join(AI_SAMPLES, "provider", "fixtures");

/** One contract transcript, all records (request / event / tool result / interaction result). */
export function transcriptAll(name: string, dir: "bridge" | "provider" = "bridge"): BridgeEvent[] {
  return JSON.parse(readFileSync(join(dir === "bridge" ? BRIDGE : PROVIDER_FIXTURES, `transcript_${name}.json`), "utf8")) as BridgeEvent[];
}

/** The bridge events of one transcript (the records the gateway maps to session events). */
export function transcript(name: string, dir: "bridge" | "provider" = "bridge"): BridgeEvent[] {
  return transcriptAll(name, dir).filter((e) => e.schema_version === "ai_native.agent_bridge.event.v1");
}

/* --------------------------------------------------------------- store */

type TaskState = SessionSnapshot["axes"]["task"];

export interface Task {
  task_id: string;
  state: TaskState;
  state_reason: string | null;
  ctxRev: number;
  ctx: string;
  mode: "ASK" | "BUILD";
  pinned: ContextRef[];
  created: number;
  updated: number;
  stopped: number | null;
}
export interface Turn {
  turn_id: string;
  task_id: string;
  role: "USER" | "AGENT";
  cmid: string | null;
  text: string | null;
  ctx: string;
  status: string;
  created: number;
  completed: number | null;
}
export interface Attempt {
  attempt_id: string;
  turn_id: string;
  ordinal: number;
  status: string;
  terminal: string | null;
  started: number;
  ended: number | null;
  /** false after a non-retryable `turn.failed`: no `turns.retry` is offered. */
  retryable?: boolean;
}
export interface InteractionRecord {
  [key: string]: unknown;
  interaction_id: string;
  task_id: string;
  turn_id: string;
  revision: number;
  status: string;
}
export interface UsageRow {
  attempt_id: string;
  turn_id: string;
  task_id: string;
  counters: Record<string, number | null>;
  final: boolean;
}
/** The `turn.failed` fields a transcript carries (bridge error.v1 projected); defaults are PROVIDER_UNAVAILABLE's. */
export interface FailureFields {
  retryable?: boolean;
  consumer_action?: string;
  side_effect_state?: string;
  retry_after_seconds?: number | null;
  message_safe?: string;
}

/** A session event as the gateway persists it, without the envelope ids. */
export interface GatewayEvent {
  type: string;
  payload: Record<string, unknown>;
}

export interface TurnContext {
  task: Task;
  userTurn: Turn;
  agentTurn: Turn;
  attempt: Attempt;
  interaction?: InteractionRecord;
  rest?: BridgeEvent[];
}

export interface StubSession {
  world: World;
  session_id: string;
  workspace_id: string;
  title: string | null;
  mode: "ASK" | "BUILD";
  status: "ACTIVE";
  context_revision: number;
  snapshot_revision: number;
  pinned: ContextRef[];
  manifest: SessionSnapshot["context"]["manifest"];
  created: number;
  updated: number;
  last: number;
  events: AiNativeEvent[];
  tasks: Map<string, Task>;
  turns: Map<string, Turn>;
  attempts: Map<string, Attempt>;
  interactions: Map<string, InteractionRecord>;
  latestTask: Task | null;
  latestAgentTurn: Turn | null;
  latestAttempt: Attempt | null;
  ctx: TurnContext | null;
  messages: number;
  usage: UsageRow[];
  /** Scenario-owned state (seeded fixture, analyses, experiment engine, …). */
  ext: Record<string, unknown>;
  /** The open batch of one server write (drafts of `snapshot.invalidated`). */
  batch: AiNativeEvent[] | null;
  subs: Set<() => void>;
}

/** A scenario hook set: everything a screen needs beyond the 01 chat engine. */
export interface Extension {
  name: string;
  /** Adjust a projected snapshot (axes, actions, attention) before it is served. */
  snapshot?(s: StubSession, snap: SessionSnapshot, url: URL): SessionSnapshot;
  /** Which bridge events the next agent turn replays; `null` = default. */
  /**
   * `before` (with `fail`): gateway-shaped session events of the attempt
   * replayed after `turn.started` and before the failure, e.g. a completed
   * tool call with its card (VS-F).
   */
  transcriptFor?(s: StubSession, text: string): { events: BridgeEvent[]; rest?: BridgeEvent[]; fail?: string; failure?: FailureFields; before?: GatewayEvent[] } | null;
}

export const PIN_COMPONENT: Record<string, keyof SessionSnapshot["context"]["manifest"] | undefined> = {
  DATASET: "data",
  SYMBOL: "data",
  CLOCK: "data",
  RANGE: "data",
  MARKET: "data",
  RUN: "evidence",
  EVIDENCE: "evidence",
  ARTIFACT: "evidence",
  UI_SELECTION: "ui",
};

const UNBOUND = { state: "UNBOUND" as const, ref: null, digest: null, summary: null };

export interface WorldOptions {
  workspace: string;
  principal: string;
  /** `FEATURE_AI_NATIVE` off: every AI Native route answers the typed 404. */
  aiNative: boolean;
  stepMs: number;
  /** ANPI-P7-UI-02: registered versions the core `GET authoring/sources` publishes (200 a page, `registered_cursor` = `p<N>`); 0 = none. */
  registeredVersions: number;
}

export class World {
  readonly opts: WorldOptions;
  readonly sessions = new Map<string, StubSession>();
  readonly byId = new Map<string, StubSession>();
  readonly idem = new Map<string, { digest: string; status: number; body: unknown }>();
  readonly exts: Extension[] = [];
  /** Called for every new session (a scenario marks the sessions it owns). */
  readonly onSession: Array<(s: StubSession) => void> = [];
  private timers = new Map<ReturnType<typeof setTimeout>, string | null>();
  disposed = false;

  constructor(opts: Partial<WorldOptions> = {}) {
    this.opts = { workspace: "research-default", principal: "usr_e2e_alice", aiNative: true, stepMs: 400, registeredVersions: 0, ...opts };
  }

  later(ms: number, fn: () => void, owner: StubSession | null = null): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (!this.disposed) fn();
    }, ms);
    this.timers.set(timer, owner?.session_id ?? null);
  }

  /** Drops the pending replay steps of one session (task STOP). */
  cancel(s: StubSession): void {
    for (const [t, owner] of this.timers) {
      if (owner === s.session_id) {
        clearTimeout(t);
        this.timers.delete(t);
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const t of this.timers.keys()) clearTimeout(t);
    this.timers.clear();
    for (const s of this.sessions.values()) for (const sub of s.subs) sub();
  }

  manifestFor(mode: "ASK" | "BUILD", pinned: ContextRef[]): SessionSnapshot["context"]["manifest"] {
    const m = Object.fromEntries(
      ["actor", "intent", "source", "data", "runtime", "parameter", "evaluation", "evidence", "ui", "instruction"].map((k) => [k, { ...UNBOUND }]),
    ) as unknown as SessionSnapshot["context"]["manifest"];
    const ws = this.opts.workspace;
    m.actor = { state: "BOUND", ref: `workspace:${ws}`, digest: digestOf({ ws }), summary: "Authenticated actor in this workspace" };
    m.intent = { state: "BOUND", ref: mode === "ASK" ? "mode:ask" : "mode:build", digest: digestOf({ mode }), summary: mode === "ASK" ? "Ask mode" : "Build mode" };
    m.instruction = { state: "BOUND", ref: "core-policy:0.1.0", digest: digestOf("core-policy"), summary: "core-policy@0.1.0" };
    const groups = new Map<string, ContextRef[]>();
    for (const r of pinned) {
      const k = PIN_COMPONENT[r.ref_kind];
      if (k) groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    for (const [k, refs] of groups) {
      (m as unknown as Record<string, unknown>)[k] = {
        state: "BOUND",
        ref: refs.map((r) => r.ref).join(":").slice(0, 200),
        digest: digestOf(refs),
        summary: `${refs.length} pinned ref(s) · not resolved yet`,
      };
    }
    return m;
  }

  newSession(options: { title?: string | null; mode?: "ASK" | "BUILD"; pinned?: ContextRef[]; at?: number; id?: string } = {}): StubSession {
    const at = options.at ?? now();
    const mode = options.mode ?? "ASK";
    const pinned = options.pinned ?? [];
    const s: StubSession = {
      world: this,
      session_id: options.id ?? newId("ses"),
      workspace_id: this.opts.workspace,
      title: options.title ?? null,
      mode,
      status: "ACTIVE",
      context_revision: 1,
      snapshot_revision: 1,
      pinned,
      manifest: this.manifestFor(mode, pinned),
      created: at,
      updated: at,
      last: at,
      events: [],
      tasks: new Map(),
      turns: new Map(),
      attempts: new Map(),
      interactions: new Map(),
      latestTask: null,
      latestAgentTurn: null,
      latestAttempt: null,
      ctx: null,
      messages: 0,
      usage: [],
      ext: {},
      batch: null,
      subs: new Set(),
    };
    this.sessions.set(s.session_id, s);
    this.byId.set(s.session_id, s);
    for (const hook of this.onSession) hook(s);
    return s;
  }

  /* ------------------------------------------------------------ events */

  /** One server write: appended drafts, then one trailing `snapshot.invalidated` (invalidation.ts). */
  write(s: StubSession, fn: () => void, interactionChanged = false): void {
    if (s.batch) {
      fn();
      return;
    }
    s.batch = [];
    try {
      fn();
    } finally {
      const drafts = s.batch;
      s.batch = null;
      const ctx = drafts.find((d) => d.type === "context.updated");
      const iev = drafts.find((d) => d.type === "interaction.requested" || d.type === "interaction.answered");
      const task = drafts.find((d) => d.type === "task.state_changed");
      const ended = drafts.find((d) => d.type === "turn.failed" || d.type === "turn.cancelled" || d.type === "turn.completed");
      const inter = interactionChanged || iev !== undefined;
      const cause = ctx ?? iev ?? task ?? ended ?? (inter ? drafts[drafts.length - 1] : undefined);
      if (cause) {
        const comps = ctx ? ((ctx.payload as { changed_components?: string[] }).changed_components ?? null) : null;
        this.appendRaw(s, {
          task_id: cause.task_id,
          turn_id: cause.turn_id,
          attempt_id: cause.attempt_id,
          type: "snapshot.invalidated",
          payload: {
            snapshot_revision: s.snapshot_revision + 1,
            reason_code: ctx ? "CONTEXT_UPDATED" : inter ? "INTERACTION_CHANGED" : task ? "TASK_STATE_CHANGED" : "ATTEMPT_ENDED",
            ...(comps && comps.length ? { components: comps } : {}),
          },
        });
      }
    }
  }

  append(s: StubSession, ev: { task_id?: string | null; turn_id?: string | null; attempt_id?: string | null; type: string; payload: unknown }): AiNativeEvent {
    if (!s.batch) {
      let out: AiNativeEvent | undefined;
      this.write(s, () => {
        out = this.append(s, ev);
      });
      return out!;
    }
    const e = this.appendRaw(s, ev);
    s.batch.push(e);
    return e;
  }

  /** Appends without opening a write (used for the trailing invalidation and seeded history). */
  appendRaw(s: StubSession, ev: { task_id?: string | null; turn_id?: string | null; attempt_id?: string | null; type: string; payload: unknown }): AiNativeEvent {
    const e = {
      schema_version: "ai_native.event.v1",
      event_id: newId("evt"),
      session_id: s.session_id,
      sequence: s.events.length + 1,
      task_id: ev.task_id ?? null,
      turn_id: ev.turn_id ?? null,
      attempt_id: ev.attempt_id ?? null,
      created_at_utc_ms: now(),
      type: ev.type,
      payload: ev.payload,
    } as unknown as AiNativeEvent;
    s.events.push(e);
    s.snapshot_revision += 1;
    s.updated = s.last = e.created_at_utc_ms;
    for (const sub of [...s.subs]) sub();
    return e;
  }

  /** A server-side change that only invalidates the snapshot (experiment / memory / provider moves). */
  invalidate(s: StubSession, reason: string): void {
    this.appendRaw(s, { type: "snapshot.invalidated", payload: { snapshot_revision: s.snapshot_revision + 1, reason_code: reason } });
  }

  moveTask(s: StubSession, task: Task, to: TaskState, reason: string | null, attemptId: string | null = null): void {
    const from = task.state;
    task.state = to;
    task.state_reason = reason;
    task.updated = now();
    if (to === "STOPPED") task.stopped = now();
    this.append(s, {
      task_id: task.task_id,
      turn_id: s.latestAgentTurn?.turn_id ?? null,
      attempt_id: attemptId,
      type: "task.state_changed",
      payload: { task_id: task.task_id, from, to, reason_code: reason },
    });
  }

  /* ------------------------------------------------------- public docs */

  pubTask(s: StubSession, t: Task) {
    return {
      task_id: t.task_id,
      session_id: s.session_id,
      kind: "CHAT",
      state: t.state,
      state_reason: t.state_reason,
      binding: { context_revision: t.ctxRev, context_manifest_id: t.ctx, mode: t.mode, pinned_refs: t.pinned },
      created_at_utc_ms: t.created,
      updated_at_utc_ms: t.updated,
      stopped_at_utc_ms: t.stopped ?? null,
    };
  }

  pubTurn(s: StubSession, t: Turn) {
    return {
      turn_id: t.turn_id,
      task_id: t.task_id,
      session_id: s.session_id,
      role: t.role,
      client_message_id: t.cmid ?? null,
      text: t.text ?? null,
      context_manifest_id: t.ctx,
      status: t.status,
      created_at_utc_ms: t.created,
      completed_at_utc_ms: t.completed ?? null,
    };
  }

  pubAttempt(a: Attempt) {
    return {
      attempt_id: a.attempt_id,
      turn_id: a.turn_id,
      ordinal: a.ordinal,
      bridge_version: "bridge_test_0.1.0",
      status: a.status,
      terminal_reason: a.terminal ?? null,
      prefix_fingerprint: digestOf("prefix"),
      started_at_utc_ms: a.started,
      ended_at_utc_ms: a.ended ?? null,
    };
  }

  counts(s: StubSession) {
    return {
      turns: s.turns.size,
      tasks_active: [...s.tasks.values()].filter((t) => !["STOPPED", "COMPLETED", "FAILED", "IDLE"].includes(t.state)).length,
      interactions_awaiting: [...s.interactions.values()].filter((i) => i.status === "AWAITING_USER").length,
    };
  }

  pubSession(s: StubSession) {
    return {
      session_id: s.session_id,
      workspace_id: s.workspace_id,
      title: s.title,
      mode: s.mode,
      status: s.status,
      context_revision: s.context_revision,
      snapshot_revision: s.snapshot_revision,
      event_cursor: s.events.length,
      task_state: s.latestTask?.state ?? null,
      counts: this.counts(s),
      created_at_utc_ms: s.created,
      updated_at_utc_ms: s.updated,
      last_activity_at_utc_ms: s.last,
    };
  }

  retryTurn(s: StubSession): string | null {
    const a = s.latestAttempt;
    const t = s.latestAgentTurn;
    if (!a || !t || a.turn_id !== t.turn_id) return null;
    if (a.retryable === false) return null;
    return a.status === "FAILED" || a.status === "CANCELLED" ? t.turn_id : null;
  }

  affordances(s: StubSession): ActionAffordance[] {
    const t = s.latestTask;
    const state = t?.state ?? null;
    const awaiting = [...s.interactions.values()].find((i) => i.status === "AWAITING_USER") ?? null;
    const base = { context_revision: s.context_revision, approval_requirement: "NONE", cost_summary: null, navigation_target: null };
    const busy = state !== null && ["RUNNING", "WAITING_APPROVAL", "WAITING_RESOURCE", "PAUSED"].includes(state);
    const controllable = state !== null && ["RUNNING", "WAITING_INPUT", "WAITING_APPROVAL", "WAITING_RESOURCE", "PAUSED"].includes(state);
    const r = (enabled: boolean, code?: string, detail?: string) => ({
      enabled,
      reason_code: enabled ? "AI_NATIVE_REASON_NONE" : code!,
      ...(detail && !enabled ? { reason_detail: detail } : {}),
    });
    const rows = [
      { ...base, action_id: "conversation.send", target_ref: null, ...r(!busy, "AI_NATIVE_REASON_TASK_BUSY", `task ${state} · stop it or wait for the reply`), required_inputs: ["text"], effect_class: "CHAT" },
      { ...base, action_id: "context.update", target_ref: null, ...r(true), required_inputs: ["expected_revision"], effect_class: "READ_AUTHORIZED" },
      {
        ...base,
        action_id: "tasks.control",
        target_ref: t?.task_id ?? null,
        ...(controllable ? r(true) : t ? r(false, "AI_NATIVE_REASON_TASK_NOT_RUNNING", `task ${state}`) : r(false, "AI_NATIVE_REASON_NO_TASK")),
        required_inputs: ["control"],
        effect_class: "TASK_CONTROL",
      },
      {
        ...base,
        action_id: "interactions.reply",
        target_ref: awaiting?.interaction_id ?? null,
        ...(awaiting ? r(true) : t ? r(false, "AI_NATIVE_REASON_INTERACTION_STALE", "no question is waiting for an answer") : r(false, "AI_NATIVE_REASON_NO_TASK")),
        required_inputs: ["answers"],
        effect_class: "CONTEXT_ONLY",
      },
      { ...base, action_id: "navigation.resolve", target_ref: null, ...r(true), required_inputs: [], effect_class: "READ_AUTHORIZED", navigation_target: { target_key: "ai_native_loop", ref: null } },
    ];
    const retry = this.retryTurn(s);
    if (retry !== null && (state === "WAITING_INPUT" || state === "STOPPED")) {
      rows.push({ ...base, action_id: "turns.retry", target_ref: retry, ...r(true), required_inputs: ["idempotency_key"], effect_class: "CHAT" });
    }
    return rows as unknown as ActionAffordance[];
  }

  usageAgg(s: StubSession) {
    if (s.usage.length === 0) return { availability: "NOT_REPORTED" as const, input_total_tokens: null, output_tokens: null };
    let input = 0;
    let output = 0;
    for (const u of s.usage) {
      input += Number(u.counters.input_total_tokens ?? 0);
      output += Number(u.counters.output_tokens ?? 0);
    }
    return { availability: "REPORTED" as const, input_total_tokens: input, output_tokens: output };
  }

  /** The 01 projection; scenario hooks adjust it for the other screens. */
  snapshot(s: StubSession, url: URL): SessionSnapshot {
    const t = s.latestTask;
    const attention: SessionSnapshot["pending_attention"] = [...s.interactions.values()]
      .filter((i) => i.status === "AWAITING_USER")
      .map((i) => ({ kind: "INTERACTION", ref: i.interaction_id })) as SessionSnapshot["pending_attention"];
    if ((t?.state === "FAILED" || t?.state === "WAITING_INPUT") && s.latestAttempt?.status === "FAILED") {
      attention.push({ kind: "PROVIDER_FAILED", ref: s.latestAttempt.attempt_id } as SessionSnapshot["pending_attention"][number]);
    }
    if (t?.state === "STOPPED") attention.push({ kind: "STOPPED", ref: t.task_id } as SessionSnapshot["pending_attention"][number]);
    let snap = {
      schema_version: "ai_native.session_snapshot.v1",
      session_id: s.session_id,
      view_context_id: url.searchParams.get("view_context_id"),
      snapshot_revision: s.snapshot_revision,
      event_cursor: s.events.length,
      server_time_utc_ms: now(),
      observed_at_utc_ms: s.updated,
      workspace_id: s.workspace_id,
      context: { revision: s.context_revision, mode: s.mode, manifest: s.manifest, pinned_refs: s.pinned },
      selected: { task_id: t?.task_id ?? null, turn_id: s.latestAgentTurn?.turn_id ?? null, run_ref: null, lane: null, revision: null },
      axes: { task: t?.state ?? "IDLE", approval: "NONE", plan: null, node: null, run: null, evidence: "UNBOUND", review: "NOT_REQUESTED", proposal: null, draft_validation: "NOT_CHECKED" },
      counts: this.counts(s),
      available_actions: this.affordances(s),
      pending_attention: attention,
      artifact_refs: [],
      usage_summary: this.usageAgg(s),
    } as unknown as SessionSnapshot;
    for (const ext of this.exts) if (ext.snapshot) snap = ext.snapshot(s, snap, url);
    return snap;
  }

  /* ------------------------------------------------------ agent replay */

  private mapBridge(s: StubSession, ctx: TurnContext, b: BridgeEvent) {
    const p = (b.payload ?? {}) as Record<string, unknown>;
    const env = { task_id: ctx.task.task_id, turn_id: ctx.agentTurn.turn_id, attempt_id: ctx.attempt.attempt_id };
    switch (b.type) {
      case "turn.started":
        ctx.attempt.status = "STREAMING";
        ctx.agentTurn.status = "STREAMING";
        return {
          ...env,
          type: "turn.started",
          payload: {
            step_index: b.step_index ?? 0,
            model_profile_ref: p.model_profile_ref,
            runtime_label: "TEST_ADAPTER",
            capability_revision: p.capability_revision,
            bridge_version: p.bridge_version,
            continuation_of: p.continuation_of,
          },
        };
      case "text.delta":
        return { ...env, type: "text.delta", payload: { step_index: b.step_index ?? 0, block_index: p.block_index, text: p.text } };
      case "usage.updated": {
        const receipt = p.receipt as { quantities: Record<string, number | null>; marker: string; usage_revision: number; availability: string };
        const q = receipt.quantities;
        const counters = {
          ordinary_input_tokens: q.ordinary_input_tokens,
          cache_read_input_tokens: q.cache_read_input_tokens,
          cache_write_input_tokens: q.cache_write_input_tokens,
          input_total_tokens: q.input_total_tokens,
          output_tokens: q.output_tokens,
        };
        s.usage.push({ attempt_id: ctx.attempt.attempt_id, turn_id: ctx.agentTurn.turn_id, task_id: ctx.task.task_id, counters, final: receipt.marker === "FINAL" });
        return {
          ...env,
          type: "usage.updated",
          payload: { usage_id: newId("usg"), usage_revision: receipt.usage_revision, final: receipt.marker === "FINAL", availability: receipt.availability, counters },
        };
      }
      case "interaction.requested": {
        const i: InteractionRecord = {
          schema_version: "ai_native.user_interaction.v1",
          interaction_id: newId("int"),
          task_id: ctx.task.task_id,
          turn_id: ctx.agentTurn.turn_id,
          revision: Number(p.revision ?? 1),
          context_revision: s.context_revision,
          kind: p.kind,
          status: "AWAITING_USER",
          title: p.title,
          questions: p.questions,
          effect: "CONTEXT_ONLY",
          answers: null,
          answered_at_utc_ms: null,
          created_at_utc_ms: now(),
        };
        s.interactions.set(i.interaction_id, i);
        this.byId.set(i.interaction_id, s);
        ctx.interaction = i;
        return { ...env, type: "interaction.requested", payload: { interaction: i } };
      }
      case "turn.completed":
        return {
          ...env,
          type: "turn.completed",
          payload: {
            terminal_reason: p.terminal_reason,
            pending_interaction_id: p.pending_interaction_id ? (ctx.interaction?.interaction_id ?? null) : null,
            notices: p.notices ?? [],
          },
        };
      default:
        return null;
    }
  }

  /** Replays bridge events one step apart; the terminal step settles the attempt and the task in one write. */
  schedule(s: StubSession, ctx: TurnContext, events: BridgeEvent[], firstMs = 300): void {
    let delay = firstMs;
    for (const b of events) {
      this.later(delay, () => {
        const ev = this.mapBridge(s, ctx, b);
        if (!ev) return;
        if (b.type !== "turn.completed") {
          this.append(s, ev);
          return;
        }
        const reason = (b.payload as { terminal_reason?: string }).terminal_reason;
        if (reason === "AWAITING_TOOL_RESULTS") {
          ctx.attempt.status = "AWAITING_TOOL_RESULTS";
          this.append(s, ev);
          return;
        }
        this.write(s, () => {
          this.append(s, ev);
          if (reason === "AWAITING_INTERACTION") {
            ctx.attempt.status = "AWAITING_INTERACTION";
            this.moveTask(s, ctx.task, "WAITING_INPUT", "AWAITING_USER_ANSWER", ctx.attempt.attempt_id);
          } else {
            ctx.attempt.status = "COMPLETED";
            ctx.attempt.terminal = reason ?? null;
            ctx.attempt.ended = now();
            ctx.agentTurn.status = "COMPLETED";
            ctx.agentTurn.completed = now();
            this.moveTask(s, ctx.task, "COMPLETED", null, ctx.attempt.attempt_id);
          }
        });
      }, s);
      delay += this.opts.stepMs;
    }
  }

  /** The provider fails after `turn.started`: the attempt FAILED, the task waits for input (VS-F). */
  scheduleFailure(s: StubSession, ctx: TurnContext, code = "PROVIDER_UNAVAILABLE", before: GatewayEvent[] = [], fields: FailureFields = {}): void {
    const started = transcript("plain_text")[0];
    this.later(300, () => {
      const ev = this.mapBridge(s, ctx, started);
      if (ev) this.append(s, ev);
    }, s);
    before.forEach((g, i) => {
      this.later(300 + this.opts.stepMs * (i + 1), () => {
        if (g.type === "turn.completed") ctx.attempt.status = "AWAITING_TOOL_RESULTS";
        if (g.type === "turn.started") ctx.attempt.status = "STREAMING";
        this.append(s, { task_id: ctx.task.task_id, turn_id: ctx.agentTurn.turn_id, attempt_id: ctx.attempt.attempt_id, type: g.type, payload: g.payload });
      }, s);
    });
    this.later(300 + this.opts.stepMs * (before.length + 2), () => {
      const failure = {
        retryable: true,
        consumer_action: "NEW_ATTEMPT",
        side_effect_state: "NONE_DISPATCHED",
        retry_after_seconds: null,
        message_safe: "The provider did not answer this turn. Your message is kept and nothing was run.",
        ...fields,
      };
      ctx.attempt.status = "FAILED";
      ctx.attempt.retryable = failure.retryable;
      ctx.attempt.terminal = code;
      ctx.attempt.ended = now();
      ctx.agentTurn.status = "FAILED";
      this.write(s, () => {
        this.append(s, {
          task_id: ctx.task.task_id,
          turn_id: ctx.agentTurn.turn_id,
          attempt_id: ctx.attempt.attempt_id,
          type: "turn.failed",
          payload: { code, ...failure },
        });
        this.moveTask(s, ctx.task, "WAITING_INPUT", code, ctx.attempt.attempt_id);
      });
    }, s);
  }

  startMessage(s: StubSession, req: { client_message_id: string; text: string; mode: "ASK" | "BUILD" }) {
    const at = now();
    const ctxId = newId("ctx");
    const task: Task = { task_id: newId("tsk"), state: "IDLE", state_reason: null, ctxRev: s.context_revision, ctx: ctxId, mode: req.mode, pinned: s.pinned, created: at, updated: at, stopped: null };
    const userTurn: Turn = { turn_id: newId("trn"), task_id: task.task_id, role: "USER", cmid: req.client_message_id, text: req.text, ctx: ctxId, status: "COMPLETED", created: at, completed: at };
    const agentTurn: Turn = { turn_id: newId("trn"), task_id: task.task_id, role: "AGENT", cmid: null, text: null, ctx: ctxId, status: "PENDING", created: at, completed: null };
    const attempt: Attempt = { attempt_id: newId("att"), turn_id: agentTurn.turn_id, ordinal: 1, status: "PENDING", terminal: null, started: at, ended: null };
    s.tasks.set(task.task_id, task);
    s.turns.set(userTurn.turn_id, userTurn);
    s.turns.set(agentTurn.turn_id, agentTurn);
    s.attempts.set(attempt.attempt_id, attempt);
    for (const x of [task.task_id, userTurn.turn_id, agentTurn.turn_id, attempt.attempt_id]) this.byId.set(x, s);
    s.latestTask = task;
    s.latestAgentTurn = agentTurn;
    s.latestAttempt = attempt;
    s.messages += 1;
    if (s.title === null) s.title = req.text.slice(0, 80);
    this.write(s, () => {
      this.append(s, {
        task_id: task.task_id,
        turn_id: userTurn.turn_id,
        attempt_id: null,
        type: "turn.accepted",
        payload: { turn_id: userTurn.turn_id, task_id: task.task_id, client_message_id: req.client_message_id, text: req.text, mode: req.mode, created_at_utc_ms: at },
      });
      task.state = "RUNNING";
      this.append(s, {
        task_id: task.task_id,
        turn_id: agentTurn.turn_id,
        attempt_id: attempt.attempt_id,
        type: "task.state_changed",
        payload: { task_id: task.task_id, from: null, to: "RUNNING", reason_code: null },
      });
    });
    const ctx: TurnContext = { task, userTurn, agentTurn, attempt };
    s.ctx = ctx;
    let plan: ReturnType<NonNullable<Extension["transcriptFor"]>> = null;
    for (const ext of this.exts) {
      plan = ext.transcriptFor?.(s, req.text) ?? null;
      if (plan) break;
    }
    if (plan?.fail) this.scheduleFailure(s, ctx, plan.fail, plan.before, plan.failure);
    else {
      ctx.rest = plan?.rest;
      this.schedule(s, ctx, plan?.events ?? transcript("plain_text"));
    }
    return { schema_version: "ai_native.turn_receipt.v1", turn: this.pubTurn(s, userTurn), task: this.pubTask(s, task), attempt: this.pubAttempt(attempt), replayed: false };
  }

  /** A new attempt of the failed agent turn (no compute, no new user turn). */
  retry(s: StubSession) {
    const ctx = s.ctx!;
    const attempt: Attempt = { attempt_id: newId("att"), turn_id: ctx.agentTurn.turn_id, ordinal: ctx.attempt.ordinal + 1, status: "PENDING", terminal: null, started: now(), ended: null };
    s.attempts.set(attempt.attempt_id, attempt);
    this.byId.set(attempt.attempt_id, s);
    ctx.attempt = attempt;
    s.latestAttempt = attempt;
    ctx.agentTurn.status = "PENDING";
    const from = ctx.task.state;
    ctx.task.state = "RUNNING";
    ctx.task.state_reason = null;
    ctx.task.stopped = null;
    this.append(s, {
      task_id: ctx.task.task_id,
      turn_id: ctx.agentTurn.turn_id,
      attempt_id: attempt.attempt_id,
      type: "task.state_changed",
      payload: { task_id: ctx.task.task_id, from, to: "RUNNING", reason_code: "USER_RETRY" },
    });
    this.schedule(s, ctx, transcript("plain_text"));
    return { schema_version: "ai_native.turn_receipt.v1", turn: this.pubTurn(s, ctx.userTurn), task: this.pubTask(s, ctx.task), attempt: this.pubAttempt(attempt), replayed: false };
  }

  /** Seeds a completed history synchronously (00 Resume rows, 05 reload). */
  seedCompleted(s: StubSession, text: string, events: BridgeEvent[] = transcript("plain_text")): void {
    this.startMessageQuiet(s, text);
    const ctx = s.ctx!;
    for (const b of events) {
      const ev = this.mapBridge(s, ctx, b);
      if (ev && b.type !== "turn.completed") this.append(s, ev);
      else if (ev) this.append(s, ev);
    }
    ctx.attempt.status = "COMPLETED";
    ctx.attempt.ended = now();
    ctx.agentTurn.status = "COMPLETED";
    this.moveTask(s, ctx.task, "COMPLETED", null, ctx.attempt.attempt_id);
  }

  private startMessageQuiet(s: StubSession, text: string): void {
    const saved = this.exts.splice(0, this.exts.length);
    try {
      this.startMessage(s, { client_message_id: `cm-seed-${s.messages + 1}`.padEnd(12, "0"), text, mode: s.mode });
    } finally {
      this.exts.push(...saved);
      this.cancel(s);
    }
  }
}

const LIVE_ACTIONS = new Set(["conversation.send", "tasks.control", "interactions.reply", "turns.retry"]);

/**
 * A screen fixture snapshot (FE builder) projected onto a live session: ids,
 * revisions, cursor and clocks are the session's; once the user sends a
 * message, the task axis, the selection and the chat affordances are the
 * engine's (so a reply, a failure or a retry moves them like the server).
 */
export function overlaySnapshot(s: StubSession, fx: SessionSnapshot, url: URL): SessionSnapshot {
  const out: SessionSnapshot = {
    ...fx,
    session_id: s.session_id,
    view_context_id: url.searchParams.get("view_context_id"),
    snapshot_revision: s.snapshot_revision,
    event_cursor: s.events.length,
    server_time_utc_ms: now(),
    observed_at_utc_ms: s.updated,
    workspace_id: s.workspace_id,
    context: { ...fx.context, revision: s.context_revision, mode: s.mode },
    available_actions: fx.available_actions.map((a) => ({ ...a, context_revision: s.context_revision })),
  };
  if (s.latestTask) {
    const world = s.world;
    const live = world.affordances(s);
    out.axes = { ...out.axes, task: s.latestTask.state };
    out.selected = { ...out.selected, task_id: s.latestTask.task_id, turn_id: s.latestAgentTurn?.turn_id ?? null };
    out.available_actions = [...out.available_actions.filter((a) => !LIVE_ACTIONS.has(a.action_id)), ...live.filter((a) => LIVE_ACTIONS.has(a.action_id))];
    const attention = out.pending_attention.filter((a) => a.kind !== "INTERACTION" && a.kind !== "PROVIDER_FAILED" && a.kind !== "STOPPED");
    for (const i of s.interactions.values()) if (i.status === "AWAITING_USER") attention.push({ kind: "INTERACTION", ref: i.interaction_id } as SessionSnapshot["pending_attention"][number]);
    if (s.latestAttempt?.status === "FAILED" && s.latestTask.state === "WAITING_INPUT") attention.push({ kind: "PROVIDER_FAILED", ref: s.latestAttempt.attempt_id } as SessionSnapshot["pending_attention"][number]);
    out.pending_attention = attention;
    out.counts = world.counts(s);
    out.usage_summary = world.usageAgg(s);
  }
  return out;
}
