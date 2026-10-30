/**
 * QE-T051 (gateway reads with ACL) · QE-T089 (lanes never joined) · QF-GW-09 (research.read_search), on the cell (A2 §17; S12-P15).
 * Lane BROWSER_QUANTBT_REAL. The model is the scripted TEST_ADAPTER; every tool call goes through the real gateway.
 *
 * A built-in Delta walk-forward run (Research publishes its trial search and freeze in the retained current-source lane only)
 * is pinned in an 01 session of the admin with the Delta alpha:
 *  1. `scenario:read_context lane=CURRENT_SOURCE` reads the run spec, the current-source search and freeze and the alpha's
 *     lineage; every receipt is REAL and names the pinned run / alpha, the search and freeze revisions are the ones
 *     `GET /quantbt/runs/{id}/current-source/{search|freeze}` serve.
 *  2. `scenario:read_history tool=search lane=CURRENT_SOURCE limit=1` pages the trial search to its complete last page, every
 *     page at the source's revision.
 *  3. `scenario:read_lanes` reads the evidence bundle in HISTORICAL and in CURRENT_SOURCE (two receipts, each its own lane),
 *     then a current-source search page, then sends that page's continuation to the HISTORICAL lane: refused
 *     READ_CONTINUATION_INVALID, nothing read, no card. The historical receipt carries the hub's own availability, never the
 *     current-source values.
 *  ACL: the researcher (member of the admin's workspace) pins the same run and each agent read answers what Research answers
 *  that member directly (Research's per-run reads; F20); the outsider's pin is judged DENIED (nothing read) and its reads of
 *  the run are refused READ_NOT_READABLE without a card, as Research refuses the outsider's own reads. A reload of the admin's 01 shows the agent lines from the server.
 *
 * Setup through the API (not under test): the walk-forward run (Research's own preflight / create routes, ADMIN), the pins.
 * The revision-mismatch refusal of the Hub / series fence is the fault half (lane F): unit `ai-native-s12-p2b-consumer.spec.ts`.
 */
import { randomUUID } from "node:crypto";

import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const ALPHA = "delta-rsi-polynomial-alpha";

test.setTimeout(30 * 60_000);

type Card = { kind: string; operation_id?: string; source_kind?: string; ref?: Record<string, string>; complete?: boolean; continuation?: string | null; row_count?: number; absence?: { code?: string } | null };
type ToolEvent = { sequence: number; type: string; task_id: string | null; payload: { name?: string; outcome?: string; failure_code?: string | null; card?: Card } };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

/** Setup (not under test): one built-in Delta walk-forward run through Research's own routes, followed to COMPLETED. */
async function walkForwardRun(context: BrowserContext): Promise<string> {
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
    protocol: "advanced",
    walk_forward: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-07-15T00:00:00Z", split_mode: "2026-07-01T00:00:00Z", frequency: "weekly", window_mode: "expanding" },
    optimization_mode: "mode_1_decay", optimization_schedule: "global", parameter_space_overrides: [], optuna_trials: 3, early_stopping: null,
    random_seed: 42, optimization_config: {}, client: { engine_release_id: release.release_id, config_digest: release.config_digest },
  };
  const preflight = await context.request.post("/api/v1/research/preflights", { headers: h, data: { requested_spec } });
  expect(preflight.status(), await preflight.text()).toBeLessThan(300);
  const token = (await preflight.json()).preflight_token as string;
  const created = await context.request.post("/api/v1/research/runs", { headers: h,
    data: { schema_version: "research.run-create.v1", client_intent_id: `qe-p15-${randomUUID()}`, preflight_token: token, requested_spec } });
  expect(created.status(), await created.text()).toBeLessThan(300);
  const body = await created.json();
  const runId = (body.run_id ?? body.run?.run_id) as string;
  await expect.poll(async () => (await getJson(context, `/api/v1/research/runs/${runId}/progress`)).current?.effective_status, { timeout: 15 * 60_000, intervals: [5_000] }).toBe("COMPLETED");
  return runId;
}

