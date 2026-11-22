/**
 * S5-B1 experiments (S5_COMMON DX-139…DX-145, DX-151, DX-155; lead answer
 * Q-02): create an experiment (optionally compiling revision 1), list and
 * read experiments and plan revisions, compile a new revision over the
 * expected head (CAS), the agent's DRAFT revision (no compile, BR-64), and
 * approve one exact READY_TO_APPROVE revision, then dispatch synchronously.
 *
 * Approve, in order: dispatch flag (route guard) → upstream dependency flags
 * in REAL runtime (409 `DISPATCH_DEPENDENCY_REQUIRED`, nothing persisted) →
 * one short transaction under the experiment lock: idempotency replay,
 * membership + owner, plan of this experiment, digest equality, natural
 * dedupe on `UNIQUE(plan_revision_id)` (a second approve returns the first
 * approval and command, `replayed: true`, UXB-T041), head (`PLAN_SUPERSEDED`),
 * READY (`PLAN_NOT_READY`), node ids (`APPROVAL_NODE_MISMATCH`), session probe
 * allowance (`PROBE_ALLOWANCE_EXHAUSTED`), then approval + command (READY,
 * lease, fencing token 1) + receipt + audit → after the commit one
 * `snapshot.invalidated` (`EXPERIMENT_CHANGED`) → AWAIT
 * `AI_NATIVE_DISPATCHER.start(...)` bounded by `AI_NATIVE_DISPATCH_TIMEOUT_MS`
 * → re-read → `202 · dispatch intent · not a run` with the command as it is.
 *
 * What this service never does: accept an approver, a state or an expiry
 * beyond the server bound from the browser; persist, cache or log the Portal
 * user (an argument of one call, dropped when the request ends); hold a
 * transaction across an upstream call; preflight or create a run itself (the
 * dispatcher does, S5-B2); retry a CAS conflict; or treat an unknown outcome
 * as a refusal (it stays charged and reconcilable).
 *
 * S6-B1 (DX-168…DX-176, DX-181…DX-183): a batch spec on route 4 (behind
 * FEATURE_AI_NATIVE_BATCH; full compile per distinct source with declared
 * reuse checks, or the copy path of a `derive_from` revision), steer
 * (route 11) and the remaining plan (route 10) over the head by the copy path
 * (no upstream read), and approve widened: the reuse re-check and the pacing
 * verdict before the transaction, the session run budget inside it, one
 * command for the first EXECUTE node only, DEFER = READY with the lease
 * released and nothing sent. The detail adds the head node views, counts,
 * run budget, dispatch control, task state, attention and receipts.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";
import type { ControlApiConfig } from "../../config";
import type { PortalUser } from "../../domain";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AI_NATIVE_STORE } from "../ai-native.tokens";
import { AiNativeClock } from "../clock";
import { requestDigest, type AiNativeOperationId } from "../commands";
import { AiNativeEventsFanout } from "../events.fanout";
import { newAiNativeId } from "../ids";
import { toPublicEvent } from "../projection";
import type { AiNativeExperimentRuntime } from "../session.contract";
import type { AiNativeInvalidationSubject } from "../session.contract"; // S10-B1 (BR-68)
import { experimentSubject } from "./experiments.events"; // S10-B1 (BR-68)
import { toFullVerification } from "./full-verification.logic"; // A3 W2D
import type { AiNativeStore } from "../session.store";
import { AiNativeExperimentCompileService, type ReuseVerificationResult } from "./compile.service";
// S6-B1: batch compiler, read model and errors.
import { batchBudget, batchNodeKeys, buildBatchNodes, deriveBatchNodes, finalizeBatchPlan, nodeProbeSpec, sourceKey, type CompiledBatch, type ReuseCheck } from "./batch-compiler";
import { alphaVersionOfNode, isBatchSpec, runBudgetOf, verificationOf } from "./batch.logic";
// S6-B2-F1: the experiment's dispatch control read by approve.
import { dispatchControlOf } from "./batch.logic";
import { approvalWithRevocation, batchPlanDerived, batchViewOf, parentFactsOf, readBatchNodeFacts } from "./batch.read";
import { compileProbePlan, PROBE_PLAN_BUDGET, type CompiledPlan, type CompileFacts } from "./compiler";
import {
  AI_NATIVE_APPROVAL_RECEIPT_LABEL,
  AI_NATIVE_EXPERIMENT_LIMITS,
  AiNativeApprovalReceiptSchema,
  AiNativeBatchSpecSchema,
  AiNativeProbeSpecSchema,
  type AiNativeBatchDeriveMode,
  type AiNativeBatchSpec,
  type AiNativeBatchSpecInput,
  type AiNativePlanSpec,
  type AiNativePlanSteerRequest,
  type AiNativeRemainingPlanRequest,
  type AiNativeApprovalCreateRequest,
  type AiNativeApprovalReceipt,
  type AiNativeDispatchRequestOutcome,
  type AiNativeExperiment,
  type AiNativeExperimentCreateRequest,
  type AiNativeExperimentCreateResult,
  type AiNativeExperimentDetail,
  type AiNativeExperimentListPage,
  type AiNativePlanCompileRequest,
  type AiNativePlanRevision,
  type AiNativeProbeSpec,
  type AiNativeProbeSpecInput,
} from "./experiments.contract";
import { BatchSpecInvalid, DispatchDependencyRequired, PlanHeadConflict, ProbePinsInvalid, ReuseUnavailable, RunBudgetExhausted } from "./experiments.errors";
import {
  decodeExperimentsCursor,
  encodeExperimentsCursor,
  etagOf,
  latestStateOf,
  planDerived,
  toApproval,
  toCommandSummary,
  toExperiment,
  toPlanHeader,
  toPlanRevision,
} from "./experiments.logic";
import { AI_NATIVE_DISPATCHER, NotStartedDispatcher, type AiNativeDispatcher } from "./experiments.ports";
import { AI_NATIVE_DISPATCH_PACING, UnavailablePacing, type AiNativeDispatchPacing, type AiNativePacingVerdict } from "./experiments.ports";
import { settleExpiredOnTouch, settleExpiredUnsent } from "./experiments.expiry";
// S6-B2: the synchronous dispatch of a user request, shared with routes 9 and 12.
import { dispatchWithinRequest } from "./dispatch/dispatch-now";
import {
  AI_NATIVE_EXPERIMENTS_STORE,
  AiNativeExperimentsConcurrentWrite,
  experimentNotReadable,
  planNotReadable,
  type AiNativeExperimentsStore,
  type AiNativeExperimentsTx,
  type ApprovalRow,
  type CommandRow,
  type ExperimentRow,
  type PlanNodeRow,
  type PlanRevisionRow,
  type ReuseVerificationRow,
  type BatchContinuationRow, // S11-B5
} from "./experiments.store";
// S11-B5 (BR-76): the derived continuation of a batch head; (F8-10) the stranded intent sweep.
import { CONTINUATION_ROWS_READ, continuationOf } from "./continuation.logic";
import { approverMembership } from "./continuation.read"; // S11-F1 (Q1-OBS-3)
import { STRANDED_DEFAULT_TTL_MS, sweepStrandedOnTouch } from "./stranded";

export interface ExperimentsActor {
  actorUserId: string;
  workspaceId: string;
}

/** The live agent attempt a DRAFT plan comes from (never from tool arguments). */
export interface ExperimentAgentOrigin {
  sessionId: string | null;
  taskId: string;
  turnId: string;
}

export type ExperimentsConfig = Pick<ControlApiConfig,
  | "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_EXPERIMENTS" | "FEATURE_AI_NATIVE_DISPATCH" | "FEATURE_AI_NATIVE_FIXTURE_RUNS"
  | "FEATURE_RESEARCH_RUN_PRODUCER" | "FEATURE_RESEARCH_IMPORTED_EXECUTION" | "FEATURE_RESEARCH_PROGRESS"
  | "AI_NATIVE_APPROVAL_TTL_MS" | "AI_NATIVE_PROBE_ALLOWANCE" | "AI_NATIVE_DISPATCH_TIMEOUT_MS" | "AI_NATIVE_DISPATCH_LEASE_MS">
  /* S6-B1 (DX-187, lead answers Q-02 / Q-05 / Q-08 / Q-09): optional in test configs (absent = off / default). */
  & Partial<Pick<ControlApiConfig, "FEATURE_AI_NATIVE_BATCH" | "FEATURE_AI_NATIVE_RUN_CANCEL" | "AI_NATIVE_BATCH_MAX_ACTIVE" | "AI_NATIVE_BATCH_MAX_NODES"
  | "AI_NATIVE_BATCH_RUN_BUDGET" | "AI_NATIVE_PACING_READ_TIMEOUT_MS">>
  /* S11-B5 (F8-10): the upstream preflight TTL the stranded sweep waits (absent = the config default, 600 s). */
  & Partial<Pick<ControlApiConfig, "RESEARCH_PREFLIGHT_TTL_SECONDS">>;

/** DX-155: the upstream flags a REAL dispatch needs. */
export const DISPATCH_DEPENDENCY_FLAGS = ["FEATURE_RESEARCH_RUN_PRODUCER", "FEATURE_RESEARCH_IMPORTED_EXECUTION", "FEATURE_RESEARCH_PROGRESS"] as const;

const PAGE = { experiments: AI_NATIVE_EXPERIMENT_LIMITS.listPageMax, headers: AI_NATIVE_EXPERIMENT_LIMITS.revisionHeadersMax } as const;

/** The readable experiment of this workspace, or the neutral 404. */
export async function readableExperiment(tx: AiNativeExperimentsTx, workspaceId: string, experimentId: string): Promise<ExperimentRow> {
  const row = await tx.getExperiment(experimentId);
  if (!row || row.workspace_id !== workspaceId) throw experimentNotReadable();
  return row;
}

/** V1 writes: the experiment owner only (members read), 403 neutral. */
export async function writableExperiment(tx: AiNativeExperimentsTx, actor: ExperimentsActor, experimentId: string): Promise<ExperimentRow> {
  const row = await readableExperiment(tx, actor.workspaceId, experimentId);
  if (row.owner_user_id !== actor.actorUserId) throw experimentNotReadable(403);
  return row;
}

/**
 * DX-143: the stored form of a request spec. More than 12 pins, or a
 * `{ decimal }` pin that is not a finite number, is 422 `PROBE_PINS_INVALID`.
 */
export function normalizeProbeSpec(input: AiNativeProbeSpecInput): AiNativeProbeSpec {
  const names = Object.keys(input.pins);
  if (names.length > AI_NATIVE_EXPERIMENT_LIMITS.pinsMax) {
    throw new ProbePinsInvalid(names.slice(AI_NATIVE_EXPERIMENT_LIMITS.pinsMax).map((name) => ["pins", name]));
  }
  const bad = names.filter((name) => {
    const value = input.pins[name];
    return typeof value === "object" && !Number.isFinite(Number(value.decimal));
  });
  if (bad.length > 0) throw new ProbePinsInvalid(bad.map((name) => ["pins", name]));
  const parsed = AiNativeProbeSpecSchema.safeParse(input);
  if (!parsed.success) throw new ProbePinsInvalid([], "The probe spec is not valid.");
  return parsed.data;
}

