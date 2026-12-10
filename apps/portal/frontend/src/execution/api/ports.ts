/**
 * The Execution API port.
 *
 * One interface, two implementations. Screens depend on the interface, so the
 * day `EX-BE-05a` publishes its row and OpenAPI contract the change is swapping
 * which implementation is provided — not touching a screen.
 *
 * Every method returns a `Result` rather than throwing. A thrown error has one
 * shape at the call site and this surface needs several: denied, unavailable,
 * stale and partial provoke different responses from a human, and collapsing
 * them into `catch (e)` is how they end up as one grey error box.
 */
import type { MirrorIntegrity } from "../mirrorIntegrity";
import type {
  AlphaFleetItem, BindingItem, LiveReviewPayload, ManagerListEnvelope,
  OperatorTaskCatalogue, OperatorTaskRunResult, PortfolioListEnvelope, ProfileEnvelope, QueryAnalytics,
  BindingDetailRead,
} from "./profileRead";
import type { KeysetPage, PanelStatus } from "../contracts";
import type { StageDrift } from "../hifiInsight";
import type { CompositionName, OperationalComposition } from "../operationalComposition";
import type { ApprovalRow, DecidedRow } from "../screens/ApprovalInbox";
import type { GateR1Detail, GateR2Detail, PaperExitDetail } from "./rows";
import type { DecisionGate } from "./governanceContext";
import type {
  AnalyticsEnvelope,
  BindingExposure,
  CapitalLedger,
  CapitalPreview,
  Correlation,
  CrossEquity,
  InsightBatch,
  OrderFunnel,
} from "../analytics";
import type { ConditionalGroupRead, SourceHealthRead } from "../derivedReads";
import type { RuntimeManifest } from "../runtimeManifest";
import type { StagedActivation } from "../stagedActivation";
import type { ScreenContract } from "../screenContracts";
import type { CommandCatalogue } from "../adminCatalog";
import type { CommandPlan, CommandPlanRequestInput } from "../commandPlan";
import type { IncidentDetail, OperationsQueue, WorkflowResult } from "../operations";
import type {
  AlphaResourceVersionRead,
  CanaryVersionRead,
  GovernanceParentKind,
  GovernanceParentRead,
  LiveFullVersionedOptions,
  LiveFullVersionRead,
  SandboxVersionRead,
  StageVersionedOptions,
  SubjectRecordsVersionRead,
} from "../v2/readers/dispatch";
import type { IncidentRootReadV2, OperationalQueueQueryV2, OperationalQueueReadV2 } from "../v2/readers/operationalQueue";
import type { PendingRecallDiscoveryQuery, PendingRecallDiscoveryRead } from "../v2/readers/pendingRecallDiscovery";
import type { PendingControlPreviewRead } from "../v2/readers/pendingControlPreview";
import type { PendingControlIntentWire } from "../v2/screens/operations/pendingControlIntent";
import type { StageActionEligibilityRead } from "../v2/readers/stageActionEligibility";
import type { PaperExitParentQuery, PaperExitParentRead } from "../v2/readers/paperExitParent";
import type { AccessEligibilityBatchRead, EligibilityBatchRequest } from "../v2/readers/accessSelfBatch";
import type { AccessStepUpInput, SessionStepUpOutcome } from "../v2/readers/accessStepUp";
import type { VisitDigestMarkResult, VisitDigestRead, VisitDigestSeenBody } from "../v2/readers/visitDigest";
import type { AlphaLifecycle } from "../v2/readers/alphaLifecycle";
import type { EntityKind, EntitySearch } from "../v2/readers/entitySearch";
import type { Out } from "../v2/readers/strictRead";
import type { SIBLINGS, SiblingId } from "../v2/readers/siblings.generated";
import type { IncidentChildren, OperationsAuditPage } from "../v2/readers/incidentChildren";
import type { ApprovalEvidence } from "../v2/readers/approvalEvidence";
import type { AccessSelfContextRead } from "../v2/readers/accessSelfContext";import type { ApprovalRequestLookupQuery, ApprovalRequestLookupRead } from "../v2/readers/approvalRequestLookup";
import type { CanaryControlRoom, SandboxCertification } from "../certification";
import type { LiveFullOperations } from "../liveFull";
import type { TypedCondition } from "../components/conditions";
import type { FinancialChartPayload, FinancialChartQuery, FinancialEnvironment } from "./financialChart";
import type { AlphaActivity, DeploymentQuality, PortfolioCapital, SourceHealth } from "./derivations";
import type { MarketCandlesPayload, MarketCandlesQuery } from "./marketCandles";
import type { MarketContextCandles, MarketContextQuery } from "./marketContext";
import type { RelationPage, RelationPageQuery } from "./managerRelations";
import type { ManagerDataset } from "../v2/readers/managerDataset";
import type { ManagerSeries, ManagerSeriesQuery } from "../v2/readers/managerSeries";
import type { ManagerDatasetQuery } from "./managerDatasetQuery";
import type { ObservedTimeline, ObservedTimelineQuery } from "./observedTimeline";
import type { ObservedOverview, ObservedOverviewQuery } from "../v2/readers/observedOverview";
import type {
  ObservedAlphaDeep,
  ObservedAlphaDetail,
  ObservedAlphas,
  ObservedApiWindow,
  ObservedArchivedAlphasResponse,
  ObservedOverviewSeries,
  ObservedPortfolioDeep,
  ObservedPortfolios,
} from "../v2/readers/observedAnalytics";
import type { SubjectActivityPage, SubjectActivityQuery } from "./subjectActivity";

export type Result<T> =
  | { ok: true; value: T; warnings?: readonly string[] }
  | { ok: false; status: Exclude<PanelStatus, "ok">; reason: string; /** set only by ports that keep the typed refusal apart (Observed lane) */ httpStatus?: number; code?: string };

/**
 * `CapitalPreviewRequest`, in the frontend's casing.
 *
 * All three are required by the schema. `portfolioId` and `currency` are not
 * yet published on the R2 review row — see the backend request in
 * `FRONTEND_HANDOFF.md` §8.3 — so today they are supplied by the caller.
 */
/**
 * `InsightBatchRequest`, in the frontend's casing.
 *
 * The schema caps `items` at 64. The cap is not enforced here — the server owns
 * it and a client that silently truncated would hide a request the operator
 * made — but `INSIGHT_BATCH_LIMIT` states it so a caller can page instead.
 */
