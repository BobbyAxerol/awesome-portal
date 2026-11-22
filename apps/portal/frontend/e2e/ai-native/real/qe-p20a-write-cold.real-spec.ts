/**
 * 02 Write on the cell (S12-P20). Lane BROWSER_DOMAIN_REAL; the analyses run in the separate analysis worker, the one Send is the scripted TEST_ADAPTER.
 *
 *  QF-02-22 · cold entry `Continue analysis`: disabled with its reason before an analysis exists; afterwards it returns to the Conversation tab with the session's newest
 *             analysis in focus, and writes nothing.
 *  QF-02-32 · `Details ›` (Context) and `Receipts ›` (Activity) open one drawer: the analysis receipt, its transitions and each attempt's limit enforcement equal GET analyses/{id};
 *             `open ›` opens that analysis read-only.
 *  QF-02-09 · `Clear range`: the person unpins the asked range; the binding stays; the server holds no range afterwards, also after a reload.
 *  D4 of the first pass · cold `Import source` in a session whose snapshot publishes no alpha_import row is enabled and opens Alpha Import. Its receipt maps no row: QF-02-20 is the entry without a session.
 *
 * The analysis comes from the person's Analyze this › FORMULA form, which needs no bars. Setup through the API (not under test): only the range pin of QF-02-09. No range can be
 * drawn on the cell, Rectangle needs bars (R5), so the pin is written as the screen's own `Ask this range` writes it.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const DATASET = "crypto-binance-1m";

test.setTimeout(10 * 60_000);

type Ref = { ref_kind: string; ref: string };
type Attempt = { attempt_id: string; ordinal: number; runner: string; enforcement?: Record<string, string> | null; transitions: { status: string; reason_code?: string | null }[] };
type Analysis = { analysis_id: string; status: string; attempts: Attempt[]; code: { image: string } };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

const pathOf = (url: string) => new URL(url).pathname;

async function openSession(page: Page, context: BrowserContext, text: string): Promise<string> {
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  return sessionId;
}

async function runFormula(page: Page, question: string, expression: string, output: string): Promise<string> {
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  await page.getByRole("group", { name: "Actions list" }).getByRole("button", { name: "Analyze this" }).click();
  const form = page.getByRole("form", { name: "Analyze this" });
  await form.getByRole("textbox", { name: "question" }).fill(question);
  await form.locator("select").first().selectOption("FORMULA");
  await form.getByRole("textbox", { name: "formula" }).fill(expression);
  await form.getByRole("textbox", { name: "output name" }).fill(output);
  const created = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()).endsWith("/ai-native/analyses"));
  await form.getByRole("button", { name: "Analyze this", exact: true }).click();
  const response = await created;
  const body = await response.json();
  expect(response.status(), JSON.stringify(body).slice(0, 300)).toBe(202);
  await expect(page.locator(`[data-analysis-card='${body.analysis_id}']`)).toHaveAttribute("data-analysis-status", "SUCCEEDED", { timeout: 180_000 });
  return body.analysis_id as string;
}

test("QE-P20A-continue-analysis: Continue analysis is closed with its reason until an analysis exists, then returns to the conversation on the newest analysis and writes nothing", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const sessionId = await openSession(page, context, `QE-P20A ${NONCE}: continue analysis.`);
  const cold = page.getByRole("group", { name: "Cold entry" });
  const resume = cold.getByRole("button", { name: "Continue analysis" });

  await expect(resume).toBeDisabled({ timeout: 60_000 });
  await expect(page.locator("[data-cold-entry]")).toContainText("no analysis in this session yet");
  expect((await getJson(context, `${API}/analyses?session_id=${sessionId}`)).items).toEqual([]);
  assertions.push(`no analysis in ${sessionId} (GET analyses empty): Continue analysis disabled, "no analysis in this session yet"`);

  const older = await runFormula(page, `QE-P20A ${NONCE}: the older analysis`, "1+1", "two");
  const newer = await runFormula(page, `QE-P20A ${NONCE}: the newest analysis`, "2*3+1", "seven");
  await expect(resume).toBeEnabled({ timeout: 60_000 });
  const list = (await getJson(context, `${API}/analyses?session_id=${sessionId}`)).items as { analysis_id: string }[];
  expect(list.map((item) => item.analysis_id).sort()).toEqual([older, newer].sort());
  await expect(resume).toHaveAttribute("title", `keeps ${newer} in this focus · no source needed`);
  await expect(page.locator(".an-acard.an-focus")).toHaveCount(0);

  await page.getByRole("tab", { name: "Activity" }).click();
  await expect(page.getByRole("tab", { name: "Activity" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(`[data-analysis-card='${newer}']`)).toHaveCount(0);
  const writesBefore = network.entries.filter((entry) => entry.method !== "GET").length;
  await resume.click();
  await expect(page.getByRole("tab", { name: "Conversation" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(`[data-analysis-card='${newer}']`)).toHaveClass(/an-focus/, { timeout: 30_000 });
  await expect(page.locator(`[data-analysis-card='${older}']`)).not.toHaveClass(/an-focus/);
  expect(network.entries.filter((entry) => entry.method !== "GET").length, "Continue analysis writes nothing").toBe(writesBefore);
  assertions.push(`two analyses from the form (${older}, ${newer}; GET analyses holds both); no card in focus, the Activity tab selected; Continue analysis → Conversation tab, ${newer} in focus and ${older} not; no write`);

  await page.reload();
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
  await expect(resume).toBeEnabled({ timeout: 60_000 });
  await expect(resume).toHaveAttribute("title", `keeps ${newer} in this focus · no source needed`);
  await resume.click();
  await expect(page.locator(`[data-analysis-card='${newer}']`)).toHaveClass(/an-focus/, { timeout: 60_000 });
  assertions.push("page.reload(): the analyses come back from the server, Continue analysis offers the same newest analysis and focuses it");

  writeReceipt({ test_id: "QE-P20A-continue-analysis", mapped_requirement_ids: ["QF-02-22"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload(): GET analyses feeds the cards and the control's target"],
    expected_source_refs: [`GET ${API}/analyses?session_id=`],
    limitation: "FORMULA analyses, the kind that needs no bars (R5); focus is view state" });
  await context.close();
});

test("QE-P20A-write-details: Details and Receipts open one drawer whose receipt, transitions and limits equal the server's analysis; open reads it", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  await openSession(page, context, `QE-P20A ${NONCE}: analysis details.`);
  const analysisId = await runFormula(page, `QE-P20A ${NONCE}: seven again`, "2*3+1", "seven");
  const analysis = await getJson<Analysis>(context, `${API}/analyses/${analysisId}`);
  expect(analysis.status).toBe("SUCCEEDED");
  expect(analysis.attempts.length, "the analysis has an attempt").toBeGreaterThan(0);
  const drawer = page.getByRole("dialog", { name: "Details" });
  const section = (title: string) => drawer.locator(`section[aria-label='${title}']`);

  const expectDrawer = async (where: string) => {
    await expect(section("receipts").locator(`[data-drawer-analysis='${analysisId}']`)).toContainText(`${analysisId} · scratchpad lane · ${analysis.status}`, { timeout: 30_000 });
    for (const attempt of analysis.attempts) {
      const chain = attempt.transitions.map((transition) => `${transition.status}${transition.reason_code ? ` ${transition.reason_code}` : ""}`).join(" → ");
      expect(chain.length, "the attempt published transitions").toBeGreaterThan(0);
      await expect(section("audit")).toContainText(`${analysisId} · attempt ${attempt.ordinal} · ${chain}`);
      const limits = section("audit").locator(`[data-drawer-limits='${attempt.attempt_id}']`);
      await expect(limits).toContainText(`${analysisId} · attempt ${attempt.ordinal} · ${attempt.runner}`);
      const drawn = await limits.locator("[data-limit]").evaluateAll((nodes) => nodes.map((node) => `${node.getAttribute("data-limit")}:${node.querySelector(".an-chip")?.textContent ?? ""}`));
      const published = Object.entries(attempt.enforcement ?? {}).map(([key, state]) => `${key}:${state}`);
      expect(published.length, "the attempt published its enforcement").toBeGreaterThan(0);
      expect(drawn.slice().sort()).toEqual(published.slice().sort());
      assertions.push(`${where}: transitions "${chain}"; limits ${drawn.join(", ")} = GET analyses/${analysisId} attempt ${attempt.ordinal} (${attempt.runner})`);
    }
  };

  await page.getByRole("tab", { name: "Context" }).click();
  await page.locator("[data-context-panel]").getByRole("button", { name: "Details ›" }).click();
  await expect(drawer).toBeVisible();
  await expectDrawer("Context › Details ›");
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);

  await page.getByRole("tab", { name: "Activity" }).click();
  await page.getByRole("button", { name: "Receipts ›" }).click();
  await expect(drawer).toBeVisible();
  await expectDrawer("Activity › Receipts ›");

  const writesBefore = network.entries.filter((entry) => entry.method !== "GET").length;
  await section("receipts").locator(`[data-drawer-analysis='${analysisId}']`).getByRole("button", { name: "open ›" }).click();
  await expect(drawer).toHaveCount(0);
  const expanded = page.getByRole("dialog", { name: "Conversation · expanded" });
  await expect(expanded).toBeVisible();
  await expect(expanded.locator("[data-analysis-code]")).toHaveText(((await getJson(context, `${API}/analyses/${analysisId}`)).code as { rendered: string }).rendered);
  expect(network.entries.filter((entry) => entry.method !== "GET").length, "open writes nothing").toBe(writesBefore);
  assertions.push(`open › closes the drawer and opens ${analysisId} read-only: the expanded view shows GET analyses code.rendered; no write`);
  await page.keyboard.press("Escape");

  await page.reload();
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("tab", { name: "Context" }).click();
  await page.locator("[data-context-panel]").getByRole("button", { name: "Details ›" }).click();
  await expectDrawer("after page.reload(), Details ›");

  writeReceipt({ test_id: "QE-P20A-write-details", mapped_requirement_ids: ["QF-02-32"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload(): the drawer reads the same receipt, transitions and limits from the server"],
    expected_source_refs: [`GET ${API}/analyses/{id} (status, attempts[].transitions, attempts[].enforcement, code.rendered)`],
    limitation: "one SUCCEEDED FORMULA analysis: a TIMED_OUT receipt (NOT_PERSISTED, open disabled) is not reachable on demand on the cell" });
  await context.close();
});

test("QE-P20A-import-source: in a session with no alpha_import row the cold Import source is enabled and opens Alpha Import, nothing carried, nothing written", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const sessionId = await openSession(page, context, `QE-P20A ${NONCE}: import source.`);
  const before = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const rows = (before.available_actions as { action_id: string; navigation_target?: { target_key: string } | null }[]).filter((row) => row.action_id === "navigation.resolve").map((row) => row.navigation_target?.target_key);
  expect(rows, "the snapshot publishes navigation rows").not.toEqual([]);
  expect(rows).not.toContain("alpha_import");
  const cold = page.getByRole("group", { name: "Cold entry" });
  const button = cold.getByRole("button", { name: "Import source" });
  await expect(button).toBeEnabled({ timeout: 60_000 });
  await expect(page.locator("[data-cold-entry]")).not.toContainText("navigation.resolve is not offered yet");
  assertions.push(`session ${sessionId}: GET snapshot navigation.resolve rows [${rows.join(", ")}], none for alpha_import; cold Import source enabled, no "not offered" sentence`);
  const writesBefore = network.entries.filter((entry) => entry.method !== "GET").length;
  await button.click();
  await page.waitForURL((url) => url.pathname === "/research/quantbt/alpha-import", { timeout: 30_000 });
  const screen = page.locator("[data-screen='alpha-import']");
  await expect(screen).toBeVisible({ timeout: 60_000 });
  expect(new URL(page.url()).search, "nothing carried in the address").toBe("");
  await page.reload();
  await expect(screen).toBeVisible({ timeout: 60_000 });
  expect(network.entries.filter((entry) => entry.method !== "GET").length, "Import source only navigates").toBe(writesBefore);
  const after = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  expect(after.context.revision).toBe(before.context.revision);
  expect(after.context.pinned_refs).toEqual(before.context.pinned_refs);
  assertions.push(`Import source → /research/quantbt/alpha-import, the Alpha Import screen, also after a reload; no query, no write; GET snapshot context revision ${after.context.revision} and pins unchanged`);

  writeReceipt({ test_id: "QE-P20A-import-source", mapped_requirement_ids: [], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload() on Alpha Import; GET snapshot context revision and pins before and after"],
    expected_source_refs: ["GET sessions/{id}/snapshot available_actions (no alpha_import row)"],
    limitation: "regression check of the first pass's D4; it maps no row (QF-02-20 is the entry without a session); navigation.resolve is the browser's dispatcher (no request of its own)" });
  await context.close();
});

test("QE-P20A-clear-range: Clear range unpins the asked range and keeps the binding; the server holds no range, also after a reload", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const sessionId = await openSession(page, context, `QE-P20A ${NONCE}: clear range.`);
  const snapshot = () => getJson(context, `${API}/sessions/${sessionId}/snapshot`);

  /* The person resolves a DATASET context. */
  const form = page.getByRole("form", { name: "Data context" });
  await expect(form).toBeVisible({ timeout: 60_000 });
  await form.getByLabel(/^start/).fill("2026-07-01T00:00Z");
  await form.getByLabel(/^end/).fill("2026-07-08T00:00Z");
  await form.locator("select").first().selectOption(`DATASET:${DATASET}`);
  const resolved = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()).endsWith("/market-context/resolve"));
  const pinnedBinding = page.waitForResponse((r) => r.request().method() === "PATCH" && pathOf(r.url()) === `${API}/sessions/${sessionId}/context`);
  await form.getByRole("button", { name: "Resolve", exact: true }).click();
  const answer = await resolved;
  expect(answer.status()).toBe(201);
  const body = await answer.json();
  const bindingRef = (body.binding_ref ?? body.binding?.binding_ref) as string;
  expect((await pinnedBinding).status()).toBe(200);
  await expect(page.locator("[data-chart-status]")).toContainText(DATASET, { timeout: 30_000 }); // A3 U-R5: drawn from its bars, no metadata-only body
  assertions.push(`Resolve (DATASET ${DATASET}, by the person) → ${bindingRef} pinned`);

  /* Setup (API, not under test): the ref `Ask this range` writes, since no range can be drawn without bars (R5). */
  const start = Date.UTC(2026, 6, 2);
  const end = Date.UTC(2026, 6, 3);
  const rangeRef = { ref_kind: "UI_SELECTION", ref: `range:${bindingRef}:${start}:${end}` };
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: (await snapshot()).context.revision, pin: [rangeRef] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): UI_SELECTION ${rangeRef.ref} pinned; Rectangle cannot draw it (R5)`);
  await page.reload();
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
  const chip = page.locator("[data-selected-range]");
  await expect(chip).toContainText("@selected-range", { timeout: 60_000 });
  await expect(chip).toContainText("bars");
  await expect(chip).not.toContainText("not pinned");
  const chipText = ((await chip.textContent()) ?? "").trim();
  await page.getByRole("tab", { name: "Context" }).click();
  const rangeRow = page.locator("[data-context-panel] .an-kv").filter({ has: page.locator(".k", { hasText: /^range$/ }) });
  await expect(rangeRow).not.toContainText("no selection", { timeout: 30_000 });
  const before = (await snapshot()).context.pinned_refs as Ref[];
  expect(before).toContainEqual(rangeRef);
  const marketPins = before.filter((pin) => pin.ref_kind === "MARKET" && pin.ref === bindingRef);
  expect(marketPins.length, "the binding is pinned").toBeGreaterThan(0);
  assertions.push(`02 draws the asked range: "${chipText}"; Context › range "${((await rangeRow.textContent()) ?? "").trim()}"; GET snapshot holds the ref and the binding`);

  const sent = page.waitForRequest((r) => r.method() === "PATCH" && pathOf(r.url()) === `${API}/sessions/${sessionId}/context`);
  const answered = page.waitForResponse((r) => r.request().method() === "PATCH" && pathOf(r.url()) === `${API}/sessions/${sessionId}/context`);
  await page.getByRole("button", { name: "Clear range", exact: true }).click();
  const request = (await sent).postDataJSON() as { unpin?: Ref[]; pin?: Ref[] };
  expect((await answered).status()).toBeLessThan(300);
  expect(request.unpin).toEqual([rangeRef]);
  expect(request.pin ?? []).toEqual([]);
  await expect(chip).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator("[data-range-bar]")).toContainText("@selected-range · no selection");
  await expect(page.getByRole("button", { name: "Clear range", exact: true })).toHaveCount(0);
  await expect(rangeRow).toContainText("no selection");
  const after = (await snapshot()).context.pinned_refs as Ref[];
  expect(after.filter((pin) => pin.ref_kind === "UI_SELECTION" && pin.ref.startsWith("range:"))).toEqual([]);
  expect(after.filter((pin) => pin.ref_kind === "MARKET" && pin.ref === bindingRef)).toEqual(marketPins);
  assertions.push(`Clear range → PATCH context unpin [${rangeRef.ref}], no pin; the chip is gone, the range bar reads "@selected-range · no selection", Context › range "no selection"; GET snapshot holds no range and the same binding`);

  await page.reload();
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-range-bar]")).toContainText("@selected-range · no selection", { timeout: 60_000 });
  await expect(page.locator("[data-chart-status]")).toContainText(DATASET, { timeout: 60_000 });
  await expect(chip).toHaveCount(0);
  assertions.push("page.reload(): still no selection, the binding still drawn");

  writeReceipt({ test_id: "QE-P20A-clear-range", mapped_requirement_ids: ["QF-02-09"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload() before and after Clear range; GET snapshot pinned_refs before and after"],
    expected_source_refs: ["GET sessions/{id}/snapshot context.pinned_refs", "the PATCH context body the click sent"],
    blocked_by: "R5 · the range is pinned through the API: Rectangle needs bars, so the person cannot draw it on this cell",
    limitation: "the range pin is setup through the API, written in the screen's own grammar (R5); clearing a draft range that was drawn but never pinned needs a chart and is not driven" });
  await context.close();
});
