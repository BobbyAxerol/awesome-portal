/**
 * A4-B (QA-03, F77; DX-477): the heading outline, axe and the keyboard on 00–06 of one real session.
 *
 *   QE-A4B-a11y-headings   on each screen 00–06: exactly one h1 in the document (the module's), one visible h2 inside main (the focus
 *                          name), no level skipped (read from the DOM, so it holds without axe); the shell's panes are landmarks named
 *                          by their h3s; axe-core on main with the configuration the repo's unit a11y tests use (color-contrast and
 *                          region off), its heading rules must pass and every other finding is listed; on 01–06 the shell's first
 *                          stop is `Skip to conversation` and it lands on the composer (UXB-T015), Send follows within eight stops,
 *                          and the header CTA is reached by Tab alone where it is enabled; the count Tab alone needs for the composer
 *                          is recorded, not failed (F86: the inline picker on 03 holds two stops per draft and registered version);
 *                          on 05 the Details drawer opened from the keyboard takes focus, Escape closes it and focus returns to its opener.
 *
 * axe-core is not installed on every cell host (`@axe-core/playwright` absent): the import is guarded, the axe half is then recorded as
 * not run with that reason, and the receipt says so; the outline and keyboard halves run either way. Nothing is stubbed.
 */
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { ROOT, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = Date.now().toString(36);
const MODULE_H1 = "AI Native Loop";
/** The h2 each focus draws (its shell header title; 00: the Loop Map). */
const H2: Record<string, RegExp> = {
  "00": /^Loop Map$/,
  "01": /^Start research$/,
  "02": /^(Write indicator|Ask about a range)$/,
  "03": /^Refine candidate$/,
  "04": /^Verify with QuantBT$/,
  "05": /^Read Results$/,
  "06": /^Next version$/,
};
/** The axe rules that read the heading outline and the landmarks it names; these must pass. */
const HEADING_RULES = new Set(["heading-order", "page-has-heading-one", "empty-heading", "landmark-unique", "aria-allowed-attr", "aria-valid-attr-value"]);
/* A string the compiler does not resolve: the package may be absent on the host (the repo's unit a11y tests fail there for the same reason). */
const AXE_PACKAGE = "@axe-core/playwright";

test.setTimeout(10 * 60_000);

const screens = (sessionId: string): ReadonlyArray<readonly [string, string]> => [
  ["00", `${ROOT}`],
  ["01", `${ROOT}/s/${sessionId}`],
  ["02", `${ROOT}/write/${sessionId}`],
  ["03", `${ROOT}/refine/${sessionId}`],
  ["04", `${ROOT}/verify/${sessionId}`],
  ["05", `${ROOT}/read-results/${sessionId}`],
  ["06", `${ROOT}/next/${sessionId}`],
];

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function newSession(page: Page, context: BrowserContext): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-A4B ${NONCE}: headings and keyboard.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  return sessionId;
}

/** The document outline in DOM order and the downward skips in it. */
async function outlineOf(page: Page): Promise<{ headings: { level: number; text: string; inMain: boolean }[]; skips: string[] }> {
  return page.evaluate(() => {
    const headings = [...document.querySelectorAll("h1, h2, h3, h4, h5, h6")].map((node) => ({
      level: Number(node.tagName.slice(1)),
      text: (node.textContent ?? "").trim().replace(/\s+/g, " "),
      inMain: node.closest("main") !== null,
    }));
    const skips = headings.flatMap((h, i) => (i > 0 && h.level > headings[i - 1]!.level + 1 ? [`h${headings[i - 1]!.level} "${headings[i - 1]!.text}" → h${h.level} "${h.text}"`] : []));
    return { headings, skips };
  });
}

async function focusedId(page: Page): Promise<string> {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return "BODY";
    const name = (el.getAttribute("aria-label") ?? ((el as HTMLElement).innerText || "").trim()).replace(/\s+/g, " ").slice(0, 60) || (el.getAttribute("title") ?? "");
    return `${el.tagName}|${el.getAttribute("role") ?? ""}|${name}`;
  });
}

