/**
 * QF-00-10 · `Read again` on 00 Loop Map, the Sessions list and the Engine Atlas cell (A2 §9; S12-P20). Lane BROWSER_DOMAIN_REAL.
 *
 * The control exists only when the read failed, and on the cell neither read fails by itself. Labelled browser-side fault: the tab's own browser blocks one
 * URL (CDP `Network.setBlockedURLs`). The request never leaves the browser, no response is made up, nothing is stubbed and the server is not touched; while it
 * holds, the screen meets a plain failed read. Each `Read again` while the block holds sends a second read that fails again; once it is lifted, `Read again`
 * brings the server's answer, compared with a read of the same URL outside the tab.
 *
 * The list's coverage, on the same journey: a page with a next cursor answers PARTIAL, the last page COMPLETE, and the head of Resume reads the server's value for each.
 *
 * Setup through the API (not under test): sessions up to one page more than the list shows, when the admin has fewer (fresh volumes).
 */
import { expect, test, type BrowserContext, type CDPSession, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const ATLAS = "/api/v1/research/quantbt/atlas";
const NONCE = `${Date.now().toString(36)}`;
const SESSION_PAGE = 50;

test.setTimeout(10 * 60_000);

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

const pathOf = (url: string) => new URL(url).pathname;

/** Failed attempts of one read, as the browser reports them. */
function failures(page: Page, path: string) {
  const seen = { count: 0 };
  page.on("requestfailed", (request) => { if (pathOf(request.url()) === path && request.method() === "GET") seen.count += 1; });
  return seen;
}

async function block(cdp: CDPSession, urls: string[]) {
  await cdp.send("Network.setBlockedURLs", { urls });
}

test("QE-P20A-read-again: a failed Sessions read and a failed Engine Atlas read each say so, offer Read again, and Read again reads the server's answer", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");

  /* More than one page, so the coverage of a page and of the last page can both be read. */
  const held = await getJson<{ items: unknown[]; next_cursor: string | null }>(context, `${API}/sessions?limit=${SESSION_PAGE}`);
  let made = 0;
  if (held.next_cursor === null) {
    for (let index = held.items.length; index <= SESSION_PAGE; index += 1) {
      const created = await context.request.post(`${API}/sessions`, { headers: { Origin: ORIGIN, "x-portal-csrf": await csrf(context) }, data: { title: `QE-P20A ${NONCE} ${index}`, mode: "ASK", idempotency_key: `p20a-again-${NONCE}-${index}` } });
      expect(created.status(), await created.text()).toBeLessThan(300);
      made += 1;
    }
  }
  assertions.push(`setup (API, not under test): ${made} sessions made so GET sessions has more than one page of ${SESSION_PAGE}`);

  /* Sessions. */
  const sessionFailures = failures(page, `${API}/sessions`);
  await block(cdp, [`*${API}/sessions?*`, `*${API}/sessions`]);
  await page.goto(ROOT);
  const map = page.locator("[data-screen='00 Loop Map']");
  await expect(map).toBeVisible({ timeout: 60_000 });
  const resume = page.locator("[data-resume]");
  const again = resume.getByRole("button", { name: "Read again", exact: true });
  await expect(again).toBeVisible({ timeout: 60_000 });
  await expect(resume).toContainText("Sessions");
  await expect(resume.locator("tr[data-session]")).toHaveCount(0);
  await expect(resume).not.toContainText("readable sessions");
  await expect(resume).not.toContainText("No research in this workspace yet");
  await expect(page.getByRole("link", { name: "Start a conversation" })).toBeVisible();
  expect(sessionFailures.count, "the failed read reached the browser").toBeGreaterThan(0);
  const failedText = ((await resume.textContent()) ?? "").replace(/\s+/g, " ").trim();
  assertions.push(`labelled browser-side fault (CDP Network.setBlockedURLs on GET sessions): Resume reads "${failedText.slice(0, 160)}"; no row, not the empty state, no count; Start a conversation stays`);

  const firstFailures = sessionFailures.count;
  await again.click();
  await expect.poll(() => sessionFailures.count, { timeout: 30_000 }).toBeGreaterThan(firstFailures);
  await expect(again).toBeVisible({ timeout: 30_000 });
  await expect(resume.locator("tr[data-session]")).toHaveCount(0);
  assertions.push(`Read again while the block holds: a new GET sessions failed (${firstFailures} → ${sessionFailures.count} failures), the notice stays, still no row`);

  await block(cdp, []);
  const answered = page.waitForResponse((r) => r.request().method() === "GET" && pathOf(r.url()) === `${API}/sessions`, { timeout: 60_000 });
  await again.click();
  const answer = await answered;
  expect(answer.status()).toBe(200);
  const body = (await answer.json()) as { items: { session_id: string }[]; coverage: string; next_cursor: string | null };
  expect(body.items.length, "the admin has sessions on the cell").toBeGreaterThan(0);
  expect(body.next_cursor, "more than one page").toBeTruthy();
  expect(body.coverage, "a page with a next cursor").toBe("PARTIAL");
  await expect(resume.locator("tr[data-session]")).toHaveCount(body.items.length, { timeout: 30_000 });
  await expect(again).toHaveCount(0);
  expect(await resume.locator("tr[data-session]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-session")))).toEqual(body.items.map((item) => item.session_id));
  const head = resume.locator(".an-card-head");
  await expect(head).toContainText("coverage PARTIAL");
  await expect(head).not.toContainText("COMPLETE");
  const outside = await getJson<{ items: { session_id: string }[] }>(context, `${API}/sessions`);
  expect(new Set(outside.items.map((item) => item.session_id)).has(body.items[0]!.session_id), "a read outside the tab holds the row the tab drew").toBe(true);
  assertions.push(`block lifted, Read again → GET sessions 200: ${body.items.length} rows in the server's order, next_cursor set, coverage ${body.coverage}, the head reads "coverage PARTIAL"; the notice is gone; a read outside the tab holds the first row ${body.items[0]!.session_id}`);

  /* To the last page: the server's coverage turns COMPLETE and the head reads it. */
  const pages: string[] = [`${body.items.length} rows ${body.coverage}`];
  let drawn = body.items.length;
  let last = body;
  while (last.next_cursor !== null) {
    await expect(head).toContainText("coverage PARTIAL");
    await expect(resume).toContainText("coverage PARTIAL · more sessions exist");
    const more = page.waitForResponse((r) => r.request().method() === "GET" && pathOf(r.url()) === `${API}/sessions` && new URL(r.url()).searchParams.has("cursor"), { timeout: 60_000 });
    await resume.getByRole("button", { name: "Show more" }).click();
    const moreAnswer = await more;
    expect(moreAnswer.status()).toBe(200);
    last = (await moreAnswer.json()) as typeof body;
    expect(last.coverage, "coverage follows next_cursor").toBe(last.next_cursor === null ? "COMPLETE" : "PARTIAL");
    drawn += last.items.length;
    pages.push(`${last.items.length} rows ${last.coverage}`);
    await expect(resume.locator("tr[data-session]")).toHaveCount(drawn, { timeout: 30_000 });
  }
  expect(pages.length, "at least two pages").toBeGreaterThan(1);
  await expect(head).toContainText("coverage COMPLETE", { timeout: 30_000 });
  await expect(head).not.toContainText("PARTIAL");
  await expect(resume).not.toContainText("more sessions exist");
  await expect(resume.getByRole("button", { name: "Show more" })).toHaveCount(0);
  assertions.push(`Show more to the last page: ${pages.join(" · ")}: coverage PARTIAL while next_cursor is set, COMPLETE on the last page; the head read the server's value for each, ending "coverage COMPLETE", no "more sessions exist"`);

  await page.reload();
  await expect(map).toBeVisible({ timeout: 60_000 });
  await expect(resume.locator("tr[data-session]").first()).toBeVisible({ timeout: 60_000 });
  await expect(again).toHaveCount(0);
  await expect(head).toContainText("coverage PARTIAL", { timeout: 30_000 });
  assertions.push("page.reload(): the first page reads from the server again, head coverage PARTIAL, no notice");

  /* Engine Atlas. */
  const atlasFailures = failures(page, ATLAS);
  await block(cdp, [`*${ATLAS}*`]);
  await page.getByRole("button", { name: "Explore capabilities" }).click();
  const card = page.locator("[data-capability]");
  const atlasAgain = card.getByRole("button", { name: "Read again", exact: true });
  await expect(atlasAgain).toBeVisible({ timeout: 60_000 });
  await expect(card).toContainText("Engine Atlas");
  expect(atlasFailures.count, "the failed read reached the browser").toBeGreaterThan(0);
  const atlasCell = card.locator(".an-capability-cell").first();
  const failedAtlas = ((await atlasCell.textContent()) ?? "").replace(/\s+/g, " ").trim();
  await expect(atlasCell).not.toContainText("manifest");
  assertions.push(`labelled browser-side fault on GET atlas: Explore capabilities › Engine has reads "${failedAtlas.slice(0, 160)}"; no release, no manifest`);

  const firstAtlas = atlasFailures.count;
  await atlasAgain.click();
  await expect.poll(() => atlasFailures.count, { timeout: 30_000 }).toBeGreaterThan(firstAtlas);
  await expect(atlasAgain).toBeVisible({ timeout: 30_000 });
  assertions.push(`Read again while the block holds: a new GET atlas failed (${firstAtlas} → ${atlasFailures.count}), the notice stays`);

  await block(cdp, []);
  const atlasRead = page.waitForResponse((r) => pathOf(r.url()) === ATLAS, { timeout: 60_000 });
  await atlasAgain.click();
  const atlasAnswer = await atlasRead;
  expect(atlasAnswer.status()).toBe(200);
  const atlas = (await atlasAnswer.json()) as { atlas: { current_release: { release_id: string }; manifest_revision: string } };
  await expect(card).toContainText(atlas.atlas.current_release.release_id, { timeout: 30_000 });
  await expect(card).toContainText(`manifest ${atlas.atlas.manifest_revision}`);
  await expect(atlasAgain).toHaveCount(0);
  const atlasOutside = await getJson<typeof atlas>(context, ATLAS);
  expect(atlasOutside.atlas.current_release.release_id).toBe(atlas.atlas.current_release.release_id);
  assertions.push(`block lifted, Read again → GET atlas 200: release ${atlas.atlas.current_release.release_id}, manifest ${atlas.atlas.manifest_revision} drawn; the notice is gone; a read outside the tab answers the same release`);

  await page.reload();
  await expect(map).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Explore capabilities" }).click();
  await expect(card).toContainText(atlas.atlas.current_release.release_id, { timeout: 60_000 });
  await expect(atlasAgain).toHaveCount(0);
  assertions.push("page.reload(), Explore capabilities: the release reads from the server, no notice");

  const writes = network.entries.filter((entry) => entry.method !== "GET");
  expect(writes, "reads only").toEqual([]);
  assertions.push("the whole journey sent no write");

  writeReceipt({ test_id: "QE-P20A-read-again", mapped_requirement_ids: ["QF-00-10"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "OFF", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload() after each recovery: Resume rows and the Engine Atlas release read from the server"],
    expected_source_refs: ["GET /ai-native/sessions (the answer the page drew, each cursor page's coverage and next_cursor, and a read outside the tab)", "GET /research/quantbt/atlas (the answer the page drew, and a read outside the tab)"],
    limitation: "the failure is a labelled browser-side fault: the tab's browser blocks the URL through CDP (no response made up, the server is not touched); a real 5xx of these reads is not driven, the 503 case is unit-tested (s12P4a01.test.tsx QF-00-10)" });
  await context.close();
});
