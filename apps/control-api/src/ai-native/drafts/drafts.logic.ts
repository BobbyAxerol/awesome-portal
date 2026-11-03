/**
 * S4-B1 pure draft logic shared by the services, the tools and the tests:
 * source digests and line accounting, DX-114 line edits on exact bytes, the
 * DX-117 plot binding (normalisation, digest without presentation), the
 * DX-114 payload digest, keyset cursors, and the public projections of rows
 * (revision header, draft, proposal with its derived STALE).
 *
 * What it never does: touch storage, read a clock, guess a missing state,
 * repair a malformed edit (a bad edit is refused, never clamped), or treat a
 * colour change as a binding change.
 */

import { createHash } from "node:crypto";

import { z } from "zod";

import { AiNativeError } from "../ai-native.error";
import { sha256Digest } from "../context/canonical";
import {
  AI_NATIVE_DRAFT_LIMITS,
  type AiNativeDraft,
  type AiNativeDraftRegistrationState,
  type AiNativeDraftRevision,
  type AiNativeDraftRevisionHeader,
  type AiNativePlotBinding,
  type AiNativePlotBindingInput,
  type AiNativeProposal,
  type AiNativeProposalDetail,
  type AiNativeProposalEdit,
} from "./drafts.contract";
import type { DraftRow, ProposalRow, ProposalStateRow, RevisionContractSummary, RevisionHeaderRow, RevisionRow } from "./drafts.store";
/* S11-B1 (BR-59) */
import { parseAlphaContract } from "./contract-parse";

// --------------------------------------------------------------- bytes

/** `sha256:` + hex of the exact UTF-8 bytes (the upstream digest is the same hex without the prefix). */
export function sourceDigest(text: string): string {
  return `sha256:${createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex")}`;
}

