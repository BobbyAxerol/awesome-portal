/**
 * QE-T046 + QE-T047 · real-browser layout and keyboard / accessibility of
 * 00–06 on the cell (S12-P11 w5; A2 §17, guide §26.4). axe-core is not
 * installed on the cell host, so nothing here claims axe: every check reads
 * Playwright's accessibility tree, roles, focus and bounding boxes, and the
 * only `page.evaluate` calls read layout or computed styles (no state change).
 *
 * One admin session carries a draft, an experiment and a completed run, plus a
 * failed model turn so the Retry control is drawn:
 *   setup (API, not under test): the template draft with this pass's version,
 *   its Check and DRAFT registration, the probe experiment, the pins 04 / 05
 *   read; the run is approved with the 04 header CTA and waited for.
 * The person's own steps: the first Send, the failing Send
 * (`scenario:err_provider_unavailable`, scripted TEST_ADAPTER), then only
 * keyboard / viewport steps; QE-T047 ends with Retry turn by keyboard.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt, type NetworkLog } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.7.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-w5-${NONCE}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
/* The short probe windows QE-J04 uses on the cell snapshot (end exclusive). */
const WINDOWS = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, oos: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-08-01T00:00:00Z" }, holdout: { start: "2026-08-01T00:00:00Z", end_exclusive: "2026-08-14T00:00:00Z" } };
const VIEWPORTS = [{ width: 1280, height: 800 }, { width: 1440, height: 900 }, { width: 1680, height: 1050 }] as const;

test.describe.configure({ mode: "serial" });
test.setTimeout(40 * 60_000);

type Ref = { ref_kind: string; ref: string };

let context: BrowserContext;
let page: Page;
let network: NetworkLog;
let sessionId = "";
let draftId = "";
let experimentId = "";
let runId = "";
const setupLines: string[] = [];

