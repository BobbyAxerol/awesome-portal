/**
 * F47 · the Library dialog's `Next page` on more registered versions than one page (S12-P30D). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER.
 *
 * The server's page is 200 versions (`LIMIT 201` in research `listImportedAlphaVersions`; the route takes no limit). The dialog lists one row per alpha, in the server's order. The spec reads
 * page 1 and page 2 from GET authoring/sources itself, opens the dialog, compares rows and the count line, clicks `Next page` once, checks that the click sent the server's cursor, and compares
 * again. A row that exists on page 2 only must be there after the click and not before.
 *
 * Ids in lower-case d: the attempt prefix of `cell.ts` and `receipt-reporter.ts` then keeps each test apart.
 *
 * Setup through the API (not under test): one new alpha per version until the workspace holds more than a page, each through the four routes of `registerVersion` in `qe-p19d-*`. Cell-outsider's
 * personal workspace takes them: no other spec reads a source list there, while cell-admin's list is the first page of every composer on the cell. The top-up is resumable: it counts what the server
 * lists and registers the difference, so a second run starts where the first stopped. `P30D_SETUP_MAX` caps one run's registrations, `P30D_SETUP_PARALLEL` sets how many go at once.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page, type Request, type Response } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const DIALOG = "Indicators, helpers and alphas";
/** The server's page (research `listImportedAlphaVersions`). */
const PAGE = 200;
/** Two versions past the page: the second page is short, so the control goes away after one click. */
/* A rerun on the same volumes sets P30D_TARGET above what the first run left, so the burst is driven again; it stays under two pages. */
const TARGET = Number(process.env.P30D_TARGET ?? PAGE + 2);
const MINUTES = 47;

test.setTimeout((MINUTES + 3) * 60_000);

type Entry = { alpha_id: string; alpha_version_id: string };
type Registered = { availability: string; entries: Entry[]; total: number | null; next_cursor: string | null; absence: unknown };

const sourceBytes = (version: string, tag: string) => unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${version}"`).replace('"""Minimal valid imported alpha', `"""QE-P30D ${tag} · minimal valid imported alpha`);
const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });
const distinct = (entries: Entry[]) => [...new Set(entries.map((entry) => entry.alpha_id))];
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function postJson(context: BrowserContext, path: string, data: unknown): Promise<any> {
  const response = await context.request.post(`${API}${path}`, { headers: await headers(context), data });
  expect(response.status(), `${path}: ${(await response.text()).slice(0, 400)}`).toBeLessThan(300);
  return response.json();
}

const registeredPage = async (context: BrowserContext, cursor: string | null = null) =>
  (await getJson<{ registered: Registered }>(context, `${API}/authoring/sources${cursor ? `?registered_cursor=${encodeURIComponent(cursor)}` : ""}`)).registered;

