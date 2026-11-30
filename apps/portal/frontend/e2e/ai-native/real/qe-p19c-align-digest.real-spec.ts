/**
 * S12-P19 · p19c · screen 03 on the cell: Align and re-check (QF-03-16) and the digest mismatch recovery (QF-03-07). Lane BROWSER_DOMAIN_REAL.
 *
 * A second tab of the person is played by a labelled setup write (API, not under test): it moves the head under the open 03 page.
 * A screen cannot send VALIDATION_DIGEST_MISMATCH or REGISTRATION_ACK_MISMATCH: 03 sends the revision and digest of one read, and the
 * digest the review showed. The moved-bytes refusal a screen can reach is REGISTRATION_VALIDATION_STALE, of the same recovery set
 * (`BYTES_MOVED_CODES`); the two named codes are read from the server through the API and said so.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.20.${Number.parseInt(NONCE, 36) % 100000}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const bytes = (tag: string) => unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-P19C ${tag} ${NONCE} · minimal valid imported alpha`);

test.setTimeout(20 * 60_000);

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

/** Setup (API, not under test): the person's other tab saves new bytes on the head it read. */
async function otherTabSaves(context: BrowserContext, draftId: string, text: string, tag: string): Promise<{ revision_id: string; source_digest: string }> {
  const draft = await getJson(context, `${API}/drafts/${draftId}`);
  const response = await context.request.post(`${API}/drafts/${draftId}/revisions`, { headers: await headers(context),
    data: { expected_head_revision_id: draft.head.revision_id, source_text: text, idempotency_key: `p19c-tab-${tag}-${NONCE}` } });
  expect(response.status(), await response.text()).toBeLessThan(300);
  return (await response.json()).revision;
}

const checkPosted = (page: Page) => page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/validations"), { timeout: 300_000 });

async function saveInEditor(page: Page, text: string): Promise<string> {
  await page.locator("textarea[name='Source']").fill(text);
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeEnabled({ timeout: 20_000 });
  const written = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/drafts\/[^/]+\/revisions$/.test(new URL(r.url()).pathname));
  await save.click();
  const response = await written;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  await expect(page.locator("[data-buffer-state='SAVED']")).toBeVisible();
  return (await response.json()).revision.revision_id as string;
}

