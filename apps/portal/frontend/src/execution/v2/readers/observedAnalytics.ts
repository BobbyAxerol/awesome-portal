/**
 * Readers and window helper for Core Observed analytics (`/api/v1/execution/observed/*`),
 * used as fallback ONLY when S7 Manager Publication has not yet published a metric or series.
 */
import type { ExecWindow } from "../urlState";
import { CSRF_HEADER, csrfTokenFromCookie } from "../../../auth/authApi";

export type ObservedApiWindow = "7d" | "30d" | "90d" | "1y";

export function toObservedApiWindow(w: ExecWindow): ObservedApiWindow {
  switch (w) {
    case "7D": return "7d";
    case "30D": return "30d";
    case "90D": return "90d";
    case "ALL": return "1y";
  }
}

export interface ObservedOverviewSeriesPoint {
  readonly tsMs: number;
  readonly nav: string;
  readonly netPnl: string;
  readonly returnFraction: string;
  readonly drawdownFraction: string;
}

export interface ObservedOverviewSeriesPartition {
  readonly currency: string;
  readonly summary: {
    readonly nav: string | null;
    readonly netPnl: string | null;
    readonly returnFraction: string | null;
    readonly maxDrawdownFraction: string | null;
    readonly windowDays: number;
    readonly oldestTsMs: number | null;
    readonly newestTsMs: number | null;
    readonly accountsTotal: number;
    readonly accountsReported: number;
  };
  readonly points: readonly ObservedOverviewSeriesPoint[];
}

export interface ObservedOverviewSeries {
  readonly environment: string;
  readonly profileId: string;
  readonly window: ObservedApiWindow;
  readonly asOfMs: number;
  readonly partitions: readonly ObservedOverviewSeriesPartition[];
}

export interface ObservedCapitalFlowEvent {
  readonly tsMs: number;
  readonly kind: "INITIAL" | "ADDED" | "RETURNED";
  readonly amount: string;
  readonly alphaId: string | null;
  readonly alphaLabel: string | null;
  readonly accountId: string | null;
  readonly detail: string;
}

export interface ObservedCapitalFlowAlpha {
  readonly alphaId: string;
  readonly label: string;
  readonly deploymentId: string;
  readonly accountId: string;
  readonly venue: string | null;
  readonly allocation: string | null;
  readonly maxCapital?: string | null;
  readonly nav: string | null;
  readonly balance: string | null;
  readonly balanceFree?: string | null;
  readonly balanceLocked?: string | null;
  readonly netPnl: string | null;
  readonly realizedPnl?: string | null;
  readonly unrealizedPnl?: string | null;
  readonly actualFees?: string | null;
  readonly funding?: string | null;
  readonly initialFunds: string | null;
  readonly addedFunds?: string | null;
  readonly returnedCapital: string | null;
  readonly isArchived?: boolean;
  readonly inceptionTsMs?: number | null;
  readonly returnedTsMs?: number | null;
  readonly stale: boolean;
  readonly effectiveAtMs: number | null;
  readonly sourceKind: "S7_PUBLISHED" | "CORE_OBSERVED";
  readonly grossExposure?: string | null;
  readonly marginInitial?: string | null;
  readonly marginMaintenance?: string | null;
  readonly marginUtilization?: string | null;
  readonly currentDrawdownFraction?: string | null;
}

export interface ObservedPortfolioItem {
  readonly portfolioId: string;
  readonly name: string;
  readonly baseCurrency: string;
  readonly owner: string | null;
  readonly environments: readonly string[];
  readonly state: string;
  readonly nav: string | null;
  readonly netPnl: string | null;
  readonly realizedPnl?: string | null;
  readonly unrealizedPnl?: string | null;
  readonly activeRealizedPnl?: string | null;
  readonly archivedRealizedPnl?: string | null;
  readonly lifetimeRealizedPnl?: string | null;
  readonly returnedPrincipal?: string | null;
  readonly returnedRealizedPnl?: string | null;
  readonly returnFraction: string | null;
  readonly maxDrawdownFraction: string | null;
  readonly currentDrawdownFraction?: string | null;
  readonly concentrationFraction: string | null;
  readonly grossExposure?: string | null;
  readonly exposureCap?: string | null;
  readonly marginInitial?: string | null;
  readonly marginMaintenance?: string | null;
  readonly marginUtilization?: string | null;
  readonly winRatePct?: string | null;
  readonly observedScore: { readonly score: string; readonly band: string } | null;
  readonly approvedBudget?: string | null;
  readonly allocatedTotal: string | null;
  readonly recallingCapital?: string | null;
  readonly headroom?: string | null;
  readonly balanceTotal: string | null;
  readonly balanceFree: string | null;
  readonly balanceLocked: string | null;
  readonly cashLocked?: string | null;
  readonly archivedResidualBalance?: string | null;
  readonly netExternalFlows?: string | null;
  readonly activeAlphasCount?: number;
  readonly archivedAlphasCount?: number;
  readonly windowDays: number;
  readonly sourceKind: "S7_PUBLISHED" | "CORE_OBSERVED" | "MIXED";
  readonly capitalFlow: {
    readonly currency: string;
    readonly initialFunds: string | null;
    readonly addedFunds: string | null;
    readonly returnedCapital: string | null;
    readonly returnedPrincipal?: string | null;
    readonly returnedRealizedPnl?: string | null;
    readonly netExternalFlows?: string | null;
    readonly nav: string | null;
    readonly realizedPnl?: string | null;
    readonly unrealizedPnl?: string | null;
    readonly netPnl?: string | null;
    readonly activeRealizedPnl?: string | null;
    readonly archivedRealizedPnl?: string | null;
    readonly lifetimeRealizedPnl?: string | null;
    readonly budget: string | null;
    readonly approvedBudget?: string | null;
    readonly allocatedTotal: string | null;
    readonly recallingCapital?: string | null;
    readonly headroom?: string | null;
    readonly balanceTotal: string | null;
    readonly balanceFree?: string | null;
    readonly cashLocked?: string | null;
    readonly archivedResidualBalance?: string | null;
    readonly events?: readonly ObservedCapitalFlowEvent[];
    readonly alphas: readonly ObservedCapitalFlowAlpha[];
  };
  readonly series?: readonly ObservedOverviewSeriesPoint[];
}

