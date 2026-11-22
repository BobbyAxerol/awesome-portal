/**
 * S5-B1 · experiments, plan revisions, compile and approval without a
 * database (DX-139…DX-145, DX-151, DX-153…DX-157; B1 cases only).
 *
 * Proves: the new ids, enums and OpenAPI components agree with zod; the seven
 * published samples validate against zod and the OpenAPI document; compile is
 * READY on a registered imported version and INCOMPLETE otherwise (an
 * unregistered workspace revision → `source.registration`, the built-in alpha
 * → PROFILE_NOT_IN_SCOPE, a non-ADMIN refusal verbatim, schema issue paths);
 * digests are stable under presentation and new under source / pins / window /
 * comparator change; the comparator separates the declared variable from a
 * confound; the plan head is compare-and-set; approve refuses a widened body,
 * a digest mismatch and a superseded revision, dedupes a double click into one
 * approval and one command, stops at the session allowance, refuses with the
 * upstream flags off before writing anything, answers `202 · dispatch intent ·
 * not a run` with `run: null`, hands the PortalUser to the dispatcher for that
 * call only (the signal is aborted when the request returns, also on a
 * timeout); an approval past its expiry reads EXPIRED; the setup mirror equals
 * `ResearchRunSetupController` on the same fixtures; the agent tool writes a
 * DRAFT only and the gateway refuses compile / approve / reconcile / retry /
 * unknown names; cards carry no metric or link; the snapshot axes and
 * affordances follow the plan; writes emit `snapshot.invalidated`
 * EXPERIMENT_CHANGED; routes 1–6 answer 404 with their flags off.
 */

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { createControlApiApp } from "../src/app";
import type { PortalUser } from "../src/domain";
import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeExperimentCompileService } from "../src/ai-native/experiments/compile.service";
import { compileProbePlan, PROBE_PLAN_BUDGET, type CompileFacts } from "../src/ai-native/experiments/compiler";
import { AiNativeApprovalRevokeService } from "../src/ai-native/experiments/dispatch/revoke.service";
import { AiNativeExperimentAxis, experimentAffordances } from "../src/ai-native/experiments/experiments.axis";
import * as x from "../src/ai-native/experiments/experiments.contract";
import { experimentsErrorDetails } from "../src/ai-native/experiments/experiments.errors";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import type { AiNativeDispatcher, AiNativeDispatchStartContext } from "../src/ai-native/experiments/experiments.ports";
import { AiNativeExperimentsService, type ExperimentsConfig } from "../src/ai-native/experiments/experiments.service";
import { AI_NATIVE_EXPERIMENT_TOOL_SERVICES } from "../src/ai-native/experiments/experiments.tools";
import { AI_NATIVE_TOOL_CATALOG, checkToolCall, toolsForMode } from "../src/ai-native/gateway/policy";
import { aiNativeToolRegistry } from "../src/ai-native/gateway/tool-registry";
import { AiNativeToolExecutor, type ToolExecutionContext } from "../src/ai-native/gateway/tools";
import { newAiNativeId } from "../src/ai-native/ids";
import { exposureRowsFor } from "../src/ai-native/profile/exposure.service";
import * as contract from "../src/ai-native/session.contract";
import type { AiNativeContextRef, AiNativeEvent } from "../src/ai-native/session.contract";
import { AiNativeMemoryStore } from "../src/ai-native/session.memory-store";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { EventRow } from "../src/ai-native/session.store";
import { IMPORTED_ALPHA_ADAPTER_CONTRACT_DIGEST, IMPORTED_ALPHA_ADAPTER_ID, IMPORTED_ALPHA_PROFILE } from "../src/research/imported-alpha.profile";
import { P04_DELTA_ADAPTER_CONTRACT_DIGEST, P04_DELTA_BINDING, P04_DELTA_DECLARED_CONTRACT } from "../src/research/p04-delta.binding";
import { researchPortalAdmission } from "../src/research/portal-admission";
import { ResearchRunCreateResponseSchema } from "../src/research/run-create.contract";
import { ResearchRunSetupController } from "../src/research/run-setup.controller";
import { AiNativeCommandReadService } from "../src/ai-native/experiments/dispatch/command-read.service";
import { AiNativeDispatcherService, type DispatchConfig } from "../src/ai-native/experiments/dispatch/dispatcher.service";
import { AiNativeCommandsService } from "../src/ai-native/experiments/dispatch/reconcile.service";
import { UnavailableCommandLookup } from "../src/ai-native/experiments/dispatch/run-admission.port";
import { ScriptedRunAuthority, throwing } from "./ai-native-faults.scripted-admission";
import { testConfig } from "./harness";
import { openApiValidator } from "./research-rf05-openapi";
import { w1Admin } from "./research-w1-wfo.fixture";

const DOCUMENT = "ai-native-session.openapi.json";
const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const openapi = JSON.parse(readFileSync(resolve(contractsRoot, "openapi", DOCUMENT), "utf8")) as {
  components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[]; enum?: string[] }> };
  paths: Record<string, Record<string, { operationId?: string }>>;
};
const fixture = (name: string) => JSON.parse(readFileSync(resolve(contractsRoot, "fixtures", name), "utf8")) as Record<string, unknown>;

const WS = "ws_xpt_a";
const OTHER_WS = "ws_xpt_b";
const USER = "usr_xpt_a";
const PEER = "usr_xpt_peer";
const actor = { actorUserId: USER, workspaceId: WS };
const peer = { actorUserId: PEER, workspaceId: WS };
const user = { ...w1Admin, userId: USER } as PortalUser;
const ALPHA = { alpha_id: "a_xpt_imported", alpha_version_id: "av_xpt_imported_1_0_0" };
const SOURCE_HEX = "c".repeat(64);
const CONFIG_DIGEST = "a".repeat(64);
let keySeq = 0;
const key = () => `xpt-key-${String(++keySeq).padStart(6, "0")}`;

const baseConfig: ExperimentsConfig = {
  FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true", FEATURE_AI_NATIVE_FIXTURE_RUNS: "false",
  FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", FEATURE_RESEARCH_PROGRESS: "true",
  AI_NATIVE_APPROVAL_TTL_MS: 1_800_000, AI_NATIVE_PROBE_ALLOWANCE: 3, AI_NATIVE_DISPATCH_TIMEOUT_MS: 30_000, AI_NATIVE_DISPATCH_LEASE_MS: 60_000,
} as ExperimentsConfig;

class StepClock extends AiNativeClock {
  constructor(public t = 1_790_800_000_000) {
    super();
  }
  override now(): number {
    this.t += 7;
    return this.t;
  }
}

const windows = {
  is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-06-08T00:00:00Z" },
  oos: { start: "2026-06-08T00:00:00Z", end_exclusive: "2026-06-15T00:00:00Z" },
  holdout: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-17T00:00:00Z" },
};
const data = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const spec = (over: Partial<x.AiNativeProbeSpecInput> = {}): x.AiNativeProbeSpecInput => ({
  source: { kind: "REGISTERED_ALPHA_VERSION", ...ALPHA, digest: `sha256:${SOURCE_HEX}` },
  data, windows, pins: { rsi_length: 14, entry_z: { decimal: "1.5" } }, random_seed: 7, baseline_run_id: null, ...over,
});
const parameterSpace = { rsi_length: { kind: "int", low: 2, high: 64 }, entry_z: { kind: "float", low: 0.5, high: 3 } } as unknown as CompileFacts["parameterSpace"];
const p17 = (refusals: { reason_code: string; field_path: string[] }[] = []) => ({
  profile_id: "p17.imported-signal-notional.v1", state: refusals.length ? "DISABLED" : "ENABLED", reason_code: refusals[0]?.reason_code ?? null, refusals,
  engine_release_id: (IMPORTED_ALPHA_PROFILE as { engine_release_id: string }).engine_release_id,
  execution_route: (IMPORTED_ALPHA_PROFILE as { execution_route: string }).execution_route,
  protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", trial_default: 1, seed_policy: "REQUIRED",
});
const facts = (over: Partial<CompileFacts> = {}): CompileFacts => ({
  source: { kind: "REGISTERED", ...ALPHA, built_in: false }, setup: { profiles: [p17()] } as never, parameterSpace, configDigest: CONFIG_DIGEST, baseline: null, ...over,
});

class FakeCompiler {
  next: (spec: x.AiNativeProbeSpec) => CompileFacts = () => facts();
  calls: Array<{ user: PortalUser }> = [];
  async facts(portalUser: PortalUser, _actor: unknown, probe: x.AiNativeProbeSpec) {
    this.calls.push({ user: portalUser });
    return this.next(probe);
  }
}

class RecordingDispatcher implements AiNativeDispatcher {
  calls: Array<{ commandId: string; user: PortalUser; requestId: string; context: AiNativeDispatchStartContext }> = [];
  constructor(private readonly behaviour: "settle" | "hang" = "settle") {}
  async start(commandId: string, portalUser: PortalUser, requestId: string, context: AiNativeDispatchStartContext) {
    this.calls.push({ commandId, user: portalUser, requestId, context });
    if (this.behaviour === "hang") return new Promise<never>(() => undefined);
    return { outcome: "SETTLED" as const, reason_code: null };
  }
}

