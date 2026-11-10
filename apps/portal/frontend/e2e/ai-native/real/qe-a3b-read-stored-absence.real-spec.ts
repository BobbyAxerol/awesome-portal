/**
 * A3 U-R2 (DX-77, BR-21): the agent's report read on a run with no stored report answers a typed absence and writes nothing, on the cell.
 * Lane BROWSER_QUANTBT_REAL. The model is the scripted TEST_ADAPTER; every tool call goes through the real gateway; what the tool handed the
 * model is read from its stored TOOL_RESULT checkpoint (read-only SQL, as QE-P15 / QE-P20B).
 *
 * A built-in Delta run is created and cancelled at once through Research's own routes (setup), so it reaches a terminal state with no report.
 * `scenario:read_more` (run pinned) calls `research.read_report` among the other reads, twice (two turns): each call SUCCEEDS with the typed
 * absence `ai_native.stored_report_absence.v1` (`availability.state` NOT_STORED, a reason, the build action or null), no report body, and
 * every report table and Research's audit log keep the same rows across both turns (`run_report_manifests_v1`, `run_report_annotations_v1`,
 * `run_report_export_jobs_v1`, `run_report_materialization_retries_v1`, `research.audit_log` of the run; read-only SQL). The reads after it in
 * the same turn still run. The absence comes back the same after a page reload and in the second turn (repeated reads).
 *
 * Fault half (lane F, unit / DB): `research-report-read-stored.spec.ts` (every reason), `ai-native-a3b-read-stored.db.spec.ts` (row snapshot of
 * every report table + audit across 3 service and 3 agent reads; the old detail read writes a FAILED retry row; 403 / 404).
 */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, handedBody, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const ALPHA = "delta-rsi-polynomial-alpha";
const CELL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const ABSENCE_REASONS = ["RUN_NOT_TERMINAL", "RUN_RECOVERY_REQUIRED", "RUN_TERMINAL_WITHOUT_REPORT", "REPORT_NOT_STORED", "REPORT_REPAIR_RETRYING",
  "REPORT_REPAIR_FAILED", "NATIVE_REPORT_NOT_DELIVERED"];

test.setTimeout(30 * 60_000);

type Call = { tool_call_id: string; name: string; outcome: string; failure_code: string | null; summary?: string; card?: { ref?: Record<string, string>; absence?: { code: string } | null } };
type ToolEvent = { type: string; task_id: string | null; payload: Call };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });
const psql = async (sql: string) =>
  (await promisify(execFile)("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
    { timeout: 120_000 })).stdout.trim();
/** Every row of the run in the report tables and Research's audit log, as text (read-only). */
const reportRows = async (runId: string) => psql([
  "run_report_manifests_v1", "run_report_annotations_v1", "run_report_export_jobs_v1", "run_report_materialization_retries_v1",
].map((table) => `SELECT '${table}', count(*), coalesce(md5(string_agg(to_jsonb(t)::text, '|' ORDER BY to_jsonb(t)::text)), '-') FROM research.${table} t WHERE t.run_id = '${runId}'`)
  .concat([`SELECT 'audit_log', count(*), coalesce(md5(string_agg(to_jsonb(a)::text, '|' ORDER BY to_jsonb(a)::text)), '-') FROM research.audit_log a WHERE to_jsonb(a)::text LIKE '%${runId}%'`])
  .join(" UNION ALL "));

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

/** Setup (not under test): a built-in Delta run created and cancelled at once through Research's routes, followed to a terminal state. */
async function cancelledRun(context: BrowserContext): Promise<{ runId: string; state: string }> {
  const h = await headers(context);
  const install = await context.request.post("/api/v1/research/run-producer/p04-delta/install", { headers: h, data: {} });
  expect(install.status(), await install.text()).toBeLessThan(300);
  const binding = await install.json();
  const release = (await getJson(context, "/api/v1/research/quantbt/atlas")).atlas.current_release;
  const requested_spec = {
    schema_version: "research.requested-spec.v1",
    alpha_binding: { alpha_id: binding.alpha_id, alpha_version_id: binding.alpha_version_id },
    not_publishable: false, strategy_id: binding.alpha_id, execution_route: "signal_notional", route_params: {},
    data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" },
    protocol: "three_window_decay",
    windows: { is: { start: "2026-05-01T00:00", end_exclusive: "2026-07-01T00:00" }, oos: { start: "2026-07-01T00:00", end_exclusive: "2026-08-01T00:00" },
      holdout: { start: "2026-08-01T00:00", end_exclusive: "2026-08-15T00:00" } },
    optimization_mode: "mode_1_decay", optimization_schedule: "global", parameter_space_overrides: [], optuna_trials: 1, early_stopping: null,
    random_seed: null, optimization_config: {}, client: { engine_release_id: release.release_id, config_digest: release.config_digest },
  };
  const preflight = await context.request.post("/api/v1/research/preflights", { headers: h, data: { requested_spec } });
  expect(preflight.status(), await preflight.text()).toBeLessThan(300);
  const created = await context.request.post("/api/v1/research/runs", { headers: h,
    data: { schema_version: "research.run-create.v1", client_intent_id: `qe-a3b-${randomUUID()}`, preflight_token: (await preflight.json()).preflight_token, requested_spec } });
  expect(created.status(), await created.text()).toBeLessThan(300);
  const body = await created.json();
  const runId = (body.run_id ?? body.run?.run_id) as string;
  const cancel = await context.request.post(`/api/v1/research/runs/${runId}/cancel`, { headers: h,
    data: { workspace_id: workspaceOf("cell-admin"), reason: `QE-A3B ${NONCE}: a run with no stored report` } });
  expect(cancel.status(), await cancel.text()).toBeLessThan(300);
  let state = "";
  await expect.poll(async () => (state = (await getJson(context, `/api/v1/research/runs/${runId}/progress`)).current?.effective_status ?? ""),
    { timeout: 15 * 60_000, intervals: [5_000] }).toMatch(/^(CANCELLED|FAILED|COMPLETED)$/);
  return { runId, state };
}

