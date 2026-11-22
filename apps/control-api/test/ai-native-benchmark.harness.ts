/**
 * S8-D1 · usage v2 test wiring and the cost / RAG benchmark harness (DX-249,
 * H:1200-1219, HF-V11-23…29 harness half).
 *
 * `usageHarness` wires the real gateway, context v1 compiler + planner, the
 * S8-B1 provider boundary (capability, binding, egress), the usage consumer
 * and the usage v2 read model over the in-memory stores, the way
 * `ai-native.module.ts` binds them, without Nest. `runWorkload` runs every
 * case of `packages/contracts/ai-native/benchmark/workload.v1.json` on the
 * FixtureBridge behind the validating boundary (lane `fixture`, label
 * TEST_ADAPTER) and records per case: model calls, tool rounds and runs,
 * receipts, normalized usage, cost state, metrics, prefix fingerprint and
 * `prefix_change` per attempt, compaction, refs resolved and absences kept,
 * bridge calls and fixture-clock latency labelled FIXTURE_LATENCY. The
 * invariant checks are pure functions over those records, so each one can
 * be shown failing on a control record.
 *
 * What it never does: call a provider or the network, set or read a budget
 * switch on its own (lane `provider` stays NOT_RUN unless both
 * AI_NATIVE_BENCH_BRIDGE=provider and AI_NATIVE_BENCH_BUDGET_APPROVED=1 are
 * set by a person; S11-K3: then a bridge module named by
 * AI_NATIVE_SMOKE_BRIDGE_MODULE runs the unscripted live checks), warm a
 * cache or ping a model, write the result unless AI_NATIVE_BENCH_WRITE=1, or
 * present a fixture number as provider evidence (FIXTURE_NOT_EVIDENCE).
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { vi } from "vitest";
// S11-K3 (CA-22): the provider lane loads a bridge module the way the smoke runner does.
import { liveCheckSettingsFromEnv, LIVE_CHECK_IDS, runLiveChecks } from "../src/ai-native/provider/conformance/live-checks";
import { loadSmokeBridge } from "../src/ai-native/provider/conformance/smoke.cli";

import { providerBridge } from "../src/ai-native/ai-native.module";
import type { AgentBridgePort, ContextDeliveryPlanV1 } from "../src/ai-native/bridge/contract";
import { DEFAULT_FIXTURE_DIR, FixtureBridge, fixtureDirective } from "../src/ai-native/bridge/fixture-bridge";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeContextMemoryStore } from "../src/ai-native/context/context.memory-store";
import { AiNativeContextPlanner } from "../src/ai-native/context/context-planner";
import { AiNativeContextService } from "../src/ai-native/context/context.service";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { AiNativeProfileMemoryStore } from "../src/ai-native/profile/profile.memory-store";
import { AiNativeActorContextService } from "../src/ai-native/provider/actor-context";
import { AiNativeCapabilityService } from "../src/ai-native/provider/capability.service";
import { AiNativeProviderGateway } from "../src/ai-native/provider/gateway-hooks";
import { AiNativeProviderAxisService } from "../src/ai-native/provider/provider.axis";
import { AiNativeProviderMemoryStore } from "../src/ai-native/provider/provider.memory-store";
import type { AiNativeContextMaterializer } from "../src/ai-native/provider/materializer.contract";
import type { AiNativeContextRef, AiNativeEvent, AiNativeUsageCost, AiNativeUsageCounters, AiNativeUsageMetrics, AiNativeUsageSummary } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { AttemptRow, SessionUsageRow } from "../src/ai-native/session.store";
import { AI_NATIVE_USAGE_COHORTS, type AiNativeUsageCohort, cohortFilter, type MetricRequest, usageMetrics } from "../src/ai-native/usage/metrics";
import { type AiNativePricingSource, aggregateCost, PRICING_ABSENT } from "../src/ai-native/usage/pricing";
import { attemptUsageV2, countersByAttempt } from "../src/ai-native/usage/usage-v2.service";
import { AiNativeUsageV2Service } from "../src/ai-native/usage/usage-v2.service";
import type { ControlApiConfig } from "../src/config";

const REPO_ROOT = resolve(__dirname, "../../..");
export const BENCHMARK_DIR = resolve(REPO_ROOT, "packages/contracts/ai-native/benchmark");
export const WORKLOAD_PATH = resolve(BENCHMARK_DIR, "workload.v1.json");
export const WORKLOAD_SCHEMA_PATH = resolve(BENCHMARK_DIR, "workload.schema.v1.json");
export const RESULT_PATH = resolve(BENCHMARK_DIR, "results/fixture.json");
export const MANIFEST_PATH = resolve(REPO_ROOT, "upgrade/ai_native_loop/implementation/quantbt_rag_field_manifest.json");
export const CONTRACT_FIXTURE_DIR = resolve(REPO_ROOT, "packages/contracts/fixtures");

// ================================================================ wiring

export class StepClock extends AiNativeClock {
  constructor(public t = 1_792_000_000_000) {
    super();
  }
  override now(): number {
    this.t += 5;
    return this.t;
  }
}

export const ACTOR_A = { actorUserId: "usr_bench_a" };
export const ACTOR_B = { actorUserId: "usr_bench_b" };
export const WS_A = "ws_bench_a";
export const WS_B = "ws_bench_b";

export interface UsageHarnessOptions {
  /** FEATURE_AI_NATIVE_USAGE_V2 (default true). */
  usageV2?: boolean;
  /** FEATURE_AI_NATIVE_PROVIDER (default true): the validating boundary, capability, binding, egress. */
  provider?: boolean;
  /** FEATURE_AI_NATIVE_CONTEXT_V1 (default true): packs, tool subsets, compaction, prefix diagnostics. */
  contextV1?: boolean;
  /** The pricing source (default: absent, the S8 deployment default). */
  pricing?: AiNativePricingSource;
  windowMs?: number;
  /** The inner (S7) port; default a FixtureBridge over `transcripts`. */
  port?: AgentBridgePort;
  /** S8-B2's materializer class when present: called at each startTurn the way an in-process adapter would pull content. */
  materializer?: MaterializerClass | null;
}

/** S8-B2's `AiNativeContextMaterializerService` constructor shape (resolved at run time; absent → NOT_PRESENT). */
export type MaterializerClass = new (...args: never[]) => AiNativeContextMaterializer;

/** B2's materializer if its module is present in this tree, else null (the harness records NOT_PRESENT). */
export async function loadMaterializer(): Promise<MaterializerClass | null> {
  const path = "../src/ai-native/provider/materialize/index";
  try {
    const module = (await import(path)) as Record<string, unknown>;
    return typeof module.AiNativeContextMaterializerService === "function" ? (module.AiNativeContextMaterializerService as MaterializerClass) : null;
  } catch {
    return null;
  }
}

export type UsageHarness = ReturnType<typeof usageHarness>;

/** A workload-declared tool rewrite: the transcript's tool calls name a tool the test executor can run (declared, never silent). */
export interface ToolRewrite {
  name: string;
  arguments: Record<string, unknown>;
}

export function withTool(items: Record<string, unknown>[], rewrite: ToolRewrite | undefined): Record<string, unknown>[] {
  if (!rewrite) return items;
  return items.map((item) => item.type === "tool.call.completed"
    ? { ...item, payload: { ...(item.payload as object), name: rewrite.name, arguments: rewrite.arguments } }
    : item);
}

