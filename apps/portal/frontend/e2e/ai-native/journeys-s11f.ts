/**
 * AI Native lane · the S11-F1 journeys as walkers.
 *
 * Same rules as `journeys.ts`: a state is expected only after the stub served
 * it (nothing optimistic); each walker runs in `vs-s11f.spec.ts` at 1280 /
 * 1440 / 1680 and in `a11y.spec.ts` with axe at every settled state.
 */
import { expect, type Page } from "@playwright/test";

import { type Journey, ROOT, until } from "./harness";
import { SID } from "../../src/features/ai-native/__tests__/fixtures";

import { go, SCREEN } from "./journeys";
import {
  briefS11F,
  capsulesS11F,
  continuationS11F,
  inputsS11F,
  publishedManifest,
  s11fBriefScenario,
  s11fCapsulesScenario,
  s11fContinuationScenario,
  s11fInputsScenario,
  saveBriefElsewhere,
} from "./sc-s11f";

async function openTab(page: Page, name: string): Promise<void> {
  const tab = page.getByRole("tab", { name, exact: true });
  if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click();
}

/** Writes and reads the stub saw that would mean a model turn, a run or a compute step. */
function computeWrites(j: Parameters<Journey["walk"]>[0], allowed: RegExp): string[] {
  return j.stub.net.writes().filter((r) => /\/messages|\/turns|\/analyses|\/episodes|\/approvals|\/dispatch|\/previews|\/validations|\/plans|\/continuation/.test(r.path) && !allowed.test(r.path)).map((r) => `${r.method} ${r.path}`);
}

/* ================================================================ 04 plan inputs → READY */

/**
 * S11-F1 · 04 (BR-71 / B5-F15-02): an INCOMPLETE probe whose source is a
 * workspace revision reads that revision's contract (the declared FIXED pin
 * prefilled, a range never), the issues gate Check plan, one compile against
 * the head sends the typed windows, pins and seed, and the READY_TO_APPROVE
 * revision comes from the re-read; nothing runs.
 */
export const S11F_VERIFY_INPUTS: Journey = {
  id: "s11f-verify-inputs",
  title: "S11-F1 · 04 INCOMPLETE (WORKSPACE_REVISION) → plan inputs from the B1 contract → Check plan (one compile on the head) → READY_TO_APPROVE from the re-read",
  scenario: () => s11fInputsScenario(),
  async walk(j) {
    const { page } = j;
    const s = j.stub.world.byId.get(SID)!;
    const x = () => inputsS11F(s);
    const form = page.locator("[data-plan-inputs]");
    const check = form.getByRole("button", { name: "Check plan", exact: true });
    await j.step("I1 04: the plan inputs read the revision's contract; FIXED notional prefilled, ranges empty, Check plan gated by the issues", async () => {
      await go(j, `${ROOT}/verify/${SID}`, SCREEN.verify);
      await expect(form).toBeVisible({ timeout: 15_000 });
      await until(async () => j.stub.net.api((r) => r.path.endsWith("/contract")).length > 0, 10_000, "the revision contract read");
      /* S12-A3I (A3 §13.2): a FIXED parameter is drawn read-only (`data-plan-pin-fixed`), its value still in the spec; the lane read it as an input until A4 QA-02 (DX-482). */
      await expect(form.locator("[data-plan-pin-fixed='notional']")).toContainText("1000", { timeout: 10_000 });
      await expect(form.locator("[data-plan-pin='fast']")).toHaveValue("");
      await expect(form).toContainText("IMPORTED_PARAMETER_PIN_REQUIRED");
      await expect(check).toBeDisabled();
    });
    await j.settled("04 plan inputs");
    await j.step("I2 type every asked pin → Check plan enabled → one POST plans against the head with the typed pins and seed", async () => {
      const typed: Record<string, string> = { entry_z: "1.5", fast: "12", gate: "0.004", slow: "48" };
      for (const pin of await form.locator("[data-plan-pin]").all()) {
        const name = String(await pin.getAttribute("data-plan-pin"));
        if ((await pin.inputValue()) === "") await pin.fill(typed[name] ?? "3");
      }
      await expect(check).toBeEnabled();
      const head = x().head;
      await check.dblclick();
      await until(async () => j.stub.bodiesOf("POST", "/plans").length >= 1, 10_000, "POST plans");
      expect(j.stub.bodiesOf("POST", "/plans")).toHaveLength(1);
      const sent = j.stub.bodiesOf("POST", "/plans")[0] as { expected_head_plan_revision_id: string; spec: { source: { kind: string }; pins: Record<string, unknown>; random_seed: number } };
      expect(sent.expected_head_plan_revision_id).toBe(head);
      expect(sent.spec.source.kind).toBe("WORKSPACE_REVISION");
      expect(sent.spec.pins).toMatchObject({ entry_z: { decimal: "1.5" }, notional: 1000 });
      expect(sent.spec.random_seed).toBe(7);
    });
    await j.step("I3 READY_TO_APPROVE from the re-read: the plan row names the new revision, the inputs close, Approve is the server's; no model, no run", async () => {
      await until(async () => x().compiles === 1, 10_000, "one compile");
      await expect(page.locator(SCREEN.verify)).toContainText(`${x().head} · READY_TO_APPROVE`, { timeout: 10_000 });
      await expect(form).toHaveCount(0);
      expect(computeWrites(j, /\/plans$/)).toEqual([]);
    });
    await j.settled("04 plan ready");
  },
};

