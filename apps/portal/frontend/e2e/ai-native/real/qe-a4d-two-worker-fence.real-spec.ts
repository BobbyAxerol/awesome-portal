/**
 * QE-A4D-two-worker-fence · QA-07 / A4 §7.4, the QE-J10 clause "stale worker fenced" on two real `ai-native-worker`
 * replicas (A4-D). Lane BROWSER_DOMAIN_REAL. Runs only in the lead's two-replica fencing slot (cell README, access
 * request AR-4): `cell.sh worker replicas 2`, `cell.sh worker takeover on`, `cell.sh up`, and
 * `WORKER_KILL_HOOK="bash $CELL/cell.sh worker fault"` (the spec runs `<hook> pause|unpause <worker_id>`: a labelled
 * dev-cell fault on the one replica that carries the id, nothing else). Without the slot it records BLOCKED with the
 * missing clause and skips; a refusal or a skip is never PASS.
 *
 * Precondition (read, ADMIN): `GET ops/workers` answers the file staging transport with the claim fence ENABLED and two
 * fresh instances with different ids. Then:
 * 1. A FORMULA analysis (wall 60 s) runs; the ledger names its epoch-1 holder W1 (the RUNNING report's instance).
 * 2. W1 is paused (its process and its sandboxed child freeze: a stale writer). Once its heartbeat is stale the
 *    control-api takes the claim over in the ledger (TAKEN_OVER epoch 1 by W1) and the other replica W2 holds epoch 2.
 * 3. The analysis SUCCEEDS on W2: one attempt, transitions QUEUED → RUNNING → SUCCEEDED (one terminal row), the ledger
 *    SETTLED epoch 2 by W2.
 * 4. W1 is unpaused: its late result is refused by the ledger (REFUSED epoch 1 by W1, `WORKER_LEASE_FENCED`), and the
 *    analysis read is unchanged (same status, transitions and READY artifacts). Every assertion reads the server (the
 *    ledger rows and the attempt state rows through the API), never the worker's own words.
 * 5. The 02 card after a reload reads SUCCEEDED (= the server).
 *
 * Why pause, not kill: a killed replica's process is gone, so it can never write late; the paused one wakes with its
 * claim and its job, which is the stale writer the fence must refuse. Setup through the API (the 02 form has no series field).
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const TEST_ID = "QE-A4D-two-worker-fence";
const REQUIREMENTS = ["QE-J10", "QA-07"];
/* Inside AI_NATIVE_ANALYSIS_LIMITS (cpuMs 30 000; closing 5 asked 60 000 and was refused 400 AI_NATIVE_ANALYSIS_INVALID); HEAVY still runs for seconds, long enough to pause the holder. */
const BUDGET = { cpu_ms: 30_000, wall_ms: 60_000, memory_bytes: 536_870_912, output_bytes: 16_777_216 };
const HEAVY = "rolling_std(a, 4000) + rolling_std(a, 3999) + rolling_std(a, 3998) + rolling_std(a, 3997)";
const WORKER_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const HOOK = (process.env.WORKER_KILL_HOOK ?? "").trim();

test.setTimeout(20 * 60_000);

type FenceRow = { attempt_id: string; claim_epoch: number; event: "HELD" | "TAKEN_OVER" | "SETTLED" | "REFUSED"; worker_id: string; reason_code: string | null; at_utc_ms: number };
type Fleet = {
  access: { state: string; reason_code: string | null }; transport: string | null;
  workers: { worker_id: string; at_utc_ms: number; fresh: boolean }[] | null; workers_reason: string | null;
  fence: { state: string; reason_code: string | null } | null; fences: FenceRow[] | null;
  holders: { attempt_id: string; claim_epoch: number; worker_id: string }[] | null; fences_reason: string | null;
};
type Read = { status: string; attempts: { attempt_id: string; ordinal: number; status: string; terminal_reason: string | null; transitions?: { status: string }[] }[];
  artifacts: { state: string }[] };

const fleet = async (context: BrowserContext, attemptId?: string): Promise<Fleet> =>
  (await context.request.get(`${API}/ops/workers${attemptId ? `?attempt_id=${attemptId}` : ""}`)).json();
const read = async (context: BrowserContext, id: string): Promise<Read> => (await context.request.get(`${API}/analyses/${id}`)).json();
const line = (row: FenceRow) => `${row.claim_epoch}:${row.event}:${row.worker_id}${row.reason_code ? `:${row.reason_code}` : ""}`;

/** The lead's hook: `<hook> pause|unpause <worker_id>` (split on spaces, run without a shell). */
async function fault(verb: "pause" | "unpause", workerId: string): Promise<string> {
  expect(workerId).toMatch(WORKER_ID);
  const [command, ...args] = HOOK.split(/\s+/);
  const { stdout } = await promisify(execFile)(command!, [...args, verb, workerId], { timeout: 120_000 });
  return stdout.trim();
}

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