export function loadTranscript(name: string): Record<string, unknown>[] {
  return JSON.parse(readFileSync(resolve(DEFAULT_FIXTURE_DIR, `${name}.json`), "utf8")) as Record<string, unknown>[];
}

/** The usage v2 services wired as `ai-native.module.ts` binds them (memory stores, no Nest, no network). */
export function usageHarness(options: UsageHarnessOptions = {}) {
  const store = new AiNativeMemoryStore();
  store.usageV2 = options.usageV2 !== false;
  const profiles = new AiNativeProfileMemoryStore();
  const experiments = new AiNativeExperimentsMemoryStore();
  for (const [workspace, actor] of [[WS_A, ACTOR_A], [WS_A, ACTOR_B], [WS_B, ACTOR_A], [WS_B, ACTOR_B]] as const) {
    store.addMember(workspace, actor.actorUserId);
    profiles.addMember(workspace, actor.actorUserId);
    experiments.addMember(workspace, actor.actorUserId);
  }
  const config: Record<string, string | number> = {
    FEATURE_AI_NATIVE: "true",
    FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "true",
    FEATURE_AI_NATIVE_PROVIDER: options.provider === false ? "false" : "true",
    FEATURE_AI_NATIVE_PROVIDER_ADAPTER: "false",
    FEATURE_AI_NATIVE_USAGE_V2: options.usageV2 === false ? "false" : "true",
    FEATURE_AI_NATIVE_CONTEXT_V1: options.contextV1 === false ? "false" : "true",
    AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS: 8,
    FEATURE_AI_NATIVE_ANALYSIS: "true",
    FEATURE_AI_NATIVE_DRAFTS: "true",
    FEATURE_AI_NATIVE_PREVIEW: "true",
    FEATURE_AI_NATIVE_AUTHORING: "true",
    FEATURE_AI_NATIVE_EXPERIMENTS: "true",
    FEATURE_AI_NATIVE_BATCH: "true",
    FEATURE_AI_NATIVE_READOUT: "true",
    FEATURE_AI_NATIVE_REVIEWS: "true",
    AI_NATIVE_EGRESS_POLICY: "",
    AI_NATIVE_DEFAULT_MODEL_PROFILE: "",
    AI_NATIVE_CAPABILITY_TTL_MS: 60_000,
    AI_NATIVE_BRIDGE_CALL_TIMEOUT_MS: 15_000,
    AI_NATIVE_PRICING_SNAPSHOT_PATH: "",
    AI_NATIVE_USAGE_ACTOR_WINDOW_MS: options.windowMs ?? 2_678_400_000,
  };
  const typed = config as unknown as ControlApiConfig;
  const clock = new StepClock();
  const fanout = new AiNativeEventsFanout();
  /** Mutable: a send step sets `plain_text` to the transcript it names before the worker drains. */
  const transcripts: Record<string, readonly unknown[]> = {};
  const inner = options.port ?? new FixtureBridge({ transcripts });
  const bridge = providerBridge(typed, null, inner);
  const calls: string[] = [];
  /** Per started turn: the materialization outcome when B2's materializer is present. */
  const materializations: string[] = [];
  let materializer: AiNativeContextMaterializer | null = null;
  for (const method of ["getCapabilities", "startTurn", "streamTurn", "resumeTurn", "submitToolResults", "submitInteractionResult", "cancelModelTurn", "getTurnStatus"] as const) {
    const original = (inner as unknown as Record<string, (...args: unknown[]) => unknown>)[method].bind(inner);
    (inner as unknown as Record<string, unknown>)[method] = method === "startTurn"
      ? async (...args: unknown[]) => {
        calls.push(method);
        const request = args[0] as { actor_context_ref: string; turn_id: string; attempt_id: string; request_key: string };
        if (materializer) {
          materializations.push(await materializer.materialize({ actor_context_ref: request.actor_context_ref, turn_id: request.turn_id, attempt_id: request.attempt_id,
            request_key: request.request_key }).then((result) => `OK blocks=${result.blocks.length} messages=${result.messages.length} tools=${result.tools.length}`,
            (error: unknown) => `REFUSED:${(error as { code?: string }).code ?? "ERROR"}`));
        }
        return original(...args);
      }
      : (...args: unknown[]) => {
        calls.push(method);
        return original(...args);
      };
  }
  const providerStore = new AiNativeProviderMemoryStore(store);
  const actorContexts = new AiNativeActorContextService(providerStore);
  const capabilities = new AiNativeCapabilityService(bridge, actorContexts, clock, typed);
  const providerGateway = new AiNativeProviderGateway(capabilities, providerStore, clock);
  const tools = new AiNativeToolExecutor(null);
  const toolRuns = vi.spyOn(tools, "execute");
  const gateway = new AgentGateway(store, bridge, fanout, clock, tools, providerGateway);
  const worker = new AiNativeTurnWorker(store, gateway, clock, { FEATURE_AI_NATIVE: "false" } as never);
  const contextStore = new AiNativeContextMemoryStore(store, profiles, experiments);
  const planner = new AiNativeContextPlanner(contextStore, typed as never);
  const contexts = new AiNativeContextService(contextStore, clock, typed);
  if (options.materializer) materializer = new (options.materializer as unknown as new (...args: unknown[]) => AiNativeContextMaterializer)(actorContexts, contextStore, providerStore, capabilities);
  const pricing = options.pricing ?? PRICING_ABSENT;
  const usageV2 = new AiNativeUsageV2Service(store, clock, typed, pricing, providerStore);
  const axis = new AiNativeProviderAxisService(providerStore, capabilities);
  const sessions = new AiNativeSessionService(store, fanout, clock, undefined, null, null, null, null, null, typed, axis, usageV2);
  const messages = new AiNativeMessageService(store, fanout, clock, gateway, worker, typed, null, planner);
  let n = 0;
  const key = (prefix: string) => `${prefix}-${String(++n).padStart(8, "0")}`;
  const createSession = async (actor = ACTOR_A, workspace = WS_A) =>
    (await sessions.create(actor, { workspace_id: workspace, mode: "ASK", idempotency_key: key("create") }, workspace)).session;
  const revision = async (sessionId: string, actor = ACTOR_A) => (await sessions.snapshot(actor, sessionId, null)).body.context.revision;
  /** Send, with `transcript` replacing the default `plain_text` script for this send, then drain and answer a waiting question. */
  const send = async (sessionId: string, text: string, actor = ACTOR_A, transcript?: string, drain = true, rewrite?: ToolRewrite) => {
    const directive = fixtureDirective(text);
    if (transcript) transcripts.plain_text = withTool(loadTranscript(transcript), rewrite);
    else delete transcripts.plain_text;
    if (directive && rewrite && !transcript) transcripts[directive] = withTool(loadTranscript(`transcript_${directive}`), rewrite);
    const sent = await messages.send(actor, sessionId, { client_message_id: key("msg"), idempotency_key: key("send"), text, mode: "ASK",
      context_revision: await revision(sessionId, actor) });
    if (!drain) return sent;
    await worker.drain();
    const waiting = Object.values(store.state.interactions).find((row) => row.status === "AWAITING_USER" && row.session_id === sessionId);
    if (waiting) {
      const question = (waiting.card as { questions: Array<{ id: string; options: Array<{ id: string }> }> }).questions[0];
      await messages.reply(actor, waiting.interaction_id, { revision: waiting.revision, skipped: false, idempotency_key: key("reply"),
        answers: [{ question_id: question.id, option_ids: [question.options[0].id], free_text: null }] });
      await worker.drain();
    }
    return sent;
  };
  const pin = async (sessionId: string, refs: AiNativeContextRef[], actor = ACTOR_A) =>
    sessions.patchContext(actor, sessionId, { expected_revision: await revision(sessionId, actor), pin: refs });
  /** The usage read as the controller answers it (S7 context widening applied after the service, DX-219). */
  const usage = async (sessionId: string, actor = ACTOR_A): Promise<{ body: AiNativeUsageSummary; etag: string }> => {
    const read = await sessions.usage(actor, sessionId);
    return config.FEATURE_AI_NATIVE_CONTEXT_V1 === "true" ? contexts.widenUsage(actor, sessionId, read.body, read.etag) : read;
  };
  const activity = async (sessionId: string, actor = ACTOR_A): Promise<AiNativeEvent[]> =>
    (await sessions.activity(actor, sessionId, { after_seq: 0, limit: 200 })).body.items;
  /** Seeds completed CHAT tasks older than any send (history for compaction), as the S7 context spec does. */
  const seed = async (sessionId: string, pairs: number, chars = 2_000) => store.withSystem(async (tx) => {
    const context = await tx.getContext(sessionId, 1);
    const owner = (await tx.getSession(sessionId))!.owner_user_id;
    for (let index = 0; index < pairs; index += 1) {
      const at = 1_780_000_000_000 + index * 10 + Object.keys(store.state.tasks).length * 1_000;
      const taskId = newAiNativeId("tsk");
      await tx.insertTask({ task_id: taskId, session_id: sessionId, kind: "CHAT", state: "COMPLETED", state_reason: null,
        binding: { context_revision: 1, context_manifest_id: context!.context_manifest_ref, mode: "ASK", pinned_refs: [] },
        created_by: owner, created_at: at, updated_at: at, stopped_at: null });
      for (const [offset, role] of [[0, "USER"], [1, "AGENT"]] as const) {
        const turnId = newAiNativeId("trn");
        await tx.insertTurn({ turn_id: turnId, task_id: taskId, session_id: sessionId, role, client_message_id: role === "USER" ? `seed-${index}-${turnId}` : null,
          text: `${role.toLowerCase()} ${index} `.padEnd(chars, "x"), context_manifest_ref: context!.context_manifest_ref, status: "COMPLETED",
          created_at: at + offset, completed_at: at + offset });
      }
    }
  });
  return { store, profiles, experiments, config, clock, fanout, transcripts, inner, bridge, calls, materializations, providerStore, actorContexts, capabilities, providerGateway,
    tools, toolRuns, gateway, worker, contextStore, planner, contexts, pricing, usageV2, axis, sessions, messages, key, createSession, send, pin, usage, activity, seed };
}

