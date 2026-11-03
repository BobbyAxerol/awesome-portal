/**
 * A3-W3B · provider egress consent and its revoke on the cell (QF-SH-33, QF-SH-34). Lane BROWSER_DOMAIN_REAL. The model is the scripted
 * TEST_ADAPTER; every turn goes through the real gateway and its provider hooks.
 *
 * Own flag slot: `AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY` (a test-adapter hook; AI_NATIVE_EGRESS_POLICY stays empty) holds a TEST_ADAPTER-only
 * rule that marks CONVERSATION CONSENT_REQUIRED (every other class keeps the built-in TEST_ADAPTER verdict). With it, every turn of the actor
 * first waits for consent, so this spec runs alone in the slot (see S12_A3_W3B_ASBUILT §3).
 *
 * Proves, each against the server's own read:
 *  - the first turn fails EGRESS_CONSENT_REQUIRED (task WAITING_INPUT), nothing reaches the adapter; the snapshot names CONVERSATION missing
 *    and offers provider.consent; the conversation draws the consent card;
 *  - Allow for this provider: one POST provider/consents; GET provider/consents lists that consent (CONVERSATION, not revoked); the card says
 *    `allowed · egc_…`; its Retry turn sends the turn's retry and the retried attempt completes with the consent bound (binding row, read-only SQL);
 *  - Revoke (Context › Provider drawer, confirmation): one POST revoke; GET provider/consents shows it revoked; the next turn fails
 *    EGRESS_CONSENT_REQUIRED again and the card asks again, also after page.reload().
 *
 * Actor cell-researcher (QE-P19A-provider / QE-P19D-provider-consent assert cell-admin has no consent at all). Setup (API, not under test):
 * a valid consent of this actor under the slot's policy left by an earlier attempt is revoked first.
 */
import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page, type Response } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const PROFILE = "profile_test_adapter_a";
const CELL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");

test.setTimeout(15 * 60_000);

type Consent = { consent_id: string; classes: string[]; model_profile_ref: string; egress_policy_digest: string; revoked: { revocation_id: string } | null; state?: string };
type Event = { type: string; task_id: string | null; payload: Record<string, unknown> };

const pathOf = (url: string) => new URL(url).pathname;
const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });
const psql = async (sql: string) =>
  (await promisify(execFile)("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
    { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })).stdout.trim();

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function send(page: Page, text: string): Promise<Response> {
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(pathOf(r.url())));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  return response;
}

