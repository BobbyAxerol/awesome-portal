/**
 * Offline operator CLI for OrdinaryProfileAuthority schema/install and explicit
 * temporary dev-acceptance membership/disable lifecycle. Prints sanitized JSON only.
 */
import "reflect-metadata";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../config";
import { buildPool, withTransaction, type CorePoolProfile } from "../db/pool";
import { AdminService } from "../admin/admin.service";
import { AuthService } from "../auth/auth.service";
import { Argon2CredentialService } from "../auth/argon";
import { UsersRepository } from "../repos/users";
import { WorkspacesRepository } from "../repos/workspaces";
import { CURRENT_HUMAN_RESEARCH_SCHEMA_SHA256 } from "../execution-v2/current-human-schema";
import { readPinnedOrdinaryProfileInstall } from "../execution-v2/ordinary-profile-authority";
import {
  ordinaryProfileAuthorityRuntimeReference,
  prepareOrdinaryProfileAuthorityRuntime,
} from "../execution-v2/ordinary-profile-authority-runtime";
import { OrdinaryProfileAuthorityError } from "../execution-v2/ordinary-profile-authority.contract";
import { CurrentHumanLeaseError } from "../execution-v2/current-human-candidate";

const SCHEMA_POOL_PROFILE: CorePoolProfile = {
  max: 2,
  connectionTimeoutMillis: 2_000,
  statement_timeout: 15_000,
  query_timeout: 20_000,
  idle_in_transaction_session_timeout: 5_000,
};

class CliUsageError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

function parseFlags(argv: readonly string[], allowed: readonly string[]): { flags: Map<string, string>; bools: Set<string> } {
  const flags = new Map<string, string>();
  const bools = new Set<string>();
  const allowedSet = new Set(allowed);
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (!allowedSet.has(token)) throw new CliUsageError("ORDINARY_CLI_USAGE_INVALID");
    if (token === "--dry-run") {
      if (bools.has(token)) throw new CliUsageError("ORDINARY_CLI_USAGE_INVALID");
      bools.add(token);
      continue;
    }
    if (flags.has(token) || i + 1 >= argv.length) throw new CliUsageError("ORDINARY_CLI_USAGE_INVALID");
    flags.set(token, argv[++i]!);
  }
  return { flags, bools };
}

function resolveCandidateSql(): string {
  const candidates = [
    join(__dirname, "../../native-schema/current-human-candidate.sql"),
    join(__dirname, "../execution-v2/current-human-candidate.sql"),
  ];
  for (const path of candidates) {
    try {
      const source = readFileSync(path, "utf8");
      const sha = createHash("sha256").update(source, "utf8").digest("hex");
      if (sha !== CURRENT_HUMAN_RESEARCH_SCHEMA_SHA256) throw new CliUsageError("ORDINARY_SCHEMA_DIGEST_MISMATCH");
      return source;
    } catch (error) {
      if (error instanceof CliUsageError) throw error;
    }
  }
  throw new CliUsageError("ORDINARY_SCHEMA_SQL_UNAVAILABLE");
}

