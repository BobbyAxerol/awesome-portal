/**
 * S11-C4 · screen 05 inputs and the C4 follow-ups on the browser side
 * (state / api only; the screens are A-lane files):
 *
 *  - BR-34 / F5-30: the snapshot's derived evidence axis (readout on) is a
 *    known chip value, wins over the browser's own projection for the run and
 *    lane the server selected, and a lane switch sends `lane` when the server
 *    names a selected lane (else the S2 UI_SELECTION pin edit);
 *  - F5-18: notional unit and fill timing from the Evidence Hub's published
 *    `core.native_execution`, else the typed absence naming the field;
 *  - F5-19: the current-source passport publishes no unit: the value is shown
 *    with `unit not published` and is not citable (no invented FRACTION);
 *  - F6-21: dataset catalog v2 → v1 fallback as the public contract declares
 *    it (both operations published), both paths, contract fixtures only;
 *  - B5-F15-02: 04 plan inputs read pin names and declared FIXED values from
 *    the B1 revision contract read of the plan's own workspace revision.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { readDatasetCatalog, resetDatasetRouteMemory } from "../../../research/datasetClient";
import type { CurrentSourceEvidence, EvidenceHub } from "../../../research/evidenceClient";
import { createActionDispatcher } from "../api/actionDispatcher";
import type { AiNativeDraftRevisionContract, AiNativePlanRevision, SessionSnapshot } from "../api/types";
import { snapshotAxisChips } from "../state/axes";
import type { ConversationProjection, ReceiptEntry } from "../state/conversation";
import { evidenceViewFor, laneContextPatch, serverEvidenceView } from "../state/readResults";
import { currentSourceRows, hubRows } from "../state/researchEvidence";
import { pinNamesOf, planInputsOf } from "../state/verifyInputs";
import { affordance, evidenceHub, HUB_VALUES, readReceipt, RUN_A, RUN_B, SID, snapshot } from "./fixtures";

const ROOT = join(__dirname, "..", "..", "..", "..", "..", "..", "..");
function contractJson<T>(path: string): T {
  return JSON.parse(readFileSync(join(ROOT, "packages/contracts", path), "utf8")) as T;
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetDatasetRouteMemory();
});

const REV = `p13r1_${"e".repeat(64)}`;
const projectionWith = (receipts: ReceiptEntry[]): ConversationProjection => ({ receipts, evidence: [] }) as unknown as ConversationProjection;
const entry = (sequence: number, patch: Parameters<typeof readReceipt>[0] = {}): ReceiptEntry =>
  ({ key: `receipt:tc_${sequence}`, toolCallId: `tc_${sequence}`, toolName: "research.read_evidence", outcome: "SUCCEEDED", receipt: readReceipt(patch), sequence, atUtcMs: 1 }) as unknown as ReceiptEntry;
const derived = (patch: Partial<SessionSnapshot["axes"]>, selected: Partial<SessionSnapshot["selected"]>): SessionSnapshot =>
  snapshot({ selected: { task_id: null, turn_id: null, run_ref: RUN_A, lane: "HISTORICAL", revision: REV, ...selected }, axes: { ...snapshot().axes, run: null, ...patch } });

describe("S11-C4 · BR-34 / F5-30 the derived evidence axis on screen 05 (state / api)", () => {
  it("every derived evidence value is a known chip (never `unknown state`); the title names the read, never a number", () => {
    for (const value of ["PENDING", "AVAILABLE", "PARTIAL", "UNAVAILABLE_IN_LANE", "ABSENT"] as const) {
      const chip = snapshotAxisChips({ ...snapshot().axes, evidence: value, evidence_detail: { source: "READ_RECEIPT", read_at_utc_ms: 1, code: value === "ABSENT" ? "NOT_PUBLISHED" : null, lane_state: null } }).find((row) => row.axis === "evidence")!;
      expect(chip.value).toBe(value);
      expect(chip.raw).toBeUndefined();
      expect(chip.absent).toBe(value !== "AVAILABLE" && value !== "PARTIAL");
      expect(chip.title).toContain("persisted");
    }
    const absent = snapshotAxisChips({ ...snapshot().axes, evidence: "ABSENT", evidence_detail: { source: "EVIDENCE_CARD", read_at_utc_ms: 1, code: "NOT_PUBLISHED", lane_state: null } }).find((row) => row.axis === "evidence")!;
    expect(absent.title).toContain("NOT_PUBLISHED");
  });

  it("the server's axis wins for the run and lane it selected; the other lane and another run fall back to the browser's projection", () => {
    const projection = projectionWith([entry(3, { complete: false, truncated: true })]);
    const snap = derived({ evidence: "AVAILABLE", evidence_detail: { source: "READ_RECEIPT", read_at_utc_ms: 9, code: null, lane_state: null } }, {});
    expect(serverEvidenceView(snap, RUN_A, "HISTORICAL")).toMatchObject({ readiness: "AVAILABLE", code: null, revision: REV });
    expect(evidenceViewFor(projection, snap, RUN_A, "HISTORICAL").readiness).toBe("AVAILABLE");
    expect(serverEvidenceView(snap, RUN_A, "CURRENT_SOURCE")).toBeNull();
    expect(evidenceViewFor(projection, snap, RUN_A, "CURRENT_SOURCE").readiness).toBe("NOT_READ");
    expect(serverEvidenceView(snap, RUN_B, "HISTORICAL")).toBeNull();
    /* The S10 snapshot (readout off: nothing selected, NOT_OBSERVED / UNBOUND) never overrides the projection. */
    expect(evidenceViewFor(projection, snapshot({ axes: { ...snapshot().axes, evidence: "NOT_OBSERVED" } }), RUN_A, "HISTORICAL").readiness).toBe("PARTIAL");
    const conflict = derived({ evidence: "UNAVAILABLE_IN_LANE", evidence_detail: { source: "READ_RECEIPT", read_at_utc_ms: 9, code: "CURRENT_SOURCE_LANE_CONFLICT", lane_state: "PENDING_RETENTION" } }, { lane: "CURRENT_SOURCE" });
    expect(serverEvidenceView(conflict, RUN_A, "CURRENT_SOURCE")).toMatchObject({ readiness: "UNAVAILABLE_IN_LANE", code: "CURRENT_SOURCE_LANE_CONFLICT", laneState: "PENDING_RETENTION" });
    expect(serverEvidenceView(derived({ evidence: "NOT_OBSERVED" }, { revision: null }), RUN_A, "HISTORICAL")).toMatchObject({ readiness: "NOT_READ", revision: null });
  });

  it("a lane switch sends `lane` when the server names a selected lane, else the S2 pin edit; the dispatcher carries it", async () => {
    const pinned = derived({ evidence: "NOT_OBSERVED" }, { revision: null });
    expect(laneContextPatch(pinned, "CURRENT_SOURCE")).toEqual({ lane: "CURRENT_SOURCE" });
    expect(laneContextPatch(pinned, "HISTORICAL")).toBeNull();
    const s10 = snapshot({ context: { ...snapshot().context, pinned_refs: [{ ref_kind: "RUN", ref: RUN_A }] } });
    expect(laneContextPatch(s10, "CURRENT_SOURCE")).toEqual({ pin: [{ ref_kind: "UI_SELECTION", ref: "lane:CURRENT_SOURCE" }], unpin: [] });
    const api = { sendMessage: vi.fn(), retryTurn: vi.fn(), patchContext: vi.fn().mockResolvedValue({}), controlTask: vi.fn(), replyInteraction: vi.fn() };
    const dispatcher = createActionDispatcher({ api, navigate: vi.fn(), currentContextRevision: () => 1 } as never);
    await dispatcher.dispatch(affordance({ action_id: "context.update", target_ref: SID }), { action_id: "context.update", sessionId: SID, lane: "CURRENT_SOURCE" });
    expect(api.patchContext).toHaveBeenCalledWith(SID, { expected_revision: 1, lane: "CURRENT_SOURCE" });
  });
});

