import { Inject, Injectable, Optional } from "@nestjs/common";
import { ControlApiConfig, environmentReadProfileId } from "../config";
import { CONTROL_API_CONFIG, CONTROL_API_POOL } from "../tokens";
import type { Pool } from "pg";
import { withTransaction } from "../db/pool";
import { retainedReview } from "../execution/retained-read-profile";
import { retainedRevision, retainedSnapshot } from "../execution/retained-snapshot";
import { ExecutionProfileProjectionRepository, type ProjectionEnvironment, type ProfileProjectionSnapshot }
  from "../execution/profile-projection.repository";
import { retainedRelationAction } from "../execution/retained-operation-page";
import { ExecutionReadScopeError, ExecutionReadScopes, type AuthorizedExecutionReadScope, type ReadScopePrincipal } from "./read-scope";
import {
  OBSERVED_READ_SCHEMA_VERSION, OBSERVED_THRESHOLDS, ObservedReadError, observedReadResponse,
  type ObservedReadResponse, type ObservedResearchLinkUpsertBody,
} from "./observed-read.contract";
import { computeObservedFigures, type ObservedAccountCensusInput, type ObservedRelationInput } from "./observed-read.figures";
import {
  queryObservedAlphas, queryObservedOverviewSeries, queryObservedPortfolios,
  type ObservedAlphaDetailResponse, type ObservedAlphasResponse, type ObservedOverviewSeriesResponse,
  type ObservedPortfoliosResponse, type ObservedWindow,
} from "./observed-read.analytics";
import {
  queryAlphaDeepAnalytics, queryArchivedAlphas, queryPortfolioDeepAnalytics,
  type ObservedAlphaDeepResponse, type ObservedArchivedAlphasResponse, type ObservedPortfolioDeepResponse,
} from "./observed-read.deep.queries";

const EQUITY_RELATION = "account_equity_snapshots";
const EQUITY_SOURCE = "manager.performance";
const ACCOUNT_RELATION = "accounts";
const ACCOUNT_SOURCE = "manager.accounts";
const fail = (code: ConstructorParameters<typeof ExecutionReadScopeError>[0], status: number): never => {
  throw new ExecutionReadScopeError(code, status);
};

function profileFor(config: ControlApiConfig, environment: ProjectionEnvironment): string {
  const id = environmentReadProfileId(config, environment);
  if (!id) return fail("EXECUTION_READ_AUTHORITY_UNAVAILABLE", 503);
  return id;
}

function equityRelation(snapshot: ProfileProjectionSnapshot): ObservedRelationInput | null {
  const relation = Object.values(snapshot.document.relations)
    .find(item => item.relation === EQUITY_RELATION && item.source_id === EQUITY_SOURCE);
  if (!relation) return null;
  return {
    availability: relation.availability, completeness: relation.completeness, reason_code: relation.reason_code, freshness: relation.freshness,
    window_truncated: relation.window?.truncated === true,
    items: relation.items.map(item => item as unknown as Record<string, unknown>),
  };
}

function accountCensus(snapshot: ProfileProjectionSnapshot): ObservedAccountCensusInput | null {
  const relation = snapshot.document.relations[`${ACCOUNT_SOURCE}:${ACCOUNT_RELATION}`];
  if (!relation) return null;
  return { availability: relation.availability, completeness: relation.completeness, freshness: relation.freshness,
    items: relation.items.map(item => item as unknown as Record<string, unknown>) };
}

type Metadata = Awaited<ReturnType<ExecutionProfileProjectionRepository["snapshotMetadata"]>>;
function sameMetadata(left: Metadata, right: Metadata): boolean {
  if (!left || !right) return left === right;
  return left.payloadDigest === right.payloadDigest && left.projectionEpoch === right.projectionEpoch &&
    left.projectionSequence === right.projectionSequence && left.sourceCatalogueSha256 === right.sourceCatalogueSha256 &&
    left.sourceEpoch === right.sourceEpoch && left.sourceContractRevision === right.sourceContractRevision &&
    left.completeness === right.completeness && left.receivedAt.getTime() === right.receivedAt.getTime() &&
    left.lastSuccessfulRefreshAt.getTime() === right.lastSuccessfulRefreshAt.getTime() &&
    left.sourceAsOf?.getTime() === right.sourceAsOf?.getTime();
}

