import { Inject, Injectable, Optional } from "@nestjs/common";
import {
  ControlApiConfig,
  LIVE_OKX_PROFILE_ID,
  PAPER_OKX_PROFILE_ID,
  SANDBOX_OKX_PROFILE_ID,
  environmentReadProfileId,
  liveOkxReady,
  liveReadProfileId,
  paperOkxReady,
  paperReadProfileId,
  querySigningKeys,
  resolveLiveReadProfile,
  resolvePaperReadProfile,
  resolveSandboxReadProfile,
  sandboxOkxReady,
  sandboxReadProfileId,
} from "../config";
import { localProfileReadable, projectionExpired, retainedReview } from "./retained-read-profile";
import { KeysetCursorCodec, QueryContractError, queryFingerprint } from "../query";
import { CONTROL_API_CONFIG } from "../tokens";
import {
  ExecutionProfileProjectionRepository,
  type ProfileProjectionSnapshot,
  type ProjectionEnvironment,
  type ProjectionRelation,
  type ProjectionScalar,
} from "./profile-projection.repository";
import { ExecutionDurableMirrorRepository } from "./durable-mirror.repository";
import { durableMirrorReadEnabled } from "./durable-mirror-mode";
import { profileProjectionCatalog } from "./profile-projection.catalog";
import { ExecutionReadScopes, ExecutionReadScopeError, scopeAllowsField, scopeAllowsDetailField, scopeReadPopulation, type AuthorizedExecutionReadScope, type ReadScopePrincipal } from "../execution-v2/read-scope";
import { isRecordDetailReadField } from "../execution-v2/read-fields";
import { addRecordDetail, epochMsFrom } from "../execution-v2/record-detail";
import { scopedRetainedRows, fenceRetainedSnapshot } from "./retained-operation-page";
import { accessDigest } from "../execution-v2/access-policy";
import {scopedSubjectActivitySchema} from "../execution-v2/subject-activity.contract";
import {scopedAdapterFieldsSchema} from "./profile-read-adapter.service";

const SUBJECT_ID = /^[A-Za-z0-9._:@-]{1,191}$/;
/**
 * The ceiling this operation enforces — and, since phase 3, publishes.
 *
 * It was already here, and already matched the controller's schema cap, but
 * the page envelope stated only the limit the caller had asked for. A browser
 * could therefore learn the ceiling only by being refused, which is exactly
 * why the frontend ended up hard-coding 500 of its own.
 */
const MAXIMUM_PAGE_ROWS = 500;
const DEFAULT_PAGE_ROWS = 200;
const TIMEFRAMES = new Set(["1m", "5m", "15m", "30m", "1h", "4h", "1d"]);

/**
 * RV-11 R-5c: why a record has no order/trade instant. The instant is submitted_at_ms (orders) or occurred_at_ms (fills);
 * when it is not in `values` the page says which of three honest reasons applies instead of staying silent.
 * Returns undefined when the instant is present.
 */
function recordTimeReason(scope: AuthorizedExecutionReadScope, relation: SubjectActivityRelation,
  fields: Readonly<Record<string, unknown>>, values: Readonly<Record<string, unknown>>):
  "SUBMITTED_AT_NOT_IN_POLICY" | "OCCURRED_AT_NOT_IN_POLICY" | "SOURCE_TIME_NOT_PUBLISHED" | "SOURCE_TIME_UNPARSEABLE" | undefined {
  const orders = relation === "orders";
  const member = orders ? "submitted_at_ms" : "occurred_at_ms", column = orders ? "submitted_at" : "trade_time";
  if (typeof values[member] === "number") return undefined;
  if (!(orders ? scopeAllowsDetailField(scope, member) : scopeAllowsField(scope, member)))
    return orders ? "SUBMITTED_AT_NOT_IN_POLICY" : "OCCURRED_AT_NOT_IN_POLICY";
  const raw = fields[column];
  if (raw === undefined || raw === null) return "SOURCE_TIME_NOT_PUBLISHED";
  return epochMsFrom(raw) === undefined ? "SOURCE_TIME_UNPARSEABLE" : undefined;
}

