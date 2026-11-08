/**
 * S7-B1 (ANX-07) · readout, findings, agent memory, decision lifecycle,
 * retraction, lineage, child context, exposure inheritance, snapshot axis.
 *
 * Proves: the S7 components agree with the OpenAPI document (keys, required,
 * enums) and the fifteen samples validate against zod and ajv; the readout
 * sections and typed absences (never 0); a reused run is listed once with
 * every node (UXB-T080); fixed windows always state their limit (T064); the
 * diagnosis rows; the finding checks (1)–(5) all-or-nothing; agent
 * proposals are AGENT / PROPOSED only; never-tools are refused in both
 * modes (HF-V1-09); the user value check on / off (BR-32); REJECTED rules
 * and T070; retraction + tombstones; STRENGTH; lineage (T072); child draft
 * relations (HF-V1-24, T076); snapshot axis per flag; flags off byte for
 * byte; route gates. `S7_WRITE_SAMPLES=1` regenerates the samples from the
 * services themselves.
 */

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { createControlApiApp } from "../src/app";
import type { PortalUser } from "../src/domain";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import * as capsules from "../src/ai-native/capsules/capsules.contract";
import { AiNativeClock } from "../src/ai-native/clock";
import * as contextContract from "../src/ai-native/context/context.contract";
import { AiNativeEvidenceReadError, type AiNativeEvidenceReader } from "../src/ai-native/context/evidence-reader";
import type { AiNativeLineageReader } from "../src/ai-native/context/readers/compare-lineage";
import * as draftsContract from "../src/ai-native/drafts/drafts.contract";
import { AiNativeDraftsMemoryStore } from "../src/ai-native/drafts/drafts.memory-store";
import type { AiNativeDraftRegistrationLookup, DraftRegistrationFacts } from "../src/ai-native/drafts/drafts.ports";
import { AiNativeDraftsService } from "../src/ai-native/drafts/drafts.service";
import { AiNativeDraftTemplates } from "../src/ai-native/drafts/templates";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import type { ReuseVerificationResult } from "../src/ai-native/experiments/compile.service";
import type { CompileFacts } from "../src/ai-native/experiments/compiler";
import * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import { AI_NATIVE_TOOL_CATALOG, checkToolCall, toolsForMode } from "../src/ai-native/gateway/policy";
import { AiNativeToolExecutor, type ToolExecutionContext } from "../src/ai-native/gateway/tools";
import { newAiNativeId } from "../src/ai-native/ids";
import { preCheck, supportCheck, valueCheck, type FindingFacts, type FindingSubmission } from "../src/ai-native/memory/findings";
import { AiNativeLineageService } from "../src/ai-native/memory/lineage.service";
import { AiNativeMemoryAxis } from "../src/ai-native/memory/memory.axis";
import * as memory from "../src/ai-native/memory/memory.contract";
import { AiNativeMemoryTablesMemoryStore } from "../src/ai-native/memory/memory.memory-store";
import { AiNativeEvidenceFindingCheck, parseEvidenceRef, verdictOf } from "../src/ai-native/memory/memory.ports";
import { AI_NATIVE_MEMORY_TOOL_SERVICES, MEMORY_NEVER_TOOLS } from "../src/ai-native/memory/memory.tools";
import type { MemoryObservationArgument } from "../src/ai-native/memory/memory.tools.args";
import { AiNativeMemoryProposalsService } from "../src/ai-native/memory/proposals.service";
import { attemptState, buildReadout, diagnosis, evidenceFactsOfEvents, factsOfLane, limits, readoutNodes, REVIEW_EVIDENCE_LANE, reviewScopeKey, type ReadoutHead, type ReadoutInput } from "../src/ai-native/memory/readout.logic";
import { AiNativeReadoutService } from "../src/ai-native/memory/readout.service";
import { exposureRowsFor } from "../src/ai-native/profile/exposure.service";
import { AiNativeProfileMemoryStore } from "../src/ai-native/profile/profile.memory-store";
import { AiNativeProfileService } from "../src/ai-native/profile/profile.service";
import * as contract from "../src/ai-native/session.contract";
import type { AiNativeContextRef, AiNativeProfileRef, AiNativeToolCard } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { ExposureRow } from "../src/ai-native/session.store";
import type { ResearchEvidenceHubResponse } from "../src/research/evidence.contract";
import { IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { testConfig } from "./harness";
import { openApiValidator } from "./research-rf05-openapi";
import { w1Admin } from "./research-w1-wfo.fixture";

const DOCUMENT = "ai-native-session.openapi.json";
const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const SAMPLES = resolve(contractsRoot, "ai-native/memory/samples");
const openapi = JSON.parse(readFileSync(resolve(contractsRoot, "openapi", DOCUMENT), "utf8")) as {
  components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[]; enum?: string[] }> };
};

const WS = "ws_memory_a";
const USER = "usr_memory_a";
const PEER = "usr_memory_peer";
const actor = { actorUserId: USER, workspaceId: WS };
const user = { ...w1Admin, userId: USER } as PortalUser;
const ALPHA_ID = "a-memory";
const AV_110 = "av_a-memory_1_1_0";
const AV_120 = "av_a-memory_1_2_0";
const SOURCE_HEX = "c".repeat(64);
const run = (digit: string) => `rrun_${digit.repeat(32)}`;
const RUN_A_W1 = run("1");
const RUN_A_W2 = run("2");
const RUN_A_W3 = run("3");
const RUN_B_W2 = run("5");
const RUN_B_W3 = run("6");
const REV_1 = `p13r1_${"a".repeat(64)}`;
const REV_2 = `p13r1_${"b".repeat(64)}`;
let keySeq = 0;
const key = () => `memory-key-${String(++keySeq).padStart(6, "0")}`;

class StepClock extends AiNativeClock {
  constructor(public t = 1_791_000_000_000) {
    super();
  }
  override now(): number {
    this.t += 7;
    return this.t;
  }
}

// ---------------------------------------------------------------- upstream doubles

interface HubFacts {
  revision: string | null;
  readiness: "COMPLETE" | "PARTIAL" | "NOT_READY";
  state: "AVAILABLE" | "NOT_PUBLISHED" | "PENDING_SOURCE_CALLBACK";
  metrics: Array<{ key: string; unit: string; value: string | null }>;
}

/** The scope-only evidence reader port, scripted per run (a run absent from the script is NOT_READABLE). */
class ScriptedHub implements AiNativeEvidenceReader {
  readonly kind = "FIXTURE" as const;
  runs = new Map<string, HubFacts | "UNAVAILABLE" | "HANG">();
  calls: string[] = [];
  async read(input: { actorUserId: string; workspaceId: string; runId: string; signal?: AbortSignal }) {
    this.calls.push(input.runId);
    const facts = this.runs.get(input.runId);
    if (facts === undefined) throw new AiNativeEvidenceReadError("NOT_READABLE");
    if (facts === "UNAVAILABLE") throw new AiNativeEvidenceReadError("UNAVAILABLE");
    if (facts === "HANG") return new Promise<never>(() => undefined);
    const hub = {
      run_id: input.runId,
      revision: facts.revision,
      readiness: facts.readiness,
      availability: { state: facts.state, reason_code: facts.state === "AVAILABLE" ? null : "P13_SOURCE_EVIDENCE_NOT_PUBLISHED" },
      metrics: facts.metrics.map((metric) => ({ ...metric, availability: { state: metric.value === null ? "NOT_PUBLISHED" : "AVAILABLE", reason_code: null } })),
      oos_performance: null,
    } as unknown as ResearchEvidenceHubResponse;
    return { source_kind: "FIXTURE" as const, hub };
  }
}

const available = (revision: string, value = "0.031"): HubFacts => ({ revision, readiness: "COMPLETE", state: "AVAILABLE",
  metrics: [{ key: "NET_RETURN_FRACTION", unit: "FRACTION", value }, { key: "MAX_DRAWDOWN_FRACTION", unit: "FRACTION", value: null }] });
const ref = (runId: string, revision: string, metric = "NET_RETURN_FRACTION") => `${runId}@${revision}#HISTORICAL/metrics/${metric}`;
const present = (runId: string, revision: string, value = "0.031") =>
  ({ state: "PRESENT" as const, metric_id: "NET_RETURN_FRACTION", value_decimal: value, unit: "FRACTION", evidence_ref: ref(runId, revision) });
const runRef = (runId: string, readAt: number | null = 1_791_000_000_001): AiNativeProfileRef =>
  ({ operation_id: "researchEvidenceHubGetV1", ref: { run_id: runId, lane: "HISTORICAL" }, receipt_read_at_utc_ms: readAt });
// S9-F12 (BR-32): with the readout flag a lesson's read time must be a receipt its session persisted; the default lesson session holds one per run.
const LESSON_SESSION = "ses_lessonreceiptsaaaaaa";
function seedLessonReceipts(profiles: AiNativeProfileMemoryStore, sessionId: string): void {
  for (const runId of [RUN_A_W1, RUN_A_W2, RUN_A_W3, RUN_B_W2, RUN_B_W3]) {
    profiles.addSessionCard(sessionId, { kind: "READ_RECEIPT", operation_id: "researchEvidenceHubGetV1", group: "evidence_claims", source_kind: "FIXTURE",
      ref: { run_id: runId, lane: "HISTORICAL" }, read_at_utc_ms: 1_791_000_000_001, complete: true, continuation: null, truncated: false });
  }
}

class StubRegistrations implements AiNativeDraftRegistrationLookup {
  byDigestMap = new Map<string, DraftRegistrationFacts>();
  byVersionMap = new Map<string, DraftRegistrationFacts>();
  add(facts: DraftRegistrationFacts) {
    this.byDigestMap.set(facts.source_digest, facts);
    this.byVersionMap.set(facts.alpha_version_id, facts);
  }
  async byDigest(_scope: unknown, digest: string) {
    return this.byDigestMap.get(digest) ?? null;
  }
  async byAlphaVersion(_scope: unknown, alphaVersionId: string) {
    return this.byVersionMap.get(alphaVersionId) ?? null;
  }
}

/** The S2 registry lineage reader, verbatim body with a registry `supersedes` (never a research edge, UXB-T072). */
const lineageReader: AiNativeLineageReader = {
  kind: "FIXTURE",
  async read(input) {
    return {
      receipt: contract.AiNativeReadReceiptSchema.parse({ kind: "READ_RECEIPT", operation_id: "researchAttemptLineageGetV1", group: "compare_lineage", source_kind: "FIXTURE",
        ref: { alpha_id: input.alphaId }, read_at_utc_ms: input.nowUtcMs, complete: true, continuation: null, truncated: false }),
      data: { body: { alpha: { alpha_id: input.alphaId }, versions: [{ alpha_version_id: AV_120, supersedes: AV_110 }, { alpha_version_id: AV_110, supersedes: null }] } },
    };
  },
};

// ---------------------------------------------------------------- experiments doubles (S6 batch pattern)

const interval = (start: string, end: string) => ({ start, end_exclusive: end });
const W1 = { window_key: "w1", windows: { is: interval("2026-06-01T00:00:00Z", "2026-06-08T00:00:00Z"), oos: interval("2026-06-08T00:00:00Z", "2026-06-15T00:00:00Z"),
  holdout: interval("2026-06-15T00:00:00Z", "2026-06-17T00:00:00Z") } };
const W2 = { window_key: "w2", windows: { is: interval("2026-04-01T00:00:00Z", "2026-04-15T00:00:00Z"), oos: interval("2026-04-15T00:00:00Z", "2026-04-29T00:00:00Z"),
  holdout: interval("2026-04-29T00:00:00Z", "2026-05-03T00:00:00Z") } };
const W3 = { window_key: "w3", windows: { is: interval("2026-01-01T00:00:00Z", "2026-02-01T00:00:00Z"), oos: interval("2026-02-01T00:00:00Z", "2026-03-01T00:00:00Z"),
  holdout: interval("2026-03-01T00:00:00Z", "2026-03-08T00:00:00Z") } };
const data = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const ALPHA = { alpha_id: ALPHA_ID, alpha_version_id: AV_110 };
const source = { kind: "REGISTERED_ALPHA_VERSION" as const, ...ALPHA, digest: `sha256:${SOURCE_HEX}` };
const batchSpec = (): x.AiNativeBatchSpecInput => ({
  kind: "FIXED_WINDOW_BATCH",
  data,
  random_seed: 7,
  configs: [
    { config_key: "a", source, pins: { rsi_length: 14 }, label: "baseline RSI 14" },
    { config_key: "b", source, pins: { rsi_length: 9 }, label: "faster RSI 9" },
  ],
  window_sets: [W1, W2, W3],
  baseline_config_key: "a",
  reuse: [{ node_key: "a.w2", run_id: RUN_A_W2 }, { node_key: "a.w3", run_id: RUN_A_W3 }],
  dispatch_order: null,
  derive_from: null,
});
const parameterSpace = { rsi_length: { kind: "int", low: 2, high: 64 } } as unknown as CompileFacts["parameterSpace"];
const p17 = () => ({
  profile_id: "p17.imported-signal-notional.v1", state: "ENABLED", reason_code: null, refusals: [],
  engine_release_id: (IMPORTED_ALPHA_PROFILE as { engine_release_id: string }).engine_release_id,
  execution_route: (IMPORTED_ALPHA_PROFILE as { execution_route: string }).execution_route,
  protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1, seed_policy: "REQUIRED",
});
const facts = (): CompileFacts => ({
  source: { kind: "REGISTERED", ...ALPHA, built_in: false }, setup: { profiles: [p17()] } as never, parameterSpace, configDigest: "a".repeat(64), baseline: null,
});
class FakeCompiler {
  async facts() {
    return facts();
  }
  async verifyReuse(_user: PortalUser, _actor: unknown, items: Array<{ node_key: string; run_id: string; requested_spec_digest: string; alpha_version_id: string }>)
    : Promise<ReuseVerificationResult[]> {
    return items.map((item) => ({ ...item, outcome: "VERIFIED" as const,
      native: { requested_spec_digest: item.requested_spec_digest, alpha_version_id: item.alpha_version_id, status: "COMPLETED", readiness: "SEALED" } }));
  }
}

const experimentsConfig = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "false", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 1_800_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 30_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
  FEATURE_AI_NATIVE_BATCH: "true", FEATURE_AI_NATIVE_RUN_CANCEL: "false", AI_NATIVE_BATCH_MAX_ACTIVE: 1, AI_NATIVE_BATCH_MAX_NODES: 9,
  AI_NATIVE_BATCH_RUN_BUDGET: 8, AI_NATIVE_PACING_READ_TIMEOUT_MS: 5_000,
};

