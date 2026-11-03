/**
 * QE-T090 (a read-only report never materializes; the refusal blocks no other reader), on the cell (A2 §17; S12-P15).
 * Lane BROWSER_QUANTBT_REAL. The model is the scripted TEST_ADAPTER; every tool call goes through the real gateway.
 *
 * A3 U-R2 (DX-77): Research's report detail read can repair a missing report upstream (a write), so the agent reads through
 * `ResearchReportService.readStored` instead: the stored report, or a typed absence (`NOT_STORED` + reason + the build action
 * the person may take), never a build, repair or export. On a fresh COMPLETED built-in Delta run whose report nobody has
 * opened, `scenario:read_more` calls every remaining read in one turn, the report read among them: it SUCCEEDS (stored or typed
 * absence), the reads after it in the same turn still run, and the run's report rows are the same afterwards
 * (`research.run_report_manifests_v1`, `run_report_export_jobs_v1`, read-only SQL). The person then opens the run's Report
 * screen: that manual read is Research's own and the rows it writes are counted, which shows the side effect the agent path never triggers.
 * (Before A3 the report read was refused REPORT_READ_HAS_SIDE_EFFECT / TOOL_NOT_IN_TASK_SUBSET; that receipt is superseded.)
 *
 * Setup through the API (not under test): the run (Research's own preflight / create routes, ADMIN), the pins.
 * The executor's own refusal of a non-FIXTURE report reader is the fault half (lane F): unit `ai-native-readers-2.spec.ts`,
 * `ai-native-s11-k2.spec.ts`.
 */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const ALPHA = "delta-rsi-polynomial-alpha";
const CELL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");

test.setTimeout(30 * 60_000);

type Card = { kind: string; source_kind?: string; ref?: Record<string, string> };
type ToolEvent = { type: string; task_id: string | null; payload: { name?: string; outcome?: string; failure_code?: string | null; card?: Card } };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });
const psql = async (sql: string) =>
  (await promisify(execFile)("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
    { timeout: 120_000 })).stdout.trim();
const reportRows = async (runId: string) => {
  const [manifests, jobs] = (await psql(`SELECT (SELECT count(*) FROM research.run_report_manifests_v1 WHERE run_id = '${runId}') || ' ' || (SELECT count(*) FROM research.run_report_export_jobs_v1 WHERE run_id = '${runId}')`)).split(" ");
  return { manifests: Number(manifests), jobs: Number(jobs) };
};

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

/** Setup (not under test): one built-in Delta fixed run through Research's own routes, followed to COMPLETED. */
async function deltaRun(context: BrowserContext): Promise<string> {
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
    data: { schema_version: "research.run-create.v1", client_intent_id: `qe-p15-${randomUUID()}`, preflight_token: (await preflight.json()).preflight_token, requested_spec } });
  expect(created.status(), await created.text()).toBeLessThan(300);
  const body = await created.json();
  const runId = (body.run_id ?? body.run?.run_id) as string;
  await expect.poll(async () => (await getJson(context, `/api/v1/research/runs/${runId}/progress`)).current?.effective_status, { timeout: 15 * 60_000, intervals: [5_000] }).toBe("COMPLETED");
  return runId;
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

