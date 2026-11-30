/**
 * QF-05-13 · click a finding or a metric → source context; Back keeps pane, selection and context (A2 §9.7, QE-T044; S12-P24). Lane BROWSER_QUANTBT_REAL: a real run's evidence is read, none is made.
 *
 * A finding here is an observation the server checked against the Hub, what GET readout publishes as `sourced`: it carries `record_id`, `run_id` and `value.evidence_ref`. Its citation is the run:
 *  - the readout's `sourced` row has one `open ›` per cited finding; the `Evidence finding` card has its own;
 *  - each opens the Evidence Hub of the run the finding cites, where the value is compared with GET evidence;
 *  - Back returns to 05 with that finding marked (aria-current, data-focused), the Results tab kept, the unsent composer text kept, the session context byte-equal, no write; a reload keeps the mark;
 *  - a Results metric row does the same (the other half of the row's label).
 *
 * The person's: Send (scenario reads), Save lesson with a PRESENT dock value, each click. Setup through the API (not under test): the pins.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(20 * 60_000);

type Ref = { ref_kind: string; ref: string };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[] }) {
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

test("QE-P22A-finding-source: a checked finding and a metric each open the Hub of the run they cite; Back marks them, keeps the pane, the unsent text and the context", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");

  const completed = (await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspace}&status=COMPLETED&limit=50`)).items as { run_id: string; binding?: { alpha_id?: string | null } | null }[];
  const run = completed.find((item) => /^qe-j(03|05|10)-/.test(item.binding?.alpha_id ?? "")) ?? completed.find((item) => /^qe-/.test(item.binding?.alpha_id ?? ""));
  expect(run, "a COMPLETED qe- run with an alpha").toBeTruthy();
  const runId = run!.run_id;
  const alphaId = run!.binding!.alpha_id!;
  const shortRun = runId.slice(0, 13);

  await page.goto(`${ROOT}/start`);
  await send(page, `QE-P22A ${NONCE}: read a run.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await settled(context, sessionId);
  await patchContext(context, sessionId, { pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alphaId }] });
  assertions.push(`setup (API, not under test): ${sessionId} pins RUN ${runId} + ALPHA ${alphaId}`);

  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  await send(page, "scenario:read_context");
  await expect(page.locator("main")).toContainText("I read what is pinned; one page is not the whole ledger.", { timeout: 300_000 });
  await settled(context, sessionId);

  /* The person's finding: an observation with a PRESENT dock value, which the server checks against the Hub. */
  const card = page.locator("[data-memory-readout]").first();
  const saveLesson = card.getByRole("button", { name: "Save lesson" });
  await expect(saveLesson).toBeEnabled({ timeout: 60_000 });
  await saveLesson.click();
  const lesson = page.getByRole("form", { name: "Save lesson" });
  await lesson.getByRole("radio", { name: /observation/ }).check();
  await lesson.getByRole("textbox", { name: "lesson" }).fill(`QE-P22A ${NONCE}: the evidence value as published.`);
  await lesson.getByRole("textbox", { name: "method" }).fill("read from the 05 QuantBT Results dock of the pinned run");
  const valueSelect = lesson.getByRole("combobox", { name: "value" });
  const options = await valueSelect.locator("option").allTextContents();
  const present = options.find((text) => text.includes("PRESENT ·"));
  expect(present, `a PRESENT value offered by the dock (options: ${options.join(" | ")})`).toBeTruthy();
  await valueSelect.selectOption({ label: present! });
  const observed = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/observations"));
  await lesson.getByRole("button", { name: "Record observation" }).click();
  const observedResponse = await observed;
  expect(observedResponse.status(), await observedResponse.text()).toBeLessThan(300);
  const observation = await observedResponse.json();
  const recordId = observation.record_id as string;
  expect(observation.value?.state).toBe("PRESENT");
  expect(observation.run_id).toBe(runId);
  await expect(page.locator("[data-lesson-saved]")).toBeVisible({ timeout: 30_000 });

  /* What the server says the finding cites. */
  await page.reload();
  await expect(card).toBeVisible({ timeout: 60_000 });
  const readout = await getJson(context, `${API}/sessions/${sessionId}/readout`);
  const sourced = (readout.sourced as { record_id: string; run_id: string | null; value: { metric_id: string; value_decimal: string; evidence_ref: string } }[]).find((entry) => entry.record_id === recordId);
  expect(sourced, "GET readout publishes the checked finding as sourced").toBeTruthy();
  expect(sourced!.run_id).toBe(runId);
  expect(sourced!.value.evidence_ref).toContain(runId);
  assertions.push(`Save lesson (the person) → ${recordId}, a checked observation; GET readout sourced names it with run_id ${runId}, ${sourced!.value.metric_id} ${sourced!.value.value_decimal}, evidence_ref ${sourced!.value.evidence_ref}`);

  const metricOf = (hub: any, key: string) => [...(hub.metrics ?? []), ...(hub.oos_performance?.metrics ?? [])].find((item: { key: string }) => item.key === key) as { value: string | null } | undefined;
  const hub = await getJson(context, `/api/v1/quantbt/runs/${runId}/evidence`);
  expect(metricOf(hub, sourced!.value.metric_id)?.value, "the Hub publishes the cited metric at the cited value").toBe(sourced!.value.value_decimal);

  await page.getByRole("tab", { name: "QuantBT Results" }).click();
  const unsent = `QE-P22A ${NONCE}: an unsent thought`;
  await page.getByRole("textbox", { name: "Message" }).fill(unsent);
  const backThroughHub = async (control: ReturnType<Page["locator"]>, marked: ReturnType<Page["locator"]>, label: string) => {
    const contextBefore = JSON.stringify((await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context);
    const start = network.entries.length;
    await expect(control).toBeVisible({ timeout: 60_000 });
    await control.click();
    await page.waitForURL(new RegExp(`/research/quantbt/runs/${runId}/evidence`), { timeout: 30_000 });
    await expect(page.locator(".an-root")).toHaveCount(0);
    await expect(page.locator("main")).toContainText(shortRun, { timeout: 60_000 });
    await page.goBack();
    await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
    await expect(marked).toHaveAttribute("aria-current", "true", { timeout: 60_000 });
    await expect(marked).toHaveAttribute("data-focused", "");
    await expect(page.getByRole("tab", { name: "QuantBT Results" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue(unsent);
    expect(JSON.stringify((await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context)).toBe(contextBefore);
    expect(network.entries.slice(start).filter((entry) => entry.method !== "GET" && entry.path.includes("/ai-native/"))).toEqual([]);
    assertions.push(`${label} → the Evidence Hub of ${runId} (AI Native unmounted, the run named); Back → 05 with it marked (aria-current, data-focused), QuantBT Results selected, the unsent text kept, session context byte-equal, no write`);
  };

  /* The readout row's control. */
  const rowControl = page.locator(`[data-readout-source='${recordId}']`);
  await expect(rowControl).toHaveAttribute("aria-label", `open source of ${recordId}`, { timeout: 60_000 });
  await backThroughHub(rowControl, rowControl, `readout sourced row › open source of ${recordId}`);

  /* The Evidence finding card's control. */
  await backThroughHub(page.locator(`[data-record-source='${recordId}']`), page.locator(`[data-record='${recordId}']`), `Evidence finding card ${recordId} › open source`);

  /* A metric. */
  await backThroughHub(page.locator("[data-result-open='max_drawdown_fraction']"), page.locator("[data-result-row='max_drawdown_fraction']"), "Results row max_drawdown_fraction › open ›");

  await page.getByRole("textbox", { name: "Message" }).fill("");
  await page.reload();
  await expect(page.locator("[data-result-row='max_drawdown_fraction']")).toHaveAttribute("aria-current", "true", { timeout: 60_000 });
  assertions.push("page.reload() keeps the last mark (history state); the finding's record, its value and citation read back from GET readout above");

  writeReceipt({
    test_id: "QE-P22A-finding-source", mapped_requirement_ids: ["QF-05-13"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["page.reload() after the record: GET readout sourced names it", "page.reload() after Back: the mark stays"],
    expected_source_refs: ["GET sessions/{id}/readout sourced", "the POST observations answer", "GET /quantbt/runs/{id}/evidence", "GET sessions/{id}/snapshot context"],
    limitation: "the source context of a finding is the Evidence Hub of its cited run: the Hub route takes a run, not a metric anchor, so it opens at its head (F35 Research); a finding with no run has no control (unit-tested); the pins are setup through the API",
  });
  await context.close();
});