// ---------------------------------------------------------------- harness

function harness(options: { readout?: boolean; reviews?: boolean } = {}) {
  const sessions = new AiNativeMemoryStore();
  const profiles = new AiNativeProfileMemoryStore();
  const experiments = new AiNativeExperimentsMemoryStore();
  const drafts = new AiNativeDraftsMemoryStore();
  for (const member of [USER, PEER]) {
    sessions.addMember(WS, member);
    profiles.addMember(WS, member);
    experiments.addMember(WS, member);
    drafts.addMember(WS, member);
  }
  const store = new AiNativeMemoryTablesMemoryStore(sessions, profiles, experiments);
  profiles.addSession({ session_id: LESSON_SESSION, workspace_id: WS, owner_user_id: USER }); // S9-F12 (BR-32)
  seedLessonReceipts(profiles, LESSON_SESSION);
  const clock = new StepClock();
  const fanout = new AiNativeEventsFanout();
  const config = {
    ...experimentsConfig,
    FEATURE_AI_NATIVE_DRAFTS: "true",
    FEATURE_AI_NATIVE_READOUT: options.readout === false ? "false" : "true",
    FEATURE_AI_NATIVE_REVIEWS: options.reviews === false ? "false" : "true",
    FEATURE_AI_NATIVE_CAPSULES: "false",
    AI_NATIVE_REVIEW_MAX_ATTEMPTS_PER_SCOPE: 3,
    AI_NATIVE_REVIEW_EVIDENCE_TIMEOUT_MS: 100,
  } as const;
  const hub = new ScriptedHub();
  const findings = new AiNativeEvidenceFindingCheck(hub, config as never, clock);
  const registrations = new StubRegistrations();
  const lineage = new AiNativeLineageService(store, clock, drafts, registrations, lineageReader, null, config as never);
  const profilesService = new AiNativeProfileService(profiles, clock, undefined, config as never, findings, lineage);
  const readouts = new AiNativeReadoutService(store, clock, config as never);
  const proposals = new AiNativeMemoryProposalsService(store, clock, findings, config as never);
  const axis = new AiNativeMemoryAxis(store, readouts, clock, config as never);
  const sessionService = new AiNativeSessionService(sessions, fanout, clock, undefined, null, null, null, null, axis);
  const experimentsService = new AiNativeExperimentsService(experiments, clock, config as unknown as ExperimentsConfig, new FakeCompiler() as never, sessions, fanout, null, null);
  const draftsService = new AiNativeDraftsService(drafts, clock, config as never, new AiNativeDraftTemplates(), sessions, fanout, registrations);
  return { sessions, profiles, experiments, drafts, store, clock, fanout, config, hub, findings, registrations, lineage, profilesService, readouts, proposals, axis,
    sessionService, experimentsService, draftsService };
}
type Harness = ReturnType<typeof harness>;

async function newSession(h: Harness, pins: AiNativeContextRef[] = [{ ref_kind: "ALPHA", ref: ALPHA_ID }]) {
  const created = await h.sessionService.create({ actorUserId: USER }, { workspace_id: WS, mode: "BUILD", initial_context: { refs: pins }, idempotency_key: key() }, WS);
  const sessionId = created.session.session_id;
  h.profiles.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER, pinned_refs: pins });
  seedLessonReceipts(h.profiles, sessionId); // S9-F12 (BR-32)
  h.experiments.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER });
  h.drafts.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER });
  return sessionId;
}

const consent = { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false } as const;

/** A batch (a / b × w1..w3, a.w2 / a.w3 reused) on this session: approved, a.w1 / b.w2 / b.w3 ADMITTED, b.w1 failed before admission. */
async function batchOnSession(h: Harness, sessionId: string, settle = true) {
  const { result } = await h.experimentsService.create(user, actor, { question: "Does RSI 9 beat RSI 14 out of sample on three windows?", session_id: sessionId,
    idempotency_key: key() });
  const xpt = result.experiment;
  const { plan } = await h.experimentsService.compile(user, actor, xpt.experiment_id, { expected_head_plan_revision_id: null, spec: batchSpec(), idempotency_key: key() });
  const executeIds = plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id);
  await h.experimentsService.approve(user, actor, xpt.experiment_id, { plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!,
    node_ids: executeIds, consent, idempotency_key: key() } as x.AiNativeApprovalCreateRequest, "req-memory");
  if (settle) {
    const nodeOf = (nodeKey: string) => plan.nodes.find((item) => item.node_key === nodeKey)!;
    await h.experiments.withActor(actor, "write", async (tx) => {
      const first = (await tx.commandsOfNodes(executeIds))[0];
      // Approve created the first node's command; "Run the rest" would create the others one per request (written directly here).
      const commandOf = async (nodeKey: string) => {
        const node = nodeOf(nodeKey);
        const existing = await tx.commandOfNode(node.node_id);
        if (existing) return existing;
        const commandId = newAiNativeId("cmd");
        const row = { ...first, command_id: commandId, node_id: node.node_id, client_intent_id: `ainl.${commandId}`, requested_spec_digest: node.requested_spec_digest,
          lease_owner: null, lease_expires_at_utc_ms: null, created_at_utc_ms: h.clock.now() };
        await tx.insertCommand(row);
        await tx.insertCommandState({ command_id: commandId, workspace_id: WS, seq: 1, state: "READY", reason_code: null, run_id: null, link_verified: false,
          retry_after_seconds: null, fencing_token: 1, attempt_id: null, actor_user_id: USER, at_utc_ms: h.clock.now() });
        return row;
      };
      for (const [nodeKey, runId] of [["a.w1", RUN_A_W1], ["b.w2", RUN_B_W2], ["b.w3", RUN_B_W3]] as const) {
        const command = await commandOf(nodeKey);
        await tx.insertCommandState({ command_id: command.command_id, workspace_id: WS, seq: 2, state: "ADMITTED", reason_code: null, run_id: runId, link_verified: true,
          retry_after_seconds: null, fencing_token: 1, attempt_id: null, actor_user_id: USER, at_utc_ms: h.clock.now() });
      }
      await tx.insertCommandState({ command_id: (await commandOf("b.w1")).command_id, workspace_id: WS, seq: 2, state: "FAILED_BEFORE_ADMISSION", reason_code: "UPSTREAM_REFUSED",
        run_id: null, link_verified: false, retry_after_seconds: null, fencing_token: 1, attempt_id: null, actor_user_id: USER, at_utc_ms: h.clock.now() });
    });
  }
  return { xpt, plan };
}

const evidenceCard = (runId: string, revision: string | null, state: "AVAILABLE" | "NOT_PUBLISHED" = "AVAILABLE", readAt = 1_791_000_000_100) =>
  contract.AiNativeEvidenceCardSchema.parse({
    kind: "EVIDENCE", source_kind: "FIXTURE", run_id: runId, workspace_id: WS, revision, etag: null, readiness: state === "AVAILABLE" ? "COMPLETE" : "NOT_READY",
    availability: { state, reason_code: state === "AVAILABLE" ? null : "P13_SOURCE_EVIDENCE_NOT_PUBLISHED" }, as_of_utc_ms: readAt, read_at_utc_ms: readAt,
    data: { dataset_id: null, symbol: null, timeframe: null, oos_observation_count: null }, claims: "NOT_READ", open_path: `/research/quantbt/runs/${runId}/evidence`,
  });

/** A persisted `tool.call.completed` with its card (what the gateway writes after a tool ran). */
async function persistCard(h: Harness, sessionId: string, card: AiNativeToolCard) {
  await h.sessions.withActor({ actorUserId: USER }, "write", (tx) => tx.appendEvents(sessionId, [{ task_id: null, turn_id: null, attempt_id: null, type: "tool.call.completed",
    payload: { tool_call_id: `tc_${newAiNativeId("tsk").slice(4)}`, outcome: "SUCCEEDED", summary: "evidence read", card } }], h.clock.now()));
}

async function rejection(promise: Promise<unknown>): Promise<AiNativeError> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
}

const observationBody = (over: Partial<contract.AiNativeObservationCreateRequest> = {}): contract.AiNativeObservationCreateRequest => ({
  alpha_id: ALPHA_ID, run_id: RUN_A_W1, session_id: LESSON_SESSION /* S9-F12 (BR-32) */, assertion: "Net return of a.w1 is 3.1 %.", value: present(RUN_A_W1, REV_1), method: "Evidence Hub read",
  scope: { lane: "HISTORICAL", window: "w1", fold: null }, refs: [runRef(RUN_A_W1)], ...over,
});

// ---------------------------------------------------------------- route gates

async function boot(flags: Record<string, string>) {
  const cfg = testConfig({ DATABASE_URL: "postgres://nobody:nothing@127.0.0.1:1/none", FEATURE_AI_NATIVE: "true", ...flags } as Record<string, string>);
  const pool = new Pool({ connectionString: cfg.DATABASE_URL, connectionTimeoutMillis: 200 });
  const app = await createControlApiApp(cfg, pool);
  return { app, pool };
}

const B = "/api/v1/quantbt/ai-native";
const READOUT_ROUTES: Array<["GET" | "POST", string]> = [
  ["GET", `${B}/sessions/ses_aaaaaaaaaaaaaaaaaaaa/readout`],
  ["POST", `${B}/decisions/dcn_aaaaaaaaaaaaaaaaaaaa/reject`],
  ["POST", `${B}/profile-records/obs_aaaaaaaaaaaaaaaaaaaa/retract`],
  ["GET", `${B}/profiles/a-memory/lineage`],
];
const REVIEW_ROUTES: Array<["GET" | "POST", string]> = [
  ["POST", `${B}/reviews`],
  ["GET", `${B}/reviews/rvw_aaaaaaaaaaaaaaaaaaaa`],
];

describe("S7-B1 · route gates (DX-199)", () => {
  let off: Awaited<ReturnType<typeof boot>>;
  let readoutOnly: Awaited<ReturnType<typeof boot>>;
  let on: Awaited<ReturnType<typeof boot>>;
  beforeAll(async () => {
    off = await boot({});
    readoutOnly = await boot({ FEATURE_AI_NATIVE_READOUT: "true" });
    on = await boot({ FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_REVIEWS: "true" });
  });
  afterAll(async () => {
    for (const item of [off, readoutOnly, on]) {
      await item?.app.close();
      await item?.pool.end();
    }
  });

  it("answers 404 READOUT / REVIEWS_NOT_ENABLED with a flag off (before the session guard) and 401 without a Portal session when on", async () => {
    for (const [method, url] of READOUT_ROUTES) {
      const gated = await off.app.inject({ method, url, headers: { "x-request-id": "req-s7b1-1" }, payload: method === "GET" ? undefined : {} });
      expect(gated.statusCode, `${method} ${url}`).toBe(404);
      expect(gated.json()).toEqual({ error: { code: "AI_NATIVE_READOUT_NOT_ENABLED", message: contract.AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE }, request_id: "req-s7b1-1" });
      expect((await readoutOnly.app.inject({ method, url, payload: method === "GET" ? undefined : {} })).statusCode, `${method} ${url}`).toBe(401);
    }
    for (const [method, url] of REVIEW_ROUTES) {
      for (const app of [off.app, readoutOnly.app]) {
        const gated = await app.inject({ method, url, headers: { "x-request-id": "req-s7b1-2" }, payload: method === "GET" ? undefined : {} });
        expect(gated.statusCode, `${method} ${url}`).toBe(404);
        expect(gated.json().error.code).toBe("AI_NATIVE_REVIEWS_NOT_ENABLED");
      }
      expect((await on.app.inject({ method, url, payload: method === "GET" ? undefined : {} })).statusCode, `${method} ${url}`).toBe(401);
    }
  });
});

// ---------------------------------------------------------------- contract

const objectOf = (schema: z.ZodTypeAny): z.AnyZodObject => {
  let current = schema;
  while (current instanceof z.ZodEffects) current = current.innerType();
  return current as z.AnyZodObject;
};