test("QE-P19C-align-digest: Align and re-check reads the moved head and checks those bytes; a Register on moved bytes is refused, reads the head again and Check again checks it", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P19C ${NONCE}: align and re-check.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const created = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/drafts"));
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Start from template" }).click();
  const draftId = (await (await created).json()).draft_id as string;
  await expect(page.locator("[data-path-a-dock]")).toBeVisible();
  const first = await saveInEditor(page, bytes("first"));

  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Check candidate", { timeout: 30_000 });
  await expect(cta).toBeEnabled({ timeout: 30_000 });
  const firstPost = checkPosted(page);
  await cta.click();
  const firstCheck = await (await firstPost).json();
  expect(firstCheck.outcome).toBe("PASS");
  await expect(cta).toHaveText("Review registration", { timeout: 30_000 });
  assertions.push(`03: Check on ${first} → PASS ${firstCheck.validation_id}`);

  /* The person saves in the Source tab of 03: the receipt is on older bytes now, the recover card says so. */
  const second = await saveInEditor(page, bytes("second"));
  const recover = page.locator("[data-refine-card='recover']");
  await expect(recover).toBeVisible({ timeout: 30_000 });
  await expect(recover).toContainText(first);
  await expect(recover).toContainText(second);
  await expect(page.locator("[data-gate-line]").first()).toContainText("superseded · source changed");
  assertions.push(`Save on 03 → ${second}: recover card "Source changed since the last check" names checked ${first} and head ${second}; line superseded`);

  /* Then the person's other tab moves the head under this page; Align reads it and checks the head the server holds. */
  const third = await otherTabSaves(context, draftId, bytes("third"), "third");
  const headShown = ((await recover.textContent()) ?? "").includes(third.revision_id) ? third.revision_id : second;
  const aligned = checkPosted(page);
  await recover.getByRole("button", { name: "Align and re-check" }).click();
  const alignResponse = await aligned;
  const alignBody = alignResponse.request().postDataJSON();
  const alignCheck = await alignResponse.json();
  expect(alignBody.draft_id).toBe(draftId);
  expect(alignBody.revision_id).toBe(third.revision_id);
  expect(alignBody.expected_source_digest).toBe(third.source_digest);
  expect(alignCheck.revision_id).toBe(third.revision_id);
  expect(alignCheck.outcome).toBe("PASS");
  await expect(recover).toHaveCount(0, { timeout: 30_000 });
  await expect(cta).toHaveText("Review registration", { timeout: 30_000 });
  await expect(page.locator("[data-gate-line]").first()).toContainText(alignCheck.upstream_gates.gate_receipt_id);
  assertions.push(`other tab (setup, API) saved ${third.revision_id}; the card showed head ${headShown}; Align and re-check → POST validations on ${third.revision_id} / ${third.source_digest.slice(0, 20)}… → PASS ${alignCheck.validation_id}; the card is gone; the old receipt ${firstCheck.validation_id} never carried over`);
  await page.reload();
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  await expect(page.locator("[data-header-cta] button").first()).toHaveText("Review registration", { timeout: 60_000 });
  await expect(page.locator("[data-gate-line]").first()).toContainText(alignCheck.upstream_gates.gate_receipt_id, { timeout: 60_000 });
  await expect(page.locator("[data-refine-card='recover']")).toHaveCount(0);
  const latest = await getJson(context, `${API}/authoring/validations?draft_id=${draftId}&revision_id=${third.revision_id}`);
  expect(latest.validation.validation_id).toBe(alignCheck.validation_id);
  persistence.push(`page.reload() after Align: 03 reads ${alignCheck.validation_id} on ${third.revision_id}; GET authoring/validations?draft_id&revision_id agrees`);

  /* The review is open on the checked bytes; the other tab moves the head again; Register DRAFT is refused. */
  await page.locator("[data-header-cta] button").first().click();
  const review = page.locator("[data-refine-card='review']");
  await expect(review).toBeVisible();
  await review.getByRole("textbox", { name: "Alpha id" }).fill(`qe-p19c-dig-${NONCE}`);
  const registerButton = review.getByRole("button", { name: "Register DRAFT" });
  await registerButton.scrollIntoViewIfNeeded();
  const refused = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/ai-native/authoring/registrations"), { timeout: 60_000 });
  const fourth = await otherTabSaves(context, draftId, bytes("fourth"), "fourth");
  /* S12-P24: the session's own read reaches the moved head within about 95 ms and closes the review (the card bound the old digest), which is the other correct ending; this path needs the click first, so no actionability wait. */
  await registerButton.click({ force: true, noWaitAfter: true });
  const refusedResponse = await refused;
  const refusedBody = await refusedResponse.json();
  expect(refusedResponse.status(), JSON.stringify(refusedBody).slice(0, 300)).toBe(409);
  const code = refusedBody.error?.code as string;
  expect(code).toBe("REGISTRATION_VALIDATION_STALE");

  const banner = page.locator("[data-refusal-action='alpha.register_draft']");
  await expect(banner).toContainText(code);
  await expect(banner).toContainText("not done");
  const next = banner.locator("[data-next-action='bytes-moved']");
  await expect(next).toContainText("the checked bytes and the head differ · the head was read again · check the current head before registering");
  await expect(page.locator("[data-refine-card='review']")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator("[data-refine-card='registered']")).toHaveCount(0);
  await expect(page.locator("[data-refine-card='recover']")).toContainText(fourth.revision_id, { timeout: 30_000 });
  assertions.push(`review open on ${third.revision_id}; other tab (setup, API) saved ${fourth.revision_id}; Register DRAFT → HTTP 409 ${code}; the banner says the code and the next action, the review closed, nothing registered, the head was read again (${fourth.revision_id} on the recover card)`);

  const rechecked = checkPosted(page);
  await next.getByRole("button", { name: "Check again" }).click();
  const recheckResponse = await rechecked;
  const recheckBody = recheckResponse.request().postDataJSON();
  const recheck = await recheckResponse.json();
  expect(recheckBody.revision_id).toBe(fourth.revision_id);
  expect(recheckBody.expected_source_digest).toBe(fourth.source_digest);
  expect(recheck.outcome).toBe("PASS");
  await expect(page.locator("[data-header-cta] button").first()).toHaveText("Review registration", { timeout: 30_000 });
  await page.reload();
  await expect(page.locator("[data-gate-line]").first()).toContainText(recheck.upstream_gates.gate_receipt_id, { timeout: 60_000 });
  const draftAfter = await getJson(context, `${API}/drafts/${draftId}`);
  expect(draftAfter.head.revision_id).toBe(fourth.revision_id);
  expect(draftAfter.registration.registration_id).toBeNull();
  assertions.push(`Check again → POST validations on ${fourth.revision_id} → PASS ${recheck.validation_id}; CTA Review registration`);
  persistence.push(`page.reload() after the refusal: the receipt on ${fourth.revision_id} is read again; GET drafts/${draftId}: head ${fourth.revision_id}, registration_id null`);

  /* The two codes the row names, which no screen path sends: the server's typed answer, through the API. */
  const h = await headers(context);
  const digestAnswer = await context.request.post(`${API}/authoring/validations`, { headers: h,
    data: { draft_id: draftId, revision_id: fourth.revision_id, expected_source_digest: third.source_digest, session_id: sessionId, idempotency_key: `p19c-digest-${NONCE}` } });
  expect(digestAnswer.status()).toBe(409);
  expect((await digestAnswer.json()).error?.code).toBe("VALIDATION_DIGEST_MISMATCH");
  const ackAnswer = await context.request.post(`${API}/authoring/registrations`, { headers: h,
    data: { validation_id: recheck.validation_id, acknowledged_source_digest: third.source_digest, alpha_id: `qe-p19c-dig-${NONCE}`, idempotency_key: `p19c-ack-${NONCE}` } });
  expect(ackAnswer.status()).toBe(409);
  expect((await ackAnswer.json()).error?.code).toBe("REGISTRATION_ACK_MISMATCH");
  assertions.push("API only (not a screen path): another digest in POST validations → 409 VALIDATION_DIGEST_MISMATCH; another acknowledged digest in POST registrations → 409 REGISTRATION_ACK_MISMATCH");

  writeReceipt({
    test_id: "QE-P19C-align-digest",
    mapped_requirement_ids: ["QF-03-16", "QF-03-07"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: ["POST drafts/{id}/revisions answers (the moved heads)", "POST authoring/validations request and answer", "POST authoring/registrations refusal", "GET authoring/validations?draft_id&revision_id", "GET drafts/{id}"],
    limitation: "the other tab is a labelled API write; VALIDATION_DIGEST_MISMATCH and REGISTRATION_ACK_MISMATCH reach no screen path (03 sends the digest of the revision it read), they are shown as API answers only; on screen the moved-bytes refusal is REGISTRATION_VALIDATION_STALE, whose recovery the two codes share (BYTES_MOVED_CODES)",
  });
  await context.close();
});
