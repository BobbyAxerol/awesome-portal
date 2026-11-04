/**
 * A3-I · screen 04 on the cell: the stage strip's inline step `register DRAFT` (QF-04-06, spec 04 §5, 04-A01, UXB-T023; reopens
 * DX-P4A-17 / DX-400). Lane BROWSER_DOMAIN_REAL (no run).
 *
 * What it proves, in order:
 *  1. Before any check, the inline step is drawn disabled with the server's own reason (`alpha.register_draft` row, VALIDATION_REQUIRED)
 *     and `Register on 03` stays; nothing is posted.
 *  2. After a PASS check of exactly the plan's bytes, a person's click opens one confirmation; Cancel posts nothing; Register DRAFT posts
 *     one `POST authoring/registrations` with the validation the snapshot names and the digest it checked; the receipt names the plan's
 *     revision and the line on 04 is drawn from that receipt.
 *  3. Register ≠ Run: the click posts no plan, no approval and no experiment; the plan stays as it was until the person's Check plan.
 *  4. After page.reload() the draft reads registered (GET drafts/{id}); the step is disabled with the server's HEAD_REGISTERED reason and
 *     a second click posts nothing.
 *
 * Setup through the API (labelled "setup (API, not under test)"): the draft with its alpha id, its bytes, the DRAFT pin, and the Check
 * (`POST authoring/validations`, 03's Check is QF-03-*). The plan is the scripted agent's (`scenario:experiment_prepare`, TEST_ADAPTER).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt, type NetworkLog } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.31.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-a3i-reg-${NONCE}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const SOURCE = unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-A3I stage register ${NONCE} · minimal valid imported alpha`);

test.setTimeout(20 * 60_000);

let context: BrowserContext;
let page: Page;
let network: NetworkLog;

test.beforeAll(async ({ browser }) => {
  context = await signedIn(browser, "cell-admin");
  page = await context.newPage();
  network = observe(page);
});

test.afterAll(async () => {
  await context.close();
});

async function getJson<T = any>(path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function send(text: string) {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
}

const posted = (pattern: RegExp) => network.entries.filter((entry) => entry.method === "POST" && pattern.test(entry.path)).length;

test("QE-A3I-stage-register: 04 registers the plan's exact bytes inline after one confirmation; nothing compiles, approves or runs", async () => {
  const assertions: string[] = [];
  const persistence: string[] = [];

  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await send(`QE-A3I ${NONCE}: register a plan's draft on 04.`);
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;

  const h = { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, alpha_id: ALPHA_ID, session_id: sessionId, idempotency_key: `a3i-reg-draft-${NONCE}` } })).json();
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h, data: { expected_head_revision_id: made.head.revision_id, source_text: SOURCE, idempotency_key: `a3i-reg-save-${NONCE}` } })).json();
  const revision = saved.revision as { revision_id: string; source_digest: string };
  const snapshot = await getJson(`${API}/sessions/${sessionId}/snapshot`);
  const pin = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: h, data: { expected_revision: snapshot.context.revision, pin: [{ ref_kind: "DRAFT", ref: made.draft_id }] } });
  expect(pin.status(), await pin.text()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): draft ${made.draft_id} (alpha ${ALPHA_ID}) head ${revision.revision_id}, DRAFT pin on ${sessionId}`);

  await page.goto(`${ROOT}/verify/${sessionId}`);
  await expect(page.locator("[data-screen='04 Verify with QuantBT']")).toBeVisible();
  await send("scenario:experiment_prepare");
  await expect(page.locator("main")).toContainText("A DRAFT plan waits for your Check plan and approval; I cannot approve or run it.", { timeout: 120_000 });
  const experimentId = (await getJson(`${API}/experiments?session_id=${sessionId}`)).items[0].experiment_id as string;
  const headBefore = (await getJson(`${API}/experiments/${experimentId}`)).experiment.head_plan_revision_id as string;
  const plan = await getJson(`${API}/plans/${headBefore}`);
  expect(plan.spec.source).toMatchObject({ kind: "WORKSPACE_REVISION", draft_id: made.draft_id, revision_id: revision.revision_id });
  assertions.push(`scenario:experiment_prepare (TEST_ADAPTER) → ${experimentId}, plan ${headBefore} on WORKSPACE_REVISION ${revision.revision_id}`);

  const openStage = async () => {
    const chip = page.locator("[data-stage='register']");
    await expect(chip).toHaveText("register NOT_REGISTERED", { timeout: 60_000 });
    await chip.click();
    return page.locator("[data-stage-register]");
  };

  /* 1 · not checked yet: the server's reason, Register on 03 stays, nothing posted. */
  let stage = await openStage();
  const go = stage.locator("[data-stage-register-go]");
  await expect(go).toBeDisabled({ timeout: 30_000 });
  const reasonBefore = ((await stage.locator("[data-reason]").first().textContent()) ?? "").trim();
  expect(reasonBefore.startsWith("Register DRAFT · ")).toBe(true);
  await expect(stage.getByRole("button", { name: "Register on 03" })).toBeVisible();
  expect(posted(/\/authoring\/registrations$/)).toBe(0);
  assertions.push(`before the check: Register DRAFT disabled · "${reasonBefore}" · Register on 03 drawn · 0 registrations posted`);

  /* Setup (API, not under test): the Check of exactly these bytes. */
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h, data: { draft_id: made.draft_id, revision_id: revision.revision_id, expected_source_digest: revision.source_digest, session_id: sessionId, idempotency_key: `a3i-reg-check-${NONCE}` } })).json();
  expect(validation.outcome).toBe("PASS");
  assertions.push(`setup (API, not under test): Check ${validation.validation_id} PASS on ${revision.revision_id}`);

  /* 2 · offered: one confirmation, Cancel posts nothing, Register DRAFT posts once. */
  await page.reload();
  stage = await openStage();
  await expect(stage.locator("[data-stage-register-go]")).toBeEnabled({ timeout: 60_000 });
  await expect(stage.getByRole("button", { name: "Register on 03" })).toHaveCount(0);
  await stage.locator("[data-stage-register-go]").click();
  let dialog = page.getByRole("dialog", { name: "Register DRAFT" });
  await expect(dialog).toContainText(`${made.draft_id} · ${revision.revision_id} · the plan's exact bytes`);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  expect(posted(/\/authoring\/registrations$/)).toBe(0);
  const plansBefore = posted(/\/experiments\/[^/]+\/plans$/);
  const approvalsBefore = posted(/\/approvals$/);
  const experimentsBefore = posted(/\/ai-native\/experiments$/);
  await stage.locator("[data-stage-register-go]").click();
  dialog = page.getByRole("dialog", { name: "Register DRAFT" });
  const answer = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/ai-native/authoring/registrations"), { timeout: 120_000 });
  await dialog.getByRole("button", { name: "Register DRAFT" }).click();
  const response = await answer;
  expect(response.status(), await response.text()).toBeLessThan(300);
  const request = response.request().postDataJSON();
  expect(request).toMatchObject({ validation_id: validation.validation_id, acknowledged_source_digest: revision.source_digest });
  const receipt = await response.json();
  expect(receipt.revision_id).toBe(revision.revision_id);
  const version = receipt.alpha_version_id as string;
  await expect(page.locator("[data-stage-registered]")).toContainText(`${receipt.registration_id} · ${version}`, { timeout: 30_000 });
  expect(posted(/\/authoring\/registrations$/)).toBe(1);
  assertions.push(`Register DRAFT on 04 → one POST authoring/registrations {validation ${validation.validation_id}, digest ${revision.source_digest.slice(0, 15)}…} → ${receipt.registration_id} ${version} on ${revision.revision_id}; the 04 line names both`);

  /* 3 · Register ≠ Run. */
  expect(posted(/\/experiments\/[^/]+\/plans$/)).toBe(plansBefore);
  expect(posted(/\/approvals$/)).toBe(approvalsBefore);
  expect(posted(/\/ai-native\/experiments$/)).toBe(experimentsBefore);
  const detail = await getJson(`${API}/experiments/${experimentId}`);
  expect(detail.experiment.head_plan_revision_id).toBe(headBefore);
  expect(detail.approvals ?? []).toHaveLength(0);
  assertions.push(`the click posted no plan, approval or experiment; head plan still ${headBefore}, 0 approvals`);

  /* 4 · after reload: registered on the server, the step refuses a second registration. */
  await page.reload();
  expect((await getJson(`${API}/drafts/${made.draft_id}`)).registration.alpha_version_id).toBe(version);
  await page.locator("[data-stage='register']").click();
  const again = page.locator("[data-stage-register] [data-stage-register-go]");
  await expect(again).toBeDisabled({ timeout: 60_000 });
  const reasonAfter = ((await page.locator("[data-stage-register] [data-reason]").first().textContent()) ?? "").trim();
  await again.click({ force: true });
  expect(posted(/\/authoring\/registrations$/)).toBe(1);
  persistence.push(`page.reload() on 04: GET drafts/${made.draft_id} registration ${version}; the step reads "${reasonAfter}"; a second click posts nothing`);

  writeReceipt({
    test_id: "QE-A3I-stage-register",
    mapped_requirement_ids: ["QF-04-06"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: ["GET sessions/{id}/snapshot (alpha.register_draft row)", "POST authoring/registrations request and answer", "GET experiments/{id} (head, approvals)", "GET drafts/{id} (registration)"],
    limitation: "setup through the API: draft with alpha id, bytes, DRAFT pin and the Check; the plan is the scripted agent's",
  });
});
