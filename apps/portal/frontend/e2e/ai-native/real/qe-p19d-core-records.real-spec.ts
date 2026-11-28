/**
 * 05 research memory on the cell (BR S10-B2, BR-84, DX-295). Lane BROWSER_QUANTBT_REAL (a real run's evidence is cited; none is made).
 *
 *  QF-05-09 · `Accept proposal` on the agent's observation (dialog, Keep as proposal, then Accept) and `Retract` of the person's own record: both
 *             read back from the alpha's profile and after a reload.
 *  QF-05-10 · Core idea / invariants: `Save draft entry` (empty refused on the screen, both kinds) and `Approve core`; the approved set is the
 *             profile's; a second tab that read the earlier revision is refused (CAS) with the current revision named.
 *
 * Setup through the API (not under test): the RUN and ALPHA pins. The proposal is the scripted TEST_ADAPTER memory_propose.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(30 * 60_000);

type Ref = { ref_kind: string; ref: string };
type Core = { core_revision: string | null; revision_seq: number | null; core_idea: { entry_id: string; text: string } | null; invariants: { entry_id: string; text: string }[]; drafts: { entry_id: string; kind: string; text: string }[]; absence?: string };
type Observation = { record_id: string; review_status: string; author: { source: string; actor_user_id: string }; accepted?: { acceptance_id: string; actor_user_id: string } | null; retracted?: { retraction_id: string; reason: string } | null };
type Profile = { observations: Observation[]; decisions: { record_id: string }[]; core: Core };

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

async function newSession(page: Page, context: BrowserContext, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await send(page, text);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await settled(context, sessionId);
  return sessionId;
}

test("QE-P19D-core-records: Accept proposal, Retract, Save draft entry and Approve core with its CAS refusal", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");

  /* A completed imported run whose alpha has no approved core, from the ACL-filtered Run Library. */
  const items = (await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspace}&status=COMPLETED&limit=50`)).items as { run_id: string; binding?: { alpha_id?: string | null } | null }[];
  let run: { run_id: string; alphaId: string } | null = null;
  for (const item of items) {
    const alpha = item.binding?.alpha_id ?? "";
    if (!/^qe-(w5|p15|p17|w3r)/.test(alpha)) continue;
    const held = await getJson<Profile>(context, `${API}/profiles/${alpha}`);
    if (held.core.core_revision === null) { run = { run_id: item.run_id, alphaId: alpha }; break; }
  }
  expect(run, "a completed run of an alpha with no approved core").toBeTruthy();
  const { run_id: runId, alphaId } = run!;
  const profileOf = () => getJson<Profile>(context, `${API}/profiles/${alphaId}`);

  const sessionId = await newSession(page, context, `QE-P19D ${NONCE}: research memory.`);
  await patchContext(context, sessionId, { pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alphaId }] });
  assertions.push(`setup (API, not under test): ${sessionId} pins RUN ${runId} + ALPHA ${alphaId} (no approved core)`);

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

  /* 1 · Accept proposal: Keep as proposal sends nothing; Accept proposal records it as the person's. */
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
  await accept.click();
  const accepted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/profile-records/${proposal!.record_id}/accept`);
  await dialog.locator("[data-confirm-go]").click();
  const acceptResponse = await accepted;
  expect(acceptResponse.status(), await acceptResponse.text()).toBeLessThan(300);
  const acceptBody = await acceptResponse.json();
  const acceptedRow = page.locator(`[data-accepted='${proposal!.record_id}']`);
  await expect(acceptedRow).toContainText(acceptBody.acceptance_id, { timeout: 30_000 });
  await expect(page.locator(`[data-agent-proposal='${proposal!.record_id}']`)).toHaveCount(0);
  await expect(accept).toHaveCount(0);
  const afterAccept = (await profileOf()).observations.find((record) => record.record_id === proposal!.record_id)!;
  expect(afterAccept.accepted?.acceptance_id).toBe(acceptBody.acceptance_id);
  expect(afterAccept.author.source).toBe(proposal!.author.source);
  await page.reload();
  await expect(page.locator(`[data-accepted='${proposal!.record_id}']`)).toContainText(acceptBody.acceptance_id, { timeout: 60_000 });
  assertions.push(`Accept proposal on ${proposal!.record_id} (agent proposal chip): Keep as proposal → no POST; Accept proposal → POST accept ${acceptResponse.status()} ${acceptBody.acceptance_id}; row "${((await acceptedRow.textContent()) ?? "").trim()}"; GET profile accepted.acceptance_id equal, author kept ${afterAccept.author.source}, review_status ${afterAccept.review_status}; kept after page.reload()`);

  /* 2 · Retract the person's own record. */
  const memoryCard = page.locator("[data-memory-readout]").first();
  await expect(memoryCard.getByRole("button", { name: "Save lesson" })).toBeEnabled({ timeout: 60_000 });
  await memoryCard.getByRole("button", { name: "Save lesson" }).click();
  const lesson = page.getByRole("form", { name: "Save lesson" });
  await lesson.getByRole("radio", { name: /observation/ }).check();
  await lesson.getByRole("textbox", { name: "lesson" }).fill(`QE-P19D ${NONCE}: to be retracted.`);
  const observed = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/observations"));
  await lesson.getByRole("button", { name: "Record observation" }).click();
  const observedResponse = await observed;
  expect(observedResponse.status(), await observedResponse.text()).toBeLessThan(300);
  const ownId = (await observedResponse.json()).record_id as string;
  const retract = page.locator(`[data-retract='${ownId}']`);
  await expect(retract).toBeEnabled({ timeout: 60_000 });
  await retract.click();
  const retractDialog = page.getByRole("dialog", { name: "Retract record" });
  await retractDialog.locator("[data-confirm-go]").click();
  await expect(retractDialog.locator("[data-retract-blocked]")).toHaveText("write why you retract it first");
  const reason = `QE-P19D ${NONCE}: wrote this by mistake`;
  await retractDialog.getByRole("textbox", { name: "reason" }).fill(reason);
  const retracted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/profile-records/${ownId}/retract`);
  await retractDialog.locator("[data-confirm-go]").click();
  const retractResponse = await retracted;
  expect(retractResponse.status(), await retractResponse.text()).toBeLessThan(300);
  const tombstone = page.locator(`[data-tombstone='${ownId}']`);
  await expect(tombstone).toContainText(reason, { timeout: 30_000 });
  const afterRetract = (await profileOf()).observations.find((record) => record.record_id === ownId)!;
  expect(afterRetract.retracted?.reason).toBe(reason);
  await page.reload();
  await expect(page.locator(`[data-tombstone='${ownId}']`)).toContainText(reason, { timeout: 60_000 });
  assertions.push(`Save lesson → ${ownId}; Retract: empty reason refused on the screen, reason typed → POST retract ${retractResponse.status()}; tombstone with the reason; GET profile retracted.reason equal; kept after page.reload()`);

  /* 3 · Core: Save draft entry, both kinds. */
  const panel = page.locator("[data-core-panel]");
  await expect(panel).toHaveAttribute("data-core-panel", "NOT_RECORDED", { timeout: 60_000 });
  const core = panel.locator("[data-core-edit]");
  await expect(core.getByRole("button", { name: "Save draft entry" })).toBeEnabled({ timeout: 60_000 });
  const beforeEmpty = network.entries.length;
  await core.getByRole("button", { name: "Save draft entry" }).click();
  await expect(panel.locator("[data-core-note]")).toBeVisible();
  const emptyNote = ((await panel.locator("[data-core-note]").textContent()) ?? "").trim();
  expect(network.entries.slice(beforeEmpty).filter((entry) => entry.method === "POST")).toEqual([]);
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
  const ideaText = `QE-P19D ${NONCE}: momentum continues after a clean breakout.`;
  const invariantText = `QE-P19D ${NONCE}: never sized above one allocation.`;
  const ideaId = await saveEntry("core idea", ideaText);
  const invariantId = await saveEntry("invariant", invariantText);
  const drafted = (await profileOf()).core;
  expect(drafted.core_revision).toBeNull();
  expect(drafted.drafts.map((entry) => entry.entry_id).sort()).toEqual([ideaId, invariantId].sort());
  await expect(panel.locator(".ab").first()).not.toContainText(ideaText);
  assertions.push(`Save draft entry: empty → "${emptyNote}", no POST; core idea ${ideaId} and invariant ${invariantId} → POST core-entries 2xx; GET profile core.drafts holds both, core_revision still null; the approved rows do not show a draft`);

  /* A second reader of the same revision (another session of the person), its picks made before the approval. */
  const stale = await context.newPage();
  const staleNetwork = observe(stale);
  const staleSession = await newSession(stale, context, `QE-P19D ${NONCE}: the second reader.`);
  await patchContext(context, staleSession, { pin: [{ ref_kind: "ALPHA", ref: alphaId }] });
  await stale.goto(`${ROOT}/read-results/${staleSession}`);
  await expect(stale.locator(`[data-core-choice='${ideaId}'] input`)).toBeVisible({ timeout: 60_000 });
  await stale.locator(`[data-core-choice='${ideaId}'] input`).check();
  await expect(stale.getByRole("button", { name: "Approve core" })).toBeEnabled({ timeout: 60_000 });

  /* 4 · Approve core. */
  await core.locator(`[data-core-choice='${ideaId}'] input`).check();
  await core.locator(`[data-core-choice='${invariantId}'] input`).check();
  const approved = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/profiles/${alphaId}/core/approve`);
  await core.getByRole("button", { name: "Approve core" }).click();
  const approveResponse = await approved;
  expect(approveResponse.status(), await approveResponse.text()).toBeLessThan(300);
  const approvedCore = (await approveResponse.json()).core as Core;
  expect(approvedCore.core_revision).toBeTruthy();
  await expect(panel).toHaveAttribute("data-core-panel", approvedCore.core_revision!, { timeout: 30_000 });
  await expect(panel.locator(".ab").first()).toContainText(ideaText);
  await expect(panel.locator(".ab").first()).toContainText(invariantText);
  const afterApprove = (await profileOf()).core;
  expect(afterApprove.core_revision).toBe(approvedCore.core_revision);
  expect(afterApprove.core_idea?.text).toBe(ideaText);
  expect(afterApprove.invariants.map((entry) => entry.text)).toEqual([invariantText]);
  await page.reload();
  await expect(page.locator(`[data-core-panel='${approvedCore.core_revision}']`)).toContainText(ideaText, { timeout: 60_000 });
  await page.getByRole("tab", { name: "Context" }).click();
  await expect(page.locator("[data-context-panel]")).toContainText(ideaText, { timeout: 60_000 });
  await expect(page.locator("[data-context-panel]")).toContainText(invariantText);
  await page.getByRole("tab", { name: "Conversation" }).click();
  assertions.push(`Approve core with the idea and the invariant ticked → POST core/approve ${approveResponse.status()} ${approvedCore.core_revision}; the panel, Context › core idea / invariant and GET profile core read the same; kept after page.reload()`);

  /* 5 · CAS: the second reader's approval against the old revision is refused and names the current one. */
  const refused = stale.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/profiles/${alphaId}/core/approve`);
  await stale.getByRole("button", { name: "Approve core" }).click();
  const refusedResponse = await refused;
  expect(refusedResponse.status()).toBe(409);
  const refusedText = await refusedResponse.text();
  const staleNote = stale.locator("[data-core-note]");
  await expect(staleNote).toContainText("not approved ·", { timeout: 30_000 });
  await expect(staleNote).toContainText(`current ${approvedCore.core_revision}`);
  const afterRefusal = (await profileOf()).core;
  expect(afterRefusal.core_revision).toBe(approvedCore.core_revision);
  assertions.push(`a second tab that read the revision before: Approve core → POST core/approve 409 ${/"code":"([A-Z_]+)"/.exec(refusedText)?.[1] ?? "conflict"}; "${((await staleNote.textContent()) ?? "").trim()}"; GET profile core unchanged`);

  writeReceipt({ test_id: "QE-P19D-core-records", mapped_requirement_ids: ["QF-05-09", "QF-05-10"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: [...network.entries, ...staleNetwork.entries], canonical_run_refs: [runId],
    persistence_assertion_refs: ["page.reload() after Accept proposal, Retract and Approve core", "GET profiles/{alpha} after each write"],
    expected_source_refs: ["POST accept / retract / core-entries / core/approve responses", "GET profiles/{alpha} (accepted, retracted, core)"],
    limitation: "the proposal is the scripted TEST_ADAPTER memory_propose; pins through the API; two sessions of one person stand for two readers" });
  await context.close();
});
