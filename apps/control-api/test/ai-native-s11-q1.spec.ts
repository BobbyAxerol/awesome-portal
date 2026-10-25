/**
 * S11-Q1 · acceptance CA-01…CA-24 (addendum V1.1-A1 §11): the application-side
 * negative, ACL, fault and late-response cases the S11 package specs left
 * open, on the in-memory stores (no database, no network, no listener).
 *
 * Each describe names the CA row it serves; the mapping of every CA row to
 * UXB / HF ids and to the package tests is in `S11_ACCEPTANCE_CA.md`. These
 * tests cross package boundaries on purpose (B1 × S3 analysis ACL, B4 branch ×
 * B4 scope, B5 continuation × steer / re-approval / membership, B4 totals ×
 * workspaces), because each package proved its own feature in isolation.
 *
 * Labels: every PASS here is `PASS · fixture` (memory stores, scripted run
 * authority, fixture market); no row stands for a real QuantBT run or a real
 * provider (DX-305, DX-306). The PostgreSQL variants are in
 * `ai-native-s11-q1.db.spec.ts`.
 */

import { describe, expect, it } from "vitest";

import type { PortalUser } from "../src/domain";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup } from "../src/ai-native/analysis/analysis.ingest";
import type { AiNativeAnalysisTransport } from "../src/ai-native/analysis/analysis.ports";
import { AiNativeAnalysisService } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisMemoryStore } from "../src/ai-native/analysis/analysis.store";
import { AiNativeAnalysisGovernor } from "../src/ai-native/analysis/governor.service";
import { AiNativeMarketContextService } from "../src/ai-native/analysis/market-context.service";
import { AiNativeAuthoringMemoryStore } from "../src/ai-native/authoring/authoring.store";
import { AiNativePreviewService } from "../src/ai-native/authoring/preview.service";
import { AiNativeBranchesService } from "../src/ai-native/branches/branches.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeContextMemoryStore } from "../src/ai-native/context/context.memory-store";
import { analysisLookupOver } from "../src/ai-native/drafts/analysis-origin";
import { AiNativeDraftsMemoryStore } from "../src/ai-native/drafts/drafts.memory-store";
import { AiNativeDraftsService } from "../src/ai-native/drafts/drafts.service";
import { AiNativeDraftTemplates } from "../src/ai-native/drafts/templates";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import type { ReuseVerificationResult } from "../src/ai-native/experiments/compile.service";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import { AiNativeBatchContinuationService } from "../src/ai-native/experiments/dispatch/continuation.service";
import { AiNativeDispatchRemainingService } from "../src/ai-native/experiments/dispatch/dispatch-remaining.service";
import { AiNativeDispatcherService, type DispatchConfig } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { AiNativeDispatchPacingService } from "../src/ai-native/experiments/dispatch/pacing.service";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeProfileMemoryStore } from "../src/ai-native/profile/profile.memory-store";
import * as contract from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { ACTOR_A, ACTOR_B, usageHarness, WS_A, WS_B } from "./ai-native-benchmark.harness";
import { BatchScriptedRunAuthority, ProcessStore } from "./ai-native-faults.scripted-admission";
import { testConfig } from "./harness";
import { w1Admin } from "./research-w1-wfo.fixture";

let keySeq = 0;
const key = (prefix = "s11q1") => `${prefix}-${String(++keySeq).padStart(8, "0")}`;

async function refusal(promise: Promise<unknown>): Promise<AiNativeError> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
}

class StepClock extends AiNativeClock {
  constructor(public t = 1_791_100_000_000) {
    super();
  }
  override now(): number {
    this.t += 3;
    return this.t;
  }
}

// ================================================================ CA-09 / CA-18 · scope × branch harness

const WS = "ws_s11q1_a";
const WS_OTHER = "ws_s11q1_b";
const OWNER = { actorUserId: "usr_s11q1_owner" };
const MEMBER = { actorUserId: "usr_s11q1_member" };
const OUTSIDER = { actorUserId: "usr_s11q1_outsider" };

