/**
 * AI Native lane · the S11 journeys (S11-A1) as walkers.
 *
 * Same rules as `journeys.ts`: a state is expected only after the stub served
 * it (nothing optimistic); each walker runs in `vs-s11.spec.ts` at 1280 /
 * 1440 / 1680 and in `a11y.spec.ts` with axe at every settled state.
 */
import { expect, type Page } from "@playwright/test";

import { type Journey, ROOT, until } from "./harness";
import { MKT, RUN_A, S7A1_DFT, SID } from "../../src/features/ai-native/__tests__/fixtures";

import { go, SCREEN } from "./journeys";
import { batchScenario, batchState } from "./sc-batch";
import { announceChildBranch, nextS11, pathBState, providerS11, s11NextScenario, s11PathBScenario, s11ProviderScenario, s11ReadScenario, s11WriteScenario, scopeState } from "./sc-s11";

async function openTab(page: Page, name: string): Promise<void> {
  const tab = page.getByRole("tab", { name, exact: true });
  if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click();
}

/* ================================================================ 02 */

/**
 * S11 · 02: the entry resolver carries the origin (Back link), the cold entry
 * reads its affordances from the server (BR-49), the evaluation scope banner
 * says CAUSAL and the retrospective switch is the user's explicit action
 * (reason first, one POST against the revision read, the banner from the
 * re-read), and at 1280 × 800 the plot body keeps a usable height (F7-21).
 */
export const S11_WRITE: Journey = {
  id: "s11-write",
  title: "S11 · entry resolver → 02 cold entry (server affordances) → session scope CAUSAL → Switch to retrospective (reason, one POST, re-read) · plot body at 1280",
  scenario: () => s11WriteScenario(),
  async walk(j) {
    const { page } = j;
    const s = [...j.stub.world.sessions.values()][0];
    await j.step("W1 /enter?target=ai_native_write&from=run_library → 02 cold with `Back to Run Library` (nothing else carried)", async () => {
      j.stub.net.screen = "enter";
      await page.goto(`${ROOT}/enter?target=ai_native_write&from=run_library`);
      await page.waitForURL(new RegExp(`${ROOT}/write$`));
      await page.locator(SCREEN.write).first().waitFor();
      await expect(page.locator("[data-return-link]")).toHaveText("Back to Run Library");
      await expect(page.locator("[data-return-link]")).toHaveAttribute("title", "returns to Run Library · the entry's origin · nothing is carried back");
    });
    await j.step("W2 cold entry: Import source and the create controls follow the cold-entry read (BR-49)", async () => {
      await until(async () => j.stub.net.api((r) => r.path.endsWith("/drafts/cold-entry")).length > 0, 10_000, "the cold-entry read");
      const cold = page.getByRole("group", { name: "Cold entry" });
      await expect(cold.getByRole("button", { name: "Import source", exact: true })).toBeEnabled();
    });
    await j.settled("02 cold entry");
    await j.step("W3 a refused entry opens nothing (target outside the allowlist)", async () => {
      await page.goto(`${ROOT}/enter?target=new_run&from=run_library`);
      await expect(page.locator("[data-entry-refused]")).toContainText("this entry names no AI Native screen · nothing was opened");
      await expect(page.locator("[data-return-link]")).toHaveCount(0);
    });
    await j.step("W4 02 session: scope banner CAUSAL with the cutoff rule, Switch offered by the scope read", async () => {
      await go(j, `${ROOT}/write/${s.session_id}`, SCREEN.write);
      const banner = page.locator('[data-scope-banner="CAUSAL"]');
      await expect(banner).toBeVisible({ timeout: 10_000 });
      await expect(banner).toContainText("t_open + interval <= cutoff");
      await expect(banner.locator("[data-scope-switch]")).toBeEnabled();
    });
    await j.settled("02 scope causal");
    await j.step("W5 F7-21: the plot body keeps a usable height when a chart is drawn", async () => {
      const plot = page.locator("[data-chart-plot]").first();
      if ((await plot.count()) === 0) {
        j.note("W5 no chart on this seed (no MARKET pin) · plot height not measured here");
        return;
      }
      const box = await plot.boundingBox();
      j.note(`W5 plot body ${Math.round(box?.height ?? 0)} px at ${j.width.width} × ${j.width.height}`);
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(110); // about twice the 60 px the F7-21 finding measured
    });
    await j.step("W6 Switch → reason empty: blocked, no POST → reason → one POST (expected_seq 0) → RETROSPECTIVE from the re-read", async () => {
      await page.locator("[data-scope-switch]").click();
      const dialog = page.getByRole("dialog", { name: "Switch to retrospective" });
      await expect(dialog).toBeVisible();
      await dialog.locator("[data-scope-go]").click();
      await expect(dialog.locator("[data-scope-refusal]")).toHaveText("write the reason first · a scope switch needs one");
      expect(j.stub.bodiesOf("POST", "/evaluation-scope/retrospective")).toHaveLength(0);
      await dialog.getByRole("textbox").fill("replicating a published study");
      await dialog.locator("[data-scope-go]").click();
      await until(async () => j.stub.bodiesOf("POST", "/evaluation-scope/retrospective").length === 1, 10_000, "one POST retrospective");
      expect(j.stub.bodiesOf("POST", "/evaluation-scope/retrospective")[0]).toMatchObject({ expected_seq: 0, reason: "replicating a published study" });
      await expect(page.locator('[data-scope-banner="RETROSPECTIVE"]')).toBeVisible({ timeout: 10_000 });
      await expect(page.locator('[data-scope-banner="RETROSPECTIVE"]')).toContainText("already retrospective");
      expect(scopeState(s).switches).toBe(1);
    });
    await j.settled("02 scope retrospective");
  },
};

