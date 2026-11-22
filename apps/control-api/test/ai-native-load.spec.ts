/**
 * S9-L1 · load and concurrency on the memory store (lane
 * IN_PROCESS_FIXTURE_MEMORY; DX-267, DX-268; UXB-T090 in-process half, T091,
 * HF-V1-14 under load).
 *
 * Proves: the profiles file was declared against its JSON Schema; every run
 * of the plan keeps the nine invariants of DX-267 (workers within the cap and
 * never one per session, sessions end terminal or waiting, no duplicate
 * command / run / turn per intent, exactly-once delivery across a reconnect,
 * governor settled with charged = consumed, at most one active AI run per
 * actor, the 21st viewer refused with 503, no PortalUser kept, no cross
 * workspace read); and each invariant check fires on a control record with
 * the fault injected. Distributions are recorded and printed with their lane
 * label, never compared with a threshold.
 *
 * Default plan stays short (IDLE / ANALYSIS / PROBE at N 1 / 10 / 20, STREAM
 * N 1, MIX N 10). AI_NATIVE_LOAD_FULL=1 adds N 15, STREAM N 10 / 15 / 20,
 * MIX N 1 / 15 / 20 and the 120 s IDLE window at N 20. Results are written
 * only with AI_NATIVE_LOAD_WRITE=1. ANALYSIS runs need python3 ≥ 3.10 and are
 * skipped (NOT_RUN) without it.
 */

import { readFileSync } from "node:fs";

import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";

import type { PortalUser } from "../src/domain";
import { AiNativeClock } from "../src/ai-native/clock";
import { ScriptedRunAuthority } from "./ai-native-faults.scripted-admission";
import {
  checkInvariants,
  holdsPortalUser,
  INVARIANT_CHECKS,
  type InvariantId,
  loadProfiles,
  type LoadRecord,
  type LoadResult,
  mixAssignment,
  PROFILES_PATH,
  PROFILES_SCHEMA_PATH,
  type ProfileName,
  pythonDescendants,
  pythonVersion,
  quantiles,
  runLoad,
} from "./ai-native-load.harness";

const FULL = process.env.AI_NATIVE_LOAD_FULL === "1";
const PYTHON = pythonVersion();
const profiles = loadProfiles();

interface PlannedRun {
  profile: ProfileName;
  n: number;
  cap?: number;
}

function plan(): PlannedRun[] {
  const ns = FULL ? profiles.n.full : profiles.n.default;
  const runs: PlannedRun[] = [];
  for (const n of ns) runs.push({ profile: "IDLE", n });
  for (const n of FULL ? profiles.profiles.STREAM.full_n : profiles.profiles.STREAM.default_n) runs.push({ profile: "STREAM", n });
  for (const cap of profiles.profiles.ANALYSIS.caps) for (const n of ns) runs.push({ profile: "ANALYSIS", n, cap });
  for (const n of ns) runs.push({ profile: "PROBE", n });
  for (const n of FULL ? profiles.profiles.MIX.full_n : profiles.profiles.MIX.default_n) runs.push({ profile: "MIX", n });
  return runs;
}

function timeoutOf(run: PlannedRun): number {
  const latency = profiles["scripted_latency.v1"];
  const turn = latency.ttft_ms + latency.chunk_ms * latency.chunks + 1_000;
  const idle = FULL && run.profile === "IDLE" && profiles.profiles.IDLE.full_window_n.includes(run.n) ? profiles.profiles.IDLE.window_ms.full : profiles.profiles.IDLE.window_ms.default;
  const streams = run.profile === "STREAM" ? run.n : run.profile === "MIX" ? mixAssignment(run.n, profiles.profiles.MIX.weights).filter((name) => name === "STREAM").length : 0;
  return 60_000 + idle + streams * turn * 2 + (run.profile === "ANALYSIS" || run.profile === "MIX" ? run.n * 6_000 : 0);
}