export type SubjectActivityKind = "alpha" | "account";
export type SubjectActivityRelation = "orders" | "fills";

export interface SubjectActivityPrincipal {
  readonly workspaceId: string;
  /** Cursor context is user-bound even inside the same Portal workspace. */
  readonly userId: string;
}

export interface SubjectActivityRequest {
  readonly environment: ProjectionEnvironment;
  readonly subjectKind: SubjectActivityKind;
  readonly subjectId: string;
  readonly relation: SubjectActivityRelation;
  readonly limit?: number;
  /** Portal-signed continuation; never an Edge/Manager cursor. */
  readonly after?: string | null;
  readonly profileId?: string;
}

export class SubjectActivityError extends Error {
  constructor(readonly code: string, readonly status: number) {
    super(code);
  }
}

export interface StrategyTimeframe {
  readonly value: "1m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d" | null;
  readonly provenance: "PUBLISHED_SOURCE" | "DERIVED_STRATEGY_ID_SUFFIX" | "UNAVAILABLE";
  readonly source_field: "timeframe" | "bar_interval" | "interval" | "resolution" | null;
}

/**
 * BR-EX-81 subject reads over the Portal-owned retained-current-window mirror.
 *
 * This is deliberately not a generic relation browser.  It exposes only the
 * two product operations the rich Trade Replay / Blotter panels need and
 * preserves their exact retained coverage.  No browser sees an Edge cursor,
 * a Manager selector, a source host, or an upstream credential.
 */
@Injectable()
export class ExecutionSubjectActivityService {
  private readonly cursors: KeysetCursorCodec;

  constructor(
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
    @Inject(ExecutionProfileProjectionRepository) private readonly repository: ExecutionProfileProjectionRepository,
    @Inject(ExecutionDurableMirrorRepository) private readonly mirror: ExecutionDurableMirrorRepository,
    @Optional() @Inject(ExecutionReadScopes) private readonly scopes?: ExecutionReadScopes,
  ) {
    this.cursors = new KeysetCursorCodec({
      activeKeyId: config.QUERY_CURSOR_ACTIVE_KEY_ID,
      keys: querySigningKeys(config),
      ttlSeconds: config.QUERY_CURSOR_TTL_SECONDS,
    });
  }

