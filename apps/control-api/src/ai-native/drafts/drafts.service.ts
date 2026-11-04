/**
 * S4-B1 workspace drafts (S4_COMMON DX-112, DX-113, DX-115, DX-116, DX-118):
 * create from BLANK / TEMPLATE / PARENT_REVISION / REGISTERED_VERSION, save a
 * revision, restore an earlier one (Undo), read drafts and revisions, and the
 * snapshot hook (`proposal`, `draft_validation`, `draft`, `preview` axes and
 * the authoring affordances).
 *
 * Guards: membership first (neutral 404 `DRAFT_NOT_READABLE`); reads by
 * workspace members, writes by the draft owner only (V1, 403 neutral); every
 * head move is a CAS on `expected_head_revision_id` under the draft lock
 * (409 `DRAFT_HEAD_CONFLICT` with the current head, no server retry); a head
 * registered from this draft refuses SAVE / RESTORE / APPLY (409
 * `DRAFT_HEAD_REGISTERED`); REGISTERED_VERSION resolves only through an AI
 * Native registration with the same digest (else 422
 * `DRAFT_ORIGIN_NOT_READABLE`, BR-11); the built-in alpha is never an origin
 * (422 `DRAFT_ORIGIN_BUILT_IN`, HF-V1-23). Every keyed write replays its
 * stored receipt; after a commit, a draft that names a session appends one
 * `snapshot.invalidated` (`AUTHORING_CHANGED`) to it.
 *
 * What this service never does: delete or overwrite a revision (Undo is a
 * new RESTORE revision), register, activate or preview anything, read
 * research source bytes, fabricate a Portal user, retry a CAS conflict, or
 * hold a transaction across a port call.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";
import type { z } from "zod";

import type { ControlApiConfig } from "../../config";
import { P04_DELTA_ALPHA_ID, P04_DELTA_ALPHA_VERSION_ID } from "../../research/p04-delta.binding";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AI_NATIVE_STORE } from "../ai-native.tokens";
import { AiNativeClock } from "../clock";
import { requestDigest, type AiNativeOperationId } from "../commands";
import { AiNativeEventsFanout } from "../events.fanout";
import { newAiNativeId } from "../ids";
import { draftAffordances, toPublicEvent } from "../projection";
import type { AiNativeSessionSummary } from "../session.contract"; // A3 §9.3
import type { AiNativeActionAffordance, AiNativeContextRef, AiNativeDraftAxis, AiNativeDraftValidationAxis, AiNativePreviewAxis, AiNativeProposalAxis } from "../session.contract";
import type { AiNativeStore } from "../session.store";
import {
  AiNativeDraftRevisionSchema,
  AiNativeDraftSchema,
  AiNativeDraftWriteReceiptSchema,
  type AiNativeDraft,
  type AiNativeDraftCreateRequest,
  /* S7-B1 (DX-211) */ type AiNativeDraftResearchContext,
  type AiNativeDraftListPage,
  type AiNativeDraftOrigin,
  type AiNativeDraftRegistrationState,
  type AiNativeDraftRestoreRequest,
  type AiNativeDraftRevision,
  type AiNativeDraftRevisionCreateRequest,
  type AiNativeDraftRevisionListPage,
  type AiNativeDraftWriteReceipt,
  type AiNativePlotBinding,
  /* S11-B1 */ AiNativeDraftColdEntrySchema,
  /* S11-B1 */ AiNativeDraftRevisionContractSchema,
  /* S11-B1 */ type AiNativeDraftColdEntry,
  /* S11-B1 */ type AiNativeDraftContractParameter,
  /* S11-B1 */ type AiNativeDraftRevisionContract,
  AiNativeRegisteredSourceSchema,
  type AiNativeRegisteredSource,
} from "./drafts.contract";
/* S11-B1 (BR-59, BR-60, BR-115) */
import { ANALYSIS_ORIGIN_CITABLE, analysisScaffold } from "./analysis-origin";
import { declarationOf, parseAlphaContract } from "./contract-parse";
import type { ResearchAlphaParameterDeclaration } from "../../research/alpha-version-declaration";
import { DraftHeadConflict, DraftHeadRegistered, headFacts } from "./drafts.errors";
import {
  assertStorableSource,
  bindingDigest,
  byteLength,
  /* S11-B1 */ contractSummaryOf,
  decodeDraftsCursor,
  DEFAULT_PLOT_BINDING,
  encodeDraftsCursor,
  etagOf,
  lineCount,
  normalizeBinding,
  NOT_REGISTERED,
  proposalAxisState,
  sourceDigest,
  splitLines,
  toDraft,
  toProposal,
  toRevision,
  toRevisionHeader,
} from "./drafts.logic";
import {
  /* S11-B1 */ AI_NATIVE_DRAFT_ANALYSIS_LOOKUP,
  /* S11-B1 */ type AiNativeDraftAnalysisLookup,
  AI_NATIVE_DRAFT_PREVIEW_AXIS,
  AI_NATIVE_DRAFT_REGISTRATION_LOOKUP,
  AI_NATIVE_DRAFT_VALIDATION_LOOKUP,
  NOT_REGISTERED_LOOKUP,
  type AiNativeDraftPreviewAxisReader,
  type AiNativeDraftRegistrationLookup,
  type AiNativeDraftValidationLookup,
  type DraftRegistrationFacts,
} from "./drafts.ports";
import {
  AI_NATIVE_DRAFTS_STORE,
  AiNativeDraftsConcurrentWrite,
  draftNotReadable,
  type AiNativeDraftsStore,
  type AiNativeDraftsTx,
  type DraftRow,
  type RevisionHeaderRow,
  type RevisionRow,
} from "./drafts.store";
import { AiNativeDraftTemplates } from "./templates";
import { AI_NATIVE_REGISTERED_SOURCE_READER, type AiNativeRegisteredSourceReader, type RegisteredSourceRead } from "../context/readers/alpha-source"; // A3 U-R3
import { AiNativeReadError } from "../context/readers/receipt"; // A3 U-R3

export interface DraftsActor {
  actorUserId: string;
  workspaceId: string;
}

export type DraftsOperationId = AiNativeOperationId | "aiNativeProposalCreateV1";

/** What the session snapshot reads (bound to `AI_NATIVE_DRAFT_AXIS`); null when the drafts flag is off. */
export interface AiNativeDraftAxisReader {
  read(actorUserId: string, workspaceId: string, sessionId: string, pinnedRefs: readonly AiNativeContextRef[], contextRevision: number): Promise<{
    axes: { proposal: AiNativeProposalAxis | null; draft_validation: AiNativeDraftValidationAxis; draft?: AiNativeDraftAxis; preview?: AiNativePreviewAxis };
    actions: AiNativeActionAffordance[];
  } | null>;
  /**
   * A3 §9.3 (Resume summary): the draft each listed session works on, by the
   * rule of `read`, in one batch over the page; keyed by session id (null =
   * no draft). Null when drafts are off.
   */
  summaries?(actorUserId: string, workspaceId: string, sessions: readonly AiNativeDraftSummaryInput[]): Promise<ReadonlyMap<string, AiNativeDraftSummary | null> | null>;
}

