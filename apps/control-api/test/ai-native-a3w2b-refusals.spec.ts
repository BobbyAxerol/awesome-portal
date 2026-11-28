/**
 * S12-A3 W2B · F10b (A3 §7.4): the readout's EXECUTION row reads the engine's order refusals.
 *
 * A run whose every order QuantBT refused (`REJECT_INSUFFICIENT_MARGIN`) completes with flat equity. Before this change
 * the readout said `execution OK · NATIVE_RUNS_COMPLETED`, so 05 read it like a run with no signal. The Hub now carries
 * `core.execution_refusals` (research-a3w2b-execution-refusals.spec.ts); the run authority port passes it on and the
 * readout turns it into: ISSUE `EVERY_ORDER_REFUSED` + the engine's first code, OK `SOME_ORDERS_REFUSED`, OK
 * `REFUSAL_FACTS_NOT_PUBLISHED` (typed absence), or nothing when the Hub was not read. A failed run still wins.
 */

import { describe, expect, it, vi } from "vitest";

import { AiNativeClock } from "../src/ai-native/clock";
import { RealRunAdmission } from "../src/ai-native/experiments/dispatch/real-run-admission";
import type { AiNativeReadout } from "../src/ai-native/memory/memory.contract";
import { withNativeRunFacts, type RunRefusalFacts } from "../src/ai-native/memory/readout.logic";
import { AiNativeReadoutService } from "../src/ai-native/memory/readout.service";

class ManualClock extends AiNativeClock {
  override now(): number { return 1_790_900_000_000; }
}

const RUN = "rrun_a3w2b_000000000000000000000001";
const RUN_B = "rrun_a3w2b_000000000000000000000002";

const refusals = (over: Partial<RunRefusalFacts> = {}): RunRefusalFacts => ({
  state: "PUBLISHED", rejected_orders: "498", filled_bars: "0", reject_codes: [{ code: 1, name: "REJECT_INSUFFICIENT_MARGIN" }], ...over,
});
const sized = refusals({ rejected_orders: "0", filled_bars: "54", reject_codes: [] });

function readoutOf(nodes: { node_key: string; run_id: string; link_kind: "NEW" | "REUSE" }[] = [{ node_key: "probe", run_id: RUN, link_kind: "NEW" }]): AiNativeReadout {
  return {
    schema_version: "ai_native.readout.v1",
    source_kind: "REAL",
    scope: { experiment_id: "exp_aaaaaaaaaaaaaaaaaaaa", node_id: null, run_ids: nodes.map((node) => node.run_id), lane: "HISTORICAL" },
    ran: { nodes },
    diagnosis: [{ check: "EXECUTION", status: "NOT_EVALUATED", basis: ["NODES_ADMITTED", "NATIVE_STATUS_NOT_READ"], refs: nodes.map((node) => node.node_key) }],
    etag: "\"stored\"",
    as_of_utc_ms: 1,
  } as unknown as AiNativeReadout;
}

type Evidence = Record<string, { state: string; readiness: string; refusals?: RunRefusalFacts | null }>;
const facts = (statuses: Record<string, string>, evidence: Evidence = {}) => ({ statuses: new Map(Object.entries(statuses)), evidence: new Map(Object.entries(evidence)) });
const hub = (refused: RunRefusalFacts | null) => ({ state: "AVAILABLE", readiness: "COMPLETE", refusals: refused });
const execution = (readout: AiNativeReadout) => readout.diagnosis.find((row) => row.check === "EXECUTION")!;

