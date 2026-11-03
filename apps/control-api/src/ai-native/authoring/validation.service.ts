/**
 * S4-B2 · Check candidate (DX-124; guide `G:408-430`; route 15, read route
 * 16, port `AI_NATIVE_DRAFT_VALIDATION_LOOKUP` for the `draft_validation`
 * axis, tool `authoring.read_validation`).
 *
 * User route only: the upstream Import service signs the analyser principal
 * from the caller's `PortalUser` (`alpha-analysis.client.ts:35-45`), so the
 * controller passes `request.portalUser` through and nothing here fabricates
 * one (BR-20; the agent path reads validations and offers the user action,
 * BR-52). Steps: membership (upstream checks it only in its controller), the
 * revision of the draft with the expected digest (409
 * `VALIDATION_DIGEST_MISMATCH`), non-empty bytes (422
 * `VALIDATION_SOURCE_EMPTY`), idempotent replay, reuse of an unexpired record
 * on the same bytes ("already checked"), then either the digest claim of the
 * workspace (`ResearchMetadataRepository.findImportedAlphaDigestClaim`,
 * scope-only, Q-09) → parse only, outcome REGISTERED_BYTES (Q-08: the short
 * sentence, the registered analysis digest is not readable scope-only), or
 * `parse` then `gates` synchronously → PASS | FAIL | PARSE_FAILED, every
 * upstream field kept verbatim. Requested E2 modes are queued first as `vt_`
 * previews of the same bytes and listed on the record.
 *
 * What this service never does: call `register` or `activate`, read or
 * require evidence, fabricate a PortalUser, edit the source, drop an upstream
 * SKIPPED gate or its message, or turn an upstream refusal into a pass
 * (refusals keep `native_code` and status).
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import type { PortalUser } from "../../domain";
import { ResearchAlphaImportService } from "../../research/alpha-import.service";
import { ResearchMetadataRepository } from "../../research/repository";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AiNativeClock } from "../clock";
import { sha256Digest } from "../context/canonical";
import { newAiNativeId } from "../ids";
import type { AiNativeDraftValidationAxis } from "../session.contract";
import type { AiNativeDraftValidationLookup, DraftsLookupScope } from "../drafts/drafts.ports";
import {
  AiNativeUpstreamGatesSchema,
  AiNativeUpstreamParseSchema,
  AiNativeValidationSchema,
  /* S11-B1 (BR-61) */ AiNativeValidationLatestSchema,
  /* S11-B1 */ type AiNativeValidationLatest,
  type AiNativeValidation,
  type AiNativeValidationCreateRequest,
  type AiNativeValidationOutcome,
} from "./authoring.contract";
import { aiNativeDigestOfHex, etagOfAuthoring, mapUpstreamError, upstreamHex } from "./authoring.logic";
import { AI_NATIVE_AUTHORING_STORE, authoringNotReadable, type AiNativeAuthoringStore, type ValidationRow } from "./authoring.store";
import { AiNativeAuthoringInvalidation } from "./authoring.invalidation";
import { AiNativePreviewService } from "./preview.service";
/* S11-B1 (F7-03) */
import { authoringAffordances } from "./authoring.affordances";
import type { AiNativeActionAffordance } from "../session.contract";

export const VALIDATION_CREATE_OPERATION_ID = "aiNativeAuthoringValidationCreateV1";
/** Q-08 short form: shown for registered bytes (the registered version's analysis digest is not readable scope-only). */
export const REGISTERED_BYTES_STATEMENT = "registry already contains these bytes";

export type AuthoringConfig = Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_DRAFTS" | "FEATURE_AI_NATIVE_AUTHORING">;

export interface AuthoringActor {
  actorUserId: string;
  workspaceId: string;
}

export function authoringEnabled(config: AuthoringConfig): boolean {
  return config.FEATURE_AI_NATIVE === "true" && config.FEATURE_AI_NATIVE_DRAFTS === "true" && config.FEATURE_AI_NATIVE_AUTHORING === "true";
}

