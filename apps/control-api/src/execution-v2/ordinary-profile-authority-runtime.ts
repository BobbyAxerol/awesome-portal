import { isAbsolute, normalize } from "node:path";
import { exportJWK, importPKCS8, importSPKI, type KeyLike } from "jose";
import type { Pool } from "pg";
import { z } from "zod";
import type { ControlApiConfig } from "../config";
import { withTransaction, type CorePoolProfile } from "../db/pool";
import { CurrentHumanCandidate } from "./current-human-candidate";
import { CurrentHumanMutations } from "./current-human-mutations";
import { readNativeRuntimeReference } from "./native-core-runtime";
import { OrdinaryProfileAuthority } from "./ordinary-profile-authority";
import { ownerAnchorMatches, ownerTarget, physicalTargetMatches, type OwnerTarget } from "./owner-target";

/**
 * Private dual-gate composition loader for OrdinaryProfileAuthority.
 *
 * - Default OFF: `ordinaryProfileAuthorityRuntimeReference()` returns `undefined` unless both
 *   `CONTROL_API_ORDINARY_AUTHORITY_CONFIG_FILE` and `CONTROL_API_ORDINARY_AUTHORITY_CONFIG_SHA256`
 *   are supplied AND `FEATURE_EXECUTION_ORDINARY_PROFILE_AUTHORITY === "true"`.
 * - Fail-closed: partial/malformed env refs, wrong file modes/owners, non-compact JSON, invalid Ed25519
 *   keys, missing `elp210_candidate.authority`, or physical/owner target mismatch throw a sanitized
 *   `OrdinaryProfileAuthorityRuntimeError` (never exposing paths, keys, DSNs, or SQL details).
 */
export class OrdinaryProfileAuthorityRuntimeError extends Error {
  readonly code = "ORDINARY_PROFILE_AUTHORITY_RUNTIME_CONFIG_INVALID";
  constructor() {
    super("The private ordinary profile authority runtime configuration is not available.");
  }
}

const fail = (): never => {
  throw new OrdinaryProfileAuthorityRuntimeError();
};

export const ordinaryProfileAuthorityEnabled = (
  config: { FEATURE_EXECUTION_ORDINARY_PROFILE_AUTHORITY?: string },
): boolean => config.FEATURE_EXECUTION_ORDINARY_PROFILE_AUTHORITY === "true";

const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const text = z.string().min(1).max(256).refine((v) => !/[\u0000-\u001f\u007f]/u.test(v));
const filePath = z
  .string()
  .min(1)
  .max(4096)
  .refine((v) => isAbsolute(v) && normalize(v) === v && !/[\u0000-\u001f\u007f]/u.test(v));
const reference = z.object({ path: filePath, sha256: hash }).strict();
export type OrdinaryProfileAuthorityRuntimeReference = z.infer<typeof reference>;

const positive = z.number().int().positive().safe();
const boundedMs = positive.max(60_000);
const poolProfileSchema = z
  .object({
    max: positive.max(10),
    connectionTimeoutMillis: boundedMs,
    statement_timeout: boundedMs,
    query_timeout: boundedMs,
    idle_in_transaction_session_timeout: boundedMs,
  })
  .strict()
  .refine((p) => p.query_timeout > p.statement_timeout);

export const ordinaryProfileAuthorityRuntimeManifest = z
  .object({
    schema_version: z.literal("portal.execution.ordinary-profile-authority-runtime.v1"),
    pool_profile: poolProfileSchema,
    target: ownerTarget,
    human: z
      .object({
        issuer: text,
        audience: text,
        key_id: text,
        private_key_ref: reference,
      })
      .strict(),
    source: z
      .object({
        issuer: text,
        audience: text,
        key_id: text,
        public_key_ref: reference,
        workload_id: text,
      })
      .strict(),
    limits: z
      .object({
        ttl_ms: positive.min(1_000).max(60_000),
        maximum_unresolved: positive.max(128),
        maximum_retained: positive.max(4_096),
        maximum_intents: positive.max(4_096),
        maximum_recoveries_per_request: positive.max(16),
      })
      .strict()
      .refine((l) => l.maximum_retained >= l.maximum_unresolved),
  })
  .strict();

const CONFIG_BYTES = 65_536;
const KEY_BYTES = 16_384;

