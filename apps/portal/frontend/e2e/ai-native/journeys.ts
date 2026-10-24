/**
 * AI Native lane · the VS journeys as walkers (guide §22, `ACC:161-338`).
 *
 * Each walker drives the screens the way a user does and asserts only what
 * the server published: a state is expected after the stub served it, never
 * before (nothing optimistic). The same walkers run in the journey specs at
 * 1280 / 1440 / 1680 and in `a11y.spec.ts` with axe at every settled state.
 */
import { expect, type Locator, type Page } from "@playwright/test";

import { type J, type Journey, ROOT, screenRoot, quiet, until } from "./harness";
import { RUN_A, SID } from "../../src/features/ai-native/__tests__/fixtures";

import { analysisScenario, analysisState } from "./sc-analysis";
import { authoringScenario } from "./sc-authoring";
import { batchScenario, batchState } from "./sc-batch";
import { memoryScenario, memoryState } from "./sc-memory";
import { evidenceScenario } from "./sc-evidence";
import { providerScenario, providerState } from "./sc-provider";
import { cancelScenario, cancelState, profileS10, proposalScenario } from "./sc-s10";

const SCREEN = {
  map: screenRoot("00 Loop Map"),
  start: screenRoot("01 Start Research"),
  write: screenRoot("02 Write Indicator"),
  refine: screenRoot("03 Refine Candidate"),
  verify: screenRoot("04 Verify with QuantBT"),
  read: screenRoot("05 Read Results"),
  next: screenRoot("06 Next Version"),
} as const;

export { SCREEN };

export async function go(j: J, path: string, root: string): Promise<void> {
  j.stub.net.screen = path;
  await j.page.goto(path);
  await j.page.locator(root).first().waitFor({ state: "visible", timeout: 20_000 });
  await quiet(j.page, j.stub);
}

/** Drags across two chart hit areas (the A3 brush). */
async function brush(page: Page, from: Locator, to: Locator): Promise<void> {
  await from.scrollIntoViewIfNeeded();
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  if (!a || !b) throw new Error("chart hit areas are not visible");
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 });
  await page.mouse.up();
}

const cardStatus = (page: Page, id: string) => page.locator(`[data-analysis-card="${id}"]`).first().getAttribute("data-analysis-status");

/** The Actions popover entry (02 / 05 / 06 toolbars). */
export async function action(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "Actions", exact: true }).first().click();
  await page.getByRole("group", { name: "Actions list" }).getByRole("button", { name, exact: true }).click();
}

/* ================================================================ VS-A */

export const VS_A: Journey = {
  id: "vs-a",
  title: "VS-A · 02 Path B: resolver → range → Analyze this → QUEUED → RUNNING → terminal → Expand → counterexamples → lesson gate",
  scenario: () => analysisScenario(),
  async walk(j) {
    const { page } = j;
    await j.step("A1 cold 02: source UNBOUND, chat and analysis usable", async () => {
      await go(j, `${ROOT}/write`, SCREEN.write);
      await expect(page.getByText("source UNBOUND · no source pinned · chat and analysis work without one")).toBeVisible();
      await expect(page.getByRole("form", { name: "Data context" })).toBeVisible();
    });
    await j.settled("02 cold");
    const form = page.getByRole("form", { name: "Data context" });
    await j.step("A2 resolver: range outside the fixture → typed refusal with the available range (nothing resolved)", async () => {
      await form.getByRole("button", { name: "Resolve", exact: true }).click();
      await expect(form.getByText(/not resolved · range not available for this source/)).toBeVisible();
      await expect(form.getByText(/available range · \[2024-02-01T00:00Z, 2024-02-02T00:00Z\)/)).toBeVisible();
      await expect(page.locator("[data-market-pane]")).toHaveCount(0);
    });
    await j.settled("02 resolver refused");
    await j.step("A3 Use the available range → Resolve → FIXTURE bars drawn, gap listed", async () => {
      await form.getByRole("button", { name: "Use the available range" }).click();
      await form.getByRole("button", { name: "Resolve", exact: true }).click();
      await page.locator("[data-market-pane]").waitFor();
      await expect(page.getByText("FIXTURE BARS · synthetic").first()).toBeVisible();
      await expect(page.locator("[data-candle]")).toHaveCount(21);
      await expect(page.locator("[data-gap]")).toHaveCount(1);
      expect(j.stub.bodiesOf("POST", "/market-context/resolve").length).toBe(2);
    });
    await j.step("A4 first Send creates the session with the MARKET pin and the agent answers", async () => {
      await page.getByRole("textbox", { name: "Message" }).fill("How wide are these bars?");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/);
      const create = j.stub.bodiesOf("POST", "/sessions")[0] as { initial_context?: { refs?: Array<{ ref_kind: string }> } };
      expect(create.initial_context?.refs?.map((r) => r.ref_kind)).toEqual(["MARKET"]);
      await expect(page.getByText("Gate timing va entry timing la hai cau hoi khac nhau.", { exact: false }).first()).toBeVisible({ timeout: 10_000 });
    });
    await j.settled("02 session bound");
    await j.step("A5 Rectangle → brush bars 1..3 → Ask this range pins a UTC range ref (context.update)", async () => {
      await page.getByRole("button", { name: "Rectangle" }).click();
      const pane = page.locator('[data-chart-pane="price"]');
      await brush(page, pane.locator('[data-hit="1"]'), pane.locator('[data-hit="3"]'));
      await page.getByRole("button", { name: "Ask this range" }).click();
      await expect(page.locator("[data-selected-range]")).toContainText("@selected-range · 02-01 01:00Z → 02-01 04:00Z · 3 bars");
      const patch = j.stub.bodiesOf("PATCH", "/context")[0] as { pin: Array<{ ref_kind: string; ref: string }> };
      expect(patch.pin[0].ref_kind).toBe("UI_SELECTION");
      expect(patch.pin[0].ref).toMatch(/^range:mkt_[a-z2-7]{20}:\d+:\d+$/);
    });
    await j.settled("02 range asked");
    let analysisId = "";
    await j.step("A6 Analyze this → 202 QUEUED card (position 1), never RUNNING before the server says so", async () => {
      await action(page, "Analyze this");
      const af = page.getByRole("form", { name: "Analyze this" });
      await af.getByRole("textbox", { name: "question" }).fill("wide bars in the asked range");
      await af.getByRole("textbox", { name: "threshold" }).fill("0.015");
      await af.getByRole("button", { name: "Analyze this", exact: true }).click();
      await until(async () => j.stub.bodiesOf("POST", "/analyses").length === 1, 10_000, "one POST analyses");
      const s = [...j.stub.world.sessions.values()][0];
      const st = analysisState(s);
      analysisId = st.order[st.order.length - 1];
      await expect(page.locator(`[data-analysis-card="${analysisId}"]`).first()).toHaveAttribute("data-analysis-status", "QUEUED");
      await expect(page.locator(`[data-analysis-card="${analysisId}"]`).first().getByText("queued · position 1")).toBeVisible();
      /* the card may only show a status the stub has served for this analysis */
      const served = st.served.filter((r) => r.id === analysisId).map((r) => r.status);
      expect(served).toContain("QUEUED");
      expect(served).not.toContain("RUNNING");
    });
    await j.settled("02 analysis QUEUED");
    await j.step("A7 polling: QUEUED → RUNNING → SUCCEEDED, each shown only after it was served", async () => {
      const s = [...j.stub.world.sessions.values()][0];
      const st = analysisState(s);
      await until(async () => (await cardStatus(page, analysisId)) === "RUNNING", 20_000, "RUNNING on the card");
      expect(st.served.filter((r) => r.id === analysisId).map((r) => r.status)).toContain("RUNNING");
      await until(async () => (await cardStatus(page, analysisId)) === "SUCCEEDED", 20_000, "SUCCEEDED on the card");
      expect(st.served.filter((r) => r.id === analysisId).map((r) => r.status)).toContain("SUCCEEDED");
      const card = page.locator(`[data-analysis-card="${analysisId}"]`).first();
      await expect(card.getByText("matched 3 · candidate 21 · eligible 2 · labeled 0 · censored 0 · overlap dropped 1")).toBeVisible();
      await expect(card.getByText("UNBOUND · not needed for E1")).toBeVisible();
    });
    await j.settled("02 analysis SUCCEEDED");
    await j.step("A8 Open code → Conversation · expanded (code digest kept, no rendered code) → Esc returns focus", async () => {
      const opener = page.locator(`[data-analysis-card="${analysisId}"]`).first().getByRole("button", { name: "Open code" });
      await opener.click();
      const dialog = page.getByRole("dialog", { name: "Conversation · expanded" });
      await expect(dialog).toBeVisible();
      await expect(dialog.locator(`[data-analysis-card="${analysisId}"] [data-analysis-code-digest]`)).toContainText("sha256:");
      await j.settled("02 expanded", { polite: 1 });
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
    });
    await j.step("A9 Find counterexamples → POST episodes with the negated predicate on the same binding", async () => {
      await page.locator(`[data-analysis-card="${analysisId}"]`).first().getByRole("button", { name: "Find counterexamples" }).click();
      await until(async () => j.stub.bodiesOf("POST", "/episodes").length === 1, 10_000, "one POST episodes");
      const body = j.stub.bodiesOf("POST", "/episodes")[0] as { predicate: { feature: string; op: string; value: string }; labels_allowed: boolean };
      expect(body.predicate).toMatchObject({ feature: "range_ratio", op: "<", value: "0.015" });
      expect(body.labels_allowed).toBe(false);
      await expect(page.locator("[data-analysis-card]").filter({ hasText: "counterexamples · range_ratio < 0.015" }).first()).toBeVisible();
    });
    await j.settled("02 counterexamples");
    await j.step("A10 Save lesson: disabled with the server-honest reason (no alpha pinned in VS-A)", async () => {
      const card = page.locator(`[data-analysis-card="${analysisId}"]`).first();
      await expect(card.getByRole("button", { name: "Save lesson" })).toBeDisabled();
      await expect(card.getByText(/Save lesson · no alpha pinned · a lesson belongs to an alpha profile/)).toBeVisible();
    });
    await j.step("A11 05 for the same session: Save lesson absent with its reason; no Import, experiment or run request was issued", async () => {
      const sid = [...j.stub.world.sessions.keys()][0];
      await go(j, `${ROOT}/read-results/${sid}`, SCREEN.read);
      await expect(page.locator(SCREEN.read)).toContainText("no alpha pinned");
      await page.getByRole("button", { name: "Actions", exact: true }).first().click();
      await expect(page.getByRole("group", { name: "Actions list" }).getByText(/Save lesson · no alpha pinned · a lesson belongs to an alpha profile/)).toBeVisible();
      await page.keyboard.press("Escape");
      const forbidden = j.stub.net.writes().filter((r) => /\/experiments|\/approvals|\/authoring|\/drafts|\/research\/runs|alpha-import|\/observations/.test(r.path));
      expect(forbidden.map((r) => `${r.method} ${r.path}`)).toEqual([]);
    });
    await j.settled("05 after VS-A");
  },
};

