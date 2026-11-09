/**
 * AI Native lane · accessibility (guide §26.4, `G:1815`, VD-V43).
 *
 * 1. axe on every settled state of every VS walker at 1440 (`runJourney`
 *    mode "a11y"); the only allowlisted nodes are colour-contrast nodes
 *    painted in `--ink-mute`, each listed under VD-V43-X-1.
 * 2. Per screen 00…06: Tab traversal in DOM order with no trap; every
 *    disabled control names its reason (`aria-describedby` text or
 *    `title`); exactly one polite live region per tab.
 * 3. Dialogs trap focus and `Esc` returns focus to the opener (06 Register,
 *    05 Details; 02 Expand and 06 Reject run inside VS-A / VS-D).
 * 4. 200% zoom at 1280 (a 640 × 400 CSS viewport at device scale 2): the
 *    composer and the primary CTA stay reachable.
 *
 * Deviations that are product behaviour are recorded as findings
 * (`findings.txt`, receipts) and fail only with AI_NATIVE_E2E_STRICT=1.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";

import { baseURL, INK_MUTE_ALLOWLIST, lane, open, politeRegions, receipt, runJourney, screenRoot, tail, writeJson, type Journey } from "./harness";
import { S10_CANCEL, S10_PROPOSALS, VS_A, VS_A_LESSON, VS_B_FIXTURE, VS_C, VS_D, VS_D_REJECT, VS_E_PARTIAL, VS_F, VS_G } from "./journeys";
import { S11_JOURNEYS } from "./journeys-s11"; // S11-A1
import { S11F_JOURNEYS } from "./journeys-s11f"; // S11-F1
import { S11F2_JOURNEYS } from "./journeys-s11f2"; // S11-F2
import { s11NextScenario, s11WriteScenario } from "./sc-s11"; // S11-F2
import { s11fBriefScenario } from "./sc-s11f"; // S11-F2
import { analysisScenario } from "./sc-analysis";
import { authoringScenario } from "./sc-authoring";
import { batchScenario } from "./sc-batch";
import { memoryScenario } from "./sc-memory";
import { providerScenario } from "./sc-provider";
import { installStubs, type Scenario } from "./stubs";
import { WIDTHS } from "./widths";
import { SID } from "../../src/features/ai-native/__tests__/fixtures";

const ROOT = "/research/quantbt/ai-native";
const STRICT = process.env.AI_NATIVE_E2E_STRICT === "1";

function finding(key: string, id: string, text: string): void {
  tail("findings.txt", `a11y · ${key} · ${id} · ${text}`);
  if (STRICT) expect.soft(text, `finding ${id}`).toBe("");
}

/* ------------------------------------------------------------ 1. axe */

/**
 * Product bugs found by this lane (reported to F12, not fixed here: no
 * product edits in S9-A1). A violation matching one is recorded as KNOWN and
 * fails only with AI_NATIVE_E2E_STRICT=1; anything else fails the test.
 * The first matching row wins (the expanded block sits inside #an-agent-panel).
 */
// BUG-S9-A1-1…3 (scrollable-region-focusable) fixed in S9-F12-A: any recurrence now fails as a violation.
const KNOWN_AXE: Array<{ bug: string; rule: string; target: RegExp; where: string }> = [];

const WALKERS: Journey[] = [VS_A, VS_A_LESSON, VS_B_FIXTURE, VS_C, VS_D, VS_D_REJECT, VS_E_PARTIAL, VS_F, VS_G, S10_CANCEL, S10_PROPOSALS, ...S11_JOURNEYS, ...S11F_JOURNEYS, ...S11F2_JOURNEYS]; // S10-A1: + the S10 journeys · S11-A1: + the S11 journeys · S11-F1: + the S11-F1 journeys · S11-F2: + the S11-F2 journeys
const allowlist: Array<{ journey: string; state: string; target: string; color: string; reason: string }> = [];

