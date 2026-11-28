/**
 * A3-E (A3 §10.1–§10.2; DX-431, DX-436 (1), DX-S12-P2A-1) · the authority a
 * unit of AI Native work acts under, persisted with the work and re-checked
 * before every new effect.
 *
 * Two kinds of binding, never a token or a cookie:
 * - PORTAL_SESSION: written from the request's Portal session when a person
 *   sends, retries, answers a card or resumes a task (the attempt row, or the
 *   outbox row of a continuation). It names the session id, the account
 *   generation (`session_version`) it was issued under and the session's
 *   absolute expiry. The turn may read, use tools and send to the provider
 *   only while that session is still ACTIVE, not idle- or absolute-expired,
 *   and the account is ACTIVE at the same generation. Logout, expiry, a
 *   revoke-all or a password change therefore stops new tool / read / egress
 *   / write work of the turn; nothing is resumed until the person acts again
 *   from a live session (that request writes a new binding).
 * - DURABLE_GRANT: the explicit consent of a finite batch (its START row).
 *   It outlives the browser session by design (A3 §10.2 last row), bounded by
 *   its approval's expiry, its scopes (DISPATCH only), the account generation
 *   at consent, the person being ACTIVE and still a member; the batch's own
 *   gates (budget, stop rules, plan head) stay where they are.
 *
 * Account active ≠ Portal session: a PORTAL_SESSION binding is never
 * satisfied by the account alone, and a missing binding is never upgraded to
 * one (AUTHORITY_UNBOUND, fail-closed once the reader is wired).
 *
 * `authorityRefusal` is pure so the dispatch-time permit (A3-D) and the
 * gateway share one rule; `PortalAuthorityFactsReader` reads the facts
 * read-only (no session touch, no lazy retire) from the Control API pool.
 * Membership is a fact the caller reads in its own unit (the gateway's
 * `isMember`, the runner's experiments unit), so the same transaction that
 * acts is the one that saw it.
 */

import { Inject, Injectable } from "@nestjs/common";
import type { Pool } from "pg";
import { z } from "zod";

import type { AuthSession, PortalUser } from "../../domain";
import { UsersRepository } from "../../repos/users";
import { CONTROL_API_POOL } from "../../tokens";

export const AI_NATIVE_AUTHORITY_FACTS = Symbol("AI_NATIVE_AUTHORITY_FACTS");

export const AI_NATIVE_AUTHORITY_SCOPES = ["TOOL", "EGRESS", "DISPATCH"] as const;
export type AiNativeAuthorityScope = (typeof AI_NATIVE_AUTHORITY_SCOPES)[number];

const UtcMs = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const Ref = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);

export const AiNativeAuthorityBindingSchema = z.object({
  schema_version: z.literal("ai_native.authority_binding.v1"),
  kind: z.enum(["PORTAL_SESSION", "DURABLE_GRANT"]),
  actor_user_id: z.string().min(1).max(256),
  workspace_id: z.string().min(1).max(256),
  /** The Portal session's id (auth_sessions.session_id), never its token; null for a DURABLE_GRANT not tied to one. */
  portal_session_id: Ref.nullable(),
  /** The account generation (`session_version`) the binding was written under; a revoke-all or a password change moves it. */
  user_generation: z.number().int().min(0).max(2_147_483_647),
  scopes: z.array(z.enum(AI_NATIVE_AUTHORITY_SCOPES)).min(1).max(AI_NATIVE_AUTHORITY_SCOPES.length),
  /** The approval a DURABLE_GRANT carries out (null on a session binding). */
  approval_ref: Ref.nullable(),
  /** The consent row of a DURABLE_GRANT (null on a session binding). */
  grant_ref: Ref.nullable(),
  /** Session: its absolute expiry; grant: its approval's expiry. Nothing new is started at or after it. */
  expires_at_utc_ms: UtcMs,
  bound_at_utc_ms: UtcMs,
}).strict();
export type AiNativeAuthorityBinding = z.infer<typeof AiNativeAuthorityBindingSchema>;

