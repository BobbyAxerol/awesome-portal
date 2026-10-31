/**
 * QF-03-07 · Source digest mismatch, both named codes, from the 03 controls (A2 §9.5; S12-P20). Lane BROWSER_DOMAIN_REAL.
 *
 * 03 cannot send VALIDATION_DIGEST_MISMATCH or REGISTRATION_ACK_MISMATCH on its own: Check sends the revision and digest of one read, Register the digest the card showed (RefineCandidate.tsx:444, CheckCandidate.tsx:40).
 *
 * Labelled browser-side fault: for one request only, the browser rewrites the digest of the person's own POST with the real digest of the draft's earlier revision (`route.continue` with a changed body, as a
 * stale tab or a corrupted client would send it). No response is touched: the 409 is the real server's, and the screen handles the real answer. This is what the row asks of the UI: the code shown, the
 * head read again, the review closed, the recovery that works once the fault is gone.
 *
 * Setup through the API (not under test): nothing but the earlier revision's bytes are typed by the person in the editor; the registration at the end is the person's.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page, type Response, type Route } from "@playwright/test";

import { ROOT, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.52.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-p20b-dig-${NONCE}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const bytes = (tag: string) => unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-P20B ${tag} ${NONCE} · minimal valid imported alpha`);

test.setTimeout(12 * 60_000);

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

/** The labelled browser-side fault: one POST of `tail` leaves the browser with `field` rewritten; the answer is the server's. */
async function rewriteOnce(page: Page, tail: string, field: string, value: string): Promise<{ original: () => string | null; done: () => Promise<void> }> {
  let original: string | null = null;
  let used = false;
  const pattern = (url: URL) => url.pathname.endsWith(tail);
  const handler = async (route: Route) => {
    if (used || route.request().method() !== "POST") return route.fallback();
    used = true;
    const body = route.request().postDataJSON() as Record<string, unknown>;
    original = body[field] as string;
    await route.continue({ postData: JSON.stringify({ ...body, [field]: value }) });
  };
  await page.route(pattern, handler);
  return { original: () => original, done: () => page.unroute(pattern, handler) };
}

