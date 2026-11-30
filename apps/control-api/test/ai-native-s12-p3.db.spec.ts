/**
 * S12 P3 · the persistence-critical agent actions on the PostgreSQL
 * repositories (lane A + D, IN_PROCESS_TEST_DB): the same in-process cell as
 * the memory spec (`bootP3Cell` with `database`), scripted by the configured
 * test adapter, every fact read back by SQL.
 *
 * Skips cleanly without `TEST_DATABASE_URL` (NOT_RUN on the Mac; the lead runs
 * it on the server test DB). One disposable database for the file, every
 * migration applied, dropped afterwards; each test has its own workspace.
 * Covers: QE-T058 (failure after the committed receipt, Retry reuses it — one
 * proposal row), question TTL expiry, authoring apply CAS + stale refusal,
 * approval before dispatch (one approval, one command), review model error →
 * Retry READY, usage normalization (UNKNOWN stays NULL, FINAL counts once),
 * membership revoked right before the side effect (A2 §12.4). Nothing here is
 * a QuantBT run or a provider answer.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { buildPool } from "../src/db/pool";
import { bootP3Cell, CELL_ALPHA, eventsOf, P3Clock, p3Actor, type P3Actor, type P3Cell, type P3CellOptions } from "./ai-native-s12-p3.harness";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_s12p3_${randomUUID().replaceAll("-", "")}`;
const RUN = "rrun_0a05000000000000000000000000beef";

function databaseUrlFor(name: string): string {
  const url = new URL(baseUrl as string);
  url.pathname = `/${name}`;
  return url.toString();
}

describe.skipIf(!baseUrl)("AI Native S12 P3 · agent actions on the PostgreSQL repositories (TEST_DATABASE_URL)", () => {
  let database: Pool;
  const cells: P3Cell[] = [];
  const admin = () => new Pool({ connectionString: databaseUrlFor("postgres"), connectionTimeoutMillis: 5_000 });
  const rows = async <R>(sql: string, params: unknown[]): Promise<R[]> => (await database.query(sql, params)).rows as R[];
  let counter = 0;
  const actor = (): P3Actor => { counter += 1; return p3Actor(`s12db${counter}`, `ws_s12db${counter}`); };
  async function boot(a: P3Actor, options: Partial<P3CellOptions> = {}): Promise<P3Cell> {
    const cell = await bootP3Cell({ actors: [a], database, ...options });
    expect(cell.storeFamily).toBe("POSTGRES");
    cells.push(cell);
    return cell;
  }
  async function turn(cell: P3Cell, a: P3Actor, sessionId: string, text: string, options: { mode?: "ASK" | "BUILD"; action?: string } = {}) {
    const sent = await cell.send(a, sessionId, text, options);
    expect(sent.status, sent.body.slice(0, 300)).toBe(202);
    await cell.drain();
    return sent.json<{ turn: { turn_id: string }; attempt: { attempt_id: string; turn_id: string }; task: { task_id: string } }>();
  }
  const attemptRow = async (attemptId: string) => (await rows<{ status: string; terminal_reason: string | null }>(
    "SELECT status, terminal_reason FROM ai_native.turn_attempts WHERE attempt_id = $1", [attemptId]))[0]!;
  const taskRow = async (taskId: string) => (await rows<{ state: string; state_reason: string | null }>(
    "SELECT state, state_reason FROM ai_native.tasks WHERE task_id = $1", [taskId]))[0]!;
  const proposalCount = async (draftId: string) => Number((await rows<{ n: string }>("SELECT count(*)::text AS n FROM ai_native.proposals WHERE draft_id = $1", [draftId]))[0]!.n);

  beforeAll(async () => {
    const pool = admin();
    try { await pool.query(`CREATE DATABASE ${databaseName}`); } finally { await pool.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = buildPool(databaseUrlFor(databaseName));
  }, 120_000);

  afterEach(async () => {
    while (cells.length > 0) await cells.pop()!.close();
  });

  afterAll(async () => {
    await database?.end();
    const pool = admin();
    try { await pool.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await pool.end(); }
  });

  it("QE-T058: failure after the committed receipt, then Retry: the receipt is reused (dispatched false) — one proposal row", async () => {
    const a = actor();
    const cell = await boot(a);
    const session = await cell.openSession(a, "BUILD");
    const draft = await cell.draft(a, session);
    await cell.pin(a, session, [{ ref_kind: "DRAFT", ref: draft.draftId }]);
    const receipt = await turn(cell, a, session, "scenario:once_then_fail", { mode: "BUILD", action: "authoring.request" });
    expect((await attemptRow(receipt.attempt.attempt_id)).status).toBe("FAILED");
    expect(await proposalCount(draft.draftId)).toBe(1);
    const retried = await cell.call(a, "POST", `/turns/${receipt.attempt.turn_id}/retry`, { idempotency_key: cell.key("retry") });
    expect(retried.status, retried.body.slice(0, 300)).toBe(202);
    const retryAttempt = retried.json<{ attempt: { attempt_id: string; ordinal: number } }>().attempt;
    await cell.drain();
    expect([retryAttempt.ordinal, (await attemptRow(retryAttempt.attempt_id)).status]).toEqual([2, "COMPLETED"]);
    expect(await proposalCount(draft.draftId)).toBe(1);
    const reused = await rows<{ dispatched: boolean | null }>(`SELECT (payload->>'dispatched')::boolean AS dispatched FROM ai_native.checkpoints
      WHERE kind = 'TOOL_RESULT' AND attempt_id = $1 AND tool_call_id = 'tc_once_then_fail_1_0'`, [retryAttempt.attempt_id]);
    expect(reused.map((row) => row.dispatched)).toEqual([false]);
  });

  it("question TTL: the card row expires (no answer), the task row is STOPPED INTERACTION_EXPIRED, a late reply is refused typed", async () => {
    const a = actor();
    const clock = new P3Clock();
    const cell = await boot(a, { clock, flags: { AI_NATIVE_INTERACTION_TTL_MS: "60000" } });
    const session = await cell.openSession(a);
    const receipt = await turn(cell, a, session, "scenario:question");
    const [card] = await rows<{ interaction_id: string; revision: number; status: string }>(
      "SELECT interaction_id, revision, status FROM ai_native.interactions WHERE session_id = $1", [session]);
    expect(card!.status).toBe("AWAITING_USER");
    clock.advance(60_001);
    expect(await cell.expiry.sweep(clock.now())).toBe(1);
    const [expired] = await rows<{ status: string; answer: unknown; expiry_reason: string | null }>(
      "SELECT status, answer, expiry_reason FROM ai_native.interactions WHERE interaction_id = $1", [card!.interaction_id]);
    expect([expired!.status, expired!.answer]).toEqual(["EXPIRED", null]);
    expect(await taskRow(receipt.task.task_id)).toMatchObject({ state: "STOPPED", state_reason: "INTERACTION_EXPIRED" });
    const late = await cell.call(a, "POST", `/interactions/${card!.interaction_id}/reply`, { revision: card!.revision,
      answers: [{ question_id: "window", option_ids: ["is"], free_text: null }], skipped: false, idempotency_key: cell.key("late") });
    expect(late.status).toBe(409);
  });

  it("authoring: the AGENT proposal row, the person's Apply makes the next revision row (CAS); Apply on a moved head is refused and adds no row", async () => {
    const a = actor();
    const cell = await boot(a);
    const session = await cell.openSession(a, "BUILD");
    const draft = await cell.draft(a, session);
    await cell.pin(a, session, [{ ref_kind: "DRAFT", ref: draft.draftId }]);
    await turn(cell, a, session, "scenario:authoring_propose", { mode: "BUILD", action: "authoring.request" });
    const proposals = await rows<{ proposal_id: string; created_by_kind: string; base_revision_id: string }>(
      "SELECT proposal_id, created_by_kind, base_revision_id FROM ai_native.proposals WHERE draft_id = $1", [draft.draftId]);
    expect(proposals.map((row) => [row.created_by_kind, row.base_revision_id])).toEqual([["AGENT", draft.revisionId]]);
    const proposalId = proposals[0]!.proposal_id;
    const proposal = (await cell.call(a, "GET", `/proposals/${proposalId}`)).json<{ payload_digest: string }>();
    const revisionsBefore = Number((await rows<{ n: string }>("SELECT count(*)::text AS n FROM ai_native.draft_revisions WHERE draft_id = $1", [draft.draftId]))[0]!.n);
    const applied = await cell.call(a, "POST", `/proposals/${proposalId}/apply`, { expected_head_revision_id: draft.revisionId, payload_digest: proposal.payload_digest,
      idempotency_key: cell.key("apply") });
    expect(applied.status, applied.body.slice(0, 300)).toBe(201);
    const head = applied.json<{ revision: { revision_id: string } }>().revision.revision_id;
    const [row] = await rows<{ proposal_id: string | null; parent_revision_id: string | null }>(
      "SELECT proposal_id, parent_revision_id FROM ai_native.draft_revisions WHERE revision_id = $1", [head]);
    expect(row).toMatchObject({ proposal_id: proposalId, parent_revision_id: draft.revisionId });
    // A second proposal on the new head; the person saves first; Apply of the second on its stale base is refused.
    await turn(cell, a, session, "scenario:authoring_propose line=line_1_=_7", { mode: "BUILD", action: "authoring.request" });
    const second = (await rows<{ proposal_id: string }>("SELECT proposal_id FROM ai_native.proposals WHERE draft_id = $1 AND proposal_id <> $2", [draft.draftId, proposalId]))[0]!;
    const saved = await cell.call(a, "POST", `/drafts/${draft.draftId}/revisions`, { expected_head_revision_id: head, source_text: "line_1 = 5\nline_2 = 2\n",
      idempotency_key: cell.key("save") });
    expect(saved.status).toBe(201);
    const secondDigest = (await cell.call(a, "GET", `/proposals/${second.proposal_id}`)).json<{ payload_digest: string }>().payload_digest;
    const stale = await cell.call(a, "POST", `/proposals/${second.proposal_id}/apply`, { expected_head_revision_id: head, payload_digest: secondDigest,
      idempotency_key: cell.key("apply-stale") });
    expect(stale.status).toBe(409);
    const revisionsAfter = Number((await rows<{ n: string }>("SELECT count(*)::text AS n FROM ai_native.draft_revisions WHERE draft_id = $1", [draft.draftId]))[0]!.n);
    expect(revisionsAfter).toBe(revisionsBefore + 2); // the Apply and the person's save — never the stale Apply
  });

  it("experiment: the agent's plan is a DRAFT; dispatch before approval adds no command row; the approval writes one approval and one command", async () => {
    const a = actor();
    const cell = await boot(a);
    const session = await cell.openSession(a, "BUILD");
    const draft = await cell.draft(a, session);
    await cell.pin(a, session, [{ ref_kind: "DRAFT", ref: draft.draftId }]);
    const sent = await cell.send(a, session, "scenario:experiment_prepare", { mode: "BUILD", action: "experiment.request" });
    expect(sent.status).toBe(202);
    await cell.drain();
    const prepared = eventsOf(await cell.activity(a, session), "tool.call.completed").map((event) => event.payload as { name: string; card?: { experiment_id: string; plan_revision_id: string } })
      .find((payload) => payload.name === "experiments.prepare")!;
    const experimentId = prepared.card!.experiment_id;
    const counts = async () => (await rows<{ approvals: string; commands: string }>(`SELECT
      (SELECT count(*) FROM ai_native.approvals WHERE workspace_id = $1)::text AS approvals,
      (SELECT count(*) FROM ai_native.dispatch_commands WHERE workspace_id = $1)::text AS commands`, [a.workspaceId]))[0]!;
    expect(await counts()).toEqual({ approvals: "0", commands: "0" });
    const windows = { is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-06-08T00:00:00Z" }, oos: { start: "2026-06-08T00:00:00Z", end_exclusive: "2026-06-15T00:00:00Z" },
      holdout: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-17T00:00:00Z" } };
    const spec = { kind: "FIXED_WINDOW_BATCH", data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" }, random_seed: 7,
      configs: [{ config_key: "a", source: { kind: "REGISTERED_ALPHA_VERSION", ...CELL_ALPHA, digest: `sha256:${"c".repeat(64)}` }, pins: { rsi_length: 14 }, label: "RSI 14" }],
      window_sets: [{ window_key: "w1", windows }], baseline_config_key: "a", reuse: [], dispatch_order: null, derive_from: null };
    const compiled = await cell.call(a, "POST", `/experiments/${experimentId}/plans`, { expected_head_plan_revision_id: prepared.card!.plan_revision_id, spec, idempotency_key: cell.key("plan") });
    expect(compiled.status, compiled.body.slice(0, 300)).toBe(201);
    const plan = compiled.json<{ plan_revision_id: string; execution_manifest_digest: string; nodes: Array<{ node_id: string; disposition: string }> }>();
    const early = await cell.call(a, "POST", `/experiments/${experimentId}/dispatch`, { plan_revision_id: plan.plan_revision_id, idempotency_key: cell.key("early") });
    expect(early.status).toBe(409);
    expect(await counts()).toEqual({ approvals: "0", commands: "0" });
    const approved = await cell.call(a, "POST", `/experiments/${experimentId}/approvals`, { plan_revision_id: plan.plan_revision_id,
      execution_manifest_digest: plan.execution_manifest_digest, node_ids: plan.nodes.filter((node) => node.disposition === "EXECUTE").map((node) => node.node_id),
      consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, idempotency_key: cell.key("approve") });
    expect(approved.status, approved.body.slice(0, 300)).toBe(202);
    expect(await counts()).toEqual({ approvals: "1", commands: "1" });
    const [approval] = await rows<{ actor_user_id: string }>("SELECT actor_user_id FROM ai_native.approvals WHERE workspace_id = $1", [a.workspaceId]);
    expect(approval!.actor_user_id).toBe(a.userId);
  });

  it("review: a model error leaves no output row; Retry review is a second attempt row with a stored output; no command row", async () => {
    const a = actor();
    const cell = await boot(a, { hooks: { select: (input) => (input.userText.startsWith("Request review") ? "review_model_error" : null) } });
    const session = await cell.openSession(a, "ASK", [{ ref_kind: "RUN", ref: RUN }, { ref_kind: "ALPHA", ref: "alpha-demo" }]);
    const first = await cell.call(a, "POST", "/reviews", { session_id: session, scope: { run_ids: [RUN] }, idempotency_key: cell.key("review") });
    expect(first.status, first.body.slice(0, 300)).toBe(202);
    const firstId = first.json<{ review_id: string }>().review_id;
    await cell.drain();
    expect(await rows("SELECT review_id FROM ai_native.review_outputs WHERE review_id = $1", [firstId])).toEqual([]);
    const retry = await cell.call(a, "POST", "/reviews", { session_id: session, scope: { run_ids: [RUN] }, idempotency_key: cell.key("review-retry") });
    expect(retry.status, retry.body.slice(0, 300)).toBe(202);
    const retryId = retry.json<{ review_id: string }>().review_id;
    await cell.drain();
    const attempts = await rows<{ review_id: string; ordinal: number }>("SELECT review_id, ordinal FROM ai_native.review_attempts WHERE session_id = $1 ORDER BY ordinal", [session]);
    expect(attempts.map((row) => row.review_id)).toEqual([firstId, retryId]);
    expect((await rows("SELECT review_id FROM ai_native.review_outputs WHERE review_id = $1", [retryId])).length).toBe(1);
    expect(await rows("SELECT command_id FROM ai_native.dispatch_commands WHERE workspace_id = $1", [a.workspaceId])).toEqual([]);
  });

  it("usage: missing → no receipt row and UNKNOWN counters (null, never 0); cumulative → three revisions, unknown cache NULL, FINAL counted once", async () => {
    const a = actor();
    const cell = await boot(a);
    const missingSession = await cell.openSession(a);
    const missing = await turn(cell, a, missingSession, "scenario:usage_missing");
    expect(await rows("SELECT usage_id FROM ai_native.usage_receipts WHERE attempt_id = $1", [missing.attempt.attempt_id])).toEqual([]);
    const missingRead = (await cell.call(a, "GET", `/sessions/${missingSession}/usage`)).json<{ availability: string; counters: Record<string, number | null> }>();
    expect(missingRead.availability).toBe("UNKNOWN");
    expect(Object.values(missingRead.counters).every((value) => value === null)).toBe(true);
    const cumulativeSession = await cell.openSession(a);
    const cumulative = await turn(cell, a, cumulativeSession, "scenario:usage_cumulative");
    const receipts = await rows<{ usage_revision: number; availability: string; cache_read_input_tokens: number | null; final: boolean }>(
      "SELECT usage_revision, availability, cache_read_input_tokens::int AS cache_read_input_tokens, final FROM ai_native.usage_receipts WHERE attempt_id = $1 ORDER BY usage_revision", [cumulative.attempt.attempt_id]);
    expect(receipts.map((row) => [row.usage_revision, row.availability, row.cache_read_input_tokens])).toEqual([[1, "PARTIAL", null], [2, "PARTIAL", null], [3, "REPORTED", 0]]);
    const read = (await cell.call(a, "GET", `/sessions/${cumulativeSession}/usage`)).json<{ counters: Record<string, number | null> }>();
    expect(read.counters).toMatchObject({ ordinary_input_tokens: 300, output_tokens: 20 });
  });

  it("A2 §12.4: membership row deleted right before the side-effect tool: refused MEMBERSHIP_REVOKED, attempt CANCELLED_BY_POLICY, no proposal row", async () => {
    const a = actor();
    let holder: P3Cell | null = null;
    const cell = await boot(a, { hooks: { onMarker: async (name) => { if (name === "revoke") await holder!.revokeMembership(a); } } });
    holder = cell;
    const session = await cell.openSession(a, "BUILD");
    const draft = await cell.draft(a, session);
    await cell.pin(a, session, [{ ref_kind: "DRAFT", ref: draft.draftId }]);
    const sent = await cell.send(a, session, "scenario:revoke_before_side_effect", { mode: "BUILD", action: "authoring.request" });
    expect(sent.status).toBe(202);
    const receipt = sent.json<{ attempt: { attempt_id: string }; task: { task_id: string } }>();
    await cell.drain();
    const denied = await rows<{ outcome: string; failure_code: string }>(`SELECT payload->>'outcome' AS outcome, payload->>'failure_code' AS failure_code
      FROM ai_native.events WHERE session_id = $1 AND type = 'tool.call.completed' AND payload->>'name' = 'draft.propose_change'`, [session]);
    expect(denied).toEqual([{ outcome: "DENIED", failure_code: "MEMBERSHIP_REVOKED" }]);
    expect((await attemptRow(receipt.attempt.attempt_id)).terminal_reason).toBe("CANCELLED_BY_POLICY");
    expect((await taskRow(receipt.task.task_id)).state_reason).toBe("MEMBERSHIP_REVOKED");
    expect(await proposalCount(draft.draftId)).toBe(0);
  });
});
