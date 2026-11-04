/**
 * S4-B1 · executors of the two draft tools (DX-126), appended to
 * `aiNativeToolRegistry()` with pin scope DRAFT (`draft_id` must be a pinned
 * DRAFT ref; the shared pin gate refuses otherwise):
 *
 * - `draft.read` (READ_AUTHORIZED): numbered lines of one revision (the head
 *   when absent) from `line_from`, cut by whole lines to `max_chars` (≤ 8 192)
 *   with a `line:<n>` continuation; the card is a `workspace_draft`
 *   READ_RECEIPT that is complete only for a first page that cut nothing.
 * - `draft.propose_change` (PROPOSE_CHANGE, Build only: the catalog refuses it
 *   in Ask with `BUILD_MODE_REQUIRED` before anything runs, Q-07): line edits
 *   on the exact head bytes become a PROPOSED proposal; the card is
 *   `PROPOSAL`. Nothing is applied: apply / reject are the user's clicks.
 *
 * Services are resolved per call through `AI_NATIVE_DRAFT_TOOL_SERVICES`;
 * without them, or with `FEATURE_AI_NATIVE_DRAFTS` off, both tools fail typed
 * and read or write nothing. Model-supplied ids are resolved server-side; an
 * unknown or foreign id is the neutral not-readable failure, never echoed as
 * a link (HF-V1-21).
 *
 * What it never does: take scope from arguments, apply, register or preview,
 * round or reformat source text, or return more than 8 192 characters
 * without saying `truncated`.
 */

import { AiNativeError } from "../ai-native.error";
import type { AiNativeProposalCard, AiNativeReadReceipt } from "../session.contract";
import { AiNativeProposalCardSchema, AiNativeReadReceiptSchema } from "../session.contract";
import { writeBoundedRows, writeBoundedSections, type ToolReaderResolver, type ToolRegistryEntry } from "../gateway/tool-registry";
// Used inside functions only (tools.ts → tool-registry.ts → this file → tools.ts, the read-tools-N pattern).
import { ToolFailure, ToolOutcomeError, type ToolExecutionContext, type ToolExecutionOutput } from "../gateway/tools";
import type { AiNativeProposal } from "./drafts.contract";
import { DraftHeadRegistered, ProposalBaseStale } from "./drafts.errors";
import { splitLines } from "./drafts.logic";
import type { AiNativeDraftsService } from "./drafts.service";
import { DRAFT_TOOL_MAX_CHARS, type DraftProposeChangeArguments, type DraftReadArguments } from "./drafts.tools.args";
import type { AiNativeProposalsService } from "./proposals.service";

/** DI token: `{ drafts, proposals }` for the tool executors (bound in `ai-native.module.ts`). */
export const AI_NATIVE_DRAFT_TOOL_SERVICES = Symbol("AI_NATIVE_DRAFT_TOOL_SERVICES");

export interface AiNativeDraftToolServices {
  drafts: Pick<AiNativeDraftsService, "enabled" | "readForTool">;
  proposals: Pick<AiNativeProposalsService, "propose">;
}

export const DRAFT_TOOLS_NOT_ENABLED_MESSAGE = "Drafts are not enabled in this deployment; nothing was read or proposed.";
export const DRAFT_TOOLS_UNAVAILABLE_MESSAGE = "The drafts service is not available here; nothing was read or proposed.";

function services(readers: ToolReaderResolver): AiNativeDraftToolServices {
  const bound = readers.get<AiNativeDraftToolServices>(AI_NATIVE_DRAFT_TOOL_SERVICES);
  if (!bound) throw new ToolFailure("AI_NATIVE_SESSION_UNAVAILABLE", DRAFT_TOOLS_UNAVAILABLE_MESSAGE);
  if (!bound.drafts.enabled()) throw new ToolFailure("AI_NATIVE_DRAFTS_NOT_ENABLED", DRAFT_TOOLS_NOT_ENABLED_MESSAGE);
  return bound;
}

function actorOf(context: ToolExecutionContext) {
  return { actorUserId: context.actorUserId, workspaceId: context.workspaceId };
}

/** A typed service error becomes a typed tool failure with the same code; 403/404 keep their one neutral message. */
function asToolFailure(error: unknown): never {
  if (error instanceof ToolOutcomeError) throw error;
  if (error instanceof ProposalBaseStale) {
    throw new ToolFailure(error.code, `The draft moved: the head is ${error.head.revision_id} (seq ${error.head.seq}). Read it with draft.read and propose again on that base.`);
  }
  if (error instanceof DraftHeadRegistered) throw new ToolFailure(error.code, "The head of this draft is registered; the user starts a child draft before any change.");
  if (error instanceof AiNativeError && (error.status < 500 || error.status === 503)) throw new ToolFailure(error.code, error.message.slice(0, 500));
  throw error;
}

function receipt(fields: Omit<AiNativeReadReceipt, "kind">): AiNativeReadReceipt {
  const parsed = AiNativeReadReceiptSchema.safeParse({ kind: "READ_RECEIPT", ...fields, complete: fields.complete && !fields.truncated && fields.continuation === null });
  if (!parsed.success) throw new ToolFailure("AI_NATIVE_DRAFTS_INVALID", "The read could not be described; nothing was returned.");
  return parsed.data;
}