export interface ObservedPortfolios {
  readonly environment: string;
  readonly profileId: string;
  readonly window: ObservedApiWindow;
  readonly asOfMs: number;
  readonly portfolios: readonly ObservedPortfolioItem[];
}

export interface ObservedPositionContribution {
  readonly instrumentId: string;
  readonly side: string | null;
  readonly quantity: string | null;
  readonly notional: string | null;
  readonly realizedPnl: string;
  readonly unrealizedPnl: string;
  readonly netPnl: string;
  readonly source: "POSITION_V2" | "CLOSED_TRADES";
}

export interface ObservedAlphaItem {
  readonly alphaId: string;
  readonly label: string;
  readonly portfolioId: string;
  readonly portfolioName: string | null;
  readonly deploymentId: string;
  readonly accountId: string;
  readonly venue: string | null;
  readonly currency: string;
  readonly lifecycle: string | null;
  readonly isArchived?: boolean;
  readonly health: string | null;
  readonly healthSource: "S7_PUBLISHED" | "CORE_OBSERVED";
  readonly allocation: string | null;
  readonly maxCapital?: string | null;
  readonly nav: string | null;
  readonly balance?: string | null;
  readonly balanceFree?: string | null;
  readonly balanceLocked?: string | null;
  readonly netPnl: string | null;
  readonly realizedPnl: string | null;
  readonly grossRealizedPnl?: string | null;
  readonly netRealizedPnl?: string | null;
  readonly unrealizedPnl: string | null;
  readonly actualFees: string | null;
  readonly funding: string | null;
  readonly exposure: string | null;
  readonly initialFunds: string | null;
  readonly addedFunds?: string | null;
  readonly returnedCapital: string | null;
  readonly maxDrawdownFraction: string | null;
  readonly returnFraction: string | null;
  readonly winRatePct: string | null;
  readonly closedTradesCount?: number;
  readonly equityEndValue: string | null;
  readonly windowDays: number;
  readonly activeDays?: number;
  readonly inceptionTsMs?: number | null;
  readonly lastSnapshotTsMs?: number | null;
  readonly fillsCount: number;
  readonly ordersCount: number;
  readonly avgFeeBps?: string | null;
  readonly makerSharePct?: string | null;
  readonly observedScore: {
    readonly score: string;
    readonly band: "STRONG" | "MODERATE" | "WATCH" | "WEAK";
    readonly components: {
      readonly returnComponent: string;
      readonly drawdownComponent: string;
      readonly winrateComponent: string;
      readonly sampleComponent: string;
    };
  } | null;
  readonly regimeFit: {
    readonly overallScore: string;
    readonly status: string;
    readonly volatility: { readonly label: string; readonly score: string; readonly detail: string };
    readonly trend: { readonly label: string; readonly score: string; readonly detail: string };
    readonly liquidity: { readonly label: string; readonly score: string; readonly detail: string };
    readonly outcomeByStage: {
      readonly stage: string;
      readonly netPnl: string | null;
      readonly returnFraction: string | null;
      readonly maxDrawdownFraction: string | null;
      readonly fillsCount: number;
      readonly winRatePct: string | null;
    };
  } | null;
  readonly researchEvidence: {
    readonly state: "LINKED" | "UNLINKED";
    readonly runId: string | null;
    readonly datasetId: string | null;
    readonly status: string | null;
    readonly note: string;
    readonly researchAlphaId?: string | null;
    readonly researchAlphaVersionId?: string | null;
    readonly releaseCandidateId?: string | null;
    readonly r1ApprovalId?: string | null;
    readonly r1Status?: string | null;
    readonly r2ApprovalId?: string | null;
    readonly r2Status?: string | null;
    readonly backtestMode?: string | null;
    readonly summaryKpis?: Readonly<Record<string, unknown>> | null;
  };
  readonly positionContributions?: readonly ObservedPositionContribution[];
  readonly spark: readonly number[];
  readonly metricSources: Readonly<Record<string, "S7_PUBLISHED" | "CORE_OBSERVED">>;
}

export interface ObservedAlphas {
  readonly environment: string;
  readonly profileId: string;
  readonly window: ObservedApiWindow;
  readonly asOfMs: number;
  readonly s7Sequence: number | null;
  readonly alphas: readonly ObservedAlphaItem[];
}

