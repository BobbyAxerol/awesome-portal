/**
 * UI review F1 / D12: machine codes leave the sentence and stay available (codes[]).
 */
import { describe, expect, it } from "vitest";

import { hasMachineCode, plainReason } from "./plainReason";

describe("plainReason", () => {
  it("drops a parenthesised code and keeps it", () => {
    const hit = plainReason("The Manager dataset could not be read (MANAGER_DATASET_REFUSED).");
    expect(hit.text).toBe("The Manager dataset could not be read. Try again in a moment; if it keeps failing, tell the Portal owner.");
    expect(hit.codes).toEqual(["MANAGER_DATASET_REFUSED"]);
  });
  it("keeps the server's own words of `(CODE: words)` and drops the code", () => {
    const hit = plainReason("No incident with the id inc_9 is visible in this workspace (OPERATIONAL_READ_NOT_FOUND: The incident was not found.). Check the id; nothing is shown in its place.");
    expect(hit.text).not.toMatch(/OPERATIONAL_READ_NOT_FOUND/);
    expect(hit.text).toContain("No incident with the id inc_9 is visible in this workspace (The incident was not found).");
    expect(hit.codes).toEqual(["OPERATIONAL_READ_NOT_FOUND"]);
  });
  it("a code followed by a comma and detail keeps the detail", () => {
    expect(plainReason("The account roster could not be read (ROSTER_MALFORMED, row 51, user_id (repeated)).").text).toBe("The account roster could not be read (row 51, user_id (repeated)).");
  });
  it("drops a `CODE:` prefix", () => {
    expect(plainReason("ACCOUNT_NOT_FOUND: no account Binance-02").text).toBe("No account Binance-02. Check the id or go back to the list.");
    const live = plainReason("LIVE_DEPLOYMENT_NOT_FOUND: Live deployment not found.");
    expect(live.text).toBe("Live deployment not found. Check the id or go back to Alpha Fleet.");
    expect(live.codes).toEqual(["LIVE_DEPLOYMENT_NOT_FOUND"]);
    const canary = plainReason("CANARY_ENVELOPE_NOT_FOUND: canary envelope not found.");
    expect(canary.text).toBe("Canary envelope not found. Check the id or go back to Alpha Fleet.");
    expect(canary.codes).toEqual(["CANARY_ENVELOPE_NOT_FOUND"]);
  });
  it("rewrites the lock sentence", () => {
    const hit = plainReason('lock="REQUEST_ALREADY_DECIDED" treated as NOT_ELIGIBLE');
    expect(hit.text).not.toMatch(/[A-Z]{3,}_[A-Z]/);
    expect(hit.text).toContain("shown as not eligible");
    expect(hit.codes).toEqual(["REQUEST_ALREADY_DECIDED", "NOT_ELIGIBLE"]);
  });
  it("a bare unknown code reads as its words; an upper-case id is left alone", () => {
    expect(plainReason("Source is SOURCE_GAP now").text).toBe("Source is source gap now");
    expect(plainReason("Deployment DEP_CANARY_01 is paused").text).toBe("Deployment DEP_CANARY_01 is paused");
    expect(plainReason("Nothing to say.").codes).toEqual([]);
  });
  it("rewrites EDS07, EDS04, and ANALYTICS upstream codes with explicit owner attribution while retaining codes", () => {
    const mirror = plainReason("EDS07_DURABLE_MIRROR_READS_DISABLED");
    expect(mirror.text).toBe("Durable history mirror reads are disabled on this environment (owner: Portal Core)");
    expect(mirror.codes).toEqual(["EDS07_DURABLE_MIRROR_READS_DISABLED"]);

    const eds04 = plainReason("EDS04_MARGIN_BALANCES_RELATION_NOT_PROJECTED");
    expect(eds04.text).toBe("Margin balances relation is not projected for this profile yet (owner: Execution Edge / Trading System)");
    expect(eds04.codes).toEqual(["EDS04_MARGIN_BALANCES_RELATION_NOT_PROJECTED"]);

    const upstream = plainReason("ANALYTICS_UPSTREAM_UNAVAILABLE");
    expect(upstream.text).toBe("The analytics service is currently unavailable (owner: Execution Edge / Portal Core)");
    expect(upstream.codes).toEqual(["ANALYTICS_UPSTREAM_UNAVAILABLE"]);

    const dupChart = plainReason("EDS07_CHART_QUERY_INVALID: EDS07_CHART_QUERY_INVALID");
    expect(dupChart.text).toBe("Durable history mirror read unavailable: chart query invalid (owner: Portal Core)");
    expect(dupChart.codes).toEqual(["EDS07_CHART_QUERY_INVALID"]);

    const multi = plainReason("EDS04_MARGIN_BALANCES_RELATION_NOT_PROJECTED · EDS04_ACCOUNT_SYNC_RELATION_NOT_PROJECTED");
    expect(multi.text).not.toMatch(/EDS04_/);
    expect(multi.codes).toEqual([
      "EDS04_MARGIN_BALANCES_RELATION_NOT_PROJECTED",
      "EDS04_ACCOUNT_SYNC_RELATION_NOT_PROJECTED",
    ]);
  });

  it("hasMachineCode", () => {
    expect(hasMachineCode("x (A_B)")).toBe(true);
    expect(hasMachineCode("plain words")).toBe(false);
  });
});