function scopeHarness() {
  const sessions = new AiNativeMemoryStore();
  const profiles = new AiNativeProfileMemoryStore();
  const experiments = new AiNativeExperimentsMemoryStore();
  for (const actor of [OWNER, MEMBER]) {
    sessions.addMember(WS, actor.actorUserId);
    profiles.addMember(WS, actor.actorUserId);
    experiments.addMember(WS, actor.actorUserId);
  }
  sessions.addMember(WS_OTHER, OUTSIDER.actorUserId);
  sessions.addMember(WS_OTHER, OWNER.actorUserId);
  const config = { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_CONTEXT_V1: "true", FEATURE_AI_NATIVE_BRANCHES: "true", AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS: 8 };
  const clock = new StepClock();
  const fanout = new AiNativeEventsFanout();
  const contextStore = new AiNativeContextMemoryStore(sessions, profiles, experiments);
  const branches = new AiNativeBranchesService(contextStore, clock, config as never);
  const sessionService = new AiNativeSessionService(sessions, fanout, clock);
  const createSession = async (actor = OWNER, workspace = WS) =>
    (await sessionService.create(actor, { workspace_id: workspace, mode: "ASK", idempotency_key: key("create") }, workspace)).session.session_id;
  /** One finished CHAT task with a USER and an AGENT turn completed at `at + 1`. */
  const settle = (sessionId: string, at: number) => sessions.withSystem(async (tx) => {
    const session = await tx.getSession(sessionId);
    const context = await tx.getContext(sessionId, session!.context_revision);
    const taskId = newAiNativeId("tsk");
    await tx.insertTask({ task_id: taskId, session_id: sessionId, kind: "CHAT", state: "COMPLETED", state_reason: null,
      binding: { context_revision: session!.context_revision, context_manifest_id: context!.context_manifest_ref, mode: "ASK", pinned_refs: [] },
      created_by: session!.owner_user_id, created_at: at, updated_at: at, stopped_at: null });
    let agentTurnId = "";
    for (const [offset, role] of [[0, "USER"], [1, "AGENT"]] as const) {
      const turnId = newAiNativeId("trn");
      await tx.insertTurn({ turn_id: turnId, task_id: taskId, session_id: sessionId, role, client_message_id: role === "USER" ? `seed-${turnId}` : null,
        text: `${role.toLowerCase()} turn`, context_manifest_ref: context!.context_manifest_ref, status: "COMPLETED", created_at: at + offset, completed_at: at + offset });
      if (role === "AGENT") agentTurnId = turnId;
    }
    return { taskId, agentTurnId, completedAt: at + 1 };
  });
  return { sessions, branches, createSession, settle };
}

describe("S11-Q1 · CA-09 the retrospective switch is the user's explicit act on one session", () => {
  it("CA-09 a parent's later switch never reaches an existing CAUSAL child, and the child's own switch never reaches the parent (exposure rows untouched)", async () => {
    const h = scopeHarness();
    const parent = await h.createSession();
    await h.settle(parent, 1_780_000_000_000);
    const { child_session: child } = await h.branches.create(OWNER, WS, parent, { reason: "try another lookback", idempotency_key: key("br") });
    const exposuresBefore = structuredClone(h.sessions.state.exposures);
    expect((await h.branches.scope(OWNER, WS, child.session_id)).body).toMatchObject({ mode: "CAUSAL", seq: 0, history: [], inherited_from_branch_id: null });

    await h.branches.switchRetrospective(OWNER, WS, parent, { expected_seq: 0, reason: "look at the full tape", idempotency_key: key("sw") });
    expect(await h.branches.effectiveScope({ ...OWNER, workspaceId: WS }, parent)).toMatchObject({ mode: "RETROSPECTIVE", seq: 1 });
    // The child existed before the switch: it stays CAUSAL, its read still offers the switch, and its history is empty.
    const childAfter = (await h.branches.scope(OWNER, WS, child.session_id)).body;
    expect(childAfter).toMatchObject({ mode: "CAUSAL", seq: 0, history: [] });
    expect(childAfter.available_actions[0]).toMatchObject({ action_id: "evaluation_scope.switch_retrospective", enabled: true });
    expect(await h.branches.effectiveScope({ ...OWNER, workspaceId: WS }, child.session_id)).toMatchObject({ mode: "CAUSAL" });

    // The other way round: a fresh parent stays CAUSAL when its child switches.
    const parent2 = await h.createSession();
    await h.settle(parent2, 1_780_000_100_000);
    const { child_session: child2 } = await h.branches.create(OWNER, WS, parent2, { idempotency_key: key("br") });
    await h.branches.switchRetrospective(OWNER, WS, child2.session_id, { expected_seq: 0, reason: "the child looks back", idempotency_key: key("sw") });
    expect((await h.branches.scope(OWNER, WS, parent2)).body).toMatchObject({ mode: "CAUSAL", seq: 0, history: [] });
    // No exposure row was written, changed or removed by any switch or branch.
    expect(h.sessions.state.exposures).toEqual(exposuresBefore);
  });

  it("CA-09 a branch taken after the parent switched carries RETROSPECTIVE even from a turn before the switch (the conservative rule DX-S11-B4-8)", async () => {
    const h = scopeHarness();
    const parent = await h.createSession();
    const early = await h.settle(parent, 1_780_000_000_000);
    await h.branches.switchRetrospective(OWNER, WS, parent, { expected_seq: 0, reason: "full tape", idempotency_key: key("sw") });
    await h.settle(parent, 1_780_000_200_000);
    const { branch, child_session: child } = await h.branches.create(OWNER, WS, parent, { parent_turn_id: early.agentTurnId, idempotency_key: key("br") });
    expect(branch).toMatchObject({ parent_turn_id: early.agentTurnId, parent_through_utc_ms: early.completedAt });
    const read = (await h.branches.scope(OWNER, WS, child.session_id)).body;
    expect(read).toMatchObject({ mode: "RETROSPECTIVE", seq: 1, inherited_from_branch_id: branch.branch_id });
    expect(read.available_actions[0]).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_SCOPE_ALREADY_RETROSPECTIVE" });
    expect(await refusal(h.branches.switchRetrospective(OWNER, WS, child.session_id, { expected_seq: 1, reason: "again", idempotency_key: key("sw") })))
      .toMatchObject({ code: "AI_NATIVE_SCOPE_NOT_SWITCHABLE", status: 409 });
  });
});

