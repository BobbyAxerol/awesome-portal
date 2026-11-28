/**
 * QuantBT → AI Native, the direction S12-P28 left to the browser's Back (S12-P29, R1–R5 of `S12_P28.md` §7, DX-416). Lane BROWSER_QUANTBT_REAL. Nothing is stubbed.
 *
 * Each link is clicked as a person, on the real screen that holds the object; the landing is read against the server, and Back returns. A link creates, pins and reads nothing: until the
 * person's first Send no step writes to /ai-native/, and QE-P29-discuss-run proves the session list did not move.
 *
 * What each link lands on (`EntryResolver`, `resolveEntry`):
 *  - Hub `Discuss this run` and the legacy subnav `AI Native`: 01 cold with the run pending, the state 00 `Discuss a run` hands it (QE-J08); the first Send pins it on the server.
 *  - Lineage `Next version` and Alpha Import `next version →`: 06 cold, `Pick a parent` with the alpha selected. The entry's `ref` is a session id and these screens hold an alpha, so it travels as
 *    the entry's `alpha` and is read against the server's sources: its versions lead the picker, marked, and nothing is created until the person picks one.
 *  - Compare `05 Read Results →`: 05 cold, evidence UNBOUND, the alpha named and not pinned, Choose run listing that alpha's runs as the server's filter does. The pair is not carried; `Back to
 *    Compare` returns to the alpha's Compare and browser Back to the exact address.
 *  - An alpha the server does not list reads its typed absence on both, never a blank.
 *
 * The way back on the Hub (R1) lives in history state: a reload keeps it, a cold URL has none.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const LEGACY_SOURCE = "LEGACY_1_0_8_METADATA";
const REQUIREMENTS = ["OWNER-S12-P29-REVERSE-LINKS", "BR-09", "BR-86"];
const NOT_FOUND = "[data-run-not-found], [data-research-not-found]";

test.setTimeout(15 * 60_000);

type Row = { run_id: string; status: string; source_kind?: string; binding?: { alpha_id?: string | null; alpha_version_id?: string | null } | null };
type Registered = { alpha_id?: string | null; alpha_version_id?: string | null; version_label?: string | null };

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

const returnLink = (page: Page) => page.locator("[data-return-link]");
const writes = (network: ReturnType<typeof observe>, from: number) => network.entries.slice(from).filter((entry) => entry.method !== "GET" && entry.path.includes("/ai-native/")).map((entry) => `${entry.method} ${entry.path}`);

async function atHub(page: Page, runId: string) {
  await page.waitForURL((url) => url.pathname === `/research/quantbt/runs/${runId}/evidence`, { timeout: 60_000 });
  await expect(page.locator(`[data-screen='evidence-flow'][data-run='${runId}']:not([data-run-not-found])`)).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(`[data-run-header='${runId}'] [data-run-id]`)).toBeVisible({ timeout: 60_000 });
  /* The Hub writes its own hash a moment after it opens; Back before that carries the hash onto the next route (DEFECTS.md D5, as QE-P19D-read-nav). */
  await page.waitForURL((url) => url.hash.startsWith("#stage="), { timeout: 30_000 });
}

async function at01Pending(page: Page, runId: string) {
  await page.waitForURL((url) => url.pathname === `${ROOT}/start`, { timeout: 60_000 });
  await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-discuss-run-pending]")).toContainText(runId, { timeout: 30_000 });
}

async function send(page: Page, text: string) {
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
}

/** An imported alpha's completed run, as QE-J08 finds one. */
async function aRun(context: BrowserContext): Promise<{ runId: string; alphaId: string }> {
  let run: Row | undefined;
  let cursor: string | null = null;
  /* Later specs push the journeys' runs off the first page. */
  for (let page = 0; page < 6 && !run; page += 1) {
    const listed: { items: Row[]; page?: { next_cursor?: string | null } } = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    run = listed.items.find((item) => item.binding?.alpha_id?.startsWith("qe-j0") && item.binding.alpha_version_id);
    cursor = listed.page?.next_cursor ?? null;
    if (!cursor) break;
  }
  expect(run, "an imported qe-j0* run with a registered version in the admin workspace").toBeTruthy();
  return { runId: run!.run_id, alphaId: run!.binding!.alpha_id! };
}

