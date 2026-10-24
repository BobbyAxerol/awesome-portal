/**
 * AI Native lane · page-level helpers shared by the specs.
 *
 * Everything here observes or drives the page the way a user does (clicks,
 * keys, typed text); nothing changes product state behind the screen's back.
 * Receipts go to `AI_NATIVE_E2E_OUT` (JSON + a short txt per spec), labelled
 * `PASS · fixture` — never a real-runtime result.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { installStubs, type Scenario, type Stub } from "./stubs";
import type { Width } from "./widths";

export const ROOT = "/research/quantbt/ai-native";
export const LABEL = "PASS · fixture";

export function outDir(): string {
  const dir = process.env.AI_NATIVE_E2E_OUT;
  if (!dir) throw new Error("AI_NATIVE_E2E_OUT is not set");
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function baseURL(): string {
  const url = process.env.AI_NATIVE_E2E_BASE_URL;
  if (!url) throw new Error("AI_NATIVE_E2E_BASE_URL is not set");
  return url;
}

/** One row per (spec, key), rewritten as soon as it is known (a failed test keeps the rows before it). */
export function receipt(file: string, key: string, row: Record<string, unknown>): void {
  const path = join(outDir(), file);
  const current = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as { label?: string; rows?: Array<Record<string, unknown>> }) : {};
  const rows = (current.rows ?? []).filter((r) => r.key !== key);
  rows.push({ key, ...row });
  writeFileSync(path, `${JSON.stringify({ label: LABEL, lane: "AI Native e2e · fixture · system Chrome · page.route stubs", rows }, null, 2)}\n`);
}

export function tail(file: string, line: string): void {
  appendFileSync(join(outDir(), file), `${line}\n`);
}

export function writeJson(file: string, value: unknown): void {
  writeFileSync(join(outDir(), file), `${JSON.stringify(value, null, 2)}\n`);
}

export interface Lane {
  context: BrowserContext;
  page: Page;
  stub: Stub;
  console: string[];
  close(): Promise<void>;
}

/** A fresh context (own cookie jar) with the stubs installed. */
export async function lane(browser: Browser, scenario: Scenario, viewport: { width: number; height: number } = { width: 1440, height: 900 }): Promise<Lane> {
  const context = await browser.newContext({ baseURL: baseURL(), viewport, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce" });
  const stub = await installStubs(context, { scenario, baseURL: baseURL() });
  const page = await context.newPage();
  const consoleLines: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") consoleLines.push(`${msg.type()}: ${msg.text().slice(0, 300)}`);
  });
  page.on("pageerror", (error) => consoleLines.push(`pageerror: ${String(error.message).slice(0, 300)}`));
  return {
    context,
    page,
    stub,
    console: consoleLines,
    async close() {
      stub.dispose();
      await context.close().catch(() => undefined);
    },
  };
}

/** No `/api/` request in flight (the held event stream excluded), then two frames. */
export async function quiet(page: Page, stub: Stub, timeout = 8_000): Promise<void> {
  await expect.poll(() => stub.net.pending(), { timeout, intervals: [50, 100, 200] }).toBe(0).catch(() => undefined);
  await page.waitForFunction(() => !document.fonts || document.fonts.status === "loaded").catch(() => undefined);
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))).catch(() => undefined);
}

export async function open(page: Page, stub: Stub, path: string, root: string): Promise<void> {
  stub.net.screen = path;
  await page.goto(path);
  await page.locator(root).first().waitFor({ state: "visible", timeout: 20_000 });
  await quiet(page, stub);
}

export const screenRoot = (name: string): string => `[data-screen="${name}"]`;

/* -------------------------------------------------------------- checks */

/** Exactly one polite live region in the tab (DX-136). */
export async function politeRegions(page: Page): Promise<number> {
  return page.locator('[aria-live="polite"]').count();
}

