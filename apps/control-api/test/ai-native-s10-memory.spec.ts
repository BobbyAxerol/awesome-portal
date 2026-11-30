/**
 * S10-B2 (thanhvuong closeout) · memory, exposure and profile without a
 * database: BR-30 (PROMPT rows from the context manifest, uncarded read
 * outputs, SUMMARY rows with facts), BR-31 (the §17.6 facts, projected only
 * with FEATURE_AI_NATIVE_CONTEXT_V1), BR-33 (agent writes pass the S9 ref
 * access and receipt read-time checks; the user accepts a proposal with an
 * append-only row; retract stays a tombstone), BR-84 (core idea / invariants
 * with user approval and a revision CAS), F10-04 (review turns evaluate and
 * commit compaction like chat turns), F5-02 (observed lexical terms survive a
 * restart). Every new behaviour is behind READOUT or CONTEXT_V1; off, the S9
 * bodies hold byte for byte.
 *
 * New exports are reached through module namespaces, so on the pre-S10 tree
 * each test fails on its own assertion instead of the whole file failing to
 * import (failing-first receipts in the as-built note).
 */

import { describe, expect, it } from "vitest";
import { z } from "zod";

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import { FixtureBridge } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeContextMemoryStore } from "../src/ai-native/context/context.memory-store";
import { AiNativeContextPlanner } from "../src/ai-native/context/context-planner";
import { DenyListRefAccess } from "../src/ai-native/context/ref-access";
import * as lexical from "../src/ai-native/context/readers/lexical-index";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { newAiNativeId } from "../src/ai-native/ids";
import * as memoryContract from "../src/ai-native/memory/memory.contract";
import { AiNativeMemoryTablesMemoryStore } from "../src/ai-native/memory/memory.memory-store";
import type { AiNativeFindingCheckPort } from "../src/ai-native/memory/memory.ports";
import { AiNativeMemoryProposalsService } from "../src/ai-native/memory/proposals.service";
import { AiNativeReviewsService } from "../src/ai-native/memory/reviews.service";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import * as exposure from "../src/ai-native/profile/exposure.service";
import { AiNativeProfileMemoryStore } from "../src/ai-native/profile/profile.memory-store";
import { AiNativeProfileService } from "../src/ai-native/profile/profile.service";
import * as contract from "../src/ai-native/session.contract";
import type { AiNativeContextRef, AiNativeProfileRef } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { EventRow, ExposureRow } from "../src/ai-native/session.store";
import { openApiValidator } from "./research-rf05-openapi";

const WS = "ws_s10_b2";
const USER = "usr_s10_b2_a";
const PEER = "usr_s10_b2_peer";
const ALPHA = "a-s10-b2";
const OTHER_ALPHA = "a-s10-b2-other";
const RUN_1 = `rrun_${"1".repeat(32)}`;
const RUN_2 = `rrun_${"2".repeat(32)}`;
const READ_AT = 1_793_000_000_001;
const DOCUMENT = "ai-native-session.openapi.json";
const openapi = JSON.parse(readFileSync(resolve(__dirname, "../../../packages/contracts/openapi", DOCUMENT), "utf8")) as {
  components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[] }> };
  paths: Record<string, Record<string, { operationId?: string }>>;
};
let keySeq = 0;
const key = (prefix = "s10b2") => `${prefix}-${String(++keySeq).padStart(8, "0")}`;
/** A namespace member that may not exist on the pre-S10 tree (each test then fails on its own). */
const member = <T>(namespace: object, name: string): T => (namespace as Record<string, unknown>)[name] as T;

class StepClock extends AiNativeClock {
  constructor(public t = 1_793_000_000_000) {
    super();
  }
  override now(): number {
    this.t += 5;
    return this.t;
  }
}

async function rejection(promise: Promise<unknown>): Promise<AiNativeError & { details?: Record<string, unknown> }> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
}

const READOUT_FLAGS = { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_REVIEWS: "true" };