/** A version of an alpha with a completed run, so 06's rows and 05's run list have a real object to be compared with. No fallback: an alpha with no run would compare [] with []. */
async function aSource(context: BrowserContext): Promise<{ alphaId: string; versionId: string; label: string }> {
  const sources = await getJson<{ registered: { availability: string; entries: Registered[] } }>(context, `${API}/authoring/sources`);
  expect(sources.registered.availability).toBe("AVAILABLE");
  const listed = await getJson<{ items: Row[] }>(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=50`);
  const ran = new Set(listed.items.map((item) => item.binding?.alpha_id));
  const imported = sources.registered.entries.filter((item) => item.alpha_id && item.alpha_version_id);
  const entry = imported.find((item) => ran.has(item.alpha_id));
  expect(entry, "a registered version of an alpha with a completed run, on the first page of authoring/sources").toBeTruthy();
  return { alphaId: entry!.alpha_id!, versionId: entry!.alpha_version_id!, label: entry!.version_label ?? "" };
}

test("QE-P29-hub-return: a click from 05 reaches the Hub with its way back; it survives a stage change, a picked fold and a reload, returns to the same session, and a cold URL draws none", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const { runId } = await aRun(context);

  await page.goto(`${ROOT}/start`);
  await send(page, `QE-P29 ${NONCE}: the way back from the Hub.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: { Origin: ORIGIN, "x-portal-csrf": await csrf(context) }, data: { expected_revision: snapshot.context.revision, pin: [{ ref_kind: "RUN", ref: runId }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): session ${sessionId}, RUN ${runId} pinned`);

  const on05 = async () => {
    await page.waitForURL((url) => url.pathname === `${ROOT}/read-results/${sessionId}`, { timeout: 60_000 });
    await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
    await expect(page.locator("[data-run-line]")).toHaveText(runId, { timeout: 60_000 });
  };
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await on05();
  await page.getByRole("button", { name: "Open in Evidence Hub" }).or(page.getByRole("link", { name: "Open in Evidence Hub" })).first().click();
  await atHub(page, runId);
  await expect(returnLink(page)).toContainText("Back to 05 Read");
  assertions.push(`05 of ${sessionId} → Open in Evidence Hub → the Hub of ${runId}, return link "Back to 05 Read"`);

  await page.locator("#ef-tab-claim").click();
  await page.waitForURL((url) => url.hash.includes("stage=claim"), { timeout: 30_000 });
  await expect(returnLink(page)).toContainText("Back to 05 Read");
  await page.reload();
  await atHub(page, runId);
  await expect(returnLink(page)).toContainText("Back to 05 Read");
  assertions.push("a stage change writes the hash through the cursor; the link stays; after page.reload() it is drawn from the same history entry");

  await returnLink(page).click();
  await on05();
  assertions.push(`Back to 05 Read → 05 of ${sessionId} with run ${runId}`);
  await page.goBack();
  await atHub(page, runId);
  await expect(returnLink(page)).toContainText("Back to 05 Read");
  assertions.push("browser Back → the Hub, the link still drawn");

  await page.goto(`/research/quantbt/runs/${runId}/evidence`);
  await atHub(page, runId);
  await expect(returnLink(page)).toHaveCount(0);
  await expect(page.locator("main").locator(NOT_FOUND)).toHaveCount(0);
  assertions.push("the same Hub on a cold URL: no return link, no error");

  writeReceipt({
    test_id: "QE-P29-hub-return", mapped_requirement_ids: REQUIREMENTS, lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["page.reload() on the Hub: the return link is drawn from history state, which is what survives a reload; a cold URL has none"],
    expected_source_refs: ["GET /api/v1/quantbt/runs?status=COMPLETED (the run)", `GET ${API}/sessions/{id}/snapshot`, "data-run of the Hub"],
    limitation: "history state only: a copied URL or a new tab has no way back, by design. A picked fold's pushed entry is covered by the unit test, not here",
  });
  await context.close();
});

test("QE-P29-discuss-run: Discuss this run opens 01 with the run pending and creates nothing; Back to Evidence Hub and browser Back hold; the first Send pins the run on the server, as 00 Discuss a run does", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const { runId } = await aRun(context);

  await page.goto(`/research/quantbt/runs/${runId}/evidence`);
  await atHub(page, runId);
  const before = await getJson<{ items: { session_id: string }[] }>(context, `${API}/sessions?limit=50`);
  const start = network.entries.length;
  const discuss = page.getByRole("link", { name: "Discuss this run" });
  await expect(discuss).toBeVisible({ timeout: 60_000 });
  await discuss.click();
  await at01Pending(page, runId);
  await expect(returnLink(page)).toContainText("Back to Evidence Hub", { timeout: 60_000 });
  assertions.push(`the Hub of ${runId} → Discuss this run → 01 cold, the pending banner names ${runId}, return link "Back to Evidence Hub"`);

  await returnLink(page).click();
  await atHub(page, runId);
  await page.goBack();
  await at01Pending(page, runId);
  assertions.push("Back to Evidence Hub → the same run's Hub; browser Back → 01, the run still pending");

  expect(writes(network, start)).toEqual([]);
  const after = await getJson<{ items: { session_id: string }[] }>(context, `${API}/sessions?limit=50`);
  expect(after.items.map((item) => item.session_id)).toEqual(before.items.map((item) => item.session_id));
  assertions.push(`no write to /ai-native/ on any of these steps; GET sessions unchanged (${after.items.length} rows)`);

  await send(page, `QE-P29 ${NONCE}: discuss this run.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  expect((snapshot.context.pinned_refs as { ref_kind: string; ref: string }[]).filter((ref) => ref.ref_kind === "RUN").map((ref) => ref.ref)).toEqual([runId]);
  assertions.push(`first Send created ${sessionId} with RUN ${runId} pinned by the server (initial_context)`);
  await expect(returnLink(page)).toContainText("Back to Evidence Hub", { timeout: 60_000 });
  await returnLink(page).click();
  await atHub(page, runId);
  assertions.push(`the session keeps "Back to Evidence Hub" after the first Send; the link → the Hub of ${runId}`);

  writeReceipt({
    test_id: "QE-P29-discuss-run", mapped_requirement_ids: REQUIREMENTS, lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: [`GET ${API}/sessions/{id}/snapshot: pinned_refs after the first Send`],
    expected_source_refs: ["GET /api/v1/quantbt/runs?status=COMPLETED (the run)", `GET ${API}/sessions`, `GET ${API}/sessions/{id}/snapshot`],
  });
  await context.close();
});

test("QE-P29-alpha-links: Lineage and Alpha Import open 06 cold with the alpha's version among the server's sources, Compare opens 05 cold; each return link reaches the same alpha and Back holds; nothing is written", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const { alphaId, versionId, label } = await aSource(context);
  const sources = (await getJson<{ registered: { entries: Registered[] } }>(context, `${API}/authoring/sources?alpha_id=${encodeURIComponent(alphaId)}`)).registered.entries;
  const lineage = `/research/quantbt/alphas/${alphaId}/lineage`;
  const start = network.entries.length;

  const at06 = async () => {
    await page.waitForURL((url) => url.pathname === `${ROOT}/next`, { timeout: 60_000 });
    await expect(page.locator("[data-screen='06 Next Version']")).toBeVisible({ timeout: 60_000 });
    await expect(page.locator(`[data-next-picker] [data-pick-version='${versionId}'][data-pick-selected]`)).toContainText(alphaId, { timeout: 60_000 });
    await expect(page.locator(`[data-next-entry-alpha='${alphaId}']`)).toContainText("selected", { timeout: 60_000 });
    await expect(page.locator("[data-library-open]").first()).toContainText(alphaId, { timeout: 60_000 });
    const selected = await page.locator("[data-pick-selected]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-pick-version")));
    expect(selected.length, "at least the version found").toBeGreaterThan(0);
    expect(selected, "the selected rows are the server's versions of this alpha").toEqual(sources.map((row) => row.alpha_version_id));
  };
  const atLineage = async () => {
    await page.waitForURL((url) => url.pathname === lineage, { timeout: 60_000 });
    await expect(page.locator(`[data-screen='attempt-lineage'][data-alpha='${alphaId}']`)).toHaveAttribute("data-lineage-state", /^(available|partial|empty)$/, { timeout: 60_000 });
  };

  /* R3, Lineage. */
  await page.goto(lineage);
  await atLineage();
  await page.locator("a[data-action='next-version']").click();
  await at06();
  await expect(returnLink(page)).toContainText("Back to Attempt Lineage", { timeout: 60_000 });
  assertions.push(`Lineage of ${alphaId} → Next version → 06 cold, ${alphaId} selected in the header and on Pick a parent, its versions marked as GET authoring/sources?alpha_id= lists them, ${versionId} (${label}) among them; return link "Back to Attempt Lineage"`);
  await returnLink(page).click();
  await atLineage();
  await page.goBack();
  await at06();
  await page.goBack();
  await atLineage();
  assertions.push("Back to Attempt Lineage → the same alpha; browser Back → 06; Back → Lineage (the /enter hop is replaced)");

  /* R3, Alpha Import. */
  const importPath = `/research/quantbt/alpha-import?alpha=${encodeURIComponent(alphaId)}`;
  await page.goto(importPath);
  /* The registered versions are on the screen's third step; it opens on Source, also with `?alpha=`. */
  const atRegister = async () => {
    await page.locator("[data-step-marker='3']").click();
    await expect(page.locator(`[data-registry-entry='${versionId}']`)).toBeVisible({ timeout: 60_000 });
  };
  await atRegister();
  await page.locator(`[data-registry-entry='${versionId}'] a[data-action='registry-next-version']`).click();
  await at06();
  await expect(returnLink(page)).toContainText("Back to Alpha Import", { timeout: 60_000 });
  await returnLink(page).click();
  await page.waitForURL((url) => url.pathname === "/research/quantbt/alpha-import" && url.searchParams.get("alpha") === alphaId, { timeout: 60_000 });
  /* A3-G: the way back names the step the link left from (`#step=register`), so it lands on Register, not on Source. */
  await page.waitForURL((url) => url.hash === "#step=register", { timeout: 60_000 });
  await expect(page.locator("[data-step-marker='3']")).toHaveAttribute("aria-selected", "true", { timeout: 60_000 });
  await expect(page.locator(`[data-registry-entry='${versionId}']`)).toBeVisible({ timeout: 60_000 });
  assertions.push(`Alpha Import step Register, row ${versionId} → next version → 06 cold with the same alpha selected; "Back to Alpha Import" → the import of ${alphaId} on step Register (#step=register), the row drawn`);

  /* R4, Compare. */
  const compare = `/research/quantbt/alphas/${alphaId}/compare`;
  await page.goto(`${compare}?mode=attempts`);
  const atCompare = async () => {
    await page.waitForURL((url) => url.pathname === compare, { timeout: 60_000 });
    await expect(page.locator(`[data-screen='compare'][data-alpha='${alphaId}']`)).toHaveAttribute("aria-busy", "false", { timeout: 60_000 });
    await expect(page.locator("[data-panel='meta'] [data-alpha-id]")).toHaveText(alphaId, { timeout: 60_000 });
  };
  await atCompare();
  /* Read on both sides of the card's own read: a durable batch of this alpha can still be starting runs. */
  const alphaRunsNow = async () => (await getJson<{ items: Row[] }>(context, `/api/v1/quantbt/runs?alpha=${encodeURIComponent(alphaId)}&limit=50`)).items;
  const runsBefore = await alphaRunsNow();
  await page.locator("a[data-action='open-read-results']").click();
  await page.waitForURL((url) => url.pathname === `${ROOT}/read-results`, { timeout: 60_000 });
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("main")).toContainText("no session yet · evidence UNBOUND · nothing is created until you send", { timeout: 60_000 });
  await expect(returnLink(page)).toContainText("Back to Compare", { timeout: 60_000 });
  await expect(page.locator(`[data-run-scope='${alphaId}']`)).toHaveText(`alpha ${alphaId} · not pinned`, { timeout: 60_000 });
  await expect(page.locator(".an-identity-head")).toHaveText(`${alphaId} · not pinned`, { timeout: 60_000 });
  await expect(page.locator("[data-choose-run] [data-run-row]").first()).toBeVisible({ timeout: 60_000 });
  const drawn = await page.locator("[data-choose-run] [data-run-row]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-run-row")));
  const runsAfter = await alphaRunsNow();
  expect(runsAfter.length, "the alpha aSource picked has runs").toBeGreaterThan(0);
  expect(runsAfter.map((row) => row.binding?.alpha_id), "the server's filter").toEqual(runsAfter.map(() => alphaId));
  expect(drawn.length, "rows read from the page").toBeGreaterThan(0);
  expect([runsBefore, runsAfter].map((runs) => runs.slice(0, 20).map((row) => row.run_id)), "Choose run lists that alpha's runs, in the server's order").toContainEqual(drawn);
  assertions.push(`Compare of ${alphaId} → 05 Read Results → 05 cold, evidence UNBOUND, ${alphaId} named and not pinned, Choose run ${drawn.length} row(s) as GET runs?alpha= lists them; return link "Back to Compare"`);
  await page.goBack();
  await atCompare();
  expect(new URL(page.url()).searchParams.get("mode"), "browser Back keeps the exact address").toBe("attempts");
  await page.goForward();
  await expect(returnLink(page)).toContainText("Back to Compare", { timeout: 60_000 });
  await returnLink(page).click();
  await atCompare();
  assertions.push(`browser Back → Compare at the exact address; Forward, then the return link → the Compare of ${alphaId}`);

  /* An alpha the server does not list: the typed absence on both screens. The id has the shape of an alpha, so the run read answers an empty list, not a validation refusal. */
  const missing = `zz-no-such-alpha-${NONCE}`;
  await page.goto(`${ROOT}/enter?target=ai_native_next&alpha=${missing}`);
  await expect(page.locator(`[data-next-entry-alpha='${missing}']`)).toContainText("NOT_FOUND · no registered version of this alpha in workspace ", { timeout: 60_000 });
  await expect(page.locator("[data-pick-selected]")).toHaveCount(0);
  await page.goto(`${ROOT}/enter?target=ai_native_read&alpha=${missing}`);
  await expect(page.locator(`[data-run-scope='${missing}']`)).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-run-scope-empty]")).toContainText(`no run of ${missing} is listed`, { timeout: 60_000 });
  assertions.push(`an alpha nobody registered, ${missing}: 06 reads its typed absence, nothing selected; 05 reads "no run of … is listed"`);

  expect(writes(network, start)).toEqual([]);
  assertions.push("no step wrote to /ai-native/");

  writeReceipt({
    test_id: "QE-P29-alpha-links", mapped_requirement_ids: REQUIREMENTS, lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["each destination is a fresh read of the server's screen, not a state the link carried"],
    expected_source_refs: [`GET ${API}/authoring/sources?alpha_id= (the registered versions)`, "GET /api/v1/quantbt/runs?alpha= (the alpha's runs)", "data-alpha of Lineage and Compare", "the Compare meta line"],
    limitation: "06 and 05 open cold: the entry's `ref` is a session id and these screens hold an alpha. The alpha is a selection, not a bind: on 06 the picker marks it and a click creates the draft; on 05 it scopes Choose run and stays unpinned, and the first Send does not carry it. `Back to Compare` drops a pair; browser Back keeps it. `Back to Alpha Import` lands on step Register through `#step=register` (A3-G); browser Back keeps whatever step the screen's own state had. The workspace scope of a `?workspace_id=` address is not carried",
  });
  await context.close();
});

