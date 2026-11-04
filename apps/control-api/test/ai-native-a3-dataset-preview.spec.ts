/**
 * A3 U-R5 / U-R6 (lead integration): a preview window of a DATASET market
 * context reads its bars through the bounded dataset read as the requesting
 * actor, like the analysis scan does, instead of the old BR-39 refusal.
 */
import { describe, expect, it } from "vitest";
import { readPreviewWindow } from "../src/ai-native/authoring/authoring.logic";
import type { AiNativeMarketBinding } from "../src/ai-native/analysis/market-context.service";

const HOUR = 3_600_000;
const START = Date.UTC(2026, 4, 1);

function binding(sourceKind: "DATASET" | "FIXTURE"): AiNativeMarketBinding {
  return {
    binding_ref: "mkt_a3_preview", source_kind: sourceKind, interval_ms: HOUR,
    range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: START + 48 * HOUR },
  } as unknown as AiNativeMarketBinding;
}

function bars(from: number, count: number) {
  return Array.from({ length: count }, (_, index) => ({
    t_open_utc_ms: from + index * HOUR, open: "100", high: "101", low: "99", close: String(100 + index), volume: "1",
  }));
}

describe("A3: preview windows of a DATASET market context", () => {
  it("reads the window as the requesting actor", async () => {
    const calls: unknown[] = [];
    const market = {
      async scan(target: AiNativeMarketBinding, cursor: string | null | undefined, maxBars: number | null | undefined, options?: unknown) {
        calls.push({ cursor, maxBars, options });
        return { binding: target, bars: bars(START, 6) } as never;
      },
    };
    const reader = { actorUserId: "user_a3", workspaceId: "ws_a3" };
    const window = await readPreviewWindow(market, binding("DATASET"), { cursor_from: `t:${START + 2 * HOUR}`, lead_in_bars: 2, max_bars: 4 } as never, reader);
    expect(window.source_kind).toBe("DATASET");
    expect(window.rows.map((row) => row.t_open_utc_ms)).toEqual(bars(START, 6).map((bar) => bar.t_open_utc_ms));
    expect(calls).toEqual([{ cursor: `t:${START}`, maxBars: 6, options: { reader } }]);
  });

  it("keeps reading other sources without a reader", async () => {
    const calls: unknown[] = [];
    const market = {
      async scan(target: AiNativeMarketBinding, _cursor: string | null | undefined, _maxBars: number | null | undefined, options?: unknown) {
        calls.push(options);
        return { binding: target, bars: bars(START, 3) } as never;
      },
    };
    const window = await readPreviewWindow(market, binding("FIXTURE"), { cursor_from: `t:${START}`, lead_in_bars: 0, max_bars: 3 } as never);
    expect(window.rows).toHaveLength(3);
    expect(calls).toEqual([{ reader: undefined }]);
  });
});
