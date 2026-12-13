/**
 * S4-B2 authoring persistence port (`AiNativeAuthoringStore`), its row
 * shapes and the in-memory fake used by tests. The PostgreSQL implementation
 * over migration 150 is `authoring.repository.ts`.
 *
 * One unit of work is one transaction that can touch, together: the S4-B2
 * tables (previews, validations, registrations), the S3 analysis tables a
 * preview job needs (analysis row, QUEUED attempt, outbox row, reservation
 * release — through the S3 statements, never re-written here) and read-only
 * S4-B1 draft rows (draft, revision, head, proposal, the draft advisory lock
 * of BR-55). Actor units re-check workspace membership first (neutral 404).
 *
 * What this port never does: update or delete a row (append-only), write a
 * draft, a revision or a proposal, read `research.*`, or hold a transaction
 * across an upstream call or a bar read.
 */

import { AiNativeError } from "../ai-native.error";
import type { AiNativeAnalysisMemoryStore, AiNativeAnalysisTx } from "../analysis/analysis.store";
import type { AiNativeDraftsMemoryStore } from "../drafts/drafts.memory-store";
import type { AiNativeDraftsTx } from "../drafts/drafts.store";
import type { AiNativePreviewMode } from "../session.contract";
import type { AuditRow } from "../session.store";
import type { AiNativePreviewSpec, AiNativeValidationOutcome } from "./authoring.contract";

export const AI_NATIVE_AUTHORING_STORE = Symbol("AI_NATIVE_AUTHORING_STORE");

export interface PreviewRow {
  preview_id: string;
  workspace_id: string;
  draft_id: string;
  session_id: string | null;
  actor_user_id: string;
  origin: "USER" | "AGENT" | "VALIDATION";
  mode: AiNativePreviewMode;
  request_seq: number;
  spec: AiNativePreviewSpec;
  spec_digest: string;
  source_digest: string;
  baseline_digest: string | null;
  pins_digest: string;
  reuse_key: string;
  loader_preferred: "RESEARCH_CHILD" | "DEFINITION_FILE";
  analysis_id: string | null;
  reused_from_preview_id: string | null;
  created_at_utc_ms: number;
}

export interface ValidationRow {
  validation_id: string;
  workspace_id: string;
  draft_id: string;
  revision_id: string;
  actor_user_id: string;
  session_id: string | null;
  source_digest: string;
  outcome: AiNativeValidationOutcome;
  statement: string;
  upstream_parse: Record<string, unknown> | null;
  upstream_gates: Record<string, unknown> | null;
  registry_match: { alpha_version_id: string } | null;
  e2_preview_ids: string[];
  source_file_ref: string | null;
  gate_receipt_id: string | null;
  expires_at_utc_ms: number | null;
  created_at_utc_ms: number;
}

export interface RegistrationRow {
  registration_id: string;
  workspace_id: string;
  draft_id: string;
  revision_id: string;
  validation_id: string;
  actor_user_id: string;
  mode: "NEW" | "REUSED_EXISTING";
  recovered: boolean;
  alpha_id: string;
  alpha_version_id: string;
  version_label: string | null;
  lifecycle_state: "DRAFT" | "ACTIVE" | "SUPERSEDED" | "ABANDONED" | "ARCHIVED" | "RETIRED";
  source_digest: string;
  gate_receipt_id: string | null;
  upstream: Record<string, unknown> | null;
  created_at_utc_ms: number;
}

export interface AuthoringCommandReceiptRow {
  workspace_id: string;
  idempotency_key: string;
  operation_id: string;
  actor_user_id: string;
  request_digest: string;
  response: Record<string, unknown>;
  created_at_utc_ms: number;
}

/** The S3 statements a preview unit uses on the same transaction (read and append only). */
export type AuthoringAnalysisTx = Pick<AiNativeAnalysisTx,
  "getBinding" | "getAnalysis" | "insertAnalysis" | "insertAttemptState" | "attemptStates" | "attemptStatesOf" | "artifacts" | "getArtifact"
  | "insertOutbox" | "outboxOf" | "ackOutbox" | "releaseReservation" | "reservationOf" | "queuedAttempts">;

/** The S4-B1 draft reads (and the draft advisory lock, BR-55) a unit uses; never a draft write. */
export type AuthoringDraftsTx = Pick<AiNativeDraftsTx, "sessionFacts" | "lockDraft" | "getDraft" | "getRevision" | "headRevision" | "getProposal" | "proposalStates">;