/** Sessions, profile, experiments and memory stores on one in-memory unit, the context v1 planner and the S7 services. */
function harness(flags: { contextV1?: boolean; readout?: boolean; refAccess?: DenyListRefAccess | null } = {}) {
  const store = new AiNativeMemoryStore();
  const profiles = new AiNativeProfileMemoryStore();
  const experiments = new AiNativeExperimentsMemoryStore();
  for (const actor of [USER, PEER]) {
    store.addMember(WS, actor);
    profiles.addMember(WS, actor);
    experiments.addMember(WS, actor);
  }
  const config: Record<string, string | number> = {
    ...READOUT_FLAGS,
    FEATURE_AI_NATIVE_READOUT: flags.readout === false ? "false" : "true",
    FEATURE_AI_NATIVE_CONTEXT_V1: flags.contextV1 === false ? "false" : "true",
    FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true",
    AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS: 8,
    AI_NATIVE_REVIEW_MAX_ATTEMPTS_PER_SCOPE: 3,
    AI_NATIVE_REVIEW_EVIDENCE_TIMEOUT_MS: 100,
  };
  const clock = new StepClock();
  const fanout = new AiNativeEventsFanout();
  const contextStore = new AiNativeContextMemoryStore(store, profiles, experiments);
  const planner = new AiNativeContextPlanner(contextStore, config as never);
  const gateway = new AgentGateway(store, new FixtureBridge({ transcripts: {} }), fanout, clock, new AiNativeToolExecutor(null));
  const worker = new AiNativeTurnWorker(store, gateway, clock, { FEATURE_AI_NATIVE: "false" });
  const sessions = new AiNativeSessionService(store, fanout, clock);
  const messages = new AiNativeMessageService(store, fanout, clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true" }, null, planner);
  const memory = new AiNativeMemoryTablesMemoryStore(store, profiles, experiments);
  const findings: AiNativeFindingCheckPort = {
    async checkValues() {
      return [];
    },
    async evidenceRead(_scope, runIds) {
      return runIds.map((runId) => ({ run_id: runId, revision: "p13r1_rev", readiness: "COMPLETE" as const, availability_state: "AVAILABLE" as const }));
    },
  };
  const refAccess = flags.refAccess ?? undefined;
  const profileService = new AiNativeProfileService(profiles, clock, refAccess, config as never, findings);
  const proposals = new AiNativeMemoryProposalsService(memory, clock, findings, config as never, flags.refAccess ?? null);
  const reviews = new AiNativeReviewsService(memory, clock, findings, fanout, { kick() {} } as never, config as never, planner);
  const exposures = new exposure.AiNativeExposureService(store, clock, config as never);
  const createSession = async (pins: AiNativeContextRef[] = [], mode: "ASK" | "BUILD" = "ASK") => {
    const created = await sessions.create({ actorUserId: USER }, { workspace_id: WS, mode, ...(pins.length > 0 ? { initial_context: { refs: pins } } : {}),
      idempotency_key: key("create") }, WS);
    const sessionId = created.session.session_id;
    profiles.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER, pinned_refs: pins });
    experiments.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER });
    return sessionId;
  };
  const revision = async (sessionId: string) => (await sessions.snapshot({ actorUserId: USER }, sessionId, null)).body.context.revision;
  const send = async (sessionId: string, text: string, mode: "ASK" | "BUILD" = "ASK") => messages.send({ actorUserId: USER }, sessionId, {
    client_message_id: key("msg"), idempotency_key: key("send"), text, mode, context_revision: await revision(sessionId),
  });
  const settle = async (taskId: string, attemptId: string) => store.withSystem(async (tx) => {
    const turn = await tx.agentTurnOfTask(taskId);
    await tx.updateAttempt(attemptId, { status: "COMPLETED", ended_at: clock.now() });
    if (turn) await tx.updateTurn(turn.turn_id, { status: "COMPLETED", text: "settled answer", completed_at: clock.now() });
    await tx.updateTask(taskId, { state: "COMPLETED", updated_at: clock.now() });
  });
  /** Completed CHAT tasks older than any send (one USER + one AGENT turn each, 2 000 characters), oldest first. */
  const seed = async (sessionId: string, pairs: number) => store.withSystem(async (tx) => {
    const context = await tx.getContext(sessionId, 1);
    const turns: Array<{ turn_id: string; task_id: string }> = [];
    for (let index = 0; index < pairs; index += 1) {
      const at = 1_780_000_000_000 + index * 10;
      const taskId = newAiNativeId("tsk");
      await tx.insertTask({ task_id: taskId, session_id: sessionId, kind: "CHAT", state: "COMPLETED", state_reason: null,
        binding: { context_revision: 1, context_manifest_id: context!.context_manifest_ref, mode: "ASK", pinned_refs: [] },
        created_by: USER, created_at: at, updated_at: at, stopped_at: null });
      for (const [offset, role] of [[0, "USER"], [1, "AGENT"]] as const) {
        const turnId = newAiNativeId("trn");
        await tx.insertTurn({ turn_id: turnId, task_id: taskId, session_id: sessionId, role, client_message_id: role === "USER" ? `seed-${turnId}` : null,
          text: `${role.toLowerCase()} ${index} `.padEnd(2_000, "x"), context_manifest_ref: context!.context_manifest_ref, status: "COMPLETED",
          created_at: at + offset, completed_at: at + offset });
        turns.push({ turn_id: turnId, task_id: taskId });
      }
    }
    return turns;
  });
  const toolRow = (sessionId: string, turn: { turn_id: string; task_id: string }, over: Partial<ExposureRow> = {}): ExposureRow => ({
    exposure_id: newAiNativeId("exp"), workspace_id: WS, session_id: sessionId, task_id: turn.task_id, turn_id: turn.turn_id, tool_call_id: "tc_1", channel: "TOOL",
    operation_id: "researchEvidenceHubGetV1", group: "evidence_claims", source_kind: "FIXTURE", ref: { run_id: RUN_1, lane: "HISTORICAL" }, complete: true,
    truncated: false, lane_state: null, delivered_at_utc_ms: 1_780_000_000_500, policy: "EXPOSED", ...over,
  });
  return { store, profiles, experiments, config, clock, planner, sessions, messages, memory, findings, profileService, proposals, reviews, exposures,
    createSession, send, settle, seed, toolRow };
}
type Harness = ReturnType<typeof harness>;

const runRef = (runId: string, readAt: number | null = READ_AT): AiNativeProfileRef =>
  ({ operation_id: "researchEvidenceHubGetV1", ref: { run_id: runId, lane: "HISTORICAL" }, receipt_read_at_utc_ms: readAt });

/** The receipt a reader persisted in the session (event log + the profile store's card seed, as in the S9 BR-32 specs). */
async function persistReceipt(h: Harness, sessionId: string, runId: string, readAt = READ_AT): Promise<void> {
  const card = { kind: "READ_RECEIPT", operation_id: "researchEvidenceHubGetV1", group: "evidence_claims", source_kind: "FIXTURE",
    ref: { run_id: runId, lane: "HISTORICAL" }, read_at_utc_ms: readAt, complete: true, continuation: null, truncated: false };
  await h.store.withActor({ actorUserId: USER }, "write", (tx) => tx.appendEvents(sessionId, [{ task_id: null, turn_id: null, attempt_id: null, type: "tool.call.completed",
    payload: { tool_call_id: `tc_${newAiNativeId("tsk").slice(4)}`, name: "research.read_evidence_bundle", outcome: "SUCCEEDED", operation_receipt_ref: null,
      truncated: false, failure_code: null, summary: "evidence read", card } }], h.clock.now()));
  h.profiles.addSessionCard(sessionId, card);
}

function toolScope(sessionId: string, pins: AiNativeContextRef[] = [{ ref_kind: "ALPHA", ref: ALPHA }]) {
  return { actorUserId: USER, workspaceId: WS, sessionId, taskId: newAiNativeId("tsk"), taskKind: "CHAT" as const, turnId: newAiNativeId("trn"), pinnedRefs: pins };
}