async function headers() {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

async function snapshotOf(): Promise<{ context: { revision: number; pinned_refs: Ref[] }; selected: { run_ref: string | null; experiment_id: string | null }; axes: { draft: { draft_id: string } | null } }> {
  return (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
}

async function patchContext(body: { pin?: Ref[] }) {
  const snapshot = await snapshotOf();
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(), data: { expected_revision: snapshot.context.revision, ...body } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

async function send(text: string) {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

async function effectiveStatus(id: string): Promise<string> {
  const progress = await (await context.request.get(`/api/v1/research/runs/${id}/progress`)).json();
  return (progress.current?.effective_status ?? progress.run?.status ?? "") as string;
}

/* ------------------------------------------------------------- screens */

interface Screen {
  key: string;
  path: () => string;
  root: string;
  /** What shows the screen read this session from the server. */
  ready: (p: Page) => Promise<void>;
}

const SCREENS: Screen[] = [
  { key: "00", path: () => ROOT, root: "00 Loop Map", ready: async (p) => expect(resumeLink(p)).toBeVisible({ timeout: 60_000 }) },
  { key: "01", path: () => `${ROOT}/s/${sessionId}`, root: "01 Start Research", ready: async (p) => expect(p.locator("[data-turn]").first()).toBeVisible({ timeout: 60_000 }) },
  { key: "02", path: () => `${ROOT}/write/${sessionId}`, root: "02 Write Indicator", ready: async (p) => expect(p.locator("[data-selected-work]")).toContainText(/dr_[a-z2-7]{20}/, { timeout: 60_000 }) },
  { key: "03", path: () => `${ROOT}/refine/${sessionId}`, root: "03 Refine Candidate", ready: async (p) => expect(p.locator("[data-selected-work]")).toContainText(/dr_[a-z2-7]{20}/, { timeout: 60_000 }) },
  { key: "04", path: () => `${ROOT}/verify/${sessionId}`, root: "04 Verify with QuantBT", ready: async (p) => expect(p.locator("[data-result='run_id'] .v")).toHaveText(runId, { timeout: 60_000 }) },
  { key: "05", path: () => `${ROOT}/read-results/${sessionId}`, root: "05 Read Results", ready: async (p) => expect(p.locator("[data-selected-work]")).toContainText(runId, { timeout: 60_000 }) },
  { key: "06", path: () => `${ROOT}/next/${sessionId}`, root: "06 Next Version", ready: async (p) => expect(p.locator("[data-selected-work]")).toContainText(/dr_[a-z2-7]{20}/, { timeout: 60_000 }) },
];

const resumeLink = (p: Page) => p.locator(`[data-screen='00 Loop Map'] a[href$='/s/${sessionId}']`).filter({ hasText: "Resume" }).first();

async function open(p: Page, screen: Screen) {
  await p.goto(screen.path());
  await expect(p.locator(`[data-screen='${screen.root}']`)).toBeVisible({ timeout: 60_000 });
  await screen.ready(p);
}

/** The controls QE-T046 names on one screen: primary actions, composer, close / back, retry. */
function controlsOf(p: Page, key: string): { name: string; locator: Locator; required: boolean }[] {
  if (key === "00") {
    const scope = p.locator("[data-screen='00 Loop Map']");
    return [
      { name: "Start a conversation", locator: scope.getByRole("link", { name: "Start a conversation" }), required: true },
      { name: "Discuss a run", locator: scope.getByRole("button", { name: "Discuss a run" }), required: true },
      { name: "Explore capabilities", locator: scope.getByRole("button", { name: "Explore capabilities" }), required: true },
      { name: "Settings", locator: scope.getByRole("button", { name: "Settings" }), required: true },
      { name: "Resume → (this session)", locator: resumeLink(p), required: true },
    ];
  }
  const scope = p.locator("[data-screen]").first();
  const list = [
    { name: "Loop Map (back)", locator: scope.locator("header").getByRole("link", { name: "Loop Map" }), required: true },
    { name: "header CTA", locator: scope.locator("[data-header-cta] button").first(), required: key !== "01" },
    { name: "composer", locator: scope.getByRole("textbox", { name: "Message" }), required: true },
    { name: "Send", locator: scope.getByRole("button", { name: "Send", exact: true }), required: true },
    { name: "Stop", locator: scope.getByRole("complementary", { name: "Agent" }).getByRole("button", { name: "Stop", exact: true }), required: true },
    { name: "Expand conversation", locator: scope.getByRole("button", { name: "Expand conversation" }), required: true },
    { name: "Settings", locator: scope.locator("header").getByRole("button", { name: "Settings" }), required: true },
    { name: "Retry turn", locator: scope.getByRole("button", { name: "Retry turn" }).first(), required: key === "01" },
  ];
  if (key === "04") list.push({ name: "dock Run with QuantBT", locator: scope.getByRole("button", { name: "Run with QuantBT" }).first(), required: true });
  return list;
}

interface ControlRow {
  name: string;
  present: boolean;
  visible: boolean;
  enabled: boolean;
  reason: string;
  box: { x: number; y: number; w: number; h: number } | null;
  insideWidth: boolean;
  insideHeight: boolean;
}

/** Disabled controls must say why (aria-describedby text or title); read-only. */
async function reasonOf(locator: Locator): Promise<string> {
  return locator.evaluate((el) => {
    const ids = (el.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
    const described = ids.map((id) => document.getElementById(id)?.textContent?.trim() ?? "").join(" ").trim();
    return described || (el.getAttribute("title") ?? "").trim();
  });
}

async function measure(p: Page, name: string, locator: Locator): Promise<ControlRow> {
  const viewport = p.viewportSize()!;
  if ((await locator.count()) === 0) return { name, present: false, visible: false, enabled: false, reason: "", box: null, insideWidth: false, insideHeight: false };
  const target = locator.first();
  const visible = await target.isVisible();
  const enabled = await target.isEnabled();
  const reason = enabled ? "" : await reasonOf(target);
  const raw = await target.boundingBox();
  const box = raw ? { x: Math.round(raw.x), y: Math.round(raw.y), w: Math.round(raw.width), h: Math.round(raw.height) } : null;
  const insideWidth = raw !== null && raw.x >= 0 && raw.x + raw.width <= viewport.width + 0.5;
  const insideHeight = raw !== null && raw.y >= 0 && raw.y + raw.height <= viewport.height + 0.5;
  return { name, present: true, visible, enabled, reason, box, insideWidth, insideHeight };
}

async function pageOverflow(p: Page): Promise<{ scrollWidth: number; innerWidth: number }> {
  return p.evaluate(() => ({ scrollWidth: document.scrollingElement!.scrollWidth, innerWidth: window.innerWidth }));
}

/* --------------------------------------------------------- setup (API) */

test.beforeAll(async ({ browser }) => {
  test.setTimeout(30 * 60_000);
  context = await signedIn(browser, "cell-admin");
  page = await context.newPage();
  network = observe(page);

  /* The person's first Send creates the session. */
  await page.goto(`${ROOT}/start`);
  await send(`QE-W5 ${NONCE}: layout and keyboard pass.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;

  /* Setup (API, not under test): template draft → revision → Check → DRAFT registration → probe experiment → pins. */
  const h = await headers();
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `w5-draft-${NONCE}` } })).json();
  draftId = made.draft_id;
  const saved = await (await context.request.post(`${API}/drafts/${draftId}/revisions`, { headers: h,
    data: { expected_head_revision_id: made.head.revision_id, source_text: unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-W5 ${NONCE} · minimal valid imported alpha`), idempotency_key: `w5-save-${NONCE}` } })).json();
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h,
    data: { draft_id: draftId, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `w5-check-${NONCE}` } })).json();
  expect(validation.outcome, JSON.stringify(validation).slice(0, 300)).toBe("PASS");
  const registration = await (await context.request.post(`${API}/authoring/registrations`, { headers: h,
    data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA_ID, idempotency_key: `w5-reg-${NONCE}` } })).json();
  expect(registration.alpha_version_id, JSON.stringify(registration).slice(0, 300)).toMatch(/^av_/);
  const probeResponse = await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: sessionId, question: "QE-W5 layout probe",
    spec: { source: { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA_ID, alpha_version_id: registration.alpha_version_id, digest: validation.source_digest },
      data: DATA, windows: WINDOWS, random_seed: 42, baseline_run_id: null, pins: { fast: 10, slow: 40, gate: { decimal: "0.006" } } }, idempotency_key: `w5-probe-${NONCE}` } });
  const probe = await probeResponse.json();
  expect(probeResponse.status(), JSON.stringify(probe).slice(0, 400)).toBeLessThan(300);
  experimentId = probe.experiment.experiment_id;
  console.log(`W5 experiment ${experimentId} plan ${JSON.stringify(probe.plan ?? probe.plan_revision ?? null).slice(0, 300)}`);
  await patchContext({ pin: [{ ref_kind: "EXPERIMENT", ref: experimentId }, { ref_kind: "DRAFT", ref: draftId }] });
  setupLines.push(`setup (API, not under test): ${sessionId} · draft ${draftId} · DRAFT ${registration.alpha_version_id} of ${ALPHA_ID} · experiment ${experimentId}`);

  /* Setup: the run is approved with 04's header CTA and waited for (not under test here; QE-J04 / QF-04-15 cover it). */
  await page.goto(`${ROOT}/verify/${sessionId}`);
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Approve & run", { timeout: 60_000 });
  await cta.click();
  const runCell = page.locator("[data-result='run_id'] .v");
  await expect(runCell).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 300_000 });
  runId = (await runCell.textContent())!.trim();
  await expect.poll(async () => effectiveStatus(runId), { timeout: 20 * 60_000, intervals: [5_000] }).toBe("COMPLETED");
  await patchContext({ pin: [{ ref_kind: "RUN", ref: runId }] });
  setupLines.push(`setup: Approve & run on 04 → ${runId} → research progress COMPLETED; RUN pinned for 05 (API)`);

  /* The person's failing Send: the scripted adapter answers PROVIDER_UNAVAILABLE on the first attempt, so Retry turn is drawn. */
  await page.goto(`${ROOT}/s/${sessionId}`);
  await expect(page.locator("[data-turn]").first()).toBeVisible({ timeout: 60_000 });
  await send("scenario:err_provider_unavailable");
  await expect(page.getByRole("button", { name: "Retry turn" }).first()).toBeVisible({ timeout: 120_000 });
  setupLines.push("Send scenario:err_provider_unavailable on 01 → the turn fails typed (TEST_ADAPTER) → Retry turn drawn, not pressed");
});

