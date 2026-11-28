/**
 * S12-P11 · w1 · screens 02 and 03 on the cell (A2 §9.4, §9.5, §17).
 *
 * One admin page, serial tests:
 *  1. 02 · the agent's source proposal (scripted adapter `authoring_propose`, the person types the directive with the draft id it saw):
 *     Reject leaves the head unchanged (read after reload); a second proposal is applied and Undo makes a new RESTORE revision
 *     (QE-T020, QF-02-02, QF-02-04).
 *  2. 03 · a proposal rejected from Problems › Proposed fix leaves the head; the next one applied there, then the person's
 *     native Check reads a receipt for the new head (QE-T055).
 *  3. 03 · Inputs tab against the head's contract read; Review registration shows bytes / revision / label and Cancel sends
 *     nothing; the person then registers the DRAFT (QF-03-11, QE-T040 Inputs, QF-03-04 partial, QE-T019 partial).
 *  4. 03 · a second session: a validation FAIL re-read after reload, new bytes show no old receipt; the registered bytes again
 *     are answered as already in the registry (no second version); other bytes with the same alpha id + version are refused
 *     with the native code on 03 (QE-T022, QF-03-02, QE-T023).
 *
 * Every write under test is the person's click or typing. Server reads (draft, revision, proposals, contract, registry) are the
 * expected sources the screen is compared with; they never change state. Model inference is the server-side scripted test
 * adapter (TEST_ADAPTER). Lane BROWSER_DOMAIN_REAL (no QuantBT run: R5, no bars on the cell).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ROOT, observe, signedIn, unitWeight, workspaceOf, writeReceipt, type NetworkLog } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.8.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-w1-ref-${NONCE}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
/** The person's source: the template (unit weight) with this pass's version; line 1 stays the one-line docstring the proposal replaces. */
const SOURCE = unitWeight(TEMPLATE)
  .replace('"version": "1.0.0"', `"version": "${VERSION}"`)
  .replace('"""Minimal valid imported alpha', `"""QE-W1 refine ${NONCE} · minimal valid imported alpha`);
const BROKEN = SOURCE.replace('"fast": {"kind": "int_range", "low": 5, "high": 20, "step": 1},', '"fast": {"kind": "int_range", "low": 30, "high": 20, "step": 1},');

test.describe.configure({ mode: "serial" });
test.setTimeout(30 * 60_000);

let context: BrowserContext;
let page: Page;
let network: NetworkLog;
let sessionId = "";
let draftId = "";
/** The head after test 2's Apply + Check (PASS expected); test 3 registers it. */
let checkedHead = "";
let alphaVersionId = "";
/** The registered bytes (test 3), saved again in test 5. */
let registeredSource = "";

test.beforeAll(async ({ browser }) => {
  context = await signedIn(browser, "cell-admin");
  page = await context.newPage();
  network = observe(page);
});

test.afterAll(async () => {
  await context.close();
});

type Draft = { draft_id: string; alpha_id: string | null; head: { revision_id: string; source_digest: string; seq?: number }; registration: { registration_id: string | null } };
type Revision = { revision_id: string; kind: string; source_digest: string; parent_revision_id: string | null; proposal_id: string | null; restored_from_revision_id: string | null; author: string; source_text: string };
type Proposal = { proposal_id: string; state: string; base_revision_id: string; resulting_revision_id: string | null };

async function readDraft(id: string): Promise<Draft> {
  const response = await context.request.get(`${API}/drafts/${id}`);
  expect(response.status()).toBe(200);
  return response.json();
}
async function readRevision(id: string, revisionId: string): Promise<Revision> {
  const response = await context.request.get(`${API}/drafts/${id}/revisions/${revisionId}`);
  expect(response.status()).toBe(200);
  const body = await response.json();
  return (body.revision ?? body) as Revision;
}
async function readProposals(id: string): Promise<Proposal[]> {
  const response = await context.request.get(`${API}/drafts/${id}/proposals`);
  expect(response.status()).toBe(200);
  return ((await response.json()).items ?? []) as Proposal[];
}

/** One person message through the composer; resolves once POST messages answers 2xx. */
async function send(text: string): Promise<void> {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions\/[^/]+\/messages$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
}

/** The person saves the editor text (02 dock or 03 Source tab); resolves with the new revision id. */
async function save(text: string): Promise<string> {
  const editor = page.locator("textarea[name='Source']");
  await editor.fill(text);
  const button = page.getByRole("button", { name: "Save", exact: true });
  await expect(button).toBeEnabled({ timeout: 20_000 });
  const written = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/drafts\/[^/]+\/revisions$/.test(new URL(r.url()).pathname));
  await button.click();
  const response = await written;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  await expect(page.locator("[data-buffer-state='SAVED']")).toBeVisible();
  return ((await response.json()).revision.revision_id) as string;
}

/** A BUILD session started by the person's first Send on 02, then Start from template; returns the session and the draft. */
async function newSessionWithTemplate(tag: string, assertions: string[]): Promise<{ session: string; draft: string }> {
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-W1 ${NONCE} ${tag}: I will work on a source by hand.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const session = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const created = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/drafts"));
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Start from template" }).click();
  const draft = (await (await created).json()) as Draft;
  await expect(page.locator("[data-path-a-dock]")).toBeVisible();
  assertions.push(`${tag}: BUILD session ${session} by the first Send on 02; Start from template → ${draft.draft_id}`);
  return { session, draft: draft.draft_id };
}

/**
 * A second BUILD session whose source is `draft`, pinned by the person through 02's cold entry Pick a source (the adapter's
 * draft.read / draft.propose_change need a pinned DRAFT; Start from template does not pin the draft it creates).
 */
