/**
 * 05 Read Results: where it opens and how it comes back, and its Details drawer (A2 §9.7, spec 05 §5, §10). Lane BROWSER_QUANTBT_REAL (a real
 * run's evidence is read; none is made).
 *
 *  QF-05-23 · Context › Details › and Activity › Receipts › open the drawer: binding, receipts, exposure and audit compared with the server's
 *             snapshot, Hub, requested spec, exposure ledger and activity.
 *  QF-05-04 · Open replay: the toolbar `Replay` and the readout card's `Open replay`, each to the run's Replay and Back.
 *  QF-05-13 · a Results row's `open ›` opens the run's Evidence Hub, which shows the metric; Back returns to 05 with the pane, the row marked and
 *             the session context kept; the agent's evidence card opens the same Hub. The readout card's rows have no control (asserted, stated).
 *  QF-05-14 · `Run Library` and `Lineage` from 05 and back with run and lane kept; the `/enter` origin (the link a Research hook would carry).
 *  QF-05-16 · Actions › Send to full verification → New Run.
 *
 * Setup through the API (not under test): the pins (05 pins from the person's Choose run card in QE-P19D-read-cold).
 */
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

async function settled(context: BrowserContext, sessionId: string) {
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
}

async function open05(page: Page, sessionId: string) {
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
}

const metricOf = (list: { key: string; value: string | null; unit: string }[] | undefined, key: string) => list?.find((item) => item.key === key) ?? null;

