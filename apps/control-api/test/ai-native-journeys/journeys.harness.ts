/**
 * S11-C3 (A: §10.2, CA-12, CA-23, CA-24) · journeys A / B / C, one runner,
 * one report row per step: PASS / FAIL / BLOCKED with the reason.
 *
 * - A, no alpha and no model: data (FIXTURE bars, labelled) → analysis on
 *   the real Python worker → artifact + code receipt → draft from the
 *   analysis (ANALYSIS origin) → reload; no registry, experiment or run side
 *   effect. Runs end to end in process.
 * - B, manual QuantBT: source / pins (in process), then native gates,
 *   Register DRAFT, plan / approval, canonical run, progress / evidence,
 *   readout, child. A step that needs the live cell runs only when every
 *   prerequisite it names is READY in the dev-cell smoke report AND a cell
 *   caller is supplied; otherwise it is BLOCKED (class Q_ACCESS) with the
 *   exact smoke ids and verdicts. Nothing is ever fabricated: there is no
 *   scripted run in journey B.
 * - C, the same workflow through the S8 ScriptedBridge test adapter and the
 *   real gateway: a tool call into the real analysis service, a user
 *   question answered (never an approval), reconnect by `after_seq` and
 *   ETag, an agent DRAFT plan through `experiments.prepare`; approval /
 *   canonical run and review / decision are BLOCKED like B.
 *
 * Labels: `PASS · fixture` when a FIXTURE source fed the step (journey A
 * data), `PASS · test adapter` when scripted model events drove it; the
 * services, the gateway, the stores and the HTTP routes are real.
 *
 * S11-K2 (A: 10.5): journey C adds a source-proposal step (C4P, a scripted
 * `draft.propose_change` in Build mode) and a RAG retrieval step (C4R, a
 * scripted `research.search_lexical` over the labelled FIXTURE lexical
 * source); C5 / C6 split into the in-process fixture half (C5F: the person
 * compiles and approves a plan on the agent's experiment, one command on the
 * S6 scripted run authority; C6F: the review request route opens a REVIEW
 * task whose scripted `reviews.submit` carries a decision proposal, the
 * review READY) and the live half (C5 / C6), which stays BLOCKED Q_ACCESS.
 * The fixture halves are never presented as a canonical run or a QuantBT
 * result.
 *
 * S11-G1 (F15-21): `database` runs the same steps on the PostgreSQL
 * repositories (lane IN_PROCESS_TEST_DB, a fresh workspace per run); the
 * facts a step checks are read through `cell.persisted` (memory state or
 * SQL), so no check reads an empty memory store on that lane.
 */

import { randomBytes } from "node:crypto"; // S11-G1
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import type { Pool } from "pg"; // S11-G1

import { DEFAULT_ANALYSIS_BUDGET } from "../../src/ai-native/analysis/analysis.service";
import { loadBridgeFixture, ScriptedBridge, type TranscriptItem } from "../ai-native-bridge-conformance.harness";
import { bootCell, CELL_TEMPLATE_ID, cellActor, type Cell, type CellActor } from "./cell";
import { CELL_ALPHA } from "./cell"; // S11-K2 (A: 10.5)
import type { SmokeReport } from "./dev-cell-smoke.mjs";

export const JOURNEYS_SCHEMA = "ai_native.journeys_report.v1" as const;
export type StepVerdict = "PASS" | "FAIL" | "BLOCKED";

export interface StepEvidence {
  route: string;
  status: number;
}

export interface StepResult {
  journey: "A" | "B" | "C";
  id: string;
  title: string;
  verdict: StepVerdict;
  label: string | null;
  blocked_class: "Q_ACCESS" | "DEPENDENCY" | null;
  reason: string | null;
  requires: string[];
  blocked_by: Array<{ id: string; verdict: string; reason_code: string | null }>;
  evidence: StepEvidence[];
}

export interface JourneysReport {
  schema_version: typeof JOURNEYS_SCHEMA;
  lane: "IN_PROCESS_MEMORY" | "IN_PROCESS_TEST_DB"; // S11-G1: IN_PROCESS_TEST_DB = the repositories on a disposable PostgreSQL database
  smoke: { mode: string; verdict: string; summary: Record<string, number> };
  doubles: string[];
  steps: StepResult[];
  summary: Record<"A" | "B" | "C", Record<StepVerdict, number>>;
  /* S11-E1 (C3 leftover): the context v1 variant (the planner composed); absent on the S11-C3 run. */
  variant?: "CONTEXT_V1";
  /** S11-E1: what the v1 planner compiled for the variant's attempts (task kinds of v1 plans, sorted). */
  context_v1?: { attempts: number; v1_plans: number; task_kinds: string[] };
  /* S11-G1: the workspace this run wrote on the IN_PROCESS_TEST_DB lane (for SQL cross-checks); absent on the memory lane. */
  test_db?: { workspace_id: string };
}

/** The caller a live cell would supply (same shape as the in-process `cell.call`). */
export type CellCall = (method: "GET" | "POST" | "PATCH", path: string, body?: unknown, etag?: string | null)
  => Promise<{ status: number; body: string; json: <T = Record<string, unknown>>() => T }>;

interface StepOutcome {
  verdict: "PASS" | "FAIL";
  label?: string;
  reason?: string;
}

interface StepDefinition {
  journey: "A" | "B" | "C";
  id: string;
  title: string;
  /** Smoke prerequisite ids a live-cell step needs; empty = runs in process. */
  live?: string[];
  after?: string[];
  run: (ctx: JourneyContext, evidence: StepEvidence[]) => Promise<StepOutcome>;
}

interface JourneyContext {
  cell: Cell;
  actor: CellActor;
  cellCall: CellCall | null;
  facts: Record<string, string>;
  queue: TranscriptItem[][];
  /* S11-E1 (C3 leftover): the v1 variant sends its analysis / experiment steps with their user actions (BR-94). */
  contextV1?: boolean;
}

let keySeq = 0;
const key = (kind: string) => `c3j-${kind}-${String(++keySeq).padStart(6, "0")}`;
const RANGE = { start_inclusive_utc_ms: Date.UTC(2024, 1, 20), end_exclusive_utc_ms: Date.UTC(2024, 1, 24) };

class StepFailure extends Error {}
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new StepFailure(message);
}

