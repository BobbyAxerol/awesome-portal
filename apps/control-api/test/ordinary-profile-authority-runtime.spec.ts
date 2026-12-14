/**
 * Tests for dual-gate fail-closed OrdinaryProfileAuthority runtime composition.
 * Uses TEST_ONLY temporary Ed25519 keys and mock PG pool transactions.
 */
import "reflect-metadata";
import { createHash, generateKeyPairSync } from "node:crypto";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Pool, PoolClient } from "pg";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AppModule } from "../src/app.module";
import type { ControlApiConfig } from "../src/config";
import { ExecutionAccessService } from "../src/execution-v2/access.service";
import { unqualifiedAccessRelations } from "../src/execution-v2/access-policy";
import { unqualifiedAccessTrust } from "../src/execution-v2/access-trust";
import { OrdinaryProfileAuthority } from "../src/execution-v2/ordinary-profile-authority";
import type { OrdinaryProfileReadPort } from "../src/execution-v2/ordinary-profile-authority.contract";
import { OrdinaryProfileAuthorityController } from "../src/execution-v2/ordinary-profile-authority.controller";
import {
  OrdinaryProfileAuthorityRuntimeError,
  ordinaryProfileAuthorityEnabled,
  ordinaryProfileAuthorityRuntimeReference,
  prepareOrdinaryProfileAuthorityRuntime,
  type OrdinaryProfileAuthorityRuntimeReference,
} from "../src/execution-v2/ordinary-profile-authority-runtime";
import { testConfig } from "./harness";

const hashHex = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");

