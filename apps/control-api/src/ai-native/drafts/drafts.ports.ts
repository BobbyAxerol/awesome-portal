/**
 * S4-B1 ports the drafts module reads through and S4-B2 binds (DX-118,
 * DX-124, DX-122). Each has a default that states the truth while nothing is
 * bound: no registration, NOT_CHECKED, no preview axis.
 *
 * What these ports never do: write, call upstream Research with a fabricated
 * user, or let the drafts module read `ai_native.registrations`,
 * `validations` or `previews` directly (those tables belong to S4-B2's
 * migration 150).
 */

import type { AiNativeDraftValidationAxis, AiNativePreviewAxis } from "../session.contract";

export interface DraftsLookupScope {
  workspaceId: string;
  actorUserId: string;
}

/** DI token: S4-B2 binds it to its registrations store; until then every lookup answers "not registered". */
export const AI_NATIVE_DRAFT_REGISTRATION_LOOKUP = Symbol("AI_NATIVE_DRAFT_REGISTRATION_LOOKUP");

export interface DraftRegistrationFacts {
  registration_id: string;
  alpha_id: string;
  alpha_version_id: string;
  source_digest: string;
  /** The AI Native draft revision whose bytes were registered (null when reused from an existing claim). */
  draft_id: string | null;
  revision_id: string | null;
}

export interface AiNativeDraftRegistrationLookup {
  /** The AI Native registration of these exact bytes in the workspace (`UNIQUE(workspace_id, source_digest)`), or null. */
  byDigest(scope: DraftsLookupScope, sourceDigest: string): Promise<DraftRegistrationFacts | null>;
  /** The AI Native registration of an upstream version id in the workspace, or null (DX-118 REGISTERED_VERSION origin). */
  byAlphaVersion(scope: DraftsLookupScope, alphaVersionId: string): Promise<DraftRegistrationFacts | null>;
}

export const NOT_REGISTERED_LOOKUP: AiNativeDraftRegistrationLookup = Object.freeze({
  byDigest: async () => null,
  byAlphaVersion: async () => null,
});

/** DI token: S4-B2 binds it to its validations store (DX-124); until then the axis is NOT_CHECKED. */
export const AI_NATIVE_DRAFT_VALIDATION_LOOKUP = Symbol("AI_NATIVE_DRAFT_VALIDATION_LOOKUP");

export interface AiNativeDraftValidationLookup {
  /** The derived validation state of the head (never CHECKING: that is a browser state). */
  axis(scope: DraftsLookupScope, head: { draft_id: string; revision_id: string; source_digest: string }): Promise<AiNativeDraftValidationAxis>;
}

/** DI token: S4-B2 binds it to its previews store (DX-122); until then no preview axis is published. */
export const AI_NATIVE_DRAFT_PREVIEW_AXIS = Symbol("AI_NATIVE_DRAFT_PREVIEW_AXIS");

export interface AiNativeDraftPreviewAxisReader {
  axis(scope: DraftsLookupScope, draft: { draft_id: string; head_revision_id: string }): Promise<AiNativePreviewAxis | null>;
}

/** DI token of the snapshot hook the session service reads (bound to `AiNativeDraftsService`). */
export const AI_NATIVE_DRAFT_AXIS = Symbol("AI_NATIVE_DRAFT_AXIS");
