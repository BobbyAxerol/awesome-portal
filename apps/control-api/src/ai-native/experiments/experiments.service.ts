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
import type { AiNativeStore } from "../session.store";
import { AiNativeExperimentCompileService } from "./compile.service";
import { compileProbePlan, PROBE_PLAN_BUDGET, type CompiledPlan, type CompileFacts } from "./compiler";
import {
  AI_NATIVE_APPROVAL_RECEIPT_LABEL,
  AI_NATIVE_EXPERIMENT_LIMITS,
  AiNativeApprovalReceiptSchema,
  AiNativeProbeSpecSchema,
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
import { DispatchDependencyRequired, PlanHeadConflict, ProbePinsInvalid } from "./experiments.errors";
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
import { settleExpiredOnTouch, settleExpiredUnsent } from "./experiments.expiry";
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
} from "./experiments.store";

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
  | "AI_NATIVE_APPROVAL_TTL_MS" | "AI_NATIVE_PROBE_ALLOWANCE" | "AI_NATIVE_DISPATCH_TIMEOUT_MS" | "AI_NATIVE_DISPATCH_LEASE_MS">;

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

@Injectable()
export class AiNativeExperimentsService {
  private readonly dispatcher: AiNativeDispatcher;

  constructor(
    @Inject(AI_NATIVE_EXPERIMENTS_STORE) private readonly store: AiNativeExperimentsStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: ExperimentsConfig,
    @Inject(AiNativeExperimentCompileService) private readonly compiler: Pick<AiNativeExperimentCompileService, "facts">,
    @Optional() @Inject(AI_NATIVE_STORE) private readonly sessions: AiNativeStore | null = null,
    @Optional() @Inject(AiNativeEventsFanout) private readonly fanout: AiNativeEventsFanout | null = null,
    @Optional() @Inject(AI_NATIVE_DISPATCHER) dispatcher: AiNativeDispatcher | null = null,
  ) {
    this.dispatcher = dispatcher ?? new NotStartedDispatcher();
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
      return { experiment, revisions, approvals, commands, states, nodes, used, reconciles };
    });
    const head = read.revisions[0] ?? null;
    const commandStateOfRevision = (revision: PlanRevisionRow) => {
      const node = read.nodes.find((row) => row.plan_revision_id === revision.plan_revision_id);
      const command = node ? read.commands.find((row) => row.node_id === node.node_id) : undefined;
      return command ? latestStateOf(command.command_id, read.states)?.state ?? null : null;
    };
    const experiment = toExperiment(read.experiment, head, actor.actorUserId);
    const plan_revisions = read.revisions.map((row) => toPlanHeader(row, planDerived(row, head?.seq ?? row.seq, commandStateOfRevision(row))));
    const approvals = read.approvals.map((row) => toApproval(row, now));
    const commands = read.commands.map((command) => toCommandSummary({ command, states: read.states, reconciles: read.reconciles, nowUtcMs: now }));
    const probe_allowance = { used: read.used, limit: this.probeAllowanceLimit() };
    return {
      schema_version: "ai_native.experiment_detail.v1",
      experiment,
      plan_revisions,
      approvals,
      commands,
      probe_allowance,
      as_of_utc_ms: now,
      etag: etagOf("experiment-detail", { experiment: experiment.etag, plan_revisions, approvals: approvals.map((row) => [row.approval_id, row.effective]),
        commands: commands.map((row) => [row.command_id, row.seq, row.state, row.link_verified]), probe_allowance, actor: actor.actorUserId }),
    };
  }

  async plan(actor: ExperimentsActor, planRevisionId: string): Promise<AiNativePlanRevision> {
    const read = await this.store.withActor(actor, "read", async (tx) => {
      const plan = await tx.getPlanRevision(planRevisionId);
      if (!plan || plan.workspace_id !== actor.workspaceId) throw planNotReadable();
      return this.planFacts(tx, plan);
    });
    return toPlanRevision(read.plan, read.nodes, read.derived, actor.actorUserId);
  }

  /** The nodes, head seq and derived state of one plan revision (inside a unit of work). */
  private async planFacts(tx: AiNativeExperimentsTx, plan: PlanRevisionRow) {
    const head = await tx.headPlanRevision(plan.experiment_id);
    const nodes = await tx.planNodes([plan.plan_revision_id]);
    const command = nodes[0] ? await tx.commandOfNode(nodes[0].node_id) : null;
    const states = command ? await tx.commandStates([command.command_id]) : [];
    const state = command ? latestStateOf(command.command_id, states)?.state ?? null : null;
    return { plan, nodes, derived: planDerived(plan, head?.seq ?? plan.seq, state) };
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
    if (!stored.replayed && stored.sessionId) await this.invalidate(actor, stored.sessionId);
    return { result: await this.createResultOf(actor, stored.experimentId, stored.planRevisionId, stored.replayed), replayed: stored.replayed };
  }

  /** Route 4 `POST experiments/{id}/plans` (DX-142, DX-143): compile a new revision over the expected head. */
  async compile(user: PortalUser, actor: ExperimentsActor, experimentId: string, request: AiNativePlanCompileRequest): Promise<{ plan: AiNativePlanRevision; replayed: boolean }> {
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

    const spec = normalizeProbeSpec(body.spec);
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
    if (!stored.replayed && stored.sessionId) await this.invalidate(actor, stored.sessionId);
    return { plan: await this.plan(actor, stored.planRevisionId), replayed: stored.replayed };
  }

  /**
   * `experiments.prepare` (DX-153): a DRAFT revision written by the agent with
   * scope-only facts; never compiled, approved or dispatched (BR-64). A new
   * experiment when `experimentId` is null; otherwise a revision over the head
   * (`supersedes` must name it).
   */
  async prepareDraft(actor: ExperimentsActor, origin: ExperimentAgentOrigin, input: {
    experimentId: string | null; question: string; hypothesis: string | null; spec: AiNativeProbeSpec; supersedes: string | null;
  }): Promise<{ experiment: AiNativeExperiment; plan: AiNativePlanRevision; created: boolean }> {
    const runtime = this.runtime();
    const draft: CompiledPlan = {
      compilation_status: "INCOMPLETE", requested_spec: null, requested_spec_digest: null, node_manifest_digest: null, missing: [], refusals: [],
      comparability: null, comparability_absence_reason: input.spec.baseline_run_id === null ? "SINGLE_NODE_NO_COMPARATOR" : null,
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
      await this.insertCompiled(tx, { experimentId, planRevisionId, workspaceId: actor.workspaceId, seq, parent, spec: input.spec, compiled: draft,
        author: { kind: "AGENT", userId: actor.actorUserId, taskId: origin.taskId, turnId: origin.turnId }, now, status: "DRAFT", runtime });
      await this.audit(tx, actor, "aiNativeExperimentPrepareV1", "PREPARE_EXPERIMENT", planRevisionId, "APPLIED", now, "AGENT_DRAFT_PLAN");
      return { experimentId, sessionId, created: input.experimentId === null };
    });
    if (stored.sessionId) await this.invalidate(actor, stored.sessionId);
    const read = await this.store.withActor(actor, "read", async (tx) => {
      const experiment = await readableExperiment(tx, actor.workspaceId, stored.experimentId);
      const plan = await tx.getPlanRevision(planRevisionId);
      if (!plan) throw AiNativeError.unavailable("The plan revision could not be read back; nothing else was changed.");
      return { experiment, ...(await this.planFacts(tx, plan)) };
    });
    return { experiment: toExperiment(read.experiment, read.plan, actor.actorUserId), plan: toPlanRevision(read.plan, read.nodes, read.derived, actor.actorUserId), created: stored.created };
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
    const outcome = await this.writeHeadMove(actor, experimentId, async (tx, now) => {
      const prior = await this.priorReceipt(tx, actor, key, operationId, digest);
      if (prior) return { approvalId: String(prior.approval_id), commandId: String(prior.command_id), replayed: true, sessionId: null as string | null };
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
        return { approvalId: existing.approval_id, commandId: command.command_id, replayed: true, sessionId: null };
      }
      const head = await tx.headPlanRevision(experimentId);
      if (!head || head.plan_revision_id !== plan.plan_revision_id) {
        throw new AiNativeError("PLAN_SUPERSEDED", "A newer plan revision exists; review and approve the current one.", 409);
      }
      if (plan.compilation_status !== "READY_TO_APPROVE") throw new AiNativeError("PLAN_NOT_READY", "The plan is not ready to approve; resolve what is missing first.", 409);
      const nodes = await tx.planNodes([plan.plan_revision_id]);
      const nodeIds = nodes.map((row) => row.node_id).sort();
      if (nodeIds.length !== body.node_ids.length || [...body.node_ids].sort().some((id, index) => id !== nodeIds[index])) {
        throw new AiNativeError("APPROVAL_NODE_MISMATCH", "The approved nodes are not the plan's nodes; review the plan again.", 409);
      }
      if (experiment.session_id) {
        // B1-F1: expired, never-sent commands of this session are settled (and refunded) before the allowance is counted.
        await settleExpiredUnsent(tx, (await tx.commandsOfSession(actor.workspaceId, experiment.session_id)).map((row) => row.command_id), actor.actorUserId, now);
        const used = await tx.sessionProbeUsage(actor.workspaceId, experiment.session_id);
        if (used >= this.probeAllowanceLimit()) {
          throw new AiNativeError("PROBE_ALLOWANCE_EXHAUSTED", `The session probe allowance is used (${used} of ${this.probeAllowanceLimit()}); nothing was approved.`, 409);
        }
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
      const node = nodes[0] as PlanNodeRow;
      const commandId = newAiNativeId("cmd");
      const command: CommandRow = {
        command_id: commandId, workspace_id: actor.workspaceId, approval_id: approval.approval_id, node_id: node.node_id, client_intent_id: `ainl.${commandId}`,
        requested_spec_digest: node.requested_spec_digest, runtime: plan.runtime, lease_owner: leaseOwner,
        lease_expires_at_utc_ms: now + this.config.AI_NATIVE_DISPATCH_LEASE_MS, fencing_token: 1, created_at_utc_ms: now,
      };
      await tx.insertCommand(command);
      await tx.insertCommandState({ command_id: commandId, workspace_id: actor.workspaceId, seq: 1, state: "READY", reason_code: null, run_id: null,
        link_verified: false, retry_after_seconds: null, fencing_token: 1, attempt_id: null, actor_user_id: actor.actorUserId, at_utc_ms: now });
      await this.storeReceipt(tx, actor, key, operationId, digest, { approval_id: approval.approval_id, command_id: commandId }, now);
      await this.audit(tx, actor, operationId, "APPROVE_DISPATCH", approval.approval_id, "APPLIED", now);
      return { approvalId: approval.approval_id, commandId, replayed: false, sessionId: experiment.session_id };
    }, async (tx) => {
      // A concurrent approve of the same revision won UNIQUE(plan_revision_id): answer with it (natural dedupe).
      const existing = await tx.approvalOfPlanRevision(body.plan_revision_id);
      const command = existing ? (await tx.commandsOfApprovals([existing.approval_id]))[0] : undefined;
      return existing && command && existing.experiment_id === experimentId
        ? { approvalId: existing.approval_id, commandId: command.command_id, replayed: true, sessionId: null }
        : null;
    });

    if (outcome.replayed) {
      // B1-F1: approving again after expiry settles a never-sent command (refund) instead of leaving it READY forever.
      if ((await settleExpiredOnTouch(this.store, actor, [outcome.commandId], () => this.clock.now())).length > 0) await this.invalidateExperiment(actor, experimentId);
      return { receipt: await this.approvalReceipt(actor, outcome.approvalId, outcome.commandId, { outcome: "SKIPPED_REPLAY", reason_code: null }, true), replayed: true };
    }
    const snapshotRevision = outcome.sessionId ? await this.invalidate(actor, outcome.sessionId) : null;
    const dispatch = await this.dispatchNow(user, actor, outcome.commandId, requestId);
    const receipt = await this.approvalReceipt(actor, outcome.approvalId, outcome.commandId, dispatch, false);
    return { receipt: { ...receipt, ...(snapshotRevision !== null ? { snapshot_revision: snapshotRevision } : {}) }, replayed: false };
  }

  /**
   * Q-02: await the dispatcher inside the request, bounded by the timeout.
   * The signal aborts at the deadline and in `finally`, so the dispatcher
   * never uses `user` after this request; a late settlement is ignored here.
   */
  private async dispatchNow(user: PortalUser, actor: ExperimentsActor, commandId: string, requestId: string)
    : Promise<{ outcome: AiNativeDispatchRequestOutcome; reason_code: string | null }> {
    const controller = new AbortController();
    const timeoutMs = this.config.AI_NATIVE_DISPATCH_TIMEOUT_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<"TIMED_OUT">((resolve) => {
      timer = setTimeout(() => resolve("TIMED_OUT"), timeoutMs);
    });
    try {
      const started = this.dispatcher.start(commandId, user, requestId, {
        actor, fencingToken: 1, deadlineUtcMs: this.clock.now() + timeoutMs, signal: controller.signal,
      });
      started.catch(() => undefined);
      const settled = await Promise.race([started.then((value) => value, () => ({ outcome: "SETTLED" as const, reason_code: "DISPATCHER_FAILED" })), deadline]);
      if (settled === "TIMED_OUT") return { outcome: "TIMED_OUT", reason_code: "DISPATCH_TIMEOUT" };
      return settled;
    } finally {
      if (timer) clearTimeout(timer);
      controller.abort();
    }
  }

  private async approvalReceipt(actor: ExperimentsActor, approvalId: string, commandId: string,
    dispatch: { outcome: AiNativeDispatchRequestOutcome; reason_code: string | null }, replayed: boolean): Promise<AiNativeApprovalReceipt> {
    const now = this.clock.now();
    const read = await this.store.withActor(actor, "read", async (tx) => {
      const approval = await tx.getApproval(approvalId);
      const command = await tx.getCommand(commandId);
      if (!approval || !command || approval.workspace_id !== actor.workspaceId) throw experimentNotReadable();
      return { approval, command, states: await tx.commandStates([commandId]),
        reconciles: await tx.reconcilesOfCommand(commandId, AI_NATIVE_EXPERIMENT_LIMITS.reconcilesMax) };
    });
    return AiNativeApprovalReceiptSchema.parse({
      schema_version: "ai_native.approval_receipt.v1",
      label: AI_NATIVE_APPROVAL_RECEIPT_LABEL,
      approval: toApproval(read.approval, now),
      command: toCommandSummary({ command: read.command, states: read.states, reconciles: read.reconciles, nowUtcMs: now, dispatchTimedOut: dispatch.outcome === "TIMED_OUT" }),
      run: null,
      dispatch,
      replayed,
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
      return {
        experiment: toExperiment(experiment, facts ? await tx.headPlanRevision(experimentId) : null, actor.actorUserId),
        plan: facts ? toPlanRevision(facts.plan, facts.nodes, facts.derived, actor.actorUserId) : null,
        approval: approval ? toApproval(approval, now) : null,
        command: command ? toCommandSummary({ command, states, reconciles, nowUtcMs: now }) : null,
        probe_allowance: { used, limit: this.probeAllowanceLimit() },
        read_at_utc_ms: now,
      };
    });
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
      plan_revision: read.plan ? toPlanRevision(read.plan.plan, read.plan.nodes, read.plan.derived, actor.actorUserId) : null,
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
    if ((await settleExpiredOnTouch(this.store, actor, ids, () => this.clock.now())).length > 0) await this.invalidateExperiment(actor, experimentId);
  }

  private async invalidateExperiment(actor: ExperimentsActor, experimentId: string): Promise<void> {
    const sessionId = await this.store.withActor(actor, "read", async (tx) => (await tx.getExperiment(experimentId))?.session_id ?? null).catch(() => null);
    if (sessionId) await this.invalidate(actor, sessionId);
  }

  /**
   * DX-145: one `snapshot.invalidated` (`EXPERIMENT_CHANGED`) on the actor's
   * own session after a committed write. Best effort: the write already
   * committed, so a failure here never fails it. Returns the snapshot revision.
   */
  async invalidate(actor: ExperimentsActor, sessionId: string): Promise<number | null> {
    if (!this.sessions) return null;
    try {
      const outcome = await this.sessions.withActor({ actorUserId: actor.actorUserId, workspaceId: actor.workspaceId }, "write", async (tx) => {
        const session = await tx.lockSession(sessionId);
        if (!session || session.owner_user_id !== actor.actorUserId || session.workspace_id !== actor.workspaceId) return null;
        const revision = session.snapshot_revision + 1;
        const appended = await tx.appendEvents(sessionId, [{
          task_id: null, turn_id: null, attempt_id: null, type: "snapshot.invalidated",
          payload: { snapshot_revision: revision, reason_code: "EXPERIMENT_CHANGED" },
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
