/**
 * S7-B1 · the readout read (S7-3, DX-200, DX-184 selection reused, Q-18).
 *
 * One REPEATABLE READ unit over the session, experiments, profile and memory
 * tables: the session must be the actor's (neutral 404 otherwise), the
 * selection follows DX-184 (an explicit experiment of this session, else an
 * explicit readable run, else the latest experiment, else the first pinned
 * run, else none; an unreadable explicit selection falls back without
 * disclosure and says `SELECTION_NOT_READABLE`), the node views and counts
 * come from `batch.read` / `batch.logic` verbatim (one count model), and the
 * sections are built by the pure `readout.logic`.
 *
 * What it never does: call upstream (no Hub, no QuantBT read: C06 cells stay
 * a browser read, DX-82), write a row, hold a Portal user, or store the
 * readout (it is derived on every read).
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AiNativeClock } from "../clock";
import { ownedSession } from "../commands";
import { approvalWithRevocation, batchViewOf, readBatchNodeFacts } from "../experiments/batch.read";
import { batchRevisionExtras, isBatchSpec } from "../experiments/batch.logic";
import type { ExperimentRow, PlanRevisionRow } from "../experiments/experiments.store";
import { toCommandSummary } from "../experiments/experiments.logic";
import { readoutNotEnabled } from "../profile/profile.service";
import { laneOfPins } from "../projection";
import type { AiNativeReadLane } from "../session.contract";
import type { TurnStatus } from "../session.store";
import type { AiNativeReadout, AiNativeReadoutScope } from "./memory.contract";
import { memoryEtag, parseToolCard, recentSessionEvents } from "./memory.read";
import { AI_NATIVE_MEMORY_READ_LIMITS, AI_NATIVE_MEMORY_STORE, type AiNativeMemoryStore, type AiNativeMemoryUnit } from "./memory.store";
import {
  buildReadout,
  evidenceFactsOfAttempts,
  evidenceFactsOfEvents,
  factsOfLane,
  nodeRun,
  type ReadoutHead,
  REVIEW_EVIDENCE_LANE,
  reviewScopeKey,
  scopeReview,
} from "./readout.logic";
// S12-P2B (BR-89, BR-81): live run status (Run Library `ids`) and evidence availability (Hub), scope-only, after the unit.
import { type NativeRunFacts, type RunRefusalFacts, withNativeRunFacts } from "./readout.logic";
import { raceDeadline, settledCall } from "../experiments/dispatch/dispatcher.service";
import { AI_NATIVE_RUN_ADMISSION, type AiNativeRunAdmission } from "../experiments/dispatch/run-admission.port";

/**
 * A3-C (A3 §8.2): the lanes the run authority's evidence availability read publishes. `evidenceAvailability` is the scope-only
 * Hub read, which is historical; on any other lane it is not made and the stored-fact EVIDENCE row stays as it was.
 */
export const READOUT_AUTHORITY_EVIDENCE_LANES: readonly AiNativeReadLane[] = Object.freeze(["HISTORICAL"]);

export interface AiNativeReadoutQuery {
  experimentId?: string;
  nodeId?: string;
  runId?: string;
}

/** The readout's selected scope and the head it reads (null without an experiment). */
interface ReadoutSelection {
  experiment: ExperimentRow | null;
  head: PlanRevisionRow | null;
  scope: AiNativeReadoutScope;
  source: AiNativeReadout["selection_source"];
  absence: "SELECTION_NOT_READABLE" | null;
  /** A3-C (A3 §8.2): the session's lane binding (`laneOfPins`), stated on the scope once it has a run. */
  lane: AiNativeReadLane | null;
}

@Injectable()
export class AiNativeReadoutService {
  constructor(
    @Inject(AI_NATIVE_MEMORY_STORE) private readonly store: AiNativeMemoryStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Optional() @Inject(CONTROL_API_CONFIG)
    private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_READOUT" | "AI_NATIVE_REVIEW_MAX_ATTEMPTS_PER_SCOPE">
      & Partial<Pick<ControlApiConfig, "AI_NATIVE_REVIEW_EVIDENCE_TIMEOUT_MS">> | null = null,
    /* S12-P2B (BR-89, BR-81): the run authority port; absent → the stored-fact readout (EXECUTION stays NATIVE_STATUS_NOT_READ). */
    @Optional() @Inject(AI_NATIVE_RUN_ADMISSION) private readonly admission: Pick<AiNativeRunAdmission, "runtime" | "evidenceAvailability" | "runStatuses"> | null = null,
  ) {}

