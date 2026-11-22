/**
 * AI Native lane · the S11-F2 journeys (CA-03 / CA-04 / CA-05) as walkers.
 *
 * Same rules as `journeys.ts`: a state is expected only after the stub served
 * it (nothing optimistic); each walker runs in `vs-s11f2.spec.ts` at 1280 /
 * 1440 / 1680 and in `a11y.spec.ts` with axe at every settled state.
 */
import { expect, type Page } from "@playwright/test";

import { type Journey, ROOT, screenRoot, until } from "./harness";
import { DR, SID } from "../../src/features/ai-native/__tests__/fixtures";

import { cta, go, SCREEN } from "./journeys";
import { pathBState } from "./sc-s11";
import { chooseSlowElsewhere, expireFailElsewhere, refineS11F2, s11f2ImportScenario, s11f2RefineScenario } from "./sc-s11f2";

async function openTab(page: Page, name: string): Promise<void> {
  const tab = page.getByRole("tab", { name, exact: true });
  if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click();
}

const SAMPLE_PREVIEW = "pv_td2ohvltnssn43ftnpdn"; // `user_selected.preview_id` of the template contract sample
const FAIL_RECEIPT = "gr_03bd222551"; // `upstream_gates.gate_receipt_id` of the validation-latest.fail sample
const FAIL_VALIDATION = "val_l5sxkbjbhdfjdkxpmvuu";

/* ================================================================ 02 import + declared label */

/**
 * S11-F2 · 02 (CA-03): the cold entry's `Import source` is the cold-entry
 * read's `navigation.resolve` and opens the Alpha Import route without a
 * write; a drafted source's head names its parse state as declared
 * (`no ALPHA_CONTRACT · version not declared`), never a registered version.
 */
export const S11F2_IMPORT: Journey = {
  id: "s11f2-import",
  title: "S11-F2 · 02 cold entry → Import source opens /research/quantbt/alpha-import (no write) · a drafted head names its declared version / parse state",
  scenario: () => s11f2ImportScenario(),
  async walk(j) {
    const { page } = j;
    const s = [...j.stub.world.sessions.values()][0];
    await j.step("A1 02 cold: Import source enabled from the cold-entry read (navigation.resolve · alpha_import)", async () => {
      await go(j, `${ROOT}/write`, SCREEN.write);
      await until(async () => j.stub.net.api((r) => r.path.endsWith("/drafts/cold-entry")).length > 0, 10_000, "the cold-entry read");
      const cold = page.getByRole("group", { name: "Cold entry" });
      await expect(cold.getByRole("button", { name: "Import source", exact: true })).toBeEnabled();
    });
    await j.settled("02 cold entry");
    await j.step("A2 Import source → the Alpha Import route opens; nothing is written", async () => {
      const mark = j.stub.net.mark();
      await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Import source", exact: true }).click();
      await page.waitForURL(/\/research\/quantbt\/alpha-import$/);
      await page.locator(screenRoot("alpha-import")).first().waitFor({ state: "visible", timeout: 15_000 });
      expect(j.stub.net.since(mark).filter((r) => r.write).map((r) => `${r.method} ${r.path}`)).toEqual([]);
    });
    await j.step("A3 02 session: Draft a source from this → the created head reads `no ALPHA_CONTRACT · version not declared` (the header's parse state, not a registered version)", async () => {
      await go(j, `${ROOT}/write/${s.session_id}`, SCREEN.write);
      const card = page.locator("[data-analysis-card]").first();
      await card.getByRole("button", { name: "Draft a source from this", exact: true }).click({ timeout: 10_000 });
      await until(async () => pathBState(s).created !== null, 10_000, "the created draft");
      const revisionId = String((pathBState(s).created?.head as { revision_id: string }).revision_id);
      await expect(page.locator("[data-path-a-dock]")).toBeVisible({ timeout: 10_000 });
      await expect(page.locator(SCREEN.write)).toContainText(`${revisionId} · no ALPHA_CONTRACT · version not declared`, { timeout: 10_000 });
      await expect(page.locator(SCREEN.write)).not.toContainText(`${revisionId} · declared`);
    });
    await j.settled("02 declared parse state");
  },
};

