/**
 * QE-J01 · manual QuantBT baseline outside AI Native (A2 §10). The cell's
 * admin starts the built-in Delta RSI baseline from Portal Research New Run,
 * follows native progress to COMPLETED, then reads Evidence Hub and Report;
 * every value the browser shows must be the exact string the API serves.
 * No model, no AI Native call. Lane BROWSER_QUANTBT_REAL.
 *
 * The AI Native flag of the cell is recorded in the receipt; the OFF / ON
 * comparison runs this same spec once per cell configuration.
 *
 * S12-P29H (F57, the refusal half): after the manual path, the OFF pass opens
 * the module itself and reads the sentence its screen draws. That page's read
 * is the only AI Native request of the pass, past the check that the manual
 * path made none. The sidebar half of F57 stays open (B4).
 */
import { expect, test, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const DELTA = { alpha: "delta-rsi-polynomial-alpha", version: "av_delta_rsi_polynomial_alpha_1_0_0" };
const RUN_ID = /\/research\/quantbt\/runs\/(rrun_[0-9a-f]{32})\/progress/;
const AI_NATIVE_FLAG = process.env.AI_NATIVE_CELL_FLAG ?? "ON";
/** `AI_NATIVE_COPY.moduleOff`, the sentence of `AI_NATIVE_NOT_ENABLED`. */
const MODULE_OFF = "AI Native is switched off on this server. Your workspace and access are not the cause; an operator has to turn it on.";

test.setTimeout(30 * 60_000);

async function exactValues(page: Page, selector: string, attribute: string): Promise<{ key: string; exact: string }[]> {
  return page.locator(selector).evaluateAll((nodes, attr) => nodes.map((node) => ({
    key: (node.closest("[data-metric],[data-headline]")?.getAttribute("data-metric") ?? node.closest("[data-headline]")?.getAttribute("data-headline")) ?? "",
    exact: node.getAttribute(attr as string) ?? "",
  })), attribute);
}

test("QE-J01: Delta baseline from Research New Run → COMPLETED → Evidence Hub and Report match the API", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  /* Precondition the product has no screen for: the built-in binding (ADMIN, idempotent). */
  const install = await context.request.post("/api/v1/research/run-producer/p04-delta/install", {
    headers: { Origin: ORIGIN, "x-portal-csrf": await csrf(context) }, data: {},
  });
  expect([200, 201]).toContain(install.status());
  expect((await install.json()).alpha_version_id).toBe(DELTA.version);
  assertions.push(`p04-delta install ${install.status()} → ${DELTA.version}`);

  await page.goto("/research/quantbt/runs/new");
  await expect(page.locator("[data-screen='new-run']")).toBeVisible();
  await page.getByLabel("Alpha", { exact: true }).selectOption(DELTA.alpha);
  await page.getByLabel("Alpha version", { exact: true }).selectOption(DELTA.version);

  await page.locator("[data-step-pill='data']").click();
  await page.getByLabel("Dataset", { exact: true }).selectOption("crypto-binance-1m");
  const symbol = page.getByRole("combobox", { name: "Symbol" });
  await symbol.fill("BTCUSDT");
  await page.getByRole("option", { name: /^BTCUSDT\b/ }).first().click();
  await expect(symbol).toHaveValue("BTCUSDT");
  await page.locator("[data-timeframe-chips]").getByRole("radio", { name: /^1h\b/ }).first().click();

  const suggestions = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/v1/research/runs/window-suggestions", { timeout: 30_000 }).catch(() => null);
  await page.locator("[data-step-pill='windows']").click();
  const suggestion = await suggestions;
  assertions.push(`POST window-suggestions ${suggestion ? suggestion.status() : "not sent"}`);
  if (suggestion && suggestion.status() >= 300) throw new Error(`window-suggestions ${suggestion.status()}: ${(await suggestion.text()).slice(0, 400)}`);
  const edges = page.locator("[data-calendar-edge] input[type=date]");
  await expect(edges.nth(0)).not.toHaveValue("", { timeout: 30_000 });
  await expect(page.locator("[data-linked-window-calendar]")).toContainText("UTC · end exclusive");

  await page.locator("[data-recipe='p04.fixed-qualification.v1']").click();
  await page.locator("[data-step-pill='optimization']").click();
  await expect(page.locator("input[aria-label='Optuna trials']")).toHaveValue("1");
  await page.locator("[data-step-pill='review']").click();

  const preflight = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/research/preflights");
  await page.locator("[data-action='preflight']").click();
  const preflightResponse = await preflight;
  assertions.push(`POST /api/v1/research/preflights ${preflightResponse.status()}`);
  expect(preflightResponse.status()).toBeLessThan(300);
  await expect(page.locator("[data-action='create-run']")).toBeEnabled({ timeout: 30_000 });

  const create = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/research/runs");
  await page.locator("[data-action='create-run']").click();
  const createResponse = await create;
  expect(createResponse.status()).toBeLessThan(300);
  await page.waitForURL(RUN_ID, { timeout: 60_000 });
  const runId = RUN_ID.exec(page.url())![1]!;
  assertions.push(`POST /api/v1/research/runs ${createResponse.status()} → ${runId}; browser moved to Run Progress`);

  await expect(page.locator("[data-screen='run-progress']")).toBeVisible();
  const seen = new Set<string>();
  const deadline = Date.now() + 25 * 60_000;
  for (;;) {
    const pill = await page.locator("[data-status-pill]").first().getAttribute("data-status-pill").catch(() => null);
    if (pill) seen.add(pill);
    if (pill === "FAILED" || pill === "CANCELLED") throw new Error(`run ${runId} ended ${pill}`);
    if (pill === "COMPLETED" && (await page.locator("[data-terminal-materialization]").count()) === 0) break;
    if (Date.now() > deadline) throw new Error(`run ${runId} not COMPLETED in time (seen ${[...seen].join(",")})`);
    await page.waitForTimeout(5_000);
  }
  const progress = await (await context.request.get(`/api/v1/research/runs/${runId}/progress`)).json();
  expect(progress.run.alpha.alpha_version_id).toBe(DELTA.version);
  expect(progress.run.execution_profile_id).toBe("p04.fixed-qualification.v1");
  assertions.push(`Run Progress pill sequence ${[...seen].join(" → ")}; API profile ${progress.run.execution_profile_id}, binding ${progress.run.alpha.alpha_version_id}`);

  /* Evidence Hub: every tile's exact server string is in the evidence read the page made. */
  const evidenceRead = page.waitForResponse((r) => new URL(r.url()).pathname === `/api/v1/quantbt/runs/${runId}/evidence`);
  await page.goto(`/research/quantbt/runs/${runId}/evidence`);
  const evidenceText = await (await evidenceRead).text();
  await expect(page.locator("[data-screen='evidence-flow']")).toBeVisible();
  await expect(page.locator("[data-metric-value]").first()).toBeVisible({ timeout: 60_000 });
  const tiles = await exactValues(page, "[data-metric-value][data-exact]", "data-exact");
  expect(tiles.length).toBeGreaterThan(0);
  for (const tile of tiles) expect(evidenceText, `tile ${tile.key}`).toContain(JSON.stringify(tile.exact).slice(1, -1));
  const scopes = await page.locator("[data-metric-scope]").allTextContents();
  expect(scopes.some((text) => /percent|currency|count/.test(text))).toBe(true);
  assertions.push(`Evidence Hub: ${tiles.length} tiles, each exact value found in GET /evidence (${tiles.map((t) => t.key).join(", ")}); unit words present`);

  /* Report headline: the same rule on the report read. */
  const reportRead = page.waitForResponse((r) => new URL(r.url()).pathname === `/api/v1/quantbt/runs/${runId}/report`);
  await page.goto(`/research/quantbt/runs/${runId}/report`);
  const reportText = await (await reportRead).text();
  await expect(page.locator("[data-screen='run-report']")).toBeVisible();
  const headline = await exactValues(page, "[data-headline] [data-headline-value]", "data-headline-value");
  for (const cell of headline.filter((c) => c.exact.length > 0)) expect(reportText, `headline ${cell.key}`).toContain(cell.exact);
  const withheld = await page.locator("[data-headline-withheld] [data-reason-code]").count();
  assertions.push(`Report headline: ${headline.filter((c) => c.exact).length} values match GET /report; ${withheld} withheld with a reason code`);
  expect(await page.locator("[data-headline] [data-headline-value]").evaluateAll((nodes) => nodes.filter((n) => /^(0|-|N\/A)$/.test((n.textContent ?? "").trim()) && !n.getAttribute("data-headline-value")).length)).toBe(0);

  /* The cell configuration this pass ran under, read from the server (not the page): ON answers the module, OFF is the flag-off 404. */
  const moduleStatus = (await context.request.get("/api/v1/quantbt/ai-native/sessions")).status();
  expect(moduleStatus).toBe(AI_NATIVE_FLAG === "OFF" ? 404 : 200);
  assertions.push(`AI Native flag ${AI_NATIVE_FLAG}: GET /api/v1/quantbt/ai-native/sessions ${moduleStatus} (context request, outside the page)`);

  /* A3-G (B1, B4, U-R7; DX-453): the shell and the Research screens read AI Native availability to draw their links back,
     a GET that writes nothing. Any other AI Native request, or any write, still breaks the manual path. */
  const aiNativeCalls = network.entries.filter((entry) => entry.path.startsWith("/api/v1/quantbt/ai-native/"));
  const availabilityReads = aiNativeCalls.filter((entry) => entry.method === "GET" && entry.path === "/api/v1/quantbt/ai-native/availability");
  expect(aiNativeCalls.filter((entry) => !availabilityReads.includes(entry))).toEqual([]);
  assertions.push(`no AI Native request was made on the manual path except ${availabilityReads.length} GET availability read(s) for the links back (A3-G)`);

  if (AI_NATIVE_FLAG === "OFF") {
    const probe = page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname === "/api/v1/quantbt/ai-native/sessions", { timeout: 60_000 });
    await page.goto(ROOT);
    const refused = await probe;
    const refusedBody = (await refused.json()) as { error?: { code?: string } };
    expect([refused.status(), refusedBody.error?.code]).toEqual([404, "AI_NATIVE_NOT_ENABLED"]);
    const sentence = page.locator(".an-root [data-research-notice] [data-notice-sentence]");
    await expect(sentence).toContainText(MODULE_OFF, { timeout: 60_000 });
    await expect(sentence).toHaveAttribute("title", /^AI_NATIVE_NOT_ENABLED · /);
    await expect(page.locator("main")).not.toContainText("your current workspace");
    await expect(page.getByRole("textbox", { name: "Message" })).toHaveCount(0);
    assertions.push(`module opened with the flag off (${ROOT}): the page's GET sessions answers 404 AI_NATIVE_NOT_ENABLED, the screen reads "${MODULE_OFF}", no workspace blamed, no composer`);
  }

  writeReceipt({
    test_id: `QE-J01-manual-delta-ai-native-${AI_NATIVE_FLAG}`,
    actors: ["cell-admin"],
    persistence_assertion_refs: ["Run Progress re-read by GET /research/runs/{id}/progress until COMPLETED", "Evidence Hub and Report opened by URL after completion read the persisted run (GET /quantbt/runs/{id}/evidence, /report)"],
    expected_source_refs: ["GET /quantbt/runs/{id}/evidence (each Hub tile's exact value)", "GET /quantbt/runs/{id}/report (headline values)", "GET /research/runs/{id}/progress (profile and alpha binding)",
      ...(AI_NATIVE_FLAG === "OFF" ? ["the page's own GET /api/v1/quantbt/ai-native/sessions (404 AI_NATIVE_NOT_ENABLED)"] : [])], mapped_requirement_ids: ["QE-J01", "QE-T001", "QE-T002", ...(AI_NATIVE_FLAG === "OFF" ? ["F57"] : [])],
    lane: "BROWSER_QUANTBT_REAL", status: "PASS", actor_roles: ["ADMIN"], provider_mode: "OFF",
    assertions, network: network.entries, canonical_run_refs: [runId],
  });
  await context.close();
});