/** Text nodes whose whole content is a placeholder (typed absence is required instead). */
export async function placeholders(page: Page, scope = ".an-root"): Promise<string[]> {
  return page.evaluate((selector) => {
    const root = document.querySelector(selector) ?? document.body;
    const tokens = new Set(["N/A", "n/a", "-", "—", "–", "undefined", "null", "NaN", "Infinity"]);
    const out: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = (node.textContent ?? "").trim();
      const parent = node.parentElement;
      if (!parent || parent.closest("[aria-hidden='true'], script, style, pre, code, textarea")) continue;
      if (parent.getClientRects().length === 0) continue;
      const whole = (parent.textContent ?? "").trim();
      const valueCell = parent.closest(".an-kv .v, [data-value]");
      if (tokens.has(text) && whole === text) out.push(`${JSON.stringify(text)} in <${parent.tagName.toLowerCase()} class="${parent.className}"> · ${(parent.parentElement?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 80)}`);
      else if (text === "0" && whole === "0" && valueCell) out.push(`bare "0" value · ${(valueCell.parentElement?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 80)}`);
    }
    return out;
  }, scope);
}

/** Strings that must never be on screen (RULES_CODE, DX-54). */
export async function bannedWords(page: Page): Promise<string[]> {
  const text = await page.evaluate(() => document.body.innerText);
  return ["TradingView", "Pine", "QuantView"].filter((w) => new RegExp(`\\b${w}\\b`).test(text));
}