describe("S11-C4 · F5-18 / F5-19 units from published fields, typed absence elsewhere", () => {
  const hub = (nativeExecution: Record<string, unknown> | null) => {
    const body = evidenceHub({ values: HUB_VALUES }) as unknown as Record<string, unknown> & { core: Record<string, unknown> };
    return { ...body, core: { ...body.core, ...(nativeExecution ? { native_execution: nativeExecution } : {}) } } as unknown as EvidenceHub;
  };
  const native = { schema_version: "research.native-route-result.v1", execution_route: "intrabar_bracket", authority: "PINNED_QUANTBT_ACCOUNTING_NOT_PORTAL_PNL",
    input_protocol: "DELTA_CLOSE_BRACKET_INTENTS_V1", clock: "KNOWN_CLOSE_NEXT_BAR_INTRABAR", position_unit: "CONTRACT_QUANTITY", target_notional: "2000" };

  it("F5-18: the Hub's core.native_execution publishes the position unit, target notional and clock: shown verbatim, the target's currency named absent", () => {
    const rows = hubRows(hub(native), RUN_A);
    const notional = rows.find((row) => row.key === "notional_unit")!;
    const timing = rows.find((row) => row.key === "fill_timing")!;
    expect([notional.value, notional.absent]).toEqual(["CONTRACT_QUANTITY · target notional 2000", false]);
    expect(notional.title).toContain("core.native_execution.position_unit");
    expect(notional.title).toContain("currency not published");
    expect([timing.value, timing.absent]).toEqual(["KNOWN_CLOSE_NEXT_BAR_INTRABAR · intrabar_bracket", false]);
  });

  it("F5-18: a Hub without core.native_execution keeps the typed absence and names the missing producer field", () => {
    const rows = hubRows(hub(null), RUN_A);
    for (const key of ["notional_unit", "fill_timing"]) {
      const row = rows.find((item) => item.key === key)!;
      expect([row.value, row.absent]).toEqual(["not measured · inferred", true]);
      expect(row.title).toContain("core.native_execution not published");
    }
  });

  it("F5-19: the passport's max_drawdown_fraction is shown with `unit not published` and is not citable; v2 sharpe / decay read only when AVAILABLE", () => {
    const fact = (value: string | null) => ({ state: value === null ? "NOT_PUBLISHED" : "AVAILABLE", reason_code: value === null ? "NOT_PUBLISHED" : null, value, origin: "ENGINE_DIRECT", scope: "OOS" });
    const evidence = { schema_version: "research.current-source-evidence.v1", revision: REV, passport: { max_drawdown_fraction: "0.12" },
      summary_analytics_v2: { metrics: { sharpe: fact("1.4"), sharpe_decay: fact(null) } } } as unknown as CurrentSourceEvidence;
    const rows = currentSourceRows(evidence, RUN_A);
    const mdd = rows.find((row) => row.key === "max_drawdown_fraction")!;
    expect([mdd.value, mdd.absent, mdd.c06]).toEqual(["0.12 · unit not published", false, null]);
    expect(JSON.stringify(rows)).not.toContain("FRACTION\"");
    const sharpe = rows.find((row) => row.key === "sharpe")!;
    expect([sharpe.value, sharpe.absent, sharpe.c06]).toEqual(["1.4 · unit not published", false, null]);
    expect(sharpe.title).toContain("summary_analytics_v2.metrics.sharpe");
    const decay = rows.find((row) => row.key === "decay")!;
    expect([decay.value, decay.absent]).toEqual(["NOT_PUBLISHED", true]);
    const bare = currentSourceRows({ ...evidence, summary_analytics_v2: undefined } as unknown as CurrentSourceEvidence, RUN_A);
    expect(bare.find((row) => row.key === "sharpe")).toMatchObject({ value: "NOT_PUBLISHED", absent: true });
    for (const row of [...rows, ...bare]) expect(["0", "-", "N/A"]).not.toContain(row.value);
  });
});