const agentObservation = (refs: AiNativeProfileRef[], runId: string | null = null) => ({
  assertion: "The breakout holds on the historical lane.", value: null, method: null, scope: { lane: "HISTORICAL" as const, window: null, fold: null }, run_id: runId, refs,
});

// ------------------------------------------------------------------ BR-30 · PROMPT, uncarded and SUMMARY rows

describe("S10-B2 · exposure channels (BR-30, F5-25)", () => {
  it("a v1 send writes one PROMPT row per pinned ref the ledger can name: identity only, REQUIRES_REVIEW, the §17.6 facts", async () => {
    const h = harness();
    const sessionId = await h.createSession([{ ref_kind: "RUN", ref: RUN_1 }, { ref_kind: "ALPHA", ref: ALPHA }, { ref_kind: "DATASET", ref: "crypto-binance-1m" }]);
    const sent = await h.send(sessionId, "what changed since the last run?");
    const prompt = (h.store.state.exposures ?? []).filter((row) => row.channel === "PROMPT");
    expect(prompt.map((row) => [row.group, row.ref])).toEqual([["alpha_source_version", { alpha_id: ALPHA }], ["run_library_progress", { run_id: RUN_1 }]]);
    for (const row of prompt) {
      expect(row).toMatchObject({ operation_id: "aiNativeSessionContextPatchV1", tool_call_id: null, task_id: sent.task.task_id, turn_id: sent.attempt.turn_id,
        source_kind: "FIXTURE", complete: false, truncated: false, lane_state: null, policy: "EXPOSURE_REQUIRES_REVIEW" });
      expect(row.facts).toMatchObject({ schema_version: "ai_native.exposure_facts.v1", purpose: "CHAT", information_set: "REF_IDENTITY",
        holdout_touch: "EXPOSURE_REQUIRES_REVIEW", branch: { ref: null, absence: "NO_BRANCH_OBJECT" } });
      expect(contract.AiNativeExposureSchema.safeParse(row).success).toBe(true);
    }
    expect(prompt[1].facts?.evaluation_unit).toEqual({ run_id: RUN_1, lane: null });
    expect(prompt[0].facts?.evaluation_unit).toBeNull();
    expect((h.store.state.attempts[sent.attempt.attempt_id].context_plan as { exposure_source_kind?: string }).exposure_source_kind).toBe("FIXTURE");
  });

  it("is idempotent per (turn, source): committing the same turn again writes no second PROMPT row", async () => {
    const h = harness();
    const sessionId = await h.createSession([{ ref_kind: "RUN", ref: RUN_1 }]);
    const sent = await h.send(sessionId, "first");
    const session = (await h.store.withSystem((tx) => tx.getSession(sessionId)))!;
    const context = (await h.store.withSystem((tx) => tx.getContext(sessionId, session.context_revision)))!;
    await h.planner.withUnit({ actorUserId: USER }, "write", async (unit) => {
      const prepared = await h.planner.prepare(unit, { session, context, taskKind: "CHAT", mode: "ASK", currentMessage: "first", currentTaskId: sent.task.task_id,
        previousAttempt: null });
      await h.planner.commit(unit, prepared, { session, taskId: sent.task.task_id, turnId: sent.attempt.turn_id, attemptId: sent.attempt.attempt_id, now: h.clock.now() });
    });
    expect((h.store.state.exposures ?? []).filter((row) => row.channel === "PROMPT" && row.turn_id === sent.attempt.turn_id)).toHaveLength(1);
  });

  it("an uncarded SUCCEEDED read output of a v1 attempt is one TOOL row (aiNativeTool<Name>, ref {}, REQUIRES_REVIEW); writes, failures and ANX-01 attempts stay S2", async () => {
    const session = { session_id: "ses_aaaaaaaaaaaaaaaaaaaa", workspace_id: WS };
    const event = (attemptId: string, payload: Record<string, unknown>): EventRow => ({ event_id: newAiNativeId("evt"), session_id: session.session_id, sequence: 1,
      task_id: "tsk_aaaaaaaaaaaaaaaaaaaa", turn_id: "trn_aaaaaaaaaaaaaaaaaaaa", attempt_id: attemptId, type: "tool.call.completed", schema_version: "ai_native.event.v1",
      created_at: 1, payload: { tool_call_id: "tc_a", operation_receipt_ref: null, truncated: false, failure_code: null, summary: "s", ...payload } });
    const card = { kind: "READ_RECEIPT", operation_id: "researchEvidenceHubGetV1", group: "evidence_claims", source_kind: "FIXTURE", ref: { run_id: RUN_1, lane: "HISTORICAL" },
      read_at_utc_ms: 1, complete: true, continuation: null, truncated: false };
    const events = (attemptId: string) => [
      event(attemptId, { name: "research.read_session_context", outcome: "SUCCEEDED" }),
      event(attemptId, { name: "draft.propose_change", outcome: "SUCCEEDED" }),
      event(attemptId, { name: "research.read_session_context", outcome: "FAILED", failure_code: "X_FAILED" }),
      event(attemptId, { name: "research.read_evidence_bundle", outcome: "SUCCEEDED", card }),
    ];
    const plans: Record<string, unknown> = {
      att_v1aaaaaaaaaaaaaaaaaa: { plan: { prompt_layout_version: "ai_native.prompt_layout.v1" }, task_kind: "ANALYSIS", exposure_source_kind: "FIXTURE" },
      att_v0aaaaaaaaaaaaaaaaaa: { plan: { prompt_layout_version: "ai_native.prompt_layout.v0" } },
    };
    const inserted: ExposureRow[] = [];
    const tx = { insertExposure: async (row: ExposureRow) => { inserted.push(row); }, getAttempt: async (id: string) => ({ context_plan: plans[id] }) };
    await exposure.recordExposures(tx as never, session, events("att_v1aaaaaaaaaaaaaaaaaa"), 9);
    expect(inserted.map((row) => [row.operation_id, row.group, row.policy, row.facts?.information_set])).toEqual([
      ["aiNativeToolResearchReadSessionContext", "context_checkpoint", "EXPOSURE_REQUIRES_REVIEW", "TOOL_OUTPUT"],
      ["researchEvidenceHubGetV1", "evidence_claims", "EXPOSED", "READ_RESULT"],
    ]);
    expect(inserted[0]).toMatchObject({ channel: "TOOL", ref: {}, complete: false, source_kind: "FIXTURE", facts: { purpose: "ANALYSIS", evaluation_unit: null } });
    expect(inserted[1].facts?.evaluation_unit).toEqual({ run_id: RUN_1, lane: "HISTORICAL" });
    for (const row of inserted) expect(contract.AiNativeExposureSchema.safeParse(row).success).toBe(true);
    inserted.length = 0;
    await exposure.recordExposures(tx as never, session, events("att_v0aaaaaaaaaaaaaaaaaa"), 9);
    expect(inserted).toHaveLength(1);
    expect(Object.keys(inserted[0])).not.toContain("facts");
  });

  it("SUMMARY rows of a v1 compaction carry SUMMARY_CLOSURE facts with each source's evaluation unit", async () => {
    const h = harness();
    const sessionId = await h.createSession();
    const turns = await h.seed(sessionId, 12);
    for (const row of [h.toolRow(sessionId, turns[1]), h.toolRow(sessionId, turns[3], { ref: { run_id: RUN_2 } })]) {
      await h.store.withSystem((tx) => tx.insertExposure(row));
    }
    await h.send(sessionId, "long history");
    const summary = (h.store.state.exposures ?? []).filter((row) => row.channel === "SUMMARY");
    expect(summary).toHaveLength(2);
    expect(summary.map((row) => [row.facts?.information_set, row.facts?.evaluation_unit?.run_id]).sort()).toEqual([["SUMMARY_CLOSURE", RUN_1], ["SUMMARY_CLOSURE", RUN_2]]);
  });

  it("flag off: no PROMPT row, no facts, the ANX-01 plan", async () => {
    const h = harness({ contextV1: false });
    const sessionId = await h.createSession([{ ref_kind: "RUN", ref: RUN_1 }]);
    await h.send(sessionId, "hello");
    expect((h.store.state.exposures ?? []).filter((row) => row.channel === "PROMPT" || row.facts !== undefined)).toEqual([]);
  });
});

