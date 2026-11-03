/**
 * The two bar tools through the gateway on the cell (S12-P19, QF-GW-22, QF-GW-26). Lane BROWSER_DOMAIN_REAL. The model is the scripted TEST_ADAPTER; the calls run through the real gateway.
 *
 * A3 U-R5/U-R6 (DX-447): a DATASET context with a pinned revision reads bars, so market.find_episodes answers with an analysis receipt;
 * preview.request reaches the server's pin check (the scripted call pins nothing on a template that declares ranges) and answers typed, no row written.
 * Setup through the API (not under test): the draft and the market context, the pins.
 */

import { expect, test, type BrowserContext } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(10 * 60_000);

type Call = { name: string; outcome: string; failure_code: string | null; card?: { kind: string; row_count?: number } };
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

  const turn = async (text: string, action: string, key: string = action): Promise<Call> => {
    const current = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
    const sent = await context.request.post(`${API}/sessions/${sessionId}/messages`, { headers: await headers(context),
      data: { client_message_id: `p19e-${key}-${NONCE}`, idempotency_key: `p19e-send-${key}-${NONCE}`, text, mode: current.context.mode, context_revision: current.context.revision, action_id: action } });
    expect(sent.status(), await sent.text()).toBe(202);
    const taskId = (await sent.json()).task.task_id as string;
    await settled();
    const events: Event[] = (await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items;
    const calls = events.filter((event) => event.type === "tool.call.completed" && event.task_id === taskId).map((event) => event.payload);
    expect(calls).toHaveLength(1);
    return calls[0]!;
  };

  const episodes = await turn("scenario:bars_tools only=episodes", "analysis.request");
  expect(episodes.name).toBe("market.find_episodes");
  // A3 U-R5 (DX-447): the dataset bars are read as the person, so the scan succeeds with its receipt card.
  expect([episodes.outcome, episodes.failure_code ?? null, episodes.card?.kind]).toEqual(["SUCCEEDED", null, "ANALYSIS_RECEIPT"]);
  assertions.push(`analysis.request, scenario:bars_tools: market.find_episodes ${episodes.outcome}, card ${episodes.card?.kind}`);

  /* preview.request is a BUILD tool: in ASK the mode gate answers before any market check; in BUILD the binding is readable (A3 U-R5), so the
     server's pin check answers: the scripted call pins nothing and the template declares fast/slow/gate ranges (S11-B1). */
  const asked = await turn(`scenario:bars_tools only=preview rev=${made.head.revision_id}`, "authoring.request", "preview-ask");
  expect([asked.name, asked.outcome, asked.failure_code]).toEqual(["preview.request", "DENIED", "BUILD_MODE_REQUIRED"]);
  assertions.push(`ASK, authoring.request, scenario:bars_tools: preview.request ${asked.outcome} ${asked.failure_code}: the mode gate, before any market check`);
  const beforeBuild = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const built = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: beforeBuild.context.revision, mode: "BUILD" } });
  expect(built.status(), await built.text()).toBeLessThan(300);
  const preview = await turn(`scenario:bars_tools only=preview rev=${made.head.revision_id}`, "authoring.request");
  expect(preview.name).toBe("preview.request");
  expect([preview.outcome, preview.failure_code]).toEqual(["FAILED", "AI_NATIVE_PREVIEW_PINS_REQUIRED"]); // A3 U-R5: was PREVIEW_BINDING_REQUIRED on DATASET
  const previews = await getJson(context, `${API}/drafts/${made.draft_id}/previews`);
  expect(previews.items).toEqual([]);
  assertions.push(`BUILD, authoring.request, scenario:bars_tools: preview.request ${preview.outcome} ${preview.failure_code}; GET previews: no row`);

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
    persistence_assertion_refs: ["GET /sessions/{id}/activity", "GET /drafts/{id}/previews", "01 after page.reload()"],
    expected_source_refs: ["GET /sessions/{id}/activity", "GET /drafts/{id}/previews"],
    limitation: "a positive episode scan on a DATASET context; the preview stops at the pin check because the scripted call pins nothing; the sends go through the API, the composer sends each action from its own screen",
  });
  await context.close();
});
