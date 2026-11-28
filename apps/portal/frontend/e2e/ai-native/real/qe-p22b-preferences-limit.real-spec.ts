/**
 * QF-BE-12, F42 · Settings reaches the server's refusals of a budget default (S12-P22B). Lane BROWSER_DOMAIN_REAL. Actor `cell-researcher`. Needs the images with the S12-P22B fix: on an older cell the input's own max stops the submit.
 *
 * What each test needs from the cell:
 *  - `QE-P22B-preferences-400` runs on any cell. A value above the schema ceiling (batch_max_nodes, ceiling 9) answers 400 AI_NATIVE_PREFERENCES_INVALID, which names no field: the line names the code once, and the field and
 *    the limit the form read from GET preferences.
 *  - `QE-P22B-preferences-422` needs `AI_NATIVE_BATCH_MAX_NODES` lowered for this one run, to any value from 1 to 8. Suggested: 4. On the default cell every limit equals the schema ceiling, so no POST can reach the 422; the
 *    test then fails on its first assertion and says so. The limit is read from GET preferences, never assumed. Two steps, because `cell.sh flag` takes FEATURE_AI_NATIVE_* only and the cell's overlay does not pass this variable
 *    to control-api: a line in cell.env, plus `AI_NATIVE_BATCH_MAX_NODES: ${AI_NATIVE_BATCH_MAX_NODES:-9}` under the control-api `environment` of compose.ai-native-cell.yaml in the export; then `cell.sh up`, and both back afterwards.
 *
 * Not reachable on the cell, so not driven: chart_view applied (R5, no bars), and the model-profile pre-fill (the cell has one admitted profile, always bound, so the provider switch is not drawn, QE-P19A-provider).
 *
 * Setup through the API (not under test): the cleanup revision.
 */
import { expect, test, type BrowserContext, type Locator, type Page, type Response } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const URL_ = "/api/v1/quantbt/ai-native/preferences";
const NONCE = `${Date.now().toString(36)}`;
const FIELD = "batch_max_nodes";
const FIELD_PATH = `budget_defaults.${FIELD}`;
/** `AI_NATIVE_PREFERENCE_BUDGET_CEILINGS.batch_max_nodes` of the save schema. */
const CEILING = 9;

test.setTimeout(6 * 60_000);

type Preferences = { seq: number; values: { budget_defaults: Record<string, number | null> } & Record<string, unknown>; budget_limits: Record<string, number> };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function read(context: BrowserContext): Promise<Preferences> {
  const response = await context.request.get(URL_);
  expect(response.status(), `GET ${URL_}`).toBe(200);
  return (await response.json()) as Preferences;
}
async function openSettings(page: Page): Promise<Locator> {
  await page.goto(ROOT);
  await page.locator("[data-open-settings]").first().click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog.locator("[data-preferences-form]")).toBeVisible({ timeout: 60_000 });
  return dialog;
}
const input = (dialog: Locator) => dialog.locator(`[data-budget-field='${FIELD}'] input`);

/** The person types a value and presses Save; the POST must leave the browser. */
async function save(page: Page, dialog: Locator, value: number): Promise<Response> {
  await input(dialog).fill(String(value));
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${URL_}/revisions`, { timeout: 30_000 });
  await dialog.getByRole("button", { name: "Save preferences" }).click();
  return posted;
}

test("QE-P22B-preferences-400: a value above the schema ceiling reaches the server; the 400 reads with its code once, the field and the limit; nothing is stored", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const found = await read(context);
  const limit = found.budget_limits[FIELD]!;
  const dialog = await openSettings(page);
  const answer = await save(page, dialog, CEILING + 1);
  expect(answer.status()).toBe(400);
  expect((await answer.json()).error.code).toBe("AI_NATIVE_PREFERENCES_INVALID");
  const line = dialog.locator("[data-preferences-outcome='refused']");
  await expect(line).toHaveText(`AI_NATIVE_PREFERENCES_INVALID · the preferences were refused as sent · nothing was saved · ${FIELD_PATH} · today's limit ${limit}`, { timeout: 30_000 });
  const after = await read(context);
  expect(after.seq, "nothing stored").toBe(found.seq);
  const again = await openSettings(page); /* a full page load */
  await expect(input(again)).toHaveValue(found.values.budget_defaults[FIELD] === null ? "" : String(found.values.budget_defaults[FIELD]));
  writeReceipt({ test_id: "QE-P22B-preferences-400", mapped_requirement_ids: ["QF-BE-12", "F42"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "OFF", network: network.entries, canonical_run_refs: [],
    assertions: [`Settings: ${FIELD} ${CEILING + 1} (limit ${limit} from GET preferences) → Save → POST left the browser → 400 AI_NATIVE_PREFERENCES_INVALID; the line names the code once, ${FIELD_PATH} and today's limit ${limit}; GET preferences seq ${after.seq} unchanged`],
    persistence_assertion_refs: ["a full page load: Settings reads the revision found, not the refused value"],
    expected_source_refs: ["GET preferences (budget_limits, seq)", "POST preferences/revisions answer"],
    limitation: "the field and limit on this line are the form's own read, because the 400 names neither; the 422 is the other test" });
  await context.close();
});

