/**
 * S12-P30D · the cell's runtime counts behind `RAG_COVERAGE_REPORT.md` §10 and `OPS_METRICS_BR108.md`. Lane DOMAIN_API_REAL. Read-only: SQL reads and one GET; nothing is written but the receipt.
 *
 *  - QE-P30d-rag-runtime: what the agent's research tools really returned. `ai_native.checkpoints` keeps each TOOL_RESULT's content, so the field level §10.2 calls NOT_RUN can be read. For one tool:
 *    manifest = the distinct `schema_path` of the manifest rows whose `reader_operation` the tool calls (`rag-coverage.v1.json` tool_operations; Problem rows left out); returned = every path, at every
 *    level, of the JSON of its SUCCEEDED results. present = both, missing = manifest only, extra = returned only. The manifest describes the upstream contract and a tool hands the model its reader's
 *    view of it, so missing is not "the field does not exist" and extra is mostly the reader's envelope and its own summary. The group table counts manifest rows, not paths: a row is seen when the
 *    tool of its reader operation returned its path, and it stands beside the catalog's READ_IN_PROCESS for the group.
 *  - QE-P30d-ops-read: `GET ops/metrics` as the Portal ADMIN, every measure. An in-process registry: it holds what happened since control-api last started and is not a deployment number.
 *
 * A3-C (C6): a result path is rebased by the registry's declared `tool_view_paths` (read_alpha's `registry` / `registry_entries`, read_run_spec's
 * `identity`) and a key under a free-form map row is folded into that row before it is compared; before, those two tools read 0 / 1 manifest paths
 * present whatever they returned. Offline reading on the 6f305579 cell (read-only, a3/C_logs/item3_c6_cell_counts.log): read_alpha 46 of 46,
 * read_run_spec 54 of 79 (the 25 missing are route_params of routes no stored spec used).
 * Rerun: `bash /tmp/try22.sh qe-p30d-cell-counts`; the tables are in the log and the receipt. The counts grow with every spec that runs on the cell, so they are one reading, at the cell commit the receipt names.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "@playwright/test";

import { ROOT, handedBody, observe, signedIn, writeReceipt } from "./cell";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const CELL_SH = join(REPO, "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const MANIFEST = join(REPO, "upgrade", "ai_native_loop", "implementation", "quantbt_rag_field_manifest.json");
const REGISTRY = join(REPO, "packages", "contracts", "ai-native", "evals", "rag-coverage.v1.json");
const METRICS = "/api/v1/quantbt/ai-native/ops/metrics";

test.setTimeout(5 * 60_000);

/** One read-only statement on the cell's database. */
function cellSql(sql: string): string {
  return execFileSync("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-X", "-q", "-t", "-A", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }).trim();
}
const rowsOf = <T,>(select: string): T[] => JSON.parse(cellSql(`SELECT coalesce(json_agg(row_to_json(x)), '[]') FROM (${select}) x`)) as T[];

type Field = { schema_path: string | null; reader_operation: string | string[] | null; response_root: string | null; additionalProperties?: boolean };

/** A3-C (C6): a tool result path as the upstream path it stands for (the registry's `tool_view_paths`, first prefix wins). */
function upstreamPath(views: ReadonlyArray<readonly [string, string]> | undefined, path: string): string {
  for (const [from, to] of views ?? []) if (path === from || path.startsWith(`${from}.`) || path.startsWith(`${from}[`)) return `${to}${path.slice(from.length)}`;
  return path;
}
type Result = { name: string; outcome: string; truncated: string | null; content: string | null };

function walk(value: unknown, path: string, into: Set<string>): void {
  into.add(path);
  if (Array.isArray(value)) for (const item of value) walk(item, `${path}[*]`, into);
  else if (value !== null && typeof value === "object") for (const [key, item] of Object.entries(value)) walk(item, `${path}.${key}`, into);
}

