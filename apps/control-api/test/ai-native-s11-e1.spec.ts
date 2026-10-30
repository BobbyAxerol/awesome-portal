/**
 * S11-E1 · the backend leftovers of waves 1 and 2 (memory lane; the
 * repository half is `ai-native-s11-e1.db.spec.ts`).
 *
 * Proves, each failing before S11-E1:
 * - C1 leftover (A: §4.5): the evidence / application cache sits on the
 *   `research.read_evidence` path. Reuse needs the same workspace, actor,
 *   scope and run at the run's last observed revision, a COMPLETE hub with a
 *   revision, a membership re-check (a refusal evicts and the read goes live),
 *   and for a causal task a cutoff the cached data closed by (no cutoff → the
 *   read stays live). A live read that sees a new revision drops every entry
 *   of the run. Reads without cache facts bypass it. It is bound only with
 *   `FEATURE_AI_NATIVE_CONTEXT_V1` on and a REAL reader.
 * - C1 leftover (A: §4.4): the context item path. Attachments of a send are
 *   ids-only items through the one causal admission rule, labelled
 *   UNTRUSTED_DATA, carried in the current task block (the materializer
 *   re-renders the same digest), named by the ledger and kept by a retry;
 *   notes and screenshots past the cutoff or with an unknown time are
 *   excluded with their reason.
 * - C3 leftovers: `db_write_rate` is a counter of committed write statements
 *   per AI Native store (every repository records it); the scope-only
 *   metrics read answers a Portal ADMIN with typed absence (never 0) and
 *   anyone else NOT_PERMITTED with no values.
 * - B5 / C4 leftover: a STOPPED continuation names its START.
 * - B2 leftover: the ANX-01 review fallback catalog is config-filtered.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import type { Pool } from "pg";
import { describe, expect, it } from "vitest";

import { CachedEvidenceReader, evaluationScopeOfPlan, evidenceReaderFor, hubDataThroughUtcMs, reusableHub } from "../src/ai-native/context/evidence-cache-reader";
import { AiNativeEvidenceReadError, type AiNativeEvidenceRead, type AiNativeEvidenceReader, type AiNativeEvidenceReadInput, FixtureEvidenceReader, ResearchEvidenceReader }
  from "../src/ai-native/context/evidence-reader";
import { admitContextItems, attachmentItems } from "../src/ai-native/context/context-items";
import { runAiNativeUnit } from "../src/ai-native/context/unit-of-work";
import { continuationOf, type ContinuationFacts } from "../src/ai-native/experiments/continuation.logic";
import { AiNativeToolExecutor, type ToolExecutionContext } from "../src/ai-native/gateway/tools";
import { toolsForConfig, toolsForMode } from "../src/ai-native/gateway/policy";
import { reviewFallbackTools } from "../src/ai-native/memory/reviews.service";
import { AI_NATIVE_DB_STORES, countWriteStatements, isWriteStatement } from "../src/ai-native/metrics/db-writes";
import { AI_NATIVE_OPS_METRICS, AiNativeOpsMetrics } from "../src/ai-native/metrics/ops-metrics";
import { AiNativeOpsMetricsController } from "../src/ai-native/metrics/ops-metrics.controller";
import { AiNativeOpsMetricsGetV1ResponseSchema } from "../src/ai-native/metrics/ops-metrics.contract";
import { AiNativeOpsMetricsReadService } from "../src/ai-native/metrics/ops-metrics.read";
import { conformanceHarness } from "../src/ai-native/provider/conformance/harness";
import { ProviderTestAdapter, type ScriptItem } from "../src/ai-native/provider/conformance/test-adapter";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import type { AiNativeContextRef } from "../src/ai-native/session.contract";
import { BoundedResearchReadAdmission } from "../src/research/bounded-read";
import type { ResearchEvidenceHubResponse } from "../src/research/evidence.contract";
import { AiNativeError } from "../src/ai-native/ai-native.error";

const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const FIXTURE_HUB = JSON.parse(readFileSync(resolve(contractsRoot, "ai-native/bridge/evidence/research_evidence_hub.fixture.json"), "utf8")) as ResearchEvidenceHubResponse;

const WS = "ws_s11e1_a";
const OTHER_WS = "ws_s11e1_b";
const ACTOR = "usr_s11e1_a";
const OTHER = "usr_s11e1_b";
const RUN = `rrun_${"ab".repeat(16)}`;
const REVISION_1 = `p13r1_${"1".repeat(64)}`;
const REVISION_2 = `p13r1_${"2".repeat(64)}`;
const DATA_END = 1_790_000_000_000;

function hub(over: { revision?: string | null; readiness?: "COMPLETE" | "PARTIAL" | "NOT_READY"; dataEnd?: number | null; runId?: string } = {}): ResearchEvidenceHubResponse {
  const dataEnd = over.dataEnd === undefined ? DATA_END : over.dataEnd;
  return {
    ...FIXTURE_HUB,
    run_id: over.runId ?? RUN,
    revision: over.revision === undefined ? REVISION_1 : over.revision,
    readiness: over.readiness ?? "COMPLETE",
    core: {
      ...FIXTURE_HUB.core,
      ...(dataEnd === null ? {} : { dataset_coverage: { availability: { state: "AVAILABLE", reason_code: null }, range_scope: "FULL_SNAPSHOT_QUERY",
        range: { start_utc_ms: DATA_END - 86_400_000, end_exclusive_utc_ms: dataEnd }, rows: 24, gaps: 0, missing_bar_count: 0, columns: ["close"] } }),
    },
  } as ResearchEvidenceHubResponse;
}

/** A REAL-kind reader double that counts upstream reads and answers the hub the test sets. */
class CountingReader implements AiNativeEvidenceReader {
  readonly kind = "REAL" as const;
  calls: AiNativeEvidenceReadInput[] = [];
  next: () => ResearchEvidenceHubResponse = () => hub();
  members = new Set([`${WS}|${ACTOR}`, `${WS}|${OTHER}`, `${OTHER_WS}|${ACTOR}`]);

