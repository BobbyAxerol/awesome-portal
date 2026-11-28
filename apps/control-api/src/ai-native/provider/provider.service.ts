/**
 * S8-B1 · routes S8-1…S8-5 (DX-236, DX-239, DX-240): the actor's capability
 * read, the session provider preference, egress consent create / revoke and
 * the consent page.
 *
 * Every route runs inside the user request (S5 Q-02): membership and session
 * ownership first (one neutral 404), the bounded capability read before the
 * write transaction (never a transaction across a bridge call), then one
 * transaction with the row, its idempotent receipt (command receipts keyed by
 * workspace + key), an `EXPORT_NEW_PROVIDER` audit row and a
 * `snapshot.invalidated` (`PROVIDER_CHANGED` / `CONSENT_CHANGED`) on the
 * session. A preference takes effect at the next attempt only and is refused
 * while an attempt is live; the new profile's classes need their own consent.
 *
 * What it never does: connect a provider account (Bobby's flow, D-10), infer
 * a consent, accept a class that is not CONSENT_REQUIRED for the profile
 * under the current policy, touch a live attempt, or keep the PortalUser.
 */

import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";

import { AiNativeError } from "../ai-native.error";
import { AI_NATIVE_STORE } from "../ai-native.tokens";
import { AiNativeClock } from "../clock";
import { audit, ownedSession, priorReceipt, requestDigest, storeReceipt } from "../commands";
import { AiNativeEventsFanout } from "../events.fanout";
import { newAiNativeId } from "../ids";
import { toPublicEvent } from "../projection";
import type { AiNativeEvent } from "../session.contract";
import type { AiNativeStore, AiNativeTx, SessionRow } from "../session.store";
import { AiNativeCapabilityService, providerEtag } from "./capability.service";
import type {
  AiNativeEgressConsent,
  AiNativeEgressConsentPage,
  AiNativeEgressConsentRequest,
  AiNativeEgressConsentRevokeRequest,
  AiNativeProviderCapabilities,
  AiNativeProviderPreference,
  AiNativeProviderPreferenceRequest,
} from "./provider.contract";
import { AI_NATIVE_PROVIDER_STORE } from "./provider.tokens";
import { consentValid, type AiNativeProviderStore, type AiNativeProviderTx, type EgressConsentRow, type EgressRevocationRow } from "./provider.store";

export interface ProviderActor {
  actorUserId: string;
}

const BUSY_STATES = new Set(["RUNNING", "WAITING_APPROVAL", "WAITING_RESOURCE", "PAUSED"]);
const CONSENT_PAGE = 50;
const CursorSchema = z.object({ t: z.number().int().nonnegative(), i: z.string().regex(/^egc_[a-z2-7]{20}$/) }).strict();

function decodeCursor(cursor: string | undefined): { createdAtUtcMs: number; consentId: string } | null {
  if (cursor === undefined) return null;
  let raw: unknown = null;
  try {
    raw = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    raw = null;
  }
  const parsed = CursorSchema.safeParse(raw);
  if (!parsed.success) throw new AiNativeError("AI_NATIVE_SESSION_INVALID", "The consent list cursor is not valid.", 400);
  return { createdAtUtcMs: parsed.data.t, consentId: parsed.data.i };
}

function invalidationDraft(session: SessionRow, reason: "PROVIDER_CHANGED" | "CONSENT_CHANGED") {
  return {
    task_id: null, turn_id: null, attempt_id: null, type: "snapshot.invalidated" as const,
    payload: { snapshot_revision: session.snapshot_revision + 1, reason_code: reason },
  };
}

@Injectable()
export class AiNativeProviderService {
  constructor(
    @Inject(AI_NATIVE_STORE) private readonly sessions: AiNativeStore,
    @Inject(AI_NATIVE_PROVIDER_STORE) private readonly store: AiNativeProviderStore,
    @Inject(AiNativeCapabilityService) private readonly capabilities: AiNativeCapabilityService,
    @Inject(AiNativeEventsFanout) private readonly fanout: AiNativeEventsFanout,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
  ) {}

  /** S8-1: one bounded bridge call in this request on a cache miss; typed absence, never a 500 for a missing bridge. */
  async capabilitiesOf(actor: ProviderActor, sessionId: string): Promise<{ body: AiNativeProviderCapabilities; etag: string }> {
    const session = await this.owned(actor, sessionId);
    const preference = await this.store.withActor({ actorUserId: actor.actorUserId, workspaceId: session.workspace_id }, "read",
      (unit) => unit.provider.latestPreference(sessionId));
    const read = await this.capabilities.read(session.workspace_id, actor.actorUserId);
    const body = this.capabilities.project(read, preference?.model_profile_ref ?? null);
    return { body, etag: body.etag };
  }

