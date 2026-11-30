/**
 * W2A · U-R4 the occupancy policy itself (`research/compute-occupancy.ts`), the analysis governor's use of it, the two
 * permit checks it adds (`gates.ts`) and the REAL binding's scope-only occupancy read. Pure or one fake unit of work;
 * the PostgreSQL proof is `ai-native-w2a-occupancy.db.spec.ts`.
 */

import { describe, expect, it } from "vitest";

import { AiNativeAnalysisGovernor } from "../src/ai-native/analysis/governor.service";
import type { AiNativeAnalysisTx, AnalysisRow, QueuedAttempt, ReservationRow } from "../src/ai-native/analysis/analysis.store";
import { AiNativeClock } from "../src/ai-native/clock";
import { DISPATCH_PERMIT_CHECKS, dispatchPermitRefusal, PERMIT_OCCUPANCY_MAX_AGE_MS, WAIT_PERMIT_REASONS, type DispatchGateFacts } from "../src/ai-native/experiments/dispatch/gates";
import { RealRunAdmission } from "../src/ai-native/experiments/dispatch/real-run-admission";
import { analysisRefusal, heavyRefusal, occupancyBody, RESEARCH_COMPUTE_OCCUPANCY_POLICY_V1, usedUnits, type ComputeOccupancyCounts }
  from "../src/research/compute-occupancy";
import { ResearchRunCreateError } from "../src/research/run-create.error";

const c = (over: Partial<ComputeOccupancyCounts> = {}): ComputeOccupancyCounts => ({ heavyActive: 0, analysisActive: 0, placesAhead: 0, placesLive: 0, ...over });

describe("W2A U-R4 · one workspace total, class limits and the fair-order place (pure policy v1)", () => {
  it("policy v1: 2 units per workspace, a HEAVY job and an analysis 1 unit each, one HEAVY claim per workspace, a place lasts 300 s", () => {
    expect(RESEARCH_COMPUTE_OCCUPANCY_POLICY_V1).toMatchObject({ workspaceUnits: 2, heavyUnits: 1, analysisUnits: 1, heavyLimit: 1, placeSeconds: 300 });
    expect(usedUnits(c({ heavyActive: 1, analysisActive: 1 }))).toBe(2);
  });

  it("a HEAVY claim: free → null; the class limit; the total counting analyses; a live place ranked ahead", () => {
    expect(heavyRefusal(c())).toBeNull();
    expect(heavyRefusal(c({ analysisActive: 1 }))).toBeNull();
    expect(heavyRefusal(c({ heavyActive: 1 }))).toBe("HEAVY_SLOT_HELD");
    expect(heavyRefusal(c({ analysisActive: 2 }))).toBe("WORKSPACE_UNITS_HELD");
    expect(heavyRefusal(c({ placesAhead: 1, placesLive: 1 }))).toBe("PLACE_AHEAD");
    // The place holder's own retry: no place ranks ahead of it.
    expect(heavyRefusal(c({ placesAhead: 0, placesLive: 1 }))).toBeNull();
  });

  it("an analysis: the total counting HEAVY jobs; with a HEAVY job waiting, one unit stays for it", () => {
    expect(analysisRefusal(c())).toBeNull();
    expect(analysisRefusal(c({ heavyActive: 1 }))).toBeNull();
    expect(analysisRefusal(c({ heavyActive: 1, analysisActive: 1 }))).toBe("WORKSPACE_UNITS_HELD");
    expect(analysisRefusal(c({ analysisActive: 2 }))).toBe("WORKSPACE_UNITS_HELD");
    expect(analysisRefusal(c({ placesLive: 1 }))).toBeNull();
    expect(analysisRefusal(c({ placesLive: 1, analysisActive: 1 }))).toBe("RESEARCH_PLACE_WAITING");
    expect(analysisRefusal(c({ placesLive: 1, heavyActive: 1 }))).toBeNull();
  });

  it("the read body: counts only, eligibility for a new HEAVY job of the reader, stale rows reported and never counted", () => {
    const body = occupancyBody("ws_w2a", 1_000, { heavy_active: 1, heavy_stale: 2, analysis_active: "1", analysis_stale: 3, places_live: 0, places_ahead: 0, actor_units: 1 });
    expect(body).toMatchObject({ schema_version: "research.compute-occupancy.v1", workspace_id: "ws_w2a", observed_at_utc_ms: 1_000, used_units: 2,
      heavy_active: 1, analysis_active: 1, stale: { heavy: 2, analysis: 3 }, actor_units: 1, heavy_eligible: false, heavy_refusal: "HEAVY_SLOT_HELD" });
    expect(Object.keys(body)).not.toContain("holders");
    expect(() => occupancyBody("ws", 0, { heavy_active: -1, heavy_stale: 0, analysis_active: 0, analysis_stale: 0, places_live: 0, places_ahead: 0, actor_units: 0 })).toThrow();
  });
});

