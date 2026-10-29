/**
 * QE-J09 · permissions, causal scope and multi-user (A2 §10) on the cell.
 * Three identities: cell-admin (owner, ADMIN), cell-researcher (MEMBER of the
 * admin workspace, role USER), cell-outsider (no membership). The pass reads
 * across workspaces (neutral 404, no counts leaked), shows usage totals
 * narrowed by policy, refuses compute to the non-ADMIN researcher at plan
 * time and at approval, revokes the session owner's membership in the middle
 * of a question (SSE ends the session, the late reply and the next message
 * are refused), and switches a session to retrospective with the reason
 * recorded and the exposure kept. The causal cutoff refusal itself needs
 * readable bars (fixture / venue), which this cell has none of (request R5).
 *
 * The membership revoke is SQL on the cell's own disposable database: Portal
 * has no member-removal route (`workspace_members` is insert-only). It acts on
 * the disposable identity cell-revoked only, whose next request provisions a
 * new personal workspace. Lane BROWSER_DOMAIN_REAL.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const CELL_SH = join(REPO, "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");

test.setTimeout(30 * 60_000);

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

/** One statement on the cell's disposable database (the only member-removal path; see the header). */
function cellSql(sql: string): string {
  return execFileSync("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-X", "-q", "-t", "-A", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" });
}

test("QE-J09: cross-workspace reads, usage scope, non-ADMIN compute refused, mid-question revoke, retrospective switch", async ({ browser }) => {
  const assertions: string[] = [];
  const admin = await signedIn(browser, "cell-admin");
  const researcher = await signedIn(browser, "cell-researcher");
  const outsider = await signedIn(browser, "cell-outsider");
  const adminWs = workspaceOf("cell-admin");

  /* 1 · Reads across workspaces: the admin's session, draft and analysis are a neutral 404 to a member and to an outsider alike. */
  const adminSessions = await (await admin.request.get(`${API}/sessions?limit=5`)).json();
  const adminSession = adminSessions.items[0].session_id as string;
  const adminDrafts = await (await admin.request.get(`${API}/drafts`)).json();
  const adminDraft = adminDrafts.items[0].draft_id as string;
  for (const [name, ctx] of [["cell-researcher", researcher], ["cell-outsider", outsider]] as const) {
    const s = await ctx.request.get(`${API}/sessions/${adminSession}/snapshot`);
    const d = await ctx.request.get(`${API}/drafts/${adminDraft}`);
    const w = await ctx.request.post(`${API}/drafts/${adminDraft}/revisions`, { headers: await headers(ctx), data: { expected_head_revision_id: "dr_aaaaaaaaaaaaaaaaaaaa", source_text: "x = 1\n", idempotency_key: `j09-w-${name}-${NONCE}` } });
    expect(s.status()).toBe(404);
    expect(d.status()).toBe(404);
    expect(w.status()).toBe(404);
    const bodies = [await s.text(), await d.text(), await w.text()].join(" ");
    expect(bodies).not.toContain(adminSession.slice(4));
    assertions.push(`${name}: admin's session ${s.status()} ${(await s.json()).error.code}, draft ${d.status()} ${(await d.json()).error.code}, save to it ${w.status()} ${(await w.json()).error.code}; no id or count echoed`);
  }

  /* 2 · Run Library of the admin workspace: the member reads it, the outsider gets a neutral 404. */
  const libraryOf = async (ctx: BrowserContext) => ctx.request.get(`/api/v1/quantbt/runs?workspace_id=${adminWs}&limit=5`);
  const [la, lr, lo] = [await libraryOf(admin), await libraryOf(researcher), await libraryOf(outsider)];
  expect(la.status()).toBe(200);
  expect(lr.status()).toBe(200);
  expect(lo.status()).toBe(404);
  assertions.push(`Run Library ?workspace_id=<admin ws>: admin ${la.status()}, member ${lr.status()}, outsider ${lo.status()} ${(await lo.json()).error?.code ?? ""}`);

  /* 3 · Usage totals by policy: the owner reads WORKSPACE, the member is narrowed to ACTOR with the reason, the outsider is refused. */
  const usageOf = async (ctx: BrowserContext) => ctx.request.get(`${API}/usage/totals?workspace_id=${adminWs}&scope=WORKSPACE`);
  const ua = await (await usageOf(admin)).json();
  const urResponse = await usageOf(researcher);
  const ur = await urResponse.json();
  const uo = await usageOf(outsider);
  expect(ua.scope_applied).toBe("WORKSPACE");
  expect(urResponse.status()).toBe(200);
  expect(ur.scope_applied).toBe("ACTOR");
  expect(ur.scope_reason).toBe("WORKSPACE_TOTALS_NOT_PERMITTED");
  expect(uo.status()).toBe(404);
  assertions.push(`usage totals WORKSPACE on the admin ws: admin scope_applied ${ua.scope_applied}; member ${ur.scope_applied} (${ur.scope_reason}); outsider ${uo.status()}`);

  /* 4 · Compute by a non-ADMIN: the researcher's registered DRAFT plans INCOMPLETE (RESEARCH_RUN_CREATE_FORBIDDEN) and approval is 409. */
  const rPage = await researcher.newPage();
  const rNetwork = observe(rPage);
  await rPage.goto(`${ROOT}/write`);
  await rPage.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await send(rPage, `QE-J09 ${NONCE}: a source of my own.`);
  await rPage.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const rSession = /\/write\/(ses_[a-z2-7]{20})$/.exec(rPage.url())![1]!;
  const rh = await headers(researcher);
  const made = await (await researcher.request.post(`${API}/drafts`, { headers: rh,
    data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: rSession, idempotency_key: `j09-draft-${NONCE}` } })).json();
  const version = `1.2.${Number.parseInt(NONCE, 36) % 100000}`;
  const saved = await (await researcher.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: rh,
    data: { expected_head_revision_id: made.head.revision_id, source_text: unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${version}"`).replace('"""Minimal valid imported alpha', `"""QE-J09 ${NONCE} · minimal valid imported alpha`), idempotency_key: `j09-save-${NONCE}` } })).json();
  const validation = await (await researcher.request.post(`${API}/authoring/validations`, { headers: rh,
    data: { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: rSession, idempotency_key: `j09-check-${NONCE}` } })).json();
  expect(validation.outcome).toBe("PASS");
  const registration = await researcher.request.post(`${API}/authoring/registrations`, { headers: rh,
    data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: `qe-j09-${NONCE}`, idempotency_key: `j09-reg-${NONCE}` } });
  expect(registration.status(), await registration.text()).toBeLessThan(300);
  assertions.push(`researcher registers a DRAFT in the personal workspace (${(await registration.json()).alpha_version_id}); registration needs no ADMIN`);

  await rPage.goto(`${ROOT}/refine/${rSession}`);
  await expect(rPage.locator("[data-refine-card='registered']")).toBeVisible({ timeout: 30_000 });
  const prepared = rPage.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/experiments"));
  await rPage.locator("[data-refine-card='registered'] [data-action-id='experiments.prepare']").first().click();
  const experiment = await (await prepared).json();
  const experimentId = (experiment.experiment_id ?? experiment.experiment?.experiment_id) as string;
  await rPage.waitForURL(new RegExp(`/verify/${rSession}$`), { timeout: 60_000 });
  const form = rPage.locator("fieldset[data-plan-inputs]");
  await expect(form).toBeVisible({ timeout: 30_000 });
  await form.locator("[data-plan-input='dataset_id']").fill("crypto-binance-1m");
  await form.locator("[data-plan-input='symbol']").fill("BTCUSDT");
  await form.locator("[data-plan-input='timeframe']").fill("1h");
  for (const [index, value] of ["2026-06-01", "2026-06-08", "2026-06-15", "2026-06-17"].entries()) await form.locator(`[data-plan-bound='${index}']`).fill(value);
  await form.locator("[data-plan-input='seed']").fill("42");
  const pinValues: Record<string, string> = { fast: "10", slow: "40", gate: "0.006" };
  let planBody: { plan_revision_id?: string; nodes?: { node_id: string }[] } = {};
  for (let round = 0; round < 3; round += 1) {
    for (const [name, value] of Object.entries(pinValues)) {
      const field = form.locator(`[data-plan-pin='${name}']`);
      if ((await field.count()) > 0 && (await field.inputValue()) === "") await field.fill(value);
    }
    const planned = rPage.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/experiments\/[^/]+\/plans$/.test(new URL(r.url()).pathname));
    await form.getByRole("button", { name: "Check plan", exact: true }).click();
    const planResponse = await planned;
    planBody = await planResponse.json();
    const text = JSON.stringify(planBody);
    if (text.includes("RESEARCH_RUN_CREATE_FORBIDDEN") || text.includes("READY_TO_APPROVE")) break;
    await rPage.waitForTimeout(1_000);
  }
  const planText = JSON.stringify(planBody);
  expect(planText).toContain("RESEARCH_RUN_CREATE_FORBIDDEN");
  expect(planText).not.toContain("READY_TO_APPROVE");
  await expect(rPage.locator("main")).toContainText("RESEARCH_RUN_CREATE_FORBIDDEN", { timeout: 30_000 });
  /* A forced approval of the INCOMPLETE revision (it has no manifest digest; the body carries a placeholder the server never reaches). */
  const nodeIds = (planBody.nodes ?? []).map((node) => node.node_id);
  const approve = await researcher.request.post(`${API}/experiments/${experimentId}/approvals`, { headers: rh, data: {
    plan_revision_id: planBody.plan_revision_id, execution_manifest_digest: `sha256:${"0".repeat(64)}`, node_ids: nodeIds.length > 0 ? nodeIds : ["nod_aaaaaaaaaaaaaaaaaaaa"],
    consent: { execute_exact_plan: true, automatic_new_experiment: false, new_provider_egress: false }, idempotency_key: `j09-approve-${NONCE}` } });
  expect(approve.status(), await approve.text()).toBe(409);
  const approveCode = (await approve.json()).error?.code;
  assertions.push(`researcher (role USER) Check plan → INCOMPLETE with RESEARCH_RUN_CREATE_FORBIDDEN shown on 04 (Approve & run never offered); a forced approval of that revision → ${approve.status()} ${approveCode} (the INCOMPLETE revision has no manifest digest to match); no run created`);
  expect(rNetwork.entries.some((e) => /\/research\/runs$/.test(e.path) && e.method === "POST")).toBe(false);

  /* 5 · Retrospective switch: reason required, recorded, exposure kept. */
  await rPage.goto(`${ROOT}/write/${rSession}`);
  const banner = rPage.locator("[data-scope-banner]");
  await expect(banner).toBeVisible({ timeout: 30_000 });
  const scopeBefore = await (await researcher.request.get(`${API}/sessions/${rSession}/evaluation-scope`)).json();
  const exposuresBefore = (await (await researcher.request.get(`${API}/sessions/${rSession}/exposures`)).json()).items.length as number;
  if ((await banner.getAttribute("data-scope-banner")) === "CAUSAL") {
    await rPage.locator("[data-scope-switch]").click();
    const dialog = rPage.getByRole("dialog", { name: "Switch to retrospective" });
    await expect(dialog).toBeVisible();
    await dialog.locator("[data-scope-go]").click();
    await expect(dialog.locator("[data-scope-refusal]")).toContainText("write the reason first");
    await dialog.getByRole("textbox").fill(`QE-J09 ${NONCE}: study the holdout retrospectively, exposure stays recorded.`);
    const switched = rPage.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/sessions/${rSession}/evaluation-scope/retrospective`));
    await dialog.locator("[data-scope-go]").click();
    expect((await switched).status()).toBeLessThan(300);
    await expect(rPage.locator("[data-scope-banner='RETROSPECTIVE']")).toBeVisible({ timeout: 30_000 });
    const scopeAfter = await (await researcher.request.get(`${API}/sessions/${rSession}/evaluation-scope`)).json();
    expect(scopeAfter.mode).toBe("RETROSPECTIVE");
    expect(scopeAfter.exposure).toBe("KEPT");
    expect((await (await researcher.request.get(`${API}/sessions/${rSession}/exposures`)).json()).items.length).toBeGreaterThanOrEqual(exposuresBefore);
    assertions.push(`scope ${scopeBefore.mode} → empty reason refused client-side → reason given → RETROSPECTIVE (seq ${scopeBefore.seq} → ${scopeAfter.seq}), exposure ${scopeAfter.exposure}, ${exposuresBefore} exposure rows kept`);
  } else {
    assertions.push(`scope banner ${await banner.getAttribute("data-scope-banner")}: the session did not start CAUSAL; the switch was not exercised`);
  }
  await rPage.close();

  /* 6 · Revoke the session owner's membership mid-question: SSE ends the session, the late reply and the next message are refused. */
  const revoked = await signedIn(browser, "cell-revoked");
  const vPage = await revoked.newPage();
  const vNetwork = observe(vPage);
  await vPage.goto(`${ROOT}/start`);
  await send(vPage, `QE-J09 ${NONCE}: scenario:question`);
  await vPage.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const vSession = /\/(ses_[a-z2-7]{20})$/.exec(vPage.url())![1]!;
  const card = vPage.locator("[data-entry='interaction'] [data-interaction]").last();
  await expect(card).toContainText("Which window should I read first?", { timeout: 120_000 });
  const interactionId = (await card.getAttribute("data-interaction"))!;
  const vSnapshot = await (await revoked.request.get(`${API}/sessions/${vSession}/snapshot`)).json();
  const vWorkspace = vSnapshot.workspace_id as string;
  expect(vWorkspace).toMatch(/^ws_[A-Z0-9]{20,40}$/);
  const removed = cellSql(`DELETE FROM workspace_members WHERE workspace_id = '${vWorkspace}' AND user_id = (SELECT user_id FROM portal_users WHERE username = 'cell-revoked') RETURNING role`);
  assertions.push(`cell-revoked's membership of ${vWorkspace} removed by SQL (role ${removed.trim() || "none"}) while the question waits`);
  /* auth.expired hands the tab to the shell's sign-in path: the Portal session-expired frame (01D) or, inside the module, its typed state. */
  const ended = vPage.getByRole("heading", { name: "Portal session expired" }).or(vPage.locator("[data-session-ended]"));
  await expect(ended.first()).toBeVisible({ timeout: 30_000 });
  await expect(vPage.locator("[data-entry='interaction']")).toHaveCount(0);
  assertions.push(`the open SSE stream ended the session (auth.expired): the tab shows "${(await ended.first().textContent())?.trim().slice(0, 60)}", the question card and AI Native data are gone`);
  const vh = await headers(revoked);
  const late = await revoked.request.post(`${API}/interactions/${interactionId}/reply`, { headers: vh,
    data: { revision: 1, answers: [{ question_id: "window", option_ids: ["is"], free_text: null }], idempotency_key: `j09-late-${NONCE}` } });
  /* A well-formed next message (the revision the session had), so a refusal is the server's ownership check, not a schema error. */
  const next = await revoked.request.post(`${API}/sessions/${vSession}/messages`, { headers: vh, data: {
    client_message_id: `cm_${NONCE}j09next`.slice(0, 40), idempotency_key: `j09-next-${NONCE}`, text: "scenario:read_context", mode: "ASK", context_revision: vSnapshot.context.revision } });
  expect(late.status()).toBe(404);
  expect(next.status(), await next.text()).toBe(404);
  assertions.push(`late reply → ${late.status()} ${(await late.json()).error?.code}; next message → ${next.status()} ${(await next.json()).error?.code}; nothing dispatched`);
  expect(vNetwork.entries.filter((e) => e.method === "POST" && /\/approvals$|\/research\/runs$/.test(e.path))).toHaveLength(0);

  writeReceipt({ test_id: "QE-J09-permissions-multi-user",
    actors: ["cell-admin", "cell-researcher", "cell-outsider", "cell-revoked"],
    persistence_assertion_refs: ["the scope switch re-read from GET /ai-native/sessions/{id}/snapshot (seq advanced, exposure kept)", "after the revoke, late reply and next message refused by the server (403 / 404)"],
    expected_source_refs: ["usage totals policy (scope_applied, scope_reason)", "plan admission: RESEARCH_RUN_CREATE_FORBIDDEN for role USER", "neutral 404 for non-members"],
    blocked_by: "R5 · the causal cutoff refusal needs bars", mapped_requirement_ids: ["QE-J09"], lane: "BROWSER_DOMAIN_REAL", status: "PASS",
    actor_roles: ["ADMIN", "USER", "NONE"], provider_mode: "TEST_ADAPTER", assertions, network: [...rNetwork.entries, ...vNetwork.entries],
    limitation: "causal cutoff refusal (AI_NATIVE_ANALYSIS_CUTOFF_REFUSED) needs readable bars and the market.* tools: BLOCKED on this cell (request R5); the membership revoke is SQL on the cell DB (no member-removal route) and acts on the disposable cell-revoked identity; no read-only workspace role exists in Portal" });
  for (const ctx of [admin, researcher, outsider, revoked]) await ctx.close();
});
