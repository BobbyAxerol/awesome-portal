/**
 * A4-C · QA-05 / QF-03-16 · one sizing from the template to the run's own records, and what 03's Align does with it (spec 03 §5
 * `Align and re-check`, hi-fi 03 `recover` `sizing notional 1.0 vs 1.5`). Lane BROWSER_QUANTBT_REAL.
 *
 * What it proves, in order:
 *  1. A plan from the default template `sma-regime-example@1.1.0` (weight FIXED 1) carries the weight as the pin row
 *     `parameter_space_overrides.weight` = 1 and `route_params` `{}` (GET plans/{id}: the plan payload); the run 04's
 *     `Approve & run` admits asks for the same row (GET research/runs/{id}/requested-spec, digest equal to the plan's).
 *  2. The run completes with no order refused and fills (Hub `core.execution_refusals`), and its retained OOS observations read the
 *     sizing back: on the first bar the position opens, |accepted_position| × that bar's close = |signal_target| × 2 000 USD
 *     (the runtime pack's weight × alloc_per_trade) within 0.5 %. When the run publishes no OOS observations the receipt is BLOCKED
 *     with that clause, never PASS.
 *  3. A candidate whose source fixes weight 1.5, compared with that run and another seed, is CONFOUNDED on the seed while the
 *     weight is an intended difference and `route_params` is the same. On 03 the card lists the weight as staying different
 *     because the source's contract fixes it (`data-stays-reason=FIXED`), offers no pins group, and `Align and re-check` sends
 *     the baseline's seed with the weight 1.5 untouched; the compiler's answer no longer lists random_seed; 04 opens; nothing is
 *     approved.
 * Setup through the API (labelled): drafts, Check, registration, experiments and pins; the run itself is a person's click on 04.
 * No route is fulfilled or injected; every value is read from the cell's own APIs.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_weight.py"), "utf8");
const FIXED_WEIGHT = '"weight": {"kind": "fixed", "value": 1}';
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const WINDOWS = { is: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-06-08T00:00:00Z" }, oos: { start: "2026-06-08T00:00:00Z", end_exclusive: "2026-06-15T00:00:00Z" }, holdout: { start: "2026-06-15T00:00:00Z", end_exclusive: "2026-06-17T00:00:00Z" } };
const PINS = { fast: 10, slow: 40, gate: { decimal: "0.006" } };
/** The p17 account as the runtime pack 1.2.0 states it (`skills.ts`) and the child builds it (`research_child.py`). */
const ALLOC_PER_WEIGHT_USD = 2_000;

test.setTimeout(50 * 60_000);

type Ref = { ref_kind: string; ref: string };
type Override = { name: string; kind: string; value: unknown };

async function headers(context: BrowserContext) {
  return { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
}

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function patchContext(context: BrowserContext, sessionId: string, body: { pin?: Ref[]; unpin?: Ref[] }) {
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const response = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, ...body } });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

/** Draft from template 1.1.0 → saved revision (version and docstring changed, plus `edit`) → Check → registration. */
async function register(context: BrowserContext, sessionId: string, label: string, edit: (text: string) => string) {
  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.1.0" }, session_id: sessionId, idempotency_key: `a4c-draft-${label}-${NONCE}` } })).json();
  const version = `1.${label === "base" ? 4 : 5}.${Number.parseInt(NONCE, 36) % 100000}`;
  const text = edit(TEMPLATE.replace('"version": "1.0.0"', `"version": "${version}"`).replace('"""Minimal valid imported alpha', `"""QE-A4C ${label} ${NONCE} · minimal valid imported alpha`));
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h, data: { expected_head_revision_id: made.head.revision_id, source_text: text, idempotency_key: `a4c-save-${label}-${NONCE}` } })).json();
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h,
    data: { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `a4c-check-${label}-${NONCE}` } })).json();
  const alphaId = `qe-a4c-${label}-${NONCE}`;
  const registration = await (await context.request.post(`${API}/authoring/registrations`, { headers: h,
    data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: alphaId, idempotency_key: `a4c-reg-${label}-${NONCE}` } })).json();
  expect(registration.alpha_version_id, JSON.stringify(registration)).toMatch(/^av_/);
  return { draftId: made.draft_id as string, source: { kind: "REGISTERED_ALPHA_VERSION", alpha_id: alphaId, alpha_version_id: registration.alpha_version_id as string, digest: validation.source_digest as string } };
}

