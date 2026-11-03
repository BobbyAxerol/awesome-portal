/**
 * QE-T093 (producer additive fields and new unknown states are not misread by the consumer), on the cell (A2 §17; S12-P15).
 * Lane DOMAIN_API_REAL (API reads from the browser context; the consumer code runs in the cell's control-api container).
 *
 * The producer bodies are real: the Evidence Hub and the progress of a COMPLETED built-in Delta run on the cell. The consumer
 * is AI Native's own built code in the control-api container (`dist`): A3-C (C4, A3 §8.3) the layered hub read the evidence
 * readers run (`hubOfProducer`), its C06 projection (`hubMetricCells`, `hubOosPerformance`), the run status the pacing
 * verdict reads (`nativeRunStatus`) and its terminal set (`PACING_TERMINAL_NATIVE`). Each case feeds the real body, then a copy
 * with one producer delta, and compares the consumer's answer with the answer on the real body:
 *  - additive fields (root, inside a metric, inside an availability) are READ: the projected cells and the OOS block equal the
 *    real body's, the new keys are reported as UNKNOWN_FIELD drift and appear nowhere in the read data (A3-C: no longer refused);
 *  - an unknown metric availability state (a required field) is refused typed PRODUCER_UNKNOWN_CRITICAL_STATE at its path,
 *    never read as AVAILABLE or as any known state;
 *  - an unknown hub readiness is refused typed PRODUCER_UNKNOWN_CRITICAL_STATE, never read as COMPLETE;
 *  - a breaking schema version is refused PRODUCER_BREAKING_VERSION and another run id PRODUCER_PROVENANCE_MISMATCH;
 *  - an unknown run status is read verbatim and is not terminal for pacing (the slot stays held, the safe side).
 * The copies are edited inside the test (labelled), the producer is never changed.
 *
 * The contract half (lane I): `ai-native-session.contract.spec.ts` (closed enums of AI Native's own contract) and the FE's
 * `__tests__/unknownEnum.test.tsx`.
 */
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext } from "@playwright/test";

import { observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const CELL_SH = join(REPO, "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const ALPHA = "delta-rsi-polynomial-alpha";

test.setTimeout(15 * 60_000);

/** Runs in the control-api container: the consumer's own built modules on the bodies read from stdin. */
const CONSUMER_JS = `
require("/opt/control-api/node_modules/reflect-metadata");
const input = JSON.parse(require("fs").readFileSync(0, "utf8"));
const { hubOfProducer } = require("/opt/control-api/dist/ai-native/context/evidence-reader.js");
const evidence = require("/opt/control-api/dist/ai-native/context/readers/evidence.js");
const { nativeRunStatus } = require("/opt/control-api/dist/ai-native/experiments/compile.service.js");
const { PACING_TERMINAL_NATIVE } = require("/opt/control-api/dist/ai-native/experiments/dispatch/pacing.service.js");
const clone = (value) => JSON.parse(JSON.stringify(value));
function hub(name, body, runId) {
  const read = hubOfProducer(body, runId === undefined ? body.run_id : runId);
  if (!read.ok) return { name, parsed: false, code: read.code, path: read.path };
  return { name, parsed: true, readiness: read.data.readiness, cells: evidence.hubMetricCells(read.data), oos: evidence.hubOosPerformance(read.data),
    drift: read.drift.map((row) => row.kind + " " + row.path), leaked: JSON.stringify(read.data).includes("future_") };
}
const real = input.hub;
const additive = clone(real);
additive.future_root_field = { introduced_by: "a later producer" };
if (additive.metrics[0]) { additive.metrics[0].future_metric_field = "z"; additive.metrics[0].availability.future_note = "n"; }
const unknownState = clone(real);
if (unknownState.metrics[0]) unknownState.metrics[0].availability.state = "PUBLISHED_IN_A_LATER_RELEASE";
const unknownReadiness = clone(real);
unknownReadiness.readiness = "READY_IN_A_LATER_RELEASE";
const progress = input.progress;
const progressNew = clone(progress);
if (progressNew.current) progressNew.current.effective_status = "PAUSED_IN_A_LATER_RELEASE";
progressNew.future_progress_field = 1;
const status = (body) => { const read = nativeRunStatus(body); return { status: read.status, terminal: read.status !== null && PACING_TERMINAL_NATIVE.has(read.status) }; };
process.stdout.write(JSON.stringify({
  hub: [hub("real", real), hub("additive", additive), hub("unknown_metric_state", unknownState), hub("unknown_readiness", unknownReadiness),
    hub("breaking_version", Object.assign(clone(real), { schema_version: "research.evidence-hub.v2" })), hub("other_run", real, "rrun_ffffffffffffffffffffffffffffffff")],
  progress: { real: status(progress), unknown: status(progressNew) },
  metric0: real.metrics[0] ? { key: real.metrics[0].key, value: real.metrics[0].value, state: real.metrics[0].availability.state } : null,
}));
`;

function runConsumer(stdin: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("bash", [CELL_SH, "compose", "exec", "-T", "control-api", "node", "-e", CONSUMER_JS]);
    let out = "", err = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.stderr.on("data", (chunk) => { err += chunk; });
    child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`consumer exited ${code}: ${err.slice(-800)}`))));
    child.stdin.end(stdin);
  });
}

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

