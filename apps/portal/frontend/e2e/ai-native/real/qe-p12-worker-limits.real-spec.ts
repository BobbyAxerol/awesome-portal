/**
 * QE-P12 · job limits enforced by the separate analysis worker (A2 §17 QE-T078; S12-P12). Lane BROWSER_DOMAIN_REAL.
 *
 * The cell runs analyses in the `ai-native-worker` container (`cell.sh worker separate`, DX-357). A formula analysis carries
 * its own budget (cpu_ms, wall_ms, memory_bytes, output_bytes; `AiNativeAnalysisBudgetSchema`), which the worker enforces:
 * the cooperative deadline for wall and CPU, `RLIMIT_AS` for memory, the output cap for what it writes. The 02 form has no
 * budget field, so each limited job is sent through the API from the signed-in browser context (a labelled limit probe);
 * the control job with the default budget is the same expression. For each job the spec reads the server's analysis
 * (status, the attempt's terminal reason, usage) and compares the 02 card with it, then after a reload.
 */
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const CELL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const TERMINAL = new Set(["SUCCEEDED", "PARTIAL", "FAILED", "TIMED_OUT", "CANCELLED"]);
const DEFAULT_BUDGET = { cpu_ms: 30_000, wall_ms: 60_000, memory_bytes: 536_870_912, output_bytes: 16_777_216 };

test.setTimeout(30 * 60_000);

/** Files the worker acknowledged in its transport directory (read-only listing inside the worker container). */
function workerAcked(): number {
  const out = execFileSync("bash", [CELL_SH, "compose", "--profile", "separate-worker", "exec", "-T", "ai-native-worker", "sh", "-c", "ls /var/lib/ai-native/transport/acked | grep -vc claim || true"], { encoding: "utf8" });
  return Number(out.trim());
}

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

async function startSession(page: Page, text: string): Promise<string> {
  await page.goto(`${ROOT}/start`);
  await send(page, text);
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  return /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
}

/** 8 192 values: enough work that a 1 ms wall or CPU budget is reached inside the computation. */
function longSeries(): string[] {
  return Array.from({ length: 8_192 }, (_, i) => String(((i * 7919) % 1_000) / 10));
}

const LIGHT = "rolling_mean(a, 512) * k - a";
/* Three windows of 4 000 values over 8 192 values in the worker's pure-Python path: seconds of CPU, far past a 50 ms budget. */
const HEAVY = "rolling_std(a, 4000) + rolling_std(a, 3999) + rolling_std(a, 3998)";

async function createFormula(context: BrowserContext, sessionId: string, label: string, budget: typeof DEFAULT_BUDGET, expression: string): Promise<string> {
  const spec = {
    question: `QE-P12 ${NONCE} ${label}`, kind: "FORMULA", definition_version: "formula.v1",
    inputs: { binding_ref: null, cursor_from: null, max_bars: null, series: { a: longSeries() }, scalars: { k: "2" } },
    budget, seed: 7, cutoff_utc_ms: null, labels_allowed: false,
    parameters: { expression, output_name: "spread" },
  };
  const response = await context.request.post(`${API}/analyses`, {
    headers: { Origin: ORIGIN, "x-portal-csrf": await csrf(context) },
    data: { session_id: sessionId, spec, idempotency_key: `p12-lim-${label}-${NONCE}` },
  });
  expect(response.status(), `${label}: ${await response.text()}`).toBe(202);
  const body = await response.json();
  return (body.analysis_id ?? body.analysis?.analysis_id) as string;
}

type Settled = { status: string; reason: string | null; usage: unknown; attempts: number };

async function settle(context: BrowserContext, analysisId: string): Promise<Settled> {
  let last: Settled = { status: "", reason: null, usage: null, attempts: 0 };
  await expect.poll(async () => {
    const body = await (await context.request.get(`${API}/analyses/${analysisId}`)).json();
    const attempt = (body.attempts as { terminal_reason?: string | null }[]).at(-1);
    last = { status: body.status as string, reason: attempt?.terminal_reason ?? null, usage: body.usage, attempts: body.attempts.length };
    return TERMINAL.has(last.status);
  }, { timeout: 240_000, intervals: [2_000] }).toBe(true);
  return last;
}

