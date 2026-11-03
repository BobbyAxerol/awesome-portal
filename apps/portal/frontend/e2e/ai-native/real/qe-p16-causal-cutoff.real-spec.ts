/**
 * QE-T067 (the causal cutoff refuses the future through data, notes, attachments and summary) and the causal half of QE-J09, on the cell (A2 §13.5; S12-P16).
 * Lane BROWSER_DOMAIN_REAL. The model is the scripted TEST_ADAPTER; every tool call goes through the real gateway.
 *
 * A DATASET market context resolved with a cutoff is pinned next to the built-in alpha (with a run, so its profile is readable) and a saved brief. The refusal needs no bar: the
 * gateway checks the window before it reads, so this does not wait for R5.
 * - Contrast: the same scenario in a CHAT task reads everything, and its plan carries the brief (the marker test below is not vacuous).
 * - Data: in an AUTHORING task from 03 a read inside the cutoff passes, a read past it is DENIED AI_NATIVE_ANALYSIS_CUTOFF_REFUSED with no card.
 * - Notes: the brief leaves the plan (NOT_ADMITTED, excluded CUTOFF_UNKNOWN) and profiles.read is refused before it reads (finding F29).
 * - Attachments: V1 attachments are ids only; they travel as IDS_ONLY items and carry no value.
 * - Summary: a checkpoint written after a turn naming a future note holds neither that turn's text nor the brief.
 * - Retrospective: an explicit switch admits the same reads and the brief with the label, an analysis runs and writes new exposure, and the exposure already recorded stays.
 *
 * Setup through the API (not under test): the built-in run, the market context, the pins, the brief, the attachment send, the long turns, the switch.
 * The plan rows are read with read-only SQL on the cell's database.
 * The preview path (bars, needs a readable binding, R5) and the fail-closed unreadable pin are unit-tested: `ai-native-s11-b1.spec.ts`, `ai-native-s11-k1.spec.ts` "S12-P16".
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
const HOUR = 3_600_000;
const START = Date.UTC(2026, 6, 1);
const END = Date.UTC(2026, 6, 8);
const CUTOFF = START + 48 * HOUR;
const REFUSED = "AI_NATIVE_ANALYSIS_CUTOFF_REFUSED";
const BRIEF_MARK = `QEP16BRIEF${NONCE}`;
const FUTURE_MARK = `QEP16FUTURE${NONCE}`;
const FILLER = Array.from({ length: 260 }, (_, n) => `QE-P16 filler line ${n} keeps this turn long enough for the retained budget.`).join(" ").slice(0, 15_000);
const CELL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");

test.setTimeout(20 * 60_000);

type ToolEvent = { type: string; task_id: string | null; payload: { name?: string; outcome?: string; failure_code?: string | null; card?: unknown; summary?: string } };
type Plan = {
  task_kind: string;
  evaluation_scope?: { mode: string; causal: boolean; cutoff_utc_ms?: number };
  alpha_context?: { brief: { text: string; question: string | null } | null };
  context_ledger: { exclusions: { source: string; ref: string; reason: string }[] };
  context_items?: { kind: string; ref_kind: string | null; ref: string; admission: string; data_through_utc_ms: number | null }[];
  compaction?: { state: string; checkpoint_id: string | null };
};

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });
const psql = async (sql: string) =>
  (await promisify(execFile)("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
    { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })).stdout.trim();
/** The newest attempt's stored plan of a task, as text and parsed (read-only SQL). */
const planOf = async (taskId: string): Promise<{ text: string; plan: Plan }> => {
  const text = await psql(`SELECT a.context_plan::text FROM ai_native.turn_attempts a JOIN ai_native.turns t ON t.turn_id = a.turn_id WHERE t.task_id = '${taskId}' ORDER BY a.attempt_id DESC LIMIT 1`);
  return { text, plan: JSON.parse(text) as Plan };
};

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

/** Setup (not under test): one built-in Delta fixed run through Research's own routes, followed to COMPLETED; a profile answers for an alpha with a run in the workspace. */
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
    data: { schema_version: "research.run-create.v1", client_intent_id: `qe-p16-${randomUUID()}`, preflight_token: (await preflight.json()).preflight_token, requested_spec } });
  expect(created.status(), await created.text()).toBeLessThan(300);
  const body = await created.json();
  const runId = (body.run_id ?? body.run?.run_id) as string;
  await expect.poll(async () => (await getJson(context, `/api/v1/research/runs/${runId}/progress`)).current?.effective_status, { timeout: 15 * 60_000, intervals: [5_000] }).toBe("COMPLETED");
  return { alpha: installed.alpha_id as string, runId };
}