function line(result: LoadResult): string {
  const d = result.distributions as Record<string, any>;
  const routes = Object.entries(d.routes_ms as Record<string, { count: number; p50: number | null; p95: number | null; max: number | null }>)
    .map(([route, q]) => `${route} n=${q.count} p50=${q.p50} p95=${q.p95} max=${q.max}`).join(" | ");
  return [
    `[${result.lane} · ${result.machine.label}] ${result.profile} N=${result.n} cap=${result.cap} run=${result.durations.run_ms}ms`,
    `  lag p50=${d.commit_to_fanout_lag_ms.p50} p95=${d.commit_to_fanout_lag_ms.p95} max=${d.commit_to_fanout_lag_ms.max}`
      + ` · ttft p50=${d.ttft_ms.p50} p95=${d.ttft_ms.p95} max=${d.ttft_ms.max} · queue p50=${d.analysis_queue_wait_ms.p50} p95=${d.analysis_queue_wait_ms.p95} max=${d.analysis_queue_wait_ms.max}`,
    `  heap peak=${d.heap.peak_heap_used_bytes} rss peak=${d.heap.peak_rss_bytes} per-session open=${d.heap.per_session_open_heap_delta_bytes} retained=${d.heap.per_session_retained_after_work_bytes} gc=${d.heap.forced_gc}`
      + ` · workers ps=${d.workers.peak_count_ps} inflight=${d.workers.peak_runner_inflight} rss=${d.workers.peak_worker_rss_bytes} jobs=${d.workers.published_jobs}`
      + ` · 304=${d.ratio_304.not_modified}/${d.ratio_304.tagged} · budget ${result.research_budget.ram_gb_min}-${result.research_budget.ram_gb_max} GB vs ${result.research_budget.measured_peak_rss_gb} GB`,
    `  routes: ${routes}`,
    `  invariants: ${result.invariants.map((item) => `${item.id} ${item.status}`).join(", ")}${result.errors.length ? ` · errors: ${result.errors.join(" / ")}` : ""}`,
    `  written: ${result.written_to ?? "no (AI_NATIVE_LOAD_WRITE unset)"}`,
  ].join("\n");
}

describe("S9-L1 · profiles declared before any run", () => {
  it("validates ai-native-load.profiles.json against its JSON Schema (strict Ajv, draft 2020-12) and pins the declared numbers", () => {
    const ajv = new Ajv2020({ strict: true, allErrors: true });
    const validate = ajv.compile(JSON.parse(readFileSync(PROFILES_SCHEMA_PATH, "utf8")));
    const document = JSON.parse(readFileSync(PROFILES_PATH, "utf8"));
    expect(validate(document), JSON.stringify(validate.errors)).toBe(true);
    expect(document["scripted_latency.v1"]).toMatchObject({ ttft_ms: 800, chunk_ms: 50, chunks: 40, label: "SCRIPTED_LATENCY" });
    expect(document.lanes.IN_PROCESS_FIXTURE_TEST_DB.opt_in).toMatchObject({ env: "AI_NATIVE_LOAD_DB_ENVELOPE", value: "BR-111" });
    expect(validate({ ...document, profiles: { ...document.profiles, MIX: { ...document.profiles.MIX, weights: { IDLE: 50, STREAM: 25, ANALYSIS: 10, PROBE: 15 } } } })).toBe(false);
  });

  it("assigns MIX by floor then largest remainder (60 / 25 / 10 / 5)", () => {
    const count = (n: number) => {
      const list = mixAssignment(n, profiles.profiles.MIX.weights);
      return ["IDLE", "STREAM", "ANALYSIS", "PROBE"].map((name) => list.filter((item) => item === name).length);
    };
    expect(count(1)).toEqual([1, 0, 0, 0]);
    expect(count(10)).toEqual([6, 3, 1, 0]);
    expect(count(15)).toEqual([9, 4, 1, 1]);
    expect(count(20)).toEqual([12, 5, 2, 1]);
  });

  it("reads child Python processes of this process tree only from ps output", () => {
    const ps = ["100 1 5000 node", "200 100 2048 /usr/bin/python3", "201 200 1024 Python", "300 1 4096 python3", "400 100 10 ps"].join("\n");
    expect(pythonDescendants(ps, 100)).toEqual([{ pid: 200, rss: 2048 * 1024 }, { pid: 201, rss: 1024 * 1024 }]);
    expect(quantiles([5, 1, 3, 2, 4])).toEqual({ count: 5, p50: 3, p95: 5, max: 5 });
    expect(quantiles([])).toEqual({ count: 0, p50: null, p95: null, max: null });
  });
});

