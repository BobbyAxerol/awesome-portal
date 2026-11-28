/**
 * S12-P19 · p19c · screen 03 on the cell, from a registered version (A2 §9.5). Lane BROWSER_DOMAIN_REAL (New Run is opened, nothing is submitted).
 *  - QF-03-18 Send to full verification opens New Run bound to the version, no submit.
 *  - QF-03-14 Test parity and QF-03-15 Find counterexamples: the typed disabled state before any market pin or episode analysis (A3-W3C: the
 *    positive halves on a DATASET context are QE-W3C-parity-03 and QE-W3C-counterexamples-03).
 *  - QF-03-09 Branch to edit (card and read-only editor) and `opens a child draft` (picker).
 *  - QF-03-21 Check on 03 and on 06: one body, one record for a given head; each focus reads what the other wrote.
 * Setup through the API (not under test): the context pin that moves the session onto the child, as QE-J08 does.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.22.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-p19c-brn-${NONCE}`;
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const SOURCE = unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-P19C branch ${NONCE} · minimal valid imported alpha`);

test.setTimeout(25 * 60_000);

type Ref = { ref_kind: string; ref: string };

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[]; unpin?: Ref[] }) {
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: { Origin: ORIGIN, "x-portal-csrf": await csrf(context) }, data: { expected_revision: snapshot.context.revision, ...body } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

const draftsPosted = (page: Page) => page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/drafts"), { timeout: 60_000 });
const checkPosted = (page: Page) => page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/validations"), { timeout: 300_000 });

/** Opens the composer's Actions list. */
async function openActions(page: Page) {
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  const list = page.locator("[data-actions-popover]");
  await expect(list).toBeVisible();
  return list;
}