/** S6-B1 (DX-166, Q-08): the stored form of a batch spec; over the node bound or a bad pin is 422 `BATCH_SPEC_INVALID` with the config paths. */
export function normalizeBatchSpec(input: AiNativeBatchSpecInput, maxNodes: number): AiNativeBatchSpec {
  const count = input.configs.length * input.window_sets.length;
  if (count > maxNodes) {
    throw new BatchSpecInvalid(`A batch holds at most ${maxNodes} nodes (configs × window sets = ${count}); nothing was compiled.`, [["configs"], ["window_sets"]]);
  }
  const bad: string[][] = [];
  for (const config of input.configs) {
    const names = Object.keys(config.pins);
    for (const name of names.slice(AI_NATIVE_EXPERIMENT_LIMITS.pinsMax)) bad.push(["configs", config.config_key, "pins", name]);
    for (const name of names) {
      const value = config.pins[name];
      if (typeof value === "object" && !Number.isFinite(Number(value.decimal))) bad.push(["configs", config.config_key, "pins", name]);
    }
  }
  if (bad.length > 0) throw new BatchSpecInvalid("The batch pins are not valid for the imported profile (at most 12 named values per config).", bad);
  const parsed = AiNativeBatchSpecSchema.safeParse(input);
  if (!parsed.success) {
    throw new BatchSpecInvalid("The batch spec is not valid.", parsed.error.issues.map((issue) => issue.path.map(String).slice(0, 12)).filter((path) => path.length > 0));
  }
  return parsed.data;
}

const isBatchSpecInput = (spec: unknown): spec is AiNativeBatchSpecInput => typeof spec === "object" && spec !== null && (spec as { kind?: unknown }).kind === "FIXED_WINDOW_BATCH";

/** S6-B1: the flag-off answer of every batch-only write (history stays readable). */
export function batchNotEnabled(): AiNativeError {
  return new AiNativeError("AI_NATIVE_BATCH_NOT_ENABLED", "AI Native resource was not found.", 404);
}

/** S6-B1 (DX-175): the derive mode of a steer request. */
function steerModeOf(kind: "CHEAPEST_ONLY" | "CHEAPEST_FIRST" | "ONLY" | "FIRST"): AiNativeBatchDeriveMode {
  return ({ CHEAPEST_ONLY: "STEER_CHEAPEST_ONLY", CHEAPEST_FIRST: "STEER_CHEAPEST_FIRST", ONLY: "STEER_ONLY", FIRST: "STEER_FIRST" } as const)[kind];
}

/** S6-B1: the canonical batch body a derived revision must keep from its parent (everything but the derivation and the order request). */
function batchBody(spec: AiNativeBatchSpec): string {
  const { derive_from: _derive, dispatch_order: _order, ...body } = spec;
  return JSON.stringify(body, Object.keys(body).sort());
}

@Injectable()
export class AiNativeExperimentsService {
  private readonly dispatcher: AiNativeDispatcher;

  constructor(
    @Inject(AI_NATIVE_EXPERIMENTS_STORE) private readonly store: AiNativeExperimentsStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: ExperimentsConfig,
    @Inject(AiNativeExperimentCompileService) private readonly compiler: Pick<AiNativeExperimentCompileService, "facts">
      /* S6-B1 (DX-168, DX-170) */ & Partial<Pick<AiNativeExperimentCompileService, "batchFacts" | "verifyReuse">>,
    @Optional() @Inject(AI_NATIVE_STORE) private readonly sessions: AiNativeStore | null = null,
    @Optional() @Inject(AiNativeEventsFanout) private readonly fanout: AiNativeEventsFanout | null = null,
    @Optional() @Inject(AI_NATIVE_DISPATCHER) dispatcher: AiNativeDispatcher | null = null,
    /* S6-B1 (DX-172): consulted only while FEATURE_AI_NATIVE_BATCH is on; default UnavailablePacing (S6-B2 binds the real one). */
    @Optional() @Inject(AI_NATIVE_DISPATCH_PACING) pacing: AiNativeDispatchPacing | null = null,
  ) {
    this.dispatcher = dispatcher ?? new NotStartedDispatcher();
    this.pacing = pacing ?? new UnavailablePacing();
  }

  private readonly pacing: AiNativeDispatchPacing;

  // S6-B1 (DX-187)
  batchEnabled(): boolean {
    return this.enabled() && this.config.FEATURE_AI_NATIVE_BATCH === "true";
  }

  /** DX-180: cancel is REAL runtime only, behind its own flag (default off, Q-05). */
  cancelEnabled(): boolean {
    return this.enabled() && this.config.FEATURE_AI_NATIVE_RUN_CANCEL === "true" && this.runtime() === "REAL";
  }

  batchMaxNodes(): number {
    return this.config.AI_NATIVE_BATCH_MAX_NODES ?? AI_NATIVE_EXPERIMENT_LIMITS.nodesMax;
  }

  runBudgetLimit(): number {
    return this.config.AI_NATIVE_BATCH_RUN_BUDGET ?? 8;
  }

  enabled(): boolean {
    return this.config.FEATURE_AI_NATIVE === "true" && this.config.FEATURE_AI_NATIVE_EXPERIMENTS === "true";
  }

  dispatchEnabled(): boolean {
    return this.enabled() && this.config.FEATURE_AI_NATIVE_DISPATCH === "true";
  }

  /** DX-156: one deployment is REAL or FIXTURE as a whole. */
  runtime(): AiNativeExperimentRuntime {
    return this.config.FEATURE_AI_NATIVE_FIXTURE_RUNS === "true" ? "FIXTURE" : "REAL";
  }

  /** DX-155: the upstream flags still off for a REAL dispatch (empty in FIXTURE runtime). */
  missingDependencyFlags(): string[] {
    if (this.runtime() === "FIXTURE") return [];
    return DISPATCH_DEPENDENCY_FLAGS.filter((flag) => this.config[flag] !== "true");
  }

  probeAllowanceLimit(): number {
    return this.config.AI_NATIVE_PROBE_ALLOWANCE;
  }

  // --------------------------------------------------------------- reads

  async list(actor: ExperimentsActor, query: { session_id?: string; cursor?: string }): Promise<AiNativeExperimentListPage> {
    const scope = `${actor.workspaceId}|${query.session_id ?? ""}`;
    const before = decodeExperimentsCursor(scope, query.cursor);
    const read = await this.store.withActor(actor, "read", async (tx) => {
      const rows = await tx.listExperiments(actor.workspaceId, { sessionId: query.session_id }, before, PAGE.experiments + 1);
      const heads = await Promise.all(rows.slice(0, PAGE.experiments).map((row) => tx.headPlanRevision(row.experiment_id)));
      return { rows, heads };
    });
    const page = read.rows.slice(0, PAGE.experiments);
    const items = page.map((row, index) => toExperiment(row, read.heads[index] ?? null, actor.actorUserId));
    const last = page[page.length - 1];
    const continuation = read.rows.length > PAGE.experiments && last ? encodeExperimentsCursor(scope, { createdAtUtcMs: last.created_at_utc_ms, id: last.experiment_id }) : null;
    return {
      schema_version: "ai_native.experiment_list.v1",
      workspace_id: actor.workspaceId,
      items,
      as_of_utc_ms: this.clock.now(),
      complete: before === null && continuation === null,
      continuation,
      etag: etagOf("experiments", { items: items.map((item) => item.etag), continuation, scope, cursor: query.cursor ?? null, actor: actor.actorUserId }),
    };
  }

  async get(actor: ExperimentsActor, experimentId: string): Promise<AiNativeExperimentDetail> {
    await this.settleExpiredOfExperiment(actor, experimentId);
    const now = this.clock.now();
    const read = await this.store.withActor(actor, "read", async (tx) => {
      const experiment = await readableExperiment(tx, actor.workspaceId, experimentId);
      const revisions = await tx.listPlanRevisions(experimentId, PAGE.headers);
      const approvals = await tx.approvalsOfExperiment(experimentId, PAGE.headers);
      const commands = await tx.commandsOfApprovals(approvals.map((row) => row.approval_id));
      const states = await tx.commandStates(commands.map((row) => row.command_id));
      const nodes = await tx.planNodes(revisions.map((row) => row.plan_revision_id));
      const used = experiment.session_id ? await tx.sessionProbeUsage(actor.workspaceId, experiment.session_id) : 0;
      // B1-F1 (FND-1): the same link rule as routes 7–9 (a RUN_ID_VERIFY FOUND receipt verifies the link).
      const reconciles = (await Promise.all(commands.map((row) => tx.reconcilesOfCommand(row.command_id, AI_NATIVE_EXPERIMENT_LIMITS.reconcilesMax)))).flat();
      // S6-B1 (DX-179, DX-181…DX-184, F8-04, F8-05): revocations always; the batch read model when the head is a batch or the batch flag is on.
      const revocations = approvals.length > 0 ? await tx.revocationsOfApprovals(approvals.map((row) => row.approval_id)) : [];
      const head = revisions[0] ?? null;
      const batch = head !== null && (isBatchSpec(head.spec) || this.batchEnabled()) ? {
        facts: await readBatchNodeFacts(tx, head),
        head: await approvalWithRevocation(tx, head.plan_revision_id),
        controls: await tx.controlsOfExperiment(experimentId, 64),
        pacing: await tx.pacingReceiptsOfExperiment(experimentId, AI_NATIVE_EXPERIMENT_LIMITS.pacingReceiptsMax),
        cancels: commands.length > 0 ? await tx.runCancelsOfCommands(commands.map((row) => row.command_id)) : [],
        budget: await tx.runBudgetFacts(actor.workspaceId, experiment.session_id ? { sessionId: experiment.session_id } : { experimentId }),
        ordinal: await tx.experimentOrdinal(actor.workspaceId, experimentId),
        // S11-B5 (BR-76): the continuation rows of a batch head while the batch flag is on.
        continuations: isBatchSpec(head.spec) && this.batchEnabled() ? await tx.continuationsOfExperiment(experimentId, CONTINUATION_ROWS_READ) : null,
        approver: {} as { approverMemberSinceUtcMs?: number | null }, // S11-F1 (Q1-OBS-3): filled below from the continuation rows
      } : null;
      if (batch?.continuations) batch.approver = await approverMembership(tx, actor.workspaceId, batch.continuations); // S11-F1 (Q1-OBS-3)
      // A3 W2D (A3 §7.1, §7.6): the full verifications recorded on this experiment, newest first (optional store method).
      const fullVerifications = (await tx.fullVerificationsOfExperiments?.([experimentId], PAGE.headers)) ?? [];
      return { experiment, revisions, approvals, commands, states, nodes, used, reconciles, revocations, batch, fullVerifications };
    });
    const head = read.revisions[0] ?? null;
    const commandStateOfRevision = (revision: PlanRevisionRow) => {
      const node = read.nodes.find((row) => row.plan_revision_id === revision.plan_revision_id);
      const command = node ? read.commands.find((row) => row.node_id === node.node_id) : undefined;
      return command ? latestStateOf(command.command_id, read.states)?.state ?? null : null;
    };
    const experiment = toExperiment(read.experiment, head, actor.actorUserId);
    const derivedOf = (row: PlanRevisionRow) => isBatchSpec(row.spec)
      ? (row === head && read.batch ? batchPlanDerived(row, row.seq, read.batch.facts, now) : row.seq < (head?.seq ?? row.seq) ? "SUPERSEDED" as const : "CURRENT" as const)
      : planDerived(row, head?.seq ?? row.seq, commandStateOfRevision(row));
    const plan_revisions = read.revisions.map((row) => toPlanHeader(row, derivedOf(row)));
    const revokedAt = (approvalId: string) => read.revocations.find((row) => row.approval_id === approvalId)?.at_utc_ms ?? null;
    const approvals = read.approvals.map((row) => toApproval(row, now, revokedAt(row.approval_id)));
    const commands = read.commands.map((command) => toCommandSummary({ command, states: read.states, reconciles: read.reconciles, nowUtcMs: now }));
    const probe_allowance = { used: read.used, limit: this.probeAllowanceLimit() };
    const batch = read.batch && head ? this.batchDetailOf(head, read.batch, read.revocations, now) : null;
    const full_verifications = read.fullVerifications.map(toFullVerification); // A3 W2D
    return {
      schema_version: "ai_native.experiment_detail.v1",
      experiment,
      plan_revisions,
      approvals,
      commands,
      probe_allowance,
      as_of_utc_ms: now,
      etag: etagOf("experiment-detail", { experiment: experiment.etag, plan_revisions, approvals: approvals.map((row) => [row.approval_id, row.effective]),
        commands: commands.map((row) => [row.command_id, row.seq, row.state, row.link_verified]), probe_allowance, actor: actor.actorUserId,
        ...(batch ? { batch: [batch.counts, batch.run_budget, batch.dispatch_control, batch.task_state, batch.task_reason_code, batch.head_nodes.map((node) => [node.node_id, node.state, node.reason_code]),
          batch.pacing.map((row) => row.pacing_id), batch.cancels.map((row) => row.cancel_id), batch.ordinal,
          ...(batch.continuation ? [[batch.continuation.seq, batch.continuation.state, batch.continuation.reason_code, batch.continuation.next_node_id]] : [])] } : {}),
        ...(full_verifications.length > 0 ? { full_verifications: full_verifications.map((row) => row.verification_id) } : {}) }), // S11-B5; A3 W2D
      ...(batch ?? {}),
      ...(full_verifications.length > 0 ? { full_verifications } : {}), // A3 W2D
    };
  }

