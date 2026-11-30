/**
 * The market context of 02 on the cell (S12-P19, QF-02-10) and what the absence of readable bars (R5) leaves of the rows that need them.
 * Lane BROWSER_DOMAIN_REAL.
 *
 * QE-P19B-market-context: the person resolves a DATASET context in the Data context card, the binding is pinned and drawn; Change data with a range the catalog does not
 * publish answers 409 with the available range; Use the available range copies it and nothing resolves until Resolve. Each step is compared with GET market-context/{ref} and
 * Research's bar metadata, also after a reload. FIXTURE and VENUE choices read their typed refusal for that source.
 *
 * QE-P19B-r5-absence: on a DATASET context, the typed answers the screen gives where bars are needed: Update chart (QF-02-05) reaches POST previews and is refused; no preview
 * exists to go stale (QF-02-06); Rectangle is disabled and no range can be drawn (QF-02-08); no bar page, so no Next bars page (QF-02-11); the three candle kinds of Analyze this
 * stop on the form (QF-02-12); Find counterexamples stays closed with its reason (QF-02-16). None of this is a positive proof of those rows.
 *
 * Setup through the API (not under test): the draft of the second test and its pin.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const DATASET = "crypto-binance-1m";
const SYMBOL = "BTCUSDT";
const HOUR = 3_600_000;
const START = Date.UTC(2026, 6, 1);
const END = Date.UTC(2026, 6, 8);
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const FIXED = unitWeight(TEMPLATE)
  .replace('"""Minimal valid imported alpha', `"""QE-P19B r5 ${NONCE} · minimal valid imported alpha`)
  .replace('"fast": {"kind": "int_range", "low": 5, "high": 20, "step": 1},', '"fast": {"kind": "fixed", "value": 10},')
  .replace('"slow": {"kind": "int_range", "low": 24, "high": 80, "step": 2},', '"slow": {"kind": "fixed", "value": 40},')
  .replace('"gate": {"kind": "float_range", "low": 0.002, "high": 0.02, "step": 0.002},', '"gate": {"kind": "fixed", "value": 0.006},');

test.setTimeout(10 * 60_000);

const utc = (ms: number) => `${new Date(ms).toISOString().slice(0, 16)}Z`;
const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function openSession(page: Page, text: string): Promise<string> {
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  return /\/write\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
}

const resolvePost = (page: Page) => page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/market-context/resolve"));

test("QE-P19B-market-context: Resolve pins a DATASET context; Change data with an unpublished range offers the available range; Use it, Resolve, read back after a reload", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const sessionId = await openSession(page, `QE-P19B ${NONCE}: data context.`);
  const form = page.getByRole("form", { name: "Data context" });
  await expect(form).toBeVisible({ timeout: 60_000 });
  const source = form.locator("select").first();

  /* The sources this cell cannot read, each refused for what was chosen. */
  await form.getByLabel(/^start/).fill(utc(START));
  await form.getByLabel(/^end/).fill(utc(END));
  const refusals: string[] = [];
  for (const [choice, words] of [["FIXTURE", "fixture · synthetic bars"], ["VENUE:BINANCE", "venue · BINANCE"]] as const) {
    await source.selectOption(choice);
    const posted = resolvePost(page);
    await form.getByRole("button", { name: "Resolve", exact: true }).click();
    const answer = await posted;
    const body = await answer.json();
    expect(answer.status(), JSON.stringify(body).slice(0, 200)).toBe(422);
    const refusal = form.locator(`[data-resolver-refusal='${body.error.code}']`);
    await expect(refusal).toContainText(`not resolved · ${words} · ${body.error.code}`);
    await expect(refusal).toContainText(body.error.message);
    refusals.push(`${choice} → 422 ${body.error.code}: "${((await refusal.textContent()) ?? "").trim().slice(0, 200)}"`);
  }
  assertions.push(`the sources with no bars on this cell, each refused for the source chosen: ${refusals.join("; ")}`);

  /* Resolve a DATASET context. */
  await source.selectOption(`DATASET:${DATASET}`);
  await expect(form).toContainText("dataset bars as the Research source publishes them"); // A3 U-R5
  const resolved = resolvePost(page);
  const pinnedFirst = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname.endsWith(`/sessions/${sessionId}/context`));
  await form.getByRole("button", { name: "Resolve", exact: true }).click();
  const answer = await resolved;
  expect(answer.status()).toBe(201);
  const binding = await answer.json();
  const first = (binding.binding_ref ?? binding.binding?.binding_ref) as string;
  expect((await pinnedFirst).status()).toBe(200);
  // A3 U-R5: the DATASET context is drawn from its bars (no metadata-only body).
  await expect(page.locator("[data-market-pane]")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-dataset-binding]")).toHaveCount(0);
  const read = await getJson(context, `${API}/market-context/${first}`);
  const meta = await getJson(context, `/api/v1/research/datasets/${DATASET}/bar-metadata?workspace_id=${workspaceOf("cell-admin")}&symbol=${SYMBOL}&timeframe=1h&start_utc_ms=${START}&end_exclusive_utc_ms=${END}`);
  expect(read.availability.first_available_utc_ms).toBe(meta.first_bar_utc_ms);
  expect(read.availability.last_available_utc_ms).toBe(meta.last_bar_utc_ms);
  expect(read.availability.expected_bars).toBe((END - START) / HOUR);
  expect(read.source_kind).toBe("DATASET");
  await expect(page.locator("[data-chart-status]")).toContainText(`DATASET · ${DATASET}`);
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  expect((snapshot.context.pinned_refs as { ref_kind: string; ref: string }[]).filter((ref) => ref.ref_kind === "MARKET").map((ref) => ref.ref)).toEqual([first]);
  await page.getByRole("tab", { name: "Context" }).click();
  await expect(page.locator("[data-context-panel]")).toContainText(`${SYMBOL} 1h · [${utc(START)}, ${utc(END)})`);
  assertions.push(`Resolve (DATASET ${DATASET} ${SYMBOL} 1h, typed by the person) → POST resolve 201 ${first} → PATCH context 200; 02 draws the context from its bars; GET market-context/${first} = Research bar-metadata (first ${meta.first_bar_utc_ms}, last ${meta.last_bar_utc_ms}, ${read.availability.expected_bars} bars expected, producer ${meta.bars}); the snapshot pins it once; Context reads the range`);

  /* Change data: a range the catalog does not publish, then Use the available range. */
  await page.getByRole("button", { name: "Change data", exact: true }).click();
  await expect(form).toBeVisible();
  await expect(form.getByRole("button", { name: "Keep current data", exact: true })).toBeVisible();
  await expect(source).toHaveValue(`DATASET:${DATASET}`);
  await form.getByLabel(/^start/).fill("2010-01-01T00:00Z");
  await form.getByLabel(/^end/).fill("2010-01-02T00:00Z");
  const far = resolvePost(page);
  await form.getByRole("button", { name: "Resolve", exact: true }).click();
  const farAnswer = await far;
  const farBody = await farAnswer.json();
  expect(farAnswer.status(), JSON.stringify(farBody).slice(0, 300)).toBe(409);
  expect(farBody.error.code).toBe("MARKET_RANGE_UNAVAILABLE");
  const available = farBody.details.available_range as { start_inclusive_utc_ms: number; end_exclusive_utc_ms: number };
  const line = form.locator("[data-available-range]");
  await expect(line).toContainText(`available range · [${utc(available.start_inclusive_utc_ms)}, ${utc(available.end_exclusive_utc_ms)})`);
  await expect(form.locator("[data-resolver-refusal='MARKET_RANGE_UNAVAILABLE']")).toContainText("not resolved");
  expect(network.entries.filter((entry) => entry.method === "PATCH" && entry.path.endsWith(`/sessions/${sessionId}/context`)).length, "a refused resolve pins nothing").toBe(1);
  assertions.push(`Change data, 2010-01-01 → POST resolve 409 MARKET_RANGE_UNAVAILABLE; the card says "${((await form.locator("[data-resolver-refusal]").textContent()) ?? "").trim().slice(0, 160)}" and "${((await line.textContent()) ?? "").trim().slice(0, 100)}"; nothing pinned`);

  const before = network.entries.filter((entry) => entry.path.endsWith("/market-context/resolve")).length;
  await line.getByRole("button", { name: "Use the available range", exact: true }).click();
  await expect(form.getByLabel(/^start/)).toHaveValue(utc(available.start_inclusive_utc_ms));
  await expect(form.getByLabel(/^end/)).toHaveValue(utc(available.end_exclusive_utc_ms));
  await expect(line).toHaveCount(0);
  expect(network.entries.filter((entry) => entry.path.endsWith("/market-context/resolve")).length, "the copy resolves nothing").toBe(before);
  const second = resolvePost(page);
  const pinnedSecond = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname.endsWith(`/sessions/${sessionId}/context`));
  await form.getByRole("button", { name: "Resolve", exact: true }).click();
  const secondAnswer = await second;
  const secondBody = await secondAnswer.json();
  expect(secondAnswer.status(), JSON.stringify(secondBody).slice(0, 300)).toBe(201);
  const next = (secondBody.binding_ref ?? secondBody.binding?.binding_ref) as string;
  expect((await pinnedSecond).status()).toBe(200);
  await expect(page.locator("[data-market-pane]")).toBeVisible({ timeout: 30_000 });
  const nextRead = await getJson(context, `${API}/market-context/${next}`);
  expect(nextRead.range).toEqual(available);
  assertions.push(`Use the available range → the inputs hold it, no request sent; Resolve → POST resolve 201 ${next}, range = the server's available range, PATCH context 200`);

  await page.reload();
  await expect(page.locator("[data-market-pane]")).toBeVisible({ timeout: 60_000 });
  const after = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  expect((after.context.pinned_refs as { ref_kind: string; ref: string }[]).filter((ref) => ref.ref_kind === "MARKET").map((ref) => ref.ref)).toEqual([next]);
  await page.getByRole("tab", { name: "Context" }).click();
  await expect(page.locator("[data-context-panel]")).toContainText(`[${utc(available.start_inclusive_utc_ms)}, ${utc(available.end_exclusive_utc_ms)})`);
  expect((await getJson(context, `${API}/market-context/${first}`)).binding_ref, "the old binding stays in history").toBe(first);
  assertions.push(`after page.reload(): the snapshot pins ${next} only, Context reads its range, the old binding ${first} stays readable`);

  writeReceipt({
    test_id: "QE-P19B-market-context",
    mapped_requirement_ids: ["QF-02-10"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload(): 02 draws the pinned context from the snapshot", `GET ${API}/market-context/{ref} of both bindings`],
    expected_source_refs: [`GET /api/v1/research/datasets/${DATASET}/bar-metadata`, `GET ${API}/market-context/{ref}`, `GET ${API}/sessions/{id}/snapshot`, "POST resolve responses (201, 409 details.available_range, 422)"],
    blocked_by: null,
    limitation: "a DATASET context only: fixture and venue resolve to a typed refusal on this cell (no fixture evidence, no venue egress); its bars are checked in QE-A3A-bars-analysis",
  });
  await context.close();
});

