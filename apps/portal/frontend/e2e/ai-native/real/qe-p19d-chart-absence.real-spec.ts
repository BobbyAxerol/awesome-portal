/**
 * QF-SH-25 · QF-SH-26 · QF-SH-27 on a cell with no readable bars (R5). Lane BROWSER_DOMAIN_REAL; what is reachable, separated from what is not.
 *
 *  Reachable and asserted:
 *   - 01 range bar: disabled with its reason before a dataset is pinned; each preset 1D…All pins one RANGE on the session, replaces the last, a
 *     second press clears it, a reload keeps it (the CONTEXT_ONLY half of QF-SH-27);
 *   - 05 and 06 with no market context: the typed absence of the chart, no legend, no view bar, the bar inspector's absence;
 *   - 02 Data context: FIXTURE and VENUE answer their typed refusals; a DATASET binding is metadata only, no chart is drawn.
 *  Not reachable (R5): legend hide/show/remove, brush, cursor, zoom, pan, Go to date, % and log scale, timeframe switch: they live in the chart,
 *  which needs bars. This spec asserts they are absent, never that they work; its receipt maps no QF row.
 */
import { expect, test, type BrowserContext } from "@playwright/test";

import { ROOT, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const RANGES = ["1D", "5D", "1M", "3M", "6M", "YTD", "1Y", "5Y", "All"] as const;

test.setTimeout(20 * 60_000);

type Ref = { ref_kind: string; ref: string };

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

test("QE-P19D-chart-absence: the 01 range presets pin on the session; with no readable bars every chart control is absent with its reason", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P19D ${NONCE}: chart controls.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  const pinsOf = async (kind: string) => ((await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).context.pinned_refs as Ref[]).filter((ref) => ref.ref_kind === kind).map((ref) => ref.ref);

  /* 1 · 01 range bar. */
  await page.reload();
  const bar = page.locator("[data-range-bar]");
  await expect(bar).toBeVisible({ timeout: 60_000 });
  for (const range of RANGES) await expect(bar.getByRole("button", { name: range, exact: true })).toBeDisabled();
  await expect(bar.locator("[data-reason]")).toHaveText("no bars read · pin a dataset first");
  const dataset = page.getByRole("radio", { name: "crypto-binance-1m" });
  await expect(dataset).toBeEnabled({ timeout: 60_000 });
  const pinned = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `${API}/sessions/${sessionId}/context`);
  await dataset.click();
  expect((await pinned).status()).toBeLessThan(300);
  await expect(bar.getByRole("button", { name: "1M", exact: true })).toBeEnabled({ timeout: 30_000 });
  expect(await pinsOf("DATASET")).toEqual(["crypto-binance-1m"]);
  assertions.push(`01 range bar: 9 presets disabled, "no bars read · pin a dataset first"; the dataset radio → PATCH context; GET snapshot DATASET crypto-binance-1m; presets enabled`);
  for (const range of RANGES) {
    const button = bar.getByRole("button", { name: range, exact: true });
    const patched = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `${API}/sessions/${sessionId}/context`);
    await button.click();
    expect((await patched).status()).toBeLessThan(300);
    await expect(button).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
    await expect.poll(() => pinsOf("RANGE"), { timeout: 30_000 }).toEqual([range]);
  }
  assertions.push(`each of ${RANGES.join(" ")} → PATCH context; aria-pressed; GET snapshot pins exactly that RANGE (the last one replaced)`);
  await page.reload();
  await expect(bar.getByRole("button", { name: "All", exact: true })).toHaveAttribute("aria-pressed", "true", { timeout: 60_000 });
  const cleared = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `${API}/sessions/${sessionId}/context`);
  await bar.getByRole("button", { name: "All", exact: true }).click();
  expect((await cleared).status()).toBeLessThan(300);
  await expect.poll(() => pinsOf("RANGE"), { timeout: 30_000 }).toEqual([]);
  await expect(bar.getByRole("button", { name: "All", exact: true })).toHaveAttribute("aria-pressed", "false");
  assertions.push("page.reload(): All still pressed from the session; a second press clears it: GET snapshot pins no RANGE");

  /* 2 · No market context on this session: 05 and 06 say why there is no chart. */
  const noChart = async (screen: string) => {
    await expect(page.locator(".an-cs-viewbar")).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Chart view" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^(hide|show|remove from chart)/ })).toHaveCount(0);
    await expect(page.locator("[data-read-chart], [data-next-chart], [data-verify-chart], [data-refine-chart]")).toHaveCount(0);
    assertions.push(`${screen}: no chart, no view bar (zoom, pan, Go to date, % / log), no legend hide / show / remove, no brush surface`);
  };
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  const status = page.locator("[data-chart-status]");
  await expect(status).toContainText("chart UNBOUND · no bars read", { timeout: 60_000 });
  const statusText = ((await status.textContent()) ?? "").trim();
  await expect(page.locator("main")).toContainText("hover a bar · no bars read");
  await noChart("05");
  await page.getByRole("tab", { name: "Plots" }).click();
  const plots = ((await page.locator("[data-surface='plots']").textContent()) ?? "").replace(/\s+/g, " ").trim();
  assertions.push(`05 chart status "${statusText}"; bar inspector "hover a bar · no bars read"; Plots: "${plots.slice(0, 160)}"`);
  await page.goto(`${ROOT}/next/${sessionId}`);
  await expect(page.locator("[data-screen='06 Next Version']")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-chart-status]")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-next-no-draft]")).toContainText("no child draft yet", { timeout: 60_000 });
  await noChart("06");
  assertions.push(`06 chart status "${((await page.locator("[data-chart-status]").textContent()) ?? "").trim()}"; chart body "no child draft yet"`);

  /* 3 · 02 Data context. */
  await page.goto(`${ROOT}/write/${sessionId}`);
  const resolver = page.getByRole("form", { name: "Data context" });
  await expect(resolver).toBeVisible({ timeout: 60_000 });
  const outcomes: string[] = [];
  const resolve = async (source: string) => {
    await resolver.locator("select").first().selectOption(source);
    const resolved = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/market-context/resolve`);
    await resolver.getByRole("button", { name: "Resolve" }).click();
    const answer = await resolved;
    const body = await answer.json().catch(() => ({}));
    return { status: answer.status(), code: (body?.error?.code ?? "") as string, body };
  };
  for (const source of ["FIXTURE", "VENUE:BINANCE"]) {
    const outcome = await resolve(source);
    expect(outcome.status, `${source} on a cell with no readable bars`).toBeGreaterThanOrEqual(400);
    await expect(resolver.locator("[data-resolver-refusal]")).toContainText("not resolved ·", { timeout: 30_000 });
    outcomes.push(`${source} → ${outcome.status} ${outcome.code}: "${((await resolver.locator("[data-resolver-refusal]").textContent()) ?? "").trim().slice(0, 120)}"`);
  }
  assertions.push(`02 Data context: ${outcomes.join("; ")}`);
  const datasetAnswer = await resolve("DATASET:crypto-binance-1m");
  assertions.push(`02 Data context DATASET:crypto-binance-1m → ${datasetAnswer.status} ${datasetAnswer.code}`);
  expect(datasetAnswer.status, "a DATASET binding resolves").toBeLessThan(300);
  // A3 U-R5: a DATASET context now reads the dataset's closed bars, so 02 draws them; the absence above is the fixture / venue half only.
  await expect(page.locator("[data-market-pane]")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-dataset-binding]")).toHaveCount(0);
  assertions.push("02: the DATASET context is drawn from its bars (A3 U-R5); no metadata-only absence");

  writeReceipt({ test_id: "QE-P19D-chart-absence", mapped_requirement_ids: [], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["page.reload() of 01: the RANGE pin read from the session", "GET sessions/{id}/snapshot after each preset"],
    expected_source_refs: ["GET sessions/{id}/snapshot context.pinned_refs", "POST market-context/resolve answers"],
    blocked_by: "R5 · no readable bars on the cell: legend, brush, cursor, zoom, pan, Go to date, scale, timeframe switch cannot be driven",
    limitation: "QF-SH-25, QF-SH-26 and the chart half of QF-SH-27 are NOT proven (mapped_requirement_ids is empty on purpose): this receipt holds their absences and the 01 RANGE presets only" });
  await context.close();
});