test("QE-P29-legacy-tab: the legacy subnav's AI Native tab carries the run to 01 and returns to its overview", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  let legacy: Row | null = null;
  let cursor: string | null = null;
  for (let round = 0; round < 40 && legacy === null; round += 1) {
    const listed: { items: Row[]; page?: { next_cursor?: string | null } } = await getJson(context, `/api/v1/quantbt/runs?limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    legacy = listed.items.find((row) => row.source_kind === LEGACY_SOURCE && row.status === "COMPLETED") ?? null;
    cursor = listed.page?.next_cursor ?? null;
    if (!cursor) break;
  }

  if (legacy !== null) {
    const runId = legacy.run_id;
    const overview = `/research/quantbt/runs/${encodeURIComponent(runId)}/overview`;
    await page.goto(overview);
    const tab = page.getByRole("navigation", { name: "QuantBT Backtest" }).getByRole("link", { name: "AI Native" });
    await expect(tab).toBeVisible({ timeout: 60_000 });
    const start = network.entries.length;
    await tab.click();
    await at01Pending(page, runId);
    await expect(returnLink(page)).toContainText("Back to Run Overview", { timeout: 60_000 });
    await returnLink(page).click();
    await page.waitForURL((url) => url.pathname === overview, { timeout: 60_000 });
    await expect(page.getByRole("navigation", { name: "QuantBT Backtest" })).toBeVisible({ timeout: 60_000 });
    await page.goBack();
    await at01Pending(page, runId);
    expect(writes(network, start)).toEqual([]);
    assertions.push(`the overview of ${runId} → AI Native → 01 with the run pending; "Back to Run Overview" → the same run; browser Back → 01; no write to /ai-native/`);
  } else {
    assertions.push(`NOT_RUN: no COMPLETED ${LEGACY_SOURCE} row in this actor's Run Library`);
  }

  writeReceipt({
    test_id: "QE-P29-legacy-tab", mapped_requirement_ids: REQUIREMENTS, lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length > 0 ? "FAIL" : legacy !== null ? "PASS" : "BLOCKED",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: legacy ? [legacy.run_id] : [],
    persistence_assertion_refs: [],
    expected_source_refs: ["GET /api/v1/quantbt/runs (source_kind)"],
    blocked_by: legacy ? null : "cell data · no LEGACY_1_0_8_METADATA row in this actor's Run Library, so the legacy workspace and its subnav are not reachable on the cell (as run_overview_legacy in QE-P28-new-links)",
  });
  await context.close();
});