/* ================================================================ 04 continuation */

/**
 * S11-F1 · 04 (BR-76): a STOPPED continuation sends nothing; Continue the
 * rest is one POST against the continuation seq read; the page then steps
 * each approved node with route 12 (one key per continuation and node) until
 * the server says DONE, and sends nothing after.
 */
export const S11F_VERIFY_CONTINUATION: Journey = {
  id: "s11f-verify-continuation",
  title: "S11-F1 · 04 batch continuation: STOPPED sends nothing → Continue the rest (one POST, expected seq) → ACTIVE → one route 12 step per node → DONE",
  scenario: () => s11fContinuationScenario(),
  async walk(j) {
    const { page } = j;
    const s = j.stub.world.byId.get(SID)!;
    const x = () => continuationS11F(s);
    const start = page.getByRole("button", { name: "Continue the rest", exact: true });
    const stop = page.getByRole("button", { name: "Stop continuing", exact: true });
    let stoppedSeq = 0;
    await j.step("C1 04: continuation STOPPED with its reason; Stop continuing disabled; nothing is sent", async () => {
      await go(j, `${ROOT}/verify/${SID}`, SCREEN.verify);
      stoppedSeq = x().continuation.seq;
      await expect(page.locator(SCREEN.verify)).toContainText(`continuation STOPPED · seq ${stoppedSeq} · USER_STOPPED`, { timeout: 15_000 });
      await expect(start).toBeEnabled();
      await expect(stop).toBeDisabled();
      await page.waitForTimeout(1_000);
      expect(j.stub.bodiesOf("POST", "/dispatch")).toHaveLength(0);
    });
    await j.settled("04 continuation stopped");
    await j.step("C2 Continue the rest (double click) → one POST continuation START against the seq read", async () => {
      await start.dblclick();
      await until(async () => j.stub.bodiesOf("POST", "/continuation").length >= 1, 10_000, "POST continuation");
      expect(j.stub.bodiesOf("POST", "/continuation")).toHaveLength(1);
      expect(j.stub.bodiesOf("POST", "/continuation")[0]).toMatchObject({ action: "START", plan_revision_id: x().plan.plan_revision_id, expected_continuation_seq: stoppedSeq });
    });
    await j.step("C3 the open page steps each approved node (route 12, continuation id, one key per node) until DONE · NOTHING_REMAINING", async () => {
      await until(async () => x().continuation.state === "DONE", 30_000, "the continuation DONE");
      await expect(page.locator(SCREEN.verify)).toContainText(`continuation DONE · seq ${stoppedSeq + 1} · NOTHING_REMAINING`, { timeout: 15_000 });
      const steps = j.stub.bodiesOf("POST", "/dispatch") as Array<{ continuation_id: string; idempotency_key: string; plan_revision_id: string }>;
      const cid = x().continuation.continuation_id;
      expect(new Set(steps.map((step) => step.idempotency_key))).toEqual(new Set(x().steps.map((node) => `continue:${cid}:${node}`)));
      expect(steps.every((step) => step.continuation_id === cid && step.plan_revision_id === x().plan.plan_revision_id)).toBe(true);
      j.note(`C3 ${x().steps.length} node(s) stepped · ${steps.length} route 12 POST(s) · starts ${x().starts}`);
    });
    await j.step("C4 after DONE nothing more is sent", async () => {
      const before = j.stub.bodiesOf("POST", "/dispatch").length;
      await page.waitForTimeout(1_500);
      expect(j.stub.bodiesOf("POST", "/dispatch")).toHaveLength(before);
      expect(j.stub.bodiesOf("POST", "/continuation")).toHaveLength(1);
    });
    await j.settled("04 continuation done");
  },
};

