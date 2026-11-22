/**
 * Screen 02 Path A on the cell (S12-P19, QF-02-01, QF-02-03, QF-02-24). Lane BROWSER_DOMAIN_REAL. The model is the scripted TEST_ADAPTER.
 *
 * The person reviews the agent's proposal in the dock (Review diff on the card, Review changes in the toolbar, Back to source, hunk fold), applies one
 * proposal with the header CTA and the next with the card's own button, reads the head and the history after a reload, then follows the Next line to 03 on
 * the exact head revision. The hunk arrows are drawn only for two or more hunks: a scripted proposal replaces one line, so they are driven on 03's Source
 * tab, the same DiffView, between two saved revisions.
 *
 * Setup through the API (not under test): the draft, its source, the pins of the draft and of a DATASET market context.
 * Proposals are asked for with the person's directive on 03 (a 03 Send is an AUTHORING task).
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
/* Every parameter fixed, so the preview Apply asks for carries its pins and the request reaches the server (a range would stop at "pins required"). */
const SOURCE = unitWeight(TEMPLATE)
  .replace('"""Minimal valid imported alpha', `"""QE-P19B apply ${NONCE} · minimal valid imported alpha`)
  .replace('"fast": {"kind": "int_range", "low": 5, "high": 20, "step": 1},', '"fast": {"kind": "fixed", "value": 10},')
  .replace('"slow": {"kind": "int_range", "low": 24, "high": 80, "step": 2},', '"slow": {"kind": "fixed", "value": 40},')
  .replace('"gate": {"kind": "float_range", "low": 0.002, "high": 0.02, "step": 0.002},', '"gate": {"kind": "fixed", "value": 0.006},');
const START = Date.UTC(2026, 6, 1);
const END = Date.UTC(2026, 6, 8);

test.setTimeout(20 * 60_000);

