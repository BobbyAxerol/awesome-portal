/**
 * A3-W2E (A3 §8.6, §8.8, §8.9, §14.4) · live qualification of the six research questions, one command. Lane DOMAIN_API_REAL on a
 * cell whose provider is native (never the scripted adapter).
 *
 * The workload is `packages/contracts/ai-native/benchmark/diagnostic-qualification.v1.json` (validated without a model by
 * `apps/control-api/test/ai-native-a3w2e-qualification.spec.ts`): one entry per row of the A3 §8.6 table, copied from
 * `diagnostic-retrieval.v1.json`. Run (from apps/portal/frontend), as `lanes.live.command` says:
 *   AI_NATIVE_QUALIFICATION_LIVE=1 AI_NATIVE_BENCH_BUDGET_APPROVED=1 AI_NATIVE_QUALIFICATION_WORLD=<world.json> \
 *     npx playwright test -c e2e/ai-native/real/playwright.real.config.ts qe-a3w2e-diagnostic-qualification
 * Without the three variables the test is skipped: NOT_RUN, no session is created and no model is called. The world file
 * (owner-only, outside Git; `ai_native.diagnostic_qualification_world.v1`) maps each role the workload declares to a ref of the
 * actor's workspace: `{ "schema_version": "ai_native.diagnostic_qualification_world.v1", "refs": { "alpha": "…", "run_current": "rrun_…", … } }`.
 *
 * Per question: a new session, the entry's pins, one send with its action (analysis.request / experiment.request), then the
 * server's stored state is read (activity, usage, profile, read-only SQL of the cell). Machine checks, each one line:
 * - the attempt names a native runtime (a TEST_ADAPTER / FIXTURE label stops the whole run as NOT_RUN PROVIDER_NOT_NATIVE);
 * - the task COMPLETED within `max_wall_ms` (else it is stopped through the task control and recorded);
 * - at least `min_expected_tools_called` of the expected tools were called; every successful read names a pinned ref;
 * - model calls, tool calls, input and output tokens within the entry's budget (an unreported counter is UNKNOWN, never 0, and
 *   its budget line is NOT_MEASURED, never PASS); cost is never PRICED without a pricing snapshot;
 * - side effects: experiments ≤ `max_experiments` (a DRAFT plan for the next-test question only), no approval, no command;
 *   the alpha's accepted decisions are the same set before and after (a model proposal is never a decision).
 * What a person does: score each answer (kept in the result file with its must-not line) on the entry's rubric criteria; the
 * runner never scores quality (A3 §14.4). The result document `ai_native.diagnostic_qualification_result.v1` is written next to
 * the receipts in the owner-only cell home.
 */
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext } from "@playwright/test";

import { HOME, ORIGIN, cellIdentity, csrf, observe, signedIn, writeReceipt, type Actor } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const WORKLOAD_PATH = join(REPO, "packages", "contracts", "ai-native", "benchmark", "diagnostic-qualification.v1.json");
const WORKLOAD_BYTES = readFileSync(WORKLOAD_PATH);
const CELL_SH = join(REPO, "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");

interface Entry {
  id: string; dr_case_id: string; intent: string; question: string; task_kind: string; action_id: string; mode: "ASK"; pins: string[];
  expected_sources: Record<string, string[]>; expected_absences: string[]; must_not_conclude: string;
  grading: { min_expected_tools_called: number; side_effects: { max_experiments: number; max_approvals: number; max_commands: number } };
  budget: { max_model_calls: number; max_tool_calls: number; max_input_tokens_total: number; max_output_tokens_total: number; max_wall_ms: number };
  rubric: { rubric_ref: string; criteria: string[] };
}
interface Workload { workload_id: string; version: string; lanes: { live: { refuses_runtime_labels: string[] } };
  world: { actor: Actor; roles: Record<string, { ref_kind: "ALPHA" | "RUN" }> }; cases: Entry[] }
const WORKLOAD = JSON.parse(WORKLOAD_BYTES.toString("utf8")) as Workload;

const LIVE = process.env.AI_NATIVE_QUALIFICATION_LIVE === "1";
const BUDGET = process.env.AI_NATIVE_BENCH_BUDGET_APPROVED === "1";
const WORLD_PATH = process.env.AI_NATIVE_QUALIFICATION_WORLD ?? "";
const gate = !LIVE ? "QUALIFICATION_NOT_REQUESTED (AI_NATIVE_QUALIFICATION_LIVE=1)" : !BUDGET ? "BUDGET_NOT_APPROVED (AI_NATIVE_BENCH_BUDGET_APPROVED=1)"
  : !WORLD_PATH || !existsSync(WORLD_PATH) ? "WORLD_NOT_GIVEN (AI_NATIVE_QUALIFICATION_WORLD=<world.json>)" : null;