// ======================================================================== the governor

class FixedClock extends AiNativeClock {
  override now(): number {
    return 5_000;
  }
}
function analysisRow(id: string, workspaceId = "ws_w2a"): AnalysisRow {
  return { analysis_id: id, workspace_id: workspaceId, actor_user_id: "usr_w2a", spec: { budget: { memory_bytes: 1, cpu_ms: 1, wall_ms: 1_000 } } } as unknown as AnalysisRow;
}
function fakeTx(counts: ComputeOccupancyCounts | null, queued: QueuedAttempt[]) {
  const inserted: ReservationRow[] = [];
  const seen: Array<{ workspaceId: string; now: number }> = [];
  const tx = {
    lockGovernor: async () => undefined,
    reservationOf: async () => null,
    activeReservations: async () => [],
    queuedAttempts: async () => queued,
    getAnalysis: async (id: string) => analysisRow(id),
    insertReservation: async (row: ReservationRow) => void inserted.push(row),
    ...(counts ? { computeOccupancy: async (workspaceId: string, now: number) => { seen.push({ workspaceId, now }); return counts; } } : {}),
  } as unknown as AiNativeAnalysisTx;
  return { tx, inserted, seen };
}
const queued = (id: string): QueuedAttempt => ({ attempt_id: id, analysis_id: `an_${id}`, workspace_id: "ws_w2a", queued_at_utc_ms: 1, reserved: false, actor_user_id: "usr_w2a" });
const governor = (maxActive = 2) => new AiNativeAnalysisGovernor({} as never, new FixedClock(),
  { AI_NATIVE_ANALYSIS_MAX_ACTIVE: maxActive, AI_NATIVE_ANALYSIS_ALLOWANCE_ANALYSES: 5, AI_NATIVE_ANALYSIS_ALLOWANCE_CPU_MS: 300_000 });