  /** Product HTTP entry: full principal and qualified current lineage survive
   * through the SQL page/count and final response fence. Legacy read remains
   * separate; a denied V2 capability never falls back to the old resolver. */
  async readAuthorized(principal:ReadScopePrincipal,request:SubjectActivityRequest) {
    if(!this.scopes)throw new ExecutionReadScopeError("EXECUTION_READ_AUTHORITY_UNAVAILABLE",503);
    validateRequest(request);
    if(request.profileId!==undefined&&request.environment!=="paper")
      throw new SubjectActivityError("EDS12_SUBJECT_ACTIVITY_QUERY_INVALID",400);
    const profileId=profileIdFor(this.config,request.environment,request.profileId);
    if(profileId===null)throw new SubjectActivityError("EDS12_SUBJECT_ACTIVITY_QUERY_INVALID",400);
    this.assertEnabled(request.environment,profileId);
    if(principal.workspaceId!==this.config.EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID)
      throw new ExecutionReadScopeError("EXECUTION_READ_NOT_AVAILABLE",404);
    if(!profileId)throw new ExecutionReadScopeError("EXECUTION_READ_PUBLICATION_NOT_QUALIFIED",503);
    const metadata=await this.repository.snapshotMetadata(principal.workspaceId,request.environment,profileId);
    const key=relationKey(request.relation);
    const scope=await this.scopes.authorize(principal,{environment:request.environment,profileId},{
      action:request.subjectKind==="alpha"?"alpha.read":"account.read",
      resource:{kind:request.subjectKind==="alpha"?"ALPHA":"ACCOUNT",id:request.subjectId},
      dataset:{dataset_id:`subject-activity:${key}`,source_revision:metadata?.payloadDigest??"NOT_RECORDED",
        projection_generation:metadata?.projectionEpoch??"NOT_RECORDED",catalogue_revision:metadata?.sourceCatalogueSha256??null,window:null}});
    if(scope.mode==="LEGACY_COMPATIBILITY")return this.scopes.deliver(scope,()=>this.read({workspaceId:principal.workspaceId,userId:principal.user.userId},request));
    if(!scopeAllowsField(scope,"timestamp_ms"))throw new ExecutionReadScopeError("EXECUTION_READ_FIELD_POLICY_PENDING",503);
    return this.scopes.deliver(scope,async()=>{
      const snapshot=await this.repository.rawSnapshot(principal.workspaceId,request.environment,profileId);
      if(!snapshot||snapshot.payloadDigest!==metadata?.payloadDigest||snapshot.projectionEpoch!==metadata.projectionEpoch||snapshot.sourceCatalogueSha256!==metadata.sourceCatalogueSha256)
        throw new ExecutionReadScopeError("EXECUTION_READ_ACCESS_CHANGED",409);
      const relation=relationSnapshot(snapshot,request.relation);
      if(!relation||relation.availability!=="AVAILABLE")throw new SubjectActivityError("EDS12_SUBJECT_ACTIVITY_PROJECTION_NOT_READY",503);
      // Alpha identity comes from the publication, never equality with a
      // strategy label. Multiple qualified strategy IDs remain in the SQL
      // tuple predicate rather than picking an arbitrary first strategy.
      const population=scopeReadPopulation(scope);
      const alphaCandidates=alphaIdCandidates(request.subjectId);
      if(request.subjectKind==="alpha"&&!population.strategyPairs.some(pair=>alphaCandidates.includes(pair.alpha_id)||alphaCandidates.includes(pair.strategy_id)))
        throw new ExecutionReadScopeError("EXECUTION_READ_PUBLICATION_NOT_QUALIFIED",503);
      const limit=request.limit??DEFAULT_PAGE_ROWS,resourceId=`subject-scoped:${request.subjectKind}:${request.subjectId}:${key}`;
      const fingerprint=accessDigest([scope.fingerprint,limit]);
      let after:{ts:string;rowId:string}|null=null;
      if(request.after){
        const [ts,rowId]=this.cursors.decode(request.after,{resourceId,workspaceId:principal.workspaceId,direction:"after",queryFingerprint:fingerprint,boundarySize:2});
        if(typeof ts!=="string"||epochMsFrom(ts)===undefined||typeof rowId!=="string")throw new SubjectActivityError("EDS12_SUBJECT_ACTIVITY_CURSOR_INVALID",400);
        after={ts,rowId};
      }
      const {page,coverage}=await this.mirror.scopedSubjectRead({workspaceId:principal.workspaceId,environment:request.environment,profileId},key,
        {entity:request.subjectKind==="account"?{field:"account_id",value:request.subjectId}:null,after,limit,authorizedScope:scope});
      const last=page.rows.at(-1),next=page.hasMore&&last?this.cursors.encode({resource_id:resourceId,workspace_id:principal.workspaceId,
        direction:"after",query_fingerprint:fingerprint,boundary:[last.ts,last.rowId]}):null;
      const result={schema_version:"portal.execution.subject-records.v2",time_unit:"UTC_EPOCH_MS",
        observed_at_basis:request.relation==="orders"?"ORDER_UPDATED_AT":"FILL_TRADE_TIME",logical_operation_id:operationId(request.subjectKind,request.relation),
        authority:"PORTAL_SGP_RETAINED_CURRENT_WINDOW",source_authority:"TRADING_SYSTEM_CURRENT_SOURCE",
        history_semantics:"RETAINED_PORTAL_CURRENT_WINDOW_NOT_AUTHORITATIVE_REPLAY",environment:request.environment,profile_id:profileId,
        resource:{kind:request.subjectKind,id:request.subjectId},read_scope:{visibility:"SCOPED",coverage:"AUTHORIZED_ONLY",policy_revision:scope.policyRevision},
        state:coverage.rowCount===0?"EMPTY":"PARTIAL",reason_code:"SCOPED_RETAINED_WINDOW_NOT_TOTAL_HISTORY",
        coverage:{retained_row_count:coverage.rowCount,oldest_observed_at_ms:epochMs(coverage.oldestTs),newest_observed_at_ms:epochMs(coverage.newestTs)},
        page:{limit,maximum_page_rows:MAXIMUM_PAGE_ROWS,returned_count:page.rows.length,has_more:page.hasMore,next_cursor:next},
        records:scopedRetainedRows(scope,page.rows,{detail:true}).map(row=>{
          const source:Record<string,unknown>={...row.fields};
          for(const [from,to] of Object.entries({signed_qty:"quantity",position_qty:"quantity",symbol:"instrument_id",trade_time:"occurred_at_ms",ts:"timestamp_ms"}))
            if(source[from]!==undefined&&scopeAllowsField(scope,to))source[to]=source[from];
          for(const key of ["created_at","updated_at","timestamp_ms","occurred_at_ms"])
            if(typeof source[key]==="string"){
              const parsed=epochMsFrom(source[key]);
              // An unreadable source instant is omitted and named (time_reason_code); it never fails the page nor becomes a guess.
              if(parsed!==undefined)source[key]=parsed;else delete source[key];
            }
          // Record detail is sanitised member by member below; the generic filter must not let a raw column of the same name through.
          const values:Record<string,unknown>=Object.fromEntries(Object.entries(source).filter(([key])=>
            Object.hasOwn(scopedAdapterFieldsSchema.shape,key)&&!isRecordDetailReadField(key)));
          addRecordDetail(scope,row.fields,values,{submitted_at_ms:"submitted_at"});
          const time=recordTimeReason(scope,request.relation,row.fields,values);
          return {record_id:row.rowId,observed_at_ms:Date.parse(row.ts),values,...(time?{time_reason_code:time}:{})};
        })};
      if(result.records.length!==page.rows.length||Buffer.byteLength(JSON.stringify(result))>1024*1024)
        throw new ExecutionReadScopeError("EXECUTION_READ_SCOPE_LIMIT",503);
      await fenceRetainedSnapshot(this.repository,principal.workspaceId,request.environment,profileId,snapshot);
      const parsed=scopedSubjectActivitySchema.safeParse(result);
      if(!parsed.success)throw new ExecutionReadScopeError("EXECUTION_READ_PUBLICATION_NOT_QUALIFIED",503);
      return parsed.data;
    });
  }

