/**
 * The agent gateway tools left open by earlier specs, on the cell (S12-P19, QF-GW-03, 15, 16, 17, 20, 21, 23). Lane BROWSER_QUANTBT_REAL. The model is the scripted TEST_ADAPTER; every call goes
 * through the real gateway. What each tool handed the model is read from its stored TOOL_RESULT checkpoint (read-only SQL, as QE-P15 and QE-P16 do) and compared with the person's own read of the source.
 *
 * On a fresh COMPLETED built-in Delta run: `read_more` covers research.read_alpha, read_report, read_release_candidate and search_lexical; `read_resolve_validation` market.resolve_context;
 * `causal_read` market.read_bars of a pinned DATASET context; `analysis_formula` from the 02 composer analysis.execute, whose rows are computed here on their own from the declared inputs.
 *
 * A3-W3B (U-R5, U-R2): the person opens the run's Report before the reads, so research.read_report takes its STORED branch and the handed report
 * is compared with the person's own GET report (QF-GW-15); market.resolve_context of the DATASET range SUCCEEDS and the binding it handed the model
 * equals the person's own resolve of that range (QF-GW-20); market.read_bars SUCCEEDS with real bars equal to the person's GET bars, row_count > 0
 * (QF-GW-21).
 *
 * Setup through the API (not under test): the run (Research's own routes), the market context, the pins.
 */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, handedBody, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const START = Date.UTC(2026, 6, 1);
const END = Date.UTC(2026, 6, 8);
const CELL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");

test.setTimeout(30 * 60_000);

type Card = { kind: string; source_kind?: string; ref?: Record<string, string>; row_count?: number; complete?: boolean; absence?: { code: string } | null; analysis_id?: string; status?: string; attempt_id?: string; artifacts?: { artifact_id: string }[] };
type Call = { tool_call_id: string; name: string; outcome: string; failure_code: string | null; summary?: string; card?: Card };
type Event = { type: string; task_id: string | null; payload: Call };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });
const psql = async (sql: string) =>
  (await promisify(execFile)("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
    { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })).stdout.trim();

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

/** Setup (not under test): one built-in Delta fixed run through Research's own routes, followed to COMPLETED. */
async function deltaRun(context: BrowserContext): Promise<{ alpha: string; runId: string }> {
  const h = await headers(context);
  const install = await context.request.post("/api/v1/research/run-producer/p04-delta/install", { headers: h, data: {} });
  expect(install.status(), await install.text()).toBeLessThan(300);
  const installed = await install.json();
  const release = (await getJson(context, "/api/v1/research/quantbt/atlas")).atlas.current_release;
  const requested_spec = {
    schema_version: "research.requested-spec.v1",
    alpha_binding: { alpha_id: installed.alpha_id, alpha_version_id: installed.alpha_version_id },
    not_publishable: false, strategy_id: installed.alpha_id, execution_route: "signal_notional", route_params: {},
    data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" },
    protocol: "three_window_decay",
    windows: { is: { start: "2026-05-01T00:00", end_exclusive: "2026-07-01T00:00" }, oos: { start: "2026-07-01T00:00", end_exclusive: "2026-08-01T00:00" },
      holdout: { start: "2026-08-01T00:00", end_exclusive: "2026-08-15T00:00" } },
    optimization_mode: "mode_1_decay", optimization_schedule: "global", parameter_space_overrides: [], optuna_trials: 1, early_stopping: null,
    random_seed: null, optimization_config: {}, client: { engine_release_id: release.release_id, config_digest: release.config_digest },
  };
  const preflight = await context.request.post("/api/v1/research/preflights", { headers: h, data: { requested_spec } });
  expect(preflight.status(), await preflight.text()).toBeLessThan(300);
  const created = await context.request.post("/api/v1/research/runs", { headers: h,
    data: { schema_version: "research.run-create.v1", client_intent_id: `qe-p19b-${randomUUID()}`, preflight_token: (await preflight.json()).preflight_token, requested_spec } });
  expect(created.status(), await created.text()).toBeLessThan(300);
  const body = await created.json();
  const runId = (body.run_id ?? body.run?.run_id) as string;
  await expect.poll(async () => (await getJson(context, `/api/v1/research/runs/${runId}/progress`)).current?.effective_status, { timeout: 15 * 60_000, intervals: [5_000] }).toBe("COMPLETED");
  return { alpha: installed.alpha_id as string, runId };
}

