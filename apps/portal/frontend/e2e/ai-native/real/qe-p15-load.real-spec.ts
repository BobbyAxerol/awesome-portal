/**
 * QE-T083 (load inside an approved envelope; fairness and cancellation measured) and the thanhvuong half of QE-T082 (aggregate
 * resources while manual and AI work run together), on the cell (A2 §14.3–§14.4; S12-P15). Lane DOMAIN_API_REAL.
 *
 * Envelope and SLOs are fixed before the run (BR-111: own-cell envelope, `cell/README.md` "Load envelope"), never tuned after:
 *   three actors, 10 sessions (admin 4, researcher 4, outsider 2), 3 scripted turns each (30 model-test turns, TEST_ADAPTER:
 *   the latency is app / harness latency, never model latency); 6 FORMULA analyses (2 per actor) into a governor that runs one
 *   at a time (`AI_NATIVE_ANALYSIS_MAX_ACTIVE` 1); one analysis cancelled while the others queue; 2 heavy QuantBT jobs (two
 *   built-in Delta runs by the admin through Research's own routes) at the same time.
 *   SLOs: every turn completes (0 failed); turn completion p95 ≤ 20 s; every analysis terminal within 6 min and the cancelled
 *   one CANCELLED within 15 s of its cancel; fairness: each actor's first analysis starts before any actor's second one ends
 *   (no actor starved behind another's whole batch); no 5xx; both runs COMPLETED; the analysis worker's peak memory below its
 *   container limit; no attempt left non-terminal, no lock wait at the end.
 * Measured and kept raw: turn latencies per actor (p50 / p95 / max), analysis queue wait and run time per actor, cancel
 * latency, docker stats samples every 2 s (CPU %, memory per container, peak), PostgreSQL connections and lock waits, run
 * queue wait. The run order of the analyses is the governor's; nothing here allocates capacity.
 *
 * QE-T082: there is no shared occupancy read between the Research scheduler and the AI Native governor (R4, BR-12 / BR-74);
 * this records the aggregate the two produce on one cell while both work, which is the thanhvuong half only.
 */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type Browser, type BrowserContext } from "@playwright/test";

import { ORIGIN, csrf, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const CELL_SH = join(REPO, "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const ENVELOPE = { sessions: { "cell-admin": 4, "cell-researcher": 4, "cell-outsider": 2 }, turnsPerSession: 3, analysesPerActor: 2, heavyRuns: 2 } as const;
const SLO = { turnP95Ms: 20_000, analysisWithinMs: 6 * 60_000, cancelWithinMs: 15_000 } as const;
type Actor = keyof typeof ENVELOPE.sessions;

test.setTimeout(45 * 60_000);

const psql = async (sql: string) =>
  (await promisify(execFile)("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql], { timeout: 60_000 })).stdout.trim();
/** Every API answer this spec reads; a 5xx anywhere is an SLO breach (the pages' own logs are checked too). */
const serverErrors: string[] = [];
const seen = async <T extends { status(): number; url(): string }>(method: string, response: T) => { if (response.status() >= 500) serverErrors.push(`${method} ${new URL(response.url()).pathname} ${response.status()}`); return response; };
const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });
const pct = (values: number[], p: number) => { const sorted = [...values].sort((a, b) => a - b); return sorted.length === 0 ? null : sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!; };

/** docker stats + PostgreSQL samples every 2 s until stopped. */
function sampler() {
  const samples: { at: number; containers: Record<string, { cpu: number; memMiB: number; limitMiB: number }>; connections: number | null; lockWaits: number | null }[] = [];
  let running = true;
  const toMiB = (text: string) => { const m = /([\d.]+)\s*([KMG]i?B)/.exec(text); if (!m) return 0; const v = Number(m[1]); return m[2]!.startsWith("G") ? v * 1024 : m[2]!.startsWith("K") ? v / 1024 : v; };
  const loop = (async () => {
    while (running) {
      const at = Date.now();
      const stats = await promisify(execFile)("docker", ["stats", "--no-stream", "--format", "{{.Name}}|{{.CPUPerc}}|{{.MemUsage}}"], { timeout: 30_000 }).then((r) => r.stdout).catch(() => "");
      const containers: Record<string, { cpu: number; memMiB: number; limitMiB: number }> = {};
      for (const line of stats.split("\n").filter((l) => l.startsWith("ai-native-cell-"))) {
        const [name, cpu, mem] = line.split("|");
        const [used, limit] = (mem ?? "").split("/");
        containers[name!.replace("ai-native-cell-", "").replace(/-1$/, "")] = { cpu: Number.parseFloat(cpu ?? "0"), memMiB: toMiB(used ?? ""), limitMiB: toMiB(limit ?? "") };
      }
      const db = await psql("SELECT (SELECT count(*) FROM pg_stat_activity) || ' ' || (SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock')").catch(() => "");
      const [connections, lockWaits] = db.split(" ").map((v) => Number(v));
      samples.push({ at, containers, connections: Number.isFinite(connections) ? connections! : null, lockWaits: Number.isFinite(lockWaits) ? lockWaits! : null });
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, 2_000 - (Date.now() - at))));
    }
  })();
  return { samples, stop: async () => { running = false; await loop; } };
}

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await seen("GET", await context.request.get(path));
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

