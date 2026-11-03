/**
 * A3-H · RAG research questions (A3 §8.6, §8.9), no database, no model.
 *
 * One case per row of the A3 §8.6 table, each run through the real `research.diagnose` executor (scope → retrieval plan →
 * comparability → evidence packs → context pack → receipt) over profile rows shaped as the profile store keeps them, and graded on
 * expected data: the sources and fields the plan reads (`diagnostic-retrieval.v1.json`), the typed absences it must state, the
 * profile records it cites (`record_refs`) and the conclusions it must not reach. Readout facts (failed / budget-skipped nodes,
 * compiled comparisons) are passed to the pure `diagnose` in the readout's own shape: the executor reads them only for a pinned
 * experiment, which needs the experiment tables this lane does not seed.
 *
 * Invariants graded on every case: a model's proposal (AGENT, PROPOSED) is PENDING, never a fact; a test not run for budget leaves a
 * hypothesis UNTESTED, never CONTRADICTED; a deprioritised candidate is counted apart from a rejected one; pending and proposed
 * records survive compaction as pending. What this does not grade: whether a live model answers well (A3 §8.9, §14.4: NOT_RUN).
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { buildCompaction } from "../src/ai-native/context/compaction";
import { diagnose, TEST_FRAME_RULES } from "../src/ai-native/context/diagnose";
import { DIAGNOSTIC_INTENTS, type DiagnosticIntent } from "../src/ai-native/context/reasoning";
import { toolOfferedInTask } from "../src/ai-native/gateway/policy";
import { newAiNativeId } from "../src/ai-native/ids";
import { AiNativeReadReceiptSchema, type AiNativeReadReceipt } from "../src/ai-native/session.contract";
import { ALPHA, assessment, harness, observation, RUN_A, USER, WS, type Harness } from "./ai-native-a3h.harness";

const RUN_B = `rrun_${"b2".repeat(16)}`;
const EVALS = resolve(__dirname, "../../../packages/contracts/ai-native/evals");
interface DiagnosticCase { id: string; intent: DiagnosticIntent; expected_sources: Record<string, string[]>; expected_fields: string[]; expected_absences: string[] }
const CASES = (JSON.parse(readFileSync(resolve(EVALS, "diagnostic-retrieval.v1.json"), "utf8")) as { cases: DiagnosticCase[] }).cases;
const caseOf = (intent: DiagnosticIntent) => CASES.find((item) => item.intent === intent)!;

/** The stored research memory of one alpha: findings, a recorded and a proposed (model) assessment, and three decisions. */
async function seedMemory(h: Harness) {
  const ids = { o1: newAiNativeId("obs"), o2: newAiNativeId("obs"), sup: newAiNativeId("asm"), model: newAiNativeId("asm"),
    revise: newAiNativeId("dcn"), deprioritize: newAiNativeId("dcn") };
  const present = (id: string) => ({ ...observation(id), value: { state: "PRESENT", metric_id: "sharpe", value_decimal: "1.10", unit: "ratio",
    evidence_ref: `${RUN_A}@p13r1_${"c".repeat(64)}#HISTORICAL/registry/sharpe` }, check: { method: "HUB_REVISION_MATCH", revision: `p13r1_${"c".repeat(64)}`, checked_at_utc_ms: 1 } });
  await h.record({ record_id: ids.o1, alpha_id: ALPHA, kind: "OBSERVATION", run_id: RUN_A, session_id: null, body: present(ids.o1) });
  await h.record({ record_id: ids.o2, alpha_id: ALPHA, kind: "OBSERVATION", run_id: RUN_A, session_id: null, body: observation(ids.o2) });
  await h.record({ record_id: ids.sup, alpha_id: ALPHA, kind: "ASSESSMENT", run_id: null, session_id: null,
    body: assessment(ids.sup, "the entry gate is the edge", "SUPPORTED_IN_SCOPE", [ids.o1]) });
  // A model summary: an agent's assessment the user has not recorded. It claims support; it is a proposal, never a fact.
  await h.record({ record_id: ids.model, alpha_id: ALPHA, kind: "ASSESSMENT", run_id: null, session_id: null, author_source: "AGENT",
    body: { ...assessment(ids.model, "costs explain the weak result", "SUPPORTED_IN_SCOPE", [ids.o2]), review_status: "PROPOSED", author: { actor_user_id: USER.actorUserId, source: "AGENT" } } });
  for (const [id, decision] of [[ids.revise, "REVISE"], [ids.deprioritize, "DEPRIORITIZE"]] as const) {
    await h.record({ record_id: id, alpha_id: ALPHA, kind: "DECISION", run_id: null, session_id: null,
      body: { kind: "DECISION", record_id: id, workspace_id: WS, alpha_id: ALPHA, decision, rationale: `the ${decision.toLowerCase()} decision`, refs: [], assessment_ids: [ids.sup],
        proposed_by: { actor_user_id: USER.actorUserId, source: "USER" }, created_at_utc_ms: 1 } });
    await h.profiles.withActor({ actorUserId: USER.actorUserId, workspaceId: WS }, "write", (tx) =>
      tx.insertDecisionState({ decision_id: id, state: "ACCEPTED", profile_revision: newAiNativeId("prv"), actor: USER.actorUserId, at_utc_ms: h.clock.now(), reason: null }));
  }
  return ids;
}