describe("S11-Q1 · CA-09 / CA-18 scope and branch writes are the owner's only (no user mixing)", () => {
  it("CA-18 a workspace member who does not own the session cannot switch its scope or list its branches; an outsider and a wrong workspace get the same neutral 404; nothing is written", async () => {
    const h = scopeHarness();
    const parent = await h.createSession();
    await h.settle(parent, 1_780_000_000_000);
    await h.branches.create(OWNER, WS, parent, { idempotency_key: key("br") });
    const rows = JSON.stringify({ scopes: h.sessions.state.evaluation_scopes ?? [], branches: h.sessions.state.branches ?? [], audit: h.sessions.state.audit.length });
    // S11 wave 5 (lead): thunks run one at a time so no refusal rejects before its await (unhandled rejections on the DB variant).
    const attempts: Array<() => Promise<unknown>> = [
      () => h.branches.switchRetrospective(MEMBER, WS, parent, { expected_seq: 0, reason: "not mine", idempotency_key: key("sw") }),
      () => h.branches.list(MEMBER, WS, parent),
      () => h.branches.switchRetrospective(OUTSIDER, WS_OTHER, parent, { expected_seq: 0, reason: "other workspace", idempotency_key: key("sw") }),
      () => h.branches.scope(OUTSIDER, WS_OTHER, parent),
      () => h.branches.create(OUTSIDER, WS_OTHER, parent, { idempotency_key: key("br") }),
      // The owner naming the wrong workspace (the owner is a member of both) is refused the same way.
      () => h.branches.scope(OWNER, WS_OTHER, parent),
      () => h.branches.switchRetrospective(OWNER, WS_OTHER, parent, { expected_seq: 0, reason: "wrong workspace", idempotency_key: key("sw") }),
      () => h.branches.create(OWNER, WS_OTHER, parent, { idempotency_key: key("br") }),
    ];
    for (const [index, attempt] of attempts.entries()) {
      const error = await refusal(attempt());
      expect([error.status, error.message], `attempt ${index}`).toEqual([404, contract.AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE]);
    }
    expect(JSON.stringify({ scopes: h.sessions.state.evaluation_scopes ?? [], branches: h.sessions.state.branches ?? [], audit: h.sessions.state.audit.length })).toBe(rows);
    expect(await h.branches.effectiveScope({ ...OWNER, workspaceId: WS }, parent)).toMatchObject({ mode: "CAUSAL" });
  });
});

// ================================================================ CA-07 · analysis → draft provenance and ACL

const DWS = "ws_s11q1_drafts";
const DWS_OTHER = "ws_s11q1_drafts_b";
const AUTHOR = "usr_s11q1_author";
const PEER = "usr_s11q1_peer";
const STRANGER = "usr_s11q1_stranger";
const DSESSION = "ses_sqonedraftsaaaaaaaaa";
const START = Date.UTC(2024, 1, 20);
const END = Date.UTC(2024, 1, 24);

class RecordingTransport implements AiNativeAnalysisTransport {
  readonly name = "TEST" as const;
  readonly jobs: unknown[] = [];
  available(): boolean {
    return true;
  }
  async publish(_subject: string, job: unknown): Promise<void> {
    this.jobs.push(job);
  }
}

function draftsHarness() {
  const cfg = testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_DRAFTS: "true", FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true",
    AI_NATIVE_ARTIFACT_ROOT: "", AI_NATIVE_ANALYSIS_MAX_ACTIVE: "2" });
  const clock = new StepClock(1_790_600_000_000);
  const analysisStore = new AiNativeAnalysisMemoryStore();
  const draftsStore = new AiNativeDraftsMemoryStore();
  for (const [ws, member] of [[DWS, AUTHOR], [DWS, PEER], [DWS_OTHER, STRANGER], [DWS_OTHER, AUTHOR]] as const) {
    analysisStore.addMember(ws, member);
    draftsStore.addMember(ws, member);
  }
  analysisStore.addSession({ session_id: DSESSION, workspace_id: DWS, owner_user_id: AUTHOR, pinned_refs: [] });
  draftsStore.addSession({ session_id: DSESSION, workspace_id: DWS, owner_user_id: AUTHOR });
  const sessions = new AiNativeMemoryStore();
  const fanout = new AiNativeEventsFanout();
  const wakeup = new AiNativeAnalysisWakeup();
  const governor = new AiNativeAnalysisGovernor(analysisStore, clock, cfg);
  const market = new AiNativeMarketContextService(analysisStore, clock, cfg, null, null);
  const ingest = new AiNativeAnalysisIngestService(analysisStore, governor, clock, cfg, wakeup);
  const analyses = new AiNativeAnalysisService(analysisStore, sessions, market, governor, clock, cfg, wakeup, new RecordingTransport(), fanout, ingest);
  const drafts = new AiNativeDraftsService(draftsStore, clock, cfg, new AiNativeDraftTemplates(), null, null, null, null, null, analysisLookupOver(analyses));
  return { analysisStore, draftsStore, market, analyses, drafts };
}