test("QE-P15-additive: additive producer fields are read with the projection unchanged and reported as drift; unknown critical states, a breaking version and another run are refused typed", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];

  const library = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&alpha=${ALPHA}&status=COMPLETED&limit=20`);
  let runId = "";
  let hubBody: any = null;
  for (const item of (library.items ?? []) as { run_id: string }[]) {
    const body = await getJson(context, `/api/v1/quantbt/runs/${item.run_id}/evidence`);
    if (body.readiness === "COMPLETE" && Array.isArray(body.metrics) && body.metrics.length > 0) { runId = item.run_id; hubBody = body; break; }
  }
  expect(runId, "a COMPLETED built-in Delta run with a COMPLETE hub and metrics").toMatch(/^rrun_/);
  const progressBody = await getJson(context, `/api/v1/research/runs/${runId}/progress`);
  assertions.push(`producer bodies (real, cell): GET /quantbt/runs/${runId}/evidence (readiness ${hubBody.readiness}, revision ${hubBody.revision}, ${hubBody.metrics.length} metrics) and GET /research/runs/${runId}/progress (effective status ${progressBody.current?.effective_status})`);

  const answer = JSON.parse(await runConsumer(JSON.stringify({ hub: hubBody, progress: progressBody }))) as {
    hub: { name: string; parsed: boolean; code?: string; path?: string; readiness?: string; cells?: { metric_id: string; value_decimal: string | null; state: string }[]; oos?: unknown;
      drift?: string[]; leaked?: boolean }[];
    progress: { real: { status: string | null; terminal: boolean }; unknown: { status: string | null; terminal: boolean } };
    metric0: { key: string; value: string | null; state: string } | null;
  };
  const [real, additive, unknownState, unknownReadiness, breaking, otherRun] = answer.hub;
  expect(real!.parsed, real!.code).toBe(true);
  expect(real!.drift).toEqual([]);
  assertions.push(`consumer on the real hub (control-api dist, in the container): validated; ${real!.cells!.length} C06 cells; first ${answer.metric0?.key} = ${answer.metric0?.value} (${answer.metric0?.state})`);

  /* Additive fields: read, same projection, drift reported, nothing leaked (A3-C, C4). */
  expect(additive!.parsed, `${additive!.code} ${additive!.path}`).toBe(true);
  expect(additive!.cells).toEqual(real!.cells);
  expect(additive!.oos).toEqual(real!.oos);
  expect([...additive!.drift!].sort()).toEqual(["UNKNOWN_FIELD $.future_root_field", "UNKNOWN_FIELD $.metrics[0].availability.future_note",
    "UNKNOWN_FIELD $.metrics[0].future_metric_field"]);
  expect(additive!.leaked).toBe(false);
  assertions.push(`copy with additive fields (root, inside metric 1, inside its availability; edited in the test): read; the C06 cells and the OOS block equal the real body's; drift ${additive!.drift!.join(", ")}; the new keys are not in the read data`);

  /* An unknown metric state (required field): refused typed. */
  expect(unknownState).toMatchObject({ parsed: false, code: "PRODUCER_UNKNOWN_CRITICAL_STATE", path: "$.metrics[0].availability.state" });
  assertions.push(`copy with metric 1's availability state PUBLISHED_IN_A_LATER_RELEASE: refused ${unknownState!.code} at ${unknownState!.path}; never AVAILABLE`);

  /* An unknown hub readiness: refused typed. */
  expect(unknownReadiness).toMatchObject({ parsed: false, code: "PRODUCER_UNKNOWN_CRITICAL_STATE", path: "$.readiness" });
  assertions.push(`copy with hub readiness READY_IN_A_LATER_RELEASE: refused ${unknownReadiness!.code} at ${unknownReadiness!.path}; never COMPLETE`);

  /* A breaking version and another run: refused typed. */
  expect(breaking).toMatchObject({ parsed: false, code: "PRODUCER_BREAKING_VERSION", path: "$.schema_version" });
  expect(otherRun).toMatchObject({ parsed: false, code: "PRODUCER_PROVENANCE_MISMATCH", path: "$.run_id" });
  assertions.push(`copy with schema_version research.evidence-hub.v2: refused ${breaking!.code}; the real body read for another run id: refused ${otherRun!.code}`);

  /* An unknown run status for pacing. */
  expect(answer.progress.real).toEqual({ status: progressBody.current?.effective_status, terminal: true });
  expect(answer.progress.unknown).toEqual({ status: "PAUSED_IN_A_LATER_RELEASE", terminal: false });
  assertions.push(`pacing on the real progress: status ${answer.progress.real.status}, terminal ${answer.progress.real.terminal}; on a copy with effective status PAUSED_IN_A_LATER_RELEASE and an additive field: status read verbatim, terminal false (the pacing slot stays held, never released by a state it does not know)`);

  writeReceipt({
    test_id: "QE-P15-additive",
    mapped_requirement_ids: ["QE-T093"],
    lane: "DOMAIN_API_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: [runId],
    persistence_assertion_refs: ["the consumer's answer computed in the cell's control-api container on the real bodies"],
    expected_source_refs: [`GET /quantbt/runs/${runId}/evidence`, `GET /research/runs/${runId}/progress`],
    limitation: "the producer delta is an edited copy of a real body inside the test (the producer is not changed); the tool's READ_UNAVAILABLE message naming the refusal is unit-tested (ai-native-a3c-producer-compat.spec.ts)",
  });
  await context.close();
});