async function ask(h: Harness, intent: DiagnosticIntent, extra: Record<string, unknown> = {}) {
  const out = await h.tools.execute("research.diagnose", { alpha_id: ALPHA, intent, run_ids: [RUN_A], ...extra }, h.context());
  const document = JSON.parse(out.content) as Record<string, any>;
  const receipt = AiNativeReadReceiptSchema.parse(out.card) as AiNativeReadReceipt;
  return { document, receipt, cited: new Set((receipt.record_refs?.items ?? []).map((item) => item.record_id)) };
}

/** The plan of a case equals its eval entry: sources by tool, fields, typed absences; failed / rejected / contradicting always included. */
function expectPlan(document: Record<string, any>, item: DiagnosticCase) {
  const sources: Record<string, string[]> = {};
  for (const step of document.retrieval.steps as Array<{ tool: string; operations: string[] }>) sources[step.tool] = [...new Set([...(sources[step.tool] ?? []), ...step.operations])];
  expect(sources, item.id).toEqual(item.expected_sources);
  expect((document.retrieval.steps as Array<{ fields: string[] }>).flatMap((step) => step.fields).sort(), item.id).toEqual([...item.expected_fields].sort());
  expect(document.retrieval.typed_absences, item.id).toEqual(item.expected_absences);
  expect(document.retrieval.include, item.id).toEqual(["FAILED_RUNS", "REJECTED_CANDIDATES", "CONTRADICTING_EVIDENCE"]);
  expect(document.retrieval.complete_history).toBe(false);
}

/** Every case: the model's proposal is PENDING, the recorded assessment supports in scope, nothing reads as a value. */
function expectInvariants(document: Record<string, any>, ids: Awaited<ReturnType<typeof seedMemory>>, cited: Set<string>) {
  const verdicts = Object.fromEntries((document.hypotheses as Array<{ hypothesis_id: string; verdict?: string }>).map((item) => [item.hypothesis_id, item.verdict]));
  expect(verdicts[ids.model]).toBe("PENDING");
  expect(cited.has(ids.model)).toBe(true);
  expect(JSON.stringify(document)).not.toContain("value_decimal");
  expect(document.context.counts).toMatchObject({ rejected_candidates: 1, deprioritised: 1 });
}

const BUDGET_READOUT = {
  nodes: [
    { node_id: "nod_aaaaaaaaaaaaaaaaaaaa", state: "FAILED_BEFORE_ADMISSION", run_id: null },
    { node_id: "nod_bbbbbbbbbbbbbbbbbbbb", state: "SKIPPED", run_id: null, skip_reason: "RUN_BUDGET_EXHAUSTED" },
    { node_id: "nod_cccccccccccccccccccc", state: "ADMITTED", run_id: RUN_A }],
  comparisons: [{ window_key: "w1", baseline_node_key: "a.w1", candidate_node_key: "b.w1",
    comparability: { status: "CONFOUNDED", intended_differences: ["parameters"], uncontrolled_differences: ["costs", "window"], missing_axes: [] } }],
};

