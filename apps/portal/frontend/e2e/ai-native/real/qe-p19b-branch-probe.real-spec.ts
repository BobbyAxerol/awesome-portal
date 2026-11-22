/**
 * Registered bytes on 02 on the cell (S12-P19, QF-02-33, QF-02-29). Lane BROWSER_DOMAIN_REAL (no run is made).
 *
 * A draft whose bytes were registered opens read-only. `Quick QuantBT probe` prepares one experiment on that version and opens 04 on it. `Branch to edit` makes a child
 * draft of the head; the parent keeps its bytes. The draft is a registered one earlier specs left in the workspace, picked by the person, so nothing new is admitted.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ROOT, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(10 * 60_000);

type Draft = { draft_id: string; session_id: string | null; origin: { kind: string; parent_revision_id?: string }; alpha_id: string | null;
  head: { revision_id: string; source_digest: string; byte_length: number }; registration: { state: string; locked?: boolean; registration_id?: string | null; alpha_version_id?: string | null } };
type Revision = { revision_id: string; source_text: string; source_digest: string };

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function openOn(page: Page, draft: Draft, text: string, readOnly = true): Promise<string> {
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Pick a source" }).click();
  const row = page.getByRole("group", { name: "Source picker" }).locator("[data-picker-section='drafts']").getByRole("button").filter({ hasText: draft.draft_id });
  await expect(row).toBeVisible({ timeout: 30_000 });
  if (readOnly) await expect(row.locator("[data-pick-head]")).toContainText("opens read-only");
  else await expect(row.locator("[data-pick-head]")).not.toContainText("opens read-only");
  const pinned = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname.endsWith(`/sessions/${sessionId}/context`));
  await row.click();
  expect((await pinned).status()).toBe(200);
  return sessionId;
}

test("QE-P19B-branch-to-edit: registered bytes open read-only; Branch to edit makes a child draft of the head, the parent keeps its bytes, and a reload keeps the child", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const sources = await getJson<{ drafts: { entries: Draft[] } }>(context, `${API}/authoring/sources`);
  const locked = sources.drafts.entries.find((entry) => entry.registration.state === "DRAFT" && entry.registration.locked === true)!;
  expect(locked, "a registered draft from an earlier spec").toBeTruthy();
  const sessionId = await openOn(page, locked, `QE-P19B ${NONCE}: registered bytes.`);

  const head = await getJson<Revision>(context, `${API}/drafts/${locked.draft_id}/revisions/${locked.head.revision_id}`);
  const editor = page.locator("textarea[name='Source']");
  await expect(editor).toHaveValue(head.source_text, { timeout: 30_000 });
  await expect(page.locator("[data-source-editor='READ_ONLY']")).toBeVisible();
  await expect(editor).toHaveAttribute("readonly", "");
  await expect(page.locator("[data-read-only-banner]")).toContainText("read-only · registered bytes · edits open a child draft");
  await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  assertions.push(`Pick a source › ${locked.draft_id} (registered, "opens read-only") → the editor holds GET revision ${head.revision_id}, read-only, banner "read-only · registered bytes · edits open a child draft", no Save`);

  const branch = page.getByRole("button", { name: "Branch to edit", exact: true });
  await expect(branch).toBeEnabled({ timeout: 30_000 });
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/drafts"));
  await branch.click();
  const response = await posted;
  const child = (await response.json()) as Draft;
  expect(response.status(), JSON.stringify(child).slice(0, 300)).toBe(201);
  expect((response.request().postDataJSON() as { origin: unknown; session_id: string })).toMatchObject({ origin: { kind: "PARENT_REVISION", parent_revision_id: head.revision_id }, session_id: sessionId });
  const childRead = await getJson<Draft>(context, `${API}/drafts/${child.draft_id}`);
  expect(childRead.origin).toMatchObject({ kind: "PARENT_REVISION", parent_revision_id: head.revision_id });
  expect(childRead.head.source_digest).toBe(head.source_digest);
  expect(childRead.draft_id).not.toBe(locked.draft_id);
  expect(childRead.registration.locked, "the same bytes keep their registration; the child is not the draft that registered them").toBe(false);
  assertions.push(`Branch to edit → POST drafts 201 origin PARENT_REVISION ${head.revision_id} → child ${child.draft_id}; GET child: same digest, registration ${childRead.registration.state} not locked on the child`);

  /* The child takes the session's DRAFT pin, so the editor moves to it. */
  await expect(page.locator("[data-source-editor='EDIT']")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-source-base]")).toContainText(childRead.head.revision_id);
  await expect(editor).not.toHaveAttribute("readonly", "");
  const edited = `${head.source_text}\n# QE-P19B child ${NONCE}\n`;
  await editor.fill(edited);
  const saved = page.waitForResponse((r) => r.request().method() === "POST" && /\/drafts\/[^/]+\/revisions$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const saveResponse = await saved;
  expect(saveResponse.status()).toBe(201);
  expect(new URL(saveResponse.url()).pathname).toContain(child.draft_id);

  await page.reload();
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await expect(editor).toHaveValue(edited, { timeout: 30_000 });
  await expect(page.locator("[data-source-editor='EDIT']")).toBeVisible();
  const parentAfter = await getJson<Draft>(context, `${API}/drafts/${locked.draft_id}`);
  expect(parentAfter.head.revision_id).toBe(locked.head.revision_id);
  expect((await getJson<Revision>(context, `${API}/drafts/${locked.draft_id}/revisions/${locked.head.revision_id}`)).source_digest).toBe(head.source_digest);
  assertions.push(`the child takes the session's DRAFT pin and opens in the editor on its own head, editable; Save writes a revision on ${child.draft_id}; after page.reload() it still holds the child's bytes; the parent's head and digest did not move`);

  writeReceipt({
    test_id: "QE-P19B-branch-to-edit",
    mapped_requirement_ids: ["QF-02-33"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload(): the editor holds the child's saved bytes, EDIT mode", `GET ${API}/drafts/{parent}: head and digest unchanged`],
    expected_source_refs: [`GET ${API}/authoring/sources`, `GET ${API}/drafts/{id}`, `GET ${API}/drafts/{id}/revisions/{rid}`],
    limitation: "the registered draft is one an earlier spec left in this workspace",
  });
  await context.close();
});