test.afterAll(async () => {
  await context?.close();
});

/* -------------------------------------------------------------- QE-T046 */

test("QE-T046: at 1280×800, 1440×900 and 1680×1050 every screen 00–06 keeps its actions, composer, close / back and retry visible, inside the width, enabled or disabled with a reason; no sideways page scroll", async () => {
  test.skip(runId === "", "setup did not produce a completed run");
  const assertions = [...setupLines];
  const failures: string[] = [];
  const table: Record<string, unknown>[] = [];

  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    for (const screen of SCREENS) {
      await open(page, screen);
      const rows: ControlRow[] = [];
      for (const control of controlsOf(page, screen.key)) {
        const row = await measure(page, control.name, control.locator);
        rows.push(row);
        const at = `${viewport.width}×${viewport.height} ${screen.key} ${control.name}`;
        if (!row.present) {
          if (control.required) failures.push(`${at}: not rendered`);
          continue;
        }
        if (!row.visible) failures.push(`${at}: not visible`);
        if (!row.insideWidth) failures.push(`${at}: outside the ${viewport.width} px width (x ${row.box?.x}, w ${row.box?.w})`);
        if (!row.enabled && row.reason === "") failures.push(`${at}: disabled without a reason`);
      }
      /* The close control of the Expand dialog (shell screens): opened, measured, closed with Escape; nothing is written. */
      if (screen.key !== "00") {
        await page.getByRole("button", { name: "Expand conversation" }).click();
        const dialog = page.getByRole("dialog", { name: "Conversation · expanded" });
        await expect(dialog).toBeVisible();
        for (const [name, locator] of [["dialog Close", dialog.getByRole("button", { name: "Close" })], ["dialog composer", dialog.getByRole("textbox", { name: "Message" })], ["dialog Send", dialog.getByRole("button", { name: "Send", exact: true })]] as const) {
          const row = await measure(page, name, locator);
          rows.push(row);
          const at = `${viewport.width}×${viewport.height} ${screen.key} ${name}`;
          if (!row.present || !row.visible) failures.push(`${at}: not visible`);
          else if (!row.insideWidth) failures.push(`${at}: outside the width (x ${row.box?.x}, w ${row.box?.w})`);
          else if (!row.enabled && row.reason === "") failures.push(`${at}: disabled without a reason`);
        }
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
      }
      const overflow = await pageOverflow(page);
      if (overflow.scrollWidth > overflow.innerWidth) failures.push(`${viewport.width}×${viewport.height} ${screen.key}: page scrolls sideways (scrollWidth ${overflow.scrollWidth} > innerWidth ${overflow.innerWidth})`);
      table.push({ viewport: `${viewport.width}x${viewport.height}`, screen: screen.key, overflow, rows });
      const belowFold = rows.filter((row) => row.present && !row.insideHeight).map((row) => row.name);
      assertions.push(`${viewport.width}×${viewport.height} ${screen.key}: ${rows.filter((r) => r.present).length} controls measured (${rows.filter((r) => r.present && !r.enabled).map((r) => `${r.name} disabled · "${r.reason.slice(0, 60)}"`).join("; ") || "all enabled"}); scrollWidth ${overflow.scrollWidth} / innerWidth ${overflow.innerWidth}${belowFold.length ? `; below the fold (page scrolls vertically, not a failure): ${belowFold.join(", ")}` : ""}`);
    }
  }

  /* Persistence: after a reload the screens still read the same session facts from the server. */
  const snapshot = await snapshotOf();
  expect(snapshot.selected.run_ref).toBe(runId);
  expect(snapshot.axes.draft?.draft_id).toBe(draftId);
  await page.goto(`${ROOT}/verify/${sessionId}`);
  await page.reload();
  await expect(page.locator("[data-result='run_id'] .v")).toHaveText(runId, { timeout: 60_000 });
  await expect(page.locator("[data-result='run_id'] .n")).toContainText("COMPLETED");
  expect(await effectiveStatus(runId)).toBe("COMPLETED");
  assertions.push(`after reload, 04 binds ${runId} COMPLETED = snapshot selected.run_ref and research progress; snapshot draft ${draftId}`);
  test.info().annotations.push({ type: "qe-t046-table", description: JSON.stringify(table).slice(0, 60_000) });

  for (const failure of failures) expect.soft(failure, "QE-T046 layout finding").toBe("");
  assertions.push(failures.length === 0 ? "no layout finding at the three widths" : `findings (${failures.length}): ${failures.join(" | ")}`);
  writeReceipt({ test_id: "QE-T046-real-widths",
    actors: ["cell-admin"],
    persistence_assertion_refs: ["page.reload() on 04: the run binding and COMPLETED status are read from the server", "GET snapshot after the width passes: selected.run_ref and axes.draft unchanged"],
    expected_source_refs: ["GET /ai-native/sessions/{id}/snapshot (selected.run_ref, axes.draft.draft_id)", "GET /research/runs/{id}/progress (current.effective_status)"],
    mapped_requirement_ids: ["QE-T046"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 && failures.length === 0 ? "PASS" : "FAIL",
    actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    limitation: "setup through the API (draft, Check, registration, experiment, pins); 00 has no composer by design (Start a conversation opens 01); vertical position is reported, not asserted (the page scrolls vertically); Chromium only" });
});

