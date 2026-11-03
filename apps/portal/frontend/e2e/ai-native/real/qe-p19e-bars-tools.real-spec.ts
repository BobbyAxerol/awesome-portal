/**
 * The two bar tools through the gateway on the cell (S12-P19, QF-GW-22, QF-GW-26). Lane BROWSER_DOMAIN_REAL. The model is the scripted TEST_ADAPTER; the calls run through the real gateway.
 *
 * A3 U-R5/U-R6 (DX-447): a DATASET context with a pinned revision reads bars, so market.find_episodes answers with an analysis receipt.
 * A3-W3B (QF-GW-22): every episode the scan found is a bar of the person's own GET bars of the binding, its feature value is that bar's
 * |close - open| / (high - low), and the matched count is the count of the person's bars over the threshold.
 * A3-W3B (QF-GW-26): the scripted model reads the revision with draft.read and sends the pins its ALPHA_CONTRACT declares; in BUILD
 * preview.request SUCCEEDS, its card is the PREVIEW_RECEIPT of the PREVIEW_CANDIDATE call and GET previews holds that one row with those pins.
 * Setup through the API (not under test): the draft and the market context, the pins.
 */

import { expect, test, type BrowserContext } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(10 * 60_000);

type Call = { name: string; outcome: string; failure_code: string | null; card?: { kind: string; row_count?: number; analysis_id?: string; preview_id?: string; status?: string; draft_id?: string; mode?: string } };
type Bar = { t_open_utc_ms: number; open: string; high: string; low: string; close: string };
type Event = { type: string; task_id: string | null; payload: Call };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