test("QE-P30d-rag-runtime: field counts of the agent's real tool results against the manifest, per tool and per group; exposure rows, tool outcomes and the lexical index", async () => {
  const manifest = JSON.parse(readFileSync(MANIFEST, "utf8")) as { groups: { group: string; fields: Field[] }[] };
  const registry = JSON.parse(readFileSync(REGISTRY, "utf8")) as { manifest: { fields: number }; tool_operations: Record<string, string[]>; measurements: { retrieval: { per_group: Record<string, { READ_IN_PROCESS: number }> } };
    tool_view_paths?: Record<string, Array<[string, string]>> };
  /* A3-C (C6): a key under a free-form map row (`additionalProperties`, e.g. a declaration's parameter_space) is that row's, not an extra path. */
  const mapRows = manifest.groups.flatMap((group) => group.fields.filter((field) => field.additionalProperties === true && field.schema_path).map((field) => field.schema_path!));
  const folded = (path: string) => mapRows.find((map) => path.startsWith(`${map}.`)) ?? path;
  const toolsOf = new Map<string, string[]>();
  for (const [tool, operations] of Object.entries(registry.tool_operations)) for (const operation of operations) toolsOf.set(operation, [...(toolsOf.get(operation) ?? []), tool]);
  const operationsOf = (field: Field) => (Array.isArray(field.reader_operation) ? field.reader_operation : field.reader_operation ? [field.reader_operation] : []);
  const readable = (field: Field) => field.schema_path !== null && field.schema_path !== "$" && field.response_root !== "Problem"; // `$` alone says nothing about a field

  const results = rowsOf<Result>(`SELECT e.payload->>'name' AS name, e.payload->>'outcome' AS outcome, c.payload#>>'{result,output,truncated}' AS truncated, c.payload#>>'{result,output,content}' AS content
    FROM ai_native.checkpoints c JOIN ai_native.events e ON e.type = 'tool.call.completed' AND e.attempt_id = c.attempt_id AND e.payload->>'tool_call_id' = c.tool_call_id WHERE c.kind = 'TOOL_RESULT'`);
  /* Every call counts in `calls`; only a successful result enters `seen`, so a cell where every call failed has nothing seen and fails below. */
  const calls = new Map<string, number>();
  const seen = new Map<string, { succeeded: number; truncated: number; unparsed: number; paths: Set<string> }>();
  for (const row of results) {
    if (!(row.name in registry.tool_operations)) continue;
    calls.set(row.name, (calls.get(row.name) ?? 0) + 1);
    if (row.outcome !== "SUCCEEDED") continue;
    const tool = seen.get(row.name) ?? { succeeded: 0, truncated: 0, unparsed: 0, paths: new Set<string>() };
    seen.set(row.name, tool);
    tool.succeeded += 1;
    if (row.truncated === "true") tool.truncated += 1;
    try {
      const raw = new Set<string>();
      walk(handedBody(row.content ?? ""), "$", raw); // one CITED_READ_RESULT layer off (C, ANPI-CITATION-01): the reader view's own paths are what the manifest names
      for (const path of raw) tool.paths.add(folded(upstreamPath(registry.tool_view_paths?.[row.name], path))); // A3-C (C6): the upstream path of the reader view
      tool.paths.delete("$");
    } catch {
      tool.unparsed += 1;
    }
  }

  /* Each line below rests on a read of its own: the table's join against the two tables alone, per tool and in all; the catalog against the registry's own totals. */
  const number = (sql: string) => Number(cellSql(sql));
  expect(results.length, "every TOOL_RESULT row joined one event").toBe(number("SELECT count(*) FROM ai_native.checkpoints WHERE kind = 'TOOL_RESULT'"));
  expect(results.length, "every tool.call.completed joined one TOOL_RESULT row").toBe(number("SELECT count(*) FROM ai_native.events WHERE type = 'tool.call.completed'"));
  const events = rowsOf<{ name: string; calls: number; succeeded: number }>(`SELECT payload->>'name' AS name, count(*)::int AS calls, count(*) FILTER (WHERE payload->>'outcome' = 'SUCCEEDED')::int AS succeeded FROM ai_native.events WHERE type = 'tool.call.completed' GROUP BY 1`);
  const lines: string[] = [`stored tool results of the manifest's tools: ${[...calls.values()].reduce((sum, count) => sum + count, 0)} of ${results.length} TOOL_RESULT rows, each joined to its one tool.call.completed`];
  lines.push("tool | calls | succeeded | truncated | unparsed | manifest paths | present | missing | extra");
  for (const [tool, operations] of Object.entries(registry.tool_operations).sort()) {
    const wanted = new Set(manifest.groups.flatMap((group) => group.fields.filter((field) => readable(field) && operationsOf(field).some((operation) => operations.includes(operation))).map((field) => field.schema_path!)));
    const got = seen.get(tool);
    const present = got ? [...wanted].filter((path) => got.paths.has(path)).length : 0;
    const counted = events.find((row) => row.name === tool);
    expect([calls.get(tool) ?? 0, got?.succeeded ?? 0], `${tool}: the table against the events alone`).toEqual([counted?.calls ?? 0, counted?.succeeded ?? 0]);
    lines.push(`${tool} | ${calls.get(tool) ?? 0} | ${got?.succeeded ?? 0} | ${got?.truncated ?? 0} | ${got?.unparsed ?? 0} | ${wanted.size} | ${present} | ${wanted.size - present} | ${(got?.paths.size ?? 0) - present}`);
  }
  lines.push("group | manifest rows | catalog READ_IN_PROCESS | rows seen at runtime");
  let rowsTotal = 0;
  let seenTotal = 0;
  for (const group of manifest.groups) {
    const rows = group.fields.filter((field) => readable(field) && operationsOf(field).some((operation) => (toolsOf.get(operation) ?? []).some((tool) => seen.get(tool)?.paths.has(field.schema_path!)))).length;
    expect(rows, `${group.group}: seen is a part of the group`).toBeLessThanOrEqual(group.fields.length);
    rowsTotal += group.fields.length;
    seenTotal += rows;
    lines.push(`${group.group} | ${group.fields.length} | ${registry.measurements.retrieval.per_group[group.group]?.READ_IN_PROCESS ?? "not in the registry"} | ${rows}`);
  }
  expect(rowsTotal, "the manifest's rows against the registry's count").toBe(registry.manifest.fields);
  expect(seenTotal, "a successful result carried manifest fields").toBeGreaterThan(0);
  lines.push(`all groups | ${rowsTotal} | ${Object.values(registry.measurements.retrieval.per_group).reduce((sum, row) => sum + row.READ_IN_PROCESS, 0)} | ${seenTotal}`);

  const count = (sql: string) => cellSql(sql).replace(/\n/g, "; ");
  const outcomes = rowsOf<{ outcome: string; n: number }>("SELECT payload->>'outcome' AS outcome, count(*)::int AS n FROM ai_native.events WHERE type = 'tool.call.completed' GROUP BY 1 ORDER BY 1");
  expect(outcomes.reduce((sum, row) => sum + row.n, 0), "the outcomes add up to the stored results").toBe(results.length);
  lines.push(`tool outcomes, all tools (tool.call.completed): ${outcomes.map((row) => `${row.outcome} ${row.n}`).join("; ")}`);
  const exposure = rowsOf<{ line: string; n: number }>(`SELECT channel || ' ' || policy || ' ' || count(*) || ' (complete ' || count(*) FILTER (WHERE complete) || ', truncated ' || count(*) FILTER (WHERE truncated) || ')' AS line, count(*)::int AS n FROM ai_native.exposure_events GROUP BY channel, policy ORDER BY 1`);
  expect(exposure.reduce((sum, row) => sum + row.n, 0), "the exposure lines add up to the table").toBe(number("SELECT count(*) FROM ai_native.exposure_events"));
  lines.push(`exposure_events by channel, policy: ${exposure.map((row) => row.line).join("; ")}`);
  const kinds = rowsOf<{ kind: string; n: number }>("SELECT source_kind AS kind, count(*)::int AS n FROM ai_native.exposure_events GROUP BY 1 ORDER BY 1");
  expect(kinds.reduce((sum, row) => sum + row.n, 0), "the source kinds add up to the table").toBe(number("SELECT count(*) FROM ai_native.exposure_events"));
  lines.push(`exposure_events source_kind: ${kinds.map((row) => `${row.kind} ${row.n}`).join("; ")}; ${count(`SELECT count(DISTINCT operation_id) || ' operations, ' || count(DISTINCT "group") || ' groups, ' || count(DISTINCT session_id) || ' sessions' FROM ai_native.exposure_events`)}`);
  const lexical = [number("SELECT count(*) FROM ai_native.lexical_index"), number("SELECT count(*) FROM ai_native.lexical_index_builds"), number("SELECT count(*) FROM ai_native.lexical_observed_terms")];
  expect(lexical[1], "the lexical index was built").toBeGreaterThan(0);
  lines.push(`lexical_index rows ${lexical[0]}, builds ${lexical[1]}, observed terms ${lexical[2]}`);
  console.log(lines.join("\n"));
  expect(seen.size, "a tool of the manifest answered SUCCEEDED").toBeGreaterThan(0);

  writeReceipt({
    test_id: "QE-P30d-rag-runtime", mapped_requirement_ids: ["QE-T061"], lane: "DOMAIN_API_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: [], actor_roles: [], provider_mode: "TEST_ADAPTER", assertions: lines, network: [], canonical_run_refs: [],
    persistence_assertion_refs: ["read-only SQL: ai_native.checkpoints TOOL_RESULT, ai_native.events tool.call.completed, ai_native.exposure_events, ai_native.lexical_*"],
    expected_source_refs: ["quantbt_rag_field_manifest.json (schema_path, reader_operation)", "packages/contracts/ai-native/evals/rag-coverage.v1.json (tool_operations, retrieval.per_group)"],
    limitation: "one reading of what the specs on this cell happened to ask, so a low count can mean no call asked for it; a tool with 0 manifest paths counts nothing whatever it returned (research.read_alpha maps to no reader operation of the manifest), and another zero tool had no successful call; a stored result is what the model was handed, capped and trimmed by its reader, not the whole upstream answer; an empty array or null hides the paths under it; object keys that are data count as extra; no quality of retrieval or of an answer is measured",
  });
});