async function newSessionPinning(draft: string, assertions: string[]): Promise<string> {
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-W1 ${NONCE}: I will continue on my draft.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const session = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Pick a source" }).click();
  const picker = page.getByRole("group", { name: "Source picker" });
  const row = picker.getByRole("button").filter({ hasText: draft });
  await expect(row).toBeVisible({ timeout: 30_000 });
  const pinned = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname.endsWith(`/sessions/${session}/context`));
  await row.click();
  const pinResponse = await pinned;
  expect(pinResponse.status(), await pinResponse.text().catch(() => "")).toBeLessThan(300);
  await expect(page.locator("[data-path-a-dock]")).toBeVisible({ timeout: 30_000 });
  const snapshot = await (await context.request.get(`${API}/sessions/${session}/snapshot`)).json();
  expect((snapshot.context.pinned_refs as { ref_kind: string; ref: string }[]).some((ref) => ref.ref_kind === "DRAFT" && ref.ref === draft)).toBe(true);
  expect(snapshot.axes?.draft?.draft_id).toBe(draft);
  assertions.push(`BUILD session ${session} (first Send on 02); cold entry Pick a source → ${draft} → PATCH context ${pinResponse.status()}; the snapshot pins DRAFT ${draft} and its draft axis is ${draft}`);
  return session;
}

/**
 * The person asks for a proposal on 03 (a 03 Send is an AUTHORING task; a 02 Send is an ANALYSIS task whose tool subset has no
 * draft.read / draft.propose_change, see the defect in the w1 report). The directive names the draft (`draft=`).
 */
async function askProposal(): Promise<void> {
  if (!page.url().includes(`/refine/${sessionId}`)) {
    await page.goto(`${ROOT}/refine/${sessionId}`);
    await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  }
  await send(`scenario:authoring_propose draft=${draftId}`);
  await expect(page.getByRole("complementary", { name: "Agent" }).or(page.locator("main")).filter({ hasText: "A proposal waits for you to Apply or Reject it." }).first())
    .toBeVisible({ timeout: 120_000 });
}