  /** S8-2 (DX-240). */
  async setPreference(actor: ProviderActor, sessionId: string, request: AiNativeProviderPreferenceRequest): Promise<AiNativeProviderPreference> {
    const operationId = "aiNativeSessionProviderSetV1" as const;
    const digest = requestDigest(operationId, sessionId, { ...request, idempotency_key: undefined });
    const session = await this.owned(actor, sessionId);
    const read = await this.capabilities.read(session.workspace_id, actor.actorUserId);
    const outcome = await this.store.withActor({ actorUserId: actor.actorUserId, workspaceId: session.workspace_id }, "write", async ({ session: tx, provider }) => {
      const locked = await ownedSession(tx, actor.actorUserId, sessionId, true);
      const now = this.clock.now();
      const prior = await priorReceipt(tx, locked.workspace_id, request.idempotency_key, operationId, digest);
      if (prior) {
        await audit(tx, { workspace_id: locked.workspace_id, actor_user_id: actor.actorUserId, operation_id: operationId, effect_class: "EXPORT_NEW_PROVIDER",
          target_ref: sessionId, outcome: "REPLAYED", reason_code: null, at: now });
        return { result: { ...(prior as AiNativeProviderPreference), replayed: true }, events: [] as AiNativeEvent[] };
      }
      if ((await tx.activeTasks(sessionId)).some((task) => BUSY_STATES.has(task.state))) {
        throw new AiNativeError("AI_NATIVE_TASK_BUSY", "A task is still running in this session; the provider changes at the next attempt once it ends.", 409);
      }
      if (!read.profiles.some((entry) => entry.admitted && entry.profile.model_profile_ref === request.model_profile_ref)) {
        throw new AiNativeError("PROVIDER_PROFILE_NOT_ADMITTED", "This provider profile is not admitted for you in this workspace.", 409);
      }
      const row = {
        preference_id: newAiNativeId("prf"), session_id: sessionId, workspace_id: locked.workspace_id, actor_user_id: actor.actorUserId,
        model_profile_ref: request.model_profile_ref, idempotency_key: request.idempotency_key, created_at_utc_ms: now,
      };
      await provider.insertPreference(row);
      const result: AiNativeProviderPreference = {
        schema_version: "ai_native.provider_preference.v1", preference_id: row.preference_id, session_id: sessionId, model_profile_ref: row.model_profile_ref,
        actor_user_id: actor.actorUserId, created_at_utc_ms: now, replayed: false,
      };
      await storeReceipt(tx, { workspaceId: locked.workspace_id, idempotencyKey: request.idempotency_key, operationId, actorUserId: actor.actorUserId, digest, response: result, at: now });
      await audit(tx, { workspace_id: locked.workspace_id, actor_user_id: actor.actorUserId, operation_id: operationId, effect_class: "EXPORT_NEW_PROVIDER",
        target_ref: sessionId, outcome: "APPLIED", reason_code: null, at: now });
      const appended = await tx.appendEvents(sessionId, [invalidationDraft(locked, "PROVIDER_CHANGED")], now);
      return { result, events: appended.map(toPublicEvent) };
    });
    this.after(actor, session, outcome.events);
    return outcome.result;
  }