/** A3 §9.3: a listed session as the draft summary needs it. */
export interface AiNativeDraftSummaryInput {
  session_id: string;
  pinned_refs: readonly AiNativeContextRef[];
}
export type AiNativeDraftSummary = NonNullable<Extract<AiNativeSessionSummary["draft"], { state: "READ" }>["draft"]>;

/** The built-in Delta alpha is installed, never imported, never a draft origin (HF-V1-23). */
export function isBuiltInAlpha(alphaId: string | null | undefined, alphaVersionId?: string | null): boolean {
  if (alphaId === P04_DELTA_ALPHA_ID) return true;
  if (!alphaVersionId) return false;
  return alphaVersionId === P04_DELTA_ALPHA_VERSION_ID || alphaVersionId.startsWith(`av_${P04_DELTA_ALPHA_ID}_`);
}

export function builtInRefused(): AiNativeError {
  return new AiNativeError("DRAFT_ORIGIN_BUILT_IN", "The built-in alpha runs through QuantBT as installed; it cannot be a draft origin.", 422);
}

function originNotReadable(): AiNativeError {
  return new AiNativeError("DRAFT_ORIGIN_NOT_READABLE",
    "This origin's source bytes are not readable in AI Native; only versions registered through AI Native can be opened as a draft (BR-11).", 422);
}

/** The draft row, readable by any workspace member, or the neutral 404. */
export async function readableDraft(tx: AiNativeDraftsTx, workspaceId: string, draftId: string): Promise<DraftRow> {
  const draft = await tx.getDraft(draftId);
  if (!draft || draft.workspace_id !== workspaceId) throw draftNotReadable();
  return draft;
}

/** The draft row the actor may write (V1: the owner only, DX-112). */
export async function writableDraft(tx: AiNativeDraftsTx, actor: DraftsActor, draftId: string): Promise<DraftRow> {
  const draft = await readableDraft(tx, actor.workspaceId, draftId);
  if (draft.owner_user_id !== actor.actorUserId) throw draftNotReadable(403);
  return draft;
}

export async function headOf(tx: AiNativeDraftsTx, draftId: string): Promise<RevisionHeaderRow> {
  const head = await tx.headRevision(draftId);
  if (!head) throw AiNativeError.unavailable("The draft head could not be read; nothing was changed.");
  return head;
}

/**
 * One keyed write in one transaction: replay an identical earlier command
 * (same key, operation and digest) without re-running it, refuse the same key
 * with another body (409), run `work`, store the receipt, audit. A concurrent
 * write is not retried (DX-113); `onConflict` turns it into the typed answer.
 */
export async function keyedCommand<T>(
  deps: { store: AiNativeDraftsStore; clock: AiNativeClock },
  input: { actor: DraftsActor; operationId: DraftsOperationId; target: string; body: unknown; key: string | null; schema: z.ZodType<T>; effectClass: string },
  work: (tx: AiNativeDraftsTx, now: number) => Promise<{ result: T; target: string; deduplicated?: boolean }>,
): Promise<{ result: T; replayed: boolean }> {
  const { actor, operationId } = input;
  const digest = requestDigest(operationId as AiNativeOperationId, input.target, input.body);
  return deps.store.withActor({ actorUserId: actor.actorUserId, workspaceId: actor.workspaceId }, "write", async (tx) => {
    const now = deps.clock.now();
    if (input.key !== null) {
      const prior = await tx.findCommandReceipt(actor.workspaceId, input.key);
      if (prior) {
        if (prior.operation_id !== operationId || prior.request_digest !== digest) {
          throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different request.", 409);
        }
        const replay = input.schema.safeParse(prior.response);
        if (!replay.success) throw AiNativeError.unavailable("The stored receipt could not be read; retry with a new key.");
        await audit(tx, actor, operationId, input.effectClass, input.target, "REPLAYED", now);
        return { result: replay.data, replayed: true };
      }
    }
    const { result, target, deduplicated } = await work(tx, now);
    if (input.key !== null) {
      await tx.insertCommandReceipt({
        workspace_id: actor.workspaceId,
        idempotency_key: input.key,
        operation_id: operationId,
        actor_user_id: actor.actorUserId,
        request_digest: digest,
        response: result as unknown as Record<string, unknown>,
        created_at_utc_ms: now,
      });
    }
    await audit(tx, actor, operationId, input.effectClass, target, deduplicated ? "REPLAYED" : "APPLIED", now);
    return { result, replayed: deduplicated === true };
  });
}

async function audit(tx: AiNativeDraftsTx, actor: DraftsActor, operationId: string, effectClass: string, target: string, outcome: "APPLIED" | "REPLAYED", at: number) {
  await tx.insertAudit({
    audit_id: newAiNativeId("aud"),
    workspace_id: actor.workspaceId,
    actor_user_id: actor.actorUserId,
    operation_id: operationId,
    effect_class: effectClass,
    target_ref: target.slice(0, 200),
    outcome,
    reason_code: null,
    created_at: at,
  });
}

/** A new revision row (digest, length, line count and binding digest computed here, never taken from a caller). */
export function revisionRow(input: {
  draft: DraftRow; seq: number; kind: RevisionRow["kind"]; text: string; binding: AiNativePlotBinding; parent: string | null;
  proposalId?: string | null; restoredFrom?: string | null; author: RevisionRow["author"]; actorUserId: string; note?: string | null; now: number;
}): RevisionRow {
  return {
    revision_id: newAiNativeId("dr"),
    draft_id: input.draft.draft_id,
    workspace_id: input.draft.workspace_id,
    seq: input.seq,
    kind: input.kind,
    source_text: input.text,
    source_digest: sourceDigest(input.text),
    byte_length: byteLength(input.text),
    line_count: lineCount(input.text),
    plot_binding: input.binding,
    binding_digest: bindingDigest(input.binding),
    parent_revision_id: input.parent,
    proposal_id: input.proposalId ?? null,
    restored_from_revision_id: input.restoredFrom ?? null,
    author: input.author,
    author_user_id: input.actorUserId,
    author_note: input.note ?? null,
    created_at_utc_ms: input.now,
    contract_summary: contractSummaryOf(input.text), // S11-B1 (BR-59): read once from the bytes, stored with them
  };
}

/* S11-B1 (BR-60): no float on the wire (DX-S4-B2-5): a non-integer declared number travels as `{ decimal }` / a decimal string spelling it. */
function wireScalar(value: string | number | boolean | null): string | number | boolean | null | { decimal: string } {
  return typeof value === "number" && !Number.isSafeInteger(value) ? { decimal: String(value) } : value;
}

