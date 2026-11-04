/**
 * S5-B1 · executors of the two experiment tools (DX-153), appended to
 * `aiNativeToolRegistry()`:
 *
 * - `experiments.prepare` (PREPARE_EXPERIMENT, Ask + Build, pin scope
 *   WORKSPACE plus the executor's own pin checks: the source alpha must be a
 *   pinned ALPHA ref, a source draft a pinned DRAFT ref, an existing
 *   experiment a pinned EXPERIMENT ref): writes a DRAFT plan revision with
 *   scope-only facts (eligibility digest, S4 registration lookup) and
 *   persists an `EXPERIMENT_PLAN` card. It never compiles (compile reads the
 *   atlas and the dataset catalog with the user's session: `Check plan`,
 *   BR-64), approves or dispatches.
 * - `experiments.read` (READ_AUTHORIZED, pin EXPERIMENT): plan / approval /
 *   command / run-link facts from the database as a `workspace_experiment`
 *   READ_RECEIPT; the run link is reported as stored (no upstream read here).
 *
 * Not tools, ever (HF-V1-09): compile, `experiments.approve`
 * (APPROVE_DISPATCH `NEVER_SELF_GRANTED`), `commands.reconcile`,
 * `commands.retry_dispatch`; the gateway refuses such a name before anything
 * runs. Services are resolved per call through
 * `AI_NATIVE_EXPERIMENT_TOOL_SERVICES`; without them, or with
 * `FEATURE_AI_NATIVE_EXPERIMENTS` off, both tools fail typed and do nothing.
 *
 * What it never does: take scope from arguments, put a metric, an href or an
 * upstream run id in a card (HF-V1-21), echo an unresolved id as a link, or
 * return more than 8 192 characters without saying `truncated`.
 *
 * S6-B1 (DX-185): `experiments.prepare` also takes a batch (DRAFT only);
 * `experiments.steer` and `experiments.review_remaining` (PREPARE_EXPERIMENT,
 * pin EXPERIMENT) write a DRAFT derived revision over the head the agent read
 * (card `EXPERIMENT_PLAN`, kind BATCH); `experiments.read` adds node states,
 * counts, the dispatch control and pacing receipts. Never tools: approve,
 * `experiments.dispatch_remaining`, pause / resume, `approvals.revoke`,
 * `research.cancel_run`, reconcile, retry.
 */

import { AiNativeError } from "../ai-native.error";
import type { AiNativeContextRef, AiNativeExperimentPlanCard, AiNativeReadReceipt } from "../session.contract";
import { AiNativeExperimentPlanCardSchema, AiNativeReadReceiptSchema } from "../session.contract";
import { TOOL_EXPERIMENT_PIN_MESSAGE, writeBoundedSections, type ToolReaderResolver, type ToolRegistryEntry } from "../gateway/tool-registry";
// Used inside functions only (tools.ts → tool-registry.ts → this file → tools.ts, the read-tools-N pattern).
import { ToolFailure, ToolOutcomeError, ToolRefusal, type ToolExecutionContext, type ToolExecutionOutput } from "../gateway/tools";
import type { AiNativeExperimentCompileService } from "./compile.service";
import { planCardLines } from "./compiler";
import type { AiNativeBatchSpec, AiNativePlanRevision, AiNativeProbeSpec } from "./experiments.contract";
import { PlanHeadConflict } from "./experiments.errors";
import { normalizeBatchSpec, normalizeProbeSpec, type AiNativeExperimentsService } from "./experiments.service";
import { EXPERIMENT_TOOL_MAX_CHARS, type ExperimentsPrepareArguments, type ExperimentsReadArguments } from "./experiments.tools.args";
// S6-B1 (DX-185)
import { batchPlanCardLines } from "./batch-compiler";
import type { ExperimentsReviewRemainingArguments, ExperimentsSteerArguments } from "./experiments.tools.args";

/** DI token: `{ experiments, sources }` for the tool executors (bound in `ai-native.module.ts`). */
export const AI_NATIVE_EXPERIMENT_TOOL_SERVICES = Symbol("AI_NATIVE_EXPERIMENT_TOOL_SERVICES");

export interface AiNativeExperimentToolServices {
  experiments: Pick<AiNativeExperimentsService, "enabled" | "prepareDraft" | "readForTool">
    /* S6-B1 (DX-185) */ & Partial<Pick<AiNativeExperimentsService, "batchEnabled" | "batchMaxNodes" | "deriveDraft">>;
  sources: Pick<AiNativeExperimentCompileService, "agentSource">;
}

