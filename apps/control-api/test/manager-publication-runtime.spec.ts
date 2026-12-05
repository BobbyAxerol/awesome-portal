/**
 * EX-2 / Slice S7 runtime composition tests for Manager publication (`FEATURE_EXECUTION_MANAGER_PUBLICATION_READ`, default OFF).
 * Real file/UID/mode/SHA256/PEM/Ed25519 JWT/loopback TLS1.3-mTLS checks with TEST_ONLY artifacts & certs.
 */
import { createHash, generateKeyPairSync, X509Certificate, type KeyObject } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { importSPKI, jwtVerify } from "jose";
import type { Pool } from "pg";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { testConfig } from "./harness";
import { unqualifiedAccessTrust } from "../src/execution-v2/access-trust";
import {
  EDGE_MANAGER_PUBLICATION_CONTRACT_REVISION,
  EDGE_MANAGER_PUBLICATION_ENVELOPE_SCHEMA,
  EDGE_MANAGER_PUBLICATION_PATH,
} from "../src/execution-v2/edge-manager-publication-contract";
import { ExecutionManagerRuntime, isManagerRuntimeTrustDelegate } from "../src/execution-v2/manager-runtime";
import { ExecutionAccessService } from "../src/execution-v2/access.service";
import type { OrdinaryProfileAuthority } from "../src/execution-v2/ordinary-profile-authority";
import type { OrdinaryProfileReadDecision } from "../src/execution-v2/ordinary-profile-authority.contract";
import { ExecutionReadScopes, scopeReadPopulation, type ReadScopePrincipal } from "../src/execution-v2/read-scope";
import { accessDigest } from "../src/execution-v2/access-digest";
import { AuthService } from "../src/auth/auth.service";
import type { ControlApiConfig } from "../src/config";
import {
  ManagerPublicationRuntimeError,
  managerPublicationRuntimeReference,
  prepareManagerPublicationRuntime,
  type ManagerPublicationRuntimeReference,
} from "../src/execution-v2/manager-publication-runtime";
import {
  ManagerPublicationError,
} from "../src/execution-v2/manager-publication-adapter";
import {
  createManagerPublicationSource,
  managerPublicationOrdinaryDomain,
  managerPublicationReadEnabled,
  ManagerPublicationSourceError,
} from "../src/execution-v2/manager-publication-source";
import { EXECUTION_PUBLICATION_CATALOGUE } from "../src/execution-v2/publication-source.generated";
import { commonName, testCertificate, type TestAuthority } from "./fixtures/elp210-test-certificates";
import { make, NOW, sampleBody, SCOPE, SEALS, TUPLES } from "./fixtures/manager-publication-fixtures";

const hashHex = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const sha = (bytes: string | Buffer) => `sha256:${hashHex(bytes)}`;