describe("A3-H · §8.6 six research questions through research.diagnose", () => {
  it("prepares six questions, one intent per A3 §8.6 row, and the eval set names each once", () => {
    expect([...DIAGNOSTIC_INTENTS]).toEqual(["VERSION_IMPROVEMENT_WHY", "COST_VS_SIGNAL", "NO_FILL_CAUSE", "PARAMETER_SENSITIVITY", "PRIOR_ATTEMPTS", "DISCRIMINATING_NEXT_TEST"]);
    expect(CASES.map((item) => item.intent).sort()).toEqual([...DIAGNOSTIC_INTENTS].sort());
  });

  it("RQ-01 logic vs sizing / cost / window: source + spec + compare + metrics planned, source bytes a typed absence, an uncontrolled cost / window difference is NOT_COMPARABLE", async () => {
    const h = harness();
    const ids = await seedMemory(h);
    const { document, cited } = await ask(h, "VERSION_IMPROVEMENT_WHY", { baseline_run_id: RUN_A });
    expectPlan(document, caseOf("VERSION_IMPROVEMENT_WHY"));
    expect(document.retrieval.typed_absences).toContain("alpha_source_version.authorized_source_bytes_read.NOT_PUBLISHED");
    expectInvariants(document, ids, cited);
    const pure = diagnose({ intent: "VERSION_IMPROVEMENT_WHY", alphaId: ALPHA, runIds: [RUN_A, RUN_B], baselineRunId: RUN_A,
      pinnedRefs: [{ ref_kind: "ALPHA", ref: ALPHA }, { ref_kind: "RUN", ref: RUN_A }, { ref_kind: "RUN", ref: RUN_B }], taskKind: "ANALYSIS",
      offered: (tool) => toolOfferedInTask("ANALYSIS", tool), profile: { records: [], hypotheses: null, truncated: false }, readout: BUDGET_READOUT, hypothesisId: null });
    expect(pure.comparability).toEqual({ pairs: [expect.objectContaining({ verdict: "NOT_COMPARABLE", intended: ["parameters"], uncontrolled: ["costs", "window"] })] });
  });

  it("RQ-02 no fills: signal vs units: native order / fill / rejection facts and the requested sizing are read; fills are never planned from equity", async () => {
    const h = harness();
    const ids = await seedMemory(h);
    const { document, cited } = await ask(h, "NO_FILL_CAUSE");
    expectPlan(document, caseOf("NO_FILL_CAUSE"));
    const groups = (document.retrieval.steps as Array<{ group: string }>).map((step) => step.group);
    expect(groups).not.toContain("series_episodes");
    expect(document.retrieval.typed_absences).toEqual(["execution_replay_native.audited_fills.NOT_PUBLISHED", "execution_replay_native.route_ledger.NOT_PUBLISHED"]);
    expectInvariants(document, ids, cited);
  });

  it("RQ-03 churn / cost vs missed opportunity: fees, funding and turnover as published, the funding total a typed absence; no number is computed", async () => {
    const h = harness();
    const ids = await seedMemory(h);
    const { document, cited } = await ask(h, "COST_VS_SIGNAL");
    expectPlan(document, caseOf("COST_VS_SIGNAL"));
    expect(document.retrieval.typed_absences).toEqual(["evidence_claims.funding_total.NOT_PUBLISHED"]);
    expectInvariants(document, ids, cited);
  });

  it("RQ-04 parameter sensitivity / fold dominance: trials, importance, interactions, plateau and fold verdicts, not one headline metric", async () => {
    const h = harness();
    const ids = await seedMemory(h);
    const { document, cited } = await ask(h, "PARAMETER_SENSITIVITY");
    expectPlan(document, caseOf("PARAMETER_SENSITIVITY"));
    const fields = (document.retrieval.steps as Array<{ fields: string[] }>).flatMap((step) => step.fields);
    expect(fields.filter((field) => field.endsWith("metrics[*].value"))).toEqual([]);
    expect(fields).toContain("evidence_claims.current-source.Evidence|LaneNotApplicable.fold_verdicts");
    expectInvariants(document, ids, cited);
  });

  it("RQ-05 have we tried this: every run and attempt, the rejected and the deprioritised decisions cited apart; deprioritised is not rejected", async () => {
    const h = harness();
    const ids = await seedMemory(h);
    const { document, cited } = await ask(h, "PRIOR_ATTEMPTS");
    expectPlan(document, caseOf("PRIOR_ATTEMPTS"));
    const context = Object.fromEntries((document.context.items as Array<{ ref: string; status: string }>).map((item) => [item.ref, item.status]));
    expect(context).toEqual({ [ids.revise]: "REJECTED_CANDIDATE", [ids.deprioritize]: "DEPRIORITISED" });
    expect(cited.has(ids.revise) && cited.has(ids.deprioritize)).toBe(true);
    expectInvariants(document, ids, cited);
    // Failed and budget-skipped nodes are attempts too: kept, and the budget skip refutes nothing.
    const pure = diagnose({ intent: "PRIOR_ATTEMPTS", alphaId: ALPHA, runIds: [], baselineRunId: null, pinnedRefs: [{ ref_kind: "ALPHA", ref: ALPHA }], taskKind: "ANALYSIS",
      offered: () => true, profile: { records: [], hypotheses: null, truncated: false }, readout: BUDGET_READOUT, hypothesisId: null });
    expect(pure.context.counts).toMatchObject({ failed_runs: 1, untested_budget: 1, rejected_candidates: 0, deprioritised: 0 });
  });

  it("RQ-06 which hypothesis next: a bounded frame per hypothesis with baseline / keep unchanged / support / refute, rivals untested, proposal only", async () => {
    const h = harness();
    const ids = await seedMemory(h);
    const { document, cited } = await ask(h, "DISCRIMINATING_NEXT_TEST", { baseline_run_id: RUN_A });
    expectPlan(document, caseOf("DISCRIMINATING_NEXT_TEST"));
    expectInvariants(document, ids, cited);
    const frames = document.test_frames as Array<Record<string, any>>;
    expect(frames.length).toBeGreaterThan(0);
    const model = frames.find((frame) => frame.hypothesis_id === ids.model)!;
    expect(model).toMatchObject({ verdict: "PENDING", baseline: { run_id: RUN_A }, keep_unchanged: { absence: "NO_APPROVED_CORE" }, status: "PROPOSAL_ONLY",
      supports_if: TEST_FRAME_RULES.supports_if, refutes_if: TEST_FRAME_RULES.refutes_if });
    expect(model.rivals).toEqual([{ rival: "the cost model explains it", state: "UNTESTED" }]);
    // No baseline pinned: a typed absence, never a guessed run.
    const unpinned = await ask(h, "DISCRIMINATING_NEXT_TEST");
    expect((unpinned.document.test_frames as Array<Record<string, any>>)[0].baseline).toEqual({ absence: "NO_BASELINE_PINNED" });
    // Other questions carry no frames.
    expect((await ask(h, "COST_VS_SIGNAL")).document).not.toHaveProperty("test_frames");
  });
});

