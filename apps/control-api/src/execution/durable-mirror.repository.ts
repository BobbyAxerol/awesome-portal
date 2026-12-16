import { createHash, randomUUID } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { Pool, PoolClient } from "pg";
import { ControlApiConfig, querySigningKeys } from "../config";
import { retainedReview } from "./retained-read-profile";
import { CONTROL_API_CONFIG, EXECUTION_DATA_POOL } from "../tokens";
import { KeysetCursorCodec, queryFingerprint } from "../query";
import {
  DurableMirrorCommitInput,
  DurableMirrorCommitResult,
  DurableMirrorConflictSummary,
  DurableMirrorIntegrity,
  DurableMirrorIntegrityFinding,
  DurableMirrorScope,
  DurableMirrorWriter,
} from "./durable-mirror.contract";
import { ProjectionRelation, ProjectionRow, ProjectionScalar } from "./profile-projection.repository";
import { projectionScopeSql } from "../execution-v2/read-projection";
import { assertExecutionReadScope, ExecutionReadScopeError, scopeReadPopulation,
  type AuthorizedExecutionReadScope } from "../execution-v2/read-scope";

type MirrorState = "AVAILABLE" | "PARTIAL" | "UNAVAILABLE";
function assertMirrorScope(authority:AuthorizedExecutionReadScope,scope:DurableMirrorScope,relation:string){
  assertExecutionReadScope(authority);
  if(authority.workspaceId!==scope.workspaceId||authority.environment!==scope.environment||authority.profileId!==scope.profileId)
    throw new ExecutionReadScopeError("EXECUTION_READ_SCOPE_REQUIRED");
  if(authority.mode!=="SCOPED_V2")return;
  const binding=scopeReadPopulation(authority).binding;
  if(!binding||![`subject-activity:${relation}`,`history:${relation}`,`financial:${relation}`].includes(binding.dataset_id))
    throw new ExecutionReadScopeError("EXECUTION_READ_SCOPE_REQUIRED");
}
type ResourceKind = "strategy" | "deployment" | "account" | "portfolio" | "binding";
type MirrorObservation = NonNullable<DurableMirrorCurrentPage["observation"]> & { reason_code: string | null };

interface RangeCandidate {
  relationKey: string;
  rowId: string;
  ts: string;
  strategyId: string | null;
  deploymentId: string | null;
  accountId: string | null;
  portfolioId: string | null;
  bindingId: string | null;
  digest: string;
  fields: Record<string, ProjectionScalar>;
}

interface RangeConflict {
  relationKey: string;
  rowId: string;
  existingDigest: string;
  incomingDigest: string;
  existingTs: Date | null;
  incomingTs: string;
  inBatchDuplicate: boolean;
}

const DURABLE_MIRROR_PRUNE_INTERVAL_MS = 600_000;
const RANGE_INSERT_CHUNK_SIZE = 1_000;

interface RangeGap {
  relationKey: string;
  reasonCode: "EDS06_RANGE_ROW_ID_MISSING" | "EDS06_RANGE_TIMESTAMP_MISSING";
}

export interface DurableMirrorCurrentPage {
  schema_version: "portal.execution.durable-mirror-current.v1";
  state: MirrorState;
  reason_code: string | null;
  revision: {
    read_model_revision: string;
    projection_epoch: string;
    projection_sequence: number;
    payload_digest: string;
    /** Null only for retained pre-EDS-11R3 mirror batches. */
    source_catalogue_sha256: string | null;
    received_at: string;
  } | null;
  observation: {
    availability: "AVAILABLE" | "UNAVAILABLE";
    completeness: "COMPLETE" | "PARTIAL" | "UNKNOWN";
    freshness: "FRESH" | "AGING" | "STALE" | "UNKNOWN";
    as_of: string | null;
  } | null;
  rows: Array<{ entity_key: string; fields: Record<string, ProjectionScalar> }>;
  next_cursor: string | null;
}

export interface DurableMirrorRangePage {
  schema_version: "portal.execution.durable-mirror-range.v1";
  state: MirrorState;
  reason_code: string | null;
  revision: {
    read_model_revision: string;
    projection_epoch: string;
    projection_sequence: number;
    payload_digest: string;
    /** Null only for retained pre-EDS-11R3 mirror batches. */
    source_catalogue_sha256: string | null;
    received_at: string;
  } | null;
  observation: {
    availability: "AVAILABLE" | "UNAVAILABLE";
    completeness: "COMPLETE" | "PARTIAL" | "UNKNOWN";
    freshness: "FRESH" | "AGING" | "STALE" | "UNKNOWN";
    as_of: string | null;
  } | null;
  /**
   * Exact Portal-retained coverage for the accepted scope.  This is not a
   * source-total or an event-history claim: Manager-v2 only proves bounded
   * retained decision/snapshot pages.
   */
  coverage: {
    retained_total: string | null;
    oldest_available_at: string | null;
    newest_available_at: string | null;
  };
  rows: Array<{ row_id: string; ts: string; fields: Record<string, ProjectionScalar> }>;
  next_cursor: string | null;
}

const RANGE_RELATIONS: Readonly<Record<string, { idField: string; timestampField: string }>> = {
  "manager.performance:performance_snapshots": { idField: "id", timestampField: "ts" },
  "manager.performance:account_equity_snapshots": { idField: "id", timestampField: "ts" },
  "manager.performance:portfolio_equity_snapshots": { idField: "id", timestampField: "ts" },
  "manager.fills:fills": { idField: "fill_id", timestampField: "trade_time" },
  "manager.risk:risk_grants": { idField: "risk_grant_id", timestampField: "created_at" },
  "manager.risk:sizing_decisions": { idField: "decision_id", timestampField: "created_at" },
};

/**
 * Current-entity relations a subject read may page in time order, with the
 * field that orders them.
 *
 * Orders are mirrored as current entities, not as range rows, so they have no
 * `ts` column of their own — the order is read out of the published field the
 * projection catalogue already names as this relation's ladder timestamp. Kept
 * deliberately narrow: this is not a generic "sort any relation by any field".
 */
const SUBJECT_CURRENT_RELATIONS: Readonly<Record<string, { timestampField: string }>> = {
  "manager.orders:orders": { timestampField: "updated_at" },
};

/** The promoted entity columns a subject read may filter on. Never interpolated from a request. */
const SUBJECT_ENTITY_COLUMNS: Readonly<Record<string, string>> = {
  strategy_id: "strategy_id",
  account_id: "account_id",
};

/**
 * Where a subject-readable relation's rows live, and how to order them.
 *
 * Every identifier below comes from these two checked-in tables — never from a
 * request — so the SQL that embeds them cannot be steered by a caller.
 */
function subjectStorageShape(relationKey: string, retained = false):
  | { kind: "RANGE"; table: string; rowIdColumn: string; tsExpression: string }
  | { kind: "CURRENT"; table: string; rowIdColumn: string; tsExpression: string; timestampField: string }
  | null {
  if (retained && (RANGE_RELATIONS[relationKey] || SUBJECT_CURRENT_RELATIONS[relationKey])) {
    return {kind:"RANGE",table:"execution_timeseries_history",rowIdColumn:"row_id",tsExpression:"ts"};
  }
  if (RANGE_RELATIONS[relationKey]) {
    return {
      kind: "RANGE",
      table: retained ? "execution_timeseries_history" : "execution_durable_mirror_range_rows",
      rowIdColumn: "row_id",
      tsExpression: "ts",
    };
  }
  const current = SUBJECT_CURRENT_RELATIONS[relationKey];
  if (current) {
    return {
      kind: "CURRENT",
      table: "execution_durable_mirror_current_entities",
      rowIdColumn: "entity_key",
      tsExpression: `(fields->>'${current.timestampField}')::timestamptz`,
      timestampField: current.timestampField,
    };
  }
  return null;
}

/** A promoted subject column; only an intentionally absent filter returns null. */
function subjectEntityColumn(entity: { field: string; value: string } | null | undefined): string | null {
  if (!entity) return null;
  // A supplied but unsupported filter must never degrade into an unfiltered
  // read or coverage count. Inherited names such as `constructor` are not
  // promoted columns, either. Only an intentionally absent entity is broad.
  if (typeof entity.field !== "string" || !Object.hasOwn(SUBJECT_ENTITY_COLUMNS, entity.field) ||
      typeof entity.value !== "string") throw new ExecutionReadScopeError("EXECUTION_READ_SCOPE_REQUIRED");
  return SUBJECT_ENTITY_COLUMNS[entity.field]!;
}

/**
 * A published timestamp that Postgres can cast. The mirror stores `fields`
 * exactly as the source published them, and a row whose timestamp is not a
 * timestamp must be skipped rather than abort the page — the same rule the
 * projection worker applies before it admits a ladder row.
 */