describe(`S9-L1 · IN_PROCESS_FIXTURE_MEMORY lane (${FULL ? "full plan" : "default plan"})`, () => {
  for (const run of plan()) {
    const name = `${run.profile} N=${run.n}${run.cap ? ` cap=${run.cap}` : ""} keeps every DX-267 invariant (PASS · fixture)`;
    const needsPython = run.profile === "ANALYSIS" || (run.profile === "MIX" && mixAssignment(run.n, profiles.profiles.MIX.weights).includes("ANALYSIS"));
    it.skipIf(needsPython && !PYTHON)(name, async () => {
      const { result } = await runLoad({ store: "memory", profile: run.profile, n: run.n, cap: run.cap, full: FULL, write: true });
      console.log(line(result));
      expect(result.schema_version).toBe("ai_native.load_result.v1");
      expect(result.labels).toContain("IN_PROCESS_FIXTURE_MEMORY");
      expect(result.errors).toEqual([]);
      for (const invariant of result.invariants) expect(invariant.violations, `${invariant.id} ${invariant.text}`).toEqual([]);
      expect(JSON.stringify(result)).not.toMatch(/users supported|production/i);
    }, timeoutOf(run));
  }
});

// ------------------------------------------------------------------ controls

/** A clean record covering every facet (two sessions of each kind), so a single injected fault is the only violation. */
function cleanRecord(): LoadRecord {
  const sample = { t_ms: 0, heap_used: 1, rss: 1, python_count: 1, python_rss: 1, runner_inflight: 1, db_activity: null, pool_total: null, pool_waiting: null };
  return {
    profile: "MIX", n: 4, cap: 1, analysis_sessions: 2, samples: [sample, { ...sample, t_ms: 250, python_count: 0, runner_inflight: 0 }], runner_peak_inflight: 1,
    sessions: [
      { session_id: "ses_a", workspace_id: "ws_load_a", profile: "IDLE", task_state: null, analysis_status: null },
      { session_id: "ses_b", workspace_id: "ws_load_a", profile: "STREAM", task_state: "COMPLETED", analysis_status: null },
      { session_id: "ses_c", workspace_id: "ws_load_a", profile: "ANALYSIS", task_state: null, analysis_status: "SUCCEEDED" },
      { session_id: "ses_d", workspace_id: "ws_load_b", profile: "ANALYSIS", task_state: null, analysis_status: "SUCCEEDED" },
    ],
    duplicate_user_turns: 0,
    commands: [
      { command_id: "cmd_1", client_intent_id: "ainl.cmd_1", plan_revision_id: "pl_1", actor_user_id: "usr_load_00", state: "ADMITTED", reason_code: null, run_id: "rrun_1", lease_live: false },
      { command_id: "cmd_2", client_intent_id: "ainl.cmd_2", plan_revision_id: "pl_2", actor_user_id: "usr_load_00", state: "READY", reason_code: "PACING_RUN_ACTIVE", run_id: null, lease_live: false },
    ],
    intents: [{ client_intent_id: "ainl.cmd_1", runs_at_authority: 1 }, { client_intent_id: "ainl.cmd_2", runs_at_authority: 0 }],
    viewers: [{ session_id: "ses_b", first: [1, 2, 3], second: [4, 5], persisted: [1, 2, 3, 4, 5], gaps: [] }],
    active_reservations: 0,
    allowances: [{ session_id: "ses_c", analyses_used: 1, attempts: 1, cpu_ms_charged: 120, cpu_ms_consumed: 120, unmeasured_attempts: 0 }],
    capacity: { status: 503, code: "AI_NATIVE_EVENTS_CAPACITY" },
    portal_user_holders: [],
    isolation: [{ request: "GET /sessions/:id/snapshot (foreign)", status: 404, foreign_ids: 0 }, { request: "GET /sessions (list)", status: 200, foreign_ids: 0 }],
  };
}