test("QE-P16-causal-cutoff: a causal task under a bound cutoff is refused the future through data, notes, attachments and summary; a retrospective switch admits it with the label and keeps the exposure", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const { alpha, runId } = await deltaRun(context);

  /* Setup: the market context with its cutoff. */
  const resolved = await context.request.post(`${API}/market-context/resolve`, { headers: await headers(context),
    data: { source_kind: "DATASET", dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h", range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END },
      cutoff_utc_ms: CUTOFF, idempotency_key: `p16-cut-${randomUUID()}` } });
  expect([200, 201], await resolved.text()).toContain(resolved.status());
  const binding = ((body) => body.binding ?? body)(await resolved.json()) as { binding_ref: string; cutoff_utc_ms: number; interval_ms: number };
  expect(binding.cutoff_utc_ms).toBe(CUTOFF);
  assertions.push(`setup (API): POST /market-context/resolve DATASET crypto-binance-1m BTCUSDT 1h [${new Date(START).toISOString()}, ${new Date(END).toISOString()}) with cutoff ${new Date(CUTOFF).toISOString()} → ${binding.binding_ref}`);

  /* Setup: one session, the pins, the brief. */
  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P16 ${NONCE}: open a session.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshot = () => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const settled = () => expect.poll(async () => (await snapshot()).axes.task, { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  await settled();
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context),
    data: { expected_revision: (await snapshot()).context.revision, pin: [{ ref_kind: "MARKET", ref: binding.binding_ref }, { ref_kind: "ALPHA", ref: alpha }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  const brief = await context.request.post(`${API}/sessions/${sessionId}/brief/revisions`, { headers: await headers(context),
    data: { expected_seq: 0, fields: { question: `Does the signal survive? ${BRIEF_MARK}`, data: null, keep_unchanged: null, scope: null }, idempotency_key: `p16-brief-${randomUUID()}` } });
  expect(brief.status(), await brief.text()).toBeLessThan(300);
  assertions.push(`setup (API): session ${sessionId} pins MARKET ${binding.binding_ref} + ALPHA ${alpha} (built-in, run ${runId} COMPLETED); the brief saved with a marker that appears nowhere else`);

  const sendApi = async (text: string, action: string | null, attachments?: { ref_kind: string; ref: string }[]) => {
    const response = await context.request.post(`${API}/sessions/${sessionId}/messages`, { headers: await headers(context),
      data: { client_message_id: `msg-${randomUUID()}`, idempotency_key: `p16-send-${randomUUID()}`, text, mode: "ASK", context_revision: (await snapshot()).context.revision,
        ...(action ? { action_id: action } : {}), ...(attachments ? { attachments } : {}) } });
    expect(response.status(), await response.text()).toBeLessThan(300);
    const body = await response.json();
    const task = (body.task?.task_id ?? body.receipt?.task?.task_id) as string;
    await settled();
    return task;
  };
  const toolCalls = async (task: string) => (((await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items ?? []) as ToolEvent[])
    .filter((event) => event.type === "tool.call.completed" && event.task_id === task).map((event) => event.payload);
  const reads = async (task: string) => (await toolCalls(task)).map((call) => `${call.name} ${call.outcome}${call.failure_code ? ` ${call.failure_code}` : ""}`);

  /* Contrast: a CHAT task is not causal; the same reads run and the brief travels. */
  const chat = await sendApi("scenario:causal_read inside=24 past=96", null);
  expect((await toolCalls(chat)).map((call) => [call.name, call.outcome])).toEqual([["market.read_bars", "SUCCEEDED"], ["market.read_bars", "SUCCEEDED"], ["profiles.read", "SUCCEEDED"]]);
  const chatPlan = await planOf(chat);
  expect(chatPlan.plan.task_kind).toBe("CHAT");
  expect(chatPlan.text).toContain(BRIEF_MARK);
  expect(chatPlan.plan.alpha_context?.brief?.text).toBe("ADMITTED");
  assertions.push(`contrast: scenario:causal_read in a CHAT task (${chat}) → ${(await reads(chat)).join("; ")}; its plan carries the brief marker (ADMITTED), so the marker test below is not vacuous`);

  /* Data and notes: an AUTHORING task sent from 03 through the composer. */
  const exposuresBefore = ((await getJson(context, `${API}/sessions/${sessionId}/exposures`)).items ?? []) as unknown[];
  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill("scenario:causal_read inside=24 past=96");
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/sessions/${sessionId}/messages`));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  expect((response.request().postDataJSON() as { action_id?: string }).action_id, "03's composer sends the authoring action").toBe("authoring.request");
  const body = await response.json();
  const causal = (body.task?.task_id ?? body.receipt?.task?.task_id) as string;
  await settled();
  const calls = await toolCalls(causal);
  expect(calls.map((call) => [call.name, call.outcome, call.failure_code ?? null])).toEqual([
    ["market.read_bars", "SUCCEEDED", null], ["market.read_bars", "DENIED", REFUSED], ["profiles.read", "DENIED", REFUSED]]);
  expect(calls[1]!.card, "a refused read draws no card").toBeUndefined();
  expect(calls[2]!.card, "a refused read draws no card").toBeUndefined();
  // A3 U-R5: the read inside the cutoff returned real DATASET bars, not an empty typed page.
  expect(calls[0]!.summary ?? "").toMatch(/^Read [1-9][0-9]* bars of mkt_/);
  const causalPlan = await planOf(causal);
  expect(causalPlan.plan.task_kind).toBe("AUTHORING");
  expect(causalPlan.plan.evaluation_scope).toMatchObject({ mode: "CAUSAL", causal: true, cutoff_utc_ms: CUTOFF });
  expect(causalPlan.text, "the brief is not in the plan a causal task runs on").not.toContain(BRIEF_MARK);
  expect(causalPlan.plan.alpha_context?.brief).toMatchObject({ text: "NOT_ADMITTED", question: null });
  const excluded = causalPlan.plan.context_ledger.exclusions.filter((row) => row.source === "ITEM");
  expect(excluded.some((row) => row.ref.includes("brief:") && row.reason === "CUTOFF_UNKNOWN"), JSON.stringify(excluded)).toBe(true);
  assertions.push(`data and notes: 03's composer sent authoring.request (task ${causal}): ${(await reads(causal)).join("; ")}; refused reads draw no card; the stored plan records evaluation_scope CAUSAL with cutoff ${CUTOFF}, the brief NOT_ADMITTED and absent from the plan text, the ledger excludes it ${excluded.map((row) => `${row.ref} ${row.reason}`).join(", ")}`);

  /* Attachments: ids only, whatever the cutoff. */
  const attachments = [{ ref_kind: "MARKET", ref: binding.binding_ref }, { ref_kind: "ALPHA", ref: alpha }];
  const attached = await sendApi("scenario:general", "authoring.request", attachments);
  const items = (await planOf(attached)).plan.context_items ?? [];
  expect(items.map((item) => [item.kind, item.ref, item.admission, item.data_through_utc_ms])).toEqual(attachments.map((item) => ["ATTACHMENT", item.ref, "IDS_ONLY", null]));
  assertions.push(`attachments: a causal send with ${attachments.length} attachments (task ${attached}) delivers them as ATTACHMENT items, IDS_ONLY, no data time and no value (V1 has no file or screenshot attachment)`);

  /* Summary: a checkpoint keeps ids; the future note of a turn and the brief are not in it. */
  await sendApi(`scenario:general ${FUTURE_MARK} the holdout closed 12% up in September`, null);
  let compactions: { items: unknown[] } = { items: [] };
  let longTurns = 0;
  for (; longTurns < 16 && compactions.items.length === 0; longTurns += 1) {
    await sendApi(`scenario:general long turn ${longTurns} · ${FILLER}`, null);
    compactions = await getJson(context, `${API}/sessions/${sessionId}/compactions`);
  }
  expect(compactions.items.length, `a checkpoint after ${longTurns} long turns`).toBeGreaterThan(0);
  const summary = JSON.stringify(compactions.items);
  expect(summary).not.toContain(FUTURE_MARK);
  expect(summary).not.toContain(BRIEF_MARK);
  const afterSummary = await sendApi("scenario:general", "authoring.request");
  const summaryPlan = await planOf(afterSummary);
  expect(summaryPlan.plan.compaction?.state).toMatch(/^(WRITTEN|CARRIED)$/);
  expect(summaryPlan.text).not.toContain(BRIEF_MARK);
  assertions.push(`summary: a turn naming a future note, then ${longTurns} long turns → a checkpoint; neither that note nor the brief is in GET /compactions (a checkpoint keeps ids, no turn text); the next causal task (${afterSummary}, compaction ${summaryPlan.plan.compaction?.state}) still leaves the brief out`);

  /* Retrospective: an explicit, versioned switch admits the same reads with the label; the exposure stays. */
  const scope = await getJson(context, `${API}/sessions/${sessionId}/evaluation-scope`);
  const switched = await context.request.post(`${API}/sessions/${sessionId}/evaluation-scope/retrospective`, { headers: await headers(context),
    data: { expected_seq: scope.seq ?? 0, reason: `QE-P16 ${NONCE}: study past the cutoff, exposure stays recorded.`, idempotency_key: `p16-scope-${randomUUID()}` } });
  expect(switched.status(), await switched.text()).toBeLessThan(300);
  /* J09: after the switch an analysis runs and new exposure is written. */
  const exposureRows = async () => Number(await psql(`SELECT count(*) FROM ai_native.exposure_events e JOIN ai_native.turns t ON t.turn_id = e.turn_id WHERE t.session_id = '${sessionId}'`));
  const beforeAnalysis = await exposureRows();
  const analysed = await sendApi("scenario:analysis_formula", "analysis.request");
  expect((await toolCalls(analysed)).map((call) => [call.name, call.outcome])).toEqual([["analysis.execute", "SUCCEEDED"]]);
  const afterAnalysis = await exposureRows();
  expect(afterAnalysis, "the analysis wrote exposure rows").toBeGreaterThan(beforeAnalysis);
  assertions.push(`after the switch: scenario:analysis_formula as analysis.request (task ${analysed}) → ${(await reads(analysed)).join("; ")}; exposure_events of the session ${beforeAnalysis} → ${afterAnalysis}, nothing removed`);
  const retro = await sendApi("scenario:causal_read inside=24 past=96", "authoring.request");
  expect((await toolCalls(retro)).map((call) => [call.name, call.outcome])).toEqual([["market.read_bars", "SUCCEEDED"], ["market.read_bars", "SUCCEEDED"], ["profiles.read", "SUCCEEDED"]]);
  const retroPlan = await planOf(retro);
  expect(retroPlan.plan.evaluation_scope).toMatchObject({ mode: "RETROSPECTIVE", causal: false, cutoff_utc_ms: CUTOFF });
  expect(retroPlan.text).toContain(BRIEF_MARK);
  const exposuresAfter = ((await getJson(context, `${API}/sessions/${sessionId}/exposures`)).items ?? []) as unknown[];
  expect(exposuresAfter.length, "the switch removes no exposure row").toBeGreaterThanOrEqual(exposuresBefore.length);
  const scopeAfter = await getJson(context, `${API}/sessions/${sessionId}/evaluation-scope`);
  expect(scopeAfter).toMatchObject({ mode: "RETROSPECTIVE", exposure: "KEPT" });
  assertions.push(`retrospective: POST /evaluation-scope/retrospective with a reason, then the same scenario as authoring.request (task ${retro}) → ${(await reads(retro)).join("; ")}; the plan records RETROSPECTIVE, the same cutoff, causal false and carries the brief; exposure rows ${exposuresBefore.length} → ${exposuresAfter.length}, scope exposure KEPT`);

  await page.goto(`${ROOT}/write/${sessionId}`);
  await expect(page.locator("[data-scope-banner='RETROSPECTIVE']")).toBeVisible({ timeout: 60_000 });
  await page.goto(`${ROOT}/s/${sessionId}`);
  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText("The cutoff decides each read.", { timeout: 60_000 });
  assertions.push("after a fresh load 02 shows the RETROSPECTIVE banner and 01 the agent's closing line, from the server");

  writeReceipt({
    test_id: "QE-P16-causal-cutoff",
    mapped_requirement_ids: ["QE-T067", "QE-J09"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["ai_native.turn_attempts.context_plan of each task (cell psql, read-only)", "GET /sessions/{id}/activity", "GET /sessions/{id}/compactions", "GET /sessions/{id}/exposures", "GET /sessions/{id}/evaluation-scope", "02 and 01 after a fresh load"],
    expected_source_refs: ["POST /market-context/resolve (the binding's cutoff_utc_ms)", "the brief marker this test wrote"],
    limitation: "A3 U-R5: the read inside the cutoff returns real DATASET bars (its summary names the count); bar values themselves are compared in QE-A3A-cutoff-values; a preview past the cutoff needs a readable binding and is unit-tested; evidence and readout reads carry no data time and stay live by decision (DX-311), so a causal task can still read a run's evidence; the turns the compiler retains are the person's own words and carry no data time, so they are not time-checked; V1 has no file or screenshot attachment",
  });
  await context.close();
});