const SHAPES: Array<[string, z.ZodTypeAny]> = [
  ["AiNativeValueCheck", contract.AiNativeValueCheckSchema], ["AiNativeRecordRetracted", contract.AiNativeRecordRetractedSchema],
  ["AiNativeDecisionRejected", contract.AiNativeDecisionRejectedSchema], ["AiNativeDecisionProposedEffects", contract.AiNativeDecisionProposedEffectsSchema],
  ["AiNativeExposureUnit", contract.AiNativeExposureUnitSchema], ["AiNativeMemoryProposalCard", contract.AiNativeMemoryProposalCardSchema],
  ["AiNativeAttemptContext", contract.AiNativeAttemptContextSchema], ["AiNativeDraftResearchContext", draftsContract.AiNativeDraftResearchContextSchema],
  ["AiNativeReviewScope", memory.AiNativeReviewScopeSchema], ["AiNativeReviewRequest", memory.AiNativeReviewRequestSchema],
  ["AiNativeReviewEvidenceRead", memory.AiNativeReviewEvidenceReadSchema], ["AiNativeFindingCheckResult", memory.AiNativeFindingCheckResultSchema],
  ["AiNativeReviewOutput", memory.AiNativeReviewOutputSchema], ["AiNativeReviewAttempt", memory.AiNativeReviewAttemptSchema],
  ["AiNativeReviewAttemptReceipt", memory.AiNativeReviewAttemptReceiptSchema], ["AiNativeReadoutScope", memory.AiNativeReadoutScopeSchema],
  ["AiNativeReadoutNode", memory.AiNativeReadoutNodeSchema], ["AiNativeReadoutRun", memory.AiNativeReadoutRunSchema],
  ["AiNativeReadoutCounts", memory.AiNativeReadoutCountsSchema], ["AiNativeReadoutSourced", memory.AiNativeReadoutSourcedSchema],
  ["AiNativeDiagnosisRow", memory.AiNativeDiagnosisRowSchema], ["AiNativeReadoutReview", memory.AiNativeReadoutReviewSchema],
  ["AiNativeReadout", memory.AiNativeReadoutSchema], ["AiNativeResearchRelation", memory.AiNativeResearchRelationSchema],
  ["AiNativeResearchLineageNode", memory.AiNativeResearchLineageNodeSchema], ["AiNativeResearchEdge", memory.AiNativeResearchEdgeSchema],
  ["AiNativeResearchLineage", memory.AiNativeResearchLineageSchema], ["AiNativeRecordRetraction", memory.AiNativeRecordRetractionSchema],
  ["AiNativeRecordRetractRequest", memory.AiNativeRecordRetractRequestSchema], ["AiNativeDecisionRejectRequest", memory.AiNativeDecisionRejectRequestSchema],
  ["AiNativeMemoryError", memory.AiNativeMemoryErrorSchema], ["AiNativeCapsuleExportRequest", capsules.AiNativeCapsuleExportRequestSchema],
  ["AiNativeCapsuleManifest", capsules.AiNativeCapsuleManifestSchema], ["AiNativeCapsuleExportReceipt", capsules.AiNativeCapsuleExportReceiptSchema],
  ["AiNativeCompactionWorkingState", contextContract.AiNativeCompactionWorkingStateSchema], ["AiNativeCompaction", contextContract.AiNativeCompactionSchema],
  ["AiNativeCompactionPage", contextContract.AiNativeCompactionPageSchema],
  // Widened S2…S6 components.
  ["AttemptUsage", contract.AiNativeAttemptUsageSchema], ["AiNativeReadReceipt", contract.AiNativeReadReceiptSchema], ["AiNativeObservation", contract.AiNativeObservationSchema],
  ["AiNativeAssessment", contract.AiNativeAssessmentSchema], ["AiNativeDecision", contract.AiNativeDecisionSchema], ["AiNativeAlphaProfile", contract.AiNativeAlphaProfileSchema],
  ["AiNativeDraftCreateRequest", draftsContract.AiNativeDraftCreateRequestSchema], ["AiNativeObservationCreateRequest", contract.AiNativeObservationCreateRequestSchema],
  ["SnapshotAxes", contract.AiNativeSnapshotAxesSchema],
];
const ENUMS: Array<[string, z.ZodEnum<[string, ...string[]]>]> = [
  ["AiNativeReviewState", contract.AiNativeReviewStateSchema], ["AiNativeFindingCheck", contract.AiNativeFindingCheckSchema],
  ["AiNativeObservationRole", contract.AiNativeObservationRoleSchema], ["AiNativeReadoutLimit", memory.AiNativeReadoutLimitSchema],
  ["AiNativeResearchRelationKind", memory.AiNativeResearchRelationKindSchema], ["AiNativeCapsuleTarget", capsules.AiNativeCapsuleTargetSchema],
  ["AiNativeCapsuleRedactionReason", capsules.AiNativeCapsuleRedactionReasonSchema], ["DecisionState", contract.AiNativeDecisionStateSchema],
  ["EffectClass", contract.AiNativeEffectClassSchema], ["ActionId", contract.AiNativeActionIdSchema], ["ActionReasonCode", contract.AiNativeActionReasonCodeSchema],
  ["AiNativeErrorCode", contract.AiNativeErrorCodeSchema], ["ReadGroup", contract.AiNativeReadGroupSchema], ["InvalidationReason", contract.AiNativeInvalidationReasonSchema],
];

describe("S7-B1 · contract (DX-221)", () => {
  it("agrees with the OpenAPI components key for key, required for required and enum for enum", () => {
    for (const [component, schema] of SHAPES) {
      const document = openapi.components.schemas[component];
      expect(document, component).toBeDefined();
      const shape = objectOf(schema).shape as Record<string, z.ZodTypeAny>;
      expect(Object.keys(document.properties ?? {}).sort(), component).toEqual(Object.keys(shape).sort());
      const required = Object.entries(shape).filter(([, value]) => !value.isOptional()).map(([key]) => key).sort();
      expect([...(document.required ?? [])].sort(), component).toEqual(required);
    }
    for (const [component, schema] of ENUMS) expect(openapi.components.schemas[component].enum, component).toEqual(schema.options);
  });

  it("appends the S7 vocabulary without moving the S3 / S4 / S5 / S6 guards", () => {
    const actions = contract.AiNativeActionIdSchema.options;
    const after = actions.indexOf("alpha.register_draft");
    expect(actions.slice(after + 1, after + 8)).toEqual(["reviews.request", "observations.create", "decisions.create", "decisions.accept", "decisions.reject",
      "records.retract", "capsules.prepare_export"]);
    expect(actions.slice(-4)).toEqual(["experiments.prepare", "experiments.approve", "commands.reconcile", "commands.retry_dispatch"]);
    const effects = contract.AiNativeEffectClassSchema.options;
    expect(effects.slice(5, 6)).toEqual(["ANALYZE_BOUNDED"]);
    expect(effects.slice(effects.indexOf("RUN_CONTROL") + 1, effects.indexOf("RUN_CONTROL") + 3)).toEqual(["ACCEPT_DECISION", "EXPORT_NEW_PROVIDER"]);
    expect(effects.slice(-3)).toEqual(["PREVIEW_CANDIDATE", "PROPOSE_CHANGE", "REGISTER_DRAFT"]);
    expect(contract.AiNativeReadGroupSchema.options.slice(-3)).toEqual(["workspace_profile", "workspace_readout", "context_checkpoint"]);
    // S8-B1 (DX-S8-B1-1): the provider pair follows REVIEW_CHANGED.
    // S10-B1 (BR-40, BR-78) appends ANALYSIS_CHANGED and SELECTION_CHANGED after the provider pair: asserted by position relative to REVIEW_CHANGED.
    expect(contract.AI_NATIVE_INVALIDATION_REASONS.indexOf("PROVIDER_CHANGED")).toBe(contract.AI_NATIVE_INVALIDATION_REASONS.indexOf("REVIEW_CHANGED") + 1);
    for (const prefix of ["rvw", "rel", "rtr", "cap"] as const) expect(newAiNativeId(prefix)).toMatch(new RegExp(`^${prefix}_[a-z2-7]{20}$`));
    for (const code of ["AI_NATIVE_READOUT_NOT_ENABLED", "AI_NATIVE_REVIEWS_NOT_ENABLED", "AI_NATIVE_CAPSULES_NOT_ENABLED", "REVIEW_EVIDENCE_NOT_READY",
      "REVIEW_BUDGET_EXHAUSTED", "REVIEW_ALREADY_SUBMITTED", "FINDING_REVISION_STALE", "DECISION_NOT_REJECTABLE", "RECORD_NOT_RETRACTABLE", "CAPSULE_TARGET_NOT_ENABLED",
      "REVIEW_SCOPE_INVALID", "FINDING_REF_NOT_RESOLVABLE", "FINDING_VALUE_UNSOURCED", "FINDING_VALUE_MISMATCH", "FINDING_SCOPE_INVALID", "STRENGTH_EVIDENCE_REQUIRED",
      "DECISION_EVIDENCE_REQUIRED", "RESEARCH_CONTEXT_NOT_RESOLVABLE", "CAPSULE_SELECTION_INVALID", "CAPSULE_TOO_LARGE"]) {
      expect(contract.AI_NATIVE_ERROR_CODES as readonly string[], code).toContain(code);
    }
  });

  it("keeps review state derived: READY / STALE carry their output, an attempt is never NOT_REQUESTED", () => {
    const attempt = { schema_version: "ai_native.review_attempt_detail.v1", review_id: newAiNativeId("rvw"), session_id: newAiNativeId("ses"), task_id: newAiNativeId("tsk"),
      turn_id: newAiNativeId("trn"), ordinal: 1, scope: { experiment_id: null, plan_revision_id: null, node_id: null, run_ids: [RUN_A_W1], lane: "HISTORICAL" },
      evidence_read: [], state: "GENERATING", state_reason_code: null, output: null, created_at_utc_ms: 1 };
    expect(memory.AiNativeReviewAttemptSchema.safeParse(attempt).success).toBe(true);
    expect(memory.AiNativeReviewAttemptSchema.safeParse({ ...attempt, state: "READY" }).success).toBe(false);
    expect(memory.AiNativeReviewAttemptSchema.safeParse({ ...attempt, state: "NOT_REQUESTED" }).success).toBe(false);
    expect(memory.AiNativeReviewAttemptReceiptSchema.safeParse({ schema_version: "ai_native.review_attempt.v1", review_id: attempt.review_id, ordinal: 1, task_id: attempt.task_id,
      turn_id: attempt.turn_id, state: "GENERATING", quantbt_runs_created: 1, replayed: false }).success).toBe(false);
    expect(memory.AiNativeReviewOutputSchema.shape.prose.value).toBe("UNVERIFIED");
  });
});

// ---------------------------------------------------------------- readout logic (pure)

const viewOf = (nodeKey: string, state: x.AiNativeNodeView["state"], disposition: x.AiNativeNodeDisposition, runId: string | null, reuse = false): x.AiNativeNodeView => ({
  node_id: newAiNativeId("nod"), node_key: nodeKey, operation: "CREATE_RUN" as never, profile_id: "p17.imported-signal-notional.v1" as never, requested_spec: {} as never,
  requested_spec_digest: "d".repeat(64), node_manifest_digest: "e".repeat(64), config_key: nodeKey.split(".")[0], window_key: nodeKey.split(".")[1], disposition, dispatch_order: 1,
  reuse: reuse && runId ? { run_id: runId, verification: { verification_id: newAiNativeId("ruv"), run_id: runId, outcome: "VERIFIED", basis: "REQUESTED_SPEC_DIGEST",
    native: { requested_spec_digest: null, alpha_version_id: null, status: null, readiness: null }, checked_at_utc_ms: 1 } } : null,
  carried_from: null, skip_reason: disposition === "SKIPPED" ? "STEER_NOT_SELECTED" : null, deliberate_rerun_of_run_id: null, state, reason_code: null,
  command: !reuse && runId ? { command_id: newAiNativeId("cmd"), state: "ADMITTED", reason_code: null, run_id: runId, link_verified: true } as never : null,
}) as x.AiNativeNodeView;

const comparability = (status: x.AiNativeBatchComparison["comparability"]["status"], uncontrolled: string[] = []): x.AiNativeBatchComparison["comparability"] => ({
  status, same_axes: ["data.dataset_id"], intended_differences: ["pins.rsi_length"], uncontrolled_differences: uncontrolled, missing_axes: [], interpretation_limits: [] });

function recoverHead(): ReadoutHead {
  const views = [
    viewOf("a.w1", "ADMITTED", "EXECUTE", RUN_A_W1), viewOf("a.w2", "REUSED", "REUSE", RUN_A_W2, true), viewOf("a.w3", "REUSED", "REUSE", RUN_A_W3, true),
    viewOf("b.w1", "SKIPPED", "SKIPPED", null), viewOf("b.w2", "ADMITTED", "EXECUTE", RUN_B_W2), viewOf("b.w3", "ADMITTED", "EXECUTE", RUN_B_W3),
  ];
  return {
    protocol: "FIXED_WINDOW_BATCH", views,
    counts: { planned_nodes: 6, reused_nodes: 2, admitted_new_runs: 3, not_started_nodes: 0, skipped_nodes: 1, unresolved_nodes: 0, failed_nodes: 0 },
    comparisons: [
      { window_key: "w2", baseline_node_key: "a.w2", candidate_node_key: "b.w2", comparability: comparability("COMPARABLE_FOR_QUESTION") },
      { window_key: "w3", baseline_node_key: "a.w3", candidate_node_key: "b.w3", comparability: comparability("CONFOUNDED", ["costs.fee_bps"]) },
    ],
    comparability: null,
    window_sets: 3,
  };
}

const readoutInput = (over: Partial<ReadoutInput> = {}): ReadoutInput => ({
  sessionId: newAiNativeId("ses"), nowUtcMs: 1_791_000_000_500,
  scope: { experiment_id: newAiNativeId("xpt"), plan_revision_id: newAiNativeId("pl"), node_id: null, run_ids: [RUN_A_W1, RUN_A_W2, RUN_A_W3, RUN_B_W2, RUN_B_W3], lane: "HISTORICAL" },
  selectionSource: "LATEST_EXPERIMENT", selectionAbsence: null, sourceKind: "FIXTURE",
  experiment: { question: "Does RSI 9 beat RSI 14 out of sample on three windows?", hypothesis: null }, head: recoverHead(), observations: [], exposures: [], facts: [],
  review: { state: "NOT_REQUESTED", review_id: null, ordinal: null, state_reason_code: null, stale_reason: null, budget: { used: 0, limit: 3 }, output: null },
  complete: true, ...over,
});