/** Back to 02 on the session (the proposal card lives in the 02 Agent column). */
async function open02(): Promise<void> {
  await page.goto(`${ROOT}/write/${sessionId}`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
}

/** The proposal the server holds as PROPOSED for the draft, after the scripted turn (a server read, the expected source). */
async function openProposal(before: string[]): Promise<Proposal> {
  let found: Proposal | undefined;
  await expect.poll(async () => {
    found = (await readProposals(draftId)).find((item) => !before.includes(item.proposal_id) && item.state === "PROPOSED");
    return found?.proposal_id ?? "";
  }, { timeout: 60_000 }).toMatch(/^pp_[a-z2-7]{20}$/);
  return found!;
}

test("QE-W1-02-reject-undo: 02 proposal Reject keeps the head (after reload); Apply then Undo makes a new RESTORE revision", async () => {
  const assertions: string[] = [];
  const persistence: string[] = [];
  const made = await newSessionWithTemplate("02 proposals", assertions);
  draftId = made.draft;
  const base = await save(SOURCE);
  assertions.push(`the person saved the source (version ${VERSION}) → head ${base}`);
  sessionId = await newSessionPinning(draftId, assertions);

  /* (a) Reject: the head does not move; the proposal reads REJECTED from the server, also after a reload. */
  await askProposal();
  const first = await openProposal([]);
  expect(first.base_revision_id).toBe(base);
  await open02();
  const card = page.locator(`[data-proposal-card='${first.proposal_id}']`).filter({ has: page.locator("[data-proposal-actions]") }).first();
  await expect(card).toHaveAttribute("data-proposal-state", "PROPOSED", { timeout: 60_000 });
  const rejectButton = card.getByRole("button", { name: "Reject", exact: true });
  await expect(rejectButton).toBeEnabled({ timeout: 30_000 });
  const rejected = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/proposals/${first.proposal_id}/reject`));
  await rejectButton.click();
  const rejectResponse = await rejected;
  const rejectBody = await rejectResponse.json();
  expect(rejectResponse.status(), JSON.stringify(rejectBody).slice(0, 300)).toBeLessThan(300);
  expect(rejectBody.state).toBe("REJECTED");
  await expect(page.getByRole("status").filter({ hasText: `reject · ${first.proposal_id} · REJECTED` }).first()).toBeAttached({ timeout: 30_000 });
  expect((await readDraft(draftId)).head.revision_id).toBe(base);
  assertions.push(`authoring_propose (the person's directive, sent on 03) → ${first.proposal_id} on ${base}; on 02 the proposal card shows PROPOSED; Reject → POST reject ${rejectResponse.status()} state REJECTED; draft head still ${base}`);

  await page.reload();
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await expect(page.locator("textarea[name='Source']")).toBeVisible({ timeout: 30_000 });
  expect((await readDraft(draftId)).head.revision_id).toBe(base);
  expect((await readProposals(draftId)).find((item) => item.proposal_id === first.proposal_id)?.state).toBe("REJECTED");
  const afterReload = page.locator(`[data-proposal-card='${first.proposal_id}']`);
  const shownStates = await afterReload.evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-proposal-state")));
  expect(await afterReload.locator("button", { hasText: /^(Reject|Apply change)$/ }).count(), `cards of ${first.proposal_id} after reload: ${shownStates.join(",")}`).toBe(0);
  persistence.push(`page.reload() after Reject: GET drafts/${draftId} head ${base} unchanged; GET proposals → ${first.proposal_id} REJECTED; the 02 card offers no Reject / Apply`);
  assertions.push(`after reload: head ${base}, proposal REJECTED on the server; card states shown ${shownStates.join(",") || "none"}, no Reject / Apply offered`);

  /* (b) Apply then Undo: Apply makes the proposal's revision; Undo makes a new RESTORE revision with the base bytes. */
  await askProposal();
  const second = await openProposal([first.proposal_id]);
  expect(second.base_revision_id).toBe(base);
  await open02();
  const card2 = page.locator(`[data-proposal-card='${second.proposal_id}']`).filter({ has: page.locator("[data-proposal-actions]") }).first();
  await expect(card2).toHaveAttribute("data-proposal-state", "PROPOSED", { timeout: 60_000 });
  const applied = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/proposals/${second.proposal_id}/apply`));
  await card2.getByRole("button", { name: "Apply change", exact: true }).click();
  const applyResponse = await applied;
  const applyBody = await applyResponse.json();
  expect(applyResponse.status(), JSON.stringify(applyBody).slice(0, 300)).toBeLessThan(300);
  const appliedHead = applyBody.revision.revision_id as string;
  expect((await readDraft(draftId)).head.revision_id).toBe(appliedHead);
  const appliedRevision = await readRevision(draftId, appliedHead);
  expect(appliedRevision.proposal_id).toBe(second.proposal_id);
  expect(appliedRevision.source_text.split("\n")[0]).toBe("line_1 = 100");
  assertions.push(`second proposal ${second.proposal_id} → Apply change → POST apply ${applyResponse.status()} → head ${appliedHead} (kind ${appliedRevision.kind}, author ${appliedRevision.author}, line 1 "line_1 = 100")`);

  const undoButton = page.locator(`[data-proposal-card='${second.proposal_id}'] [data-proposal-actions]`).getByRole("button", { name: `Undo to ${base}`, exact: true }).first();
  await expect(undoButton).toBeEnabled({ timeout: 60_000 });
  const restored = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/drafts/${draftId}/restore`));
  await undoButton.click();
  const restoreResponse = await restored;
  const restoreBody = await restoreResponse.json();
  expect(restoreResponse.status(), JSON.stringify(restoreBody).slice(0, 300)).toBeLessThan(300);
  const restoredHead = restoreBody.revision.revision_id as string;
  expect(restoredHead).not.toBe(base);
  expect(restoredHead).not.toBe(appliedHead);
  const restoredRevision = await readRevision(draftId, restoredHead);
  const baseRevision = await readRevision(draftId, base);
  expect(restoredRevision.kind).toBe("RESTORE");
  expect(restoredRevision.restored_from_revision_id).toBe(base);
  expect(restoredRevision.source_digest).toBe(baseRevision.source_digest);
  await expect(page.locator(`[data-proposal-card='${second.proposal_id}'] [data-restored]`).first()).toContainText(`restored · ${restoredHead}`, { timeout: 30_000 });
  assertions.push(`Undo to ${base} → POST restore ${restoreResponse.status()} → new head ${restoredHead} (kind RESTORE, restored_from ${base}, digest = base digest); ${appliedHead} kept in history; the card says "restored · ${restoredHead}"`);

  await page.reload();
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await expect(page.locator("textarea[name='Source']")).toBeVisible({ timeout: 30_000 });
  const after = await readDraft(draftId);
  expect(after.head.revision_id).toBe(restoredHead);
  expect((await readRevision(draftId, appliedHead)).revision_id).toBe(appliedHead);
  await expect(page.locator("textarea[name='Source']")).toHaveValue(SOURCE);
  persistence.push(`page.reload() after Undo: GET drafts/${draftId} head ${restoredHead} (RESTORE of ${base}); ${appliedHead} still readable; the editor shows the base bytes`);
  assertions.push(`after reload: head ${restoredHead}, the editor holds the base bytes again, the applied revision ${appliedHead} is still readable (history kept)`);

  writeReceipt({
    test_id: "QE-W1-02-reject-undo",
    mapped_requirement_ids: ["QE-T020", "QF-02-02", "QF-02-04"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"],
    actor_roles: ["ADMIN"],
    provider_mode: "TEST_ADAPTER",
    assertions,
    network: network.entries,
    canonical_run_refs: [],
    persistence_assertion_refs: persistence,
    expected_source_refs: [
      `GET ${API}/drafts/{id} (head revision)`,
      `GET ${API}/drafts/{id}/revisions/{rid} (kind, proposal_id, restored_from_revision_id, source_digest)`,
      `GET ${API}/drafts/{id}/proposals (state)`,
      "POST reject / apply / restore responses",
      "scripted adapter scenario authoring_propose (draft.read then draft.propose_change on the head it read)",
    ],
    limitation: "the proposal comes from the scripted test adapter (TEST_ADAPTER), selected by a directive the person types on 03 with the draft id (a 02 Send is an ANALYSIS task without draft.propose_change: defect reported by w1); the draft is pinned through a second session's Pick a source; the stale-base Apply refusal (CAS) stays unit-level (ai-native-s12-p3.db.spec.ts); no preview (R5: no bars), so the plot half of the proposal is not exercised",
  });
});

test("QE-W1-03-agent-reject-apply-check: 03 Proposed fix Reject keeps the head; Apply fix then the person's native Check reads a receipt for the new head", async () => {
  test.skip(draftId === "", "test 1 did not create the draft");
  const assertions: string[] = [];
  const persistence: string[] = [];
  const startHead = (await readDraft(draftId)).head.revision_id;
  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  const known = (await readProposals(draftId)).map((item) => item.proposal_id);

  /* Reject on 03. */
  await askProposal();
  const p3 = await openProposal(known);
  await page.getByRole("tab", { name: /^Problems/ }).click();
  const fix = page.getByRole("group", { name: "Proposed fix" });
  await expect(fix).toHaveAttribute("data-fix-proposal", p3.proposal_id, { timeout: 60_000 });
  const reject = fix.getByRole("button", { name: "Reject", exact: true });
  await expect(reject).toBeEnabled({ timeout: 30_000 });
  const rejected = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/proposals/${p3.proposal_id}/reject`));
  await reject.click();
  const rejectResponse = await rejected;
  expect(rejectResponse.status()).toBeLessThan(300);
  await expect(page.locator("[data-fix-receipt]")).toContainText(p3.proposal_id, { timeout: 30_000 });
  expect((await readDraft(draftId)).head.revision_id).toBe(startHead);
  expect((await readProposals(draftId)).find((item) => item.proposal_id === p3.proposal_id)?.state).toBe("REJECTED");
  const rejectReceiptText = ((await page.locator("[data-fix-receipt]").textContent()) ?? "").trim();
  assertions.push(`03 authoring_propose → ${p3.proposal_id} as Problems › Proposed fix; Reject → POST reject ${rejectResponse.status()}; receipt line "${rejectReceiptText.slice(0, 100)}"; head still ${startHead}; server state REJECTED`);

  /* Apply fix on 03, then the person's Check on the new head. */
  await askProposal();
  const p4 = await openProposal([...known, p3.proposal_id]);
  await page.getByRole("tab", { name: /^Problems/ }).click();
  await expect(fix).toHaveAttribute("data-fix-proposal", p4.proposal_id, { timeout: 60_000 });
  const apply = fix.getByRole("button", { name: "Apply fix", exact: true });
  await expect(apply).toBeEnabled({ timeout: 30_000 });
  const applied = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/proposals/${p4.proposal_id}/apply`));
  await apply.click();
  const applyResponse = await applied;
  const applyBody = await applyResponse.json();
  expect(applyResponse.status(), JSON.stringify(applyBody).slice(0, 300)).toBeLessThan(300);
  const newHead = applyBody.revision.revision_id as string;
  expect(newHead).not.toBe(startHead);
  expect((await readDraft(draftId)).head.revision_id).toBe(newHead);
  const headRevision = await readRevision(draftId, newHead);
  assertions.push(`next proposal ${p4.proposal_id} → Apply fix → POST apply ${applyResponse.status()} → head ${newHead} (author ${headRevision.author}, proposal ${headRevision.proposal_id})`);

  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Check candidate", { timeout: 30_000 });
  await expect(cta).toBeEnabled({ timeout: 30_000 });
  const checked = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/validations"), { timeout: 300_000 });
  await cta.click();
  const checkResponse = await checked;
  const validation = await checkResponse.json();
  expect(checkResponse.status(), JSON.stringify(validation).slice(0, 300)).toBeLessThan(300);
  expect(validation.revision_id).toBe(newHead);
  expect(validation.source_digest).toBe(headRevision.source_digest);
  /* The scripted edit puts `line_1 = 100` at module scope; the native gates judge it (gate 2 allows only the literal contract and pure definitions). */
  expect(["PASS", "FAIL"]).toContain(validation.outcome);
  const receiptId = validation.upstream_gates?.gate_receipt_id as string;
  expect(receiptId).toMatch(/^rgate_/);
  const allPass = validation.upstream_gates.all_pass as boolean;
  const gateLine = page.locator("[data-gate-line]");
  await expect(gateLine).toContainText(receiptId);
  await expect(gateLine).toContainText(newHead);
  await expect(gateLine).toContainText(`all_pass ${allPass}`);
  await expect(cta).toHaveText(allPass ? "Review registration" : /^(?!Review registration).+/);
  const gateStates = (validation.upstream_gates.gates as { n: number; name: string; state: string }[]).map((g) => `${g.n} ${g.state}`).join(", ");
  const failing = (validation.upstream_gates.gates as { n: number; name: string; state: string; message: string }[]).find((g) => g.state === "FAIL");
  if (failing) await expect(page.locator(`[data-problem='FAIL']`).filter({ hasText: `gate ${failing.n}` }).first()).toBeAttached();
  const ctaWord = ((await cta.textContent()) ?? "").trim();
  assertions.push(`the person's Check candidate → POST authoring/validations ${checkResponse.status()}: native parse + gates on ${newHead} (digest = head digest), outcome ${validation.outcome}, receipt ${receiptId} [${gateStates}]${failing ? ` — gate ${failing.n} ${failing.name}: ${failing.message.slice(0, 90)}` : ""}; gate line names the receipt and ${newHead}; CTA "${ctaWord}"`);

  await page.reload();
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  await expect(page.locator("[data-gate-line]")).toContainText(receiptId, { timeout: 60_000 });
  await expect(page.locator("[data-gate-line]")).toContainText(newHead);
  await expect(page.locator("[data-header-cta] button").first()).toHaveText(ctaWord, { timeout: 30_000 });
  const latest = await (await context.request.get(`${API}/authoring/validations?draft_id=${draftId}&revision_id=${newHead}`)).json();
  expect(JSON.stringify(latest)).toContain(validation.validation_id);
  checkedHead = newHead;
  persistence.push(`page.reload() on 03 after Check: the gate line names ${receiptId} on ${newHead} (all_pass ${allPass}); GET authoring/validations?draft_id&revision_id=${newHead} returns ${validation.validation_id}`);
  assertions.push(`after reload 03 reads the same native receipt ${receiptId} for ${newHead} from the server (CTA "${ctaWord}")`);

  writeReceipt({
    test_id: "QE-W1-03-agent-reject-apply-check",
    mapped_requirement_ids: ["QE-T055", "QE-T020"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"],
    actor_roles: ["ADMIN"],
    provider_mode: "TEST_ADAPTER",
    assertions,
    network: network.entries,
    canonical_run_refs: [],
    persistence_assertion_refs: persistence,
    expected_source_refs: [
      `GET ${API}/drafts/{id}/proposals (state REJECTED / ACCEPTED)`,
      `GET ${API}/drafts/{id} and /revisions/{rid} (head, digest)`,
      "POST authoring/validations response (revision_id, source_digest, outcome, upstream_gates)",
      `GET ${API}/authoring/validations?draft_id&revision_id (latest record after reload)`,
    ],
    limitation: "agent events are the scripted test adapter's; the native gates and the research authority are real; the Check is the same authoring.validate the manual path uses (J03), so 'same workflow as manual' is shown by the endpoint and receipt shape, not by a side-by-side run",
  });
});