// ------------------------------------------------------------------ BR-31 · facts projection

describe("S10-B2 · exposure facts (BR-31)", () => {
  it("the exposure page and the profile carry `facts` only with context v1 on (null for a row without facts); off = the S2 keys", async () => {
    const S2_KEYS = ["channel", "complete", "delivered_at_utc_ms", "exposure_id", "group", "lane_state", "operation_id", "policy", "ref", "session_id", "source_kind",
      "task_id", "tool_call_id", "truncated", "turn_id", "workspace_id"];
    for (const v1 of [true, false]) {
      const h = harness({ contextV1: v1 });
      const sessionId = await h.createSession();
      const turn = { turn_id: newAiNativeId("trn"), task_id: newAiNativeId("tsk") };
      const facts = member<typeof exposure.exposureFactsOf>(exposure, "exposureFactsOf")({ run_id: RUN_1 }, "CHAT", "READ_RESULT");
      const rows = [h.toolRow(sessionId, turn, { ref: { run_id: RUN_1, alpha_id: ALPHA } }),
        { ...h.toolRow(sessionId, turn, { ref: { run_id: RUN_1, alpha_id: ALPHA }, delivered_at_utc_ms: 1_780_000_000_600 }), facts }];
      for (const row of rows) {
        await h.store.withSystem((tx) => tx.insertExposure(row));
        h.profiles.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER });
        h.profiles.addExposure(row);
      }
      const page = (await h.exposures.list({ actorUserId: USER }, sessionId, undefined)).body;
      const profile = (await h.profileService.profile({ actorUserId: USER }, WS, ALPHA, undefined)).body;
      for (const items of [page.items, profile.exposures]) {
        expect(items).toHaveLength(2);
        if (v1) {
          expect(items.map((item) => item.facts?.information_set ?? null)).toEqual(["READ_RESULT", null]);
        } else {
          for (const item of items) expect(Object.keys(item).sort()).toEqual(S2_KEYS);
        }
      }
      expect(contract.AiNativeExposurePageSchema.safeParse(page).success).toBe(true);
    }
  });

  it("zod and the OpenAPI components agree key for key and verdict for verdict (facts, acceptance, core, requests)", () => {
    const shapes: Array<[string, unknown]> = [
      ["AiNativeExposureFacts", member(contract, "AiNativeExposureFactsSchema")],
      ["AiNativeRecordAccepted", member(contract, "AiNativeRecordAcceptedSchema")],
      ["AiNativeCoreEntry", member(contract, "AiNativeCoreEntrySchema")],
      ["AiNativeProfileCore", member(contract, "AiNativeProfileCoreSchema")],
      ["AiNativeRecordAcceptRequest", member(memoryContract, "AiNativeRecordAcceptRequestSchema")],
      ["AiNativeRecordAcceptance", member(memoryContract, "AiNativeRecordAcceptanceSchema")],
      ["AiNativeCoreEntryCreateRequest", member(memoryContract, "AiNativeCoreEntryCreateRequestSchema")],
      ["AiNativeCoreApproveRequest", member(memoryContract, "AiNativeCoreApproveRequestSchema")],
      ["AiNativeCoreApproveResult", member(memoryContract, "AiNativeCoreApproveResultSchema")],
    ];
    const objectOf = (schema: z.ZodTypeAny): z.AnyZodObject => (schema instanceof z.ZodEffects ? objectOf(schema.innerType()) : schema as z.AnyZodObject);
    for (const [component, schema] of shapes) {
      expect(schema, component).toBeInstanceOf(z.ZodType);
      const document = openapi.components.schemas[component];
      expect(document, component).toBeDefined();
      const shape = objectOf(schema as z.ZodTypeAny).shape as Record<string, z.ZodTypeAny>;
      expect(Object.keys(document.properties ?? {}).sort(), component).toEqual(Object.keys(shape).sort());
      expect([...(document.required ?? [])].sort(), component).toEqual(Object.entries(shape).filter(([, value]) => !value.isOptional()).map(([name]) => name).sort());
    }
    for (const component of ["AiNativeExposure", "AiNativeObservation", "AiNativeAssessment", "AiNativeAlphaProfile"]) {
      expect(Object.keys(openapi.components.schemas[component].properties ?? {}), component).toEqual(expect.arrayContaining([component === "AiNativeExposure" ? "facts"
        : component === "AiNativeAlphaProfile" ? "core" : "accepted"]));
    }
    const facts = member<typeof exposure.exposureFactsOf>(exposure, "exposureFactsOf")({ run_id: RUN_1, lane: "CURRENT_SOURCE" }, "REVIEW", "SUMMARY_CLOSURE");
    openApiValidator(DOCUMENT, "AiNativeExposureFacts").assert(facts);
    expect(openApiValidator(DOCUMENT, "AiNativeExposureFacts").check({ ...facts, holdout_touch: "UNTOUCHED" })).toBe(false);
    expect(member<z.ZodTypeAny>(contract, "AiNativeExposureFactsSchema").safeParse({ ...facts, holdout_touch: "UNTOUCHED" }).success).toBe(false);
    const core = { core_revision: null, revision_seq: null, core_idea: null, invariants: [], approved_by: null, approved_at_utc_ms: null, drafts: [], absence: "NOT_RECORDED" };
    openApiValidator(DOCUMENT, "AiNativeProfileCore").assert(core);
    expect(member<z.ZodTypeAny>(contract, "AiNativeProfileCoreSchema").safeParse(core).success).toBe(true);
    expect(member<z.ZodTypeAny>(contract, "AiNativeProfileCoreSchema").safeParse({ ...core, absence: null }).success).toBe(false);
    const operations = Object.values(openapi.paths).flatMap((methods) => Object.values(methods).map((operation) => operation.operationId));
    expect(operations).toEqual(expect.arrayContaining(["aiNativeProfileRecordAcceptV1", "aiNativeProfileCoreEntryCreateV1", "aiNativeProfileCoreApproveV1"]));
  });
});

