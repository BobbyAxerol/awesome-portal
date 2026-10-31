/**
 * QF-06-11 · capsule list, Older capsules paging, selection (A2 §9.8, CA-08). Lane BROWSER_DOMAIN_REAL (records of one alpha; no run is read or made).
 *
 *  - the Export capsule dialog's server selection: unticking a ref drops it from the exported manifest (GET exports/{id});
 *  - Details › receipts names that capsule's manifest;
 *  - Details › capsules: the first page, `Older capsules` to the next, `Newer capsules` back, each equal to the server's page; a reload.
 *
 * Setup through the API (not under test): the ALPHA pin, two records to select from, and the 20 exports that make a second page.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const PAGE_SIZE = 20;

test.setTimeout(20 * 60_000);

type Ref = { ref_kind: string; ref: string };

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function postJson(context: BrowserContext, path: string, data: unknown): Promise<any> {
  const response = await context.request.post(`${API}${path}`, { headers: await headers(context), data });
  expect(response.status(), `${path}: ${(await response.text()).slice(0, 400)}`).toBeLessThan(300);
  return response.json();
}

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[] }) {
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, ...body } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

async function newSession(page: Page, context: BrowserContext, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  return sessionId;
}

test("QE-P19D-capsule-list: the dialog's selection shapes the manifest; Details lists the capsules, Older and Newer page through the server's list", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");

  const items = (await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspace}&status=COMPLETED&limit=50`)).items as { run_id: string; binding?: { alpha_id?: string | null } | null }[];
  const run = items.find((item) => /^qe-p1[2-8]/.test(item.binding?.alpha_id ?? ""));
  expect(run).toBeTruthy();
  const alphaId = run!.binding!.alpha_id!;
  const sessionId = await newSession(page, context, `QE-P19D ${NONCE}: capsules.`);
  await patchContext(context, sessionId, { pin: [{ ref_kind: "ALPHA", ref: alphaId }, { ref_kind: "RUN", ref: run!.run_id }] });
  const first = await postJson(context, "/decisions", { alpha_id: alphaId, decision: "PAUSE", rationale: `QE-P19D ${NONCE}: capsule record one.`, refs: [], assessment_ids: [], idempotency_key: `p19d-cap-d1-${NONCE}` });
  assertions.push(`setup (API, not under test): ${sessionId} pins ALPHA ${alphaId} + RUN ${run!.run_id}; decision ${first.record_id} PROPOSED`);

  /* 1 · The dialog: the server's selection, one box unticked. */
  await page.goto(`${ROOT}/next/${sessionId}`);
  const decisionCard = page.locator(`[data-record='${first.record_id}'][data-next-card='decision']`);
  await expect(decisionCard).toBeVisible({ timeout: 60_000 });
  await decisionCard.locator("[data-control='card-export']").click();
  const dialog = page.getByRole("dialog", { name: "Export capsule" });
  await expect(dialog).toBeVisible();
  const picker = dialog.locator("[data-capsule-picker]");
  await expect(picker).toBeVisible({ timeout: 60_000 });
  const decisionsBox = picker.getByRole("checkbox", { name: /decisions · \d+ · included together/ });
  await expect(decisionsBox).toBeChecked();
  const line = dialog.locator("[data-capsule-refs]");
  const lineBefore = ((await line.textContent()) ?? "").trim();
  await decisionsBox.uncheck();
  await expect(decisionsBox).not.toBeChecked();
  const lineAfter = ((await line.textContent()) ?? "").trim();
  expect(lineAfter).not.toBe(lineBefore);
  await decisionsBox.check();
  const exportedOne = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/capsules/exports`);
  await dialog.getByRole("button", { name: "Export capsule" }).click();
  const responseOne = await exportedOne;
  expect(responseOne.status(), await responseOne.text()).toBeLessThan(300);
  const withDecisions = await responseOne.json();
  const manifestOne = await getJson(context, `${API}/capsules/exports/${withDecisions.capsule_id}`);
  expect(JSON.stringify(manifestOne.refs)).toContain(first.record_id);
  await expect(page.locator("[data-capsule-receipt]")).toContainText(withDecisions.capsule_id, { timeout: 30_000 });

  await decisionCard.locator("[data-control='card-export']").click();
  await expect(picker).toBeVisible({ timeout: 60_000 });
  await picker.getByRole("checkbox", { name: /decisions · \d+ · included together/ }).uncheck();
  const exportedTwo = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/capsules/exports`);
  await dialog.getByRole("button", { name: "Export capsule" }).click();
  const responseTwo = await exportedTwo;
  expect(responseTwo.status(), await responseTwo.text()).toBeLessThan(300);
  const withoutDecisions = await responseTwo.json();
  const manifestTwo = await getJson(context, `${API}/capsules/exports/${withoutDecisions.capsule_id}`);
  expect(JSON.stringify(manifestTwo.refs)).not.toContain(first.record_id);
  expect((manifestTwo.refs as unknown[]).length).toBeLessThan((manifestOne.refs as unknown[]).length);
  assertions.push(`Export capsule dialog: the server's selection ("${lineBefore}"); decisions ticked → ${withDecisions.capsule_id} with ${(manifestOne.refs as unknown[]).length} refs including ${first.record_id}; unticked ("${lineAfter}") → ${withoutDecisions.capsule_id} with ${(manifestTwo.refs as unknown[]).length} refs without it (GET exports/{id})`);

  /* 2 · Details › receipts: the manifest of the capsule made in this view. */
  await page.locator("[data-open-details]").click();
  const drawer = page.getByRole("dialog", { name: "Details" });
  await expect(drawer.locator("section[aria-label='receipts']")).toContainText(`${(manifestTwo.refs as unknown[]).length} refs · redactions ${manifestTwo.redactions.count}`, { timeout: 60_000 });
  assertions.push(`Details › receipts › manifest of the last export: "${(manifestTwo.refs as unknown[]).length} refs · redactions ${manifestTwo.redactions.count}" = GET exports/{id}`);
  await page.keyboard.press("Escape");

  /* 3 · A second page (setup) and the paging on the screen. */
  for (let index = 0; index < PAGE_SIZE - 1; index += 1) {
    await postJson(context, "/capsules/exports", { session_id: sessionId, selection: { alpha_id: alphaId, experiment_ids: [], run_ids: [], record_ids: [], include_decisions: true }, target: "WORKSPACE_DOWNLOAD", idempotency_key: `p19d-cap-${index}-${NONCE}` });
  }
  type Listed = { items: { capsule_id: string }[]; next_cursor: string | null; complete: boolean };
  const firstPage = await getJson<Listed>(context, `${API}/capsules/exports?session_id=${sessionId}`);
  expect(firstPage.items).toHaveLength(PAGE_SIZE);
  expect(firstPage.next_cursor).toBeTruthy();
  const secondPage = await getJson<Listed>(context, `${API}/capsules/exports?session_id=${sessionId}&cursor=${encodeURIComponent(firstPage.next_cursor!)}`);
  expect(secondPage.items.length).toBeGreaterThan(0);
  expect(secondPage.items.map((item) => item.capsule_id)).toContain(withDecisions.capsule_id);
  await page.reload();
  await page.locator("[data-open-details]").click();
  const capsules = drawer.locator("section[aria-label='capsules']");
  const drawnIds = async () => (await capsules.locator(".an-kv .k").allTextContents()).map((text) => text.trim()).filter((text) => text.startsWith("cap"));
  await expect.poll(drawnIds, { timeout: 60_000 }).toEqual(firstPage.items.map((item) => item.capsule_id));
  await expect(capsules.locator("[data-capsules-newer]")).toHaveCount(0);
  await capsules.getByRole("button", { name: "Older capsules" }).click();
  await expect.poll(drawnIds, { timeout: 60_000 }).toEqual(secondPage.items.map((item) => item.capsule_id));
  await expect(capsules.getByRole("button", { name: "Older capsules" })).toHaveCount(0);
  await capsules.locator("[data-capsules-newer]").click();
  await expect.poll(drawnIds, { timeout: 60_000 }).toEqual(firstPage.items.map((item) => item.capsule_id));
  assertions.push(`Details › capsules after page.reload(): ${PAGE_SIZE} rows, the server's first page in order, no Newer; Older capsules → the ${secondPage.items.length} older rows of the cursor page (${withDecisions.capsule_id} among them), Older gone; Newer capsules → the first page again`);

  writeReceipt({ test_id: "QE-P19D-capsule-list", mapped_requirement_ids: ["QF-06-11"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload() of 06: Details › capsules from the server", "GET capsules/exports/{id} of each export"],
    expected_source_refs: ["GET capsules/exports?session_id (first page)", "GET capsules/exports?session_id&cursor (second page)", "GET capsules/exports/{id} (manifest)"],
    limitation: `${PAGE_SIZE - 1} of the exports are setup through the API; the selection here is the Export dialog's, and Details names the manifest of the capsule made in that view; a list row's own select is QE-P22A-capsule-selection` });
  await context.close();
});