/** VS-A, alpha pinned (writeFixture `agent`): the lesson is saved from the analysis card with its refs, no value. */
export const VS_A_LESSON: Journey = {
  id: "vs-a-lesson",
  title: "VS-A · Save lesson on the analysis card with an alpha pinned (POST observations, no value, refs from the read)",
  scenario: () => analysisScenario({ seed: "agent", title: "Long lower wick + volume" }),
  async walk(j) {
    const { page } = j;
    const sid = [...j.stub.world.sessions.keys()][0];
    await j.step("AL1 02 agent view: analysis card with alpha pinned (not required)", async () => {
      await go(j, `${ROOT}/write/${sid}`, SCREEN.write);
      await page.locator("[data-analysis-card] [data-status-chip]").first().waitFor();
    });
    await j.settled("02 agent");
    await j.step("AL2 Save lesson → Record observation → one POST, receipt from the server", async () => {
      const card = page.locator("[data-analysis-card]").first();
      await card.getByRole("button", { name: "Save lesson" }).click();
      const form = card.getByRole("form", { name: "Save lesson" });
      await form.getByRole("textbox", { name: "lesson" }).fill("long wicks cluster after gaps on this fixture");
      await form.getByRole("button", { name: "Record observation" }).dblclick();
      await until(async () => j.stub.bodiesOf("POST", "/observations").length >= 1, 10_000, "POST observations");
      await expect(page.getByText(/Lesson saved as obs_[a-z2-7]{20} · nothing on this screen is a verdict/)).toBeVisible();
      expect(j.stub.bodiesOf("POST", "/observations").length).toBe(1);
      const body = j.stub.bodiesOf("POST", "/observations")[0] as { value: unknown; run_id: unknown; refs: Array<{ operation_id: string }> };
      expect(body.value).toBeNull();
      expect(body.run_id).toBeNull();
      expect(body.refs[0].operation_id).toBe("aiNativeAnalysisGetV1");
    });
    await j.settled("02 lesson saved");
  },
};

/* ================================================================ VS-B */

export const cta = (page: Page) => page.locator("[data-header-cta] button").first();
export const ctaReason = (page: Page) => page.locator("[data-header-cta] [data-reason]").first();
export const resultValue = (page: Page, key: string) => page.locator(`[data-result="${key}"] .v`).first();
export const resultNote = (page: Page, key: string) => page.locator(`[data-result="${key}"] .n`).first();