  /** S8-3 (DX-239). */
  async createConsent(actor: ProviderActor, request: AiNativeEgressConsentRequest): Promise<AiNativeEgressConsent> {
    const operationId = "aiNativeEgressConsentCreateV1" as const;
    const session = await this.owned(actor, request.session_id);
    const digest = requestDigest(operationId, session.workspace_id, { ...request, idempotency_key: undefined });
    const read = await this.capabilities.read(session.workspace_id, actor.actorUserId);
    const policyDigest = this.capabilities.policy.digest;
    const outcome = await this.store.withActor({ actorUserId: actor.actorUserId, workspaceId: session.workspace_id }, "write", async ({ session: tx, provider }) => {
      const locked = await ownedSession(tx, actor.actorUserId, request.session_id, true);
      const now = this.clock.now();
      const prior = await priorReceipt(tx, locked.workspace_id, request.idempotency_key, operationId, digest);
      if (prior) {
        await audit(tx, { workspace_id: locked.workspace_id, actor_user_id: actor.actorUserId, operation_id: operationId, effect_class: "EXPORT_NEW_PROVIDER",
          target_ref: String((prior as { consent_id?: unknown }).consent_id ?? ""), outcome: "REPLAYED", reason_code: null, at: now });
        const row = await provider.getConsent(String((prior as { consent_id?: unknown }).consent_id ?? ""));
        const consent = row ? await this.view(provider, row, policyDigest) : (prior as AiNativeEgressConsent);
        return { result: { ...consent, replayed: true }, events: [] as AiNativeEvent[], created: false };
      }
      if (request.egress_policy_digest !== undefined && request.egress_policy_digest !== policyDigest) {
        throw new AiNativeError("EGRESS_POLICY_CHANGED", "The egress policy changed since this was shown; review it again.", 409);
      }
      const entry = read.profiles.find((item) => item.profile.model_profile_ref === request.model_profile_ref) ?? null;
      if (!entry || request.classes.some((name) => entry.rules[name] !== "CONSENT_REQUIRED")) {
        throw new AiNativeError("EGRESS_CLASS_NOT_CONSENTABLE", "These data classes cannot be consented for this provider under the current policy.", 422);
      }
      const row: EgressConsentRow = {
        consent_id: newAiNativeId("egc"), workspace_id: locked.workspace_id, actor_user_id: actor.actorUserId, model_profile_ref: request.model_profile_ref,
        classes: [...request.classes], egress_policy_digest: policyDigest, idempotency_key: request.idempotency_key, created_at_utc_ms: now,
      };
      await provider.insertConsent(row);
      const result: AiNativeEgressConsent = { ...this.toPublic(row, null, policyDigest), replayed: false };
      await storeReceipt(tx, { workspaceId: locked.workspace_id, idempotencyKey: request.idempotency_key, operationId, actorUserId: actor.actorUserId, digest, response: result, at: now });
      await audit(tx, { workspace_id: locked.workspace_id, actor_user_id: actor.actorUserId, operation_id: operationId, effect_class: "EXPORT_NEW_PROVIDER",
        target_ref: row.consent_id, outcome: "APPLIED", reason_code: null, at: now });
      const appended = await tx.appendEvents(request.session_id, [invalidationDraft(locked, "CONSENT_CHANGED")], now);
      return { result, events: appended.map(toPublicEvent), created: true };
    });
    this.after(actor, session, outcome.events);
    return outcome.result;
  }

  /** S8-4 (DX-239): own consents only; blocks future egress, never claims recall. */
  async revokeConsent(actor: ProviderActor, consentId: string, request: AiNativeEgressConsentRevokeRequest): Promise<AiNativeEgressConsent> {
    const operationId = "aiNativeEgressConsentRevokeV1" as const;
    // Locate the consent's workspace (scope-only); a foreign or missing consent is the neutral 404.
    const located = await this.store.withSystem((unit) => unit.provider.getConsent(consentId));
    if (!located || located.actor_user_id !== actor.actorUserId) throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
    const digest = requestDigest(operationId, consentId, { ...request, idempotency_key: undefined });
    const policyDigest = this.capabilities.policy.digest;
    let session: SessionRow | null = null;
    const outcome = await this.store.withActor({ actorUserId: actor.actorUserId, workspaceId: located.workspace_id }, "write", async ({ session: tx, provider }) => {
      const now = this.clock.now();
      const target = request.session_id ? await ownedSession(tx, actor.actorUserId, request.session_id, true) : null;
      if (target && target.workspace_id !== located.workspace_id) throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
      session = target;
      const prior = await priorReceipt(tx, located.workspace_id, request.idempotency_key, operationId, digest);
      const row = (await provider.getConsent(consentId)) as EgressConsentRow;
      if (prior) {
        await audit(tx, { workspace_id: located.workspace_id, actor_user_id: actor.actorUserId, operation_id: operationId, effect_class: "EXPORT_NEW_PROVIDER",
          target_ref: consentId, outcome: "REPLAYED", reason_code: null, at: now });
        return { result: { ...(await this.view(provider, row, policyDigest)), replayed: true }, events: [] as AiNativeEvent[] };
      }
      if ((await provider.revocationsOf([consentId])).length > 0) {
        throw new AiNativeError("EGRESS_CONSENT_ALREADY_REVOKED", "This consent was already revoked.", 409);
      }
      const revocation: EgressRevocationRow = {
        revocation_id: newAiNativeId("egr"), consent_id: consentId, workspace_id: located.workspace_id, actor_user_id: actor.actorUserId,
        reason: request.reason ?? null, idempotency_key: request.idempotency_key, at_utc_ms: now,
      };
      await provider.insertRevocation(revocation);
      const result: AiNativeEgressConsent = { ...this.toPublic(row, revocation, policyDigest), replayed: false };
      await storeReceipt(tx, { workspaceId: located.workspace_id, idempotencyKey: request.idempotency_key, operationId, actorUserId: actor.actorUserId, digest, response: result, at: now });
      await audit(tx, { workspace_id: located.workspace_id, actor_user_id: actor.actorUserId, operation_id: operationId, effect_class: "EXPORT_NEW_PROVIDER",
        target_ref: consentId, outcome: "APPLIED", reason_code: null, at: now });
      const appended = target ? await tx.appendEvents(target.session_id, [invalidationDraft(target, "CONSENT_CHANGED")], now) : [];
      return { result, events: appended.map(toPublicEvent) };
    });
    this.capabilities.invalidate(actor.actorUserId, located.workspace_id);
    const target = session as SessionRow | null;
    if (target && outcome.events.length > 0) this.fanout.publish(target.session_id, outcome.events);
    return outcome.result;
  }