test("QE-P22B-preferences-422: with the limit lowered, Settings sends a value above it; the 422 line names field_path and the limit; a value at the limit saves", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const found = await read(context);
  const limit = found.budget_limits[FIELD]!;
  expect(limit, `this test needs AI_NATIVE_BATCH_MAX_NODES lowered below ${CEILING} on the cell (see the header); today's limit is ${limit}`).toBeLessThan(CEILING);
  try {
    const dialog = await openSettings(page);
    const answer = await save(page, dialog, limit + 1);
    expect(answer.status()).toBe(422);
    const body = await answer.json();
    expect(body.error.code).toBe("AI_NATIVE_PREFERENCE_OUT_OF_LIMIT");
    expect(body.error.details ?? body.details).toMatchObject({ field_path: FIELD_PATH, limit });
    await expect(dialog.locator("[data-preferences-outcome='refused']")).toHaveText(`AI_NATIVE_PREFERENCE_OUT_OF_LIMIT · a budget default is above today's limit · nothing was saved · ${FIELD_PATH} · today's limit ${limit}`, { timeout: 30_000 });
    expect((await read(context)).seq, "nothing stored").toBe(found.seq);
    assertions.push(`Settings: ${FIELD} ${limit + 1} → Save → 422 AI_NATIVE_PREFERENCE_OUT_OF_LIMIT with field_path ${FIELD_PATH}, limit ${limit}; the line says both; GET preferences seq unchanged`);

    const saved = await save(page, dialog, limit);
    expect(saved.status(), await saved.text().catch(() => "")).toBe(201);
    await expect(dialog.locator("[data-preferences-outcome='saved']")).toContainText(`saved · revision ${found.seq + 1}`, { timeout: 30_000 });
    const stored = await read(context);
    expect(stored.values.budget_defaults[FIELD]).toBe(limit);
    await expect(input(await openSettings(page))).toHaveValue(String(limit)); /* a full page load */
    assertions.push(`${FIELD} ${limit} → 201, revision ${stored.seq}; GET preferences and the form after a reload read ${limit}`);
  } finally {
    /* Cleanup (API, not under test). */
    const current = await read(context);
    if (current.seq !== found.seq) {
      const restored = await context.request.post(`${URL_}/revisions`, { headers: await headers(context), data: { expected_seq: current.seq, values: found.values, idempotency_key: `p22b-pref-restore-${NONCE}` } });
      expect(restored.status(), await restored.text()).toBe(201);
    }
  }
  writeReceipt({ test_id: "QE-P22B-preferences-422", mapped_requirement_ids: ["QF-BE-12", "F42"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-researcher"], actor_roles: ["USER"], provider_mode: "OFF", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["GET preferences after the 422 and after the save", "a full page load: Settings reads the saved value"],
    expected_source_refs: ["GET preferences (budget_limits, seq, values)", "POST preferences/revisions answers"],
    limitation: "needs AI_NATIVE_BATCH_MAX_NODES lowered for this run (cell env), a limit lowered on purpose. chart_view applied (R5) and the model-profile pre-fill (one admitted profile on the cell) are not driven" });
  await context.close();
});