// ================================================================ workload

export type BenchmarkGroup = "CHAT_NO_RAG" | "SAME_EVIDENCE_FOLLOWUP" | "DRILL_DOWN" | "MULTI_TURN_CHAIN" | "SOURCE_OR_SCHEMA_CHANGE" | "SCOPE_CHANGE"
  | "NO_CACHE_OR_UNREPORTED" | "COLD_WARM_EXPIRY_CONCURRENT";

export type WorkloadStep =
  | { op: "session"; as: string; actor?: "A" | "B"; workspace?: "A" | "B" }
  | { op: "send"; session: string; text: string; transcript?: string; actor?: "A" | "B"; tag?: string; drain?: boolean; tool_rewrite?: ToolRewrite }
  | { op: "drain" }
  | { op: "seed"; session: string; pairs: number }
  | { op: "pin"; session: string; refs: AiNativeContextRef[] }
  | { op: "flag"; name: string; value: "true" | "false" };

export interface WorkloadExpect {
  task_states?: string[];
  attempts?: number;
  tool_runs?: number;
  model_calls?: number;
  prefix_changes?: string[];
  same_fingerprint?: [number, number][];
  different_fingerprint?: [number, number][];
  compaction?: boolean;
  input_total_tokens?: number | null;
  availability?: string;
  cache_outcomes?: string[];
  resumes?: number;
  pins_kept?: boolean;
  usage_isolated?: boolean;
  skills_loaded?: number;
}

export interface WorkloadCase {
  id: string;
  group: BenchmarkGroup;
  title: string;
  repeats: number;
  cohorts: AiNativeUsageCohort[];
  steps: WorkloadStep[];
  expect: WorkloadExpect;
  manifest_case_id: string | null;
  expected_refs: string[];
  expected_absences: string[];
  counter_evidence_refs: string[];
  checks: string[];
}

export interface Workload {
  schema_version: "ai_native.benchmark_workload.v1";
  workload_id: string;
  version: string;
  status: string;
  source_basis: string[];
  manifest_ref: string;
  lanes: Record<string, unknown>;
  cohorts: { WHOLE: { definition: string }; CACHE_CAPABLE: { definition: string }; WARM_REPEAT: { definition: string; members: string[] } };
  groups: { id: BenchmarkGroup; handoff: string; label: string; measures: string }[];
  invariants: { id: string; description: string; source: string }[];
  cases: WorkloadCase[];
}

export function loadWorkload(path = WORKLOAD_PATH): { workload: Workload; sha256: string } {
  const raw = readFileSync(path);
  return { workload: JSON.parse(raw.toString("utf8")) as Workload, sha256: `sha256:${createHash("sha256").update(raw).digest("hex")}` };
}

interface ManifestCase { id: string; kind: "DETERMINISTIC" | "RETRIEVAL"; expected_refs: string[]; expected_absence?: string[]; fixture?: string }
interface Manifest { groups: { group: string; fields: { field_id: string; availability_rule: string | null; consumer_state: string }[]; evaluation_cases?: ManifestCase[] }[] }

let manifestCache: Manifest | null = null;
export function loadManifest(): Manifest {
  manifestCache ??= JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) as Manifest;
  return manifestCache;
}

export function manifestCase(id: string): ManifestCase | null {
  for (const group of loadManifest().groups) for (const c of group.evaluation_cases ?? []) if (c.id === id) return c;
  return null;
}

// ------------------------------------------------ refs (the RAG manifest evaluation layer, rag-eval semantics)

type PathStep = string | number | "*";
const STEP = /\.([A-Za-z_][A-Za-z0-9_]*)|\[(\*|\d+)\]/y;

function parsePath(path: string): PathStep[] {
  if (!path.startsWith("$")) throw new Error(`path must start with $: ${path}`);
  const steps: PathStep[] = [];
  STEP.lastIndex = 1;
  while (STEP.lastIndex < path.length) {
    const match = STEP.exec(path);
    if (!match) throw new Error(`unparsable path ${path}`);
    steps.push(match[1] !== undefined ? match[1] : match[2] === "*" ? "*" : Number(match[2]));
  }
  return steps;
}

function walk(doc: unknown, steps: readonly PathStep[]): unknown[] {
  let nodes: unknown[] = [doc];
  for (const step of steps) {
    const next: unknown[] = [];
    for (const node of nodes) {
      if (step === "*") {
        if (Array.isArray(node)) next.push(...node);
      } else if (typeof step === "number") {
        if (Array.isArray(node) && step < node.length) next.push(node[step]);
      } else if (node !== null && typeof node === "object" && !Array.isArray(node) && Object.prototype.hasOwnProperty.call(node, step)) {
        next.push((node as Record<string, unknown>)[step]);
      }
    }
    nodes = next;
  }
  return nodes;
}

