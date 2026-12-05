import { createHash, randomUUID, X509Certificate } from "node:crypto";
import { isAbsolute, normalize } from "node:path";
import { createSecureContext } from "node:tls";
import { exportJWK, importPKCS8, SignJWT, type KeyLike } from "jose";
import type { Pool } from "pg";
import { z } from "zod";
import type { ControlApiConfig } from "../config";
import type { AccessTrustProvider } from "./access-trust";
import {
  EDGE_MANAGER_PUBLICATION_MAXIMUM_RESPONSE_BYTES,
  EDGE_MANAGER_PUBLICATION_WIRE_BYTES,
} from "./edge-manager-publication-contract";
import { EDGE_MANAGER_MAXIMUM_RESPONSE_BYTES } from "./edge-manager-read-contract";
import { createEdgeManagerReadPort, edgeManagerReadBootstrap, type EdgeManagerReadBootstrap } from "./edge-manager-read-client";
import { ManagerModelRepository } from "./manager-model.store";
import type { ManagerProfileRegistry } from "./manager-profile-registry";
import { isValidManagerFieldPolicyRef, type ManagerPublicationContext } from "./manager-publication-adapter";
import { createManagerPublicationSource, managerPublicationReadEnabled } from "./manager-publication-source";
import type { ManagerRuntimeInstallation, ManagerRuntimePartition } from "./manager-runtime";
import { readNativeRuntimeReference } from "./native-core-runtime";
import { loadPublicationCommissioning, type PublicationCommissioning } from "./publication-adapter";
import { EXECUTION_PUBLICATION_CATALOGUE } from "./publication-source.generated";

/**
 * S7 / EX-2 private composition loader for the S6 Manager publication carrier.
 *
 * - Default OFF: `managerPublicationRuntimeReference()` reads no file unless both
 *   `CONTROL_API_MANAGER_PUBLICATION_CONFIG_FILE` and `..._SHA256` are set AND
 *   `FEATURE_EXECUTION_MANAGER_PUBLICATION_READ === "true"`.
 * - Dual-gate fail-closed: mismatching flag/manifest, unpinned files, invalid PEMs,
 *   expired commissioning, or invalid JSON bytes throw a sanitized error (never
 *   surfacing a URL, credential, key material, or file path).
 * - Creates NO timer, socket, grant, or policy by itself; returns an explicit
 *   `ManagerRuntimeInstallation` passed into `AppModule.register`.
 */
export class ManagerPublicationRuntimeError extends Error {
  readonly code = "MANAGER_PUBLICATION_RUNTIME_CONFIG_INVALID";
  constructor() {
    super("The private Manager publication runtime configuration is not available.");
  }
}

const fail = (): never => {
  throw new ManagerPublicationRuntimeError();
};

const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const prefixedHash = z.string().regex(/^sha256:[a-f0-9]{64}$/u);
const text = z.string().min(1).max(256).refine((v) => !/[\u0000-\u001f\u007f]/u.test(v));
const profileIdSchema = z.string().regex(/^[A-Z0-9_]{3,128}$/u);
const filePath = z.string().min(1).max(4096).refine((v) => isAbsolute(v) && normalize(v) === v && !/[\u0000-\u001f\u007f]/u.test(v));
const reference = z.object({ path: filePath, sha256: hash }).strict();
export type ManagerPublicationRuntimeReference = z.infer<typeof reference>;

