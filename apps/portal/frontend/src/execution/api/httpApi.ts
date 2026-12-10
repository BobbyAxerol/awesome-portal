/**
 * The real HTTP implementation.
 *
 * It is complete and it currently answers `unavailable` for everything, which
 * is the correct behaviour rather than a stub. Registry revision 4 ships every
 * screen with `query_enabled: false` and all four command tiers off, so the
 * policy gate below refuses before a request is made.
 *
 * Refusing early rather than letting the request fail is the deny-by-default
 * rule applied to the network: a call the registry has already said no to is
 * not worth making, and a 403 arriving thirty seconds later is a worse
 * explanation than the one the registry can give immediately.
 *
 * When `EX-BE-05a` publishes its contract, what changes here is the row
 * mapping. The transport, the error mapping and the policy gate are done.
 */
import { readMirrorIntegrity } from "../mirrorIntegrity";
import { sharedRead } from "./sharedRead";
import { normaliseScreenBody, SCREEN_CONTRACT_MISMATCH, SCREEN_V2_MEDIA_TYPE } from "./screenV2";
import {
  panelStatusForHttp,
  readKeysetPage,
  readOperation,
  newRequestKey,
  readProblem,
} from "../adapter";
import { governanceWriteBlocked, type DeliveryPolicy } from "../profile";
import { readApprovalRow, readDecidedRow, readGateR1Detail, readGateR2Detail, readPaperExitDetail } from "./rows";
import type { DecidedRow } from "../screens/ApprovalInbox";
import {
  INSIGHT_BATCH_LIMIT,
  readAnalyticsEnvelope,
  readBindingExposure,
  readCapitalLedger,
  readCapitalPreview,
  readCorrelation,
  readCrossEquity,
  readInsightBatch,
  readOrderFunnel,
} from "../analytics";
import { analyticsFailureReason, readAnalyticsFailure } from "../analyticsProblem";
import { readCommandCatalogue } from "../adminCatalog";
import { readIncidentDetail, readOperationsQueue, readWorkflowResult } from "../operations";
import {
  readAlphaResourceByVersion,
  readCanaryByVersion,
  readGovernanceParentByKind,
  readLiveFullByVersion,
  readSandboxByVersion,
  readSubjectRecordsByVersion,
  stageVersionedSearch,
  FOLLOWING_STAGE_INCLUDES,
  unsupportedText,
  type GovernanceParentKind,
  type GovernanceParentRead,
  type VersionRead,
} from "../v2/readers/dispatch";
import { refusalReason } from "./schemaGuard";
import { readPaperWorkbenchProfile } from "../v2/readers/paperRead";
import { paperProfileOfAccountId, selectedPaperProfile, withPaperProfile } from "../paperProfile";
import { DUPLICATE_OPEN_APPROVAL, approvalCreateViolations, duplicateApprovalId, problemViolations } from "../v2/readers/approvalCreate";
import { operationalQueueSearch, readIncidentRootV2, readOperationalQueueV2 } from "../v2/readers/operationalQueue";
import { pendingRecallDiscoveryAnswers, pendingRecallDiscoveryUrl, readPendingRecallDiscoveryV1 } from "../v2/readers/pendingRecallDiscovery";
import {
  PENDING_CONTROL_PREVIEW_PATH, pendingControlWords, previewAnswers, readPendingControlPreviewV1, readPendingControlProblemV1,
} from "../v2/readers/pendingControlPreview";
import { readStageActionEligibilityV1, stageActionEligibilityUrl } from "../v2/readers/stageActionEligibility";
import { paperExitParentAnswers, paperExitParentUrl, readPaperExitParentV1 } from "../v2/readers/paperExitParent";
import { accessEligibilityBatchUrl, eligibilityBatchAnswers, readAccessEligibilityBatch } from "../v2/readers/accessSelfBatch";
import { ACCESS_SELF_CONTEXT_PATH, readAccessSelfContext } from "../v2/readers/accessSelfContext";
import { VISIT_DIGEST_PATH, VISIT_DIGEST_SEEN_PATH, readVisitDigest, visitDigestAnswers, visitDigestQuery } from "../v2/readers/visitDigest";
import { ACCESS_STEP_UP_PATH, accessStepUpAnswers, accessStepUpBody, readAccessStepUp } from "../v2/readers/accessStepUp";
import { incidentChildrenAnswers, incidentChildrenPath, operationsAuditPath, readIncidentChildrenV1, readOperationsAuditV1 } from "../v2/readers/incidentChildren";
import { run } from "../v2/readers/strictRead";
import { SIBLINGS, type SiblingId } from "../v2/readers/siblings.generated";
import { entitySearchAnswers, entitySearchPath, readEntitySearchV1 } from "../v2/readers/entitySearch";
import { alphaLifecycleAnswers, alphaLifecyclePath, readAlphaLifecycleV1 } from "../v2/readers/alphaLifecycle";
import { approvalEvidenceAnswers, approvalEvidencePath, readApprovalEvidenceV1 } from "../v2/readers/approvalEvidence";
import { fetchEquityProjection } from "../v2/readers/equityProjection";
import { fetchAlphaCataloguePage } from "../v2/readers/runLibraryAlphaCatalogue";
import { approvalRequestLookupAnswers, approvalRequestLookupUrl, readApprovalRequestLookupV1 } from "../v2/readers/approvalRequestLookup";
import { readCanaryControlRoom, readSandboxCertification } from "../certification";
import { readLiveFullOperations } from "../liveFull";
import type { WorkflowResult } from "../operations";
import { financialChartPath, readFinancialChart, type FinancialChartPayload, type FinancialChartQuery, type FinancialEnvironment } from "./financialChart";
import { readAlphaActivity, readDeploymentQuality, readPortfolioCapital, readSourceHealth } from "./derivations";
import { marketCandlesPath, readMarketCandles, type MarketCandlesPayload, type MarketCandlesQuery } from "./marketCandles";
import { marketContextCandlesPath, readMarketContextCandles, type MarketContextCandles, type MarketContextQuery } from "./marketContext";
import { readRelationPage, relationPagePath, type RelationPage, type RelationPageQuery } from "./managerRelations";
import { encodeManagerSeriesQuery, readManagerSeries, seriesAnswersQuery, type ManagerSeries, type ManagerSeriesQuery } from "../v2/readers/managerSeries";
import { readManagerDataset, type ManagerDataset } from "../v2/readers/managerDataset";
import { datasetQueryMismatch, encodeManagerDatasetQuery, managerDatasetPath, type ManagerDatasetQuery } from "./managerDatasetQuery";
import { observedOverviewPath, readObservedOverview, type ObservedOverview, type ObservedOverviewQuery } from "../v2/readers/observedOverview";
import {
  readObservedAlphaDeep,
  readObservedAlphaDetail,
  readObservedAlphas,
  readObservedArchivedAlphas,
  readObservedOverviewSeries,
  readObservedPortfolioDeep,
  readObservedPortfolios,
  type ObservedAlphaDeep,
  type ObservedAlphaDetail,
  type ObservedAlphas,
  type ObservedApiWindow,
  type ObservedArchivedAlphasResponse,
  type ObservedOverviewSeries,
  type ObservedPortfolioDeep,
  type ObservedPortfolios,
} from "../v2/readers/observedAnalytics";
import { observedTimelinePath, readObservedTimeline, type ObservedTimeline, type ObservedTimelineQuery } from "./observedTimeline";
import { readSubjectActivity, subjectActivityPath, type SubjectActivityPage, type SubjectActivityQuery } from "./subjectActivity";
import {
  commandPlanRequest,
  readCommandPlan,
  readPayloadRejection,
  readRelayDenial,
} from "../commandPlan";
import { toConditionWire } from "../conditionWire";
import type {
  ApplyReceipt,
  ExecutionApi,
  InboxQuery,
  InboxResult,
  OperationSnapshot,
  Result,
} from "./ports";
import { isPaperExitDecision, PAPER_EXIT_EXTENSION_DAYS, unavailable, type DecisionKind, type PlanAuthority } from "./ports";
import { DECISION_COMMANDS } from "./governanceContext";
import type { ApprovalCreateInput, ApprovalCreateOutcome, ConditionsPage, SiblingBody, WaiverQuery } from "./ports";
import type { StageDrift } from "../hifiInsight";
import { readOperationalComposition, type CompositionName, type OperationalComposition } from "../operationalComposition";
import type { AlphaFleetQuery, BindingListQuery, BlotterQuery } from "./ports";
import { readApprovalCreated, readConditionsPage } from "./rows";
import {
  readAlphaFleet, readBindingDetail, readBindings, readLiveReview,
  readOperatorTaskRunResult, readOperatorTasks, readPortfolioList, readProfileEnvelope, readQueryAnalytics,
  BindingDetailRead,
} from "./profileRead";
import type {
  AlphaFleetItem, BindingItem, LiveReviewPayload, ManagerListEnvelope,
  OperatorTaskCatalogue, PortfolioListEnvelope, ProfileEnvelope, QueryAnalytics,
} from "./profileRead";
import {
  readApprovalHistoryEnvelope,
  readConditionalGroup,
  readSourceHealthRead,
  type ConditionalGroupRead,
  type SourceHealthRead,
} from "../derivedReads";
import { readRuntimeManifest } from "../runtimeManifest";
import { readStagedActivation, type StagedActivation } from "../stagedActivation";
import { readScreenContracts, type ScreenContract } from "../screenContracts";
import type { CapitalPreviewInput, InsightBatchInput } from "./ports";
import type { components } from "@portal/contracts-analytics";
import type { components as GovernanceComponents } from "@portal/contracts-governance";
import { readReviewCapture, readReviewCaptureCapabilities, REVIEW_CAPTURE_OUTCOME_UNKNOWN, type R2CaptureInput, type PaperExitCreateInput, type SandboxNoteInput } from "./reviewCapture";

type PaperExitPlanRequest = GovernanceComponents["schemas"]["PaperExitDecisionPlanRequest"];
type InsightBatchRequest = components["schemas"]["InsightBatchRequest"];

type CapitalPreviewRequest = components["schemas"]["CapitalPreviewRequest"];

const BASE = "/api/v1/execution";

/** Same-origin only. The browser never talks to the AWS edge (master plan §9.1). */
async function rawGet(path: string, signal?: AbortSignal): Promise<Response> {
  // Screen operations negotiate V2, which sends each collection once. Every
  // other read keeps the plain JSON accept it has always had.
  const accept = path.startsWith("/screens/")
    ? `${SCREEN_V2_MEDIA_TYPE}, application/json`
    : "application/json";
  return fetch(`${BASE}${path}`, {
    signal,
    credentials: "same-origin",
    headers: { accept },
  });
}

/**
 * Double-submit CSRF (`GovernanceController.assertMutationSecurity`).
 *
 * The server requires three things of every mutation, and all three fail
 * closed with a 403: an allowed `Origin`, an `x-portal-csrf` header, and a
 * `__Host-portal_csrf` cookie whose value equals that header. The browser
 * sends the Origin and the cookie on its own; the header is the half only
 * script can add, which is exactly what makes the pair proof that a script on
 * this origin issued the request.
 *
 * The cookie is deliberately NOT `HttpOnly` — it is a token to be echoed, not
 * a secret. The secret is its hash, held in the session server-side.
 */
export const CSRF_COOKIE = "__Host-portal_csrf";
export const CSRF_HEADER = "x-portal-csrf";

export function csrfToken(cookieSource: string = typeof document === "undefined" ? "" : document.cookie): string | null {
  for (const part of cookieSource.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== CSRF_COOKIE) continue;
    const value = part.slice(eq + 1).trim();
    return value.length > 0 ? value : null;
  }
  return null;
}

async function post(path: string, body: unknown, signal?: AbortSignal, extraHeaders: Record<string, string> = {}): Promise<Response> {
  const token = csrfToken();
  return fetch(`${BASE}${path}`, {
    method: "POST",
    signal,
    credentials: "same-origin",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      ...extraHeaders,
      // Omitted rather than sent empty when there is no cookie: an empty header
      // is a token that fails comparison, and the 403 that follows would read
      // as "your token is wrong" instead of "you have no session".
      ...(token ? { [CSRF_HEADER]: token } : {}),
    },
    body: JSON.stringify(body),
  });
}