/** Every `rrun_…` id on screen carries `· FIXTURE` (text and title). */
export async function unlabelledRuns(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const text = document.body.innerText;
    for (const match of text.matchAll(/rrun_[0-9a-f]{32}(?![0-9a-f])(.{0,12})/g)) {
      if (!/^\s*·\s*FIXTURE/.test(match[1])) out.push(`text: ${match[0].slice(0, 60)}`);
    }
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("[title*='rrun_']"))) {
      const t = el.getAttribute("title") ?? "";
      if (!/FIXTURE/.test(t)) out.push(`title: ${t.slice(0, 80)}`);
    }
    return out;
  });
}

export const VS_B_FIXTURE: Journey = {
  id: "vs-b-fixture",
  title: "VS-B fixture path · 03 Check → Register DRAFT → Prepare experiment → 04 Approve & run on the FIXTURE runtime (real VS-B NOT_RUN)",
  scenario: () => authoringScenario(),
  async walk(j) {
    const { page } = j;
    await j.step("B1 03 clean: Check candidate offered, gates NOT_RUN, no receipt", async () => {
      await go(j, `${ROOT}/refine/${SID}`, SCREEN.refine);
      await expect(cta(page)).toHaveText("Check candidate");
      await expect(page.locator("[data-gate-line]")).toContainText("not checked · gates NOT_RUN · no receipt");
    });
    await j.settled("03 clean");
    await j.step("B2 Check candidate → one POST validations → 7 gates PASS from the receipt → Review registration", async () => {
      await cta(page).click();
      await expect(page.locator("[data-gate-strip] button")).toHaveText(["1✓", "2✓", "3✓", "4✓", "5✓", "6✓", "7✓"]);
      await expect(page.locator("[data-gate-line]")).toContainText("· 7 PASS · all_pass true · expires");
      expect(j.stub.bodiesOf("POST", "/authoring/validations").length).toBe(1);
      await expect(cta(page)).toHaveText("Review registration");
    });
    await j.settled("03 PASS");
    await j.step("B3 Review registration → card (DRAFT needs no evidence) → Register DRAFT (double click = one POST) → registered from the Import receipt", async () => {
      await cta(page).click();
      const review = page.locator("[data-refine-card='review']");
      await expect(review).toContainText("registration only · no run, no activation");
      await expect(review).toContainText("none required for a DRAFT");
      const register = review.getByRole("button", { name: "Register DRAFT" });
      await expect(register).toBeFocused();
      await register.dblclick();
      const card = page.locator("[data-refine-card='registered']");
      await expect(card).toContainText("av_sma-regime-example_1.1.0");
      await expect(card).toContainText("Import receipt · replayed false");
      expect(j.stub.bodiesOf("POST", "/authoring/registrations").length).toBe(1);
    });
    await j.settled("03 registered");
    await j.step("B4 Prepare experiment (server affordance) → one POST experiments → 04 review, run UNBOUND", async () => {
      await expect(cta(page)).toHaveText("Prepare experiment");
      await expect(cta(page)).toBeEnabled();
      await cta(page).click();
      await page.locator(SCREEN.verify).waitFor();
      await expect(cta(page)).toHaveText("Approve & run");
      expect(j.stub.bodiesOf("POST", "/experiments").length).toBe(1);
      await expect(resultValue(page, "run_id")).toHaveText("UNBOUND");
      await expect(resultNote(page, "run_id")).toHaveText("awaiting your approval");
      await expect(page.locator("[data-runtime-fixture]").first()).toHaveText("FIXTURE");
    });
    await j.settled("04 review");
    await j.step("B5 Approve & run (double click = one POST) → 202 dispatch intent, not a run; no run id before admission", async () => {
      await cta(page).dblclick();
      await expect(page.locator("[data-stage-detail]")).toHaveText("run · 202 · dispatch intent · not a run · admission next");
      expect(j.stub.bodiesOf("POST", "/approvals").length).toBe(1);
      await expect(resultValue(page, "run_id")).toHaveText("UNBOUND");
      await expect(resultNote(page, "run_id")).toHaveText("admission pending");
      expect(await page.evaluate(() => /rrun_[0-9a-f]{8}/.test(document.body.innerText))).toBe(false);
    });
    await j.settled("04 intent");
    await j.step("B6 FIXTURE authority admits: run id with · FIXTURE everywhere, evidence PENDING_RUN_EVIDENCE", async () => {
      await expect(resultValue(page, "evidence")).toHaveText("PENDING_RUN_EVIDENCE", { timeout: 20_000 });
      await expect(resultValue(page, "run_id")).toHaveText(/^rrun_[0-9a-f]{32} · FIXTURE$/);
      expect(await unlabelledRuns(page)).toEqual([]);
    });
    await j.settled("04 admitted FIXTURE");
  },
};

/* ================================================================ VS-C */

const cellsOf = (page: Page, key: string) => page.locator(`[data-node-row="${key}"] td`).allTextContents();

export const VS_C: Journey = {
  id: "vs-c",
  title: "VS-C · 04 batch: unknown → reconcile → same run everywhere → EXPIRED → Review remaining work → re-approve, carried / reused ids unchanged",
  scenario: () => batchScenario(),
  async walk(j) {
    const { page } = j;
    const x = () => batchState(j.stub.world.byId.get(SID)!);
    await j.step("C1 04 recover: a.w1 OUTCOME_UNKNOWN, nothing resent", async () => {
      await go(j, `${ROOT}/verify/${SID}`, SCREEN.verify);
      await expect(page.locator("[data-activity-chip]").first()).toHaveText("submit outcome unknown");
    });
    await j.settled("04 outcome unknown");
    await j.step("C2 automatic reconcile: UNKNOWN then FOUND, never a third after FOUND, never a dispatch", async () => {
      await until(async () => x().reconciles >= 2, 25_000, "two reconciles");
      await expect(page.locator("[data-activity-chip]").first()).toHaveText("awaiting approval", { timeout: 15_000 });
      await page.waitForTimeout(3_000);
      expect(x().answers).toEqual(["UNKNOWN", "FOUND"]);
      expect(j.stub.net.writes("/dispatch")).toEqual([]);
    });
    await j.settled("04 reconciled");
    const run = () => x().admitted.run_id as string;
    await j.step("C3 select a.w1 (snapshot query): header, Results and card read the same run", async () => {
      await page.locator("[data-select-node='a.w1']").click();
      await expect(resultValue(page, "run_id")).toHaveText(run());
      expect(j.stub.net.api((r) => r.path.endsWith("/snapshot") && r.search.includes("node_id=")).length).toBeGreaterThan(0);
      await expect(page.locator("[data-selected-work]").first()).toContainText(run());
      await expect(page.locator("[data-verify-card='experiment']").first()).toContainText(`a w1 · ${run()} · RUNNING`);
    });
    await j.settled("04 a.w1 selected");
    await j.step("C4 EXPIRED: not-started nodes blocked, Run the rest disabled APPROVAL_EXPIRED, Review remaining work offered", async () => {
      await expect(resultNote(page, "approval")).toHaveText("3 not started are blocked");
      await expect(resultValue(page, "approval")).toContainText("EXPIRED");
      await expect(cta(page)).toHaveText("Review remaining work");
      await expect(cta(page)).toBeEnabled();
      await expect(page.locator("[data-run-rest]").first()).toBeDisabled();
      await expect(page.locator("[data-run-rest-reason]").first()).toHaveText("APPROVAL_EXPIRED");
    });
    await j.settled("04 expired");
    await j.step("C5 Review remaining work → one POST remaining-plan → Approve batch; carried keeps its run, reused keep theirs", async () => {
      await cta(page).click();
      await expect(cta(page)).toHaveText("Approve batch");
      expect(j.stub.bodiesOf("POST", "/remaining-plan").length).toBe(1);
      const aw1 = await cellsOf(page, "a.w1");
      expect(aw1[3]).toContain("carried · same command key");
      expect(aw1[5]).toBe(run());
      expect((await cellsOf(page, "a.w2"))[5]).toBe("rrun_22222222222222222222222222222222 · reused");
      expect((await cellsOf(page, "a.w3"))[5]).toBe("rrun_33333333333333333333333333333333 · reused");
    });
    await j.settled("04 remaining plan");
    await j.step("C6 Approve batch → one POST approvals for the EXECUTE nodes only → Batch approved; ids unchanged, nothing dispatched", async () => {
      await cta(page).click();
      await expect(cta(page)).toHaveText("Batch approved");
      const bodies = j.stub.bodiesOf("POST", "/approvals") as Array<{ node_ids: string[] }>;
      expect(bodies.length).toBe(1);
      const executes = x().remaining!.nodes.filter((n) => n.disposition === "EXECUTE").map((n) => n.node_id).sort();
      expect([...bodies[0].node_ids].sort()).toEqual(executes);
      expect((await cellsOf(page, "a.w1"))[5]).toBe(run());
      expect((await cellsOf(page, "a.w2"))[5]).toBe("rrun_22222222222222222222222222222222 · reused");
      expect(j.stub.net.writes("/dispatch")).toEqual([]);
      expect(x().reconciles).toBe(2);
    });
    await j.settled("04 batch approved");
  },
};