test("QE-P15-report-readonly: the agent's report read is refused before anything runs, writes no report row and blocks no later read; the person's manual Report read is Research's own", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const runId = await deltaRun(context);
  const before = await reportRows(runId);
  assertions.push(`setup (Research routes, not under test): built-in Delta fixed run ${runId} COMPLETED; report rows before (cell psql, read-only): manifests ${before.manifests}, export jobs ${before.jobs}`);

  await page.goto(`${ROOT}/start`);
  await send(page, `QE-P15 ${NONCE}: read ${runId} without its report.`);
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

  const cursor = (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).event_cursor as number;
  const task = await send(page, "scenario:read_more");
  await settled();
  const events = ((await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=${cursor}&limit=200`)).items ?? []) as ToolEvent[];
  const calls = events.filter((event) => event.type === "tool.call.completed" && event.task_id === task);
  const index = calls.findIndex((call) => call.payload.name === "research.read_report");
  expect(index, "the report read was asked for").toBeGreaterThanOrEqual(0);
  const report = calls[index]!.payload;
  expect([report.outcome, report.failure_code ?? null], "A3 U-R2: the stored read is offered and answers").toEqual(["SUCCEEDED", null]);
  expect(report.card?.ref?.run_id ?? report.card?.ref?.ref, "the card names the pinned run").toBeDefined();
  const later = calls.slice(index + 1);
  expect(later.map((call) => call.payload.name)).toEqual(["research.read_release_candidate", "research.read_run_progress", "readouts.read"]);
  const laterRan = later.filter((call) => call.payload.outcome === "SUCCEEDED" || (call.payload.outcome === "FAILED" && /^READ_/.test(call.payload.failure_code ?? "")));
  expect(laterRan.length, `reads after the refusal: ${later.map((c) => `${c.payload.name} ${c.payload.outcome} ${c.payload.failure_code ?? ""}`).join("; ")}`).toBe(later.length);
  const progress = later.find((call) => call.payload.name === "research.read_run_progress")!.payload;
  expect(progress.outcome).toBe("SUCCEEDED");
  const afterAgent = await reportRows(runId);
  expect(afterAgent, "the agent path wrote no report row").toEqual(before);
  assertions.push(`01 scenario:read_more (task ${task}) → ${calls.length} calls; research.read_report ${report.outcome} (card ${JSON.stringify(report.card?.ref ?? null)}); the reads after it in the same turn: ${later.map((c) => `${c.payload.name} ${c.payload.outcome}${c.payload.failure_code ? ` ${c.payload.failure_code}` : ""}`).join("; ")}; report rows after the turn: manifests ${afterAgent.manifests}, export jobs ${afterAgent.jobs} (unchanged)`);

  await page.reload();
  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText("I read the pinned refs page by page.", { timeout: 60_000 });
  assertions.push("after page.reload() the agent's closing line of the turn comes back from the server");

  /* The person's own report read: Research's screen, Research's rule. */
  const reportPage = await context.newPage();
  const reportNetwork = observe(reportPage);
  const reportRead = reportPage.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname === `/api/v1/quantbt/runs/${runId}/report`, { timeout: 120_000 });
  await reportPage.goto(`/research/quantbt/runs/${runId}/report`);
  await expect(reportPage.locator("[data-screen='run-report']")).toBeVisible({ timeout: 60_000 });
  const reportStatus = (await reportRead).status();
  await reportPage.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => null);
  const afterManual = await reportRows(runId);
  assertions.push(`the person opens Report (/research/quantbt/runs/${runId}/report): GET /quantbt/runs/{id}/report ${reportStatus}; report rows after: manifests ${afterManual.manifests}, export jobs ${afterManual.jobs}${afterManual.manifests > before.manifests ? " (the manual read sealed the report: the side effect AI Native refuses to trigger)" : " (no row: the read sealed nothing on this run)"}`);
  expect(reportStatus).toBe(200);

  writeReceipt({
    test_id: "QE-P15-report-readonly",
    mapped_requirement_ids: ["QE-T090"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: [...network.entries, ...reportNetwork.entries], canonical_run_refs: [runId],
    persistence_assertion_refs: ["research.run_report_manifests_v1 / run_report_export_jobs_v1 counts before and after (cell psql, read-only)", "GET /ai-native/sessions/{id}/activity", "01 after page.reload()"],
    expected_source_refs: [`GET /research/runs/${runId}/progress`, `GET /quantbt/runs/${runId}/report (the person's read)`],
    limitation: "the run is made through Research's routes (setup); whether the stored read answers STORED or NOT_STORED depends on whether Research sealed the report core at completion; the typed absence on a run with no stored report is QE-A3B-read-stored (qe-a3b-read-stored-absence.real-spec.ts); the row snapshot over every report table is DB-tested (ai-native-a3b-read-stored.db.spec.ts)",
  });
  await context.close();
});