function wireDeclaration(declaration: ResearchAlphaParameterDeclaration): AiNativeDraftContractParameter["declaration"] {
  if (declaration.kind === "fixed") return { kind: "fixed", value: wireScalar(declaration.value) };
  if (declaration.kind === "categorical") return { kind: "categorical", values: declaration.values.map(wireScalar) };
  if (declaration.kind === "int_range") return { kind: "int_range", low: declaration.low, high: declaration.high, step: declaration.step };
  return { kind: "float_range", low: String(declaration.low), high: String(declaration.high), step: String(declaration.step) };
}

/* S11-B1 (BR-115): an analysis attempt that has not produced its artifacts is not a draft origin. */
function originNotCitable(status: string): AiNativeError {
  return new AiNativeError("AI_NATIVE_DRAFT_ORIGIN_NOT_CITABLE", `Only a SUCCEEDED or PARTIAL analysis attempt can start a draft; this attempt is ${status}. Nothing was created.`, 409);
}

const PAGE = { drafts: 50, revisions: 100 } as const;

@Injectable()
export class AiNativeDraftsService implements AiNativeDraftAxisReader {
  private readonly registrations: AiNativeDraftRegistrationLookup;

  constructor(
    @Inject(AI_NATIVE_DRAFTS_STORE) private readonly store: AiNativeDraftsStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_DRAFTS">,
    @Inject(AiNativeDraftTemplates) private readonly templates: AiNativeDraftTemplates,
    @Optional() @Inject(AI_NATIVE_STORE) private readonly sessions: AiNativeStore | null = null,
    @Optional() @Inject(AiNativeEventsFanout) private readonly fanout: AiNativeEventsFanout | null = null,
    @Optional() @Inject(AI_NATIVE_DRAFT_REGISTRATION_LOOKUP) registrations: AiNativeDraftRegistrationLookup | null = null,
    @Optional() @Inject(AI_NATIVE_DRAFT_VALIDATION_LOOKUP) private readonly validations: AiNativeDraftValidationLookup | null = null,
    @Optional() @Inject(AI_NATIVE_DRAFT_PREVIEW_AXIS) private readonly previews: AiNativeDraftPreviewAxisReader | null = null,
    /* S11-B1 (BR-115) */ @Optional() @Inject(AI_NATIVE_DRAFT_ANALYSIS_LOOKUP) private readonly analyses: AiNativeDraftAnalysisLookup | null = null,
    /* A3 U-R3 (BR-11) */ @Optional() @Inject(AI_NATIVE_REGISTERED_SOURCE_READER) private readonly registeredSources: AiNativeRegisteredSourceReader | null = null,
  ) {
    this.registrations = registrations ?? NOT_REGISTERED_LOOKUP;
  }

  enabled(): boolean {
    return this.config.FEATURE_AI_NATIVE === "true" && this.config.FEATURE_AI_NATIVE_DRAFTS === "true";
  }

  // --------------------------------------------------------------- reads

  async list(actor: DraftsActor, query: { session_id?: string; alpha_id?: string; cursor?: string }): Promise<AiNativeDraftListPage> {
    const scope = `${actor.workspaceId}|${query.session_id ?? ""}|${query.alpha_id ?? ""}`;
    const position = decodeDraftsCursor("drafts", scope, query.cursor);
    const read = await this.store.withActor(actor, "read", async (tx) => {
      const rows = await tx.listDrafts(actor.workspaceId, { sessionId: query.session_id, alphaId: query.alpha_id },
        position?.t !== undefined && position.id ? { createdAtUtcMs: position.t, id: position.id } : null, PAGE.drafts + 1);
      const heads = await tx.headRevisions(rows.slice(0, PAGE.drafts).map((row) => row.draft_id));
      return { rows, heads };
    });
    const page = read.rows.slice(0, PAGE.drafts);
    const items: AiNativeDraft[] = [];
    let dropped = 0;
    for (const row of page) {
      const head = read.heads.find((item) => item.draft_id === row.draft_id);
      if (!head) {
        dropped += 1;
        continue;
      }
      items.push(toDraft(row, head, await this.registrationState(actor, row, head), actor.actorUserId));
    }
    const last = page[page.length - 1];
    const continuation = read.rows.length > PAGE.drafts && last ? encodeDraftsCursor({ v: 1, k: "drafts", s: scope, t: last.created_at_utc_ms, id: last.draft_id }) : null;
    const facts = { items: items.map((item) => item.etag), continuation, scope, cursor: query.cursor ?? null, actor: actor.actorUserId };
    return {
      schema_version: "ai_native.draft_list.v1",
      workspace_id: actor.workspaceId,
      items,
      as_of_utc_ms: this.clock.now(),
      complete: position === null && continuation === null && dropped === 0,
      continuation,
      etag: etagOf("drafts", facts),
    };
  }

  async get(actor: DraftsActor, draftId: string): Promise<AiNativeDraft> {
    const { draft, head } = await this.store.withActor(actor, "read", async (tx) => {
      const draft = await readableDraft(tx, actor.workspaceId, draftId);
      const head = await headOf(tx, draftId);
      // S11-B1 (BR-59): a head stored before migration 159 is read from its bytes here, so the identity never waits for a preview.
      if (head.contract_summary) return { draft, head };
      const bytes = await tx.getRevision(head.revision_id);
      return { draft, head: bytes ? { ...head, contract_summary: contractSummaryOf(bytes.source_text) } : head };
    });
    return AiNativeDraftSchema.parse(toDraft(draft, head, await this.registrationState(actor, draft, head), actor.actorUserId));
  }

  async revisions(actor: DraftsActor, draftId: string, cursor: string | undefined): Promise<AiNativeDraftRevisionListPage> {
    const position = decodeDraftsCursor("revisions", draftId, cursor);
    const read = await this.store.withActor(actor, "read", async (tx) => {
      await readableDraft(tx, actor.workspaceId, draftId);
      const head = await headOf(tx, draftId);
      return { head, rows: await tx.listRevisions(draftId, position?.q ?? null, PAGE.revisions + 1) };
    });
    const page = read.rows.slice(0, PAGE.revisions);
    const last = page[page.length - 1];
    const continuation = read.rows.length > PAGE.revisions && last ? encodeDraftsCursor({ v: 1, k: "revisions", s: draftId, q: last.seq }) : null;
    const items = page.map(toRevisionHeader);
    return {
      schema_version: "ai_native.draft_revision_list.v1",
      draft_id: draftId,
      head_revision_id: read.head.revision_id,
      items,
      as_of_utc_ms: this.clock.now(),
      complete: position === null && continuation === null,
      continuation,
      etag: etagOf("revisions", { draftId, head: read.head.revision_id, items: items.map((item) => item.revision_id), continuation, actor: actor.actorUserId }),
    };
  }

