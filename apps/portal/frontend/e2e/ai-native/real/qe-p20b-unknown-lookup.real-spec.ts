/**
 * QF-04-21 (Open Run Library), and what the labelled fault can and cannot reach for QF-04-17 / QF-04-20 (S12-P20). Lane BROWSER_QUANTBT_REAL.
 *
 * Labelled dev-cell fault, the one of QE-P15-dispatch-timeout, the same way: a cell psql session holds `LOCK TABLE research.runs IN EXCLUSIVE MODE` (plain reads pass, writes wait) while the person
 * presses Approve batch on 04. The first node's preflight answers, its run create does not: the command ends OUTCOME_UNKNOWN. That is the only state this fault can make: the 503 `retry_after` state
 * (WAITING_RESOURCE) comes from the preflight step (classify.ts:83), before the write the fault blocks, so the spec asserts the attempt carries a preflight token, no retry_after and never that state.
 *
 * How the lookup becomes unavailable: Reconcile looks up by intent (BR-14, not published), then replays the same intent if it may. The person's Pause dispatch closes the replay (reconcile.service.ts:347),
 * so the next Reconcile asks the command lookup. A3-D (U-R1, DX-450): the cell binds the real lookup, so inside the preflight TTL it answers UNKNOWN
 * `INTENT_OPEN_UNTIL_PREFLIGHT_EXPIRY` with the deadline, and 04 draws `lookup open · … until <time> · reconcile again after it` with Open Run Library;
 * `LOOKUP_UNAVAILABLE_BR14` is left only to a deployment without a lookup (unit-tested, a3dReconcileRefusal.test.tsx). A batch is used because Pause dispatch exists only there, and because
 * Resume then lets the same Reconcile settle the command: an OUTCOME_UNKNOWN past the preflight TTL would count as the actor's active run for good (pacing.service.ts:129) and stop every later dispatch of
 * this shared cell actor. The `finally` block settles the command through the API if the spec fails on the way.
 *
 * Setup through the API (not under test): the registered version, the 2-node batch, the pin. The clicks on 04 are the person's.
 */
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, unitWeight, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const VERSION = `1.51.${Number.parseInt(NONCE, 36) % 100000}`;
const ALPHA_ID = `qe-p20b-unk-${NONCE}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const CELL_SH = join(REPO, "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const TEMPLATE = readFileSync(join(REPO, "packages", "contracts", "ai-native", "templates", "sma_regime_example.py"), "utf8");
const DATA = { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" };
const WINDOWS = { is: { start: "2026-05-01T00:00:00Z", end_exclusive: "2026-07-01T00:00:00Z" }, oos: { start: "2026-07-01T00:00:00Z", end_exclusive: "2026-08-01T00:00:00Z" }, holdout: { start: "2026-08-01T00:00:00Z", end_exclusive: "2026-08-14T00:00:00Z" } };
const LOCK_TAG = `qe_p20b_runs_lock_${NONCE}`;

test.setTimeout(22 * 60_000);

type Outcome = { native_status: number | null; native_code: string | null; retry_after_seconds: number | null } | null;
type Attempt = { ordinal: number; preflight_token: string | null; sent_at_utc_ms?: number | null; outcome: Outcome };
type Reconcile = { method: string; answer: string; reason_code: string | null; run_id: string | null; next_check_not_before_utc_ms?: number | null };
type Command = { command_id: string; state: string; reason_code: string | null; run_id: string | null; seq: number; retry_after_seconds?: number | null; attempts: Attempt[]; reconciles?: Reconcile[] };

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
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

const runsOfAlpha = async () => Number(await psql(`SELECT count(*) FROM research.run_library_rows_v1 WHERE alpha_id = '${ALPHA_ID}'`));
const shortRun = (id: string) => id.slice(0, 13);
const dockReconcile = (page: Page) => page.locator("[data-reconcile-actions]").getByRole("button", { name: "Reconcile", exact: true });
const tab = (page: Page, name: string) => page.getByRole("complementary", { name: "Agent" }).getByRole("tab", { name, exact: true });

test("QE-P20B-unknown-lookup: under the labelled fault a node ends OUTCOME_UNKNOWN; with the replay closed Reconcile answers the open lookup with its deadline (A3-D) and 04 draws Open Run Library; the fault never reaches the 503 retry_after state", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const persistence: string[] = [];

  /* Setup (API, not under test). */
  await page.goto(`${ROOT}/start`);
  await send(page, `QE-P20B ${NONCE}: a batch whose first create gets no clean answer.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  await expect.poll(async () => (await getJson(context, `${API}/sessions/${sessionId}/snapshot`)).axes.task, { timeout: 180_000 }).toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
  const made = await postJson(context, "/drafts", { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: sessionId, idempotency_key: `p20b-u-draft-${NONCE}` });
  const saved = await postJson(context, `/drafts/${made.draft_id}/revisions`, { expected_head_revision_id: made.head.revision_id,
    source_text: unitWeight(TEMPLATE).replace('"version": "1.0.0"', `"version": "${VERSION}"`).replace('"""Minimal valid imported alpha', `"""QE-P20B ${NONCE} · minimal valid imported alpha`), idempotency_key: `p20b-u-save-${NONCE}` });
  const validation = await postJson(context, "/authoring/validations", { draft_id: made.draft_id, revision_id: saved.revision.revision_id, expected_source_digest: saved.revision.source_digest, session_id: sessionId, idempotency_key: `p20b-u-check-${NONCE}` });
  expect(validation.outcome).toBe("PASS");
  const registered = await postJson(context, "/authoring/registrations", { validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, alpha_id: ALPHA_ID, idempotency_key: `p20b-u-reg-${NONCE}` });
  const source = { kind: "REGISTERED_ALPHA_VERSION", alpha_id: ALPHA_ID, alpha_version_id: registered.alpha_version_id, digest: validation.source_digest };
  const created = await postJson(context, "/experiments", { session_id: sessionId, question: `QE-P20B ${NONCE}: unknown outcome`, idempotency_key: `p20b-u-exp-${NONCE}` });
  const experimentId = created.experiment.experiment_id as string;
  const pinsA = { fast: 10, slow: 40, gate: { decimal: "0.002" } };
  const pinsB = { fast: 12, slow: 40, gate: { decimal: "0.002" } };
  const plan = await postJson(context, `/experiments/${experimentId}/plans`, { expected_head_plan_revision_id: null, idempotency_key: `p20b-u-plan-${NONCE}`,
    spec: { kind: "FIXED_WINDOW_BATCH", data: DATA, random_seed: 7, baseline_config_key: "a", window_sets: [{ window_key: "w1", windows: WINDOWS }], configs: [{ config_key: "a", source, pins: pinsA, label: "a" }, { config_key: "b", source, pins: pinsB, label: "b" }], reuse: [], dispatch_order: null, derive_from: null } });
  expect(plan.compilation_status).toBe("READY_TO_APPROVE");
  const snap0 = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snap0.context.revision, pin: [{ ref_kind: "EXPERIMENT", ref: experimentId }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  expect(await runsOfAlpha()).toBe(0);
  assertions.push(`setup (API, not under test): ${sessionId}; ${ALPHA_ID} registered; 2-node batch ${experimentId}, plan ${plan.plan_revision_id}; runs of the alpha before: 0 (cell psql, read-only)`);

  /* The labelled fault. */
  const holder = spawn("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-c",
    `BEGIN; LOCK TABLE research.runs IN EXCLUSIVE MODE; SELECT pg_sleep(420) /* ${LOCK_TAG} */;`], { stdio: "ignore" });
  let released = false;
  const release = async () => {
    if (released) return;
    released = true;
    await psql(`SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE query LIKE '%${LOCK_TAG}%' AND pid <> pg_backend_pid()`).catch(() => "");
    holder.kill();
  };
  let commandId = "";
  try {
  try {
    await expect.poll(async () => psql(`SELECT count(*) FROM pg_locks l JOIN pg_class c ON c.oid = l.relation JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'research' AND c.relname = 'runs' AND l.mode = 'ExclusiveLock' AND l.granted`), { timeout: 60_000 }).toBe("1");
    assertions.push("labelled dev-cell fault: a cell psql session holds LOCK TABLE research.runs IN EXCLUSIVE MODE (granted; reads pass, writes wait), as QE-P15-dispatch-timeout");

    await page.goto(`${ROOT}/verify/${sessionId}`);
    const approve = page.locator("[data-header-cta] button[data-cta='Approve batch']").or(page.locator("[data-action-id='experiments.approve'] button")).first();
    await expect(approve).toBeEnabled({ timeout: 60_000 });
    const clickedAt = Date.now();
    await approve.click();
    const commandOf = async (): Promise<string> => (((await getJson(context, `${API}/experiments/${experimentId}`)).head_nodes as { command: { command_id: string } | null }[]).find((node) => node.command)?.command?.command_id ?? "");
    await expect.poll(async () => { commandId = await commandOf(); return commandId; }, { timeout: 120_000, intervals: [1_000] }).toMatch(/\S/);
    let command = await getJson<Command>(context, `${API}/commands/${commandId}`);
    await expect.poll(async () => { command = await getJson<Command>(context, `${API}/commands/${commandId}`); return command.state; }, { timeout: 150_000, intervals: [2_000] }).toBe("OUTCOME_UNKNOWN");
    assertions.push(`04 Approve batch → command ${commandId} OUTCOME_UNKNOWN after ${Math.round((Date.now() - clickedAt) / 1000)} s (reason ${command.reason_code ?? "none"}, run ${command.run_id ?? "null"})`);

    /* What the fault can reach: a create without a clean answer, not the quota state. */
    const sentAttempt = command.attempts.find((attempt) => attempt.preflight_token !== null);
    expect(sentAttempt, JSON.stringify(command.attempts).slice(0, 400)).toBeTruthy();
    expect(command.attempts.map((attempt) => attempt.outcome?.retry_after_seconds ?? null).every((value) => value === null)).toBe(true);
    expect(command.retry_after_seconds ?? null).toBeNull();
    expect(command.state).not.toBe("WAITING_RESOURCE");
    assertions.push(`what this fault reaches: the preflight answered (token on attempt ${sentAttempt!.ordinal}), the run create answered ${sentAttempt!.outcome?.native_status ?? "no status"} ${sentAttempt!.outcome?.native_code ?? "no code"}, retry_after_seconds null on every attempt and on the command, state OUTCOME_UNKNOWN, never WAITING_RESOURCE: a 503 with retry_after comes from the preflight step, before the write this fault blocks`);

    await expect(page.locator("[data-reconcile-actions]")).toBeVisible({ timeout: 60_000 });
    // A3 closing 2: the batch attention row draws its own Reconcile for the same command (DX-471: same affordance); the person's is the dock's.
    await expect(dockReconcile(page)).toBeVisible({ timeout: 120_000 });
    expect(await page.getByRole("button", { name: "Retry dispatch" }).count(), "no retry offered while the outcome is unknown").toBe(0);
    await expect(page.getByRole("button", { name: "Open Run Library" })).toHaveCount(0);
    expect(await runsOfAlpha(), "no run while the create waits").toBe(0);
    await expect(page.locator("[data-lookup-unavailable]")).toHaveCount(0);
    assertions.push("while the lock holds, before the person's Reconcile: 04 offers Reconcile only; no lookup-unavailable line, no Open Run Library, no Retry dispatch; runs of the alpha 0");

    /* The person's Pause dispatch closes the replay; the next Reconcile has nothing left to ask. */
    await tab(page, "Activity").click();
    const pause = page.locator("button[data-action-id='experiments.pause_dispatch']");
    await expect(pause).toBeEnabled({ timeout: 60_000 });
    await pause.click();
    await expect(page.locator("[data-control-ack]")).toContainText("PAUSED", { timeout: 30_000 });
    await tab(page, "Conversation").click();
    command = await getJson<Command>(context, `${API}/commands/${commandId}`);
    /* Q-08 (VerifyProbe): 04 reconciles by itself up to three times after the unknown outcome; when one of those answered FOUND before the
       person's click (closing 4: "admitted … after reconcile · RUN_ID_VERIFY" on 04 while the Pause landed), the person's Reconcile is withdrawn
       and the open-lookup half of this spec has nothing to click. That run proves the automatic path instead; the half is named in the receipt. */
    let reconcileBody: { reconcile: Reconcile } | undefined;
    let reconciled: Awaited<ReturnType<Page["waitForResponse"]>> | null = null;
    let autoSettled = false;
    /* The person's click and Q-08 race: a click that finds the button gone re-reads the command; a settled command takes the automatic branch. */
    const settleDeadline = Date.now() + 90_000;
    for (;;) {
      if (command.state !== "OUTCOME_UNKNOWN") {
        autoSettled = true;
        const auto = command.reconciles?.at(-1) ?? null;
        expect(auto, `the command left OUTCOME_UNKNOWN (${command.state}) without a reconcile receipt`).toBeTruthy();
        assertions.push(`Q-08 automatic reconcile settled the command before the person's click: ${command.state} via ${JSON.stringify(auto).slice(0, 200)}; the open-lookup half (deadline on the person's Reconcile) was not exercised this run`);
        test.info().annotations.push({ type: "half-not-shown", description: "open lookup answered by Q-08 before the person's Reconcile" });
        reconcileBody = { reconcile: auto as Reconcile };
        break;
      }
      const answered = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/commands/${commandId}/reconcile`), { timeout: 60_000 }).catch(() => null);
      const clicked = await dockReconcile(page).click({ timeout: 5_000 }).then(() => true, () => false);
      if (clicked) {
        reconciled = await answered;
        expect(reconciled, "the person's Reconcile posted").not.toBeNull();
        reconcileBody = await reconciled!.json();
        expect(reconciled!.status(), JSON.stringify(reconcileBody).slice(0, 300)).toBeLessThan(300);
        break;
      }
      expect(Date.now() < settleDeadline, "neither the person's Reconcile nor Q-08 settled the command within 90 s").toBe(true);
      await page.waitForTimeout(2_000);
      command = await getJson<Command>(context, `${API}/commands/${commandId}`);
    }
    const receipt = reconcileBody!.reconcile as Reconcile;
    if (autoSettled) {
      assertions.push(`open-lookup half not shown this run: Q-08 answered ${receipt.answer} (${receipt.method}) before the person's Reconcile; the deadline line and Open Run Library are proven when the lookup stays open`);
    } else {
      // A3-D U-R1 (DX-450): the bound command lookup answers an open intent with its deadline, not BR-14.
      expect([receipt.method, receipt.answer, receipt.reason_code]).toEqual(["COMMAND_LOOKUP", "UNKNOWN", "INTENT_OPEN_UNTIL_PREFLIGHT_EXPIRY"]);
      expect(typeof receipt.next_check_not_before_utc_ms).toBe("number");
      const openLine = /^lookup open · a sent request may still be admitted until \S+ · reconcile again after it$/;
      await expect(page.locator("[data-lookup-unavailable]")).toHaveText(openLine, { timeout: 30_000 });
      const openLibrary = page.getByRole("button", { name: "Open Run Library" }).or(page.getByRole("link", { name: "Open Run Library" })).first();
      await expect(openLibrary).toBeVisible();
      await expect(openLibrary).toHaveAttribute("title", /never linked by time/);
      command = await getJson<Command>(context, `${API}/commands/${commandId}`);
      expect(command.state).toBe("OUTCOME_UNKNOWN");
      expect(command.run_id).toBeNull();
      assertions.push(`Activity › Pause dispatch (the person) → PAUSED; Reconcile → ${reconciled!.status()} method ${receipt.method}, answer ${receipt.answer}, reason ${receipt.reason_code}; 04 says "${((await page.locator("[data-lookup-unavailable]").textContent()) ?? "").trim()}" and draws Open Run Library; GET command still OUTCOME_UNKNOWN, run null`);

      /* Open Run Library: the control the row names. */
      await page.reload();
      await expect(page.locator("[data-lookup-unavailable]")).toHaveText(openLine, { timeout: 60_000 });
      await expect(openLibrary).toBeVisible({ timeout: 30_000 });
      persistence.push(`after page.reload() of 04 under the fault: the open-lookup line and Open Run Library are drawn again from the command's stored reconcile receipt; GET /commands/${commandId} agrees`);
      const library = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&limit=5`);
      /* The Run Library's status chips are COMPLETED / RUNNING / QUEUED / FAILED / CANCELLED (RunLibrary.tsx STATUS_CHIPS): a run the authority has
         admitted but no worker has claimed yet (READY) is not among its rows (closing 4 rerun: "77 of 77 runs match" with 78 runs; finding F78 for the
         Research owner). The row this spec looks for is the newest run the Library can show. */
      const shown = new Set(["COMPLETED", "RUNNING", "QUEUED", "FAILED", "CANCELLED"]);
      const newest = ((library.items ?? []) as { run_id: string; status?: string }[]).filter((item) => !item.status || shown.has(item.status)).map((item) => item.run_id);
      expect(newest.length).toBeGreaterThan(0);
      await openLibrary.click();
      await page.waitForURL(/\/research\/quantbt\/runs(\?|$)/, { timeout: 60_000 });
      await expect(page.locator("main")).toContainText(shortRun(newest[0]!), { timeout: 60_000 });
      expect((await page.locator("main").textContent()) ?? "").not.toContain(ALPHA_ID);
      assertions.push(`Open Run Library (the person) → ${new URL(page.url()).pathname}; the page lists ${newest[0]}, the newest row of GET /quantbt/runs with a status the Library shows (F78: a READY run is not listed); no row of ${ALPHA_ID}, as runs of the alpha 0 says; never linked by time`);
      await page.goBack();
      await expect(page.locator("[data-lookup-unavailable]")).toHaveText(openLine, { timeout: 60_000 });
      assertions.push("browser Back → 04 with the same line");
    }
  } finally {
    await release();
  }
  assertions.push("the lock session ended (labelled fault over)");

  /* The person resumes and reconciles: the same intent, inside the preflight TTL, settles the command. */
    await tab(page, "Activity").click();
    const resume = page.locator("button[data-action-id='experiments.resume_dispatch']");
    await expect(resume).toBeEnabled({ timeout: 60_000 });
    await resume.click();
    await expect(page.locator("[data-control-ack]")).toContainText(/RESUMED|ACTIVE/, { timeout: 30_000 });
    await tab(page, "Conversation").click();
    let command = await getJson<Command>(context, `${API}/commands/${commandId}`);
    const deadline = Date.now() + 120_000;
    while (command.state === "OUTCOME_UNKNOWN" && Date.now() < deadline) {
      const button = dockReconcile(page);
      /* Q-08 (VerifyProbe): after Resume 04 reconciles by itself up to three times (2 s, 5 s, 15 s); when that settles the command first the
         dock withdraws Reconcile (closing 3: ADMITTED "after reconcile" while this loop waited for the button). Re-read instead of waiting. */
      if (!(await button.isEnabled({ timeout: 5_000 }).catch(() => false))) {
        await page.waitForTimeout(2_000);
        command = await getJson<Command>(context, `${API}/commands/${commandId}`);
        continue;
      }
      const answer = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(`/commands/${commandId}/reconcile`), { timeout: 60_000 }).catch(() => null);
      /* Q-08 again: the dock may withdraw the button between the probe and the click; a click that finds nothing re-reads the command. */
      const clicked = await button.click({ timeout: 5_000 }).then(() => true, () => false);
      if (!clicked) {
        await page.waitForTimeout(2_000);
        command = await getJson<Command>(context, `${API}/commands/${commandId}`);
        continue;
      }
      await answer;
      await page.waitForTimeout(3_000);
      command = await getJson<Command>(context, `${API}/commands/${commandId}`);
    }
    expect(command.state).toBe("ADMITTED");
    expect(command.run_id).toMatch(/^rrun_[0-9a-f]{32}$/);
    expect(await runsOfAlpha(), "exactly one run for the alpha").toBe(1);
    assertions.push(`Resume dispatch, Reconcile (the person) → ADMITTED ${command.run_id} by the same intent; runs of the alpha 1`);
    await expect.poll(async () => (await getJson(context, `/api/v1/research/runs/${command.run_id}/progress`)).current?.effective_status, { timeout: 10 * 60_000, intervals: [5_000] }).toMatch(/^(COMPLETED|FAILED|CANCELLED)$/);
    assertions.push(`the run reached its end (the actor's pacing slot is free for the other agents on this cell)`);
    persistence.push(`GET /commands/${commandId} after the fault: ADMITTED ${command.run_id}; research.run_library_rows_v1 holds one run for ${ALPHA_ID}`);
    writeReceipt({
      test_id: "QE-P20B-unknown-lookup",
      mapped_requirement_ids: ["QF-04-21"],
      lane: "BROWSER_QUANTBT_REAL",
      status: test.info().errors.length === 0 ? "PASS" : "FAIL",
      actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
      assertions, network: network.entries, canonical_run_refs: command.run_id ? [command.run_id] : [],
      persistence_assertion_refs: persistence,
      expected_source_refs: [`GET ${API}/commands/{id}`, "POST commands/{id}/reconcile answer", "GET /quantbt/runs (Run Library)", "research.run_library_rows_v1 count for the alpha (cell psql, read-only)"],
      limitation: "labelled fault (table lock in the cell database, as QE-P15-dispatch-timeout) plus the person's Pause dispatch, which closes the replay: this is how an open lookup (A3-D) was reached inside the preflight TTL, on a batch; LOOKUP_UNAVAILABLE_BR14 needs a deployment without a lookup. It does not reach QF-04-17 / QF-04-20's 503 retry_after state (WAITING_RESOURCE), which needs a refused preflight. Setup through the API. Open › , Read past evidence and Review setup are in QE-P19C-open-progress and QE-P19C-dock-run-stop",
    });
  } finally {
    /* Whatever failed above: never leave an OUTCOME_UNKNOWN command behind on this shared actor (cleanup, API, not under test). */
    await release();
    if (commandId) {
      const last = await context.request.get(`${API}/commands/${commandId}`);
      const stuck = last.ok() ? ((await last.json()) as Command) : null;
      if (stuck?.state === "OUTCOME_UNKNOWN") {
        const detail = await getJson(context, `${API}/experiments/${experimentId}`);
        if (detail.dispatch_control?.state === "PAUSED") {
          await context.request.post(`${API}/experiments/${experimentId}/controls`, { headers: await headers(context), data: { control: "RESUME_DISPATCH", expected_control_seq: detail.dispatch_control.seq, idempotency_key: randomUUID() } });
        }
        await page.waitForTimeout(5_000);
        const again = (await (await context.request.get(`${API}/commands/${commandId}`)).json()) as Command;
        await context.request.post(`${API}/commands/${commandId}/reconcile`, { headers: await headers(context), data: { expected_command_seq: again.seq, idempotency_key: randomUUID() } });
      }
    }
  }
  await context.close();
});
