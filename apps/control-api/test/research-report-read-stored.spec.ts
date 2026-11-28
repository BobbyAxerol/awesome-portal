/**
 * A3 U-R2 (BR-21, A3 §8.1) · `ResearchReportService.readStored`: the stored
 * report or a typed absence that names the action that builds one, and no
 * claim, materialize, repair-outcome write or engine/read-model call.
 *
 * The DB half (row and audit counts before / after repeated reads) is
 * `ai-native-a3b-read-stored.db.spec.ts`.
 */

import { describe, expect, it, vi } from "vitest";

import { executionRecipe } from "../src/research/execution-recipes";
import { currentSourceExecutionRecipes } from "../src/research/current-source-profile";
import { ResearchReportService } from "../src/research/report.service";

const scope = { workspaceId: "ws_read_stored", actorUserId: "usr_read_stored" };
const wfo = currentSourceExecutionRecipes()[0]! as { profile_id: string; profile_digest: string };
const native = executionRecipe("p10.delta-event-driven-limit-oco-search-1h.v1");

function subject(context: Record<string, unknown> | null, repair: { state: string; failureCode: string | null } | null = null) {
  const repository = {
    read: vi.fn().mockResolvedValue(null),
    runContext: vi.fn().mockResolvedValue(context),
    claimMissingWfo: vi.fn().mockResolvedValue(true),
    markRepairOutcome: vi.fn().mockResolvedValue(undefined),
    repairStatus: vi.fn().mockResolvedValue(repair),
    requestExport: vi.fn(),
    seal: vi.fn(),
    auditRelation: vi.fn().mockResolvedValue(null),
  };
  const reader = { bundle: vi.fn(), detail: vi.fn(), read: vi.fn() };
  const service = new ResearchReportService(repository as never, reader as never, reader as never, reader as never, reader as never, reader as never,
    reader as never, { FEATURE_RESEARCH_REPORTS: "true", FEATURE_RESEARCH_CURRENT_SOURCE: "true" } as never, reader as never, reader as never);
  return { service, repository, reader };
}

function run(state: string, profile: { profile_id: string; profile_digest: string } | null) {
  return { runId: "rrun_stored", state, displayLabel: "R-1", profileId: profile?.profile_id ?? null, profileDigest: profile?.profile_digest ?? null,
    updatedAtUtcMs: 1_790_000_000_000 };
}

function noWrites(value: ReturnType<typeof subject>) {
  expect(value.repository.claimMissingWfo).not.toHaveBeenCalled();
  expect(value.repository.markRepairOutcome).not.toHaveBeenCalled();
  expect(value.repository.seal).not.toHaveBeenCalled();
  expect(value.repository.requestExport).not.toHaveBeenCalled();
  expect(value.reader.bundle).not.toHaveBeenCalled();
  expect(value.reader.detail).not.toHaveBeenCalled();
  expect(value.reader.read).not.toHaveBeenCalled();
}

describe("A3 U-R2 · readStored never builds, repairs or seals", () => {
  it("a SUCCEEDED profile-bound run without a stored report: typed absence naming the Report read as the build action, no claim", async () => {
    const value = subject(run("READY", wfo));
    const first = await value.service.readStored(scope, "rrun_stored");
    expect(first).toEqual({
      state: "NOT_STORED", run_id: "rrun_stored", run_state: "READY", reason_code: "REPORT_NOT_STORED",
      build_action: { kind: "OPEN_REPORT", operation_id: "researchReportDetailGetV1", may_materialize: true },
    });
    // Repeated reads answer the same and still write nothing.
    expect(await value.service.readStored(scope, "rrun_stored")).toEqual(first);
    noWrites(value);
    // The old read on the same facts claims a repair (the side effect readStored removes).
    await value.service.read(scope, "rrun_stored").catch(() => undefined);
    expect(value.repository.claimMissingWfo).toHaveBeenCalled();
  });

  it("a stored report is returned as stored, with no repair path touched", async () => {
    const value = subject(run("READY", wfo));
    const detail = { schema_version: "research.report-detail.v1", run_id: "rrun_stored" };
    const spy = vi.spyOn(value.service as unknown as { detail: (...a: unknown[]) => unknown }, "detail").mockReturnValue(detail);
    value.repository.read.mockResolvedValue({ runId: "rrun_stored" });
    expect(await value.service.readStored(scope, "rrun_stored")).toEqual({ state: "STORED", report: detail });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(value.repository.runContext).not.toHaveBeenCalled();
    noWrites(value);
  });

  it("names a run still in progress, a repair that is retrying or failed, a native profile and a run with no profile, each typed", async () => {
    for (const [context, repair, reason, action] of [
      [run("RUNNING", wfo), null, "RUN_NOT_TERMINAL", { kind: "AWAIT_RUN_TERMINAL", operation_id: "researchProgressGetV1", may_materialize: false }],
      [run("READY", wfo), { state: "RETRY", failureCode: null }, "REPORT_REPAIR_RETRYING", { kind: "OPEN_REPORT", operation_id: "researchReportDetailGetV1", may_materialize: true }],
      [run("READY", wfo), { state: "FAILED", failureCode: "RESEARCH_REPORT_UNAVAILABLE" }, "REPORT_REPAIR_FAILED", { kind: "OPEN_REPORT", operation_id: "researchReportDetailGetV1", may_materialize: true }],
      [run("READY", native), null, "NATIVE_REPORT_NOT_DELIVERED", { kind: "OPEN_REPORT", operation_id: "researchReportDetailGetV1", may_materialize: true }],
      [run("FAILED", wfo), null, "RUN_TERMINAL_WITHOUT_REPORT", null],
      [run("RECOVERY_REQUIRED", wfo), null, "RUN_RECOVERY_REQUIRED", null],
      [run("READY", null), null, "REPORT_NOT_STORED", null],
    ] as const) {
      const value = subject(context, repair as never);
      const body = await value.service.readStored(scope, "rrun_stored");
      expect(body).toMatchObject({ state: "NOT_STORED", reason_code: reason, build_action: action, run_state: context.state });
      if (repair?.failureCode) expect(body).toMatchObject({ repair_failure_code: repair.failureCode });
      noWrites(value);
    }
  });

  it("an unknown or foreign run is not turned into an absence, and a disabled report feature stays unavailable", async () => {
    const missing = subject(null);
    await expect(missing.service.readStored(scope, "rrun_unknown")).rejects.toMatchObject({ code: "RESEARCH_REPORT_NOT_FOUND", status: 404 });
    const foreign = subject(run("READY", wfo));
    foreign.repository.read.mockRejectedValue({ code: "RESEARCH_REPORT_FORBIDDEN", status: 403 });
    await expect(foreign.service.readStored(scope, "rrun_stored")).rejects.toMatchObject({ status: 403 });
    noWrites(missing);
    noWrites(foreign);
    const off = new ResearchReportService({} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never,
      { FEATURE_RESEARCH_REPORTS: "false" } as never);
    await expect(off.readStored(scope, "rrun_stored")).rejects.toMatchObject({ code: "RESEARCH_REPORT_UNAVAILABLE", status: 503 });
  });

  it("an incompatible stored profile digest is unavailable, never an absence that invites a build", async () => {
    const value = subject(run("READY", { profile_id: wfo.profile_id, profile_digest: "a".repeat(64) }));
    await expect(value.service.readStored(scope, "rrun_stored")).rejects.toMatchObject({ code: "RESEARCH_REPORT_UNAVAILABLE", status: 503 });
    noWrites(value);
  });
});
