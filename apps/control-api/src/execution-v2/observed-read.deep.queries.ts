/**
 * Database query & OKX market-data assembly for Execution Loop V2 Deep Analytics.
 */

import type { Pool } from "pg";
import type { ProjectionEnvironment } from "../execution/profile-projection.repository";
import { OBSERVED_WINDOW_DAYS, type ObservedWindow } from "./observed-read.analytics";
import {
  classifyMarketRegimes,
  computeAlphaDeepAnalysis,
  computeAlphaRegimeDeep,
  computePortfolioDeepAnalysis,
  normalizeOkxInstId,
  sharedOkxCandleCache,
  type AlphaFillInput,
  type AlphaRegimeDeepResult,
  type AlphaDeepAnalysisResult,
  type AlphaSnapshotInput,
  type CandleFetchFn,
  type MarketRegimeModel,
  type OkxCandleBar,
  type PortfolioDeepAnalysisResult,
  type PortfolioMemberInput,
} from "./observed-read.deep";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const ALPHA_PREFIX_RE = /^alpha@v\d+@/;

function stripPrefix(id: string): string {
  return id.replace(ALPHA_PREFIX_RE, "");
}

function candidatesForAlpha(alphaId: string): string[] {
  const bare = stripPrefix(alphaId);
  return [...new Set([alphaId, bare, `alpha@v1@${bare}`])];
}

