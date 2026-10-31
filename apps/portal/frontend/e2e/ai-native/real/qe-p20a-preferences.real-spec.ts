/**
 * QF-BE-12 · the reader's own preferences, read and saved from Settings (A2 §13.7; S12-P20). Lane BROWSER_DOMAIN_REAL. Actor: `cell-researcher`, whose preferences nothing else in the real
 * lanes reads; the test ends by writing the revision it found back as a new revision.
 *
 * Settings from the Loop Map head and the shell header opens one dialog. Every group of the label is changed by the person and saved: layout, chart view, default model profile, budget
 * defaults, display. The save is compared with GET preferences, field by field, also after a reload. A second tab that read the older revision is refused (409), says the revision now
 * current and shows it. A budget above today's limit stops at the input's own max, and the server refuses it, nothing stored. Two applied preferences are watched on the screen: `landing` and
 * `context panel`. Chart view changes the chart's initial display: no chart without bars (R5), so that half is the saved value only.
 *
 * Setup through the API (not under test): one session of this person, and the cleanup revision at the end.
 */
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const URL_ = `${API}/preferences`;
const NONCE = `${Date.now().toString(36)}`;
/* The cell's one provider profile (scripted TEST_ADAPTER), as session snapshots name it. */
const ADMITTED_PROFILE = "profile_test_adapter_a";

test.setTimeout(10 * 60_000);

type Values = {
  layout: { context_panel: string | null; details_drawer: string | null; landing: string | null };
  chart_view: { default_range: string | null; price_scale: string | null; volume_pane: string | null };
  model_profile_ref: string | null;
  budget_defaults: { analysis_cpu_ms: number | null; analysis_wall_ms: number | null; analysis_max_bars: number | null; batch_max_nodes: number | null };
  display: { theme: string | null; density: string | null; time_zone: string | null; language: string | null };
};
type Preferences = { user_id: string; seq: number; values: Values; budget_limits: Record<string, number>; budget_effective: Record<string, number | null>; budget_clamped: string[]; model_profile: { state: string; ref: string | null; reason: string | null } };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

const pathOf = (url: string) => new URL(url).pathname;
const field = (dialog: Locator, label: string) => dialog.locator(".an-kv").filter({ has: dialog.page().locator("label.k", { hasText: new RegExp(`^${label}$`) }) }).locator("select, input");

async function openSettings(page: Page): Promise<Locator> {
  await page.locator("[data-open-settings]").first().click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("[data-preferences-form]")).toBeVisible({ timeout: 60_000 });
  return dialog;
}

async function expectForm(dialog: Locator, values: Values) {
  await expect(field(dialog, "context panel")).toHaveValue(values.layout.context_panel ?? "");
  await expect(field(dialog, "details drawer")).toHaveValue(values.layout.details_drawer ?? "");
  await expect(field(dialog, "landing")).toHaveValue(values.layout.landing ?? "");
  await expect(field(dialog, "default range")).toHaveValue(values.chart_view.default_range ?? "");
  await expect(field(dialog, "price scale")).toHaveValue(values.chart_view.price_scale ?? "");
  await expect(field(dialog, "volume pane")).toHaveValue(values.chart_view.volume_pane ?? "");
  await expect(field(dialog, "default model profile")).toHaveValue(values.model_profile_ref ?? "");
  await expect(dialog.locator("[data-budget-field='analysis_cpu_ms'] input")).toHaveValue(values.budget_defaults.analysis_cpu_ms === null ? "" : String(values.budget_defaults.analysis_cpu_ms));
  await expect(dialog.locator("[data-budget-field='analysis_wall_ms'] input")).toHaveValue(values.budget_defaults.analysis_wall_ms === null ? "" : String(values.budget_defaults.analysis_wall_ms));
  await expect(dialog.locator("[data-budget-field='analysis_max_bars'] input")).toHaveValue(values.budget_defaults.analysis_max_bars === null ? "" : String(values.budget_defaults.analysis_max_bars));
  await expect(dialog.locator("[data-budget-field='batch_max_nodes'] input")).toHaveValue(values.budget_defaults.batch_max_nodes === null ? "" : String(values.budget_defaults.batch_max_nodes));
  await expect(field(dialog, "theme")).toHaveValue(values.display.theme ?? "");
  await expect(field(dialog, "density")).toHaveValue(values.display.density ?? "");
  await expect(field(dialog, "time zone")).toHaveValue(values.display.time_zone ?? "");
  await expect(field(dialog, "language")).toHaveValue(values.display.language ?? "");
}

