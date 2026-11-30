import { describe, expect, it } from "vitest";
import {
  EMPTY_PANEL_VERIFIED_REASON,
  SCREEN_V2_MEDIA_TYPE,
  screenEnvelopeV2From,
  wantsScreenV2,
} from "../src/execution/screen-envelope-v2";

function panel(state: string, reasonCode: string | null = null, rows: unknown[] = []) {
  return {
    state,
    data: { rows },
    reason_code: reasonCode,
    retryable: false,
  };
}

describe("screenEnvelopeV2From — A38.9 EMPTY reason_code & V1 isolation", () => {
  it("populates SOURCE_EMPTY_VERIFIED on all 12 EMPTY panels without mutating V1 or non-null reasons", () => {
    const scenarios = [
      {
        schema_version: "execution.full-blotter.v1",
        panels: {
          command_journal: panel("PARTIAL", "SOURCE_PARTIAL", [{ id: 1 }]),
          conditional_groups: panel("EMPTY", null),
          conditional_legs: panel("EMPTY", null),
          reconciliation: panel("EMPTY", null),
        },
        data: {
          command_journal: [{ id: 1 }],
          conditional_groups: [],
          conditional_legs: [],
          reconciliation: [],
        },
        query: { environment: "paper" },
      },
      {
        schema_version: "execution.sandbox-overview.v1",
        panels: {
          positions: panel("EMPTY", null),
          reconciliation: panel("PARTIAL", "SOURCE_PARTIAL"),
          sessions: panel("EMPTY", null),
        },
        data: {
          positions: [],
          reconciliation: [],
          sessions: [],
        },
        environment: "sandbox",
      },
      {
        schema_version: "execution.live-overview.v1",
        panels: {
          account_balances: panel("PARTIAL", "SOURCE_PARTIAL"),
          account_sync: panel("EMPTY", null),
          accounts: panel("EMPTY", null),
          broker_sync: panel("EMPTY", null),
          deployments: panel("EMPTY", null),
          margin_balances: panel("EMPTY", null),
          positions: panel("EMPTY", null),
          sessions: panel("EMPTY", null),
          scoped_lookup: panel("EMPTY", "EDS03_DEPLOYMENT_NOT_FOUND"),
        },
        data: {
          account_balances: [],
          account_sync: [],
          accounts: [],
          broker_sync: [],
          deployments: [],
          margin_balances: [],
          positions: [],
          sessions: [],
          scoped_lookup: [],
        },
        environment: "live",
      },
    ];

    for (const v1 of scenarios) {
      const snapshot = structuredClone(v1);
      const v2 = screenEnvelopeV2From(v1) as Record<string, any>;
      expect(v1).toEqual(snapshot);
      expect(v2.schema_version).toBe(v1.schema_version.replace(/\.v1$/, ".v2"));
      for (const [key, value] of Object.entries(v2.panels as Record<string, any>)) {
        if (key === "scoped_lookup") {
          expect(value.reason_code).toBe("EDS03_DEPLOYMENT_NOT_FOUND");
        } else if (value.state === "EMPTY") {
          expect(value.reason_code).toBe(EMPTY_PANEL_VERIFIED_REASON);
        }
      }
    }
    expect(wantsScreenV2(SCREEN_V2_MEDIA_TYPE)).toBe(true);
  });
});