describe("S7-B1 · readout logic (DX-200, DX-201)", () => {
  it("lists a reused run once with every node that uses it (UXB-T080) and copies the S6 counts verbatim", () => {
    const shared = [viewOf("a.w2", "REUSED", "REUSE", RUN_A_W2, true), viewOf("b.w2", "REUSED", "REUSE", RUN_A_W2, true), viewOf("a.w1", "ADMITTED", "EXECUTE", RUN_A_W1)];
    const { nodes, runs } = readoutNodes(shared);
    expect(nodes.map((node) => [node.node_key, node.run_id, node.link_kind])).toEqual([["a.w2", RUN_A_W2, "REUSE"], ["b.w2", RUN_A_W2, "REUSE"], ["a.w1", RUN_A_W1, "NEW"]]);
    expect(runs).toEqual([{ run_id: RUN_A_W2, link_kind: "REUSE", node_keys: ["a.w2", "b.w2"] }, { run_id: RUN_A_W1, link_kind: "NEW", node_keys: ["a.w1"] }]);
    const built = buildReadout(readoutInput());
    expect("counts" in built.ran && built.ran.counts).toEqual(recoverHead().counts);
  });

  it("states typed absences, never 0: NOT_RECORDED, NO_EXPERIMENT, NOT_REQUESTED, empty sourced", () => {
    const built = buildReadout(readoutInput({ experiment: null, head: null, scope: { experiment_id: null, plan_revision_id: null, node_id: null, run_ids: [], lane: null },
      selectionSource: "NONE", sourceKind: null }));
    expect(built.question).toEqual({ absence: "NOT_RECORDED" });
    expect(built.ran).toEqual({ absence: "NO_EXPERIMENT", run_ids: [] });
    expect(built.comparisons).toEqual({ absence: "NO_EXPERIMENT" });
    expect(built.review.state).toBe("NOT_REQUESTED");
    expect(built.sourced).toEqual([]);
    expect(built.limits).toEqual([]);
    expect(memory.AiNativeReadoutSchema.safeParse({ ...built, etag: "\"x\"" }).success).toBe(true);
    const probe = buildReadout(readoutInput({ head: { ...recoverHead(), protocol: "FIXED_WINDOW_PROBE", counts: null, comparisons: null, window_sets: 1 } }));
    expect(probe.comparisons).toEqual({ absence: "SINGLE_NODE_NO_COMPARATOR" });
    expect("counts" in probe.ran && probe.ran.counts).toBeNull();
  });

  it("always states FIXED_WINDOWS_NO_FOLD_OR_OOS_CLAIM on a fixed-window protocol (T064) and the reuse / confounded / pending limits", () => {
    expect(limits(readoutInput())).toEqual(["FIXED_WINDOWS_NO_FOLD_OR_OOS_CLAIM", "ONE_TRIAL_PER_NODE", "REUSED_RUN_NOT_INDEPENDENT", "CONFOUNDED_PAIR",
      "REUSE_SNAPSHOT_NOT_RE_RESOLVED", "EVIDENCE_PENDING"]);
    const facts = [RUN_A_W1, RUN_A_W2, RUN_A_W3, RUN_B_W2, RUN_B_W3].map((runId) => ({ run_id: runId, revision: REV_1, readiness: "COMPLETE" as const,
      availability_state: "AVAILABLE" as const, read_at_utc_ms: 5, source_kind: "FIXTURE" as const, lane: "HISTORICAL" as const }));
    expect(limits(readoutInput({ facts }))).not.toContain("EVIDENCE_PENDING");
  });

  it("derives the seven diagnosis rows deterministically (EXECUTION never OK without the native status)", () => {
    const rows = diagnosis(readoutInput(), []);
    expect(rows.map((row) => [row.check, row.status])).toEqual([["EXECUTION", "NOT_EVALUATED"], ["EVIDENCE", "NOT_EVALUATED"], ["COMPARABILITY", "ISSUE"],
      ["REUSE", "OK"], ["SAMPLE", "OK"], ["COST_VARIED", "ISSUE"], ["EXPOSURE", "NOT_EVALUATED"]]);
    expect(rows[2].basis).toEqual(["MATCHED_1", "CONFOUNDED_1", "INSUFFICIENT_0"]);
    const head = recoverHead();
    const failed = { ...head, views: [viewOf("a.w1", "FAILED_BEFORE_ADMISSION", "EXECUTE", null), ...head.views.slice(1)] };
    expect(diagnosis(readoutInput({ head: failed }), [])[0]).toMatchObject({ check: "EXECUTION", status: "ISSUE", basis: ["NODE_FAILED_BEFORE_ADMISSION"] });
    const review = diagnosis(readoutInput(), [{ run_id: RUN_A_W1, lane: "HISTORICAL", rows: 1, policy: "EXPOSURE_REQUIRES_REVIEW", holdout: "NOT_TRACKED", inherited_from: null }]);
    expect(review[6]).toMatchObject({ check: "EXPOSURE", status: "ISSUE" });
    expect(reviewScopeKey({ experiment_id: "xpt_a", node_id: null, run_ids: [] })).toBe("experiment:xpt_a");
    expect(reviewScopeKey({ experiment_id: null, node_id: null, run_ids: [RUN_B_W2, RUN_A_W1] })).toBe(`runs:${RUN_A_W1},${RUN_B_W2}`);
  });
});

// ---------------------------------------------------------------- readout service

describe("S7-B1 · readout service (S7-3, DX-184 selection)", () => {
  it("reads a session without experiment or pin as NONE with typed absences, and 404s a foreign session", async () => {
    const h = harness();
    const sessionId = await newSession(h, []);
    const { body, etag } = await h.readouts.read({ actorUserId: USER }, WS, sessionId);
    expect(body.selection_source).toBe("NONE");
    expect(body.ran).toEqual({ absence: "NO_EXPERIMENT", run_ids: [] });
    expect(body.question).toEqual({ absence: "NOT_RECORDED" });
    expect(body.review).toMatchObject({ state: "NOT_REQUESTED", budget: { used: 0, limit: 3 } });
    expect(etag).toBe(body.etag);
    expect(memory.AiNativeReadoutSchema.safeParse(body).success).toBe(true);
    expect((await rejection(h.readouts.read({ actorUserId: PEER }, WS, sessionId))).status).toBe(404);
    expect(h.hub.calls).toEqual([]);
  });

  it("reads the latest batch: counts verbatim, nodes with runs, comparisons, EVIDENCE_PENDING then available, never an upstream read", async () => {
    const h = harness();
    const sessionId = await newSession(h);
    const { xpt } = await batchOnSession(h, sessionId);
    const pending = (await h.readouts.read({ actorUserId: USER }, WS, sessionId)).body;
    expect(pending.selection_source).toBe("LATEST_EXPERIMENT");
    expect(pending.scope.experiment_id).toBe(xpt.experiment_id);
    expect("counts" in pending.ran && pending.ran.counts).toEqual({ planned_nodes: 6, reused_nodes: 2, admitted_new_runs: 3, not_started_nodes: 0, skipped_nodes: 0,
      unresolved_nodes: 0, failed_nodes: 1 });
    expect(pending.scope.run_ids.sort()).toEqual([RUN_A_W1, RUN_A_W2, RUN_A_W3, RUN_B_W2, RUN_B_W3].sort());
    expect(Array.isArray(pending.comparisons)).toBe(true);
    expect(pending.limits).toContain("FIXED_WINDOWS_NO_FOLD_OR_OOS_CLAIM");
    expect(pending.limits).toContain("EVIDENCE_PENDING");
    expect(pending.review.state).toBe("WAITING_EVIDENCE");
    expect(pending.diagnosis[0]).toMatchObject({ check: "EXECUTION", status: "ISSUE" });
    for (const runId of pending.scope.run_ids) await persistCard(h, sessionId, evidenceCard(runId, REV_1));
    const ready = (await h.readouts.read({ actorUserId: USER }, WS, sessionId)).body;
    expect(ready.limits).not.toContain("EVIDENCE_PENDING");
    expect(ready.review.state).toBe("NOT_REQUESTED");
    expect(ready.diagnosis[1]).toMatchObject({ check: "EVIDENCE", status: "OK" });
    expect(ready.source_kind).toBe("REAL");
    expect(h.hub.calls).toEqual([]);
    // An unreadable explicit selection falls back silently (no disclosure).
    const fallback = (await h.readouts.read({ actorUserId: USER }, WS, sessionId, { experimentId: newAiNativeId("xpt") })).body;
    expect(fallback.selection_absence).toBe("SELECTION_NOT_READABLE");
    expect(fallback.scope.experiment_id).toBe(xpt.experiment_id);
  });

  it("sources only checked PRESENT values of non-retracted observations of the scope's runs", async () => {
    const h = harness();
    const sessionId = await newSession(h, [{ ref_kind: "ALPHA", ref: ALPHA_ID }, { ref_kind: "RUN", ref: RUN_A_W1 }]);
    h.hub.runs.set(RUN_A_W1, available(REV_1));
    const kept = await h.profilesService.createObservation({ actorUserId: USER }, WS, observationBody({ session_id: sessionId }));
    const gone = await h.profilesService.createObservation({ actorUserId: USER }, WS, observationBody({ assertion: "Another note.", value: null }));
    await h.profilesService.retractRecord({ actorUserId: USER }, WS, gone.record_id, { reason: "wrong window", idempotency_key: key() });
    const body = (await h.readouts.read({ actorUserId: USER }, WS, sessionId)).body;
    expect(body.selection_source).toBe("PINNED_RUN");
    expect(body.sourced.map((row) => row.record_id)).toEqual([kept.record_id]);
    expect(body.sourced[0].check).toMatchObject({ method: "HUB_REVISION_MATCH", revision: REV_1 });
  });
});

// A3-C item 1 (A3 §8.2): the readout's lane is the session's lane binding (`UI_SELECTION lane:*`), never a default text, and evidence of
// another lane never counts for it. The run-authority evidence read (Hub) is historical only; on the current-source lane it is not made.
const CURRENT_LANE_PIN: AiNativeContextRef = { ref_kind: "UI_SELECTION", ref: "lane:CURRENT_SOURCE" };
const laneReceipt = (runId: string, lane: "HISTORICAL" | "CURRENT_SOURCE", revision: string, readAt = 1_791_000_000_200) =>
  contract.AiNativeReadReceiptSchema.parse({ kind: "READ_RECEIPT", operation_id: lane === "HISTORICAL" ? "researchEvidenceHubGetV1" : "researchCurrentSourceEvidenceGetV1",
    group: "evidence_claims", source_kind: "REAL", ref: { run_id: runId, lane, revision }, read_at_utc_ms: readAt, complete: true, continuation: null, truncated: false });

describe("A3-C · readout lane from the session binding (A3 §8.2)", () => {
  it("states the pinned lane (historical without a lane pin, null without a run), and the ETag moves with it", async () => {
    const h = harness();
    const historical = await newSession(h, [{ ref_kind: "RUN", ref: RUN_A_W1 }]);
    const current = await newSession(h, [{ ref_kind: "RUN", ref: RUN_A_W1 }, CURRENT_LANE_PIN]);
    const none = await newSession(h, [CURRENT_LANE_PIN]);
    const onHistorical = (await h.readouts.read({ actorUserId: USER }, WS, historical)).body;
    const onCurrent = (await h.readouts.read({ actorUserId: USER }, WS, current)).body;
    expect(onHistorical.scope.lane).toBe("HISTORICAL");
    expect(onCurrent.scope.lane).toBe("CURRENT_SOURCE");
    expect((await h.readouts.read({ actorUserId: USER }, WS, none)).body.scope.lane).toBeNull();
    expect(memory.AiNativeReadoutSchema.safeParse(onCurrent).success).toBe(true);
    // The lane patch moves the binding; the readout follows it.
    const session = await h.sessionService.snapshot({ actorUserId: USER }, historical, null);
    await h.sessionService.patchContext({ actorUserId: USER }, historical, { expected_revision: session.body.context.revision, pin: [CURRENT_LANE_PIN] } as never);
    const moved = await h.readouts.read({ actorUserId: USER }, WS, historical);
    expect(moved.body.scope.lane).toBe("CURRENT_SOURCE");
    expect(moved.etag).not.toBe(onHistorical.etag);
  });

  it("counts only the evidence read on the scope's lane: a historical card never satisfies current-source, a current-source receipt never satisfies historical", async () => {
    const h = harness();
    const historical = await newSession(h, [{ ref_kind: "RUN", ref: RUN_A_W1 }]);
    const current = await newSession(h, [{ ref_kind: "RUN", ref: RUN_A_W1 }, CURRENT_LANE_PIN]);
    for (const sessionId of [historical, current]) await persistCard(h, sessionId, evidenceCard(RUN_A_W1, REV_1));
    expect((await h.readouts.read({ actorUserId: USER }, WS, historical)).body.limits).not.toContain("EVIDENCE_PENDING");
    expect((await h.readouts.read({ actorUserId: USER }, WS, current)).body.limits).toContain("EVIDENCE_PENDING");
    await persistCard(h, current, laneReceipt(RUN_A_W1, "CURRENT_SOURCE", REV_2));
    expect((await h.readouts.read({ actorUserId: USER }, WS, current)).body.limits).not.toContain("EVIDENCE_PENDING");
    const historicalOnly = await newSession(h, [{ ref_kind: "RUN", ref: RUN_A_W1 }]);
    await persistCard(h, historicalOnly, laneReceipt(RUN_A_W1, "CURRENT_SOURCE", REV_2));
    expect((await h.readouts.read({ actorUserId: USER }, WS, historicalOnly)).body.limits).toContain("EVIDENCE_PENDING");
  });

  it("the run authority's Hub availability read is historical only: on the current-source lane it is not made (the run status poll still is)", async () => {
    const h = harness();
    const current = await newSession(h, [{ ref_kind: "RUN", ref: RUN_A_W1 }, CURRENT_LANE_PIN]);
    const historical = await newSession(h, [{ ref_kind: "RUN", ref: RUN_A_W1 }]);
    const calls: string[] = [];
    const admission = {
      runtime: "REAL" as const,
      runStatuses: async () => { calls.push("runStatuses"); return { kind: "OK" as const, status: 200, body: [] }; },
      evidenceAvailability: async () => { calls.push("evidenceAvailability"); return { kind: "OK" as const, status: 200, body: { availability: { state: "AVAILABLE" }, readiness: "COMPLETE" } }; },
    };
    const readouts = new AiNativeReadoutService(h.store, h.clock, h.config as never, admission as never);
    await readouts.read({ actorUserId: USER }, WS, current);
    expect(calls).toEqual(["runStatuses"]);
    calls.length = 0;
    await readouts.read({ actorUserId: USER }, WS, historical);
    expect(calls.sort()).toEqual(["evidenceAvailability", "runStatuses"]);
  });

  it("facts carry their read lane, and a review (historical by declaration) is never made STALE by a current-source revision", () => {
    const events = [evidenceCard(RUN_A_W1, REV_1), laneReceipt(RUN_A_W1, "CURRENT_SOURCE", REV_2, 1_791_000_009_000)]
      .map((card, index) => ({ sequence: index + 1, type: "tool.call.completed", payload: { card } }) as never);
    const facts = evidenceFactsOfEvents(events, (raw) => contract.AiNativeToolCardSchema.parse(raw));
    expect(facts.map((fact) => [fact.lane, fact.revision])).toEqual([["HISTORICAL", REV_1], ["CURRENT_SOURCE", REV_2]]);
    const attempt = { review_id: newAiNativeId("rvw"), turn_id: newAiNativeId("trn"), ordinal: 1, created_at_utc_ms: 1_791_000_001_000,
      scope: { experiment_id: null, plan_revision_id: null, node_id: null, run_ids: [RUN_A_W1], lane: REVIEW_EVIDENCE_LANE },
      evidence_read: [{ run_id: RUN_A_W1, revision: REV_1, readiness: "COMPLETE", availability_state: "AVAILABLE" }] } as never;
    const output = { review_id: "x" } as never;
    expect(attemptState({ attempt, output, turnStatus: "COMPLETED", facts }).state).toBe("STALE");
    expect(attemptState({ attempt, output, turnStatus: "COMPLETED", facts: factsOfLane(facts, REVIEW_EVIDENCE_LANE) }).state).toBe("READY");
  });
});

// ---------------------------------------------------------------- findings (pure)