async function readDraft(args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const request = args as DraftReadArguments;
  const { drafts } = services(readers);
  let read: Awaited<ReturnType<AiNativeDraftsService["readForTool"]>>;
  try {
    read = await drafts.readForTool(actorOf(context), request.draft_id, request.revision_id);
  } catch (error) {
    asToolFailure(error);
  }
  const { revision, head: headRow } = read;
  const { lines } = splitLines(revision.source_text);
  const from = request.line_from ?? 1;
  if (lines.length > 0 && from > lines.length) {
    throw new ToolFailure("AI_NATIVE_DRAFTS_INVALID", `line_from is past the last line (${lines.length}); nothing was read.`);
  }
  const budget = Math.min(request.max_chars ?? DRAFT_TOOL_MAX_CHARS, DRAFT_TOOL_MAX_CHARS);
  const numbered = lines.slice(from - 1).map((line, index) => `${from + index}\t${line}`);
  const document = (next: number | null) => ({
    draft_id: revision.draft_id,
    revision_id: revision.revision_id,
    seq: revision.seq,
    is_head: revision.revision_id === headRow.revision_id,
    head_revision_id: headRow.revision_id,
    kind: revision.kind,
    source_digest: revision.source_digest,
    binding_digest: revision.binding_digest,
    line_count: lines.length,
    byte_length: revision.byte_length,
    line_from: from,
    next_line_from: next,
    note: "Line numbers are 1-based; draft.propose_change edits name these exact lines on the head revision.",
  });
  const probe = writeBoundedRows(document(lines.length + 1), "lines", numbered, budget);
  const cut = probe.rowsInline < numbered.length;
  const next = cut ? from + probe.rowsInline : null;
  const written = writeBoundedRows(document(next), "lines", numbered.slice(0, probe.rowsInline), budget);
  const truncated = cut || written.truncated;
  const card = receipt({
    operation_id: "aiNativeDraftRevisionGetV1",
    group: "workspace_draft",
    source_kind: "REAL",
    ref: { draft_id: revision.draft_id, revision: revision.revision_id },
    read_at_utc_ms: context.nowUtcMs,
    complete: from === 1 && !truncated,
    continuation: next !== null ? `line:${next}` : null,
    truncated,
    row_count: probe.rowsInline,
  });
  const last = from + probe.rowsInline - 1;
  return {
    content: written.content,
    truncated,
    card,
    summary: lines.length === 0
      ? `Read ${revision.revision_id} (seq ${revision.seq}): the source is empty`
      : `Read lines ${from}–${last} of ${lines.length} of ${revision.revision_id} (seq ${revision.seq}${revision.revision_id === headRow.revision_id ? ", head" : ""})${next ? `; more from line ${next}` : ""}`,
  };
}

function proposalCard(proposal: AiNativeProposal): AiNativeProposalCard {
  return AiNativeProposalCardSchema.parse({
    kind: "PROPOSAL",
    proposal_id: proposal.proposal_id,
    draft_id: proposal.draft_id,
    base_revision_id: proposal.base_revision_id,
    payload_digest: proposal.payload_digest,
    title: proposal.summary.title,
    adds: proposal.summary.adds,
    keeps: proposal.summary.keeps,
    state: proposal.state,
  });
}

async function proposeChange(args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const request = args as DraftProposeChangeArguments;
  const { proposals } = services(readers);
  let outcome: Awaited<ReturnType<AiNativeProposalsService["propose"]>>;
  try {
    outcome = await proposals.propose(actorOf(context), { sessionId: context.sessionId ?? null, taskId: context.taskId ?? null, turnId: context.turnId ?? null }, request);
  } catch (error) {
    asToolFailure(error);
  }
  const { proposal, deduplicated } = outcome;
  const written = writeBoundedSections({
    proposal_id: proposal.proposal_id,
    draft_id: proposal.draft_id,
    base_revision_id: proposal.base_revision_id,
    state: proposal.state,
    derived_stale: proposal.derived_stale,
    deduplicated,
    candidate_digest: proposal.candidate_digest,
    payload_digest: proposal.payload_digest,
    next_step: "Nothing was applied. The user reviews the diff and applies or rejects it; preview and check are separate steps.",
  }, [["summary", proposal.summary], ["edits", proposal.edits.map((edit) => ({ start_line: edit.start_line, end_line: edit.end_line }))],
    ["plot_binding_patch", proposal.plot_binding_patch]], DRAFT_TOOL_MAX_CHARS);
  return {
    content: written.content,
    truncated: written.truncated,
    card: proposalCard(proposal),
    summary: deduplicated
      ? `An identical open proposal ${proposal.proposal_id} already exists on ${proposal.base_revision_id}; nothing new was created`
      : `Proposed "${proposal.summary.title}" on ${proposal.base_revision_id} as ${proposal.proposal_id}; not applied`,
  };
}

/** Registry entries (pin scope DRAFT, checked by the shared gate before the executor runs). */
export const DRAFT_TOOLS: Readonly<Record<string, ToolRegistryEntry>> = Object.freeze({
  "draft.read": { pin: { kind: "DRAFT", argument: "draft_id" }, execute: readDraft },
  "draft.propose_change": { pin: { kind: "DRAFT", argument: "draft_id" }, execute: proposeChange },
});