test("QE-W3B-egress-consent: a CONSENT_REQUIRED class waits for the person's Allow, the retried turn is admitted, and Revoke makes the next turn ask again", async ({ browser }) => {
  // cell-researcher: QE-P19A-provider and QE-P19D-provider-consent assert that cell-admin has no consent, so this spec's consent stays off that actor.
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/start`);
  await send(page, `QE-W3B consent ${NONCE}: a first turn.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshot = () => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const activity = async () => (await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items as Event[];
  const settled = () => expect.poll(async () => (await snapshot()).axes.task as string, { timeout: 120_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);

  /* The slot: the policy marks CONVERSATION CONSENT_REQUIRED for the TEST_ADAPTER profile. */
  const capabilities = await getJson(context, `${API}/provider/capabilities?session_id=${sessionId}`);
  const profile = (capabilities.profiles as { model_profile_ref: string; admitted: boolean; egress: Record<string, string> }[]).find((item) => item.model_profile_ref === PROFILE)!;
  expect(profile.admitted, "a CONSENT_REQUIRED CONVERSATION still admits the profile").toBe(true);
  expect(profile.egress.CONVERSATION, "this spec needs its flag slot (AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY, S12_A3_W3B_ASBUILT §3)").toBe("CONSENT_REQUIRED");
  assertions.push(`slot: GET provider/capabilities ${PROFILE} admitted, egress ${JSON.stringify(profile.egress)}, policy digest ${capabilities.egress_policy_digest}`);

  /* Setup (API, not under test): a consent an earlier attempt left valid is revoked, so the first turn waits. */
  const before = await getJson(context, `${API}/provider/consents?session_id=${sessionId}`);
  for (const old of (before.items as Consent[]).filter((item) => item.revoked === null && item.egress_policy_digest === capabilities.egress_policy_digest)) {
    const revoked = await context.request.post(`${API}/provider/consents/${old.consent_id}/revoke`, { headers: await headers(context), data: { session_id: sessionId, idempotency_key: `w3b-setup-${old.consent_id}` } });
    expect(revoked.status(), await revoked.text()).toBe(200);
    assertions.push(`setup: revoked ${old.consent_id} left by an earlier attempt`);
  }
  if ((before.items as Consent[]).some((item) => item.revoked === null && item.egress_policy_digest === capabilities.egress_policy_digest)) {
    await send(page, `QE-W3B consent ${NONCE}: a first turn after setup.`);
  }
  await settled();

  /* 1 · the turn waits for consent. */
  let events = await activity();
  const failedFirst = events.filter((event) => event.type === "turn.failed").at(-1)!;
  expect([failedFirst.payload.code, failedFirst.payload.consumer_action]).toEqual(["EGRESS_CONSENT_REQUIRED", "WAIT_USER"]);
  const firstTask = failedFirst.task_id!;
  expect(events.filter((event) => event.task_id === firstTask && event.type === "turn.started"), "nothing reached the adapter").toEqual([]);
  const waiting = await snapshot();
  expect(waiting.axes.task).toBe("WAITING_INPUT");
  expect(waiting.axes.provider.consent_missing_classes).toEqual(["CONVERSATION"]);
  const consentRow = (waiting.available_actions as { action_id: string; enabled: boolean; target_ref: string | null; reason_code: string }[]).find((item) => item.action_id === "provider.consent")!;
  expect([consentRow.enabled, consentRow.target_ref]).toEqual([true, PROFILE]);
  const card = page.locator(`[data-consent-card='${PROFILE}']`);
  await expect(card).toBeVisible({ timeout: 60_000 });
  await expect(card).toContainText("waiting for you");
  assertions.push(`first turn: turn.failed EGRESS_CONSENT_REQUIRED WAIT_USER, no turn.started; snapshot task WAITING_INPUT, consent_missing_classes ${JSON.stringify(waiting.axes.provider.consent_missing_classes)}, provider.consent enabled for ${consentRow.target_ref}; the consent card is drawn "${(await card.locator(".t").textContent())?.trim()}"`);

  /* 2 · Allow for this provider. */
  const allowPost = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/provider/consents`);
  await card.getByRole("button", { name: "Allow for this provider" }).click();
  const allowResponse = await allowPost;
  expect(allowResponse.status()).toBe(201);
  const consent = (await allowResponse.json()) as Consent;
  expect([consent.classes, consent.model_profile_ref, consent.revoked]).toEqual([["CONVERSATION"], PROFILE, null]);
  await expect(card.locator("[data-consent-allowed]")).toHaveText(`allowed · ${consent.consent_id}`, { timeout: 60_000 });
  const listed = (await getJson(context, `${API}/provider/consents?session_id=${sessionId}`)).items as Consent[];
  expect(listed.find((item) => item.consent_id === consent.consent_id)).toMatchObject({ classes: ["CONVERSATION"], revoked: null, egress_policy_digest: capabilities.egress_policy_digest });
  expect((await snapshot()).axes.provider.consent_missing_classes).toEqual([]);
  assertions.push(`Allow for this provider: one POST provider/consents 201 ${consent.consent_id}; GET provider/consents lists it (CONVERSATION, not revoked, this policy digest); snapshot consent_missing_classes []; the card says "allowed · ${consent.consent_id}"`);

  /* 3 · Retry turn on the card: the retried attempt is admitted. */
  const retryPost = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/turns\/trn_[a-z2-7]{20}\/retry$/.test(pathOf(r.url())));
  await card.getByRole("button", { name: "Retry turn" }).click();
  const retried = await retryPost;
  expect(retried.status(), await retried.text().catch(() => "")).toBe(202);
  const retryAttempt = ((await retried.json()) as { attempt: { attempt_id: string } }).attempt.attempt_id;
  await expect.poll(async () => (await activity()).some((event) => event.task_id === firstTask && event.type === "turn.completed"), { timeout: 120_000, intervals: [1_000] }).toBe(true);
  await settled();
  events = await activity();
  expect(events.some((event) => event.task_id === firstTask && event.type === "turn.started"), "the retried attempt reached the adapter").toBe(true);
  const bound = await psql(`SELECT model_profile_ref || ' ' || consent_ids::text FROM ai_native.provider_attempt_bindings WHERE attempt_id = '${retryAttempt}'`);
  expect(bound).toBe(`${PROFILE} ["${consent.consent_id}"]`);
  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText("I can discuss this without reading any data.", { timeout: 60_000 });
  assertions.push(`Retry turn on the consent card: POST turns/{id}/retry 202 ${retryAttempt}; turn.started and turn.completed for the task; binding row (read-only SQL) "${bound}"; the agent's reply is drawn`);

  /* 4 · Revoke in Context › Provider drawer. */
  await page.getByRole("tablist", { name: "Agent" }).getByRole("tab", { name: "Context", exact: true }).click();
  await page.locator("[data-provider-open]").click();
  const drawer = page.getByRole("dialog", { name: /Provider/ });
  const row = drawer.locator(`[data-consent='${consent.consent_id}']`);
  await expect(row).toHaveAttribute("data-consent-state", "VALID", { timeout: 60_000 });
  await row.getByRole("button", { name: "Revoke" }).click();
  const confirm = page.getByRole("dialog", { name: "Revoke consent" });
  await expect(confirm).toBeVisible();
  const revokePost = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${API}/provider/consents/${consent.consent_id}/revoke`);
  await confirm.locator("[data-confirm-go]").click();
  const revokeResponse = await revokePost;
  expect(revokeResponse.status()).toBe(200);
  const revokedBody = (await revokeResponse.json()) as Consent;
  expect(revokedBody.revoked).not.toBeNull();
  await expect(drawer.locator("[data-revoke-receipt]")).toBeVisible({ timeout: 30_000 });
  const afterRevoke = ((await getJson(context, `${API}/provider/consents?session_id=${sessionId}`)).items as Consent[]).find((item) => item.consent_id === consent.consent_id)!;
  expect(afterRevoke.revoked?.revocation_id).toBe(revokedBody.revoked!.revocation_id);
  assertions.push(`Revoke (drawer, confirmed): POST revoke 200, revocation ${revokedBody.revoked!.revocation_id}; GET provider/consents shows it revoked; the receipt line "${(await drawer.locator("[data-revoke-receipt]").textContent())?.trim()}"`);
  await page.keyboard.press("Escape");
  await page.getByRole("tablist", { name: "Agent" }).getByRole("tab", { name: "Conversation", exact: true }).click();

  /* 5 · the next turn asks again. */
  await send(page, `QE-W3B consent ${NONCE}: after the revoke.`);
  await settled();
  events = await activity();
  const failedAgain = events.filter((event) => event.type === "turn.failed").at(-1)!;
  expect(failedAgain.task_id).not.toBe(firstTask);
  expect(failedAgain.payload.code).toBe("EGRESS_CONSENT_REQUIRED");
  expect(events.filter((event) => event.task_id === failedAgain.task_id && event.type === "turn.started")).toEqual([]);
  const again = await snapshot();
  expect(again.axes.provider.consent_missing_classes).toEqual(["CONVERSATION"]);
  await expect(page.locator(`[data-consent-card='${PROFILE}']`)).toContainText("waiting for you", { timeout: 60_000 });
  await page.reload();
  await expect(page.locator(`[data-consent-card='${PROFILE}']`)).toContainText("waiting for you", { timeout: 60_000 });
  assertions.push(`next turn after the revoke: turn.failed EGRESS_CONSENT_REQUIRED, no turn.started; snapshot consent_missing_classes ${JSON.stringify(again.axes.provider.consent_missing_classes)}; the card asks again, also after page.reload()`);

  writeReceipt({
    test_id: "QE-W3B-egress-consent",
    mapped_requirement_ids: ["QF-SH-33", "QF-SH-34"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries,
    persistence_assertion_refs: ["GET provider/consents after Allow and after Revoke", "ai_native.provider_attempt_bindings consent_ids of the retried attempt (cell psql, read-only)", "page.reload(): the consent card from the snapshot"],
    expected_source_refs: ["GET provider/capabilities (the slot's policy)", "GET sessions/{id}/snapshot axes.provider and provider.consent", "GET sessions/{id}/activity turn.failed / turn.started / turn.completed", "GET provider/consents"],
    limitation: "the consentable class is set by the test adapter's TEST_ADAPTER-only egress policy hook of this flag slot; a native provider's classes are Bobby's (A3 §14.1)",
  });
  await context.close();
});
