import type { Pool } from "pg";
import type { ProjectionEnvironment } from "../execution/profile-projection.repository";
import { reconstructRoundTrips, type AlphaFillInput } from "./observed-read.deep";

export type ObservedWindow = "7d" | "30d" | "90d" | "1y";

export const OBSERVED_WINDOW_DAYS: Readonly<Record<ObservedWindow, number>> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
  "1y": 365,
};

export interface ObservedOverviewSeriesPoint {
  ts_ms: number;
  nav: string;
  net_pnl: string;
  return_fraction: string;
  drawdown_fraction: string;
}

export interface ObservedOverviewSeriesPartition {
  currency: string;
  summary: {
    nav: string | null;
    net_pnl: string | null;
    return_fraction: string | null;
    max_drawdown_fraction: string | null;
    window_days: number;
    oldest_ts_ms: number | null;
    newest_ts_ms: number | null;
    accounts_total: number;
    accounts_reported: number;
  };
  points: ObservedOverviewSeriesPoint[];
}

export interface ObservedOverviewSeriesResponse {
  schema_version: "portal.execution.observed-overview-series.v1";
  environment: ProjectionEnvironment;
  profile_id: string;
  window: ObservedWindow;
  as_of_ms: number;
  source_authority: "EDGE_SNAPSHOT_VIA_CORE";
  partitions: ObservedOverviewSeriesPartition[];
}

export interface ObservedCapitalFlowEvent {
  ts_ms: number;
  kind: "INITIAL" | "ADDED" | "RETURNED";
  amount: string;
  alpha_id: string | null;
  alpha_label: string | null;
  account_id: string | null;
  detail: string;
}

export interface ObservedCapitalFlowAlpha {
  alpha_id: string;
  label: string;
  deployment_id: string;
  account_id: string;
  venue: string | null;
  allocation: string | null;
  max_capital: string | null;
  nav: string | null;
  balance: string | null;
  balance_free: string | null;
  balance_locked: string | null;
  net_pnl: string | null;
  realized_pnl: string | null;
  unrealized_pnl: string | null;
  actual_fees: string | null;
  funding: string | null;
  initial_funds: string | null;
  added_funds: string | null;
  returned_capital: string | null;
  is_archived: boolean;
  inception_ts_ms: number | null;
  returned_ts_ms: number | null;
  stale: boolean;
  effective_at_ms: number | null;
  source_kind: "S7_PUBLISHED" | "CORE_OBSERVED";
  gross_exposure?: string | null;
  margin_initial?: string | null;
  margin_maintenance?: string | null;
  margin_utilization?: string | null;
  current_drawdown_fraction?: string | null;
}

export interface ObservedPortfolioItem {
  portfolio_id: string;
  name: string;
  base_currency: string;
  owner: string | null;
  environments: string[];
  state: string;
  nav: string | null;
  net_pnl: string | null;
  realized_pnl: string | null;
  unrealized_pnl: string | null;
  active_realized_pnl?: string | null;
  archived_realized_pnl: string | null;
  lifetime_realized_pnl: string | null;
  returned_principal?: string | null;
  returned_realized_pnl?: string | null;
  return_fraction: string | null;
  max_drawdown_fraction: string | null;
  current_drawdown_fraction?: string | null;
  concentration_fraction: string | null;
  gross_exposure?: string | null;
  exposure_cap?: string | null;
  margin_initial?: string | null;
  margin_maintenance?: string | null;
  margin_utilization?: string | null;
  win_rate_pct: string | null;
  observed_score: {
    score: string;
    band: "STRONG" | "MODERATE" | "WATCH" | "WEAK";
  } | null;
  approved_budget: string | null;
  allocated_total: string | null;
  recalling_capital: string | null;
  headroom: string | null;
  balance_total: string | null;
  balance_free: string | null;
  balance_locked: string | null;
  cash_locked: string | null;
  archived_residual_balance: string | null;
  net_external_flows: string | null;
  active_alphas_count: number;
  archived_alphas_count: number;
  window_days: number;
  source_kind: "S7_PUBLISHED" | "CORE_OBSERVED" | "MIXED";
  capital_flow: {
    currency: string;
    initial_funds: string | null;
    added_funds: string | null;
    returned_capital: string | null;
    returned_principal?: string | null;
    returned_realized_pnl?: string | null;
    net_external_flows: string | null;
    nav: string | null;
    realized_pnl: string | null;
    unrealized_pnl: string | null;
    net_pnl: string | null;
    active_realized_pnl?: string | null;
    archived_realized_pnl: string | null;
    lifetime_realized_pnl: string | null;
    budget: string | null;
    approved_budget: string | null;
    allocated_total: string | null;
    recalling_capital: string | null;
    headroom: string | null;
    balance_total: string | null;
    balance_free: string | null;
    cash_locked: string | null;
    archived_residual_balance: string | null;
    events: ObservedCapitalFlowEvent[];
    alphas: ObservedCapitalFlowAlpha[];
  };
  series: ObservedOverviewSeriesPoint[];
}

export interface ObservedPortfoliosResponse {
  schema_version: "portal.execution.observed-portfolios.v1";
  environment: ProjectionEnvironment;
  profile_id: string;
  window: ObservedWindow;
  as_of_ms: number;
  source_authority: "EDGE_SNAPSHOT_VIA_CORE";
  portfolios: ObservedPortfolioItem[];
}

export interface ObservedScoreDetails {
  score: string;
  band: "STRONG" | "MODERATE" | "WATCH" | "WEAK";
  components: {
    return_component: string;
    drawdown_component: string;
    winrate_component: string;
    sample_component: string;
  };
}

export interface ObservedRegimeAxis {
  label: string;
  score: string;
  detail: string;
}

export interface ObservedRegimeFit {
  overall_score: string;
  status: "EVALUATED_OBSERVED";
  volatility: ObservedRegimeAxis;
  trend: ObservedRegimeAxis;
  liquidity: ObservedRegimeAxis;
  outcome_by_stage: {
    stage: string;
    net_pnl: string | null;
    return_fraction: string | null;
    max_drawdown_fraction: string | null;
    fills_count: number;
    win_rate_pct: string | null;
  };
}

export interface ObservedResearchEvidence {
  state: "LINKED" | "UNLINKED";
  run_id: string | null;
  dataset_id: string | null;
  status: string | null;
  note: string;
  research_alpha_id?: string | null;
  research_alpha_version_id?: string | null;
  release_candidate_id?: string | null;
  r1_approval_id?: string | null;
  r1_status?: string | null;
  r2_approval_id?: string | null;
  r2_status?: string | null;
  backtest_mode?: string | null;
  summary_kpis?: Record<string, unknown> | null;
}

interface ExplicitResearchLinkRow {
  execution_alpha_id: string;
  research_alpha_id: string | null;
  research_alpha_version_id: string | null;
  run_id: string | null;
  release_candidate_id: string | null;
  r1_approval_id: string | null;
  r1_status: string | null;
  r2_approval_id: string | null;
  r2_status: string | null;
  dataset_id: string | null;
  backtest_mode: string | null;
  summary_json: Record<string, unknown> | null;
  note: string | null;
  run_status: string | null;
}

export interface ObservedPositionContribution {
  instrument_id: string;
  side: string | null;
  quantity: string | null;
  notional: string | null;
  realized_pnl: string;
  unrealized_pnl: string;
  net_pnl: string;
  source: "POSITION_V2" | "CLOSED_TRADES";
}

export interface ObservedAlphaItem {
  alpha_id: string;
  label: string;
  portfolio_id: string;
  portfolio_name: string | null;
  deployment_id: string;
  account_id: string;
  venue: string | null;
  currency: string;
  lifecycle: string | null;
  is_archived: boolean;
  health: string | null;
  health_source: "S7_PUBLISHED" | "CORE_OBSERVED";
  allocation: string | null;
  max_capital: string | null;
  nav: string | null;
  balance: string | null;
  balance_free: string | null;
  balance_locked: string | null;
  net_pnl: string | null;
  realized_pnl: string | null;
  gross_realized_pnl: string | null;
  net_realized_pnl: string | null;
  unrealized_pnl: string | null;
  actual_fees: string | null;
  funding: string | null;
  exposure: string | null;
  initial_funds: string | null;
  added_funds: string | null;
  returned_capital: string | null;
  max_drawdown_fraction: string | null;
  return_fraction: string | null;
  win_rate_pct: string | null;
  closed_trades_count: number;
  equity_end_value: string | null;
  window_days: number;
  active_days: number;
  inception_ts_ms: number | null;
  last_snapshot_ts_ms: number | null;
  fills_count: number;
  orders_count: number;
  avg_fee_bps: string | null;
  maker_share_pct: string | null;
  observed_score: ObservedScoreDetails | null;
  regime_fit: ObservedRegimeFit | null;
  research_evidence: ObservedResearchEvidence;
  position_contributions: ObservedPositionContribution[];
  spark: number[];
  metric_sources: Record<string, "S7_PUBLISHED" | "CORE_OBSERVED">;
}

export interface ObservedAlphasResponse {
  schema_version: "portal.execution.observed-alphas.v1";
  environment: ProjectionEnvironment;
  profile_id: string;
  window: ObservedWindow;
  as_of_ms: number;
  s7_sequence: number | null;
  source_authority: "EDGE_SNAPSHOT_VIA_CORE";
  alphas: ObservedAlphaItem[];
}

export interface ObservedAlphaDetailResponse {
  schema_version: "portal.execution.observed-alpha-detail.v1";
  environment: ProjectionEnvironment;
  profile_id: string;
  window: ObservedWindow;
  as_of_ms: number;
  s7_sequence: number | null;
  source_authority: "EDGE_SNAPSHOT_VIA_CORE";
  alpha: ObservedAlphaItem | null;
  series: Array<{ ts_ms: number; equity: string; net_pnl: string; drawdown_fraction: string }>;
}

export interface AccountSnapshotRow {
  accountId: string;
  strategyId: string | null;
  currency: string;
  tsMs: number;
  equity: number;
  netPnl: number | null;
  drawdown: number | null;
  realizedPnl?: number | null;
  unrealizedPnl?: number | null;
  feeTotal?: number | null;
  fundingPnl?: number | null;
  cashTotal?: number | null;
  cashFree?: number | null;
  cashLocked?: number | null;
  marginInitial?: number | null;
}

const ACTIVE_CARRY_WINDOW_MS = 12 * 3_600_000;
const DAY_MS = 86_400_000;
const ALPHA_PREFIX_RE = /^alpha@v\d+@/;

