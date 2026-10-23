/**
 * S7-B2 (DX-214…DX-218) · the context v1 planner: inside the transaction of a
 * user write (send, retry), it selects the packs and the task tool subset,
 * decides and builds the deterministic COMPACTION, compiles the v1 plan and
 * records the attempt's context facts; after the task, turns and attempt are
 * inserted it writes the COMPACTION checkpoint and its SUMMARY exposure rows
 * in the same transaction.
 *
 * Behind `FEATURE_AI_NATIVE_CONTEXT_V1`; off, nobody calls it and the ANX-01
 * compile runs byte for byte. What it never does: call a model or the bridge,
 * write an outbox row, run in a background job, read a request or `research.*`,
 * put `now`, an id or user text into a stable block, parse ids out of prose,
 * or keep a Portal user (the actor id is a string for the owner check only).
 */

import { Inject, Injectable } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import type { ContextDeliveryPlanV1 } from "../bridge/contract";
import { type ToolSubsetFlags, recordedToolSubset, toolsForTask, toolSubsetRef } from "../gateway/policy";
import { newAiNativeId } from "../ids";
import {
  AI_NATIVE_CONTEXT_COMPONENT_KEYS,
  type AiNativeAttemptContext,
  AiNativeAttemptContextSchema,
  type AiNativeContextComponentKey,
  type AiNativeContextManifest,
  type AiNativeSessionMode,
} from "../session.contract";
import type { AttemptRow, CheckpointRow, ExposureRow, SessionContextRow, SessionRow, TaskKind, TurnRow } from "../session.store";
import { cachePolicyFor, prefixChange } from "./cache-policy";
import { canonicalJson, sha256Digest } from "./canonical";
import {
  buildCompaction,
  type CompactionBasis,
  type CompactionDecision,
  compactionDigestOf,
  compactionEligibility,
  type CompactionPayload,
  type CompactionRecordFact,
  openToolCalls,
  proposedRecordIds,
  summaryExposureRows,
  type ToolCheckpointFact,
} from "./compaction";
import { type CompiledContext, compileContext, type CompileToolEntry, PROMPT_LAYOUT_VERSION_V1, selectRetainedTurns } from "./compiler";
import { AI_NATIVE_CONTEXT_READ_LIMITS, AI_NATIVE_CONTEXT_STORE, type AiNativeContextStore, type AiNativeContextUnit } from "./context.store";
import { normalizePins } from "./manifest";
import { runtimeRouteOf, selectPacks } from "./packs/select";

/** DI token of the planner (the message service takes it optionally: absent = ANX-01 compile). */
export const AI_NATIVE_CONTEXT_PLANNER = Symbol("AI_NATIVE_CONTEXT_PLANNER");

export type ContextPlannerConfig = Pick<ControlApiConfig, "FEATURE_AI_NATIVE_CONTEXT_V1" | "AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS"> & ToolSubsetFlags;

export interface PlannerInput {
  session: SessionRow;
  context: SessionContextRow;
  taskKind: TaskKind;
  mode: AiNativeSessionMode;
  currentMessage: string;
  /** The task being compiled again (retry): its own turns are not history. */
  currentTaskId: string | null;
  /** The session's previous attempt (send: the latest attempt; retry: the task's last attempt). */
  previousAttempt: AttemptRow | null;
}

export type CompactionState = "NONE" | "WRITTEN" | "CARRIED" | "BLOCKED";

/**
 * S7-B2-F1 (BR-92): the unit `prepare` reads. A unit without context
 * statements (the memory unit a review opens its task in) gets the packs and
 * the task subset; compaction is not evaluated there (state NONE, reason
 * `NOT_EVALUATED`, nothing to commit) and the history is the v0 window.
 */
export type PlannerUnit = Omit<AiNativeContextUnit, "context"> & { context?: AiNativeContextUnit["context"] };

export interface PreparedAttemptContext {
  /** Handed to `openAgentTurn` (or written by retry): the compiled plan and the extra context-plan facts. */
  precompiled: { compiled: CompiledContext; extra: Record<string, unknown> };
  tools: CompileToolEntry[];
  context: AiNativeAttemptContext;
  compaction: { state: CompactionState; reason: string; checkpoint_id: string | null; dropped_turns: number };
  pending: { checkpoint_id: string; payload: CompactionPayload; sources: ExposureRow[] } | null;
}

/** The previous compaction as stored, verified against its own digest (a payload that does not verify is never delivered or chained). */
function storedCompaction(row: CheckpointRow | null): { checkpoint_id: string; payload: CompactionPayload } | null {
  if (!row) return null;
  const payload = row.payload as unknown as CompactionPayload;
  if (payload?.schema_version !== "ai_native.compaction.v1" || typeof payload.digest !== "string" || compactionDigestOf(payload) !== payload.digest) return null;
  return { checkpoint_id: row.checkpoint_id, payload };
}

