/**
 * AI Native Loop beside QuantBT Backtest (S12-P28, the owner's decision). Lanes BROWSER_DOMAIN_REAL and, for the links on a real run, BROWSER_QUANTBT_REAL. Nothing is stubbed: the sidebar, the palette and the breadcrumb
 * are drawn from the cell's real GET /api/v1/portal/registry.
 *
 * The change: registry feature `AI_NATIVE_LOOP`, in the `research` group directly below QuantBT Backtest, at the unchanged route, mounted by PortalRoutes. Alpha Pool, Alpha Mining and Strategy Composer leave the sidebar and
 * the palette; their routes and registry rows stay, each a brief.
 *
 * How the shell reads here: "current" is `aria-current='page'` plus the active class of the rail entry, which the shell sets apart; the list compared is exact, so a second current entry fails. A FeaturePreview is recognized by
 * its own callout and its `Copy <feature id>` button.
 *
 * The way back from QuantBT to AI Native on a real run: since S12-P29 the Evidence Hub has `Discuss this run`, which opens 01 with the run pending (QE-P29-reverse-links), and QuantBT's own `AI Native` tab (QuantBTSubnav) still
 * lives only in the legacy run workspace, which a Research run never opens (QuantBTModule: "a P11 run id is not a legacy run"). No Research link names a session, so the way back to this run's session is the browser's Back, and the
 * rail: AI Native Loop → 00 → Resume → the session that holds the run. The `/enter` link with a session is loaded with page.goto, as in QE-P20B-nav-lane, and its return link is the click.
 *
 * QE-P28-new-links clicks the cross links added with the split, on one real session and run. A QuantBT screen answers a missing object with the same `data-screen` and `data-run` plus `data-run-not-found`, so a marker alone proves
 * nothing: each destination is read by its own marker with the object id, by `noFailure`, and by its content. Not clicked: `data-baseline-run`, drawn only by a probe with a candidate and a baseline run.
 *
 * Setup through the API (not under test): the RUN, ALPHA and DRAFT pins.
 */
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt, type Actor } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const QUANTBT = "QuantBT Backtest";
const QUANTBT_ROUTE = "/research/quantbt";
const LOOP = "AI Native Loop";
const REMOVED = [
  { id: "ALPHA_POOL", label: "Alpha Pool", route: "/research/alphas" },
  { id: "ALPHA_MINING", label: "Alpha Mining", route: "/research/mining" },
  { id: "STRATEGY_COMPOSER", label: "Strategy Composer", route: "/research/composer" },
] as const;
const BRIEF_WORDS = "part of the approved Portal direction";
const NOT_FOUND_WORDS = "No feature in the current registry claims this route.";
const RUN_MISSING_WORDS = "No run carries this id";
const LEGACY_SOURCE = "LEGACY_1_0_8_METADATA";
const REQUIREMENT = "OWNER-S12-P28-NAV-SPLIT";

test.setTimeout(10 * 60_000);

type Ref = { ref_kind: string; ref: string };
type Feature = { id: string; group: string; label: string; canonical_route: string; legacy_routes: string[]; navigation: { order: number; show_in_sidebar: boolean; show_in_command_palette: boolean } };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

const rail = (page: Page) => page.getByRole("navigation", { name: "Primary navigation" });
const researchGroup = (page: Page) => rail(page).locator(".portal-navgroup").filter({ has: page.locator(".portal-navgroup-label", { hasText: /^Research$/ }) });
/* The rail's label span: the link's accessible name also carries the maturity word ("AI Native Loop, prototype"). */
const entry = (page: Page, label: string) => rail(page).locator("a.portal-navitem").filter({ has: page.locator(".portal-navitem-label", { hasText: new RegExp(`^${label}$`) }) });
const currentEntries = (page: Page) => rail(page).locator("a[aria-current='page'] .portal-navitem-label");
const crumbs = (page: Page) => page.getByRole("navigation", { name: "Breadcrumb" }).locator(".portal-crumb > :not([aria-hidden='true'])");
const preview = (page: Page) => page.locator("main .portal-callout", { hasText: BRIEF_WORDS });
const screen = (page: Page, name: string) => page.locator(`[data-screen='${name}']`);
const steps = (page: Page) => page.getByRole("navigation", { name: "AI Native focus" });

/** Exactly one current entry, the named one, for assistive technology and to the eye. */
async function currentIs(page: Page, label: string) {
  await expect(currentEntries(page)).toHaveText([label]);
  await expect(rail(page).locator("a.portal-navitem-active .portal-navitem-label")).toHaveText([label]);
}

/** One of the AI Native screens, real, under its own sidebar entry and breadcrumb. */
async function onLoop(page: Page, name: string) {
  await expect(screen(page, name)).toBeVisible({ timeout: 60_000 });
  await currentIs(page, LOOP);
  await expect(crumbs(page)).toHaveText(["Research", LOOP]);
  await expect(preview(page)).toHaveCount(0);
  await expect(page.locator("main").getByRole("button", { name: "Copy AI_NATIVE_LOOP" })).toHaveCount(0);
}