/* -------------------------------------------------------------- QE-T047 */

/** A short, stable description of the focused element (read-only). */
async function focused(p: Page): Promise<{ id: string; inDialog: string | null }> {
  return p.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return { id: "BODY", inDialog: null };
    const name = (el.getAttribute("aria-label") ?? ((el as HTMLElement).innerText || "").trim() ?? "").replace(/\s+/g, " ").slice(0, 60) || (el.getAttribute("title") ?? "");
    return { id: `${el.tagName}|${el.getAttribute("role") ?? ""}|${name}`, inDialog: el.closest("[role=dialog]")?.getAttribute("aria-label") ?? null };
  });
}

async function describe(locator: Locator): Promise<string> {
  return locator.evaluate((el) => {
    const name = (el.getAttribute("aria-label") ?? ((el as HTMLElement).innerText || "").trim() ?? "").replace(/\s+/g, " ").slice(0, 60) || (el.getAttribute("title") ?? "");
    return `${el.tagName}|${el.getAttribute("role") ?? ""}|${name}`;
  });
}

/** From the page top: Tab to the skip link, Enter, then Tab through main; returns the focus path. */
async function tabPath(p: Page, max: number, stopAt?: string): Promise<string[]> {
  /* Called right after a fresh navigation, so sequential focus starts at the document top. */
  await p.keyboard.press("Tab");
  const first = await focused(p);
  const path: string[] = [first.id];
  if (first.id.includes("Skip to main content")) await p.keyboard.press("Enter");
  for (let i = 0; i < max; i += 1) {
    await p.keyboard.press("Tab");
    const now = await focused(p);
    path.push(now.id);
    if (stopAt && now.id === stopAt) break;
    if (now.id === "BODY") break;
  }
  return path;
}