export const resolvePath = (doc: unknown, path: string): unknown[] => walk(doc, parsePath(path));

/** A copy of `doc` without the key a path names (every match); the control pack of HF-V11-29. */
export function withoutPath(doc: unknown, path: string): unknown {
  const copy = structuredClone(doc);
  const steps = parsePath(path);
  const last = steps[steps.length - 1];
  for (const parent of walk(copy, steps.slice(0, -1))) {
    if (typeof last === "string" && last !== "*" && parent !== null && typeof parent === "object" && !Array.isArray(parent)) delete (parent as Record<string, unknown>)[last];
  }
  return copy;
}

export type RetrievalPack = "FULL" | "WITHOUT_COUNTER_EVIDENCE";

export interface RefsOutcome {
  kind: "RETRIEVAL" | "DETERMINISTIC" | "NONE";
  expected: number;
  resolved: number;
  missing: string[];
  absences_expected: number;
  absences_kept: number;
  counter_evidence_missing: string[];
}

/**
 * Fixture-lane retrieval check of one case: a RETRIEVAL case's pack is its
 * contracts fixture document (expected refs must resolve, absences must not);
 * a DETERMINISTIC case's refs are manifest fields (absences must name a
 * typed absence). WITHOUT_COUNTER_EVIDENCE removes the case's counter-evidence
 * refs from the pack first (HF-V11-29 control).
 */
export function evaluateRefs(c: Pick<WorkloadCase, "manifest_case_id" | "expected_refs" | "expected_absences" | "counter_evidence_refs">, pack: RetrievalPack = "FULL"): RefsOutcome {
  const source = c.manifest_case_id ? manifestCase(c.manifest_case_id) : null;
  if (!source) return { kind: "NONE", expected: 0, resolved: 0, missing: [], absences_expected: 0, absences_kept: 0, counter_evidence_missing: [] };
  if (source.kind === "RETRIEVAL") {
    let doc: unknown = JSON.parse(readFileSync(resolve(CONTRACT_FIXTURE_DIR, (source.fixture ?? "").split("/").pop() ?? ""), "utf8"));
    if (pack === "WITHOUT_COUNTER_EVIDENCE") for (const ref of c.counter_evidence_refs) doc = withoutPath(doc, ref);
    const missing = c.expected_refs.filter((ref) => resolvePath(doc, ref).length === 0);
    const kept = c.expected_absences.filter((ref) => resolvePath(doc, ref).length === 0).length;
    return { kind: "RETRIEVAL", expected: c.expected_refs.length, resolved: c.expected_refs.length - missing.length, missing, absences_expected: c.expected_absences.length,
      absences_kept: kept, counter_evidence_missing: c.counter_evidence_refs.filter((ref) => missing.includes(ref)) };
  }
  const fields = new Map(loadManifest().groups.flatMap((group) => group.fields.map((field) => [field.field_id, field] as const)));
  const delivered = pack === "WITHOUT_COUNTER_EVIDENCE" ? c.expected_refs.filter((ref) => !c.counter_evidence_refs.includes(ref)) : c.expected_refs;
  const missing = c.expected_refs.filter((ref) => !fields.has(ref) || !delivered.includes(ref));
  const typedAbsence = (id: string) => {
    const field = fields.get(id);
    return field !== undefined && ((field.availability_rule ?? "").includes("typed absence via sibling") || (field.consumer_state === "NOT_PUBLISHED_IN_SCOPE" && id.endsWith(".NOT_PUBLISHED")));
  };
  return { kind: "DETERMINISTIC", expected: c.expected_refs.length, resolved: c.expected_refs.length - missing.length, missing, absences_expected: c.expected_absences.length,
    absences_kept: c.expected_absences.filter(typedAbsence).length, counter_evidence_missing: c.counter_evidence_refs.filter((ref) => missing.includes(ref)) };
}

// ================================================================ records

export interface AttemptRecord {
  session: string;
  ordinal_in_session: number;
  status: string;
  prefix_fingerprint: string | null;
  prefix_change: string | null;
  token_estimate_total: number | null;
  reference_estimate: number;
  reference_refs: string[];
  skills: number;
  compaction: boolean;
  receipts: number;
  cache_outcomes: string[];
  actor: string;
  workspace: string;
  binding_actor: string | null;
  binding_workspace: string | null;
}

export interface CaseRecord {
  case_id: string;
  group: BenchmarkGroup;
  lane: "fixture";
  runtime_label: "TEST_ADAPTER";
  evidence: "FIXTURE_NOT_EVIDENCE";
  materializer: "PRESENT" | "NOT_PRESENT";
  /** One entry per started turn while B2's materializer is present (outcome and counts only, no content). */
  materializations: string[];
  attempts: AttemptRecord[];
  task_states: string[];
  model_calls: number;
  tool_rounds: number;
  tool_runs: number;
  /** Validated, dispatched tool calls (a TOOL_REQUEST checkpoint is written before the side effect). */
  tool_calls: number;
  tool_outcomes: string[];
  receipts: number;
  facts_rows: number;
  receipt_keys_unique: boolean;
  resumes: number;
  bridge_calls: Record<string, number>;
  start_turns_unknown_attempt: number;
  started_turns: number;
  capability_reads: number;
  scope_pairs: number;
  usage: { availability: string; counters: AiNativeUsageCounters };
  usage_read_isolated: boolean | null;
  pins_kept: boolean | null;
  cost: AiNativeUsageCost;
  metrics: AiNativeUsageMetrics;
  requests: MetricRequest[];
  refs: RefsOutcome;
  padding_flags: string[];
  fixture_latency_ms: number;
}

const fp = (value: string | null) => (value === null ? null : value.slice(0, 23));

/** The plan's stable reference part: what HF-V11-27's padding heuristic compares. */
function referencePart(plan: ContextDeliveryPlanV1 | undefined): { estimate: number; refs: string[] } {
  const blocks = (plan?.blocks ?? []).filter((block) => block.kind !== "CURRENT_TASK_DATA");
  return {
    estimate: blocks.reduce((sum, block) => sum + ((block as { token_estimate?: number }).token_estimate ?? 0), 0),
    refs: blocks.map((block) => block.ref).sort(),
  };
}

export const actorOf = (label: "A" | "B" | undefined) => (label === "B" ? ACTOR_B : ACTOR_A);
export const workspaceOf = (label: "A" | "B" | undefined) => (label === "B" ? WS_B : WS_A);

