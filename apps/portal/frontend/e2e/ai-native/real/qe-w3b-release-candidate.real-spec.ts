/**
 * A3-W3B · research.read_release_candidate through the gateway on the cell (QF-GW-16). Lane BROWSER_QUANTBT_REAL. The model is the scripted
 * TEST_ADAPTER; the call goes through the real gateway; what it handed the model is read from its stored TOOL_RESULT checkpoint (read-only
 * SQL, as QE-P19B) and compared with the person's own read of the composition.
 *
 * Own flag slot: `CONTROL_API_FEATURE_RESEARCH_RELEASE_CANDIDATES=true` (Research's P21 composer; its prerequisites REPORTS and LINEAGE are
 * already on in the cell), see S12_A3_W3B_ASBUILT §3.
 *
 * Setup (Research routes, not under test): one built-in Delta fixed run followed to COMPLETED; the person opens its Report, then its release
 * candidate composition (GET /quantbt/runs/{id}/release-candidate).
 *  - The person's read answers 200: `scenario:read_more` (RUN and ALPHA pinned) asks for the composition; the call is SUCCEEDED and the handed
 *    head (schema, run, state, run status, report sealed, availability, source fingerprint) equals the person's own read. Receipt PASS.
 *  - The person's read is refused by Research (a reason outside AI Native): the agent's call must not succeed either; the native refusal is
 *    recorded as the receipt's blocker, status BLOCKED, never PASS.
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
const CELL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const HEAD = ["schema_version", "run_id", "state", "run_status", "report_sealed", "availability", "source_fingerprint"] as const;

test.setTimeout(30 * 60_000);

type Call = { tool_call_id: string; name: string; outcome: string; failure_code: string | null; summary?: string; card?: { ref?: Record<string, string>; absence?: { code: string } | null } };
type Event = { type: string; task_id: string | null; payload: Call };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });
const psql = async (sql: string) =>
  (await promisify(execFile)("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
    { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })).stdout.trim();

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

/** Setup (not under test): one built-in Delta fixed run through Research's own routes, followed to COMPLETED (as QE-P19B). */
async function deltaRun(context: BrowserContext): Promise<{ alpha: string; runId: string }> {
  const h = await headers(context);
  const install = await context.request.post("/api/v1/research/run-producer/p04-delta/install", { headers: h, data: {} });
  expect(install.status(), await install.text()).toBeLessThan(300);
  const installed = await install.json();
  const release = (await getJson(context, "/api/v1/research/quantbt/atlas")).atlas.current_release;
  const requested_spec = {
    schema_version: "research.requested-spec.v1",
    alpha_binding: { alpha_id: installed.alpha_id, alpha_version_id: installed.alpha_version_id },
    not_publishable: false, strategy_id: installed.alpha_id, execution_route: "signal_notional", route_params: {},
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
    data: { schema_version: "research.run-create.v1", client_intent_id: `qe-w3b-rc-${randomUUID()}`, preflight_token: (await preflight.json()).preflight_token, requested_spec } });
  expect(created.status(), await created.text()).toBeLessThan(300);
  const body = await created.json();
  const runId = (body.run_id ?? body.run?.run_id) as string;
  await expect.poll(async () => (await getJson(context, `/api/v1/research/runs/${runId}/progress`)).current?.effective_status, { timeout: 15 * 60_000, intervals: [5_000] }).toBe("COMPLETED");
  return { alpha: installed.alpha_id as string, runId };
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

