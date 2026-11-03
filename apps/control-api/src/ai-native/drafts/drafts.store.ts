/**
 * S4-B1 drafts persistence port (`AiNativeDraftsStore`) and its row shapes.
 * The PostgreSQL implementation over migration 149 is `drafts.repository.ts`;
 * the in-memory fake for tests is `drafts.memory-store.ts`.
 *
 * Every unit of work is one short transaction that re-checks workspace
 * membership before the work runs (one neutral 404 `DRAFT_NOT_READABLE`).
 * A unit that moves a head takes the draft lock first (`lockDraft`: a
 * transaction advisory lock in PostgreSQL), reads the head, compares and
 * inserts `seq + 1`; a concurrent insert that slips past the lock hits
 * `UNIQUE(draft_id, seq)` and surfaces as `AiNativeDraftsConcurrentWrite`.
 *
 * What this port never does: update or delete a draft, a revision, a
 * proposal or a proposal state (append-only; a state change is a new row and
 * the head is derived), store STALE, take a relation or column name from a
 * caller, or hold a transaction across a network call.
 */

import { AiNativeError } from "../ai-native.error";
import type { AuditRow } from "../session.store";
import type {
  AiNativeDraftOrigin,
  AiNativeDraftRevisionKind,
  AiNativePlotBinding,
  AiNativeProposalEdit,
  AiNativeProposalSummary,
} from "./drafts.contract";

/** DI token of the drafts persistence port: PostgreSQL in the app, an in-memory fake in tests. */
export const AI_NATIVE_DRAFTS_STORE = Symbol("AI_NATIVE_DRAFTS_STORE");

export interface DraftRow {
  draft_id: string;
  workspace_id: string;
  owner_user_id: string;
  alpha_id: string | null;
  origin: AiNativeDraftOrigin;
  session_id: string | null;
  created_at_utc_ms: number;
}

/** A revision without its bytes (lists, heads). */
export interface RevisionHeaderRow {
  revision_id: string;
  draft_id: string;
  workspace_id: string;
  seq: number;
  kind: AiNativeDraftRevisionKind;
  source_digest: string;
  byte_length: number;
  line_count: number;
  plot_binding: AiNativePlotBinding;
  binding_digest: string;
  parent_revision_id: string | null;
  proposal_id: string | null;
  restored_from_revision_id: string | null;
  author: "USER" | "AGENT_PROPOSAL";
  author_user_id: string;
  author_note: string | null;
  created_at_utc_ms: number;
  /* S11-B1 (BR-59, migration 159): the static `ALPHA_CONTRACT` read of these bytes, written with the revision; absent / null on rows stored before 159. */
  contract_summary?: RevisionContractSummary | null;
}

/** S11-B1 (BR-59): what `contract-parse.ts` read from a revision's bytes (column `draft_revisions.contract_summary`). */
export interface RevisionContractSummary {
  state: "PARSED" | "NO_CONTRACT" | "PARSE_FAILED";
  reason_code: string | null;
  version_label: string | null;
}

/** A revision with its exact UTF-8 source (stored as bytea, digest bound in SQL). */
export interface RevisionRow extends RevisionHeaderRow {
  source_text: string;
}

export interface ProposalRow {
  proposal_id: string;
  draft_id: string;
  workspace_id: string;
  base_revision_id: string;
  base_digest: string;
  edits: AiNativeProposalEdit[];
  candidate_text: string;
  candidate_digest: string;
  payload_digest: string;
  plot_binding_patch: AiNativePlotBinding | null;
  summary: AiNativeProposalSummary;
  supersedes_proposal_id: string | null;
  created_by_kind: "AGENT" | "USER";
  session_id: string | null;
  task_id: string | null;
  turn_id: string | null;
  actor_user_id: string;
  created_at_utc_ms: number;
}

/** One row of the append-only proposal state log; seq 1 is PROPOSED, at most one terminal row follows. */
export interface ProposalStateRow {
  proposal_id: string;
  seq: number;
  state: "PROPOSED" | "ACCEPTED" | "REJECTED" | "SUPERSEDED";
  resulting_revision_id: string | null;
  reason: string | null;
  actor: string;
  at_utc_ms: number;
}

/** Keyset boundary of a newest-first list (`created_at_utc_ms DESC, id DESC`). */
export interface DraftsBoundary {
  createdAtUtcMs: number;
  id: string;
}

export interface DraftSessionFacts {
  session_id: string;
  workspace_id: string;
  owner_user_id: string;
}

export interface DraftsCommandReceiptRow {
  workspace_id: string;
  idempotency_key: string;
  operation_id: string;
  actor_user_id: string;
  request_digest: string;
  response: Record<string, unknown>;
  created_at_utc_ms: number;
}

export interface AiNativeDraftsTx {
  isMember(workspaceId: string, userId: string): Promise<boolean>;
  sessionFacts(sessionId: string): Promise<DraftSessionFacts | null>;
  /** Serializes head moves of one draft for the rest of the transaction. */
  lockDraft(draftId: string): Promise<void>;
  /**
   * BR-56: the AI Native registration of these exact bytes made from this
   * draft (`ai_native.registrations`, migration 150), read on the unit's own
   * client after `lockDraft`. S4-B2's registration insert takes the same
   * advisory lock, so a registration that committed after the pre-transaction
   * `headGate` is seen here. Null when there is none.
   */
  registeredHead(workspaceId: string, draftId: string, sourceDigest: string): Promise<{ registration_id: string; alpha_version_id: string } | null>;