describe("S11-C4 · F6-21 dataset catalog v2 → v1 fallback, decided from the public contract", () => {
  const v2 = contractJson<{ schema_version: string }>("fixtures/research-dataset-catalog.v2.healthy.valid.json");
  const v1 = contractJson<{ schema_version: string }>("fixtures/research-preflight.dataset-catalog.valid.json");
  const respond = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("the public contract publishes both reads: researchDatasetCatalogGetV2 (catalog-v2) and researchDatasetCatalogGetV1 (the v1 list)", () => {
    const index = contractJson<{ paths: Record<string, { get?: { operationId?: string } }> }>("openapi/research-dataset-index.openapi.json");
    const preflight = contractJson<{ paths: Record<string, { get?: { operationId?: string } }> }>("openapi/research-preflight.openapi.json");
    expect(index.paths["/api/v1/research/datasets/catalog-v2"]?.get?.operationId).toBe("researchDatasetCatalogGetV2");
    expect(preflight.paths["/api/v1/research/datasets"]?.get?.operationId).toBe("researchDatasetCatalogGetV1");
    expect([v2.schema_version, v1.schema_version]).toEqual(["research.dataset-catalog.v2", "research.dataset-catalog.v1"]);
  });

  it("v2 path: a v2 body is the answer and the v1 route is never asked", async () => {
    const fetchMock = vi.fn(async (_url: string) => respond(200, v2));
    vi.stubGlobal("fetch", fetchMock);
    const catalog = await readDatasetCatalog("ws1");
    expect(catalog.schema_version).toBe("research.dataset-catalog.v2");
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual(["/api/v1/research/datasets/catalog-v2?workspace_id=ws1"]);
  });

  it("v1 path: a bare 404 on catalog-v2 reads v1 once and remembers it; a RESEARCH_ 404 is a refusal, never a fallback", async () => {
    const fetchMock = vi.fn(async (url: string) => (url.includes("catalog-v2") ? respond(404, { error: { code: "NOT_FOUND", message: "no route" } }) : respond(200, v1)));
    vi.stubGlobal("fetch", fetchMock);
    expect((await readDatasetCatalog()).schema_version).toBe("research.dataset-catalog.v1");
    expect((await readDatasetCatalog()).schema_version).toBe("research.dataset-catalog.v1");
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual(["/api/v1/research/datasets/catalog-v2", "/api/v1/research/datasets", "/api/v1/research/datasets"]);
    resetDatasetRouteMemory();
    const denied = vi.fn(async () => respond(404, { error: { code: "RESEARCH_WORKSPACE_NOT_FOUND", message: "not found" } }));
    vi.stubGlobal("fetch", denied);
    await expect(readDatasetCatalog("ws1")).rejects.toMatchObject({ status: 404 });
    expect(denied).toHaveBeenCalledTimes(1);
  });
});