export interface ObservedAlphaDetail {
  readonly environment: string;
  readonly profileId: string;
  readonly window: ObservedApiWindow;
  readonly asOfMs: number;
  readonly s7Sequence: number | null;
  readonly alpha: ObservedAlphaItem | null;
  readonly series: readonly {
    readonly tsMs: number;
    readonly equity: string;
    readonly netPnl: string;
    readonly drawdownFraction: string;
  }[];
}

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function readAlpha(raw: unknown): ObservedAlphaItem | null {
  const o = rec(raw);
  if (!o) return null;
  const alphaId = str(o.alpha_id);
  const label = str(o.label);
  const portfolioId = str(o.portfolio_id);
  const deploymentId = str(o.deployment_id);
  const accountId = str(o.account_id);
  const currency = str(o.currency);
  if (!alphaId || !label || portfolioId === null || deploymentId === null || accountId === null || !currency) return null;

  const sc = rec(o.observed_score);
  const comps = rec(sc?.components);
  const rf = rec(o.regime_fit);
  const vol = rec(rf?.volatility);
  const tr = rec(rf?.trend);
  const liq = rec(rf?.liquidity);
  const out = rec(rf?.outcome_by_stage);
  const re = rec(o.research_evidence);
  const sparkRaw = Array.isArray(o.spark) ? o.spark.filter((n): n is number => typeof n === "number" && Number.isFinite(n)) : [];
  const srcRaw = rec(o.metric_sources) ?? {};
  const metricSources: Record<string, "S7_PUBLISHED" | "CORE_OBSERVED"> = {};
  for (const [k, v] of Object.entries(srcRaw)) {
    if (v === "S7_PUBLISHED" || v === "CORE_OBSERVED") metricSources[k] = v;
  }

  const positionContributions: ObservedPositionContribution[] = [];
  if (Array.isArray(o.position_contributions)) {
    for (const pRaw of o.position_contributions) {
      const p = rec(pRaw);
      const instrumentId = str(p?.instrument_id);
      const realized = str(p?.realized_pnl);
      const unrealized = str(p?.unrealized_pnl);
      const net = str(p?.net_pnl);
      if (!instrumentId || net === null) continue;
      positionContributions.push({
        instrumentId,
        side: str(p?.side),
        quantity: str(p?.quantity),
        notional: str(p?.notional),
        realizedPnl: realized ?? "0",
        unrealizedPnl: unrealized ?? "0",
        netPnl: net,
        source: p?.source === "CLOSED_TRADES" ? "CLOSED_TRADES" : "POSITION_V2",
      });
    }
  }

  return {
    alphaId,
    label,
    portfolioId,
    portfolioName: str(o.portfolio_name),
    deploymentId,
    accountId,
    venue: str(o.venue),
    currency,
    lifecycle: str(o.lifecycle),
    isArchived: o.is_archived === true,
    health: str(o.health),
    healthSource: o.health_source === "S7_PUBLISHED" ? "S7_PUBLISHED" : "CORE_OBSERVED",
    allocation: str(o.allocation),
    maxCapital: str(o.max_capital),
    nav: str(o.nav),
    balance: str(o.balance),
    balanceFree: str(o.balance_free),
    balanceLocked: str(o.balance_locked),
    netPnl: str(o.net_pnl),
    realizedPnl: str(o.realized_pnl),
    grossRealizedPnl: str(o.gross_realized_pnl),
    netRealizedPnl: str(o.net_realized_pnl),
    unrealizedPnl: str(o.unrealized_pnl),
    actualFees: str(o.actual_fees),
    funding: str(o.funding),
    exposure: str(o.exposure),
    initialFunds: str(o.initial_funds),
    addedFunds: str(o.added_funds),
    returnedCapital: str(o.returned_capital),
    maxDrawdownFraction: str(o.max_drawdown_fraction),
    returnFraction: str(o.return_fraction),
    winRatePct: str(o.win_rate_pct),
    closedTradesCount: num(o.closed_trades_count) ?? 0,
    equityEndValue: str(o.equity_end_value),
    windowDays: num(o.window_days) ?? 30,
    activeDays: num(o.active_days) ?? 0,
    inceptionTsMs: num(o.inception_ts_ms),
    lastSnapshotTsMs: num(o.last_snapshot_ts_ms),
    fillsCount: num(o.fills_count) ?? 0,
    ordersCount: num(o.orders_count) ?? 0,
    avgFeeBps: str(o.avg_fee_bps),
    makerSharePct: str(o.maker_share_pct),
    observedScore: sc && str(sc.score) && str(sc.band) ? {
      score: str(sc.score)!,
      band: (str(sc.band) as "STRONG" | "MODERATE" | "WATCH" | "WEAK"),
      components: {
        returnComponent: str(comps?.return_component) ?? "0",
        drawdownComponent: str(comps?.drawdown_component) ?? "0",
        winrateComponent: str(comps?.winrate_component) ?? "0",
        sampleComponent: str(comps?.sample_component) ?? "0",
      },
    } : null,
    regimeFit: rf && vol && tr && liq && out && str(rf.overall_score) ? {
      overallScore: str(rf.overall_score)!,
      status: str(rf.status) ?? "EVALUATED_OBSERVED",
      volatility: { label: str(vol.label) ?? "", score: str(vol.score) ?? "0", detail: str(vol.detail) ?? "" },
      trend: { label: str(tr.label) ?? "", score: str(tr.score) ?? "0", detail: str(tr.detail) ?? "" },
      liquidity: { label: str(liq.label) ?? "", score: str(liq.score) ?? "0", detail: str(liq.detail) ?? "" },
      outcomeByStage: {
        stage: str(out.stage) ?? "PAPER",
        netPnl: str(out.net_pnl),
        returnFraction: str(out.return_fraction),
        maxDrawdownFraction: str(out.max_drawdown_fraction),
        fillsCount: num(out.fills_count) ?? 0,
        winRatePct: str(out.win_rate_pct),
      },
    } : null,
    researchEvidence: re ? {
      state: re.state === "LINKED" ? "LINKED" : "UNLINKED",
      runId: str(re.run_id),
      datasetId: str(re.dataset_id),
      status: str(re.status),
      note: str(re.note) ?? "",
      researchAlphaId: str(re.research_alpha_id),
      researchAlphaVersionId: str(re.research_alpha_version_id),
      releaseCandidateId: str(re.release_candidate_id),
      r1ApprovalId: str(re.r1_approval_id),
      r1Status: str(re.r1_status),
      r2ApprovalId: str(re.r2_approval_id),
      r2Status: str(re.r2_status),
      backtestMode: str(re.backtest_mode),
      summaryKpis: rec(re.summary_kpis),
    } : { state: "UNLINKED", runId: null, datasetId: null, status: null, note: "" },
    positionContributions,
    spark: sparkRaw,
    metricSources,
  };
}

export function readObservedOverviewSeries(raw: unknown): ObservedOverviewSeries | null {
  const o = rec(raw);
  if (!o || o.schema_version !== "portal.execution.observed-overview-series.v1") return null;
  const environment = str(o.environment);
  const profileId = str(o.profile_id);
  const window = str(o.window) as ObservedApiWindow | null;
  const asOfMs = num(o.as_of_ms);
  if (!environment || !profileId || !window || asOfMs === null || !Array.isArray(o.partitions)) return null;

  const partitions: ObservedOverviewSeriesPartition[] = [];
  for (const pRaw of o.partitions) {
    const p = rec(pRaw);
    const s = rec(p?.summary);
    const ccy = str(p?.currency);
    if (!p || !s || !ccy || !Array.isArray(p.points)) continue;
    const points: ObservedOverviewSeriesPoint[] = [];
    for (const ptRaw of p.points) {
      const pt = rec(ptRaw);
      const tsMs = num(pt?.ts_ms);
      const nav = str(pt?.nav);
      const netPnl = str(pt?.net_pnl);
      const ret = str(pt?.return_fraction);
      const dd = str(pt?.drawdown_fraction);
      if (tsMs === null || nav === null || netPnl === null || ret === null || dd === null) continue;
      points.push({ tsMs, nav, netPnl, returnFraction: ret, drawdownFraction: dd });
    }
    partitions.push({
      currency: ccy,
      summary: {
        nav: str(s.nav),
        netPnl: str(s.net_pnl),
        returnFraction: str(s.return_fraction),
        maxDrawdownFraction: str(s.max_drawdown_fraction),
        windowDays: num(s.window_days) ?? 30,
        oldestTsMs: num(s.oldest_ts_ms),
        newestTsMs: num(s.newest_ts_ms),
        accountsTotal: num(s.accounts_total) ?? 0,
        accountsReported: num(s.accounts_reported) ?? 0,
      },
      points,
    });
  }
  return { environment, profileId, window, asOfMs, partitions };
}