const positive = z.number().int().positive().safe();
const origin = z.string().max(2048).refine((value) => {
  try {
    const parsed = new URL(value);
    return /^https:\/\/[^/?#\\\s@]+\/?$(?![\s\S])/u.test(value) &&
      !parsed.username && !parsed.password && parsed.pathname === "/" && !parsed.search && !parsed.hash;
  } catch {
    return false;
  }
});

const scopeSchema = z.object({
  workspace_id: text,
  environment: z.enum(["paper", "sandbox", "live"]),
  profile_id: profileIdSchema,
}).strict();

const tlsSchema = z.object({
  ca_ref: reference,
  key_ref: reference,
  cert_ref: reference,
}).strict();

const boundsSchema = z.object({
  maximum_documents_per_tick: positive.max(32),
  maximum_document_bytes: positive.max(8 * 1024 * 1024),
  maximum_document_rows: positive.max(30_000),
  maximum_tick_ms: positive.max(300_000),
  source_timeout_ms: positive.max(60_000),
  transaction_timeout_ms: positive.max(60_000),
  lease_ttl_ms: positive.max(300_000),
}).strict();

const sealsSchema = z.object({
  catalogue_sha256: hash,
  profile_sha256: hash,
  field_policy_sha256: hash,
}).strict();

const approvalSchema = z.object({
  artifact_sha256: prefixedHash,
  adapter_id: text,
  approval_ref: text,
  approved_at_ms: z.number().int().nonnegative().safe(),
  valid_until_ms: positive,
}).strict();

const edgeSchema = z.object({
  origin,
  tls: tlsSchema,
  edge_leaf_sha256: prefixedHash,
  catalogue_sha256: prefixedHash.optional(),
  deadline_ms: positive.max(10_000),
  response_bytes: positive.max(2 * EDGE_MANAGER_MAXIMUM_RESPONSE_BYTES),
  publication_response_bytes: positive
    .min(EDGE_MANAGER_PUBLICATION_WIRE_BYTES)
    .max(EDGE_MANAGER_PUBLICATION_MAXIMUM_RESPONSE_BYTES)
    .optional(),
  max_inflight: positive.max(16),
  token: z.object({
    issuer: text,
    audience: text,
    key_id: text.refine((v) => Buffer.byteLength(v, "utf8") <= 128),
    private_key_ref: reference,
    ttl_seconds: positive.max(60),
  }).strict(),
}).strict();

const partitionSchema = z.object({
  scope: scopeSchema,
  commissioning_ref: reference,
  approval: approvalSchema,
  seals: sealsSchema,
  source_epoch: text,
  projection_generation: text,
  expected_wire_source_epoch: text.optional(),
  expected_wire_workspace_id: text.optional(),
  field_policy_ref: text.optional(),
  publication_ttl_ms: positive.max(86_400_000),
  maximum_age_ms: positive.max(86_400_000),
  bounds: boundsSchema,
  edge: edgeSchema,
}).strict();

const profileRegistrySchema = z.object({
  schema_version: z.literal("portal.manager-profile-registry.v1"),
  partitions: z.array(scopeSchema).min(1).max(4),
  aggregate_budget: z.object({
    maximum_documents_per_tick: positive.max(4 * 32),
    maximum_document_bytes_per_tick: positive.max(4 * 32 * 8 * 1024 * 1024),
    maximum_document_rows_per_tick: positive.max(4 * 32 * 30_000),
    maximum_tick_ms: positive.max(4 * 300_000),
    maximum_calculation_tasks_per_tick: z.number().int().min(0).max(4 * 32 * 128),
  }).strict(),
}).strict();

export const managerPublicationRuntimeManifest = z.object({
  schema_version: z.literal("portal.execution.manager-publication-runtime.v1"),
  cadence_ms: positive.min(1_000).max(300_000),
  maximum_publication_reads: positive.max(4),
  profile_registry: profileRegistrySchema.optional(),
  partitions: z.array(partitionSchema).min(1).max(4),
}).strict();

const commissioningProofsSchema = z.object({
  receipt_pins: z.object({
    source_read: text,
    transport_trust: text,
    privacy: text,
    field_policy: text,
  }).strict(),
});

const CONFIG_BYTES = 131_072;
const ARTIFACT_BYTES = 65_536;
const TLS_BYTES = 32_768;
const KEY_BYTES = 16_384;

export interface PreparedManagerPublicationRuntime {
  readonly cadence_ms: number;
  readonly maximum_publication_reads: number;
  readonly scopes: ReadonlyArray<Readonly<{ workspace_id: string; environment: "paper" | "sandbox" | "live"; profile_id: string }>>;
  installation(executionPool: Pool, trust: AccessTrustProvider): ManagerRuntimeInstallation;
}

/**
 * Opt-in env pair only; absent when both are unset, fail-closed on partial,
 * empty, relative, or malformed inputs.
 */
export function managerPublicationRuntimeReference(
  env: NodeJS.ProcessEnv = process.env,
): ManagerPublicationRuntimeReference | undefined {
  const selected = env.CONTROL_API_MANAGER_PUBLICATION_CONFIG_FILE;
  const sha256 = env.CONTROL_API_MANAGER_PUBLICATION_CONFIG_SHA256;
  if (selected === undefined && sha256 === undefined) return undefined;
  try {
    return reference.parse({ path: selected, sha256 });
  } catch {
    return fail();
  }
}

function certificates(bytes: Buffer): X509Certificate[] {
  const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const blocks = source.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/gu);
  if (!blocks?.length || blocks.length > 32 || blocks.join("").replace(/\s/gu, "") !== source.replace(/\s/gu, "")) {
    return fail();
  }
  const now = Date.now();
  return blocks.map((block) => {
    const cert = new X509Certificate(block);
    const before = Date.parse(cert.validFrom);
    const until = Date.parse(cert.validTo);
    if (!Number.isFinite(before) || !Number.isFinite(until) || now < before || now >= until) return fail();
    return cert;
  });
}