export interface AiNativeAuthoringTx {
  isMember(workspaceId: string, userId: string): Promise<boolean>;
  readonly analysis: AuthoringAnalysisTx;
  readonly drafts: AuthoringDraftsTx;

  insertPreview(row: PreviewRow): Promise<void>;
  getPreview(previewId: string): Promise<PreviewRow | null>;
  previewByAnalysis(analysisId: string): Promise<PreviewRow | null>;
  /** Newest first (request_seq descending), strictly below `beforeSeq`, optionally one mode. */
  listPreviews(draftId: string, mode: AiNativePreviewMode | null, beforeSeq: number | null, limit: number): Promise<PreviewRow[]>;
  maxRequestSeq(draftId: string): Promise<number>;
  /** Previews of the workspace with this reuse key that ran a job, newest first. */
  reusablePreviews(workspaceId: string, reuseKey: string, limit: number): Promise<PreviewRow[]>;
  /** Previews of a session that created a job (the preview allowance, DX-119). */
  sessionJobPreviewCount(sessionId: string): Promise<number>;

  insertValidation(row: ValidationRow): Promise<void>;
  getValidation(validationId: string): Promise<ValidationRow | null>;
  /** Validations of the workspace on these bytes, newest first. */
  validationsByDigest(workspaceId: string, sourceDigest: string, limit: number): Promise<ValidationRow[]>;
  latestValidationOfDraft(draftId: string): Promise<ValidationRow | null>;
  /** A3 §9.3 (Resume summary): the newest record on each of these digests in the workspace (one per digest, none left out when absent). */
  newestValidationsByDigests(workspaceId: string, sourceDigests: readonly string[]): Promise<ValidationRow[]>;
  /** A3 §9.3: `latestValidationOfDraft` for several drafts (one per draft). */
  latestValidationsOfDrafts(draftIds: readonly string[]): Promise<ValidationRow[]>;

  insertRegistration(row: RegistrationRow): Promise<void>;
  getRegistration(registrationId: string): Promise<RegistrationRow | null>;
  registrationByDigest(workspaceId: string, sourceDigest: string): Promise<RegistrationRow | null>;
  /** A3 §9.3 (Resume summary): `registrationByDigest` for several digests. */
  registrationsByDigests(workspaceId: string, sourceDigests: readonly string[]): Promise<RegistrationRow[]>;
  registrationByAlphaVersion(workspaceId: string, alphaVersionId: string): Promise<RegistrationRow | null>;
  /** S12-P19 (F20, DX-388): the first registration of this alpha in this workspace. */
  registrationOfAlpha(workspaceId: string, alphaId: string): Promise<RegistrationRow | null>;
  /** S12-P30 (BR-11): this alpha's registrations in this workspace, newest first, at most `REGISTRATIONS_OF_ALPHA_LIMIT`, each with its stored revision's identity (no bytes). */
  registrationsOfAlpha(workspaceId: string, alphaId: string): Promise<RegistrationSourceRow[]>;

  findCommandReceipt(workspaceId: string, idempotencyKey: string): Promise<AuthoringCommandReceiptRow | null>;
  insertCommandReceipt(row: AuthoringCommandReceiptRow): Promise<void>;
  insertAudit(row: AuditRow): Promise<void>;
}

/** S12-P30 (BR-11): the row cap of `registrationsOfAlpha`. */
export const REGISTRATIONS_OF_ALPHA_LIMIT = 200;

/** A registration with what its revision row holds; both null when that revision is gone. */
export interface RegistrationSourceRow extends RegistrationRow {
  revision_draft_id: string | null;
  revision_source_digest: string | null;
}

export interface AiNativeAuthoringStore {
  /** Membership of `workspaceId` is checked before `work` runs; a non-member gets the neutral 404 of `notReadable`. */
  withActor<T>(scope: { actorUserId: string; workspaceId: string }, mode: "read" | "write", work: (tx: AiNativeAuthoringTx) => Promise<T>,
    notReadable?: () => AiNativeError): Promise<T>;
  /** Dispatcher (job builder) units; never reachable from a browser route. */
  withSystem<T>(work: (tx: AiNativeAuthoringTx) => Promise<T>): Promise<T>;
}

