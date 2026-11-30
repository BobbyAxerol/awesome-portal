/**
 * 06 decision strand on the cell (A2 §9.8, spec 06 §5). Lane BROWSER_DOMAIN_REAL (alpha memory records; no run is made or read).
 *
 *  QF-06-08 · `Deprioritize with a reason` and `Stop research here`: the empty reason is refused on the screen, then each records a note-based
 *             decision PROPOSED, read back from the alpha's profile.
 *  QF-06-07 · `Reject` opens the dialog (Keep proposal closes it, nothing sent), the optional reason, REJECTED with the reason on the profile, on 05.
 *  QF-06-06 · `Accept decision` (ACCEPTED, profile revision), a later decision that names what it supersedes, the stale tab's Accept answered 409
 *             with the merge view and `Reload and review`, then Accept again against the new revision: the earlier accepted one reads SUPERSEDED.
 *
 * Setup through the API (not under test): the ALPHA pin; one decision proposed in the second session's name (the other actor of the 409).
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(30 * 60_000);

type Ref = { ref_kind: string; ref: string };
type Decision = { record_id: string; decision: string; state: string; rationale: string; profile_revision: string | null; would_supersede_decision_id?: string | null; rejected?: { reason: string | null } | null; superseded_by?: string | null };
type Profile = { profile_revision: string | null; decisions: Decision[] };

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

async function newSession(page: Page, context: BrowserContext, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  return sessionId;
}

/** The person writes a note-based decision on 06; resolves with the record the server answered. */
async function note(page: Page, control: "note-deprioritize" | "note-pause", formName: string, kind: string, reason: string): Promise<Decision> {
  const card = page.locator("[data-next-card='no-evidence']");
  await expect(card).toBeVisible({ timeout: 60_000 });
  await card.locator(`[data-control='${control}']`).click();
  const form = page.getByRole("form", { name: formName });
  await expect(form).toBeVisible();
  await form.getByRole("textbox", { name: "reason" }).fill(reason);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/decisions`);
  await form.getByRole("button", { name: `Record ${kind}` }).click();
  const response = await posted;
  expect(response.status(), await response.text()).toBeLessThan(300);
  return (await response.json()) as Decision;
}

test("QE-P19D-next-decisions: Deprioritize, Stop research here, Reject with its dialog, Accept, supersedes and the 409 merge view", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");

  /* An alpha with no decision yet, from the ACL-filtered Run Library, so the whole chain is this test's own. */
  const items = (await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspace}&status=COMPLETED&limit=50`)).items as { binding?: { alpha_id?: string | null } | null }[];
  const alphas = [...new Set(items.map((item) => item.binding?.alpha_id).filter((id): id is string => typeof id === "string" && /^qe-(p12|p13|w3)/.test(id)))];
  let alphaId: string | null = null;
  for (const candidate of alphas) {
    const profile = await getJson<Profile>(context, `${API}/profiles/${candidate}`);
    if (profile.decisions.length === 0 && profile.profile_revision === null) { alphaId = candidate; break; }
  }
  expect(alphaId, `an alpha with no decision among ${alphas.length}`).toBeTruthy();
  const profileOf = () => getJson<Profile>(context, `${API}/profiles/${alphaId!}`);
  const sessionId = await newSession(page, context, `QE-P19D ${NONCE}: decisions.`);
  await patchContext(context, sessionId, { pin: [{ ref_kind: "ALPHA", ref: alphaId! }] });
  assertions.push(`setup (API, not under test): ${sessionId} pins ALPHA ${alphaId} (no decision yet, no run pinned)`);

  await page.goto(`${ROOT}/next/${sessionId}`);
  await expect(page.locator("[data-screen='06 Next Version']")).toBeVisible({ timeout: 60_000 });

  /* 1 · Deprioritize: the empty reason stays on the screen. */
  const noEvidence = page.locator("[data-next-card='no-evidence']");
  await expect(noEvidence).toBeVisible({ timeout: 60_000 });
  await noEvidence.locator("[data-control='note-deprioritize']").click();
  const deprioritize = page.getByRole("form", { name: "Deprioritize with a reason" });
  const writes = network.entries.length;
  await deprioritize.getByRole("button", { name: "Record DEPRIORITIZE" }).click();
  await expect(page.locator("[data-note-blocked]")).toHaveText("write the reason first · a note-based decision needs one");
  expect(network.entries.slice(writes).filter((entry) => entry.method === "POST")).toEqual([]);
  await deprioritize.getByRole("button", { name: "Cancel" }).click();
  await expect(deprioritize).toHaveCount(0);
  const first = await note(page, "note-deprioritize", "Deprioritize with a reason", "DEPRIORITIZE", `QE-P19D ${NONCE}: not worth more budget now.`);
  expect(first.decision).toBe("DEPRIORITIZE");
  expect(first.state).toBe("PROPOSED");
  const firstCard = page.locator(`[data-record='${first.record_id}'][data-next-card='decision']`);
  await expect(firstCard).toBeVisible({ timeout: 60_000 });
  await expect(firstCard.locator("[data-card-status]")).toHaveText("PROPOSED");
  await expect(firstCard).toContainText(first.rationale);
  let profile = await profileOf();
  expect(profile.decisions.find((item) => item.record_id === first.record_id)?.rationale).toBe(first.rationale);
  await page.reload();
  await expect(page.locator(`[data-record='${first.record_id}'][data-next-card='decision']`)).toBeVisible({ timeout: 60_000 });
  assertions.push(`Deprioritize with a reason: empty → "write the reason first · a note-based decision needs one", no POST; with a reason → POST decisions ${first.record_id} DEPRIORITIZE PROPOSED; the decision card and GET profile carry the rationale; after page.reload() the card is drawn from the server`);

  /* 2 · Reject: dialog, safe button, optional reason. */
  await firstCard.locator("[data-control='reject']").click();
  const rejectDialog = page.getByRole("dialog", { name: "Reject decision" });
  await expect(rejectDialog).toBeVisible();
  await expect(rejectDialog).toContainText(`Reject ${first.record_id} · DEPRIORITIZE`);
  await expect(rejectDialog.locator("[data-confirm-safe]")).toHaveText("Keep proposal");
  await expect(rejectDialog.locator("[data-confirm-safe]")).toBeFocused();
  const beforeKeep = network.entries.length;
  await rejectDialog.locator("[data-confirm-safe]").click();
  await expect(rejectDialog).toHaveCount(0);
  expect(network.entries.slice(beforeKeep).filter((entry) => entry.method === "POST")).toEqual([]);
  await firstCard.locator("[data-control='reject']").click();
  const rejectReason = `QE-P19D ${NONCE}: the note was premature.`;
  await rejectDialog.getByRole("textbox", { name: "reason · optional" }).fill(rejectReason);
  const rejected = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/decisions/${first.record_id}/reject`);
  await rejectDialog.locator("[data-confirm-go]").click();
  const rejectResponse = await rejected;
  expect(rejectResponse.status(), await rejectResponse.text()).toBeLessThan(300);
  await expect(firstCard.locator("[data-card-status]")).toHaveText("REJECTED", { timeout: 30_000 });
  profile = await profileOf();
  const rejectedRow = profile.decisions.find((item) => item.record_id === first.record_id)!;
  expect(rejectedRow.state).toBe("REJECTED");
  expect(rejectedRow.rejected?.reason).toBe(rejectReason);
  await page.getByRole("tab", { name: "Context" }).click();
  await expect(page.locator(`[data-context-decision='${first.record_id}']`)).toContainText(`${first.record_id} · DEPRIORITIZE · REJECTED`);
  await page.getByRole("tab", { name: "Conversation" }).click();
  assertions.push(`Reject → dialog "Reject ${first.record_id} · DEPRIORITIZE", focus on Keep proposal, which closes it with no POST; again, reason typed, Reject → POST reject ${rejectResponse.status()}; card REJECTED; GET profile rejected.reason equals the typed reason; Context › decisions says REJECTED`);

  /* 3 · Stop research here (the no-evidence card is back: nothing is PROPOSED). */
  const second = await note(page, "note-pause", "Stop research here", "PAUSE", `QE-P19D ${NONCE}: stop here for now.`);
  expect(second.decision).toBe("PAUSE");
  expect(second.state).toBe("PROPOSED");
  /* The visible note sits on the no-evidence card, which goes once the profile read shows the proposal; the status line stays (DX-438). */
  await expect(page.locator("[data-live-region]:not([data-provider-live])")).toContainText(`decision ${second.record_id} · PAUSE · PROPOSED`, { timeout: 30_000 });
  /* What this view just did outranks the decision it rejected: the proposal gets its card at once, and keeps it after a reload. */
  const secondCard = page.locator(`[data-record='${second.record_id}'][data-next-card='decision']`);
  await expect(secondCard).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await expect(secondCard).toBeVisible({ timeout: 60_000 });
  assertions.push(`Stop research here → reason → Record PAUSE → POST decisions ${second.record_id} PAUSE PROPOSED; the note line names it; its card is there at once and after page.reload()`);

  /* 4 · Accept: the first accepted decision of this alpha. */
  await expect(secondCard.locator("[data-control='accept']")).toBeEnabled({ timeout: 60_000 });
  const accepted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/decisions/${second.record_id}/accept`);
  await secondCard.locator("[data-control='accept']").click();
  const acceptResponse = await accepted;
  expect(acceptResponse.status(), await acceptResponse.text()).toBeLessThan(300);
  const acceptBody = await acceptResponse.json();
  await expect(secondCard.locator("[data-card-status]")).toHaveText("ACCEPTED", { timeout: 30_000 });
  await expect(secondCard).toContainText(`revision ${acceptBody.profile_revision}`);
  await expect(secondCard).toContainText("nothing · no decision was accepted before");
  profile = await profileOf();
  expect(profile.profile_revision).toBe(acceptBody.profile_revision);
  assertions.push(`Accept decision ${second.record_id} → POST accept ${acceptResponse.status()}; card ACCEPTED, revision ${acceptBody.profile_revision}, superseded "nothing · no decision was accepted before"; GET profile profile_revision equal`);

  /* 5 · A later proposal names what it would supersede. */
  await page.reload();
  const third = await note(page, "note-deprioritize", "Deprioritize with a reason", "DEPRIORITIZE", `QE-P19D ${NONCE}: a later direction.`);
  const thirdCard = page.locator(`[data-record='${third.record_id}'][data-next-card='decision']`);
  await expect(thirdCard).toBeVisible({ timeout: 60_000 });
  await expect(thirdCard.locator(".an-kv").filter({ hasText: "supersedes" }).first()).toContainText(`${second.record_id} · on accept`, { timeout: 30_000 });
  profile = await profileOf();
  expect(profile.decisions.find((item) => item.record_id === third.record_id)?.would_supersede_decision_id).toBe(second.record_id);
  assertions.push(`a later Deprioritize ${third.record_id}: the proposal card says "${second.record_id} · on accept", GET profile would_supersede_decision_id equal`);

  /* 6 · The stale tab: session B holds this profile; the profile moves elsewhere; its Accept is answered 409 with the merge view. */
  const stale = await context.newPage();
  const staleNetwork = observe(stale);
  const staleSession = await newSession(stale, context, `QE-P19D ${NONCE}: the stale tab.`);
  await patchContext(context, staleSession, { pin: [{ ref_kind: "ALPHA", ref: alphaId! }] });
  await stale.goto(`${ROOT}/next/${staleSession}`);
  const staleCard = stale.locator(`[data-record='${third.record_id}'][data-next-card='decision']`);
  await expect(staleCard).toBeVisible({ timeout: 60_000 });
  await expect(staleCard.locator("[data-control='accept']")).toBeEnabled({ timeout: 60_000 });

  const h = await headers(context);
  const meanwhile = await context.request.post(`${API}/decisions`, { headers: h, data: { alpha_id: alphaId, decision: "PAUSE", rationale: `QE-P19D ${NONCE}: accepted meanwhile.`, refs: [], assessment_ids: [], idempotency_key: `p19d-meanwhile-${NONCE}` } });
  expect(meanwhile.status(), await meanwhile.text()).toBeLessThan(300);
  const fourth = (await meanwhile.json()) as Decision;
  await page.reload();
  const fourthCard = page.locator(`[data-record='${fourth.record_id}'][data-next-card='decision']`);
  await expect(fourthCard).toBeVisible({ timeout: 60_000 });
  const movedAccepted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/decisions/${fourth.record_id}/accept`);
  await fourthCard.locator("[data-control='accept']").click();
  const movedResponse = await movedAccepted;
  expect(movedResponse.status(), await movedResponse.text()).toBeLessThan(300);
  const moved = await movedResponse.json();
  await expect(fourthCard.locator("[data-card-status]")).toHaveText("ACCEPTED", { timeout: 30_000 });
  assertions.push(`setup (API): ${fourth.record_id} PAUSE proposed; the first tab accepts it on 06 → profile revision ${moved.profile_revision}, superseding ${second.record_id}: the second tab still holds ${third.record_id} against ${acceptBody.profile_revision}`);

  const conflicted = stale.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/decisions/${third.record_id}/accept`);
  await staleCard.locator("[data-control='accept']").click();
  const conflictResponse = await conflicted;
  expect(conflictResponse.status()).toBe(409);
  const conflictText = await conflictResponse.text();
  expect(conflictText).toContain("PROFILE_REVISION_CONFLICT");
  const conflictCard = stale.locator("[data-next-card='conflict']");
  await expect(conflictCard).toBeVisible({ timeout: 30_000 });
  await expect(conflictCard).toContainText("profile moved · not accepted · nothing overwritten");
  await expect(conflictCard).toContainText(`revision ${moved.profile_revision}`);
  await expect(conflictCard.locator(`[data-accepted-since='${fourth.record_id}']`)).toContainText(`${fourth.record_id} · PAUSE`);
  await expect(staleCard.locator("[data-card-status]")).toHaveText("PROPOSED");
  await expect(staleCard.locator("[data-control='accept']")).toHaveCount(0);
  profile = await profileOf();
  expect(profile.profile_revision).toBe(moved.profile_revision);
  expect(profile.decisions.find((item) => item.record_id === third.record_id)?.state).toBe("PROPOSED");
  assertions.push(`the stale tab's Accept decision → POST accept 409 PROFILE_REVISION_CONFLICT; merge view "profile moved · not accepted · nothing overwritten", now revision ${moved.profile_revision}, accepted since ${fourth.record_id}; Accept blocked; GET profile unchanged, ${third.record_id} still PROPOSED`);

  /* 7 · Reload and review, then Accept against the new revision: the prior accepted decision reads SUPERSEDED. */
  await stale.locator("[data-reload-review]").click();
  await expect(conflictCard).toHaveCount(0, { timeout: 30_000 });
  await expect(staleCard.locator("[data-control='accept']")).toBeEnabled({ timeout: 60_000 });
  await expect(staleCard.locator(".an-kv").filter({ hasText: "supersedes" }).first()).toContainText(`${fourth.record_id} · on accept`, { timeout: 30_000 });
  const finalAccept = stale.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/decisions/${third.record_id}/accept`);
  await staleCard.locator("[data-control='accept']").click();
  const finalResponse = await finalAccept;
  expect(finalResponse.status(), await finalResponse.text()).toBeLessThan(300);
  const finalBody = await finalResponse.json();
  await expect(staleCard.locator("[data-card-status]")).toHaveText("ACCEPTED", { timeout: 30_000 });
  await expect(staleCard).toContainText(`${fourth.record_id} · SUPERSEDED · kept in history`);
  profile = await profileOf();
  expect(profile.profile_revision).toBe(finalBody.profile_revision);
  const states = Object.fromEntries(profile.decisions.map((item) => [item.record_id, item.state]));
  expect(states[third.record_id]).toBe("ACCEPTED");
  expect(states[fourth.record_id]).toBe("SUPERSEDED");
  expect(states[second.record_id]).toBe("SUPERSEDED");
  expect(states[first.record_id]).toBe("REJECTED");
  assertions.push(`Reload and review → the card reads "${fourth.record_id} · on accept" → Accept decision → ${finalResponse.status()} revision ${finalBody.profile_revision}; "${fourth.record_id} · SUPERSEDED · kept in history"; GET profile states ${JSON.stringify(states)}`);

  /* 8 · 05 lists the whole history after a reload; the rejected reason stays on the profile's card. */
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  const rejectedOn05 = page.locator(`[data-record='${first.record_id}'][data-record-kind='DECISION']`);
  await expect(rejectedOn05).toContainText(rejectReason, { timeout: 60_000 });
  await expect(page.locator(`[data-record='${fourth.record_id}'][data-record-kind='DECISION']`)).toContainText("SUPERSEDED");
  await stale.goto(`${ROOT}/next/${staleSession}`);
  await stale.getByRole("tab", { name: "Context" }).click();
  await expect(stale.locator(`[data-context-decision='${third.record_id}']`)).toContainText("ACCEPTED", { timeout: 60_000 });
  assertions.push(`after a fresh load 05 draws ${first.record_id} with the rejection reason and ${fourth.record_id} SUPERSEDED; 06 Context says ${third.record_id} ACCEPTED`);

  writeReceipt({ test_id: "QE-P19D-next-decisions", mapped_requirement_ids: ["QF-06-06", "QF-06-07", "QF-06-08"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: [...network.entries, ...staleNetwork.entries], canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload() after each note", "GET profiles/{alpha} after each step", "fresh load of 05 and 06 at the end"],
    expected_source_refs: ["POST decisions / accept / reject responses", "GET profiles/{alpha} (states, would_supersede_decision_id, rejected.reason, profile_revision)"],
    limitation: `one decision (${fourth.record_id}) proposed through the API as the other tab's move; ALPHA pin through the API; two sessions of one person stand for the two readers of the profile` });
  await context.close();
});