/** Contrast ratio (WCAG 2.x) of the text painted by up to 40 visible elements per selector against their effective background. */
async function contrastOf(p: Page, selectors: Record<string, string>): Promise<Record<string, { min: number | null; sample: string; count: number }>> {
  return p.evaluate((map) => {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const rgba = (css: string): [number, number, number, number] => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "#000";
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return [d[0]!, d[1]!, d[2]!, d[3]! / 255];
    };
    const over = (top: [number, number, number, number], bottom: [number, number, number]): [number, number, number] =>
      [0, 1, 2].map((i) => top[i]! * top[3] + bottom[i]! * (1 - top[3])) as [number, number, number];
    const lum = (c: [number, number, number]) => {
      const [r, g, b] = c.map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const background = (el: Element): [number, number, number] => {
      const layers: [number, number, number, number][] = [];
      for (let node: Element | null = el; node; node = node.parentElement) {
        const c = rgba(getComputedStyle(node).backgroundColor);
        if (c[3] > 0) layers.push(c);
        if (c[3] >= 1) break;
      }
      let base: [number, number, number] = [255, 255, 255];
      for (const layer of layers.reverse()) base = over(layer, base);
      return base;
    };
    const out: Record<string, { min: number | null; sample: string; count: number }> = {};
    for (const [label, selector] of Object.entries(map)) {
      let min: number | null = null;
      let sample = "";
      let count = 0;
      for (const el of Array.from(document.querySelectorAll(selector)).slice(0, 200)) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0 || !(el.textContent ?? "").trim()) continue;
        const style = getComputedStyle(el);
        if (style.visibility === "hidden" || style.display === "none") continue;
        /* WCAG 1.4.3 exempts inactive controls; a disabled button is not measured. */
        if (el.closest("button:disabled, [aria-disabled='true']")) continue;
        const bg = background(el);
        const fg = over(rgba(style.color), bg);
        const l1 = lum(fg);
        const l2 = lum(bg);
        const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        count += 1;
        if (min === null || ratio < min) {
          min = Math.round(ratio * 100) / 100;
          sample = `${style.color} on rgb(${bg.map(Math.round).join(",")}) · ${style.fontSize} · "${(el.textContent ?? "").trim().slice(0, 30)}"`;
        }
        if (count >= 40) break;
      }
      out[label] = { min, sample, count };
    }
    return out;
  }, selectors);
}