export function previewNotReadable(status: 403 | 404 = 404): AiNativeError {
  return new AiNativeError("PREVIEW_NOT_READABLE", "AI Native resource was not found.", status);
}

export function authoringNotReadable(status: 403 | 404 = 404): AiNativeError {
  return new AiNativeError("DRAFT_NOT_READABLE", "AI Native resource was not found.", status);
}

/** A unique key or a guard refused a concurrent write (e.g. two registrations of the same bytes). */
export class AiNativeAuthoringConcurrentWrite extends AiNativeError {
  constructor() {
    super("AI_NATIVE_IDEMPOTENCY_CONFLICT", "The authoring record changed concurrently; read it again.", 409);
    this.name = "AiNativeAuthoringConcurrentWrite";
  }
}

// ------------------------------------------------------------ memory fake

interface AuthoringMemoryState {
  previews: PreviewRow[];
  validations: ValidationRow[];
  registrations: RegistrationRow[];
}

const clone = <T>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T));

/**
 * In-memory `AiNativeAuthoringStore` for tests, composed over the S3 analysis
 * memory store (the analysis rows a preview writes land in it, so the S3
 * dispatcher, ingest and governor see them) and the S4-B1 drafts memory store
 * (read only). A unit runs inside one S3 memory unit and commits both or
 * neither. The same invariants as migration 150: append-only rows, unique
 * `(draft_id, request_seq)`, one source of points per preview, unique
 * registration per workspace and digest. `locks` records every draft lock.
 */
export class AiNativeAuthoringMemoryStore implements AiNativeAuthoringStore {
  state: AuthoringMemoryState = { previews: [], validations: [], registrations: [] };
  readonly locks: string[] = [];
  /** Test hook run inside a registration unit right after the draft lock (BR-55 interleaving proof). */
  afterLock: ((draftId: string) => Promise<void>) | null = null;

  constructor(private readonly analysis: AiNativeAnalysisMemoryStore, private readonly drafts: AiNativeDraftsMemoryStore) {}

  withActor<T>(scope: { actorUserId: string; workspaceId: string }, _mode: "read" | "write", work: (tx: AiNativeAuthoringTx) => Promise<T>,
    notReadable: () => AiNativeError = () => authoringNotReadable()): Promise<T> {
    return this.unit(async (tx) => {
      if (!(await tx.isMember(scope.workspaceId, scope.actorUserId))) throw notReadable();
      return work(tx);
    });
  }

  withSystem<T>(work: (tx: AiNativeAuthoringTx) => Promise<T>): Promise<T> {
    return this.unit(work);
  }

  private unit<T>(work: (tx: AiNativeAuthoringTx) => Promise<T>): Promise<T> {
    return this.analysis.withSystem(async (atx) => {
      const draft = clone(this.state);
      const result = await work(this.tx(atx, draft));
      this.state = draft;
      return result;
    });
  }

