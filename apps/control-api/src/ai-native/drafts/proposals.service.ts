/**
 * S4-B1 structured proposals (S4_COMMON DX-114, DX-116; guide `G:208-220`,
 * `G:282`): created by the `draft.propose_change` tool as line edits on the
 * exact base bytes, read with their derived STALE, applied atomically or
 * rejected by the draft owner.
 *
 * Create: the base must be the current head (else 409 `PROPOSAL_BASE_STALE`);
 * the server applies the edits, computes `candidate_digest` and
 * `payload_digest`, refuses an invalid or empty change (422
 * `PROPOSAL_EDIT_INVALID`, `BINDING_HELPER_NOT_SUPPORTED`), and answers an
 * identical open proposal with that proposal (natural dedupe, DX-116).
 * Apply (one transaction under the draft lock): payload digest equal, the
 * proposal PROPOSED, base = head = expected head; inserts an APPLY revision
 * with the candidate bytes and binding and the ACCEPTED state. An ACCEPTED
 * proposal answers its original receipt with `replayed: true`. Reject appends
 * REJECTED and leaves the accepted source untouched.
 *
 * What this service never does: register or activate (I06), store STALE,
 * apply a proposal whose bytes differ from what the user reviewed (the
 * payload digest binds them), take a seq, digest or author from the caller,
 * or let the model apply or reject (Portal actions of a person only).
 */

import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";

import { AiNativeError } from "../ai-native.error";
import { AiNativeClock } from "../clock";
import { newAiNativeId } from "../ids";
import {
  AiNativeDraftWriteReceiptSchema,
  AiNativeProposalDetailSchema,
  AiNativeProposalListPageSchema,
  AiNativeProposalSchema,
  type AiNativePlotBinding,
  type AiNativePlotBindingInput,
  type AiNativeProposal,
  type AiNativeProposalApplyRequest,
  type AiNativeProposalDetail,
  type AiNativeProposalEdit,
  type AiNativeProposalListPage,
  type AiNativeProposalRejectRequest,
  type AiNativeProposalSummary,
  type AiNativeDraftWriteReceipt,
} from "./drafts.contract";
import { DraftHeadConflict, headFacts, ProposalBaseStale } from "./drafts.errors";
import {
  applyEdits,
  bindingDigest,
  decodeDraftsCursor,
  encodeDraftsCursor,
  etagOf,
  latestProposalState,
  normalizeBinding,
  payloadDigest,
  proposalAxisState,
  sourceDigest,
  toProposal,
  toProposalDetail,
  toRevisionHeader,
} from "./drafts.logic";
import { AiNativeDraftsService, headOf, keyedCommand, readableDraft, revisionRow, writableDraft, type DraftsActor } from "./drafts.service";
import {
  AI_NATIVE_DRAFTS_STORE,
  AiNativeDraftsConcurrentWrite,
  type AiNativeDraftsStore,
  type AiNativeDraftsTx,
  type ProposalRow,
} from "./drafts.store";

/** Where an agent proposal came from (the live attempt); never from tool arguments. */
export interface ProposalOrigin {
  sessionId: string | null;
  taskId: string | null;
  turnId: string | null;
}

export interface ProposeChangeInput {
  draft_id: string;
  base_revision_id: string;
  edits: AiNativeProposalEdit[];
  plot_binding_patch?: AiNativePlotBindingInput;
  summary: AiNativeProposalSummary;
  supersedes_proposal_id?: string;
}

function notReadable(status: 403 | 404 = 404): AiNativeError {
  return new AiNativeError("PROPOSAL_NOT_READABLE", "AI Native resource was not found.", status);
}

function notOpen(): AiNativeError {
  return new AiNativeError("PROPOSAL_NOT_OPEN", "This proposal is no longer open; nothing was changed.", 409);
}

const PAGE = 50;
/** A state filter scans at most this many pages before answering with a continuation. */
const FILTER_SCAN_PAGES = 10;

@Injectable()
export class AiNativeProposalsService {
  constructor(
    @Inject(AI_NATIVE_DRAFTS_STORE) private readonly store: AiNativeDraftsStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(AiNativeDraftsService) private readonly drafts: AiNativeDraftsService,
  ) {}