/** The Portal session a request came in with (from the session guard; never the token). */
export interface AiNativeRequestAuthority {
  portalSessionId: string;
  userGeneration: number;
  absoluteExpiresAtUtcMs: number;
}

/** The request authority of a guarded request's Portal session (id, generation, absolute expiry; the token never leaves the guard). */
export function requestAuthorityOf(session: Pick<AuthSession, "sessionId" | "sessionVersion" | "absoluteExpiresAt"> | undefined): AiNativeRequestAuthority | undefined {
  if (!session) return undefined;
  return { portalSessionId: session.sessionId, userGeneration: session.sessionVersion, absoluteExpiresAtUtcMs: session.absoluteExpiresAt.getTime() };
}

export const CHAT_SESSION_SCOPES: readonly AiNativeAuthorityScope[] = Object.freeze(["TOOL", "EGRESS"]);

/** The session binding a person's request writes (null when the request carried no Portal session, e.g. an in-process caller). */
export function sessionBindingOf(authority: AiNativeRequestAuthority | undefined, actorUserId: string, workspaceId: string, nowUtcMs: number)
  : AiNativeAuthorityBinding | null {
  if (!authority) return null;
  return AiNativeAuthorityBindingSchema.parse({
    schema_version: "ai_native.authority_binding.v1", kind: "PORTAL_SESSION", actor_user_id: actorUserId, workspace_id: workspaceId,
    portal_session_id: authority.portalSessionId, user_generation: authority.userGeneration, scopes: [...CHAT_SESSION_SCOPES],
    approval_ref: null, grant_ref: null, expires_at_utc_ms: authority.absoluteExpiresAtUtcMs, bound_at_utc_ms: nowUtcMs,
  });
}

/** The durable grant of a batch START: DISPATCH only, until its approval expires. */
export function grantBindingOf(input: { authority: AiNativeRequestAuthority | undefined; actorUserId: string; workspaceId: string;
  approvalId: string; continuationId: string; approvalExpiresAtUtcMs: number; nowUtcMs: number }): AiNativeAuthorityBinding | null {
  if (!input.authority) return null;
  return AiNativeAuthorityBindingSchema.parse({
    schema_version: "ai_native.authority_binding.v1", kind: "DURABLE_GRANT", actor_user_id: input.actorUserId, workspace_id: input.workspaceId,
    portal_session_id: input.authority.portalSessionId, user_generation: input.authority.userGeneration, scopes: ["DISPATCH"],
    approval_ref: input.approvalId, grant_ref: input.continuationId, expires_at_utc_ms: input.approvalExpiresAtUtcMs, bound_at_utc_ms: input.nowUtcMs,
  });
}