describe("S11-Q1 · CA-07 an analysis origin is provenance, not a grant", () => {
  it("CA-07 a peer reads the workspace draft but never the cited analysis; neither the peer, another workspace nor the author in another workspace can cite it; nothing is created", async () => {
    const h = draftsHarness();
    const author = { actorUserId: AUTHOR, workspaceId: DWS };
    const { binding } = await h.market.resolve(author, { source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h",
      range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END }, idempotency_key: key("bind") }, null);
    const set = await h.analyses.episodes(author, binding.binding_ref, contract.AiNativeEpisodeRequestSchema.parse({
      predicate: { feature: "body_ratio", op: ">", value: "0.8" }, scan: { binding_ref: binding.binding_ref }, horizon_bars: 4, session_id: DSESSION,
      idempotency_key: key("ep") }), { origin: "USER", taskId: null, taskKind: null });
    const analysisId = set.analysis_id!;
    expect((await h.analyses.get(author, analysisId)).status).toBe("SUCCEEDED");
    const origin = { kind: "ANALYSIS" as const, analysis_id: analysisId, attempt_ordinal: 1 };
    const { draft } = await h.drafts.create(author, { origin, session_id: DSESSION, idempotency_key: key("draft") });
    expect(draft.origin).toMatchObject({ kind: "ANALYSIS", analysis_id: analysisId });

    // The draft is a workspace object (DX-112): a peer reads it, origin included…
    const peer = { actorUserId: PEER, workspaceId: DWS };
    expect((await h.drafts.get(peer, draft.draft_id)).origin).toEqual(draft.origin);
    // …but the analysis it cites stays the session owner's (neutral 404), and the peer cannot cite it in a draft of their own.
    expect((await refusal(h.analyses.get(peer, analysisId))).status).toBe(404);
    const drafted = h.draftsStore.state.drafts.length;
    expect((await refusal(h.drafts.create(peer, { origin, idempotency_key: key("draft") }))).code).toBe("DRAFT_ORIGIN_NOT_READABLE");
    // Another workspace: neither its member nor the author (a member of both) can carry the analysis across.
    const stranger = { actorUserId: STRANGER, workspaceId: DWS_OTHER };
    expect((await refusal(h.drafts.get(stranger, draft.draft_id))).status).toBe(404);
    expect((await refusal(h.drafts.create(stranger, { origin, idempotency_key: key("draft") }))).code).toBe("DRAFT_ORIGIN_NOT_READABLE");
    expect((await refusal(h.drafts.create({ actorUserId: AUTHOR, workspaceId: DWS_OTHER }, { origin, idempotency_key: key("draft") }))).code)
      .toBe("DRAFT_ORIGIN_NOT_READABLE");
    expect(h.draftsStore.state.drafts).toHaveLength(drafted);
  });
});

// ================================================================ CA-04 · inputs / pins keep their source and their person

const TEMPLATE_ID = "sma-regime-example@1.0.0";
const PINS = { fast: 12, slow: 48, gate: { decimal: "0.003" }, notional: 1000 };
const PEER_SESSION = "ses_sqonepeersessionaaaa";

function authoringHarness() {
  const cfg = testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_DRAFTS: "true", FEATURE_AI_NATIVE_PREVIEW: "true",
    FEATURE_AI_NATIVE_AUTHORING: "true", FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true", AI_NATIVE_ARTIFACT_ROOT: "", AI_NATIVE_ANALYSIS_MAX_ACTIVE: "2" });
  const clock = new StepClock(1_790_600_000_000);
  const analysisStore = new AiNativeAnalysisMemoryStore();
  const draftsStore = new AiNativeDraftsMemoryStore();
  for (const member of [AUTHOR, PEER]) {
    analysisStore.addMember(DWS, member);
    draftsStore.addMember(DWS, member);
  }
  for (const [sessionId, owner] of [[DSESSION, AUTHOR], [PEER_SESSION, PEER]] as const) {
    analysisStore.addSession({ session_id: sessionId, workspace_id: DWS, owner_user_id: owner, pinned_refs: [] });
    draftsStore.addSession({ session_id: sessionId, workspace_id: DWS, owner_user_id: owner });
  }
  const store = new AiNativeAuthoringMemoryStore(analysisStore, draftsStore);
  const wakeup = new AiNativeAnalysisWakeup();
  const governor = new AiNativeAnalysisGovernor(analysisStore, clock, cfg);
  const market = new AiNativeMarketContextService(analysisStore, clock, cfg, null, null);
  const previews = new AiNativePreviewService(store, market, governor, wakeup, new RecordingTransport(), clock, cfg, null);
  const drafts = new AiNativeDraftsService(draftsStore, clock, cfg, new AiNativeDraftTemplates(), null, null, null, null, previews, null);
  return { market, previews, drafts, store }; // S11 wave 5 (lead): the store for the page-depth case
}