function toolFact(row: CheckpointRow): ToolCheckpointFact {
  const payload = row.payload as { name?: unknown; result?: { outcome?: unknown; operation_receipt_ref?: unknown }; card?: unknown };
  return {
    turn_id: row.turn_id,
    tool_call_id: row.tool_call_id ?? "",
    kind: row.kind as "TOOL_REQUEST" | "TOOL_RESULT",
    name: typeof payload.name === "string" ? payload.name : null,
    outcome: typeof payload.result?.outcome === "string" ? payload.result.outcome : null,
    operation_receipt_ref: typeof payload.result?.operation_receipt_ref === "string" ? payload.result.operation_receipt_ref : null,
    card: payload.card,
  };
}

function deniedComponents(manifest: AiNativeContextManifest): AiNativeContextComponentKey[] {
  return AI_NATIVE_CONTEXT_COMPONENT_KEYS.filter((key) => manifest[key].state === "DENIED");
}

/** The stored v1 facts of an attempt (`context_plan.context`), parsed; null for an ANX-01 plan or a stored value that does not parse. */
export function attemptContextOf(contextPlan: unknown): AiNativeAttemptContext | null {
  const parsed = AiNativeAttemptContextSchema.safeParse((contextPlan as { context?: unknown } | null)?.context);
  return parsed.success ? parsed.data : null;
}

@Injectable()
export class AiNativeContextPlanner {
  constructor(
    @Inject(AI_NATIVE_CONTEXT_STORE) private readonly store: AiNativeContextStore,
    @Inject(CONTROL_API_CONFIG) private readonly config: ContextPlannerConfig,
  ) {}

  enabled(): boolean {
    return this.config.FEATURE_AI_NATIVE_CONTEXT_V1 === "true";
  }

  /** The unit of work a v1 send / retry runs in (session + profile + experiments + context statements on one client). */
  withUnit<T>(scope: { actorUserId: string }, mode: "read" | "write", work: (unit: AiNativeContextUnit) => Promise<T>): Promise<T> {
    return this.store.withActor(scope, mode, work);
  }

