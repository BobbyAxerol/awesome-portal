import { describe, expect, it, vi } from "vitest";

import { stageDeployment } from "../src/paper-read/paper-read.service";
import { absentRelation, buildStageFacts, type RelationInput } from "../src/execution/stage-facts";
import { ProfileReadController } from "../src/profile-read/profile-read.controller";
import { ProfileReadService } from "../src/profile-read/profile-read.service";
import { paperManagerV2Path } from "../src/execution/current-source.proxy";
import { testConfig } from "./harness";

const none: RelationInput = absentRelation("X");
const rel = (rows: Record<string, unknown>[], state: RelationInput["state"] = "AVAILABLE"): RelationInput =>
  ({ present: true, state, reasonCode: null, rows, absentReason: "X" });

describe("(1) Workbench Runtime chip reads the source's deployment state word", () => {
  const facts = (deployment: Record<string, unknown>) =>
    buildStageFacts({ deployment: stageDeployment(deployment), sessions: none, reconciliation: none, reconciliationAsOf: null }).runtime;

  it("offers the source `state` as runtime_state and shows a word inside the closed vocabulary", () => {
    expect(facts({ deployment_id: "d", state: "HALTED" }).runtime_state).toMatchObject({ availability: "AVAILABLE", value: "HALTED" });
  });

  it("maps source state ACTIVE (owner-approved OKX runtime word) to RUNNING inside the closed vocabulary", () => {
    const runtime = facts({ deployment_id: "d", state: "ACTIVE" });
    expect(runtime.runtime_state).toMatchObject({ availability: "AVAILABLE", value: "RUNNING" });
  });

  it("keeps unknown words outside the closed vocabulary as an honest absence", () => {
    const runtime = facts({ deployment_id: "d", state: "BOOTING" });
    expect(runtime.runtime_state).toMatchObject({ availability: "NOT_PUBLISHED", reason_code: "RUNTIME_STATE_WORD_NOT_IN_CLOSED_VOCABULARY" });
    expect(JSON.stringify(runtime)).not.toContain("RUNNING");
  });

  it("states a missing field as missing and never reads `active`", () => {
    expect(facts({ deployment_id: "d", active: true }).runtime_state).toMatchObject({ availability: "NOT_PUBLISHED", reason_code: "SOURCE_RUNTIME_STATE_FIELD_NOT_PUBLISHED" });
    expect(stageDeployment(null)).toBeNull();
  });

  it("does not overwrite a runtime_state the row already carries", () => {
    const row = { runtime_state: "PAUSED", state: "ACTIVE" };
    expect(stageDeployment(row)).toBe(row);
  });
});

describe("(2) Workbench Reconciliation chip", () => {
  const verdict = (reconciliation: RelationInput, asOf: string | null = "2026-11-26T19:05:00.000Z") =>
    buildStageFacts({ deployment: null, sessions: none, reconciliation, reconciliationAsOf: asOf }).reconciliation;

  it("says no open findings only when the relation was read and holds none", () => {
    expect(verdict(rel([]))).toMatchObject({ verdict: { availability: "AVAILABLE", value: "NO_OPEN_FINDINGS" }, open_finding_count: { value: 0 } });
  });

  it("never invents a verdict from a relation that was not read or is partial", () => {
    expect(verdict(none).verdict).toMatchObject({ availability: "NOT_PUBLISHED" });
    expect(verdict(rel([], "PARTIAL")).verdict).toMatchObject({ availability: "NOT_PUBLISHED" });
  });

  it("counts an open finding", () => {
    expect(verdict(rel([{ status: "OPEN", finding_type: "X" }]))).toMatchObject({ verdict: { value: "OPEN_FINDINGS" }, open_finding_count: { value: 1 } });
  });

  it("the Paper Workbench screens are bound to the sessions and reconciliation relations", () => {
    for (const screen of ["EXECUTION_PAPER_WORKBENCH_SCREEN", "EXECUTION_PAPER_WORKBENCH_VNM_SCREEN"]) {
      expect(() => paperManagerV2Path(screen, "manager.sessions", "execution_sessions", {}), screen).not.toThrow();
      expect(() => paperManagerV2Path(screen, "manager.reconciliation", "reconciliation_findings", {}), screen).not.toThrow();
    }
  });
});

describe("(3) Account 360 follows the allowed Paper profile", () => {
  it("the profile-read controller takes profile_id: off the allow-list it is a typed 400 and the reader is never reached", async () => {
    const accountBroker = vi.fn();
    const controller = new ProfileReadController({ accountBroker } as never,
      { canReadExecution: vi.fn(async () => true) } as never, testConfig());
    const request = { portalUser: { userId: "u" }, portalWorkspaceId: "ws", portalSession: {} } as never;
    await expect(controller.account(request, "acct_1", { environment: "paper", profile_id: "PAPER_OKX_SWAP" }))
      .rejects.toMatchObject({ code: "PAPER_PROFILE_NOT_ALLOWED", status: 400 });
    expect(accountBroker).not.toHaveBeenCalled();
  });

  it("the Paper read of the account is made under the selected profile, not the hard-wired Binance one", async () => {
    const seen: unknown[] = [];
    const source = {
      composeProfile: async (_p: unknown, _s: unknown, _e: unknown, run: (c: unknown) => unknown) => run({}),
      relation: async (principal: unknown) => { seen.push(principal); throw new Error("stop"); },
    };
    const service = new ProfileReadService(source as never);
    await service.accountBroker({ user: {}, session: {}, workspaceId: "ws", paperProfileId: "PAPER_OKX_SWAP" } as never, "acct_1", "paper").catch(() => undefined);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((principal) => (principal as { paperProfileId?: string }).paperProfileId === "PAPER_OKX_SWAP")).toBe(true);
  });
});