const FAULTS: Record<InvariantId, Array<[string, (record: LoadRecord) => void]>> = {
  "INV-01": [
    ["a sample with two python children over cap 1", (r) => { r.samples[0]!.python_count = 2; }],
    ["one worker per session (four analysis sessions, four children at once, cap 1)", (r) => { r.analysis_sessions = 4; r.runner_peak_inflight = 4; }],
  ],
  "INV-02": [
    ["a STREAM session left RUNNING", (r) => { r.sessions[1]!.task_state = "RUNNING"; }],
    ["an analysis left QUEUED", (r) => { r.sessions[2]!.analysis_status = "QUEUED"; }],
    ["a command left DISPATCHING", (r) => { r.commands[1]!.state = "DISPATCHING"; }],
  ],
  "INV-03": [
    ["a duplicate user turn", (r) => { r.duplicate_user_turns = 1; }],
    ["two runs at the authority for one intent", (r) => { r.intents[0]!.runs_at_authority = 2; }],
    ["two commands for one plan revision", (r) => { r.commands[1]!.plan_revision_id = "pl_1"; }],
  ],
  "INV-04": [
    ["a sequence replayed twice after the reconnect", (r) => { r.viewers[0]!.second = [3, 4, 5]; }],
    ["a sequence lost across the reconnect", (r) => { r.viewers[0]!.second = [5]; }],
    ["a stream ended with a gap", (r) => { r.viewers[0]!.gaps = ["AI_NATIVE_LIVE_BUFFER_OVERFLOW"]; }],
  ],
  "INV-05": [
    ["an ACTIVE reservation left", (r) => { r.active_reservations = 1; }],
    ["charged != consumed", (r) => { r.allowances[0]!.cpu_ms_charged = 9_000; }],
  ],
  "INV-06": [["two active AI runs for one actor", (r) => { r.commands[1]!.state = "ADMITTED"; r.commands[1]!.run_id = "rrun_2"; }]],
  "INV-07": [["the 21st viewer admitted", (r) => { r.capacity = { status: 200, code: null }; }]],
  "INV-08": [["a service keeps a PortalUser", (r) => { r.portal_user_holders = ["dispatcher"]; }]],
  "INV-09": [
    ["a foreign snapshot read answered 200", (r) => { r.isolation[0]!.status = 200; }],
    ["a foreign id in the session list", (r) => { r.isolation[1]!.foreign_ids = 1; }],
  ],
};

describe("S9-L1 · each invariant check fires on its control case", () => {
  it("passes the clean control record", () => {
    for (const invariant of checkInvariants(cleanRecord(), profiles)) expect(invariant.violations, invariant.id).toEqual([]);
  });

  for (const [id, faults] of Object.entries(FAULTS) as Array<[InvariantId, Array<[string, (record: LoadRecord) => void]>]>) {
    it(`${id} fires on: ${faults.map(([label]) => label).join("; ")}`, () => {
      for (const [label, inject] of faults) {
        const record = cleanRecord();
        inject(record);
        expect(INVARIANT_CHECKS[id](record).length, label).toBeGreaterThan(0);
        for (const other of Object.keys(INVARIANT_CHECKS) as InvariantId[]) {
          if (other !== id && other !== "INV-06" && other !== "INV-03") expect(INVARIANT_CHECKS[other](record), `${label} leaks into ${other}`).toEqual([]);
        }
      }
    });
  }

  it("INV-08 field inspection finds a PortalUser kept by an object (by identity) and ignores the upstream scripted authority", async () => {
    const user = { userId: "usr_load_00" } as unknown as PortalUser;
    const users = new Set<unknown>([user]);
    expect(holdsPortalUser({ cache: new Map([["k", { nested: [user] }]]) }, users)).toBe(true);
    expect(holdsPortalUser({ cache: new Map([["k", { nested: [{ userId: "usr_load_00" }] }]]) }, users)).toBe(false);
    const authority = new ScriptedRunAuthority(new AiNativeClock(), "av_load_imported_1_0_0");
    await authority.progress(user, { workspaceId: "ws_load_a", actorUserId: "usr_load_00" } as never, "rrun_x");
    expect(authority.usersSeen()).toContain(user);
    expect(holdsPortalUser({ upstream: authority }, users)).toBe(false);
  });
});

// S9-F12 (F12-L1-01): the turn worker no longer starts concurrent sends one after another.
describe("S9-F12 · F12-L1-01 STREAM N=4 starts every turn within one scripted TTFT (SCRIPTED_LATENCY, memory lane)", () => {
  it("keeps every DX-267 invariant and the TTFT p50 within one scripted TTFT + one TTFT of margin", async () => {
    const latency = profiles["scripted_latency.v1"];
    const { result } = await runLoad({ store: "memory", profile: "STREAM", n: 4, full: false, write: false });
    console.log(line(result));
    expect(result.errors).toEqual([]);
    for (const invariant of result.invariants) expect(invariant.violations, `${invariant.id} ${invariant.text}`).toEqual([]);
    const ttft = (result.distributions as Record<string, any>).ttft_ms as { count: number; p50: number | null; max: number | null };
    expect(ttft.count).toBe(4);
    // Serial drain: the k-th send waited k - 1 whole turns (p50 ≥ one turn of 2.8 s). Concurrent lanes: every TTFT ≈ 0.8 s.
    expect(ttft.p50).not.toBeNull();
    expect(ttft.p50!).toBeLessThan(2 * latency.ttft_ms);
  }, 60_000);
});