  insertDraft(row: DraftRow): Promise<void>;
  getDraft(draftId: string): Promise<DraftRow | null>;
  /** Newest first, strictly after `before`; optional session / alpha filters. */
  listDrafts(workspaceId: string, filter: { sessionId?: string; alphaId?: string }, before: DraftsBoundary | null, limit: number): Promise<DraftRow[]>;
  /** The newest draft created in a session of this workspace, or null. */
  latestDraftOfSession(workspaceId: string, sessionId: string): Promise<DraftRow | null>;
  /** A3 §9.3 (Resume summary): several drafts by id at once (absent ids are left out). */
  getDrafts(draftIds: readonly string[]): Promise<DraftRow[]>;
  /** A3 §9.3: the newest draft created in each of these sessions of this workspace (a session with none is left out). */
  latestDraftsOfSessions(workspaceId: string, sessionIds: readonly string[]): Promise<DraftRow[]>;

  insertRevision(row: RevisionRow): Promise<void>;
  getRevision(revisionId: string): Promise<RevisionRow | null>;
  headRevision(draftId: string): Promise<RevisionHeaderRow | null>;
  /** The heads of several drafts at once (lists). */
  headRevisions(draftIds: readonly string[]): Promise<RevisionHeaderRow[]>;
  /** Headers newest first (seq descending), strictly below `beforeSeq` when given. */
  listRevisions(draftId: string, beforeSeq: number | null, limit: number): Promise<RevisionHeaderRow[]>;
  /** The oldest revision of this workspace holding these exact bytes, or null. */
  revisionByDigest(workspaceId: string, sourceDigest: string): Promise<RevisionRow | null>;

  insertProposal(row: ProposalRow): Promise<void>;
  getProposal(proposalId: string): Promise<ProposalRow | null>;
  /** Newest first, strictly after `before`. */
  listProposals(draftId: string, before: DraftsBoundary | null, limit: number): Promise<ProposalRow[]>;
  /** Proposals of one draft with this payload digest, newest first (natural dedupe, DX-116). */
  proposalsByPayload(draftId: string, payloadDigest: string): Promise<ProposalRow[]>;
  proposalStates(proposalIds: readonly string[]): Promise<ProposalStateRow[]>;
  insertProposalState(row: ProposalStateRow): Promise<void>;

  findCommandReceipt(workspaceId: string, idempotencyKey: string): Promise<DraftsCommandReceiptRow | null>;
  insertCommandReceipt(row: DraftsCommandReceiptRow): Promise<void>;
  insertAudit(row: AuditRow): Promise<void>;
  /* S7-B1 (DX-211, migration 153): a child draft's stated research context, written in the create transaction. Optional so S4 test fakes stay valid. */
  /** Profile records of the workspace by id with their kind, alpha and whether they were retracted. */
  researchContextRecords?(workspaceId: string, recordIds: readonly string[]): Promise<DraftResearchContextRecord[]>;
  insertResearchRelation?(row: DraftResearchRelationRow): Promise<void>;
}

/* S7-B1 (DX-211): the facts a research context needs and the relation row it writes (the `ai_native.research_relations` columns). */
export interface DraftResearchContextRecord {
  record_id: string;
  kind: "OBSERVATION" | "ASSESSMENT" | "DECISION";
  alpha_id: string;
  retracted: boolean;
}

export interface DraftResearchRelationRow {
  relation_id: string;
  workspace_id: string;
  kind: "MOTIVATED_BY_DECISION" | "MOTIVATED_BY_OBSERVATION";
  from_kind: "DRAFT";
  from_id: string;
  to_kind: "DECISION" | "OBSERVATION";
  to_id: string;
  actor_user_id: string;
  author_source: "USER";
  created_at_utc_ms: number;
}

export interface AiNativeDraftsStore {
  /** Membership of `workspaceId` is checked before `work` runs; a non-member gets the neutral 404. */
  withActor<T>(scope: { actorUserId: string; workspaceId: string }, mode: "read" | "write", work: (tx: AiNativeDraftsTx) => Promise<T>): Promise<T>;
}

/** A unique key refused a concurrent head move; the service answers 409 `DRAFT_HEAD_CONFLICT` with the current head (no retry, DX-113). */
export class AiNativeDraftsConcurrentWrite extends AiNativeError {
  constructor() {
    super("DRAFT_HEAD_CONFLICT", "The draft moved concurrently; read the head and retry.", 409);
    this.name = "AiNativeDraftsConcurrentWrite";
  }
}

/** The one neutral refusal of every drafts read and write (F-04). */
export function draftNotReadable(status: 403 | 404 = 404): AiNativeError {
  return new AiNativeError("DRAFT_NOT_READABLE", "AI Native resource was not found.", status);
}