  // -------------------------------------------------------------- create

  /** `draft.propose_change` (DX-126): an agent proposal on the exact head bytes; nothing is applied. */
  async propose(actor: DraftsActor, origin: ProposalOrigin, input: ProposeChangeInput): Promise<{ proposal: AiNativeProposal; deduplicated: boolean }> {
    const patch: AiNativePlotBinding | null = input.plot_binding_patch ? normalizeBinding(input.plot_binding_patch) : null;
    const gate = await this.drafts.headGate(actor, input.draft_id);
    let outcome: { result: { proposal: AiNativeProposal; deduplicated: boolean }; replayed: boolean };
    try {
      outcome = await keyedCommand({ store: this.store, clock: this.clock }, {
        actor, operationId: "aiNativeProposalCreateV1", target: input.draft_id, body: input, key: null,
        // No idempotency key on the tool path (the gateway replays a tool call from its checkpoint), so no receipt is ever parsed back.
        schema: z.custom<{ proposal: AiNativeProposal; deduplicated: boolean }>(() => true), effectClass: "PROPOSE_CHANGE",
      }, async (tx, now) => {
        await tx.lockDraft(input.draft_id);
        const draft = await writableDraft(tx, actor, input.draft_id);
        const head = await headOf(tx, draft.draft_id);
        await this.drafts.assertNotLocked(tx, gate, draft, head);
        const base = await tx.getRevision(input.base_revision_id);
        if (!base || base.draft_id !== draft.draft_id) {
          throw new AiNativeError("PROPOSAL_EDIT_INVALID", "The base revision is not a revision of this draft.", 422);
        }
        if (base.revision_id !== head.revision_id) throw new ProposalBaseStale(headFacts(head), { revision_id: base.revision_id, source_digest: base.source_digest });
        const candidate = applyEdits(base.source_text, input.edits);
        const candidateDigest = sourceDigest(candidate);
        const bindingChanged = patch !== null && (bindingDigest(patch) !== base.binding_digest || JSON.stringify(patch) !== JSON.stringify(base.plot_binding));
        if (candidateDigest === base.source_digest && !bindingChanged) {
          throw new AiNativeError("PROPOSAL_EDIT_INVALID", "The proposed edits change nothing on the base revision.", 422);
        }
        const digest = payloadDigest({ base_revision_id: base.revision_id, base_digest: base.source_digest, edits: input.edits, candidate_digest: candidateDigest, plot_binding_patch: patch });
        // DX-116 natural dedupe: an identical open proposal is answered, not duplicated.
        const twins = await tx.proposalsByPayload(draft.draft_id, digest);
        if (twins.length > 0) {
          const states = await tx.proposalStates(twins.map((row) => row.proposal_id));
          const open = twins.find((row) => (latestProposalState(states, row.proposal_id)?.state ?? "PROPOSED") === "PROPOSED");
          if (open) return { result: { proposal: toProposal(open, states, head.revision_id), deduplicated: true }, target: open.proposal_id, deduplicated: true };
        }
        if (input.supersedes_proposal_id !== undefined) await this.supersede(tx, draft.draft_id, input.supersedes_proposal_id, actor.actorUserId, now);
        const row: ProposalRow = {
          proposal_id: newAiNativeId("pp"),
          draft_id: draft.draft_id,
          workspace_id: draft.workspace_id,
          base_revision_id: base.revision_id,
          base_digest: base.source_digest,
          edits: input.edits.map((edit) => ({ start_line: edit.start_line, end_line: edit.end_line, replacement: edit.replacement })),
          candidate_text: candidate,
          candidate_digest: candidateDigest,
          payload_digest: digest,
          plot_binding_patch: patch,
          summary: input.summary,
          supersedes_proposal_id: input.supersedes_proposal_id ?? null,
          created_by_kind: "AGENT",
          session_id: origin.sessionId,
          task_id: origin.taskId,
          turn_id: origin.turnId,
          actor_user_id: actor.actorUserId,
          created_at_utc_ms: now,
        };
        await tx.insertProposal(row);
        const proposed = { proposal_id: row.proposal_id, seq: 1, state: "PROPOSED" as const, resulting_revision_id: null, reason: null, actor: actor.actorUserId, at_utc_ms: now };
        await tx.insertProposalState(proposed);
        return { result: { proposal: AiNativeProposalSchema.parse(toProposal(row, [proposed], head.revision_id)), deduplicated: false }, target: row.proposal_id };
      });
    } catch (error) {
      if (error instanceof AiNativeDraftsConcurrentWrite) throw await this.drafts.conflictNow(actor, input.draft_id);
      throw error;
    }
    const { proposal, deduplicated } = outcome.result;
    if (!deduplicated && origin.sessionId !== null) await this.drafts.invalidate(actor, origin.sessionId);
    return { proposal, deduplicated };
  }

