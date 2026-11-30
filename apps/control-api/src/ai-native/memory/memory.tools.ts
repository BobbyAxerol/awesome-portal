/**
 * S7-B1 · executors of the agent memory tools (DX-204, DX-206), appended to
 * `aiNativeToolRegistry()`:
 *
 * - `reviews.submit` (PROPOSE_CHANGE, REVIEW task with a bound attempt and no
 *   output only): one finding submission, checks (1)–(5) all-or-nothing,
 *   AGENT / PROPOSED records + one output row; card `MEMORY_PROPOSAL`.
 * - `observations.propose`, `decisions.propose` (PROPOSE_CHANGE, pinned
 *   ALPHA): one PROPOSED record; card `MEMORY_PROPOSAL`.
 * - `profiles.read` (READ_AUTHORIZED, pinned ALPHA): the profile with
 *   tombstones for retracted records; READ_RECEIPT `workspace_profile`.
 * - `readouts.read` (READ_AUTHORIZED, a pinned experiment or run of this
 *   session): the readout; READ_RECEIPT `workspace_readout`.
 * A receipt says `indirect_evidence` when a PRESENT value reached the model,
 * so its exposure row requires review (BR-31).
 *
 * Never tools (HF-V1-09, refused `TOOL_NOT_IN_CATALOG` before anything runs):
 * `decisions.accept`, `decisions.reject`, `records.retract`,
 * `reviews.request`, `observations.create`, `decisions.create`,
 * `capsules.prepare_export`. Services resolve per call through
 * `AI_NATIVE_MEMORY_TOOL_SERVICES`; without them, or with the flag off, the
 * tools fail typed and do nothing.
 */

import { AiNativeError } from "../ai-native.error";
import { causalAdmission } from "../context/context-ledger"; // S12-P16 (F29)
import { writeBoundedSections, type ToolReaderResolver, type ToolRegistryEntry } from "../gateway/tool-registry";
// Used inside functions only (tools.ts → tool-registry.ts → this file → tools.ts, the read-tools-N pattern).
import { ToolFailure, ToolOutcomeError, ToolRefusal, type ToolExecutionContext, type ToolExecutionOutput } from "../gateway/tools";
import type { AiNativeProfileService } from "../profile/profile.service";
import { AI_NATIVE_RECEIPT_RECORD_REFS_MAX, AiNativeReadReceiptSchema, type AiNativeReadReceipt, type AiNativeReceiptRecordRefs } from "../session.contract";
import type { AiNativeMemoryProposalsService, MemoryToolScope } from "./proposals.service";
import type { AiNativeReadoutService } from "./readout.service";
import {
  MEMORY_TOOL_MAX_CHARS,
  type DecisionsProposeArguments,
  type ObservationsProposeArguments,
  type ProfilesReadArguments,
  type ReadoutsReadArguments,
  type ReviewsSubmitArguments,
} from "./memory.tools.args";

/** DI token: `{ proposals, readouts, profiles }` for the memory tool executors (bound in `ai-native.module.ts`). */
export const AI_NATIVE_MEMORY_TOOL_SERVICES = Symbol("AI_NATIVE_MEMORY_TOOL_SERVICES");

export interface AiNativeMemoryToolServices {
  proposals: Pick<AiNativeMemoryProposalsService, "readoutEnabled" | "reviewsEnabled" | "submitReview" | "proposeObservation" | "proposeDecision">;
  readouts: Pick<AiNativeReadoutService, "enabled" | "read">;
  profiles: Pick<AiNativeProfileService, "readForTool">;
}

/** The names the gateway must refuse as tools in every mode (HF-V1-09); none of them is in the catalog. */
export const MEMORY_NEVER_TOOLS = Object.freeze([
  "decisions.accept", "decisions.reject", "records.retract", "reviews.request", "observations.create", "decisions.create", "capsules.prepare_export",
  "assessments.create", // S12-P10
] as const);

const UNAVAILABLE_MESSAGE = "The memory service is not available here; nothing was read or saved.";
const NOT_ENABLED_MESSAGE = "The readout and agent proposals are not enabled in this deployment; nothing was read or saved.";
const PROFILE_CUTOFF_REFUSED_MESSAGE = "Profile records have no data time, so a causal task under a market cutoff does not read them; nothing was read. Switch the session to retrospective to read them.";