/**
 * S11 · 02 Path B (BR-115): `Draft a source from this` on a SUCCEEDED
 * analysis → one `drafts.create` citing the attempt (origin ANALYSIS, the
 * session) → the created draft from the answer; nothing runs.
 */
export const S11_PATH_B: Journey = {
  id: "s11-path-b",
  title: "S11 · 02 Path B: Draft a source from this → one POST drafts (origin ANALYSIS + attempt) → the draft from the answer, nothing run",
  scenario: () => s11PathBScenario(),
  async walk(j) {
    const { page } = j;
    const s = [...j.stub.world.sessions.values()][0];
    const card = page.locator("[data-analysis-card]").first();
    await j.step("B1 02 agent view: the analysis card offers Draft a source from this (drafts.create offered, attempt citable)", async () => {
      await go(j, `${ROOT}/write/${s.session_id}`, SCREEN.write);
      await expect(card.getByRole("button", { name: "Draft a source from this", exact: true })).toBeEnabled({ timeout: 10_000 });
    });
    await j.settled("02 path B offered");
    await j.step("B2 Draft a source from this (double click) → one POST drafts citing the attempt → the created draft opens in the source dock from its read", async () => {
      await card.getByRole("button", { name: "Draft a source from this", exact: true }).dblclick();
      await until(async () => j.stub.bodiesOf("POST", "/drafts").length >= 1, 10_000, "POST drafts");
      expect(j.stub.bodiesOf("POST", "/drafts")).toHaveLength(1);
      const body = j.stub.bodiesOf("POST", "/drafts")[0] as { origin: { kind: string; analysis_id: string; attempt_ordinal: number }; session_id: string };
      expect(body.origin.kind).toBe("ANALYSIS");
      expect(body.session_id).toBe(s.session_id);
      await until(async () => pathBState(s).created !== null, 10_000, "the created draft");
      const draftId = String(pathBState(s).created?.draft_id);
      await until(async () => j.stub.net.api((r) => r.path.endsWith(`/drafts/${draftId}`)).length > 0, 10_000, "the created draft read");
      const revisionId = String((pathBState(s).created?.head as { revision_id: string }).revision_id);
      await expect(page.locator("[data-path-a-dock]")).toBeVisible({ timeout: 10_000 });
      await expect(page.locator(SCREEN.write)).toContainText(`${revisionId} · workspace draft`);
      const compute = j.stub.net.writes().filter((r) => /\/experiments|\/approvals|\/analyses|\/episodes|\/dispatch|\/previews|\/validations/.test(r.path));
      expect(compute.map((r) => `${r.method} ${r.path}`)).toEqual([]);
    });
    await j.settled("02 path B drafted");
  },
};