test("QE-W1-03-inputs-register-review: 03 Inputs keep fixed / default / user / agent apart; Review registration shows bytes / revision / label, Cancel sends nothing; Register DRAFT", async () => {
  test.skip(checkedHead === "", "test 2 did not leave a checked head");
  const assertions: string[] = [];
  const persistence: string[] = [];
  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();

  /* After the agent's change (gate 2 FAIL), the person saves their own bytes again on the Source tab and checks them to PASS. */
  const agentHead = checkedHead;
  await page.getByRole("tab", { name: /^Source/ }).click();
  checkedHead = await save(SOURCE);
  const repairCta = page.locator("[data-header-cta] button").first();
  await expect(repairCta).toHaveText("Check candidate", { timeout: 30_000 });
  const repaired = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/validations"), { timeout: 300_000 });
  await repairCta.click();
  const repairedBody = await (await repaired).json();
  expect(repairedBody.revision_id).toBe(checkedHead);
  expect(repairedBody.outcome).toBe("PASS");
  await expect(page.locator("[data-gate-line]")).toContainText("all_pass true");
  assertions.push(`the person saves their bytes over the agent's ${agentHead} → ${checkedHead}; Check candidate → PASS ${repairedBody.upstream_gates?.gate_receipt_id}`);

  /* Inputs: each declared parameter of the head's bytes with its provenance, compared with the contract read. */
  const contractResponse = await context.request.get(`${API}/drafts/${draftId}/revisions/${checkedHead}/contract`);
  expect(contractResponse.status()).toBe(200);
  const contract = await contractResponse.json();
  type Param = { name: string; role: string; fixed: { value: unknown } | null; default: { state: string }; suggested: { value: unknown; preview_id: string } | null; user_selected: { value: unknown; preview_id: string } | null };
  const params = contract.parameters as Param[];
  expect(params.map((p) => p.name).sort()).toEqual(["fast", "gate", "notional", "slow"]);
  await page.getByRole("tab", { name: /^Inputs/ }).click();
  const inputsDock = page.locator("[data-refine-inputs]");
  await expect(inputsDock).toBeVisible();
  const lines: string[] = [];
  for (const param of params) {
    const row = inputsDock.locator(`[data-input-declared='${param.name}']`);
    await expect(row).toBeVisible({ timeout: 30_000 });
    const provenance = ((await row.locator(`[data-input-provenance='${param.name}']`).textContent()) ?? "").trim();
    const parts = provenance.split(/\s·\s(?=(?:fixed|default|user|agent)\b)/);
    expect(parts.find((part) => /^(fixed|default)\b/.test(part)), provenance).toBe(param.fixed ? "fixed · declared" : "default · not declared");
    expect(parts.find((part) => part.startsWith("user")), provenance).toBe(param.user_selected ? `user ${JSON.stringify(param.user_selected.value)} · ${param.user_selected.preview_id}`.replace(/"/g, "") : "user · not selected");
    expect(parts.find((part) => part.startsWith("agent")), provenance).toBe(param.suggested ? `agent ${JSON.stringify(param.suggested.value)} · ${param.suggested.preview_id}`.replace(/"/g, "") : "agent · no suggestion");
    expect(param.default.state).toBe("NOT_DECLARED");
    const text = ((await row.textContent()) ?? "").replace(/\s+/g, " ").trim();
    expect(text).not.toMatch(/(^|\s)(0|-|N\/A)(\s|$)/);
    lines.push(`${param.name} [${param.role}${param.fixed ? ` fixed ${JSON.stringify(param.fixed.value)}` : ""}] → "${provenance}"`);
  }
  expect(contract.required_pins).toEqual(expect.arrayContaining(params.filter((p) => p.role !== "FIXED").map((p) => p.name)));
  assertions.push(`03 Inputs (head ${checkedHead}) vs GET contract (pins_source ${contract.pins_source}, required_pins ${contract.required_pins.join(",")}): ${lines.join(" | ")}; no default invented (server default NOT_DECLARED for every parameter), no 0 / - / N/A`);

  /* Review registration: exact bytes / revision / label; Cancel sends nothing and keeps the draft unregistered. */
  const head = await readDraft(draftId);
  expect(head.head.revision_id).toBe(checkedHead);
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Review registration", { timeout: 60_000 });
  await cta.click();
  const review = page.locator("[data-refine-card='review']");
  await expect(review).toBeVisible();
  const digestHex = head.head.source_digest.replace(/^sha256:/, "");
  const bytesRow = review.locator(".an-kv").filter({ hasText: /^bytes/ });
  await expect(bytesRow).toContainText(checkedHead);
  await expect(bytesRow).toContainText(digestHex.slice(0, 8));
  expect(await bytesRow.innerHTML()).toContain(digestHex);
  await expect(review.locator(".an-kv").filter({ hasText: /^version/ })).toContainText(`${VERSION} · declared in the source`);
  await expect(review).toContainText("none required for a DRAFT");
  const registrationsBefore = network.entries.filter((e) => e.method === "POST" && e.path.endsWith("/authoring/registrations")).length;
  await review.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(review).toHaveCount(0);
  await expect(cta).toHaveText("Review registration");
  await page.waitForTimeout(1_500);
  expect(network.entries.filter((e) => e.method === "POST" && e.path.endsWith("/authoring/registrations")).length).toBe(registrationsBefore);
  expect((await readDraft(draftId)).registration.registration_id).toBeNull();
  await page.reload();
  await expect(page.locator("[data-header-cta] button").first()).toHaveText("Review registration", { timeout: 60_000 });
  await expect(page.locator("[data-refine-card='registered']")).toHaveCount(0);
  persistence.push(`page.reload() after Cancel: GET drafts/${draftId} registration null; 03 still offers Review registration, no registered card`);
  assertions.push(`Review registration card: bytes "${checkedHead} · ${digestHex.slice(0, 8)}" (full digest in the title), version "${VERSION} · declared in the source", evidence none required for a DRAFT; Cancel → card closed, no POST registrations, draft registration null (also after reload)`);

  /* The person registers the DRAFT. */
  await page.locator("[data-header-cta] button").first().click();
  await expect(review).toBeVisible();
  const register = review.getByRole("button", { name: "Register DRAFT" });
  await expect(register).toBeDisabled();
  await review.getByRole("textbox", { name: "Alpha id" }).fill(ALPHA_ID);
  await expect(register).toBeEnabled();
  const registered = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/ai-native/authoring/registrations"));
  await register.click();
  const registerResponse = await registered;
  const receipt = await registerResponse.json();
  expect(registerResponse.status(), JSON.stringify(receipt).slice(0, 300)).toBeLessThan(300);
  alphaVersionId = receipt.alpha_version_id as string;
  expect(alphaVersionId).toMatch(/^av_/);
  expect(receipt.source_digest ?? head.head.source_digest).toBe(head.head.source_digest);
  await page.reload();
  await expect(page.locator("[data-refine-card='registered']")).toContainText(alphaVersionId, { timeout: 60_000 });
  persistence.push(`page.reload() after Register DRAFT: 03 reads ${alphaVersionId} from the server`);
  assertions.push(`Register DRAFT under ${ALPHA_ID} → POST registrations ${registerResponse.status()} → ${alphaVersionId} (replayed ${receipt.replayed}); after reload 03 shows the registered card`);

  writeReceipt({
    test_id: "QE-W1-03-inputs-register-review",
    mapped_requirement_ids: ["QF-03-11", "QF-03-04", "QE-T040"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"],
    actor_roles: ["ADMIN"],
    provider_mode: "TEST_ADAPTER",
    assertions,
    network: network.entries,
    canonical_run_refs: [],
    persistence_assertion_refs: persistence,
    expected_source_refs: [
      `GET ${API}/drafts/{id}/revisions/{rid}/contract (parameters: role, fixed, default, suggested, user_selected; required_pins)`,
      `GET ${API}/drafts/{id} (head digest, registration)`,
      "POST authoring/registrations response (alpha_version_id)",
    ],
    limitation: "with no bars on the cell (R5) no preview ran, so no user_selected or agent suggested pin exists: the user / agent slots are proven only in their absent form; 'missing pins never sent empty' (QE-T019) is not exercised here (a plan or preview would send them); QF-03-04 exact bytes are shown as revision + digest prefix with the full digest in the title",
  });
});

test("QE-W1-03-fail-reload-semver: FAIL re-read after reload, new bytes show no old receipt; same alpha id + version with other bytes refused on 03, no second version", async () => {
  test.skip(alphaVersionId === "", "test 3 did not register a DRAFT");
  const assertions: string[] = [];
  const persistence: string[] = [];
  const registeredBytes = (await readRevision(draftId, checkedHead)).source_text;
  registeredSource = registeredBytes;
  const made = await newSessionWithTemplate("03 FAIL + duplicates", assertions);
  sessionId = made.session;
  draftId = made.draft;
  const brokenHead = await save(BROKEN);
  assertions.push(`saved the controlled contract error (fast low 30 > high 20) → head ${brokenHead}`);

  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Check candidate", { timeout: 30_000 });
  const failedCheck = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/validations"), { timeout: 300_000 });
  await cta.click();
  const failedResponse = await failedCheck;
  const failed = await failedResponse.json();
  expect(failedResponse.status(), JSON.stringify(failed).slice(0, 300)).toBeLessThan(300);
  expect(["FAIL", "PARSE_FAILED"]).toContain(failed.outcome);
  expect(failed.revision_id).toBe(brokenHead);
  const failLine = ((await page.locator("[data-gate-line]").textContent()) ?? "").trim();
  expect(failLine).toMatch(/all_pass false|parse_ok false/);
  assertions.push(`Check on ${brokenHead} → outcome ${failed.outcome} (${failed.validation_id}); gate line "${failLine.slice(0, 90)}"; expires ${failed.expires_at_utc_ms ?? "not published"}`);

  await page.reload();
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  await expect(page.locator("[data-gate-line]")).toContainText(/all_pass false|parse_ok false/, { timeout: 60_000 });
  const latestFail = await (await context.request.get(`${API}/authoring/validations?draft_id=${draftId}&revision_id=${brokenHead}`)).json();
  expect(JSON.stringify(latestFail)).toContain(failed.validation_id);
  await expect(page.locator("[data-refine-card='review']")).toHaveCount(0);
  expect(await page.locator("[data-header-cta] button").first().textContent()).not.toBe("Review registration");
  const ctaAfterFail = ((await page.locator("[data-header-cta] button").first().textContent()) ?? "").trim();
  persistence.push(`page.reload() after the FAIL: 03 reads ${failed.validation_id} (${failed.outcome}) on ${brokenHead} again (GET authoring/validations?draft_id&revision_id)`);
  assertions.push(`after reload the FAIL is read again from the server (gate line all_pass/parse_ok false; CTA "${ctaAfterFail}", never Review registration)`);

  /* New bytes (other bytes with the same declared version): the FAIL never carries; no receipt is shown until the person checks. */
  await page.getByRole("tab", { name: /^Source/ }).click();
  const conflictBytes = registeredBytes.replace(`QE-W1 refine ${NONCE}`, `QE-W1 refine ${NONCE} semver-conflict`);
  expect(conflictBytes).not.toBe(registeredBytes);
  const conflictHead = await save(conflictBytes);
  await expect(cta).toHaveText("Check candidate", { timeout: 30_000 });
  const noReceiptLine = ((await page.locator("[data-gate-line]").textContent()) ?? "").trim();
  expect(noReceiptLine).not.toContain(failed.validation_id);
  expect(noReceiptLine).not.toMatch(/all_pass (true|false)|rgate_/);
  await page.reload();
  /* Wait for the head to be read (a "no source" view also says Check candidate, disabled). */
  await expect(page.locator("[data-gate-line]")).toContainText(conflictHead, { timeout: 60_000 });
  await expect(page.locator("[data-header-cta] button").first()).toHaveText("Check candidate");
  await expect(page.locator("[data-header-cta] button").first()).toBeEnabled();
  const reloadLine = ((await page.locator("[data-gate-line]").textContent()) ?? "").trim();
  expect(reloadLine).not.toMatch(/all_pass (true|false)|rgate_/);
  const latestNew = await (await context.request.get(`${API}/authoring/validations?draft_id=${draftId}&revision_id=${conflictHead}`)).json();
  expect(latestNew.validation).toBeNull();
  expect(latestNew.axis).toBe("STALE");
  expect(latestNew.other_bytes?.validation_id).toBe(failed.validation_id);
  assertions.push(`saved other bytes (same version ${VERSION}) → head ${conflictHead}: gate line "${noReceiptLine.slice(0, 90)}" before and "${reloadLine.slice(0, 60)}" after reload, CTA Check candidate; the FAIL ${failed.validation_id} is not shown for the new head; server latest on ${conflictHead}: validation null, axis ${latestNew.axis}, the FAIL only as other_bytes ${latestNew.other_bytes?.validation_id}`);
  persistence.push(`page.reload() on the new head ${conflictHead}: no receipt shown, CTA Check candidate`);

  /* Semver conflict: Check PASS, then Register DRAFT under the same alpha id is refused with the native code; no version created. */
  const conflictCheck = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/validations"), { timeout: 300_000 });
  await page.locator("[data-header-cta] button").first().click();
  const conflictValidation = await (await conflictCheck).json();
  expect(conflictValidation.outcome).toBe("PASS");
  expect(conflictValidation.revision_id).toBe(conflictHead);
  await expect(page.locator("[data-header-cta] button").first()).toHaveText("Review registration");
  await page.locator("[data-header-cta] button").first().click();
  const review = page.locator("[data-refine-card='review']");
  await expect(review).toBeVisible();
  await review.getByRole("textbox", { name: "Alpha id" }).fill(ALPHA_ID);
  const refusedPost = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/ai-native/authoring/registrations"));
  await review.getByRole("button", { name: "Register DRAFT" }).click();
  const refusedResponse = await refusedPost;
  const refused = await refusedResponse.json();
  expect(refusedResponse.status()).toBeGreaterThanOrEqual(400);
  const code = (refused.error?.code ?? "") as string;
  const nativeCode = (refused.details?.native_code ?? null) as string | null;
  expect(`${code} ${nativeCode ?? ""}`).toMatch(/VERSION|CONFLICT|IMMUTABLE/);
  await page.getByRole("tab", { name: /^Problems/ }).click();
  const refusalRow = page.locator("[data-problem='REFUSED']").last();
  await expect(refusalRow).toBeVisible({ timeout: 30_000 });
  await expect(refusalRow).toContainText(nativeCode ?? code);
  const banner = page.locator("[data-refine-refusal]");
  await expect(banner).toContainText(nativeCode ?? code);
  await expect(banner).toContainText("bump the declared version in Source, save, check again, then register");
  await expect(page.locator("[data-refine-card='registered']")).toHaveCount(0);
  const registry = await (await context.request.get(`/api/v1/research/alphas?workspace_id=${workspaceOf("cell-admin")}&alpha_id=${encodeURIComponent(ALPHA_ID)}`)).json();
  const versions = ((registry.entries ?? []) as { alpha_version_id: string }[]).map((entry) => entry.alpha_version_id);
  expect(versions).toEqual([alphaVersionId]);
  expect((await readDraft(draftId)).registration.registration_id).toBeNull();
  persistence.push(`GET /api/v1/research/alphas?alpha_id=${ALPHA_ID}: exactly one version ${alphaVersionId} after the conflict`);
  assertions.push(`other bytes (${conflictHead}) with the same version ${VERSION}: Check PASS → Review registration → alpha id ${ALPHA_ID} → Register DRAFT → HTTP ${refusedResponse.status()} ${code}${nativeCode ? ` (native ${nativeCode})` : ""}; Problems REFUSED row shows "${(((await refusalRow.textContent()) ?? "").trim()).slice(0, 120)}"; the banner names the next step (bump the declared version); registry still one version ${alphaVersionId}; draft unregistered`);

  writeReceipt({
    test_id: "QE-W1-03-fail-reload-semver",
    mapped_requirement_ids: ["QE-T022", "QF-03-02", "QE-T023"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"],
    actor_roles: ["ADMIN"],
    provider_mode: "TEST_ADAPTER",
    assertions,
    network: network.entries,
    canonical_run_refs: [],
    persistence_assertion_refs: persistence,
    expected_source_refs: [
      "POST authoring/validations responses (outcome FAIL / PASS, revision_id)",
      `GET ${API}/authoring/validations?draft_id&revision_id (latest record per revision)`,
      "POST authoring/registrations refusal (error.code, details.native_code)",
      "GET /api/v1/research/alphas?alpha_id= (registry versions)",
    ],
    limitation: "EXPIRED was not reached (the upstream gate TTL is longer than the pass; EXPIRED after reload stays unit-level: refineCandidate.test.tsx:459, ai-native-authoring.spec.ts:618); the stale TTL refusal of QE-T023 is likewise not driven; the duplicate-bytes half is test QE-W1-03-duplicate-bytes",
  });
});

/**
 * Duplicate bytes from 03. The registered bytes saved in another draft: the workspace axis of these bytes is PASS (the record of
 * test 3's draft, made before the bytes were registered) and the snapshot's alpha.register_draft names that record. On the
 * 45b95065 images 03 waits forever on "reading the gate receipt" with Review registration disabled and Check unreachable
 * (defect w1-D2, fixed in the sandbox: RefineCandidate.tsx reads the head's latest record). This test asserts the fixed
 * behaviour with expect.soft, so on the old images it records the dead end and writes a FAIL receipt; on a rebuilt cell the
 * person reviews and registers, and the registry answers with the same version (replayed), never a second one.
 */
test("QE-W1-03-duplicate-bytes: the registered bytes saved in another draft are not registered twice from 03", async () => {
  test.skip(registeredSource === "" || alphaVersionId === "", "test 4 did not run");
  const assertions: string[] = [];
  const persistence: string[] = [];
  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  await page.getByRole("tab", { name: /^Source/ }).click();
  const dupHead = await save(registeredSource);
  const cta = page.locator("[data-header-cta] button").first();
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  const registerRow = (snapshot.available_actions as { action_id: string; enabled: boolean; target_ref: string | null }[]).find((row) => row.action_id === "alpha.register_draft");
  const latest = await (await context.request.get(`${API}/authoring/validations?draft_id=${draftId}&revision_id=${dupHead}`)).json();
  assertions.push(`saved the registered bytes in draft ${draftId} → ${dupHead}; server: axis ${snapshot.axes?.draft_validation}, draft.registration ${JSON.stringify(snapshot.axes?.draft?.registration)}, alpha.register_draft ${registerRow?.enabled} → ${registerRow?.target_ref}; latest on these bytes: ${latest.validation?.validation_id ?? null} of draft ${latest.validation?.draft_id ?? null} (${latest.validation?.outcome ?? null})`);
  expect(snapshot.axes?.draft?.registration?.alpha_version_id).toBe(alphaVersionId);

  const line = page.locator("[data-gate-line]");
  await expect.soft(line, "w1-D2: 03 reads a receipt for the head bytes instead of waiting on 'reading the gate receipt'").toContainText(/rgate_|registry already contains these bytes/, { timeout: 30_000 });
  /* A3 (DX-456): the bytes are already registered from another draft, so Register is off and its reason names the
     version and the draft it came from; a CTA off without that reason would still be the w1-D2 dead end. */
  if (await cta.isDisabled()) {
    await expect.soft(page.locator("#an-refine-cta-reason"), "w1-D2: an off CTA names where these bytes are registered").toContainText(`already registered · ${alphaVersionId}`, { timeout: 5_000 });
  }
  const lineText = ((await line.textContent()) ?? "").trim();
  const ctaText = ((await cta.textContent()) ?? "").trim();
  const ctaReason = ((await page.locator("#an-refine-cta-reason").textContent().catch(() => null)) ?? "").trim();
  assertions.push(`03 shows: gate line "${lineText.slice(0, 120)}"; CTA "${ctaText}" ${(await cta.isDisabled()) ? `disabled ("${ctaReason}")` : "enabled"}`);

  if (!(await cta.isDisabled()) && ctaText === "Review registration") {
    await cta.click();
    const review = page.locator("[data-refine-card='review']");
    await expect(review).toBeVisible();
    await expect(review.locator(".an-kv").filter({ hasText: /^bytes/ })).toContainText(dupHead);
    const alphaField = review.getByRole("textbox", { name: "Alpha id" });
    if (await alphaField.count()) await alphaField.fill(ALPHA_ID);
    const posted = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/ai-native/authoring/registrations"));
    await review.getByRole("button", { name: "Register DRAFT" }).click();
    const response = await posted;
    const body = await response.json();
    if (response.status() < 300) {
      expect(body.replayed).toBe(true);
      expect(body.alpha_version_id).toBe(alphaVersionId);
      assertions.push(`Register DRAFT on the duplicate bytes → ${response.status()} replayed true, the same ${alphaVersionId} (no second version)`);
    } else {
      await page.getByRole("tab", { name: /^Problems/ }).click();
      await expect(page.locator("[data-problem='REFUSED']").last()).toContainText(body.details?.native_code ?? body.error?.code ?? "");
      assertions.push(`Register DRAFT on the duplicate bytes → HTTP ${response.status()} ${body.error?.code} shown as a REFUSED row`);
    }
  } else {
    assertions.push(`Register is off on 03 with the reason "${ctaReason}"; nothing was posted`);
  }
  const registry = await (await context.request.get(`/api/v1/research/alphas?workspace_id=${workspaceOf("cell-admin")}&alpha_id=${encodeURIComponent(ALPHA_ID)}`)).json();
  const versions = ((registry.entries ?? []) as { alpha_version_id: string }[]).map((entry) => entry.alpha_version_id);
  expect(versions).toEqual([alphaVersionId]);
  await page.reload();
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  persistence.push(`GET /api/v1/research/alphas?alpha_id=${ALPHA_ID}: still exactly one version ${alphaVersionId}`);
  assertions.push(`registry for ${ALPHA_ID}: [${versions.join(", ")}] — no twin version`);

  writeReceipt({
    test_id: "QE-W1-03-duplicate-bytes",
    mapped_requirement_ids: ["QE-T023"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"],
    actor_roles: ["ADMIN"],
    provider_mode: "TEST_ADAPTER",
    assertions,
    network: network.entries,
    canonical_run_refs: [],
    persistence_assertion_refs: persistence,
    expected_source_refs: [`GET ${API}/sessions/{id}/snapshot (draft_validation axis, draft.registration, alpha.register_draft)`, `GET ${API}/authoring/validations?draft_id&revision_id`, "GET /api/v1/research/alphas?alpha_id="],
    limitation: "on the 45b95065 images this records defect w1-D2 (FAIL receipt); the fix is in the w1 sandbox only (RefineCandidate.tsx, refineCandidate.test.tsx) and needs a rebuilt cell",
  });
});