function services(readers: ToolReaderResolver): AiNativeMemoryToolServices {
  const bound = readers.get<AiNativeMemoryToolServices>(AI_NATIVE_MEMORY_TOOL_SERVICES);
  if (!bound) throw new ToolFailure("AI_NATIVE_SESSION_UNAVAILABLE", UNAVAILABLE_MESSAGE);
  if (!bound.proposals.readoutEnabled()) throw new ToolFailure("AI_NATIVE_READOUT_NOT_ENABLED", NOT_ENABLED_MESSAGE);
  return bound;
}

function scopeOf(context: ToolExecutionContext): MemoryToolScope {
  if (!context.sessionId || !context.taskId || !context.turnId) throw new ToolFailure("AI_NATIVE_SESSION_UNAVAILABLE", "This tool needs a live agent turn; nothing was saved.");
  return {
    actorUserId: context.actorUserId,
    workspaceId: context.workspaceId,
    sessionId: context.sessionId,
    taskId: context.taskId,
    taskKind: context.taskKind ?? null,
    turnId: context.turnId,
    pinnedRefs: context.pinnedRefs,
    signal: context.signal,
  };
}

/** A typed service error becomes a typed tool failure with the same code (the model sees it and may resubmit). */
function asToolFailure(error: unknown): never {
  if (error instanceof ToolOutcomeError) throw error;
  if (error instanceof AiNativeError && (error.status < 500 || error.status === 503)) throw new ToolFailure(error.code, error.message.slice(0, 500));
  throw error;
}

function receipt(fields: Omit<AiNativeReadReceipt, "kind">): AiNativeReadReceipt {
  const parsed = AiNativeReadReceiptSchema.safeParse({ kind: "READ_RECEIPT", ...fields, complete: fields.complete && !fields.truncated && fields.continuation === null });
  if (!parsed.success) throw new ToolFailure("AI_NATIVE_PROFILE_INVALID", "The read could not be described; nothing was returned.");
  return parsed.data;
}

type RecordDelivery = AiNativeReceiptRecordRefs["items"][number]["delivery"];
const RECORD_KINDS = new Set(["OBSERVATION", "ASSESSMENT", "DECISION"]);

/**
 * A3-H (C1, A3 §8.5): the bounded refs of the profile records one read put in front of the model, in profile order. `deliveryOf`
 * says what the model got of each listed record (null: the record is not named on this receipt). Ids only; nothing here grants a
 * later read, which re-checks the reader's current access.
 */
export function profileRecordRefs(records: ReadonlyArray<Record<string, unknown>>, page: { beyond_page: AiNativeReceiptRecordRefs["beyond_page"]; page_limit: number },
  deliveryOf: (record: Record<string, unknown>) => RecordDelivery | null): AiNativeReceiptRecordRefs {
  const items: AiNativeReceiptRecordRefs["items"] = [];
  for (const record of records) {
    const delivery = deliveryOf(record);
    if (delivery === null || typeof record.record_id !== "string" || !RECORD_KINDS.has(String(record.kind))) continue;
    items.push({ record_id: record.record_id, kind: record.kind as AiNativeReceiptRecordRefs["items"][number]["kind"], delivery });
  }
  // Three kinds of one page each never exceed the bound; a longer list would be a reader defect, refused like any invalid receipt.
  if (items.length > AI_NATIVE_RECEIPT_RECORD_REFS_MAX) throw new ToolFailure("AI_NATIVE_PROFILE_INVALID", "The read could not be described; nothing was returned.");
  return { items, page_limit: page.page_limit, beyond_page: [...page.beyond_page],
    complete: page.beyond_page.length === 0 && !items.some((item) => item.delivery === "NOT_DELIVERED") };
}

/** A3-H (C1): the records that reached the model (a cut section, or a cut head, delivered none of them). */
export const deliveredCount = (refs: AiNativeReceiptRecordRefs) => refs.items.filter((item) => item.delivery !== "NOT_DELIVERED").length;

