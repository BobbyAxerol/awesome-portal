/**
 * S12-A3 W2B · F10b (A3 §7.4): 05 tells a run whose every order the engine refused from a run with no signal.
 *
 * - the diagnosis line reads the server's EXECUTION row: `computation COMPLETED · every order refused (CODE)`,
 *   `execution OK · some orders refused`, or the typed absence `execution OK · refusal facts not published`;
 * - the pinned run's `orders` row reads the Hub's `core.execution_refusals` as published, or its typed absence
 *   (never a zero from a missing block, never a guess from flat equity).
 */

import { describe, expect, it } from "vitest";

import type { EvidenceHub } from "../../../research/evidenceClient";
import type { AiNativeDiagnosisRow } from "../api/types";
import { diagnosisPart, readoutRows, type RunFacts } from "../state/readout";
import { s7Readout } from "./fixtures";

const RUN = "rrun_a3w2b_000000000000000000000001";

const row = (status: AiNativeDiagnosisRow["status"], basis: string[]): AiNativeDiagnosisRow => ({ check: "EXECUTION", status, basis, refs: ["probe"] });

type Refusals = NonNullable<EvidenceHub["core"]["execution_refusals"]>;
const refusals = (over: Partial<Refusals> = {}): Refusals => ({
  schema_version: "research.p13.execution-refusals.v1", state: "PUBLISHED", reason_code: null, scope: "FULL_CHILD_TAPE",
  source_locator: "quantbt.result.diagnostics", rejected_orders: "498", rejected_bars: "498", filled_bars: "0",
  reject_codes: [{ code: 1, name: "REJECT_INSUFFICIENT_MARGIN" }], ...over,
} as Refusals);

function runWith(core: Partial<EvidenceHub["core"]> | "refused" | "loading", lane: "HISTORICAL" | "CURRENT_SOURCE" = "HISTORICAL"): RunFacts {
  const hub = core === "refused"
    ? { state: "refused" as const, refusal: { message: "Evidence Hub refused", status: 403, code: "RESEARCH_DENIED" } as never }
    : core === "loading"
      ? { state: "loading" as const }
      : { state: "ready" as const, value: { core: { ...core }, series: [] } as unknown as EvidenceHub };
  return { runId: RUN, lane, hub, window: { state: "loading" }, equitySample: { state: "loading" }, transitions: { state: "loading" } } as RunFacts;
}

function ordersRow(run: RunFacts) {
  const rows = readoutRows(s7Readout("available"), { review: "NOT_REQUESTED", profile: null, run });
  const found = rows.find((entry) => entry.key === "orders")!;
  // A batch readout suffixes a present value with the pinned run (runFactRows); the fact itself is what is asserted.
  return { ...found, value: found.value.replace(/ · pinned run \S+$/, "") };
}

describe("S12-A3 W2B · F10b: refused orders on 05", () => {
  it("the diagnosis line says the computation completed and every order was refused, with the engine's code", () => {
    expect(diagnosisPart(row("ISSUE", ["NATIVE_RUNS_COMPLETED", "EVERY_ORDER_REFUSED", "REJECT_INSUFFICIENT_MARGIN", "RUN_LIBRARY_STATUS"])))
      .toBe("computation COMPLETED · every order refused (REJECT_INSUFFICIENT_MARGIN)");
    expect(diagnosisPart(row("ISSUE", ["NATIVE_RUNS_COMPLETED", "EVERY_ORDER_REFUSED", "RUN_LIBRARY_STATUS"])))
      .toBe("computation COMPLETED · every order refused (code not published)");
    expect(diagnosisPart(row("OK", ["NATIVE_RUNS_COMPLETED", "SOME_ORDERS_REFUSED", "RUN_LIBRARY_STATUS"]))).toBe("execution OK · some orders refused");
    expect(diagnosisPart(row("OK", ["NATIVE_RUNS_COMPLETED", "RUN_LIBRARY_STATUS", "REFUSAL_FACTS_NOT_PUBLISHED"]))).toBe("execution OK · refusal facts not published");
    // Unchanged for every other EXECUTION row.
    expect(diagnosisPart(row("OK", ["NATIVE_RUNS_COMPLETED", "RUN_LIBRARY_STATUS"]))).toBe("execution OK");
    expect(diagnosisPart(row("NOT_EVALUATED", ["NODES_ADMITTED", "NATIVE_STATUS_NOT_READ"]))).toBe("execution NOT_EVALUATED");
  });

  it("the orders row reads core.execution_refusals as the Hub published it", () => {
    const every = ordersRow(runWith({ execution_refusals: refusals() }));
    expect(every.value).toBe("every order refused (REJECT_INSUFFICIENT_MARGIN) · 498 refused on 498 bars · 0 bars filled · not a run without a signal");
    expect(every.absent).toBe(false);
    expect(every.label).toBe("engine orders");
    expect(every.title).toContain("core.execution_refusals");

    const some = ordersRow(runWith({ execution_refusals: refusals({ rejected_orders: "3", rejected_bars: "2", filled_bars: "40" }) }));
    expect(some.value).toBe("3 refused on 2 bars · 40 bars filled · REJECT_INSUFFICIENT_MARGIN");
    const none = ordersRow(runWith({ execution_refusals: refusals({ rejected_orders: "0", rejected_bars: "0", filled_bars: "54", reject_codes: [] }) }));
    expect(none.value).toBe("no order refused · 54 bars filled");
    expect(ordersRow(runWith({ execution_refusals: refusals({ reject_codes: [{ code: 7, name: null }] }) })).value).toContain("(REJECT_CODE_7)");
  });

  it("an absent or unpublished block is a typed absence, never 0", () => {
    const missing = ordersRow(runWith({}));
    expect(missing).toMatchObject({ value: "NOT_PUBLISHED · core.execution_refusals not in this Hub", absent: true });
    const unpublished = ordersRow(runWith({ execution_refusals: refusals({ state: "NOT_PUBLISHED", reason_code: "P13_EXECUTION_REFUSALS_ARE_INCOMPATIBLE",
      rejected_orders: null, rejected_bars: null, filled_bars: null, reject_codes: [] }) }));
    expect(unpublished).toMatchObject({ value: "NOT_PUBLISHED · P13_EXECUTION_REFUSALS_ARE_INCOMPATIBLE", absent: true });
    expect(ordersRow(runWith("refused"))).toMatchObject({ value: "NOT_READ · Evidence Hub not readable", absent: true });
    expect(ordersRow(runWith("loading"))).toMatchObject({ value: "reading the Evidence Hub", absent: true });
    expect(ordersRow(runWith({ execution_refusals: refusals() }, "CURRENT_SOURCE"))).toMatchObject({ absent: true });
    for (const value of [missing.value, unpublished.value]) expect(value).not.toMatch(/\b0\b/);
  });
});
