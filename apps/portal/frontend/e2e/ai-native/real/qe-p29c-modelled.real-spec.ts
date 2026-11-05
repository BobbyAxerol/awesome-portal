/**
 * QF-05-12 · the readout's modelled events on real runs (A2 §9.7; S12-P29). Lane BROWSER_QUANTBT_REAL, scripted TEST_ADAPTER. No run is made here: both tests read runs earlier specs completed.
 *
 * No run this cell can make carries `core.native_execution`: every native profile needs FEATURE_RESEARCH_FULL06_PROFILE, off on the cell, and an AI Native probe is the literal p17 profile. The Hub's value
 * branch stays a unit test. What the cell does publish is told apart here, each compared with the read that publishes it:
 *  - a WFO run: the retained lane's transition ledger is the row's value on the current-source lane, and Open replay draws that ledger, row by row;
 *  - a p04 fixed run: the Hub has no native facts, so the row is the typed absence; Open replay draws the retained per-bar observations, and no event ledger;
 *  - a p17 imported run on a close-only tape: the same absence; Open replay says equity samples only, with the server's reasons.
 *
 * Setup through the API (not under test): the pins. The lane switch and Open replay are the person's clicks.
 *
 * A4-D (D3, AR-2) · the third test is the admitted value branch: once a native imported profile is admitted and a run of an
 * imported alpha carries `core.native_execution`, 05's modelled row and the dock's execution rows must be the Hub's values
 * with their unit and their source; while no such run exists it records BLOCKED with its owner (never PASS) and skips.
 */
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const RUNS = "/api/v1/quantbt/runs";
const NONCE = `${Date.now().toString(36)}`;
const NOT_IN_HUB = "NOT_PUBLISHED · core.native_execution not in this Hub · Open replay shows what this run published";
const ledgerWords = (count: number) => `target transitions ${count} · settled at the close · modelled · not a fill`;
const RETAINED_SEMANTICS = "TARGET_TRANSITION_SETTLED_AT_CLOSE_NOT_A_FILL";

test.setTimeout(12 * 60_000);

type Ref = { ref_kind: string; ref: string };
type RunItem = { run_id: string; binding?: { alpha_id?: string | null } | null };
type Census = { total: number; native: number; byAdapter: Record<string, RunItem[]> };

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

