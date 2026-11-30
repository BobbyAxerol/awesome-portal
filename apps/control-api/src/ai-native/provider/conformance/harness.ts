/**
 * S11-C2 · the conformance wiring (addendum A: §5.3, §5.5): the AI Native
 * services exactly as `ai-native.module.ts` binds them for the provider path,
 * on the in-memory stores, with whichever adapter the caller registers in the
 * `AI_NATIVE_PROVIDER_ADAPTER` slot (the test adapter by default, a real
 * bridge by configuration). Scripted events go through the validating
 * boundary, the real gateway, the real tool executor and services; nothing is
 * written except through them.
 *
 * Domain data stays honest: the evidence reader is the labelled FIXTURE
 * reader (`PASS · fixture`), the experiment compile facts come only from the
 * workspace drafts path (a registered AlphaVersion source is a typed refusal
 * here, never a fabricated QuantBT read), and no QuantBT run is ever
 * dispatched (dispatch off).
 *
 * The server lane runs the same scenarios through the PostgreSQL repositories
 * (`ai-native-s11-c2.db.spec.ts`); this wiring is the Mac lane and the smoke
 * runner's.
 *
 * S11-E1 (C2 leftover): the wiring is one function over a backend
 * (`conformanceHarnessWith`): the stores the services take, the identity of
 * the harness, membership seeding / revocation, and `view()`, the persisted
 * state the scenarios check (attempts, turns, tasks, checkpoints,
 * interactions, exposures, events, usage, bindings, invalidations, drafts,
 * proposals, experiments, plans, approvals, commands). The memory backend is
 * the default and keeps this lane byte for byte; the repository backend of
 * `ai-native-s11-e1.db.spec.ts` runs the whole scenario list on PostgreSQL.
 */

import type { AgentBridgePort } from "../../bridge/contract";
import { UnavailableBridge } from "../../bridge/port";
import { AiNativeClock } from "../../clock";
import type { ControlApiConfig } from "../../../config";
import { AiNativeContextMemoryStore } from "../../context/context.memory-store";
import { AiNativeContextPlanner } from "../../context/context-planner";
import { FixtureEvidenceReader, type AiNativeEvidenceReader } from "../../context/evidence-reader";
import { AiNativeDraftsMemoryStore } from "../../drafts/drafts.memory-store";
import { AiNativeDraftsService } from "../../drafts/drafts.service";
import { AI_NATIVE_DRAFT_TOOL_SERVICES } from "../../drafts/drafts.tools";
import { AiNativeProposalsService } from "../../drafts/proposals.service";
import { AiNativeDraftTemplates } from "../../drafts/templates";
import { AiNativeEventsFanout } from "../../events.fanout";
import { AiNativeExperimentCompileService } from "../../experiments/compile.service";
import { AiNativeExperimentsMemoryStore } from "../../experiments/experiments.memory-store";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../../experiments/experiments.service";
import { AI_NATIVE_EXPERIMENT_TOOL_SERVICES } from "../../experiments/experiments.tools";
import { AgentGateway } from "../../gateway/agent-gateway";
import { AiNativeToolExecutor } from "../../gateway/tools";
import { AiNativeTurnWorker } from "../../gateway/turn-worker";
import { AiNativeMessageService } from "../../message.service";
import { AiNativeProfileMemoryStore } from "../../profile/profile.memory-store";
import type { AiNativeContextRef, AiNativeEvent, AiNativeSessionMode } from "../../session.contract";
import { AiNativeMemoryStore } from "../../session.memory-store";
import { AiNativeSessionService } from "../../session.service";
import { providerBridge } from "../../ai-native.module";
import { AiNativeActorContextService } from "../actor-context";
import { AiNativeCapabilityService } from "../capability.service";
import type { AiNativeConnectionResolver } from "../capability.service"; // S11-K3 (CA-22)
import { AiNativeProviderGateway } from "../gateway-hooks";
import { AiNativeContextMaterializerService } from "../materialize/materializer.service";
import { AiNativeProviderAxisService } from "../provider.axis";
import { AiNativeProviderMemoryStore } from "../provider.memory-store";
import { AiNativeProviderService } from "../provider.service";
// S11-K2 (A: 5.9): the review path (memory tables, review requests, finding submissions, readout) for the positive reviews.submit branch.
import { AiNativeMemoryTablesMemoryStore } from "../../memory/memory.memory-store";
import { AiNativeEvidenceFindingCheck } from "../../memory/memory.ports";
import type { AiNativeMemoryStore as AiNativeMemoryTablesStore } from "../../memory/memory.store";
import { AI_NATIVE_MEMORY_TOOL_SERVICES } from "../../memory/memory.tools";
import { AiNativeMemoryProposalsService } from "../../memory/proposals.service";
import { AiNativeReadoutService } from "../../memory/readout.service";
import { AiNativeReviewsService } from "../../memory/reviews.service";

