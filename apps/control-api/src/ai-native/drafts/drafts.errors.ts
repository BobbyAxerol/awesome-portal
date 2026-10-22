/**
 * S4-B1 typed 409 refusals that carry details (S4_COMMON frozen contract):
 * the current head on `DRAFT_HEAD_CONFLICT`; the current head and the
 * proposal's base on `PROPOSAL_BASE_STALE`; the registered version on
 * `DRAFT_HEAD_REGISTERED`. `draftsErrorDetails` is the only place the
 * controller filter reads them from. Never a database text or source bytes.
 */

import { AiNativeError } from "../ai-native.error";
import type { RevisionHeaderRow } from "./drafts.store";

export interface HeadFacts {
  revision_id: string;
  seq: number;
  source_digest: string;
}

export function headFacts(row: RevisionHeaderRow): HeadFacts {
  return { revision_id: row.revision_id, seq: row.seq, source_digest: row.source_digest };
}

/** DX-113: the expected head is not the current head. No retry on the server. */
export class DraftHeadConflict extends AiNativeError {
  constructor(readonly head: HeadFacts) {
    super("DRAFT_HEAD_CONFLICT", "The draft moved since you read it; review the current head and retry.", 409);
    this.name = "DraftHeadConflict";
  }
}

/** DX-114: the proposal was computed on a base that is no longer the head; regenerate it. */
export class ProposalBaseStale extends AiNativeError {
  constructor(readonly head: HeadFacts, readonly base: { revision_id: string; source_digest: string }) {
    super("PROPOSAL_BASE_STALE", "The draft moved since this proposal was made; ask for a new proposal on the current head.", 409);
    this.name = "ProposalBaseStale";
  }
}

/** DX-118: the head bytes were registered from this draft; the next version is a child draft. */
export class DraftHeadRegistered extends AiNativeError {
  constructor(readonly alphaVersionId: string | null) {
    super("DRAFT_HEAD_REGISTERED", "The head of this draft is registered; start a child draft to change it.", 409);
    this.name = "DraftHeadRegistered";
  }
}

/** The typed `details` of an `AiNativeDraftsError`, or null. */
export function draftsErrorDetails(exception: AiNativeError): Record<string, unknown> | null {
  const head = (facts: HeadFacts) => ({
    current_head_revision_id: facts.revision_id,
    current_head_seq: facts.seq,
    current_head_digest: facts.source_digest,
  });
  if (exception instanceof DraftHeadConflict) return head(exception.head);
  if (exception instanceof ProposalBaseStale) {
    return { ...head(exception.head), proposal_base_revision_id: exception.base.revision_id, proposal_base_digest: exception.base.source_digest };
  }
  if (exception instanceof DraftHeadRegistered) return { registered_alpha_version_id: exception.alphaVersionId };
  return null;
}