/** One registered version of a new alpha; the four setup routes, each timed. */
async function registerOne(context: BrowserContext, sessionId: string, index: number, spent: Record<string, number[]>): Promise<void> {
  const tag = `${NONCE}-${index}`;
  const timed = async (step: string, path: string, data: unknown) => {
    const at = Date.now();
    const body = await postJson(context, path, data);
    (spent[step] ??= []).push(Date.now() - at);
    return body;
  };
  const made = await timed("draft", "/drafts", { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p30d-draft-${tag}` });
  const saved = await timed("save", `/drafts/${made.draft_id}/revisions`, { expected_head_revision_id: made.head.revision_id, source_text: sourceBytes(`1.30.${index}`, tag), idempotency_key: `p30d-save-${tag}` });
  const validation = await timed("check", "/authoring/validations", { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `p30d-check-${tag}` });
  expect(validation.outcome, JSON.stringify(validation).slice(0, 300)).toBe("PASS");
  await timed("register", "/authoring/registrations", { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: `qe-p30d-lib-${tag}`, idempotency_key: `p30d-reg-${tag}` });
}

async function newSession(page: Page): Promise<string> {
  await page.goto(`${ROOT}/start`);
  const send = page.getByRole("button", { name: "Send", exact: true });
  await expect(send).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P30D ${NONCE}: more versions than one page.`);
  await send.click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  return /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
}

test("QE-P30d-library-next-page: more registered versions than one page; Next page sends the server's cursor once, rows and the count line equal GET authoring/sources page by page", async ({ browser }) => {
  const started = Date.now();
  const context = await signedIn(browser, "cell-outsider");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const sessionId = await newSession(page);

  /* Setup: top up to more than a page, resumable. */
  const before = await registeredPage(context);
  expect(before.availability, JSON.stringify(before.absence)).toBe("AVAILABLE");
  const startTotal = before.total!;
  const spent: Record<string, number[]> = {};
  const parallel = Number(process.env.P30D_SETUP_PARALLEL ?? 4);
  const need = Math.min(Math.max(0, TARGET - startTotal), Number(process.env.P30D_SETUP_MAX ?? Number.MAX_SAFE_INTEGER));
  const deadline = started + MINUTES * 60_000;
  let next = 0;
  const setupAt = Date.now();
  /* F72: the page stays open on the session while the versions are made, so every write is an event on its stream. */
  const snapshotPath = `${API}/sessions/${sessionId}/snapshot`;
  const snapshotReads = { answered: 0, aborted: 0 };
  /* F73: 01's analyses list follows each revision the same way. */
  const listPath = `${API}/analyses`;
  const listReads = { answered: 0, aborted: 0 };
  let lastSnapshotEtag: string | null = null;
  let lastSnapshotUrl = snapshotPath;
  /* Chromium reports every fetch answered 304 as failed with net::ERR_ABORTED (F75): a read with an answer was not aborted. */
  const withAnswer = new WeakSet<Request>();
  const answered = (response: Response) => {
    withAnswer.add(response.request());
    if (![200, 304].includes(response.status())) return;
    const path = new URL(response.url()).pathname;
    if (path === snapshotPath) {
      snapshotReads.answered += 1;
      lastSnapshotEtag = response.headers().etag ?? lastSnapshotEtag;
      lastSnapshotUrl = response.url();
    } else if (path === listPath && response.request().method() === "GET") listReads.answered += 1;
  };
  const aborted = (request: Request) => {
    if (withAnswer.has(request)) return;
    const path = new URL(request.url()).pathname;
    if (path === snapshotPath) snapshotReads.aborted += 1;
    else if (path === listPath && request.method() === "GET") listReads.aborted += 1;
  };
  page.on("response", answered);
  page.on("requestfailed", aborted);
  await Promise.all(Array.from({ length: Math.min(parallel, need) }, async () => {
    while (next < need && Date.now() < deadline) {
      next += 1;
      await registerOne(context, sessionId, startTotal + next, spent);
    }
  }));
  const setupSeconds = Math.round((Date.now() - setupAt) / 1000);
  const cost = Object.entries(spent).map(([step, values]) => `${step} median ${median(values)} ms max ${Math.max(...values)} ms`).join(" · ");
  const made = spent.register?.length ?? 0;
  assertions.push(`setup (API, not under test): ${startTotal} versions listed at the start, ${made} registered in ${setupSeconds} s at ${parallel} at once${made > 0 ? ` (${(setupSeconds / made).toFixed(2)} s per version; ${cost})` : ""}`);
  console.log(assertions[0]);
  if (made >= 50) {
    expect(snapshotReads.aborted, "a stream event never replaces the snapshot read in flight").toBeLessThanOrEqual(1);
    expect(snapshotReads.answered, "the screen follows the burst: an answer at least every 2 s").toBeGreaterThanOrEqual(Math.floor(setupSeconds / 2));
    expect(listReads.aborted, "a revision never replaces the analyses list read in flight").toBeLessThanOrEqual(1);
    /* The last event of the burst: with the stream quiet, the page's newest snapshot answer is the server's head for that same read (the ETag carries the view). */
    await expect.poll(async () => (await context.request.get(lastSnapshotUrl)).headers().etag === lastSnapshotEtag, { timeout: 20_000, message: "the page's last snapshot read carries the last event" }).toBe(true);
    assertions.push(`while those ${made} writes reached the open page as events: ${snapshotReads.answered} snapshot reads answered, ${snapshotReads.aborted} aborted (F72: 809 aborted and none answered before the fix); ${listReads.answered} analyses list reads answered, ${listReads.aborted} aborted (F73 read 154 aborted on a203d826, and those were answered 304s, F75); after the burst the page's newest snapshot answer carries the server's ETag, so the last event was read`);
  } else assertions.push(`the burst was not driven: only ${made} versions were needed, so F72 and F73 are not read in this receipt`);
  page.off("response", answered);
  page.off("requestfailed", aborted);

  /* The server's pages, read before the dialog. */
  const first = await registeredPage(context);
  expect(first.total, `the workspace holds more than a page (${assertions[0]})`).toBeGreaterThan(PAGE);
  expect(first.entries).toHaveLength(PAGE);
  expect(first.next_cursor).not.toBeNull();
  const second = await registeredPage(context, first.next_cursor);
  expect(second.availability).toBe("AVAILABLE");
  expect(first.entries.length + second.entries.length, "two pages hold every version: TARGET is under two pages").toBe(first.total);
  const firstRows = distinct(first.entries);
  const bothRows = distinct([...first.entries, ...second.entries]);
  const onlySecond = bothRows.filter((alpha) => !firstRows.includes(alpha));
  expect(onlySecond.length, "an alpha only page 2 lists").toBeGreaterThan(0);
  assertions.push(`GET authoring/sources: page 1 ${first.entries.length} versions, ${firstRows.length} alphas, total ${first.total}; page 2 at the server's cursor ${second.entries.length} versions, next_cursor ${second.next_cursor}; ${onlySecond.length} alpha(s) on page 2 only`);

  /* Page 1 in the dialog. A cursor is signed and stamped per read (`KeysetCursorCodec`), so the page's cursor is the one its own read answered, not the spec's. */
  const pageCursors = new Set<string>();
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.pathname !== `${API}/authoring/sources` || url.searchParams.has("registered_cursor") || response.status() !== 200) return;
    void response.json().then((body: { registered: Registered }) => {
      if (body.registered.next_cursor) pageCursors.add(body.registered.next_cursor);
    }, () => undefined);
  });
  await page.goto(`${ROOT}/s/${sessionId}`);
  await page.getByRole("button", { name: "Alphas", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: DIALOG });
  await expect(dialog).toBeVisible();
  const rows = dialog.locator("[data-library-alpha]");
  const shown = () => rows.evaluateAll((elements) => elements.map((element) => element.getAttribute("data-library-alpha")));
  const section = dialog.locator("[data-library-registered]");
  await expect(rows).toHaveCount(firstRows.length, { timeout: 60_000 });
  expect(await shown(), "page 1 rows in the server's order").toEqual(firstRows);
  await expect(section).toContainText(`first page · ${PAGE} of ${first.total} registered versions`);
  await expect(dialog.locator(`[data-library-alpha='${onlySecond[0]}']`)).toHaveCount(0);
  const nextPage = section.getByRole("button", { name: "Next page", exact: true });
  await expect(nextPage).toBeEnabled();
  await expect.poll(() => pageCursors.size, { timeout: 10_000 }).toBeGreaterThan(0);
  assertions.push(`dialog before the click: ${firstRows.length} rows equal page 1 in the server's order; reads "first page · ${PAGE} of ${first.total} registered versions"; ${onlySecond[0]} is not there`);

  /* One click, one read at the server's cursor. */
  const pageReads = () => network.entries.filter((entry) => entry.method === "GET" && entry.path === `${API}/authoring/sources`);
  const readsBefore = pageReads().length;
  const read = page.waitForRequest((request) => new URL(request.url()).pathname === `${API}/authoring/sources` && new URL(request.url()).searchParams.has("registered_cursor"), { timeout: 30_000 });
  await nextPage.click();
  const sentCursor = new URL((await read).url()).searchParams.get("registered_cursor");
  expect([...pageCursors], "the click sends the cursor the server issued to this page").toContain(sentCursor);
  await expect(rows).toHaveCount(bothRows.length, { timeout: 60_000 });
  expect(await shown(), "both pages' rows in the server's order").toEqual(bothRows);
  await expect(section).toContainText(`2 pages · ${first.total} of ${first.total} registered versions`);
  await expect(dialog.locator(`[data-library-alpha='${onlySecond[0]}']`)).toHaveCount(1);
  await expect(nextPage, "no further cursor, no control").toHaveCount(0);
  await expect(dialog.locator("[data-library-page-refusal]")).toHaveCount(0);
  await expect.poll(() => pageReads().length - readsBefore, { timeout: 10_000 }).toBe(1);
  assertions.push(`Next page clicked once → one GET authoring/sources with registered_cursor equal to the next_cursor the page's own read answered; ${bothRows.length} rows equal page 1 then page 2 in the server's order; reads "2 pages · ${first.total} of ${first.total} registered versions"; ${onlySecond[0]} is there; the control is gone (next_cursor null)`);

  /* A reopened dialog starts from the first page again: the pages are held by the open dialog, not stored. */
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Alphas", exact: true }).click();
  await expect(section).toContainText(`first page · ${PAGE} of ${first.total} registered versions`, { timeout: 30_000 });
  await expect(rows).toHaveCount(firstRows.length);
  await expect(nextPage).toBeEnabled();
  assertions.push("dialog closed and opened again: back to the first page and the Next page control");

  writeReceipt({
    test_id: "QE-P30d-library-next-page", mapped_requirement_ids: ["F47"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-outsider"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["rows and count compared with GET authoring/sources pages read by the spec, not with the page's own copy"],
    expected_source_refs: [`GET ${API}/authoring/sources`, `GET ${API}/authoring/sources?registered_cursor=<page 1 next_cursor>, read by the spec`, "the page's own GET authoring/sources answer (its next_cursor)"],
    limitation: "the workspace is cell-outsider's personal one, topped up through the API to two versions past the page, so one click reaches the end: a third page and a list that changes between clicks are unit tests only (s12P29e.test.tsx). A refused page is not provoked here. Pinning a row of page 2 is not clicked. Other users of `useRegisteredPages` are not this spec",
  });
  await context.close();
});
