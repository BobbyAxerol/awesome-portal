/**
 * QE-T032 (timeout after send → UNKNOWN → reconcile, no blind retry), on the cell (A2 §17; S12-P15). Lane BROWSER_QUANTBT_REAL.
 *
 * Labelled dev-cell fault: a cell psql session holds `LOCK TABLE research.runs IN EXCLUSIVE MODE` (plain reads still pass,
 * writes wait) while the person presses Approve & run on 04. The dispatch's preflight answers; its run create was sent and
 * no clean answer comes back (on the cell Research answered `RESEARCH_RUN_PRODUCER_UNAVAILABLE` a few seconds after the send
 * while its insert waited; a create past `AI_NATIVE_DISPATCH_TIMEOUT_MS` ends the same way), so the command ends
 * OUTCOME_UNKNOWN: sent, outcome not known. While the lock holds, 04 says the outcome is unknown, reconciles at the run source on its own
 * (at most three lookups) and then offers only Reconcile and the Run Library, never a second dispatch; no run exists for the
 * alpha. The lock is released: the create that was waiting commits. The spec then records how the command learns the run
 * (the late answer of the same create, or the person's Reconcile) and checks the invariant: exactly one run for the alpha,
 * the command's run, one dispatch request in the page's network log; 04 after reload names that run.
 *
 * Setup through the API (not under test, A2 §11.3): the template draft registered as a DRAFT version of a new alpha, the probe
 * experiment, the pin. The lookup by command identity after the preflight TTL is Research's (R1, BR-14 / BR-63); inside the
 * TTL the consumer's own answers are unit-tested (`ai-native-dispatch.spec.ts`, `ai-native-experiments-faults.spec.ts`).
 */
import { execFile, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.31.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-p15t-${NONCE}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const CELL_SH = join(REPO, "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const WINDOWS = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, oos: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-08-01T00:00:00Z" }, holdout: { start: "2026-08-01T00:00:00Z", end_exclusive: "2026-08-14T00:00:00Z" } };
const LOCK_TAG = `qe_p15_runs_lock_${NONCE}`;

test.setTimeout(40 * 60_000);

type Command = { command_id: string; state: string; reason_code: string | null; run_id: string | null; seq: number };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });
const psql = async (sql: string) =>
  (await promisify(execFile)("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
    { timeout: 120_000 })).stdout.trim();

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
  expect((await posted).status()).toBeLessThan(300);
}

const runsOfAlpha = async () => Number(await psql(`SELECT count(*) FROM research.run_library_rows_v1 WHERE alpha_id = '${ALPHA_ID}'`));