export interface InsightBatchInput {
  portfolioId: string;
  items: readonly { insightId: string; alphaId: string }[];
}

export interface CapitalPreviewInput {
  portfolioId: string;
  requestedAmount: string;
  currency: string;
}

export interface InboxQuery {
  filter: string;
  /** Mutually exclusive, per BR-EX-17. Passing both is a caller bug. */
  after?: string | null;
  before?: string | null;
  limit?: number;
  /**
   * PHASE 6 (round 2): the workspace the URL named, when it named one.
   *
   * Omitted means "the caller's own". Every screen omitted it, so the one
   * PENDING approval on dev — which lives in another workspace — read as
   * "0 PENDING" rather than as "none in this workspace".
   */
  workspaceId?: string;
}

export interface InboxResult {
  /** The instant the Portal says it read the queue (the envelope's `read_at`), epoch ms; absent when it publishes none. */
  readAt?: number | null;
  page: KeysetPage<ApprovalRow>;
  counts: { pending: number; overdue: number | null; dueSoon: number | null; mine?: number | null } | null;
  /** Server-counted over the whole filter. See `ApprovalInbox.inertCount`. */
  inertCount?: number | null;
  /**
   * Recently decided, its own page. A decided request in the pending list is an
   * action item that is not one, so the two never share a query.
   */
  decided?: KeysetPage<DecidedRow> | null;
  /** The workflow contract's actor object (hi-fi header: "you are Lan · roles"). */
  actor?: { username: string; roles: readonly string[] } | null;
  policyVersion?: string | null;
  /**
   * The page rows as the server sent them. `readApprovalRow` drops creator,
   * requester and status; the V2 cockpit reads them from here and never
   * invents them when this is absent.
   */
  rawRows?: readonly unknown[];
}

/** What apply returned. A 202 and nothing more (master plan §7.3). */
/**
 * What planning returned.
 *
 * `blockers` is the field that matters: a plan may come back well-formed and
 * still be un-appliable, and the first version of this port dropped it and
 * applied anyway. `applyToken` is null exactly when the server declined to
 * issue one, which is the same condition.
 */
/**
 * The three outcomes Paper Exit speaks (`Decision.outcome` in
 * `execution-governance-paper-exit.v1`). Kept as a predicate rather than a
 * second port method because the Control API mounts one plan route and
 * discriminates on the body — so the branch belongs to the payload, not the
 * call site.
 */
export type PaperExitDecision = "PROMOTE" | "EXTEND_OBSERVATION" | "REJECT";

const PAPER_EXIT_DECISIONS: readonly string[] = ["PROMOTE", "EXTEND_OBSERVATION", "REJECT"];

export function isPaperExitDecision(decision: string): decision is PaperExitDecision {
  return PAPER_EXIT_DECISIONS.includes(decision);
}

/** The schema pins the extension to one term; it is not a free number. */
export const PAPER_EXIT_EXTENSION_DAYS = 14;

/** Which Portal-local decision a plan/apply belongs to. Each has its own command, request schema and apply schema; none borrows another's. */
export type DecisionKind = DecisionGate | "PAPER_EXIT";

/** `authority_requirements` of a plan, exactly as served. The legacy `required_approvers` is a display/quorum summary and is not carried here as authorization. */
export interface PlanAuthority {
  capability: string;
  /** `null` = no role constraint; an ADMIN label alone never grants access. */
  roleConstraint: string | null;
  workspaceMembershipRequired: boolean;
  separationOfDutiesRequired: boolean;
}

export interface DecisionPlan {
  /** The decision kind this plan was made for; the apply must name the same one. */
  kind: DecisionKind;
  authority: PlanAuthority | null;
  operationId: string;
  applyToken: string | null;
  blockers: readonly { code: string }[];
  warnings: readonly { code: string }[];
  expectedApprovalVersion: number | null;
  riskTier: string | null;
}

export interface ApplyReceipt {
  operationId: string;
  receipt: string | null;
}

export interface OperationSnapshot {
  status: string | null;
  /** Raw token preserved; `decision.ts` decides what it means. */
  verificationRaw: string | null;
  /**
   * Why nothing was relayed, verbatim.
   *
   * `execution.command-operation.v1` publishes this beside a BLOCKED status and
   * this port carried two fields out of the contract's twelve, so the reason an
   * operation was stuck never left the transport.
   */
  blockers: readonly string[];
  /** The contract's `relay_receipt`. Evidence of what the relay did. */
  relayReceipt: string | null;
  /** Whether this operation asked anything of the Trading System. */
  sourceSideEffectRequested: boolean;
}


/* ── N29 governance consumer (codex handoff 2026-08-31) ──────────────────── */

/** `POST /governance/approvals` — the loop's entry door, server-validated. */
export interface ApprovalCreateInput {
  /** Stable per submit INTENT; reused only to retry the same payload. */
  requestKey: string;
  alphaId: string;
  evidenceRunId: string;
  methodologyClaimId: string;
  summary: string;
}

/**
 * The four states the entry screen binds (N29 §4). `duplicate` carries the
 * existing approval so the UI can link it instead of apologizing; `failed`
 * carries the typed problem. A thrown fetch becomes `failed` with
 * `offline: true` — the outcome is unknown (network drop, 408, 5xx, or a 2xx whose body could not be read): the request key survives for a retry of the SAME payload.
 */
export type ApprovalCreateOutcome =
  | {
      kind: "created" | "replayed";
      approvalId: string;
      subjectLabel: string;
      status: string;
      slaDueAt: string | null;
      policyVersion: string | null;
      quorumRequired: number | null;
      requester: string | null;
      /**
       * Where the 2xx body breaks `governance.approval-create.v1` (`v2/readers/approvalCreate.ts`); set by the HTTP port, absent when nobody
       * checked or the body keeps the schema. V1 ignores it; the V2 screen reads a marked answer as "answered, not readable".
       */
      schemaViolations?: readonly string[];
    }
  | { kind: "duplicate"; existingApprovalId: string | null; reason: string; untyped?: { status: number } }
  | {
      kind: "failed";
      status: PanelStatus;
      reason: string;
      offline?: boolean;
      /**
       * Set by the HTTP port when the problem body is not the published `Problem` (its `error.code` is then not a typed code): the HTTP
       * status it answered with. V1 ignores it; the V2 screen drops the code and keeps the status (`HTTP_<status>`).
       */
      untyped?: { status: number };
    };

