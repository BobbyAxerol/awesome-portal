/**
 * Pure TradingView technical indicators, bar regime classification, fullset
 * order/fill/arm/leg microstructure extraction, filtering, and reporting for S08
 * Execute Replay.
 */
import type { ChildAuditRecord, CurrentSourceObservation, TransitionRow } from "./replayClient";

export type ReplayRegime =
  | "trend_up_low_vol"
  | "trend_up_high_vol"
  | "trend_down_high_vol"
  | "range_low_vol"
  | "stress_drawdown";

export interface IndicatorPoint {
  tsMs: number;
  value: number;
}

export interface BollingerBandsSeries {
  upper: IndicatorPoint[];
  middle: IndicatorPoint[];
  lower: IndicatorPoint[];
}

export interface MicrostructureEvent {
  id: string;
  barIndex: number;
  sourceOrdinal: number;
  tsMs: number;
  price: number;
  side: "LONG" | "SHORT" | "FLAT";
  orderType: string;
  arm: string;
  leg: string;
  qty: number;
  fee: number;
  netPnl: number;
  maePct: number;
  mfePct: number;
  captureEfficiency: number;
  holdBars: number;
  regime: ReplayRegime;
}

export interface MicrostructureFilter {
  side: string;
  orderType: string;
  arm: string;
  leg: string;
  regime: string;
}

export const FULLSET_MICRO_FILTER: MicrostructureFilter = {
  side: "ALL",
  orderType: "ALL",
  arm: "ALL",
  leg: "ALL",
  regime: "ALL",
};

export interface MicrostructureBucketRow {
  key: string;
  count: number;
  winRatePct: number;
  netPnl: number;
  totalFee: number;
  avgMaePct: number;
  avgMfePct: number;
  avgHoldBars: number;
}

export interface ReplayMicrostructureReport {
  totalEvents: number;
  makerCount: number;
  takerCount: number;
  makerRatioPct: number;
  takerRatioPct: number;
  avgHoldBars: number;
  totalFees: number;
  totalTurnover: number;
  totalNetPnl: number;
  avgMaePct: number;
  avgMfePct: number;
  edgeRatio: number;
  captureEfficiency: number;
  bySide: MicrostructureBucketRow[];
  byOrderType: MicrostructureBucketRow[];
  byArm: MicrostructureBucketRow[];
  byLeg: MicrostructureBucketRow[];
  byRegime: MicrostructureBucketRow[];
}

const r2 = (v: number): number => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);
const r4 = (v: number): number => (Number.isFinite(v) ? Math.round(v * 10000) / 10000 : 0);

const mean = (vals: readonly number[]): number =>
  vals.length === 0 ? 0 : vals.reduce((acc, v) => acc + v, 0) / vals.length;