test("QE-W3B-release-candidate: with the composer on, the release candidate the agent read equals the person's own read (or the native refusal is recorded)", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");

  const { alpha, runId } = await deltaRun(context);
  const report = await context.request.get(`/api/v1/quantbt/runs/${runId}/report?workspace_id=${workspace}`);
  expect(report.status(), await report.text().catch(() => "")).toBe(200);
  const reportBody = await report.json();
  const person = await context.request.get(`/api/v1/quantbt/runs/${runId}/release-candidate?workspace_id=${workspace}`);
  const personText = await person.text();
  expect(person.status(), "the composer flag is on in this slot (a 503 means the slot is not set, S12_A3_W3B_ASBUILT §3)").not.toBe(503);
  const personBody = (() => { try { return JSON.parse(personText) as Record<string, unknown>; } catch { return {} as Record<string, unknown>; } })();
  const nativeRefusal = person.status() === 200 ? null : `${person.status()} ${String((personBody.error as { code?: string } | undefined)?.code ?? personBody.code ?? personText.slice(0, 120))}`;
  assertions.push(`setup (Research routes, not under test): run ${runId} COMPLETED; the person's Report ${reportBody.schema_version}; the person's GET /quantbt/runs/{id}/release-candidate answers ${person.status()} ${person.status() === 200 ? `${personBody.schema_version} state ${personBody.state}, run ${personBody.run_status}, report_sealed ${personBody.report_sealed}, availability ${JSON.stringify(personBody.availability)}` : personText.slice(0, 260)}`);

  await page.goto(`${ROOT}/start`);
  await send(page, `QE-W3B release candidate ${NONCE}.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshot = () => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const settled = () => expect.poll(async () => (await snapshot()).axes.task, { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  await settled();
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context),
    data: { expected_revision: (await snapshot()).context.revision, pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alpha }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  await page.reload();

  const task = await send(page, "scenario:read_more");
  await expect.poll(async () => ((await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items as Event[])
    .some((event) => event.task_id === task && (event.type === "turn.completed" || event.type === "turn.failed")), { timeout: 300_000, intervals: [1_000] }).toBe(true);
  await settled();
  const calls = ((await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items as Event[])
    .filter((event) => event.type === "tool.call.completed" && event.task_id === task).map((event) => event.payload);
  const candidate = calls.find((call) => call.name === "research.read_release_candidate");
  expect(candidate, "read_more asked for the release candidate").toBeDefined();
  const text = await psql(`SELECT c.payload::text FROM ai_native.checkpoints c JOIN ai_native.turns t ON t.turn_id = c.turn_id WHERE t.session_id = '${sessionId}' AND c.kind = 'TOOL_RESULT' AND c.tool_call_id = '${candidate!.tool_call_id}' ORDER BY c.created_at DESC LIMIT 1`);
  const handed = JSON.parse(text) as { result: { outcome: string; output?: { content: string; content_trust: string }; failure?: { code: string; message_safe: string } } };

  if (nativeRefusal === null) {
    expect([candidate!.outcome, candidate!.failure_code ?? null]).toEqual(["SUCCEEDED", null]);
    expect(handed.result.output!.content_trust).toBe("UNTRUSTED_TOOL_OUTPUT");
    const body = handedBody<Record<string, unknown>>(handed.result.output!.content);
    for (const key of HEAD) expect(body[key], `handed ${key} = the person's read`).toEqual(personBody[key]);
    expect(candidate!.card?.ref?.run_id).toBe(runId);
    assertions.push(`research.read_release_candidate: SUCCEEDED, "${candidate!.summary}"; handed ${HEAD.map((key) => `${key} ${JSON.stringify(body[key])}`).join(", ")} = the person's own GET release-candidate`);
  } else {
    // The person is refused by Research for a reason outside AI Native: the agent must not read more than the person.
    expect(candidate!.outcome).not.toBe("SUCCEEDED");
    assertions.push(`BLOCKED evidence: the person's own read is refused by Research (${nativeRefusal}); the agent's call ${candidate!.outcome} ${candidate!.failure_code ?? ""}, handed "${handed.result.failure?.message_safe ?? ""}"`);
  }
  const later = calls.slice(calls.indexOf(candidate!) + 1);
  expect(later.length, "the reads after it in the turn still ran").toBeGreaterThan(0);

  writeReceipt({
    test_id: "QE-W3B-release-candidate",
    mapped_requirement_ids: ["QF-GW-16"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length > 0 ? "FAIL" : nativeRefusal === null ? "PASS" : "BLOCKED",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["ai_native.checkpoints TOOL_RESULT row of the call (cell psql, read-only)", `GET ${API}/sessions/{id}/activity`],
    expected_source_refs: ["GET /quantbt/runs/{id}/release-candidate (the person's own read)", "GET /quantbt/runs/{id}/report"],
    blocked_by: nativeRefusal === null ? null : `Research · release candidate composition refused for the person: ${nativeRefusal}`,
    limitation: "the composition (view COMPOSE) only; sealing a candidate and its pack are the person's Research actions, not an agent tool",
  });
  await context.close();
});
