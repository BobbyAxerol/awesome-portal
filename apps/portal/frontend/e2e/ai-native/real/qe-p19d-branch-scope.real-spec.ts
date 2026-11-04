/**
 * Branch and the evaluation scope (A2 §9.8, §12.2, §13.5). Lane BROWSER_QUANTBT_REAL (a real run is read; none is made).
 *
 *  QF-SH-09 · the Activity `Branch` of 01, 02, 03, 04 and 05 opens 06 on the session; `Branch` on 06 creates the branch.
 *  QF-06-13 · Create branch → the child's 06: the settled turn's pins copied once, a pin made after that turn not carried, its own cursor, the
 *             exposure rows carried; the branch listed on the parent; a reload.
 *  QF-06-17 · 06 Activity › Switch to retrospective: the empty reason refused, a reason → a new revision, a reload; the exposure kept.
 *
 * Setup through the API (not under test): the pins. The turns are the person's Sends.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(30 * 60_000);

type Ref = { ref_kind: string; ref: string };

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[]; unpin?: Ref[] }) {
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, ...body } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

async function send(page: Page, text: string) {
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

async function settled(context: BrowserContext, sessionId: string) {
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
}

test("QE-P19D-branch-scope: Branch on 01-05 opens 06; Create branch carries the turn's pins once and the exposure; the scope switch on 06 Activity", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");

  const items = (await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspace}&status=COMPLETED&limit=50`)).items as { run_id: string; binding?: { alpha_id?: string | null } | null }[];
  const withAlpha = items.filter((item) => /^qe-j(03|05|06|10)-/.test(item.binding?.alpha_id ?? ""));
  expect(withAlpha.length).toBeGreaterThan(1);
  const run = withAlpha[0]!;
  const later = withAlpha.find((item) => item.run_id !== run.run_id)!;

  await page.goto(`${ROOT}/start`);
  await send(page, `QE-P19D ${NONCE}: a session to branch.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await settled(context, sessionId);
  await patchContext(context, sessionId, { pin: [{ ref_kind: "RUN", ref: run.run_id }, { ref_kind: "ALPHA", ref: run.binding!.alpha_id! }] });
  await page.reload();
  await send(page, "scenario:read_context");
  await expect(page.locator("main")).toContainText("I read what is pinned; one page is not the whole ledger.", { timeout: 180_000 });
  await settled(context, sessionId);
  const parentExposures = ((await getJson(context, `${API}/sessions/${sessionId}/exposures`)).items ?? []) as { exposure_id: string }[];
  expect(parentExposures.length).toBeGreaterThan(0);
  assertions.push(`setup (API, not under test): pins RUN ${run.run_id} + its alpha on ${sessionId}; the person's scenario:read_context left ${parentExposures.length} exposure rows`);

  /* 1 · QF-SH-09: Branch on the Activity tab of 01–05 opens 06 on this session (branches.create runs there). */
  const screens = [["01", `${ROOT}/s/${sessionId}`], ["02", `${ROOT}/write/${sessionId}`], ["03", `${ROOT}/refine/${sessionId}`], ["04", `${ROOT}/verify/${sessionId}`], ["05", `${ROOT}/read-results/${sessionId}`]] as const;
  const branchesBefore = ((await getJson(context, `${API}/sessions/${sessionId}/branches`)).items as unknown[]).length;
  for (const [name, path] of screens) {
    await page.goto(path);
    await page.getByRole("tab", { name: "Activity" }).first().click();
    const branch = page.getByRole("button", { name: "Branch", exact: true });
    await expect(branch, `Branch on ${name}`).toBeEnabled({ timeout: 60_000 });
    const title = (await branch.getAttribute("title")) ?? "";
    await branch.click();
    await page.waitForURL(new RegExp(`/next/${sessionId}$`), { timeout: 30_000 });
    await expect(page.locator("[data-screen='06 Next Version']")).toBeVisible({ timeout: 60_000 });
    assertions.push(`${name} Activity › Branch ("${title.slice(0, 90)}") → 06 of ${sessionId}`);
  }
  expect(((await getJson(context, `${API}/sessions/${sessionId}/branches`)).items as unknown[]).length).toBe(branchesBefore);
  expect(network.entries.filter((entry) => entry.method === "POST" && entry.path.endsWith("/control"))).toEqual([]);
  assertions.push(`those five clicks created no branch (GET branches ${branchesBefore} items) and sent no tasks.control`);

  /* A pin made after the settled turn: the branch must not carry it. */
  await patchContext(context, sessionId, { pin: [{ ref_kind: "RUN", ref: later.run_id }] });
  const parentAtBranch = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  expect(JSON.stringify(parentAtBranch.context.pinned_refs)).toContain(later.run_id);

  /* 2 · QF-06-13: Branch on 06. */
  await page.goto(`${ROOT}/next/${sessionId}`);
  await page.getByRole("tab", { name: "Activity" }).click();
  const scopeBlock = page.locator("[data-evaluation-scope]");
  await expect(scopeBlock).toBeVisible({ timeout: 60_000 });
  const branch = page.getByRole("button", { name: "Branch", exact: true });
  await expect(branch).toBeEnabled({ timeout: 60_000 });
  await branch.click();
  const dialog = page.getByRole("dialog", { name: "Branch" });
  await expect(dialog).toContainText("exposure");
  await expect(dialog).toContainText("carried from the parent up to that turn · never reset");
  /* S12-A3I (QF-06-13): the dialog says what the child holds, as BR-85 runs it (checked against the server below). */
  await expect(dialog).toContainText("that turn's pins, copied once and re-checked for you · a pin made after that turn is not carried · the parent's pins stay");
  await expect(dialog).toContainText("its own · starts empty · the parent's cursor, picks and turn text are not carried");
  const offered = await getJson(context, `${API}/sessions/${sessionId}/branches`);
  const turnRef = (offered.available_actions as { action_id: string; target_ref: string }[]).find((row) => row.action_id === "branches.create")!.target_ref;
  await expect(dialog).toContainText(turnRef);
  await dialog.getByRole("textbox", { name: "reason · optional" }).fill(`QE-P19D ${NONCE}: another path`);
  const created = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/sessions/${sessionId}/branches`);
  await dialog.getByRole("button", { name: "Create branch" }).click();
  const response = await created;
  expect(response.status(), await response.text()).toBeLessThan(300);
  const body = await response.json();
  const childId = body.child_session.session_id as string;
  await page.waitForURL(new RegExp(`/next/${childId}$`), { timeout: 60_000 });
  await expect(page.locator("[data-screen='06 Next Version']")).toBeVisible({ timeout: 60_000 });
  const child = await getJson(context, `${API}/sessions/${childId}/snapshot`);
  const parentNow = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const childPins = (child.context.pinned_refs as Ref[]).map((ref) => `${ref.ref_kind}:${ref.ref}`);
  expect(childPins).toContain(`RUN:${run.run_id}`);
  expect(childPins).toContain(`ALPHA:${run.binding!.alpha_id!}`);
  expect(childPins, "a pin made after the settled turn is not carried").not.toContain(`RUN:${later.run_id}`);
  expect(parentNow.context.pinned_refs).toEqual(parentAtBranch.context.pinned_refs);
  expect(child.event_cursor, "the child's cursor is its own").toBeLessThan(parentNow.event_cursor);
  expect(child.context.revision).not.toBe(parentNow.context.revision);
  const childExposures = ((await getJson(context, `${API}/sessions/${childId}/exposures`)).items ?? []) as { exposure_id: string; inherited_from_branch?: { parent_session_id: string } | null }[];
  const inherited = childExposures.filter((row) => row.inherited_from_branch?.parent_session_id === sessionId);
  expect(inherited.length).toBe(parentExposures.length);
  assertions.push(`Branch → dialog (from turn ${turnRef}, exposure carried) → POST branches ${response.status()} → 06 of ${childId}; child pins [${childPins.join(", ")}]: the turn's pins, not RUN ${later.run_id} pinned after it; parent pins unchanged; event_cursor child ${child.event_cursor} < parent ${parentNow.event_cursor}, context revision ${child.context.revision} vs ${parentNow.context.revision}; ${inherited.length} exposure rows inherited of ${parentExposures.length}`);

  await page.getByRole("tab", { name: "Activity" }).click();
  await expect(page.locator("[data-branched-from]")).toContainText(`branched from ${sessionId} · turn ${turnRef}`, { timeout: 60_000 });
  await page.reload();
  await page.getByRole("tab", { name: "Activity" }).click();
  await expect(page.locator("[data-branched-from]")).toContainText(`branched from ${sessionId}`, { timeout: 60_000 });
  await page.getByRole("tab", { name: "Context" }).click();
  await expect(page.locator("[data-exposure-unit]").first()).toContainText(run.run_id, { timeout: 60_000 });
  const listed = await getJson(context, `${API}/sessions/${sessionId}/branches`);
  expect(JSON.stringify(listed.items)).toContain(childId);
  const lineage = await getJson(context, `${API}/sessions/${childId}/branches`);
  expect(lineage.parent.parent_session_id).toBe(sessionId);
  assertions.push(`after page.reload() the child's Activity says "branched from ${sessionId}", Context draws the exposure unit of ${run.run_id}; GET branches lists ${childId} on the parent and names the parent on the child`);

  /* 3 · QF-06-17: the scope switch on 06 Activity (of the parent). */
  await page.goto(`${ROOT}/next/${sessionId}`);
  await page.getByRole("tab", { name: "Activity" }).click();
  const scopeRead = await getJson(context, `${API}/sessions/${sessionId}/evaluation-scope`);
  expect(scopeRead.mode).toBe("CAUSAL");
  await expect(scopeBlock).toContainText("evaluation scope · CAUSAL", { timeout: 60_000 });
  const switchButton = scopeBlock.getByRole("button", { name: "Switch to retrospective" });
  await expect(switchButton).toBeEnabled({ timeout: 60_000 });
  await switchButton.click();
  const scopeDialog = page.getByRole("dialog", { name: "Switch to retrospective" });
  await expect(scopeDialog).toContainText(`revision ${scopeRead.seq + 1}`);
  await expect(scopeDialog).toContainText("retrospective is a one-way switch for this session");
  const beforeEmpty = network.entries.length;
  await scopeDialog.locator("[data-confirm-go]").click();
  await expect(scopeDialog.locator("[data-confirm-refusal]")).toContainText("write the reason first · a scope switch needs one");
  expect(network.entries.slice(beforeEmpty).filter((entry) => entry.method === "POST")).toEqual([]);
  const reason = `QE-P19D ${NONCE}: reading past the cutoff on purpose.`;
  await scopeDialog.getByRole("textbox", { name: "reason · required" }).fill(reason);
  const switched = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/sessions/${sessionId}/evaluation-scope/retrospective`);
  await scopeDialog.locator("[data-confirm-go]").click();
  const switchResponse = await switched;
  expect(switchResponse.status(), await switchResponse.text()).toBeLessThan(300);
  await expect(scopeBlock).toContainText(`evaluation scope · RETROSPECTIVE · revision ${scopeRead.seq + 1}`, { timeout: 30_000 });
  const after = await getJson(context, `${API}/sessions/${sessionId}/evaluation-scope`);
  expect(after.mode).toBe("RETROSPECTIVE");
  expect(after.seq).toBe(scopeRead.seq + 1);
  expect(after.exposure).toBe("KEPT");
  expect(JSON.stringify(after.history)).toContain(reason);
  const exposuresAfter = ((await getJson(context, `${API}/sessions/${sessionId}/exposures`)).items ?? []) as { exposure_id: string }[];
  for (const row of parentExposures) expect(exposuresAfter.map((item) => item.exposure_id)).toContain(row.exposure_id);
  await page.reload();
  await page.getByRole("tab", { name: "Activity" }).click();
  await expect(page.locator("[data-evaluation-scope]")).toContainText(`evaluation scope · RETROSPECTIVE · revision ${scopeRead.seq + 1}`, { timeout: 60_000 });
  await expect(page.locator("[data-evaluation-scope]").getByRole("button", { name: "Switch to retrospective" })).toBeDisabled({ timeout: 30_000 });
  assertions.push(`06 Activity › Switch to retrospective: dialog "revision ${scopeRead.seq + 1}"; empty reason → "write the reason first · a scope switch needs one", no POST; reason typed → POST ${switchResponse.status()}; GET evaluation-scope RETROSPECTIVE seq ${scopeRead.seq} → ${after.seq}, exposure KEPT, history holds the reason, every exposure row kept; after page.reload() 06 Activity reads the same and the switch is no longer offered`);

  /* QF-SH-09: the route itself. No screen posts it (the Activity control opens 06), so it is read through the API. */
  const taskOf = ((await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items as { task_id?: string }[]).find((item) => item.task_id)!.task_id!;
  const branchControl = await context.request.post(`${API}/tasks/${taskOf}/control`, { headers: await headers(context), data: { control: "BRANCH", idempotency_key: `p19d-branch-control-${NONCE}` } });
  expect(branchControl.status(), await branchControl.text()).toBe(200);
  const branchAnswer = await branchControl.json();
  expect(branchAnswer.applied).toBe(false);
  expect(branchAnswer.reason_code).toBe("BRANCH_USE_BRANCHES_CREATE");
  assertions.push(`POST tasks/{id}/control BRANCH through the API → 200 applied false, reason ${branchAnswer.reason_code}: nothing branched`);

  writeReceipt({ test_id: "QE-P19D-branch-scope", mapped_requirement_ids: ["QF-SH-09", "QF-06-13", "QF-06-17"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [run.run_id],
    persistence_assertion_refs: ["page.reload() of the child's 06 (Activity, Context)", "page.reload() of the parent's 06 Activity after the switch", "GET sessions/{id}/branches, evaluation-scope, exposures, snapshot"],
    expected_source_refs: ["GET sessions/{id}/branches (available_actions, items, parent)", "GET sessions/{id}/snapshot of parent and child", "GET sessions/{id}/exposures", "GET sessions/{id}/evaluation-scope"],
    limitation: "pins through the API (setup); the Branch row of 01–05 is the navigation.resolve hand-off to 06, not a tasks.control BRANCH (the consumer operation of the matrix row is BRANCH_USE_BRANCHES_CREATE: branches.create runs on 06)" });
  await context.close();
});