  /** S6-B1 (DX-181…DX-184): the batch fields of the detail over the head revision. */
  private batchDetailOf(head: PlanRevisionRow, batch: {
    facts: Awaited<ReturnType<typeof readBatchNodeFacts>>; head: Awaited<ReturnType<typeof approvalWithRevocation>>;
    controls: Awaited<ReturnType<AiNativeExperimentsTx["controlsOfExperiment"]>>; pacing: Awaited<ReturnType<AiNativeExperimentsTx["pacingReceiptsOfExperiment"]>>;
    cancels: Awaited<ReturnType<AiNativeExperimentsTx["runCancelsOfCommands"]>>; budget: Awaited<ReturnType<AiNativeExperimentsTx["runBudgetFacts"]>>; ordinal: number | null;
    /* S11-B5 */ continuations: BatchContinuationRow[] | null;
    /* S11-F1 (Q1-OBS-3) */ approver: { approverMemberSinceUtcMs?: number | null };
  }, revocations: Awaited<ReturnType<AiNativeExperimentsTx["revocationsOfApprovals"]>>, now: number) {
    const view = batchViewOf({ plan: head, facts: batch.facts, approval: batch.head.approval, revokedAtUtcMs: batch.head.revokedAtUtcMs, controls: batch.controls, nowUtcMs: now });
    const runBudget = runBudgetOf(batch.budget, now, this.runBudgetLimit());
    // S11-B5 (BR-76): the derived continuation (batch head, batch flag on); one rule with the continuation route and route 12.
    const continuation = batch.continuations ? continuationOf({ experimentId: head.experiment_id, rows: batch.continuations, headPlanRevisionId: head.plan_revision_id,
      headApproval: batch.head.approval, revokedAtUtcMs: batch.head.revokedAtUtcMs, controls: batch.controls, views: view.views, runBudget, nowUtcMs: now,
      ...batch.approver }) : null; // S11-F1 (Q1-OBS-3)
    return {
      ordinal: batch.ordinal,
      head_nodes: view.views,
      counts: view.counts,
      run_budget: runBudget,
      dispatch_control: view.dispatch_control,
      task_state: view.task_state,
      task_reason_code: view.task_reason_code,
      attention: view.attention,
      pacing: batch.pacing.slice(0, AI_NATIVE_EXPERIMENT_LIMITS.pacingReceiptsMax).map((row) => ({ pacing_id: row.pacing_id, experiment_id: row.experiment_id,
        plan_revision_id: row.plan_revision_id, node_id: row.node_id, decision: row.decision, reason_code: row.reason_code, limit: row.active_limit, active: row.active,
        at_utc_ms: row.at_utc_ms })),
      revocations: revocations.slice(0, AI_NATIVE_EXPERIMENT_LIMITS.revisionHeadersMax).map((row) => ({ revocation_id: row.revocation_id, approval_id: row.approval_id,
        actor_user_id: row.actor_user_id, reason: row.reason, at_utc_ms: row.at_utc_ms })),
      cancels: batch.cancels.slice(0, AI_NATIVE_EXPERIMENT_LIMITS.revisionHeadersMax).map((row) => ({ cancel_id: row.cancel_id, command_id: row.command_id, run_id: row.run_id,
        outcome: row.outcome, native_status: row.native_status, native_code: row.native_code, at_utc_ms: row.at_utc_ms })),
      ...(continuation ? { continuation } : {}), // S11-B5
    };
  }

  async plan(actor: ExperimentsActor, planRevisionId: string): Promise<AiNativePlanRevision> {
    const read = await this.store.withActor(actor, "read", async (tx) => {
      const plan = await tx.getPlanRevision(planRevisionId);
      if (!plan || plan.workspace_id !== actor.workspaceId) throw planNotReadable();
      return this.planFacts(tx, plan);
    });
    return toPlanRevision(read.plan, read.nodes, read.derived, actor.actorUserId, read.verifications);
  }

  /** The nodes, head seq and derived state of one plan revision (inside a unit of work). */
  private async planFacts(tx: AiNativeExperimentsTx, plan: PlanRevisionRow)
    : Promise<{ plan: PlanRevisionRow; nodes: PlanNodeRow[]; derived: ReturnType<typeof planDerived>; verifications: ReuseVerificationRow[] }> {
    const head = await tx.headPlanRevision(plan.experiment_id);
    // S6-B1 (DX-142 widened): a batch is CLOSED when every EXECUTE / CARRIED node's command is terminal.
    if (isBatchSpec(plan.spec)) {
      const facts = await readBatchNodeFacts(tx, plan);
      return { plan, nodes: facts.nodes, derived: batchPlanDerived(plan, head?.seq ?? plan.seq, facts, this.clock.now()), verifications: facts.verifications };
    }
    const nodes = await tx.planNodes([plan.plan_revision_id]);
    const command = nodes[0] ? await tx.commandOfNode(nodes[0].node_id) : null;
    const states = command ? await tx.commandStates([command.command_id]) : [];
    const state = command ? latestStateOf(command.command_id, states)?.state ?? null : null;
    return { plan, nodes, derived: planDerived(plan, head?.seq ?? plan.seq, state), verifications: [] };
  }

  // -------------------------------------------------------------- writes

  /** Route 1 `POST experiments` (DX-142): an experiment, and revision 1 compiled on the user's session when a spec is given. */
  async create(user: PortalUser, actor: ExperimentsActor, request: AiNativeExperimentCreateRequest): Promise<{ result: AiNativeExperimentCreateResult; replayed: boolean }> {
    const operationId: AiNativeOperationId = "aiNativeExperimentCreateV1";
    const { idempotency_key: key, ...body } = request;
    const digest = requestDigest(operationId, actor.workspaceId, body);
    const replay = await this.store.withActor(actor, "read", async (tx) => {
      const prior = await this.priorReceipt(tx, actor, key, operationId, digest);
      if (prior) return prior;
      if (body.session_id !== undefined) await this.ownSession(tx, actor, body.session_id);
      return null;
    });
    if (replay) return { result: await this.createResultOf(actor, String(replay.experiment_id), replay.plan_revision_id ? String(replay.plan_revision_id) : null, true), replayed: true };

    const spec = body.spec ? normalizeProbeSpec(body.spec) : null;
    const facts = spec ? await this.compiler.facts(user, actor, spec) : null;
    const experimentId = newAiNativeId("xpt");
    const planRevisionId = newAiNativeId("pl");
    const compiled = spec && facts ? compileProbePlan({ experimentId, planRevisionId, spec, facts }) : null;
    const stored = await this.write(actor, async (tx, now) => {
      const prior = await this.priorReceipt(tx, actor, key, operationId, digest);
      if (prior) return { experimentId: String(prior.experiment_id), planRevisionId: prior.plan_revision_id ? String(prior.plan_revision_id) : null, replayed: true, sessionId: null };
      if (body.session_id !== undefined) await this.ownSession(tx, actor, body.session_id);
      await tx.insertExperiment({
        experiment_id: experimentId, workspace_id: actor.workspaceId, owner_user_id: actor.actorUserId, session_id: body.session_id ?? null,
        question: body.question, hypothesis: body.hypothesis ?? null, origin: "USER", created_by_task_id: null, created_by_turn_id: null, created_at_utc_ms: now,
      });
      if (spec && compiled) {
        await this.insertCompiled(tx, { experimentId, planRevisionId, workspaceId: actor.workspaceId, seq: 1, parent: null, spec, compiled,
          author: { kind: "USER", userId: actor.actorUserId }, now });
      }
      const response = { experiment_id: experimentId, plan_revision_id: spec ? planRevisionId : null };
      await this.storeReceipt(tx, actor, key, operationId, digest, response, now);
      await this.audit(tx, actor, operationId, "PREPARE_EXPERIMENT", experimentId, "APPLIED", now);
      return { experimentId, planRevisionId: spec ? planRevisionId : null, replayed: false, sessionId: body.session_id ?? null };
    });
    if (!stored.replayed && stored.sessionId) await this.invalidate(actor, stored.sessionId, experimentSubject(stored.experimentId)); // S10-B1 (BR-68)
    return { result: await this.createResultOf(actor, stored.experimentId, stored.planRevisionId, stored.replayed), replayed: stored.replayed };
  }