const BLOTTER_QUERY_KEYS = ["limit", "after", "before", "status", "status_bucket", "stage", "deployment_id", "account_id", "alpha_id", "venue", "symbol", "side", "sort"] as const;
const BLOTTER_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const BLOTTER_ENUMS: Readonly<Record<string, readonly string[]>> = {
  stage: ["PAPER", "SANDBOX", "CANARY", "LIVE"],
  status_bucket: ["FILLED", "PARTIAL", "REJECTED", "OPEN"],
  side: ["BUY", "SELL"],
  sort: ["submitted_at_desc", "submitted_at_asc", "updated_at_desc"],
};
/** `/screens/blotter?...` for a query, or null when a published key carries a value outside the contract's grammar. Never throws. */
export function blotterPath(query: BlotterQuery): string | null {
  const params = new URLSearchParams();
  const record = query as Readonly<Record<string, unknown>>;
  for (const key of BLOTTER_QUERY_KEYS) {
    const value = record[key];
    if (value === undefined || value === "") continue;
    if (key === "limit") {
      if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 200) return null;
    } else if (key in BLOTTER_ENUMS) {
      if (typeof value !== "string" || !BLOTTER_ENUMS[key]!.includes(value)) return null;
    } else if (key === "deployment_id" || key === "account_id" || key === "alpha_id") {
      if (typeof value !== "string" || !BLOTTER_ID.test(value)) return null;
    } else if (typeof value !== "string" || value.length > 512) return null;
    params.set(key, String(value));
  }
  return `/screens/blotter${params.size > 0 ? `?${params.toString()}` : ""}`;
}

async function problem(response: Response): Promise<Result<never>> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // A failure whose body is not JSON is still a failure with a status.
  }
  const p = readProblem(body, response.status);
  return {
    ok: false,
    status: panelStatusForHttp(response.status),
    reason: `${p.code}: ${p.message}`,
  };
}

/**
 * The failure path for an analytics endpoint.
 *
 * Separate from `problem` because the generic one resolves every 422 to
 * `unavailable` — correct for governance routes, which have no client-
 * correctable 422, and wrong for these six, where six of the seven codes are
 * exactly that. Routing analytics through the shared typed adapter is what
 * turns "backend unavailable" into "ask for fewer alphas".
 */
async function analyticsProblem(response: Response): Promise<Result<never>> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // A failure whose body is not JSON still has a status, and the adapter
    // fails closed on the code it cannot find.
  }
  const failure = readAnalyticsFailure(body, response.status);
  return {
    ok: false,
    status: failure.panelStatus,
    reason: analyticsFailureReason(failure),
  };
}

export interface HttpApiOptions {
  /** Registry revision 4 policy for the screen this client serves. */
  policy: DeliveryPolicy | null;
  signal?: AbortSignal;
  readScope?: object;
}

/** The plan's `authority_requirements`, exactly as served; anything unreadable is `null`, never a guess. */
function readPlanAuthority(raw: unknown): PlanAuthority | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.capability !== "string" || o.capability === "") return null;
  if (o.role_constraint !== null && typeof o.role_constraint !== "string") return null;
  return {
    capability: o.capability,
    roleConstraint: o.role_constraint === null ? null : (o.role_constraint as string),
    // Displayed only: these describe what the server enforces and open nothing here, so an absent field reads as not stated.
    workspaceMembershipRequired: o.workspace_membership_required === true,
    separationOfDutiesRequired: o.separation_of_duties_required === true,
  };
}

