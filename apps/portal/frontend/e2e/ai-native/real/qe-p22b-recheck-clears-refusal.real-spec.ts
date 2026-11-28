/**
 * F43 · on 03 a passing Check again ends the refused registration it answered (S12-P22B). Lane BROWSER_DOMAIN_REAL. Needs the images with the S12-P22B fix: on an older cell the alpha.register_draft line stays.
 *
 * Labelled browser-side fault, as QE-P20B-digest-fault: one POST authoring/registrations leaves the browser with the earlier revision's digest (`route.continue`, no response touched), so the 409 is the real server's.
 * The person then presses the banner's Check again. The refusal line must go when the check on the head has answered.
 *
 * Setup: none through the API; the person saves both revisions on 02.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page, type Route } from "@playwright/test";

import { ROOT, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.58.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-p22b-recheck-${NONCE}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const bytes = (tag: string) => unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-P22B ${tag} ${NONCE} · minimal valid imported alpha`);

test.setTimeout(10 * 60_000);

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
const posted = (page: Page, tail: string) => page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(tail), { timeout: 300_000 });

async function saveInEditor(page: Page, text: string): Promise<{ revision_id: string; source_digest: string }> {
  await page.locator("textarea[name='Source']").fill(text);
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeEnabled({ timeout: 20_000 });
  const written = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/drafts\/[^/]+\/revisions$/.test(new URL(r.url()).pathname));
  await save.click();
  const response = await written;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  await expect(page.locator("[data-buffer-state='SAVED']")).toBeVisible();
  return (await response.json()).revision;
}

test("QE-P22B-recheck-clears-refusal: after REGISTRATION_ACK_MISMATCH the banner's Check again passes and the refused registration leaves the banner, which stays gone after a reload", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P22B ${NONCE}: a refused registration.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const created = posted(page, "/ai-native/drafts");
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Start from template" }).click();
  const draftId = (await (await created).json()).draft_id as string;
  await expect(page.locator("[data-path-a-dock]")).toBeVisible();
  const earlier = await saveInEditor(page, bytes("earlier"));
  const head = await saveInEditor(page, bytes("head"));

  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Check candidate", { timeout: 30_000 });
  await expect(cta).toBeEnabled({ timeout: 30_000 });
  let answer = posted(page, "/ai-native/authoring/validations");
  await cta.click();
  const first = await (await answer).json();
  expect(first.outcome, JSON.stringify(first).slice(0, 300)).toBe("PASS");
  await expect(cta).toHaveText("Review registration", { timeout: 30_000 });
  await cta.click();
  const review = page.locator("[data-refine-card='review']");
  await expect(review).toBeVisible();
  await review.getByRole("textbox", { name: "Alpha id" }).fill(ALPHA_ID);

  /* The labelled browser-side fault, one request. */
  let used = false;
  const pattern = (url: URL) => url.pathname.endsWith("/ai-native/authoring/registrations");
  const handler = async (route: Route) => {
    if (used || route.request().method() !== "POST") return route.fallback();
    used = true;
    await route.continue({ postData: JSON.stringify({ ...(route.request().postDataJSON() as Record<string, unknown>), acknowledged_source_digest: earlier.source_digest }) });
  };
  await page.route(pattern, handler);
  answer = posted(page, "/ai-native/authoring/registrations");
  await review.getByRole("button", { name: "Register DRAFT" }).click();
  const refused = await answer;
  await page.unroute(pattern, handler);
  expect(refused.status()).toBe(409);
  expect((await refused.json()).error?.code).toBe("REGISTRATION_ACK_MISMATCH");
  const line = page.locator("[data-refusal-action='alpha.register_draft']");
  await expect(line).toContainText("REGISTRATION_ACK_MISMATCH", { timeout: 30_000 });
  assertions.push("labelled browser-side fault on one Register DRAFT: real 409 REGISTRATION_ACK_MISMATCH, drawn on the alpha.register_draft line with Check again");

  /* The person's Check again. */
  answer = posted(page, "/ai-native/authoring/validations");
  await line.locator("[data-next-action='bytes-moved']").getByRole("button", { name: "Check again" }).click();
  const recheck = await answer;
  expect(recheck.request().postDataJSON().expected_source_digest).toBe(head.source_digest);
  const second = await recheck.json();
  expect(second.outcome, JSON.stringify(second).slice(0, 300)).toBe("PASS");
  await expect(line).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator("[data-refine-refusal]")).toHaveCount(0);
  await expect(cta).toHaveText("Review registration", { timeout: 30_000 });
  assertions.push(`Check again → POST validations with the head digest → PASS ${second.validation_id}; the alpha.register_draft line and the banner are gone; CTA Review registration`);

  await page.reload();
  await expect(cta).toHaveText("Review registration", { timeout: 60_000 });
  await expect(page.locator("[data-refine-refusal]")).toHaveCount(0);
  const draft = await getJson(context, `${API}/drafts/${draftId}`);
  expect(draft.registration.registration_id, "the refused registration wrote nothing").toBeNull();
  persistence.push(`page.reload(): CTA Review registration, no banner; GET drafts/${draftId}: registration_id null`);

  writeReceipt({ test_id: "QE-P22B-recheck-clears-refusal", mapped_requirement_ids: ["F43", "QF-03-07"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [], persistence_assertion_refs: persistence,
    expected_source_refs: ["POST authoring/registrations answer", "POST authoring/validations request and answer", "GET drafts/{id}"],
    limitation: "labelled browser-side fault: one request body rewritten in the browser (route.continue, no response altered). A version-conflict refusal staying through a Check is unit-tested only (refusalsAfterCheck)" });
  await context.close();
});