/**
 * Core-observed overview. It adds NO authorization branch to any existing path:
 *  1. the feature flag (default OFF);
 *  2. the workspace must be in LEGACY_COMPATIBILITY. A SCOPED_V2 workspace (sticky) is refused
 *     with a typed 409 BEFORE any repository call and never falls through to a scoped read;
 *  3. the same authorize/deliver fence the legacy readers use, serving only the LEGACY scope.
 * Numbers come only from the stored profile snapshot; there is no Edge call here.
 */
const ANALYTICS_CACHE_TTL_MS = 2_000;
const ANALYTICS_CACHE_MAX = 64;

@Injectable()
export class ObservedReadService {
  private readonly analyticsCache = new Map<string, { expiresAtMs: number; value: unknown }>();
  private readonly analyticsInflight = new Map<string, Promise<unknown>>();

  constructor(
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
    @Optional() @Inject(ExecutionReadScopes) private readonly scopes?: ExecutionReadScopes,
    @Optional() @Inject(ExecutionProfileProjectionRepository) private readonly repository?: ExecutionProfileProjectionRepository,
    @Optional() @Inject(CONTROL_API_POOL) private readonly controlPool?: Pool,
  ) {}

  /** Test seam only (not a Nest dependency): the wall clock used for staleness. */
  clock: () => number = Date.now;

  enabled(): boolean { return this.config.FEATURE_EXECUTION_OBSERVED_READ === "true"; }

