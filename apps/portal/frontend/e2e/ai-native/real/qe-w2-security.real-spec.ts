/**
 * QE-W2 · security on the cell from the browser (A2 §17 QE-T004, QE-T073,
 * QE-T074; S12-P11). Two tests, lane BROWSER_DOMAIN_REAL.
 *
 * 1. CSRF / Origin and scope. The member (cell-researcher) is signed in in a
 *    real browser. Writes sent from that page with no CSRF header, or with a
 *    wrong token, are refused `403 AI_NATIVE_CSRF_REJECTED`; a write with the
 *    right token from a foreign Origin is refused the same way; nothing is
 *    written (the session reads the same turn count after a reload). The
 *    member opens the admin's session URL and the admin's draft by id: the
 *    reads answer 404 without echoing the id, 00 lists none of the admin's
 *    sessions, and the admin's message text never reaches the page. The
 *    outsider (cell-outsider, no membership) gets the same 404 in its own
 *    browser, and its write to that session is refused.
 * 2. Revoke on the artifact and rerun paths. cell-revoked (a disposable
 *    identity with its own personal workspace) runs a formula analysis on 02
 *    and reads its artifact rows; its membership is then removed by SQL on the
 *    cell's own disposable database (Portal has no member-removal route, as in
 *    QE-J09). After that the analysis, its rows and a rerun are refused and
 *    no new attempt exists; the 02 page after a reload shows none of it.
 *
 * The negative writes from the page use `fetch` in the page with the page's
 * own cookies (they are refused and change nothing); the foreign Origin goes
 * through the browser context's request API because a page cannot forge it.
 */
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const CELL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");

test.setTimeout(20 * 60_000);

function cellSql(sql: string): string {
  return execFileSync("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-X", "-q", "-t", "-A", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" });
}

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

async function startSession(page: Page, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await send(page, text);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  return /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
}

/** A write sent by the page itself (its cookies, its Origin), with the CSRF header given or left out. */
async function pageWrite(page: Page, path: string, body: unknown, csrfHeader: string | null): Promise<{ status: number; text: string }> {
  return page.evaluate(async ({ path, body, csrfHeader }) => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (csrfHeader !== null) headers["x-portal-csrf"] = csrfHeader;
    const response = await fetch(path, { method: "POST", headers, body: JSON.stringify(body), credentials: "include" });
    return { status: response.status, text: await response.text() };
  }, { path, body, csrfHeader });
}

/** The server's turn count of the session (`counts.turns` of the snapshot), as served. */
async function turnCount(context: BrowserContext, sessionId: string): Promise<string> {
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  expect(snapshot.counts?.turns, "snapshot counts.turns").toBeDefined();
  return JSON.stringify(snapshot.counts.turns);
}