describe("S11-Q1 · CA-04 a contract read never presents another person's pins as the reader's selection", () => {
  // Defect Q1-D1 (found by S11-Q1, fixed by the lead): `AiNativePreviewService.latestPins` took the newest USER / AGENT TARGET preview of the
  // draft's bytes from every actor, so a peer's later preview of a workspace draft reached the author's contract read as `user_selected`.
  // It now counts the reader's own previews only. Failing-first: this test failed ("expected 20 to be 12") before the fix.
  it("CA-04 Q1-D1: the author's user_selected pins are the author's own preview, not a peer's later preview of the same bytes", async () => {
    const h = authoringHarness();
    const author = { actorUserId: AUTHOR, workspaceId: DWS };
    const peer = { actorUserId: PEER, workspaceId: DWS };
    const { binding } = await h.market.resolve(author, { source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h",
      range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END }, idempotency_key: key("bind") }, null);
    const { draft } = await h.drafts.create(author, { origin: { kind: "TEMPLATE", template_id: TEMPLATE_ID }, session_id: DSESSION, idempotency_key: key("draft") });
    const revisionId = draft.head.revision_id;
    const request = (sessionId: string, pins: Record<string, unknown>) => ({ draft_id: draft.draft_id, session_id: sessionId,
      target: { kind: "WORKSPACE_REVISION" as const, revision_id: revisionId }, mode: "TARGET" as const, pins, binding_ref: binding.binding_ref,
      window: { cursor_from: null, max_bars: 48, lead_in_bars: 0 }, idempotency_key: key("pv") });
    await h.previews.create(author, request(DSESSION, PINS) as never, { origin: "USER", taskId: null });
    // The peer may preview the author's workspace draft from the peer's own session (today's rule), with other values.
    await h.previews.create(peer, request(PEER_SESSION, { ...PINS, fast: 20 }) as never, { origin: "USER", taskId: null });
    const read = await h.drafts.contract(author, draft.draft_id, revisionId);
    const fast = read.parameters.find((row) => row.name === "fast")!;
    expect(fast.user_selected?.value).toBe(12);
  });

  // S11 wave 5 (lead, audit A 6.3): the actor filter ran after one page of every actor's previews (50 rows), so more than 50 newer peer
  // previews hid the author's own pins as absent. Failing-first: "expected undefined to be 12" before the paging fix.
  it("CA-04 page depth: the author's pins survive more than one page of newer peer previews of the same bytes", async () => {
    const h = authoringHarness();
    const author = { actorUserId: AUTHOR, workspaceId: DWS };
    const peer = { actorUserId: PEER, workspaceId: DWS };
    const { binding } = await h.market.resolve(author, { source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h",
      range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END }, idempotency_key: key("bind") }, null);
    const { draft } = await h.drafts.create(author, { origin: { kind: "TEMPLATE", template_id: TEMPLATE_ID }, session_id: DSESSION, idempotency_key: key("draft") });
    const revisionId = draft.head.revision_id;
    const request = (sessionId: string, pins: Record<string, unknown>) => ({ draft_id: draft.draft_id, session_id: sessionId,
      target: { kind: "WORKSPACE_REVISION" as const, revision_id: revisionId }, mode: "TARGET" as const, pins, binding_ref: binding.binding_ref,
      window: { cursor_from: null, max_bars: 48, lead_in_bars: 0 }, idempotency_key: key("pv") });
    await h.previews.create(author, request(DSESSION, PINS) as never, { origin: "USER", taskId: null });
    await h.previews.create(peer, request(PEER_SESSION, { ...PINS, fast: 20 }) as never, { origin: "USER", taskId: null });
    const peerRow = h.store.state.previews.find((row) => row.actor_user_id === PEER)!;
    const top = Math.max(...h.store.state.previews.map((row) => row.request_seq));
    for (let n = 1; n <= 55; n += 1) {
      h.store.state.previews.push({ ...peerRow, preview_id: `${peerRow.preview_id.slice(0, -3)}${String(n).padStart(3, "0")}`, request_seq: top + n });
    }
    const read = await h.drafts.contract(author, draft.draft_id, revisionId);
    expect(read.parameters.find((row) => row.name === "fast")!.user_selected?.value).toBe(12);
  });
});

// ================================================================ CA-13 / CA-14 · continuation × steer, re-approval and membership

