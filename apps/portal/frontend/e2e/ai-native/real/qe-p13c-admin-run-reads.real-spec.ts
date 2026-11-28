/**
 * S12-P13 · p13c · the agent's reads of real QuantBT runs as `cell-admin` (role ADMIN, the runs' owner), with `cell-researcher`
 * (member) and `cell-outsider` (non-member) for the cross-user negatives. Model inference is the scripted TEST_ADAPTER through the
 * real gateway. Serial tests on one admin context:
 *
 *  1. QE-P13c-T066-run-packs (QE-T066, lane Q): one new imported probe run made from a template draft (02 setup → 04 Approve & run by
 *     the person); with that draft and its run pinned, an AUTHORING attempt on 03 is compiled with the imported runtime pack; with the
 *     run and only its alpha version pinned (no draft) no pack is guessed; with an existing COMPLETED built-in Delta run and the Delta
 *     alpha pinned, the built-in pack. Each run is read back (requested spec, progress): its alpha binding and execution profile are the
 *     route the pack names.
 *  2. QE-P13c-T052-diagnose (QE-T052, A+D): with the new alpha and its run pinned, `scenario:diagnose` on 02 (ANALYSIS) reaches
 *     research.diagnose through the gateway: a REAL receipt at the server's profile read, the attempt compiled with the skill that names
 *     the tool (packs-manifest), the arguments the guidance names; an intent the guidance never names is refused TOOL_ARGUMENTS_INVALID;
 *     on 03 (AUTHORING, not offered) the call is refused typed.
 *  3. QE-P13c-T062-T070-run-reads (QE-T062 D+Q, QE-T070 Q): with a COMPLETED built-in run (sealed hub: COMPLETE, revision, ETag) and its
 *     alpha pinned, read_context / read_more / read_evidence on 01: every receipt names the pinned run / alpha / requested lane, typed
 *     outcomes, values compared with GET /research/runs/{id}/progress, /requested-spec and /quantbt/runs/{id}/evidence; the evidence card
 *     on screen = the server's hub. Then the evidence cache path (research.read_evidence, not causal): read, the member's and the
 *     outsider's agents ask for the same run inside the cache age (refused, nothing of the admin's revision / ETag in their sessions),
 *     read again: the same revision and ETag as a live read, never stale, never another actor's.
 *
 * Setup through the API (labelled "setup (API, not under test)"): the draft, its saved revision, validation and registration, the
 * probe experiment and every context pin (the adapter reads pinned refs only). Lane BROWSER_QUANTBT_REAL.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, workspaceOf, writeReceipt, type NetworkLog } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.31.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-p13c-${NONCE}`;
const BUILTIN_ALPHA = "delta-rsi-polynomial-alpha";
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const MANIFEST = JSON.parse(readFileSync(join(REPO, "packages", "contracts", "ai-native", "evals", "packs-manifest.v1.json"), "utf8")) as {
  packs: { ref: string; kind: string; digest: string; required_tools: string[]; applies_to: { task_kinds: string[]; route: string | null; condition: string } }[];
};
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const WINDOWS = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, oos: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-08-01T00:00:00Z" }, holdout: { start: "2026-08-01T00:00:00Z", end_exclusive: "2026-08-14T00:00:00Z" } };
/** ResearchDiagnoseArgumentsSchema (gateway/diagnose.args.ts) fields and DIAGNOSTIC_INTENTS default of the scripted scenario. */
const DIAGNOSE_FIELDS = ["alpha_id", "intent", "run_ids", "baseline_run_id", "experiment_id", "hypothesis_id"];

test.describe.configure({ mode: "serial" });
test.setTimeout(45 * 60_000);

type Ref = { ref_kind: string; ref: string };
type Card = { kind: string; operation_id?: string; group?: string; source_kind?: string; ref?: Record<string, string>; complete?: boolean; continuation?: string | null; truncated?: boolean; row_count?: number;
  absence?: { code: string } | null; run_id?: string; workspace_id?: string; revision?: string | null; etag?: string | null; readiness?: string; availability?: { state: string }; as_of_utc_ms?: number; read_at_utc_ms?: number;
  data?: { dataset_id: string | null; symbol: string | null; timeframe: string | null } };
type ActivityEvent = { sequence: number; type: string; task_id: string | null; payload: { tool_call_id?: string; name?: string; outcome?: string; summary?: string | null; failure_code?: string | null; card?: Card } };
type AttemptContext = { instruction_pack_ref: string; skill_refs: string[]; runtime_pack_ref: string | null; tool_subset_ref: string };
type Usage = { tasks: { task_id: string; attempts: { attempt_id: string; context?: AttemptContext }[] }[] };

let context: BrowserContext;
let page: Page;
let network: NetworkLog;
let newRun = "";
let versionId = "";
let builtinRun = "";

test.beforeAll(async ({ browser }) => {
  context = await signedIn(browser, "cell-admin");
  page = await context.newPage();
  network = observe(page);
});

test.afterAll(async () => {
  await context.close();
});

async function headers(ctx: BrowserContext = context) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(ctx) };
}
async function getJson<T = any>(path: string, ctx: BrowserContext = context): Promise<T> {
  const response = await ctx.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
const snapshotOf = (sessionId: string, ctx: BrowserContext = context) => getJson(`${API}/sessions/${sessionId}/snapshot`, ctx);

async function patchContext(sessionId: string, body: { pin?: Ref[]; unpin?: Ref[] }, ctx: BrowserContext = context) {
  const snapshot = await snapshotOf(sessionId, ctx);
  const response = await ctx.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(ctx), data: { expected_revision: snapshot.context.revision, ...body } });
  return { status: response.status(), text: await response.text() };
}
async function pin(sessionId: string, refs: Ref[], ctx: BrowserContext = context) {
  const answer = await patchContext(sessionId, { pin: refs }, ctx);
  expect(answer.status, answer.text).toBeLessThan(300);
}