  async revision(actor: DraftsActor, draftId: string, revisionId: string): Promise<AiNativeDraftRevision> {
    const row = await this.store.withActor(actor, "read", async (tx) => {
      await readableDraft(tx, actor.workspaceId, draftId);
      const revision = await tx.getRevision(revisionId);
      if (!revision || revision.draft_id !== draftId) throw draftNotReadable();
      return revision;
    });
    return AiNativeDraftRevisionSchema.parse(toRevision(row));
  }

  /** `draft.read`: one revision (the head when absent) with its draft, for the tool's bounded output. */
  async readForTool(actor: DraftsActor, draftId: string, revisionId: string | undefined): Promise<{ draft: DraftRow; head: RevisionHeaderRow; revision: RevisionRow }> {
    return this.store.withActor(actor, "read", async (tx) => {
      const draft = await readableDraft(tx, actor.workspaceId, draftId);
      const head = await headOf(tx, draftId);
      const revision = await tx.getRevision(revisionId ?? head.revision_id);
      if (!revision || revision.draft_id !== draftId) throw draftNotReadable();
      return { draft, head, revision };
    });
  }

  // -------------------------------------------------------------- writes

  /** `POST /drafts` (DX-118). */
  async create(actor: DraftsActor, request: AiNativeDraftCreateRequest): Promise<{ draft: AiNativeDraft; replayed: boolean }> {
    const { idempotency_key: key, ...body } = request;
    const origin = body.origin;
    // S7-B1 (DX-211): a research context is a readout-flag field; off → 404 before anything is read (S4 behaviour otherwise byte for byte).
    const researchContext = body.research_context;
    if (researchContext !== undefined && (this.config as Partial<Pick<ControlApiConfig, "FEATURE_AI_NATIVE_READOUT">>).FEATURE_AI_NATIVE_READOUT !== "true") {
      throw new AiNativeError("AI_NATIVE_READOUT_NOT_ENABLED", "AI Native resource was not found.", 404);
    }
    if (isBuiltInAlpha(body.alpha_id) || (origin.kind === "REGISTERED_VERSION" && isBuiltInAlpha(null, origin.alpha_version_id))) throw builtInRefused();
    // S11-B1 (BR-115): an ANALYSIS origin is an analysis-flag field; off → 404 before anything is read.
    if (origin.kind === "ANALYSIS" && (this.config as Partial<Pick<ControlApiConfig, "FEATURE_AI_NATIVE_ANALYSIS">>).FEATURE_AI_NATIVE_ANALYSIS !== "true") {
      throw new AiNativeError("AI_NATIVE_ANALYSIS_NOT_ENABLED", "AI Native resource was not found.", 404);
    }
    // Resolved before the transaction (no port call is held inside one).
    const template = origin.kind === "TEMPLATE" ? this.templates.load(origin.template_id) : null;
    /* S11-B1 (BR-115): the attempt through the analysis service's own read (session owner, no preview rows); the replay of a key reads nothing new. */
    const cited = origin.kind === "ANALYSIS" ? await this.citedAnalysis(actor, origin.analysis_id, origin.attempt_ordinal, key) : null;
    const registered = origin.kind === "REGISTERED_VERSION" ? await this.registrations.byAlphaVersion(actor, origin.alpha_version_id) : null;
    /* A3 U-R3 (BR-11): a version registered outside AI Native: its immutable stored bytes seed the child (the registered bytes never change). */
    const external = origin.kind === "REGISTERED_VERSION" && registered === null
      ? await this.externalOrigin(actor, origin.alpha_version_id, body.alpha_id ?? null, key) : null;
    if (origin.kind === "REGISTERED_VERSION" && registered === null && external === undefined) throw originNotReadable();
    if (registered && isBuiltInAlpha(registered.alpha_id, registered.alpha_version_id)) throw builtInRefused();

    const { result, replayed } = await keyedCommand({ store: this.store, clock: this.clock }, {
      actor, operationId: "aiNativeDraftCreateV1", target: actor.workspaceId, body, key, schema: AiNativeDraftSchema, effectClass: "APPLY_WORKSPACE",
    }, async (tx, now) => {
      if (body.session_id !== undefined) {
        const session = await tx.sessionFacts(body.session_id);
        if (!session || session.owner_user_id !== actor.actorUserId || session.workspace_id !== actor.workspaceId) throw draftNotReadable();
      }
      let text = "";
      let binding: AiNativePlotBinding = DEFAULT_PLOT_BINDING;
      let parent: string | null = null;
      let alphaId = body.alpha_id ?? null;
      let storedOrigin: AiNativeDraftOrigin = { kind: "BLANK" };
      if (origin.kind === "TEMPLATE" && template) {
        text = template.source_text;
        storedOrigin = { kind: "TEMPLATE", template_id: template.template_id, template_digest: template.source_digest };
      } else if (origin.kind === "PARENT_REVISION") {
        const source = await tx.getRevision(origin.parent_revision_id);
        const sourceDraft = source ? await tx.getDraft(source.draft_id) : null;
        if (!source || !sourceDraft || sourceDraft.workspace_id !== actor.workspaceId || source.workspace_id !== actor.workspaceId) throw originNotReadable();
        if (isBuiltInAlpha(sourceDraft.alpha_id)) throw builtInRefused();
        ({ source_text: text, plot_binding: binding } = source);
        parent = source.revision_id;
        alphaId = alphaId ?? sourceDraft.alpha_id;
        storedOrigin = { kind: "PARENT_REVISION", parent_revision_id: source.revision_id };
      } else if (origin.kind === "REGISTERED_VERSION" && registered) {
        const source = await this.registeredRevision(tx, actor.workspaceId, registered);
        if (!source) throw originNotReadable();
        ({ source_text: text, plot_binding: binding } = source);
        parent = source.revision_id;
        alphaId = alphaId ?? (/^[a-z][a-z0-9-]{2,63}$/.test(registered.alpha_id) ? registered.alpha_id : null);
        storedOrigin = { kind: "REGISTERED_VERSION", alpha_version_id: registered.alpha_version_id };
      } else if (origin.kind === "REGISTERED_VERSION" && external) {
        // A3 U-R3: the exact stored text; the child's first revision has no AI Native parent, its origin names the version (lineage).
        if (sourceDigest(external.source_text) !== external.source_digest) throw originNotReadable();
        text = external.source_text;
        alphaId = alphaId ?? external.alpha_id;
        storedOrigin = { kind: "REGISTERED_VERSION", alpha_version_id: external.alpha_version_id };
      } else if (origin.kind === "ANALYSIS" && cited) {
        // S11-B1 (BR-115): the scaffold cites the attempt; the definition lines are the source mapping kept on the origin.
        const scaffold = analysisScaffold(cited);
        text = scaffold.text;
        storedOrigin = { kind: "ANALYSIS", analysis_id: cited.analysis_id, attempt_ordinal: cited.attempt.ordinal, attempt_id: cited.attempt.attempt_id,
          analysis_kind: cited.kind, spec_digest: cited.spec_digest, code_digest: cited.code_digest, source_map: { definition: scaffold.definition } };
      }
      const draft: DraftRow = {
        draft_id: newAiNativeId("dft"),
        workspace_id: actor.workspaceId,
        owner_user_id: actor.actorUserId,
        alpha_id: alphaId,
        origin: storedOrigin,
        session_id: body.session_id ?? null,
        created_at_utc_ms: now,
      };
      await tx.insertDraft(draft);
      const revision = revisionRow({ draft, seq: 1, kind: "CREATE", text, binding, parent, author: "USER", actorUserId: actor.actorUserId, now });
      await tx.insertRevision(revision);
      // S7-B1 (DX-211): the stated motivations of a child, in this transaction (a crash leaves neither the draft nor a relation).
      if (researchContext !== undefined) await this.writeResearchContext(tx, actor, draft.draft_id, researchContext, now);
      // A brand-new draft is never registered: its first revision id is new.
      return { result: AiNativeDraftSchema.parse(toDraft(draft, revision, NOT_REGISTERED, actor.actorUserId)), target: draft.draft_id };
    });
    if (!replayed && result.session_id !== null) await this.invalidate(actor, result.session_id);
    return { draft: result, replayed };
  }