const CASTABLE_TIMESTAMP = "^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ]";

const CURRENT_KEY_FIELDS: Readonly<Record<string, readonly string[]>> = {
  "manager.strategies:strategies": ["strategy_id"],
  "manager.deployments:strategy_deployments": ["deployment_id"],
  "manager.accounts:accounts": ["account_id"],
  "manager.accounts:account_balances": ["account_id", "currency"],
  "manager.portfolios:portfolios": ["portfolio_id"],
  "manager.portfolios:portfolio_allocations": ["allocation_id"],
  "manager.positions:positions_v2": ["position_id"],
  "manager.reconciliation:reconciliation_findings": ["finding_id"],
  "manager.venue-accounts:venue_accounts": ["venue_account_id"],
  "manager.accounts:broker_account_sync_effective": ["sync_id"],
  "manager.sessions:execution_sessions": ["execution_session_id"],
  "manager.orders:orders": ["order_id"],
  "manager.conditional-orders:conditional_order_groups": ["group_id"],
  "manager.conditional-orders:conditional_order_group_legs": ["group_id", "leg_id"],
  // Existing generated declared-PK operations, current observations only.
  "manager.current.order-brackets:order_brackets": ["bracket_group_id"],
  "manager.current.order-bracket-legs:order_bracket_legs": ["leg_id"],
  // Declared source PK; technical observation, not a business-resource grant.
  "manager.current.service-heartbeats:service_heartbeats": ["service_name"],
  "manager.command-journal:command_journal": ["command_id"],
  "manager.accounts:margin_balances": ["account_id", "instrument_id", "currency"],
  "manager.accounts:account_sync_effective": ["sync_id"],
  // Exact generated declared-PK aliases; retained observations, not history proof.
  "manager.current.account-sync-current-state:account_sync_current_state": ["account_id"],
  "manager.current.account-sync-snapshots:account_sync_snapshots": ["sync_id"],
  "manager.current.account-policies:account_policies": ["account_policy_id"],
  "manager.current.risk-profiles:risk_profiles": ["strategy_id", "mode", "venue", "instrument_id"],
};

/** Strategy-wide default risk profiles publish `instrument_id: null` or `""` as a genuine key component. */
const NULL_OR_EMPTY_ALLOWED_KEY_FIELDS: Readonly<Record<string, ReadonlySet<string>>> = {
  "manager.current.risk-profiles:risk_profiles": new Set(["instrument_id"]),
};

/** Return every range and current-entity relation key recognized by the Durable Mirror writer. */
export function durableMirrorKnownRelationKeys(): readonly string[] {
  return [...new Set([...Object.keys(RANGE_RELATIONS), ...Object.keys(CURRENT_KEY_FIELDS)])].sort();
}

@Injectable()
export class ExecutionDurableMirrorRepository implements DurableMirrorWriter {
  private readonly logger = new Logger(ExecutionDurableMirrorRepository.name);
  private readonly cursorCodec: KeysetCursorCodec;
  private readonly lastPruneAtMs = new Map<string, number>();

  constructor(
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
    @Inject(EXECUTION_DATA_POOL) private readonly pool: Pool,
  ) {
    this.cursorCodec = new KeysetCursorCodec({
      activeKeyId: config.QUERY_CURSOR_ACTIVE_KEY_ID,
      keys: querySigningKeys(config),
      ttlSeconds: config.QUERY_CURSOR_TTL_SECONDS,
    });
  }

  async commitAcceptedProjection(
    client: PoolClient,
    input: DurableMirrorCommitInput,
  ): Promise<DurableMirrorCommitResult> {
    if (this.config.FEATURE_EXECUTION_DURABLE_MIRROR !== "true") return { outcome: "DISABLED" };

    const batchId = randomUUID();
    const revisionId = randomUUID();
    const scope = scopeFromDocument(input.document);
    const observations = relationObservations(input.document);
    const rangeCollection = rangeCandidates(input.document, input.retainedRangeRows);
    const conflicts = await this.findRangeConflicts(client, scope, rangeCollection.rows);

    await client.query(
      `INSERT INTO execution_durable_mirror_batches
         (batch_id,workspace_id,environment,profile_id,source_contract_revision,source_catalogue_sha256,source_epoch,
          source_cursor_digest,source_as_of,received_at,completeness,projection_epoch,
          projection_sequence,payload_digest,read_model_revision,relation_count,state)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::uuid,$13,$14,$15::uuid,$16,'PENDING')`,
      [batchId, scope.workspaceId, scope.environment, scope.profileId,
        input.document.source_contract_revision, input.document.source_catalogue_sha256 ?? null,
        input.sourceEpoch, digest(input.sourceCursor), input.sourceAsOf, input.receivedAt,
        input.completeness, input.projectionEpoch, input.projectionSequence,
        input.payloadDigest, revisionId, observations.length],
    );
    await this.insertObservations(client, batchId, scope, input.receivedAt, observations);
    for (const gap of rangeCollection.gaps) {
      await this.insertGap(client, batchId, scope, gap.relationKey, null, gap.reasonCode, input.receivedAt);
    }

    if (conflicts.length > 0) {
      const conflictSummary = summarizeConflicts(conflicts);
      const canSupersedeSimulated =
        scope.environment !== "live" &&
        this.config.EXECUTION_DURABLE_MIRROR_SIMULATED_SUPERSEDE === "true" &&
        conflicts.every(
          (conflict) =>
            !conflict.inBatchDuplicate &&
            conflict.existingTs !== null &&
            Date.parse(conflict.incomingTs) > conflict.existingTs.getTime(),
        );

      await this.insertNewConflicts(
        client,
        batchId,
        scope,
        conflicts,
        "EDS06_EXACT_RANGE_DIGEST_CONFLICT",
        input.receivedAt,
      );

      if (!canSupersedeSimulated) {
        await this.insertRevision(client, {
          revisionId, batchId, scope, input, state: "QUARANTINED", current: false,
        });
        await client.query(
          `UPDATE execution_durable_mirror_batches
              SET state='QUARANTINED', committed_at=$2
            WHERE batch_id=$1::uuid`,
          [batchId, input.receivedAt],
        );
        return {
          outcome: "QUARANTINED",
          reasonCode: "EDS09B_DURABLE_OBSERVATION_QUARANTINED",
          conflictSummary,
        };
      }

      this.logger.warn(JSON.stringify({
        event: "execution_durable_mirror_simulated_range_superseded",
        reason_code: "EDS06_SIMULATED_RANGE_SUPERSEDED",
        detection_basis: "id_ts_pair",
        environment: scope.environment,
        profile_id: scope.profileId,
        superseded_count: conflicts.length,
        relations: conflictSummary.relations,
      }));
    }

    const supersededKeys = new Set(
      conflicts.map((conflict) => `${conflict.relationKey}\u0000${conflict.rowId}`),
    );
    await this.insertRevision(client, {
      revisionId, batchId, scope, input, state: "COMMITTED", current: false,
    });
    await this.upsertCurrentEntities(client, batchId, revisionId, scope, input.document, input.receivedAt);
    await this.insertRangeRows(client, batchId, scope, rangeCollection.rows, input.receivedAt, supersededKeys);
    await this.upsertContinuations(client, batchId, revisionId, scope, input, input.receivedAt);
    await client.query(
      `UPDATE execution_durable_mirror_revisions
          SET is_current=false
        WHERE workspace_id=$1 AND environment=$2 AND profile_id=$3
          AND read_model_revision <> $4::uuid AND is_current=true`,
      [scope.workspaceId, scope.environment, scope.profileId, revisionId],
    );
    await client.query(
      `UPDATE execution_durable_mirror_revisions
          SET is_current=true
        WHERE read_model_revision=$1::uuid`,
      [revisionId],
    );
    await client.query(
      `UPDATE execution_durable_mirror_batches
          SET state='COMMITTED', committed_at=$2
        WHERE batch_id=$1::uuid`,
      [batchId, input.receivedAt],
    );
    await this.safePruneExpiredAuditData(client, scope, input.receivedAt);
    return { outcome: "COMMITTED" };
  }

