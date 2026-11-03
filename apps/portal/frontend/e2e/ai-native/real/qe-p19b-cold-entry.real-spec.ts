/**
 * The cold entry of 02 on the cell (S12-P19, QF-02-19, QF-02-21). Lane BROWSER_DOMAIN_REAL.
 *
 * Blank study and Start from template, each in a session and read back after a reload. Blank study without a session writes a draft the person finds again in
 * Pick a source. Pick a source: a workspace draft pins it (nothing is written to the draft), a registered row opens a child draft of those bytes.
 *
 * The registered row reuses a version earlier specs registered in the workspace, so nothing new is admitted to Research. No setup through the API otherwise.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ROOT, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(10 * 60_000);

type Draft = { draft_id: string; session_id: string | null; origin: { kind: string; template_id?: string; alpha_version_id?: string }; alpha_id: string | null; head: { revision_id: string; source_digest: string; byte_length: number }; registration: { state: string; locked?: boolean } };
type Revision = { revision_id: string; source_text: string; source_digest: string };
type Sources = { drafts: { entries: Draft[] }; registered: { availability: string; entries: { alpha_id: string; alpha_version_id: string; source_digest: string; version_label?: string; lifecycle_state: string }[] } };

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function openSession(page: Page, text: string): Promise<string> {
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  return /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
}

const draftPost = (page: Page) => page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/drafts"));

test("QE-P19B-cold-create: Blank study and Start from template each make the draft the server reads back, also after a reload; without a session the draft waits in Pick a source", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];
  const cold = page.getByRole("group", { name: "Cold entry" });
  const editor = page.locator("textarea[name='Source']");

  /* Blank study in a session. */
  const blankSession = await openSession(page, `QE-P19B ${NONCE}: a blank study.`);
  await expect(cold.getByRole("button", { name: "Blank study" })).toBeEnabled({ timeout: 60_000 });
  const blankPost = draftPost(page);
  await cold.getByRole("button", { name: "Blank study" }).click();
  const blankResponse = await blankPost;
  expect(blankResponse.status()).toBe(201);
  expect((blankResponse.request().postDataJSON() as { origin: unknown; session_id: string })).toMatchObject({ origin: { kind: "BLANK" }, session_id: blankSession });
  const blank = (await blankResponse.json()) as Draft;
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await expect(editor).toHaveValue("");
  const blankRead = await getJson<Draft>(context, `${API}/drafts/${blank.draft_id}`);
  expect(blankRead.origin.kind).toBe("BLANK");
  expect(blankRead.session_id).toBe(blankSession);
  expect(blankRead.head.byte_length).toBe(0);
  await page.reload();
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await expect(page.locator("[data-source-base]")).toContainText(blankRead.head.revision_id, { timeout: 30_000 });
  await expect(editor).toHaveValue("");
  await expect(page.locator("[data-cold-entry]")).toHaveCount(0);
  const blankAxis = (await getJson(context, `${API}/sessions/${blankSession}/snapshot`)).axes.draft;
  expect(blankAxis?.draft_id).toBe(blank.draft_id);
  persistence.push(`page.reload() after Blank study: the editor opens ${blankRead.head.revision_id} of ${blank.draft_id}, the snapshot's draft axis names it, the cold entry is gone`);
  assertions.push(`Blank study → POST drafts 201 origin BLANK session ${blankSession} → ${blank.draft_id}; GET draft origin BLANK, 0 bytes; the editor is empty`);

  /* Start from template in a session. */
  const templateSession = await openSession(page, `QE-P19B ${NONCE}: from the template.`);
  await expect(cold.getByRole("button", { name: "Start from template" })).toBeEnabled({ timeout: 60_000 });
  const templatePost = draftPost(page);
  await cold.getByRole("button", { name: "Start from template" }).click();
  const templateResponse = await templatePost;
  expect(templateResponse.status()).toBe(201);
  const template = (await templateResponse.json()) as Draft;
  expect(template.origin).toMatchObject({ kind: "TEMPLATE", template_id: "sma-regime-example@1.1.0" /* A3-C (F10a): the weight template is the default */ });
  const templateHead = await getJson<Revision>(context, `${API}/drafts/${template.draft_id}/revisions/${template.head.revision_id}`);
  await expect(editor).toHaveValue(templateHead.source_text, { timeout: 30_000 });
  await page.reload();
  await expect(editor).toHaveValue(templateHead.source_text, { timeout: 30_000 });
  await expect(page.locator("[data-source-base]")).toContainText(template.head.revision_id);
  expect((await getJson(context, `${API}/sessions/${templateSession}/snapshot`)).axes.draft?.draft_id).toBe(template.draft_id);
  persistence.push(`page.reload() after Start from template: the editor holds the bytes of GET revision ${template.head.revision_id}`);
  assertions.push(`Start from template → POST drafts 201 origin TEMPLATE sma-regime-example@1.1.0 → ${template.draft_id}; the editor equals GET revision`);

  /* Without a session: the draft is the server's, a reload returns to the cold entry and the picker finds it. */
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  expect(page.url()).not.toMatch(/ses_/);
  await expect(cold.getByRole("button", { name: "Blank study" })).toBeEnabled({ timeout: 60_000 });
  const lonePost = draftPost(page);
  await cold.getByRole("button", { name: "Blank study" }).click();
  const loneResponse = await lonePost;
  expect(loneResponse.status()).toBe(201);
  const lone = (await loneResponse.json()) as Draft;
  expect(lone.session_id ?? null).toBeNull();
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await expect(page.locator("[data-cold-entry]")).toBeVisible({ timeout: 30_000 });
  await cold.getByRole("button", { name: "Pick a source" }).click();
  const picker = page.getByRole("group", { name: "Source picker" });
  await expect(picker.getByRole("button").filter({ hasText: lone.draft_id })).toBeVisible({ timeout: 30_000 });
  persistence.push(`no session: page.reload() returns to the cold entry (no session holds the draft); Pick a source lists ${lone.draft_id}, read from GET authoring/sources`);
  assertions.push(`Blank study with no session → POST drafts 201 ${lone.draft_id}, session null`);

  writeReceipt({
    test_id: "QE-P19B-cold-create",
    mapped_requirement_ids: ["QF-02-19"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: [`GET ${API}/drafts/{id}`, `GET ${API}/drafts/{id}/revisions/{rid}`, `GET ${API}/sessions/{id}/snapshot (axes.draft)`, `GET ${API}/authoring/sources`],
  });
  await context.close();
});