async function ed25519Key(pin: ManagerPublicationRuntimeReference): Promise<KeyLike> {
  const bytes = await readNativeRuntimeReference(pin, KEY_BYTES);
  try {
    const key = await importPKCS8(new TextDecoder("utf-8", { fatal: true }).decode(bytes), "EdDSA");
    const jwk = await exportJWK(key);
    if (jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || typeof jwk.d !== "string") return fail();
    return key;
  } finally {
    bytes.fill(0);
  }
}

interface HydratedPartition {
  readonly commissioning: PublicationCommissioning;
  readonly context: ManagerPublicationContext;
  readonly bootstrap: EdgeManagerReadBootstrap;
  readonly bounds: ManagerRuntimePartition["bounds"];
}

/**
 * Loads, hash-verifies, and hydrates a private Manager publication runtime manifest.
 * Strictly gated by `FEATURE_EXECUTION_MANAGER_PUBLICATION_READ === "true"`:
 * when the flag is off, refuses without opening any manifest, cert, or key file.
 */
export async function prepareManagerPublicationRuntime(
  input: ManagerPublicationRuntimeReference,
  config: Pick<ControlApiConfig, "FEATURE_EXECUTION_MANAGER_PUBLICATION_READ">,
  nowMs = Date.now(),
): Promise<PreparedManagerPublicationRuntime> {
  if (!managerPublicationReadEnabled(config)) return fail();
  const ephemeralBuffers: Buffer[] = [];
  const retainedTls: Buffer[] = [];
  let complete = false;
  try {
    const rawManifest = await readNativeRuntimeReference(reference.parse(input), CONFIG_BYTES);
    ephemeralBuffers.push(rawManifest);
    const decoded: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(rawManifest));
    if (!Buffer.from(JSON.stringify(decoded), "utf8").equals(rawManifest)) return fail();
    const parsed = managerPublicationRuntimeManifest.parse(decoded);

    const hydrateTls = async (pins: z.infer<typeof tlsSchema>) => {
      const readCopy = async (pin: ManagerPublicationRuntimeReference) => {
        const raw = await readNativeRuntimeReference(pin, TLS_BYTES);
        ephemeralBuffers.push(raw);
        const copy = Buffer.from(raw);
        retainedTls.push(copy);
        return copy;
      };
      const key = await readCopy(pins.key_ref);
      const cert = await readCopy(pins.cert_ref);
      const ca = await readCopy(pins.ca_ref);
      const chain = certificates(cert);
      const roots = certificates(ca);
      const leaf = chain[0]!;
      if (leaf.ca || roots.some((r) => !r.ca) || !leaf.keyUsage?.includes("1.3.6.1.5.5.7.3.2")) return fail();
      for (let i = 0; i < chain.length - 1; i++) {
        const child = chain[i]!;
        const issuer = chain[i + 1]!;
        if (!issuer.ca || !child.checkIssued(issuer) || !child.verify(issuer.publicKey)) return fail();
      }
      createSecureContext({ key, cert, ca, minVersion: "TLSv1.3", maxVersion: "TLSv1.3" });
      return { ca, key, cert };
    };

    const hydrated: HydratedPartition[] = [];
    for (const part of parsed.partitions) {
      const artifactBytes = await readNativeRuntimeReference(part.commissioning_ref, ARTIFACT_BYTES);
      ephemeralBuffers.push(artifactBytes);
      const commissioning = loadPublicationCommissioning(artifactBytes, part.approval, nowMs);
      const artifactJson = commissioningProofsSchema.parse(
        JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(artifactBytes)),
      );
      const tls = await hydrateTls(part.edge.tls);
      const signingKey = await ed25519Key(part.edge.token.private_key_ref);
      const tokenCfg = part.edge.token;
      const runtimeSessionId = `mgr-pub:${randomUUID()}`;
      const token_provider = async (): Promise<string> => {
        const nowSec = Math.floor(Date.now() / 1000);
        return new SignJWT({
          sid: runtimeSessionId,
          workspace_id: part.scope.workspace_id,
          roles: ["SERVICE"],
          scopes: ["execution.read"],
          resources: ["execution:manager-v2:read"],
          environment: part.scope.environment,
          profile_id: part.scope.profile_id,
          auth_time: nowSec,
          amr: ["mtls"],
        })
          .setProtectedHeader({ alg: "EdDSA", kid: tokenCfg.key_id, typ: "JWT" })
          .setIssuer(tokenCfg.issuer)
          .setAudience(tokenCfg.audience)
          .setSubject("svc:manager-publication-runtime")
          .setJti(randomUUID())
          .setIssuedAt(nowSec)
          .setNotBefore(nowSec)
          .setExpirationTime(nowSec + tokenCfg.ttl_seconds)
          .sign(signingKey);
      };

      const bootstrap = edgeManagerReadBootstrap({
        origin: part.edge.origin,
        tls,
        edge_leaf_sha256: part.edge.edge_leaf_sha256,
        profile_id: part.scope.profile_id,
        ...(part.edge.catalogue_sha256 === undefined ? {} : { catalogue_sha256: part.edge.catalogue_sha256 }),
        deadline_ms: part.edge.deadline_ms,
        response_bytes: part.edge.response_bytes,
        ...(part.edge.publication_response_bytes === undefined
          ? {}
          : { publication_response_bytes: part.edge.publication_response_bytes }),
        max_inflight: part.edge.max_inflight,
        token_provider,
        grants: { publication: true },
      });

      if (part.field_policy_ref !== undefined && !isValidManagerFieldPolicyRef(part.field_policy_ref, part.seals.field_policy_sha256)) {
        return fail();
      }
      const context: ManagerPublicationContext = Object.freeze({
        scope: Object.freeze({ ...part.scope }),
        seals: Object.freeze({ ...part.seals }),
        catalogue_digest: EXECUTION_PUBLICATION_CATALOGUE.source_catalogue_digest,
        source_epoch: part.source_epoch,
        projection_generation: part.projection_generation,
        ...(part.expected_wire_source_epoch === undefined
          ? {}
          : { expected_wire_source_epoch: part.expected_wire_source_epoch }),
        ...(part.expected_wire_workspace_id === undefined
          ? {}
          : { expected_wire_workspace_id: part.expected_wire_workspace_id }),
        ...(part.field_policy_ref === undefined
          ? {}
          : { field_policy_ref: part.field_policy_ref }),
        proofs: Object.freeze({ ...artifactJson.receipt_pins }),
        publication_ttl_ms: part.publication_ttl_ms,
        maximum_age_ms: part.maximum_age_ms,
      });

      hydrated.push({
        commissioning,
        context,
        bootstrap,
        bounds: Object.freeze({ ...part.bounds }),
      });
    }

    const scopes = Object.freeze(parsed.partitions.map((p) => Object.freeze({ ...p.scope })));
    const registry: ManagerProfileRegistry | undefined = parsed.profile_registry
      ? (Object.freeze(structuredClone(parsed.profile_registry)) as ManagerProfileRegistry)
      : undefined;

    complete = true;
    return Object.freeze({
      cadence_ms: parsed.cadence_ms,
      maximum_publication_reads: parsed.maximum_publication_reads,
      scopes,
      installation(executionPool: Pool, trust: AccessTrustProvider): ManagerRuntimeInstallation {
        const repository = new ManagerModelRepository(executionPool);
        const partitions: ManagerRuntimePartition[] = hydrated.map((item) => {
          const port = createEdgeManagerReadPort(item.bootstrap);
          const carrier = createManagerPublicationSource({
            enabled: true,
            context: item.context,
            port,
            repository,
          });
          return {
            scope: item.context.scope,
            commissioning: item.commissioning,
            source: carrier.source,
            publication: carrier.publication,
            bounds: item.bounds,
            ...(carrier.ordinary_domain === undefined ? {} : { ordinary_domain: carrier.ordinary_domain }),
          };
        });
        return Object.freeze({
          trust,
          partitions: Object.freeze(partitions),
          cadence_ms: parsed.cadence_ms,
          maximum_publication_reads: parsed.maximum_publication_reads,
          ...(registry === undefined ? {} : { profile_registry: registry }),
        });
      },
    });
  } catch {
    return fail();
  } finally {
    ephemeralBuffers.forEach((b) => b.fill(0));
    if (!complete) retainedTls.forEach((b) => b.fill(0));
  }
}

export function managerPublicationDigest(bytes: Uint8Array): string {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}