async function runSchema(): Promise<Record<string, unknown>> {
  const source = resolveCandidateSql();
  const prefix = source.indexOf("\nBEGIN;\n");
  if (prefix < 0 || !source.endsWith("\nCOMMIT;\n")) throw new CliUsageError("ORDINARY_SCHEMA_INPUT_INVALID");
  const body = source.slice(prefix + "\nBEGIN;\n".length, -"COMMIT;\n".length);
  const cfg = loadConfig();
  const pool = buildPool(cfg.DATABASE_URL, SCHEMA_POOL_PROFILE);
  try {
    return await withTransaction(pool, async (db) => {
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended('ordinary-profile-candidate-schema', 0))");
      const check = await db.query<{ ns: string | null; auth: string | null }>(
        "SELECT to_regnamespace('elp210_candidate')::text AS ns, to_regclass('elp210_candidate.authority')::text AS auth",
      );
      const row = check.rows[0];
      if (row?.ns && row?.auth) {
        return { ok: true, already_installed: true, schema_sha256: CURRENT_HUMAN_RESEARCH_SCHEMA_SHA256 };
      }
      if (Boolean(row?.ns) !== Boolean(row?.auth)) {
        throw new CliUsageError("ORDINARY_SCHEMA_PARTIAL_DRIFT");
      }
      const collision = await db.query(
        "SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('elp210_authority_guard','elp210_no_truncate') LIMIT 1",
      );
      if (collision.rowCount) throw new CliUsageError("ORDINARY_SCHEMA_TRIGGER_COLLISION");
      await db.query(body);
      const verified = await db.query<{ auth: string | null }>(
        "SELECT to_regclass('elp210_candidate.authority')::text AS auth",
      );
      if (!verified.rows[0]?.auth) throw new CliUsageError("ORDINARY_SCHEMA_INSTALL_INCOMPLETE");
      return { ok: true, already_installed: false, schema_sha256: CURRENT_HUMAN_RESEARCH_SCHEMA_SHA256 };
    });
  } finally {
    await pool.end();
  }
}

async function runInstall(argv: readonly string[]): Promise<Record<string, unknown>> {
  const { flags, bools } = parseFlags(argv, [
    "--config",
    "--config-sha256",
    "--artifact",
    "--artifact-sha256",
    "--not-before-ms",
    "--not-after-ms",
    "--dry-run",
  ]);
  const configPath = flags.get("--config");
  const configSha256 = flags.get("--config-sha256");
  const artifactPath = flags.get("--artifact");
  const artifactSha256 = flags.get("--artifact-sha256");
  const notBeforeRaw = flags.get("--not-before-ms");
  const notAfterRaw = flags.get("--not-after-ms");
  if (!configPath || !configSha256 || !artifactPath || !artifactSha256 || !notBeforeRaw || !notAfterRaw) {
    throw new CliUsageError("ORDINARY_CLI_USAGE_INVALID");
  }
  const notBeforeMs = Number(notBeforeRaw);
  const notAfterMs = Number(notAfterRaw);
  if (!Number.isSafeInteger(notBeforeMs) || !Number.isSafeInteger(notAfterMs)) {
    throw new CliUsageError("ORDINARY_CLI_USAGE_INVALID");
  }
  const runtime = await prepareOrdinaryProfileAuthorityRuntime(
    { path: configPath, sha256: configSha256 },
    { FEATURE_EXECUTION_ORDINARY_PROFILE_AUTHORITY: "true" },
  );
  const cfg = loadConfig();
  const pool = buildPool(cfg.DATABASE_URL, runtime.poolProfile);
  try {
    const { ordinaryProfileAuthority } = await runtime.compose(pool);
    const verified = await readPinnedOrdinaryProfileInstall({
      artifact_path: artifactPath,
      approved_sha256: artifactSha256,
      target: runtime.target,
      not_before_ms: notBeforeMs,
      not_after_ms: notAfterMs,
    });
    if (bools.has("--dry-run")) {
      return {
        ok: true,
        dry_run: true,
        workspace_id: runtime.target.workspace_id,
        artifact_sha256: artifactSha256,
      };
    }
    const receipt = await ordinaryProfileAuthority.install(verified);
    return { ok: true, dry_run: false, receipt };
  } finally {
    await pool.end();
  }
}

