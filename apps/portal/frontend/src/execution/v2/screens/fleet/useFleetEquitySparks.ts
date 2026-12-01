/**
 * The Equity 30D sparkline of the FLEET-READ table, per alpha, from the Portal's own daily equity closes (`GET /alphas/equity-sparklines`,
 * account_equity_snapshots summed per strategy and day). One read per environment; a row draws a line only when exactly ONE environment
 * published a series for that alpha, so two books are never drawn as one. An alpha with no series, a series of one point, a read that failed
 * or an environment that does not exist is a typed absence for that row: no flat line, no made-up point.
 */
import { useEffect, useState } from "react";

import type { ExecutionApi } from "../../../api/ports";

export type SparkEnvironment = "paper" | "sandbox" | "live";
export type EquitySpark =
  | { kind: "series"; values: readonly string[]; environment: SparkEnvironment }
  | { kind: "absent"; reason: string };

const DECIMAL = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const ALL: readonly SparkEnvironment[] = ["paper", "sandbox", "live"];

/** Format finite JS numbers cleanly without scientific notation (`1e-7` -> `"0.0000001"`). */
function plainNumberText(n: number): string | null {
  if (!Number.isFinite(n)) return null;
  if (Object.is(n, -0) || n === 0) return "0";
  const raw = String(n);
  if (!/[eE]/.test(raw)) return raw;
  const match = /^(-?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(raw);
  if (!match) return null;
  const [, sign = "", intPart = "", fracPart = "", expStr = "0"] = match;
  const digits = `${intPart}${fracPart}`;
  const exp = Number(expStr) - fracPart.length;
  if (exp >= 0) return `${sign}${digits}${"0".repeat(exp)}`;
  const pos = digits.length + exp;
  if (pos > 0) return `${sign}${digits.slice(0, pos)}.${digits.slice(pos)}`.replace(/\.?0+$/, "");
  return `${sign}0.${"0".repeat(-pos)}${digits}`.replace(/0+$/, "") || "0";
}

/** `lens` is the environments the table is narrowed to; `null` means every environment (each read apart). */
export function useFleetEquitySparks(
  api: ExecutionApi, enabled: boolean, environments: readonly SparkEnvironment[] | null,
): { settled: boolean; byAlpha: ReadonlyMap<string, EquitySpark> } {
  const wanted = environments ?? ALL;
  const signature = wanted.join("|");
  const [state, setState] = useState<{ signature: string; reads: ReadonlyMap<SparkEnvironment, Record<string, readonly number[]> | string> } | null>(null);

  useEffect(() => {
    if (!enabled || typeof api.getEquitySparklines !== "function") return;
    const controller = new AbortController();
    const scoped = api.withReadSignal?.(controller.signal) ?? api;
    let cancelled = false;
    void Promise.all(wanted.map(async (environment) => {
      try {
        const result = await scoped.getEquitySparklines(environment);
        return [environment, result.ok ? result.value : result.reason] as const;
      } catch {
        return [environment, "PORTAL_READ_FAILED"] as const;
      }
    })).then((entries) => { if (!cancelled) setState({ signature, reads: new Map(entries) }); });
    return () => { cancelled = true; controller.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, enabled, signature]);

  if (state === null || state.signature !== signature) return { settled: false, byAlpha: new Map() };
  const byAlpha = new Map<string, EquitySpark>();
  const alphaIds = new Set<string>();
  for (const read of state.reads.values()) if (typeof read !== "string") for (const id of Object.keys(read)) alphaIds.add(id);
  for (const id of alphaIds) {
    const found = [...state.reads.entries()].flatMap(([environment, read]) => (typeof read !== "string" && read[id] !== undefined ? [{ environment, points: read[id]! }] : []));
    if (found.length !== 1) { byAlpha.set(id, { kind: "absent", reason: "SERIES_IN_MORE_THAN_ONE_ENVIRONMENT" }); continue; }
    const values = found[0]!.points.map(plainNumberText);
    byAlpha.set(id, values.length > 1 && values.every((value): value is string => value !== null && DECIMAL.test(value))
      ? { kind: "series", values, environment: found[0]!.environment }
      : { kind: "absent", reason: "SERIES_TOO_SHORT_OR_NOT_DECIMAL" });
  }
  return { settled: true, byAlpha };
}