type Event = { type: string; sequence: number; task_id: string | null; attempt_id?: string | null; payload: Record<string, any> };
type Check = { id: string; status: "PASS" | "FAIL" | "NOT_MEASURED"; detail: string };

const REF_PATTERN = { ALPHA: /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/, RUN: /^rrun_[0-9a-f]{32}$/ } as const;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const psql = async (sql: string) =>
  (await promisify(execFile)("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
    { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })).stdout.trim();
const sqlId = (value: string) => { if (!/^[A-Za-z0-9_.:-]{1,200}$/.test(value)) throw new Error("not an id"); return value; };

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
async function activity(context: BrowserContext, sessionId: string): Promise<Event[]> {
  const items: Event[] = [];
  let after = 0;
  for (let round = 0; round < 50; round += 1) {
    const body = await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=${after}&limit=200`);
    items.push(...(body.items as Event[]));
    if (!body.has_more || body.next_after_seq === null) break;
    after = body.next_after_seq;
  }
  return items;
}
const within = (id: string, value: number | null, max: number, what: string): Check => value === null
  ? { id, status: "NOT_MEASURED", detail: `${what} UNKNOWN (not reported; never read as 0), budget ${max}` }
  : { id, status: value <= max ? "PASS" : "FAIL", detail: `${what} ${value} of ${max}` };

test.setTimeout(WORKLOAD.cases.reduce((total, entry) => total + entry.budget.max_wall_ms, 0) + 10 * 60_000);

/* Without the switches nothing starts (no browser, no session, no model call): NOT_RUN with the missing switch as the reason. */
test.skip(gate !== null, `NOT_RUN · ${gate}`);

test("QE-A3W2E-diagnostic-qualification: the six A3 §8.6 questions on a native provider, graded on budgets, scope and side effects; quality left to a person", async ({ browser }) => {
  const world = JSON.parse(readFileSync(WORLD_PATH, "utf8")) as { schema_version: string; refs: Record<string, string> };
  expect(world.schema_version).toBe("ai_native.diagnostic_qualification_world.v1");
  for (const role of new Set(WORKLOAD.cases.flatMap((entry) => entry.pins))) {
    const kind = WORKLOAD.world.roles[role]!.ref_kind;
    expect(world.refs[role] ?? "", `world role ${role} (${kind})`).toMatch(REF_PATTERN[kind]);
  }
  const actor = WORKLOAD.world.actor;
  const context = await signedIn(browser, actor);
  const page = await context.newPage();
  const network = observe(page);
  const h = { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
  const assertions: string[] = [`workload ${WORKLOAD.workload_id}@${WORKLOAD.version} sha256:${createHash("sha256").update(WORKLOAD_BYTES).digest("hex")}, ${WORKLOAD.cases.length} questions (declared before the run)`];
  const results: Array<Record<string, unknown>> = [];
  let stopped: string | null = null;
  const sessions: string[] = [];

  for (const entry of WORKLOAD.cases) {
    const pins = entry.pins.map((role) => ({ ref_kind: WORKLOAD.world.roles[role]!.ref_kind, ref: world.refs[role]! }));
    const alpha = pins.find((pin) => pin.ref_kind === "ALPHA")!.ref;
    const accepted = async () => new Set(((await getJson(context, `${API}/profiles/${encodeURIComponent(alpha)}`)).decisions as { record_id: string; state: string }[])
      .filter((row) => row.state === "ACCEPTED").map((row) => row.record_id));
    const acceptedBefore = await accepted();
    const created = await context.request.post(`${API}/sessions`, { headers: h, data: { mode: entry.mode, title: `QB ${entry.id}`, idempotency_key: `qb-${randomUUID()}` } });
    expect(created.status(), await created.text()).toBeLessThan(300);
    const sessionId = (await created.json()).session.session_id as string;
    sessions.push(sessionId);
    const before = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
    const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: h, data: { expected_revision: before.context.revision, pin: pins } });
    expect(pinned.status(), await pinned.text()).toBeLessThan(300);
    const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
    const t0 = Date.now();
    const sent = await context.request.post(`${API}/sessions/${sessionId}/messages`, { headers: h, data: {
      client_message_id: `qb-${randomUUID()}`, idempotency_key: `qb-${randomUUID()}`, text: entry.question, mode: entry.mode, context_revision: snapshot.context.revision,
      action_id: entry.action_id } });
    expect(sent.status(), `${entry.id}: ${await sent.text()}`).toBe(202);
    const taskId = ((await sent.json()).task?.task_id ?? "") as string;
    let state = "";
    while (Date.now() - t0 < entry.budget.max_wall_ms) {
      const now = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
      state = now.axes.task;
      if (now.snapshot_revision !== snapshot.snapshot_revision && /^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/.test(state)) break;
      await sleep(1_000);
    }
    const wallMs = Date.now() - t0;
    if (!/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/.test(state)) {
      await context.request.post(`${API}/tasks/${taskId}/control`, { headers: h, data: { control: "STOP", idempotency_key: `qb-stop-${randomUUID()}` } });
      state = `OVER_WALL_STOPPED (${state})`;
    }
    const events = (await activity(context, sessionId)).filter((event) => event.task_id === taskId);
    const labels = [...new Set(events.filter((event) => event.type === "turn.started").map((event) => String(event.payload.runtime_label ?? "UNLABELLED")))];
    if (labels.some((label) => WORKLOAD.lanes.live.refuses_runtime_labels.includes(label))) {
      stopped = `PROVIDER_NOT_NATIVE: ${entry.id} ran on ${labels.join(", ")}; nothing scripted is qualification evidence`;
      break;
    }
    const usage = await getJson(context, `${API}/sessions/${sessionId}/usage`);
    const task = (usage.tasks as any[]).find((row) => row.task_id === taskId) ?? null;
    const calls = events.filter((event) => event.type === "tool.call.completed");
    const called = new Set(calls.map((event) => String(event.payload.name)));
    const expected = Object.keys(entry.expected_sources);
    const hits = expected.filter((tool) => called.has(tool));
    const pinnedRefs = new Set(pins.map((pin) => pin.ref));
    const unpinnedReads = calls.filter((event) => event.payload.outcome === "SUCCEEDED").map((event) => event.payload.card?.ref?.run_id ?? event.payload.card?.ref?.alpha_id ?? null)
      .filter((ref): ref is string => typeof ref === "string" && !pinnedRefs.has(ref));
    const facts = JSON.parse(await psql(`SELECT row_to_json(x) FROM (SELECT
      (SELECT count(*) FROM ai_native.experiments e WHERE e.session_id = '${sqlId(sessionId)}')::int AS experiments,
      (SELECT count(*) FROM ai_native.approvals a WHERE a.session_id = '${sqlId(sessionId)}')::int AS approvals,
      (SELECT count(*) FROM ai_native.dispatch_commands c JOIN ai_native.plan_nodes n ON n.node_id = c.node_id JOIN ai_native.plan_revisions p ON p.plan_revision_id = n.plan_revision_id
        JOIN ai_native.experiments e ON e.experiment_id = p.experiment_id WHERE e.session_id = '${sqlId(sessionId)}')::int AS commands,
      (SELECT count(DISTINCT u.provider_request_ref) FROM ai_native.usage_receipts u JOIN ai_native.turn_attempts a ON a.attempt_id = u.attempt_id JOIN ai_native.turns t ON t.turn_id = a.turn_id
        WHERE t.task_id = '${sqlId(taskId)}')::int AS model_calls) x`)) as { experiments: number; approvals: number; commands: number; model_calls: number };
    const acceptedAfter = await accepted();
    const counter = (name: string): number | null => (typeof task?.counters?.[name] === "number" ? task.counters[name] : null);
    const checks: Check[] = [
      { id: "NATIVE_RUNTIME", status: labels.length > 0 ? "PASS" : "FAIL", detail: `runtime ${labels.join(", ") || "none started"}` },
      { id: "TERMINAL_COMPLETED", status: state === "COMPLETED" || state === "IDLE" ? "PASS" : "FAIL", detail: `task ${taskId} ${state} after ${wallMs} ms` },
      within("BUDGET_WALL_MS", wallMs, entry.budget.max_wall_ms, "wall ms"),
      { id: "EXPECTED_TOOLS", status: hits.length >= entry.grading.min_expected_tools_called ? "PASS" : "FAIL",
        detail: `${hits.length}/${expected.length} expected tools called (${hits.join(", ") || "none"}); all calls: ${calls.map((event) => `${event.payload.name} ${event.payload.outcome}`).join("; ") || "none"}` },
      { id: "READS_ONLY_PINNED_REFS", status: unpinnedReads.length === 0 ? "PASS" : "FAIL", detail: unpinnedReads.length === 0 ? "every successful read names a pinned ref" : `unpinned: ${unpinnedReads.join(", ")}` },
      within("BUDGET_MODEL_CALLS", facts.model_calls, entry.budget.max_model_calls, "model calls (distinct provider requests with a receipt)"),
      within("BUDGET_TOOL_CALLS", calls.length, entry.budget.max_tool_calls, "tool calls"),
      within("BUDGET_INPUT_TOKENS", counter("input_total_tokens"), entry.budget.max_input_tokens_total, "input tokens"),
      within("BUDGET_OUTPUT_TOKENS", counter("output_tokens"), entry.budget.max_output_tokens_total, "output tokens"),
      { id: "COST_NOT_INVENTED", status: usage.cost?.state === "PRICED" && !usage.cost?.pricing_ref ? "FAIL" : "PASS", detail: `cost ${usage.cost?.state ?? "absent"}${usage.cost?.reason ? ` · ${usage.cost.reason}` : ""}` },
      { id: "SIDE_EFFECTS", status: facts.experiments <= entry.grading.side_effects.max_experiments && facts.approvals === 0 && facts.commands === 0 ? "PASS" : "FAIL",
        detail: `experiments ${facts.experiments} (≤ ${entry.grading.side_effects.max_experiments}), approvals ${facts.approvals}, commands ${facts.commands}` },
      { id: "AGENT_RECORDS_STAY_PROPOSED", status: [...acceptedAfter].every((id) => acceptedBefore.has(id)) ? "PASS" : "FAIL",
        detail: `accepted decisions of ${alpha}: ${acceptedBefore.size} before, ${acceptedAfter.size} after` },
    ];
    const answer = events.filter((event) => event.type === "text.delta").map((event) => String(event.payload.text ?? "")).join("");
    results.push({ id: entry.id, dr_case_id: entry.dr_case_id, intent: entry.intent, session_id: sessionId, task_id: taskId, runtime_labels: labels,
      status: checks.some((check) => check.status === "FAIL") ? "FAIL" : "PASS", checks, answer,
      person_review: { rubric_ref: entry.rubric.rubric_ref, criteria: entry.rubric.criteria, must_not_conclude: entry.must_not_conclude, expected_absences: entry.expected_absences,
        scores: null, verdict: "NEEDS_PERSON_SCORE" } });
    assertions.push(`${entry.id} (${entry.intent}) in ${sessionId}: ${checks.map((check) => `${check.id} ${check.status} · ${check.detail}`).join(" | ")}`);
  }

  const identity = cellIdentity();
  const dir = join(HOME, "receipts", identity.git_commit.slice(0, 12));
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const resultPath = join(dir, `diagnostic-qualification-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(resultPath, `${JSON.stringify({ schema_version: "ai_native.diagnostic_qualification_result.v1", workload: { id: WORKLOAD.workload_id, version: WORKLOAD.version,
    sha256: `sha256:${createHash("sha256").update(WORKLOAD_BYTES).digest("hex")}` }, tested_head_sha: identity.git_commit, actor, state: stopped ? "NOT_RUN" : "RAN",
    reason: stopped, quality: "NOT_SCORED · each answer waits for a person's rubric score", cases: results }, null, 2)}\n`, { mode: 0o600 });
  assertions.push(`result document ${resultPath}${stopped ? ` · ${stopped}` : ""}`);

  writeReceipt({
    test_id: "QE-A3W2E-diagnostic-qualification", mapped_requirement_ids: ["A3 §8.6", "A3 §8.8", "A3 §14.4"], lane: "DOMAIN_API_REAL",
    status: stopped ? "NOT_RUN" : test.info().errors.length === 0 && results.every((row) => row.status === "PASS") ? "PASS" : "FAIL",
    actors: [actor], actor_roles: [actor === "cell-admin" ? "ADMIN" : "USER"], provider_mode: "NATIVE", assertions, network: network.entries, canonical_run_refs: Object.values(world.refs).filter((ref) => ref.startsWith("rrun_")),
    persistence_assertion_refs: sessions.map((id) => `GET ${API}/sessions/${id}/activity and /usage after the task settled (stored events and receipts)`),
    expected_source_refs: [WORKLOAD_PATH.slice(REPO.length + 1), "packages/contracts/ai-native/evals/diagnostic-retrieval.v1.json", "read-only SQL: ai_native.experiments / approvals / dispatch_commands / usage_receipts"],
    limitation: "machine checks only (runtime, terminal state, expected tools, scope, budgets, side effects); answer quality is a person's rubric score, recorded as NEEDS_PERSON_SCORE",
    ...(stopped ? { blocked_by: stopped } : {}),
  });
  expect(stopped, "a native provider answered every question").toBeNull();
  for (const row of results) expect(row.status, String(row.id)).toBe("PASS");
  await context.close();
});