export const CONFORMANCE_WORKSPACE = "ws_conformance";
export const CONFORMANCE_ACTOR = { actorUserId: "usr_conformance_a" };

/** A deterministic clock (5 ms per read). */
export class ConformanceClock extends AiNativeClock {
  constructor(public t = 1_793_000_000_000) {
    super();
  }
  override now(): number {
    this.t += 5;
    return this.t;
  }
}

export interface ConformanceHarnessOptions {
  /** The adapter in the `AI_NATIVE_PROVIDER_ADAPTER` slot (null = none registered). */
  adapter: AgentBridgePort | null;
  /** FEATURE_AI_NATIVE_PROVIDER (default true; false = the S7 path with the adapter as the raw bridge). */
  provider?: boolean;
  /** AI_NATIVE_EGRESS_POLICY (default "": TEST_ADAPTER allowed, any real profile refused). */
  policy?: string;
  /** Extra config keys (flags of the scenario). */
  config?: Record<string, string | number>;
  /** Wire the context v1 planner (packs, task subsets, deterministic compaction) into the message service. */
  contextV1?: boolean;
  /** S11-K3 (CA-22): the connection resolver a live check binds (BR-103 slot); absent → "default", as the module without one. */
  resolver?: AiNativeConnectionResolver | null;
  /* S11-K2 (A: 5.9): the evidence reader of the review readiness read (default: the labelled FIXTURE reader). */
  evidence?: AiNativeEvidenceReader;
}

export type ConformanceHarness = ReturnType<typeof conformanceHarness>;

/** S11-E1 (C2 leftover): the persisted state a scenario checks, read through the backend (memory state or SQL). */
export interface ConformanceStateView {
  attempts: Record<string, { status: string; terminal_reason: string | null }>;
  turns: Record<string, { text: string | null }>;
  tasks: Record<string, { state: string; state_reason: string | null }>;
  checkpoints: Array<{ checkpoint_id: string; kind: string; attempt_id: string | null; tool_call_id: string | null; payload: unknown }>;
  interactions: Array<{ interaction_id: string; status: string; kind: string; revision: number; card: unknown }>;
  exposures: Array<{ session_id: string | null }>;
  events: Array<{ type: string; payload: Record<string, unknown> }>;
  usage: Array<{ attempt_id: string; usage_revision: number; availability: string; cache_read_input_tokens: number | null }>;
  /* A3-H (A3 §14.2): the block refs of each attempt's stored delivery plan (what the host compiled for the pull); absent on a backend that does not read it. */
  plan_block_refs?: Record<string, string[]>;
  bindings: Array<{ attempt_id: string }>;
  invalidations: Array<{ reason: string }>;
  draftRevisions: unknown[];
  proposals: unknown[];
  experiments: unknown[];
  planRevisions: unknown[];
  approvals: unknown[];
  commands: unknown[];
}

/** S11-E1: the stores the services of the provider path take (memory or repositories). */
export interface ConformanceStores {
  store: ConstructorParameters<typeof AiNativeSessionService>[0];
  drafts: ConstructorParameters<typeof AiNativeDraftsService>[0];
  experimentsStore: ConstructorParameters<typeof AiNativeExperimentsService>[0];
  providerStore: ConstructorParameters<typeof AiNativeActorContextService>[0] & ConstructorParameters<typeof AiNativeProviderService>[1];
  contextStore: ConstructorParameters<typeof AiNativeContextPlanner>[0] & ConstructorParameters<typeof AiNativeContextMaterializerService>[1];
  /* S11-K2 (A: 5.9): the memory tables of the review path (memory store or AiNativeMemoryRepository); absent → reviews are not wired (null). */
  memoryTables?: AiNativeMemoryTablesStore;
}

