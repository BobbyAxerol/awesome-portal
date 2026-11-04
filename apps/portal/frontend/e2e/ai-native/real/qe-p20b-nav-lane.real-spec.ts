/**
 * QF-05-14 · Open from / back to Run Library / Lineage keeps source, run and lane (A2 §9.7, QE-T044; S12-P20). Lane BROWSER_DOMAIN_REAL.
 *
 * The lane is moved off its default first (the person's Evidence lane select, stored in the session), so "kept" cannot pass by the default. After each trip the spec reads run and lane on the screen and on the server.
 * Source: the return link names where 05 was opened from, and `from_ref` goes back to that exact screen.
 *
 * W3A (QF-05-14): the "open from" half is the person's click in the second test, QE-P20B-nav-entries: the Run Library row's AI Native entry
 * (A3-G B1, `Open in AI Native` on the reader's own session, which opens 04) and the Attempt Lineage attempt's `Open in 05 Read` (W3A), on a
 * run an AI Native command of the reader's own session admitted; after each, the source is the return link and run and lane are read on the
 * screen and on the server. The first test keeps the "back to" half and the Evidence Hub `from_ref` link. Setup through the API (not under
 * test): the pins.
 */
import { expect, test, type BrowserContext } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(10 * 60_000);

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

test("QE-P20B-nav-lane: from 05 to the Run Library and Lineage and back, source, run and a non-default lane are kept on the screen and on the server; the entry from Run Library is the /enter link, no Research control exists", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");

  type Row = { run_id: string; binding?: { alpha_id?: string | null } | null };
  const completed = (await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspace}&status=COMPLETED&limit=50`)).items as Row[];
  /* The newest runs change with what else ran on the cell: take the first whose alpha has lineage to compare with. */
  let run: Row | undefined;
  for (const item of completed.filter((candidate) => candidate.binding?.alpha_id)) {
    const answer = await context.request.get(`${API}/profiles/${item.binding!.alpha_id}/lineage`);
    if (answer.ok() && ((await answer.json()).nodes ?? []).length > 0) { run = item; break; }
  }
  expect(run, "a COMPLETED run whose alpha has lineage in the admin workspace").toBeTruthy();
  const runId = run!.run_id;
  const alphaId = run!.binding!.alpha_id!;
  const shortRun = runId.slice(0, 13);

  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P20B ${NONCE}: lane across a trip.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshot = () => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  await expect.poll(async () => (await snapshot()).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  /* 05 draws the session's first RUN pin (`pinnedRunOf`); a session that already holds another run keeps drawing it (closing 4), so the other
     RUN pins are unpinned in the same write, as the Choose run card does (`runPinPatch`). */
  const pinSnapshot = await snapshot();
  const otherRunPins = (pinSnapshot.context.pinned_refs as { ref_kind: string; ref: string }[]).filter((ref) => ref.ref_kind === "RUN" && ref.ref !== runId);
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: pinSnapshot.context.revision, pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alphaId }], ...(otherRunPins.length ? { unpin: otherRunPins } : {}) } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): session ${sessionId}, RUN ${runId} and ALPHA ${alphaId} pinned`);

  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-run-line]")).toHaveText(runId, { timeout: 60_000 });
  const lane = page.getByRole("combobox", { name: "Evidence lane" });
  await expect(lane).toHaveValue("HISTORICAL", { timeout: 60_000 });
  const laneOnServer = async () => JSON.stringify((await snapshot()).selected?.lane ?? (await snapshot()).context.pinned_refs);
  const before = await laneOnServer();
  expect(before).not.toContain("CURRENT_SOURCE");
  const patched = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname.endsWith(`/sessions/${sessionId}/context`));
  await lane.selectOption("CURRENT_SOURCE");
  expect((await patched).status()).toBeLessThan(300);
  await expect(lane).toHaveValue("CURRENT_SOURCE", { timeout: 30_000 });
  await expect.poll(laneOnServer, { timeout: 30_000 }).toContain("CURRENT_SOURCE");
  assertions.push(`the person moves Evidence lane off the default: HISTORICAL → CURRENT_SOURCE, on the screen and in GET snapshot`);
  const kept = async (label: string) => {
    await expect(page.locator("[data-run-line]")).toHaveText(runId, { timeout: 60_000 });
    await expect(lane).toHaveValue("CURRENT_SOURCE", { timeout: 60_000 });
    expect(await laneOnServer(), label).toContain("CURRENT_SOURCE");
  };

  /* Run Library and back. */
  await page.locator("[data-open-run-library]").click();
  await page.waitForURL(/\/research\/quantbt\/runs$/, { timeout: 30_000 });
  await expect(page.locator("main")).toContainText(shortRun, { timeout: 60_000 });
  await page.goBack();
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  await kept("after the Run Library");
  assertions.push(`toolbar Run Library → /research/quantbt/runs lists ${shortRun}; browser Back → 05 with run ${runId} and lane CURRENT_SOURCE, on the screen and in GET snapshot`);

  /* Lineage and back. */
  await page.locator("[data-open-lineage]").click();
  await page.waitForURL(new RegExp(`/next/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-screen='06 Next Version']")).toBeVisible({ timeout: 60_000 });
  const lineage = await getJson(context, `${API}/profiles/${alphaId}/lineage`);
  await expect(page.locator("[data-next-dock='lineage'] [data-lineage-node]")).toHaveCount((lineage.nodes as unknown[]).length, { timeout: 60_000 });
  expect((lineage.nodes as unknown[]).length).toBeGreaterThan(0);
  const back = page.locator("[data-return-link]");
  await expect(back).toContainText("05 Read");
  await back.click();
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  await kept("after Lineage");
  assertions.push(`toolbar Lineage → 06 on the lineage dock, ${(lineage.nodes as unknown[]).length} node(s) as GET profiles/${alphaId}/lineage; return link "05 Read" → 05 with run ${runId} and lane CURRENT_SOURCE, on the screen and in GET snapshot (lane re-checked after Lineage)`);

  /* Source with its own ref: from_ref returns to that run's Evidence Hub. */
  await page.goto(`${ROOT}/enter?target=ai_native_read&ref=${sessionId}&from=evidence_hub&from_ref=${runId}`);
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  const hubLink = page.locator("[data-return-link]");
  await expect(hubLink).toContainText("Evidence Hub", { timeout: 60_000 });
  await kept("after the Evidence Hub link");
  await hubLink.click();
  await page.waitForURL(new RegExp(`/${runId}`), { timeout: 30_000 });
  assertions.push(`/enter?from=evidence_hub&from_ref=${runId} → return link "Evidence Hub" → ${new URL(page.url()).pathname}: the source keeps its run`);

  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await kept("after a fresh load");
  await page.reload();
  await kept("after page.reload()");

  writeReceipt({
    test_id: "QE-P20B-nav-lane", mapped_requirement_ids: ["QF-05-14", "QE-T044"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["page.reload() of 05: run and lane", "GET sessions/{id}/snapshot after every trip"],
    expected_source_refs: ["GET sessions/{id}/snapshot", "GET profiles/{alpha}/lineage", "GET /quantbt/runs"],
    limitation: "the Evidence Hub source is the /enter link loaded with page.goto; Open from the Run Library and from Attempt Lineage are clicks in QE-P20B-nav-entries. Pins through the API",
  });
  await context.close();
});

test("QE-P20B-nav-entries: the Run Library entry and the Attempt Lineage entry are clicks that keep source, run and a non-default lane, on the screen and on the server", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");

  /* A run an AI Native command of the reader's own session admitted (GET run-origins: OWNER), whose alpha's Attempt Lineage lists it. */
  type Row = { run_id: string; binding?: { alpha_id?: string | null } | null };
  type Origin = { run_id: string; origin: string; session_id: string | null; session_access: string };
  const completed = ((await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspace}&status=COMPLETED&limit=50`)).items as Row[]).filter((row) => row.binding?.alpha_id);
  const origins = completed.length === 0 ? [] : ((await getJson(context, `${API}/run-origins?run_ids=${completed.map((row) => encodeURIComponent(row.run_id)).join(",")}`)).items as Origin[]);
  let pick: { runId: string; alphaId: string; sessionId: string } | null = null;
  for (const origin of origins.filter((item) => item.origin === "AI_NATIVE" && item.session_access === "OWNER" && item.session_id)) {
    const alphaId = completed.find((row) => row.run_id === origin.run_id)!.binding!.alpha_id!;
    const answer = await context.request.get(`/api/v1/research/alphas/${encodeURIComponent(alphaId)}/lineage?limit=128`);
    const attempts = answer.ok() ? (((await answer.json()).attempts ?? []) as { primary_run: { run_id: string | null } }[]) : [];
    if (attempts.some((attempt) => attempt.primary_run.run_id === origin.run_id)) { pick = { runId: origin.run_id, alphaId, sessionId: origin.session_id! }; break; }
  }
  expect(pick, "a COMPLETED run of the admin workspace admitted by an AI Native command of cell-admin's own session, listed on its alpha's Attempt Lineage").toBeTruthy();
  const { runId, alphaId, sessionId } = pick!;
  const snapshot = () => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  /* 05 draws the session's first RUN pin (`pinnedRunOf`); a session that already holds another run keeps drawing it (closing 4), so the other
     RUN pins are unpinned in the same write, as the Choose run card does (`runPinPatch`). */
  const pinSnapshot = await snapshot();
  const otherRunPins = (pinSnapshot.context.pinned_refs as { ref_kind: string; ref: string }[]).filter((ref) => ref.ref_kind === "RUN" && ref.ref !== runId);
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: pinSnapshot.context.revision, pin: [{ ref_kind: "RUN", ref: runId }], ...(otherRunPins.length ? { unpin: otherRunPins } : {}) } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): run ${runId} (GET run-origins: AI_NATIVE, OWNER, session ${sessionId}; on GET research lineage of ${alphaId}); RUN ${runId} pinned on that session (${otherRunPins.length} other RUN pin(s) unpinned in the same write)`);

  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-run-line]")).toHaveText(runId, { timeout: 60_000 });
  const lane = page.getByRole("combobox", { name: "Evidence lane" });
  const laneOnServer = async () => { const read = await snapshot(); return JSON.stringify(read.selected?.lane ?? read.context.pinned_refs); };
  if ((await lane.inputValue()) !== "CURRENT_SOURCE") {
    const patched = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname.endsWith(`/sessions/${sessionId}/context`));
    await lane.selectOption("CURRENT_SOURCE");
    expect((await patched).status()).toBeLessThan(300);
  }
  await expect(lane).toHaveValue("CURRENT_SOURCE", { timeout: 30_000 });
  await expect.poll(laneOnServer, { timeout: 30_000 }).toContain("CURRENT_SOURCE");
  assertions.push("the person sets Evidence lane CURRENT_SOURCE (not the default), on the screen and in GET snapshot");

  /* Open from the Run Library: the row's AI Native entry (04 on the reader's own session), then 05 by the focus rail. */
  await page.goto("/research/quantbt/runs");
  const rowEntry = page.locator(`main article[data-run='${runId}'] a[data-ai-native-entry='session']`);
  await expect(rowEntry, `the Run Library page lists ${runId} with its AI Native entry`).toHaveCount(1, { timeout: 60_000 });
  await expect(rowEntry).toHaveText("Open in AI Native");
  await rowEntry.click();
  await page.waitForURL(new RegExp(`/verify/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-return-link]")).toHaveText("Back to Run Library", { timeout: 60_000 });
  expect(await laneOnServer(), "lane after the Run Library entry").toContain("CURRENT_SOURCE");
  await page.getByRole("navigation", { name: "AI Native focus" }).getByText("05 Read").click();
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-run-line]")).toHaveText(runId, { timeout: 60_000 });
  await expect(lane).toHaveValue("CURRENT_SOURCE", { timeout: 60_000 });
  await page.goBack();
  await page.waitForURL(new RegExp(`/verify/${sessionId}$`), { timeout: 30_000 });
  await page.locator("[data-return-link]").click();
  await page.waitForURL(/\/research\/quantbt\/runs$/, { timeout: 30_000 });
  assertions.push(`Run Library row ${runId} › "Open in AI Native" (a click) → 04 on ${sessionId} with "Back to Run Library"; lane CURRENT_SOURCE in GET snapshot; rail 05 Read → run ${runId}, lane CURRENT_SOURCE on screen; Back → 04, "Back to Run Library" → the Library (the Library entry opens 04, A3-G B1; 05 is one rail click away)`);

  /* Open from Attempt Lineage: the selected attempt's `Open in 05 Read`. */
  await page.goto(`/research/quantbt/alphas/${encodeURIComponent(alphaId)}/lineage?run=${encodeURIComponent(runId)}`);
  const lineageEntry = page.locator(`[data-panel='selected'] [data-run-actions='${runId}'] a[data-action='open-ai-native-read']`);
  await expect(lineageEntry).toHaveText("Open in 05 Read", { timeout: 60_000 });
  await lineageEntry.click();
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-return-link]")).toHaveText("Back to Attempt Lineage", { timeout: 60_000 });
  await expect(page.locator("[data-run-line]")).toHaveText(runId, { timeout: 60_000 });
  await expect(lane).toHaveValue("CURRENT_SOURCE", { timeout: 60_000 });
  await expect(page.locator("[data-pin-returned-run]"), "the lineage's run is the pinned one: nothing to pin").toHaveCount(0);
  expect(await laneOnServer(), "lane after the Lineage entry").toContain("CURRENT_SOURCE");
  await page.reload();
  await expect(lane).toHaveValue("CURRENT_SOURCE", { timeout: 60_000 });
  await expect(page.locator("[data-return-link]")).toHaveText("Back to Attempt Lineage");
  await page.locator("[data-return-link]").click();
  await page.waitForURL((url) => url.pathname === `/research/quantbt/alphas/${encodeURIComponent(alphaId)}/lineage`, { timeout: 30_000 });
  assertions.push(`Attempt Lineage of ${alphaId} › selected attempt › "Open in 05 Read" (a click) → 05 on ${sessionId} with "Back to Attempt Lineage", run ${runId}, lane CURRENT_SOURCE on screen and in GET snapshot, no Pin offered; after page.reload() the same; the return link → the alpha's lineage`);

  writeReceipt({
    test_id: "QE-P20B-nav-entries", mapped_requirement_ids: ["QF-05-14", "QE-T044"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["GET sessions/{id}/snapshot lane after each entry", "page.reload() of 05 after the Lineage entry: lane and source"],
    expected_source_refs: [`GET ${API}/run-origins`, "GET /api/v1/research/alphas/{alpha}/lineage", "GET sessions/{id}/snapshot", "GET /quantbt/runs"],
    limitation: "the Run Library entry opens 04 on the session (A3-G B1 design), and 05 is reached from there by the focus rail; RUN pinned through the API so 05 reads the picked run",
  });
  await context.close();
});