/** The public record; `expired` is derived from the upstream TTL at read time. */
export function toValidation(row: ValidationRow, now: number): AiNativeValidation {
  const body = {
    schema_version: "ai_native.validation.v1" as const,
    validation_id: row.validation_id,
    draft_id: row.draft_id,
    revision_id: row.revision_id,
    source_digest: row.source_digest,
    outcome: row.outcome,
    statement: row.statement,
    upstream_parse: row.upstream_parse,
    upstream_gates: row.upstream_gates,
    registry_match: row.registry_match,
    e2_preview_ids: row.e2_preview_ids,
    expires_at_utc_ms: row.expires_at_utc_ms,
    expired: row.outcome !== "REGISTERED_BYTES" && row.expires_at_utc_ms !== null && row.expires_at_utc_ms <= now,
    created_at_utc_ms: row.created_at_utc_ms,
  };
  return AiNativeValidationSchema.parse({ ...body, etag: etagOfAuthoring("val", [row.validation_id, body.expired]) });
}

/** The one sentence a record prints (hi-fi 03 §5 row `Check candidate`). */
export function statementOf(outcome: AiNativeValidationOutcome, gates: { gate_receipt_id: string; gates: readonly { n: number; state: string; message: string }[] } | null): string {
  if (outcome === "REGISTERED_BYTES") return REGISTERED_BYTES_STATEMENT;
  if (outcome === "PARSE_FAILED") return "the source did not parse · no gate ran";
  const failed = gates?.gates.find((gate) => gate.state === "FAIL");
  if (outcome === "FAIL" && failed) return `gate ${failed.n} FAIL · ${failed.message}`.slice(0, 500);
  return `gates pass · ${gates?.gate_receipt_id ?? "receipt"} on these bytes`.slice(0, 500);
}

/** DX-124 axis of a head: the newest record on these bytes in the workspace, else STALE when the draft was checked on other bytes. */
export function validationAxisOf(onBytes: ValidationRow | null, ofDraft: ValidationRow | null, now: number): AiNativeDraftValidationAxis {
  if (onBytes) {
    if (onBytes.outcome === "REGISTERED_BYTES") return "PASS";
    if (onBytes.expires_at_utc_ms !== null && onBytes.expires_at_utc_ms <= now) return "EXPIRED";
    return onBytes.outcome === "PASS" ? "PASS" : "FAIL";
  }
  return ofDraft ? "STALE" : "NOT_CHECKED";
}

@Injectable()
export class AiNativeValidationService implements AiNativeDraftValidationLookup {
  constructor(
    @Inject(AI_NATIVE_AUTHORING_STORE) private readonly store: AiNativeAuthoringStore,
    @Inject(ResearchAlphaImportService) private readonly imports: Pick<ResearchAlphaImportService, "parse" | "gates">,
    @Inject(ResearchMetadataRepository) private readonly research: Pick<ResearchMetadataRepository, "findImportedAlphaDigestClaim">,
    @Inject(AiNativePreviewService) private readonly previews: Pick<AiNativePreviewService, "create">,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: AuthoringConfig,
    @Optional() @Inject(AiNativeAuthoringInvalidation) private readonly drafts: Pick<AiNativeAuthoringInvalidation, "invalidate"> | null = null,
  ) {}

  enabled(): boolean {
    return authoringEnabled(this.config);
  }