const obs = (over: Partial<MemoryObservationArgument> = {}): MemoryObservationArgument => ({
  assertion: "a.w1 net return 3.1 %", value: present(RUN_A_W1, REV_1), method: null, scope: { lane: "HISTORICAL", window: "w1", fold: null }, run_id: RUN_A_W1,
  refs: [runRef(RUN_A_W1)], ...over,
});
const findingFacts = (over: Partial<FindingFacts> = {}): FindingFacts => ({ alphaId: ALPHA_ID, receiptRunIds: new Set([RUN_A_W1, RUN_B_W2]), records: new Map(), fixedWindow: true, ...over });
const submission = (over: Partial<FindingSubmission> = {}): FindingSubmission => ({ observations: [obs()], assessment: null, decision: null, lineRefs: [], ...over });

describe("S7-B1 · finding checks (DX-204)", () => {
  it("refuses an unresolvable ref, another alpha, a fold on fixed windows and a reused run counted twice; passes otherwise", () => {
    expect(preCheck(submission({ observations: [obs({ refs: [runRef(RUN_A_W3)] })] }), findingFacts()).refusal).toMatchObject({ code: "FINDING_REF_NOT_RESOLVABLE",
      check: "REF_RESOLVABLE", field_path: "observations[0].refs[0]" });
    expect(preCheck(submission({ observations: [obs({ refs: [{ ...runRef(RUN_A_W1), ref: { alpha_id: "b-other" } }] })] }), findingFacts()).refusal?.code)
      .toBe("FINDING_REF_NOT_RESOLVABLE");
    expect(preCheck(submission({ observations: [obs({ scope: { lane: "HISTORICAL", window: "w1", fold: 2 } })] }), findingFacts()).refusal).toMatchObject({
      code: "FINDING_SCOPE_INVALID", check: "FIXED_WINDOW_NO_FOLD" });
    expect(preCheck(submission({ observations: [obs({ scope: { lane: "HISTORICAL", window: "w1", fold: 2 } })] }), findingFacts({ fixedWindow: false })).refusal).toBeNull();
    expect(preCheck(submission({ observations: [obs(), obs({ scope: { lane: "HISTORICAL", window: "w2", fold: null } })] }), findingFacts()).refusal).toMatchObject({
      code: "FINDING_SCOPE_INVALID", check: "REUSE_COUNTED_ONCE", field_path: "observations[1].value" });
    expect(preCheck(submission({ lineRefs: [{ path: "keep[0].refs[0]", ref: "new:3" }] }), findingFacts()).refusal?.field_path).toBe("keep[0].refs[0]");
    expect(preCheck(submission({ observations: [obs({ role: "STRENGTH", value: null })] }), findingFacts()).refusal?.code).toBe("STRENGTH_EVIDENCE_REQUIRED");
    const ok = preCheck(submission({ lineRefs: [{ path: "keep[0].refs[0]", ref: "new:0" }, { path: "keep[0].refs[1]", ref: RUN_B_W2 }] }), findingFacts());
    expect(ok.refusal).toBeNull();
    expect(ok.values).toEqual([{ index: 0, value: { metric_id: "NET_RETURN_FRACTION", value_decimal: "0.031", unit: "FRACTION", evidence_ref: ref(RUN_A_W1, REV_1) } }]);
    expect(ok.checks.map((row) => row.check)).toEqual(["REF_RESOLVABLE", "FIXED_WINDOW_NO_FOLD", "REUSE_COUNTED_ONCE"]);
  });

  it("needs a checked PRESENT observation for SUPPORTED / CONTRADICTED (T069) and evidence for a non-note decision", () => {
    const assessment = { hypothesis: "RSI 9 is faster", rivals: [], observation_refs: [{ new_index: 0 }], evidence_status: "SUPPORTED_IN_SCOPE" as const,
      reasoning_summary: "b beats a on w2", scope: { lane: "HISTORICAL" as const, window: null, fold: null } };
    const withSupport = submission({ observations: [obs({ value: null })], assessment });
    expect(supportCheck(withSupport, findingFacts(), new Map())).toMatchObject({ code: "ASSESSMENT_EVIDENCE_INSUFFICIENT", check: "SUPPORT_HAS_PRESENT_EVIDENCE" });
    expect(supportCheck(submission({ assessment }), findingFacts(), new Map([[0, {}]]))).toBeNull();
    expect(supportCheck(submission({ observations: [], decision: { decision: "CONTINUE", rationale: "go", refs: [] } }), findingFacts(), new Map())?.code)
      .toBe("DECISION_EVIDENCE_REQUIRED");
    expect(supportCheck(submission({ observations: [], decision: { decision: "DEPRIORITIZE", rationale: "evidence missing", refs: [] } }), findingFacts(), new Map())).toBeNull();
    expect(valueCheck([{ index: 0, value: obs().value as never }], [{ outcome: "REFUSED", code: "FINDING_VALUE_MISMATCH", check: "VALUE_MATCH", expected_revision: REV_1,
      read_revision: REV_1, metric_id: "NET_RETURN_FRACTION" }]).refusal).toMatchObject({ code: "FINDING_VALUE_MISMATCH", field_path: "observations[0].value" });
    expect(valueCheck([{ index: 0, value: obs().value as never }], [{ outcome: "UNAVAILABLE", metric_id: "NET_RETURN_FRACTION" }]).unavailable).toBe(true);
  });

  it("re-reads the Hub through the scope-only port: PASS, stale revision, mismatch, unsourced, uncited, unreadable, timeout", async () => {
    const h = harness();
    h.hub.runs.set(RUN_A_W1, available(REV_1));
    const scope = { actorUserId: USER, workspaceId: WS };
    const value = { metric_id: "NET_RETURN_FRACTION", value_decimal: "0.031", unit: "FRACTION", evidence_ref: ref(RUN_A_W1, REV_1) };
    expect(await h.findings.checkValues(scope, [value], [RUN_A_W1])).toEqual([expect.objectContaining({ outcome: "PASS", revision: REV_1 })]);
    expect((await h.findings.checkValues(scope, [{ ...value, evidence_ref: ref(RUN_A_W1, REV_2) }], [RUN_A_W1]))[0]).toMatchObject({ outcome: "REFUSED",
      code: "FINDING_REVISION_STALE", expected_revision: REV_2, read_revision: REV_1 });
    expect((await h.findings.checkValues(scope, [{ ...value, value_decimal: "0.0310" }], [RUN_A_W1]))[0]).toMatchObject({ code: "FINDING_VALUE_MISMATCH" });
    expect((await h.findings.checkValues(scope, [{ ...value, metric_id: "MAX_DRAWDOWN_FRACTION", evidence_ref: ref(RUN_A_W1, REV_1, "MAX_DRAWDOWN_FRACTION") }], [RUN_A_W1]))[0])
      .toMatchObject({ code: "FINDING_VALUE_UNSOURCED" });
    expect((await h.findings.checkValues(scope, [{ ...value, evidence_ref: `${RUN_A_W1}@${REV_1}#CURRENT_SOURCE/metrics/NET_RETURN_FRACTION` }], [RUN_A_W1]))[0])
      .toMatchObject({ code: "FINDING_VALUE_UNSOURCED" });
    const calls = h.hub.calls.length;
    expect((await h.findings.checkValues(scope, [value], []))[0]).toMatchObject({ code: "FINDING_REF_NOT_RESOLVABLE" });
    expect(h.hub.calls.length).toBe(calls);
    h.hub.runs.delete(RUN_A_W1);
    expect((await h.findings.checkValues(scope, [value], [RUN_A_W1]))[0]).toMatchObject({ code: "FINDING_REF_NOT_RESOLVABLE" });
    h.hub.runs.set(RUN_A_W1, "HANG");
    expect((await h.findings.checkValues(scope, [value], [RUN_A_W1]))[0]).toEqual({ outcome: "UNAVAILABLE", metric_id: "NET_RETURN_FRACTION" });
    expect(parseEvidenceRef(`${RUN_A_W1}@UNREVISIONED#HISTORICAL/metrics/X`)?.revision).toBeNull();
    const hub = { run_id: RUN_A_W1, revision: REV_1, metrics: [{ key: "NET_RETURN_FRACTION", unit: "FRACTION", value: "0.031", availability: { state: "AVAILABLE", reason_code: null } }] };
    expect(verdictOf(value, parseEvidenceRef(value.evidence_ref)!, hub as never, "FIXTURE", 9)).toEqual({ outcome: "PASS", run_id: RUN_A_W1, revision: REV_1,
      checked_at_utc_ms: 9, source_kind: "FIXTURE" });
  });
});

// ---------------------------------------------------------------- profile widenings

describe("S7-B1 · profile widenings (DX-205, DX-207…DX-209, DX-212)", () => {
  it("keeps the S2 behaviour byte for byte with the readout flag off", async () => {
    const h = harness({ readout: false });
    const observation = await h.profilesService.createObservation({ actorUserId: USER }, WS, observationBody());
    expect(Object.keys(observation).sort()).toEqual(["alpha_id", "assertion", "author", "created_at_utc_ms", "kind", "method", "record_id", "refs", "review_status",
      "run_id", "scope", "session_id", "value", "workspace_id"]);
    expect(h.hub.calls).toEqual([]);
    expect((await rejection(h.profilesService.createObservation({ actorUserId: USER }, WS, observationBody({ role: "FINDING" })))).code).toBe("AI_NATIVE_READOUT_NOT_ENABLED");
    const decision = await h.profilesService.createDecision({ actorUserId: USER }, WS, { alpha_id: ALPHA_ID, decision: "CONTINUE", rationale: "keep going", refs: [], assessment_ids: [] });
    expect(decision).not.toHaveProperty("proposed_effects");
    const { body } = await h.profilesService.profile({ actorUserId: USER }, WS, ALPHA_ID, undefined);
    expect(body).not.toHaveProperty("exposure_units");
    expect(body).not.toHaveProperty("strengths");
    expect((await rejection(h.profilesService.rejectDecision({ actorUserId: USER }, WS, decision.record_id, { idempotency_key: key() }))).code)
      .toBe("AI_NATIVE_READOUT_NOT_ENABLED");
  });

  it("checks a user's PRESENT value against the Hub revision (BR-32) and refuses STRENGTH without one", async () => {
    const h = harness();
    h.hub.runs.set(RUN_A_W1, available(REV_1));
    const stored = await h.profilesService.createObservation({ actorUserId: USER }, WS, observationBody({ role: "STRENGTH" }));
    expect(stored).toMatchObject({ role: "STRENGTH", check: { method: "HUB_REVISION_MATCH", revision: REV_1 } });
    const mismatch = await rejection(h.profilesService.createObservation({ actorUserId: USER }, WS, observationBody({ value: present(RUN_A_W1, REV_1, "0.5") })));
    expect(mismatch).toMatchObject({ code: "FINDING_VALUE_MISMATCH", status: 422 });
    expect((mismatch as AiNativeError & { details: unknown }).details).toMatchObject({ check: "VALUE_MATCH", field_path: "value", metric_id: "NET_RETURN_FRACTION" });
    const stale = await rejection(h.profilesService.createObservation({ actorUserId: USER }, WS, observationBody({ value: present(RUN_A_W1, REV_2) })));
    expect(stale).toMatchObject({ code: "FINDING_REVISION_STALE", status: 409 });
    expect((await rejection(h.profilesService.createObservation({ actorUserId: USER }, WS, observationBody({ role: "STRENGTH", value: null })))).code)
      .toBe("STRENGTH_EVIDENCE_REQUIRED");
    const { body } = await h.profilesService.profile({ actorUserId: USER }, WS, ALPHA_ID, undefined);
    expect(body.strengths).toEqual([stored.record_id]);
  });

  it("rejects PROPOSED only, accepts an AGENT proposal as the user, and leaves assessments and hypotheses untouched (T070)", async () => {
    const h = harness();
    h.hub.runs.set(RUN_A_W1, available(REV_1));
    const observation = await h.profilesService.createObservation({ actorUserId: USER }, WS, observationBody());
    const assessment = await h.profilesService.createAssessment({ actorUserId: USER }, WS, { alpha_id: ALPHA_ID, hypothesis: "RSI 9 is faster", rivals: ["noise"],
      observation_ids: [observation.record_id], evidence_status: "INCONCLUSIVE", reasoning_summary: "one window", scope: { lane: "HISTORICAL", window: null, fold: null }, refs: [] });
    const rejected = await h.profilesService.createDecision({ actorUserId: USER }, WS, { alpha_id: ALPHA_ID, decision: "CONTINUE", rationale: "go", refs: [],
      assessment_ids: [assessment.record_id] });
    expect(rejected).toMatchObject({ state: "PROPOSED", proposed_effects: { update_research_priority: true, mark_hypothesis_rejected: false, mutate_alpha_source: false,
      start_new_runs: false }, would_supersede_decision_id: null });
    const done = await h.profilesService.rejectDecision({ actorUserId: USER }, WS, rejected.record_id, { reason: "edit the rationale", idempotency_key: key() });
    expect(done).toMatchObject({ state: "REJECTED", rejected: { actor_user_id: USER, reason: "edit the rationale" }, profile_revision: null });
    expect((await rejection(h.profilesService.acceptDecision({ actorUserId: USER }, WS, rejected.record_id, { expected_profile_revision: null }))).code).toBe("DECISION_NOT_PROPOSED");
    // An AGENT proposal (BR-33) accepted by the user; DEPRIORITIZE never touches the assessment or observation rows.
    const sessionId = await newSession(h);
    const proposal = await h.proposals.proposeDecision(toolScope(sessionId), { alpha_id: ALPHA_ID, decision: "DEPRIORITIZE", rationale: "evidence missing", refs: [], assessment_ids: [] });
    const before = structuredClone(h.profiles.state.records.filter((row) => row.kind !== "DECISION"));
    const accepted = await h.profilesService.acceptDecision({ actorUserId: USER }, WS, proposal.record_ids[0], { expected_profile_revision: null });
    expect(accepted.decision).toMatchObject({ state: "ACCEPTED", proposed_by: { source: "AGENT" }, accepted_by: { actor_user_id: USER, source: "USER" } });
    expect(h.profiles.state.records.filter((row) => row.kind !== "DECISION")).toEqual(before);
    expect((await rejection(h.profilesService.rejectDecision({ actorUserId: USER }, WS, proposal.record_ids[0], { idempotency_key: key() }))).code).toBe("DECISION_NOT_REJECTABLE");
    // Note guard (Q-05).
    expect((await rejection(h.profilesService.createDecision({ actorUserId: USER }, WS, { alpha_id: ALPHA_ID, decision: "CONTINUE", rationale: "go", refs: [], assessment_ids: [] })))
      .code).toBe("DECISION_EVIDENCE_REQUIRED");
    const note = await h.profilesService.createDecision({ actorUserId: USER }, WS, { alpha_id: ALPHA_ID, decision: "PAUSE", rationale: "no evidence yet", refs: [], assessment_ids: [] });
    expect(note).toMatchObject({ state: "PROPOSED", would_supersede_decision_id: proposal.record_ids[0] });
  });

  it("retracts own USER records and AGENT PROPOSED records of own sessions once; never an accepted decision; tombstones for the model", async () => {
    const h = harness();
    const sessionId = await newSession(h);
    const mine = await h.profilesService.createObservation({ actorUserId: USER }, WS, observationBody({ value: null }));
    const theirs = await h.profilesService.createObservation({ actorUserId: PEER }, WS, observationBody({ value: null, assertion: "Peer note.", session_id: null /* S9-F12: not the peer's session */ }));
    await persistCard(h, sessionId, evidenceCard(RUN_A_W1, REV_1));
    const agent = await h.proposals.proposeObservation(toolScope(sessionId), { alpha_id: ALPHA_ID, observation: obs({ value: null }) });
    const retraction = await h.profilesService.retractRecord({ actorUserId: USER }, WS, mine.record_id, { reason: "duplicate", idempotency_key: key() });
    expect(memory.AiNativeRecordRetractionSchema.safeParse(retraction).success).toBe(true);
    expect((await h.profilesService.retractRecord({ actorUserId: USER }, WS, agent.record_ids[0], { reason: "not useful", idempotency_key: key() })).record_id)
      .toBe(agent.record_ids[0]);
    for (const id of [theirs.record_id, mine.record_id]) {
      expect((await rejection(h.profilesService.retractRecord({ actorUserId: USER }, WS, id, { reason: "x", idempotency_key: key() }))).code).toBe("RECORD_NOT_RETRACTABLE");
    }
    const decision = await h.profilesService.createDecision({ actorUserId: USER }, WS, { alpha_id: ALPHA_ID, decision: "PAUSE", rationale: "wait", refs: [], assessment_ids: [] });
    await h.profilesService.acceptDecision({ actorUserId: USER }, WS, decision.record_id, { expected_profile_revision: null });
    expect((await rejection(h.profilesService.retractRecord({ actorUserId: USER }, WS, decision.record_id, { reason: "x", idempotency_key: key() }))).code)
      .toBe("RECORD_NOT_RETRACTABLE");
    const forModel = await h.profilesService.readForTool({ actorUserId: USER }, WS, ALPHA_ID);
    expect(forModel.records).toContainEqual({ record_id: mine.record_id, kind: "OBSERVATION", retracted: true });
    expect(JSON.stringify(forModel.records)).not.toContain("duplicate");
    const { body } = await h.profilesService.profile({ actorUserId: USER }, WS, ALPHA_ID, undefined);
    expect(body.observations.find((row) => row.record_id === mine.record_id)).toMatchObject({ assertion: mine.assertion, retracted: { reason: "duplicate", actor_user_id: USER } });
  });
});