/** Mono family on every value cell that carries a digit (ids, counts, digests, times). */
export async function nonMonoNumbers(page: Page, scope = ".an-root"): Promise<string[]> {
  return page.evaluate((selector) => {
    const root = document.querySelector(selector) ?? document.body;
    const mono = getComputedStyle(document.documentElement).getPropertyValue("--font-mono").split(",")[0].trim().replace(/["']/g, "");
    const out: string[] = [];
    for (const cell of Array.from(root.querySelectorAll<HTMLElement>(".an-kv .v, .mono, [data-mono]"))) {
      if (cell.getClientRects().length === 0 || !/\d/.test(cell.textContent ?? "")) continue;
      const family = getComputedStyle(cell).fontFamily.split(",")[0].trim().replace(/["']/g, "");
      if (family !== mono) out.push(`${family} · ${(cell.textContent ?? "").trim().slice(0, 60)}`);
    }
    return out.slice(0, 20);
  }, scope);
}

/** Visible strings that read as an optimistic state the server has not published. */
export async function optimisticWords(page: Page, forbidden: RegExp[]): Promise<string[]> {
  const text = await page.evaluate(() => document.body.innerText);
  return forbidden.filter((re) => re.test(text)).map((re) => re.source);
}

export interface Common {
  placeholders: string[];
  banned: string[];
  nonMono: string[];
  polite: number;
  /** `role="status"` / `role="log"` without `aria-live`: implicit polite regions, recorded (not asserted). */
  implicitPolite: string[];
  overflow: number;
}

export async function implicitPolite(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('[role="status"]:not([aria-live]), [role="log"]:not([aria-live])'))
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(" ").join(".")} · ${(el.textContent ?? "").trim().slice(0, 60)}`),
  );
}

/** The checks every settled state gets (typed absence, banned words, mono numbers, one live region, no horizontal scroll). */
export async function common(page: Page): Promise<Common> {
  return {
    placeholders: await placeholders(page),
    banned: await bannedWords(page),
    nonMono: await nonMonoNumbers(page),
    polite: await politeRegions(page),
    implicitPolite: await implicitPolite(page),
    overflow: await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
  };
}

export function expectCommon(c: Common): void {
  expect.soft(c.placeholders, "typed absence: no bare placeholder").toEqual([]);
  expect.soft(c.banned, "no TradingView / Pine / QuantView").toEqual([]);
  expect.soft(c.nonMono, "numbers in the mono family").toEqual([]);
  expect.soft(c.polite, "at most one polite live region per tab (DX-136, S9 Q-1)").toBeLessThanOrEqual(1);
  expect.soft(c.overflow, "no horizontal page scroll").toBeLessThanOrEqual(1);
}

/* ---------------------------------------------------------------- axe */

/** VD-V43-X-1: `ink-mute` text fails AA; only these colour-contrast nodes may be allowlisted (Bobby's token decision, Q-23). */
export const INK_MUTE_ALLOWLIST = "VD-V43-X-1";

export interface AxeResult {
  violations: Array<{ id: string; impact: string | null; nodes: string[] }>;
  allowlisted: Array<{ id: string; target: string; color: string; reason: string }>;
}

export async function axe(page: Page): Promise<AxeResult> {
  const results = await new AxeBuilder({ page }).include(".an-root").analyze();
  const muteRgb = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.color = "var(--ink-mute)";
    document.body.appendChild(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  });
  const out: AxeResult = { violations: [], allowlisted: [] };
  for (const v of results.violations) {
    const kept: string[] = [];
    for (const node of v.nodes) {
      const target = node.target.join(" ");
      if (v.id === "color-contrast") {
        const fg = await page.locator(target).first().evaluate((el) => getComputedStyle(el).color).catch(() => "");
        if (fg && fg === muteRgb) {
          out.allowlisted.push({ id: v.id, target, color: fg, reason: INK_MUTE_ALLOWLIST });
          continue;
        }
      }
      kept.push(`${target} · ${node.failureSummary?.split("\n").slice(1, 2).join(" ").trim() ?? ""}`.slice(0, 220));
    }
    if (kept.length > 0) out.violations.push({ id: v.id, impact: v.impact ?? null, nodes: kept });
  }
  return out;
}

/* ------------------------------------------------------------- driving */

export async function clickByText(scope: Page | Locator, role: "button" | "link", name: string | RegExp): Promise<void> {
  await scope.getByRole(role, { name }).first().click();
}

/** Waits until `fn` is true, polling the page state (bounded). */
export async function until(fn: () => Promise<boolean>, timeout = 15_000, message = "condition"): Promise<void> {
  await expect.poll(fn, { timeout, message, intervals: [100, 200, 400] }).toBe(true);
}

export function guide(id: string): void {
  test.info().annotations.push({ type: "guide", description: id });
}

export const widthKey = (w: Width): string => `${w.width}`;

/* ------------------------------------------------------------ journeys */

export interface StepRow {
  step: string;
  ms: number;
  ok: boolean;
  note?: string;
}

export interface SettledRow {
  state: string;
  common: Common;
  axe?: AxeResult;
}

export type JourneyMode = "journey" | "a11y";

/** The handle a journey walker drives: named steps and settled states. */
export class J {
  readonly steps: StepRow[] = [];
  readonly settledRows: SettledRow[] = [];
  readonly notes: string[] = [];
  constructor(
    readonly lane: Lane,
    readonly mode: JourneyMode,
    readonly width: Width,
  ) {}

  get page(): Page {
    return this.lane.page;
  }

  get stub(): Stub {
    return this.lane.stub;
  }

  async step(label: string, fn: () => Promise<void>): Promise<void> {
    const t0 = Date.now();
    try {
      await test.step(label, fn);
      this.steps.push({ step: label, ms: Date.now() - t0, ok: true });
    } catch (error) {
      this.steps.push({ step: label, ms: Date.now() - t0, ok: false, note: String((error as Error).message).split("\n")[0].slice(0, 200) });
      throw error;
    }
  }

  /**
   * A settled state: the common checks (typed absence, banned words, mono
   * numbers, live regions, no horizontal scroll) and, in the a11y lane, axe.
   * `polite` is the expected count of polite live regions (1 on 02–06).
   */
  async settled(state: string, options: { polite?: number | "<=1" } = {}): Promise<void> {
    await quiet(this.page, this.stub);
    const c = await common(this.page);
    expect.soft(c.placeholders, `${state}: typed absence, no bare placeholder`).toEqual([]);
    expect.soft(c.banned, `${state}: no TradingView / Pine / QuantView`).toEqual([]);
    expect.soft(c.nonMono, `${state}: numbers in the mono family`).toEqual([]);
    expect.soft(c.overflow, `${state}: no horizontal page scroll`).toBeLessThanOrEqual(1);
    const polite = options.polite ?? "<=1"; // S9 Q-1: at most one polite region per tab (DX-136)
    const politeOk = polite === "<=1" ? c.polite <= 1 : c.polite === polite;
    if (!politeOk) this.finding("LIVE-REGION", `${state}: ${c.polite} polite live region(s), expected ${polite}`);
    const row: SettledRow = { state, common: c };
    if (this.mode === "a11y") row.axe = await axe(this.page);
    this.settledRows.push(row);
  }

  note(text: string): void {
    this.notes.push(text);
  }

  /**
   * A UI defect the lane observed (for F12). Recorded in the receipt and the
   * findings file; it fails the test only with `AI_NATIVE_E2E_STRICT=1`, so the
   * lane stays a regression signal until F12 lands, then runs strict.
   */
  finding(id: string, text: string): void {
    this.findings.push(`${id} · ${text}`);
    tail("findings.txt", `${this.width.width} · ${id} · ${text}`);
    if (process.env.AI_NATIVE_E2E_STRICT === "1") expect.soft(text, `finding ${id}`).toBe("");
  }

  readonly findings: string[] = [];
}

export interface Journey {
  id: string;
  title: string;
  scenario: () => Scenario;
  walk: (j: J) => Promise<void>;
}

/** Runs one journey in a fresh context at one width and writes its receipt row. */
export async function runJourney(browser: Browser, journey: Journey, width: Width, mode: JourneyMode = "journey"): Promise<J> {
  const l = await lane(browser, journey.scenario(), { width: width.width, height: width.height });
  const j = new J(l, mode, width);
  let failure: string | null = null;
  try {
    await journey.walk(j);
  } catch (error) {
    failure = String((error as Error).message).split("\n")[0].slice(0, 300);
    throw error;
  } finally {
    const report = l.stub.report();
    /* "Failed to load resource" lines are the browser echoing a refusal the stub served on purpose (listed in `refusals`) */
    const consoleErrors = l.console.filter((line) => !/Failed to load resource: the server responded with a status of/.test(line));
    const refusals = l.stub.net.api((r) => (r.status ?? 0) >= 400).map((r) => `${r.status} ${r.method} ${r.path} · ${r.origin}`);
    receipt(mode === "a11y" ? "a11y.json" : `${journey.id}.json`, `${journey.id}@${width.width}`, {
      journey: journey.id,
      title: journey.title,
      width: width.width,
      height: width.height,
      result: failure ? "FAIL" : LABEL,
      failure,
      steps: j.steps,
      step_count: j.steps.length,
      settled: j.settledRows,
      notes: j.notes,
      findings: j.findings,
      zod: { ok: report.zod.ok, fail: report.zod.fail, failures: report.zod.failures },
      origins: report.origins,
      unhandled: report.unhandled,
      writes: report.writes,
      console_errors: consoleErrors,
      refusals,
    });
    tail(`${journey.id}.txt`, `${new Date().toISOString()} ${journey.id}@${width.width} ${mode} ${failure ? `FAIL ${failure}` : LABEL} steps=${j.steps.length} zod=${report.zod.ok}/${report.zod.fail} unhandled=${report.unhandled.length}`);
    await l.close();
  }
  expect.soft(l.stub.ledger.fail, `${journey.id}@${width.width}: zod failures ${JSON.stringify(l.stub.ledger.failures.slice(0, 3))}`).toBe(0);
  expect.soft(l.stub.unhandled, `${journey.id}@${width.width}: every request answered by a stub route`).toEqual([]);
  expect.soft(l.console.filter((line) => !/Failed to load resource: the server responded with a status of/.test(line)), `${journey.id}@${width.width}: console clean`).toEqual([]);
  return j;
}