  async read(input: AiNativeEvidenceReadInput): Promise<AiNativeEvidenceRead> {
    this.calls.push(input);
    if (!this.members.has(`${input.workspaceId}|${input.actorUserId}`)) throw new AiNativeEvidenceReadError("NOT_READABLE");
    return { source_kind: "REAL", hub: { ...this.next(), run_id: input.runId } };
  }
}

function cached(over: { ttlMs?: number; now?: () => number } = {}) {
  const inner = new CountingReader();
  const reader = new CachedEvidenceReader(inner, async (workspaceId, actorUserId) => inner.members.has(`${workspaceId}|${actorUserId}`),
    { maxEntries: 16, ttlMs: over.ttlMs ?? 60_000, now: over.now ?? (() => 1_000) });
  return { inner, reader };
}

const facts = (over: Partial<{ sessionId: string; scopeMode: "CAUSAL" | "RETROSPECTIVE"; causal: boolean; cutoffUtcMs: number | null }> = {}) =>
  ({ sessionId: "ses_aaaaaaaaaaaaaaaaaaaa", scopeMode: "CAUSAL" as const, causal: false, cutoffUtcMs: null, ...over });
const input = (over: Partial<AiNativeEvidenceReadInput> = {}): AiNativeEvidenceReadInput => ({ actorUserId: ACTOR, workspaceId: WS, runId: RUN, cache: facts(), ...over });