/** What a QuantBT destination draws when its object is missing or its read failed. A section's typed `empty` or `unavailable` is not refused: a real run may publish that. */
async function noFailure(page: Page) {
  await expect(page.locator("main").locator("[data-run-not-found], [data-atlas-not-found], [data-research-not-found], [data-unknown-attempt], [data-unknown-run]")).toHaveCount(0);
  await expect(page.locator("main").locator("[data-state='failed'], [data-state='denied']")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText(NOT_FOUND_WORDS);
  await expect(page.locator("main")).not.toContainText(RUN_MISSING_WORDS);
}

async function send(page: Page, text: string) {
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
}

/** A real session from the person's first Send on 01. */
async function openSession(page: Page, context: BrowserContext, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await send(page, text);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  return sessionId;
}

/** The same read the shell's fetch makes: from the page, with the page's session. */
const browserRead = (page: Page, path: string) => page.evaluate(async (url) => {
  const response = await fetch(url);
  return { status: response.status, body: await response.json() };
}, path);

for (const { actor, role, suffix } of [{ actor: "cell-admin", role: "ADMIN", suffix: "admin" }, { actor: "cell-researcher", role: "USER", suffix: "user" }] as { actor: Actor; role: string; suffix: string }[]) {
  test(`QE-P28-entries-${suffix}: as ${actor} the Research group lists ${QUANTBT} then ${LOOP}, in DOM order and adjacent; the three removed labels are in neither the sidebar nor the command palette, where ${LOOP} is`, async ({ browser }) => {
    const context = await signedIn(browser, actor);
    const page = await context.newPage();
    const network = observe(page);
    const assertions: string[] = [];

    await page.goto("/research/quantbt/runs");
    const drawn = researchGroup(page).locator(".portal-navitem-label");
    const readSidebar = async () => {
      await expect(drawn).toHaveText([QUANTBT, LOOP]);
      await expect(researchGroup(page).locator("a.portal-navitem").nth(0)).toHaveAttribute("href", QUANTBT_ROUTE);
      await expect(researchGroup(page).locator("a.portal-navitem").nth(1)).toHaveAttribute("href", ROOT);
      for (const item of REMOVED) {
        await expect(rail(page).locator(".portal-navitem-label", { hasText: item.label }), `${item.label} in the sidebar`).toHaveCount(0);
        await expect(rail(page).locator(`a[href='${item.route}']`), `${item.route} in the sidebar`).toHaveCount(0);
      }
    };
    await readSidebar();
    /* Their absence means nothing if planned modules are hidden: these three were COMMISSIONED rows, so the preference is on and another COMMISSIONED row is drawn. */
    await expect(page.getByRole("checkbox", { name: "Planned modules" })).toBeChecked();
    await expect(rail(page).locator("a[data-maturity='COMMISSIONED']").first()).toBeVisible();
    assertions.push(`Research group, DOM order, exactly: ${(await drawn.allTextContents()).join(" · ")}; hrefs ${QUANTBT_ROUTE}, ${ROOT}; ${REMOVED.map((item) => item.label).join(", ")} and their routes absent from the whole sidebar while Planned modules is checked and ${await rail(page).locator("a[data-maturity='COMMISSIONED']").count()} COMMISSIONED rows are drawn`);

    /* The palette, by the top bar's control. */
    const opener = page.locator("header.portal-topbar").getByRole("button", { name: /^Search/ });
    const palette = page.getByRole("dialog", { name: "Command palette" });
    const row = (label: string) => palette.getByRole("option").filter({ has: page.locator(".portal-palette-label", { hasText: new RegExp(`^${label}$`) }) });
    const routeRow = (route: string) => palette.locator(".portal-palette-route", { hasText: new RegExp(`^${route}$`) });
    await opener.click();
    await expect(palette).toBeVisible();
    await expect(row(LOOP)).toHaveCount(1);
    await expect(row(LOOP).locator(".portal-palette-route")).toHaveText(ROOT);
    await expect(row(QUANTBT)).toHaveCount(1);
    for (const item of REMOVED) {
      await expect(row(item.label), `${item.label} listed`).toHaveCount(0);
      await expect(routeRow(item.route), `${item.route} listed`).toHaveCount(0);
    }
    const search = palette.getByRole("textbox", { name: "Search features and screens" });
    await search.fill(LOOP);
    await expect(row(LOOP), "the search box finds a feature, so a miss below is a miss").toHaveCount(1);
    for (const item of REMOVED) {
      await search.fill(item.label);
      await expect(search).toHaveValue(item.label);
      await expect(row(item.label), `${item.label} searched`).toHaveCount(0);
      await expect(routeRow(item.route), `${item.route} searched`).toHaveCount(0);
    }
    assertions.push(`the top bar's Search opens the palette: ${LOOP} → ${ROOT} and ${QUANTBT} listed; none of the three listed, nor found by searching its label, while searching ${LOOP} finds it`);
    await search.press("Escape");
    await expect(palette).toHaveCount(0);

    /* The entry opens the real screen. */
    await opener.click();
    await row(LOOP).click();
    await page.waitForURL(new RegExp(`${ROOT}$`), { timeout: 30_000 });
    await onLoop(page, "00 Loop Map");
    assertions.push(`the palette row opens ${ROOT}: 00 Loop Map, ${LOOP} current`);

    await page.reload();
    await expect(screen(page, "00 Loop Map")).toBeVisible({ timeout: 60_000 });
    await readSidebar();
    assertions.push("after page.reload() the sidebar reads the same");

    writeReceipt({
      test_id: `QE-P28-entries-${suffix}`, mapped_requirement_ids: [REQUIREMENT], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
      actors: [actor], actor_roles: [role], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
      persistence_assertion_refs: ["after page.reload() the sidebar is drawn again from the server's registry, the same"],
      expected_source_refs: ["the owner's decision (S12-P28)", "GET /api/v1/portal/registry through the shell", "QE-P28-registry-links for the row itself"],
    });
    await context.close();
  });
}

test(`QE-P28-direct-routes: ${ROOT}/start and a session-bound route, opened directly: ${LOOP} current, QuantBT Backtest not, breadcrumb Research / ${LOOP}, the real 01, no FeaturePreview; a reload keeps all of it`, async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/start`);
  await onLoop(page, "01 Start Research");
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.reload();
  await onLoop(page, "01 Start Research");
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  assertions.push(`${ROOT}/start: 01 Start Research with its working composer, ${LOOP} the only current entry, breadcrumb Research / ${LOOP}, no brief; the same after page.reload()`);

  const said = `QE-P28 ${NONCE}: a session-bound route.`;
  const sessionId = await openSession(page, context, said);
  await page.goto(`${ROOT}/s/${sessionId}`);
  await onLoop(page, "01 Start Research");
  await expect(page.locator("main")).toContainText(said, { timeout: 60_000 });
  await page.reload();
  await onLoop(page, "01 Start Research");
  await expect(page.locator("main")).toContainText(said, { timeout: 60_000 });
  expect(new URL(page.url()).pathname).toBe(`${ROOT}/s/${sessionId}`);
  assertions.push(`${ROOT}/s/${sessionId} loaded directly: 01 with this session's conversation, ${LOOP} the only current entry, breadcrumb Research / ${LOOP}, no brief; the same after page.reload()`);

  writeReceipt({
    test_id: "QE-P28-direct-routes", mapped_requirement_ids: [REQUIREMENT], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload() on both routes: entry, breadcrumb and screen again; the session's message read back from the server"],
    expected_source_refs: ["the owner's decision (S12-P28)", "breadcrumb and sidebar drawn from GET /api/v1/portal/registry"],
  });
  await context.close();
});

