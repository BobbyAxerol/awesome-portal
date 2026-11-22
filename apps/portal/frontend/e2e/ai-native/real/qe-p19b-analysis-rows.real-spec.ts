/**
 * QF-02-15 · Analysis rows Next page (persisted rows, no recompute) and the truncation notice, on the cell (S12-P19). Lane BROWSER_DOMAIN_REAL.
 *
 * The 02 form sends no series, so the two long jobs are created through the API (setup): 8 192 rows with the default budget, and the same job under a small output budget.
 * The person then reads them on the card: Next page draws the page the server holds at that cursor, no POST and no new attempt; the capped job says it was truncated and by how many rows.
 */
import { expect, test, type BrowserContext } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const TERMINAL = new Set(["SUCCEEDED", "PARTIAL", "FAILED", "TIMED_OUT", "CANCELLED"]);
const DEFAULT_BUDGET = { cpu_ms: 30_000, wall_ms: 60_000, memory_bytes: 536_870_912, output_bytes: 16_777_216 };
const ROWS = 8_192;

test.setTimeout(10 * 60_000);

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

type Artifact = { artifact_id: string; state: string; rows_count: number | null; rows_dropped?: number; truncated: boolean; coverage: string; not_persisted_reason: string | null };
type Analysis = { status: string; cursor: string | null; artifacts: Artifact[]; attempts: { terminal_reason: string | null; usage: unknown }[]; usage: unknown };

async function formula(context: BrowserContext, sessionId: string, label: string, outputBytes: number): Promise<string> {
  const series = Array.from({ length: ROWS }, (_, i) => String(((i * 7919) % 1_000) / 10));
  const response = await context.request.post(`${API}/analyses`, { headers: await headers(context),
    data: { session_id: sessionId, idempotency_key: `p19b-rows-${label}-${NONCE}`,
      spec: { question: `QE-P19B ${NONCE} ${label}`, kind: "FORMULA", definition_version: "formula.v1", inputs: { binding_ref: null, cursor_from: null, max_bars: null, series: { a: series }, scalars: { k: "2" } },
        budget: { ...DEFAULT_BUDGET, output_bytes: outputBytes }, seed: 7, cutoff_utc_ms: null, labels_allowed: false, parameters: { expression: "rolling_mean(a, 8) * k - a", output_name: "spread" } } } });
  expect(response.status(), await response.text()).toBe(202);
  return (await response.json()).analysis_id as string;
}

async function settle(context: BrowserContext, analysisId: string): Promise<Analysis> {
  let last = {} as Analysis;
  await expect.poll(async () => { last = await getJson<Analysis>(context, `${API}/analyses/${analysisId}`); return TERMINAL.has(last.status); }, { timeout: 240_000, intervals: [1_500] }).toBe(true);
  return last;
}