// ------------------------------------------------------------------ BR-33 · agent writes, accept, retract

describe("S10-B2 · agent proposals, acceptance and tombstones (BR-33, F5-26, DX-295)", () => {
  it("an agent write citing a run the ref access port denies is refused REF_RESOLVABLE with its path; nothing is written", async () => {
    const h = harness({ refAccess: new DenyListRefAccess([{ ref_kind: "RUN", ref: RUN_1 }]) });
    const sessionId = await h.createSession([{ ref_kind: "ALPHA", ref: ALPHA }]);
    await persistReceipt(h, sessionId, RUN_1);
    const refused = await rejection(h.proposals.proposeObservation(toolScope(sessionId), { alpha_id: ALPHA, observation: agentObservation([runRef(RUN_1)]) }));
    expect(refused).toMatchObject({ code: "FINDING_REF_NOT_RESOLVABLE", status: 422, details: { check: "REF_RESOLVABLE", field_path: "observations[0].refs[0]" } });
    expect(h.profiles.state.records).toEqual([]);
  });

  it("an agent ref whose read time is no receipt the session persisted is refused; the matching receipt is admitted as AGENT / PROPOSED", async () => {
    const h = harness();
    const sessionId = await h.createSession([{ ref_kind: "ALPHA", ref: ALPHA }]);
    await persistReceipt(h, sessionId, RUN_1);
    const forged = await rejection(h.proposals.proposeObservation(toolScope(sessionId), { alpha_id: ALPHA, observation: agentObservation([runRef(RUN_1, READ_AT + 999)]) }));
    expect(forged).toMatchObject({ code: "FINDING_REF_NOT_RESOLVABLE", details: { field_path: "observations[0].refs[0]" } });
    const decision = await rejection(h.proposals.proposeDecision(toolScope(sessionId), { alpha_id: ALPHA, decision: "CONTINUE", rationale: "go on",
      refs: [runRef(RUN_1, READ_AT + 1)], assessment_ids: [] }));
    expect(decision).toMatchObject({ code: "FINDING_REF_NOT_RESOLVABLE", details: { field_path: "decision.refs[0]" } });
    expect(h.profiles.state.records).toEqual([]);
    const ok = await h.proposals.proposeObservation(toolScope(sessionId), { alpha_id: ALPHA, observation: agentObservation([runRef(RUN_1)]) });
    expect(h.profiles.state.records).toHaveLength(1);
    expect(h.profiles.state.records[0]).toMatchObject({ record_id: ok.record_ids[0], author_source: "AGENT", body: { review_status: "PROPOSED" } });
  });

  it("the session owner accepts an AGENT proposal once (append-only row, RECORDED on read, the body never rewritten); every other case is a typed refusal", async () => {
    const h = harness();
    const sessionId = await h.createSession([{ ref_kind: "ALPHA", ref: ALPHA }]);
    await persistReceipt(h, sessionId, RUN_1);
    const proposed = (await h.proposals.proposeObservation(toolScope(sessionId), { alpha_id: ALPHA, observation: agentObservation([runRef(RUN_1)]) })).record_ids[0];
    const accept = member<AiNativeProfileService["acceptRecord"]>(h.profileService, "acceptRecord")?.bind(h.profileService);
    expect(accept).toBeTypeOf("function");
    const stored = structuredClone(h.profiles.state.records);
    const idempotency = key("accept");
    const acceptance = await accept({ actorUserId: USER }, WS, proposed, { idempotency_key: idempotency });
    expect(member<z.ZodTypeAny>(memoryContract, "AiNativeRecordAcceptanceSchema").parse(acceptance)).toMatchObject({ record_id: proposed, actor_user_id: USER });
    expect(h.profiles.state.records).toEqual(stored);
    expect(await accept({ actorUserId: USER }, WS, proposed, { idempotency_key: idempotency })).toEqual(acceptance);
    expect((await rejection(accept({ actorUserId: USER }, WS, proposed, { idempotency_key: key() }))).code).toBe("RECORD_NOT_ACCEPTABLE");
    const { body } = await h.profileService.profile({ actorUserId: USER }, WS, ALPHA, undefined);
    expect(body.observations.find((row) => row.record_id === proposed)).toMatchObject({ review_status: "RECORDED", author: { source: "AGENT" },
      accepted: { acceptance_id: acceptance.acceptance_id, actor_user_id: USER } });
    expect((await h.profileService.readForTool({ actorUserId: USER }, WS, ALPHA)).records.find((row) => row.record_id === proposed)).toMatchObject({ review_status: "RECORDED" });

    // A USER record, a decision, another member, a retracted proposal.
    const user = await h.profileService.createObservation({ actorUserId: USER }, WS, { alpha_id: ALPHA, run_id: null, session_id: null, assertion: "mine", value: null,
      method: null, scope: { lane: null, window: null, fold: null }, refs: [runRef(RUN_1, null)] });
    const decision = (await h.proposals.proposeDecision(toolScope(sessionId), { alpha_id: ALPHA, decision: "PAUSE", rationale: "wait", refs: [], assessment_ids: [] })).record_ids[0];
    const second = (await h.proposals.proposeObservation(toolScope(sessionId), { alpha_id: ALPHA, observation: agentObservation([runRef(RUN_1)]) })).record_ids[0];
    for (const [actor, recordId] of [[USER, user.record_id], [USER, decision], [PEER, second]] as const) {
      expect((await rejection(accept({ actorUserId: actor }, WS, recordId, { idempotency_key: key() }))).code, recordId).toBe("RECORD_NOT_ACCEPTABLE");
    }
    await h.profileService.retractRecord({ actorUserId: USER }, WS, second, { reason: "not useful", idempotency_key: key() });
    expect((await rejection(accept({ actorUserId: USER }, WS, second, { idempotency_key: key() }))).code).toBe("RECORD_NOT_ACCEPTABLE");
    expect(h.profiles.state.acceptances ?? []).toHaveLength(1);
  });

  it("retracting an accepted proposal appends a tombstone: the user projection keeps the body, the model reads the tombstone, nothing is deleted", async () => {
    const h = harness();
    const sessionId = await h.createSession([{ ref_kind: "ALPHA", ref: ALPHA }]);
    await persistReceipt(h, sessionId, RUN_1);
    const proposed = (await h.proposals.proposeObservation(toolScope(sessionId), { alpha_id: ALPHA, observation: agentObservation([runRef(RUN_1)]) })).record_ids[0];
    await member<AiNativeProfileService["acceptRecord"]>(h.profileService, "acceptRecord").call(h.profileService, { actorUserId: USER }, WS, proposed, { idempotency_key: key() });
    await h.profileService.retractRecord({ actorUserId: USER }, WS, proposed, { reason: "superseded by a new read", idempotency_key: key() });
    const { body } = await h.profileService.profile({ actorUserId: USER }, WS, ALPHA, undefined);
    expect(body.observations.find((row) => row.record_id === proposed)).toMatchObject({ assertion: "The breakout holds on the historical lane.",
      retracted: { reason: "superseded by a new read" }, accepted: { actor_user_id: USER } });
    expect((await h.profileService.readForTool({ actorUserId: USER }, WS, ALPHA)).records).toContainEqual({ record_id: proposed, kind: "OBSERVATION", retracted: true });
    expect(h.profiles.state.records.map((row) => row.record_id)).toContain(proposed);
  });

  it("readout off: accept, core entries and approve answer 404 AI_NATIVE_READOUT_NOT_ENABLED and write nothing", async () => {
    const h = harness({ readout: false });
    const calls = [
      () => member<AiNativeProfileService["acceptRecord"]>(h.profileService, "acceptRecord").call(h.profileService, { actorUserId: USER }, WS, newAiNativeId("obs"),
        { idempotency_key: key() }),
      () => member<AiNativeProfileService["createCoreEntry"]>(h.profileService, "createCoreEntry").call(h.profileService, { actorUserId: USER }, WS, ALPHA,
        { kind: "CORE_IDEA", text: "x", refs: [], session_id: null, idempotency_key: key() }),
      () => member<AiNativeProfileService["approveCore"]>(h.profileService, "approveCore").call(h.profileService, { actorUserId: USER }, WS, ALPHA,
        { expected_core_revision: null, core_idea_entry_id: null, invariant_entry_ids: [], idempotency_key: key() }),
    ];
    for (const call of calls) expect(await rejection(call())).toMatchObject({ code: "AI_NATIVE_READOUT_NOT_ENABLED", status: 404 });
    expect([h.profiles.state.acceptances ?? [], h.profiles.state.coreEntries ?? [], h.profiles.state.coreRevisions ?? [], h.profiles.state.audit]).toEqual([[], [], [], []]);
    const { body } = await h.profileService.profile({ actorUserId: USER }, WS, ALPHA, undefined);
    expect(body).not.toHaveProperty("core");
  });
});

