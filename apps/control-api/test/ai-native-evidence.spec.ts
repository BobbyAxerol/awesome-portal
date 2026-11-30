/**
 * NA-05 slice · `research.read_evidence` against the Research Evidence Hub,
 * without a database.
 *
 * The REAL reader is driven with a stubbed `ResearchEvidenceService` (and,
 * for the feature-off case, the real service over a repository that must not
 * be touched); the FixtureBridge transcript `read_evidence` drives the
 * gateway end to end over the in-memory store. Decisions DX-63 (one reader,
 * REAL or FIXTURE), DX-64 (bounded content + card, values verbatim) and DX-65
 * (404 and 403 share one neutral answer, feature off is unavailable).
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import type { ControlApiConfig } from "../src/config";
import { DEFAULT_FIXTURE_DIR, FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import type { ToolResult } from "../src/ai-native/bridge/contract";
import { AiNativeClock } from "../src/ai-native/clock";
import {
  AiNativeEvidenceReadError,
  FixtureEvidenceReader,
  ResearchEvidenceReader,
  type AiNativeEvidenceReader,
} from "../src/ai-native/context/evidence-reader";
import { buildManifest } from "../src/ai-native/context/manifest";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import {
  AiNativeToolExecutor,
  EVIDENCE_NOT_READABLE_MESSAGE,
  MAXIMUM_INLINE_TOOL_OUTPUT_CHARS,
  ToolFailure,
  ToolRefusal,
  type ToolExecutionContext,
} from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import {
  AiNativeEventSchema,
  AiNativeEvidenceCardSchema,
  AiNativeSessionSnapshotSchema,
  type AiNativeEvent,
  type AiNativeReadReceipt,
} from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { ResearchEvidenceHubResponseSchema, type ResearchEvidenceHubResponse } from "../src/research/evidence.contract";
import { ResearchEvidenceError } from "../src/research/evidence.error";
import type { ResearchEvidenceRepository } from "../src/research/evidence.repository";
import { ResearchEvidenceService } from "../src/research/evidence.service";

/** Workspace membership stub (DX-68): every actor is a member unless a test says otherwise. */
const MEMBER = { isMember: async () => true };
const NOT_MEMBER = { isMember: async () => false };

const RUN = "rrun_0a05000000000000000000000000beef";
const USER_A = { actorUserId: "usr_a" };

const FIXTURE_HUB = JSON.parse(readFileSync(resolve(DEFAULT_FIXTURE_DIR, "../evidence/research_evidence_hub.fixture.json"), "utf8")) as Record<string, unknown>;

/** A valid Hub for the REAL path: published revision, a counted OOS window, one null label kept null. */
function realHub(patch: Record<string, unknown> = {}): ResearchEvidenceHubResponse {
  const core = FIXTURE_HUB.core as Record<string, unknown>;
  const hub = {
    ...FIXTURE_HUB,
    run_id: RUN,
    revision: `p13r1_${"1".repeat(64)}`,
    etag: `W/"p13h1_${"2".repeat(64)}"`,
    readiness: "PARTIAL",
    availability: { state: "AVAILABLE", reason_code: null },
    as_of_utc_ms: 1_790_300_000_123,
    core: { ...core, data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: null, oos_observation_count: 4_321 } },
    ...patch,
  };
  return ResearchEvidenceHubResponseSchema.parse(hub);
}

function stubService(hub: (scope: unknown, runId: string, signal?: AbortSignal, user?: unknown) => Promise<ResearchEvidenceHubResponse>) {
  const spy = vi.fn(hub);
  return { service: { hub: spy } as unknown as ResearchEvidenceService, spy };
}

class FakeClock extends AiNativeClock {
  private t = 1_790_400_000_000;
  override now(): number {
    this.t += 5;
    return this.t;
  }
}

