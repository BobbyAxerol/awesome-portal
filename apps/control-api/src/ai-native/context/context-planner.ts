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
import { pendingSteerGuidance } from "../steer-notes"; // S12-P2A (QF-SH-07)
import { AI_NATIVE_CONTEXT_READ_LIMITS, AI_NATIVE_CONTEXT_STORE, type AiNativeContextStore, type AiNativeContextUnit } from "./context.store";
import { normalizePins } from "./manifest";
import { runtimeRouteOf, selectPacks } from "./packs/select";
// S10-B2 (BR-30, BR-31)
import { exposureFactsOf, exposurePurposeOf, type ExposurePurpose } from "../profile/exposure.service";
import type { AiNativeContextRef, AiNativeProfileRefTarget, AiNativeReadGroup } from "../session.contract";
// S11-B4 (BR-85, BR-112)
import { scopeIn } from "../branches/branches.read";
import { AI_NATIVE_CUTOFF_RULE, CAUSAL_TASK_KINDS, pinnedCutoffUtcMs } from "./cutoff";
// S11-C1 (A: §4.3-§4.5, F15-02, F15-03)
import { AI_NATIVE_CONTEXT_BUDGET_TOKENS, alphaSwitched, contextLedger } from "./context-ledger";
import { composePacks } from "./packs/loader";
// S11-E1 (C1 leftover, A: §4.4): the context item path (the send's attachments through the causal admission rule).
import { admitContextItems, attachmentItems } from "./context-items";
// S11-K1 (R3, audit 5.3): the alpha / branch context block and the budget authority ref.
import { readAlphaContext } from "./alpha-context";
import { budgetAuthorityOf, type BudgetCapsConfig } from "./budget-ref";

/** S11-C1 (F15-03): pages of the parent's COMPACTION checkpoints scanned for the one a branch recorded. */
const INHERITED_COMPACTION_PAGE = 50;
const INHERITED_COMPACTION_PAGES = 4;

/** DI token of the planner (the message service takes it optionally: absent = ANX-01 compile). */
export const AI_NATIVE_CONTEXT_PLANNER = Symbol("AI_NATIVE_CONTEXT_PLANNER");

export type ContextPlannerConfig = Pick<ControlApiConfig, "FEATURE_AI_NATIVE_CONTEXT_V1" | "AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS"> & ToolSubsetFlags
  /* S10-B2 (BR-30): a deployment is REAL or FIXTURE as a whole (config.ts); its PROMPT rows say which. */
  & Partial<Pick<ControlApiConfig, "FEATURE_AI_NATIVE_FIXTURE_EVIDENCE">>
  /* S11-K1 (R3, audit 5.3): the readout flag gates the alpha profile parts; the service caps name the budget authorities. */
  & Partial<Pick<ControlApiConfig, "FEATURE_AI_NATIVE_READOUT">> & BudgetCapsConfig;

/** S10-B2 (BR-30): the operation a PROMPT row names: the route that bound the pinned refs the manifest block delivers. */
export const PROMPT_EXPOSURE_OPERATION_ID = "aiNativeSessionContextPatchV1";

/** S10-B2 (BR-30): a pin kind whose ref the ledger grammar can name, with its retrieval group; other kinds have no resource key there. */
const PROMPT_PIN_TARGETS: Partial<Record<AiNativeContextRef["ref_kind"], { group: AiNativeReadGroup; key: keyof AiNativeProfileRefTarget }>> = {
  RUN: { group: "run_library_progress", key: "run_id" },
  ALPHA: { group: "alpha_source_version", key: "alpha_id" },
  DRAFT: { group: "workspace_draft", key: "draft_id" },
  EXPERIMENT: { group: "workspace_experiment", key: "experiment_id" },
  MARKET: { group: "market_context", key: "binding_ref" },
};

/** S10-B2 (BR-30): one PROMPT source per pinned ref of a nameable kind (the manifest block carries every pin, a DENIED one included). */
export function promptExposureSources(pins: readonly AiNativeContextRef[]): Array<{ group: AiNativeReadGroup; ref: AiNativeProfileRefTarget }> {
  return normalizePins(pins).flatMap((pin) => {
    const target = PROMPT_PIN_TARGETS[pin.ref_kind];
    return target ? [{ group: target.group, ref: { [target.key]: pin.ref } as AiNativeProfileRefTarget }] : [];
  });
}

