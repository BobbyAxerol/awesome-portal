/**
 * The one display-formatting authority for exact source decimals (P4-B / F8).
 *
 * Contract:
 * - the input is the server's exact decimal string; it is NEVER mutated —
 *   `full` always carries the original for hover/copy;
 * - display precision is a per-unit class, not a per-call whim:
 *     money  → class floor 2 dp (USDT-class display scale), cap 8;
 *     qty    → class floor 0, cap = the instrument step precision when the
 *              caller knows it (`dp`), else the value's own scale (cap 8);
 *     pct    → class floor 2, cap 4;
 *     ratio  → class floor 2, cap 4;
 *     count  → integers, no fraction;
 * - trailing zeros are trimmed down to the class floor, never below;
 * - thousands are grouped for readability;
 * - values are never abbreviated (no k/M — the §8 blotter/ledger invariant);
 * - a non-decimal input is returned verbatim (display === full) — a formatter
 *   that throws on live data blanks a screen, and a formatter that invents a
 *   number lies.
 *
 * Rounding to the display cap is half-up on the exact string via BigInt; no
 * float ever touches the value.
 */

export type ExactUnit = "money" | "qty" | "price" | "fee" | "pct" | "ratio" | "count";

export interface ExactDisplay {
  /** Grouped, class-scaled display string. */
  display: string;
  /** The server's exact original, untouched — for title/hover/copy. */
  full: string;
}

const DECIMAL = /^-?\d+(\.\d+)?$/;

const CLASS: Readonly<Record<ExactUnit, { floor: number; cap: number; rescue?: number }>> = {
  /*
   * Money shows at most four decimals — owner, 2026-09-08, after a Fleet column
   * read `123.19605`, `89.3469`, `4,332.5415` and `28,579.6057488` one under
   * the other. Cents and sub-cent fees survive four places; a seven-digit tail
   * is noise that costs the column its alignment.
   *
   * `rescue` is the exception that keeps it honest: a value small enough that
   * four places would round it to zero keeps its own scale instead, up to
   * eight. Printing 0.0000 for a real 0.00001234 would be the null-renders-as
   * -zero failure this surface bans everywhere else.
   */
  money: { floor: 2, cap: 4, rescue: 8 },
  qty: { floor: 0, cap: 8 },
  /*
   * Price and fee (owner directive, 2026-11-27): a figure in a table never outgrows its column, so the DISPLAY is at most eight
   * decimals, trailing zeros trimmed, thousands grouped. The exact string stays in `full` (title, `data-exact`, copy) so nothing is
   * lost. A non-zero value that eight places would print as zero keeps its own scale up to twelve (never 0 for a real number).
   */
  price: { floor: 0, cap: 8, rescue: 12 },
  fee: { floor: 0, cap: 8, rescue: 12 },
  pct: { floor: 2, cap: 4 },
  ratio: { floor: 2, cap: 4 },
  count: { floor: 0, cap: 0 },
};

/** Half-up rounding of an exact decimal string to `dp` places. */
function roundExact(value: string, dp: number): { negative: boolean; integer: string; fraction: string } {
  const negative = value.startsWith("-");
  const [rawInteger, rawFraction = ""] = (negative ? value.slice(1) : value).split(".");
  if (rawFraction.length <= dp) {
    return { negative, integer: rawInteger, fraction: rawFraction.padEnd(dp, "0") };
  }
  const kept = BigInt(rawInteger + rawFraction.slice(0, dp));
  const nextDigit = Number(rawFraction[dp]);
  const rounded = nextDigit >= 5 ? kept + 1n : kept;
  const digits = rounded.toString().padStart(dp + 1, "0");
  return {
    negative,
    integer: dp === 0 ? digits : digits.slice(0, -dp),
    fraction: dp === 0 ? "" : digits.slice(-dp),
  };
}

/** Thousands grouping in one linear pass (the former lookahead regex was quadratic on long digit runs). */
function group(integer: string): string {
  const head = integer.length % 3;
  const parts: string[] = [];
  if (head > 0) parts.push(integer.slice(0, head));
  for (let i = head; i < integer.length; i += 3) parts.push(integer.slice(i, i + 3));
  return parts.join(",");
}

const isZeroValue = (value: string): boolean => /^-?0*(\.0*)?$/.test(value);
const isZeroDisplay = (r: { integer: string; fraction: string }): boolean =>
  /^0*$/.test(r.integer) && /^0*$/.test(r.fraction);

export function formatExact(value: string, unit: ExactUnit = "money", options?: { dp?: number }): ExactDisplay {
  if (!DECIMAL.test(value)) return { display: value, full: value };
  const klass = CLASS[unit];
  const cap = options?.dp !== undefined
    ? Math.max(klass.floor, Math.min(options.dp, 8))
    : unit === "qty"
      ? Math.min((value.split(".")[1] ?? "").length, klass.cap)
      : klass.cap;
  let scale = Math.min((value.split(".")[1] ?? "").length, cap);
  let rounded = roundExact(value, Math.max(scale, klass.floor));
  // A non-zero value must never print as zero. Where the class cap would do
  // that, the value keeps its own scale up to the rescue cap instead.
  if (klass.rescue !== undefined && options?.dp === undefined && isZeroDisplay(rounded) && !isZeroValue(value)) {
    scale = Math.min((value.split(".")[1] ?? "").length, klass.rescue);
    rounded = roundExact(value, Math.max(scale, klass.floor));
  }
  // Trim trailing zeros down to the class floor, never below it.
  let fraction = rounded.fraction;
  while (fraction.length > klass.floor && fraction.endsWith("0")) fraction = fraction.slice(0, -1);
  const zero = /^0+$/.test(rounded.integer) && (fraction === "" || /^0+$/.test(fraction));
  const sign = rounded.negative && !zero ? "-" : "";
  const display = `${sign}${group(rounded.integer.replace(/^0+(?=\d)/, ""))}${fraction ? `.${fraction}` : ""}`;
  return { display, full: value };
}

/** Convenience for a `value ccy` pair; keeps the exact original in `full`. */
export function formatExactMoney(value: string, currency?: string | null, dp?: number): ExactDisplay {
  const base = formatExact(value, "money", dp !== undefined ? { dp } : undefined);
  return currency ? { display: `${base.display} ${currency}`, full: `${base.full}${currency ? ` ${currency}` : ""}` } : base;
}