// ------------------------------------------------------------------ BR-84 · core idea and invariants

describe("S10-B2 · core idea and invariants (BR-84, DX-295)", () => {
  const entry = (h: Harness, kind: "CORE_IDEA" | "INVARIANT", text: string, alphaId = ALPHA) =>
    member<AiNativeProfileService["createCoreEntry"]>(h.profileService, "createCoreEntry").call(h.profileService, { actorUserId: USER }, WS, alphaId,
      { kind, text, refs: [], session_id: null, idempotency_key: key("core") });
  const approve = (h: Harness, body: { expected_core_revision: string | null; core_idea_entry_id: string | null; invariant_entry_ids: string[] }, actor = USER) =>
    member<AiNativeProfileService["approveCore"]>(h.profileService, "approveCore").call(h.profileService, { actorUserId: actor }, WS, ALPHA,
      { ...body, idempotency_key: key("approve") });

  it("reads NOT_RECORDED until a user approves; drafts are not profile facts; an approval is one gapless CAS revision", async () => {
    const h = harness();
    const before = (await h.profileService.profile({ actorUserId: USER }, WS, ALPHA, undefined)).body;
    expect(before.core).toEqual({ core_revision: null, revision_seq: null, core_idea: null, invariants: [], approved_by: null, approved_at_utc_ms: null, drafts: [],
      absence: "NOT_RECORDED" });
    const idea = await entry(h, "CORE_IDEA", "Breakouts after volatility compression carry momentum.");
    const flat = await entry(h, "INVARIANT", "Never trade inside the first five minutes of a session.");
    const sized = await entry(h, "INVARIANT", "Position size follows the volatility target.");
    const drafted = (await h.profileService.profile({ actorUserId: USER }, WS, ALPHA, undefined)).body.core!;
    expect(drafted.absence).toBe("NOT_RECORDED");
    expect(drafted.drafts.map((row) => row.entry_id).sort()).toEqual([idea.entry_id, flat.entry_id, sized.entry_id].sort());
    expect((await h.profileService.readForTool({ actorUserId: USER }, WS, ALPHA)).core).toEqual({ core_revision: null, core_idea: null, invariants: [], absence: "NOT_RECORDED" });

    const first = await approve(h, { expected_core_revision: null, core_idea_entry_id: idea.entry_id, invariant_entry_ids: [flat.entry_id, sized.entry_id] });
    expect(first.core).toMatchObject({ revision_seq: 1, absence: null, approved_by: USER, core_idea: { entry_id: idea.entry_id, author: { source: "USER" } }, drafts: [] });
    expect(first.core.invariants.map((row) => row.entry_id)).toEqual([flat.entry_id, sized.entry_id]);
    const read = (await h.profileService.profile({ actorUserId: USER }, WS, ALPHA, undefined)).body;
    expect(read.core).toEqual(first.core);
    expect((await h.profileService.readForTool({ actorUserId: USER }, WS, ALPHA)).core).toMatchObject({ core_revision: first.core.core_revision, absence: null });

    // CAS: a stale expected revision is refused with the current one; nothing is written.
    const stale = await rejection(approve(h, { expected_core_revision: null, core_idea_entry_id: idea.entry_id, invariant_entry_ids: [] }));
    expect(stale).toMatchObject({ code: "CORE_REVISION_CONFLICT", status: 409, details: { current_core_revision: first.core.core_revision } });
    // An entry of the wrong kind or of another alpha.
    const other = await entry(h, "INVARIANT", "Other alpha rule.", OTHER_ALPHA);
    for (const [body, path] of [
      [{ expected_core_revision: first.core.core_revision, core_idea_entry_id: flat.entry_id, invariant_entry_ids: [] }, "core_idea_entry_id"],
      [{ expected_core_revision: first.core.core_revision, core_idea_entry_id: null, invariant_entry_ids: [flat.entry_id, other.entry_id] }, "invariant_entry_ids[1]"],
    ] as const) {
      expect(await rejection(approve(h, { ...body, invariant_entry_ids: [...body.invariant_entry_ids] }))).toMatchObject({ code: "CORE_ENTRY_INVALID", status: 422,
        details: { field_path: path } });
    }
    expect(h.profiles.state.coreRevisions ?? []).toHaveLength(1);

    // Revision 2 drops one invariant: superseded, never a draft again, never deleted.
    const second = await approve(h, { expected_core_revision: first.core.core_revision, core_idea_entry_id: idea.entry_id, invariant_entry_ids: [flat.entry_id] });
    expect(second.core).toMatchObject({ revision_seq: 2, drafts: [] });
    expect(second.core.invariants.map((row) => row.entry_id)).toEqual([flat.entry_id]);
    expect((h.profiles.state.coreEntries ?? []).map((row) => row.entry_id)).toContain(sized.entry_id);
    expect(h.profiles.state.audit.filter((row) => row.operation_id === "aiNativeProfileCoreApproveV1")).toHaveLength(2);
  });

  it("a draft names its cited session only when it is the actor's own (refs resolve like a record's)", async () => {
    const h = harness();
    h.profiles.addSession({ session_id: "ses_peersessionaaaaaaaa", workspace_id: WS, owner_user_id: PEER });
    const refused = await rejection(member<AiNativeProfileService["createCoreEntry"]>(h.profileService, "createCoreEntry").call(h.profileService, { actorUserId: USER }, WS,
      ALPHA, { kind: "INVARIANT", text: "x", refs: [runRef(RUN_1, null)], session_id: "ses_peersessionaaaaaaaa", idempotency_key: key() }));
    expect(refused.code).toBe("PROFILE_REF_NOT_RESOLVABLE");
  });
});

