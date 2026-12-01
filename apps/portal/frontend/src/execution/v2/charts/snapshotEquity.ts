/**
 * Snapshot-backed equity series from projected `account_equity_snapshots` /
 * `portfolio_equity_snapshots` rows already carried on resource envelopes.
 *
 * Honest display rules (non-negotiable):
 * - Every equity figure stays a lossless decimal string (JS numbers are rejected
 *   as unreadable; missing/null points become `{ t, v: null }`, never 0).
 * - Never sums or merges across currencies, accounts or environments.
 * - Never fabricates TWR, return, NAV or drawdown from snapshots.
 * - Requires at least 2 drawable points to form a line; fewer returns no series
 *   so the caller keeps its honest unavailable state.
 */
import { readDecimal } from "../boundary";
import { plainReason } from "../plainReason";
import { readUtcEpochMs, type UtcEpochMs } from "../../screenDataContract";
import type { SeriesPoint } from "./types";

export interface SnapshotEquityOptions {
  /** Restrict to one account id when specified (Account 360). */
  accountId?: string | null;
  /** Restrict to one currency when specified (case-insensitive). */
  currency?: string | null;
  /** Restrict to one environment (`paper` | `sandbox` | `live`) when rows carry `mode` or `book`. */
  environment?: "paper" | "sandbox" | "live" | null;
  /** Source relation name printed in the partial-state disclosure. */
  sourceName?: string;
  /** Row property holding the plotted decimal string (defaults to `"equity"`). */
  valueField?: string;
  /** Boundary decimal unit for `valueField` (defaults to `"money"`). */
  valueUnit?: "money" | "pct";
}

export interface SnapshotEquitySeries {
  id: string;
  label: string;
  accountId: string | null;
  currency: string | null;
  points: readonly SeriesPoint[];
  unreadable: number;
  duplicates: number;
  undated: number;
  asOfMs: UtcEpochMs | null;
  sourceName: string;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function instantMs(row: Record<string, unknown>): UtcEpochMs | null {
  for (const key of ["ts_ms", "ts", "created_at"] as const) {
    const raw = row[key];
    if (typeof raw === "number") {
      const parsed = readUtcEpochMs(raw);
      if (parsed !== null) return parsed;
    } else if (typeof raw === "string" && raw.trim().length > 0) {
      const ms = Date.parse(raw);
      if (!Number.isNaN(ms)) {
        const parsed = readUtcEpochMs(ms);
        if (parsed !== null) return parsed;
      }
    }
  }
  return null;
}

/**
 * Partition raw snapshot rows by `(account/deployment/portfolio id, currency)` and
 * build chronological, lossless `SeriesPoint[]` for every partition with >= 2
 * drawable points.
 */
export function snapshotEquitySeries(
  rows: readonly Record<string, unknown>[] | undefined | null,
  options: SnapshotEquityOptions = {},
): readonly SnapshotEquitySeries[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const sourceName = options.sourceName ?? "account_equity_snapshots";
  const valueField = options.valueField ?? "equity";
  const valueUnit = options.valueUnit ?? "money";
  const wantAccount = options.accountId ? options.accountId.trim() : null;
  const wantCurrency = options.currency ? options.currency.trim().toUpperCase() : null;
  const wantEnv = options.environment ? options.environment.toLowerCase() : null;

  const groups = new Map<string, { id: string; label: string; accountId: string | null; currency: string | null; rows: Record<string, unknown>[] }>();

  for (const row of rows) {
    if (row === null || typeof row !== "object") continue;
    const rowAccount = text(row.account_id);
    if (wantAccount !== null && rowAccount !== null && rowAccount !== wantAccount) continue;
    const rowMode = (text(row.mode) ?? text(row.book))?.toLowerCase() ?? null;
    if (wantEnv !== null && rowMode !== null && rowMode !== wantEnv) continue;
    const rowCurrency = text(row.currency);
    if (wantCurrency !== null && rowCurrency !== null && rowCurrency.toUpperCase() !== wantCurrency) continue;
    if (wantCurrency !== null && rowCurrency === null) continue;

    const id = rowAccount ?? text(row.deployment_id) ?? text(row.portfolio_id) ?? "snapshot";
    const label = rowAccount ?? text(row.deployment_id) ?? (text(row.portfolio_id) ? `Portfolio ${text(row.portfolio_id)}` : "Observed equity");
    const key = `${id}|${rowCurrency ?? ""}`;
    const existing = groups.get(key);
    if (existing) existing.rows.push(row);
    else groups.set(key, { id, label, accountId: rowAccount, currency: rowCurrency, rows: [row] });
  }

  const out: SnapshotEquitySeries[] = [];
  for (const group of groups.values()) {
    const dated: { t: UtcEpochMs; row: Record<string, unknown>; at: number }[] = [];
    group.rows.forEach((row, at) => {
      const t = instantMs(row);
      if (t !== null) dated.push({ t, row, at });
    });
    const undated = group.rows.length - dated.length;
    dated.sort((a, b) => a.t - b.t || a.at - b.at);
    const unique: typeof dated = [];
    let duplicates = 0;
    for (const item of dated) {
      if (unique.length > 0 && unique[unique.length - 1]!.t === item.t) {
        unique[unique.length - 1] = item;
        duplicates += 1;
      } else {
        unique.push(item);
      }
    }

    let unreadable = 0;
    let drawable = 0;
    const points: SeriesPoint[] = unique.map(({ t, row }) => {
      const raw = row[valueField];
      if (raw === undefined || raw === null) return { t, v: null };
      if (readDecimal(raw, { unit: valueUnit }) === null) {
        unreadable += 1;
        return { t, v: null };
      }
      drawable += 1;
      return { t, v: raw as string };
    });

    if (drawable < 2) continue;
    const asOfMs = unique[unique.length - 1]?.t ?? null;
    out.push({
      id: group.id,
      label: group.label,
      accountId: group.accountId,
      currency: group.currency,
      points,
      unreadable,
      duplicates,
      undated,
      asOfMs,
      sourceName,
    });
  }

  return out.sort((a, b) => (a.currency ?? "").localeCompare(b.currency ?? "") || a.id.localeCompare(b.id));
}

/** Honest partial-state disclosure for a snapshot-backed fallback chart. */
export function snapshotPartialReason(
  exactReadReason: string | null,
  series: Pick<SnapshotEquitySeries, "sourceName" | "unreadable" | "duplicates" | "undated">,
): string {
  const parts: string[] = [
    `Observed snapshot equity from ${series.sourceName} (not TS-qualified).`,
  ];
  if (exactReadReason) {
    const readable = plainReason(exactReadReason).text.replace(/[.\s]+$/, "");
    if (readable) parts.push(`Exact mirror series unavailable: ${readable}.`);
  }
  if (series.unreadable > 0) parts.push(`${series.unreadable} ${series.unreadable === 1 ? "snapshot had" : "snapshots had"} an unreadable equity value.`);
  if (series.duplicates > 0) parts.push(`${series.duplicates} ${series.duplicates === 1 ? "snapshot shared" : "snapshots shared"} a timestamp (later kept).`);
  if (series.undated > 0) parts.push(`${series.undated} ${series.undated === 1 ? "snapshot had" : "snapshots had"} no readable time.`);
  return parts.join(" ");
}