/* ================================================================ 06 */

/**
 * S11 · 06 on the child draft: Check reachable from 06 (F10-05: the B1 latest
 * validation read, one `authoring.validate`, the row from the answer), the
 * branch list (branched-from line, Branch offered by the server, the dialog
 * writes nothing until Create), one BRANCH_CHANGED event re-reads the list,
 * and the scope line CAUSAL.
 */
export const S11_NEXT: Journey = {
  id: "s11-next",
  title: "S11 · 06 child draft: latest validation NOT_CHECKED → Check candidate (one POST) → PASS row · branched-from line · Branch dialog (no write) · BRANCH_CHANGED re-read · scope CAUSAL",
  scenario: () => s11NextScenario(),
  async walk(j) {
    const { page } = j;
    const s = j.stub.world.byId.get(SID)!;
    const x = nextS11(s);
    const child = page.locator('[data-next-card="child"]').first();
    const check = child.locator("[data-check-candidate]");
    await j.step("N1 06 child card: the check row reads the latest validation (NOT_CHECKED → NOT_RUN · no check on these bytes) and offers Check candidate", async () => {
      await go(j, `${ROOT}/next/${SID}`, SCREEN.next);
      await expect(child).toBeVisible({ timeout: 15_000 });
      await until(async () => j.stub.net.api((r) => r.path.endsWith("/authoring/validations") && r.search.includes(S7A1_DFT)).length > 0, 10_000, "the latest-validation read");
      await expect(check.locator(".v").first()).toContainText("NOT_RUN · no check on these bytes");
      await expect(check.locator("[data-control='check-candidate']")).toBeEnabled();
    });
    await j.settled("06 check offered");
    await j.step("N2 Check candidate (double click) → one POST validations on the head bytes → the row from the answer, Check no longer offered", async () => {
      await check.locator("[data-control='check-candidate']").dblclick();
      await until(async () => j.stub.bodiesOf("POST", "/authoring/validations").length >= 1, 10_000, "POST validations");
      expect(j.stub.bodiesOf("POST", "/authoring/validations")).toHaveLength(1);
      expect(j.stub.bodiesOf("POST", "/authoring/validations")[0]).toMatchObject({ draft_id: S7A1_DFT });
      await expect(check.locator(".v").first()).toContainText("PASS");
      await expect(check.locator("[data-control='check-candidate']")).toHaveCount(0, { timeout: 10_000 });
      expect(x.validations).toBe(1);
    });
    await j.settled("06 checked");
    await j.step("N3 Activity: branched-from line and the CAUSAL scope line from their reads; Branch offered by the branch list", async () => {
      await openTab(page, "Activity");
      await expect(page.locator("[data-branched-from]")).toContainText(`branched from ${x.parentSession}`);
      await expect(page.locator("[data-evaluation-scope]")).toContainText("evaluation scope · CAUSAL");
      const branch = page.getByRole("group", { name: "Agent controls" }).getByRole("button", { name: "Branch", exact: true });
      await expect(branch).toBeEnabled();
    });
    await j.settled("06 branch offered");
    await j.step("N4 Branch → dialog → Cancel: nothing written", async () => {
      await page.getByRole("group", { name: "Agent controls" }).getByRole("button", { name: "Branch", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Branch", exact: true });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Create branch" })).toBeVisible();
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      expect(j.stub.bodiesOf("POST", "/branches")).toHaveLength(0);
    });
    await j.step("N5 a branch created elsewhere: one BRANCH_CHANGED event → the branch list is read again", async () => {
      const before = x.branchReads;
      announceChildBranch(j.stub.world, s);
      await until(async () => x.branchReads > before, 10_000, "the branch list re-read after BRANCH_CHANGED");
      await expect(page.locator("[data-branched-from]")).toContainText(`branched from ${x.parentSession}`);
    });
    await j.settled("06 branch re-read");
  },
};

