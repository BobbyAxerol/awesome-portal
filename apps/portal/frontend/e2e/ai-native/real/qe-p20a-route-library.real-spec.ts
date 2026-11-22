/**
 * Two shell controls on the cell (S12-P20). Lane BROWSER_DOMAIN_REAL, scripted TEST_ADAPTER for the one Send.
 *
 *  QF-SH-22 · the route chip of 01 … 06 opens 00 Loop Map on its capability card; the card draws the server's Engine Atlas; a reload stays on it.
 *  QF-SH-36 · the `Indicators, helpers and alphas` dialog, from both toolbar buttons of 01 (`Indicators`, `Alphas`) and from 05 and 06: the pins it lists are the session's;
 *             `Open Alpha Import`, `Open 02 Write` and `Open 03 Refine` each open their screen; without a draft pin `Open 03 Refine` is not offered.
 *
 * Setup through the API (not under test): one template draft in the session and the DRAFT, ALPHA and RUN pins. Nothing is registered, nothing runs.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(15 * 60_000);

type Ref = { ref_kind: string; ref: string };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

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
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  return sessionId;
}

const SCREENS = [
  { id: "01 Start Research", path: (s: string) => `${ROOT}/s/${s}` },
  { id: "02 Write Indicator", path: (s: string) => `${ROOT}/write/${s}` },
  { id: "03 Refine Candidate", path: (s: string) => `${ROOT}/refine/${s}` },
  { id: "04 Verify with QuantBT", path: (s: string) => `${ROOT}/verify/${s}` },
  { id: "05 Read Results", path: (s: string) => `${ROOT}/read-results/${s}` },
  { id: "06 Next Version", path: (s: string) => `${ROOT}/next/${s}` },
] as const;

test("QE-P20A-route-chip: the route chip of each screen 01 to 06 opens the Loop Map on the capability card with the server's Atlas; a reload stays there", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const sessionId = await newSession(page, context, `QE-P20A ${NONCE}: the route chip.`);
  const atlas = await getJson<{ atlas: { current_release: { release_id: string }; manifest_revision: string } }>(context, "/api/v1/research/quantbt/atlas");
  const release = atlas.atlas.current_release.release_id;
  const card = page.locator("[data-capability]");

  for (const screen of SCREENS) {
    await page.goto(screen.path(sessionId));
    await expect(page.locator(`[data-screen='${screen.id}']`)).toBeVisible({ timeout: 60_000 });
    await expect(card).toHaveCount(0);
    const chip = page.getByRole("link", { name: /^route · / });
    await expect(chip).toHaveAttribute("href", `${ROOT}#capability`);
    const chipText = ((await chip.textContent()) ?? "").trim();
    await chip.click();
    await page.waitForURL((url) => url.pathname === ROOT && url.hash === "#capability", { timeout: 30_000 });
    await expect(page.locator("[data-screen='00 Loop Map']")).toBeVisible({ timeout: 30_000 });
    await expect(card).toContainText(release, { timeout: 60_000 });
    await expect(card).toContainText(`manifest ${atlas.atlas.manifest_revision}`);
    await expect(page.getByRole("button", { name: "Explore capabilities" })).toHaveAttribute("aria-expanded", "true");
    assertions.push(`${screen.id}: chip "${chipText}" → 00 Loop Map #capability, card open with release ${release}, manifest ${atlas.atlas.manifest_revision} = GET atlas`);
  }
  await page.reload();
  await expect(card).toContainText(release, { timeout: 60_000 });
  expect(new URL(page.url()).hash).toBe("#capability");
  assertions.push("page.reload() on #capability: the card reopens and reads the release from the server");
  const writes = network.entries.filter((entry) => entry.method !== "GET" && !entry.path.endsWith("/messages") && !entry.path.endsWith("/sessions"));
  expect(writes, "the chip writes nothing").toEqual([]);
  assertions.push("after the session's first Send no write was sent");

  writeReceipt({ test_id: "QE-P20A-route-chip", mapped_requirement_ids: ["QF-SH-22"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload() on the #capability address: the card reopens from the hash and reads the Atlas from the server"],
    expected_source_refs: ["GET /research/quantbt/atlas (current_release, manifest_revision)"],
    limitation: "navigation.resolve is the browser's dispatcher (no request of its own): the receipt proves the landing and the card, not a server row for this target" });
  await context.close();
});

test("QE-P20A-library: Indicators and Alphas open one dialog listing the session's pins; Open Alpha Import, Open 02 Write and Open 03 Refine open their screens", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");

  const sessionId = await newSession(page, context, `QE-P20A ${NONCE}: the library dialog.`);
  const dialog = page.getByRole("dialog", { name: "Indicators, helpers and alphas" });
  const section = (title: string) => dialog.locator(`section[aria-label='${title}']`);
  const open = async (label: string) => {
    await page.locator(`[data-library-open='${label}']`).click();
    await expect(dialog).toBeVisible();
  };

  /* Nothing pinned yet: the typed absences, and no way to 03. */
  await page.reload();
  await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
  await open("Indicators");
  await expect(section("alphas")).toContainText("no alpha pinned in this session");
  await expect(section("drafts")).toContainText("no draft pinned in this session");
  await expect(dialog.getByRole("button", { name: "Open 03 Refine" })).toHaveCount(0);
  await expect(section("helpers").locator("[data-library-helpers]")).toBeVisible();
  await expect(section("helpers")).toContainText("portal library · NOT_PUBLISHED");
  assertions.push(`01 Indicators, nothing pinned: "no alpha pinned in this session", "no draft pinned in this session", no Open 03 Refine; helpers "${((await section("helpers").locator("[data-library-helpers]").textContent()) ?? "").trim()}"; portal library NOT_PUBLISHED`);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  /* Setup. */
  const made = await context.request.post(`${API}/drafts`, { headers: await headers(context), data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p20a-lib-${NONCE}` } });
  expect(made.status(), await made.text()).toBeLessThan(300);
  const draftId = (await made.json()).draft_id as string;
  const runs = (await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspace}&status=COMPLETED&limit=50`)).items as { run_id: string; binding?: { alpha_id?: string | null } | null }[];
  const run = runs.find((item) => item.binding?.alpha_id);
  expect(run, "a COMPLETED run with an alpha").toBeTruthy();
  const alphaId = run!.binding!.alpha_id!;
  await patchContext(context, sessionId, { pin: [{ ref_kind: "DRAFT", ref: draftId }, { ref_kind: "ALPHA", ref: alphaId }, { ref_kind: "RUN", ref: run!.run_id }] });
  assertions.push(`setup (API, not under test): template draft ${draftId}; pins DRAFT ${draftId}, ALPHA ${alphaId}, RUN ${run!.run_id}`);
  await page.reload();
  await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
  const pins = (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context.pinned_refs as Ref[];
  const expectPins = async (where: string) => {
    await expect(dialog.locator("[data-library-ref='DRAFT']")).toHaveText(`draft · ${draftId}`, { timeout: 30_000 });
    await expect(dialog.locator(`[data-library-ref='ALPHA'][data-library-alpha='${alphaId}'] .v`)).toHaveText(alphaId);
    await expect(dialog.locator(`[data-library-alpha='${alphaId}']`).getByRole("button", { name: "Unpin" })).toBeVisible();
    await expect(dialog.locator("[data-library-ref='RUN']")).toHaveText(`run · ${run!.run_id}open ›`);
    assertions.push(`${where}: the dialog lists draft ${draftId}, alpha ${alphaId}, run ${run!.run_id} = GET snapshot pinned_refs`);
  };
  expect(pins.map((pin) => `${pin.ref_kind}:${pin.ref}`).sort()).toEqual(expect.arrayContaining([`DRAFT:${draftId}`, `ALPHA:${alphaId}`, `RUN:${run!.run_id}`].sort()));

  for (const label of ["Indicators", "Alphas"]) {
    await open(label);
    await expectPins(`01 ${label}`);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }

  /* The three focus buttons. */
  await open("Alphas");
  await dialog.getByRole("button", { name: "Open Alpha Import" }).click();
  await page.waitForURL((url) => url.pathname === "/research/quantbt/alpha-import", { timeout: 30_000 });
  await expect(page.locator("[data-screen='alpha-import']")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-screen='01 Start Research']")).toHaveCount(0);
  assertions.push("Open Alpha Import → /research/quantbt/alpha-import, the Alpha Import screen drawn, nothing carried in the address");
  expect(new URL(page.url()).search).toBe("");

  await page.goto(`${ROOT}/s/${sessionId}`);
  await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
  await open("Indicators");
  await dialog.getByRole("button", { name: "Open 02 Write" }).click();
  await page.waitForURL(new RegExp(`/write/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("textarea[name='Source']")).toBeVisible({ timeout: 60_000 });
  assertions.push(`Open 02 Write → /write/${sessionId}; the pinned draft's Source is open`);

  await page.goto(`${ROOT}/s/${sessionId}`);
  await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
  await open("Alphas");
  await dialog.getByRole("button", { name: "Open 03 Refine" }).click();
  await page.waitForURL(new RegExp(`/refine/${sessionId}$`), { timeout: 30_000 });
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-header-cta] button").first()).toHaveText("Check candidate", { timeout: 60_000 });
  assertions.push(`Open 03 Refine → /refine/${sessionId}; 03 opens on the draft (Check candidate)`);

  /* 05 and 06 use the same dialog. */
  for (const [screen, path] of [["05 Read Results", `${ROOT}/read-results/${sessionId}`], ["06 Next Version", `${ROOT}/next/${sessionId}`]] as const) {
    await page.goto(path);
    await expect(page.locator(`[data-screen='${screen}']`)).toBeVisible({ timeout: 60_000 });
    await expect(page.locator("[data-library-open='Indicators']")).toBeVisible({ timeout: 60_000 });
    await open("Indicators");
    await expectPins(`${screen} Indicators`);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }

  const after = (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context.pinned_refs as Ref[];
  expect(after.map((pin) => `${pin.ref_kind}:${pin.ref}`).sort()).toEqual(pins.map((pin) => `${pin.ref_kind}:${pin.ref}`).sort());
  assertions.push("GET snapshot after the walk: the pins are the ones set up; the dialog changed none");

  writeReceipt({ test_id: "QE-P20A-library", mapped_requirement_ids: ["QF-SH-36"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload() and fresh page loads: the dialog lists the pins from GET snapshot each time", "GET snapshot after the walk: pins unchanged"],
    expected_source_refs: ["GET sessions/{id}/snapshot context.pinned_refs"],
    limitation: "draft and pins through the API; the dialog lists pins only, a library read does not exist (portal library NOT_PUBLISHED); navigation.resolve is the browser's dispatcher (no request of its own)" });
  await context.close();
});