  /** Route 4 `POST experiments/{id}/plans` (DX-142, DX-143): compile a new revision over the expected head. */
  async compile(user: PortalUser, actor: ExperimentsActor, experimentId: string, request: AiNativePlanCompileRequest): Promise<{ plan: AiNativePlanRevision; replayed: boolean }> {
    // S6-B1 (DX-168): a batch spec takes the batch path (flag, node bound, full compile or copy path).
    if (isBatchSpecInput(request.spec)) return this.compileBatch(user, actor, experimentId, request);
    const operationId: AiNativeOperationId = "aiNativePlanCompileV1";
    const { idempotency_key: key, ...body } = request;
    const digest = requestDigest(operationId, experimentId, body);
    // Fast path (read): replay, ownership and the head check before any upstream read.
    const pre = await this.store.withActor(actor, "read", async (tx) => {
      const prior = await this.priorReceipt(tx, actor, key, operationId, digest);
      if (prior) return { replay: String(prior.plan_revision_id) };
      await writableExperiment(tx, actor, experimentId);
      const head = await tx.headPlanRevision(experimentId);
      if ((head?.plan_revision_id ?? null) !== body.expected_head_plan_revision_id) throw new PlanHeadConflict(head?.plan_revision_id ?? null);
      return { replay: null };
    });
    if (pre.replay) return { plan: await this.plan(actor, pre.replay), replayed: true };

    const spec = normalizeProbeSpec(body.spec as AiNativeProbeSpecInput);
    const facts: CompileFacts = await this.compiler.facts(user, actor, spec);
    const planRevisionId = newAiNativeId("pl");
    const compiled = compileProbePlan({ experimentId, planRevisionId, spec, facts });
    const stored = await this.writeHeadMove(actor, experimentId, async (tx, now) => {
      const prior = await this.priorReceipt(tx, actor, key, operationId, digest);
      if (prior) return { planRevisionId: String(prior.plan_revision_id), replayed: true, sessionId: null };
      const experiment = await writableExperiment(tx, actor, experimentId);
      const head = await tx.headPlanRevision(experimentId);
      if ((head?.plan_revision_id ?? null) !== body.expected_head_plan_revision_id) throw new PlanHeadConflict(head?.plan_revision_id ?? null);
      await this.insertCompiled(tx, { experimentId, planRevisionId, workspaceId: actor.workspaceId, seq: (head?.seq ?? 0) + 1, parent: head?.plan_revision_id ?? null,
        spec, compiled, author: { kind: "USER", userId: actor.actorUserId }, now });
      await this.storeReceipt(tx, actor, key, operationId, digest, { plan_revision_id: planRevisionId }, now);
      await this.audit(tx, actor, operationId, "PREPARE_EXPERIMENT", planRevisionId, "APPLIED", now);
      return { planRevisionId, replayed: false, sessionId: experiment.session_id };
    });
    if (!stored.replayed && stored.sessionId) await this.invalidate(actor, stored.sessionId, experimentSubject(experimentId)); // S10-B1 (BR-68)
    return { plan: await this.plan(actor, stored.planRevisionId), replayed: stored.replayed };
  }

  /**
   * `experiments.prepare` (DX-153): a DRAFT revision written by the agent with
   * scope-only facts; never compiled, approved or dispatched (BR-64). A new
   * experiment when `experimentId` is null; otherwise a revision over the head
   * (`supersedes` must name it).
   */
  async prepareDraft(actor: ExperimentsActor, origin: ExperimentAgentOrigin, input: {
    experimentId: string | null; question: string; hypothesis: string | null; /* S6-B1 (DX-185): a batch spec too (DRAFT only) */ spec: AiNativePlanSpec; supersedes: string | null;
  }): Promise<{ experiment: AiNativeExperiment; plan: AiNativePlanRevision; created: boolean }> {
    const runtime = this.runtime();
    const batchSpec = isBatchSpec(input.spec) ? input.spec : null;
    if (batchSpec) {
      if (!this.batchEnabled()) throw batchNotEnabled();
      const count = batchSpec.configs.length * batchSpec.window_sets.length;
      if (count > this.batchMaxNodes()) throw new BatchSpecInvalid(`A batch holds at most ${this.batchMaxNodes()} nodes (configs × window sets = ${count}).`, [["configs"], ["window_sets"]]);
    }
    const probe = batchSpec ? null : input.spec as AiNativeProbeSpec;
    const draft: CompiledPlan = {
      compilation_status: "INCOMPLETE", requested_spec: null, requested_spec_digest: null, node_manifest_digest: null, missing: [], refusals: [],
      comparability: null, comparability_absence_reason: probe?.baseline_run_id === null ? "SINGLE_NODE_NO_COMPARATOR" : null,
      budget: PROBE_PLAN_BUDGET, manifest: null, execution_manifest_digest: null,
    };
    const planRevisionId = newAiNativeId("pl");
    const stored = await this.writeHeadMove(actor, input.experimentId, async (tx, now) => {
      let experimentId = input.experimentId;
      let sessionId: string | null = origin.sessionId;
      let seq = 1;
      let parent: string | null = null;
      if (experimentId === null) {
        if (origin.sessionId) await this.ownSession(tx, actor, origin.sessionId);
        experimentId = newAiNativeId("xpt");
        await tx.insertExperiment({
          experiment_id: experimentId, workspace_id: actor.workspaceId, owner_user_id: actor.actorUserId, session_id: origin.sessionId,
          question: input.question, hypothesis: input.hypothesis, origin: "AGENT", created_by_task_id: origin.taskId, created_by_turn_id: origin.turnId,
          created_at_utc_ms: now,
        });
      } else {
        const experiment = await writableExperiment(tx, actor, experimentId);
        sessionId = experiment.session_id;
        const head = await tx.headPlanRevision(experimentId);
        if ((head?.plan_revision_id ?? null) !== input.supersedes) throw new PlanHeadConflict(head?.plan_revision_id ?? null);
        seq = (head?.seq ?? 0) + 1;
        parent = head?.plan_revision_id ?? null;
      }
      const author = { kind: "AGENT" as const, userId: actor.actorUserId, taskId: origin.taskId, turnId: origin.turnId };
      if (batchSpec) {
        await this.insertBatchCompiled(tx, { experimentId, planRevisionId, workspaceId: actor.workspaceId, seq, parent, spec: batchSpec, compiled: this.batchDraft(batchSpec),
          author, now, status: "DRAFT", runtime });
      } else {
        await this.insertCompiled(tx, { experimentId, planRevisionId, workspaceId: actor.workspaceId, seq, parent, spec: input.spec as AiNativeProbeSpec, compiled: draft,
          author, now, status: "DRAFT", runtime });
      }
      await this.audit(tx, actor, "aiNativeExperimentPrepareV1", "PREPARE_EXPERIMENT", planRevisionId, "APPLIED", now, "AGENT_DRAFT_PLAN");
      return { experimentId, sessionId, created: input.experimentId === null };
    });
    if (stored.sessionId) await this.invalidate(actor, stored.sessionId, experimentSubject(stored.experimentId)); // S10-B1 (BR-68)
    const read = await this.store.withActor(actor, "read", async (tx) => {
      const experiment = await readableExperiment(tx, actor.workspaceId, stored.experimentId);
      const plan = await tx.getPlanRevision(planRevisionId);
      if (!plan) throw AiNativeError.unavailable("The plan revision could not be read back; nothing else was changed.");
      return { experiment, ...(await this.planFacts(tx, plan)) };
    });
    return { experiment: toExperiment(read.experiment, read.plan, actor.actorUserId), plan: toPlanRevision(read.plan, read.nodes, read.derived, actor.actorUserId, read.verifications),
      created: stored.created };
  }