  async prepare(unit: PlannerUnit, input: PlannerInput): Promise<PreparedAttemptContext> {
    const { session, context } = input;
    const workspaceId = session.workspace_id;

    // Packs (DX-214): task kind + session facts.
    const commands = await unit.experiments.commandsOfSession(workspaceId, session.session_id);
    const states = commands.length > 0 ? await unit.experiments.commandStates(commands.map((row) => row.command_id)) : [];
    const latestState = new Map<string, { seq: number; state: string }>();
    for (const row of states) if ((latestState.get(row.command_id)?.seq ?? -1) < row.seq) latestState.set(row.command_id, { seq: row.seq, state: row.state });
    const hasOutcomeUnknownCommand = [...latestState.values()].some((row) => row.state === "OUTCOME_UNKNOWN");
    const packs = selectPacks({ contextV1: true, taskKind: input.taskKind, route: runtimeRouteOf(context.pinned_refs), hasOutcomeUnknownCommand });

    // Tool subset (DX-215).
    const tools: CompileToolEntry[] = toolsForTask(input.taskKind, input.mode, this.config)
      .map((tool) => ({ name: tool.name, effect_class: tool.effect_class, arguments_schema_ref: tool.arguments_schema_ref }));
    const toolsDigest = sha256Digest(canonicalJson([...tools].sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))));
    const subsetRef = toolSubsetRef(input.taskKind, toolsDigest);
    const toolNames = tools.map((tool) => tool.name);

    // History since the latest COMPACTION; the compacted turns never travel as text (DX-216).
    const history = (await unit.session.recentTurns(session.session_id, AI_NATIVE_CONTEXT_READ_LIMITS.turnsWindow))
      .filter((turn): turn is TurnRow & { text: string } => typeof turn.text === "string" && turn.text.length > 0 && turn.task_id !== input.currentTaskId);
    const latest = unit.context ? storedCompaction(await unit.context.latestCompaction(session.session_id)) : null; // S7-B2-F1
    const throughIndex = latest ? history.findIndex((turn) => turn.turn_id === latest.payload.covers.through_turn_id) : -1;
    const candidates = throughIndex >= 0 ? history.slice(0, throughIndex) : history;
    const retained = new Set(selectRetainedTurns(candidates.map((turn) => ({ turn_id: turn.turn_id, role: turn.role, text: turn.text }))).map((turn) => turn.turn_id));
    const dropped = candidates.filter((turn) => !retained.has(turn.turn_id)).reverse();

    // Compaction (DX-216, DX-217).
    const basis: CompactionBasis = { instruction_pack_digest: packs.instruction.digest, pins_digest: sha256Digest(normalizePins(context.pinned_refs)) };
    const droppedFacts = unit.context ? (await unit.context.turnToolCheckpoints(dropped.map((turn) => turn.turn_id))).map(toolFact) : []; // S7-B2-F1
    const decision: CompactionDecision | { kind: "NONE"; reason: "NOT_EVALUATED"; dropped: number } = !unit.context ? { kind: "NONE", reason: "NOT_EVALUATED", dropped: dropped.length } : compactionEligibility({
      dropped: dropped.map((turn) => ({ turn_id: turn.turn_id, role: turn.role })),
      minDropped: this.config.AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS,
      openToolCallIds: openToolCalls(droppedFacts),
      previous: latest?.payload ?? null,
      basis,
    });
    let pending: PreparedAttemptContext["pending"] = null;
    let compactionState: CompactionState = "NONE";
    let block: { ref: string; digest: string; chars: number } | undefined;
    if (decision.kind === "COMPACT") {
      const covered = decision.include_dropped ? dropped : [];
      const coveredIds = new Set(covered.map((turn) => turn.turn_id));
      const facts = droppedFacts.filter((row) => coveredIds.has(row.turn_id));
      const exposures = await unit.session.listExposures(session.session_id, null, AI_NATIVE_CONTEXT_READ_LIMITS.exposuresScanned);
      const inherited = new Set(latest?.payload.exposure_closure.exposure_ids ?? []);
      const sources = exposures.filter((row) => row.channel !== "SUMMARY" && ((row.turn_id !== null && coveredIds.has(row.turn_id)) || inherited.has(row.exposure_id)));
      const payload = buildCompaction({
        previous: latest,
        coveredTurns: covered.map((turn) => ({ turn_id: turn.turn_id, role: turn.role })),
        facts: {
          pinned_refs: normalizePins(context.pinned_refs),
          ...(await this.workFacts(unit, session)),
          records: await this.recordFacts(unit, workspaceId, proposedRecordIds(facts)),
          tool_checkpoints: facts,
          exposures: sources,
        },
        basis,
        reason: decision.reason,
      });
      const checkpointId = newAiNativeId("chk");
      pending = { checkpoint_id: checkpointId, payload, sources };
      compactionState = "WRITTEN";
      block = { ref: `compaction:${checkpointId}`, digest: payload.digest, chars: canonicalJson(payload).length };
    } else if (latest) {
      compactionState = decision.kind === "BLOCKED" ? "BLOCKED" : "CARRIED";
      block = { ref: `compaction:${latest.checkpoint_id}`, digest: latest.payload.digest, chars: canonicalJson(latest.payload).length };
    } else if (decision.kind === "BLOCKED") {
      compactionState = "BLOCKED";
    }

    // Cache policy hint (DX-218).
    const previous = input.previousAttempt;
    const currentDenied = deniedComponents(context.manifest);
    const previousDenied = Array.isArray((previous?.context_plan as { denied_components?: unknown } | null)?.denied_components)
      ? (previous?.context_plan as { denied_components: AiNativeContextComponentKey[] }).denied_components
      : null;
    const policy = cachePolicyFor({
      previousToolNames: recordedToolSubset(previous?.context_plan ?? null),
      currentToolNames: toolNames,
      previousDenied,
      currentDenied,
      hasPreviousAttempt: previous !== null,
    });

    const instruction = packs.instruction;
    const manifest: AiNativeContextManifest = {
      ...context.manifest,
      instruction: { state: "BOUND", ref: instruction.ref, digest: instruction.digest, summary: `${instruction.name}@${instruction.version}` },
    };
    const compiled = compileContext({
      contextManifestRef: context.context_manifest_ref,
      contextRevision: context.context_revision,
      manifest,
      pinnedRefs: context.pinned_refs,
      mode: input.mode,
      instructionPack: { ref: instruction.ref, digest: instruction.digest, chars: instruction.content.length },
      skills: packs.skills.map((skill) => ({ ref: skill.ref, digest: skill.digest, chars: skill.content.length })),
      tools,
      // Turns older than the latest checkpoint never travel as text; of the rest the compiler keeps the newest within budget (v0 rule).
      recentTurns: candidates.map((turn) => ({ turn_id: turn.turn_id, role: turn.role, text: turn.text })),
      currentMessage: input.currentMessage,
      layoutVersion: PROMPT_LAYOUT_VERSION_V1,
      toolCatalogRef: subsetRef,
      ...(packs.runtime ? { runtimePack: { ref: packs.runtime.ref, digest: packs.runtime.digest, chars: packs.runtime.content.length } } : {}),
      ...(block ? { compaction: block } : {}),
      cachePolicy: { ref: policy.ref, reuse_intent: policy.reuse_intent },
    });
    const previousPlan = (previous?.context_plan as { plan?: ContextDeliveryPlanV1 } | null)?.plan ?? null;
    const attemptContext: AiNativeAttemptContext = AiNativeAttemptContextSchema.parse({
      instruction_pack_ref: instruction.ref,
      skill_refs: packs.skills.map((skill) => skill.ref),
      runtime_pack_ref: packs.runtime?.ref ?? null,
      tool_subset_ref: subsetRef,
      prefix_fingerprint: compiled.prefix_fingerprint,
      prefix_change: prefixChange(previous ? { plan: previousPlan, fingerprint: previous.prefix_fingerprint } : null,
        { plan: compiled.plan, fingerprint: compiled.prefix_fingerprint }),
      cache_policy_ref: policy.ref,
      reuse_intent: policy.reuse_intent,
      compaction_checkpoint_id: block ? block.ref.slice("compaction:".length) : null,
      token_estimate_total: compiled.token_estimates.total,
      estimate: true,
    });
    const compaction = {
      state: compactionState,
      reason: decision.reason,
      checkpoint_id: attemptContext.compaction_checkpoint_id,
      dropped_turns: decision.dropped,
    };
    return {
      precompiled: {
        compiled,
        extra: {
          context: attemptContext,
          task_kind: input.taskKind,
          tool_subset: { ref: subsetRef, names: toolNames },
          denied_components: currentDenied,
          cache_policy_reason: policy.reason,
          compaction,
        },
      },
      tools,
      context: attemptContext,
      compaction,
      pending,
    };
  }

  /** Writes the prepared COMPACTION checkpoint and its SUMMARY rows; call after the task, turns and attempt rows exist, in the same unit. */
  async commit(unit: AiNativeContextUnit, prepared: PreparedAttemptContext, at: { session: SessionRow; taskId: string; turnId: string; attemptId: string; now: number }): Promise<void> {
    if (!prepared.pending) return;
    const { checkpoint_id: checkpointId, payload, sources } = prepared.pending;
    await unit.session.insertCheckpoint({
      checkpoint_id: checkpointId,
      task_id: at.taskId,
      turn_id: at.turnId,
      attempt_id: at.attemptId,
      kind: "COMPACTION",
      tool_call_id: null,
      payload: payload as unknown as Record<string, unknown>,
      created_at: at.now,
    });
    const rows = summaryExposureRows({
      payload,
      sources,
      session: at.session,
      task_id: at.taskId,
      turn_id: at.turnId,
      deliveredAtUtcMs: at.now,
      newId: () => newAiNativeId("exp"),
    });
    for (const row of rows) await unit.session.insertExposure(row);
  }

  /** Experiment / plan / approval / command ids of the session (structured rows, bounded by the compaction limits). */
  private async workFacts(unit: PlannerUnit, session: SessionRow) {
    const experiments = await unit.experiments.listExperiments(session.workspace_id, { sessionId: session.session_id }, null, 8);
    const planRevisionIds: string[] = [];
    const approvalIds: string[] = [];
    for (const experiment of experiments) {
      for (const plan of await unit.experiments.listPlanRevisions(experiment.experiment_id, 2)) planRevisionIds.push(plan.plan_revision_id);
      for (const approval of await unit.experiments.approvalsOfExperiment(experiment.experiment_id, 2)) approvalIds.push(approval.approval_id);
    }
    const commands = await unit.experiments.commandsOfSession(session.workspace_id, session.session_id);
    return {
      experiment_ids: experiments.map((row) => row.experiment_id),
      plan_revision_ids: planRevisionIds,
      approval_ids: approvalIds,
      command_ids: commands.map((row) => row.command_id),
    };
  }

  /** The records the covered turns proposed, with their current state; a retracted record is a tombstone (DX-216). */
  private async recordFacts(unit: PlannerUnit, workspaceId: string, recordIds: readonly string[]): Promise<CompactionRecordFact[]> {
    if (recordIds.length === 0) return [];
    const retracted = new Set((await unit.profile.retractionsOf(recordIds)).map((row) => row.record_id));
    const states = await unit.profile.decisionStates(recordIds);
    const facts: CompactionRecordFact[] = [];
    for (const recordId of recordIds) {
      const record = await unit.profile.getRecord(recordId);
      if (!record || record.workspace_id !== workspaceId) continue;
      const decision = states.filter((row) => row.decision_id === recordId).sort((left, right) => left.at_utc_ms - right.at_utc_ms).at(-1);
      facts.push({
        record_id: record.record_id,
        kind: record.kind,
        state: record.kind === "DECISION" ? decision?.state ?? "PROPOSED" : null,
        review_status: record.body.review_status === "PROPOSED" ? "PROPOSED" : "RECORDED",
        retracted: retracted.has(record.record_id),
      });
    }
    return facts;
  }
}