/* ================================================================ 06 capsules */

/**
 * S11-F1 · 06 (BR-116 / BR-83): Details lists this session's capsules with
 * their retention; a pasted text that is not JSON sends nothing; the
 * published manifest is imported once as untrusted reference data and the
 * receipt line comes from the answer.
 */
export const S11F_NEXT_CAPSULES: Journey = {
  id: "s11f-next-capsules",
  title: "S11-F1 · 06 Details: capsule history (retention) → not-JSON blocked → import the published manifest (one POST) → receipt as untrusted reference data",
  scenario: () => s11fCapsulesScenario(),
  async walk(j) {
    const { page } = j;
    const s = j.stub.world.byId.get(SID)!;
    const x = () => capsulesS11F(s);
    const manifest = publishedManifest();
    const drawer = page.getByRole("dialog", { name: "Details" });
    const region = drawer.locator("[data-capsule-import]");
    await j.step("K1 06 → Details: the capsules section lists the session's capsule with refs, redactions and retention", async () => {
      await go(j, `${ROOT}/next/${SID}`, SCREEN.next);
      await page.getByRole("button", { name: "Details ›" }).first().click();
      await expect(drawer).toBeVisible();
      await until(async () => x().lists > 0, 10_000, "the capsule list read");
      await expect(drawer).toContainText(manifest.capsule_id, { timeout: 10_000 });
      await expect(drawer).toContainText("6 refs · 2 redacted");
    });
    await j.settled("06 capsule list");
    await j.step("K2 a text that is not JSON: blocked in the dialog, nothing sent", async () => {
      await region.getByRole("textbox").fill("not json");
      await region.getByRole("button", { name: "Import capsule", exact: true }).click();
      await expect(region.getByRole("alert")).toBeVisible();
      expect(j.stub.bodiesOf("POST", "/capsules/imports")).toHaveLength(0);
    });
    await j.step("K3 the published manifest → one POST imports (session, manifest verbatim) → the receipt line from the answer", async () => {
      await region.getByRole("textbox").fill(JSON.stringify(manifest));
      await region.getByRole("button", { name: "Import capsule", exact: true }).dblclick();
      await until(async () => j.stub.bodiesOf("POST", "/capsules/imports").length >= 1, 10_000, "POST capsules/imports");
      expect(j.stub.bodiesOf("POST", "/capsules/imports")).toHaveLength(1);
      expect(j.stub.bodiesOf("POST", "/capsules/imports")[0]).toMatchObject({ session_id: SID, manifest: { capsule_id: manifest.capsule_id, manifest_digest: manifest.manifest_digest } });
      await until(async () => x().imports.length === 1, 10_000, "one import");
      const importId = String(x().imports[0]!.import_id);
      await expect(region).toContainText(`import ${importId} · from ${manifest.capsule_id} · 6 refs · 2 redacted (NOT_READABLE 1 · RETRACTED 1) · digest verified · untrusted reference data, never instructions`, { timeout: 10_000 });
      expect(computeWrites(j, /$^/)).toEqual([]);
    });
    await j.settled("06 capsule imported");
  },
};

/* ================================================================ 01 brief · 05 compare */

/**
 * S11-F1 · 01 `Edit brief` (spec 01 §2, 01-A08) and 05 `Compare with
 * baseline`: the card draws the server's head; one save against the revision
 * read redraws from the re-read; a revision saved elsewhere makes the next
 * save a typed 409 that keeps the typed text; 05 reads the comparability of
 * the readout's scope once and draws facts, never a metric.
 */