test("QE-P30d-ops-delta: one turn moves the ops counts by what the cell stored for that turn", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  type Metrics = { measures: { measure: string; count: number | null }[]; series: { measure: string; labels: Record<string, string>; count: number }[] };
  const read = async (): Promise<Metrics> => {
    const response = await page.request.get(METRICS);
    expect(response.status()).toBe(200);
    network.entries.push({ method: "GET", path: METRICS, status: response.status(), requestId: response.headers()["x-request-id"] ?? null, at: new Date().toISOString() });
    return (await response.json()).metrics as Metrics;
  };
  const count = (metrics: Metrics, measure: string) => metrics.measures.find((row) => row.measure === measure)?.count ?? 0;
  const before = await read();

  await page.goto(`${ROOT}/start`);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: 120_000 });
  await page.getByRole("textbox", { name: "Message" }).fill("scenario:read_context");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
  const stored = async () => {
    const response = await page.request.get(`/api/v1/quantbt/ai-native/sessions/${sessionId}/activity?after_seq=0&limit=200`);
    expect(response.status()).toBe(200);
    return ((await response.json()).items as { type: string; payload: { terminal_reason?: string } }[]);
  };
  await expect.poll(async () => (await stored()).filter((event) => event.type === "turn.completed").some((event) => !/^AWAITING_/.test(event.payload.terminal_reason ?? "")), { timeout: 180_000, intervals: [1_000] }).toBe(true);
  const events = await stored();
  const tools = events.filter((event) => event.type === "tool.call.completed").length;
  const steps = events.filter((event) => event.type === "turn.completed").length;
  expect(tools, "the scenario called a tool").toBeGreaterThan(0);
  /* The model step and the tool are observed as they end; the registry may lag the stored row by a moment. */
  await expect.poll(async () => count(await read(), "tool_latency_ms") - count(before, "tool_latency_ms"), { timeout: 30_000, intervals: [500] }).toBe(tools);
  await expect.poll(async () => count(await read(), "model_latency_ms") - count(before, "model_latency_ms"), { timeout: 30_000, intervals: [500] }).toBe(steps);
  const after = await read();
  const lines: string[] = [];
  for (const [measure, expected, what] of [["queue_wait_ms", 1, "one turn sent"], ["ttft_ms", 1, "one turn sent"], ["tool_latency_ms", tools, `${tools} tool.call.completed events stored`], ["model_latency_ms", steps, `${steps} turn.completed events stored`]] as const) {
    expect(count(after, measure) - count(before, measure), measure).toBe(expected);
    lines.push(`${measure}: ${count(before, measure)} → ${count(after, measure)}, delta ${expected} = ${what}`);
  }
  console.log(lines.join("\n"));
  writeReceipt({
    test_id: "QE-P30d-ops-delta", mapped_requirement_ids: ["QE-T103", "QF-BE-01"], lane: "BROWSER_DOMAIN_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions: lines, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["GET activity of the session: tool.call.completed and turn.completed events"],
    expected_source_refs: ["GET /ai-native/ops/metrics before and after", "GET activity"],
    limitation: "one turn with the scripted adapter on an otherwise idle cell; the other measures need a preview, an analysis or a review and are not moved here; the database write counters are not compared; retention, log ACL and readiness are other rows of QE-T103",
  });
  await context.close();
});

