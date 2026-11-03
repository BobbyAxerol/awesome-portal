/**
 * A3 W2D (A3 §7.1, §7.6) · the full verification an experiment records for the run its probe linked.
 *
 * The run made from `Send to full verification` (05 → New Run → Research, `lineage: CLONE_OF <probe run>`) is recorded on
 * the experiment whose command linked the probe run, only after the server read the link, both requested specs and the
 * Research attempt lineage; the experiment read, the snapshot's experiment axis and the agent's `experiments.read` then
 * name it. Memory store rows stand for the probe experiment; the requested-spec and lineage reads are scripted.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeClock } from "../src/ai-native/clock";
import { newAiNativeId } from "../src/ai-native/ids";
import { fullVerificationAxisOf } from "../src/ai-native/experiments/experiments.axis";
import { AI_NATIVE_EXPERIMENT_TOOL_SERVICES, EXPERIMENT_TOOLS } from "../src/ai-native/experiments/experiments.tools";
import { toFullVerification } from "../src/ai-native/experiments/full-verification.logic";
import * as x from "../src/ai-native/experiments/experiments.contract";
import { AiNativeExperimentsMemoryStore } from "../src/ai-native/experiments/experiments.memory-store";
import type { UpstreamResult } from "../src/ai-native/experiments/dispatch/run-admission.port";
import { LINEAGE_PAGES, protocolOf, relationIn } from "../src/ai-native/experiments/full-verification.logic";
import { AiNativeFullVerificationService } from "../src/ai-native/experiments/full-verification.service";
import * as contract from "../src/ai-native/session.contract";
import type { ResearchRunRequestedSpecResponse } from "../src/research/progress.service";
import { openApiValidator } from "./research-rf05-openapi";

const DOCUMENT = "ai-native-session.openapi.json";
const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const openapi = JSON.parse(readFileSync(resolve(contractsRoot, "openapi", DOCUMENT), "utf8")) as {
  components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[] }> };
  paths: Record<string, Record<string, { operationId?: string }>>;
};

const WS = "ws_w2d_a";
const USER = "usr_w2d_a";
const PEER = "usr_w2d_peer";
const actor = { actorUserId: USER, workspaceId: WS };
const ALPHA_ID = "a_w2d_delta";
const AV = "av_w2d_delta_1_0_0";
const PROBE = `rrun_${"1".repeat(32)}`;
const VERIFY = `rrun_${"2".repeat(32)}`;
const OTHER = `rrun_${"3".repeat(32)}`;
let keySeq = 0;
const key = () => `w2d-key-${String(++keySeq).padStart(6, "0")}`;

class StepClock extends AiNativeClock {
  t = 1_790_900_000_000;
  override now(): number {
    this.t += 5;
    return this.t;
  }
}

const advancedSpec = { protocol: "advanced", optimization_mode: "mode_1_decay", optimization_schedule: "per_fold_causal", data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" } };
const probeSpec = { protocol: "three_window_decay", optimization_mode: "mode_1_decay", optimization_schedule: "global", data: advancedSpec.data };

function specRead(runId: string, over: Partial<ResearchRunRequestedSpecResponse> = {}): UpstreamResult<ResearchRunRequestedSpecResponse> {
  return { kind: "OK", status: 200, body: {
    schema_version: "research.run-requested-spec.v1", run_id: runId, requested_spec: runId === PROBE ? probeSpec : advancedSpec, requested_spec_digest: "d".repeat(64),
    alpha_id: ALPHA_ID, alpha_version_id: AV, execution_profile_id: runId === PROBE ? "p17.imported-signal-notional.v1" : "p10.delta-signal-notional-causal-inner.v1",
    created_at_utc_ms: 1_790_000_000_000, clone: { intent_kind: "NEW", requires_fresh_preflight: true }, ...over } };
}

class ScriptedSpecs {
  reads: string[] = [];
  answer: (runId: string) => UpstreamResult<ResearchRunRequestedSpecResponse> = (runId) => specRead(runId);
  async requestedSpec(_scope: unknown, runId: string) {
    this.reads.push(runId);
    return this.answer(runId);
  }
}

type Attempt = { attempt_id: string; parent_attempt_id: string | null; relation_to_parent: "SIBLING_OF" | null; intent_kind: string; primary_run: { run_id: string | null } };
const attempt = (id: string, runId: string, parent: string | null, over: Partial<Attempt> = {}): Attempt =>
  ({ attempt_id: id, parent_attempt_id: parent, relation_to_parent: null, intent_kind: "NEW", primary_run: { run_id: runId }, ...over });

class ScriptedLineage {
  pages: Attempt[][] = [[attempt("att_probe", PROBE, null), attempt("att_verify", VERIFY, "att_probe")]];
  calls: Array<{ alphaId: string; cursor?: string }> = [];
  fail = false;
  async read(_scope: unknown, alphaId: string, query: { limit: number; cursor?: string }) {
    this.calls.push({ alphaId, ...(query.cursor ? { cursor: query.cursor } : {}) });
    if (this.fail) throw new Error("RESEARCH_LINEAGE_UNAVAILABLE");
    const index = query.cursor ? Number(query.cursor.slice(1)) : 0;
    return { attempts: this.pages[index] ?? [], coverage: { older_cursor: index + 1 < this.pages.length ? `p${index + 1}` : null } } as never;
  }
}

/** One probe experiment of USER's session: revision, node, approval, command and the ADMITTED state that linked PROBE. */
function seeded() {
  const store = new AiNativeExperimentsMemoryStore();
  store.addMember(WS, USER);
  store.addMember(WS, PEER);
  const ids = { experiment: newAiNativeId("xpt"), revision: newAiNativeId("pl"), node: newAiNativeId("nod"), approval: newAiNativeId("apv"), command: newAiNativeId("cmd"), session: newAiNativeId("ses") };
  store.addSession({ session_id: ids.session, workspace_id: WS, owner_user_id: USER });
  const s = store.state;
  s.experiments.push({ experiment_id: ids.experiment, workspace_id: WS, owner_user_id: USER, session_id: ids.session, question: "Does the probe hold?", hypothesis: null,
    origin: "USER", created_by_task_id: null, created_by_turn_id: null, created_at_utc_ms: 1_790_800_000_000 });
  s.nodes.push({ node_id: ids.node, plan_revision_id: ids.revision, workspace_id: WS, node_key: "probe", operation: "NEW_QUANTBT_RUN", profile_id: x.AI_NATIVE_PROBE_PROFILE_ID,
    requested_spec: probeSpec, requested_spec_digest: "d".repeat(64), node_manifest_digest: "e".repeat(64), created_at_utc_ms: 1_790_800_000_001, config_key: null, window_key: null,
    disposition: "EXECUTE", dispatch_order: 1, reuse_run_id: null, carried_from_node_id: null, skip_reason: null, deliberate_rerun_of_run_id: null });
  s.approvals.push({ approval_id: ids.approval, workspace_id: WS, experiment_id: ids.experiment, plan_revision_id: ids.revision, execution_manifest_digest: "f".repeat(64),
    node_ids: [ids.node], actor_user_id: USER, session_id: ids.session, budget: {} as never, consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false },
    policy_version: "ai_native.approval-policy.v1", issued_at_utc_ms: 1_790_800_000_002, expires_at_utc_ms: 1_790_801_800_002 });
  s.commands.push({ command_id: ids.command, workspace_id: WS, approval_id: ids.approval, node_id: ids.node, client_intent_id: `ainl.${ids.command}`, requested_spec_digest: "d".repeat(64),
    runtime: "REAL", lease_owner: null, lease_expires_at_utc_ms: null, fencing_token: 1, created_at_utc_ms: 1_790_800_000_003 });
  s.states.push({ command_id: ids.command, workspace_id: WS, seq: 1, state: "ADMITTED", reason_code: null, run_id: PROBE, link_verified: true, retry_after_seconds: null,
    fencing_token: 1, attempt_id: null, actor_user_id: USER, at_utc_ms: 1_790_800_000_004 });
  const specs = new ScriptedSpecs();
  const lineage = new ScriptedLineage();
  const invalidated: Array<{ sessionId: string; subject: unknown }> = [];
  const experiments = { invalidate: async (_actor: unknown, sessionId: string, subject: unknown) => { invalidated.push({ sessionId, subject }); return 1; } };
  const config = { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true" } as const;
  const service = new AiNativeFullVerificationService(store, new StepClock(), config as never, experiments as never, specs as never, lineage as never);
  return { store, ids, specs, lineage, invalidated, service };
}