  /**
   * Server-side, relation-bound current read. This is intentionally not a
   * browser route; later BFFs may consume it only after their own auth/scope
   * contract is accepted.
   */
  async currentPage(input: DurableMirrorScope & {
    relationKey: string;
    limit?: number;
    after?: string | null;
  }): Promise<DurableMirrorCurrentPage> {
    return this.stableRead(async (client) => {
    const revision = await this.currentRevision(client, input);
    if (!revision) return emptyCurrent("EDS06_MIRROR_NOT_READY");
    const observation = await this.observationForCurrentRevision(client, input, revision.read_model_revision, input.relationKey);
    if (!observation) return emptyCurrent("EDS06_RELATION_NOT_MIRRORED", revision);
    if (observation.availability === "UNAVAILABLE") {
      return emptyCurrent(observation.reason_code ?? "EDS06_RELATION_UNAVAILABLE", revision, observation);
    }
    const limit = pageLimit(input.limit);
    const cursorContext = currentCursorContext(input, limit);
    const boundary = input.after
      ? this.cursorCodec.decode(input.after, {
        resourceId: "execution-durable-current-v1",
        workspaceId: input.workspaceId,
        direction: "after",
        queryFingerprint: cursorContext,
        boundarySize: 1,
      })
      : null;
    const result = await client.query<{ entity_key: string; fields: Record<string, ProjectionScalar> }>(
      `SELECT entity_key, fields
         FROM execution_durable_mirror_current_entities
        WHERE workspace_id=$1 AND environment=$2 AND profile_id=$3 AND relation_key=$4
          AND last_read_model_revision=$5::uuid
          ${boundary ? "AND entity_key > $6" : ""}
        ORDER BY entity_key ASC
        LIMIT $${boundary ? 7 : 6}`,
      boundary
        ? [input.workspaceId, input.environment, input.profileId, input.relationKey, revision.read_model_revision, String(boundary[0]), limit + 1]
        : [input.workspaceId, input.environment, input.profileId, input.relationKey, revision.read_model_revision, limit + 1],
    );
    const rows = result.rows.slice(0, limit);
    const nextCursor = result.rows.length > limit && rows.length > 0
      ? this.cursorCodec.encode({
        resource_id: "execution-durable-current-v1",
        workspace_id: input.workspaceId,
        direction: "after",
        query_fingerprint: cursorContext,
        boundary: [rows.at(-1)!.entity_key],
      })
      : null;
    return {
      schema_version: "portal.execution.durable-mirror-current.v1",
      state: observation.completeness === "PARTIAL" ? "PARTIAL" : "AVAILABLE",
      reason_code: observation.completeness === "PARTIAL" ? "EDS06_CURRENT_RELATION_PARTIAL" : null,
      revision,
      observation,
      rows,
      next_cursor: nextCursor,
    };
    });
  }

  /** Range reads use exact (timestamp,row-id) keysets and one declared resource dimension. */
  /**
   * A subject's rows out of the mirror, newest first, on the same `(ts, rowId)`
   * keyset the retained-history reader used.
   *
   * This exists because the mirror migration left one half undone: the worker
   * stops writing `execution_timeseries_history` as soon as
   * `FEATURE_EXECUTION_DURABLE_MIRROR` is on, while the subject reader kept
   * reading it — so every subject read answered AUTHORITATIVE_EMPTY while the
   * rows sat in the mirror. Matching the old signature and return shape keeps
   * the caller's Portal-signed cursor, coverage and envelope untouched.
   *
   * Two storage shapes, one contract: fills are range rows with a real `ts`
   * column and a `(strategy_id, ts, row_id)` index; orders are current
   * entities keyed by `entity_key`, ordered by their published timestamp.
   */
  async subjectRows(
    scope: DurableMirrorScope,
    relationKey: string,
    query: {
      entity?: { field: string; value: string } | null;
      after?: { ts: string; rowId: string } | null;
      limit: number;
      authorizedScope?: AuthorizedExecutionReadScope;
    },
    reader?: PoolClient,
  ): Promise<{ rows: Array<{ rowId: string; ts: string; fields: Record<string, ProjectionScalar> }>; hasMore: boolean }> {
    const shape = subjectStorageShape(relationKey, retainedReview(this.config));
    if (!shape) return { rows: [], hasMore: false };
    const values: unknown[] = [scope.workspaceId, scope.environment, scope.profileId, relationKey];
    const conditions = ["workspace_id=$1", "environment=$2", "profile_id=$3", "relation_key=$4"];
    if(query.authorizedScope){
      assertMirrorScope(query.authorizedScope,scope,relationKey);
      const predicate=projectionScopeSql(query.authorizedScope,"fields",values.length+1);
      conditions.push(predicate.sql);values.push(...predicate.values);
    }
    const entityColumn = subjectEntityColumn(query.entity);
    if (entityColumn) {
      values.push(query.entity!.value);
      conditions.push(`${shape.table === "execution_timeseries_history" ? `fields->>'${entityColumn}'` : entityColumn} = $${values.length}`);
    }
    if (shape.kind === "CURRENT") conditions.push(`fields->>'${shape.timestampField}' ~ '${CASTABLE_TIMESTAMP}'`);
    if (query.after) {
      values.push(query.after.ts, query.after.rowId);
      conditions.push(`(${shape.tsExpression}, ${shape.rowIdColumn}) < ($${values.length - 1}::timestamptz, $${values.length})`);
    }
    values.push(query.limit + 1);
    const result = await (reader??this.pool).query<{ row_id: string; ts: string; fields: Record<string, ProjectionScalar> }>(
      `SELECT ${shape.rowIdColumn} AS row_id,
              to_char(${shape.tsExpression} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.${query.authorizedScope?.mode==="SCOPED_V2"?"US":"MS"}"Z"') AS ts,
              fields
         FROM ${shape.table}
        WHERE ${conditions.join(" AND ")}
        ORDER BY ${shape.tsExpression} DESC, ${shape.rowIdColumn} DESC
        LIMIT $${values.length}`,
      values,
    );
    return {
      rows: result.rows.slice(0, query.limit).map((row) => ({ rowId: row.row_id, ts: row.ts, fields: row.fields })),
      hasMore: result.rows.length > query.limit,
    };
  }

  /** The subject's retained coverage in the mirror, on the same contract as the rows above. */
  async scopedSubjectRead(scope:DurableMirrorScope,relationKey:string,
    query:{entity?:{field:string;value:string}|null;after?:{ts:string;rowId:string}|null;limit:number;authorizedScope:AuthorizedExecutionReadScope}) {
    return this.stableRead(async reader=>{
      await reader.query("SET LOCAL statement_timeout='5000ms'");
      const page=await this.subjectRows(scope,relationKey,query,reader);
      const coverage=await this.subjectCoverage(scope,relationKey,query.entity,query.authorizedScope,reader);
      return {page,coverage};
    });
  }

  async subjectCoverage(
    scope: DurableMirrorScope,
    relationKey: string,
    entity: { field: string; value: string } | null = null,
    authorizedScope?: AuthorizedExecutionReadScope,
    reader?: PoolClient,
  ): Promise<{ rowCount: number; oldestTs: string | null; newestTs: string | null }> {
    const shape = subjectStorageShape(relationKey, retainedReview(this.config));
    if (!shape) return { rowCount: 0, oldestTs: null, newestTs: null };
    const values: unknown[] = [scope.workspaceId, scope.environment, scope.profileId, relationKey];
    const conditions = ["workspace_id=$1", "environment=$2", "profile_id=$3", "relation_key=$4"];
    if(authorizedScope){
      assertMirrorScope(authorizedScope,scope,relationKey);
      const predicate=projectionScopeSql(authorizedScope,"fields",values.length+1);
      conditions.push(predicate.sql);values.push(...predicate.values);
    }
    const entityColumn = subjectEntityColumn(entity);
    if (entityColumn) {
      values.push(entity!.value);
      conditions.push(`${shape.table === "execution_timeseries_history" ? `fields->>'${entityColumn}'` : entityColumn} = $${values.length}`);
    }
    if (shape.kind === "CURRENT") conditions.push(`fields->>'${shape.timestampField}' ~ '${CASTABLE_TIMESTAMP}'`);
    const result = await (reader??this.pool).query<{ row_count: string; oldest_ts: string | null; newest_ts: string | null }>(
      `SELECT count(*)::text AS row_count,
              to_char(min(${shape.tsExpression}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS oldest_ts,
              to_char(max(${shape.tsExpression}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS newest_ts
         FROM ${shape.table}
        WHERE ${conditions.join(" AND ")}`,
      values,
    );
    const row = result.rows[0];
    return { rowCount: Number(row?.row_count ?? 0), oldestTs: row?.oldest_ts ?? null, newestTs: row?.newest_ts ?? null };
  }