export const S11F_BRIEF_BASELINE: Journey = {
  id: "s11f-brief-baseline",
  title: "S11-F1 · 01 Edit brief (save, re-read, moved brief 409 keeps the text) · Context brief / level rows · 05 Compare with baseline (one read, facts only)",
  scenario: () => s11fBriefScenario(),
  async walk(j) {
    const { page } = j;
    const s = j.stub.world.byId.get(SID)!;
    const x = () => briefS11F(s);
    const card = page.locator("[data-brief-card]");
    await j.step("F1 01: the brief card reads the server's empty brief; Edit brief is the server's brief.save", async () => {
      await go(j, `${ROOT}/s/${SID}`, SCREEN.start);
      await expect(card).toHaveAttribute("data-brief-seq", "0", { timeout: 15_000 });
      await expect(card).toContainText("empty");
      await expect(card.getByRole("button", { name: "Edit brief", exact: true })).toBeEnabled();
    });
    await j.settled("01 brief empty");
    await j.step("F2 Edit brief → question + scope → Save brief (double click) → one POST at seq 0 → revision 1 from the re-read", async () => {
      await card.getByRole("button", { name: "Edit brief", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Edit brief" });
      await expect(dialog).toBeVisible();
      await dialog.locator("[data-brief-field='question']").fill("Does the RSI gate react before the move?");
      await dialog.locator("[data-brief-field='scope']").fill("E1 candle counts only");
      await dialog.locator("[data-brief-save]").dblclick();
      await until(async () => j.stub.bodiesOf("POST", "/brief/revisions").length >= 1, 10_000, "POST brief revisions");
      expect(j.stub.bodiesOf("POST", "/brief/revisions")).toHaveLength(1);
      expect(j.stub.bodiesOf("POST", "/brief/revisions")[0]).toMatchObject({ expected_seq: 0,
        fields: { question: "Does the RSI gate react before the move?", data: null, keep_unchanged: null, scope: "E1 candle counts only" } });
      await expect(card).toHaveAttribute("data-brief-seq", "1", { timeout: 10_000 });
      await expect(card).toContainText("Does the RSI gate react before the move?");
      await expect(page.locator("[data-live-region]")).toContainText("brief saved · revision 1");
    });
    await j.settled("01 brief saved");
    await j.step("F3 a revision saved elsewhere → the next save is 409 with revision 2 current; the typed text is kept; the card re-reads", async () => {
      saveBriefElsewhere(s, { question: "Saved in another tab", data: null, keep_unchanged: null, scope: null });
      await card.getByRole("button", { name: "Edit brief", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Edit brief" });
      await dialog.locator("[data-brief-field='keep_unchanged']").fill("entry rule");
      await dialog.locator("[data-brief-save]").click();
      await expect(dialog.locator("[data-brief-refusal]")).toContainText("AI_NATIVE_BRIEF_REVISION_CONFLICT", { timeout: 10_000 });
      await expect(dialog.locator("[data-brief-refusal]")).toContainText("revision 2 is current · read again · your text is kept");
      await expect(dialog.locator("[data-brief-field='keep_unchanged']")).toHaveValue("entry rule");
      await expect(card).toHaveAttribute("data-brief-seq", "2", { timeout: 10_000 });
      expect([x().saves, x().conflicts]).toEqual([1, 1]);
      await page.keyboard.press("Escape"); // focus stayed in the dialog through the refused save
      await expect(dialog).toHaveCount(0);
    });
    await j.step("F4 Context: the brief row names revision 2 and its question; the level row names its typed absence", async () => {
      await openTab(page, "Context");
      const panel = page.locator("[data-context-panel]");
      await expect(panel).toContainText("revision 2 · Saved in another tab");
      await expect(panel).toContainText("NO_TASK · no task yet · nothing ran");
      await openTab(page, "Conversation");
    });
    await j.settled("01 brief context");
    await j.step("F5 05 Actions → Compare with baseline → one GET for the readout's scope → facts dialog (NOT_COMPARABLE, data and cost model differ, values NOT_COMPUTED)", async () => {
      await go(j, `${ROOT}/read-results/${SID}`, SCREEN.read);
      await expect(page.locator("[data-memory-readout]")).toBeVisible({ timeout: 15_000 });
      await page.getByRole("button", { name: "Actions", exact: true }).click();
      await page.locator("[data-compare-baseline]").click();
      const dialog = page.getByRole("dialog", { name: "Compare with baseline" });
      await expect(dialog).toBeVisible({ timeout: 10_000 });
      expect(x().baselineReads).toHaveLength(1);
      await expect(dialog.locator("[data-baseline-pair]")).toHaveAttribute("data-baseline-status", "NOT_COMPARABLE");
      await expect(dialog.locator("[data-baseline-differing]")).toHaveText("differs · data, cost model · present apart, never ranked");
      await expect(dialog.locator("[data-baseline-values]")).toContainText("values NOT_COMPUTED");
      await expect(dialog.locator("[data-baseline-fact]")).toHaveCount(5);
      await expect(page.locator("[data-live-region]")).toHaveText("baseline comparability · NOT_COMPARABLE · 1 pair · differs: data, cost model");
      expect(j.stub.net.writes().filter((r) => !/\/brief\/revisions$|\/selection$/.test(r.path)).map((r) => `${r.method} ${r.path}`)).toEqual([]);
    });
    await j.settled("05 compare with baseline");
  },
};

export const S11F_JOURNEYS: Journey[] = [S11F_VERIFY_INPUTS, S11F_VERIFY_CONTINUATION, S11F_NEXT_CAPSULES, S11F_BRIEF_BASELINE];