function harness(options: { config?: Partial<ExperimentsConfig>; dispatcher?: AiNativeDispatcher; sessions?: AiNativeMemoryStore; fanout?: AiNativeEventsFanout } = {}) {
  const store = new AiNativeExperimentsMemoryStore();
  store.addMember(WS, USER);
  store.addMember(WS, PEER);
  store.addMember(OTHER_WS, "usr_xpt_b");
  const clock = new StepClock();
  const compiler = new FakeCompiler();
  const config = { ...baseConfig, ...options.config } as ExperimentsConfig;
  const service = new AiNativeExperimentsService(store, clock, config, compiler as never, options.sessions ?? null, options.fanout ?? null, options.dispatcher ?? null);
  return { store, clock, compiler, config, service };
}
type Harness = ReturnType<typeof harness>;

async function rejection(promise: Promise<unknown>): Promise<AiNativeError> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
}

async function readyExperiment(h: Harness, extra: { session_id?: string } = {}) {
  const { result } = await h.service.create(user, actor, { question: "Does the pinned RSI keep an OOS edge?", spec: spec(), idempotency_key: key(), ...extra });
  const plan = result.plan_revision!;
  expect(plan.compilation_status).toBe("READY_TO_APPROVE");
  return { experiment: result.experiment, plan };
}

const consent = { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false } as const;
const approveBody = (plan: x.AiNativePlanRevision, over: Record<string, unknown> = {}) => ({
  plan_revision_id: plan.plan_revision_id, execution_manifest_digest: plan.execution_manifest_digest!, node_ids: plan.nodes.map((node) => node.node_id),
  consent, idempotency_key: key(), ...over,
}) as x.AiNativeApprovalCreateRequest;

// ---------------------------------------------------------------- contract

describe("S5-B1 · contract (DX-140, DX-154, DX-157)", () => {
  it("mints and validates the experiment ids with their own length", () => {
    const cases: Array<[Parameters<typeof newAiNativeId>[0], z.ZodTypeAny, string]> = [
      ["xpt", contract.AiNativeExperimentIdSchema, "AiNativeExperimentId"], ["pl", contract.AiNativePlanRevisionIdSchema, "AiNativePlanRevisionId"],
      ["nod", contract.AiNativePlanNodeIdSchema, "AiNativePlanNodeId"], ["apv", contract.AiNativeApprovalIdSchema, "AiNativeApprovalId"],
      ["cmd", contract.AiNativeCommandIdSchema, "AiNativeCommandId"], ["dsa", contract.AiNativeDispatchAttemptIdSchema, "AiNativeDispatchAttemptId"],
      ["rcl", contract.AiNativeReconcileIdSchema, "AiNativeReconcileId"],
    ];
    for (const [prefix, schema, component] of cases) {
      const minted = newAiNativeId(prefix);
      expect(schema.safeParse(minted).success, minted).toBe(true);
      expect(schema.safeParse(`${minted}x`).success).toBe(false);
      openApiValidator(DOCUMENT, component).assert(minted);
    }
    expect(newAiNativeId("pl")).toHaveLength(23);
    expect(x.AiNativeClientIntentIdSchema.safeParse(`ainl.${newAiNativeId("cmd")}`).success).toBe(true);
  });

  it("carries the S5 enum additions without moving the S3 / S4 guards", () => {
    expect(contract.AiNativeEffectClassSchema.options).toEqual(expect.arrayContaining(["PREPARE_EXPERIMENT", "APPROVE_DISPATCH"]));
    expect(contract.AiNativeEffectClassSchema.options.slice(5, 6)).toEqual(["ANALYZE_BOUNDED"]);
    expect(contract.AiNativeContextRefKindSchema.options.slice(-3)).toEqual(["MARKET", "CLOCK", "RANGE"]);
    expect(contract.AiNativeContextRefKindSchema.options).toContain("EXPERIMENT");
    expect(contract.AiNativeActionIdSchema.options.slice(-4)).toEqual(["experiments.prepare", "experiments.approve", "commands.reconcile", "commands.retry_dispatch"]);
    // S7-B1 (DX-221) appends REVIEW_CHANGED after EXPERIMENT_CHANGED.
    // S8-B1 (DX-S8-B1-1) appends PROVIDER_CHANGED and CONSENT_CHANGED after REVIEW_CHANGED.
    // S10-B1 (BR-40, BR-78) appends ANALYSIS_CHANGED and SELECTION_CHANGED at the end: asserted by position relative to EXPERIMENT_CHANGED.
    const reasons = contract.AI_NATIVE_INVALIDATION_REASONS as readonly string[];
    expect(reasons.slice(reasons.indexOf("EXPERIMENT_CHANGED"), reasons.indexOf("EXPERIMENT_CHANGED") + 2)).toEqual(["EXPERIMENT_CHANGED", "REVIEW_CHANGED"]);
    expect(contract.AiNativeReadGroupSchema.options).toContain("workspace_experiment");
    for (const code of ["AI_NATIVE_EXPERIMENTS_NOT_ENABLED", "AI_NATIVE_DISPATCH_NOT_ENABLED", "PLAN_HEAD_CONFLICT", "PLAN_NOT_READY", "PLAN_SUPERSEDED",
      "PLAN_DIGEST_MISMATCH", "APPROVAL_NODE_MISMATCH", "APPROVAL_EXPIRED", "PROBE_ALLOWANCE_EXHAUSTED", "DISPATCH_DEPENDENCY_REQUIRED", "COMMAND_SEQ_CONFLICT",
      "COMMAND_NOT_RETRYABLE", "RECONCILE_NOT_APPLICABLE", "RETRY_NOT_YET", "EXPERIMENT_SOURCE_INVALID", "PROBE_PINS_INVALID", "PLAN_SETUP_UNAVAILABLE"]) {
      expect(contract.AI_NATIVE_ERROR_CODES as readonly string[], code).toContain(code);
    }
    expect(x.AI_NATIVE_APPROVAL_RECEIPT_LABEL).toBe("202 · dispatch intent · not a run");
  });

  it("agrees with the OpenAPI components key for key, required for required and enum for enum", () => {
    const exported = { ...x, ...contract } as unknown as Record<string, unknown>;
    let checked = 0;
    for (const [name, value] of Object.entries(exported)) {
      if (!name.endsWith("Schema") || !(value instanceof z.ZodType) || /V1(Request|Response)Schema$/.test(name)) continue;
      const component = name.slice(0, -6);
      const document = openapi.components.schemas[component];
      if (!document || !(`${name}` in x || ["AiNativeExperimentAxis", "AiNativePlanAxis", "AiNativeNodeAxis", "AiNativeRunAxis", "AiNativeExperimentPlanCard",
        "AiNativeApprovalAxis", "AiNativeCommandState", "AiNativeNodeState", "AiNativePlanCompilationStatus", "AiNativePlanDerived", "AiNativeEvidenceAxis"].includes(component))) continue;
      let inner: z.ZodTypeAny = value;
      while (inner instanceof z.ZodEffects) inner = inner._def.schema;
      if (inner instanceof z.ZodEnum) {
        expect(document.enum, component).toEqual(inner.options);
      } else if (inner instanceof z.ZodObject) {
        const shape = inner.shape as Record<string, z.ZodTypeAny>;
        expect(Object.keys(document.properties ?? {}).sort(), component).toEqual(Object.keys(shape).sort());
        expect([...(document.required ?? [])].sort(), component).toEqual(Object.entries(shape).filter(([, item]) => !item.isOptional()).map(([field]) => field).sort());
      }
      checked += 1;
    }
    expect(checked).toBeGreaterThan(40);
  });

  it("appends the nine operations once, each with Request and Response schema exports", () => {
    const ops = Object.values(openapi.paths).flatMap((methods) => Object.values(methods).map((operation) => operation.operationId));
    const nine = ["aiNativeExperimentCreateV1", "aiNativeExperimentListV1", "aiNativeExperimentGetV1", "aiNativePlanCompileV1", "aiNativePlanGetV1",
      "aiNativeExperimentApproveV1", "aiNativeCommandGetV1", "aiNativeCommandReconcileV1", "aiNativeCommandRetryDispatchV1"];
    for (const op of nine) {
      expect(ops.filter((item) => item === op), op).toHaveLength(1);
      const name = op[0]!.toUpperCase() + op.slice(1);
      expect((x as Record<string, unknown>)[`${name}RequestSchema`], name).toBeInstanceOf(z.ZodType);
      expect((x as Record<string, unknown>)[`${name}ResponseSchema`], name).toBeInstanceOf(z.ZodType);
    }
  });

  it("validates the seven published samples against zod and the OpenAPI document", () => {
    const dir = resolve(contractsRoot, "ai-native/experiments/samples");
    const files = readdirSync(dir).filter((file) => file.endsWith(".json") && !file.startsWith("batch-")).sort(); // S6-B1 batch samples are checked in ai-native-batch.spec.ts
    expect(files).toEqual(["admitted-evidence-pending.json", "approved-intent.json", "failed-before-admission.json", "incomplete.json", "outcome-unknown.json",
      "ready-to-approve.json", "waiting-resource.json"]);
    const component: Record<string, [string, z.ZodTypeAny]> = {
      aiNativeExperimentGetV1: ["AiNativeExperimentDetail", x.AiNativeExperimentGetV1ResponseSchema],
      aiNativePlanGetV1: ["AiNativePlanRevision", x.AiNativePlanGetV1ResponseSchema],
      aiNativeExperimentApproveV1: ["AiNativeApprovalReceipt", x.AiNativeExperimentApproveV1ResponseSchema],
      aiNativeCommandGetV1: ["AiNativeCommandRead", x.AiNativeCommandGetV1ResponseSchema],
    };
    for (const file of files) {
      const sample = JSON.parse(readFileSync(resolve(dir, file), "utf8")) as { runtime: string; responses: Record<string, unknown> };
      expect(sample.runtime, file).toBe("FIXTURE");
      for (const [op, body] of Object.entries(sample.responses)) {
        const [name, schema] = component[op]!;
        const parsed = schema.safeParse(body);
        expect(parsed.success, `${file} ${op}: ${parsed.success ? "" : JSON.stringify(parsed.error.issues)}`).toBe(true);
        openApiValidator(DOCUMENT, name).assert(body);
      }
    }
    const read = (file: string) => JSON.parse(readFileSync(resolve(dir, file), "utf8")).responses as Record<string, Record<string, unknown>>;
    expect(read("approved-intent.json").aiNativeExperimentApproveV1).toMatchObject({ run: null, label: x.AI_NATIVE_APPROVAL_RECEIPT_LABEL });
    const quota = fixture("research-preflight.quota.valid.json");
    expect((read("waiting-resource.json").aiNativeCommandGetV1 as { attempts: Array<{ outcome: { upstream: unknown } }> }).attempts[0]!.outcome.upstream).toEqual(quota);
    const incomplete = read("incomplete.json").aiNativePlanGetV1 as x.AiNativePlanRevision;
    expect(incomplete.refusals.map((row) => row.reason_code)).toContain("RESEARCH_RUN_CREATE_FORBIDDEN");
    const admitted = read("admitted-evidence-pending.json").aiNativeCommandGetV1 as x.AiNativeCommandRead;
    expect(admitted.observation.progress).toEqual({ native: fixture("research-progress.pinned-audit-overall.valid.json") });
    expect(admitted.observation.evidence.state).toBe("PENDING");
    // The reproduction fixture is a run-create request: its requested spec shape feeds the plan; the 202 body is the upstream response contract.
    expect(ResearchRunCreateResponseSchema.safeParse(admitted.attempts[0]!.outcome!.upstream).success).toBe(true);
    expect(admitted.run_id).toBe((admitted.attempts[0]!.outcome!.upstream as { run_id: string }).run_id);
    const reproduction = fixture("research-run-create.reproduction.valid.json") as { requested_spec: { windows: unknown; data: unknown } };
    const ready = read("ready-to-approve.json").aiNativePlanGetV1 as x.AiNativePlanRevision;
    expect(ready.nodes[0]!.requested_spec).toMatchObject({ windows: reproduction.requested_spec.windows, data: reproduction.requested_spec.data });
  });

  it("refuses a widened approval body and a non-literal consent", () => {
    const base = { plan_revision_id: newAiNativeId("pl"), execution_manifest_digest: `sha256:${"b".repeat(64)}`, node_ids: [newAiNativeId("nod")], consent, idempotency_key: key() };
    expect(x.AiNativeApprovalCreateRequestSchema.safeParse(base).success).toBe(true);
    for (const extra of [{ approved_by: USER }, { state: "VALID" }, { actor_user_id: USER }, { expires_at_utc_ms: 1 }]) {
      expect(x.AiNativeApprovalCreateRequestSchema.safeParse({ ...base, ...extra }).success, JSON.stringify(extra)).toBe(false);
    }
    expect(x.AiNativeApprovalCreateRequestSchema.safeParse({ ...base, consent: { ...consent, automatic_new_experiment: true } }).success).toBe(false);
    expect(x.AiNativeApprovalCreateRequestSchema.safeParse({ ...base, node_ids: [base.node_ids[0], base.node_ids[0]] }).success).toBe(false);
  });
});