test("QE-W2-csrf-scope: writes without CSRF, with a wrong token or from a foreign Origin are refused from the browser; a member reads nothing of the admin's", async ({ browser }) => {
  const assertions: string[] = [];
  const admin = await signedIn(browser, "cell-admin");
  const aPage = await admin.newPage();
  const adminText = `QE-W2 ${NONCE}: admin-only words`;
  const adminSession = await startSession(aPage, adminText);
  const ah = { Origin: ORIGIN, "x-portal-csrf": await csrf(admin) };
  const adminDraft = await (await admin.request.post(`${API}/drafts`, { headers: ah, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: adminSession, idempotency_key: `w2-draft-${NONCE}` } })).json();
  assertions.push(`setup (admin, not under test): session ${adminSession} and draft ${adminDraft.draft_id}`);
  const adminTurns = await turnCount(admin, adminSession);

  const researcher = await signedIn(browser, "cell-researcher");
  const page = await researcher.newPage();
  const network = observe(page);
  const sessionId = await startSession(page, `QE-W2 ${NONCE}: the member's own session`);
  await expect(page.locator("[data-turn][data-role='AGENT']").first()).toBeVisible({ timeout: 60_000 });
  const before = await turnCount(researcher, sessionId);
  /* A well-formed message body (as QE-J09 sends it), so a refusal is the CSRF / Origin / scope check and not validation. */
  const message = (n: string, revision = 1) => ({ client_message_id: `cm_${NONCE}w2${n.replace(/[^a-z]/g, "")}`.slice(0, 40), idempotency_key: `w2-${n}-${NONCE}`,
    text: `QE-W2 ${NONCE}: ${n}`, mode: "ASK", context_revision: revision });
  const messages = `${API}/sessions/${sessionId}/messages`;

  /* 1 · CSRF header absent, then wrong, from the page itself. */
  const noHeader = await pageWrite(page, messages, message("no-header"), null);
  expect(noHeader.status, noHeader.text).toBe(403);
  expect(noHeader.text).toContain("AI_NATIVE_CSRF_REJECTED");
  const wrong = await pageWrite(page, messages, message("wrong-token"), "not-the-token");
  expect(wrong.status, wrong.text).toBe(403);
  expect(wrong.text).toContain("AI_NATIVE_CSRF_REJECTED");
  const draftNoHeader = await pageWrite(page, `${API}/drafts`, { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `w2-d-${NONCE}` }, null);
  expect(draftNoHeader.status, draftNoHeader.text).toBe(403);
  assertions.push(`from the member's page: POST messages without x-portal-csrf → ${noHeader.status} AI_NATIVE_CSRF_REJECTED; with a wrong token → ${wrong.status}; POST drafts without the header → ${draftNoHeader.status}`);

  /* 2 · The right token from a foreign Origin. */
  const foreign = await researcher.request.post(messages, { headers: { Origin: "https://foreign.example", "x-portal-csrf": await csrf(researcher) }, data: message("foreign-origin") });
  const foreignText = await foreign.text();
  expect(foreign.status(), foreignText).toBe(403);
  expect(foreignText).toContain("AI_NATIVE_CSRF_REJECTED");
  assertions.push(`right token, Origin https://foreign.example → ${foreign.status()} AI_NATIVE_CSRF_REJECTED`);

  /* 3 · Nothing was written: the session reads the same turns after a reload, and none of the refused texts is on the page. */
  await page.reload();
  await expect(page.locator("[data-turn]").first()).toBeVisible({ timeout: 60_000 });
  expect(await turnCount(researcher, sessionId)).toBe(before);
  for (const n of ["no-header", "wrong-token", "foreign-origin"]) await expect(page.getByText(`QE-W2 ${NONCE}: ${n}`)).toHaveCount(0);
  assertions.push(`after a reload the member's session reads counts.turns ${before}, as before the refused writes; none of the refused messages is on the page`);

  /* 4 · Scope: the admin's session and draft by id from the member's browser. */
  const snapshotRead = page.waitForResponse((r) => new URL(r.url()).pathname === `${API}/sessions/${adminSession}/snapshot`);
  await page.goto(`${ROOT}/s/${adminSession}`);
  const read = await snapshotRead;
  const readText = await read.text();
  expect(read.status()).toBe(404);
  expect(readText).not.toContain(adminSession);
  await expect(page.getByText(adminText)).toHaveCount(0);
  const draftRead = await page.evaluate(async (path) => { const r = await fetch(path, { credentials: "include" }); return { status: r.status, text: await r.text() }; }, `${API}/drafts/${adminDraft.draft_id}`);
  expect(draftRead.status).toBe(404);
  expect(draftRead.text).not.toContain(adminDraft.draft_id);
  assertions.push(`member opens /s/${adminSession}: snapshot ${read.status()} without the id echoed, the admin's text not on the page; GET the admin's draft from the page → ${draftRead.status}, id not echoed`);

  await page.goto(`${ROOT}`);
  await expect(page.locator("[data-screen]").first()).toBeVisible({ timeout: 60_000 });
  const listed = await researcher.request.get(`${API}/sessions?limit=50`);
  const listedText = await listed.text();
  expect(listed.status(), listedText).toBe(200);
  expect(listedText).not.toContain(adminSession);
  await expect(page.locator(`a[href*='${adminSession}']`)).toHaveCount(0);
  assertions.push(`00 for the member links none of the admin's sessions; GET sessions (${listed.status()}) does not list ${adminSession}`);

  /* 5 · The outsider (no membership of the admin's workspace) in its own browser: the same URL reads 404, nothing of the admin's shows. */
  const outsider = await signedIn(browser, "cell-outsider");
  const oPage = await outsider.newPage();
  const oNetwork = observe(oPage);
  const oRead = oPage.waitForResponse((r) => new URL(r.url()).pathname === `${API}/sessions/${adminSession}/snapshot`);
  await oPage.goto(`${ROOT}/s/${adminSession}`);
  const oResponse = await oRead;
  expect(oResponse.status()).toBe(404);
  expect(await oResponse.text()).not.toContain(adminSession);
  await expect(oPage.getByText(adminText)).toHaveCount(0);
  const adminRevision = (await (await admin.request.get(`${API}/sessions/${adminSession}/snapshot`)).json()).context.revision as number;
  const oWrite = await pageWrite(oPage, `${API}/sessions/${adminSession}/messages`, message("outsider", adminRevision), await csrf(outsider));
  expect(oWrite.status, oWrite.text).toBe(404);
  expect(oWrite.text).not.toContain(adminSession);
  expect(await turnCount(admin, adminSession)).toBe(adminTurns);
  assertions.push(`outsider opens /s/${adminSession} in its browser: snapshot ${oResponse.status()}, id not echoed, nothing shown; its message to that session with its own valid token → ${oWrite.status}; the admin's session still reads counts.turns ${adminTurns}`);
  network.entries.push(...oNetwork.entries);
  await outsider.close();

  writeReceipt({ test_id: "QE-W2-csrf-scope",
    actors: ["cell-admin", "cell-researcher", "cell-outsider"],
    persistence_assertion_refs: ["page.reload() of the member's session: turn count from GET /ai-native/sessions/{id}/snapshot unchanged after the refused writes", "the admin's session and draft read 404 from the member's page"],
    expected_source_refs: ["403 AI_NATIVE_CSRF_REJECTED bodies of the refused writes", "GET /ai-native/sessions/{id}/snapshot and /drafts/{id} answers (404, no id echoed)", "GET /ai-native/sessions list of the member"],
    mapped_requirement_ids: ["QE-T004", "QE-T074", "QF-BE-10"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actor_roles: ["ADMIN", "USER", "USER (non-member)"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    limitation: "the admin's session and draft are made through the API as setup; the foreign Origin goes through the browser context's request API (a page cannot set Origin)" });
  await admin.close();
  await researcher.close();
});

test("QE-W2-revoke-artifacts: after a membership revoke the analysis, its artifact rows and a rerun are refused; nothing new is written", async ({ browser }) => {
  const assertions: string[] = [];
  const revoked = await signedIn(browser, "cell-revoked");
  const page = await revoked.newPage();
  const network = observe(page);
  const sessionId = await startSession(page, `QE-W2 ${NONCE}: a formula before the revoke`);
  const workspace = (await (await revoked.request.get(`${API}/sessions/${sessionId}/snapshot`)).json()).workspace_id as string;

  await page.getByRole("button", { name: "Actions", exact: true }).click();
  await page.getByRole("group", { name: "Actions list" }).getByRole("button", { name: "Analyze this" }).click();
  const form = page.getByRole("form", { name: "Analyze a formula" });
  await form.getByRole("textbox", { name: "question" }).fill(`QE-W2 ${NONCE} formula`);
  await form.getByRole("textbox", { name: "formula" }).fill("4*5");
  const created = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/analyses"));
  await form.getByRole("button", { name: /analy[sz]e|run|submit/i }).first().click();
  const createdResponse = await created;
  expect(createdResponse.status()).toBe(202);
  const createdBody = await createdResponse.json();
  const analysisId = (createdBody.analysis_id ?? createdBody.analysis?.analysis_id) as string;
  await page.locator("[data-formula-created]").getByRole("link", { name: /Read it on 02/ }).or(page.locator("[data-formula-created]").getByRole("button", { name: /Read it on 02/ })).first().click();
  await page.waitForURL(new RegExp(`/write/${sessionId}$`), { timeout: 30_000 });
  const card = page.locator(`[data-analysis-card='${analysisId}']`);
  await expect(card).toHaveAttribute("data-analysis-status", "SUCCEEDED", { timeout: 180_000 });
  const detailBeforeResponse = await revoked.request.get(`${API}/analyses/${analysisId}`);
  expect(detailBeforeResponse.status()).toBe(200);
  const detailBeforeText = await detailBeforeResponse.text();
  expect(detailBeforeText).toContain("sha256");
  /* The first rows page rides on the analysis; later pages are read by the cursor the server issued (a one-row formula has none). */
  const cursor = /"(?:next_cursor|cursor|continuation)"\s*:\s*"([^"]+)"/.exec(detailBeforeText)?.[1] ?? null;
  const attemptsBefore = Number(cellSql(`SELECT count(*) FROM ai_native.analysis_attempts WHERE analysis_id = '${analysisId}'`).trim());
  assertions.push(`cell-revoked ran ${analysisId} on 02 (SUCCEEDED, chip on the card); GET analysis ${detailBeforeResponse.status()} with its artifact digest before the revoke; ${attemptsBefore} attempt(s)`);

  const removed = cellSql(`DELETE FROM workspace_members WHERE workspace_id = '${workspace}' AND user_id = (SELECT user_id FROM portal_users WHERE username = 'cell-revoked') RETURNING role`);
  assertions.push(`membership of ${workspace} removed by SQL on the cell DB (role ${removed.trim() || "none"})`);

  const detail = await revoked.request.get(`${API}/analyses/${analysisId}`);
  const rows = cursor === null ? null : await revoked.request.get(`${API}/analyses/${analysisId}/rows?cursor=${encodeURIComponent(cursor)}`);
  const rerun = await revoked.request.post(`${API}/analyses/${analysisId}/attempts`, { headers: { Origin: ORIGIN, "x-portal-csrf": await csrf(revoked) }, data: { idempotency_key: `w2-rerun-${NONCE}` } });
  for (const [name, response] of [["analysis", detail], ["rows", rows], ["rerun", rerun]] as const) {
    if (response === null) continue;
    expect(response.status(), `${name} after revoke: ${await response.text()}`).toBeGreaterThanOrEqual(401);
    expect(response.status()).toBeLessThan(500);
    expect(await response.text()).not.toContain(analysisId);
  }
  assertions.push(`after the revoke: GET analysis ${detail.status()}, ${rows === null ? "no further rows page exists (the rows ride on the refused analysis read)" : `GET rows by the issued cursor ${rows.status()}`}, POST rerun ${rerun.status()}; no body echoes ${analysisId}`);

  /* The page after a reload shows none of it; the rows are unchanged in the DB (no new attempt). */
  await page.reload();
  await expect(page.locator(`[data-analysis-card='${analysisId}']`)).toHaveCount(0, { timeout: 60_000 });
  const attempts = cellSql(`SELECT count(*) FROM ai_native.analysis_attempts WHERE analysis_id = '${analysisId}'`).trim();
  expect(Number(attempts)).toBe(attemptsBefore);
  assertions.push(`02 after a reload shows no card of ${analysisId}; ai_native.analysis_attempts holds ${attempts} attempt(s), as before the revoke`);

  writeReceipt({ test_id: "QE-W2-revoke-artifacts",
    actors: ["cell-revoked"],
    persistence_assertion_refs: ["page.reload() of 02 after the revoke shows no card of the analysis", "ai_native.analysis_attempts count unchanged after the refused rerun (read-only SQL)"],
    expected_source_refs: ["GET /ai-native/analyses/{id} before (200, artifact digest) and after the revoke; GET /rows by cursor after the revoke", "POST /ai-native/analyses/{id}/attempts refusal"],
    mapped_requirement_ids: ["QE-T073"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actor_roles: ["USER"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    limitation: "the revoke is SQL on the cell's disposable DB (no member-removal route), on cell-revoked only; the reads after it are sent through the browser context's request API; SSE / late reply / next message after a revoke are QE-J09" });
  await revoked.close();
});