/** Opt-in env pair only; absent when both are unset, fail-closed on partial or malformed values. */
export function ordinaryProfileAuthorityRuntimeReference(
  env: NodeJS.ProcessEnv = process.env,
): OrdinaryProfileAuthorityRuntimeReference | undefined {
  const path = env.CONTROL_API_ORDINARY_AUTHORITY_CONFIG_FILE;
  const sha256 = env.CONTROL_API_ORDINARY_AUTHORITY_CONFIG_SHA256;
  if (path === undefined && sha256 === undefined) return undefined;
  try {
    return reference.parse({ path, sha256 });
  } catch {
    return fail();
  }
}

async function ed25519Key(pin: OrdinaryProfileAuthorityRuntimeReference, kind: "private" | "public"): Promise<KeyLike> {
  const bytes = await readNativeRuntimeReference(pin, KEY_BYTES);
  try {
    const pem = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const key = kind === "private" ? await importPKCS8(pem, "EdDSA") : await importSPKI(pem, "EdDSA");
    const jwk = await exportJWK(key);
    if (jwk.kty !== "OKP" || jwk.crv !== "Ed25519") return fail();
    if (kind === "private" && typeof jwk.d !== "string") return fail();
    if (kind === "public" && jwk.d !== undefined) return fail();
    return key;
  } finally {
    bytes.fill(0);
  }
}

export interface PreparedOrdinaryProfileAuthorityRuntime {
  readonly poolProfile: CorePoolProfile;
  readonly target: OwnerTarget;
  compose(pool: Pool): Promise<{
    readonly currentHumanMutations: CurrentHumanMutations;
    readonly ordinaryProfileAuthority: OrdinaryProfileAuthority;
  }>;
}

/** Loads and validates a hash-pinned OrdinaryProfileAuthority runtime manifest when its dual gate is enabled. */
export async function prepareOrdinaryProfileAuthorityRuntime(
  input: OrdinaryProfileAuthorityRuntimeReference,
  config: Pick<ControlApiConfig, "FEATURE_EXECUTION_ORDINARY_PROFILE_AUTHORITY">,
): Promise<PreparedOrdinaryProfileAuthorityRuntime> {
  if (!ordinaryProfileAuthorityEnabled(config)) return fail();
  try {
    const rawManifest = await readNativeRuntimeReference(reference.parse(input), CONFIG_BYTES);
    let parsed: z.infer<typeof ordinaryProfileAuthorityRuntimeManifest>;
    try {
      const decoded: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(rawManifest));
      if (!Buffer.from(JSON.stringify(decoded), "utf8").equals(rawManifest)) return fail();
      parsed = ordinaryProfileAuthorityRuntimeManifest.parse(decoded);
    } finally {
      rawManifest.fill(0);
    }

    const target = Object.freeze(structuredClone(parsed.target));
    const poolProfile = Object.freeze({ ...parsed.pool_profile });
    const humanKey = await ed25519Key(parsed.human.private_key_ref, "private");
    const sourceKey = await ed25519Key(parsed.source.public_key_ref, "public");

    return Object.freeze({
      poolProfile,
      target,
      async compose(pool: Pool) {
        try {
          const verified = await withTransaction(pool, async (client) => {
            const reg = (await client.query<{ reg: string | null }>(
              "SELECT to_regclass('elp210_candidate.authority')::text AS reg",
            )).rows[0];
            if (!reg?.reg) return false;
            return (await physicalTargetMatches(client, target)) && (await ownerAnchorMatches(client, target));
          });
          if (!verified) return fail();

          const candidate = await CurrentHumanCandidate.create(pool, {
            issuer: parsed.human.issuer,
            audience: parsed.human.audience,
            key_id: parsed.human.key_id,
            private_key: humanKey,
            source: {
              issuer: parsed.source.issuer,
              audience: parsed.source.audience,
              key_id: parsed.source.key_id,
              public_key: sourceKey,
              workload_id: parsed.source.workload_id,
            },
            limits: {
              ttl_ms: parsed.limits.ttl_ms,
              maximum_unresolved: parsed.limits.maximum_unresolved,
              maximum_retained: parsed.limits.maximum_retained,
            },
          });
          const currentHumanMutations = new CurrentHumanMutations(
            pool,
            candidate,
            { recover: async () => { throw new Error("ORDINARY_AUTHORITY_RECOVERY_NOT_COMMISSIONED"); } },
            {
              maximum_intents: parsed.limits.maximum_intents,
              maximum_recoveries_per_request: parsed.limits.maximum_recoveries_per_request,
            },
          );
          const ordinaryProfileAuthority = new OrdinaryProfileAuthority(pool, currentHumanMutations);
          return Object.freeze({ currentHumanMutations, ordinaryProfileAuthority });
        } catch {
          return fail();
        }
      },
    });
  } catch {
    return fail();
  }
}