  async read(
    principal: SubjectActivityPrincipal,
    request: SubjectActivityRequest,
  ): Promise<Record<string, unknown>> {
    validateRequest(request);
    if (request.profileId !== undefined && request.environment !== "paper") {
      throw new SubjectActivityError("EDS12_SUBJECT_ACTIVITY_QUERY_INVALID", 400);
    }
    const profileId = profileIdFor(this.config, request.environment, request.profileId);
    if (profileId === null) throw new SubjectActivityError("EDS12_SUBJECT_ACTIVITY_QUERY_INVALID", 400);
    this.assertEnabled(request.environment, profileId);
    const workspaceId = this.config.EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID;
    if (!workspaceId || principal.workspaceId !== workspaceId) {
      throw new SubjectActivityError("EDS12_SUBJECT_ACTIVITY_WORKSPACE_NOT_FOUND", 404);
    }
    if (!profileId) throw new SubjectActivityError("EDS12_SUBJECT_ACTIVITY_PROFILE_NOT_CONFIGURED", 503);
    const snapshot = await this.repository.snapshot(workspaceId, request.environment, profileId);
    if (!snapshot) throw new SubjectActivityError("EDS12_SUBJECT_ACTIVITY_PROJECTION_NOT_READY", 503);
    if (projectionExpired(this.config, snapshot.lastSuccessfulRefreshAt)) {
      throw new SubjectActivityError("EDS12_SUBJECT_ACTIVITY_PROJECTION_STALE", 503);
    }

    const subject = resolveSubject(snapshot, request.subjectKind, request.subjectId);
    const relation = relationSnapshot(snapshot, request.relation);
    const limit = request.limit ?? DEFAULT_PAGE_ROWS;
    const cursor = this.decodeCursor(principal, request, snapshot, profileId, limit);
    const entity = { field: subject.field, value: subject.value };

    if (!relation || relation.availability !== "AVAILABLE") {
      return unavailableResponse(request, profileId, subject, relation, snapshot, limit);
    }

    // The rows come from the durable mirror, which is the only store the worker
    // still writes once FEATURE_EXECUTION_DURABLE_MIRROR is on — and
    // assertEnabled() above has already refused unless it is. Reading the
    // retained-history table here answered AUTHORITATIVE_EMPTY for every
    // subject while 280 fills and 812 orders sat in the mirror.
    const scope = { workspaceId, environment: request.environment, profileId };
    const [page, coverage] = await Promise.all([
      this.mirror.subjectRows(scope, relationKey(request.relation), { entity, after: cursor, limit }),
      this.mirror.subjectCoverage(scope, relationKey(request.relation), entity),
    ]);
    const last = page.rows.at(-1) ?? null;
    const nextCursor = page.hasMore && last
      ? this.encodeCursor(principal, request, snapshot, profileId, limit, last.ts, last.rowId)
      : null;
    const state = coverage.rowCount === 0 && !retainedReview(this.config)
      ? "AUTHORITATIVE_EMPTY"
      : relation.completeness === "COMPLETE" ? "AVAILABLE" : "PARTIAL";

    return {
      schema_version: "portal.execution.subject-records.v1",
      logical_operation_id: operationId(request.subjectKind, request.relation),
      authority: "PORTAL_SGP_RETAINED_CURRENT_WINDOW",
      source_authority: "TRADING_SYSTEM_CURRENT_SOURCE",
      history_semantics: "RETAINED_PORTAL_CURRENT_WINDOW_NOT_AUTHORITATIVE_REPLAY",
      environment: request.environment,
      profile_id: profileId,
      resource: {
        kind: request.subjectKind,
        id: request.subjectId,
        resolution: subject.resolution,
      },
      timeframe: subject.timeframe,
      source_health: sourceHealth(relation, snapshot),
      coverage: {
        retained_row_count: coverage.rowCount,
        oldest_observed_at_ms: epochMs(coverage.oldestTs),
        newest_observed_at_ms: epochMs(coverage.newestTs),
        source_completeness: relation.completeness,
        source_window: "CURRENT_SOURCE_CURSOR_TRAVERSAL",
      },
      state,
      page: {
        limit,
        maximum_page_rows: MAXIMUM_PAGE_ROWS,
        returned_count: page.rows.length,
        has_more: page.hasMore,
        next_cursor: nextCursor,
      },
      records: page.rows.map((row) => ({ record_id: row.rowId, values: retainedReview(this.config)
        ? retainedPublicFields(relationKey(request.relation), row.fields) : row.fields })),
      projection: projectionMetadata(snapshot),
    };
  }