export function readObservedPortfolios(raw: unknown): ObservedPortfolios | null {
  const o = rec(raw);
  if (!o || o.schema_version !== "portal.execution.observed-portfolios.v1") return null;
  const environment = str(o.environment);
  const profileId = str(o.profile_id);
  const window = str(o.window) as ObservedApiWindow | null;
  const asOfMs = num(o.as_of_ms);
  if (!environment || !profileId || !window || asOfMs === null || !Array.isArray(o.portfolios)) return null;

  const portfolios: ObservedPortfolioItem[] = [];
  for (const itemRaw of o.portfolios) {
    const p = rec(itemRaw);
    const cf = rec(p?.capital_flow);
    if (!p || !cf) continue;
    const portfolioId = str(p.portfolio_id);
    const name = str(p.name);
    const baseCurrency = str(p.base_currency);
    if (!portfolioId || !name || !baseCurrency) continue;
    const sc = rec(p.observed_score);
    const alphas: ObservedCapitalFlowAlpha[] = [];
    if (Array.isArray(cf.alphas)) {
      for (const aRaw of cf.alphas) {
        const a = rec(aRaw);
        if (!a) continue;
        const alphaId = str(a.alpha_id);
        const label = str(a.label);
        if (!alphaId || !label) continue;
        alphas.push({
          alphaId,
          label,
          deploymentId: str(a.deployment_id) ?? "",
          accountId: str(a.account_id) ?? "",
          venue: str(a.venue),
          allocation: str(a.allocation),
          maxCapital: str(a.max_capital),
          nav: str(a.nav),
          balance: str(a.balance),
          balanceFree: str(a.balance_free),
          balanceLocked: str(a.balance_locked),
          netPnl: str(a.net_pnl),
          realizedPnl: str(a.realized_pnl),
          unrealizedPnl: str(a.unrealized_pnl),
          actualFees: str(a.actual_fees),
          funding: str(a.funding),
          initialFunds: str(a.initial_funds),
          addedFunds: str(a.added_funds),
          returnedCapital: str(a.returned_capital),
          isArchived: a.is_archived === true,
          inceptionTsMs: num(a.inception_ts_ms),
          returnedTsMs: num(a.returned_ts_ms),
          stale: a.stale === true,
          effectiveAtMs: num(a.effective_at_ms),
          sourceKind: a.source_kind === "S7_PUBLISHED" ? "S7_PUBLISHED" : "CORE_OBSERVED",
          grossExposure: str(a.gross_exposure),
          marginInitial: str(a.margin_initial),
          marginMaintenance: str(a.margin_maintenance),
          marginUtilization: str(a.margin_utilization),
          currentDrawdownFraction: str(a.current_drawdown_fraction),
        });
      }
    }
    const events: ObservedCapitalFlowEvent[] = [];
    if (Array.isArray(cf.events)) {
      for (const eRaw of cf.events) {
        const e = rec(eRaw);
        const tsMs = num(e?.ts_ms);
        const kind = str(e?.kind);
        const amount = str(e?.amount);
        if (tsMs === null || amount === null || (kind !== "INITIAL" && kind !== "ADDED" && kind !== "RETURNED")) continue;
        events.push({
          tsMs,
          kind,
          amount,
          alphaId: str(e?.alpha_id),
          alphaLabel: str(e?.alpha_label),
          accountId: str(e?.account_id),
          detail: str(e?.detail) ?? "",
        });
      }
    }
    const series: ObservedOverviewSeriesPoint[] = [];
    if (Array.isArray(p.series)) {
      for (const ptRaw of p.series) {
        const pt = rec(ptRaw);
        const tsMs = num(pt?.ts_ms);
        const nav = str(pt?.nav);
        const netPnl = str(pt?.net_pnl);
        const ret = str(pt?.return_fraction);
        const dd = str(pt?.drawdown_fraction);
        if (tsMs === null || nav === null || netPnl === null || ret === null || dd === null) continue;
        series.push({ tsMs, nav, netPnl, returnFraction: ret, drawdownFraction: dd });
      }
    }
    portfolios.push({
      portfolioId,
      name,
      baseCurrency,
      owner: str(p.owner),
      environments: Array.isArray(p.environments) ? p.environments.filter((e): e is string => typeof e === "string") : [],
      state: str(p.state) ?? "ACTIVE",
      nav: str(p.nav),
      netPnl: str(p.net_pnl),
      realizedPnl: str(p.realized_pnl),
      unrealizedPnl: str(p.unrealized_pnl),
      activeRealizedPnl: str(p.active_realized_pnl),
      archivedRealizedPnl: str(p.archived_realized_pnl),
      lifetimeRealizedPnl: str(p.lifetime_realized_pnl),
      returnedPrincipal: str(p.returned_principal),
      returnedRealizedPnl: str(p.returned_realized_pnl),
      returnFraction: str(p.return_fraction),
      maxDrawdownFraction: str(p.max_drawdown_fraction),
      currentDrawdownFraction: str(p.current_drawdown_fraction),
      concentrationFraction: str(p.concentration_fraction),
      grossExposure: str(p.gross_exposure),
      exposureCap: str(p.exposure_cap),
      marginInitial: str(p.margin_initial),
      marginMaintenance: str(p.margin_maintenance),
      marginUtilization: str(p.margin_utilization),
      winRatePct: str(p.win_rate_pct),
      observedScore: sc && str(sc.score) && str(sc.band) ? { score: str(sc.score)!, band: str(sc.band)! } : null,
      approvedBudget: str(p.approved_budget),
      allocatedTotal: str(p.allocated_total),
      recallingCapital: str(p.recalling_capital),
      headroom: str(p.headroom),
      balanceTotal: str(p.balance_total),
      balanceFree: str(p.balance_free),
      balanceLocked: str(p.balance_locked),
      cashLocked: str(p.cash_locked),
      archivedResidualBalance: str(p.archived_residual_balance),
      netExternalFlows: str(p.net_external_flows),
      activeAlphasCount: num(p.active_alphas_count) ?? undefined,
      archivedAlphasCount: num(p.archived_alphas_count) ?? undefined,
      windowDays: num(p.window_days) ?? 30,
      sourceKind: p.source_kind === "S7_PUBLISHED" || p.source_kind === "MIXED" ? p.source_kind : "CORE_OBSERVED",
      capitalFlow: {
        currency: str(cf.currency) ?? baseCurrency,
        initialFunds: str(cf.initial_funds),
        addedFunds: str(cf.added_funds),
        returnedCapital: str(cf.returned_capital),
        returnedPrincipal: str(cf.returned_principal),
        returnedRealizedPnl: str(cf.returned_realized_pnl),
        netExternalFlows: str(cf.net_external_flows),
        nav: str(cf.nav),
        realizedPnl: str(cf.realized_pnl),
        unrealizedPnl: str(cf.unrealized_pnl),
        netPnl: str(cf.net_pnl),
        activeRealizedPnl: str(cf.active_realized_pnl),
        archivedRealizedPnl: str(cf.archived_realized_pnl),
        lifetimeRealizedPnl: str(cf.lifetime_realized_pnl),
        budget: str(cf.budget),
        approvedBudget: str(cf.approved_budget),
        allocatedTotal: str(cf.allocated_total),
        recallingCapital: str(cf.recalling_capital),
        headroom: str(cf.headroom),
        balanceTotal: str(cf.balance_total),
        balanceFree: str(cf.balance_free),
        cashLocked: str(cf.cash_locked),
        archivedResidualBalance: str(cf.archived_residual_balance),
        events,
        alphas,
      },
      series,
    });
  }
  return { environment, profileId, window, asOfMs, portfolios };
}

