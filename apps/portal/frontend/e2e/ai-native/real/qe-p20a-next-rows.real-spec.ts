/**
 * 06 Next Version on the cell (S12-P20). Lane BROWSER_QUANTBT_REAL: a real run's evidence is read and cited; none is made.
 *
 *  QF-06-14 · on 06: Accept proposal, Retract of the person's own record, Save draft entry and Approve core, each read back from the alpha's profile and after a reload.
 *  QF-06-16 · the composer Actions of 06: each row runs or routes with the session (Analyze this, Find counterexamples → 02; Compare with baseline, Save lesson → 05; Run this batch → 04;
 *             Quick QuantBT probe prepares one experiment on the registered version and opens 04), and `Indicators` opens the shared picker. Without a registered version Quick probe
 *             says why; without a session the routed rows say why.
 *
 * Setup through the API (not under test): the pins. The proposal is the scripted TEST_ADAPTER memory_propose, the person's record is their Save lesson on 05.
 */
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(20 * 60_000);

type Ref = { ref_kind: string; ref: string };
type Core = { core_revision: string | null; core_idea: { entry_id: string; text: string } | null; invariants: { entry_id: string; text: string }[]; drafts: { entry_id: string; kind: string; text: string }[] };
type Observation = { record_id: string; review_status: string; author: { source: string }; accepted?: { acceptance_id: string } | null; retracted?: { reason: string } | null };
type Profile = { observations: Observation[]; core: Core };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[] }) {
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

async function newSession(page: Page, context: BrowserContext, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await send(page, text);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await settled(context, sessionId);
  return sessionId;
}

async function open06(page: Page, sessionId: string) {
  await page.goto(`${ROOT}/next/${sessionId}`);
  await expect(page.locator("[data-screen='06 Next Version']")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
}

async function row(page: Page, label: string): Promise<Locator> {
  const actions = page.getByRole("button", { name: "Actions", exact: true });
  await actions.click();
  const item = page.locator(`[data-action-row='${label}']`);
  await expect(item).toBeVisible({ timeout: 30_000 });
  return item.getByRole("button", { name: label, exact: true });
}

test("QE-P20A-next-records: on 06 Accept proposal, Retract and Approve core read back from the profile, also after a reload", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");

  /* A completed imported run whose alpha has no approved core. */
  const items = (await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspace}&status=COMPLETED&limit=50`)).items as { run_id: string; binding?: { alpha_id?: string | null } | null }[];
  let run: { run_id: string; alphaId: string } | null = null;
  for (const item of items) {
    const alpha = item.binding?.alpha_id ?? "";
    if (!/^qe-(?!p20b)/.test(alpha)) continue;
    const held = await getJson<Profile>(context, `${API}/profiles/${alpha}`);
    if (held.core.core_revision === null) { run = { run_id: item.run_id, alphaId: alpha }; break; }
  }
  expect(run, "a completed run of an alpha with no approved core").toBeTruthy();
  const { run_id: runId, alphaId } = run!;
  const profileOf = () => getJson<Profile>(context, `${API}/profiles/${alphaId}`);

  const sessionId = await newSession(page, context, `QE-P20A ${NONCE}: records on 06.`);
  await patchContext(context, sessionId, { pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alphaId }] });
  assertions.push(`setup (API, not under test): ${sessionId} pins RUN ${runId} + ALPHA ${alphaId} (no approved core)`);

  /* Setup on 05 (the person's and the scripted adapter's own routes): the proposal and the person's record. */
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  const before = new Set((await profileOf()).observations.map((record) => record.record_id));
  await send(page, "scenario:read_context");
  await expect(page.locator("main")).toContainText("I read what is pinned; one page is not the whole ledger.", { timeout: 180_000 });
  await settled(context, sessionId);
  await page.reload();
  await send(page, "scenario:memory_propose decision=DEPRIORITIZE");
  await expect(page.locator("main")).toContainText("Proposals wait for you; I record nothing.", { timeout: 180_000 });
  await settled(context, sessionId);
  const proposal = (await profileOf()).observations.find((record) => !before.has(record.record_id));
  expect(proposal, "the scripted memory_propose left an observation").toBeTruthy();
  expect(proposal!.author.source).not.toBe("USER");
  expect(proposal!.review_status).toBe("PROPOSED");
  await page.reload();
  const memoryCard = page.locator("[data-memory-readout]").first();
  await expect(memoryCard.getByRole("button", { name: "Save lesson" })).toBeEnabled({ timeout: 60_000 });
  await memoryCard.getByRole("button", { name: "Save lesson" }).click();
  const lesson = page.getByRole("form", { name: "Save lesson" });
  await lesson.getByRole("radio", { name: /observation/ }).check();
  await lesson.getByRole("textbox", { name: "lesson" }).fill(`QE-P20A ${NONCE}: to be retracted on 06.`);
  const observed = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/observations"));
  await lesson.getByRole("button", { name: "Record observation" }).click();
  const observedResponse = await observed;
  expect(observedResponse.status(), await observedResponse.text()).toBeLessThan(300);
  const ownId = (await observedResponse.json()).record_id as string;
  assertions.push(`setup on 05: the scripted memory_propose left proposal ${proposal!.record_id}; the person's Save lesson recorded ${ownId}`);

  /* 1 · Accept proposal on 06. */
  await open06(page, sessionId);
  await expect(page.locator(`[data-agent-proposal='${proposal!.record_id}']`)).toBeVisible({ timeout: 60_000 });
  const accept = page.locator(`[data-accept='${proposal!.record_id}']`);
  await expect(accept).toBeEnabled({ timeout: 60_000 });
  await accept.click();
  const dialog = page.getByRole("dialog", { name: "Accept proposal" });
  await expect(dialog).toContainText(`Accept proposal ${proposal!.record_id} · OBSERVATION`);
  const beforeKeep = network.entries.length;
  await dialog.locator("[data-confirm-safe]").click();
  await expect(dialog).toHaveCount(0);
  expect(network.entries.slice(beforeKeep).filter((entry) => entry.method === "POST")).toEqual([]);
  expect((await profileOf()).observations.find((record) => record.record_id === proposal!.record_id)!.accepted ?? null).toBeNull();
  await accept.click();
  const accepted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/profile-records/${proposal!.record_id}/accept`);
  await dialog.locator("[data-confirm-go]").click();
  const acceptResponse = await accepted;
  expect(acceptResponse.status(), await acceptResponse.text()).toBeLessThan(300);
  const acceptBody = await acceptResponse.json();
  await expect(page.locator(`[data-accepted='${proposal!.record_id}']`)).toContainText(acceptBody.acceptance_id, { timeout: 30_000 });
  await expect(page.locator(`[data-agent-proposal='${proposal!.record_id}']`)).toHaveCount(0);
  const afterAccept = (await profileOf()).observations.find((record) => record.record_id === proposal!.record_id)!;
  expect(afterAccept.accepted?.acceptance_id).toBe(acceptBody.acceptance_id);
  expect(afterAccept.author.source).toBe(proposal!.author.source);
  await page.reload();
  await expect(page.locator(`[data-accepted='${proposal!.record_id}']`)).toContainText(acceptBody.acceptance_id, { timeout: 60_000 });
  assertions.push(`06 Accept proposal on ${proposal!.record_id}: Keep as proposal → no POST, GET profile not accepted; Accept proposal → POST accept ${acceptResponse.status()} ${acceptBody.acceptance_id}; GET profile accepted.acceptance_id equal, author kept ${afterAccept.author.source}; kept after page.reload()`);

  /* 2 · Retract on 06. */
  const retract = page.locator(`[data-retract='${ownId}']`);
  await expect(retract).toBeEnabled({ timeout: 60_000 });
  await retract.click();
  const retractDialog = page.getByRole("dialog", { name: "Retract record" });
  await retractDialog.locator("[data-confirm-go]").click();
  await expect(retractDialog.locator("[data-retract-blocked]")).toHaveText("write why you retract it first");
  const reason = `QE-P20A ${NONCE}: wrote this by mistake`;
  await retractDialog.getByRole("textbox", { name: "reason" }).fill(reason);
  const retracted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/profile-records/${ownId}/retract`);
  await retractDialog.locator("[data-confirm-go]").click();
  const retractResponse = await retracted;
  expect(retractResponse.status(), await retractResponse.text()).toBeLessThan(300);
  await expect(page.locator(`[data-tombstone='${ownId}']`)).toContainText(reason, { timeout: 30_000 });
  expect((await profileOf()).observations.find((record) => record.record_id === ownId)!.retracted?.reason).toBe(reason);
  await page.reload();
  await expect(page.locator(`[data-tombstone='${ownId}']`)).toContainText(reason, { timeout: 60_000 });
  assertions.push(`06 Retract on ${ownId}: an empty reason refused on the screen, the typed reason → POST retract ${retractResponse.status()}; tombstone with the reason; GET profile retracted.reason equal; kept after page.reload()`);

  /* 3 · Core on 06. */
  const panel = page.locator("[data-core-panel]");
  await expect(panel).toHaveAttribute("data-core-panel", "NOT_RECORDED", { timeout: 60_000 });
  const core = panel.locator("[data-core-edit]");
  await expect(core.getByRole("button", { name: "Save draft entry" })).toBeEnabled({ timeout: 60_000 });
  const saveEntry = async (kind: "core idea" | "invariant", text: string) => {
    await core.getByRole("combobox").selectOption({ label: kind });
    await core.getByRole("textbox", { name: `${kind} text` }).fill(text);
    const saved = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/profiles/${alphaId}/core-entries`);
    await core.getByRole("button", { name: "Save draft entry" }).click();
    const response = await saved;
    expect(response.status(), await response.text()).toBeLessThan(300);
    const body = await response.json();
    await expect(core.locator(`[data-core-choice='${body.entry_id}']`)).toContainText(text, { timeout: 30_000 });
    return body.entry_id as string;
  };
  const ideaText = `QE-P20A ${NONCE}: a clean breakout keeps going.`;
  const invariantText = `QE-P20A ${NONCE}: never above one allocation.`;
  const ideaId = await saveEntry("core idea", ideaText);
  const invariantId = await saveEntry("invariant", invariantText);
  const drafted = (await profileOf()).core;
  expect(drafted.core_revision).toBeNull();
  expect(drafted.drafts.map((entry) => entry.entry_id)).toEqual(expect.arrayContaining([ideaId, invariantId]));
  await core.locator(`[data-core-choice='${ideaId}'] input`).check();
  await core.locator(`[data-core-choice='${invariantId}'] input`).check();
  const approved = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/profiles/${alphaId}/core/approve`);
  await core.getByRole("button", { name: "Approve core" }).click();
  const approveResponse = await approved;
  expect(approveResponse.status(), await approveResponse.text()).toBeLessThan(300);
  const approvedCore = (await approveResponse.json()).core as Core;
  expect(approvedCore.core_revision).toBeTruthy();
  await expect(panel).toHaveAttribute("data-core-panel", approvedCore.core_revision!, { timeout: 30_000 });
  const afterApprove = (await profileOf()).core;
  expect(afterApprove.core_revision).toBe(approvedCore.core_revision);
  expect(afterApprove.core_idea?.text).toBe(ideaText);
  expect(afterApprove.invariants.map((entry) => entry.text)).toEqual([invariantText]);
  await page.reload();
  await expect(page.locator(`[data-core-panel='${approvedCore.core_revision}']`)).toContainText(ideaText, { timeout: 60_000 });
  await expect(page.locator(`[data-core-panel='${approvedCore.core_revision}']`)).toContainText(invariantText);
  assertions.push(`06 Save draft entry ×2 (GET profile core.drafts holds both, core_revision null), Approve core → POST core/approve ${approveResponse.status()} ${approvedCore.core_revision}; the panel and GET profile core read the same idea and invariant; kept after page.reload()`);

  writeReceipt({ test_id: "QE-P20A-next-records", mapped_requirement_ids: ["QF-06-14"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["page.reload() after Accept proposal, Retract and Approve core", "GET profiles/{alpha} after each write"],
    expected_source_refs: ["POST accept / retract / core-entries / core/approve responses", "GET profiles/{alpha} (accepted, retracted, core)"],
    limitation: "the proposal is the scripted TEST_ADAPTER memory_propose; pins through the API; the record retracted was made on 05 (06 has no lesson form, its Save lesson routes to 05)" });
  await context.close();
});

test("QE-P20A-next-actions: each composer row of 06 routes with the session or runs, Quick QuantBT probe prepares on the registered version, Indicators opens the shared picker; each closed row says why", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const reasonOf = async (control: Locator) => {
    const id = await control.getAttribute("aria-describedby");
    expect(id, "a disabled row names its reason").toBeTruthy();
    return ((await page.locator(`[id="${id}"]`).textContent()) ?? "").trim();
  };

  /* No session. */
  await page.goto(`${ROOT}/next`);
  await expect(page.locator("[data-screen='06 Next Version']")).toBeVisible({ timeout: 60_000 });
  const cold = await row(page, "Analyze this");
  await expect(cold).toBeDisabled();
  const coldReason = await reasonOf(cold);
  expect(coldReason.length).toBeGreaterThan("Analyze this · ".length);
  for (const label of ["Find counterexamples", "Compare with baseline", "Run this batch", "Save lesson"]) await expect(page.locator(`[data-action-row='${label}']`).getByRole("button", { name: label, exact: true })).toBeDisabled();
  assertions.push(`/next, no session: Analyze this, Find counterexamples, Compare with baseline, Run this batch, Save lesson disabled, "${coldReason}"`);

  /* A session without a registered version. */
  const bare = await newSession(page, context, `QE-P20A ${NONCE}: 06 actions, bare.`);
  await open06(page, bare);
  const bareProbe = await row(page, "Quick QuantBT probe");
  await expect(bareProbe).toBeDisabled();
  const bareReason = await reasonOf(bareProbe);
  expect(bareReason).toContain("registered");
  assertions.push(`session ${bare} with no registered version: Quick QuantBT probe disabled, "${bareReason}"`);

  /* The routed rows. */
  const writesBefore = network.entries.filter((entry) => entry.method !== "GET").length;
  for (const [label, url, screen] of [
    ["Analyze this", new RegExp(`/write/${bare}$`), "02 Write Indicator"],
    ["Find counterexamples", new RegExp(`/write/${bare}$`), "02 Write Indicator"],
    ["Compare with baseline", new RegExp(`/read-results/${bare}$`), "05 Read Results"],
    ["Run this batch", new RegExp(`/verify/${bare}$`), "04 Verify with QuantBT"],
    ["Save lesson", new RegExp(`/read-results/${bare}$`), "05 Read Results"],
  ] as const) {
    await open06(page, bare);
    const control = await row(page, label);
    await expect(control).toBeEnabled({ timeout: 30_000 });
    await control.click();
    await page.waitForURL(url, { timeout: 30_000 });
    await expect(page.locator(`[data-screen='${screen}']`)).toBeVisible({ timeout: 30_000 });
    assertions.push(`${label} → ${screen} on the session`);
  }
  expect(network.entries.filter((entry) => entry.method !== "GET").length, "the routed rows only navigate").toBe(writesBefore);
  assertions.push("the five routed rows sent no write");

  /* Indicators: the shared picker. */
  await open06(page, bare);
  await page.locator("[data-library-open='Indicators']").click();
  const dialog = page.getByRole("dialog", { name: "Indicators, helpers and alphas" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("section[aria-label='helpers'] [data-library-helpers]")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Open 02 Write" })).toBeEnabled();
  assertions.push("Indicators on 06 opens the shared Indicators, helpers and alphas dialog, helpers typed, Open 02 Write offered");
  await page.keyboard.press("Escape");

  /* Quick QuantBT probe on a registered version. */
  const sources = await getJson<{ drafts: { entries: { draft_id: string; registration: { alpha_version_id?: string } }[] }; registered: { entries: { alpha_id: string; alpha_version_id: string; run_admission?: { may_create_run: boolean } }[] } }>(context, `${API}/authoring/sources`);
  const version = sources.registered.entries.find((entry) => /^qe-(?!p20b)/.test(entry.alpha_id) && entry.run_admission?.may_create_run && sources.drafts.entries.some((draft) => draft.registration.alpha_version_id === entry.alpha_version_id));
  expect(version, "a registered version with its draft").toBeTruthy();
  const draftId = sources.drafts.entries.find((draft) => draft.registration.alpha_version_id === version!.alpha_version_id)!.draft_id;
  const sessionId = await newSession(page, context, `QE-P20A ${NONCE}: 06 actions, registered.`);
  await patchContext(context, sessionId, { pin: [{ ref_kind: "DRAFT", ref: draftId }] });
  assertions.push(`setup (API, not under test): ${sessionId} pins registered draft ${draftId} (${version!.alpha_version_id}, already on the cell, picked from GET authoring/sources)`);
  await open06(page, sessionId);
  const probe = await row(page, "Quick QuantBT probe");
  await expect(probe).toBeEnabled({ timeout: 60_000 });
  const created = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/experiments`);
  await probe.click();
  const response = await created;
  const body = await response.json();
  expect(response.status(), JSON.stringify(body).slice(0, 300)).toBeLessThan(300);
  const sent = response.request().postDataJSON() as { session_id: string; spec: { source: { alpha_version_id: string } } };
  expect(sent.session_id).toBe(sessionId);
  expect(sent.spec.source.alpha_version_id).toBe(version!.alpha_version_id);
  await page.waitForURL(new RegExp(`/verify/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-screen='04 Verify with QuantBT']")).toBeVisible({ timeout: 30_000 });
  const experiment = await getJson(context, `${API}/experiments/${body.experiment.experiment_id}`);
  expect(experiment.experiment.session_id ?? sessionId).toBe(sessionId);
  await page.reload();
  await expect(page.locator("[data-screen='04 Verify with QuantBT']")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("main")).toContainText(version!.alpha_version_id, { timeout: 60_000 });
  const noRun = network.entries.filter((entry) => entry.method === "POST" && /\/dispatch$|\/approvals$/.test(entry.path));
  expect(noRun, "no run starts").toEqual([]);
  assertions.push(`Quick QuantBT probe → POST experiments ${response.status()} ${body.experiment.experiment_id} on ${version!.alpha_version_id} → 04 on the session, which draws that version after page.reload(); no approval, no dispatch`);

  writeReceipt({ test_id: "QE-P20A-next-actions", mapped_requirement_ids: ["QF-06-16"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload() on 04 after Quick QuantBT probe; GET experiments/{id}"],
    expected_source_refs: ["POST experiments response", "GET experiments/{id}", "GET authoring/sources"],
    limitation: "BY_DESIGN per DX-P4A-24: the routed rows open the screen where each runs, the work there is other rows' evidence; the pin through the API; navigation.resolve is the browser's dispatcher (no request of its own)" });
  await context.close();
});