export const EXPERIMENT_TOOLS_NOT_ENABLED_MESSAGE = "Experiments are not enabled in this deployment; nothing was prepared or read.";
export const EXPERIMENT_TOOLS_UNAVAILABLE_MESSAGE = "The experiments service is not available here; nothing was prepared or read.";

function services(readers: ToolReaderResolver): AiNativeExperimentToolServices {
  const bound = readers.get<AiNativeExperimentToolServices>(AI_NATIVE_EXPERIMENT_TOOL_SERVICES);
  if (!bound) throw new ToolFailure("AI_NATIVE_SESSION_UNAVAILABLE", EXPERIMENT_TOOLS_UNAVAILABLE_MESSAGE);
  if (!bound.experiments.enabled()) throw new ToolFailure("AI_NATIVE_EXPERIMENTS_NOT_ENABLED", EXPERIMENT_TOOLS_NOT_ENABLED_MESSAGE);
  return bound;
}

function actorOf(context: ToolExecutionContext) {
  return { actorUserId: context.actorUserId, workspaceId: context.workspaceId };
}

function pinned(refs: readonly AiNativeContextRef[], kind: AiNativeContextRef["ref_kind"], value: string): boolean {
  return refs.some((ref) => ref.ref_kind === kind && ref.ref === value);
}

/** A typed service error becomes a typed tool failure with the same code; 403/404 keep their one neutral message. */
function asToolFailure(error: unknown): never {
  if (error instanceof ToolOutcomeError) throw error;
  if (error instanceof PlanHeadConflict) {
    throw new ToolFailure(error.code, `The experiment has a newer plan revision${error.currentHeadPlanRevisionId ? ` (${error.currentHeadPlanRevisionId})` : ""}; read it with experiments.read and revise that one.`);
  }
  if (error instanceof AiNativeError && (error.status < 500 || error.status === 503)) throw new ToolFailure(error.code, error.message.slice(0, 500));
  throw error;
}

function planCard(plan: AiNativePlanRevision, question: string): AiNativeExperimentPlanCard {
  // S6-B1 (DX-185): a batch card says BATCH and the derivation it shows (no metric, no href).
  if ("kind" in plan.spec) return batchPlanCard(plan, plan.spec, question);
  const lines = planCardLines(plan.spec, plan.compilation_status);
  return AiNativeExperimentPlanCardSchema.parse({
    kind: "EXPERIMENT_PLAN",
    experiment_id: plan.experiment_id,
    plan_revision_id: plan.plan_revision_id,
    compilation_status: plan.compilation_status,
    question,
    keeps: lines.keeps,
    changes: lines.changes,
    will_run: lines.will_run,
    counts: { planned_nodes: 1, new_runs: plan.budget.new_runs, reused_runs: plan.budget.reused_runs },
    runtime: plan.runtime,
  });
}

function batchPlanCard(plan: AiNativePlanRevision, spec: AiNativeBatchSpec, question: string): AiNativeExperimentPlanCard {
  const lines = batchPlanCardLines(spec, plan.compilation_status, plan.budget);
  return AiNativeExperimentPlanCardSchema.parse({
    kind: "EXPERIMENT_PLAN",
    experiment_id: plan.experiment_id,
    plan_revision_id: plan.plan_revision_id,
    compilation_status: plan.compilation_status,
    question,
    keeps: lines.keeps,
    changes: lines.changes,
    will_run: lines.will_run,
    counts: { planned_nodes: spec.configs.length * spec.window_sets.length, new_runs: plan.budget.new_runs, reused_runs: plan.budget.reused_runs },
    runtime: plan.runtime,
    kind_detail: "BATCH",
    steer: spec.derive_from ? { mode: spec.derive_from.mode, from_plan_revision_id: spec.derive_from.plan_revision_id, node_keys: spec.derive_from.node_keys } : null,
  });
}

/** S6-B1: the batch tools need the batch flag (404-equivalent typed failure when off). */
function batchServices(readers: ToolReaderResolver): AiNativeExperimentToolServices {
  const bound = services(readers);
  if (!bound.experiments.batchEnabled?.()) throw new ToolFailure("AI_NATIVE_BATCH_NOT_ENABLED", "Batch experiments are not enabled in this deployment; nothing was prepared.");
  return bound;
}

