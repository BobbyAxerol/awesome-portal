/**
 * The four screen 02 fixes of this pass, as a person meets them (S12-P19, QF-02-03, QF-02-01, QF-02-12, QF-02-33). Lane BROWSER_DOMAIN_REAL. The model is the scripted TEST_ADAPTER.
 *
 * Each test is the fixed behaviour of one defect the real lane found (S12-P19, DX-388).
 *
 * Setup through the API (not under test): the draft, its source, the pins of the draft and of a DATASET market context.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const SOURCE = unitWeight(TEMPLATE)
  .replace('"""Minimal valid imported alpha', `"""QE-P19B fixes ${NONCE} · minimal valid imported alpha`)
  .replace('"fast": {"kind": "int_range", "low": 5, "high": 20, "step": 1},', '"fast": {"kind": "fixed", "value": 10},')
  .replace('"slow": {"kind": "int_range", "low": 24, "high": 80, "step": 2},', '"slow": {"kind": "fixed", "value": 40},')
  .replace('"gate": {"kind": "float_range", "low": 0.002, "high": 0.02, "step": 0.002},', '"gate": {"kind": "fixed", "value": 0.006},');
const START = Date.UTC(2026, 6, 1);
const END = Date.UTC(2026, 6, 8);

test.setTimeout(10 * 60_000);

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

/** Setup (not under test): a session on 02 with a draft and a DATASET market context pinned. */
async function sessionWithDraft(page: Page, context: BrowserContext, tag: string) {
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P19B ${NONCE}: ${tag}.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshot = () => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const settled = () => expect.poll(async () => (await snapshot()).axes.task, { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  await settled();
  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p19b-fx-${tag}-${NONCE}` } })).json();
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h, data: { expected_head_revision_id: made.head.revision_id, source_text: SOURCE, idempotency_key: `p19b-fx-save-${tag}-${NONCE}` } })).json();
  const resolved = await context.request.post(`${API}/market-context/resolve`, { headers: h,
    data: { source_kind: "DATASET", dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h", range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END }, idempotency_key: `p19b-fx-mkt-${randomUUID()}` } });
  expect(resolved.status(), await resolved.text()).toBeLessThan(300);
  const binding = await resolved.json();
  const draftId = made.draft_id as string;
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: h,
    data: { expected_revision: (await snapshot()).context.revision, pin: [{ ref_kind: "DRAFT", ref: draftId }, { ref_kind: "MARKET", ref: (binding.binding_ref ?? binding.binding?.binding_ref) as string }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`scenario:authoring_propose draft=${draftId} line=fixed_${tag}`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  let proposalId = "";
  await expect.poll(async () => {
    proposalId = ((await getJson(context, `${API}/drafts/${draftId}/proposals`)).items as { proposal_id: string; state: string }[]).find((item) => item.state === "PROPOSED")?.proposal_id ?? "";
    return proposalId;
  }, { timeout: 180_000 }).toMatch(/^pp_/);
  await settled();
  await page.goto(`${ROOT}/write/${sessionId}`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  const card = page.locator(`[data-proposal-card='${proposalId}']`).filter({ has: page.locator("[data-proposal-actions]") }).first();
  await expect(card).toHaveAttribute("data-proposal-state", "PROPOSED", { timeout: 60_000 });
  return { sessionId, draftId, proposalId, base: saved.revision.revision_id as string, card };
}

test("QE-P19B-fe-review-diff-dock: Review diff and Review changes bring the Source tab into view from Inputs", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const { sessionId, proposalId, base, card } = await sessionWithDraft(page, context, "dock");

  const diff = page.locator("[data-diff-view]");
  await page.getByRole("tab", { name: "Inputs", exact: true }).click();
  await expect(diff).toHaveCount(0);
  await card.getByRole("button", { name: "Review diff", exact: true }).click();
  await expect(diff).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("tab", { name: "Source", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(diff.locator("[data-diff-sides]")).toHaveText(`${base} → ${proposalId}`);
  assertions.push(`the dock on Inputs · Review diff on ${proposalId} → the Source tab is selected and the diff ${base} → ${proposalId} is drawn`);

  await page.getByRole("button", { name: "Back to source", exact: true }).click();
  await page.getByRole("tab", { name: "Inputs", exact: true }).click();
  await page.getByRole("button", { name: "Review changes", exact: true }).click();
  await expect(diff).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("tab", { name: "Source", exact: true })).toHaveAttribute("aria-selected", "true");
  assertions.push("the dock on Inputs · the toolbar's Review changes → the same");

  await page.reload();
  await page.getByRole("tab", { name: "Inputs", exact: true }).click();
  await expect(diff).toHaveCount(0);
  await page.getByRole("button", { name: "Review changes", exact: true }).click();
  await expect(diff).toBeVisible({ timeout: 10_000 });
  await expect(diff.locator("[data-diff-sides]")).toHaveText(`${base} → ${proposalId}`);
  assertions.push(`after a reload the same control on Inputs draws the same diff ${base} → ${proposalId}: the proposal is the server's, the open dock is not kept`);

  writeReceipt({
    test_id: "QE-P19B-fe-review-diff-dock",
    mapped_requirement_ids: ["QF-02-03"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: [`after a reload Review changes draws ${base} → ${proposalId}`],
    expected_source_refs: [`GET ${API}/drafts/{id}/proposals`],
    limitation: `the tab and the open diff are view state and are not kept across a reload (session ${sessionId})`,
  });
  await context.close();
});

test("QE-P19B-fe-preview-words: Apply change on a DATASET context with readable bars queues the preview (A3 U-R5; the refusal words stay in unit tests)", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const { draftId, card } = await sessionWithDraft(page, context, "words");

  await expect(card.locator("[data-path-a-action='Apply change'] button")).toBeEnabled({ timeout: 30_000 });
  const preview = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/previews"));
  await card.locator("[data-path-a-action='Apply change'] button").click();
  /* A3 U-R5/U-R6 (DX-447, DX-456): a DATASET binding resolved with a pinned revision has readable bars, so the
     preview is queued instead of the old PREVIEW_BINDING_REQUIRED refusal; the refusal words are unit-tested
     (refusal.test.ts) for a binding bound before bars were readable. */
  const queued = await preview;
  const queuedBody = (await queued.json()) as { preview_id?: string };
  expect([200, 202], JSON.stringify(queuedBody).slice(0, 300)).toContain(queued.status()); // 200 = a reuse of a succeeded preview
  await expect(page.locator("[data-path-a-note='preview']").filter({ hasText: "not requested" })).toHaveCount(0); // the note is absent or says something else
  const listed = ((await getJson(context, `${API}/drafts/${draftId}/previews`)).items ?? []) as { preview_id: string }[];
  expect(listed.map((item) => item.preview_id)).toContain(queuedBody.preview_id);
  assertions.push(`in-card Apply change on a DATASET context → POST previews ${queued.status()} ${queuedBody.preview_id}; no "not requested" note; GET previews lists it`);

  writeReceipt({
    test_id: "QE-P19B-fe-preview-words",
    mapped_requirement_ids: ["QF-02-01"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: [`GET ${API}/drafts/{id}/previews: the queued preview`],
    expected_source_refs: ["POST previews body", `GET ${API}/drafts/{id}/previews`],
    limitation: "the refusal wording for a metadata-only DATASET binding is covered by refusal.test.ts, not on the cell",
  });
  await context.close();
});

test("QE-P19B-fe-formula-dataset: FORMULA runs with a DATASET context pinned, as its help promises: the readable bar columns, the binding sent (A3 U-R5)", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  await sessionWithDraft(page, context, "formula");

  await page.getByRole("button", { name: "Actions", exact: true }).click();
  await page.getByRole("group", { name: "Actions list" }).getByRole("button", { name: "Analyze this" }).click();
  const form = page.getByRole("form", { name: "Analyze this" });
  await form.getByRole("textbox", { name: "question" }).fill(`QE-P19B ${NONCE}: seven on a dataset context`);
  await form.locator("select").first().selectOption("FORMULA");
  await expect(form).toContainText(/declared inputs · bar columns of mkt_[a-z0-9]+ · open high low close volume/); // A3 U-R5: dataset bars are readable
  await form.getByRole("textbox", { name: "formula" }).fill("2*3+1");
  await form.getByRole("textbox", { name: "output name" }).fill("seven");
  const created = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/analyses"));
  await form.getByRole("button", { name: "Analyze this", exact: true }).click();
  const createdResponse = await created;
  const createdBody = await createdResponse.json();
  expect(createdResponse.status(), JSON.stringify(createdBody).slice(0, 300)).toBe(202);
  const sentBinding = (createdResponse.request().postDataJSON() as { spec: { inputs: { binding_ref: unknown } } }).spec.inputs.binding_ref;
  expect(sentBinding).toMatch(/^mkt_/);
  const analysisId = createdBody.analysis_id as string;
  await expect(page.locator(`[data-analysis-card='${analysisId}']`)).toHaveAttribute("data-analysis-status", "SUCCEEDED", { timeout: 180_000 });
  await page.reload();
  await expect(page.locator(`[data-analysis-card='${analysisId}']`)).toHaveAttribute("data-analysis-status", "SUCCEEDED", { timeout: 60_000 });
  expect((await getJson(context, `${API}/analyses/${analysisId}`)).status).toBe("SUCCEEDED");
  assertions.push(`FORMULA with a DATASET context pinned → POST analyses 202 ${analysisId}, binding_ref ${String(sentBinding)}; the card reads SUCCEEDED, also after page.reload() = GET analyses`);

  writeReceipt({
    test_id: "QE-P19B-fe-formula-dataset",
    mapped_requirement_ids: ["QF-02-12"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: ["page.reload(): the card", `GET ${API}/analyses/{id}`],
    expected_source_refs: [`GET ${API}/analyses/{id}`],
    limitation: "setup through the API is named in the assertions",
  });
  await context.close();
});

test("QE-P19B-fe-branch-moves: Branch to edit on a pinned registered draft moves the editor onto the child, editable, and a reload keeps it", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  type Entry = { draft_id: string; head: { revision_id: string }; registration: { state: string; locked?: boolean } };
  const sources = await getJson<{ drafts: { entries: Entry[] } }>(context, `${API}/authoring/sources`);
  const locked = sources.drafts.entries.find((entry) => entry.registration.state === "DRAFT" && entry.registration.locked === true)!;
  expect(locked, "a registered draft from an earlier spec").toBeTruthy();
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P19B ${NONCE}: branch moves.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 120_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context),
    data: { expected_revision: (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context.revision, pin: [{ ref_kind: "DRAFT", ref: locked.draft_id }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  await page.reload();
  await expect(page.locator("[data-source-editor='READ_ONLY']")).toBeVisible({ timeout: 30_000 });

  const posted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/drafts"));
  await page.getByRole("button", { name: "Branch to edit", exact: true }).click();
  const response = await posted;
  expect(response.status()).toBe(201);
  const child = (await response.json()) as Entry;
  await expect(page.locator("[data-source-editor='EDIT']"), "the editor moves to the child draft").toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-source-base]")).toContainText(child.head.revision_id);
  const pins = (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context.pinned_refs as { ref_kind: string; ref: string }[];
  expect(pins.filter((pin) => pin.ref_kind === "DRAFT").map((pin) => pin.ref)).toEqual([child.draft_id]);
  await page.reload();
  await expect(page.locator("[data-source-editor='EDIT']")).toBeVisible({ timeout: 30_000 });
  assertions.push(`Branch to edit on pinned ${locked.draft_id} → child ${child.draft_id}: the editor is editable on it, the DRAFT pin moved, also after page.reload()`);

  writeReceipt({
    test_id: "QE-P19B-fe-branch-moves",
    mapped_requirement_ids: ["QF-02-33"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: ["page.reload(): EDIT on the child", `GET ${API}/sessions/{id}/snapshot: the DRAFT pin`],
    expected_source_refs: [`GET ${API}/sessions/{id}/snapshot`],
    limitation: "setup through the API is named in the assertions",
  });
  await context.close();
});