/** S11-E1: one harness's storage: its stores, its identity and the glue the scenarios need (seeding, revocation, the state view). */
export interface ConformanceBackend<S extends ConformanceStores = ConformanceStores> {
  stores: S;
  workspaceId: string;
  actor: { actorUserId: string };
  /** Membership of the actor (idempotent); awaited before the first write. */
  ready(): Promise<void>;
  /** Memory glue: the per-domain session facts the memory stores keep (the repositories read ai_native.sessions). */
  sessionCreated(facts: { session_id: string; workspace_id: string; owner_user_id: string }, refs: AiNativeContextRef[]): void;
  /** A world action: an administrator removes the actor from the workspace. */
  revokeMembership(): Promise<void> | void;
  view(): Promise<ConformanceStateView>;
}

/** A3-H (A3 §14.2): attempt id → the block refs of its stored `context_plan.plan` (an attempt without a plan lists none). */
export function planBlockRefs(rows: ReadonlyArray<{ attempt_id: string; context_plan: unknown }>): Record<string, string[]> {
  return Object.fromEntries(rows.map((row) => [row.attempt_id,
    ((row.context_plan as { plan?: { blocks?: Array<{ ref?: unknown }> } } | null | undefined)?.plan?.blocks ?? []).map((block) => String(block.ref))]));
}

/** The memory backend of the Mac lane and the smoke runner (the S11-C2 wiring). */
export function memoryConformanceBackend() {
  const store = new AiNativeMemoryStore();
  const drafts = new AiNativeDraftsMemoryStore();
  const experimentsStore = new AiNativeExperimentsMemoryStore();
  const profiles = new AiNativeProfileMemoryStore();
  for (const member of [store, drafts, experimentsStore, profiles]) member.addMember(CONFORMANCE_WORKSPACE, CONFORMANCE_ACTOR.actorUserId);
  const providerStore = new AiNativeProviderMemoryStore(store);
  const contextStore = new AiNativeContextMemoryStore(store, profiles, experimentsStore);
  const memoryTables = new AiNativeMemoryTablesMemoryStore(store, profiles, experimentsStore); // S11-K2 (A: 5.9)
  const stores = { store, drafts, experimentsStore, profiles, providerStore, contextStore, memoryTables };
  const backend: ConformanceBackend<typeof stores> = {
    stores,
    workspaceId: CONFORMANCE_WORKSPACE,
    actor: CONFORMANCE_ACTOR,
    ready: async () => undefined,
    sessionCreated: (facts, refs) => {
      drafts.addSession(facts);
      experimentsStore.addSession(facts);
      profiles.addSession({ ...facts, pinned_refs: refs });
    },
    revokeMembership: () => {
      for (const member of [store, drafts, experimentsStore, profiles]) member.removeMember(CONFORMANCE_WORKSPACE, CONFORMANCE_ACTOR.actorUserId);
    },
    view: async () => ({
      attempts: store.state.attempts, turns: store.state.turns, tasks: store.state.tasks, checkpoints: store.state.checkpoints,
      interactions: Object.values(store.state.interactions), exposures: store.state.exposures ?? [], events: store.state.events, usage: store.state.usage,
      bindings: providerStore.state.bindings, invalidations: providerStore.state.invalidations,
      draftRevisions: drafts.state.revisions, proposals: drafts.state.proposals,
      experiments: experimentsStore.state.experiments, planRevisions: experimentsStore.state.revisions, approvals: experimentsStore.state.approvals,
      commands: experimentsStore.state.commands,
      plan_block_refs: planBlockRefs(Object.entries(store.state.attempts).map(([attempt_id, row]) => ({ attempt_id, context_plan: (row as { context_plan?: unknown }).context_plan }))),
    }) as ConformanceStateView,
  };
  return backend;
}

const NOT_WIRED = (): never => {
  throw Object.assign(new Error("research reads are not wired in the conformance lane"), { name: "ResearchConformanceNotWired" });
};

/** The services wired as the module binds them for the provider path (memory stores, no Nest, no network). */
export function conformanceHarness(options: ConformanceHarnessOptions) {
  return conformanceHarnessWith(memoryConformanceBackend(), options);
}