// ---------------------------------------------------------------- compiler

describe("S5-B1 · compiler (DX-143, DX-144)", () => {
  const compile = (probe: x.AiNativeProbeSpec, over: Partial<CompileFacts> = {}, planRevisionId = "pl_aaaaaaaaaaaaaaaaaaaa") =>
    compileProbePlan({ experimentId: "xpt_aaaaaaaaaaaaaaaaaaaa", planRevisionId, spec: probe, facts: facts(over) });
  const probe = (over: Partial<x.AiNativeProbeSpecInput> = {}) => x.AiNativeProbeSpecSchema.parse(spec(over));

  it("is READY on a registered imported version with every declared pin, a seed and the published config digest", () => {
    const plan = compile(probe());
    expect(plan.compilation_status).toBe("READY_TO_APPROVE");
    expect(plan.requested_spec_digest).toMatch(/^[0-9a-f]{64}$/);
    expect(plan.node_manifest_digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(plan.execution_manifest_digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(plan.requested_spec).toMatchObject({ alpha_binding: ALPHA, data, windows, random_seed: 7, client: { config_digest: CONFIG_DIGEST } });
    expect(plan.comparability_absence_reason).toBe("SINGLE_NODE_NO_COMPARATOR");
    expect(plan.budget).toEqual(PROBE_PLAN_BUDGET);
  });

  it("is INCOMPLETE for an unregistered revision, the built-in alpha, a non-ADMIN refusal and schema issues", () => {
    const unregistered = compile(probe(), { source: { kind: "UNREGISTERED_WORKSPACE_REVISION" } });
    expect(unregistered.compilation_status).toBe("INCOMPLETE");
    expect(unregistered.missing).toContainEqual({ field_path: ["source", "registration"], reason_code: "SOURCE_REGISTRATION_REQUIRED" });
    const builtIn = compile(probe(), { source: { kind: "REGISTERED", ...ALPHA, built_in: true } });
    expect(builtIn.refusals).toContainEqual({ reason_code: "PROFILE_NOT_IN_SCOPE", field_path: ["alpha_binding"] });
    const forbidden = compile(probe(), { setup: { profiles: [p17([{ reason_code: "RESEARCH_RUN_CREATE_FORBIDDEN", field_path: ["alpha_binding"] }])] } as never });
    expect(forbidden.compilation_status).toBe("INCOMPLETE");
    expect(forbidden.refusals).toEqual([{ reason_code: "RESEARCH_RUN_CREATE_FORBIDDEN", field_path: ["alpha_binding"] }]);
    expect(forbidden.execution_manifest_digest).toBeNull();
    const nothing = compile(probe({ data: null, windows: null, random_seed: null, pins: { rsi_length: 14 } }));
    expect(nothing.missing.map((row) => row.reason_code)).toEqual(expect.arrayContaining(["PROBE_DATA_REQUIRED", "PROBE_WINDOWS_REQUIRED"]));
    const pins = compile(probe({ random_seed: null, pins: { rsi_length: 14, undeclared: 1 } }));
    expect(pins.missing).toEqual(expect.arrayContaining([
      { field_path: ["parameter_space_overrides", "entry_z"], reason_code: "IMPORTED_PARAMETER_PIN_REQUIRED" },
      { field_path: ["random_seed"], reason_code: "ALPHA_RANDOM_SEED_REQUIRED" }]));
    expect(pins.refusals).toContainEqual({ reason_code: "ALPHA_PARAMETER_NOT_DECLARED", field_path: ["parameter_space_overrides", "undeclared"] });
    const noDigest = compile(probe(), { configDigest: null });
    expect(noDigest.missing).toContainEqual({ field_path: ["client", "config_digest"], reason_code: "CONFIG_DIGEST_NOT_PUBLISHED" });
    const schema = compile(probe(), { source: { kind: "REGISTERED", alpha_id: "-not-an-identifier", alpha_version_id: ALPHA.alpha_version_id, built_in: false } });
    expect(schema.compilation_status).toBe("INCOMPLETE");
    expect(schema.missing).toContainEqual({ field_path: ["alpha_binding", "alpha_id"], reason_code: "REQUESTED_SPEC_INVALID" });
    expect(schema.requested_spec).toBeNull();
    const badData = compile(probe(), { dataIssues: [["data", "symbol"]] });
    expect(badData.missing).toContainEqual({ field_path: ["data", "symbol"], reason_code: "DATA_BINDING_INVALID" });
  });

  it("keeps the node digest stable under presentation and pin order; changes it with source, pins and windows (UXB-T033, T034)", () => {
    const a = compile(probe());
    const reordered = compile(probe({ pins: { entry_z: { decimal: "1.5" }, rsi_length: 14 } }));
    expect(reordered.requested_spec_digest).toBe(a.requested_spec_digest);
    expect(reordered.node_manifest_digest).toBe(a.node_manifest_digest);
    expect(reordered.execution_manifest_digest).toBe(a.execution_manifest_digest);
    const otherRevision = compile(probe(), {}, "pl_bbbbbbbbbbbbbbbbbbbb");
    expect(otherRevision.node_manifest_digest).toBe(a.node_manifest_digest);
    expect(otherRevision.execution_manifest_digest).not.toBe(a.execution_manifest_digest);
    const changes = [
      compile(probe(), { source: { kind: "REGISTERED", alpha_id: ALPHA.alpha_id, alpha_version_id: "av_xpt_imported_1_0_1", built_in: false } }),
      compile(probe({ pins: { rsi_length: 21, entry_z: { decimal: "1.5" } } })),
      compile(probe({ windows: { ...windows, holdout: { start: windows.holdout.start, end_exclusive: "2026-06-18T00:00:00Z" } } })),
    ];
    for (const changed of changes) {
      expect(changed.compilation_status).toBe("READY_TO_APPROVE");
      expect(changed.node_manifest_digest).not.toBe(a.node_manifest_digest);
    }
    const baselineSpec = a.requested_spec as unknown as Record<string, unknown>;
    const withComparator = compile(probe({ baseline_run_id: "rrun_" + "1".repeat(32) }),
      { baseline: { kind: "READ", run_id: "rrun_" + "1".repeat(32), requested_spec: baselineSpec, requested_spec_digest: a.requested_spec_digest!, alpha_version_id: ALPHA.alpha_version_id } });
    expect(withComparator.node_manifest_digest).toBe(a.node_manifest_digest);
    expect(withComparator.execution_manifest_digest).not.toBe(a.execution_manifest_digest);
  });

  it("separates the declared variable from a confound (UXB-T035, T036) and never calls an unread baseline comparable", () => {
    const base = compile(probe({ pins: { rsi_length: 21, entry_z: { decimal: "1.5" } } }));
    const runId = `rrun_${"2".repeat(32)}`;
    const read = (requested: Record<string, unknown>) => ({ kind: "READ" as const, run_id: runId, requested_spec: requested, requested_spec_digest: "d".repeat(64), alpha_version_id: ALPHA.alpha_version_id });
    const intended = compile(probe({ baseline_run_id: runId }), { baseline: read(base.requested_spec as never) });
    expect(intended.comparability).toMatchObject({ status: "COMPARABLE_FOR_QUESTION", intended_differences: ["parameter_space_overrides.rsi_length"], uncontrolled_differences: [] });
    expect(intended.compilation_status).toBe("READY_TO_APPROVE");
    const other = { ...(base.requested_spec as unknown as Record<string, unknown>), data: { ...data, timeframe: "4h" } };
    const confounded = compile(probe({ baseline_run_id: runId }), { baseline: read(other) });
    expect(confounded.comparability).toMatchObject({ status: "CONFOUNDED", uncontrolled_differences: ["data.timeframe"] });
    const unread = compile(probe({ baseline_run_id: runId }), { baseline: { kind: "NOT_READABLE", run_id: runId, reason_code: "RESEARCH_PROGRESS_NOT_FOUND" } });
    expect(unread.comparability?.status).toBe("INSUFFICIENT_BINDING");
    expect(unread.compilation_status).toBe("INCOMPLETE");
    expect(unread.missing).toContainEqual({ field_path: ["baseline_run_id"], reason_code: "RESEARCH_PROGRESS_NOT_FOUND" });
  });
});

// ---------------------------------------------------------------- service

describe("S5-B1 · experiments and plan revisions (DX-141, DX-142)", () => {
  it("creates an experiment with revision 1 compiled on the caller's session, replays a key and lets members read", async () => {
    const h = harness();
    const request = { question: "q?", spec: spec(), idempotency_key: key() };
    const first = await h.service.create(user, actor, request);
    expect(first.replayed).toBe(false);
    expect(first.result.experiment.head_plan_revision_id).toBe(first.result.plan_revision!.plan_revision_id);
    expect(h.compiler.calls).toHaveLength(1);
    expect(h.compiler.calls[0]!.user).toBe(user);
    const again = await h.service.create(user, actor, request);
    expect(again.replayed).toBe(true);
    expect(again.result.experiment.experiment_id).toBe(first.result.experiment.experiment_id);
    expect(h.compiler.calls).toHaveLength(1);
    const conflict = await rejection(h.service.create(user, actor, { ...request, question: "other" }));
    expect(conflict.code).toBe("AI_NATIVE_IDEMPOTENCY_CONFLICT");
    const read = await h.service.get(peer, first.result.experiment.experiment_id);
    expect(x.AiNativeExperimentDetailSchema.safeParse(read).success).toBe(true);
    expect(read.plan_revisions).toHaveLength(1);
    const page = await h.service.list(actor, {});
    expect(page.items.map((item) => item.experiment_id)).toEqual([first.result.experiment.experiment_id]);
    const foreign = await rejection(h.service.get({ actorUserId: "usr_xpt_b", workspaceId: OTHER_WS }, first.result.experiment.experiment_id));
    expect(foreign.status).toBe(404);
    const peerWrite = await rejection(h.service.compile(user, peer, first.result.experiment.experiment_id,
      { expected_head_plan_revision_id: first.result.plan_revision!.plan_revision_id, spec: spec(), idempotency_key: key() }));
    expect([403, 404]).toContain(peerWrite.status);
  });

  it("compare-and-sets the plan head: a stale expected head is 409 PLAN_HEAD_CONFLICT carrying the current head", async () => {
    const h = harness();
    const { result } = await h.service.create(user, actor, { question: "q?", idempotency_key: key() });
    const id = result.experiment.experiment_id;
    const one = await h.service.compile(user, actor, id, { expected_head_plan_revision_id: null, spec: spec(), idempotency_key: key() });
    expect(one.plan.seq).toBe(1);
    const stale = await rejection(h.service.compile(user, actor, id, { expected_head_plan_revision_id: null, spec: spec(), idempotency_key: key() }));
    expect(stale.code).toBe("PLAN_HEAD_CONFLICT");
    expect(experimentsErrorDetails(stale)).toEqual({ current_head_plan_revision_id: one.plan.plan_revision_id });
    const two = await h.service.compile(user, actor, id, { expected_head_plan_revision_id: one.plan.plan_revision_id, spec: spec({ random_seed: 8 }), idempotency_key: key() });
    expect(two.plan).toMatchObject({ seq: 2, parent_plan_revision_id: one.plan.plan_revision_id, derived: "CURRENT" });
    expect((await h.service.plan(actor, one.plan.plan_revision_id)).derived).toBe("SUPERSEDED");
    const pins = await rejection(h.service.compile(user, actor, id, { expected_head_plan_revision_id: two.plan.plan_revision_id,
      spec: spec({ pins: Object.fromEntries(Array.from({ length: 13 }, (_, index) => [`p${index}`, index])) }), idempotency_key: key() }));
    expect(pins.code).toBe("PROBE_PINS_INVALID");
  });
});

describe("S5-B1 · approval (DX-145, DX-151, DX-155, Q-02)", () => {
  it("answers 202 · dispatch intent · not a run with run: null, after handing the PortalUser to the dispatcher for that call only", async () => {
    const dispatcher = new RecordingDispatcher();
    const h = harness({ dispatcher });
    const { experiment, plan } = await readyExperiment(h);
    const { receipt, replayed } = await h.service.approve(user, actor, experiment.experiment_id, approveBody(plan), "req-xpt-1");
    expect(replayed).toBe(false);
    expect(x.AiNativeApprovalReceiptSchema.safeParse(receipt).success).toBe(true);
    expect(receipt).toMatchObject({ label: "202 · dispatch intent · not a run", run: null, replayed: false, dispatch: { outcome: "SETTLED" } });
    expect(receipt.approval).toMatchObject({ plan_revision_id: plan.plan_revision_id, actor_user_id: USER, effective: "VALID", consent });
    expect(receipt.approval.expires_at_utc_ms - receipt.approval.issued_at_utc_ms).toBe(1_800_000);
    expect(receipt.command).toMatchObject({ state: "READY", run_id: null, client_intent_id: `ainl.${receipt.command.command_id}` });
    expect(dispatcher.calls).toHaveLength(1);
    const call = dispatcher.calls[0]!;
    expect(call).toMatchObject({ commandId: receipt.command.command_id, requestId: "req-xpt-1", context: { actor, fencingToken: 1 } });
    expect(call.user).toBe(user);
    expect(call.context.signal.aborted).toBe(true);
    expect(JSON.stringify(h.store.state)).not.toContain(user.username);
  });

  it("ships NotStartedDispatcher by default (command stays READY) and bounds a hanging dispatcher by the timeout", async () => {
    const h = harness();
    const { experiment, plan } = await readyExperiment(h);
    const { receipt } = await h.service.approve(user, actor, experiment.experiment_id, approveBody(plan), "req-xpt-2");
    expect(receipt.dispatch).toEqual({ outcome: "NOT_STARTED", reason_code: "DISPATCHER_NOT_BOUND" });
    expect(receipt.command.state).toBe("READY");
    const hanging = new RecordingDispatcher("hang");
    const slow = harness({ dispatcher: hanging, config: { AI_NATIVE_DISPATCH_TIMEOUT_MS: 15 } });
    const ready = await readyExperiment(slow);
    const timed = await slow.service.approve(user, actor, ready.experiment.experiment_id, approveBody(ready.plan), "req-xpt-3");
    expect(timed.receipt.dispatch).toEqual({ outcome: "TIMED_OUT", reason_code: "DISPATCH_TIMEOUT" });
    expect(timed.receipt.run).toBeNull();
    expect(hanging.calls[0]!.context.signal.aborted).toBe(true);
  });

  it("refuses a digest mismatch, a node mismatch, an incomplete plan and a superseded revision", async () => {
    const h = harness();
    const { experiment, plan } = await readyExperiment(h);
    const mismatch = await rejection(h.service.approve(user, actor, experiment.experiment_id, approveBody(plan, { execution_manifest_digest: `sha256:${"e".repeat(64)}` }), "r"));
    expect(mismatch.code).toBe("PLAN_DIGEST_MISMATCH");
    const nodes = await rejection(h.service.approve(user, actor, experiment.experiment_id, approveBody(plan, { node_ids: [newAiNativeId("nod")] }), "r"));
    expect(nodes.code).toBe("APPROVAL_NODE_MISMATCH");
    const next = await h.service.compile(user, actor, experiment.experiment_id, { expected_head_plan_revision_id: plan.plan_revision_id, spec: spec({ random_seed: 9 }), idempotency_key: key() });
    const superseded = await rejection(h.service.approve(user, actor, experiment.experiment_id, approveBody(plan), "r"));
    expect(superseded.code).toBe("PLAN_SUPERSEDED");
    h.compiler.next = () => facts({ configDigest: null });
    const incomplete = await h.service.compile(user, actor, experiment.experiment_id, { expected_head_plan_revision_id: next.plan.plan_revision_id, spec: spec(), idempotency_key: key() });
    expect(incomplete.plan.compilation_status).toBe("INCOMPLETE");
    const notReady = await rejection(h.service.approve(user, actor, experiment.experiment_id,
      approveBody(incomplete.plan, { execution_manifest_digest: `sha256:${"f".repeat(64)}`, node_ids: [newAiNativeId("nod")] }), "r"));
    expect(["PLAN_NOT_READY", "PLAN_DIGEST_MISMATCH"]).toContain(notReady.code);
    expect(h.store.state.approvals).toHaveLength(0);
  });

  it("dedupes a double click into one approval and one command (UXB-T041), also when both clicks race", async () => {
    const h = harness();
    const { experiment, plan } = await readyExperiment(h);
    const first = await h.service.approve(user, actor, experiment.experiment_id, approveBody(plan), "r1");
    const second = await h.service.approve(user, actor, experiment.experiment_id, approveBody(plan), "r2");
    expect(second.replayed).toBe(true);
    expect(second.receipt.approval.approval_id).toBe(first.receipt.approval.approval_id);
    expect(second.receipt.command.command_id).toBe(first.receipt.command.command_id);
    expect(second.receipt.dispatch.outcome).toBe("SKIPPED_REPLAY");
    expect([h.store.state.approvals.length, h.store.state.commands.length]).toEqual([1, 1]);

    const race = harness();
    const ready = await readyExperiment(race);
    race.store.concurrent = true;
    const both = await Promise.all([
      race.service.approve(user, actor, ready.experiment.experiment_id, approveBody(ready.plan), "r3"),
      race.service.approve(user, actor, ready.experiment.experiment_id, approveBody(ready.plan), "r4"),
    ]);
    expect(new Set(both.map((item) => item.receipt.approval.approval_id)).size).toBe(1);
    expect([race.store.state.approvals.length, race.store.state.commands.length]).toEqual([1, 1]);
  });

  it("stops at the session probe allowance (DX-151)", async () => {
    const h = harness({ config: { AI_NATIVE_PROBE_ALLOWANCE: 1 } });
    const sessionId = newAiNativeId("ses");
    h.store.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER });
    const a = await readyExperiment(h, { session_id: sessionId });
    await h.service.approve(user, actor, a.experiment.experiment_id, approveBody(a.plan), "r");
    const b = await readyExperiment(h, { session_id: sessionId });
    const exhausted = await rejection(h.service.approve(user, actor, b.experiment.experiment_id, approveBody(b.plan), "r"));
    expect(exhausted.code).toBe("PROBE_ALLOWANCE_EXHAUSTED");
    expect(h.store.state.approvals).toHaveLength(1);
  });

  it("refuses 409 DISPATCH_DEPENDENCY_REQUIRED with the upstream flags off before writing anything (DX-155)", async () => {
    const h = harness({ config: { FEATURE_RESEARCH_IMPORTED_EXECUTION: "false", FEATURE_RESEARCH_PROGRESS: "false" } });
    const { experiment, plan } = await readyExperiment(h);
    const receipts = h.store.state.receipts.length;
    const refused = await rejection(h.service.approve(user, actor, experiment.experiment_id, approveBody(plan), "r"));
    expect(refused).toMatchObject({ code: "DISPATCH_DEPENDENCY_REQUIRED", status: 409 });
    expect(experimentsErrorDetails(refused)).toEqual({ flags: ["FEATURE_RESEARCH_IMPORTED_EXECUTION", "FEATURE_RESEARCH_PROGRESS"] });
    expect([h.store.state.approvals.length, h.store.state.commands.length, h.store.state.receipts.length]).toEqual([0, 0, receipts]);
    const fixture = harness({ config: { FEATURE_AI_NATIVE_FIXTURE_RUNS: "true", FEATURE_RESEARCH_PROGRESS: "false" } });
    expect(fixture.service.missingDependencyFlags()).toEqual([]);
  });

  it("reads an approval past its expiry as EXPIRED (computed, never stored)", async () => {
    const h = harness();
    const { experiment, plan } = await readyExperiment(h);
    await h.service.approve(user, actor, experiment.experiment_id, approveBody(plan, { requested_valid_until_utc_ms: h.clock.t + 60_000 }), "r");
    expect((await h.service.get(actor, experiment.experiment_id)).approvals[0]!.effective).toBe("VALID");
    h.clock.t += 120_000;
    const later = await h.service.get(actor, experiment.experiment_id);
    expect(later.approvals[0]!.effective).toBe("EXPIRED");
    expect(JSON.stringify(h.store.state.approvals)).not.toContain("EXPIRED");
  });
});

