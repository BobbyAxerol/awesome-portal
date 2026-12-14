/**
 * S7 Owner Policy Pack + FE-015 `role_preset` + `FEATURE_EXECUTION_DELEGATED_MANAGER_ADMIN` matrix.
 * Exercises pure policy loaders alongside real NestJS + Fastify + PostgreSQL control plane.
 */
import "reflect-metadata";
import { createHash, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { AdminService } from "../src/admin/admin.service";
import { Argon2CredentialService, randomToken, sha256 } from "../src/auth/argon";
import { AuthService } from "../src/auth/auth.service";
import { CSRF_COOKIE, CSRF_HEADER, SESSION_COOKIE } from "../src/auth/cookies";
import { deriveRolePreset, OwnerAccessService } from "../src/auth/owner-access.service";
import { EXECUTION_PUBLICATION_CATALOGUE } from "../src/execution-v2/publication-source.generated";
import { loadPublicationCommissioning } from "../src/execution-v2/publication-adapter";
import { loadApprovedManagerRegimePolicy } from "../src/execution-v2/manager-regime-runtime";
import { loadApprovedManagerScorePolicy } from "../src/execution-v2/manager-score-runtime";
import {
  buildS7PaperOkxCommissioningDraft,
  buildS7RegimePolicyDraft,
  buildS7ScorePolicyDraft,
  S7_COMPOSITION_POLICY_DEFAULT,
  S7_OWNER_ROLE_PRESETS,
} from "../src/execution-v2/s7-owner-policy-pack";
import { randomId, type PortalUser } from "../src/domain";
import { AccountLifecycleRepository } from "../src/repos/account-lifecycle";
import { OwnerAccessRepository } from "../src/repos/owner-access";
import { migrateTestDatabase, setupApp, teardownApp, testConfig } from "./harness";

const DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgres://portal:portal@127.0.0.1:5432/portal_control_test";

const shaDigest = (value: string) => `sha256:${createHash("sha256").update(value, "utf8").digest("hex")}`;

describe("S7 Owner Policy Pack unit validation", () => {
  const now = Date.UTC(2026, 10, 30, 6, 0, 0);
  const catalogueDigest = EXECUTION_PUBLICATION_CATALOGUE.source_catalogue_digest;

  it("derives deterministic server FE-015 role presets and S7 account preset matrix", () => {
    expect(S7_OWNER_ROLE_PRESETS.OWNER.defaultAccounts).toEqual(["bobby"]);
    expect(S7_OWNER_ROLE_PRESETS.MANAGER.defaultAccounts).toEqual(["stan"]);
    expect(S7_OWNER_ROLE_PRESETS.CUSTOM.defaultAccounts).toEqual(["thanhvuong"]);

    expect(deriveRolePreset({ isOwner: true, capabilities: [] })).toBe("OWNER");
    expect(deriveRolePreset({ isOwner: false, capabilities: ["administration.profile_access.manage"] })).toBe("MANAGER");
    expect(deriveRolePreset({ isOwner: false, capabilities: ["administration.users.manage"] })).toBe("MANAGER");
    expect(deriveRolePreset({ isOwner: false, capabilities: ["governance.r1.read", "governance.r2.read"] })).toBe("REVIEWER");
    expect(deriveRolePreset({ isOwner: false, capabilities: ["governance.r1.decide", "governance.r1.read"] })).toBe("CUSTOM");
    expect(deriveRolePreset({ isOwner: false, capabilities: [] })).toBe("STANDARD_USER");
  });

  it("validates S7 qbts_prb_v1_1 score policy, market_regime_robust_gaussian_v1_1, allocated_economic_capital, and PAPER_OKX_SWAP commissioning through real loaders", () => {
    const scoreDraft = buildS7ScorePolicyDraft({
      scope: {
        workspace_id: "ws_s7_paper_okx",
        environment: "paper",
        profile_id: "PAPER_OKX_SWAP",
        catalogue_digest: catalogueDigest,
      },
      policy_id: "s7-qbts-prb-paper-okx-v1",
      approved_policy_id: "owner-apr-s7-score-v1",
      policy_revision: "r1",
      approval_ref: "owner-s7-decision-20261130",
      calibration_snapshot_id: "cal-s7-paper-okx-20261130",
      comparable_basis_id: "paper-okx-usdt-net-1h",
      block_manifest_id: "blk-s7-6h-v1",
      stress_policy_id: "stress-5bps-v1",
      formula_hash: shaDigest("qbts_prb_v1_1"),
      calibration_cutoff_ms: now - 3_600_000,
      issued_at_ms: now - 1_800_000,
      approved_at_ms: now - 60_000,
      valid_until_ms: now + 86_400_000,
      as_of_ms: now,
    });
    expect(scoreDraft.artifact.policy.formula_id).toBe("qbts_prb_v1_1");
    expect(
      loadApprovedManagerScorePolicy({
        artifact_bytes: scoreDraft.artifact_bytes,
        approval_pin: scoreDraft.approval_pin,
        scope: scoreDraft.artifact.scope,
        as_of_ms: now,
      }).status,
    ).toBe("READY");
    expect(
      loadApprovedManagerScorePolicy({
        artifact_bytes: scoreDraft.artifact_bytes,
        approval_pin: { ...scoreDraft.approval_pin, valid_until_ms: now },
        scope: scoreDraft.artifact.scope,
        as_of_ms: now,
      }),
    ).toMatchObject({ status: "POLICY_PENDING" });

    const regimeDraft = buildS7RegimePolicyDraft({
      scope: {
        workspace_id: "ws_s7_paper_okx",
        environment: "paper",
        profile_id: "PAPER_OKX_SWAP",
        catalogue_digest: catalogueDigest,
      },
      policy_version: "s7-regime-paper-okx-v1",
      approved_policy_id: "owner-apr-s7-regime-v1",
      policy_revision: "r1",
      approval_ref: "owner-s7-decision-20261130",
      calibration_snapshot_id: "cal-s7-regime-20261130",
      calibration_hash: shaDigest("cal-s7-regime-20261130"),
      formula_hash: shaDigest("market_regime_robust_gaussian_v1_1"),
      comparable_basis_id: "paper-okx-usdt-net-1h",
      feature_name: "realized_vol_24h",
      scaler_median: "0.015",
      scaler_mad: "0.004",
      calibration_cutoff_ms: now - 3_600_000,
      frozen_at_ms: now - 1_800_000,
      approved_at_ms: now - 60_000,
      available_at_ms: now - 30_000,
      valid_until_ms: now + 86_400_000,
      as_of_ms: now,
    });
    expect(regimeDraft.artifact.policy.formula_id).toBe("market_regime_robust_gaussian_v1_1");
    expect(
      loadApprovedManagerRegimePolicy({
        artifact_bytes: regimeDraft.artifact_bytes,
        approval_pin: regimeDraft.approval_pin,
        scope: regimeDraft.artifact.scope,
        as_of_ms: now,
      }).status,
    ).toBe("READY");

    expect(S7_COMPOSITION_POLICY_DEFAULT.weight_basis).toBe("allocated_economic_capital");
    expect(S7_COMPOSITION_POLICY_DEFAULT.synthetic_weights_forbidden).toBe(true);

    const commissioning = buildS7PaperOkxCommissioningDraft({
      workspace_id: "ws_s7_paper_okx",
      adapter_id: "ts-manager-publication-okx-v1",
      approval_ref: "owner-s7-decision-20261130",
      receipt_pins: {
        source_read: shaDigest("source-read"),
        transport_trust: shaDigest("transport-trust"),
        privacy: shaDigest("privacy"),
        field_policy: shaDigest("field-policy"),
      },
      approved_at_ms: now - 60_000,
      valid_until_ms: now + 86_400_000,
      as_of_ms: now,
    });
    expect(commissioning.artifact.scope.profile_id).toBe("PAPER_OKX_SWAP");
    expect(commissioning.dark_flags_required.FEATURE_EXECUTION_MANAGER_PUBLICATION_READ).toBe("false");
    expect(commissioning.dark_flags_required.FEATURE_EXECUTION_DELEGATED_MANAGER_ADMIN).toBe("false");
    expect(loadPublicationCommissioning(commissioning.artifact_bytes, commissioning.approval_pin, now)).toBeDefined();
    expect(() =>
      loadPublicationCommissioning(
        commissioning.artifact_bytes,
        { ...commissioning.approval_pin, artifact_sha256: shaDigest("tampered") },
        now,
      ),
    ).toThrow();
  });
});

describe("S7 Delegated Manager & FE-015 role_preset PG integration", () => {
  const dbName = `s7_policy_${randomUUID().replaceAll("-", "")}`;
  const dbUrl = (db: string) => {
    const parsed = new URL(DATABASE_URL);
    parsed.pathname = `/${db}`;
    return parsed.toString();
  };
  const isolatedUrl = dbUrl(dbName);

  beforeAll(async () => {
    const admin = new Pool({ connectionString: dbUrl("postgres") });
    try {
      await admin.query(`CREATE DATABASE ${dbName}`);
    } finally {
      await admin.end();
    }
    await migrateTestDatabase(isolatedUrl);
  }, 90_000);

  let ctx: Awaited<ReturnType<typeof setupApp>> | null = null;

  afterEach(async () => {
    if (ctx) {
      await teardownApp(ctx);
      ctx = null;
    }
  });

  afterAll(async () => {
    if (ctx) {
      await teardownApp(ctx);
      ctx = null;
    }
    const admin = new Pool({ connectionString: dbUrl("postgres") });
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    } finally {
      await admin.end();
    }
  });

  async function seedWorld(appCtx: Awaited<ReturnType<typeof setupApp>>) {
    const auth = new AuthService(
      appCtx.pool,
      appCtx.config,
      new Argon2CredentialService({
        memoryKib: appCtx.config.ARGON2_MEMORY_KIB,
        iterations: appCtx.config.ARGON2_ITERATIONS,
        parallelism: appCtx.config.ARGON2_PARALLELISM,
      }),
    );
    const admin = new AdminService(appCtx.pool, appCtx.config, auth);
    const lifecycle = new AccountLifecycleRepository(appCtx.pool);

    const activate = async (username: string, role: "ADMIN" | "USER") => {
      const created = await admin.createUser({ username, displayName: username, role });
      await auth.users.update({ userId: created.userId, status: "ACTIVE", mustChangePassword: false });
      return (await auth.users.findById(created.userId))!;
    };

    const bobby = await activate("bobby", "ADMIN");
    const stan = await activate("stan", "USER");
    const thanhvuong = await activate("thanhvuong", "USER");

    const stanSecret = "stan-step-up-secret-2026";
    const thanhvuongSecret = "thanhvuong-step-up-secret-2026";
    const stanHashed = await auth.argon2.hash(stanSecret);
    await auth.credentials.upsertPassword({
      credentialId: randomId("crd"),
      userId: stan.userId,
      passwordHash: stanHashed.hash,
      parametersJson: stanHashed.parametersJson,
    });
    const tvHashed = await auth.argon2.hash(thanhvuongSecret);
    await auth.credentials.upsertPassword({
      credentialId: randomId("crd"),
      userId: thanhvuong.userId,
      passwordHash: tvHashed.hash,
      parametersJson: tvHashed.parametersJson,
    });

    await new OwnerAccessRepository(appCtx.pool).claimOwner({
      userId: bobby.userId,
      claimedBy: "s7-test",
    });

    const workspaceId = "ws_s7_default";
    await appCtx.pool.query(
      `INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, $2, $3)`,
      [workspaceId, "S7 Default Execution", bobby.userId],
    );
    await appCtx.pool.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER')`,
      [workspaceId, bobby.userId],
    );

    const createSessionHeaders = async (user: PortalUser, steppedUp: boolean) => {
      const sessionId = randomId("ses");
      const rawSessionToken = randomToken(24);
      const rawCsrfToken = randomToken(24);
      await appCtx.pool.query(
        `INSERT INTO auth_sessions
           (session_id, session_token_hash, user_id, state, csrf_secret_hash,
            session_version, idle_expires_at, absolute_expires_at)
         VALUES ($1, $2, $3, 'ACTIVE', $4, $5, now() + interval '1 hour', now() + interval '8 hours')`,
        [sessionId, sha256(rawSessionToken), user.userId, sha256(rawCsrfToken), user.sessionVersion],
      );
      if (steppedUp) {
        await lifecycle.grantStepUp({
          stepUpId: randomId("stp"),
          sessionId,
          userId: user.userId,
          ttlSeconds: 3600,
        });
      }
      const cookie = `${SESSION_COOKIE}=${rawSessionToken}; ${CSRF_COOKIE}=${rawCsrfToken}`;
      return {
        readHeaders: { cookie },
        mutationHeaders: (key: string) => ({
          cookie,
          origin: appCtx.config.PORTAL_PUBLIC_ORIGIN,
          [CSRF_HEADER]: rawCsrfToken,
          "x-portal-idempotency-key": key,
        }),
      };
    };

    return {
      bobby,
      stan,
      thanhvuong,
      stanSecret,
      thanhvuongSecret,
      workspaceId,
      bobbyHeaders: await createSessionHeaders(bobby, true),
      stanHeaders: await createSessionHeaders(stan, true),
      thanhvuongHeaders: await createSessionHeaders(thanhvuong, false),
    };
  }

  it("stays dark by default (`FEATURE_EXECUTION_DELEGATED_MANAGER_ADMIN=false`)", async () => {
    expect(testConfig().FEATURE_EXECUTION_DELEGATED_MANAGER_ADMIN).toBe("false");
    ctx = await setupApp({
      DATABASE_URL: isolatedUrl,
      AUTH_MODE: "dev",
      FEATURE_EXECUTION_DEFAULT_WORKSPACE_GRANTS: "true",
      EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID: "ws_s7_default",
    });
    const world = await seedWorld(ctx);
    const http = ctx.app.getHttpAdapter().getInstance();

    const bobbySelf = await http.inject({ method: "GET", url: "/api/admin/access/self", headers: world.bobbyHeaders.readHeaders });
    expect(bobbySelf.statusCode).toBe(200);
    expect(bobbySelf.json().role_preset).toBe("OWNER");

    const stanSelf = await http.inject({ method: "GET", url: "/api/admin/access/self", headers: world.stanHeaders.readHeaders });
    expect(stanSelf.statusCode).toBe(200);
    expect(stanSelf.json().role_preset).toBe("STANDARD_USER");

    const delegateAttempt = await http.inject({
      method: "POST",
      url: "/api/admin/profile-access",
      headers: world.bobbyHeaders.mutationHeaders("s7-dark-admin-delegate-1"),
      payload: { grantee_user_id: world.stan.userId, capability: "administration.profile_access.manage" },
    });
    expect(delegateAttempt.statusCode).toBe(409);
    expect(delegateAttempt.json().error.code).toBe("CAPABILITY_NOT_DELEGABLE");

    expect((await http.inject({ method: "GET", url: "/api/admin/profile-access", headers: world.stanHeaders.readHeaders })).statusCode).toBe(403);
    expect((await http.inject({ method: "GET", url: "/api/admin/accounts", headers: world.stanHeaders.readHeaders })).statusCode).toBe(403);
    expect((await http.inject({ method: "GET", url: "/api/admin/execution-grants", headers: world.stanHeaders.readHeaders })).statusCode).toBe(403);
  });

  it("enforces Bobby Owner -> Stan Manager -> Thanhvuong Custom & DR-30 grants without escalation when enabled", async () => {
    ctx = await setupApp({
      DATABASE_URL: isolatedUrl,
      AUTH_MODE: "dev",
      FEATURE_EXECUTION_DELEGATED_MANAGER_ADMIN: "true",
      FEATURE_EXECUTION_DEFAULT_WORKSPACE_GRANTS: "true",
      EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID: "ws_s7_default",
    });
    const world = await seedWorld(ctx);
    const http = ctx.app.getHttpAdapter().getInstance();

    // Scoped administration delegation stays refused even for Owner
    const scopedAdmin = await http.inject({
      method: "POST",
      url: "/api/admin/profile-access",
      headers: world.bobbyHeaders.mutationHeaders("s7-scoped-admin-1"),
      payload: { grantee_user_id: world.stan.userId, capability: "administration.profile_access.manage", workspace_id: world.workspaceId },
    });
    expect(scopedAdmin.statusCode).toBe(409);
    expect(scopedAdmin.json().error.code).toBe("CAPABILITY_NOT_DELEGABLE");

    // Bobby delegates portal-wide administration capabilities to Stan
    const grantProfileAdmin = await http.inject({
      method: "POST",
      url: "/api/admin/profile-access",
      headers: world.bobbyHeaders.mutationHeaders("s7-bobby-stan-pa-1"),
      payload: { grantee_user_id: world.stan.userId, capability: "administration.profile_access.manage" },
    });
    expect(grantProfileAdmin.statusCode).toBe(201);
    const stanProfileGrant = grantProfileAdmin.json().grant as { grant_id: string; grant_revision: number };
    const stanProfileGrantId = stanProfileGrant.grant_id;

    const grantUsersAdmin = await http.inject({
      method: "POST",
      url: "/api/admin/profile-access",
      headers: world.bobbyHeaders.mutationHeaders("s7-bobby-stan-usr-1"),
      payload: { grantee_user_id: world.stan.userId, capability: "administration.users.manage" },
    });
    expect(grantUsersAdmin.statusCode).toBe(201);

    // Bobby grants governance.r1.read to Stan so we can also verify Stan cannot self-revoke
    const grantStanGov = await http.inject({
      method: "POST",
      url: "/api/admin/profile-access",
      headers: world.bobbyHeaders.mutationHeaders("s7-bobby-stan-gov-1"),
      payload: { grantee_user_id: world.stan.userId, capability: "governance.r1.read" },
    });
    expect(grantStanGov.statusCode).toBe(201);
    const stanGovGrant = grantStanGov.json().grant as { grant_id: string; grant_revision: number };

    const stanSelf = await http.inject({ method: "GET", url: "/api/admin/access/self", headers: world.stanHeaders.readHeaders });
    expect(stanSelf.statusCode).toBe(200);
    expect(stanSelf.json().is_owner).toBe(false);
    expect(stanSelf.json().role_preset).toBe("MANAGER");

    // Stan can read roster & detail, but CANNOT run destructive account mutations
    expect((await http.inject({ method: "GET", url: "/api/admin/accounts", headers: world.stanHeaders.readHeaders })).statusCode).toBe(200);
    expect((await http.inject({ method: "GET", url: `/api/admin/accounts/${world.thanhvuong.userId}`, headers: world.stanHeaders.readHeaders })).statusCode).toBe(200);
    expect(
      (await http.inject({
        method: "POST",
        url: "/api/admin/accounts",
        headers: world.stanHeaders.mutationHeaders("s7-stan-create-acct-1"),
        payload: { username: "blocked-acct", role: "USER" },
      })).statusCode,
    ).toBe(403);
    expect(
      (await http.inject({
        method: "POST",
        url: `/api/admin/accounts/${world.thanhvuong.userId}/disable`,
        headers: world.stanHeaders.mutationHeaders("s7-stan-disable-acct-1"),
        payload: { expected_revision: world.thanhvuong.accountRevision },
      })).statusCode,
    ).toBe(403);

    // Stan delegates governance.r2.read & governance.r1.decide to Thanhvuong -> REVIEWER then CUSTOM
    const tvRead = await http.inject({
      method: "POST",
      url: "/api/admin/profile-access",
      headers: world.stanHeaders.mutationHeaders("s7-stan-tv-r2-read-1"),
      payload: { grantee_user_id: world.thanhvuong.userId, capability: "governance.r2.read" },
    });
    expect(tvRead.statusCode).toBe(201);
    expect((await http.inject({ method: "GET", url: "/api/admin/access/self", headers: world.thanhvuongHeaders.readHeaders })).json().role_preset).toBe("REVIEWER");

    const tvDecide = await http.inject({
      method: "POST",
      url: "/api/admin/profile-access",
      headers: world.stanHeaders.mutationHeaders("s7-stan-tv-r1-decide-1"),
      payload: { grantee_user_id: world.thanhvuong.userId, capability: "governance.r1.decide" },
    });
    expect(tvDecide.statusCode).toBe(201);
    expect((await http.inject({ method: "GET", url: "/api/admin/access/self", headers: world.thanhvuongHeaders.readHeaders })).json().role_preset).toBe("CUSTOM");

    // Stan can revoke Thanhvuong's governance.r2.read
    const tvReadGrant = tvRead.json().grant as { grant_id: string; grant_revision: number };
    const revokeTvRead = await http.inject({
      method: "DELETE",
      url: `/api/admin/profile-access/${tvReadGrant.grant_id}`,
      headers: world.stanHeaders.mutationHeaders("s7-stan-revoke-tv-1"),
      payload: { expected_revision: tvReadGrant.grant_revision },
    });
    expect(revokeTvRead.statusCode).toBe(200);

    // Stan issues DR-30 execution grant to Thanhvuong -> issued_by & audit actor record Stan
    const dr30Grant = await http.inject({
      method: "POST",
      url: "/api/admin/execution-grants",
      headers: world.stanHeaders.mutationHeaders("s7-stan-dr30-tv-1"),
      payload: { username: "thanhvuong", environments: ["paper", "sandbox"] },
    });
    expect(dr30Grant.statusCode).toBe(201);
    const dr30Row = await ctx.pool.query(
      `SELECT issued_by FROM execution_retained_review_access WHERE workspace_id = $1 AND user_id = $2`,
      [world.workspaceId, world.thanhvuong.userId],
    );
    expect(dr30Row.rows[0].issued_by).toBe(world.stan.userId);
    const dr30Audit = await ctx.pool.query(
      `SELECT actor_user_id FROM product_audit_events WHERE event_type = 'DR30_DEFAULT_EXECUTION_GRANT_ISSUED'`,
    );
    expect(dr30Audit.rows[0].actor_user_id).toBe(world.stan.userId);

    // Negative escalation refusals for Stan
    expect(
      (await http.inject({
        method: "POST",
        url: "/api/admin/profile-access",
        headers: world.stanHeaders.mutationHeaders("s7-stan-self-grant-1"),
        payload: { grantee_user_id: world.stan.userId, capability: "governance.r2.decide" },
      })).json().error.code,
    ).toBe("SELF_GRANT_REFUSED");
    expect(
      (await http.inject({
        method: "POST",
        url: "/api/admin/profile-access",
        headers: world.stanHeaders.mutationHeaders("s7-stan-owner-target-1"),
        payload: { grantee_user_id: world.bobby.userId, capability: "governance.r1.read" },
      })).json().error.code,
    ).toBe("OWNER_ANCHOR_PROTECTED");
    expect(
      (await http.inject({
        method: "POST",
        url: "/api/admin/profile-access",
        headers: world.stanHeaders.mutationHeaders("s7-stan-escalate-admin-1"),
        payload: { grantee_user_id: world.thanhvuong.userId, capability: "administration.users.manage" },
      })).json().error.code,
    ).toBe("CAPABILITY_NOT_DELEGABLE");
    expect(
      (await http.inject({
        method: "DELETE",
        url: `/api/admin/profile-access/${stanProfileGrantId}`,
        headers: world.stanHeaders.mutationHeaders("s7-stan-revoke-admin-1"),
        payload: { expected_revision: stanProfileGrant.grant_revision },
      })).json().error.code,
    ).toBe("CAPABILITY_NOT_DELEGABLE");
    expect(
      (await http.inject({
        method: "DELETE",
        url: `/api/admin/profile-access/${stanGovGrant.grant_id}`,
        headers: world.stanHeaders.mutationHeaders("s7-stan-self-revoke-1"),
        payload: { expected_revision: stanGovGrant.grant_revision },
      })).json().error.code,
    ).toBe("SELF_GRANT_REFUSED");
    expect(
      (await http.inject({
        method: "POST",
        url: "/api/admin/execution-grants",
        headers: world.stanHeaders.mutationHeaders("s7-stan-dr30-self-1"),
        payload: { username: "stan", environments: ["paper"] },
      })).json().error.code,
    ).toBe("SELF_GRANT_NOT_ALLOWED");

    // Delegated Manager Stan can verify own password on /api/admin/step-up; non-manager Thanhvuong cannot.
    const stanStepUp = await http.inject({
      method: "POST",
      url: "/api/admin/step-up",
      headers: world.stanHeaders.mutationHeaders("s7-stan-step-up-1"),
      payload: { password: world.stanSecret },
    });
    expect(stanStepUp.statusCode).toBe(201);
    expect(stanStepUp.json().state).toBe("ACTIVE");

    const tvStepUp = await http.inject({
      method: "POST",
      url: "/api/admin/step-up",
      headers: world.thanhvuongHeaders.mutationHeaders("s7-tv-step-up-1"),
      payload: { password: world.thanhvuongSecret },
    });
    expect(tvStepUp.statusCode).toBe(403);

    // Bobby revokes Stan's administration.profile_access.manage -> Stan loses Profile & Access immediately
    const bobbyRevokeStan = await http.inject({
      method: "DELETE",
      url: `/api/admin/profile-access/${stanProfileGrantId}`,
      headers: world.bobbyHeaders.mutationHeaders("s7-bobby-revoke-stan-pa-1"),
      payload: { expected_revision: stanProfileGrant.grant_revision },
    });
    expect(bobbyRevokeStan.statusCode).toBe(200);
    expect((await http.inject({ method: "GET", url: "/api/admin/profile-access", headers: world.stanHeaders.readHeaders })).statusCode).toBe(403);
  }, 60_000);
});
