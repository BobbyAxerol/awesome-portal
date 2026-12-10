/**
 * Visual quick-brief card rendered inside the Alpha Fleet right-side preview drawer.
 * Displays an SVG radial score ring, gradient equity curve sparkline, realized/unrealized split,
 * 2x3 compact performance & cost tiles (including MDD & Winrate), Regime Fit micro-bars,
 * and clickable links to Alpha 360, Deep Analysis, and Portfolio 360.
 */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { Flag } from "../../Flag";
import type { FlagKind } from "../../flagKinds";
import { isOpaqueId } from "../../opaqueId";
import type { ObservedAlphaItem } from "../../readers/observedAnalytics";
import { withOrigin } from "../../backTo";
import { withContext } from "../../urlState";
import { alphaHref, humanize } from "./fleetModel";

export function stripAlphaVersionPrefix(id: string): string {
  return id.replace(/^alpha@v\d+@/, "");
}

export function findObservedAlpha(
  map: ReadonlyMap<string, ObservedAlphaItem> | null | undefined,
  keys: { alphaId: string; name?: string | null; portfolioId?: string | null },
): ObservedAlphaItem | undefined {
  if (!map) return undefined;
  const bare = stripAlphaVersionPrefix(keys.alphaId);
  if (keys.portfolioId) {
    const k1 = map.get(`${keys.alphaId}|${keys.portfolioId}`);
    if (k1) return k1;
    const k2 = map.get(`${bare}|${keys.portfolioId}`);
    if (k2) return k2;
    if (keys.name) {
      const k3 = map.get(`${keys.name}|${keys.portfolioId}`);
      if (k3) return k3;
    }
  }
  return map.get(keys.alphaId) ?? map.get(bare) ?? (keys.name ? map.get(keys.name) : undefined);
}

const BAND_FLAG: Readonly<Record<string, FlagKind>> = {
  STRONG: "ok",
  MODERATE: "neutral",
  WATCH: "attention",
  WEAK: "rejected",
};

function fmtMoneyShort(raw: string | number | null | undefined, currency: string, signed = false): string {
  if (raw === null || raw === undefined) return "\u2014";
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return "\u2014";
  const sign = n < 0 ? "-" : signed && n > 0 ? "+" : "";
  const formatted = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(n));
  return `${sign}${formatted} ${currency}`;
}

function fmtMoneyCompact(raw: string | number | null | undefined, signed = false): string {
  if (raw === null || raw === undefined) return "\u2014";
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return "\u2014";
  const sign = n < 0 ? "-" : signed && n > 0 ? "+" : "";
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 100_000) return `${sign}${(abs / 1_000).toFixed(1)}k`;
  return `${sign}${new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(abs)}`;
}

function toneOf(raw: string | number | null | undefined): "positive" | "negative" | undefined {
  if (raw === null || raw === undefined) return undefined;
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n) || n === 0) return undefined;
  return n > 0 ? "positive" : "negative";
}

function RadialScoreRing({ score, band }: { score: string; band: string }) {
  const numeric = Math.max(0, Math.min(100, Number(score) || 0));
  const radius = 21;
  const circ = 2 * Math.PI * radius;
  const dashOffset = circ * (1 - numeric / 100);
  const strokeColor = band === "STRONG"
    ? "var(--good)"
    : band === "MODERATE"
      ? "var(--accent)"
      : band === "WATCH"
        ? "var(--warn)"
        : "var(--bad)";

  return (
    <div className="exec-qf-ringwrap" title={`Score ${numeric.toFixed(2)} / 100 (${humanize(band)})`}>
      <svg className="exec-qf-ring" viewBox="0 0 54 54" aria-hidden="true">
        <circle cx="27" cy="27" r={radius} fill="none" stroke="var(--line)" strokeWidth="4.5" />
        <circle
          cx="27"
          cy="27"
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth="4.5"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={dashOffset}
          transform="rotate(-90 27 27)"
        />
      </svg>
      <div className="exec-qf-ringcenter">
        <span className="exec-qf-ringval">{numeric.toFixed(0)}</span>
        <span className="exec-qf-ringmax">/100</span>
      </div>
    </div>
  );
}