export function readObservedAlphas(raw: unknown): ObservedAlphas | null {
  const o = rec(raw);
  if (!o || o.schema_version !== "portal.execution.observed-alphas.v1") return null;
  const environment = str(o.environment);
  const profileId = str(o.profile_id);
  const window = str(o.window) as ObservedApiWindow | null;
  const asOfMs = num(o.as_of_ms);
  if (!environment || !profileId || !window || asOfMs === null || !Array.isArray(o.alphas)) return null;
  const alphas = o.alphas.map(readAlpha).filter((x): x is ObservedAlphaItem => x !== null);
  return { environment, profileId, window, asOfMs, s7Sequence: num(o.s7_sequence), alphas };
}

export function readObservedAlphaDetail(raw: unknown): ObservedAlphaDetail | null {
  const o = rec(raw);
  if (!o || o.schema_version !== "portal.execution.observed-alpha-detail.v1") return null;
  const environment = str(o.environment);
  const profileId = str(o.profile_id);
  const window = str(o.window) as ObservedApiWindow | null;
  const asOfMs = num(o.as_of_ms);
  if (!environment || !profileId || !window || asOfMs === null) return null;
  const alpha = o.alpha === null ? null : readAlpha(o.alpha);
  const series: Array<{ tsMs: number; equity: string; netPnl: string; drawdownFraction: string }> = [];
  if (Array.isArray(o.series)) {
    for (const ptRaw of o.series) {
      const pt = rec(ptRaw);
      const tsMs = num(pt?.ts_ms);
      const equity = str(pt?.equity);
      const netPnl = str(pt?.net_pnl);
      const drawdownFraction = str(pt?.drawdown_fraction);
      if (tsMs === null || equity === null || netPnl === null || drawdownFraction === null) continue;
      series.push({ tsMs, equity, netPnl, drawdownFraction });
    }
  }
  return { environment, profileId, window, asOfMs, s7Sequence: num(o.s7_sequence), alpha, series };
}

/* ── Deep Analytics (QuantBT 1.3.0 RI / APF / Mode 5) ─────────────────────── */

export type MarketTrendState = "downtrend" | "range" | "uptrend";
export type MarketVolState = "low_vol" | "mid_vol" | "high_vol";
export type MarketEfficiencyClass = "EFFICIENT" | "MIXED_EFFICIENCY" | "CHOP_LIKE";
export type DeepSupportState = "AVAILABLE" | "LOW_SUPPORT" | "NO_DATA";

export interface DeepMarketState {
  readonly benchmark: string;
  readonly trend: MarketTrendState;
  readonly vol: MarketVolState;
  readonly trendLabel: string;
  readonly volLabel: string;
  readonly signedEr: number;
  readonly absEr?: number;
  readonly efficiencyClass?: MarketEfficiencyClass;
  readonly realizedVolAnnPct: number;
  readonly volPriorRank?: number | null;
  readonly btcPrice: number;
  readonly btcChange24hPct: number;
  readonly asOfMs: number;
  readonly regimeRule?: string;
}

export interface AlphaRegimeHeatmapCell {
  readonly key: string;
  readonly trend: MarketTrendState;
  readonly vol: MarketVolState;
  readonly trendLabel: string;
  readonly volLabel: string;
  readonly periods: number;
  readonly sharePct: number;
  readonly netPnl: number;
  readonly meanReturnBps: number | null;
  readonly cumReturnPct: number | null;
  readonly winRatePct: number | null;
  readonly sharpe: number | null;
  readonly maxDrawdownPct: number | null;
  readonly cvar95Bps: number | null;
  readonly support: DeepSupportState;
  readonly isCurrentMarket: boolean;
}