  /** S8-5: the actor's consents in the session's workspace, newest first, with `valid` against the current digest. */
  async listConsents(actor: ProviderActor, sessionId: string, cursor: string | undefined): Promise<{ body: AiNativeEgressConsentPage; etag: string }> {
    const before = decodeCursor(cursor);
    const session = await this.owned(actor, sessionId);
    const policyDigest = this.capabilities.policy.digest;
    const rows = await this.store.withActor({ actorUserId: actor.actorUserId, workspaceId: session.workspace_id }, "read", async ({ provider }) => {
      const page = await provider.listConsents(session.workspace_id, actor.actorUserId, before, CONSENT_PAGE + 1);
      const revocations = await provider.revocationsOf(page.map((row) => row.consent_id));
      return { page, revocations };
    });
    const byConsent = new Map(rows.revocations.map((row) => [row.consent_id, row]));
    const items = rows.page.slice(0, CONSENT_PAGE).map((row) => this.toPublic(row, byConsent.get(row.consent_id) ?? null, policyDigest));
    const last = items[items.length - 1];
    const next_cursor = rows.page.length > CONSENT_PAGE && last
      ? Buffer.from(JSON.stringify({ t: last.created_at_utc_ms, i: last.consent_id }), "utf8").toString("base64url")
      : null;
    const facts = { workspace_id: session.workspace_id, egress_policy_digest: policyDigest, items, next_cursor };
    const etag = providerEtag("cons", [actor.actorUserId, cursor ?? null, facts]);
    return { body: { schema_version: "ai_native.egress_consent_page.v1", ...facts, as_of_utc_ms: this.clock.now(), etag }, etag };
  }

  // ---------------------------------------------------------------- helpers

  /** Owner + current membership in one read unit, or the neutral 404 (F-04). */
  private owned(actor: ProviderActor, sessionId: string): Promise<SessionRow> {
    return this.sessions.withActor({ actorUserId: actor.actorUserId }, "read", (tx: AiNativeTx) => ownedSession(tx, actor.actorUserId, sessionId));
  }

  private after(actor: ProviderActor, session: SessionRow, events: AiNativeEvent[]): void {
    this.capabilities.invalidate(actor.actorUserId, session.workspace_id);
    if (events.length > 0) this.fanout.publish(session.session_id, events);
  }

  private async view(provider: AiNativeProviderTx, row: EgressConsentRow, policyDigest: string): Promise<AiNativeEgressConsent> {
    const revocation = (await provider.revocationsOf([row.consent_id]))[0] ?? null;
    return this.toPublic(row, revocation, policyDigest);
  }

  private toPublic(row: EgressConsentRow, revocation: EgressRevocationRow | null, policyDigest: string): AiNativeEgressConsent {
    return {
      schema_version: "ai_native.egress_consent.v1",
      consent_id: row.consent_id,
      workspace_id: row.workspace_id,
      actor_user_id: row.actor_user_id,
      model_profile_ref: row.model_profile_ref,
      classes: [...row.classes],
      egress_policy_digest: row.egress_policy_digest,
      created_at_utc_ms: row.created_at_utc_ms,
      revoked: revocation ? { revocation_id: revocation.revocation_id, reason: revocation.reason, at_utc_ms: revocation.at_utc_ms } : null,
      valid: consentValid(row, revocation !== null, policyDigest),
    };
  }
}