  async create(user: PortalUser, actor: AuthoringActor, request: AiNativeValidationCreateRequest, requestId: string): Promise<{ validation: AiNativeValidation; replayed: boolean }> {
    const { idempotency_key: key, ...body } = request;
    const requestDigest = sha256Digest({ operation_id: VALIDATION_CREATE_OPERATION_ID, target: request.revision_id, body });
    const now = this.clock.now();
    const read = await this.store.withActor(actor, "read", async (tx) => {
      const prior = await tx.findCommandReceipt(actor.workspaceId, key);
      if (prior) {
        if (prior.operation_id !== VALIDATION_CREATE_OPERATION_ID || prior.request_digest !== requestDigest) {
          throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was used for a different request.", 409);
        }
        const row = await tx.getValidation(String(prior.response.validation_id));
        if (!row) throw AiNativeError.unavailable("The stored validation could not be read; retry with a new key.");
        return { replay: row } as const;
      }
      const draft = await tx.drafts.getDraft(request.draft_id);
      if (!draft || draft.workspace_id !== actor.workspaceId) throw authoringNotReadable();
      const revision = await tx.drafts.getRevision(request.revision_id);
      if (!revision || revision.draft_id !== draft.draft_id) throw authoringNotReadable();
      if (revision.source_digest !== request.expected_source_digest) {
        throw new AiNativeError("VALIDATION_DIGEST_MISMATCH", "These are not the bytes you reviewed; reload the revision before checking it.", 409);
      }
      if (revision.byte_length === 0 || revision.source_text.length === 0) {
        throw new AiNativeError("VALIDATION_SOURCE_EMPTY", "There is no source to check; write or apply a change first.", 422);
      }
      const reusable = (await tx.validationsByDigest(actor.workspaceId, revision.source_digest, 5))
        .find((row) => row.outcome === "REGISTERED_BYTES" || (row.outcome !== "PARSE_FAILED" && row.expires_at_utc_ms !== null && row.expires_at_utc_ms > now));
      return { replay: null, draft, revision, reusable: reusable ?? null } as const;
    });
    if (read.replay) return { validation: toValidation(read.replay, this.clock.now()), replayed: true };
    if (read.reusable && (request.e2 ?? []).length === 0) {
      // "already checked · <gate receipt> on these bytes": the existing record, nothing upstream is called again.
      return { validation: toValidation(read.reusable, this.clock.now()), replayed: true };
    }
    const { draft, revision } = read;
    const scope = { workspaceId: actor.workspaceId, actorUserId: actor.actorUserId };

    // E2 previews first: a refused preview refuses the check before anything is parsed upstream.
    const e2Ids: string[] = [];
    for (const [index, test] of (request.e2 ?? []).entries()) {
      const { preview } = await this.previews.create(actor, {
        draft_id: draft.draft_id,
        ...(request.session_id ? { session_id: request.session_id } : {}),
        target: { kind: "WORKSPACE_REVISION", revision_id: revision.revision_id },
        mode: test.mode,
        pins: test.pins,
        ...(test.baseline_revision_id ? { baseline_revision_id: test.baseline_revision_id } : {}),
        ...(test.baseline_pins ? { baseline_pins: test.baseline_pins } : {}),
        binding_ref: test.binding_ref,
        window: test.window,
        ...(test.second_window ? { second_window: test.second_window } : {}),
        ...(test.perturbation ? { perturbation: test.perturbation } : {}),
        ...(test.seed !== undefined ? { seed: test.seed } : {}),
        idempotency_key: `${key.slice(0, 100)}:e2:${index}`,
      }, { origin: "VALIDATION", taskId: null });
      e2Ids.push(preview.preview_id);
    }

    const hex = upstreamHex(revision.source_digest);
    const filename = `${(draft.alpha_id ?? draft.draft_id).slice(0, 120)}.py`;
    let outcome: AiNativeValidationOutcome;
    let parse: Record<string, unknown> | null = null;
    let gates: Record<string, unknown> | null = null;
    let registry: { alpha_version_id: string } | null = null;
    let expires: number | null = null;
    let statementGates: Parameters<typeof statementOf>[1] = null;
    try {
      const claim = await this.research.findImportedAlphaDigestClaim(scope, hex);
      const parsed = await this.imports.parse(user, scope, { originalFilename: filename, sourceText: revision.source_text, expectedSourceDigest: hex }, requestId);
      parse = AiNativeUpstreamParseSchema.parse(parsed) as Record<string, unknown>;
      expires = parsed.expires_at_utc_ms;
      if (claim) {
        outcome = "REGISTERED_BYTES";
        registry = { alpha_version_id: claim };
      } else if (!parsed.parse_ok) {
        outcome = "PARSE_FAILED";
      } else {
        const receipt = await this.imports.gates(user, scope, parsed.source_file_ref, requestId);
        gates = AiNativeUpstreamGatesSchema.parse(receipt) as Record<string, unknown>;
        statementGates = receipt;
        expires = receipt.expires_at_utc_ms;
        outcome = receipt.all_pass ? "PASS" : "FAIL";
      }
    } catch (error) {
      mapUpstreamError(error, "VALIDATION");
    }
    if (parse && (parse as { source_digest?: string }).source_digest !== hex) {
      throw new AiNativeError("VALIDATION_UNAVAILABLE", "The Import service did not attest to these exact bytes; nothing was recorded.", 503);
    }
    const row: ValidationRow = {
      validation_id: newAiNativeId("val"),
      workspace_id: actor.workspaceId,
      draft_id: draft.draft_id,
      revision_id: revision.revision_id,
      actor_user_id: actor.actorUserId,
      session_id: request.session_id ?? draft.session_id,
      source_digest: aiNativeDigestOfHex(hex),
      outcome: outcome!,
      statement: statementOf(outcome!, statementGates),
      upstream_parse: parse,
      upstream_gates: gates,
      registry_match: registry,
      e2_preview_ids: e2Ids,
      source_file_ref: parse ? String((parse as { source_file_ref: string }).source_file_ref) : null,
      gate_receipt_id: gates ? String((gates as { gate_receipt_id: string }).gate_receipt_id) : null,
      expires_at_utc_ms: expires,
      created_at_utc_ms: this.clock.now(),
    };
    const stored = await this.store.withActor(actor, "write", async (tx) => {
      const prior = await tx.findCommandReceipt(actor.workspaceId, key);
      if (prior) {
        const replay = await tx.getValidation(String(prior.response.validation_id));
        if (prior.request_digest !== requestDigest || !replay) throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was used for a different request.", 409);
        return { row: replay, replayed: true };
      }
      await tx.insertValidation(row);
      await tx.insertCommandReceipt({ workspace_id: actor.workspaceId, idempotency_key: key, operation_id: VALIDATION_CREATE_OPERATION_ID,
        actor_user_id: actor.actorUserId, request_digest: requestDigest, response: { validation_id: row.validation_id }, created_at_utc_ms: row.created_at_utc_ms });
      await tx.insertAudit({ audit_id: newAiNativeId("aud"), workspace_id: actor.workspaceId, actor_user_id: actor.actorUserId,
        operation_id: VALIDATION_CREATE_OPERATION_ID, effect_class: "PREVIEW_CANDIDATE", target_ref: row.validation_id, outcome: "APPLIED",
        reason_code: `VALIDATION_${row.outcome}`, created_at: row.created_at_utc_ms });
      return { row, replayed: false };
    });
    if (!stored.replayed && row.session_id) await this.drafts?.invalidate(actor, row.session_id).catch(() => null);
    return { validation: toValidation(stored.row, this.clock.now()), replayed: stored.replayed };
  }