// -------------------------------------------------------- compile service

describe("S5-B1 · compile service upstream reads (DX-143, BR-65)", () => {
  const read = fixture;
  const config = { FEATURE_RESEARCH_RUN_PRODUCER: "true", FEATURE_RESEARCH_WFO_PROFILE: "true", FEATURE_RESEARCH_PREVIEW_LONG_WFO: "true",
    FEATURE_RESEARCH_IMPORTED_EXECUTION: "true", PORTAL_PUBLIC_ORIGIN: "https://research.test" } as never;
  const admission = researchPortalAdmission(config, { release_id: "er_quantbt_111", verified: true });
  const declaration = { ...P04_DELTA_DECLARED_CONTRACT, schema_version: "research.alpha-source.v1", determinism: { seed_required: true } };
  const version = { alphaId: ALPHA.alpha_id, alphaVersionId: ALPHA.alpha_version_id, lifecycleState: "DRAFT" as const, declaredContract: declaration,
    entrypoint: P04_DELTA_DECLARED_CONTRACT.entrypoint, sourceDigest: SOURCE_HEX,
    binding: { ...P04_DELTA_BINDING, adapterId: IMPORTED_ALPHA_ADAPTER_ID, contractDigest: IMPORTED_ALPHA_ADAPTER_CONTRACT_DIGEST } };
  void P04_DELTA_ADAPTER_CONTRACT_DIGEST;
  const atlas = () => {
    const value = read("research-foundation.atlas-current.valid.json") as Record<string, unknown>;
    value.portal_admission = admission;
    return value;
  };

  it("mirrors ResearchRunSetupController.load on the same fixtures (copy risk BR-65)", async () => {
    const load = vi.fn(async () => version);
    const atlasRead = vi.fn(async () => atlas());
    const catalog = vi.fn(async () => read("research-dataset-catalog.v2.healthy.valid.json"));
    const controller = new ResearchRunSetupController({ loadRunAdapterEligibility: load } as never, { isMember: async () => true } as never,
      { atlas: atlasRead } as never, { catalog, suggest: vi.fn() } as never, config);
    const context = { workspace_id: WS, alpha_id: ALPHA.alpha_id, alpha_version_id: ALPHA.alpha_version_id, ...data };
    const expected = await controller.options({ portalUser: user, portalWorkspaceId: WS } as never, context, { header: vi.fn() } as never);
    const service = new AiNativeExperimentCompileService({ loadRunAdapterEligibility: load } as never, { atlas: atlasRead } as never, { catalog } as never,
      { requestedSpec: vi.fn() } as never, config);
    const mine = await service.setupOptions(user, { workspaceId: WS, actorUserId: USER }, version as never, { alpha_id: ALPHA.alpha_id, alpha_version_id: ALPHA.alpha_version_id, ...data });
    expect(mine.setup).toEqual(expected);
    expect(atlasRead).toHaveBeenLastCalledWith(user, {});
    expect(catalog).toHaveBeenLastCalledWith(user);
    const profile = mine.setup.profiles.find((row) => row.profile_id === "p17.imported-signal-notional.v1");
    expect(profile?.state).toBe("ENABLED");
    const denied = await service.setupOptions({ ...user, role: "USER" } as PortalUser, { workspaceId: WS, actorUserId: USER }, version as never,
      { alpha_id: ALPHA.alpha_id, alpha_version_id: ALPHA.alpha_version_id, ...data });
    const refused = denied.setup.profiles.find((row) => row.profile_id === "p17.imported-signal-notional.v1");
    expect(refused?.state).toBe("DISABLED");
  });

  it("reads facts on the caller's session and never preflights; resolves an agent source scope-only", async () => {
    const load = vi.fn(async () => version);
    const preflight = vi.fn();
    const service = new AiNativeExperimentCompileService({ loadRunAdapterEligibility: load, preflight } as never, { atlas: async () => atlas() } as never,
      { catalog: async () => read("research-dataset-catalog.v2.healthy.valid.json") } as never, { requestedSpec: vi.fn() } as never, config);
    const probe = x.AiNativeProbeSpecSchema.parse(spec());
    const got = await service.facts(user, actor, probe);
    expect(got.source).toEqual({ kind: "REGISTERED", ...ALPHA, built_in: false });
    expect(got.setup?.profiles.some((row) => row.profile_id === "p17.imported-signal-notional.v1")).toBe(true);
    expect(preflight).not.toHaveBeenCalled();
    const source = await service.agentSource(actor, ALPHA);
    expect(source).toEqual({ kind: "REGISTERED_ALPHA_VERSION", ...ALPHA, digest: `sha256:${SOURCE_HEX}` });
    const builtIn = await rejection(service.agentSource(actor, { alpha_id: P04_DELTA_BINDING.alphaId, alpha_version_id: P04_DELTA_BINDING.alphaVersionId }));
    expect(builtIn.code).toBe("EXPERIMENT_SOURCE_INVALID");
    const drifted = await rejection(service.facts(user, actor, { ...probe, source: { ...probe.source, digest: `sha256:${"9".repeat(64)}` } as never }));
    expect(drifted.code).toBe("EXPERIMENT_SOURCE_INVALID");
  });
});