/** Every COMPLETED run of the workspace, by the adapter its Hub names; `null` is a Hub with no source evidence (a WFO run). */
async function census(context: BrowserContext, workspace: string): Promise<Census> {
  const out: Census = { total: 0, native: 0, byAdapter: {} };
  let cursor: string | null = null;
  do {
    const page: { items: RunItem[]; page?: { next_cursor?: string | null } } = await getJson(context, `${RUNS}?workspace_id=${workspace}&status=COMPLETED&limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    for (const item of page.items) {
      const hub = await getJson(context, `${RUNS}/${item.run_id}/evidence?workspace_id=${workspace}`);
      out.total += 1;
      if (hub.core.native_execution) out.native += 1;
      (out.byAdapter[String(hub.core.source_adapter_id)] ??= []).push(item);
    }
    cursor = page.page?.next_cursor ?? null;
  } while (cursor);
  return out;
}

async function newSession(page: Page, context: BrowserContext, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  return sessionId;
}

/** Setup (API, not under test): this session reads this run. */
async function pinRun(context: BrowserContext, sessionId: string, run: RunItem) {
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const pin: Ref[] = [{ ref_kind: "RUN", ref: run.run_id }];
  if (run.binding?.alpha_id) pin.push({ ref_kind: "ALPHA", ref: run.binding.alpha_id });
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: { Origin: ORIGIN, "x-portal-csrf": await csrf(context) }, data: { expected_revision: snapshot.context.revision, pin } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

const readoutCard = (page: Page) => page.locator("[data-memory-readout]");
const modelled = (page: Page): Locator => readoutCard(page).locator("[data-readout-row='modelled'] .v");

async function open05(page: Page, sessionId: string) {
  await page.goto(`${ROOT}/read-results/${sessionId}`);
  await expect(page.locator("[data-screen='05 Read Results']")).toBeVisible({ timeout: 60_000 });
  await expect(readoutCard(page)).toBeVisible({ timeout: 60_000 });
}

/** The person's lane switch: the select, then the server's answer. */
async function switchLane(page: Page, lane: "HISTORICAL" | "CURRENT_SOURCE") {
  const select = page.getByRole("combobox", { name: "Evidence lane" });
  const answered = page.waitForResponse((r) => r.request().method() === "PATCH" && /\/ai-native\/sessions\/[^/]+\/context$/.test(new URL(r.url()).pathname), { timeout: 60_000 });
  await select.selectOption(lane);
  expect((await answered).status()).toBeLessThan(300);
  await expect(select).toHaveValue(lane);
}

async function openReplay(page: Page, runId: string) {
  await page.getByRole("tab", { name: "Conversation" }).first().click();
  await readoutCard(page).getByRole("button", { name: "Open replay" }).click();
  await page.waitForURL(new RegExp(`/research/quantbt/runs/${runId}/execute`), { timeout: 60_000 });
  await expect(page.locator("[data-screen='execute-replay']")).toBeVisible({ timeout: 60_000 });
}

test("QE-P29C-modelled-retained: on the current-source lane the row is the retained transition ledger's count, and Open replay draws that ledger row by row; a reload reads the same", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");

  const runs = await census(context, workspace);
  assertions.push(`census of GET /quantbt/runs?status=COMPLETED: ${runs.total} runs, ${runs.native} with core.native_execution, by core.source_adapter_id ${JSON.stringify(Object.fromEntries(Object.entries(runs.byAdapter).map(([k, v]) => [k, v.length])))}`);
  let chosen: { run: RunItem; ledger: any } | null = null;
  for (const run of runs.byAdapter["null"] ?? []) {
    const ledger = await getJson(context, `${RUNS}/${run.run_id}/current-source/replay/transitions?workspace_id=${workspace}&limit=50`);
    if (ledger.availability?.state === "AVAILABLE" && (ledger.source_transition_count ?? 0) > 0 && run.binding?.alpha_id) {
      chosen = { run, ledger };
      break;
    }
  }
  expect(chosen, "a completed WFO run with a retained transition ledger (qe-p14 and the manual delta specs make them)").not.toBeNull();
  const { run, ledger } = chosen!;
  const runId = run.run_id;
  const count = ledger.source_transition_count as number;
  expect(ledger.semantics).toBe(RETAINED_SEMANTICS);

  const sessionId = await newSession(page, context, `QE-P29C ${NONCE}: read the modelled events of a WFO run.`);
  await pinRun(context, sessionId, run);
  assertions.push(`setup (API, not under test): ${sessionId} pins RUN ${runId} + ALPHA ${run.binding!.alpha_id}`);

  await open05(page, sessionId);
  await expect(modelled(page)).toHaveText(NOT_IN_HUB, { timeout: 60_000 });
  await expect(modelled(page)).toHaveClass(/absent/);
  assertions.push(`historical lane: the row is the typed absence "${NOT_IN_HUB}", and no read of current-source/replay was made`);
  expect(network.entries.filter((entry) => entry.path.includes("/current-source/replay"))).toEqual([]);

  await switchLane(page, "CURRENT_SOURCE");
  await expect(modelled(page)).toHaveText(ledgerWords(count), { timeout: 60_000 });
  await expect(modelled(page)).not.toHaveClass(/absent/);
  expect(await modelled(page).getAttribute("title")).toContain(RETAINED_SEMANTICS);
  assertions.push(`the person selects the current-source lane: the row reads "${ledgerWords(count)}", equal to source_transition_count of GET current-source/replay/transitions (${count}), semantics ${ledger.semantics}`);

  const writesBefore = network.entries.filter((entry) => entry.method !== "GET").length;
  await openReplay(page, runId);
  await expect(page.locator("[data-transitions='ready']")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-transition-count]")).toHaveText(`${ledger.rows.length} of ${count} transitions`, { timeout: 60_000 });
  const drawn = await page.locator("[data-transition-row]").evaluateAll((nodes) => nodes.map((node) => [Number(node.getAttribute("data-transition-row")), node.getAttribute("data-transition-kind")]));
  expect(drawn).toEqual((ledger.rows as { source_ordinal: number; kind: string }[]).map((row) => [row.source_ordinal, row.kind]));
  const retained = await getJson(context, `${RUNS}/${runId}/current-source/replay?workspace_id=${workspace}&limit=1`);
  expect(retained.route_capabilities.transitions.state).toBe("AVAILABLE");
  for (const capability of ["orders", "fills", "execution_events"]) expect(retained.route_capabilities[capability].state, capability).toBe("NOT_PUBLISHED");
  await expect(page.locator("main")).toContainText(retained.route_capabilities.orders.reason_code);
  await expect(page.locator("main")).toContainText(retained.route_capabilities.fills.reason_code);
  assertions.push(`Open replay (the person) → /research/quantbt/runs/${runId}/execute: "${ledger.rows.length} of ${count} transitions", the drawn [ordinal, kind] pairs equal GET current-source/replay/transitions row by row (${JSON.stringify(drawn)}); GET current-source/replay publishes transitions AVAILABLE, orders, fills and execution_events NOT_PUBLISHED, and the page names the orders and fills reasons`);

  await page.goBack();
  await page.waitForURL(new RegExp(`/read-results/${sessionId}$`), { timeout: 30_000 });
  await expect(modelled(page)).toHaveText(ledgerWords(count), { timeout: 60_000 });
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Evidence lane" })).toHaveValue("CURRENT_SOURCE", { timeout: 60_000 });
  await expect(modelled(page)).toHaveText(ledgerWords(count), { timeout: 60_000 });
  expect(network.entries.filter((entry) => entry.method !== "GET").length, "Open replay and Back write nothing").toBe(writesBefore);
  assertions.push("Back → 05 with the same row; page.reload(): the lane and the row read back from the server; Open replay and Back sent no write");

  writeReceipt({ test_id: "QE-P29C-modelled-retained", mapped_requirement_ids: ["QF-05-12"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["page.reload() of 05: the lane from the server's pin and the row from a fresh ledger read"],
    expected_source_refs: ["GET /quantbt/runs/{id}/current-source/replay/transitions", "GET /quantbt/runs/{id}/current-source/replay", "GET /quantbt/runs/{id}/evidence"],
    limitation: "the run is an earlier spec's, pinned through the API. These are target transitions settled at the close, never fills. The Hub's own value branch (`core.native_execution`) cannot run here: no run on this cell carries it, because every native profile needs FEATURE_RESEARCH_FULL06_PROFILE; it stays a unit test" });
  await context.close();
});

test("QE-P29C-modelled-absent: a fixed run has no event ledger, so the row is the typed absence and Open replay shows what the run published: per-bar observations for a p04 run, equity samples for a close-only imported run", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");
  const runs = await census(context, workspace);
  const fixedRun = (runs.byAdapter["p04.delta-rsi.v1"] ?? []).find((item) => item.binding?.alpha_id);
  const importedRun = (runs.byAdapter["p17.imported-signal-notional.v1"] ?? []).find((item) => item.binding?.alpha_id);
  expect(fixedRun, "a completed p04 run").toBeTruthy();
  expect(importedRun, "a completed imported run").toBeTruthy();

  /* The p04 run: retained per-bar observations, no ledger. */
  const sessionFixed = await newSession(page, context, `QE-P29C ${NONCE}: read a p04 run.`);
  await pinRun(context, sessionFixed, fixedRun!);
  await open05(page, sessionFixed);
  await expect(modelled(page)).toHaveText(NOT_IN_HUB, { timeout: 60_000 });
  await expect(modelled(page)).toHaveClass(/absent/);
  const observations = await getJson(context, `${RUNS}/${fixedRun!.run_id}/replay/observations?workspace_id=${workspace}&limit=1`);
  expect(observations.availability.state).toBe("AVAILABLE");
  await openReplay(page, fixedRun!.run_id);
  await expect(page.locator("[data-fixed-replay='ready']")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-fixed-window]")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-transitions]")).toHaveCount(0);
  assertions.push(`p04 run ${fixedRun!.run_id}: the row is the typed absence; GET replay/observations AVAILABLE, custody ${observations.custody}, ${observations.counts.full_source_retained} rows of scope ${observations.scope}; Open replay draws those observations and no transition ledger`);

  /* The imported run: a close-only tape publishes no observations, and Replay says so. */
  const sessionImported = await newSession(page, context, `QE-P29C ${NONCE}: read an imported run.`);
  await pinRun(context, sessionImported, importedRun!);
  await open05(page, sessionImported);
  await expect(modelled(page)).toHaveText(NOT_IN_HUB, { timeout: 60_000 });
  const replay = await getJson(context, `${RUNS}/${importedRun!.run_id}/execute/replay?workspace_id=${workspace}&limit=5`);
  expect(replay.route.state).toBe("RETROSPECTIVE_EQUITY_ONLY");
  const events = replay.route_capabilities.execution_events;
  expect(events.state).toBe("NOT_PUBLISHED");
  const absent = await getJson(context, `${RUNS}/${importedRun!.run_id}/replay/observations?workspace_id=${workspace}&limit=1`);
  expect(absent.availability.state).toBe("NOT_PUBLISHED");
  await openReplay(page, importedRun!.run_id);
  const capability = page.locator("[data-capability='execution_events']").first();
  await expect(capability).toHaveAttribute("data-capability-state", "NOT_PUBLISHED", { timeout: 60_000 });
  expect(await capability.getAttribute("title")).toContain(events.reason_code);
  await expect(page.locator(`[data-fixed-absence='${absent.availability.reason_code}']`)).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-transitions]")).toHaveCount(0);
  assertions.push(`imported run ${importedRun!.run_id}: the row is the typed absence; GET execute/replay ${replay.route.state}, execution_events NOT_PUBLISHED ${events.reason_code}; GET replay/observations NOT_PUBLISHED ${absent.availability.reason_code}; Open replay draws both reasons and no transition ledger`);

  /* The same run on the current-source lane: the lane's own not-applicable answer. */
  await page.goBack();
  await page.waitForURL(new RegExp(`/read-results/${sessionImported}$`), { timeout: 30_000 });
  await expect(readoutCard(page)).toBeVisible({ timeout: 60_000 });
  await switchLane(page, "CURRENT_SOURCE");
  const lane = await getJson(context, `${RUNS}/${importedRun!.run_id}/current-source/replay/transitions?workspace_id=${workspace}&limit=1`);
  expect(lane.schema_version).toBe("research.current-source-not-applicable.v1");
  await expect(modelled(page)).toHaveText(`NOT_APPLICABLE · ${lane.availability.reason_code}`, { timeout: 60_000 });
  await page.reload();
  await expect(modelled(page)).toHaveText(`NOT_APPLICABLE · ${lane.availability.reason_code}`, { timeout: 60_000 });
  assertions.push(`the person selects the current-source lane on the imported run: the row reads the lane's NOT_APPLICABLE · ${lane.availability.reason_code}, the same after page.reload()`);

  writeReceipt({ test_id: "QE-P29C-modelled-absent", mapped_requirement_ids: ["QF-05-12"], lane: "BROWSER_QUANTBT_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions, network: network.entries, canonical_run_refs: [fixedRun!.run_id, importedRun!.run_id],
    persistence_assertion_refs: ["page.reload() of 05 on the imported run: the lane's typed answer read back"],
    expected_source_refs: ["GET /quantbt/runs/{id}/execute/replay", "GET /quantbt/runs/{id}/replay/observations", "GET /quantbt/runs/{id}/current-source/replay/transitions"],
    limitation: "both runs are earlier specs', pinned through the API. A p04 row shows the absence although Replay holds per-bar positions: those are observations, not events, and no marker layer exists for them" });
  await context.close();
});

test("QE-P29C-modelled-native: an imported run whose Hub publishes core.native_execution shows its modelled events and execution facts as the server's values, with unit and source (AR-2)", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const workspace = workspaceOf("cell-admin");
  const runs = await census(context, workspace);
  let chosen: { run: RunItem; native: { fills_count: number | string; orders_count: number | string | null; replay_authority: string; position_unit: string; target_notional: string; clock: string; execution_route: string }; revision: string; adapter: string } | null = null;
  for (const [adapter, items] of Object.entries(runs.byAdapter)) {
    for (const item of items) {
      if (!item.binding?.alpha_id || item.binding.alpha_id === "delta-rsi-polynomial-alpha") continue; // an imported alpha, not the built-in Delta
      const hub = await getJson(context, `${RUNS}/${item.run_id}/evidence?workspace_id=${workspace}`);
      if (hub.core.native_execution) { chosen = { run: item, native: hub.core.native_execution, revision: hub.revision, adapter }; break; }
    }
    if (chosen) break;
  }
  const base = { test_id: "QE-P29C-modelled-native", mapped_requirement_ids: ["QF-05-12", "QA-07"], lane: "BROWSER_QUANTBT_REAL" as const,
    actors: ["cell-admin" as const], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER" as const,
    expected_source_refs: ["GET /quantbt/runs/{id}/evidence core.native_execution"] };
  if (chosen === null) {
    assertions.push(`BLOCKED-with-owner: census of ${runs.total} COMPLETED runs, ${runs.native} with core.native_execution, none of an imported alpha (adapters ${Object.keys(runs.byAdapter).join(", ")})`);
    writeReceipt({ ...base, status: "BLOCKED", assertions, network: network.entries, canonical_run_refs: [], persistence_assertion_refs: [],
      blocked_by: "Bobby · owner grant (AR-2: native imported profile, FEATURE_RESEARCH_FULL06_PROFILE)", limitation: "the Hub's native value branch stays a unit test until a native imported run exists" });
    await context.close();
    test.skip(true, "no imported run with core.native_execution on this cell (AR-2)");
    return;
  }
  const { run, native, revision, adapter } = chosen;
  const sessionId = await newSession(page, context, `QE-P29C ${NONCE}: read a native imported run.`);
  await pinRun(context, sessionId, run);
  await open05(page, sessionId);
  const expected = `fills ${native.fills_count} · orders ${native.orders_count ?? "not published"} · modelled · ${native.replay_authority}`;
  await expect(modelled(page)).toHaveText(expected, { timeout: 60_000 });
  await expect(modelled(page)).not.toHaveClass(/absent/);
  expect(await modelled(page).getAttribute("title")).toContain("core.native_execution of the Evidence Hub");
  await page.getByRole("tab", { name: "QuantBT Results" }).click();
  const cell = (key: string) => page.locator(`[data-results-grid] [data-result-row='${key}'] .v`);
  await expect(cell("notional_unit")).toHaveText(`${native.position_unit} · target notional ${native.target_notional}`, { timeout: 60_000 });
  await expect(cell("notional_unit")).not.toHaveClass(/absent/);
  expect(await cell("notional_unit").getAttribute("title")).toContain("core.native_execution.position_unit and target_notional");
  await expect(cell("fill_timing")).toHaveText(`${native.clock} · ${native.execution_route}`);
  expect(await cell("fill_timing").getAttribute("title")).toContain("core.native_execution.clock and execution_route");
  assertions.push(`native imported run ${run.run_id} (${adapter}, Hub ${revision}): modelled row "${expected}" titled with its core.native_execution source; dock notional unit ${native.position_unit} · target ${native.target_notional}, fill timing ${native.clock} · ${native.execution_route}, as the Hub published them`);
  await page.reload();
  await expect(modelled(page)).toHaveText(expected, { timeout: 60_000 });
  assertions.push("page.reload(): the modelled row reads the same server value");
  writeReceipt({ ...base, status: test.info().errors.length === 0 ? "PASS" : "FAIL", assertions, network: network.entries, canonical_run_refs: [run.run_id],
    persistence_assertion_refs: ["page.reload() of 05: the modelled row read back"],
    limitation: "the run is an earlier spec's, pinned through the API; modelled fills are the engine's, not broker state" });
  await context.close();
});