async function send(p: Page, text: string): Promise<string> {
  await expect(p.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await p.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = p.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await p.getByRole("button", { name: "Send", exact: true }).click();
  const response = await posted;
  expect(response.status(), await response.text().catch(() => "")).toBeLessThan(300);
  const body = await response.json();
  return (body.task?.task_id ?? body.receipt?.task?.task_id ?? body.first_turn?.task?.task_id ?? "") as string;
}

async function settled(sessionId: string, ctx: BrowserContext = context) {
  await expect.poll(async () => (await snapshotOf(sessionId, ctx)).axes.task, { timeout: 300_000, intervals: [1_000] }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
}

/** One message, then a new AGENT turn on screen and the server's task axis settled. */
async function sendAndSettle(p: Page, ctx: BrowserContext, sessionId: string, text: string): Promise<string> {
  const tab = p.getByRole("tab", { name: "Conversation" }).first();
  if ((await tab.count()) > 0) await tab.click();
  const turns = p.locator("[data-turn][data-role='AGENT']");
  const before = await turns.count();
  const taskId = await send(p, text);
  await expect.poll(async () => turns.count(), { timeout: 300_000 }).toBeGreaterThan(before);
  await settled(sessionId, ctx);
  return taskId;
}

async function startOn(p: Page, screen: "start" | "write", text: string, build = false): Promise<string> {
  await p.goto(`${ROOT}/${screen}`);
  if (build) await p.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await send(p, text);
  await p.waitForURL(/\/(s|write)\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  return /\/(ses_[a-z2-7]{20})$/.exec(p.url())![1]!;
}

async function activity(sessionId: string, after = 0, ctx: BrowserContext = context): Promise<ActivityEvent[]> {
  const out: ActivityEvent[] = [];
  let cursor = after;
  for (let n = 0; n < 40; n += 1) {
    const body = await getJson(`${API}/sessions/${sessionId}/activity?after_seq=${cursor}&limit=200`, ctx);
    out.push(...((body.items ?? []) as ActivityEvent[]));
    if (!body.has_more || body.next_after_seq === null || body.next_after_seq === undefined) break;
    cursor = body.next_after_seq as number;
  }
  return out;
}
const toolsOf = (events: ActivityEvent[], taskId?: string) => events.filter((e) => e.type === "tool.call.completed" && (taskId === undefined || e.task_id === taskId));
const line = (events: ActivityEvent[]) => events.map((e) => `${e.payload.name} ${e.payload.outcome}${e.payload.failure_code ? ` ${e.payload.failure_code}` : ""}`).join("; ");

async function contextOf(sessionId: string, taskId: string): Promise<AttemptContext> {
  const usage = await getJson<Usage>(`${API}/sessions/${sessionId}/usage`);
  const attempt = usage.tasks.find((task) => task.task_id === taskId)?.attempts.at(-1);
  expect(attempt?.context, `attempt context of ${taskId}`).toBeTruthy();
  return attempt!.context!;
}
const pack = (ref: string) => MANIFEST.packs.find((entry) => entry.ref === ref);

function kv(scope: Locator, key: string): Locator {
  return scope.locator(".an-kv").filter({ has: scope.page().locator(".k", { hasText: new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }) }).locator(".v").first();
}

/** The newest COMPLETED built-in Delta run of the admin whose hub is sealed (COMPLETE, revision, ETag, TERMINAL / COMPLETED). */
async function findBuiltinRun(): Promise<string> {
  const library = await getJson(`/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&alpha=${BUILTIN_ALPHA}&limit=20`);
  for (const item of (library.items ?? []) as { run_id: string }[]) {
    const hub = await getJson(`/api/v1/quantbt/runs/${item.run_id}/evidence`);
    if (hub.readiness === "COMPLETE" && hub.revision && hub.etag && hub.lifecycle?.phase === "TERMINAL" && hub.lifecycle?.terminal_outcome === "COMPLETED") return item.run_id;
  }
  return "";
}

/* ================================================================ 1 · QE-T066 */

test("QE-P13c-T066-run-packs: the runtime pack an AUTHORING attempt gets follows the route of the pinned run's source; a run's alpha version alone guesses no pack", async () => {
  const assertions: string[] = [];
  const persistence: string[] = [];
  const sources: string[] = [];

  /* The person opens 02 in Build mode; setup (API) registers a template draft as a DRAFT version and prepares one probe. */
  const s1 = await startOn(page, "write", `QE-P13c ${NONCE}: one imported probe, then the packs of its route.`, true);
  await settled(s1);
  const h = await headers();
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: s1, idempotency_key: `p13c-draft-${NONCE}` } })).json();
  expect(made.draft_id, JSON.stringify(made).slice(0, 300)).toMatch(/^dft_/);
  const draftId = made.draft_id as string;
  const saved = await (await context.request.post(`${API}/drafts/${draftId}/revisions`, { headers: h,
    data: { expected_head_revision_id: made.head.revision_id, source_text: unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-P13c ${NONCE} · minimal valid imported alpha`), idempotency_key: `p13c-save-${NONCE}` } })).json();
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h,
    data: { draft_id: draftId, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: s1, idempotency_key: `p13c-check-${NONCE}` } })).json();
  expect(validation.outcome, JSON.stringify(validation).slice(0, 300)).toBe("PASS");
  const registration = await context.request.post(`${API}/authoring/registrations`, { headers: h,
    data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA_ID, idempotency_key: `p13c-reg-${NONCE}` } });
  expect(registration.status(), await registration.text()).toBeLessThan(300);
  versionId = (await registration.json()).alpha_version_id as string;
  const probe = await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: s1, question: `QE-P13c ${NONCE}: an imported probe whose run decides the route.`,
    spec: { source: { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA_ID, alpha_version_id: versionId, digest: validation.source_digest }, data: DATA, windows: WINDOWS, random_seed: 42,
      baseline_run_id: null, pins: { fast: 10, slow: 40, gate: { decimal: "0.004" } } }, idempotency_key: `p13c-probe-${NONCE}` } });
  expect(probe.status(), await probe.text()).toBeLessThan(300);
  const experimentId = (await probe.json()).experiment.experiment_id as string;
  await pin(s1, [{ ref_kind: "EXPERIMENT", ref: experimentId }]);
  assertions.push(`setup (API, not under test): 02 session ${s1} (Build, opened by the person); template draft ${draftId} head ${saved.revision.revision_id} (digest ${String(validation.source_digest).slice(0, 19)}…) → validation ${validation.validation_id} PASS → DRAFT ${versionId} of ${ALPHA_ID}; probe ${experimentId} (data ${DATA.dataset_id} ${DATA.symbol} ${DATA.timeframe}, seed 42) pinned`);

  /* 04: the person approves the probe; the run completes. */
  await page.goto(`${ROOT}/verify/${s1}`);
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Approve & run", { timeout: 120_000 });
  const approved = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/experiments\/[^/]+\/approvals$/.test(new URL(r.url()).pathname), { timeout: 120_000 });
  await cta.click();
  const approval = await approved;
  expect(approval.status(), await approval.text().catch(() => "")).toBeLessThan(300);
  const runCell = page.locator("[data-result='run_id'] .v");
  await expect(runCell).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 15 * 60_000 });
  newRun = (await runCell.textContent())!.trim();
  await expect.poll(async () => (await getJson(`/api/v1/research/runs/${newRun}/progress`)).current?.effective_status ?? "", { timeout: 25 * 60_000, intervals: [5_000] }).toBe("COMPLETED");
  await page.reload();
  await expect(runCell).toHaveText(newRun, { timeout: 60_000 });
  persistence.push(`page.reload() on 04 after the run: the run cell reads ${newRun} from the server`);
  assertions.push(`04 Approve & run (the person) → POST approvals ${approval.status()} → run ${newRun}, COMPLETED (GET /research/runs/{id}/progress current.effective_status)`);

  /* The run of that alpha read back: its binding and its execution profile (the imported route's). */
  const spec = await getJson(`/api/v1/research/runs/${newRun}/requested-spec`);
  const progress = await getJson(`/api/v1/research/runs/${newRun}/progress`);
  expect(spec.alpha_id).toBe(ALPHA_ID);
  expect(spec.alpha_version_id).toBe(versionId);
  expect(spec.requested_spec.alpha_binding).toEqual({ alpha_id: ALPHA_ID, alpha_version_id: versionId });
  expect(progress.run.alpha.alpha_version_id).toBe(versionId);
  expect(progress.run.execution_profile_id).toBe("p17.imported-signal-notional.v1");
  sources.push(`GET /research/runs/${newRun}/requested-spec: alpha ${spec.alpha_id} / ${spec.alpha_version_id}, profile ${spec.execution_profile_id}, route ${spec.requested_spec.execution_route}, strategy_id ${String(spec.requested_spec.strategy_id)}; progress: profile ${progress.run.execution_profile_id}, route ${progress.run.execution_route}, status ${progress.current?.effective_status}`);

  /* Control: the run and only its alpha version pinned (no draft) → an AUTHORING attempt on 03 gets no runtime pack (none guessed). */
  await pin(s1, [{ ref_kind: "RUN", ref: newRun }, { ref_kind: "ALPHA_VERSION", ref: versionId }]);
  await page.goto(`${ROOT}/refine/${s1}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible({ timeout: 60_000 });
  const controlTask = await sendAndSettle(page, context, s1, "scenario:general");
  const control = await contextOf(s1, controlTask);
  expect(control.runtime_pack_ref).toBeNull();
  assertions.push(`setup (API): pin RUN ${newRun} + ALPHA_VERSION ${versionId} in ${s1}; 03 scenario:general (AUTHORING task ${controlTask}) → runtime pack null (an imported alpha version names no route: no pack guessed), skills ${control.skill_refs.join(", ")}, subset ${control.tool_subset_ref}`);

  /* Imported route: that run's draft pinned beside the run → the imported runtime pack. */
  await pin(s1, [{ ref_kind: "DRAFT", ref: draftId }]);
  const importedTask = await sendAndSettle(page, context, s1, "scenario:general");
  const imported = await contextOf(s1, importedTask);
  expect(imported.runtime_pack_ref).toBe("runtime:imported_signal_notional_v1:1.2.0"); // A3-C: runtime pack 1.2.0 (DX-449)
  expect(pack(imported.runtime_pack_ref!)?.applies_to.route).toBe("IMPORTED_SIGNAL_NOTIONAL_V1");
  const pinsNow = ((await snapshotOf(s1)).context.pinned_refs ?? []) as Ref[];
  expect(pinsNow.map((ref) => `${ref.ref_kind}:${ref.ref}`)).toEqual(expect.arrayContaining([`RUN:${newRun}`, `DRAFT:${draftId}`]));
  assertions.push(`setup (API): pin DRAFT ${draftId} (the source of ${newRun}); 03 scenario:general (task ${importedTask}) → runtime pack ${imported.runtime_pack_ref} (manifest route IMPORTED_SIGNAL_NOTIONAL_V1, digest ${pack(imported.runtime_pack_ref!)!.digest}); the run read back is ${ALPHA_ID} / ${versionId} on p17.imported-signal-notional.v1 (the imported profile)`);

  /* Built-in route: an existing COMPLETED built-in Delta run of the admin and the Delta alpha pinned. */
  builtinRun = await findBuiltinRun();
  expect(builtinRun, "a COMPLETED built-in Delta run with a sealed hub in the admin's Run Library").toMatch(/^rrun_/);
  const builtinProgress = await getJson(`/api/v1/research/runs/${builtinRun}/progress`);
  expect(builtinProgress.run.alpha.alpha_id).toBe(BUILTIN_ALPHA);
  expect(builtinProgress.run.execution_profile_id).toMatch(/^p04\./);
  expect(builtinProgress.current?.effective_status).toBe("COMPLETED");
  const s2 = await startOn(page, "write", `QE-P13c ${NONCE}: the built-in run's route.`, true);
  await settled(s2);
  await pin(s2, [{ ref_kind: "ALPHA", ref: BUILTIN_ALPHA }, { ref_kind: "RUN", ref: builtinRun }]);
  await page.goto(`${ROOT}/refine/${s2}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible({ timeout: 60_000 });
  const builtinTask = await sendAndSettle(page, context, s2, "scenario:general");
  const builtin = await contextOf(s2, builtinTask);
  expect(builtin.runtime_pack_ref).toBe("runtime:builtin_delta_rsi_v1:1.0.0");
  expect(pack(builtin.runtime_pack_ref!)?.applies_to.route).toBe("BUILTIN_DELTA_RSI_V1");
  expect(builtin.runtime_pack_ref).not.toBe(imported.runtime_pack_ref);
  sources.push(`GET /quantbt/runs?alpha=${BUILTIN_ALPHA} (Run Library) → first sealed COMPLETED run ${builtinRun}; GET /research/runs/${builtinRun}/progress: alpha ${builtinProgress.run.alpha.alpha_id} / ${builtinProgress.run.alpha.alpha_version_id}, profile ${builtinProgress.run.execution_profile_id}, route ${builtinProgress.run.execution_route}, status ${builtinProgress.current?.effective_status}`);
  assertions.push(`02 session ${s2} (Build) + setup (API) pins ALPHA ${BUILTIN_ALPHA} + RUN ${builtinRun}; 03 scenario:general (task ${builtinTask}) → runtime pack ${builtin.runtime_pack_ref} (manifest route BUILTIN_DELTA_RSI_V1, digest ${pack(builtin.runtime_pack_ref!)!.digest}); the run read back is ${BUILTIN_ALPHA} on ${builtinProgress.run.execution_profile_id} (the P04 Delta profile); the imported run's session never got a builtin_* pack and the built-in one never an imported_* pack`);

  /* Persistence: reload, the usage ledger re-read keeps each attempt's pack. */
  await page.reload();
  expect(await contextOf(s1, importedTask)).toEqual(imported);
  expect(await contextOf(s1, controlTask)).toEqual(control);
  expect(await contextOf(s2, builtinTask)).toEqual(builtin);
  persistence.push("page.reload(); GET /ai-native/sessions/{id}/usage re-read: the control, imported and built-in attempts' runtime packs unchanged");

  writeReceipt({
    test_id: "QE-P13c-T066-run-packs",
    mapped_requirement_ids: ["QE-T066"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: [newRun, builtinRun],
    persistence_assertion_refs: persistence,
    expected_source_refs: [...sources, "packages/contracts/ai-native/evals/packs-manifest.v1.json (runtime pack ref, route, digest)", "GET /ai-native/sessions/{id}/usage tasks[].attempts[].context.runtime_pack_ref"],
    limitation: "setup through the API (not under test): draft, saved revision, validation, registration, the probe experiment and every pin; the runtime pack is read from the usage ledger (no screen draws an attempt's runtime pack); the pack follows the session's pins (a DRAFT → imported, the Delta alpha / version → built-in), the run binds the same source and is read back, but the profile → adapter → route mapping itself is the unit test ai-native-s12-p2b-packs.spec.ts (runtimeRouteOfProfile), not readable from the cell",
  });
});

/* ================================================================ 2 · QE-T052 */

test("QE-P13c-T052-diagnose: research.diagnose from a real ANALYSIS task on an alpha with a real run; the guidance's skill and fields match the schema; an unnamed intent and a kind without the tool are refused", async () => {
  test.skip(newRun === "", "test 1 made no run");
  const assertions: string[] = [];
  const persistence: string[] = [];
  const sources: string[] = [];
  const s4 = await startOn(page, "start", `QE-P13c ${NONCE}: diagnose ${ALPHA_ID}.`);
  await settled(s4);
  await pin(s4, [{ ref_kind: "ALPHA", ref: ALPHA_ID }, { ref_kind: "RUN", ref: newRun }]);
  assertions.push(`setup (API, not under test): session ${s4} pins ALPHA ${ALPHA_ID} + RUN ${newRun} (COMPLETED, test 1)`);

  /* 02 (ANALYSIS): the scripted agent calls research.diagnose with the pinned alpha and run. */
  await page.goto(`${ROOT}/write/${s4}`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
  let cursor = (await snapshotOf(s4)).event_cursor as number;
  const diagTask = await sendAndSettle(page, context, s4, "scenario:diagnose");
  await expect(page.locator("main")).toContainText("A diagnosis plan is a reading, not a recorded finding.", { timeout: 120_000 });
  const events = await activity(s4, cursor);
  const diagnosed = toolsOf(events, diagTask).find((e) => e.payload.name === "research.diagnose");
  expect(diagnosed?.payload.outcome, line(toolsOf(events))).toBe("SUCCEEDED");
  const profile = await getJson(`${API}/profiles/${ALPHA_ID}`);
  const expectedRef: Record<string, string> = { alpha_id: ALPHA_ID, ...(profile.profile_revision ? { revision: profile.profile_revision } : {}) };
  expect(diagnosed!.payload.card?.kind).toBe("READ_RECEIPT");
  expect(diagnosed!.payload.card?.source_kind).toBe("REAL");
  expect(diagnosed!.payload.card?.operation_id).toBe("aiNativeProfileGetV1");
  expect(diagnosed!.payload.card?.ref).toEqual(expectedRef);
  const openCount = Math.min(((profile.open_hypotheses ?? []) as unknown[]).length, 8);
  expect(diagnosed!.payload.summary ?? "").toMatch(new RegExp(`^Planned DISCRIMINATING_NEXT_TEST for ${ALPHA_ID.replace(/-/g, "\\-")}: \\d+ retrieval steps, ${openCount} hypothesis pack\\(s\\); nothing recorded$`));
  const diagCard = page.locator("[data-receipt-card][data-source-kind='REAL']").filter({ has: page.locator(".t[title^='research.diagnose']") }).last();
  await expect(diagCard).toBeVisible({ timeout: 60_000 });
  await expect(diagCard).toContainText("aiNativeProfileGetV1");
  await expect(kv(diagCard, "alpha")).toHaveText(ALPHA_ID);
  await expect(kv(diagCard, "revision")).toHaveText(profile.profile_revision ?? "revision not published");
  sources.push(`GET /ai-native/profiles/${ALPHA_ID}: profile_revision ${profile.profile_revision ?? "null"}, ${(profile.observations ?? []).length} observation(s), ${(profile.assessments ?? []).length} assessment(s), ${(profile.decisions ?? []).length} decision(s), ${openCount} open hypothesis(es)`);
  assertions.push(`02 scenario:diagnose (task ${diagTask}) → ${line(toolsOf(events, diagTask))}; READ_RECEIPT REAL aiNativeProfileGetV1 ref ${JSON.stringify(diagnosed!.payload.card?.ref)} = GET /profiles; summary "${diagnosed!.payload.summary}" (${openCount} hypothesis pack(s) = the profile's open hypotheses); 02 receipt card: alpha ${ALPHA_ID}, revision "${profile.profile_revision ?? "revision not published"}"`);

  /* Guidance ↔ schema: the attempt was compiled with a skill that names research.diagnose; the scripted call uses only schema fields. */
  const ctx = await contextOf(s4, diagTask);
  const naming = ctx.skill_refs.filter((ref) => pack(ref)?.required_tools.includes("research.diagnose"));
  expect(naming.length, `a skill naming research.diagnose among ${ctx.skill_refs.join(", ")}`).toBeGreaterThan(0);
  for (const ref of naming) expect(pack(ref)!.applies_to.task_kinds).toContain("ANALYSIS");
  const requested = events.filter((e) => e.task_id === diagTask && /tool\.call\.(requested|started|proposed)/.test(e.type));
  const argKeys = requested.flatMap((e) => Object.keys(((e.payload as Record<string, unknown>).arguments ?? {}) as Record<string, unknown>));
  for (const key of argKeys) expect(DIAGNOSE_FIELDS).toContain(key);
  const exposures = ((await getJson(`${API}/sessions/${s4}/exposures`)).items ?? []) as { operation_id: string; group: string; ref: Record<string, string> }[];
  const profileRows = exposures.filter((row) => row.group === "workspace_profile" && row.ref.alpha_id === ALPHA_ID);
  expect(profileRows.length).toBeGreaterThan(0);
  assertions.push(`guidance: attempt context (ANALYSIS, subset ${ctx.tool_subset_ref}) skills ${ctx.skill_refs.join(", ")}; ${naming.join(", ")} name research.diagnose in packs-manifest required_tools (digest ${naming.map((ref) => pack(ref)!.digest).join(", ")}); the call's argument keys in Activity: ${argKeys.length > 0 ? argKeys.join(", ") : "not published in Activity (the scenario sends alpha_id, intent, run_ids)"} ⊆ ResearchDiagnoseArgumentsSchema; ${profileRows.length} workspace_profile exposure row(s) name ${ALPHA_ID}`);

  /* Fault (scripted, through the real gateway): an intent the guidance does not name → TOOL_ARGUMENTS_INVALID, nothing read. */
  cursor = (await snapshotOf(s4)).event_cursor as number;
  const badTask = await sendAndSettle(page, context, s4, "scenario:diagnose intent=NOT_AN_INTENT");
  const bad = toolsOf(await activity(s4, cursor), badTask).find((e) => e.payload.name === "research.diagnose");
  expect(bad?.payload.outcome).not.toBe("SUCCEEDED");
  expect(bad?.payload.failure_code).toBe("TOOL_ARGUMENTS_INVALID");
  expect(bad?.payload.card).toBeUndefined();
  assertions.push(`fault (scripted model, real gateway): 02 "scenario:diagnose intent=NOT_AN_INTENT" (task ${badTask}) → research.diagnose ${bad?.payload.outcome} ${bad?.payload.failure_code} "${String(bad?.payload.summary ?? "").slice(0, 120)}", no receipt card`);

  /* Fault: on 03 (AUTHORING, the tool not offered there) the same call is refused typed. */
  await page.goto(`${ROOT}/refine/${s4}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible({ timeout: 60_000 });
  cursor = (await snapshotOf(s4)).event_cursor as number;
  const authTask = await sendAndSettle(page, context, s4, "scenario:diagnose");
  const auth = toolsOf(await activity(s4, cursor), authTask).find((e) => e.payload.name === "research.diagnose");
  expect(auth?.payload.outcome).not.toBe("SUCCEEDED");
  expect(String(auth?.payload.failure_code ?? "")).toMatch(/^[A-Z][A-Z0-9_]+$/);
  const authCtx = await contextOf(s4, authTask);
  expect(authCtx.skill_refs.some((ref) => pack(ref)?.required_tools.includes("research.diagnose"))).toBe(false);
  assertions.push(`fault: 03 scenario:diagnose (AUTHORING task ${authTask}, subset ${authCtx.tool_subset_ref}, skills ${authCtx.skill_refs.join(", ")}: none names the tool) → research.diagnose ${auth?.payload.outcome} ${auth?.payload.failure_code}`);

  /* Persistence: reload 02; the diagnose receipt card is drawn again from Activity at the same profile read. */
  await page.goto(`${ROOT}/write/${s4}`);
  await page.reload();
  const again = page.locator("[data-receipt-card][data-source-kind='REAL']").filter({ has: page.locator(".t[title^='research.diagnose']") }).last();
  await expect(again).toBeVisible({ timeout: 60_000 });
  await expect(kv(again, "alpha")).toHaveText(ALPHA_ID);
  persistence.push(`page.reload() of 02: the research.diagnose receipt card is drawn again (alpha ${ALPHA_ID}, revision ${profile.profile_revision ?? "revision not published"}) from GET /activity`);

  writeReceipt({
    test_id: "QE-P13c-T052-diagnose",
    mapped_requirement_ids: ["QE-T052"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: [newRun],
    persistence_assertion_refs: persistence,
    expected_source_refs: [...sources, "GET /ai-native/sessions/{id}/activity (tool.call.completed name / outcome / failure_code / summary / card)", "GET /ai-native/sessions/{id}/usage attempt context skill_refs", "packages/contracts/ai-native/evals/packs-manifest.v1.json required_tools", "GET /ai-native/sessions/{id}/exposures"],
    limitation: "the model is the scripted TEST_ADAPTER (scenario:diagnose), so 'guidance matches schema' is shown as: the attempt carried a published skill naming the tool, the gateway admitted the scenario's schema fields and refused an intent the guidance never names; the skill text itself is checked by the unit test ai-native-s12-p2b-packs.spec.ts:161; pins through the API (setup); the diagnose output (retrieval plan, packs) reaches the model only, the screen shows the receipt card",
  });
});

/* ================================================================ 3 · QE-T062 / QE-T070 */

test("QE-P13c-T062-T070-run-reads: the agent's reads of a COMPLETED run name the right run / alpha / lane / revision; the evidence cache serves no stale and no cross-user answer", async ({ browser }) => {
  if (builtinRun === "") builtinRun = await findBuiltinRun(); // the test also runs alone (--grep): it reuses an existing run
  expect(builtinRun, "a COMPLETED built-in Delta run with a sealed hub in the admin's Run Library").toMatch(/^rrun_/);
  const assertions: string[] = [];
  const persistence: string[] = [];
  const sources: string[] = [];
  const runId = builtinRun;
  const s5 = await startOn(page, "start", `QE-P13c ${NONCE}: read ${runId} page by page.`);
  await settled(s5);
  await pin(s5, [{ ref_kind: "RUN", ref: runId }, { ref_kind: "ALPHA", ref: BUILTIN_ALPHA }]);
  await page.reload();
  assertions.push(`setup (API, not under test): 01 session ${s5} pins RUN ${runId} (COMPLETED built-in) + ALPHA ${BUILTIN_ALPHA}`);

  const spec = await getJson(`/api/v1/research/runs/${runId}/requested-spec`);
  const progress = await getJson(`/api/v1/research/runs/${runId}/progress`);
  const hub0 = await getJson(`/api/v1/quantbt/runs/${runId}/evidence`);
  sources.push(`GET /research/runs/${runId}/requested-spec: digest ${spec.requested_spec_digest}, alpha ${spec.alpha_id} / ${spec.alpha_version_id}, profile ${spec.execution_profile_id}`);
  sources.push(`GET /research/runs/${runId}/progress: status ${progress.current?.effective_status}, profile ${progress.run.execution_profile_id}, ${progress.run.instrument?.symbol} ${progress.run.instrument?.timeframe}, spec digest ${progress.run.requested_spec_digest}`);
  sources.push(`GET /quantbt/runs/${runId}/evidence: readiness ${hub0.readiness}, revision ${hub0.revision}, etag ${hub0.etag}, availability ${hub0.availability?.state}, ${hub0.series?.length} series, lifecycle ${hub0.lifecycle?.phase}/${hub0.lifecycle?.terminal_outcome}`);
  expect(progress.run.requested_spec_digest).toBe(spec.requested_spec_digest);

  /* QE-T062: read_context and read_more on 01 (CHAT: every read offered). */
  const reads: ActivityEvent[] = [];
  for (const [scenario, closing] of [["scenario:read_context", "I read what is pinned; one page is not the whole ledger."], ["scenario:read_more", "I read the pinned refs page by page."]] as const) {
    const cursor = (await snapshotOf(s5)).event_cursor as number;
    const task = await sendAndSettle(page, context, s5, scenario);
    await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText(closing, { timeout: 120_000 });
    const done = toolsOf(await activity(s5, cursor), task);
    reads.push(...done);
    assertions.push(`01 ${scenario} (task ${task}, subset ${(await contextOf(s5, task)).tool_subset_ref}) → ${line(done)}`);
  }
  expect(reads.length).toBeGreaterThan(10);
  const mismatches: string[] = [];
  const cardLines: string[] = [];
  for (const event of reads) {
    const { name, outcome, failure_code: code, card, summary } = event.payload;
    if (outcome !== "SUCCEEDED") {
      if (!/^[A-Z][A-Z0-9_]+$/.test(String(code ?? ""))) mismatches.push(`${name}: untyped failure ${String(code)}`);
      continue;
    }
    if (!card) continue;
    const ref = card.ref ?? {};
    if (ref.run_id !== undefined && ref.run_id !== runId) mismatches.push(`${name}: run ${ref.run_id}`);
    if (ref.alpha_id !== undefined && ref.alpha_id !== BUILTIN_ALPHA) mismatches.push(`${name}: alpha ${ref.alpha_id}`);
    if (ref.lane !== undefined && ref.lane !== "HISTORICAL") mismatches.push(`${name}: lane ${ref.lane}`);
    if (card.source_kind !== "REAL") mismatches.push(`${name}: source ${card.source_kind}`);
    if (card.complete && card.continuation) mismatches.push(`${name}: complete with a continuation`);
    if (card.complete === false && !/NOT complete|not complete|not read|absence/.test(summary ?? "")) mismatches.push(`${name}: partial read summarised as complete ("${summary}")`);
    if (card.complete === true && /NOT complete/.test(summary ?? "")) mismatches.push(`${name}: complete read summarised as partial`);
    cardLines.push(`${name} ${card.operation_id} ref ${JSON.stringify(ref)} complete ${card.complete}${card.row_count !== undefined ? ` rows ${card.row_count}` : ""}${card.continuation ? " continuation" : ""}`);
    /* The receipt card on screen for this call (drawn from the same Activity event). */
    const shown = page.locator(`[data-receipt-card='${event.payload.tool_call_id}']`).last();
    if ((await shown.count()) > 0 && card.kind === "READ_RECEIPT") {
      await expect(shown).toContainText(card.operation_id!);
      if (ref.run_id) await expect(kv(shown, "run")).toHaveText(runId);
      await expect(shown).toContainText(card.complete && !card.truncated ? "complete read" : "partial read");
    }
  }
  expect(mismatches, mismatches.join(" | ")).toEqual([]);
  /* Values against the expected sources. */
  const bundle = reads.find((e) => e.payload.name === "research.read_evidence_bundle" && e.payload.outcome === "SUCCEEDED");
  if (bundle) expect(bundle.payload.summary ?? "").toContain(`readiness ${hub0.readiness}`);
  const runSpec = reads.find((e) => e.payload.name === "research.read_run_spec");
  expect(runSpec?.payload.outcome).toBe("SUCCEEDED");
  expect(runSpec?.payload.summary ?? "").toContain(`requested spec of ${runId}`);
  expect(runSpec?.payload.summary ?? "").not.toContain(": not read");
  const alphaRead = reads.find((e) => e.payload.name === "research.read_alpha" && e.payload.outcome === "SUCCEEDED");
  if (alphaRead) expect(alphaRead.payload.summary ?? "").toContain(BUILTIN_ALPHA);
  assertions.push(`QE-T062 receipts (${cardLines.length} cards): ${cardLines.join(" · ")}; every card names run ${runId} / alpha ${BUILTIN_ALPHA} / lane HISTORICAL where it names one, source REAL, complete ⇔ no continuation and the summary says NOT complete otherwise; failures typed; read_run_spec "${runSpec?.payload.summary}" (= the stored requested spec ${spec.requested_spec_digest.slice(0, 16)}…, progress digest equal); read_evidence_bundle "${bundle?.payload.summary ?? "not succeeded"}" (hub readiness ${hub0.readiness})`);

  /* QE-T062 / QE-T070: research.read_evidence twice; between them the member's and the outsider's agents ask for the same run. */
  const evidenceRead = async (tag: string, sessionId: string) => {
    const cursor = (await snapshotOf(sessionId)).event_cursor as number;
    const task = await sendAndSettle(page, context, sessionId, `scenario:read_evidence run=${runId}`);
    await expect(page.locator("[data-turn][data-role='AGENT']").last()).toContainText(`Evidence of ${runId}`, { timeout: 120_000 });
    const event = toolsOf(await activity(sessionId, cursor), task).find((e) => e.payload.name === "research.read_evidence");
    expect(event?.payload.outcome, `${tag}: ${event?.payload.failure_code}`).toBe("SUCCEEDED");
    const card = event!.payload.card!;
    const live = await getJson(`/api/v1/quantbt/runs/${runId}/evidence`);
    expect(card.kind).toBe("EVIDENCE");
    expect(card.run_id).toBe(runId);
    expect(card.workspace_id).toBe(workspaceOf("cell-admin"));
    expect(card.revision).toBe(live.revision);
    /* Finding (S12-P13, p13c run 1): the agent's hub read (no PortalUser, claims NOT_READ) carries a full-Hub ETag other than the
       person's GET /quantbt/runs/{id}/evidence of the same revision; recorded, compared between the agent's own reads below. */
    expect(card.etag).toMatch(/^W\/"/);
    expect(card.readiness).toBe(live.readiness);
    expect(card.availability?.state).toBe(live.availability.state);
    const shown = page.locator(`[data-evidence-card='${runId}']`).last();
    await expect(shown).toBeVisible({ timeout: 60_000 });
    await expect(shown).toContainText(`readiness ${live.readiness}`);
    await expect(kv(shown, "revision")).toHaveText(live.revision);
    await expect(kv(shown, "agent etag")).toHaveText(card.etag!); // A3 (79abbaec, DX-455): the agent's etag is labelled apart from the person's
    await expect(kv(shown, "as of")).toHaveText(new Date(card.as_of_utc_ms!).toISOString());
    await expect(kv(shown, "read at")).toHaveText(new Date(card.read_at_utc_ms!).toISOString());
    sources.push(`${tag}: live GET /quantbt/runs/${runId}/evidence right after: revision ${live.revision}, etag ${live.etag} (the agent's card: ${card.etag}${card.etag === live.etag ? ", equal" : ", DIFFERENT: the agent's read is the claims-free projection"}), readiness ${live.readiness}, as_of ${live.as_of_utc_ms}`);
    return { task, card, live, at: Date.now(), toolCallId: event!.payload.tool_call_id ?? "" };
  };
  const first = await evidenceRead("read 1", s5);
  assertions.push(`01 scenario:read_evidence (task ${first.task}) → EVIDENCE card REAL run ${runId} workspace (admin) revision ${first.card.revision} etag ${first.card.etag} readiness ${first.card.readiness} as_of ${first.card.as_of_utc_ms} read_at ${first.card.read_at_utc_ms}: revision / readiness / availability = the live hub's; etag ${first.card.etag === first.live.etag ? "= the live hub's" : `≠ the person's Evidence Hub etag ${first.live.etag} (finding: the agent reads a claims-free projection of the same revision)`}; the 01 evidence card shows the card's revision, etag, as of, read at`);

  /* Cross-user (inside the cache age): the member and the outsider, each in a session of their own. */
  const crossLines: string[] = [];
  const crossNetworks: NetworkLog["entries"] = [];
  for (const actor of ["cell-researcher", "cell-outsider"] as const) {
    const other = await signedIn(browser, actor);
    const oPage = await other.newPage();
    const oNetwork = observe(oPage);
    const oSession = await startOn(oPage, "start", `QE-P13c ${NONCE}: someone else's run.`);
    await settled(oSession, other);
    const pinTry = await patchContext(oSession, { pin: [{ ref_kind: "RUN", ref: runId }] }, other);
    expect(pinTry.text).not.toContain(String(first.card.revision));
    expect(pinTry.text).not.toContain(String(first.card.etag).slice(3, 30));
    const pinLine = pinTry.status < 300 ? "pin accepted as an opaque ref" : `pin refused ${pinTry.status} ${(() => { try { return JSON.parse(pinTry.text).error?.code ?? ""; } catch { return ""; } })()}`;
    await oPage.reload();
    const oCursor = (await snapshotOf(oSession, other)).event_cursor as number;
    const oTask = await sendAndSettle(oPage, other, oSession, `scenario:read_evidence run=${runId}`);
    const oEvents = await activity(oSession, oCursor, other);
    const oRead = toolsOf(oEvents, oTask).find((e) => e.payload.name === "research.read_evidence");
    expect(oRead, `${actor}: the read reached the gateway`).toBeTruthy();
    expect(oRead!.payload.outcome).not.toBe("SUCCEEDED");
    expect(String(oRead!.payload.failure_code ?? "")).toMatch(/^[A-Z][A-Z0-9_]+$/);
    expect(oRead!.payload.card).toBeUndefined();
    const oText = JSON.stringify(oEvents);
    expect(oText).not.toContain(String(first.card.revision));
    expect(oText).not.toContain(String(first.card.etag).slice(3, 30));
    await expect(oPage.locator("main")).not.toContainText(String(first.card.revision));
    const direct = await other.request.get(`/api/v1/quantbt/runs/${runId}/evidence`);
    const directText = await direct.text();
    expect(direct.status()).toBeGreaterThanOrEqual(400);
    expect(directText).not.toContain(String(first.card.revision));
    const said = ((await oPage.locator("[data-turn][data-role='AGENT']").last().textContent()) ?? "").replace(/\s+/g, " ").trim();
    crossLines.push(`${actor} ${oSession}: ${pinLine}; scenario:read_evidence run=<admin run> → research.read_evidence ${oRead!.payload.outcome} ${oRead!.payload.failure_code}, no card, agent "${said.slice(0, 140)}"; nothing in its Activity or page names the admin's revision / etag; direct GET evidence → ${direct.status()} without the revision`);
    crossNetworks.push(...oNetwork.entries);
    await other.close();
  }
  assertions.push(`cross-user (fault probe: each actor's own scripted read of the admin's run, pins sent through the API): ${crossLines.join(" | ")}`);

  /* Read 2 in a second admin session on 01: the cache key is (workspace, actor, run, revision, scope, cutoff), no session, so the
     same cache path is taken. Defect (S12-P13, p13c runs 2 and 3): a second read_evidence in the SAME session keeps showing read 1's
     card (conversation.ts drops an evidence card whose tool_call_id is already listed; the scripted adapter's ids repeat per step). */
  const s6 = await startOn(page, "start", `QE-P13c ${NONCE}: read ${runId} again.`);
  await settled(s6);
  await pin(s6, [{ ref_kind: "RUN", ref: runId }]);
  await page.reload();
  assertions.push(`setup (API, not under test): second admin session ${s6} on 01 pins RUN ${runId}`);
  const second = await evidenceRead("read 2", s6);
  expect(second.card.revision).toBe(first.card.revision);
  expect(second.card.etag).toBe(first.card.etag);
  expect(second.live.etag).toBe(first.live.etag);
  expect(second.card.read_at_utc_ms).not.toBe(first.card.read_at_utc_ms);
  const served = second.card.as_of_utc_ms === first.card.as_of_utc_ms ? "the same hub as_of as read 1 (served from the sealed cache entry)" : `a newer hub as_of ${second.card.as_of_utc_ms} (read live)`;
  assertions.push(`01 scenario:read_evidence again in ${s6} (task ${second.task}, tool_call_id ${second.toolCallId}, read 1's ${first.toolCallId}, ${Math.round((second.at - first.at) / 1000)} s after read 1, after both foreign reads) → revision ${second.card.revision} = the live hub's, etag ${second.card.etag} = read 1's (the live hub's etag also unchanged: not stale), read_at ${second.card.read_at_utc_ms} (a new read, not the earlier receipt), ${served}; workspace and run unchanged`);

  /* Persistence: reload each session; its evidence card is redrawn from Activity at the same revision and read time. */
  for (const [sessionId, read] of [[s6, second], [s5, first]] as const) {
    await page.goto(`${ROOT}/s/${sessionId}`);
    await page.reload();
    const card = page.locator(`[data-evidence-card='${runId}']`).last();
    await expect(card).toBeVisible({ timeout: 60_000 });
    await expect(kv(card, "revision")).toHaveText(String(read.card.revision));
    await expect(kv(card, "read at")).toHaveText(new Date(read.card.read_at_utc_ms!).toISOString());
    persistence.push(`page.reload() of 01 ${sessionId}: the evidence card of ${runId} redrawn from GET /activity at revision ${read.card.revision}, read at ${new Date(read.card.read_at_utc_ms!).toISOString()}`);
  }
  persistence.push("GET /activity of each foreign session after its read: no admin revision / etag");

  writeReceipt({
    test_id: "QE-P13c-T062-T070-run-reads",
    mapped_requirement_ids: ["QE-T062", "QE-T070"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin", "cell-researcher", "cell-outsider"], actor_roles: ["ADMIN", "USER (member)", "USER (non-member)"], provider_mode: "TEST_ADAPTER",
    assertions, network: [...network.entries, ...crossNetworks], canonical_run_refs: [runId],
    persistence_assertion_refs: persistence,
    expected_source_refs: [...sources, "GET /ai-native/sessions/{id}/activity (tool.call.completed outcome / failure_code / summary / card)"],
    limitation: "pins through the API (setup); the agent is the scripted TEST_ADAPTER, whose scenarios never pass a continuation, so 'all-history pagination' (reading every page of a paged read) is not driven: only the first page per read and the honesty of complete / continuation / NOT complete are asserted; the cache's HIT / MISS / INVALIDATED counters stay in process (not readable from the browser): reuse is inferred only from the hub as_of of the second card, and a revision change of a sealed run cannot be produced on the cell without a write, so invalidation on a new revision is not run (unit ai-native-s11-e1.spec.ts); 'units' of A2's T062 wording is not separately asserted beyond row counts; the agent's evidence card etag differs from the person's Evidence Hub etag of the same revision (recorded as a finding, not asserted equal); read 2 runs in a second admin session because a second read_evidence in one session is not drawn (defect reported, runs p13c-run2 / p13c-run3)",
  });
});
