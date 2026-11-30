/**
 * S11-K1 (A: §4.2, R1) · executor of `research.diagnose` (READ_AUTHORIZED,
 * pinned ALPHA, context v1 ANALYSIS / EXPERIMENT / REVIEW subsets).
 *
 * It reads what the model could read anyway, through the same services and
 * the same scope rules: the alpha's profile as `profiles.read` reads it
 * (tombstones, approved core, the S11-K1 hypotheses projection) and, when an
 * experiment is named, that pinned experiment's readout as `readouts.read`
 * reads it. Then it runs the reasoning pipeline (`context/diagnose.ts`) and
 * returns the scope, the retrieval plan (failed / rejected / contradicting
 * evidence always included, each step marked offered or not in this task),
 * the comparability of the compiled comparisons, the evidence pack and
 * verdict of each stored hypothesis, the rivals and the context pack.
 *
 * The gateway has already checked the catalog, the mode, the task kind, the
 * attempt's recorded subset and the deployment flags; this executor checks
 * again what it depends on (the readout services and flag, context v1, the
 * task kind, the experiment pin) and refuses typed before reading anything.
 * The READ_RECEIPT names the profile read (`aiNativeProfileGetV1`), so the
 * exposure ledger records that the alpha's profile reached the model.
 *
 * What it never does: write, record a finding or a decision, start or read a
 * run upstream, read another session's readout, or return a value
 * (`indirect_evidence` stays false: ids, statuses and stances only).
 */

import { AiNativeError } from "../ai-native.error";
import { diagnose } from "../context/diagnose";
import { AI_NATIVE_MEMORY_TOOL_SERVICES, deliveredCount, profileRecordRefs, type AiNativeMemoryToolServices } from "../memory/memory.tools";
import { MEMORY_TOOL_MAX_CHARS } from "../memory/memory.tools.args";
import { AiNativeReadReceiptSchema } from "../session.contract";
import type { ResearchDiagnoseArguments } from "./diagnose.args";
import { readViewsEnabled, READ_VIEW_NOT_ENABLED_CODE } from "./read-gate";
import { AI_NATIVE_TOOL_CATALOG, toolOfferedInTask } from "./policy";
import { writeBoundedSections, type ToolReaderResolver, type ToolRegistryEntry } from "./tool-registry";
// Used inside functions only (tools.ts → tool-registry.ts → this file → tools.ts, the read-tools-N pattern).
import { ToolFailure, ToolOutcomeError, ToolRefusal, type ToolExecutionContext, type ToolExecutionOutput } from "./tools";

export const RESEARCH_DIAGNOSE_TOOL = "research.diagnose";

function asToolFailure(error: unknown): never {
  if (error instanceof ToolOutcomeError) throw error;
  if (error instanceof AiNativeError && (error.status < 500 || error.status === 503)) throw new ToolFailure(error.code, error.message.slice(0, 500));
  throw error;
}