  // --------------------------------------------------------------- reads

  /** `GET /drafts/{id}/proposals`: newest first; the state filter is applied to the derived axis state. */
  async list(actor: DraftsActor, draftId: string, query: { state?: AiNativeProposal["state"] | "STALE"; cursor?: string }): Promise<AiNativeProposalListPage> {
    const scope = `${draftId}|${query.state ?? ""}`;
    const position = decodeDraftsCursor("proposals", scope, query.cursor);
    const read = await this.store.withActor(actor, "read", async (tx) => {
      await readableDraft(tx, actor.workspaceId, draftId);
      const head = await headOf(tx, draftId);
      const items: AiNativeProposal[] = [];
      let before = position?.t !== undefined && position.id ? { createdAtUtcMs: position.t, id: position.id } : null;
      let more = false;
      for (let scan = 0; scan < FILTER_SCAN_PAGES; scan += 1) {
        const rows = await tx.listProposals(draftId, before, PAGE + 1);
        const states = await tx.proposalStates(rows.map((row) => row.proposal_id));
        let consumed = 0;
        for (const row of rows.slice(0, PAGE)) {
          consumed += 1;
          before = { createdAtUtcMs: row.created_at_utc_ms, id: row.proposal_id };
          const proposal = toProposal(row, states, head.revision_id);
          if (query.state === undefined || proposalAxisState(proposal) === query.state) items.push(proposal);
          if (items.length === PAGE) break;
        }
        more = rows.length > PAGE || consumed < Math.min(rows.length, PAGE);
        if (items.length === PAGE || !more) break;
      }
      return { head, items, before: more ? before : null };
    });
    const continuation = read.before ? encodeDraftsCursor({ v: 1, k: "proposals", s: scope, t: read.before.createdAtUtcMs, id: read.before.id }) : null;
    return AiNativeProposalListPageSchema.parse({
      schema_version: "ai_native.proposal_list.v1",
      draft_id: draftId,
      head_revision_id: read.head.revision_id,
      items: read.items,
      as_of_utc_ms: this.clock.now(),
      complete: position === null && continuation === null,
      continuation,
      etag: etagOf("proposals", { draftId, head: read.head.revision_id, items: read.items.map((item) => [item.proposal_id, item.state, item.derived_stale]), continuation, actor: actor.actorUserId }),
    });
  }

  /** `GET /proposals/{id}`: the proposal with its candidate source. */
  async get(actor: DraftsActor, proposalId: string): Promise<AiNativeProposalDetail> {
    const read = await this.store.withActor(actor, "read", async (tx) => {
      const row = await this.readableProposal(tx, actor.workspaceId, proposalId);
      return { row, head: await headOf(tx, row.draft_id), states: await tx.proposalStates([proposalId]) };
    });
    return AiNativeProposalDetailSchema.parse(toProposalDetail(read.row, read.states, read.head.revision_id));
  }

  // -------------------------------------------------------------- writes