  async get(actor: AuthoringActor, validationId: string): Promise<AiNativeValidation> {
    const row = await this.store.withActor(actor, "read", async (tx) => {
      const found = await tx.getValidation(validationId);
      if (!found || found.workspace_id !== actor.workspaceId) throw authoringNotReadable();
      return found;
    });
    return toValidation(row, this.clock.now());
  }

  /** The latest record on a revision's bytes, and the registration of those bytes (tool `authoring.read_validation`). */
  async latestOfRevision(actor: AuthoringActor, draftId: string, revisionId: string | null): Promise<{ revision_id: string; source_digest: string; validation: AiNativeValidation | null; registration_id: string | null }> {
    return this.store.withActor(actor, "read", async (tx) => {
      const draft = await tx.drafts.getDraft(draftId);
      if (!draft || draft.workspace_id !== actor.workspaceId) throw authoringNotReadable();
      const head = await tx.drafts.headRevision(draftId);
      const revision = revisionId ? await tx.drafts.getRevision(revisionId) : head ? await tx.drafts.getRevision(head.revision_id) : null;
      if (!revision || revision.draft_id !== draftId) throw authoringNotReadable();
      const [latest] = await tx.validationsByDigest(actor.workspaceId, revision.source_digest, 1);
      const registration = await tx.registrationByDigest(actor.workspaceId, revision.source_digest);
      return { revision_id: revision.revision_id, source_digest: revision.source_digest, validation: latest ? toValidation(latest, this.clock.now()) : null, registration_id: registration?.registration_id ?? null };
    });
  }