test(`QE-P28-quantbt-current: /research/quantbt/runs reads ${QUANTBT} current and ${LOOP} not, with its own breadcrumb, also after a reload`, async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const read = async () => {
    await expect(screen(page, "run-library")).toBeVisible({ timeout: 60_000 });
    await currentIs(page, QUANTBT);
    await expect(crumbs(page)).toHaveText(["Research", QUANTBT]);
  };
  await page.goto("/research/quantbt/runs");
  await read();
  await page.reload();
  await read();
  assertions.push(`/research/quantbt/runs: Run Library, ${QUANTBT} the only current entry, breadcrumb Research / ${QUANTBT}; the same after page.reload()`);

  writeReceipt({
    test_id: "QE-P28-quantbt-current", mapped_requirement_ids: [REQUIREMENT], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload(): the same entry and breadcrumb"],
    expected_source_refs: ["the owner's decision (S12-P28)", "breadcrumb and sidebar drawn from GET /api/v1/portal/registry"],
  });
  await context.close();
});

test(`QE-P28-sidebar-switch: a sidebar click from ${QUANTBT} to ${LOOP} and back stays in the page, draws each real screen, and raises no page error and no failed request`, async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const pageErrors: string[] = [];
  const failedRequests: string[] = [];
  let documents = 0;
  page.on("pageerror", (error) => pageErrors.push(error.message.slice(0, 200)));
  /* ERR_ABORTED is a screen cancelling its own reads as it unmounts: the switch itself causes it. Any other failure is a request that did not arrive. */
  page.on("requestfailed", (request) => {
    const failure = request.failure()?.errorText ?? "failed";
    if (failure !== "net::ERR_ABORTED") failedRequests.push(`${request.method()} ${new URL(request.url()).pathname} ${failure}`);
  });
  page.on("request", (request) => { if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents += 1; });

  await page.goto("/research/quantbt/runs");
  await expect(screen(page, "run-library")).toBeVisible({ timeout: 60_000 });
  const loaded = documents;
  expect(loaded, "the first load is seen, so a reload below would be").toBe(1);

  await entry(page, LOOP).click();
  await page.waitForURL(new RegExp(`${ROOT}$`), { timeout: 30_000 });
  await onLoop(page, "00 Loop Map");
  assertions.push(`rail ${LOOP} from the Run Library → ${ROOT}: the real 00 Loop Map, ${LOOP} current, no brief`);

  await entry(page, QUANTBT).click();
  await page.waitForURL(new RegExp(`${QUANTBT_ROUTE}$`), { timeout: 30_000 });
  await expect(screen(page, "journey-map")).toBeVisible({ timeout: 60_000 });
  await currentIs(page, QUANTBT);
  await expect(crumbs(page)).toHaveText(["Research", QUANTBT]);
  await expect(page.locator(".an-root")).toHaveCount(0);
  assertions.push(`rail ${QUANTBT} → ${QUANTBT_ROUTE}: Journey Map, ${QUANTBT} current, AI Native unmounted`);

  await entry(page, LOOP).click();
  await page.waitForURL(new RegExp(`${ROOT}$`), { timeout: 30_000 });
  await onLoop(page, "00 Loop Map");

  expect(documents, "client-side switches: no document was loaded again").toBe(loaded);
  expect(pageErrors).toEqual([]);
  expect(failedRequests).toEqual([]);
  expect(network.entries.filter((item) => item.status >= 500).map((item) => `${item.method} ${item.path} ${item.status}`)).toEqual([]);
  const refused = network.entries.filter((item) => item.status >= 400).map((item) => `${item.method} ${item.path} ${item.status}`);
  assertions.push(`${documents} document load in the whole trip, 0 pageerror, 0 failed request other than a screen's own abort, 0 HTTP 5xx in ${network.entries.length} /api responses; HTTP 4xx seen: ${refused.join(", ") || "none"}`);

  await page.reload();
  await onLoop(page, "00 Loop Map");

  writeReceipt({
    test_id: "QE-P28-sidebar-switch", mapped_requirement_ids: [REQUIREMENT], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload() at the end of the trip: 00 Loop Map under its own entry and breadcrumb"],
    expected_source_refs: ["the owner's decision (S12-P28)", "the page's own pageerror and requestfailed events, as QE-P14-research-smoke and observe() in cell.ts"],
    limitation: "HTTP 4xx responses are listed, not refused: a 4xx may be a screen's typed answer",
  });
  await context.close();
});

