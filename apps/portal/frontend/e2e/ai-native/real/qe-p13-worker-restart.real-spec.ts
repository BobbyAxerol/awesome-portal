/**
 * QE-T087 (worker-side half) · the separate analysis worker stopped, then restarted mid-job, on the cell (A2 §17; S12-P13).
 * Lane BROWSER_DOMAIN_REAL. Labelled dev-cell faults through `cell.sh compose stop|start|restart ai-native-worker`, as
 * QE-J10 and QE-P12-runner-restart restart control-api; the mid-job fault is `kill` (SIGKILL, a crash) then `start`, because a
 * `restart` waits out the 10 s stop grace (the worker, PID 1, does not act on SIGTERM) and a short job ends inside it.
 *
 * 1. Worker stopped: while its last heartbeat is younger than 30 s a new job is still accepted and waits QUEUED in the
 *    transport (nobody claims it); once the heartbeat is stale a new job is refused typed (503, nothing queued: the session's
 *    analysis list does not grow). Worker started: the jobs queued while it was down are claimed and SUCCEED, and a new
 *    request is accepted and SUCCEEDS.
 * 2. In a second session, worker killed and started again while a job runs (wall budget 20 s): the claimed attempt's process goes away with the container and the
 *    restarted worker never claims it again; the control-api lease sweep fails it typed (FAILED `WORKER_LEASE_EXPIRED`) once
 *    wall + 30 s grace pass, never a stuck RUNNING and no READY artifact. The person presses `Rerun · same binding` on the 02
 *    card: a new attempt SUCCEEDS. A reload reads the server.
 *
 * Setup through the API (not under test, as QE-P12-worker-limits): the jobs (the 02 form has no series field).
 */
