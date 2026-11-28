/**
 * QF-05-03 · 05 lane select on the cell (A2 §9.7, UXB-T062/T063). Lane BROWSER_QUANTBT_REAL (real research runs are read; the 409 half makes one).
 *
 * 1. A built-in walk-forward run (COMPLETED, its current-source lane AVAILABLE): the person selects `lane: current-source` in the Evidence lane
 *    select, the dock draws the current-source read and not the historical one, the session context moves (read back), a reload keeps it, and
 *    `lane: historical` returns the Hub's cells.
 * 2. An imported fixed run: current-source is the typed NOT_APPLICABLE of its own read, never a 0 and never the historical value.
 * 3. A walk-forward run still running (its retained lane answers 409): the option says `409 conflict`, the dock says the status and lane_state
 *    and hides the metrics, the Results chip reads `QuantBT hidden · 409`, and `Read historical lane` moves the view back.
 *
 * Setup through the API (not under test): the pins; the running walk-forward run (Research's own preflight / create routes, ADMIN).
 */
import { randomUUID } from "node:crypto";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(30 * 60_000);

type Ref = { ref_kind: string; ref: string };

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[]; unpin?: Ref[] }) {
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, ...body } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

async function send(page: Page, text: string) {
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

async function openSession(page: Page, context: BrowserContext, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await send(page, text);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  return sessionId;
}

async function dockRows(page: Page) {
  const cells = page.locator("[data-results-grid] [data-result-row]");
  await expect(cells.first()).toBeVisible({ timeout: 60_000 });
  return Object.fromEntries(await cells.evaluateAll((nodes) => nodes.map((n) => [n.getAttribute("data-result-row") ?? "", {
    value: (n.querySelector(".v")?.textContent ?? "").trim(),
    absent: n.querySelector(".v")?.classList.contains("absent") ?? false,
    ref: n.querySelector("[data-result-ref]")?.textContent?.trim() ?? null,
  }] as const))) as Record<string, { value: string; absent: boolean; ref: string | null }>;
}

const laneRefs = (snapshot: { context: { pinned_refs: Ref[] }; selected?: { lane?: string | null } }) => `selected.lane ${snapshot.selected?.lane ?? "null"} · pins ${snapshot.context.pinned_refs.filter((ref) => /lane/i.test(ref.ref_kind) || /lane|UI_SELECTION/i.test(ref.ref)).map((ref) => `${ref.ref_kind}:${ref.ref}`).join(",") || "none"}`;

test("QE-P19D-read-lanes: the Evidence lane select moves the session between two separate reads, a reload keeps it, and an imported run's current-source is its typed absence", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");

  type Row = { run_id: string; binding?: { alpha_id?: string | null } | null; mode?: { protocol?: string | null } | null };
  const completed = (await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspace}&status=COMPLETED&limit=50`)).items as Row[];
  const wfo = completed.find((item) => item.mode?.protocol === "advanced" && item.binding?.alpha_id);
  expect(wfo, "a COMPLETED walk-forward run in the admin workspace").toBeTruthy();
  const imported = completed.find((item) => /^qe-j(03|05|06|10)-/.test(item.binding?.alpha_id ?? ""));
  expect(imported, "a COMPLETED imported run in the admin workspace").toBeTruthy();
  const runId = wfo!.run_id;

  const sessionId = await openSession(page, context, `QE-P19D ${NONCE}: lanes of a run.`);
  await patchContext(context, sessionId, { pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: wfo!.binding!.alpha_id! }] });
  assertions.push(`setup (API, not under test): ${sessionId} pins RUN ${runId} (walk-forward) + its alpha`);

  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("tab", { name: "QuantBT Results" }).click();
  const lane = page.getByRole("combobox", { name: "Evidence lane" });
  await expect(lane).toBeEnabled({ timeout: 60_000 });
  await expect(lane).toHaveValue("HISTORICAL");
  const historicalBefore = await dockRows(page);
  const hub = await getJson(context, `/api/v1/quantbt/runs/${runId}/evidence`);
  const current = await getJson(context, `/api/v1/quantbt/runs/${runId}/current-source/evidence`);
  expect(current.schema_version).toBe("research.current-source-evidence.v1");
  expect(hub.revision).not.toBe(current.revision);
  /* A walk-forward run's Hub publishes no revision (typed on the row); its current-source lane does. */
  const historicalRevision = (hub.revision as string | null) ?? "revision not published";
  await expect.poll(async () => (await dockRows(page)).revision?.value ?? "", { timeout: 60_000 }).toBe(historicalRevision);

  /* 1 · historical → current-source: one context.update; the dock is the other lane's read, nothing merged. */
  const toCurrent = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `${API}/sessions/${sessionId}/context`);
  await lane.selectOption("CURRENT_SOURCE");
  const currentPatch = await toCurrent;
  expect(currentPatch.status(), await currentPatch.text()).toBeLessThan(300);
  await expect(page.locator("[data-lane-status]")).toContainText("lane: current-source", { timeout: 30_000 });
  await expect(lane).toHaveValue("CURRENT_SOURCE", { timeout: 30_000 });
  await expect.poll(async () => (await dockRows(page)).revision?.value ?? "", { timeout: 60_000 }).toBe(current.revision);
  const currentShown = await dockRows(page);
  expect(currentShown.max_drawdown_fraction!.value).toContain(String(current.passport.max_drawdown_fraction));
  expect(currentShown.TRADE_COUNT!.absent, "the passport has no trade count: a typed absence").toBe(true);
  expect(currentShown.TRADE_COUNT!.value).not.toMatch(/^(0|-|N\/A)$/);
  expect(JSON.stringify(currentShown)).not.toContain("#HISTORICAL/");
  await expect(page.locator("[data-chart-status]")).toContainText("QuantBT · current-source");
  const afterCurrent = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  expect(JSON.stringify(afterCurrent.selected?.lane ?? afterCurrent.context.pinned_refs)).toContain("CURRENT_SOURCE");
  assertions.push(`Evidence lane → lane: current-source: PATCH context ${currentPatch.status()}; GET snapshot ${laneRefs(afterCurrent)}; dock max_drawdown_fraction "${currentShown.max_drawdown_fraction!.value}" = passport ${current.passport.max_drawdown_fraction} at ${current.revision}, revision row = the lane's revision, TRADE_COUNT typed absence "${currentShown.TRADE_COUNT!.value}", no #HISTORICAL ref drawn`);

  await page.reload();
  await page.getByRole("tab", { name: "QuantBT Results" }).click();
  await expect(lane).toHaveValue("CURRENT_SOURCE", { timeout: 60_000 });
  await expect.poll(async () => (await dockRows(page)).revision?.value ?? "", { timeout: 60_000 }).toBe(current.revision);
  assertions.push("page.reload(): the select still reads lane: current-source and the dock the same revision (the server's context, not local state)");

  /* 2 · back to historical. */
  await expect(lane).toBeEnabled({ timeout: 30_000 });
  const toHistorical = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `${API}/sessions/${sessionId}/context`);
  await lane.selectOption("HISTORICAL");
  expect((await toHistorical).status()).toBeLessThan(300);
  await expect.poll(async () => (await dockRows(page)).revision?.value ?? "", { timeout: 60_000 }).toBe(historicalRevision);
  const historicalAfter = await dockRows(page);
  expect(historicalAfter.sharpe!.value).toBe(historicalBefore.sharpe!.value);
  expect(historicalAfter.max_drawdown_fraction!.value).toBe(historicalBefore.max_drawdown_fraction!.value);
  await expect(lane).toHaveValue("HISTORICAL");
  assertions.push(`Evidence lane → lane: historical: the dock reads the Hub again (revision row "${historicalRevision}"), sharpe "${historicalAfter.sharpe!.value}" and drawdown as before the switch`);

  /* 3 · An imported fixed run: not applicable, typed, from its own current-source read. */
  await patchContext(context, sessionId, { unpin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: wfo!.binding!.alpha_id! }], pin: [{ ref_kind: "RUN", ref: imported!.run_id }, { ref_kind: "ALPHA", ref: imported!.binding!.alpha_id! }] });
  await page.reload();
  await page.getByRole("tab", { name: "QuantBT Results" }).click();
  await expect(lane).toBeEnabled({ timeout: 60_000 });
  await expect(page.locator("[data-run-line]")).toHaveText(imported!.run_id, { timeout: 60_000 });
  const notApplicable = await getJson(context, `/api/v1/quantbt/runs/${imported!.run_id}/current-source/evidence`);
  expect(notApplicable.schema_version).toBe("research.current-source-not-applicable.v1");
  const toNotApplicable = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `${API}/sessions/${sessionId}/context`);
  await lane.selectOption("CURRENT_SOURCE");
  expect((await toNotApplicable).status()).toBeLessThan(300);
  await expect.poll(async () => (await dockRows(page)).sharpe?.value ?? "", { timeout: 60_000 }).toContain(notApplicable.availability.reason_code);
  const absentRows = await dockRows(page);
  for (const key of ["sharpe", "max_drawdown_fraction", "TRADE_COUNT", "decay"]) {
    expect(absentRows[key]!.absent, key).toBe(true);
    expect(absentRows[key]!.value).toContain("NOT_APPLICABLE");
    expect(absentRows[key]!.value).not.toMatch(/^(0|-|N\/A)$/);
  }
  assertions.push(`imported run ${imported!.run_id}: lane: current-source → sharpe "${absentRows.sharpe!.value}" = the read's NOT_APPLICABLE ${notApplicable.availability.reason_code}, the four metric rows typed absent, none 0 / - / N/A`);

  writeReceipt({ test_id: "QE-P19D-read-lanes", mapped_requirement_ids: ["QF-05-03"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId, imported!.run_id],
    persistence_assertion_refs: ["page.reload() on current-source: select and revision kept", "GET sessions/{id}/snapshot after the switch"],
    expected_source_refs: ["GET /quantbt/runs/{id}/evidence", "GET /quantbt/runs/{id}/current-source/evidence (AVAILABLE and NOT_APPLICABLE)"],
    limitation: "pins through the API (setup); the 409 half is the second test of this file" });
  await context.close();
});