/** Run one workload case on a fresh harness and record what DX-249 asks for. */
export async function runCase(c: WorkloadCase, options: { pricing?: AiNativePricingSource; materializer?: MaterializerClass | null } = {}): Promise<CaseRecord> {
  const h = usageHarness({ pricing: options.pricing, materializer: options.materializer ?? null });
  const sessions = new Map<string, { id: string; actor: typeof ACTOR_A; workspace: string }>();
  const tags = new Map<string, string>();
  const pinsBefore: string[][] = [];
  // S8-D1-F1: FIXTURE_LATENCY is fixture-clock time (StepClock, 5 ms per read), so the committed result is byte-stable.
  const started = h.clock.t;
  for (const step of c.steps) {
    if (step.op === "session") {
      const actor = actorOf(step.actor);
      const workspace = workspaceOf(step.workspace);
      sessions.set(step.as, { id: (await h.createSession(actor, workspace)).session_id, actor, workspace });
    } else if (step.op === "send") {
      const session = sessions.get(step.session)!;
      const before = new Set(Object.keys(h.store.state.attempts));
      await h.send(session.id, step.text, step.actor ? actorOf(step.actor) : session.actor, step.transcript, step.drain !== false, step.tool_rewrite);
      if (step.tag) for (const id of Object.keys(h.store.state.attempts)) if (!before.has(id)) tags.set(id, step.tag);
    } else if (step.op === "drain") {
      await h.worker.drain();
    } else if (step.op === "seed") {
      await h.seed(sessions.get(step.session)!.id, step.pairs);
    } else if (step.op === "pin") {
      const session = sessions.get(step.session)!;
      pinsBefore.push((await h.sessions.snapshot(session.actor, session.id, null)).body.context.pinned_refs.map((ref) => `${ref.ref_kind}:${ref.ref}`));
      await h.pin(session.id, step.refs, session.actor);
    } else {
      h.config[step.name] = step.value;
    }
  }
  const latency = h.clock.t - started;
  const state = h.store.state;
  const sessionIds = new Map([...sessions.entries()].map(([label, row]) => [row.id, { label, ...row }]));
  const turnSession = (turnId: string) => state.turns[turnId]?.session_id;
  const attemptRows = Object.values(state.attempts).filter((row) => sessionIds.has(turnSession(row.turn_id) ?? ""))
    .sort((left, right) => (state.turns[left.turn_id].created_at - state.turns[right.turn_id].created_at) || left.ordinal - right.ordinal);
  const bindings = new Map(h.providerStore.state.bindings.map((row) => [row.attempt_id, row]));
  const receiptRows: SessionUsageRow[] = state.usage.flatMap((row) => {
    const attempt = state.attempts[row.attempt_id];
    const turn = attempt ? state.turns[attempt.turn_id] : undefined;
    return turn && sessionIds.has(turn.session_id) ? [{ ...row, turn_id: turn.turn_id, task_id: turn.task_id }] : [];
  });
  const facts = state.usage_facts ?? [];
  const factsById = new Map(facts.map((row) => [row.usage_id, row]));
  const ordinal = new Map<string, number>();
  const attempts: AttemptRecord[] = attemptRows.map((row: AttemptRow) => {
    const sessionId = turnSession(row.turn_id)!;
    const session = sessionIds.get(sessionId)!;
    ordinal.set(sessionId, (ordinal.get(sessionId) ?? 0) + 1);
    const stored = row.context_plan as { context?: { prefix_fingerprint: string | null; prefix_change: string; token_estimate_total: number; skill_refs: string[];
      compaction_checkpoint_id: string | null }; plan?: ContextDeliveryPlanV1 } | null;
    const reference = referencePart(stored?.plan);
    const binding = bindings.get(row.attempt_id);
    const own = receiptRows.filter((receipt) => receipt.attempt_id === row.attempt_id);
    return {
      session: session.label,
      ordinal_in_session: ordinal.get(sessionId)!,
      status: row.status,
      prefix_fingerprint: fp(stored?.context?.prefix_fingerprint ?? null),
      prefix_change: stored?.context?.prefix_change ?? null,
      token_estimate_total: stored?.context?.token_estimate_total ?? null,
      reference_estimate: reference.estimate,
      reference_refs: reference.refs,
      skills: stored?.context?.skill_refs.length ?? 0,
      compaction: (stored?.context?.compaction_checkpoint_id ?? null) !== null,
      receipts: own.length,
      cache_outcomes: own.map((receipt) => factsById.get(receipt.usage_id)?.cache_outcome ?? "NO_FACTS"),
      actor: state.sessions[sessionId].owner_user_id,
      workspace: state.sessions[sessionId].workspace_id,
      binding_actor: binding?.actor_user_id ?? null,
      binding_workspace: binding?.workspace_id ?? null,
    };
  });
  const usages = attemptRows.map((row) => attemptUsageV2(
    { attempt_id: row.attempt_id, started: row.bridge_version !== null, model_profile_ref: bindings.get(row.attempt_id)?.model_profile_ref ?? null },
    receiptRows.filter((receipt) => receipt.attempt_id === row.attempt_id), factsById, h.pricing));
  const requests = usages.flatMap((usage) => usage.requests.map((request) => ({ ...request, case_id: `${c.id}:${tags.get(request.attempt_id) ?? "*"}` })));
  const toolRequests = state.checkpoints.filter((row) => row.kind === "TOOL_REQUEST" && attemptRows.some((attempt) => attempt.attempt_id === row.attempt_id));
  const events = (await Promise.all([...sessions.values()].map((session) => h.activity(session.id, session.actor)))).flat();
  const bridgeCalls: Record<string, number> = {};
  for (const call of h.calls) bridgeCalls[call] = (bridgeCalls[call] ?? 0) + 1;
  const requestKeys = new Set(attemptRows.map((row) => row.request_key));
  const startRequests = ((h.inner as unknown as { turns?: Map<string, unknown> }).turns ?? new Map()) as Map<string, unknown>;
  const scopePairs = new Set(c.steps.flatMap((step) => {
    if (step.op !== "send") return [];
    const session = sessions.get(step.session)!;
    return [`${(step.actor ? actorOf(step.actor) : session.actor).actorUserId}\u0000${session.workspace}`];
  }));
  let isolated: boolean | null = null;
  if (c.expect.usage_isolated !== undefined) {
    isolated = true;
    for (const session of sessions.values()) {
      for (const other of [ACTOR_A, ACTOR_B].filter((actor) => actor.actorUserId !== session.actor.actorUserId)) {
        const denied = await h.usage(session.id, other).then(() => false, () => true);
        isolated &&= denied;
      }
    }
  }
  let pinsKept: boolean | null = null;
  if (c.expect.pins_kept !== undefined) {
    const first = [...sessions.values()][0];
    const after = (await h.sessions.snapshot(first.actor, first.id, null)).body.context.pinned_refs.map((ref) => `${ref.ref_kind}:${ref.ref}`);
    pinsKept = pinsBefore.every((before) => before.every((ref) => after.includes(ref)));
  }
  const total = countersByAttempt(receiptRows);
  return {
    case_id: c.id,
    group: c.group,
    lane: "fixture",
    runtime_label: "TEST_ADAPTER",
    evidence: "FIXTURE_NOT_EVIDENCE",
    materializer: options.materializer ? "PRESENT" : "NOT_PRESENT",
    materializations: [...h.materializations],
    attempts,
    task_states: Object.values(state.tasks)
      .filter((task) => sessionIds.has(task.session_id) && attemptRows.some((attempt) => state.turns[attempt.turn_id].task_id === task.task_id))
      .sort((left, right) => left.created_at - right.created_at || (left.task_id < right.task_id ? -1 : 1)).map((task) => task.state),
    model_calls: new Set(receiptRows.map((row) => `${row.attempt_id}\u0000${row.provider_request_ref}`)).size,
    tool_rounds: events.filter((event) => event.type === "tool.call.completed").length,
    tool_runs: h.toolRuns.mock.calls.length,
    tool_calls: new Set(toolRequests.map((row) => `${row.turn_id}\u0000${row.tool_call_id}`)).size,
    tool_outcomes: events.filter((event) => event.type === "tool.call.completed").map((event) => {
      const payload = event.payload as { outcome: string; failure_code: string | null };
      return payload.failure_code ? `${payload.outcome}:${payload.failure_code}` : payload.outcome;
    }),
    receipts: receiptRows.length,
    facts_rows: facts.filter((row) => receiptRows.some((receipt) => receipt.usage_id === row.usage_id)).length,
    receipt_keys_unique: new Set(receiptRows.map((row) => `${row.attempt_id}\u0000${row.provider_request_ref}\u0000${row.usage_revision}`)).size === receiptRows.length,
    resumes: bridgeCalls.resumeTurn ?? 0,
    bridge_calls: bridgeCalls,
    start_turns_unknown_attempt: [...startRequests.keys()].filter((requestKey) => !requestKeys.has(requestKey)).length,
    started_turns: startRequests.size,
    capability_reads: bridgeCalls.getCapabilities ?? 0,
    scope_pairs: scopePairs.size,
    usage: { availability: total.availability, counters: total.counters },
    usage_read_isolated: isolated,
    pins_kept: pinsKept,
    cost: aggregateCost(usages.map((usage) => usage.price), h.pricing),
    metrics: usageMetrics(requests),
    requests,
    refs: evaluateRefs(c),
    padding_flags: paddingFlags(attempts),
    fixture_latency_ms: latency,
  };
}