// ---------------------------------------------------------------- agent memory tools

function toolScope(sessionId: string, taskKind: "CHAT" | "REVIEW" = "CHAT") {
  return { actorUserId: USER, workspaceId: WS, sessionId, taskId: newAiNativeId("tsk"), taskKind, turnId: newAiNativeId("trn"),
    pinnedRefs: [{ ref_kind: "ALPHA", ref: ALPHA_ID }] as AiNativeContextRef[] };
}

describe("S7-B1 · agent memory tools (DX-206, HF-V1-09)", () => {
  const context = (sessionId: string, pins: AiNativeContextRef[], taskKind: "CHAT" | "REVIEW" = "CHAT"): ToolExecutionContext => ({
    contextRevision: 1, manifest: {} as never, pinnedRefs: pins, actorUserId: USER, workspaceId: WS, nowUtcMs: 1_791_000_000_900, sessionId,
    taskId: newAiNativeId("tsk"), taskKind, turnId: newAiNativeId("trn"), attemptId: newAiNativeId("att"), toolCallId: "tc_memory01",
  });
  const executor = (h: Harness) => new AiNativeToolExecutor(null, { get: <T>(token: symbol) => (token === AI_NATIVE_MEMORY_TOOL_SERVICES
    ? ({ proposals: h.proposals, readouts: h.readouts, profiles: h.profilesService } as T) : null) });

  it("catalogs five memory tools, offers reviews.submit only to a REVIEW task, and refuses every never-tool in both modes", () => {
    const rows = AI_NATIVE_TOOL_CATALOG.filter((tool) => ["reviews.", "observations.", "decisions.", "profiles.", "readouts."].some((prefix) => tool.name.startsWith(prefix)));
    expect(rows.map((tool) => [tool.name, tool.effect_class])).toEqual([["reviews.submit", "PROPOSE_CHANGE"], ["observations.propose", "PROPOSE_CHANGE"],
      ["decisions.propose", "PROPOSE_CHANGE"], ["profiles.read", "READ_AUTHORIZED"], ["readouts.read", "READ_AUTHORIZED"]]);
    for (const mode of ["ASK", "BUILD"] as const) {
      expect(toolsForMode(mode).map((tool) => tool.name)).not.toContain("reviews.submit");
      expect(toolsForMode(mode, "REVIEW").map((tool) => tool.name)).toContain("reviews.submit");
      expect(toolsForMode(mode).map((tool) => tool.name)).toEqual(expect.arrayContaining(["observations.propose", "decisions.propose", "profiles.read", "readouts.read"]));
      for (const name of MEMORY_NEVER_TOOLS) {
        expect(checkToolCall({ name, arguments: {}, arguments_complete: true }, mode), `${mode} ${name}`).toMatchObject({ ok: false, outcome: "DENIED",
          failure_code: "TOOL_NOT_IN_CATALOG" });
      }
    }
  });

  it("writes AGENT / PROPOSED records with a MEMORY_PROPOSAL card; refuses an unpinned alpha, an unresolvable ref and reviews.submit outside a review", async () => {
    const h = harness();
    const sessionId = await newSession(h);
    const pins: AiNativeContextRef[] = [{ ref_kind: "ALPHA", ref: ALPHA_ID }];
    await persistCard(h, sessionId, evidenceCard(RUN_A_W1, REV_1));
    h.hub.runs.set(RUN_A_W1, available(REV_1));
    const out = await executor(h).execute("observations.propose", { alpha_id: ALPHA_ID, observation: obs() }, context(sessionId, pins));
    expect(out.card).toMatchObject({ kind: "MEMORY_PROPOSAL", records: [{ kind: "OBSERVATION", review_status: "PROPOSED", state: null }], review_id: null });
    expect(contract.AiNativeToolCardSchema.safeParse(out.card).success).toBe(true);
    const stored = h.profiles.state.records.find((row) => row.record_id === (out.card as contract.AiNativeMemoryProposalCard).records[0].record_id)!;
    expect(stored).toMatchObject({ author_source: "AGENT", author_user_id: USER, session_id: sessionId, body: { review_status: "PROPOSED", check: { method: "HUB_REVISION_MATCH" } } });
    const decided = await executor(h).execute("decisions.propose", { alpha_id: ALPHA_ID, decision: "PAUSE", rationale: "wait for w3", refs: [], assessment_ids: [] }, context(sessionId, pins));
    expect((decided.card as contract.AiNativeMemoryProposalCard).records[0]).toMatchObject({ kind: "DECISION", state: "PROPOSED" });
    await expect(executor(h).execute("observations.propose", { alpha_id: ALPHA_ID, observation: obs() }, context(sessionId, []))).rejects.toMatchObject({ failureCode: "TOOL_REF_NOT_PINNED" });
    await expect(executor(h).execute("observations.propose", { alpha_id: ALPHA_ID, observation: obs({ refs: [runRef(RUN_A_W3)] }) }, context(sessionId, pins)))
      .rejects.toMatchObject({ failureCode: "FINDING_REF_NOT_RESOLVABLE" });
    await expect(executor(h).execute("reviews.submit", { alpha_id: ALPHA_ID, observations: [], assessment: null, keep: [], limits: [], next_test: null, decision: null },
      context(sessionId, pins))).rejects.toMatchObject({ failureCode: "REVIEW_SCOPE_INVALID" });
    // A read that carried a PRESENT value requires review in the ledger (BR-31).
    const read = await executor(h).execute("profiles.read", { alpha_id: ALPHA_ID }, context(sessionId, pins));
    expect(read.card).toMatchObject({ kind: "READ_RECEIPT", group: "workspace_profile", indirect_evidence: true });
    // S12-P12 (QE-T063): the card counts the records the model read (05 draws "rows"), the same count as the tool summary.
    const counted = (read.card as contract.AiNativeReadReceipt).row_count;
    expect(counted).toBeGreaterThan(0);
    expect(read.summary).toContain(`(${counted} record(s)`);
    const rows = exposureRowsFor({ session_id: sessionId, workspace_id: WS }, [{ type: "tool.call.completed", task_id: null, turn_id: null,
      payload: { tool_call_id: "tc_memory01", card: read.card } } as never], 1);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row: ExposureRow) => row.policy === "EXPOSURE_REQUIRES_REVIEW")).toBe(true);
    const readout = await executor(h).execute("readouts.read", { run_id: RUN_A_W1 }, context(sessionId, [...pins, { ref_kind: "RUN", ref: RUN_A_W1 }]));
    expect(readout.card).toMatchObject({ kind: "READ_RECEIPT", group: "workspace_readout", operation_id: "aiNativeReadoutGetV1" });
    await expect(executor(h).execute("readouts.read", { run_id: RUN_A_W1 }, context(sessionId, pins))).rejects.toMatchObject({ failureCode: "TOOL_REF_NOT_PINNED" });
  });

  it("fails typed with the readout flag off and writes nothing", async () => {
    const h = harness({ readout: false });
    const sessionId = await newSession(h);
    await expect(executor(h).execute("observations.propose", { alpha_id: ALPHA_ID, observation: obs() }, context(sessionId, [{ ref_kind: "ALPHA", ref: ALPHA_ID }])))
      .rejects.toMatchObject({ failureCode: "AI_NATIVE_READOUT_NOT_ENABLED" });
    expect(h.profiles.state.records).toEqual([]);
  });
});

// ---------------------------------------------------------------- lineage, child context, inheritance

async function registeredLineage(h: Harness, sessionId: string) {
  const parent = (await h.draftsService.create({ actorUserId: USER, workspaceId: WS }, { origin: { kind: "BLANK" }, alpha_id: ALPHA_ID, session_id: sessionId,
    idempotency_key: key() })).draft;
  const saved = await h.draftsService.saveRevision({ actorUserId: USER, workspaceId: WS }, parent.draft_id, { expected_head_revision_id: parent.head.revision_id,
    source_text: "def signal(bars):\n    return bars.close.pct_change() > 0\n", idempotency_key: key() });
  const head = saved.receipt.revision;
  h.registrations.add({ registration_id: newAiNativeId("reg"), alpha_id: ALPHA_ID, alpha_version_id: AV_110, source_digest: head.source_digest, draft_id: parent.draft_id,
    revision_id: head.revision_id });
  return { parent, head };
}

/** The in-memory drafts and profile stores are separate; PostgreSQL shares one table set. Mirror the profile records into the drafts store. */
function seedResearchRecords(h: Harness) {
  h.drafts.state.researchRecords = h.profiles.state.records.map((row) => ({ record_id: row.record_id, kind: row.kind, alpha_id: row.alpha_id, retracted: false,
    workspace_id: row.workspace_id }));
}

/** ...and the relations the drafts store wrote back into the profile store (what the lineage read sees). */
function shareRelations(h: Harness) {
  h.profiles.state.relations = structuredClone(h.drafts.state.relations ?? []);
}