/** S11-E1 (C2 leftover): the same wiring over any backend (memory, or the PostgreSQL repositories of the server lane). */
export function conformanceHarnessWith<S extends ConformanceStores>(backend: ConformanceBackend<S>, options: ConformanceHarnessOptions & { clock?: AiNativeClock }) {
  const { stores } = backend;
  const { store, drafts, experimentsStore, providerStore, contextStore } = stores;
  const clock = options.clock ?? new ConformanceClock();
  const fanout = new AiNativeEventsFanout();
  const providerOn = options.provider !== false;
  const config = {
    FEATURE_AI_NATIVE: "true",
    FEATURE_AI_NATIVE_PROVIDER: providerOn ? "true" : "false",
    FEATURE_AI_NATIVE_PROVIDER_ADAPTER: providerOn ? "true" : "false",
    FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "false",
    AI_NATIVE_EGRESS_POLICY: options.policy ?? "",
    AI_NATIVE_DEFAULT_MODEL_PROFILE: "",
    AI_NATIVE_CAPABILITY_TTL_MS: 60_000,
    AI_NATIVE_BRIDGE_CALL_TIMEOUT_MS: 15_000,
    FEATURE_AI_NATIVE_DRAFTS: "true",
    FEATURE_AI_NATIVE_EXPERIMENTS: "true",
    FEATURE_AI_NATIVE_DISPATCH: "false",
    FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
    FEATURE_RESEARCH_RUN_PRODUCER: "false",
    FEATURE_RESEARCH_IMPORTED_EXECUTION: "false",
    FEATURE_RESEARCH_PROGRESS: "false",
    AI_NATIVE_APPROVAL_TTL_MS: 1_800_000,
    AI_NATIVE_PROBE_ALLOWANCE: 3,
    AI_NATIVE_DISPATCH_TIMEOUT_MS: 30_000,
    AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
    ...options.config,
  } as unknown as ControlApiConfig;
  // The adapter slot: behind the validating boundary when the provider flag is on; the raw port (the S7 binding) when off.
  const bridge = providerOn ? providerBridge(config, options.adapter, new UnavailableBridge()) : (options.adapter ?? new UnavailableBridge());
  const actorContexts = new AiNativeActorContextService(providerStore);
  const capabilities = new AiNativeCapabilityService(bridge, actorContexts, clock, config, providerStore, options.resolver ?? null); // S11-K3: resolver slot
  const providerGateway = new AiNativeProviderGateway(capabilities, providerStore, clock);
  const draftsService = new AiNativeDraftsService(drafts, clock, config, new AiNativeDraftTemplates(), store, fanout);
  const proposals = new AiNativeProposalsService(drafts, clock, draftsService);
  const compile = new AiNativeExperimentCompileService(
    { loadRunAdapterEligibility: NOT_WIRED } as never, { atlas: NOT_WIRED } as never, { catalog: NOT_WIRED } as never, { requestedSpec: NOT_WIRED } as never,
    config, null, draftsService);
  const experiments = new AiNativeExperimentsService(experimentsStore, clock, config as unknown as ExperimentsConfig, compile, store, fanout);
  // S11-K2 (A: 5.9): the review path on the backend's memory tables; the evidence readiness reads the labelled FIXTURE reader.
  const memoryTables = stores.memoryTables ?? null;
  const findings = new AiNativeEvidenceFindingCheck(options.evidence ?? new FixtureEvidenceReader(), config, clock);
  const memoryProposals = memoryTables ? new AiNativeMemoryProposalsService(memoryTables, clock, findings, config) : null;
  const readouts = memoryTables ? new AiNativeReadoutService(memoryTables, clock, config) : null;
  const tools = new AiNativeToolExecutor(new FixtureEvidenceReader(), {
    get: <T>(token: symbol): T | null => {
      if (token === AI_NATIVE_DRAFT_TOOL_SERVICES) return { drafts: draftsService, proposals } as T;
      if (token === AI_NATIVE_EXPERIMENT_TOOL_SERVICES) return { experiments, sources: compile } as T;
      // S11-K2 (A: 5.9): profiles.read is not wired in this lane (its executor answers typed).
      if (token === AI_NATIVE_MEMORY_TOOL_SERVICES && memoryProposals && readouts) return { proposals: memoryProposals, readouts, profiles: { readForTool: NOT_WIRED } } as T;
      return null;
    },
  });
  const gateway = new AgentGateway(store, bridge, fanout, clock, tools, providerOn ? providerGateway : null, config);
  const worker = new AiNativeTurnWorker(store, gateway, clock, { FEATURE_AI_NATIVE: "false" });
  const axis = new AiNativeProviderAxisService(providerStore, capabilities);
  const sessions = new AiNativeSessionService(store, fanout, clock, undefined, null, null, null, null, null, null, providerOn ? axis : null);
  const planner = options.contextV1 ? new AiNativeContextPlanner(contextStore, config) : null;
  const messages = new AiNativeMessageService(store, fanout, clock, gateway, worker, config, null, planner);
  // S11-K2 (A: 5.9): review requests open a REVIEW task on the same worker; null when the backend has no memory tables.
  const reviews = memoryTables ? new AiNativeReviewsService(memoryTables, clock, findings, fanout, worker, config, planner) : null;
  const provider = new AiNativeProviderService(store, providerStore, capabilities, fanout, clock);
  const materializer = new AiNativeContextMaterializerService(actorContexts, contextStore, providerStore, capabilities);

  let n = 0;
  const key = (prefix: string) => `${prefix}-${String(++n).padStart(8, "0")}`;
  const actor = backend.actor;
  const workspace = backend.workspaceId;

  const createSession = async (mode: AiNativeSessionMode = "ASK", refs: AiNativeContextRef[] = []) => {
    await backend.ready();
    const created = (await sessions.create(actor, { workspace_id: workspace, mode, ...(refs.length > 0 ? { initial_context: { refs } } : {}),
      idempotency_key: key("create") }, workspace)).session;
    backend.sessionCreated({ session_id: created.session_id, workspace_id: workspace, owner_user_id: actor.actorUserId }, refs);
    return created;
  };
  const send = async (sessionId: string, text: string, mode: AiNativeSessionMode = "ASK") => {
    const snap = await sessions.snapshot(actor, sessionId, null);
    return messages.send(actor, sessionId, { client_message_id: key("msg"), idempotency_key: key("send"), text, mode, context_revision: snap.body.context.revision });
  };
  const activity = async (sessionId: string): Promise<AiNativeEvent[]> => (await sessions.activity(actor, sessionId, { after_seq: 0, limit: 200 })).body.items;
  const reply = async (optionIndex = 0) => {
    const waiting = (await backend.view()).interactions.find((row) => row.status === "AWAITING_USER");
    if (!waiting) return null;
    const question = (waiting.card as { questions: Array<{ id: string; options: Array<{ id: string }> }> }).questions[0];
    return messages.reply(actor, waiting.interaction_id, {
      revision: waiting.revision, answers: [{ question_id: question.id, option_ids: [question.options[optionIndex].id], free_text: null }], skipped: false,
      idempotency_key: key("reply"),
    });
  };
  /** A world action: an administrator removes the actor from the workspace (every store's membership). */
  const revokeMembership = () => backend.revokeMembership();
  /** S11-E1: the persisted state the scenarios check. */
  const view = () => backend.view();
  /** A blank workspace draft with one revision of `text` (the drafts service, actor scope). */
  const draft = async (text = "line_1 = 1\nline_2 = 2\n") => {
    await backend.ready();
    const created = (await draftsService.create({ actorUserId: actor.actorUserId, workspaceId: workspace }, { origin: { kind: "BLANK" }, idempotency_key: key("draft") })).draft;
    const saved = await draftsService.saveRevision({ actorUserId: actor.actorUserId, workspaceId: workspace }, created.draft_id,
      { expected_head_revision_id: created.head.revision_id, source_text: text, idempotency_key: key("rev") });
    return { draftId: created.draft_id, revisionId: saved.receipt.revision.revision_id };
  };

  return {
    ...stores, clock, fanout, config, bridge, actorContexts, capabilities, providerGateway, draftsService, proposals,
    experiments, tools, gateway, worker, axis, sessions, messages, provider, planner, materializer, key, actor, workspace,
    createSession, send, activity, reply, revokeMembership, draft, view,
    reviews, readouts, /* S11-K2 (A: 5.9) */
  };
}