  /**
   * Route 6 `POST experiments/{id}/approvals` (DX-145 + Q-02): one short
   * transaction, then the synchronous dispatch bounded by the timeout.
   */
  async approve(user: PortalUser, actor: ExperimentsActor, experimentId: string, request: AiNativeApprovalCreateRequest, requestId: string)
    : Promise<{ receipt: AiNativeApprovalReceipt; replayed: boolean }> {
    const operationId: AiNativeOperationId = "aiNativeExperimentApproveV1";
    const missingFlags = this.missingDependencyFlags();
    if (missingFlags.length > 0) throw new DispatchDependencyRequired(missingFlags);
    const { idempotency_key: key, ...body } = request;
    const digest = requestDigest(operationId, experimentId, body);
    const leaseOwner = `approve:${requestId}`.slice(0, 200);
    // S6-B1 (DX-171): before the transaction, on the user's route: the plan kind, the reuse re-check (DX-170) and the pacing verdict (DX-172).
    const pre = await this.approvePreflight(actor, experimentId, body.plan_revision_id, body.execution_manifest_digest, key);
    if (pre?.batch && !this.batchEnabled()) throw batchNotEnabled();
    let reuseChecks: ReuseVerificationResult[] = [];
    if (pre?.batch) {
      reuseChecks = await this.verifyReuseOf(user, actor, pre.reuseItems);
      const failing = reuseChecks.filter((check) => check.outcome !== "VERIFIED");
      if (failing.length > 0) {
        // The failing checks are kept (append-only receipts); nothing is approved and no fresh run replaces the reuse (UXB-T038).
        await this.write(actor, async (tx, now) => {
          for (const check of reuseChecks) await tx.insertReuseVerification(this.reuseRow(actor, experimentId, pre.planRevisionId, check, "APPROVE", now));
        });
        await this.invalidateExperiment(actor, experimentId);
        throw new ReuseUnavailable(failing.map((check) => check.node_key));
      }
    }
    const verdict = pre && this.batchEnabled() ? await this.pacingVerdict(user, actor) : null;
    const outcome = await this.writeHeadMove(actor, experimentId, async (tx, now) => {
      const prior = await this.priorReceipt(tx, actor, key, operationId, digest);
      if (prior) return { approvalId: String(prior.approval_id), commandId: String(prior.command_id), replayed: true, sessionId: null as string | null, batch: null, deferReason: null };
      const experiment = await writableExperiment(tx, actor, experimentId);
      const plan = await tx.getPlanRevision(body.plan_revision_id);
      if (!plan || plan.experiment_id !== experimentId || plan.workspace_id !== actor.workspaceId) throw planNotReadable();
      if (plan.execution_manifest_digest === null || plan.execution_manifest_digest !== body.execution_manifest_digest) {
        throw new AiNativeError("PLAN_DIGEST_MISMATCH", "The reviewed plan is not the stored plan; review the current plan and approve again.", 409);
      }
      // Natural dedupe (UXB-T041): one approval per plan revision, ever.
      const existing = await tx.approvalOfPlanRevision(plan.plan_revision_id);
      if (existing) {
        const command = (await tx.commandsOfApprovals([existing.approval_id]))[0];
        if (!command) throw AiNativeError.unavailable("The approved command could not be read; nothing was changed.");
        await this.audit(tx, actor, operationId, "APPROVE_DISPATCH", existing.approval_id, "REPLAYED", now, "APPROVAL_NATURAL_DEDUPE");
        return { approvalId: existing.approval_id, commandId: command.command_id, replayed: true, sessionId: null, batch: null, deferReason: null };
      }
      const head = await tx.headPlanRevision(experimentId);
      if (!head || head.plan_revision_id !== plan.plan_revision_id) {
        throw new AiNativeError("PLAN_SUPERSEDED", "A newer plan revision exists; review and approve the current one.", 409);
      }
      if (plan.compilation_status !== "READY_TO_APPROVE") throw new AiNativeError("PLAN_NOT_READY", "The plan is not ready to approve; resolve what is missing first.", 409);
      const batch = isBatchSpec(plan.spec);
      if (batch && !this.batchEnabled()) throw batchNotEnabled();
      const nodes = await tx.planNodes([plan.plan_revision_id]);
      // S6-B1 (DX-171): a batch approves exactly its EXECUTE nodes; REUSE / CARRIED / SKIPPED nodes never take a command.
      const executable = (batch ? nodes.filter((row) => row.disposition === "EXECUTE") : nodes).sort((l, r) => l.dispatch_order - r.dispatch_order);
      const nodeIds = executable.map((row) => row.node_id).sort();
      if (nodeIds.length === 0 || nodeIds.length !== body.node_ids.length || [...body.node_ids].sort().some((id, index) => id !== nodeIds[index])) {
        throw new AiNativeError("APPROVAL_NODE_MISMATCH", "The approved nodes are not the plan's nodes; review the plan again.", 409);
      }
      if (batch) {
        const unverified = nodes.filter((row) => row.disposition === "REUSE"
          && !reuseChecks.some((check) => check.node_key === row.node_key && check.run_id === row.reuse_run_id && check.outcome === "VERIFIED"));
        if (unverified.length > 0) throw new ReuseUnavailable(unverified.map((row) => row.node_key));
      }
      if (experiment.session_id) {
        // B1-F1: expired, never-sent commands of this session are settled (and refunded) before the allowance is counted.
        await settleExpiredUnsent(tx, (await tx.commandsOfSession(actor.workspaceId, experiment.session_id)).map((row) => row.command_id), actor.actorUserId, now);
        const used = await tx.sessionProbeUsage(actor.workspaceId, experiment.session_id);
        if (used >= this.probeAllowanceLimit()) {
          throw new AiNativeError("PROBE_ALLOWANCE_EXHAUSTED", `The session probe allowance is used (${used} of ${this.probeAllowanceLimit()}); nothing was approved.`, 409);
        }
      }
      if (this.batchEnabled()) {
        // S6-B1 (DX-182 c, HF-V11-26): no partial approval, no fallback to reuse or another profile.
        const budget = runBudgetOf(await tx.runBudgetFacts(actor.workspaceId, experiment.session_id ? { sessionId: experiment.session_id } : { experimentId }), now, this.runBudgetLimit());
        if (budget.reserved + budget.charged + executable.length > budget.limit) throw new RunBudgetExhausted(budget, executable.length);
      }
      const bound = now + this.config.AI_NATIVE_APPROVAL_TTL_MS;
      if (body.requested_valid_until_utc_ms !== undefined && body.requested_valid_until_utc_ms <= now) {
        throw new AiNativeError("AI_NATIVE_EXPERIMENTS_INVALID", "requested_valid_until_utc_ms is in the past.", 400);
      }
      const approval: ApprovalRow = {
        approval_id: newAiNativeId("apv"), workspace_id: actor.workspaceId, experiment_id: experimentId, plan_revision_id: plan.plan_revision_id,
        execution_manifest_digest: plan.execution_manifest_digest, node_ids: nodeIds, actor_user_id: actor.actorUserId, session_id: experiment.session_id,
        budget: plan.budget, consent: body.consent, policy_version: "ai_native.approval-policy.v1", issued_at_utc_ms: now,
        expires_at_utc_ms: Math.min(body.requested_valid_until_utc_ms ?? bound, bound),
      };
      await tx.insertApproval(approval);
      for (const check of reuseChecks) await tx.insertReuseVerification(this.reuseRow(actor, experimentId, plan.plan_revision_id, check, "APPROVE", now));
      // S6-B1 (DX-171, D-14): one command, for the first EXECUTE node in dispatch order only.
      const node = executable[0] as PlanNodeRow;
      // DX-172: the transaction re-reads the candidate set; a command the verdict never observed defers.
      let deferReason = verdict && verdict.decision === "DEFER" ? verdict.reason_code ?? "PACING_RUN_ACTIVE" : null;
      if (verdict && deferReason === null) {
        await tx.lockActorPacing?.(actor.workspaceId, actor.actorUserId); // S12-P15 (F28)
        // S6-B2-F1 (BR-79): READY commands of the actor under a live lease (a dispatch before its D3) are active too.
        // S12-P15 (F28): leased READY first, then the sent states: each read is its own READ COMMITTED snapshot and a command only
        // moves forward (READY → DISPATCHING → ADMITTED / OUTCOME_UNKNOWN), so one that leaves READY between the reads is still seen.
        const leased = await tx.leasedReadyAiCommandsOfActor(actor.workspaceId, actor.actorUserId, now);
        const active = await tx.activeAiCommandsOfActor(actor.workspaceId, actor.actorUserId);
        if ([...active, ...leased].some((row) => !verdict.observed_command_ids.includes(row.command_id))) deferReason = "PACING_RUN_ACTIVE";
      }
      // S6-B2-F1 (DX-S6-B2-10): dispatch of this experiment is paused: the approval is recorded, the first node waits READY (no lease) until resume.
      const pacingReason = deferReason;
      const paused = dispatchControlOf(await tx.controlsOfExperiment(experimentId, 1)).state === "PAUSED";
      if (paused) deferReason = "DISPATCH_PAUSED";
      const commandId = newAiNativeId("cmd");
      const command: CommandRow = {
        command_id: commandId, workspace_id: actor.workspaceId, approval_id: approval.approval_id, node_id: node.node_id, client_intent_id: `ainl.${commandId}`,
        requested_spec_digest: node.requested_spec_digest, runtime: plan.runtime, lease_owner: deferReason ? null : leaseOwner,
        lease_expires_at_utc_ms: deferReason ? null : now + this.config.AI_NATIVE_DISPATCH_LEASE_MS, fencing_token: 1, created_at_utc_ms: now,
      };
      await tx.insertCommand(command);
      await tx.insertCommandState({ command_id: commandId, workspace_id: actor.workspaceId, seq: 1, state: "READY", reason_code: deferReason, run_id: null,
        link_verified: false, retry_after_seconds: null, fencing_token: 1, attempt_id: null, actor_user_id: actor.actorUserId, at_utc_ms: now });
      if (verdict && !(paused && pacingReason === null)) /* S6-B2-F1: a pause deferral alone is not a pacing decision */ {
        await tx.insertPacingReceipt({ pacing_id: newAiNativeId("pcr"), workspace_id: actor.workspaceId, experiment_id: experimentId, plan_revision_id: plan.plan_revision_id,
          node_id: node.node_id, decision: pacingReason ? "DEFER" : "DISPATCH", reason_code: pacingReason, active_limit: Math.min(Math.max(verdict.limit, 0), 64),
          active: verdict.active.slice(0, 8), actor_user_id: actor.actorUserId, at_utc_ms: now });
      }
      await this.storeReceipt(tx, actor, key, operationId, digest, { approval_id: approval.approval_id, command_id: commandId }, now);
      await this.audit(tx, actor, operationId, "APPROVE_DISPATCH", approval.approval_id, "APPLIED", now, deferReason);
      return { approvalId: approval.approval_id, commandId, replayed: false, sessionId: experiment.session_id,
        batch: batch ? { executable_nodes: executable.length, node_id: node.node_id } : null, deferReason };
    }, async (tx) => {
      // A concurrent approve of the same revision won UNIQUE(plan_revision_id): answer with it (natural dedupe).
      const existing = await tx.approvalOfPlanRevision(body.plan_revision_id);
      const command = existing ? (await tx.commandsOfApprovals([existing.approval_id]))[0] : undefined;
      return existing && command && existing.experiment_id === experimentId
        ? { approvalId: existing.approval_id, commandId: command.command_id, replayed: true, sessionId: null, batch: null, deferReason: null }
        : null;
    });

    if (outcome.replayed) {
      // B1-F1: approving again after expiry settles a never-sent command (refund) instead of leaving it READY forever.
      if ((await settleExpiredOnTouch(this.store, actor, [outcome.commandId], () => this.clock.now())).length > 0) await this.invalidateExperiment(actor, experimentId);
      return { receipt: await this.approvalReceipt(actor, outcome.approvalId, outcome.commandId, { outcome: "SKIPPED_REPLAY", reason_code: null }, true), replayed: true };
    }
    const snapshotRevision = outcome.sessionId ? await this.invalidate(actor, outcome.sessionId, experimentSubject(experimentId)) /* S10-B1 (BR-68) */ : null;
    // S6-B1 (DX-171): DEFER sends nothing (the command stays READY with the pacing reason and no lease).
    const dispatch = outcome.deferReason !== null
      ? { outcome: "NOT_STARTED" as const, reason_code: outcome.deferReason }
      : await this.dispatchNow(user, actor, outcome.commandId, requestId);
    const batchBlock = outcome.batch ? {
      executable_nodes: outcome.batch.executable_nodes,
      dispatched_node_ids: outcome.deferReason === null && dispatch.outcome !== "NOT_STARTED" ? [outcome.batch.node_id] : [],
      deferred: outcome.deferReason !== null ? [{ node_id: outcome.batch.node_id, reason_code: outcome.deferReason }] : [],
    } : undefined;
    const receipt = await this.approvalReceipt(actor, outcome.approvalId, outcome.commandId, dispatch, false, batchBlock);
    return { receipt: { ...receipt, ...(snapshotRevision !== null ? { snapshot_revision: snapshotRevision } : {}) }, replayed: false };
  }

  /**
   * Q-02: await the dispatcher inside the request, bounded by the timeout.
   * The signal aborts at the deadline and in `finally`, so the dispatcher
   * never uses `user` after this request; a late settlement is ignored here.
   */
  private async dispatchNow(user: PortalUser, actor: ExperimentsActor, commandId: string, requestId: string)
    : Promise<{ outcome: AiNativeDispatchRequestOutcome; reason_code: string | null }> {
    // S6-B2: the one shared helper (routes 6, 9 and 12), unchanged semantics: fencing token 1, bounded, signal aborted in finally.
    return dispatchWithinRequest(this.dispatcher, this.clock, { user, actor, commandId, requestId, fencingToken: 1, timeoutMs: this.config.AI_NATIVE_DISPATCH_TIMEOUT_MS });
  }

  private async approvalReceipt(actor: ExperimentsActor, approvalId: string, commandId: string,
    dispatch: { outcome: AiNativeDispatchRequestOutcome; reason_code: string | null }, replayed: boolean,
    /* S6-B1 (DX-171): the fresh batch block; undefined = derived from rows (replay) for a batch plan. */
    batchBlock?: { executable_nodes: number; dispatched_node_ids: string[]; deferred: Array<{ node_id: string; reason_code: string }> }): Promise<AiNativeApprovalReceipt> {
    const now = this.clock.now();
    const read = await this.store.withActor(actor, "read", async (tx) => {
      const approval = await tx.getApproval(approvalId);
      const command = await tx.getCommand(commandId);
      if (!approval || !command || approval.workspace_id !== actor.workspaceId) throw experimentNotReadable();
      const revocation = (await tx.revocationsOfApprovals([approvalId]))[0] ?? null;
      const plan = await tx.getPlanRevision(approval.plan_revision_id);
      let batch = batchBlock ?? null;
      if (!batch && plan && isBatchSpec(plan.spec)) {
        const commands = await tx.commandsOfApprovals([approvalId]);
        const ids = commands.map((row) => row.command_id);
        const sent = new Set(await tx.sentCommandIds(ids));
        const states = await tx.commandStates(ids);
        batch = {
          executable_nodes: approval.node_ids.length,
          dispatched_node_ids: commands.filter((row) => sent.has(row.command_id)).map((row) => row.node_id),
          deferred: commands.flatMap((row) => {
            const latest = latestStateOf(row.command_id, states);
            return latest && latest.state === "READY" && (latest.reason_code?.startsWith("PACING_") || latest.reason_code === "DISPATCH_PAUSED" /* S6-B2-F1 */)
              ? [{ node_id: row.node_id, reason_code: latest.reason_code }] : [];
          }),
        };
      }
      return { approval, command, states: await tx.commandStates([commandId]), revokedAt: revocation?.at_utc_ms ?? null, batch,
        reconciles: await tx.reconcilesOfCommand(commandId, AI_NATIVE_EXPERIMENT_LIMITS.reconcilesMax) };
    });
    return AiNativeApprovalReceiptSchema.parse({
      schema_version: "ai_native.approval_receipt.v1",
      label: AI_NATIVE_APPROVAL_RECEIPT_LABEL,
      approval: toApproval(read.approval, now, read.revokedAt),
      command: toCommandSummary({ command: read.command, states: read.states, reconciles: read.reconciles, nowUtcMs: now, dispatchTimedOut: dispatch.outcome === "TIMED_OUT" }),
      run: null,
      dispatch,
      replayed,
      ...(read.batch ? { batch: read.batch } : {}),
    });
  }