import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const CELL_SH = join(REPO, "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const TERMINAL = new Set(["SUCCEEDED", "PARTIAL", "FAILED", "TIMED_OUT", "CANCELLED"]);
const LIGHT = { cpu_ms: 30_000, wall_ms: 60_000, memory_bytes: 536_870_912, output_bytes: 16_777_216 };
const SHORT_WALL = { cpu_ms: 20_000, wall_ms: 20_000, memory_bytes: 536_870_912, output_bytes: 16_777_216 };
const HEAVY = "rolling_std(a, 4000) + rolling_std(a, 3999) + rolling_std(a, 3998) + rolling_std(a, 3997)";

test.setTimeout(25 * 60_000);

const cell = (...args: string[]) => promisify(execFile)("bash", [CELL_SH, "compose", ...args], { timeout: 180_000 });

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

function spec(label: string, expression: string, budget: typeof LIGHT, length: number) {
  return {
    question: `QE-P13 ${NONCE} worker ${label}`, kind: "FORMULA", definition_version: "formula.v1",
    inputs: { binding_ref: null, cursor_from: null, max_bars: null, series: { a: Array.from({ length }, (_, i) => String(((i * 7919) % 1_000) / 10)) }, scalars: {} },
    budget, seed: 7, cutoff_utc_ms: null, labels_allowed: false,
    parameters: { expression, output_name: "spread" },
  };
}

async function create(context: BrowserContext, sessionId: string, label: string, body: ReturnType<typeof spec>) {
  const response = await context.request.post(`${API}/analyses`, {
    headers: { Origin: ORIGIN, "x-portal-csrf": await csrf(context) },
    data: { session_id: sessionId, spec: body, idempotency_key: `p13-worker-${label}-${NONCE}` },
  });
  return { status: response.status(), body: await response.json().catch(() => ({})) as Record<string, any> };
}

type Read = { status: string; attempts: { ordinal: number; status: string; terminal_reason: string | null }[]; artifacts: { state: string }[] };
const read = async (context: BrowserContext, id: string): Promise<Read> => (await context.request.get(`${API}/analyses/${id}`)).json();
const listCount = async (context: BrowserContext, sessionId: string): Promise<number> =>
  ((await (await context.request.get(`${API}/analyses?session_id=${sessionId}`)).json()).items ?? []).length;

test("QE-P13-worker-restart: jobs wait while the worker is down and run when it is back, a stale worker refuses new jobs typed, a crash mid-job fails the attempt typed, Rerun succeeds", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  await page.goto(`${ROOT}/start`);
  await send(page, `QE-P13 ${NONCE}: worker restart.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;

  /* --- 1. worker stopped → typed refusal, nothing queued; started → accepted and SUCCEEDED -------------------------- */
  let stopped = false;
  const queuedWhileDown: string[] = [];
  try {
    await cell("stop", "ai-native-worker");
    stopped = true;
    let refused: { status: number; body: Record<string, any> } | null = null;
    let listedBefore = -1;
    const deadline = Date.now() + 120_000;
    for (let tries = 0; Date.now() < deadline; tries += 1) {
      listedBefore = await listCount(context, sessionId);
      const answer = await create(context, sessionId, `down-${tries}`, spec("down", "a * 2", LIGHT, 64));
      if (answer.status === 503) { refused = answer; break; }
      // Accepted while the last heartbeat was still fresh: it must wait QUEUED (no worker claims it).
      expect(answer.status).toBe(202);
      queuedWhileDown.push((answer.body.analysis_id ?? answer.body.analysis?.analysis_id) as string);
      await page.waitForTimeout(10_000);
    }
    expect(refused, "a create is refused typed once the worker heartbeat is stale").not.toBeNull();
    const code = refused!.body.code ?? refused!.body.error?.code ?? refused!.body.reason_code;
    expect(code).toBe("ANALYSIS_RESOURCE_UNAVAILABLE");
    const listedDown = await listCount(context, sessionId);
    const waiting = await Promise.all(queuedWhileDown.map(async (id) => `${id} ${(await read(context, id)).status}`));
    assertions.push(`labelled dev-cell fault (cell.sh compose stop ai-native-worker): ${queuedWhileDown.length} job(s) accepted while the last heartbeat was fresh wait in the transport (${waiting.join(", ") || "none"}); then create → 503 ${code}; the session lists ${listedDown} analyses, as before the refused try (${listedBefore})`);
    expect(listedDown).toBe(listedBefore);
    for (const line of waiting) expect(line).toMatch(/ QUEUED$/);
  } finally {
    if (stopped) await cell("start", "ai-native-worker");
  }
  let accepted: { status: number; body: Record<string, any> } | null = null;
  for (let tries = 0; tries < 12 && accepted === null; tries += 1) {
    const answer = await create(context, sessionId, `up-${tries}`, spec("up", "a * 2", LIGHT, 64));
    if (answer.status === 202) accepted = answer;
    else await page.waitForTimeout(5_000);
  }
  expect(accepted, "accepted once the worker heartbeats again").not.toBeNull();
  const upId = (accepted!.body.analysis_id ?? accepted!.body.analysis?.analysis_id) as string;
  await expect.poll(async () => (await read(context, upId)).status, { timeout: 120_000, intervals: [2_000] }).toBe("SUCCEEDED");
  for (const id of queuedWhileDown) {
    await expect.poll(async () => (await read(context, id)).status, { timeout: 120_000, intervals: [2_000] }).toBe("SUCCEEDED");
  }
  assertions.push(`cell.sh compose start ai-native-worker: the ${queuedWhileDown.length} job(s) queued while it was down → SUCCEEDED; a new request → 202 ${upId} → SUCCEEDED in the worker`);

  /* --- 2. worker restarted mid-job → FAILED WORKER_LEASE_EXPIRED, then Rerun on 02 → SUCCEEDED ----------------------- */
  /* A second session: part 1 spent most of the first session's analysis allowance (a rerun there asks for approval, 409). */
  await page.goto(`${ROOT}/start`);
  await send(page, `QE-P13 ${NONCE}: worker crash mid-job.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const crashSession = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const heavy = await create(context, crashSession, "heavy", spec("restart", HEAVY, SHORT_WALL, 8_192));
  expect(heavy.status).toBe(202);
  const heavyId = (heavy.body.analysis_id ?? heavy.body.analysis?.analysis_id) as string;
  await expect.poll(async () => (await read(context, heavyId)).status, { timeout: 60_000, intervals: [500] }).toBe("RUNNING");
  const restartAt = Date.now();
  await cell("kill", "ai-native-worker");
  await cell("start", "ai-native-worker");
  assertions.push(`labelled dev-cell fault (cell.sh compose kill, then start, ai-native-worker) while ${heavyId} attempt 1 was RUNNING (wall budget 20 s)`);
  await expect.poll(async () => (await read(context, heavyId)).status, { timeout: 180_000, intervals: [3_000] }).toMatch(/^(FAILED|TIMED_OUT|SUCCEEDED|CANCELLED|PARTIAL)$/);
  const after = await read(context, heavyId);
  const last = after.attempts.at(-1)!;
  assertions.push(`${heavyId}: ${after.status} after ${Math.round((Date.now() - restartAt) / 1000)} s, attempt ${last.ordinal} terminal reason ${last.terminal_reason}; READY artifacts ${after.artifacts.filter((a) => a.state === "READY").length}`);
  expect(after.status).toBe("FAILED");
  expect(last.terminal_reason).toBe("WORKER_LEASE_EXPIRED");
  expect(after.artifacts.filter((a) => a.state === "READY")).toHaveLength(0);

  await page.goto(`${ROOT}/write/${crashSession}`);
  const card = page.locator(`[data-analysis-card='${heavyId}']`);
  await expect(card).toHaveAttribute("data-analysis-status", "FAILED", { timeout: 60_000 });
  await expect(card).toContainText("WORKER_LEASE_EXPIRED");
  const rerun = card.getByRole("button", { name: "Rerun · same binding" });
  await expect(rerun).toBeEnabled({ timeout: 30_000 });
  const answered = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/analyses\/[^/]+\/attempts$/.test(new URL(r.url()).pathname));
  await rerun.click();
  const rerunAnswer = await answered;
  expect(rerunAnswer.status(), `rerun answer ${await rerunAnswer.text()}`).toBeLessThan(300);
  const rerunBody = await rerunAnswer.json();
  const rerunId = (rerunBody.analysis?.analysis_id ?? rerunBody.analysis_id ?? heavyId) as string;
  /* The rerun reuses the heavy job and its 20 s wall: the worker must finish it now that nothing restarts it. */
  await expect.poll(async () => (await read(context, rerunId)).status, { timeout: 180_000, intervals: [3_000] }).toMatch(/^(SUCCEEDED|FAILED|TIMED_OUT|PARTIAL|CANCELLED)$/);
  const rerunRead = await read(context, rerunId);
  assertions.push(`02 card ${heavyId} reads FAILED · WORKER_LEASE_EXPIRED; the person pressed "Rerun · same binding" → ${rerunAnswer.status()} → ${rerunId} ${rerunRead.status} (attempts ${rerunRead.attempts.map((a) => `${a.ordinal}:${a.status}`).join(", ")})`);
  expect(TERMINAL.has(rerunRead.status)).toBe(true);
  expect(rerunRead.status).toBe("SUCCEEDED");

  await page.reload();
  await expect(page.locator(`[data-analysis-card='${rerunId}']`)).toHaveAttribute("data-analysis-status", "SUCCEEDED", { timeout: 60_000 });
  assertions.push(`after page.reload() the 02 card of ${rerunId} reads SUCCEEDED (= GET analyses/{id})`);

  writeReceipt({
    test_id: "QE-P13-worker-restart",
    mapped_requirement_ids: ["QE-T087"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["GET /ai-native/analyses/{id} after each fault", "GET /ai-native/analyses?session_id (nothing queued while refused)", "page.reload(): the 02 card reads the server"],
    expected_source_refs: ["POST /ai-native/analyses answer (202 while the heartbeat is fresh, 503 ANALYSIS_RESOURCE_UNAVAILABLE once stale)", "GET /ai-native/analyses/{id} (status, attempts, terminal_reason, artifacts)"],
    limitation: "the jobs are created through the API from the signed-in context (the 02 form has no series field); the faults are dev-cell container stop / restart, not a host crash; a job already claimed when the worker goes away is the restart case (2): it is failed by the lease sweep, not re-queued",
  });
  await context.close();
});