const body = (over: Partial<x.AiNativeFullVerificationRecordRequest> = {}): x.AiNativeFullVerificationRecordRequest =>
  ({ run_id: VERIFY, parent_run_id: PROBE, lane: "CURRENT_SOURCE", idempotency_key: key(), ...over });

async function refusal(promise: Promise<unknown>): Promise<AiNativeError> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
}

describe("A3 W2D · contract", () => {
  it("publishes the route, the receipt, the axis field and the detail list additively", () => {
    const ops = Object.values(openapi.paths).flatMap((methods) => Object.values(methods).map((operation) => operation.operationId));
    expect(ops.filter((op) => op === "aiNativeExperimentFullVerificationRecordV1")).toHaveLength(1);
    expect(openapi.components.schemas.AiNativeExperimentAxis!.required).not.toContain("full_verification");
    expect(Object.keys(openapi.components.schemas.AiNativeExperimentAxis!.properties ?? {})).toContain("full_verification");
    expect(openapi.components.schemas.AiNativeExperimentDetail!.required).not.toContain("full_verifications");
    for (const [component, schema] of [["AiNativeFullVerification", x.AiNativeFullVerificationSchema], ["AiNativeFullVerificationRecordRequest", x.AiNativeFullVerificationRecordRequestSchema],
      ["AiNativeFullVerificationReceipt", x.AiNativeFullVerificationReceiptSchema], ["AiNativeExperimentFullVerificationAxis", contract.AiNativeExperimentFullVerificationAxisSchema],
      ["AiNativeFullVerificationProtocol", contract.AiNativeFullVerificationProtocolSchema]] as const) {
      const shape = (schema as unknown as { shape: Record<string, { isOptional(): boolean }> }).shape;
      expect(Object.keys(openapi.components.schemas[component]!.properties ?? {}).sort(), component).toEqual(Object.keys(shape).sort());
      expect([...(openapi.components.schemas[component]!.required ?? [])].sort(), component).toEqual(Object.entries(shape).filter(([, item]) => !item.isOptional()).map(([name]) => name).sort());
    }
    const minted = newAiNativeId("fvr");
    expect(contract.AiNativeFullVerificationIdSchema.safeParse(minted).success).toBe(true);
    openApiValidator(DOCUMENT, "AiNativeFullVerificationId").assert(minted);
    for (const code of ["FULL_VERIFICATION_RUN_NOT_READABLE", "FULL_VERIFICATION_PARENT_NOT_LINKED", "FULL_VERIFICATION_NOT_A_CLONE", "FULL_VERIFICATION_VERSION_MISMATCH",
      "FULL_VERIFICATION_LINEAGE_NOT_READABLE"]) expect(contract.AI_NATIVE_ERROR_CODES as readonly string[]).toContain(code);
    // A request never names the verification id, the relation, the revision or the protocol: the server reads them.
    expect(x.AiNativeFullVerificationRecordRequestSchema.safeParse({ ...body(), relation: "CLONE_OF" }).success).toBe(false);
    expect(x.AiNativeFullVerificationRecordRequestSchema.safeParse({ ...body(), lane: "LIVE" }).success).toBe(false);
  });

  it("reads the declared protocol verbatim and the CLONE_OF edge from lineage, nothing else", () => {
    expect(protocolOf(advancedSpec, "p10.x")).toEqual({ protocol: "advanced", optimization_mode: "mode_1_decay", optimization_schedule: "per_fold_causal", execution_profile_id: "p10.x" });
    expect(protocolOf({ protocol: "advanced" }, null)).toBeNull();
    expect(protocolOf({ ...advancedSpec, protocol: "walk_forward" }, null)).toBeNull();
    const parent = attempt("att_p", PROBE, null);
    expect(relationIn([parent, attempt("att_v", VERIFY, "att_p")], VERIFY, PROBE)).toBe("CLONE_OF");
    expect(relationIn([parent, attempt("att_v", VERIFY, "att_p", { relation_to_parent: "SIBLING_OF" })], VERIFY, PROBE)).toBe("OTHER");
    expect(relationIn([parent, attempt("att_v", VERIFY, "att_p", { intent_kind: "REPRODUCE_EXISTING" })], VERIFY, PROBE)).toBe("OTHER");
    expect(relationIn([parent, attempt("att_v", VERIFY, "att_other")], VERIFY, PROBE)).toBe("OTHER");
    expect(relationIn([attempt("att_v", VERIFY, "att_p")], VERIFY, PROBE)).toBe("NOT_FOUND");
  });
});