// ------------------------------------------------------------------ tools

describe("S5-B1 · agent tools (DX-153, HF-V1-09, HF-V1-21)", () => {
  const context = (pins: AiNativeContextRef[]): ToolExecutionContext => ({ contextRevision: 1, manifest: {} as never, pinnedRefs: pins, actorUserId: USER, workspaceId: WS,
    nowUtcMs: 1_790_900_000_000, taskId: newAiNativeId("tsk"), turnId: newAiNativeId("trn"), attemptId: newAiNativeId("att"), toolCallId: "tc_xpt01" });
  const tools = (h: Harness) => new AiNativeToolExecutor(null, { get: <T>(token: symbol) => (token === AI_NATIVE_EXPERIMENT_TOOL_SERVICES
    ? ({ experiments: h.service, sources: { agentSource: async (_a: unknown, source: typeof ALPHA) => ({ kind: "REGISTERED_ALPHA_VERSION", ...source, digest: `sha256:${SOURCE_HEX}` }) } } as T)
    : null) });
  const prepareArgs = { question: "Does the pinned RSI keep an OOS edge?", source: ALPHA, data, windows, pins: { rsi_length: 14 }, random_seed: 7 };

  it("appends two catalog rows and refuses compile, approve, reconcile, retry and unknown names at the gateway", () => {
    const rows = AI_NATIVE_TOOL_CATALOG.filter((tool) => tool.name.startsWith("experiments."));
    expect(rows.map((tool) => [tool.name, tool.effect_class])).toEqual([["experiments.prepare", "PREPARE_EXPERIMENT"], ["experiments.read", "READ_AUTHORIZED"],
      // S6-B1 (DX-185): two more rows, DRAFT plans only.
      ["experiments.steer", "PREPARE_EXPERIMENT"], ["experiments.review_remaining", "PREPARE_EXPERIMENT"]]);
    for (const tool of rows) expect(aiNativeToolRegistry()[tool.name], tool.name).toBeDefined();
    for (const mode of ["ASK", "BUILD"] as const) expect(toolsForMode(mode).map((tool) => tool.name)).toEqual(expect.arrayContaining(["experiments.prepare", "experiments.read"]));
    for (const name of ["experiments.approve", "experiments.compile", "plans.compile", "commands.reconcile", "commands.retry_dispatch", "commands.dispatch", "experiments.unknown"]) {
      for (const mode of ["ASK", "BUILD"] as const) {
        expect(checkToolCall({ name, arguments: { experiment_id: newAiNativeId("xpt") }, arguments_complete: true }, mode), name)
          .toMatchObject({ ok: false, outcome: "DENIED", failure_code: "TOOL_NOT_IN_CATALOG" });
      }
    }
    expect(checkToolCall({ name: "experiments.prepare", arguments: { ...prepareArgs, workspace_id: WS }, arguments_complete: true }, "ASK"))
      .toMatchObject({ ok: false, failure_code: "TOOL_ARGUMENTS_INVALID" });
    expect(checkToolCall({ name: "experiments.prepare", arguments: prepareArgs, arguments_complete: true }, "ASK")).toMatchObject({ ok: true });
  });

  it("writes a DRAFT plan only, with an EXPERIMENT_PLAN card that carries no metric or link", async () => {
    const h = harness();
    const executor = tools(h);
    await expect(executor.execute("experiments.prepare", prepareArgs, context([]))).rejects.toMatchObject({ outcome: "DENIED", failureCode: "TOOL_REF_NOT_PINNED" });
    const pins = [{ ref_kind: "ALPHA", ref: ALPHA.alpha_id } as AiNativeContextRef];
    const out = await executor.execute("experiments.prepare", prepareArgs, context(pins));
    expect(contract.AiNativeExperimentPlanCardSchema.safeParse(out.card).success).toBe(true);
    expect(out.card).toMatchObject({ kind: "EXPERIMENT_PLAN", compilation_status: "DRAFT" });
    expect(JSON.stringify(out.card)).not.toMatch(/https?:|href|sharpe|return|rrun_|open_path/i);
    expect(h.compiler.calls).toHaveLength(0);
    expect(h.store.state.revisions.map((row) => row.compilation_status)).toEqual(["DRAFT"]);
    expect([h.store.state.nodes.length, h.store.state.approvals.length, h.store.state.commands.length]).toEqual([0, 0, 0]);
    const card = out.card as contract.AiNativeExperimentPlanCard;
    const event = { type: "tool.call.completed", task_id: null, turn_id: null, payload: { card, tool_call_id: "tc_1", truncated: false } } as unknown as EventRow;
    expect(exposureRowsFor({ session_id: "ses_aaaaaaaaaaaaaaaaaaaa", workspace_id: WS }, [event], 1)).toEqual([]);

    await expect(executor.execute("experiments.read", { experiment_id: card.experiment_id }, context(pins))).rejects.toMatchObject({ failureCode: "TOOL_REF_NOT_PINNED" });
    const both = [...pins, { ref_kind: "EXPERIMENT", ref: card.experiment_id } as AiNativeContextRef];
    const read = await executor.execute("experiments.read", { experiment_id: card.experiment_id }, context(both));
    expect(read.card).toMatchObject({ kind: "READ_RECEIPT", group: "workspace_experiment", operation_id: "aiNativeExperimentGetV1", ref: { experiment_id: card.experiment_id, revision: card.plan_revision_id } });
    expect(read.content.length).toBeLessThanOrEqual(8_192);
    const revised = await executor.execute("experiments.prepare", { ...prepareArgs, experiment_id: card.experiment_id, supersedes_plan_revision_id: card.plan_revision_id }, context(both));
    expect((revised.card as contract.AiNativeExperimentPlanCard).plan_revision_id).not.toBe(card.plan_revision_id);
    await expect(executor.execute("experiments.prepare", { ...prepareArgs, experiment_id: card.experiment_id, supersedes_plan_revision_id: card.plan_revision_id }, context(both)))
      .rejects.toMatchObject({ failureCode: "PLAN_HEAD_CONFLICT" });
  });

  it("fails typed and writes nothing while the experiments flag is off", async () => {
    const h = harness({ config: { FEATURE_AI_NATIVE_EXPERIMENTS: "false" } });
    await expect(tools(h).execute("experiments.prepare", prepareArgs, context([{ ref_kind: "ALPHA", ref: ALPHA.alpha_id } as AiNativeContextRef])))
      .rejects.toMatchObject({ failureCode: "AI_NATIVE_EXPERIMENTS_NOT_ENABLED" });
    expect(h.store.state.experiments).toHaveLength(0);
  });
});