test("QE-P19E-bars-tools: market.find_episodes and preview.request run through the gateway on a DATASET context with readable bars (A3 U-R5)", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P19E ${NONCE}: bars.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const settled = () => expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 120_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  await settled();

  /* Setup (API, not under test). */
  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p19e-draft-${NONCE}` } })).json();
  const start = Date.UTC(2026, 6, 1);
  const resolved = await context.request.post(`${API}/market-context/resolve`, { headers: h,
    data: { source_kind: "DATASET", dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h", range: { start_inclusive_utc_ms: start, end_exclusive_utc_ms: start + 7 * 86_400_000 }, idempotency_key: `p19e-mkt-${NONCE}` } });
  expect(resolved.status(), await resolved.text()).toBeLessThan(300);
  const binding = (((body) => body.binding ?? body)(await resolved.json()) as { binding_ref: string }).binding_ref;
  const snap = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: h,
    data: { expected_revision: snap.context.revision, pin: [{ ref_kind: "DRAFT", ref: made.draft_id }, { ref_kind: "MARKET", ref: binding }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): session ${sessionId}, draft ${made.draft_id} head ${made.head.revision_id}, DATASET context ${binding}, both pinned`);

  const turn = async (text: string, action: string, key: string = action): Promise<Call[]> => {
    const current = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
    const sent = await context.request.post(`${API}/sessions/${sessionId}/messages`, { headers: await headers(context),
      data: { client_message_id: `p19e-${key}-${NONCE}`, idempotency_key: `p19e-send-${key}-${NONCE}`, text, mode: current.context.mode, context_revision: current.context.revision, action_id: action } });
    expect(sent.status(), await sent.text()).toBe(202);
    const taskId = (await sent.json()).task.task_id as string;
    await settled();
    const events: Event[] = (await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items;
    return events.filter((event) => event.type === "tool.call.completed" && event.task_id === taskId).map((event) => event.payload);
  };

  const [episodes, ...extra] = await turn("scenario:bars_tools only=episodes", "analysis.request");
  expect(extra).toEqual([]);
  expect(episodes!.name).toBe("market.find_episodes");
  // A3 U-R5 (DX-447): the dataset bars are read as the person, so the scan succeeds with its receipt card.
  expect([episodes!.outcome, episodes!.failure_code ?? null, episodes!.card?.kind]).toEqual(["SUCCEEDED", null, "ANALYSIS_RECEIPT"]);
  assertions.push(`analysis.request, scenario:bars_tools: market.find_episodes ${episodes!.outcome}, card ${episodes!.card?.kind}`);
  /* A3-W3B (QF-GW-22): the scan's source is the person's own bars of the binding (every page of GET bars). */
  const personBars: Bar[] = [];
  for (let cursor: string | null = null, pages = 0; pages === 0 || (cursor !== null && pages < 16); pages += 1) {
    const page: { bars: Bar[]; next_cursor: string | null } = await getJson(context, `${API}/market-context/${binding}/bars?limit=512${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    personBars.push(...page.bars);
    cursor = page.next_cursor;
  }
  expect(personBars.length, "the person's GET bars holds bars").toBeGreaterThan(0);
  const ratioOf = (bar: Bar) => { const range = Number(bar.high) - Number(bar.low); return range === 0 ? null : Math.abs(Number(bar.close) - Number(bar.open)) / range; };
  const scan = await getJson(context, `${API}/analyses/${episodes!.card!.analysis_id}`);
  const set = scan.episode_set as { events: { t_utc_ms: number; feature_value: string }[]; counts: { candidate: number; matched: number; overlap_dropped: number };
    scanned_range: { start_inclusive_utc_ms: number; end_exclusive_utc_ms: number; bars_scanned: number } };
  const byTime = new Map(personBars.map((bar) => [bar.t_open_utc_ms, bar]));
  for (const event of set.events) {
    const bar = byTime.get(event.t_utc_ms);
    expect(bar, `episode at ${event.t_utc_ms} is a bar of the person's GET bars`).toBeDefined();
    expect(Math.abs(Number(event.feature_value) - ratioOf(bar!)!), `feature value at ${event.t_utc_ms}`).toBeLessThan(1e-9);
    expect(Number(event.feature_value)).toBeGreaterThan(0.8);
  }
  const scanned = personBars.filter((bar) => bar.t_open_utc_ms >= set.scanned_range.start_inclusive_utc_ms && bar.t_open_utc_ms < set.scanned_range.end_exclusive_utc_ms);
  expect(scanned.length, "the scan read the person's bars of its range").toBe(set.scanned_range.bars_scanned);
  const over = scanned.filter((bar) => (ratioOf(bar) ?? 0) > 0.8).length;
  expect(set.counts.matched, "matched = the person's bars over the threshold").toBe(over);
  expect(set.events.length).toBe(set.counts.matched - set.counts.overlap_dropped);
  assertions.push(`market.find_episodes source: ${set.events.length} episodes (matched ${set.counts.matched} of ${set.counts.candidate}); each is a bar of the person's ${personBars.length} GET bars with body_ratio = |c-o|/(h-l) > 0.8 as computed here; ${over} of the person's ${scanned.length} bars of the scanned range are over the threshold`);

  /* preview.request is a BUILD tool: in ASK the mode gate answers before any market check; in BUILD the binding is readable (A3 U-R5), so the
     server's pin check answers: the scripted call pins nothing and the template declares fast/slow/gate ranges (S11-B1). */
  const askedCalls = await turn(`scenario:bars_tools only=preview rev=${made.head.revision_id}`, "authoring.request", "preview-ask");
  expect(askedCalls.map((call) => call.name)).toEqual(["draft.read", "preview.request"]);
  const asked = askedCalls[1]!;
  expect([asked.name, asked.outcome, asked.failure_code]).toEqual(["preview.request", "DENIED", "BUILD_MODE_REQUIRED"]);
  assertions.push(`ASK, authoring.request, scenario:bars_tools: preview.request ${asked.outcome} ${asked.failure_code}: the mode gate, before any market check`);
  const beforeBuild = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const built = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: beforeBuild.context.revision, mode: "BUILD" } });
  expect(built.status(), await built.text()).toBeLessThan(300);
  const built2 = await turn(`scenario:bars_tools only=preview rev=${made.head.revision_id}`, "authoring.request");
  expect(built2.map((call) => [call.name, call.outcome, call.failure_code ?? null])).toEqual([["draft.read", "SUCCEEDED", null], ["preview.request", "SUCCEEDED", null]]);
  const preview = built2[1]!;
  // A3-W3B (QF-GW-26): the call carries the declared pins (draft.read handed the bytes), so the preview is queued and run: the PREVIEW_CANDIDATE effect's receipt card.
  expect(preview.card).toMatchObject({ kind: "PREVIEW_RECEIPT", draft_id: made.draft_id, mode: "TARGET" });
  const previews = await getJson(context, `${API}/drafts/${made.draft_id}/previews`);
  expect((previews.items as { preview_id: string }[]).map((item) => item.preview_id)).toEqual([preview.card!.preview_id]);
  const row = await getJson(context, `${API}/previews/${preview.card!.preview_id}`);
  expect(row.spec.pins).toEqual({ fast: 5, slow: 24, gate: { decimal: "0.002" }, notional: 1000 });
  // The tool waits a bounded time; a card still QUEUED / RUNNING then is not a disagreement, a terminal one must match.
  if (preview.card!.status !== "QUEUED" && preview.card!.status !== "RUNNING") expect(row.status).toBe(preview.card!.status);
  assertions.push(`BUILD, authoring.request, scenario:bars_tools: draft.read then preview.request SUCCEEDED, card ${preview.card!.kind} ${preview.card!.preview_id} ${preview.card!.status}; GET previews: that one row; GET previews/{id} pins ${JSON.stringify(row.spec.pins)} (the template's declared ranges at their low end, notional fixed 1000), status ${row.status}`);

  await page.reload();
  await expect(page.locator("[data-turn][data-role='AGENT']").filter({ hasText: "The bars decide this." })).toHaveCount(3, { timeout: 60_000 });
  assertions.push("after page.reload(): the three closing lines come back from the server");

  writeReceipt({
    test_id: "QE-P19E-bars-tools",
    mapped_requirement_ids: ["QF-GW-22", "QF-GW-26"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries,
    persistence_assertion_refs: ["GET /sessions/{id}/activity", "GET /drafts/{id}/previews", "GET /previews/{id}", "GET /analyses/{id} episode_set", "01 after page.reload()"],
    expected_source_refs: ["GET /market-context/{ref}/bars (the person's bars, every page)", "body_ratio = |close - open| / (high - low) computed in this spec", "GET /drafts/{id}/previews", "GET /previews/{id}", "the template's ALPHA_CONTRACT parameter_space"],
    limitation: "the sends go through the API, the composer sends each action from its own screen; the pins are the scripted model's choice (each declared range at its low end), not a model's judgement",
  });
  await context.close();
});
