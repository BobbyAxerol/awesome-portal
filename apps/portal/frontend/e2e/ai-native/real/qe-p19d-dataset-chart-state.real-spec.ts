/**
 * A DATASET binding has no bars to read, so 05 and 06 say that instead of `reading bars…` for ever (S12-P19).
 * Lane BROWSER_DOMAIN_REAL; no bar is read or faked.
 */
import { expect, test, type BrowserContext } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(10 * 60_000);

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

test("QE-P19D-dataset-chart-state: a DATASET binding reads as metadata only on 05 and 06, never as a read in flight", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P19D ${NONCE}: a dataset binding.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);

  await page.goto(`${ROOT}/write/${sessionId}`);
  const resolver = page.getByRole("form", { name: "Data context" });
  await expect(resolver).toBeVisible({ timeout: 60_000 });
  await resolver.locator("select").first().selectOption("DATASET:crypto-binance-1m");
  const resolved = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/market-context/resolve`);
  await resolver.getByRole("button", { name: "Resolve" }).click();
  expect((await resolved).status()).toBeLessThan(300);
  await expect(page.locator("[data-dataset-binding]")).toContainText("dataset metadata only", { timeout: 60_000 });

  await page.goto(`${ROOT}/read-results/${sessionId}`);
  const status = page.locator("[data-chart-status]");
  await expect(status).toContainText("dataset metadata only · bars are not read here", { timeout: 60_000 });
  await expect(status).not.toContainText("reading bars");
  assertions.push(`05 chart status "${((await status.textContent()) ?? "").trim()}"`);

  /* 06 draws its chart body only with a draft: one bare workspace draft of this session (setup). */
  const h = { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
  const made = await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p19d-ds-${NONCE}` } });
  expect(made.status(), await made.text()).toBeLessThan(300);
  await page.goto(`${ROOT}/next/${sessionId}`);
  await expect(page.locator("[data-screen='06 Next Version']")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-dataset-binding]")).toContainText("dataset metadata only", { timeout: 60_000 });
  await expect(page.locator(".an-chart-empty", { hasText: "reading bars" })).toHaveCount(0);
  assertions.push(`06 chart body "${((await page.locator("[data-dataset-binding]").textContent()) ?? "").trim()}"`);
  await page.reload();
  await expect(page.locator("[data-dataset-binding]")).toContainText("dataset metadata only", { timeout: 60_000 });

  writeReceipt({ test_id: "QE-P19D-dataset-chart-state", mapped_requirement_ids: [], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload() of 06"], expected_source_refs: ["POST market-context/resolve (DATASET binding)"],
    limitation: "a draft through the API (setup)" });
  await context.close();
});