test("QE-P19C-branch-check: from a registered version: Send to full verification, Branch to edit, a child from the picker, and Check on 03 and 06", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  /* The person registers a DRAFT on 03. */
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P19C ${NONCE}: a branch.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const created = draftsPosted(page);
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Start from template" }).click();
  const draftId = (await (await created).json()).draft_id as string;
  await expect(page.locator("[data-path-a-dock]")).toBeVisible();
  await page.locator("textarea[name='Source']").fill(SOURCE);
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeEnabled({ timeout: 20_000 });
  const written = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/drafts\/[^/]+\/revisions$/.test(new URL(r.url()).pathname));
  await save.click();
  const head = (await (await written).json()).revision.revision_id as string;
  await expect(page.locator("[data-buffer-state='SAVED']")).toBeVisible();

  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Check candidate", { timeout: 30_000 });
  await expect(cta).toBeEnabled({ timeout: 30_000 });

  /* QF-03-14 / QF-03-15 before anything: what the screen says with no market pin and no episode analysis. */
  const parity = page.locator("[data-refine-card='checkpoint']").getByRole("button", { name: "Test parity" });
  await expect(parity).toBeDisabled({ timeout: 30_000 });
  const parityReason = (await page.locator("[data-refine-card='checkpoint'] [data-reason]").filter({ hasText: "Test parity" }).first().textContent())?.trim() ?? "";
  expect(parityReason).toMatch(/^Test parity · .+/);
  assertions.push(`QF-03-14: Test parity on ${head} (parent present, no market pin on this cell): disabled, "${parityReason}"; nothing sent`);
  const snapshotA = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const counterRow = (snapshotA.available_actions as { action_id: string; enabled: boolean; reason_code: string | null }[]).find((row) => row.action_id === "analysis.find_counterexamples") ?? null;
  const actionsA = await openActions(page);
  const counter = actionsA.getByRole("button", { name: "Find counterexamples" });
  await expect(counter).toBeDisabled();
  const counterReason = (await actionsA.locator("[data-reason]").filter({ hasText: "Find counterexamples" }).first().textContent())?.trim() ?? "";
  expect(counterReason).toMatch(/^Find counterexamples · .+/);
  expect(counterRow?.enabled ?? false).toBe(false);
  assertions.push(`QF-03-15: Find counterexamples: disabled, "${counterReason}"; the snapshot's row: ${JSON.stringify(counterRow)}`);
  await page.getByRole("button", { name: "Actions", exact: true }).click();

  const firstCheck = checkPosted(page);
  await cta.click();
  const validation = await (await firstCheck).json();
  expect(validation.outcome).toBe("PASS");
  await expect(cta).toHaveText("Review registration", { timeout: 30_000 });
  await cta.click();
  const review = page.locator("[data-refine-card='review']");
  await expect(review).toBeVisible();
  await review.getByRole("textbox", { name: "Alpha id" }).fill(ALPHA_ID);
  const registered = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/ai-native/authoring/registrations"), { timeout: 120_000 });
  await review.getByRole("button", { name: "Register DRAFT" }).click();
  const receipt = await (await registered).json();
  const version = receipt.alpha_version_id as string;
  expect(version).toMatch(/^av_/);
  const card = page.locator("[data-refine-card='registered']");
  await expect(card).toContainText(version, { timeout: 30_000 });
  assertions.push(`03: Check PASS, Register DRAFT → ${version} of ${ALPHA_ID} from ${head}`);

  /* QF-03-18 · Send to full verification: New Run opens on this version; nothing is submitted. */
  const actions = await openActions(page);
  const send = actions.getByRole("button", { name: "Send to full verification" });
  await expect(send).toBeEnabled({ timeout: 30_000 });
  expect(await send.getAttribute("title")).toContain(version);
  await send.click();
  await page.waitForURL(/\/research\/quantbt\/runs\/new/, { timeout: 30_000 });
  const url = new URL(page.url());
  expect(url.searchParams.get("alpha")).toBe(ALPHA_ID);
  expect(url.searchParams.get("av")).toBe(version);
  const newRun = page.locator("[data-screen='new-run']");
  await expect(newRun).toBeVisible({ timeout: 60_000 });
  await expect(newRun).toContainText(ALPHA_ID, { timeout: 60_000 });
  await page.reload();
  await expect(page.locator("[data-screen='new-run']")).toContainText(ALPHA_ID, { timeout: 60_000 });
  const submits = network.entries.filter((entry) => entry.method === "POST" && /\/(research|quantbt)\/runs(\/|$)/.test(entry.path));
  expect(submits).toHaveLength(0);
  assertions.push(`Send to full verification → ${url.pathname}?alpha=${ALPHA_ID}&av=${version}; New Run shows ${ALPHA_ID}, also after a reload; no POST to a run route (nothing submitted)`);
  persistence.push("page.reload() on New Run: the binding is in the URL and the screen reads the alpha again from the registry");

  /* QF-03-09 · Branch to edit on the registered card. */
  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-refine-card='registered']")).toContainText(version, { timeout: 60_000 });
  const branchPosted = draftsPosted(page);
  await page.locator("[data-refine-card='registered']").getByRole("button", { name: "Branch to edit" }).click();
  const branchResponse = await branchPosted;
  const branchRequest = branchResponse.request().postDataJSON();
  const child = await branchResponse.json();
  expect(branchResponse.status(), JSON.stringify(child).slice(0, 300)).toBeLessThan(300);
  expect(branchRequest.origin).toEqual({ kind: "PARENT_REVISION", parent_revision_id: head });
  expect(branchRequest.session_id).toBe(sessionId);
  await expect(page.locator("[data-branched]")).toContainText(child.draft_id, { timeout: 30_000 });
  await expect(page.locator("[data-branched]")).toContainText(child.head.revision_id);
  const childRead = await getJson(context, `${API}/drafts/${child.draft_id}`);
  expect(childRead.head.source_digest).toBe(validation.source_digest);
  const parentRead = await getJson(context, `${API}/drafts/${draftId}`);
  expect(parentRead.head.revision_id).toBe(head);
  assertions.push(`Branch to edit (card) → POST drafts origin PARENT_REVISION ${head} → child ${child.draft_id} head ${child.head.revision_id}, the same bytes; the note names both; the parent's head stays ${head}`);

  /* The session moved onto the child with the snapshot (03 now reads it, editable); the bytes stay those of the receipt, nothing was re-checked. */
  await expect(page.locator("[data-source-editor='EDIT']").or(page.locator("[data-refine-card='checkpoint']")).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-refine-card='checkpoint']")).toContainText(child.head.revision_id, { timeout: 30_000 });
  assertions.push(`after the snapshot moved, 03 reads the child ${child.head.revision_id} as a workspace draft`);
  /* A child's parent revision lives in the parent draft: 03 says so instead of reading it for ever. */
  await page.getByRole("tab", { name: /^Source/ }).click();
  await expect(page.locator("[data-parent-absent]")).toContainText("not in this draft · no diff here", { timeout: 30_000 });
  assertions.push(`child Source tab: "${((await page.locator("[data-parent-absent]").textContent()) ?? "").trim()}"`);

  /* The editor's own Branch to edit on the read-only bytes: the person opens the registered draft from Switch. */
  await page.getByRole("button", { name: "Switch", exact: true }).click();
  const parentRow = page.locator(`[data-pick-draft='${draftId}']`);
  await expect(parentRow).toBeVisible({ timeout: 60_000 });
  await parentRow.getByRole("button", { name: "Open" }).click();
  await expect(page.locator("[data-refine-card='registered']")).toContainText(version, { timeout: 60_000 });
  await page.getByRole("tab", { name: /^Source/ }).click();
  const editorBranch = page.locator("[data-source-editor='READ_ONLY']").getByRole("button", { name: "Branch to edit" });
  await expect(editorBranch).toBeEnabled({ timeout: 30_000 });
  const secondBranch = draftsPosted(page);
  await editorBranch.click();
  const secondResponse = await secondBranch;
  const second = await secondResponse.json();
  expect(secondResponse.status(), JSON.stringify(second).slice(0, 300)).toBeLessThan(300);
  expect(secondResponse.request().postDataJSON().origin).toEqual({ kind: "PARENT_REVISION", parent_revision_id: head });
  await expect(page.locator("[data-branched]")).toContainText(second.draft_id, { timeout: 30_000 });
  assertions.push(`Branch to edit (read-only editor of ${draftId}) → POST drafts origin PARENT_REVISION ${head} → ${second.draft_id}${second.draft_id === child.draft_id ? " (the same child)" : ""}; the note names it, the page stays on the registered bytes`);

  /* `opens a child draft` in the picker: origin REGISTERED_VERSION, opened here. */
  await page.getByRole("button", { name: "Switch", exact: true }).click();
  const row = page.locator(`[data-pick-version='${version}']`);
  await expect(row).toBeVisible({ timeout: 60_000 });
  const pickerPosted = draftsPosted(page);
  await row.getByRole("button", { name: "opens a child draft" }).click();
  const pickerResponse = await pickerPosted;
  const picked = await pickerResponse.json();
  expect(pickerResponse.status(), JSON.stringify(picked).slice(0, 300)).toBeLessThan(300);
  expect(pickerResponse.request().postDataJSON().origin).toEqual({ kind: "REGISTERED_VERSION", alpha_version_id: version });
  await expect(page.locator("[data-refine-picker]")).toHaveCount(0, { timeout: 30_000 });
  const pickedRead = await getJson(context, `${API}/drafts/${picked.draft_id}`);
  expect(pickedRead.head.source_digest).toBe(validation.source_digest);
  assertions.push(`Switch → picker row ${version} → opens a child draft → POST drafts origin REGISTERED_VERSION → ${picked.draft_id}; the picker closes on it; GET drafts/{id} holds the registered bytes`);

  /* The session moves to the card's child (setup, as QE-J08); the person edits it on 02. */
  // A3-I and DX-463: Branch to edit and the picker each pinned the draft they opened; the setup puts the session back on the card's child alone.
  const pinnedDrafts = (((await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context.pinned_refs ?? []) as Ref[])
    .filter((ref) => ref.ref_kind === "DRAFT" && ref.ref !== child.draft_id);
  await patchContext(context, sessionId, { pin: [{ ref_kind: "DRAFT", ref: child.draft_id }], ...(pinnedDrafts.length > 0 ? { unpin: pinnedDrafts } : {}) });
  await page.goto(`${ROOT}/write/${sessionId}`);
  const editor = page.locator("textarea[name='Source']");
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await expect(editor).toHaveValue(/QE-P19C branch/, { timeout: 30_000 });
  const childVersion = `1.23.${Number.parseInt(NONCE, 36) % 100000}`;
  await editor.fill(`# QE-P19C ${NONCE} child of ${version}\n${(await editor.inputValue()).replace(`"version": "${VERSION}"`, `"version": "${childVersion}"`)}`);
  const childSave = page.getByRole("button", { name: "Save", exact: true });
  await expect(childSave).toBeEnabled({ timeout: 20_000 });
  const childWritten = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/drafts\/[^/]+\/revisions$/.test(new URL(r.url()).pathname));
  await childSave.click();
  const childHead = (await (await childWritten).json()).revision as { revision_id: string; source_digest: string };
  await expect(page.locator("[data-buffer-state='SAVED']")).toBeVisible();
  persistence.push(`GET drafts/${child.draft_id}: the child keeps its own head ${childHead.revision_id} after the edit; the registered parent ${head} is unchanged`);

  /* QF-03-21 · the server offers Check once per bytes, so each focus checks its own head and reads the other's record. */
  await page.goto(`${ROOT}/next/${sessionId}`);
  const childCard = page.locator("[data-next-card='child']");
  await expect(childCard).toBeVisible({ timeout: 60_000 });
  const row06 = childCard.locator("[data-check-candidate]");
  await expect(row06).toContainText("NOT_RUN · no check on these bytes", { timeout: 60_000 });
  const on06Button = childCard.locator("[data-control='check-candidate']");
  await expect(on06Button).toBeEnabled({ timeout: 30_000 });
  const on06Post = checkPosted(page);
  await on06Button.click();
  const on06Response = await on06Post;
  const on06Body = on06Response.request().postDataJSON();
  const on06 = await on06Response.json();
  expect(on06.outcome).toBe("PASS");
  expect(on06Body.revision_id).toBe(childHead.revision_id);
  expect(on06Body.expected_source_digest).toBe(childHead.source_digest);
  await expect(row06).toContainText(on06.validation_id, { timeout: 30_000 });
  await expect(row06).toContainText("PASS");
  assertions.push(`06 Check candidate on ${childHead.revision_id} → ${on06.validation_id} PASS, receipt ${on06.upstream_gates.gate_receipt_id}`);

  const validationsBefore = network.entries.filter((entry) => entry.method === "POST" && entry.path.endsWith("/authoring/validations")).length;
  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  const line03 = page.locator("[data-gate-line]").first();
  await expect(line03).toContainText(on06.upstream_gates.gate_receipt_id, { timeout: 60_000 });
  const childCta = page.locator("[data-header-cta] button").first();
  await expect(childCta).toHaveText("Review registration", { timeout: 30_000 });
  expect(network.entries.filter((entry) => entry.method === "POST" && entry.path.endsWith("/authoring/validations")).length).toBe(validationsBefore);
  assertions.push(`03 reads the record 06 made: receipt ${on06.upstream_gates.gate_receipt_id}, CTA Review registration, no new POST`);

  /* New bytes on 03: Check there, read on 06. */
  await page.getByRole("tab", { name: /^Source/ }).click();
  const sourceBox = page.locator("textarea[name='Source']");
  await expect(sourceBox).toBeVisible({ timeout: 30_000 });
  await sourceBox.fill(`# QE-P19C ${NONCE} second head\n${await sourceBox.inputValue()}`);
  const headSave = page.getByRole("button", { name: "Save", exact: true });
  await expect(headSave).toBeEnabled({ timeout: 20_000 });
  const headWritten = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/drafts\/[^/]+\/revisions$/.test(new URL(r.url()).pathname));
  await headSave.click();
  const secondHead = (await (await headWritten).json()).revision as { revision_id: string; source_digest: string };
  await expect(childCta).toHaveText("Check candidate", { timeout: 30_000 });
  await expect(childCta).toBeEnabled({ timeout: 30_000 });
  const on03Post = checkPosted(page);
  await childCta.click();
  const on03Response = await on03Post;
  const on03Body = on03Response.request().postDataJSON();
  const on03 = await on03Response.json();
  expect(on03.outcome).toBe("PASS");
  await expect(childCta).toHaveText("Review registration", { timeout: 30_000 });

  /* One body: the same fields, this draft, this session, each head's exact revision and digest. */
  const { idempotency_key: key06, ...shape06 } = on06Body;
  const { idempotency_key: key03, ...shape03 } = on03Body;
  expect(key06).toBeTruthy();
  expect(key03).toBeTruthy();
  expect(Object.keys(shape03).sort()).toEqual(Object.keys(shape06).sort());
  expect(shape06).toEqual({ draft_id: child.draft_id, revision_id: childHead.revision_id, expected_source_digest: childHead.source_digest, session_id: sessionId });
  expect(shape03).toEqual({ draft_id: child.draft_id, revision_id: secondHead.revision_id, expected_source_digest: secondHead.source_digest, session_id: sessionId });
  assertions.push(`one body from both focuses: 06 ${JSON.stringify(shape06)}; 03 ${JSON.stringify(shape03)}; the server's answer has the same shape: ${on06.outcome} / ${on03.outcome}, 7 gates each (${on06.upstream_gates.gates.length}, ${on03.upstream_gates.gates.length})`);

  await page.goto(`${ROOT}/next/${sessionId}`);
  await expect(childCard.locator("[data-check-candidate]")).toContainText(on03.validation_id, { timeout: 60_000 });
  await expect(childCard.locator("[data-check-candidate]")).toContainText("PASS");
  const offered = childCard.locator("[data-check-candidate]");
  await expect(offered.getByRole("button", { name: "Check candidate" })).toBeDisabled();
  const reason06 = ((await offered.locator("[data-reason]").first().textContent()) ?? "").trim();
  /* F35, the AI half: the closed row says what comes next from the row's own record, and the server's detail stays one click away. */
  expect(reason06).toBe("Check candidate · already checked · PASS on these bytes · next: Register");
  const detail06 = offered.locator("[data-reason-detail]");
  await expect(detail06.locator("summary")).toHaveText("details");
  await detail06.locator("summary").click();
  await expect(detail06).toHaveAttribute("open", "");
  await expect(detail06).toContainText(/already checked · \S+ on these bytes/);
  assertions.push(`06 reads the record 03 made: ${on03.validation_id} PASS; Check candidate is closed on checked bytes, "${reason06}"; details open on "${((await detail06.textContent()) ?? "").replace(/\s+/g, " ").trim()}"`);

  /* The same exact body under a new key, API only: the server replays the one record whoever asks. */
  const replay = await context.request.post(`${API}/authoring/validations`, { headers: { Origin: ORIGIN, "x-portal-csrf": await csrf(context) }, data: { ...shape03, idempotency_key: `p19c-replay-${NONCE}` } });
  expect(replay.status(), await replay.text()).toBeLessThan(300);
  expect((await replay.json()).validation_id).toBe(on03.validation_id);
  assertions.push(`API only: the 03 body under another key answers the same ${on03.validation_id}`);

  await page.reload();
  await expect(page.locator("[data-next-card='child'] [data-check-candidate]")).toContainText(on03.validation_id, { timeout: 60_000 });
  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-gate-line]").first()).toContainText(on03.upstream_gates.gate_receipt_id, { timeout: 60_000 });
  const latest = await getJson(context, `${API}/authoring/validations?draft_id=${child.draft_id}&revision_id=${secondHead.revision_id}`);
  expect(latest.validation.validation_id).toBe(on03.validation_id);
  const latestFirst = await getJson(context, `${API}/authoring/validations?draft_id=${child.draft_id}&revision_id=${childHead.revision_id}`);
  expect(latestFirst.validation.validation_id).toBe(on06.validation_id);
  persistence.push(`page.reload() on 06 and a fresh 03 both read ${on03.validation_id}; GET authoring/validations?draft_id&revision_id names ${on06.validation_id} on the first head and ${on03.validation_id} on the second`);

  writeReceipt({
    test_id: "QE-P19C-branch-check",
    mapped_requirement_ids: ["QF-03-09", "QF-03-18", "QF-03-21"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: ["POST drafts request and answer (origin)", "GET drafts/{id}", "POST authoring/validations requests and answers on 03 and 06", "GET authoring/validations?draft_id&revision_id", "GET sessions/{id}/snapshot (analysis.find_counterexamples row)"],
    limitation: "QF-03-14 and QF-03-15 here are the typed disabled state with no market pin and no episode analysis; their positive halves are QE-W3C-parity-03 and QE-W3C-counterexamples-03. The move of the session onto the child is an API context pin, as QE-J08. The server offers Check once per bytes, so 03 and 06 are compared on two heads of one draft; the same-bytes replay under a new key is an API call",
  });
  await context.close();
});