  /**
   * S7-B1 (DX-211): `MOTIVATED_BY_DECISION` / `MOTIVATED_BY_OBSERVATION`
   * relations from the new draft to records of this workspace (not
   * retracted, right kind; 422 `RESEARCH_CONTEXT_NOT_RESOLVABLE` otherwise).
   * The child carries no run, evidence, claim, grant or exposure of them.
   */
  private async writeResearchContext(tx: AiNativeDraftsTx, actor: DraftsActor, draftId: string, context: AiNativeDraftResearchContext, now: number): Promise<void> {
    if (!tx.researchContextRecords || !tx.insertResearchRelation) throw AiNativeError.unavailable("The research context cannot be stored here; nothing was created.");
    const wanted = [...(context.decision_id ? [{ id: context.decision_id, kind: "DECISION" as const }] : []),
      ...(context.observation_ids ?? []).map((id) => ({ id, kind: "OBSERVATION" as const }))];
    const records = await tx.researchContextRecords(actor.workspaceId, wanted.map((item) => item.id));
    for (const item of wanted) {
      const record = records.find((row) => row.record_id === item.id);
      if (!record || record.kind !== item.kind || record.retracted) {
        throw new AiNativeError("RESEARCH_CONTEXT_NOT_RESOLVABLE", "A cited decision or observation is not a readable record of this workspace; nothing was created.", 422);
      }
    }
    for (const item of wanted) {
      await tx.insertResearchRelation({
        relation_id: newAiNativeId("rel"),
        workspace_id: actor.workspaceId,
        kind: item.kind === "DECISION" ? "MOTIVATED_BY_DECISION" : "MOTIVATED_BY_OBSERVATION",
        from_kind: "DRAFT",
        from_id: draftId,
        to_kind: item.kind,
        to_id: item.id,
        actor_user_id: actor.actorUserId,
        author_source: "USER",
        created_at_utc_ms: now,
      });
    }
  }

  /**
   * A3 U-R3 (BR-11): the stored bytes of a version registered outside AI
   * Native, for a child draft. undefined = not readable here (no reader, a
   * forbidden or unknown version: one neutral 422); a version with no
   * servable bytes is refused 422 `DRAFT_ORIGIN_NOT_READABLE` naming its
   * reason; null = a replay of a key already used (its receipt answers).
   */
  private async externalOrigin(actor: DraftsActor, alphaVersionId: string, alphaId: string | null, key: string)
    : Promise<Extract<RegisteredSourceRead, { state: "AVAILABLE" }> | null | undefined> {
    const prior = await this.store.withActor(actor, "read", (tx) => tx.findCommandReceipt(actor.workspaceId, key));
    if (prior) return null;
    if (!this.registeredSources) return undefined;
    let read: RegisteredSourceRead;
    try {
      read = await this.registeredSources.read({ actorUserId: actor.actorUserId, workspaceId: actor.workspaceId, nowUtcMs: this.clock.now(), alphaId, alphaVersionId });
    } catch (error) {
      if (error instanceof AiNativeReadError) return undefined;
      throw error;
    }
    if (read.state === "AVAILABLE") {
      if (isBuiltInAlpha(read.alpha_id, read.alpha_version_id)) throw builtInRefused();
      return read;
    }
    if (read.state === "NOT_PUBLISHED") throw builtInRefused();
    throw new AiNativeError("DRAFT_ORIGIN_NOT_READABLE", `The registered source of ${alphaVersionId} is not served (${read.reason_code}); nothing was created.`, 422);
  }

  /**
   * A3 U-R3 (BR-11): `GET /alpha-versions/{id}/source` — the registered bytes
   * for the 02 / 03 read-only editor (members read, drafts flag). A forbidden
   * or unknown version is the neutral 404; a version without servable bytes
   * is a 200 with its typed state and no text.
   */
  async registeredSource(actor: DraftsActor, alphaId: string, alphaVersionId: string): Promise<AiNativeRegisteredSource> {
    if (!this.registeredSources) throw AiNativeError.unavailable("Registered source is not readable in this deployment; nothing was read.");
    let read: RegisteredSourceRead;
    try {
      read = await this.registeredSources.read({ actorUserId: actor.actorUserId, workspaceId: actor.workspaceId, nowUtcMs: this.clock.now(), alphaId, alphaVersionId });
    } catch (error) {
      if (error instanceof AiNativeReadError && error.reason === "NOT_READABLE") throw draftNotReadable();
      if (error instanceof AiNativeReadError) throw AiNativeError.unavailable("Registered source could not be read; nothing was read.");
      throw error;
    }
    if (read.state === "NOT_AVAILABLE_IN_FIXTURE") throw AiNativeError.unavailable("No registered source bytes exist in a fixture deployment; nothing was read.");
    if (read.state === "AVAILABLE") {
      const body = { schema_version: "ai_native.registered_source.v1" as const, ...read, line_count: splitLines(read.source_text).lines.length };
      return AiNativeRegisteredSourceSchema.parse({ ...body, etag: etagOf("registered_source", [read.alpha_version_id, read.source_digest, actor.actorUserId]) });
    }
    const body = { schema_version: "ai_native.registered_source.v1" as const, ...read };
    return AiNativeRegisteredSourceSchema.parse({ ...body, etag: etagOf("registered_source", [read.alpha_version_id, read.state, read.reason_code, actor.actorUserId]) });
  }