  /** `POST /proposals/{id}/apply` (DX-114, DX-116). */
  async apply(actor: DraftsActor, proposalId: string, request: AiNativeProposalApplyRequest): Promise<{ receipt: AiNativeDraftWriteReceipt; replayed: boolean }> {
    const draftId = await this.store.withActor(actor, "read", async (tx) => (await this.readableProposal(tx, actor.workspaceId, proposalId)).draft_id);
    const gate = await this.drafts.headGate(actor, draftId);
    const { idempotency_key: key, ...body } = request;
    let sessionId: string | null = null;
    let outcome: { result: AiNativeDraftWriteReceipt; replayed: boolean };
    try {
      outcome = await keyedCommand({ store: this.store, clock: this.clock }, {
        actor, operationId: "aiNativeProposalApplyV1", target: proposalId, body, key, schema: AiNativeDraftWriteReceiptSchema, effectClass: "APPLY_WORKSPACE",
      }, async (tx, now) => {
        await tx.lockDraft(draftId);
        const proposal = await this.readableProposal(tx, actor.workspaceId, proposalId);
        const draft = await writableDraft(tx, actor, proposal.draft_id);
        sessionId = draft.session_id;
        if (proposal.payload_digest !== request.payload_digest) {
          throw new AiNativeError("PROPOSAL_PAYLOAD_DIGEST_MISMATCH", "This is not the proposal you reviewed; read it again before applying.", 409);
        }
        const states = await tx.proposalStates([proposalId]);
        const latest = latestProposalState(states, proposalId);
        if (latest?.state === "ACCEPTED" && latest.resulting_revision_id) {
          // DX-116: a duplicate click with a fresh key yields the original effect, not a second revision.
          const revision = await tx.getRevision(latest.resulting_revision_id);
          if (!revision) throw AiNativeError.unavailable("The applied revision could not be read.");
          return { result: AiNativeDraftWriteReceiptSchema.parse({ draft_id: draft.draft_id, revision: toRevisionHeader(revision), proposal_id: proposalId, replayed: true }),
            target: proposalId, deduplicated: true };
        }
        if (latest !== null && latest.state !== "PROPOSED") throw notOpen();
        const head = await headOf(tx, draft.draft_id);
        await this.drafts.assertNotLocked(tx, gate, draft, head);
        if (proposal.base_revision_id !== head.revision_id) {
          throw new ProposalBaseStale(headFacts(head), { revision_id: proposal.base_revision_id, source_digest: proposal.base_digest });
        }
        if (request.expected_head_revision_id !== head.revision_id) throw new DraftHeadConflict(headFacts(head));
        const row = revisionRow({
          draft, seq: head.seq + 1, kind: "APPLY", text: proposal.candidate_text, binding: proposal.plot_binding_patch ?? head.plot_binding,
          parent: head.revision_id, proposalId, author: "AGENT_PROPOSAL", actorUserId: actor.actorUserId, now,
        });
        if (row.source_digest !== proposal.candidate_digest) throw AiNativeError.unavailable("The stored candidate does not match its digest; nothing was applied.");
        await tx.insertRevision(row);
        await tx.insertProposalState({ proposal_id: proposalId, seq: (states.reduce((max, item) => Math.max(max, item.seq), 0)) + 1, state: "ACCEPTED",
          resulting_revision_id: row.revision_id, reason: null, actor: actor.actorUserId, at_utc_ms: now });
        return { result: AiNativeDraftWriteReceiptSchema.parse({ draft_id: draft.draft_id, revision: toRevisionHeader(row), proposal_id: proposalId, replayed: false }), target: proposalId };
      });
    } catch (error) {
      if (!(error instanceof AiNativeDraftsConcurrentWrite)) throw error;
      // A concurrent apply of the same proposal won: answer its receipt; otherwise the head moved.
      const settled = await this.settledReceipt(actor, proposalId);
      if (settled) return { receipt: settled, replayed: true };
      throw await this.drafts.conflictNow(actor, draftId);
    }
    if (outcome.replayed) return { receipt: { ...outcome.result, replayed: true }, replayed: true };
    const snapshotRevision = sessionId !== null ? await this.drafts.invalidate(actor, sessionId) : null;
    return { receipt: { ...outcome.result, ...(snapshotRevision !== null ? { snapshot_revision: snapshotRevision } : {}) }, replayed: false };
  }

