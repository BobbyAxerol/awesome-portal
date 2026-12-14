import { Pool, type PoolClient } from "pg";
import { createHmac } from "node:crypto";
import {
  AuthSession,
  ContextState,
  GENERIC_LOGIN_ERROR,
  PortalPrincipal,
  PortalUser,
  VerifiedAccessIdentity,
  normalizeEmail,
  randomId,
} from "../domain";
import { ControlApiConfig } from "../config";
import { AuditRepository } from "../repos/audit";
import { BindingsRepository } from "../repos/bindings";
import { CredentialsRepository, type PasswordCredential } from "../repos/credentials";
import { SessionsRepository } from "../repos/sessions";
import { UsersRepository } from "../repos/users";
import { Argon2CredentialService, constantTimeEqual, randomToken, sha256 } from "./argon";
import { CloudflareJwtError, CloudflareJwtVerifier } from "./cloudflare";
import { isAcceptablePassword, validatePassword } from "./policy";
import { PrincipalService } from "./principal";
import { withTransaction } from "../db/pool";
import { accessDigest } from "../execution-v2/access-policy";
import { CurrentHumanMutations, type CurrentHumanMutationBinding } from "../execution-v2/current-human-mutations";
import { CurrentHumanLeaseError } from "../execution-v2/current-human-candidate";
import { StreamRevocationHints, hintSessionEnded, hintUserAuthorityChanged } from "./stream-revocation-hints";

/** Dedicated access-subject marker of a Research acceptance session (never a Cloudflare subject). */
export const RESEARCH_ACCEPTANCE_ACCESS_SUBJECT = "research-acceptance:v1";
/** Hard cap on one acceptance session: the Plan B grant window (2 hours). */
export const RESEARCH_ACCEPTANCE_MAX_TTL_SECONDS = 7200;