async function submit(args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const { proposals } = services(readers);
  if (!proposals.reviewsEnabled()) throw new ToolFailure("AI_NATIVE_REVIEWS_NOT_ENABLED", "Reviews are not enabled in this deployment; nothing was saved.");
  const scope = scopeOf(context);
  // Offered only in a REVIEW task (DX-204): elsewhere it is refused before anything is read.
  if (scope.taskKind !== "REVIEW") throw new ToolRefusal("REVIEW_SCOPE_INVALID", "reviews.submit belongs to a review task; nothing was saved.");
  let outcome: Awaited<ReturnType<AiNativeMemoryProposalsService["submitReview"]>>;
  try {
    outcome = await proposals.submitReview(scope, args as ReviewsSubmitArguments);
  } catch (error) {
    asToolFailure(error);
  }
  const written = writeBoundedSections({
    review_id: outcome.review_id,
    record_ids: outcome.record_ids,
    review_status: "PROPOSED",
    prose: "UNVERIFIED",
    next_step: "Every record is a proposal: the user accepts, rejects or retracts it. Keep, limits and the next test are stored as not machine-checked.",
  }, [["checks", outcome.output?.checks ?? []]], MEMORY_TOOL_MAX_CHARS);
  return { content: written.content, truncated: written.truncated, card: outcome.card,
    summary: `Stored the review submission of ${outcome.review_id}: ${outcome.record_ids.length} proposed record(s); prose not machine-checked` };
}

async function proposeObservation(args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const { proposals } = services(readers);
  let outcome: Awaited<ReturnType<AiNativeMemoryProposalsService["proposeObservation"]>>;
  try {
    outcome = await proposals.proposeObservation(scopeOf(context), args as ObservationsProposeArguments);
  } catch (error) {
    asToolFailure(error);
  }
  const written = writeBoundedSections({ record_ids: outcome.record_ids, review_status: "PROPOSED", next_step: "The user records or retracts this proposal." },
    [["checks", outcome.card.checks]], MEMORY_TOOL_MAX_CHARS);
  return { content: written.content, truncated: written.truncated, card: outcome.card, summary: `Proposed observation ${outcome.record_ids[0]}; not recorded until the user acts` };
}

async function proposeDecision(args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const { proposals } = services(readers);
  let outcome: Awaited<ReturnType<AiNativeMemoryProposalsService["proposeDecision"]>>;
  try {
    outcome = await proposals.proposeDecision(scopeOf(context), args as DecisionsProposeArguments);
  } catch (error) {
    asToolFailure(error);
  }
  const written = writeBoundedSections({ record_ids: outcome.record_ids, state: "PROPOSED",
    next_step: "Only the user accepts or rejects a decision, on its card, against the current profile revision." }, [["checks", outcome.card.checks]], MEMORY_TOOL_MAX_CHARS);
  return { content: written.content, truncated: written.truncated, card: outcome.card, summary: `Proposed decision ${outcome.record_ids[0]}; acceptance is the user's` };
}

async function readProfile(args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const { profiles } = services(readers);
  const request = args as ProfilesReadArguments;
  // S12-P16 (F29): the records are notes without a data time: under a bound cutoff the one causal rule refuses them before anything is read.
  const scope = context.evaluationScope;
  if (scope && !causalAdmission({ kind: "NOTE", ref: `profile:${request.alpha_id}`, data_through_utc_ms: null, ids_only: false },
    { mode: scope.mode, causalTask: scope.causal, cutoffUtcMs: scope.cutoffUtcMs ?? null }).admitted) {
    throw new ToolRefusal("AI_NATIVE_ANALYSIS_CUTOFF_REFUSED", PROFILE_CUTOFF_REFUSED_MESSAGE);
  }
  let read: Awaited<ReturnType<AiNativeProfileService["readForTool"]>>;
  try {
    read = await profiles.readForTool({ actorUserId: context.actorUserId }, context.workspaceId, request.alpha_id);
  } catch (error) {
    asToolFailure(error);
  }
  const written = writeBoundedSections({
    alpha_id: request.alpha_id,
    profile_revision: read.profile_revision,
    note: "Retracted records are tombstones without a body. A decision never upgrades a claim; support lives in an assessment with refs.",
  }, [...(read.core ? [["core", read.core] as [string, unknown]] : []) /* S10-B2 (BR-84): the user-approved core idea / invariants first (readout only) */,
    ["records", read.records]], MEMORY_TOOL_MAX_CHARS);
  const truncated = written.truncated || read.truncated;
  // A3-H (C1): a records section left out (or a head cut mid-way) put no record in front of the model.
  const delivered = !written.omitted.includes("records") && (written.omitted.length > 0 || !written.truncated);
  const refs = profileRecordRefs(read.records, read,
    (record) => (!delivered ? "NOT_DELIVERED" : record.retracted === true ? "TOMBSTONE" : "BODY"));
  return {
    content: written.content,
    truncated,
    card: receipt({
      operation_id: "aiNativeProfileGetV1",
      group: "workspace_profile",
      source_kind: "REAL",
      ref: { alpha_id: request.alpha_id, ...(read.profile_revision ? { revision: read.profile_revision } : {}) },
      read_at_utc_ms: context.nowUtcMs,
      complete: !truncated,
      continuation: null,
      truncated,
      // S12-P12 (QE-T063): the records the model read, drawn as "rows" on the receipt card; A3-H (C1): only those that reached it.
      row_count: deliveredCount(refs),
      indirect_evidence: read.present_values,
      record_refs: refs,
    }),
    summary: `Read the profile of ${request.alpha_id} (${deliveredCount(refs)} record(s)${delivered ? "" : `, ${read.records.length} on the page not delivered (tool budget)`}${read.present_values ? ", with present values" : ""})`,
  };
}

