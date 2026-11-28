/**
 * S9-F12 (F12-L1-01, FINDING-L1-01) · the turn worker runs the turns of
 * different sessions concurrently, keeps the rows of one session serial in
 * claim order, never holds more than the claim batch (4) at once, claims a
 * freed slot or a newly committed send at once (no head-of-line blocking
 * behind a running turn), never processes a row it already holds twice, acks
 * each row after its own turn, and still rejects the drain when a row fails
 * (the failed row stays unacked for the lease to reclaim, other sessions
 * finish).
 *
 * No database, no timer started (the worker is built with the module flag
 * off, so `onApplicationBootstrap` never arms the sweep).
 */

import { describe, expect, it } from "vitest";

import { AiNativeClock } from "../src/ai-native/clock";
import type { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import type { AiNativeStore, OutboxRow } from "../src/ai-native/session.store";

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: unknown) => void;
}

function deferred(): Deferred {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

function row(id: string, sessionId: string, createdAt: number): OutboxRow {
  return { outbox_id: id, session_id: sessionId, kind: "TURN_START", payload: { attempt_id: `att_${id}` }, created_at: createdAt, claimed_at: null, acked_at: null };
}

/** An outbox with the claim rule of the memory store (oldest first, at most `limit`, unacked and unclaimed). */
function cell(rows: OutboxRow[], options: { leaseExpired?: boolean } = {}) {
  const outbox = rows.map((item) => ({ ...item }));
  const claims: number[] = [];
  const acks: string[] = [];
  const store = {
    withSystem: async <T>(work: (tx: unknown) => Promise<T>) => work({
      claimOutbox: async (limit: number, _staleBefore: number, now: number) => {
        // `leaseExpired`: every unacked row counts as stale, as after a turn longer than AI_NATIVE_OUTBOX_LEASE_MS.
        const claimable = outbox.filter((item) => item.acked_at === null && (item.claimed_at === null || options.leaseExpired === true)).slice(0, limit);
        for (const item of claimable) item.claimed_at = now;
        claims.push(claimable.length);
        return claimable.map((item) => ({ ...item }));
      },
      ackOutbox: async (id: string, now: number) => {
        const item = outbox.find((candidate) => candidate.outbox_id === id);
        if (item) item.acked_at = now;
        acks.push(id);
      },
    }),
  } as unknown as AiNativeStore;
  const add = (item: OutboxRow) => { outbox.push({ ...item }); };
  return { store, outbox, claims, acks, add };
}

/** A gateway whose turns end only when the test says so; it records start order and the peak of turns in flight. */
function scriptedGateway() {
  const turns = new Map<string, Deferred>();
  const started: string[] = [];
  let inFlight = 0;
  let peak = 0;
  const gateway = {
    process: async (item: OutboxRow) => {
      const turn = deferred();
      turns.set(item.outbox_id, turn);
      started.push(item.outbox_id);
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      try {
        await turn.promise;
      } finally {
        inFlight -= 1;
      }
    },
  } as unknown as AgentGateway;
  return { gateway, turns, started, peak: () => peak };
}

const flush = async () => { for (let index = 0; index < 20; index += 1) await Promise.resolve(); };

function worker(store: AiNativeStore, gateway: AgentGateway) {
  return new AiNativeTurnWorker(store, gateway, new AiNativeClock(), { FEATURE_AI_NATIVE: "false" });
}

describe("S9-F12 · F12-L1-01 turn worker drains sessions concurrently", () => {
  it("starts the first turn of every claimed session before any turn ends", async () => {
    const c = cell([row("o1", "ses_a", 1), row("o2", "ses_b", 2), row("o3", "ses_c", 3), row("o4", "ses_d", 4)]);
    const g = scriptedGateway();
    const drained = worker(c.store, g.gateway).drain();
    await flush();
    expect(g.started).toEqual(["o1", "o2", "o3", "o4"]);
    expect(c.acks).toEqual([]);
    for (const id of ["o3", "o1", "o4", "o2"]) g.turns.get(id)!.resolve();
    await expect(drained).resolves.toBe(4);
    // Each row is acked after its own turn, in completion order, never before it.
    expect(c.acks).toEqual(["o3", "o1", "o4", "o2"]);
    expect(g.peak()).toBe(4);
  });

  it("keeps rows of one session serial in claim order while another session runs", async () => {
    const c = cell([row("a1", "ses_a", 1), row("b1", "ses_b", 2), row("a2", "ses_a", 3)]);
    const g = scriptedGateway();
    const drained = worker(c.store, g.gateway).drain();
    await flush();
    expect(g.started).toEqual(["a1", "b1"]);
    g.turns.get("b1")!.resolve();
    await flush();
    expect(g.started).toEqual(["a1", "b1"]);
    g.turns.get("a1")!.resolve();
    await flush();
    expect(g.started).toEqual(["a1", "b1", "a2"]);
    expect(c.acks).toEqual(["b1", "a1"]);
    g.turns.get("a2")!.resolve();
    await expect(drained).resolves.toBe(3);
    expect(c.acks).toEqual(["b1", "a1", "a2"]);
  });

  it("never holds more than the claim batch (4): a fifth session takes the first freed slot, a sixth the next one", async () => {
    const c = cell([1, 2, 3, 4, 5, 6].map((index) => row(`o${index}`, `ses_${index}`, index)));
    const g = scriptedGateway();
    const drained = worker(c.store, g.gateway).drain();
    await flush();
    expect(g.started).toEqual(["o1", "o2", "o3", "o4"]);
    expect(c.claims).toEqual([4]);
    g.turns.get("o2")!.resolve();
    await flush();
    expect(g.started).toEqual(["o1", "o2", "o3", "o4", "o5"]);
    expect(c.claims.slice(0, 2)).toEqual([4, 1]);
    g.turns.get("o4")!.resolve();
    await flush();
    expect(g.started).toEqual(["o1", "o2", "o3", "o4", "o5", "o6"]);
    for (const id of ["o1", "o3", "o5", "o6"]) g.turns.get(id)!.resolve();
    await expect(drained).resolves.toBe(6);
    expect(c.acks).toEqual(["o2", "o4", "o1", "o3", "o5", "o6"]);
    expect(g.peak()).toBe(4);
    expect(Math.max(...c.claims)).toBeLessThanOrEqual(4);
  });

  it("a send committed while a long turn runs starts at once when the write kicks the worker (no head-of-line blocking)", async () => {
    const c = cell([row("o1", "ses_a", 1)]);
    const g = scriptedGateway();
    const w = worker(c.store, g.gateway);
    const drained = w.drain();
    await flush();
    expect(g.started).toEqual(["o1"]);
    c.add(row("o2", "ses_b", 2));
    w.kick();
    await flush();
    expect(g.started).toEqual(["o1", "o2"]);
    g.turns.get("o2")!.resolve();
    g.turns.get("o1")!.resolve();
    await expect(drained).resolves.toBe(2);
    expect(c.acks).toEqual(["o2", "o1"]);
  });

  it("never processes twice a row it already holds when a re-claim returns it after its lease", async () => {
    const c = cell([row("o1", "ses_a", 1)], { leaseExpired: true });
    const g = scriptedGateway();
    const w = worker(c.store, g.gateway);
    const drained = w.drain();
    await flush();
    w.kick();
    await flush();
    w.kick();
    await flush();
    expect(g.started).toEqual(["o1"]);
    g.turns.get("o1")!.resolve();
    await expect(drained).resolves.toBe(1);
    expect(c.acks).toEqual(["o1"]);
  });

  it("a failed turn rejects the drain after the other sessions finish; the failed row and the rest of its session stay unacked", async () => {
    const c = cell([row("a1", "ses_a", 1), row("b1", "ses_b", 2), row("a2", "ses_a", 3)]);
    const g = scriptedGateway();
    const drained = worker(c.store, g.gateway).drain();
    await flush();
    g.turns.get("a1")!.reject(new Error("bridge exploded"));
    await flush();
    // The failing session stops; the other session is not cut short.
    expect(g.started).toEqual(["a1", "b1"]);
    g.turns.get("b1")!.resolve();
    await expect(drained).rejects.toThrow("bridge exploded");
    expect(c.acks).toEqual(["b1"]);
    expect(c.outbox.filter((item) => item.acked_at === null).map((item) => item.outbox_id)).toEqual(["a1", "a2"]);
  });
});