test("QE-P28-run-links: 05 holding a real run opens that run on the QuantBT screen, and the run's way back reaches the same session and run, each side under its own sidebar entry", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");

  type Row = { run_id: string; binding?: { alpha_id?: string | null } | null };
  const completed = (await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspace}&status=COMPLETED&limit=50`)).items as Row[];
  const run = completed.find((item) => /^qe-j(03|05|10)-/.test(item.binding?.alpha_id ?? "")) ?? completed.find((item) => item.binding?.alpha_id);
  expect(run, "a COMPLETED run with an alpha in the admin workspace").toBeTruthy();
  const runId = run!.run_id;
  const alphaId = run!.binding!.alpha_id!;

  const sessionId = await openSession(page, context, `QE-P28 ${NONCE}: a run on both sides.`);
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context.revision, pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alphaId }] as Ref[] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): session ${sessionId}, RUN ${runId} and ALPHA ${alphaId} pinned`);

  const onRunScreen = async (name: string) => {
    await expect(page.locator(`[data-screen='${name}'][data-run='${runId}']:not([data-run-not-found])`), `${name} of this run`).toBeVisible({ timeout: 60_000 });
    await expect(page.locator(".an-root")).toHaveCount(0);
    await currentIs(page, QUANTBT);
    await expect(crumbs(page).nth(1)).toHaveText(QUANTBT);
    await expect(page.getByRole("navigation", { name: "Breadcrumb" }).locator(`[title='${runId}']`), "the run crumb names this run").toHaveCount(1);
  };
  const on05 = async () => {
    await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
    await onLoop(page, "05 Read Results");
    await expect(page.locator("[data-run-line]")).toHaveText(runId, { timeout: 60_000 });
  };
  const openReplay = async () => {
    await page.locator("[data-replay='toolbar']").click();
    await page.waitForURL(new RegExp(`/research/quantbt/runs/${runId}/execute`), { timeout: 60_000 });
    await onRunScreen("execute-replay");
  };

  /* AI Native → QuantBT, and Back. */
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await on05();
  await openReplay();
  assertions.push(`05 reads run ${runId}; toolbar Replay → /research/quantbt/runs/${runId}/execute, Replay of data-run ${runId}, the run crumb titled with the id, ${QUANTBT} current, AI Native unmounted`);
  await page.goBack();
  await on05();
  assertions.push(`browser Back → 05 of ${sessionId}, ${LOOP} current, run ${runId} on the screen`);

  /* QuantBT → AI Native by the rail: the session that holds the run is one Resume away. */
  await openReplay();
  await entry(page, LOOP).click();
  await page.waitForURL(new RegExp(`${ROOT}$`), { timeout: 30_000 });
  await onLoop(page, "00 Loop Map");
  const resume = page.locator(`[data-resume] tr[data-session='${sessionId}'] [data-resume-view]`);
  await expect(resume).toBeVisible({ timeout: 60_000 });
  await resume.click();
  await page.waitForURL(new RegExp(`/s/${sessionId}$`), { timeout: 30_000 });
  await onLoop(page, "01 Start Research");
  await steps(page).getByRole("link", { name: "05 Read" }).click();
  await on05();
  assertions.push(`from the run's Replay: rail ${LOOP} → 00, Resume of ${sessionId} → 01, step 05 Read → run ${runId} on the screen`);

  /* The return link of an entry from Research, on the run's Evidence Hub: no Research control carries this link (BR-86), so it is loaded. */
  await page.goto(`${ROOT}/enter?target=ai_native_read&ref=${sessionId}&from=evidence_hub&from_ref=${runId}`);
  await on05();
  const back = page.locator("[data-return-link]");
  await expect(back).toContainText("Evidence Hub", { timeout: 60_000 });
  await back.click();
  await page.waitForURL(new RegExp(`/research/quantbt/runs/${runId}/evidence`), { timeout: 30_000 });
  await onRunScreen("evidence-flow");
  /* The Hub writes its own hash a moment after it opens; Back before that carries the hash onto 05 (DEFECTS.md D5, as QE-P19D-read-nav). */
  await page.waitForURL(/\/evidence#stage=/, { timeout: 30_000 });
  await page.goBack();
  await on05();
  await expect(back).toContainText("Evidence Hub", { timeout: 60_000 });
  assertions.push(`/enter?from=evidence_hub&from_ref=${runId} (loaded with page.goto: no Research link names a session) → 05; Back to Evidence Hub → the Evidence Flow of data-run ${runId}, ${QUANTBT} current; browser Back → 05 with the same run and its return link`);

  await page.reload();
  await onLoop(page, "05 Read Results");
  await expect(page.locator("[data-run-line]")).toHaveText(runId, { timeout: 60_000 });
  assertions.push(`after page.reload() 05 reads run ${runId} from the server's pin`);

  writeReceipt({
    test_id: "QE-P28-run-links", mapped_requirement_ids: [REQUIREMENT], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["page.reload() on 05: the run comes back from the session's pin on the server"],
    expected_source_refs: ["GET /api/v1/quantbt/runs?status=COMPLETED (the run)", `GET ${API}/sessions/{id}/snapshot`, "data-run of the QuantBT screens", "the run crumb's title"],
    limitation: "No Research link names a session: the /enter link with a session is loaded with page.goto. The Hub's `Discuss this run` opens 01 with the run pending, not this session (QE-P29-reverse-links), and QuantBT's own AI Native tab is on the legacy run workspace only, which a Research run does not open. Setup through the API: the pins",
  });
  await context.close();
});