function n(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const parsed = Number(v);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function parseSnapshotRow(r: { ts: Date; fields: Record<string, unknown> }): AlphaSnapshotInput | null {
  const f = r.fields ?? {};
  const tsMs = r.ts instanceof Date ? r.ts.getTime() : Date.parse(String(f.ts ?? r.ts));
  const equity = n(f.equity);
  if (!Number.isFinite(tsMs) || equity === null) return null;
  return {
    tsMs,
    equity,
    netPnl: n(f.net_pnl),
    grossPnl: n(f.gross_pnl),
    realizedPnl: n(f.realized_pnl),
    unrealizedPnl: n(f.unrealized_pnl),
    feeTotal: n(f.fee_total),
    fundingPnl: n(f.funding_pnl),
    drawdown: n(f.drawdown),
    cashTotal: n(f.cash_total),
    cashFree: n(f.cash_free),
    cashLocked: n(f.cash_locked),
    marginInitial: n(f.margin_initial),
    totalNotional: n(f.total_notional),
  };
}

function parseFillRow(r: { ts: Date; fields: Record<string, unknown> }): AlphaFillInput | null {
  const f = r.fields ?? {};
  const tsMs =
    typeof f.trade_time === "string"
      ? Date.parse(f.trade_time)
      : r.ts instanceof Date
        ? r.ts.getTime()
        : Date.parse(String(r.ts));
  const price = n(f.price);
  const quantity = n(f.quantity);
  const side = typeof f.side === "string" ? f.side : "";
  const instrumentId = typeof f.instrument_id === "string" ? f.instrument_id : "";
  if (!Number.isFinite(tsMs) || price === null || quantity === null || !side || !instrumentId) return null;
  return {
    tsMs,
    instrumentId,
    side,
    price,
    quantity,
    commission: Math.abs(n(f.commission) ?? 0),
    realizedPnl: n(f.realized_pnl),
    liquiditySide: typeof f.liquidity_side === "string" ? f.liquidity_side.toUpperCase() : null,
  };
}

async function fetchCandleMap(
  symbols: readonly string[],
  fromMs: number,
  toMs: number,
  fetcher?: CandleFetchFn,
): Promise<Map<string, OkxCandleBar[]>> {
  const fn: CandleFetchFn =
    fetcher ?? ((instId, bar, from, to) => sharedOkxCandleCache.getCandles(instId, bar, from, to));
  const unique = [...new Set(symbols)].slice(0, 10);
  const entries = await Promise.all(
    unique.map(async (instId) => {
      const bars = await fn(instId, "1H", fromMs, toMs).catch(() => [] as OkxCandleBar[]);
      return [instId, bars] as const;
    }),
  );
  return new Map(entries);
}

export interface ObservedAlphaDeepResponse {
  readonly schema_version: "portal.execution.observed-alpha-deep.v1";
  readonly environment: ProjectionEnvironment;
  readonly profile_id: string;
  readonly window: ObservedWindow;
  readonly as_of_ms: number;
  readonly source_authority: "EDGE_SNAPSHOT_VIA_CORE";
  readonly benchmark: "BTC-USDT-SWAP";
  readonly secondary_benchmark: "ETH-USDT-SWAP";
  readonly alpha_id: string;
  readonly label: string;
  readonly currency: string;
  readonly sample_summary: {
    readonly snapshots: number;
    readonly fills: number;
    readonly aligned_hours: number;
  };
  readonly regime_deep: AlphaRegimeDeepResult;
  readonly deep_analysis: AlphaDeepAnalysisResult;
}

export interface ObservedPortfolioDeepResponse extends PortfolioDeepAnalysisResult {
  readonly schema_version: "portal.execution.observed-portfolio-deep.v1";
  readonly environment: ProjectionEnvironment;
  readonly profile_id: string;
  readonly window: ObservedWindow;
  readonly as_of_ms: number;
  readonly source_authority: "EDGE_SNAPSHOT_VIA_CORE";
  readonly benchmark: "BTC-USDT-SWAP";
  readonly secondary_benchmark: "ETH-USDT-SWAP";
  readonly portfolio_id: string;
  readonly label: string;
  readonly currency: string;
  readonly market_state: MarketRegimeModel["currentState"];
}

export async function queryAlphaDeepAnalytics(
  pool: Pool,
  workspaceId: string,
  environment: ProjectionEnvironment,
  profileId: string,
  alphaId: string,
  window: ObservedWindow,
  nowMs: number,
  candleFetcher?: CandleFetchFn,
): Promise<ObservedAlphaDeepResponse> {
  const windowDays = OBSERVED_WINDOW_DAYS[window];
  const since = new Date(nowMs - windowDays * DAY_MS);
  const stageUpper = environment.toUpperCase();
  const candidates = candidatesForAlpha(alphaId);

  const [fleetRes, snapsRes, fillsRes] = await Promise.all([
    pool.query<{
      alpha_id: string;
      alpha_label: string;
      deployments: Array<{ account_id?: string; currency?: string; portfolio_id?: string }>;
      allocations: Array<{ currency?: string }>;
    }>(
      `SELECT alpha_id, alpha_label, deployments, allocations
       FROM execution_alpha_fleet_projection
       WHERE workspace_id = $1 AND stages @> $2::jsonb
         AND (alpha_id = ANY($3::text[]) OR alpha_label = ANY($3::text[]))
       LIMIT 1`,
      [workspaceId, JSON.stringify([stageUpper]), candidates],
    ),
    pool.query<{ ts: Date; fields: Record<string, unknown> }>(
      `SELECT ts, fields
       FROM execution_durable_mirror_range_rows
       WHERE workspace_id = $1 AND environment = $2 AND profile_id = $3
         AND relation_key = 'manager.performance:account_equity_snapshots'
         AND ts >= $4
         AND strategy_id = ANY($5::text[])
       ORDER BY ts ASC`,
      [workspaceId, environment, profileId, since, candidates],
    ),
    pool.query<{ ts: Date; fields: Record<string, unknown> }>(
      `SELECT ts, fields
       FROM execution_durable_mirror_range_rows
       WHERE workspace_id = $1 AND environment = $2 AND profile_id = $3
         AND relation_key = 'manager.fills:fills'
         AND (strategy_id = ANY($4::text[]) OR fields->>'strategy_id' = ANY($4::text[]))
       ORDER BY ts ASC`,
      [workspaceId, environment, profileId, candidates],
    ),
  ]);

  const fleet = fleetRes.rows[0];
  const resolvedAlphaId = fleet?.alpha_id ?? alphaId;
  const label = stripPrefix(fleet?.alpha_label ?? resolvedAlphaId);
  const currency = fleet?.deployments?.[0]?.currency ?? fleet?.allocations?.[0]?.currency ?? "USDT";

  const snapshots = snapsRes.rows
    .map(parseSnapshotRow)
    .filter((s): s is AlphaSnapshotInput => s !== null);
  const fills = fillsRes.rows
    .map(parseFillRow)
    .filter((f): f is AlphaFillInput => f !== null);

  let earliestMs = nowMs - 14 * DAY_MS;
  if (snapshots.length > 0) earliestMs = Math.min(earliestMs, snapshots[0]!.tsMs);
  if (fills.length > 0) earliestMs = Math.min(earliestMs, fills[0]!.tsMs);
  const candleFromMs = earliestMs - 48 * HOUR_MS;

  const instCounts = new Map<string, number>();
  for (const f of fills) {
    const okx = normalizeOkxInstId(f.instrumentId);
    if (okx) instCounts.set(okx, (instCounts.get(okx) ?? 0) + 1);
  }
  const tradedInsts = [...instCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([id]) => id);

  const candlesByInst = await fetchCandleMap(
    ["BTC-USDT-SWAP", "ETH-USDT-SWAP", ...tradedInsts],
    candleFromMs,
    nowMs,
    candleFetcher,
  );
  const market = classifyMarketRegimes(candlesByInst.get("BTC-USDT-SWAP") ?? []);
  const regimeDeep = computeAlphaRegimeDeep(snapshots, market);
  const deepAnalysis = computeAlphaDeepAnalysis(snapshots, fills, candlesByInst, nowMs);

  return {
    schema_version: "portal.execution.observed-alpha-deep.v1",
    environment,
    profile_id: profileId,
    window,
    as_of_ms: nowMs,
    source_authority: "EDGE_SNAPSHOT_VIA_CORE",
    benchmark: "BTC-USDT-SWAP",
    secondary_benchmark: "ETH-USDT-SWAP",
    alpha_id: resolvedAlphaId,
    label,
    currency,
    sample_summary: {
      snapshots: snapshots.length,
      fills: fills.length,
      aligned_hours: regimeDeep.alignedHours,
    },
    regime_deep: regimeDeep,
    deep_analysis: deepAnalysis,
  };
}

export async function queryPortfolioDeepAnalytics(
  pool: Pool,
  workspaceId: string,
  environment: ProjectionEnvironment,
  profileId: string,
  portfolioId: string,
  window: ObservedWindow,
  nowMs: number,
  candleFetcher?: CandleFetchFn,
): Promise<ObservedPortfolioDeepResponse> {
  const windowDays = OBSERVED_WINDOW_DAYS[window];
  const since = new Date(nowMs - windowDays * DAY_MS);
  const stageUpper = environment.toUpperCase();

  const [pfRes, fleetRes, allocRes] = await Promise.all([
    pool.query<{ portfolio_id: string; name: string; base_currency: string }>(
      `SELECT portfolio_id, name, base_currency
       FROM execution_portfolio_projection
       WHERE workspace_id = $1 AND portfolio_id = $2
       LIMIT 1`,
      [workspaceId, portfolioId],
    ),
    pool.query<{
      alpha_id: string;
      alpha_label: string;
      portfolios: Array<{ portfolio_id?: string }>;
      deployments: Array<{
        portfolio_id?: string;
        account_id?: string;
        allocation?: string;
        balance_total?: string;
        stage?: string;
      }>;
      allocations: Array<{ currency?: string; value?: string }>;
    }>(
      `SELECT alpha_id, alpha_label, portfolios, deployments, allocations
       FROM execution_alpha_fleet_projection
       WHERE workspace_id = $1 AND stages @> $2::jsonb
       ORDER BY alpha_id ASC`,
      [workspaceId, JSON.stringify([stageUpper])],
    ),
    pool.query<{ strategy_id: string | null; portfolio_id: string | null; fields: Record<string, unknown> }>(
      `SELECT strategy_id, portfolio_id, fields
       FROM execution_durable_mirror_current_entities
       WHERE workspace_id = $1 AND environment = $2 AND profile_id = $3
         AND relation_key = 'manager.portfolios:portfolio_allocations'`,
      [workspaceId, environment, profileId],
    ),
  ]);

  const pfMeta = pfRes.rows[0];
  const allocByStrat = new Map<string, number>();
  for (const r of allocRes.rows) {
    const val = n(r.fields?.allocated_capital);
    if (r.strategy_id && val !== null) {
      allocByStrat.set(r.strategy_id, val);
      allocByStrat.set(stripPrefix(r.strategy_id), val);
    }
  }

  const membersMeta: Array<{
    alphaId: string;
    label: string;
    allocatedCapital: number | null;
    candidates: Set<string>;
    accounts: Set<string>;
  }> = [];

  for (const row of fleetRes.rows) {
    const inPortfolios = row.portfolios?.some((p) => p.portfolio_id === portfolioId) ?? false;
    const depsInPf = (row.deployments ?? []).filter((d) => d.portfolio_id === portfolioId);
    if (!inPortfolios && depsInPf.length === 0) continue;

    const dep = depsInPf[0] ?? row.deployments?.[0];
    const allocFromDep = n(dep?.allocation);
    const balFromDep = n(dep?.balance_total);
    const allocFromTable = allocByStrat.get(row.alpha_id) ?? allocByStrat.get(stripPrefix(row.alpha_id)) ?? null;
    const alloc =
      allocFromTable !== null && allocFromTable > 0
        ? allocFromTable
        : allocFromDep !== null && allocFromDep > 0
          ? allocFromDep
          : balFromDep;

    const candidates = new Set(candidatesForAlpha(row.alpha_id));
    const accounts = new Set<string>();
    for (const d of depsInPf) {
      if (d.account_id) accounts.add(d.account_id);
    }

    membersMeta.push({
      alphaId: row.alpha_id,
      label: stripPrefix(row.alpha_label ?? row.alpha_id),
      allocatedCapital: alloc,
      candidates,
      accounts,
    });
  }

  const allStratCandidates = [...new Set(membersMeta.flatMap((m) => [...m.candidates]))];
  const allAccounts = [...new Set(membersMeta.flatMap((m) => [...m.accounts]))];

  let snapRows: Array<{ strategy_id: string | null; account_id: string | null; ts: Date; fields: Record<string, unknown> }> = [];
  if (allStratCandidates.length > 0 || allAccounts.length > 0) {
    const snapQuery = await pool.query<{
      strategy_id: string | null;
      account_id: string | null;
      ts: Date;
      fields: Record<string, unknown>;
    }>(
      `SELECT strategy_id, account_id, ts, fields
       FROM execution_durable_mirror_range_rows
       WHERE workspace_id = $1 AND environment = $2 AND profile_id = $3
         AND relation_key = 'manager.performance:account_equity_snapshots'
         AND ts >= $4
         AND (strategy_id = ANY($5::text[]) OR account_id = ANY($6::text[]))
       ORDER BY ts ASC`,
      [workspaceId, environment, profileId, since, allStratCandidates, allAccounts],
    );
    snapRows = snapQuery.rows;
  }

  const snapsByAlpha = new Map<string, AlphaSnapshotInput[]>();
  for (const m of membersMeta) snapsByAlpha.set(m.alphaId, []);

  let earliestMs = nowMs - 14 * DAY_MS;
  for (const r of snapRows) {
    const parsed = parseSnapshotRow(r);
    if (!parsed) continue;
    if (parsed.tsMs < earliestMs) earliestMs = parsed.tsMs;
    const sid = r.strategy_id ?? (typeof r.fields?.strategy_id === "string" ? r.fields.strategy_id : null);
    const aid = r.account_id ?? (typeof r.fields?.account_id === "string" ? r.fields.account_id : null);
    for (const m of membersMeta) {
      if ((sid && m.candidates.has(sid)) || (aid && m.accounts.has(aid))) {
        snapsByAlpha.get(m.alphaId)!.push(parsed);
        break;
      }
    }
  }

  const memberInputs: PortfolioMemberInput[] = membersMeta.map((m) => ({
    alphaId: m.alphaId,
    label: m.label,
    allocatedCapital: m.allocatedCapital,
    snapshots: snapsByAlpha.get(m.alphaId) ?? [],
  }));

  const candlesByInst = await fetchCandleMap(
    ["BTC-USDT-SWAP", "ETH-USDT-SWAP"],
    earliestMs - 48 * HOUR_MS,
    nowMs,
    candleFetcher,
  );
  const market = classifyMarketRegimes(candlesByInst.get("BTC-USDT-SWAP") ?? []);
  const deep = computePortfolioDeepAnalysis(memberInputs, market, candlesByInst);

  return {
    schema_version: "portal.execution.observed-portfolio-deep.v1",
    environment,
    profile_id: profileId,
    window,
    as_of_ms: nowMs,
    source_authority: "EDGE_SNAPSHOT_VIA_CORE",
    benchmark: "BTC-USDT-SWAP",
    secondary_benchmark: "ETH-USDT-SWAP",
    portfolio_id: portfolioId,
    label: pfMeta?.name ?? portfolioId,
    currency: pfMeta?.base_currency ?? "USDT",
    market_state: market.currentState,
    ...deep,
  };
}

export interface ObservedArchivedDeployment {
  readonly deployment_id: string;
  readonly stage: string;
  readonly environment: ProjectionEnvironment;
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

function stageToEnv(stage: unknown): ProjectionEnvironment | null {
  if (typeof stage !== "string") return null;
  const up = stage.trim().toUpperCase();
  if (up === "PAPER") return "paper";
  if (up === "SANDBOX") return "sandbox";
  if (up === "LIVE" || up === "CANARY") return "live";
  return null;
}

function asStr(v: unknown): string | null {
  if (typeof v === "string" && v.trim() !== "") return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

export async function queryArchivedAlphas(
  pool: Pool,
  workspaceId: string,
  allowedEnvs: readonly ProjectionEnvironment[],
  nowMs = Date.now(),
): Promise<ObservedArchivedAlphasResponse> {
  const allowedSet = new Set<ProjectionEnvironment>(allowedEnvs);
  if (allowedSet.size === 0) {
    return {
      schema_version: "portal.execution.observed-archived-alphas.v1",
      as_of_ms: nowMs,
      count: 0,
      items: [],
    };
  }

  const scopeId = `${workspaceId}:all`;
  const res = await pool.query<{
    alpha_id: string;
    alpha_label: string;
    version: string;
    stage: string;
    health: string;
    owner: string | null;
    deployments: Array<Record<string, unknown>> | null;
  }>(
    `SELECT alpha_id, alpha_label, version, stage, health, owner, deployments
       FROM execution_alpha_fleet_projection
      WHERE scope_id = $1
        AND (deployments::text ILIKE '%ARCHIVED%' OR UPPER(stage) = 'ARCHIVED')
      ORDER BY alpha_id ASC`,
    [scopeId],
  );

  const items: ObservedArchivedAlpha[] = [];
  for (const row of res.rows) {
    const rawDeps = Array.isArray(row.deployments) ? row.deployments : [];
    const archivedDeps: ObservedArchivedDeployment[] = [];
    let activeCount = 0;

    for (const d of rawDeps) {
      const stateUp = typeof d.state === "string" ? d.state.trim().toUpperCase() : "";
      if (stateUp !== "ARCHIVED") {
        activeCount += 1;
        continue;
      }
      const env = stageToEnv(d.stage ?? row.stage);
      if (!env || !allowedSet.has(env)) continue;
      archivedDeps.push({
        deployment_id: asStr(d.deployment_id) ?? `${row.alpha_id}:${env}`,
        stage: asStr(d.stage) ?? row.stage,
        environment: env,
        venue: asStr(d.venue),
        account_id: asStr(d.account_id),
        portfolio_id: asStr(d.portfolio_id),
        portfolio_name: asStr(d.portfolio_name),
        currency: asStr(d.currency) ?? "USDT",
        net_pnl: asStr(d.net_pnl),
        realized_pnl: asStr(d.realized_pnl),
        unrealized_pnl: asStr(d.unrealized_pnl),
        balance_total: asStr(d.balance_total),
        allocation: asStr(d.allocation),
        state: "ARCHIVED",
        updated_at: asStr(d.updated_at),
      });
    }

    if (archivedDeps.length === 0) continue;

    archivedDeps.sort((a, b) => (Date.parse(b.updated_at ?? "") || 0) - (Date.parse(a.updated_at ?? "") || 0));
    const latestArchivedAt = archivedDeps[0]?.updated_at ?? null;

    items.push({
      alpha_id: row.alpha_id,
      alpha_label: row.alpha_label,
      label: stripPrefix(row.alpha_label || row.alpha_id),
      version: row.version,
      owner: row.owner ?? null,
      stage: archivedDeps[0]?.stage ?? row.stage,
      health: row.health,
      archived_at: latestArchivedAt,
      active_deployment_count: activeCount,
      deployments: archivedDeps,
    });
  }

  items.sort((a, b) => {
    const dt = (Date.parse(b.archived_at ?? "") || 0) - (Date.parse(a.archived_at ?? "") || 0);
    return dt !== 0 ? dt : a.alpha_id.localeCompare(b.alpha_id);
  });

  return {
    schema_version: "portal.execution.observed-archived-alphas.v1",
    as_of_ms: nowMs,
    count: items.length,
    items,
  };
}
