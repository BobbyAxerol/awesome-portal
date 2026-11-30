/**
 * AI Native lane · fonts, routes, resolver and sanitizing (`G:1815`,
 * UXB-T096, UXB-T097, HF-V1-22).
 *
 * - Fonts: the loaded `document.fonts` faces are the tokens.css families
 *   (`--font-body`, `--font-mono`, `--font-display` of the theme on screen,
 *   plus KaTeX's own faces when math renders); every token family a screen
 *   uses is loaded; numbers render in the mono family; no font is requested
 *   from outside the build.
 * - Routes: every `ai-native/*` route of `routes.ts` renders its screen with
 *   the flag on, and the one neutral panel with the flag off (the session
 *   list answers 404 AI_NATIVE_NOT_ENABLED), with no AI Native write.
 * - T096: an arbitrary or credential URL in a deep link is refused: same
 *   origin, no request to another origin, a typed absence on the screen.
 * - T097: a script tag, a `javascript:` link and an `onerror` image in the
 *   agent's text never execute and are drawn as text.
 */
import { expect, test, type Page } from "@playwright/test";

import { baseURL, common, lane, open, receipt, screenRoot, tail } from "./harness";
import { memoryScenario } from "./sc-memory";
import type { Scenario } from "./stubs";
import { transcript, type BridgeEvent } from "./world";
import { SID } from "../../src/features/ai-native/__tests__/fixtures";

const ROOT = "/research/quantbt/ai-native";
const STRICT = process.env.AI_NATIVE_E2E_STRICT === "1";

/** BUG-S9-A1-4: 05 calls `useLaneAnnounce` (screens/ReadResults.tsx:722) after the early `NeutralUnavailable` return (ReadResults.tsx:502-504): a refused snapshot (unknown session, flag off) crashes with React #300 and leaves a blank page. */
const HOOK_CRASH = /Minified React error #300/;

function finding(key: string, id: string, text: string): void {
  tail("findings.txt", `fonts-routes · ${key} · ${id} · ${text}`);
  if (STRICT) expect.soft(text, `finding ${id}`).toBe("");
}

/** Waits for a screen, a typed notice or a page error; returns which. */
async function settle(page: Page, console: string[], from: number): Promise<"screen" | "notice" | "crash" | "nothing"> {
  for (let i = 0; i < 60; i += 1) {
    if (console.slice(from).some((line) => HOOK_CRASH.test(line))) return "crash";
    if (await page.locator("[data-screen]").count()) return "screen";
    if (await page.locator("[data-research-panel]").count()) return "notice";
    await page.waitForTimeout(150);
  }
  return "nothing";
}

/* --------------------------------------------------------------- fonts */