test("QE-P19B-quick-probe: Quick QuantBT probe reads the registration, prepares one experiment on that version and opens 04 on it; no run starts", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const sources = await getJson<{ drafts: { entries: Draft[] } }>(context, `${API}/authoring/sources`);
  const locked = sources.drafts.entries.filter((entry) => entry.registration.state === "DRAFT" && entry.registration.locked === true).at(1) ?? sources.drafts.entries.find((entry) => entry.registration.locked === true)!;
  expect(locked, "a registered draft from an earlier spec").toBeTruthy();
  const sessionId = await openOn(page, locked, `QE-P19B ${NONCE}: a quick probe.`);
  await expect(page.locator("[data-source-editor='READ_ONLY']")).toBeVisible({ timeout: 30_000 });
  const read = await getJson<Draft>(context, `${API}/drafts/${locked.draft_id}`);
  const registrationId = read.registration.registration_id!;
  expect(registrationId).toBeTruthy();

  await page.getByRole("button", { name: "Actions", exact: true }).click();
  const probe = page.getByRole("group", { name: "Actions list" }).getByRole("button", { name: "Quick QuantBT probe" });
  await expect(probe).toBeEnabled({ timeout: 30_000 });
  const registrationRead = page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname.endsWith(`/authoring/registrations/${registrationId}`));
  const experimentPost = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/experiments"));
  await probe.click();
  const registrationResponse = await registrationRead;
  expect(registrationResponse.status()).toBe(200);
  const receipt = await registrationResponse.json();
  const created = await experimentPost;
  const body = await created.json();
  expect(created.status(), JSON.stringify(body).slice(0, 400)).toBeLessThan(300);
  const sent = created.request().postDataJSON() as { session_id: string; question: string; spec: { source: { kind: string; alpha_id: string; alpha_version_id: string; digest: string } } };
  expect(sent.session_id).toBe(sessionId);
  expect(sent.question).toBe(`Quick QuantBT probe of ${receipt.alpha_version_id} on the fixed imported profile`);
  expect(sent.spec.source).toEqual({ kind: "REGISTERED_ALPHA_VERSION", alpha_id: receipt.alpha_id, alpha_version_id: receipt.alpha_version_id, digest: receipt.source_digest });
  const experimentId = body.experiment.experiment_id as string;
  await page.waitForURL(new RegExp(`/verify/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-screen='04 Verify Probe']").or(page.locator("[data-screen^='04']")).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("main")).toContainText(receipt.alpha_version_id, { timeout: 60_000 });
  assertions.push(`Actions › Quick QuantBT probe → GET authoring/registrations/${registrationId} 200 → POST experiments ${created.status()} → ${experimentId} on ${receipt.alpha_version_id}, digest = the receipt's → 04 on the session, naming the version`);

  const detail = await getJson(context, `${API}/experiments/${experimentId}`);
  expect(detail.experiment.experiment_id).toBe(experimentId);
  expect(detail.commands ?? []).toEqual([]);
  expect(detail.approvals ?? []).toEqual([]);
  const listed = await getJson(context, `${API}/experiments?session_id=${sessionId}`);
  expect((listed.items as { experiment_id: string }[]).map((item) => item.experiment_id)).toEqual([experimentId]);
  await page.reload();
  await expect(page.locator("main")).toContainText(receipt.alpha_version_id, { timeout: 60_000 });
  assertions.push(`GET experiments/${experimentId}: no approval, no command, so no run; after page.reload() 04 still names the version; the session lists that one experiment`);

  writeReceipt({
    test_id: "QE-P19B-quick-probe",
    mapped_requirement_ids: ["QF-02-29"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload() of 04 reads the experiment from the server", `GET ${API}/experiments?session_id= lists it once`],
    expected_source_refs: [`GET ${API}/authoring/registrations/{id}`, `GET ${API}/experiments/{id}`, "POST experiments request body"],
    limitation: "the registered draft is one an earlier spec left in this workspace; no data is pinned, so the plan on 04 waits for the person's data and windows",
  });
  await context.close();
});
