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
 */

import type { AgentBridgePort } from "../../bridge/contract";
import { UnavailableBridge } from "../../bridge/port";
import { AiNativeClock } from "../../clock";
import type { ControlApiConfig } from "../../../config";
import { AiNativeContextMemoryStore } from "../../context/context.memory-store";
import { AiNativeContextPlanner } from "../../context/context-planner";
import { FixtureEvidenceReader } from "../../context/evidence-reader";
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
import { AiNativeProviderGateway } from "../gateway-hooks";
import { AiNativeContextMaterializerService } from "../materialize/materializer.service";
import { AiNativeProviderAxisService } from "../provider.axis";
import { AiNativeProviderMemoryStore } from "../provider.memory-store";
import { AiNativeProviderService } from "../provider.service";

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
}

export type ConformanceHarness = ReturnType<typeof conformanceHarness>;

const NOT_WIRED = (): never => {
  throw Object.assign(new Error("research reads are not wired in the conformance lane"), { name: "ResearchConformanceNotWired" });
};

/** The services wired as the module binds them for the provider path (memory stores, no Nest, no network). */
export function conformanceHarness(options: ConformanceHarnessOptions) {
  const store = new AiNativeMemoryStore();
  const drafts = new AiNativeDraftsMemoryStore();
  const experimentsStore = new AiNativeExperimentsMemoryStore();
  const profiles = new AiNativeProfileMemoryStore();
  for (const member of [store, drafts, experimentsStore, profiles]) member.addMember(CONFORMANCE_WORKSPACE, CONFORMANCE_ACTOR.actorUserId);
  const clock = new ConformanceClock();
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
  const providerStore = new AiNativeProviderMemoryStore(store);
  const actorContexts = new AiNativeActorContextService(providerStore);
  const capabilities = new AiNativeCapabilityService(bridge, actorContexts, clock, config, providerStore);
  const providerGateway = new AiNativeProviderGateway(capabilities, providerStore, clock);
  const draftsService = new AiNativeDraftsService(drafts, clock, config, new AiNativeDraftTemplates(), store, fanout);
  const proposals = new AiNativeProposalsService(drafts, clock, draftsService);
  const compile = new AiNativeExperimentCompileService(
    { loadRunAdapterEligibility: NOT_WIRED } as never, { atlas: NOT_WIRED } as never, { catalog: NOT_WIRED } as never, { requestedSpec: NOT_WIRED } as never,
    config, null, draftsService);
  const experiments = new AiNativeExperimentsService(experimentsStore, clock, config as unknown as ExperimentsConfig, compile, store, fanout);
  const tools = new AiNativeToolExecutor(new FixtureEvidenceReader(), {
    get: <T>(token: symbol): T | null => {
      if (token === AI_NATIVE_DRAFT_TOOL_SERVICES) return { drafts: draftsService, proposals } as T;
      if (token === AI_NATIVE_EXPERIMENT_TOOL_SERVICES) return { experiments, sources: compile } as T;
      return null;
    },
  });
  const gateway = new AgentGateway(store, bridge, fanout, clock, tools, providerOn ? providerGateway : null, config);
  const worker = new AiNativeTurnWorker(store, gateway, clock, { FEATURE_AI_NATIVE: "false" });
  const axis = new AiNativeProviderAxisService(providerStore, capabilities);
  const sessions = new AiNativeSessionService(store, fanout, clock, undefined, null, null, null, null, null, null, providerOn ? axis : null);
  const contextStore = new AiNativeContextMemoryStore(store, profiles, experimentsStore);
  const planner = options.contextV1 ? new AiNativeContextPlanner(contextStore, config) : null;
  const messages = new AiNativeMessageService(store, fanout, clock, gateway, worker, config, null, planner);
  const provider = new AiNativeProviderService(store, providerStore, capabilities, fanout, clock);
  const materializer = new AiNativeContextMaterializerService(actorContexts, contextStore, providerStore, capabilities);

  let n = 0;
  const key = (prefix: string) => `${prefix}-${String(++n).padStart(8, "0")}`;
  const actor = CONFORMANCE_ACTOR;

  const createSession = async (mode: AiNativeSessionMode = "ASK", refs: AiNativeContextRef[] = []) => {
    const created = (await sessions.create(actor, { workspace_id: CONFORMANCE_WORKSPACE, mode, ...(refs.length > 0 ? { initial_context: { refs } } : {}),
      idempotency_key: key("create") }, CONFORMANCE_WORKSPACE)).session;
    const facts = { session_id: created.session_id, workspace_id: CONFORMANCE_WORKSPACE, owner_user_id: actor.actorUserId };
    drafts.addSession(facts);
    experimentsStore.addSession(facts);
    profiles.addSession({ ...facts, pinned_refs: refs });
    return created;
  };
  const send = async (sessionId: string, text: string, mode: AiNativeSessionMode = "ASK") => {
    const snap = await sessions.snapshot(actor, sessionId, null);
    return messages.send(actor, sessionId, { client_message_id: key("msg"), idempotency_key: key("send"), text, mode, context_revision: snap.body.context.revision });
  };
  const activity = async (sessionId: string): Promise<AiNativeEvent[]> => (await sessions.activity(actor, sessionId, { after_seq: 0, limit: 200 })).body.items;
  const reply = async (optionIndex = 0) => {
    const waiting = Object.values(store.state.interactions).find((row) => row.status === "AWAITING_USER");
    if (!waiting) return null;
    const question = (waiting.card as { questions: Array<{ id: string; options: Array<{ id: string }> }> }).questions[0];
    return messages.reply(actor, waiting.interaction_id, {
      revision: waiting.revision, answers: [{ question_id: question.id, option_ids: [question.options[optionIndex].id], free_text: null }], skipped: false,
      idempotency_key: key("reply"),
    });
  };
  /** A world action: an administrator removes the actor from the workspace (every store's membership). */
  const revokeMembership = () => {
    for (const member of [store, drafts, experimentsStore, profiles]) member.removeMember(CONFORMANCE_WORKSPACE, actor.actorUserId);
  };
  /** A blank workspace draft with one revision of `text` (the drafts service, actor scope). */
  const draft = async (text = "line_1 = 1\nline_2 = 2\n") => {
    const created = (await draftsService.create({ actorUserId: actor.actorUserId, workspaceId: CONFORMANCE_WORKSPACE }, { origin: { kind: "BLANK" }, idempotency_key: key("draft") })).draft;
    const saved = await draftsService.saveRevision({ actorUserId: actor.actorUserId, workspaceId: CONFORMANCE_WORKSPACE }, created.draft_id,
      { expected_head_revision_id: created.head.revision_id, source_text: text, idempotency_key: key("rev") });
    return { draftId: created.draft_id, revisionId: saved.receipt.revision.revision_id };
  };

  return {
    store, drafts, experimentsStore, profiles, clock, fanout, config, bridge, providerStore, actorContexts, capabilities, providerGateway, draftsService, proposals,
    experiments, tools, gateway, worker, axis, sessions, messages, provider, contextStore, planner, materializer, key, actor,
    createSession, send, activity, reply, revokeMembership, draft,
  };
}
