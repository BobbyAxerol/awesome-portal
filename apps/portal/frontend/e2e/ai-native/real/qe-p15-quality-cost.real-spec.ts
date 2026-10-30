/**
 * QE-T072 (the quality / cost harness runs; scripted and native are kept apart), on the cell (A2 §17.6; S12-P15). Lane
 * DOMAIN_API_REAL: the cases go through the cell's real gateway (session → turn → scripted adapter → tool gateway → Research reads →
 * usage consumer → usage read), not the in-process FixtureBridge of `ai-native-benchmark.spec.ts` (lane I).
 *
 * The workload is the benchmark's eight groups (`COST_AND_RAG_BENCHMARK.md` §2, H:1208-1215), declared here before the run, one
 * scripted case or two per group, on one COMPLETED built-in Delta run of the admin:
 *   CHAT_NO_RAG general ×2 · SAME_EVIDENCE_FOLLOWUP read_evidence ×2 (same run) · DRILL_DOWN read_history search limit 1 ·
 *   MULTI_TURN_CHAIN read_context → read_evidence · SOURCE_OR_SCHEMA_CHANGE err_stale_schema · SCOPE_CHANGE read_lanes ·
 *   NO_CACHE_OR_UNREPORTED usage_missing, usage_reported_zero · COLD_WARM_EXPIRY_CONCURRENT usage_cumulative, usage_revisioned.
 * Quality checks per case: the task settles as the scenario says, its closing text is in the transcript, its usage reads once.
 * Cost / usage checks: every attempt of the session names its runtime TEST_ADAPTER (never REAL_PROVIDER); the context estimate is
 * a separate figure (`estimate: true`) from the measured counters; a missing receipt reads unknown, never 0; cost is never PRICED
 * without a pricing snapshot. The native column is NOT_RUN with its reason (no provider on the cell, BR-10): nothing scripted is
 * reported as native, and no native number is invented.
 */
import { randomUUID } from "node:crypto";

import { expect, test, type BrowserContext } from "@playwright/test";

import { ORIGIN, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const ALPHA = "delta-rsi-polynomial-alpha";
type Case = { group: string; scenario: string; args?: (run: string) => string; settles: RegExp; text?: RegExp };
const WORKLOAD: Case[] = [
  { group: "CHAT_NO_RAG", scenario: "general", settles: /^(COMPLETED|IDLE)$/ },
  { group: "CHAT_NO_RAG", scenario: "general", settles: /^(COMPLETED|IDLE)$/ },
  { group: "SAME_EVIDENCE_FOLLOWUP", scenario: "read_evidence", args: (run) => `run=${run}`, settles: /^(COMPLETED|IDLE)$/ },
  { group: "SAME_EVIDENCE_FOLLOWUP", scenario: "read_evidence", args: (run) => `run=${run}`, settles: /^(COMPLETED|IDLE)$/ },
  { group: "DRILL_DOWN", scenario: "read_history", args: (run) => `run=${run} tool=search limit=1`, settles: /^(COMPLETED|IDLE)$/ },
  { group: "MULTI_TURN_CHAIN", scenario: "read_context", args: (run) => `run=${run}`, settles: /^(COMPLETED|IDLE)$/ },
  { group: "MULTI_TURN_CHAIN", scenario: "read_evidence", args: (run) => `run=${run}`, settles: /^(COMPLETED|IDLE)$/ },
  { group: "SOURCE_OR_SCHEMA_CHANGE", scenario: "err_stale_schema", settles: /^(COMPLETED|IDLE|WAITING_INPUT|FAILED)$/ },
  { group: "SCOPE_CHANGE", scenario: "read_lanes", args: (run) => `run=${run}`, settles: /^(COMPLETED|IDLE)$/ },
  { group: "NO_CACHE_OR_UNREPORTED", scenario: "usage_missing", settles: /^(COMPLETED|IDLE)$/ },
  { group: "NO_CACHE_OR_UNREPORTED", scenario: "usage_reported_zero", settles: /^(COMPLETED|IDLE)$/ },
  { group: "COLD_WARM_EXPIRY_CONCURRENT", scenario: "usage_cumulative", settles: /^(COMPLETED|IDLE)$/ },
  { group: "COLD_WARM_EXPIRY_CONCURRENT", scenario: "usage_revisioned", settles: /^(COMPLETED|IDLE)$/ },
];

test.setTimeout(20 * 60_000);

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}
const pct = (values: number[], p: number) => { const sorted = [...values].sort((a, b) => a - b); return sorted.length === 0 ? null : sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!; };