describe("S7-B1 · lineage, child draft context, inherited exposure (DX-210…DX-212)", () => {
  it("derives DERIVED_FROM_SOURCE / REGISTERED_AS / TESTED_BY_RUN, keeps stated MOTIVATED_BY_DECISION, and never turns registry supersedes into an edge (T072)", async () => {
    const h = harness();
    const sessionId = await newSession(h);
    await registeredLineage(h, sessionId);
    const decision = await h.profilesService.createDecision({ actorUserId: USER }, WS, { alpha_id: ALPHA_ID, decision: "PAUSE", rationale: "try a faster RSI", refs: [],
      assessment_ids: [] });
    seedResearchRecords(h);
    const child = await h.draftsService.create({ actorUserId: USER, workspaceId: WS }, { origin: { kind: "REGISTERED_VERSION", alpha_version_id: AV_110 }, session_id: sessionId,
      research_context: { decision_id: decision.record_id }, idempotency_key: key() });
    const edited = await h.draftsService.saveRevision({ actorUserId: USER, workspaceId: WS }, child.draft.draft_id, { expected_head_revision_id: child.draft.head.revision_id,
      source_text: "def signal(bars):\n    return bars.close.pct_change(9) > 0\n", idempotency_key: key() });
    h.registrations.add({ registration_id: newAiNativeId("reg"), alpha_id: ALPHA_ID, alpha_version_id: AV_120, source_digest: edited.receipt.revision.source_digest,
      draft_id: child.draft.draft_id, revision_id: edited.receipt.revision.revision_id });
    shareRelations(h);
    h.hub.runs.set(RUN_A_W1, available(REV_1));
    await h.profilesService.createObservation({ actorUserId: USER }, WS, observationBody());
    const { body } = await h.lineage.read({ actorUserId: USER }, WS, ALPHA_ID);
    expect(memory.AiNativeResearchLineageSchema.safeParse(body).success).toBe(true);
    const edges = body.research_edges.map((edge) => [edge.kind, edge.from.id, edge.to.id, edge.basis]);
    expect(edges).toContainEqual(["DERIVED_FROM_SOURCE", child.draft.draft_id, AV_110, "DRAFT_ORIGIN"]);
    expect(edges).toContainEqual(["REGISTERED_AS", child.draft.draft_id, AV_120, "REGISTRATION_RECEIPT"]);
    expect(edges).toContainEqual(["MOTIVATED_BY_DECISION", child.draft.draft_id, decision.record_id, "STORED_RELATION"]);
    expect(edges.some(([kind, , , basis]) => kind === "TESTED_BY_RUN" && basis === "OBSERVATION_RUN")).toBe(true);
    expect(body.research_edges.some((edge) => edge.from.id === AV_120 && edge.to.id === AV_110)).toBe(false);
    expect(body.registry_lifecycle).toMatchObject({ body: { versions: [{ alpha_version_id: AV_120, supersedes: AV_110 }, expect.anything()] } });
  });

  it("creates one child draft with its relations in the same transaction, replays both, and leaves no relation without a draft", async () => {
    const h = harness();
    const sessionId = await newSession(h);
    const decision = await h.profilesService.createDecision({ actorUserId: USER }, WS, { alpha_id: ALPHA_ID, decision: "PAUSE", rationale: "branch", refs: [], assessment_ids: [] });
    const observation = await h.profilesService.createObservation({ actorUserId: USER }, WS, observationBody({ value: null }));
    seedResearchRecords(h);
    const body = { origin: { kind: "BLANK" as const }, alpha_id: ALPHA_ID, session_id: sessionId, idempotency_key: key(),
      research_context: { decision_id: decision.record_id, observation_ids: [observation.record_id] } };
    const first = await h.draftsService.create({ actorUserId: USER, workspaceId: WS }, body);
    const again = await h.draftsService.create({ actorUserId: USER, workspaceId: WS }, body);
    expect(again).toMatchObject({ replayed: true, draft: { draft_id: first.draft.draft_id } });
    expect(h.drafts.state.relations?.map((row) => [row.kind, row.from_id, row.to_id])).toEqual([
      ["MOTIVATED_BY_DECISION", first.draft.draft_id, decision.record_id], ["MOTIVATED_BY_OBSERVATION", first.draft.draft_id, observation.record_id]]);
    const draftsBefore = h.drafts.state.drafts.length;
    const unknown = await rejection(h.draftsService.create({ actorUserId: USER, workspaceId: WS }, { ...body, idempotency_key: key(),
      research_context: { observation_ids: [newAiNativeId("obs")] } }));
    expect(unknown.code).toBe("RESEARCH_CONTEXT_NOT_RESOLVABLE");
    expect(h.drafts.state.drafts.length).toBe(draftsBefore);
    expect(h.drafts.state.relations).toHaveLength(2);
    const off = harness({ readout: false });
    const offSession = await newSession(off);
    expect((await rejection(off.draftsService.create({ actorUserId: USER, workspaceId: WS }, { ...body, session_id: offSession, idempotency_key: key() }))).code)
      .toBe("AI_NATIVE_READOUT_NOT_ENABLED");
  });

  it("shows a child alpha the parent's exposure units as inherited, never as its own (HF-V1-24, T076)", async () => {
    const h = harness();
    const sessionId = await newSession(h);
    await registeredLineage(h, sessionId);
    h.profiles.addExposure({ exposure_id: newAiNativeId("exp"), workspace_id: WS, session_id: sessionId, task_id: null, turn_id: null, tool_call_id: "tc_parent",
      channel: "TOOL", operation_id: "researchEvidenceHubGetV1", group: "evidence_claims", source_kind: "FIXTURE", ref: { run_id: RUN_A_W1, alpha_id: ALPHA_ID, lane: "HISTORICAL" },
      complete: true, truncated: false, lane_state: null, delivered_at_utc_ms: 1, policy: "EXPOSED" });
    const child = await h.draftsService.create({ actorUserId: USER, workspaceId: WS }, { origin: { kind: "REGISTERED_VERSION", alpha_version_id: AV_110 },
      alpha_id: "a-memory-child", session_id: sessionId, idempotency_key: key() });
    expect(child.draft.alpha_id).toBe("a-memory-child");
    const { body } = await h.profilesService.profile({ actorUserId: USER }, WS, "a-memory-child", undefined);
    expect(body.observations).toEqual([]);
    expect(body.exposures).toEqual([]);
    expect(body.exposure_units).toEqual([]);
    expect(body.inherited_exposures).toEqual([{ run_id: RUN_A_W1, lane: "HISTORICAL", rows: 1, policy: "EXPOSED", holdout: "NOT_TRACKED",
      inherited_from: { alpha_id: ALPHA_ID, alpha_version_id: AV_110, draft_id: child.draft.draft_id } }]);
  });
});

// ---------------------------------------------------------------- snapshot axis