// ================================================================ invariants (pure; each has a failing control in the spec)

export type CheckOutcome = { id: string; pass: boolean; detail: string };

/** HF-V11-27 heuristic (labelled HEURISTIC, never a verdict): the stable reference estimate grew while its refs stayed the same. */
export function paddingFlags(attempts: readonly AttemptRecord[]): string[] {
  const flags: string[] = [];
  for (let index = 1; index < attempts.length; index += 1) {
    const previous = attempts[index - 1];
    const current = attempts[index];
    if (previous.session !== current.session) continue;
    if (current.reference_estimate > previous.reference_estimate && JSON.stringify(current.reference_refs) === JSON.stringify(previous.reference_refs)) {
      flags.push(`CONTEXT_PADDING_SUSPECT:${current.session}#${current.ordinal_in_session}`);
    }
  }
  return flags;
}

export const INVARIANTS = {
  /** A tool call runs at most once (resume and replay reuse the committed result). */
  TOOL_ONCE: (record: CaseRecord): CheckOutcome => ({ id: "TOOL_ONCE", pass: record.tool_runs <= record.tool_calls,
    detail: `${record.tool_runs} run(s) for ${record.tool_calls} tool call(s)` }),
  /** Receipts are unique per (attempt, request, revision), one facts row each; a replay adds neither. */
  USAGE_REPLAY_ONCE: (record: CaseRecord): CheckOutcome => ({ id: "USAGE_REPLAY_ONCE", pass: record.receipt_keys_unique && record.facts_rows === record.receipts,
    detail: `${record.receipts} receipt(s), ${record.facts_rows} facts row(s), unique ${record.receipt_keys_unique}` }),
  /** An unknown is null, never 0: costs without an amount, metrics without numbers, no MEASURED over a zero denominator. */
  UNKNOWN_NEVER_ZERO: (record: CaseRecord): CheckOutcome => {
    const metrics = Object.values(record.metrics);
    const bad = [
      ...(record.cost.state !== "PRICED" && record.cost.amount !== null ? ["cost amount without PRICED"] : []),
      ...metrics.filter((metric) => metric.state === "UNKNOWN" && (metric.numerator !== null || metric.denominator !== null)).map(() => "UNKNOWN metric with numbers"),
      ...metrics.filter((metric) => metric.state === "MEASURED" && !metric.denominator).map(() => "MEASURED over zero"),
      ...(record.usage.availability !== "REPORTED" && record.usage.counters.input_total_tokens === 0 ? ["unknown input total shown as 0"] : []),
    ];
    return { id: "UNKNOWN_NEVER_ZERO", pass: bad.length === 0, detail: bad.join("; ") || "no unknown shown as a number" };
  },
  /** Within a session: NONE exactly when the fingerprint is unchanged; a change always carries its reason code. */
  PREFIX_STABLE: (record: CaseRecord): CheckOutcome => {
    const bad: string[] = [];
    for (let index = 1; index < record.attempts.length; index += 1) {
      const previous = record.attempts[index - 1];
      const current = record.attempts[index];
      if (previous.session !== current.session || current.prefix_fingerprint === null || previous.prefix_fingerprint === null) continue;
      const same = previous.prefix_fingerprint === current.prefix_fingerprint;
      if (same !== (current.prefix_change === "NONE")) bad.push(`${current.session}#${current.ordinal_in_session} ${current.prefix_change} same=${same}`);
    }
    return { id: "PREFIX_STABLE", pass: bad.length === 0, detail: bad.join("; ") || "fingerprint and prefix_change agree" };
  },
  /** A user or workspace change never reuses a binding or a cached capability. */
  SCOPE_NO_REUSE: (record: CaseRecord): CheckOutcome => {
    const foreign = record.attempts.filter((attempt) => attempt.binding_actor !== null && (attempt.binding_actor !== attempt.actor || attempt.binding_workspace !== attempt.workspace));
    const unbound = record.attempts.filter((attempt) => attempt.binding_actor === null && attempt.status !== "PENDING");
    const pass = foreign.length === 0 && unbound.length === 0 && record.capability_reads >= record.scope_pairs;
    return { id: "SCOPE_NO_REUSE", pass, detail: `${foreign.length} foreign / ${unbound.length} unbound binding(s); ${record.capability_reads} capability read(s) for ${record.scope_pairs} scope(s)` };
  },
  /** No warm-up or ping: every started bridge turn is a persisted attempt opened by a user write. */
  NO_WARMUP: (record: CaseRecord): CheckOutcome => ({ id: "NO_WARMUP", pass: record.start_turns_unknown_attempt === 0 && record.started_turns <= record.attempts.length,
    detail: `${record.started_turns} started turn(s) (${record.bridge_calls.startTurn ?? 0} startTurn call(s)) for ${record.attempts.length} attempt(s), ${record.start_turns_unknown_attempt} unknown` }),
  /** HF-V11-27 (heuristic): no attempt grew its stable reference estimate without a new ref. */
  NO_CONTEXT_PADDING: (record: CaseRecord): CheckOutcome => ({ id: "NO_CONTEXT_PADDING", pass: record.padding_flags.length === 0,
    detail: record.padding_flags.join("; ") || "HEURISTIC: no padding suspect" }),
  /** HF-V11-29: a retrieval pack keeps every counter-evidence ref of its case. */
  COUNTER_EVIDENCE_KEPT: (record: CaseRecord): CheckOutcome => ({ id: "COUNTER_EVIDENCE_KEPT", pass: record.refs.counter_evidence_missing.length === 0 && record.refs.missing.length === 0,
    detail: record.refs.kind === "NONE" ? "no manifest case" : `${record.refs.resolved}/${record.refs.expected} refs, missing ${record.refs.missing.length}` }),
} as const;

export type InvariantId = keyof typeof INVARIANTS;

/** A rejected cache option is a notice: the chat continues within budget (one attempt, no retry, task completed). */
export function cacheRejectContinues(record: CaseRecord): CheckOutcome {
  const rejected = record.attempts.filter((attempt) => attempt.cache_outcomes.includes("CACHE_OPTION_REJECTED"));
  const pass = rejected.length > 0 && record.attempts.length === rejected.length && record.task_states.every((state) => state === "COMPLETED")
    && (record.bridge_calls.resumeTurn ?? 0) === 0;
  return { id: "CACHE_OPTION_REJECTED_CONTINUES", pass, detail: `${record.attempts.length} attempt(s), tasks ${record.task_states.join(",")}` };
}

