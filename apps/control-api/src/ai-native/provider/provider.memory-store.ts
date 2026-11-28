/**
 * S8-B1 · in-memory `AiNativeProviderStore` for provider, gateway and
 * conformance tests.
 *
 * It is never registered in the Nest module and never used by a route. A
 * unit runs inside one unit of work of the in-memory session store and binds
 * its own rows; a throw restores every state, like one PostgreSQL
 * transaction. It keeps the migration 155 rules a test can observe: one
 * binding per attempt, unique idempotency keys, one revocation per consent,
 * the target guards (same actor and workspace), append-only rows.
 */

import { AiNativeError } from "../ai-native.error";
import type { AiNativeMemoryStore as SessionMemoryStore } from "../session.memory-store";
import type { AiNativeTx } from "../session.store";
import { toolEgressDenialOf } from "./provider.repository";
import type {
  AiNativeProviderStore,
  AiNativeProviderTx,
  AiNativeProviderUnit,
  EgressConsentRow,
  EgressRevocationRow,
  ProviderBindingRow,
  ProviderCacheInvalidationRow,
  ProviderPreferenceRow,
  ToolEgressDenial,
} from "./provider.store";

const clone = <T>(value: T): T => structuredClone(value);

interface ProviderMemoryState {
  bindings: ProviderBindingRow[];
  consents: EgressConsentRow[];
  revocations: EgressRevocationRow[];
  preferences: ProviderPreferenceRow[];
  /** S11-C2 (F11-07, BR-100): migration 164 rows. */
  invalidations: ProviderCacheInvalidationRow[];
}

const newest = <R>(rows: R[], at: (row: R) => number, id: (row: R) => string) =>
  [...rows].sort((left, right) => at(right) - at(left) || (id(right) > id(left) ? 1 : id(right) < id(left) ? -1 : 0));

export class AiNativeProviderMemoryStore implements AiNativeProviderStore {
  state: ProviderMemoryState = { bindings: [], consents: [], revocations: [], preferences: [], invalidations: [] /* S11-C2 */ };

  constructor(readonly sessions: SessionMemoryStore) {}

  withActor<T>(scope: { actorUserId: string; workspaceId: string }, mode: "read" | "write", work: (unit: AiNativeProviderUnit) => Promise<T>): Promise<T> {
    return this.sessions.withActor({ actorUserId: scope.actorUserId }, mode, async (session) => {
      if (!(await session.isMember(scope.workspaceId, scope.actorUserId))) {
        throw new AiNativeError("AI_NATIVE_NOT_READABLE", "AI Native resource was not found.", 404);
      }
      return this.guarded(session, work);
    });
  }

  withSystem<T>(work: (unit: AiNativeProviderUnit) => Promise<T>): Promise<T> {
    return this.sessions.withSystem((session) => this.guarded(session, work));
  }

  private async guarded<T>(session: AiNativeTx, work: (unit: AiNativeProviderUnit) => Promise<T>): Promise<T> {
    const saved = clone(this.state);
    try {
      return await work({ session, provider: this.tx(session) });
    } catch (error) {
      this.state = saved;
      throw error;
    }
  }