const XWS = "ws_s11q1_x";
const XUSER = "usr_s11q1_x";
const XOTHER = "usr_s11q1_y";
const XSESSION = "ses_sqonexpaaaaaaaaaaaaa";
const xactor = { actorUserId: XUSER, workspaceId: XWS };
const ALPHA = { alpha_id: "a_s11q1_imported", alpha_version_id: "av_s11q1_imported_1_0_0" };
const RUN_A_W2 = `rrun_${"2".repeat(32)}`;
const RUN_A_W3 = `rrun_${"3".repeat(32)}`;
const req = (over: Partial<PortalUser> = {}): PortalUser => ({ ...w1Admin, userId: XUSER, ...over } as PortalUser);

type Cfg = ExperimentsConfig & DispatchConfig;
const baseConfig = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 1_800_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 2_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
  FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_RUN_CANCEL: "false", AI_NATIVE_BATCH_MAX_ACTIVE: 1, AI_NATIVE_BATCH_MAX_NODES: 9,
  AI_NATIVE_BATCH_RUN_BUDGET: 8, AI_NATIVE_PACING_READ_TIMEOUT_MS: 1_000, RESEARCH_PREFLIGHT_TTL_SECONDS: 600,
} as Cfg;

class ManualClock extends AiNativeClock {
  constructor(public t = 1_790_950_000_000) {
    super();
  }
  override now(): number {
    return this.t;
  }
}

const interval = (start: string, end: string) => ({ start, end_exclusive: end });
const W1 = { window_key: "w1", windows: { is: interval("2026-06-01T00:00:00Z", "2026-06-08T00:00:00Z"), oos: interval("2026-06-08T00:00:00Z", "2026-06-15T00:00:00Z"),
  holdout: interval("2026-06-15T00:00:00Z", "2026-06-17T00:00:00Z") } };
const W2 = { window_key: "w2", windows: { is: interval("2026-04-01T00:00:00Z", "2026-04-15T00:00:00Z"), oos: interval("2026-04-15T00:00:00Z", "2026-04-29T00:00:00Z"),
  holdout: interval("2026-04-29T00:00:00Z", "2026-05-03T00:00:00Z") } };
const W3 = { window_key: "w3", windows: { is: interval("2026-01-01T00:00:00Z", "2026-02-01T00:00:00Z"), oos: interval("2026-02-01T00:00:00Z", "2026-03-01T00:00:00Z"),
  holdout: interval("2026-03-01T00:00:00Z", "2026-03-08T00:00:00Z") } };
const source = { kind: "REGISTERED_ALPHA_VERSION" as const, ...ALPHA, digest: `sha256:${"c".repeat(64)}` };
const batchSpec = (): x.AiNativeBatchSpecInput => ({
  kind: "FIXED_WINDOW_BATCH", data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" }, random_seed: 7,
  configs: [{ config_key: "a", source, pins: { rsi_length: 14 }, label: "baseline RSI 14" }, { config_key: "b", source, pins: { rsi_length: 9 }, label: "faster RSI 9" }],
  window_sets: [W1, W2, W3], baseline_config_key: "a", reuse: [{ node_key: "a.w2", run_id: RUN_A_W2 }, { node_key: "a.w3", run_id: RUN_A_W3 }],
  dispatch_order: null, derive_from: null,
});
const p17 = () => ({
  profile_id: "p17.imported-signal-notional.v1", state: "ENABLED", reason_code: null, refusals: [],
  engine_release_id: (IMPORTED_ALPHA_PROFILE as { engine_release_id: string }).engine_release_id,
  execution_route: (IMPORTED_ALPHA_PROFILE as { execution_route: string }).execution_route,
  protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1, seed_policy: "REQUIRED",
});
const consent = { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false } as const;

class FakeCompiler {
  async facts(): Promise<CompileFacts> {
    return { source: { kind: "REGISTERED", ...ALPHA, built_in: false }, setup: { profiles: [p17()] } as never,
      parameterSpace: { rsi_length: { kind: "int", low: 2, high: 64 } } as unknown as CompileFacts["parameterSpace"], configDigest: "a".repeat(64), baseline: null };
  }
  async verifyReuse(_user: PortalUser, _actor: unknown, items: Array<{ node_key: string; run_id: string; requested_spec_digest: string; alpha_version_id: string }>)
    : Promise<ReuseVerificationResult[]> {
    return items.map((item) => ({ ...item, outcome: "VERIFIED" as const, native: { requested_spec_digest: item.requested_spec_digest, alpha_version_id: item.alpha_version_id,
      status: "COMPLETED", readiness: "SEALED" } }));
  }
}

