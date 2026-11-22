/**
 * A4-B (QA-04, F63; DX-P4A-11, DX-P4A-22): the dock tools of 01 Start research and 05 Read results on the cell.
 *
 *   QE-A4B-dock-01-05          cold 01: the four routed tools are disabled, each "opens from a session"; a fresh session (one Send):
 *                              the server's rows say no draft, and every tool's state equals its row (Check disabled with the no-draft
 *                              reason, never beside an enabled Check); the person's `Start from template` makes a draft, and then Check
 *                              is enabled and opens 03 on the session with no write of its own; 05 with no run pinned: the readout tools
 *                              (Open in Compare, Expand) are disabled with their reasons; with a COMPLETED run and its alpha pinned they
 *                              are enabled, Expand opens the results table and Escape returns focus to it; the routed tools on 05 follow
 *                              the same rows as on 01.
 *   QE-A4B-dock-01-05-provider-off (its own slot: `cell.sh adapter off`): the same session's 01 and 05 with no provider: every routed
 *                              tool still equals its row, and none is disabled for "no AI provider is connected" (A3 §13).
 *
 * Setup through the API (not under test, labelled): the RUN + ALPHA pins on 05. Everything else is the person's click.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { HOME, ORIGIN, ROOT, cellIdentity, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";
import { actionRows, DOCK_ACTION, expectToolsMatchRows, toolState } from "./dockTools";

const API = "/api/v1/quantbt/ai-native";
const NONCE = Date.now().toString(36);
const PROVIDER_REASON = "no AI provider is connected";

test.describe.configure({ mode: "serial" });
test.setTimeout(15 * 60_000);

type Ref = { ref_kind: string; ref: string };

function laneDir(): string {
  const dir = join(HOME, "a4b", cellIdentity().git_commit.slice(0, 12));
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function newSession(page: Page, context: BrowserContext, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  return sessionId;
}

async function completedRun(context: BrowserContext): Promise<{ runId: string; alphaId: string }> {
  const items = (await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=50`)).items as { run_id: string; binding?: { alpha_id?: string | null } | null }[];
  const run = items.find((item) => /^qe-(?!p20b)/.test(item.binding?.alpha_id ?? ""));
  expect(run, "a COMPLETED run with an alpha").toBeTruthy();
  return { runId: run!.run_id, alphaId: run!.binding!.alpha_id! };
}

async function pin(context: BrowserContext, sessionId: string, refs: Ref[]) {
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, {
    headers: { Origin: ORIGIN, "x-portal-csrf": await csrf(context) },
    data: { expected_revision: snapshot.context.revision, pin: refs },
  });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

const writesOf = (log: ReturnType<typeof observe>) => log.entries.filter((entry) => entry.method !== "GET").length;

test("QE-A4B-dock-01-05: each 01 / 05 dock tool is enabled exactly when its action row or readout precondition allows, else disabled with the real reason", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const log = observe(page);
  const assertions: string[] = [];
  const dock01 = page.getByRole("group", { name: "Dock tools" });
  const dock05 = page.getByRole("group", { name: "Results toolbar" });

  /* 1 · cold 01: no session, so no row: every tool opens from a session. */
  await page.goto(`${ROOT}/start`);
  await expect(dock01).toBeVisible({ timeout: 60_000 });
  for (const label of Object.keys(DOCK_ACTION)) {
    const state = await toolState(page, dock01, label);
    expect(state.enabled, `cold ${label}`).toBe(false);
    expect(state.reason).toBe(`${label} · opens from a session`);
    expect(state.kind).toBe("PRECONDITION");
  }
  await expect(page.locator("[data-screen='01 Start Research']")).toContainText("no session yet · the tools open from a session");
  assertions.push("cold /start: Check, Update chart, Review changes, Run with QuantBT disabled, each \"<tool> · opens from a session\" kind PRECONDITION; the dock status says no session yet");

  /* 2 · a fresh session: the server says no draft; the page agrees tool by tool. */
  const sessionId = await newSession(page, context, `QE-A4B ${NONCE}: dock tools.`);
  writeFileSync(join(laneDir(), "session.txt"), sessionId, { mode: 0o600 });
  await page.reload();
  await expect(dock01).toBeVisible({ timeout: 60_000 });
  const fresh = await actionRows(context, API, sessionId);
  const freshCheck = fresh.find((row) => row.action_id === DOCK_ACTION.Check) ?? null;
  expect(freshCheck, "the fresh session publishes authoring.validate").not.toBeNull();
  expect(freshCheck!.enabled, "no draft yet: the server does not offer Check").toBe(false);
  expect(freshCheck!.reason_code).toBe("AI_NATIVE_REASON_NO_DRAFT");
  const freshRead = await expectToolsMatchRows(page, dock01, fresh, `fresh ${sessionId} on 01`);
  assertions.push(...freshRead.lines);
  expect(freshRead.states.Check!.enabled).toBe(false);
  await expect(page.locator("[data-screen='01 Start Research']")).toContainText("no draft on this session yet · nothing to check");
  const writesBeforeClick = writesOf(log);
  await dock01.getByRole("button", { name: "Check", exact: true }).click({ force: true }).catch(() => undefined);
  await expect(page).toHaveURL(new RegExp(`/s/${sessionId}$`));
  expect(writesOf(log), "a disabled Check sends nothing").toBe(writesBeforeClick);
  assertions.push("fresh session: the dock status says \"no draft on this session yet · nothing to check\" beside a disabled Check; a forced click stays on 01 and sends nothing");

  /* 3 · the person makes a draft; Check is offered, and opens 03 on the session. */
  const created = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/drafts"));
  await page.getByRole("button", { name: /^Start from template/ }).click();
  const draft = await (await created).json();
  expect(typeof draft.draft_id).toBe("string");
  assertions.push(`Start from template on 01 → POST drafts ${draft.draft_id}`);
  await expect.poll(async () => (await actionRows(context, API, sessionId)).find((row) => row.action_id === DOCK_ACTION.Check)?.enabled, { timeout: 60_000, intervals: [1_000] }).toBe(true);
  await page.goto(`${ROOT}/s/${sessionId}`);
  await expect(dock01).toBeVisible({ timeout: 60_000 });
  const withDraft = await actionRows(context, API, sessionId);
  const draftRead = await expectToolsMatchRows(page, dock01, withDraft, `with draft ${draft.draft_id} on 01`);
  assertions.push(...draftRead.lines);
  expect(draftRead.states.Check!.enabled).toBe(true);
  const writesBeforeCheck = writesOf(log);
  await dock01.getByRole("button", { name: "Check", exact: true }).click();
  await page.waitForURL(new RegExp(`/refine/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible({ timeout: 30_000 });
  expect(writesOf(log), "Check on 01 only opens 03").toBe(writesBeforeCheck);
  assertions.push(`with the draft: Check enabled with no reason; click → 03 Refine Candidate on ${sessionId}; no write sent by the click`);

  /* 4 · 05 with no run pinned: the readout tools wait for a run. */
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(dock05).toBeVisible({ timeout: 60_000 });
  for (const label of ["Open in Compare", "Expand"]) {
    const state = await toolState(page, dock05, label);
    expect(state.enabled, `05 no run · ${label}`).toBe(false);
    expect(state.reason ?? "", `05 no run · ${label} names itself`).toMatch(new RegExp(`^${label} · .+`));
    assertions.push(`05, no run pinned: ${label} disabled "${state.reason}" kind ${state.kind}`);
  }
  const routed05 = await expectToolsMatchRows(page, dock05, await actionRows(context, API, sessionId), `05 ${sessionId} no run`);
  assertions.push(...routed05.lines);

  /* 5 · a COMPLETED run and its alpha pinned (API setup): its evidence is published, so the readout tools are offered. */
  const { runId, alphaId } = await completedRun(context);
  await pin(context, sessionId, [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alphaId }]);
  assertions.push(`setup (API, not under test): ${sessionId} pins RUN ${runId} + ALPHA ${alphaId}`);
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(dock05).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => (await toolState(page, dock05, "Expand")).enabled, { timeout: 120_000, message: "Expand once the run's evidence is read" }).toBe(true);
  const compare = await toolState(page, dock05, "Open in Compare");
  expect(compare.enabled, `Open in Compare with a completed run (${compare.reason ?? "no reason"})`).toBe(true);
  const expand = dock05.getByRole("button", { name: "Expand", exact: true });
  await expand.click();
  const table = page.getByRole("dialog", { name: "Results table" });
  await expect(table).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(table).toHaveCount(0);
  await expect(expand).toBeFocused();
  assertions.push(`05 with COMPLETED ${runId}: Open in Compare and Expand enabled with no reason; Expand opens the "Results table" dialog; Escape closes it and focus is back on Expand`);
  const routedRun = await expectToolsMatchRows(page, dock05, await actionRows(context, API, sessionId), `05 ${sessionId} with ${runId}`);
  assertions.push(...routedRun.lines);

  /* Persistence: the draft and the pins are the server's, re-read in a new context. */
  const second = await signedIn(browser, "cell-admin");
  const snapshot = await getJson(second, `${API}/sessions/${sessionId}/snapshot`);
  expect((snapshot.context.pinned_refs as Ref[]).map((ref) => `${ref.ref_kind}:${ref.ref}`)).toEqual(expect.arrayContaining([`RUN:${runId}`, `ALPHA:${alphaId}`]));
  expect(snapshot.axes.draft?.draft_id ?? null).toBe(draft.draft_id);
  assertions.push(`second context: GET snapshot names draft ${draft.draft_id} and pins RUN + ALPHA`);
  await second.close();

  writeReceipt({
    test_id: "QE-A4B-dock-01-05",
    mapped_requirement_ids: ["QF-01-14", "QF-05-21", "A4-QA-04", "F63"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actor_roles: ["ADMIN"],
    actors: ["cell-admin"],
    provider_mode: "TEST_ADAPTER",
    assertions,
    network: log.entries,
    canonical_run_refs: [runId],
    persistence_assertion_refs: [`GET snapshot from a second context: draft ${draft.draft_id}, RUN + ALPHA pins`, "every tool state compared with the GET snapshot rows read at that moment"],
    expected_source_refs: ["GET sessions/{id}/snapshot available_actions (authoring.validate, preview.request, proposal.apply, experiments.approve)", "GET quantbt/runs?status=COMPLETED (the run pinned)"],
    limitation: "the readout tools' pending-evidence state (a pinned run whose evidence is not published yet) is unit-only (a4bDock.test.tsx): no active run is created here; the reason sentence of a server code is compared by its `<tool> · ` prefix and the row's own detail, not word for word",
  });
  await context.close();
});

test("QE-A4B-dock-01-05-provider-off: with no provider the 01 / 05 dock tools still follow their rows and none is locked for the provider", async ({ browser }) => {
  const sessionFile = join(laneDir(), "session.txt");
  test.skip(!existsSync(sessionFile), "the ON half has not written its session id");
  const sessionId = readFileSync(sessionFile, "utf8").trim();
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const log = observe(page);
  const assertions: string[] = [];
  const capabilities = await getJson<{ profiles?: { model_profile_ref: string; runtime_label: string; admitted: boolean }[] }>(context, `${API}/provider/capabilities?session_id=${sessionId}`);
  const profiles = capabilities.profiles ?? [];
  test.skip(profiles.some((p) => p.admitted), "a provider is admitted; this half needs the adapter-off slot");
  assertions.push(`GET provider/capabilities: ${profiles.map((p) => `${p.model_profile_ref} admitted ${p.admitted}`).join("; ") || "no profiles"}`);
  for (const [screen, path, group] of [["01", `${ROOT}/s/${sessionId}`, "Dock tools"], ["05", `${ROOT}/read-results/${sessionId}`, "Results toolbar"]] as const) {
    await page.goto(path);
    const tools = page.getByRole("group", { name: group });
    await expect(tools).toBeVisible({ timeout: 60_000 });
    const read = await expectToolsMatchRows(page, tools, await actionRows(context, API, sessionId), `${screen} provider OFF`);
    assertions.push(...read.lines);
    for (const [label, state] of Object.entries(read.states)) {
      expect(state.reason ?? "", `${screen} ${label} is not locked for the provider`).not.toContain(PROVIDER_REASON);
    }
  }
  writeReceipt({
    test_id: "QE-A4B-dock-01-05-provider-off",
    mapped_requirement_ids: ["QF-01-14", "QF-05-21", "A3-13"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actor_roles: ["ADMIN"],
    actors: ["cell-admin"],
    provider_mode: "OFF",
    assertions,
    network: log.entries,
    persistence_assertion_refs: [`the ON half's session ${sessionId} re-opened in a new context with the provider off`],
    expected_source_refs: ["GET sessions/{id}/snapshot available_actions", "GET provider/capabilities (no admitted profile)"],
    limitation: "runs only in the adapter-off slot; the readout tools are not re-driven here (they read evidence, not the provider)",
  });
  await context.close();
});