  private assertEnabled(environment: ProjectionEnvironment, profileId?: string): void {
    if (
      this.config.FEATURE_EXECUTION_LOCAL_PROJECTION !== "true" ||
      (!durableMirrorReadEnabled(this.config) && !retainedReview(this.config)) ||
      !profileEnabled(this.config, environment, profileId)
    ) {
      throw new SubjectActivityError("EDS12_SUBJECT_ACTIVITY_NOT_ACTIVATED", 503);
    }
  }

  private decodeCursor(
    principal: SubjectActivityPrincipal,
    request: SubjectActivityRequest,
    snapshot: ProfileProjectionSnapshot,
    profileId: string,
    limit: number,
  ): { ts: string; rowId: string } | null {
    if (!request.after) return null;
    const resourceId = cursorResourceId(principal, request, profileId);
    try {
      const [payloadDigest, ts, rowId] = this.cursors.decode(request.after, {
        resourceId,
        workspaceId: principal.workspaceId,
        direction: "after",
        queryFingerprint: cursorFingerprint(resourceId, limit),
        boundarySize: 3,
      });
      if (payloadDigest !== snapshot.payloadDigest) {
        throw new SubjectActivityError("EDS12_SUBJECT_ACTIVITY_CURSOR_STALE", 409);
      }
      if (typeof ts !== "string" || Number.isNaN(Date.parse(ts)) || typeof rowId !== "string" || rowId.length === 0) {
        throw new SubjectActivityError("EDS12_SUBJECT_ACTIVITY_CURSOR_INVALID", 400);
      }
      return { ts, rowId };
    } catch (error) {
      if (error instanceof SubjectActivityError) throw error;
      if (error instanceof QueryContractError) {
        throw new SubjectActivityError(`EDS12_SUBJECT_ACTIVITY_${error.code}`, error.status);
      }
      throw error;
    }
  }

