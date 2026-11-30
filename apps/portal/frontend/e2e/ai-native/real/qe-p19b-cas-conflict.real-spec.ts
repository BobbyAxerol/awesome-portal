/**
 * QF-02-07 · Save source revision on its CAS base, and Reload on conflict (A2 §9.4), on the cell (S12-P19). Lane BROWSER_DOMAIN_REAL.
 *
 * Two tabs of one person hold the same head. The second tab saves first; the first tab's Save names its own base, the server answers 409 DRAFT_HEAD_CONFLICT,
 * the buffer stays, nothing is overwritten; the person's `Reload <dr>` replaces the buffer with the current head; a Save from there lands on the right base.
 *
 * Setup through the API (not under test): the draft, its source and the pin of the draft.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const SOURCE = unitWeight(TEMPLATE).replace('"""Minimal valid imported alpha', `"""QE-P19B cas ${NONCE} · minimal valid imported alpha`);

test.setTimeout(10 * 60_000);

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

const saveResponse = (page: Page) => page.waitForResponse((r) => r.request().method() === "POST" && /\/drafts\/[^/]+\/revisions$/.test(new URL(r.url()).pathname));

test("QE-P19B-cas-conflict: Save names its base; a moved head answers 409 with the buffer kept and nothing overwritten; Reload takes the head; the next Save lands on it", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P19B ${NONCE}: two tabs on one head.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshot = () => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  await expect.poll(async () => (await snapshot()).axes.task, { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p19b-cas-draft-${NONCE}` } })).json();
  const draftId = made.draft_id as string;
  const saved = await (await context.request.post(`${API}/drafts/${draftId}/revisions`, { headers: h, data: { expected_head_revision_id: made.head.revision_id, source_text: SOURCE, idempotency_key: `p19b-cas-save-${NONCE}` } })).json();
  const base = saved.revision.revision_id as string;
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: h, data: { expected_revision: (await snapshot()).context.revision, pin: [{ ref_kind: "DRAFT", ref: draftId }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): session ${sessionId}, draft ${draftId} head ${base}, pinned`);

  await page.reload();
  const editorA = page.locator("textarea[name='Source']");
  await expect(editorA).toHaveValue(SOURCE, { timeout: 30_000 });
  await expect(page.locator("[data-source-base]")).toContainText(base);
  const tabB = await context.newPage();
  const networkB = observe(tabB);
  await tabB.goto(`${ROOT}/write/${sessionId}`);
  const editorB = tabB.locator("textarea[name='Source']");
  await expect(editorB).toHaveValue(SOURCE, { timeout: 30_000 });

  /* Tab A types and does not save yet. */
  const textA = `${SOURCE}\n# tab A ${NONCE}\n`;
  await editorA.fill(textA);
  await expect(page.locator("[data-buffer-state='UNSAVED']")).toBeVisible();

  /* Tab B saves first. */
  const textB = `${SOURCE}\n# tab B ${NONCE}\n`;
  await editorB.fill(textB);
  const savedB = saveResponse(tabB);
  await tabB.getByRole("button", { name: "Save", exact: true }).click();
  const responseB = await savedB;
  expect(responseB.status()).toBe(201);
  expect((responseB.request().postDataJSON() as { expected_head_revision_id: string }).expected_head_revision_id).toBe(base);
  const headB = (await responseB.json()).revision.revision_id as string;
  await expect(tabB.locator("[data-buffer-state='SAVED']")).toBeVisible({ timeout: 30_000 });
  assertions.push(`tab B: Save → POST revisions 201 with expected_head_revision_id ${base} → head ${headB}`);

  /* Tab A saves on its old base: refused, kept, nothing overwritten. */
  const savedA = saveResponse(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const responseA = await savedA;
  const refused = await responseA.json();
  expect(responseA.status(), JSON.stringify(refused).slice(0, 300)).toBe(409);
  expect(refused.error.code).toBe("DRAFT_HEAD_CONFLICT");
  expect((responseA.request().postDataJSON() as { expected_head_revision_id: string }).expected_head_revision_id).toBe(base);
  const conflict = page.locator("[data-head-conflict]");
  await expect(conflict).toBeVisible({ timeout: 30_000 });
  await expect(conflict).toContainText(`head moved · current ${headB}`);
  await expect(conflict).toContainText("your buffer is kept · nothing was overwritten");
  await expect(editorA).toHaveValue(textA);
  const afterConflict = await getJson(context, `${API}/drafts/${draftId}`);
  expect(afterConflict.head.revision_id).toBe(headB);
  expect((await getJson(context, `${API}/drafts/${draftId}/revisions/${headB}`)).source_text).toBe(textB);
  assertions.push(`tab A: Save on ${base} → POST revisions 409 DRAFT_HEAD_CONFLICT; the screen says "${(await conflict.locator("span").first().textContent())?.trim()}"; the buffer keeps tab A's text; GET draft head ${headB}, its bytes are tab B's`);

  /* Reload on conflict. */
  await conflict.getByRole("button", { name: `Reload ${headB}`, exact: true }).click();
  await expect(editorA).toHaveValue(textB, { timeout: 30_000 });
  await expect(conflict).toHaveCount(0);
  await expect(page.locator("[data-source-base]")).toContainText(headB);
  await expect(page.locator("[data-buffer-state='SAVED']")).toBeVisible();
  assertions.push(`Reload ${headB} → the editor holds the head bytes, base ${headB}, state saved, the conflict line gone`);

  /* The next Save lands on the head it names. */
  const textC = `${textB}# after reload ${NONCE}\n`;
  await editorA.fill(textC);
  const savedC = saveResponse(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const responseC = await savedC;
  expect(responseC.status()).toBe(201);
  expect((responseC.request().postDataJSON() as { expected_head_revision_id: string }).expected_head_revision_id).toBe(headB);
  const headC = (await responseC.json()).revision.revision_id as string;
  await expect(page.locator("[data-buffer-state='SAVED']")).toBeVisible({ timeout: 30_000 });

  await page.reload();
  await expect(editorA).toHaveValue(textC, { timeout: 30_000 });
  await expect(page.locator("[data-source-base]")).toContainText(headC);
  const final = await getJson(context, `${API}/drafts/${draftId}`);
  expect(final.head.revision_id).toBe(headC);
  expect((await getJson(context, `${API}/drafts/${draftId}/revisions/${headC}`)).source_digest).toBe(final.head.source_digest);
  const history = ((await getJson(context, `${API}/drafts/${draftId}/revisions`)).items as { revision_id: string }[]).map((item) => item.revision_id);
  expect(history).toEqual(expect.arrayContaining([base, headB, headC]));
  assertions.push(`Save after Reload → POST revisions 201 on ${headB} → head ${headC}; after page.reload() the editor holds it; history lists ${base}, ${headB}, ${headC}`);

  writeReceipt({
    test_id: "QE-P19B-cas-conflict",
    mapped_requirement_ids: ["QF-02-07", "QE-T020"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: [...network.entries, ...networkB.entries],
    persistence_assertion_refs: [`page.reload(): the editor holds ${headC} from GET draft and GET revision`, `GET ${API}/drafts/{id}/revisions lists every revision`],
    expected_source_refs: [`GET ${API}/drafts/{id}`, `GET ${API}/drafts/{id}/revisions/{rid}`, "POST revisions responses (201, 409 DRAFT_HEAD_CONFLICT) and their request bodies"],
    limitation: "two tabs of one person; a second person's write would meet the same CAS, which this spec does not drive",
  });
  await context.close();
});