describe("S11-C4 · B5-F15-02 plan inputs read pins from the B1 revision contract read", () => {
  const DRAFT = "drf_aaaaaaaaaaaaaaaaaaaa";
  const REVISION_ID = "drv_aaaaaaaaaaaaaaaaaaaa";
  const plan = (pins: Record<string, unknown> = {}) => ({
    missing: [{ field_path: ["parameter_space_overrides", "slow"], reason_code: "IMPORTED_PARAMETER_PIN_REQUIRED" },
      { field_path: ["parameter_space_overrides", "fee_bps"], reason_code: "IMPORTED_PARAMETER_PIN_REQUIRED" }],
    spec: { source: { kind: "WORKSPACE_REVISION", draft_id: DRAFT, revision_id: REVISION_ID, digest: `sha256:${"a".repeat(64)}` }, pins },
  }) as unknown as Pick<AiNativePlanRevision, "missing" | "spec">;
  const parameter = (name: string, role: "FIXED" | "RANGE", fixed: unknown = null) => ({ name, declaration: {}, role, fixed: fixed === null ? null : { value: fixed },
    default: { state: "NOT_DECLARED" }, suggested: role === "RANGE" ? { value: 99 } : null, user_selected: null, span: null });
  const contract = (patch: Partial<AiNativeDraftRevisionContract> = {}) => ({
    schema_version: "ai_native.draft_revision_contract.v1", draft_id: DRAFT, revision_id: REVISION_ID, parse: { state: "PARSED", reason_code: null, message: null, line: null },
    parameters: [parameter("fast", "RANGE"), parameter("fee_bps", "FIXED", { decimal: "2.5" }), parameter("slow", "RANGE")],
    required_pins: ["fast", "slow"], pins_source: "PREVIEWS", ...patch,
  }) as unknown as AiNativeDraftRevisionContract;

  it("orders the contract's required pins first, then the compiler's asked names, then held pins; prefills only declared FIXED values (never a suggestion); a FIXED parameter nobody asked for is not added", () => {
    expect(pinNamesOf(plan({ gate: 3 }), contract())).toEqual(["fast", "slow", "fee_bps", "gate"]);
    const inputs = planInputsOf(plan({ gate: 3 }), contract());
    expect(inputs.pins).toEqual({ fast: "", slow: "", fee_bps: "2.5", gate: "3" });
    expect(pinNamesOf({ ...plan({ gate: 3 }), missing: [] }, contract())).toEqual(["fast", "slow", "gate"]);
  });

  it("a contract of another revision, a contract that did not parse, or none at all leaves the S11-B5 inputs exactly as they were", () => {
    const s11b5 = planInputsOf(plan({ gate: 3 }));
    for (const other of [contract({ revision_id: "drv_bbbbbbbbbbbbbbbbbbbb" }), contract({ parse: { state: "PARSE_FAILED", reason_code: null, message: "x", line: 1 } } as never), null]) {
      expect(planInputsOf(plan({ gate: 3 }), other)).toEqual(s11b5);
      expect(pinNamesOf(plan({ gate: 3 }), other)).toEqual(["slow", "fee_bps", "gate"]);
    }
  });
});