test("QE-P20B-digest-fault: Check and Register DRAFT with a wrong digest (labelled browser-side fault) reach both named codes from the server; 03 shows them, reads the head again and recovers on Check again", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P20B ${NONCE}: digest mismatch.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const created = posted(page, "/ai-native/drafts");
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Start from template" }).click();
  const draftId = (await (await created).json()).draft_id as string;
  await expect(page.locator("[data-path-a-dock]")).toBeVisible();
  const earlier = await saveInEditor(page, bytes("earlier"));
  const head = await saveInEditor(page, bytes("head"));
  expect(earlier.source_digest).not.toBe(head.source_digest);
  assertions.push(`the person saves two revisions on 02: ${earlier.revision_id} ${earlier.source_digest.slice(0, 20)}…, head ${head.revision_id} ${head.source_digest.slice(0, 20)}…`);

  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Check candidate", { timeout: 30_000 });
  await expect(cta).toBeEnabled({ timeout: 30_000 });

  /* The order the browser saw: a refused POST's answer, then the GET of the draft that answer caused. */
  const order: string[] = [];
  page.on("response", (r) => { if (r.request().method() === "POST" && r.status() === 409) order.push("409"); });
  page.on("request", (r) => { if (r.method() === "GET" && new URL(r.url()).pathname.endsWith(`/ai-native/drafts/${draftId}`)) order.push("GET"); });
  const headReadAfterRefusal = () => order.indexOf("GET", order.lastIndexOf("409") + 1) > order.lastIndexOf("409");

  /* 1 · VALIDATION_DIGEST_MISMATCH from Check candidate. */
  const checkFault = await rewriteOnce(page, "/ai-native/authoring/validations", "expected_source_digest", earlier.source_digest);
  let answer: Promise<Response> = posted(page, "/ai-native/authoring/validations");
  await cta.click();
  const refused = await answer;
  await checkFault.done();
  expect(checkFault.original(), "the screen itself sent the head's digest").toBe(head.source_digest);
  expect(refused.request().postDataJSON().expected_source_digest).toBe(earlier.source_digest);
  expect(refused.status()).toBe(409);
  const refusedBody = await refused.json();
  expect(refusedBody.error?.code).toBe("VALIDATION_DIGEST_MISMATCH");
  const checkBanner = page.locator("[data-refusal-action='authoring.validate']");
  await expect(checkBanner).toContainText("VALIDATION_DIGEST_MISMATCH", { timeout: 30_000 });
  await expect(checkBanner).toContainText("not done");
  const checkNext = checkBanner.locator("[data-next-action='bytes-moved']");
  await expect(checkNext).toContainText("the checked bytes and the head differ · the head was read again · check the current head before registering");
  await expect.poll(headReadAfterRefusal, { timeout: 30_000 }).toBe(true);
  assertions.push("after VALIDATION_DIGEST_MISMATCH the screen asked GET drafts/{id} after the 409 answered (order of the browser's own events)");
  expect((await getJson(context, `${API}/authoring/validations?draft_id=${draftId}&revision_id=${head.revision_id}`)).validation ?? null, "the refused Check stored nothing").toBeNull();
  await expect(cta).toHaveText("Check candidate");
  assertions.push(`labelled browser-side fault, Check candidate: the screen's body carried the head digest, the rewritten one the earlier revision's → real 409 VALIDATION_DIGEST_MISMATCH "${refusedBody.error.message}"; 03's banner names the code, "not done" and the next action; GET validations of the head holds nothing; the CTA is still Check candidate`);

  /* The fault is gone: the recovery control checks the head. */
  answer = posted(page, "/ai-native/authoring/validations");
  await checkNext.getByRole("button", { name: "Check again" }).click();
  const recovered = await answer;
  expect(recovered.request().postDataJSON().expected_source_digest).toBe(head.source_digest);
  let check = await recovered.json();
  expect(check.outcome, JSON.stringify(check).slice(0, 300)).toBe("PASS");
  await expect(cta).toHaveText("Review registration", { timeout: 30_000 });
  await expect(page.locator("[data-refusal-action='authoring.validate']")).toHaveCount(0);
  assertions.push(`Check again (fault off) → POST validations with the head digest → PASS ${check.validation_id}; the banner is gone; CTA Review registration`);

  /* 2 · REGISTRATION_ACK_MISMATCH from Register DRAFT. */
  await cta.click();
  const review = page.locator("[data-refine-card='review']");
  await expect(review).toBeVisible();
  await review.getByRole("textbox", { name: "Alpha id" }).fill(ALPHA_ID);
  const registerFault = await rewriteOnce(page, "/ai-native/authoring/registrations", "acknowledged_source_digest", earlier.source_digest);
  answer = posted(page, "/ai-native/authoring/registrations");
  await review.getByRole("button", { name: "Register DRAFT" }).click();
  const ack = await answer;
  await registerFault.done();
  expect(registerFault.original(), "the screen itself sent the digest the card showed").toBe(check.source_digest);
  expect(ack.status()).toBe(409);
  const ackBody = await ack.json();
  expect(ackBody.error?.code).toBe("REGISTRATION_ACK_MISMATCH");
  const banner = page.locator("[data-refusal-action='alpha.register_draft']");
  await expect(banner).toContainText("REGISTRATION_ACK_MISMATCH", { timeout: 30_000 });
  await expect(banner).toContainText("not done");
  const next = banner.locator("[data-next-action='bytes-moved']");
  await expect(next).toContainText("the checked bytes and the head differ · the head was read again · check the current head before registering");
  await expect.poll(headReadAfterRefusal, { timeout: 30_000 }).toBe(true);
  await expect(page.locator("[data-refine-card='review']")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator("[data-refine-card='registered']")).toHaveCount(0);
  const unregistered = await getJson(context, `${API}/drafts/${draftId}`);
  expect(unregistered.registration.registration_id).toBeNull();
  assertions.push(`labelled browser-side fault, Register DRAFT: the screen's body carried the digest the card showed, the rewritten one the earlier revision's → real 409 REGISTRATION_ACK_MISMATCH "${ackBody.error.message}"; 03's banner names it with the next action, the review closed, GET draft registration_id null`);

  /* The banner's Check again, now after the refused registration: it checks the head. */
  answer = posted(page, "/ai-native/authoring/validations");
  await next.getByRole("button", { name: "Check again" }).click();
  const rechecked = await answer;
  expect(rechecked.request().postDataJSON().expected_source_digest).toBe(head.source_digest);
  check = await rechecked.json();
  expect(check.outcome, JSON.stringify(check).slice(0, 300)).toBe("PASS");
  await expect(cta).toHaveText("Review registration", { timeout: 30_000 });
  assertions.push(`after REGISTRATION_ACK_MISMATCH the screen asked GET drafts/{id} after the 409 answered; the banner's Check again → POST validations with the head digest → PASS ${check.validation_id}; CTA Review registration`);

  /* Persistence: the refusal wrote nothing, the check stands after a reload. */
  await page.reload();
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  await expect(cta).toHaveText("Review registration", { timeout: 60_000 });
  expect((await getJson(context, `${API}/authoring/validations?draft_id=${draftId}&revision_id=${head.revision_id}`)).validation.validation_id).toBe(check.validation_id);
  persistence.push(`page.reload() after the refusals: 03 reads ${check.validation_id} on ${head.revision_id}, GET authoring/validations agrees, GET draft says not registered`);

  /* The fault is gone: the same review registers those bytes. */
  await cta.click();
  await expect(review).toBeVisible();
  const alphaBox = review.getByRole("textbox", { name: "Alpha id" });
  await alphaBox.fill(ALPHA_ID);
  answer = posted(page, "/ai-native/authoring/registrations");
  await review.getByRole("button", { name: "Register DRAFT" }).click();
  const registered = await answer;
  expect(registered.status(), await registered.text()).toBeLessThan(300);
  expect(registered.request().postDataJSON().acknowledged_source_digest).toBe(check.source_digest);
  await expect(page.locator("[data-refine-card='registered']")).toBeVisible({ timeout: 30_000 });
  const draftAfter = await getJson(context, `${API}/drafts/${draftId}`);
  expect(draftAfter.registration.registration_id).toBe((await registered.json()).registration_id);
  assertions.push(`Review registration, Register DRAFT (fault off) → ${registered.status()} ${(await registered.json()).registration_id}; GET draft names it`);

  writeReceipt({
    test_id: "QE-P20B-digest-fault", mapped_requirement_ids: ["QF-03-07"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: ["POST authoring/validations request and answer", "POST authoring/registrations request and answer", "GET authoring/validations?draft_id&revision_id", "GET drafts/{id}"],
    limitation: "labelled browser-side fault: one request body per named code is rewritten in the browser (route.continue, no response altered, nothing fulfilled). Without the fault no screen path sends either code, so the path a person can reach with no fault is REGISTRATION_VALIDATION_STALE (QE-P19C-align-digest)",
  });
  await context.close();
});
