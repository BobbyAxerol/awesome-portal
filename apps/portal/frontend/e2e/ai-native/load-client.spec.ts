/**
 * AI Native lane · client cost under 20 sessions (DX-269, `G:1817`).
 *
 * N browser contexts (default 20, `AI_NATIVE_E2E_LOAD_CONTEXTS`), each with
 * its own principal and its own stub world, walk 01 → 02 → 04 → 05 → 06 of
 * one session, then sit idle on 04 and on 05 (default 120 s each,
 * `AI_NATIVE_E2E_LOAD_IDLE_S`). Recorded per screen: JS heap p50 / max and
 * DOM nodes (CDP `Performance.getMetrics` over the Playwright pipe), GET and
 * write requests per minute; writes while idle (must be 0); and the RSS of
 * the browser process tree this worker launched (`ps`, by PID, read only).
 *
 * The server side is the in-process stub: this measures the client only,
 * label `CLIENT_COST_STUB` (the real server under 10–20 sessions is the L1
 * lane). Writes `load-client.json` under AI_NATIVE_E2E_OUT.
 */
import { execFileSync } from "node:child_process";

import { expect, test, type CDPSession } from "@playwright/test";

import { SID } from "../../src/features/ai-native/__tests__/fixtures";

import { lane, open, screenRoot, writeJson, type Lane } from "./harness";
import { memoryScenario } from "./sc-memory";
import type { NetEntry, Scenario } from "./stubs";

const ROOT = "/research/quantbt/ai-native";
const CONTEXTS = Number(process.env.AI_NATIVE_E2E_LOAD_CONTEXTS ?? 20);
const IDLE_S = Number(process.env.AI_NATIVE_E2E_LOAD_IDLE_S ?? 120);
const DWELL_S = 10;
const SAMPLE_MS = 10_000;

const WALK = [
  { key: "01", path: `${ROOT}/s/${SID}`, root: screenRoot("01 Start Research") },
  { key: "02", path: `${ROOT}/write/${SID}`, root: screenRoot("02 Write Indicator") },
  { key: "04", path: `${ROOT}/verify/${SID}`, root: screenRoot("04 Verify with QuantBT") },
  { key: "05", path: `${ROOT}/read-results/${SID}`, root: screenRoot("05 Read Results") },
  { key: "06", path: `${ROOT}/next/${SID}`, root: screenRoot("06 Next Version") },
] as const;
const IDLE = [WALK[2], WALK[3]];

interface Sample {
  ctx: number;
  phase: string;
  heap: number;
  nodes: number;
  at: number;
}

interface Window {
  ctx: number;
  phase: string;
  /** when the navigation started (load reads are counted from here to `from`) */
  start: number;
  from: number;
  to: number;
}

async function metrics(cdp: CDPSession): Promise<{ heap: number; nodes: number }> {
  const { metrics: list } = (await cdp.send("Performance.getMetrics")) as { metrics: Array<{ name: string; value: number }> };
  const get = (name: string) => list.find((m) => m.name === name)?.value ?? NaN;
  return { heap: get("JSHeapUsedSize"), nodes: get("Nodes") };
}

/** RSS (KiB) of the browser process tree whose root is a child of this worker. */
function browserTreeRss(): { pids: number; rss_kib: number } | null {
  try {
    const out = execFileSync("ps", ["-axo", "pid=,ppid=,rss=,command="], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    const rows = out
      .split("\n")
      .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/))
      .filter((m): m is RegExpMatchArray => m !== null)
      .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), rss: Number(m[3]), cmd: m[4] }));
    const roots = rows.filter((r) => r.ppid === process.pid && /remote-debugging-pipe/.test(r.cmd));
    if (roots.length === 0) return null;
    const tree = new Set(roots.map((r) => r.pid));
    let grew = true;
    while (grew) {
      grew = false;
      for (const r of rows) {
        if (!tree.has(r.pid) && tree.has(r.ppid)) {
          tree.add(r.pid);
          grew = true;
        }
      }
    }
    return { pids: tree.size, rss_kib: rows.filter((r) => tree.has(r.pid)).reduce((sum, r) => sum + r.rss, 0) };
  } catch {
    return null;
  }
}

const pct = (values: number[], p: number) => {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return null;
  return v[Math.min(v.length - 1, Math.floor((p / 100) * v.length))];
};
const mb = (bytes: number | null) => (bytes === null ? null : Math.round((bytes / 1048576) * 10) / 10);