/* ================================================================ VS-D */

const decisionOn06 = (page: Page, id: string) => page.locator(`[data-record="${id}"][data-next-card="decision"]`).first();

/** 05 readout → Request review → READY → decision draft PROPOSED → Review decision (06). Shared by both VS-D walkers. */
async function readoutToDecision(j: J): Promise<string> {
  const { page } = j;
  const x = () => memoryState(j.stub.world.byId.get(SID)!);
  const card = page.locator("[data-memory-readout]").first();
  await j.step("D1 05 readout: review NOT_REQUESTED, Request review offered (one model turn · no QuantBT run)", async () => {
    await go(j, `${ROOT}/read-results/${SID}`, SCREEN.read);
    await expect(card).toHaveAttribute("data-review-state", "NOT_REQUESTED");
    await expect(page.getByRole("button", { name: "Request review", exact: true })).toBeEnabled();
  });
  await j.settled("05 review not requested");
  await j.step("D2 Request review (double click = one POST) → GENERATING, locked Retry review with its reason", async () => {
    await page.getByRole("button", { name: "Request review", exact: true }).dblclick();
    await until(async () => j.stub.bodiesOf("POST", "/reviews").length >= 1, 10_000, "POST reviews");
    await expect(page.getByRole("button", { name: "Retry review", exact: true })).toBeDisabled();
    expect(j.stub.bodiesOf("POST", "/reviews").length).toBe(1);
    expect(x().readout.review.state).toBe("GENERATING");
  });
  await j.step("D3 the screen polls the attempt: READY shown only after the stub served READY; the loop stops", async () => {
    await expect(card).toHaveAttribute("data-review-state", "READY", { timeout: 20_000 });
    expect(x().reviewReads).toBeGreaterThanOrEqual(2);
    const reads = x().reviewReads;
    await page.waitForTimeout(4_000);
    expect(x().reviewReads).toBe(reads);
    const compute = j.stub.net.writes().filter((r) => /\/experiments|\/plans|\/approv|\/dispatch|\/commands|\/runs/.test(r.path));
    expect(compute.map((r) => `${r.method} ${r.path}`)).toEqual([]);
  });
  await j.settled("05 review READY");
  let record = "";
  await j.step("D4 Save lesson → record as decision draft (rationale required) → one POST decisions → PROPOSED card with Review decision", async () => {
    await card.getByRole("button", { name: "Save lesson" }).click();
    const form = page.getByRole("form", { name: "Save lesson" });
    await form.getByRole("radio", { name: /record as decision draft/ }).check();
    await form.getByRole("combobox", { name: "kind" }).selectOption("ACCEPT_FOR_NEXT_TEST");
    await form.getByRole("textbox", { name: "rationale" }).fill("Test RSI 9 on w3 with matched fees.");
    await form.getByRole("button", { name: "Record decision draft" }).dblclick();
    await until(async () => x().pending !== null, 10_000, "decision PROPOSED by the stub");
    record = x().pending as string;
    await expect(page.locator(`[data-record="${record}"]`).first()).toContainText("rejects nothing · source unchanged · no new run");
    await expect(page.locator("[data-lesson-saved]").first()).toContainText(`decision draft recorded · ${record} · ACCEPT_FOR_NEXT_TEST · PROPOSED`);
    expect(j.stub.bodiesOf("POST", "/decisions").length).toBe(1);
    expect(j.stub.net.writes().filter((r) => /\/accept|\/reject/.test(r.path))).toEqual([]);
  });
  await j.settled("05 decision proposed");
  await j.step("D5 Review decision → 06 Next version with the decision card (no accept call made by 05)", async () => {
    j.stub.net.screen = "06 next";
    await page.locator(`[data-record="${record}"]`).first().getByRole("button", { name: "Review decision" }).click();
    await page.locator(SCREEN.next).waitFor();
    await expect(decisionOn06(page, record)).toBeVisible({ timeout: 15_000 });
    await expect(decisionOn06(page, record).locator('[data-card-row="profile"]')).toContainText("expected revision prv_nextaaaaaaaaaaaaaaaa");
  });
  await j.settled("06 decision proposed");
  return record;
}