test("QE-P28-new-links: every cross link one real session and run can reach opens the same object on its QuantBT screen, with real content and no not-found, and browser Back returns to the AI Native screen", async ({ browser }) => {
  test.setTimeout(25 * 60_000);
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  /* The real objects: an imported alpha's completed run (QE-J04 / QE-J05 leave one), its registered version, and the workspace draft that registered it, as QE-J08 finds them. */
  type Row = { run_id: string; status: string; source_kind?: string; binding?: { alpha_id?: string | null; alpha_version_id?: string | null } | null };
  /* The dock's RUN row needs a stated tester: an alpha with an observation on a run, as QE-J05 leaves. Runs of later specs push it past page one. */
  let run: Row | undefined;
  let runCursor: string | null = null;
  for (let round = 0; round < 20 && run === undefined; round += 1) {
    const listed: { items: Row[]; page: { next_cursor: string | null; has_more: boolean } } = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=50${runCursor ? `&cursor=${encodeURIComponent(runCursor)}` : ""}`);
    for (const item of listed.items.filter((row) => row.binding?.alpha_id?.startsWith("qe-j0") && row.binding.alpha_version_id)) {
      const nodes = (await getJson(context, `${API}/profiles/${item.binding!.alpha_id}/lineage`)).nodes as { kind: string }[];
      if (nodes.some((node) => node.kind === "RUN")) {
        run = item;
        break;
      }
    }
    runCursor = listed.page.has_more ? listed.page.next_cursor : null;
    if (runCursor === null) break;
  }
  expect(run, "an imported qe-j0* run with a registered version and a RUN node in its lineage, in the admin workspace").toBeTruthy();
  const runId = run!.run_id;
  const alphaId = run!.binding!.alpha_id!;
  const versionId = run!.binding!.alpha_version_id!;
  type Listed = { draft_id: string; origin: { kind: string }; registration: { alpha_version_id: string | null; locked?: boolean } };
  let source: Listed | undefined;
  let cursor: string | null = null;
  for (let round = 0; round < 20 && source === undefined; round += 1) {
    const listed: { items: Listed[]; continuation?: string | null } = await getJson(context, `${API}/drafts${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
    /* Only the draft holding the DX-118 lock registered the version (`registration.locked`, DX-338); another template draft with the same bytes lists it by
       digest (DX-337) but reads unregistered on 06 (closing 6, A4 DX-485, as QE-J08). */
    source = listed.items.find((item) => item.registration.alpha_version_id === versionId && item.registration.locked === true && item.origin.kind !== "REGISTERED_VERSION");
    cursor = listed.continuation ?? null;
    if (cursor === null) break;
  }
  expect(source, `the workspace draft that registered ${versionId}`).toBeTruthy();
  const serverLineage = await getJson(context, `/api/v1/research/alphas/${alphaId}/lineage`);
  const versionLabel = (serverLineage.alpha.versions as { alpha_version_id: string; label: string }[]).find((item) => item.alpha_version_id === versionId)?.label;
  expect(versionLabel, `${versionId} in the server's lineage of ${alphaId}`).toBeTruthy();

  const sessionId = await openSession(page, context, `QE-P28 ${NONCE}: every link of one run.`);
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context.revision, mode: "BUILD", pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alphaId }, { ref_kind: "DRAFT", ref: source!.draft_id }] as Ref[] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): session ${sessionId} pins RUN ${runId}, ALPHA ${alphaId} and DRAFT ${source!.draft_id}, the draft that registered ${versionId}, in BUILD as QE-J08 does`);

  /* The person's reads: they draw the receipt cards, the exposure rows and the Hub binding on 05. */
  const settled = () => expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await send(page, "scenario:read_evidence");
  await expect(page.locator("main")).toContainText(`Evidence of ${runId}:`, { timeout: 180_000 });
  await settled();
  await page.reload();
  await send(page, "scenario:read_context");
  await expect(page.locator("main")).toContainText("I read what is pinned; one page is not the whole ledger.", { timeout: 180_000 });
  await settled();
  assertions.push("the person sent scenario:read_evidence and scenario:read_context on 05");

  /* Destinations: the screen's own marker with the object id, its content, and no not-found or load error. */
  const leftAiNative = async () => {
    await expect(page.locator(".an-root")).toHaveCount(0);
    await currentIs(page, QUANTBT);
  };
  const atHub = (id: string, metrics: boolean) => async () => {
    await page.waitForURL((url) => url.pathname === `/research/quantbt/runs/${id}/evidence`, { timeout: 60_000 });
    await expect(page.locator(`[data-screen='evidence-flow'][data-run='${id}']:not([data-run-not-found])`), `Evidence Flow of ${id}`).toBeVisible({ timeout: 60_000 });
    if (metrics) await expect(page.locator("[data-metric-value][data-exact]").first(), "the Hub's own metric tiles").toBeVisible({ timeout: 60_000 });
    await leftAiNative();
    await noFailure(page);
    /* The Hub writes its own hash a moment after it opens; Back before that carries the hash onto the AI Native route (DEFECTS.md D5, as QE-P19D-read-nav). */
    await page.waitForURL((url) => url.hash.startsWith("#stage="), { timeout: 30_000 });
    return `Evidence Flow of data-run ${id}${metrics ? " with its metric tiles" : ""}`;
  };
  const atLineage = (alpha: string, version: string | null) => async () => {
    await page.waitForURL((url) => url.pathname === `/research/quantbt/alphas/${alpha}/lineage` && url.searchParams.get("av") === version, { timeout: 60_000 });
    const root = page.locator(`[data-screen='attempt-lineage'][data-alpha='${alpha}']`);
    await expect(root, `Attempt Lineage of ${alpha}`).toBeVisible({ timeout: 60_000 });
    await expect(root).toHaveAttribute("data-lineage-state", /^(available|partial)$/, { timeout: 60_000 });
    await expect(root.locator("[data-panel='root']:not([data-panel-state])"), "the version ledger, not its pending shape").toBeVisible();
    await expect(root.locator(`[data-band='${versionId}']`), "this alpha's real version band").toHaveAttribute("data-band-label", versionLabel!);
    if (version !== null) {
      await expect(root.locator(`[data-band='${version}']`), "`?av=` selects this version's band").toHaveAttribute("data-selected", "true", { timeout: 30_000 });
      await expect(root.locator("[data-panel='selected'][data-selected-attempt]"), "`?av=` opens on an attempt").toBeVisible({ timeout: 30_000 });
    }
    await leftAiNative();
    await noFailure(page);
    return `Attempt Lineage of data-alpha ${alpha}, state ${await root.getAttribute("data-lineage-state")}${version ? `, band ${version} (${versionLabel}) selected, attempt ${await root.locator("[data-selected-attempt]").getAttribute("data-selected-attempt")}` : ""}`;
  };

  /* One click out and Back: the destination's reading, then the AI Native screen again. */
  const trip = async (name: string, reach: () => Promise<void>, link: () => Locator, arrive: () => Promise<string>, home: () => Promise<void>) => {
    await reach();
    await expect(link(), name).toBeVisible({ timeout: 60_000 });
    const href = await link().getAttribute("href");
    await link().click();
    const read = await arrive();
    await page.goBack();
    await home();
    assertions.push(`${name} (${href}) → ${read}; browser Back → the AI Native screen`);
  };

  const home05 = async () => {
    await page.waitForURL((url) => url.pathname === `${ROOT}/read-results/${sessionId}`, { timeout: 30_000 });
    await onLoop(page, "05 Read Results");
    await expect(page.locator("[data-run-line]")).toHaveText(runId, { timeout: 60_000 });
  };
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await home05();
  const tripsStart = network.entries.length;

  /* Receipt cards in the conversation. */
  const conversation = async () => { await page.getByRole("tab", { name: "Conversation" }).first().click(); };
  await trip("data-receipt-run-link", conversation, () => page.locator(`[data-receipt-card] [data-receipt-run-link][aria-label='open ${runId} in the Evidence Hub']`).first(), atHub(runId, true), home05);
  await trip("data-receipt-alpha-link", conversation, () => page.locator(`[data-receipt-card] [data-receipt-alpha-link][aria-label='open ${alphaId} in Attempt Lineage']`).first(), atLineage(alphaId, null), home05);

  /* 05 Details. */
  const drawer = page.getByRole("dialog", { name: "Details" });
  const details = async () => {
    await page.getByRole("tab", { name: "Context" }).click();
    await page.locator("[data-context-panel]").getByRole("button", { name: "Details ›" }).click();
    await expect(drawer).toBeVisible();
  };
  await trip("data-binding-open=alpha", details, () => drawer.locator("[data-binding-open='alpha']"), atLineage(alphaId, null), home05);
  await trip("data-binding-open=source", details, () => drawer.locator("[data-binding-open='source']"), atLineage(alphaId, versionId), home05);
  await trip("data-binding-open=run", details, () => drawer.locator("[data-binding-open='run']"), atHub(runId, true), home05);
  await trip("data-exposure-open", details, () => drawer.locator(`[data-exposure-open][aria-label='open ${runId} in the Evidence Hub']`).first(), atHub(runId, true), home05);

  /* The Library dialog of what the session pins. */
  const dialog = page.getByRole("dialog", { name: "Indicators, helpers and alphas" });
  const library = async () => {
    await page.locator("[data-library-open='Indicators']").click();
    await expect(dialog).toBeVisible();
  };
  await trip("data-library-open-run", library, () => dialog.locator(`[data-library-open-run='${runId}']`), atHub(runId, true), home05);
  await trip("data-library-open-alpha", library, () => dialog.locator(`[data-library-open-alpha='${alphaId}']`), atLineage(alphaId, null), home05);

  /* 06: the lineage dock and the registration card. */
  const home06 = async () => {
    await page.waitForURL((url) => url.pathname === `${ROOT}/next/${sessionId}`, { timeout: 30_000 });
    await onLoop(page, "06 Next Version");
  };
  const lineageDock = async () => {
    await page.getByRole("tab", { name: "Lineage" }).click();
    await expect(page.locator("[data-next-dock='lineage'] [data-lineage]")).toBeVisible({ timeout: 60_000 });
  };
  await page.goto(`${ROOT}/next/${sessionId}`);
  await home06();
  await lineageDock();
  const lineageNodes = (await getJson(context, `${API}/profiles/${alphaId}/lineage`)).nodes as { id: string; kind: string }[];
  const dockLink = (kind: string, id: string) => page.locator(`[data-next-dock='lineage'] [data-lineage-node='${id}'][data-node-kind='${kind}'] [data-lineage-open='${id}']`);
  const runNode = lineageNodes.find((node) => node.kind === "RUN" && node.id === runId) ?? lineageNodes.find((node) => node.kind === "RUN");
  const versionNode = lineageNodes.find((node) => node.kind === "REGISTERED_VERSION" && node.id === versionId);
  expect(runNode, `a RUN node in the server's lineage of ${alphaId}`).toBeTruthy();
  expect(versionNode, `${versionId} in the server's lineage of ${alphaId}`).toBeTruthy();
  await trip("data-lineage-open=RUN", lineageDock, () => dockLink("RUN", runNode!.id), atHub(runNode!.id, runNode!.id === runId), home06);
  await trip("data-lineage-open=REGISTERED_VERSION", lineageDock, () => dockLink("REGISTERED_VERSION", versionId), atLineage(alphaId, versionId), home06);
  await trip("data-registered-open 06", conversation, () => page.locator(`[data-entry='registered'] [data-registered-open][aria-label='open ${versionId} in Attempt Lineage']`), atLineage(alphaId, versionId), home06);

  /* 03: the same registration, on its own card. */
  const home03 = async () => {
    await page.waitForURL((url) => url.pathname === `${ROOT}/refine/${sessionId}`, { timeout: 30_000 });
    await onLoop(page, "03 Refine Candidate");
  };
  await page.goto(`${ROOT}/refine/${sessionId}`);
  await home03();
  await trip("data-registered-open 03", conversation, () => page.locator(`[data-entry='registered'] [data-registered-open][aria-label='open ${versionId} in Attempt Lineage']`), atLineage(alphaId, versionId), home03);

  /* Choose run, by the row's own destination (`runOpenTarget`). */
  const home00 = async () => {
    await page.waitForURL((url) => url.pathname === ROOT, { timeout: 30_000 });
    await onLoop(page, "00 Loop Map");
  };
  const picker = page.locator("[data-discuss-picker]");
  const openPicker = async () => {
    await page.locator("[data-discuss-run]").click();
    await expect(picker).toBeVisible();
  };
  const rowLink = (id: string) => () => picker.locator(`[data-run-open='${id}']`);
  await page.goto(ROOT);
  await home00();
  const listing = page.waitForResponse((response) => response.request().method() === "GET" && new URL(response.url()).pathname === "/api/v1/quantbt/runs", { timeout: 60_000 });
  await openPicker();
  const firstPage = await (await listing).json() as { items: Row[]; page?: { next_cursor?: string | null } };
  const rows = firstPage.items.slice(0, 20);
  await page.locator("[data-discuss-run]").click();
  await expect(picker).toHaveCount(0);
  const isLegacy = (row: Row) => row.source_kind === LEGACY_SOURCE;
  const sealed = rows.find((row) => !isLegacy(row) && row.status === "COMPLETED");
  expect(sealed, "a sealed run among the rows of Choose run").toBeTruthy();
  await trip("data-run-open COMPLETED", openPicker, rowLink(sealed!.run_id), atHub(sealed!.run_id, false), home00);

  const onProgress = rows.find((row) => !isLegacy(row) && ["RUNNING", "QUEUED", "RECOVERY_REQUIRED", "FAILED", "CANCELLED"].includes(row.status));
  if (onProgress) {
    await trip(`data-run-open ${onProgress.status}`, openPicker, rowLink(onProgress.run_id), async () => {
      await page.waitForURL((url) => url.pathname === `/research/quantbt/runs/${onProgress.run_id}/progress`, { timeout: 60_000 });
      await expect(page.locator("[data-screen='run-progress']:not([data-run-not-found])")).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole("navigation", { name: "Breadcrumb" }).locator(`[title='${onProgress.run_id}']`), "the run crumb names this run").toHaveCount(1);
      await leftAiNative();
      await noFailure(page);
      return `Run Progress of ${onProgress.run_id} (${onProgress.status})`;
    }, home00);
  } else {
    assertions.push("data-run-open to Run Progress NOT_RUN: no row of Choose run has a status that opens it on this cell");
  }

  /* A legacy run: rows are newest first and the card lists 20, so a legacy row is found by walking the same read and reached by the Library's own `q` filter, which the card reads from the address. */
  let legacy = rows.find(isLegacy) ?? null;
  let next = firstPage.page?.next_cursor ?? null;
  for (let round = 0; round < 40 && legacy === null && next; round += 1) {
    const more: { items: Row[]; page?: { next_cursor?: string | null } } = await getJson(context, `/api/v1/quantbt/runs?limit=50&cursor=${encodeURIComponent(next)}`);
    legacy = more.items.find(isLegacy) ?? null;
    next = more.page?.next_cursor ?? null;
  }
  if (legacy) {
    const legacyId = legacy.run_id;
    const encoded = encodeURIComponent(legacyId);
    await trip("data-run-open LEGACY", async () => { await page.goto(`${ROOT}?q=${encoded}`); await home00(); await openPicker(); }, rowLink(legacyId), async () => {
      const overview = `/research/quantbt/runs/${encoded}/overview`;
      await page.waitForURL((url) => url.pathname === overview, { timeout: 60_000 });
      const tab = page.getByRole("navigation", { name: QUANTBT }).getByRole("link", { name: "Overview", exact: true });
      await expect(tab, "the legacy workspace's Overview tab, of this run").toHaveAttribute("href", overview, { timeout: 60_000 });
      await expect(tab).toHaveAttribute("aria-current", "page");
      await expect(page.locator(".portal-passport"), "the passport names this run").toContainText(legacyId.slice(0, 8));
      await expect(page.locator("main").getByText("Rebased 100", { exact: true }), "the Overview body, not its failed state").toBeVisible({ timeout: 60_000 });
      await leftAiNative();
      await noFailure(page);
      return `the legacy workspace of ${legacyId}: Overview current, passport and Overview body drawn`;
    }, home00);
  } else {
    test.info().annotations.push({ type: "not_run", description: "run_overview_legacy: no LEGACY_1_0_8_METADATA row in this actor's Run Library" });
    assertions.push("data-run-open to run_overview_legacy NOT_RUN: the walk of this actor's Run Library found no LEGACY_1_0_8_METADATA row, so that destination was not opened");
  }

  /* 00 capability card: Engine Atlas. */
  const release = (await getJson(context, "/api/v1/research/quantbt/atlas")).atlas.current_release as { release_id: string; package: string };
  const card = page.locator("[data-capability]");
  const homeCapability = async () => {
    await home00();
    await expect(card).toBeVisible({ timeout: 60_000 });
    await expect(card).toContainText(release.release_id, { timeout: 60_000 });
  };
  await page.goto(`${ROOT}#capability`);
  await homeCapability();
  await trip("data-capability-atlas", async () => undefined, () => card.locator("[data-capability-atlas]"), async () => {
    await page.waitForURL((url) => url.pathname === "/research/quantbt/atlas", { timeout: 60_000 });
    await expect(page.locator("[data-screen='engine-atlas']:not([data-atlas-not-found])")).toBeVisible({ timeout: 60_000 });
    await expect(page.locator("[data-screen='engine-atlas'] [data-release-verified]").first(), "the current release as GET atlas names it").toContainText(release.package, { timeout: 60_000 });
    await leftAiNative();
    await noFailure(page);
    return `Engine Atlas of release package ${release.package}`;
  }, homeCapability);

  /* The links are reads: no trip wrote to AI Native. */
  expect(network.entries.slice(tripsStart).filter((entry) => entry.method !== "GET" && entry.path.includes("/ai-native/")).map((entry) => `${entry.method} ${entry.path}`)).toEqual([]);
  assertions.push("no trip sent a write to /ai-native/");
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await home05();
  persistence.push(`a fresh load of 05 after every trip reads run ${runId} from the session's pin on the server`);

  writeReceipt({
    test_id: "QE-P28-new-links", mapped_requirement_ids: [REQUIREMENT], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [...new Set([runId, sealed!.run_id, ...(runNode ? [runNode.id] : []), ...(onProgress ? [onProgress.run_id] : []), ...(legacy ? [legacy.run_id] : [])])],
    persistence_assertion_refs: persistence,
    expected_source_refs: ["GET /api/v1/quantbt/runs (the run, its binding, the rows of Choose run)", `GET ${API}/drafts (the draft that registered the version)`, "GET /api/v1/research/alphas/{alpha}/lineage (version id and label)", `GET ${API}/profiles/{alpha}/lineage (the nodes)`, "GET /api/v1/research/quantbt/atlas (the current release)", "each destination's data-run, data-alpha, data-band and run crumb"],
    blocked_by: legacy ? null : "cell data · no LEGACY_1_0_8_METADATA row in this actor's Run Library, so run_overview_legacy stayed NOT_RUN",
    limitation: "data-baseline-run is not clicked: it is drawn only by a probe with a candidate and a baseline run, which this session does not have (the drawer is QE-P13B-probe-binding). The ALPHA_VERSION branch of data-library-open-alpha needs a version pin; `?av=` is opened here by data-binding-open=source, data-lineage-open and data-registered-open. Setup through the API: the pins",
  });
  await context.close();
});