describe("S11-E1 · the evidence cache on the evidence read path (C1 leftover, A: §4.5)", () => {
  it("reuses a COMPLETE revision for the same workspace, actor, scope and run; the reused read is the same document", async () => {
    const { inner, reader } = cached();
    const first = await reader.read(input());
    const second = await reader.read(input());
    expect(inner.calls).toHaveLength(1);
    expect(second).toEqual(first);
    expect(reader.stats).toMatchObject({ HIT: 1, MISS: 1 });
    expect(reader.kind).toBe("REAL");
  });

  it("re-checks membership before reuse: a refusal evicts the entry and the read goes live (the live reader refuses typed)", async () => {
    const { inner, reader } = cached();
    await reader.read(input());
    inner.members.delete(`${WS}|${ACTOR}`);
    await expect(reader.read(input())).rejects.toBeInstanceOf(AiNativeEvidenceReadError);
    expect(inner.calls).toHaveLength(2);
    inner.members.add(`${WS}|${ACTOR}`);
    await reader.read(input());
    expect(inner.calls).toHaveLength(3);
  });

  it("never shares an entry across actors or workspaces", async () => {
    const { inner, reader } = cached();
    await reader.read(input());
    await reader.read(input({ actorUserId: OTHER }));
    await reader.read(input({ workspaceId: OTHER_WS }));
    expect(inner.calls).toHaveLength(3);
  });

  it("a live read that observes a new revision drops every entry of the run (any actor)", async () => {
    const { inner, reader } = cached();
    await reader.read(input());
    inner.next = () => hub({ revision: REVISION_2 });
    const other = await reader.read(input({ actorUserId: OTHER }));
    expect(other.hub.revision).toBe(REVISION_2);
    const again = await reader.read(input());
    expect(again.hub.revision).toBe(REVISION_2);
    expect(inner.calls).toHaveLength(3);
    expect(reader.stats.INVALIDATED).toBe(1);
    await reader.read(input());
    expect(inner.calls).toHaveLength(3);
  });

  it("never stores a PARTIAL / NOT_READY hub or one without a revision; past the TTL the entry is gone", async () => {
    for (const next of [() => hub({ readiness: "PARTIAL" }), () => hub({ readiness: "NOT_READY" }), () => hub({ revision: null })]) {
      const { inner, reader } = cached();
      inner.next = next;
      await reader.read(input());
      await reader.read(input());
      expect(inner.calls).toHaveLength(2);
    }
    expect(reusableHub(hub())).toBe(true);
    expect(reusableHub(hub({ readiness: "PARTIAL" }))).toBe(false);
    let now = 1_000;
    const timed = cached({ ttlMs: 100, now: () => now });
    await timed.reader.read(input());
    now += 101;
    await timed.reader.read(input());
    expect(timed.inner.calls).toHaveLength(2);
  });

  it("a causal task without a cutoff never reuses; with a cutoff an entry whose data runs past it, or whose end is unknown, is refused", async () => {
    const live = cached();
    await live.reader.read(input({ cache: facts({ causal: true }) }));
    await live.reader.read(input({ cache: facts({ causal: true }) }));
    expect(live.inner.calls).toHaveLength(2);
    expect(live.reader.stats.BYPASS).toBe(2);

    const within = cached();
    await within.reader.read(input({ cache: facts({ causal: true, cutoffUtcMs: DATA_END }) }));
    await within.reader.read(input({ cache: facts({ causal: true, cutoffUtcMs: DATA_END }) }));
    expect(within.inner.calls).toHaveLength(1);

    const past = cached();
    await past.reader.read(input({ cache: facts({ causal: true, cutoffUtcMs: DATA_END - 1 }) }));
    await past.reader.read(input({ cache: facts({ causal: true, cutoffUtcMs: DATA_END - 1 }) }));
    expect(past.inner.calls).toHaveLength(2);

    const unknown = cached();
    unknown.inner.next = () => hub({ dataEnd: null });
    await unknown.reader.read(input({ cache: facts({ causal: true, cutoffUtcMs: DATA_END }) }));
    await unknown.reader.read(input({ cache: facts({ causal: true, cutoffUtcMs: DATA_END }) }));
    expect(unknown.inner.calls).toHaveLength(2);
    expect(hubDataThroughUtcMs(hub())).toBe(DATA_END);
    expect(hubDataThroughUtcMs(hub({ dataEnd: null }))).toBeNull();
  });

  it("a retrospective entry never serves the causal scope (the scope is part of the key)", async () => {
    const { inner, reader } = cached();
    await reader.read(input({ cache: facts({ scopeMode: "RETROSPECTIVE" }) }));
    await reader.read(input({ cache: facts({ scopeMode: "CAUSAL" }) }));
    expect(inner.calls).toHaveLength(2);
  });

  it("a read without cache facts (memory ports, ref access, snapshot) bypasses the cache but still invalidates on a new revision", async () => {
    const { inner, reader } = cached();
    await reader.read(input());
    inner.next = () => hub({ revision: REVISION_2 });
    await reader.read(input({ cache: undefined }));
    await reader.read(input());
    expect(inner.calls).toHaveLength(3);
  });

  it("the tool executor hands the session scope facts to the reader: a chat reuses, a causal task stays live", async () => {
    const { inner, reader } = cached();
    const tools = new AiNativeToolExecutor(reader);
    const context = (over: Partial<ToolExecutionContext>): ToolExecutionContext => ({
      contextRevision: 1, manifest: {} as ToolExecutionContext["manifest"], pinnedRefs: [{ ref_kind: "RUN", ref: RUN }], actorUserId: ACTOR, workspaceId: WS,
      nowUtcMs: 2_000, sessionId: "ses_aaaaaaaaaaaaaaaaaaaa", taskKind: "CHAT", ...over });
    await tools.execute("research.read_evidence", { run_id: RUN }, context({}));
    await tools.execute("research.read_evidence", { run_id: RUN }, context({}));
    expect(inner.calls).toHaveLength(1);
    expect(inner.calls[0]!.cache).toEqual({ sessionId: "ses_aaaaaaaaaaaaaaaaaaaa", scopeMode: "CAUSAL", causal: false, cutoffUtcMs: null });
    await tools.execute("research.read_evidence", { run_id: RUN }, context({ taskKind: "AUTHORING", evaluationScope: { mode: "CAUSAL", causal: true } }));
    await tools.execute("research.read_evidence", { run_id: RUN }, context({ taskKind: "AUTHORING", evaluationScope: { mode: "CAUSAL", causal: true } }));
    expect(inner.calls).toHaveLength(3);
    // No recorded scope on an AUTHORING attempt: causal by the task kind (fail closed).
    await tools.execute("research.read_evidence", { run_id: RUN }, context({ taskKind: "AUTHORING" }));
    expect(inner.calls.at(-1)!.cache).toMatchObject({ causal: true });
    expect(evaluationScopeOfPlan({ evaluation_scope: { mode: "RETROSPECTIVE", scope_id: null, seq: 2, cutoff_rule: "T_OPEN_PLUS_INTERVAL_LE_CUTOFF", causal: false } }))
      .toEqual({ mode: "RETROSPECTIVE", causal: false, cutoffUtcMs: null });
    expect(evaluationScopeOfPlan({ evaluation_scope: { mode: "CAUSAL", scope_id: null, seq: 0, cutoff_rule: "T_OPEN_PLUS_INTERVAL_LE_CUTOFF", causal: true, cutoff_utc_ms: 1_700_000_000_000 } }))
      .toEqual({ mode: "CAUSAL", causal: true, cutoffUtcMs: 1_700_000_000_000 }); // S12-P16 (F29)
    expect(evaluationScopeOfPlan({ evaluation_scope: { mode: "SIDEWAYS" } })).toBeNull();
    expect(evaluationScopeOfPlan(null)).toBeNull();
  });

  it("is bound only with FEATURE_AI_NATIVE_CONTEXT_V1 on and a REAL reader (flag off: the S10 binding exactly)", () => {
    const research = Object.create(ResearchEvidenceReader.prototype) as ResearchEvidenceReader;
    Object.defineProperty(research, "kind", { value: "REAL" });
    const workspaces = { isMember: async () => true };
    expect(evidenceReaderFor({ FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "false", FEATURE_AI_NATIVE_CONTEXT_V1: "false" }, research, workspaces)).toBe(research);
    expect(evidenceReaderFor({ FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true", FEATURE_AI_NATIVE_CONTEXT_V1: "true" }, research, workspaces)).toBeInstanceOf(FixtureEvidenceReader);
    const bound = evidenceReaderFor({ FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "false", FEATURE_AI_NATIVE_CONTEXT_V1: "true" }, research, workspaces);
    expect(bound).toBeInstanceOf(CachedEvidenceReader);
    expect(bound.kind).toBe("REAL");
  });
});

// ---------------------------------------------------------------- context items (attachments)

const started: ScriptItem = { event: "turn.started", payload: {} };
const say = (value: string): ScriptItem => ({ event: "text.delta", payload: { block_index: 0, text: value } });
const end: ScriptItem = { event: "turn.completed", payload: { terminal_reason: "END_TURN", pending_tool_call_ids: [], pending_interaction_id: null, final_usage_receipt_id: null, notices: [] } };
const unavailable: ScriptItem = { event: "turn.failed", payload: { error: { schema_version: "ai_native.agent_bridge.error.v1", code: "PROVIDER_UNAVAILABLE", retryable: true,
  consumer_action: "NEW_ATTEMPT", side_effect_state: "NONE_DISPATCHED", auto_fallback: false, retry_after_seconds: null, message_safe: "scripted unavailable" } } };

describe("S11-E1 · the context item path: attachments, notes, screenshots through the causal admission rule (C1 leftover, A: §4.4)", () => {
  const pins: AiNativeContextRef[] = [{ ref_kind: "RUN", ref: RUN }];

  it("admits ids-only attachments as UNTRUSTED_DATA; excludes notes / screenshots past the cutoff or with an unknown time; a retrospective scope admits with its label", () => {
    const items = [
      ...attachmentItems([{ ref_kind: "RUN", ref: RUN }, { ref_kind: "DATASET", ref: "crypto-binance-1m" }, { ref_kind: "RUN", ref: RUN }], pins),
      { kind: "NOTE" as const, ref: "note-1", data_through_utc_ms: DATA_END + 1, ids_only: false, ref_kind: null, pinned: null },
      { kind: "SCREENSHOT" as const, ref: "shot-1", data_through_utc_ms: null, ids_only: false, ref_kind: null, pinned: null },
      { kind: "SCREENSHOT" as const, ref: "shot-2", data_through_utc_ms: DATA_END, ids_only: false, ref_kind: null, pinned: null },
    ];
    expect(items.filter((item) => item.kind === "ATTACHMENT")).toHaveLength(2);
    const causal = admitContextItems(items, { mode: "CAUSAL", causalTask: true, cutoffUtcMs: DATA_END });
    expect(causal.delivered.map((item) => [item.kind, item.ref, item.admission, item.trust])).toEqual([
      ["ATTACHMENT", RUN, "IDS_ONLY", "UNTRUSTED_DATA"], ["ATTACHMENT", "crypto-binance-1m", "IDS_ONLY", "UNTRUSTED_DATA"], ["SCREENSHOT", "shot-2", "WITHIN_CUTOFF", "UNTRUSTED_DATA"]]);
    expect(causal.delivered.map((item) => item.pinned)).toEqual([true, false, null]);
    expect(causal.exclusions).toEqual([
      { source: "ITEM", ref: "NOTE:note-1", reason: "PAST_CUTOFF", count: 1 },
      { source: "ITEM", ref: "SCREENSHOT:shot-1", reason: "CUTOFF_UNKNOWN", count: 1 },
    ]);
    const retro = admitContextItems(items, { mode: "RETROSPECTIVE", causalTask: true, cutoffUtcMs: DATA_END });
    expect(retro.exclusions).toEqual([]);
    expect(new Set(retro.delivered.map((item) => item.admission))).toEqual(new Set(["RETROSPECTIVE_LABEL"]));
    expect(retro.delivered.every((item) => item.trust === "UNTRUSTED_DATA")).toBe(true);
  });

  function wired(script: (attemptIndex: number) => ScriptItem[], contextV1 = true) {
    let target: ReturnType<typeof conformanceHarness> | null = null;
    const adapter = new ProviderTestAdapter((context) => script(context.attemptIndex),
      { pull: { materialize: (request, signal) => (target as ReturnType<typeof conformanceHarness>).materializer.materialize(request, signal) } });
    const h = conformanceHarness({ adapter, contextV1, config: contextV1 ? { FEATURE_AI_NATIVE_CONTEXT_V1: "true", AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS: 8 } : {} });
    target = h;
    return { h, adapter };
  }

  const sendWith = async (h: ReturnType<typeof conformanceHarness>, sessionId: string, attachments: AiNativeContextRef[]) => {
    const snap = await h.sessions.snapshot(h.actor, sessionId, null);
    return h.messages.send(h.actor, sessionId, { client_message_id: h.key("msg"), idempotency_key: h.key("send"), text: "Look at these.", mode: "ASK",
      context_revision: snap.body.context.revision, attachments });
  };

  it("context v1: a send's attachments ride the current task block (ids only), the plan records them, the ledger names them, the materializer re-renders the digest", async () => {
    const { h, adapter } = wired(() => [started, say("Seen."), end]);
    const session = await h.createSession("ASK", pins);
    const sent = await sendWith(h, session.session_id, [{ ref_kind: "RUN", ref: RUN }, { ref_kind: "DATASET", ref: "crypto-binance-1m" }]);
    await h.worker.drain();
    const plan = h.store.state.attempts[sent.attempt.attempt_id]!.context_plan as Record<string, unknown> & { context_ledger: { entries: Array<{ inclusion: string; cutoff: string }> } };
    expect(plan.context_items).toEqual([
      { kind: "ATTACHMENT", ref_kind: "RUN", ref: RUN, trust: "UNTRUSTED_DATA", admission: "NOT_CAUSAL", pinned: true, data_through_utc_ms: null },
      { kind: "ATTACHMENT", ref_kind: "DATASET", ref: "crypto-binance-1m", trust: "UNTRUSTED_DATA", admission: "NOT_CAUSAL", pinned: false, data_through_utc_ms: null },
    ]);
    expect(plan.context_ledger.entries.find((entry) => entry.inclusion === "CURRENT_TASK")?.cutoff).toBe("IDS_ONLY");
    expect(adapter.pulls.length).toBeGreaterThan(0);
    expect(adapter.pulls.every((pull) => pull.ok)).toBe(true);
    const last = adapter.pulls.at(-1)!;
    const current = last.ok ? last.content.blocks.find((block) => block.kind === "CURRENT_TASK_DATA") : undefined;
    expect(current && JSON.parse(current.content).context_items).toEqual(plan.context_items);
    expect(h.store.state.attempts[sent.attempt.attempt_id]!.status).toBe("COMPLETED");
  });

  it("a retry recompiles with the same attachments", async () => {
    const { h } = wired((attemptIndex) => (attemptIndex === 0 ? [started, unavailable] : [started, say("Back."), end]));
    const session = await h.createSession("ASK", pins);
    const sent = await sendWith(h, session.session_id, [{ ref_kind: "RUN", ref: RUN }]);
    await h.worker.drain();
    const retried = await h.messages.retry(h.actor, sent.attempt.turn_id, { idempotency_key: h.key("retry") });
    await h.worker.drain();
    const first = (h.store.state.attempts[sent.attempt.attempt_id]!.context_plan as { context_items?: unknown }).context_items;
    const second = (h.store.state.attempts[retried.attempt.attempt_id]!.context_plan as { context_items?: unknown }).context_items;
    expect(second).toEqual(first);
    expect(Array.isArray(second) && second.length).toBe(1);
    expect(h.store.state.attempts[retried.attempt.attempt_id]!.status).toBe("COMPLETED");
  });

  it("context v1 off: attachments are not delivered (the ANX-01 plan carries no context items)", async () => {
    const { h } = wired(() => [started, say("Seen."), end], false);
    const session = await h.createSession("ASK", pins);
    const sent = await sendWith(h, session.session_id, [{ ref_kind: "RUN", ref: RUN }]);
    await h.worker.drain();
    expect(Object.keys(h.store.state.attempts[sent.attempt.attempt_id]!.context_plan as object)).not.toContain("context_items");
  });
});

// ---------------------------------------------------------------- ops metrics: db_write_rate + the read route

interface FakeClient {
  queries: string[];
  query: (sql: string | { text: string }, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount: number }>;
  release: () => void;
}

function fakePool(failOn?: RegExp): { pool: Pool; clients: FakeClient[] } {
  const clients: FakeClient[] = [];
  const pool = {
    connect: async () => {
      const client: FakeClient = {
        queries: [],
        query: async (sql) => {
          const text = typeof sql === "string" ? sql : sql.text;
          client.queries.push(text);
          if (failOn && failOn.test(text)) throw Object.assign(new Error("boom"), { code: "XX000" });
          return { rows: [], rowCount: 0 };
        },
        release: () => undefined,
      };
      clients.push(client);
      return client;
    },
  } as unknown as Pool;
  return { pool, clients };
}

describe("S11-E1 · db_write_rate counter and the scope-only metrics read (C3 leftovers, BR-108)", () => {
  it("db_write_rate is a counter per store: committed writes, a rate over the window, typed WINDOW_TOO_SHORT under 1 s; NOT_OBSERVED without writes", () => {
    let now = 10_000;
    const registry = new AiNativeOpsMetrics({ logger: { log: () => undefined }, monotonic: () => now });
    expect(registry.snapshot().measures.find((row) => row.measure === "db_write_rate")).toMatchObject({ state: "NOT_OBSERVED", count: 0 });
    expect(registry.snapshot().counters).toEqual([]);
    expect(registry.observe("db_write_rate", 3)).toBe(false);
    expect(registry.countWrites("session", 3)).toBe(true);
    expect(registry.countWrites("session", 0)).toBe(false);
    expect(registry.countWrites("bad store", 1)).toBe(false);
    expect(registry.countWrites("session", 1.5)).toBe(false);
    expect(registry.snapshot().counters).toEqual([
      { measure: "db_write_rate", unit: "writes_per_s", labels: { store: "session" }, writes: 3, window_ms: 0, rate_milli_per_s: null, rate_state: "WINDOW_TOO_SHORT" }]);
    now += 2_000;
    registry.countWrites("session", 1);
    registry.countWrites("drafts", 2);
    now += 2_000;
    const snapshot = registry.snapshot();
    expect(snapshot.counters).toEqual([
      { measure: "db_write_rate", unit: "writes_per_s", labels: { store: "drafts" }, writes: 2, window_ms: 2_000, rate_milli_per_s: 1_000, rate_state: "MEASURED" },
      { measure: "db_write_rate", unit: "writes_per_s", labels: { store: "session" }, writes: 4, window_ms: 4_000, rate_milli_per_s: 1_000, rate_state: "MEASURED" },
    ]);
    expect(snapshot.measures.find((row) => row.measure === "db_write_rate")).toEqual({ measure: "db_write_rate", unit: "writes_per_s", state: "MEASURED", count: 6 });
    registry.reset();
    expect(registry.snapshot().counters).toEqual([]);
  });

  it("counts INSERT / UPDATE / DELETE statements (and a WITH … INSERT) made through the counting client only", async () => {
    for (const sql of ["INSERT INTO t VALUES (1)", "  update t SET a = 1", "DELETE FROM t", "WITH x AS (SELECT 1) INSERT INTO t SELECT * FROM x", "MERGE INTO t USING s ON true"]) {
      expect(isWriteStatement(sql), sql).toBe(true);
    }
    for (const sql of ["SELECT 1", "SELECT * FROM t FOR UPDATE", "WITH x AS (SELECT 1) SELECT * FROM x", "SET LOCAL ROLE r", "COMMIT", "SELECT set_config('lock_timeout', $1, true)"]) {
      expect(isWriteStatement(sql), sql).toBe(false);
    }
    const { pool, clients } = fakePool();
    const client = await pool.connect();
    const counted = countWriteStatements(client);
    await counted.client.query("INSERT INTO t VALUES (1)");
    await counted.client.query({ text: "UPDATE t SET a = 2" } as never);
    await counted.client.query("SELECT 1");
    await client.query("INSERT INTO t VALUES (3)");
    expect(counted.writes()).toBe(2);
    expect(clients[0]!.queries).toHaveLength(4);
  });

  it("runAiNativeUnit records the committed writes of its store; a rolled back unit records nothing", async () => {
    AI_NATIVE_OPS_METRICS.reset();
    const admission = new BoundedResearchReadAdmission<AiNativeError>({ maximumActive: 1, maximumQueued: 1, waitTimeoutMs: 100, unavailable: () => AiNativeError.unavailable() });
    const budget = { acquireTimeoutMs: 100, statementTimeoutMs: 100, lockTimeoutMs: 100, idleTransactionTimeoutMs: 100 };
    const ok = fakePool();
    await runAiNativeUnit(ok.pool, admission, budget, "write", (client) => client, async (client) => {
      await client.query("INSERT INTO ai_native.x VALUES (1)");
      await client.query("UPDATE ai_native.x SET a = 1");
    }, undefined, "context");
    const failing = fakePool(/^DELETE/);
    await expect(runAiNativeUnit(failing.pool, admission, budget, "write", (client) => client, async (client) => {
      await client.query("INSERT INTO ai_native.x VALUES (1)");
      await client.query("DELETE FROM ai_native.x");
    }, undefined, "provider")).rejects.toBeInstanceOf(AiNativeError);
    expect(AI_NATIVE_OPS_METRICS.snapshot().counters.map((row) => [row.labels.store, row.writes])).toEqual([["context", 2]]);
    AI_NATIVE_OPS_METRICS.reset();
  });

  it("the session repository records its committed writes (fake pool, no database)", async () => {
    AI_NATIVE_OPS_METRICS.reset();
    const { pool } = fakePool();
    const repository = new AiNativeSessionRepository(pool);
    await repository.withSystem(async (tx) => {
      await tx.updateSession("ses_aaaaaaaaaaaaaaaaaaaa", { status: "ARCHIVED" } as never);
      await tx.getSession("ses_aaaaaaaaaaaaaaaaaaaa");
    });
    expect(AI_NATIVE_OPS_METRICS.snapshot().counters.map((row) => [row.labels.store, row.writes])).toEqual([["session", 1]]);
    AI_NATIVE_OPS_METRICS.reset();
  });

  it("every AI Native repository records its committed writes under its store name", () => {
    const src = resolve(__dirname, "../src/ai-native");
    const files: Record<string, string> = {
      session: "session.repository.ts", analysis: "analysis/analysis.repository.ts", memory: "memory/memory.repository.ts", experiments: "experiments/experiments.repository.ts",
      drafts: "drafts/drafts.repository.ts", authoring: "authoring/authoring.repository.ts", profile: "profile/profile.repository.ts",
      context: "context/context.repository.ts", provider: "provider/provider.repository.ts", capsules: "capsules/capsules.repository.ts",
    };
    expect(Object.keys(files).sort()).toEqual([...AI_NATIVE_DB_STORES].sort());
    for (const [store, file] of Object.entries(files)) {
      const body = readFileSync(resolve(src, file), "utf8");
      const direct = body.includes(`recordCommittedWrites("${store}", counted.writes())`) && body.includes("work(this.tx(counted.client))") !== body.includes("work(this.unit(counted.client))");
      const units = (body.match(/runAiNativeUnit\(/g) ?? []).length;
      const tagged = body.split(`undefined, "${store}")`).length - 1;
      expect(direct || (units > 0 && tagged === units), `${file} records "${store}"`).toBe(true);
    }
  });

  it("the read: a Portal ADMIN gets the snapshot with typed absence (never 0); anyone else NOT_PERMITTED with no values; ETag and 304", async () => {
    let now = 50_000;
    const registry = new AiNativeOpsMetrics({ logger: { log: () => undefined }, monotonic: () => now });
    registry.observe("tool_latency_ms", 12, { tool: "research.read_evidence", outcome: "SUCCEEDED" });
    registry.countWrites("session", 2);
    now += 1_500;
    const service = new AiNativeOpsMetricsReadService(registry);
    const admin = service.read(true);
    expect(AiNativeOpsMetricsGetV1ResponseSchema.safeParse(admin.body).success).toBe(true);
    expect(admin.body).toMatchObject({ schema_version: "ai_native.ops_metrics_read.v1", lane: "IN_PROCESS", scope: "PROCESS", access: { state: "PERMITTED", reason_code: null } });
    const measures = admin.body.metrics!.measures;
    expect(measures.find((row) => row.measure === "ttft_ms")).toEqual({ measure: "ttft_ms", unit: "ms", state: "NOT_OBSERVED", count: null, reason: null });
    expect(measures.find((row) => row.measure === "tool_latency_ms")).toEqual({ measure: "tool_latency_ms", unit: "ms", state: "MEASURED", count: 1, reason: null });
    expect(measures.find((row) => row.measure === "db_write_rate")).toEqual({ measure: "db_write_rate", unit: "writes_per_s", state: "MEASURED", count: 2, reason: null });
    expect(admin.body.metrics!.counters).toEqual([{ measure: "db_write_rate", unit: "writes_per_s", labels: { store: "session" }, writes: 2, window_ms: 1_500,
      rate_milli_per_s: 1_333, rate_state: "MEASURED" }]);
    expect(admin.etag).toMatch(/^"aiops_[0-9a-f]{32}"$/);
    const user = service.read(false);
    expect(user.body).toEqual({ schema_version: "ai_native.ops_metrics_read.v1", lane: "IN_PROCESS", scope: "PROCESS",
      access: { state: "NOT_PERMITTED", reason_code: "PORTAL_ADMIN_REQUIRED" }, metrics: null });
    expect(AiNativeOpsMetricsGetV1ResponseSchema.safeParse(user.body).success).toBe(true);

    // The controller decides the existing ADMIN role (a boolean crosses into the service) and answers 304 to its own ETag.
    const controller = new AiNativeOpsMetricsController(service);
    const reply = () => {
      const state: { code: number; headers: Record<string, string>; body: unknown } = { code: 200, headers: {}, body: undefined };
      const self = { header: (name: string, value: string) => { state.headers[name] = value; return self; }, code: (value: number) => { state.code = value; return self; },
        send: (body?: unknown) => { state.body = body; return self; } };
      return { self, state };
    };
    const asUser = reply();
    controller.read({ portalUser: { userId: ACTOR, role: "USER" }, headers: {} } as never, asUser.self as never);
    expect((asUser.state.body as { access: { state: string } }).access.state).toBe("NOT_PERMITTED");
    expect(asUser.state.headers["cache-control"]).toBe("private, no-cache");
    const asAdmin = reply();
    controller.read({ portalUser: { userId: ACTOR, role: "ADMIN" }, headers: {} } as never, asAdmin.self as never);
    expect((asAdmin.state.body as { access: { state: string } }).access.state).toBe("PERMITTED");
    const again = reply();
    controller.read({ portalUser: { userId: ACTOR, role: "ADMIN" }, headers: { "if-none-match": asAdmin.state.headers.etag } } as never, again.self as never);
    expect(again.state.code).toBe(304);
  });
});

// ---------------------------------------------------------------- B5 / C4 and B2 leftovers

describe("S11-E1 · leftovers of B5 / C4 and B2", () => {
  it("a STOPPED continuation names its START (the continuation identity), not the STOP row", () => {
    const start = { continuation_id: "bcn_aaaaaaaaaaaaaaaaaaaa", workspace_id: WS, experiment_id: "xpt_aaaaaaaaaaaaaaaaaaaa", approval_id: "apv_aaaaaaaaaaaaaaaaaaaa",
      plan_revision_id: "pl_aaaaaaaaaaaaaaaaaaaa", seq: 1, action: "START" as const, reason_code: null, actor_user_id: ACTOR, at_utc_ms: 1_000 };
    const stop = { ...start, continuation_id: "bcn_bbbbbbbbbbbbbbbbbbbb", seq: 2, action: "STOP" as const, reason_code: "USER_STOPPED", at_utc_ms: 1_700 };
    const base: ContinuationFacts = { experimentId: start.experiment_id, rows: [stop, start], headPlanRevisionId: start.plan_revision_id,
      headApproval: { approval_id: start.approval_id, expires_at_utc_ms: 10_000, node_ids: [] }, revokedAtUtcMs: null, controls: [], views: [], runBudget: null, nowUtcMs: 2_000 };
    expect(continuationOf(base)).toMatchObject({ state: "STOPPED", continuation_id: start.continuation_id, seq: 2, started_at_utc_ms: 1_000, stopped_at_utc_ms: 1_700 });
    expect(continuationOf({ ...base, rows: [start] }).continuation_id).toBe(start.continuation_id);
  });

  it("the ANX-01 review fallback catalog follows the deployment config (no analysis tools while FEATURE_AI_NATIVE_ANALYSIS is off)", () => {
    const off = reviewFallbackTools("ASK", { FEATURE_AI_NATIVE_ANALYSIS: "false" }).map((tool) => tool.name);
    expect(off).toEqual(toolsForConfig("ASK", { FEATURE_AI_NATIVE_ANALYSIS: "false" }, "REVIEW").map((tool) => tool.name));
    expect(off.some((name) => name.startsWith("market.") || name === "analysis.execute")).toBe(false);
    expect(reviewFallbackTools("ASK", null).map((tool) => tool.name)).toEqual(toolsForMode("ASK", "REVIEW").map((tool) => tool.name));
  });
});