function harness(evidence: AiNativeEvidenceReader | null) {
  const store = new AiNativeMemoryStore();
  store.addMember("ws_a", "usr_a");
  const clock = new FakeClock();
  const fanout = new AiNativeEventsFanout();
  const tools = new AiNativeToolExecutor(evidence);
  const gateway = new AgentGateway(store, new FixtureBridge(), fanout, clock, tools);
  const worker = new AiNativeTurnWorker(store, gateway, clock, { FEATURE_AI_NATIVE: "false" });
  const sessions = new AiNativeSessionService(store, fanout, clock, undefined, evidence);
  const messages = new AiNativeMessageService(store, fanout, clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" });
  let n = 0;
  const key = (prefix: string) => `${prefix}-${String(++n).padStart(8, "0")}`;
  /** Create a session, pin the run, ask for its evidence, drain; return the persisted events. */
  const readPinnedRun = async (): Promise<{ sessionId: string; events: AiNativeEvent[] }> => {
    const created = await sessions.create(USER_A, { workspace_id: "ws_a", mode: "ASK", idempotency_key: key("create") }, "ws_a");
    const sessionId = created.session.session_id;
    await sessions.patchContext(USER_A, sessionId, { expected_revision: 1, pin: [{ ref_kind: "RUN", ref: RUN }] });
    await messages.send(USER_A, sessionId, {
      client_message_id: key("msg"), idempotency_key: key("send"), text: "fixture:read_evidence", mode: "ASK", context_revision: 2,
    });
    await worker.drain();
    const page = await sessions.activity(USER_A, sessionId, { after_seq: 0, limit: 200 });
    for (const event of page.body.items) expect(AiNativeEventSchema.safeParse(event).success, JSON.stringify(event)).toBe(true);
    return { sessionId, events: page.body.items };
  };
  return { store, sessions, readPinnedRun };
}

function completedOf(events: AiNativeEvent[]) {
  const event = events.find((item) => item.type === "tool.call.completed");
  if (!event || event.type !== "tool.call.completed") throw new Error("no tool.call.completed");
  return event.payload;
}

function context(patch: Partial<ToolExecutionContext> = {}): ToolExecutionContext {
  const pinnedRefs = [{ ref_kind: "RUN" as const, ref: RUN }];
  return {
    contextRevision: 2,
    manifest: buildManifest({ actorUserId: "usr_a", workspaceId: "ws_a", mode: "ASK", pinnedRefs }),
    pinnedRefs,
    actorUserId: "usr_a",
    workspaceId: "ws_a",
    nowUtcMs: 1_790_500_000_000,
    ...patch,
  };
}

describe("AI Native NA-05 · REAL evidence reader (DX-63)", () => {
  it("reads the Hub of a pinned run with the session scope and no PortalUser, values verbatim, claims NOT_READ", async () => {
    const hub = realHub();
    const { service, spy } = stubService(async () => hub);
    const h = harness(new ResearchEvidenceReader(service, MEMBER));
    const { sessionId, events } = await h.readPinnedRun();

    expect(spy).toHaveBeenCalledTimes(1);
    const [scope, runId, signal, user] = spy.mock.calls[0];
    expect(scope).toEqual({ workspaceId: "ws_a", actorUserId: "usr_a" });
    expect(runId).toBe(RUN);
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(user).toBeUndefined();

    const payload = completedOf(events);
    expect(payload).toMatchObject({ outcome: "SUCCEEDED", failure_code: null, truncated: false });
    expect(payload.card).toEqual({
      kind: "EVIDENCE",
      source_kind: "REAL",
      run_id: RUN,
      workspace_id: "ws_a",
      revision: hub.revision,
      etag: hub.etag,
      readiness: "PARTIAL",
      availability: { state: "AVAILABLE", reason_code: null },
      as_of_utc_ms: 1_790_300_000_123,
      read_at_utc_ms: expect.any(Number),
      data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: null, oos_observation_count: 4_321 },
      claims: "NOT_READ",
      open_path: `/research/quantbt/runs/${RUN}/evidence`,
    });
    const snapshot = (await h.sessions.snapshot(USER_A, sessionId, null)).body;
    expect(AiNativeSessionSnapshotSchema.safeParse(snapshot).success).toBe(true);
    expect(snapshot.evidence_source).toBe("REAL");
  });

  it("answers a 404 and a 403 with the same EVIDENCE_NOT_READABLE code and neutral message (DX-65, F-04)", async () => {
    const answers = [];
    for (const error of [
      new ResearchEvidenceError("RESEARCH_EVIDENCE_NOT_FOUND", "Research run was not found.", 404),
      new ResearchEvidenceError("RESEARCH_EVIDENCE_FORBIDDEN", "Research run is not visible to this actor.", 403),
    ]) {
      const { service, spy } = stubService(async () => { throw error; });
      const h = harness(new ResearchEvidenceReader(service, MEMBER));
      const { events } = await h.readPinnedRun();
      expect(spy).toHaveBeenCalledTimes(1); // never retried inside the tool
      const payload = completedOf(events);
      expect(payload).not.toHaveProperty("card");
      expect(JSON.stringify(events)).not.toContain(error.message);
      answers.push({ outcome: payload.outcome, failure_code: payload.failure_code, summary: payload.summary, truncated: payload.truncated });
    }
    expect(answers[0]).toEqual({ outcome: "FAILED", failure_code: "EVIDENCE_NOT_READABLE", summary: EVIDENCE_NOT_READABLE_MESSAGE, truncated: false });
    expect(answers[1]).toEqual(answers[0]);
  });

  it("answers EVIDENCE_UNAVAILABLE when Research evidence is off, without touching the repository (DX-65)", async () => {
    const repository = { hub: vi.fn(async () => { throw new Error("must not be read"); }) };
    const service = new ResearchEvidenceService(
      repository as unknown as ResearchEvidenceRepository,
      { FEATURE_RESEARCH_EVIDENCE: "false" } as ControlApiConfig,
    );
    const h = harness(new ResearchEvidenceReader(service, MEMBER));
    const { events } = await h.readPinnedRun();
    expect(repository.hub).not.toHaveBeenCalled();
    expect(completedOf(events)).toMatchObject({ outcome: "FAILED", failure_code: "EVIDENCE_UNAVAILABLE", summary: "Evidence is unavailable right now; nothing was read." });
  });

  it("maps other upstream evidence errors to UNAVAILABLE, rethrows anything else, and refuses a Hub of another run", async () => {
    const unavailable = new ResearchEvidenceReader(stubService(async () => {
      throw new ResearchEvidenceError("RESEARCH_EVIDENCE_UNAVAILABLE", "Evidence Hub response is incompatible.", 503);
    }).service, MEMBER);
    await expect(unavailable.read({ actorUserId: "usr_a", workspaceId: "ws_a", runId: RUN })).rejects.toMatchObject({ reason: "UNAVAILABLE" });
    const other = new Error("connection reset");
    const crashing = new ResearchEvidenceReader(stubService(async () => { throw other; }).service, MEMBER);
    await expect(crashing.read({ actorUserId: "usr_a", workspaceId: "ws_a", runId: RUN })).rejects.toBe(other);
    const mismatched = new ResearchEvidenceReader(stubService(async () => realHub({ run_id: "rrun_ffff000000000000000000000000ffff" })).service, MEMBER);
    await expect(mismatched.read({ actorUserId: "usr_a", workspaceId: "ws_a", runId: RUN })).rejects.toBeInstanceOf(AiNativeEvidenceReadError);

    const h = harness(crashing);
    expect(completedOf((await h.readPinnedRun()).events)).toMatchObject({ outcome: "FAILED", failure_code: "TOOL_EXECUTION_FAILED" });
  });
});