/**
 * S10-B2 (BR-30, BR-31): the PROMPT rows of one attempt: identity only (the pin
 * is not resolved, so never complete) and therefore always
 * `EXPOSURE_REQUIRES_REVIEW`, delivered when the attempt is committed.
 */
export function promptExposureRows(input: {
  sources: ReadonlyArray<{ group: AiNativeReadGroup; ref: AiNativeProfileRefTarget }>;
  session: { session_id: string; workspace_id: string };
  task_id: string;
  turn_id: string;
  deliveredAtUtcMs: number;
  sourceKind: "REAL" | "FIXTURE";
  purpose: ExposurePurpose;
  newId: () => string;
  /* S11-B4 (BR-85): the branch the session is the child of; absent → NO_BRANCH_OBJECT. */
  branchId?: string | null;
}): ExposureRow[] {
  return input.sources.map((source) => ({
    exposure_id: input.newId(),
    workspace_id: input.session.workspace_id,
    session_id: input.session.session_id,
    task_id: input.task_id,
    turn_id: input.turn_id,
    tool_call_id: null,
    channel: "PROMPT" as const,
    operation_id: PROMPT_EXPOSURE_OPERATION_ID,
    group: source.group,
    source_kind: input.sourceKind,
    ref: source.ref,
    complete: false,
    truncated: false,
    lane_state: null,
    delivered_at_utc_ms: input.deliveredAtUtcMs,
    policy: "EXPOSURE_REQUIRES_REVIEW" as const,
    facts: exposureFactsOf(source.ref, input.purpose, "REF_IDENTITY", input.branchId ?? null),
  }));
}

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
  /* S11-E1 (C1 leftover): the attachments of the send (a retry passes the ones its plan delivered); ids only. */
  attachments?: readonly AiNativeContextRef[];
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
  /** S10-B2 (BR-30, BR-31): the PROMPT sources of this attempt, its purpose and the deployment's source kind. */
  exposure: { prompt: Array<{ group: AiNativeReadGroup; ref: AiNativeProfileRefTarget }>; purpose: ExposurePurpose; sourceKind: "REAL" | "FIXTURE";
    /* S11-B4 (BR-85): the branch of the session when it is a branch child (stamped into PROMPT / SUMMARY facts). */
    branchId?: string | null };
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
    // S11-B4 (BR-85, BR-112): the session's branch and evaluation scope; a causal task or a retrospective session records the scope with the plan.
    // S11-C1 (F15-02, F15-03): read before the packs (the scope selects a scope pack) and before compaction (a branch child inherits its parent's).
    const branch = unit.session.branchOfSession ? await unit.session.branchOfSession(session.session_id) : null;
    const scope = await scopeIn(unit.session, session.session_id);
    // S12-P16 (F29): the cutoff of the pinned MARKET bindings; a causal task's notes, items and note-reading tools answer to it (recorded with the plan only when bound).
    const marketRefs = context.pinned_refs.filter((pin) => pin.ref_kind === "MARKET").map((pin) => pin.ref);
    const cutoffUtcMs = unit.context?.marketCutoffs && marketRefs.length > 0 ? pinnedCutoffUtcMs(marketRefs, await unit.context.marketCutoffs(workspaceId, marketRefs)) : null;
    const evaluationScope = CAUSAL_TASK_KINDS.has(input.taskKind) || scope.mode === "RETROSPECTIVE"
      ? { mode: scope.mode, scope_id: scope.scope_id, seq: scope.seq, cutoff_rule: AI_NATIVE_CUTOFF_RULE, causal: CAUSAL_TASK_KINDS.has(input.taskKind) && scope.mode === "CAUSAL",
        ...(cutoffUtcMs !== null ? { cutoff_utc_ms: cutoffUtcMs } : {}) }
      : null;
    const route = runtimeRouteOf(context.pinned_refs);
    const packs = selectPacks({ contextV1: true, taskKind: input.taskKind, route, hasOutcomeUnknownCommand, evaluationScope: scope.mode /* S11-C1 (F15-02) */ });

    // Tool subset (DX-215).
    const tools: CompileToolEntry[] = toolsForTask(input.taskKind, input.mode, this.config)
      .map((tool) => ({ name: tool.name, effect_class: tool.effect_class, arguments_schema_ref: tool.arguments_schema_ref }));
    const toolsDigest = sha256Digest(canonicalJson([...tools].sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))));
    const subsetRef = toolSubsetRef(input.taskKind, toolsDigest);
    const toolNames = tools.map((tool) => tool.name);

    // History since the latest COMPACTION; the compacted turns never travel as text (DX-216).
    const history = (await unit.session.recentTurns(session.session_id, AI_NATIVE_CONTEXT_READ_LIMITS.turnsWindow))
      .filter((turn): turn is TurnRow & { text: string } => typeof turn.text === "string" && turn.text.length > 0 && turn.task_id !== input.currentTaskId);
    const own = unit.context ? storedCompaction(await unit.context.latestCompaction(session.session_id)) : null; // S7-B2-F1
    // S11-C1 (F15-03): a branch child without a checkpoint of its own starts from the parent's checkpoint at the branch point.
    const inheritedCheckpoint = !own && unit.context && branch?.parent_checkpoint_id
      ? await this.inheritedCompaction(unit as AiNativeContextUnit, branch.parent_session_id, branch.parent_checkpoint_id) : null;
    const latest = own ?? inheritedCheckpoint;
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
    // S11-C1 (A: §4.4): an alpha switch rebases without the previous alpha's private working state (exposure is kept).
    const alphaSwitch = latest !== null && alphaSwitched(latest.payload.working_state.pinned_refs, context.pinned_refs);
    let compactionReason: string = decision.reason;
    if (decision.kind === "COMPACT" || inheritedCheckpoint) {
      const covered = decision.kind === "COMPACT" && decision.include_dropped ? dropped : [];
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
          // S12-P14 (DX-373, QE-T069): the records carried from the previous checkpoint are read again with the covered turns'
          // proposals, so a checkpoint never delivers a state the profile no longer has (a decision the person rejected stays PROPOSED).
          records: await this.recordFacts(unit, workspaceId, [...new Set([
            ...(alphaSwitch ? [] : (latest?.payload.working_state.records ?? []).map((record) => record.record_id)),
            ...proposedRecordIds(facts),
          ])]),
          tool_checkpoints: facts,
          exposures: sources,
        },
        basis,
        reason: decision.kind === "COMPACT" ? decision.reason : "DEPENDENCY_CHANGED",
        carryWorkingState: !alphaSwitch, // S11-C1 (A: §4.4)
      });
      compactionReason = inheritedCheckpoint ? "BRANCH_INHERITED" : alphaSwitch ? "ALPHA_SWITCHED" : decision.reason; // S11-C1 (F15-03, A: §4.4)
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

    // S10-B1 (BR-78, DX-S10-B1-6): the user's newest selection in any view context of the session, ids only (scope stays the pins).
    const selected = await unit.experiments.latestViewSelection(session.session_id, null);
    const uiSelection = selected && selected.experiment_id !== null && selected.actor_user_id === session.owner_user_id
      ? { ref_kind: "UI_SELECTION" as const, view_context_id: selected.view_context_id, experiment_id: selected.experiment_id, node_id: selected.node_id, seq: selected.seq }
      : null;

    // S11-E1 (C1 leftover, A: §4.4): the task's context items, admitted by the one causal rule, labelled UNTRUSTED_DATA, ids only in V1.
    const contextItems = admitContextItems(attachmentItems(input.attachments, context.pinned_refs),
      { mode: scope.mode, causalTask: CAUSAL_TASK_KINDS.has(input.taskKind), cutoffUtcMs });

    // S11-K1 (A: §4.3, R3): the versioned alpha / branch context (brief, approved core, accepted decisions, open hypotheses, branch, scope).
    const alphaContext = await readAlphaContext(unit, {
      session: { session_id: session.session_id, workspace_id: workspaceId, owner_user_id: session.owner_user_id },
      pins: context.pinned_refs, manifest: context.manifest, scope, branch,
      causal: { mode: scope.mode, causalTask: CAUSAL_TASK_KINDS.has(input.taskKind), cutoffUtcMs },
      profileEnabled: this.config.FEATURE_AI_NATIVE_READOUT === "true",
    });
    // S12-P2A (QF-SH-07): the person's STEER notes not yet delivered, as user guidance in the current task block.
    const steerNotes = await pendingSteerGuidance(unit.session, session.session_id);
    // S11-K1 (audit 5.3, DX-310): the ref naming the budget authorities of this deployment (no second budget).
    const budget = budgetAuthorityOf(this.config, AI_NATIVE_CONTEXT_BUDGET_TOKENS);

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
      ...(uiSelection ? { uiSelection } : {}), // S10-B1 (BR-78)
      ...(contextItems.delivered.length > 0 ? { contextItems: contextItems.delivered } : {}), // S11-E1 (C1 leftover)
      ...(alphaContext ? { alphaContext: alphaContext.block } : {}), // S11-K1 (R3)
      ...(steerNotes.length > 0 ? { steerNotes } : {}), // S12-P2A (QF-SH-07)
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
      reason: compactionReason, // S11-C1: decision.reason, or BRANCH_INHERITED / ALPHA_SWITCHED for a written rebase
      checkpoint_id: attemptContext.compaction_checkpoint_id,
      dropped_turns: decision.dropped,
      ...(inheritedCheckpoint ? { inherited_from_checkpoint_id: inheritedCheckpoint.checkpoint_id } : {}), // S11-C1 (F15-03)
    };
    // S11-C1 (A: §4.4, §4.5): the context ledger of this attempt (recorded facts, never a rendered block).
    const ledger = contextLedger({
      plan: compiled.plan,
      packSet: composePacks(packs),
      contextRevision: context.context_revision,
      scope: { mode: scope.mode, scope_id: scope.scope_id, seq: scope.seq, causal: evaluationScope?.causal ?? false },
      taskKind: input.taskKind,
      route,
      retainedTurnIds: compiled.retained_turn_ids,
      candidateTurnIds: candidates.map((turn) => turn.turn_id),
      compactedTurnCount: throughIndex >= 0 ? history.length - throughIndex : 0,
      compaction: { state: compactionState, checkpoint_id: attemptContext.compaction_checkpoint_id, inherited_from: inheritedCheckpoint?.checkpoint_id ?? null, alpha_switched: alphaSwitch && compactionState === "WRITTEN" },
      deniedComponents: currentDenied,
      retryTurnCount: input.currentTaskId === null ? 0 : (await unit.session.recentTurns(session.session_id, AI_NATIVE_CONTEXT_READ_LIMITS.turnsWindow))
        .filter((turn) => turn.task_id === input.currentTaskId).length,
      uiSelection: uiSelection !== null,
      budgetTokens: AI_NATIVE_CONTEXT_BUDGET_TOKENS,
      contextItems, // S11-E1 (C1 leftover)
      ...(alphaContext ? { alphaContext: { facts: alphaContext.facts, exclusions: alphaContext.exclusions } } : {}), // S11-K1 (R3)
      budgetRef: budget.ref, // S11-K1 (audit 5.3)
    });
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
          // S10-B1 (BR-78): recorded with the plan so the materializer re-renders the current task block to the same digest.
          ...(uiSelection ? { ui_selection: uiSelection } : {}),
          exposure_source_kind: this.sourceKind(), // S10-B2 (BR-30): read back by the exposure hook of this attempt's tool rows
          ...(evaluationScope ? { evaluation_scope: evaluationScope } : {}), // S11-B4 (BR-112): recorded context facts, not a rendered block
          context_ledger: ledger, // S11-C1 (A: §4.4)
          // S11-E1 (C1 leftover): recorded so the materializer re-renders the current task block to the same digest and a retry keeps them.
          ...(contextItems.delivered.length > 0 ? { context_items: contextItems.delivered } : {}),
          // S11-K1 (R3): recorded so the materializer re-renders the alpha context block to the same digest.
          ...(alphaContext ? { alpha_context: alphaContext.payload } : {}),
          budget_authority: budget, // S11-K1 (audit 5.3): the document the request's budget_ref names (resolveBudgetRef)
          // S12-P2A (QF-SH-07): recorded so the materializer re-renders the current task block to the same digest; marked delivered on insert.
          ...(steerNotes.length > 0 ? { steer_notes: steerNotes } : {}),
        },
      },
      tools,
      context: attemptContext,
      compaction,
      pending,
      exposure: { prompt: promptExposureSources(context.pinned_refs), purpose: exposurePurposeOf(input.taskKind), sourceKind: this.sourceKind(), // S10-B2
        ...(branch ? { branchId: branch.branch_id } : {}) }, // S11-B4 (BR-85)
    };
  }

  /** S10-B2 (BR-30): REAL or FIXTURE for the whole deployment (config.ts: never mixed per session). */
  private sourceKind(): "REAL" | "FIXTURE" {
    return this.config.FEATURE_AI_NATIVE_FIXTURE_EVIDENCE === "true" ? "FIXTURE" : "REAL";
  }

  /** Writes the prepared COMPACTION checkpoint and its SUMMARY rows; call after the task, turns and attempt rows exist, in the same unit. */
  async commit(unit: AiNativeContextUnit, prepared: PreparedAttemptContext, at: { session: SessionRow; taskId: string; turnId: string; attemptId: string; now: number }): Promise<void> {
    if (prepared.pending) await this.commitCompaction(unit, prepared, prepared.pending, at);
    // S10-B2 (BR-30): the PROMPT rows of the manifest block, once per (turn, source) (a retry of the turn writes none twice).
    const written = new Set((await unit.context.promptExposuresOfTurn(at.turnId)).map((row) => canonicalJson({ operation_id: row.operation_id, group: row.group, ref: row.ref })));
    const rows = promptExposureRows({ sources: prepared.exposure.prompt, session: at.session, task_id: at.taskId, turn_id: at.turnId, deliveredAtUtcMs: at.now,
      sourceKind: prepared.exposure.sourceKind, purpose: prepared.exposure.purpose, newId: () => newAiNativeId("exp"), branchId: prepared.exposure.branchId ?? null })
      .filter((row) => !written.has(canonicalJson({ operation_id: row.operation_id, group: row.group, ref: row.ref })));
    for (const row of rows) await unit.session.insertExposure(row);
  }

  private async commitCompaction(unit: AiNativeContextUnit, prepared: PreparedAttemptContext, pending: NonNullable<PreparedAttemptContext["pending"]>,
    at: { session: SessionRow; taskId: string; turnId: string; attemptId: string; now: number }): Promise<void> {
    const { checkpoint_id: checkpointId, payload, sources } = pending;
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
    }).map((row) => ({ ...row, facts: exposureFactsOf(row.ref, prepared.exposure.purpose, "SUMMARY_CLOSURE", prepared.exposure.branchId ?? null) })); // S10-B2 (BR-31), S11-B4
    for (const row of rows) await unit.session.insertExposure(row);
  }

  /**
   * S11-C1 (F15-03): the parent's checkpoint a branch recorded, read in the actor's unit and verified against its own
   * digest; null when it is gone, not a COMPACTION or does not verify (the child then starts without one).
   */
  private async inheritedCompaction(unit: AiNativeContextUnit, parentSessionId: string, checkpointId: string): Promise<{ checkpoint_id: string; payload: CompactionPayload } | null> {
    let before: { createdAt: number; checkpointId: string } | null = null;
    for (let page = 0; page < INHERITED_COMPACTION_PAGES; page += 1) {
      const rows = await unit.context.compactionsOf(parentSessionId, before, INHERITED_COMPACTION_PAGE);
      const row = rows.find((candidate) => candidate.checkpoint_id === checkpointId);
      if (row) return row.kind === "COMPACTION" ? storedCompaction(row) : null;
      const last = rows.at(-1);
      if (!last || rows.length < INHERITED_COMPACTION_PAGE) return null;
      before = { createdAt: last.created_at, checkpointId: last.checkpoint_id };
    }
    return null;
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