  private tx(atx: AiNativeAnalysisTx, s: AuthoringMemoryState): AiNativeAuthoringTx {
    const draftsTx = (this.drafts as unknown as { tx(): AiNativeDraftsTx }).tx();
    const newest = (rows: PreviewRow[]) => [...rows].sort((a, b) => b.request_seq - a.request_seq);
    const byTime = <R extends { created_at_utc_ms: number }>(rows: R[]) => [...rows].sort((a, b) => b.created_at_utc_ms - a.created_at_utc_ms);
    return {
      isMember: (workspaceId, userId) => atx.isMember(workspaceId, userId),
      analysis: atx,
      drafts: {
        sessionFacts: (id) => draftsTx.sessionFacts(id),
        lockDraft: async (draftId) => {
          this.locks.push(draftId);
          if (this.afterLock) await this.afterLock(draftId);
        },
        getDraft: (id) => draftsTx.getDraft(id),
        getRevision: (id) => draftsTx.getRevision(id),
        headRevision: (id) => draftsTx.headRevision(id),
        getProposal: (id) => draftsTx.getProposal(id),
        proposalStates: (ids) => draftsTx.proposalStates(ids),
      },
      insertPreview: async (row) => {
        if (s.previews.some((item) => item.preview_id === row.preview_id || (item.draft_id === row.draft_id && item.request_seq === row.request_seq))) {
          throw new AiNativeAuthoringConcurrentWrite();
        }
        if ((row.analysis_id === null) === (row.reused_from_preview_id === null)) throw new Error("check violation");
        if ((row.mode === "TARGET") !== row.preview_id.startsWith("pv_")) throw new Error("check violation");
        s.previews.push(clone(row));
      },
      getPreview: async (id) => clone(s.previews.find((row) => row.preview_id === id) ?? null),
      previewByAnalysis: async (id) => clone(s.previews.find((row) => row.analysis_id === id) ?? null),
      listPreviews: async (draftId, mode, beforeSeq, limit) => clone(newest(s.previews.filter((row) => row.draft_id === draftId
        && (mode === null || row.mode === mode) && (beforeSeq === null || row.request_seq < beforeSeq))).slice(0, limit)),
      maxRequestSeq: async (draftId) => Math.max(0, ...s.previews.filter((row) => row.draft_id === draftId).map((row) => row.request_seq)),
      reusablePreviews: async (workspaceId, key, limit) => clone(byTime(s.previews.filter((row) => row.workspace_id === workspaceId
        && row.reuse_key === key && row.analysis_id !== null)).slice(0, limit)),
      sessionJobPreviewCount: async (sessionId) => s.previews.filter((row) => row.session_id === sessionId && row.analysis_id !== null).length,
      insertValidation: async (row) => {
        if (s.validations.some((item) => item.validation_id === row.validation_id)) throw new AiNativeAuthoringConcurrentWrite();
        s.validations.push(clone(row));
      },
      getValidation: async (id) => clone(s.validations.find((row) => row.validation_id === id) ?? null),
      validationsByDigest: async (workspaceId, digest, limit) =>
        clone(byTime(s.validations.filter((row) => row.workspace_id === workspaceId && row.source_digest === digest)).slice(0, limit)),
      latestValidationOfDraft: async (draftId) => clone(byTime(s.validations.filter((row) => row.draft_id === draftId))[0] ?? null),
      // A3 §9.3 (Resume summary)
      newestValidationsByDigests: async (workspaceId, digests) =>
        clone(digests.flatMap((digest) => byTime(s.validations.filter((row) => row.workspace_id === workspaceId && row.source_digest === digest)).slice(0, 1))),
      latestValidationsOfDrafts: async (draftIds) => clone(draftIds.flatMap((draftId) => byTime(s.validations.filter((row) => row.draft_id === draftId)).slice(0, 1))),
      insertRegistration: async (row) => {
        if (s.registrations.some((item) => item.registration_id === row.registration_id
          || (item.workspace_id === row.workspace_id && item.source_digest === row.source_digest))) {
          throw new AiNativeAuthoringConcurrentWrite();
        }
        s.registrations.push(clone(row));
      },
      getRegistration: async (id) => clone(s.registrations.find((row) => row.registration_id === id) ?? null),
      registrationByDigest: async (workspaceId, digest) =>
        clone(s.registrations.find((row) => row.workspace_id === workspaceId && row.source_digest === digest) ?? null),
      registrationsByDigests: async (workspaceId, digests) => // A3 §9.3
        clone(s.registrations.filter((row) => row.workspace_id === workspaceId && digests.includes(row.source_digest))),
      registrationByAlphaVersion: async (workspaceId, versionId) =>
        clone(s.registrations.find((row) => row.workspace_id === workspaceId && row.alpha_version_id === versionId) ?? null),
      registrationOfAlpha: async (workspaceId, alphaId) =>
        clone(s.registrations.find((row) => row.workspace_id === workspaceId && row.alpha_id === alphaId) ?? null),
      registrationsOfAlpha: async (workspaceId, alphaId) => {
        const rows = byTime(s.registrations.filter((row) => row.workspace_id === workspaceId && row.alpha_id === alphaId)).slice(0, REGISTRATIONS_OF_ALPHA_LIMIT);
        return clone(await Promise.all(rows.map(async (row) => {
          const revision = await draftsTx.getRevision(row.revision_id);
          return { ...row, revision_draft_id: revision?.draft_id ?? null, revision_source_digest: revision?.source_digest ?? null };
        })));
      },
      findCommandReceipt: (workspaceId, key) => atx.findCommandReceipt(workspaceId, key),
      insertCommandReceipt: async (row) => {
        try {
          await atx.insertCommandReceipt(row);
        } catch {
          throw new AiNativeAuthoringConcurrentWrite();
        }
      },
      insertAudit: (row) => atx.insertAudit(row),
    };
  }
}
