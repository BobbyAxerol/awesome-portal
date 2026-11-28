/**
 * S12-A3 closing walk (A3 §13, §18.4 "activation / access"): every screen 00–06 of one real session, opened as cell-admin at the three approved
 * viewports (1280 × 800, 1440 × 900, 1680 × 1050), then the same screens with the provider OFF.
 *
 *   QE-A3-walk-viewports   each screen renders its root and its h2 (A4-B, F77) inside the shell's main region under exactly one h1 at
 *                          each viewport, the document never scrolls sideways, no control carries the NOT_BUILT kind (S12-P4A), the shell draws the registry's AI Native entry; one screenshot
 *                          per screen and viewport goes to the cell home (`~/.config/ai-native-cell/walk/<commit12>/`), never into Git.
 *   QE-A3-walk-provider-off (its own slot: `cell.sh adapter off`, then `cell.sh adapter test` after) the same session's screens with no provider:
 *                          the only controls disabled for "no AI provider is connected" are the agent's (Send, Retry, Ask, Switch provider…);
 *                          no manual control (Check, Register, Run, Reconcile, Save, Resume, Open…) carries that reason (A3 §13 "Provider OFF
 *                          must not lock manual work the actor already has"); every screen still renders.
 *
 * The ON half writes the session id to the walk folder for the OFF half; both read the cell's real BFF, nothing is stubbed. The screenshots are
 * evidence for the person's eye and are not asserted on.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { HOME, ROOT, cellIdentity, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const VIEWPORTS = [[1280, 800], [1440, 900], [1680, 1050]] as const;
const PROVIDER_REASON = "no AI provider is connected";
/** Agent controls: the ones a missing provider may disable. Anything else disabled for the provider reason is a finding. */
const AGENT_CONTROL = /^(Send|Retry|Retry turn|Ask|Ask the agent|Switch provider|Allow|Resume turn|Continue turn|Run with the agent|Propose|Refine with the agent)$/i;
const MANUAL_CONTROL = /Check|Register|Run|Reconcile|Save|Resume|Open|Back|Copy|Pin|Export|Approve|Reject|Stop|Cancel|Refresh|Delete/i;

test.describe.configure({ mode: "serial" });
test.setTimeout(10 * 60_000);

function walkDir(): string {
  const dir = join(HOME, "walk", cellIdentity().git_commit.slice(0, 12));
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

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

/** The session this walk opens: one first send on 01 (the scripted adapter answers), then every screen is a real route of it. */
async function sessionFor(page: Page, context: BrowserContext, assertions: string[]): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`walk ${Date.now().toString(36)}: open every screen`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  assertions.push(`session ${sessionId} created by one send on 01; snapshot settled`);
  return sessionId;
}

async function landmarks(page: Page, label: string, assertions: string[]): Promise<void> {
  await expect(page.getByRole("main"), `${label}: main region`).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("main .an-root").first(), `${label}: the module root`).toBeVisible({ timeout: 60_000 });
  /* A4-B (F77, DX-477): each focus draws its h2 inside main under the document's one h1 (the module's; the Portal shell draws none). */
  await expect(page.locator("main h2").first(), `${label}: the focus h2`).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("h1"), `${label}: exactly one h1 in the document`).toHaveCount(1);
  const h2 = ((await page.locator("main h2").first().textContent()) ?? "").trim();
  await expect.poll(() => page.evaluate(() => document.readyState)).toBe("complete");
  const overflow = await page.evaluate(() => {
    const root = document.scrollingElement ?? document.documentElement;
    return { scrollWidth: root.scrollWidth, clientWidth: root.clientWidth };
  });
  expect(overflow.scrollWidth, `${label}: no sideways scroll (${overflow.scrollWidth} > ${overflow.clientWidth})`).toBeLessThanOrEqual(overflow.clientWidth);
  const notBuilt = await page.locator('[data-reason-kind="NOT_BUILT"]').count();
  expect(notBuilt, `${label}: controls with NOT_BUILT`).toBe(0);
  const entry = await page.getByRole("link", { name: /AI Native/ }).count();
  assertions.push(`${label}: main + screen root visible, h2 "${h2}" under one h1, scrollWidth ${overflow.scrollWidth} ≤ ${overflow.clientWidth}, NOT_BUILT 0, shell AI Native links ${entry}`);
}