test("load-client · 20 contexts walk 01 → 02 → 04 → 05 → 06 then idle on 04 and 05 (CLIENT_COST_STUB)", async ({ browser }) => {
  test.skip(process.env.AI_NATIVE_E2E_SKIP_LOAD === "1", "AI_NATIVE_E2E_SKIP_LOAD=1");
  test.setTimeout((DWELL_S * WALK.length + IDLE_S * IDLE.length) * 1000 + 10 * 60_000);
  const samples: Sample[] = [];
  const windows: Window[] = [];
  const rss: Array<{ at: number; phase: string; pids: number; rss_kib: number }> = [];
  const lanes: Lane[] = [];
  const cdps: CDPSession[] = [];
  const t0 = Date.now();
  try {
    for (let i = 0; i < CONTEXTS; i += 1) {
      const base = memoryScenario();
      const scenario: Scenario = { ...base, name: `load-${i}`, world: { ...base.world, principal: `usr_load_${String(i).padStart(2, "0")}` } };
      const l = await lane(browser, scenario, { width: 1440, height: 900 });
      lanes.push(l);
      const cdp = await l.context.newCDPSession(l.page);
      await cdp.send("Performance.enable");
      cdps.push(cdp);
    }
    const sampleAll = async (phase: string) => {
      await Promise.all(
        lanes.map(async (l, ctx) => {
          const m = await metrics(cdps[ctx]).catch(() => ({ heap: NaN, nodes: NaN }));
          samples.push({ ctx, phase, heap: m.heap, nodes: m.nodes, at: Date.now() });
        }),
      );
      const r = browserTreeRss();
      if (r) rss.push({ at: Date.now(), phase, ...r });
    };
    const visit = async (step: (typeof WALK)[number], seconds: number, phase: string) => {
      const start = Date.now();
      await Promise.all(lanes.map((l) => open(l.page, l.stub, step.path, step.root)));
      const from = Date.now();
      const until = from + seconds * 1000;
      await sampleAll(phase);
      while (Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, Math.min(SAMPLE_MS, Math.max(0, until - Date.now()))));
        await sampleAll(phase);
      }
      const to = Date.now();
      lanes.forEach((_, ctx) => windows.push({ ctx, phase, start, from, to }));
    };
    for (const step of WALK) await visit(step, DWELL_S, `walk ${step.key}`);
    for (const step of IDLE) await visit(step, IDLE_S, `idle ${step.key}`);
  } finally {
    for (const l of lanes) await l.close();
  }

  /* --------------------------------------------------------- aggregate */
  const inWindow = (r: NetEntry, w: Window) => r.startedAt >= w.from && r.startedAt <= w.to;
  const phases = [...new Set(windows.map((w) => w.phase))];
  const perPhase = phases.map((phase) => {
    const ws = windows.filter((w) => w.phase === phase);
    let gets = 0;
    let sse = 0;
    let loadGets = 0;
    let writes = 0;
    let minutes = 0;
    const writeList: string[] = [];
    for (const w of ws) {
      const net = lanes[w.ctx].stub.net;
      loadGets += net.api((r) => !r.sse && r.method === "GET" && r.startedAt >= w.start && r.startedAt < w.from).length;
      sse += net.api((r) => r.sse && inWindow(r, w)).length;
      const reqs = net.api((r) => !r.sse && inWindow(r, w));
      gets += reqs.filter((r) => r.method === "GET").length;
      const wr = reqs.filter((r) => r.write);
      writes += wr.length;
      writeList.push(...wr.map((r) => `${r.method} ${r.path}`));
      minutes += (w.to - w.from) / 60_000;
    }
    const ss = samples.filter((s) => s.phase === phase);
    return {
      phase,
      contexts: ws.length,
      context_minutes: Math.round(minutes * 100) / 100,
      load_gets_per_visit: ws.length > 0 ? Math.round((loadGets / ws.length) * 10) / 10 : null,
      get_per_min_per_context: minutes > 0 ? Math.round((gets / minutes) * 100) / 100 : null,
      sse_requests_per_min_per_context: minutes > 0 ? Math.round((sse / minutes) * 100) / 100 : null,
      write_per_min_per_context: minutes > 0 ? Math.round((writes / minutes) * 100) / 100 : null,
      writes,
      write_paths: [...new Set(writeList)],
      heap_mb_p50: mb(pct(ss.map((s) => s.heap), 50)),
      heap_mb_max: mb(pct(ss.map((s) => s.heap), 100)),
      dom_nodes_p50: pct(ss.map((s) => s.nodes), 50),
      dom_nodes_max: pct(ss.map((s) => s.nodes), 100),
    };
  });
  const idleWrites = perPhase.filter((p) => p.phase.startsWith("idle")).reduce((sum, p) => sum + p.writes, 0);
  const rssValues = rss.map((r) => r.rss_kib * 1024);
  const zodFail = lanes.reduce((sum, l) => sum + l.stub.ledger.fail, 0);
  const unhandled = [...new Set(lanes.flatMap((l) => l.stub.unhandled))];
  const report = {
    label: "CLIENT_COST_STUB",
    lane: "AI Native e2e · system Chrome (pipe) · page.route stubs · client cost only",
    contexts: CONTEXTS,
    identities: "one principal per context (usr_load_00…), one stub world each",
    walk: WALK.map((w) => w.key),
    dwell_s: DWELL_S,
    idle_s: IDLE_S,
    sample_ms: SAMPLE_MS,
    duration_s: Math.round((Date.now() - t0) / 1000),
    per_phase: perPhase,
    idle_writes: idleWrites,
    browser_tree_rss: rss.length
      ? { samples: rss.length, pids_max: Math.max(...rss.map((r) => r.pids)), rss_mb_p50: mb(pct(rssValues, 50)), rss_mb_max: mb(pct(rssValues, 100)) }
      : { samples: 0, note: "browser root not found under this worker (ps)" },
    zod_fail: zodFail,
    unhandled,
    note: "client cost of the AI Native screens with an in-process stub server; not a server load figure (L1 owns the real 10–20 session run)",
  };
  writeJson("load-client.json", report);
  expect(idleWrites, "no write while idle").toBe(0);
  expect(zodFail, "every body served or received validates").toBe(0);
  expect.soft(unhandled, "every request answered by a stub route").toEqual([]);
});