describe("W2A U-R4 · the analysis governor takes a unit of the same workspace total", () => {
  it("a free workspace: acquired, the occupancy read under the workspace (with the governor's clock)", async () => {
    const { tx, inserted, seen } = fakeTx(c(), [queued("ana_a")]);
    expect((await governor().tryAcquire(tx, analysisRow("an_ana_a"), "ana_a", 5_000)).acquired).toBe(true);
    expect(inserted).toHaveLength(1);
    expect(seen).toEqual([{ workspaceId: "ws_w2a", now: 5_000 }]);
  });

  it("a HEAVY run + an analysis hold the 2 units → WORKSPACE_CAPACITY, nothing reserved (the attempt stays QUEUED)", async () => {
    const { tx, inserted } = fakeTx(c({ heavyActive: 1, analysisActive: 1 }), [queued("ana_a")]);
    expect(await governor().tryAcquire(tx, analysisRow("an_ana_a"), "ana_a", 5_000)).toMatchObject({ acquired: false, reason: "WORKSPACE_CAPACITY" });
    expect(inserted).toHaveLength(0);
  });

  it("a person's HEAVY create waits with a place: a second analysis yields (WORKSPACE_CAPACITY) so the waiting create gets the unit", async () => {
    const { tx, inserted } = fakeTx(c({ analysisActive: 1, placesLive: 1 }), [queued("ana_a")]);
    expect(await governor().tryAcquire(tx, analysisRow("an_ana_a"), "ana_a", 5_000)).toMatchObject({ acquired: false, reason: "WORKSPACE_CAPACITY" });
    expect(inserted).toHaveLength(0);
  });

  it("the cell cap is still checked first, and a store without the Research tables keeps the cell cap only (S12)", async () => {
    const { tx, seen } = fakeTx(c(), [queued("ana_a")]);
    const full = { ...tx, activeReservations: async () => [{ attempt_id: "ana_x", analysis_id: "an_x" }, { attempt_id: "ana_y", analysis_id: "an_y" }] } as unknown as AiNativeAnalysisTx;
    expect(await governor(2).tryAcquire(full, analysisRow("an_ana_a"), "ana_a", 5_000)).toMatchObject({ acquired: false, reason: "CAPACITY" });
    expect(seen).toHaveLength(0);
    const legacy = fakeTx(null, [queued("ana_a")]);
    expect((await governor().tryAcquire(legacy.tx, analysisRow("an_ana_a"), "ana_a", 5_000)).acquired).toBe(true);
  });
});

// ======================================================================== the permit checks

const approval = { approval_id: "apv_x", plan_revision_id: "pl_x", execution_manifest_digest: "sha256:d", node_ids: ["nod_x"], expires_at_utc_ms: 10_000_000,
  issued_at_utc_ms: 0 } as unknown as DispatchGateFacts["approval"];
const base: DispatchGateFacts = { approval, revokedAtUtcMs: null, paused: false, controlSeq: 0, headPlanRevisionId: "pl_x" };
const grant = { schema_version: "ai_native.authority_binding.v1", kind: "DURABLE_GRANT", actor_user_id: "u", workspace_id: "w", portal_session_id: null,
  user_generation: 2, scopes: ["DISPATCH"], approval_ref: "apv_x", grant_ref: "bco_x", expires_at_utc_ms: 10_000_000, bound_at_utc_ms: 0 } as const;
const user = (sessionVersion: number) => ({ status: "ACTIVE" as const, mustChangePassword: false, sessionVersion, archivedAt: null });