/* ================================================================ 03 inputs + 02 pins */

/**
 * S11-F2 · 03 / 02 (CA-04): 03 Inputs draws the contract read of the head
 * bytes with fixed / default / user / agent apart; on 02 a declared range
 * with no chosen value keeps `Update chart` disabled with its reason (no
 * POST); once the value is chosen elsewhere the one POST carries the declared
 * pins, never `{}`.
 */
export const S11F2_INPUTS: Journey = {
  id: "s11f2-inputs",
  title: "S11-F2 · 03 Inputs by provenance (template contract) → 02 Update chart blocked by the missing range pin → value chosen elsewhere → one POST previews with the declared pins",
  scenario: () => s11f2RefineScenario(),
  async walk(j) {
    const { page } = j;
    const s = j.stub.world.byId.get(SID)!;
    const toolbar = page.getByRole("group", { name: "Editor toolbar" });
    await j.step("I1 03 Inputs: the head's contract read, one row per declared parameter with its provenance", async () => {
      await go(j, `${ROOT}/refine/${SID}`, SCREEN.refine);
      await openTab(page, "Inputs");
      const inputs = page.locator("[data-refine-inputs]");
      await expect(inputs).toContainText("Inputs · declared in ALPHA_CONTRACT · fixed / default / user / agent kept apart", { timeout: 10_000 });
      await expect(inputs.locator("[data-input-declared]")).toHaveCount(4);
      await expect(inputs.locator("[data-input-provenance='notional']")).toHaveText(`fixed · declared · user 1000 · ${SAMPLE_PREVIEW} · agent · no suggestion`);
      await expect(inputs.locator("[data-input-provenance='fast']")).toHaveText(`default · not declared · user 12 · ${SAMPLE_PREVIEW} · agent · no suggestion`);
      await expect(inputs.locator("[data-input-provenance='slow']")).toHaveText("default · not declared · user · not selected · agent · no suggestion");
      await expect(inputs.locator("[data-input-declared='slow']")).toContainText("int_range");
    });
    await j.settled("03 inputs by provenance");
    await j.step("I2 02 Write: Update chart disabled with the missing pin named; nothing is posted", async () => {
      await go(j, `${ROOT}/write/${SID}`, SCREEN.write);
      await openTab(page, "Source");
      const update = toolbar.getByRole("button", { name: "Update chart", exact: true });
      await expect(update).toBeDisabled({ timeout: 10_000 });
      await expect(update).toHaveAttribute("title", "pins required · slow · no value selected · a range gets no invented default", { timeout: 10_000 });
      await page.waitForTimeout(500);
      expect(j.stub.bodiesOf("POST", "/previews")).toHaveLength(0);
    });
    await j.settled("02 pins required");
    await j.step("I3 the value is chosen elsewhere → reload → Update chart → one POST previews with every declared pin (never {})", async () => {
      chooseSlowElsewhere(j.stub.world, s);
      await page.reload();
      await page.locator(SCREEN.write).first().waitFor({ state: "visible", timeout: 20_000 });
      await openTab(page, "Source");
      const update = toolbar.getByRole("button", { name: "Update chart", exact: true });
      await expect(update).toBeEnabled({ timeout: 10_000 });
      await update.click();
      await until(async () => j.stub.bodiesOf("POST", "/previews").length >= 1, 10_000, "POST previews");
      expect(j.stub.bodiesOf("POST", "/previews")).toHaveLength(1);
      const sent = j.stub.bodiesOf("POST", "/previews")[0] as { pins: Record<string, unknown>; target: { kind: string; revision_id: string } };
      expect(Object.keys(sent.pins).length).toBeGreaterThan(0);
      expect(sent.pins).toEqual({ fast: 12, gate: { decimal: "0.003" }, notional: 1000, slow: 48 });
      expect(sent.target).toEqual({ kind: "WORKSPACE_REVISION", revision_id: DR(2) });
      await until(async () => refineS11F2(s).posted !== null, 10_000, "the posted preview held");
    });
    await j.settled("02 preview requested");
  },
};