/** Per-case expectations of the workload (exact, declared before any run). */
export function expectations(c: WorkloadCase, record: CaseRecord): CheckOutcome[] {
  const e = c.expect;
  const out: CheckOutcome[] = [];
  const eq = (id: string, actual: unknown, wanted: unknown) => out.push({ id, pass: JSON.stringify(actual) === JSON.stringify(wanted), detail: `${JSON.stringify(actual)} vs ${JSON.stringify(wanted)}` });
  if (e.task_states) eq("task_states", record.task_states, e.task_states);
  if (e.attempts !== undefined) eq("attempts", record.attempts.length, e.attempts);
  if (e.tool_runs !== undefined) eq("tool_runs", record.tool_runs, e.tool_runs);
  if (e.model_calls !== undefined) eq("model_calls", record.model_calls, e.model_calls);
  if (e.prefix_changes) eq("prefix_changes", record.attempts.map((attempt) => attempt.prefix_change), e.prefix_changes);
  for (const [left, right] of e.same_fingerprint ?? []) eq(`same_fingerprint ${left}/${right}`, record.attempts[left]?.prefix_fingerprint === record.attempts[right]?.prefix_fingerprint, true);
  for (const [left, right] of e.different_fingerprint ?? []) eq(`different_fingerprint ${left}/${right}`, record.attempts[left]?.prefix_fingerprint !== record.attempts[right]?.prefix_fingerprint, true);
  if (e.compaction !== undefined) eq("compaction", record.attempts.some((attempt) => attempt.compaction), e.compaction);
  if (e.input_total_tokens !== undefined) eq("input_total_tokens", record.usage.counters.input_total_tokens, e.input_total_tokens);
  if (e.availability) eq("availability", record.usage.availability, e.availability);
  if (e.cache_outcomes) eq("cache_outcomes", record.attempts.flatMap((attempt) => attempt.cache_outcomes), e.cache_outcomes);
  if (e.resumes !== undefined) eq("resumes", record.resumes, e.resumes);
  if (e.pins_kept !== undefined) eq("pins_kept", record.pins_kept, e.pins_kept);
  if (e.usage_isolated !== undefined) eq("usage_isolated", record.usage_read_isolated, e.usage_isolated);
  if (e.skills_loaded !== undefined) eq("skills_loaded", record.attempts.reduce((sum, attempt) => sum + attempt.skills, 0), e.skills_loaded);
  return out;
}

export function caseChecks(c: WorkloadCase, record: CaseRecord): CheckOutcome[] {
  const named = c.checks.map((id) => (id === "CACHE_OPTION_REJECTED_CONTINUES" ? cacheRejectContinues(record) : INVARIANTS[id as InvariantId](record)));
  return [...expectations(c, record), ...named];
}

// ================================================================ lanes and result

export interface ProviderLane {
  state: "NOT_RUN";
  reason: "BENCH_BRIDGE_NOT_PROVIDER" | "BUDGET_NOT_APPROVED" | "ADAPTER_NOT_REGISTERED";
  gap: "BR-10";
}

/** Lane `provider` runs only when a person sets both switches and an adapter is registered; this harness registers none (BR-10). */
export function providerLane(env: Readonly<Record<string, string | undefined>>): ProviderLane {
  if (env.AI_NATIVE_BENCH_BRIDGE !== "provider") return { state: "NOT_RUN", reason: "BENCH_BRIDGE_NOT_PROVIDER", gap: "BR-10" };
  if (env.AI_NATIVE_BENCH_BUDGET_APPROVED !== "1") return { state: "NOT_RUN", reason: "BUDGET_NOT_APPROVED", gap: "BR-10" };
  return { state: "NOT_RUN", reason: "ADAPTER_NOT_REGISTERED", gap: "BR-10" };
}

/**
 * S11-K3 (CA-22): the provider lane as it runs. Behind the same two switches, a bridge module named by
 * `AI_NATIVE_SMOKE_BRIDGE_MODULE` is loaded exactly as the smoke runner loads it (`loadSmokeBridge`) and the
 * unscripted live checks run against it (`AI_NATIVE_SMOKE_LIVE_CHECKS`, default all; L4 needs a revoked handle).
 * No module → the S8 NOT_RUN `ADAPTER_NOT_REGISTERED`; a module that does not load → NOT_RUN with the loader's line.
 * Never a fixture number as provider evidence: the live result says `LIVE_UNSCRIPTED_CHECKS_ONLY`.
 */
export interface LiveProviderLane {
  state: "PASS" | "FAIL";
  reason: null;
  gap: "BR-10";
  evidence: "LIVE_UNSCRIPTED_CHECKS_ONLY";
  bridge_module: string;
  checks: Array<{ id: string; status: string; label: string; reason: string | null }>;
}
export interface UnloadableProviderLane { state: "NOT_RUN"; reason: "BRIDGE_MODULE_NOT_LOADABLE"; gap: "BR-10"; detail: string }

export async function providerLaneLive(env: Readonly<Record<string, string | undefined>>): Promise<ProviderLane | UnloadableProviderLane | LiveProviderLane> {
  const gate = providerLane(env);
  if (gate.reason !== "ADAPTER_NOT_REGISTERED" || !env.AI_NATIVE_SMOKE_BRIDGE_MODULE) return gate;
  const loaded = await loadSmokeBridge(env.AI_NATIVE_SMOKE_BRIDGE_MODULE);
  if (!loaded.make) return { state: "NOT_RUN", reason: "BRIDGE_MODULE_NOT_LOADABLE", gap: "BR-10", detail: (loaded.message ?? "").slice(0, 400) };
  const configured = liveCheckSettingsFromEnv(env);
  const settings = configured.enabled.size > 0 ? configured : { ...configured, enabled: new Set(LIVE_CHECK_IDS) };
  const results = await runLiveChecks({ lane: "BRIDGE", bridge: loaded.make, settings });
  return {
    state: results.some((row) => row.status === "FAIL") || !results.some((row) => row.status === "PASS") ? "FAIL" : "PASS",
    reason: null,
    gap: "BR-10",
    evidence: "LIVE_UNSCRIPTED_CHECKS_ONLY",
    bridge_module: loaded.path,
    checks: results.map(({ id, status, label, reason }) => ({ id, status, label, reason })),
  };
}

export interface CohortSummary {
  requests: number;
  cases: string[];
  metrics: AiNativeUsageMetrics;
  measured_tokens: { input_total: number | null; cache_read: number | null; output: number | null };
  estimated_context_tokens: number;
  cost: AiNativeUsageCost;
}

export interface BenchmarkResult {
  schema_version: "ai_native.benchmark_result.v1";
  status: "PROPOSED · FIXTURE ONLY";
  evidence: "FIXTURE_NOT_EVIDENCE";
  workload: { id: string; version: string; sha256: string; cases: number; groups: number };
  lanes: { fixture: { state: "PASS" | "FAIL"; bridge: string; runtime_label: "TEST_ADAPTER"; materializer: "PRESENT" | "NOT_PRESENT"; pricing: string };
    provider: ProviderLane | UnloadableProviderLane | LiveProviderLane /* S11-K3 */ };
  cases: Array<Omit<CaseRecord, "requests"> & { title: string; status: "PASS" | "FAIL"; checks: CheckOutcome[]; repeats: number; deterministic: boolean }>;
  cohorts: Record<AiNativeUsageCohort, CohortSummary>;
  invariants: Array<{ id: string; cases: number; pass: boolean }>;
  metric_definitions: Record<string, string>;
}