export type WaiverStateCode = "OPEN" | "WAIVED" | "EXPIRING" | "LAPSED";

export interface ConditionRow {
  conditionId: string;
  approvalId: string;
  gate: string;
  subjectId: string;
  subjectLabel: string;
  environment: string;
  kind: string;
  /** Server-computed. The client renders it and never re-derives it. */
  state: WaiverStateCode;
  label: string;
  statement: string;
  owner: string;
  dueAt: string | null;
  /** Dangerous flag: an unreadable value must block, never wave through. */
  blocking: boolean;
  policyVersion: string;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ConditionsPage {
  rows: readonly ConditionRow[];
  totalCount: number | null;
  filteredCount: number | null;
  nextCursor: string | null;
  prevCursor: string | null;
  hasMore: boolean;
  hasPrevious: boolean;
  /** Server read time — the anchor every due display counts from. */
  readAt: string | null;
}

export interface WaiverQuery {
  state?: WaiverStateCode;
  after?: string;
  before?: string;
  limit?: number;
}

export interface ManagerListQuery {
  /** `workspace_id`: the workspace the list is read in. Absent means the caller's HOME workspace (the server's fallback). */
  workspace_id?: string;
  environment?: "all" | "paper" | "sandbox" | "live";
  after?: string;
  before?: string;
  limit?: number;
  sort?: string;
}

export interface AlphaFleetQuery extends ManagerListQuery {
  search?: string;
  stage?: string;
  owner?: string;
  health?: string;
}

export interface BindingListQuery extends ManagerListQuery {
  environment?: "paper" | "sandbox" | "live";
  search?: string;
  venue?: string;
  state?: string;
}

export interface BlotterQuery {
  after?: string;
  before?: string;
  limit?: number;
  status?: string;
  status_bucket?: "FILLED" | "PARTIAL" | "REJECTED" | "OPEN";
  venue?: string;
  symbol?: string;
  side?: "BUY" | "SELL";
  sort?: "submitted_at_desc" | "submitted_at_asc" | "updated_at_desc";
  /**
   * The server-side scope (`executionFullBlotterV1`): applied BEFORE paging, so the totals, aggregates and
   * pages are those of the scope's own population. Any stage other than PAPER is refused by the server
   * with `N22_BLOTTER_STAGE_NOT_AVAILABLE`.
   */
  stage?: "PAPER" | "SANDBOX" | "CANARY" | "LIVE";
  deployment_id?: string;
  account_id?: string;
  alpha_id?: string;
}

export interface ExecutionApi {
  /** Optional on fixtures; real clients share only in-flight GETs in this scope. */
  withReadSignal?(signal: AbortSignal): ExecutionApi;
  getReviewCaptureCapabilities(workspaceId: string): Promise<Result<import("./reviewCapture").ReviewCaptureCapabilities>>;
  captureR2(input: import("./reviewCapture").R2CaptureInput): Promise<Result<import("./reviewCapture").ReviewCapture>>;
  createPaperExit(input: import("./reviewCapture").PaperExitCreateInput): Promise<Result<import("./reviewCapture").ReviewCapture>>;
  captureSandboxNote(input: import("./reviewCapture").SandboxNoteInput): Promise<Result<import("./reviewCapture").ReviewCapture>>;
  /** `GET /api/v1/execution/governance/approvals` */
  listApprovals(query: InboxQuery): Promise<Result<InboxResult>>;
  createApprovalRequest(input: ApprovalCreateInput): Promise<ApprovalCreateOutcome>;
  /* ── N29-FE-01 same-origin screen BFF (codex closeout 2026-08-31) ──────── */
  /** `GET /command-center` — the product snapshot (PRE-IAM-03). */
  getCommandCenterSnapshot(): Promise<Result<unknown>>;
  /** `GET /screens/{paper|sandbox|live|blotter}` — N22/N23 profile envelopes. */
  getScreenProfile(screen: "paper" | "sandbox" | "live" | "blotter"): Promise<Result<ProfileEnvelope>>;
  /** Exact, server-filtered Paper blotter page. */
  getBlotterProfile(query?: BlotterQuery): Promise<Result<ProfileEnvelope>>;
  /** `GET /compositions/{name}` — a screen's payload plus its cross-cutting evidence. */
  getOperationalComposition(name: CompositionName, query?: Readonly<Record<string, string | number | undefined>>): Promise<Result<OperationalComposition>>;
  /** `GET /alphas/{id}/stage-drift` — one alpha's equity per stage, one calendar. */
  getStageDrift(alphaId: string, days?: number): Promise<Result<StageDrift>>;
  /** `GET /alphas/equity-sparklines` — every alpha's 30-day series in one read. */
  getEquitySparklines(environment?: "paper" | "sandbox" | "live"): Promise<Result<Record<string, readonly number[]>>>;
  /** `GET /screens/paper/{id}[/vn-market]` — the workbench envelope. */
  getPaperWorkbenchProfile(deploymentId: string, variant?: "paper" | "vnm"): Promise<Result<ProfileEnvelope>>;
  /** `GET /{alphas|portfolios}/{id}/query-analytics` — N25 envelope. */
  /**
   * `options.sourceFacts: false` asks the server to leave the raw fact groups
   * empty — for screens that read those rows from the subject BFF and would
   * otherwise download them twice.
   */
  getQueryAnalytics(
    subject: "alphas" | "portfolios" | "deployments",
    subjectId: string,
    options?: { sourceFacts?: boolean; environment?: FinancialEnvironment; accountId?: string },
  ): Promise<Result<QueryAnalytics>>;
  /** `GET /commands/tasks` — the N27 operator task catalogue. */
  getOperatorTasks(): Promise<Result<OperatorTaskCatalogue>>;
  /** Runs only a server-classified CONNECTED R0 task. */
  runOperatorTask(taskId: string, params: Readonly<Record<string, string | number | boolean | null>>): Promise<Result<OperatorTaskRunResult>>;
  /** `GET /governance/approvals/{id}/live` — `governance.live-review.v1`. */
  getLiveReview(approvalId: string, workspaceId?: string): Promise<Result<LiveReviewPayload>>;
  /**
   * The R2, Paper Exit or Live review on its V1 route, read by the body's
   * `schema_version` (v2/readers/dispatch.ts). In a SCOPED_V2 workspace the
   * same route answers a V2 parent body, which the V1 readers refuse; this
   * method answers whichever the server sent, tagged, so a caller never reads
   * a V2 body as V1. A body neither reader accepts is an `unsupported` answer
   * inside an `ok` result, not a transport failure.
   */
  getGovernanceParent(kind: GovernanceParentKind, id: string, workspaceId?: string): Promise<Result<GovernanceParentRead>>;
  /** `GET /screens/accounts/{id}` — N28 typed unavailable until published. */
  getAccountBroker360(accountId: string): Promise<Result<ProfileEnvelope>>;
  /** EDS-04 exact resource BFFs. Each resolves the resource server-side first. */
  getAlpha360Resource(alphaId: string): Promise<Result<ProfileEnvelope>>;
  /**
   * UXM-07 R-3 (additive): the same route read by `schema_version`. The legacy `execution.alpha-resource.v1` envelope answers
   * `v1` (the V1 screens keep calling `getAlpha360Resource`); the SCOPED_V2 `execution.alpha-resource.v2` raw-facts body answers
   * `v2`; anything else answers `unsupported` (an `ok` answer, named by `unsupportedText`). `workspaceId` is `?workspace_id=`.
   */
  getAlpha360ResourceVersioned(alphaId: string, options?: StageVersionedOptions): Promise<Result<AlphaResourceVersionRead>>;
  getPortfolio360Resource(portfolioId: string): Promise<Result<ProfileEnvelope>>;
  getAccount360Resource(accountId: string): Promise<Result<ProfileEnvelope>>;
  getBindingResource(bindingId: string): Promise<Result<ProfileEnvelope>>;
  /** EDS-07 `GET /views/equity-chart` — viewport-sized financial series with its sampling metadata. */
  getFinancialChart(query: FinancialChartQuery): Promise<Result<FinancialChartPayload>>;
  /** EDS-05 `GET /derivations/source-health` */
  getSourceHealth(environment: FinancialEnvironment): Promise<Result<SourceHealth>>;
  /** EDS-05 `GET /derivations/deployments/{id}/execution-quality` */
  getDeploymentQuality(deploymentId: string, environment: FinancialEnvironment): Promise<Result<DeploymentQuality>>;
  /** EDS-05 `GET /derivations/portfolios/{id}/capital` */
  getPortfolioCapital(portfolioId: string, environment: FinancialEnvironment): Promise<Result<PortfolioCapital>>;
  /** EDS-05 `GET /derivations/alphas/{id}/activity` */
  getAlphaActivity(alphaId: string, environment: FinancialEnvironment): Promise<Result<AlphaActivity>>;
  /** `GET /market/venue-candles` — venue public klines (Trade Replay market context; `/market/candles` is the Manager market context). */
  getMarketCandles(query: MarketCandlesQuery): Promise<Result<MarketCandlesPayload>>;
  /**
   * The Trading System's own bars (market-context BFF, EDS-10b/11R4).
   *
   * A second source, not a replacement: the venue series says what the exchange
   * published and this one says what the Trading System recorded, and where a
   * fill sits between them is the finding. Callers try this first and fall back
   * to the venue reading, naming which one they drew.
   */
  getMarketContextCandles(query: MarketContextQuery): Promise<Result<MarketContextCandles>>;
  /** EDS-09b / EDS-10b observed timeline BFF (`/views/observed-timeline`) — a Portal observation, never a replay. */
  getObservedTimeline(query: ObservedTimelineQuery): Promise<Result<ObservedTimeline>>;
  /** Core Observed lane (`/observed/overview`): fund-level, never TS-qualified. A refusal carries `httpStatus` and `code` (see `classifyObservedFailure`). */
  getObservedOverview(query: ObservedOverviewQuery): Promise<Result<ObservedOverview>>;
  getObservedOverviewSeries?(query: { environment: "paper" | "sandbox" | "live"; window?: ObservedApiWindow }): Promise<Result<ObservedOverviewSeries>>;
  getObservedPortfolios?(query: { environment: "paper" | "sandbox" | "live"; window?: ObservedApiWindow }): Promise<Result<ObservedPortfolios>>;
  getObservedAlphas?(query: { environment: "paper" | "sandbox" | "live"; window?: ObservedApiWindow }): Promise<Result<ObservedAlphas>>;
  getObservedAlphaDetail?(alphaId: string, query: { environment: "paper" | "sandbox" | "live"; window?: ObservedApiWindow }): Promise<Result<ObservedAlphaDetail>>;
  getObservedAlphaDeep?(alphaId: string, query: { environment: "paper" | "sandbox" | "live"; window?: ObservedApiWindow }): Promise<Result<ObservedAlphaDeep>>;
  getObservedPortfolioDeep?(portfolioId: string, query: { environment: "paper" | "sandbox" | "live"; window?: ObservedApiWindow }): Promise<Result<ObservedPortfolioDeep>>;
  getObservedArchivedAlphas?(): Promise<Result<ObservedArchivedAlphasResponse>>;
  /** EDS-11R1 named relation BFF (G9): one bounded page of a screen-bound Manager relation; the Portal continuation goes back unchanged. */
  getManagerRelationPage(query: RelationPageQuery): Promise<Result<RelationPage>>;
  /**
   * BE-P4 / FE-013 + FE-033 `GET /manager/series`: the NAV, Net PnL or Return series of 1 to 4 subjects over one exact window.
   * `subjects`, `window` and `economic_partition` travel as JSON-encoded query values, as the OpenAPI says. Any non-2xx, any
   * network failure and any body the reader refuses is a typed `unavailable` (never an empty series, never a zero line); a
   * request the server would refuse (no subject, five subjects, a duplicate) is refused here without a fetch.
   */
  getManagerSeries(query: ManagerSeriesQuery): Promise<Result<ManagerSeries>>;
  /**
   * BE-P1 / BE-P4 / FE-012 / FE-027 / FE-033 `GET /manager/{fund-overview|fleet|portfolios/:id/overview|alphas/:id/overview|
   * accounts/:id/overview|deployments/:id/overview}`: the Manager DATASET of one surface in one environment (rows, groups, page,
   * capital statements). The query is encoded exactly as the OpenAPI says (JSON for `window`, `filters`, `sort`,
   * `economic_partition`; comma lists for `stage_filter`, `group_by`). Any non-2xx, any network failure, a body of another
   * schema, a body the reader refuses and a well-formed body that ANSWERS ANOTHER QUESTION (another surface, environment, scope,
   * window, page size, grouping, filter or stage) is a typed `unavailable` with its code: never an empty table, never partial
   * rows. A request the server would refuse (unknown field or operator, a doubled operand, an `IN` over 32 values, a backwards
   * window, `after` with `before`) is refused here without a fetch.
   */
  getManagerDataset(query: ManagerDatasetQuery): Promise<Result<ManagerDataset>>;
  /**
   * BR-EX-81 exact subject history through the Portal durable retained-current
   * mirror.  This is deliberately separate from the generic relation page:
   * callers cannot choose a Manager relation, source cursor or source host.
   */
  getSubjectActivity(query: SubjectActivityQuery): Promise<Result<SubjectActivityPage>>;
  /** UXM-07 R-3 (additive): `getSubjectActivity` read by `schema_version` (`subject-records.v1` or `.v2`); same query, same opaque cursor. */
  getSubjectActivityVersioned(query: SubjectActivityQuery): Promise<Result<SubjectRecordsVersionRead>>;
  /** `GET /alphas` — BR-EX-72 bounded Fleet projection. */
  getAlphaFleet(query?: AlphaFleetQuery): Promise<Result<ManagerListEnvelope<AlphaFleetItem>>>;
  /** `GET /portfolios` — BR-EX-76 all-profile portfolio identity list. */
  listPortfolios(query?: { workspaceId?: string }): Promise<Result<PortfolioListEnvelope>>;
  /** `GET /broker-bindings` — BR-EX-72 bounded binding projection. */
  getBindings(query?: BindingListQuery): Promise<Result<ManagerListEnvelope<BindingItem>>>;
  /** `GET /broker-bindings/{id}` — narrow, non-secret binding detail. */
  getBindingDetail(bindingId: string, environment?: "paper" | "sandbox" | "live"): Promise<Result<BindingDetailRead>>;