describe("S7 Manager publication NestJS runtime composition (default OFF)", () => {
  const dirs = new Set<string>();
  const servers = new Set<{ server: Server; sockets: Set<Duplex> }>();
  let authority: TestAuthority;
  let coreCert: Buffer;
  let coreKey: Buffer;
  let edgeCert: Buffer;
  let edgeKey: Buffer;
  let edgeLeafPin: string;
  let edPrivatePem: Buffer;
  let edPublicPem: Buffer;

  beforeAll(() => {
    const caKeys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const caName = commonName("TEST_ONLY-pub-ca");
    authority = {
      key: caKeys.privateKey,
      name: caName,
      certificate: testCertificate(caName, caKeys, { name: caName, key: caKeys.privateKey }, true),
    };
    const mk = (label: string) => {
      const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
      const cert = testCertificate(commonName(label), pair, authority, false, "localhost");
      return {
        key: Buffer.from(pair.privateKey.export({ type: "pkcs8", format: "pem" })),
        cert,
        pin: `sha256:${createHash("sha256").update(new X509Certificate(cert).raw).digest("hex")}`,
      };
    };
    const core = mk("TEST_ONLY-pub-core");
    const edge = mk("TEST_ONLY-pub-edge");
    coreCert = core.cert;
    coreKey = core.key;
    edgeCert = edge.cert;
    edgeKey = edge.key;
    edgeLeafPin = edge.pin;
    const ed = generateKeyPairSync("ed25519");
    edPrivatePem = Buffer.from(ed.privateKey.export({ type: "pkcs8", format: "pem" }));
    edPublicPem = Buffer.from(ed.publicKey.export({ type: "spki", format: "pem" }));
  });

  afterEach(async () => {
    for (const s of servers) {
      const closed = new Promise<void>((resolve) => s.server.close(() => resolve()));
      for (const sock of s.sockets) sock.destroy();
      s.server.closeAllConnections();
      await closed;
    }
    servers.clear();
    for (const d of dirs) await rm(d, { recursive: true, force: true });
    dirs.clear();
  });

  async function setupFiles(origin = "https://127.0.0.1:29449") {
    const dir = await mkdtemp(join(tmpdir(), "TEST_ONLY-manager-pub-runtime-"));
    dirs.add(dir);
    await chmod(dir, 0o700);
    let seq = 0;
    const writeRef = async (bytes: string | Buffer, mode = 0o600): Promise<ManagerPublicationRuntimeReference> => {
      const path = join(dir, `secret-${seq++}`);
      await writeFile(path, bytes, { mode, flag: "wx" });
      await chmod(path, mode);
      return { path, sha256: hashHex(bytes) };
    };
    const proofs = {
      source_read: sha("TEST_ONLY:source-read"),
      transport_trust: sha("TEST_ONLY:transport-trust"),
      privacy: sha("TEST_ONLY:privacy"),
      field_policy: `sha256:${SEALS.field_policy_sha256}`,
    };
    const artifactStr = JSON.stringify({
      schema_version: "portal.execution.publication-commissioning.v1",
      scope: SCOPE,
      catalogue_digest: EXECUTION_PUBLICATION_CATALOGUE.source_catalogue_digest,
      adapter_id: "TEST_ONLY:adapter",
      family_ids: ["alpha_fleet_overview"],
      purposes: ["BUSINESS"],
      receipt_pins: proofs,
    });
    const commissioningRef = await writeRef(artifactStr);
    const manifestObj = {
      schema_version: "portal.execution.manager-publication-runtime.v1",
      cadence_ms: 5_000,
      maximum_publication_reads: 2,
      partitions: [{
        scope: SCOPE,
        commissioning_ref: commissioningRef,
        approval: {
          artifact_sha256: sha(artifactStr),
          adapter_id: "TEST_ONLY:adapter",
          approval_ref: "TEST_ONLY:not-owner-approval",
          approved_at_ms: NOW - 1_000,
          valid_until_ms: NOW + 10_000_000,
        },
        seals: SEALS,
        source_epoch: "TEST_ONLY:core-epoch",
        projection_generation: "TEST_ONLY:g1",
        expected_wire_source_epoch: sampleBody().document.cut.source_epoch,
        publication_ttl_ms: 60_000,
        maximum_age_ms: 3_600_000,
        bounds: {
          maximum_documents_per_tick: 2,
          maximum_document_bytes: 2 * 1024 * 1024,
          maximum_document_rows: 10_000,
          maximum_tick_ms: 10_000,
          source_timeout_ms: 5_000,
          transaction_timeout_ms: 5_000,
          lease_ttl_ms: 30_000,
        },
        edge: {
          origin,
          tls: {
            ca_ref: await writeRef(authority.certificate),
            cert_ref: await writeRef(coreCert),
            key_ref: await writeRef(coreKey),
          },
          edge_leaf_sha256: edgeLeafPin,
          catalogue_sha256: `sha256:${SEALS.catalogue_sha256}`,
          deadline_ms: 2_000,
          response_bytes: 1_048_576,
          max_inflight: 2,
          token: {
            issuer: "TEST_ONLY:core",
            audience: "portal-execution-edge-paper",
            key_id: "TEST_ONLY:k1",
            private_key_ref: await writeRef(edPrivatePem),
            ttl_seconds: 30,
          },
        },
      }],
    };
    const manifestRef = await writeRef(JSON.stringify(manifestObj));
    return { dir, writeRef, manifestObj, manifestRef };
  }

  it("stays dark by default and fails closed on partial/relative/bad env references", () => {
    const cfg = testConfig();
    expect(cfg.FEATURE_EXECUTION_MANAGER_PUBLICATION_READ).toBe("false");
    expect(managerPublicationReadEnabled(cfg)).toBe(false);
    expect(managerPublicationRuntimeReference({})).toBeUndefined();

    const path = "/TEST_ONLY/private/manager-pub.json";
    const sha256 = "a".repeat(64);
    expect(
      managerPublicationRuntimeReference({
        CONTROL_API_MANAGER_PUBLICATION_CONFIG_FILE: path,
        CONTROL_API_MANAGER_PUBLICATION_CONFIG_SHA256: sha256,
      }),
    ).toEqual({ path, sha256 });

    for (const badEnv of [
      { CONTROL_API_MANAGER_PUBLICATION_CONFIG_FILE: path },
      { CONTROL_API_MANAGER_PUBLICATION_CONFIG_SHA256: sha256 },
      { CONTROL_API_MANAGER_PUBLICATION_CONFIG_FILE: "", CONTROL_API_MANAGER_PUBLICATION_CONFIG_SHA256: sha256 },
      { CONTROL_API_MANAGER_PUBLICATION_CONFIG_FILE: "rel.json", CONTROL_API_MANAGER_PUBLICATION_CONFIG_SHA256: sha256 },
      { CONTROL_API_MANAGER_PUBLICATION_CONFIG_FILE: path, CONTROL_API_MANAGER_PUBLICATION_CONFIG_SHA256: sha256.toUpperCase() },
    ]) {
      expect(() => managerPublicationRuntimeReference(badEnv)).toThrow(ManagerPublicationRuntimeError);
    }
  });

  it("enforces dual-gate flag check, permission bounds, digest pin, and sanitized error messages", async () => {
    const f = await setupFiles();
    await expect(
      prepareManagerPublicationRuntime(
        f.manifestRef,
        { FEATURE_EXECUTION_MANAGER_PUBLICATION_READ: "false" },
        NOW,
      ),
    ).rejects.toMatchObject({
      code: "MANAGER_PUBLICATION_RUNTIME_CONFIG_INVALID",
      message: "The private Manager publication runtime configuration is not available.",
    });

    await chmod(f.manifestRef.path, 0o644);
    const err = await prepareManagerPublicationRuntime(
      f.manifestRef,
      { FEATURE_EXECUTION_MANAGER_PUBLICATION_READ: "true" },
      NOW,
    ).catch((e) => e);
    expect(err).toBeInstanceOf(ManagerPublicationRuntimeError);
    expect(err.message).not.toContain(f.manifestRef.path);
    expect(err.message).not.toContain("PRIVATE KEY");

    const badKidObj = structuredClone(f.manifestObj);
    badKidObj.partitions[0]!.edge.token.key_id = "k".repeat(129);
    const badKidRef = await f.writeRef(JSON.stringify(badKidObj));
    await expect(
      prepareManagerPublicationRuntime(
        badKidRef,
        { FEATURE_EXECUTION_MANAGER_PUBLICATION_READ: "true" },
        NOW,
      ),
    ).rejects.toBeInstanceOf(ManagerPublicationRuntimeError);
  });

  function makeFreshBody(mutate?: (d: ReturnType<typeof sampleBody>["document"]) => void) {
    return make(d => {
      const delta = Date.now() - 10_000 - d.cut.as_of_ms;
      d.cut.as_of_ms += delta;
      d.cut.recorded_through_ms += delta;
      d.cut.facts_through_ms = d.cut.as_of_ms;
      d.facts = d.facts.map((fact) => ({
        ...fact,
        effective_at_ms: fact.effective_at_ms + delta,
        recorded_at_ms: fact.recorded_at_ms + delta,
      }));
      mutate?.(d);
    });
  }

  async function startMockEdge(bodyForRequest: () => ReturnType<typeof sampleBody>) {
    const sockets = new Set<Duplex>();
    const authHeaders: string[] = [];
    const server = createServer(
      {
        key: edgeKey,
        cert: edgeCert,
        ca: authority.certificate,
        requestCert: true,
        rejectUnauthorized: true,
        minVersion: "TLSv1.3",
        maxVersion: "TLSv1.3",
      },
      (req: IncomingMessage, res: ServerResponse) => {
        if (req.url === EDGE_MANAGER_PUBLICATION_PATH && req.headers.authorization) {
          authHeaders.push(req.headers.authorization);
        }
        const wireBody = bodyForRequest();
        const raw = Buffer.from(JSON.stringify({
          contract_revision: EDGE_MANAGER_PUBLICATION_CONTRACT_REVISION,
          schema_version: EDGE_MANAGER_PUBLICATION_ENVELOPE_SCHEMA,
          authority: "EXECUTION_CELL",
          profile_id: SCOPE.profile_id,
          availability: "AVAILABLE",
          freshness: wireBody.document.quality.freshness,
          completeness: wireBody.document.quality.completeness,
          as_of_ms: wireBody.document.cut.as_of_ms,
          catalogue_sha256: `sha256:${SEALS.catalogue_sha256}`,
          data: wireBody,
        }));
        res.writeHead(200, {
          "content-type": "application/json",
          "content-length": String(raw.length),
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          connection: "close",
        });
        res.end(raw);
      },
    );
    server.on("connection", (sock) => {
      sockets.add(sock);
      sock.once("close", () => sockets.delete(sock));
    });
    servers.add({ server, sockets });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("TEST_ONLY_PORT");
    return { origin: `https://127.0.0.1:${addr.port}`, authHeaders };
  }

  it("wires prepared partitions into ExecutionManagerRuntime and fetches verified Manager publication over mTLS+EdDSA JWT", async () => {
    const wireBody = makeFreshBody();
    const { origin, authHeaders } = await startMockEdge(() => wireBody);

    const now = Date.now();
    const f = await setupFiles(origin);
    f.manifestObj.partitions[0]!.approval.valid_until_ms = now + 3_600_000;
    f.manifestObj.partitions[0]!.approval.approved_at_ms = now - 60_000;
    const manifestRef = await f.writeRef(JSON.stringify(f.manifestObj));

    const prepared = await prepareManagerPublicationRuntime(
      manifestRef,
      { FEATURE_EXECUTION_MANAGER_PUBLICATION_READ: "true" },
      now,
    );
    expect(prepared.scopes).toEqual([SCOPE]);

    const mockPool = {
      options: { connectionTimeoutMillis: 2_000, query_timeout: 6_000 },
      query: async () => ({ rows: [] }),
    } as unknown as Pool;
    const installation = prepared.installation(mockPool, unqualifiedAccessTrust);
    const runtime = new ExecutionManagerRuntime(mockPool, installation);
    expect(runtime.status()).toEqual({ state: "READY", partitions: 1, automatic_loop: false });
    expect(runtime.profilesFor(SCOPE.workspace_id, "paper")).toEqual([SCOPE.profile_id]);

    const delegatedTrust = runtime.accessTrust(unqualifiedAccessTrust);
    expect(isManagerRuntimeTrustDelegate(delegatedTrust, unqualifiedAccessTrust)).toBe(true);

    const part = installation.partitions[0]!;
    const delivery = await part.source.read({
      scope: SCOPE,
      head: null,
      maximum_bytes: 8 * 1024 * 1024,
      maximum_rows: 30_000,
      signal: new AbortController().signal,
    });
    expect(delivery).not.toBeNull();
    expect(delivery!.publication.authority.qualification).toBe("SOURCE_VERIFIED");
    expect(authHeaders.length).toBe(2);

    const spki = await importSPKI(edPublicPem.toString("utf8"), "EdDSA");
    const seenJtis = new Set<string>();
    const seenSids = new Set<string>();
    for (const hdr of authHeaders) {
      expect(hdr.startsWith("Bearer ")).toBe(true);
      const token = hdr.slice("Bearer ".length);
      const verified = await jwtVerify(token, spki, {
        algorithms: ["EdDSA"],
        issuer: "TEST_ONLY:core",
        audience: "portal-execution-edge-paper",
      });
      expect(verified.protectedHeader).toMatchObject({
        alg: "EdDSA",
        kid: "TEST_ONLY:k1",
        typ: "JWT",
      });
      const payload = verified.payload as Record<string, unknown>;
      expect(payload).toMatchObject({
        sub: "svc:manager-publication-runtime",
        workspace_id: SCOPE.workspace_id,
        environment: SCOPE.environment,
        profile_id: SCOPE.profile_id,
        roles: ["SERVICE"],
        scopes: ["execution.read"],
        resources: ["execution:manager-v2:read"],
        amr: ["mtls"],
      });
      expect(typeof payload.sid).toBe("string");
      expect((payload.sid as string).length).toBeGreaterThan(0);
      seenSids.add(payload.sid as string);
      expect(typeof payload.jti).toBe("string");
      expect((payload.jti as string).length).toBeGreaterThan(0);
      expect(seenJtis.has(payload.jti as string)).toBe(false);
      seenJtis.add(payload.jti as string);
      const iat = payload.iat as number;
      const nbf = payload.nbf as number;
      const exp = payload.exp as number;
      const authTime = payload.auth_time as number;
      expect(authTime).toBeGreaterThanOrEqual(0);
      expect(authTime).toBeLessThanOrEqual(iat);
      expect(iat).toBeLessThanOrEqual(nbf);
      expect(nbf).toBeLessThan(exp);
      expect(exp - iat).toBe(30);
    }
    expect(seenSids.size).toBe(1);

    const qualified = await delegatedTrust!.readPublication!(
      {
        ...SCOPE,
        binding: delivery!.publication.authority.binding,
      } as never,
    );
    expect(qualified).toMatchObject({
      qualification: "SOURCE_VERIFIED",
      population_coverage: "COMPLETE_FOR_DATASET_WINDOW",
    });

    await runtime.beforeApplicationShutdown();
    expect(runtime.status().state).toBe("STOPPED");
  });

  it("Option 2: manifest-pinned expected_wire_workspace_id accepts wire tenant, persists Portal workspace, and refuses mismatches", async () => {
    const wireTenant = "portal-execution-edge-internal";
    let currentBody = makeFreshBody(d => { d.workspace_id = wireTenant; });
    const { origin } = await startMockEdge(() => currentBody);

    const now = Date.now();
    const f = await setupFiles(origin);
    f.manifestObj.partitions[0]!.approval.valid_until_ms = now + 3_600_000;
    f.manifestObj.partitions[0]!.approval.approved_at_ms = now - 60_000;
    (f.manifestObj.partitions[0]! as Record<string, unknown>).expected_wire_workspace_id = wireTenant;
    const manifestRef = await f.writeRef(JSON.stringify(f.manifestObj));

    const prepared = await prepareManagerPublicationRuntime(
      manifestRef,
      { FEATURE_EXECUTION_MANAGER_PUBLICATION_READ: "true" },
      now,
    );
    const mockPool = {
      options: { connectionTimeoutMillis: 2_000, query_timeout: 6_000 },
      query: async () => ({ rows: [] }),
    } as unknown as Pool;
    const installation = prepared.installation(mockPool, unqualifiedAccessTrust);
    const part = installation.partitions[0]!;
    const readOnce = () => part.source.read({
      scope: SCOPE,
      head: null,
      maximum_bytes: 8 * 1024 * 1024,
      maximum_rows: 30_000,
      signal: new AbortController().signal,
    });

    const delivery = await readOnce();
    expect(delivery).not.toBeNull();
    expect((delivery!.document as { workspace_id: string }).workspace_id).toBe(SCOPE.workspace_id);
    expect(delivery!.publication.authority.workspace_id).toBe(SCOPE.workspace_id);

    // Different wire workspace refused
    currentBody = makeFreshBody(d => { d.workspace_id = "other-edge-tenant"; });
    await expect(readOnce()).rejects.toSatisfy(
      (err: unknown) => err instanceof ManagerPublicationError && err.code === "MANAGER_PUBLICATION_SCOPE_MISMATCH",
    );

    // Portal workspace on the wire refused when expected_wire_workspace_id is pinned
    currentBody = makeFreshBody();
    await expect(readOnce()).rejects.toSatisfy(
      (err: unknown) => err instanceof ManagerPublicationError && err.code === "MANAGER_PUBLICATION_SCOPE_MISMATCH",
    );
  });

  it("exposes authenticated ordinary_domain when field_policy_ref matches seals and mints SCOPED_V2 read scope", async () => {
    const wireBody = makeFreshBody();
    const { origin } = await startMockEdge(() => wireBody);

    const now = Date.now();
    const fieldPolicyRef = `okx-census-v3-20261203/serving-policy.json#${SEALS.field_policy_sha256}`;
    const f = await setupFiles(origin);
    f.manifestObj.partitions[0]!.approval.valid_until_ms = now + 3_600_000;
    f.manifestObj.partitions[0]!.approval.approved_at_ms = now - 60_000;
    (f.manifestObj.partitions[0]! as Record<string, unknown>).field_policy_ref = fieldPolicyRef;
    const manifestRef = await f.writeRef(JSON.stringify(f.manifestObj));

    const prepared = await prepareManagerPublicationRuntime(
      manifestRef,
      { FEATURE_EXECUTION_MANAGER_PUBLICATION_READ: "true" },
      now,
    );
    const mockExecPool = {
      options: { connectionTimeoutMillis: 2_000, query_timeout: 6_000 },
      query: async () => ({ rows: [] }),
    } as unknown as Pool;
    const installation = prepared.installation(mockExecPool, unqualifiedAccessTrust);
    const part = installation.partitions[0]!;
    expect(part.ordinary_domain).toEqual({
      environment: SCOPE.environment,
      domain: {
        profile_id: SCOPE.profile_id,
        catalogue_sha256: SEALS.catalogue_sha256,
        profile_sha256: SEALS.profile_sha256,
        field_policy_sha256: SEALS.field_policy_sha256,
      },
      field_policy_ref: fieldPolicyRef,
    });
    expect(managerPublicationOrdinaryDomain(part.source, part.publication)).toEqual(part.ordinary_domain);
    expect(managerPublicationOrdinaryDomain(part.source, async () => null)).toBeNull();

    const runtime = new ExecutionManagerRuntime(mockExecPool, installation);
    const delegatedTrust = runtime.accessTrust(unqualifiedAccessTrust)!;
    const delivery = await part.source.read({
      scope: SCOPE,
      head: null,
      maximum_bytes: 8 * 1024 * 1024,
      maximum_rows: 30_000,
      signal: new AbortController().signal,
    });
    const dataset = delivery!.publication.authority.binding;

    const corePool = {
      query: async () => ({
        rows: [{
          role: "ADMIN",
          session_version: 1,
          policy: null,
          policy_revision: null,
          policy_seen: false,
          workspace_exists: true,
          member: true,
          owner: false,
          retained: [],
          default_envs: [],
        }],
      }),
    } as unknown as Pool;
    const access = new ExecutionAccessService(corePool, {} as AuthService, delegatedTrust, false);
    const deadline = Date.now() + 60_000;
    const actor = { user_id: "TEST_ONLY-user", session_id: "TEST_ONLY-sess", session_generation: 1 };
    const decision: OrdinaryProfileReadDecision = {
      schema_version: "portal.ordinary-profile-read-decision.v1",
      actor,
      workspace_id: SCOPE.workspace_id,
      environment: SCOPE.environment,
      domain: { profile_id: SCOPE.profile_id, ...SEALS },
      field_policy_ref: fieldPolicyRef,
      fingerprint: accessDigest("TEST_ONLY-decision"),
      valid_until_ms: deadline,
      head_revision: "opa-head-1",
      grant_id: "opg-grant-1",
      grant_revision: "opgr-r1",
    };
    const ordinary = {
      usesPool: (candidate: unknown) => candidate === corePool,
      read: async () => structuredClone(decision),
      confirmMany: async () => ({ assertCurrent: () => undefined }),
    } as unknown as Pick<OrdinaryProfileAuthority, "read" | "confirmMany" | "usesPool">;

    const scopes = new ExecutionReadScopes(corePool, access, {} as ControlApiConfig, ordinary);
    const principal = {
      workspaceId: SCOPE.workspace_id,
      user: { userId: actor.user_id, role: "ADMIN" as const, sessionVersion: 1 },
      session: {
        userId: actor.user_id,
        sessionId: actor.session_id,
        sessionVersion: 1,
        authenticationTime: new Date(now),
        idleExpiresAt: new Date(deadline),
        absoluteExpiresAt: new Date(deadline),
      },
    } as unknown as ReadScopePrincipal;
    const firstTuple = TUPLES[0]!;
    for (const requirement of [
      { action: "business.read_all" as const, requireWholePopulation: true, dataset },
      { action: "portfolio.read" as const, resource: { kind: "PORTFOLIO" as const, id: firstTuple.portfolio_id }, dataset },
      { action: "alpha.read" as const, resource: { kind: "ALPHA" as const, id: firstTuple.alpha_id }, dataset },
      { action: "account.read" as const, resource: { kind: "ACCOUNT" as const, id: firstTuple.account_id }, dataset },
    ]) {
      const minted = await scopes.authorize(principal, { environment: SCOPE.environment, profileId: SCOPE.profile_id }, requirement);
      expect(minted.mode).toBe("SCOPED_V2");
      expect(minted.wholePopulation).toBe(true);
      expect(minted.fieldPolicyRef).toBe(fieldPolicyRef);
      expect(scopeReadPopulation(minted).allowedTuples).toHaveLength(TUPLES.length);
    }

    for (const badFieldPolicyRef of [
      `okx-census-v3-20261203/serving-policy.json#${"0".repeat(64)}`,
      `../escape/serving-policy.json#${SEALS.field_policy_sha256}`,
      "not-a-policy-ref",
    ]) {
      const badManifest = structuredClone(f.manifestObj);
      badManifest.partitions[0]!.approval.valid_until_ms = now + 3_600_000;
      badManifest.partitions[0]!.approval.approved_at_ms = now - 60_000;
      (badManifest.partitions[0]! as Record<string, unknown>).field_policy_ref = badFieldPolicyRef;
      const badRef = await f.writeRef(JSON.stringify(badManifest));
      await expect(
        prepareManagerPublicationRuntime(badRef, { FEATURE_EXECUTION_MANAGER_PUBLICATION_READ: "true" }, now),
      ).rejects.toBeInstanceOf(ManagerPublicationRuntimeError);

      expect(() =>
        createManagerPublicationSource({
          enabled: true,
          context: {
            scope: SCOPE,
            seals: SEALS,
            catalogue_digest: EXECUTION_PUBLICATION_CATALOGUE.source_catalogue_digest,
            source_epoch: "TEST_ONLY:epoch",
            projection_generation: "TEST_ONLY:g1",
            field_policy_ref: badFieldPolicyRef,
            proofs: {
              source_read: sha("s"),
              transport_trust: sha("t"),
              privacy: sha("p"),
              field_policy: `sha256:${SEALS.field_policy_sha256}`,
            },
            publication_ttl_ms: 60_000,
            maximum_age_ms: 3_600_000,
          },
          port: { publication: async () => ({ kind: "UNAVAILABLE", availability: "UNAVAILABLE", reason: "SOURCE_STALE" }) } as never,
          repository: { document: async () => null },
        }),
      ).toThrow(ManagerPublicationSourceError);
    }
  });
});