  async rangePage(input: DurableMirrorScope & {
    relationKey: string;
    resource?: { kind: ResourceKind; id: string };
    from?: string | null;
    to?: string | null;
    limit?: number;
    after?: string | null;
    authorizedScope?: AuthorizedExecutionReadScope;
  }): Promise<DurableMirrorRangePage> {
    return this.stableRead(async (client) => {
    const revision = await this.currentRevision(client, input);
    if (!revision) return emptyRange("EDS06_MIRROR_NOT_READY");
    let observation = await this.observationForCurrentRevision(client, input, revision.read_model_revision, input.relationKey);
    const retained = retainedReview(this.config);
    const table = retained ? "execution_timeseries_history" : "execution_durable_mirror_range_rows";
    if (retained) {
      if(input.authorizedScope)assertMirrorScope(input.authorizedScope,input,input.relationKey);
      const predicate=input.authorizedScope?projectionScopeSql(input.authorizedScope,"fields",5):{sql:"TRUE",values:[]};
      const captured = await client.query(`SELECT 1 FROM execution_timeseries_history
        WHERE workspace_id=$1 AND environment=$2 AND profile_id=$3 AND relation_key=$4 AND ${predicate.sql} LIMIT 1`,
        [input.workspaceId,input.environment,input.profileId,input.relationKey,...predicate.values]);
      if (captured.rowCount) observation = {availability:"AVAILABLE",reason_code:"UDB_RETAINED_OBSERVATION_NOT_CURRENT_SOURCE",
        freshness:"STALE",completeness:"PARTIAL",as_of:observation?.as_of??null};
    }
    if (!observation) return emptyRange("EDS06_RELATION_NOT_MIRRORED", revision);
    if (observation.availability === "UNAVAILABLE") {
      return emptyRange(observation.reason_code ?? "EDS06_RELATION_UNAVAILABLE", revision, observation);
    }
    const limit = pageLimit(input.limit);
    const range = checkedTimeRange(input.from ?? null, input.to ?? null);
    const resource = input.resource ? checkedResource(input.resource) : null;
    if(input.authorizedScope)assertMirrorScope(input.authorizedScope,input,input.relationKey);
    const baseCursorContext = rangeCursorContext(input, limit, resource, range);
    const cursorContext=input.authorizedScope?createHash("sha256").update(baseCursorContext).update(input.authorizedScope.fingerprint).digest("hex"):baseCursorContext;
    const boundary = input.after
      ? this.cursorCodec.decode(input.after, {
        resourceId: `execution-durable-range-v1:${input.relationKey}`,
        workspaceId: input.workspaceId,
        direction: "after",
        queryFingerprint: cursorContext,
        boundarySize: 2,
      })
      : null;
    const values: unknown[] = [input.workspaceId, input.environment, input.profileId, input.relationKey];
    const where = ["workspace_id=$1", "environment=$2", "profile_id=$3", "relation_key=$4"];
    if(input.authorizedScope){
      const predicate=projectionScopeSql(input.authorizedScope,"fields",values.length+1);
      where.push(predicate.sql);values.push(...predicate.values);
    }
    if (range.from) { values.push(range.from); where.push(`ts >= $${values.length}::timestamptz`); }
    if (range.to) { values.push(range.to); where.push(`ts ${input.authorizedScope?.mode==="SCOPED_V2"?"<":"<="} $${values.length}::timestamptz`); }
    if (resource) { values.push(resource.id); where.push(`${retained ? `fields->>'${resource.column}'` : resource.column}=$${values.length}`); }
    const coverage = await client.query<{
      retained_total: string;
      oldest_available_at: Date | null;
      newest_available_at: Date | null;
    }>(
      `SELECT count(*)::text AS retained_total,min(ts) AS oldest_available_at,max(ts) AS newest_available_at
         FROM ${table}
        WHERE ${where.join(" AND ")}`,
      values,
    );
    if (boundary) {
      values.push(String(boundary[0]), String(boundary[1]));
      where.push(`(ts, row_id) > ($${values.length - 1}::timestamptz, $${values.length})`);
    }
    values.push(limit + 1);
    const result = await client.query<{ row_id: string; ts: Date; fields: Record<string, ProjectionScalar> }>(
      `SELECT row_id, ts, fields
         FROM ${table}
        WHERE ${where.join(" AND ")}
        ORDER BY ts ASC, row_id ASC
        LIMIT $${values.length}`,
      values,
    );
    const rows = result.rows.slice(0, limit).map((row) => ({
      row_id: row.row_id,
      ts: row.ts.toISOString(),
      fields: row.fields,
    }));
    const nextCursor = result.rows.length > limit && rows.length > 0
      ? this.cursorCodec.encode({
        resource_id: `execution-durable-range-v1:${input.relationKey}`,
        workspace_id: input.workspaceId,
        direction: "after",
        query_fingerprint: cursorContext,
        boundary: [rows.at(-1)!.ts, rows.at(-1)!.row_id],
      })
      : null;
    return {
      schema_version: "portal.execution.durable-mirror-range.v1",
      state: observation.completeness === "PARTIAL" ? "PARTIAL" : "AVAILABLE",
      reason_code: observation.completeness === "PARTIAL" ? "EDS06_RANGE_RELATION_PARTIAL" : null,
      revision,
      observation,
      coverage: {
        retained_total: coverage.rows[0]?.retained_total ?? "0",
        oldest_available_at: coverage.rows[0]?.oldest_available_at?.toISOString() ?? null,
        newest_available_at: coverage.rows[0]?.newest_available_at?.toISOString() ?? null,
      },
      rows,
      next_cursor: nextCursor,
    };
    });
  }

  async compareCurrentDocument(input: { document: DurableMirrorCommitInput["document"] }): Promise<{
    state: "MATCH" | "MISMATCH" | "NOT_READY";
    relation_keys: string[];
  }> {
    return this.stableRead(async (client) => {
    const scope = scopeFromDocument(input.document);
    const revision = await this.currentRevision(client, scope);
    if (!revision) return { state: "NOT_READY", relation_keys: Object.keys(input.document.relations).sort() };
    const observed = await client.query<{ relation_key: string; source_relation_digest: string }>(
      `SELECT relation_key, source_relation_digest
         FROM execution_durable_mirror_observations
        WHERE batch_id=(SELECT batch_id FROM execution_durable_mirror_revisions WHERE read_model_revision=$1::uuid)`,
      [revision.read_model_revision],
    );
    const expected = new Map(Object.entries(input.document.relations)
      .map(([key, relation]) => [key, digest(relation)]));
    const mismatches = observed.rows
      .filter((row) => expected.get(row.relation_key) !== row.source_relation_digest)
      .map((row) => row.relation_key);
    for (const key of expected.keys()) {
      if (!observed.rows.some((row) => row.relation_key === key)) mismatches.push(key);
    }
    return { state: mismatches.length === 0 ? "MATCH" : "MISMATCH", relation_keys: [...new Set(mismatches)].sort() };
    });
  }

  private async findRangeConflicts(
    client: PoolClient,
    scope: DurableMirrorScope,
    rows: readonly RangeCandidate[],
  ): Promise<RangeConflict[]> {
    const conflicts: RangeConflict[] = [];
    const seen = new Map<string, RangeCandidate>();
    for (const row of rows) {
      const key = `${row.relationKey}\u0000${row.rowId}`;
      const duplicate = seen.get(key);
      if (duplicate && duplicate.digest !== row.digest) {
        conflicts.push({
          relationKey: row.relationKey,
          rowId: row.rowId,
          existingDigest: duplicate.digest,
          incomingDigest: row.digest,
          existingTs: null,
          incomingTs: row.ts,
          inBatchDuplicate: true,
        });
      }
      seen.set(key, row);
    }

    const byRelation = new Map<string, Map<string, RangeCandidate>>();
    for (const row of seen.values()) {
      let bucket = byRelation.get(row.relationKey);
      if (!bucket) {
        bucket = new Map();
        byRelation.set(row.relationKey, bucket);
      }
      bucket.set(row.rowId, row);
    }

    for (const [relationKey, candidates] of byRelation.entries()) {
      const rowIds = [...candidates.keys()];
      if (rowIds.length === 0) continue;
      const existing = await client.query<{ row_id: string; source_row_digest: string; ts: Date }>(
        `SELECT row_id, source_row_digest, ts
           FROM execution_durable_mirror_range_rows
          WHERE workspace_id=$1 AND environment=$2 AND profile_id=$3
            AND relation_key=$4 AND row_id = ANY($5::text[])
          ORDER BY row_id ASC
          FOR KEY SHARE`,
        [scope.workspaceId, scope.environment, scope.profileId, relationKey, rowIds],
      );
      for (const dbRow of existing.rows) {
        const candidate = candidates.get(dbRow.row_id);
        if (candidate && dbRow.source_row_digest !== candidate.digest) {
          conflicts.push({
            relationKey,
            rowId: candidate.rowId,
            existingDigest: dbRow.source_row_digest,
            incomingDigest: candidate.digest,
            existingTs: dbRow.ts,
            incomingTs: candidate.ts,
            inBatchDuplicate: false,
          });
        }
      }
    }
    return dedupeConflicts(conflicts);
  }