async function researchDiagnose(raw: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const args = raw as ResearchDiagnoseArguments;
  // Re-checked here (DX-304): the services, the readout flag, context v1, the task kind and the experiment pin.
  const services = readers.get<AiNativeMemoryToolServices>(AI_NATIVE_MEMORY_TOOL_SERVICES);
  if (!services) throw new ToolFailure("AI_NATIVE_SESSION_UNAVAILABLE", "The memory service is not available here; nothing was read.");
  if (!services.proposals.readoutEnabled()) throw new ToolFailure("AI_NATIVE_READOUT_NOT_ENABLED", "The readout is not enabled in this deployment; nothing was read.");
  if (!readViewsEnabled(readers)) throw new ToolFailure(READ_VIEW_NOT_ENABLED_CODE, "This read is not enabled in this deployment (FEATURE_AI_NATIVE_CONTEXT_V1 off); nothing was read.");
  const kinds = AI_NATIVE_TOOL_CATALOG.find((tool) => tool.name === RESEARCH_DIAGNOSE_TOOL)?.task_kinds ?? [];
  const taskKind = context.taskKind ?? null;
  if (taskKind === null || !kinds.includes(taskKind)) throw new ToolRefusal("TOOL_NOT_IN_TASK_KIND", "This tool is not offered in this kind of task; nothing was read.");
  if (!context.sessionId) throw new ToolFailure("AI_NATIVE_SESSION_UNAVAILABLE", "This tool needs a live agent turn; nothing was read.");
  if (args.experiment_id !== undefined && !context.pinnedRefs.some((ref) => ref.ref_kind === "EXPERIMENT" && ref.ref === args.experiment_id)) {
    throw new ToolRefusal("TOOL_REF_NOT_PINNED", "Pin the experiment in Context before diagnosing its readout.");
  }

  let profile: Awaited<ReturnType<AiNativeMemoryToolServices["profiles"]["readForTool"]>>;
  let readout: Awaited<ReturnType<AiNativeMemoryToolServices["readouts"]["read"]>>["body"] | null = null;
  try {
    profile = await services.profiles.readForTool({ actorUserId: context.actorUserId }, context.workspaceId, args.alpha_id);
    if (args.experiment_id !== undefined) {
      readout = (await services.readouts.read({ actorUserId: context.actorUserId }, context.workspaceId, context.sessionId, { experimentId: args.experiment_id })).body;
    }
  } catch (error) {
    asToolFailure(error);
  }
  const ran = readout && "nodes" in readout.ran ? readout.ran.nodes : [];
  const document = diagnose({
    intent: args.intent,
    alphaId: args.alpha_id,
    runIds: args.run_ids ?? [],
    baselineRunId: args.baseline_run_id ?? null,
    pinnedRefs: context.pinnedRefs,
    taskKind,
    offered: (tool) => toolOfferedInTask(taskKind, tool),
    profile: { records: profile.records, hypotheses: profile.hypotheses ?? null, truncated: profile.truncated },
    readout: readout ? { nodes: ran.map((node) => ({ node_id: node.node_id, state: node.state, run_id: node.run_id, skip_reason: node.skip_reason ?? null })),
      comparisons: readout.comparisons } : null,
    hypothesisId: args.hypothesis_id ?? null,
    core: profile.core ?? null, // A3-H (§8.6): what a next test keeps unchanged
  });
  const written = writeBoundedSections({
    schema_version: document.schema_version,
    intent: document.intent,
    question: document.question,
    note: "A verdict here is the pack's reading, not a recorded assessment: propose findings with observations.propose / decisions.propose (reviews.submit in a review); the user records them. UNTESTED or PENDING is never false; a test not run for budget refutes nothing.",
  }, [["hypotheses", document.hypotheses], ["retrieval", document.retrieval], ["comparability", document.comparability], ["context", document.context],
    ["rivals", document.rivals], ...(document.test_frames ? [["test_frames", document.test_frames] as [string, unknown]] : []), ["scope", document.scope], ["other_questions", document.other_questions], ["profile_truncated", document.profile_truncated]], MEMORY_TOOL_MAX_CHARS);
  const truncated = written.truncated || profile.truncated;
  // A3-H (C1, A3 §8.5): the profile records the document cites, per section; a cited id the budget left out is NOT_DELIVERED.
  const cited = new Map<string, string[]>([
    ["hypotheses", document.hypotheses.flatMap((item) => [item.hypothesis_id, ...("items" in item ? [...item.items.map((entry) => entry.ref), ...item.excluded.map((entry) => entry.ref)] : [])])],
    ["context", document.context.items.map((item) => item.ref)],
    ["rivals", document.rivals.flatMap((rival) => [rival.of_hypothesis_id, rival.assessed_hypothesis_id].filter((id): id is string => typeof id === "string"))],
  ]);
  const headWhole = written.omitted.length > 0 || !written.truncated;
  const delivered = new Set([...cited].filter(([section]) => headWhole && !written.omitted.includes(section)).flatMap(([, ids]) => ids));
  const named = new Set([...cited.values()].flat());
  const refs = profileRecordRefs(profile.records, profile,
    (record) => (!named.has(String(record.record_id)) ? null : delivered.has(String(record.record_id)) ? "ID_ONLY" : "NOT_DELIVERED"));
  const card = AiNativeReadReceiptSchema.safeParse({
    kind: "READ_RECEIPT",
    operation_id: "aiNativeProfileGetV1",
    group: "workspace_profile",
    source_kind: "REAL",
    ref: { alpha_id: args.alpha_id, ...(profile.profile_revision ? { revision: profile.profile_revision } : {}) },
    read_at_utc_ms: context.nowUtcMs,
    complete: !truncated,
    continuation: null,
    truncated,
    row_count: deliveredCount(refs),
    indirect_evidence: false,
    record_refs: refs,
  });
  if (!card.success) throw new ToolFailure("AI_NATIVE_PROFILE_INVALID", "The read could not be described; nothing was returned.");
  const counted = document.hypotheses.filter((item) => "verdict" in item).length;
  return {
    content: written.content,
    truncated,
    card: card.data,
    summary: `Planned ${args.intent} for ${args.alpha_id}: ${document.retrieval.steps.length} retrieval steps, ${counted} hypothesis pack(s); nothing recorded`,
  };
}

/** S11-K1 registry entry, spread after the S10-C1 entries in `aiNativeToolRegistry()`. */
export const DIAGNOSE_TOOLS: Readonly<Record<string, ToolRegistryEntry>> = Object.freeze({
  [RESEARCH_DIAGNOSE_TOOL]: { pin: { kind: "ALPHA", argument: "alpha_id" }, execute: researchDiagnose },
});