test("QE-P15-dispatch-timeout: a run create sent without a clean answer (timeout / 5xx after send) leaves the command OUTCOME_UNKNOWN; 04 reconciles and never dispatches again; after the source answers there is exactly one run, the command's", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  /* Setup (API, not under test). */
  await page.goto(`${ROOT}/start`);
  await send(page, `QE-P15 ${NONCE}: a probe whose create times out.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000 }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  const h = await headers(context);
  const made = await (await context.request.post(`${API}/drafts`, { headers: h, data: { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p15t-draft-${NONCE}` } })).json();
  const saved = await (await context.request.post(`${API}/drafts/${made.draft_id}/revisions`, { headers: h,
    data: { expected_head_revision_id: made.head.revision_id, source_text: unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-P15 ${NONCE} · minimal valid imported alpha`), idempotency_key: `p15t-save-${NONCE}` } })).json();
  const validation = await (await context.request.post(`${API}/authoring/validations`, { headers: h,
    data: { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `p15t-check-${NONCE}` } })).json();
  expect(validation.outcome, JSON.stringify(validation).slice(0, 300)).toBe("PASS");
  const registration = await context.request.post(`${API}/authoring/registrations`, { headers: h,
    data: { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA_ID, idempotency_key: `p15t-reg-${NONCE}` } });
  expect(registration.status(), await registration.text()).toBeLessThan(300);
  const versionId = (await registration.json()).alpha_version_id as string;
  const probe = await context.request.post(`${API}/experiments`, { headers: h, data: { session_id: sessionId, question: `QE-P15 ${NONCE}: timeout after send.`,
    spec: { source: { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA_ID, alpha_version_id: versionId, digest: validation.source_digest }, data: DATA, windows: WINDOWS, random_seed: 42,
      baseline_run_id: null, pins: { fast: 10, slow: 40, gate: { decimal: "0.004" } } }, idempotency_key: `p15t-probe-${NONCE}` } });
  expect(probe.status(), await probe.text()).toBeLessThan(300);
  const experimentId = (await probe.json()).experiment.experiment_id as string;
  const snap0 = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: h, data: { expected_revision: snap0.context.revision, pin: [{ ref_kind: "EXPERIMENT", ref: experimentId }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  expect(await runsOfAlpha()).toBe(0);
  assertions.push(`setup (API, not under test): ${sessionId}; DRAFT ${versionId} of ${ALPHA_ID}; probe ${experimentId} pinned; runs of the alpha before: 0 (cell psql, read-only)`);

  /* The fault: writes to research.runs wait. */
  const holder = spawn("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-c",
    `BEGIN; LOCK TABLE research.runs IN EXCLUSIVE MODE; SELECT pg_sleep(900) /* ${LOCK_TAG} */;`], { stdio: "ignore" });
  const release = async () => { await psql(`SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE query LIKE '%${LOCK_TAG}%' AND pid <> pg_backend_pid()`).catch(() => ""); holder.kill(); };
  let commandId = "";
  let firstDispatches = 0;
  const dispatchRequests = () => network.entries.filter((entry) => entry.method === "POST" && /\/commands\/[^/]+\/(dispatch|retry)$/.test(entry.path)).length;
  try {
    await expect.poll(async () => psql(`SELECT count(*) FROM pg_locks l JOIN pg_class c ON c.oid = l.relation JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'research' AND c.relname = 'runs' AND l.mode = 'ExclusiveLock' AND l.granted`), { timeout: 60_000 }).toBe("1");
    assertions.push("labelled dev-cell fault: a cell psql session holds LOCK TABLE research.runs IN EXCLUSIVE MODE (granted; reads pass, writes wait)");

    await page.goto(`${ROOT}/verify/${sessionId}`);
    const cta = page.locator("[data-header-cta] button").first();
    await expect(cta).toHaveText("Approve & run", { timeout: 60_000 });
    const clickedAt = Date.now();
    await cta.click();
    await expect.poll(async () => { commandId = (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes?.node?.command_id ?? ""; return commandId; }, { timeout: 60_000 }).toMatch(/\S/);
    let command = await getJson<Command>(context, `${API}/commands/${commandId}`);
    await expect.poll(async () => { command = await getJson<Command>(context, `${API}/commands/${commandId}`); return command.state; }, { timeout: 150_000, intervals: [2_000] }).toBe("OUTCOME_UNKNOWN");
    firstDispatches = dispatchRequests();
    assertions.push(`04 Approve & run → command ${commandId} OUTCOME_UNKNOWN after ${Math.round((Date.now() - clickedAt) / 1000)} s (reason ${command.reason_code ?? "none"}, run ${command.run_id ?? "null"})`);

    /* While the source has not answered: unknown on 04, automatic lookups, then Reconcile only; no run, no second dispatch. */
    await expect(page.locator("[data-reconcile-actions]")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("button", { name: "Reconcile", exact: true })).toBeVisible({ timeout: 90_000 });
    const reconcilesWhileLocked = network.entries.filter((entry) => entry.method === "POST" && /\/commands\/[^/]+\/reconcile$/.test(entry.path)).length;
    expect(await page.getByRole("button", { name: "Retry dispatch" }).count(), "no retry offered while the outcome is unknown").toBe(0);
    expect(await runsOfAlpha(), "no run while the create waits").toBe(0);
    command = await getJson<Command>(context, `${API}/commands/${commandId}`);
    expect(command.state).toBe("OUTCOME_UNKNOWN");
    const unknownText = (await page.locator("[data-reconcile-actions]").innerText()).replace(/\s+/g, " ").slice(0, 240);
    assertions.push(`while the lock holds: 04 reconcile row "${unknownText}"; ${reconcilesWhileLocked} automatic reconcile request(s), then only Reconcile${await page.locator("[data-lookup-unavailable]").count() > 0 ? " and Open Run Library" : ""}; no Retry dispatch; runs of the alpha 0; command still OUTCOME_UNKNOWN`);
  } finally {
    await release();
  }
  assertions.push("the lock session ended (labelled fault over): the waiting create may commit");

  /* After the source answers. */
  let command = await getJson<Command>(context, `${API}/commands/${commandId}`);
  const lateDeadline = Date.now() + 60_000;
  while (command.state === "OUTCOME_UNKNOWN" && Date.now() < lateDeadline) { await page.waitForTimeout(3_000); command = await getJson<Command>(context, `${API}/commands/${commandId}`); }
  let path = command.state === "OUTCOME_UNKNOWN" ? "" : "the late answer of the same create";
  if (command.state === "OUTCOME_UNKNOWN") {
    const answer = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/commands/${commandId}/reconcile`));
    await page.getByRole("button", { name: "Reconcile", exact: true }).click();
    const reconciled = await answer;
    path = `the person's Reconcile (${reconciled.status()})`;
    await expect.poll(async () => { command = await getJson<Command>(context, `${API}/commands/${commandId}`); return command.state; }, { timeout: 60_000 }).not.toBe("OUTCOME_UNKNOWN");
  }
  const runs = Number(await runsOfAlpha());
  const dispatches = dispatchRequests();
  assertions.push(`after the release: command ${command.state} (${command.reason_code ?? "no reason"}) run ${command.run_id ?? "null"} via ${path}; runs of the alpha ${runs}; dispatch / retry requests from the page ${dispatches} (${firstDispatches} by the Approve & run click itself)`);
  expect(command.state).toBe("ADMITTED");
  expect(command.run_id).toMatch(/^rrun_[0-9a-f]{32}$/);
  expect(runs, "exactly one run for the alpha").toBe(1);
  expect(Number(await psql(`SELECT count(*) FROM research.run_library_rows_v1 WHERE alpha_id = '${ALPHA_ID}' AND run_id = '${command.run_id}'`))).toBe(1);
  expect(firstDispatches, "at most the click's own dispatch").toBeLessThanOrEqual(1);
  expect(dispatches, "the page never sent a second dispatch").toBe(firstDispatches);

  await page.reload();
  await expect(page.locator("[data-result='run_id'] .v")).toHaveText(command.run_id!, { timeout: 120_000 });
  await expect.poll(async () => (await getJson(context, `/api/v1/research/runs/${command.run_id}/progress`)).current?.effective_status, { timeout: 15 * 60_000, intervals: [5_000] }).toBe("COMPLETED");
  const library = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&alpha=${ALPHA_ID}&limit=10`);
  const listed = ((library.items ?? []) as { run_id: string }[]).map((item) => item.run_id);
  expect(listed).toEqual([command.run_id]);
  assertions.push(`04 after page.reload() names run ${command.run_id}; the run COMPLETED; Run Library for ${ALPHA_ID} lists exactly that run`);

  writeReceipt({
    test_id: "QE-P15-dispatch-timeout",
    mapped_requirement_ids: ["QE-T032"],
    lane: "BROWSER_QUANTBT_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: command.run_id ? [command.run_id] : [],
    persistence_assertion_refs: [`GET /ai-native/commands/${commandId} through the fault`, "research.run_library_rows_v1 count for the alpha (cell psql, read-only)", "04 after page.reload()", "GET /quantbt/runs?alpha= (Run Library)"],
    expected_source_refs: [`GET /research/runs/{run}/progress`, "GET /quantbt/runs?alpha= (Run Library)"],
    limitation: "the unknown outcome is made by a table lock in the cell database (labelled fault): Research answered 5xx after the send, the 30 s timeout itself is unit-tested (ai-native-dispatch.spec.ts); the lookup by command identity after the preflight TTL is Research's (R1); setup through the API",
  });
  await context.close();
});