/*
 * A3 U-R5: the premise of this test (no readable bars on the cell) no longer holds: a DATASET context reads its closed bars. Its rows move to
 * positive specs: QF-02-11 bar pages and pan → QE-A3A-chart-pan; QF-02-12 candle analysis → QE-A3A-bars-analysis and (the form's three
 * candle kinds) QE-P19B-analysis-candle-kinds; QF-02-16 counterexamples → QE-A3A-region-counterexamples; QF-02-05 / QF-02-06 preview and
 * QF-02-08 Rectangle → QE-W3C-preview-02 (A3-W3C). Kept, skipped, so its history stays readable; the lead retires it at integration.
 */
test.skip("QE-P19B-r5-absence: where bars are needed the screen answers typed: Update chart refused by the server, no preview, Rectangle closed, no bar page, candle forms stopped, counterexamples closed", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const sessionId = await openSession(page, `QE-P19B ${NONCE}: what needs bars.`);
  const snapshot = () => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  await expect.poll(async () => (await snapshot()).axes.task, { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);

  const form = page.getByRole("form", { name: "Data context" });
  await form.locator("select").first().selectOption(`DATASET:${DATASET}`);
  await form.getByLabel(/^start/).fill(utc(START));
  await form.getByLabel(/^end/).fill(utc(END));
  await form.getByRole("button", { name: "Resolve", exact: true }).click();
  await expect(page.locator("[data-dataset-binding]")).toBeVisible({ timeout: 30_000 });

  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p19b-r5-draft-${NONCE}` } })).json();
  const draftId = made.draft_id as string;
  const saved = await (await context.request.post(`${API}/drafts/${draftId}/revisions`, { headers: h, data: { expected_head_revision_id: made.head.revision_id, source_text: FIXED, idempotency_key: `p19b-r5-save-${NONCE}` } })).json();
  const head = saved.revision.revision_id as string;
  assertions.push(`setup (API, not under test): draft ${draftId} head ${head}, every parameter fixed so the preview request carries its pins`);
  await page.reload();
  await expect(page.locator("textarea[name='Source']")).toHaveValue(FIXED, { timeout: 30_000 });

  /* QF-02-05: the toolbar's Update chart reads the head's contract, reaches POST previews and is refused. */
  const toolbar = page.getByRole("group", { name: "Editor toolbar" });
  const update = toolbar.getByRole("button", { name: "Update chart", exact: true });
  await expect(update).toBeEnabled({ timeout: 30_000 });
  const contractRead = page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname.endsWith(`/revisions/${head}/contract`), { timeout: 30_000 }).catch(() => null);
  const previewPost = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/ai-native/previews"));
  await update.click();
  const previewResponse = await previewPost;
  const previewBody = await previewResponse.json();
  expect(previewResponse.status(), JSON.stringify(previewBody).slice(0, 300)).toBe(422);
  expect(previewBody.error.code).toBe("PREVIEW_BINDING_REQUIRED");
  const sent = previewResponse.request().postDataJSON() as { target: { kind: string; revision_id: string }; pins: Record<string, unknown>; mode: string };
  expect(sent.target).toEqual({ kind: "WORKSPACE_REVISION", revision_id: head });
  expect(Object.keys(sent.pins).sort()).toEqual(["fast", "gate", "notional", "slow"]);
  await contractRead;
  const note = page.locator("[data-path-a-note='preview']");
  await expect(note).toContainText("Update chart · not requested · PREVIEW_BINDING_REQUIRED · "); // the sentence after the code is checked by QE-P19B-fe-preview-words
  assertions.push(`QF-02-05 reachable half: Update chart on ${head} sends POST previews (target ${sent.target.kind}, pins ${Object.keys(sent.pins).sort().join(", ")}) → 422 PREVIEW_BINDING_REQUIRED; the dock says "${(await note.textContent())?.trim()}"`);

  /* QF-02-06: nothing to go stale. */
  expect((await getJson(context, `${API}/drafts/${draftId}/previews`)).items).toEqual([]);
  await expect(page.locator("[data-preview-label]")).toHaveCount(0);
  await expect(page.getByText("no preview yet").first()).toBeAttached();
  assertions.push("QF-02-06: GET previews holds none, no preview label is drawn, the Target preview layer reads \"no preview yet\": there is no last-good chart on this cell, so its stale label cannot be reached");

  /* QF-02-08 and QF-02-11. */
  const rectangle = page.getByRole("button", { name: "Rectangle" });
  await expect(rectangle).toBeDisabled();
  const rangeBar = page.locator("[data-range-bar]");
  await expect(rangeBar).toContainText("@selected-range · no selection · Rectangle, then the first and the last bar");
  await expect(page.getByRole("button", { name: "Ask this range", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Next bars page", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "First bars page", exact: true })).toHaveCount(0);
  const snapshotNow = await snapshot();
  const binding = (snapshotNow.context.pinned_refs as { ref_kind: string; ref: string }[]).find((ref) => ref.ref_kind === "MARKET")!.ref;
  const bars = await getJson(context, `${API}/market-context/${binding}/bars?limit=10`);
  expect(bars.bars).toEqual([]);
  expect(bars.next_cursor).toBeNull();
  expect(bars.reason_code).toBe("DATASET_BARS_NOT_READABLE_IN_CONTROL_API");
  await expect(page.locator("[data-bar-inspector]")).toHaveCount(0);
  assertions.push(`QF-02-08 and QF-02-11: Rectangle disabled, "@selected-range · no selection", no Ask this range; GET bars of ${binding}: no bar, next_cursor null, reason DATASET_BARS_NOT_READABLE_IN_CONTROL_API, so 02 draws no Next bars page and no First bars page; the inspector reads no bar`);

  /* QF-02-12: the three candle kinds. */
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  await page.getByRole("group", { name: "Actions list" }).getByRole("button", { name: "Analyze this" }).click();
  const analyze = page.getByRole("form", { name: "Analyze this" });
  const posted = network.entries.filter((entry) => entry.method === "POST" && entry.path.endsWith("/ai-native/analyses")).length;
  await analyze.getByRole("textbox", { name: "question" }).fill(`QE-P19B ${NONCE}: a candle question`);
  for (const kind of ["EPISODES", "EVENT_STUDY", "CANDLE_FEATURES"]) {
    await analyze.locator("select").first().selectOption(kind);
    await analyze.getByRole("button", { name: "Analyze this", exact: true }).click();
    await expect(analyze.locator("[data-analyze-blocked]")).toHaveText("dataset bindings are metadata only here · choose a VENUE or FIXTURE context");
  }
  expect(network.entries.filter((entry) => entry.method === "POST" && entry.path.endsWith("/ai-native/analyses")).length, "the form sends nothing").toBe(posted);
  assertions.push("QF-02-12 candle half: EPISODES, EVENT_STUDY and CANDLE_FEATURES each stop on the form with \"dataset bindings are metadata only here · choose a VENUE or FIXTURE context\"; nothing is sent");
  await analyze.getByRole("button", { name: "Close Analyze this" }).click();

  /* QF-02-16: the server's closed row and the Actions row. */
  const counterRow = (snapshotNow.available_actions as { action_id: string; enabled: boolean; reason_code: string }[]).find((row) => row.action_id === "analysis.find_counterexamples");
  expect(counterRow).toMatchObject({ enabled: false, reason_code: "AI_NATIVE_REASON_NO_EPISODE_ANALYSIS" });
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  const counter = page.getByRole("group", { name: "Actions list" }).getByRole("button", { name: "Find counterexamples" });
  await expect(counter).toBeDisabled();
  const counterTitle = await counter.getAttribute("title");
  expect(counterTitle).toContain("no finished episode analysis yet");
  const episodes = await context.request.post(`${API}/market-context/${binding}/episodes`, { headers: h,
    data: { predicate: { feature: "range_ratio", op: ">=", value: "1" }, scan: { binding_ref: binding }, overlap_policy: "NON_OVERLAPPING_FIRST_WINS", labels_allowed: false, session_id: sessionId, idempotency_key: `p19b-r5-ep-${NONCE}` } });
  expect(episodes.status()).toBe(422);
  const episodesBody = await episodes.json();
  expect(episodesBody.error.code).toBe("MARKET_BINDING_NOT_RESOLVABLE");
  assertions.push(`QF-02-16: snapshot row analysis.find_counterexamples disabled AI_NATIVE_REASON_NO_EPISODE_ANALYSIS; Actions › Find counterexamples disabled, title "${counterTitle}"; API negative: POST episodes on the DATASET context → 422 ${episodesBody.error.code} "${episodesBody.error.message}", so no episode analysis can exist to negate`);

  await page.reload();
  await expect(page.locator("[data-dataset-binding]")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: "Rectangle" })).toBeDisabled();
  expect((await getJson(context, `${API}/drafts/${draftId}/previews`)).items).toEqual([]);
  assertions.push("after page.reload(): the same typed absences, from the server");

  writeReceipt({
    test_id: "QE-P19B-r5-absence",
    mapped_requirement_ids: ["QF-02-05", "QF-02-06", "QF-02-08", "QF-02-11", "QF-02-12", "QF-02-16"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries,
    persistence_assertion_refs: ["page.reload(): the absences come back from the server's context", `GET ${API}/drafts/{id}/previews stays empty`],
    expected_source_refs: [`GET ${API}/market-context/{ref}/bars`, `GET ${API}/drafts/{id}/previews`, `GET ${API}/sessions/{id}/snapshot (available_actions)`, "POST previews 422", "POST episodes 422"],
    blocked_by: "R5 · no readable bars: every positive path of these rows",
    limitation: "typed refusals and absences only; a preview, a chart, a drawn range, a bar page, a candle analysis and a counterexample scan all need readable bars (R5)",
  });
  await context.close();
});