describe("A3 W2D · record on the experiment the probe belongs to", () => {
  it("value path: records the CLONE_OF run with the probe's revision, node, command, the lane and the declared protocol", async () => {
    const h = seeded();
    const { receipt, replayed } = await h.service.record(actor, h.ids.experiment, body());
    expect(replayed).toBe(false);
    expect(x.AiNativeFullVerificationReceiptSchema.parse(receipt)).toEqual(receipt);
    openApiValidator(DOCUMENT, "AiNativeFullVerificationReceipt").assert(receipt);
    expect(receipt.verification).toMatchObject({ experiment_id: h.ids.experiment, plan_revision_id: h.ids.revision, node_id: h.ids.node, command_id: h.ids.command,
      parent_run_id: PROBE, run_id: VERIFY, relation: "CLONE_OF", alpha_version_id: AV, lane: "CURRENT_SOURCE", recorded_by_actor_user_id: USER,
      protocol: { protocol: "advanced", optimization_mode: "mode_1_decay", optimization_schedule: "per_fold_causal", execution_profile_id: "p10.delta-signal-notional-causal-inner.v1" } });
    expect(h.store.state.fullVerifications).toHaveLength(1);
    expect(h.specs.reads.sort()).toEqual([PROBE, VERIFY].sort());
    expect(h.lineage.calls).toEqual([{ alphaId: ALPHA_ID }]);
    expect(h.store.state.audit.map((row) => [row.operation_id, row.effect_class, row.outcome])).toEqual([["aiNativeExperimentFullVerificationRecordV1", "RECORD_FULL_VERIFICATION", "APPLIED"]]);
    expect(h.invalidated).toEqual([{ sessionId: h.ids.session, subject: expect.objectContaining({}) }]);
    // Nothing about any run or command changed: the record is an AI Native row only.
    expect(h.store.state.states).toHaveLength(1);
    expect(h.store.state.commands).toHaveLength(1);
  });

  it("replays the same key and answers the row already recorded for the same run (one row, no second write)", async () => {
    const h = seeded();
    const first = body();
    const once = await h.service.record(actor, h.ids.experiment, first);
    const replay = await h.service.record(actor, h.ids.experiment, first);
    expect(replay.replayed).toBe(true);
    expect(replay.receipt.verification).toEqual(once.receipt.verification);
    const again = await h.service.record(actor, h.ids.experiment, body());
    expect(again.replayed).toBe(true);
    expect(again.receipt.verification.verification_id).toBe(once.receipt.verification.verification_id);
    expect(h.store.state.fullVerifications).toHaveLength(1);
    const reused = await refusal(h.service.record(actor, h.ids.experiment, { ...first, lane: "HISTORICAL" }));
    expect([reused.code, reused.status]).toEqual(["AI_NATIVE_IDEMPOTENCY_CONFLICT", 409]);
  });

  it("finds the two attempts across older lineage pages, and stops after the bound", async () => {
    const h = seeded();
    h.lineage.pages = [[attempt("att_verify", VERIFY, "att_probe")], [attempt("att_x", OTHER, null)], [attempt("att_probe", PROBE, null)]];
    await h.service.record(actor, h.ids.experiment, body());
    expect(h.lineage.calls.map((call) => call.cursor ?? null)).toEqual([null, "p1", "p2"]);
    const far = seeded();
    far.lineage.pages = [[attempt("att_verify", VERIFY, "att_probe")], ...Array.from({ length: LINEAGE_PAGES }, () => [attempt("att_x", OTHER, null)]), [attempt("att_probe", PROBE, null)]];
    const error = await refusal(far.service.record(actor, far.ids.experiment, body()));
    expect([error.code, error.status]).toEqual(["FULL_VERIFICATION_LINEAGE_NOT_READABLE", 503]);
    expect(far.lineage.calls).toHaveLength(LINEAGE_PAGES);
    expect(far.store.state.fullVerifications ?? []).toHaveLength(0);
  });

  it("fault paths: each refusal is typed and writes nothing", async () => {
    const cases: Array<[string, (h: ReturnType<typeof seeded>) => [string, x.AiNativeFullVerificationRecordRequest, typeof actor], string, number]> = [
      ["parent not linked by this experiment", (h) => [h.ids.experiment, body({ parent_run_id: OTHER }), actor], "FULL_VERIFICATION_PARENT_NOT_LINKED", 409],
      ["a run cannot verify itself", (h) => [h.ids.experiment, body({ run_id: PROBE }), actor], "FULL_VERIFICATION_NOT_A_CLONE", 409],
      ["run not readable (404 upstream)", (h) => { h.specs.answer = (runId) => runId === VERIFY ? { kind: "REFUSED", status: 404, code: "RESEARCH_RUN_NOT_FOUND", message: null, details: null } : specRead(runId); return [h.ids.experiment, body(), actor]; },
        "FULL_VERIFICATION_RUN_NOT_READABLE", 404],
      ["probe spec unreadable (upstream down)", (h) => { h.specs.answer = (runId) => runId === PROBE ? { kind: "FAILED" } : specRead(runId); return [h.ids.experiment, body(), actor]; },
        "FULL_VERIFICATION_LINEAGE_NOT_READABLE", 503],
      ["another AlphaVersion", (h) => { h.specs.answer = (runId) => specRead(runId, runId === VERIFY ? { alpha_version_id: "av_w2d_delta_2_0_0" } : {}); return [h.ids.experiment, body(), actor]; },
        "FULL_VERIFICATION_VERSION_MISMATCH", 409],
      ["a what-if sibling, not a copy", (h) => { h.lineage.pages = [[attempt("att_probe", PROBE, null), attempt("att_verify", VERIFY, "att_probe", { relation_to_parent: "SIBLING_OF" })]];
        return [h.ids.experiment, body(), actor]; }, "FULL_VERIFICATION_NOT_A_CLONE", 409],
      ["a copy of another run", (h) => { h.lineage.pages = [[attempt("att_probe", PROBE, null), attempt("att_o", OTHER, null), attempt("att_verify", VERIFY, "att_o")]];
        return [h.ids.experiment, body(), actor]; }, "FULL_VERIFICATION_NOT_A_CLONE", 409],
      ["lineage unavailable", (h) => { h.lineage.fail = true; return [h.ids.experiment, body(), actor]; }, "FULL_VERIFICATION_LINEAGE_NOT_READABLE", 503],
      ["a member who does not own the experiment", (h) => [h.ids.experiment, body(), { actorUserId: PEER, workspaceId: WS }], "EXPERIMENT_NOT_READABLE", 403],
      ["an experiment of another workspace", (h) => [h.ids.experiment, body(), { actorUserId: USER, workspaceId: "ws_w2d_other" }], "EXPERIMENT_NOT_READABLE", 404],
    ];
    for (const [label, arrange, code, status] of cases) {
      const h = seeded();
      const [experimentId, request, who] = arrange(h);
      const error = await refusal(h.service.record(who, experimentId, request));
      expect([error.code, error.status], label).toEqual([code, status]);
      expect(h.store.state.fullVerifications ?? [], label).toHaveLength(0);
      expect(h.store.state.receipts, label).toHaveLength(0);
      expect(h.invalidated, label).toHaveLength(0);
    }
  });

  it("with no lineage reader or no requested-spec reader bound, nothing is recorded", async () => {
    const h = seeded();
    const config = { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "true" };
    const noLineage = new AiNativeFullVerificationService(h.store, new StepClock(), config as never, { invalidate: async () => null } as never, h.specs as never, null);
    expect((await refusal(noLineage.record(actor, h.ids.experiment, body()))).code).toBe("FULL_VERIFICATION_LINEAGE_NOT_READABLE");
    const noSpecs = new AiNativeFullVerificationService(h.store, new StepClock(), config as never, { invalidate: async () => null } as never, null, h.lineage as never);
    expect((await refusal(noSpecs.record(actor, h.ids.experiment, body()))).code).toBe("FULL_VERIFICATION_RUN_NOT_READABLE");
    const off = new AiNativeFullVerificationService(h.store, new StepClock(), { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_EXPERIMENTS: "false" } as never, {} as never, h.specs as never, h.lineage as never);
    expect((await refusal(off.record(actor, h.ids.experiment, body()))).code).toBe("AI_NATIVE_EXPERIMENTS_NOT_ENABLED");
    expect(h.store.state.fullVerifications ?? []).toHaveLength(0);
  });
});