  /**
   * S11-B1 (BR-115): the cited attempt, or the typed refusal (422 not readable
   * for missing / foreign / a preview row / an unknown ordinal, 409 when the
   * attempt is not SUCCEEDED or PARTIAL). A key already used is answered by
   * `keyedCommand` from its receipt, so a replay never needs the read.
   */
  private async citedAnalysis(actor: DraftsActor, analysisId: string, ordinal: number, key: string) {
    const prior = await this.store.withActor(actor, "read", (tx) => tx.findCommandReceipt(actor.workspaceId, key));
    if (prior) return null;
    const facts = this.analyses ? await this.analyses.attempt(actor, analysisId, ordinal) : null;
    if (!facts) throw originNotReadable();
    if (!ANALYSIS_ORIGIN_CITABLE.has(facts.attempt.status)) throw originNotCitable(facts.attempt.status);
    return facts;
  }

  /**
   * S11-B1 (BR-60, BR-59, F7-18): `GET drafts/{id}/revisions/{rid}/contract`.
   * The static read of the revision's ALPHA_CONTRACT (never executed), its
   * Import projection, every declared parameter with its value sources kept
   * apart, the pins a preview must carry, and spans located by this parse.
   */
  async contract(actor: DraftsActor, draftId: string, revisionId: string): Promise<AiNativeDraftRevisionContract> {
    const row = await this.store.withActor(actor, "read", async (tx) => {
      await readableDraft(tx, actor.workspaceId, draftId);
      const revision = await tx.getRevision(revisionId);
      if (!revision || revision.draft_id !== draftId) throw draftNotReadable();
      return revision;
    });
    const parse = parseAlphaContract(row.source_text);
    const declared = declarationOf(parse);
    const pins = this.previews?.latestPins
      ? await this.previews.latestPins(actor, { draft_id: draftId, source_digest: row.source_digest }).catch(() => null)
      : null;
    const valid = declared?.state === "VALID" ? declared.declaration : null;
    const parameters: AiNativeDraftContractParameter[] = valid ? Object.entries(valid.parameter_space).map(([name, declaration]) => {
      const provenance = (source: "USER" | "AGENT") => {
        const held = pins?.[source] ?? null;
        const value = held?.pins[name];
        return held && value !== undefined ? { value, preview_id: held.preview_id } : null;
      };
      return {
        name,
        declaration: wireDeclaration(declaration),
        role: declaration.kind === "fixed" ? "FIXED" : declaration.kind === "categorical" ? "CATEGORICAL" : "RANGE",
        fixed: declaration.kind === "fixed" ? { value: wireScalar(declaration.value) } : null,
        default: { state: "NOT_DECLARED" },
        suggested: provenance("AGENT"),
        user_selected: provenance("USER"),
        span: parse.spans.parameters[name] ?? null,
      };
    }) : [];
    const body = {
      schema_version: "ai_native.draft_revision_contract.v1" as const,
      draft_id: draftId,
      revision_id: row.revision_id,
      source_digest: row.source_digest,
      parse: { state: parse.state, reason_code: parse.reason_code, message: parse.message, line: parse.line },
      version_label: parse.version_label,
      declaration: declared === null ? null : {
        state: declared.state,
        reason: declared.reason,
        schema_version: declared.schema_version,
        entrypoint: valid?.entrypoint ?? null,
        timeframes: valid ? [...valid.timeframes] : [],
        required_columns: valid ? [...valid.required_columns] : [],
        warmup_bars: valid?.warmup_bars ?? null,
        seed_required: valid?.determinism.seed_required ?? null,
      },
      parameters,
      required_pins: parameters.map((parameter) => parameter.name),
      pins_source: pins === null ? "NOT_READ" as const : "PREVIEWS" as const,
      spans: { contract: parse.spans.contract, keys: parse.spans.keys, entrypoint: parse.spans.entrypoint, located_by: "AI_NATIVE_PARSE" as const },
      as_of_utc_ms: this.clock.now(),
    };
    const etag = etagOf("contract", { revision: row.revision_id, digest: row.source_digest, user: pins?.USER?.preview_id ?? null, agent: pins?.AGENT?.preview_id ?? null,
      source: body.pins_source, actor: actor.actorUserId });
    return AiNativeDraftRevisionContractSchema.parse({ ...body, etag });
  }

  /**
   * S11-B1 (BR-49): `GET drafts/cold-entry`. Session-less affordances of
   * screen 02's cold entry for a member of the workspace (membership is
   * checked here; a non-member gets the neutral 404). `Import source` is a
   * `navigation.resolve` to `alpha_import`; the Import routes check the
   * Portal user and the workspace again when it is used.
   */
  async coldEntry(actor: DraftsActor): Promise<AiNativeDraftColdEntry> {
    await this.store.withActor(actor, "read", async () => undefined);
    const base = { target_ref: null, context_revision: 0, enabled: true, reason_code: "AI_NATIVE_REASON_NONE" as const, approval_requirement: "NONE" as const, cost_summary: null };
    const available_actions = [
      { ...base, action_id: "navigation.resolve" as const, required_inputs: [], effect_class: "READ_AUTHORIZED" as const,
        navigation_target: { target_key: "alpha_import", ref: null } },
      { ...base, action_id: "drafts.create" as const, required_inputs: ["origin", "idempotency_key"], effect_class: "APPLY_WORKSPACE" as const, navigation_target: null },
    ];
    return AiNativeDraftColdEntrySchema.parse({
      schema_version: "ai_native.draft_cold_entry.v1",
      workspace_id: actor.workspaceId,
      available_actions,
      as_of_utc_ms: this.clock.now(),
      etag: etagOf("cold", { workspace: actor.workspaceId, actor: actor.actorUserId, actions: available_actions }),
    });
  }

  /** `POST /drafts/{id}/revisions` (DX-113). */
  async saveRevision(actor: DraftsActor, draftId: string, request: AiNativeDraftRevisionCreateRequest): Promise<{ receipt: AiNativeDraftWriteReceipt; replayed: boolean }> {
    assertStorableSource(request.source_text);
    const binding = request.plot_binding ? normalizeBinding(request.plot_binding) : null;
    const { idempotency_key: key, ...body } = request;
    return this.moveHead(actor, draftId, "aiNativeDraftRevisionCreateV1", body, key, request.expected_head_revision_id, async (tx, draft, head, now) =>
      revisionRow({ draft, seq: head.seq + 1, kind: "SAVE", text: request.source_text, binding: binding ?? head.plot_binding, parent: head.revision_id,
        author: "USER", actorUserId: actor.actorUserId, note: request.author_note ?? null, now }));
  }

