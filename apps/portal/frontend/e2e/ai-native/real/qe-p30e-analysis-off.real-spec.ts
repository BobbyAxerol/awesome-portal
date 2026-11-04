/**
 * The server's own refusal of the analyses list (S12-P30E, DX-P30E-2). Lane BROWSER_DOMAIN_REAL. It runs only in its closing slot, with `FEATURE_AI_NATIVE_ANALYSIS=false` on the cell (`cell.sh flag`,
 * then `cell.sh up`): the first assertion fails with the flag on.
 *
 *   QE-P30e-analysis-off  00: a Resume row says `not read` from the list's summary (A3 §9.3: analyses NOT_READ NOT_ENABLED), never `none`. 01: draws no analyses block, since none can exist
 */
import { expect, test, type BrowserContext } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(5 * 60_000);

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

test("QE-P30e-analysis-off: with the analysis flag off a Resume row says not read in the server's words and 01 draws no analyses", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const title = `QE-P30e ${NONCE} analysis off`;
  const made = await context.request.post(`${API}/sessions`, { headers: await headers(context), data: { title, mode: "ASK", idempotency_key: `p30e-off-${NONCE}` } });
  expect(made.status(), await made.text()).toBeLessThan(300);
  const sessionId = (await made.json()).session.session_id as string;
  const refused = await context.request.get(`${API}/analyses?session_id=${sessionId}`);
  const body = await refused.text();
  expect(refused.status(), `the flag must be off for this spec: ${body}`).toBe(404);
  expect(JSON.parse(body).code ?? JSON.parse(body).error?.code).toBe("AI_NATIVE_ANALYSIS_NOT_ENABLED");
  assertions.push(`setup (API, not under test): session ${sessionId}; GET analyses?session_id= answers ${refused.status()} AI_NATIVE_ANALYSIS_NOT_ENABLED, a server answer with no fault`);

  await page.goto(ROOT);
  await expect(page.locator("[data-screen='00 Loop Map']")).toBeVisible({ timeout: 60_000 });
  const row = page.locator(`[data-resume] tr[data-session='${sessionId}']`);
  const analysis = row.locator("[data-resume-row='analysis']");
  await expect(analysis).toContainText("not read", { timeout: 60_000 });
  await expect(analysis).not.toContainText("none");
  await expect(row.locator("[data-resume-name]")).toHaveText(title);
  const words = ((await analysis.textContent()) ?? "").replace(/\s+/g, " ").trim();
  assertions.push(`00: the row reads "${words}", never none; its name stays "${title}"`);

  await page.goto(`${ROOT}/s/${sessionId}`);
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => network.entries.some((entry) => entry.method === "GET" && entry.path === `${API}/analyses` && entry.status === 404), { timeout: 30_000 }).toBe(true);
  await expect(page.locator("[data-session-analyses]")).toHaveCount(0);
  assertions.push("01: the page's own GET analyses answered 404; no analyses block is drawn, since none can exist");

  writeReceipt({
    test_id: "QE-P30e-analysis-off", mapped_requirement_ids: ["QF-00-05"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: [`GET analyses?session_id=${sessionId}: 404 AI_NATIVE_ANALYSIS_NOT_ENABLED`],
    expected_source_refs: ["GET analyses?session_id=", "GET sessions (summary)"],
    limitation: "Only the analyses list is refused here. A server refusal of the snapshot read on a Resume row, and of a draft read on 02 and 03, is unit only",
  });
  await context.close();
});
