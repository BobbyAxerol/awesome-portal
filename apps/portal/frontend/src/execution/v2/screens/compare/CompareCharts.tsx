import { useId, useMemo, useState, type MouseEvent } from "react";
import { AbsentValue } from "../../blocks";
import { areaPath, fmtMoney, fmtNum, fmtShortTs, fmtSigned, minMax, polylinePath } from "../alpha/deepFormat";

export interface CompareChartPoint {
  readonly tsMs: number;
  readonly value: number;
  readonly returnPct: number | null;
  readonly drawdownPct: number;
}

export interface CompareChartSubject {
  readonly id: string;
  readonly label: string;
  readonly toneIndex: number;
  readonly currency: string;
  readonly nav: number | null;
  readonly allocation: number | null;
  readonly netPnl: number | null;
  readonly returnPct: number | null;
  readonly maxDrawdownPct: number | null;
  readonly score: number | null;
  readonly winRatePct: number | null;
  readonly points: readonly CompareChartPoint[];
}

const TONE_COLOR = ["var(--series)", "var(--series-2)", "var(--series-3)", "var(--series-4)"] as const;
const MAX_BUCKETS = 120;

function sampleIndices(points: readonly number[], maxCount: number): readonly number[] {
  if (points.length <= maxCount) return points;
  const step = (points.length - 1) / (maxCount - 1);
  const out: number[] = [];
  for (let i = 0; i < maxCount; i += 1) {
    out.push(points[Math.min(points.length - 1, Math.round(i * step))]!);
  }
  return out;
}

function pointAtOrBefore(points: readonly CompareChartPoint[], tsMs: number): CompareChartPoint | null {
  if (points.length === 0 || tsMs < points[0]!.tsMs) return null;
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (points[mid]!.tsMs <= tsMs) lo = mid;
    else hi = mid - 1;
  }
  return points[lo] ?? null;
}

