/**
 * QF-02-26 · Regenerate on the head (spec 02 §9 PROPOSAL_BASE_STALE) on the cell (S12-P19). Lane BROWSER_DOMAIN_REAL. The model is the scripted TEST_ADAPTER.
 *
 * The agent proposes on the head; the person saves another revision on 02, so the proposal's base is no longer the head. The card says so, Apply is closed
 * with the words, and `Regenerate on the head` sends one message that names the proposal and the current head. Nothing is forced: the head stays the person's.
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
const SOURCE = unitWeight(TEMPLATE).replace('"""Minimal valid imported alpha', `"""QE-P19B stale ${NONCE} · minimal valid imported alpha`);
const STALE = "source edited while proposal pending · re-check required";

test.setTimeout(10 * 60_000);

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function send(page: Page, text: string) {
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions\/[^/]+\/messages$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

test("QE-P19B-stale-regenerate: a proposal behind the head reads STALE, Apply closes with the words, Regenerate on the head sends one message naming it and the head", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P19B ${NONCE}: a proposal that goes stale.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshot = () => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const settled = () => expect.poll(async () => (await snapshot()).axes.task, { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  await settled();
  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p19b-st-draft-${NONCE}` } })).json();
  const draftId = made.draft_id as string;
  const saved = await (await context.request.post(`${API}/drafts/${draftId}/revisions`, { headers: h, data: { expected_head_revision_id: made.head.revision_id, source_text: SOURCE, idempotency_key: `p19b-st-save-${NONCE}` } })).json();
  const base = saved.revision.revision_id as string;
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: h, data: { expected_revision: (await snapshot()).context.revision, pin: [{ ref_kind: "DRAFT", ref: draftId }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): session ${sessionId}, draft ${draftId} head ${base}, pinned`);

  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  await send(page, `scenario:authoring_propose draft=${draftId}`);
  await settled();
  let proposalId = "";
  await expect.poll(async () => { proposalId = ((await getJson(context, `${API}/drafts/${draftId}/proposals`)).items as { proposal_id: string; state: string }[]).find((item) => item.state === "PROPOSED")?.proposal_id ?? ""; return proposalId; }, { timeout: 60_000 }).toMatch(/^pp_/);

  await page.goto(`${ROOT}/write/${sessionId}`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  const editor = page.locator("textarea[name='Source']");
  await expect(editor).toHaveValue(SOURCE, { timeout: 30_000 });
  const card = page.locator(`[data-proposal-card='${proposalId}']`).filter({ has: page.locator("[data-proposal-actions]") }).first();
  await expect(card).toHaveAttribute("data-proposal-state", "PROPOSED", { timeout: 60_000 });

  /* The person moves the head. */
  const edited = `${SOURCE}\n# the person's own edit ${NONCE}\n`;
  await editor.fill(edited);
  const written = page.waitForResponse((r) => r.request().method() === "POST" && /\/drafts\/[^/]+\/revisions$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const writeResponse = await written;
  expect(writeResponse.status()).toBe(201);
  const head = (await writeResponse.json()).revision.revision_id as string;

  await expect(card).toHaveAttribute("data-proposal-state", "STALE", { timeout: 60_000 });
  await expect(card).toContainText(STALE);
  await expect(page.locator("[data-header-cta] button")).toBeDisabled();
  await expect(page.locator("[data-header-cta] [data-reason]")).toHaveText(STALE);
  await expect(card.getByRole("button", { name: "Apply change", exact: true })).toHaveCount(0);
  const axis = (await snapshot()).axes.proposal;
  expect(axis?.state).toBe("STALE");
  assertions.push(`the person saves on 02 → head ${head}; the snapshot's proposal axis reads STALE; the card reads STALE with "${STALE}"; the header CTA is disabled with those words; the card offers no Apply change`);

  /* Regenerate. */
  const regenerate = card.getByRole("button", { name: "Regenerate on the head", exact: true });
  await expect(regenerate).toHaveAttribute("title", new RegExp(`never forces ${proposalId}`));
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/sessions/${sessionId}/messages`));
  await regenerate.click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  const sent = response.request().postDataJSON() as { text: string; attachments?: { ref_kind: string; ref: string }[]; refs?: { ref_kind: string; ref: string }[]; context_refs?: { ref_kind: string; ref: string }[] };
  const expectedText = `Regenerate the source change ${proposalId} on the current head ${head}.`;
  expect(sent.text).toBe(expectedText);
  await settled();
  const turns = page.locator("[data-turn][data-role='USER']");
  await expect(turns.last()).toContainText(expectedText, { timeout: 60_000 });
  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText(`A new proposal on the head waits for you; ${proposalId} stays closed.`, { timeout: 60_000 });
  assertions.push(`Regenerate on the head → POST messages ${response.status()} with "${expectedText}"; body keys ${Object.keys(sent).join(", ")}; the person's turn is drawn and the scripted turn answers that a new proposal waits and ${proposalId} stays closed`);

  await page.reload();
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await expect(page.locator("[data-turn][data-role='USER']").filter({ hasText: expectedText })).toHaveCount(1, { timeout: 60_000 });
  await expect(editor).toHaveValue(edited, { timeout: 30_000 });
  const after = await getJson(context, `${API}/drafts/${draftId}`);
  expect(after.head.revision_id).toBe(head);
  const proposalAfter = ((await getJson(context, `${API}/drafts/${draftId}/proposals`)).items as { proposal_id: string; state: string }[]).find((item) => item.proposal_id === proposalId);
  expect(proposalAfter?.state === "ACCEPTED", "nothing applied the stale proposal").toBe(false);
  assertions.push(`after page.reload(): the message is one turn; the head is still the person's ${head}; ${proposalId} reads ${proposalAfter?.state} on the server, not applied`);

  writeReceipt({
    test_id: "QE-P19B-stale-regenerate",
    mapped_requirement_ids: ["QF-02-26"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload(): the person's turn comes back once from the server", `GET ${API}/drafts/{id}: the head stays the person's`, `GET ${API}/drafts/{id}/proposals: the stale proposal was not applied`],
    expected_source_refs: [`GET ${API}/sessions/{id}/snapshot (axes.proposal)`, `GET ${API}/drafts/{id}`, `GET ${API}/drafts/{id}/proposals`, "POST messages request body"],
    limitation: "the message carries no scenario directive, so the scripted adapter answers in text and proposes nothing: a new proposal on the head is a model's work, not proven here",
  });
  await context.close();
});