const weightRow = (rows: Override[] | undefined) => (rows ?? []).find((row) => row.name === "weight") ?? null;

async function completed(context: BrowserContext, runId: string): Promise<string> {
  let status = "";
  await expect.poll(async () => {
    const listed = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&limit=50`);
    status = ((listed.items as { run_id: string; status?: string }[]).find((item) => item.run_id === runId)?.status ?? "") as string;
    return status;
  }, { timeout: 25 * 60_000, intervals: [5_000] }).toMatch(/^(COMPLETED|FAILED|CANCELLED|REJECTED)$/);
  return status;
}

/** The first OOS observation where the position opens from flat, read page by page (at most 20 pages of 200). */
async function firstOpening(context: BrowserContext, runId: string) {
  let cursor: string | null = null;
  let previous: string | null = null;
  for (let page = 0; page < 20; page += 1) {
    const query: string = `window=OOS&limit=200&workspace_id=${workspaceOf("cell-admin")}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const read = await context.request.get(`/api/v1/quantbt/runs/${runId}/windows/observations?${query}`);
    if (read.status() !== 200) return { state: `HTTP ${read.status()}`, row: null };
    const body = await read.json();
    if (body.availability?.state !== "AVAILABLE") return { state: `${body.availability?.state} ${body.availability?.reason_code}`, row: null };
    for (const row of body.rows as { at_utc_ms: number; payload: { accepted_position: string; signal_target: string | null; candle: { close: string } | null } }[]) {
      const position = row.payload.accepted_position;
      if (previous !== null && Number(previous) === 0 && Number(position) !== 0) return { state: "AVAILABLE", row };
      previous = position;
    }
    cursor = body.next_cursor;
    if (!cursor) break;
  }
  return { state: "AVAILABLE · no opening found in the OOS window", row: null };
}

test("QE-A4C-sizing-consistency: the template's weight round-trips plan → run request → the run's own position; 03 says a fixed sizing is not alignable", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page: Page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];
  const runs: string[] = [];
  let missing: string | null = null;

  await page.goto(`${ROOT}/start`);
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-A4C ${NONCE}: sizing round trip.`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const h = await headers(context);

  /* 1 · the plan payload from the template (setup through the API), then the run a person approves on 04. */
  expect(TEMPLATE.includes(FIXED_WEIGHT)).toBe(true);
  const base = await register(context, sessionId, "base", (text) => text);
  const probe = await (await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: sessionId, question: `QE-A4C ${NONCE}: does weight 1 hold 2 000 USD?`,
    spec: { source: base.source, data: DATA, windows: WINDOWS, random_seed: 7, baseline_run_id: null, pins: { ...PINS, weight: 1 } }, idempotency_key: `a4c-probe-${NONCE}` } })).json();
  const plan = await getJson(context, `${API}/plans/${probe.plan_revision.plan_revision_id}`);
  expect(plan.compilation_status).toBe("READY_TO_APPROVE");
  /* The requested spec (research.requested-spec.v1) and its digest are carried by the plan's one node, not by the plan (AiNativePlanNodeSchema; closing 5 read them at the plan level: TypeError). */
  expect(plan.nodes, "a probe plan has one node").toHaveLength(1);
  const requested = plan.nodes[0].requested_spec;
  const requestedDigest: string = plan.nodes[0].requested_spec_digest;
  expect(weightRow(requested.parameter_space_overrides)).toEqual({ name: "weight", kind: "pin", value: 1 });
  expect(requested.route_params).toEqual({});
  assertions.push(`plan ${plan.plan_revision_id} (template 1.1.0, weight FIXED 1): requested_spec parameter_space_overrides.weight = ${JSON.stringify(weightRow(requested.parameter_space_overrides))}, route_params {} , ${plan.compilation_status}`);

  await patchContext(context, sessionId, { pin: [{ ref_kind: "EXPERIMENT", ref: probe.experiment.experiment_id }] });
  await page.goto(`${ROOT}/verify/${sessionId}`);
  const cta = page.locator("[data-header-cta] button").first();
  await expect(cta).toHaveText("Approve & run", { timeout: 60_000 });
  await cta.click();
  const runCell = page.locator("[data-result='run_id'] .v");
  await expect(runCell).toHaveText(/^rrun_[0-9a-f]{32}$/, { timeout: 300_000 });
  const runId = (await runCell.textContent())!.trim();
  runs.push(runId);
  const asked = await getJson(context, `/api/v1/research/runs/${runId}/requested-spec`);
  expect(asked.requested_spec_digest).toBe(requestedDigest);
  expect(weightRow(asked.requested_spec.parameter_space_overrides)).toEqual({ name: "weight", kind: "pin", value: 1 });
  assertions.push(`04 Approve & run → ${runId}; GET research/runs/${runId}/requested-spec digest = plan node's ${requestedDigest.slice(0, 16)}…, weight row 1`);

  /* 2 · the run's own records read the sizing back. */
  expect(await completed(context, runId)).toBe("COMPLETED");
  let hub = null as null | { readiness: string; core: { execution_refusals?: { state: string; rejected_orders: string | null; filled_bars: string | null } } };
  await expect.poll(async () => {
    const answer = await context.request.get(`/api/v1/quantbt/runs/${runId}/evidence`);
    hub = answer.status() === 200 ? await answer.json() : null;
    return hub?.readiness ?? "";
  }, { timeout: 5 * 60_000, intervals: [5_000] }).toMatch(/^(COMPLETE|PARTIAL)$/);
  const refusals = hub!.core.execution_refusals;
  expect(refusals?.state).toBe("PUBLISHED");
  expect(refusals?.rejected_orders).toBe("0");
  expect(Number(refusals?.filled_bars)).toBeGreaterThan(0);
  assertions.push(`Hub core.execution_refusals PUBLISHED: rejected_orders 0, filled_bars ${refusals?.filled_bars} (weight 1 × 2 000 USD is inside the 60 000 USD margin)`);
  const opening = await firstOpening(context, runId);
  if (opening.row === null || opening.row.payload.candle === null || opening.row.payload.signal_target === null) {
    missing = `the run's OOS observations do not read the sizing back (${opening.state}${opening.row ? " · candle or signal_target not published" : ""}); the position unit is proven only by the A3-C known-input probe`;
    assertions.push(`native sizing read: ${missing}`);
  } else {
    const notional = Math.abs(Number(opening.row.payload.accepted_position)) * Number(opening.row.payload.candle.close);
    const target = Math.abs(Number(opening.row.payload.signal_target)) * ALLOC_PER_WEIGHT_USD;
    expect(Math.abs(Number(opening.row.payload.signal_target))).toBe(1);
    expect(Math.abs(notional - target) / target).toBeLessThan(0.005);
    assertions.push(`OOS observation at ${opening.row.at_utc_ms}: accepted_position ${opening.row.payload.accepted_position} × close ${opening.row.payload.candle.close} = ${notional.toFixed(2)} USD vs |signal_target ${opening.row.payload.signal_target}| × ${ALLOC_PER_WEIGHT_USD} = ${target} USD`);
  }

  /* 3 · a candidate whose source fixes weight 1.5, against that run and another seed; the 03 card. */
  const candidate = await register(context, sessionId, "candidate", (text) => text.replace(FIXED_WEIGHT, '"weight": {"kind": "fixed", "value": 1.5}'));
  await patchContext(context, sessionId, { unpin: [{ ref_kind: "EXPERIMENT", ref: probe.experiment.experiment_id }] });
  const made = await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: sessionId, question: `QE-A4C ${NONCE}: candidate sized 1.5`,
    spec: { source: candidate.source, data: DATA, windows: WINDOWS, random_seed: 8, baseline_run_id: runId, pins: { ...PINS, weight: { decimal: "1.5" } } }, idempotency_key: `a4c-candidate-${NONCE}` } });
  expect(made.status(), await made.text()).toBeLessThan(300);
  const created = await made.json();
  const experimentId = created.experiment.experiment_id as string;
  const head = created.plan_revision as { plan_revision_id: string; comparability: { status: string; same_axes: string[]; intended_differences: string[]; uncontrolled_differences: string[] } | null };
  expect(head.comparability?.status).toBe("CONFOUNDED");
  expect(head.comparability?.uncontrolled_differences).toContain("random_seed");
  expect(head.comparability?.intended_differences).toContain("parameter_space_overrides.weight");
  expect(head.comparability?.same_axes).toContain("route_params");
  await patchContext(context, sessionId, { pin: [{ ref_kind: "EXPERIMENT", ref: experimentId }, { ref_kind: "DRAFT", ref: candidate.draftId }] });
  assertions.push(`setup (API): ${experimentId} plan ${head.plan_revision_id} CONFOUNDED vs ${runId}: uncontrolled [${head.comparability?.uncontrolled_differences.join(", ")}], intended [${head.comparability?.intended_differences.join(", ")}], route_params same`);

  await page.goto(`${ROOT}/refine/${sessionId}`);
  await expect(page.locator("[data-screen='03 Refine Candidate']")).toBeVisible();
  const card = page.locator("[data-card='confounded']");
  await expect(card).toBeVisible({ timeout: 60_000 });
  const fixed = card.locator("[data-stays-reason='FIXED']");
  await expect(fixed).toContainText("parameter_space_overrides.weight", { timeout: 60_000 });
  await expect(fixed).toContainText("fixed by the source's contract · changes only with the source bytes, never through a probe pin");
  await expect(card.locator("[data-align-group='pins']")).toHaveCount(0);
  await expect(card.locator("[data-align-group='random_seed']")).toBeChecked();
  await expect(card).toContainText("seed 7", { timeout: 30_000 });
  assertions.push(`03 card: ${((await fixed.textContent()) ?? "").trim()}; no pins group; seed offered from the baseline (7)`);

  const approvalsBefore = network.entries.filter((entry) => entry.method === "POST" && /\/approvals$/.test(entry.path)).length;
  const compiled = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/experiments/${experimentId}/plans`, { timeout: 120_000 });
  await card.locator("[data-matched-go]").click();
  const answer = await compiled;
  expect(answer.status(), await answer.text()).toBeLessThan(300);
  const sent = answer.request().postDataJSON();
  expect(sent.spec.random_seed).toBe(7);
  expect(sent.spec.pins).toEqual({ ...PINS, weight: { decimal: "1.5" } });
  const matched = await answer.json();
  expect(matched.comparability?.uncontrolled_differences ?? []).not.toContain("random_seed");
  expect(matched.comparability?.intended_differences ?? []).toContain("parameter_space_overrides.weight");
  await page.waitForURL(new RegExp(`/verify/${sessionId}`), { timeout: 30_000 });
  expect(network.entries.filter((entry) => entry.method === "POST" && /\/approvals$/.test(entry.path)).length).toBe(approvalsBefore);
  assertions.push(`Align and re-check → one POST plans: seed 7 from the baseline, weight 1.5 untouched → ${matched.plan_revision_id} ${matched.compilation_status}, comparability ${matched.comparability?.status}, weight still intended; 04 opened; no approval`);
  await page.reload();
  expect((await getJson(context, `${API}/experiments/${experimentId}`)).experiment.head_plan_revision_id).toBe(matched.plan_revision_id);
  persistence.push(`page.reload() of 04: GET experiments/${experimentId} head ${matched.plan_revision_id}`);

  writeReceipt({
    test_id: "QE-A4C-sizing-consistency",
    mapped_requirement_ids: ["QF-03-16"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length > 0 ? "FAIL" : missing ? "BLOCKED" : "PASS",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: runs, persistence_assertion_refs: persistence,
    expected_source_refs: ["GET plans/{id} requested_spec", "GET research/runs/{id}/requested-spec", "GET quantbt/runs/{id}/evidence core.execution_refusals",
      "GET quantbt/runs/{id}/windows/observations (OOS)", "POST experiments/{id}/plans request and answer"],
    limitation: missing ?? "a declared (non-fixed) sizing pin aligned through the pins group is unit-tested only (a3iMatchedPlan.test.tsx, sizing.consistency.test.ts); one run on one symbol",
  });
  await context.close();
});