export function byteLength(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

/** A JS string encodes to UTF-8 losslessly unless it holds a lone surrogate. */
export function isWellFormedUtf8Text(text: string): boolean {
  return Buffer.from(text, "utf8").toString("utf8") === text;
}

/** Lines split on "\n"; one trailing newline terminates the last line and is remembered. */
export function splitLines(text: string): { lines: string[]; finalNewline: boolean } {
  if (text === "") return { lines: [], finalNewline: false };
  const finalNewline = text.endsWith("\n");
  return { lines: (finalNewline ? text.slice(0, -1) : text).split("\n"), finalNewline };
}

export function lineCount(text: string): number {
  return splitLines(text).lines.length;
}

/** 413 above 262 144 bytes, 422 for a lone surrogate; nothing is stored either way. */
export function assertStorableSource(text: string): void {
  if (byteLength(text) > AI_NATIVE_DRAFT_LIMITS.sourceBytesMax) {
    throw new AiNativeError("DRAFT_SOURCE_TOO_LARGE", "The source is larger than 262 144 UTF-8 bytes; nothing was saved.", 413);
  }
  if (!isWellFormedUtf8Text(text)) {
    throw new AiNativeError("DRAFT_SOURCE_NOT_UTF8", "The source is not valid UTF-8 text; nothing was saved.", 422);
  }
}

// --------------------------------------------------------------- edits

function editInvalid(detail: string): AiNativeError {
  return new AiNativeError("PROPOSAL_EDIT_INVALID", `The proposed edits are not valid on the base revision: ${detail}`.slice(0, 1_000), 422);
}

/**
 * Apply DX-114 line edits to the exact base text. Edits are ordered and
 * non-overlapping (each starts after the previous range, and two insertions
 * never share a point); at most 64 hunks and 65 536 replacement bytes; the
 * candidate stays within 262 144 bytes. A trailing newline of the base (or of
 * an empty base) is kept on a non-empty candidate.
 */
export function applyEdits(base: string, edits: readonly AiNativeProposalEdit[]): string {
  if (edits.length === 0) throw editInvalid("no edit");
  if (edits.length > AI_NATIVE_DRAFT_LIMITS.proposalHunksMax) throw editInvalid(`more than ${AI_NATIVE_DRAFT_LIMITS.proposalHunksMax} hunks`);
  const replacementBytes = edits.reduce((total, edit) => total + byteLength(edit.replacement), 0);
  if (replacementBytes > AI_NATIVE_DRAFT_LIMITS.proposalReplacementBytesMax) throw editInvalid("replacements exceed 65 536 bytes");
  const { lines, finalNewline } = splitLines(base);
  const total = lines.length;
  let previous: AiNativeProposalEdit | null = null;
  for (const [index, edit] of edits.entries()) {
    if (edit.start_line < 1 || edit.start_line > total + 1) throw editInvalid(`edit ${index + 1} starts outside 1…${total + 1}`);
    if (edit.end_line < edit.start_line - 1 || edit.end_line > total) throw editInvalid(`edit ${index + 1} ends outside ${edit.start_line - 1}…${total}`);
    if (!isWellFormedUtf8Text(edit.replacement)) throw editInvalid(`edit ${index + 1} is not valid UTF-8 text`);
    if (previous && (edit.start_line <= previous.end_line || edit.start_line <= previous.start_line)) {
      throw editInvalid(`edit ${index + 1} overlaps or precedes edit ${index}`);
    }
    previous = edit;
  }
  const out: string[] = [];
  let cursor = 1;
  for (const edit of edits) {
    while (cursor < edit.start_line) out.push(lines[cursor++ - 1]!);
    const block = edit.replacement === "" ? [] : edit.replacement.replace(/\n$/, "").split("\n");
    out.push(...block);
    cursor = edit.end_line + 1;
  }
  while (cursor <= total) out.push(lines[cursor++ - 1]!);
  const candidate = out.length === 0 ? "" : out.join("\n") + (finalNewline || total === 0 ? "\n" : "");
  if (byteLength(candidate) > AI_NATIVE_DRAFT_LIMITS.sourceBytesMax) throw editInvalid("the candidate exceeds 262 144 bytes");
  return candidate;
}

// -------------------------------------------------------- plot binding

/** The binding every new draft starts with: the entrypoint's signal_notional in pane 1. */
export const DEFAULT_PLOT_BINDING: AiNativePlotBinding = Object.freeze({
  schema_version: "ai_native.plot_binding.v1",
  layers: [{
    layer_id: "target",
    kind: "TARGET_PREVIEW",
    call_site: "entrypoint",
    output_field: "signal_notional",
    pane: 1,
    unit: "notional",
    timestamp_rule: "BAR_CLOSE",
    alignment: "SAME_BAR",
    presentation: { stroke: "series-1", label: "signal_notional" },
  }],
}) as AiNativePlotBinding;

/**
 * DX-117: the entrypoint target layer, and (A3 U-R6, BR-51) a HELPER layer
 * that names a declared helper (`fn` or `Class.method`), output `return`,
 * unit `source` and its exact `helper_args`; the preview worker proves the
 * entrypoint makes that call before it plots anything (a mismatch fails the
 * preview typed). Any other shape is refused typed, never dropped:
 * `BINDING_HELPER_NOT_SUPPORTED` for another output of the entrypoint or a
 * helper layer without arguments.
 */
export function normalizeBinding(input: AiNativePlotBindingInput): AiNativePlotBinding {
  const layers: AiNativePlotBinding["layers"] = [];
  for (const layer of input.layers) {
    const { helper_args: args, ...rest } = layer;
    if (layer.kind === "TARGET_PREVIEW" && layer.call_site === "entrypoint" && layer.output_field === "signal_notional" && layer.unit === "notional" && args === undefined) {
      layers.push({ ...rest, kind: "TARGET_PREVIEW", call_site: "entrypoint", output_field: "signal_notional", unit: "notional" });
      continue;
    }
    if (layer.kind === "HELPER" && layer.layer_id.length <= 25 && layer.call_site !== "entrypoint" && /^[A-Za-z_][A-Za-z0-9_]{0,63}(\.[A-Za-z_][A-Za-z0-9_]{0,63})?$/.test(layer.call_site)
      && layer.output_field === "return" && layer.unit === "source" && args !== undefined) {
      layers.push({ ...rest, kind: "HELPER", call_site: layer.call_site, output_field: "return", unit: "source", helper_args: args });
      continue;
    }
    throw new AiNativeError("BINDING_HELPER_NOT_SUPPORTED",
      "A layer is the entrypoint's signal_notional, or a HELPER layer (layer_id of at most 25 characters) naming a declared helper with output return, unit source and its exact helper_args (BR-51).", 422);
  }
  if (!layers.some((layer) => layer.kind === "TARGET_PREVIEW")) {
    throw new AiNativeError("BINDING_HELPER_NOT_SUPPORTED", "A binding keeps the entrypoint's signal_notional layer; helper layers come next to it.", 422);
  }
  return { schema_version: "ai_native.plot_binding.v1", layers };
}

/** DX-117: every field except `presentation`, so a colour, label or pane-label change never changes it. */
export function bindingDigest(binding: AiNativePlotBinding): string {
  return sha256Digest({
    schema_version: binding.schema_version,
    layers: binding.layers.map(({ presentation: _presentation, ...rest }) => rest),
  });
}

/** DX-114: sha256 of canonical { base_revision_id, base_digest, edits, candidate_digest, plot_binding_patch }. */
export function payloadDigest(input: {
  base_revision_id: string;
  base_digest: string;
  edits: readonly AiNativeProposalEdit[];
  candidate_digest: string;
  plot_binding_patch: AiNativePlotBinding | null;
}): string {
  return sha256Digest({
    base_revision_id: input.base_revision_id,
    base_digest: input.base_digest,
    edits: input.edits.map((edit) => ({ start_line: edit.start_line, end_line: edit.end_line, replacement: edit.replacement })),
    candidate_digest: input.candidate_digest,
    plot_binding_patch: input.plot_binding_patch,
  });
}

// --------------------------------------------------------------- cursors

const CursorSchema = z.object({
  v: z.literal(1),
  k: z.enum(["drafts", "revisions", "proposals"]),
  s: z.string().min(1).max(400),
  t: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  id: z.string().min(1).max(64).optional(),
  q: z.number().int().min(1).max(2_147_483_647).optional(),
}).strict();
export type DraftsCursor = z.infer<typeof CursorSchema>;

export function encodeDraftsCursor(cursor: DraftsCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

/** A cursor of another list or scope, or one that does not decode, is a typed 400. */
export function decodeDraftsCursor(kind: DraftsCursor["k"], scope: string, cursor: string | undefined): DraftsCursor | null {
  if (cursor === undefined) return null;
  let raw: unknown = null;
  try {
    raw = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    raw = null;
  }
  const parsed = CursorSchema.safeParse(raw);
  if (!parsed.success || parsed.data.k !== kind || parsed.data.s !== scope) {
    throw new AiNativeError("AI_NATIVE_DRAFTS_INVALID", "The list cursor is not valid.", 400);
  }
  return parsed.data;
}

// ------------------------------------------------------------ projections

/** S11-B1 (BR-59): the summary stored with a new revision (state, typed reason, declared version label). */
export function contractSummaryOf(text: string): RevisionContractSummary {
  const parse = parseAlphaContract(text);
  return { state: parse.state, reason_code: parse.reason_code, version_label: parse.version_label };
}

/** S11-B1 (BR-59): the header fields of a summary; a row stored before migration 159 reads NOT_PARSED (its bytes were not read here). */
export function contractFieldsOf(summary: RevisionContractSummary | null | undefined): Pick<AiNativeDraftRevisionHeader, "version_label" | "contract_parse"> {
  if (!summary) return { version_label: null, contract_parse: { state: "NOT_PARSED", reason_code: "CONTRACT_NOT_PARSED" } };
  return {
    version_label: summary.version_label,
    contract_parse: { state: summary.state, reason_code: (summary.reason_code ?? null) as NonNullable<AiNativeDraftRevisionHeader["contract_parse"]>["reason_code"] },
  };
}

export function toRevisionHeader(row: RevisionHeaderRow): AiNativeDraftRevisionHeader {
  return {
    revision_id: row.revision_id,
    seq: row.seq,
    kind: row.kind,
    source_digest: row.source_digest,
    byte_length: row.byte_length,
    line_count: row.line_count,
    binding_digest: row.binding_digest,
    parent_revision_id: row.parent_revision_id,
    proposal_id: row.proposal_id,
    restored_from_revision_id: row.restored_from_revision_id,
    author: row.author,
    author_note: row.author_note,
    created_at_utc_ms: row.created_at_utc_ms,
    ...contractFieldsOf(row.contract_summary), // S11-B1 (BR-59)
  };
}

export function toRevision(row: RevisionRow): AiNativeDraftRevision {
  // S11-B1 (BR-59): the bytes are at hand, so a row stored before migration 159 is read here instead of answering NOT_PARSED.
  const summarized = row.contract_summary ? row : { ...row, contract_summary: contractSummaryOf(row.source_text) };
  return { ...toRevisionHeader(summarized), source_text: row.source_text, plot_binding: row.plot_binding };
}

export const NOT_REGISTERED: AiNativeDraftRegistrationState = Object.freeze({ state: "NOT_REGISTERED", alpha_version_id: null, registration_id: null, locked: false });

export function etagOf(kind: string, facts: unknown): string {
  return `"an-${kind}-${sha256Digest(facts).slice(7, 39)}"`;
}

export function toDraft(row: DraftRow, head: RevisionHeaderRow, registration: AiNativeDraftRegistrationState, actorUserId: string): AiNativeDraft {
  const body = {
    schema_version: "ai_native.draft.v1" as const,
    draft_id: row.draft_id,
    workspace_id: row.workspace_id,
    owner_actor_user_id: row.owner_user_id,
    alpha_id: row.alpha_id,
    origin: row.origin,
    session_id: row.session_id,
    head: toRevisionHeader(head),
    registration,
    created_at_utc_ms: row.created_at_utc_ms,
  };
  return { ...body, etag: etagOf("draft", { body, actorUserId }) };
}

const STATE_RANK: Record<ProposalStateRow["state"], number> = { PROPOSED: 0, ACCEPTED: 1, REJECTED: 1, SUPERSEDED: 1 };

/** The latest state of one proposal: PROPOSED until its one terminal row exists. */
export function latestProposalState(rows: readonly ProposalStateRow[], proposalId: string): ProposalStateRow | null {
  let latest: ProposalStateRow | null = null;
  for (const row of rows) {
    if (row.proposal_id !== proposalId) continue;
    if (latest === null || STATE_RANK[row.state] > STATE_RANK[latest.state] || (STATE_RANK[row.state] === STATE_RANK[latest.state] && row.seq > latest.seq)) latest = row;
  }
  return latest;
}

export function toProposal(row: ProposalRow, states: readonly ProposalStateRow[], headRevisionId: string): AiNativeProposal {
  const latest = latestProposalState(states, row.proposal_id);
  const state = latest?.state ?? "PROPOSED";
  return {
    schema_version: "ai_native.proposal.v1",
    proposal_id: row.proposal_id,
    draft_id: row.draft_id,
    base_revision_id: row.base_revision_id,
    base_digest: row.base_digest,
    edits: row.edits,
    candidate_digest: row.candidate_digest,
    payload_digest: row.payload_digest,
    plot_binding_patch: row.plot_binding_patch,
    summary: row.summary,
    supersedes_proposal_id: row.supersedes_proposal_id,
    state,
    // DX-114: derived at read, never stored.
    derived_stale: state === "PROPOSED" && row.base_revision_id !== headRevisionId,
    resulting_revision_id: state === "ACCEPTED" ? latest?.resulting_revision_id ?? null : null,
    created_by: row.created_by_kind === "AGENT" ? { kind: "AGENT", task_id: row.task_id, turn_id: row.turn_id } : { kind: "USER" },
    created_at_utc_ms: row.created_at_utc_ms,
  };
}

export function toProposalDetail(row: ProposalRow, states: readonly ProposalStateRow[], headRevisionId: string): AiNativeProposalDetail {
  return { ...toProposal(row, states, headRevisionId), candidate_text: row.candidate_text };
}

/** The axis value of a proposal: its stored state, or STALE for an open proposal on a moved head. */
export function proposalAxisState(proposal: AiNativeProposal): "PROPOSED" | "STALE" | "ACCEPTED" | "REJECTED" | "SUPERSEDED" {
  return proposal.derived_stale ? "STALE" : proposal.state;
}