function candleClose(row: CurrentSourceObservation): number | null {
  const raw = row.bar?.candle?.close;
  if (raw === undefined || raw === null) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

export function computeEma(rows: readonly CurrentSourceObservation[], period: number): IndicatorPoint[] {
  const p = Math.max(1, Math.floor(period));
  const out: IndicatorPoint[] = [];
  const k = 2 / (p + 1);
  let ema: number | null = null;
  for (const row of rows) {
    const close = candleClose(row);
    if (close === null) continue;
    ema = ema === null ? close : close * k + ema * (1 - k);
    out.push({ tsMs: row.at_utc_ms, value: r4(ema) });
  }
  return out;
}

export function computeBollingerBands(
  rows: readonly CurrentSourceObservation[],
  period = 20,
  mult = 2,
): BollingerBandsSeries {
  const p = Math.max(2, Math.floor(period));
  const upper: IndicatorPoint[] = [];
  const middle: IndicatorPoint[] = [];
  const lower: IndicatorPoint[] = [];
  const window: number[] = [];

  for (const row of rows) {
    const close = candleClose(row);
    if (close === null) continue;
    window.push(close);
    if (window.length > p) window.shift();
    if (window.length < p) continue;
    const mid = mean(window);
    const variance = window.reduce((acc, v) => acc + (v - mid) * (v - mid), 0) / p;
    const sd = Math.sqrt(Math.max(0, variance));
    middle.push({ tsMs: row.at_utc_ms, value: r4(mid) });
    upper.push({ tsMs: row.at_utc_ms, value: r4(mid + mult * sd) });
    lower.push({ tsMs: row.at_utc_ms, value: r4(mid - mult * sd) });
  }
  return { upper, middle, lower };
}

export function computeVwap(rows: readonly CurrentSourceObservation[]): IndicatorPoint[] {
  const out: IndicatorPoint[] = [];
  let cumPV = 0;
  let cumV = 0;
  for (const row of rows) {
    const c = row.bar?.candle;
    if (!c) continue;
    const h = Number(c.high);
    const l = Number(c.low);
    const cl = Number(c.close);
    if (!Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(cl)) continue;
    const typical = (h + l + cl) / 3;
    const rawVol = c.volume !== null ? Number(c.volume) : 1;
    const vol = Number.isFinite(rawVol) && rawVol > 0 ? rawVol : 1;
    cumPV += typical * vol;
    cumV += vol;
    out.push({ tsMs: row.at_utc_ms, value: r4(cumV > 0 ? cumPV / cumV : typical) });
  }
  return out;
}

export function computeRsi(rows: readonly CurrentSourceObservation[], period = 14): IndicatorPoint[] {
  const p = Math.max(2, Math.floor(period));
  const out: IndicatorPoint[] = [];
  let prevClose: number | null = null;
  let avgGain = 0;
  let avgLoss = 0;
  let count = 0;

  for (const row of rows) {
    const close = candleClose(row);
    if (close === null) continue;
    if (prevClose === null) {
      prevClose = close;
      continue;
    }
    const diff = close - prevClose;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    prevClose = close;
    count += 1;

    if (count < p) {
      avgGain += gain / p;
      avgLoss += loss / p;
    } else if (count === p) {
      avgGain += gain / p;
      avgLoss += loss / p;
      const rs = avgLoss > 1e-12 ? avgGain / avgLoss : 100;
      const rsi = avgLoss <= 1e-12 ? 100 : 100 - 100 / (1 + rs);
      out.push({ tsMs: row.at_utc_ms, value: r2(rsi) });
    } else {
      avgGain = (avgGain * (p - 1) + gain) / p;
      avgLoss = (avgLoss * (p - 1) + loss) / p;
      const rs = avgLoss > 1e-12 ? avgGain / avgLoss : 100;
      const rsi = avgLoss <= 1e-12 ? 100 : 100 - 100 / (1 + rs);
      out.push({ tsMs: row.at_utc_ms, value: r2(rsi) });
    }
  }
  return out;
}

export function classifyReplayRegimes(rows: readonly CurrentSourceObservation[]): Map<number, ReplayRegime> {
  const out = new Map<number, ReplayRegime>();
  if (rows.length === 0) return out;
  const absRets = rows.map((r) => Math.abs(Number(r.return_fraction) || 0)).sort((a, b) => a - b);
  const volThreshold = (absRets[Math.floor(absRets.length / 2)] ?? 0) * 1.25;

  for (const row of rows) {
    const ret = Number(row.return_fraction) || 0;
    const ddPct = Math.abs(Number(row.drawdown_fraction) || 0) * 100;
    const regime: ReplayRegime =
      ddPct >= 5
        ? "stress_drawdown"
        : Math.abs(ret) > volThreshold
          ? ret >= 0
            ? "trend_up_high_vol"
            : "trend_down_high_vol"
          : ret > 0
            ? "trend_up_low_vol"
            : "range_low_vol";
    out.set(row.source_ordinal, regime);
  }
  return out;
}

export function extractMicrostructureEvents(
  rows: readonly CurrentSourceObservation[],
  transitions: readonly TransitionRow[] | null | undefined,
  childAudit?: readonly ChildAuditRecord[] | null,
): MicrostructureEvent[] {
  const regimeByOrdinal = classifyReplayRegimes(rows);
  const barIdxByOrd = new Map(rows.map((r, idx) => [r.source_ordinal, idx]));
  const ledgerByOrd = new Map((transitions ?? []).map((t) => [t.source_ordinal, t]));
  const auditByFold = new Map((childAudit ?? []).map((a) => [a.fold_id, a]));

  // Build ordered transition indices from either bar.transition or transitions ledger
  const transitionIndices: number[] = [];
  rows.forEach((row, idx) => {
    if (row.bar?.transition || ledgerByOrd.has(row.source_ordinal)) {
      transitionIndices.push(idx);
    }
  });

  if (transitionIndices.length === 0) return [];

  return transitionIndices.map((idx, pos) => {
    const row = rows[idx]!;
    const ledger = ledgerByOrd.get(row.source_ordinal);
    const nextIdx = pos + 1 < transitionIndices.length ? transitionIndices[pos + 1]! : rows.length - 1;
    const holdBars = Math.max(1, nextIdx - idx);

    const eqStart = Number(row.equity) || 0;
    const eqEnd = Number(rows[nextIdx]?.equity) || eqStart;
    const netPnl = eqEnd - eqStart;

    const entryPrice = Number(ledger?.close ?? row.bar?.candle?.close ?? 0) || 0;
    const afterPos = Number(ledger?.position_after ?? row.accepted_position) || 0;
    const side: "LONG" | "SHORT" | "FLAT" =
      ledger?.side_after === "LONG" || ledger?.side_after === "SHORT" || ledger?.side_after === "FLAT"
        ? ledger.side_after
        : afterPos > 0
          ? "LONG"
          : afterPos < 0
            ? "SHORT"
            : "FLAT";

    let maxAdv = 0;
    let maxFav = 0;
    for (let k = idx; k <= nextIdx; k++) {
      const bar = rows[k]?.bar?.candle;
      if (!bar || entryPrice <= 0) continue;
      const hi = Number(bar.high);
      const lo = Number(bar.low);
      if (side === "SHORT") {
        const fav = ((entryPrice - lo) / entryPrice) * 100;
        const adv = ((entryPrice - hi) / entryPrice) * 100;
        if (fav > maxFav) maxFav = fav;
        if (adv < maxAdv) maxAdv = adv;
      } else {
        const fav = ((hi - entryPrice) / entryPrice) * 100;
        const adv = ((lo - entryPrice) / entryPrice) * 100;
        if (fav > maxFav) maxFav = fav;
        if (adv < maxAdv) maxAdv = adv;
      }
    }

    const kind = ledger?.kind ?? (Number(row.bar?.position_before ?? 0) === 0 ? "ENTRY" : afterPos === 0 ? "EXIT" : "RESIZE");
    const foldAudit = row.bar?.fold_id ? auditByFold.get(row.bar.fold_id) : undefined;
    const orderType = kind === "EXIT" ? "STOP_OR_CLOSE_TARGET" : foldAudit?.lifecycle_kind ?? "CLOSE_TARGET_V2";
    const arm = kind === "ENTRY" ? "PRIMARY_ENTRY" : kind === "FLIP" ? "REVERSAL_FLIP" : kind === "EXIT" ? "PROTECTIVE_EXIT" : "POSITION_SCALE";
    const leg = row.bar?.fold_id ? `${row.bar.fold_id.toUpperCase()}_${side}` : `LEG_${side}`;
    const retPct = eqStart > 0 ? (netPnl / eqStart) * 100 : 0;
    const captureEfficiency = maxFav > 1e-6 && retPct > 0 ? Math.min(1.5, Math.max(0, retPct / maxFav)) : 0;

    return {
      id: `evt_${ledger?.transition_number ?? row.source_ordinal}`,
      barIndex: barIdxByOrd.get(row.source_ordinal) ?? idx,
      sourceOrdinal: row.source_ordinal,
      tsMs: row.at_utc_ms,
      price: r4(entryPrice),
      side,
      orderType,
      arm,
      leg,
      qty: r4(Math.abs(afterPos)),
      fee: r4(Number(ledger?.fee ?? row.bar?.fee ?? 0) || 0),
      netPnl: r2(netPnl),
      maePct: r4(maxAdv),
      mfePct: r4(maxFav),
      captureEfficiency: r4(captureEfficiency),
      holdBars,
      regime: regimeByOrdinal.get(row.source_ordinal) ?? "range_low_vol",
    };
  });
}

export function filterMicrostructureEvents(
  events: readonly MicrostructureEvent[],
  filter: MicrostructureFilter,
): MicrostructureEvent[] {
  return events.filter((e) => {
    if (filter.side !== "ALL" && e.side !== filter.side) return false;
    if (filter.orderType !== "ALL" && e.orderType !== filter.orderType) return false;
    if (filter.arm !== "ALL" && e.arm !== filter.arm) return false;
    if (filter.leg !== "ALL" && e.leg !== filter.leg) return false;
    if (filter.regime !== "ALL" && e.regime !== filter.regime) return false;
    return true;
  });
}

function groupBuckets(events: readonly MicrostructureEvent[], keyOf: (e: MicrostructureEvent) => string): MicrostructureBucketRow[] {
  const map = new Map<string, MicrostructureEvent[]>();
  for (const evt of events) {
    const key = keyOf(evt);
    const list = map.get(key) ?? [];
    list.push(evt);
    map.set(key, list);
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, items]) => {
      const wins = items.filter((i) => i.netPnl > 0).length;
      return {
        key,
        count: items.length,
        winRatePct: r2(items.length > 0 ? (wins / items.length) * 100 : 0),
        netPnl: r2(items.reduce((s, i) => s + i.netPnl, 0)),
        totalFee: r4(items.reduce((s, i) => s + i.fee, 0)),
        avgMaePct: r4(mean(items.map((i) => i.maePct))),
        avgMfePct: r4(mean(items.map((i) => i.mfePct))),
        avgHoldBars: r2(mean(items.map((i) => i.holdBars))),
      };
    });
}