  /** `experiments.read` (DX-153): the experiment, a plan revision (head by default), its approval and command, from the database only. */
  async readForTool(actor: ExperimentsActor, experimentId: string, planRevisionId: string | undefined, commandId: string | undefined) {
    await this.settleExpiredOfExperiment(actor, experimentId);
    const now = this.clock.now();
    return this.store.withActor(actor, "read", async (tx) => {
      const experiment = await readableExperiment(tx, actor.workspaceId, experimentId);
      const plan = planRevisionId ? await tx.getPlanRevision(planRevisionId) : await tx.headPlanRevision(experimentId);
      if (planRevisionId && (!plan || plan.experiment_id !== experimentId)) throw planNotReadable();
      const facts = plan ? await this.planFacts(tx, plan) : null;
      const approval = plan ? await tx.approvalOfPlanRevision(plan.plan_revision_id) : null;
      let command = facts?.nodes[0] ? await tx.commandOfNode(facts.nodes[0].node_id) : null;
      if (commandId) {
        const named = await tx.getCommand(commandId);
        if (!named || named.workspace_id !== actor.workspaceId || !approval || named.approval_id !== approval.approval_id) {
          throw new AiNativeError("COMMAND_NOT_READABLE", "AI Native resource was not found.", 404);
        }
        command = named;
      }
      const states = command ? await tx.commandStates([command.command_id]) : [];
      const reconciles = command ? await tx.reconcilesOfCommand(command.command_id, 8) : [];
      const used = experiment.session_id ? await tx.sessionProbeUsage(actor.workspaceId, experiment.session_id) : 0;
      // S6-B1 (DX-185): a batch revision adds its node views, counts, dispatch control, task state and pacing receipts (database only).
      let batch = null as null | { view: ReturnType<typeof batchViewOf>; pacing: Awaited<ReturnType<AiNativeExperimentsTx["pacingReceiptsOfExperiment"]>> };
      if (plan && isBatchSpec(plan.spec)) {
        const nodeFacts = await readBatchNodeFacts(tx, plan);
        const head = await approvalWithRevocation(tx, plan.plan_revision_id);
        batch = {
          view: batchViewOf({ plan, facts: nodeFacts, approval: head.approval, revokedAtUtcMs: head.revokedAtUtcMs, controls: await tx.controlsOfExperiment(experimentId, 64), nowUtcMs: now }),
          pacing: await tx.pacingReceiptsOfExperiment(experimentId, 8),
        };
      }
      const revokedAt = approval ? (await tx.revocationsOfApprovals([approval.approval_id]))[0]?.at_utc_ms ?? null : null;
      // A3 W2D (A3 §7.6): the runs recorded as this experiment's full verification, newest first (optional store method).
      const fullVerifications = ((await tx.fullVerificationsOfExperiments?.([experimentId], 8)) ?? []).map(toFullVerification);
      return {
        full_verifications: fullVerifications,
        batch,
        experiment: toExperiment(experiment, facts ? await tx.headPlanRevision(experimentId) : null, actor.actorUserId),
        plan: facts ? toPlanRevision(facts.plan, facts.nodes, facts.derived, actor.actorUserId, facts.verifications) : null,
        approval: approval ? toApproval(approval, now, revokedAt) : null,
        command: command ? toCommandSummary({ command, states, reconciles, nowUtcMs: now }) : null,
        probe_allowance: { used, limit: this.probeAllowanceLimit() },
        read_at_utc_ms: now,
      };
    });
  }

  // ------------------------------------------------------------- S6-B1 batch writes

  /** Route 4 with a batch spec (DX-168): the full compile (upstream reads per distinct source + reuse checks), or the copy path of `derive_from`. */
  private async compileBatch(user: PortalUser, actor: ExperimentsActor, experimentId: string, request: AiNativePlanCompileRequest)
    : Promise<{ plan: AiNativePlanRevision; replayed: boolean }> {
    if (!this.batchEnabled()) throw batchNotEnabled();
    const operationId: AiNativeOperationId = "aiNativePlanCompileV1";
    const { idempotency_key: key, ...body } = request;
    const digest = requestDigest(operationId, experimentId, body);
    const spec = normalizeBatchSpec(body.spec as AiNativeBatchSpecInput, this.batchMaxNodes());
    const pre = await this.store.withActor(actor, "read", async (tx) => {
      const prior = await this.priorReceipt(tx, actor, key, operationId, digest);
      if (prior) return { replay: String(prior.plan_revision_id), linked: [] };
      await writableExperiment(tx, actor, experimentId);
      const head = await tx.headPlanRevision(experimentId);
      if ((head?.plan_revision_id ?? null) !== body.expected_head_plan_revision_id) throw new PlanHeadConflict(head?.plan_revision_id ?? null);
      return { replay: null, linked: await tx.linkedRunsOfExperiment(experimentId) };
    });
    if (pre.replay) return { plan: await this.plan(actor, pre.replay), replayed: true };
    const planRevisionId = newAiNativeId("pl");
    let compiled: CompiledBatch | null = null;
    let checks: ReuseVerificationResult[] = [];
    if (spec.derive_from === null) {
      const factsBySource = await this.batchFactsOf(user, actor, spec);
      const built = buildBatchNodes({ spec, factsBySource, experimentId, planRevisionId });
      checks = await this.verifyReuseOf(user, actor, built.nodes.filter((node) => node.disposition === "REUSE" && node.reuse_run_id !== null).map((node) => ({
        node_key: node.node_key, run_id: node.reuse_run_id as string, requested_spec_digest: node.requested_spec_digest, alpha_version_id: alphaVersionOfNode(spec, node),
      })));
      compiled = finalizeBatchPlan({ experimentId, planRevisionId, spec, nodes: built.nodes, missing: built.missing, refusals: built.refusals,
        reuse: checks.map((check): ReuseCheck => ({ node_key: check.node_key, run_id: check.run_id, outcome: check.outcome })), linkedRuns: pre.linked });
    }
    const stored = await this.writeHeadMove(actor, experimentId, async (tx, now) => {
      const prior = await this.priorReceipt(tx, actor, key, operationId, digest);
      if (prior) return { planRevisionId: String(prior.plan_revision_id), replayed: true, sessionId: null };
      const experiment = await writableExperiment(tx, actor, experimentId);
      const head = await tx.headPlanRevision(experimentId);
      if ((head?.plan_revision_id ?? null) !== body.expected_head_plan_revision_id) throw new PlanHeadConflict(head?.plan_revision_id ?? null);
      const result = compiled ?? await this.copyCompile(tx, experimentId, planRevisionId, spec, now);
      await this.insertBatchCompiled(tx, { experimentId, planRevisionId, workspaceId: actor.workspaceId, seq: (head?.seq ?? 0) + 1, parent: head?.plan_revision_id ?? null,
        spec, compiled: result, author: { kind: "USER", userId: actor.actorUserId }, now });
      for (const check of checks) await tx.insertReuseVerification(this.reuseRow(actor, experimentId, planRevisionId, check, "COMPILE", now));
      await this.storeReceipt(tx, actor, key, operationId, digest, { plan_revision_id: planRevisionId }, now);
      await this.audit(tx, actor, operationId, "PREPARE_EXPERIMENT", planRevisionId, "APPLIED", now, spec.derive_from ? "BATCH_DERIVED_PLAN" : "BATCH_PLAN");
      return { planRevisionId, replayed: false, sessionId: experiment.session_id };
    });
    if (!stored.replayed && stored.sessionId) await this.invalidate(actor, stored.sessionId, experimentSubject(experimentId)); // S10-B1 (BR-68)
    return { plan: await this.plan(actor, stored.planRevisionId), replayed: stored.replayed };
  }

  /** The user's `Check plan` of a derived (agent DRAFT) spec: the parent is in this experiment and every later revision is a DRAFT; same configs and windows. */
  private async copyCompile(tx: AiNativeExperimentsTx, experimentId: string, planRevisionId: string, spec: AiNativeBatchSpec, now: number): Promise<CompiledBatch> {
    const derive = spec.derive_from!;
    const parent = await tx.getPlanRevision(derive.plan_revision_id);
    if (!parent || parent.experiment_id !== experimentId || !isBatchSpec(parent.spec)) {
      throw new BatchSpecInvalid("derive_from names no batch plan revision of this experiment.", [["derive_from", "plan_revision_id"]]);
    }
    const later = (await tx.listPlanRevisions(experimentId, PAGE.headers)).filter((row) => row.seq > parent.seq);
    if (later.some((row) => row.compilation_status !== "DRAFT")) throw this.notApplicable(derive.mode, "a newer compiled plan exists; derive from the head");
    if (batchBody(parent.spec) !== batchBody(spec)) {
      throw new BatchSpecInvalid("A derived plan keeps its parent's configs, windows, data, seed and reuse.", [["derive_from"]]);
    }
    return this.deriveCompiled(tx, experimentId, planRevisionId, parent, spec, derive.mode, derive.node_keys, now);
  }

  /** DX-175 / DX-176: the copy path over a compiled parent (no upstream read; requested specs unchanged; reuse checks copied by run + digest). */
  private async deriveCompiled(tx: AiNativeExperimentsTx, experimentId: string, planRevisionId: string, parent: PlanRevisionRow, spec: AiNativeBatchSpec,
    mode: AiNativeBatchDeriveMode, nodeKeys: string[] | null, now: number): Promise<CompiledBatch> {
    if (mode === "REMAINING") {
      if (!(await tx.approvalOfPlanRevision(parent.plan_revision_id))) throw this.notApplicable(mode, "the plan was never approved; steer or approve it instead");
    } else if (parent.compilation_status !== "READY_TO_APPROVE") {
      throw this.notApplicable(mode, "only a compiled, ready plan can be steered");
    }
    const facts = await readBatchNodeFacts(tx, parent);
    const derived = deriveBatchNodes(parentFactsOf(facts, now), { mode, node_keys: nodeKeys });
    if ("refusal" in derived) {
      if (derived.refusal === "NOT_APPLICABLE") throw this.notApplicable(mode, derived.detail);
      throw new AiNativeError("STEER_SELECTION_INVALID", `The node selection is not valid: ${derived.detail}.`, 422);
    }
    const reuse = derived.nodes.filter((node) => node.disposition === "REUSE").flatMap((node): ReuseCheck[] => {
      const verification = verificationOf(node, facts.verifications);
      return verification && node.reuse_run_id ? [{ node_key: node.node_key, run_id: node.reuse_run_id, outcome: verification.outcome }] : [];
    });
    return finalizeBatchPlan({ experimentId, planRevisionId, spec, nodes: derived.nodes, missing: [], refusals: [], reuse,
      linkedRuns: await tx.linkedRunsOfExperiment(experimentId) });
  }

  /** Route 11 `POST experiments/{id}/steer` (DX-175): a new revision over the head (user: compiled by the copy path). */
  async steer(actor: ExperimentsActor, experimentId: string, request: AiNativePlanSteerRequest): Promise<{ plan: AiNativePlanRevision; replayed: boolean }> {
    const { idempotency_key: key, ...body } = request;
    return this.derivePlan(actor, experimentId, { operationId: "aiNativePlanSteerV1", key, body, expected: body.expected_head_plan_revision_id,
      mode: steerModeOf(body.steer.kind), nodeKeys: "node_keys" in body.steer ? body.steer.node_keys : null, origin: null });
  }