async function send(page: Page, text: string): Promise<string> {
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  const body = await response.json();
  return (body.task?.task_id ?? body.receipt?.task?.task_id ?? body.first_turn?.task?.task_id ?? "") as string;
}

test("QE-P19B-gateway-tools: what each read tool handed the model is compared with the person's own read; analysis.execute's rows equal the computation from its declared inputs", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const { alpha, runId } = await deltaRun(context);
  /* A3-W3B (QF-GW-15): the person opens the run's Report (Research's own read may store it, BR-21), so the agent's stored read has a report to hand. */
  const personReport = await context.request.get(`/api/v1/quantbt/runs/${runId}/report?workspace_id=${workspaceOf("cell-admin")}`);
  expect(personReport.status(), await personReport.text().catch(() => "")).toBe(200);
  const personReportBody = await personReport.json();
  assertions.push(`setup: the person's GET /quantbt/runs/{id}/report answers ${personReportBody.schema_version} revision ${personReportBody.report_revision ?? "none"}`);
  await page.goto(`${ROOT}/start`);
  await send(page, `QE-P19B ${NONCE}: tools.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const snapshot = () => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const settled = () => expect.poll(async () => (await snapshot()).axes.task, { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  await settled();
  const resolved = await context.request.post(`${API}/market-context/resolve`, { headers: await headers(context),
    data: { source_kind: "DATASET", dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h", range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END }, idempotency_key: `p19b-gw-mkt-${randomUUID()}` } });
  expect(resolved.status(), await resolved.text()).toBeLessThan(300);
  const binding = ((body) => body.binding ?? body)(await resolved.json()) as { binding_ref: string };
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context),
    data: { expected_revision: (await snapshot()).context.revision, pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alpha }, { ref_kind: "MARKET", ref: binding.binding_ref }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  await page.reload();
  assertions.push(`setup (Research routes and API, not under test): run ${runId} COMPLETED; session ${sessionId} pins RUN, ALPHA ${alpha}, MARKET ${binding.binding_ref}`);

  /** One task's turn has ended, whatever axes.task reads before the turn starts. */
  const ended = (task: string) => expect.poll(async () => ((await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items as Event[])
    .some((event) => event.task_id === task && (event.type === "turn.completed" || event.type === "turn.failed")), { timeout: 300_000, intervals: [1_000] }).toBe(true);
  const callsOf = async (task: string) => ((await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items as Event[])
    .filter((event) => event.type === "tool.call.completed" && event.task_id === task).map((event) => event.payload);
  /** What the gateway gave the model for one call: the stored tool result (read-only SQL). */
  const handed = async (toolCallId: string) => {
    const text = await psql(`SELECT c.payload::text FROM ai_native.checkpoints c JOIN ai_native.turns t ON t.turn_id = c.turn_id WHERE t.session_id = '${sessionId}' AND c.kind = 'TOOL_RESULT' AND c.tool_call_id = '${toolCallId}' ORDER BY c.created_at DESC LIMIT 1`);
    return JSON.parse(text) as { result: { outcome: string; output?: { content: string; truncated: boolean; content_trust: string }; failure?: { code: string; message_safe: string } } };
  };

  /* read_more: the four reads of this spec. */
  const readTask = await send(page, "scenario:read_more");
  await ended(readTask);
  await settled();
  const calls = await callsOf(readTask);
  const byName = new Map(calls.map((call) => [call.name, call]));

  const alphaCall = byName.get("research.read_alpha")!;
  expect(alphaCall.outcome).toBe("SUCCEEDED");
  const alphaResult = await handed(alphaCall.tool_call_id);
  const alphaContent = alphaResult.result.output!.content;
  expect(alphaResult.result.output!.content_trust).toBe("UNTRUSTED_TOOL_OUTPUT");
  const alphaBody = handedBody<any>(alphaContent);
  const registry = await getJson(context, `/api/v1/research/alphas?workspace_id=${workspaceOf("cell-admin")}&alpha_id=${encodeURIComponent(alpha)}`);
  const registryRows = (registry.entries ?? registry.items ?? []) as { alpha_id: string }[];
  expect(registryRows.length, "the person's registry holds the alpha the agent read").toBeGreaterThan(0);
  assertions.push(`research.read_alpha handed the model ${alphaContent.length} chars: ${alphaContent.slice(0, 420)}; summary "${alphaCall.summary}"; the card's ref ${JSON.stringify(alphaCall.card?.ref)}, absence ${JSON.stringify(alphaCall.card?.absence ?? null)}; the person's GET /research/alphas answers ${registryRows.length} rows of this alpha`);
  expect(alphaBody.alpha_id).toBe(alpha);
  expect(alphaCall.card?.ref?.alpha_id).toBe(alpha);
  const alphaSource = JSON.stringify(alphaBody.source ?? null);
  expect(alphaSource, "source bytes are never handed to the model").toContain("NOT_PUBLISHED");

  const report = byName.get("research.read_report")!;
  // A3 U-R2 (DX-77): the stored report, never a build (was DENIED TOOL_NOT_IN_TASK_SUBSET before A3).
  expect([report.outcome, report.failure_code ?? null]).toEqual(["SUCCEEDED", null]);
  const reportResult = await handed(report.tool_call_id);
  const reportBody = handedBody<any>(reportResult.result.output!.content);
  // A3-W3B (QF-GW-15): the STORED branch, after the person opened the Report: the handed head equals the person's own read.
  expect(personReportBody.schema_version, "the person's Report is a sealed report detail").toBe("research.report-detail.v1");
  expect(reportBody.schema_version).toBe(personReportBody.schema_version);
  expect(reportBody.availability?.state ?? "STORED").not.toBe("NOT_STORED");
  expect([reportBody.run_id, reportBody.report_revision]).toEqual([runId, personReportBody.report_revision]);
  expect(report.card?.ref?.revision ?? null).toBe(personReportBody.report_revision);
  if (personReportBody.sealed_at_utc_ms !== undefined) expect(reportBody.sealed_at_utc_ms).toBe(personReportBody.sealed_at_utc_ms);
  assertions.push(`research.read_report: SUCCEEDED, "${report.summary}", handed the STORED report ${reportBody.schema_version} revision ${reportBody.report_revision} of ${reportBody.run_id} = the person's GET report (A3 U-R2: readStored, no build)`);

  const candidate = byName.get("research.read_release_candidate")!;
  const candidateResult = await handed(candidate.tool_call_id);
  const candidatePerson = await context.request.get(`/api/v1/quantbt/runs/${runId}/release-candidate`);
  const candidateText = (await candidatePerson.text()).slice(0, 260);
  expect([candidate.outcome, candidate.failure_code]).toEqual(["FAILED", "READ_UNAVAILABLE"]);
  expect(candidateResult.result.failure?.code).toBe("READ_UNAVAILABLE");
  expect(candidatePerson.status()).toBe(503);
  assertions.push(`research.read_release_candidate on a fixed run: FAILED READ_UNAVAILABLE, handed "${candidateResult.result.failure?.message_safe}"; the person's GET /quantbt/runs/{id}/release-candidate answers ${candidatePerson.status()} ${candidateText}`);

  const lexical = byName.get("research.search_lexical")!;
  expect(lexical.outcome).toBe("SUCCEEDED");
  const lexicalContent = (await handed(lexical.tool_call_id)).result.output!.content;
  const lexicalBody = handedBody<any>(lexicalContent);
  const library = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&limit=5`);
  assertions.push(`research.search_lexical "delta": handed ${lexicalContent.slice(0, 300)}; card rows ${lexical.card?.row_count ?? "none"}; Run Library total ${library.page?.total_rows}`);
  /* matched counts every entry that matched; the card counts the hits handed over, at most the limit of 5. */
  expect(lexicalBody.hits.length).toBe(lexical.card?.row_count ?? 0);
  expect(lexicalBody.hits.length).toBe(Math.min(lexicalBody.matched, 5));
  expect(lexicalBody.build?.entry_count ?? 0, "the index was built from the Run Library").toBeGreaterThan(0);
  expect(lexicalBody.matched ?? 0, "delta is a head match here: it starts delta-rsi-polynomial-alpha, the alpha of the run this spec made").toBeGreaterThan(0);
  const hits = lexicalBody.hits as { text: string; ref: { run_id?: string; alpha_id?: string } }[];
  expect(hits.every((hit) => hit.text.toLowerCase().split(/[^a-z0-9_.:-]+/).some((token) => token.split("-").some((part) => part.startsWith("delta"))))).toBe(true);
  /* Each run the search named is one the person can read in this workspace. */
  const hitRuns = [...new Set(hits.flatMap((hit) => (hit.ref.run_id ? [hit.ref.run_id] : [])))];
  expect(hitRuns.length).toBeGreaterThan(0);
  for (const id of hitRuns) expect((await context.request.get(`/api/v1/research/runs/${id}/progress`)).status(), id).toBe(200);
  assertions.push(`each of the ${hitRuns.length} runs the search named reads 200 on the person's GET /research/runs/{id}/progress`);

  /* market.resolve_context and market.read_bars. */
  const resolveTask = await send(page, `scenario:read_resolve_validation dataset=crypto-binance-1m from=${START} to=${END}`);
  await ended(resolveTask);
  await settled();
  const resolveCall = (await callsOf(resolveTask))[0]!;
  // A3 U-R5 (QF-GW-20): the agent path resolves a DATASET as the session owner; the binding it handed the model equals the person's own resolve.
  expect([resolveCall.name, resolveCall.outcome, resolveCall.failure_code ?? null]).toEqual(["market.resolve_context", "SUCCEEDED", null]);
  const resolvedBody = handedBody<any>((await handed(resolveCall.tool_call_id)).result.output!.content);
  const personBinding = binding as unknown as Record<string, unknown>;
  const agentBinding = await getJson(context, `${API}/market-context/${resolvedBody.binding_ref}`);
  expect(resolvedBody.binding_ref).toMatch(/^mkt_[a-z2-7]{20}$/);
  expect(resolveCall.card?.ref?.binding_ref).toBe(resolvedBody.binding_ref);
  for (const field of ["source_kind", "symbol", "timeframe", "range", "availability", "snapshot"] as const) {
    expect(resolvedBody[field], `handed ${field} = the person's resolve`).toEqual(personBinding[field]);
    expect(agentBinding[field], `GET market-context/{handed ref} ${field}`).toEqual(personBinding[field]);
  }
  assertions.push(`market.resolve_context of a DATASET: SUCCEEDED, "${resolveCall.summary}"; the handed binding ${resolvedBody.binding_ref} (source ${resolvedBody.source_kind}, range ${JSON.stringify(resolvedBody.range)}, snapshot ${JSON.stringify(resolvedBody.snapshot)}) = the person's own resolve ${binding.binding_ref} on source, symbol, timeframe, range, availability and snapshot, also as GET market-context/{ref} answers`);

  const barsTask = await send(page, "scenario:causal_read inside=24 past=96");
  await ended(barsTask);
  await settled();
  const barsCalls = (await callsOf(barsTask)).filter((call) => call.name === "market.read_bars");
  expect(barsCalls.map((call) => call.outcome)).toEqual(["SUCCEEDED", "SUCCEEDED"]);
  const barsContent = (await handed(barsCalls[0]!.tool_call_id)).result.output!.content;
  const barsBody = handedBody<any>(barsContent);
  const personBars = await getJson(context, `${API}/market-context/${binding.binding_ref}/bars?limit=24`);
  // A3 U-R5 (QF-GW-21): real bars, the same as the person's GET bars of the same page.
  expect(barsBody.reason_code).toBe(personBars.reason_code);
  expect(barsBody.coverage).toBe(personBars.coverage);
  expect((personBars.bars as unknown[]).length, "the person's GET bars holds bars").toBeGreaterThan(0);
  expect(barsBody.bars).toEqual(personBars.bars);
  expect(barsCalls[0]!.card?.row_count ?? 0).toBe((personBars.bars as unknown[]).length);
  expect(barsCalls[0]!.card?.row_count ?? 0).toBeGreaterThan(0);
  assertions.push(`market.read_bars of the pinned DATASET context: SUCCEEDED, row_count ${barsCalls[0]!.card?.row_count}, handed ${barsContent.slice(0, 260)} = the person's GET bars: ${(personBars.bars as unknown[]).length} bars, first ${JSON.stringify((personBars.bars as unknown[])[0])}, reason ${personBars.reason_code}, coverage ${personBars.coverage}`);

  /* analysis.execute from the 02 composer: its rows against the computation from the declared inputs. */
  await page.goto(`${ROOT}/write/${sessionId}`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible();
  const analysisTask = await send(page, "scenario:analysis_formula");
  await ended(analysisTask);
  await settled();
  const execute = (await callsOf(analysisTask)).find((call) => call.name === "analysis.execute")!;
  expect(execute.outcome, execute.summary).toBe("SUCCEEDED");
  const analysisId = execute.card!.analysis_id!;
  const analysis = await getJson(context, `${API}/analyses/${analysisId}`);
  expect(analysis.status).toBe("SUCCEEDED");
  expect(analysis.origin).toBe("AGENT");
  expect(execute.card!.status).toBe(analysis.status);
  expect(execute.card!.attempt_id).toBe(analysis.attempts.at(-1).attempt_id);
  const a = [1, 2, 3, 4, 5, 6];
  const b = [0.5, 0.5, 1.5, 2, 2.5, 3];
  const k = 2;
  const expected = a.map((_, index) => (index < 2 ? null : ((a[index]! + a[index - 1]! + a[index - 2]!) / 3) * k - b[index]!));
  const rows = (analysis.artifacts as { inline_rows: Record<string, string | number | null>[] | null; name?: string }[]).find((item) => item.inline_rows !== null)!.inline_rows!;
  const values = rows.map((row) => (row.value === null || row.value === undefined ? null : Number(row.value)));
  expect(values).toEqual(expected);
  const toolBody = handedBody<any>((await handed(execute.tool_call_id)).result.output!.content);
  expect(toolBody.analysis_id).toBe(analysisId);
  expect(toolBody.status).toBe("SUCCEEDED");
  const card = page.locator(`[data-analysis-card='${analysisId}']`);
  await expect(card).toHaveAttribute("data-analysis-status", "SUCCEEDED", { timeout: 60_000 });
  await page.reload();
  await expect(page.locator(`[data-analysis-card='${analysisId}']`)).toHaveAttribute("data-analysis-status", "SUCCEEDED", { timeout: 60_000 });
  assertions.push(`analysis.execute from the 02 composer: SUCCEEDED ${analysisId}, origin AGENT; the receipt's status and attempt = GET analyses; rows value ${JSON.stringify(values)} = rolling_mean(a, 3) * k - b computed here from the declared inputs; the tool result names the same analysis; the card on 02 reads SUCCEEDED, also after page.reload()`);

  writeReceipt({
    test_id: "QE-P19B-gateway-tools",
    mapped_requirement_ids: ["QF-GW-03", "QF-GW-15", "QF-GW-16", "QF-GW-17", "QF-GW-20", "QF-GW-21", "QF-GW-23"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["ai_native.checkpoints TOOL_RESULT rows (cell psql, read-only)", `GET ${API}/sessions/{id}/activity`, "02 after page.reload()"],
    expected_source_refs: [`GET ${API}/market-context/{ref}/bars`, `POST ${API}/market-context/resolve (the person's own) and GET ${API}/market-context/{ref}`, "GET /quantbt/runs/{id}/report (the person's Report)",
      `GET ${API}/analyses/{id}`, "GET /quantbt/runs/{id}/release-candidate", "GET /quantbt/runs (Run Library)", "rolling_mean(a, 3) * k - b computed in this spec from the declared inputs"],
    limitation: "research.read_report takes the STORED branch after the person opened the Report (A3 U-R2); research.read_release_candidate is its typed failure on a fixed run with FEATURE_RESEARCH_RELEASE_CANDIDATES off (its positive read is qe-w3b-release-candidate, own flag slot); the model is the scripted adapter",
  });
  await context.close();
});