  private async insertNewConflicts(
    client: PoolClient,
    batchId: string,
    scope: DurableMirrorScope,
    conflicts: readonly RangeConflict[],
    reasonCode: string,
    detectedAt: Date,
  ): Promise<void> {
    if (conflicts.length === 0) return;

    const byRelation = new Map<string, string[]>();
    for (const conflict of conflicts) {
      const list = byRelation.get(conflict.relationKey) ?? [];
      list.push(conflict.rowId);
      byRelation.set(conflict.relationKey, list);
    }

    const existingTuples = new Set<string>();
    for (const [relationKey, rowIds] of byRelation.entries()) {
      const uniqueRowIds = [...new Set(rowIds)];
      const existing = await client.query<{
        row_id: string;
        existing_digest: string;
        incoming_digest: string;
      }>(
        `SELECT DISTINCT row_id, existing_digest, incoming_digest
           FROM execution_durable_mirror_conflicts
          WHERE workspace_id=$1 AND environment=$2 AND profile_id=$3
            AND relation_key=$4 AND reason_code=$5 AND row_id = ANY($6::text[])`,
        [scope.workspaceId, scope.environment, scope.profileId, relationKey, reasonCode, uniqueRowIds],
      );
      for (const row of existing.rows) {
        existingTuples.add(`${relationKey}\u0000${row.row_id}\u0000${row.existing_digest}\u0000${row.incoming_digest}`);
      }
    }

    const freshConflicts = conflicts.filter((conflict) => {
      const key = `${conflict.relationKey}\u0000${conflict.rowId}\u0000${conflict.existingDigest}\u0000${conflict.incomingDigest}`;
      return !existingTuples.has(key);
    });
    if (freshConflicts.length === 0) return;

    for (let offset = 0; offset < freshConflicts.length; offset += RANGE_INSERT_CHUNK_SIZE) {
      const chunk = freshConflicts.slice(offset, offset + RANGE_INSERT_CHUNK_SIZE);
      const records = chunk.map((conflict) => ({
        conflict_id: randomUUID(),
        relation_key: conflict.relationKey,
        row_id: conflict.rowId,
        existing_digest: conflict.existingDigest,
        incoming_digest: conflict.incomingDigest,
      }));
      await client.query(
        `INSERT INTO execution_durable_mirror_conflicts
           (conflict_id,batch_id,workspace_id,environment,profile_id,relation_key,row_id,
            existing_digest,incoming_digest,reason_code,detected_at)
         SELECT entry.conflict_id::uuid, $1::uuid, $2, $3, $4, entry.relation_key, entry.row_id,
                entry.existing_digest, entry.incoming_digest, $5, $6
           FROM jsonb_to_recordset($7::jsonb) AS entry(
             conflict_id text,
             relation_key text,
             row_id text,
             existing_digest text,
             incoming_digest text
           )`,
        [batchId, scope.workspaceId, scope.environment, scope.profileId, reasonCode, detectedAt, JSON.stringify(records)],
      );
    }
  }

  private async insertObservations(
    client: PoolClient,
    batchId: string,
    scope: DurableMirrorScope,
    receivedAt: Date,
    rows: readonly { relationKey: string; relation: ProjectionRelation; relationDigest: string }[],
  ): Promise<void> {
    for (const row of rows) {
      await client.query(
        `INSERT INTO execution_durable_mirror_observations
           (batch_id,workspace_id,environment,profile_id,relation_key,source_id,relation_name,
            availability,reason_code,as_of,freshness,completeness,item_count,source_relation_digest,observed_at)
         VALUES ($1::uuid,$2,$3,$4,$5,$6,$7,$8,$9,$10::timestamptz,$11,$12,$13,$14,$15)`,
        [batchId, scope.workspaceId, scope.environment, scope.profileId, row.relationKey,
          row.relation.source_id, row.relation.relation, row.relation.availability,
          row.relation.reason_code, row.relation.as_of, row.relation.freshness,
          row.relation.completeness, row.relation.items.length, row.relationDigest, receivedAt],
      );
    }
  }

  private async insertRevision(
    client: PoolClient,
    input: {
      revisionId: string;
      batchId: string;
      scope: DurableMirrorScope;
      input: DurableMirrorCommitInput;
      state: "COMMITTED" | "QUARANTINED";
      current: boolean;
    },
  ): Promise<void> {
    await client.query(
      `INSERT INTO execution_durable_mirror_revisions
         (read_model_revision,batch_id,workspace_id,environment,profile_id,projection_epoch,
          projection_sequence,payload_digest,state,is_current)
       VALUES ($1::uuid,$2::uuid,$3,$4,$5,$6::uuid,$7,$8,$9,$10)`,
      [input.revisionId, input.batchId, input.scope.workspaceId, input.scope.environment,
        input.scope.profileId, input.input.projectionEpoch, input.input.projectionSequence,
        input.input.payloadDigest, input.state, input.current],
    );
  }

  private async upsertCurrentEntities(
    client: PoolClient,
    batchId: string,
    revisionId: string,
    scope: DurableMirrorScope,
    document: DurableMirrorCommitInput["document"],
    observedAt: Date,
  ): Promise<void> {
    for (const [relationKey, relation] of Object.entries(document.relations)) {
      if (RANGE_RELATIONS[relationKey]) continue;
      if (relation.availability !== "AVAILABLE") continue;
      const keys = new Set<string>();
      for (const row of relation.items) {
        const entityKey = entityKeyFor(relationKey, row.fields);
        if (!entityKey) {
          await this.insertGap(client, batchId, scope, relationKey, null, "EDS06_CURRENT_ENTITY_KEY_MISSING", observedAt);
          continue;
        }
        keys.add(entityKey);
        const dimensions = dimensionsOf(row.fields);
        await client.query(
          `INSERT INTO execution_durable_mirror_current_entities
             (workspace_id,environment,profile_id,relation_key,entity_key,strategy_id,deployment_id,
              account_id,portfolio_id,binding_id,source_row_digest,fields,first_observed_batch_id,
              last_observed_batch_id,last_read_model_revision,first_observed_at,last_observed_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::uuid,$13::uuid,$14::uuid,$15,$15)
           ON CONFLICT (workspace_id,environment,profile_id,relation_key,entity_key) DO UPDATE SET
             strategy_id=EXCLUDED.strategy_id, deployment_id=EXCLUDED.deployment_id,
             account_id=EXCLUDED.account_id, portfolio_id=EXCLUDED.portfolio_id,
             binding_id=EXCLUDED.binding_id, source_row_digest=EXCLUDED.source_row_digest,
             fields=EXCLUDED.fields, last_observed_batch_id=EXCLUDED.last_observed_batch_id,
             last_read_model_revision=EXCLUDED.last_read_model_revision,
             last_observed_at=EXCLUDED.last_observed_at`,
          [scope.workspaceId, scope.environment, scope.profileId, relationKey, entityKey,
            dimensions.strategyId, dimensions.deploymentId, dimensions.accountId,
            dimensions.portfolioId, dimensions.bindingId, digest(row.fields), JSON.stringify(row.fields),
            batchId, revisionId, observedAt],
        );
      }
      // A source page declared COMPLETE is a current observation. Only in that
      // case may an absent key be removed; PARTIAL never becomes a false delete.
      if (relation.completeness === "COMPLETE") {
        await client.query(
          `DELETE FROM execution_durable_mirror_current_entities
            WHERE workspace_id=$1 AND environment=$2 AND profile_id=$3 AND relation_key=$4
              AND last_observed_batch_id <> $5::uuid`,
          [scope.workspaceId, scope.environment, scope.profileId, relationKey, batchId],
        );
      }
    }
  }

