/**
 * A3-G (A3 §12, §4 B1–B4, P29-R6, U-R7, F20, F35): the ways into AI Native from QuantBT, on the real cell. Lane
 * BROWSER_QUANTBT_REAL. Nothing is stubbed; no `route.fulfill`.
 *
 *  - QE-A3G-availability: GET /ai-native/availability answers the runtime state of FEATURE_AI_NATIVE; with it on the
 *    rail, the palette and a deep link draw no OFF word. (Flag off cannot be driven on the shared cell: the env is not
 *    the spec's to change. That arm is the unit lane, `a3gEntry.test.tsx`.)
 *  - QE-A3G-library-origin: a Run Library row of an AI Native run the reader owns opens 04 Verify on its session; a
 *    native row keeps `Discuss this run` and lands on 01 with the run pending. The page reads origins once.
 *  - QE-A3G-journey: the Journey Map's `ai_native_*` cards resolve cold and bound; the bound start card carries the
 *    run, the other cards need none; `Back to Journey Map` returns.
 *  - QE-A3G-hub-back: Back pressed the moment the Hub opens (before its first hash write) lands on the Library with
 *    the Library's own address: no `#stage=` carried (DEFECTS D5 / F35).
 *
 * Needs the A3-G patch deployed on the cell (migration 1723680000198, journey descriptor v6, the two new routes).
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ROOT, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const REQUIREMENTS = ["A3-12-B1", "A3-12-B2", "A3-12-B4", "A3-12-U-R7", "F20", "F35", "BR-09"];
const LIBRARY = "/research/quantbt/runs";
const JOURNEY = "/research/quantbt/journey";

test.setTimeout(10 * 60_000);

type Row = { run_id: string; status: string };
type Origin = { run_id: string; origin: "AI_NATIVE" | "NO_AI_NATIVE_COMMAND"; session_id: string | null; session_access: string | null };

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

/** The Library's runs (up to six pages) with their AI Native origins, read through the same route the page reads. */
async function originsOfLibrary(context: BrowserContext): Promise<Origin[]> {
  const found: Origin[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 6; page += 1) {
    const listed: { items: Row[]; page?: { next_cursor?: string | null } } = await getJson(context, `${LIBRARY.replace("/research", "/api/v1")}?limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    if (listed.items.length > 0) {
      const ids = listed.items.map((item) => item.run_id).join(",");
      const origins = await getJson<{ schema_version: string; items: Origin[] }>(context, `${API}/run-origins?run_ids=${ids}`);
      expect(origins.schema_version).toBe("ai_native.run_origins.v1");
      found.push(...origins.items);
    }
    cursor = listed.page?.next_cursor ?? null;
    if (!cursor) break;
  }
  return found;
}

async function at01Pending(page: Page, runId: string) {
  await page.waitForURL((url) => url.pathname === `${ROOT}/start`, { timeout: 60_000 });
  await expect(page.locator("[data-discuss-run-pending]")).toContainText(runId, { timeout: 30_000 });
}

test("QE-A3G-availability: the server says AI Native is on; rail, palette and a deep link draw no OFF word", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const availability = await getJson(context, `${API}/availability`);
  expect(availability).toEqual({ schema_version: "ai_native.availability.v1", feature_id: "AI_NATIVE_LOOP", state: "AVAILABLE", reason_code: null });
  assertions.push("GET /ai-native/availability → AVAILABLE, reason_code null");
  await page.goto(ROOT);
  await expect(page.locator("[data-screen]").first()).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-off-reason]")).toHaveCount(0);
  await expect(page.locator("nav [data-runtime='off']")).toHaveCount(0);
  assertions.push("deep link /research/quantbt/ai-native: the module draws, no data-off-reason; no rail entry carries data-runtime=off");
  writeReceipt({
    test_id: "QE-A3G-availability", mapped_requirement_ids: REQUIREMENTS, lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    persistence_assertion_refs: [`GET ${API}/availability (the runtime flag, read each time)`],
    expected_source_refs: [`GET ${API}/availability`, "data-runtime / data-off-reason on the shell"],
    limitation: "flag off is not driven: the cell's env is not this spec's to change; the off arm is unit-tested (a3gEntry.test.tsx B4)",
  });
  await context.close();
});

test("QE-A3G-library-origin: an owned AI Native run opens its session on 04; a native run keeps Discuss this run → 01 with the run pending", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const origins = await originsOfLibrary(context);
  const owned = origins.find((item) => item.origin === "AI_NATIVE" && item.session_access === "OWNER" && item.session_id);
  const native = origins.find((item) => item.origin === "NO_AI_NATIVE_COMMAND");
  expect(owned, "an AI Native run of cell-admin's own session among the Library's runs (the journeys' experiments)").toBeTruthy();
  expect(native, "a native run among the Library's runs").toBeTruthy();
  assertions.push(`setup (API): owned AI Native run ${owned!.run_id} (session ${owned!.session_id}), native run ${native!.run_id}`);

  await page.goto(`${LIBRARY}?q=${encodeURIComponent(owned!.run_id)}&workspace_id=${workspaceOf("cell-admin")}`);
  const ownedRow = page.locator(`[data-run='${owned!.run_id}']`);
  await expect(ownedRow.locator("[data-ai-native-entry='session']")).toHaveText("Open in AI Native", { timeout: 60_000 });
  const originReads = network.entries.filter((entry) => entry.path.includes("/ai-native/run-origins")).length;
  expect(originReads, "one origins read for the page").toBe(1);
  await ownedRow.locator("[data-ai-native-entry='session']").click();
  await page.waitForURL((url) => url.pathname === `${ROOT}/verify/${owned!.session_id}`, { timeout: 60_000 });
  await expect(page.locator("[data-screen='04 Verify with QuantBT']")).toBeVisible({ timeout: 60_000 });
  assertions.push(`Library row ${owned!.run_id} → Open in AI Native → 04 Verify of ${owned!.session_id}; one run-origins read for the page`);

  await page.goto(`${LIBRARY}?q=${encodeURIComponent(native!.run_id)}&workspace_id=${workspaceOf("cell-admin")}`);
  const nativeRow = page.locator(`[data-run='${native!.run_id}']`);
  await expect(nativeRow.locator("[data-action='discuss-run']")).toHaveText("Discuss this run", { timeout: 60_000 });
  await expect(nativeRow.locator("[data-ai-native-entry='session']")).toHaveCount(0);
  const sessionsBefore = (await getJson<{ items: unknown[] }>(context, `${API}/sessions`)).items.length;
  await nativeRow.locator("[data-action='discuss-run']").click();
  await at01Pending(page, native!.run_id);
  expect((await getJson<{ items: unknown[] }>(context, `${API}/sessions`)).items.length, "a link creates no session").toBe(sessionsBefore);
  assertions.push(`Library row ${native!.run_id} → Discuss this run → 01 with the run pending; the session list did not move`);

  writeReceipt({
    test_id: "QE-A3G-library-origin", mapped_requirement_ids: REQUIREMENTS, lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [owned!.run_id, native!.run_id],
    persistence_assertion_refs: [`GET ${API}/run-origins (command_states → dispatch_commands REAL → approvals → experiments → sessions)`, `GET ${API}/sessions (unchanged by a link)`],
    expected_source_refs: ["GET /api/v1/quantbt/runs", `GET ${API}/run-origins`, `GET ${API}/sessions`],
    limitation: "another member's AI Native run (NOT_OWNER) needs a second researcher's experiment on the cell; the unit lane covers its word",
  });
  await context.close();
});

test("QE-A3G-journey: the ai_native_* cards resolve cold and bound; Back to Journey Map returns", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const journey = await getJson(context, "/api/v1/research/journey");
  expect(journey.descriptor.revision).toBe(6);
  const ids = journey.descriptor.phases.flatMap((phase: { cards: { card_id: string }[] }) => phase.cards.map((card) => card.card_id));
  expect(ids).toEqual(expect.arrayContaining(["ai-native-loop", "ai-native-start", "ai-native-read", "ai-native-next"]));
  assertions.push("GET /research/journey → descriptor revision 6 with the four ai-native-* cards");

  await page.goto(JOURNEY);
  /* Closing 2026-11-03: the Journey card is itself the link (JourneyMap.tsx `<Link data-card=…>`), not a card holding one. */
  const loop = page.locator("a[data-card='ai-native-loop']").first();
  await expect(loop).toBeVisible({ timeout: 60_000 });
  await loop.click();
  await page.waitForURL((url) => url.pathname.startsWith(ROOT), { timeout: 60_000 });
  assertions.push(`cold: ai-native-loop → ${new URL(page.url()).pathname}`);

  const { items } = await getJson<{ items: Row[] }>(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=5`);
  expect(items.length, "a completed run to bind the journey to").toBeGreaterThan(0);
  const runId = items[0]!.run_id;
  await page.goto(`${JOURNEY}?run_id=${encodeURIComponent(runId)}`);
  const start = page.locator("a[data-card='ai-native-start']").first();
  await expect(start).toBeVisible({ timeout: 60_000 });
  await start.click();
  await at01Pending(page, runId);
  await expect(page.locator("[data-return-link]")).toContainText("Back to Journey Map", { timeout: 60_000 });
  await page.locator("[data-return-link]").click();
  await page.waitForURL((url) => url.pathname === JOURNEY && url.searchParams.get("run_id") === runId, { timeout: 60_000 });
  assertions.push(`bound: ${JOURNEY}?run_id=${runId} → ai-native-start → 01 with the run pending → Back to Journey Map → the same journey`);

  writeReceipt({
    test_id: "QE-A3G-journey", mapped_requirement_ids: REQUIREMENTS, lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["research.journey_descriptors revision 6 (migration 1723680000198), read through GET /research/journey"],
    expected_source_refs: ["GET /api/v1/research/journey", "GET /api/v1/quantbt/runs?status=COMPLETED"],
  });
  await context.close();
});