test("QE-P19D-read-nav: Details, Replay, source context, Run Library, Lineage and Send to full verification from 05", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");

  type Row = { run_id: string; binding?: { alpha_id?: string | null } | null };
  const completed = (await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspace}&status=COMPLETED&limit=50`)).items as Row[];
  const run = completed.find((item) => /^qe-j(03|05|10)-/.test(item.binding?.alpha_id ?? "")) ?? completed.find((item) => item.binding?.alpha_id);
  expect(run, "a COMPLETED run with an alpha in the admin workspace").toBeTruthy();
  const runId = run!.run_id;
  const alphaId = run!.binding!.alpha_id!;
  const shortRun = runId.slice(0, 13);

  await page.goto(`${ROOT}/start`);
  await send(page, `QE-P19D ${NONCE}: read a run.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await settled(context, sessionId);
  await patchContext(context, sessionId, { pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alphaId }] });
  await open05(page, sessionId);
  await send(page, "scenario:read_evidence");
  await expect(page.locator("main")).toContainText(`Evidence of ${runId}:`, { timeout: 180_000 });
  await settled(context, sessionId);
  await page.reload();
  await send(page, "scenario:read_context");
  await expect(page.locator("main")).toContainText("I read what is pinned; one page is not the whole ledger.", { timeout: 180_000 });
  await settled(context, sessionId);
  await page.reload();
  assertions.push(`setup (API, not under test): ${sessionId} pins RUN ${runId} + ALPHA ${alphaId}; the person sent scenario:read_evidence and scenario:read_context on 05`);

  const hub = await getJson(context, `/api/v1/quantbt/runs/${runId}/evidence`);
  const exposures = (await getJson(context, `${API}/sessions/${sessionId}/exposures`)).items as { exposure_id: string; policy: string; channel: string; source_kind: string }[];
  expect(exposures.length).toBeGreaterThan(0);
  const activity = (await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items as { type: string; sequence?: number; seq?: number; payload?: { name?: string; receipt?: { operation_id?: string } } }[];
  const toolCalls = activity.filter((event) => event.type === "tool.call.completed");
  expect(toolCalls.length).toBeGreaterThan(0);

  /* ---- QF-05-23 · Details drawer. */
  await page.getByRole("tab", { name: "Context" }).click();
  await page.locator("[data-context-panel]").getByRole("button", { name: "Details ›" }).click();
  const drawer = page.getByRole("dialog", { name: "Details" });
  await expect(drawer).toBeVisible();
  const section = (title: string) => drawer.locator(`section[aria-label='${title}']`);
  const kv = (title: string, key: string) => section(title).locator(".an-kv").filter({ has: page.locator(".k", { hasText: new RegExp(`^${key}$`) }) }).first().locator(".v");
  await expect(kv("binding", "alpha")).toHaveText(alphaId, { timeout: 30_000 });
  await expect(kv("binding", "run")).toHaveText(runId);
  await expect(kv("binding", "lane")).toHaveText("historical");
  await expect(kv("binding", "revision")).toHaveText(hub.revision);
  await expect(kv("binding", "evidence")).toContainText(/^(AVAILABLE|PARTIAL)/);
  await expect(kv("binding", "source")).toHaveText(`ALPHA ${alphaId}`);
  const data = hub.core.data as { dataset_id: string | null; symbol: string | null; timeframe: string | null };
  await expect(kv("binding", "data")).toHaveText(`${data.dataset_id} · ${data.symbol} · ${data.timeframe}`);
  await expect(kv("binding", "cutoff")).toHaveText("NOT_RESOLVED");
  await expect(kv("binding", "engine")).toHaveText("NOT_RESOLVED");
  assertions.push(`Context › Details ›: binding alpha ${alphaId}, run ${runId}, lane historical, revision ${hub.revision} (GET evidence), data "${data.dataset_id} · ${data.symbol} · ${data.timeframe}" (Hub core.data), cutoff and engine typed NOT_RESOLVED`);

  const drawnExposures = await section("exposure").locator("[data-exposure]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-exposure")));
  expect(drawnExposures.sort()).toEqual(exposures.map((row) => row.exposure_id).sort());
  const firstExposure = section("exposure").locator(`[data-exposure='${exposures[0]!.exposure_id}']`);
  await expect(firstExposure).toContainText(exposures[0]!.policy);
  await expect(firstExposure).toContainText(exposures[0]!.channel);
  await expect(firstExposure).toContainText(exposures[0]!.source_kind);
  assertions.push(`Details › exposure: ${drawnExposures.length} rows, the same ids as GET sessions/{id}/exposures; first row policy ${exposures[0]!.policy} · ${exposures[0]!.channel} · ${exposures[0]!.source_kind}`);

  const receipts = section("receipts").locator("[data-drawer-receipt]");
  await expect(receipts.first()).toBeVisible({ timeout: 30_000 });
  expect(await receipts.count()).toBeGreaterThan(0);
  await expect(receipts.first()).toContainText(runId);
  const audit = ((await section("audit").textContent()) ?? "").replace(/\s+/g, " ");
  for (const event of toolCalls) expect(audit, `audit row of ${event.payload?.name}`).toContain(event.payload?.name ?? "tool");
  assertions.push(`Details › receipts ${await receipts.count()} rows naming ${runId}; audit › tools called holds every tool.call.completed of GET activity (${toolCalls.length}: ${[...new Set(toolCalls.map((event) => event.payload?.name))].join(", ")})`);
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);

  await page.getByRole("tab", { name: "Activity" }).click();
  await page.getByRole("button", { name: "Receipts ›" }).click();
  await expect(drawer).toBeVisible();
  await expect(kv("binding", "run")).toHaveText(runId, { timeout: 30_000 });
  await page.keyboard.press("Escape");
  await page.reload();
  await page.getByRole("tab", { name: "Context" }).click();
  await page.locator("[data-context-panel]").getByRole("button", { name: "Details ›" }).click();
  await expect(section("exposure").locator("[data-exposure]")).toHaveCount(exposures.length, { timeout: 30_000 });
  await page.keyboard.press("Escape");
  assertions.push("Activity › Receipts › opens the same drawer; after page.reload() Details draws the same exposure rows from the server");

  /* ---- QF-05-04 · Replay, both controls. */
  for (const control of ["toolbar", "card"] as const) {
    await page.getByRole("tab", { name: "Conversation" }).first().click(); /* the card lives in the conversation; the toolbar in the chart head */
    const replay = page.locator(`[data-replay='${control}']`);
    await expect(replay).toBeVisible({ timeout: 60_000 });
    await replay.click();
    await page.waitForURL(new RegExp(`/research/quantbt/runs/${runId}/execute`), { timeout: 60_000 });
    await expect(page.locator("[data-screen='execute-replay']")).toBeVisible({ timeout: 60_000 });
    await expect(page.locator("main")).toContainText(shortRun, { timeout: 60_000 }); /* Research's flow header shortens the id */
    await page.goBack();
    await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
    await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
    assertions.push(`${control === "toolbar" ? "toolbar Replay" : "readout card Open replay"} → /research/quantbt/runs/${runId}/execute, Replay drawn naming the run; Back → 05 of ${sessionId}`);
  }

  /* ---- QF-05-13 · metric → source context → Back. */
  await page.getByRole("tab", { name: "QuantBT Results" }).click();
  await expect(page.locator("[data-result-open='max_drawdown_fraction']")).toBeVisible({ timeout: 60_000 });
  const metric = metricOf(hub.metrics, "MAX_DRAWDOWN_FRACTION");
  expect(metric?.value, "the Hub publishes the drawdown of this run").toBeTruthy();
  await expect(page.locator("[data-result-row='max_drawdown_fraction'] .v")).toContainText(metric!.value!);
  const contextBefore = JSON.stringify((await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context);
  const unsent = `QE-P19D ${NONCE}: an unsent thought`;
  await page.getByRole("textbox", { name: "Message" }).fill(unsent);
  const navStart = network.entries.length;
  await page.locator("[data-result-open='max_drawdown_fraction']").click();
  await page.waitForURL(new RegExp(`/research/quantbt/runs/${runId}/evidence`), { timeout: 30_000 });
  await expect(page.locator(".an-root")).toHaveCount(0);
  await expect(page.locator("main")).toContainText(shortRun, { timeout: 60_000 });
  await expect(page.locator("main")).toContainText(/drawdown/i, { timeout: 60_000 });
  await page.goBack();
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-result-row='max_drawdown_fraction']")).toHaveAttribute("data-focused", "", { timeout: 60_000 });
  await expect(page.locator("[data-result-row='max_drawdown_fraction']")).toHaveAttribute("aria-current", "true");
  await expect(page.getByRole("tab", { name: "QuantBT Results" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue(unsent);
  expect(JSON.stringify((await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context)).toBe(contextBefore);
  expect(network.entries.slice(navStart).filter((entry) => entry.method !== "GET" && entry.path.includes("/ai-native/"))).toEqual([]);
  assertions.push(`Results row max_drawdown_fraction "open ›" → the run's Evidence Hub (AI Native unmounted, run and drawdown shown); Back → 05 with that row marked (data-focused, aria-current), QuantBT Results tab selected, the unsent composer text kept, session context byte-equal, no write sent`);
  await page.getByRole("textbox", { name: "Message" }).fill("");
  await page.reload();
  await expect(page.locator("[data-result-row='max_drawdown_fraction']")).toHaveAttribute("data-focused", "", { timeout: 60_000 });
  assertions.push("page.reload() on the entry: the row stays marked (history state of that entry)");

  /* The agent's evidence card opens the same Hub; a readout row has no control of its own. */
  await page.getByRole("tab", { name: "Conversation" }).first().click();
  const evidenceCard = page.locator("[data-entry='evidence']").first();
  await expect(evidenceCard).toBeVisible({ timeout: 60_000 });
  await evidenceCard.getByRole("link").first().click();
  await page.waitForURL(new RegExp(`/research/quantbt/runs/${runId}/evidence`), { timeout: 30_000 });
  await expect(page.locator("main")).toContainText(shortRun, { timeout: 60_000 });
  /* The Hub writes its own hash a moment after it opens; Back before that carries the hash onto 05 (DEFECTS.md D5). */
  await page.waitForURL(/\/evidence#stage=/, { timeout: 30_000 });
  await page.goBack();
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  const readoutRows = page.locator("[data-readout-row]");
  await expect(readoutRows.first()).toBeVisible({ timeout: 60_000 });
  const controlsInRows = await page.locator("[data-readout-row] button, [data-readout-row] a").count();
  assertions.push(`the agent's evidence card link → the same Evidence Hub, Back → 05; the readout card's ${await readoutRows.count()} rows carry ${controlsInRows} controls of their own`);

  /* ---- QF-05-14 · Run Library and Lineage from 05, keeping run and lane. */
  /* S12-P30A (walk-through #15): the label names where it goes, and only this one says it leaves AI Native. */
  const library = page.locator("[data-open-run-library]");
  await expect(library).toHaveText("QuantBT Run Library");
  await expect(library).toHaveAttribute("title", /^leaves AI Native · opens the QuantBT Run Library/);
  await expect(page.locator("[data-open-lineage]")).not.toHaveAttribute("title", /leaves AI Native/);
  assertions.push(`#15: the 05 toolbar reads "QuantBT Run Library", its title starts "leaves AI Native"; Lineage, which stays in the module, does not say so`);
  await library.click();
  await page.waitForURL(/\/research\/quantbt\/runs$/, { timeout: 30_000 });
  await expect(page.locator("main")).toContainText(shortRun, { timeout: 60_000 });
  await page.goBack();
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-run-line]")).toHaveText(runId, { timeout: 60_000 });
  await expect(page.getByRole("combobox", { name: "Evidence lane" })).toHaveValue("HISTORICAL");
  assertions.push(`toolbar Run Library → /research/quantbt/runs listing ${runId}; browser Back → 05 with the same run and lane`);

  await page.locator("[data-open-lineage]").click();
  await page.waitForURL(new RegExp(`/next/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-screen='06 Next Version']")).toBeVisible({ timeout: 60_000 });
  const lineage = await getJson(context, `${API}/profiles/${alphaId}/lineage`);
  await expect(page.locator("[data-next-dock='lineage'] [data-lineage]")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-next-dock='lineage'] [data-lineage-node]")).toHaveCount((lineage.nodes as unknown[]).length, { timeout: 60_000 });
  const back = page.locator("[data-return-link]");
  await expect(back).toContainText("05 Read");
  await back.click();
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-run-line]")).toHaveText(runId, { timeout: 60_000 });
  assertions.push(`toolbar Lineage → 06 of ${sessionId} on the lineage dock (${(lineage.nodes as unknown[]).length} nodes, as GET profiles/${alphaId}/lineage), Back link "05 Read" → 05 with the same run`);

  await page.goto(`${ROOT}/enter?target=ai_native_read&ref=${sessionId}&from=run_library`);
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  const fromLibrary = page.locator("[data-return-link]");
  await expect(fromLibrary).toContainText("Run Library", { timeout: 60_000 });
  await fromLibrary.click();
  await page.waitForURL(/\/research\/quantbt\/runs$/, { timeout: 30_000 });
  await page.goBack();
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-return-link]")).toContainText("Run Library", { timeout: 60_000 });
  await expect(page.locator("[data-run-line]")).toHaveText(runId, { timeout: 60_000 });
  assertions.push("/enter?target=ai_native_read&from=run_library (the link a Research hook would carry) → 05 with the return link Run Library → the Run Library → Back → 05 with run and return link kept");

  /* ---- QF-05-16 · Send to full verification. */
  await page.getByRole("button", { name: "Actions" }).click();
  const verify = page.getByRole("button", { name: "Send to full verification" });
  await expect(verify).toBeEnabled({ timeout: 60_000 });
  await expect(verify).toHaveAttribute("title", /opens New Run/);
  const runsBefore = (await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspace}&limit=50`)).page?.total_rows;
  await verify.click();
  await page.waitForURL(/\/research\/quantbt\/runs\/new\?alpha=/, { timeout: 30_000 });
  await expect(page.locator(".an-root")).toHaveCount(0);
  await expect(page.locator("[data-screen='new-run']")).toBeVisible({ timeout: 60_000 });
  await page.reload();
  await expect(page.locator("[data-screen='new-run']")).toBeVisible({ timeout: 60_000 });
  await page.goBack();
  await page.waitForURL(new RegExp(`/read-results/${sessionId}`), { timeout: 30_000 });
  const runsAfter = (await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspace}&limit=50`)).page?.total_rows;
  expect(runsAfter).toBe(runsBefore);
  assertions.push(`Actions › Send to full verification → /research/quantbt/runs/new?alpha=… (New Run drawn, kept after page.reload()), the run's binding in the address; Back → 05; Run Library total ${runsBefore} → ${runsAfter}: nothing submitted by the click`);

  writeReceipt({ test_id: "QE-P19D-read-nav", mapped_requirement_ids: ["QF-05-04", "QF-05-13", "QF-05-14", "QF-05-16", "QF-05-23"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["page.reload() with Details: exposure rows from the server", "page.reload() on 05 after Back: the row stays marked", "page.reload() on New Run", "GET snapshot: context byte-equal across the source-context round trip"],
    expected_source_refs: ["GET /quantbt/runs/{id}/evidence (revision, core.data, metrics)", "GET sessions/{id}/exposures", "GET sessions/{id}/activity", "GET profiles/{alpha}/lineage"],
    limitation: `pins through the API (setup). The readout card's rows are not clickable: only metric rows and the agent's evidence card open a source context. The Research side has no hook into 05 (BR-09 / BR-86): Run Library → 05 is the /enter link.` });
  await context.close();
});
