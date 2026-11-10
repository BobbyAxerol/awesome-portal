/**
 * The gateway read tools no earlier real spec compared with their source (QF-GW-03, 04, 06, 08, 11, 13, 17, 27; the refusal half of QF-GW-20), on the cell (S12-P17).
 * Lane BROWSER_QUANTBT_REAL. The model is the scripted TEST_ADAPTER; every tool call goes through the real gateway.
 *
 * On a fresh COMPLETED built-in Delta run: `read_more` reads capabilities, the run list, the lexical search, the alpha, compare, split
 * and replay; each receipt is REAL and names what the person's own GET of the same source answers. The atlas summary read_capabilities hands the model (S12-P30, BR-20) is read from its stored TOOL_RESULT
 * checkpoint (read-only SQL, as QE-P20B) and compared field by field with the person's GET /research/quantbt/atlas. `read_resolve_validation` asks for a
 * DATASET context, refused typed (a dataset binding comes from the data picker), and reads the pinned draft's check record, against the Check the person ran.
 * Then the one F19 half left: another workspace's draft pinned by an outsider reads DENIED, not BOUND (DX-369 a).
 *
 * Setup through the API (not under test): the run (Research's own routes), the draft, its Check, the pins.
 */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, handedBody, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const START = Date.UTC(2026, 6, 1);
const END = Date.UTC(2026, 6, 8);
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const CELL_SH = join(REPO, "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");

test.setTimeout(30 * 60_000);

type Card = { kind: string; operation_id?: string; source_kind?: string; ref?: Record<string, string>; row_count?: number; complete?: boolean; absence?: { code: string } | null };
type AtlasSummary = { state: string; selected_release_id: string; selected_release_kind: string; manifest_revision: number; etag: string; current_release: { release_id: string; trial_ceiling: number }; routes: { route_id: string }[]; modes: { mode_id: string }[]; admission_profiles: { profile_id: string }[] };
type ToolEvent = { type: string; task_id: string | null; payload: { tool_call_id?: string; name?: string; outcome?: string; failure_code?: string | null; summary?: string; card?: Card } };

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
    data: { schema_version: "research.run-create.v1", client_intent_id: `qe-p17-${randomUUID()}`, preflight_token: (await preflight.json()).preflight_token, requested_spec } });
  expect(created.status(), await created.text()).toBeLessThan(300);
  const body = await created.json();
  const runId = (body.run_id ?? body.run?.run_id) as string;
  await expect.poll(async () => (await getJson(context, `/api/v1/research/runs/${runId}/progress`)).current?.effective_status, { timeout: 15 * 60_000, intervals: [5_000] }).toBe("COMPLETED");
  return { alpha: installed.alpha_id as string, runId };
}

async function openSession(page: Page, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  return /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
}