  async overview(principal: ReadScopePrincipal, environment: ProjectionEnvironment): Promise<ObservedReadResponse> {
    if (!this.enabled()) throw new ObservedReadError("EXECUTION_OBSERVED_READ_DISABLED", 404);
    if (!this.scopes || !this.repository) return fail("EXECUTION_READ_AUTHORITY_UNAVAILABLE", 503);
    const mode = await this.scopes.selectionMode(principal);
    if (mode !== "LEGACY_COMPATIBILITY")
      throw new ObservedReadError("EXECUTION_OBSERVED_NOT_AVAILABLE_SCOPED_WORKSPACE", 409);

    const profileId = profileFor(this.config, environment);
    const metadata = await this.repository.snapshotMetadata(principal.workspaceId, environment, profileId);
    const repository = this.repository, scopes = this.scopes;
    const authorize = async (identity: Pick<ProfileProjectionSnapshot, "payloadDigest" | "projectionEpoch" | "sourceCatalogueSha256"> | null) => {
      const result: AuthorizedExecutionReadScope[] = [];
      for (const [source, relation] of [[EQUITY_SOURCE, EQUITY_RELATION], [ACCOUNT_SOURCE, ACCOUNT_RELATION]]) {
        const scope = await scopes.authorize(principal, { environment, profileId }, {
          action: retainedRelationAction(relation!), dataset: {
            dataset_id: `relation:${source}:${relation}`, source_revision: identity?.payloadDigest ?? "SNAPSHOT_NOT_RECORDED",
            projection_generation: identity?.projectionEpoch ?? "PROJECTION_NOT_RECORDED",
            catalogue_revision: identity?.sourceCatalogueSha256 ?? null, window: null,
          },
        });
        if (scope.mode !== "LEGACY_COMPATIBILITY") return fail("EXECUTION_READ_ACCESS_CHANGED", 409);
        result.push(scope);
      }
      return result;
    };
    const fenced = <T>(held: readonly AuthorizedExecutionReadScope[], read: () => Promise<T>, at = 0): Promise<T> =>
      at === held.length ? read() : scopes.deliver(held[at]!, () => fenced(held, read, at + 1));
    const entryScopes = await authorize(metadata);
    return fenced(entryScopes, async () => {
      // One bounded MVCC view for the raw snapshot, its account census and its
      // retained mirror augmentation. Never read a cached derived view beneath
      // a raw digest. withTransaction always rolls back/releases on failure.
      const retained = retainedReview(this.config);
      const captured = await withTransaction(repository.pool, async reader => {
        await reader.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
        await reader.query("SET LOCAL statement_timeout='5000ms'");
        // Existing helpers consume query() only; use the exact RR reader, not
        // the independent pool, for both scalar identity and mirror rows.
        const queryPool = reader as unknown as Pool;
        const revision = retained ? await retainedRevision(queryPool, principal.workspaceId, environment, profileId) : null;
        const current = await repository.snapshotMetadata(principal.workspaceId, environment, profileId, reader);
        if (!sameMetadata(metadata, current)) return fail("EXECUTION_READ_ACCESS_CHANGED", 409);
        const raw = await repository.snapshot(principal.workspaceId, environment, profileId, reader);
        if (current && !raw) return fail("EXECUTION_READ_AUTHORITY_UNAVAILABLE", 503);
        if (raw && (!current || raw.payloadDigest !== current.payloadDigest || raw.projectionEpoch !== current.projectionEpoch ||
            raw.projectionSequence !== current.projectionSequence || raw.sourceCatalogueSha256 !== current.sourceCatalogueSha256))
          return fail("EXECUTION_READ_ACCESS_CHANGED", 409);
        const snapshot = raw && retained
          ? await retainedSnapshot(queryPool, raw, principal.workspaceId, environment, profileId) : raw;
        return { raw, snapshot, revision, metadata: current };
      });
      const { snapshot, raw } = captured;
      if (snapshot && (snapshot.document.workspace_id !== principal.workspaceId ||
          snapshot.document.environment !== environment || snapshot.document.profile_id !== profileId))
        return fail("EXECUTION_READ_ACCESS_CHANGED", 409);
      const servedScopes = await authorize(snapshot);
      return fenced(servedScopes, async () => {
      const now = this.clock();
      const refreshAge = snapshot ? now - snapshot.lastSuccessfulRefreshAt.getTime() : null;
      const refreshStale = refreshAge !== null && refreshAge > OBSERVED_THRESHOLDS.snapshot_refresh_stale_after_ms;
      const snapshotFreshness = !snapshot || refreshAge === null || refreshAge < 0 ? "UNKNOWN" : refreshStale ? "STALE" : "FRESH";
      const computed = computeObservedFigures(snapshot ? equityRelation(snapshot) : null, now, {
        // A retained wrapper is PARTIAL by construction. Only the same MVCC
        // raw source's complete census can prove membership; served quality is
        // preserved separately, never promoted back to COMPLETE/FRESH.
        census: raw ? accountCensus(raw) : null, snapshot_completeness: snapshot?.completeness ?? "UNKNOWN",
        snapshot_freshness: snapshotFreshness,
        cumulative_net_pnl_supported: environment === "paper" && profileId === "PAPER_OKX_SWAP",
      });
      const reasons = [...computed.quality.reasons];
      if (!snapshot) reasons.unshift("SNAPSHOT_NOT_RECORDED");
      if (refreshStale) reasons.push("SNAPSHOT_REFRESH_STALE");
      const body: ObservedReadResponse = {
        schema_version: OBSERVED_READ_SCHEMA_VERSION, surface: "FUND", workspace_id: principal.workspaceId, environment,
        trust: { class: "CORE_OBSERVED_NOT_QUALIFIED", qualified: false, source_confidence: "UNKNOWN",
          label_code: "OBSERVED_BY_CORE_FROM_EDGE_SNAPSHOT", not_ts_qualified: true },
        record_authority: "PORTAL_OBSERVATION", source_authority: "EDGE_SNAPSHOT_VIA_CORE",
        observation_semantics: "BOUNDED_CURRENT_WINDOW", access_mode: "LEGACY_COMPATIBILITY",
        coverage: "WORKSPACE_WHOLE_POPULATION",
        as_of: {
          read_at_ms: now,
          snapshot_source_as_of_ms: snapshot?.sourceAsOf ? snapshot.sourceAsOf.getTime() : null,
          snapshot_received_ms: snapshot ? snapshot.receivedAt.getTime() : null,
          last_refresh_ms: snapshot ? snapshot.lastSuccessfulRefreshAt.getTime() : null,
          oldest_figure_ts_ms: computed.oldest_figure_ts_ms, newest_figure_ts_ms: computed.newest_figure_ts_ms,
        },
        projection: {
          profile_id: profileId, epoch_id: snapshot?.projectionEpoch ?? null,
          sequence: snapshot ? snapshot.projectionSequence : null, payload_digest: snapshot?.payloadDigest ?? null,
          source_catalogue_sha256: snapshot?.sourceCatalogueSha256 ?? null,
        },
        quality: {
          completeness: !snapshot ? "UNRESOLVED" : refreshStale && computed.quality.completeness === "COMPLETE"
            ? "PARTIAL" : computed.quality.completeness,
          freshness: !snapshot ? "UNKNOWN" : refreshStale ? "STALE" : computed.quality.freshness,
          reasons: [...new Set(reasons)].slice(0, 16),
        },
        figures: computed.figures,
        not_published: computed.not_published,
      };
      // Defence in depth: a body that is not exactly the observed contract never leaves the service.
      const parsed = observedReadResponse.parse(body);
      // Fresh scalar confirmation covers raw identity/clocks AND mirror input.
      // It runs inside all authority fences; the genuine final deliver checks
      // still execute after it, including on protected read/parse failures.
      if (retained) {
        const current = await retainedRevision(repository.pool, principal.workspaceId, environment, profileId);
        if (current !== captured.revision) return fail("EXECUTION_READ_ACCESS_CHANGED", 409);
      } else if (!sameMetadata(captured.metadata,
          await repository.snapshotMetadata(principal.workspaceId, environment, profileId))) {
        return fail("EXECUTION_READ_ACCESS_CHANGED", 409);
      }
      return parsed;
      });
    });
  }