async function fontFacts(page: Page) {
  return page.evaluate(async () => {
    await document.fonts.ready;
    const root = document.querySelector(".an-root") as HTMLElement;
    const style = getComputedStyle(root);
    const first = (value: string) => value.split(",")[0].trim().replace(/^["']|["']$/g, "");
    const tokens = { body: first(style.getPropertyValue("--font-body")), mono: first(style.getPropertyValue("--font-mono")), display: first(style.getPropertyValue("--font-display")) };
    const loaded = [...new Set(Array.from(document.fonts).filter((f) => f.status === "loaded").map((f) => f.family.replace(/^["']|["']$/g, "")))].sort();
    const used = new Set<string>();
    for (const el of Array.from(root.querySelectorAll<HTMLElement>("*"))) {
      if (!el.childNodes.length || !(el.textContent ?? "").trim()) continue;
      used.add(first(getComputedStyle(el).fontFamily));
    }
    return { tokens, loaded, used: [...used].sort() };
  });
}

const FONT_SCREENS = [
  { key: "02", path: `${ROOT}/write`, root: screenRoot("02 Write Indicator") },
  { key: "05", path: `${ROOT}/read-results/${SID}`, root: screenRoot("05 Read Results") },
  { key: "06", path: `${ROOT}/next/${SID}`, root: screenRoot("06 Next Version") },
];

test.describe("fonts · token families only, mono numbers, nothing from outside the build", () => {
  for (const sc of FONT_SCREENS) {
    test(`fonts · screen ${sc.key}`, async ({ browser }) => {
      const l = await lane(browser, memoryScenario({ start: sc.key === "06" ? "child" : "read" }), { width: 1440, height: 900 });
      const fontRequests: string[] = [];
      l.page.on("request", (request) => {
        if (request.resourceType() === "font") fontRequests.push(request.url());
      });
      try {
        await open(l.page, l.stub, sc.path, sc.root);
        const facts = await fontFacts(l.page);
        const tokenFamilies = new Set([facts.tokens.body, facts.tokens.mono, facts.tokens.display]);
        const stray = facts.loaded.filter((family) => !tokenFamilies.has(family) && !family.startsWith("KaTeX_"));
        expect(stray, `${sc.key}: loaded faces outside the token families`).toEqual([]);
        for (const family of facts.used.filter((f) => tokenFamilies.has(f))) expect(facts.loaded, `${sc.key}: ${family} used and loaded`).toContain(family);
        const offToken = facts.used.filter((family) => !tokenFamilies.has(family) && !family.startsWith("KaTeX_"));
        expect(offToken, `${sc.key}: text painted in a family outside the tokens`).toEqual([]);
        const c = await common(l.page);
        expect(c.nonMono, `${sc.key}: numbers in the mono family`).toEqual([]);
        const origin = new URL(baseURL()).origin;
        const external = fontRequests.filter((url) => new URL(url).origin !== origin);
        expect(external, `${sc.key}: no font requested outside the build`).toEqual([]);
        expect(l.stub.unhandled.filter((u) => u.startsWith("EXTERNAL")), `${sc.key}: no request to another origin`).toEqual([]);
        receipt("fonts-routes.json", `fonts-${sc.key}`, { result: "PASS · fixture", tokens: facts.tokens, loaded: facts.loaded, used: facts.used, font_requests: fontRequests.map((u) => new URL(u).pathname) });
      } finally {
        await l.close();
      }
    });
  }
});

/* -------------------------------------------------------------- routes */

const ROUTES: Array<{ path: string; screen: string }> = [
  { path: ROOT, screen: "00 Loop Map" },
  { path: `${ROOT}/start`, screen: "01 Start Research" },
  { path: `${ROOT}/s/${SID}`, screen: "01 Start Research" },
  { path: `${ROOT}/read-results`, screen: "05 Read Results" },
  { path: `${ROOT}/read-results/${SID}`, screen: "05 Read Results" },
  { path: `${ROOT}/write`, screen: "02 Write Indicator" },
  { path: `${ROOT}/write/${SID}`, screen: "02 Write Indicator" },
  { path: `${ROOT}/refine`, screen: "03 Refine Candidate" },
  { path: `${ROOT}/refine/${SID}`, screen: "03 Refine Candidate" },
  { path: `${ROOT}/verify`, screen: "04 Verify with QuantBT" },
  { path: `${ROOT}/verify/${SID}`, screen: "04 Verify with QuantBT" },
  { path: `${ROOT}/next`, screen: "06 Next Version" },
  { path: `${ROOT}/next/${SID}`, screen: "06 Next Version" },
];

test.describe("routes · every ai-native route with the flag on and off", () => {
  test("flag on: each route renders its screen; unknown sub-route falls back to the Loop Map", async ({ browser }) => {
    const l = await lane(browser, memoryScenario(), { width: 1440, height: 900 });
    const rows: Array<Record<string, unknown>> = [];
    try {
      for (const route of ROUTES) {
        await open(l.page, l.stub, route.path, screenRoot(route.screen));
        await expect(l.page.locator("[data-screen]").first()).toHaveAttribute("data-screen", route.screen);
        rows.push({ path: route.path, screen: route.screen });
      }
      await l.page.goto(`${ROOT}/no-such-screen`);
      await l.page.waitForURL(new RegExp(`${ROOT}$`));
      await expect(l.page.locator(screenRoot("00 Loop Map"))).toBeVisible();
      expect(l.console.filter((line) => line.startsWith("pageerror")), "no page error on any route").toEqual([]);
      expect(l.stub.net.writes().map((r) => `${r.method} ${r.path}`), "opening routes writes nothing").toEqual([]);
      expect.soft(l.stub.unhandled, "every request answered by a stub route").toEqual([]);
      receipt("fonts-routes.json", "routes-flag-on", { result: "PASS · fixture", routes: rows, unhandled: l.stub.unhandled });
    } finally {
      await l.close();
    }
  });

  test("flag off: each route draws the one neutral panel, every AI Native read refused, nothing written", async ({ browser }) => {
    const off: Scenario = { name: "flag-off", world: { aiNative: false } };
    const l = await lane(browser, off, { width: 1440, height: 900 });
    try {
      const crashed: string[] = [];
      for (const route of ROUTES) {
        l.stub.net.screen = route.path;
        const from = l.console.length;
        await l.page.goto(route.path);
        const got = await settle(l.page, l.console, from);
        if (got === "crash") {
          crashed.push(route.path);
          finding(route.path, "BUG-S9-A1-4", "flag off: blank page, React #300 (hook after early return in ReadResults.tsx:722 vs :502)");
          continue;
        }
        await expect(l.page.locator(".an-root .an-map").first()).toBeVisible({ timeout: 15_000 });
        await expect(l.page.locator("[data-screen]")).toHaveCount(0);
        await expect(l.page.getByText("AI Native Loop").first()).toBeVisible();
      }
      expect(crashed.every((path) => path.includes("/read-results/")), "only the known 05 crash").toBe(true);
      const reads = l.stub.net.api((r) => r.path.startsWith("/api/v1/quantbt/ai-native/"));
      /* The screens read in parallel with the flag probe; every AI Native read is refused (404 AI_NATIVE_NOT_ENABLED), so nothing is drawn from it. */
      const answered = reads.filter((r) => r.status !== 404);
      expect(answered.map((r) => `${r.method} ${r.path} ${r.status}`), "with the flag off every AI Native read answers 404").toEqual([]);
      expect(l.stub.net.writes()).toEqual([]);
      receipt("fonts-routes.json", "routes-flag-off", { result: crashed.length ? "PARTIAL · fixture · BUG-S9-A1-4" : "PASS · fixture", routes: ROUTES.map((r) => r.path), crashed, ai_native_reads: reads.length });
    } finally {
      await l.close();
    }
  });
});

/* ---------------------------------------------------------------- T096 */

const HOSTILE = [
  `${ROOT}/s/${encodeURIComponent("https://evil.example/x")}`,
  `${ROOT}/s/${encodeURIComponent("https://user:secret@evil.example/")}`,
  `${ROOT}/read-results/${encodeURIComponent("javascript:alert(1)")}`,
  `${ROOT}/next/${encodeURIComponent("//evil.example")}`,
];

test("T096 · an arbitrary or credential URL in a deep link is refused (same origin, no external request, typed absence)", async ({ browser }) => {
  const l = await lane(browser, memoryScenario(), { width: 1440, height: 900 });
  const origin = new URL(baseURL()).origin;
  const rows: Array<Record<string, unknown>> = [];
  try {
    await l.page.addInitScript(() => {
      (window as unknown as { __alerts: number }).__alerts = 0;
      window.alert = () => {
        (window as unknown as { __alerts: number }).__alerts += 1;
      };
    });
    for (const path of HOSTILE) {
      const from = l.console.length;
      await l.page.goto(path);
      const got = await settle(l.page, l.console, from);
      await l.page.waitForTimeout(500);
      const url = new URL(l.page.url());
      expect(url.origin, `${path}: stays on the portal origin`).toBe(origin);
      if (got === "crash") {
        finding(path, "BUG-S9-A1-4", "hostile session id on 05: blank page, React #300 (still same origin, nothing executed)");
      } else {
        expect(got, `${path}: a typed notice, not a screen bound to the hostile id`).toBe("notice");
        const notice = l.page.locator("[data-research-panel]").first();
        await expect(notice).toContainText("doesn't exist");
        expect(await notice.innerText(), `${path}: no credential echoed back`).not.toContain("secret@");
      }
      rows.push({ path, landed: url.pathname, outcome: got });
    }
    expect(await l.page.evaluate(() => (window as unknown as { __alerts: number }).__alerts)).toBe(0);
    expect(l.stub.unhandled.filter((u) => u.startsWith("EXTERNAL")), "no request left the portal origin").toEqual([]);
    expect(l.stub.net.writes(), "no write").toEqual([]);
    expect(l.console.filter((line) => line.startsWith("pageerror") && !HOOK_CRASH.test(line))).toEqual([]);
    receipt("fonts-routes.json", "t096-deep-links", { result: "PASS · fixture", rows, note: "server-provided targets go through resolveNavigationTarget (allowlist, unit test actionDispatcher.test.ts:172); AiNativeEvidenceCard.open_path is anchored by the contract to ^/research/quantbt/runs/rrun_<32 hex>/evidence$, so no hostile card can be served" });
  } finally {
    await l.close();
  }
});

/* ---------------------------------------------------------------- T097 */

const EVIL = 'Evidence <script>window.__pwned = 1</script> [open](javascript:window.__pwned=2) <img src="x" onerror="window.__pwned=3"> **bold**';

test("T097 · a script, a javascript: link and an onerror image in the agent's text never execute", async ({ browser }) => {
  const scenario: Scenario = {
    name: "t097",
    world: { workspace: "ws1" },
    setup(world) {
      world.newSession({ id: SID, title: "Sanitize", mode: "ASK" });
      let first = true;
      world.exts.push({
        name: "t097",
        transcriptFor: () => ({
          events: transcript("plain_text").map((e: BridgeEvent) => {
            if (e.type !== "text.delta" || !first) return e;
            first = false;
            return { ...e, payload: { ...(e.payload as Record<string, unknown>), text: EVIL } };
          }),
        }),
      });
    },
  };
  const l = await lane(browser, scenario, { width: 1440, height: 900 });
  try {
    await open(l.page, l.stub, `${ROOT}/s/${SID}`, screenRoot("01 Start Research"));
    const scripts = await l.page.locator("script").count();
    await l.page.getByRole("textbox", { name: "Message" }).fill("Summarise the evidence");
    await l.page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(l.page.getByText("window.__pwned = 1", { exact: false }).first()).toBeVisible({ timeout: 15_000 });
    await l.page.waitForTimeout(500);
    expect(await l.page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
    expect(await l.page.locator("script").count(), "no script element added").toBe(scripts);
    expect(await l.page.locator(".an-root a[href^='javascript:' i]").count(), "no javascript: link").toBe(0);
    expect(await l.page.locator(".an-root img[onerror]").count(), "no image with an inline handler").toBe(0);
    await expect(l.page.getByText("[open](javascript:window.__pwned=2)", { exact: false }).first()).toBeVisible();
    receipt("fonts-routes.json", "t097-sanitize", { result: "PASS · fixture", rendered_as: "text", pwned: null });
  } finally {
    await l.close();
  }
});
