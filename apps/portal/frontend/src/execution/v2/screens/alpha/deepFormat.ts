/** Shared formatting and SVG geometry helpers for Execution V2 Deep Analysis & Regime Fit. */

export function fmtSigned(val: number | null | undefined, digits = 2, suffix = ""): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "N/A";
  const sign = val > 0 ? "+" : "";
  return `${sign}${val.toFixed(digits)}${suffix}`;
}

export function fmtNum(val: number | null | undefined, digits = 2, suffix = ""): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "N/A";
  return `${val.toFixed(digits)}${suffix}`;
}

export function fmtMoney(val: number | null | undefined, currency = "USDT", signed = false): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "N/A";
  const sign = signed && val > 0 ? "+" : "";
  const formatted = val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${sign}${formatted} ${currency}`;
}

export function fmtShortTs(tsMs: number): string {
  const d = new Date(tsMs);
  if (!Number.isFinite(d.getTime())) return "";
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  return `${mm}-${dd} ${hh}h`;
}

export function polylinePath(points: ReadonlyArray<{ x: number; y: number }>): string {
  if (points.length === 0) return "";
  return points
    .map((p, idx) => `${idx === 0 ? "M" : "L"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ");
}

export function areaPath(
  points: ReadonlyArray<{ x: number; y: number }>,
  baseY: number,
): string {
  if (points.length < 2) return "";
  const top = polylinePath(points);
  const first = points[0]!;
  const last = points[points.length - 1]!;
  return `${top} L${last.x.toFixed(1)} ${baseY.toFixed(1)} L${first.x.toFixed(1)} ${baseY.toFixed(1)} Z`;
}

export function minMax(values: readonly number[], fallbackMin = -1, fallbackMax = 1): [number, number] {
  if (values.length === 0) return [fallbackMin, fallbackMax];
  let lo = values[0]!;
  let hi = values[0]!;
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (Math.abs(hi - lo) < 1e-9) {
    const pad = Math.max(0.5, Math.abs(lo) * 0.1);
    return [lo - pad, hi + pad];
  }
  return [lo, hi];
}

export function toneForCorr(v: number | null): "pos-strong" | "pos-mild" | "neg-mild" | "neg-strong" | "neutral" {
  if (v === null) return "neutral";
  if (v >= 0.65) return "pos-strong";
  if (v >= 0.25) return "pos-mild";
  if (v <= -0.5) return "neg-strong";
  if (v <= -0.15) return "neg-mild";
  return "neutral";
}

export function toneForReturn(v: number | null): "pos-strong" | "pos-mild" | "neg-mild" | "neg-strong" | "neutral" {
  if (v === null) return "neutral";
  if (v >= 0.5) return "pos-strong";
  if (v > 0.01) return "pos-mild";
  if (v <= -0.5) return "neg-strong";
  if (v < -0.01) return "neg-mild";
  return "neutral";
}
