/**
 * S8-B1 · provider persistence port (migration 155) and its row shapes:
 * per-attempt bindings, egress consents and revocations, session provider
 * preferences. `AiNativeProviderRepository` implements it over PostgreSQL,
 * `AiNativeProviderMemoryStore` in memory for tests.
 *
 * A unit binds the session statements (145) and the provider statements to
 * one transaction, so a consent, its idempotent receipt, its audit row and
 * the snapshot invalidation commit together. `withActor` checks membership
 * before the work runs (neutral 404); `withSystem` is the turn worker's
 * scope-only unit (binding writes, consent reads), never reachable from a
 * browser route.
 *
 * What this port never does: update or delete a row (append-only), store a
 * `connection_ref`, a secret or a provider payload, take SQL from a caller,
 * or hold a transaction across a bridge call.
 */

import type { AiNativeEgressClass } from "../session.contract";
import type { AiNativeTx } from "../session.store";
import type { AiNativeProviderBinding } from "./provider.contract";

export type ProviderBindingRow = AiNativeProviderBinding;

export interface EgressConsentRow {
  consent_id: string;
  workspace_id: string;
  actor_user_id: string;
  model_profile_ref: string;
  classes: AiNativeEgressClass[];
  egress_policy_digest: string;
  idempotency_key: string;
  created_at_utc_ms: number;
}

export interface EgressRevocationRow {
  revocation_id: string;
  consent_id: string;
  workspace_id: string;
  actor_user_id: string;
  reason: string | null;
  idempotency_key: string;
  at_utc_ms: number;
}

export interface ProviderPreferenceRow {
  preference_id: string;
  session_id: string;
  workspace_id: string;
  actor_user_id: string;
  model_profile_ref: string;
  idempotency_key: string;
  created_at_utc_ms: number;
}

/** A tool-time egress refusal recorded on the attempt's TOOL_RESULT checkpoint (DX-239 b). */
export interface ToolEgressDenial {
  tool_call_id: string;
  data_class: AiNativeEgressClass;
  code: "EGRESS_CONSENT_REQUIRED" | "EGRESS_POLICY_DENIED" | "EGRESS_CLASS_UNKNOWN";
  model_profile_ref: string;
}

/**
 * S11-C2 (F11-07, BR-100): one server-side fact that makes an actor's cached
 * capability read stale on every instance (migration 164, append-only). The
 * newest row of (workspace, actor) is the invalidation key a cache entry is
 * read under.
 */
export type ProviderCacheInvalidationReason = "AUTH_REVOKED" | "CAPABILITY_REVISION_CHANGED" | "MEMBERSHIP_REVOKED" | "IDENTITY_CHANGED";

export interface ProviderCacheInvalidationRow {
  invalidation_id: string;
  workspace_id: string;
  actor_user_id: string;
  reason: ProviderCacheInvalidationReason;
  session_id: string | null;
  attempt_id: string | null;
  created_at_utc_ms: number;
}

/** Keyset boundary of a consent page (newest first). */
export interface ConsentBoundary {
  createdAtUtcMs: number;
  consentId: string;
}

/** Bound of the consent rows a validity check reads per (actor, workspace). */
export const PROVIDER_CONSENT_SCAN_LIMIT = 200;

export interface AiNativeProviderTx {
  insertBinding(row: ProviderBindingRow): Promise<void>;
  bindingOfAttempt(attemptId: string): Promise<ProviderBindingRow | null>;
  getBinding(bindingId: string): Promise<ProviderBindingRow | null>;
  latestBinding(sessionId: string): Promise<ProviderBindingRow | null>;
  /** For S8-D1's usage read (≤ 200 attempt ids). */
  bindingsByAttempts(attemptIds: readonly string[]): Promise<ProviderBindingRow[]>;

  insertConsent(row: EgressConsentRow): Promise<void>;
  getConsent(consentId: string): Promise<EgressConsentRow | null>;
  consentByKey(workspaceId: string, actorUserId: string, idempotencyKey: string): Promise<EgressConsentRow | null>;
  /** Newest first, strictly before `before` when given. */
  listConsents(workspaceId: string, actorUserId: string, before: ConsentBoundary | null, limit: number): Promise<EgressConsentRow[]>;
  insertRevocation(row: EgressRevocationRow): Promise<void>;
  revocationsOf(consentIds: readonly string[]): Promise<EgressRevocationRow[]>;

  insertPreference(row: ProviderPreferenceRow): Promise<void>;
  preferenceByKey(sessionId: string, idempotencyKey: string): Promise<ProviderPreferenceRow | null>;
  latestPreference(sessionId: string): Promise<ProviderPreferenceRow | null>;

  /** Tool-time egress refusals of one attempt (TOOL_RESULT checkpoints carrying an `egress` fact). */
  toolEgressDenials(attemptId: string): Promise<ToolEgressDenial[]>;

  /* S11-C2 (F11-07, BR-100): optional so older wirings keep compiling; absent → no shared invalidation key (the S8 per-instance cache). */
  insertCacheInvalidation?(row: ProviderCacheInvalidationRow): Promise<void>;
  /** The newest invalidation row of (workspace, actor), or null. */
  latestCacheInvalidation?(workspaceId: string, actorUserId: string): Promise<ProviderCacheInvalidationRow | null>;
  /**
   * S11-K3 (C-L6): the shared invalidation key of (workspace, actor) independent of any clock: the number of rows (append-only, no
   * DELETE grant, so it only grows) and the greatest id; null before any row. Preferred over `latestCacheInvalidation` when bound.
   */
  cacheInvalidationKey?(workspaceId: string, actorUserId: string): Promise<string | null>;
}

export interface AiNativeProviderUnit {
  session: AiNativeTx;
  provider: AiNativeProviderTx;
}

export interface AiNativeProviderStore {
  /** Membership of `workspaceId` is checked before `work` runs; a non-member gets the neutral 404. */
  withActor<T>(scope: { actorUserId: string; workspaceId: string }, mode: "read" | "write", work: (unit: AiNativeProviderUnit) => Promise<T>): Promise<T>;
  /** The module's own unit (turn worker, snapshot axis after its scope check); never reachable from a browser route. */
  withSystem<T>(work: (unit: AiNativeProviderUnit) => Promise<T>): Promise<T>;
}

/** A consent is valid when it is not revoked and was recorded under the current policy digest (Q-05). */
export function consentValid(row: EgressConsentRow, revoked: boolean, currentDigest: string): boolean {
  return !revoked && row.egress_policy_digest === currentDigest;
}
