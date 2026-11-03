/**
 * A3-D U-R1 / F36 (BR-14/63, DX-393): an OUTCOME_UNKNOWN past the preflight TTL is settled by the product, on the same intent, never under a new key. Lane BROWSER_QUANTBT_REAL.
 *
 * Labelled dev-cell fault, the one of QE-P15-dispatch-timeout and QE-P20B-unknown-lookup: a cell psql session holds `LOCK TABLE research.runs IN EXCLUSIVE MODE` while the person presses Approve batch on
 * 04, so the first node's create gets no clean answer and the command ends OUTCOME_UNKNOWN. The lock is then released and the person pauses dispatch, which closes the replay: from here nothing re-sends.
 * The spec waits past the preflight TTL of the sent token and only reads (GET command, the page's own polling). The read path asks the Research intent lookup (scoped, under the intent lock): either
 * the intent is bound (FOUND → ADMITTED with that run, verified by its requested spec) or every sent token is expired with no binding (proven NOT_ADMITTED → FAILED_BEFORE_ADMISSION, budget refunded,
 * slot released). Both are decisive; which one the cell reaches depends on whether the blocked create committed after the lock went. The spec asserts the one it reached against the canonical run count
 * of the alpha (cell psql, read-only), and that the person never pressed Reconcile.
 *
 * Then the person resumes dispatch and presses Run the rest (no continuation runs here), and the next node is sent: the pacing slot the unknown held is free. Setup through the API (not under test).
 */
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.61.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-a3d-ttl-${NONCE}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const CELL_SH = join(REPO, "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const WINDOWS = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, oos: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-08-01T00:00:00Z" }, holdout: { start: "2026-08-01T00:00:00Z", end_exclusive: "2026-08-14T00:00:00Z" } };
const LOCK_TAG = `qe_a3d_runs_lock_${NONCE}`;
const NOT_ADMITTED_LINE = "not admitted · proven at the run source · no run created · slot released";

test.setTimeout(32 * 60_000);

type Attempt = { ordinal: number; preflight_token: string | null; sent_at_utc_ms?: number | null };
type Reconcile = { reconcile_id: string; method: string; answer: string; reason_code: string | null; run_id: string | null };
type Command = { command_id: string; client_intent_id: string; state: string; reason_code: string | null; run_id: string | null; seq: number; attempts: Attempt[]; reconciles?: Reconcile[] };

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });
const psql = async (sql: string) =>
  (await promisify(execFile)("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
    { timeout: 120_000 })).stdout.trim();

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
async function postJson(context: BrowserContext, path: string, data: unknown): Promise<any> {
  const response = await context.request.post(`${API}${path}`, { headers: await headers(context), data });
  expect(response.status(), await response.text()).toBeLessThan(300);
  return response.json();
}
async function send(page: Page, text: string) {
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
}
const runsOfAlpha = async () => Number(await psql(`SELECT count(*) FROM research.run_library_rows_v1 WHERE alpha_id = '${ALPHA_ID}'`));
const tab = (page: Page, name: string) => page.getByRole("complementary", { name: "Agent" }).getByRole("tab", { name, exact: true });
const reconcilesPosted = (network: { entries: { method: string; path: string }[] }) => network.entries.filter((entry) => entry.method === "POST" && entry.path.endsWith("/reconcile")).length;