test.describe("a11y · axe on every settled journey state (1440)", () => {
  for (const journey of WALKERS) {
    test(`axe · ${journey.id}`, async ({ browser }) => {
      const j = await runJourney(browser, journey, WIDTHS[1], "a11y");
      const violations: string[] = [];
      for (const row of j.settledRows) {
        for (const v of row.axe?.violations ?? []) {
          for (const node of v.nodes) {
            const known = KNOWN_AXE.find((k) => k.rule === v.id && k.target.test(node));
            if (known) finding(journey.id, known.bug, `${row.state} · ${v.id} (${v.impact}) · ${known.where}`);
            else violations.push(`${row.state} · ${v.id} (${v.impact}) · ${node}`);
          }
        }
        for (const a of row.axe?.allowlisted ?? []) {
          expect(a.reason).toBe(INK_MUTE_ALLOWLIST);
          allowlist.push({ journey: journey.id, state: row.state, target: a.target, color: a.color, reason: a.reason });
        }
      }
      expect.soft(violations, `${journey.id}: axe violations outside the ${INK_MUTE_ALLOWLIST} allowlist`).toEqual([]);
      writeJson(`axe-allowlist.json`, { label: "PASS · fixture", rule: `color-contrast nodes painted in --ink-mute only · ${INK_MUTE_ALLOWLIST}`, nodes: allowlist });
    });
  }
});

/* ------------------------------------------------- 2. per-screen checks */

interface ScreenCase {
  key: string;
  scenario: () => Scenario;
  path: string;
  root: string;
  /** The primary CTA of the screen (header CTA or Send). */
  cta: (page: Page) => ReturnType<Page["locator"]>;
}

const headerCta = (page: Page) => page.locator("[data-header-cta] button").first();
const send = (page: Page) => page.getByRole("button", { name: "Send", exact: true }).first();

const SCREENS: ScreenCase[] = [
  { key: "00", scenario: () => memoryScenario(), path: ROOT, root: screenRoot("00 Loop Map"), cta: (page) => page.locator(screenRoot("00 Loop Map")).getByRole("link").first() },
  { key: "01", scenario: () => providerScenario(), path: `${ROOT}/s/${SID}`, root: screenRoot("01 Start Research"), cta: send },
  { key: "02", scenario: () => analysisScenario(), path: `${ROOT}/write`, root: screenRoot("02 Write Indicator"), cta: send },
  { key: "03", scenario: () => authoringScenario(), path: `${ROOT}/refine/${SID}`, root: screenRoot("03 Refine Candidate"), cta: headerCta },
  { key: "04", scenario: () => batchScenario(), path: `${ROOT}/verify/${SID}`, root: screenRoot("04 Verify with QuantBT"), cta: headerCta },
  { key: "05", scenario: () => memoryScenario(), path: `${ROOT}/read-results/${SID}`, root: screenRoot("05 Read Results"), cta: send },
  { key: "06", scenario: () => memoryScenario({ start: "child" }), path: `${ROOT}/next/${SID}`, root: screenRoot("06 Next Version"), cta: headerCta },
];

interface TabStep {
  index: number;
  tag: string;
  name: string;
  inDialog: boolean;
}

/** Presses Tab up to `max` times; returns the focus path and whether it moved forward in DOM order. */
async function tabWalk(page: Page, max: number): Promise<{ steps: TabStep[]; backward: string[]; trapped: boolean; reachedEnd: boolean }> {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
    (window as unknown as { __tabSeen: Element[] }).__tabSeen = [];
  });
  const steps: TabStep[] = [];
  const backward: string[] = [];
  let reachedEnd = false;
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press("Tab");
    const step = await page.evaluate((index) => {
      const el = document.activeElement;
      const seen = (window as unknown as { __tabSeen: Element[] }).__tabSeen;
      if (!el || el === document.body) return { index, tag: "BODY", name: "", inDialog: false, order: "end", repeat: false };
      const prev = seen[seen.length - 1];
      const order = prev ? (prev.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING ? "forward" : "backward") : "forward";
      const repeat = seen.includes(el);
      seen.push(el);
      const name = (el.getAttribute("aria-label") ?? (el as HTMLElement).innerText ?? el.getAttribute("title") ?? "").trim().slice(0, 40);
      return { index, tag: el.tagName, name, inDialog: el.closest("[role=dialog]") !== null, order, repeat };
    }, i);
    if (step.order === "end") {
      reachedEnd = true;
      break;
    }
    steps.push({ index: step.index, tag: step.tag, name: step.name, inDialog: step.inDialog });
    if (step.repeat) {
      reachedEnd = true;
      break;
    }
    if (step.order === "backward") backward.push(`${i}:${step.tag} ${step.name}`);
  }
  const distinct = new Set(steps.map((s) => `${s.tag}|${s.name}`)).size;
  return { steps, backward, trapped: !reachedEnd && distinct <= 3, reachedEnd };
}