describe("S12-A3 W2B · F10b: the readout EXECUTION row with the engine's order refusals", () => {
  it("a completed run whose every order was refused is ISSUE EVERY_ORDER_REFUSED with the engine code, not OK", () => {
    expect(execution(withNativeRunFacts(readoutOf(), facts({ [RUN]: "COMPLETED" }, { [RUN]: hub(refusals()) })))).toEqual({
      check: "EXECUTION", status: "ISSUE",
      basis: ["NATIVE_RUNS_COMPLETED", "EVERY_ORDER_REFUSED", "REJECT_INSUFFICIENT_MARGIN", "RUN_LIBRARY_STATUS"], refs: ["probe"],
    });
  });

  it("names only the refused node of a batch; an unnamed engine code keeps its number", () => {
    const two = readoutOf([{ node_key: "a", run_id: RUN, link_kind: "NEW" }, { node_key: "b", run_id: RUN_B, link_kind: "NEW" }]);
    const row = execution(withNativeRunFacts(two, facts({ [RUN]: "COMPLETED", [RUN_B]: "COMPLETED" },
      { [RUN]: hub(sized), [RUN_B]: hub(refusals({ reject_codes: [{ code: 7, name: null }] })) })));
    expect(row).toEqual({ check: "EXECUTION", status: "ISSUE", basis: ["NATIVE_RUNS_COMPLETED", "EVERY_ORDER_REFUSED", "REJECT_CODE_7", "RUN_LIBRARY_STATUS"], refs: ["b"] });
  });

  it("some refused orders keep OK and say so; a sized run with no refusal is the plain OK", () => {
    expect(execution(withNativeRunFacts(readoutOf(), facts({ [RUN]: "COMPLETED" }, { [RUN]: hub(refusals({ filled_bars: "12" })) }))))
      .toEqual({ check: "EXECUTION", status: "OK", basis: ["NATIVE_RUNS_COMPLETED", "SOME_ORDERS_REFUSED", "RUN_LIBRARY_STATUS"], refs: ["probe"] });
    expect(execution(withNativeRunFacts(readoutOf(), facts({ [RUN]: "COMPLETED" }, { [RUN]: hub(sized) }))))
      .toEqual({ check: "EXECUTION", status: "OK", basis: ["NATIVE_RUNS_COMPLETED", "RUN_LIBRARY_STATUS"], refs: ["probe"] });
  });

  it("a Hub without the facts is the typed absence REFUSAL_FACTS_NOT_PUBLISHED; an unread Hub adds nothing", () => {
    const absent = { check: "EXECUTION", status: "OK", basis: ["NATIVE_RUNS_COMPLETED", "RUN_LIBRARY_STATUS", "REFUSAL_FACTS_NOT_PUBLISHED"], refs: ["probe"] };
    expect(execution(withNativeRunFacts(readoutOf(), facts({ [RUN]: "COMPLETED" }, { [RUN]: hub(null) })))).toEqual(absent);
    expect(execution(withNativeRunFacts(readoutOf(), facts({ [RUN]: "COMPLETED" },
      { [RUN]: hub(refusals({ state: "NOT_PUBLISHED", rejected_orders: null, filled_bars: null, reject_codes: [] })) })))).toEqual(absent);
    expect(execution(withNativeRunFacts(readoutOf(), facts({ [RUN]: "COMPLETED" }))))
      .toEqual({ check: "EXECUTION", status: "OK", basis: ["NATIVE_RUNS_COMPLETED", "RUN_LIBRARY_STATUS"], refs: ["probe"] });
  });

  it("a failed or still running run is not refined by refusal facts", () => {
    expect(execution(withNativeRunFacts(readoutOf(), facts({ [RUN]: "FAILED" }, { [RUN]: hub(refusals()) }))))
      .toMatchObject({ status: "ISSUE", basis: ["NATIVE_RUN_FAILED", "RUN_LIBRARY_STATUS"] });
    expect(execution(withNativeRunFacts(readoutOf(), facts({ [RUN]: "RUNNING" }, { [RUN]: hub(refusals()) }))))
      .toMatchObject({ status: "NOT_EVALUATED", basis: ["NATIVE_RUNS_IN_PROGRESS", "RUN_LIBRARY_STATUS"] });
  });

  it("the REAL run authority passes the Hub's core.execution_refusals verbatim, null when the Hub has none", async () => {
    const published = { schema_version: "research.p13.execution-refusals.v1", state: "PUBLISHED", reason_code: null, scope: "FULL_CHILD_TAPE",
      source_locator: "quantbt.result.diagnostics", rejected_orders: "498", rejected_bars: "498", filled_bars: "0",
      reject_codes: [{ code: 1, name: "REJECT_INSUFFICIENT_MARGIN" }] };
    const hubOf = (core: Record<string, unknown>) => ({ availability: { state: "AVAILABLE", reason_code: null }, readiness: "COMPLETE", revision: null, as_of_utc_ms: 1, core });
    const evidence = { hub: vi.fn().mockResolvedValueOnce(hubOf({ execution_refusals: published })).mockResolvedValueOnce(hubOf({})) };
    const admission = new RealRunAdmission({} as never, {} as never, {} as never, {} as never, evidence as never);
    const scope = { workspaceId: "ws", actorUserId: "user" };
    await expect(admission.evidenceAvailability(scope, RUN)).resolves.toMatchObject({ kind: "OK", body: { execution_refusals: published } });
    await expect(admission.evidenceAvailability(scope, RUN)).resolves.toMatchObject({ kind: "OK", body: { execution_refusals: null } });
  });

  it("the readout read carries the refusal through to the EXECUTION row and its ETag", async () => {
    const answer = (refused: unknown) => ({
      runtime: "REAL" as const,
      runStatuses: vi.fn().mockResolvedValue({ kind: "OK", status: 200, body: [{ run_id: RUN, status: "COMPLETED", status_basis: "DURABLE_LIFECYCLE" }] }),
      evidenceAvailability: vi.fn().mockResolvedValue({ kind: "OK", status: 200, body: {
        availability: { state: "AVAILABLE", reason_code: null }, readiness: "COMPLETE", revision: null, as_of_utc_ms: 1, execution_refusals: refused } }),
    });
    const read = async (refused: unknown) => {
      const store = { withActor: async (_actor: unknown, _mode: unknown, fn: (unit: unknown) => unknown) => fn({}) };
      const service = new AiNativeReadoutService(store as never, new ManualClock(),
        { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_READOUT: "true", AI_NATIVE_REVIEW_MAX_ATTEMPTS_PER_SCOPE: 3, AI_NATIVE_REVIEW_EVIDENCE_TIMEOUT_MS: 1_000 } as never,
        answer(refused) as never);
      vi.spyOn(service, "readIn").mockResolvedValue(readoutOf());
      return service.read({ actorUserId: "user" }, "ws", "ses_aaaaaaaaaaaaaaaaaaaa");
    };
    const refused = await read({ state: "PUBLISHED", rejected_orders: "498", filled_bars: "0", reject_codes: [{ code: 1, name: "REJECT_INSUFFICIENT_MARGIN" }] });
    expect(execution(refused.body)).toMatchObject({ status: "ISSUE", basis: ["NATIVE_RUNS_COMPLETED", "EVERY_ORDER_REFUSED", "REJECT_INSUFFICIENT_MARGIN", "RUN_LIBRARY_STATUS"] });
    const unpublished = await read(null);
    expect(execution(unpublished.body)).toMatchObject({ status: "OK", basis: ["NATIVE_RUNS_COMPLETED", "RUN_LIBRARY_STATUS", "REFUSAL_FACTS_NOT_PUBLISHED"] });
    expect(refused.etag).not.toBe(unpublished.etag);
  });
});