  private encodeCursor(
    principal: SubjectActivityPrincipal,
    request: SubjectActivityRequest,
    snapshot: ProfileProjectionSnapshot,
    profileId: string,
    limit: number,
    ts: string,
    rowId: string,
  ): string {
    const resourceId = cursorResourceId(principal, request, profileId);
    return this.cursors.encode({
      resource_id: resourceId,
      workspace_id: principal.workspaceId,
      direction: "after",
      query_fingerprint: cursorFingerprint(resourceId, limit),
      boundary: [snapshot.payloadDigest, ts, rowId],
    });
  }
}

function validateRequest(request: SubjectActivityRequest): void {
  if (!SUBJECT_ID.test(request.subjectId)) throw new SubjectActivityError("EDS12_SUBJECT_ACTIVITY_IDENTIFIER_INVALID", 400);
  const limit = request.limit ?? DEFAULT_PAGE_ROWS;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAXIMUM_PAGE_ROWS) {
    throw new SubjectActivityError("EDS12_SUBJECT_ACTIVITY_LIMIT_INVALID", 400);
  }
}

function profileIdFor(config: ControlApiConfig, environment: ProjectionEnvironment, requestedProfileId?: string): string | undefined | null {
  if (requestedProfileId !== undefined) {
    if (environment === "paper") return resolvePaperReadProfile(config, requestedProfileId);
    if (environment === "sandbox") return resolveSandboxReadProfile(config, requestedProfileId);
    return resolveLiveReadProfile(config, requestedProfileId);
  }
  return environmentReadProfileId(config, environment);
}

function profileEnabled(config: ControlApiConfig, environment: ProjectionEnvironment, profileId?: string): boolean {
  if (!retainedReview(config)) {
    if (environment === "paper" && (profileId ?? paperReadProfileId(config)) === PAPER_OKX_PROFILE_ID && paperOkxReady(config)) return true;
    if (environment === "sandbox" && (profileId ?? sandboxReadProfileId(config)) === SANDBOX_OKX_PROFILE_ID && sandboxOkxReady(config)) return true;
    if (environment === "live" && (profileId ?? liveReadProfileId(config)) === LIVE_OKX_PROFILE_ID && liveOkxReady(config)) return true;
  }
  return localProfileReadable(config, environment);
}

