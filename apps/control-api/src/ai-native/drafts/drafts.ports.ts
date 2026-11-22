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
  /** A3 §9.3 (Resume summary): `byDigest` for several digests in one read, keyed by digest (a digest with none is absent). */
  byDigests?(scope: DraftsLookupScope, sourceDigests: readonly string[]): Promise<ReadonlyMap<string, DraftRegistrationFacts>>;
}

export const NOT_REGISTERED_LOOKUP: AiNativeDraftRegistrationLookup = Object.freeze({
  byDigest: async () => null,
  byAlphaVersion: async () => null,
  byDigests: async () => new Map<string, DraftRegistrationFacts>(),
});

/** DI token: S4-B2 binds it to its validations store (DX-124); until then the axis is NOT_CHECKED. */
export const AI_NATIVE_DRAFT_VALIDATION_LOOKUP = Symbol("AI_NATIVE_DRAFT_VALIDATION_LOOKUP");

export interface AiNativeDraftValidationLookup {
  /** The derived validation state of the head (never CHECKING: that is a browser state). */
  axis(scope: DraftsLookupScope, head: { draft_id: string; revision_id: string; source_digest: string }): Promise<AiNativeDraftValidationAxis>;
  /** A3 §9.3 (Resume summary): `axis` for several heads in one read, keyed by draft id; the same rule. */
  axes?(scope: DraftsLookupScope, heads: readonly { draft_id: string; source_digest: string }[]): Promise<ReadonlyMap<string, AiNativeDraftValidationAxis>>;
}

/** DI token: S4-B2 binds it to its previews store (DX-122); until then no preview axis is published. */
export const AI_NATIVE_DRAFT_PREVIEW_AXIS = Symbol("AI_NATIVE_DRAFT_PREVIEW_AXIS");

export interface AiNativeDraftPreviewAxisReader {
  axis(scope: DraftsLookupScope, draft: { draft_id: string; head_revision_id: string }): Promise<AiNativePreviewAxis | null>;
  /**
   * S11-B1 (BR-60): the pins of the newest TARGET preview of these exact bytes
   * per origin (USER → user-selected, AGENT → suggested); null when previews
   * are off here. Optional so S4 test fakes stay valid.
   */
  latestPins?(scope: DraftsLookupScope, draft: { draft_id: string; source_digest: string }): Promise<DraftPreviewPins | null>;
}

/** S11-B1 (BR-60): newest TARGET preview pins of one revision's bytes, per origin. */
export interface DraftPreviewPins {
  USER: { preview_id: string; pins: Record<string, number | string | { decimal: string }> } | null;
  AGENT: { preview_id: string; pins: Record<string, number | string | { decimal: string }> } | null;
}

/**
 * S11-B1 (BR-115): DI token of the analysis read a draft origin ANALYSIS
 * resolves through (bound in `ai-native.module.ts` to the S3 analysis
 * service's own `get`, so its session-owner check and its refusal of
 * preview rows apply). Unbound: every ANALYSIS origin answers 422
 * `DRAFT_ORIGIN_NOT_READABLE`.
 */
export const AI_NATIVE_DRAFT_ANALYSIS_LOOKUP = Symbol("AI_NATIVE_DRAFT_ANALYSIS_LOOKUP");

/** S11-B1 (BR-115): the facts of one analysis attempt a draft may cite (verbatim from the analysis read). */
export interface DraftAnalysisFacts {
  analysis_id: string;
  session_id: string;
  kind: "CANDLE_FEATURES" | "EPISODES" | "EVENT_STUDY" | "FORMULA";
  definition_version: string;
  question: string;
  spec_digest: string;
  code_digest: string;
  /** The canonical JSON the job carried as its code, when the read publishes it. */
  code_rendered: string | null;
  /** The canonical JSON of `{kind, definition_version, parameters}` of the spec (what `code_rendered` spells). */
  definition_json: string;
  binding_ref: string | null;
  attempt: { attempt_id: string; ordinal: number; status: string };
  artifacts: Array<{ artifact_key: string; kind: string; state: string; digest: string | null }>;
}

export interface AiNativeDraftAnalysisLookup {
  /** The attempt of an analysis the actor may read, or null (missing, foreign, a preview row, an unknown ordinal: one answer). */
  attempt(scope: DraftsLookupScope, analysisId: string, attemptOrdinal: number): Promise<DraftAnalysisFacts | null>;
}

/** DI token of the snapshot hook the session service reads (bound to `AiNativeDraftsService`). */
export const AI_NATIVE_DRAFT_AXIS = Symbol("AI_NATIVE_DRAFT_AXIS");
