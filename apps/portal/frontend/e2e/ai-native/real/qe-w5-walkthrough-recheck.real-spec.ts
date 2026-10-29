/**
 * Clear-flow walk-through re-check on the cell (REAL_BROWSER_E2E_REPORT.md
 * "Clear-flow walk-through", A2 §11.4; S12-P11 w5): the items that may lead the
 * person to a wrong action.
 *
 *   #8   02 / 05 toolbar `Check` and `Run with QuantBT` only navigate (observed, recorded)
 *   #13  04 dataset / symbol / timeframe are free text (observed, recorded)
 *   #25  06 offers `Register 1.0.0` on a template draft that has no alpha id
 *        (asserted: Register is disabled with the reason; 06 sends no alpha id and
 *        the server answers 422 REGISTRATION_ALPHA_ID_INVALID; fixed in the FE
 *        sandbox, so this step passes only on a rebuilt cell)
 *   #26  390 px: 00 scrolls sideways; 01 / 02 composer partly off screen (measured and reported: A2 §11.5 approves
 *        1280 / 1440 / 1680 and no smaller viewport, so #26 is a design request, not a failed check; QE-T046 holds the three)
 *
 * Every step is the person's click or typing; nothing goes through the API but
 * read-backs. Lane BROWSER_DOMAIN_REAL (no run is made). #8 and #13 are design
 * items the walk-through recorded (CLARITY); the spec reports whether they still
 * reproduce and does not fail on them.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type Page } from "@playwright/test";

import { ROOT, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");

test.setTimeout(20 * 60_000);

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

/** Non-GET /api requests the page sends while `act` runs (a click that only navigates sends none). */
async function writesDuring(page: Page, act: () => Promise<void>): Promise<string[]> {
  const writes: string[] = [];
  const listener = (request: { method: () => string; url: () => string }) => {
    const path = new URL(request.url()).pathname;
    if (request.method() !== "GET" && path.startsWith("/api/")) writes.push(`${request.method()} ${path}`);
  };
  page.on("request", listener);
  try {
    await act();
    await page.waitForTimeout(1_500);
  } finally {
    page.off("request", listener);
  }
  return writes;
}