// ------------------------------------------------------------------ F10-04 · review turns and compaction

describe("S10-B2 · review turns go through compaction (F10-04)", () => {
  const reviewOf = async (h: Harness, sessionId: string) => {
    const receipt = await h.reviews.request({ actorUserId: USER }, WS, { session_id: sessionId, scope: { run_ids: [RUN_1] }, idempotency_key: key("review") });
    const attempt = Object.values(h.store.state.attempts).find((row) => row.turn_id === receipt.turn_id)!;
    return { receipt, plan: attempt.context_plan as { compaction: { state: string; checkpoint_id: string | null }; retained_turn_ids: string[];
      plan: { blocks: Array<{ ref: string }> } } };
  };

  it("a review turn whose dropped history reaches the threshold writes the COMPACTION checkpoint and its SUMMARY rows on the review turn", async () => {
    const h = harness();
    const sessionId = await h.createSession([{ ref_kind: "ALPHA", ref: ALPHA }, { ref_kind: "RUN", ref: RUN_1 }], "BUILD");
    const turns = await h.seed(sessionId, 12);
    await h.store.withSystem((tx) => tx.insertExposure(h.toolRow(sessionId, turns[2])));
    const { receipt, plan } = await reviewOf(h, sessionId);
    expect(plan.compaction).toMatchObject({ state: "WRITTEN" });
    const checkpoint = h.store.state.checkpoints.find((row) => row.kind === "COMPACTION")!;
    expect(checkpoint).toMatchObject({ turn_id: receipt.turn_id, task_id: receipt.task_id });
    const covered = new Set(turns.slice(0, (checkpoint.payload as { covers: { turn_count: number } }).covers.turn_count).map((turn) => turn.turn_id));
    expect(plan.retained_turn_ids.filter((id) => covered.has(id))).toEqual([]);
    expect((h.store.state.exposures ?? []).filter((row) => row.channel === "SUMMARY").map((row) => row.turn_id)).toEqual([receipt.turn_id]);
    expect((h.store.state.exposures ?? []).filter((row) => row.channel === "PROMPT" && row.turn_id === receipt.turn_id).map((row) => row.facts?.purpose))
      .toEqual(["REVIEW", "REVIEW"]);
  });

  it("after a chat compaction, the review plan carries the latest checkpoint block and no covered turn travels as raw text", async () => {
    const h = harness();
    const sessionId = await h.createSession([{ ref_kind: "ALPHA", ref: ALPHA }, { ref_kind: "RUN", ref: RUN_1 }], "BUILD");
    const turns = await h.seed(sessionId, 12);
    const sent = await h.send(sessionId, "long history", "BUILD");
    const checkpoint = h.store.state.checkpoints.find((row) => row.kind === "COMPACTION")!;
    await h.settle(sent.task.task_id, sent.attempt.attempt_id);
    const { plan } = await reviewOf(h, sessionId);
    expect(plan.compaction).toMatchObject({ state: "CARRIED", checkpoint_id: checkpoint.checkpoint_id });
    expect(plan.plan.blocks.map((block) => block.ref)).toContain(`compaction:${checkpoint.checkpoint_id}`);
    const covered = new Set(turns.slice(0, (checkpoint.payload as { covers: { turn_count: number } }).covers.turn_count).map((turn) => turn.turn_id));
    expect(covered.size).toBeGreaterThanOrEqual(8);
    expect(plan.retained_turn_ids.filter((id) => covered.has(id))).toEqual([]);
  });
});