describe("A3 W2D · the experiment axis names it, evidence typed until read", () => {
  it("maps the newest row onto the axis with evidence NOT_OBSERVED and no revision (the snapshot derives them from persisted receipts)", async () => {
    const h = seeded();
    await h.service.record(actor, h.ids.experiment, body());
    const [row] = h.store.state.fullVerifications!;
    const axis = fullVerificationAxisOf(row!);
    expect(contract.AiNativeExperimentFullVerificationAxisSchema.parse(axis)).toEqual(axis);
    openApiValidator(DOCUMENT, "AiNativeExperimentFullVerificationAxis").assert(axis);
    expect(axis).toMatchObject({ run_id: VERIFY, parent_run_id: PROBE, relation: "CLONE_OF", plan_revision_id: h.ids.revision, node_id: h.ids.node, lane: "CURRENT_SOURCE",
      evidence: "NOT_OBSERVED", evidence_revision: null });
    const experimentAxis = contract.AiNativeExperimentAxisSchema.parse({ experiment_id: h.ids.experiment,
      counts: { planned_nodes: 1, reused_nodes: 0, admitted_new_runs: 1, not_started_nodes: 0, skipped_nodes: 0 }, probe_allowance: { used: 1, limit: 3 }, runtime: "REAL",
      full_verification: axis });
    expect(experimentAxis.full_verification?.run_id).toBe(VERIFY);
    // newest first per experiment
    const later = { ...row!, verification_id: newAiNativeId("fvr"), run_id: OTHER, recorded_at_utc_ms: row!.recorded_at_utc_ms + 10 };
    await h.store.withActor(actor, "write", async (tx) => tx.insertFullVerification!(later));
    const newest = await h.store.withActor(actor, "read", async (tx) => tx.fullVerificationsOfExperiments!([h.ids.experiment], 1));
    expect(newest.map((item) => item.run_id)).toEqual([OTHER]);
  });
});