async function send(page: Page, text: string): Promise<string> {
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  const body = await response.json();
  return (body.task?.task_id ?? body.receipt?.task?.task_id ?? body.first_turn?.task?.task_id ?? "") as string;
}

test("QE-A3B-read-stored: the agent's report read on a run without a stored report answers the typed absence, twice, and leaves every report and audit row unchanged", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const { runId, state } = await cancelledRun(context);
  test.skip(state === "COMPLETED", `the run completed before the cancel landed (${runId}); QE-P15 covers a completed run`);
  const before = await reportRows(runId);
  assertions.push(`setup (Research routes, not under test): built-in Delta run ${runId} created and cancelled → ${state}; report + audit rows before (cell psql, read-only): ${before.replace(/\n/g, "; ")}`);

  await page.goto(`${ROOT}/start`);
  await send(page, `QE-A3B ${NONCE}: read ${runId}, which has no report.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const settled = () => expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 300_000, intervals: [1_000] })
    .toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  await settled();
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context),
    data: { expected_revision: snapshot.context.revision, pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: ALPHA }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  await page.reload();
  assertions.push(`setup (API, not under test): 01 session ${sessionId} pins RUN ${runId} + ALPHA ${ALPHA}`);

  const handed = async (toolCallId: string) => JSON.parse(await psql(`SELECT c.payload::text FROM ai_native.checkpoints c JOIN ai_native.turns t ON t.turn_id = c.turn_id WHERE t.session_id = '${sessionId}' AND c.kind = 'TOOL_RESULT' AND c.tool_call_id = '${toolCallId}' ORDER BY c.created_at DESC LIMIT 1`)) as
    { result: { outcome: string; output?: { content: string; content_trust: string } } };
  const answers: string[] = [];
  for (const turn of [1, 2]) {
    const cursor = (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).event_cursor as number;
    const task = await send(page, "scenario:read_more");
    await settled();
    const events = ((await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=${cursor}&limit=200`)).items ?? []) as ToolEvent[];
    const calls = events.filter((event) => event.type === "tool.call.completed" && event.task_id === task).map((event) => event.payload);
    const index = calls.findIndex((call) => call.name === "research.read_report");
    expect(index, `turn ${turn}: the report read was asked for`).toBeGreaterThanOrEqual(0);
    const report = calls[index]!;
    expect([report.outcome, report.failure_code ?? null], `turn ${turn}`).toEqual(["SUCCEEDED", null]);
    const result = await handed(report.tool_call_id);
    expect(result.result.output!.content_trust).toBe("UNTRUSTED_TOOL_OUTPUT");
    const body = handedBody<any>(result.result.output!.content);
    expect(body.schema_version).toBe("ai_native.stored_report_absence.v1");
    expect(body.availability.state).toBe("NOT_STORED");
    expect(ABSENCE_REASONS).toContain(body.availability.reason_code);
    expect(JSON.stringify(body), "no report body, no number").not.toMatch(/"(sharpe|pnl|equity|metrics|sections)"/i);
    if (body.build_action !== null) expect(["researchReportDetailGetV1", "researchProgressGetV1"]).toContain(body.build_action.operation_id);
    answers.push(`${body.availability.reason_code} · build_action ${body.build_action ? `${body.build_action.kind} ${body.build_action.operation_id} may_materialize ${body.build_action.may_materialize}` : "null"}`);
    const later = calls.slice(index + 1);
    expect(later.length, `turn ${turn}: reads after the report read`).toBeGreaterThan(0);
    expect(later.every((call) => call.outcome === "SUCCEEDED" || (call.outcome === "FAILED" && /^READ_/.test(call.failure_code ?? ""))), later.map((c) => `${c.name} ${c.outcome} ${c.failure_code ?? ""}`).join("; ")).toBe(true);
    const after = await reportRows(runId);
    expect(after, `turn ${turn}: no report or audit row changed`).toBe(before);
    assertions.push(`turn ${turn} scenario:read_more (task ${task}): research.read_report SUCCEEDED, handed the typed absence ${answers.at(-1)} (summary "${report.summary ?? ""}"); the ${later.length} reads after it ran; report + audit rows after the turn equal the rows before`);
  }
  expect(answers[1], "the second read answers the same absence").toBe(answers[0]);

  await page.reload();
  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText("I read the pinned refs page by page.", { timeout: 60_000 });
  expect(await reportRows(runId)).toBe(before);
  assertions.push("after page.reload() the agent's closing line comes back from the server; the rows are still the rows before");

  writeReceipt({
    test_id: "QE-A3B-read-stored",
    mapped_requirement_ids: ["QE-T090"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["research report tables + research.audit_log rows of the run before / after each turn (cell psql, read-only, md5 of the rows)", "TOOL_RESULT checkpoints (read-only SQL)", "01 after page.reload()"],
    expected_source_refs: [`GET /research/runs/${runId}/progress`, "ResearchReportService.readStored (no route; the reader port)"],
    limitation: "the run is created and cancelled through Research's routes (setup); a run that completes before the cancel lands is skipped (QE-P15 covers it); the model is the scripted adapter",
  });
  await context.close();
});