export interface AlphaRegimeDeep {
  readonly benchmark: string;
  readonly alignedHours: number;
  readonly currentMarketState: DeepMarketState | null;
  readonly currentFitVerdict: {
    readonly state: "FAVORABLE" | "UNFAVORABLE" | "NEUTRAL" | "LOW_SUPPORT";
    readonly headline: string;
    readonly currentCellPeriods: number;
    readonly currentCellCumReturnPct: number | null;
  } | null;
  readonly heatmapCells: readonly AlphaRegimeHeatmapCell[];
  readonly regimeTimeline: readonly {
    readonly tsMs: number;
    readonly equity: number;
    readonly cumReturnPct: number;
    readonly drawdownPct: number;
    readonly trend: MarketTrendState;
    readonly vol: MarketVolState;
    readonly btcCumReturnPct: number | null;
    readonly btcOpen?: number;
    readonly btcHigh?: number;
    readonly btcLow?: number;
    readonly btcClose?: number;
    readonly btcVolume?: number;
    readonly signedEr?: number;
    readonly absEr?: number;
    readonly efficiencyClass?: MarketEfficiencyClass;
    readonly realizedVolAnnPct?: number;
    readonly volPriorRank?: number | null;
  }[];
  readonly regimeBands: readonly {
    readonly startTsMs: number;
    readonly endTsMs: number;
    readonly trend: MarketTrendState;
    readonly vol: MarketVolState;
  }[];
  readonly conditionalByRegime: readonly {
    readonly key: string;
    readonly label: string;
    readonly group: "trend" | "vol";
    readonly periods: number;
    readonly sharePct: number;
    readonly meanReturnBps: number | null;
    readonly cumReturnPct: number | null;
    readonly winRatePct: number | null;
    readonly sharpe: number | null;
    readonly cvar95Bps: number | null;
    readonly maxDrawdownPct: number | null;
    readonly support: DeepSupportState;
  }[];
  readonly transitions: readonly {
    readonly key: string;
    readonly label: string;
    readonly count: number;
    readonly avgReturnBps: number | null;
    readonly hitRatePct: number | null;
    readonly bestBps: number | null;
    readonly worstBps: number | null;
  }[];
  readonly recoveryByRegime: readonly {
    readonly key: string;
    readonly label: string;
    readonly episodes: number;
    readonly avgRecoveryHours: number | null;
    readonly maxDepthPct: number | null;
  }[];
}

export interface DeepTradePoint {
  readonly instrumentId: string;
  readonly okxInstId: string | null;
  readonly direction: "LONG" | "SHORT";
  readonly entryTsMs: number;
  readonly exitTsMs: number;
  readonly holdingHours: number;
  readonly entryPrice: number;
  readonly exitPrice: number;
  readonly quantity: number;
  readonly grossPnl: number;
  readonly fee: number;
  readonly netPnl: number;
  readonly returnPct: number;
  readonly maePct: number | null;
  readonly mfePct: number | null;
  readonly edgeRatio: number | null;
  readonly isOpen?: boolean;
}

export interface DeepBenchmarkStats {
  readonly alignedHours: number;
  readonly pearsonR: number | null;
  readonly spearmanRho: number | null;
  readonly beta: number | null;
  readonly alphaAnnPct: number | null;
  readonly downsideTailCorr: number | null;
  readonly upCapturePct: number | null;
  readonly downCapturePct: number | null;
}

export interface DeepDrawdownEpisode {
  readonly rank: number;
  readonly peakTsMs: number;
  readonly troughTsMs: number;
  readonly recoveryTsMs: number | null;
  readonly recovered: boolean;
  readonly depthPct: number;
  readonly timeToTroughHours: number;
  readonly recoveryHours: number | null;
  readonly durationHours: number;
}

export interface ObservedAlphaDeep {
  readonly environment: string;
  readonly profileId: string;
  readonly window: ObservedApiWindow;
  readonly asOfMs: number;
  readonly benchmark: string;
  readonly secondaryBenchmark: string;
  readonly alphaId: string;
  readonly label: string;
  readonly currency: string;
  readonly sampleSummary: {
    readonly snapshots: number;
    readonly fills: number;
    readonly alignedHours: number;
  };
  readonly regimeDeep: AlphaRegimeDeep;
  readonly deepAnalysis: {
    readonly trades: {
      readonly availability: "AVAILABLE" | "INSUFFICIENT_DATA";
      readonly closedTrades: number;
      readonly openTrades?: number;
      readonly totalFills: number;
      readonly makerSharePct: number | null;
      readonly winRatePct: number | null;
      readonly profitFactor: number | null;
      readonly payoffRatio: number | null;
      readonly expectancyUsd: number | null;
      readonly edgeRatioMean: number | null;
      readonly medianHoldingHours: number | null;
      readonly maxWinStreak: number;
      readonly maxLossStreak: number;
      readonly top3ProfitSharePct: number | null;
      readonly eRatioByHorizon: readonly {
        readonly horizonHours: number;
        readonly label: string;
        readonly avgMfePct: number | null;
        readonly avgMaeAbsPct: number | null;
        readonly edgeRatio: number | null;
        readonly sampleCount: number;
      }[];
      readonly scatterPoints: readonly DeepTradePoint[];
    };
    readonly benchmarks: {
      readonly btc: DeepBenchmarkStats;
      readonly eth: DeepBenchmarkStats;
      readonly rollingWindowHours: number;
      readonly rollingSeries: readonly {
        readonly tsMs: number;
        readonly corrBtc: number | null;
        readonly corrEth: number | null;
        readonly betaBtc: number | null;
        readonly betaEth: number | null;
      }[];
    };
    readonly underwater: {
      readonly series: readonly { readonly tsMs: number; readonly drawdownPct: number }[];
      readonly episodes: readonly DeepDrawdownEpisode[];
    };
    readonly distribution: {
      readonly periods: number;
      readonly meanBps: number | null;
      readonly medianBps: number | null;
      readonly stdevBps: number | null;
      readonly skewness: number | null;
      readonly excessKurtosis: number | null;
      readonly var95Bps: number | null;
      readonly cvar95Bps: number | null;
      readonly tailRatio: number | null;
      readonly annualizedSharpe: number | null;
      readonly sortino: number | null;
      readonly psr: number | null;
      readonly histogram: readonly {
        readonly binStartBps: number;
        readonly binEndBps: number;
        readonly count: number;
        readonly isTailLoss: boolean;
      }[];
    };
    readonly costsAndAttribution: {
      readonly availability: "AVAILABLE" | "INSUFFICIENT_DATA";
      readonly grossPnl: number | null;
      readonly feeTotal: number | null;
      readonly fundingPnl: number | null;
      readonly netPnl: number | null;
      readonly realizedPnl: number | null;
      readonly unrealizedPnl: number | null;
      readonly feeDragPct: number | null;
    };
  };
}