describe("A3 W2D · the agent's experiments.read names it (RAG reads it as the experiment's verification)", () => {
  async function toolRead(fullVerifications: x.AiNativeFullVerification[]) {
    const facts = { experiment: { experiment_id: "xpt_aaaaaaaaaaaaaaaaaaaa", question: "Q", head_plan_revision_id: null }, plan: null, approval: null, command: null, batch: null,
      probe_allowance: { used: 1, limit: 3 }, read_at_utc_ms: 1, full_verifications: fullVerifications };
    const readers = { get: (token: unknown) => token === AI_NATIVE_EXPERIMENT_TOOL_SERVICES ? { experiments: { enabled: () => true, readForTool: async () => facts } } : null };
    const context = { actorUserId: USER, workspaceId: WS, sessionId: "ses_aaaaaaaaaaaaaaaaaaaa", pinnedRefs: [] };
    const out = await EXPERIMENT_TOOLS["experiments.read"]!.execute({ experiment_id: "xpt_aaaaaaaaaaaaaaaaaaaa" }, context as never, readers as never);
    return JSON.parse((out as { content: string }).content) as Record<string, unknown>;
  }

  it("lists the recorded runs with relation, revision, lane and protocol; the section is absent when none is recorded", async () => {
    const h = seeded();
    await h.service.record(actor, h.ids.experiment, body());
    const row = toFullVerification(h.store.state.fullVerifications![0]!);
    const document = await toolRead([row]);
    expect(document.full_verifications).toEqual([{ run_id: VERIFY, parent_run_id: PROBE, relation: "CLONE_OF", plan_revision_id: h.ids.revision, node_id: h.ids.node,
      lane: "CURRENT_SOURCE", protocol: row.protocol, recorded_at_utc_ms: row.recorded_at_utc_ms }]);
    expect(Object.keys(await toolRead([]))).not.toContain("full_verifications");
  });
});