function num(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function fmt(value: number | null, digits = 8): string | null {
  if (value === null || !Number.isFinite(value)) return null;
  const fixed = value.toFixed(digits).replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "");
  return fixed === "-0" ? "0" : fixed;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function stripAlphaPrefix(id: string): string {
  return id.replace(ALPHA_PREFIX_RE, "");
}

function scoreBand(score: number): "STRONG" | "MODERATE" | "WATCH" | "WEAK" {
  if (score >= 75) return "STRONG";
  if (score >= 55) return "MODERATE";
  if (score >= 40) return "WATCH";
  return "WEAK";
}

export function downsampleNumeric(values: readonly number[], maxPoints: number): number[] {
  if (values.length <= maxPoints) return [...values];
  const out: number[] = [];
  const lastIndex = values.length - 1;
  for (let i = 0; i < maxPoints; i += 1) {
    const idx = Math.round((i * lastIndex) / (maxPoints - 1));
    out.push(values[idx]!);
  }
  return out;
}

export function downsampleByIndex<T>(items: readonly T[], maxPoints: number): T[] {
  if (items.length <= maxPoints) return [...items];
  const out: T[] = [];
  const lastIndex = items.length - 1;
  for (let i = 0; i < maxPoints; i += 1) {
    out.push(items[Math.round((i * lastIndex) / (maxPoints - 1))]!);
  }
  return out;
}

/**
 * Compute flow-adjusted TWR series + peak-to-trough drawdown across hourly/4h buckets
 * from real account equity snapshots. When capital enters/leaves a fund (e.g. a new account
 * launches or a retired strategy returns funds), step return uses ONLY the PnL delta over
 * common active equity so deposits/withdrawals never create fake return spikes.
 */
export function computeOverviewTimeSeries(
  rows: readonly AccountSnapshotRow[],
  window: ObservedWindow,
  asOfMs: number,
  expectedAccountsByCurrency: ReadonlyMap<string, number>,
  priorRetiredNetPnlByCurrency?: ReadonlyMap<string, number>,
): ObservedOverviewSeriesPartition[] {
  const windowDays = OBSERVED_WINDOW_DAYS[window];
  const stepMs = windowDays <= 30 ? 3_600_000 : 4 * 3_600_000;
  const fromMs = asOfMs - windowDays * DAY_MS;
  const byCurrency = new Map<string, AccountSnapshotRow[]>();
  for (const row of rows) {
    if (row.tsMs < fromMs || row.tsMs > asOfMs + 60_000) continue;
    const list = byCurrency.get(row.currency) ?? [];
    list.push(row);
    byCurrency.set(row.currency, list);
  }
  for (const currency of expectedAccountsByCurrency.keys()) {
    if (!byCurrency.has(currency)) byCurrency.set(currency, []);
  }

  const partitions: ObservedOverviewSeriesPartition[] = [];
  for (const currency of [...byCurrency.keys()].sort()) {
    const list = byCurrency.get(currency)!.slice().sort((a, b) => a.tsMs - b.tsMs);
    const accountsTotal = expectedAccountsByCurrency.get(currency) ?? new Set(list.map(r => r.accountId)).size;
    if (list.length === 0) {
      partitions.push({
        currency,
        summary: {
          nav: null, net_pnl: null, return_fraction: null, max_drawdown_fraction: null,
          window_days: windowDays, oldest_ts_ms: null, newest_ts_ms: null,
          accounts_total: accountsTotal, accounts_reported: 0,
        },
        points: [],
      });
      continue;
    }

    const minTs = list[0]!.tsMs;
    const maxTs = list[list.length - 1]!.tsMs;
    const accountBounds = new Map<string, { firstTs: number; lastTs: number }>();
    for (const r of list) {
      const b = accountBounds.get(r.accountId);
      if (!b) accountBounds.set(r.accountId, { firstTs: r.tsMs, lastTs: r.tsMs });
      else {
        b.firstTs = Math.min(b.firstTs, r.tsMs);
        b.lastTs = Math.max(b.lastTs, r.tsMs);
      }
    }

    const startBucket = Math.floor(minTs / stepMs) * stepMs;
    const endBucket = Math.ceil(maxTs / stepMs) * stepMs;
    const stateByAccount = new Map<string, AccountSnapshotRow>();
    let rowIdx = 0;

    interface BucketState {
      tsMs: number;
      nav: number;
      netPnl: number;
      active: Map<string, AccountSnapshotRow>;
      retired: Map<string, AccountSnapshotRow>;
    }
    const priorRetiredBase = priorRetiredNetPnlByCurrency?.get(currency) ?? 0;
    const buckets: BucketState[] = [];
    for (let ts = startBucket; ts <= endBucket; ts += stepMs) {
      while (rowIdx < list.length && list[rowIdx]!.tsMs <= ts) {
        const cur = list[rowIdx]!;
        stateByAccount.set(cur.accountId, cur);
        rowIdx += 1;
      }
      const active = new Map<string, AccountSnapshotRow>();
      const retired = new Map<string, AccountSnapshotRow>();
      let nav = 0;
      let netPnl = 0;
      let retiredNetPnl = priorRetiredBase;
      for (const [accId, row] of stateByAccount) {
        const bounds = accountBounds.get(accId)!;
        // Carry active accounts until latest, but drop retired/stopped accounts from active NAV
        // while retaining their final realized Net PnL so the cumulative fund Net PnL stays continuous.
        const stillLiveAtEnd = maxTs - bounds.lastTs <= ACTIVE_CARRY_WINDOW_MS;
        if (ts >= bounds.firstTs && (ts <= bounds.lastTs || stillLiveAtEnd)) {
          active.set(accId, row);
          nav += row.equity;
          netPnl += row.netPnl ?? 0;
        } else if (ts > bounds.lastTs) {
          retired.set(accId, row);
          retiredNetPnl += row.netPnl ?? 0;
        }
      }
      if (active.size > 0) buckets.push({ tsMs: ts, nav, netPnl: netPnl + retiredNetPnl, active, retired });
    }

    // Build flow-adjusted wealth index + peak-to-trough drawdown across buckets
    let index = 1.0;
    let peak = 1.0;
    let worstDd = 0;
    const points: ObservedOverviewSeriesPoint[] = [];
    for (let i = 0; i < buckets.length; i += 1) {
      const cur = buckets[i]!;
      if (i > 0) {
        const prev = buckets[i - 1]!;
        let commonEquity = 0;
        let commonPnlDelta = 0;
        for (const [accId, curRow] of cur.active) {
          const prevRow = prev.active.get(accId);
          if (!prevRow || prevRow.equity <= 0) continue;
          commonEquity += prevRow.equity;
          if (curRow.netPnl !== null && prevRow.netPnl !== null) {
            commonPnlDelta += curRow.netPnl - prevRow.netPnl;
          } else {
            commonPnlDelta += curRow.equity - prevRow.equity;
          }
        }
        // Capture the final-interval PnL delta of accounts that closed/retired since the previous bucket.
        for (const [accId, prevRow] of prev.active) {
          if (cur.active.has(accId) || prevRow.equity <= 0) continue;
          const curRetired = cur.retired.get(accId);
          if (!curRetired) continue;
          commonEquity += prevRow.equity;
          if (curRetired.netPnl !== null && prevRow.netPnl !== null) {
            commonPnlDelta += curRetired.netPnl - prevRow.netPnl;
          } else {
            commonPnlDelta += curRetired.equity - prevRow.equity;
          }
        }
        if (commonEquity > 0) {
          index *= Math.max(0.01, 1 + commonPnlDelta / commonEquity);
        }
      }
      if (index > peak) peak = index;
      const dd = peak > 0 ? Math.min(0, (index - peak) / peak) : 0;
      if (dd < worstDd) worstDd = dd;
      points.push({
        ts_ms: cur.tsMs,
        nav: fmt(cur.nav, 6) ?? "0",
        net_pnl: fmt(cur.netPnl, 6) ?? "0",
        return_fraction: fmt(index - 1, 8) ?? "0",
        drawdown_fraction: fmt(dd, 8) ?? "0",
      });
    }

    const lastBucket = buckets[buckets.length - 1];
    const sampled = downsampleByIndex(points, 200);
    const activeAccountsNow = [...accountBounds.values()].filter(b => maxTs - b.lastTs <= ACTIVE_CARRY_WINDOW_MS).length;
    partitions.push({
      currency,
      summary: {
        nav: lastBucket ? fmt(lastBucket.nav, 6) : null,
        net_pnl: lastBucket ? fmt(lastBucket.netPnl, 6) : null,
        return_fraction: points.length >= 2 ? fmt(index - 1, 8) : null,
        max_drawdown_fraction: points.length >= 2 ? fmt(worstDd, 8) : null,
        window_days: Math.max(1, Math.min(windowDays, Math.ceil((maxTs - minTs) / DAY_MS) || 1)),
        oldest_ts_ms: minTs,
        newest_ts_ms: maxTs,
        accounts_total: accountsTotal,
        accounts_reported: activeAccountsNow || accountBounds.size,
      },
      points: sampled,
    });
  }
  return partitions;
}

export function computeObservedAlphaScore(input: {
  snapshotsCount: number;
  fillsCount: number;
  activeDays: number;
  returnFraction: number | null;
  maxDrawdownFraction: number | null;
  winRatePct: number | null;
  netPnl: number | null;
}): ObservedScoreDetails | null {
  if (input.snapshotsCount < 2 && input.fillsCount === 0) return null;
  const retPct = (input.returnFraction ?? 0) * 100;
  const ddAbsPct = Math.abs((input.maxDrawdownFraction ?? 0) * 100);
  const returnComponent = clamp(17.5 + retPct * 2.5, 0, 35);
  const drawdownComponent = clamp(30 - ddAbsPct * 3.0, 0, 30);
  const winrateComponent = input.winRatePct !== null
    ? clamp(input.winRatePct * 0.2, 0, 20)
    : (input.netPnl !== null && input.netPnl > 0 ? 12 : input.netPnl !== null && input.netPnl < 0 ? 6 : 10);
  const sampleComponent = clamp(
    (Math.min(input.fillsCount, 200) / 200) * 10 + (Math.min(Math.max(input.activeDays, 0), 30) / 30) * 5,
    0,
    15,
  );
  const total = clamp(returnComponent + drawdownComponent + winrateComponent + sampleComponent, 0, 100);
  return {
    score: total.toFixed(2),
    band: scoreBand(total),
    components: {
      return_component: returnComponent.toFixed(2),
      drawdown_component: drawdownComponent.toFixed(2),
      winrate_component: winrateComponent.toFixed(2),
      sample_component: sampleComponent.toFixed(2),
    },
  };
}

export function computeObservedRegimeFit(input: {
  stage: string;
  snapshots: readonly { tsMs: number; equity: number }[];
  fillsCount: number;
  totalCommission: number;
  totalNotional: number;
  netPnl: number | null;
  returnFraction: number | null;
  maxDrawdownFraction: number | null;
  winRatePct: number | null;
}): ObservedRegimeFit | null {
  if (input.snapshots.length < 3) return null;
  const stepReturns: number[] = [];
  let sumAbsChange = 0;
  for (let i = 1; i < input.snapshots.length; i += 1) {
    const prev = input.snapshots[i - 1]!.equity;
    const cur = input.snapshots[i]!.equity;
    if (prev > 0) stepReturns.push((cur - prev) / prev);
    sumAbsChange += Math.abs(cur - prev);
  }
  const mean = stepReturns.length > 0 ? stepReturns.reduce((a, b) => a + b, 0) / stepReturns.length : 0;
  const variance = stepReturns.length > 1
    ? stepReturns.reduce((sum, r) => sum + (r - mean) ** 2, 0) / (stepReturns.length - 1)
    : 0;
  const stepStdBps = Math.sqrt(variance) * 10_000;
  const volLabel = stepStdBps < 5 ? "Low volatility" : stepStdBps < 20 ? "Moderate volatility" : "Elevated volatility";
  const volScore = clamp(92 - stepStdBps * 1.6, 20, 98);

  const firstEq = input.snapshots[0]!.equity;
  const lastEq = input.snapshots[input.snapshots.length - 1]!.equity;
  const efficiency = sumAbsChange > 0 ? Math.abs(lastEq - firstEq) / sumAbsChange : 0;
  const trendLabel = efficiency >= 0.45 ? "Directional trend" : efficiency >= 0.18 ? "Mixed / rotating" : "Mean-reverting / range";
  const netPositive = (input.netPnl ?? 0) >= 0;
  const trendScore = clamp((netPositive ? 60 : 42) + efficiency * 32, 20, 96);

  const feeBps = input.totalNotional > 0 ? (input.totalCommission / input.totalNotional) * 10_000 : null;
  const liqLabel = input.fillsCount === 0
    ? "No fills observed"
    : feeBps !== null && feeBps <= 6 ? "Deep / low fee drag" : "Standard maker/taker liquidity";
  const liqScore = input.fillsCount === 0
    ? 50
    : clamp(82 - (feeBps ?? 5) * 2 + Math.min(input.fillsCount, 100) * 0.12, 30, 96);

  const overall = (volScore * 0.35 + trendScore * 0.35 + liqScore * 0.30);
  return {
    overall_score: overall.toFixed(1),
    status: "EVALUATED_OBSERVED",
    volatility: {
      label: volLabel,
      score: volScore.toFixed(1),
      detail: `${stepStdBps.toFixed(2)} bps step stdev across ${input.snapshots.length} snapshots`,
    },
    trend: {
      label: trendLabel,
      score: trendScore.toFixed(1),
      detail: `Directional efficiency ${(efficiency * 100).toFixed(1)}%`,
    },
    liquidity: {
      label: liqLabel,
      score: liqScore.toFixed(1),
      detail: input.fillsCount > 0
        ? `${input.fillsCount} fills${feeBps !== null ? ` · avg fee ${feeBps.toFixed(2)} bps` : ""}`
        : "0 fills in window",
    },
    outcome_by_stage: {
      stage: input.stage.toUpperCase(),
      net_pnl: fmt(input.netPnl, 4),
      return_fraction: fmt(input.returnFraction, 8),
      max_drawdown_fraction: fmt(input.maxDrawdownFraction, 8),
      fills_count: input.fillsCount,
      win_rate_pct: fmt(input.winRatePct, 2),
    },
  };
}

interface S7Parsed {
  sequence: number | null;
  asOfMs: number | null;
  members: Map<string, { name: string; lifecycle: string | null; health: string | null; portfolioId: string; accountId: string; deploymentId: string }>;
  factsByAlpha: Map<string, Map<string, { value: string; effectiveAtMs: number | null }>>;
  factsByPortfolio: Map<string, Map<string, { value: string; effectiveAtMs: number | null }>>;
}

async function readLatestS7(
  pool: Pool,
  workspaceId: string,
  environment: ProjectionEnvironment,
  profileId: string,
): Promise<S7Parsed> {
  const res = await pool.query<{ source_sequence: number; created_at: Date | null; payload: Record<string, unknown> }>(
    `SELECT source_sequence, created_at, payload
     FROM execution_manager_model_revisions
     WHERE workspace_id = $1 AND environment = $2 AND profile_id = $3
     ORDER BY source_sequence DESC
     LIMIT 1`,
    [workspaceId, environment, profileId],
  );
  const members = new Map<string, { name: string; lifecycle: string | null; health: string | null; portfolioId: string; accountId: string; deploymentId: string }>();
  const factsByAlpha = new Map<string, Map<string, { value: string; effectiveAtMs: number | null }>>();
  const factsByPortfolio = new Map<string, Map<string, { value: string; effectiveAtMs: number | null }>>();
  const row = res.rows[0];
  if (!row || !row.payload) return { sequence: null, asOfMs: null, members, factsByAlpha, factsByPortfolio };

  const payload = row.payload;
  const asOfMs = num(payload.as_of_ms) ?? (row.created_at instanceof Date ? row.created_at.getTime() : null);
  if (Array.isArray(payload.members)) {
    for (const m of payload.members) {
      if (!m || typeof m !== "object") continue;
      const obj = m as Record<string, unknown>;
      const tuple = (obj.tuple ?? {}) as Record<string, unknown>;
      const alphaId = typeof tuple.alpha_id === "string" ? tuple.alpha_id : null;
      if (!alphaId) continue;
      members.set(alphaId, {
        name: typeof obj.name === "string" ? obj.name : stripAlphaPrefix(alphaId),
        lifecycle: typeof obj.lifecycle === "string" ? obj.lifecycle : null,
        health: typeof obj.health === "string" ? obj.health : null,
        portfolioId: typeof tuple.portfolio_id === "string" ? tuple.portfolio_id : "",
        accountId: typeof tuple.account_id === "string" ? tuple.account_id : "",
        deploymentId: typeof tuple.deployment_id === "string" ? tuple.deployment_id : "",
      });
    }
  }
  if (Array.isArray(payload.facts)) {
    for (const f of payload.facts) {
      if (!f || typeof f !== "object") continue;
      const obj = f as Record<string, unknown>;
      const classification = typeof obj.classification === "string" ? obj.classification.toUpperCase() : null;
      if (classification === "CUSTODY" || classification === "INTERNAL_TRANSFER") continue;
      const kind = typeof obj.kind === "string" ? obj.kind : null;
      const tuple = (obj.tuple ?? {}) as Record<string, unknown>;
      const metric = (obj.metric ?? {}) as Record<string, unknown>;
      const alphaId = typeof tuple.alpha_id === "string" ? tuple.alpha_id : null;
      const portfolioId = typeof tuple.portfolio_id === "string" ? tuple.portfolio_id : null;
      if (!kind) continue;
      if (metric.availability !== "AVAILABLE") continue;
      const rawVal = metric.value ?? metric.value_decimal ?? metric.amount;
      if (typeof rawVal !== "string" && typeof rawVal !== "number") continue;
      const eff = num(obj.effective_at_ms) ?? asOfMs;
      if (alphaId) {
        const byKind = factsByAlpha.get(alphaId) ?? new Map<string, { value: string; effectiveAtMs: number | null }>();
        byKind.set(kind, { value: String(rawVal), effectiveAtMs: eff });
        factsByAlpha.set(alphaId, byKind);
      } else if (portfolioId) {
        const byKind = factsByPortfolio.get(portfolioId) ?? new Map<string, { value: string; effectiveAtMs: number | null }>();
        byKind.set(kind, { value: String(rawVal), effectiveAtMs: eff });
        factsByPortfolio.set(portfolioId, byKind);
      }
    }
  }
  return { sequence: row.source_sequence ?? null, asOfMs, members, factsByAlpha, factsByPortfolio };
}

export async function queryObservedOverviewSeries(
  pool: Pool,
  workspaceId: string,
  environment: ProjectionEnvironment,
  profileId: string,
  window: ObservedWindow,
  nowMs: number,
): Promise<ObservedOverviewSeriesResponse> {
  const windowDays = OBSERVED_WINDOW_DAYS[window];
  const since = new Date(nowMs - windowDays * DAY_MS);
  const sinceMs = since.getTime();

  const [accountsRes, equityRes, priorLatestRes] = await Promise.all([
    pool.query<{ fields: Record<string, unknown> }>(
      `SELECT fields FROM execution_durable_mirror_current_entities
       WHERE workspace_id = $1 AND environment = $2 AND profile_id = $3
         AND relation_key = 'manager.accounts:accounts'`,
      [workspaceId, environment, profileId],
    ),
    pool.query<{ account_id: string | null; strategy_id: string | null; ts: Date; fields: Record<string, unknown> }>(
      `SELECT account_id, strategy_id, ts, fields FROM execution_durable_mirror_range_rows
       WHERE workspace_id = $1 AND environment = $2 AND profile_id = $3
         AND relation_key = 'manager.performance:account_equity_snapshots'
         AND ts >= $4
       ORDER BY ts ASC`,
      [workspaceId, environment, profileId, since],
    ),
    pool.query<{ account_id: string | null; currency: string | null; ts: Date; fields: Record<string, unknown> }>(
      `SELECT DISTINCT ON (COALESCE(account_id, fields->>'account_id'))
         COALESCE(account_id, fields->>'account_id') AS account_id,
         COALESCE(NULLIF(fields->>'currency', ''), 'USDT') AS currency,
         ts,
         fields
       FROM execution_durable_mirror_range_rows
       WHERE workspace_id = $1 AND environment = $2 AND profile_id = $3
         AND relation_key = 'manager.performance:account_equity_snapshots'
         AND COALESCE(account_id, fields->>'account_id') IS NOT NULL
       ORDER BY COALESCE(account_id, fields->>'account_id'), ts DESC,
         COALESCE(CASE WHEN COALESCE(fields->>'id', '') ~ '^[0-9]+$' THEN (fields->>'id')::bigint ELSE NULL END, 0) DESC,
         row_id DESC`,
      [workspaceId, environment, profileId],
    ).catch(() => ({ rows: [] as Array<{ account_id: string | null; currency: string | null; ts: Date; fields: Record<string, unknown> }> })),
  ]);

  const expectedByCurrency = new Map<string, number>();
  for (const r of accountsRes.rows) {
    const ccy = typeof r.fields?.base_currency === "string" ? r.fields.base_currency : null;
    if (!ccy) continue;
    expectedByCurrency.set(ccy, (expectedByCurrency.get(ccy) ?? 0) + 1);
  }

  const snapRows: AccountSnapshotRow[] = [];
  const seenInWindowAccounts = new Set<string>();
  for (const r of equityRes.rows) {
    const f = r.fields ?? {};
    const accountId = r.account_id ?? (typeof f.account_id === "string" ? f.account_id : null);
    const currency = typeof f.currency === "string" ? f.currency : "USDT";
    const equity = num(f.equity);
    const tsMs = r.ts instanceof Date ? r.ts.getTime() : Date.parse(String(f.ts ?? r.ts));
    if (!accountId || equity === null || !Number.isFinite(tsMs)) continue;
    seenInWindowAccounts.add(accountId);
    snapRows.push({
      accountId,
      strategyId: r.strategy_id ?? (typeof f.strategy_id === "string" ? f.strategy_id : null),
      currency,
      tsMs,
      equity,
      netPnl: num(f.net_pnl),
      drawdown: num(f.drawdown),
    });
  }

  // Carry cumulative Net PnL from accounts that retired before `since` so cumulative Fund Net PnL stays consistent across 7D/30D/90D.
  const priorRetiredNetPnlByCurrency = new Map<string, number>();
  for (const r of priorLatestRes.rows) {
    const accId = r.account_id;
    if (!accId || seenInWindowAccounts.has(accId)) continue;
    const f = r.fields ?? {};
    const tsMs = r.ts instanceof Date ? r.ts.getTime() : Date.parse(String(f.ts ?? r.ts));
    if (!Number.isFinite(tsMs) || tsMs >= sinceMs) continue;
    const netPnl = num(f.net_pnl);
    if (netPnl === null) continue;
    const ccy = r.currency || (typeof f.currency === "string" ? f.currency : "USDT");
    priorRetiredNetPnlByCurrency.set(ccy, (priorRetiredNetPnlByCurrency.get(ccy) ?? 0) + netPnl);
  }

  return {
    schema_version: "portal.execution.observed-overview-series.v1",
    environment,
    profile_id: profileId,
    window,
    as_of_ms: nowMs,
    source_authority: "EDGE_SNAPSHOT_VIA_CORE",
    partitions: computeOverviewTimeSeries(snapRows, window, nowMs, expectedByCurrency, priorRetiredNetPnlByCurrency),
  };
}

interface InternalAlphaFlowMeta {
  isArchived: boolean;
  inceptionTsMs: number | null;
  lastSnapTsMs: number | null;
  launchCapital: number | null;
  s7Returned: number | null;
  returnedTsMs: number | null;
  maxCapital: number | null;
  recalling: number;
  netRealizedPnl: number | null;
  unrealizedPnl: number | null;
  netPnl: number | null;
  balTotal: number | null;
  balFree: number | null;
  balLocked: number | null;
  grossExposure: number | null;
  marginInitial: number | null;
  marginMaintenance: number | null;
  currentDrawdown: number | null;
  flowJumps: Array<{ tsMs: number; delta: number }>;
}

export async function queryObservedAlphas(
  pool: Pool,
  controlPool: Pool | undefined,
  workspaceId: string,
  environment: ProjectionEnvironment,
  profileId: string,
  window: ObservedWindow,
  nowMs: number,
  targetAlphaId?: string,
): Promise<{
  s7Sequence: number | null;
  s7PortfolioFacts: Map<string, Map<string, { value: string; effectiveAtMs: number | null }>>;
  items: ObservedAlphaItem[];
  seriesByAlpha: Map<string, ObservedAlphaDetailResponse["series"]>;
  accountSnaps: AccountSnapshotRow[];
  metaByAlpha: Map<string, InternalAlphaFlowMeta>;
}> {
  const windowDays = OBSERVED_WINDOW_DAYS[window];
  const since = new Date(nowMs - windowDays * DAY_MS);
  const sinceMs = since.getTime();
  const lifetimeSince = new Date(Math.min(sinceMs, nowMs - 365 * DAY_MS));
  const stageUpper = environment.toUpperCase();
  const targetCandidates = targetAlphaId
    ? [...new Set([targetAlphaId, targetAlphaId.startsWith("alpha@") ? stripAlphaPrefix(targetAlphaId) : `alpha@v1@${targetAlphaId}`])]
    : null;

  const [s7, fleetRes, allocRes, balRes, accMetaRes, posRes, ordersRes, fillsRes, snapsRes, accFlowRes] = await Promise.all([
    readLatestS7(pool, workspaceId, environment, profileId),
    pool.query<{
      alpha_id: string; alpha_label: string; health: string | null;
      portfolios: Array<{ portfolio_id?: string; name?: string }>;
      deployments: Array<{
        deployment_id?: string; account_id?: string; portfolio_id?: string; portfolio_name?: string;
        venue?: string; currency?: string; state?: string; health?: string;
        allocation?: string; balance_total?: string; net_pnl?: string; realized_pnl?: string;
        unrealized_pnl?: string; exposure?: string; updated_at?: string;
      }>;
      allocations: Array<{ currency?: string; value?: string }>;
      balances: Array<{ currency?: string; total?: string; free?: string; locked?: string }>;
      position_pnl: Array<{ currency?: string; net?: string; realized?: string; unrealized?: string }>;
      exposure: Array<{ currency?: string; value?: string }>;
    }>(
      `SELECT alpha_id, alpha_label, health, portfolios, deployments, allocations, balances, position_pnl, exposure
       FROM execution_alpha_fleet_projection
       WHERE workspace_id = $1 AND stages @> $2::jsonb
       ${targetCandidates ? "AND (alpha_id = ANY($3::text[]) OR alpha_label = ANY($3::text[]))" : ""}
       ORDER BY alpha_id ASC`,
      targetCandidates ? [workspaceId, JSON.stringify([stageUpper]), targetCandidates] : [workspaceId, JSON.stringify([stageUpper])],
    ),
    pool.query<{ strategy_id: string | null; portfolio_id: string | null; deployment_id: string | null; account_id: string | null; fields: Record<string, unknown> }>(
      `SELECT strategy_id, portfolio_id, deployment_id, account_id, fields
       FROM execution_durable_mirror_current_entities
       WHERE workspace_id = $1 AND environment = $2 AND profile_id = $3
         AND relation_key = 'manager.portfolios:portfolio_allocations'`,
      [workspaceId, environment, profileId],
    ),
    pool.query<{ account_id: string | null; fields: Record<string, unknown> }>(
      `SELECT account_id, fields
       FROM execution_durable_mirror_current_entities
       WHERE workspace_id = $1 AND environment = $2 AND profile_id = $3
         AND relation_key = 'manager.accounts:account_balances'`,
      [workspaceId, environment, profileId],
    ),
    pool.query<{ account_id: string | null; fields: Record<string, unknown> }>(
      `SELECT account_id, fields
       FROM execution_durable_mirror_current_entities
       WHERE workspace_id = $1 AND environment = $2 AND profile_id = $3
         AND relation_key = 'manager.accounts:accounts'`,
      [workspaceId, environment, profileId],
    ),
    pool.query<{ relation_key: string; strategy_id: string | null; account_id: string | null; fields: Record<string, unknown> }>(
      `SELECT relation_key, strategy_id, account_id, fields
       FROM execution_durable_mirror_current_entities
       WHERE workspace_id = $1 AND environment = $2 AND profile_id = $3
         AND relation_key IN ('manager.positions:positions_v2', 'manager.positions:positions')`,
      [workspaceId, environment, profileId],
    ),
    pool.query<{ strategy_id: string | null; cnt: string }>(
      `SELECT strategy_id, count(*)::text AS cnt
       FROM execution_durable_mirror_current_entities
       WHERE workspace_id = $1 AND environment = $2 AND profile_id = $3
         AND relation_key = 'manager.orders:orders'
       GROUP BY 1`,
      [workspaceId, environment, profileId],
    ),
    pool.query<{ account_id: string | null; strategy_id: string | null; ts: Date; fields: Record<string, unknown> }>(
      `SELECT account_id, strategy_id, ts, fields
       FROM execution_durable_mirror_range_rows
       WHERE workspace_id = $1 AND environment = $2 AND profile_id = $3
         AND relation_key = 'manager.fills:fills'
         AND ts >= $4
         ${targetCandidates ? "AND (strategy_id = ANY($5::text[]) OR fields->>'strategy_id' = ANY($5::text[]))" : ""}
       ORDER BY ts ASC`,
      targetCandidates ? [workspaceId, environment, profileId, lifetimeSince, targetCandidates] : [workspaceId, environment, profileId, lifetimeSince],
    ),
    pool.query<{ account_id: string | null; strategy_id: string | null; ts: Date; fields: Record<string, unknown> }>(
      `SELECT account_id, strategy_id, ts, fields
       FROM execution_durable_mirror_range_rows
       WHERE workspace_id = $1 AND environment = $2 AND profile_id = $3
         AND relation_key = 'manager.performance:account_equity_snapshots'
         AND ts >= $4
         ${targetCandidates ? "AND (strategy_id = ANY($5::text[]) OR fields->>'strategy_id' = ANY($5::text[]))" : ""}
       ORDER BY strategy_id, ts ASC`,
      targetCandidates ? [workspaceId, environment, profileId, since, targetCandidates] : [workspaceId, environment, profileId, since],
    ),
    pool.query<{
      acc_id: string | null;
      strat_id: string | null;
      ts: Date;
      rn: string;
      rn_desc: string;
      eq: string;
      prev_eq: string | null;
      flow_delta: string | null;
      fields: Record<string, unknown>;
    }>(
      `WITH ordered AS (
         SELECT
           COALESCE(account_id, fields->>'account_id') AS acc_id,
           COALESCE(strategy_id, fields->>'strategy_id') AS strat_id,
           ts,
           fields,
           (fields->>'equity')::numeric AS eq,
           CASE WHEN COALESCE(NULLIF(fields->>'net_pnl', ''), '') ~ '^-?[0-9]+([.][0-9]+)?$'
             THEN (fields->>'net_pnl')::numeric ELSE NULL END AS pnl,
           lag((fields->>'equity')::numeric) OVER (
             PARTITION BY COALESCE(account_id, fields->>'account_id')
             ORDER BY ts ASC, COALESCE(CASE WHEN COALESCE(fields->>'id', '') ~ '^[0-9]+$' THEN (fields->>'id')::bigint ELSE NULL END, 0) ASC, row_id ASC
           ) AS prev_eq,
           lag(CASE WHEN COALESCE(NULLIF(fields->>'net_pnl', ''), '') ~ '^-?[0-9]+([.][0-9]+)?$'
             THEN (fields->>'net_pnl')::numeric ELSE NULL END) OVER (
             PARTITION BY COALESCE(account_id, fields->>'account_id')
             ORDER BY ts ASC, COALESCE(CASE WHEN COALESCE(fields->>'id', '') ~ '^[0-9]+$' THEN (fields->>'id')::bigint ELSE NULL END, 0) ASC, row_id ASC
           ) AS prev_pnl,
           row_number() OVER (
             PARTITION BY COALESCE(account_id, fields->>'account_id')
             ORDER BY ts ASC, COALESCE(CASE WHEN COALESCE(fields->>'id', '') ~ '^[0-9]+$' THEN (fields->>'id')::bigint ELSE NULL END, 0) ASC, row_id ASC
           ) AS rn,
           row_number() OVER (
             PARTITION BY COALESCE(account_id, fields->>'account_id')
             ORDER BY ts DESC, COALESCE(CASE WHEN COALESCE(fields->>'id', '') ~ '^[0-9]+$' THEN (fields->>'id')::bigint ELSE NULL END, 0) DESC, row_id DESC
           ) AS rn_desc
         FROM execution_durable_mirror_range_rows
         WHERE workspace_id = $1 AND environment = $2 AND profile_id = $3
           AND relation_key = 'manager.performance:account_equity_snapshots'
           AND COALESCE(NULLIF(fields->>'equity', ''), '') ~ '^-?[0-9]+([.][0-9]+)?$'
           AND COALESCE(account_id, fields->>'account_id') IS NOT NULL
       )
       SELECT acc_id, strat_id, ts, rn::text, rn_desc::text, eq::text, prev_eq::text,
              ((eq - prev_eq) - CASE WHEN pnl IS NOT NULL AND prev_pnl IS NOT NULL THEN pnl - prev_pnl ELSE 0 END)::text AS flow_delta,
              fields
       FROM ordered
       WHERE rn = 1
          OR rn_desc = 1
          OR (prev_eq IS NOT NULL AND abs((eq - prev_eq) - CASE WHEN pnl IS NOT NULL AND prev_pnl IS NOT NULL THEN pnl - prev_pnl ELSE 0 END) > GREATEST(5.0, abs(prev_eq) * 0.001))
       ORDER BY ts ASC`,
      [workspaceId, environment, profileId],
    ).catch(() => ({ rows: [] as Array<{ acc_id: string | null; strat_id: string | null; ts: Date; rn: string; rn_desc: string; eq: string; prev_eq: string | null; flow_delta: string | null; fields: Record<string, unknown> }> })),
  ]);

  type RunLookupRow = { run_id: string; strategy_id: string; dataset_id: string | null; status: string };
  const runsPromise: Promise<{ rows: RunLookupRow[] }> = controlPool
    ? controlPool
        .query<RunLookupRow>(
          `SELECT run_id, strategy_id, dataset_id, status
           FROM run_read_models
           WHERE workspace_id = $1
           ORDER BY created_at DESC LIMIT 200`,
          [workspaceId],
        )
        .catch((): { rows: RunLookupRow[] } => ({ rows: [] }))
    : Promise.resolve({ rows: [] });

  const linksPromise: Promise<{ rows: ExplicitResearchLinkRow[] }> = controlPool
    ? controlPool
        .query<ExplicitResearchLinkRow>(
          `SELECT l.execution_alpha_id, l.research_alpha_id, l.research_alpha_version_id,
                  l.run_id, l.release_candidate_id, l.r1_approval_id,
                  r1.status AS r1_status, l.r2_approval_id, r2.status AS r2_status,
                  l.dataset_id, l.backtest_mode, l.summary_json, l.note,
                  r.status AS run_status
           FROM research.execution_alpha_links_v1 l
           LEFT JOIN governance_approval_requests r1
             ON r1.workspace_id = l.workspace_id AND r1.approval_id = l.r1_approval_id AND r1.gate = 'R1'
           LEFT JOIN governance_approval_requests r2
             ON r2.workspace_id = l.workspace_id AND r2.approval_id = l.r2_approval_id AND r2.gate = 'R2'
           LEFT JOIN run_read_models r
             ON r.workspace_id = l.workspace_id AND r.run_id = l.run_id
           WHERE l.workspace_id = $1`,
          [workspaceId],
        )
        .catch((): { rows: ExplicitResearchLinkRow[] } => ({ rows: [] }))
    : Promise.resolve({ rows: [] });

  const [runsRes, linksRes] = await Promise.all([runsPromise, linksPromise]);

  interface AllocInfo {
    allocated: string;
    maxCapital: string | null;
    state: string | null;
    createdAtMs: number | null;
    updatedAtMs: number | null;
    accountId: string | null;
  }
  const allocByKey = new Map<string, AllocInfo>();
  for (const r of allocRes.rows) {
    const f = r.fields ?? {};
    const strat = r.strategy_id ?? (typeof f.strategy_id === "string" ? f.strategy_id : null);
    const acc = r.account_id ?? (typeof f.account_id === "string" ? f.account_id : null);
    const allocated = typeof f.allocated_capital === "string" || typeof f.allocated_capital === "number"
      ? String(f.allocated_capital)
      : null;
    if (!allocated) continue;
    const info: AllocInfo = {
      allocated,
      maxCapital: f.max_capital != null && String(f.max_capital).trim() !== "" ? String(f.max_capital) : null,
      state: typeof f.state === "string" ? f.state : null,
      createdAtMs: typeof f.created_at === "string" && Number.isFinite(Date.parse(f.created_at)) ? Date.parse(f.created_at) : null,
      updatedAtMs: typeof f.updated_at === "string" && Number.isFinite(Date.parse(f.updated_at)) ? Date.parse(f.updated_at) : null,
      accountId: acc,
    };
    const putAlloc = (k: string) => {
      const prev = allocByKey.get(k);
      const isActiveNew = info.state?.toUpperCase() === "ACTIVE";
      const isActivePrev = prev?.state?.toUpperCase() === "ACTIVE";
      if (!prev || (isActiveNew && !isActivePrev)) allocByKey.set(k, info);
    };
    if (strat) {
      putAlloc(strat);
      putAlloc(stripAlphaPrefix(strat));
    }
    if (acc) putAlloc(`acc:${acc}`);
  }

  const balByAccount = new Map<string, { total: number; free: number; locked: number }>();
  for (const r of balRes.rows) {
    const id = r.account_id ?? (typeof r.fields?.account_id === "string" ? r.fields.account_id : null);
    if (!id) continue;
    const t = num(r.fields?.total);
    if (t === null) continue;
    balByAccount.set(id, {
      total: t,
      free: num(r.fields?.free) ?? t,
      locked: num(r.fields?.locked) ?? 0,
    });
  }

  const accStateByAccount = new Map<string, { state: string | null; active: boolean | null }>();
  for (const r of accMetaRes.rows) {
    const id = r.account_id ?? (typeof r.fields?.account_id === "string" ? r.fields.account_id : null);
    if (!id) continue;
    accStateByAccount.set(id, {
      state: typeof r.fields?.state === "string" ? r.fields.state : null,
      active: typeof r.fields?.active === "boolean" ? r.fields.active : null,
    });
  }

  const posByKey = new Map<string, ObservedPositionContribution[]>();
  const seenPosByKeyInst = new Map<string, Map<string, ObservedPositionContribution>>();
  const posRowsSorted = [...posRes.rows].sort((a, b) =>
    (a.relation_key === "manager.positions:positions_v2" ? 0 : 1) - (b.relation_key === "manager.positions:positions_v2" ? 0 : 1));
  for (const r of posRowsSorted) {
    const f = r.fields ?? {};
    const inst = typeof f.instrument_id === "string" ? f.instrument_id : null;
    if (!inst) continue;
    const realized = num(f.realized_pnl) ?? 0;
    const unrealized = num(f.unrealized_pnl) ?? 0;
    const net = num(f.net_pnl) ?? (realized + unrealized);
    const qtyNum = num(f.signed_qty ?? f.quantity);
    const sideStr = typeof f.side === "string" && f.side.trim() !== ""
      ? f.side.toUpperCase()
      : qtyNum !== null
        ? (qtyNum > 0 ? "LONG" : qtyNum < 0 ? "SHORT" : "FLAT")
        : null;
    const item: ObservedPositionContribution = {
      instrument_id: inst,
      side: sideStr,
      quantity: qtyNum !== null ? fmt(qtyNum, 6) : null,
      notional: num(f.notional) !== null ? fmt(num(f.notional), 4) : null,
      realized_pnl: fmt(realized, 6) ?? "0",
      unrealized_pnl: fmt(unrealized, 6) ?? "0",
      net_pnl: fmt(net, 6) ?? "0",
      source: "POSITION_V2",
    };
    const strat = r.strategy_id ?? (typeof f.strategy_id === "string" ? f.strategy_id : null);
    const acc = r.account_id ?? (typeof f.account_id === "string" ? f.account_id : null);
    for (const k of [strat, strat ? stripAlphaPrefix(strat) : null, acc ? `acc:${acc}` : null]) {
      if (!k) continue;
      const byInst = seenPosByKeyInst.get(k) ?? new Map<string, ObservedPositionContribution>();
      if (!byInst.has(inst)) byInst.set(inst, item);
      seenPosByKeyInst.set(k, byInst);
    }
  }
  for (const [k, byInst] of seenPosByKeyInst.entries()) {
    posByKey.set(k, [...byInst.values()].sort((a, b) => Math.abs(Number(b.net_pnl)) - Math.abs(Number(a.net_pnl))));
  }

  const ordersByKey = new Map<string, number>();
  for (const r of ordersRes.rows) {
    if (!r.strategy_id) continue;
    const cnt = Number(r.cnt) || 0;
    ordersByKey.set(r.strategy_id, Math.max(ordersByKey.get(r.strategy_id) ?? 0, cnt));
    ordersByKey.set(stripAlphaPrefix(r.strategy_id), Math.max(ordersByKey.get(stripAlphaPrefix(r.strategy_id)) ?? 0, cnt));
  }

  interface FillBucket {
    windowCount: number;
    windowComm: number;
    windowNotional: number;
    lifetimeCount: number;
    lifetimeComm: number;
    lifetimeNotional: number;
    fills: AlphaFillInput[];
  }
  const fillsByKey = new Map<string, FillBucket>();
  const ensureFillBucket = (k: string): FillBucket => {
    let b = fillsByKey.get(k);
    if (!b) {
      b = { windowCount: 0, windowComm: 0, windowNotional: 0, lifetimeCount: 0, lifetimeComm: 0, lifetimeNotional: 0, fills: [] };
      fillsByKey.set(k, b);
    }
    return b;
  };
  for (const r of fillsRes.rows) {
    const f = r.fields ?? {};
    const strat = r.strategy_id ?? (typeof f.strategy_id === "string" ? f.strategy_id : null);
    const acc = r.account_id ?? (typeof f.account_id === "string" ? f.account_id : null);
    const tsMs = typeof f.trade_time === "string"
      ? Date.parse(f.trade_time)
      : r.ts instanceof Date
        ? r.ts.getTime()
        : Date.parse(String(r.ts));
    const price = num(f.price);
    const quantity = num(f.quantity);
    const side = typeof f.side === "string" ? f.side : "";
    const instrumentId = typeof f.instrument_id === "string" ? f.instrument_id : "";
    if (!Number.isFinite(tsMs) || price === null || quantity === null || !side || !instrumentId) continue;
    const comm = Math.abs(num(f.commission) ?? 0);
    const notional = Math.abs(price * quantity);
    const parsedFill: AlphaFillInput = {
      tsMs,
      instrumentId,
      side,
      price,
      quantity,
      commission: comm,
      realizedPnl: num(f.realized_pnl),
      liquiditySide: typeof f.liquidity_side === "string" ? f.liquidity_side.toUpperCase() : null,
    };
    const keys = [...new Set([strat, strat ? stripAlphaPrefix(strat) : null, acc ? `acc:${acc}` : null].filter((v): v is string => Boolean(v)))];
    for (const k of keys) {
      const b = ensureFillBucket(k);
      b.lifetimeCount += 1;
      b.lifetimeComm += comm;
      b.lifetimeNotional += notional;
      if (tsMs >= sinceMs) {
        b.windowCount += 1;
        b.windowComm += comm;
        b.windowNotional += notional;
      }
      b.fills.push(parsedFill);
    }
  }

  interface DetailedSnap {
    tsMs: number;
    equity: number;
    netPnl: number | null;
    drawdown: number | null;
    realizedPnl: number | null;
    unrealizedPnl: number | null;
    feeTotal: number | null;
    fundingPnl: number | null;
    cashTotal: number | null;
    cashFree: number | null;
    cashLocked: number | null;
    marginInitial: number | null;
    marginMaintenance: number | null;
    totalNotional: number | null;
    exposureLong: number | null;
    exposureShort: number | null;
  }
  const parseDetailedSnap = (tsVal: Date | unknown, fields: Record<string, unknown>): DetailedSnap | null => {
    const tsMs = tsVal instanceof Date ? tsVal.getTime() : Date.parse(String(fields?.ts ?? tsVal));
    const equity = num(fields?.equity);
    if (equity === null || !Number.isFinite(tsMs)) return null;
    return {
      tsMs,
      equity,
      netPnl: num(fields?.net_pnl),
      drawdown: num(fields?.drawdown),
      realizedPnl: num(fields?.realized_pnl),
      unrealizedPnl: num(fields?.unrealized_pnl),
      feeTotal: num(fields?.fee_total),
      fundingPnl: num(fields?.funding_pnl),
      cashTotal: num(fields?.cash_total),
      cashFree: num(fields?.cash_free),
      cashLocked: num(fields?.cash_locked),
      marginInitial: num(fields?.margin_initial),
      marginMaintenance: num(fields?.margin_maintenance),
      totalNotional: num(fields?.total_notional),
      exposureLong: num(fields?.exposure_long),
      exposureShort: num(fields?.exposure_short),
    };
  };

  const snapsByKey = new Map<string, DetailedSnap[]>();
  const accountSnaps: AccountSnapshotRow[] = [];
  for (const r of snapsRes.rows) {
    const id = r.strategy_id ?? (typeof r.fields?.strategy_id === "string" ? r.fields.strategy_id : null);
    const accId = r.account_id ?? (typeof r.fields?.account_id === "string" ? r.fields.account_id : null) ?? (id ? `strategy:${id}` : null);
    const ccy = typeof r.fields?.currency === "string" ? r.fields.currency : "USDT";
    const parsed = parseDetailedSnap(r.ts, r.fields ?? {});
    if (!parsed) continue;
    for (const k of [id, id ? stripAlphaPrefix(id) : null, accId ? `acc:${accId}` : null]) {
      if (!k) continue;
      const arr = snapsByKey.get(k) ?? [];
      arr.push(parsed);
      snapsByKey.set(k, arr);
    }
    if (accId) {
      accountSnaps.push({
        accountId: accId,
        strategyId: id,
        currency: ccy,
        tsMs: parsed.tsMs,
        equity: parsed.equity,
        netPnl: parsed.netPnl,
        drawdown: parsed.drawdown,
        realizedPnl: parsed.realizedPnl,
        unrealizedPnl: parsed.unrealizedPnl,
        feeTotal: parsed.feeTotal,
        fundingPnl: parsed.fundingPnl,
        cashTotal: parsed.cashTotal,
        cashFree: parsed.cashFree,
        cashLocked: parsed.cashLocked,
      });
    }
  }
  for (const arr of snapsByKey.values()) arr.sort((a, b) => a.tsMs - b.tsMs);

  interface AccFlowInfo {
    inceptionTsMs: number | null;
    firstEquity: number | null;
    lastSnap: DetailedSnap | null;
    jumps: Array<{ tsMs: number; delta: number }>;
  }
  const flowByKey = new Map<string, AccFlowInfo>();
  const ensureFlow = (k: string): AccFlowInfo => {
    let f = flowByKey.get(k);
    if (!f) {
      f = { inceptionTsMs: null, firstEquity: null, lastSnap: null, jumps: [] };
      flowByKey.set(k, f);
    }
    return f;
  };
  for (const r of accFlowRes.rows) {
    const tsMs = r.ts instanceof Date ? r.ts.getTime() : Date.parse(String(r.ts));
    if (!Number.isFinite(tsMs)) continue;
    const rn = Number(r.rn);
    const rnDesc = Number(r.rn_desc);
    const eq = num(r.eq);
    const flowDelta = num(r.flow_delta);
    const snap = parseDetailedSnap(r.ts, r.fields ?? {});
    const keys = [...new Set([
      r.strat_id,
      r.strat_id ? stripAlphaPrefix(r.strat_id) : null,
      r.acc_id ? `acc:${r.acc_id}` : null,
    ].filter((v): v is string => Boolean(v)))];
    for (const k of keys) {
      const info = ensureFlow(k);
      if (rn === 1 && eq !== null) {
        if (info.inceptionTsMs === null || tsMs < info.inceptionTsMs) {
          info.inceptionTsMs = tsMs;
          info.firstEquity = eq;
        }
      }
      if (rnDesc === 1 && snap) {
        if (!info.lastSnap || snap.tsMs >= info.lastSnap.tsMs) info.lastSnap = snap;
      }
      if (rn > 1 && flowDelta !== null && Math.abs(flowDelta) > 1.0) {
        info.jumps.push({ tsMs, delta: flowDelta });
      }
    }
  }

  const runByStrategy = new Map<string, { run_id: string; dataset_id: string | null; status: string }>();
  for (const r of runsRes.rows) {
    if (r.strategy_id && !runByStrategy.has(r.strategy_id)) {
      runByStrategy.set(r.strategy_id, { run_id: r.run_id, dataset_id: r.dataset_id, status: r.status });
    }
  }
  const explicitLinkByAlpha = new Map<string, ExplicitResearchLinkRow>();
  for (const link of linksRes.rows) {
    explicitLinkByAlpha.set(link.execution_alpha_id, link);
    explicitLinkByAlpha.set(stripAlphaPrefix(link.execution_alpha_id), link);
  }

  const alphaIds = new Set<string>();
  for (const row of fleetRes.rows) alphaIds.add(row.alpha_id);
  for (const id of s7.members.keys()) {
    if (!targetCandidates || targetCandidates.includes(id) || targetCandidates.includes(stripAlphaPrefix(id))) {
      alphaIds.add(id);
    }
  }

  const items: ObservedAlphaItem[] = [];
  const seriesByAlpha = new Map<string, ObservedAlphaDetailResponse["series"]>();
  const metaByAlpha = new Map<string, InternalAlphaFlowMeta>();
  const fleetById = new Map(fleetRes.rows.map(r => [r.alpha_id, r]));

  for (const alphaId of [...alphaIds].sort()) {
    const bareName = stripAlphaPrefix(alphaId);
    const member = s7.members.get(alphaId) ?? s7.members.get(bareName);
    const facts = s7.factsByAlpha.get(alphaId) ?? s7.factsByAlpha.get(bareName);
    const fleet = fleetById.get(alphaId) ?? fleetById.get(bareName);
    const dep = fleet?.deployments?.[0];
    const accountId = member?.accountId || dep?.account_id || "";
    const lookupKeys = [alphaId, bareName, accountId ? `acc:${accountId}` : null].filter((v): v is string => Boolean(v));
    const firstOf = <T>(m: Map<string, T>): T | undefined => {
      for (const k of lookupKeys) {
        const hit = m.get(k);
        if (hit !== undefined) return hit;
      }
      return undefined;
    };

    const allocInfo = firstOf(allocByKey);
    const snaps = firstOf(snapsByKey) ?? [];
    const flowInfo = firstOf(flowByKey);
    const fillBucket = firstOf(fillsByKey) ?? { windowCount: 0, windowComm: 0, windowNotional: 0, lifetimeCount: 0, lifetimeComm: 0, lifetimeNotional: 0, fills: [] };
    const orderCount = firstOf(ordersByKey) ?? 0;

    const metricSources: Record<string, "S7_PUBLISHED" | "CORE_OBSERVED"> = {};
    // Freshness-aware pick: prefer fresh live snapshot/mirror over stale S7 publication (>60s older)
    const pickLive = (factKey: string, liveVal: string | null, liveTsMs: number | null): string | null => {
      const s7Fact = facts?.get(factKey);
      const s7Ts = s7Fact?.effectiveAtMs ?? s7.asOfMs ?? null;
      if (liveVal !== null && liveTsMs !== null && (!s7Fact || s7Ts === null || liveTsMs > s7Ts + 60_000)) {
        metricSources[factKey] = "CORE_OBSERVED";
        return liveVal;
      }
      if (s7Fact !== undefined) {
        metricSources[factKey] = "S7_PUBLISHED";
        return s7Fact.value;
      }
      if (liveVal !== null) metricSources[factKey] = "CORE_OBSERVED";
      return liveVal;
    };

    const lastSnap = flowInfo?.lastSnap && (!snaps.length || flowInfo.lastSnap.tsMs >= snaps[snaps.length - 1]!.tsMs)
      ? flowInfo.lastSnap
      : snaps.length > 0
        ? snaps[snaps.length - 1]!
        : null;
    const firstSnap = snaps.length > 0 ? snaps[0]! : null;
    const lastSnapTs = lastSnap?.tsMs ?? null;

    let worstSnapDd: number | null = null;
    let peakEq = 0;
    for (const s of snaps) {
      if (s.drawdown !== null && (worstSnapDd === null || s.drawdown < worstSnapDd)) worstSnapDd = s.drawdown;
      if (s.equity > peakEq) peakEq = s.equity;
      if (s.drawdown === null && peakEq > 0) {
        const compDd = (s.equity - peakEq) / peakEq;
        if (worstSnapDd === null || compDd < worstSnapDd) worstSnapDd = compDd;
      }
    }

    const portfolioId = member?.portfolioId || dep?.portfolio_id || fleet?.portfolios?.[0]?.portfolio_id || "";
    const portfolioName = dep?.portfolio_name ?? fleet?.portfolios?.[0]?.name ?? null;
    const deploymentId = member?.deploymentId || dep?.deployment_id || "";
    const currency = dep?.currency ?? fleet?.allocations?.[0]?.currency ?? "USDT";
    const balRow = accountId ? balByAccount.get(accountId) : undefined;
    const accMeta = accountId ? accStateByAccount.get(accountId) : undefined;

    const allocRaw = allocInfo?.allocated ?? dep?.allocation ?? fleet?.allocations?.[0]?.value ?? null;
    const allocVal = pickLive("allocation", allocRaw, allocInfo?.updatedAtMs ?? lastSnapTs);
    const maxCapRaw = allocInfo?.maxCapital ?? facts?.get("current_budget")?.value ?? facts?.get("initial_budget")?.value ?? null;
    const maxCapVal = num(maxCapRaw) !== null ? fmt(num(maxCapRaw), 6) : null;

    const returnedS7 = facts?.get("returned_capital")?.value ?? null;
    const s7ReturnedNum = num(returnedS7);
    const negativeJumps = (flowInfo?.jumps ?? []).filter(j => j.delta < -1.0);
    const returnedJumpsSum = negativeJumps.reduce((s, j) => s + Math.abs(j.delta), 0);
    const lastNegJumpTs = negativeJumps.length > 0 ? negativeJumps[negativeJumps.length - 1]!.tsMs : null;
    const allocValPre = allocVal;
    const allocNum = num(allocValPre);
    const allocStateUpper = allocInfo?.state?.toUpperCase() ?? null;
    const depStateUpper = dep?.state?.toUpperCase() ?? null;
    const accStateUpper = accMeta?.state?.toUpperCase() ?? null;
    const isArchived =
      member?.lifecycle === "MATERIALIZED_HALTED"
      || allocStateUpper === "RECALLED" || allocStateUpper === "CLOSED" || allocStateUpper === "ARCHIVED"
      || depStateUpper === "RECALLED" || depStateUpper === "CLOSED" || depStateUpper === "ARCHIVED"
      || accStateUpper === "RETIRED" || accStateUpper === "CLOSED"
      || ((allocNum ?? 0) === 0 && (s7ReturnedNum ?? 0) > 0);
    const useJumpReturned = returnedJumpsSum > 1.0 && (!isArchived || (s7ReturnedNum ?? 0) <= 0.01);
    const returnedVal = useJumpReturned
      ? (() => {
          metricSources.returned_capital = "CORE_OBSERVED";
          return fmt(returnedJumpsSum, 6);
        })()
      : pickLive("returned_capital", returnedS7, null);
    const retNum = num(returnedVal);

    // Live NAV vs cash balance
    const navLive = lastSnap ? fmt(lastSnap.equity, 6) : (balRow ? fmt(balRow.total, 6) : dep?.balance_total ?? null);
    const navVal = pickLive("current_nav", navLive, lastSnapTs);
    const balanceVal = balRow
      ? fmt(balRow.total, 6)
      : lastSnap?.cashTotal != null
        ? fmt(lastSnap.cashTotal, 6)
        : navVal;
    const balanceFreeVal = balRow
      ? fmt(balRow.free, 6)
      : lastSnap?.cashFree != null
        ? fmt(lastSnap.cashFree, 6)
        : null;
    const balanceLockedVal = balRow
      ? fmt(balRow.locked, 6)
      : lastSnap?.cashLocked != null
        ? fmt(lastSnap.cashLocked, 6)
        : null;

    // Positions & fills breakdown
    const rawPositions = firstOf(posByKey) ?? [];
    const { trades, makerSharePct } = reconstructRoundTrips(fillBucket.fills, new Map());
    const wins = trades.filter(t => t.netPnl > 0).length;
    const closedTradesCount = trades.length;
    const liveWinRatePct = closedTradesCount > 0 ? fmt((wins / closedTradesCount) * 100, 2) : null;
    const winRateVal = pickLive("win_rate_pct", liveWinRatePct, trades.length > 0 ? trades[trades.length - 1]!.exitTsMs : null);

    let posContributions: ObservedPositionContribution[] = rawPositions;
    if (posContributions.length === 0 && trades.length > 0) {
      const byInst = new Map<string, { net: number; count: number; lastTs: number }>();
      for (const t of trades) {
        const cur = byInst.get(t.instrumentId) ?? { net: 0, count: 0, lastTs: t.exitTsMs };
        cur.net += t.netPnl;
        cur.count += 1;
        cur.lastTs = Math.max(cur.lastTs, t.exitTsMs);
        byInst.set(t.instrumentId, cur);
      }
      posContributions = [...byInst.entries()]
        .map(([inst, v]) => ({
          instrument_id: inst,
          side: `${v.count} trades`,
          quantity: String(v.count),
          notional: null,
          realized_pnl: fmt(v.net, 6) ?? "0",
          unrealized_pnl: "0",
          net_pnl: fmt(v.net, 6) ?? "0",
          source: "CLOSED_TRADES" as const,
        }))
        .sort((a, b) => Math.abs(Number(b.net_pnl)) - Math.abs(Number(a.net_pnl)));
    }

    const posUnrealizedSum = rawPositions.length > 0
      ? rawPositions.reduce((s, p) => s + (num(p.unrealized_pnl) ?? 0), 0)
      : null;
    const posRealizedSum = rawPositions.length > 0
      ? rawPositions.reduce((s, p) => s + (num(p.realized_pnl) ?? 0), 0)
      : null;

    const grossRealizedLiveNum = lastSnap?.realizedPnl ?? posRealizedSum ?? num(dep?.realized_pnl ?? fleet?.position_pnl?.[0]?.realized ?? null);
    const feesLiveNum = lastSnap?.feeTotal != null
      ? Math.abs(lastSnap.feeTotal)
      : fillBucket.lifetimeCount > 0
        ? fillBucket.lifetimeComm
        : null;
    const fundingLiveNum = lastSnap?.fundingPnl ?? null;
    const unrealizedLiveNum = lastSnap?.unrealizedPnl ?? posUnrealizedSum ?? num(dep?.unrealized_pnl ?? fleet?.position_pnl?.[0]?.unrealized ?? null);

    // Net realized = gross realized + funding - fees (so net_realized + unrealized === net_pnl)
    let netRealizedLiveNum: number | null = null;
    if (lastSnap && (lastSnap.realizedPnl !== null || lastSnap.feeTotal !== null || lastSnap.fundingPnl !== null)) {
      netRealizedLiveNum = (lastSnap.realizedPnl ?? 0) + (lastSnap.fundingPnl ?? 0) - Math.abs(lastSnap.feeTotal ?? 0);
    } else if (lastSnap?.netPnl != null && unrealizedLiveNum !== null) {
      netRealizedLiveNum = lastSnap.netPnl - unrealizedLiveNum;
    } else if (grossRealizedLiveNum !== null) {
      netRealizedLiveNum = grossRealizedLiveNum + (fundingLiveNum ?? 0) - (feesLiveNum ?? 0);
    }

    const netPnlLiveNum = lastSnap?.netPnl
      ?? (netRealizedLiveNum !== null || unrealizedLiveNum !== null ? (netRealizedLiveNum ?? 0) + (unrealizedLiveNum ?? 0) : null)
      ?? num(dep?.net_pnl ?? fleet?.position_pnl?.[0]?.net ?? null);

    const netPnlVal = pickLive("net_pnl", fmt(netPnlLiveNum, 6), lastSnapTs);
    const realizedVal = pickLive("realized_pnl", fmt(netRealizedLiveNum, 6), lastSnapTs);
    const grossRealizedVal = fmt(grossRealizedLiveNum, 6);
    const unrealizedVal = pickLive("unrealized_pnl", fmt(unrealizedLiveNum, 6), lastSnapTs);
    const feesVal = pickLive("actual_fees", fmt(feesLiveNum, 6), lastSnapTs);
    const fundingVal = pickLive("funding", fmt(fundingLiveNum, 6), lastSnapTs);
    const posNotionalSum = rawPositions.length > 0
      ? rawPositions.reduce((s, p) => s + Math.abs(num(p.notional) ?? 0), 0)
      : null;
    const snapNotional = lastSnap?.totalNotional
      ?? (lastSnap?.exposureLong != null || lastSnap?.exposureShort != null
        ? Math.abs(lastSnap?.exposureLong ?? 0) + Math.abs(lastSnap?.exposureShort ?? 0)
        : null);
    const grossExposureNum = (snapNotional !== null && snapNotional > 0)
      ? snapNotional
      : (posNotionalSum !== null && posNotionalSum > 0 ? posNotionalSum : num(dep?.exposure ?? fleet?.exposure?.[0]?.value ?? null));
    const exposureVal = grossExposureNum !== null ? fmt(grossExposureNum, 6) : (dep?.exposure ?? fleet?.exposure?.[0]?.value ?? null);

    // Launch vs Added capital accounting from earliest snapshot + external flow jumps
    const s7InitNum = num(facts?.get("initial_funds")?.value);
    const firstEq = flowInfo?.firstEquity ?? firstSnap?.equity ?? null;
    const positiveJumps = (flowInfo?.jumps ?? []).filter(j => j.delta > 1.0);
    const addedJumpsSum = positiveJumps.reduce((s, j) => s + j.delta, 0);
    const inceptionTsMs = flowInfo?.inceptionTsMs ?? firstSnap?.tsMs ?? allocInfo?.createdAtMs ?? null;

    let launchCapNum = firstEq ?? s7InitNum ?? allocNum;
    if (firstEq !== null && s7InitNum !== null && addedJumpsSum > 1.0 && Math.abs(s7InitNum - (firstEq + addedJumpsSum)) < 5.0) {
      // S7 already merged intra-account topups into initial_funds; keep true opening equity as launchCap
      launchCapNum = firstEq;
    }
    const initialVal = pickLive("initial_funds", fmt(launchCapNum, 6), inceptionTsMs);
    const addedVal = pickLive("added_funds", addedJumpsSum > 0 ? fmt(addedJumpsSum, 6) : (launchCapNum !== null ? "0" : null), positiveJumps[positiveJumps.length - 1]?.tsMs ?? null);

    // Return fraction: prefer flow-adjusted net_pnl / total invested base (launch + added) if live overrides stale S7
    const investedBaseNum = (num(initialVal) ?? 0) + addedJumpsSum;
    const s7Return = facts?.get("return_30d_pct")?.value;
    const s7ReturnTs = facts?.get("return_30d_pct")?.effectiveAtMs ?? s7.asOfMs ?? null;
    let returnNum: number | null = null;
    const netPnlNum = num(netPnlVal);
    if (netPnlNum !== null && investedBaseNum > 0 && (lastSnapTs === null || s7Return === undefined || s7ReturnTs === null || lastSnapTs > s7ReturnTs + 60_000)) {
      returnNum = netPnlNum / investedBaseNum;
      metricSources.return_fraction = "CORE_OBSERVED";
    } else if (s7Return !== undefined && num(s7Return) !== null) {
      returnNum = num(s7Return)! / 100;
      metricSources.return_fraction = "S7_PUBLISHED";
    } else if (netPnlNum !== null) {
      const baseCap = num(initialVal) ?? firstEq ?? allocNum;
      if (baseCap !== null && baseCap > 0) {
        returnNum = netPnlNum / baseCap;
        metricSources.return_fraction = "CORE_OBSERVED";
      }
    }

    const s7Mdd = facts?.get("max_drawdown_pct")?.value;
    const mddNum = worstSnapDd !== null ? worstSnapDd : (s7Mdd !== undefined && num(s7Mdd) !== null ? -Math.abs(num(s7Mdd)!) / 100 : null);
    if (worstSnapDd !== null) metricSources.max_drawdown_fraction = "CORE_OBSERVED";
    else if (s7Mdd !== undefined && num(s7Mdd) !== null) metricSources.max_drawdown_fraction = "S7_PUBLISHED";

    const eqEndVal = pickLive("equity_30d_end_value", lastSnap ? fmt(lastSnap.equity, 6) : navVal, lastSnapTs);

    const activeDays = inceptionTsMs !== null && lastSnapTs !== null
      ? Math.max(1, Math.ceil((lastSnapTs - inceptionTsMs) / DAY_MS))
      : firstSnap && lastSnap
        ? Math.max(1, Math.ceil((lastSnap.tsMs - firstSnap.tsMs) / DAY_MS))
        : 0;
    const winRateNum = num(winRateVal);
    const totalFillsCount = Math.max(fillBucket.windowCount, fillBucket.lifetimeCount);
    const totalComm = fillBucket.windowCount > 0 ? fillBucket.windowComm : fillBucket.lifetimeComm;
    const totalNotional = fillBucket.windowNotional > 0 ? fillBucket.windowNotional : fillBucket.lifetimeNotional;
    const avgFeeBps = totalNotional > 0 ? fmt((totalComm / totalNotional) * 10_000, 2) : null;

    const observedScore = computeObservedAlphaScore({
      snapshotsCount: snaps.length > 0 ? snaps.length : (lastSnap ? 2 : 0),
      fillsCount: totalFillsCount,
      activeDays,
      returnFraction: returnNum,
      maxDrawdownFraction: mddNum,
      winRatePct: winRateNum,
      netPnl: netPnlNum,
    });
    const regimeFit = computeObservedRegimeFit({
      stage: stageUpper,
      snapshots: snaps,
      fillsCount: fillBucket.windowCount > 0 ? fillBucket.windowCount : fillBucket.lifetimeCount,
      totalCommission: totalComm,
      totalNotional,
      netPnl: netPnlNum,
      returnFraction: returnNum,
      maxDrawdownFraction: mddNum,
      winRatePct: winRateNum,
    });

    const linkedRun = runByStrategy.get(bareName) ?? runByStrategy.get(alphaId);
    const explicitLink = explicitLinkByAlpha.get(alphaId) ?? explicitLinkByAlpha.get(bareName);
    const researchEvidence: ObservedResearchEvidence = explicitLink
      ? {
          state: "LINKED",
          run_id: explicitLink.run_id ?? linkedRun?.run_id ?? null,
          dataset_id: explicitLink.dataset_id ?? linkedRun?.dataset_id ?? null,
          status: explicitLink.run_status ?? linkedRun?.status ?? (explicitLink.r2_status ?? explicitLink.r1_status ?? "LINKED"),
          note: explicitLink.note ?? `Linked to QuantBT/Gate registry (${explicitLink.backtest_mode ?? "quantbt_130"})`,
          research_alpha_id: explicitLink.research_alpha_id,
          research_alpha_version_id: explicitLink.research_alpha_version_id,
          release_candidate_id: explicitLink.release_candidate_id,
          r1_approval_id: explicitLink.r1_approval_id,
          r1_status: explicitLink.r1_status,
          r2_approval_id: explicitLink.r2_approval_id,
          r2_status: explicitLink.r2_status,
          backtest_mode: explicitLink.backtest_mode,
          summary_kpis: explicitLink.summary_json && Object.keys(explicitLink.summary_json).length > 0 ? explicitLink.summary_json : null,
        }
      : linkedRun
      ? {
          state: "LINKED",
          run_id: linkedRun.run_id,
          dataset_id: linkedRun.dataset_id,
          status: linkedRun.status,
          note: `Matched QuantBT run ${linkedRun.run_id}`,
        }
      : {
          state: "UNLINKED",
          run_id: null,
          dataset_id: null,
          status: null,
          note: "Awaiting TS research association link or manual QuantBT run attachment.",
        };

    const healthVal = member?.health ?? fleet?.health ?? dep?.health ?? null;
    const healthSource: "S7_PUBLISHED" | "CORE_OBSERVED" = member?.health ? "S7_PUBLISHED" : "CORE_OBSERVED";

    const sampledSeries = downsampleByIndex(snaps, 120).map(s => ({
      ts_ms: s.tsMs,
      equity: fmt(s.equity, 6) ?? "0",
      net_pnl: fmt(s.netPnl ?? 0, 6) ?? "0",
      drawdown_fraction: fmt(s.drawdown ?? 0, 8) ?? "0",
    }));
    seriesByAlpha.set(alphaId, sampledSeries);

    const recallingNum = allocStateUpper === "RECALLING"
      ? (allocNum ?? 0)
      : (num(facts?.get("recall_applied")?.value) ?? num(facts?.get("pending_amount")?.value) ?? 0);

    metaByAlpha.set(alphaId, {
      isArchived,
      inceptionTsMs,
      lastSnapTsMs: lastSnapTs,
      launchCapital: launchCapNum,
      s7Returned: s7ReturnedNum,
      returnedTsMs: useJumpReturned ? lastNegJumpTs : (facts?.get("returned_capital")?.effectiveAtMs ?? lastSnapTs ?? allocInfo?.updatedAtMs ?? null),
      maxCapital: num(maxCapVal),
      recalling: Math.max(0, recallingNum),
      netRealizedPnl: num(realizedVal),
      unrealizedPnl: num(unrealizedVal),
      netPnl: netPnlNum,
      balTotal: num(balanceVal),
      balFree: num(balanceFreeVal),
      balLocked: num(balanceLockedVal),
      grossExposure: isArchived ? 0 : grossExposureNum,
      marginInitial: isArchived ? null : (lastSnap?.marginInitial ?? null),
      marginMaintenance: isArchived ? null : (lastSnap?.marginMaintenance ?? null),
      currentDrawdown: isArchived ? null : (lastSnap?.drawdown ?? null),
      flowJumps: flowInfo?.jumps ?? [],
    });

    items.push({
      alpha_id: alphaId,
      label: member?.name ?? stripAlphaPrefix(fleet?.alpha_label ?? alphaId),
      portfolio_id: portfolioId,
      portfolio_name: portfolioName,
      deployment_id: deploymentId,
      account_id: accountId,
      venue: dep?.venue ?? null,
      currency,
      lifecycle: isArchived && !member?.lifecycle ? "MATERIALIZED_HALTED" : (member?.lifecycle ?? (allocInfo?.state ?? null)),
      is_archived: isArchived,
      health: healthVal,
      health_source: healthSource,
      allocation: allocVal,
      max_capital: maxCapVal,
      nav: navVal,
      balance: balanceVal,
      balance_free: balanceFreeVal,
      balance_locked: balanceLockedVal,
      net_pnl: netPnlVal,
      realized_pnl: realizedVal,
      gross_realized_pnl: grossRealizedVal,
      net_realized_pnl: realizedVal,
      unrealized_pnl: unrealizedVal,
      actual_fees: feesVal,
      funding: fundingVal,
      exposure: exposureVal,
      initial_funds: initialVal,
      added_funds: addedVal,
      returned_capital: returnedVal,
      max_drawdown_fraction: fmt(mddNum, 8),
      return_fraction: fmt(returnNum, 8),
      win_rate_pct: winRateVal,
      closed_trades_count: closedTradesCount,
      equity_end_value: eqEndVal,
      window_days: activeDays || windowDays,
      active_days: activeDays,
      inception_ts_ms: inceptionTsMs,
      last_snapshot_ts_ms: lastSnapTs,
      fills_count: fillBucket.windowCount > 0 ? fillBucket.windowCount : fillBucket.lifetimeCount,
      orders_count: orderCount,
      avg_fee_bps: avgFeeBps,
      maker_share_pct: makerSharePct !== null ? fmt(makerSharePct, 1) : null,
      observed_score: observedScore,
      regime_fit: regimeFit,
      research_evidence: researchEvidence,
      position_contributions: posContributions,
      spark: downsampleNumeric(snaps.map(s => s.equity), 24),
      metric_sources: metricSources,
    });
  }

  return { s7Sequence: s7.sequence, s7PortfolioFacts: s7.factsByPortfolio, items, seriesByAlpha, accountSnaps, metaByAlpha };
}

export async function queryObservedPortfolios(
  pool: Pool,
  controlPool: Pool | undefined,
  workspaceId: string,
  environment: ProjectionEnvironment,
  profileId: string,
  window: ObservedWindow,
  nowMs: number,
): Promise<ObservedPortfoliosResponse> {
  const windowDays = OBSERVED_WINDOW_DAYS[window];
  const since = new Date(nowMs - windowDays * DAY_MS);

  const [pfRes, pfEqRes, alphasResult, balRes] = await Promise.all([
    pool.query<{
      portfolio_id: string; name: string; owner: string | null; state: string;
      base_currency: string; environments: string[]; allocated_by_currency: Array<{ currency?: string; value?: string }>;
    }>(
      `SELECT portfolio_id, name, owner, state, base_currency, environments, allocated_by_currency
       FROM execution_portfolio_projection
       WHERE workspace_id = $1 AND environments @> $2::jsonb
       ORDER BY portfolio_id ASC`,
      [workspaceId, JSON.stringify([environment])],
    ),
    pool.query<{ portfolio_id: string | null; ts: Date; fields: Record<string, unknown> }>(
      `SELECT portfolio_id, ts, fields
       FROM execution_durable_mirror_range_rows
       WHERE workspace_id = $1 AND environment = $2 AND profile_id = $3
         AND relation_key = 'manager.performance:portfolio_equity_snapshots'
         AND ts >= $4
       ORDER BY portfolio_id, ts ASC`,
      [workspaceId, environment, profileId, since],
    ),
    queryObservedAlphas(pool, controlPool, workspaceId, environment, profileId, window, nowMs),
    pool.query<{ account_id: string | null; fields: Record<string, unknown> }>(
      `SELECT account_id, fields
       FROM execution_durable_mirror_current_entities
       WHERE workspace_id = $1 AND environment = $2 AND profile_id = $3
         AND relation_key = 'manager.accounts:account_balances'`,
      [workspaceId, environment, profileId],
    ),
  ]);

  const balByAccount = new Map<string, { total: number; free: number; locked: number }>();
  for (const r of balRes.rows) {
    const id = r.account_id ?? (typeof r.fields?.account_id === "string" ? r.fields.account_id : null);
    if (!id) continue;
    balByAccount.set(id, {
      total: num(r.fields?.total) ?? 0,
      free: num(r.fields?.free) ?? 0,
      locked: num(r.fields?.locked) ?? 0,
    });
  }

  const pfSnaps = new Map<string, Array<{ tsMs: number; equity: number; netPnl: number | null; drawdown: number | null; alloc: number | null }>>();
  for (const r of pfEqRes.rows) {
    const pid = r.portfolio_id ?? (typeof r.fields?.portfolio_id === "string" ? r.fields.portfolio_id : null);
    const eq = num(r.fields?.equity);
    const tsMs = r.ts instanceof Date ? r.ts.getTime() : Date.parse(String(r.fields?.ts ?? r.ts));
    if (!pid || eq === null || !Number.isFinite(tsMs)) continue;
    const arr = pfSnaps.get(pid) ?? [];
    arr.push({ tsMs, equity: eq, netPnl: num(r.fields?.net_pnl), drawdown: num(r.fields?.drawdown), alloc: num(r.fields?.allocated_capital) });
    pfSnaps.set(pid, arr);
  }

  const alphasByPf = new Map<string, ObservedAlphaItem[]>();
  for (const a of alphasResult.items) {
    const arr = alphasByPf.get(a.portfolio_id) ?? [];
    arr.push(a);
    alphasByPf.set(a.portfolio_id, arr);
  }

  const portfolios: ObservedPortfolioItem[] = [];
  for (const pf of pfRes.rows) {
    const members = alphasByPf.get(pf.portfolio_id) ?? [];
    const snaps = pfSnaps.get(pf.portfolio_id) ?? [];
    const pfFacts = alphasResult.s7PortfolioFacts.get(pf.portfolio_id);

    // Inception across all portfolio members (active + archived) determines Initial vs Added launch capital
    let pfInceptionMs: number | null = null;
    for (const m of members) {
      const meta = alphasResult.metaByAlpha.get(m.alpha_id);
      const t = meta?.inceptionTsMs ?? m.inception_ts_ms ?? null;
      if (t !== null && (pfInceptionMs === null || t < pfInceptionMs)) pfInceptionMs = t;
    }

    let initialSum = 0;
    let hasInitial = false;
    let addedSum = 0;
    let hasAdded = false;
    let returnedSum = 0;
    let returnedPrincipalSum = 0;
    let returnedRealizedSum = 0;
    let hasReturned = false;
    let hasReturnedRealized = false;
    const events: ObservedCapitalFlowEvent[] = [];

    let allocSum = 0;
    let hasAlloc = false;
    let maxCapSum = 0;
    let hasAllMaxCap = true;
    let hasAnyMaxCap = false;
    let recallingSum = 0;

    let navSum = 0;
    let hasActiveNav = false;
    let activeRealizedSum = 0;
    let hasActiveRealized = false;
    let unrealizedSum = 0;
    let hasUnrealized = false;
    let activeNetPnlSum = 0;
    let hasActiveNetPnl = false;
    let archivedRealizedSum = 0;
    let hasArchivedRealized = false;
    let grossExposureSum = 0;
    let hasGrossExposure = false;
    let marginInitSum = 0;
    let hasMarginInit = false;
    let marginMaintSum = 0;
    let hasMarginMaint = false;
    let activeWorstCurrentDd: number | null = null;

    const activeAccountIds = new Set<string>();
    const allAccountIds = new Set<string>();
    const activeWeights: number[] = [];
    const memberAccounts = new Set<string>();
    const memberStrategies = new Set<string>();
    let activeCount = 0;
    let archivedCount = 0;

    for (const m of members) {
      const meta = alphasResult.metaByAlpha.get(m.alpha_id);
      const isArchived = meta?.isArchived ?? m.is_archived;
      if (m.account_id) {
        memberAccounts.add(m.account_id);
        allAccountIds.add(m.account_id);
        if (!isArchived) activeAccountIds.add(m.account_id);
      }
      memberStrategies.add(m.alpha_id);
      memberStrategies.add(stripAlphaPrefix(m.alpha_id));

      // Principal & flow classification across portfolio lifetime
      const launchCap = meta?.launchCapital ?? num(m.initial_funds) ?? 0;
      const inceptionMs = meta?.inceptionTsMs ?? m.inception_ts_ms ?? null;
      const jumps = meta?.flowJumps ?? [];
      if (launchCap > 0) {
        hasInitial = true;
        if (inceptionMs !== null && pfInceptionMs !== null && inceptionMs - pfInceptionMs > DAY_MS) {
          addedSum += launchCap;
          hasAdded = true;
          events.push({
            ts_ms: inceptionMs,
            kind: "ADDED",
            amount: fmt(launchCap, 2) ?? String(launchCap),
            alpha_id: m.alpha_id,
            alpha_label: m.label,
            account_id: m.account_id || null,
            detail: `Added deployment ${m.label}`,
          });
        } else {
          initialSum += launchCap;
          events.push({
            ts_ms: inceptionMs ?? nowMs,
            kind: "INITIAL",
            amount: fmt(launchCap, 2) ?? String(launchCap),
            alpha_id: m.alpha_id,
            alpha_label: m.label,
            account_id: m.account_id || null,
            detail: `Initial funding ${m.label}`,
          });
        }
      }
      for (const j of jumps) {
        if (j.delta > 1.0) {
          addedSum += j.delta;
          hasAdded = true;
          events.push({
            ts_ms: j.tsMs,
            kind: "ADDED",
            amount: fmt(j.delta, 2) ?? String(j.delta),
            alpha_id: m.alpha_id,
            alpha_label: m.label,
            account_id: m.account_id || null,
            detail: `Capital top-up on ${m.label}`,
          });
        } else if (j.delta < -1.0 && (!isArchived || (meta?.s7Returned ?? 0) <= 0.01)) {
          const absW = Math.abs(j.delta);
          returnedSum += absW;
          returnedPrincipalSum += absW;
          hasReturned = true;
          events.push({
            ts_ms: j.tsMs,
            kind: "RETURNED",
            amount: fmt(absW, 2) ?? String(absW),
            alpha_id: m.alpha_id,
            alpha_label: m.label,
            account_id: m.account_id || null,
            detail: `Capital withdrawal from ${m.label}`,
          });
        }
      }
      const archRealizedVal = meta?.netRealizedPnl ?? num(m.realized_pnl) ?? num(m.net_pnl);
      if (meta?.s7Returned !== null && meta?.s7Returned !== undefined) {
        let principalPart = meta.s7Returned;
        let realizedPart = 0;
        let cashReturned = meta.s7Returned;
        if (isArchived && archRealizedVal !== null) {
          // Guard against double-counting if s7Returned already reflects final ending equity instead of principal-only.
          const closerToLaunch = Math.abs(meta.s7Returned - launchCap) <= Math.abs(meta.s7Returned - (launchCap + archRealizedVal));
          if (Math.abs(archRealizedVal) > 0.01 && closerToLaunch) {
            principalPart = meta.s7Returned;
            realizedPart = archRealizedVal;
            cashReturned = Math.max(0, principalPart + realizedPart);
          } else {
            realizedPart = archRealizedVal;
            principalPart = Math.max(0, meta.s7Returned - realizedPart);
            cashReturned = Math.max(0, meta.s7Returned);
          }
          hasReturnedRealized = true;
        }
        if (cashReturned > 0) {
          returnedSum += cashReturned;
          returnedPrincipalSum += principalPart;
          returnedRealizedSum += realizedPart;
          hasReturned = true;
          const realizedLabel = realizedPart !== 0
            ? ` (${fmt(principalPart, 2)} principal ${realizedPart >= 0 ? "+" : ""}${fmt(realizedPart, 2)} realized)`
            : "";
          events.push({
            ts_ms: meta.returnedTsMs ?? nowMs,
            kind: "RETURNED",
            amount: fmt(cashReturned, 2) ?? String(cashReturned),
            alpha_id: m.alpha_id,
            alpha_label: m.label,
            account_id: m.account_id || null,
            detail: `Returned from archived ${m.label}${realizedLabel}`,
          });
        }
      }

      if (isArchived) {
        archivedCount += 1;
        if (archRealizedVal !== null) {
          archivedRealizedSum += archRealizedVal;
          hasArchivedRealized = true;
        }
        continue;
      }

      activeCount += 1;
      const alloc = num(m.allocation);
      if (alloc !== null) { allocSum += alloc; hasAlloc = true; }
      if (meta?.maxCapital !== null && meta?.maxCapital !== undefined) {
        maxCapSum += meta.maxCapital;
        hasAnyMaxCap = true;
      } else {
        hasAllMaxCap = false;
      }
      recallingSum += meta?.recalling ?? 0;

      const mNav = num(m.nav) ?? (m.account_id ? balByAccount.get(m.account_id)?.total ?? null : null);
      if (mNav !== null) {
        navSum += mNav;
        hasActiveNav = true;
        activeWeights.push(mNav);
      }
      const mReal = meta?.netRealizedPnl ?? num(m.realized_pnl);
      if (mReal !== null) { activeRealizedSum += mReal; hasActiveRealized = true; }
      const mUnr = meta?.unrealizedPnl ?? num(m.unrealized_pnl);
      if (mUnr !== null) { unrealizedSum += mUnr; hasUnrealized = true; }
      const mPnl = num(m.net_pnl) ?? (mReal !== null || mUnr !== null ? (mReal ?? 0) + (mUnr ?? 0) : null);
      if (mPnl !== null) { activeNetPnlSum += mPnl; hasActiveNetPnl = true; }
      if (meta?.grossExposure !== null && meta?.grossExposure !== undefined) {
        grossExposureSum += meta.grossExposure;
        hasGrossExposure = true;
      }
      if (meta?.marginInitial !== null && meta?.marginInitial !== undefined) {
        marginInitSum += meta.marginInitial;
        hasMarginInit = true;
      }
      if (meta?.marginMaintenance !== null && meta?.marginMaintenance !== undefined) {
        marginMaintSum += meta.marginMaintenance;
        hasMarginMaint = true;
      }
      if (meta?.currentDrawdown !== null && meta?.currentDrawdown !== undefined) {
        if (activeWorstCurrentDd === null || meta.currentDrawdown < activeWorstCurrentDd) {
          activeWorstCurrentDd = meta.currentDrawdown;
        }
      }
    }

    events.sort((a, b) => a.ts_ms - b.ts_ms);

    // Deduplicated active account balances vs archived residual account balances
    let balTotal = 0;
    let balFree = 0;
    let balLocked = 0;
    let hasBal = false;
    let archivedResidualBal = 0;
    let hasArchivedResidual = false;
    const seenActiveAcc = new Set<string>();
    const seenArchivedAcc = new Set<string>();
    for (const m of members) {
      const acc = m.account_id;
      if (!acc) continue;
      if (activeAccountIds.has(acc)) {
        if (seenActiveAcc.has(acc)) continue;
        seenActiveAcc.add(acc);
        const b = balByAccount.get(acc);
        if (b) {
          balTotal += b.total;
          balFree += b.free;
          balLocked += b.locked;
          hasBal = true;
        } else {
          const meta = alphasResult.metaByAlpha.get(m.alpha_id);
          if (meta?.balTotal !== null && meta?.balTotal !== undefined) {
            balTotal += meta.balTotal;
            balFree += meta.balFree ?? meta.balTotal;
            balLocked += meta.balLocked ?? 0;
            hasBal = true;
          }
        }
      } else if (!seenArchivedAcc.has(acc)) {
        seenArchivedAcc.add(acc);
        const b = balByAccount.get(acc);
        if (b) {
          archivedResidualBal += b.total;
          hasArchivedResidual = true;
        }
      }
    }

    const netExternalFlows = hasInitial || hasAdded || hasReturned
      ? initialSum + (hasAdded ? addedSum : 0) - (hasReturned ? returnedSum : 0)
      : null;

    const ccy = pf.base_currency || "USDT";
    const matchedByKey = new Map<string, AccountSnapshotRow>();
    for (const row of alphasResult.accountSnaps) {
      const matchAcc = memberAccounts.has(row.accountId);
      const matchStrat = row.strategyId !== null
        && (memberStrategies.has(row.strategyId) || memberStrategies.has(stripAlphaPrefix(row.strategyId)));
      if (!matchAcc && !matchStrat) continue;
      matchedByKey.set(`${row.accountId}:${row.tsMs}`, row);
    }
    const pfRows: AccountSnapshotRow[] = matchedByKey.size >= 2
      ? [...matchedByKey.values()]
      : snaps.map(s => ({
          accountId: pf.portfolio_id,
          strategyId: null,
          currency: ccy,
          tsMs: s.tsMs,
          equity: s.equity,
          netPnl: s.netPnl,
          drawdown: s.drawdown,
        }));
    const accountsInPfRows = new Set(pfRows.map(r => r.accountId));
    let priorRetiredNetPnl = 0;
    if (matchedByKey.size >= 2) {
      for (const m of members) {
        const meta = alphasResult.metaByAlpha.get(m.alpha_id);
        const isArchived = meta?.isArchived ?? m.is_archived;
        if (!isArchived) continue;
        if (m.account_id && accountsInPfRows.has(m.account_id)) continue;
        if (meta?.lastSnapTsMs !== null && meta?.lastSnapTsMs !== undefined && meta.lastSnapTsMs < since.getTime()) {
          priorRetiredNetPnl += meta.netPnl ?? num(m.net_pnl) ?? 0;
        }
      }
    }
    const priorRetiredMap = Math.abs(priorRetiredNetPnl) > 0 ? new Map([[ccy, priorRetiredNetPnl]]) : undefined;
    const pfSeriesParts = pfRows.length >= 2
      ? computeOverviewTimeSeries(pfRows, window, nowMs, new Map([[ccy, Math.max(1, members.length)]]), priorRetiredMap)
      : [];
    const pfSeriesPart = pfSeriesParts.find(part => part.currency === ccy) ?? pfSeriesParts[0];
    const pfSeries = pfSeriesPart ? downsampleByIndex(pfSeriesPart.points, 96) : [];

    const allocatedFromProj = num(pf.allocated_by_currency?.[0]?.value);
    const allocatedTotal = hasAlloc ? fmt(allocSum, 6) : allocatedFromProj !== null ? fmt(allocatedFromProj, 6) : null;
    const s7Budget = num(pfFacts?.get("current_budget")?.value ?? pfFacts?.get("initial_budget")?.value);
    const approvedBudgetNum = s7Budget !== null ? s7Budget : (activeCount > 0 && hasAllMaxCap && hasAnyMaxCap ? maxCapSum : null);
    const s7Recalling = num(pfFacts?.get("recall_applied")?.value ?? pfFacts?.get("pending_amount")?.value);
    const totalRecalling = s7Recalling !== null ? s7Recalling : recallingSum;
    const recallingStr = members.length > 0 ? fmt(totalRecalling, 6) : null;
    const headroomNum = approvedBudgetNum !== null && hasAlloc
      ? Math.max(0, approvedBudgetNum - allocSum - totalRecalling)
      : null;

    const latestPfSnap = snaps.length > 0 ? snaps[snaps.length - 1]! : null;
    const navVal = hasActiveNav ? navSum : latestPfSnap?.equity ?? null;
    const activeRealizedVal = hasActiveRealized ? activeRealizedSum : null;
    const unrealizedVal = hasUnrealized ? unrealizedSum : null;
    const lifetimeRealizedVal = (activeRealizedVal !== null || hasArchivedRealized)
      ? (activeRealizedVal ?? 0) + (hasArchivedRealized ? archivedRealizedSum : 0)
      : null;
    // Headline realized_pnl & net_pnl reconcile to the fund's lifetime capital identity:
    // Net external flows (Initial + Added - CashReturned) + Realized = Active Balance Total;
    // Net external flows + Net PnL (Realized + Unrealized) = Active NAV.
    const realizedVal = lifetimeRealizedVal
      ?? (hasActiveNetPnl || latestPfSnap?.netPnl != null
        ? ((hasActiveNetPnl ? activeNetPnlSum : (latestPfSnap?.netPnl ?? 0)) - (unrealizedVal ?? 0))
        : null);
    const netPnlVal = (lifetimeRealizedVal !== null || hasActiveNetPnl || hasUnrealized)
      ? (hasArchivedRealized
        ? (hasActiveNetPnl ? activeNetPnlSum : (activeRealizedVal ?? 0) + (unrealizedVal ?? 0)) + archivedRealizedSum
        : (hasActiveNetPnl ? activeNetPnlSum : (activeRealizedVal ?? 0) + (unrealizedVal ?? 0)))
      : (latestPfSnap?.netPnl ?? num(pfSeriesPart?.summary.net_pnl));

    let worstDd: number | null = null;
    for (const s of snaps) {
      if (s.drawdown !== null && (worstDd === null || s.drawdown < worstDd)) worstDd = s.drawdown;
    }
    for (const m of members) {
      const mDd = num(m.max_drawdown_fraction);
      if (mDd !== null && (worstDd === null || mDd < worstDd)) worstDd = mDd;
    }

    const baseForReturn = netExternalFlows !== null && netExternalFlows > 0
      ? netExternalFlows
      : (hasActiveNav && navVal !== null && netPnlVal !== null ? navVal - netPnlVal : num(allocatedTotal));
    const seriesTwrReturn = pfSeries.length >= 2 ? num(pfSeriesPart?.summary.return_fraction) : null;
    const returnFrac = seriesTwrReturn !== null
      ? seriesTwrReturn
      : (netPnlVal !== null && baseForReturn !== null && baseForReturn > 0 ? netPnlVal / baseForReturn : null);

    // Max single-alpha share within active portfolio (concentration)
    const positiveWeights = activeWeights.filter(w => w > 0);
    const weightTotal = positiveWeights.reduce((a, b) => a + b, 0);
    const concentrationFrac = positiveWeights.length > 0 && weightTotal > 0
      ? Math.max(...positiveWeights) / weightTotal
      : null;

    const totalFills = members.reduce((s, m) => s + m.fills_count, 0);
    const memberWinRates = members.map(m => num(m.win_rate_pct)).filter((v): v is number => v !== null);
    const avgWinRate = memberWinRates.length > 0 ? memberWinRates.reduce((a, b) => a + b, 0) / memberWinRates.length : null;
    const pfScore = computeObservedAlphaScore({
      snapshotsCount: snaps.length > 0 ? snaps.length : members.reduce((s, m) => s + m.spark.length, 0),
      fillsCount: totalFills,
      activeDays: snaps.length >= 2 ? Math.max(1, Math.ceil((snaps[snaps.length - 1]!.tsMs - snaps[0]!.tsMs) / DAY_MS)) : 0,
      returnFraction: returnFrac,
      maxDrawdownFraction: worstDd,
      winRatePct: avgWinRate,
      netPnl: netPnlVal,
    });

    const alphaNodes: ObservedCapitalFlowAlpha[] = members.map(m => {
      const meta = alphasResult.metaByAlpha.get(m.alpha_id);
      const aNavNum = num(m.nav);
      const aMarginInit = meta?.marginInitial ?? null;
      const aMarginMaint = meta?.marginMaintenance ?? null;
      const aMarginUtil = aMarginInit !== null && aNavNum !== null && aNavNum > 0 ? aMarginInit / aNavNum : null;
      return {
        alpha_id: m.alpha_id,
        label: m.label,
        deployment_id: m.deployment_id,
        account_id: m.account_id,
        venue: m.venue,
        allocation: m.allocation,
        max_capital: m.max_capital,
        nav: m.nav,
        balance: m.balance ?? (balByAccount.has(m.account_id) ? fmt(balByAccount.get(m.account_id)!.total, 6) : m.nav),
        balance_free: m.balance_free ?? (balByAccount.has(m.account_id) ? fmt(balByAccount.get(m.account_id)!.free, 6) : null),
        balance_locked: m.balance_locked ?? (balByAccount.has(m.account_id) ? fmt(balByAccount.get(m.account_id)!.locked, 6) : null),
        net_pnl: m.net_pnl,
        realized_pnl: m.realized_pnl,
        unrealized_pnl: m.unrealized_pnl,
        actual_fees: m.actual_fees,
        funding: m.funding,
        initial_funds: m.initial_funds,
        added_funds: m.added_funds,
        returned_capital: m.returned_capital,
        is_archived: meta?.isArchived ?? m.is_archived,
        inception_ts_ms: meta?.inceptionTsMs ?? m.inception_ts_ms ?? null,
        returned_ts_ms: meta?.returnedTsMs ?? null,
        stale: (meta?.isArchived ?? m.is_archived) || (m.metric_sources.net_pnl === "CORE_OBSERVED" && m.lifecycle === "MATERIALIZED_HALTED" && m.fills_count === 0),
        effective_at_ms: m.last_snapshot_ts_ms ?? null,
        source_kind: m.metric_sources.current_nav === "S7_PUBLISHED" ? "S7_PUBLISHED" : "CORE_OBSERVED",
        gross_exposure: meta?.grossExposure != null ? fmt(meta.grossExposure, 6) : m.exposure,
        margin_initial: aMarginInit != null ? fmt(aMarginInit, 6) : null,
        margin_maintenance: aMarginMaint != null ? fmt(aMarginMaint, 6) : null,
        margin_utilization: aMarginUtil != null ? fmt(aMarginUtil, 6) : null,
        current_drawdown_fraction: meta?.currentDrawdown != null ? fmt(meta.currentDrawdown, 8) : null,
      };
    });

    const hasS7 = members.some(m => m.metric_sources.current_nav === "S7_PUBLISHED");
    const initialStr = hasInitial ? fmt(initialSum, 6) : null;
    const addedStr = hasAdded ? fmt(addedSum, 6) : (hasInitial ? "0" : null);
    const returnedStr = hasReturned ? fmt(returnedSum, 6) : (hasInitial ? "0" : null);
    const returnedPrincipalStr = hasReturned ? fmt(returnedPrincipalSum, 6) : null;
    const returnedRealizedStr = hasReturnedRealized ? fmt(returnedRealizedSum, 6) : null;
    const netExternalStr = netExternalFlows !== null ? fmt(netExternalFlows, 6) : null;
    const approvedBudgetStr = approvedBudgetNum !== null ? fmt(approvedBudgetNum, 6) : null;
    const headroomStr = headroomNum !== null ? fmt(headroomNum, 6) : null;
    const navStr = fmt(navVal, 6);
    const realizedStr = fmt(realizedVal, 6);
    const activeRealizedStr = fmt(activeRealizedVal, 6);
    const unrealizedStr = fmt(unrealizedVal, 6);
    const netPnlStr = fmt(netPnlVal, 6);
    const archivedRealizedStr = hasArchivedRealized ? fmt(archivedRealizedSum, 6) : null;
    const lifetimeRealizedStr = fmt(lifetimeRealizedVal, 6);
    const balTotalStr = hasBal ? fmt(balTotal, 6) : null;
    const balFreeStr = hasBal ? fmt(balFree, 6) : null;
    const balLockedStr = hasBal ? fmt(balLocked, 6) : null;
    const archivedResidualStr = hasArchivedResidual ? fmt(archivedResidualBal, 6) : null;
    const pfCurrentDd = latestPfSnap?.drawdown
      ?? (pfSeries.length > 0 ? num(pfSeries[pfSeries.length - 1]!.drawdown_fraction) : null)
      ?? activeWorstCurrentDd;
    const pfMarginUtil = hasMarginInit && navVal !== null && navVal > 0 ? marginInitSum / navVal : null;

    portfolios.push({
      portfolio_id: pf.portfolio_id,
      name: pf.name,
      base_currency: pf.base_currency || "USDT",
      owner: pf.owner || null,
      environments: pf.environments,
      state: pf.state,
      nav: navStr,
      net_pnl: netPnlStr,
      realized_pnl: realizedStr,
      unrealized_pnl: unrealizedStr,
      active_realized_pnl: activeRealizedStr,
      archived_realized_pnl: archivedRealizedStr,
      lifetime_realized_pnl: lifetimeRealizedStr,
      returned_principal: returnedPrincipalStr,
      returned_realized_pnl: returnedRealizedStr,
      return_fraction: fmt(returnFrac, 8),
      max_drawdown_fraction: fmt(worstDd, 8),
      current_drawdown_fraction: fmt(pfCurrentDd, 8),
      concentration_fraction: fmt(concentrationFrac, 6),
      gross_exposure: hasGrossExposure ? fmt(grossExposureSum, 6) : null,
      exposure_cap: approvedBudgetStr,
      margin_initial: hasMarginInit ? fmt(marginInitSum, 6) : null,
      margin_maintenance: hasMarginMaint ? fmt(marginMaintSum, 6) : null,
      margin_utilization: pfMarginUtil != null ? fmt(pfMarginUtil, 6) : null,
      win_rate_pct: avgWinRate !== null ? fmt(avgWinRate, 2) : null,
      observed_score: pfScore ? { score: pfScore.score, band: pfScore.band } : null,
      approved_budget: approvedBudgetStr,
      allocated_total: allocatedTotal,
      recalling_capital: recallingStr,
      headroom: headroomStr,
      balance_total: balTotalStr,
      balance_free: balFreeStr,
      balance_locked: balLockedStr,
      cash_locked: balLockedStr,
      archived_residual_balance: archivedResidualStr,
      net_external_flows: netExternalStr,
      active_alphas_count: activeCount,
      archived_alphas_count: archivedCount,
      window_days: snaps.length >= 2
        ? Math.max(1, Math.min(windowDays, Math.ceil((snaps[snaps.length - 1]!.tsMs - snaps[0]!.tsMs) / DAY_MS)))
        : windowDays,
      source_kind: hasS7 ? "MIXED" : "CORE_OBSERVED",
      capital_flow: {
        currency: pf.base_currency || "USDT",
        initial_funds: initialStr,
        added_funds: addedStr,
        returned_capital: returnedStr,
        returned_principal: returnedPrincipalStr,
        returned_realized_pnl: returnedRealizedStr,
        net_external_flows: netExternalStr,
        nav: navStr,
        realized_pnl: realizedStr,
        unrealized_pnl: unrealizedStr,
        net_pnl: netPnlStr,
        active_realized_pnl: activeRealizedStr,
        archived_realized_pnl: archivedRealizedStr,
        lifetime_realized_pnl: lifetimeRealizedStr,
        budget: approvedBudgetStr,
        approved_budget: approvedBudgetStr,
        allocated_total: allocatedTotal,
        recalling_capital: recallingStr,
        headroom: headroomStr,
        balance_total: balTotalStr,
        balance_free: balFreeStr,
        cash_locked: balLockedStr,
        archived_residual_balance: archivedResidualStr,
        events,
        alphas: alphaNodes,
      },
      series: pfSeries,
    });
  }

  return {
    schema_version: "portal.execution.observed-portfolios.v1",
    environment,
    profile_id: profileId,
    window,
    as_of_ms: nowMs,
    source_authority: "EDGE_SNAPSHOT_VIA_CORE",
    portfolios,
  };
}