export interface ObservedPortfolioDeep {
  readonly environment: string;
  readonly profileId: string;
  readonly window: ObservedApiWindow;
  readonly asOfMs: number;
  readonly benchmark: string;
  readonly secondaryBenchmark: string;
  readonly portfolioId: string;
  readonly label: string;
  readonly currency: string;
  readonly marketState: DeepMarketState | null;
  readonly kpis: {
    readonly memberCount: number;
    readonly activeMemberCount: number;
    readonly diversificationRatio: number | null;
    readonly effectiveN: number | null;
    readonly riskEffectiveN: number | null;
    readonly avgPairwiseSpearman: number | null;
    readonly avgPairwisePearson: number | null;
    readonly portfolioCvar95Pct: number | null;
    readonly portfolioVar95Pct: number | null;
    readonly portfolioBetaBtc: number | null;
    readonly portfolioCorrBtc: number | null;
    readonly portfolioCorrEth: number | null;
    readonly activeCapitalUtilizationPct: number | null;
    readonly totalAllocated: number;
    readonly totalNetPnl: number | null;
    readonly returnOnAllocatedPct: number | null;
  };
  readonly correlationMatrix: {
    readonly rows: readonly { readonly alphaId: string; readonly label: string }[];
    readonly cols: readonly { readonly key: string; readonly label: string; readonly kind: "alpha" | "benchmark" }[];
    readonly pearson: readonly (readonly (number | null)[])[];
    readonly spearman: readonly (readonly (number | null)[])[];
    readonly downsideTail: readonly (readonly (number | null)[])[];
    readonly overlapCounts: readonly (readonly number[])[];
    readonly highCorrPairs: readonly { readonly aLabel: string; readonly bLabel: string; readonly value: number }[];
  };
  readonly allocationsVsRisk: readonly {
    readonly alphaId: string;
    readonly label: string;
    readonly capitalWeightPct: number;
    readonly riskContributionPct: number | null;
    readonly pnlContributionUsd: number | null;
    readonly pnlSharePct: number | null;
    readonly standaloneVolAnnPct: number | null;
    readonly standaloneSharpe: number | null;
    readonly standaloneMaxDdPct: number | null;
  }[];
  readonly leaveOneOut: readonly {
    readonly alphaId: string;
    readonly label: string;
    readonly deltaSharpe: number | null;
    readonly deltaReturnPct: number | null;
    readonly ddImprovementPct: number | null;
    readonly deltaVolAnnPct: number | null;
    readonly verdict: "DIVERSIFIER" | "ACCENTUATES" | "DRAG" | "NEUTRAL" | "INSUFFICIENT_DATA";
  }[];
  readonly rollingSeries: readonly {
    readonly tsMs: number;
    readonly diversificationRatio: number | null;
    readonly avgPairwiseCorr: number | null;
    readonly corrBtc: number | null;
    readonly corrEth: number | null;
  }[];
  readonly underwater: readonly { readonly tsMs: number; readonly drawdownPct: number }[];
  readonly drawdownEpisodes: readonly DeepDrawdownEpisode[];
  readonly coOccurrence: readonly {
    readonly rank: number;
    readonly troughTsMs: number;
    readonly portfolioDdPct: number;
    readonly members: readonly { readonly alphaId: string; readonly label: string; readonly concurrentDdPct: number | null }[];
  }[];
  readonly capitalEfficiency: readonly {
    readonly alphaId: string;
    readonly label: string;
    readonly allocated: number;
    readonly activeDeployed: number;
    readonly grossNotional: number;
    readonly idleCash: number;
    readonly utilizationPct: number | null;
    readonly netPnl: number | null;
    readonly returnOnAllocatedPct: number | null;
    readonly feeDragPct: number | null;
  }[];
  readonly regimeComplementarity: {
    readonly columns: readonly { readonly key: string; readonly label: string }[];
    readonly rows: readonly {
      readonly id: string;
      readonly label: string;
      readonly isPortfolio: boolean;
      readonly cells: readonly {
        readonly key: string;
        readonly cumReturnPct: number | null;
        readonly sharpe: number | null;
        readonly periods: number;
      }[];
    }[];
  };
}

export function readObservedAlphaDeep(raw: unknown): ObservedAlphaDeep | null {
  const o = rec(raw);
  if (!o || o.schema_version !== "portal.execution.observed-alpha-deep.v1") return null;
  const environment = str(o.environment);
  const profileId = str(o.profile_id);
  const window = str(o.window) as ObservedApiWindow | null;
  const asOfMs = num(o.as_of_ms);
  const alphaId = str(o.alpha_id);
  const label = str(o.label);
  const rd = rec(o.regime_deep);
  const da = rec(o.deep_analysis);
  const ss = rec(o.sample_summary);
  if (!environment || !profileId || !window || asOfMs === null || !alphaId || !label || !rd || !da || !ss) return null;
  return {
    environment,
    profileId,
    window,
    asOfMs,
    benchmark: str(o.benchmark) ?? "BTC-USDT-SWAP",
    secondaryBenchmark: str(o.secondary_benchmark) ?? "ETH-USDT-SWAP",
    alphaId,
    label,
    currency: str(o.currency) ?? "USDT",
    sampleSummary: {
      snapshots: num(ss.snapshots) ?? 0,
      fills: num(ss.fills) ?? 0,
      alignedHours: num(ss.aligned_hours) ?? 0,
    },
    regimeDeep: rd as unknown as AlphaRegimeDeep,
    deepAnalysis: da as unknown as ObservedAlphaDeep["deepAnalysis"],
  };
}

