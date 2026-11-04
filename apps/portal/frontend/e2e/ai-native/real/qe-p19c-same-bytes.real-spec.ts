/**
 * S12-P19 · p19c · screen 03 on the cell: bytes the registry already holds (QF-03-05, A2 §9.5 same bytes, QE-T023). Lane BROWSER_DOMAIN_REAL.
 *
 * REGISTERED_BYTES is what a Check answers when the registry holds the bytes and no reusable AI Native record exists, so the bytes are
 * registered through the Alpha Import screen first (setup, the person's own clicks there, not under test). Then a draft with the same bytes
 * goes through 03: Check, the view, Review registration, Register DRAFT.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext } from "@playwright/test";

import { ROOT, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.21.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-p19c-same-${NONCE}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const SOURCE = unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-P19C same bytes ${NONCE} · minimal valid imported alpha`);

test.setTimeout(20 * 60_000);

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

test("QE-P19C-same-bytes: a Check on bytes the registry holds reads REGISTERED_BYTES with no gate; Register DRAFT answers REUSED_EXISTING with the same version; no twin; both survive a reload", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  /* Setup (the Alpha Import screen, not under test): the bytes enter the registry with no AI Native record. */
  await page.goto("/research/quantbt/alpha-import");
  const screen = page.locator("[data-screen='alpha-import']");
  await expect(screen).toBeVisible({ timeout: 30_000 });
  await screen.getByRole("textbox", { name: "Alpha source text" }).fill(SOURCE);
  const parsed = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/research/alphas/import/parse", { timeout: 120_000 });
  await screen.locator("button[data-action='parse']").click();
  expect((await parsed).status()).toBeLessThan(300);
  await screen.locator("button[data-nav='2']").click();
  const gated = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/research/alphas/import/gates", { timeout: 300_000 });
  await screen.locator("button[data-action='run-gates']").click();
  expect((await gated).status()).toBeLessThan(300);
  await screen.locator("button[data-nav='3']").click();
  const step3 = screen.locator("section[data-step='3']");
  await step3.getByRole("textbox", { name: "Alpha id" }).fill(ALPHA_ID);
  const imported = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/research/alphas/import/register", { timeout: 120_000 });
  await step3.locator("button[data-action='register']").click();
  const importedResponse = await imported;
  const importedBody = await importedResponse.json();
  expect(importedResponse.status(), JSON.stringify(importedBody).slice(0, 300)).toBeLessThan(300);
  const version = importedBody.alpha_version_id as string;
  assertions.push(`setup (Alpha Import screen): ${ALPHA_ID} registered as ${version}`);

  /* The person's draft with those bytes. */
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P19C ${NONCE}: the same bytes again.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const created = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/drafts"));
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Start from template" }).click();
  const draftId = (await (await created).json()).draft_id as string;
  await expect(page.locator("[data-path-a-dock]")).toBeVisible();
  await page.locator("textarea[name='Source']").fill(SOURCE);
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeEnabled({ timeout: 20_000 });
  const written = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/drafts\/[^/]+\/revisions$/.test(new URL(r.url()).pathname));
  await save.click();
  const head = (await (await written).json()).revision.revision_id as string;
  await expect(page.locator("[data-buffer-state='SAVED']")).toBeVisible();

  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Check candidate", { timeout: 30_000 });
  await expect(cta).toBeEnabled({ timeout: 30_000 });
  const checked = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/validations"), { timeout: 300_000 });
  await cta.click();
  const validation = await (await checked).json();
  expect(validation.outcome, JSON.stringify(validation).slice(0, 400)).toBe("REGISTERED_BYTES");
  expect(validation.registry_match?.alpha_version_id).toBe(version);
  expect(validation.upstream_gates ?? null).toBeNull();

  const view = async (when: string) => {
    const strip = page.locator("[data-gate-strip]").first();
    const notRun = strip.locator("[data-gate='NOT_RUN']");
    await expect(notRun).toBeVisible({ timeout: 60_000 });
    await expect(notRun).toHaveAttribute("title", /registry already contains these bytes/, { timeout: 60_000 }); // the draft and record reads land after the POST
    await expect(strip.locator("[data-gate-line]")).toContainText(`registry already contains these bytes · ${version} · no gate ran on the ${head} bytes`);
    await expect(page.locator("[data-header-cta] button").first()).toHaveText("Review registration");
    await expect(page.locator("[data-header-cta] button").first()).toBeEnabled();
    assertions.push(`${when}: outcome REGISTERED_BYTES ${validation.validation_id}: one NOT_RUN chip, line "${((await strip.locator("[data-gate-line]").textContent()) ?? "").trim().slice(0, 110)}", CTA Review registration`);
  };
  await view("after Check");
  await page.reload();
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  await view("after page.reload()");
  const latest = await getJson(context, `${API}/authoring/validations?draft_id=${draftId}&revision_id=${head}`);
  expect(latest.validation.validation_id).toBe(validation.validation_id);
  expect(latest.validation.outcome).toBe("REGISTERED_BYTES");
  persistence.push(`page.reload(): the REGISTERED_BYTES view is read again; GET authoring/validations?draft_id&revision_id names ${validation.validation_id}`);

  await page.locator("[data-header-cta] button").first().click();
  const review = page.locator("[data-refine-card='review']");
  await expect(review).toBeVisible();
  await expect(review).toContainText(head);
  const alphaField = review.getByRole("textbox", { name: "Alpha id" });
  if (await alphaField.count()) await alphaField.fill(ALPHA_ID);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/ai-native/authoring/registrations"), { timeout: 120_000 });
  await review.getByRole("button", { name: "Register DRAFT" }).click();
  const response = await posted;
  const receipt = await response.json();
  expect(response.status(), JSON.stringify(receipt).slice(0, 300)).toBeLessThan(300);
  expect(receipt.mode).toBe("REUSED_EXISTING");
  expect(receipt.alpha_version_id).toBe(version);

  const card = page.locator("[data-refine-card='registered']");
  await expect(card).toContainText(version, { timeout: 30_000 });
  await expect(card).toContainText(validation.statement);
  await expect(page.locator("[data-header-cta] button").first()).toHaveText("Prepare experiment", { timeout: 30_000 });
  assertions.push(`Review registration → Register DRAFT → ${response.status()} mode REUSED_EXISTING ${receipt.registration_id} of ${version}; the card says the record's own statement "${String(validation.statement).slice(0, 90)}"`);

  await page.reload();
  await expect(page.locator("[data-refine-card='registered']")).toContainText(version, { timeout: 60_000 });
  await expect(page.locator("[data-refine-card='registered']")).toContainText(validation.statement);
  const read = await getJson(context, `${API}/authoring/registrations/${receipt.registration_id}`);
  expect(read.mode).toBe("REUSED_EXISTING");
  const draft = await getJson(context, `${API}/drafts/${draftId}`);
  expect(draft.registration.alpha_version_id).toBe(version);
  const registry = await getJson(context, `/api/v1/research/alphas?workspace_id=${workspaceOf("cell-admin")}&alpha_id=${encodeURIComponent(ALPHA_ID)}`);
  const versions = ((registry.entries ?? []) as { alpha_version_id: string }[]).map((entry) => entry.alpha_version_id);
  expect(versions).toEqual([version]);
  persistence.push(`page.reload(): the registered card reads ${receipt.registration_id} (mode REUSED_EXISTING) again; GET /research/alphas?alpha_id: exactly [${versions.join(", ")}], no twin`);

  writeReceipt({
    test_id: "QE-P19C-same-bytes",
    mapped_requirement_ids: ["QF-03-05", "QE-T023"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: ["POST authoring/validations answer (REGISTERED_BYTES, registry_match)", "GET authoring/validations?draft_id&revision_id", "POST and GET authoring/registrations (mode)", "GET /api/v1/research/alphas?alpha_id="],
    limitation: "the first registration is setup on the Alpha Import screen; the case where a PASS record of another draft still lives (no REGISTERED_BYTES, the record is replayed) is QE-W1-03-duplicate-bytes",
  });
  await context.close();
});