describe("A3-H · §8.6 pending and inconclusive survive compaction", () => {
  it("a proposed (model) assessment stays PROPOSED across a chained checkpoint that no longer lists it; a later recorded state replaces it, never the reverse", () => {
    const basis = { instruction_pack_digest: `sha256:${"a".repeat(64)}`, pins_digest: `sha256:${"b".repeat(64)}` };
    const facts = (records: Array<{ record_id: string; kind: "ASSESSMENT"; state: null; review_status: "RECORDED" | "PROPOSED"; retracted: boolean }>) =>
      ({ pinned_refs: [{ ref_kind: "ALPHA" as const, ref: ALPHA }], experiment_ids: [], plan_revision_ids: [], approval_ids: [], command_ids: [], records, tool_checkpoints: [], exposures: [] });
    const modelId = newAiNativeId("asm");
    const otherId = newAiNativeId("asm");
    const turns = (n: number) => Array.from({ length: n }, (_, index) => ({ turn_id: `trn_${String(index).padStart(20, "a")}`, role: index % 2 ? "AGENT" as const : "USER" as const }));
    const first = buildCompaction({ previous: null, coveredTurns: turns(8), facts: facts([{ record_id: modelId, kind: "ASSESSMENT", state: null, review_status: "PROPOSED", retracted: false }]), basis, reason: "THRESHOLD" });
    const second = buildCompaction({ previous: { checkpoint_id: "chk_aaaaaaaaaaaaaaaaaaaa", payload: first }, coveredTurns: turns(4),
      facts: facts([{ record_id: otherId, kind: "ASSESSMENT", state: null, review_status: "RECORDED", retracted: false }]), basis, reason: "THRESHOLD" });
    expect(second.working_state.records).toEqual([
      { record_id: modelId, kind: "ASSESSMENT", state: null, review_status: "PROPOSED", retracted: false },
      { record_id: otherId, kind: "ASSESSMENT", state: null, review_status: "RECORDED", retracted: false }]);
    expect(JSON.stringify(second)).not.toMatch(/costs explain|SUPPORTED_IN_SCOPE/);
    const third = buildCompaction({ previous: { checkpoint_id: "chk_bbbbbbbbbbbbbbbbbbbb", payload: second }, coveredTurns: turns(2),
      facts: facts([{ record_id: modelId, kind: "ASSESSMENT", state: null, review_status: "RECORDED", retracted: false }]), basis, reason: "THRESHOLD" });
    expect(third.working_state.records.find((record) => record.record_id === modelId)?.review_status).toBe("RECORDED");
  });

  it("a budget that halves the working state says so (truncated, EXPOSURE_REQUIRES_REVIEW), never silently", () => {
    const basis = { instruction_pack_digest: `sha256:${"a".repeat(64)}`, pins_digest: `sha256:${"b".repeat(64)}` };
    const records = Array.from({ length: 64 }, () => ({ record_id: newAiNativeId("asm"), kind: "ASSESSMENT" as const, state: null, review_status: "PROPOSED" as const, retracted: false }));
    const payload = buildCompaction({ previous: null, coveredTurns: [{ turn_id: `trn_${"a".repeat(20)}`, role: "USER" }],
      facts: { pinned_refs: [], experiment_ids: [], plan_revision_ids: [], approval_ids: [], command_ids: [], records, tool_checkpoints: [], exposures: [] }, basis, reason: "THRESHOLD", maxBytes: 2_048 });
    expect(payload.working_state.records.length).toBeLessThan(64);
    expect([payload.truncated, payload.exposure_closure.policy]).toEqual([true, "EXPOSURE_REQUIRES_REVIEW"]);
  });
});