/* ================================================================ 04 */

/**
 * S11 · 04 batch recover (F9-07): once the reconcile settles, the screen
 * selects a default node from its own read (no BR-78 POST: only an explicit
 * pick is stored), the selected work names a run, and Branch opens 06.
 */
export const S11_VERIFY: Journey = {
  id: "s11-verify",
  title: "S11 · 04 batch recover: default node selected from the read (no selection POST) → explicit pick stores one selection",
  scenario: () => batchScenario(),
  async walk(j) {
    const { page } = j;
    const x = () => batchState(j.stub.world.byId.get(SID)!);
    await j.step("V1 04 recover: the reconcile settles (UNKNOWN, FOUND)", async () => {
      await go(j, `${ROOT}/verify/${SID}`, SCREEN.verify);
      await until(async () => x().reconciles >= 2, 25_000, "two reconciles");
      await expect(page.locator("[data-activity-chip]").first()).toHaveText("awaiting approval", { timeout: 15_000 });
    });
    await j.settled("04 reconciled");
    await j.step("V2 F9-07: a default node is selected from the read and no selection is written", async () => {
      await expect(page.locator("[data-selected-work]").first()).toBeVisible({ timeout: 10_000 });
      const selected = await page.locator("[data-selected-work]").first().innerText();
      j.note(`V2 default selection · ${selected.replace(/\s+/g, " ").slice(0, 160)}`);
      expect(j.stub.bodiesOf("POST", "/selection")).toHaveLength(0);
    });
    await j.settled("04 default selection");
    await j.step("V3 an explicit pick (a.w1) stores one selection (BR-78)", async () => {
      await page.locator("[data-select-node='a.w1']").click();
      await until(async () => j.stub.bodiesOf("POST", "/selection").length >= 1, 10_000, "POST selection");
      expect(j.stub.bodiesOf("POST", "/selection")).toHaveLength(1);
      expect((j.stub.bodiesOf("POST", "/selection")[0] as { node_id: string }).node_id).toMatch(/^nod_[a-z2-7]{20}$/);
      await expect(page.locator("[data-selected-work]").first()).toContainText(String(x().admitted.run_id));
    });
    await j.settled("04 a.w1 picked");
  },
};

/* ================================================================ 05 */

/**
 * S11 · 05 (F5-21 / F5-22): the market chart from the session's MARKET pin
 * (candles only, never a result), one Replay behaviour on the toolbar and
 * the card, Expand opens the results table, the Indicators picker lists the
 * pins, Source and Plots name their rows.
 */