export class AuthError extends Error {
  constructor(
    public readonly code: string,
    public readonly message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

export interface SessionResult {
  sessionId: string;
  token: string;
  csrfToken: string;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
}

export interface AuthContextResult {
  state: ContextState;
  principal: PortalPrincipal | null;
  accessIdentity: { sub: string; email: string } | null;
}

type CredentialProof =
  | { kind: "ACTIVATION"; activationId: string }
  | { kind: "PASSWORD"; activationId: null; password: PasswordCredential };

export class AuthService {
  readonly users: UsersRepository;
  readonly bindings: BindingsRepository;
  readonly credentials: CredentialsRepository;
  readonly sessions: SessionsRepository;
  readonly audit: AuditRepository;
  readonly verifier: CloudflareJwtVerifier | null;
  /** Fast-purge hints for realtime streams of this process (BE-P18). Never authority; see `stream-revocation-hints.ts`. */
  readonly streamHints = new StreamRevocationHints();

  constructor(
    readonly pool: Pool,
    readonly config: ControlApiConfig,
    readonly argon2: Argon2CredentialService,
    private readonly currentHumanMutations?: CurrentHumanMutations,
  ) {
    if (currentHumanMutations && !currentHumanMutations.usesPool(pool))
      throw new Error("CURRENT_HUMAN_MUTATION_POOL_MISMATCH");
    this.users = new UsersRepository(pool);
    this.bindings = new BindingsRepository(pool);
    this.credentials = new CredentialsRepository(pool);
    this.sessions = new SessionsRepository(pool);
    this.audit = new AuditRepository(pool);
    this.verifier =
      config.AUTH_MODE === "dev"
        ? null
        : new CloudflareJwtVerifier({
            issuer: config.CLOUDFLARE_ACCESS_ISSUER!,
            audience: config.CLOUDFLARE_ACCESS_AUD!,
            jwksUri: config.CLOUDFLARE_ACCESS_JWKS_URI!,
            allowedEmailDomain: config.CLOUDFLARE_ALLOWED_EMAIL_DOMAIN,
            jwksCacheTtlSeconds: config.JWKS_CACHE_TTL_SECONDS,
          });
  }

  // ------------------------------------------------------------- access

  async verifyAccessIdentity(
    assertion: string | undefined,
    devEmail: string | undefined,
  ): Promise<VerifiedAccessIdentity> {
    if (this.config.AUTH_MODE === "dev") {
      const email = /^[a-z0-9._%+-]+@azdag\.com$/.test(devEmail ?? "")
        ? devEmail!
        : "dev@azdag.com";
      return {
        sub: `dev-${normalizeEmail(email)}`,
        email,
        normalizedEmail: normalizeEmail(email),
        iss: "dev",
        aud: "dev",
        authenticationTime: new Date(),
        tokenExpiresAt: new Date(Date.now() + 60_000),
      };
    }
    return this.verifier!.verify(assertion);
  }

  // ------------------------------------------------------------ context

  async context(
    assertion: string | undefined,
    sessionToken: string | undefined,
    devEmail: string | undefined,
  ): Promise<AuthContextResult> {
    let identity: VerifiedAccessIdentity;
    try {
      identity = await this.verifyAccessIdentity(assertion, devEmail);
    } catch (error) {
      await this.audit.record({
        eventType: "access_jwt_rejected",
        accessSubject: null,
        result: "DENIED",
        reasonCode: error instanceof CloudflareJwtError ? error.code : "ACCESS_JWT_INVALID",
      });
      return { state: "ACCESS_REQUIRED", principal: null, accessIdentity: null };
    }

    let session = sessionToken ? await this.sessionFromToken(sessionToken) : null;
    if (session && session.state !== "ACTIVE") {
      session = null;
    }
    if (session) {
      // In production, both authentication factors must name the same user.
      // Local preview's explicit dev identity remains a separate, non-CF mode.
      if (this.config.AUTH_MODE !== "dev") {
        const binding = await this.bindings.findByProviderIdentity(identity.iss, identity.sub);
        if (!binding || binding.userId !== session.userId || session.accessSubject !== identity.sub) {
          return { state: "APP_LOGIN_REQUIRED", principal: null,
            accessIdentity: { sub: identity.sub, email: identity.email } };
        }
      }
      const user = await this.users.findById(session.userId);
      if (user && user.status === "DISABLED") {
        return {
          state: "ACCOUNT_DISABLED",
          principal: null,
          accessIdentity: { sub: identity.sub, email: identity.email },
        };
      }
      if (user && user.mustChangePassword) {
        return {
          state: "PASSWORD_CHANGE_REQUIRED",
          principal: null,
          accessIdentity: { sub: identity.sub, email: identity.email },
        };
      }
      if (user) {
        const principal = await this.principalFor(user, session);
        return {
          state: "AUTHENTICATED",
          principal,
          accessIdentity: { sub: identity.sub, email: identity.email },
        };
      }
    }

    const binding = await this.bindings.findByProviderIdentity(
      identity.iss,
      identity.sub,
    );
    if (!binding) {
      return {
        state: "APP_LOGIN_REQUIRED",
        principal: null,
        accessIdentity: { sub: identity.sub, email: identity.email },
      };
    }
    await this.bindings.touch(binding.bindingId);
    const user = await this.users.findById(binding.userId);
    if (!user) {
      return {
        state: "APP_LOGIN_REQUIRED",
        principal: null,
        accessIdentity: { sub: identity.sub, email: identity.email },
      };
    }
    if (user.status === "DISABLED") {
      return {
        state: "ACCOUNT_DISABLED",
        principal: null,
        accessIdentity: { sub: identity.sub, email: identity.email },
      };
    }
    /*
     * A4-1 item 4 · the activation dead end.
     *
     * Everything above has already been proved: Cloudflare Access verified
     * this identity, and the binding says this identity IS this Portal user.
     * Only here — never before — is it safe to say more than the generic
     * answer, because the only person who can read it is the account's own
     * holder asking about their own account.
     *
     * The condition is narrow on purpose. `must_change_password` means login
     * accepts an activation credential and nothing else (`verifyCredential`);
     * no usable activation therefore means no possible credential, not a wrong
     * one. Reported as APP_LOGIN_REQUIRED, that account is invited to retype a
     * credential that cannot exist, forever, while each attempt walks it
     * closer to a lockout.
     *
     * Deliberately NOT reached when a live session exists: a first-login user
     * mid-change-password has already CONSUMED their activation, so they have
     * no usable one by definition. That branch returns PASSWORD_CHANGE_REQUIRED
     * above and must keep doing so — testing recovery there would divert every
     * legitimate first login into a dead end.
     */
    if (
      user.mustChangePassword &&
      !(await this.credentials.hasUsableActivation(user.userId))
    ) {
      await this.audit.recordSecurityDecision({
        eventType: "activation_recovery_required",
        targetUserId: user.userId,
        result: "DENIED",
        reasonCode: "NO_USABLE_ACTIVATION",
      });
      return {
        state: "ACTIVATION_RECOVERY_REQUIRED",
        principal: null,
        accessIdentity: { sub: identity.sub, email: identity.email },
      };
    }
    // Without a Portal session the user must complete 01B first: the
    // activation/password login creates the session (and its CSRF secret)
    // that PASSWORD_CHANGE_REQUIRED's change-password call depends on.
    // Reporting PASSWORD_CHANGE_REQUIRED here strands an unauthenticated
    // visitor on frame 01C with no CSRF token (observed 2026-08-25).
    return {
      state: "APP_LOGIN_REQUIRED",
      principal: null,
      accessIdentity: { sub: identity.sub, email: identity.email },
    };
  }

  // -------------------------------------------------------------- login

  async login(input: {
    assertion: string | undefined;
    devEmail?: string;
    username: string;
    credential: string;
    requestId?: string;
    sourceIp?: string;
  }): Promise<SessionResult> {
    let identity: VerifiedAccessIdentity;
    try {
      identity = await this.verifyAccessIdentity(input.assertion, input.devEmail);
    } catch (error) {
      await this.audit.record({
        eventType: "login_denied_access",
        result: "DENIED",
        reasonCode: error instanceof CloudflareJwtError ? error.code : "ACCESS_JWT_INVALID",
        requestId: input.requestId,
        sourceIp: input.sourceIp,
      });
      throw new AuthError("ACCESS_REQUIRED", GENERIC_LOGIN_ERROR, 401);
    }

    const user = await this.users.findByUsername(input.username.trim());
    if (!user || user.status === "DISABLED") {
      /*
       * A4-FE-BE-GAP-02 · pay the argon2 cost even though there is nothing to
       * check. Returning here immediately made "no such user" measurably
       * faster than a wrong password, which is a username oracle anyone can
       * read with one request and a stopwatch.
       */
      await this.argon2.verifyAgainstDecoy();
      await this.audit.record({
        eventType: "login_failed_unknown_user",
        targetUserId: user?.userId ?? null,
        accessSubject: identity.sub,
        result: "FAILURE",
        reasonCode: "UNKNOWN_OR_DISABLED_USER",
        requestId: input.requestId,
        sourceIp: input.sourceIp,
      });
      throw new AuthError("INVALID_CREDENTIALS", GENERIC_LOGIN_ERROR, 401);
    }

    if (this.config.AUTH_MODE === "dev" && !input.devEmail?.trim()) {
      const devBindings = await this.bindings.findByUser(user.userId);
      const devBinding = devBindings.find((b) => b.issuer === "dev");
      if (devBinding) {
        identity = await this.verifyAccessIdentity(undefined, devBinding.normalizedEmail);
      }
    }

    const binding = await this.bindings.findByProviderIdentity(
      identity.iss,
      identity.sub,
    );
    const targetBindings = await this.bindings.findByUser(user.userId);
    if ((binding && binding.userId !== user.userId) ||
        (targetBindings.length > 0 && !targetBindings.some((b) => b.issuer === identity.iss && b.subject === identity.sub))) {
      await this.argon2.verifyAgainstDecoy();
      await this.audit.record({
        eventType: "login_denied_binding_conflict",
        targetUserId: user.userId,
        accessSubject: identity.sub,
        result: "DENIED",
        reasonCode: "IDENTITY_BINDING_CONFLICT",
        requestId: input.requestId,
        sourceIp: input.sourceIp,
      });
      throw new AuthError("INVALID_CREDENTIALS", GENERIC_LOGIN_ERROR, 401);
    }
    const emailBinding = await this.bindings.findByProviderEmail(
      identity.iss,
      identity.email,
    );
    if (emailBinding && emailBinding.userId !== user.userId) {
      await this.argon2.verifyAgainstDecoy();
      await this.audit.record({
        eventType: "login_denied_binding_conflict",
        targetUserId: user.userId,
        accessSubject: identity.sub,
        result: "DENIED",
        reasonCode: "IDENTITY_BINDING_CONFLICT",
        requestId: input.requestId,
        sourceIp: input.sourceIp,
      });
      throw new AuthError("INVALID_CREDENTIALS", GENERIC_LOGIN_ERROR, 401);
    }

    const credentialProof = await this.verifyCredential(user, input.credential);
    const locked = user.lockedUntil !== null && user.lockedUntil > new Date();

    /*
     * A4-1 · the lock stops guessing; it does not stop the account's owner.
     *
     * The lock used to be checked BEFORE the credential, so anyone who knew a
     * username could hold that account shut by failing logins against it: ten
     * wrong guesses, and the real holder was refused for the whole window no
     * matter what they typed. Against the single Portal owner — the only
     * account that can administer anything, and the only one who could lift
     * the lock — that is a denial of service with no way out from inside the
     * product.
     *
     * Deciding after the credential is known removes it. A correct credential
     * is not a guess, so it is admitted and the lock is cleared with the
     * counters below. A wrong one is still refused, and still without
     * incrementing — extending the window on every attempt is what made the
     * old lock self-renewing (A4-F11).
     *
     * This gives up almost nothing: an attacker who already holds the correct
     * credential was only ever delayed by the lock, never stopped, and a
     * guesser gains nothing because guessing correctly is the hard part. What
     * it takes away is the ability to lock someone else out on purpose.
     */
    if (!credentialProof && locked) {
      await this.audit.record({
        eventType: "login_denied_locked",
        targetUserId: user.userId,
        accessSubject: identity.sub,
        result: "DENIED",
        reasonCode: "ACCOUNT_LOCKED",
        requestId: input.requestId,
        sourceIp: input.sourceIp,
      });
      throw new AuthError("INVALID_CREDENTIALS", GENERIC_LOGIN_ERROR, 401);
    }
    if (!credentialProof) {
      const attempts = await this.users.recordFailedLogin(
        user.userId,
        this.config.LOGIN_LOCK_ATTEMPTS,
        // A4-F07: this value was declared and never read. The lock duration
        // was a hard-coded SQL interval, so the environment variable was inert.
        this.config.LOGIN_LOCK_SECONDS,
      );
      await this.audit.record({
        eventType: "login_failed_credential",
        targetUserId: user.userId,
        accessSubject: identity.sub,
        result: "FAILURE",
        reasonCode: "INVALID_CREDENTIAL",
        requestId: input.requestId,
        sourceIp: input.sourceIp,
        metadata: { failedLoginCount: attempts },
      });
      /*
       * A4-1 item 6 · the lock lifecycle, recorded where it happens.
       *
       * `recordFailedLogin` sets `locked_until` in the same UPDATE that
       * increments the counter, so the lock had no event of its own: the only
       * trace was a counter that happened to cross a threshold. An owner
       * asking "why can this account not log in" had to re-derive the rule.
       */
      if (attempts >= this.config.LOGIN_LOCK_ATTEMPTS) {
        await this.audit.recordSecurityDecision({
          eventType: "account_locked",
          targetUserId: user.userId,
          result: "DENIED",
          reasonCode: "FAILED_LOGIN_THRESHOLD",
          requestId: input.requestId,
          metadata: {
            failedLoginCount: attempts,
            lockSeconds: this.config.LOGIN_LOCK_SECONDS,
          },
        });
      }
      /*
       * The response stays generic — this row is the only place the truth is
       * said. An account whose every activation is spent cannot succeed at
       * this prompt no matter what it types, and without this event the owner
       * sees a user who "keeps getting the password wrong" rather than a user
       * who needs a new activation.
       */
      if (
        user.mustChangePassword &&
        !(await this.credentials.hasUsableActivation(user.userId))
      ) {
        await this.audit.recordSecurityDecision({
          eventType: "login_denied_activation_unusable",
          targetUserId: user.userId,
          result: "DENIED",
          reasonCode: "NO_USABLE_ACTIVATION",
          requestId: input.requestId,
        });
      }
      if (attempts >= this.config.LOGIN_FAILED_DELAY_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      throw new AuthError("INVALID_CREDENTIALS", GENERIC_LOGIN_ERROR, 401);
    }

    // Credential verification is outside Core locks. Recheck its EXACT row
    // afterwards; the user generation alone is not a credential fingerprint.
    const authorize = async (client: PoolClient) => {
        const users = new UsersRepository(client), bindings = new BindingsRepository(client);
        const current = await users.lockById(user.userId);
        if (!current || current.status === "DISABLED" || current.archivedAt ||
            current.username !== user.username || current.status !== user.status ||
            current.sessionVersion !== user.sessionVersion || current.mustChangePassword !== user.mustChangePassword) {
          throw new AuthError("INVALID_CREDENTIALS", GENERIC_LOGIN_ERROR, 401);
        }
        await this.requireCurrentAccessIdentity(client, identity);
        const existing = await bindings.findByUser(current.userId);
        const byIdentity = await bindings.findByProviderIdentity(identity.iss, identity.sub);
        const byEmail = await bindings.findByProviderEmail(identity.iss, identity.email);
        if ((byIdentity && byIdentity.userId !== current.userId) || (byEmail && byEmail.userId !== current.userId) ||
            (existing.length > 0 && !existing.some((b) => b.issuer === identity.iss && b.subject === identity.sub))) {
          throw new AuthError("INVALID_CREDENTIALS", GENERIC_LOGIN_ERROR, 401);
        }
        if (credentialProof.kind === "PASSWORD") {
          const actual = await new CredentialsRepository(client).findPassword(current.userId, true);
          const verified = credentialProof.password;
          if (!actual || actual.credentialId !== verified.credentialId || actual.passwordHash !== verified.passwordHash ||
              actual.changedAt?.getTime() !== verified.changedAt?.getTime())
            throw new AuthError("INVALID_CREDENTIALS", GENERIC_LOGIN_ERROR, 401);
        } else {
          const activation = await client.query(`SELECT activation_id FROM activation_credentials
            WHERE activation_id=$1 AND user_id=$2 AND token_hash=$3 AND used_at IS NULL
              AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE`,
          [credentialProof.activationId, current.userId, sha256(input.credential)]);
          if (!activation.rowCount) throw new AuthError("INVALID_CREDENTIALS", GENERIC_LOGIN_ERROR, 401);
        }
    };
    const apply = async (client: PoolClient) => {
        const users = new UsersRepository(client), bindings = new BindingsRepository(client);
        const audit = new AuditRepository(client);
        const current = (await users.lockById(user.userId))!;
        const existing = await bindings.findByUser(current.userId);
        const byIdentity = await bindings.findByProviderIdentity(identity.iss, identity.sub);
        // Credential verification does not spend an activation. Binding,
        // consumption and session creation must commit together: a candidate
        // drain/guard failure must not burn the only credential and strand the
        // invitee without a delivered session. Recheck the exact proof under
        // the existing user lock so concurrent logins cannot spend it twice.
        if (credentialProof.kind === "ACTIVATION") {
          const consumed = await new CredentialsRepository(client).consumeUsableActivation(
            current.userId, sha256(input.credential),
          );
          if (!consumed || consumed.activationId !== credentialProof.activationId)
            throw new AuthError("INVALID_CREDENTIALS", GENERIC_LOGIN_ERROR, 401);
        }
        await users.resetLoginCounters(current.userId);
        if (current.lockedUntil !== null && current.lockedUntil > new Date()) {
          await audit.recordSecurityDecision({
            eventType: "account_lock_cleared", actorUserId: current.userId, targetUserId: current.userId,
            result: "SUCCESS", reasonCode: "CORRECT_CREDENTIAL_DURING_LOCK", requestId: input.requestId,
            metadata: { failedLoginCount: current.failedLoginCount },
          });
        }
        // First binding requires BOTH a verified external assertion and the
        // existing Portal credential. ENABLE can restore an unbound invitation
        // as ACTIVE/password-pending; legacy ACTIVE accounts can be unbound too.
        // Limiting this to INVITED strands those users in a successful-login /
        // APP_LOGIN_REQUIRED loop. The user lock serializes competing bindings.
        if (existing.length === 0) {
          await bindings.create({
            bindingId: randomId("bnd"), userId: current.userId,
            issuer: identity.iss, subject: identity.sub, email: identity.email,
          });
          if (current.status === "INVITED")
            await users.update({ userId: current.userId, mustChangePassword: true });
          await audit.record({
            eventType: "identity_bound", actorUserId: current.userId, targetUserId: current.userId,
            accessSubject: identity.sub, result: "SUCCESS", requestId: input.requestId, sourceIp: input.sourceIp,
          });
        } else if (byIdentity) await bindings.touch(byIdentity.bindingId);

        await audit.record({
          eventType: "login_succeeded", actorUserId: current.userId, targetUserId: current.userId,
          accessSubject: identity.sub, result: "SUCCESS", requestId: input.requestId, sourceIp: input.sourceIp,
        });
        const session = await this.createSession(
          current, identity, credentialProof.activationId, input.requestId, new SessionsRepository(client),
        );
        await this.requireCurrentAccessIdentity(client, identity);
        return session;
    };
    try {
      if (this.currentHumanMutations)
        return await this.issueVerifiedSession(user, identity, "LOGIN", credentialProof.kind === "ACTIVATION"
          ? credentialProof.activationId : credentialProof.password.credentialId, authorize, apply);
      return await withTransaction(this.pool, async client => {
        await client.query("SET LOCAL lock_timeout='1500ms'; SET LOCAL statement_timeout='5000ms'");
        await authorize(client);
        return apply(client);
      });
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        throw new AuthError("INVALID_CREDENTIALS", GENERIC_LOGIN_ERROR, 401);
      }
      if (this.currentHumanMutations) this.rethrowIssuanceError(error);
      throw error;
    }
  }

  /**
   * A4-FE-BE-GAP-02 · every path through this function costs one argon2.
   *
   * It used to reach argon2 only for a user who exists, is ACTIVE and holds a
   * password. So the activation path (a sha256 compare), the not-yet-active
   * path and the no-password path all returned in microseconds while a real
   * wrong password took the full hash — separating, by timing alone, "this
   * account is still awaiting its first sign-in" from "this password is
   * wrong". Neither is a stranger's business.
   */
  private async verifyCredential(
    user: PortalUser,
    credential: string,
  ): Promise<CredentialProof | null> {
    if (user.mustChangePassword) {
      const activation = await this.credentials.findUsableActivation(
        user.userId,
        sha256(credential),
      );
      // The same argon2 work runs on BOTH branches: doing it only on failure would make a
      // successful activation login the fast one instead.
      await this.argon2.verifyAgainstDecoy();
      return activation
        ? { kind: "ACTIVATION", activationId: activation.activationId }
        : null;
    }
    if (user.status !== "ACTIVE") {
      await this.argon2.verifyAgainstDecoy();
      return null;
    }
    const password = await this.credentials.findPassword(user.userId);
    if (!password) {
      await this.argon2.verifyAgainstDecoy();
      return null;
    }
    return (await this.argon2.verify(password.passwordHash, credential))
      ? { kind: "PASSWORD", activationId: null, password }
      : null;
  }

  // ------------------------------------------------------------ sessions

  /** Invalidity is established by current identity/time, not by successful
   * cleanup. A coordinated authority drain may defer this bookkeeping write;
   * it must never turn an already-invalid session back into authentication.
   * Only that exact guard refusal is optional: driver/outage errors propagate. */
  private async retireInvalidSession(sessionId: string, reason: string): Promise<void> {
    try {
      await this.sessions.revokeSession(sessionId, reason);
    } catch (error) {
      if (!error || typeof error !== "object" || !("code" in error) ||
        error.code !== "P0001" || !("message" in error) ||
        error.message !== "CURRENT_HUMAN_DRAIN_REQUIRED" && error.message !== "CURRENT_HUMAN_DRAIN_COORDINATOR_REQUIRED") {
        throw error;
      }
    } finally {
      // Invalidity was established by identity/generation above, whether or not the bookkeeping write landed.
      hintSessionEnded(this, sessionId);
    }
  }

  async sessionFromToken(
    token: string | undefined,
  ): Promise<Awaited<ReturnType<SessionsRepository["findByTokenHash"]>> | null> {
    if (!token) return null;
    const row = await this.sessions.findByTokenHash(sha256(token));
    if (!row) return null;
    if (row.state === "ACTIVE") {
      const user = await this.users.findById(row.userId);
      if (!user || user.status === "DISABLED" || user.archivedAt || user.sessionVersion !== row.sessionVersion) {
        await this.retireInvalidSession(row.sessionId, "identity_or_generation_revoked");
        return { ...row, state: "REVOKED" as const };
      }
    }
    const now = new Date();
    if (
      row.state === "ACTIVE" &&
      (row.absoluteExpiresAt <= now || row.idleExpiresAt <= now)
    ) {
      await this.retireInvalidSession(row.sessionId, "expired");
      return { ...row, state: "EXPIRED" as const };
    }
    return row;
  }

  /**
   * Research preview only: a session for PREVIEW_AUTO_LOGIN_USERNAME when the
   * browser has none. loadConfig refuses the setting outside AUTH_MODE=dev +
   * PORTAL_ENV=local, and an inactive or password-pending account gets none.
   */
  async previewAutoSession(devEmail: string | undefined): Promise<SessionResult | null> {
    const username = this.config.PREVIEW_AUTO_LOGIN_USERNAME;
    if (!username || this.config.AUTH_MODE !== "dev" || this.config.PORTAL_ENV !== "local") return null;
    const user = await this.users.findByUsername(username);
    if (!user || user.status !== "ACTIVE" || user.archivedAt || user.mustChangePassword) return null;
    // External verification precedes all Core locks/connections. A fresh
    // eligible-user check and both durable success facts share one bounded
    // transaction; a race cannot issue a stale preview session or false audit.
    const identity = await this.verifyAccessIdentity(undefined, devEmail);
    const authorize = async (client: PoolClient) => {
      const current = await new UsersRepository(client).lockById(user.userId);
      if (!current || current.username !== user.username || current.status !== "ACTIVE" ||
          current.archivedAt || current.mustChangePassword || current.sessionVersion !== user.sessionVersion)
        throw new AuthError("PREVIEW_IDENTITY_CHANGED", "Preview identity is not available.", 401);
      await this.requireCurrentAccessIdentity(client, identity);
    };
    const apply = async (client: PoolClient) => {
      const current = (await new UsersRepository(client).lockById(user.userId))!;
      const session = await this.createSession(current, identity, null, undefined, new SessionsRepository(client));
      await new AuditRepository(client).record({
        eventType: "login_succeeded", actorUserId: current.userId, targetUserId: current.userId,
        accessSubject: identity.sub, result: "SUCCESS", reasonCode: "PREVIEW_AUTO_LOGIN",
      });
      await this.requireCurrentAccessIdentity(client, identity);
      return session;
    };
    try {
      if (this.currentHumanMutations)
        return await this.issueVerifiedSession(user, identity, "PREVIEW", null, authorize, apply);
      return await withTransaction(this.pool, async client => {
        await client.query("SET LOCAL lock_timeout='1000ms'; SET LOCAL statement_timeout='3000ms'");
        await authorize(client);
        return apply(client);
      });
    } catch (error) {
      if (error instanceof AuthError && error.code === "PREVIEW_IDENTITY_CHANGED") return null;
      if (this.currentHumanMutations) this.rethrowIssuanceError(error);
      throw error;
    }
  }

  /**
   * RESEARCH acceptance only (Bobby, 2026-10-20): ONE temporary application session
   * for an exact, already ACTIVE Portal user, issued through THIS service's one-view
   * issuance path (the SAME coordinator, intent log, audit and session table as
   * login/preview). It is Research application-session evidence: not a password,
   * Cloudflare Access or human-presence proof, and never a copy of another session.
   * Dev-mode/local scope only (as previewAutoSession). The session is marked by a
   * dedicated access subject so (a) at most ONE can be active per user (a second issue
   * is REFUSED, never replaces), and (b) it can never validate under Cloudflare mode.
   * The TTL is capped at two hours; the token is returned ONCE to the in-process
   * caller and never logged, audited or stored beyond its hash.
   */
  async issueResearchAcceptanceSession(input: {
    userId: string; ttlSeconds: number; artifactSha256: string;
    /** Extra DB-only check run inside the issuance transaction (exact owner/workspace/target pins). */
    precondition?: (client: PoolClient) => Promise<void>;
  }): Promise<SessionResult> {
    if (this.config.AUTH_MODE !== "dev" || this.config.PORTAL_ENV !== "local" || !this.currentHumanMutations)
      throw new AuthError("ACCEPTANCE_SESSION_SCOPE_REQUIRED", "The acceptance session is not available here.", 403);
    if (!Number.isSafeInteger(input.ttlSeconds) || input.ttlSeconds < 60 || input.ttlSeconds > RESEARCH_ACCEPTANCE_MAX_TTL_SECONDS ||
        !/^[0-9a-f]{64}$/.test(input.artifactSha256))
      throw new AuthError("ACCEPTANCE_SESSION_TTL_INVALID", "The acceptance session request is not valid.", 400);
    const user = await this.users.findById(input.userId);
    const unavailable = () => new AuthError("ACCEPTANCE_SESSION_IDENTITY_UNAVAILABLE", "The acceptance session is not available here.", 409);
    if (!user || user.status !== "ACTIVE" || user.archivedAt || user.mustChangePassword) throw unavailable();
    const base = await this.verifyAccessIdentity(undefined, undefined);
    const identity: VerifiedAccessIdentity = { ...base, sub: RESEARCH_ACCEPTANCE_ACCESS_SUBJECT };
    const authorize = async (client: PoolClient) => {
      const current = await new UsersRepository(client).lockById(user.userId);
      if (!current || current.status !== "ACTIVE" || current.archivedAt || current.mustChangePassword ||
          current.sessionVersion !== user.sessionVersion) throw unavailable();
      const active = await client.query(`SELECT session_id FROM auth_sessions
        WHERE user_id=$1 AND access_subject=$2 AND state='ACTIVE' AND absolute_expires_at>clock_timestamp() FOR UPDATE`,
      [user.userId, RESEARCH_ACCEPTANCE_ACCESS_SUBJECT]);
      if (active.rowCount) throw new AuthError("ACCEPTANCE_SESSION_ALREADY_ACTIVE", "An acceptance session is already active.", 409);
      await input.precondition?.(client);
      await this.requireCurrentAccessIdentity(client, identity);
    };
    const apply = async (client: PoolClient) => {
      const current = (await new UsersRepository(client).lockById(user.userId))!;
      const session = await this.createSession(current, identity, null, undefined, new SessionsRepository(client), input.ttlSeconds);
      // Metadata is public facts only: ids, TTL, expiry, the approved artifact digest. Never the token.
      await new AuditRepository(client).record({
        eventType: "research_acceptance_session_issued", actorUserId: current.userId, targetUserId: current.userId,
        accessSubject: RESEARCH_ACCEPTANCE_ACCESS_SUBJECT, result: "SUCCESS", reasonCode: "RESEARCH_ACCEPTANCE_SESSION",
        metadata: { schema_version: "portal.research-acceptance-session-audit.v1", session_id: session.sessionId,
          ttl_seconds: input.ttlSeconds, absolute_expires_at: session.absoluteExpiresAt.toISOString(),
          artifact_sha256: input.artifactSha256 },
      });
      await this.requireCurrentAccessIdentity(client, identity);
      return session;
    };
    try {
      return await this.issueVerifiedSession(user, identity, "RESEARCH_ACCEPTANCE", null, authorize, apply);
    } catch (error) { this.rethrowIssuanceError(error); }
  }

  private async requireCurrentAccessIdentity(client: PoolClient, identity: VerifiedAccessIdentity): Promise<void> {
    const now = (await client.query<{ now: Date }>("SELECT clock_timestamp() AS now")).rows[0].now.getTime();
    if (!Number.isFinite(identity.tokenExpiresAt.getTime()) || identity.tokenExpiresAt.getTime() <= now)
      throw new AuthError("ACCESS_REQUIRED", GENERIC_LOGIN_ERROR, 401);
  }

  /** Each verified request is a fresh one-view issuance, NOT an idempotency
   * key derived from username/password/generation. Only non-secret identity
   * metadata is hashed; no credential/assertion/token fingerprint is retained.
   * Lost COMMIT ACK fails closed. Private recovery cannot recreate cookies. */
  private async issueVerifiedSession(user: PortalUser, identity: VerifiedAccessIdentity,
    operation: "LOGIN" | "PREVIEW" | "RESEARCH_ACCEPTANCE", credentialId: string | null,
    authorize: (client: PoolClient) => Promise<void>, apply: (client: PoolClient) => Promise<SessionResult>): Promise<SessionResult> {
    const attemptId = randomId("iss");
    return this.currentHumanMutations!.executeVerified({
      family: "VERIFIED_AUTH_ISSUANCE", operation, target_id: user.userId, user_revision: user.sessionVersion,
      key_digest: accessDigest({ family: "VERIFIED_AUTH_ISSUANCE", attempt_id: attemptId }),
      request_digest: accessDigest({ attempt_id: attemptId, operation, user_id: user.userId,
        user_revision: user.sessionVersion, credential_id: credentialId,
        issuer: identity.iss, subject: identity.sub, audience: identity.aud,
        authenticated_at: identity.authenticationTime.toISOString(), expires_at: identity.tokenExpiresAt.toISOString() }),
    }, { authorize, apply, terminal: result => ({ outcome: "APPLIED", receipt_ref: result.sessionId, reason_code: null }) });
  }

  private rethrowIssuanceError(error: unknown): never {
    if (error instanceof AuthError) throw error;
    if (error instanceof CurrentHumanLeaseError) this.rethrowCurrentHumanAuthError(error);
    throw new AuthError("AUTH_ISSUANCE_UNAVAILABLE", "Sign-in could not be confirmed. Please sign in again.", 503);
  }

  private async createSession(
    user: PortalUser,
    identity: VerifiedAccessIdentity,
    activationId: string | null,
    requestId: string | undefined,
    sessions: SessionsRepository = this.sessions,
    /** Finite cap (seconds) applied to BOTH the idle and the absolute lifetime. */
    ttlSeconds?: number,
  ): Promise<SessionResult> {
    const token = randomToken(32);
    const csrfToken = randomToken(24);
    const now = new Date();
    const idle = ttlSeconds === undefined ? this.config.SESSION_IDLE_SECONDS : Math.min(this.config.SESSION_IDLE_SECONDS, ttlSeconds);
    const absolute = ttlSeconds === undefined ? this.config.SESSION_ABSOLUTE_SECONDS : Math.min(this.config.SESSION_ABSOLUTE_SECONDS, ttlSeconds);
    const session: SessionResult = {
      sessionId: randomId("ses"),
      token,
      csrfToken,
      idleExpiresAt: new Date(now.getTime() + idle * 1000),
      absoluteExpiresAt: new Date(now.getTime() + absolute * 1000),
    };
    await sessions.create({
      sessionId: session.sessionId,
      tokenHash: sha256(token),
      userId: user.userId,
      accessSubject: identity.sub,
      accessTokenExpiresAt: identity.tokenExpiresAt,
      csrfSecretHash: sha256(csrfToken),
      activationId,
      sessionVersion: user.sessionVersion,
      idleExpiresAt: session.idleExpiresAt,
      absoluteExpiresAt: session.absoluteExpiresAt,
    });
    return session;
  }

  private async principalFor(
    user: PortalUser,
    session: NonNullable<Awaited<ReturnType<SessionsRepository["findByTokenHash"]>>>,
  ): Promise<PortalPrincipal> {
    const principal: PortalPrincipal = {
      principalId: user.userId,
      username: user.username,
      accessSubject: session.accessSubject,
      accessEmail: null,
      role: user.role,
      authnMethods: ["cloudflare_access", "local_password"],
      sessionId: session.sessionId,
      mustChangePassword: user.mustChangePassword,
      issuedAt: new Date().toISOString(),
      policyVersion: "auth-policy-v1",
      exp: Math.floor(Date.now() / 1000) + 60,
    };
    return principal;
  }

  principalToken(
    user: PortalUser,
    session: NonNullable<Awaited<ReturnType<SessionsRepository["findByTokenHash"]>>>,
    principalSecret: string,
  ): string {
    const service = new PrincipalService(principalSecret);
    return service.sign({
      principalId: user.userId,
      username: user.username,
      accessSubject: session.accessSubject,
      accessEmail: null,
      role: user.role,
      authnMethods: ["cloudflare_access", "local_password"],
      sessionId: session.sessionId,
      mustChangePassword: user.mustChangePassword,
      issuedAt: new Date().toISOString(),
    });
  }

  // ------------------------------------------------------ password change

  private passwordChangeBinding(session: NonNullable<Awaited<ReturnType<SessionsRepository["findByTokenHash"]>>>,
    input: { sessionToken: string; currentPassword: string; newPassword: string }): CurrentHumanMutationBinding {
    // The 256-bit bearer is never persisted here. A database-only reader has
    // neither this HMAC key nor an offline password oracle. Each UTF-8 field
    // is length-prefixed, with no trimming/normalization or ambiguous joins.
    const fingerprint = createHmac("sha256", Buffer.from(input.sessionToken, "utf8"));
    for (const field of ["portal.auth.change-password.request.v1", session.userId,
      session.sessionId, String(session.sessionVersion), input.currentPassword, input.newPassword]) {
      const bytes = Buffer.from(field, "utf8");
      if (bytes.toString("utf8") !== field)
        throw new AuthError("INVALID_REQUEST", "Invalid data.", 400);
      const length = Buffer.alloc(4); length.writeUInt32BE(bytes.length);
      fingerprint.update(length).update(bytes);
    }
    return { family: "AUTH_SESSION", operation: "CHANGE_PASSWORD", actor_id: session.userId,
      session_id: session.sessionId, session_revision: session.sessionVersion,
      key_digest: accessDigest(["AUTH_SESSION", "CHANGE_PASSWORD", session.sessionId]),
      request_digest: `sha256:${fingerprint.digest("hex")}`, target_id: session.sessionId };
  }

  private async hasPasswordChangeReceipt(db: Pool | PoolClient, binding: CurrentHumanMutationBinding): Promise<boolean> {
    if (!this.currentHumanMutations) return false;
    const { session_id: _session, session_revision: _generation, ...stable } = binding;
    const receipt = (await db.query<{ binding_digest: string; replay_digest: string; terminal_digest: string }>(
      `SELECT binding_digest,replay_digest,terminal_digest FROM elp210_candidate.mutations
       WHERE key_digest=$1 AND family='AUTH_SESSION' AND actor_id=$2 AND session_id=$3
         AND session_revision=$4 AND state='FINISHED'`,
      [binding.key_digest, binding.actor_id, binding.session_id, binding.session_revision])).rows[0];
    return !!receipt && constantTimeEqual(receipt.binding_digest, accessDigest(binding)) &&
      constantTimeEqual(receipt.replay_digest, accessDigest(stable)) &&
      constantTimeEqual(receipt.terminal_digest,
        accessDigest({ outcome: "APPLIED", receipt_ref: binding.session_id, reason_code: null }));
  }

  /** Purpose-only receipt read for the existing controller. An inactive bearer
   * is accepted ONLY for its exact completed password-change request, never
   * as a general authenticated session. Origin and double-submit CSRF remain
   * mandatory in the controller, including this historical read-only retry. */
  async passwordChangeSession(input: { sessionToken: string; currentPassword: string; newPassword: string }) {
    if (this.currentHumanMutations) {
      const original = await this.sessions.findByTokenHash(sha256(input.sessionToken));
      if (original && await this.hasPasswordChangeReceipt(this.pool, this.passwordChangeBinding(original, input)))
        return original;
    }
    const active = await this.sessionFromToken(input.sessionToken);
    if (active?.state === "ACTIVE") return active;
    // The first request can commit between our initial receipt read and this
    // session read. Self-revocation is not a denial of its exact receipt.
    if (this.currentHumanMutations && active &&
        await this.hasPasswordChangeReceipt(this.pool, this.passwordChangeBinding(active, input))) return active;
    return null;
  }

  private async tryReplayPasswordChange(
    session: NonNullable<Awaited<ReturnType<SessionsRepository["findByTokenHash"]>>>,
    input: { sessionToken: string; csrfToken: string; currentPassword: string; newPassword: string },
    binding: CurrentHumanMutationBinding | null,
  ): Promise<boolean> {
    if (!this.currentHumanMutations || !binding || !await this.hasPasswordChangeReceipt(this.pool, binding)) return false;
    // Rechecking after an expensive read/verify closes an exact-retry race:
    // another request may have atomically replaced the credential and sealed
    // this same receipt. No active-user bypass or password write is allowed.
    try {
      await this.currentHumanMutations.execute(binding, {
        authorize: async db => {
          const exact = await new SessionsRepository(db).findByTokenHash(sha256(input.sessionToken));
          if (!exact || exact.sessionId !== session.sessionId || exact.userId !== session.userId ||
              exact.sessionVersion !== session.sessionVersion ||
              !constantTimeEqual(sha256(input.csrfToken), exact.csrfSecretHash) ||
              !await this.hasPasswordChangeReceipt(db, binding))
            throw new AuthError("SESSION_REQUIRED", "Invalid session.", 401);
        },
        apply: async db => {
          if ((await db.query("SELECT current_setting('elp210_candidate.replay_only',true) AS replay")).rows[0].replay !== "on")
            throw new AuthError("SESSION_REQUIRED", "Invalid session.", 401);
          return { receipt_ref: session.sessionId };
        },
        terminal: result => ({ outcome: "APPLIED", receipt_ref: result.receipt_ref, reason_code: null }),
      });
    } catch (error) { this.rethrowCurrentHumanAuthError(error); }
    return true;
  }

  private rethrowCurrentHumanAuthError(error: unknown): never {
    if (error instanceof CurrentHumanLeaseError) {
      const conflict = ["CURRENT_HUMAN_MUTATION_KEY_CONFLICT", "CURRENT_HUMAN_MUTATION_PREVIOUSLY_REFUSED",
        "CURRENT_HUMAN_MUTATION_RECEIPT_MISMATCH", "CURRENT_HUMAN_DRAIN_CONFLICT"].includes(error.code);
      throw new AuthError(error.code, "The current identity operation is not available.", conflict ? 409 : 503);
    }
    throw error;
  }

  async changePassword(input: {
    sessionToken: string;
    csrfToken: string;
    currentPassword: string;
    newPassword: string;
    requestId?: string;
  }): Promise<void> {
    const session = await this.passwordChangeSession(input);
    if (!session) {
      throw new AuthError("SESSION_REQUIRED", "Invalid session.", 401);
    }
    if (!constantTimeEqual(sha256(input.csrfToken), session.csrfSecretHash)) {
      throw new AuthError("CSRF_INVALID", "CSRF token is invalid.", 403);
    }
    const binding = this.currentHumanMutations ? this.passwordChangeBinding(session, input) : null;
    if (await this.tryReplayPasswordChange(session, input, binding)) return;
    const user = await this.users.findById(session.userId);
    if (!user) {
      if (await this.tryReplayPasswordChange(session, input, binding)) return;
      throw new AuthError("SESSION_REQUIRED", "Invalid session.", 401);
    }
    /*
     * A4-1 · a disabled account performs no credential operations.
     *
     * `AdminService.disable` revokes sessions a moment after it writes the
     * status, and a request already in flight lands in that gap. Letting it
     * through meant a terminated account could still set a password — and,
     * before the status write below was narrowed, write itself back to ACTIVE
     * and clear `disabled_at` with it. Checked here as well as there because
     * the refusal is the real rule; the narrowed write is what stops any
     * future caller from undoing a revocation by accident.
     */
    if (user.status === "DISABLED") {
      if (await this.tryReplayPasswordChange(session, input, binding)) return;
      await this.audit.record({
        eventType: "password_change_denied",
        actorUserId: user.userId,
        result: "DENIED",
        reasonCode: "ACCOUNT_DISABLED",
        requestId: input.requestId,
      });
      throw new AuthError("SESSION_REQUIRED", "Invalid session.", 401);
    }
    // Expensive password verification/hash stays outside Core row locks and
    // source I/O. The same exact credential is checked again in final apply.
    const passwordProof = session.activationId ? null : await this.credentials.findPassword(user.userId);
    const activationHash = session.activationId ? sha256(input.currentPassword) : null;
    const currentCredentialMatches = session.activationId
      ? await this.credentials.matchesConsumedActivation({
          activationId: session.activationId,
          userId: user.userId,
          tokenHash: activationHash!,
        })
      : await (async () => {
          return passwordProof
            ? this.argon2.verify(passwordProof.passwordHash, input.currentPassword)
            : false;
        })();
    if (!currentCredentialMatches) {
      if (await this.tryReplayPasswordChange(session, input, binding)) return;
      await this.audit.record({
        eventType: "password_change_denied",
        actorUserId: user.userId,
        result: "DENIED",
        reasonCode: "INVALID_CURRENT_PASSWORD",
        requestId: input.requestId,
      });
      throw new AuthError("INVALID_CREDENTIALS", GENERIC_LOGIN_ERROR, 401);
    }
    const policyError = validatePassword(input.newPassword);
    if (policyError) {
      throw new AuthError(policyError.code, policyError.message, 422);
    }
    if (!isAcceptablePassword(input.newPassword)) {
      throw new AuthError("PASSWORD_REJECTED", "Password does not meet the policy.", 422);
    }
    const { hash, parametersJson } = await this.argon2.hash(input.newPassword);
    const authorizePasswordChange = async (client: PoolClient) => {
      const users = new UsersRepository(client), sessions = new SessionsRepository(client);
      const exact = await sessions.findByTokenHash(sha256(input.sessionToken));
      if (!exact || exact.sessionId !== session.sessionId || exact.userId !== session.userId ||
          exact.sessionVersion !== session.sessionVersion ||
          !constantTimeEqual(sha256(input.csrfToken), exact.csrfSecretHash))
        throw new AuthError("SESSION_REQUIRED", "Invalid session.", 401);
      // A concurrent exact retry can complete while password hashing runs.
      // Only the proven same FINISHED request can bypass ACTIVE checks.
      if (binding && await this.hasPasswordChangeReceipt(client, binding)) return;
      const current = await users.lockById(user.userId);
      if (!current || current.status === "DISABLED" || current.archivedAt ||
          current.sessionVersion !== session.sessionVersion ||
          !await sessions.lockActiveLease(session.sessionId, user.userId, session.sessionVersion)) {
        throw new AuthError("SESSION_REQUIRED", "Invalid session.", 401);
      }
      if (session.activationId) {
        const activation = await client.query(`SELECT activation_id FROM activation_credentials
          WHERE activation_id=$1 AND user_id=$2 AND token_hash=$3
            AND used_at IS NOT NULL AND revoked_at IS NULL FOR UPDATE`,
        [session.activationId, user.userId, activationHash]);
        if (activation.rowCount !== 1) throw new AuthError("SESSION_REQUIRED", "Invalid session.", 401);
      } else {
        const credential = (await client.query<{ credential_id: string; password_hash: string }>(
          "SELECT credential_id,password_hash FROM password_credentials WHERE user_id=$1 FOR UPDATE", [user.userId])).rows[0];
        if (!credential || !passwordProof || credential.credential_id !== passwordProof.credentialId ||
            !constantTimeEqual(credential.password_hash, passwordProof.passwordHash))
          throw new AuthError("SESSION_REQUIRED", "Invalid session.", 401);
      }
    };
    const applyPasswordChange = async (client: PoolClient) => {
      if (binding && (await client.query("SELECT current_setting('elp210_candidate.replay_only',true) AS replay")).rows[0].replay === "on") {
        if (!await this.hasPasswordChangeReceipt(client, binding))
          throw new AuthError("SESSION_REQUIRED", "Invalid session.", 401);
        return { receipt_ref: session.sessionId };
      }
      await authorizePasswordChange(client);
      const users = new UsersRepository(client), sessions = new SessionsRepository(client);
      const credentials = new CredentialsRepository(client);
      await credentials.upsertPassword({
        credentialId: randomId("pwd"),
        userId: user.userId,
        passwordHash: hash,
        parametersJson,
      });
      // Credential, activation completion, revocation and audit commit together.
      // A disable/reset racing the password hash cannot resurrect this user.
      await users.update({
      userId: user.userId,
      /*
       * A4-1 · setting a password completes an invitation; it never reverses a
       * revocation.
       *
       * This wrote `ACTIVE` unconditionally, which is right for the INVITED
       * user it was built for and wrong for everyone else: a holder of a live
       * session whose account was disabled mid-request could call
       * change-password and write their own status back to ACTIVE, clearing
       * `disabled_at` with it. Revoking access is the owner's decision under
       * §20.2 rule 3, and a self-service form must not be able to undo it. An
       * INVITED account is promoted; any other status is left exactly as the
       * owner set it.
       */
      status: user.status === "INVITED" ? "ACTIVE" : undefined,
      mustChangePassword: false,
    });
      await credentials.revokeActivationCredentials(user.userId);
      await users.bumpSessionVersion(user.userId);
      await sessions.revokeAllForUser(user.userId, "password_change");
      await new AuditRepository(client).record({
      eventType: "password_changed",
      actorUserId: user.userId,
      targetUserId: user.userId,
      result: "SUCCESS",
      requestId: input.requestId,
    });
      return { receipt_ref: session.sessionId };
    };
    try {
      if (this.currentHumanMutations && binding) {
        await this.currentHumanMutations.execute(binding, {
          authorize: authorizePasswordChange, apply: applyPasswordChange,
          retain_after_application_rollback: true,
          terminal: result => ({ outcome: "APPLIED", receipt_ref: result.receipt_ref, reason_code: null }),
        });
      } else {
        await withTransaction(this.pool, async client => {
          await client.query("SET LOCAL lock_timeout='1000ms'; SET LOCAL statement_timeout='3000ms'");
          await applyPasswordChange(client);
        });
      }
    } catch (error) { this.rethrowCurrentHumanAuthError(error); }
    // Committed: every session of this user is revoked. Hint only; the stream's own recheck is the authority.
    hintUserAuthorityChanged(this, user.userId);
  }

  // ------------------------------------------------------------- logout

  async logout(sessionToken: string | undefined, requestId?: string): Promise<void> {
    if (!sessionToken) return;
    const tokenHash = sha256(sessionToken);
    const row = await this.sessions.findByTokenHash(tokenHash);
    if (!row) return;
    // This capability is only self-LOGOUT: possession of the exact matching
    // session token can revoke that session even after expiry/user disable.
    // It cannot authorize a different operation, session or authority grant.
    // Token/hash stay in this request closure, never the durable intent/audit.
    const authorizeLogout = async (db: PoolClient) => {
      const match = await db.query(`SELECT session_id FROM auth_sessions
        WHERE session_id=$1 AND user_id=$2 AND session_version=$3 AND session_token_hash=$4`,
      [row.sessionId, row.userId, row.sessionVersion, tokenHash]);
      if (match.rowCount !== 1) throw new AuthError("LOGOUT_SESSION_CHANGED", "Session no longer matches.", 401);
    };
    const applyLogout = async (db: PoolClient) => {
      const locked = await db.query<{ state: string }>(`SELECT state FROM auth_sessions
        WHERE session_id=$1 AND user_id=$2 AND session_version=$3 AND session_token_hash=$4 FOR UPDATE`,
      [row.sessionId, row.userId, row.sessionVersion, tokenHash]);
      if (locked.rowCount !== 1) throw new AuthError("LOGOUT_SESSION_CHANGED", "Session no longer matches.", 401);
      if (locked.rows[0].state !== "REVOKED") {
        await new SessionsRepository(db).revokeSession(row.sessionId, "logout");
        await new AuditRepository(db).record({
          eventType: "logout", actorUserId: row.userId, result: "SUCCESS", requestId,
        });
      }
      // Session identity is the stable terminal target, not a newly minted
      // success receipt or cookie. A FINISHED retry is entirely read-only.
      return { receipt_ref: row.sessionId };
    };
    try {
      if (this.currentHumanMutations) {
        await this.currentHumanMutations.execute({
          family: "AUTH_SESSION", operation: "LOGOUT", actor_id: row.userId,
          session_id: row.sessionId, session_revision: row.sessionVersion,
          key_digest: accessDigest(["AUTH_SESSION", "LOGOUT", row.sessionId]),
          request_digest: accessDigest({ operation: "LOGOUT", user_id: row.userId,
            session_id: row.sessionId, session_revision: row.sessionVersion }),
          target_id: row.sessionId,
        }, { authorize: authorizeLogout, apply: applyLogout, retain_after_application_rollback: true,
          terminal: result => ({ outcome: "APPLIED", receipt_ref: result.receipt_ref, reason_code: null }) });
      } else {
        // Legacy/default composition keeps the same public no-op contract,
        // but revoke and its audit now share one transaction and row lock.
        await withTransaction(this.pool, async db => {
          await db.query("SET LOCAL lock_timeout='1000ms'; SET LOCAL statement_timeout='3000ms'");
          await authorizeLogout(db);
          await applyLogout(db);
        });
      }
    } catch (error) {
      // A deleted/rebound token is no longer a logout capability. Preserve
      // cookie clearing without disclosing another session. Drain/UNKNOWN,
      // storage and audit failures are NOT success and must still propagate.
      if (!(error instanceof AuthError) || error.code !== "LOGOUT_SESSION_CHANGED") this.rethrowCurrentHumanAuthError(error);
      return;
    }
    // Committed (or an exact finished retry): end this session's open streams now. Hint only, after the commit.
    hintSessionEnded(this, row.sessionId);
  }
}