test("QE-P19B-analysis-rows: Next page reads the persisted rows at the server's cursor with no recompute; a capped output says it was truncated and how many rows it lost", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P19B ${NONCE}: long rows.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;

  const longId = await formula(context, sessionId, "long", DEFAULT_BUDGET.output_bytes);
  const cappedId = await formula(context, sessionId, "capped", 20_000);
  const long = await settle(context, longId);
  const capped = await settle(context, cappedId);
  expect(long.status).toBe("SUCCEEDED");
  expect(long.cursor).not.toBeNull();
  assertions.push(`setup (API, the 02 form sends no series): ${longId} ${long.status}, ${long.artifacts[0]?.rows_count} rows; ${cappedId} under output_bytes 20000: ${capped.status}, reason ${capped.attempts.at(-1)?.terminal_reason ?? "none"}, artifact ${JSON.stringify(capped.artifacts.map((item) => ({ state: item.state, rows_count: item.rows_count, rows_dropped: item.rows_dropped, truncated: item.truncated, coverage: item.coverage })))}`);

  await page.reload();
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();

  /* Next page, twice: the page the server holds at each cursor. */
  const card = page.locator(`[data-analysis-card='${longId}']`);
  await expect(card).toHaveAttribute("data-analysis-status", "SUCCEEDED", { timeout: 60_000 });
  const actions = card.getByRole("group", { name: `Actions of ${longId}` });
  const nextPage = actions.getByRole("button", { name: "Next page", exact: true });
  await expect(nextPage).toBeEnabled();
  const expected = await getJson(context, `${API}/analyses/${longId}/rows?cursor=${encodeURIComponent(long.cursor!)}`);
  const firstRead = page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname.endsWith(`/analyses/${longId}/rows`));
  await nextPage.click();
  expect((await firstRead).status()).toBe(200);
  const pageOne = card.locator(`[data-rows-page='${expected.offset}']`);
  await expect(pageOne).toContainText(`page · rows from offset ${expected.offset} · ${expected.rows.length} of ${expected.rows_count} · next cursor ${expected.next_cursor}`, { timeout: 30_000 });
  const firstCell = String(Object.values(expected.rows[0] as Record<string, unknown>).at(-1));
  await expect(pageOne.locator("tbody tr").first()).toContainText(firstCell);
  assertions.push(`card › Next page → GET rows at the server's cursor; the page reads "page · rows from offset ${expected.offset} · ${expected.rows.length} of ${expected.rows_count}", first row as the server's page`);

  const second = await getJson(context, `${API}/analyses/${longId}/rows?cursor=${encodeURIComponent(expected.next_cursor)}`);
  const secondRead = page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname.endsWith(`/analyses/${longId}/rows`));
  await nextPage.click();
  expect((await secondRead).status()).toBe(200);
  await expect(card.locator(`[data-rows-page='${second.offset}']`)).toContainText(`page · rows from offset ${second.offset} · ${second.rows.length} of ${second.rows_count}`, { timeout: 30_000 });
  expect(second.offset).toBe(expected.offset + expected.rows.length);

  /* No recompute: no write and no new attempt. */
  const after = await getJson<Analysis>(context, `${API}/analyses/${longId}`);
  expect(after.attempts.length).toBe(long.attempts.length);
  expect(JSON.stringify(after.attempts.at(-1)?.usage)).toBe(JSON.stringify(long.attempts.at(-1)?.usage));
  expect(network.entries.filter((entry) => entry.method !== "GET" && entry.path.includes(longId))).toEqual([]);
  assertions.push(`second Next page → offset ${second.offset}, contiguous; no POST on ${longId}, attempts ${after.attempts.length} as before, usage unchanged: persisted rows, no recompute`);

  /* Truncation notice on the capped job. */
  const cappedCard = page.locator(`[data-analysis-card='${cappedId}']`);
  await expect(cappedCard).toHaveAttribute("data-analysis-status", capped.status, { timeout: 60_000 });
  await expect(cappedCard.locator("[data-attempt-chip='output truncated']")).toBeVisible();
  await cappedCard.getByRole("group", { name: `Actions of ${cappedId}` }).getByRole("button", { name: "Open code", exact: true }).click();
  const expanded = page.getByRole("dialog", { name: "Conversation · expanded" });
  const artifact = capped.artifacts[0]!;
  const notice = expanded.locator(`[data-artifact='${artifact.artifact_id}'] [data-artifact-truncation]`);
  await expect(notice).toHaveText(`truncated · ${artifact.rows_dropped} rows past the output cap not kept`);
  expect((artifact.rows_count ?? 0) + (artifact.rows_dropped ?? 0)).toBe(ROWS);
  await expect(expanded.locator(`[data-artifact='${artifact.artifact_id}'] [data-artifact-head]`)).toContainText("truncated");
  assertions.push(`the capped job: chip "output truncated"; Open code → "${(await notice.textContent())?.trim()}"; ${artifact.rows_count} kept + ${artifact.rows_dropped} dropped = ${ROWS} rows of GET analyses`);
  await page.keyboard.press("Escape");

  await page.reload();
  await expect(page.locator(`[data-analysis-card='${longId}']`)).toHaveAttribute("data-analysis-status", "SUCCEEDED", { timeout: 60_000 });
  await expect(page.locator(`[data-analysis-card='${cappedId}'] [data-attempt-chip='output truncated']`)).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(`[data-analysis-card='${longId}'] [data-rows-page]`)).toHaveCount(0);
  await page.locator(`[data-analysis-card='${longId}']`).getByRole("group", { name: `Actions of ${longId}` }).getByRole("button", { name: "Next page", exact: true }).click();
  await expect(page.locator(`[data-analysis-card='${longId}'] [data-rows-page='${expected.offset}']`)).toBeVisible({ timeout: 30_000 });
  persistence.push(`page.reload(): both cards read the server's status; the chip stays; Next page starts again at the server's cursor, offset ${expected.offset}`);

  writeReceipt({
    test_id: "QE-P19B-analysis-rows",
    mapped_requirement_ids: ["QF-02-15"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: [`GET ${API}/analyses/{id}`, `GET ${API}/analyses/{id}/rows?cursor=`],
    limitation: "the two long jobs are created through the API because the 02 form sends no series",
  });
  await context.close();
});