  private tx(session: AiNativeTx): AiNativeProviderTx {
    const s = () => this.state;
    const sessionOwned = async (sessionId: string, workspaceId: string, actorUserId: string) => {
      const row = await session.getSession(sessionId);
      return row !== null && row.workspace_id === workspaceId && row.owner_user_id === actorUserId;
    };
    return {
      insertBinding: async (row) => {
        if (s().bindings.some((item) => item.binding_id === row.binding_id || item.attempt_id === row.attempt_id)) throw Object.assign(new Error("duplicate binding"), { code: "23505" });
        const attempt = await session.getAttempt(row.attempt_id);
        const turn = attempt ? await session.getTurn(attempt.turn_id) : null;
        if (!turn || turn.session_id !== row.session_id || !(await sessionOwned(row.session_id, row.workspace_id, row.actor_user_id))) {
          throw Object.assign(new Error("binding target guard"), { code: "23514" });
        }
        s().bindings.push(clone(row));
      },
      bindingOfAttempt: async (attemptId) => clone(s().bindings.find((row) => row.attempt_id === attemptId) ?? null),
      getBinding: async (bindingId) => clone(s().bindings.find((row) => row.binding_id === bindingId) ?? null),
      latestBinding: async (sessionId) => clone(newest(s().bindings.filter((row) => row.session_id === sessionId), (row) => row.created_at_utc_ms, (row) => row.binding_id)[0] ?? null),
      bindingsByAttempts: async (attemptIds) => clone(s().bindings.filter((row) => attemptIds.includes(row.attempt_id)).slice(0, 200)),
      insertConsent: async (row) => {
        if (s().consents.some((item) => item.consent_id === row.consent_id
          || (item.workspace_id === row.workspace_id && item.actor_user_id === row.actor_user_id && item.idempotency_key === row.idempotency_key))) {
          throw Object.assign(new Error("duplicate consent"), { code: "23505" });
        }
        s().consents.push(clone(row));
      },
      getConsent: async (consentId) => clone(s().consents.find((row) => row.consent_id === consentId) ?? null),
      consentByKey: async (workspaceId, actorUserId, key) =>
        clone(s().consents.find((row) => row.workspace_id === workspaceId && row.actor_user_id === actorUserId && row.idempotency_key === key) ?? null),
      listConsents: async (workspaceId, actorUserId, before, limit) => clone(newest(
        s().consents.filter((row) => row.workspace_id === workspaceId && row.actor_user_id === actorUserId
          && (before === null || row.created_at_utc_ms < before.createdAtUtcMs || (row.created_at_utc_ms === before.createdAtUtcMs && row.consent_id < before.consentId))),
        (row) => row.created_at_utc_ms, (row) => row.consent_id).slice(0, limit)),
      insertRevocation: async (row) => {
        if (s().revocations.some((item) => item.revocation_id === row.revocation_id || item.consent_id === row.consent_id)) {
          throw Object.assign(new Error("duplicate revocation"), { code: "23505" });
        }
        const consent = s().consents.find((item) => item.consent_id === row.consent_id);
        if (!consent || consent.workspace_id !== row.workspace_id || consent.actor_user_id !== row.actor_user_id) {
          throw Object.assign(new Error("revocation target guard"), { code: "23514" });
        }
        s().revocations.push(clone(row));
      },
      revocationsOf: async (consentIds) => clone(s().revocations.filter((row) => consentIds.includes(row.consent_id))),
      insertPreference: async (row) => {
        if (s().preferences.some((item) => item.preference_id === row.preference_id || (item.session_id === row.session_id && item.idempotency_key === row.idempotency_key))) {
          throw Object.assign(new Error("duplicate preference"), { code: "23505" });
        }
        if (!(await sessionOwned(row.session_id, row.workspace_id, row.actor_user_id))) throw Object.assign(new Error("preference target guard"), { code: "23514" });
        s().preferences.push(clone(row));
      },
      preferenceByKey: async (sessionId, key) => clone(s().preferences.find((row) => row.session_id === sessionId && row.idempotency_key === key) ?? null),
      latestPreference: async (sessionId) =>
        clone(newest(s().preferences.filter((row) => row.session_id === sessionId), (row) => row.created_at_utc_ms, (row) => row.preference_id)[0] ?? null),
      toolEgressDenials: async (attemptId) => this.sessions.state.checkpoints
        .filter((row) => row.attempt_id === attemptId && row.kind === "TOOL_RESULT")
        .map((row) => toolEgressDenialOf(row.tool_call_id, row.payload))
        .filter((denial): denial is ToolEgressDenial => denial !== null),
      // S11-C2 (F11-07, BR-100): the migration 164 rules a test can observe (unique id, workspace exists as a member scope, attempt needs a session).
      insertCacheInvalidation: async (row) => {
        if (s().invalidations.some((item) => item.invalidation_id === row.invalidation_id)) throw Object.assign(new Error("duplicate invalidation"), { code: "23505" });
        if (row.attempt_id !== null && row.session_id === null) throw Object.assign(new Error("invalidation attempt shape"), { code: "23514" });
        // S11-K3 (C-L11, migration 170): the session is of the row's workspace and the attempt is of that session.
        const session = row.session_id === null ? null : this.sessions.state.sessions[row.session_id];
        const attempt = row.attempt_id === null ? null : this.sessions.state.attempts[row.attempt_id];
        if ((row.session_id !== null && session?.workspace_id !== row.workspace_id)
          || (row.attempt_id !== null && this.sessions.state.turns[attempt?.turn_id ?? ""]?.session_id !== row.session_id)) {
          throw Object.assign(new Error("invalidation outside the target guard"), { code: "23514" });
        }
        s().invalidations.push(clone(row));
      },
      latestCacheInvalidation: async (workspaceId, actorUserId) => clone(newest(
        s().invalidations.filter((row) => row.workspace_id === workspaceId && row.actor_user_id === actorUserId),
        (row) => row.created_at_utc_ms, (row) => row.invalidation_id)[0] ?? null),
      // S11-K3 (C-L6): count + greatest id, the same key as the repository (no clock involved).
      cacheInvalidationKey: async (workspaceId, actorUserId) => {
        const rows = s().invalidations.filter((row) => row.workspace_id === workspaceId && row.actor_user_id === actorUserId);
        return rows.length === 0 ? null : `${rows.length}:${rows.map((row) => row.invalidation_id).sort().at(-1)}`;
      },
    };
  }
}