export const VS_D: Journey = {
  id: "vs-d",
  title: "VS-D · 05 readout → Request review → decision draft → 06 accept → child draft → Register DRAFT → Prepare next experiment",
  scenario: () => memoryScenario(),
  async walk(j) {
    const { page } = j;
    const x = () => memoryState(j.stub.world.byId.get(SID)!);
    const record = await readoutToDecision(j);
    await j.step("D6 Reject dialog: modal, focus on Keep proposal, Esc closes and returns focus to Reject (nothing posted)", async () => {
      const reject = decisionOn06(page, record).getByRole("button", { name: "Reject", exact: true });
      await reject.click();
      const dialog = page.getByRole("dialog", { name: "Reject decision" });
      await expect(dialog).toHaveAttribute("aria-modal", "true");
      await expect(dialog.getByRole("button", { name: "Keep proposal" })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(reject).toBeFocused();
      expect(j.stub.bodiesOf("POST", "/reject")).toEqual([]);
    });
    await j.step("D7 Accept decision (double click = one POST against the revision on screen) → ACCEPTED, you · USER, new revision", async () => {
      await decisionOn06(page, record).getByRole("button", { name: "Accept decision" }).dblclick();
      await until(async () => j.stub.bodiesOf("POST", "/accept").length >= 1, 10_000, "POST accept");
      await expect(decisionOn06(page, record).locator('[data-card-row="state"]')).toContainText("ACCEPTED");
      await expect(decisionOn06(page, record).locator('[data-card-row="actor"]')).toContainText("you · USER");
      await expect(decisionOn06(page, record).locator('[data-card-row="profile"]')).toContainText("revision prv_nextbbbbbbbbbbbbbbbb");
      expect(j.stub.bodiesOf("POST", "/accept").length).toBe(1);
      expect((j.stub.bodiesOf("POST", "/accept")[0] as { expected_profile_revision: string }).expected_profile_revision).toBe("prv_nextaaaaaaaaaaaaaaaa");
      await expect(decisionOn06(page, record).getByRole("button", { name: "Accept decision" })).toHaveCount(0);
    });
    await j.settled("06 decision accepted");
    await j.step("D8 Ask session: Create child draft disabled with its reason → Build (one PATCH context.update) → enabled", async () => {
      const create = page.locator('[data-next-card="no-source"]').first().getByRole("button", { name: "Create child draft" });
      await expect(create).toBeDisabled();
      const reasonId = await create.getAttribute("aria-describedby");
      expect(reasonId).toBeTruthy();
      await expect(page.locator(`[id="${reasonId}"]`)).toContainText("Ask never edits · switch to Build");
      await page.getByRole("button", { name: "Build", exact: true }).click();
      await expect(page.getByRole("button", { name: "Build", exact: true })).toHaveAttribute("aria-pressed", "true");
      const patch = j.stub.bodiesOf("PATCH", "/context").at(-1) as { mode?: string };
      expect(patch.mode).toBe("BUILD");
      await expect(create).toBeEnabled();
    });
    await j.step("D9 Create child draft from the registered parent → one POST drafts → child card UNBOUND, nothing inherited", async () => {
      const source = page.locator('[data-next-card="no-source"]').first();
      await source.getByRole("button", { name: "Create child draft" }).dblclick();
      await until(async () => j.stub.bodiesOf("POST", "/drafts").length >= 1, 10_000, "POST drafts");
      const child = page.locator('[data-next-card="child"]').first();
      await expect(child).toContainText("derived_from_source av_a-memory_1_1_0");
      await expect(child).toContainText("none claimed · the child inherits no run, evidence or claim");
      expect(j.stub.bodiesOf("POST", "/drafts").length).toBe(1);
      expect(x().phase).toBe("child");
    });
    await j.settled("06 child draft");
    await j.step("D10 Register 1.1.0 → dialog (focus Cancel) → Register DRAFT → registered card from the receipt", async () => {
      await page.locator("[data-header-cta]").getByRole("button", { name: "Register 1.1.0" }).click();
      const dialog = page.getByRole("dialog", { name: "Register 1.1.0" });
      await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
      await dialog.getByRole("button", { name: "Register DRAFT" }).dblclick();
      await until(async () => j.stub.bodiesOf("POST", "/authoring/registrations").length >= 1, 10_000, "POST registrations");
      const registered = page.locator('[data-next-card="registered"]').first();
      await expect(registered).toContainText("av_a-memory_1_2_0");
      await expect(registered).toContainText("UNBOUND · no run of 1.1.0 yet");
      expect(j.stub.bodiesOf("POST", "/authoring/registrations").length).toBe(1);
    });
    await j.settled("06 registered");
    await j.step("D11 Prepare next experiment → one POST experiments (REGISTERED_ALPHA_VERSION child) → 04 review, run UNBOUND", async () => {
      await page.locator('[data-next-card="registered"]').first().getByRole("button", { name: "Prepare next experiment" }).dblclick();
      await page.locator(SCREEN.verify).waitFor({ timeout: 15_000 });
      expect(j.stub.bodiesOf("POST", "/experiments").length).toBe(1);
      const body = j.stub.bodiesOf("POST", "/experiments")[0] as { spec: { source: { kind: string; alpha_version_id: string } } };
      expect(body.spec.source).toMatchObject({ kind: "REGISTERED_ALPHA_VERSION", alpha_version_id: "av_a-memory_1_2_0" });
      await expect(resultValue(page, "run_id")).toHaveText("UNBOUND");
      expect(j.stub.net.writes("/approvals")).toEqual([]);
    });
    await j.settled("04 after VS-D");
  },
};

export const VS_D_REJECT: Journey = {
  id: "vs-d-reject",
  title: "VS-D · 06 reject: dialog with an optional reason → REJECTED with the reason, no Accept, nothing created",
  scenario: () => memoryScenario(),
  async walk(j) {
    const { page } = j;
    const record = await readoutToDecision(j);
    await j.step("DR1 Reject → reason → Reject (double click = one POST) → REJECTED card with the server reason", async () => {
      await decisionOn06(page, record).getByRole("button", { name: "Reject", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Reject decision" });
      await dialog.getByLabel("reason · optional").fill("Edit the proposal instead.");
      await dialog.getByRole("button", { name: "Reject", exact: true }).dblclick();
      await until(async () => j.stub.bodiesOf("POST", "/reject").length >= 1, 10_000, "POST reject");
      await expect(decisionOn06(page, record).locator("[data-card-status]")).toHaveText("REJECTED");
      await expect(decisionOn06(page, record)).toContainText("Edit the proposal instead.");
      await expect(decisionOn06(page, record).getByRole("button", { name: "Accept decision" })).toHaveCount(0);
      expect(j.stub.bodiesOf("POST", "/reject").length).toBe(1);
      expect(j.stub.net.writes().filter((r) => /\/accept|\/drafts|\/experiments|\/registrations/.test(r.path))).toEqual([]);
    });
    await j.settled("06 decision rejected");
  },
};

/* ================================================================ VS-E */

const DRAFT_TEXT = "Compare w3 with the matched-fee window before deciding.";
/** The identity line of the screen (session · workspace · scope), or "" when the screen draws none. */
const identityText = async (page: Page) => ((await page.locator(".an-identity-rest").count()) ? (await page.locator(".an-identity-rest").first().innerText()).trim() : "");

export const VS_E_PARTIAL: Journey = {
  id: "vs-e-partial",
  title: "VS-E partial · 01 evidence card → Open evidence → Research route → Back keeps scope, pins and the composer draft (entries from Research NOT_APPLICABLE · BR-86)",
  scenario: () => evidenceScenario(),
  async walk(j) {
    const { page } = j;
    const card = page.locator(`[data-evidence-card="${RUN_A}"]`).first();
    const composer = page.getByRole("textbox", { name: "Message" });
    let identity = "";
    await j.step("E1 01 session: run pinned, evidence card from the Activity read (REAL label, link to the Evidence Hub)", async () => {
      await go(j, `${ROOT}/s/${SID}`, SCREEN.start);
      await expect(card).toBeVisible();
      await expect(card.getByText("Evidence · REAL run")).toBeVisible();
      await expect(card.getByRole("link", { name: "Open evidence" })).toHaveAttribute("href", `/research/quantbt/runs/${RUN_A}/evidence`);
      identity = await identityText(page);
    });
    await j.settled("01 evidence card");
    await j.step("E2 type a composer draft, do not send", async () => {
      await composer.fill(DRAFT_TEXT);
      await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled();
    });
    await j.step("E3 Open evidence → the Research Evidence Hub route (same tab, AI Native unmounted)", async () => {
      j.stub.net.screen = "research evidence";
      await card.getByRole("link", { name: "Open evidence" }).click();
      await page.waitForURL(new RegExp(`/research/quantbt/runs/${RUN_A}/evidence$`));
      await expect(page.locator(".an-root")).toHaveCount(0);
      await until(async () => j.stub.net.api((r) => r.path.startsWith(`/api/v1/quantbt/runs/${RUN_A}/evidence`)).length > 0, 15_000, "Evidence Hub read");
      await quiet(page, j.stub);
    });
    await j.step("E4 browser Back → 01 of the same session: scope, pins and the unsent draft kept; nothing written", async () => {
      j.stub.net.screen = `${ROOT}/s/${SID}`;
      await page.goBack();
      await page.waitForURL(new RegExp(`/ai-native/s/${SID}$`));
      await page.locator(SCREEN.start).first().waitFor();
      await expect(card).toBeVisible();
      await expect(composer).toHaveValue(DRAFT_TEXT);
      expect(await identityText(page)).toBe(identity);
      const writes = j.stub.net.writes().map((r) => `${r.method} ${r.path}`);
      expect(writes).toEqual([]);
      const pins = j.stub.world.byId.get(SID)!.pinned.map((p) => `${p.ref_kind}:${p.ref}`);
      expect(pins).toEqual([`RUN:${RUN_A}`]);
    });
    await j.settled("01 after Back");
    j.note("Entries from inside Research screens into AI Native: NOT_APPLICABLE · BR-86 (no such entry is offered by the Research module).");
  },
};

/* ================================================================ VS-F */

const switchSelect = (page: Page) => page.getByLabel("Switch provider", { exact: true }).and(page.locator("select"));

async function openContextTab(page: Page): Promise<void> {
  const tab = page.getByRole("tab", { name: "Context" });
  if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click();
  await page.locator("[data-context-panel]").first().waitFor();
}

async function openConversationTab(page: Page): Promise<void> {
  const tab = page.getByRole("tab", { name: "Conversation" });
  if ((await tab.count()) && (await tab.getAttribute("aria-selected")) !== "true") await tab.click();
}

export const VS_F: Journey = {
  id: "vs-f",
  title: "VS-F · provider fails after a completed tool → reload keeps card and failure → Retry turn = one POST, no compute → Switch provider only while offered",
  scenario: () => providerScenario(),
  async walk(j) {
    const { page } = j;
    const s = () => j.stub.world.byId.get(SID)!;
    const card = page.locator(`[data-evidence-card="${RUN_A}"]`).first();
    /* PROVIDER_UNAVAILABLE is worded by the screen's recover card (the S8 provider card owns only the provider-specific codes, providerOwnsFailure). */
    const failure = page.locator('[data-recover="failed"]').first();
    await j.step("F1 01 session, no task: Switch provider offered (admitted profiles only)", async () => {
      await go(j, `${ROOT}/s/${SID}`, SCREEN.start);
      await openContextTab(page);
      await expect(switchSelect(page)).toBeEnabled();
      expect(await switchSelect(page).locator("option").evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value))).toEqual(["profile_test_adapter_a", "profile_test_adapter_b"]);
    });
    await j.settled("01 provider offered");
    await j.step("F2 Send → while the task RUNS, Switch provider is not offered (server reason TASK_BUSY)", async () => {
      await page.getByRole("textbox", { name: "Message" }).fill("Read the evidence of the pinned run");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await until(async () => s().latestTask?.state === "RUNNING", 10_000, "task RUNNING");
      const seen: string[] = [];
      for (let i = 0; i < 12 && s().latestTask?.state === "RUNNING"; i += 1) {
        const note = await page.locator("[data-switch-note]").count();
        const sel = await switchSelect(page).count();
        const snaps = j.stub.net.api((r) => r.path.endsWith("/snapshot")).length;
        seen.push(`${i}:note${note}:select${sel}:snap${snaps}`);
        await page.waitForTimeout(100);
      }
      j.note(`F2 timeline ${seen.join(" ")}`);
      expect(seen.some((x) => x.includes("note1") && x.includes("select0"))).toBe(true);
      await openConversationTab(page);
    });
    await j.step("F3 tool completed (evidence card), then PROVIDER_UNAVAILABLE: one recover card (not also the provider card) with one Retry turn, message kept", async () => {
      await expect(card).toBeVisible({ timeout: 15_000 });
      await expect(failure).toBeVisible({ timeout: 15_000 });
      await expect(failure).toContainText("provider unavailable");
      await expect(failure).toContainText("what ran · your message was stored · what did not · the model turn");
      await expect(page.locator("[data-provider-failure]")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Retry turn" })).toHaveCount(1);
      await expect(page.getByRole("button", { name: /^Retry/ })).toHaveCount(1);
      expect(s().latestTask?.state).toBe("WAITING_INPUT");
    });
    await j.settled("01 provider failed");
    await j.step("F4 reload: the evidence card, the failure and its single Retry are drawn again from the Activity read", async () => {
      await page.reload();
      await page.locator(SCREEN.start).first().waitFor();
      await openConversationTab(page);
      await expect(card).toBeVisible({ timeout: 15_000 });
      await expect(failure).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole("button", { name: /^Retry/ })).toHaveCount(1);
      await expect(page.getByText("Read the evidence of the pinned run").first()).toBeVisible();
    });
    await j.settled("01 failure after reload");
    await j.step("F5 Retry turn (double click) → one POST turns/:id/retry, no new message, no compute; the answer arrives, the card stays", async () => {
      const messagesBefore = j.stub.bodiesOf("POST", "/messages").length;
      await page.getByRole("button", { name: "Retry turn" }).dblclick();
      await until(async () => j.stub.bodiesOf("POST", "/retry").length >= 1, 10_000, "POST retry");
      await expect(page.getByText("Can chon pham vi truoc khi doc evidence.", { exact: false }).first()).toBeVisible({ timeout: 15_000 });
      expect(j.stub.bodiesOf("POST", "/retry").length).toBe(1);
      expect(j.stub.bodiesOf("POST", "/messages").length).toBe(messagesBefore);
      const compute = j.stub.net.writes().filter((r) => /\/experiments|\/approvals|\/analyses|\/episodes|\/dispatch|\/runs|\/reviews/.test(r.path));
      expect(compute.map((r) => `${r.method} ${r.path}`)).toEqual([]);
      await expect(card).toBeVisible();
      await expect(failure).toHaveCount(0);
    });
    await j.settled("01 retried");
    await j.step("F6 task done → Switch provider offered again → profile B → confirm (double click = one POST) → recorded, select unchanged until the snapshot says so", async () => {
      await openContextTab(page);
      await expect(switchSelect(page)).toBeEnabled({ timeout: 10_000 });
      await switchSelect(page).selectOption("profile_test_adapter_b");
      await page.locator("[data-switch-go]").dblclick();
      await until(async () => providerState(s()).preferences >= 1, 10_000, "POST provider");
      await expect(page.locator("[data-switch-recorded]")).toContainText("switch recorded · prf_pige6rm2nmn7l53ravum · profile_test_adapter_b · effective at the next attempt");
      expect(providerState(s()).preferences).toBe(1);
      await expect(switchSelect(page)).toHaveValue("profile_test_adapter_a");
      await openConversationTab(page);
    });
    await j.settled("01 switch recorded");
  },
};

/* ================================================================ VS-G */

/** The reason a disabled control exposes: its `aria-describedby` text, else its title. */
export async function disabledReason(control: Locator): Promise<string> {
  const ids = (await control.getAttribute("aria-describedby")) ?? "";
  const page = control.page();
  const parts: string[] = [];
  for (const id of ids.split(/\s+/).filter(Boolean)) {
    const el = page.locator(`[id="${id}"]`);
    if (await el.count()) parts.push((await el.first().textContent()) ?? "");
  }
  return parts.join(" ").trim() || ((await control.getAttribute("title")) ?? "");
}

export const VS_G: Journey = {
  id: "vs-g",
  title: "VS-G partial · exposure carried on the child (06), Branch never resets it; cutoff typed absence on 05; cutoff refusal and retrospective switch UNREACHABLE (no contract sample)",
  scenario: () => memoryScenario({ exposure: true, start: "child" }),
  async walk(j) {
    const { page } = j;
    await j.step("G1 06 child draft: Context lists the parent's exposure unit and the same unit inherited by the child (never reset)", async () => {
      await go(j, `${ROOT}/next/${SID}`, SCREEN.next);
      await expect(page.locator('[data-next-card="child"]').first()).toBeVisible({ timeout: 15_000 });
      await openContextTab(page);
      const unit = page.locator("[data-exposure-unit]").first();
      await expect(unit).toContainText(`${RUN_A}`);
      await expect(unit).toContainText("EXPOSURE_REQUIRES_REVIEW · holdout · NOT_TRACKED");
      const inherited = page.locator("[data-exposure-inherited]").first();
      await expect(inherited).toContainText("carried from av_a-memory_1_1_0");
      await expect(inherited.locator(".v")).toHaveAttribute("title", /carried on branch, never reset$/);
    });
    await j.settled("06 exposure inherited");
    await j.step("G2 Branch: disabled with its reason, says the exposure is carried (no reset path offered)", async () => {
      await page.getByRole("tab", { name: "Activity" }).click();
      const control = page.getByRole("group", { name: "Agent controls" }).getByRole("button", { name: "Branch", exact: true });
      await expect(control).toBeDisabled();
      await expect(control).toHaveAttribute("title", "exposure is carried on a branch, never reset");
      expect(await disabledReason(control)).toContain("Branch · tasks.control branch · NOT_AVAILABLE · use Create child draft");
    });
    await j.step("G3 05 Details: cutoff is a typed absence (NOT_RESOLVED), never a made-up date; no retrospective switch is drawn", async () => {
      await go(j, `${ROOT}/read-results/${SID}`, SCREEN.read);
      await openContextTab(page);
      const opener = page.locator("[data-context-panel]").getByRole("button", { name: "Details ›" }).first();
      await opener.click();
      const drawer = page.getByRole("dialog", { name: "Details" });
      await expect(drawer).toBeVisible();
      await expect(drawer.locator(".an-kv").filter({ hasText: /^cutoff/ }).first()).toContainText("NOT_RESOLVED");
      await page.keyboard.press("Escape");
      await expect(drawer).toHaveCount(0);
      await expect(opener).toBeFocused();
      expect(await page.evaluate(() => /retrospective/i.test(document.body.innerText))).toBe(false);
    });
    await j.settled("05 cutoff absent");
    j.note("UNREACHABLE · cutoff refusal: the contract has no typed refusal or result for a causal task asking labels / evidence / summary past the cutoff (only AiNativeEpisodeForward.label_available, every sample true); the FE draws none. Missing: an analysis or turn sample with a cutoff refusal (Backend request).");
    j.note("UNREACHABLE · retrospective switch: no action id, mode or field for a retrospective switch exists in ai-native-session.openapi.json; the FE offers none (checked: no 'retrospective' text on 05 / 06).");
    j.note("UNREACHABLE · indirect exposure (note / summary / image captions): no sample carries an exposure of channel NOTE / SUMMARY / CAPTION.");
  },
};

/* ================================================================ S10-A1 */

/**
 * S10 · 02 Cancel on a queued analysis (BR-43) and the ANALYSIS_ATTEMPT
 * event (DX-293): one POST cancel with `{}`, the card reads CANCELLED from
 * the answer, the event re-reads the analysis with its validator (304), and
 * nothing else is written.
 */
export const S10_CANCEL: Journey = {
  id: "s10-cancel",
  title: "S10 · 02 Cancel analysis → CANCELLED from the answer → ANALYSIS_ATTEMPT event → re-read with If-None-Match",
  scenario: () => cancelScenario(),
  async walk(j) {
    const { page } = j;
    const s = [...j.stub.world.sessions.values()][0];
    const x = cancelState(s);
    const card = page.locator(`[data-analysis-card="${x.analysisId}"]`).first();
    await j.step("K1 02: the queued analysis offers Cancel analysis", async () => {
      await go(j, `${ROOT}/write/${s.session_id}`, SCREEN.write);
      await expect(card).toHaveAttribute("data-analysis-status", "QUEUED");
      await expect(card.getByRole("button", { name: "Cancel analysis", exact: true })).toBeEnabled();
    });
    await j.settled("02 analysis queued (cancel offered)");
    await j.step("K2 Cancel analysis → one POST `{}` → CANCELLED from the server's answer, the note says what happened", async () => {
      const mark = j.stub.net.mark();
      await card.getByRole("button", { name: "Cancel analysis", exact: true }).click();
      await until(async () => j.stub.bodiesOf("POST", "/cancel").length === 1, 10_000, "one POST cancel");
      expect(j.stub.bodiesOf("POST", "/cancel")[0]).toEqual({});
      await expect(card).toHaveAttribute("data-analysis-status", "CANCELLED");
      await expect(card.locator("[data-analysis-cancel-note]")).toHaveText("CANCELLED · attempt 1 · the queued attempt will not run · its slot is released");
      await expect(card.getByRole("button", { name: "Cancel analysis", exact: true })).toBeDisabled();
      const writes = j.stub.net.since(mark).filter((r) => r.write).map((r) => `${r.method} ${r.path}`);
      expect(writes).toEqual([`POST /api/v1/quantbt/ai-native/analyses/${x.analysisId}/attempts/1/cancel`]);
    });
    await j.step("K3 the ANALYSIS_ATTEMPT event re-reads the analysis with its ETag (304), nothing optimistic", async () => {
      await until(async () => x.eventSeq !== null, 10_000, "the ANALYSIS_ATTEMPT event appended");
      /* a poll already in flight when the answer landed may carry the queued validator (200); the event's re-read carries the answer's (304) */
      await until(async () => x.rereads.some((r) => r.inm === String(x.cancelled?.etag) && r.status === 304), 10_000, "the event re-reads the analysis with the answer's validator");
      expect(x.rereads.filter((r) => r.inm === null)).toEqual([]);
      await expect(card).toHaveAttribute("data-analysis-status", "CANCELLED");
    });
    await j.settled("02 analysis cancelled");
  },
};

/**
 * S10 · 05 agent proposals (BR-33, DX-295): `agent proposal` chips, Accept
 * in a modal (one POST, the acceptance row from the re-read), Retract with a
 * reason (tombstone, no Accept), and the core idea (BR-84): NOT_RECORDED,
 * a draft saved, then approved against the null revision (CAS).
 */
export const S10_PROPOSALS: Journey = {
  id: "s10-proposals",
  title: "S10 · 05 agent proposals → Accept / Retract → core idea draft → Approve core (CAS) → Context rows",
  scenario: () => proposalScenario(),
  async walk(j) {
    const { page } = j;
    const s = j.stub.world.byId.get(SID)!;
    const p = profileS10(s);
    const root = page.locator(SCREEN.read);
    await j.step("P1 05: two agent proposals, Accept offered; the core reads NOT_RECORDED", async () => {
      await go(j, `${ROOT}/read-results/${SID}`, SCREEN.read);
      await expect(root.locator(`[data-agent-proposal="${p.proposalId}"]`)).toHaveText("agent proposal");
      await expect(root.locator(`[data-agent-proposal="${p.retractId}"]`)).toHaveText("agent proposal");
      await expect(root.locator(`[data-accept="${p.proposalId}"]`)).toBeEnabled();
      await expect(root.locator("[data-core-panel]").first()).toHaveAttribute("data-core-panel", "NOT_RECORDED");
      await expect(root.locator("[data-core-panel]").first()).toContainText("NOT_RECORDED · no approved core yet");
    });
    await j.settled("05 agent proposals");
    await j.step("P2 Accept proposal → modal (safe button focused) → one POST → the acceptance row from the re-read profile", async () => {
      await root.locator(`[data-accept="${p.proposalId}"]`).click();
      const dialog = page.getByRole("dialog", { name: "Accept proposal" });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Keep as proposal" })).toBeFocused();
      expect(j.stub.bodiesOf("POST", "/accept")).toHaveLength(0);
      await dialog.getByRole("button", { name: "Accept proposal", exact: true }).click();
      await until(async () => j.stub.bodiesOf("POST", `/profile-records/${p.proposalId}/accept`).length === 1, 10_000, "one POST accept");
      await expect(root.locator(`[data-accepted="${p.proposalId}"]`)).toContainText(`accepted · ${p.accepted?.acceptance_id}`);
      await expect(root.locator(`[data-agent-proposal="${p.proposalId}"]`)).toHaveCount(0);
      await expect(root.locator(`[data-accept="${p.proposalId}"]`)).toHaveCount(0);
      expect(Object.keys(j.stub.bodiesOf("POST", "/accept")[0] as object)).toEqual(["idempotency_key"]);
    });
    await j.settled("05 proposal accepted");
    await j.step("P3 Retract the other proposal with a reason → tombstone, body kept, no Accept", async () => {
      await root.locator(`[data-retract="${p.retractId}"]`).click();
      const dialog = page.getByRole("dialog", { name: "Retract record" });
      await dialog.getByRole("textbox").fill("the fee claim cites the wrong lane");
      await dialog.locator("[data-confirm-go]").click();
      await until(async () => j.stub.bodiesOf("POST", `/profile-records/${p.retractId}/retract`).length === 1, 10_000, "one POST retract");
      await expect(root.locator(`[data-tombstone="${p.retractId}"]`)).toContainText(`retracted · ${p.retracted?.retraction_id} · the fee claim cites the wrong lane`);
      await expect(root.locator(`[data-record="${p.retractId}"]`)).toContainText("the fee model is the dominant driver of the gap");
      await expect(root.locator(`[data-accept="${p.retractId}"]`)).toHaveCount(0);
    });
    await j.settled("05 proposal retracted");
    await j.step("P4 core idea: write → Save draft entry (one POST) → select → Approve core against no revision → rows", async () => {
      const panel = root.locator("[data-core-panel]").first();
      await panel.getByRole("textbox").fill("momentum after a volume shock");
      await panel.getByRole("button", { name: "Save draft entry" }).click();
      await until(async () => j.stub.bodiesOf("POST", "/core-entries").length === 1, 10_000, "one POST core-entries");
      const draft = p.core.drafts[0];
      await expect(panel.locator(`[data-core-choice="${String(draft.entry_id)}"]`)).toBeVisible();
      expect(j.stub.bodiesOf("POST", "/core/approve")).toHaveLength(0);
      await panel.locator(`[data-core-choice="${String(draft.entry_id)}"] input`).check();
      await panel.getByRole("button", { name: "Approve core" }).click();
      await until(async () => j.stub.bodiesOf("POST", "/core/approve").length === 1, 10_000, "one POST core/approve");
      expect(j.stub.bodiesOf("POST", "/core/approve")[0]).toMatchObject({ expected_core_revision: null, core_idea_entry_id: draft.entry_id, invariant_entry_ids: [] });
      await expect(root.locator("[data-core-panel]").first()).toHaveAttribute("data-core-panel", String(p.core.core_revision));
      await expect(root.locator("[data-core-panel]").first()).toContainText(`momentum after a volume shock · ${String(draft.entry_id)}`);
    });
    await j.settled("05 core approved");
    await j.step("P5 Context tab names the approved core idea", async () => {
      await page.getByRole("tab", { name: "Context" }).click();
      await expect(page.locator("[data-context-panel]").first()).toContainText("momentum after a volume shock");
    });
    await j.settled("05 context core");
  },
};
