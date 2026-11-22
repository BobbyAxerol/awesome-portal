/**
 * QF-SH-34 · provider consent revoke: what the cell can reach. Lane BROWSER_DOMAIN_REAL; the egress policy of the cell has no CONSENT_REQUIRED class
 * (the TEST_ADAPTER profile's classes are ALLOWED or DENIED, no egress rules configured), so no consent can exist and `Revoke` has nothing to act on.
 * This spec proves that fact and the typed answers around it. It does not drive a revoke: its receipt must not be read as one.
 *
 *  - Context › Provider drawer › consents: the typed absence, no Revoke control; equal to GET provider/consents.
 *  - the snapshot row provider.consent_revoke is disabled with its reason.
 *  - POST provider/consents for an ALLOWED class → 422 EGRESS_CLASS_NOT_CONSENTABLE; POST revoke of an id that does not exist → neutral 404.
 */
import { expect, test, type BrowserContext } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(10 * 60_000);

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

test("QE-P19D-provider-consent: no CONSENT_REQUIRED class on the cell: the consents list is its typed absence and Revoke has nothing to act on", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P19D ${NONCE}: provider consents.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);

  const capabilities = await getJson(context, `${API}/provider/capabilities?session_id=${sessionId}`);
  type Profile = { model_profile_ref: string; admitted: boolean; egress: Record<string, string> };
  const profiles = capabilities.profiles as Profile[];
  const admitted = profiles.find((profile) => profile.admitted)!;
  const consentRequired = profiles.flatMap((profile) => Object.entries(profile.egress).filter(([, verdict]) => verdict === "CONSENT_REQUIRED").map(([name]) => `${profile.model_profile_ref}:${name}`));
  expect(consentRequired, "this spec states the cell has no consentable class; a cell that has one needs the real revoke test").toEqual([]);
  const consents = await getJson(context, `${API}/provider/consents?session_id=${sessionId}`);
  expect(consents.items).toEqual([]);
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const row = (snapshot.available_actions as { action_id: string; enabled: boolean; reason_code: string; reason_detail?: string; target_ref: string | null }[]).find((item) => item.action_id === "provider.consent_revoke")!;
  expect(row.enabled).toBe(false);
  expect(row.target_ref).toBeNull();
  expect(row.reason_detail).toBe("no valid consent to revoke");
  assertions.push(`GET provider/capabilities: admitted ${admitted.model_profile_ref} egress ${JSON.stringify(admitted.egress)}; no CONSENT_REQUIRED class on any profile; GET provider/consents: 0 items; snapshot provider.consent_revoke disabled ${row.reason_code} "${row.reason_detail}"`);

  /* The screen. */
  await page.getByRole("tab", { name: "Context" }).first().click();
  await page.locator("[data-provider-open]").first().click();
  const drawer = page.getByRole("dialog");
  const list = drawer.locator("[data-consent-list]");
  await expect(list).toBeVisible({ timeout: 60_000 });
  await expect(list).toContainText("no consent recorded for you in this workspace");
  await expect(list.locator("[data-consent]")).toHaveCount(0);
  await expect(list.getByRole("button", { name: "Revoke" })).toHaveCount(0);
  assertions.push(`Context › Provider drawer › consents: "no consent recorded for you in this workspace", no consent row, no Revoke control (same as the 0 items of GET provider/consents)`);
  await page.keyboard.press("Escape");

  /* The typed answers around it (API from the browser context; the screen offers neither). */
  const h = await headers(context);
  const create = await context.request.post(`${API}/provider/consents`, { headers: h, data: { session_id: sessionId, model_profile_ref: admitted.model_profile_ref, classes: ["SOURCE"], egress_policy_digest: consents.egress_policy_digest, idempotency_key: `p19d-consent-${NONCE}` } });
  expect(create.status()).toBe(422);
  expect((await create.json()).error.code).toBe("EGRESS_CLASS_NOT_CONSENTABLE");
  const revoke = await context.request.post(`${API}/provider/consents/egc_${NONCE}aaaaaaaaaaaa/revoke`, { headers: h, data: { session_id: sessionId, idempotency_key: `p19d-revoke-${NONCE}` } });
  const revokeText = await revoke.text();
  expect(revoke.status(), revokeText).toBeGreaterThanOrEqual(400);
  expect(revoke.status(), revokeText).toBeLessThan(500);
  assertions.push(`API, not a screen step: POST provider/consents SOURCE (ALLOWED) → 422 EGRESS_CLASS_NOT_CONSENTABLE, nothing recorded; POST provider/consents/{unknown}/revoke → ${revoke.status()} ${/"code":"([A-Z_]+)"/.exec(revokeText)?.[1] ?? ""}`);
  expect((await getJson(context, `${API}/provider/consents?session_id=${sessionId}`)).items).toEqual([]);
  await page.reload();
  await page.getByRole("tab", { name: "Context" }).first().click();
  await page.locator("[data-provider-open]").first().click();
  await expect(page.getByRole("dialog").locator("[data-consent-list]")).toContainText("no consent recorded for you in this workspace", { timeout: 60_000 });

  writeReceipt({ test_id: "QE-P19D-provider-consent", mapped_requirement_ids: [], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload(): the drawer reads the same absence", "GET provider/consents after the refused writes: 0 items"],
    expected_source_refs: ["GET provider/capabilities", "GET provider/consents", "GET sessions/{id}/snapshot provider.consent_revoke"],
    blocked_by: "cell · no egress policy rule with CONSENT_REQUIRED (config, not changeable in this pass): no consent can be created, so QF-SH-34 Revoke is not driven",
    limitation: "QF-SH-34 is NOT proven by this receipt (mapped_requirement_ids is empty on purpose): it records why Revoke cannot be reached on this cell" });
  await context.close();
});