describe("AI Native NA-05 · executor bounds and refusals (DX-62, DX-64)", () => {
  it("refuses an unpinned run before reading and answers unavailable when no reader is bound", async () => {
    const reader = { kind: "REAL" as const, read: vi.fn() };
    const tools = new AiNativeToolExecutor(reader);
    const unpinned = context({ pinnedRefs: [{ ref_kind: "RUN", ref: "rrun_ffff000000000000000000000000ffff" }] });
    await expect(tools.execute("research.read_evidence", { run_id: RUN }, unpinned)).rejects.toBeInstanceOf(ToolRefusal);
    await expect(tools.execute("research.read_evidence", { run_id: RUN }, unpinned)).rejects.toMatchObject({ outcome: "DENIED", failureCode: "TOOL_REF_NOT_PINNED" });
    expect(reader.read).not.toHaveBeenCalled();
    const unbound = new AiNativeToolExecutor();
    await expect(unbound.execute("research.read_evidence", { run_id: RUN }, context())).rejects.toBeInstanceOf(ToolFailure);
    await expect(unbound.execute("research.read_evidence", { run_id: RUN }, context())).rejects.toMatchObject({ outcome: "FAILED", failureCode: "EVIDENCE_UNAVAILABLE" });
  });

  it("keeps content within 8 192 characters and says truncated exactly when it cut", async () => {
    const absences = Object.fromEntries(Array.from({ length: 400 }, (_, index) => [
      `absent_source_${String(index).padStart(3, "0")}`, { state: "NOT_PUBLISHED", reason_code: "P13_SOURCE_EVIDENCE_NOT_PUBLISHED" },
    ]));
    const large = realHub({ source_absences: absences });
    const tools = new AiNativeToolExecutor(new ResearchEvidenceReader(stubService(async () => large).service, MEMBER));
    const cut = await tools.execute("research.read_evidence", { run_id: RUN, sections: ["availability"] }, context());
    expect(cut.truncated).toBe(true);
    expect(cut.content).toHaveLength(MAXIMUM_INLINE_TOOL_OUTPUT_CHARS);
    expect(AiNativeEvidenceCardSchema.safeParse(cut.card).success).toBe(true);

    const small = new AiNativeToolExecutor(new ResearchEvidenceReader(stubService(async () => realHub()).service, MEMBER));
    const whole = await small.execute("research.read_evidence", { run_id: RUN, sections: ["core"] }, context());
    expect(whole.truncated).toBe(false);
    expect(whole.content.length).toBeLessThanOrEqual(MAXIMUM_INLINE_TOOL_OUTPUT_CHARS);
    const parsed = JSON.parse(whole.content);
    expect(Object.keys(parsed)).toEqual(["source_kind", "run_id", "workspace_id", "revision", "etag", "claims", "core"]);
    // Verbatim: the OOS count is the Hub's integer and a null label stays null.
    expect(parsed.core.data).toEqual({ dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: null, oos_observation_count: 4_321 });
    // S4-B1: the card union now holds PROPOSAL / PREVIEW_RECEIPT (no read time); this read returns a READ_RECEIPT.
    expect((whole.card as AiNativeReadReceipt | undefined)?.read_at_utc_ms).toBe(1_790_500_000_000);
  });

  it("labels the fixture reader FIXTURE and rewrites only the run id", async () => {
    const reader = new FixtureEvidenceReader();
    expect(reader.kind).toBe("FIXTURE");
    const read = await reader.read({ actorUserId: "usr_a", workspaceId: "ws_a", runId: RUN });
    expect(read.source_kind).toBe("FIXTURE");
    expect(read.hub).toEqual({ ...ResearchEvidenceHubResponseSchema.parse({ ...FIXTURE_HUB, run_id: RUN }) });
    await expect(new FixtureEvidenceReader("/nonexistent/hub.json").read({ actorUserId: "usr_a", workspaceId: "ws_a", runId: RUN }))
      .rejects.toMatchObject({ reason: "UNAVAILABLE" });
    const tools = new AiNativeToolExecutor(reader);
    const output = await tools.execute("research.read_evidence", { run_id: RUN }, context());
    const result: ToolResult = {
      schema_version: "ai_native.agent_bridge.tool_result.v1", turn_id: "t", attempt_id: "a", tool_call_id: "c", request_key: "t:a:c",
      operation_receipt_ref: "r", outcome: "SUCCEEDED",
      output: { kind: "INLINE_BOUNDED", content: output.content, artifact_ref: null, truncated: output.truncated, content_trust: "UNTRUSTED_TOOL_OUTPUT" },
    };
    expect(result.output.content!.length).toBeLessThanOrEqual(MAXIMUM_INLINE_TOOL_OUTPUT_CHARS);
    expect(output.card).toMatchObject({ source_kind: "FIXTURE", claims: "NOT_READ" });
  });
});

describe("AI Native NA-05 · membership is re-checked on every real read (DX-68)", () => {
  it("answers EVIDENCE_NOT_READABLE and never calls the upstream service when the actor is no longer a member", async () => {
    const stub = stubService(async () => realHub());
    const reader = new ResearchEvidenceReader(stub.service, NOT_MEMBER);
    await expect(reader.read({ actorUserId: "usr_a", workspaceId: "ws_a", runId: RUN })).rejects.toMatchObject({ reason: "NOT_READABLE" });
    expect(stub.spy).not.toHaveBeenCalled();
    const h = harness(reader);
    expect(completedOf((await h.readPinnedRun()).events)).toMatchObject({ outcome: "FAILED", failure_code: "EVIDENCE_NOT_READABLE" });
  });
});