  getWaivers(query?: WaiverQuery): Promise<Result<ConditionsPage>>;
  /** `GET /api/v1/execution/governance/approvals/{id}/r1` */
  getGateR1(approvalId: string, workspaceId?: string): Promise<Result<GateR1Detail>>;
  /** `GET /api/v1/execution/governance/approvals/{id}/r2` */
  getGateR2(approvalId: string, workspaceId?: string): Promise<Result<GateR2Detail>>;
  /**
   * `POST /api/v1/execution/approvals/{approvalId}/capital-preview`
   *
   * A POST, and not because it mutates anything — it does not. The engine needs
   * the portfolio, the amount and the currency to compute against, and the
   * published operation takes them as a body. Writing it as a GET with a query
   * string, which is what this was until the generated types were consulted,
   * produces a 405 against the real service.
   *
   * Its own call rather than a field of `getGateR2`, because the preview is
   * recomputed when the amount changes and the rest of the review is not.
   * Folding them together would either refetch the whole review on every
   * keystroke or serve a preview for an amount the reviewer has already moved
   * past — the second being the dangerous one.
   */
  /** `GET /api/v1/execution/deployments/{id}/certification` */
  getSandboxCertification(deploymentId: string): Promise<Result<SandboxCertification>>;
  /** `GET /api/v1/execution/deployments/{id}/canary` */
  getCanaryControlRoom(deploymentId: string): Promise<Result<CanaryControlRoom>>;
  /** `GET /api/v1/execution/deployments/{id}/live` */
  getLiveFullOperations(deploymentId: string): Promise<Result<LiveFullOperations>>;
  /**
   * The three stage routes above, read by the body's `schema_version`
   * (v2/readers/dispatch.ts). In a SCOPED_V2 workspace the SAME route answers
   * `portal.execution.following-parent.v2` (certification, canary) or
   * `portal.execution.live-source-operations.v2` (live), which the V1 methods
   * above refuse. These answer whichever the server sent, tagged: `v1` (the
   * existing V1 value), `v2` (the strict V2 value) or `unsupported` (a later or
   * foreign version, a malformed body, an unreadable response: named by
   * `unsupportedText`, never a partial V1-shaped object and never the body).
   * `unsupported` is an `ok` answer, not a failure: a refusal (403/404/409/503),
   * a network failure and an aborted read are `ok: false` with the typed status.
   * The V1 methods are unchanged and V1 screens keep calling them.
   * `workspaceId` is `?workspace_id=`; omitted means the caller's own.
   */
  getSandboxCertificationVersioned(deploymentId: string, options?: StageVersionedOptions): Promise<Result<SandboxVersionRead>>;
  getCanaryVersioned(deploymentId: string, options?: StageVersionedOptions): Promise<Result<CanaryVersionRead>>;
  /**
   * `panel` (one of the ten pageable Live panels) advances that panel and every
   * other panel answers its first page; `cursor` is the opaque continuation the
   * server issued for that panel and requires `panel`. A panel outside the
   * published enum, or a cursor without a panel, is `unavailable` with no request.
   */
  getLiveFullVersioned(deploymentId: string, options?: LiveFullVersionedOptions): Promise<Result<LiveFullVersionRead>>;
  /**
   * `GET /api/v1/execution/operations` — the triage queue.
   *
   * Cursors are opaque and mutually exclusive, exactly as the inbox's are: a
   * page requested in both directions is a page whose position the client
   * cannot place.
   */
  listOperations(query: {
    workspaceId?: string;
    after?: string;
    before?: string;
    limit?: number;
    triageState?: string;
    environment?: string;
    sourceStatus?: string;
  }): Promise<Result<OperationsQueue>>;
  /**
   * `POST /api/v1/execution/operations/{id}/acknowledge`
   *
   * A Portal record. `expected_workflow_version` is mandatory, and a 409 means
   * the row moved — refresh and review, never blind retry.
   */
  acknowledgeOperation(input: {
    operationId: string;
    workspaceId: string;
    requestKey: string;
    expectedWorkflowVersion: number;
  }): Promise<Result<WorkflowResult>>;
  /**
   * `POST /api/v1/execution/operations/{id}/resolve`
   *
   * Requires a reason AND an evidence hash. Acknowledging first is the server's
   * rule as well as the screen's.
   */
  resolveOperation(input: {
    operationId: string;
    workspaceId: string;
    requestKey: string;
    expectedWorkflowVersion: number;
    reason: string;
    evidenceHash: string;
  }): Promise<Result<WorkflowResult>>;
  /** `GET /api/v1/execution/operations/incidents/{id}` */
  getIncident(incidentId: string, workspaceId?: string): Promise<Result<IncidentDetail>>;
  /**
   * `GET /api/v1/execution/operations`, read as the V2 current operational
   * queue (`portal.execution.operational-queue.v2`).
   *
   * The path answers either the legacy queue or V2; this method discriminates
   * on `schema_version` and answers `unsupported_shape` for anything else
   * rather than mis-reading it. `assigned_to` is deliberately not a parameter:
   * the server answers 400 for it.
   */
  listOperationalQueueV2(query: OperationalQueueQueryV2): Promise<Result<OperationalQueueReadV2>>;
  /**
   * `GET /api/v1/execution/operations/incidents/{id}`, read as the V2 current
   * root (`portal.execution.incident-current-root.v2`). Same discrimination
   * as `listOperationalQueueV2`.
   */
  getIncidentRootV2(incidentId: string, workspaceId?: string): Promise<Result<IncidentRootReadV2>>;
  /**
   * `GET /api/v1/execution/pending-recalls` (FE-062): the still-open recalls THIS PORTAL controlled on one exact resource,
   * read as `portal.execution.pending-recall-discovery.v1`. Additive and read-only. A recall the Portal never controlled is not
   * discoverable (the body says so as `untracked_recalls`), so an empty list is never "no open recall exists". A body that does not
   * answer the resource asked, or does not read, is a typed `unavailable`, never an empty list.
   */
  getPendingRecallDiscovery(query: PendingRecallDiscoveryQuery): Promise<Result<PendingRecallDiscoveryRead>>;
  /**
   * `POST /api/v1/execution/pending-recalls/preview` (RV-10): a ROLLBACK preview of one named continuation of a recall the Portal
   * controlled (`portal.execution.pending-recall-preview.v1`). The five `expected_versions` in the intent are the served counters of
   * that recall, built by `buildPendingControlIntent`; a screen never types them. The idempotency key travels as the
   * `x-portal-idempotency-key` header and equals the intent's. A submit is a different route and is not in this port. A refusal is
   * a typed `{ ok: false }` whose reason starts with the closed code; a body that does not read, or answers another operation or
   * recall, is `unavailable`, never an allowed preview.
   */
  previewPendingControl(intent: PendingControlIntentWire): Promise<Result<PendingControlPreviewRead>>;
  /**
   * `GET /api/v1/execution/governance/stage-action-eligibility` (FE-068): the caller's own ADVISORY answer for the ten stage
   * actions (`portal.stage-action-eligibility.v1`). It only explains a control that is off; it never enables one. A missing or
   * failed read keeps the generic reason the control already had.
   */
  getStageActionEligibility(workspaceId?: string): Promise<Result<StageActionEligibilityRead>>;
  /**
   * `GET /api/v1/execution/governance/paper-exit/parent` (RV-10): the R2 parent of one deployment as the `PAPER_EXIT_CREATE`
   * capture context the Paper exit request is bound to (`governance.paper-exit-parent.v1`). `NONE` is a published answer (the
   * deployment has no R2). A body for another deployment or workspace than the one asked is `unavailable`, never a context. The
   * context only binds the request; the write route rechecks every pin.
   */
  getPaperExitParent(query: PaperExitParentQuery): Promise<Result<PaperExitParentRead>>;
  /**
   * `GET /api/admin/profile-access/v2/eligibility/batch` (FE-068): 1 to 8 resources x the same 1 to 16 actions, with a typed
   * step-up state (`portal.self-eligibility-batch.v1`). Advisory; the single-resource `portal.self-eligibility.v1` is unchanged.
   */
  getSelfEligibilityBatch(request: EligibilityBatchRequest): Promise<Result<AccessEligibilityBatchRead>>;
  /**
   * `GET /api/v1/execution/visit-digest?workspace_id=` (Codex package 3, `portal.execution.visit-digest.v1`): the Portal's own
   * last-seen OBSERVATION baseline of this user in this workspace compared with the current authorized command-center slice.
   * A GET never writes. `NO_BASELINE` is a first visit; `coverage` is bounded observations, never an event history. A body for another
   * workspace than the one asked is `unavailable`. Not polled: it is read on open and on an explicit Refresh.
   */
  getVisitDigest(workspaceId?: string): Promise<Result<VisitDigestRead>>;
  /**
   * `POST /api/v1/execution/visit-digest/seen?workspace_id=` with `x-portal-csrf`: acknowledges the digest the user is looking at, with
   * the `mark_seen` body of that GET (snapshot revision and expected baseline version). Only an explicit user action calls it, and only when
   * `may_mark_seen`. A 409 (another tab acknowledged, or the source moved) is `conflict`: read again and let the user act again. A 503 or a
   * failure to read the answer is `unavailable` and changes nothing the screen already shows.
   */
  markVisitDigestSeen(workspaceId: string | undefined, body: VisitDigestSeenBody): Promise<VisitDigestMarkResult>;
  /**
   * `POST /api/admin/profile-access/v2/step-up` (FE-015/060, BE-P7): the caller re-enters their OWN password to open THIS session's
   * step-up for one proof family (`portal.access-step-up.v1`). The body always names the family. CSRF and a fresh idempotency key
   * travel as headers; the browser adds `Origin`. The password is an argument of this call only: the adapter puts it in the JSON
   * body and keeps it nowhere else. A 200 is not an `ACTIVE` row and not a grant: re-read the eligibility batch.
   */
  postSessionStepUp(input: AccessStepUpInput): Promise<SessionStepUpOutcome>;
  /**
   * `GET /api/admin/profile-access/v2/self-context` (FE-057/058/038, BE-P7): the member's own default workspace (or a typed absence),
   * the self-only entry route and the typed no-operation branch for account management (`portal.self-context.v1`). Takes no query.
   * Advisory and current-only: never a permit. An unreadable body or another schema is a typed `unavailable`, never a guessed workspace.
   */
  getSelfContext(): Promise<Result<AccessSelfContextRead>>;
  /**
   * `GET /api/v1/execution/governance/approvals/request-lookup` (FE-069): what replaying a `request_key` would do, for the caller's
   * own requests (`governance.approval-request-lookup.v1`). A read: it writes nothing and creates nothing.
   */
  lookupApprovalRequest(query: ApprovalRequestLookupQuery): Promise<Result<ApprovalRequestLookupRead>>;
  /**
   * `GET /api/v1/quantbt/runs/alpha-catalogue` (FE-069, `researchRunLibraryAlphaCatalogueV1`): ONE page of the workspace's run-derived alpha
   * facet (not the Alpha Registry, not a create grant). Optional: a port that does not offer it leaves the picker on the run list's own
   * catalogue. Never throws; a failure is a typed word, never server prose. Traversal and its fences live in `traverseAlphaCatalogue`.
   */
  getRunLibraryAlphaCataloguePage?(query: import("../v2/readers/runLibraryAlphaCatalogue").AlphaCatalogueQuery): Promise<import("../v2/readers/runLibraryAlphaCatalogue").AlphaCataloguePageAnswer>;
  /**
   * `GET /api/v1/execution/deployments/{deploymentId}/equity-projection` (R-C, `executionEquityProjection`): the deployment's equity, drawdown
   * and an approved-band projection. The real route is source-dark and unmounted (`runtime_active` is the constant false), so real screens keep
   * their typed absence; only the fixture lane serves it. Optional; never throws; a failure is a typed word, never server prose.
   */
  getEquityProjection?(query: import("../v2/readers/equityProjection").EquityProjectionQuery): Promise<import("../v2/readers/equityProjection").EquityProjectionAnswer>;
  /**
   * `GET /api/v1/execution/governance/approvals/{approval_id}/evidence` (WP-K, `portal.execution.approval-evidence.v1`): the evidence beside one
   * request (prior economic history, evidence diff, obligations still open, receipt preview, the Portal's evaluation time). Optional: a port
   * that does not offer it, or a route nothing serves yet, leaves the cockpit panels on their typed absence.
   */
  getApprovalEvidence?(approvalId: string, workspaceId?: string): Promise<Result<ApprovalEvidence>>;
  /**
   * `GET /api/v1/execution/alphas/{alpha_id}/lifecycle` (WP-K, `portal.execution.alpha-lifecycle.v1`): stage transitions with criteria, decider, actor
   * and receipt; the unified event feed; the regime fit apart from the score; Net PnL per venue. Optional, like the approval evidence: a port or a
   * route that does not offer it leaves Alpha 360 on what it read before.
   */
  getAlphaLifecycle?(alphaId: string, environment?: "paper" | "sandbox" | "live", workspaceId?: string): Promise<Result<AlphaLifecycle>>;
  /**
   * `GET /api/v1/execution/operations/incidents/{incident_id}/children` (WP-K, `portal.execution.incident-children.v1`): the evidence, assignee, resolution gate,
   * timeline and original targets of a scoped incident, which the V2 root does not carry. Optional: absent leaves the incident page on its typed absences.
   */
  getIncidentChildren?(incidentId: string, workspaceId?: string): Promise<Result<IncidentChildren>>;
  /**
   * `GET /api/v1/execution/operations/audit` (WP-K, `portal.execution.operations-audit.v1`): actor, action, subject, time and receipt of the operations
   * workflow, newest first, keyset paged. Optional: absent leaves the Audit tab on the workflow record of the loaded rows.
   */
  getOperationsAudit?(query?: { workspaceId?: string; limit?: number; after?: string; incidentId?: string }): Promise<Result<OperationsAuditPage>>;
  /**
   * `GET /api/v1/execution/search` (WP-K, `portal.execution.entity-search.v1`): the command bar's cross-entity search, per kind at most `limit` rows already
   * scoped to the caller (an unauthorized entity is absent). Optional: absent leaves the bar fanning out to the list reads.
   */
  searchEntities?(query: { q: string; kinds?: readonly EntityKind[]; limit?: number; workspaceId?: string }): Promise<Result<EntitySearch>>;
  /**
   * WP-K second pass: one of the small sibling reads (visit digest, controls, obligations, portfolio members, account profile, readiness, reconciliation,
   * limits, cost events, report snapshots, recovery events, grants), strictly read by the reader GENERATED from the same definition as its schema
   * (`siblings.generated.ts`). Optional: a port or a route that does not offer it leaves the screen on its typed absence. `params` are the path and
   * query values the definition names (`portfolio_id`, `workspace_id`, `subject_type`, ...).
   */
  getSibling?<K extends SiblingId>(id: K, params?: Readonly<Record<string, string>>): Promise<Result<SiblingBody<K>>>;
  /** `POST /api/v1/execution/digest/baseline` (WP-K, GAP-7): move this user's digest baseline for the workspace to the named cut (mark seen). Fixture-served only today. */
  /**
   * `POST /api/v1/execution/commands/plans` with the EXECUTION_COMMAND body.
   *
   * Distinct from `planDecision`, which plans a GOVERNANCE decision on the same
   * route. Same endpoint, different envelope — the controller discriminates on
   * the body, and folding the two together here would make the caller choose a
   * shape by guessing.
   */
  planCommand(input: CommandPlanRequestInput): Promise<Result<CommandPlan>>;
  /**
   * `GET /api/v1/execution/commands/catalog` — ADMIN only.
   *
   * A 403 for a non-ADMIN actor is not a failure to report as "unavailable":
   * it is an answer, and the catalogue must not leak through the error text.
   * The adapter maps it to `denied` with a sentence that names neither an entry
   * nor a count.
   */
  getCommandCatalogue(query?: {
    workspaceId?: string;
    environment?: string;
    targetType?: string;
    targetId?: string;
    riskTier?: string;
  }): Promise<Result<CommandCatalogue>>;
  /**
   * The five analytics reads, alongside the capital preview that was already
   * here. Each returns its parsed domain object with the envelope beside it —
   * both or neither, for the reason the preview states: a figure without its
   * authority and freshness is an unattributed claim, and every one of these
   * screens exists to attribute.
   *
   * `GET /api/v1/execution/orders/{orderId}/funnel`
   */
  getOrderFunnel(
    orderId: string,
  ): Promise<Result<{ funnel: OrderFunnel; envelope: AnalyticsEnvelope }>>;
  /**
   * `POST /api/v1/execution/alphas/{alphaId}/insight-previews`
   *
   * A POST because the batch is a body, not a query string: the schema caps it
   * at 64 items and a URL cannot carry them safely.
   */
  getInsightBatch(
    alphaId: string,
    request: InsightBatchInput,
  ): Promise<Result<{ batch: InsightBatch; envelope: AnalyticsEnvelope }>>;
  /** `GET /api/v1/execution/portfolios/{portfolioId}/correlation` */
  getCorrelation(
    portfolioId: string,
    environment?: FinancialEnvironment,
  ): Promise<Result<{ correlation: Correlation; envelope: AnalyticsEnvelope }>>;
  /** `GET /api/v1/execution/portfolios/{portfolioId}/capital-ledger` */
  getCapitalLedger(
    portfolioId: string,
    environment?: FinancialEnvironment,
  ): Promise<Result<{ ledger: CapitalLedger; envelope: AnalyticsEnvelope }>>;
  /**
   * `GET /api/v1/execution/runtime-manifest`
   *
   * The server's own page/byte/cursor bounds. Read once per session; the
   * screens take their limits from it instead of writing them down.
   */
  /** `GET /derivations/source-health` — per-profile health, in one read. */
  getSourceHealthRead(): Promise<Result<SourceHealthRead>>;
  /**
   * `GET /governance/approvals/history` — decisions already taken.
   *
   * Rows come back as `DecidedRow`, read by the same parser the inbox has
   * always used for this contract.
   */
  getApprovalHistory(workspaceId?: string): Promise<Result<{ rows: readonly DecidedRow[]; totalCount: number | null; deliveryProfile: string | null }>>;
  /** `GET /derivations/conditional-groups/{groupId}` — the legs of one group. */
  getConditionalGroup(groupId: string, environment: string): Promise<Result<ConditionalGroupRead>>;
  /**
   * `GET /activation/capabilities` — what the owner has switched on.
   *
   * A read, never a grant: nothing in this Portal changes an activation.
   */
  getActivationCapabilities(): Promise<Result<StagedActivation>>;
  getRuntimeManifest(): Promise<Result<RuntimeManifest>>;
  /**
   * `GET /api/v1/execution/screen-contracts`
   *
   * The catalogue the parity gate compares against the registry, and the place
   * a screen learns that the server does not serve it.
   */
  getScreenContracts(): Promise<Result<readonly ScreenContract[]>>;
  /**
   * `GET /api/v1/execution/portfolios/{portfolioId}/cross-equity`
   *
   * The Cross-portfolio panel's standings, aggregated by the store. The screen
   * used to build these by draining the whole equity relation in the browser.
   */
  getCrossEquity(
    portfolioId: string,
    environment?: FinancialEnvironment,
  ): Promise<Result<{ crossEquity: CrossEquity; envelope: AnalyticsEnvelope }>>;
  /** `GET /durable-mirror/integrity` — the mirror's own gap and conflict aggregate. */
  getMirrorIntegrity(environment: "paper" | "sandbox" | "live"): Promise<Result<MirrorIntegrity>>;
  /** `GET /api/v1/execution/broker-bindings/{bindingId}/exposure` */
  getBindingExposure(
    bindingId: string,
  ): Promise<Result<{ exposure: BindingExposure; envelope: AnalyticsEnvelope }>>;
  getCapitalPreview(
    approvalId: string,
    request: CapitalPreviewInput,
  ): Promise<Result<{ preview: CapitalPreview; envelope: AnalyticsEnvelope }>>;
  /** `GET /api/v1/execution/governance/exit-reviews/{id}` */
  getPaperExit(reviewId: string, workspaceId?: string): Promise<Result<PaperExitDetail>>;
  /** `POST /api/v1/execution/governance/approvals/{id}/decision-plans` */
  /**
   * Plan a governance decision.
   *
   * Shaped to `DecisionPlanRequestSchema` in the Control API rather than to the
   * generic command envelope the first draft imagined. Four things that schema
   * requires and the first version did not send: a literal `schema_version`, a
   * `workspace_id`, `expected_approval_version` as a **positive integer**, and
   * a `condition` whenever the decision is `APPROVE_WITH_CONDITION` — the
   * schema rejects that decision without one, and rejects a condition with any
   * other decision.
   */
  planDecision(input: {
    /** Which decision this is. Defaults to R1 for a verb that is not a Paper Exit outcome; Paper Exit outcomes are always Paper Exit. */
    gate?: DecisionGate;
    /** Approval or exit-review identifier. One command type per gate. */
    approvalId: string;
    workspaceId: string;
    decision:
      | "APPROVE"
      | "DENY"
      | "APPROVE_WITH_CONDITION"
      /** N09: typed request-changes verb — requires a reason like every decision. */
      | "REQUEST_CHANGES"
      | "PROMOTE"
      | "EXTEND_OBSERVATION"
      | "REJECT";
    /** The schema floor is eight characters; a one-word reason is refused. */
    reason: string;
    /**
     * Required for `APPROVE_WITH_CONDITION` and `REQUEST_CHANGES` (the remediation asked for), refused for anything else.
     *
     * Typed objects, not a flattened string (BR-EX-29). The server checks each
     * one for an owner, compares its expiry against its deadline and rejects
     * duplicates — none of which is possible against prose, which is why the
     * singular `condition` is gone from the write path entirely.
     */
    conditions?: readonly TypedCondition[];
    /**
     * Optimistic concurrency, as an integer.
     *
     * `null` means the row did not publish one; the caller must not invent a
     * version, because a plan that claims the wrong one either fails loudly or
     * decides against a request that has moved.
     */
    expectedApprovalVersion: number | null;
    evidenceHashes?: readonly string[];
    /** BR-EX-18. Belongs to the intent, reused across retries of that intent. */
    requestKey: string;
  }): Promise<Result<DecisionPlan>>;
  /**
   * `POST /api/v1/execution/operations/{id}/apply` — returns 202 only.
   *
   * The operation id travels in the path and the token in the body, which is
   * what the route actually is — my first rewrite of this put both in a body
   * at `/governance/operations/apply`, a path that does not exist. The token is
   * what binds this apply to that plan; re-deriving the pair client-side would
   * let an apply reach a plan it was never issued for.
   */
  applyPlan(
    operationId: string,
    applyToken: string,
    workspaceId: string,
    /** The kind the plan was made for (`DecisionPlan.kind`): it picks the apply schema. */
    kind?: DecisionKind,
  ): Promise<Result<ApplyReceipt>>;
  /** `GET /api/v1/execution/operations/{id}` */
  pollOperation(operationId: string): Promise<Result<OperationSnapshot>>;
}

/** Shorthand for the state every unwired endpoint is in today. */
export function unavailable(reason: string): Result<never> {
  return { ok: false, status: "unavailable", reason };
}

export function denied(reason: string): Result<never> {
  return { ok: false, status: "denied", reason };
}

/** The typed body of one sibling read (the wire names, snake_case; a section is NO_SOURCE / NOT_READ / PUBLISHED). */
export type SiblingBody<K extends SiblingId> = Out<(typeof SIBLINGS)[K]["read"]>;