function relationKey(relation: SubjectActivityRelation): string {
  return relation === "orders" ? "manager.orders:orders" : "manager.fills:fills";
}

function operationId(kind: SubjectActivityKind, relation: SubjectActivityRelation): string {
  return `execution${kind === "alpha" ? "Alpha" : "Account"}${relation === "orders" ? "Orders" : "Fills"}V1`;
}

function relationSnapshot(snapshot: ProfileProjectionSnapshot, relation: SubjectActivityRelation): ProjectionRelation | null {
  return snapshot.document.relations[relationKey(relation)] ?? null;
}

function alphaIdCandidates(id: string): readonly string[] {
  const bare = id.replace(/^alpha@v\d+@/, "");
  return [...new Set([id, bare, `alpha@v1@${bare}`])];
}

function resolveSubject(
  snapshot: ProfileProjectionSnapshot,
  kind: SubjectActivityKind,
  subjectId: string,
): {
  field: "strategy_id" | "account_id";
  value: string;
  resolution: "EXACT_ACCOUNT_ID" | "PUBLISHED_STRATEGY_ID" | "PUBLISHED_ALPHA_ID" | "DERIVED_REQUESTED_STRATEGY_ID";
  timeframe: StrategyTimeframe;
} {
  if (kind === "account") {
    return {
      field: "account_id",
      value: subjectId,
      resolution: "EXACT_ACCOUNT_ID",
      timeframe: { value: null, provenance: "UNAVAILABLE", source_field: null },
    };
  }
  const strategies = rows(snapshot, "manager.strategies:strategies");
  const candidates = alphaIdCandidates(subjectId);
  const exact = strategies.find((row) => {
    const sid = text(row.strategy_id);
    return sid !== null && candidates.includes(sid);
  });
  const alpha = exact ?? strategies.find((row) => {
    const aid = text(row.alpha_id), id = text(row.id);
    return (aid !== null && candidates.includes(aid)) || (id !== null && candidates.includes(id));
  });
  const strategyId = text(alpha?.strategy_id) ?? subjectId;
  const deployments = rows(snapshot, "manager.deployments:strategy_deployments")
    .filter((row) => text(row.strategy_id) === strategyId);
  return {
    field: "strategy_id",
    value: strategyId,
    resolution: exact ? "PUBLISHED_STRATEGY_ID" : alpha ? "PUBLISHED_ALPHA_ID" : "DERIVED_REQUESTED_STRATEGY_ID",
    timeframe: strategyTimeframe([...strategies.filter((row) => text(row.strategy_id) === strategyId), ...deployments], strategyId),
  };
}

/** BR-EX-80: source vocabulary wins; otherwise derive only the known id suffix. */
export function strategyTimeframe(
  sourceRows: readonly Record<string, ProjectionScalar>[],
  strategyId: string,
): StrategyTimeframe {
  for (const field of ["timeframe", "bar_interval", "interval", "resolution"] as const) {
    for (const row of sourceRows) {
      const value = normalizedTimeframe(row[field]);
      if (value) return { value, provenance: "PUBLISHED_SOURCE", source_field: field };
    }
  }
  const suffix = /(?:1d|4h|1h|30m|15m|5m|1m)$/i.exec(strategyId)?.[0]?.toLowerCase() ?? null;
  if (suffix && TIMEFRAMES.has(suffix)) {
    return { value: suffix as StrategyTimeframe["value"], provenance: "DERIVED_STRATEGY_ID_SUFFIX", source_field: null };
  }
  return { value: null, provenance: "UNAVAILABLE", source_field: null };
}

function normalizedTimeframe(value: ProjectionScalar | undefined): StrategyTimeframe["value"] {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return TIMEFRAMES.has(normalized) ? normalized as StrategyTimeframe["value"] : null;
}

function rows(snapshot: ProfileProjectionSnapshot, key: string): Record<string, ProjectionScalar>[] {
  return (snapshot.document.relations[key]?.items ?? []).map((row) => row.fields);
}