describe("W2A permit checks · `authority` (A3-E's rule) and `resource` (U-R4) read only their extension facts", () => {
  it("no extension facts: both checks do not apply (routes 9 / 12, continuation, reconcile keep their answer)", () => {
    expect(dispatchPermitRefusal(base, 1_000)).toBeNull();
    expect(DISPATCH_PERMIT_CHECKS.filter((check) => check.id === "authority" || check.id === "resource").every((check) => !check.scopes.includes("REPLAY"))).toBe(true);
  });

  it("authority: the shared authorityRefusal with DISPATCH scope and the expected actor; unreadable facts are a wait", () => {
    const at = (facts: unknown) => ({ ...base, extensions: { authority: facts } });
    const expect_ = { actorUserId: "u", workspaceId: "w" };
    expect(dispatchPermitRefusal(at({ state: "READ", binding: grant, facts: { user: user(2) }, expect: expect_ }), 1_000)).toBeNull();
    expect(dispatchPermitRefusal(at({ state: "READ", binding: grant, facts: { user: user(3) }, expect: expect_ }), 1_000)).toBe("ACTOR_GENERATION_CHANGED");
    expect(dispatchPermitRefusal(at({ state: "READ", binding: grant, facts: { user: user(2) }, expect: { ...expect_, actorUserId: "v" } }), 1_000)).toBe("AUTHORITY_ACTOR_MISMATCH");
    expect(dispatchPermitRefusal(at({ state: "READ", binding: grant, facts: { user: user(2) }, expect: expect_ }), 10_000_001)).toBe("APPROVAL_EXPIRED");
    expect(dispatchPermitRefusal(at({ state: "READ", binding: { ...grant, expires_at_utc_ms: 5_000 }, facts: { user: user(2) }, expect: expect_ }), 6_000)).toBe("GRANT_EXPIRED");
    expect(dispatchPermitRefusal(at({ state: "NOT_READABLE" }), 1_000)).toBe("AUTHORITY_FACTS_UNAVAILABLE");
    expect(dispatchPermitRefusal(at({ state: "NOT_READABLE" }), 1_000, "REPLAY")).toBeNull();
  });

  it("resource: eligible → null; held, unreadable or stale → the wait reasons; the base gates still win first", () => {
    const at = (resource: unknown, over: Partial<DispatchGateFacts> = {}) => ({ ...base, ...over, extensions: { resource } });
    expect(dispatchPermitRefusal(at({ state: "READ", occupancy: { heavy_eligible: true, heavy_refusal: null, observed_at_utc_ms: 1_000 } }), 1_000)).toBeNull();
    expect(dispatchPermitRefusal(at({ state: "READ", occupancy: { heavy_eligible: false, heavy_refusal: "PLACE_AHEAD", observed_at_utc_ms: 1_000 } }), 1_000)).toBe("COMPUTE_CAPACITY_HELD");
    expect(dispatchPermitRefusal(at({ state: "NOT_READABLE", reason_code: "RESEARCH_RUN_CREATE_FORBIDDEN" }), 1_000)).toBe("COMPUTE_OCCUPANCY_NOT_READABLE");
    expect(dispatchPermitRefusal(at({ state: "READ", occupancy: { heavy_eligible: true, heavy_refusal: null, observed_at_utc_ms: 1_000 } }), 1_000 + PERMIT_OCCUPANCY_MAX_AGE_MS + 1))
      .toBe("COMPUTE_OCCUPANCY_STALE");
    expect(dispatchPermitRefusal(at({ state: "NOT_READABLE", reason_code: "x" }, { paused: true }), 1_000)).toBe("DISPATCH_PAUSED");
    for (const reason of ["COMPUTE_CAPACITY_HELD", "COMPUTE_OCCUPANCY_NOT_READABLE", "COMPUTE_OCCUPANCY_STALE", "AUTHORITY_FACTS_UNAVAILABLE"]) {
      expect(WAIT_PERMIT_REASONS.has(reason), reason).toBe(true);
    }
    expect(WAIT_PERMIT_REASONS.has("ACTOR_GENERATION_CHANGED")).toBe(false);
  });
});

// ======================================================================== the REAL binding

describe("W2A U-R4 · RealRunAdmission.occupancy is the producer's scope-only read, verbatim", () => {
  const scope = { workspaceId: "ws_w2a", actorUserId: "usr_w2a" };
  const real = (runs: unknown) => new RealRunAdmission({} as never, {} as never, runs as never, {} as never, {} as never, null);
  it("OK verbatim; a 403 / 503 refusal typed; a producer without the read is ABSENT (not consulted)", async () => {
    const body = occupancyBody("ws_w2a", 1, { heavy_active: 0, heavy_stale: 0, analysis_active: 0, analysis_stale: 0, places_live: 0, places_ahead: 0, actor_units: 0 });
    expect(await real({ create: async () => null, occupancy: async () => body }).occupancy(scope)).toEqual({ kind: "OK", status: 200, body });
    const refused = await real({ create: async () => null, occupancy: async () => { throw new ResearchRunCreateError("RESEARCH_RUN_CREATE_FORBIDDEN", "no", 403); } }).occupancy(scope);
    expect(refused).toMatchObject({ kind: "REFUSED", status: 403, code: "RESEARCH_RUN_CREATE_FORBIDDEN" });
    expect(await real({ create: async () => null }).occupancy(scope)).toEqual({ kind: "ABSENT", reason_code: "OCCUPANCY_NOT_BOUND" });
  });
});