/** Disabled controls in the screen root without a reason (aria-describedby text or title). */
async function silentDisabled(page: Page, root: string): Promise<string[]> {
  return page.locator(root).first().evaluate((scope) => {
    const out: string[] = [];
    for (const el of Array.from(scope.querySelectorAll<HTMLElement>("button[disabled], [aria-disabled='true'], select[disabled], input[disabled], textarea[disabled]"))) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      const ids = (el.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
      const described = ids.map((id) => document.getElementById(id)?.textContent?.trim() ?? "").join(" ").trim();
      const title = (el.getAttribute("title") ?? "").trim();
      if (!described && !title) out.push(`${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.innerText ?? "").trim().slice(0, 50)}"`);
    }
    return out;
  });
}

test.describe("a11y · per screen at 1440: Tab order, disabled reasons, at most one polite region", () => {
  for (const sc of SCREENS) {
    test(`screen ${sc.key}`, async ({ browser }) => {
      const l = await lane(browser, sc.scenario(), { width: 1440, height: 900 });
      try {
        await open(l.page, l.stub, sc.path, sc.root);
        const walk = await tabWalk(l.page, 160);
        expect(walk.trapped, `${sc.key}: focus is not trapped outside a dialog`).toBe(false);
        expect(walk.steps.length, `${sc.key}: Tab reaches controls`).toBeGreaterThan(3);
        if (walk.backward.length > 0) finding(sc.key, "TAB-ORDER", `${walk.backward.length} backward focus move(s): ${walk.backward.slice(0, 4).join(" · ")}`);
        const silent = await silentDisabled(l.page, sc.root);
        if (silent.length > 0) finding(sc.key, "DISABLED-REASON", `${silent.length} disabled control(s) without a reason: ${silent.slice(0, 6).join(" · ")}`);
        const polite = await politeRegions(l.page);
        if (polite > 1) finding(sc.key, "LIVE-REGION", `${polite} polite live region(s) in the tab, expected at most 1 (DX-136, S9 Q-1)`);
        receipt("a11y-screens.json", `screen-${sc.key}`, {
          result: "PASS · fixture",
          tab_steps: walk.steps.length,
          tab_reached_end: walk.reachedEnd,
          tab_backward: walk.backward,
          disabled_without_reason: silent,
          polite_regions: polite,
          unhandled: l.stub.unhandled,
        });
        expect.soft(l.stub.unhandled, `${sc.key}: every request answered by a stub route`).toEqual([]);
      } finally {
        await l.close();
      }
    });
  }
});

/* ------------------------------------------------------------ 3. dialogs */

async function dialogTrap(page: Page, name: string): Promise<{ escaped: string[] }> {
  const escaped: string[] = [];
  for (let i = 0; i < 24; i += 1) {
    await page.keyboard.press("Tab");
    const inside = await page.evaluate((label) => {
      const el = document.activeElement;
      return el?.closest(`[role=dialog][aria-label="${label}"]`) != null;
    }, name);
    if (!inside) escaped.push(`Tab ${i + 1}`);
  }
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.press("Shift+Tab");
    const inside = await page.evaluate((label) => document.activeElement?.closest(`[role=dialog][aria-label="${label}"]`) != null, name);
    if (!inside) escaped.push(`Shift+Tab ${i + 1}`);
  }
  return { escaped };
}