describe("OrdinaryProfileAuthority dual-gate runtime loader", () => {
  const dirs = new Set<string>();
  let humanPrivatePem: Buffer;
  let sourcePublicPem: Buffer;
  let otherPublicPem: Buffer;
  let otherPrivatePem: Buffer;

  beforeAll(() => {
    const human = generateKeyPairSync("ed25519");
    const source = generateKeyPairSync("ed25519");
    humanPrivatePem = Buffer.from(human.privateKey.export({ type: "pkcs8", format: "pem" }));
    sourcePublicPem = Buffer.from(source.publicKey.export({ type: "spki", format: "pem" }));
    otherPublicPem = Buffer.from(human.publicKey.export({ type: "spki", format: "pem" }));
    otherPrivatePem = Buffer.from(source.privateKey.export({ type: "pkcs8", format: "pem" }));
  });

  afterEach(async () => {
    for (const d of dirs) await rm(d, { recursive: true, force: true });
    dirs.clear();
  });

  async function setupFiles() {
    const dir = await mkdtemp(join(tmpdir(), "TEST_ONLY-ordinary-auth-runtime-"));
    dirs.add(dir);
    await chmod(dir, 0o700);
    let seq = 0;
    const writeRef = async (bytes: string | Buffer, mode = 0o600): Promise<OrdinaryProfileAuthorityRuntimeReference> => {
      const path = join(dir, `item-${seq++}`);
      await writeFile(path, bytes, { mode, flag: "wx" });
      await chmod(path, mode);
      return { path, sha256: hashHex(bytes) };
    };
    const manifestObj = {
      schema_version: "portal.execution.ordinary-profile-authority-runtime.v1" as const,
      pool_profile: {
        max: 10,
        connectionTimeoutMillis: 5_000,
        statement_timeout: 5_000,
        query_timeout: 6_000,
        idle_in_transaction_session_timeout: 5_000,
      },
      target: {
        database_name: "TEST_ONLY_db",
        database_system_identifier: "7675320204448350242",
        role_name: "portal",
        protected_owner_user_id: "usr_owner_1",
        workspace_id: "ws_1",
        principal_workspace_pins: [{ user_id: "usr_owner_1", workspace_id: "ws_1" }],
      },
      human: {
        issuer: "portal-control-api",
        audience: "portal-ordinary-authority",
        key_id: "TEST_ONLY-h1",
        private_key_ref: await writeRef(humanPrivatePem),
      },
      source: {
        issuer: "TEST_ONLY-source",
        audience: "portal-control-api",
        key_id: "TEST_ONLY-s1",
        public_key_ref: await writeRef(sourcePublicPem),
        workload_id: "TEST_ONLY-workload",
      },
      limits: {
        ttl_ms: 30_000,
        maximum_unresolved: 8,
        maximum_retained: 128,
        maximum_intents: 512,
        maximum_recoveries_per_request: 1,
      },
    };
    const manifestRef = await writeRef(JSON.stringify(manifestObj));
    return { dir, writeRef, manifestObj, manifestRef };
  }

  function mockPoolFor(options: {
    reg?: string | null;
    db?: string;
    sysId?: string;
    role?: string;
    anchorUserId?: string;
  }) {
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [], rowCount: 0 };
        if (sql.includes("to_regclass('elp210_candidate.authority')")) {
          return { rows: [{ reg: options.reg === undefined ? "elp210_candidate.authority" : options.reg }], rowCount: 1 };
        }
        if (sql.includes("current_database()")) {
          return {
            rows: [
              {
                db: options.db ?? "TEST_ONLY_db",
                login: options.role ?? "portal",
                role: options.role ?? "portal",
                system_identifier: options.sysId ?? "7675320204448350242",
              },
            ],
            rowCount: 1,
          };
        }
        if (sql.includes("portal_owner_anchor")) {
          return { rows: [{ user_id: options.anchorUserId ?? "usr_owner_1" }], rowCount: 1 };
        }
        throw new Error(`UNEXPECTED_SQL:${sql}`);
      }),
      release: vi.fn(),
    } as unknown as PoolClient;
    return {
      options: { connectionTimeoutMillis: 5_000, query_timeout: 6_000 },
      connect: vi.fn(async () => client),
    } as unknown as Pool;
  }

  it("is default OFF and fails closed on partial or malformed env references", () => {
    const cfg = testConfig();
    expect(cfg.FEATURE_EXECUTION_ORDINARY_PROFILE_AUTHORITY).toBe("false");
    expect(ordinaryProfileAuthorityEnabled(cfg)).toBe(false);
    expect(ordinaryProfileAuthorityRuntimeReference({})).toBeUndefined();

    const path = "/TEST_ONLY/ordinary-auth.json";
    const sha256 = "b".repeat(64);
    expect(
      ordinaryProfileAuthorityRuntimeReference({
        CONTROL_API_ORDINARY_AUTHORITY_CONFIG_FILE: path,
        CONTROL_API_ORDINARY_AUTHORITY_CONFIG_SHA256: sha256,
      }),
    ).toEqual({ path, sha256 });

    for (const badEnv of [
      { CONTROL_API_ORDINARY_AUTHORITY_CONFIG_FILE: path },
      { CONTROL_API_ORDINARY_AUTHORITY_CONFIG_SHA256: sha256 },
      { CONTROL_API_ORDINARY_AUTHORITY_CONFIG_FILE: "rel.json", CONTROL_API_ORDINARY_AUTHORITY_CONFIG_SHA256: sha256 },
      { CONTROL_API_ORDINARY_AUTHORITY_CONFIG_FILE: path, CONTROL_API_ORDINARY_AUTHORITY_CONFIG_SHA256: sha256.toUpperCase() },
    ]) {
      expect(() => ordinaryProfileAuthorityRuntimeReference(badEnv)).toThrow(OrdinaryProfileAuthorityRuntimeError);
    }
  });

  it("refuses disabled flag, bad mode, non-compact JSON, swapped keys, and sanitized errors", async () => {
    const f = await setupFiles();
    await expect(
      prepareOrdinaryProfileAuthorityRuntime(f.manifestRef, { FEATURE_EXECUTION_ORDINARY_PROFILE_AUTHORITY: "false" }),
    ).rejects.toMatchObject({
      code: "ORDINARY_PROFILE_AUTHORITY_RUNTIME_CONFIG_INVALID",
    });

    await chmod(f.manifestRef.path, 0o644);
    const err = await prepareOrdinaryProfileAuthorityRuntime(f.manifestRef, {
      FEATURE_EXECUTION_ORDINARY_PROFILE_AUTHORITY: "true",
    }).catch((e) => e);
    expect(err).toBeInstanceOf(OrdinaryProfileAuthorityRuntimeError);
    expect(err.message).not.toContain(f.manifestRef.path);

    const prettyRef = await f.writeRef(JSON.stringify(f.manifestObj, null, 2));
    await expect(
      prepareOrdinaryProfileAuthorityRuntime(prettyRef, { FEATURE_EXECUTION_ORDINARY_PROFILE_AUTHORITY: "true" }),
    ).rejects.toBeInstanceOf(OrdinaryProfileAuthorityRuntimeError);

    const swapped = structuredClone(f.manifestObj);
    swapped.human.private_key_ref = await f.writeRef(otherPublicPem);
    const swappedRef1 = await f.writeRef(JSON.stringify(swapped));
    await expect(
      prepareOrdinaryProfileAuthorityRuntime(swappedRef1, { FEATURE_EXECUTION_ORDINARY_PROFILE_AUTHORITY: "true" }),
    ).rejects.toBeInstanceOf(OrdinaryProfileAuthorityRuntimeError);

    const swapped2 = structuredClone(f.manifestObj);
    swapped2.source.public_key_ref = await f.writeRef(otherPrivatePem);
    const swappedRef2 = await f.writeRef(JSON.stringify(swapped2));
    await expect(
      prepareOrdinaryProfileAuthorityRuntime(swappedRef2, { FEATURE_EXECUTION_ORDINARY_PROFILE_AUTHORITY: "true" }),
    ).rejects.toBeInstanceOf(OrdinaryProfileAuthorityRuntimeError);
  });

  it("composes valid OrdinaryProfileAuthority bound to pool and refuses missing schema or mismatched target", async () => {
    const f = await setupFiles();
    const prepared = await prepareOrdinaryProfileAuthorityRuntime(f.manifestRef, {
      FEATURE_EXECUTION_ORDINARY_PROFILE_AUTHORITY: "true",
    });

    const missingSchemaPool = mockPoolFor({ reg: null });
    await expect(prepared.compose(missingSchemaPool)).rejects.toBeInstanceOf(OrdinaryProfileAuthorityRuntimeError);

    const wrongDbPool = mockPoolFor({ db: "other_db" });
    await expect(prepared.compose(wrongDbPool)).rejects.toBeInstanceOf(OrdinaryProfileAuthorityRuntimeError);

    const wrongOwnerPool = mockPoolFor({ anchorUserId: "usr_other" });
    await expect(prepared.compose(wrongOwnerPool)).rejects.toBeInstanceOf(OrdinaryProfileAuthorityRuntimeError);

    const okPool = mockPoolFor({});
    const deps = await prepared.compose(okPool);
    expect(deps.ordinaryProfileAuthority).toBeInstanceOf(OrdinaryProfileAuthority);
    expect(deps.ordinaryProfileAuthority.usesPool(okPool)).toBe(true);
    expect(deps.ordinaryProfileAuthority.usesCoordinator(deps.currentHumanMutations)).toBe(true);

    const module = AppModule.register({ NODE_ENV: "test" } as ControlApiConfig, okPool, undefined, deps);
    expect(module.controllers).toContain(OrdinaryProfileAuthorityController);
  });

  it("unlocks APP_ONLY navigation under OrdinaryProfileAuthority when legacy policy is absent and fails closed otherwise", async () => {
    const now = 1_800_000_000_000;
    vi.spyOn(Date, "now").mockReturnValue(now);
    const pool = mockPoolFor({});
    const auth = {
      config: {
        EXECUTION_EDGE_PAPER_PROFILE_ID: "PAPER_BINANCE_USDM",
        EXECUTION_EDGE_PAPER_OKX_PROFILE_ID: "PAPER_OKX_SWAP",
        EXECUTION_EDGE_SANDBOX_PROFILE_ID: "SANDBOX_BINANCE_USDM",
        EXECUTION_EDGE_LIVE_PROFILE_ID: "LIVE_BINANCE_USDM",
      },
    } as never;

    const read = vi.fn(async (actor: { user_id: string }, _ws: string, env: string, profileId: unknown) => {
      if (actor.user_id === "usr_ordinary" && env === "paper" && profileId === "PAPER_OKX_SWAP") {
        return {
          schema_version: "portal.ordinary-profile-read-decision.v1" as const,
          actor: { ...actor },
          workspace_id: "ws_1",
          environment: "paper" as const,
          domain: { profile_id: "PAPER_OKX_SWAP", read_family: "MANAGER_READ" },
          field_policy_ref: "TEST_ONLY:fields",
          fingerprint: "TEST_ONLY:fp",
          valid_until_ms: now + 15_000,
          head_revision: "opa-1",
          grant_id: "g-1",
          grant_revision: "gr-1",
        };
      }
      if (actor.user_id === "usr_throws") throw new Error("transient failure");
      return null;
    });
    const ordinaryPort: OrdinaryProfileReadPort = {
      usesPool: () => true,
      usesCoordinator: () => true,
      read: read as unknown as OrdinaryProfileReadPort["read"],
      confirmMany: vi.fn(async () => null),
    };

    const service = new ExecutionAccessService(pool, auth, unqualifiedAccessTrust, false, undefined, ordinaryPort);
    const ctxSpy = vi.spyOn(service as unknown as { selfProjectionContext: (...args: unknown[]) => Promise<unknown> }, "selfProjectionContext")
      .mockImplementation(async (actor: unknown) => {
        const a = actor as { user_id: string };
        return {
          principal_id: a.user_id,
          workspace_id: "ws_1",
          now_ms: now,
          actor_current: true,
          actor_member: true,
          actor_role: "USER",
          actor_lease_until_ms: now + 60_000,
          current_read_mode: "NOT_ESTABLISHED",
          policy: null,
          grants: [],
          manager_domain_grants: [],
          active_principals: new Set([a.user_id, "usr_owner_1"]),
          relationsFor: () => unqualifiedAccessRelations(),
        };
      });

    const paperActor = { user_id: "usr_ordinary", role: "USER" as const, session_id: "s1", session_generation: 1 };
    const paperNav = await service.selfNavigation(paperActor, { workspace_id: "ws_1", environment: "paper" });
    expect(ctxSpy).toHaveBeenCalledTimes(1);
    expect(paperNav.valid_until_ms).toBe(now + 15_000);
    expect(paperNav.features.map((f) => [f.feature, f.state, f.authority_mode])).toEqual([
      ["EXECUTION_PORTFOLIOS", "ENTERABLE", "APP_ONLY"],
      ["EXECUTION_ACCOUNTS_BINDINGS", "ENTERABLE", "APP_ONLY"],
      ["EXECUTION_OPERATIONS", "HIDDEN", "NOT_ESTABLISHED"],
      ["EXECUTION_BLOTTER", "ENTERABLE", "APP_ONLY"],
    ]);

    const liveNav = await service.selfNavigation(paperActor, { workspace_id: "ws_1", environment: "live" });
    expect(liveNav.features.map((f) => [f.feature, f.state, f.authority_mode])).toEqual([
      ["EXECUTION_PORTFOLIOS", "HIDDEN", "NOT_ESTABLISHED"],
      ["EXECUTION_ACCOUNTS_BINDINGS", "HIDDEN", "NOT_ESTABLISHED"],
      ["EXECUTION_OPERATIONS", "HIDDEN", "NOT_ESTABLISHED"],
      ["EXECUTION_BLOTTER", "HIDDEN", "NOT_ESTABLISHED"],
    ]);

    const otherActor = { user_id: "usr_other", role: "USER" as const, session_id: "s2", session_generation: 1 };
    const deniedNav = await service.selfNavigation(otherActor, { workspace_id: "ws_1", environment: "paper" });
    expect(deniedNav.features.every((f) => f.state === "HIDDEN" && f.authority_mode === "NOT_ESTABLISHED")).toBe(true);

    const errActor = { user_id: "usr_throws", role: "USER" as const, session_id: "s3", session_generation: 1 };
    const failClosedNav = await service.selfNavigation(errActor, { workspace_id: "ws_1", environment: "paper" });
    expect(failClosedNav.features.every((f) => f.state === "HIDDEN" && f.authority_mode === "NOT_ESTABLISHED")).toBe(true);

    vi.restoreAllMocks();
  });

  it("unlocks APP_ONLY execution navigation (except Operations) for active DR-30 default-workspace grants", async () => {
    const now = 1_800_000_000_000;
    vi.spyOn(Date, "now").mockReturnValue(now);
    const expiresAt = new Date(now + 86_400_000);
    const basePool = mockPoolFor({});
    const dr30Pool = Object.assign(basePool, {
      query: vi.fn(async (_sql: string, params?: unknown[]) => {
        const env = params?.[2];
        if (params?.[0] === "ws_bound" && params?.[1] === "usr_tv" && (env === "paper" || env === "sandbox")) {
          return { rows: [{ expires_at: expiresAt }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    }) as unknown as Pool;
    const auth = {
      config: {
        FEATURE_EXECUTION_DEFAULT_WORKSPACE_GRANTS: "true",
        EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID: "ws_bound",
        EXECUTION_EDGE_PAPER_PROFILE_ID: "PAPER_BINANCE_USDM",
        EXECUTION_EDGE_SANDBOX_PROFILE_ID: "SANDBOX_BINANCE_USDM",
        EXECUTION_EDGE_LIVE_PROFILE_ID: "LIVE_BINANCE_USDM",
      },
    } as never;

    const service = new ExecutionAccessService(dr30Pool, auth, unqualifiedAccessTrust);
    vi.spyOn(service as unknown as { selfProjectionContext: (...args: unknown[]) => Promise<unknown> }, "selfProjectionContext")
      .mockImplementation(async (actor: unknown, workspace: unknown) => {
        const a = actor as { user_id: string };
        const ws = String(workspace);
        return {
          principal_id: a.user_id,
          workspace_id: ws,
          now_ms: now,
          actor_current: true,
          actor_member: ws === "ws_personal",
          actor_role: "ADMIN",
          actor_lease_until_ms: now + 60_000,
          current_read_mode: "LEGACY_COMPATIBILITY",
          policy: null,
          grants: [],
          manager_domain_grants: [],
          active_principals: new Set([a.user_id, "usr_owner_1"]),
          relationsFor: () => unqualifiedAccessRelations(),
        };
      });

    const tvActor = { user_id: "usr_tv", role: "ADMIN" as const, session_id: "s1", session_generation: 1 };
    const paperNav = await service.selfNavigation(tvActor, { workspace_id: "ws_personal", environment: "paper" });
    expect(paperNav.features.map((f) => [f.feature, f.state, f.authority_mode])).toEqual([
      ["EXECUTION_PORTFOLIOS", "ENTERABLE", "APP_ONLY"],
      ["EXECUTION_ACCOUNTS_BINDINGS", "ENTERABLE", "APP_ONLY"],
      ["EXECUTION_OPERATIONS", "HIDDEN", "NOT_ESTABLISHED"],
      ["EXECUTION_BLOTTER", "ENTERABLE", "APP_ONLY"],
    ]);

    const liveNav = await service.selfNavigation(tvActor, { workspace_id: "ws_personal", environment: "live" });
    expect(liveNav.features.every((f) => f.state === "HIDDEN" && f.authority_mode === "NOT_ESTABLISHED")).toBe(true);

    vi.restoreAllMocks();
  });
});