export function CompareCharts({ subjects }: { subjects: readonly CompareChartSubject[] }) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [curveMode, setCurveMode] = useState<"base100" | "underwater">("base100");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const titleId = useId();

  const colorOf = (s: CompareChartSubject) => TONE_COLOR[Math.abs(s.toneIndex) % TONE_COLOR.length]!;

  // Scatter points: only subjects with both Return and Drawdown
  const scatterItems = useMemo(
    () =>
      subjects
        .filter((s) => s.returnPct !== null && s.maxDrawdownPct !== null)
        .map((s) => ({
          ...s,
          absDd: Math.abs(s.maxDrawdownPct!),
          ret: s.returnPct!,
          sizeMetric: Math.max(0, s.nav ?? s.allocation ?? 1),
          calmar: Math.abs(s.maxDrawdownPct!) > 1e-6 ? s.returnPct! / Math.abs(s.maxDrawdownPct!) : null,
        })),
    [subjects],
  );

  // Unified timeline for Normalized Base-100 / Underwater curves
  const timeline = useMemo(() => {
    const allTs = new Set<number>();
    for (const s of subjects) {
      for (const p of s.points) allTs.add(p.tsMs);
    }
    const sorted = [...allTs].sort((a, b) => a - b);
    const sampled = sampleIndices(sorted, MAX_BUCKETS);
    const series = subjects.map((s) => {
      const sortedPts = [...s.points].sort((a, b) => a.tsMs - b.tsMs);
      const firstVal = sortedPts[0]?.value ?? null;
      const base100: (number | null)[] = [];
      const underwater: (number | null)[] = [];
      for (const ts of sampled) {
        const pt = pointAtOrBefore(sortedPts, ts);
        if (!pt) {
          base100.push(null);
          underwater.push(null);
        } else {
          const b100 =
            pt.returnPct !== null
              ? 100 + pt.returnPct
              : firstVal !== null && Math.abs(firstVal) > 1e-9
                ? (pt.value / firstVal) * 100
                : 100;
          base100.push(b100);
          underwater.push(Math.min(0, pt.drawdownPct));
        }
      }
      return { subject: s, base100, underwater };
    });
    return { tsList: sampled, series };
  }, [subjects]);

  if (subjects.length < 2) return null;

  const activeSubject = (hoveredId ? scatterItems.find((s) => s.id === hoveredId) : null) ?? scatterItems[0] ?? null;

  // Scatter SVG geometry (480 x 240)
  const SW = 480;
  const SH = 240;
  const SP = { l: 48, r: 22, t: 18, b: 34 };
  const sPlotW = SW - SP.l - SP.r;
  const sPlotH = SH - SP.t - SP.b;
  const ddBound = Math.max(0.5, ...scatterItems.map((s) => s.absDd * 1.18));
  const [retLo, retHi] = minMax(
    [0, ...scatterItems.map((s) => s.ret)],
    -1,
    1,
  );
  const retPad = Math.max(0.25, (retHi - retLo) * 0.15);
  const sYMin = retLo - retPad;
  const sYMax = retHi + retPad;
  const sx = (absDd: number) => SP.l + Math.min(1, Math.max(0, absDd / ddBound)) * sPlotW;
  const sy = (ret: number) => SP.t + (1 - (ret - sYMin) / Math.max(1e-6, sYMax - sYMin)) * sPlotH;
  const sizeMax = Math.max(1, ...scatterItems.map((s) => s.sizeMetric));
  const radiusOf = (m: number) => (m <= 0 ? 7 : 6 + 8 * Math.sqrt(m / sizeMax));

  // Curve SVG geometry (480 x 240)
  const CW = 480;
  const CH = 240;
  const CP = { l: 50, r: 18, t: 18, b: 32 };
  const cPlotW = CW - CP.l - CP.r;
  const cPlotH = CH - CP.t - CP.b;
  const curveValues = timeline.series.flatMap((entry) =>
    (curveMode === "base100" ? entry.base100 : entry.underwater).filter((v): v is number => v !== null),
  );
  const [cLo, cHi] =
    curveMode === "base100"
      ? minMax([100, ...curveValues], 98, 102)
      : minMax([0, ...curveValues], -2, 0);
  const cx = (i: number) => CP.l + (timeline.tsList.length > 1 ? (i / (timeline.tsList.length - 1)) * cPlotW : cPlotW / 2);
  const cy = (v: number) => CP.t + (1 - (v - cLo) / Math.max(1e-6, cHi - cLo)) * cPlotH;
  const activeCurveIdx = hoverIdx !== null && hoverIdx < timeline.tsList.length ? hoverIdx : Math.max(0, timeline.tsList.length - 1);
  const activeTs = timeline.tsList[activeCurveIdx] ?? null;

  const onCurveMove = (e: MouseEvent<SVGRectElement>) => {
    if (timeline.tsList.length === 0) return;
    const svg = e.currentTarget.ownerSVGElement;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return;
    const relX = ((e.clientX - rect.left) / rect.width) * CW;
    const ratio = Math.max(0, Math.min(1, (relX - CP.l) / Math.max(1e-6, cPlotW)));
    setHoverIdx(Math.max(0, Math.min(timeline.tsList.length - 1, Math.round(ratio * Math.max(0, timeline.tsList.length - 1)))));
  };

  // Fingerprint axes
  const maxAbsRet = Math.max(0.5, ...subjects.map((s) => Math.abs(s.returnPct ?? 0)));
  const maxAbsDd = Math.max(0.5, ...subjects.map((s) => Math.abs(s.maxDrawdownPct ?? 0)));
  const fingerprintAxes = [
    {
      key: "return",
      label: "Return (%)",
      pctOf: (s: CompareChartSubject) =>
        s.returnPct === null ? null : Math.max(6, Math.min(100, ((s.returnPct + maxAbsRet) / (2 * maxAbsRet)) * 100)),
      textOf: (s: CompareChartSubject) => (s.returnPct !== null ? fmtSigned(s.returnPct, 2, "%") : null),
    },
    {
      key: "drawdown",
      label: "DD resilience",
      pctOf: (s: CompareChartSubject) =>
        s.maxDrawdownPct === null ? null : Math.max(8, Math.min(100, (1 - Math.abs(s.maxDrawdownPct) / Math.max(0.5, maxAbsDd * 1.15)) * 100)),
      textOf: (s: CompareChartSubject) => (s.maxDrawdownPct !== null ? fmtNum(s.maxDrawdownPct, 2, "%") : null),
    },
    {
      key: "score",
      label: "Score (QBTS)",
      pctOf: (s: CompareChartSubject) => (s.score === null ? null : Math.max(4, Math.min(100, s.score))),
      textOf: (s: CompareChartSubject) => (s.score !== null ? `${fmtNum(s.score, 1)} / 100` : null),
    },
    {
      key: "winrate",
      label: "Winrate",
      pctOf: (s: CompareChartSubject) => (s.winRatePct === null ? null : Math.max(4, Math.min(100, s.winRatePct))),
      textOf: (s: CompareChartSubject) => (s.winRatePct !== null ? fmtNum(s.winRatePct, 1, "%") : null),
    },
  ];

  return (
    <div className="exec-cmpr-charts" aria-labelledby={titleId} data-testid="compare-charts">
      <div className="exec-cmpr-legend" role="group" aria-label="Highlight compared item">
        <span id={titleId} className="exec-cmpr-legend-title">Cohorts:</span>
        {subjects.map((s) => {
          const active = hoveredId === null || hoveredId === s.id;
          return (
            <button
              key={s.id}
              type="button"
              className="exec-cmpr-legbtn"
              data-active={active ? "true" : "false"}
              data-pinned={hoveredId === s.id ? "true" : undefined}
              onMouseEnter={() => setHoveredId(s.id)}
              onMouseLeave={() => setHoveredId(null)}
              onClick={() => setHoveredId((prev) => (prev === s.id ? null : s.id))}
            >
              <i className="exec-cmpr-legdot" style={{ background: colorOf(s) }} aria-hidden="true" />
              <span>{s.label}</span>
            </button>
          );
        })}
      </div>

      <div className="exec-cmpr-charts-grid">
        {/* 1. Risk-Return Efficiency Frontier */}
        <article className="exec-cmpr-card" data-testid="compare-frontier-chart">
          <header className="exec-cmpr-card-head">
            <div>
              <h3 className="exec-cmpr-card-title">Risk–Return Efficiency Frontier</h3>
              <p className="exec-cmpr-card-sub">Y = return % · X = max drawdown magnitude % · bubble size = capital scale</p>
            </div>
            {activeSubject ? (
              <div className="exec-cmpr-readout" data-testid="frontier-readout">
                <strong>{activeSubject.label}</strong>{" "}
                <span>Ret {fmtSigned(activeSubject.ret, 2, "%")}</span> ·{" "}
                <span>DD {fmtNum(activeSubject.maxDrawdownPct, 2, "%")}</span>
                {activeSubject.calmar !== null ? <> · <span>Calmar {fmtNum(activeSubject.calmar, 2)}x</span></> : null}
              </div>
            ) : null}
          </header>
          {scatterItems.length === 0 ? (
            <p className="exec-pf-note">Needs Return and Max Drawdown figures on the same basis.</p>
          ) : (
            <svg viewBox={`0 0 ${SW} ${SH}`} className="exec-cmpr-svg" role="img" aria-label="Risk return efficiency scatter plot">
              {/* Zero-return baseline */}
              {sYMin <= 0 && sYMax >= 0 ? (
                <line x1={SP.l} y1={sy(0)} x2={SW - SP.r} y2={sy(0)} stroke="var(--line-strong)" strokeDasharray="3 3" />
              ) : null}
              {/* Calmar reference lines (1x, 2x) */}
              {[1, 2].map((ratio) => {
                const maxX = ddBound;
                const endYVal = ratio * maxX;
                if (endYVal < sYMin) return null;
                const clampedX = endYVal > sYMax ? sYMax / ratio : maxX;
                const clampedY = Math.min(sYMax, endYVal);
                return (
                  <g key={ratio}>
                    <line
                      x1={sx(0)}
                      y1={sy(0)}
                      x2={sx(clampedX)}
                      y2={sy(clampedY)}
                      stroke="var(--line)"
                      strokeDasharray="4 4"
                    />
                    <text x={sx(clampedX) - 4} y={sy(clampedY) + 12} textAnchor="end" className="exec-cmpr-axis">
                      {ratio}x Calmar
                    </text>
                  </g>
                );
              })}
              {/* Y & X axis ticks */}
              {[sYMin, (sYMin + sYMax) / 2, sYMax].map((v, i) => (
                <g key={i}>
                  <line x1={SP.l} y1={sy(v)} x2={SW - SP.r} y2={sy(v)} stroke="var(--line)" strokeOpacity="0.4" />
                  <text x={SP.l - 6} y={sy(v) + 3} textAnchor="end" className="exec-cmpr-axis">
                    {fmtSigned(v, 2, "%")}
                  </text>
                </g>
              ))}
              {[0, ddBound / 2, ddBound].map((v, i) => (
                <text key={i} x={sx(v)} y={SH - 10} textAnchor="middle" className="exec-cmpr-axis">
                  -{v.toFixed(1)}%
                </text>
              ))}
              {/* Bubbles */}
              {scatterItems.map((item) => {
                const dim = hoveredId !== null && hoveredId !== item.id;
                const r = radiusOf(item.sizeMetric);
                const cxPt = sx(item.absDd);
                const cyPt = sy(item.ret);
                return (
                  <g
                    key={item.id}
                    className="exec-cmpr-pt"
                    opacity={dim ? 0.35 : 1}
                    onMouseEnter={() => setHoveredId(item.id)}
                    onMouseLeave={() => setHoveredId(null)}
                  >
                    <circle
                      cx={cxPt}
                      cy={cyPt}
                      r={r}
                      fill={colorOf(item)}
                      fillOpacity={hoveredId === item.id ? 0.9 : 0.65}
                      stroke="var(--ink)"
                      strokeWidth={hoveredId === item.id ? 2 : 1}
                    />
                    <text
                      x={cxPt}
                      y={cyPt - r - 5}
                      textAnchor="middle"
                      className="exec-cmpr-pt-label"
                    >
                      {item.label}
                    </text>
                    <title>
                      {`${item.label}: Return ${fmtSigned(item.ret, 2, "%")}, Max DD ${fmtNum(item.maxDrawdownPct, 2, "%")}${item.nav !== null ? `, NAV ${fmtMoney(item.nav, item.currency)}` : ""}`}
                    </title>
                  </g>
                );
              })}
            </svg>
          )}
        </article>

        {/* 2. Normalized Base-100 Growth / Underwater Drawdown */}
        <article className="exec-cmpr-card" data-testid="compare-normalized-chart">
          <header className="exec-cmpr-card-head">
            <div>
              <h3 className="exec-cmpr-card-title">
                {curveMode === "base100" ? "Normalized Growth (Base 100)" : "Underwater Drawdown"}
              </h3>
              <p className="exec-cmpr-card-sub">
                {activeTs ? `At ${fmtShortTs(activeTs)} UTC` : "Aligned comparison trajectory"}
              </p>
            </div>
            <div className="exec-pf-seg" role="group" aria-label="Trajectory mode">
              <button
                type="button"
                className="exec-pf-segbtn"
                aria-pressed={curveMode === "base100"}
                onClick={() => setCurveMode("base100")}
              >
                Base 100
              </button>
              <button
                type="button"
                className="exec-pf-segbtn"
                aria-pressed={curveMode === "underwater"}
                onClick={() => setCurveMode("underwater")}
              >
                Underwater DD
              </button>
            </div>
          </header>
          {timeline.tsList.length < 2 ? (
            <p className="exec-pf-note">Needs at least two aligned snapshots across compared items.</p>
          ) : (
            <>
              <div className="exec-cmpr-hover-row">
                {timeline.series.map(({ subject, base100, underwater }) => {
                  const val = curveMode === "base100" ? base100[activeCurveIdx] : underwater[activeCurveIdx];
                  return (
                    <span
                      key={subject.id}
                      className="exec-cmpr-hover-chip"
                      data-active={hoveredId === null || hoveredId === subject.id ? "true" : "false"}
                    >
                      <i className="exec-cmpr-legdot" style={{ background: colorOf(subject) }} aria-hidden="true" />
                      <span>{subject.label}:</span>{" "}
                      <strong>
                        {val === null || val === undefined ? (
                          <AbsentValue reason="No snapshot at cursor" />
                        ) : curveMode === "base100" ? (
                          fmtNum(val, 2)
                        ) : (
                          fmtNum(val, 2, "%")
                        )}
                      </strong>
                    </span>
                  );
                })}
              </div>
              <svg viewBox={`0 0 ${CW} ${CH}`} className="exec-cmpr-svg" role="img" aria-label={curveMode === "base100" ? "Normalized base 100 growth" : "Underwater drawdown comparison"}>
                {/* Baseline */}
                <line
                  x1={CP.l}
                  y1={cy(curveMode === "base100" ? 100 : 0)}
                  x2={CW - CP.r}
                  y2={cy(curveMode === "base100" ? 100 : 0)}
                  stroke="var(--line-strong)"
                  strokeDasharray="3 3"
                />
                {/* Y-axis grid */}
                {[cLo, (cLo + cHi) / 2, cHi].map((v, i) => (
                  <g key={i}>
                    <line x1={CP.l} y1={cy(v)} x2={CW - CP.r} y2={cy(v)} stroke="var(--line)" strokeOpacity="0.4" />
                    <text x={CP.l - 6} y={cy(v) + 3} textAnchor="end" className="exec-cmpr-axis">
                      {curveMode === "base100" ? v.toFixed(1) : `${v.toFixed(2)}%`}
                    </text>
                  </g>
                ))}
                {/* Curves */}
                {timeline.series.map(({ subject, base100, underwater }) => {
                  const vals = curveMode === "base100" ? base100 : underwater;
                  const pts = vals.flatMap((v, i) => (v === null ? [] : [{ x: cx(i), y: cy(v) }]));
                  if (pts.length < 2) return null;
                  const stroke = colorOf(subject);
                  const dim = hoveredId !== null && hoveredId !== subject.id;
                  return (
                    <g key={subject.id} opacity={dim ? 0.25 : 1}>
                      {curveMode === "underwater" ? (
                        <path d={areaPath(pts, cy(0))} fill={stroke} fillOpacity={hoveredId === subject.id ? 0.24 : 0.1} />
                      ) : null}
                      <path
                        d={polylinePath(pts)}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={hoveredId === subject.id ? 2.6 : 1.9}
                      />
                    </g>
                  );
                })}
                {/* Crosshair + X axis dates */}
                {activeCurveIdx !== null && timeline.tsList[activeCurveIdx] !== undefined ? (
                  <line
                    x1={cx(activeCurveIdx)}
                    y1={CP.t}
                    x2={cx(activeCurveIdx)}
                    y2={CH - CP.b}
                    stroke="var(--ink-faint)"
                    strokeDasharray="2 2"
                  />
                ) : null}
                <text x={CP.l} y={CH - 10} textAnchor="start" className="exec-cmpr-axis">
                  {fmtShortTs(timeline.tsList[0]!)}
                </text>
                <text x={CW - CP.r} y={CH - 10} textAnchor="end" className="exec-cmpr-axis">
                  {fmtShortTs(timeline.tsList[timeline.tsList.length - 1]!)}
                </text>
                <rect
                  x={CP.l}
                  y={CP.t}
                  width={cPlotW}
                  height={cPlotH}
                  fill="transparent"
                  onMouseMove={onCurveMove}
                  onMouseLeave={() => setHoverIdx(null)}
                />
              </svg>
            </>
          )}
        </article>
      </div>

      {/* 3. Multi-Metric Fingerprint */}
      <article className="exec-cmpr-card exec-cmpr-card-wide" data-testid="compare-fingerprint-chart">
        <header className="exec-cmpr-card-head">
          <div>
            <h3 className="exec-cmpr-card-title">Multi-Metric Fingerprint</h3>
            <p className="exec-cmpr-card-sub">Relative strength across return, drawdown control, quality score, and execution hit rate</p>
          </div>
        </header>
        <div className="exec-cmpr-fp-grid">
          {fingerprintAxes.map((axis) => (
            <div key={axis.key} className="exec-cmpr-fp-row">
              <div className="exec-cmpr-fp-axis">{axis.label}</div>
              <div className="exec-cmpr-fp-bars">
                {subjects.map((s) => {
                  const widthPct = axis.pctOf(s);
                  const text = axis.textOf(s);
                  const dim = hoveredId !== null && hoveredId !== s.id;
                  return (
                    <div
                      key={s.id}
                      className="exec-cmpr-fp-item"
                      data-dim={dim ? "true" : undefined}
                      onMouseEnter={() => setHoveredId(s.id)}
                      onMouseLeave={() => setHoveredId(null)}
                    >
                      <span className="exec-cmpr-fp-name">{s.label}</span>
                      <div className="exec-cmpr-fp-track" aria-hidden="true">
                        <div
                          className="exec-cmpr-fp-fill"
                          style={{
                            width: widthPct === null ? "0%" : `${widthPct.toFixed(1)}%`,
                            background: colorOf(s),
                          }}
                        />
                      </div>
                      <span className="exec-cmpr-fp-val">{text ?? <AbsentValue reason="Not published" />}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </article>
    </div>
  );
}