/** One session through the API (the person's Send), then N scripted turns, each timed from send to a settled task axis. */
async function sessionTurns(context: BrowserContext, actor: Actor, index: number): Promise<{ sessionId: string; latencies: number[]; failed: string[] }> {
  const h = await headers(context);
  const created = await seen("POST", await context.request.post(`${API}/sessions`, { headers: h, data: { mode: "ASK", title: `QE-P15 load ${actor} ${index}`, idempotency_key: `p15-load-${NONCE}-${actor}-${index}` } }));
  expect(created.status(), await created.text()).toBeLessThan(300);
  const sessionId = (await created.json()).session.session_id as string;
  const latencies: number[] = [];
  const failed: string[] = [];
  for (let turn = 0; turn < ENVELOPE.turnsPerSession; turn += 1) {
    const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
    const t0 = Date.now();
    /* Turn 1 reads the session context through the gateway (a real tool call); turns 0 and 2 are a plain answer. */
    const sent = await seen("POST", await context.request.post(`${API}/sessions/${sessionId}/messages`, { headers: h, data: {
      client_message_id: `p15load-${randomUUID()}`, idempotency_key: `p15load-${randomUUID()}`, text: `QE-P15 load turn ${turn} scenario:${turn === 1 ? "read_context" : "general"}`,
      mode: "ASK", context_revision: snapshot.context.revision } }));
    if (sent.status() >= 300) { failed.push(`${actor}#${index} turn ${turn}: ${sent.status()} ${(await sent.text()).slice(0, 120)}`); continue; }
    /* Settled = the snapshot moved past the one the send was based on and the task axis left RUNNING. */
    let state = "";
    while (Date.now() - t0 < 180_000) {
      const now = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
      state = now.axes.task;
      if (now.snapshot_revision !== snapshot.snapshot_revision && /^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/.test(state)) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (state !== "COMPLETED" && state !== "IDLE") failed.push(`${actor}#${index} turn ${turn}: task ${state}`);
    latencies.push(Date.now() - t0);
  }
  return { sessionId, latencies, failed };
}

const FORMULA = (label: string) => ({
  question: `QE-P15 load ${label}`, kind: "FORMULA", definition_version: "formula.v1",
  inputs: { binding_ref: null, cursor_from: null, max_bars: null, series: { a: Array.from({ length: 4_096 }, (_, i) => String(((i * 7919) % 1_000) / 10)), b: Array.from({ length: 4_096 }, (_, i) => String(((i * 104729) % 1_000) / 10)) }, scalars: { k: "2" } },
  budget: { cpu_ms: 20_000, wall_ms: 60_000, memory_bytes: 536_870_912, output_bytes: 16_777_216 }, seed: 7, cutoff_utc_ms: null, labels_allowed: false,
  parameters: { expression: "rolling_mean(a, 64) * k - rolling_mean(b, 32)", output_name: "spread" },
});

async function deltaRun(context: BrowserContext): Promise<{ runId: string; createdAt: number }> {
  const h = await headers(context);
  const install = await seen("POST", await context.request.post("/api/v1/research/run-producer/p04-delta/install", { headers: h, data: {} }));
  expect(install.status(), await install.text()).toBeLessThan(300);
  const binding = await install.json();
  const release = (await getJson(context, "/api/v1/research/quantbt/atlas")).atlas.current_release;
  const requested_spec = {
    schema_version: "research.requested-spec.v1", alpha_binding: { alpha_id: binding.alpha_id, alpha_version_id: binding.alpha_version_id },
    not_publishable: false, strategy_id: binding.alpha_id, execution_route: "signal_notional", route_params: {},
    data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" }, protocol: "three_window_decay",
    windows: { is: { start: "2026-05-01T00:00", end_exclusive: "2026-07-01T00:00" }, oos: { start: "2026-07-01T00:00", end_exclusive: "2026-08-01T00:00" }, holdout: { start: "2026-08-01T00:00", end_exclusive: "2026-08-15T00:00" } },
    optimization_mode: "mode_1_decay", optimization_schedule: "global", parameter_space_overrides: [], optuna_trials: 1, early_stopping: null, random_seed: null,
    optimization_config: {}, client: { engine_release_id: release.release_id, config_digest: release.config_digest },
  };
  const preflight = await seen("POST", await context.request.post("/api/v1/research/preflights", { headers: h, data: { requested_spec } }));
  expect(preflight.status(), await preflight.text()).toBeLessThan(300);
  const created = await seen("POST", await context.request.post("/api/v1/research/runs", { headers: h,
    data: { schema_version: "research.run-create.v1", client_intent_id: `qe-p15-load-${randomUUID()}`, preflight_token: (await preflight.json()).preflight_token, requested_spec } }));
  expect(created.status(), await created.text()).toBeLessThan(300);
  const body = await created.json();
  return { runId: (body.run_id ?? body.run?.run_id) as string, createdAt: Date.now() };
}

test("QE-P15-load: 10 sessions, 6 queued analyses with one cancel and 2 heavy runs at once stay inside the cell's envelope; latency, fairness, cancellation and resources measured", async ({ browser }) => {
  const contexts = new Map<Actor, BrowserContext>();
  const networks: ReturnType<typeof observe>[] = [];
  for (const actor of Object.keys(ENVELOPE.sessions) as Actor[]) {
    const context = await signedIn(browser as Browser, actor);
    contexts.set(actor, context);
    networks.push(observe(await context.newPage()));
  }
  const admin = contexts.get("cell-admin")!;
  const assertions: string[] = [`envelope (fixed before the run, BR-111): ${JSON.stringify(ENVELOPE)}; SLOs ${JSON.stringify(SLO)}; governor AI_NATIVE_ANALYSIS_MAX_ACTIVE 1, analysis worker container separate`];
  const stats = sampler();
  const startedAt = Date.now();

  /* Heavy jobs + analyses + sessions, all at once. */
  const runsPromise = Promise.all(Array.from({ length: ENVELOPE.heavyRuns }, () => deltaRun(admin)));
  const analysisSessions = new Map<Actor, string>();
  for (const [actor, context] of contexts) {
    const created = await seen("POST", await context.request.post(`${API}/sessions`, { headers: await headers(context), data: { mode: "ASK", title: `QE-P15 load analyses ${actor}`, idempotency_key: `p15-load-an-${NONCE}-${actor}` } }));
    expect(created.status(), await created.text()).toBeLessThan(300);
    analysisSessions.set(actor, (await created.json()).session.session_id);
  }
  const analyses: { actor: Actor; id: string; createdAt: number }[] = [];
  for (let round = 0; round < ENVELOPE.analysesPerActor; round += 1) {
    for (const [actor, context] of contexts) {
      const response = await seen("POST", await context.request.post(`${API}/analyses`, { headers: await headers(context),
        data: { session_id: analysisSessions.get(actor), spec: FORMULA(`${actor} ${round}`), idempotency_key: `p15-load-${NONCE}-${actor}-${round}` } }));
      expect(response.status(), `${actor} analysis ${round}: ${await response.text()}`).toBe(202);
      const body = await response.json();
      analyses.push({ actor, id: (body.analysis_id ?? body.analysis?.analysis_id) as string, createdAt: Date.now() });
    }
  }
  const sessionPromises = (Object.entries(ENVELOPE.sessions) as [Actor, number][]).flatMap(([actor, count]) =>
    Array.from({ length: count }, (_, i) => sessionTurns(contexts.get(actor)!, actor, i)));

  /* Cancel the last queued analysis of the outsider while the queue is full. */
  const victim = analyses.filter((a) => a.actor === "cell-outsider").at(-1)!;
  const victimRead = await getJson(contexts.get("cell-outsider")!, `${API}/analyses/${victim.id}`);
  const ordinal = (victimRead.attempts ?? []).at(-1)?.ordinal ?? 1;
  const cancelAt = Date.now();
  const cancelled = await seen("POST", await contexts.get("cell-outsider")!.request.post(`${API}/analyses/${victim.id}/attempts/${ordinal}/cancel`, { headers: await headers(contexts.get("cell-outsider")!), data: {} }));
  const cancelAnswer = `${cancelled.status()} ${(await cancelled.text()).slice(0, 160)}`;
  let cancelLatency: number | null = null;
  while (Date.now() - cancelAt < 60_000) {
    if ((await getJson(contexts.get("cell-outsider")!, `${API}/analyses/${victim.id}`)).status === "CANCELLED") { cancelLatency = Date.now() - cancelAt; break; }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assertions.push(`cancel of ${victim.id} (outsider, was ${victimRead.status}, attempt ${ordinal}) → ${cancelAnswer}; CANCELLED after ${cancelLatency ?? "no CANCELLED within 60 s"} ms`);

  const sessions = await Promise.all(sessionPromises);
  /* Analyses to terminal. */
  const TERMINAL = new Set(["SUCCEEDED", "FAILED", "CANCELLED", "TIMED_OUT", "PARTIAL"]);
  const finals: { actor: Actor; id: string; status: string; startedAt: number | null; endedAt: number | null; createdAt: number }[] = [];
  for (const analysis of analyses) {
    let read: any = null;
    while (Date.now() - analysis.createdAt < SLO.analysisWithinMs + 60_000) {
      read = await getJson(contexts.get(analysis.actor)!, `${API}/analyses/${analysis.id}`);
      if (TERMINAL.has(read.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
    const attempt = (read?.attempts ?? []).at(-1) ?? {};
    finals.push({ actor: analysis.actor, id: analysis.id, status: read?.status, createdAt: attempt.created_at_utc_ms ?? analysis.createdAt,
      startedAt: attempt.started_at_utc_ms ?? null, endedAt: attempt.ended_at_utc_ms ?? null });
  }
  const runs = await runsPromise;
  const runFinals: string[] = [];
  for (const run of runs) {
    let status = "";
    while (Date.now() - run.createdAt < 15 * 60_000) {
      status = (await getJson(admin, `/api/v1/research/runs/${run.runId}/progress`)).current?.effective_status ?? "";
      if (["COMPLETED", "FAILED", "CANCELLED"].includes(status)) break;
      await new Promise((resolve) => setTimeout(resolve, 3_000));
    }
    runFinals.push(`${run.runId} ${status} after ${Math.round((Date.now() - run.createdAt) / 1000)} s`);
  }
  await stats.stop();
  const elapsed = Date.now() - startedAt;

  /* Turns. */
  const failedTurns = sessions.flatMap((s) => s.failed);
  const all = sessions.flatMap((s) => s.latencies);
  const owners = (Object.entries(ENVELOPE.sessions) as [Actor, number][]).flatMap(([a, n]) => Array<Actor>(n).fill(a));
  const perActor = (Object.keys(ENVELOPE.sessions) as Actor[]).map((actor) => {
    const values = sessions.filter((_, i) => owners[i] === actor).flatMap((s) => s.latencies);
    return `${actor} n ${values.length} p50 ${pct(values, 50)} p95 ${pct(values, 95)} max ${pct(values, 100)} ms`;
  });
  assertions.push(`turns: ${all.length} timed of ${Object.values(ENVELOPE.sessions).reduce((a, b) => a + b, 0) * ENVELOPE.turnsPerSession}; failed ${failedTurns.length}${failedTurns.length ? ` (${failedTurns.slice(0, 5).join("; ")})` : ""}; all p50 ${pct(all, 50)} p95 ${pct(all, 95)} max ${pct(all, 100)} ms (scripted adapter: app / harness latency); ${perActor.join("; ")}`);

  /* Analyses: queue wait, run time, fairness. */
  const rows = finals.map((f) => `${f.actor.replace("cell-", "")} ${f.id} ${f.status} wait ${f.startedAt ? f.startedAt - f.createdAt : "?"} ms run ${f.startedAt && f.endedAt ? f.endedAt - f.startedAt : "?"} ms`);
  assertions.push(`analyses (governor order, one at a time): ${rows.join("; ")}`);
  const firstStarts = (Object.keys(ENVELOPE.sessions) as Actor[]).map((actor) => Math.min(...finals.filter((f) => f.actor === actor && f.id !== victim.id && f.startedAt).map((f) => f.startedAt!)));
  const secondEnds = (Object.keys(ENVELOPE.sessions) as Actor[]).map((actor) => { const ends = finals.filter((f) => f.actor === actor && f.id !== victim.id && f.endedAt).map((f) => f.endedAt!).sort((a, b) => a - b); return ends[1] ?? Infinity; });
  const fair = Number.isFinite(Math.max(...firstStarts)) ? Math.max(...firstStarts) <= Math.min(...secondEnds) : null;
  assertions.push(`fairness: latest first start ${Number.isFinite(Math.max(...firstStarts)) ? Math.max(...firstStarts) - startedAt : "?"} ms vs earliest second end ${Number.isFinite(Math.min(...secondEnds)) ? Math.min(...secondEnds) - startedAt : "none"} ms after start → ${fair === null ? "start times not published" : fair ? "no actor waited behind another's whole batch" : "an actor waited behind another's batch"}`);

  /* Resources. */
  const peak = (name: string) => Math.max(0, ...stats.samples.map((s) => s.containers[name]?.memMiB ?? 0));
  const limitOf = (name: string) => Math.max(0, ...stats.samples.map((s) => s.containers[name]?.limitMiB ?? 0));
  const names = [...new Set(stats.samples.flatMap((s) => Object.keys(s.containers)))].sort();
  const aggregatePeak = Math.max(0, ...stats.samples.map((s) => Object.values(s.containers).reduce((sum, c) => sum + c.memMiB, 0)));
  const cpuPeak = Math.max(0, ...stats.samples.map((s) => Object.values(s.containers).reduce((sum, c) => sum + c.cpu, 0)));
  assertions.push(`resources over ${Math.round(elapsed / 1000)} s, ${stats.samples.length} samples: aggregate memory peak ${aggregatePeak.toFixed(0)} MiB, aggregate CPU peak ${cpuPeak.toFixed(0)} %; per container peak / limit: ${names.map((n) => `${n} ${peak(n).toFixed(0)}/${limitOf(n).toFixed(0)} MiB`).join(", ")}; PostgreSQL connections peak ${Math.max(0, ...stats.samples.map((s) => s.connections ?? 0))}, lock-wait samples > 0: ${stats.samples.filter((s) => (s.lockWaits ?? 0) > 0).length}`);
  assertions.push(`heavy QuantBT jobs: ${runFinals.join("; ")}`);

  /* Orphans and 5xx. */
  const nonTerminal = Number(await psql(`SELECT count(*) FROM (SELECT DISTINCT ON (attempt_id) attempt_id, status FROM ai_native.analysis_attempts WHERE analysis_id IN (${analyses.map((a) => `'${a.id}'`).join(",")}) ORDER BY attempt_id, seq DESC) a WHERE status NOT IN ('SUCCEEDED','FAILED','CANCELLED','TIMED_OUT','PARTIAL')`).catch(() => "-1"));
  const fiveXX = [...serverErrors, ...networks.flatMap((n) => n.entries).filter((e) => e.status >= 500).map((e) => `${e.method} ${e.path} ${e.status}`)];
  const lockWaitsEnd = Number(await psql("SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock'"));
  assertions.push(`after the load: non-terminal attempts of these analyses ${nonTerminal}; lock waits ${lockWaitsEnd}; 5xx answers ${fiveXX.length}${fiveXX.length ? ` (${fiveXX.slice(0, 5).join("; ")})` : ""}`);

  /* SLO verdicts (soft: the receipt below records every measurement either way). */
  expect.soft(failedTurns, failedTurns.join(" | ")).toEqual([]);
  expect.soft(pct(all, 95)!, "turn completion p95").toBeLessThanOrEqual(SLO.turnP95Ms);
  expect.soft(finals.every((f) => TERMINAL.has(f.status)), rows.join(" | ")).toBe(true);
  expect.soft(finals.find((f) => f.id === victim.id)?.status).toBe("CANCELLED");
  expect.soft(cancelLatency, "cancel latency").not.toBeNull();
  expect.soft(cancelLatency!).toBeLessThanOrEqual(SLO.cancelWithinMs);
  if (fair !== null) expect.soft(fair, "fairness").toBe(true);
  expect.soft(runFinals.every((line) => / COMPLETED /.test(line)), runFinals.join(" | ")).toBe(true);
  expect.soft(peak("ai-native-worker"), "analysis worker below its limit").toBeLessThan(limitOf("ai-native-worker") || Infinity);
  expect.soft(nonTerminal).toBe(0);
  expect.soft(lockWaitsEnd).toBe(0);
  expect.soft(fiveXX, fiveXX.join(" | ")).toEqual([]);

  writeReceipt({
    test_id: "QE-P15-load",
    mapped_requirement_ids: ["QE-T083", "QE-T082"],
    lane: "DOMAIN_API_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: Object.keys(ENVELOPE.sessions), actor_roles: ["ADMIN", "USER", "USER (non-member)"], provider_mode: "TEST_ADAPTER",
    assertions, network: networks.flatMap((n) => n.entries), canonical_run_refs: runs.map((r) => r.runId),
    persistence_assertion_refs: ["GET /ai-native/sessions/{id}/snapshot per turn", "GET /ai-native/analyses/{id} to terminal", "ai_native.analysis_attempts (cell psql, read-only)", "docker stats / pg_stat_activity samples"],
    expected_source_refs: ["GET /research/runs/{run}/progress", "GET /ai-native/analyses/{id}"],
    limitation: "single cell, single worker replica, rootless Docker without CPU quotas; the scripted adapter's latency is not model latency; QE-T082's shared occupancy read is Research's (R4), only the aggregate is measured; turns are sent through the API (the person's Send), not typed on a screen",
  });
  for (const context of contexts.values()) await context.close();
});