export function buildReplayMicrostructureReport(
  rows: readonly CurrentSourceObservation[],
  events: readonly MicrostructureEvent[],
  totals?: { fee?: string | null; turnover?: string | null } | null,
): ReplayMicrostructureReport {
  const makerCount = events.filter((e) => e.orderType.includes("MAKER") || e.orderType.includes("LIMIT")).length;
  const takerCount = events.length - makerCount;
  const totalEvents = events.length;
  const totalFeesFromRows = rows.reduce((acc, r) => acc + (Number(r.bar?.fee ?? 0) || 0), 0);
  const totalTurnFromRows = rows.reduce((acc, r) => acc + (Number(r.bar?.turnover ?? 0) || 0), 0);
  const totalFees = totals?.fee !== undefined && totals?.fee !== null ? Number(totals.fee) || totalFeesFromRows : totalFeesFromRows;
  const totalTurnover = totals?.turnover !== undefined && totals?.turnover !== null ? Number(totals.turnover) || totalTurnFromRows : totalTurnFromRows;
  const edgeRatios = events.map((e) => (Math.abs(e.maePct) > 1e-6 ? e.mfePct / Math.abs(e.maePct) : e.mfePct));

  return {
    totalEvents,
    makerCount,
    takerCount,
    makerRatioPct: r2(totalEvents > 0 ? (makerCount / totalEvents) * 100 : 0),
    takerRatioPct: r2(totalEvents > 0 ? (takerCount / totalEvents) * 100 : 0),
    avgHoldBars: r2(mean(events.map((e) => e.holdBars))),
    totalFees: r2(totalFees),
    totalTurnover: r2(totalTurnover),
    totalNetPnl: r2(events.reduce((s, e) => s + e.netPnl, 0)),
    avgMaePct: r4(mean(events.map((e) => e.maePct))),
    avgMfePct: r4(mean(events.map((e) => e.mfePct))),
    edgeRatio: r4(mean(edgeRatios)),
    captureEfficiency: r4(mean(events.map((e) => e.captureEfficiency))),
    bySide: groupBuckets(events, (e) => e.side),
    byOrderType: groupBuckets(events, (e) => e.orderType),
    byArm: groupBuckets(events, (e) => e.arm),
    byLeg: groupBuckets(events, (e) => e.leg),
    byRegime: groupBuckets(events, (e) => e.regime),
  };
}