async function readReadout(args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const { readouts } = services(readers);
  const request = args as ReadoutsReadArguments;
  const scope = scopeOf(context);
  // Pin discipline (DX-62 extended): a pinned experiment, or a pinned run.
  if (request.experiment_id !== undefined && !scope.pinnedRefs.some((ref) => ref.ref_kind === "EXPERIMENT" && ref.ref === request.experiment_id)) {
    throw new ToolRefusal("TOOL_REF_NOT_PINNED", "Pin the experiment in Context before reading its readout.");
  }
  if (request.experiment_id === undefined && request.run_id !== undefined && !scope.pinnedRefs.some((ref) => ref.ref_kind === "RUN" && ref.ref === request.run_id)) {
    throw new ToolRefusal("TOOL_REF_NOT_PINNED", "Pin the run in Context before reading its readout.");
  }
  let body: Awaited<ReturnType<AiNativeReadoutService["read"]>>["body"];
  try {
    body = (await readouts.read({ actorUserId: scope.actorUserId }, scope.workspaceId, scope.sessionId,
      { experimentId: request.experiment_id, nodeId: request.node_id, runId: request.experiment_id === undefined ? request.run_id : undefined })).body;
  } catch (error) {
    asToolFailure(error);
  }
  const written = writeBoundedSections({
    scope: body.scope,
    selection_source: body.selection_source,
    selection_absence: body.selection_absence,
    question: body.question,
    note: "Counts and node states are stored facts; sourced values passed a Hub check; diagnosis rows are deterministic; mechanism and counter-evidence are yours to argue, never verified.",
  }, [["ran", body.ran], ["diagnosis", body.diagnosis], ["limits", body.limits], ["sourced", body.sourced], ["comparisons", body.comparisons],
    ["exposure", body.exposure], ["review", { state: body.review.state, review_id: body.review.review_id, budget: body.review.budget }]], MEMORY_TOOL_MAX_CHARS);
  const truncated = written.truncated || !body.complete;
  const runId = body.scope.run_ids.length === 1 ? body.scope.run_ids[0] : undefined;
  return {
    content: written.content,
    truncated,
    card: receipt({
      operation_id: "aiNativeReadoutGetV1",
      group: "workspace_readout",
      source_kind: body.source_kind === "FIXTURE" ? "FIXTURE" : "REAL",
      ref: { ...(body.scope.experiment_id ? { experiment_id: body.scope.experiment_id } : {}), ...(body.scope.plan_revision_id ? { revision: body.scope.plan_revision_id } : {}),
        ...(runId ? { run_id: runId } : {}) },
      read_at_utc_ms: body.as_of_utc_ms,
      complete: !truncated,
      continuation: null,
      truncated,
      indirect_evidence: body.sourced.length > 0,
    }),
    summary: `Read the readout of ${body.scope.experiment_id ?? body.scope.run_ids[0] ?? "this session"} (review ${body.review.state}); no upstream was read`,
  };
}

/** Registry entries: alpha tools need the pinned ALPHA; submit and readouts.read check their own scope. */
export const MEMORY_TOOLS: Readonly<Record<string, ToolRegistryEntry>> = Object.freeze({
  "reviews.submit": { pin: { kind: "WORKSPACE" }, execute: submit },
  "observations.propose": { pin: { kind: "ALPHA", argument: "alpha_id" }, execute: proposeObservation },
  "decisions.propose": { pin: { kind: "ALPHA", argument: "alpha_id" }, execute: proposeDecision },
  "profiles.read": { pin: { kind: "ALPHA", argument: "alpha_id" }, execute: readProfile },
  "readouts.read": { pin: { kind: "WORKSPACE" }, execute: readReadout },
});