/** A stored binding as read back (jsonb, payload): the strict shape or null — an unreadable binding is treated as none. */
export function parseAuthorityBinding(value: unknown): AiNativeAuthorityBinding | null {
  const parsed = AiNativeAuthorityBindingSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export interface PortalSessionFacts {
  user_id: string;
  state: "ACTIVE" | "REVOKED" | "EXPIRED";
  session_version: number;
  idle_expires_at_utc_ms: number;
  absolute_expires_at_utc_ms: number;
}

export interface AuthorityFacts {
  user: Pick<PortalUser, "status" | "mustChangePassword" | "sessionVersion"> & { archivedAt?: Date | null } | null;
  /** Read only for a PORTAL_SESSION binding; null = no such session. */
  session?: PortalSessionFacts | null;
  /** The caller's own membership read; undefined = the caller checks membership itself. */
  member?: boolean;
}

export type AuthorityRefusal =
  | "AUTHORITY_UNBOUND"
  | "AUTHORITY_SCOPE_NOT_BOUND"
  | "AUTHORITY_ACTOR_MISMATCH"
  | "ACTOR_NOT_FOUND"
  | "ACTOR_NOT_ACTIVE"
  | "ACTOR_PASSWORD_CHANGE_REQUIRED"
  | "ACTOR_GENERATION_CHANGED"
  | "MEMBERSHIP_REVOKED"
  | "PORTAL_SESSION_ENDED"
  | "PORTAL_SESSION_EXPIRED"
  | "GRANT_EXPIRED";

/**
 * The first reason this binding may not start new work of `scope` now, or null. Order: the binding itself, the account, the
 * membership the caller read, then the session (or the grant's expiry). Pure: no clock, no store.
 */
export function authorityRefusal(binding: AiNativeAuthorityBinding | null, facts: AuthorityFacts, scope: AiNativeAuthorityScope,
  nowUtcMs: number, expect?: { actorUserId: string; workspaceId: string }): AuthorityRefusal | null {
  if (binding === null) return "AUTHORITY_UNBOUND";
  if (!binding.scopes.includes(scope)) return "AUTHORITY_SCOPE_NOT_BOUND";
  if (expect && (expect.actorUserId !== binding.actor_user_id || expect.workspaceId !== binding.workspace_id)) return "AUTHORITY_ACTOR_MISMATCH";
  const user = facts.user;
  if (user === null) return "ACTOR_NOT_FOUND";
  if (user.status !== "ACTIVE" || (user.archivedAt !== null && user.archivedAt !== undefined)) return "ACTOR_NOT_ACTIVE";
  if (user.mustChangePassword) return "ACTOR_PASSWORD_CHANGE_REQUIRED";
  if (user.sessionVersion !== binding.user_generation) return "ACTOR_GENERATION_CHANGED";
  if (facts.member === false) return "MEMBERSHIP_REVOKED";
  if (binding.kind === "DURABLE_GRANT") return binding.expires_at_utc_ms <= nowUtcMs ? "GRANT_EXPIRED" : null;
  const session = facts.session ?? null;
  if (session === null || session.user_id !== binding.actor_user_id || session.state === "REVOKED") return "PORTAL_SESSION_ENDED";
  if (session.session_version !== binding.user_generation) return "ACTOR_GENERATION_CHANGED";
  if (session.state === "EXPIRED" || session.absolute_expires_at_utc_ms <= nowUtcMs || session.idle_expires_at_utc_ms <= nowUtcMs
    || binding.expires_at_utc_ms <= nowUtcMs) return "PORTAL_SESSION_EXPIRED";
  return null;
}

export interface AiNativeAuthorityFactsReader {
  /** The account and (for a session binding) its Portal session as they are now; read-only, kept nowhere. */
  facts(binding: AiNativeAuthorityBinding): Promise<AuthorityFacts>;
}

@Injectable()
export class PortalAuthorityFactsReader implements AiNativeAuthorityFactsReader {
  private readonly users: UsersRepository;

  constructor(@Inject(CONTROL_API_POOL) private readonly pool: Pool) {
    this.users = new UsersRepository(pool);
  }

  async facts(binding: AiNativeAuthorityBinding): Promise<AuthorityFacts> {
    const user = await this.users.findById(binding.actor_user_id);
    if (binding.kind !== "PORTAL_SESSION" || binding.portal_session_id === null) return { user };
    // Read-only on purpose: no last-seen touch (a background turn must not keep a session alive) and no lazy retire.
    const row = (await this.pool.query<{ user_id: string; state: PortalSessionFacts["state"]; session_version: number; idle_expires_at: Date; absolute_expires_at: Date }>(
      "SELECT user_id, state, session_version, idle_expires_at, absolute_expires_at FROM auth_sessions WHERE session_id = $1",
      [binding.portal_session_id])).rows[0];
    return {
      user,
      session: row ? { user_id: row.user_id, state: row.state, session_version: Number(row.session_version),
        idle_expires_at_utc_ms: row.idle_expires_at.getTime(), absolute_expires_at_utc_ms: row.absolute_expires_at.getTime() } : null,
    };
  }
}