  private async runLegacyAnalytics<T>(
    principal: ReadScopePrincipal,
    environment: ProjectionEnvironment,
    cacheKey: string,
    run: (pool: Pool, profileId: string, nowMs: number) => Promise<T>,
  ): Promise<T> {
    if (!this.enabled()) throw new ObservedReadError("EXECUTION_OBSERVED_READ_DISABLED", 404);
    if (!this.scopes || !this.repository) return fail("EXECUTION_READ_AUTHORITY_UNAVAILABLE", 503);
    const mode = await this.scopes.selectionMode(principal);
    if (mode !== "LEGACY_COMPATIBILITY") {
      throw new ObservedReadError("EXECUTION_OBSERVED_NOT_AVAILABLE_SCOPED_WORKSPACE", 409);
    }
    const profileId = profileFor(this.config, environment);
    const metadata = await this.repository.snapshotMetadata(principal.workspaceId, environment, profileId);
    const scope = await this.scopes.authorize(principal, { environment, profileId }, {
      action: retainedRelationAction(EQUITY_RELATION),
      dataset: {
        dataset_id: `relation:${EQUITY_SOURCE}:${EQUITY_RELATION}`,
        source_revision: metadata?.payloadDigest ?? "SNAPSHOT_NOT_RECORDED",
        projection_generation: metadata?.projectionEpoch ?? "PROJECTION_NOT_RECORDED",
        catalogue_revision: metadata?.sourceCatalogueSha256 ?? null,
        window: null,
      },
    });
    if (scope.mode !== "LEGACY_COMPATIBILITY") return fail("EXECUTION_READ_ACCESS_CHANGED", 409);
    return this.scopes.deliver(scope, async () => {
      const scopedKey = [
        cacheKey,
        principal.user.userId,
        principal.workspaceId,
        environment,
        profileId,
        metadata?.payloadDigest ?? "",
        metadata?.projectionEpoch ?? "",
        String(metadata?.projectionSequence ?? 0),
        metadata?.sourceCatalogueSha256 ?? "",
      ].join("|");
      const nowMs = this.clock();
      const cached = this.analyticsCache.get(scopedKey);
      if (cached && cached.expiresAtMs > nowMs) {
        return cached.value as T;
      }
      const inflight = this.analyticsInflight.get(scopedKey);
      if (inflight) {
        return (await inflight) as T;
      }
      const pending = run(this.repository!.pool, profileId, nowMs)
        .then((value) => {
          if (this.analyticsCache.size >= ANALYTICS_CACHE_MAX) {
            const oldestKey = this.analyticsCache.keys().next().value;
            if (oldestKey !== undefined) this.analyticsCache.delete(oldestKey);
          }
          this.analyticsCache.set(scopedKey, { expiresAtMs: nowMs + ANALYTICS_CACHE_TTL_MS, value });
          return value;
        })
        .finally(() => {
          this.analyticsInflight.delete(scopedKey);
        });
      this.analyticsInflight.set(scopedKey, pending);
      return pending;
    });
  }

  async overviewSeries(
    principal: ReadScopePrincipal,
    environment: ProjectionEnvironment,
    window: ObservedWindow,
  ): Promise<ObservedOverviewSeriesResponse> {
    return this.runLegacyAnalytics(principal, environment, `overviewSeries:${window}`, (pool, profileId, nowMs) =>
      queryObservedOverviewSeries(pool, principal.workspaceId, environment, profileId, window, nowMs));
  }

  async portfolios(
    principal: ReadScopePrincipal,
    environment: ProjectionEnvironment,
    window: ObservedWindow,
  ): Promise<ObservedPortfoliosResponse> {
    return this.runLegacyAnalytics(principal, environment, `portfolios:${window}`, (pool, profileId, nowMs) =>
      queryObservedPortfolios(pool, this.controlPool, principal.workspaceId, environment, profileId, window, nowMs));
  }