/** Setup (not under test): one built-in Delta walk-forward run through Research's own routes, as QE-P15-gateway-lanes; not followed to its end. */
async function startWalkForward(context: BrowserContext): Promise<{ runId: string; alphaId: string }> {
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
    data: { schema_version: "research.run-create.v1", client_intent_id: `qe-p19d-${randomUUID()}`, preflight_token: token, requested_spec } });
  expect(created.status(), await created.text()).toBeLessThan(300);
  const body = await created.json();
  return { runId: (body.run_id ?? body.run?.run_id) as string, alphaId: binding.alpha_id as string };
}

test("QE-P19D-lane-conflict: a run whose retained lane answers 409 says so, hides the metrics, and Read historical lane moves the view back", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const sessionId = await openSession(page, context, `QE-P19D ${NONCE}: a lane conflict.`);
  const { runId, alphaId } = await startWalkForward(context);
  assertions.push(`setup (Research routes, not under test): walk-forward run ${runId} started, not awaited`);
  const raw = await context.request.get(`/api/v1/quantbt/runs/${runId}/current-source/evidence`);
  const rawText = await raw.text();
  expect(raw.status(), `current-source of a run in flight: ${rawText.slice(0, 300)}`).toBe(409);
  const refused = JSON.parse(rawText);
  const laneState = (refused.error?.details?.lane_state ?? refused.details?.lane_state) as string;
  const code = (refused.error?.code ?? refused.code) as string;
  expect(laneState, rawText.slice(0, 300)).toBeTruthy();
  await patchContext(context, sessionId, { pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alphaId }] });

  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("tab", { name: "QuantBT Results" }).click();
  const lane = page.getByRole("combobox", { name: "Evidence lane" });
  await expect(lane).toBeEnabled({ timeout: 60_000 });
  const toCurrent = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `${API}/sessions/${sessionId}/context`);
  await lane.selectOption("CURRENT_SOURCE");
  expect((await toCurrent).status()).toBeLessThan(300);
  await expect.poll(async () => (await dockRows(page)).status?.value ?? "", { timeout: 60_000 }).toBe(`409 ${code}`);
  await expect(lane.locator("option[value='CURRENT_SOURCE']")).toHaveText("lane: current-source · 409 conflict", { timeout: 60_000 });
  const shown = await dockRows(page);
  expect(shown.lane_state!.value).toBe(laneState);
  expect(shown.hidden!.value).toBe("not shown for this lane");
  expect(shown.sharpe).toBeUndefined();
  await expect(page.locator("[data-chart-status]")).toContainText("QuantBT hidden · 409");
  assertions.push(`Evidence lane: option "lane: current-source · 409 conflict"; selected → dock status "409 ${code}", details.lane_state ${laneState} (GET current-source/evidence answered 409 with the same), metrics not shown, chart chip "QuantBT hidden · 409"`);

  await page.reload();
  await page.getByRole("tab", { name: "QuantBT Results" }).click();
  await expect(lane).toHaveValue("CURRENT_SOURCE", { timeout: 60_000 });
  await expect.poll(async () => (await dockRows(page)).status?.value ?? "", { timeout: 60_000 }).toBe(`409 ${code}`);
  assertions.push("page.reload(): the conflict is read again from the server's lane pin");

  const readHistorical = page.getByRole("button", { name: "Read historical lane" });
  await expect(readHistorical).toBeEnabled({ timeout: 60_000 });
  const toHistorical = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `${API}/sessions/${sessionId}/context`);
  await readHistorical.click();
  expect((await toHistorical).status()).toBeLessThan(300);
  await expect(lane).toHaveValue("HISTORICAL", { timeout: 30_000 });
  await expect(page.locator("[data-results-grid] [data-result-row='status']")).toHaveCount(0, { timeout: 30_000 });
  const after = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  expect(JSON.stringify(after.selected?.lane ?? "HISTORICAL")).toContain("HISTORICAL");
  assertions.push(`Read historical lane → PATCH context; the select reads lane: historical, the 409 rows are gone; GET snapshot ${laneRefs(after)}`);

  writeReceipt({ test_id: "QE-P19D-lane-conflict", mapped_requirement_ids: ["QF-05-03"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["page.reload() on the conflict", "GET sessions/{id}/snapshot after Read historical lane"],
    expected_source_refs: ["GET /quantbt/runs/{id}/current-source/evidence answered 409 with details.lane_state"],
    limitation: "the walk-forward run in flight is setup through Research's routes" });
  await context.close();
});