  /** `POST /drafts/{id}/restore` (DX-115): a new RESTORE revision with an earlier revision's bytes and binding; nothing is deleted. */
  async restore(actor: DraftsActor, draftId: string, request: AiNativeDraftRestoreRequest): Promise<{ receipt: AiNativeDraftWriteReceipt; replayed: boolean }> {
    const { idempotency_key: key, ...body } = request;
    return this.moveHead(actor, draftId, "aiNativeDraftRestoreV1", body, key, request.expected_head_revision_id, async (tx, draft, head, now) => {
      const target = await tx.getRevision(request.restore_revision_id);
      if (!target || target.draft_id !== draftId) {
        throw new AiNativeError("RESTORE_REVISION_NOT_IN_DRAFT", "Only a revision of this draft can be restored.", 422);
      }
      return revisionRow({ draft, seq: head.seq + 1, kind: "RESTORE", text: target.source_text, binding: target.plot_binding, parent: head.revision_id,
        restoredFrom: target.revision_id, author: "USER", actorUserId: actor.actorUserId, now });
    });
  }

  /**
   * The shared head move of SAVE and RESTORE: lock check through the port
   * before the transaction, then lock, owner, registered head, CAS, insert.
   */
  private async moveHead(
    actor: DraftsActor,
    draftId: string,
    operationId: "aiNativeDraftRevisionCreateV1" | "aiNativeDraftRestoreV1",
    body: unknown,
    key: string,
    expected: string,
    build: (tx: AiNativeDraftsTx, draft: DraftRow, head: RevisionHeaderRow, now: number) => Promise<RevisionRow>,
  ): Promise<{ receipt: AiNativeDraftWriteReceipt; replayed: boolean }> {
    const gate = await this.headGate(actor, draftId);
    let sessionId: string | null = null;
    let outcome: { result: AiNativeDraftWriteReceipt; replayed: boolean };
    try {
      outcome = await keyedCommand({ store: this.store, clock: this.clock }, {
        actor, operationId, target: draftId, body, key, schema: AiNativeDraftWriteReceiptSchema, effectClass: "APPLY_WORKSPACE",
      }, async (tx, now) => {
        await tx.lockDraft(draftId);
        const draft = await writableDraft(tx, actor, draftId);
        sessionId = draft.session_id;
        const head = await headOf(tx, draftId);
        await this.assertNotLocked(tx, gate, draft, head);
        if (head.revision_id !== expected) throw new DraftHeadConflict(headFacts(head));
        const row = await build(tx, draft, head, now);
        await tx.insertRevision(row);
        return { result: AiNativeDraftWriteReceiptSchema.parse({ draft_id: draftId, revision: toRevisionHeader(row), replayed: false }), target: draftId };
      });
    } catch (error) {
      if (error instanceof AiNativeDraftsConcurrentWrite) throw await this.conflictNow(actor, draftId);
      throw error;
    }
    if (outcome.replayed) return { receipt: { ...outcome.result, replayed: true }, replayed: true };
    const snapshotRevision = sessionId !== null ? await this.invalidate(actor, sessionId) : null;
    return { receipt: { ...outcome.result, ...(snapshotRevision !== null ? { snapshot_revision: snapshotRevision } : {}) }, replayed: false };
  }

  // ------------------------------------------------------------- helpers

  /** DX-118 lock facts of the current head, read through the port outside any transaction. */
  async headGate(actor: DraftsActor, draftId: string): Promise<{ headRevisionId: string; registration: DraftRegistrationFacts | null }> {
    const head = await this.store.withActor(actor, "read", async (tx) => {
      await readableDraft(tx, actor.workspaceId, draftId);
      return headOf(tx, draftId);
    });
    return { headRevisionId: head.revision_id, registration: await this.registrations.byDigest(actor, head.source_digest) };
  }

  /**
   * A head registered from this very draft refuses every head move (DX-118).
   * Call inside the unit after `tx.lockDraft`: the pre-transaction gate (port)
   * is the fast path; the in-transaction read on the same client closes the
   * race with a registration that committed after the gate (BR-56).
   */
  async assertNotLocked(tx: AiNativeDraftsTx, gate: { headRevisionId: string; registration: DraftRegistrationFacts | null }, draft: DraftRow, head: RevisionHeaderRow): Promise<void> {
    if (gate.headRevisionId === head.revision_id && gate.registration !== null && gate.registration.draft_id === draft.draft_id) {
      throw new DraftHeadRegistered(gate.registration.alpha_version_id);
    }
    const registered = await tx.registeredHead(draft.workspace_id, draft.draft_id, head.source_digest);
    if (registered) throw new DraftHeadRegistered(registered.alpha_version_id);
  }

  /** The 409 of a concurrent head move, with the head as it is now. */
  async conflictNow(actor: DraftsActor, draftId: string): Promise<AiNativeError> {
    try {
      const head = await this.store.withActor(actor, "read", (tx) => headOf(tx, draftId));
      return new DraftHeadConflict(headFacts(head));
    } catch (error) {
      return error instanceof AiNativeError ? error : AiNativeError.unavailable();
    }
  }

  /** Registration of a draft head: the bytes' AI Native registration, if any (S4-B2 port; NOT_REGISTERED until bound). */
  async registrationState(actor: DraftsActor, draft: DraftRow, head: RevisionHeaderRow): Promise<AiNativeDraftRegistrationState> {
    const facts = await this.registrations.byDigest(actor, head.source_digest).catch(() => null);
    if (!facts) return NOT_REGISTERED;
    // S12-P9 (DX-338): the lock is the registering draft's only (the rule of assertNotLocked and of the snapshot affordances).
    return { state: "DRAFT", alpha_version_id: facts.alpha_version_id, registration_id: facts.registration_id, locked: facts.draft_id === draft.draft_id };
  }

  /** The AI Native revision holding a registration's bytes (its own revision, else any revision of the workspace with the same digest). */
  private async registeredRevision(tx: AiNativeDraftsTx, workspaceId: string, facts: DraftRegistrationFacts): Promise<RevisionRow | null> {
    if (facts.revision_id) {
      const own = await tx.getRevision(facts.revision_id);
      if (own && own.workspace_id === workspaceId && own.source_digest === facts.source_digest) return own;
    }
    return tx.revisionByDigest(workspaceId, facts.source_digest);
  }