// --------------------------------------------- B1-F1 expired, never-sent refund

describe("B1-F1 · an expired, never-sent command settles to FAILED_BEFORE_ADMISSION APPROVAL_EXPIRED and is refunded", () => {
  class ManualClock extends AiNativeClock {
    constructor(public t = 1_790_950_000_000) {
      super();
    }
    override now(): number {
      return this.t;
    }
  }
  function world(options: { bound?: boolean } = {}) {
    const store = new AiNativeExperimentsMemoryStore();
    store.addMember(WS, USER);
    const sessionId = newAiNativeId("ses");
    store.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER });
    const clock = new ManualClock();
    const config = { ...baseConfig, AI_NATIVE_DISPATCH_TIMEOUT_MS: 2_000 } as ExperimentsConfig & DispatchConfig;
    const authority = new ScriptedRunAuthority(clock, ALPHA.alpha_version_id);
    const dispatcher = new AiNativeDispatcherService(store, clock, config, authority);
    const compiler = new FakeCompiler();
    compiler.next = () => facts({ parameterSpace: { rsi_length: { kind: "int", low: 2, high: 64 } } as never });
    const experiments = new AiNativeExperimentsService(store, clock, config, compiler as never, null, null, options.bound === false ? null : dispatcher);
    const commands = new AiNativeCommandsService(store, clock, dispatcher, new UnavailableCommandLookup(), experiments);
    const reads = new AiNativeCommandReadService(store, clock, authority);
    const usage = () => store.withActor(actor, "read", (tx) => tx.sessionProbeUsage(WS, sessionId));
    const last = (commandId: string) => store.state.states.filter((row) => row.command_id === commandId).sort((l, r) => l.seq - r.seq).at(-1)!;
    async function approved() {
      const { result } = await experiments.create(user, actor, { question: "q?", session_id: sessionId,
        spec: { ...spec(), pins: { rsi_length: 14 } }, idempotency_key: key() });
      const plan = result.plan_revision!;
      const body = approveBody(plan, { requested_valid_until_utc_ms: clock.t + 120_000 });
      const { receipt } = await experiments.approve(user, actor, result.experiment.experiment_id, body, `req-${key()}`);
      return { experimentId: result.experiment.experiment_id, plan, receipt, commandId: receipt.command.command_id };
    }
    return { store, clock, authority, experiments, commands, reads, usage, last, approved };
  }

  it("READY (crash window W1): a read after expiry settles it, refunds the allowance and fences out the old token", async () => {
    const w = world({ bound: false });
    const { experimentId, commandId, receipt } = await w.approved();
    expect(receipt.command.state).toBe("READY");
    expect(await w.usage()).toBe(1);
    const before = w.store.state.commands.find((row) => row.command_id === commandId)!.fencing_token;
    w.clock.t += 10 * 60_000;
    const detail = await w.experiments.get(actor, experimentId);
    expect(detail.commands[0]).toMatchObject({ state: "FAILED_BEFORE_ADMISSION", reason_code: "APPROVAL_EXPIRED", retry_class: "REAUTHORIZE_REQUIRED" });
    expect(w.last(commandId)).toMatchObject({ state: "FAILED_BEFORE_ADMISSION", reason_code: "APPROVAL_EXPIRED", fencing_token: before + 1 });
    expect(w.store.state.commands.find((row) => row.command_id === commandId)).toMatchObject({ fencing_token: before + 1, lease_owner: null });
    expect(await w.usage()).toBe(0);
    expect(detail.probe_allowance.used).toBe(0);
    const again = await w.experiments.get(actor, experimentId);
    expect(again.commands[0]!.seq).toBe(detail.commands[0]!.seq);
    expect(w.authority.count("preflight") + w.authority.count("create")).toBe(0);
  });

  it("READY: retry after expiry still answers 409 APPROVAL_EXPIRED, and the command is settled and refunded", async () => {
    const w = world({ bound: false });
    const { commandId } = await w.approved();
    w.clock.t += 10 * 60_000;
    const refused = await rejection(w.commands.retryDispatch(user, actor, commandId, { expected_command_seq: w.last(commandId).seq, idempotency_key: key() }, "req-r"));
    expect(refused.code).toBe("APPROVAL_EXPIRED");
    expect(w.last(commandId)).toMatchObject({ state: "FAILED_BEFORE_ADMISSION", reason_code: "APPROVAL_EXPIRED" });
    expect(await w.usage()).toBe(0);
  });

  it("WAITING_RESOURCE: approving again, reconciling or reading the command after expiry settles it and refunds", async () => {
    const w = world();
    w.authority.preflight503(30);
    const { experimentId, plan, receipt, commandId } = await w.approved();
    expect(receipt.command.state).toBe("WAITING_RESOURCE");
    expect(await w.usage()).toBe(1);
    w.clock.t += 10 * 60_000;
    const refused = await rejection(w.commands.reconcile(user, actor, commandId, { expected_command_seq: w.last(commandId).seq, idempotency_key: key() }, "req-c"));
    expect(refused.code).toBe("RECONCILE_NOT_APPLICABLE");
    expect(w.last(commandId)).toMatchObject({ state: "FAILED_BEFORE_ADMISSION", reason_code: "APPROVAL_EXPIRED" });
    expect(await w.usage()).toBe(0);
    const dedupe = await w.experiments.approve(user, actor, experimentId, approveBody(plan), "req-again");
    expect(dedupe.receipt.command).toMatchObject({ state: "FAILED_BEFORE_ADMISSION", reason_code: "APPROVAL_EXPIRED" });
    const read = await w.reads.read(user, actor, commandId);
    expect(read).toMatchObject({ state: "FAILED_BEFORE_ADMISSION", run_id: null });
    expect(w.store.state.states.filter((row) => row.command_id === commandId && row.state === "FAILED_BEFORE_ADMISSION")).toHaveLength(1);
    expect(w.authority.count("create")).toBe(0);
  });

  it("never settles a command with a sent attempt: it stays as it is and stays charged", async () => {
    const w = world();
    w.authority.script({ beforeCommit: throwing(409, "RESEARCH_RUN_PREFLIGHT_STALE") });
    const { experimentId, commandId } = await w.approved();
    expect(w.store.state.attempts.filter((row) => row.command_id === commandId && row.sent_at_utc_ms !== null).length).toBeGreaterThan(0);
    const stateBefore = w.last(commandId);
    expect(stateBefore.state).toBe("READY"); // RETRYABLE_BEFORE_ADMISSION after a sent create (preflight stale, ordinal 1)
    expect(await w.usage()).toBe(1);
    w.clock.t += 10 * 60_000;
    await w.experiments.get(actor, experimentId);
    await w.reads.read(user, actor, commandId);
    await w.commands.retryDispatch(user, actor, commandId, { expected_command_seq: w.last(commandId).seq, idempotency_key: key() }, "req-r").catch(() => null);
    expect(w.last(commandId)).toMatchObject({ seq: stateBefore.seq, state: stateBefore.state });
    expect(w.last(commandId).reason_code).not.toBe("APPROVAL_EXPIRED");
    expect(await w.usage()).toBe(1);
  });
});