test("QE-A3G-hub-back: Back the moment the Hub opens lands on the Library with no #stage= carried", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const { items } = await getJson<{ items: Row[] }>(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=5`);
  const runId = items[0]!.run_id;
  await page.goto(`${LIBRARY}?q=${encodeURIComponent(runId)}`);
  const row = page.locator(`[data-run='${runId}']`);
  await expect(row).toBeVisible({ timeout: 60_000 });
  await page.goto(`/research/quantbt/runs/${runId}/evidence`, { waitUntil: "commit" });
  /* No wait for the Hub's hash: Back right away, the case qe-p29's atHub had to wait out. */
  await page.goBack();
  await page.waitForURL((url) => url.pathname === LIBRARY, { timeout: 60_000 });
  await expect(page.locator(`[data-run='${runId}']`)).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(1_500); // a late Hub write would land in this window
  expect(new URL(page.url()).hash).toBe("");
  assertions.push(`Hub of ${runId} opened, Back at once → ${LIBRARY}?q=… with an empty hash after 1.5 s`);
  writeReceipt({
    test_id: "QE-A3G-hub-back", mapped_requirement_ids: REQUIREMENTS, lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["window.location after Back (the address the reader keeps)"],
    expected_source_refs: ["GET /api/v1/quantbt/runs?status=COMPLETED"],
    limitation: "timing: the window between Back and unmount is the browser's; the unit lane drives it exactly (evidenceCursor.a3g.test.tsx)",
  });
  await context.close();
});