async function openSession(page: Page, context: BrowserContext, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await send(page, text);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await settled(context, sessionId);
  return sessionId;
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

async function settled(context: BrowserContext, sessionId: string) {
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 300_000, intervals: [1_000] })
    .toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
}

async function pin(context: BrowserContext, sessionId: string, refs: { ref_kind: string; ref: string }[]) {
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  return context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, pin: refs } });
}

/** One directive's tool calls, read back from the session activity (the server's record). */
async function turn(page: Page, context: BrowserContext, sessionId: string, directive: string): Promise<{ task: string; calls: ToolEvent[] }> {
  const cursor = (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).event_cursor as number;
  const task = await send(page, directive);
  await settled(context, sessionId);
  const calls: ToolEvent[] = [];
  let after = cursor;
  for (let n = 0; n < 40; n += 1) {
    const body = await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=${after}&limit=200`);
    calls.push(...((body.items ?? []) as ToolEvent[]).filter((event) => event.type === "tool.call.completed" && event.task_id === task));
    if (!body.has_more || body.next_after_seq === null || body.next_after_seq === undefined) break;
    after = body.next_after_seq as number;
  }
  return { task, calls };
}

const line = (calls: ToolEvent[]) => calls.map((c) => `${c.payload.name} ${c.payload.outcome}${c.payload.failure_code ? ` ${c.payload.failure_code}` : ""}${c.payload.card?.ref?.lane ? ` [${c.payload.card.ref.lane}]` : ""}`).join("; ");

async function asActor(browser: Browser, actor: "cell-researcher" | "cell-outsider") {
  const context = await signedIn(browser, actor);
  const page = await context.newPage();
  return { context, page, network: observe(page) };
}

test("QE-P15-gateway-lanes: a walk-forward run's spec, current-source search and freeze and the alpha's lineage read through the gateway at the sources' revisions; the trial search pages to its end; each lane is its own read and a continuation of one lane is refused in the other; another actor reads what Research lets that actor read", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const mismatches: string[] = [];

  const runId = await walkForwardRun(context);
  assertions.push(`setup (Research routes, not under test): built-in Delta walk-forward run ${runId} (weekly expanding, Mode 1 global, 3 trials, seed 42) COMPLETED`);

  /* Expected sources. */
  const search = await getJson(context, `/api/v1/quantbt/runs/${runId}/current-source/search`);
  const freeze = await getJson(context, `/api/v1/quantbt/runs/${runId}/current-source/freeze`);
  const historicalSearch = await getJson(context, `/api/v1/quantbt/runs/${runId}/search`);
  const hub = await getJson(context, `/api/v1/quantbt/runs/${runId}/evidence`);
  const spec = await getJson(context, `/api/v1/research/runs/${runId}/requested-spec`);
  const trials = ((search.ledger?.trials ?? []) as unknown[]).length;
  expect(search.availability?.state).toBe("AVAILABLE");
  assertions.push(`expected sources: current-source search revision ${search.revision} (${trials} trial rows, availability ${search.availability?.state}); current-source freeze revision ${freeze.revision ?? "none"} (availability ${freeze.availability?.state}); historical search ${historicalSearch.availability?.state} ${historicalSearch.availability?.reason_code}; hub readiness ${hub.readiness} revision ${hub.revision ?? "none"}; requested spec digest ${spec.requested_spec_digest}`);

  /* 1 · the admin's session reads the run and the alpha through the gateway. */
  const sessionId = await openSession(page, context, `QE-P15 ${NONCE}: read ${runId} lane by lane.`);
  const pinned = await pin(context, sessionId, [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: ALPHA }]);
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  await page.reload();
  assertions.push(`setup (API, not under test): 01 session ${sessionId} pins RUN ${runId} + ALPHA ${ALPHA}`);

  const reads = await turn(page, context, sessionId, "scenario:read_context lane=CURRENT_SOURCE");
  expect(reads.calls.map((c) => c.payload.name)).toEqual(["research.read_session_context", "research.read_run_spec", "research.read_search", "research.read_freeze", "research.read_lineage"]);
  for (const call of reads.calls) {
    const card = call.payload.card;
    if (call.payload.outcome !== "SUCCEEDED") { mismatches.push(`${call.payload.name} ${call.payload.outcome} ${call.payload.failure_code}`); continue; }
    if (call.payload.name === "research.read_session_context") continue;
    if (card?.source_kind !== "REAL") mismatches.push(`${call.payload.name} source ${card?.source_kind}`);
    if (card?.ref?.run_id !== undefined && card.ref.run_id !== runId) mismatches.push(`${call.payload.name} run ${card.ref.run_id}`);
    if (card?.ref?.alpha_id !== undefined && card.ref.alpha_id !== ALPHA) mismatches.push(`${call.payload.name} alpha ${card.ref.alpha_id}`);
  }
  const [, specCard, searchCard, freezeCard] = reads.calls.map((c) => c.payload.card);
  if (searchCard?.ref?.lane !== "CURRENT_SOURCE" || searchCard.ref.revision !== search.revision) mismatches.push(`search card ${JSON.stringify(searchCard?.ref)} vs source revision ${search.revision}`);
  if (freezeCard?.ref?.lane !== "CURRENT_SOURCE" || (freeze.revision && freezeCard.ref.revision !== freeze.revision)) mismatches.push(`freeze card ${JSON.stringify(freezeCard?.ref)} vs source revision ${freeze.revision}`);
  assertions.push(`01 scenario:read_context lane=CURRENT_SOURCE (task ${reads.task}) → ${line(reads.calls)}; run spec ref ${JSON.stringify(specCard?.ref)}; search ref revision ${searchCard?.ref?.revision} (= source), freeze ref revision ${freezeCard?.ref?.revision ?? "none"} (source ${freeze.revision ?? "none"}); every card REAL and the pinned run's / alpha's`);

  /* 2 · the trial search paged to its end. */
  const paged = await turn(page, context, sessionId, "scenario:read_history tool=search lane=CURRENT_SOURCE limit=1");
  const pageCards = paged.calls.map((c) => c.payload.card);
  paged.calls.forEach((call, index) => {
    const card = call.payload.card;
    const last = index === paged.calls.length - 1;
    if (call.payload.name !== "research.read_search" || call.payload.outcome !== "SUCCEEDED") mismatches.push(`search page ${index + 1}: ${call.payload.name} ${call.payload.outcome} ${call.payload.failure_code}`);
    if (card?.ref?.lane !== "CURRENT_SOURCE" || card.ref.revision !== search.revision) mismatches.push(`search page ${index + 1} ref ${JSON.stringify(card?.ref)}`);
    if (!last && !card?.continuation) mismatches.push(`search page ${index + 1}: no continuation before the last page`);
    if (last && (card?.complete !== true || card?.continuation)) mismatches.push(`search last page: complete ${card?.complete}`);
  });
  expect(paged.calls.length, "more than one page at one trial row per page").toBeGreaterThan(1);
  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText("I paged research.read_search", { timeout: 60_000 });
  assertions.push(`01 scenario:read_history tool=search lane=CURRENT_SOURCE limit=1 (task ${paged.task}) → ${paged.calls.length} page(s): ${pageCards.map((card, i) => `${i + 1}:${card?.complete ? "complete" : "partial"}${card?.row_count !== undefined ? `/${card.row_count} rows` : ""}${card?.continuation ? "+cont" : ""}`).join(" ")}; every page CURRENT_SOURCE at revision ${search.revision}; the source has ${trials} trial rows`);

  /* 3 · lanes apart; a continuation of one lane refused in the other. */
  const lanes = await turn(page, context, sessionId, "scenario:read_lanes");
  expect(lanes.calls.map((c) => [c.payload.name, c.payload.outcome, c.payload.failure_code ?? null])).toEqual([
    ["research.read_evidence_bundle", "SUCCEEDED", null], ["research.read_evidence_bundle", "SUCCEEDED", null],
    ["research.read_search", "SUCCEEDED", null], ["research.read_search", "FAILED", "READ_CONTINUATION_INVALID"]]);
  const [historicalBundle, currentBundle, currentPage, refused] = lanes.calls.map((c) => c.payload.card);
  if (historicalBundle?.ref?.lane !== "HISTORICAL" || currentBundle?.ref?.lane !== "CURRENT_SOURCE") mismatches.push(`bundle lanes ${historicalBundle?.ref?.lane} / ${currentBundle?.ref?.lane}`);
  if (historicalBundle?.ref?.revision && historicalBundle.ref.revision === currentBundle?.ref?.revision) mismatches.push("one revision on both lanes");
  if (refused) mismatches.push("the refused page drew a card");
  if (!currentPage?.continuation) mismatches.push("the current-source page carried no continuation to refuse");
  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText("I read each lane on its own; I never join them.", { timeout: 60_000 });
  assertions.push(`01 scenario:read_lanes (task ${lanes.task}) → ${line(lanes.calls)}; historical bundle ref ${JSON.stringify(historicalBundle?.ref)}${historicalBundle?.absence ? ` absence ${historicalBundle.absence.code}` : ""} (hub readiness ${hub.readiness}); current-source bundle ref ${JSON.stringify(currentBundle?.ref)}; the current-source search continuation sent to HISTORICAL → FAILED READ_CONTINUATION_INVALID, no card, nothing read`);

  /* ACL: a member reads, an outsider is refused. */
  const researcher = await asActor(browser, "cell-researcher");
  const rSession = await openSession(researcher.page, researcher.context, `QE-P15 ${NONCE}: member reads ${runId}.`);
  const rPin = await pin(researcher.context, rSession, [{ ref_kind: "RUN", ref: runId }]);
  expect(rPin.status(), await rPin.text()).toBeLessThan(300);
  await researcher.page.reload();
  const rReads = await turn(researcher.page, researcher.context, rSession, "scenario:read_context lane=CURRENT_SOURCE");
  /* The gateway applies Research's own per-run ACL for this actor: the member's direct reads of the same run decide the outcome. */
  const direct = await Promise.all([`/api/v1/research/runs/${runId}/requested-spec`, `/api/v1/quantbt/runs/${runId}/current-source/search`, `/api/v1/quantbt/runs/${runId}/current-source/freeze`]
    .map(async (path) => [path, (await researcher.context.request.get(path)).status()] as const));
  const expected = (status: number) => status === 200 ? ["SUCCEEDED", null] : [404, 403].includes(status) ? ["FAILED", "READ_NOT_READABLE"] : ["?", null];
  const rRunCalls = ["research.read_run_spec", "research.read_search", "research.read_freeze"].map((name) => rReads.calls.find((c) => c.payload.name === name));
  rRunCalls.forEach((call, i) => {
    expect([call?.payload.outcome, call?.payload.failure_code ?? null], `${call?.payload.name} vs the member's own GET ${direct[i]![0]} ${direct[i]![1]}`).toEqual(expected(direct[i]![1]));
    if (call?.payload.outcome !== "SUCCEEDED") expect(call?.payload.card, call?.payload.name).toBeUndefined();
  });
  if (direct[1]![1] === 200) expect(rRunCalls[1]?.payload.card?.ref?.revision).toBe(search.revision);
  assertions.push(`cell-researcher (USER, member): pins ${runId} → ${rPin.status()}; the member's own Research reads: ${direct.map(([path, status]) => `GET ${path.replace(runId, "{run}")} ${status}`).join(", ")}; scenario:read_context lane=CURRENT_SOURCE → ${line(rReads.calls)} (each outcome = Research's answer to this actor; a refused read draws no card)`);

  const outsider = await asActor(browser, "cell-outsider");
  const oSession = await openSession(outsider.page, outsider.context, `QE-P15 ${NONCE}: outsider.`);
  const oPin = await pin(outsider.context, oSession, [{ ref_kind: "RUN", ref: runId }]);
  const oPinBody = await oPin.json();
  expect(oPin.status()).toBeLessThan(300);
  expect(oPinBody.manifest?.evidence, "the pin of a run this actor cannot read is judged DENIED, nothing read").toMatchObject({ state: "DENIED" });
  await outsider.page.reload();
  const oDirect = await Promise.all([`/api/v1/research/runs/${runId}/requested-spec`, `/api/v1/quantbt/runs/${runId}/current-source/search`, `/api/v1/quantbt/runs/${runId}/current-source/freeze`]
    .map(async (path) => [path, (await outsider.context.request.get(path)).status()] as const));
  const oReads = await turn(outsider.page, outsider.context, oSession, "scenario:read_context lane=CURRENT_SOURCE");
  const oRunCalls = ["research.read_run_spec", "research.read_search", "research.read_freeze"].map((name) => oReads.calls.find((c) => c.payload.name === name));
  oRunCalls.forEach((call, i) => {
    expect(oDirect[i]![1], `the outsider's own GET ${oDirect[i]![0]}`).toBeGreaterThanOrEqual(400);
    expect([call?.payload.outcome, call?.payload.failure_code ?? null], `${call?.payload.name}`).toEqual(["FAILED", "READ_NOT_READABLE"]);
    expect(call?.payload.card, call?.payload.name).toBeUndefined();
  });
  assertions.push(`cell-outsider (non-member): pin of ${runId} → ${oPin.status()} with manifest evidence ${oPinBody.manifest?.evidence?.state} "${oPinBody.manifest?.evidence?.summary}"; the outsider's own Research reads: ${oDirect.map(([path, status]) => `GET ${path.replace(runId, "{run}")} ${status}`).join(", ")}; scenario:read_context lane=CURRENT_SOURCE → ${line(oReads.calls)}; no card for any refused read`);

  /* Persistence: the admin's 01 after reload. */
  await page.reload();
  const agentTurns = page.locator("[data-turn][data-role='AGENT']");
  await expect(agentTurns.filter({ hasText: "I read each lane on its own; I never join them." })).toHaveCount(1, { timeout: 60_000 });
  await expect(agentTurns.filter({ hasText: "I paged research.read_search" })).toHaveCount(1);
  assertions.push("after page.reload() 01 draws the read_history and read_lanes closing lines from the server; every call above is in GET /activity");
  expect(mismatches, mismatches.join(" | ")).toEqual([]);

  writeReceipt({
    test_id: "QE-P15-gateway-lanes",
    mapped_requirement_ids: ["QE-T051", "QE-T089", "QF-GW-09"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin", "cell-researcher", "cell-outsider"], actor_roles: ["ADMIN", "USER", "USER (non-member)"], provider_mode: "TEST_ADAPTER",
    assertions, network: [...network.entries, ...researcher.network.entries, ...outsider.network.entries], canonical_run_refs: [runId],
    persistence_assertion_refs: ["GET /ai-native/sessions/{id}/activity per directive", "01 after page.reload(): the agent's closing lines"],
    expected_source_refs: [`GET /quantbt/runs/${runId}/current-source/search`, `GET /quantbt/runs/${runId}/current-source/freeze`, `GET /quantbt/runs/${runId}/search`, `GET /quantbt/runs/${runId}/evidence`, `GET /research/runs/${runId}/requested-spec`],
    limitation: "the walk-forward run is made through Research's routes (setup); the Hub / series revision-mismatch refusal is the unit half (ai-native-s12-p2b-consumer.spec.ts); the agent is the scripted model",
  });
  await researcher.context.close();
  await outsider.context.close();
  await context.close();
});