test("QE-A4D-two-worker-fence: a paused holder is taken over by the other replica, the job SUCCEEDS once, the stale replica's late result is refused by the ledger", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const base = {
    test_id: TEST_ID, mapped_requirement_ids: REQUIREMENTS, lane: "BROWSER_DOMAIN_REAL" as const, actors: ["cell-admin" as const], actor_roles: ["ADMIN"],
    provider_mode: "TEST_ADAPTER" as const,
    expected_source_refs: ["GET /ai-native/ops/workers?attempt_id (instances, the migration 205 claim fence ledger, holders)",
      "GET /ai-native/analyses/{id} (status, attempts, transitions, artifacts)"],
  };

  /* --- precondition: the two-replica fencing slot ------------------------------------------------------------------ */
  await page.goto(`${ROOT}/start`);
  const before = await fleet(context);
  const fresh = (before.workers ?? []).filter((beat) => beat.fresh).map((beat) => beat.worker_id);
  const missing: string[] = [];
  if (before.access?.state !== "PERMITTED") missing.push(`ops/workers access ${before.access?.state} ${before.access?.reason_code ?? ""}`);
  if (before.transport !== "FILE_STAGING") missing.push(`transport ${before.transport} (${before.workers_reason ?? "no reason"}): cell.sh worker separate`);
  if (before.fence?.state !== "ENABLED") missing.push(`claim fence ${before.fence?.state ?? "absent"} (${before.fences_reason ?? ""}): cell.sh worker takeover on`);
  if (new Set(fresh).size < 2) missing.push(`${new Set(fresh).size} fresh worker instance(s) (${fresh.join(", ") || "none"}): cell.sh worker replicas 2`);
  if (!HOOK) missing.push("WORKER_KILL_HOOK unset: the runner provides `bash $CELL/cell.sh worker fault`");
  if (missing.length > 0) {
    writeReceipt({ ...base, status: "BLOCKED", assertions: [`precondition not met: ${missing.join("; ")}`], network: network.entries, canonical_run_refs: [],
      persistence_assertion_refs: [], blocked_by: "lead · resource (AR-4 two-replica fencing slot, cell README)",
      limitation: "the two-replica slot is not on this cell; nothing about the fence is claimed by this receipt" });
    await context.close();
    test.skip(true, `two-replica fencing slot not on: ${missing.join("; ")}`);
    return;
  }
  assertions.push(`precondition (GET ops/workers, ADMIN): transport FILE_STAGING, claim fence ENABLED, ${fresh.length} fresh instances with different ids (${fresh.join(", ")})`);

  await send(page, `QE-A4D ${NONCE}: two-worker fence.`);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;

  /* --- 1. a job runs; the ledger names its holder ---------------------------------------------------------------- */
  const created = await context.request.post(`${API}/analyses`, {
    headers: { Origin: ORIGIN, "x-portal-csrf": await csrf(context) },
    data: { session_id: sessionId, idempotency_key: `a4d-fence-${NONCE}`, spec: {
      question: `QE-A4D ${NONCE} fence`, kind: "FORMULA", definition_version: "formula.v1",
      inputs: { binding_ref: null, cursor_from: null, max_bars: null, series: { a: Array.from({ length: 8_192 }, (_, i) => String(((i * 7919) % 1_000) / 10)) }, scalars: {} },
      budget: BUDGET, seed: 7, cutoff_utc_ms: null, labels_allowed: false, parameters: { expression: HEAVY, output_name: "spread" },
    } },
  });
  expect(created.status(), await created.text()).toBe(202);
  const createdBody = await created.json() as Record<string, any>;
  const analysisId = (createdBody.analysis_id ?? createdBody.analysis?.analysis_id) as string;
  await expect.poll(async () => (await read(context, analysisId)).status, { timeout: 120_000, intervals: [500] }).toBe("RUNNING");
  const attemptId = (await read(context, analysisId)).attempts[0]!.attempt_id;
  let holder: string | null = null;
  await expect.poll(async () => {
    holder = (await fleet(context, attemptId)).holders?.find((row) => row.claim_epoch === 1)?.worker_id ?? null;
    return holder;
  }, { timeout: 60_000, intervals: [500] }).not.toBeNull();
  const w1 = holder!;
  assertions.push(`${analysisId} attempt ${attemptId} RUNNING; ledger: epoch 1 HELD by ${w1}`);

  /* --- 2. the holder is paused: takeover by the other replica ---------------------------------------------------- */
  let paused = false;
  let w2: string | null = null;
  try {
    const pausedOut = await fault("pause", w1);
    paused = true;
    const pausedAt = Date.now();
    assertions.push(`labelled dev-cell fault (WORKER_KILL_HOOK pause ${w1}): ${pausedOut}`);
    await expect.poll(async () => {
      const rows = (await fleet(context, attemptId)).fences ?? [];
      const taken = rows.some((row) => row.claim_epoch === 1 && row.event === "TAKEN_OVER" && row.worker_id === w1);
      w2 = rows.find((row) => row.claim_epoch === 2 && row.event === "HELD")?.worker_id ?? null;
      return taken && w2 !== null;
    }, { timeout: 150_000, intervals: [2_000] }).toBe(true);
    expect(w2).not.toBe(w1);
    assertions.push(`after ${Math.round((Date.now() - pausedAt) / 1000)} s: ledger TAKEN_OVER epoch 1 (${w1}, heartbeat stale), epoch 2 HELD by ${w2} (≠ ${w1})`);

    /* --- 3. the job SUCCEEDS once on the new holder ------------------------------------------------------------- */
    await expect.poll(async () => (await read(context, analysisId)).status, { timeout: 180_000, intervals: [2_000] })
      .toMatch(/^(SUCCEEDED|PARTIAL|FAILED|TIMED_OUT|CANCELLED)$/);
    const done = await read(context, analysisId);
    const transitions = (done.attempts[0]!.transitions ?? []).map((row) => row.status);
    assertions.push(`${analysisId}: ${done.status}; attempts ${done.attempts.length}; transitions ${transitions.join(" → ")}; READY artifacts ${done.artifacts.filter((a) => a.state === "READY").length}`);
    expect(done.status).toBe("SUCCEEDED");
    expect(done.attempts).toHaveLength(1);
    expect(transitions).toEqual(["QUEUED", "RUNNING", "SUCCEEDED"]);
    const settled = (await fleet(context, attemptId)).fences ?? [];
    expect(settled.filter((row) => row.event === "SETTLED").map(line)).toEqual([`2:SETTLED:${w2}`]);

    /* --- 4. the stale replica wakes: its late result is refused by the ledger ---------------------------------- */
    const unpausedOut = await fault("unpause", w1);
    paused = false;
    assertions.push(`labelled dev-cell fault (WORKER_KILL_HOOK unpause ${w1}): ${unpausedOut}`);
    await expect.poll(async () => ((await fleet(context, attemptId)).fences ?? []).some((row) => row.event === "REFUSED" && row.claim_epoch === 1 && row.worker_id === w1),
      { timeout: 150_000, intervals: [2_000] }).toBe(true);
    const ledger = (await fleet(context, attemptId)).fences ?? [];
    assertions.push(`ledger of ${attemptId} (migration 205, read back): ${ledger.map(line).join(", ")}`);
    expect(ledger.find((row) => row.event === "REFUSED")).toMatchObject({ claim_epoch: 1, worker_id: w1, reason_code: "WORKER_LEASE_FENCED" });
    expect(ledger.filter((row) => row.event === "SETTLED")).toHaveLength(1);
    const after = await read(context, analysisId);
    expect([after.status, after.attempts.length, (after.attempts[0]!.transitions ?? []).map((row) => row.status),
      after.artifacts.filter((a) => a.state === "READY").length])
      .toEqual([done.status, done.attempts.length, transitions, done.artifacts.filter((a) => a.state === "READY").length]);
    assertions.push(`after the late write: ${analysisId} still ${after.status}, the same one attempt, transitions and READY artifacts (nothing admitted from ${w1})`);
  } finally {
    if (paused) await fault("unpause", w1).catch(() => undefined);
  }

  /* --- 5. the person's page reads the server ------------------------------------------------------------------- */
  await page.goto(`${ROOT}/write/${sessionId}`);
  await expect(page.locator(`[data-analysis-card='${analysisId}']`)).toHaveAttribute("data-analysis-status", "SUCCEEDED", { timeout: 60_000 });
  await page.reload();
  await expect(page.locator(`[data-analysis-card='${analysisId}']`)).toHaveAttribute("data-analysis-status", "SUCCEEDED", { timeout: 60_000 });
  assertions.push(`after page.reload() the 02 card of ${analysisId} reads SUCCEEDED (= GET analyses/{id})`);

  writeReceipt({
    ...base,
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["GET /ai-native/ops/workers?attempt_id (the ledger rows, read back after each step)", "GET /ai-native/analyses/{id} after the late write",
      "page.reload(): the 02 card reads the server"],
    limitation: "two replicas of one host under rootless Docker (CPU NOT_ENFORCED); the stale writer is a paused container (docker pause), not a network partition; the job is created through the API from the signed-in context; a takeover keeps the attempt's reservation lease (wall + 30 s)",
  });
  await context.close();
});
