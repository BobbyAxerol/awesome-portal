/**
 * A3 U-R6 (BR-51, F7-02): a helper layer computed by the preview worker through the restricted loader, with values, on the cell.
 * Lane BROWSER_DOMAIN_REAL. No model call.
 *
 * Needs the bounded DATASET bar read (A3-A, U-R5) integrated with the preview (B as-built §5: `readPreviewWindow` reads DATASET bars as the
 * preview's actor) and a rebuilt cell; until then the preview create answers 422 PREVIEW_BINDING_REQUIRED and this spec fails at that step.
 *
 * The person's draft (the shipped template, whose `generate_signals` calls `Indicators.sma(known, fast)` with `known = close[:-1]` and
 * `fast = int(parameters["fast"])`) saves a plot binding with a HELPER layer bound to exactly that call. A preview of that revision on a
 * DATASET context runs: the read model carries a HELPER series `sma_fast` READY, and every VALUE bar equals the mean of the `fast` closes before
 * that bar, recomputed here from the person's own bar page (`GET market-context/{ref}/bars`), never from the worker; the target series is
 * still there. 02 draws the helper as its own legend row. A styling-only change of the layer (stroke, label) reuses the succeeded preview
 * (no new worker job: styling is not an economic trial). The same helper bound to `close` (the current bar included) is another call: its
 * preview FAILS typed PREVIEW_HELPER_CALL_SITE_MISMATCH and draws no helper value. After a reload the series come back from the server.
 *
 * Fault half (lane F): `tests/ai_native/preview_worker/test_ai_native_preview_helpers.py` (parity, lookalike slice, cast, undeclared, arity,
 * unpinned, raising helper, pan / zoom parity, loader namespace), `ai-native-authoring.spec.ts` "A3 U-R6" (binding, job, read model,
 * staleness), FE `a3bHelperLayer.test.ts`.
 *
 * W3A (QF-02-25): the first binding is the person's, through 02 Plots › `Plot helper` (helper `Indicators.sma`, arguments `close[:-1]`
 * and `int(fast)` picked from the revision contract's inputs, layer `sma_fast`, pane 1): one POST drafts/{id}/revisions from that form,
 * and the server's revision read back holds exactly the HELPER layer the API setup used to write. The styling-only save and the
 * lookalike stay API setup (they test reuse and the worker's refusal, not the control). FE unit `w3aPlotHelper.test.tsx`.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const DATASET = "crypto-binance-1m";
const H = 3_600_000;
const START = Date.UTC(2026, 4, 1);
const END = START + 30 * 24 * H;
const PINS = { fast: 12, slow: 48, gate: { decimal: "0.004" }, notional: 1000 };
const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");

const KNOWN = { kind: "HISTORY", column: "close", start: null, stop: -1 };
const FAST = { kind: "PIN", name: "fast", cast: "int" };
const helper = (patch: Record<string, unknown> = {}) => ({ layer_id: "sma_fast", kind: "HELPER", call_site: "Indicators.sma", output_field: "return", pane: 1, unit: "source",
  timestamp_rule: "BAR_CLOSE", alignment: "SAME_BAR", helper_args: [KNOWN, FAST], presentation: { stroke: "dashed", label: "sma(close[:-1], fast)" }, ...patch });

test.setTimeout(20 * 60_000);

type Point = { t_open_utc_ms: number; index: number; value: string | null; state: "VALUE" | "WARMUP" };
type Series = { role: string; layer_id?: string; state: string; points_page: { points: Point[]; next_cursor: string | null } };
type Preview = { preview_id: string; status: string; reused_from_preview_id: string | null; series: Series[]; failure: { code: string } | null };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });
const key = (label: string) => `qe-a3b-${label}-${NONCE}`.slice(0, 64);

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
async function postJson<T = any>(context: BrowserContext, path: string, data: unknown, ok = 300): Promise<{ status: number; body: T }> {
  const response = await context.request.post(path, { headers: await headers(context), data });
  const body = await response.json().catch(() => ({}));
  expect(response.status(), `POST ${path}: ${JSON.stringify(body).slice(0, 300)}`).toBeLessThan(ok);
  return { status: response.status(), body: body as T };
}

async function openSession(page: Page): Promise<string> {
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-A3B ${NONCE}: a helper layer.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  return /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
}

test("QE-A3B-helper-preview: a bound helper layer is computed by the preview worker with the values of the exact call; styling reuses; a lookalike slice is refused typed", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  /* Setup through the API (not under test): the session, the template draft, the DATASET context. */
  const sessionId = await openSession(page);
  const { body: draft } = await postJson(context, `${API}/drafts`, { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: key("draft") });
  const text = (await getJson(context, `${API}/drafts/${draft.draft_id}/revisions/${draft.head.revision_id}`)).source_text as string;
  expect(text).toContain("Indicators.sma(known, fast)");
  expect(text).toBe(TEMPLATE);
  const { body: resolved } = await postJson(context, `${API}/market-context/resolve`, { source_kind: "DATASET", dataset_id: DATASET, symbol: "BTCUSDT", timeframe: "1h",
    range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END }, idempotency_key: key("ctx") });
  const bindingRef = (resolved.binding_ref ?? resolved.binding?.binding_ref) as string;
  /* Closing 3 rerun: 02 draws the chart and its legend only for the session's MARKET pin (Layers read `Market none · data UNBOUND` without it);
     the previews below name the binding themselves, the drawn layer does not. */
  const snap0 = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const marketPinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snap0.context.revision, pin: [{ ref_kind: "MARKET", ref: bindingRef }] } });
  expect(marketPinned.status(), await marketPinned.text()).toBeLessThan(300);
  assertions.push(`setup (API, not under test): session ${sessionId}, template draft ${draft.draft_id}, DATASET context ${bindingRef} (${DATASET} BTCUSDT 1h) pinned as MARKET`);

  /* W3A (QF-02-25): the person's binding, through 02 Plots › Plot helper: a HELPER layer bound to the entrypoint's own call. */
  await page.goto(`${ROOT}/write/${sessionId}`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("tab", { name: "Plots" }).click();
  await page.getByRole("button", { name: "Plot helper" }).click();
  const form = page.locator("[data-plot-helper]");
  await expect(form).toBeVisible();
  await form.getByRole("textbox", { name: "Helper" }).fill("Indicators.sma");
  await expect(form.getByRole("button", { name: "Add argument" })).toBeEnabled({ timeout: 60_000 }); // the revision contract read
  await form.getByRole("button", { name: "Add argument" }).click();
  await form.getByRole("combobox", { name: "Argument 1" }).selectOption({ label: "close[:-1]" });
  await form.getByRole("button", { name: "Add argument" }).click();
  await form.getByRole("combobox", { name: "Argument 2" }).selectOption({ label: "int(fast)" });
  await form.getByRole("combobox", { name: "Pane" }).selectOption("1");
  await form.getByRole("textbox", { name: "Layer id" }).fill("sma_fast");
  await form.getByRole("textbox", { name: "Label" }).fill("sma(close[:-1], fast)");
  const bound = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/drafts/${draft.draft_id}/revisions`);
  await form.getByRole("button", { name: "Save helper layer" }).click();
  const boundResponse = await bound;
  expect(boundResponse.status(), await boundResponse.text()).toBeLessThan(300);
  const sent = boundResponse.request().postDataJSON() as { expected_head_revision_id: string; source_text: string };
  expect([sent.expected_head_revision_id, sent.source_text === text]).toEqual([draft.head.revision_id, true]);
  const revision = ((await boundResponse.json()) as { revision: { revision_id: string } }).revision.revision_id;
  await expect(form.locator("[data-plot-helper-note]")).toContainText(`${revision} saved`, { timeout: 30_000 });
  const head = await getJson(context, `${API}/drafts/${draft.draft_id}/revisions/${revision}`);
  expect(head.source_text, "the bytes are unchanged").toBe(text);
  /* W3A (DX-466, `bindingWithHelper`): the helper is added to the head's own binding, every layer kept as the head has it; the FE's
     DEFAULT_TARGET (pane 2, solid) is used only when the head has no binding. This draft came from the template with the server's
     default target (pane 1, series-1), so that is the target the saved binding keeps (closing 3). */
  const before = await getJson(context, `${API}/drafts/${draft.draft_id}/revisions/${draft.head.revision_id}`);
  expect(head.plot_binding).toEqual({ schema_version: "ai_native.plot_binding.v1", layers: [...before.plot_binding.layers, helper()] });
  /* The bindings posted below keep the head's own target layer: `bindingDigest` strips presentation only (DX-117), so a target on another pane
     would be a new computation, not a restyle (closing 3 rerun: pane 2 against the head's pane 1 ended the reuse). */
  const withHeadTarget = (layer: Record<string, unknown>) => ({ schema_version: "ai_native.plot_binding.v1", layers: [...before.plot_binding.layers.filter((item: { kind: string }) => item.kind === "TARGET_PREVIEW"), layer] });
  assertions.push(`02 Plots › Plot helper (helper Indicators.sma, arguments close[:-1] · int(fast) from the revision contract, layer sma_fast, pane 1) → one POST drafts/${draft.draft_id}/revisions ${boundResponse.status()} on head ${draft.head.revision_id} with the same bytes; GET revisions/${revision} holds exactly [target, HELPER sma_fast Indicators.sma(close[:-1], int(fast))]`);
  const window = { cursor_from: `t:${START + 72 * H}`, max_bars: 240, lead_in_bars: 72 };
  const request = (revisionId: string, label: string) => ({ draft_id: draft.draft_id, session_id: sessionId, target: { kind: "WORKSPACE_REVISION", revision_id: revisionId },
    mode: "TARGET", pins: PINS, binding_ref: bindingRef, window, idempotency_key: key(label) });
  const done = async (previewId: string) => {
    let last: Preview | null = null;
    await expect.poll(async () => (last = await getJson<Preview>(context, `${API}/previews/${previewId}`)).status, { timeout: 10 * 60_000, intervals: [2_000] })
      .toMatch(/^(SUCCEEDED|PARTIAL|FAILED|TIMED_OUT|CANCELLED)$/);
    return last! as Preview;
  };
  /* Closing 2026-11-03: POST previews answers the preview itself (authoring.controller.ts `sendWrite(reply, …, preview)`), not `{ preview }`. */
  const first = await postJson<Preview>(context, `${API}/previews`, request(revision, "pv1"));
  const preview = await done(first.body.preview_id);
  expect(preview.status, JSON.stringify(preview.failure)).toBe("SUCCEEDED");
  const series = preview.series.find((item) => item.role === "HELPER" && item.layer_id === "sma_fast")!;
  expect(series, "the HELPER series of the layer").toBeTruthy();
  expect(series.state).toBe("READY");
  expect(preview.series.some((item) => item.role === "CANDIDATE" && item.state === "READY"), "the target series is still there").toBe(true);

  /* Independent check: the mean of the `fast` closes strictly before each bar, from the person's own bar page. */
  const page1 = await getJson(context, `${API}/market-context/${bindingRef}/bars?cursor=${encodeURIComponent(`t:${START}`)}&limit=2048`);
  const closes = new Map<number, number>((page1.bars as { t_open_utc_ms: number; close: string }[]).map((bar) => [bar.t_open_utc_ms, Number(bar.close)]));
  const times = [...closes.keys()].sort((a, b) => a - b);
  let compared = 0;
  for (const point of series.points_page.points) {
    if (point.state !== "VALUE") {
      expect(point.value, "WARMUP is null, never 0").toBeNull();
      continue;
    }
    const at = times.indexOf(point.t_open_utc_ms);
    expect(at, `bar ${point.t_open_utc_ms} is on the page`).toBeGreaterThanOrEqual(PINS.fast);
    const before = times.slice(at - PINS.fast, at).map((t) => closes.get(t)!);
    const expected = before.reduce((sum, value) => sum + value, 0) / PINS.fast;
    expect(Math.abs(Number(point.value) - expected), `bar ${point.t_open_utc_ms}: ${point.value} vs ${expected}`).toBeLessThanOrEqual(Math.abs(expected) * 1e-12);
    compared += 1;
  }
  expect(compared).toBeGreaterThan(100);
  assertions.push(`preview ${preview.preview_id} SUCCEEDED: HELPER series sma_fast READY, ${series.points_page.points.length} points; ${compared} VALUE bars equal mean(close[t-${PINS.fast}..t-1]) recomputed from GET market-context/${bindingRef}/bars (never from the worker); WARMUP points null`);

  /* 02 draws it as its own layer. */
  await page.goto(`${ROOT}/write/${sessionId}`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await expect(page.getByText("sma(close[:-1], fast) · Indicators.sma").first()).toBeVisible({ timeout: 60_000 });
  assertions.push("02 draws the helper layer as its own legend row \"sma(close[:-1], fast) · Indicators.sma\"");

  /* Styling only: the same binding digest → the succeeded preview is reused, no job. */
  const restyled = await postJson(context, `${API}/drafts/${draft.draft_id}/revisions`, { expected_head_revision_id: revision, source_text: text,
    plot_binding: withHeadTarget(helper({ presentation: { stroke: "solid", label: "fast sma" } })), idempotency_key: key("style") });
  const reused = await postJson<Preview>(context, `${API}/previews`, request(restyled.body.revision.revision_id, "pv2"));
  expect(reused.body.reused_from_preview_id, "styling is not an economic trial").toBe(preview.preview_id);
  assertions.push(`styling-only save ${restyled.body.revision.revision_id} → POST previews ${reused.status} reused_from ${preview.preview_id} (no new job)`);

  /* A lookalike: the same helper on `close` (current bar included) is another call → refused typed, no helper value. */
  const sliced = await postJson(context, `${API}/drafts/${draft.draft_id}/revisions`, { expected_head_revision_id: restyled.body.revision.revision_id, source_text: text,
    plot_binding: withHeadTarget(helper({ helper_args: [{ ...KNOWN, stop: null }, FAST] })), idempotency_key: key("slice") });
  const third = await postJson<Preview>(context, `${API}/previews`, request(sliced.body.revision.revision_id, "pv3"));
  expect(third.body.reused_from_preview_id).toBeNull();
  const refused = await done(third.body.preview_id);
  expect([refused.status, refused.failure?.code]).toEqual(["FAILED", "PREVIEW_HELPER_CALL_SITE_MISMATCH"]);
  expect(refused.series.filter((item) => item.role === "HELPER" && item.points_page.points.some((point) => point.value !== null))).toEqual([]);
  assertions.push(`helper bound to close[:] → preview ${refused.preview_id} FAILED ${refused.failure?.code}; no helper value`);

  await page.reload();
  const again = await getJson<Preview>(context, `${API}/previews/${preview.preview_id}`);
  expect(again.series.find((item) => item.role === "HELPER")?.points_page.points.length).toBe(series.points_page.points.length);
  persistence.push(`page.reload(): GET previews/${preview.preview_id} returns the HELPER series again (${series.points_page.points.length} points)`);

  writeReceipt({
    test_id: "QE-A3B-helper-preview",
    mapped_requirement_ids: ["BR-51", "F7-02", "QF-02-25"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, persistence_assertion_refs: persistence,
    expected_source_refs: [`GET ${API}/market-context/{ref}/bars (the person's bars, the reference)`, `GET ${API}/previews/{id}`, `GET ${API}/drafts/{id}/revisions/{rid}`],
    limitation: "the first binding is the person's (02 Plots › Plot helper, W3A); the styling-only and lookalike bindings are saved through the API (setup for reuse and the worker's refusal); the helper symbol is typed, since the revision contract lists no helper calls",
  });
  await context.close();
});
