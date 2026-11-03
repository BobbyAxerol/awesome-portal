/**
 * S12-P19 · p19c · screen 04 on the cell: the register stage of the stage strip on a plan of a workspace draft (QF-04-06, A2 §9.6, spec 04 §5).
 * Lane BROWSER_DOMAIN_REAL (no run). The draft and its context pin are setup through the API (not under test); the plan is the scripted agent's
 * (`scenario:experiment_prepare`, labelled TEST_ADAPTER). This spec drives the stage's `Register on 03` route (04 opens 03 on the exact revision, and
 * the Register DRAFT click there); A3-W3C: the inline `register DRAFT` step on 04 (A3-I, reopening DX-P4A-17) is asserted by QE-A3I-stage-register.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt, type NetworkLog } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.25.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-p19c-reg-${NONCE}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const SOURCE = unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-P19C register stage ${NONCE} · minimal valid imported alpha`);

test.describe.configure({ mode: "serial" });
test.setTimeout(20 * 60_000);

let context: BrowserContext;
let page: Page;
let network: NetworkLog;
let shared: { sessionId: string; draftId: string; revisionId: string; version: string; planId: string } | null = null;

test.beforeAll(async ({ browser }) => {
  context = await signedIn(browser, "cell-admin");
  page = await context.newPage();
  network = observe(page);
});

test.afterAll(async () => {
  await context.close();
});

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
}

test("QE-P19C-register-stage: 04's register stage names the unregistered revision and opens 03 on it; after Register DRAFT there the plan compiles on the registered version", async () => {
  const assertions: string[] = [];
  const persistence: string[] = [];

  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await send(page, `QE-P19C ${NONCE}: a plan on a workspace draft.`);
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;

  /* Setup (API, not under test): the draft, its bytes, the DRAFT pin the scripted scenario reads. */
  const h = { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p19c-regs-draft-${NONCE}` } })).json();
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h, data: { expected_head_revision_id: made.head.revision_id, source_text: SOURCE, idempotency_key: `p19c-regs-save-${NONCE}` } })).json();
  const revision = saved.revision as { revision_id: string; source_digest: string };
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const pin = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: h, data: { expected_revision: snapshot.context.revision, pin: [{ ref_kind: "DRAFT", ref: made.draft_id }] } });
  expect(pin.status(), await pin.text()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): draft ${made.draft_id} head ${revision.revision_id}, DRAFT pin on ${sessionId}`);

  await page.goto(`${ROOT}/verify/${sessionId}`);
  await expect(page.locator("[data-screen='04 Verify with QuantBT']")).toBeVisible();
  await send(page, "scenario:experiment_prepare");
  await expect(page.locator("main")).toContainText("A DRAFT plan waits for your Check plan and approval; I cannot approve or run it.", { timeout: 120_000 });
  const listed = await getJson(context, `${API}/experiments?session_id=${sessionId}`);
  const experimentId = listed.items[0].experiment_id as string;
  const detail = await getJson(context, `${API}/experiments/${experimentId}`);
  const plan = await getJson(context, `${API}/plans/${detail.experiment.head_plan_revision_id}`);
  expect(plan.spec.source.kind).toBe("WORKSPACE_REVISION");
  expect(plan.spec.source.revision_id).toBe(revision.revision_id);
  assertions.push(`scenario:experiment_prepare on 04 (TEST_ADAPTER) → ${experimentId}, plan ${plan.plan_revision_id} ${plan.compilation_status} on WORKSPACE_REVISION ${revision.revision_id}`);

  const open04Stage = async () => {
    const chip = page.locator("[data-stage='register']");
    await expect(chip).toHaveText("register NOT_REGISTERED", { timeout: 60_000 });
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("[data-stage-detail]")).toHaveText(`register · ${revision.revision_id} · workspace draft · Review registration on 03`);
    return page.locator("[data-stage-register]").getByRole("button", { name: "Register on 03" });
  };
  await page.reload();
  const link = await open04Stage();
  assertions.push(`after page.reload(): chip "register NOT_REGISTERED"; a click names ${revision.revision_id} and offers Register on 03`);
  persistence.push(`page.reload() on 04: the stage is drawn from plan ${plan.plan_revision_id} read again`);
  expect(await link.getAttribute("title")).toContain("nothing is registered here");
  const registrationsBefore = network.entries.filter((entry) => entry.method === "POST" && /registrations$/.test(entry.path)).length;
  await link.click();
  await page.waitForURL(new RegExp(`/refine/${sessionId}`), { timeout: 30_000 });
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  await expect(page.locator("[data-gate-line]").first()).toContainText(revision.revision_id, { timeout: 60_000 });
  expect(network.entries.filter((entry) => entry.method === "POST" && /registrations$/.test(entry.path)).length).toBe(registrationsBefore);
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Check candidate", { timeout: 30_000 });
  await expect(cta).toBeEnabled({ timeout: 30_000 });
  assertions.push(`Register on 03 → /refine/${sessionId} on ${revision.revision_id}; nothing registered by the link; CTA Check candidate`);

  const checked = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/validations"), { timeout: 300_000 });
  await cta.click();
  const checkResponse = await checked;
  const validation = await checkResponse.json();
  expect(checkResponse.request().postDataJSON().revision_id).toBe(revision.revision_id);
  expect(validation.outcome).toBe("PASS");
  await expect(cta).toHaveText("Review registration", { timeout: 30_000 });
  await cta.click();
  const review = page.locator("[data-refine-card='review']");
  await expect(review).toContainText(revision.revision_id);
  await review.getByRole("textbox", { name: "Alpha id" }).fill(ALPHA_ID);
  const registered = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/ai-native/authoring/registrations"), { timeout: 120_000 });
  await review.getByRole("button", { name: "Register DRAFT" }).click();
  const receipt = await (await registered).json();
  expect(receipt.revision_id).toBe(revision.revision_id);
  const version = receipt.alpha_version_id as string;
  await expect(page.locator("[data-refine-card='registered']")).toContainText(version, { timeout: 30_000 });
  assertions.push(`03: Check PASS, Register DRAFT on exactly ${revision.revision_id} → ${version} (DRAFT, ${receipt.lifecycle_state})`);

  /* Back on 04 the plan is still the one the agent made; the person's Check plan compiles it on the registered bytes. */
  await page.goto(`${ROOT}/verify/${sessionId}`);
  await expect(page.locator("[data-stage='register']")).toBeVisible({ timeout: 60_000 });
  const form = page.locator("fieldset[data-plan-inputs]");
  await expect(form).toBeVisible({ timeout: 60_000 });
  const PIN_VALUES: Record<string, string> = { fast: "10", slow: "40", gate: "0.006" };
  const typed: string[] = [];
  for (let round = 0; round < 3; round += 1) {
    for (const name of Object.keys(PIN_VALUES)) {
      const field = form.locator(`[data-plan-pin='${name}']`);
      if ((await field.count()) === 0 || typed.includes(name)) continue;
      await field.fill(PIN_VALUES[name]!);
      typed.push(name);
    }
    const compiled = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/experiments\/[^/]+\/plans$/.test(new URL(r.url()).pathname));
    await form.getByRole("button", { name: "Check plan", exact: true }).click();
    const answer = await compiled;
    expect(answer.status(), await answer.text()).toBeLessThan(300);
    const body = await answer.json();
    assertions.push(`Check plan round ${round + 1} → ${body.plan_revision_id} ${body.compilation_status}; missing ${JSON.stringify(body.missing).slice(0, 160)}`);
    if (body.compilation_status === "READY_TO_APPROVE") break;
    await page.waitForTimeout(1_000);
    if ((await form.count()) === 0) break;
  }
  await expect(page.locator("[data-header-cta] button").first()).toHaveText("Approve & run", { timeout: 60_000 });
  const head = await getJson(context, `${API}/plans/${(await getJson(context, `${API}/experiments/${experimentId}`)).experiment.head_plan_revision_id}`);
  expect(head.compilation_status).toBe("READY_TO_APPROVE");
  expect(head.nodes[0].requested_spec.alpha_binding).toEqual({ alpha_id: ALPHA_ID, alpha_version_id: version });
  assertions.push(`after registration 04 compiles ${head.plan_revision_id} READY_TO_APPROVE on ${version} (the node's alpha_binding), spec.source still ${head.spec.source.kind}; not approved, no run; what the chip says then is QE-P19C-register-stage-after`);
  shared = { sessionId, draftId: made.draft_id as string, revisionId: revision.revision_id, version, planId: head.plan_revision_id as string };
  await page.reload();
  await expect(page.locator("[data-header-cta] button").first()).toHaveText("Approve & run", { timeout: 60_000 });
  persistence.push(`page.reload() on 04: READY_TO_APPROVE on ${head.plan_revision_id}; GET drafts/${made.draft_id} carries ${version}`);
  expect((await getJson(context, `${API}/drafts/${made.draft_id}`)).registration.alpha_version_id).toBe(version);

  writeReceipt({
    test_id: "QE-P19C-register-stage",
    mapped_requirement_ids: ["QF-04-06"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: ["GET plans/{id} (spec.source)", "GET experiments/{id}", "POST authoring/validations and registrations requests and answers", "GET drafts/{id}"],
    limitation: "this path registers through Register on 03; the inline register DRAFT step on 04 is QE-A3I-stage-register; setup through the API: draft, bytes, DRAFT pin",
  });
});