  async alphas(
    principal: ReadScopePrincipal,
    environment: ProjectionEnvironment,
    window: ObservedWindow,
  ): Promise<ObservedAlphasResponse> {
    return this.runLegacyAnalytics(principal, environment, `alphas:${window}`, async (pool, profileId, nowMs) => {
      const result = await queryObservedAlphas(pool, this.controlPool, principal.workspaceId, environment, profileId, window, nowMs);
      return {
        schema_version: "portal.execution.observed-alphas.v1",
        environment,
        profile_id: profileId,
        window,
        as_of_ms: nowMs,
        s7_sequence: result.s7Sequence,
        source_authority: "EDGE_SNAPSHOT_VIA_CORE",
        alphas: result.items,
      };
    });
  }

  async alphaDetail(
    principal: ReadScopePrincipal,
    environment: ProjectionEnvironment,
    alphaId: string,
    window: ObservedWindow,
  ): Promise<ObservedAlphaDetailResponse> {
    return this.runLegacyAnalytics(principal, environment, `alphaDetail:${alphaId}:${window}`, async (pool, profileId, nowMs) => {
      const result = await queryObservedAlphas(pool, this.controlPool, principal.workspaceId, environment, profileId, window, nowMs, alphaId);
      const item = result.items.find(a => a.alpha_id === alphaId || a.label === alphaId) ?? result.items[0] ?? null;
      return {
        schema_version: "portal.execution.observed-alpha-detail.v1",
        environment,
        profile_id: profileId,
        window,
        as_of_ms: nowMs,
        s7_sequence: result.s7Sequence,
        source_authority: "EDGE_SNAPSHOT_VIA_CORE",
        alpha: item,
        series: item ? (result.seriesByAlpha.get(item.alpha_id) ?? []) : [],
      };
    });
  }

  async alphaDeep(
    principal: ReadScopePrincipal,
    environment: ProjectionEnvironment,
    alphaId: string,
    window: ObservedWindow,
  ): Promise<ObservedAlphaDeepResponse> {
    return this.runLegacyAnalytics(principal, environment, `alphaDeep:${alphaId}:${window}`, (pool, profileId, nowMs) =>
      queryAlphaDeepAnalytics(pool, principal.workspaceId, environment, profileId, alphaId, window, nowMs));
  }

  async portfolioDeep(
    principal: ReadScopePrincipal,
    environment: ProjectionEnvironment,
    portfolioId: string,
    window: ObservedWindow,
  ): Promise<ObservedPortfolioDeepResponse> {
    return this.runLegacyAnalytics(principal, environment, `portfolioDeep:${portfolioId}:${window}`, (pool, profileId, nowMs) =>
      queryPortfolioDeepAnalytics(pool, principal.workspaceId, environment, profileId, portfolioId, window, nowMs));
  }

  async archivedAlphas(
    principal: ReadScopePrincipal,
    allowedEnvs: readonly ProjectionEnvironment[],
  ): Promise<ObservedArchivedAlphasResponse> {
    if (!this.enabled()) throw new ObservedReadError("EXECUTION_OBSERVED_READ_DISABLED", 404);
    if (!this.scopes || !this.repository) return fail("EXECUTION_READ_AUTHORITY_UNAVAILABLE", 503);
    const mode = await this.scopes.selectionMode(principal);
    if (mode !== "LEGACY_COMPATIBILITY") {
      throw new ObservedReadError("EXECUTION_OBSERVED_NOT_AVAILABLE_SCOPED_WORKSPACE", 409);
    }
    return queryArchivedAlphas(this.repository.pool, principal.workspaceId, allowedEnvs, this.clock());
  }