// ------------------------------------------------------------------ F5-02 · persisted index terms

describe("S10-B2 · observed index terms survive a restart (F5-02)", () => {
  const NOW = 1_793_000_000_000;
  const MEMBER = { isMember: async () => true };
  const source = () => ({
    kind: "REAL" as const,
    operationId: "researchRunLibraryListV1",
    async probe() {
      return { watermarkUtcMs: NOW, fingerprintInput: { revision: 1 } };
    },
    async snapshot() {
      const collector = new lexical.LexicalEntryCollector();
      collector.add("RUN", RUN_1, [RUN_1, "R-WFO-118"], "researchRunLibraryListV1", { run_id: RUN_1 });
      return { watermarkUtcMs: NOW, fingerprintInput: { revision: 1 }, entries: collector.list(), complete: true };
    },
  });
  const search = (index: lexical.AiNativeLexicalIndex, query: string) =>
    index.search({ actorUserId: USER, workspaceId: WS, nowUtcMs: NOW, query, kinds: ["PARAMETER", "REASON_CODE"] });
  const terms = [{ kind: "PARAMETER" as const, term: "signalLength", source_operation: "researchSearchTrialsGetV1", run_id: RUN_1 },
    { kind: "REASON_CODE" as const, term: "P13_SOURCE_EVIDENCE_NOT_PUBLISHED", source_operation: "researchSearchTrialsGetV1", run_id: RUN_1 }];

  it("context v1 on: the terms are appended per workspace and a new process (same store) still finds them without observing again", async () => {
    const store = new lexical.AiNativeLexicalMemoryStore();
    const first = new lexical.AiNativeLexicalIndex(store, source(), MEMBER, { now: () => NOW }, { FEATURE_AI_NATIVE_CONTEXT_V1: "true" } as never);
    first.observe(WS, terms);
    expect((await search(first, "signalLength")).data.hits.map((hit) => hit.text)).toEqual(["signalLength"]);
    expect(member<Map<string, unknown[]>>(store, "terms")?.get(WS)).toHaveLength(2);
    const restarted = new lexical.AiNativeLexicalIndex(store, source(), MEMBER, { now: () => NOW + lexical.LEXICAL_MAXIMUM_BUILD_AGE_MS + 1 },
      { FEATURE_AI_NATIVE_CONTEXT_V1: "true" } as never);
    expect((await search(restarted, "P13_SOURCE")).data.hits.map((hit) => hit.kind)).toEqual(["REASON_CODE"]);
    first.observe(WS, terms);
    await search(first, "signalLength");
    expect(member<Map<string, unknown[]>>(store, "terms").get(WS)).toHaveLength(2);
  });

  it("off: the S2 in-process set only (nothing stored, a restart forgets)", async () => {
    const store = new lexical.AiNativeLexicalMemoryStore();
    const first = new lexical.AiNativeLexicalIndex(store, source(), MEMBER, { now: () => NOW });
    first.observe(WS, terms);
    expect((await search(first, "signalLength")).data.hits).toHaveLength(1);
    expect(member<Map<string, unknown[]>>(store, "terms")?.get(WS) ?? []).toEqual([]);
    const restarted = new lexical.AiNativeLexicalIndex(store, source(), MEMBER, { now: () => NOW + lexical.LEXICAL_MAXIMUM_BUILD_AGE_MS + 1 });
    expect((await search(restarted, "signalLength")).data.hits).toEqual([]);
  });
});
