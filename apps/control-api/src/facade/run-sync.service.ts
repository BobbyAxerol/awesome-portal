import { createHash } from "node:crypto";
import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import type { Pool } from "pg";
import { ControlApiConfig } from "../config";
import { PortalUser } from "../domain";
import { RunsRepository } from "../repos/runs";
import { RESEARCH_DB_RUNTIME_ROLE } from "../research/contracts";
import { CONTROL_API_CONFIG, CONTROL_API_POOL } from "../tokens";
import { buildPortalUpstreamUrl } from "./proxy.service";

/**
 * P4-I / F17 — the missing run-lifecycle join.
 *
 * The run read model was written exactly once, at creation (QUEUED), and
 * nothing ever ingested completion, the frozen artifact or the methodology
 * claims — so governance eligibility read a stale QUEUED row forever and the
 * create→R1→R2→exit chain could never open on real data. This service
 * re-reads the research service through the same validated upstream origin
 * the facade proxy uses and refreshes the read model with what research
 * actually published. It never invents facts: a failed or partial upstream
 * read leaves the read model untouched and the caller's typed refusal path
 * unchanged (fail-closed exactly as before).
 *
 * The artifact pin: research publishes the frozen `selected_params` object
 * (its producer artifact) but no digest endpoint, so the pin is
 * `sha256(canonical_json(selected_params))` computed over the payload this
 * service received through the authenticated path — the SERVER_PINNED
 * semantics the evidence record already declares. `canonicalJson` sorts
 * object keys recursively so the digest is stable across serializations.
 */
@Injectable()
export class ResearchRunSyncService {
  private readonly logger = new Logger(ResearchRunSyncService.name);

  constructor(
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
    @Inject(RunsRepository) private readonly runs: RunsRepository,
    /** Injectable for tests; defaults to global fetch. */
    @Optional() private readonly fetchImpl: typeof fetch = fetch,
    @Optional() @Inject(CONTROL_API_POOL) private readonly pool?: Pool,
  ) {}

  enabled(): boolean {
    return this.config.FEATURE_PROXY_PORTAL === "true";
  }

