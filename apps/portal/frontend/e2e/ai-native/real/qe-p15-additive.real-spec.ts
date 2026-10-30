/**
 * QE-T093 (producer additive fields and new unknown states are not misread by the consumer), on the cell (A2 §17; S12-P15).
 * Lane DOMAIN_API_REAL (API reads from the browser context; the consumer code runs in the cell's control-api container).
 *
 * The producer bodies are real: the Evidence Hub and the progress of a COMPLETED built-in Delta run on the cell. The consumer
 * is AI Native's own built code in the control-api container (`dist`): the hub validation the evidence reader runs
 * (`ResearchEvidenceHubResponseSchema`), its C06 projection (`hubMetricCells`, `hubOosPerformance`), the run status the pacing
 * verdict reads (`nativeRunStatus`) and its terminal set (`PACING_TERMINAL_NATIVE`). Each case feeds the real body, then a copy
 * with one producer delta, and compares the consumer's answer with the answer on the real body:
 *  - additive fields (root, inside a metric, inside an availability) leave the projected cells exactly as on the real body;
 *  - an unknown metric availability state is carried verbatim with its value untouched, or the body is refused typed — never
 *    read as AVAILABLE or as any known state;
 *  - an unknown hub readiness is carried verbatim or refused, never read as COMPLETE;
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
const { ResearchEvidenceHubResponseSchema } = require("/opt/control-api/dist/research/evidence.contract.js");
const evidence = require("/opt/control-api/dist/ai-native/context/readers/evidence.js");
const { nativeRunStatus } = require("/opt/control-api/dist/ai-native/experiments/compile.service.js");
const { PACING_TERMINAL_NATIVE } = require("/opt/control-api/dist/ai-native/experiments/dispatch/pacing.service.js");
const clone = (value) => JSON.parse(JSON.stringify(value));
function hub(name, body) {
  const parsed = ResearchEvidenceHubResponseSchema.safeParse(body);
  if (!parsed.success) { const issue = parsed.error.issues[0] || {}; return { name, parsed: false, issue: String(issue.code) + " " + (issue.path || []).join(".") }; }
  return { name, parsed: true, readiness: parsed.data.readiness, cells: evidence.hubMetricCells(parsed.data), oos: evidence.hubOosPerformance(parsed.data) };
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
  hub: [hub("real", real), hub("additive", additive), hub("unknown_metric_state", unknownState), hub("unknown_readiness", unknownReadiness)],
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

test("QE-P15-additive: additive producer fields leave the consumer's projection unchanged, and unknown states are carried verbatim or refused, never read as a known state", async ({ browser }) => {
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
    hub: { name: string; parsed: boolean; issue?: string; readiness?: string; cells?: { metric_id: string; value_decimal: string | null; state: string }[]; oos?: unknown }[];
    progress: { real: { status: string | null; terminal: boolean }; unknown: { status: string | null; terminal: boolean } };
    metric0: { key: string; value: string | null; state: string } | null;
  };
  const [real, additive, unknownState, unknownReadiness] = answer.hub;
  expect(real!.parsed, real!.issue).toBe(true);
  assertions.push(`consumer on the real hub (control-api dist, in the container): validated; ${real!.cells!.length} C06 cells; first ${answer.metric0?.key} = ${answer.metric0?.value} (${answer.metric0?.state})`);

  /* Additive fields. */
  if (additive!.parsed) {
    expect(additive!.cells).toEqual(real!.cells);
    expect(additive!.oos).toEqual(real!.oos);
    assertions.push("copy with additive fields (root, inside metric 1, inside its availability; edited in the test): validated; the C06 cells and the OOS block equal the real body's (the new fields are not read)");
  } else {
    assertions.push(`copy with additive fields: refused by the validation (${additive!.issue}); the reader answers READ_UNAVAILABLE, nothing misread`);
  }

  /* An unknown metric state. */
  if (unknownState!.parsed) {
    const cell = unknownState!.cells![0]!;
    expect(cell.state).toBe("PUBLISHED_IN_A_LATER_RELEASE");
    expect(cell.value_decimal).toBe(real!.cells![0]!.value_decimal);
    expect(unknownState!.cells!.slice(1)).toEqual(real!.cells!.slice(1));
    assertions.push(`copy with metric 1's availability state PUBLISHED_IN_A_LATER_RELEASE: validated; the C06 cell carries the state verbatim with the value untouched (${cell.value_decimal}); the other cells are the real body's`);
  } else {
    assertions.push(`copy with metric 1's availability state PUBLISHED_IN_A_LATER_RELEASE: refused by the validation (${unknownState!.issue}); the reader answers READ_UNAVAILABLE, never AVAILABLE`);
  }

  /* An unknown hub readiness. */
  if (unknownReadiness!.parsed) {
    expect(unknownReadiness!.readiness).toBe("READY_IN_A_LATER_RELEASE");
    assertions.push("copy with hub readiness READY_IN_A_LATER_RELEASE: validated and carried verbatim, not COMPLETE");
  } else {
    assertions.push(`copy with hub readiness READY_IN_A_LATER_RELEASE: refused by the validation (${unknownReadiness!.issue}); never read as COMPLETE`);
  }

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
    limitation: "the producer delta is an edited copy of a real body inside the test (the producer is not changed); the reader's refusal path is its typed READ_UNAVAILABLE (unit-tested)",
  });
  await context.close();
});