test("QE-P28-removed-routes: /research/alphas, /research/mining and /research/composer still resolve, each to its brief, not to not-found, with no sidebar entry current", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  for (const item of REMOVED) {
    const read = async () => {
      await expect(page.locator("main").getByRole("heading", { name: item.label, exact: true, level: 1 })).toBeVisible({ timeout: 60_000 });
      await expect(preview(page)).toBeVisible();
      await expect(page.locator("main").getByRole("button", { name: `Copy ${item.id}` }).first()).toBeVisible();
      await expect(page.locator("main")).not.toContainText(NOT_FOUND_WORDS);
      await expect(crumbs(page)).toHaveText(["Research", item.label]);
      await expect(currentEntries(page)).toHaveCount(0);
    };
    await page.goto(item.route);
    await read();
    await page.reload();
    await read();
    expect(new URL(page.url()).pathname).toBe(item.route);
    assertions.push(`${item.route}: the ${item.id} brief under heading "${item.label}", breadcrumb Research / ${item.label}, no not-found, no current sidebar entry; the same after page.reload()`);
  }

  writeReceipt({
    test_id: "QE-P28-removed-routes", mapped_requirement_ids: [REQUIREMENT], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload() on each route: the same brief"],
    expected_source_refs: ["the owner's decision (S12-P28)", "the three rows of GET /api/v1/portal/registry"],
  });
  await context.close();
});

