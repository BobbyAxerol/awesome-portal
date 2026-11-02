/**
 * The walk-through rows of S12-P30A that no earlier spec has a home for, and its review fixes (P30A as-built, table "What a real spec must do" and "Review fixes"). Lane BROWSER_DOMAIN_REAL; the replies are
 * the scripted TEST_ADAPTER. The rows the table names a spec for are in that spec: #4 #5 `qe-p19b-analysis-card`, #9 #13 #14 `qe-w5-walkthrough-recheck`, #15 `qe-p19d-read-nav`, #23 #24
 * `qe-p18-loop-map`, the expired line `qe-p13b-validation-expiry`.
 *
 *   QE-P30e-01-analyses     #6 the session's analyses on 01, #20 the scripted note, one GET of the list on opening 01
 *   QE-P30e-composer-options #13 on the batch composer
 *   QE-P30e-dock-reading    02 and 03 while a snapshot or a draft is reading: never `no source` before the session says so
 *   QE-P30e-draft-read-failed a draft read that fails keeps its own state
 *   QE-P30e-resume-states   the Resume row's reading, refused and none; untitled rows; the bound on what a row reads
 *
 * How a passing state is caught with no stub: every request reaches the cell's real BFF and the answers are the server's. `Network.emulateNetworkConditions` only delays them, so a state of a few
 * milliseconds lasts about a second; a MutationObserver in the page records what the toolbar said and when, against the page's own resource timings. A failed draft read and a failed Resume read have no server route
 * on this cell: they use `Network.setBlockedURLs`, a labelled browser-side fault of that one request as in QE-P20A-read-again (A2 §11.2), with no answer made up. The server's own refusal of the analyses list is `qe-p30e-analysis-off`.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type CDPSession, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const SETTLED = /^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/;
const LATENCY_MS = 900;
const SCRIPTED = "scripted reply · test adapter · no AI model wrote this";
const SESSION_WAIT = "session not read yet";
const DRAFT_READING = "reading the draft…";
/* The `no source · …` words of `DOCK_NO_SOURCE`; `no source write` in a title is not one of them. */
const NO_SOURCE = "no source · ";

test.setTimeout(10 * 60_000);

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

const settled = (context: BrowserContext, sessionId: string) => expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(SETTLED);

async function firstSend(page: Page, context: BrowserContext, text: string, on: "start" | "write" = "start", build = false): Promise<string> {
  await page.goto(`${ROOT}/${on}`);
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible({ timeout: 60_000 });
  if (build) await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/(s|write)\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await settled(context, sessionId);
  return sessionId;
}