async function runWorkspaceMember(op: string | undefined, argv: readonly string[]): Promise<Record<string, unknown>> {
  if (op !== "add" && op !== "remove") throw new CliUsageError("ORDINARY_CLI_USAGE_INVALID");
  const { flags } = parseFlags(argv, ["--workspace", "--username"]);
  const workspaceId = flags.get("--workspace");
  const username = flags.get("--username");
  if (!workspaceId || !username) throw new CliUsageError("ORDINARY_CLI_USAGE_INVALID");
  const cfg = loadConfig();
  const pool = buildPool(cfg.DATABASE_URL, SCHEMA_POOL_PROFILE);
  try {
    return await withTransaction(pool, async (db) => {
      const users = new UsersRepository(db);
      const workspaces = new WorkspacesRepository(db);
      const user = await users.findByUsername(username);
      if (!user) throw new CliUsageError("ORDINARY_USER_NOT_FOUND");
      const ws = await db.query<{ owner_user_id: string }>(
        "SELECT owner_user_id FROM workspaces WHERE workspace_id = $1 FOR SHARE NOWAIT",
        [workspaceId],
      );
      if (ws.rowCount !== 1) throw new CliUsageError("ORDINARY_WORKSPACE_NOT_FOUND");
      if (op === "add") {
        const res = await workspaces.addMember(workspaceId, user.userId);
        return { ok: true, operation: "add", workspace_id: workspaceId, user_id: user.userId, changed: res.inserted };
      }
      if (ws.rows[0]!.owner_user_id === user.userId) {
        throw new CliUsageError("ORDINARY_WORKSPACE_OWNER_IMMUTABLE");
      }
      const res = await workspaces.removeMember(workspaceId, user.userId);
      return { ok: true, operation: "remove", workspace_id: workspaceId, user_id: user.userId, changed: res.removed };
    });
  } finally {
    await pool.end();
  }
}

async function runDisableUser(argv: readonly string[]): Promise<Record<string, unknown>> {
  const { flags } = parseFlags(argv, ["--username"]);
  const username = flags.get("--username");
  if (!username) throw new CliUsageError("ORDINARY_CLI_USAGE_INVALID");
  const cfg = loadConfig();
  const runtimeRef = ordinaryProfileAuthorityRuntimeReference();
  const runtime = runtimeRef
    ? await prepareOrdinaryProfileAuthorityRuntime(runtimeRef, { FEATURE_EXECUTION_ORDINARY_PROFILE_AUTHORITY: "true" })
    : undefined;
  const pool = buildPool(cfg.DATABASE_URL, runtime?.poolProfile ?? SCHEMA_POOL_PROFILE);
  try {
    const composed = runtime ? await runtime.compose(pool) : undefined;
    const users = new UsersRepository(pool);
    const user = await users.findByUsername(username);
    if (!user) throw new CliUsageError("ORDINARY_USER_NOT_FOUND");
    const auth = new AuthService(
      pool,
      cfg,
      new Argon2CredentialService({
        memoryKib: cfg.ARGON2_MEMORY_KIB,
        iterations: cfg.ARGON2_ITERATIONS,
        parallelism: cfg.ARGON2_PARALLELISM,
      }),
      composed?.currentHumanMutations,
    );
    const admin = new AdminService(pool, cfg, auth);
    await admin.disable(user.userId);
    return { ok: true, user_id: user.userId, status: "DISABLED" };
  } finally {
    await pool.end();
  }
}

export async function runOrdinaryCli(argv: readonly string[]): Promise<Record<string, unknown>> {
  const [command, ...rest] = argv;
  if (command === "schema" && rest.length === 0) return runSchema();
  if (command === "install") return runInstall(rest);
  if (command === "workspace-member") return runWorkspaceMember(rest[0], rest.slice(1));
  if (command === "disable-user") return runDisableUser(rest);
  throw new CliUsageError("ORDINARY_CLI_USAGE_INVALID");
}

function failureCode(error: unknown): string {
  if (error instanceof CliUsageError) return error.code;
  if (error instanceof OrdinaryProfileAuthorityError || error instanceof CurrentHumanLeaseError) return error.code;
  if (error && typeof error === "object" && "code" in error && typeof (error as { code?: unknown }).code === "string") {
    const code = (error as { code: string }).code;
    if (/^[A-Z0-9_]+$/.test(code)) return code;
  }
  return "ORDINARY_CLI_FAILED";
}

if (require.main === module) {
  void runOrdinaryCli(process.argv.slice(2)).then(
    (result) => {
      process.stdout.write(`${JSON.stringify(result)}\n`);
    },
    (error) => {
      process.stderr.write(`${JSON.stringify({ code: failureCode(error) })}\n`);
      process.exitCode = 1;
    },
  );
}