describe("S7-B1 · snapshot review axis and affordances (DX-213)", () => {
  it("keeps the S6 snapshot byte for byte with the readout flag off and widens it when on", async () => {
    const off = harness({ readout: false });
    const offSession = await newSession(off);
    const offSnap = (await off.sessionService.snapshot({ actorUserId: USER }, offSession, null)).body;
    expect(offSnap.axes.review).toBe("NOT_REQUESTED");
    expect(offSnap.available_actions.map((row) => row.action_id)).not.toContain("reviews.request");
    const h = harness();
    const sessionId = await newSession(h);
    await batchOnSession(h, sessionId);
    const snap = (await h.sessionService.snapshot({ actorUserId: USER }, sessionId, null)).body;
    expect(contract.AiNativeSessionSnapshotSchema.safeParse(snap).success).toBe(true);
    expect(snap.axes.review).toBe("WAITING_EVIDENCE");
    const row = (id: string) => snap.available_actions.find((item) => item.action_id === id);
    expect(row("reviews.request")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_EVIDENCE_NOT_READY", effect_class: "ANALYZE_BOUNDED" });
    expect(row("decisions.accept")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_DECISION_NOT_PROPOSED", effect_class: "ACCEPT_DECISION",
      approval_requirement: "CONFIRMATION" });
    expect(row("capsules.prepare_export")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_FLAG_OFF", effect_class: "EXPORT_NEW_PROVIDER" });
    // S12-P10 (A2 §9.8): the person's assessment is its own row on the alpha, gated like observations.create.
    expect(row("assessments.create")).toMatchObject({ enabled: true, target_ref: ALPHA_ID, reason_code: "AI_NATIVE_REASON_NONE", effect_class: "PROPOSE_CHANGE",
      approval_requirement: "NONE", required_inputs: ["alpha_id", "hypothesis", "observation_ids", "evidence_status", "reasoning_summary"] });
    expect(MEMORY_NEVER_TOOLS as readonly string[]).toContain("assessments.create");
    expect(snap.available_actions.find((item) => item.action_id === "drafts.create" && item.navigation_target?.target_key === "ai_native_next"))
      .toMatchObject({ enabled: true, target_ref: AV_110 });
    // Lead: the 06 navigation ref is the session id (S7-A1 route), never the alpha id.
    expect(snap.available_actions.find((item) => item.action_id === "drafts.create")?.navigation_target?.ref).toBe(sessionId);
  });
});

// ---------------------------------------------------------------- samples

type Sample = { schema_version: "ai_native.memory-sample.v1"; sample: string; runtime: "FIXTURE"; label: string; responses: Record<string, unknown>;
  error?: { status: number; body: unknown } };

const OPERATIONS: Record<string, [string, z.ZodTypeAny]> = {
  aiNativeReadoutGetV1: ["AiNativeReadout", memory.AiNativeReadoutSchema],
  aiNativeReviewRequestV1: ["AiNativeReviewAttemptReceipt", memory.AiNativeReviewAttemptReceiptSchema],
  aiNativeReviewGetV1: ["AiNativeReviewAttempt", memory.AiNativeReviewAttemptSchema],
  aiNativeDecisionCreateV1: ["AiNativeDecision", contract.AiNativeDecisionSchema],
  aiNativeDecisionRejectV1: ["AiNativeDecision", contract.AiNativeDecisionSchema],
  aiNativeResearchLineageGetV1: ["AiNativeResearchLineage", memory.AiNativeResearchLineageSchema],
  aiNativeProfileGetV1: ["AiNativeAlphaProfile", contract.AiNativeAlphaProfileSchema],
  aiNativeCapsuleExportCreateV1: ["AiNativeCapsuleExportReceipt", capsules.AiNativeCapsuleExportReceiptSchema],
  aiNativeCapsuleExportGetV1: ["AiNativeCapsuleManifest", capsules.AiNativeCapsuleManifestSchema],
  aiNativeCompactionListV1: ["AiNativeCompactionPage", contextContract.AiNativeCompactionPageSchema],
  aiNativeUsageGetV1: ["UsageSummary", contract.AiNativeUsageSummarySchema],
};
const EXPECTED_SAMPLES = ["capsule-export-receipt", "capsule-manifest-redacted", "compaction-page", "decision-accept-conflict", "decision-proposed-pending",
  "decision-rejected", "finding-value-mismatch", "lineage-child", "profile-retracted-strength", "readout-available", "readout-batch-recover", "readout-pending",
  "review-attempt-receipt", "review-attempt-stale", "usage-with-context"];

describe("S7-B1 · samples (zod + OpenAPI)", () => {
  it("publishes the fifteen samples, each valid against zod and the OpenAPI document", () => {
    const files = readdirSync(SAMPLES).filter((file) => file.endsWith(".json")).sort();
    expect(files.map((file) => file.replace(/\.json$/, ""))).toEqual(EXPECTED_SAMPLES);
    for (const file of files) {
      const item = JSON.parse(readFileSync(resolve(SAMPLES, file), "utf8")) as Sample;
      expect(item.schema_version, file).toBe("ai_native.memory-sample.v1");
      for (const [operationId, body] of Object.entries(item.responses)) {
        const [component, schema] = OPERATIONS[operationId] ?? [];
        expect(component, `${file} ${operationId}`).toBeDefined();
        openApiValidator(DOCUMENT, component!).assert(body);
        const parsed = schema!.safeParse(body);
        expect(parsed.success, `${file} ${operationId}: ${parsed.success ? "" : JSON.stringify(parsed.error.issues)}`).toBe(true);
      }
      if (item.error) {
        const component = item.error.status === 409 && (item.error.body as { merge_view?: unknown }).merge_view ? "AiNativeProfileConflictError" : "AiNativeMemoryError";
        openApiValidator(DOCUMENT, component).assert(item.error.body);
      }
    }
  });

  it("states the hi-fi shapes: pending waits, available is READY with prose UNVERIFIED, recover counts 6·2·3·0·1 with a confounded pair", () => {
    const read = (name: string) => JSON.parse(readFileSync(resolve(SAMPLES, `${name}.json`), "utf8")) as Sample;
    const pending = read("readout-pending").responses.aiNativeReadoutGetV1 as memory.AiNativeReadout;
    expect(pending.review.state).toBe("WAITING_EVIDENCE");
    expect(pending.sourced).toEqual([]);
    expect(pending.limits).toContain("EVIDENCE_PENDING");
    const ready = read("readout-available").responses.aiNativeReadoutGetV1 as memory.AiNativeReadout;
    expect(ready.review).toMatchObject({ state: "READY", output: { prose: "UNVERIFIED" } });
    expect(ready.limits).toContain("REVIEW_PROSE_NOT_MACHINE_CHECKED");
    const recover = read("readout-batch-recover").responses.aiNativeReadoutGetV1 as memory.AiNativeReadout;
    expect("counts" in recover.ran && recover.ran.counts).toMatchObject({ planned_nodes: 6, reused_nodes: 2, admitted_new_runs: 3, not_started_nodes: 0, skipped_nodes: 1 });
    expect(recover.review.state).toBe("FAILED_PROVIDER");
    expect(recover.limits).toContain("CONFOUNDED_PAIR");
    expect(read("review-attempt-receipt").responses.aiNativeReviewRequestV1).toMatchObject({ state: "GENERATING", quantbt_runs_created: 0 });
    expect(read("review-attempt-stale").responses.aiNativeReviewGetV1).toMatchObject({ state: "STALE", state_reason_code: "EVIDENCE_REVISION_CHANGED" });
    expect(read("finding-value-mismatch").error).toMatchObject({ status: 422, body: { error: { code: "FINDING_VALUE_MISMATCH" }, details: { check: "VALUE_MATCH" } } });
    expect(read("capsule-manifest-redacted").responses.aiNativeCapsuleExportGetV1).toMatchObject({ redactions: { count: 2 } });
  });

  it.runIf(process.env.S7_WRITE_SAMPLES === "1")("regenerates the samples from the services", async () => {
    const write = (sample: Sample) => writeFileSync(resolve(SAMPLES, `${sample.sample}.json`), `${JSON.stringify(sample, null, 2)}\n`);
    const sampleOf = (name: string, label: string, responses: Record<string, unknown>, error?: Sample["error"]): Sample =>
      ({ schema_version: "ai_native.memory-sample.v1", sample: name, runtime: "FIXTURE", label, responses, ...(error ? { error } : {}) });
    for (const sample of await buildSamples()) write(sampleOf(...sample));
  });
});

/** The samples, built by the services on fixture doubles (only run with S7_WRITE_SAMPLES=1). */
async function buildSamples(): Promise<Array<[string, string, Record<string, unknown>, Sample["error"]?]>> {
  const out: Array<[string, string, Record<string, unknown>, Sample["error"]?]> = [];
  const h = harness();
  const sessionId = await newSession(h);
  const { xpt } = await batchOnSession(h, sessionId);
  const pending = (await h.readouts.read({ actorUserId: USER }, WS, sessionId)).body;
  out.push(["readout-pending", "05 agent: the batch ran, no scoped run has evidence available yet; review WAITING_EVIDENCE, nothing sourced, EVIDENCE_PENDING stated.",
    { aiNativeReadoutGetV1: pending }]);
  // Available: evidence read, one checked observation, an INCONCLUSIVE assessment, a READY review with keep / limits / next test.
  for (const runId of pending.scope.run_ids) await persistCard(h, sessionId, evidenceCard(runId, REV_1));
  h.hub.runs.set(RUN_B_W2, available(REV_1, "0.042"));
  const observation = await h.profilesService.createObservation({ actorUserId: USER }, WS, { ...observationBody({ session_id: sessionId }), run_id: RUN_B_W2,
    assertion: "b.w2 net return 4.2 %.", value: present(RUN_B_W2, REV_1, "0.042"), refs: [runRef(RUN_B_W2)] });
  const assessment = await h.profilesService.createAssessment({ actorUserId: USER }, WS, { alpha_id: ALPHA_ID, hypothesis: "RSI 9 reacts faster than RSI 14",
    rivals: ["w2 is a trending window"], observation_ids: [observation.record_id], evidence_status: "INCONCLUSIVE", reasoning_summary: "One matched window; w3 is confounded.",
    scope: { lane: "HISTORICAL", window: null, fold: null }, refs: [] });
  const ready = (await h.readouts.read({ actorUserId: USER }, WS, sessionId)).body;
  const output: memory.AiNativeReviewOutput = { observation_ids: [observation.record_id], assessment_id: assessment.record_id, decision_id: null,
    keep: [{ text: "b.w2 beats a.w2 on the matched window", refs: [observation.record_id] }], limits: [{ text: "w3 differs in fees; not comparable", refs: [RUN_B_W3] }],
    next_test: { question: "Does RSI 9 hold on w3 with matched fees?", reason: "The only other window is confounded.", refs: [RUN_B_W3] },
    checks: [{ check: "REF_RESOLVABLE", outcome: "PASS", code: null }, { check: "HUB_REVISION_MATCH", outcome: "PASS", code: null }, { check: "VALUE_MATCH", outcome: "PASS", code: null }],
    prose: "UNVERIFIED" };
  const readyReview = { ...ready.review, state: "READY" as const, review_id: newAiNativeId("rvw"), ordinal: 1, budget: { ...ready.review.budget, used: 1 }, output };
  out.push(["readout-available", "05 available: evidence read, a checked value, an INCONCLUSIVE assessment; review READY with keep / limits / next test (prose not machine-checked).",
    { aiNativeReadoutGetV1: { ...ready, review: readyReview, limits: [...ready.limits, "REVIEW_PROSE_NOT_MACHINE_CHECKED"] } }]);
  // Recover: 6·2·3·0·1, B w1 SKIPPED, the w3 pair CONFOUNDED, review FAILED_PROVIDER, the diagnosis.
  const recover = buildReadout(readoutInput({ sessionId, scope: { ...ready.scope }, sourceKind: "FIXTURE",
    review: { state: "FAILED_PROVIDER", review_id: newAiNativeId("rvw"), ordinal: 1, state_reason_code: "REVIEW_TURN_FAILED", stale_reason: null, budget: { used: 1, limit: 3 }, output: null } }));
  out.push(["readout-batch-recover", "05 recover: counts 6 · 2 reused · 3 admitted · 0 not started · 1 skipped (b.w1); w3 pair CONFOUNDED; the review failed at the provider and the readout is still served.",
    { aiNativeReadoutGetV1: { ...recover, etag: "\"an-readout-recover\"" } }]);
  const reviewId = newAiNativeId("rvw");
  const receipt = { schema_version: "ai_native.review_attempt.v1" as const, review_id: reviewId, ordinal: 1, task_id: newAiNativeId("tsk"), turn_id: newAiNativeId("trn"),
    state: "GENERATING" as const, quantbt_runs_created: 0 as const, replayed: false };
  out.push(["review-attempt-receipt", "S7-1 202: a review attempt on the turn worker; no QuantBT run is created, ever.", { aiNativeReviewRequestV1: receipt }]);
  out.push(["review-attempt-stale", "S7-2: a newer evidence revision of b.w2 was persisted after the attempt read it; the output stays visible as STALE.", {
    aiNativeReviewGetV1: { schema_version: "ai_native.review_attempt_detail.v1", review_id: reviewId, session_id: sessionId, task_id: receipt.task_id, turn_id: receipt.turn_id,
      ordinal: 1, scope: { experiment_id: xpt.experiment_id, plan_revision_id: ready.scope.plan_revision_id, node_id: null, run_ids: ready.scope.run_ids, lane: "HISTORICAL" },
      evidence_read: ready.scope.run_ids.map((runId) => ({ run_id: runId, revision: REV_1, readiness: "COMPLETE", availability_state: "AVAILABLE" })),
      state: "STALE", state_reason_code: "EVIDENCE_REVISION_CHANGED", output, created_at_utc_ms: 1_791_000_001_000 } }]);
  // Decisions: proposed (derived effects, would supersede), rejected, accept conflict.
  const accepted = await h.profilesService.createDecision({ actorUserId: USER }, WS, { alpha_id: ALPHA_ID, decision: "PAUSE", rationale: "Wait for a matched w3.", refs: [],
    assessment_ids: [] });
  const acceptedResult = await h.profilesService.acceptDecision({ actorUserId: USER }, WS, accepted.record_id, { expected_profile_revision: null });
  const sessionScope = toolScope(sessionId);
  const agentProposal = await h.proposals.proposeDecision(sessionScope, { alpha_id: ALPHA_ID, decision: "ACCEPT_FOR_NEXT_TEST", rationale: "Test RSI 9 on w3 with matched fees.",
    refs: [runRef(RUN_B_W2)], assessment_ids: [assessment.record_id] });
  const proposed = (await h.profilesService.profile({ actorUserId: USER }, WS, ALPHA_ID, undefined)).body.decisions.find((row) => row.record_id === agentProposal.record_ids[0])!;
  out.push(["decision-proposed-pending", "06 agent: an AGENT proposal (C07 mapping): derived proposed_effects, would supersede the accepted decision on accept.",
    { aiNativeDecisionCreateV1: proposed }]);
  const toReject = await h.profilesService.createDecision({ actorUserId: USER }, WS, { alpha_id: ALPHA_ID, decision: "CONTINUE", rationale: "Keep the current window set.",
    refs: [runRef(RUN_B_W2)], assessment_ids: [] });
  const rejected = await h.profilesService.rejectDecision({ actorUserId: USER }, WS, toReject.record_id, { reason: "Edit the proposal instead.", idempotency_key: key() });
  out.push(["decision-rejected", "S7-4: a rejected proposal keeps its body, carries rejected, never a profile revision.", { aiNativeDecisionRejectV1: rejected }]);
  const conflict = await rejection(h.profilesService.acceptDecision({ actorUserId: USER }, WS, agentProposal.record_ids[0], { expected_profile_revision: null }));
  out.push(["decision-accept-conflict", "06 recover: the profile moved since the proposal was reviewed; 409 with the merge view.", {}, { status: 409, body: {
    error: { code: conflict.code, message: conflict.message }, request_id: "req-sample-0001",
    current_profile_revision: acceptedResult.profile_revision, merge_view: { accepted_since: [acceptedResult.decision] } } }]);
  // Lineage of a child: av 1.1.0 → child draft → av 1.2.0, MOTIVATED_BY_DECISION, registry lifecycle apart.
  const lh = harness();
  const lsession = await newSession(lh);
  await registeredLineage(lh, lsession);
  const motive = await lh.profilesService.createDecision({ actorUserId: USER }, WS, { alpha_id: ALPHA_ID, decision: "PAUSE", rationale: "Branch to a faster RSI.", refs: [],
    assessment_ids: [] });
  seedResearchRecords(lh);
  const child = await lh.draftsService.create({ actorUserId: USER, workspaceId: WS }, { origin: { kind: "REGISTERED_VERSION", alpha_version_id: AV_110 }, session_id: lsession,
    research_context: { decision_id: motive.record_id }, idempotency_key: key() });
  const edited = await lh.draftsService.saveRevision({ actorUserId: USER, workspaceId: WS }, child.draft.draft_id, { expected_head_revision_id: child.draft.head.revision_id,
    source_text: "def signal(bars):\n    return bars.close.pct_change(9) > 0\n", idempotency_key: key() });
  lh.registrations.add({ registration_id: newAiNativeId("reg"), alpha_id: ALPHA_ID, alpha_version_id: AV_120, source_digest: edited.receipt.revision.source_digest,
    draft_id: child.draft.draft_id, revision_id: edited.receipt.revision.revision_id });
  shareRelations(lh);
  out.push(["lineage-child", "06 registered: av 1.1.0 → child draft → av 1.2.0 with MOTIVATED_BY_DECISION; the registry lifecycle (supersedes) stays its own section.",
    { aiNativeResearchLineageGetV1: (await lh.lineage.read({ actorUserId: USER }, WS, ALPHA_ID)).body }]);
  // Profile with a retracted record and a strength.
  const ph = harness();
  ph.hub.runs.set(RUN_A_W1, available(REV_1));
  await ph.profilesService.createObservation({ actorUserId: USER }, WS, observationBody({ role: "STRENGTH" }));
  const wrong = await ph.profilesService.createObservation({ actorUserId: USER }, WS, observationBody({ value: null, assertion: "w1 looked noisy.", role: "LIMIT" }));
  await ph.profilesService.retractRecord({ actorUserId: USER }, WS, wrong.record_id, { reason: "Wrong window cited.", idempotency_key: key() });
  out.push(["profile-retracted-strength", "06 context: a STRENGTH backed by a checked value; a retracted LIMIT keeps its body for the user with retracted.",
    { aiNativeProfileGetV1: (await ph.profilesService.profile({ actorUserId: USER }, WS, ALPHA_ID, undefined)).body }]);
  const mismatch = await rejection(ph.profilesService.createObservation({ actorUserId: USER }, WS, observationBody({ value: present(RUN_A_W1, REV_1, "0.31") })));
  out.push(["finding-value-mismatch", "05 Save lesson: the value differs from the Evidence Hub at the cited revision; 422 with typed details, nothing saved.", {}, { status: 422, body: {
    error: { code: mismatch.code, message: mismatch.message }, request_id: "req-sample-0002", details: (mismatch as AiNativeError & { details: object }).details } }]);
  // B2's shapes (schemas owned by B1).
  const capsuleId = newAiNativeId("cap");
  const digest = (hex: string) => `sha256:${hex.repeat(64)}`;
  out.push(["capsule-export-receipt", "S7-7: a refs-only capsule prepared for the workspace; provider egress NONE.", { aiNativeCapsuleExportCreateV1: {
    schema_version: "ai_native.capsule_export.v1", capsule_id: capsuleId, manifest_digest: digest("1"), ref_count: 6, redacted_count: 2, target: "WORKSPACE_DOWNLOAD",
    egress: { provider_egress: "NONE" }, actor_user_id: USER, created_at_utc_ms: 1_791_000_002_000, replayed: false } }]);
  out.push(["capsule-manifest-redacted", "S7-8: the manifest names refs only; one retracted and one unreadable ref are redacted and counted.", { aiNativeCapsuleExportGetV1: {
    schema_version: "ai_native.capsule_manifest.v1", capsule_id: capsuleId, session_id: sessionId, alpha_id: ALPHA_ID,
    refs: [{ kind: "OBSERVATION", id: observation.record_id, state: "RECORDED", body_digest: digest("2") }, { kind: "ASSESSMENT", id: assessment.record_id, state: "RECORDED",
      body_digest: digest("3") }, { kind: "EXPERIMENT", id: xpt.experiment_id, state: null, body_digest: null }, { kind: "RUN", id: RUN_B_W2, state: null, body_digest: null },
    { kind: "RUN", id: RUN_B_W3, state: null, body_digest: null }, { kind: "ALPHA_VERSION", id: AV_110, state: null, body_digest: null }],
    source_refs: [{ ref: AV_110, digest: `sha256:${SOURCE_HEX}` }], protocol_kinds: ["FIXED_WINDOW_BATCH"],
    evidence_scope: [{ run_id: RUN_B_W2, lane: "HISTORICAL", revision: REV_1 }, { run_id: RUN_B_W3, lane: "HISTORICAL", revision: REV_1 }],
    plan_revisions: [{ plan_revision_id: ready.scope.plan_revision_id!, requested_spec_digests: ["d".repeat(64)] }], limit_codes: ["FIXED_WINDOWS_NO_FOLD_OR_OOS_CLAIM", "CONFOUNDED_PAIR"],
    exposure_policy_counts: { exposed: 3, requires_review: 1 }, redactions: { count: 2, by_reason: { NOT_READABLE: 1, RETRACTED: 1, OTHER_WORKSPACE: 0, LIMIT_EXCEEDED: 0 } },
    manifest_digest: digest("1"), created_at_utc_ms: 1_791_000_002_000 } }]);
  const turn = () => newAiNativeId("trn");
  out.push(["compaction-page", "S7-9: one deterministic compaction checkpoint (ids only, never turn text) with its SUMMARY exposure closure.", { aiNativeCompactionListV1: {
    schema_version: "ai_native.compaction_page.v1", session_id: sessionId, items: [{ checkpoint_id: newAiNativeId("chk"), task_id: newAiNativeId("tsk"), turn_id: turn(),
      created_at_utc_ms: 1_791_000_003_000, covers: { from_turn_id: turn(), through_turn_id: turn(), turn_count: 12 }, previous_compaction_id: null,
      working_state: { pinned_refs: [{ ref_kind: "ALPHA", ref: ALPHA_ID }], experiment_ids: [xpt.experiment_id], plan_revision_ids: [ready.scope.plan_revision_id!], approval_ids: [],
        command_ids: [], records: [{ record_id: observation.record_id, kind: "OBSERVATION", state: null, review_status: "RECORDED", retracted: false }],
        tool_receipts: [{ tool_call_id: "tc_memory01", operation_id: "researchEvidenceHubGetV1", ref: RUN_B_W2 }] },
      exposure_closure: { exposure_count: 4, policy: "EXPOSURE_REQUIRES_REVIEW", truncated: false }, digest: digest("4") }],
    as_of_utc_ms: 1_791_000_003_100, complete: true, continuation: null, etag: "\"an-compactions-sample\"" } }]);
  const counters = { ordinary_input_tokens: 1_200, cache_read_input_tokens: null, cache_write_input_tokens: null, input_total_tokens: null, output_tokens: 310 };
  out.push(["usage-with-context", "S7 usage: an attempt with its compiled context facts (estimates); unknown cache counters stay null, never 0.", { aiNativeUsageGetV1: {
    schema_version: "ai_native.usage_summary.v1", session_id: sessionId, availability: "PARTIAL", counters, tasks: [{ task_id: receipt.task_id, availability: "PARTIAL", counters,
      attempts: [{ attempt_id: newAiNativeId("att"), turn_id: receipt.turn_id, availability: "PARTIAL", final: true, receipts: 1, counters, context: {
        instruction_pack_ref: "core-policy:0.2.0", skill_refs: ["skill:readout_reviewer", "skill:evidence_diagnostician", "skill:comparison_analyst"], runtime_pack_ref: null,
        tool_subset_ref: "tool_catalog:REVIEW:0123456789abcdef", prefix_fingerprint: digest("5"), prefix_change: "FIRST_ATTEMPT", cache_policy_ref: "cache_policy:normal_workflow",
        reuse_intent: "NORMAL_WORKFLOW_ONLY", compaction_checkpoint_id: null, token_estimate_total: 2_400, estimate: true } }] }],
    as_of_utc_ms: 1_791_000_004_000 } }]);
  return out;
}