// ------------------------------------------------------ axes and invalidation

describe("S5-B1 · snapshot axes, affordances and invalidation (DX-154)", () => {
  it("projects plan / approval / node / run / evidence and the experiment counts; approve is APPROVAL with closed reasons", async () => {
    const h = harness();
    const sessionId = newAiNativeId("ses");
    h.store.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER });
    const axis = new AiNativeExperimentAxis(h.store, h.service, h.clock);
    const empty = await axis.read(USER, WS, sessionId, 1);
    expect(empty?.axes).toEqual({ approval: "NONE", plan: null, node: null, run: null, evidence: "UNBOUND" });
    const { experiment, plan } = await readyExperiment(h, { session_id: sessionId });
    const before = await axis.read(USER, WS, sessionId, 2);
    const approve = before!.actions.find((item) => item.action_id === "experiments.approve")!;
    expect(approve).toMatchObject({ enabled: true, approval_requirement: "APPROVAL", effect_class: "APPROVE_DISPATCH" });
    await h.service.approve(user, actor, experiment.experiment_id, approveBody(plan), "r");
    const after = await axis.read(USER, WS, sessionId, 3);
    expect(after!.axes).toMatchObject({ approval: "VALID", plan: { plan_revision_id: plan.plan_revision_id, compilation_status: "READY_TO_APPROVE" }, run: null, evidence: "UNBOUND",
      experiment: { experiment_id: experiment.experiment_id, probe_allowance: { used: 1, limit: 3 }, counts: { planned_nodes: 1, admitted_new_runs: 0 } } });
    expect(after!.actions.find((item) => item.action_id === "experiments.approve")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_VALID" });
    for (const item of after!.actions) expect(contract.AiNativeActionAffordanceSchema.safeParse(item).success, item.action_id).toBe(true);
    const merged = { task: "IDLE", review: "NOT_REQUESTED", proposal: null, draft_validation: "NOT_CHECKED", ...after!.axes };
    expect(contract.AiNativeSnapshotAxesSchema.safeParse(merged).success).toBe(true);
    const off = experimentAffordances({ contextRevision: 1, dispatchEnabled: true, missingFlags: ["FEATURE_RESEARCH_PROGRESS"], allowance: { used: 0, limit: 3 },
      experimentId: experiment.experiment_id, plan: { plan_revision_id: plan.plan_revision_id, compilation_status: "READY_TO_APPROVE", missing: 0, refusals: 0, superseded: false },
      approval: "NONE", command: null });
    expect(off.find((item) => item.action_id === "experiments.approve")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_DEPENDENCY_REQUIRED" });
  });

  it("P29: a revoked probe approval reads REVOKED on the snapshot, as the experiment read does; with the batch flag on the revoke control goes off and the route agrees", async () => {
    for (const batchOn of [false, true]) {
      const h = harness(batchOn ? { config: { FEATURE_AI_NATIVE_BATCH: "true", AI_NATIVE_BATCH_RUN_BUDGET: 8 } as Partial<ExperimentsConfig> } : {});
      const sessionId = newAiNativeId("ses");
      h.store.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER });
      const axis = new AiNativeExperimentAxis(h.store, h.service, h.clock);
      const row = (read: Awaited<ReturnType<typeof axis.read>>, id: string) => read!.actions.find((action) => action.action_id === id);
      const { experiment, plan } = await readyExperiment(h, { session_id: sessionId });
      const { receipt } = await h.service.approve(user, actor, experiment.experiment_id, approveBody(plan), "r");
      const approvalId = receipt.approval.approval_id;
      const valid = await axis.read(USER, WS, sessionId, 1);
      expect(valid!.axes.approval, `batch ${batchOn}`).toBe("VALID");
      expect(row(valid, "approvals.revoke")?.enabled).toBe(batchOn ? true : undefined);

      const revocations = new AiNativeApprovalRevokeService(h.store, h.clock);
      await revocations.revoke(actor, approvalId, { idempotency_key: key() });
      const read = await axis.read(USER, WS, sessionId, 2);
      expect(read!.axes.approval, `batch ${batchOn}`).toBe("REVOKED");
      expect((await h.service.get(actor, experiment.experiment_id)).approvals.map((item) => item.effective)).toEqual(["REVOKED"]);
      expect(row(read, "experiments.approve")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_REVOKED", reason_detail: "approval REVOKED · recompile to approve again" });
      expect(read!.actions.filter((action) => action.reason_code === "AI_NATIVE_REASON_APPROVAL_VALID" || action.reason_code === "AI_NATIVE_REASON_APPROVAL_EXPIRED")).toEqual([]);
      if (batchOn) {
        expect(row(read, "approvals.revoke")).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_APPROVAL_REVOKED", reason_detail: "already revoked" });
        const refused = await rejection(revocations.revoke(actor, approvalId, { idempotency_key: key() }));
        expect([refused.code, refused.status]).toEqual(["APPROVAL_NOT_REVOCABLE", 409]);
      }
      // A revocation that came first stays REVOKED past the expiry, the one rule of DX-179.
      h.clock.t += 1_900_000;
      expect((await axis.read(USER, WS, sessionId, 3))!.axes.approval).toBe("REVOKED");
    }
  });

  it("P29: the snapshot reads the revocation of the one head approval, in the same read: none without an approval, EXPIRED without a revocation", async () => {
    const h = harness();
    const sessionId = newAiNativeId("ses");
    h.store.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER });
    const calls: string[][] = [];
    const withActor = h.store.withActor.bind(h.store);
    h.store.withActor = ((scope, mode, work) => withActor(scope, mode, (tx) => work({ ...tx, revocationsOfApprovals: (ids: readonly string[]) => {
      calls.push([...ids]);
      return tx.revocationsOfApprovals(ids);
    } }))) as typeof h.store.withActor;
    const axis = new AiNativeExperimentAxis(h.store, h.service, h.clock);
    const { experiment, plan } = await readyExperiment(h, { session_id: sessionId });
    calls.length = 0;
    expect((await axis.read(USER, WS, sessionId, 1))!.axes.approval).toBe("NONE");
    expect(calls).toEqual([]);
    const { receipt } = await h.service.approve(user, actor, experiment.experiment_id, approveBody(plan), "r");
    calls.length = 0;
    expect((await axis.read(USER, WS, sessionId, 2))!.axes.approval).toBe("VALID");
    expect(calls).toEqual([[receipt.approval.approval_id]]);
    h.clock.t += 1_900_000;
    expect((await axis.read(USER, WS, sessionId, 3))!.axes.approval).toBe("EXPIRED");
  });

  it("emits one snapshot.invalidated EXPERIMENT_CHANGED per committed write on the actor's session", async () => {
    const sessions = new AiNativeMemoryStore();
    sessions.addMember(WS, USER);
    const fanout = new AiNativeEventsFanout();
    const clock = new StepClock();
    const sessionService = new AiNativeSessionService(sessions, fanout, clock, undefined, null);
    const created = await sessionService.create({ actorUserId: USER }, { workspace_id: WS, mode: "BUILD", idempotency_key: "xpt-session-01" }, WS);
    const sessionId = created.session.session_id;
    const h = harness({ sessions, fanout });
    h.store.addSession({ session_id: sessionId, workspace_id: WS, owner_user_id: USER });
    const { experiment, plan } = await readyExperiment(h, { session_id: sessionId });
    const { receipt } = await h.service.approve(user, actor, experiment.experiment_id, approveBody(plan), "r");
    expect(receipt.snapshot_revision).toBeGreaterThan(0);
    const page = await sessionService.activity({ actorUserId: USER }, sessionId, { after_seq: 0, limit: 200 });
    const invalidated = (page.body.items as AiNativeEvent[]).filter((event) => event.type === "snapshot.invalidated");
    expect(invalidated.map((event) => (event.payload as { reason_code: string }).reason_code)).toEqual(["EXPERIMENT_CHANGED", "EXPERIMENT_CHANGED"]);
    for (const event of invalidated) expect(contract.AiNativeEventSchema.safeParse(event).success).toBe(true);
  });
});