export const S11_READ: Journey = {
  id: "s11-read",
  title: "S11 · 05 read: market chart from the MARKET pin · one Replay behaviour · Expand table · Indicators picker · Source / Plots rows",
  scenario: () => s11ReadScenario(),
  async walk(j) {
    const { page } = j;
    const root = page.locator(SCREEN.read);
    await j.step("R1 05: the chart is drawn from the MARKET pin, the bound chip names the snapshot, the plot fits", async () => {
      await go(j, `${ROOT}/read-results/${SID}`, SCREEN.read);
      await expect(root.locator("[data-read-chart]")).toBeVisible({ timeout: 15_000 });
      await expect(root.locator("[data-chart-bound]")).toBeVisible();
      await expect(root.locator("[data-read-chart] [data-candle]").first()).toBeVisible();
      expect(await root.locator("[data-read-chart] [data-chart-plot]").getAttribute("data-chart-fit")).not.toBe("scroll");
      expect(j.stub.net.api((r) => r.path.endsWith(`/market-context/${MKT}`)).length).toBeGreaterThan(0);
    });
    await j.settled("05 market chart");
    await j.step("R2 F5-21: every Replay control names the same behaviour (execute replay of the pinned run)", async () => {
      const replays = root.locator("[data-replay]");
      expect(await replays.count()).toBeGreaterThanOrEqual(1);
      const titles = await replays.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("title") ?? ""));
      for (const title of titles) expect(title).toContain(RUN_A);
      expect(new Set(titles.map((title) => title.replace(/ · FIXTURE$/, ""))).size).toBe(1);
    });
    await j.step("R3 Expand → the results table in a dialog, Esc returns focus", async () => {
      const opener = root.locator("[data-expand-table]").first();
      await opener.click();
      const dialog = page.getByRole("dialog", { name: "Results table" });
      await expect(dialog).toBeVisible();
      expect(await dialog.locator("[data-results-table-row]").count()).toBeGreaterThan(0);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
    });
    await j.step("R4 Indicators → the picker lists what the session pins; helpers carry their typed reason", async () => {
      await root.locator('[data-library-open="Indicators"]').click();
      const dialog = page.getByRole("dialog", { name: "Indicators, helpers and alphas" });
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('[data-library-ref="RUN"]')).toContainText(RUN_A);
      await expect(dialog.locator("[data-library-helpers]")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    });
    await j.settled("05 picker closed");
    await j.step("R5 Source and Plots name their rows from the reads (typed reason when absent)", async () => {
      await page.getByRole("tab", { name: "Plots", exact: true }).click();
      await expect(root.locator('[data-surface="plots"]')).toContainText("market");
      await page.getByRole("tab", { name: "Source", exact: true }).click();
      await expect(root.locator('[data-surface="source"]')).toBeVisible();
    });
    await j.settled("05 source rows");
  },
};

/* ================================================================ 01 provider */

function providerJourney(capabilities: "capabilities-absent" | "capabilities-incompatible"): Journey {
  const words =
    capabilities === "capabilities-absent"
      ? "PROVIDER_ADAPTER_NOT_REGISTERED · no provider adapter in this deployment"
      : "INCOMPATIBLE";
  return {
    id: `s11-provider-${capabilities === "capabilities-absent" ? "absent" : "incompatible"}`,
    title: `S11 · 01 provider ${capabilities}: conformance-visible state in the provider details · usage totals ACTOR, then WORKSPACE answered with the actor's own totals and the reason`,
    scenario: () => s11ProviderScenario(capabilities),
    async walk(j) {
      const { page } = j;
      const s = j.stub.world.byId.get(SID)!;
      await j.step("P1 01 Context → provider details: the capability state in the server's words", async () => {
        await go(j, `${ROOT}/s/${SID}`, SCREEN.start);
        await openTab(page, "Context");
        await page.locator("[data-context-panel] [data-provider-open]").first().click();
        const panel = page.locator("[data-provider-panel]");
        await expect(panel).toBeVisible();
        await expect(panel).toContainText(words);
      });
      await j.settled("01 provider state");
      await j.step("P2 usage totals: ACTOR read; WORKSPACE answered with the actor's own totals and the reason (never a made-up workspace total)", async () => {
        const totals = page.locator("[data-usage-totals]");
        await expect(totals).toHaveAttribute("data-usage-totals", "ACTOR", { timeout: 10_000 });
        await until(async () => providerS11(s).totals.includes("ACTOR"), 10_000, "the ACTOR totals read");
        await totals.getByRole("button", { name: "workspace", exact: true }).click();
        await until(async () => providerS11(s).totals.includes("WORKSPACE"), 10_000, "the WORKSPACE totals read");
        await expect(page.locator('[data-usage-totals="WORKSPACE"]')).toContainText("workspace totals are not permitted for your role · your own sessions shown");
      });
      await j.settled("01 usage totals");
    },
  };
}

export const S11_PROVIDER_ABSENT = providerJourney("capabilities-absent");
export const S11_PROVIDER_INCOMPATIBLE = providerJourney("capabilities-incompatible");

export const S11_JOURNEYS: Journey[] = [S11_WRITE, S11_PATH_B, S11_NEXT, S11_VERIFY, S11_READ, S11_PROVIDER_ABSENT, S11_PROVIDER_INCOMPATIBLE];