  /** Route 10 `POST experiments/{id}/remaining-plan` (DX-176): carried nodes keep their command keys; never-sent nodes run again. */
  async remainingPlan(actor: ExperimentsActor, experimentId: string, request: AiNativeRemainingPlanRequest): Promise<{ plan: AiNativePlanRevision; replayed: boolean }> {
    const { idempotency_key: key, ...body } = request;
    return this.derivePlan(actor, experimentId, { operationId: "aiNativeRemainingPlanV1", key, body, expected: body.expected_head_plan_revision_id,
      mode: "REMAINING", nodeKeys: body.node_keys ?? null, origin: null });
  }

  /** DX-185: `experiments.steer` / `experiments.review_remaining` — a DRAFT revision over the head the agent read (never compiled, approved or dispatched). */
  async deriveDraft(actor: ExperimentsActor, origin: ExperimentAgentOrigin, input: { experimentId: string; supersedes: string; mode: AiNativeBatchDeriveMode; nodeKeys: string[] | null })
    : Promise<{ plan: AiNativePlanRevision }> {
    const { plan } = await this.derivePlan(actor, input.experimentId, { operationId: input.mode === "REMAINING" ? "aiNativeRemainingPlanV1" : "aiNativePlanSteerV1",
      key: null, body: null, expected: input.supersedes, mode: input.mode, nodeKeys: input.nodeKeys, origin });
    return { plan };
  }

  private async derivePlan(actor: ExperimentsActor, experimentId: string, input: {
    operationId: AiNativeOperationId; key: string | null; body: Record<string, unknown> | null; expected: string | null;
    mode: AiNativeBatchDeriveMode; nodeKeys: string[] | null; origin: ExperimentAgentOrigin | null;
  }): Promise<{ plan: AiNativePlanRevision; replayed: boolean }> {
    if (!this.batchEnabled()) throw batchNotEnabled();
    const digest = input.key !== null ? requestDigest(input.operationId, experimentId, input.body) : null;
    const planRevisionId = newAiNativeId("pl");
    const stored = await this.writeHeadMove(actor, experimentId, async (tx, now) => {
      if (input.key !== null && digest !== null) {
        const prior = await this.priorReceipt(tx, actor, input.key, input.operationId, digest);
        if (prior) return { planRevisionId: String(prior.plan_revision_id), replayed: true, sessionId: null };
      }
      const experiment = await writableExperiment(tx, actor, experimentId);
      const head = await tx.headPlanRevision(experimentId);
      if ((head?.plan_revision_id ?? null) !== input.expected) throw new PlanHeadConflict(head?.plan_revision_id ?? null);
      if (!head || !isBatchSpec(head.spec)) throw this.notApplicable(input.mode, "the head plan is not a batch");
      const spec = AiNativeBatchSpecSchema.parse({ ...head.spec, derive_from: { plan_revision_id: head.plan_revision_id, mode: input.mode, node_keys: input.nodeKeys } });
      // The selection is checked on both routes (DB facts only); the agent's revision is stored as a DRAFT without nodes.
      const compiled = await this.deriveCompiled(tx, experimentId, planRevisionId, head, spec, input.mode, input.nodeKeys, now);
      const origin = input.origin;
      await this.insertBatchCompiled(tx, { experimentId, planRevisionId, workspaceId: actor.workspaceId, seq: head.seq + 1, parent: head.plan_revision_id, spec, compiled,
        author: origin ? { kind: "AGENT", userId: actor.actorUserId, taskId: origin.taskId, turnId: origin.turnId } : { kind: "USER", userId: actor.actorUserId },
        now, ...(origin ? { status: "DRAFT" as const } : {}) });
      if (input.key !== null && digest !== null) await this.storeReceipt(tx, actor, input.key, input.operationId, digest, { plan_revision_id: planRevisionId }, now);
      await this.audit(tx, actor, input.operationId, "PREPARE_EXPERIMENT", planRevisionId, "APPLIED", now, origin ? "AGENT_DRAFT_PLAN" : null);
      return { planRevisionId, replayed: false, sessionId: experiment.session_id };
    });
    if (!stored.replayed && stored.sessionId) await this.invalidate(actor, stored.sessionId, experimentSubject(experimentId)); // S10-B1 (BR-68)
    return { plan: await this.plan(actor, stored.planRevisionId), replayed: stored.replayed };
  }

  private notApplicable(mode: AiNativeBatchDeriveMode, detail: string): AiNativeError {
    return mode === "REMAINING"
      ? new AiNativeError("REMAINING_NOT_APPLICABLE", `No remaining plan applies: ${detail}.`, 409)
      : new AiNativeError("STEER_NOT_APPLICABLE", `This plan cannot be steered: ${detail}.`, 409);
  }

  /** DX-185: the uncompiled body of an agent batch DRAFT (budget from the declared shape; no node, no manifest). */
  private batchDraft(spec: AiNativeBatchSpec): CompiledBatch {
    const reused = new Set(spec.reuse.map((row) => row.node_key));
    return { compilation_status: "INCOMPLETE", nodes: [], missing: [], refusals: [], manifest: null, execution_manifest_digest: null,
      budget: batchBudget(batchNodeKeys(spec).map((key) => ({ disposition: reused.has(key.node_key) ? "REUSE" as const : "EXECUTE" as const }))) };
  }

  private async insertBatchCompiled(tx: AiNativeExperimentsTx, input: {
    experimentId: string; planRevisionId: string; workspaceId: string; seq: number; parent: string | null; spec: AiNativeBatchSpec; compiled: CompiledBatch;
    author: { kind: "USER"; userId: string } | { kind: "AGENT"; userId: string; taskId: string; turnId: string }; now: number;
    status?: "DRAFT"; runtime?: AiNativeExperimentRuntime;
  }): Promise<void> {
    const { compiled } = input;
    const status = input.status ?? compiled.compilation_status;
    const draft = status === "DRAFT";
    await tx.insertPlanRevision({
      plan_revision_id: input.planRevisionId, experiment_id: input.experimentId, workspace_id: input.workspaceId, seq: input.seq,
      parent_plan_revision_id: input.parent, author: input.author.kind, author_user_id: input.author.userId,
      task_id: input.author.kind === "AGENT" ? input.author.taskId : null, turn_id: input.author.kind === "AGENT" ? input.author.turnId : null,
      compilation_status: status, spec: input.spec, manifest: draft ? null : compiled.manifest, missing: draft ? [] : compiled.missing, refusals: draft ? [] : compiled.refusals,
      comparability: null, comparability_absence_reason: "BATCH_SEE_COMPARISONS",
      execution_manifest_digest: status === "READY_TO_APPROVE" ? compiled.execution_manifest_digest : null, budget: compiled.budget,
      runtime: input.runtime ?? this.runtime(), created_at_utc_ms: input.now,
    });
    if (draft) return;
    for (const node of compiled.nodes) {
      await tx.insertPlanNode({
        node_id: newAiNativeId("nod"), plan_revision_id: input.planRevisionId, workspace_id: input.workspaceId, node_key: node.node_key, operation: node.operation,
        profile_id: compiled.budget.profile_id, requested_spec: node.requested_spec as unknown as Record<string, unknown>, requested_spec_digest: node.requested_spec_digest,
        node_manifest_digest: node.node_manifest_digest, created_at_utc_ms: input.now, config_key: node.config_key, window_key: node.window_key,
        disposition: node.disposition, dispatch_order: node.dispatch_order, reuse_run_id: node.reuse_run_id, carried_from_node_id: node.carried_from_node_id,
        skip_reason: node.skip_reason, deliberate_rerun_of_run_id: node.deliberate_rerun_of_run_id,
      });
    }
  }

  /** DX-171: what approve must know before its transaction (null = replay, dedupe or a refusal the transaction gives with its own code). */
  private async approvePreflight(actor: ExperimentsActor, experimentId: string, planRevisionId: string, manifestDigest: string, key: string)
    : Promise<{ batch: boolean; planRevisionId: string; reuseItems: Array<{ node_key: string; run_id: string; requested_spec_digest: string; alpha_version_id: string }> } | null> {
    return this.store.withActor(actor, "read", async (tx) => {
      if (await tx.findCommandReceipt(actor.workspaceId, key)) return null;
      const experiment = await tx.getExperiment(experimentId);
      if (!experiment || experiment.workspace_id !== actor.workspaceId || experiment.owner_user_id !== actor.actorUserId) return null;
      const plan = await tx.getPlanRevision(planRevisionId);
      if (!plan || plan.experiment_id !== experimentId || plan.execution_manifest_digest !== manifestDigest || plan.compilation_status !== "READY_TO_APPROVE") return null;
      if (await tx.approvalOfPlanRevision(planRevisionId)) return null;
      const head = await tx.headPlanRevision(experimentId);
      if (!head || head.plan_revision_id !== planRevisionId) return null;
      if (!isBatchSpec(plan.spec)) return { batch: false, planRevisionId, reuseItems: [] };
      const spec = plan.spec;
      const nodes = await tx.planNodes([planRevisionId]);
      return { batch: true, planRevisionId, reuseItems: nodes.filter((row) => row.disposition === "REUSE" && row.reuse_run_id !== null).map((row) => ({
        node_key: row.node_key, run_id: row.reuse_run_id as string, requested_spec_digest: row.requested_spec_digest, alpha_version_id: alphaVersionOfNode(spec, row),
      })) };
    });
  }

  /** DX-168: the setup facts per distinct source (the compile service's batch read, else one S5 read per source). */
  private async batchFactsOf(user: PortalUser, actor: ExperimentsActor, spec: AiNativeBatchSpec): Promise<Map<string, CompileFacts>> {
    if (this.compiler.batchFacts) return this.compiler.batchFacts(user, actor, spec);
    const out = new Map<string, CompileFacts>();
    const window = spec.window_sets[0]!;
    for (const config of spec.configs) {
      const key = sourceKey(config.source);
      if (!out.has(key)) out.set(key, await this.compiler.facts(user, actor, nodeProbeSpec(spec, config.config_key, window.window_key)));
    }
    return out;
  }

  /** DX-170: the reuse checks (user route); no checker bound → NOT_READABLE (FIXTURE → NOT_VERIFIED_FIXTURE), never a pass. */
  private async verifyReuseOf(user: PortalUser, actor: ExperimentsActor, items: Array<{ node_key: string; run_id: string; requested_spec_digest: string; alpha_version_id: string }>)
    : Promise<ReuseVerificationResult[]> {
    if (items.length === 0) return [];
    if (this.compiler.verifyReuse) return this.compiler.verifyReuse(user, actor, items);
    const outcome = this.runtime() === "FIXTURE" ? "NOT_VERIFIED_FIXTURE" as const : "NOT_READABLE" as const;
    return items.map((item) => ({ ...item, outcome, native: { requested_spec_digest: null, alpha_version_id: null, status: null, readiness: null } }));
  }

