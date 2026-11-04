/**
 * QF-SH-31 · unknown session neutral panel on the cell (A2 §16; CA-23).
 *
 * The person opens a session URL whose id is well formed but exists nowhere
 * (`ses_` + 20 random base32 characters) on 01, 05 and 06, and a real session
 * of another person (the researcher's own session, opened by the outsider,
 * who is not a member of that workspace). Each shows the same neutral panel
 * (`AI Native session` + `Back to the Loop Map`), never the id's owner, title
 * or content; every read the page makes on that id is refused (4xx) and the
 * page sends no write at all. Lane BROWSER_DOMAIN_REAL (negative).
 *
 * Setup through the API (not under test): none; the researcher's session id
 * is read from the researcher's own session list.
 */
import { randomInt } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { ROOT, observe, signedIn, writeReceipt, type NetworkLog } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";

function randomSessionId(): string {
  return `ses_${Array.from({ length: 20 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("")}`;
}

test.setTimeout(15 * 60_000);

/** Opens one route and returns the neutral panel's words plus the requests that named the id. */
async function openNeutral(page: Page, network: NetworkLog, path: string, id: string) {
  const mark = network.entries.length;
  await page.goto(path);
  const back = page.getByRole("link", { name: "Back to the Loop Map" });
  await expect(back).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("AI Native session", { exact: true }).first()).toBeVisible();
  await page.waitForTimeout(2_000);
  const panel = ((await back.locator("xpath=ancestor::div[contains(@class,'an-map')][1]").textContent()) ?? "").replace(/\s+/g, " ").trim();
  const touched = network.entries.slice(mark).filter((entry) => entry.path.includes(id));
  return { panel, touched, writes: network.entries.slice(mark).filter((entry) => entry.method !== "GET" && entry.path.startsWith(API)) };
}

test("QF-SH-31: an unknown or foreign session id shows one neutral panel; every read on it is refused and nothing is written", async ({ browser }) => {
  const assertions: string[] = [];
  const unknown = randomSessionId();

  /* The researcher's own session id (a real session the outsider must not tell apart from a missing one). */
  const researcher = await signedIn(browser, "cell-researcher");
  const own = await (await researcher.request.get(`${API}/sessions?limit=1`)).json();
  const foreign = (own.items as { session_id: string; title: string | null }[])[0]?.session_id;
  expect(foreign, "the researcher has a session (earlier passes leave several)").toBeTruthy();
  const foreignVisible = (await researcher.request.get(`${API}/sessions/${foreign}/snapshot`)).status();
  expect(foreignVisible).toBe(200);
  await researcher.close();

  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const panels: string[] = [];
  for (const route of ["s", "read-results", "next"]) {
    const seen = await openNeutral(page, network, `${ROOT}/${route}/${unknown}`, unknown);
    expect(seen.writes).toEqual([]);
    expect(seen.touched.length).toBeGreaterThan(0);
    for (const entry of seen.touched) expect(entry.status, `${entry.method} ${entry.path}`).toBeGreaterThanOrEqual(400);
    expect(seen.panel).not.toContain("TEST_ADAPTER");
    panels.push(seen.panel);
    assertions.push(`ADMIN opens /${route}/${unknown} (well formed, exists nowhere): neutral panel "${seen.panel.slice(0, 120)}"; ${seen.touched.length} reads named the id, all refused (${[...new Set(seen.touched.map((e) => `${e.method} ${e.path.replace(unknown, "{id}")} ${e.status}`))].join(", ")}); no write`);
  }
  expect(new Set(panels.map((text) => text.replace(unknown, "{id}"))).size).toBe(1);

  /* A real session of another workspace, opened by a non-member: the same words, nothing of the owner's. */
  const outsider = await signedIn(browser, "cell-outsider");
  const outsiderPage = await outsider.newPage();
  const outsiderNetwork = observe(outsiderPage);
  const theirs = await openNeutral(outsiderPage, outsiderNetwork, `${ROOT}/s/${foreign}`, foreign!);
  expect(theirs.writes).toEqual([]);
  for (const entry of theirs.touched) expect(entry.status, `${entry.method} ${entry.path}`).toBeGreaterThanOrEqual(400);
  expect(theirs.panel.replace(foreign!, "{id}")).toBe(panels[0]!.replace(unknown, "{id}"));
  const direct = await outsider.request.get(`${API}/sessions/${foreign}/snapshot`);
  const directBody = await direct.text();
  expect(direct.status()).toBe(404);
  expect(directBody).not.toContain(foreign!);
  const missing = await outsider.request.get(`${API}/sessions/${unknown}/snapshot`);
  const missingBody = await missing.json().catch(() => ({}));
  expect(missing.status()).toBe(404);
  expect((JSON.parse(directBody) as { error?: { code?: string } }).error?.code).toBe((missingBody as { error?: { code?: string } }).error?.code);
  assertions.push(`OUTSIDER opens the researcher's real session /s/${foreign} (readable by its owner: 200): the same neutral panel as the unknown id, ${theirs.touched.length} reads refused, no write; GET snapshot of it 404 ${(JSON.parse(directBody) as { error?: { code?: string } }).error?.code} = the unknown id's 404 code, the id not echoed`);

  /* Back to the Loop Map from the panel works and creates nothing. */
  const mark = network.entries.length;
  await page.goto(`${ROOT}/s/${unknown}`);
  await page.getByRole("link", { name: "Back to the Loop Map" }).click();
  await expect(page.locator("[data-screen='00 Loop Map']")).toBeVisible({ timeout: 60_000 });
  expect(network.entries.slice(mark).filter((entry) => entry.method !== "GET" && entry.path.startsWith(API))).toEqual([]);
  await page.reload();
  await expect(page.locator("[data-screen='00 Loop Map']")).toBeVisible({ timeout: 60_000 });
  const stillMissing = await context.request.get(`${API}/sessions/${unknown}/snapshot`);
  expect(stillMissing.status()).toBe(404);
  assertions.push(`Back to the Loop Map → 00, no write; after page.reload() the unknown id is still 404 (nothing was created by opening it)`);
  network.entries.push(...outsiderNetwork.entries);

  writeReceipt({ test_id: "QF-W4-unknown-session-neutral",
    actors: ["cell-admin", "cell-outsider", "cell-researcher"], actor_roles: ["ADMIN", "USER", "USER"], provider_mode: "TEST_ADAPTER",
    mapped_requirement_ids: ["QF-SH-31"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["after page.reload() and a direct GET the unknown id is still 404: opening it wrote nothing", "the researcher's session is read 200 by its owner before the outsider's pass (it exists)"],
    expected_source_refs: ["GET /ai-native/sessions/{id}/snapshot (404 for the unknown id, 404 with the same code for a non-member, 200 for the owner)", "the pages' network logs (every read naming the id ≥ 400, no write)"],
    limitation: "the flag-off half of QF-SH-31 (404 AI_NATIVE_NOT_ENABLED on every route) is QE-J12; the researcher's session id is read through the researcher's own list (setup)" });
  await outsider.close();
  await context.close();
});