async function save(page: Page, dialog: Locator) {
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && pathOf(r.url()) === `${URL_}/revisions`);
  await dialog.getByRole("button", { name: "Save preferences" }).click();
  return posted;
}

test("QE-P20A-preferences: Settings reads and saves every group of the reader's preferences; a stale tab and an out-of-limit budget are refused in words; landing and context panel apply", async ({ browser }) => {
  const actor = "cell-researcher" as const;
  const context = await signedIn(browser, actor);
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const found = await getJson<Preferences>(context, URL_);
  let head = found;
  let staleEntries: ReturnType<typeof observe>["entries"] = [];

  /* Setup (API, not under test): a session of this person on fresh volumes, for the landing preference. */
  const made = await context.request.post(`${API}/sessions`, { headers: await headers(context), data: { title: `QE-P20A ${NONCE} landing`, mode: "ASK", idempotency_key: `p20a-pref-s-${NONCE}` } });
  expect(made.status(), await made.text()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): session ${(await made.json()).session.session_id} of ${actor}`);

  try {
    /* Read: the form shows the server's revision. */
    await page.goto(ROOT);
    await expect(page.locator("[data-screen='00 Loop Map']")).toBeVisible({ timeout: 60_000 });
    let dialog = await openSettings(page);
    await expect(dialog.locator("[data-preferences-revision]")).toContainText(`revision ${found.seq}`);
    await expect(dialog.locator("[data-preferences-grants]")).toContainText("grants NONE");
    await expectForm(dialog, found.values);
    await expect(dialog.locator("[data-budget-field='analysis_cpu_ms']")).toContainText(`limit ${found.budget_limits.analysis_cpu_ms}`);
    assertions.push(`Loop Map › Settings: revision ${found.seq}, the form equals GET preferences field by field, limits as the server publishes them; "grants NONE" is said`);

    /* Save: every group changes. */
    const cpu = Math.max(1, (found.values.budget_defaults.analysis_cpu_ms ?? found.budget_limits.analysis_cpu_ms!) - 1);
    const nodes = found.values.budget_defaults.batch_max_nodes === 2 ? 3 : 2;
    const wanted: Values = {
      layout: { context_panel: "OPEN", details_drawer: found.values.layout.details_drawer === "OPEN" ? "CLOSED" : "OPEN", landing: "LOOP_MAP" },
      chart_view: { default_range: found.values.chart_view.default_range === "1M" ? "3M" : "1M", price_scale: found.values.chart_view.price_scale === "LOG" ? "LINEAR" : "LOG", volume_pane: found.values.chart_view.volume_pane === "HIDDEN" ? "SHOWN" : "HIDDEN" },
      model_profile_ref: found.values.model_profile_ref === ADMITTED_PROFILE ? null : ADMITTED_PROFILE,
      budget_defaults: { ...found.values.budget_defaults, analysis_cpu_ms: cpu, batch_max_nodes: nodes },
      display: { theme: found.values.display.theme === "DARK" ? "LIGHT" : "DARK", density: found.values.display.density === "COMPACT" ? "COMFORTABLE" : "COMPACT", time_zone: found.values.display.time_zone === "UTC" ? "LOCAL" : "UTC", language: "en" },
    };
    await field(dialog, "context panel").selectOption(wanted.layout.context_panel!);
    await field(dialog, "details drawer").selectOption(wanted.layout.details_drawer!);
    await field(dialog, "landing").selectOption(wanted.layout.landing!);
    await field(dialog, "default range").selectOption(wanted.chart_view.default_range!);
    await field(dialog, "price scale").selectOption(wanted.chart_view.price_scale!);
    await field(dialog, "volume pane").selectOption(wanted.chart_view.volume_pane!);
    await field(dialog, "default model profile").fill(`p20a.profile.${NONCE}`);
    await dialog.locator("[data-budget-field='analysis_cpu_ms'] input").fill(String(cpu));
    await dialog.locator("[data-budget-field='batch_max_nodes'] input").fill(String(nodes));
    await field(dialog, "theme").selectOption(wanted.display.theme!);
    await field(dialog, "density").selectOption(wanted.display.density!);
    await field(dialog, "time zone").selectOption(wanted.display.time_zone!);
    await field(dialog, "language").selectOption(wanted.display.language!);
    expect((await getJson<Preferences>(context, URL_)).seq, "nothing saved before Save").toBe(found.seq);

    /* A profile this person is not admitted to is refused: a preference never grants one. */
    const notAdmitted = await save(page, dialog);
    const notAdmittedBody = await notAdmitted.json();
    expect(notAdmitted.status(), JSON.stringify(notAdmittedBody).slice(0, 300)).toBe(409);
    expect(notAdmittedBody.error.code).toBe("PROVIDER_PROFILE_NOT_ADMITTED");
    const refusedLine = dialog.locator("[data-preferences-outcome='refused']");
    await expect(refusedLine).toHaveText("PROVIDER_PROFILE_NOT_ADMITTED · this model profile is not admitted for you in this workspace · nothing was saved", { timeout: 30_000 });
    expect((await getJson<Preferences>(context, URL_)).seq, "nothing stored").toBe(found.seq);
    assertions.push(`an unadmitted model profile → POST revisions 409; "${((await refusedLine.textContent()) ?? "").trim()}"; GET preferences still revision ${found.seq}: a preference grants nothing`);

    await field(dialog, "default model profile").fill(wanted.model_profile_ref ?? "");
    const saved = await save(page, dialog);
    const savedBody = await saved.json();
    expect(saved.status(), JSON.stringify(savedBody).slice(0, 300)).toBe(201);
    const sent = saved.request().postDataJSON() as { expected_seq: number; values: Values; idempotency_key: string };
    expect(sent.expected_seq).toBe(found.seq);
    expect(sent.values).toEqual(wanted);
    await expect(dialog.locator("[data-preferences-outcome='saved']")).toContainText(`saved · revision ${found.seq + 1}`, { timeout: 30_000 });
    head = await getJson<Preferences>(context, URL_);
    expect(head.seq).toBe(found.seq + 1);
    expect(head.values).toEqual(wanted);
    assertions.push(`layout, chart view, model profile, budget defaults and display changed in the form; GET preferences before Save still revision ${found.seq}; Save → POST revisions ${saved.status()} expected_seq ${found.seq} with those values; "saved · revision ${head.seq}"; GET preferences revision ${head.seq} equals what was sent`);
    expect(head.budget_effective.analysis_cpu_ms).toBe(cpu);
    expect(head.model_profile.ref).toBe(wanted.model_profile_ref);
    await expect(dialog.locator("[data-budget-field='analysis_cpu_ms']")).toContainText(`in use ${cpu}`);
    const profileLine = ((await dialog.locator("[data-model-profile-state]").textContent()) ?? "").trim();
    expect(profileLine).toContain(head.model_profile.state);
    if (wanted.model_profile_ref !== null) expect(head.model_profile.state).toBe("ADMITTED");
    assertions.push(`budget_effective ${cpu} = "in use ${cpu}"; model profile ${wanted.model_profile_ref} stored, state ${head.model_profile.state} ("${profileLine.slice(0, 120)}")`);

    await page.reload();
    await expect(page.locator("[data-screen='00 Loop Map']")).toBeVisible({ timeout: 60_000 });
    dialog = await openSettings(page);
    await expect(dialog.locator("[data-preferences-revision]")).toContainText(`revision ${head.seq}`);
    await expectForm(dialog, wanted);
    assertions.push(`page.reload(), Settings: revision ${head.seq}, the form holds every saved field`);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    /* The other opener; context panel = OPEN applied at module entry. */
    await page.goto(`${ROOT}/start`);
    await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("tab", { name: "Context" })).toHaveAttribute("aria-selected", "true", { timeout: 30_000 });
    assertions.push("context panel OPEN: 01 opens with the Context tab selected");
    dialog = await openSettings(page);
    await expectForm(dialog, wanted);
    assertions.push("the shell header's Settings on 01 opens the same dialog with the same values");

    /* A second tab holds this revision. */
    const stale = await context.newPage();
    staleEntries = observe(stale).entries;
    await stale.goto(ROOT);
    await expect(stale.locator("[data-screen='00 Loop Map']")).toBeVisible({ timeout: 60_000 });
    const staleDialog = await openSettings(stale);
    await expect(staleDialog.locator("[data-preferences-revision]")).toContainText(`revision ${head.seq}`);

    /* landing = LAST_SESSION, context panel COLLAPSED, from the first tab. */
    const next: Values = { ...wanted, layout: { ...wanted.layout, context_panel: "COLLAPSED", landing: "LAST_SESSION" } };
    await field(dialog, "context panel").selectOption("COLLAPSED");
    await field(dialog, "landing").selectOption("LAST_SESSION");
    const savedAgain = await save(page, dialog);
    expect(savedAgain.status()).toBe(201);
    await expect(dialog.locator("[data-preferences-outcome='saved']")).toContainText(`saved · revision ${head.seq + 1}`, { timeout: 30_000 });
    const previous = head;
    head = await getJson<Preferences>(context, URL_);
    expect(head.values).toEqual(next);

    /* The stale tab. */
    await field(staleDialog, "density").selectOption(wanted.display.density === "COMPACT" ? "COMFORTABLE" : "COMPACT");
    const refused = await save(stale, staleDialog);
    const refusedBody = await refused.json();
    expect(refused.status(), JSON.stringify(refusedBody).slice(0, 300)).toBe(409);
    expect(refusedBody.error.code).toBe("AI_NATIVE_PREFERENCES_REVISION_CONFLICT");
    const conflict = staleDialog.locator("[data-preferences-outcome='conflict']");
    await expect(conflict).toContainText(`revision now ${head.seq}`, { timeout: 30_000 });
    await expect(conflict).toContainText("your unsaved choices were not applied");
    await expectForm(staleDialog, next);
    expect((await getJson<Preferences>(context, URL_)).seq).toBe(head.seq);
    assertions.push(`a second tab that read revision ${previous.seq}, Save → POST revisions 409 AI_NATIVE_PREFERENCES_REVISION_CONFLICT; "${((await conflict.textContent()) ?? "").trim()}"; the tab's form now shows revision ${head.seq}'s values; GET preferences unchanged`);

    /* Over today's limit. */
    await page.keyboard.press("Escape");
    const limit = head.budget_limits.batch_max_nodes!;
    const nodesInput = staleDialog.locator("[data-budget-field='batch_max_nodes'] input");
    await nodesInput.fill(String(limit + 1));
    const postsBefore = staleEntries.filter((entry) => entry.method === "POST").length;
    await staleDialog.getByRole("button", { name: "Save preferences" }).click();
    const validity = await nodesInput.evaluate((node) => { const input = node as HTMLInputElement; return { overflow: input.validity.rangeOverflow, message: input.validationMessage }; });
    expect(validity.overflow).toBe(true);
    expect(validity.message.length).toBeGreaterThan(0);
    await expect(staleDialog.locator("[data-preferences-outcome='refused']")).toHaveCount(0);
    expect(staleEntries.filter((entry) => entry.method === "POST").length, "the browser stopped the submit").toBe(postsBefore);
    assertions.push(`batch_max_nodes ${limit + 1} (limit ${limit}) on the screen: the input's own max stops the submit ("${validity.message}"), no POST; the dialog's 422 line is not reachable from the screen (DEFECTS.md D2)`);
    /* Labelled API probe: a limit below the schema's hard ceiling answers 422 with the field; a limit at the ceiling is refused by the schema first (400). The branch is said. */
    const probes: string[] = [];
    let named = false;
    for (const key of ["analysis_cpu_ms", "analysis_wall_ms", "analysis_max_bars", "batch_max_nodes"] as const) {
      const fieldLimit = head.budget_limits[key]!;
      const over = await context.request.post(`${URL_}/revisions`, { headers: await headers(context), data: { expected_seq: head.seq, values: { ...head.values, budget_defaults: { ...head.values.budget_defaults, [key]: fieldLimit + 1 } }, idempotency_key: `p20a-pref-over-${key}-${NONCE}` } });
      const overBody = await over.json();
      expect([400, 422], JSON.stringify(overBody).slice(0, 300)).toContain(over.status());
      if (over.status() === 422) {
        named = true;
        expect(overBody.error.code).toBe("AI_NATIVE_PREFERENCE_OUT_OF_LIMIT");
        expect(overBody.error.details ?? overBody.details).toMatchObject({ field_path: `budget_defaults.${key}`, limit: fieldLimit });
      } else {
        expect(overBody.error.code).toBe("AI_NATIVE_PREFERENCES_INVALID");
      }
      probes.push(`${key} ${fieldLimit + 1} → ${over.status()} ${overBody.error.code}`);
    }
    expect((await getJson<Preferences>(context, URL_)).seq, "nothing stored").toBe(head.seq);
    assertions.push(`labelled API probe, not the screen: each budget field one above today's limit: ${probes.join("; ")}; ${named ? "the 422 names the field and the limit" : "branch: every limit is at the schema ceiling on this cell, so none reaches the 422 that names a field"}; GET preferences still revision ${head.seq}`);
    await stale.close();

    /* landing = LAST_SESSION applies once, on an entry that begins at the Loop Map. */
    const sessions = await getJson<{ items: { session_id: string }[] }>(context, `${API}/sessions`);
    expect(sessions.items.length, "setup left a session of this person").toBeGreaterThan(0);
    const newest = sessions.items[0]!.session_id;
    await page.goto(ROOT);
    await page.waitForURL(new RegExp(`/s/${newest}$`), { timeout: 60_000 });
    await expect(page.locator("[data-screen='01 Start Research']")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("tab", { name: "Conversation" })).toHaveAttribute("aria-selected", "true");
    await page.getByRole("link", { name: "Loop Map" }).first().click();
    await page.waitForURL((url) => url.pathname === ROOT, { timeout: 30_000 });
    await expect(page.locator("[data-screen='00 Loop Map']")).toBeVisible({ timeout: 30_000 });
    assertions.push(`landing LAST_SESSION: an entry at the Loop Map opens the newest readable session ${newest} (GET sessions); going back to the Loop Map inside the module stays there; context panel COLLAPSED: the Conversation tab`);

    /* Not a grant: the admin's own preferences did not move, and another user cannot address these. */
    const admin = await signedIn(browser, "cell-admin");
    const adminRead = await getJson<Preferences>(admin, URL_);
    expect(adminRead.user_id, "another user's own row").not.toBe(head.user_id);
    expect(adminRead.seq === head.seq && JSON.stringify(adminRead.values) === JSON.stringify(head.values), "another user's row is not this one").toBe(false);
    await admin.close();
    assertions.push("the admin's GET preferences answers another user's own row: per user");
  } finally {
    /* Cleanup (API, not under test): the revision this test found, written as a new revision, so a later entry of this actor lands on the Loop Map. */
    const current = await getJson<Preferences>(context, URL_);
    const restored = await context.request.post(`${URL_}/revisions`, { headers: await headers(context), data: { expected_seq: current.seq, values: found.values, idempotency_key: `p20a-pref-restore-${NONCE}` } });
    expect(restored.status(), await restored.text()).toBe(201);
  }

  const last = await getJson<Preferences>(context, URL_);
  expect(last.values).toEqual(found.values);
  assertions.push(`cleanup (API, not under test): revision ${last.seq} holds the values this test found`);

  writeReceipt({ test_id: "QE-P20A-preferences", mapped_requirement_ids: ["QF-BE-12"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: [actor, "cell-admin"], actor_roles: ["USER", "ADMIN"], provider_mode: "OFF", assertions, network: [...network.entries, ...staleEntries], canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload(): Settings reads the saved revision from the server", "GET preferences after each Save, after the 409 and after the 422"],
    expected_source_refs: ["GET preferences (values, seq, budget_limits, budget_effective, model_profile)", "POST preferences/revisions responses"],
    blocked_by: "R5 · chart_view price scale and default range change the chart's initial display: no chart without bars, so only their saved value is proven",
    limitation: "chart view applied is not driven (R5); the model-profile pre-fill on the provider switch needs a session with no profile bound, and the cell binds the only admitted one, so it is not driven; the dialog's 422 line is not reachable from the screen (the input's max stops the submit, D2), the 422 itself is an API probe; budget defaults and display are saved, not applied, as the dialog says; the last write is an API cleanup" });
  await context.close();
});