async function idOf(locator: Locator): Promise<string> {
  return locator.evaluate((el) => {
    const name = (el.getAttribute("aria-label") ?? ((el as HTMLElement).innerText || "").trim()).replace(/\s+/g, " ").slice(0, 60) || (el.getAttribute("title") ?? "");
    return `${el.tagName}|${el.getAttribute("role") ?? ""}|${name}`;
  });
}

/** From a fresh load: Tab to the skip link, Enter, then Tab through main until every target is met or `max` stops. */
async function tabReaches(page: Page, targets: string[], max = 400): Promise<Record<string, number>> {
  const found: Record<string, number> = Object.fromEntries(targets.map((t) => [t, -1]));
  await page.keyboard.press("Tab");
  if ((await focusedId(page)).includes("Skip to main content")) await page.keyboard.press("Enter");
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press("Tab");
    const now = await focusedId(page);
    if (now in found && found[now] === -1) found[now] = i + 1;
    if (Object.values(found).every((v) => v >= 0) || now === "BODY") break;
  }
  return found;
}

test("QE-A4B-a11y-headings: one h1, one h2 per screen 00–06, no skipped level, axe heading rules, Tab to composer / Send / CTA, Escape returns focus from Details", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const log = observe(page);
  const assertions: string[] = [];
  const failures: string[] = [];
  await page.setViewportSize({ width: 1440, height: 900 });
  const sessionId = await newSession(page, context);
  assertions.push(`session ${sessionId} created by one Send on 01`);

  /* axe, if the host has it. */
  let AxeBuilder: any = null;
  let axeNote = "";
  try {
    AxeBuilder = (await import(AXE_PACKAGE)).default;
  } catch (error) {
    axeNote = `axe not run: ${AXE_PACKAGE} is not installed on this host (${String(error).slice(0, 120)})`;
    assertions.push(axeNote);
  }
  const axeFindings: string[] = [];

  for (const [screen, path] of screens(sessionId)) {
    await page.goto(path);
    await expect(page.locator("main .an-root").first(), `${screen}: the module root`).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => page.evaluate(() => document.readyState)).toBe("complete");
    /* Outline. */
    await expect(page.locator("h1"), `${screen}: exactly one h1 in the document`).toHaveCount(1);
    await expect(page.locator("h1")).toHaveText(MODULE_H1);
    const h2 = page.locator("main h2");
    await expect(h2, `${screen}: one h2 inside main`).toHaveCount(1);
    await expect(h2).toBeVisible();
    await expect(h2).toHaveText(H2[screen]!);
    const { headings, skips } = await outlineOf(page);
    if (skips.length > 0) failures.push(`${screen}: heading levels skip: ${skips.join("; ")}`);
    if (screen !== "00") {
      for (const name of ["Layers and tools", "Agent"]) await expect(page.getByRole("complementary", { name }), `${screen}: pane ${name} named by its h3`).toBeVisible();
      await expect(page.getByRole("region", { name: "Chart and dock" }), `${screen}: centre pane named by its h3`).toBeVisible();
    }
    assertions.push(`${screen}: outline ${headings.map((h) => `h${h.level} ${h.text}`).join(" · ")}; skips ${skips.length}`);

    /* axe on main. */
    if (AxeBuilder) {
      const result = await new AxeBuilder({ page }).include("main").disableRules(["color-contrast", "region"]).analyze();
      const violations = result.violations as { id: string; impact: string | null; nodes: { target: unknown[] }[] }[];
      for (const v of violations) {
        const line = `${screen}: axe ${v.id} (${v.impact ?? "n/a"}) × ${v.nodes.length} · ${v.nodes.slice(0, 2).map((n) => n.target.map(String).join(" ")).join(" | ")}`;
        if (HEADING_RULES.has(v.id)) failures.push(line);
        else axeFindings.push(line);
      }
      assertions.push(`${screen}: axe ${result.testEngine.version}, ${result.passes.length} rules pass, ${violations.length} violated (${violations.map((v) => v.id).join(", ") || "none"})`);
    }

    /* Keyboard on 01–06 (UXB-T015): the bypass link is the first stop inside the shell and lands on the composer; Send follows the
       composer within eight stops; an enabled header CTA is reached by Tab alone (the header precedes the picker). The count Tab
       alone needs for the composer is recorded (F86: the inline picker on 03 can hold hundreds of stops), not failed. */
    if (screen !== "00") {
      await page.goto(path);
      const composer = page.getByRole("textbox", { name: "Message" });
      await expect(composer).toBeVisible({ timeout: 60_000 });
      const send = page.getByRole("button", { name: "Send", exact: true });
      /* A4 T_FIX (F90): the composer is drawn before the session snapshot answers; until that read lands, Send is disabled with
         its typed reason ("the session snapshot has not offered Send yet") and Tab skips it, so a walk that starts too early
         falls off the end of the document. The walk starts once the snapshot has offered Send (closing 8: 05 raced it by 21 ms). */
      await expect(send).toBeEnabled({ timeout: 60_000 });
      const composerId = await idOf(composer);
      const sendId = await idOf(send);
      await page.keyboard.press("Tab");
      if ((await focusedId(page)).includes("Skip to main content")) await page.keyboard.press("Enter");
      await page.keyboard.press("Tab");
      const first = await focusedId(page);
      if (first !== "A||Skip to conversation") failures.push(`${screen}: the first stop inside the shell is ${first}, not the Skip to conversation link`);
      await page.keyboard.press("Enter");
      const landed = (await focusedId(page)) === composerId;
      if (!landed) failures.push(`${screen}: Skip to conversation does not land on the composer (focus on ${await focusedId(page)})`);
      let sendAt = -1;
      for (let i = 1; i <= 8 && sendAt < 0; i += 1) {
        await page.keyboard.press("Tab");
        if ((await focusedId(page)) === sendId) sendAt = i;
      }
      if (sendAt < 0) failures.push(`${screen}: Send is not within eight stops after the composer`);
      const cta = page.locator("[data-header-cta] button").first();
      const ctaEnabled = (await cta.count()) > 0 && (await cta.isEnabled());
      const ctaId = ctaEnabled ? await idOf(cta) : null;
      await page.goto(path);
      await expect(composer).toBeVisible({ timeout: 60_000 });
      const reached = await tabReaches(page, ctaId ? [composerId, ctaId] : [composerId], 160);
      if (ctaId && reached[ctaId]! < 0) failures.push(`${screen}: Tab never reaches the header CTA ${ctaId}`);
      const composerStops = reached[composerId]!;
      assertions.push(
        `${screen}: Skip to conversation is the first stop inside the shell and lands on the composer; Send @${sendAt} after it; Tab alone reaches the composer ${composerStops < 0 ? "beyond 160 stops (F86)" : `@${composerStops}`}${ctaId ? `, header CTA @${reached[ctaId]}` : " (no enabled header CTA)"}`,
      );
    }
  }

  /* Details drawer on 05, from the keyboard. */
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await page.getByRole("tab", { name: "Context" }).click();
  const opener = page.getByRole("button", { name: /^Details ›$/ }).first();
  await expect(opener).toBeVisible({ timeout: 60_000 });
  await opener.focus();
  await page.keyboard.press("Enter");
  const drawer = page.getByRole("dialog", { name: "Details" });
  await expect(drawer).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => drawer.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(opener).toBeFocused();
  assertions.push("05 Context › Details ›: Enter opens the Details dialog with focus inside; Escape closes it and focus is back on Details ›");

  expect(failures, failures.join("\n")).toEqual([]);
  writeReceipt({
    test_id: "QE-A4B-a11y-headings",
    mapped_requirement_ids: ["A4-QA-03", "F77", "DX-477", "QE-T047", "UXB-T015", "F86", "F90"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actor_roles: ["ADMIN"],
    actors: ["cell-admin"],
    provider_mode: "TEST_ADAPTER",
    assertions: [...assertions, ...(axeFindings.length ? [`axe findings outside the heading rules (listed, not failed): ${axeFindings.join("; ")}`] : [])],
    network: log.entries,
    persistence_assertion_refs: [`the outline read from each of the 7 routes of session ${sessionId} on a fresh load`],
    expected_source_refs: ["the screen names of the shell header (hi-fi 00–06 titles)", "axe-core rules heading-order / page-has-heading-one / empty-heading / landmark-unique (when installed)"],
    limitation: `${axeNote || "axe ran"}; Chromium only; no screen reader driven; color-contrast and region are off as in the unit a11y tests (contrast stays VD-V43-X-1)`,
  });
  await context.close();
});