test("QE-P17-gateway-reads: the remaining read tools answer through the gateway with what the person's own read of the source answers; a foreign draft pin reads DENIED", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const { alpha, runId } = await deltaRun(context);
  const sessionId = await openSession(page, `QE-P17 ${NONCE}: read everything.`);
  const snapshot = () => getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const settled = () => expect.poll(async () => (await snapshot()).axes.task, { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  await settled();

  /* Setup: a draft with a passed Check. */
  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p17-draft-${NONCE}` } })).json();
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h,
    data: { expected_head_revision_id: made.head.revision_id, source_text: unitWeight(TEMPLATE).replace('"""Minimal valid imported alpha', `"""QE-P17 ${NONCE} · minimal valid imported alpha`), idempotency_key: `p17-save-${NONCE}` } })).json();
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h,
    data: { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `p17-check-${NONCE}` } })).json();
  expect(validation.outcome, JSON.stringify(validation).slice(0, 300)).toBe("PASS");
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context),
    data: { expected_revision: (await snapshot()).context.revision, pin: [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: alpha }, { ref_kind: "DRAFT", ref: made.draft_id }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  assertions.push(`setup (Research routes and API, not under test): run ${runId} COMPLETED; draft ${made.draft_id} Check PASS ${validation.validation_id}; session ${sessionId} pins RUN, ALPHA, DRAFT`);

  const sendApi = async (text: string) => {
    const response = await context.request.post(`${API}/sessions/${sessionId}/messages`, { headers: await headers(context),
      data: { client_message_id: `msg-${randomUUID()}`, idempotency_key: `p17-send-${randomUUID()}`, text, mode: "ASK", context_revision: (await snapshot()).context.revision } });
    expect(response.status(), await response.text()).toBeLessThan(300);
    const body = await response.json();
    const task = (body.task?.task_id ?? body.receipt?.task?.task_id) as string;
    await settled();
    return (((await getJson(context, `${API}/sessions/${sessionId}/activity?after_seq=0&limit=200`)).items ?? []) as ToolEvent[])
      .filter((event) => event.type === "tool.call.completed" && event.task_id === task).map((event) => event.payload);
  };

  const calls = await sendApi("scenario:read_more");
  const byName = new Map(calls.map((call) => [call.name!, call]));
  const named = ["research.read_capabilities", "research.list_runs", "research.search_lexical", "research.read_alpha", "research.read_compare", "research.read_split", "research.read_replay"];
  for (const name of named) {
    const call = byName.get(name);
    expect(call?.outcome, `${name} ${call?.failure_code ?? ""}`).toBe("SUCCEEDED");
    expect(call?.card?.kind, name).toBe("READ_RECEIPT");
    expect(call?.card?.source_kind, name).toBe("REAL");
  }
  const cards = Object.fromEntries(named.map((name) => [name, byName.get(name)!.card!]));
  assertions.push(`scenario:read_more: ${named.map((name) => `${name} SUCCEEDED REAL ${JSON.stringify(cards[name]!.ref)} rows ${cards[name]!.row_count ?? "-"}`).join("; ")}`);

  /* The person's own reads of the same sources. */
  const split = await getJson(context, `/api/v1/quantbt/runs/${runId}/split`);
  const replay = await getJson(context, `/api/v1/quantbt/runs/${runId}/execute/replay`);
  const compare = await getJson(context, `/api/v1/research/alphas/${alpha}/compare?mode=attempts`);
  const library = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&limit=5`);
  const listed = (library.items ?? library.rows ?? []) as { run_id: string }[];
  const journey = await getJson(context, "/api/v1/research/journey");
  expect(cards["research.read_capabilities"]!.ref?.revision).toBe(String(journey.descriptor.revision));
  expect(cards["research.read_split"]!.ref?.run_id).toBe(runId);
  expect(cards["research.read_split"]!.ref?.revision).toBe(split.revision);
  expect(cards["research.read_replay"]!.ref?.run_id).toBe(runId);
  expect(cards["research.read_replay"]!.ref?.revision).toBe(replay.revision);
  expect(cards["research.read_alpha"]!.ref?.alpha_id).toBe(alpha);
  expect(cards["research.read_compare"]!.ref?.alpha_id).toBe(alpha);
  expect(cards["research.read_compare"]!.ref?.revision).toBe(compare.revision);
  expect(cards["research.list_runs"]!.row_count).toBe(listed.length);
  expect(listed.map((row) => row.run_id)).toContain(runId);
  assertions.push(`the person's own reads answer the same: split revision ${split.revision}, replay ${replay.revision}, compare ${compare.revision}, journey ${journey.descriptor.revision}, Run Library ${listed.length} rows including ${runId}`);

  /* S12-P30 (BR-20, HF-V11-13): the atlas summary the model was handed, against the person's own atlas read. */
  const capabilities = byName.get("research.read_capabilities")!;
  const stored = await psql(`SELECT c.payload::text FROM ai_native.checkpoints c JOIN ai_native.turns t ON t.turn_id = c.turn_id WHERE t.session_id = '${sessionId}' AND c.kind = 'TOOL_RESULT' AND c.tool_call_id = '${capabilities.tool_call_id}' ORDER BY c.created_at DESC LIMIT 1`);
  expect(stored, "a stored TOOL_RESULT of read_capabilities").not.toBe("");
  const handedAtlas = handedBody<{ engine_atlas: AtlasSummary }>((JSON.parse(stored) as { result: { output: { content: string } } }).result.output.content).engine_atlas;
  const personAtlas = await getJson(context, "/api/v1/research/quantbt/atlas");
  expect(handedAtlas.state).toBe("SUMMARY");
  expect(handedAtlas.selected_release_id).toBe(personAtlas.selected_release_id);
  expect(handedAtlas.selected_release_kind).toBe(personAtlas.selected_release_kind);
  expect(handedAtlas.manifest_revision).toBe(personAtlas.atlas.manifest_revision);
  expect(handedAtlas.etag).toBe(personAtlas.etag);
  expect(handedAtlas.current_release.release_id).toBe(personAtlas.atlas.current_release.release_id);
  expect(handedAtlas.current_release.trial_ceiling).toBe(personAtlas.atlas.current_release.trial_ceiling);
  expect(handedAtlas.routes.map((row) => row.route_id)).toEqual(personAtlas.atlas.routes.map((row: { route_id: string }) => row.route_id));
  expect(handedAtlas.modes.map((row) => row.mode_id)).toEqual(personAtlas.atlas.modes.map((row: { mode_id: string }) => row.mode_id));
  expect(handedAtlas.admission_profiles.map((row) => row.profile_id)).toEqual(personAtlas.portal_admission.profiles.map((row: { profile_id: string }) => row.profile_id));
  expect(capabilities.card?.complete, "a summary is never a whole read").toBe(false);
  expect(capabilities.card?.absence?.code).toBe("ENGINE_ATLAS_SUMMARY");
  expect(capabilities.summary).toContain(`engine atlas ${personAtlas.selected_release_id}, summary`);
  assertions.push(`read_capabilities handed the model an atlas summary (stored TOOL_RESULT, read-only SQL) equal to the person's GET /research/quantbt/atlas: selected_release_id ${handedAtlas.selected_release_id} (${handedAtlas.selected_release_kind}), manifest ${handedAtlas.manifest_revision}, etag, current release and trial ceiling ${handedAtlas.current_release.trial_ceiling}, ${handedAtlas.routes.length} route ids, ${handedAtlas.modes.length} mode ids, ${handedAtlas.admission_profiles.length} admission profile ids, in order; receipt complete false, absence ENGINE_ATLAS_SUMMARY; summary "${capabilities.summary}"`);

  /* The two reads QE-P15 only saw succeed, with their values next to the source. */
  const progress = byName.get("research.read_run_progress");
  const readout = byName.get("readouts.read");
  expect(progress?.outcome, `research.read_run_progress ${progress?.failure_code ?? ""}`).toBe("SUCCEEDED");
  expect(readout?.outcome, `readouts.read ${readout?.failure_code ?? ""}`).toBe("SUCCEEDED");
  const sparkline = await getJson(context, `/api/v1/quantbt/runs/${runId}/sparkline?workspace_id=${workspaceOf("cell-admin")}`);
  const readoutSource = await getJson(context, `${API}/sessions/${sessionId}/readout?run_id=${runId}`);
  expect(progress!.card?.ref?.run_id).toBe(runId);
  expect(progress!.card?.source_kind).toBe("REAL");
  expect(progress!.card?.row_count ?? 0).toBe(sparkline.values.length);
  expect(readout!.card?.ref?.run_id).toBe(runId);
  expect(readoutSource.scope.run_ids).toEqual([runId]);
  expect(readout!.summary).toContain(`review ${readoutSource.review.state}`);
  assertions.push(`research.read_run_progress: ${JSON.stringify(progress!.card?.ref)} rows ${progress!.card?.row_count ?? 0} = GET /quantbt/runs/{id}/sparkline ${sparkline.values.length} values (availability ${JSON.stringify(sparkline.availability)}); readouts.read: "${readout!.summary}" = GET /sessions/{id}/readout scope ${runId}, review ${readoutSource.review.state}`);

  const second = await sendApi(`scenario:read_resolve_validation dataset=crypto-binance-1m from=${START} to=${END}`);
  // A3 U-R5: the agent's DATASET resolve reads as the session owner (re-read by id) and pins the source revision.
  expect(second.map((call) => [call.name, call.outcome, call.failure_code ?? null])).toEqual([["market.resolve_context", "SUCCEEDED", null], ["authoring.read_validation", "SUCCEEDED", null]]);
  expect(second[0]!.summary).toMatch(/^Resolved DATASET BTCUSDT 1h as mkt_[a-z2-7]{20}/);
  expect(second[1]!.summary).toContain(validation.validation_id);
  expect(second[1]!.summary).toContain("PASS");
  assertions.push(`scenario:read_resolve_validation: market.resolve_context of a DATASET → SUCCEEDED ("${second[0]!.summary ?? ""}"), read as the session owner (A3 U-R5); authoring.read_validation SUCCEEDED and names the Check the person ran: "${second[1]!.summary ?? ""}"`);

  /* F19, the DRAFT half (DX-369 a): an outsider's pin of this draft reads DENIED. */
  const outsider = await signedIn(browser, "cell-outsider");
  const oPage = await outsider.newPage();
  const oNetwork = observe(oPage);
  const oSession = await openSession(oPage, `QE-P17 ${NONCE}: an outsider's session.`);
  await expect.poll(async () => (await getJson(outsider, `${API}/sessions/${oSession}/snapshot`)).axes.task, { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  const oSnapshot = await getJson(outsider, `${API}/sessions/${oSession}/snapshot`);
  const foreign = await outsider.request.patch(`${API}/sessions/${oSession}/context`, { headers: await headers(outsider), data: { expected_revision: oSnapshot.context.revision, pin: [{ ref_kind: "DRAFT", ref: made.draft_id }] } });
  const foreignBody = await foreign.text();
  const after = await getJson(outsider, `${API}/sessions/${oSession}/snapshot`);
  expect(after.context.manifest.source?.state, foreignBody.slice(0, 300)).toBe("DENIED");
  expect(JSON.stringify(after).includes(saved.revision.source_digest), "no byte or digest of the foreign draft").toBe(false);
  assertions.push(`F19: the outsider pins the admin's draft → PATCH ${foreign.status()}; the snapshot's source component reads DENIED, no digest of the draft in it`);

  await page.reload();
  await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText("I read what was asked.", { timeout: 60_000 });
  assertions.push("after page.reload() the agent's closing line of the turn comes back from the server");

  writeReceipt({
    test_id: "QE-P17-gateway-reads",
    mapped_requirement_ids: ["QF-GW-03", "QF-GW-04", "QF-GW-06", "QF-GW-08", "QF-GW-11", "QF-GW-13", "QF-GW-17", "QF-GW-18", "QF-GW-20", "QF-GW-27", "QF-GW-36"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin", "cell-outsider"], actor_roles: ["ADMIN", "outsider"], provider_mode: "TEST_ADAPTER",
    assertions, network: [...network.entries, ...oNetwork.entries], canonical_run_refs: [runId],
    persistence_assertion_refs: ["GET /sessions/{id}/activity", "GET /sessions/{id}/snapshot of the outsider", "01 after page.reload()"],
    expected_source_refs: [`GET /quantbt/runs/${runId}/split`, `GET /quantbt/runs/${runId}/execute/replay`, `GET /research/alphas/${alpha}/compare`, "GET /quantbt/runs (Run Library)", "POST /authoring/validations (the person's Check)", "GET /research/quantbt/atlas", "read-only SQL: ai_native.checkpoints TOOL_RESULT of read_capabilities"],
    limitation: "the run is made through Research's routes (setup); the lexical search is compared with the person's reads in QE-P19B-gateway-tools; market.resolve_context succeeds only on fixture or venue bars (R5), so QF-GW-20 is its refusal half; the model is the scripted adapter; the atlas compare covers ids and the head facts named in the assertion, not the other fields of a route, mode or profile row, and not what the atlas leaves out (not_handed); the failed-atlas branch (ENGINE_ATLAS_UNAVAILABLE) and a person who cannot be read are unit only",
  });
  await context.close();
  await outsider.close();
});