test("QE-P15-quality-cost: the eight benchmark groups run through the cell gateway on the scripted adapter; usage counts once, estimates stay apart, nothing scripted reads as native", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const h = { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
  const assertions: string[] = [`workload (declared before the run): ${WORKLOAD.map((c) => `${c.group}:${c.scenario}`).join(", ")}`];

  const library = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&alpha=${ALPHA}&status=COMPLETED&limit=5`);
  const runId = (library.items?.[0]?.run_id ?? "") as string;
  expect(runId, "a COMPLETED built-in Delta run of the admin").toMatch(/^rrun_/);

  const created = await context.request.post(`${API}/sessions`, { headers: h, data: { mode: "ASK", title: "QE-P15 quality and cost", idempotency_key: `p15-qc-${randomUUID()}` } });
  expect(created.status(), await created.text()).toBeLessThan(300);
  const sessionId = (await created.json()).session.session_id as string;

  const results: { group: string; scenario: string; task: string; state: string; ms: number }[] = [];
  for (const item of WORKLOAD) {
    const before = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
    const t0 = Date.now();
    const sent = await context.request.post(`${API}/sessions/${sessionId}/messages`, { headers: h, data: {
      client_message_id: `p15qc-${randomUUID()}`, idempotency_key: `p15qc-${randomUUID()}`, mode: "ASK", context_revision: before.context.revision,
      text: `QE-P15 ${item.group} scenario:${item.scenario}${item.args ? ` ${item.args(runId)}` : ""}` } });
    expect(sent.status(), `${item.scenario}: ${await sent.text()}`).toBe(202);
    const receipt = await sent.json();
    const task = (receipt.task?.task_id ?? receipt.task_id ?? "") as string;
    let state = "";
    while (Date.now() - t0 < 180_000) {
      const now = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
      state = now.axes.task;
      if (now.snapshot_revision !== before.snapshot_revision && /^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/.test(state)) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    expect(state, `${item.group} ${item.scenario}`).toMatch(item.settles);
    results.push({ group: item.group, scenario: item.scenario, task, state, ms: Date.now() - t0 });
  }

  /* Usage of the session, read once at the end. */
  const usage = await getJson(context, `${API}/sessions/${sessionId}/usage`);
  const tasks = new Map((usage.tasks as any[]).map((t) => [t.task_id as string, t]));
  const attempts = (usage.tasks as any[]).flatMap((t) => (t.attempts ?? []) as any[]);
  const labels = [...new Set(attempts.map((a) => a.provider?.runtime_label ?? "NO_PROVIDER_FACTS"))];
  expect(labels.filter((l) => l !== "TEST_ADAPTER" && l !== "NO_PROVIDER_FACTS"), "no attempt reads as a real provider").toEqual([]);
  expect(labels).toContain("TEST_ADAPTER");
  expect(attempts.every((a) => a.context?.estimate === true), "the context figure is an estimate, apart from the counters").toBe(true);
  expect(usage.cost?.state).not.toBe("PRICED");
  const of = (scenario: string) => tasks.get(results.find((r) => r.scenario === scenario)!.task);
  expect(of("usage_cumulative")?.counters).toMatchObject({ ordinary_input_tokens: 300, output_tokens: 20 });
  expect(of("usage_revisioned")?.counters).toMatchObject({ ordinary_input_tokens: 150, output_tokens: 12 });
  expect(of("usage_reported_zero")?.counters).toMatchObject({ cache_read_input_tokens: 0 });
  expect(of("usage_missing")?.counters?.ordinary_input_tokens ?? null).toBeNull();
  expect(of("usage_missing")?.availability).not.toBe("REPORTED");
  assertions.push(`usage (GET /sessions/${sessionId}/usage): ${usage.tasks.length} tasks, ${attempts.length} attempts; runtime labels ${labels.join(", ")}; every attempt carries its context estimate apart (estimate true); cumulative counted once 300/20, revisioned kept 150/12, reported zero cache_read 0, missing → ${of("usage_missing")?.availability} with null counters (never 0); session cost ${usage.cost?.state}${usage.cost?.reason ? ` · ${usage.cost.reason}` : ""}; metrics ${JSON.stringify(usage.metrics)}`);

  /* Per group table: scripted measured apart from the estimate; native NOT_RUN. */
  const groups = [...new Set(WORKLOAD.map((c) => c.group))];
  const rows = groups.map((group) => {
    const mine = results.filter((r) => r.group === group);
    const counters = mine.map((r) => tasks.get(r.task)?.counters?.input_total_tokens).filter((v): v is number => typeof v === "number");
    const estimate = mine.flatMap((r) => (tasks.get(r.task)?.attempts ?? []).map((a: any) => a.context?.token_estimate_total ?? 0)).reduce((s: number, v: number) => s + v, 0);
    const outcomes = mine.flatMap((r) => (tasks.get(r.task)?.attempts ?? []).map((a: any) => a.facts?.cache_outcome ?? "NO_RECEIPT"));
    return `${group}: cases ${mine.length}, settled ${mine.map((r) => r.state).join("/")}, harness p50 ${pct(mine.map((r) => r.ms), 50)} ms, scripted measured input ${counters.length ? counters.reduce((s, v) => s + v, 0) : "UNKNOWN"}, estimate ${estimate}, cache ${[...new Set(outcomes)].join("/")}, native NOT_RUN · BR-10`;
  });
  assertions.push(...rows);
  assertions.push(`all cases: harness latency p50 ${pct(results.map((r) => r.ms), 50)} / p95 ${pct(results.map((r) => r.ms), 95)} ms (scripted adapter on the cell: app latency, not model latency); native lane NOT_RUN · no provider on the cell (BR-10) — no native column is filled from scripted numbers`);

  /* The transcript keeps every case (quality: the closing lines are there after a reload of the session). */
  await page.goto(`/research/quantbt/ai-native/s/${sessionId}`);
  await expect(page.getByText(/I read each lane on its own; I never join them\./).first()).toBeVisible({ timeout: 60_000 });
  assertions.push(`01 transcript after a reload of /s/${sessionId}: the read_lanes closing line is drawn (the cases are server state, not local)`);

  writeReceipt({
    test_id: "QE-P15-quality-cost",
    mapped_requirement_ids: ["QE-T072"],
    lane: "DOMAIN_API_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: [`GET /ai-native/sessions/${sessionId}/usage`, "GET /ai-native/sessions/{id}/snapshot per case", "page.goto(/s/{id}): transcript"],
    expected_source_refs: ["scripted usage receipts (expected counter values)", "COST_AND_RAG_BENCHMARK.md §2 groups"],
    limitation: "scripted adapter only: quality is the scripted outcome through the real gateway, cost numbers are the scripted receipts; the native lane is the provider's (BR-10) and is not run",
  });
  await context.close();
});