/**
 * What 04 says once the bytes are registered: the chip, the detail and the header name the version, and Review setup opens.
 */
test("QE-P19C-register-stage-after: a plan compiled on registered bytes never reads NOT_REGISTERED on 04", async () => {
  expect(shared, "the test above registered the bytes").not.toBeNull();
  const { sessionId, revisionId, version, planId } = shared!;
  const assertions: string[] = [];
  await page.goto(`${ROOT}/verify/${sessionId}`);
  const chip = page.locator("[data-stage='register']");
  await expect(chip).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-header-cta] button").first()).toHaveText("Approve & run", { timeout: 60_000 });
  const chipText = ((await chip.textContent()) ?? "").trim();
  const identity = ((await page.locator("main").textContent()) ?? "").includes("workspace draft · not registered");
  await chip.click();
  const detail = ((await page.locator("[data-stage-detail]").textContent()) ?? "").trim();
  const reviewDisabled = await page.locator("[data-review-setup]").isDisabled();
  assertions.push(`plan ${planId} READY on ${version}: chip "${chipText}"; stage detail "${detail}"; header says not registered: ${identity}; Review setup disabled: ${reviewDisabled}; revision ${revisionId}`);
  expect(chipText, "the chip must not deny a registration the plan is bound to").toBe("register");
  expect(detail).toContain(version);
  expect(identity).toBe(false);
  expect(reviewDisabled).toBe(false);
  writeReceipt({
    test_id: "QE-P19C-register-stage-after",
    mapped_requirement_ids: ["QF-04-06"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries,
    persistence_assertion_refs: [`a fresh page.goto of 04 reads plan ${planId} from the server`],
    expected_source_refs: ["GET plans/{id} (nodes[0].requested_spec.alpha_binding)", "GET drafts/{id} (registration)"],
    limitation: "setup through the API is named in the assertions",
  });
});