async function prepare(args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const request = args as ExperimentsPrepareArguments;
  const { experiments, sources } = request.batch ? batchServices(readers) : services(readers);
  if (!context.taskId || !context.turnId) throw new ToolFailure("AI_NATIVE_SESSION_UNAVAILABLE", "This tool needs a live agent turn; nothing was prepared.");
  // Pin discipline (DX-62 extended): the model writes only about what the user pinned (S6-B1: every batch config's source too).
  for (const source of request.batch ? request.batch.configs.map((config) => config.source) : request.source ? [request.source] : []) {
    if ("alpha_id" in source && !pinned(context.pinnedRefs, "ALPHA", source.alpha_id)) {
      throw new ToolRefusal("TOOL_REF_NOT_PINNED", "Pin the alpha in Context before preparing an experiment on it.");
    }
    if ("draft_id" in source && !pinned(context.pinnedRefs, "DRAFT", source.draft_id)) {
      throw new ToolRefusal("TOOL_REF_NOT_PINNED", "Pin the draft in Context before preparing an experiment on it.");
    }
  }
  if (request.experiment_id !== undefined && !pinned(context.pinnedRefs, "EXPERIMENT", request.experiment_id)) {
    throw new ToolRefusal("TOOL_REF_NOT_PINNED", TOOL_EXPERIMENT_PIN_MESSAGE);
  }
  let outcome: Awaited<ReturnType<AiNativeExperimentsService["prepareDraft"]>>;
  try {
    let spec: AiNativeProbeSpec | AiNativeBatchSpec;
    if (request.batch) {
      const batch = request.batch;
      const configs = [];
      for (const config of batch.configs) {
        configs.push({ config_key: config.config_key, source: await sources.agentSource(actorOf(context), config.source), pins: config.pins ?? {}, label: config.label ?? null });
      }
      spec = normalizeBatchSpec({ kind: "FIXED_WINDOW_BATCH", data: request.data ?? null, random_seed: request.random_seed ?? null, configs, window_sets: batch.window_sets,
        baseline_config_key: batch.baseline_config_key ?? null, reuse: batch.reuse ?? [], dispatch_order: batch.dispatch_order ?? null, derive_from: null },
        experiments.batchMaxNodes?.() ?? 9);
    } else {
      const source = await sources.agentSource(actorOf(context), request.source!);
      spec = normalizeProbeSpec({
        source,
        data: request.data ?? null,
        windows: request.windows ?? null,
        pins: request.pins ?? {},
        random_seed: request.random_seed ?? null,
        baseline_run_id: request.baseline_run_id ?? null,
      });
    }
    outcome = await experiments.prepareDraft(actorOf(context), { sessionId: context.sessionId ?? null, taskId: context.taskId, turnId: context.turnId }, {
      experimentId: request.experiment_id ?? null,
      question: request.question,
      hypothesis: request.hypothesis ?? null,
      spec,
      supersedes: request.supersedes_plan_revision_id ?? null,
    });
  } catch (error) {
    asToolFailure(error);
  }
  const { experiment, plan, created } = outcome;
  const written = writeBoundedSections({
    experiment_id: experiment.experiment_id,
    plan_revision_id: plan.plan_revision_id,
    seq: plan.seq,
    compilation_status: plan.compilation_status,
    created_experiment: created,
    runtime: plan.runtime,
    next_step: "Nothing was compiled, approved or run. The user clicks Check plan to compile it on their session; approving it is a separate click.",
  }, "kind" in plan.spec
    ? [["configs", plan.spec.configs], ["window_sets", plan.spec.window_sets], ["data", plan.spec.data], ["random_seed", plan.spec.random_seed],
      ["baseline_config_key", plan.spec.baseline_config_key], ["reuse", plan.spec.reuse], ["budget", plan.budget]]
    : [["source", plan.spec.source], ["data", plan.spec.data], ["windows", plan.spec.windows], ["pins", plan.spec.pins],
      ["random_seed", plan.spec.random_seed], ["baseline_run_id", plan.spec.baseline_run_id]], EXPERIMENT_TOOL_MAX_CHARS);
  return {
    content: written.content,
    truncated: written.truncated,
    card: planCard(plan, experiment.question),
    summary: `${created ? "Started" : "Revised"} experiment ${experiment.experiment_id} with DRAFT plan ${plan.plan_revision_id} (seq ${plan.seq}); not compiled, not approved`,
  };
}