type Revision = { revision_id: string; kind: string; proposal_id: string | null; source_text: string; source_digest: string };
type Proposal = { proposal_id: string; state: string; base_revision_id: string; candidate_text: string; resulting_revision_id: string | null };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function send(page: Page, text: string) {
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

test("QE-P19B-apply-review: Review diff, Review changes and Back to source show the server's bytes; the header CTA and the card's button each apply; Next opens 03 on the exact head", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P19B ${NONCE}: proposals on a source.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshot = () => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const settled = () => expect.poll(async () => (await snapshot()).axes.task, { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  await settled();

  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p19b-ap-draft-${NONCE}` } })).json();
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h, data: { expected_head_revision_id: made.head.revision_id, source_text: SOURCE, idempotency_key: `p19b-ap-save-${NONCE}` } })).json();
  const base = saved.revision.revision_id as string;
  const resolved = await context.request.post(`${API}/market-context/resolve`, { headers: h,
    data: { source_kind: "DATASET", dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h", range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END }, idempotency_key: `p19b-ap-mkt-${randomUUID()}` } });
  expect(resolved.status(), await resolved.text()).toBeLessThan(300);
  const binding = await resolved.json();
  const draftId = made.draft_id as string;
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: h,
    data: { expected_revision: (await snapshot()).context.revision, pin: [{ ref_kind: "DRAFT", ref: draftId }, { ref_kind: "MARKET", ref: (binding.binding_ref ?? binding.binding?.binding_ref) as string }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): session ${sessionId}, draft ${draftId} head ${base}, pins DRAFT + a DATASET market context`);

  const proposals = async () => ((await getJson(context, `${API}/drafts/${draftId}/proposals`)).items ?? []) as { proposal_id: string; state: string }[];
  const propose = async (line: string, known: string[]): Promise<Proposal> => {
    await page.goto(`${ROOT}/refine/${sessionId}`);
    await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
    await send(page, `scenario:authoring_propose draft=${draftId} line=${line}`);
    await settled();
    let id = "";
    await expect.poll(async () => { id = (await proposals()).find((item) => !known.includes(item.proposal_id) && item.state === "PROPOSED")?.proposal_id ?? ""; return id; }, { timeout: 60_000 }).toMatch(/^pp_/);
    return getJson<Proposal>(context, `${API}/proposals/${id}`);
  };
  const open02 = async () => {
    await page.goto(`${ROOT}/write/${sessionId}`);
    await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  };
  const liveCard = (id: string) => page.locator(`[data-proposal-card='${id}']`).filter({ has: page.locator("[data-proposal-actions]") }).first();

  /* Review: the card's Review diff, Back to source, the toolbar's Review changes. */
  const first = await propose("first_line_a", []);
  expect(first.base_revision_id).toBe(base);
  await open02();
  const card = liveCard(first.proposal_id);
  await expect(card).toHaveAttribute("data-proposal-state", "PROPOSED", { timeout: 60_000 });
  const editor = page.locator("textarea[name='Source']");
  await expect(editor).toHaveValue(SOURCE, { timeout: 30_000 });
  await card.getByRole("button", { name: "Review diff", exact: true }).click();
  const diff = page.locator("[data-diff-view]");
  await expect(diff).toBeVisible();
  await expect(editor).toHaveCount(0);
  await expect(diff.locator("[data-diff-sides]")).toHaveText(`${base} → ${first.proposal_id}`);
  const baseRevision = await getJson<Revision>(context, `${API}/drafts/${draftId}/revisions/${base}`);
  const baseLines = baseRevision.source_text.split("\n");
  const candidateLines = first.candidate_text.split("\n");
  const removed = baseLines.filter((line, index) => line !== candidateLines[index]);
  const added = candidateLines.filter((line, index) => line !== baseLines[index]);
  await expect(diff.locator("[data-diff-stats]")).toHaveText(`+${added.length} −${removed.length} lines`);
  await expect(diff.locator("[data-diff-op='DEL'] .t")).toHaveText(removed);
  await expect(diff.locator("[data-diff-op='ADD'] .t")).toHaveText(added);
  assertions.push(`Review diff on ${first.proposal_id} → the dock shows ${base} → ${first.proposal_id}, "+${added.length} −${removed.length} lines", the removed and added lines equal GET revision vs GET proposal candidate_text`);

  const hunkHead = diff.getByRole("button", { name: /^hunk 1 · / });
  await hunkHead.click();
  await expect(hunkHead).toHaveAttribute("aria-expanded", "false");
  await expect(diff.locator("[data-diff-op]")).toHaveCount(0);
  await hunkHead.click();
  await expect(diff.locator("[data-diff-op]")).toHaveCount(added.length + removed.length);
  assertions.push(`the hunk header folds and unfolds its lines ("${(await hunkHead.textContent())?.trim()}")`);

  await page.getByRole("button", { name: "Back to source", exact: true }).click();
  await expect(diff).toHaveCount(0);
  await expect(editor).toHaveValue(SOURCE);
  const toolbar = page.getByRole("group", { name: "Editor toolbar" });
  await toolbar.getByRole("button", { name: "Review changes", exact: true }).click();
  await expect(diff).toBeVisible();
  await expect(diff.locator("[data-diff-sides]")).toHaveText(`${base} → ${first.proposal_id}`);
  await toolbar.getByRole("button", { name: "Review changes", exact: true }).click();
  await expect(diff).toHaveCount(0);
  await expect(editor).toHaveValue(SOURCE);
  assertions.push("Back to source → the editor holds the head bytes; Review changes in the toolbar opens the same diff and closes it again");

  /* Header CTA. */
  const headerCta = page.locator("[data-header-cta] button");
  await expect(headerCta).toHaveText("Apply change");
  await expect(headerCta).toBeEnabled({ timeout: 30_000 });
  const applied = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/proposals/${first.proposal_id}/apply`));
  await headerCta.click();
  const applyResponse = await applied;
  const applyBody = await applyResponse.json();
  expect(applyResponse.status(), JSON.stringify(applyBody).slice(0, 300)).toBe(201);
  const headA = applyBody.revision.revision_id as string;
  await expect(editor).toHaveValue(first.candidate_text, { timeout: 30_000 });
  expect((await getJson(context, `${API}/drafts/${draftId}`)).head.revision_id).toBe(headA);
  const revisionA = await getJson<Revision>(context, `${API}/drafts/${draftId}/revisions/${headA}`);
  expect(revisionA.proposal_id).toBe(first.proposal_id);
  expect(revisionA.source_text).toBe(first.candidate_text);
  await expect(page.locator("[data-header-cta] [data-reason]")).toHaveText("applied · next: check in 03", { timeout: 30_000 });
  await expect(liveCard(first.proposal_id)).toHaveAttribute("data-proposal-state", "APPLIED", { timeout: 30_000 });
  assertions.push(`header CTA Apply change → POST apply ${applyResponse.status()} → head ${headA}: GET revision kind ${revisionA.kind}, proposal ${revisionA.proposal_id}, bytes = the candidate; the editor shows them; the CTA reads "applied · next: check in 03"; the card APPLIED`);

  /* POST previews after Apply: asked only with a market pin. A3 U-R5/U-R6 (DX-447, DX-456): a DATASET binding with a
     pinned revision has readable bars, so the preview is queued instead of the old PREVIEW_BINDING_REQUIRED refusal. */
  await expect.poll(() => network.entries.filter((entry) => entry.method === "POST" && entry.path.endsWith("/ai-native/previews")).map((entry) => entry.status), { timeout: 30_000 })
    .toEqual([expect.any(Number)]);
  const previewPosts = network.entries.filter((entry) => entry.method === "POST" && entry.path.endsWith("/ai-native/previews"));
  expect([200, 202]).toContain(previewPosts[0]!.status);
  await expect(page.locator("[data-path-a-note='preview']").filter({ hasText: "not requested" })).toHaveCount(0); // the note is absent or says something else
  const listedPreviews = ((await getJson(context, `${API}/drafts/${draftId}/previews`)).items ?? []) as unknown[];
  expect(listedPreviews.length).toBeGreaterThan(0);
  assertions.push(`after Apply with a DATASET market pin: POST previews ${previewPosts[0]!.status} once; no "not requested" note; GET previews lists ${listedPreviews.length} (dataset bars readable, A3 U-R5)`);

  await page.reload();
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await expect(editor).toHaveValue(first.candidate_text, { timeout: 30_000 });
  await expect(page.locator("[data-header-cta] [data-reason]")).toHaveText("applied · next: check in 03", { timeout: 30_000 });
  const history = ((await getJson(context, `${API}/drafts/${draftId}/revisions`)).items ?? []) as { revision_id: string }[];
  expect(history.map((item) => item.revision_id)).toEqual(expect.arrayContaining([base, headA]));
  expect((await proposals()).find((item) => item.proposal_id === first.proposal_id)?.state).toBe("ACCEPTED");
  await expect(page.locator(`[data-proposal-card='${first.proposal_id}']`).first()).toHaveAttribute("data-proposal-state", "APPLIED", { timeout: 30_000 });
  persistence.push(`page.reload() after the header Apply: the editor holds ${headA}, the CTA and the card read applied, GET revisions lists ${base} and ${headA}, GET proposals ACCEPTED`);

  /* Next line → 03 with the exact head. */
  const next = page.locator("[data-next-refine]");
  await expect(next).toHaveText("Next: check the candidate → 03 Refine", { timeout: 30_000 });
  const head = (await getJson(context, `${API}/drafts/${draftId}`)).head;
  expect(await next.getAttribute("title")).toBe(`opens 03 Refine on ${headA} · ${head.source_digest}`);
  await next.click();
  await page.waitForURL(new RegExp(`/refine/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  const entryState = await page.evaluate(() => (window.history.state as { usr?: unknown })?.usr ?? null) as { source_ref?: { kind: string; draft_id: string; revision_id: string; digest: string } } | null;
  expect(entryState?.source_ref).toEqual({ kind: "WORKSPACE_REVISION", draft_id: draftId, revision_id: headA, digest: head.source_digest });
  await expect(page.locator("[data-source-base]").first()).toContainText(headA, { timeout: 30_000 });
  await page.reload();
  await expect(page.locator("[data-source-base]").first()).toContainText(headA, { timeout: 30_000 });
  persistence.push(`03 after page.reload() still names ${headA}`);
  assertions.push(`Next: check the candidate → 03 Refine → /refine/${sessionId}; the route state carries WORKSPACE_REVISION ${headA} with its digest = GET draft head; 03's editor base reads ${headA}`);

  /* The card's own Apply change on a second proposal. */
  const second = await propose("first_line_b", [first.proposal_id]);
  expect(second.base_revision_id).toBe(headA);
  await open02();
  const card2 = liveCard(second.proposal_id);
  await expect(card2).toHaveAttribute("data-proposal-state", "PROPOSED", { timeout: 60_000 });
  const inCard = card2.locator("[data-path-a-action='Apply change'] button");
  await expect(inCard).toBeEnabled({ timeout: 30_000 });
  await expect(inCard).toHaveAttribute("title", new RegExp(second.proposal_id));
  const applied2 = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/proposals/${second.proposal_id}/apply`));
  await inCard.click();
  const applyResponse2 = await applied2;
  const applyBody2 = await applyResponse2.json();
  expect(applyResponse2.status(), JSON.stringify(applyBody2).slice(0, 300)).toBe(201);
  const headB = applyBody2.revision.revision_id as string;
  await expect(editor).toHaveValue(second.candidate_text, { timeout: 30_000 });
  await expect(liveCard(second.proposal_id)).toContainText(headB, { timeout: 30_000 });
  await page.reload();
  await expect(editor).toHaveValue(second.candidate_text, { timeout: 30_000 });
  const finalDraft = await getJson(context, `${API}/drafts/${draftId}`);
  expect(finalDraft.head.revision_id).toBe(headB);
  const finalHistory = ((await getJson(context, `${API}/drafts/${draftId}/revisions`)).items ?? []) as { revision_id: string }[];
  expect(finalHistory.map((item) => item.revision_id)).toEqual(expect.arrayContaining([base, headA, headB]));
  persistence.push(`page.reload() after the card's Apply: head ${headB}, history lists ${base}, ${headA}, ${headB}`);
  assertions.push(`the card's Apply change on ${second.proposal_id} (base ${headA}) → POST apply ${applyResponse2.status()} → head ${headB}; the card names the checkpoint; history keeps every revision`);

  /* The hunk arrows on 03's Source tab (the same DiffView), two changed lines far apart. */
  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  const refineEditor = page.locator("textarea[name='Source']");
  await expect(refineEditor).toHaveValue(second.candidate_text, { timeout: 30_000 });
  const lines = second.candidate_text.split("\n");
  const twoHunks = [`# hunk one ${NONCE}`, ...lines.slice(1, lines.length - 3), `# hunk two ${NONCE}`, ...lines.slice(lines.length - 2)].join("\n");
  await refineEditor.fill(twoHunks);
  const written = page.waitForResponse((r) => r.request().method() === "POST" && /\/drafts\/[^/]+\/revisions$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect((await written).status()).toBeLessThan(300);
  const refineDiff = page.locator("[data-diff-view]");
  await expect(refineDiff.getByRole("button", { name: /^hunk 2 · / })).toBeVisible({ timeout: 30_000 });
  const previous = refineDiff.getByRole("button", { name: "previous hunk", exact: true });
  const nextHunk = refineDiff.getByRole("button", { name: "next hunk", exact: true });
  await expect(previous).toBeDisabled();
  await nextHunk.click();
  await expect(refineDiff.getByRole("button", { name: /^hunk 2 · / })).toBeFocused();
  await expect(refineDiff.getByRole("button", { name: /^hunk 2 · / })).toHaveAttribute("aria-current", "true");
  await expect(nextHunk).toBeDisabled();
  await previous.click();
  await expect(refineDiff.getByRole("button", { name: /^hunk 1 · / })).toBeFocused();
  assertions.push("previous hunk / next hunk on 03's Source tab (the same DiffView, two saved revisions): each moves focus and the current mark to its hunk and stops at the ends; a scripted proposal changes one line, so 02 draws no arrows for it");

  writeReceipt({
    test_id: "QE-P19B-apply-review",
    mapped_requirement_ids: ["QF-02-01", "QF-02-03", "QF-02-24"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries,
    persistence_assertion_refs: persistence,
    expected_source_refs: [`GET ${API}/drafts/{id}`, `GET ${API}/drafts/{id}/revisions`, `GET ${API}/drafts/{id}/revisions/{rid}`, `GET ${API}/proposals/{id}`, `GET ${API}/drafts/{id}/proposals`, `GET ${API}/drafts/{id}/previews`],
    limitation: "the proposals come from the scripted adapter; the preview after Apply is queued on a DATASET binding with readable bars (A3 U-R5); previous / next hunk are driven on 03's Source tab because a scripted proposal has one hunk",
  });
  await context.close();
});