  enabled(): boolean {
    return this.config?.FEATURE_AI_NATIVE === "true" && this.config.FEATURE_AI_NATIVE_READOUT === "true";
  }

  attemptLimit(): number {
    return this.config?.AI_NATIVE_REVIEW_MAX_ATTEMPTS_PER_SCOPE ?? 3;
  }

  /** S7-3: the readout of one session scope with its ETag (over every fact but `as_of_utc_ms`). */
  async read(actor: { actorUserId: string }, workspaceId: string, sessionId: string, query: AiNativeReadoutQuery = {}): Promise<{ body: AiNativeReadout; etag: string }> {
    if (!this.enabled()) throw readoutNotEnabled();
    const now = this.clock.now();
    const stored = await this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "read", (unit) => this.readIn(unit, actor.actorUserId, workspaceId, sessionId, query, now));
    // S12-P2B (BR-89, BR-81): outside the unit (no transaction across an upstream read), the live facts of the scope's runs.
    const facts = await this.nativeFacts(actor.actorUserId, workspaceId, stored);
    if (!facts) return { body: stored, etag: stored.etag };
    const refined = withNativeRunFacts(stored, facts);
    const { as_of_utc_ms: _asOf, etag: _etag, ...stable } = refined;
    const body = { ...refined, etag: memoryEtag("readout", [actor.actorUserId, stable]) };
    return { body, etag: body.etag };
  }

  /**
   * S12-P2B (BR-89, BR-81): one scope-only Run Library `ids` poll for the scope's runs and one Hub availability read per
   * run (at most 9), raced against `AI_NATIVE_REVIEW_EVIDENCE_TIMEOUT_MS`. Null when no port is bound, the readout has
   * no run, or its runtime is not this deployment's; a refused, failed or late read leaves that run unread.
   */
  private async nativeFacts(actorUserId: string, workspaceId: string, readout: AiNativeReadout): Promise<NativeRunFacts | null> {
    const admission = this.admission;
    if (!admission || readout.scope.run_ids.length === 0) return null;
    if (readout.source_kind !== null && readout.source_kind !== admission.runtime) return null;
    const scope = { workspaceId, actorUserId };
    const runIds = [...readout.scope.run_ids];
    const timeoutMs = this.config?.AI_NATIVE_REVIEW_EVIDENCE_TIMEOUT_MS ?? 5_000;
    const controller = new AbortController();
    try {
      const [statusRead, ...evidenceReads] = await Promise.all([
        admission.runStatuses ? raceDeadline(settledCall(() => admission.runStatuses!(scope, runIds)), timeoutMs, controller.signal) : Promise.resolve({ done: false as const }),
        ...(readout.scope.lane !== null && READOUT_AUTHORITY_EVIDENCE_LANES.includes(readout.scope.lane) ? runIds : [])
          .map((runId) => raceDeadline(settledCall(() => admission.evidenceAvailability(scope, runId)), timeoutMs, controller.signal)),
      ]);
      const statuses = new Map<string, string>();
      if (statusRead.done && statusRead.result.kind === "OK") {
        for (const fact of statusRead.result.body) if (fact.status_basis === "DURABLE_LIFECYCLE" && runIds.includes(fact.run_id)) statuses.set(fact.run_id, fact.status);
      }
      const evidence = new Map<string, { state: string; readiness: string; refusals: RunRefusalFacts | null }>();
      evidenceReads.forEach((read, index) => {
        if (read.done && read.result.kind === "OK") {
          const body = read.result.body;
          evidence.set(runIds[index]!, { state: body.availability.state, readiness: body.readiness, refusals: body.execution_refusals ?? null });
        }
      });
      return { statuses, evidence };
    } finally {
      controller.abort();
    }
  }

  /** The readout inside a caller's unit (the `readouts.read` tool and the snapshot axis reuse it). */
  async readIn(unit: AiNativeMemoryUnit, actorUserId: string, workspaceId: string, sessionId: string, query: AiNativeReadoutQuery, now: number): Promise<AiNativeReadout> {
    const session = await ownedSession(unit.session, actorUserId, sessionId);
    if (session.workspace_id !== workspaceId) throw AiNativeError.notFound();
    const selection = await this.select(unit, workspaceId, sessionId, session.context_revision, query);
    let head: ReadoutHead | null = null;
    let complete = true;
    if (selection.experiment && selection.head) {
      const plan = selection.head;
      const facts = await readBatchNodeFacts(unit.experiments, plan);
      const revoked = await approvalWithRevocation(unit.experiments, plan.plan_revision_id);
      const controls = await unit.experiments.controlsOfExperiment(selection.experiment.experiment_id, 64);
      const view = batchViewOf({ plan, facts, approval: revoked.approval, revokedAtUtcMs: revoked.revokedAtUtcMs, controls, nowUtcMs: now });
      const batch = isBatchSpec(plan.spec);
      let views = view.views;
      if (!batch) {
        // The probe's run id follows the S5 rule (reconcile receipts included, B1-F1), like the snapshot axis.
        views = await Promise.all(views.map(async (item) => {
          const command = facts.commandOfNode.get(item.node_id) ?? await unit.experiments.commandOfNode(item.node_id);
          if (!command) return item;
          const states = await unit.experiments.commandStates([command.command_id]);
          const reconciles = await unit.experiments.reconcilesOfCommand(command.command_id, 16);
          return states.length > 0 ? { ...item, command: toCommandSummary({ command, states, reconciles, nowUtcMs: now }) } : item;
        }));
      }
      if (views.length > 9) complete = false;
      head = {
        protocol: batch ? "FIXED_WINDOW_BATCH" : "FIXED_WINDOW_PROBE",
        views,
        // The probe keeps its own S5 count model on the snapshot; the readout states counts only for a batch (DX-181 verbatim, never a second model).
        counts: batch ? view.counts : null,
        comparisons: batch ? batchRevisionExtras(plan, facts.nodes)?.comparisons ?? null : null,
        comparability: plan.comparability,
        window_sets: batch && isBatchSpec(plan.spec) ? plan.spec.window_sets.length : 1,
      };
      const runIds = [...new Set(views.flatMap((item) => (selection.scope.node_id === null || item.node_id === selection.scope.node_id ? [nodeRun(item)?.run_id] : []))
        .filter((runId): runId is string => typeof runId === "string"))];
      if (runIds.length > 9) complete = false;
      selection.scope.run_ids = runIds.slice(0, 9);
      selection.scope.lane = runIds.length > 0 ? selection.lane : null;
      if (runIds.length === 0) selection.lane = null;
    }
    const runIds = selection.scope.run_ids;

    // Evidence facts: the newest window of the session's events (cards persisted on tool.call.completed) and every attempt's read.
    const { events, truncated } = await recentSessionEvents(unit.session, sessionId);
    if (truncated) complete = false;
    const sessionAttempts = await unit.memory.reviewAttemptsOfSession(sessionId, AI_NATIVE_MEMORY_READ_LIMITS.attemptsPerSession);
    const allFacts = [...evidenceFactsOfEvents(events, parseToolCard), ...evidenceFactsOfAttempts(sessionAttempts)];
    // A3-C (A3 §8.2): the scope's lane is the session binding; evidence read on another lane never counts for it (no run → no lane).
    const facts = selection.lane === null ? allFacts : factsOfLane(allFacts, selection.lane);

    // Records and ledger rows of the scope's runs.
    const records = runIds.length > 0 ? await unit.profile.recordsOfRuns(workspaceId, "OBSERVATION", runIds, AI_NATIVE_MEMORY_READ_LIMITS.recordsPerScope) : [];
    if (records.length >= AI_NATIVE_MEMORY_READ_LIMITS.recordsPerScope) complete = false;
    const retractions = records.length > 0 ? await unit.profile.retractionsOf(records.map((row) => row.record_id)) : [];
    const retracted = new Set(retractions.map((row) => row.record_id));
    const exposures = runIds.length > 0 ? await unit.profile.exposuresOfRuns(workspaceId, actorUserId, runIds, AI_NATIVE_MEMORY_READ_LIMITS.exposuresPerScope) : [];
    if (exposures.length >= AI_NATIVE_MEMORY_READ_LIMITS.exposuresPerScope) complete = false;

    // The review of this scope (DX-202): attempts by scope key, the latest attempt's turn and output.
    const scopeKey = reviewScopeKey({ experiment_id: selection.scope.experiment_id, node_id: selection.scope.node_id, run_ids: runIds });
    const attempts = runIds.length > 0 || selection.scope.experiment_id ? await unit.memory.reviewAttemptsOfScope(sessionId, scopeKey) : [];
    const latest = attempts[attempts.length - 1];
    const turnStatus = new Map<string, TurnStatus>();
    if (latest) {
      const turn = await unit.session.getTurn(latest.turn_id);
      if (turn) turnStatus.set(turn.turn_id, turn.status);
    }
    const outputs = latest ? await unit.memory.reviewOutputsOf([latest.review_id]) : [];
    // A review reads one lane (REVIEW_EVIDENCE_LANE): its waiting and stale states come from that lane's facts, whatever lane the scope is on.
    const review = scopeReview({ attempts, outputs, turnStatus, facts: factsOfLane(allFacts, REVIEW_EVIDENCE_LANE), runIds, budgetLimit: this.attemptLimit() });

    const sourceKind = selection.head?.runtime
      ?? facts.filter((fact) => runIds.includes(fact.run_id) && fact.source_kind !== null).sort((l, r) => r.read_at_utc_ms - l.read_at_utc_ms)[0]?.source_kind
      ?? null;
    const built = buildReadout({
        sessionId,
        nowUtcMs: now,
        scope: selection.scope,
        selectionSource: selection.source,
        selectionAbsence: selection.absence,
        sourceKind,
        experiment: selection.experiment ? { question: selection.experiment.question, hypothesis: selection.experiment.hypothesis } : null,
        head,
        observations: records.map((row) => ({ row, retracted: retracted.has(row.record_id) })),
        exposures,
        facts,
        review,
        complete,
    });
    const { as_of_utc_ms: _asOf, ...stable } = built;
    return { ...built, etag: memoryEtag("readout", [actorUserId, stable]) };
  }

  /** DX-184 selection, reused for the readout (unreadable → silent fallback with the typed absence). */
  private async select(unit: AiNativeMemoryUnit, workspaceId: string, sessionId: string, contextRevision: number, query: AiNativeReadoutQuery): Promise<ReadoutSelection> {
    let absence: "SELECTION_NOT_READABLE" | null = null;
    const pins = (await unit.session.getContext(sessionId, contextRevision))?.pinned_refs ?? [];
    // A3-C (A3 §8.2): the lane is the session's binding (`UI_SELECTION lane:*`, historical without one), never a default text.
    const lane = laneOfPins(pins);
    const scopeOf = (experiment: ExperimentRow | null, head: PlanRevisionRow | null, nodeId: string | null, runIds: string[]): AiNativeReadoutScope => ({
      experiment_id: experiment?.experiment_id ?? null,
      plan_revision_id: head?.plan_revision_id ?? null,
      node_id: nodeId,
      run_ids: runIds,
      lane: runIds.length > 0 ? lane : null,
    });
    const withHead = async (experiment: ExperimentRow, source: AiNativeReadout["selection_source"]): Promise<ReadoutSelection> => {
      const head = await unit.experiments.headPlanRevision(experiment.experiment_id);
      let nodeId: string | null = null;
      if (query.nodeId !== undefined) {
        const nodes = head ? await unit.experiments.planNodes([head.plan_revision_id]) : [];
        if (nodes.some((row) => row.node_id === query.nodeId)) nodeId = query.nodeId;
        else absence = "SELECTION_NOT_READABLE";
      }
      return { experiment, head, scope: scopeOf(experiment, head, nodeId, []), source, absence, lane };
    };

    if (query.experimentId !== undefined) {
      const named = await unit.experiments.getExperiment(query.experimentId);
      if (named && named.workspace_id === workspaceId && named.session_id === sessionId) return withHead(named, "EXPLICIT");
      absence = "SELECTION_NOT_READABLE";
    }
    const pinnedRuns = pins.filter((ref) => ref.ref_kind === "RUN").map((ref) => ref.ref);
    if (query.runId !== undefined && query.experimentId === undefined) {
      const commandIds = (await unit.experiments.commandsOfSession(workspaceId, sessionId)).map((row) => row.command_id);
      const linked = commandIds.length > 0 && (await unit.experiments.commandStates(commandIds)).some((row) => row.run_id === query.runId);
      if (pinnedRuns.includes(query.runId) || linked) return { experiment: null, head: null, scope: scopeOf(null, null, null, [query.runId]), source: "EXPLICIT", absence, lane };
      absence = "SELECTION_NOT_READABLE";
    }
    const latest = await unit.experiments.latestExperimentOfSession(workspaceId, sessionId);
    if (latest) return withHead(latest, "LATEST_EXPERIMENT");
    if (query.nodeId !== undefined) absence = "SELECTION_NOT_READABLE";
    if (pinnedRuns.length > 0) return { experiment: null, head: null, scope: scopeOf(null, null, null, [pinnedRuns[0]]), source: "PINNED_RUN", absence, lane };
    return { experiment: null, head: null, scope: scopeOf(null, null, null, []), source: "NONE", absence, lane: null };
  }
}