function text(value: ProjectionScalar | undefined): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function sourceHealth(relation: ProjectionRelation, snapshot: ProfileProjectionSnapshot) {
  return {
    availability: relation.availability,
    freshness: relation.freshness,
    completeness: relation.completeness,
    as_of_ms: epochMs(relation.as_of) ?? epochMs(snapshot.sourceAsOf?.toISOString() ?? null),
  };
}

function projectionMetadata(snapshot: ProfileProjectionSnapshot) {
  return {
    epoch_id: snapshot.projectionEpoch,
    sequence: snapshot.projectionSequence,
    source_as_of_ms: epochMs(snapshot.sourceAsOf?.toISOString() ?? null),
    received_at_ms: snapshot.receivedAt.valueOf(),
    last_successful_refresh_at_ms: snapshot.lastSuccessfulRefreshAt.valueOf(),
  };
}

function unavailableResponse(
  request: SubjectActivityRequest,
  profileId: string,
  subject: ReturnType<typeof resolveSubject>,
  relation: ProjectionRelation | null,
  snapshot: ProfileProjectionSnapshot,
  limit: number,
) {
  return {
    schema_version: "portal.execution.subject-records.v1",
    logical_operation_id: operationId(request.subjectKind, request.relation),
    authority: "PORTAL_SGP_RETAINED_CURRENT_WINDOW",
    source_authority: "TRADING_SYSTEM_CURRENT_SOURCE",
    history_semantics: "RETAINED_PORTAL_CURRENT_WINDOW_NOT_AUTHORITATIVE_REPLAY",
    environment: request.environment,
    profile_id: profileId,
    resource: { kind: request.subjectKind, id: request.subjectId, resolution: subject.resolution },
    timeframe: subject.timeframe,
    source_health: relation ? sourceHealth(relation, snapshot) : {
      availability: "UNAVAILABLE", freshness: "UNKNOWN", completeness: "UNKNOWN", as_of_ms: null,
    },
    coverage: {
      retained_row_count: 0,
      oldest_observed_at_ms: null,
      newest_observed_at_ms: null,
      source_completeness: relation?.completeness ?? "UNKNOWN",
      source_window: "CURRENT_SOURCE_CURSOR_TRAVERSAL",
    },
    state: "UNAVAILABLE",
    page: { limit, maximum_page_rows: MAXIMUM_PAGE_ROWS, returned_count: 0, has_more: false, next_cursor: null },
    records: [],
    projection: projectionMetadata(snapshot),
  };
}

function epochMs(value: string | null): number | null {
  if (!value) return null;
  return epochMsFrom(value) ?? null;
}

function cursorResourceId(principal: SubjectActivityPrincipal, request: SubjectActivityRequest, profileId: string): string {
  return `execution-subject-records:${principal.userId}:${request.environment}:${profileId}:${request.subjectKind}:${request.subjectId}:${request.relation}`;
}

function cursorFingerprint(resourceId: string, limit: number): string {
  return queryFingerprint({
    resourceId,
    limit,
    filters: [{ field: "subject", op: "eq", value: resourceId, values: [resourceId] }],
    sort: [{ field: "observed_at", direction: "desc" }, { field: "record_id", direction: "desc" }],
  });
}

const retainedFields = new Map<string, Set<string>>();
for (const binding of (["paper", "sandbox", "live"] as const).flatMap(env => profileProjectionCatalog(env))) {
  const key = `${binding.sourceId}:${binding.relation}`, fields = retainedFields.get(key) ?? new Set<string>();
  binding.fields.forEach(field => fields.add(field)); retainedFields.set(key, fields);
}
function retainedPublicFields(key: string, fields: Record<string, ProjectionScalar>) {
  const allowed = retainedFields.get(key);
  return Object.fromEntries(Object.entries(fields).filter(([field]) => allowed?.has(field)));
}