/** Setup (API, not under test): a template draft of this session with bytes of its own. */
async function draftOf(context: BrowserContext, sessionId: string, tag: string): Promise<{ draftId: string; revisionId: string }> {
  const h = await headers(context);
  const made = await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p30e-w-${tag}-${NONCE}` } });
  expect(made.status(), await made.text()).toBeLessThan(300);
  const draft = await made.json();
  const saved = await context.request.post(`${API}/drafts/${draft.draft_id}/revisions`, { headers: h,
    data: { expected_head_revision_id: draft.head.revision_id, source_text: unitWeight(TEMPLATE).replace('"""Minimal valid imported alpha', `"""QE-P30e ${NONCE} ${tag} · minimal valid imported alpha`), idempotency_key: `p30e-w-${tag}-s-${NONCE}` } });
  expect(saved.status(), await saved.text()).toBeLessThan(300);
  return { draftId: draft.draft_id as string, revisionId: (await saved.json()).revision.revision_id as string };
}

/** Delays every answer by `latency` ms in this page's network stack; nothing is altered. */
async function delay(page: Page, latency: number): Promise<CDPSession> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency, downloadThroughput: -1, uploadThroughput: -1 });
  return cdp;
}

/** The browser fails requests matching `patterns` before they leave; `[]` clears it. No body is made up. */
async function block(cdp: CDPSession, patterns: string[]) {
  await cdp.send("Network.enable");
  await cdp.send("Network.setBlockedURLs", { urls: patterns });
}

type Seen = { at: number; state: string };
type Timing = { name: string; end: number };

/** Records each new text of the elements `selector` matches, from before the first paint. Observation only. */
async function record(page: Page, selector: string) {
  await page.addInitScript((target) => {
    const seen: Seen[] = [];
    (window as unknown as { __seen: Seen[] }).__seen = seen;
    const read = () => {
      const parts: string[] = [];
      for (const root of document.querySelectorAll(target)) {
        const buttons = [...root.querySelectorAll("button")];
        if (buttons.length === 0) parts.push((root.textContent ?? "").trim());
        for (const button of buttons) {
          const id = button.getAttribute("aria-describedby");
          const reason = id ? document.getElementById(id) : null;
          parts.push(`${(button.textContent ?? "").trim()} | ${(button as HTMLButtonElement).disabled ? "disabled" : "enabled"} | ${reason?.textContent?.trim() ?? button.getAttribute("title") ?? ""} | ${reason?.getAttribute("data-reason-kind") ?? ""}`);
        }
      }
      const state = parts.join("\n");
      if (state && seen[seen.length - 1]?.state !== state) seen.push({ at: performance.now(), state });
    };
    new MutationObserver(read).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  }, selector);
}

const seenOf = (page: Page) => page.evaluate(() => (window as unknown as { __seen: Seen[] }).__seen);
const timingsOf = (page: Page, pattern: string) => page.evaluate((source) => performance.getEntriesByType("resource").filter((entry) => new RegExp(source).test(entry.name)).map((entry) => ({ name: entry.name, end: (entry as PerformanceResourceTiming).responseEnd })), pattern) as Promise<Timing[]>;
const firstEnd = (rows: Timing[]) => Math.min(...rows.map((row) => row.end));
const TOOLBAR = "[aria-label='Editor toolbar']";

test("QE-P30e-01-analyses: 01 lists the session's analyses and opens 02; a scripted reply says so; opening 01 reads the list once", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const extra: ReturnType<typeof observe>[] = [];
  const assertions: string[] = [];
  const message = `QE-P30e ${NONCE}: a formula from 01.`;

  const sessionId = await firstSend(page, context, message);

  /* #20: the reply says it is scripted; the person's turn does not. Expected value: the runtime the turn's own event reports. */
  const agent = page.locator("[data-turn][data-role='AGENT']").first();
  await expect(agent.locator("[data-scripted-note]")).toHaveText(SCRIPTED, { timeout: 60_000 });
  const activity = (await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items as { type: string; payload: { runtime_label?: string } }[];
  const runtime = activity.find((event) => event.payload?.runtime_label)?.payload.runtime_label;
  expect(runtime).toBe("TEST_ADAPTER");
  await expect(agent.locator(".an-chip", { hasText: "TEST_ADAPTER" }).first()).toHaveAttribute("title", "test adapter · scripted, in process");
  await expect(page.locator("[data-turn][data-role='USER'] [data-scripted-note]")).toHaveCount(0);
  assertions.push(`#20: ${sessionId}, GET activity runtime_label ${runtime}: the agent turn reads "${SCRIPTED}", its chip's title "test adapter · scripted, in process"; the person's turn has no note`);

  /* No analysis yet: nothing is drawn, and the server agrees. */
  expect((await getJson(context, `${API}/analyses?session_id=${sessionId}`)).items).toEqual([]);
  await expect(page.locator("[data-session-analyses]")).toHaveCount(0);

  /* #6 */
  const question = `QE-P30e ${NONCE}: seven again`;
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  await page.getByRole("group", { name: "Actions list" }).getByRole("button", { name: "Analyze this" }).click();
  const form = page.getByRole("form", { name: "Analyze a formula" });
  await form.getByRole("textbox", { name: "question" }).fill(question);
  await form.getByRole("textbox", { name: "formula" }).fill("2*3+1");
  const created = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/analyses"));
  await form.getByRole("button", { name: "Run formula", exact: true }).click();
  const response = await created;
  expect(response.status(), await response.text()).toBe(202);
  const analysisId = (await response.json()).analysis_id as string;
  await expect.poll(async () => (await getJson(context, `${API}/analyses/${analysisId}`)).status, { timeout: 180_000, intervals: [1_000] }).toBe("SUCCEEDED");

  /* One GET on opening 01: a new document, the session settled, nothing else moving. */
  await settled(context, sessionId);
  const fresh = await context.newPage();
  extra.push(observe(fresh));
  const listReads: string[] = [];
  fresh.on("request", (request) => { const url = new URL(request.url()); if (request.method() === "GET" && url.pathname === `${API}/analyses` && url.searchParams.get("session_id") === sessionId) listReads.push(new Date().toISOString()); });
  await fresh.goto(`${ROOT}/s/${sessionId}`);
  const list = fresh.locator("[data-session-analyses]");
  await expect(list).toBeVisible({ timeout: 60_000 });
  await fresh.waitForTimeout(4_000);
  expect(listReads.length, `GET analyses on one open of 01: ${listReads.join(", ")}`).toBe(1);
  assertions.push(`opening 01 in a new tab on the settled session: ${listReads.length} GET analyses?session_id in 4 s after the list is drawn`);

  const read = await getJson<{ items: { analysis_id: string; kind: string; status: string; question: string }[]; complete: boolean }>(context, `${API}/analyses?session_id=${sessionId}`);
  expect(read.items.map((item) => item.analysis_id)).toEqual([analysisId]);
  const row = list.locator(`[data-session-analysis='${analysisId}']`);
  await expect(row).toHaveText(`${analysisId} · ${read.items[0]!.kind} · ${read.items[0]!.status} · ${read.items[0]!.question}`);
  await expect(list).toContainText(`${read.items.length} in this session`);
  assertions.push(`#6 after a new document: 01 draws "${analysisId} · ${read.items[0]!.kind} · ${read.items[0]!.status} · ${read.items[0]!.question}" = GET analyses, "${read.items.length} in this session"`);

  await list.getByRole("link", { name: "Open on 02 Write" }).or(list.getByRole("button", { name: "Open on 02 Write" })).first().click();
  await fresh.waitForURL(new RegExp(`/write/${sessionId}$`), { timeout: 30_000 });
  await expect(fresh.locator(`[data-analysis-card='${analysisId}']`)).toHaveAttribute("data-analysis-status", read.items[0]!.status, { timeout: 60_000 });
  assertions.push(`Open on 02 Write → 02 of ${sessionId}, the card of ${analysisId} reads ${read.items[0]!.status}`);
  await fresh.close();

  writeReceipt({
    test_id: "QE-P30e-01-analyses", mapped_requirement_ids: ["QF-01-09"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: [...network.entries, ...extra.flatMap((more) => more.entries)],
    persistence_assertion_refs: ["a new document on 01 reads the row from the server", `GET analyses?session_id=${sessionId}`],
    expected_source_refs: ["GET analyses?session_id=", "GET analyses/{id}", "GET activity (runtime_label)"],
    limitation: "a refused list (`analyses · not read`), a page the server cuts and flag off drawing nothing are unit only; one GET is counted for one open, on a settled session: a turn in flight moves the revision and may read again, by design; a real provider's turn having no note cannot be shown on this cell (no provider)",
  });
  await context.close();
});

test("QE-P30e-composer-options: the batch composer's data fields offer what the catalog publishes", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const sessionId = await firstSend(page, context, `QE-P30e ${NONCE}: composer options.`);
  await page.goto(`${ROOT}/verify/${sessionId}`);
  await page.getByRole("button", { name: "Compose batch plan" }).click();
  const form = page.getByRole("form", { name: "Batch composer" });
  await expect(form).toBeVisible();
  const options = (field: string) => form.locator(`[data-batch-input='${field}']`).evaluate((element) => [...(document.getElementById(element.getAttribute("list") ?? "")?.querySelectorAll("option") ?? [])].map((option) => option.getAttribute("value")));
  const catalog = await getJson<{ datasets: { dataset_id: string; timeframes: { timeframe: string }[]; symbols: { state: string; items: { symbol: string }[] } }[] }>(context, "/api/v1/research/datasets/catalog-v2");
  await expect.poll(() => options("dataset_id"), { timeout: 30_000 }).toEqual(catalog.datasets.map((row) => row.dataset_id));
  const dataset = catalog.datasets[0]!;
  await form.locator("[data-batch-input='dataset_id']").fill(dataset.dataset_id);
  await expect.poll(() => options("symbol")).toEqual(dataset.symbols.state === "PUBLISHED" ? dataset.symbols.items.map((row) => row.symbol) : []);
  const clocks = dataset.timeframes.map((row) => row.timeframe);
  await expect.poll(() => options("timeframe")).toEqual(clocks);
  writeReceipt({
    test_id: "QE-P30e-composer-options", mapped_requirement_ids: [], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", network: network.entries,
    assertions: [`#13 composer: dataset_id ${catalog.datasets.length} values = GET catalog-v2; with ${dataset.dataset_id} typed, its symbols and timeframes ${clocks.join(", ")} = that dataset's row`],
    persistence_assertion_refs: ["GET /research/datasets/catalog-v2 read in the same context"], expected_source_refs: ["GET /research/datasets/catalog-v2"],
    limitation: "options read from the DOM; a browser's datalist popup is not clicked; the notes are in QE-W5 and unit tests",
  });
  await context.close();
});

test("QE-P30e-dock-reading: 02 and 03 read their own state while a snapshot or a draft is reading, and say no source only once the session says so", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const setup = await context.newPage();
  const network = observe(setup);
  const extra: ReturnType<typeof observe>[] = [];
  const assertions: string[] = [];
  const withDraft = await firstSend(setup, context, `QE-P30e ${NONCE}: a session with a draft.`, "write", true);
  const { draftId } = await draftOf(context, withDraft, "reading");
  const noDraft = await firstSend(setup, context, `QE-P30e ${NONCE}: a session with no draft.`, "write", true);
  await setup.close();
  expect((await getJson(context, `${API}/sessions/${withDraft}/snapshot`)).axes.draft.draft_id).toBe(draftId);
  expect((await getJson(context, `${API}/sessions/${noDraft}/snapshot`)).axes.draft ?? null).toBeNull();
  assertions.push(`setup: ${withDraft} has draft ${draftId} (GET snapshot axes.draft), ${noDraft} has none; every answer below is the server's, delayed ${LATENCY_MS} ms in the page's network stack`);

  for (const [screen, path] of [["03", "refine"], ["02", "write"]] as const) {
    /* A session with a draft: never `no source`. */
    const page = await context.newPage();
    extra.push(observe(page));
    await record(page, TOOLBAR);
    await delay(page, LATENCY_MS);
    await page.goto(`${ROOT}/${path}/${withDraft}`);
    /* 02's Check is a working route from the first paint, so the end of the reads is what the other tools say. */
    await expect.poll(async () => { const last = (await seenOf(page)).at(-1)?.state ?? SESSION_WAIT; return last.includes(SESSION_WAIT) || last.includes(DRAFT_READING); }, { timeout: 60_000 }).toBe(false);
    await expect(page.getByRole("group", { name: "Editor toolbar" }).getByRole("button", { name: "Check", exact: true })).toBeEnabled();
    const seen = await seenOf(page);
    const snapshotEnd = firstEnd(await timingsOf(page, `/sessions/${withDraft}/snapshot`));
    const draftEnd = firstEnd(await timingsOf(page, `/ai-native/drafts/${draftId}($|\\?)`));
    expect(seen.length, `${screen} recorded toolbar states`).toBeGreaterThan(1);
    expect(seen.filter((row) => row.state.includes(NO_SOURCE)).map((row) => row.state), `${screen} never says no source for a session with a draft`).toEqual([]);
    const waiting = seen.filter((row) => row.state.includes(SESSION_WAIT));
    expect(waiting.length, `${screen} says ${SESSION_WAIT}`).toBeGreaterThan(0);
    expect(waiting[0]!.at, "before the snapshot answered").toBeLessThan(snapshotEnd);
    const reading = seen.filter((row) => row.state.includes(DRAFT_READING));
    expect(reading.length, `${screen} says ${DRAFT_READING}`).toBeGreaterThan(0);
    expect(reading[0]!.at, "after the snapshot").toBeGreaterThanOrEqual(snapshotEnd);
    expect(reading[0]!.at, "before the draft answered").toBeLessThan(draftEnd);
    const sample = reading[0]!.state.split("\n").filter((line) => line.includes(DRAFT_READING));
    for (const line of sample) expect(line.endsWith(" | PRECONDITION") || line.includes("| disabled |"), line).toBe(true);
    assertions.push(`${screen} with a draft: "${SESSION_WAIT}" from ${Math.round(waiting[0]!.at)} ms, the snapshot answered at ${Math.round(snapshotEnd)} ms; "${DRAFT_READING}" from ${Math.round(reading[0]!.at)} ms, the draft answered at ${Math.round(draftEnd)} ms; ${seen.length} toolbar states, none says no source; last "${seen[seen.length - 1]!.state.split("\n")[0]}"`);
    await page.close();

    /* A session with no draft: `no source` only after the snapshot said so. */
    const empty = await context.newPage();
    extra.push(observe(empty));
    await record(empty, TOOLBAR);
    await delay(empty, LATENCY_MS);
    await empty.goto(`${ROOT}/${path}/${noDraft}`);
    await expect(empty.getByRole("group", { name: "Editor toolbar" }).getByRole("button", { name: "Check", exact: true })).toBeDisabled({ timeout: 60_000 });
    await expect.poll(async () => (await seenOf(empty)).some((row) => row.state.includes("no source · nothing to check")), { timeout: 30_000 }).toBe(true);
    const emptySeen = await seenOf(empty);
    const emptySnapshot = firstEnd(await timingsOf(empty, `/sessions/${noDraft}/snapshot`));
    const firstNoSource = emptySeen.find((row) => row.state.includes(NO_SOURCE))!;
    expect(firstNoSource.at, `${screen} says no source only after the snapshot answered`).toBeGreaterThanOrEqual(emptySnapshot);
    expect(emptySeen.some((row) => row.at < emptySnapshot && row.state.includes(SESSION_WAIT)), `${screen} before the snapshot`).toBe(true);
    assertions.push(`${screen} with no draft: "no source" first at ${Math.round(firstNoSource.at)} ms, after the snapshot's answer at ${Math.round(emptySnapshot)} ms; before it "${SESSION_WAIT}"`);
    await empty.close();
  }

  writeReceipt({
    test_id: "QE-P30e-dock-reading", mapped_requirement_ids: [], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: [...network.entries, ...extra.flatMap((more) => more.entries)],
    persistence_assertion_refs: ["GET sessions/{id}/snapshot axes.draft of both sessions", "each screen opened as a new document"],
    expected_source_refs: ["GET sessions/{id}/snapshot", "the page's own resource timings of the snapshot and draft reads"],
    limitation: `the states are real but stretched: each answer is delayed ${LATENCY_MS} ms by Network.emulateNetworkConditions, so this shows the order of states, not how long a person sees them; a state shorter than one DOM mutation is not recorded; the 03 header CTA's reason shares the words and is not compared separately; the snapshot-refused branch is not driven`,
  });
  await context.close();
});

test("QE-P30e-draft-read-failed: a draft read that fails keeps its own state on 02 and 03, typed as the server's side", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const extra: ReturnType<typeof observe>[] = [];
  const assertions: string[] = [];

  /* This session's own draft failed in the browser: the `?*` pattern also matches its `/previews` and `/revisions` reads, so three reads fail here. The server has no route that refuses them on this cell. */
  const mine = await firstSend(page, context, `QE-P30e ${NONCE}: my draft, its read failing.`, "write", true);
  const { draftId } = await draftOf(context, mine, "failing");
  for (const [screen, path] of [["03", "refine"], ["02", "write"]] as const) {
    const failing = await context.newPage();
    extra.push(observe(failing));
    const cdp = await failing.context().newCDPSession(failing);
    await block(cdp, [`*/ai-native/drafts/${draftId}`, `*/ai-native/drafts/${draftId}?*`]);
    await failing.goto(`${ROOT}/${path}/${mine}`);
    const review = failing.getByRole("group", { name: "Editor toolbar" }).getByRole("button", { name: "Review changes", exact: true });
    await expect(review).toBeDisabled({ timeout: 60_000 });
    const reason = failing.locator(`[id='${await review.getAttribute("aria-describedby")}']`);
    const line = async () => ((await reason.textContent()) ?? "").trim();
    await expect.poll(async () => { const text = await line(); return !text.includes(SESSION_WAIT) && !text.includes(DRAFT_READING); }, { timeout: 60_000 }).toBe(true);
    const text = await line();
    expect(text, `${screen} a failed read is not "no source"`).not.toContain(NO_SOURCE);
    await expect(reason, `${screen} a failed read is the far side's, nothing the person can resolve`).toHaveAttribute("data-reason-kind", "UPSTREAM");
    expect((await getJson(context, `${API}/sessions/${mine}/snapshot`)).axes.draft.draft_id, "the server still names the draft").toBe(draftId);
    assertions.push(`${screen}, GET drafts/{id} failed in the browser (labelled fault, no answer made up): Review changes "${text}" kind UPSTREAM; GET snapshot still names ${draftId}`);
    await failing.close();
  }

  writeReceipt({
    test_id: "QE-P30e-draft-read-failed", mapped_requirement_ids: [], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: [...network.entries, ...extra.flatMap((more) => more.entries)],
    persistence_assertion_refs: [`GET sessions/{id}/snapshot of ${mine} names the draft whose read failed`],
    expected_source_refs: ["GET sessions/{id}/snapshot"],
    limitation: "The failing reads are Network.setBlockedURLs, a labelled browser-side fault, not a server answer, and the pattern takes the draft read with its `/previews` and `/revisions` reads: `every request reaches the BFF` does not hold for those three. A server refusal of a draft read on these screens (NOT_PERMITTED, a 503) is unit only: no screen names a draft this person cannot read, and DX-P30E-2 refused writing one into history",
  });
  await context.close();
});

test("QE-P30e-resume-states: a Resume row reads reading, refused and none in its own words, and reads only the newest rows", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const setup = await context.newPage();
  const network = observe(setup);
  const extra: ReturnType<typeof observe>[] = [];
  const assertions: string[] = [];
  const h = await headers(context);
  const create = async (data: Record<string, unknown>) => {
    const made = await context.request.post(`${API}/sessions`, { headers: h, data: { mode: "ASK", idempotency_key: `p30e-w-row-${NONCE}-${Math.random().toString(36).slice(2)}`, ...data } });
    expect(made.status(), await made.text()).toBeLessThan(300);
    return (await made.json()).session.session_id as string;
  };

  /* Enough rows that the bound shows; the three under test are the newest. */
  const pageRead = await getJson(context, `${API}/sessions`);
  for (let index = pageRead.items.length; index < 12; index += 1) await create({ title: `QE-P30e ${NONCE} row ${index}` });
  const alpha = (await getJson(context, `${API}/authoring/sources`)).registered.entries[0].alpha_id as string;
  const pinnedRow = await create({});
  const snapshot = await getJson(context, `${API}/sessions/${pinnedRow}/snapshot`);
  const pin = await context.request.patch(`${API}/sessions/${pinnedRow}/context`, { headers: h, data: { expected_revision: snapshot.context.revision, pin: [{ ref_kind: "ALPHA", ref: alpha }] } });
  expect(pin.status(), await pin.text()).toBeLessThan(300);
  const untitled = await create({});
  const listed = await getJson(context, `${API}/sessions`);
  const ids = listed.items.map((item: { session_id: string }) => item.session_id) as string[];
  expect(ids.slice(0, 10), "both rows are among the read rows").toEqual(expect.arrayContaining([pinnedRow, untitled]));
  expect(ids.length).toBeGreaterThan(10);
  assertions.push(`setup (API, not under test): ${ids.length} rows on the page; ${pinnedRow} untitled with ALPHA ${alpha} pinned, ${untitled} untitled with nothing`);
  await setup.close();

  /* Reading: the answers delayed, the row's states recorded. */
  const slow = await context.newPage();
  extra.push(observe(slow));
  const rowCell = `[data-resume] tr[data-session='${pinnedRow}']`;
  await record(slow, rowCell);
  /* The module's chunks load first, undelayed: only the session reads are stretched. */
  await slow.goto(`${ROOT}/start`);
  await expect(slow.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
  await delay(slow, LATENCY_MS);
  await slow.getByRole("link", { name: "Loop Map" }).first().click();
  const row = slow.locator(rowCell);
  await expect(row.locator("[data-resume-name]")).toHaveText(`alpha ${alpha}`, { timeout: 60_000 });
  await expect(row.locator("[data-resume-row='analysis']")).toContainText("none", { timeout: 60_000 });
  const states = (await seenOf(slow)).map((item) => item.state);
  expect(states.some((text) => text.includes("reading draft, plan and analyses…")), "the row says it is reading").toBe(true);
  expect(states.some((text) => text.includes("reading the session…")), "the name cell waits").toBe(true);
  expect(states.filter((text) => text.includes("untitled")), "a pinned session never reads untitled on the way").toEqual([]);
  const order = states.findIndex((text) => text.includes(`alpha ${alpha}`));
  expect(states.findIndex((text) => text.includes("reading the session…"))).toBeLessThan(order);
  assertions.push(`reading (answers delayed ${LATENCY_MS} ms): ${pinnedRow} reads "reading draft, plan and analyses…" and "reading the session…", then "alpha ${alpha}"; ${states.length} recorded states, none says untitled`);
  await slow.close();

  /* None, and what the rows cost. */
  const page = await context.newPage();
  extra.push(observe(page));
  const reads: { kind: string; session: string }[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (request.method() !== "GET") return;
    const match = /\/sessions\/(ses_[a-z2-7]{20})\/snapshot$/.exec(url.pathname);
    if (match) reads.push({ kind: "snapshot", session: match[1]! });
    if (url.pathname === `${API}/analyses`) reads.push({ kind: "analyses", session: url.searchParams.get("session_id") ?? "" });
  });
  await page.goto(ROOT);
  await expect(page.locator("[data-screen='00 Loop Map']")).toBeVisible({ timeout: 60_000 });
  const emptyRow = page.locator(`[data-resume] tr[data-session='${untitled}']`);
  await expect(emptyRow.locator("[data-resume-row='analysis']")).toContainText("no analysis in this session", { timeout: 60_000 });
  expect((await getJson(context, `${API}/analyses?session_id=${untitled}`)).items).toEqual([]);
  await expect(emptyRow.locator("[data-resume-name]")).toHaveText("untitled · no title set");
  const shown = await page.locator("[data-resume] tr[data-session]").count();
  await expect(page.locator("[data-resume] [data-resume-unread]")).toHaveCount(shown - 10, { timeout: 30_000 });
  await expect(page.locator("[data-resume] [data-resume-unread]").first()).toHaveText("draft, plan and analyses not read here · open the session");
  await page.waitForTimeout(3_000);
  const readSessions = new Set(reads.map((item) => item.session));
  expect(readSessions.size, "only the newest rows are read").toBeLessThanOrEqual(10);
  expect(reads.length, `reads on one open: ${reads.length}`).toBeLessThanOrEqual(20);
  assertions.push(`none: "analysis none · no analysis in this session" = GET analyses empty; an untitled session with nothing reads "untitled · no title set"; ${shown} rows, ${shown - 10} say "not read here"; one open of 00 made ${reads.filter((item) => item.kind === "snapshot").length} snapshot and ${reads.filter((item) => item.kind === "analyses").length} analyses reads across ${readSessions.size} sessions`);
  await page.close();

  /* Refused: the list read fails in the browser; the row keeps its snapshot rows and never says none. The server's refusal, with the analysis flag off, is qe-p30e-analysis-off. */
  const failing = await context.newPage();
  extra.push(observe(failing));
  const cdp = await failing.context().newCDPSession(failing);
  await block(cdp, [`*${API}/analyses?*`]);
  await failing.goto(ROOT);
  const failedRow = failing.locator(`[data-resume] tr[data-session='${pinnedRow}'] [data-resume-row='analysis']`);
  await expect(failedRow).toContainText("not read", { timeout: 60_000 });
  await expect(failedRow).not.toContainText("none");
  await expect(failing.locator(`[data-resume] tr[data-session='${pinnedRow}'] [data-resume-name]`)).toHaveText(`alpha ${alpha}`);
  assertions.push(`refused (GET analyses failed in the browser, labelled fault, no answer made up): "${((await failedRow.textContent()) ?? "").replace(/\s+/g, " ").trim()}"; the row keeps "alpha ${alpha}" from its snapshot`);
  await block(cdp, [`*/sessions/${pinnedRow}/snapshot*`]);
  await failing.reload();
  const refusedRow = failing.locator(`[data-resume] tr[data-session='${pinnedRow}']`);
  await expect(refusedRow.locator("[data-resume-unread]")).toContainText("draft, plan and analyses not read ·", { timeout: 60_000 });
  await expect(refusedRow.locator("[data-resume-name]")).toContainText("untitled");
  assertions.push(`snapshot read failed the same way: "${((await refusedRow.locator("[data-resume-unread]").textContent()) ?? "").trim()}"; the row stays, its list facts stay`);
  await failing.close();

  writeReceipt({
    test_id: "QE-P30e-resume-states", mapped_requirement_ids: ["QF-00-05"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: [...network.entries, ...extra.flatMap((more) => more.entries)],
    persistence_assertion_refs: ["each state read on a new document", `GET analyses?session_id=${untitled}`],
    expected_source_refs: ["GET sessions", "GET analyses?session_id=", "GET sessions/{id}/snapshot"],
    limitation: `refused is a browser-side failure of one request (Network.setBlockedURLs), not a server refusal: \`every request reaches the BFF\` does not hold for it; the server's own refusal of the analyses list is QE-P30e-analysis-off, and a server refusal of the snapshot read is unit only. Reading is stretched by ${LATENCY_MS} ms. The read count is one open on a settled list; the re-read on a newer revision and its first-paint \`reading\` flicker (DX-P30A-5) are not measured`,
  });
  await context.close();
});