test("QE-P30d-ops-read: every measure of GET ops/metrics as the Portal ADMIN, with what control-api's start limits it to", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const response = await page.request.get(METRICS);
  expect(response.status()).toBe(200);
  /* A `page.request` read fires no page event, so `observe` never sees it. */
  network.entries.push({ method: "GET", path: METRICS, status: response.status(), requestId: response.headers()["x-request-id"] ?? null, at: new Date().toISOString() });
  const body = await response.json();
  expect(body.access.state).toBe("PERMITTED");
  type Measure = { measure: string; state: string; count: number | null };
  type Series = { measure: string; count: number; sum: number; min: number; max: number; p50: number; p95: number; retained: number };
  type Counter = { measure: string; writes: number; window_ms: number; rate_milli_per_s: number | null; rate_state: string };
  const metrics = body.metrics as Record<string, unknown> & { measures: Measure[]; series: Series[]; counters: Counter[] };
  const scalars = Object.fromEntries(Object.entries(metrics).filter(([, value]) => typeof value !== "object" || value === null));
  const lines = [`registry: ${JSON.stringify(scalars)}; ${metrics.measures.length} measures, ${metrics.series.length} series, ${metrics.counters.length} counters`];
  /* A line goes into the receipt after what stands behind it held. */
  for (const measure of metrics.measures) {
    if (measure.state !== "MEASURED") expect(measure.count, `${measure.measure} ${measure.state}`).toBeNull();
    else {
      const parts = measure.measure === "db_write_rate" ? metrics.counters.map((row) => row.writes) : metrics.series.filter((row) => row.measure === measure.measure).map((row) => row.count);
      expect(measure.count, `${measure.measure} is above zero and equals its parts`).toBeGreaterThan(0);
      expect(measure.count).toBe(parts.reduce((sum, value) => sum + value, 0));
    }
    lines.push(`measure ${JSON.stringify(measure)}`);
  }
  expect(metrics.measures.filter((measure) => measure.state === "MEASURED").length, "a measure was observed").toBeGreaterThan(0);
  for (const row of metrics.series) {
    expect(row.count, JSON.stringify(row)).toBeGreaterThan(0);
    expect([row.min <= row.p50, row.p50 <= row.p95, row.p95 <= row.max, row.retained <= row.count, row.sum >= row.min * row.count, row.sum <= row.max * row.count], JSON.stringify(row)).toEqual([true, true, true, true, true, true]);
    lines.push(`series ${JSON.stringify(row)}`);
  }
  for (const row of metrics.counters) {
    if (row.rate_state === "MEASURED") expect(row.rate_milli_per_s, JSON.stringify(row)).toBe(Math.round((row.writes * 1_000_000) / row.window_ms));
    else expect(row.rate_milli_per_s, JSON.stringify(row)).toBeNull();
    lines.push(`counter ${JSON.stringify(row)}`);
  }
  console.log(lines.join("\n"));
  writeReceipt({
    test_id: "QE-P30d-ops-read", mapped_requirement_ids: ["QE-T103", "QF-BE-01"], lane: "DOMAIN_API_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER", assertions: lines, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["the registry is in-process: values are those of the running control-api, not a deployment metric"],
    expected_source_refs: ["GET /ai-native/ops/metrics as the Portal ADMIN"],
    limitation: "one read of one process since its last start: nothing is compared with a target, no value is a deployment SLA, and the ACL half is QE-P13-ops-metrics",
  });
  await context.close();
});
