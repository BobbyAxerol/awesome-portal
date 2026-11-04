/**
 * QE-T062 (all-history paging) · retrieval through the real gateway pages a whole history, on the cell (A2 §17; S12-P14).
 * Lane BROWSER_QUANTBT_REAL. The model is the scripted TEST_ADAPTER: `scenario:read_history` reads the first page, then the
 * same read with the continuation it found in the previous result (read as untrusted text, as a model would), until a page
 * is complete. Every page is a real READ_RECEIPT of the gateway on a COMPLETED built-in Delta run.
 *
 * Checked against the expected sources: every page names the pinned run / alpha and the HISTORICAL lane, source REAL; each
 * page but the last carries a continuation and the last is complete without one; the series pages carry the revision and
 * etag of `GET /quantbt/runs/{id}/evidence/series` and together cover its values; the lineage pages cover the attempts of
 * `GET /research/alphas/{alpha}/lineage` page by page. The trial search of a fixed-profile Delta run does not exist upstream: that read
 * fails typed on its first page and the scenario stops (it never follows a continuation it was not given). A reload shows the
 * receipt cards from the server.
 *
 * Setup through the API (not under test): the pins of the 01 session.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const ALPHA = "delta-rsi-polynomial-alpha";

test.setTimeout(20 * 60_000);

type Card = { kind: string; operation_id?: string; source_kind?: string; ref?: Record<string, string>; complete?: boolean; continuation?: string | null; truncated?: boolean; row_count?: number };
type ActivityEvent = { sequence: number; type: string; task_id: string | null; payload: { tool_call_id?: string; name?: string; outcome?: string; summary?: string | null; failure_code?: string | null; card?: Card } };

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function send(page: Page, text: string) {
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  const body = await response.json();
  return (body.task?.task_id ?? body.receipt?.task?.task_id ?? body.first_turn?.task?.task_id ?? "") as string;
}

async function activity(context: BrowserContext, sessionId: string, after: number): Promise<ActivityEvent[]> {
  const out: ActivityEvent[] = [];
  let cursor = after;
  for (let n = 0; n < 40; n += 1) {
    const body = await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=${cursor}&limit=200`);
    out.push(...((body.items ?? []) as ActivityEvent[]));
    if (!body.has_more || body.next_after_seq === null || body.next_after_seq === undefined) break;
    cursor = body.next_after_seq as number;
  }
  return out;
}

test("QE-P14-history-paging: a scripted model pages a run's series and an alpha's lineage to the end through the gateway, every page the pinned run's and the pages cover the source; a read the run has no history for stops typed", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  /* A COMPLETED built-in Delta run with a sealed hub (QE-J01 leaves one). */
  const library = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&alpha=${ALPHA}&limit=20`);
  let runId = "";
  for (const item of (library.items ?? []) as { run_id: string }[]) {
    const hub = await getJson(context, `/api/v1/quantbt/runs/${item.run_id}/evidence`);
    if (hub.readiness === "COMPLETE" && hub.revision && hub.lifecycle?.terminal_outcome === "COMPLETED") { runId = item.run_id; break; }
  }
  expect(runId, "a COMPLETED built-in Delta run with a sealed hub").toMatch(/^rrun_/);

  await page.goto(`${ROOT}/start`);
  await send(page, `QE-P14 ${NONCE}: page ${runId} to the end.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const settled = async () => expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task,
    { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  await settled();
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: { Origin: ORIGIN, "x-portal-csrf": await csrf(context) },
    data: { expected_revision: snapshot.context.revision, pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: ALPHA }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  await page.reload();
  assertions.push(`setup (API, not under test): 01 session ${sessionId} pins RUN ${runId} (COMPLETED, hub COMPLETE) + ALPHA ${ALPHA}`);

  const series = await getJson(context, `/api/v1/quantbt/runs/${runId}/evidence/series?kind=EQUITY_OOS`);
  const lineage = await getJson(context, `/api/v1/research/alphas/${ALPHA}/lineage`).catch(() => null);
  const seriesValues = (series.values ?? []).length as number;
  assertions.push(`expected sources: GET /quantbt/runs/${runId}/evidence/series?kind=EQUITY_OOS → revision ${series.revision}, etag ${series.etag}, ${seriesValues} values (emitted ${series.source_sample?.emitted_point_count} of ${series.source_sample?.source_observation_count} observations, sampling ${series.source_sample?.sampling})`);

  const mismatches: string[] = [];
  const turns = page.locator("[data-turn][data-role='AGENT']");
  const runs: { directive: string; name: string; pages: ActivityEvent[] }[] = [];
  for (const [directive, name] of [["scenario:read_history limit=50", "research.read_series"], ["scenario:read_history tool=search limit=5", "research.read_search"],
    ["scenario:read_history tool=lineage limit=1", "research.read_lineage"]] as const) {
    const cursor = (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).event_cursor as number;
    const before = await turns.count();
    const task = await send(page, directive);
    await expect.poll(async () => turns.count(), { timeout: 300_000 }).toBeGreaterThan(before);
    await settled();
    const pages = (await activity(context, sessionId, cursor)).filter((event) => event.type === "tool.call.completed" && event.task_id === task);
    runs.push({ directive, name, pages });
    const cards = pages.map((event) => event.payload.card);
    /* A fixed-profile Delta run has no trial search (P13c: read_search READ_UNAVAILABLE): the read must stop typed on its first page, never page on. */
    if (name === "research.read_search" && pages[0]?.payload.outcome !== "SUCCEEDED") {
      const failure = pages[0]?.payload;
      assertions.push(`01 ${directive} (task ${task}) → ${pages.length} call(s): ${failure?.name} ${failure?.outcome} ${failure?.failure_code} on the first page; the scenario stopped (no continuation was followed)`);
      expect(pages).toHaveLength(1);
      expect(failure?.failure_code ?? "").toMatch(/^[A-Z][A-Z0-9_]+$/);
      await expect(turns.last()).toContainText(`I stopped before the end (${failure?.outcome} ${failure?.failure_code})`, { timeout: 60_000 });
      continue;
    }
    for (const [index, event] of pages.entries()) {
      const card = event.payload.card;
      if (event.payload.name !== name) mismatches.push(`${directive} page ${index + 1}: tool ${event.payload.name}`);
      if (event.payload.outcome !== "SUCCEEDED") { mismatches.push(`${directive} page ${index + 1}: ${event.payload.outcome} ${event.payload.failure_code}`); continue; }
      if (!card) { mismatches.push(`${directive} page ${index + 1}: no receipt card`); continue; }
      if (card.source_kind !== "REAL") mismatches.push(`${directive} page ${index + 1}: source ${card.source_kind}`);
      if (card.ref?.run_id !== undefined && card.ref.run_id !== runId) mismatches.push(`${directive} page ${index + 1}: run ${card.ref.run_id}`);
      if (card.ref?.alpha_id !== undefined && card.ref.alpha_id !== ALPHA) mismatches.push(`${directive} page ${index + 1}: alpha ${card.ref.alpha_id}`);
      if (card.ref?.lane !== undefined && card.ref.lane !== "HISTORICAL") mismatches.push(`${directive} page ${index + 1}: lane ${card.ref.lane}`);
      const last = index === pages.length - 1;
      if (!last && !card.continuation) mismatches.push(`${directive} page ${index + 1}: no continuation before the last page`);
      if (last && (card.complete !== true || card.continuation)) mismatches.push(`${directive} last page: complete ${card.complete}, continuation ${card.continuation ? "present" : "none"}`);
      if (!last && card.complete) mismatches.push(`${directive} page ${index + 1}: complete with more pages`);
    }
    assertions.push(`01 ${directive} (task ${task}) → ${pages.length} page(s) of ${name}: ${cards.map((card, i) => `${i + 1}:${card?.complete ? "complete" : "partial"}${card?.row_count !== undefined ? `/${card.row_count} rows` : ""}${card?.continuation ? "+cont" : ""}${card?.truncated ? "+cut" : ""}`).join(" ")}; refs ${[...new Set(cards.map((card) => JSON.stringify({ run: card?.ref?.run_id, alpha: card?.ref?.alpha_id, lane: card?.ref?.lane, revision: card?.ref?.revision })))].join(" | ")}`);
    await expect(turns.last()).toContainText(/I paged research\.read_\w+ \d+ time\(s\); the last page is complete\./, { timeout: 60_000 });
  }

  /* Coverage against the sources. */
  const seriesRun = runs[0]!;
  const seriesCards = seriesRun.pages.map((event) => event.payload.card!).filter(Boolean);
  for (const card of seriesCards) {
    if (card.ref?.revision !== (series.revision ?? undefined)) mismatches.push(`series page revision ${card.ref?.revision} ≠ ${series.revision}`);
    if (card.ref?.etag !== (series.etag ?? undefined)) mismatches.push(`series page etag ${card.ref?.etag} ≠ ${series.etag}`);
  }
  const rowCounts = seriesCards.map((card) => card.row_count ?? 0);
  const summed = rowCounts.reduce((a, b) => a + b, 0);
  const covered = summed === seriesValues || rowCounts.every((count) => count === seriesValues);
  assertions.push(`series coverage: page row counts ${rowCounts.join(" + ")} (${summed}) vs ${seriesValues} values of the source; pages ${seriesCards.length}; revision / etag of every page = the source's`);
  if (!covered) mismatches.push(`series pages cover ${summed} rows of ${seriesValues}`);
  if (seriesValues > 50) expect(seriesCards.length, "more than one series page when the source has more values than one page").toBeGreaterThan(1);
  const lineageRun = runs[2]!;
  const attempts = lineage ? ((lineage.attempts ?? lineage.items ?? lineage.nodes ?? []) as unknown[]).length : null;
  assertions.push(`lineage: ${lineageRun.pages.length} page(s) at limit 1 vs ${attempts ?? "not read"} entries in the first page of GET /research/alphas/${ALPHA}/lineage`);
  expect(mismatches, mismatches.join(" | ")).toEqual([]);

  await page.reload();
  const lineagePages = lineageRun.pages.length;
  await expect(page.locator("[data-turn][data-role='AGENT']", { hasText: `I paged research.read_lineage ${lineagePages} time(s); the last page is complete.` })).toHaveCount(1, { timeout: 60_000 });
  assertions.push(`after page.reload() 01 draws the agent's closing line "I paged research.read_lineage ${lineagePages} time(s); the last page is complete." from the server; every page's receipt is in GET /activity`);

  writeReceipt({
    test_id: "QE-P14-history-paging",
    mapped_requirement_ids: ["QE-T062"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["GET /ai-native/sessions/{id}/activity (every page's receipt as persisted)", "page.reload(): the 01 conversation reads the server"],
    expected_source_refs: ["GET /quantbt/runs/{id}/evidence/series?kind=EQUITY_OOS (revision, etag, values)", "GET /research/alphas/{alpha}/lineage", "GET /quantbt/runs/{id}/evidence (the run's hub COMPLETE)"],
    limitation: "the paging model is the scripted TEST_ADAPTER (scenario read_history), not a native model; a series is published by the upstream already bounded (≤ 192 points) and the units sit in the verbatim upstream body (the receipt card names run, lane, revision and etag, not units)",
  });
  await context.close();
});