test("QE-A3D-unknown-past-ttl: an OUTCOME_UNKNOWN past the preflight TTL settles by the intent lookup on a read (ADMITTED with its run, or proven not admitted with no run), on the same intent, without the person's Reconcile; the slot is free for the next node", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];
  const runs: string[] = [];
  let reached = "nothing yet";
  let finished = false;
  let commandId = "";
  let experimentId = "";

  const holder = { proc: null as ReturnType<typeof spawn> | null, released: true };
  const release = async () => {
    if (holder.released) return;
    holder.released = true;
    await psql(`SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE query LIKE '%${LOCK_TAG}%' AND pid <> pg_backend_pid()`).catch(() => "");
    holder.proc?.kill();
  };

  try {
    /* Setup (API, not under test). */
    await page.goto(`${ROOT}/start`);
    await send(page, `QE-A3D ${NONCE}: a batch whose first create gets no clean answer, read past the preflight TTL.`);
    await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
    const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
    await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000 }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
    const made = await postJson(context, "/drafts", { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `a3d-t-draft-${NONCE}` });
    const saved = await postJson(context, `/drafts/${made.draft_id}/revisions`, { expected_head_revision_id: made.head.revision_id,
      source_text: unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-A3D ${NONCE} · minimal valid imported alpha`), idempotency_key: `a3d-t-save-${NONCE}` });
    const validation = await postJson(context, "/authoring/validations", { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `a3d-t-check-${NONCE}` });
    expect(validation.outcome).toBe("PASS");
    const registered = await postJson(context, "/authoring/registrations", { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA_ID, idempotency_key: `a3d-t-reg-${NONCE}` });
    const source = { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA_ID, alpha_version_id: registered.alpha_version_id, digest: validation.source_digest };
    const created = await postJson(context, "/experiments", { session_id: sessionId, question: `QE-A3D ${NONCE}: unknown past TTL`, idempotency_key: `a3d-t-exp-${NONCE}` });
    experimentId = created.experiment.experiment_id as string;
    const plan = await postJson(context, `/experiments/${experimentId}/plans`, { expected_head_plan_revision_id: null, idempotency_key: `a3d-t-plan-${NONCE}`,
      spec: { kind: "FIXED_WINDOW_BATCH", data: DATA, random_seed: 7, baseline_config_key: "a", window_sets: [{ window_key: "w1", windows: WINDOWS }],
        configs: [{ config_key: "a", source, pins: { fast: 10, slow: 40, gate: { decimal: "0.002" } }, label: "a" }, { config_key: "b", source, pins: { fast: 12, slow: 40, gate: { decimal: "0.002" } }, label: "b" }],
        reuse: [], dispatch_order: null, derive_from: null } });
    expect(plan.compilation_status).toBe("READY_TO_APPROVE");
    const snap0 = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
    const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snap0.context.revision, pin: [{ ref_kind: "EXPERIMENT", ref: experimentId }] } });
    expect(pinned.status(), await pinned.text()).toBeLessThan(300);
    expect(await runsOfAlpha()).toBe(0);
    assertions.push(`setup (API, not under test): ${sessionId}; ${ALPHA_ID} registered; 2-node batch ${experimentId}; runs of the alpha before: 0 (cell psql, read-only)`);

    /* The labelled fault. */
    holder.released = false;
    holder.proc = spawn("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-c",
      `BEGIN; LOCK TABLE research.runs IN EXCLUSIVE MODE; SELECT pg_sleep(420) /* ${LOCK_TAG} */;`], { stdio: "ignore" });
    await expect.poll(async () => psql(`SELECT count(*) FROM pg_locks l JOIN pg_class c ON c.oid = l.relation JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'research' AND c.relname = 'runs' AND l.mode = 'ExclusiveLock' AND l.granted`), { timeout: 60_000 }).toBe("1");
    assertions.push("labelled dev-cell fault: a cell psql session holds LOCK TABLE research.runs IN EXCLUSIVE MODE, as QE-P15-dispatch-timeout");

    await page.goto(`${ROOT}/verify/${sessionId}`);
    const approve = page.locator("[data-header-cta] button[data-cta='Approve batch']").or(page.locator("[data-action-id='experiments.approve'] button")).first();
    await expect(approve).toBeEnabled({ timeout: 60_000 });
    await approve.click();
    const commandOf = async (): Promise<string> => (((await getJson(context, `${API}/experiments/${experimentId}`)).head_nodes as { command: { command_id: string } | null }[]).find((node) => node.command)?.command?.command_id ?? "");
    await expect.poll(async () => { commandId = await commandOf(); return commandId; }, { timeout: 120_000, intervals: [1_000] }).toMatch(/\S/);
    /* Closing 2026-11-03: 04 reconciles an unknown by itself (2 s, 5 s, 15 s); under the lock those replays wait and commit
       when it goes, so the run was made by a same-intent replay inside the TTL. The page leaves 04 before the command is
       unknown and comes back only after the settlement; nothing on the page posts a reconcile. */
    await page.goto(`${ROOT}/s/${sessionId}`);
    let command = await getJson<Command>(context, `${API}/commands/${commandId}`);
    await expect.poll(async () => { command = await getJson<Command>(context, `${API}/commands/${commandId}`); return command.state; }, { timeout: 150_000, intervals: [2_000] }).toBe("OUTCOME_UNKNOWN");
    const intent = command.client_intent_id;
    const sent = command.attempts.filter((attempt) => attempt.preflight_token !== null);
    expect(sent.length, JSON.stringify(command.attempts).slice(0, 400)).toBeGreaterThan(0);
    const lastSentAt = Math.max(...sent.map((attempt) => attempt.sent_at_utc_ms ?? 0));
    reached = `command ${commandId} OUTCOME_UNKNOWN, intent ${intent}, ${sent.length} sent attempt(s)`;
    assertions.push(`04 Approve batch (the person) → ${reached}; run ${command.run_id ?? "null"}`);

    /* The replay is closed while the lock still holds (route 13, harness: 04's own Pause would put the page back on 04, which reconciles by itself); then the fault ends. From here nothing re-sends. */
    const held = await getJson(context, `${API}/experiments/${experimentId}`);
    const paused = await context.request.post(`${API}/experiments/${experimentId}/controls`, { headers: await headers(context),
      data: { control: "PAUSE_DISPATCH", expected_control_seq: held.dispatch_control?.seq ?? 0, reason: "QE-A3D: close the replay before the lock goes", idempotency_key: `a3d-t-pause-${NONCE}` } });
    expect(paused.status(), await paused.text()).toBeLessThan(300);
    await expect.poll(async () => (await getJson(context, `${API}/experiments/${experimentId}`)).dispatch_control?.state, { timeout: 30_000 }).toBe("PAUSED");
    await release();
    assertions.push("route 13 PAUSE_DISPATCH (harness, the page off 04) → PAUSED while the lock held, then the lock session ended: the replay is closed, nothing is re-sent by the reconcile path");

    /* Inside the TTL a read asks nothing that could settle it: the command stays OUTCOME_UNKNOWN. */
    command = await getJson<Command>(context, `${API}/commands/${commandId}`);
    if (Date.now() < lastSentAt + 60_000) {
      expect(command.state, "inside the TTL the read leaves the unknown alone").toBe("OUTCOME_UNKNOWN");
      assertions.push("inside the preflight TTL: GET command still OUTCOME_UNKNOWN (no lookup settlement before the sent token can expire)");
    }

    /* Past the TTL: only reads. The page polls, the spec polls GET command. */
    const settleStarted = Date.now();
    await expect.poll(async () => { command = await getJson<Command>(context, `${API}/commands/${commandId}`); return command.state; }, { timeout: 16 * 60_000, intervals: [10_000] }).not.toBe("OUTCOME_UNKNOWN");
    const waited = Math.round((Date.now() - lastSentAt) / 1_000);
    reached = `after ${waited} s from the last send: ${command.state} ${command.reason_code ?? ""} run ${command.run_id ?? "null"}`;
    expect(reconcilesPosted(network), "the person never pressed Reconcile").toBe(0);
    expect(command.client_intent_id, "the same intent, never a new key").toBe(intent);
    const lookup = (command.reconciles ?? []).filter((row) => row.method === "COMMAND_LOOKUP").at(-1);
    expect(lookup, JSON.stringify(command.reconciles ?? []).slice(0, 400)).toBeTruthy();
    expect((command.reconciles ?? []).filter((row) => row.method === "SAME_INTENT_REPLAY"), "no replay re-sent the create").toEqual([]);
    await page.goto(`${ROOT}/verify/${sessionId}`); // back on 04 once the command is settled
    const count = await runsOfAlpha();
    if (command.state === "ADMITTED") {
      expect(lookup!.answer).toBe("FOUND");
      expect(command.run_id).toMatch(/^rrun_[0-9a-f]{32}$/);
      expect(lookup!.run_id).toBe(command.run_id);
      expect(count, "the bound run, and only it").toBe(1);
      runs.push(command.run_id!);
      assertions.push(`past the TTL, by reads only (${Math.round((Date.now() - settleStarted) / 1_000)} s of polling): ADMITTED ${command.run_id} on intent ${intent}; reconcile COMMAND_LOOKUP FOUND with the same run; runs of the alpha 1; no POST reconcile`);
    } else {
      expect([command.state, lookup!.answer]).toEqual(["FAILED_BEFORE_ADMISSION", "CONFIRMED_NOT_ACCEPTED"]);
      expect(command.reason_code).toMatch(/^NOT_ADMITTED_(INTENT_CLOSED|INTENT_HELD_WITHOUT_RUN|INTENT_BOUND_ELSEWHERE)$/);
      expect(command.run_id).toBeNull();
      expect(count, "proven not admitted: no run").toBe(0);
      await tab(page, "Activity").click();
      const row = page.locator("[data-activity-row='verify']").filter({ hasText: "not admitted" }).first();
      await expect(row).toContainText(NOT_ADMITTED_LINE, { timeout: 60_000 });
      await expect(row).toContainText(command.reason_code!, { timeout: 30_000 });
      await tab(page, "Conversation").click();
      assertions.push(`past the TTL, by reads only: FAILED_BEFORE_ADMISSION ${command.reason_code} on intent ${intent}; reconcile COMMAND_LOOKUP CONFIRMED_NOT_ACCEPTED; runs of the alpha 0; 04 Activity row "not admitted" with "${NOT_ADMITTED_LINE}"; no POST reconcile`);
    }
    await page.reload();
    await expect(page.getByRole("button", { name: "Reconcile", exact: true })).toHaveCount(0, { timeout: 60_000 });
    persistence.push(`page.reload() of 04 after the settlement: no Reconcile offered; GET /commands/${commandId} ${command.state}; research.run_library_rows_v1 holds ${count} run(s) for ${ALPHA_ID}`);

    /* The slot is free: the person resumes and the next node is sent. */
    await tab(page, "Activity").click();
    const resume = page.locator("button[data-action-id='experiments.resume_dispatch']");
    await expect(resume).toBeEnabled({ timeout: 60_000 });
    await resume.click();
    await expect(page.locator("[data-control-ack]")).toContainText(/RESUMED|ACTIVE/, { timeout: 30_000 });
    /* Resume sends nothing by itself: the next node is the person's Run the rest (route 12 dispatches one node per request; no continuation was
       started here). A3 closing 2 waited 5 min for a node nobody asked for. While a run of the actor is active the click answers 409
       DISPATCH_PACING_ACTIVE and sends nothing, so the person clicks again. */
    await tab(page, "Conversation").click();
    const runRest = page.locator("[data-run-rest]");
    let next = "";
    let clicks = 0;
    const nextCommand = async () => ((await getJson(context, `${API}/experiments/${experimentId}`)).head_nodes as { command: { command_id: string; state: string; run_id: string | null } | null }[])
      .map((node) => node.command).find((row) => row && row.command_id !== commandId) ?? null;
    await expect.poll(async () => {
      let other = await nextCommand();
      if (other === null && await runRest.isEnabled().catch(() => false)) {
        const answered = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `${API}/experiments/${experimentId}/dispatch`, { timeout: 30_000 }).catch(() => null);
        await runRest.click();
        clicks += 1;
        await answered;
        other = await nextCommand();
      }
      next = other ? `${other.command_id} ${other.state} ${other.run_id ?? ""}` : "";
      return other?.run_id ?? "";
    }, { timeout: 10 * 60_000, intervals: [3_000] }).toMatch(/^rrun_[0-9a-f]{32}$/);
    runs.push(next.split(" ")[2]!);
    assertions.push(`Resume dispatch, then Run the rest (the person, ${clicks} click(s)) → the next node ${next}: the unknown no longer holds the actor's pacing slot`);
    await expect.poll(async () => (await getJson(context, `/api/v1/research/runs/${next.split(" ")[2]}/progress`)).current?.effective_status, { timeout: 10 * 60_000, intervals: [5_000] }).toMatch(/^(COMPLETED|FAILED|CANCELLED)$/);
    finished = true;
  } finally {
    await release();
    if (commandId) {
      const last = await context.request.get(`${API}/commands/${commandId}`);
      const stuck = last.ok() ? ((await last.json()) as Command) : null;
      if (stuck?.state === "OUTCOME_UNKNOWN") {
        const detail = await getJson(context, `${API}/experiments/${experimentId}`);
        if (detail.dispatch_control?.state === "PAUSED") {
          await context.request.post(`${API}/experiments/${experimentId}/controls`, { headers: await headers(context), data: { control: "RESUME_DISPATCH", expected_control_seq: detail.dispatch_control.seq, idempotency_key: randomUUID() } });
        }
        await context.request.post(`${API}/commands/${commandId}/reconcile`, { headers: await headers(context), data: { expected_command_seq: stuck.seq, idempotency_key: randomUUID() } });
        assertions.push("cleanup (API, not under test): the command was still OUTCOME_UNKNOWN; resumed and reconciled through the API");
      }
    }
    writeReceipt({
      test_id: "QE-A3D-unknown-past-ttl",
      mapped_requirement_ids: ["BR-14", "BR-63", "F36", "DX-393"],
      lane: "BROWSER_QUANTBT_REAL",
      status: finished && test.info().errors.length === 0 ? "PASS" : "FAIL",
      actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
      assertions: finished ? assertions : [...assertions, `not finished, last reached: ${reached}`],
      network: network.entries, canonical_run_refs: runs, persistence_assertion_refs: persistence,
      expected_source_refs: [`GET ${API}/commands/{id} (state, reason, intent, reconciles)`, "research.run_library_rows_v1 count for the alpha (cell psql, read-only)", `GET ${API}/experiments/{id}`],
      limitation: "labelled fault (table lock in the cell database, as QE-P15-dispatch-timeout) plus Pause dispatch through route 13 while the page is off 04 (04 reconciles an unknown by itself), so nothing re-sends. Which decisive answer is reached (FOUND or proven not admitted) depends on whether the blocked create committed after the lock went; the spec asserts the one reached against the canonical run count. Setup through the API",
    });
    await context.close();
  }
});