async function http(ctx: JourneyContext, evidence: StepEvidence[], method: "GET" | "POST" | "PATCH", path: string, body?: unknown, etag?: string | null) {
  const response = await ctx.cell.call(ctx.actor, method, path, body, etag);
  evidence.push({ route: `${method} ${path.split("?")[0]}`, status: response.status });
  return response;
}

async function live(ctx: JourneyContext, evidence: StepEvidence[], method: "GET" | "POST" | "PATCH", path: string, body?: unknown) {
  if (!ctx.cellCall) throw new StepFailure("no cell caller supplied");
  const response = await ctx.cellCall(method, path, body);
  evidence.push({ route: `${method} ${path.split("?")[0]}`, status: response.status });
  return response;
}

async function openSession(ctx: JourneyContext, evidence: StepEvidence[], mode: "ASK" | "BUILD" = "ASK"): Promise<string> {
  const created = await http(ctx, evidence, "POST", "/sessions", { workspace_id: ctx.actor.workspaceId, mode, idempotency_key: key("session") });
  check(created.status === 201, `session create answered ${created.status}`);
  const sessionId = created.json<{ session: { session_id: string } }>().session.session_id;
  ctx.cell.registerSession(sessionId, ctx.actor);
  return sessionId;
}

async function bindFixture(ctx: JourneyContext, evidence: StepEvidence[]): Promise<string> {
  const bound = await http(ctx, evidence, "POST", "/market-context/resolve", { source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h", range: RANGE, idempotency_key: key("bind") });
  check(bound.status === 201 || bound.status === 200, `market context answered ${bound.status}`);
  const body = bound.json<{ binding_ref: string; source_kind: string }>();
  check(body.source_kind === "FIXTURE", "the binding is not the labelled FIXTURE source");
  return body.binding_ref;
}

async function contextRevision(ctx: JourneyContext, evidence: StepEvidence[], sessionId: string): Promise<number> {
  const snapshot = await http(ctx, evidence, "GET", `/sessions/${sessionId}/snapshot`);
  check(snapshot.status === 200, `snapshot answered ${snapshot.status}`);
  return snapshot.json<{ context: { revision: number } }>().context.revision;
}

async function pin(ctx: JourneyContext, evidence: StepEvidence[], sessionId: string, refs: Array<{ ref_kind: string; ref: string }>): Promise<number> {
  const revision = await contextRevision(ctx, evidence, sessionId);
  const patched = await http(ctx, evidence, "PATCH", `/sessions/${sessionId}/context`, { expected_revision: revision, pin: refs });
  check(patched.status === 200, `context patch answered ${patched.status} ${patched.body.slice(0, 160)}`);
  // S11-G1: memory lane only; the repositories read the pins from the session context row the PATCH wrote.
  if (ctx.cell.storeFamily === "MEMORY") ctx.cell.analysisStore.addSession({ session_id: sessionId, workspace_id: ctx.actor.workspaceId, owner_user_id: ctx.actor.userId, pinned_refs: refs as never });
  return contextRevision(ctx, evidence, sessionId);
}

async function activity(ctx: JourneyContext, evidence: StepEvidence[], sessionId: string, after = 0) {
  const page = await http(ctx, evidence, "GET", `/sessions/${sessionId}/activity?after_seq=${after}&limit=200`);
  check(page.status === 200, `activity answered ${page.status}`);
  return page.json<{ items: Array<{ sequence: number; type: string; payload: Record<string, unknown> }> }>().items;
}

async function send(ctx: JourneyContext, evidence: StepEvidence[], sessionId: string, text: string, actionId?: string, mode: "ASK" | "BUILD" = "ASK" /* S11-K2 */) {
  const revision = await contextRevision(ctx, evidence, sessionId);
  const sent = await http(ctx, evidence, "POST", `/sessions/${sessionId}/messages`, { client_message_id: key("msg"), idempotency_key: key("send"), text, mode,
    context_revision: revision, ...(actionId ? { action_id: actionId } : {}) });
  check(sent.status === 202 || sent.status === 200, `send answered ${sent.status} ${sent.body.slice(0, 200)}`);
  await ctx.cell.worker.drain();
}

/** A scripted tool turn: the read-evidence transcript with the tool name and arguments replaced (the S3 `agentRun` pattern). */
function toolScript(name: string, args: Record<string, unknown>): TranscriptItem[] {
  return loadBridgeFixture("transcript_read_evidence").map((item) => item.type === "tool.call.completed"
    ? { ...item, payload: { ...(item.payload as Record<string, unknown>), name, arguments: args } } : item);
}

const DOUBLES = [
  "identity: AuthService / WorkspacesRepository double behind the real SessionGuard (Portal login needs an Access JWKS listener)",
  "model events: S8 ScriptedBridge test adapter (journey C only)",
  "market data: FIXTURE bars `fixture-600 · seed 20261008` behind FEATURE_AI_NATIVE_FIXTURE_EVIDENCE (journeys A and C data)",
  "no run authority is called in journeys A / B / C; journey B live steps need the dev cell",
  // S11-K2 (A: 10.5): the fixture halves of journey C.
  "journey C fixture half C5F: the S6 scripted run authority (BatchScriptedRunAuthority) admits the person's approved command; never QuantBT, never a canonical run",
  "journey C fixture half C6F: the review readiness read is ReviewReadyFixtureEvidence (the FIXTURE hub with readiness COMPLETE; no metric changed); model events are the S8 test adapter",
  "journey C retrieval C4R: the FIXTURE lexical source (research lineage / compare fixtures) behind an in-process lexical index store",
];
/** S11-G1: appended to DOUBLES on the IN_PROCESS_TEST_DB lane (not a double: the stores are the real repositories). */
const TEST_DB_NOTE = "stores: the PostgreSQL repositories (session, analysis, drafts, experiments, profile, context) on a disposable test database, every migration applied";

// ================================================================== journey A

const JOURNEY_A: StepDefinition[] = [
  { journey: "A", id: "A1", title: "data: bind a market context (FIXTURE bars) in a fresh session", run: async (ctx, evidence) => {
    ctx.facts.a_session = await openSession(ctx, evidence);
    ctx.facts.a_binding = await bindFixture(ctx, evidence);
    return { verdict: "PASS", label: "PASS · fixture", reason: "FIXTURE bars (dev only); a VENUE / DATASET binding needs venue egress or a dataset read on a cell" };
  } },
  { journey: "A", id: "A2", title: "analysis: EPISODES on the real Python worker (LocalSubprocessRunner)", after: ["A1"], run: async (ctx, evidence) => {
    const spec = { question: "Full-body candles and what follows within 4 bars", kind: "EPISODES", definition_version: "episodes.v1",
      inputs: { binding_ref: ctx.facts.a_binding, cursor_from: null, max_bars: null, series: {}, scalars: {} }, budget: DEFAULT_ANALYSIS_BUDGET, seed: null,
      cutoff_utc_ms: null, labels_allowed: true, parameters: { predicate: { feature: "body_ratio", op: ">", value: "0.8" }, overlap_policy: "NON_OVERLAPPING_FIRST_WINS", horizon_bars: 4 } };
    const queued = await http(ctx, evidence, "POST", "/analyses", { session_id: ctx.facts.a_session, spec, idempotency_key: key("analysis") });
    check(queued.status === 202, `analysis create answered ${queued.status} ${queued.body.slice(0, 200)}`);
    ctx.facts.a_analysis = queued.json<{ analysis_id: string }>().analysis_id;
    await ctx.cell.outbox.flush();
    await (ctx.cell.transport as { whenIdle?: () => Promise<void> }).whenIdle?.();
    const read = await http(ctx, evidence, "GET", `/analyses/${ctx.facts.a_analysis}`);
    const view = read.json<{ status: string; attempts: Array<{ runner: string; status: string }> }>();
    check(read.status === 200 && view.status === "SUCCEEDED", `analysis ended ${view.status}`);
    check(view.attempts[0]?.runner === "WORKER", "the attempt did not run on the worker");
    return { verdict: "PASS" };
  } },
  { journey: "A", id: "A3", title: "artifact + receipt: READY artifact manifests with digests, code digest, ETag 304 on re-read", after: ["A2"], run: async (ctx, evidence) => {
    const read = await http(ctx, evidence, "GET", `/analyses/${ctx.facts.a_analysis}`);
    const view = read.json<{ artifacts: Array<{ state: string; digest: string | null; rows_count: number }>; code: { digest: string } }>();
    check(view.artifacts.length > 0, "no artifact");
    for (const artifact of view.artifacts) check(artifact.state === "READY" && /^sha256:[0-9a-f]{64}$/.test(artifact.digest ?? ""), "an artifact is not READY with a digest");
    check(/^sha256:[0-9a-f]{64}$/.test(view.code.digest), "no code digest");
    const again = await http(ctx, evidence, "GET", `/analyses/${ctx.facts.a_analysis}`, undefined, String(read.headers.etag));
    check(again.status === 304, `re-read with the ETag answered ${again.status}`);
    return { verdict: "PASS" };
  } },
  { journey: "A", id: "A4", title: "draft from the analysis: origin ANALYSIS (BR-115), scaffold cites the definition, no contract", after: ["A3"], run: async (ctx, evidence) => {
    const created = await http(ctx, evidence, "POST", "/drafts", { origin: { kind: "ANALYSIS", analysis_id: ctx.facts.a_analysis, attempt_ordinal: 1 },
      session_id: ctx.facts.a_session, idempotency_key: key("draft") });
    check(created.status === 201, `draft create answered ${created.status} ${created.body.slice(0, 200)}`);
    const draft = created.json<{ draft_id: string; origin: { kind: string; analysis_id: string }; head: { revision_id: string } }>();
    check(draft.origin.kind === "ANALYSIS" && draft.origin.analysis_id === ctx.facts.a_analysis, "origin is not the analysis");
    ctx.facts.a_draft = draft.draft_id;
    ctx.facts.a_revision = draft.head.revision_id;
    return { verdict: "PASS" };
  } },
  { journey: "A", id: "A5", title: "reload: the draft and its revision read back the same; no registry, experiment or run side effect", after: ["A4"], run: async (ctx, evidence) => {
    const draft = await http(ctx, evidence, "GET", `/drafts/${ctx.facts.a_draft}`);
    check(draft.status === 200, `draft read answered ${draft.status}`);
    check(draft.json<{ origin: { kind: string } }>().origin.kind === "ANALYSIS", "origin lost on reload");
    const revision = await http(ctx, evidence, "GET", `/drafts/${ctx.facts.a_draft}/revisions/${ctx.facts.a_revision}`);
    check(revision.status === 200, `revision read answered ${revision.status}`);
    const text = revision.json<{ source_text: string }>().source_text;
    check(text.includes("# code digest: sha256:") && !/ALPHA_CONTRACT\s*=/.test(text), "the scaffold is not the cited, contract-free source");
    const experiments = await ctx.cell.persisted.experimentCounts(ctx.actor.workspaceId); // S11-G1: memory state or SQL
    check(experiments.experiments === 0 && experiments.commands === 0, "an experiment or a command was created");
    check(ctx.cell.authority.calls.length === 0, "the run authority was called");
    return { verdict: "PASS" };
  } },
];

// ================================================================== journey B

const B_COMMON = ["flag.FEATURE_AI_NATIVE", "service.control-api", "service.portal-postgres", "identity.ai_native_admin"];
const B_GATES = [...B_COMMON, "flag.FEATURE_AI_NATIVE_DRAFTS", "flag.FEATURE_AI_NATIVE_AUTHORING", "service.portal-api"];
const B_PLAN = [...B_GATES, "flag.FEATURE_AI_NATIVE_EXPERIMENTS", "flag.FEATURE_AI_NATIVE_DISPATCH", "flag.FEATURE_RESEARCH_IMPORTED_EXECUTION",
  "flag.FEATURE_RESEARCH_RUN_PRODUCER", "flag.FEATURE_RESEARCH_PROGRESS", "flag.FEATURE_RESEARCH_RETAINED_ARTIFACTS", "flag.FEATURE_RESEARCH_EVIDENCE",
  "flag.FEATURE_AI_NATIVE_FIXTURE_RUNS", "setting.INTERNAL_PRINCIPAL_SECRET", "binding.imported_alpha"];
const B_RUN = [...B_PLAN, "service.portal-nats", "service.portal-minio", "service.quant-worker-py"];
const B_READOUT = [...B_RUN, "flag.FEATURE_AI_NATIVE_READOUT", "flag.FEATURE_AI_NATIVE_REVIEWS"];
const B_CHILD = [...B_READOUT, "flag.FEATURE_AI_NATIVE_CONTEXT_V1", "flag.FEATURE_AI_NATIVE_BRANCHES"];

const JOURNEY_B: StepDefinition[] = [
  { journey: "B", id: "B1", title: "source / pins: a template draft and its declared pins (contract read, BR-60)", run: async (ctx, evidence) => {
    ctx.facts.b_session = await openSession(ctx, evidence, "BUILD");
    const created = await http(ctx, evidence, "POST", "/drafts", { origin: { kind: "TEMPLATE", template_id: CELL_TEMPLATE_ID }, session_id: ctx.facts.b_session, idempotency_key: key("draft") });
    check(created.status === 201, `draft create answered ${created.status} ${created.body.slice(0, 200)}`);
    const draft = created.json<{ draft_id: string; head: { revision_id: string; source_digest: string } }>();
    ctx.facts.b_draft = draft.draft_id;
    ctx.facts.b_revision = draft.head.revision_id;
    ctx.facts.b_digest = draft.head.source_digest;
    const contract = await http(ctx, evidence, "GET", `/drafts/${draft.draft_id}/revisions/${draft.head.revision_id}/contract`);
    check(contract.status === 200, `contract read answered ${contract.status}`);
    const body = contract.json<{ required_pins: string[]; parameters: unknown[] }>();
    check(Array.isArray(body.required_pins) && body.required_pins.length > 0, "no declared pin");
    return { verdict: "PASS", reason: `${body.required_pins.length} declared pins; values come from the person (no default invented)` };
  } },
  { journey: "B", id: "B2", title: "native gates: Check candidate through the upstream analyser (parse + gates)", live: B_GATES, after: ["B1"], run: async (ctx, evidence) => {
    const created = await live(ctx, evidence, "POST", "/authoring/validations", { draft_id: ctx.facts.b_draft, revision_id: ctx.facts.b_revision,
      expected_source_digest: ctx.facts.b_digest, session_id: ctx.facts.b_session, idempotency_key: key("validate") });
    check(created.status === 201 || created.status === 200, `validation answered ${created.status}`);
    const body = created.json<{ validation_id?: string; upstream_gates?: { all_pass?: boolean } }>();
    check(typeof body.validation_id === "string" && body.upstream_gates?.all_pass === true, "the upstream gates did not all pass");
    ctx.facts.b_validation = body.validation_id;
    return { verdict: "PASS" };
  } },
  { journey: "B", id: "B3", title: "Register DRAFT before evidence (CA-11)", live: B_GATES, after: ["B2"], run: async (ctx, evidence) => {
    const created = await live(ctx, evidence, "POST", "/authoring/registrations", { validation_id: ctx.facts.b_validation, acknowledged_source_digest: ctx.facts.b_digest,
      idempotency_key: key("register") });
    check(created.status === 201 || created.status === 200, `registration answered ${created.status}`);
    const body = created.json<{ upstream?: { alpha_id?: string; alpha_version_id?: string; state?: string } }>();
    check(typeof body.upstream?.alpha_version_id === "string", "no registered AlphaVersion");
    ctx.facts.b_alpha = String(body.upstream?.alpha_id);
    ctx.facts.b_version = String(body.upstream?.alpha_version_id);
    return { verdict: "PASS" };
  } },
  { journey: "B", id: "B4", title: "plan / approval: compile READY_TO_APPROVE on the person's session, one approval of the exact revision", live: B_PLAN, after: ["B3"], run: async () => {
    // Needs the person's windows, data and pins on the cell; the executor stays a typed refusal until a cell run is commissioned (never a scripted plan).
    return { verdict: "FAIL", reason: "LIVE_EXECUTOR_NEEDS_CELL_INPUTS: windows / dataset / pins of the cell's registered version are chosen on the cell" };
  } },
  { journey: "B", id: "B5", title: "canonical run: the command ADMITTED with a verified run link (CA-12)", live: B_RUN, after: ["B4"], run: async (ctx, evidence) => {
    const read = await live(ctx, evidence, "GET", `/commands/${ctx.facts.b_command}`);
    const body = read.json<{ state?: string; run_id?: string | null; link_verified?: boolean }>();
    check(read.status === 200 && body.state === "ADMITTED" && body.link_verified === true, "no verified canonical run");
    return { verdict: "PASS" };
  } },
  { journey: "B", id: "B6", title: "progress / evidence on the right lane and revision", live: B_RUN, after: ["B5"], run: async () => ({ verdict: "FAIL", reason: "LIVE_EXECUTOR_NEEDS_CELL_RUN" }) },
  { journey: "B", id: "B7", title: "readout with sources (receipts, lanes, revisions)", live: B_READOUT, after: ["B6"], run: async () => ({ verdict: "FAIL", reason: "LIVE_EXECUTOR_NEEDS_CELL_RUN" }) },
  { journey: "B", id: "B8", title: "child / decision: a branch of the settled turn or a decision record", live: B_CHILD, after: ["B7"], run: async () => ({ verdict: "FAIL", reason: "LIVE_EXECUTOR_NEEDS_CELL_RUN" }) },
];

// ================================================================== journey C · S11-K2 (A: 10.5)

const K2_INTERVAL = (start: string, end: string) => ({ start, end_exclusive: end });

const JOURNEY_C_K2_BEFORE_C5: StepDefinition[] = [
  { journey: "C", id: "C4P", title: "source proposal: scripted draft.propose_change (Build) on the pinned draft → PROPOSAL card by the AGENT; the draft head is unchanged", after: ["C4"],
    run: async (ctx, evidence) => {
      const approvals = await ctx.cell.persisted.approvalsDigest(ctx.actor.workspaceId);
      ctx.queue.push(toolScript("draft.propose_change", { draft_id: ctx.facts.c_draft, base_revision_id: ctx.facts.c_revision,
        edits: [{ start_line: 1, end_line: 1, replacement: "# proposed in journey C: the fast / slow pair stays as written\n" }],
        summary: { title: "Annotate the first line", adds: ["comment"], keeps: ["entrypoint", "parameters"] } }));
      const before = await activity(ctx, evidence, ctx.facts.c_session);
      await send(ctx, evidence, ctx.facts.c_session, "Propose a note on the first line of this draft.", ctx.contextV1 ? "authoring.request" : undefined, "BUILD");
      const items = await activity(ctx, evidence, ctx.facts.c_session, before.at(-1)?.sequence ?? 0);
      const completed = items.find((item) => item.type === "tool.call.completed");
      check(completed?.payload.name === "draft.propose_change" && completed.payload.outcome === "SUCCEEDED",
        `tool outcome ${String(completed?.payload.outcome)} ${String(completed?.payload.failure_code ?? "")} ${String(completed?.payload.summary ?? "")}`);
      check((completed!.payload.card as { kind?: string } | undefined)?.kind === "PROPOSAL", "no PROPOSAL card");
      const draft = await http(ctx, evidence, "GET", `/drafts/${ctx.facts.c_draft}`);
      check(draft.status === 200 && draft.json<{ head: { revision_id: string } }>().head.revision_id === ctx.facts.c_revision, "the proposal moved the draft head");
      check((await ctx.cell.persisted.proposalAuthors(ctx.actor.workspaceId)).includes("AGENT"), "no AGENT proposal was persisted");
      check(await ctx.cell.persisted.approvalsDigest(ctx.actor.workspaceId) === approvals && ctx.cell.authority.calls.length === 0, "a proposal wrote an approval or called the run authority");
      return { verdict: "PASS", label: "PASS · test adapter", reason: "scripted model events; the proposal waits for the person (apply is a person's route)" };
    } },
  { journey: "C", id: "C4R", title: "RAG retrieval: scripted research.search_lexical → READ_RECEIPT (lexical_discovery) with hits from the FIXTURE lexical source", after: ["C4"],
    run: async (ctx, evidence) => {
      ctx.queue.push(toolScript("research.search_lexical", { query: "alpha-p19" }));
      const before = await activity(ctx, evidence, ctx.facts.c_session);
      await send(ctx, evidence, ctx.facts.c_session, "Which runs of this workspace name alpha-p19?");
      const items = await activity(ctx, evidence, ctx.facts.c_session, before.at(-1)?.sequence ?? 0);
      const completed = items.find((item) => item.type === "tool.call.completed");
      check(completed?.payload.name === "research.search_lexical" && completed.payload.outcome === "SUCCEEDED",
        `tool outcome ${String(completed?.payload.outcome)} ${String(completed?.payload.failure_code ?? "")}`);
      const card = completed!.payload.card as { kind?: string; group?: string; source_kind?: string } | undefined;
      check(card?.kind === "READ_RECEIPT" && card.group === "lexical_discovery" && card.source_kind === "FIXTURE", "no lexical READ_RECEIPT from the FIXTURE source");
      return { verdict: "PASS", label: "PASS · fixture", reason: "FIXTURE lexical source (research lineage / compare fixtures); scripted model events; gateway and executor real" };
    } },
  { journey: "C", id: "C5F", title: "fixture half of C5: the person compiles and approves a plan on the agent's experiment → one command ADMITTED on the scripted run authority", after: ["C4"],
    run: async (ctx, evidence) => {
      const source = { kind: "REGISTERED_ALPHA_VERSION", ...CELL_ALPHA, digest: `sha256:${"c".repeat(64)}` };
      const spec = { kind: "FIXED_WINDOW_BATCH", data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" }, random_seed: 7,
        configs: [{ config_key: "a", source, pins: { rsi_length: 14 }, label: "RSI 14" }],
        window_sets: [{ window_key: "w1", windows: { is: K2_INTERVAL("2026-06-01T00:00:00Z", "2026-06-08T00:00:00Z"), oos: K2_INTERVAL("2026-06-08T00:00:00Z", "2026-06-15T00:00:00Z"),
          holdout: K2_INTERVAL("2026-06-15T00:00:00Z", "2026-06-17T00:00:00Z") } }],
        baseline_config_key: "a", reuse: [], dispatch_order: null, derive_from: null };
      const compiled = await http(ctx, evidence, "POST", `/experiments/${ctx.facts.c_experiment}/plans`, { expected_head_plan_revision_id: ctx.facts.c_plan, spec, idempotency_key: key("plan") });
      check(compiled.status === 201, `plan compile answered ${compiled.status} ${compiled.body.slice(0, 200)}`);
      const plan = compiled.json<{ plan_revision_id: string; execution_manifest_digest: string; compilation_status: string; author?: string; nodes: Array<{ node_id: string; disposition: string }> }>();
      check(plan.compilation_status === "READY_TO_APPROVE", `the person's plan is ${plan.compilation_status}`);
      const approved = await http(ctx, evidence, "POST", `/experiments/${ctx.facts.c_experiment}/approvals`, { plan_revision_id: plan.plan_revision_id,
        execution_manifest_digest: plan.execution_manifest_digest, node_ids: plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id),
        consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, idempotency_key: key("approve") });
      check(approved.status === 202, `approval answered ${approved.status} ${approved.body.slice(0, 200)}`);
      const receipt = approved.json<{ command: { command_id: string; state: string; run_id: string | null } }>();
      check(receipt.command.state === "ADMITTED" && typeof receipt.command.run_id === "string", `the command is ${receipt.command.state}`);
      check(ctx.cell.authority.count("create") === 1, "the scripted authority was not asked exactly once");
      const plans = await ctx.cell.persisted.planRevisions(ctx.actor.workspaceId);
      check(plans.some((row) => row.author === "AGENT" && row.compilation_status === "DRAFT") && plans.some((row) => row.author === "USER"), "the AGENT draft and the person's plan are not both kept");
      ctx.facts.c_run = receipt.command.run_id!;
      ctx.facts.c_approvals = await ctx.cell.persisted.approvalsDigest(ctx.actor.workspaceId);
      return { verdict: "PASS", label: "PASS · fixture", reason: "S6 scripted run authority (test double); the canonical run and its gates are C5 on the dev cell" };
    } },
];

const JOURNEY_C_K2_BEFORE_C6: StepDefinition[] = [
  { journey: "C", id: "C6F", title: "fixture half of C6: review request → REVIEW task → scripted reviews.submit with a decision proposal → review READY; nothing approved or run", after: ["C5F"],
    run: async (ctx, evidence) => {
      ctx.queue.push(toolScript("reviews.submit", { alpha_id: CELL_ALPHA.alpha_id, observations: [], assessment: null,
        keep: [{ text: "the run of the approved plan is the one reviewed", refs: [] }], limits: [], next_test: null,
        decision: { decision: "DEPRIORITIZE", rationale: "the fixture evidence carries no metric to support a stronger call", refs: [] } }));
      const requested = await http(ctx, evidence, "POST", "/reviews", { session_id: ctx.facts.c_session, scope: { experiment_id: ctx.facts.c_experiment, run_ids: [ctx.facts.c_run] },
        idempotency_key: key("review") });
      check(requested.status === 202, `review request answered ${requested.status} ${requested.body.slice(0, 200)}`);
      const receipt = requested.json<{ review_id: string; task_id: string; quantbt_runs_created: number }>();
      check(receipt.quantbt_runs_created === 0, "the review claims a run");
      await ctx.cell.worker.drain();
      const items = await activity(ctx, evidence, ctx.facts.c_session);
      const submitted = items.filter((item) => item.type === "tool.call.completed" && item.payload.name === "reviews.submit").at(-1);
      check(submitted?.payload.outcome === "SUCCEEDED", `reviews.submit ${String(submitted?.payload.outcome)} ${String(submitted?.payload.failure_code ?? "")} ${String(submitted?.payload.summary ?? "")}`);
      check(/[1-9]\d* proposed record/.test(String(submitted!.payload.summary ?? "")), "the decision was not stored as a proposal");
      const detail = await http(ctx, evidence, "GET", `/reviews/${receipt.review_id}`);
      const body = detail.json<{ state: string; output: unknown }>();
      check(detail.status === 200 && body.state === "READY" && body.output !== null, `the review is ${body.state}`);
      const stored = await ctx.cell.persisted.reviewOutputs(ctx.actor.workspaceId);
      check(stored.some((row) => row.review_id === receipt.review_id && row.has_output), "the review output was not persisted");
      check(await ctx.cell.persisted.approvalsDigest(ctx.actor.workspaceId) === ctx.facts.c_approvals && ctx.cell.authority.count("create") === 1,
        "the review wrote an approval or asked for a run");
      return { verdict: "PASS", label: "PASS · fixture", reason: "readiness read ReviewReadyFixtureEvidence; scripted model events; the decision stays PROPOSED for the person" };
    } },
];

// ================================================================== journey C

const JOURNEY_C: StepDefinition[] = [
  { journey: "C", id: "C1", title: "chat → scripted tool call → real gateway → real analysis service (ANALYSIS_RECEIPT, origin AGENT)", run: async (ctx, evidence) => {
    ctx.facts.c_session = await openSession(ctx, evidence);
    ctx.facts.c_binding = await bindFixture(ctx, evidence);
    await pin(ctx, evidence, ctx.facts.c_session, [{ ref_kind: "MARKET", ref: ctx.facts.c_binding }]);
    ctx.queue.push(toolScript("market.find_episodes", { binding_ref: ctx.facts.c_binding, predicate: { feature: "body_ratio", op: ">", value: "0.8" }, horizon_bars: 4, labels_allowed: true }));
    await send(ctx, evidence, ctx.facts.c_session, "Find full-body candles and what follows.", ctx.contextV1 ? "analysis.request" : undefined); // S11-E1
    const items = await activity(ctx, evidence, ctx.facts.c_session);
    const completed = items.find((item) => item.type === "tool.call.completed");
    check(completed?.payload.outcome === "SUCCEEDED", `tool outcome ${String(completed?.payload.outcome)} ${String(completed?.payload.failure_code ?? "")}`);
    const card = completed!.payload.card as { kind?: string; analysis_id?: string } | undefined;
    check(card?.kind === "ANALYSIS_RECEIPT", "no ANALYSIS_RECEIPT card");
    const origin = await ctx.cell.persisted.analysisOrigin(ctx.actor.workspaceId, String(card!.analysis_id)); // S11-G1: memory state or SQL
    check(origin === "AGENT", "the analysis row is not origin AGENT");
    ctx.facts.c_after = String(items.at(-1)?.sequence ?? 0);
    return { verdict: "PASS", label: "PASS · test adapter", reason: "scripted model events; gateway, tool executor, analysis service and stores are real (FIXTURE bars)" };
  } },
  { journey: "C", id: "C2", title: "user question answered through the reply route: CONTEXT_ONLY, never an approval; the turn continues", after: ["C1"], run: async (ctx, evidence) => {
    const before = await ctx.cell.persisted.approvalsDigest(ctx.actor.workspaceId); // S11-G1: memory state or SQL
    ctx.queue.push(loadBridgeFixture("transcript_question_reply"));
    await send(ctx, evidence, ctx.facts.c_session, "Which delay should we check first?");
    const items = await activity(ctx, evidence, ctx.facts.c_session, Number(ctx.facts.c_after));
    const asked = items.find((item) => item.type === "interaction.requested");
    check(asked, "no interaction.requested");
    const interaction = asked.payload.interaction as { interaction_id: string; revision: number; effect?: string; questions: Array<{ id: string; options: Array<{ id: string }> }> };
    check(interaction.effect === undefined || interaction.effect === "CONTEXT_ONLY", "the question claims an effect");
    const question = interaction.questions[0]!;
    const replied = await http(ctx, evidence, "POST", `/interactions/${interaction.interaction_id}/reply`, { revision: interaction.revision,
      answers: [{ question_id: question.id, option_ids: [question.options[0]!.id], free_text: null }], skipped: false, idempotency_key: key("reply") });
    check(replied.status === 200 || replied.status === 202, `reply answered ${replied.status} ${replied.body.slice(0, 200)}`);
    await ctx.cell.worker.drain();
    const after = await activity(ctx, evidence, ctx.facts.c_session, Number(ctx.facts.c_after));
    check(after.some((item) => item.type === "turn.completed"), "the turn did not continue to completion");
    check(await ctx.cell.persisted.approvalsDigest(ctx.actor.workspaceId) === before, "an approval was written"); // S11-G1
    check(ctx.cell.authority.calls.length === 0, "the run authority was called");
    ctx.facts.c_mid = String(after.at(-1)?.sequence ?? 0);
    return { verdict: "PASS", label: "PASS · test adapter" };
  } },
  { journey: "C", id: "C3", title: "reconnect: activity after_seq returns exactly the tail; snapshot re-read with its ETag answers 304", after: ["C2"], run: async (ctx, evidence) => {
    const all = await activity(ctx, evidence, ctx.facts.c_session);
    const cut = Number(ctx.facts.c_after);
    const tail = await activity(ctx, evidence, ctx.facts.c_session, cut);
    check(JSON.stringify(tail) === JSON.stringify(all.filter((item) => item.sequence > cut)), "the after_seq page is not the exact tail");
    const sequences = all.map((item) => item.sequence);
    check(sequences.every((value, index) => index === 0 || value === sequences[index - 1]! + 1), "the event log has a gap");
    const snapshot = await http(ctx, evidence, "GET", `/sessions/${ctx.facts.c_session}/snapshot`);
    const again = await http(ctx, evidence, "GET", `/sessions/${ctx.facts.c_session}/snapshot`, undefined, String(snapshot.headers.etag));
    check(again.status === 304, `snapshot with its ETag answered ${again.status}`);
    return { verdict: "PASS" };
  } },
  { journey: "C", id: "C4", title: "agent DRAFT plan through experiments.prepare on a pinned workspace draft: DRAFT only, no approval, no command", after: ["C3"], run: async (ctx, evidence) => {
    const created = await http(ctx, evidence, "POST", "/drafts", { origin: { kind: "TEMPLATE", template_id: CELL_TEMPLATE_ID }, session_id: ctx.facts.c_session, idempotency_key: key("draft") });
    check(created.status === 201, `draft create answered ${created.status}`);
    const draft = created.json<{ draft_id: string; head: { revision_id: string } }>();
    ctx.facts.c_draft = draft.draft_id; // S11-K2 (A: 10.5)
    ctx.facts.c_revision = draft.head.revision_id; // S11-K2 (A: 10.5)
    await pin(ctx, evidence, ctx.facts.c_session, [{ ref_kind: "MARKET", ref: ctx.facts.c_binding }, { ref_kind: "DRAFT", ref: draft.draft_id }]);
    const interval = (start: string, end: string) => ({ start, end_exclusive: end });
    ctx.queue.push(toolScript("experiments.prepare", { question: "Does the fast / slow pair hold out of sample?", source: { draft_id: draft.draft_id, revision_id: draft.head.revision_id },
      data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" },
      windows: { is: interval("2026-06-01T00:00:00Z", "2026-06-08T00:00:00Z"), oos: interval("2026-06-08T00:00:00Z", "2026-06-15T00:00:00Z"),
        holdout: interval("2026-06-15T00:00:00Z", "2026-06-17T00:00:00Z") }, random_seed: 7 }));
    const before = await activity(ctx, evidence, ctx.facts.c_session);
    await send(ctx, evidence, ctx.facts.c_session, "Prepare a probe of this draft.", ctx.contextV1 ? "experiment.request" : undefined); // S11-E1
    const items = await activity(ctx, evidence, ctx.facts.c_session, before.at(-1)?.sequence ?? 0);
    const completed = items.find((item) => item.type === "tool.call.completed");
    check(completed?.payload.outcome === "SUCCEEDED", `tool outcome ${String(completed?.payload.outcome)} ${String(completed?.payload.failure_code ?? "")} ${String(completed?.payload.summary ?? "")}`);
    check((completed!.payload.card as { kind?: string } | undefined)?.kind === "EXPERIMENT_PLAN", "no EXPERIMENT_PLAN card");
    const planCard = completed!.payload.card as { experiment_id?: string; plan_revision_id?: string }; // S11-K2 (A: 10.5)
    ctx.facts.c_experiment = String(planCard.experiment_id); // S11-K2 (A: 10.5)
    ctx.facts.c_plan = String(planCard.plan_revision_id); // S11-K2 (A: 10.5)
    // S11-G1: memory state or SQL (same predicates).
    const revisions = await ctx.cell.persisted.planRevisions(ctx.actor.workspaceId);
    check(revisions.length > 0 && revisions.every((plan) => plan.compilation_status === "DRAFT" && plan.author === "AGENT"), "a plan is not an AGENT DRAFT");
    const approvals = JSON.parse(await ctx.cell.persisted.approvalsDigest(ctx.actor.workspaceId)) as unknown[];
    check(approvals.length === 0 && (await ctx.cell.persisted.experimentCounts(ctx.actor.workspaceId)).commands === 0, "an approval or a command exists");
    return { verdict: "PASS", label: "PASS · test adapter" };
  } },
  ...JOURNEY_C_K2_BEFORE_C5, // S11-K2 (A: 10.5): C4P source proposal, C4R retrieval, C5F fixture half
  { journey: "C", id: "C5", title: "the person approves the compiled plan → canonical run (same gates as B4 / B5)", live: B_RUN, after: ["C4"], run: async () =>
    ({ verdict: "FAIL", reason: "LIVE_EXECUTOR_NEEDS_CELL_RUN" }) },
  ...JOURNEY_C_K2_BEFORE_C6, // S11-K2 (A: 10.5): C6F fixture half
  { journey: "C", id: "C6", title: "review of the evidence → decision (same gates as B6 / B7)", live: B_READOUT, after: ["C5"], run: async () => ({ verdict: "FAIL", reason: "LIVE_EXECUTOR_NEEDS_CELL_RUN" }) },
];

export const JOURNEY_STEPS: readonly StepDefinition[] = [...JOURNEY_A, ...JOURNEY_B, ...JOURNEY_C];

export interface RunJourneysOptions {
  smoke: SmokeReport;
  /** A live cell's caller; absent in process, so every live step is BLOCKED (never fabricated). */
  cellCall?: CellCall | null;
  /** Restrict to some journeys (tests). */
  journeys?: Array<"A" | "B" | "C">;
  out?: string | null;
  /* S11-E1 (C3 leftover): boot the cell with the context v1 planner (journey C variant). */
  contextV1?: boolean;
  /* S11-G1 (F15-21): run on the PostgreSQL repositories of this pool (a disposable, migrated database); each run gets a fresh workspace. */
  database?: Pool;
}

/**
 * S11-K2 (A: 10.5): the flags of the journey C fixture halves, in this process only. The scripted authority answers as the REAL runtime
 * binding would, so the five research dependency flags are set (as the S11-C3 F9-04 boot does); the review route needs READOUT + REVIEWS.
 */
const K2_FLAGS: Record<string, string> = {
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
  FEATURE_RESEARCH_RETAINED_ARTIFACTS: "true", FEATURE_RESEARCH_EVIDENCE: "true", FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_REVIEWS: "true",
};

export async function runJourneys(options: RunJourneysOptions): Promise<JourneysReport> {
  // S11-G1: on the test DB a fresh actor + workspace per run (the memory lane gets a fresh cell per run instead).
  const runTag = options.database ? `g1_${randomBytes(4).toString("hex")}` : null;
  const actor = runTag ? cellActor(runTag, `ws_${runTag}`) : cellActor("c3_journey", "ws_c3_journeys");
  const queue: TranscriptItem[][] = [];
  const bridge = new ScriptedBridge(() => queue.shift() ?? loadBridgeFixture("transcript_plain_text"));
  const cell = await bootCell({ actors: [actor], bridge, runner: "LOCAL_SUBPROCESS", contextV1: options.contextV1 === true /* S11-E1 */, flags: K2_FLAGS /* S11-K2 */,
    ...(options.database ? { database: options.database } : {}) /* S11-G1 */ });
  const ctx: JourneyContext = { cell, actor, cellCall: options.cellCall ?? null, facts: {}, queue, contextV1: options.contextV1 === true };
  const verdictOf = new Map(options.smoke.prerequisites.map((item) => [item.id, item]));
  const steps: StepResult[] = [];
  const results = new Map<string, StepResult>();
  try {
    for (const step of JOURNEY_STEPS) {
      if (options.journeys && !options.journeys.includes(step.journey)) continue;
      const base: StepResult = { journey: step.journey, id: step.id, title: step.title, verdict: "BLOCKED", label: null, blocked_class: null, reason: null,
        requires: step.live ?? [], blocked_by: [], evidence: [] };
      const missing = (step.live ?? []).map((id) => verdictOf.get(id) ?? { id, verdict: "MISSING_SERVICE", reason_code: "NOT_IN_SMOKE_REPORT" })
        .filter((item) => item.verdict !== "READY").map((item) => ({ id: item.id, verdict: item.verdict, reason_code: item.reason_code ?? null }));
      const failedBefore = (step.after ?? []).filter((id) => results.get(id) && results.get(id)!.verdict !== "PASS");
      let result: StepResult;
      if (missing.length > 0) {
        result = { ...base, blocked_class: "Q_ACCESS", blocked_by: missing, reason: `BLOCKED_Q_ACCESS: ${missing.map((item) => `${item.id}=${item.verdict}`).join(", ")}` };
      } else if (failedBefore.length > 0) {
        result = { ...base, blocked_class: "DEPENDENCY", reason: `DEPENDS_ON ${failedBefore.join(", ")}` };
      } else if (step.live && !ctx.cellCall) {
        result = { ...base, blocked_class: "Q_ACCESS", reason: "BLOCKED_Q_ACCESS: CELL_CALL_NOT_SUPPLIED (every prerequisite READY, but this run has no cell caller)" };
      } else {
        try {
          const outcome = await step.run(ctx, base.evidence);
          result = { ...base, verdict: outcome.verdict, label: outcome.verdict === "PASS" ? outcome.label ?? "PASS" : null, reason: outcome.reason ?? null };
        } catch (error) {
          result = { ...base, verdict: "FAIL", reason: error instanceof Error ? error.message : String(error) };
        }
      }
      steps.push(result);
      results.set(step.id, result);
    }
  } finally {
    await cell.close();
  }
  // S11-E1 (C3 leftover): what the v1 planner compiled (a v1 plan carries its context ledger and instruction pack ref).
  const contextV1 = options.contextV1 === true ? await (async () => {
    const attempts = await cell.persisted.attemptPlans(actor.workspaceId); // S11-G1: memory state or SQL
    const v1 = attempts.map((plan) => plan as { context_ledger?: unknown; context?: { instruction_pack_ref?: unknown }; task_kind?: unknown } | null)
      .filter((plan) => plan !== null && plan.context_ledger !== undefined && typeof plan.context?.instruction_pack_ref === "string");
    return { attempts: attempts.length, v1_plans: v1.length, task_kinds: [...new Set(v1.map((plan) => String(plan!.task_kind)))].sort() };
  })() : null;
  const summary = Object.fromEntries((["A", "B", "C"] as const).map((journey) => [journey, Object.fromEntries((["PASS", "FAIL", "BLOCKED"] as const)
    .map((verdict) => [verdict, steps.filter((step) => step.journey === journey && step.verdict === verdict).length]))])) as JourneysReport["summary"];
  const report: JourneysReport = {
    schema_version: JOURNEYS_SCHEMA,
    lane: cell.storeFamily === "POSTGRES" ? "IN_PROCESS_TEST_DB" : "IN_PROCESS_MEMORY", // S11-G1
    smoke: { mode: options.smoke.mode, verdict: options.smoke.verdict, summary: options.smoke.summary },
    doubles: cell.storeFamily === "POSTGRES" ? [...DOUBLES, TEST_DB_NOTE] : DOUBLES, // S11-G1
    steps,
    summary,
    ...(contextV1 ? { variant: "CONTEXT_V1" as const, context_v1: contextV1 } : {}), // S11-E1
    ...(cell.storeFamily === "POSTGRES" ? { test_db: { workspace_id: actor.workspaceId } } : {}), // S11-G1
  };
  if (options.out) writeFileSync(resolve(options.out), `${JSON.stringify(report, null, 2)}\n`);
  return report;
}

/** One line per step for logs and the as-built note. */
export function formatJourneys(report: JourneysReport): string[] {
  return report.steps.map((step) => `${step.id} ${(step.label ?? step.verdict).padEnd(20)} ${step.title}${step.reason ? ` — ${step.reason}` : ""}`);
}

export function readJourneysReport(path: string): JourneysReport {
  return JSON.parse(readFileSync(path, "utf8")) as JourneysReport;
}