export function createHttpApi({ policy, signal, readScope = {} }: HttpApiOptions): ExecutionApi {
  const get = (path: string, currentSignal = signal) => sharedRead(readScope, path, currentSignal,
    (sharedSignal) => rawGet(path, sharedSignal));
  /**
   * N29-FE-01: reads never pre-block on registry metadata. The server is the
   * enforcer — a refusal arrives as its own typed status and is rendered
   * verbatim. The registry's stale delivery-policy bits (rev 4 still says
   * `fixture`/false for these screens) are codex's amendment, not a reason
   * for the client to fake a refusal the server never made. Same doctrine as
   * `readGet` below; writes keep their own gate.
   */
  function readBlocked(): string | null {
    return null;
  }

  /**
   * Acknowledge and resolve differ only in their body, and a 409 means the
   * same thing to both: the row moved while the operator was looking at it.
   * Written once because two copies would eventually disagree about that,
   * and the wrong half of that disagreement is a blind retry against a
   * record that has changed.
   */
  /**
   * N29 consumer — `POST /governance/approvals` (codex handoff 2026-08-31).
   *
   * The request key is the CALLER's: minted per submit intent, reused only to
   * retry the same payload. The server replays a matching key, answers a
   * changed key with 409, and rejects duplicate open alpha/run work naming
   * the existing approval — that name is surfaced, not buried in a toast.
   * The artifact digest is never sent: the server pins it from its own run
   * registry, which is the whole point of the guard.
   */
  const createApprovalRequest = async (input: ApprovalCreateInput): Promise<ApprovalCreateOutcome> => {
    // A create is a GOVERNANCE write, not a trading command: the policy bit
    // that gates it is governance_write, same as decide().
    const blocked = governanceWriteBlocked(policy);
    if (blocked) return { kind: "failed", status: "unavailable", reason: blocked };
    let response: Response;
    try {
      response = await post("/governance/approvals", {
        schema_version: "governance.approval-create-request.v1",
        // No workspace named: this form reads no envelope that publishes one,
        // and the literal "primary" was not a workspace id — every submit
        // answered 404 WORKSPACE_NOT_FOUND. The server resolves an absent
        // workspace to the caller's own and still checks membership, which is
        // the right answer for "create this in my workspace".
        request_key: input.requestKey,
        gate: "R1",
        alpha_id: input.alphaId,
        evidence_run_id: input.evidenceRunId,
        methodology_claim_id: input.methodologyClaimId,
        summary: input.summary,
      }, signal);
    } catch {
      return {
        kind: "failed",
        status: "unavailable",
        reason: "The request never reached the Portal — network failure. Retry sends the SAME request key, so a submit that did land is replayed, not duplicated.",
        offline: true,
      };
    }
    if (response.ok) {
      let body: unknown = null;
      try { body = await response.json(); } catch { /* handled below */ }
      const outcome = readApprovalCreated(body);
      // A 2xx whose body is not a created approval: the server answered, so the request may well exist. Uncertain, not "not sent".
      if (outcome === null) return { kind: "failed", status: "unavailable", reason: "The create response could not be read.", offline: true };
      // V1 reads the body as it always did; the schema verdict rides along for the V2 screen (it reads a marked answer as not readable).
      const violations = approvalCreateViolations(body);
      return violations.length === 0 || outcome.kind === "failed" || outcome.kind === "duplicate" ? outcome : { ...outcome, schemaViolations: violations };
    }
    let body: unknown = null;
    try { body = await response.json(); } catch { /* status alone still types the failure */ }
    const problemBody = readProblem(body, response.status);
    // The code is acted on only when the body is the published problem; the V2 screen drops it otherwise and keeps the status.
    const untyped = problemViolations(body).length > 0 ? { untyped: { status: response.status } } : {};
    if (response.status === 409 && problemBody.code === DUPLICATE_OPEN_APPROVAL) {
      // FE-074: the existing approval is `details.approval_id` of the published `DuplicateOpenApprovalProblem`; the message is prose and is never parsed.
      return { kind: "duplicate", existingApprovalId: duplicateApprovalId(body), reason: problemBody.message, ...untyped };
    }
    return {
      kind: "failed",
      status: response.status === 409 ? "unavailable" : panelStatusForHttp(response.status),
      reason: `${problemBody.code}: ${problemBody.message}`,
      // 408 and 5xx: the server may have acted before it failed, so the outcome is unknown (same class as a dropped network).
      // A definite 4xx refusal carries no flag: the server did not create the request.
      ...(response.status === 408 || response.status >= 500 ? { offline: true } : {}),
      ...untyped,
    };
  };

  /** N29 consumer — `GET /governance/waivers`: exact counts, both cursors. */
  /**
   * N29-FE-01: one shape for every same-origin GET consumer — fetch, typed
   * problem on !ok, reader on the body, unavailable when the body cannot be
   * read. No client-side policy pre-block: the server is the enforcer and a
   * refusal arrives as its own typed status (the registry's stale
   * delivery-policy metadata is codex's amendment, not a reason to fake).
   */
  const readGet = async <T>(path: string, reader: (raw: unknown) => T | null, what: string): Promise<Result<T>> => {
    let response: Response;
    try {
      response = await get(path, signal);
    } catch {
      return unavailable(`${what} never reached the Portal — network failure.`);
    }
    if (!response.ok) return problem(response);
    let body: unknown = null;
    try { body = await response.json(); } catch { /* reader fails closed below */ }
    // A V2 screen envelope carries its rows once; derive the map the readers
    // expect. A body that claims V2 without the shape becomes null here and
    // falls into the unavailable branch below with its own code.
    const normalised = normaliseScreenBody(body);
    if (normalised === null && body !== null) {
      return unavailable(`${what} arrived in a shape this build does not accept (${SCREEN_CONTRACT_MISMATCH}).`);
    }
    const value = reader(normalised);
    return value !== null && value !== undefined
      ? { ok: true as const, value }
      : unavailable(`${what} response could not be read.`);
  };

  /**
   * `readGet` for a route outside the execution base (the access family lives under `/api/admin/profile-access`). Same shape:
   * same-origin fetch, typed problem on !ok, reader on the body, unavailable when it cannot be read. Never cached across calls.
   */
  const readGetAt = async <T>(absolutePath: string, reader: (raw: unknown) => T | null, what: string): Promise<Result<T>> => {
    let response: Response;
    try {
      response = await fetch(absolutePath, { signal, credentials: "same-origin", headers: { accept: "application/json" } });
    } catch {
      return unavailable(`${what} never reached the Portal — network failure.`);
    }
    if (!response.ok) return problem(response);
    let body: unknown = null;
    try { body = await response.json(); } catch { /* reader fails closed below */ }
    const value = reader(body);
    return value !== null && value !== undefined ? { ok: true as const, value } : unavailable(`${what} response could not be read.`);
  };

  const getCommandCenterSnapshot = () =>
    readGet("/command-center", (raw) => raw as unknown, "The command-center snapshot");
  const getScreenProfile = (screenName: "paper" | "sandbox" | "live" | "blotter"): Promise<Result<ProfileEnvelope>> =>
    readGet(screenName === "paper" ? withPaperProfile(`/screens/${screenName}`) : `/screens/${screenName}`, readProfileEnvelope, `The ${screenName} overview`);
  const getPaperWorkbenchProfile = (deploymentId: string, variant: "paper" | "vnm" = "paper"): Promise<Result<ProfileEnvelope>> =>
    readGet(
      withPaperProfile(`/screens/paper/${encodeURIComponent(deploymentId)}${variant === "vnm" ? "/vn-market" : ""}`),
      readPaperWorkbenchProfile,
      "The paper workbench",
    );
  const getQueryAnalytics = (
    subject: "alphas" | "portfolios" | "deployments",
    subjectId: string,
    options: { sourceFacts?: boolean; environment?: FinancialEnvironment; accountId?: string } = {},
  ): Promise<Result<QueryAnalytics>> =>
    readGet(
      `/${subject}/${encodeURIComponent(subjectId)}/query-analytics${(() => {
        const query = new URLSearchParams();
        if (options.sourceFacts === false) query.set("source_facts", "false");
        if (options.environment) query.set("environment", options.environment);
        if (options.accountId) query.set("account_id", options.accountId);
        return query.size ? `?${query}` : "";
      })()}`,
      readQueryAnalytics,
      "The query-analytics envelope",
    );
  const getActivationCapabilities = (): Promise<Result<StagedActivation>> =>
    readGet("/activation/capabilities", readStagedActivation, "The activation capabilities");
  const getSourceHealthRead = (): Promise<Result<SourceHealthRead>> =>
    readGet("/derivations/source-health", readSourceHealthRead, "The source health envelope");
  const getApprovalHistory = (workspaceId?: string): Promise<Result<{ rows: readonly DecidedRow[]; totalCount: number | null; deliveryProfile: string | null }>> =>
    readGet(
      /*
       * PHASE 6 (round 2) · verification pass. The inbox forwards the
       * workspace and its decided-history panel below it did not, so the two
       * halves of one screen could describe two different workspaces.
       */
      "/governance/approvals/history"
        + (workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : ""),
      (raw) => {
        const envelope = readApprovalHistoryEnvelope(raw);
        if (!envelope) return null;
        // A row the shared reader refuses is dropped rather than half-drawn;
        // the count below still describes the population the server stated.
        const rows = envelope.rawRows.flatMap((row) => {
          const parsed = readDecidedRow(row);
          return parsed.row ? [parsed.row] : [];
        });
        return { rows, totalCount: envelope.totalCount, deliveryProfile: envelope.deliveryProfile };
      },
      "The approval history",
    );
  const getConditionalGroup = (groupId: string, environment: string): Promise<Result<ConditionalGroupRead>> =>
    readGet(
      `/derivations/conditional-groups/${encodeURIComponent(groupId)}?environment=${encodeURIComponent(environment)}`,
      readConditionalGroup,
      "The conditional order group",
    );
  const getOperatorTasks = (): Promise<Result<OperatorTaskCatalogue>> =>
    readGet("/commands/tasks", readOperatorTasks, "The operator task catalogue");
  /**
   * The review for an approval on its V1 route, read by `schema_version`: a
   * SCOPED_V2 workspace answers the V2 parent body on the same path, and the V1
   * reader would misread it (v2/readers/dispatch.ts).
   */
  const getGovernanceParent = async (kind: GovernanceParentKind, id: string, workspaceId?: string): Promise<Result<GovernanceParentRead>> => {
    const blocked = readBlocked();
    if (blocked) return unavailable(blocked);
    const route = kind === "exit" ? `/governance/exit-reviews/${encodeURIComponent(id)}` : `/governance/approvals/${encodeURIComponent(id)}/${kind === "r2" ? "r2" : "live"}`;
    const qs = workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : "";
    const what = kind === "r2" ? "The R2 review" : kind === "exit" ? "The exit review" : "The live review";
    let response: Response;
    try {
      response = await get(`${route}${qs}`, signal);
    } catch {
      return unavailable(`${what} never reached the Portal — network failure.`);
    }
    if (!response.ok) return problem(response);
    let body: unknown = null;
    try { body = await response.json(); } catch { /* read below as not an object */ }
    const value = readGovernanceParentByKind(kind, body);
    if (value.read.kind === "unsupported") return unavailable(`${what}: ${unsupportedText(value.read)} (${value.read.reason})`);
    // A V2 body must answer the question asked: the approval id requested and, when a workspace was named, that workspace. A body for another
    // workspace or approval is refused, never shown under this one (QA R-B browser case "gate body for another workspace").
    if (value.read.kind === "v2") {
      const parent = value.read.value as { header?: { workspaceId?: string }; approval?: { approvalId?: string } };
      if (workspaceId && parent.header?.workspaceId !== undefined && parent.header.workspaceId !== workspaceId) return unavailable(`${what} answers another workspace, so it is not shown (GOVERNANCE_PARENT_ANSWERS_ANOTHER_WORKSPACE).`);
      if (parent.approval?.approvalId !== undefined && kind !== "exit" && parent.approval.approvalId !== id) return unavailable(`${what} answers another request, so it is not shown (GOVERNANCE_PARENT_ANSWERS_ANOTHER_REQUEST).`);
    }
    const warnings = value.kind !== "live" && value.read.kind === "v1" ? value.read.value.gaps : undefined;
    return { ok: true as const, value, ...(warnings ? { warnings } : {}) };
  };
  /**
   * A stage route read by the body's `schema_version` (dispatch.ts). Fetch
   * failure, `!ok` (typed by `problem`) and an aborted read are `ok: false`;
   * a body that is not JSON is dispatched as `null` and comes back
   * `unsupported` (NOT_AN_OBJECT). `unsupported` is an `ok` answer that never
   * carries the body, only the version it named (capped by `unsupportedText`).
   */
  const readVersioned = async <A, B>(
    path: string,
    dispatch: (raw: unknown) => VersionRead<A, B>,
    what: string,
  ): Promise<Result<VersionRead<A, B>>> => {
    let response: Response;
    try {
      response = await get(path, signal);
    } catch {
      return unavailable(`${what} never reached the Portal — network failure.`);
    }
    if (!response.ok) return problem(response);
    let body: unknown = null;
    try { body = await response.json(); } catch { /* dispatched as null: unsupported, not a throw */ }
    return { ok: true as const, value: dispatch(body) };
  };
  const stageVersioned = <A, B>(
    route: string,
    deploymentId: string,
    options: Parameters<typeof stageVersionedSearch>[0],
    dispatch: (raw: unknown) => VersionRead<A, B>,
    what: string,
    allowedIncludes?: Parameters<typeof stageVersionedSearch>[1],
  ): Promise<Result<VersionRead<A, B>>> => {
    const query = stageVersionedSearch(options, allowedIncludes);
    if (!query.ok) return Promise.resolve(unavailable(query.reason));
    return readVersioned(`/deployments/${encodeURIComponent(deploymentId)}/${route}${query.search}`, dispatch, what);
  };
  const getLiveReview = (approvalId: string, workspaceId?: string): Promise<Result<LiveReviewPayload>> =>
    readGet(
      `/governance/approvals/${encodeURIComponent(approvalId)}/live`
        + (workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : ""),
      readLiveReview,
      "The live review",
    );
  const getAccountBroker360 = (accountId: string): Promise<Result<ProfileEnvelope>> =>
    readGet(
      withPaperProfile(`/screens/accounts/${encodeURIComponent(accountId)}`, selectedPaperProfile() ?? paperProfileOfAccountId(accountId)),
      readProfileEnvelope,
      "The account 360",
    );
  const getAlpha360Resource = (alphaId: string): Promise<Result<ProfileEnvelope>> =>
    readGet(`/resources/alphas/${encodeURIComponent(alphaId)}`, readProfileEnvelope, "The alpha resource");
  // R-3: the same route, read by `schema_version` (legacy v1 envelope or the SCOPED_V2 raw-facts body); the legacy method above is unchanged.
  const getAlpha360ResourceVersioned = (alphaId: string, options: { workspaceId?: string } = {}) =>
    readVersioned(
      withPaperProfile(`/resources/alphas/${encodeURIComponent(alphaId)}${options.workspaceId ? `?workspace_id=${encodeURIComponent(options.workspaceId)}` : ""}`),
      readAlphaResourceByVersion,
      "The alpha resource",
    );
  const getPortfolio360Resource = (portfolioId: string): Promise<Result<ProfileEnvelope>> =>
    readGet(withPaperProfile(`/resources/portfolios/${encodeURIComponent(portfolioId)}`), readProfileEnvelope, "The portfolio resource");
  const getAccount360Resource = (accountId: string): Promise<Result<ProfileEnvelope>> =>
    readGet(
      withPaperProfile(`/resources/accounts/${encodeURIComponent(accountId)}`, selectedPaperProfile() ?? paperProfileOfAccountId(accountId)),
      readProfileEnvelope,
      "The account resource",
    );
  const getBindingResource = (bindingId: string): Promise<Result<ProfileEnvelope>> =>
    readGet(`/resources/bindings/${encodeURIComponent(bindingId)}`, readProfileEnvelope, "The binding resource");
  const getFinancialChart = (query: FinancialChartQuery): Promise<Result<FinancialChartPayload>> => {
    const inferredProfile = query.environment === "paper"
      ? (query.profileId ?? selectedPaperProfile() ?? (query.subjectKind === "account" ? paperProfileOfAccountId(query.subjectId) : null))
      : query.profileId;
    return readGet(
      financialChartPath(inferredProfile ? { ...query, profileId: inferredProfile } : query),
      readFinancialChart,
      "The financial chart",
    );
  };
  // EDS-05: every derivation is environment-scoped; the server rejects a read without one.
  // Paper-bound reads that Core does not route by profile: while a non-default Paper profile is selected they would describe the
  // default profile under another profile's name, so they answer unavailable instead (see paperProfile.tsx).
  const notPerProfile = <T>(environment: string, what: string): Promise<Result<T>> | null =>
    environment === "paper" && selectedPaperProfile() !== null
      ? Promise.resolve(unavailable(`${what} is not available for the selected Paper profile; it is read for the stack default only.`))
      : null;
  const derivation = <T>(path: string, environment: FinancialEnvironment, reader: (raw: unknown) => T | null, what: string): Promise<Result<T>> =>
    notPerProfile<T>(environment, what) ?? readGet(`/derivations${path}?environment=${encodeURIComponent(environment)}`, reader, what);
  const getSourceHealth = (environment: FinancialEnvironment) =>
    derivation("/source-health", environment, readSourceHealth, "The source-health derivation");
  const getDeploymentQuality = (deploymentId: string, environment: FinancialEnvironment) =>
    derivation(`/deployments/${encodeURIComponent(deploymentId)}/execution-quality`, environment, readDeploymentQuality, "The execution-quality derivation");
  const getPortfolioCapital = (portfolioId: string, environment: FinancialEnvironment) =>
    // Capital is routed by Paper profile (Core validates `profile_id` against the allow-list), so it does not go through `notPerProfile`.
    readGet(`/derivations/portfolios/${encodeURIComponent(portfolioId)}/capital?environment=${encodeURIComponent(environment)}${environment === "paper" ? withPaperProfile("").replace("?", "&") : ""}`, readPortfolioCapital, "The portfolio-capital derivation");
  const getAlphaActivity = (alphaId: string, environment: FinancialEnvironment) =>
    derivation(`/alphas/${encodeURIComponent(alphaId)}/activity`, environment, readAlphaActivity, "The alpha-activity derivation");
  const getMarketCandles = (query: MarketCandlesQuery): Promise<Result<MarketCandlesPayload>> =>
    readGet(marketCandlesPath(query), readMarketCandles, "The venue market candles");
  // The Trading System's own bars. A typed refusal travels back as it is —
  // `PENDING_MARKET_CONTEXT_ADAPTER` is a date, not a fault, and the caller
  // decides whether to fall back to the venue series and say which it drew.
  const getMarketContextCandles = (query: MarketContextQuery): Promise<Result<MarketContextCandles>> =>
    readGet(marketContextCandlesPath(query), readMarketContextCandles, "The Trading System market candles");
  const getObservedTimeline = (query: ObservedTimelineQuery): Promise<Result<ObservedTimeline>> =>
    readGet(observedTimelinePath(query), readObservedTimeline, "The venue market candles");
  /** Like `readGet`, but a refusal keeps its HTTP status and typed code: 404 lane off and 409 SCOPED_V2 must stay apart. Other ports are unchanged. */
  const getObservedOverview = async (query: ObservedOverviewQuery): Promise<Result<ObservedOverview>> => {
    let response: Response;
    try {
      response = await get(observedOverviewPath(query), signal);
    } catch {
      return unavailable("The Core Observed overview never reached the Portal: network failure.");
    }
    let body: unknown = null;
    try { body = await response.json(); } catch { /* a refusal without JSON keeps its status; a success fails closed below */ }
    if (!response.ok) {
      const p = readProblem(body, response.status);
      return { ok: false, status: panelStatusForHttp(response.status), reason: `${p.code}: ${p.message}`, httpStatus: response.status, code: p.code };
    }
    const value = readObservedOverview(body);
    return value !== null ? { ok: true as const, value } : unavailable("The Core Observed overview response could not be read.");
  };
  const getObservedOverviewSeries = (q: { environment: "paper" | "sandbox" | "live"; window?: ObservedApiWindow }): Promise<Result<ObservedOverviewSeries>> =>
    readGet(`/observed/overview/series?${new URLSearchParams({ environment: q.environment, ...(q.window ? { window: q.window } : {}) }).toString()}`, readObservedOverviewSeries, "The Core Observed overview series");
  const getObservedPortfolios = (q: { environment: "paper" | "sandbox" | "live"; window?: ObservedApiWindow }): Promise<Result<ObservedPortfolios>> =>
    readGet(`/observed/portfolios?${new URLSearchParams({ environment: q.environment, ...(q.window ? { window: q.window } : {}) }).toString()}`, readObservedPortfolios, "The Core Observed portfolios");
  const getObservedAlphas = (q: { environment: "paper" | "sandbox" | "live"; window?: ObservedApiWindow }): Promise<Result<ObservedAlphas>> =>
    readGet(`/observed/alphas?${new URLSearchParams({ environment: q.environment, ...(q.window ? { window: q.window } : {}) }).toString()}`, readObservedAlphas, "The Core Observed alphas");
  const getObservedAlphaDetail = (alphaId: string, q: { environment: "paper" | "sandbox" | "live"; window?: ObservedApiWindow }): Promise<Result<ObservedAlphaDetail>> =>
    readGet(`/observed/alphas/${encodeURIComponent(alphaId)}?${new URLSearchParams({ environment: q.environment, ...(q.window ? { window: q.window } : {}) }).toString()}`, readObservedAlphaDetail, "The Core Observed alpha detail");
  const getObservedAlphaDeep = (alphaId: string, q: { environment: "paper" | "sandbox" | "live"; window?: ObservedApiWindow }): Promise<Result<ObservedAlphaDeep>> =>
    readGet(`/observed/alphas/${encodeURIComponent(alphaId)}/deep?${new URLSearchParams({ environment: q.environment, ...(q.window ? { window: q.window } : {}) }).toString()}`, readObservedAlphaDeep, "The Core Observed alpha deep analytics");
  const getObservedPortfolioDeep = (portfolioId: string, q: { environment: "paper" | "sandbox" | "live"; window?: ObservedApiWindow }): Promise<Result<ObservedPortfolioDeep>> =>
    readGet(`/observed/portfolios/${encodeURIComponent(portfolioId)}/deep?${new URLSearchParams({ environment: q.environment, ...(q.window ? { window: q.window } : {}) }).toString()}`, readObservedPortfolioDeep, "The Core Observed portfolio deep analytics");
  const getObservedArchivedAlphas = (): Promise<Result<ObservedArchivedAlphasResponse>> =>
    readGet("/observed/alphas/archived", readObservedArchivedAlphas, "The archived alphas list");
  /** Every alpha's 30-day equity sparkline in one read (Fleet inline column). */
  const getEquitySparklines = (environment: "paper" | "sandbox" | "live" = "paper"): Promise<Result<Record<string, readonly number[]>>> =>
    notPerProfile<Record<string, readonly number[]>>(environment, "The fleet equity sparklines") ?? readGet(`/alphas/equity-sparklines?environment=${environment}`, (raw) => {
      const root = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : null;
      const series = root && typeof root.series === "object" && root.series !== null ? root.series as Record<string, unknown> : null;
      if (!series) return null;
      const out: Record<string, readonly number[]> = {};
      const collect = (source: Record<string, unknown> | null) => {
        if (!source) return;
        for (const [key, value] of Object.entries(source)) {
          if (Array.isArray(value) && value.every((n) => typeof n === "number" && Number.isFinite(n))) out[key] = value as number[];
        }
      };
      collect(series);
      const alphaSeries = root && typeof root.alpha_series === "object" && root.alpha_series !== null && !Array.isArray(root.alpha_series)
        ? root.alpha_series as Record<string, unknown>
        : null;
      collect(alphaSeries);
      return out;
    }, "The fleet equity sparklines");

  /** One alpha's equity in every stage it runs in, on one calendar (tile 10). */
  const getStageDrift = (alphaId: string, days?: number): Promise<Result<StageDrift>> =>
    // No `days` asks for everything the mirror holds — the charts' default.
    readGet(`/alphas/${encodeURIComponent(alphaId)}/stage-drift${days === undefined ? "" : `?days=${days}`}`, (raw) => {
      const root = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : null;
      const stagesRaw = root && typeof root.stages === "object" && root.stages !== null ? root.stages as Record<string, unknown> : null;
      const calendar = Array.isArray(root?.calendar) ? (root!.calendar as unknown[]).filter((d): d is string => typeof d === "string") : null;
      if (!root || !stagesRaw || !calendar) return null;
      const window = typeof root.window === "object" && root.window !== null ? root.window as Record<string, unknown> : {};
      const binding = typeof root.research_binding === "object" && root.research_binding !== null ? root.research_binding as Record<string, unknown> : {};
      const stages: Record<string, { deployed: boolean; reasonCode: string | null; series: (number | null)[] }> = {};
      for (const [key, value] of Object.entries(stagesRaw)) {
        const entry = typeof value === "object" && value !== null ? value as Record<string, unknown> : null;
        if (!entry) continue;
        stages[key] = {
          deployed: entry.deployed === true,
          reasonCode: typeof entry.reason_code === "string" ? entry.reason_code : null,
          series: (Array.isArray(entry.series) ? entry.series : []).map((v) => (typeof v === "number" && Number.isFinite(v) ? v : null)),
        };
      }
      return {
        calendar,
        windowDays: typeof window.days === "number" ? window.days : 0,
        dailyBasis: typeof window.daily_basis === "string" ? window.daily_basis : "daily close",
        researchReason: typeof binding.reason_code === "string" ? binding.reason_code : null,
        stages,
      };
    }, "The alpha stage drift");

  /**
   * One of the four `compositions/*` reads — the screen's payload plus its
   * evidence. The query is the screen's own filter and cursor: the route takes
   * the same one the standalone read takes, which is what lets a paging screen
   * replace that read instead of fetching both.
   */
  const getOperationalComposition = (
    name: CompositionName,
    query?: Readonly<Record<string, string | number | undefined>>,
  ): Promise<Result<OperationalComposition>> => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== "") params.set(key, String(value));
    }
    const suffix = params.size > 0 ? `?${params.toString()}` : "";
    return readGet(`/compositions/${name}${suffix}`, readOperationalComposition, `The ${name} composition`);
  };

  const getManagerRelationPage = (query: RelationPageQuery): Promise<Result<RelationPage>> =>
    readGet(relationPagePath(query), readRelationPage, "The Manager relation page");
  const getManagerSeries = (query: ManagerSeriesQuery): Promise<Result<ManagerSeries>> => {
    const wire = encodeManagerSeriesQuery(query);
    if (wire === null) return Promise.resolve(unavailable("The series request was not valid (1 to 4 distinct subjects and a readable window), so it was not sent."));
    return readGet(
      `/manager/series?${new URLSearchParams(wire).toString()}`,
      (raw) => { const read = readManagerSeries(raw); return read !== null && read.kind === "series" && seriesAnswersQuery(read.series, query) ? read.series : null; },
      "The Manager series",
    );
  };
  const getManagerDataset = async (query: ManagerDatasetQuery): Promise<Result<ManagerDataset>> => {
    const request = encodeManagerDatasetQuery(query);
    if (request === null) return unavailable("The Manager dataset request was not valid (MANAGER_DATASET_QUERY_INVALID), so it was not sent.");
    // The reader's refusal keeps its own code: another schema, a malformed body and another question are three different facts.
    let refusal = null as string | null;
    const result = await readGet(
      managerDatasetPath(request),
      (raw) => {
        const read = readManagerDataset(raw);
        if (read === null) { refusal = "could not be read (MANAGER_DATASET_REFUSED)"; return null; }
        if (read.kind !== "dataset") { refusal = `arrived in a shape this build does not accept (UNSUPPORTED_SCHEMA ${read.schemaVersion ?? "none"})`; return null; }
        const mismatch = datasetQueryMismatch(read.dataset, query);
        if (mismatch !== null) { refusal = `answers another question (MANAGER_DATASET_ANSWERS_ANOTHER_QUERY ${mismatch})`; return null; }
        return read.dataset;
      },
      "The Manager dataset",
    );
    return !result.ok && refusal !== null ? unavailable(`The Manager dataset ${refusal}.`) : result;
  };
  const subjectPath = (query: SubjectActivityQuery): string => {
    const path = subjectActivityPath(query);
    return query.environment === "paper" ? withPaperProfile(path) : path;
  };
  const getSubjectActivity = (query: SubjectActivityQuery): Promise<Result<SubjectActivityPage>> =>
    readGet(subjectPath(query), readSubjectActivity, "The retained subject activity");
  const getSubjectActivityVersioned = (query: SubjectActivityQuery) =>
    readVersioned(subjectPath(query), readSubjectRecordsByVersion, "The retained subject activity");
  const listParameters = (query: object) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query) as Array<[string, string | number | undefined]>) {
      if (value !== undefined && value !== "") params.set(key, String(value));
    }
    return params.size > 0 ? `?${params.toString()}` : "";
  };
  const getBlotterProfile = (query: BlotterQuery = {}): Promise<Result<ProfileEnvelope>> => {
    // Closed allowlist and validation: a key the contract does not publish, or a value outside its grammar, is never sent.
    const path = blotterPath(query);
    return path === null
      ? Promise.resolve(unavailable("The blotter query named a value the contract does not accept, so no read was sent."))
      : readGet(withPaperProfile(path), readProfileEnvelope, "The exact Paper blotter page");
  };
  const runOperatorTask = async (
    taskId: string,
    params: Readonly<Record<string, string | number | boolean | null>>,
  ) => {
    let response: Response;
    try {
      response = await post(`/commands/tasks/${encodeURIComponent(taskId)}/run`, {
        schema_version: "execution.command-run-request.v1",
        // Same as the approval form above: absent and resolved by the server,
        // rather than named and wrong.
        request_key: crypto.randomUUID(),
        params,
      }, signal);
    } catch {
      return unavailable("The local R0 task never reached the Portal — network failure.");
    }
    if (!response.ok) return problem(response);
    let body: unknown = null;
    try { body = await response.json(); } catch { /* reader fails closed below */ }
    const result = readOperatorTaskRunResult(body);
    return result ? { ok: true as const, value: result } : unavailable("The local R0 task receipt could not be read.");
  };
  const getAlphaFleet = (query: AlphaFleetQuery = {}): Promise<Result<ManagerListEnvelope<AlphaFleetItem>>> =>
    readGet(`/alphas${listParameters(query)}`, readAlphaFleet, "The Alpha Fleet");
  const listPortfolios = (query: { workspaceId?: string } = {}): Promise<Result<PortfolioListEnvelope>> =>
    readGet(query.workspaceId ? `/portfolios?workspace_id=${encodeURIComponent(query.workspaceId)}` : "/portfolios", readPortfolioList, "The portfolio register");
  const getBindings = (query: BindingListQuery = {}): Promise<Result<ManagerListEnvelope<BindingItem>>> =>
    readGet(`/broker-bindings${listParameters(query)}`, readBindings, "The bindings register");
  const getBindingDetail = (bindingId: string, environment: "paper" | "sandbox" | "live" = "paper"): Promise<Result<BindingDetailRead>> =>
    readGet(`/broker-bindings/${encodeURIComponent(bindingId)}?environment=${environment}`, readBindingDetail, "The binding detail");

  const getWaivers = async (query: WaiverQuery = {}): Promise<Result<ConditionsPage>> => {
    const blocked = readBlocked();
    if (blocked) return unavailable(blocked);
    const params = new URLSearchParams();
    if (query.state) params.set("state", query.state);
    if (query.after) params.set("after", query.after);
    if (query.before) params.set("before", query.before);
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    const suffix = params.size > 0 ? `?${params.toString()}` : "";
    let response: Response;
    try {
      response = await get(`/governance/waivers${suffix}`, signal);
    } catch {
      return unavailable("The register never reached the Portal — network failure.");
    }
    if (!response.ok) return problem(response);
    let body: unknown = null;
    try { body = await response.json(); } catch { /* falls through to reader */ }
    const page = readConditionsPage(body);
    return page
      ? { ok: true as const, value: page }
      : unavailable("The conditions-register response could not be read.");
  };

  const triageMutation = async (
    path: string,
    body: unknown,
  ): Promise<Result<WorkflowResult>> => {
    const blocked = readBlocked();
    if (blocked) return unavailable(blocked);
    const response = await post(path, body, signal);
    if (response.status === 409) {
      return {
        ok: false,
        status: "stale",
        reason:
          "This operation changed while you were looking at it. Reload and review before deciding — repeating the request would apply a decision to a record that has moved.",
      };
    }
    if (!response.ok) return problem(response);
    const result = readWorkflowResult(await response.json());
    return result
      ? { ok: true as const, value: result }
      : unavailable("The triage response could not be read.");
  };

  /**
   * DEBT-UXM07-033: `captureR2` and `createPaperExit` classify like `captureSandboxNote`. Once the request is sent, a thrown fetch,
   * a 408/5xx, or a 2xx the client cannot read or that is not this request's answer does not say the review was NOT recorded: those
   * carry `REVIEW_CAPTURE_OUTCOME_UNKNOWN` (a retry reuses the caller's request key). A definite 4xx stays the typed refusal.
   */
  const unknownAwareCapture = async (
    path: string,
    input: object,
    accepts: (value: NonNullable<ReturnType<typeof readReviewCapture>>) => boolean,
  ): Promise<Result<NonNullable<ReturnType<typeof readReviewCapture>>>> => {
    const unknownOutcome = (why: string) => unavailable(`${REVIEW_CAPTURE_OUTCOME_UNKNOWN}: ${why}`);
    let response: Response;
    try {
      response = await post(path, input, signal);
    } catch {
      return unknownOutcome("The request ended before the Portal's answer was read.");
    }
    if (!response.ok) {
      const refused = await problem(response);
      return response.status >= 500 || response.status === 408
        ? unknownOutcome(refused.ok ? `HTTP ${response.status}` : refused.reason)
        : refused;
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return unknownOutcome("The Portal answered but the answer could not be read.");
    }
    const value = readReviewCapture(body);
    return value !== null && accepts(value) ? { ok: true as const, value } : unknownOutcome("REVIEW_CAPTURE_CONTRACT_INVALID");
  };

  return {
    createApprovalRequest,
    withReadSignal: (child: AbortSignal) => createHttpApi({ policy, signal: signal ? AbortSignal.any([signal,child]) : child, readScope }),
    async getReviewCaptureCapabilities(workspaceId: string) {
      const response = await get(`/governance/review-capture-capabilities?workspace_id=${encodeURIComponent(workspaceId)}`,signal);
      if (!response.ok) return problem(response);
      const value = readReviewCaptureCapabilities(await response.json());
      return value ? {ok:true as const,value} : unavailable("REVIEW_CAPTURE_CONTRACT_INVALID");
    },
    async captureR2(input: R2CaptureInput) {
      return unknownAwareCapture("/governance/r2/capture", input, (value) => value.action === "R2_CREATE" && value.workspace_id === input.workspace_id);
    },
    async createPaperExit(input: PaperExitCreateInput) {
      return unknownAwareCapture("/governance/paper-exit/create", input, (value) => value.action === "PAPER_EXIT_CREATE" && value.workspace_id === input.workspace_id);
    },
    async captureSandboxNote(input: SandboxNoteInput) {
      // Once the request is sent, a thrown fetch, a 5xx/408, or a 2xx the client cannot read does not
      // say the note was NOT recorded. Those carry REVIEW_CAPTURE_OUTCOME_UNKNOWN; a definite 4xx does not.
      const unknownOutcome = (why: string) => unavailable(`${REVIEW_CAPTURE_OUTCOME_UNKNOWN}: ${why}`);
      let response: Response;
      try {
        response = await post("/governance/sandbox/capture-note",input,signal);
      } catch {
        return unknownOutcome("The request ended before the Portal's answer was read.");
      }
      if (!response.ok) {
        const refused = await problem(response);
        return response.status >= 500 || response.status === 408
          ? unknownOutcome(refused.ok ? `HTTP ${response.status}` : refused.reason)
          : refused;
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        return unknownOutcome("The Portal answered but the answer could not be read.");
      }
      const value = readReviewCapture(body);
      return value?.action === "SANDBOX_NOTE" && value.workspace_id === input.workspace_id && value.certification_id === input.certification_id
        ? {ok:true as const,value} : unknownOutcome("REVIEW_CAPTURE_CONTRACT_INVALID");
    },
    getWaivers,
    getCommandCenterSnapshot,
    getScreenProfile,
    getBlotterProfile,
    getPaperWorkbenchProfile,
    getQueryAnalytics,
    getActivationCapabilities,
    getSourceHealthRead,
    getApprovalHistory,
    getConditionalGroup,
    getOperatorTasks,
    runOperatorTask,
    getLiveReview,
    getGovernanceParent,
    getAccountBroker360,
    getAlpha360Resource,
    getAlpha360ResourceVersioned,
    getPortfolio360Resource,
    getAccount360Resource,
    getBindingResource,
    getFinancialChart,
    getSourceHealth,
    getDeploymentQuality,
    getPortfolioCapital,
    getAlphaActivity,
    getMarketCandles,
    getMarketContextCandles,
    getObservedTimeline,
    getObservedOverview,
    getObservedOverviewSeries,
    getObservedPortfolios,
    getObservedAlphas,
    getObservedAlphaDetail,
    getObservedAlphaDeep,
    getObservedPortfolioDeep,
    getObservedArchivedAlphas,
    getManagerRelationPage,
    getManagerSeries,
    getManagerDataset,
    getOperationalComposition,
    getEquitySparklines,
    getStageDrift,
    getSubjectActivity,
    getSubjectActivityVersioned,
    getAlphaFleet,
    listPortfolios,
    getBindings,
    getBindingDetail,
    async listApprovals(query: InboxQuery): Promise<Result<InboxResult>> {
      const blocked = readBlocked();
      if (blocked) return unavailable(blocked);
      if (query.after && query.before) {
        // BR-EX-17: mutually exclusive. Sending both would let the server pick,
        // and a page whose direction the client did not choose is a page it
        // cannot place.
        return unavailable("A page cannot be requested in both directions at once.");
      }

      // `view`, not `filter`. The BFF reads `raw.view` and falls back to
      // "INBOX" for anything it does not recognise
      // (`governance/contracts.ts` approvalListQuery), so sending the wrong
      // name silently served the inbox for every chip — an operator pressing
      // "Overdue" got a list that looked right and was not.
      /*
       * PHASE 6 (round 2) · a record in another workspace is unreachable, not absent.
       *
       * dev holds one PENDING R1 approval. The inbox read "0 PENDING" and the
       * review answered `APPROVAL_NOT_FOUND`, because the probe user's own
       * workspace is not the one the approval lives in — and no screen ever
       * sent the workspace the URL named. `getIncident` already threads it;
       * these four did not, so every decision button on a real approval was
       * unreachable by construction rather than by policy.
       */
      const params = new URLSearchParams({ view: query.filter });
      if (query.after) params.set("after", query.after);
      if (query.before) params.set("before", query.before);
      if (query.limit) params.set("limit", String(query.limit));
      if (query.workspaceId) params.set("workspace_id", query.workspaceId);

      const response = await get(`/governance/approvals?${params}`, signal);
      if (!response.ok) return problem(response);

      const body = (await response.json()) as Record<string, unknown>;
      const gaps: string[] = [];
      const page = readKeysetPage(body, (row) => {
        const read = readApprovalRow(row);
        gaps.push(...read.gaps);
        return read.row;
      });
      const counts = body.counts as Record<string, unknown> | undefined;

      return {
        ok: true,
        value: {
          page,
          // Absent counts stay absent. The header states the gap rather than
          // rendering zeros it was not given.
          counts:
            counts && typeof counts.pending === "number"
              ? {
                  pending: counts.pending,
                  // Not zero. "0 overdue" is a claim that the queue is clear,
                  // and it is the one an operator most wants to be able to
                  // trust — so it must never be produced by an absent field.
                  overdue: typeof counts.overdue === "number" ? counts.overdue : null,
                  dueSoon: typeof counts.due_soon === "number" ? counts.due_soon : null,
                }
              : null,
          readAt: typeof body.read_at === "string" && Number.isFinite(Date.parse(body.read_at)) ? Date.parse(body.read_at) : null,
          // Its own query when the endpoint offers one; absent is not empty.
          decided: null,
          rawRows: Array.isArray((body.page as Record<string, unknown> | undefined)?.rows)
            ? ((body.page as Record<string, unknown>).rows as unknown[])
            : undefined,
        },
        warnings: gaps,
      };
    },

    async getGateR1(approvalId: string, workspaceId?: string) {
      const blocked = readBlocked();
      if (blocked) return unavailable(blocked);
      const qs = workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : "";
      const response = await get(`/governance/approvals/${encodeURIComponent(approvalId)}/r1${qs}`, signal);
      if (!response.ok) return problem(response);
      const detail = readGateR1Detail(await response.json());
      return detail
        ? { ok: true as const, value: detail, warnings: detail.gaps }
        : unavailable("The review response could not be read.");
    },

    async getCapitalPreview(approvalId: string, request: CapitalPreviewInput) {
      const blocked = readBlocked();
      if (blocked) return unavailable(blocked);
      // Typed against the generated schema, so a field rename upstream fails to
      // compile here rather than 400ing in a browser. This call was a GET with
      // a query string until the generated types were read; the operation is a
      // POST and the difference is a 405.
      const requestBody: CapitalPreviewRequest = {
        portfolio_id: request.portfolioId,
        requested_amount: request.requestedAmount,
        currency: request.currency,
      };
      const response = await post(
        `/approvals/${encodeURIComponent(approvalId)}/capital-preview`,
        requestBody,
        signal,
      );
      if (!response.ok) return analyticsProblem(response);
      const body = await response.json();
      const preview = readCapitalPreview(body);
      const envelope = readAnalyticsEnvelope(body);
      // Both or neither. A preview without its envelope is an unattributed
      // claim about money, and Gate R2 refuses to render one either way — so
      // it is refused here, where the reason can still be stated.
      return preview && envelope
        ? { ok: true as const, value: { preview, envelope } }
        : unavailable("The capital preview response could not be read.");
    },

    async getSandboxCertification(deploymentId) {
      const blocked = readBlocked();
      if (blocked) return unavailable(blocked);
      const response = await get(
        `/deployments/${encodeURIComponent(deploymentId)}/certification`,
        signal,
      );
      if (!response.ok) return problem(response);
      const body: unknown = await response.json();
      const cert = readSandboxCertification(body);
      return cert
        ? { ok: true as const, value: cert }
        : unavailable(refusalReason(body, "The certification response could not be read."));
    },

    async getCanaryControlRoom(deploymentId) {
      const blocked = readBlocked();
      if (blocked) return unavailable(blocked);
      const response = await get(`/deployments/${encodeURIComponent(deploymentId)}/canary`, signal);
      if (!response.ok) return problem(response);
      const body: unknown = await response.json();
      const room = readCanaryControlRoom(body);
      return room
        ? { ok: true as const, value: room }
        : unavailable(refusalReason(body, "The canary control room response could not be read."));
    },

    async getLiveFullOperations(deploymentId) {
      const blocked = readBlocked();
      if (blocked) return unavailable(blocked);
      const response = await get(`/deployments/${encodeURIComponent(deploymentId)}/live`, signal);
      if (!response.ok) return problem(response);
      const body: unknown = await response.json();
      const live = readLiveFullOperations(body);
      return live
        ? { ok: true as const, value: live }
        : unavailable(refusalReason(body, "The live full operations response could not be read."));
    },

    getSandboxCertificationVersioned: (deploymentId, options = {}) =>
      stageVersioned("certification", deploymentId, { workspaceId: options.workspaceId, include: options.include }, readSandboxByVersion, "The sandbox certification", FOLLOWING_STAGE_INCLUDES),
    getCanaryVersioned: (deploymentId, options = {}) =>
      stageVersioned("canary", deploymentId, { workspaceId: options.workspaceId, include: options.include }, readCanaryByVersion, "The canary control room", FOLLOWING_STAGE_INCLUDES),
    getLiveFullVersioned: (deploymentId, options = {}) =>
      stageVersioned("live", deploymentId, options, readLiveFullByVersion, "The live operations"),

    async listOperations(query) {
      const blocked = readBlocked();
      if (blocked) return unavailable(blocked);
      if (query.after && query.before) {
        // BR-EX-17 again: one direction per request. The server would pick
        // otherwise, and a page whose direction the client did not choose is a
        // page it cannot place.
        return unavailable("A page cannot be requested in both directions at once.");
      }
      const params = new URLSearchParams();
      for (const [key, value] of [
        ["workspace_id", query.workspaceId],
        ["after", query.after],
        ["before", query.before],
        ["triage_state", query.triageState],
        ["environment", query.environment],
        ["source_status", query.sourceStatus],
      ] as const) {
        if (value) params.set(key, value);
      }
      if (query.limit) params.set("limit", String(query.limit));
      const qs = params.toString();
      const response = await get(`/operations${qs ? `?${qs}` : ""}`, signal);
      if (!response.ok) return problem(response);
      const queue = readOperationsQueue(await response.json());
      return queue
        ? { ok: true as const, value: queue }
        : unavailable("The operations queue response could not be read.");
    },

    async acknowledgeOperation(input) {
      return triageMutation(
        `/operations/${encodeURIComponent(input.operationId)}/acknowledge`,
        {
          schema_version: "execution.operation-acknowledge-request.v1",
          workspace_id: input.workspaceId,
          request_key: input.requestKey,
          expected_workflow_version: input.expectedWorkflowVersion,
        },
      );
    },

    async resolveOperation(input) {
      if (input.reason.trim().length < 8) {
        return unavailable("Resolving an operation needs a reason of at least eight characters.");
      }
      if (!input.evidenceHash.trim()) {
        return unavailable("Resolving an operation needs an evidence reference.");
      }
      return triageMutation(
        `/operations/${encodeURIComponent(input.operationId)}/resolve`,
        {
          schema_version: "execution.operation-resolve-request.v1",
          workspace_id: input.workspaceId,
          request_key: input.requestKey,
          expected_workflow_version: input.expectedWorkflowVersion,
          reason: input.reason,
          evidence_hash: input.evidenceHash,
        },
      );
    },

    async getIncident(incidentId, workspaceId) {
      const blocked = readBlocked();
      if (blocked) return unavailable(blocked);
      const qs = workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : "";
      const response = await get(
        `/operations/incidents/${encodeURIComponent(incidentId)}${qs}`,
        signal,
      );
      if (!response.ok) return problem(response);
      const incident = readIncidentDetail(await response.json());
      return incident
        ? { ok: true as const, value: incident }
        : unavailable("The incident response could not be read.");
    },

    async listOperationalQueueV2(query) {
      if (query.after && query.before) {
        // One direction per request, as the legacy queue: the page position is the caller's to place.
        return unavailable("A page cannot be requested in both directions at once.");
      }
      const qs = operationalQueueSearch(query).toString();
      return readGet(`/operations${qs ? `?${qs}` : ""}`, readOperationalQueueV2, "The operations queue");
    },

    async getIncidentRootV2(incidentId, workspaceId) {
      const qs = workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : "";
      return readGet(
        `/operations/incidents/${encodeURIComponent(incidentId)}${qs}`,
        readIncidentRootV2,
        "The incident root",
      );
    },

    async getPendingRecallDiscovery(query) {
      const url = pendingRecallDiscoveryUrl(query);
      if (url === null) return unavailable("The pending recall discovery query is not one the Portal accepts.");
      const result = await readGet(url.slice(BASE.length), readPendingRecallDiscoveryV1, "The pending recall discovery");
      // A body that reads is not yet an answer to the question asked: another resource or environment is refused, never shown.
      if (result.ok && result.value.kind === "pending_recall_discovery" && !pendingRecallDiscoveryAnswers(result.value.discovery, query)) {
        return unavailable("The pending recall discovery answered another resource than the one asked, so it is not shown.");
      }
      return result;
    },

    async previewPendingControl(intent) {
      const payload = intent.business_payload;
      // No session token, no request: the route would answer 403 and the 403 would read as "your token is wrong".
      if (csrfToken() === null) return unavailable("SESSION_REQUIRED: the session token is missing, so nothing was sent. Sign in again.");
      let response: Response;
      try {
        response = await post(PENDING_CONTROL_PREVIEW_PATH, intent, signal, { "x-portal-idempotency-key": payload.idempotency_key });
      } catch {
        return unavailable("The preview request never reached the Portal.");
      }
      let body: unknown = null;
      try { body = await response.json(); } catch { /* the status alone still types the answer */ }
      if (!response.ok) {
        // A relay denial (409) carries two facts a retry depends on, so it is read before the generic refusal.
        if (response.status === 409) {
          const denial = readRelayDenial(body);
          if (denial) return { ok: false, status: denial.sourceRequestSent ? "terminal" : "denied", reason: denial.text };
        }
        const refusal = readPendingControlProblemV1(body);
        if (refusal === null) return { ok: false, status: panelStatusForHttp(response.status), reason: `The Portal answered HTTP ${response.status} with a refusal this build cannot read.` };
        return { ok: false, status: panelStatusForHttp(response.status), reason: `${refusal.code}: ${pendingControlWords(refusal.code)}` };
      }
      const read = readPendingControlPreviewV1(body, payload.currency);
      if (read === null) return unavailable("The preview could not be read, so it is not shown.");
      if (read.kind === "unsupported_shape") return unavailable("The preview is a shape this build does not read, so it is not shown.");
      if (!previewAnswers(read.preview, { operation: payload.operation, originalRecallId: payload.command_id })) {
        return unavailable("The preview answered another operation or recall than the one asked, so it is not shown.");
      }
      return { ok: true, value: read };
    },

    async getStageActionEligibility(workspaceId) {
      const url = stageActionEligibilityUrl(workspaceId);
      if (url === null) return unavailable("The stage action eligibility query is not one the Portal accepts.");
      return readGet(url.slice(BASE.length), readStageActionEligibilityV1, "The stage action eligibility");
    },

    async getPaperExitParent(query) {
      const url = paperExitParentUrl(query);
      if (url === null) return unavailable("The Paper exit parent query is not one the Portal accepts.");
      const result = await readGet(url.slice(BASE.length), readPaperExitParentV1, "The R2 parent");
      if (result.ok && result.value.kind === "paper_exit_parent" && !paperExitParentAnswers(result.value.parent, query)) {
        return unavailable("The R2 parent answered another deployment or workspace than the one asked, so it is not shown.");
      }
      return result;
    },

    async getSelfEligibilityBatch(request) {
      const url = accessEligibilityBatchUrl(request);
      if (url === null) return unavailable("The eligibility batch query is not one the Portal accepts.");
      const result = await readGetAt(url, readAccessEligibilityBatch, "The eligibility batch");
      if (result.ok && result.value.kind === "eligibility_batch" && !eligibilityBatchAnswers(result.value.batch, request)) {
        return unavailable("The eligibility batch answered another question than the one asked, so it is not shown.");
      }
      return result;
    },

    async getVisitDigest(workspaceId) {
      const query = visitDigestQuery(workspaceId);
      if (query === null) return unavailable("The visit digest query is not one the Portal accepts.");
      const result = await readGetAt(`${BASE}${VISIT_DIGEST_PATH}${query}`, readVisitDigest, "The visit digest");
      if (result.ok && result.value.kind === "digest" && !visitDigestAnswers(result.value.digest, workspaceId)) {
        return unavailable("The visit digest answered another workspace than the one asked, so it is not shown.");
      }
      if (result.ok && result.value.kind === "unsupported_shape") return unavailable("The visit digest is a shape this build does not read, so it is not shown.");
      return result;
    },

    async markVisitDigestSeen(workspaceId, body) {
      const query = visitDigestQuery(workspaceId);
      if (query === null) return { kind: "unavailable", reason: "The visit digest query is not one the Portal accepts, so nothing was sent." };
      // No session token, no request: the route would answer 403 and the 403 would read as "your token is wrong".
      if (csrfToken() === null) return { kind: "unavailable", reason: "The session token is missing, so nothing was sent. Sign in again." };
      let response: Response;
      try {
        response = await post(`${VISIT_DIGEST_SEEN_PATH}${query}`, { snapshot_revision: body.snapshot_revision, expected_baseline_version: body.expected_baseline_version }, signal);
      } catch {
        return { kind: "unavailable", reason: "The acknowledgement never reached the Portal. Nothing changed." };
      }
      let answer: unknown = null;
      try { answer = await response.json(); } catch { /* the status alone still types the answer */ }
      if (!response.ok) {
        const code = readProblem(answer, response.status).code;
        const typed = /^[A-Z][A-Z0-9_]{2,63}$/.test(code) && code !== `HTTP_${response.status}` ? code : null;
        if (response.status === 409) return { kind: "conflict", code: typed };
        if (response.status === 503) return { kind: "unavailable", reason: "The Portal could not store the acknowledgement. Nothing changed." };
        return { kind: "refused", status: response.status, code: typed };
      }
      const read = readVisitDigest(answer);
      if (read === null || read.kind !== "digest") return { kind: "unavailable", reason: "The acknowledgement answer could not be read, so it is not used." };
      if (!visitDigestAnswers(read.digest, workspaceId)) return { kind: "unavailable", reason: "The acknowledgement answered another workspace than the one asked, so it is not used." };
      return { kind: "ok", digest: read.digest };
    },

    async getSelfContext() {
      const result = await readGetAt(ACCESS_SELF_CONTEXT_PATH, readAccessSelfContext, "The self context");
      // Another schema is not a context: it is a typed unavailable, so a caller never has a "default workspace" it did not read.
      if (result.ok && result.value.kind === "unsupported_shape") {
        return unavailable(result.value.schemaVersion === null
          ? "The self context carries no schema version this build reads."
          : `The self context is ${result.value.schemaVersion}, which this build does not read.`);
      }
      return result;
    },

    async postSessionStepUp(input) {
      // The password is read from `input` in exactly one place: the body below. It is not logged, keyed, URL-encoded or stored.
      const body = accessStepUpBody(input);
      if (body === null) return { kind: "unavailable", reason: "The step-up request is not one the Portal accepts, so nothing was sent." };
      const token = csrfToken();
      if (token === null) return { kind: "unavailable", reason: "The session token is missing, so nothing was sent. Sign in again." };
      let response: Response;
      try {
        response = await fetch(ACCESS_STEP_UP_PATH, {
          method: "POST",
          signal,
          credentials: "same-origin",
          cache: "no-store",
          headers: {
            accept: "application/json",
            "content-type": "application/json",
            [CSRF_HEADER]: token,
            // One key per attempt: a second submit is a new intent (a different password), never a replay of the first.
            "x-portal-idempotency-key": newRequestKey(),
          },
          body,
        });
      } catch {
        return { kind: "unavailable", reason: "The step-up request never reached the Portal — network failure." };
      }
      let answer: unknown = null;
      try { answer = await response.json(); } catch { /* the status alone still types the answer */ }
      if (!response.ok) {
        const code = readProblem(answer, response.status).code;
        // `readProblem` names a body without a code `HTTP_<status>`; that is its stand-in, not a code the Portal sent.
        return { kind: "refused", status: response.status, code: /^[A-Z][A-Z0-9_]{2,63}$/.test(code) && code !== `HTTP_${response.status}` ? code : null };
      }
      const read = readAccessStepUp(answer);
      if (read === null || read.kind !== "step_up") return { kind: "unavailable", reason: "The step-up answer could not be read, so it is not used." };
      if (!accessStepUpAnswers(read.stepUp, input.family)) {
        return { kind: "unavailable", reason: "The step-up answer is for another proof family than the one asked, so it is not used." };
      }
      return { kind: "ok", stepUp: read.stepUp };
    },

    async getEquityProjection(query) {
      return fetchEquityProjection(query, signal);
    },

    async getRunLibraryAlphaCataloguePage(query) {
      return fetchAlphaCataloguePage(query, signal);
    },

    async lookupApprovalRequest(query) {
      const url = approvalRequestLookupUrl(query);
      if (url === null) return unavailable("The request lookup query is not one the Portal accepts.");
      const result = await readGet(url.slice(BASE.length), readApprovalRequestLookupV1, "The request lookup");
      if (result.ok && result.value.kind === "approval_request_lookup" && !approvalRequestLookupAnswers(result.value.lookup, query)) {
        return unavailable("The request lookup answered another question than the one asked, so it is not shown.");
      }
      return result;
    },

    async getIncidentChildren(incidentId, workspaceId) {
      const path = incidentChildrenPath(incidentId, workspaceId);
      if (path === null) return unavailable("The incident id is not one the Portal accepts, so its children were not requested.");
      return readGet(
        path,
        (raw) => { const read = readIncidentChildrenV1(raw); return read !== null && read.kind === "incident_children" && incidentChildrenAnswers(read.children, incidentId) ? read.children : null; },
        "The incident children",
      );
    },

    async getOperationsAudit(query = {}) {
      const path = operationsAuditPath(query);
      if (path === null) return unavailable("The audit request was not valid, so it was not sent.");
      return readGet(path, (raw) => { const read = readOperationsAuditV1(raw); return read !== null && read.kind === "operations_audit" ? read.page : null; }, "The operations audit");
    },

    async getSibling<K extends SiblingId>(id: K, params: Readonly<Record<string, string>> = {}): Promise<Result<SiblingBody<K>>> {
      const spec = SIBLINGS[id] as { path: (p: Readonly<Record<string, string>>) => string | null; read: (raw: unknown) => unknown };
      const path = spec.path(params);
      if (path === null) return unavailable(`The ${id} request was not valid (an id the Portal accepts is required), so it was not sent.`);
      return readGet(path, (raw) => run(spec.read as never, raw) as SiblingBody<K> | null, `The ${id} read`) as Promise<Result<SiblingBody<K>>>;
    },

    async searchEntities(query) {
      const path = entitySearchPath(query);
      if (path === null) return unavailable("The search text was not one the Portal accepts, so it was not sent.");
      const asked = query.q.trim();
      return readGet(
        path,
        (raw) => { const read = readEntitySearchV1(raw); return read !== null && read.kind === "entity_search" && entitySearchAnswers(read.search, asked) ? read.search : null; },
        "The entity search",
      );
    },

    async getAlphaLifecycle(alphaId, environment, workspaceId) {
      const path = alphaLifecyclePath(alphaId, environment, workspaceId);
      if (path === null) return unavailable("The alpha id is not one the Portal accepts, so the lifecycle was not requested.");
      return readGet(
        path,
        (raw) => { const read = readAlphaLifecycleV1(raw); return read !== null && read.kind === "alpha_lifecycle" && alphaLifecycleAnswers(read.lifecycle, alphaId) ? read.lifecycle : null; },
        "The alpha lifecycle",
      );
    },

    async getApprovalEvidence(approvalId, workspaceId) {
      const path = approvalEvidencePath(approvalId, workspaceId);
      if (path === null) return unavailable("The approval id is not one the Portal accepts, so the evidence was not requested.");
      return readGet(
        path,
        (raw) => { const read = readApprovalEvidenceV1(raw); return read !== null && read.kind === "approval_evidence" && approvalEvidenceAnswers(read.evidence, approvalId) ? read.evidence : null; },
        "The approval evidence",
      );
    },

    async planCommand(input) {
      const blocked = readBlocked();
      if (blocked) return unavailable(blocked);

      const body = commandPlanRequest(input);
      if (!body.ok) return unavailable(body.reason);

      const response = await post("/commands/plans", body.value, signal);

      // Checked before the generic problem mapper: a refused payload is the one
      // failure whose message must never reach the screen, and `problem` builds
      // its reason from exactly that message.
      if (response.status === 422) {
        const parsed = await response.json().catch(() => null);
        const rejection = readPayloadRejection(parsed, 422);
        if (rejection) {
          return { ok: false, status: "insufficient_data", reason: rejection.reason };
        }
        return { ok: false, status: "unavailable", reason: "This command could not be planned." };
      }
      if (response.status === 409) {
        // A key reused with a different payload. Never retried automatically:
        // the server is telling us two different intents share one key, and
        // repeating either would be choosing between them on the operator's
        // behalf.
        return {
          ok: false,
          status: "unavailable",
          reason:
            "REQUEST_KEY_CONFLICT: this request key was already used with a different payload. Start a new command rather than resending this one.",
        };
      }
      if (!response.ok) return problem(response);

      const plan = readCommandPlan(await response.json());
      return plan
        ? { ok: true as const, value: plan }
        : unavailable("The command plan response could not be read.");
    },

    async getCommandCatalogue(query) {
      const blocked = readBlocked();
      if (blocked) return unavailable(blocked);
      // Every filter is optional and server-owned. An entity target is always
      // the pair, never one half — a `target_id` with no `target_type` names
      // nothing the server can resolve.
      const params = new URLSearchParams();
      if (query?.workspaceId) params.set("workspace_id", query.workspaceId);
      if (query?.environment) params.set("environment", query.environment);
      if (query?.targetType && query?.targetId) {
        params.set("target_type", query.targetType);
        params.set("target_id", query.targetId);
      }
      if (query?.riskTier) params.set("risk_tier", query.riskTier);
      const qs = params.toString();
      const response = await get(`/commands/catalog${qs ? `?${qs}` : ""}`, signal);

      if (response.status === 403) {
        // An answer, not an outage. The reason names no entry and no count:
        // "you may not see this" must not become a way to learn its size.
        return {
          ok: false,
          status: "denied",
          reason: "The command catalogue is available to Admin operators only.",
        };
      }
      if (!response.ok) return problem(response);

      const catalogue = readCommandCatalogue(await response.json());
      return catalogue
        ? { ok: true as const, value: catalogue }
        : unavailable("The command catalogue response could not be read.");
    },

    /**
     * The five analytics reads.
     *
     * Each is the same four steps and they are written out rather than folded
     * into a helper, because the differences are the interesting part: which
     * reader parses the body, and whether the call carries one.
     *
     * `analyticsProblem` rather than `problem` throughout — six of the seven
     * codes these endpoints return are 422s the operator can act on, and the
     * generic mapper resolves every one of them to `unavailable`.
     *
     * Both the parsed object and the envelope, or neither. A figure without its
     * authority and freshness is an unattributed claim about money or risk, and
     * every screen downstream refuses to render one — so it is refused here,
     * where the reason can still be said.
     */
    async getOrderFunnel(orderId: string) {
      const blocked = readBlocked();
      if (blocked) return unavailable(blocked);
      const response = await get(`/orders/${encodeURIComponent(orderId)}/funnel`, signal);
      if (!response.ok) return analyticsProblem(response);
      const body = await response.json();
      const funnel = readOrderFunnel(body);
      const envelope = readAnalyticsEnvelope(body);
      return funnel && envelope
        ? { ok: true as const, value: { funnel, envelope } }
        : unavailable("The order funnel response could not be read.");
    },

    async getInsightBatch(alphaId: string, request: InsightBatchInput) {
      const blocked = readBlocked();
      if (blocked) return unavailable(blocked);
      // The server owns the 64 cap. Refused here rather than truncated,
      // because a client that quietly dropped items would answer a question
      // nobody asked and label it as the answer to the one they did.
      if (request.items.length > INSIGHT_BATCH_LIMIT) {
        return unavailable(
          `One batch carries at most ${INSIGHT_BATCH_LIMIT} items; this asked for ${request.items.length}. Ask in pages.`,
        );
      }
      const requestBody: InsightBatchRequest = {
        portfolio_id: request.portfolioId,
        items: request.items.map((item) => ({
          insight_id: item.insightId,
          alpha_id: item.alphaId,
        })),
      };
      const response = await post(
        `/alphas/${encodeURIComponent(alphaId)}/insight-previews`,
        requestBody,
        signal,
      );
      if (!response.ok) return analyticsProblem(response);
      const body = await response.json();
      // The expected portfolio is passed in so a batch computed for another one
      // cannot be rendered as this one's.
      const batch = readInsightBatch(body, request.portfolioId);
      const envelope = readAnalyticsEnvelope(body);
      return batch && envelope
        ? { ok: true as const, value: { batch, envelope } }
        : unavailable("The insight batch response could not be read.");
    },

    async getCorrelation(portfolioId: string, environment?: FinancialEnvironment) {
      const blocked = readBlocked();
      if (blocked) return unavailable(blocked);
      const response = await get(
        `/portfolios/${encodeURIComponent(portfolioId)}/correlation${environment ? `?environment=${environment}` : ""}`,
        signal,
      );
      if (!response.ok) return analyticsProblem(response);
      const body = await response.json();
      const correlation = readCorrelation(body);
      const envelope = readAnalyticsEnvelope(body);
      return correlation && envelope
        ? { ok: true as const, value: { correlation, envelope } }
        : unavailable("The correlation response could not be read.");
    },

    async getCapitalLedger(portfolioId: string, environment?: FinancialEnvironment) {
      const blocked = readBlocked();
      if (blocked) return unavailable(blocked);
      const response = await get(
        `/portfolios/${encodeURIComponent(portfolioId)}/capital-ledger${environment ? `?environment=${environment}` : ""}`,
        signal,
      );
      if (!response.ok) return analyticsProblem(response);
      const body = await response.json();
      const ledger = readCapitalLedger(body);
      const envelope = readAnalyticsEnvelope(body);
      return ledger && envelope
        ? { ok: true as const, value: { ledger, envelope } }
        : unavailable("The capital ledger response could not be read.");
    },

    async getRuntimeManifest() {
      const blocked = readBlocked();
      if (blocked) return unavailable(blocked);
      const response = await get("/runtime-manifest", signal);
      if (!response.ok) return analyticsProblem(response);
      const manifest = readRuntimeManifest(await response.json());
      return manifest
        ? { ok: true as const, value: manifest }
        : unavailable("The runtime manifest could not be read.");
    },

    async getScreenContracts() {
      const blocked = readBlocked();
      if (blocked) return unavailable(blocked);
      const response = await get("/screen-contracts", signal);
      if (!response.ok) return analyticsProblem(response);
      const contracts = readScreenContracts(await response.json());
      return contracts
        ? { ok: true as const, value: contracts as readonly ScreenContract[] }
        : unavailable("The screen contract catalogue could not be read.");
    },

    async getCrossEquity(portfolioId: string, environment?: FinancialEnvironment) {
      const blocked = readBlocked();
      if (blocked) return unavailable(blocked);
      const response = await get(
        `/portfolios/${encodeURIComponent(portfolioId)}/cross-equity${environment ? `?environment=${environment}` : ""}`,
        signal,
      );
      if (!response.ok) return analyticsProblem(response);
      const body = await response.json();
      const crossEquity = readCrossEquity(body);
      const envelope = readAnalyticsEnvelope(body);
      return crossEquity && envelope
        ? { ok: true as const, value: { crossEquity, envelope } }
        : unavailable("The cross-portfolio response could not be read.");
    },

    /**
     * PHASE 2B (round 2) · what the mirror knows it is missing.
     *
     * The reader returns null for anything that is not the integrity envelope,
     * so a shape we did not ask for becomes an unavailable panel and never a
     * clean one.
     */
    async getMirrorIntegrity(environment: "paper" | "sandbox" | "live") {
      return notPerProfile<NonNullable<ReturnType<typeof readMirrorIntegrity>>>(environment, "The durable mirror integrity report") ?? readGet(
        `/durable-mirror/integrity?environment=${encodeURIComponent(environment)}`,
        readMirrorIntegrity,
        "The durable mirror integrity report",
      );
    },

    async getBindingExposure(bindingId: string) {
      const blocked = readBlocked();
      if (blocked) return unavailable(blocked);
      const response = await get(
        `/broker-bindings/${encodeURIComponent(bindingId)}/exposure`,
        signal,
      );
      if (!response.ok) {
        // The Edge answers 400 (an id it does not accept, such as a virtual-account id with `@`) or 404 (no route/rows): Core maps them to these two
        // codes. That is "not published" for this binding, not a computation that failed for an unknown reason. Only this route is relabelled.
        if (response.status === 400 || response.status === 404) {
          let code: unknown = null;
          try { code = ((await response.clone().json()) as { error?: { code?: unknown } } | null)?.error?.code; } catch { /* not JSON: the generic path below */ }
          if (code === "ANALYTICS_UPSTREAM_REJECTED" || code === "ANALYTICS_UPSTREAM_ROUTE_ABSENT") {
            return unavailable("Not published: Edge does not accept this binding id / no exposure rows.");
          }
        }
        return analyticsProblem(response);
      }
      const body = await response.json();
      const exposure = readBindingExposure(body);
      const envelope = readAnalyticsEnvelope(body);
      return exposure && envelope
        ? { ok: true as const, value: { exposure, envelope } }
        : unavailable("The binding exposure response could not be read.");
    },

    async getGateR2(approvalId: string, workspaceId?: string) {
      const blocked = readBlocked();
      if (blocked) return unavailable(blocked);
      const qs = workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : "";
      const response = await get(`/governance/approvals/${encodeURIComponent(approvalId)}/r2${qs}`, signal);
      if (!response.ok) return problem(response);
      const body: unknown = await response.json();
      const detail = readGateR2Detail(body);
      return detail
        ? { ok: true as const, value: detail, warnings: detail.gaps }
        : unavailable(refusalReason(body, "The R2 review response could not be read."));
    },

    async getPaperExit(reviewId: string, workspaceId?: string) {
      const blocked = readBlocked();
      if (blocked) return unavailable(blocked);
      const qs = workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : "";
      const response = await get(`/governance/exit-reviews/${encodeURIComponent(reviewId)}${qs}`, signal);
      if (!response.ok) return problem(response);
      const body: unknown = await response.json();
      const detail = readPaperExitDetail(body);
      return detail
        ? { ok: true as const, value: detail, warnings: detail.gaps }
        : unavailable(refusalReason(body, "The exit review response could not be read."));
    },

    async planDecision(input) {
      // A governance decision is a Portal workflow write, not a Trading System
      // command — see `governanceWriteBlocked` for why those are different
      // permissions and what the registry still owes. Planning is gated the
      // same way applying is: a plan the actor could never apply is a form that
      // wastes their time.
      const blocked = governanceWriteBlocked(policy);
      if (blocked) return unavailable(blocked);

      // `expected_approval_version` is a required positive integer. Without one
      // there is nothing to be optimistic about, and inventing a version would
      // decide against a request that may have moved.
      // Bound to a local so the narrowing survives into the request bodies.
      // The original guard was correct at runtime and invisible to the type
      // system, which meant the generated contract could not be used to type
      // the payload at all — the check has to narrow, not merely reject.
      const expectedVersion = input.expectedApprovalVersion;
      if (expectedVersion === null || !Number.isInteger(expectedVersion) || expectedVersion <= 0) {
        return unavailable(
          "This request published no version to decide against, so a plan cannot be made safely.",
        );
      }
      // The schema refuses APPROVE_WITH_CONDITION without a condition, and
      // refuses a condition with anything else. Caught here so the reviewer
      // sees a sentence rather than a 422.
      // The schema's own floor is eight characters. Enforced here so the
      // reviewer reads a sentence instead of a 422 they cannot act on.
      if (input.reason.trim().length < 8) {
        return unavailable("A decision needs a reason of at least eight characters.");
      }
      // Conditions belong to the R1/R2 vocabulary only. Paper Exit has three
      // outcomes and no condition field at all.
      const supplied = input.conditions ?? [];
      if (isPaperExitDecision(input.decision) && supplied.length > 0) {
        return unavailable("A Paper Exit decision takes no conditions.");
      }
      // Typed conditions travel with exactly two verbs: approve-with-condition (what is accepted on condition) and request-changes (the remediation
      // asked for). The server refuses either without at least one, and refuses conditions on any other verb.
      const wantsCondition = input.decision === "APPROVE_WITH_CONDITION" || input.decision === "REQUEST_CHANGES";
      if (wantsCondition && supplied.length === 0) {
        return unavailable(input.decision === "REQUEST_CHANGES"
          ? "Requesting changes requires at least one remediation condition."
          : "Approving with a condition requires the condition itself.");
      }
      if (!wantsCondition && supplied.length > 0) {
        return unavailable("Conditions may only accompany approve-with-condition or request-changes.");
      }
      // Converted here rather than at the call site so every screen that plans
      // a decision gets the same checks and the same sentences.
      const conditionWire = toConditionWire(supplied);
      if (!conditionWire.ok) return unavailable(conditionWire.reason);

      // ONE route, discriminated by body shape.
      //
      // `GovernanceController.plan` is mounted at `POST /commands/plans` and
      // tries `PaperExitDecisionPlanRequestSchema` first, falling back to
      // `DecisionPlanRequestSchema`. There is no
      // `/governance/approvals/{id}/decision-plans` — this adapter invented it,
      // and every R1 and R2 decision would have 404ed. Corrected against
      // `apps/control-api/src/governance/governance.controller.ts`.
      const decision = input.decision;
      const gate = input.gate ?? "R1";
      const kind: DecisionKind = isPaperExitDecision(decision) ? "PAPER_EXIT" : gate;
      // Typed against the generated declaration, so a field rename upstream
      // fails to compile here rather than 422ing in a browser. The R1 branch
      // has no generated counterpart to bind to — its schema lives in the
      // Control API as zod and is not published as OpenAPI — which is worth
      // knowing and is why only one of these two carries a type.
      const planBody: PaperExitPlanRequest | Record<string, unknown> = isPaperExitDecision(decision)
        ? ({
            schema_version: "governance.paper-exit-decision-plan-request.v1",
            workspace_id: input.workspaceId,
            request_key: input.requestKey,
            command_type: "GOVERNANCE_PAPER_EXIT_DECISION",
            command_version: 1,
            target: { review_id: input.approvalId },
            expected_review_version: expectedVersion,
            payload: {
              decision,
              reason: input.reason,
              // The schema pins this: exactly 14 for an extension, exactly null
              // for anything else. Sending 0, or omitting it, is a 422.
              extension_days: decision === "EXTEND_OBSERVATION" ? PAPER_EXIT_EXTENSION_DAYS : null,
              evidence_hashes: [...(input.evidenceHashes ?? [])],
            },
          } satisfies PaperExitPlanRequest)
        : {
            // The gate's own command and request schema — never R1's for an R2 or Live decision.
            schema_version: DECISION_COMMANDS[gate].planSchema,
            workspace_id: input.workspaceId,
            request_key: input.requestKey,
            command_type: DECISION_COMMANDS[gate].commandType,
            command_version: 1,
            target: { approval_id: input.approvalId },
            expected_approval_version: expectedVersion,
            payload: {
              decision: input.decision,
              reason: input.reason,
              ...(wantsCondition ? { conditions: conditionWire.value } : {}),
              evidence_hashes: [...(input.evidenceHashes ?? [])],
            },
          };

      const response = await post("/commands/plans", planBody, signal);
      if (response.status === 409) {
        // Two different 409s reach this route and they need different words. A
        // request-key conflict means this key was used with another payload —
        // the operator's own retry, changed. A version conflict means somebody
        // else decided first. Telling a reviewer to "reload and decide again"
        // for the first is wrong, and telling them their key clashed for the
        // second sends them looking at the wrong thing.
        const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
        const code = [body.type, body.code, body.title]
          .filter((v): v is string => typeof v === "string")
          .join(" ")
          .toLowerCase();
        if (code.includes("request_key") || code.includes("request-key")) {
          return {
            ok: false,
            status: "unavailable",
            reason: "REQUEST_KEY_CONFLICT: this key was used with a different payload.",
          };
        }
        if (code.includes("version")) {
          return {
            ok: false,
            status: "stale",
            reason:
              "This request was decided or changed while the plan was being made. Reload to see the current state before deciding.",
          };
        }
        return problem(response);
      }
      if (!response.ok) return problem(response);
      const body = (await response.json()) as Record<string, unknown>;
      const operationId = typeof body.operation_id === "string" ? body.operation_id : null;
      if (!operationId) return unavailable("The plan response carried no operation id.");
      const list = (raw: unknown) =>
        Array.isArray(raw)
          ? raw.flatMap((entry) => {
              const code = (entry as Record<string, unknown> | null)?.code;
              return typeof code === "string" ? [{ code }] : [];
            })
          : [];
      return {
        ok: true,
        value: {
          operationId,
          applyToken: typeof body.apply_token === "string" ? body.apply_token : null,
          blockers: list(body.blockers),
          warnings: list(body.warnings),
          kind,
          authority: readPlanAuthority(body.authority_requirements),
          expectedApprovalVersion:
            typeof body.expected_approval_version === "number"
              ? body.expected_approval_version
              : null,
          riskTier: typeof body.risk_tier === "string" ? body.risk_tier : null,
        },
      };
    },

    async applyPlan(
      operationId: string,
      applyToken: string,
      workspaceId: string,
      kind: DecisionKind = "R1",
    ): Promise<Result<ApplyReceipt>> {
      const blocked = governanceWriteBlocked(policy);
      if (blocked) return unavailable(blocked);
      // `/operations/...`, NOT `/governance/operations/...`. The controller
      // mounts these two under the base path directly, and the extra segment
      // made both 404 — the same defect the plan route carried, fixed there and
      // missed here. The OpenAPI agrees:
      // `/api/v1/execution/operations/{operation_id}/apply`.
      const response = await post(
        `/operations/${encodeURIComponent(operationId)}/apply`,
        {
          // The apply schema of the kind the plan was made for: the server routes an apply by it (Paper Exit has its own, and so do R2 and Live).
          schema_version: kind === "PAPER_EXIT" ? "governance.paper-exit-decision-apply-request.v1" : DECISION_COMMANDS[kind].applySchema,
          workspace_id: workspaceId,
          apply_token: applyToken,
        },
        signal,
      );
      if (response.status === 409) {
        // `RelayDenied`. Routed before the generic mapper because the two facts
        // that matter — whether a retry is permitted, and whether anything
        // reached the Trading System — live in the body and `problem` reads
        // only the code and message.
        const denial = readRelayDenial(await response.json().catch(() => null));
        if (denial) {
          return {
            ok: false,
            // Not `unavailable`: the system answered. It refused.
            status: denial.sourceRequestSent ? "terminal" : "denied",
            reason: denial.text,
          };
        }
      }
      if (!response.ok && response.status !== 202) return problem(response);

      // Read with the status, so a body claiming SUCCEEDED alongside a 202 is
      // resolved the safe way — see `readOperation`.
      const op = readOperation(await response.json(), response.status);
      return op.operationId
        ? { ok: true, value: { operationId: op.operationId, receipt: op.receipt } }
        : unavailable("Apply was accepted but returned no operation id, so it cannot be verified.");
    },

    async pollOperation(operationId: string): Promise<Result<OperationSnapshot>> {
      const blocked = readBlocked();
      if (blocked) return unavailable(blocked);
      const response = await get(`/operations/${encodeURIComponent(operationId)}`, signal);
      if (!response.ok) return problem(response);
      const body = (await response.json()) as Record<string, unknown>;
      const data = (body.data as Record<string, unknown>) ?? body;
      // The endpoint publishes `status` ∈ {PENDING, SUCCEEDED, EXPIRED} and no
      // `verification_result` at all. Reading the latter meant the token was
      // always absent, the walk never left "unknown", and a decision that had
      // actually succeeded was never reported as succeeded. `verification_result`
      // is read first only so this keeps working the day the richer field is
      // published (audit H8 asks for both).
      const raw =
        typeof data.verification_result === "string"
          ? data.verification_result
          : typeof data.status === "string"
            ? data.status
            : null;
      return {
        ok: true,
        value: {
          status: typeof data.status === "string" ? data.status : null,
          verificationRaw: raw,
          // The contract publishes twelve fields and this read two of them.
          // `blockers` is the one that matters most: it is the difference
          // between "stopped" and "stopped because the relay is disabled".
          blockers: Array.isArray(data.blockers)
            ? data.blockers.filter((b): b is string => typeof b === "string")
            : [],
          relayReceipt: typeof data.relay_receipt === "string" ? data.relay_receipt : null,
          // `!== false`: an unreadable flag must not report that nothing
          // reached the Trading System.
          sourceSideEffectRequested: data.source_side_effect_requested !== false,
        },
      };
    },
  };
}