  async getAlphaResearchLink(principal: ReadScopePrincipal, alphaId: string) {
    if (!this.enabled()) throw new ObservedReadError("EXECUTION_OBSERVED_READ_DISABLED", 404);
    if (!this.controlPool) throw new ObservedReadError("EXECUTION_OBSERVED_UNAVAILABLE", 503);
    const res = await this.controlPool.query<{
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
      updated_at: Date;
    }>(
      `SELECT l.execution_alpha_id, l.research_alpha_id, l.research_alpha_version_id,
              l.run_id, l.release_candidate_id, l.r1_approval_id,
              r1.status AS r1_status, l.r2_approval_id, r2.status AS r2_status,
              l.dataset_id, l.backtest_mode, l.summary_json, l.note,
              r.status AS run_status, l.updated_at
       FROM research.execution_alpha_links_v1 l
       LEFT JOIN governance_approval_requests r1
         ON r1.workspace_id = l.workspace_id AND r1.approval_id = l.r1_approval_id AND r1.gate = 'R1'
       LEFT JOIN governance_approval_requests r2
         ON r2.workspace_id = l.workspace_id AND r2.approval_id = l.r2_approval_id AND r2.gate = 'R2'
       LEFT JOIN run_read_models r
         ON r.workspace_id = l.workspace_id AND r.run_id = l.run_id
       WHERE l.workspace_id = $1 AND l.execution_alpha_id = $2
       LIMIT 1`,
      [principal.workspaceId, alphaId],
    );
    const row = res.rows[0] ?? null;
    if (!row) {
      return {
        schema_version: "portal.execution.observed-alpha-research-link.v1",
        execution_alpha_id: alphaId,
        state: "UNLINKED" as const,
        link: null,
      };
    }
    return {
      schema_version: "portal.execution.observed-alpha-research-link.v1",
      execution_alpha_id: row.execution_alpha_id,
      state: "LINKED" as const,
      link: {
        research_alpha_id: row.research_alpha_id,
        research_alpha_version_id: row.research_alpha_version_id,
        run_id: row.run_id,
        run_status: row.run_status,
        release_candidate_id: row.release_candidate_id,
        r1_approval_id: row.r1_approval_id,
        r1_status: row.r1_status,
        r2_approval_id: row.r2_approval_id,
        r2_status: row.r2_status,
        dataset_id: row.dataset_id,
        backtest_mode: row.backtest_mode,
        summary_kpis: row.summary_json ?? {},
        note: row.note,
        updated_at: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
      },
    };
  }

  async upsertAlphaResearchLink(
    principal: ReadScopePrincipal,
    alphaId: string,
    body: ObservedResearchLinkUpsertBody,
  ) {
    if (!this.enabled()) throw new ObservedReadError("EXECUTION_OBSERVED_READ_DISABLED", 404);
    if (!this.controlPool) throw new ObservedReadError("EXECUTION_OBSERVED_UNAVAILABLE", 503);
    await this.controlPool.query(
      `INSERT INTO research.execution_alpha_links_v1 (
         workspace_id, execution_alpha_id, research_alpha_id, research_alpha_version_id,
         run_id, release_candidate_id, r1_approval_id, r2_approval_id,
         dataset_id, backtest_mode, summary_json, note, linked_by_user_id, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, now())
       ON CONFLICT (workspace_id, execution_alpha_id) DO UPDATE SET
         research_alpha_id = COALESCE(EXCLUDED.research_alpha_id, research.execution_alpha_links_v1.research_alpha_id),
         research_alpha_version_id = COALESCE(EXCLUDED.research_alpha_version_id, research.execution_alpha_links_v1.research_alpha_version_id),
         run_id = COALESCE(EXCLUDED.run_id, research.execution_alpha_links_v1.run_id),
         release_candidate_id = COALESCE(EXCLUDED.release_candidate_id, research.execution_alpha_links_v1.release_candidate_id),
         r1_approval_id = COALESCE(EXCLUDED.r1_approval_id, research.execution_alpha_links_v1.r1_approval_id),
         r2_approval_id = COALESCE(EXCLUDED.r2_approval_id, research.execution_alpha_links_v1.r2_approval_id),
         dataset_id = COALESCE(EXCLUDED.dataset_id, research.execution_alpha_links_v1.dataset_id),
         backtest_mode = COALESCE(EXCLUDED.backtest_mode, research.execution_alpha_links_v1.backtest_mode),
         summary_json = CASE WHEN EXCLUDED.summary_json = '{}'::jsonb THEN research.execution_alpha_links_v1.summary_json ELSE EXCLUDED.summary_json END,
         note = COALESCE(EXCLUDED.note, research.execution_alpha_links_v1.note),
         linked_by_user_id = EXCLUDED.linked_by_user_id,
         updated_at = now()`,
      [
        principal.workspaceId,
        alphaId,
        body.research_alpha_id ?? null,
        body.research_alpha_version_id ?? null,
        body.run_id ?? null,
        body.release_candidate_id ?? null,
        body.r1_approval_id ?? null,
        body.r2_approval_id ?? null,
        body.dataset_id ?? null,
        body.backtest_mode ?? null,
        JSON.stringify(body.summary_kpis ?? {}),
        body.note ?? null,
        principal.user.userId,
      ],
    );
    return this.getAlphaResearchLink(principal, alphaId);
  }
}
