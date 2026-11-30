/**
 * S12-P19 · p19c · screen 04 on the cell: a plan head lost to another writer (QF-04-19, A2 §9.6 stale revision, QE-T027). Lane BROWSER_DOMAIN_REAL (no run).
 *
 * QE-P19C-plan-head: two tabs of the person hold the agent's DRAFT plan and press Check plan together: one moves the head, the other, asking on the old
 * revision, answers 409 PLAN_HEAD_CONFLICT, shows `plan moved` with one Reload plan, which re-reads and sends nothing.
 * QE-P19C-plan-superseded: a READY plan held by this tab is superseded by a labelled setup write. The click races `snapshot.invalidated`: either Approve & run
 * answers 409 PLAN_SUPERSEDED, or the tab read the new head first and sent no approval. Both end with no approval and no run; the receipt names the branch.
 * Setup through the API (not under test): the registered draft, its pin, and the write that supersedes the READY plan.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.26.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-p19c-head-${NONCE}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const SOURCE = unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-P19C plan head ${NONCE} · minimal valid imported alpha`);
const PIN_VALUES: Record<string, string> = { fast: "10", slow: "40", gate: "0.006" };

test.setTimeout(20 * 60_000);
test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
let network: ReturnType<typeof observe>;
let shared: { experimentId: string; h: Record<string, string>; second: string } | null = null;

test.afterAll(async () => {
  await context?.close();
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

const plansPosted = (page: Page) => page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/experiments\/[^/]+\/plans$/.test(new URL(r.url()).pathname), { timeout: 60_000 });

test("QE-P19C-plan-head: a Check plan on a lost head is refused, says plan moved, and Reload plan reads the head without sending anything", async ({ browser }) => {
  context = await signedIn(browser, "cell-admin");
  page = await context.newPage();
  network = observe(page);
  const other = await context.newPage();
  const otherNetwork = observe(other);
  const assertions: string[] = [];
  const persistence: string[] = [];

  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await send(page, `QE-P19C ${NONCE}: a plan in two tabs.`);
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;

  /* Setup (API, not under test). */
  const h = { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p19c-head-draft-${NONCE}` } })).json();
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h, data: { expected_head_revision_id: made.head.revision_id, source_text: SOURCE, idempotency_key: `p19c-head-save-${NONCE}` } })).json();
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h, data: { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `p19c-head-check-${NONCE}` } })).json();
  expect(validation.outcome, JSON.stringify(validation).slice(0, 300)).toBe("PASS");
  const registration = await context.request.post(`${API}/authoring/registrations`, { headers: h, data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA_ID, idempotency_key: `p19c-head-reg-${NONCE}` } });
  expect(registration.status(), await registration.text()).toBeLessThan(300);
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const pin = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: h, data: { expected_revision: snapshot.context.revision, pin: [{ ref_kind: "DRAFT", ref: made.draft_id }] } });
  expect(pin.status(), await pin.text()).toBeLessThan(300);

  await page.goto(`${ROOT}/verify/${sessionId}`);
  await expect(page.locator("[data-screen='04 Verify with QuantBT']")).toBeVisible();
  await send(page, "scenario:experiment_prepare");
  await expect(page.locator("main")).toContainText("A DRAFT plan waits for your Check plan and approval; I cannot approve or run it.", { timeout: 120_000 });
  const experimentId = (await getJson(context, `${API}/experiments?session_id=${sessionId}`)).items[0].experiment_id as string;
  const head = async () => (await getJson(context, `${API}/experiments/${experimentId}`)).experiment.head_plan_revision_id as string;
  const first = await head();
  assertions.push(`setup (API): a registered draft pinned; scenario:experiment_prepare (TEST_ADAPTER) → ${experimentId} plan ${first} DRAFT`);

  /* Both tabs read the DRAFT plan. */
  await page.reload();
  await other.goto(`${ROOT}/verify/${sessionId}`);
  const form = page.locator("fieldset[data-plan-inputs]");
  const otherForm = other.locator("fieldset[data-plan-inputs]");
  await expect(form).toBeVisible({ timeout: 60_000 });
  await expect(otherForm).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-context-panel]").or(page.locator("main")).first()).toContainText(first, { timeout: 60_000 });

  /* Check plan asks for the pins the compiler named; each tab types its own. The server's `snapshot.invalidated` moves an idle tab to the new head within
     a moment, so the two tabs press Check plan together: both ask on the same head, one compile wins it. */
  for (const [scope, fast] of [[form, "10"], [otherForm, "12"]] as const) {
    for (const [name, value] of Object.entries({ ...PIN_VALUES, fast })) await scope.locator(`[data-plan-pin='${name}']`).fill(value);
    await expect(scope.getByRole("button", { name: "Check plan", exact: true })).toBeEnabled({ timeout: 30_000 });
  }
  const answers = Promise.all([plansPosted(page), plansPosted(other)]);
  await Promise.all([form.getByRole("button", { name: "Check plan", exact: true }).click(), otherForm.getByRole("button", { name: "Check plan", exact: true }).click()]);
  const [mineAnswer, otherAnswer] = await answers;
  const statuses = [mineAnswer.status(), otherAnswer.status()].sort();
  expect(statuses[0], `one compile wins: ${statuses.join(", ")}`).toBeLessThan(300);
  expect(statuses[1], `the other is refused: ${statuses.join(", ")}`).toBe(409);
  const lost = mineAnswer.status() === 409 ? { page, answer: mineAnswer, won: otherAnswer, log: network } : { page: other, answer: otherAnswer, won: mineAnswer, log: otherNetwork };
  const refusedBody = await lost.answer.json();
  const second = (await lost.won.json()).plan_revision_id as string;
  expect(lost.answer.request().postDataJSON().expected_head_plan_revision_id).toBe(first);
  expect(lost.won.request().postDataJSON().expected_head_plan_revision_id).toBe(first);
  expect(refusedBody.error?.code).toBe("PLAN_HEAD_CONFLICT");
  expect(await head()).toBe(second);
  const block = lost.page.locator("[data-plan-head-conflict]");
  await expect(block).toContainText("plan moved");
  await expect(block).toContainText("experiments.prepare · 409 PLAN_HEAD_CONFLICT");
  await expect(block).toContainText("nothing was approved or compiled");
  assertions.push(`two tabs press Check plan on ${first} (fast 10 and fast 12): one compiles ${second}, the other answers 409 PLAN_HEAD_CONFLICT; block: "${((await block.textContent()) ?? "").trim().slice(0, 170)}"`);

  /* Reload plan: one re-read, no write. */
  const writesBefore = lost.log.entries.filter((entry) => entry.method !== "GET").length;
  const reread = lost.page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname === `${API}/experiments/${experimentId}`, { timeout: 30_000 });
  await block.getByRole("button", { name: "Reload plan" }).click();
  expect((await reread).status()).toBeLessThan(400);
  await expect(lost.page.locator("[data-plan-head-conflict]")).toHaveCount(0, { timeout: 30_000 });
  await expect(lost.page.locator("main")).toContainText(second, { timeout: 30_000 });
  await lost.page.waitForTimeout(2_000);
  expect(lost.log.entries.filter((entry) => entry.method !== "GET").length).toBe(writesBefore);
  assertions.push(`Reload plan → GET experiment, the block goes, the screen reads ${second}; no write was sent (no automatic retry)`);

  await lost.page.reload();
  await expect(lost.page.locator("main")).toContainText(second, { timeout: 60_000 });
  await expect(lost.page.locator("[data-plan-head-conflict]")).toHaveCount(0);
  const settled = await getJson(context, `${API}/experiments/${experimentId}`);
  expect(settled.experiment.head_plan_revision_id).toBe(second);
  expect(settled.approvals).toHaveLength(0);
  persistence.push(`page.reload(): the refused tab reads head ${second}, no block; GET experiments/{id}: head ${second}, no approval`);

  writeReceipt({
    test_id: "QE-P19C-plan-head",
    mapped_requirement_ids: ["QF-04-19", "QE-T027"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: [...network.entries, ...otherNetwork.entries], persistence_assertion_refs: persistence,
    expected_source_refs: ["POST experiments/{id}/plans answers (409 PLAN_HEAD_CONFLICT)", "GET experiments/{id}"],
    limitation: "setup through the API: registered draft, pin; the plans are the scripted agent's and the person's, no run made. Approve on a lost head is the separate QE-P19C-plan-superseded",
  });
  shared = { experimentId, h, second };
});

test("QE-P19C-plan-superseded: Approve & run on a superseded plan answers 409 PLAN_SUPERSEDED, says plan moved, and Reload plan reads the head", async () => {
  expect(shared).not.toBeNull();
  const { experimentId, h, second } = shared!;
  const assertions: string[] = [];
  const persistence: string[] = [];
  const startAt = network.entries.length;
  const head = async () => (await getJson(context, `${API}/experiments/${experimentId}`)).experiment.head_plan_revision_id as string;
  let lost: unknown = null;
  try {
    /* This tab reads the winning revision, READY. */
    const cta = page.locator("[data-header-cta] button").first();
    await page.reload();
    await expect(page.locator("main")).toContainText(second, { timeout: 60_000 });
    await expect(cta).toHaveText("Approve & run", { timeout: 60_000 });
    await expect(cta).toBeEnabled({ timeout: 30_000 });
    const ready = await head();
    const readyPlan = await getJson(context, `${API}/plans/${ready}`);

    /* Setup (API, not under test): another writer compiles a revision this page has not read; it has no pins, so nothing can be approved on it by accident.
       The write lands while this tab has no connection; the click comes as it returns. */
    const { pins: _pins, ...withoutPins } = readyPlan.spec as Record<string, unknown>;
    const approved = page.waitForResponse((r) => r.request().method() === "POST" && /\/experiments\/[^/]+\/approvals$/.test(new URL(r.url()).pathname), { timeout: 10_000 }).then((answer) => answer, () => null);
    await context.setOffline(true); // the tab misses the write (a lost connection, no response is altered); the API call is the other writer, outside the tabs
    const superseded = await context.request.post(`${API}/experiments/${experimentId}/plans`, { headers: h, data: { expected_head_plan_revision_id: ready, spec: { ...withoutPins, pins: {} }, idempotency_key: `p19c-head-super-${NONCE}` } });
    await context.setOffline(false);
    await cta.click({ force: true, timeout: 5_000 });
    expect(superseded.status(), await superseded.text()).toBeLessThan(300);
    const third = (await superseded.json()).plan_revision_id as string;
    const approveAnswer = await approved;
    /* Two honest outcomes of the same race: the click beats the tab's read (409), or the tab read the new head first and no approval was sent. */
    if (approveAnswer !== null) {
      const approveBody = await approveAnswer.json();
      expect(approveAnswer.request().postDataJSON().plan_revision_id).toBe(ready);
      expect(approveAnswer.status(), JSON.stringify(approveBody).slice(0, 300)).toBe(409);
      expect(approveBody.error?.code).toBe("PLAN_SUPERSEDED");
      const blockApprove = page.locator("[data-plan-head-conflict]");
      await expect(blockApprove).toContainText("experiments.approve · 409 PLAN_SUPERSEDED");
      assertions.push(`branch 409: READY ${ready}; a labelled API write made ${third}; Approve & run on ${ready} → 409 PLAN_SUPERSEDED; block "${((await blockApprove.textContent()) ?? "").trim().slice(0, 150)}"`);
      await blockApprove.getByRole("button", { name: "Reload plan" }).click();
      await expect(page.locator("[data-plan-head-conflict]")).toHaveCount(0, { timeout: 30_000 });
    } else {
      assertions.push(`branch read-first: READY ${ready}; a labelled API write made ${third}; the tab read the new head before the click, no approval was sent, so PLAN_SUPERSEDED was not shown on this run`);
    }
    await expect(page.locator("main")).toContainText(third, { timeout: 30_000 });
    await expect(page.locator("[data-header-cta] button").first()).toBeDisabled({ timeout: 30_000 }); // the new head has no pins: nothing to approve

    await page.reload();
    await expect(page.locator("main")).toContainText(third, { timeout: 60_000 });
    await expect(page.locator("[data-plan-head-conflict]")).toHaveCount(0);
    const final = await getJson(context, `${API}/experiments/${experimentId}`);
    expect(final.experiment.head_plan_revision_id).toBe(third);
    expect(final.approvals).toHaveLength(0);
    persistence.push(`page.reload(): 04 reads head ${third}; GET experiments/{id}: head ${third}, no approval, no run`);
  } catch (error) {
    lost = error;
    assertions.push(`not proven on this run: ${String(error).slice(0, 200)}`);
  }
  writeReceipt({
    test_id: "QE-P19C-plan-superseded",
    mapped_requirement_ids: ["QF-04-19"],
    lane: "BROWSER_DOMAIN_REAL",
    status: lost === null && test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries.slice(startAt), persistence_assertion_refs: persistence,
    expected_source_refs: ["POST experiments/{id}/approvals answer (409 PLAN_SUPERSEDED)", "GET experiments/{id}", "GET plans/{id}"],
    limitation: "timing-dependent: the write that supersedes the READY plan is an API setup call made while the tab is offline (context.setOffline, nothing stubbed); the assertions name which branch this run took, and only the 409 branch shows PLAN_SUPERSEDED",
  });
  if (lost !== null) throw lost;
});
