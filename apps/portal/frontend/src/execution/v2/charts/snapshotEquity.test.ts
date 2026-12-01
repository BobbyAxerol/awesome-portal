import { describe, expect, it } from "vitest";

import { snapshotEquitySeries, snapshotPartialReason } from "./snapshotEquity";

describe("snapshotEquitySeries", () => {
  it("builds chronological lossless series per (account, currency), never merging currencies or accounts", () => {
    const rows = [
      { account_id: "acct_a", currency: "USDT", mode: "paper", ts: "2026-11-27T02:00:00Z", equity: "10125.50" },
      { account_id: "acct_a", currency: "USDT", mode: "paper", ts: "2026-11-27T01:00:00Z", equity: "10000.00" },
      { account_id: "acct_a", currency: "BTC", mode: "paper", ts: "2026-11-27T01:00:00Z", equity: "0.50" },
      { account_id: "acct_a", currency: "BTC", mode: "paper", ts: "2026-11-27T02:00:00Z", equity: "0.51" },
      { account_id: "acct_b", currency: "USDT", mode: "paper", ts: "2026-11-27T01:00:00Z", equity: "5000.00" },
      { account_id: "acct_b", currency: "USDT", mode: "paper", ts: "2026-11-27T02:00:00Z", equity: "5010.00" },
    ];
    const series = snapshotEquitySeries(rows, { environment: "paper" });
    expect(series.map((s) => `${s.id}:${s.currency}`)).toEqual(["acct_a:BTC", "acct_a:USDT", "acct_b:USDT"]);
    expect(series[1]!.points.map((p) => p.v)).toEqual(["10000.00", "10125.50"]);
  });

  it("refuses JS numbers and scientific notation as unreadable, preserves null gaps, and requires >= 2 drawable points", () => {
    const rows = [
      { account_id: "acct_a", currency: "USDT", ts: "2026-11-27T01:00:00Z", equity: "1000.00" },
      { account_id: "acct_a", currency: "USDT", ts: "2026-11-27T02:00:00Z", equity: null },
      { account_id: "acct_a", currency: "USDT", ts: "2026-11-27T03:00:00Z", equity: 1050 },
      { account_id: "acct_a", currency: "USDT", ts: "2026-11-27T04:00:00Z", equity: "1100.25" },
      { account_id: "acct_one", currency: "USDT", ts: "2026-11-27T01:00:00Z", equity: "500.00" },
    ];
    const series = snapshotEquitySeries(rows);
    expect(series).toHaveLength(1);
    expect(series[0]!.id).toBe("acct_a");
    expect(series[0]!.unreadable).toBe(1);
    expect(series[0]!.points.map((p) => p.v)).toEqual(["1000.00", null, null, "1100.25"]);
  });

  it("deduplicates identical timestamps keeping the later row, drops undated rows, and writes an honest partial reason", () => {
    const rows = [
      { account_id: "acct_a", currency: "USDT", ts: "2026-11-27T01:00:00Z", equity: "1000.00" },
      { account_id: "acct_a", currency: "USDT", ts: "2026-11-27T01:00:00Z", equity: "1005.00" },
      { account_id: "acct_a", currency: "USDT", ts: "bad-time", equity: "1009.00" },
      { account_id: "acct_a", currency: "USDT", ts: "2026-11-27T02:00:00Z", equity: "1020.00" },
    ];
    const [series] = snapshotEquitySeries(rows, { accountId: "acct_a", currency: "USDT" });
    expect(series).toBeDefined();
    expect(series!.points.map((p) => p.v)).toEqual(["1005.00", "1020.00"]);
    expect(series!.duplicates).toBe(1);
    expect(series!.undated).toBe(1);
    const reason = snapshotPartialReason("EDS07_DURABLE_MIRROR_READS_DISABLED", series!);
    expect(reason).toContain("account_equity_snapshots (not TS-qualified)");
    expect(reason).toContain("Durable history mirror reads are disabled");
    expect(reason).not.toContain("EDS07_DURABLE_MIRROR_READS_DISABLED");
    expect(reason).toContain("1 snapshot shared a timestamp");
    expect(reason).toContain("1 snapshot had no readable time");
  });
});