test("QE-W5 walk-through re-check: #8 toolbar Check / Run, #13 04 free-text data fields, #25 Register on a template draft without alpha id, #26 390 px", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const findings: string[] = [];
  const verdict: Record<string, string> = {};

  /* A BUILD session on 02, started by the person's first Send; Start from template makes a draft with no alpha id. */
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await send(page, `QE-W5 ${NONCE}: walk-through re-check.`);
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const created = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/drafts"));
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Start from template" }).click();
  const draft = await (await created).json();
  expect(draft.alpha_id).toBeNull();
  const draftId = draft.draft_id as string;
  /* Unique bytes of this pass (the template's own bytes may already be registered elsewhere); the declared version stays 1.0.0. */
  const editor = page.locator("textarea[name='Source']");
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await editor.fill(unitWeight(TEMPLATE).replace('"""Minimal valid imported alpha', `"""QE-W5 ${NONCE} · minimal valid imported alpha`));
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled({ timeout: 20_000 });
  const savedResponse = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/drafts\/[^/]+\/revisions$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect((await savedResponse).status()).toBeLessThan(300);
  await expect(page.locator("[data-buffer-state='SAVED']")).toBeVisible();
  assertions.push(`02: Build + first Send → ${sessionId}; Start from template → ${draftId} (alpha_id null); typed the template with a nonce docstring, Save → SAVED (declared version 1.0.0)`);

  /* #8 · the 02 editor toolbar: Check and Run with QuantBT. */
  const toolbar = page.getByRole("group", { name: "Editor toolbar" });
  const check02 = toolbar.getByRole("button", { name: "Check", exact: true });
  const check02Title = (await check02.getAttribute("title")) ?? "";
  const check02Writes = await writesDuring(page, async () => {
    await check02.click();
    await page.waitForURL(new RegExp(`/refine/${sessionId}$`), { timeout: 30_000 });
  });
  await page.goto(`${ROOT}/write/${sessionId}`);
  const run02 = page.getByRole("group", { name: "Editor toolbar" }).getByRole("button", { name: "Run with QuantBT" });
  await expect(run02).toBeVisible({ timeout: 30_000 });
  const run02Title = (await run02.getAttribute("title")) ?? "";
  const run02Writes = await writesDuring(page, async () => {
    await run02.click();
    await page.waitForURL(new RegExp(`/verify/${sessionId}$`), { timeout: 30_000 });
  });
  /* The same toolbar on read-only 05. */
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 30_000 });
  const results = page.getByRole("group", { name: "Results toolbar" });
  let on05 = "the 05 Results toolbar is not drawn without a run";
  if ((await results.count()) > 0) {
    const check05 = results.getByRole("button", { name: "Check", exact: true });
    const check05Writes = await writesDuring(page, async () => {
      await check05.click();
      await page.waitForURL(new RegExp(`/refine/${sessionId}$`), { timeout: 30_000 });
    });
    on05 = `05 Results toolbar shows Check → opened 03 (writes ${check05Writes.length})`;
  }
  const onlyNavigate = check02Writes.length === 0 && run02Writes.length === 0;
  verdict["#8"] = onlyNavigate ? "REPRODUCES" : "DOES_NOT_REPRODUCE";
  assertions.push(`#8 ${verdict["#8"]}: 02 toolbar "Check" → only opened 03 Refine (writes ${check02Writes.length}; the name says Check, the title says "${check02Title.slice(0, 80)}"); "Run with QuantBT" → only opened 04 Verify (writes ${run02Writes.length}; title "${run02Title.slice(0, 80)}"); ${on05}`);

  /* #25 · Check the template draft on 03 (the person's click), then 06's header CTA. */
  await page.goto(`${ROOT}/refine/${sessionId}`);
  const cta03 = page.locator("[data-header-cta] button").first();
  await expect(cta03).toHaveText("Check candidate", { timeout: 60_000 });
  const checked = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/authoring/validations"));
  await cta03.click();
  const validation = await (await checked).json();
  expect(validation.outcome, JSON.stringify(validation).slice(0, 300)).toBe("PASS");
  await expect(cta03).toHaveText("Review registration", { timeout: 30_000 });
  await cta03.click();
  const review = page.locator("[data-refine-card='review']");
  await expect(review).toBeVisible();
  const asks03 = await review.getByRole("textbox", { name: "Alpha id" }).count();
  assertions.push(`03: Check candidate → PASS ${validation.validation_id}; Review registration asks for the alpha id: ${asks03 > 0} (Register DRAFT stays disabled until it is typed)`);

  await page.goto(`${ROOT}/next/${sessionId}`);
  await expect(page.locator("[data-screen='06 Next Version']")).toBeVisible({ timeout: 30_000 });
  const register = page.locator("[data-header-cta] button").first();
  await expect(register).toHaveText(/^Register /, { timeout: 60_000 });
  /* The registration affordance and the validation record settle after the snapshot read. */
  await page.waitForTimeout(3_000);
  const registerLabel = ((await register.textContent()) ?? "").trim();
  const registerEnabled = await register.isEnabled();
  const registerReason = registerEnabled ? "" : await register.evaluate((el) => document.getElementById(el.getAttribute("aria-describedby") ?? "")?.textContent?.trim() ?? el.getAttribute("title") ?? "");
  let dialogLine = "dialog not opened (Register disabled)";
  if (registerEnabled) {
    /* What the walk-through saw: the dialog it opens has no alpha id field; it is closed with Escape, nothing is registered. */
    const regWrites = await writesDuring(page, async () => {
      await register.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: registerLabel });
      await expect(dialog).toBeVisible();
      const fields = await dialog.getByRole("textbox").count();
      const focusInside = await page.evaluate(() => document.activeElement?.closest("[role=dialog]") !== null);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(register).toBeFocused();
      dialogLine = `dialog "${registerLabel}" opened by keyboard (focus inside ${focusInside}), ${fields} text field(s) (no alpha id field), Escape closed it, focus back on the trigger`;
    });
    expect(regWrites, "opening and closing the Register dialog writes nothing").toEqual([]);
  }
  verdict["#25"] = registerEnabled ? "REPRODUCES" : /alpha id/.test(registerReason) ? "FIXED" : "DOES_NOT_REPRODUCE";
  assertions.push(`#25 ${verdict["#25"]}: 06 header "${registerLabel}" ${registerEnabled ? "enabled" : `disabled · "${registerReason}"`} for ${draftId} (alpha_id null); ${dialogLine}`);
  if (registerEnabled) findings.push(`#25: 06 offers "${registerLabel}" on ${draftId} with no alpha id; 06 sends none, so registration is refused 422 REGISTRATION_ALPHA_ID_INVALID (fixed in the FE sandbox: disabled with the reason)`);
  await page.reload();
  await expect(page.locator("[data-header-cta] button").first()).toHaveText(registerLabel, { timeout: 60_000 });
  const reread = await (await context.request.get(`${API}/drafts/${draftId}`)).json();
  expect(reread.alpha_id).toBeNull();
  expect(reread.registration?.state ?? "NOT_REGISTERED").toBe("NOT_REGISTERED");
  assertions.push(`after reload 06 shows "${registerLabel}" again; GET drafts/${draftId}: alpha_id null, registration ${reread.registration?.state ?? "not published"}`);

  /* #13 · 04 cold picker → Prepare experiment on a registered version → the plan inputs the person types. */
  await page.goto(`${ROOT}/verify/${sessionId}`);
  const pickRow = page.locator("[data-verify-picker] [data-pick-version]").filter({ has: page.getByRole("button", { name: "Prepare experiment" }) }).first();
  await expect(pickRow).toBeVisible({ timeout: 60_000 });
  const versionId = await pickRow.getAttribute("data-pick-version");
  const prepared = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/experiments"));
  await pickRow.getByRole("button", { name: "Prepare experiment" }).click();
  const experiment = await (await prepared).json();
  const experimentId = (experiment.experiment?.experiment_id ?? experiment.experiment_id) as string;
  const form = page.locator("fieldset[data-plan-inputs]");
  await expect(form).toBeVisible({ timeout: 60_000 });
  const fields: string[] = [];
  let freeText = 0;
  for (const name of ["dataset_id", "symbol", "timeframe"]) {
    const field = form.locator(`[data-plan-input='${name}']`);
    const shape = await field.evaluate((el) => ({ tag: el.tagName.toLowerCase(), type: el.getAttribute("type") ?? "text", list: el.getAttribute("list") }));
    const role = (await form.getByRole("combobox", { name }).count()) > 0 ? "combobox" : (await form.getByRole("textbox", { name }).count()) > 0 ? "textbox" : "other";
    if (shape.tag === "input" && shape.type === "text" && shape.list === null) freeText += 1;
    fields.push(`${name}: <${shape.tag} type=${shape.type}${shape.list ? ` list=${shape.list}` : ""}> role ${role}`);
  }
  verdict["#13"] = freeText === 3 ? "REPRODUCES" : freeText === 0 ? "DOES_NOT_REPRODUCE" : "PARTLY";
  assertions.push(`#13 ${verdict["#13"]}: 04 Pick a registered version → Prepare experiment on ${versionId} → ${experimentId}; plan inputs ${fields.join(" · ")}`);
  await page.reload();
  await expect(page.locator("fieldset[data-plan-inputs]")).toBeVisible({ timeout: 60_000 });
  const snapshot = await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
  expect(snapshot.selected.experiment_id).toBe(experimentId);
  assertions.push(`after reload 04 still offers the plan inputs of ${experimentId} = snapshot selected.experiment_id`);

  /* #26 · 390 × 844: no sideways page scroll on 00 / 01 / 02; the composer and Send inside the width. */
  const narrow = await signedIn(browser, "cell-admin");
  const small = await narrow.newPage();
  await small.setViewportSize({ width: 390, height: 844 });
  observe(small);
  const pages: [string, string, string][] = [["00", ROOT, "00 Loop Map"], ["01 cold", `${ROOT}/start`, "01 Start Research"], ["01", `${ROOT}/s/${sessionId}`, "01 Start Research"], ["02 cold", `${ROOT}/write`, "02 Write Indicator"], ["02", `${ROOT}/write/${sessionId}`, "02 Write Indicator"]];
  const narrowRows: string[] = [];
  for (const [key, path, root] of pages) {
    await small.goto(path);
    await expect(small.locator(`[data-screen='${root}']`)).toBeVisible({ timeout: 60_000 });
    await small.waitForTimeout(2_000);
    const overflow = await small.evaluate(() => ({ scrollWidth: document.scrollingElement!.scrollWidth, innerWidth: window.innerWidth }));
    const row: string[] = [`${key}: scrollWidth ${overflow.scrollWidth} / innerWidth ${overflow.innerWidth}`];
    if (overflow.scrollWidth > overflow.innerWidth) findings.push(`#26 390 px ${key}: page scrolls sideways (${overflow.scrollWidth} > ${overflow.innerWidth})`);
    if (key !== "00") {
      for (const [name, locator] of [["composer", small.getByRole("textbox", { name: "Message" })], ["Send", small.getByRole("button", { name: "Send", exact: true })]] as const) {
        const box = await locator.first().boundingBox();
        const inside = box !== null && box.x >= 0 && box.x + box.width <= overflow.innerWidth + 0.5;
        row.push(`${name} ${box ? `x ${Math.round(box.x)} w ${Math.round(box.width)}` : "no box"}${inside ? "" : " · OUTSIDE"}`);
        if (!inside) findings.push(`#26 390 px ${key}: ${name} outside the 390 px width (${box ? `x ${Math.round(box.x)}, w ${Math.round(box.width)}` : "not laid out"})`);
      }
    }
    narrowRows.push(row.join(" · "));
  }
  await narrow.close();
  verdict["#26"] = findings.some((f) => f.startsWith("#26")) ? "REPRODUCES" : "DOES_NOT_REPRODUCE";
  assertions.push(`#26 ${verdict["#26"]} at 390×844: ${narrowRows.join(" | ")}`);

  /* #26 is measured at a viewport outside the approved set (A2 §11.5), so it is reported in the assertions, never failed here. */
  for (const finding of findings.filter((f) => !f.startsWith("#26"))) expect.soft(finding, "walk-through item that leads to a wrong action").toBe("");
  assertions.push(`verdicts: ${Object.entries(verdict).map(([k, v]) => `${k} ${v}`).join(" · ")}`);
  writeReceipt({ test_id: "QE-W5-walkthrough-recheck",
    actors: ["cell-admin"],
    persistence_assertion_refs: [`page.reload() on 06: "${registerLabel}" is read again from the server`, `GET drafts/${draftId}: alpha_id null, not registered`, `page.reload() on 04: the plan inputs of ${experimentId}; snapshot selected.experiment_id`],
    expected_source_refs: ["POST drafts response (alpha_id null)", "POST authoring/validations response (PASS)", "GET drafts/{id}", "GET sessions/{id}/snapshot (selected.experiment_id)", "the request log of each toolbar click (no write sent)"],
    mapped_requirement_ids: [], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries,
    limitation: "a re-check of walk-through items #8 #13 #25 #26 (A2 §11.4), not a QE-T row; #8 and #13 are recorded design items (CLARITY) and #26 is measured at 390 px, outside the approved viewports 1280 / 1440 / 1680 (A2 §11.5), so all three are reported, not failed; #25 asserts the FE fix of this wave (passes only on a rebuilt cell); the first Send's reply is the scripted TEST_ADAPTER and is not used" });
  await context.close();
});