test("QE-P12-worker-limits: the separate worker stops a job at its wall, CPU, memory and output budget with a typed reason; 02 shows the server's status", async ({ browser }) => {
  const assertions: string[] = [];
  const persistence: string[] = [];
  const admin = await signedIn(browser, "cell-admin");
  const page = await admin.newPage();
  const network = observe(page);
  const ackedBefore = workerAcked();

  /* The CPU check is sampled every 64 deadline ticks with an RLIMIT_CPU backstop of ceil(cpu_ms / 1 000) + 1 s, so a light job
   * under one sampling interval can finish past a tiny CPU budget (seen on the cell: a 1 ms budget on the light formula
   * SUCCEEDED); the CPU case therefore uses a job that is seconds of CPU against a 50 ms budget. */
  const cases: { label: string; budget: typeof DEFAULT_BUDGET; expression: string; expect: (s: Settled) => void }[] = [
    { label: "control", budget: DEFAULT_BUDGET, expression: LIGHT, expect: (s) => expect(s.status).toBe("SUCCEEDED") },
    { label: "wall-1ms", budget: { ...DEFAULT_BUDGET, wall_ms: 1 }, expression: LIGHT, expect: (s) => expect(s.status).toBe("TIMED_OUT") },
    { label: "cpu-50ms-heavy", budget: { ...DEFAULT_BUDGET, cpu_ms: 50 }, expression: HEAVY, expect: (s) => expect(s.status).toBe("TIMED_OUT") },
    { label: "output-1byte", budget: { ...DEFAULT_BUDGET, output_bytes: 1 }, expression: LIGHT, expect: (s) => expect(["FAILED", "PARTIAL"]).toContain(s.status) },
    { label: "memory-1MiB", budget: { ...DEFAULT_BUDGET, memory_bytes: 1_048_576 }, expression: LIGHT, expect: (s) => expect(s.status).not.toBe("SUCCEEDED") },
  ];
  /* Two sessions keep each under the per-session analysis allowance. */
  const sessions = [await startSession(page, `QE-P12 ${NONCE}: worker limits, part 1`), await startSession(page, `QE-P12 ${NONCE}: worker limits, part 2`)];
  const results: { label: string; sessionId: string; analysisId: string; settled: Settled }[] = [];
  for (const [index, item] of cases.entries()) {
    const sessionId = sessions[index < 3 ? 0 : 1]!;
    const analysisId = await createFormula(admin, sessionId, item.label, item.budget, item.expression);
    const settled = await settle(admin, analysisId);
    item.expect(settled);
    if (item.label !== "control") expect(settled.reason, `${item.label} has a typed terminal reason`).not.toBeNull();
    results.push({ label: item.label, sessionId, analysisId, settled });
    assertions.push(`limit probe (API: the 02 form has no budget field) ${item.label} budget ${JSON.stringify(item.budget)} → ${analysisId} ${settled.status} · terminal reason ${settled.reason ?? "none"} · attempts ${settled.attempts}`);
  }
  /* The control job's 8 192-row series is a staged file: it must be READY with its rows readable by the server's cursor. */
  const control = results.find((r) => r.label === "control")!;
  const controlBody = await (await admin.request.get(`${API}/analyses/${control.analysisId}`)).json();
  const artifact = (controlBody.artifacts as { state: string; rows_count: number | null; not_persisted_reason: string | null }[])[0]!;
  expect(artifact.state, `control artifact ${JSON.stringify(artifact).slice(0, 200)}`).toBe("READY");
  expect(controlBody.cursor).not.toBeNull();
  const rows = await admin.request.get(`${API}/analyses/${control.analysisId}/rows?cursor=${encodeURIComponent(controlBody.cursor as string)}`);
  expect(rows.status()).toBe(200);
  const rowsBody = await rows.json();
  expect(rowsBody.rows_count).toBe(8_192);
  assertions.push(`control ${control.analysisId}: artifact READY, ${artifact.rows_count} rows; GET rows by the server's cursor 200 (offset ${rowsBody.offset}, ${rowsBody.rows.length} rows on the page, rows_count ${rowsBody.rows_count})`);

  const ackedAfter = workerAcked();
  expect(ackedAfter - ackedBefore).toBeGreaterThanOrEqual(cases.length);
  assertions.push(`the separate worker acknowledged ${ackedAfter - ackedBefore} new job(s) in its transport directory (control-api runs no local runner on this cell)`);

  /* 02 shows each job with the server's status, also after a reload. */
  for (const sessionId of sessions) {
    await page.goto(`${ROOT}/write/${sessionId}`);
    for (const row of results.filter((r) => r.sessionId === sessionId)) {
      await expect(page.locator(`[data-analysis-card='${row.analysisId}']`)).toHaveAttribute("data-analysis-status", row.settled.status, { timeout: 60_000 });
    }
    await page.reload();
    for (const row of results.filter((r) => r.sessionId === sessionId)) {
      const card = page.locator(`[data-analysis-card='${row.analysisId}']`);
      await expect(card).toHaveAttribute("data-analysis-status", row.settled.status, { timeout: 60_000 });
      const text = ((await card.textContent()) ?? "").replace(/\s+/g, " ").trim();
      assertions.push(`02 card ${row.label} reads ${row.settled.status} after reload: "${text.slice(0, 140)}"`);
    }
    persistence.push(`page.reload() of 02 for ${sessionId}: every card's data-analysis-status = GET analyses/{id} status`);
  }

  writeReceipt({
    test_id: "QE-P12-worker-limits",
    mapped_requirement_ids: ["QE-T078"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: persistence,
    expected_source_refs: ["GET /ai-native/analyses/{id} (status, attempts[].terminal_reason, usage, artifacts)", "GET /ai-native/analyses/{id}/rows by the issued cursor", "worker transport acked listing (read-only, inside ai-native-worker)"],
    limitation: "the limited budgets are sent through the API from the signed-in context (the 02 form has no budget field); the CPU check is sampled every 64 deadline ticks with an RLIMIT_CPU backstop of ceil(cpu_ms / 1 000) + 1 s, so the CPU case uses a job far past its budget (a light job under one sampling interval can finish past a tiny CPU budget); the hard wall kill (wall_ms + grace, transport) is not reached because the cooperative deadline stops the job first; container CPU quotas are a platform limit (rootless)",
  });
  await admin.close();
});