  /**
   * S11-B1 (BR-61, F7-17): `GET authoring/validations?draft_id&revision_id`.
   * The newest record on the revision's exact bytes (FAIL / EXPIRED read again
   * after a reload) and the newest record of the draft on other bytes as a
   * fact; a record on older bytes is never returned as the revision's own.
   */
  async latestForRevision(actor: AuthoringActor, draftId: string, revisionId: string | null): Promise<AiNativeValidationLatest> {
    const now = this.clock.now();
    const facts = await this.store.withActor(actor, "read", async (tx) => {
      const draft = await tx.drafts.getDraft(draftId);
      if (!draft || draft.workspace_id !== actor.workspaceId) throw authoringNotReadable();
      const head = await tx.drafts.headRevision(draftId);
      const revision = revisionId ? await tx.drafts.getRevision(revisionId) : head;
      if (!revision || revision.draft_id !== draftId) throw authoringNotReadable();
      const [onBytes] = await tx.validationsByDigest(actor.workspaceId, revision.source_digest, 1);
      const ofDraft = await tx.latestValidationOfDraft(draftId);
      return { revision, onBytes: onBytes ?? null, other: ofDraft && ofDraft.source_digest !== revision.source_digest ? ofDraft : null };
    });
    const body = {
      schema_version: "ai_native.validation_latest.v1" as const,
      draft_id: draftId,
      revision_id: facts.revision.revision_id,
      source_digest: facts.revision.source_digest,
      axis: validationAxisOf(facts.onBytes, facts.onBytes ? null : facts.other, now),
      validation: facts.onBytes ? toValidation(facts.onBytes, now) : null,
      other_bytes: facts.other ? { validation_id: facts.other.validation_id, revision_id: facts.other.revision_id, source_digest: facts.other.source_digest,
        outcome: facts.other.outcome, created_at_utc_ms: facts.other.created_at_utc_ms } : null,
      as_of_utc_ms: now,
    };
    const etag = etagOfAuthoring("vallatest", [draftId, body.revision_id, body.axis, body.validation?.etag ?? null, body.other_bytes?.validation_id ?? null, actor.actorUserId]);
    return AiNativeValidationLatestSchema.parse({ ...body, etag });
  }