// -------------------------------------------------------------------- flags

async function boot(flags: Record<string, string>) {
  const cfg = testConfig({ DATABASE_URL: "postgres://nobody:nothing@127.0.0.1:1/none", FEATURE_AI_NATIVE: "true", ...flags } as Record<string, string>);
  const pool = new Pool({ connectionString: cfg.DATABASE_URL, connectionTimeoutMillis: 200 });
  const app = await createControlApiApp(cfg, pool);
  return { app, pool };
}

const ROUTES: Array<["GET" | "POST", string]> = [
  ["POST", "/api/v1/quantbt/ai-native/experiments"],
  ["GET", "/api/v1/quantbt/ai-native/experiments"],
  ["GET", "/api/v1/quantbt/ai-native/experiments/xpt_aaaaaaaaaaaaaaaaaaaa"],
  ["POST", "/api/v1/quantbt/ai-native/experiments/xpt_aaaaaaaaaaaaaaaaaaaa/plans"],
  ["GET", "/api/v1/quantbt/ai-native/plans/pl_aaaaaaaaaaaaaaaaaaaa"],
  ["POST", "/api/v1/quantbt/ai-native/experiments/xpt_aaaaaaaaaaaaaaaaaaaa/approvals"],
];
const APPROVE: ["POST", string] = ["POST", "/api/v1/quantbt/ai-native/experiments/xpt_aaaaaaaaaaaaaaaaaaaa/approvals"];

describe("S5-B1 · routes 1–6 are gated by FEATURE_AI_NATIVE_EXPERIMENTS (+ FEATURE_AI_NATIVE_DISPATCH on route 6)", () => {
  let off: Awaited<ReturnType<typeof boot>>;
  let noDispatch: Awaited<ReturnType<typeof boot>>;
  let on: Awaited<ReturnType<typeof boot>>;

  beforeAll(async () => {
    off = await boot({ FEATURE_AI_NATIVE_EXPERIMENTS: "false" });
    noDispatch = await boot({ FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "false" });
    on = await boot({ FEATURE_AI_NATIVE_EXPERIMENTS: "true", FEATURE_AI_NATIVE_DISPATCH: "true" });
  });

  afterAll(async () => {
    for (const item of [off, noDispatch, on]) {
      await item?.app.close();
      await item?.pool.end();
    }
  });

  it("answers 404 with the flag off, 404 on route 6 without dispatch, and 401 without a Portal session with both on", async () => {
    for (const [method, url] of ROUTES) {
      const gated = await off.app.inject({ method, url, headers: { "x-request-id": "req-s5b1-1" }, payload: method === "GET" ? undefined : {} });
      expect(gated.statusCode, `${method} ${url}`).toBe(404);
      expect(gated.json()).toEqual({ error: { code: "AI_NATIVE_EXPERIMENTS_NOT_ENABLED", message: contract.AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE }, request_id: "req-s5b1-1" });
      const anonymous = await on.app.inject({ method, url, payload: method === "GET" ? undefined : {} });
      expect(anonymous.statusCode, `${method} ${url}`).toBe(401);
    }
    const dispatch = await noDispatch.app.inject({ method: APPROVE[0], url: APPROVE[1], headers: { "x-request-id": "req-s5b1-2" }, payload: {} });
    expect(dispatch.statusCode).toBe(404);
    expect(dispatch.json().error.code).toBe("AI_NATIVE_DISPATCH_NOT_ENABLED");
    const readable = await noDispatch.app.inject({ method: "GET", url: ROUTES[1]![1] });
    expect(readable.statusCode).toBe(401);
  });
});