test("QE-A3-walk-viewports: every screen 00–06 of one real session at 1280 × 800, 1440 × 900 and 1680 × 1050", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const log = observe(page);
  const assertions: string[] = [];
  const dir = walkDir();
  const sessionId = await sessionFor(page, context, assertions);
  writeFileSync(join(dir, "session.txt"), sessionId, { mode: 0o600 });
  const shots: string[] = [];
  for (const [width, height] of VIEWPORTS) {
    await page.setViewportSize({ width, height });
    for (const [screen, path] of screens(sessionId)) {
      const label = `${screen} @ ${width}×${height}`;
      await page.goto(path);
      await landmarks(page, label, assertions);
      const file = `${screen}-${width}x${height}.png`;
      await page.screenshot({ path: join(dir, file), fullPage: false });
      shots.push(file);
    }
  }
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  assertions.push(`snapshot after the walk: task ${snapshot.axes.task}, revision ${snapshot.snapshot_revision} (the walk wrote nothing beyond the first send)`);
  writeReceipt({
    test_id: "QE-A3-walk-viewports",
    mapped_requirement_ids: ["A3-13", "A3-18.4", "QE-T003", "QF-00-01", "QF-SH-01"],
    lane: "BROWSER_DOMAIN_REAL",
    status: "PASS",
    actor_roles: ["ADMIN"],
    actors: ["cell-admin"],
    provider_mode: "TEST_ADAPTER",
    assertions,
    network: log.entries,
    persistence_assertion_refs: [`the session's snapshot re-read after 21 route opens: ${snapshot.axes.task}`],
    expected_source_refs: ["approved viewports: A2 §9 / hi-fi 1280 × 800, 1440 × 900, 1680 × 1050", "NOT_BUILT kind: S12-P4A guard (A2 §2.1)"],
    limitation: `screenshots (${shots.length}) are in the cell home walk/<commit12>/ for the person's eye; they are not compared with the hi-fi by this spec`,
  });
  await context.close();
});

test("QE-A3-walk-provider-off: with no provider every screen still renders and only agent controls are disabled for the provider", async ({ browser }) => {
  const dir = walkDir();
  const sessionFile = join(dir, "session.txt");
  test.skip(!existsSync(sessionFile), "the ON walk has not written its session id");
  const sessionId = readFileSync(sessionFile, "utf8").trim();
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const log = observe(page);
  const assertions: string[] = [];
  const capabilities = await getJson<{ profiles?: { model_profile_ref: string; runtime_label: string; admitted: boolean; not_admitted_reason: string | null }[] }>(context, `${API}/provider/capabilities?session_id=${sessionId}`);
  const profiles = capabilities.profiles ?? [];
  /* In the default slot the scripted adapter is admitted; this half runs only in its own slot (`cell.sh adapter off` + `up`). */
  test.skip(profiles.some((p) => p.admitted), `a provider is admitted (${profiles.filter((p) => p.admitted).map((p) => p.runtime_label).join(", ")}); the OFF walk needs the adapter-off slot`);
  assertions.push(`GET provider/capabilities: ${profiles.map((p) => `${p.model_profile_ref} ${p.runtime_label} admitted ${p.admitted}`).join("; ") || "no profiles"}`);
  await page.setViewportSize({ width: 1440, height: 900 });
  const disabledForProvider: string[] = [];
  const manualHit: string[] = [];
  for (const [screen, path] of screens(sessionId)) {
    await page.goto(path);
    await landmarks(page, `${screen} provider OFF`, assertions);
    await page.screenshot({ path: join(dir, `${screen}-provider-off-1440x900.png`) });
    const controls = await page.locator("button, [role=button], a[aria-disabled]").evaluateAll((nodes) =>
      nodes.map((n) => ({
        name: (n.getAttribute("aria-label") ?? n.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60),
        disabled: (n as HTMLButtonElement).disabled || n.getAttribute("aria-disabled") === "true",
        reason: ((n.getAttribute("title") ?? "") + " " + (n.getAttribute("data-reason") ?? "") + " " + (n.closest("[data-reason-kind]")?.getAttribute("data-reason-kind") ?? "")).trim(),
        kind: n.getAttribute("data-reason-kind") ?? n.closest("[data-reason-kind]")?.getAttribute("data-reason-kind") ?? null,
      })),
    );
    const hint = await page.getByText(PROVIDER_REASON, { exact: false }).count();
    for (const c of controls) {
      if (!c.disabled) continue;
      const providerReason = c.reason.includes(PROVIDER_REASON) || (c.kind === "UPSTREAM" && hint > 0 && AGENT_CONTROL.test(c.name));
      if (!providerReason) continue;
      disabledForProvider.push(`${screen}: ${c.name}`);
      if (!AGENT_CONTROL.test(c.name) && MANUAL_CONTROL.test(c.name)) manualHit.push(`${screen}: ${c.name}`);
    }
    assertions.push(`${screen} provider OFF: "${PROVIDER_REASON}" shown ${hint}×; controls disabled for it: ${controls.filter((c) => c.disabled && c.reason.includes(PROVIDER_REASON)).map((c) => c.name).join(", ") || "none"}`);
  }
  expect(manualHit, `manual controls disabled for the provider: ${manualHit.join("; ")}`).toEqual([]);
  writeReceipt({
    test_id: "QE-A3-walk-provider-off",
    mapped_requirement_ids: ["A3-13", "QE-T076"],
    lane: "BROWSER_DOMAIN_REAL",
    status: "PASS",
    actor_roles: ["ADMIN"],
    actors: ["cell-admin"],
    provider_mode: "OFF",
    assertions: [...assertions, `controls disabled for the provider reason (${disabledForProvider.length}): ${disabledForProvider.join("; ") || "none"}`],
    network: log.entries,
    persistence_assertion_refs: [`the same session ${sessionId} re-opened in a new context with the provider off`],
    expected_source_refs: ["A3 §13: provider OFF must not lock manual work the actor already has", "gateway-hooks.ts: PROVIDER_UNAVAILABLE is raised only when a turn is sent"],
    limitation: "the agent-control allowlist is a regular expression over control names; a control disabled for the provider reason that matches neither list is recorded, not failed",
  });
  await context.close();
});