  private async insertRangeRows(
    client: PoolClient,
    batchId: string,
    scope: DurableMirrorScope,
    rows: readonly RangeCandidate[],
    observedAt: Date,
    supersededKeys: ReadonlySet<string> = new Set(),
  ): Promise<void> {
    const seen = new Set<string>();
    const normalRows: RangeCandidate[] = [];
    const supersededRows: RangeCandidate[] = [];
    for (const row of rows) {
      const key = `${row.relationKey}\u0000${row.rowId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (supersededKeys.has(key)) {
        supersededRows.push(row);
      } else {
        normalRows.push(row);
      }
    }
    await this.writeRangeRowBatch(client, batchId, scope, normalRows, observedAt, false);
    await this.writeRangeRowBatch(client, batchId, scope, supersededRows, observedAt, true);
  }

  private async writeRangeRowBatch(
    client: PoolClient,
    batchId: string,
    scope: DurableMirrorScope,
    rows: readonly RangeCandidate[],
    observedAt: Date,
    overwriteExisting: boolean,
  ): Promise<void> {
    if (rows.length === 0) return;
    const conflictClause = overwriteExisting
      ? `ON CONFLICT (workspace_id,environment,profile_id,relation_key,row_id) DO UPDATE SET
           ts=EXCLUDED.ts, strategy_id=EXCLUDED.strategy_id, deployment_id=EXCLUDED.deployment_id,
           account_id=EXCLUDED.account_id, portfolio_id=EXCLUDED.portfolio_id,
           binding_id=EXCLUDED.binding_id, source_row_digest=EXCLUDED.source_row_digest,
           fields=EXCLUDED.fields, first_observed_batch_id=EXCLUDED.first_observed_batch_id,
           first_observed_at=EXCLUDED.first_observed_at`
      : `ON CONFLICT (workspace_id,environment,profile_id,relation_key,row_id) DO NOTHING`;

    for (let offset = 0; offset < rows.length; offset += RANGE_INSERT_CHUNK_SIZE) {
      const chunk = rows.slice(offset, offset + RANGE_INSERT_CHUNK_SIZE);
      const records = chunk.map((row) => ({
        relation_key: row.relationKey,
        row_id: row.rowId,
        ts: row.ts,
        strategy_id: row.strategyId,
        deployment_id: row.deploymentId,
        account_id: row.accountId,
        portfolio_id: row.portfolioId,
        binding_id: row.bindingId,
        source_row_digest: row.digest,
        fields: row.fields,
      }));
      await client.query(
        `INSERT INTO execution_durable_mirror_range_rows
           (workspace_id,environment,profile_id,relation_key,row_id,ts,strategy_id,deployment_id,
            account_id,portfolio_id,binding_id,source_row_digest,fields,first_observed_batch_id,first_observed_at)
         SELECT $1,$2,$3,entry.relation_key,entry.row_id,entry.ts::timestamptz,entry.strategy_id,entry.deployment_id,
                entry.account_id,entry.portfolio_id,entry.binding_id,entry.source_row_digest,entry.fields,$4::uuid,$5
           FROM jsonb_to_recordset($6::jsonb) AS entry(
             relation_key text,
             row_id text,
             ts text,
             strategy_id text,
             deployment_id text,
             account_id text,
             portfolio_id text,
             binding_id text,
             source_row_digest text,
             fields jsonb
           )
         ${conflictClause}`,
        [scope.workspaceId, scope.environment, scope.profileId, batchId, observedAt, JSON.stringify(records)],
      );
    }
  }

  private async safePruneExpiredAuditData(
    client: PoolClient,
    scope: DurableMirrorScope,
    now: Date,
  ): Promise<void> {
    const scopeKey = `${scope.workspaceId}\u0000${scope.environment}\u0000${scope.profileId}`;
    const lastMs = this.lastPruneAtMs.get(scopeKey);
    if (lastMs !== undefined && Date.now() - lastMs < DURABLE_MIRROR_PRUNE_INTERVAL_MS) {
      return;
    }
    try {
      await client.query("SAVEPOINT durable_mirror_prune");
      try {
        await this.pruneExpiredAuditData(client, scope, now, false);
        await client.query("RELEASE SAVEPOINT durable_mirror_prune");
      } catch (error) {
        await client.query("ROLLBACK TO SAVEPOINT durable_mirror_prune").catch(() => undefined);
        throw error;
      }
    } catch (error) {
      this.logger.warn(JSON.stringify({
        event: "execution_durable_mirror_prune_failed",
        environment: scope.environment,
        profile_id: scope.profileId,
        error: error instanceof Error ? error.message.slice(0, 200) : "unknown",
      }));
    }
  }

  /**
   * Bounded retention pruning for historical durable mirror observations,
   * superseded non-current revisions, and unreferenced batches. Preserves the
   * current revision and every batch/revision still referenced by retained rows,
   * current entities, continuations, conflicts, or gaps.
   */
  async pruneExpiredAuditData(
    client: Pool | PoolClient,
    scope: DurableMirrorScope,
    now: Date,
    force = false,
  ): Promise<{ observationsDeleted: number; batchesDeleted: number }> {
    const scopeKey = `${scope.workspaceId}\u0000${scope.environment}\u0000${scope.profileId}`;
    const nowMs = Date.now();
    if (!force) {
      const lastMs = this.lastPruneAtMs.get(scopeKey);
      if (lastMs !== undefined && nowMs - lastMs < DURABLE_MIRROR_PRUNE_INTERVAL_MS) {
        return { observationsDeleted: 0, batchesDeleted: 0 };
      }
    }
    this.lastPruneAtMs.set(scopeKey, nowMs);

    const retentionSeconds = this.config.EXECUTION_DURABLE_MIRROR_OBSERVATION_RETENTION_SECONDS ?? 86_400;
    const cutoff = new Date(now.getTime() - retentionSeconds * 1000);

    const obsResult = await client.query(
      `WITH target AS (
         SELECT o.batch_id, o.relation_key
           FROM execution_durable_mirror_observations o
          WHERE o.workspace_id=$1 AND o.environment=$2 AND o.profile_id=$3
            AND o.observed_at < $4
            AND NOT EXISTS (
              SELECT 1 FROM execution_durable_mirror_revisions r
               WHERE r.batch_id = o.batch_id AND r.is_current = true
            )
          LIMIT 2000
       )
       DELETE FROM execution_durable_mirror_observations o
        USING target t
        WHERE o.batch_id = t.batch_id AND o.relation_key = t.relation_key`,
      [scope.workspaceId, scope.environment, scope.profileId, cutoff],
    );

    const revResult = await client.query<{ batch_id: string }>(
      `WITH candidates AS (
         SELECT r.read_model_revision
           FROM execution_durable_mirror_revisions r
           JOIN execution_durable_mirror_batches b ON b.batch_id = r.batch_id
          WHERE r.workspace_id=$1 AND r.environment=$2 AND r.profile_id=$3
            AND r.is_current = false
            AND b.received_at < $4
            AND NOT EXISTS (
              SELECT 1 FROM execution_durable_mirror_current_entities ce
               WHERE ce.first_observed_batch_id = r.batch_id
            )
            AND NOT EXISTS (
              SELECT 1 FROM execution_durable_mirror_current_entities ce
               WHERE ce.last_observed_batch_id = r.batch_id
            )
            AND NOT EXISTS (
              SELECT 1 FROM execution_durable_mirror_current_entities ce
               WHERE ce.last_read_model_revision = r.read_model_revision
            )
            AND NOT EXISTS (
              SELECT 1 FROM execution_durable_mirror_range_rows rr
               WHERE rr.first_observed_batch_id = r.batch_id
            )
            AND NOT EXISTS (
              SELECT 1 FROM execution_durable_mirror_continuations c
               WHERE c.last_batch_id = r.batch_id
            )
            AND NOT EXISTS (
              SELECT 1 FROM execution_durable_mirror_continuations c
               WHERE c.last_read_model_revision = r.read_model_revision
            )
            AND NOT EXISTS (
              SELECT 1 FROM execution_durable_mirror_conflicts cf
               WHERE cf.batch_id = r.batch_id
            )
            AND NOT EXISTS (
              SELECT 1 FROM execution_durable_mirror_gaps g
               WHERE g.batch_id = r.batch_id
            )
          LIMIT 200
       )
       DELETE FROM execution_durable_mirror_revisions
        WHERE read_model_revision IN (SELECT read_model_revision FROM candidates)
       RETURNING batch_id`,
      [scope.workspaceId, scope.environment, scope.profileId, cutoff],
    );

    let batchesDeleted = 0;
    const batchIds = [...new Set(revResult.rows.map((row) => row.batch_id))];
    if (batchIds.length > 0) {
      const batchResult = await client.query(
        `DELETE FROM execution_durable_mirror_batches
          WHERE batch_id = ANY($1::uuid[])`,
        [batchIds],
      );
      batchesDeleted = batchResult.rowCount ?? 0;
    }

    return {
      observationsDeleted: obsResult.rowCount ?? 0,
      batchesDeleted,
    };
  }

  private async upsertContinuations(
    client: PoolClient,
    batchId: string,
    revisionId: string,
    scope: DurableMirrorScope,
    input: DurableMirrorCommitInput,
    observedAt: Date,
  ): Promise<void> {
    const cursorByRelation = new Map(input.relationCursors.map((cursor) => [cursor.relationKey, cursor.sourceCursor]));
    for (const relationKey of Object.keys(input.document.relations).sort()) {
      const held = cursorByRelation.get(relationKey) ?? null;
      await client.query(
        `INSERT INTO execution_durable_mirror_continuations
           (workspace_id,environment,profile_id,relation_key,continuation_authority,continuation_digest,
            last_batch_id,last_read_model_revision,updated_at)
         VALUES ($1,$2,$3,$4,'SERVER_ONLY_LEGACY_COORDINATOR',$5,$6::uuid,$7::uuid,$8)
         ON CONFLICT (workspace_id,environment,profile_id,relation_key) DO UPDATE SET
           continuation_digest=EXCLUDED.continuation_digest, last_batch_id=EXCLUDED.last_batch_id,
           last_read_model_revision=EXCLUDED.last_read_model_revision, updated_at=EXCLUDED.updated_at`,
        [scope.workspaceId, scope.environment, scope.profileId, relationKey,
          digest(held ?? `cleared:${input.sourceCursor}`), batchId, revisionId, observedAt],
      );
    }
  }

  private async insertGap(
    client: PoolClient,
    batchId: string,
    scope: DurableMirrorScope,
    relationKey: string,
    entityKey: string | null,
    reasonCode: string,
    detectedAt: Date,
  ): Promise<void> {
    await client.query(
      `INSERT INTO execution_durable_mirror_gaps
         (gap_id,batch_id,workspace_id,environment,profile_id,relation_key,entity_key,reason_code,detected_at)
       VALUES ($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8,$9)`,
      [randomUUID(), batchId, scope.workspaceId, scope.environment, scope.profileId,
        relationKey, entityKey, reasonCode, detectedAt],
    );
  }

  /**
   * PHASE 2B (round 2) · what the mirror already knows about itself.
   *
   * The mirror records a gap when a relation it expected did not arrive, and a
   * conflict when the same row arrived twice with different content. Both were
   * written and neither was ever read: no route, no screen. A system that
   * detects its own holes and files them where nobody looks is worse than one
   * that does not detect them, because it reads as healthy.
   *
   * This returns an aggregate only. `entity_key`, `row_id` and the digests stay
   * in the database: they identify a customer's order or position, and an
   * operator needs to know a relation is incomplete, not which row it was.
   */
  async integrity(scope: DurableMirrorScope): Promise<DurableMirrorIntegrity> {
    if (this.config.FEATURE_EXECUTION_DURABLE_MIRROR !== "true") {
      return unavailableIntegrity("EDS06_MIRROR_DISABLED");
    }
    try {
      return await this.stableRead(async (client) => {
        const revision = await this.currentRevision(client, scope);
        // No current revision means nothing has been measured. That is not an
        // empty result — an empty result would claim a clean mirror.
        if (!revision) return unavailableIntegrity("EDS06_MIRROR_NEVER_MEASURED");
        const [gaps, conflicts] = await Promise.all([
          client.query<{ relation_key: string; reason_code: string; findings: string; oldest: Date; newest: Date }>(
            `SELECT relation_key,reason_code,count(*)::text AS findings,
                    min(detected_at) AS oldest,max(detected_at) AS newest
               FROM execution_durable_mirror_gaps
              WHERE workspace_id=$1 AND environment=$2 AND profile_id=$3
              GROUP BY relation_key,reason_code
              ORDER BY relation_key,reason_code`,
            [scope.workspaceId, scope.environment, scope.profileId],
          ),
          client.query<{ relation_key: string; reason_code: string; findings: string; oldest: Date; newest: Date }>(
            `SELECT relation_key,reason_code,count(*)::text AS findings,
                    min(detected_at) AS oldest,max(detected_at) AS newest
               FROM execution_durable_mirror_conflicts
              WHERE workspace_id=$1 AND environment=$2 AND profile_id=$3
              GROUP BY relation_key,reason_code
              ORDER BY relation_key,reason_code`,
            [scope.workspaceId, scope.environment, scope.profileId],
          ),
        ]);
        const findings = [
          ...gaps.rows.map((row) => integrityFinding("GAP", row)),
          ...conflicts.rows.map((row) => integrityFinding("CONFLICT", row)),
        ];
        const total = findings.reduce((sum, finding) => sum + finding.findings, 0);
        return {
          // READY with a zero count is a claim, and it is only true because a
          // current revision exists to have counted.
          state: total === 0 ? "READY" as const : "PARTIAL" as const,
          reason_code: total === 0 ? null : "EDS06_MIRROR_INTEGRITY_FINDINGS",
          measured_revision: revision.read_model_revision,
          // `received_at` crosses the contract as an ISO string; an unparseable
          // one becomes null rather than an invented instant.
          measured_at_ms: epochOrNull(revision.received_at),
          read_at_ms: Date.now(),
          gap_findings: findings.filter((finding) => finding.kind === "GAP").length,
          conflict_findings: findings.filter((finding) => finding.kind === "CONFLICT").length,
          total_findings: total,
          findings,
        };
      });
    } catch {
      // A read that failed is not a clean mirror either.
      return unavailableIntegrity("EDS06_MIRROR_READ_FAILED");
    }
  }

  private async currentRevision(
    client: PoolClient,
    scope: DurableMirrorScope,
  ): Promise<DurableMirrorCurrentPage["revision"]> {
    const result = await client.query<{
      read_model_revision: string;
      projection_epoch: string;
      projection_sequence: string;
      payload_digest: string;
      source_catalogue_sha256: string | null;
      received_at: Date;
    }>(
      `SELECT r.read_model_revision::text,r.projection_epoch::text,r.projection_sequence::text,
              b.payload_digest,b.source_catalogue_sha256,b.received_at
         FROM execution_durable_mirror_revisions r
         JOIN execution_durable_mirror_batches b ON b.batch_id=r.batch_id
        WHERE r.workspace_id=$1 AND r.environment=$2 AND r.profile_id=$3 AND r.is_current=true`,
      [scope.workspaceId, scope.environment, scope.profileId],
    );
    const row = result.rows[0];
    return row ? {
      read_model_revision: row.read_model_revision,
      projection_epoch: row.projection_epoch,
      projection_sequence: Number(row.projection_sequence),
      payload_digest: row.payload_digest,
      source_catalogue_sha256: row.source_catalogue_sha256,
      received_at: row.received_at.toISOString(),
    } : null;
  }

  private async observationForCurrentRevision(
    client: PoolClient,
    scope: DurableMirrorScope,
    revisionId: string,
    relationKey: string,
  ): Promise<MirrorObservation | null> {
    const result = await client.query<{
      availability: "AVAILABLE" | "UNAVAILABLE";
      reason_code: string | null;
      completeness: "COMPLETE" | "PARTIAL" | "UNKNOWN";
      freshness: "FRESH" | "AGING" | "STALE" | "UNKNOWN";
      as_of: Date | null;
    }>(
      `SELECT o.availability,o.reason_code,o.completeness,o.freshness,o.as_of
         FROM execution_durable_mirror_observations o
         JOIN execution_durable_mirror_revisions r ON r.batch_id=o.batch_id
        WHERE r.read_model_revision=$1::uuid AND o.workspace_id=$2 AND o.environment=$3
          AND o.profile_id=$4 AND o.relation_key=$5`,
      [revisionId, scope.workspaceId, scope.environment, scope.profileId, relationKey],
    );
    const row = result.rows[0];
    return row ? {
      availability: row.availability,
      reason_code: row.reason_code,
      completeness: row.completeness,
      freshness: row.freshness,
      as_of: row.as_of?.toISOString() ?? null,
    } : null;
  }

  /**
   * A BFF page must describe one committed Portal revision. Read-only repeatable
   * read prevents a concurrent projection transaction from mixing its new rows
   * with observation metadata selected moments earlier.
   */
  private async stableRead<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const result = await operation(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}

function scopeFromDocument(document: DurableMirrorCommitInput["document"]): DurableMirrorScope {
  return { workspaceId: document.workspace_id, environment: document.environment, profileId: document.profile_id };
}

function relationObservations(document: DurableMirrorCommitInput["document"]): Array<{
  relationKey: string;
  relation: ProjectionRelation;
  relationDigest: string;
}> {
  return Object.entries(document.relations)
    .map(([relationKey, relation]) => ({ relationKey, relation, relationDigest: digest(relation) }))
    .sort((left, right) => left.relationKey.localeCompare(right.relationKey));
}

function rangeCandidates(
  document: DurableMirrorCommitInput["document"],
  retainedRangeRows: DurableMirrorCommitInput["retainedRangeRows"],
): { rows: RangeCandidate[]; gaps: RangeGap[] } {
  const candidates: RangeCandidate[] = [];
  const gaps: RangeGap[] = [];
  for (const [relationKey, relation] of Object.entries(document.relations)) {
    const shape = RANGE_RELATIONS[relationKey];
    if (!shape || relation.availability !== "AVAILABLE") continue;
    const rows = retainedRangeRows[relationKey] ?? relation.items;
    for (const row of rows) {
      const rowId = scalarText(row.fields[shape.idField]);
      const ts = utcTimestamp(row.fields[shape.timestampField]);
      if (!rowId) {
        gaps.push({ relationKey, reasonCode: "EDS06_RANGE_ROW_ID_MISSING" });
        continue;
      }
      if (!ts) {
        gaps.push({ relationKey, reasonCode: "EDS06_RANGE_TIMESTAMP_MISSING" });
        continue;
      }
      const dimensions = dimensionsOf(row.fields);
      candidates.push({
        relationKey,
        rowId,
        ts,
        ...dimensions,
        digest: digest(row.fields),
        fields: row.fields,
      });
    }
  }
  return { rows: candidates, gaps };
}

/** Exported for mirror completeness tests: derive deterministic entity_key matching ingest checks. */
export function entityKeyFor(relationKey: string, fields: Record<string, ProjectionScalar>): string | null {
  const keys = CURRENT_KEY_FIELDS[relationKey];
  if (!keys) return null;
  const nullOrEmptyAllowed = NULL_OR_EMPTY_ALLOWED_KEY_FIELDS[relationKey];
  const values: Array<string | null> = [];
  for (const key of keys) {
    if (nullOrEmptyAllowed?.has(key)) {
      const raw = fields[key];
      if (raw === null) {
        values.push(null);
      } else if (typeof raw === "string") {
        values.push(raw);
      } else {
        return null;
      }
    } else {
      const text = scalarText(fields[key]);
      if (text === null) return null;
      values.push(text);
    }
  }
  return canonical(values);
}

function dimensionsOf(fields: Record<string, ProjectionScalar>): {
  strategyId: string | null;
  deploymentId: string | null;
  accountId: string | null;
  portfolioId: string | null;
  bindingId: string | null;
} {
  return {
    strategyId: scalarText(fields.strategy_id),
    deploymentId: scalarText(fields.deployment_id),
    accountId: scalarText(fields.account_id),
    portfolioId: scalarText(fields.portfolio_id),
    // The Edge's venue_accounts rows have no binding_id: the venue account is the binding.
    bindingId: scalarText(fields.binding_id) ?? scalarText(fields.venue_account_id),
  };
}

function scalarText(value: ProjectionScalar | undefined): string | null {
  if (typeof value === "string" && value.trim() !== "") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function utcTimestamp(value: ProjectionScalar | undefined): string | null {
  if (typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? null : date.toISOString();
}

function digest(value: unknown): string {
  return `sha256:${createHash("sha256").update(canonical(value), "utf8").digest("hex")}`;
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
}

function dedupeConflicts(conflicts: readonly RangeConflict[]): RangeConflict[] {
  return [...new Map(conflicts.map((item) => [
    `${item.relationKey}\u0000${item.rowId}\u0000${item.existingDigest}\u0000${item.incomingDigest}`,
    item,
  ])).values()];
}

function summarizeConflicts(conflicts: readonly RangeConflict[]): DurableMirrorConflictSummary {
  const relations: Record<string, number> = {};
  for (const conflict of conflicts) {
    relations[conflict.relationKey] = (relations[conflict.relationKey] ?? 0) + 1;
  }
  return { total: conflicts.length, relations };
}

function pageLimit(input: number | undefined): number {
  const value = input ?? 100;
  if (!Number.isInteger(value) || value < 1 || value > 200) throw new Error("EDS06_PAGE_LIMIT_INVALID");
  return value;
}

function checkedTimeRange(from: string | null, to: string | null): { from: string | null; to: string | null } {
  const checked = (value: string | null): string | null => {
    if (value === null) return null;
    const date = new Date(value);
    if (Number.isNaN(date.valueOf())) throw new Error("EDS06_RANGE_TIME_INVALID");
    return date.toISOString();
  };
  const parsed = { from: checked(from), to: checked(to) };
  if (parsed.from && parsed.to && parsed.from > parsed.to) throw new Error("EDS06_RANGE_TIME_ORDER_INVALID");
  return parsed;
}

function checkedResource(input: { kind: ResourceKind; id: string }): { column: string; id: string; kind: ResourceKind } {
  const columns: Readonly<Record<ResourceKind, string>> = {
    strategy: "strategy_id",
    deployment: "deployment_id",
    account: "account_id",
    portfolio: "portfolio_id",
    binding: "binding_id",
  };
  if (!Object.hasOwn(columns, input.kind) || !/^[A-Za-z0-9._:-]{1,256}$/.test(input.id)) {
    throw new Error("EDS06_RANGE_RESOURCE_INVALID");
  }
  return { column: columns[input.kind], id: input.id, kind: input.kind };
}

function currentCursorContext(
  input: DurableMirrorScope & { relationKey: string },
  limit: number,
): string {
  return queryFingerprint({
    resourceId: `execution-durable-current-v1:${input.relationKey}`,
    limit,
    filters: [
      { field: "environment", op: "eq", value: input.environment, values: [input.environment] },
      { field: "profile_id", op: "eq", value: input.profileId, values: [input.profileId] },
      { field: "relation_key", op: "eq", value: input.relationKey, values: [input.relationKey] },
    ],
    sort: [{ field: "entity_key", direction: "asc" }],
  });
}

function rangeCursorContext(
  input: DurableMirrorScope & { relationKey: string },
  limit: number,
  resource: { kind: ResourceKind; id: string } | null,
  range: { from: string | null; to: string | null },
): string {
  return queryFingerprint({
    resourceId: `execution-durable-range-v1:${input.relationKey}`,
    limit,
    filters: [
      { field: "environment", op: "eq", value: input.environment, values: [input.environment] },
      { field: "profile_id", op: "eq", value: input.profileId, values: [input.profileId] },
      { field: "relation_key", op: "eq", value: input.relationKey, values: [input.relationKey] },
      ...(resource ? [{ field: `${resource.kind}_id`, op: "eq" as const, value: resource.id, values: [resource.id] }] : []),
      ...(range.from ? [{ field: "from", op: "gte" as const, value: range.from, values: [range.from] }] : []),
      ...(range.to ? [{ field: "to", op: "lte" as const, value: range.to, values: [range.to] }] : []),
    ],
    sort: [{ field: "ts", direction: "asc" }, { field: "row_id", direction: "asc" }],
  });
}

function emptyCurrent(
  reasonCode: string,
  revision: DurableMirrorCurrentPage["revision"] = null,
  observation: DurableMirrorCurrentPage["observation"] = null,
): DurableMirrorCurrentPage {
  return {
    schema_version: "portal.execution.durable-mirror-current.v1",
    state: "UNAVAILABLE",
    reason_code: reasonCode,
    revision,
    observation,
    rows: [],
    next_cursor: null,
  };
}

function emptyRange(
  reasonCode: string,
  revision: DurableMirrorRangePage["revision"] = null,
  observation: DurableMirrorRangePage["observation"] = null,
): DurableMirrorRangePage {
  return {
    schema_version: "portal.execution.durable-mirror-range.v1",
    state: "UNAVAILABLE",
    reason_code: reasonCode,
    revision,
    observation,
    coverage: { retained_total: null, oldest_available_at: null, newest_available_at: null },
    rows: [],
    next_cursor: null,
  };
}


/** One aggregate line: a relation, why it was flagged, and how many times. */
function integrityFinding(
  kind: "GAP" | "CONFLICT",
  row: { relation_key: string; reason_code: string; findings: string; oldest: Date; newest: Date },
): DurableMirrorIntegrityFinding {
  return {
    kind,
    relation_key: row.relation_key,
    reason_code: row.reason_code,
    findings: Number(row.findings),
    first_detected_at_ms: epochOrNull(row.oldest),
    last_detected_at_ms: epochOrNull(row.newest),
  };
}

/**
 * Unavailable carries its reason and no counts at all. A zero here would be
 * indistinguishable from a measured clean mirror, which is the lie this whole
 * read exists to avoid.
 */
function unavailableIntegrity(reasonCode: string): DurableMirrorIntegrity {
  return {
    state: "UNAVAILABLE",
    reason_code: reasonCode,
    measured_revision: null,
    measured_at_ms: null,
    read_at_ms: Date.now(),
    gap_findings: null,
    conflict_findings: null,
    total_findings: null,
    findings: [],
  };
}

/** An instant we cannot read is null, never a zero and never "now". */
function epochOrNull(value: unknown): number | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime();
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