export function readObservedPortfolioDeep(raw: unknown): ObservedPortfolioDeep | null {
  const o = rec(raw);
  if (!o || o.schema_version !== "portal.execution.observed-portfolio-deep.v1") return null;
  const environment = str(o.environment);
  const profileId = str(o.profile_id);
  const window = str(o.window) as ObservedApiWindow | null;
  const asOfMs = num(o.as_of_ms);
  const portfolioId = str(o.portfolio_id);
  const label = str(o.label);
  const kpis = rec(o.kpis);
  const cm = rec(o.correlationMatrix);
  if (!environment || !profileId || !window || asOfMs === null || !portfolioId || !label || !kpis || !cm) return null;
  return {
    environment,
    profileId,
    window,
    asOfMs,
    benchmark: str(o.benchmark) ?? "BTC-USDT-SWAP",
    secondaryBenchmark: str(o.secondary_benchmark) ?? "ETH-USDT-SWAP",
    portfolioId,
    label,
    currency: str(o.currency) ?? "USDT",
    marketState: rec(o.market_state) as DeepMarketState | null,
    kpis: kpis as ObservedPortfolioDeep["kpis"],
    correlationMatrix: cm as ObservedPortfolioDeep["correlationMatrix"],
    allocationsVsRisk: Array.isArray(o.allocationsVsRisk) ? (o.allocationsVsRisk as ObservedPortfolioDeep["allocationsVsRisk"]) : [],
    leaveOneOut: Array.isArray(o.leaveOneOut) ? (o.leaveOneOut as ObservedPortfolioDeep["leaveOneOut"]) : [],
    rollingSeries: Array.isArray(o.rollingSeries) ? (o.rollingSeries as ObservedPortfolioDeep["rollingSeries"]) : [],
    underwater: Array.isArray(o.underwater) ? (o.underwater as ObservedPortfolioDeep["underwater"]) : [],
    drawdownEpisodes: Array.isArray(o.drawdownEpisodes) ? (o.drawdownEpisodes as ObservedPortfolioDeep["drawdownEpisodes"]) : [],
    coOccurrence: Array.isArray(o.coOccurrence) ? (o.coOccurrence as ObservedPortfolioDeep["coOccurrence"]) : [],
    capitalEfficiency: Array.isArray(o.capitalEfficiency) ? (o.capitalEfficiency as ObservedPortfolioDeep["capitalEfficiency"]) : [],
    regimeComplementarity: rec(o.regimeComplementarity) as ObservedPortfolioDeep["regimeComplementarity"],
  };
}

export interface ObservedArchivedDeployment {
  readonly deployment_id: string;
  readonly stage: string;
  readonly environment: "paper" | "sandbox" | "live";
  readonly venue: string | null;
  readonly account_id: string | null;
  readonly portfolio_id: string | null;
  readonly portfolio_name: string | null;
  readonly currency: string;
  readonly net_pnl: string | null;
  readonly realized_pnl: string | null;
  readonly unrealized_pnl: string | null;
  readonly balance_total: string | null;
  readonly allocation: string | null;
  readonly state: "ARCHIVED";
  readonly updated_at: string | null;
}

export interface ObservedArchivedAlpha {
  readonly alpha_id: string;
  readonly alpha_label: string;
  readonly label: string;
  readonly version: string;
  readonly owner: string | null;
  readonly stage: string;
  readonly health: string;
  readonly archived_at: string | null;
  readonly active_deployment_count: number;
  readonly deployments: readonly ObservedArchivedDeployment[];
}

export interface ObservedArchivedAlphasResponse {
  readonly schema_version: "portal.execution.observed-archived-alphas.v1";
  readonly as_of_ms: number;
  readonly count: number;
  readonly items: readonly ObservedArchivedAlpha[];
}

export function readObservedArchivedAlphas(raw: unknown): ObservedArchivedAlphasResponse | null {
  const o = rec(raw);
  if (!o || o.schema_version !== "portal.execution.observed-archived-alphas.v1" || !Array.isArray(o.items)) return null;
  const asOfMs = num(o.as_of_ms) ?? Date.now();
  const items: ObservedArchivedAlpha[] = [];
  for (const rowRaw of o.items) {
    const r = rec(rowRaw);
    if (!r) continue;
    const alpha_id = str(r.alpha_id);
    if (!alpha_id) continue;
    const rawDeps = Array.isArray(r.deployments) ? r.deployments : [];
    const deployments: ObservedArchivedDeployment[] = [];
    for (const dRaw of rawDeps) {
      const d = rec(dRaw);
      if (!d) continue;
      const env = str(d.environment);
      if (env !== "paper" && env !== "sandbox" && env !== "live") continue;
      deployments.push({
        deployment_id: str(d.deployment_id) ?? "",
        stage: str(d.stage) ?? "PAPER",
        environment: env,
        venue: str(d.venue),
        account_id: str(d.account_id),
        portfolio_id: str(d.portfolio_id),
        portfolio_name: str(d.portfolio_name),
        currency: str(d.currency) ?? "USDT",
        net_pnl: str(d.net_pnl),
        realized_pnl: str(d.realized_pnl),
        unrealized_pnl: str(d.unrealized_pnl),
        balance_total: str(d.balance_total),
        allocation: str(d.allocation),
        state: "ARCHIVED",
        updated_at: str(d.updated_at),
      });
    }
    items.push({
      alpha_id,
      alpha_label: str(r.alpha_label) ?? alpha_id,
      label: str(r.label) ?? alpha_id,
      version: str(r.version) ?? "UNVERSIONED",
      owner: str(r.owner),
      stage: str(r.stage) ?? "PAPER",
      health: str(r.health) ?? "ATTENTION",
      archived_at: str(r.archived_at),
      active_deployment_count: num(r.active_deployment_count) ?? 0,
      deployments,
    });
  }
  return {
    schema_version: "portal.execution.observed-archived-alphas.v1",
    as_of_ms: asOfMs,
    count: num(o.count) ?? items.length,
    items,
  };
}

export interface SaveAlphaResearchLinkInput {
  environment?: "paper" | "sandbox" | "live";
  research_alpha_id?: string | null;
  research_alpha_version_id?: string | null;
  run_id?: string | null;
  release_candidate_id?: string | null;
  r1_approval_id?: string | null;
  r2_approval_id?: string | null;
  dataset_id?: string | null;
  backtest_mode?: string | null;
  summary_kpis?: Readonly<Record<string, string | number | boolean | null>> | null;
  note?: string | null;
}

export async function saveAlphaResearchLink(
  alphaId: string,
  payload: SaveAlphaResearchLinkInput,
): Promise<{
  state: "LINKED" | "UNLINKED";
  link: Record<string, unknown> | null;
}> {
  const csrf = csrfTokenFromCookie();
  const response = await fetch(`/api/v1/execution/observed/alphas/${encodeURIComponent(alphaId)}/research-link`, {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "content-type": "application/json",
      ...(csrf ? { [CSRF_HEADER]: csrf } : {}),
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    let msg = `Link save failed (${response.status})`;
    try {
      const errBody = (await response.json()) as { error?: { message?: string } };
      if (errBody?.error?.message) msg = errBody.error.message;
    } catch {
      /* keep HTTP message */
    }
    throw new Error(msg);
  }
  const body = (await response.json()) as { state?: string; link?: Record<string, unknown> | null };
  return {
    state: body.state === "LINKED" ? "LINKED" : "UNLINKED",
    link: body.link ?? null,
  };
}