test.describe("a11y · dialogs trap focus; Esc returns focus to the opener", () => {
  test("06 Register 1.1.0 dialog", async ({ browser }) => {
    const l = await lane(browser, memoryScenario({ start: "child" }), { width: 1440, height: 900 });
    try {
      await open(l.page, l.stub, `${ROOT}/next/${SID}`, screenRoot("06 Next Version"));
      const opener = l.page.locator("[data-header-cta]").getByRole("button", { name: "Register 1.1.0" });
      await opener.click();
      const dialog = l.page.getByRole("dialog", { name: "Register 1.1.0" });
      await expect(dialog).toHaveAttribute("aria-modal", "true");
      const trap = await dialogTrap(l.page, "Register 1.1.0");
      expect(trap.escaped, "focus stays inside the Register dialog").toEqual([]);
      await l.page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
      expect(l.stub.bodiesOf("POST", "/authoring/registrations")).toEqual([]);
      receipt("a11y-screens.json", "dialog-06-register", { result: "PASS · fixture", escaped: trap.escaped });
    } finally {
      await l.close();
    }
  });

  test("05 Details drawer", async ({ browser }) => {
    const l = await lane(browser, memoryScenario(), { width: 1440, height: 900 });
    try {
      await open(l.page, l.stub, `${ROOT}/read-results/${SID}`, screenRoot("05 Read Results"));
      await l.page.getByRole("tab", { name: "Context" }).click();
      const opener = l.page.locator("[data-context-panel]").getByRole("button", { name: "Details ›" }).first();
      await opener.click();
      const dialog = l.page.getByRole("dialog", { name: "Details" });
      await expect(dialog).toBeVisible();
      const trap = await dialogTrap(l.page, "Details");
      expect(trap.escaped, "focus stays inside the Details drawer").toEqual([]);
      await l.page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
      receipt("a11y-screens.json", "dialog-05-details", { result: "PASS · fixture", escaped: trap.escaped });
    } finally {
      await l.close();
    }
  });
});

/* ------------------------------------------------------------- 4. zoom */