function receipt(fields: Omit<AiNativeReadReceipt, "kind">): AiNativeReadReceipt {
  const parsed = AiNativeReadReceiptSchema.safeParse({ kind: "READ_RECEIPT", ...fields, complete: fields.complete && !fields.truncated && fields.continuation === null });
  if (!parsed.success) throw new ToolFailure("AI_NATIVE_EXPERIMENTS_INVALID", "The read could not be described; nothing was returned.");
  return parsed.data;
}

async function read(args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const request = args as ExperimentsReadArguments;
  const { experiments } = services(readers);
  let facts: Awaited<ReturnType<AiNativeExperimentsService["readForTool"]>>;
  try {
    facts = await experiments.readForTool(actorOf(context), request.experiment_id, request.plan_revision_id, request.command_id);
  } catch (error) {
    asToolFailure(error);
  }
  const { experiment, plan, approval, command, batch } = facts;
  const written = writeBoundedSections({
    experiment_id: experiment.experiment_id,
    question: experiment.question,
    head_plan_revision_id: experiment.head_plan_revision_id,
    probe_allowance: facts.probe_allowance,
    note: "A plan is not a run. A run exists only when the command is ADMITTED with a run_id from the run authority; evidence readiness is read live on Run Progress.",
  }, [
    ["command", command ? { command_id: command.command_id, state: command.state, run_id: command.run_id, link_verified: command.link_verified,
      reason_code: command.reason_code, retry_class: command.retry_class, retry_after_seconds: command.retry_after_seconds } : null],
    ["approval", approval ? { approval_id: approval.approval_id, effective: approval.effective, expires_at_utc_ms: approval.expires_at_utc_ms } : null],
    /* A3 W2D (A3 §7.6): the runs recorded as this experiment's full verification (CLONE_OF the probe run); their evidence is read with
       research.read_search / read_freeze / read_evidence in the recorded lane, never assumed. The section is absent when none is recorded. */
    ...(facts.full_verifications.length > 0 ? [["full_verifications", facts.full_verifications.map((row) => ({ run_id: row.run_id, parent_run_id: row.parent_run_id,
      relation: row.relation, plan_revision_id: row.plan_revision_id, node_id: row.node_id, lane: row.lane, protocol: row.protocol,
      recorded_at_utc_ms: row.recorded_at_utc_ms }))] as const] : []),
    ["plan", plan ? { plan_revision_id: plan.plan_revision_id, seq: plan.seq, compilation_status: plan.compilation_status, derived: plan.derived,
      missing: plan.missing, refusals: plan.refusals, execution_manifest_digest: plan.execution_manifest_digest,
      nodes: plan.nodes.map((node) => ({ node_id: node.node_id, profile_id: node.profile_id, requested_spec_digest: node.requested_spec_digest })),
      comparability: plan.comparability, comparability_absence_reason: plan.comparability_absence_reason } : null],
    // S6-B1 (DX-185): node states (derived), counts that sum to planned, the dispatch control, the task state and the newest pacing receipts.
    ["batch", batch ? {
      counts: batch.view.counts,
      dispatch_control: batch.view.dispatch_control,
      task_state: batch.view.task_state,
      task_reason_code: batch.view.task_reason_code,
      nodes: batch.view.views.map((node) => ({ node_id: node.node_id, node_key: node.node_key, disposition: node.disposition ?? "EXECUTE", dispatch_order: node.dispatch_order ?? 1,
        state: node.state, reason_code: node.reason_code, command_id: node.command?.command_id ?? null, run_id: node.command?.run_id ?? node.reuse?.run_id ?? null,
        reuse_outcome: node.reuse?.verification.outcome ?? null, skip_reason: node.skip_reason ?? null })),
      pacing: batch.pacing.map((row) => ({ node_id: row.node_id, decision: row.decision, reason_code: row.reason_code, limit: row.active_limit, at_utc_ms: row.at_utc_ms })),
    } : null],
    ["spec", plan?.spec ?? null],
  ], EXPERIMENT_TOOL_MAX_CHARS);
  const card = receipt({
    operation_id: "aiNativeExperimentGetV1",
    group: "workspace_experiment",
    source_kind: plan?.runtime === "FIXTURE" ? "FIXTURE" : "REAL",
    ref: {
      experiment_id: experiment.experiment_id,
      ...(plan ? { revision: plan.plan_revision_id } : {}),
      ...(command?.run_id ? { run_id: command.run_id } : {}),
    },
    read_at_utc_ms: facts.read_at_utc_ms,
    complete: !written.truncated,
    continuation: null,
    truncated: written.truncated,
  });
  return {
    content: written.content,
    truncated: written.truncated,
    card,
    summary: plan
      ? `Read ${experiment.experiment_id} plan ${plan.plan_revision_id} (${plan.compilation_status}${command ? `, command ${command.state}` : ", no command"}); no run was read`
      : `Read ${experiment.experiment_id}: no plan revision yet`,
  };
}