test("QE-P19B-cold-pick: Pick a source pins a workspace draft and writes nothing to it; a registered row opens a child draft of the registered bytes; both survive a reload", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];
  const editor = page.locator("textarea[name='Source']");

  const sources = await getJson<Sources>(context, `${API}/authoring/sources`);
  expect(sources.registered.availability).not.toBe("UNAVAILABLE");
  const registered = sources.registered.entries.find((entry) => entry.lifecycle_state === "DRAFT" && entry.alpha_id.startsWith("qe-"))!;
  expect(registered, "a registered version from an earlier spec").toBeTruthy();
  const workspaceDraft = sources.drafts.entries.find((entry) => !entry.registration.locked && entry.head.byte_length > 0)!;
  expect(workspaceDraft, "an editable workspace draft").toBeTruthy();

  /* A workspace draft. */
  const first = await openSession(page, `QE-P19B ${NONCE}: pick a draft.`);
  const cold = page.getByRole("group", { name: "Cold entry" });
  await cold.getByRole("button", { name: "Pick a source" }).click();
  const picker = page.getByRole("group", { name: "Source picker" });
  const draftsSection = picker.locator("[data-picker-section='drafts']");
  const row = draftsSection.getByRole("button").filter({ hasText: workspaceDraft.draft_id });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row.locator("[data-pick-head]")).toContainText("editable");
  const before = await getJson<Draft>(context, `${API}/drafts/${workspaceDraft.draft_id}`);
  const pinned = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname.endsWith(`/sessions/${first}/context`));
  await row.click();
  const pinResponse = await pinned;
  expect(pinResponse.status()).toBe(200);
  expect((pinResponse.request().postDataJSON() as { pin: unknown[] }).pin).toEqual([{ ref_kind: "DRAFT", ref: workspaceDraft.draft_id }]);
  const head = await getJson<Revision>(context, `${API}/drafts/${workspaceDraft.draft_id}/revisions/${before.head.revision_id}`);
  await expect(editor).toHaveValue(head.source_text, { timeout: 30_000 });
  await expect(picker).toHaveCount(0);
  const snapshot = await getJson(context, `${API}/sessions/${first}/snapshot`);
  expect((snapshot.context.pinned_refs as { ref_kind: string; ref: string }[]).filter((ref) => ref.ref_kind === "DRAFT")).toEqual([expect.objectContaining({ ref: workspaceDraft.draft_id })]);
  expect(snapshot.axes.draft?.draft_id).toBe(workspaceDraft.draft_id);
  await page.reload();
  await expect(editor).toHaveValue(head.source_text, { timeout: 30_000 });
  expect((await getJson<Draft>(context, `${API}/drafts/${workspaceDraft.draft_id}`)).head.revision_id).toBe(before.head.revision_id);
  persistence.push(`page.reload() after the draft pick: the editor holds ${before.head.revision_id}; the draft's head did not move`);
  assertions.push(`Pick a source › ${workspaceDraft.draft_id} ("${(await getJson(context, `${API}/drafts/${workspaceDraft.draft_id}`)).draft_id}") → PATCH context 200 pin DRAFT; the snapshot pins it and its draft axis names it; the editor equals GET revision; nothing written to the draft`);

  /* A registered row. */
  const second = await openSession(page, `QE-P19B ${NONCE}: pick a registered version.`);
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Pick a source" }).click();
  const registeredSection = page.getByRole("group", { name: "Source picker" }).locator("[data-picker-section='registered']");
  const registeredRow = registeredSection.getByRole("button").filter({ hasText: registered.alpha_id }).first();
  await expect(registeredRow).toBeVisible({ timeout: 30_000 });
  await expect(registeredRow).toHaveText(new RegExp(`${registered.alpha_id} .*registered · read-only`));
  const childPost = draftPost(page);
  await registeredRow.click();
  const childResponse = await childPost;
  const child = (await childResponse.json()) as Draft;
  expect(childResponse.status(), JSON.stringify(child).slice(0, 300)).toBe(201);
  expect((childResponse.request().postDataJSON() as { origin: unknown }).origin).toEqual({ kind: "REGISTERED_VERSION", alpha_version_id: registered.alpha_version_id });
  const childRead = await getJson<Draft>(context, `${API}/drafts/${child.draft_id}`);
  expect(childRead.origin).toMatchObject({ kind: "REGISTERED_VERSION", alpha_version_id: registered.alpha_version_id });
  expect(childRead.head.source_digest.replace(/^sha256:/, "")).toBe(registered.source_digest.replace(/^sha256:/, ""));
  const childHead = await getJson<Revision>(context, `${API}/drafts/${child.draft_id}/revisions/${childRead.head.revision_id}`);
  await expect(editor).toHaveValue(childHead.source_text, { timeout: 30_000 });
  await page.reload();
  await expect(editor).toHaveValue(childHead.source_text, { timeout: 30_000 });
  expect((await getJson(context, `${API}/sessions/${second}/snapshot`)).axes.draft?.draft_id).toBe(child.draft_id);
  persistence.push(`page.reload() after the registered pick: the editor holds the child's head; the snapshot's draft axis names ${child.draft_id}`);
  assertions.push(`Pick a source › ${registered.alpha_id} ${registered.alpha_version_id} → POST drafts 201 origin REGISTERED_VERSION → child ${child.draft_id}; its head digest = the registered source digest from GET authoring/sources; the editor equals GET revision`);

  writeReceipt({
    test_id: "QE-P19B-cold-pick",
    mapped_requirement_ids: ["QF-02-21"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: [`GET ${API}/authoring/sources`, `GET ${API}/drafts/{id}`, `GET ${API}/drafts/{id}/revisions/{rid}`, `GET ${API}/sessions/{id}/snapshot`],
    limitation: "the registered row is a version an earlier spec registered in this workspace",
  });
  await context.close();
});