  /**
   * S11-B1 (F7-03): the agent path's Check candidate / Register prerequisites
   * of a draft's head, computed by the same pure gates the snapshot publishes
   * to the UI (`authoringAffordances`). Read only: both actions stay the
   * user's clicks, because upstream Import signs its analyser principal from
   * the Portal user of the request (BR-52, proposal in the S11-B1 as-built).
   */
  async prerequisites(actor: AuthoringActor, draftId: string): Promise<{ head_revision_id: string; head_digest: string; check: AiNativeActionAffordance; register: AiNativeActionAffordance }> {
    const facts = await this.store.withActor(actor, "read", async (tx) => {
      const draft = await tx.drafts.getDraft(draftId);
      if (!draft || draft.workspace_id !== actor.workspaceId) throw authoringNotReadable();
      const head = await tx.drafts.headRevision(draftId);
      if (!head) throw authoringNotReadable();
      const registration = await tx.registrationByDigest(actor.workspaceId, head.source_digest);
      return { draft, head, registered: registration && registration.draft_id === draftId ? registration.alpha_version_id : null,
        elsewhere: registration && registration.draft_id !== draftId ? { alpha_version_id: registration.alpha_version_id, draft_id: registration.draft_id } : null };
    });
    const validation = await this.headFacts(actor, { draft_id: draftId, source_digest: facts.head.source_digest });
    const rows = authoringAffordances({
      contextRevision: 0, previewEnabled: false, authoringEnabled: true, mode: null, marketPinned: false, chartCurrentPreviewId: null,
      draft: { draft_id: draftId, head_revision_id: facts.head.revision_id, head_digest: facts.head.source_digest, owned: facts.draft.owner_user_id === actor.actorUserId,
        registered_alpha_version_id: facts.registered, registered_elsewhere: facts.elsewhere },
      validation: { axis: validation.axis, validation_id: validation.record?.validation_id ?? null, gate_receipt_id: validation.record?.gate_receipt_id ?? null,
        statement: validation.record?.statement ?? null, draft_id: validation.record?.draft_id ?? null },
    });
    const check = rows.find((row) => row.action_id === "authoring.validate")!;
    const register = rows.find((row) => row.action_id === "alpha.register_draft")!;
    return { head_revision_id: facts.head.revision_id, head_digest: facts.head.source_digest, check, register };
  }

  /** `AI_NATIVE_DRAFT_VALIDATION_LOOKUP` (DX-124): the derived axis of a head (never CHECKING, a browser state). */
  async axis(scope: DraftsLookupScope, head: { draft_id: string; revision_id: string; source_digest: string }): Promise<AiNativeDraftValidationAxis> {
    if (!this.enabled()) return "NOT_CHECKED";
    const facts = await this.headFacts(scope, head);
    return facts.axis;
  }

  /** A3 §9.3 (Resume summary): `axis` for a list page's draft heads, two reads in all; the rule of `headFacts`. */
  async axes(scope: DraftsLookupScope, heads: readonly { draft_id: string; source_digest: string }[]): Promise<ReadonlyMap<string, AiNativeDraftValidationAxis>> {
    if (!this.enabled() || heads.length === 0) return new Map(heads.map((head) => [head.draft_id, "NOT_CHECKED" as const]));
    const { onBytes, ofDrafts } = await this.store.withActor(scope, "read", async (tx) => ({
      onBytes: await tx.newestValidationsByDigests(scope.workspaceId, [...new Set(heads.map((head) => head.source_digest))]),
      ofDrafts: await tx.latestValidationsOfDrafts(heads.map((head) => head.draft_id)),
    }));
    const now = this.clock.now();
    return new Map(heads.map((head) => [head.draft_id, validationAxisOf(onBytes.find((row) => row.source_digest === head.source_digest) ?? null,
      ofDrafts.find((row) => row.draft_id === head.draft_id) ?? null, now)]));
  }

  /** The axis plus the record it came from (the affordances name its gate receipt). */
  async headFacts(scope: DraftsLookupScope, head: { draft_id: string; source_digest: string }): Promise<{ axis: AiNativeDraftValidationAxis; record: ValidationRow | null }> {
    return this.store.withActor(scope, "read", async (tx) => {
      const [onBytes] = await tx.validationsByDigest(scope.workspaceId, head.source_digest, 1);
      const ofDraft = onBytes ? null : await tx.latestValidationOfDraft(head.draft_id);
      return { axis: validationAxisOf(onBytes ?? null, ofDraft, this.clock.now()), record: onBytes ?? null };
    });
  }
}