function experimentsWorld() {
  const memory = new AiNativeExperimentsMemoryStore();
  memory.addMember(XWS, XUSER);
  memory.addMember(XWS, XOTHER);
  memory.addSession({ session_id: XSESSION, workspace_id: XWS, owner_user_id: XUSER });
  const clock = new ManualClock();
  const config = { ...baseConfig };
  const authority = new BatchScriptedRunAuthority(clock, ALPHA.alpha_version_id);
  const store = new ProcessStore(memory);
  const dispatcher = new AiNativeDispatcherService(store, clock, config, authority);
  const pacing = new AiNativeDispatchPacingService(store, clock, config, authority);
  const experiments = new AiNativeExperimentsService(store, clock, config, new FakeCompiler() as never, null, null, dispatcher, pacing);
  const remaining = new AiNativeDispatchRemainingService(store, clock, config, dispatcher, pacing, experiments);
  const continuations = new AiNativeBatchContinuationService(store, clock, config, experiments);
  return { memory, clock, authority, experiments, remaining, continuations };
}
type XWorld = ReturnType<typeof experimentsWorld>;

const approveBody = (plan: x.AiNativePlanRevision) => ({ plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!,
  node_ids: plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id), consent, idempotency_key: key("approve") } as x.AiNativeApprovalCreateRequest);

async function approvedBatch(w: XWorld) {
  const { result } = await w.experiments.create(req(), xactor, { question: "Does RSI 9 beat RSI 14 out of sample on three windows?", idempotency_key: key("x"), session_id: XSESSION });
  const experimentId = result.experiment.experiment_id;
  const { plan } = await w.experiments.compile(req(), xactor, experimentId, { expected_head_plan_revision_id: null, spec: batchSpec(), idempotency_key: key("compile") });
  expect(plan.compilation_status).toBe("READY_TO_APPROVE");
  const { receipt } = await w.experiments.approve(req(), xactor, experimentId, approveBody(plan), `req-${key()}`);
  expect(receipt.command.state).toBe("ADMITTED");
  return { experimentId, plan, approvalId: receipt.approval.approval_id, first: receipt.command.command_id };
}
const startOrStop = (w: XWorld, experimentId: string, planRevisionId: string, action: "START" | "STOP", seq: number, who = xactor) =>
  w.continuations.continuation(who, experimentId, { action, plan_revision_id: planRevisionId, expected_continuation_seq: seq, idempotency_key: key("cont") });
const stepOf = (w: XWorld, experimentId: string, planRevisionId: string, c: x.AiNativeBatchContinuation, who = xactor) =>
  w.remaining.dispatchRemaining(req({ userId: who.actorUserId }), who, experimentId, { plan_revision_id: planRevisionId, continuation_id: c.continuation_id!,
    idempotency_key: `continue:${c.continuation_id}:${c.next_node_id ?? "none"}` }, `req-${key()}`);
function completeRun(w: XWorld, commandId: string): void {
  const row = w.memory.state.states.filter((state) => state.command_id === commandId).find((state) => state.run_id !== null);
  expect(row?.run_id).toBeTruthy();
  w.authority.completed.add(row!.run_id!);
}
const totalCreates = (w: XWorld) => w.authority.creates().length;

describe("S11-Q1 · CA-14 a continuation is bound to the approval it was started under", () => {
  it("CA-14 after a steer and a re-approval the old continuation id steps nothing on the new plan; only a new START continues, under the new approval", async () => {
    const w = experimentsWorld();
    const { experimentId, plan, approvalId, first } = await approvedBatch(w);
    const old = (await startOrStop(w, experimentId, plan.plan_revision_id, "START", 0)).receipt.continuation;
    expect(old).toMatchObject({ approval_id: approvalId, state: "ACTIVE" });
    completeRun(w, first);
    const { plan: next } = await w.experiments.remainingPlan(xactor, experimentId, { expected_head_plan_revision_id: plan.plan_revision_id, idempotency_key: key("rest") });
    expect(next.plan_revision_id).not.toBe(plan.plan_revision_id);
    const reapproved = await w.experiments.approve(req(), xactor, experimentId, approveBody(next), `req-${key()}`);
    const newApprovalId = reapproved.receipt.approval.approval_id;
    expect(newApprovalId).not.toBe(approvalId);
    expect((await w.experiments.get(xactor, experimentId)).continuation).toMatchObject({ continuation_id: old.continuation_id, state: "STOPPED", reason_code: "PLAN_SUPERSEDED" });

    // The old continuation id, sent against the new head, is refused at the execution path; nothing is created or written.
    completeRun(w, reapproved.receipt.command.command_id);
    const commands = w.memory.state.commands.length;
    const creates = totalCreates(w);
    const rows = JSON.stringify({ commands: w.memory.state.commands, continuations: w.memory.state.continuations });
    for (const head of [next.plan_revision_id, plan.plan_revision_id]) {
      const refused = await refusal(stepOf(w, experimentId, head, old));
      expect(refused.status, head).toBe(409);
      expect(["CONTROL_NOT_APPLICABLE", "PLAN_SUPERSEDED"], head).toContain(refused.code);
    }
    expect([w.memory.state.commands.length, totalCreates(w)]).toEqual([commands, creates]);
    expect(JSON.stringify({ commands: w.memory.state.commands, continuations: w.memory.state.continuations })).toBe(rows);

    // A new START names the new approval and steps the new plan's next node.
    const fresh = (await startOrStop(w, experimentId, next.plan_revision_id, "START", old.seq)).receipt.continuation;
    expect(fresh).toMatchObject({ approval_id: newApprovalId, plan_revision_id: next.plan_revision_id, state: "ACTIVE" });
    expect(fresh.continuation_id).not.toBe(old.continuation_id);
    const { result } = await stepOf(w, experimentId, next.plan_revision_id, fresh);
    expect(result.command.state).toBe("ADMITTED");
    expect(totalCreates(w)).toBe(creates + 1);
  });
});