// ------------------------------------------------------------------ S6-B1 (DX-185)

async function derive(context: ToolExecutionContext, readers: ToolReaderResolver, input: { experimentId: string; supersedes: string;
  mode: "STEER_ONLY" | "STEER_FIRST" | "STEER_CHEAPEST_ONLY" | "STEER_CHEAPEST_FIRST" | "REMAINING"; nodeKeys: string[] | null }): Promise<ToolExecutionOutput> {
  const { experiments } = batchServices(readers);
  if (!context.taskId || !context.turnId) throw new ToolFailure("AI_NATIVE_SESSION_UNAVAILABLE", "This tool needs a live agent turn; nothing was prepared.");
  if (!experiments.deriveDraft) throw new ToolFailure("AI_NATIVE_SESSION_UNAVAILABLE", EXPERIMENT_TOOLS_UNAVAILABLE_MESSAGE);
  let plan: AiNativePlanRevision;
  let question: string;
  try {
    plan = (await experiments.deriveDraft(actorOf(context), { sessionId: context.sessionId ?? null, taskId: context.taskId, turnId: context.turnId }, input)).plan;
    question = (await experiments.readForTool(actorOf(context), input.experimentId, plan.plan_revision_id, undefined)).experiment.question;
  } catch (error) {
    asToolFailure(error);
  }
  const spec = plan.spec as AiNativeBatchSpec;
  const written = writeBoundedSections({
    experiment_id: plan.experiment_id,
    plan_revision_id: plan.plan_revision_id,
    seq: plan.seq,
    compilation_status: plan.compilation_status,
    derived_from: spec.derive_from,
    runtime: plan.runtime,
    next_step: "Nothing was compiled, approved or run. The user clicks Check plan to compile it; a new approval is needed before anything is dispatched.",
  }, [["budget", plan.budget], ["window_sets", spec.window_sets.map((row) => row.window_key)], ["configs", spec.configs.map((row) => row.config_key)]], EXPERIMENT_TOOL_MAX_CHARS);
  return {
    content: written.content,
    truncated: written.truncated,
    card: planCard(plan, question),
    summary: `Prepared DRAFT ${input.mode === "REMAINING" ? "remaining plan" : "steer"} ${plan.plan_revision_id} of ${plan.experiment_id}; not compiled, not approved`,
  };
}

async function steer(args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const request = args as ExperimentsSteerArguments;
  const mode = ({ CHEAPEST_ONLY: "STEER_CHEAPEST_ONLY", CHEAPEST_FIRST: "STEER_CHEAPEST_FIRST", ONLY: "STEER_ONLY", FIRST: "STEER_FIRST" } as const)[request.steer.kind];
  return derive(context, readers, { experimentId: request.experiment_id, supersedes: request.supersedes_plan_revision_id, mode,
    nodeKeys: "node_keys" in request.steer ? request.steer.node_keys : null });
}

async function reviewRemaining(args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const request = args as ExperimentsReviewRemainingArguments;
  return derive(context, readers, { experimentId: request.experiment_id, supersedes: request.supersedes_plan_revision_id, mode: "REMAINING",
    nodeKeys: request.node_keys ?? null });
}

/** Registry entries: prepare is workspace-scoped with its own pin checks; read needs the pinned EXPERIMENT. */
export const EXPERIMENT_TOOLS: Readonly<Record<string, ToolRegistryEntry>> = Object.freeze({
  "experiments.prepare": { pin: { kind: "WORKSPACE" }, execute: prepare },
  "experiments.read": { pin: { kind: "EXPERIMENT", argument: "experiment_id" }, execute: read },
  // S6-B1 (DX-185): DRAFT derived revisions of a pinned batch experiment.
  "experiments.steer": { pin: { kind: "EXPERIMENT", argument: "experiment_id" }, execute: steer },
  "experiments.review_remaining": { pin: { kind: "EXPERIMENT", argument: "experiment_id" }, execute: reviewRemaining },
});