  /**
   * DX-127: one `snapshot.invalidated` (`AUTHORING_CHANGED`) on the actor's own
   * session after a committed write. Best effort: the write is already
   * committed, so a failure here never fails it; the next snapshot read is
   * still correct. Returns the snapshot revision produced, or null.
   */
  async invalidate(actor: DraftsActor, sessionId: string): Promise<number | null> {
    if (!this.sessions) return null;
    try {
      const outcome = await this.sessions.withActor({ actorUserId: actor.actorUserId, workspaceId: actor.workspaceId }, "write", async (tx) => {
        const session = await tx.lockSession(sessionId);
        if (!session || session.owner_user_id !== actor.actorUserId || session.workspace_id !== actor.workspaceId) return null;
        const revision = session.snapshot_revision + 1;
        const appended = await tx.appendEvents(sessionId, [{
          task_id: null, turn_id: null, attempt_id: null, type: "snapshot.invalidated",
          payload: { snapshot_revision: revision, reason_code: "AUTHORING_CHANGED" },
        }], this.clock.now());
        return { revision, events: appended.map(toPublicEvent) };
      });
      if (!outcome) return null;
      this.fanout?.publish(sessionId, outcome.events);
      return outcome.revision;
    } catch {
      return null;
    }
  }

  // ------------------------------------------------------- snapshot axes

  /** `AI_NATIVE_DRAFT_AXIS`: the session's draft (pinned DRAFT ref, else the newest of the session) and its affordances. */
  async read(actorUserId: string, workspaceId: string, sessionId: string, pinnedRefs: readonly AiNativeContextRef[], contextRevision: number) {
    if (!this.enabled()) return null;
    const actor = { actorUserId, workspaceId };
    try {
      const facts = await this.store.withActor(actor, "read", async (tx) => {
        let draft: DraftRow | null = null;
        for (const ref of [...pinnedRefs].reverse()) {
          if (ref.ref_kind !== "DRAFT") continue;
          const row = await tx.getDraft(ref.ref);
          if (row && row.workspace_id === workspaceId) {
            draft = row;
            break;
          }
        }
        draft ??= await tx.latestDraftOfSession(workspaceId, sessionId);
        if (!draft) return null;
        const head = await headOf(tx, draft.draft_id);
        const [latest] = await tx.listProposals(draft.draft_id, null, 1);
        const states = latest ? await tx.proposalStates([latest.proposal_id]) : [];
        return { draft, head, proposal: latest ? toProposal(latest, states, head.revision_id) : null };
      });
      if (!facts) {
        return { axes: { proposal: null, draft_validation: "NOT_CHECKED" as const }, actions: draftAffordances({ contextRevision, draft: null, proposal: null }) };
      }
      const { draft, head, proposal } = facts;
      const registration = await this.registrations.byDigest(actor, head.source_digest).catch(() => null);
      const validation = this.validations
        ? await this.validations.axis(actor, { draft_id: draft.draft_id, revision_id: head.revision_id, source_digest: head.source_digest }).catch(() => "NOT_CHECKED" as const)
        : "NOT_CHECKED" as const;
      const preview = this.previews ? await this.previews.axis(actor, { draft_id: draft.draft_id, head_revision_id: head.revision_id }).catch(() => null) : null;
      const proposalAxis = proposal ? { proposal_id: proposal.proposal_id, state: proposalAxisState(proposal) } : null;
      return {
        axes: {
          proposal: proposalAxis,
          draft_validation: validation,
          draft: {
            draft_id: draft.draft_id,
            head_revision_id: head.revision_id,
            head_seq: head.seq,
            head_digest: head.source_digest,
            registration: registration
              ? { state: "DRAFT" as const, alpha_version_id: registration.alpha_version_id, locked: registration.draft_id === draft.draft_id } // S12-P9 (DX-338)
              : { state: "NOT_REGISTERED" as const, alpha_version_id: null, locked: false },
          },
          ...(preview ? { preview } : {}),
        },
        actions: draftAffordances({
          contextRevision,
          draft: { draft_id: draft.draft_id, head_seq: head.seq, owned: draft.owner_user_id === actorUserId, locked: registration !== null && registration.draft_id === draft.draft_id },
          proposal: proposalAxis,
        }),
      };
    } catch {
      // The snapshot never fails because the drafts store is unavailable; the axes keep their defaults.
      return null;
    }
  }

  // A3 §9.3 (Resume summary)
  /**
   * `read`'s draft rule for a list page: the last pinned DRAFT of this
   * workspace, else the newest draft of the session; then its head, the
   * registration of the head bytes and the validation axis. A fixed number of
   * reads whatever the page size; an unreadable store throws (the list says
   * NOT_READ for every row, never "no draft").
   */
  async summaries(actorUserId: string, workspaceId: string, sessions: readonly AiNativeDraftSummaryInput[]): Promise<ReadonlyMap<string, AiNativeDraftSummary | null> | null> {
    if (!this.enabled()) return null;
    const actor = { actorUserId, workspaceId };
    const facts = await this.store.withActor(actor, "read", async (tx) => {
      const pinnedIds = [...new Set(sessions.flatMap((session) => session.pinned_refs.filter((ref) => ref.ref_kind === "DRAFT").map((ref) => ref.ref)))];
      const pinned = new Map((await tx.getDrafts(pinnedIds)).filter((row) => row.workspace_id === workspaceId).map((row) => [row.draft_id, row]));
      const chosen = new Map<string, DraftRow>();
      for (const session of sessions) {
        const ref = [...session.pinned_refs].reverse().find((item) => item.ref_kind === "DRAFT" && pinned.has(item.ref));
        if (ref) chosen.set(session.session_id, pinned.get(ref.ref)!);
      }
      const unpinned = sessions.map((session) => session.session_id).filter((id) => !chosen.has(id));
      for (const row of await tx.latestDraftsOfSessions(workspaceId, unpinned)) if (row.session_id) chosen.set(row.session_id, row);
      const heads = new Map((await tx.headRevisions([...new Set([...chosen.values()].map((row) => row.draft_id))])).map((head) => [head.draft_id, head]));
      return { chosen, heads };
    });
    const heads = [...facts.heads.values()];
    const digests = [...new Set(heads.map((head) => head.source_digest))];
    const registrations = this.registrations.byDigests ? await this.registrations.byDigests(actor, digests) : null;
    if (registrations === null) throw new Error("registration lookup has no batch read");
    const axes = this.validations
      ? this.validations.axes ? await this.validations.axes(actor, heads.map((head) => ({ draft_id: head.draft_id, source_digest: head.source_digest }))) : null
      : new Map<string, AiNativeDraftValidationAxis>();
    if (axes === null) throw new Error("validation lookup has no batch read");
    const out = new Map<string, AiNativeDraftSummary | null>();
    for (const session of sessions) {
      const draft = facts.chosen.get(session.session_id);
      const head = draft ? facts.heads.get(draft.draft_id) : undefined;
      out.set(session.session_id, draft && head ? {
        draft_id: draft.draft_id,
        head_revision_id: head.revision_id,
        head_seq: head.seq,
        registration_state: registrations.has(head.source_digest) ? "DRAFT" : "NOT_REGISTERED",
        validation: axes.get(draft.draft_id) ?? "NOT_CHECKED",
      } : null);
    }
    return out;
  }
  // end A3 §9.3
}