  /** `POST /proposals/{id}/reject`: REJECTED appended; the head is untouched. */
  async reject(actor: DraftsActor, proposalId: string, request: AiNativeProposalRejectRequest): Promise<{ proposal: AiNativeProposal; replayed: boolean }> {
    const { idempotency_key: key, ...body } = request;
    let sessionId: string | null = null;
    let outcome: { result: AiNativeProposal; replayed: boolean };
    try {
      outcome = await keyedCommand({ store: this.store, clock: this.clock }, {
        actor, operationId: "aiNativeProposalRejectV1", target: proposalId, body, key, schema: AiNativeProposalSchema, effectClass: "APPLY_WORKSPACE",
      }, async (tx, now) => {
        const proposal = await this.readableProposal(tx, actor.workspaceId, proposalId);
        await tx.lockDraft(proposal.draft_id);
        const draft = await writableDraft(tx, actor, proposal.draft_id);
        sessionId = draft.session_id;
        const states = await tx.proposalStates([proposalId]);
        const latest = latestProposalState(states, proposalId);
        if (latest !== null && latest.state !== "PROPOSED") throw notOpen();
        const rejected = { proposal_id: proposalId, seq: (states.reduce((max, item) => Math.max(max, item.seq), 0)) + 1, state: "REJECTED" as const,
          resulting_revision_id: null, reason: body.reason ?? null, actor: actor.actorUserId, at_utc_ms: now };
        await tx.insertProposalState(rejected);
        const head = await headOf(tx, proposal.draft_id);
        return { result: AiNativeProposalSchema.parse(toProposal(proposal, [...states, rejected], head.revision_id)), target: proposalId };
      });
    } catch (error) {
      if (error instanceof AiNativeDraftsConcurrentWrite) throw notOpen();
      throw error;
    }
    if (!outcome.replayed && sessionId !== null) await this.drafts.invalidate(actor, sessionId);
    return { proposal: outcome.result, replayed: outcome.replayed };
  }

  // ------------------------------------------------------------- helpers

  private async readableProposal(tx: AiNativeDraftsTx, workspaceId: string, proposalId: string): Promise<ProposalRow> {
    const row = await tx.getProposal(proposalId);
    if (!row || row.workspace_id !== workspaceId) throw notReadable();
    const draft = await tx.getDraft(row.draft_id);
    if (!draft || draft.workspace_id !== workspaceId) throw notReadable();
    return row;
  }

  /** A supersede marks one open proposal of the same draft SUPERSEDED by a new state row (never an update). */
  private async supersede(tx: AiNativeDraftsTx, draftId: string, proposalId: string, actorUserId: string, now: number): Promise<void> {
    const old = await tx.getProposal(proposalId);
    if (!old || old.draft_id !== draftId) throw notReadable();
    const states = await tx.proposalStates([proposalId]);
    const latest = latestProposalState(states, proposalId);
    if (latest !== null && latest.state !== "PROPOSED") throw notOpen();
    await tx.insertProposalState({ proposal_id: proposalId, seq: (states.reduce((max, item) => Math.max(max, item.seq), 0)) + 1, state: "SUPERSEDED",
      resulting_revision_id: null, reason: "SUPERSEDED_BY_NEWER_PROPOSAL", actor: actorUserId, at_utc_ms: now });
  }

  /** The original receipt of an ACCEPTED proposal, read fresh; null when it is not accepted. */
  private async settledReceipt(actor: DraftsActor, proposalId: string): Promise<AiNativeDraftWriteReceipt | null> {
    try {
      return await this.store.withActor(actor, "read", async (tx) => {
        const proposal = await this.readableProposal(tx, actor.workspaceId, proposalId);
        const latest = latestProposalState(await tx.proposalStates([proposalId]), proposalId);
        if (latest?.state !== "ACCEPTED" || !latest.resulting_revision_id) return null;
        const revision = await tx.getRevision(latest.resulting_revision_id);
        return revision ? { draft_id: proposal.draft_id, revision: toRevisionHeader(revision), proposal_id: proposalId, replayed: true } : null;
      });
    } catch {
      return null;
    }
  }
}