/** The comparable part of a record across repeats: no latency, no random ids. */
const stripLatency = (record: CaseRecord) => JSON.stringify({ ...record, fixture_latency_ms: 0, requests: record.requests.map(({ attempt_id: _id, ...rest }) => rest) });

/** Run every case (`repeats` times on a fresh harness each) and build the result document. */
export async function runWorkload(options: { workload?: Workload; sha256?: string; env?: Readonly<Record<string, string | undefined>>; materializer?: MaterializerClass | null } = {}): Promise<BenchmarkResult> {
  const loaded = options.workload ? { workload: options.workload, sha256: options.sha256 ?? "sha256:unknown" } : loadWorkload();
  const materializer = options.materializer === undefined ? await loadMaterializer() : options.materializer;
  const { workload } = loaded;
  const cases: BenchmarkResult["cases"] = [];
  const allRequests: MetricRequest[] = [];
  const records: CaseRecord[] = [];
  for (const c of workload.cases) {
    const runs: CaseRecord[] = [];
    for (let repeat = 0; repeat < Math.max(1, c.repeats); repeat += 1) runs.push(await runCase(c, { materializer }));
    const record = runs[0];
    records.push(record);
    allRequests.push(...record.requests);
    const checks = caseChecks(c, record);
    const deterministic = runs.every((run) => stripLatency(run) === stripLatency(record));
    const { requests: _requests, ...rest } = record;
    cases.push({ ...rest, title: c.title, status: checks.every((check) => check.pass) && deterministic ? "PASS" : "FAIL", checks, repeats: runs.length, deterministic });
  }
  const definition = {
    cacheSupportedProfiles: new Set(cacheSupportedProfiles()),
    warmRepeatCaseIds: new Set(workload.cohorts.WARM_REPEAT.members),
  };
  const cohorts = Object.fromEntries(AI_NATIVE_USAGE_COHORTS.map((cohort) => {
    const filter = cohortFilter(cohort, definition);
    const requests = allRequests.filter(filter);
    const caseIds = [...new Set(requests.map((request) => (request.case_id ?? "").split(":")[0]))].sort();
    const sum = (pick: (request: MetricRequest) => number | null) => requests.some((request) => pick(request) === null) ? null : requests.reduce((total, request) => total + (pick(request) as number), 0);
    const inCohort = records.filter((record) => caseIds.includes(record.case_id));
    return [cohort, {
      requests: requests.length,
      cases: caseIds,
      metrics: usageMetrics(requests),
      measured_tokens: { input_total: sum((request) => request.input_total_tokens), cache_read: sum((request) => request.cache_read_input_tokens), output: null },
      estimated_context_tokens: inCohort.flatMap((record) => record.attempts).reduce((total, attempt) => total + (attempt.token_estimate_total ?? 0), 0),
      cost: aggregateCost([], PRICING_ABSENT),
    } satisfies CohortSummary];
  })) as Record<AiNativeUsageCohort, CohortSummary>;
  for (const cohort of AI_NATIVE_USAGE_COHORTS) {
    const ids = new Set(cohorts[cohort].cases);
    const own = records.filter((record) => ids.has(record.case_id));
    cohorts[cohort].measured_tokens.output = own.some((record) => record.usage.counters.output_tokens === null) ? null
      : own.reduce((total, record) => total + (record.usage.counters.output_tokens as number), 0);
    cohorts[cohort].cost = own.length > 0 ? mergeCosts(own.map((record) => record.cost)) : aggregateCost([], PRICING_ABSENT);
  }
  const invariantIds = [...new Set(workload.cases.flatMap((c) => c.checks))].sort();
  return {
    schema_version: "ai_native.benchmark_result.v1",
    status: "PROPOSED · FIXTURE ONLY",
    evidence: "FIXTURE_NOT_EVIDENCE",
    workload: { id: workload.workload_id, version: workload.version, sha256: loaded.sha256, cases: workload.cases.length, groups: workload.groups.length },
    lanes: {
      fixture: { state: cases.every((row) => row.status === "PASS") ? "PASS" : "FAIL", bridge: "FixtureBridge behind ValidatingBridge (S8-B1)", runtime_label: "TEST_ADAPTER",
        materializer: materializer ? "PRESENT" : "NOT_PRESENT", pricing: "ABSENT · PRICING_NOT_CONFIGURED" },
      provider: await providerLaneLive(options.env ?? {}), // S11-K3 (CA-22): loads a bridge module behind the budget gate
    },
    cases,
    cohorts,
    invariants: invariantIds.map((id) => {
      const rows = cases.filter((row) => row.checks.some((check) => check.id === id));
      return { id, cases: rows.length, pass: rows.every((row) => row.checks.filter((check) => check.id === id).every((check) => check.pass)) };
    }),
    metric_definitions: {
      token_cache_read_rate: "sum(cache_read) / sum(input_total) over the requests in scope; UNKNOWN if any is unknown; NOT_APPLICABLE when the sum is 0",
      request_cache_hit_rate: "count(cache_read > 0) / count(requests whose cache read is known); UNKNOWN when none is known; NOT_APPLICABLE without requests",
      usage_observability: "count(requests with every counter known) / count(all requests, incl. started attempts without a receipt); NOT_APPLICABLE without requests",
      model_calls: "distinct (attempt, provider_request_ref) in the receipts",
      tool_rounds: "tool.call.completed events; tool_runs = executor calls (≤ tool calls)",
      fixture_latency_ms: "fixture-clock time of the case on the memory store (StepClock, 5 ms per clock read; FIXTURE_LATENCY, neither wall time nor provider latency)",
    },
  };
}

/** Cohort cost from case costs (each already an aggregate with its attempt counts). */
function mergeCosts(costs: readonly AiNativeUsageCost[]): AiNativeUsageCost {
  const attempts = costs.reduce((total, cost) => total + (cost.attempts ?? 0), 0);
  const priced = costs.reduce((total, cost) => total + (cost.priced_attempts ?? 0), 0);
  const reason = costs.find((cost) => cost.reason !== null)?.reason ?? null;
  if (priced > 0) throw new Error("the fixture lane runs without a pricing snapshot; a priced cohort needs exact sums, not merged decimals");
  return { state: "UNKNOWN", amount: null, currency: null, pricing_ref: null, pricing_version: null, reason: reason ?? "PRICING_NOT_CONFIGURED", priced_attempts: 0, attempts };
}

/** Profiles whose capability (the fixture the bridge answers) says cache SUPPORTED. */
export function cacheSupportedProfiles(): string[] {
  const capabilities = JSON.parse(readFileSync(resolve(DEFAULT_FIXTURE_DIR, "capabilities.json"), "utf8")) as { model_profiles: { model_profile_ref: string; cache: { support: string } }[] };
  return capabilities.model_profiles.filter((profile) => profile.cache.support === "SUPPORTED").map((profile) => profile.model_profile_ref);
}

/** Writes `results/fixture.json` only when a person sets AI_NATIVE_BENCH_WRITE=1; returns whether it wrote. */
export function maybeWriteResult(result: BenchmarkResult, env: Readonly<Record<string, string | undefined>>, path = RESULT_PATH): boolean {
  if (env.AI_NATIVE_BENCH_WRITE !== "1") return false;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(result, null, 2)}\n`);
  return true;
}