  private reuseRow(actor: ExperimentsActor, experimentId: string, planRevisionId: string, check: ReuseVerificationResult, on: "COMPILE" | "APPROVE", now: number): ReuseVerificationRow {
    return {
      verification_id: newAiNativeId("ruv"), workspace_id: actor.workspaceId, experiment_id: experimentId, plan_revision_id: planRevisionId, node_key: check.node_key,
      run_id: check.run_id, expected_requested_spec_digest: check.requested_spec_digest, expected_alpha_version_id: check.alpha_version_id.slice(0, 191),
      outcome: check.outcome, basis: "REQUESTED_SPEC_DIGEST", native: check.native, checked_on: on, actor_user_id: actor.actorUserId, checked_at_utc_ms: now,
    };
  }

  /**
   * DX-172: the pacing verdict inside the request, bounded by
   * `AI_NATIVE_PACING_READ_TIMEOUT_MS`; a timeout or a throw is DEFER
   * `PACING_STATUS_NOT_READABLE` (unreadable counts as active). The signal
   * aborts in `finally`, so the binding never uses `user` after this call.
   */
  private async pacingVerdict(user: PortalUser, actor: ExperimentsActor): Promise<AiNativePacingVerdict> {
    const controller = new AbortController();
    const fallback = (): AiNativePacingVerdict => ({ decision: "DEFER", reason_code: "PACING_STATUS_NOT_READABLE", active: [], limit: this.config.AI_NATIVE_BATCH_MAX_ACTIVE ?? 1,
      observed_command_ids: [], observed_at_utc_ms: this.clock.now() });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<AiNativePacingVerdict>((resolve) => {
      timer = setTimeout(() => resolve(fallback()), this.config.AI_NATIVE_PACING_READ_TIMEOUT_MS ?? 5_000);
    });
    try {
      return await Promise.race([this.pacing.verdict(user, actor, controller.signal).catch(fallback), deadline]);
    } finally {
      if (timer) clearTimeout(timer);
      controller.abort();
    }
  }

  // ------------------------------------------------------------- helpers

  private async createResultOf(actor: ExperimentsActor, experimentId: string, planRevisionId: string | null, replayed: boolean): Promise<AiNativeExperimentCreateResult> {
    const read = await this.store.withActor(actor, "read", async (tx) => {
      const experiment = await readableExperiment(tx, actor.workspaceId, experimentId);
      const head = await tx.headPlanRevision(experimentId);
      const plan = planRevisionId ? await tx.getPlanRevision(planRevisionId) : null;
      return { experiment, head, plan: plan ? await this.planFacts(tx, plan) : null };
    });
    return {
      schema_version: "ai_native.experiment_create.v1",
      experiment: toExperiment(read.experiment, read.head, actor.actorUserId),
      plan_revision: read.plan ? toPlanRevision(read.plan.plan, read.plan.nodes, read.plan.derived, actor.actorUserId, read.plan.verifications) : null,
      replayed,
    };
  }

  private async insertCompiled(tx: AiNativeExperimentsTx, input: {
    experimentId: string; planRevisionId: string; workspaceId: string; seq: number; parent: string | null; spec: AiNativeProbeSpec; compiled: CompiledPlan;
    author: { kind: "USER"; userId: string } | { kind: "AGENT"; userId: string; taskId: string; turnId: string }; now: number;
    status?: "DRAFT"; runtime?: AiNativeExperimentRuntime;
  }): Promise<void> {
    const { compiled } = input;
    const status = input.status ?? compiled.compilation_status;
    await tx.insertPlanRevision({
      plan_revision_id: input.planRevisionId, experiment_id: input.experimentId, workspace_id: input.workspaceId, seq: input.seq,
      parent_plan_revision_id: input.parent, author: input.author.kind, author_user_id: input.author.userId,
      task_id: input.author.kind === "AGENT" ? input.author.taskId : null, turn_id: input.author.kind === "AGENT" ? input.author.turnId : null,
      compilation_status: status, spec: input.spec, manifest: status === "DRAFT" ? null : compiled.manifest, missing: compiled.missing, refusals: compiled.refusals,
      comparability: compiled.comparability, comparability_absence_reason: compiled.comparability_absence_reason,
      execution_manifest_digest: status === "READY_TO_APPROVE" ? compiled.execution_manifest_digest : null, budget: compiled.budget,
      runtime: input.runtime ?? this.runtime(), created_at_utc_ms: input.now,
    });
    if (status !== "DRAFT" && compiled.requested_spec && compiled.requested_spec_digest && compiled.node_manifest_digest) {
      await tx.insertPlanNode({
        node_id: newAiNativeId("nod"), plan_revision_id: input.planRevisionId, workspace_id: input.workspaceId, node_key: "probe", operation: "NEW_QUANTBT_RUN",
        profile_id: compiled.budget.profile_id, requested_spec: compiled.requested_spec as unknown as Record<string, unknown>,
        requested_spec_digest: compiled.requested_spec_digest, node_manifest_digest: compiled.node_manifest_digest, created_at_utc_ms: input.now,
        // S6-B1 (migration 152): an S5 probe node reads as EXECUTE, order 1, no batch keys.
        config_key: null, window_key: null, disposition: "EXECUTE", dispatch_order: 1, reuse_run_id: null, carried_from_node_id: null, skip_reason: null,
        deliberate_rerun_of_run_id: null,
      });
    }
  }

  private async ownSession(tx: AiNativeExperimentsTx, actor: ExperimentsActor, sessionId: string): Promise<void> {
    const session = await tx.sessionFacts(sessionId);
    if (!session || session.owner_user_id !== actor.actorUserId || session.workspace_id !== actor.workspaceId) throw experimentNotReadable();
  }

  private async priorReceipt(tx: AiNativeExperimentsTx, actor: ExperimentsActor, key: string, operationId: string, digest: string): Promise<Record<string, unknown> | null> {
    const prior = await tx.findCommandReceipt(actor.workspaceId, key);
    if (!prior) return null;
    if (prior.operation_id !== operationId || prior.request_digest !== digest) {
      throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different request.", 409);
    }
    return prior.response;
  }

  private async storeReceipt(tx: AiNativeExperimentsTx, actor: ExperimentsActor, key: string, operationId: string, digest: string, response: Record<string, unknown>, now: number) {
    await tx.insertCommandReceipt({ workspace_id: actor.workspaceId, idempotency_key: key, operation_id: operationId, actor_user_id: actor.actorUserId,
      request_digest: digest, response, created_at_utc_ms: now });
  }

  private async audit(tx: AiNativeExperimentsTx, actor: ExperimentsActor, operationId: string, effectClass: string, target: string,
    outcome: "APPLIED" | "REPLAYED", at: number, reasonCode: string | null = null) {
    await tx.insertAudit({ audit_id: newAiNativeId("aud"), workspace_id: actor.workspaceId, actor_user_id: actor.actorUserId, operation_id: operationId,
      effect_class: effectClass, target_ref: target.slice(0, 200), outcome, reason_code: reasonCode, created_at: at });
  }

  private write<T>(actor: ExperimentsActor, work: (tx: AiNativeExperimentsTx, now: number) => Promise<T>): Promise<T> {
    return this.store.withActor(actor, "write", (tx) => work(tx, this.clock.now()));
  }

  /**
   * A unit that moves a plan head or approves under the experiment lock; a
   * concurrent insert that won a unique key is answered by `onConflict`
   * (natural dedupe) or as `PLAN_HEAD_CONFLICT` with the head as it is now.
   */
  private async writeHeadMove<T>(actor: ExperimentsActor, experimentId: string | null, work: (tx: AiNativeExperimentsTx, now: number) => Promise<T>,
    onConflict?: (tx: AiNativeExperimentsTx) => Promise<T | null>): Promise<T> {
    try {
      return await this.write(actor, async (tx, now) => {
        if (experimentId) await tx.lockExperiment(experimentId);
        return work(tx, now);
      });
    } catch (error) {
      if (!(error instanceof AiNativeExperimentsConcurrentWrite)) throw error;
      if (onConflict) {
        const answer = await this.store.withActor(actor, "read", onConflict);
        if (answer !== null) return answer;
      }
      const head = experimentId ? await this.store.withActor(actor, "read", (tx) => tx.headPlanRevision(experimentId)).catch(() => null) : null;
      throw new PlanHeadConflict(head?.plan_revision_id ?? null);
    }
  }

  /** B1-F1: settle the experiment's expired, never-sent commands on a read (best effort; nothing when none is eligible). */
  private async settleExpiredOfExperiment(actor: ExperimentsActor, experimentId: string): Promise<void> {
    const ids = await this.store.withActor(actor, "read", async (tx) => {
      const experiment = await tx.getExperiment(experimentId);
      if (!experiment || experiment.workspace_id !== actor.workspaceId) return [];
      const approvals = await tx.approvalsOfExperiment(experimentId, PAGE.headers);
      return (await tx.commandsOfApprovals(approvals.map((row) => row.approval_id))).map((row) => row.command_id);
    }).catch(() => [] as string[]);
    const settled = await settleExpiredOnTouch(this.store, actor, ids, () => this.clock.now());
    // S11-B5 (F8-10, BR-63): a stranded intent past its preflight window is stored OUTCOME_UNKNOWN `STRANDED_REPLAY_WINDOW_CLOSED` (bounded, idempotent).
    const swept = await sweepStrandedOnTouch(this.store, actor, ids, () => this.clock.now(), this.strandedTtlMs());
    if (settled.length > 0 || swept.length > 0) await this.invalidateExperiment(actor, experimentId);
  }

  /** S11-B5 (F8-10): the preflight TTL the stranded sweep waits after the last send (`RESEARCH_PREFLIGHT_TTL_SECONDS`). */
  strandedTtlMs(): number {
    return (this.config.RESEARCH_PREFLIGHT_TTL_SECONDS ?? STRANDED_DEFAULT_TTL_MS / 1000) * 1000;
  }

  private async invalidateExperiment(actor: ExperimentsActor, experimentId: string): Promise<void> {
    const sessionId = await this.store.withActor(actor, "read", async (tx) => (await tx.getExperiment(experimentId))?.session_id ?? null).catch(() => null);
    if (sessionId) await this.invalidate(actor, sessionId, experimentSubject(experimentId)); // S10-B1 (BR-68)
  }

  /**
   * DX-145: one `snapshot.invalidated` (`EXPERIMENT_CHANGED`) on the actor's
   * own session after a committed write. Best effort: the write already
   * committed, so a failure here never fails it. Returns the snapshot revision.
   */
  async invalidate(actor: ExperimentsActor, sessionId: string,
    /* S10-B1 (BR-68, DX-293): the entity the write touched; absent → the S9 payload byte for byte. */ subject: AiNativeInvalidationSubject | null = null): Promise<number | null> {
    if (!this.sessions) return null;
    try {
      const outcome = await this.sessions.withActor({ actorUserId: actor.actorUserId, workspaceId: actor.workspaceId }, "write", async (tx) => {
        const session = await tx.lockSession(sessionId);
        if (!session || session.owner_user_id !== actor.actorUserId || session.workspace_id !== actor.workspaceId) return null;
        const revision = session.snapshot_revision + 1;
        const appended = await tx.appendEvents(sessionId, [{
          task_id: null, turn_id: null, attempt_id: null, type: "snapshot.invalidated",
          payload: { snapshot_revision: revision, reason_code: "EXPERIMENT_CHANGED", ...(subject ? { subject } : {}) },
        }], this.clock.now());
        return { revision, events: appended.map(toPublicEvent) };
      });
      if (!outcome) return null;
      this.fanout?.publish(sessionId, outcome.events);
      return outcome.revision;
    } catch {
      return null;
    }
  }
}