async function zoomLane(browser: Browser, scenario: Scenario) {
  /* 200% browser zoom at a 1280 × 800 window = a 640 × 400 CSS viewport at device scale 2. */
  const context = await browser.newContext({ baseURL: baseURL(), viewport: { width: 640, height: 400 }, deviceScaleFactor: 2, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce" });
  const stub = await installStubs(context, { scenario, baseURL: baseURL() });
  const page = await context.newPage();
  return {
    page,
    stub,
    async close() {
      stub.dispose();
      await context.close().catch(() => undefined);
    },
  };
}

test.describe("a11y · 200% zoom at 1280: composer and primary CTA reachable", () => {
  for (const sc of SCREENS.filter((s) => s.key !== "00")) {
    test(`zoom 200% · screen ${sc.key}`, async ({ browser }) => {
      const l = await zoomLane(browser, sc.scenario());
      try {
        await open(l.page, l.stub, sc.path, sc.root);
        const reach = async (label: string, locator: ReturnType<Page["locator"]>) => {
          await expect(locator, `${sc.key}: ${label} present`).toHaveCount(1, { timeout: 10_000 }).catch(async () => expect(await locator.count()).toBeGreaterThan(0));
          const target = locator.first();
          await target.scrollIntoViewIfNeeded();
          await expect(target, `${sc.key}: ${label} visible at 200%`).toBeVisible();
          const box = await target.boundingBox();
          expect(box, `${sc.key}: ${label} has a box`).not.toBeNull();
          const inside = box !== null && box.x >= 0 && box.x + Math.min(box.width, 24) <= 640;
          if (!inside) finding(sc.key, "ZOOM", `${label} lies outside the 640 px CSS viewport at 200% (x ${box?.x}, w ${box?.width})`);
          return inside;
        };
        /* A4 integrated acceptance (C): under 1024 CSS px the shell is one pane at a time (`nav[aria-label="Workspace panes"]`,
           P7 compact panes); a 640 px viewport is that shell, so a target is reached through its pane first, then measured.
           The receipt says which pane was opened; a pane switch is a local view change, no read and no write. */
        const panes = l.page.getByRole("navigation", { name: "Workspace panes" });
        const compact = await panes.isVisible().catch(() => false);
        const reveal = async (pane: "Workspace" | "Agent") => {
          if (compact) await panes.getByRole("button", { name: pane, exact: true }).click();
        };
        await reveal("Agent");
        const composer = await reach("composer", l.page.getByRole("textbox", { name: "Message" }));
        await reveal(sc.cta === send ? "Agent" : "Workspace");
        const cta = await reach("primary CTA", sc.cta(l.page));
        const overflow = await l.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (overflow > 1) finding(sc.key, "ZOOM-OVERFLOW", `horizontal page scroll of ${overflow} px at 200%`);
        receipt("a11y-screens.json", `zoom-${sc.key}`, { result: "PASS · fixture", compact_panes: compact, composer_reachable: composer, cta_reachable: cta, horizontal_overflow_px: overflow });
      } finally {
        await l.close();
      }
    });
  }
});

/* ------------------------------------------------- S11-F2 · S11 dialogs */

/**
 * S11-F2 (CA-23): the S11 dialogs trap Tab / Shift+Tab, `Esc` closes them
 * without a write and focus goes back to the opener (Compare with baseline
 * opens from the Actions popover, which closes on pick: focus must land on a
 * control of the screen, never on <body>).
 */
test.describe("a11y · S11 dialogs trap focus; Esc closes without a write (S11-F2)", () => {
  const cases: Array<{ key: string; name: string; scenario: () => Scenario; path: (sid: string) => string; root: string; open: (page: Page) => Promise<ReturnType<Page["locator"]> | null>; write: string }> = [
    {
      key: "02-switch-retrospective",
      name: "Switch to retrospective",
      scenario: () => s11WriteScenario(),
      path: (sid) => `${ROOT}/write/${sid}`,
      root: screenRoot("02 Write Indicator"),
      async open(page) {
        const opener = page.locator("[data-scope-switch]");
        await expect(opener).toBeEnabled({ timeout: 10_000 });
        await opener.click();
        return opener;
      },
      write: "/evaluation-scope/retrospective",
    },
    {
      key: "06-branch",
      name: "Branch",
      scenario: () => s11NextScenario(),
      path: () => `${ROOT}/next/${SID}`,
      root: screenRoot("06 Next Version"),
      async open(page) {
        const tab = page.getByRole("tab", { name: "Activity", exact: true });
        if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click();
        const opener = page.getByRole("group", { name: "Agent controls" }).getByRole("button", { name: "Branch", exact: true });
        await expect(opener).toBeEnabled({ timeout: 10_000 });
        await opener.click();
        return opener;
      },
      write: "/branches",
    },
    {
      key: "01-edit-brief",
      name: "Edit brief",
      scenario: () => s11fBriefScenario(),
      path: () => `${ROOT}/s/${SID}`,
      root: screenRoot("01 Start Research"),
      async open(page) {
        const opener = page.locator("[data-brief-card]").getByRole("button", { name: "Edit brief", exact: true });
        await expect(opener).toBeEnabled({ timeout: 15_000 });
        await opener.click();
        return opener;
      },
      write: "/brief/revisions",
    },
    {
      key: "05-compare-baseline",
      name: "Compare with baseline",
      scenario: () => s11fBriefScenario(),
      path: () => `${ROOT}/read-results/${SID}`,
      root: screenRoot("05 Read Results"),
      async open(page) {
        await expect(page.locator("[data-memory-readout]")).toBeVisible({ timeout: 15_000 });
        await page.getByRole("button", { name: "Actions", exact: true }).click();
        await page.locator("[data-compare-baseline]").click();
        return null; // the popover holding the opener closes on pick
      },
      write: "/baseline",
    },
  ];
  for (const c of cases) {
    test(`S11 dialog · ${c.key}`, async ({ browser }) => {
      const l = await lane(browser, c.scenario(), { width: 1440, height: 900 });
      try {
        const sid = [...l.stub.world.sessions.values()][0]?.session_id ?? SID;
        await open(l.page, l.stub, c.path(sid), c.root);
        const opener = await c.open(l.page);
        const dialog = l.page.getByRole("dialog", { name: c.name, exact: true });
        await expect(dialog).toBeVisible({ timeout: 10_000 });
        await expect(dialog).toHaveAttribute("aria-modal", "true");
        const trap = await dialogTrap(l.page, c.name);
        expect(trap.escaped, `focus stays inside ${c.name}`).toEqual([]);
        await l.page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        if (opener) await expect(opener).toBeFocused();
        const landed = await l.page.evaluate(() => {
          const el = document.activeElement;
          return el === null || el === document.body ? "body" : `${el.tagName.toLowerCase()}${el.getAttribute("aria-label") ? `[${el.getAttribute("aria-label")}]` : ""} ${(el.textContent ?? "").trim().slice(0, 40)}`;
        });
        expect(landed, `${c.name}: focus returns to a control, never <body>`).not.toBe("body");
        expect(l.stub.net.writes(c.write).map((r) => `${r.method} ${r.path}`), `${c.name}: Esc writes nothing`).toEqual([]);
        expect.soft(l.stub.unhandled, `${c.key}: every request answered by a stub route`).toEqual([]);
        receipt("a11y-screens.json", `dialog-s11f2-${c.key}`, { result: "PASS · fixture", escaped: trap.escaped, focus_after_escape: landed, unhandled: l.stub.unhandled });
      } finally {
        await l.close();
      }
    });
  }
});
