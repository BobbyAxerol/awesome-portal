/**
 * Two controls of 03 Refine Candidate on the cell (S12-P20). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER for the Sends.
 *
 *  QF-03-17 · `Ask a smaller question` on the recover card fills the composer and sends nothing; the person's Send then stores that question.
 *  QF-03-19 · `Update chart` on 03 opens 02 Write on the session, where preview.request runs (BY_DESIGN, DX-P4A-16). Its other state, `candidate preview already on chart`, needs a
 *             preview, which needs bars (R5).
 *
 * The person writes the draft, Checks it on 03 and saves again, so the recover card is the product's own. No setup through the API.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ROOT, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.50.${Number.parseInt(NONCE, 36) % 100000}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const bytes = (tag: string) => unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-P20A ${tag} ${NONCE} · minimal valid imported alpha`);

test.setTimeout(15 * 60_000);

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

const pathOf = (url: string) => new URL(url).pathname;

async function saveInEditor(page: Page, text: string): Promise<string> {
  await page.locator("textarea[name='Source']").fill(text);
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeEnabled({ timeout: 20_000 });
  const written = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/drafts\/[^/]+\/revisions$/.test(pathOf(r.url())));
  await save.click();
  const response = await written;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  await expect(page.locator("[data-buffer-state='SAVED']")).toBeVisible();
  return (await response.json()).revision.revision_id as string;
}

test("QE-P20A-refine-rows: Ask a smaller question fills the composer and sends nothing, then the person's Send stores it; Update chart opens 02 Write on the session", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P20A ${NONCE}: a smaller question.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Start from template" }).click();
  await expect(page.locator("[data-path-a-dock]")).toBeVisible({ timeout: 60_000 });
  const first = await saveInEditor(page, bytes("first"));

  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible({ timeout: 60_000 });
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Check candidate", { timeout: 30_000 });
  await expect(cta).toBeEnabled({ timeout: 30_000 });
  const checked = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()).endsWith("/ai-native/authoring/validations"), { timeout: 300_000 });
  await cta.click();
  const check = await (await checked).json();
  expect(check.outcome, JSON.stringify(check).slice(0, 300)).toBe("PASS");
  await expect(cta).toHaveText("Review registration", { timeout: 30_000 });
  const second = await saveInEditor(page, bytes("second"));
  const recover = page.locator("[data-refine-card='recover']");
  await expect(recover).toBeVisible({ timeout: 30_000 });
  await expect(recover).toContainText(first);
  await expect(recover).toContainText(second);
  assertions.push(`the person wrote the draft, Check on ${first} PASS ${check.validation_id}, then saved ${second}: the recover card names both`);

  /* QF-03-17. */
  const expected = `What changed between the last checked bytes and ${second}, and which one gate should I check first?`;
  const composer = page.getByRole("textbox", { name: "Message" });
  const smaller = recover.getByRole("button", { name: "Ask a smaller question" });
  const sends = () => network.entries.filter((entry) => entry.method === "POST" && entry.path === `${API}/sessions/${sessionId}/messages`).length;
  const activity = async () => (await getJson<{ items: unknown[] }>(context, `${API}/sessions/${sessionId}/activity?limit=200`)).items.length;
  await expect(composer).toHaveValue("");
  await expect(composer).not.toBeFocused();
  const sendsBefore = sends();
  const activityBefore = await activity();
  await smaller.click();
  await expect(composer).toHaveValue(expected);
  await expect(composer).toBeFocused();
  await expect(page.getByRole("tab", { name: "Conversation" })).toHaveAttribute("aria-selected", "true");
  expect(sends(), "the click sends nothing").toBe(sendsBefore);
  expect(await activity(), "no event written by the click").toBe(activityBefore);
  await expect(page.locator("[data-turn][data-role='USER']").filter({ hasText: expected })).toHaveCount(0);
  assertions.push(`Ask a smaller question → composer "${expected}", focused; no POST messages, GET activity still ${activityBefore} events, no such turn`);

  const posted = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/sessions/${sessionId}/messages`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  expect((response.request().postDataJSON() as { text: string }).text).toBe(expected);
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  await page.reload();
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-turn][data-role='USER']").filter({ hasText: expected })).toHaveCount(1, { timeout: 60_000 });
  assertions.push("the person's Send → POST messages with those words; after page.reload() the turn reads from the server, once");

  /* QF-03-19. */
  const update = page.getByRole("button", { name: "Update chart", exact: true });
  await expect(update).toBeEnabled({ timeout: 60_000 });
  await expect(update).toHaveAttribute("data-open-focus", "ai_native_write");
  const writesBefore = network.entries.filter((entry) => entry.method !== "GET").length;
  await update.click();
  await page.waitForURL(new RegExp(`/write/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("textarea[name='Source']")).toHaveValue(bytes("second"), { timeout: 60_000 });
  expect(network.entries.filter((entry) => entry.method !== "GET").length, "Update chart on 03 only opens 02").toBe(writesBefore);
  await page.reload();
  await expect(page.locator("textarea[name='Source']")).toHaveValue(bytes("second"), { timeout: 60_000 });
  assertions.push(`03 Update chart (no preview yet) → 02 Write on ${sessionId}, the head's bytes in Source, also after a reload; no write sent, no preview requested from 03`);

  writeReceipt({ test_id: "QE-P20A-refine-rows", mapped_requirement_ids: ["QF-03-17", "QF-03-19"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload() on 03: the sent turn from the server; page.reload() on 02: the head's bytes from the server"],
    expected_source_refs: ["GET sessions/{id}/activity", "the POST messages body", "POST revisions response (the head revision the card names)"],
    limitation: "Update chart's other state, `candidate preview already on chart`, needs a preview, which needs bars (R5); it is not driven" });
  await context.close();
});
