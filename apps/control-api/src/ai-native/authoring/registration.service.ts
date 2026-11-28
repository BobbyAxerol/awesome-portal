/**
 * S4-B2 · Register DRAFT (DX-125; guide `G:418-430`, `G:1390`; routes 17–18,
 * port `AI_NATIVE_DRAFT_REGISTRATION_LOOKUP` for the S4-B1 registered-head
 * lock, DX-118).
 *
 * User route only (`request.portalUser` is passed through; the upstream
 * register signs the analyser principal from it). Preconditions: the
 * validation of this workspace, outcome PASS and unexpired, or
 * REGISTERED_BYTES (else 409 `REGISTRATION_GATES_REQUIRED` /
 * `REGISTRATION_VALIDATION_EXPIRED`); the draft head still holds the
 * validated bytes (else 409 `REGISTRATION_VALIDATION_STALE`); the
 * acknowledged digest equals the validated digest (409
 * `REGISTRATION_ACK_MISMATCH`, the review card's binding); the actor owns the
 * draft (V1, neutral 403). Then: a stored receipt for the key or the bytes
 * answers again (`replayed: true`; a duplicate click with a fresh key still
 * yields one `reg_`); a digest claim of the workspace means the bytes are
 * registered already → `REUSED_EXISTING` (no upstream write; `recovered:
 * true` when this validation expected a new registration — the crash window
 * after an upstream commit); else `ResearchAlphaImportService.register` and
 * the upstream response is stored verbatim (`NEW`). The receipt row is
 * inserted under the S4-B1 draft advisory lock (BR-55) with
 * `UNIQUE(workspace_id, source_digest)`.
 *
 * What this service never does: call `activate` (the receipt says
 * `activation: NOT_REQUESTED`), read or require evidence (RV45-04, I12),
 * register bytes other than the validated revision's, fabricate a
 * PortalUser, or retry an upstream refusal (kept with `native_code`).
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { PortalUser } from "../../domain";
import { ResearchAlphaImportService } from "../../research/alpha-import.service";
import { ResearchMetadataRepository } from "../../research/repository";
import { P04_DELTA_ALPHA_ID } from "../../research/p04-delta.binding";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AiNativeClock } from "../clock";
import { sha256Digest } from "../context/canonical";
import { newAiNativeId } from "../ids";
import type { AiNativeDraftRegistrationLookup, DraftRegistrationFacts, DraftsLookupScope } from "../drafts/drafts.ports";
import {
  AiNativeRegistrationReceiptSchema,
  AiNativeUpstreamRegistrationSchema,
  type AiNativeRegistrationCreateRequest,
  type AiNativeRegistrationReceipt,
} from "./authoring.contract";
import { mapUpstreamError, upstreamHex } from "./authoring.logic";
import { AI_NATIVE_AUTHORING_STORE, AiNativeAuthoringConcurrentWrite, authoringNotReadable, type AiNativeAuthoringStore, type RegistrationRow } from "./authoring.store";
import { AiNativeAuthoringInvalidation } from "./authoring.invalidation";
import { authoringEnabled, type AuthoringActor, type AuthoringConfig } from "./validation.service";

export const REGISTRATION_CREATE_OPERATION_ID = "aiNativeAuthoringRegistrationCreateV1";
const ALPHA_ID = /^[a-z][a-z0-9-]{2,63}$/;

export function toRegistrationReceipt(row: RegistrationRow, replayed: boolean): AiNativeRegistrationReceipt {
  return AiNativeRegistrationReceiptSchema.parse({
    schema_version: "ai_native.registration.v1",
    registration_id: row.registration_id,
    mode: row.mode,
    alpha_id: row.alpha_id,
    alpha_version_id: row.alpha_version_id,
    version_label: row.version_label,
    lifecycle_state: row.lifecycle_state,
    activation: "NOT_REQUESTED",
    source_digest: row.source_digest,
    validation_id: row.validation_id,
    gate_receipt_id: row.gate_receipt_id,
    draft_id: row.draft_id,
    revision_id: row.revision_id,
    replayed,
    recovered: row.recovered,
    upstream: row.upstream,
    registered_at_utc_ms: row.created_at_utc_ms,
  });
}

function factsOf(row: RegistrationRow): DraftRegistrationFacts {
  return { registration_id: row.registration_id, alpha_id: row.alpha_id, alpha_version_id: row.alpha_version_id, source_digest: row.source_digest,
    draft_id: row.draft_id, revision_id: row.revision_id };
}

@Injectable()
export class AiNativeRegistrationService implements AiNativeDraftRegistrationLookup {
  constructor(
    @Inject(AI_NATIVE_AUTHORING_STORE) private readonly store: AiNativeAuthoringStore,
    @Inject(ResearchAlphaImportService) private readonly imports: Pick<ResearchAlphaImportService, "register">,
    @Inject(ResearchMetadataRepository) private readonly research: Pick<ResearchMetadataRepository, "findImportedAlphaDigestClaim" | "listImportedAlphaVersions">,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: AuthoringConfig,
    @Optional() @Inject(AiNativeAuthoringInvalidation) private readonly drafts: Pick<AiNativeAuthoringInvalidation, "invalidate"> | null = null,
  ) {}

  enabled(): boolean {
    return authoringEnabled(this.config);
  }

  async create(user: PortalUser, actor: AuthoringActor, request: AiNativeRegistrationCreateRequest, requestId: string): Promise<{ receipt: AiNativeRegistrationReceipt; replayed: boolean }> {
    const { idempotency_key: key, ...body } = request;
    const requestDigest = sha256Digest({ operation_id: REGISTRATION_CREATE_OPERATION_ID, target: request.validation_id, body });
    const now = this.clock.now();
    const read = await this.store.withActor(actor, "read", async (tx) => {
      const prior = await tx.findCommandReceipt(actor.workspaceId, key);
      if (prior) {
        if (prior.operation_id !== REGISTRATION_CREATE_OPERATION_ID || prior.request_digest !== requestDigest) {
          throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was used for a different request.", 409);
        }
        const row = await tx.getRegistration(String(prior.response.registration_id));
        if (!row) throw AiNativeError.unavailable("The stored registration could not be read; retry with a new key.");
        return { replay: row } as const;
      }
      const validation = await tx.getValidation(request.validation_id);
      if (!validation || validation.workspace_id !== actor.workspaceId) throw authoringNotReadable();
      const draft = await tx.drafts.getDraft(validation.draft_id);
      if (!draft || draft.workspace_id !== actor.workspaceId) throw authoringNotReadable();
      if (draft.owner_user_id !== actor.actorUserId) throw authoringNotReadable(403);
      if (request.acknowledged_source_digest !== validation.source_digest) {
        throw new AiNativeError("REGISTRATION_ACK_MISMATCH", "The reviewed bytes are not the checked bytes; review the registration again.", 409);
      }
      const existing = await tx.registrationByDigest(actor.workspaceId, validation.source_digest);
      if (existing) return { replay: existing } as const;
      const head = await tx.drafts.headRevision(draft.draft_id);
      if (!head || head.source_digest !== validation.source_digest) {
        throw new AiNativeError("REGISTRATION_VALIDATION_STALE", "The draft moved since these bytes were checked; check the current head first.", 409);
      }
      if (validation.outcome === "FAIL" || validation.outcome === "PARSE_FAILED") {
        throw new AiNativeError("REGISTRATION_GATES_REQUIRED", "The gates did not pass on these bytes; apply a fix and check again.", 409);
      }
      if (validation.outcome === "PASS" && (validation.expires_at_utc_ms === null || validation.expires_at_utc_ms <= now)) {
        throw new AiNativeError("REGISTRATION_VALIDATION_EXPIRED", "The gate receipt expired; check the same bytes again before registering.", 409);
      }
      const alphaId = request.alpha_id ?? draft.alpha_id;
      if (!alphaId || !ALPHA_ID.test(alphaId) || alphaId === P04_DELTA_ALPHA_ID) {
        throw new AiNativeError("REGISTRATION_ALPHA_ID_INVALID", "Name the alpha id this version registers under (lowercase, 3-64 characters; never the built-in alpha).", 422);
      }
      return { replay: null, validation, draft, alphaId } as const;
    });
    if (read.replay) return { receipt: toRegistrationReceipt(read.replay, true), replayed: true };
    const { validation, draft, alphaId } = read;
    const scope = { workspaceId: actor.workspaceId, actorUserId: actor.actorUserId };
    const hex = upstreamHex(validation.source_digest);

    let row: RegistrationRow;
    try {
      const claim = await this.research.findImportedAlphaDigestClaim(scope, hex);
      if (claim) {
        const version = await this.registeredVersion(scope, claim, alphaId);
        row = {
          registration_id: newAiNativeId("reg"), workspace_id: actor.workspaceId, draft_id: draft.draft_id, revision_id: validation.revision_id,
          validation_id: validation.validation_id, actor_user_id: actor.actorUserId, mode: "REUSED_EXISTING",
          // The validation expected a new registration (PASS), yet the bytes are claimed: an earlier register committed upstream.
          recovered: validation.outcome === "PASS",
          alpha_id: version?.alpha_id && ALPHA_ID.test(version.alpha_id) ? version.alpha_id : alphaId,
          alpha_version_id: claim, version_label: version?.version_label ?? null, lifecycle_state: version?.lifecycle_state ?? "DRAFT",
          source_digest: validation.source_digest, gate_receipt_id: validation.gate_receipt_id, upstream: null, created_at_utc_ms: now,
        };
      } else {
        if (!validation.source_file_ref) throw new AiNativeError("REGISTRATION_GATES_REQUIRED", "These bytes have no upstream source reference; check them again.", 409);
        const response = await this.imports.register(user, scope, {
          sourceFileRef: validation.source_file_ref, alphaId, ...(validation.gate_receipt_id ? { gateReceiptId: validation.gate_receipt_id } : {}),
        }, requestId);
        const upstream = AiNativeUpstreamRegistrationSchema.parse(response);
        if (upstream.source_digest !== hex) {
          throw new AiNativeError("REGISTRATION_UPSTREAM_REFUSED", "The Import service registered other bytes than the checked ones; nothing was recorded.", 503);
        }
        row = {
          registration_id: newAiNativeId("reg"), workspace_id: actor.workspaceId, draft_id: draft.draft_id, revision_id: validation.revision_id,
          validation_id: validation.validation_id, actor_user_id: actor.actorUserId, mode: "NEW", recovered: false,
          alpha_id: alphaId, alpha_version_id: response.alpha_version_id, version_label: response.version_label, lifecycle_state: "DRAFT",
          source_digest: validation.source_digest, gate_receipt_id: validation.gate_receipt_id,
          upstream: response as unknown as Record<string, unknown>, created_at_utc_ms: this.clock.now(),
        };
      }
    } catch (error) {
      mapUpstreamError(error, "REGISTRATION");
    }
    let stored: { row: RegistrationRow; replayed: boolean };
    try {
      stored = await this.store.withActor(actor, "write", async (tx) => {
        // BR-55: the same advisory lock as an S4-B1 head move, so no SAVE / APPLY / RESTORE interleaves with this insert.
        await tx.drafts.lockDraft(draft.draft_id);
        const prior = await tx.findCommandReceipt(actor.workspaceId, key);
        if (prior) {
          const replay = await tx.getRegistration(String(prior.response.registration_id));
          if (prior.request_digest !== requestDigest || !replay) throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was used for a different request.", 409);
          return { row: replay, replayed: true };
        }
        const existing = await tx.registrationByDigest(actor.workspaceId, row.source_digest);
        if (existing) return { row: existing, replayed: true };
        await tx.insertRegistration(row);
        await tx.insertCommandReceipt({ workspace_id: actor.workspaceId, idempotency_key: key, operation_id: REGISTRATION_CREATE_OPERATION_ID,
          actor_user_id: actor.actorUserId, request_digest: requestDigest, response: { registration_id: row.registration_id }, created_at_utc_ms: row.created_at_utc_ms });
        await tx.insertAudit({ audit_id: newAiNativeId("aud"), workspace_id: actor.workspaceId, actor_user_id: actor.actorUserId,
          operation_id: REGISTRATION_CREATE_OPERATION_ID, effect_class: "REGISTER_DRAFT", target_ref: row.registration_id, outcome: "APPLIED",
          reason_code: row.mode === "NEW" ? null : row.recovered ? "REGISTRATION_RECOVERED" : "REGISTRATION_REUSED_EXISTING", created_at: row.created_at_utc_ms });
        return { row, replayed: false };
      });
    } catch (error) {
      if (!(error instanceof AiNativeAuthoringConcurrentWrite)) throw error;
      // A concurrent registration of the same bytes won the unique key: answer with it.
      const winner = await this.store.withActor(actor, "read", (tx) => tx.registrationByDigest(actor.workspaceId, row.source_digest));
      if (!winner) throw error;
      stored = { row: winner, replayed: true };
    }
    if (!stored.replayed && draft.session_id) await this.drafts?.invalidate(actor, draft.session_id).catch(() => null);
    return { receipt: toRegistrationReceipt(stored.row, stored.replayed), replayed: stored.replayed };
  }

  async get(actor: AuthoringActor, registrationId: string): Promise<AiNativeRegistrationReceipt> {
    const row = await this.store.withActor(actor, "read", async (tx) => {
      const found = await tx.getRegistration(registrationId);
      if (!found || found.workspace_id !== actor.workspaceId) throw authoringNotReadable();
      return found;
    });
    return toRegistrationReceipt(row, false);
  }

  /** `AI_NATIVE_DRAFT_REGISTRATION_LOOKUP.byDigest` (DX-118): the AI Native registration of these bytes, or null. */
  async byDigest(scope: DraftsLookupScope, sourceDigest: string): Promise<DraftRegistrationFacts | null> {
    // Not gated by the authoring flag: a registered head stays locked even if registration is switched off later.
    const row = await this.store.withActor(scope, "read", (tx) => tx.registrationByDigest(scope.workspaceId, sourceDigest));
    return row ? factsOf(row) : null;
  }

  /** A3 §9.3 (Resume summary): `byDigest` for a list page's draft heads, one read. */
  async byDigests(scope: DraftsLookupScope, sourceDigests: readonly string[]): Promise<ReadonlyMap<string, DraftRegistrationFacts>> {
    const rows = sourceDigests.length === 0 ? [] : await this.store.withActor(scope, "read", (tx) => tx.registrationsByDigests(scope.workspaceId, sourceDigests));
    return new Map(rows.map((row) => [row.source_digest, factsOf(row)]));
  }

  async byAlphaVersion(scope: DraftsLookupScope, alphaVersionId: string): Promise<DraftRegistrationFacts | null> {
    const row = await this.store.withActor(scope, "read", (tx) => tx.registrationByAlphaVersion(scope.workspaceId, alphaVersionId));
    return row ? factsOf(row) : null;
  }

  /** The registry row of a claimed version (scope-only read, Q-09): the alpha's first page, then the workspace's first page. */
  private async registeredVersion(scope: { workspaceId: string; actorUserId: string }, alphaVersionId: string, alphaIdHint: string)
    : Promise<{ alpha_id: string; version_label: string; lifecycle_state: RegistrationRow["lifecycle_state"] } | null> {
    for (const alphaId of [alphaIdHint, undefined]) {
      const page = await this.research.listImportedAlphaVersions(scope, alphaId, null);
      const row = page.rows.find((item) => item.alphaVersionId === alphaVersionId);
      if (row) return { alpha_id: row.alphaId, version_label: row.versionLabel, lifecycle_state: row.lifecycleState };
    }
    return null;
  }
}