describe("S11-Q1 · CA-13 / CA-06 revocation of the approving person's membership", () => {
  it("CA-13 a person who lost workspace membership after START cannot step, STOP or START again; nothing is created and no continuation row is written", async () => {
    const w = experimentsWorld();
    const { experimentId, plan, first } = await approvedBatch(w);
    const c = (await startOrStop(w, experimentId, plan.plan_revision_id, "START", 0)).receipt.continuation;
    completeRun(w, first);
    w.memory.removeMember(XWS, XUSER);
    const commands = w.memory.state.commands.length;
    const creates = totalCreates(w);
    const continuations = (w.memory.state.continuations ?? []).length;
    for (const attempt of [stepOf(w, experimentId, plan.plan_revision_id, c), startOrStop(w, experimentId, plan.plan_revision_id, "STOP", c.seq),
      startOrStop(w, experimentId, plan.plan_revision_id, "START", c.seq)]) {
      const error = await refusal(attempt);
      expect([error.code, error.status]).toEqual(["EXPERIMENT_NOT_READABLE", 404]);
    }
    expect([w.memory.state.commands.length, totalCreates(w), (w.memory.state.continuations ?? []).length]).toEqual([commands, creates, continuations]);
    // Another member never steps or stops someone else's continuation (the approving person only).
    for (const attempt of [stepOf(w, experimentId, plan.plan_revision_id, c, { actorUserId: XOTHER, workspaceId: XWS }),
      startOrStop(w, experimentId, plan.plan_revision_id, "STOP", c.seq, { actorUserId: XOTHER, workspaceId: XWS })]) {
      const error = await refusal(attempt);
      expect([error.code, error.status]).toEqual(["EXPERIMENT_NOT_READABLE", 403]);
    }
    expect([w.memory.state.commands.length, totalCreates(w), (w.memory.state.continuations ?? []).length]).toEqual([commands, creates, continuations]);
  });
});

// ================================================================ CA-19 / CA-18 · usage totals never mix workspaces

describe("S11-Q1 · CA-19 usage totals are scoped to the workspace asked for", () => {
  it("CA-19 activity in workspace A never changes the actor or ADMIN totals of workspace B; an unmeasured workspace stays UNKNOWN, never 0", async () => {
    const h = usageHarness();
    await h.createSession(ACTOR_A, WS_B);
    await h.createSession(ACTOR_B, WS_B);
    const strip = (body: Record<string, unknown>) => ({ ...body, from_utc_ms: 0, to_utc_ms: 0, as_of_utc_ms: 0 });
    const actorB = await h.usageV2.totals(ACTOR_A, WS_B, undefined, "ACTOR", false);
    const adminB = await h.usageV2.totals(ACTOR_A, WS_B, undefined, "WORKSPACE", true);
    expect(actorB.body).toMatchObject({ workspace_id: WS_B, sessions: 1, actors: 1, availability: "UNKNOWN", counters: { input_total_tokens: null }, cost: { amount: null } });
    expect(adminB.body).toMatchObject({ workspace_id: WS_B, scope_applied: "WORKSPACE", sessions: 2, actors: 2, availability: "UNKNOWN" });

    // Sessions and a completed fixture turn in workspace A.
    const inA = await h.createSession(ACTOR_A, WS_A);
    await h.createSession(ACTOR_B, WS_A);
    await h.send(inA.session_id, "hello from workspace A");
    const actorA = await h.usageV2.totals(ACTOR_A, WS_A, undefined, "ACTOR", false);
    // Positive control: the fixture turn is measured in workspace A.
    expect(actorA.body).toMatchObject({ workspace_id: WS_A, sessions: 1, actors: 1, availability: "REPORTED", counters: { input_total_tokens: 1200 } });

    const actorBAfter = await h.usageV2.totals(ACTOR_A, WS_B, undefined, "ACTOR", false);
    const adminBAfter = await h.usageV2.totals(ACTOR_A, WS_B, undefined, "WORKSPACE", true);
    expect(strip(actorBAfter.body as unknown as Record<string, unknown>)).toEqual(strip(actorB.body as unknown as Record<string, unknown>));
    expect(strip(adminBAfter.body as unknown as Record<string, unknown>)).toEqual(strip(adminB.body as unknown as Record<string, unknown>));
    expect([actorBAfter.etag, adminBAfter.etag]).toEqual([actorB.etag, adminB.etag]);
  });
});