  /**
   * Best-effort refresh of one run's read model from the research service.
   * Returns true when the read model was updated with a terminal, artifact-
   * bearing state. All failures are logged and swallowed — the caller's
   * eligibility check remains the single authority and stays fail-closed.
   */
  async refresh(user: PortalUser, workspaceId: string, runId: string): Promise<boolean> {
    if (!this.enabled()) return false;
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(runId)) return false;
    try {
      const existing = await this.runs.findByRunId(runId);
      if (!existing || existing.workspaceId !== workspaceId) return false;
      if (
        ["COMPLETED", "SUCCEEDED", "COMPLETE"].includes(existing.status) &&
        existing.artifactSha256 !== null &&
        existing.methodologyClaimIds.length > 0
      ) {
        return false;
      }
      if (runId.startsWith("rrun_") && this.pool) {
        return await this.refreshDurableRun(user, workspaceId, runId, existing);
      }
      const detail = await this.readJson(`/api/runs/${runId}`, user);
      const status = detail && typeof detail.status === "string" ? detail.status : null;
      if (!detail || !status || !["COMPLETED", "SUCCEEDED", "COMPLETE"].includes(status)) return false;
      const summary = await this.readJson(`/api/runs/${runId}/summary`, user);
      const selected = summary?.selected_params;
      if (!selected || typeof selected !== "object" || Array.isArray(selected)) return false;
      const params = selected as Record<string, unknown>;
      const claims = [params.causality_claim, params.validation_claim]
        .filter((claim): claim is string => typeof claim === "string" && claim.length > 0);
      if (claims.length === 0) return false;
      const artifactSchemaVersion =
        typeof params.artifact_schema_version === "string" ? params.artifact_schema_version
          : typeof detail.artifact_schema_version === "string" ? detail.artifact_schema_version : null;
      await this.runs.upsert({
        runId,
        workspaceId,
        ownerUserId: existing.ownerUserId,
        status,
        protocol: typeof detail.protocol === "string" ? detail.protocol : existing.protocol,
        strategyId: typeof detail.strategy_id === "string" ? detail.strategy_id : existing.strategyId,
        datasetId: typeof detail.dataset_id === "string" ? detail.dataset_id : existing.datasetId,
        sourceCursor: existing.sourceCursor,
        artifactSha256: `sha256:${createHash("sha256").update(canonicalJson(params), "utf8").digest("hex")}`,
        artifactSchemaVersion,
        // Research publishes no separate artifact author; the run owner who
        // commanded the run through the authenticated write path is the
        // creator of record.
        artifactCreatorUserId: existing.artifactCreatorUserId ?? existing.ownerUserId,
        methodologyClaimIds: [...new Set(claims)],
      });
      this.logger.log(JSON.stringify({
        event: "research_run_read_model_refreshed",
        run_id: runId,
        status,
        claims,
      }));
      return true;
    } catch (error) {
      this.logger.warn(JSON.stringify({
        event: "research_run_refresh_failed",
        run_id: runId,
        error_type: error instanceof Error ? error.name : typeof error,
      }));
      return false;
    }
  }

  private async refreshDurableRun(
    user: PortalUser,
    workspaceId: string,
    runId: string,
    existing: Awaited<ReturnType<RunsRepository["findByRunId"]>>,
  ): Promise<boolean> {
    if (!this.pool || !existing) return false;
    interface DurableRunRow {
      alpha_id: string | null;
      requested_by_user_id: string | null;
      protocol: string | null;
      dataset_id: string | null;
      manifest_digest: string | null;
      artifact_schema_version: string | null;
      snapshot_status: string | null;
      mandatory_readiness: string | null;
      bundle_digest: string | null;
      claim_cursor: string | null;
      claim_state: string | null;
    }
    const readRow = async (): Promise<DurableRunRow | null> => {
      const client = await this.pool!.connect();
      try {
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        await client.query(`SET LOCAL ROLE ${RESEARCH_DB_RUNTIME_ROLE}`);
        await client.query(
          `SELECT set_config('research.workspace_id', $1, true),
                  set_config('research.actor_user_id', $2, true)`,
          [workspaceId, user.userId],
        );
        const res = await client.query<DurableRunRow>(
          `SELECT producer.alpha_id,
                  job.requested_by_user_id,
                  preflight.requested_spec->>'protocol' AS protocol,
                  COALESCE(preflight.requested_spec->'data'->>'dataset_id', preflight.requested_spec->'data'->>'symbol') AS dataset_id,
                  artifact.manifest_digest,
                  artifact.schema_version AS artifact_schema_version,
                  snap.snapshot->>'status' AS snapshot_status,
                  snap.snapshot->'readiness'->>'mandatory' AS mandatory_readiness,
                  snap.snapshot->'mandatory_bundle'->>'digest' AS bundle_digest,
                  snap.snapshot->'claim'->>'cursor' AS claim_cursor,
                  snap.snapshot->'claim'->>'state' AS claim_state
             FROM research.run_producers producer
             LEFT JOIN research.jobs job
               ON job.workspace_id = producer.workspace_id AND job.job_id = producer.job_id
             LEFT JOIN research.preflight_manifests preflight
               ON preflight.workspace_id = producer.workspace_id AND preflight.manifest_digest = producer.requested_spec_digest
             LEFT JOIN research.run_progress_snapshots snap
               ON snap.workspace_id = producer.workspace_id AND snap.run_id = producer.run_id
             LEFT JOIN LATERAL (
               SELECT manifest_digest, schema_version
                 FROM research.artifacts
                WHERE workspace_id = producer.workspace_id
                  AND run_id = producer.run_id
                  AND state = 'SEALED'
                ORDER BY (table_kind = 'research_bundle') DESC, artifact_revision DESC, artifact_id ASC
                LIMIT 1
             ) artifact ON TRUE
            WHERE producer.workspace_id = $1 AND producer.run_id = $2
            LIMIT 1`,
          [workspaceId, runId],
        );
        await client.query("COMMIT");
        return res.rows[0] ?? null;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    };
    const row = await readRow();
    if (!row || row.snapshot_status !== "COMPLETED" || row.mandatory_readiness !== "SEALED") {
      return false;
    }
    const digest64 = [row.manifest_digest, row.bundle_digest].find(
      (val): val is string => typeof val === "string" && /^[0-9a-f]{64}$/.test(val),
    );
    if (!digest64) return false;
    const claims = new Set<string>([`claim:sha256:${digest64}`]);
    if (
      row.claim_state === "ISSUED"
      && typeof row.claim_cursor === "string"
      && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,190}$/.test(row.claim_cursor)
    ) {
      claims.add(row.claim_cursor);
    }
    const ownerUserId = existing.ownerUserId || row.requested_by_user_id || user.userId;
    const claimIds = [...claims];
    await this.runs.upsert({
      runId,
      workspaceId,
      ownerUserId,
      status: "COMPLETED",
      protocol: existing.protocol ?? row.protocol ?? null,
      strategyId: existing.strategyId ?? row.alpha_id ?? null,
      datasetId: existing.datasetId ?? row.dataset_id ?? null,
      sourceCursor: existing.sourceCursor,
      artifactSha256: `sha256:${digest64}`,
      artifactSchemaVersion: row.artifact_schema_version ?? existing.artifactSchemaVersion ?? "research.artifact-manifest.v1",
      artifactCreatorUserId: existing.artifactCreatorUserId ?? ownerUserId,
      methodologyClaimIds: claimIds,
    });
    this.logger.log(JSON.stringify({
      event: "research_durable_run_read_model_refreshed",
      run_id: runId,
      claims: claimIds,
    }));
    return true;
  }

  private async readJson(path: string, user: PortalUser): Promise<Record<string, unknown> | null> {
    const url = buildPortalUpstreamUrl(this.config.PORTAL_API_BASE_URL, path, undefined);
    const response = await this.fetchImpl(url, {
      method: "GET",
      headers: {
        accept: "application/json",
        "x-portal-user-id": user.userId,
        "x-portal-username": user.username,
      },
      redirect: "manual",
    });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    return body && typeof body === "object" && !Array.isArray(body)
      ? body as Record<string, unknown> : null;
  }
}

/** Deterministic JSON: object keys sorted recursively, arrays in order. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