/* ================================================================ 03 check FAIL / EXPIRED across a reload */

/**
 * S11-F2 · 03 (CA-05): Check candidate answers FAIL; after a reload the
 * screen holds no validation id and the FAIL comes back from the latest read
 * (`GET authoring/validations?draft_id`); once the receipt's TTL passed the
 * same read says EXPIRED after another reload.
 */
export const S11F2_CHECK_RELOAD: Journey = {
  id: "s11f2-check-reload",
  title: "S11-F2 · 03 Check candidate → FAIL (sample) → reload → FAIL re-read from GET authoring/validations → TTL passes → reload → EXPIRED",
  scenario: () => s11f2RefineScenario(),
  async walk(j) {
    const { page } = j;
    const s = j.stub.world.byId.get(SID)!;
    const gateLine = page.locator("[data-gate-line]");
    const latestReads = () => j.stub.net.api((r) => r.method === "GET" && r.path.endsWith("/authoring/validations") && r.search.includes("draft_id=")).length;
    await j.step("C1 03: Check candidate → one POST validations on the head bytes → gate 2 FAIL from the answer", async () => {
      await go(j, `${ROOT}/refine/${SID}`, SCREEN.refine);
      await expect(cta(page)).toHaveText("Check candidate");
      await cta(page).click();
      await until(async () => refineS11F2(s).validations === 1, 10_000, "one POST validations");
      expect(j.stub.bodiesOf("POST", "/authoring/validations")).toHaveLength(1);
      expect(j.stub.bodiesOf("POST", "/authoring/validations")[0]).toMatchObject({ draft_id: expect.any(String), revision_id: DR(2) });
      await expect(gateLine).toContainText(`${FAIL_RECEIPT} · ${DR(2)}`, { timeout: 10_000 });
      await expect(gateLine).toContainText("all_pass false");
    });
    await j.settled("03 check FAIL");
    await j.step("C2 reload → no id held → the FAIL is read again from GET authoring/validations (latest), not re-checked", async () => {
      const before = latestReads();
      await page.reload();
      await page.locator(SCREEN.refine).first().waitFor({ state: "visible", timeout: 20_000 });
      await until(async () => latestReads() > before, 10_000, "the latest validation read after the reload");
      await expect(gateLine).toContainText(`${FAIL_RECEIPT} · ${DR(2)}`, { timeout: 10_000 });
      await expect(gateLine).toContainText("all_pass false");
      await expect(page.locator("[data-expired-note]")).toHaveCount(0);
      expect(j.stub.bodiesOf("POST", "/authoring/validations")).toHaveLength(1);
      j.note(`C2 ${FAIL_VALIDATION} re-read after the reload (${latestReads() - before} latest read(s))`);
    });
    await j.settled("03 FAIL after reload");
    await j.step("C3 the receipt's TTL passes → reload → the latest read says EXPIRED; Check candidate is offered again; nothing is sent", async () => {
      expireFailElsewhere(j.stub.world, s);
      const before = latestReads();
      await page.reload();
      await page.locator(SCREEN.refine).first().waitFor({ state: "visible", timeout: 20_000 });
      await until(async () => latestReads() > before, 10_000, "the latest validation read after the second reload");
      await expect(page.locator("[data-expired-note]")).toHaveText("gate receipt expired · check the same bytes again", { timeout: 10_000 });
      await expect(cta(page)).toHaveText("Check candidate");
      expect(j.stub.bodiesOf("POST", "/authoring/validations")).toHaveLength(1);
    });
    await j.settled("03 EXPIRED after reload");
  },
};

export const S11F2_JOURNEYS: Journey[] = [S11F2_IMPORT, S11F2_INPUTS, S11F2_CHECK_RELOAD];