const UNNAMED = /^\s*- (button|textbox|combobox|checkbox|radio|link|tab|searchbox|spinbutton|slider|switch|menuitem|listbox)(?: \[[^\]]*\])*:?\s*$/;

test("QE-T047: keyboard only reaches composer, Send, the CTA and dialog buttons; dialogs take focus and Escape returns it; every control is named; messages are separate items; a live region announces; contrast read from computed styles", async () => {
  test.skip(runId === "", "setup did not produce a completed run");
  const assertions = [...setupLines];
  const failures: string[] = [];
  await page.setViewportSize({ width: 1440, height: 900 });

  /* 1. Tab order per screen: composer, Send and an enabled header CTA are reached by Tab alone. */
  for (const screen of SCREENS.filter((s) => s.key !== "00")) {
    await open(page, screen);
    const composerId = await describe(page.getByRole("textbox", { name: "Message" }));
    const sendId = await describe(page.getByRole("button", { name: "Send", exact: true }));
    const cta = page.locator("[data-header-cta] button").first();
    const ctaPresent = (await cta.count()) > 0;
    const ctaEnabled = ctaPresent && (await cta.isEnabled());
    const ctaId = ctaPresent ? await describe(cta) : null;
    const path = await tabPath(page, 400, sendId);
    const at = (id: string | null) => (id === null ? -1 : path.indexOf(id));
    const reached = { composer: at(composerId), send: at(sendId), cta: at(ctaId) };
    if (reached.composer < 0) failures.push(`${screen.key}: Tab never reaches the composer (${path.length} stops)`);
    if (reached.send < 0) failures.push(`${screen.key}: Tab never reaches Send (${path.length} stops)`);
    if (reached.composer >= 0 && reached.send >= 0 && reached.send < reached.composer) failures.push(`${screen.key}: Send comes before the composer in Tab order`);
    if (ctaEnabled && reached.cta < 0) failures.push(`${screen.key}: Tab never reaches the enabled header CTA ${ctaId}`);
    const ctaNote = !ctaPresent ? "no header CTA on this screen" : ctaEnabled ? `CTA at stop ${reached.cta}` : `CTA disabled (native disabled, not a Tab stop) · reason "${(await reasonOf(cta)).slice(0, 60)}"`;
    assertions.push(`${screen.key} Tab from the skip link: ${path[0]?.split("|")[2]} → composer at stop ${reached.composer}, Send at stop ${reached.send}; ${ctaNote}`);
  }

  /* 2. Dialogs opened from the keyboard: focus moves in, Tab stays in, Escape closes and focus returns to the trigger; nothing is written. */
  const writesBefore = network.entries.filter((e) => e.method !== "GET").length;
  const dialogCases: { screen: string; trigger: (p: Page) => Locator; dialog: string }[] = [
    { screen: "01", trigger: (p) => p.getByRole("button", { name: "Expand conversation" }), dialog: "Conversation · expanded" },
    { screen: "02", trigger: (p) => p.locator("header").getByRole("button", { name: "Settings" }), dialog: "Settings" },
    { screen: "03", trigger: (p) => p.locator("header").getByRole("button", { name: /^Switch source · / }), dialog: "Indicators, helpers and alphas" },
    { screen: "04", trigger: (p) => p.locator("[data-cancel-run]"), dialog: "Cancel run" },
    { screen: "05", trigger: (p) => p.locator("[data-expand-table]"), dialog: "" },
  ];
  for (const item of dialogCases) {
    const screen = SCREENS.find((s) => s.key === item.screen)!;
    await open(page, screen);
    const trigger = item.trigger(page);
    if ((await trigger.count()) === 0) {
      assertions.push(`${item.screen}: dialog trigger for "${item.dialog || "results table"}" not offered on this state · skipped`);
      continue;
    }
    const triggerId = await describe(trigger.first());
    const path = await tabPath(page, 400, triggerId);
    if (path[path.length - 1] !== triggerId) {
      failures.push(`${item.screen}: Tab never reaches the dialog trigger ${triggerId}`);
      continue;
    }
    await page.keyboard.press("Enter");
    const dialog = item.dialog ? page.getByRole("dialog", { name: item.dialog, exact: true }) : page.getByRole("dialog").first();
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    const name = (await dialog.getAttribute("aria-label")) ?? "(no name)";
    const modal = await dialog.getAttribute("aria-modal");
    const inside: string[] = [];
    let escaped = 0;
    for (let i = 0; i < 8; i += 1) {
      const now = await focused(page);
      if (now.inDialog === null) escaped += 1;
      else inside.push(now.id.split("|")[2] ?? "");
      await page.keyboard.press("Tab");
    }
    const unnamedInDialog = (await dialog.ariaSnapshot()).split("\n").filter((line) => UNNAMED.test(line));
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    const back = await focused(page);
    if (escaped > 0) failures.push(`${item.screen} ${name}: focus left the open dialog ${escaped} time(s) in 8 Tab stops`);
    if (modal !== "true") failures.push(`${item.screen} ${name}: aria-modal is ${modal}`);
    if (back.id !== triggerId) failures.push(`${item.screen} ${name}: after Escape focus is on ${back.id}, not the trigger ${triggerId}`);
    if (unnamedInDialog.length) failures.push(`${item.screen} ${name}: unnamed controls ${unnamedInDialog.join(" ; ")}`);
    assertions.push(`${item.screen} keyboard → ${triggerId.split("|")[2]} → Enter → dialog "${name}" (aria-modal ${modal}); focus inside on ${[...new Set(inside)].slice(0, 4).join(" / ")}; Escape → closed, focus back on the trigger: ${back.id === triggerId}`);
  }
  const dialogWrites = network.entries.filter((e) => e.method !== "GET").slice(writesBefore);
  expect(dialogWrites.map((e) => `${e.method} ${e.path}`), "opening and closing dialogs writes nothing").toEqual([]);

  /* 3. Accessible names, 4. separate message items, 5. live regions — per screen from the accessibility tree. */
  for (const screen of SCREENS) {
    await open(page, screen);
    const root = page.locator(`[data-screen='${screen.root}']`);
    const unnamed = (await root.ariaSnapshot()).split("\n").filter((line) => UNNAMED.test(line)).map((line) => line.trim());
    if (unnamed.length) failures.push(`${screen.key}: ${unnamed.length} control(s) without an accessible name: ${unnamed.slice(0, 5).join(" ; ")}`);
    const polite = await page.locator("[aria-live='polite'], [role='status'], [role='log']").count();
    let messages = "";
    if (screen.key !== "00") {
      const panel = page.locator("#an-agent-panel");
      const turns = await panel.locator("[data-turn]").count();
      const items = await panel.getByRole("article").count() + (await panel.getByRole("listitem").count());
      const tree = await panel.ariaSnapshot();
      const turnTextNodes = tree.split("\n").filter((line) => /^\s*- text: /.test(line) && line.includes("QE-W5")).length;
      messages = `${turns} turn messages · ${items} article/listitem nodes · tree ${items === 0 ? "flattens them into one text node" : "exposes items"}`;
      if (turns >= 2 && items < turns) failures.push(`${screen.key}: the conversation exposes ${items} item(s) for ${turns} messages (walk-through #21)${turnTextNodes ? " · the messages are one text node" : ""}`);
    }
    /* 00 Loop Map is a read page with no status that changes in place; the six focuses each carry one. */
    if (polite === 0 && screen.key !== "00") failures.push(`${screen.key}: no live region`);
    assertions.push(`${screen.key}: unnamed controls ${unnamed.length}; live regions ${polite}${messages ? `; ${messages}` : ""}`);
  }

  /* 6. Contrast from computed styles (no axe on the cell host). */
  const contrast: Record<string, unknown> = {};
  for (const key of ["01", "04"]) {
    await open(page, SCREENS.find((s) => s.key === key)!);
    await page.waitForTimeout(2_000); // the snapshot, stream and composer settle before styles are read
    const result = await contrastOf(page, {
      body: "[data-screen] .an-msg .txt",
      label: "[data-screen] .an-tab, [data-screen] .an-btn",
      muted_note: "[data-screen] .an-note",
      muted_reason: "[data-screen] .an-reason",
      muted_absent: "[data-screen] .an-absent",
      muted_faint: "[data-screen] .an-faint",
      who: "[data-screen] .an-msg .who span",
    });
    contrast[key] = result;
    for (const [label, value] of Object.entries(result)) {
      if (value.min !== null && value.min < 4.5) failures.push(`${key} contrast ${label} ${value.min}:1 < 4.5:1 (${value.sample})`);
    }
    assertions.push(`${key} contrast (computed styles, min per class vs 4.5:1): ${Object.entries(result).map(([label, v]) => `${label} ${v.min ?? "none drawn"}${v.min !== null ? `:1 over ${v.count}` : ""}`).join(" · ")}`);
  }
  test.info().annotations.push({ type: "qe-t047-contrast", description: JSON.stringify(contrast) });

  /* 7. A status change is announced: Retry turn by keyboard, the polite region's text changes to the server's answer. */
  await open(page, SCREENS[1]!);
  const regions = page.locator("[aria-live='polite']");
  const before = await regions.allTextContents();
  const retry = page.getByRole("button", { name: "Retry turn" }).first();
  await expect(retry).toBeEnabled({ timeout: 30_000 });
  const retryId = await describe(retry);
  const path = await tabPath(page, 400, retryId);
  expect(path[path.length - 1], "Tab reaches Retry turn").toBe(retryId);
  const retried = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/turns\/[^/]+\/retry$/.test(new URL(r.url()).pathname), { timeout: 60_000 }).catch(() => null);
  await page.keyboard.press("Enter");
  const retryResponse = await retried;
  await expect(page.locator("main")).toContainText("Back again; nothing was lost.", { timeout: 120_000 });
  await expect.poll(async () => (await regions.allTextContents()).join(" | "), { timeout: 30_000 }).not.toBe(before.join(" | "));
  const after = await regions.allTextContents();
  const changed = after.filter((text, i) => text.trim() !== "" && text !== before[i]);
  assertions.push(`01 keyboard Retry turn → ${retryResponse ? `POST ${new URL(retryResponse.url()).pathname.replace(/[a-z]{2,4}_[a-z0-9]{10,}/g, "{id}")} ${retryResponse.status()}` : "retry request not matched by path"} → reply "Back again; nothing was lost."; polite region(s) now say: ${changed.map((t) => `"${t.slice(0, 120)}"`).join(" · ") || "(no non-empty change)"}`);
  if (changed.length === 0) failures.push("01: no polite live region announced the retried turn");
  await page.reload();
  await expect(page.locator("main")).toContainText("Back again; nothing was lost.", { timeout: 60_000 });
  await expect(page.getByRole("button", { name: "Retry turn" })).toHaveCount(0);
  assertions.push("after reload, 01 reads the retried reply from the server and no longer offers Retry turn");

  for (const failure of failures) expect.soft(failure, "QE-T047 finding").toBe("");
  assertions.push(failures.length === 0 ? "no keyboard / a11y finding" : `findings (${failures.length}): ${failures.join(" | ")}`);
  writeReceipt({ test_id: "QE-T047-real-keyboard",
    actors: ["cell-admin"],
    persistence_assertion_refs: ["page.reload() on 01 after the keyboard Retry: the reply is read from the server, Retry turn is gone"],
    expected_source_refs: ["GET /ai-native/sessions/{id}/snapshot and the session's turn history (reply text of the scripted adapter)", "the cell's computed styles (contrast) and the Chromium accessibility tree (names, roles, focus)"],
    mapped_requirement_ids: ["QE-T047"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 && failures.length === 0 ? "PASS" : "FAIL",
    actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    limitation: "no axe-core on the cell host: names, roles and focus from Playwright's accessibility tree, contrast from computed styles; reduced motion not checked; screen readers not driven; Chromium only; setup through the API as labelled" });
});