test("QE-P28-registry-links: GET /api/v1/portal/registry holds AI_NATIVE_LOOP and keeps the three rows out of the navigation, and GET /api/v1/portal/links has a row for it, as each actor's browser session reads them", async ({ browser }) => {
  const assertions: string[] = [];
  const networks: ReturnType<typeof observe>[] = [];

  for (const actor of ["cell-admin", "cell-researcher"] as Actor[]) {
    const context = await signedIn(browser, actor);
    const page = await context.newPage();
    networks.push(observe(page));
    await page.goto("/research/quantbt/runs");
    await expect(rail(page)).toBeVisible({ timeout: 60_000 });

    const registry = await browserRead(page, "/api/v1/portal/registry");
    expect(registry.status, "GET portal/registry").toBe(200);
    const features = registry.body.features as Feature[];
    const feature = (id: string) => features.find((item) => item.id === id);
    expect(feature("AI_NATIVE_LOOP")).toMatchObject({ group: "research", label: LOOP, canonical_route: ROOT, navigation: { show_in_sidebar: true, show_in_command_palette: true } });
    expect(feature("QUANTBT_RESEARCH")).toMatchObject({ group: "research", label: QUANTBT, canonical_route: QUANTBT_ROUTE, navigation: { show_in_sidebar: true } });
    const listed = features.filter((item) => item.group === "research" && item.navigation.show_in_sidebar).sort((left, right) => left.navigation.order - right.navigation.order).map((item) => item.id);
    expect(listed, "the order the sidebar draws").toEqual(["QUANTBT_RESEARCH", "AI_NATIVE_LOOP"]);
    for (const item of REMOVED) {
      expect(feature(item.id), `${item.id} keeps its row`).toMatchObject({ group: "research", label: item.label, canonical_route: item.route, navigation: { show_in_sidebar: false, show_in_command_palette: false } });
    }

    const links = await browserRead(page, "/api/v1/portal/links");
    expect(links.status, "GET portal/links").toBe(200);
    const rows = (links.body.entries as { id: string; feature_id: string | null; prototype_route: string | null }[]).filter((row) => row.feature_id === "AI_NATIVE_LOOP");
    expect(rows, "one link row of the feature").toHaveLength(1);
    expect(rows[0]!.prototype_route).toBe(ROOT);
    assertions.push(`${actor}, fetched from the page: registry AI_NATIVE_LOOP (research, ${ROOT}, sidebar and palette on), the sidebar's research order ${listed.join(" · ")}, the three rows kept with both flags off; links row ${rows[0]!.id} → ${rows[0]!.prototype_route}`);
    await context.close();
  }

  writeReceipt({
    test_id: "QE-P28-registry-links", mapped_requirement_ids: [REQUIREMENT], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin", "cell-researcher"], actor_roles: ["ADMIN", "USER"], provider_mode: "TEST_ADAPTER", assertions, network: networks.flatMap((network) => network.entries),
    persistence_assertion_refs: ["both documents are the server's: read from a page of a fresh signed-in context of each actor, nothing cached across them"],
    expected_source_refs: ["GET /api/v1/portal/registry", "GET /api/v1/portal/links"],
  });
});