function GradientSpark({ values, positive }: { values: readonly number[]; positive: boolean }) {
  if (values.length < 2) {
    return <div className="exec-qf-spark-empty">Awaiting snapshots</div>;
  }
  const w = 180;
  const h = 44;
  const padY = 4;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const coords = values.map((v, idx) => {
    const x = (idx / (values.length - 1)) * w;
    const y = h - padY - ((v - min) / span) * (h - padY * 2);
    return [x, y] as const;
  });
  const lineD = coords.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const areaD = `${lineD} L${w},${h} L0,${h} Z`;
  const last = coords[coords.length - 1]!;
  const stroke = positive ? "var(--good)" : "var(--bad)";
  const gradId = positive ? "qfSparkPos" : "qfSparkNeg";

  return (
    <svg className="exec-qf-spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0.01" />
        </linearGradient>
      </defs>
      <path d={areaD} fill={`url(#${gradId})`} />
      <path d={lineD} fill="none" stroke={stroke} strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={last[0]} cy={last[1]} r="2.75" fill={stroke} />
    </svg>
  );
}

export interface FleetQuickBriefProps {
  observed: ObservedAlphaItem;
  params: URLSearchParams;
  extraMeta?: ReactNode;
}

export function FleetQuickBrief({ observed, params, extraMeta }: FleetQuickBriefProps) {
  const ccy = observed.currency || "USDT";
  const netTone = toneOf(observed.netPnl);
  const retNum = observed.returnFraction !== null ? Number(observed.returnFraction) * 100 : null;
  const retTone = toneOf(observed.returnFraction);
  const realizedNum = Number(observed.realizedPnl ?? 0);
  const unrealizedNum = Number(observed.unrealizedPnl ?? 0);
  const absSplit = Math.abs(realizedNum) + Math.abs(unrealizedNum);
  const realizedWidth = absSplit > 0 ? (Math.abs(realizedNum) / absSplit) * 100 : 50;

  const feesNum = observed.actualFees !== null ? Number(observed.actualFees) : null;
  const fundingNum = observed.funding !== null ? Number(observed.funding) : null;
  const costNet = feesNum !== null || fundingNum !== null ? (fundingNum ?? 0) - Math.abs(feesNum ?? 0) : null;
  const closedTrades = observed.closedTradesCount ?? 0;

  const pfHref = observed.portfolioId
    ? withContext(`/deployments/portfolios/${encodeURIComponent(observed.portfolioId)}`, params)
    : null;
  const deepHref = withContext(withOrigin(`${alphaHref(observed.alphaId)}?tab=deep`, { kind: "fleet" }, params), params);

  return (
    <div className="exec-qf-root" data-testid="fleet-quick-brief">
      {/* Context strip */}
      <div className="exec-qf-strip">
        {observed.isArchived ? (
          <Flag kind="neutral" label="Archived" size="sm" />
        ) : (
          <Flag kind="ok" label="Live tracked" size="sm" />
        )}
        {observed.venue ? <span className="exec-qf-chip">{observed.venue}</span> : null}
        {observed.activeDays ? <span className="exec-qf-chip">{observed.activeDays}d active</span> : null}
        {pfHref ? (
          <Link className="exec-qf-pflink" to={pfHref} title={`Open portfolio ${observed.portfolioId}`}>
            {observed.portfolioName ?? (isOpaqueId(observed.portfolioId) ? "Portfolio" : observed.portfolioId)}
          </Link>
        ) : null}
      </div>

      {/* Hero: Radial score + Equity sparkline */}
      <div className="exec-qf-hero">
        <div className="exec-qf-scorebox">
          {observed.observedScore ? (
            <>
              <RadialScoreRing score={observed.observedScore.score} band={observed.observedScore.band} />
              <div className="exec-qf-scoremeta">
                <Flag kind={BAND_FLAG[observed.observedScore.band] ?? "neutral"} label={humanize(observed.observedScore.band)} size="sm" />
                <span className="exec-qf-subcap">QBTS Observed</span>
                <div className="exec-qf-minibars" title={`Ret ${observed.observedScore.components.returnComponent} · DD ${observed.observedScore.components.drawdownComponent} · WR ${observed.observedScore.components.winrateComponent} · Sample ${observed.observedScore.components.sampleComponent}`}>
                  <span>R {Number(observed.observedScore.components.returnComponent).toFixed(0)}</span>
                  <span>D {Number(observed.observedScore.components.drawdownComponent).toFixed(0)}</span>
                  <span>W {Number(observed.observedScore.components.winrateComponent).toFixed(0)}</span>
                </div>
              </div>
            </>
          ) : (
            <div className="exec-qf-scorena">
              <span className="exec-qf-tile-val">{"\u2014"}</span>
              <span className="exec-qf-subcap">Insufficient score samples</span>
            </div>
          )}
        </div>

        <div className="exec-qf-curvebox">
          <div className="exec-qf-curvehead">
            <span className="exec-qf-curveval" title={`${observed.nav ?? "\u2014"} ${ccy}`}>
              {fmtMoneyCompact(observed.nav)} <small>{ccy}</small>
            </span>
            {retNum !== null && Number.isFinite(retNum) ? (
              <span className="exec-qf-retpill" data-tone={retTone}>
                {retNum > 0 ? "+" : ""}{retNum.toFixed(2)}%
              </span>
            ) : null}
          </div>
          <GradientSpark values={observed.spark} positive={(retNum ?? 0) >= 0 && (Number(observed.netPnl ?? 0) >= 0)} />
          <div className="exec-qf-curvefoot">
            <span>Net PnL <strong className="exec-qf-inline-num" data-tone={netTone}>{fmtMoneyShort(observed.netPnl, ccy, true)}</strong></span>
            <span>{observed.fillsCount} fills</span>
          </div>
        </div>
      </div>

      {/* Realized vs Unrealized Split Bar */}
      {(observed.realizedPnl !== null || observed.unrealizedPnl !== null) ? (
        <div className="exec-qf-splitcard">
          <div className="exec-qf-splitlabels">
            <span>Realized <strong data-tone={toneOf(observed.realizedPnl)}>{fmtMoneyShort(observed.realizedPnl, ccy, true)}</strong></span>
            <span>Unrealized <strong data-tone={toneOf(observed.unrealizedPnl)}>{fmtMoneyShort(observed.unrealizedPnl, ccy, true)}</strong></span>
          </div>
          <div className="exec-qf-splitbar" aria-hidden="true">
            <span
              className="exec-qf-splitseg"
              data-tone={realizedNum >= 0 ? "positive" : "negative"}
              style={{ width: `${realizedWidth.toFixed(1)}%` }}
            />
            <span
              className="exec-qf-splitseg"
              data-kind="unr"
              data-tone={unrealizedNum >= 0 ? "positive" : "negative"}
              style={{ width: `${(100 - realizedWidth).toFixed(1)}%` }}
            />
          </div>
        </div>
      ) : null}

      {/* 2x3 Metric Tiles */}
      <div className="exec-qf-tiles">
        <div className="exec-qf-tile">
          <span className="exec-qf-tile-lbl">Allocation</span>
          <span className="exec-qf-tile-val" title={observed.maxCapital ? `Max cap ${observed.maxCapital} ${ccy}` : undefined}>
            {fmtMoneyCompact(observed.allocation)} <small>{ccy}</small>
          </span>
          <span className="exec-qf-tile-sub">{observed.maxCapital ? `Cap ${fmtMoneyCompact(observed.maxCapital)}` : "Uncapped"}</span>
        </div>
        <div className="exec-qf-tile">
          <span className="exec-qf-tile-lbl">Max Drawdown</span>
          <span className="exec-qf-tile-val" data-tone={observed.maxDrawdownFraction !== null ? "negative" : undefined}>
            {observed.maxDrawdownFraction !== null ? `${(Number(observed.maxDrawdownFraction) * 100).toFixed(2)}%` : "\u2014"}
          </span>
          <span className="exec-qf-tile-sub">Peak-to-trough</span>
        </div>
        <div className="exec-qf-tile">
          <span className="exec-qf-tile-lbl">Winrate</span>
          <span className="exec-qf-tile-val">
            {observed.winRatePct !== null ? `${Number(observed.winRatePct).toFixed(1)}%` : closedTrades === 0 && observed.fillsCount > 0 ? "Open" : "\u2014"}
          </span>
          <span className="exec-qf-tile-sub">
            {closedTrades > 0 ? `${closedTrades} closed trades` : observed.fillsCount > 0 ? "No closed round-trips" : "No fills yet"}
          </span>
        </div>
        <div className="exec-qf-tile">
          <span className="exec-qf-tile-lbl">Cost Drag</span>
          <span className="exec-qf-tile-val" data-tone={toneOf(costNet)}>
            {costNet !== null ? fmtMoneyCompact(costNet, true) : "\u2014"} <small>{ccy}</small>
          </span>
          <span className="exec-qf-tile-sub">
            Fees {feesNum !== null ? feesNum.toFixed(2) : "\u2014"} · Fund {fundingNum !== null ? (fundingNum > 0 ? `+${fundingNum.toFixed(2)}` : fundingNum.toFixed(2)) : "\u2014"}
          </span>
        </div>
        <div className="exec-qf-tile">
          <span className="exec-qf-tile-lbl">Cash Balance</span>
          <span className="exec-qf-tile-val">
            {fmtMoneyCompact(observed.balance ?? observed.nav)} <small>{ccy}</small>
          </span>
          <span className="exec-qf-tile-sub">
            {observed.balanceLocked && Number(observed.balanceLocked) > 0 ? `Locked ${fmtMoneyCompact(observed.balanceLocked)}` : "0 locked"}
          </span>
        </div>
        <div className="exec-qf-tile">
          <span className="exec-qf-tile-lbl">Execution</span>
          <span className="exec-qf-tile-val">{observed.fillsCount} fills</span>
          <span className="exec-qf-tile-sub">
            {observed.avgFeeBps ? `${observed.avgFeeBps} bps fee` : `${observed.ordersCount} orders`}
          </span>
        </div>
      </div>

      {/* Regime Fit Micro-Telemetry */}
      {observed.regimeFit ? (
        <div className="exec-qf-regime">
          <div className="exec-qf-regime-head">
            <span className="exec-qf-tile-lbl">Regime Fit</span>
            <Link className="exec-qf-linkbtn" to={withContext(withOrigin(`${alphaHref(observed.alphaId)}?tab=regime`, { kind: "fleet" }, params), params)}>
              {Number(observed.regimeFit.overallScore).toFixed(1)}/100
            </Link>
          </div>
          {([
            ["Vol", observed.regimeFit.volatility],
            ["Trend", observed.regimeFit.trend],
            ["Liq", observed.regimeFit.liquidity],
          ] as const).map(([lbl, axis]) => {
            const pct = Math.max(0, Math.min(100, Number(axis.score) || 0));
            return (
              <div key={lbl} className="exec-qf-regrow" title={`${axis.label} · ${axis.detail}`}>
                <span className="exec-qf-reglbl">{lbl}</span>
                <span className="exec-qf-regbar">
                  <span className="exec-qf-regfill" style={{ width: `${pct}%` }} data-strong={pct >= 75 ? "true" : undefined} />
                </span>
                <span className="exec-qf-regstate">{axis.label.split(" ")[0]}</span>
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Top instrument positions */}
      {observed.positionContributions && observed.positionContributions.length > 0 ? (
        <div className="exec-qf-positions">
          <span className="exec-qf-tile-lbl">Position Breakdown</span>
          <div className="exec-qf-poslist">
            {observed.positionContributions.slice(0, 4).map((pos) => (
              <div key={pos.instrumentId} className="exec-qf-posrow">
                <span className="exec-qf-posinst">{pos.instrumentId}</span>
                {pos.side ? <span className="exec-qf-chip">{pos.side}</span> : null}
                <strong className="exec-qf-pospnl" data-tone={toneOf(pos.netPnl)}>{fmtMoneyShort(pos.netPnl, ccy, true)}</strong>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className="exec-qf-quicklinks">
        <Link className="exec-dock-btn exec-fleet-open" to={deepHref}>Deep Analysis</Link>
        {extraMeta}
      </div>
    </div>
  );
}
