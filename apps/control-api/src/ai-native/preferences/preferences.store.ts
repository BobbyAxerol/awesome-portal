/**
 * S12-P2B · storage of the user preference revisions (migration 180
 * `ai_native.user_preference_revisions`; DX-P2B-05).
 *
 * One append-only row per save: gapless `seq` per user (UNIQUE = the CAS of
 * two concurrent saves) and one row per `(user_id, idempotency_key)` (UNIQUE =
 * the replay key of a user, whatever workspace the save came from). The
 * values are the validated `AiNativeUserPreferenceValues` (jsonb), never a
 * grant. Rows are read only by the user they belong to.
 *
 * What it never does: update or delete a revision, read another user's rows,
 * decide authorization, or hold a PortalUser.
 */

import { Inject, Injectable } from "@nestjs/common";
import type { Pool, PoolClient } from "pg";

import { acquireResearchPoolClient, BoundedResearchReadAdmission } from "../../research/bounded-read";
import { RESEARCH_DB_RUNTIME_ROLE } from "../../research/contracts";
import { CONTROL_API_POOL } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import type { AiNativeUserPreferenceValues } from "./preferences.contract";

export const AI_NATIVE_PREFERENCES_STORE = Symbol("AI_NATIVE_PREFERENCES_STORE");

export interface UserPreferenceRevisionRow {
  revision_id: string;
  user_id: string;
  /** The workspace the save came from (the actor's Portal session workspace; audit only, never a key). */
  workspace_id: string;
  seq: number;
  values: AiNativeUserPreferenceValues;
  idempotency_key: string;
  request_digest: string;
  created_at_utc_ms: number;
}

export type PreferenceAppendResult = "APPENDED" | "SEQ_TAKEN" | "KEY_TAKEN";

export interface AiNativePreferencesStore {
  /** The newest revision of the user, or null when none was saved. */
  head(userId: string): Promise<UserPreferenceRevisionRow | null>;
  /** The revision of the user stored under this idempotency key, or null. */
  byKey(userId: string, idempotencyKey: string): Promise<UserPreferenceRevisionRow | null>;
  /** Append one revision; a taken seq or key writes nothing and says which. */
  append(row: UserPreferenceRevisionRow): Promise<PreferenceAppendResult>;
}

const clone = <T>(value: T): T => (value === null || value === undefined ? value : JSON.parse(JSON.stringify(value)) as T);

// ------------------------------------------------------------ memory fake

/** In-memory store with the migration 180 rules (gapless seq per user, one row per user + key, append-only). */
export class AiNativePreferencesMemoryStore implements AiNativePreferencesStore {
  rows: UserPreferenceRevisionRow[] = [];

  async head(userId: string): Promise<UserPreferenceRevisionRow | null> {
    return clone(this.rows.filter((row) => row.user_id === userId).sort((a, b) => b.seq - a.seq)[0] ?? null);
  }

  async byKey(userId: string, idempotencyKey: string): Promise<UserPreferenceRevisionRow | null> {
    return clone(this.rows.find((row) => row.user_id === userId && row.idempotency_key === idempotencyKey) ?? null);
  }

  async append(row: UserPreferenceRevisionRow): Promise<PreferenceAppendResult> {
    const own = this.rows.filter((item) => item.user_id === row.user_id);
    if (own.some((item) => item.idempotency_key === row.idempotency_key)) return "KEY_TAKEN";
    const top = own.reduce((max, item) => Math.max(max, item.seq), 0);
    if (row.seq !== top + 1) return "SEQ_TAKEN";
    this.rows.push(clone(row));
    return "APPENDED";
  }
}

// ------------------------------------------------------------- PostgreSQL

export const AI_NATIVE_PREFERENCES_DB_BUDGET = Object.freeze({
  maximumConcurrent: 2,
  maximumQueued: 16,
  queueWaitMs: 1_000,
  acquireTimeoutMs: 1_000,
  statementTimeoutMs: 2_000,
  lockTimeoutMs: 1_000,
  idleTransactionTimeoutMs: 5_000,
});

const TABLE = "ai_native.user_preference_revisions";

function fromDb(row: Record<string, unknown>): UserPreferenceRevisionRow {
  return {
    revision_id: String(row.revision_id),
    user_id: String(row.user_id),
    workspace_id: String(row.workspace_id),
    seq: Number(row.seq),
    values: (typeof row.preference_values === "string" ? JSON.parse(row.preference_values) : row.preference_values) as AiNativeUserPreferenceValues,
    idempotency_key: String(row.idempotency_key),
    request_digest: String(row.request_digest),
    created_at_utc_ms: Number(row.created_at_utc_ms),
  };
}

/**
 * PostgreSQL store over migration 180: one short transaction per call on the
 * shared Control API pool, its own bounded admission, the least-privilege
 * `portal_research_runtime` role (SELECT, INSERT) with statement / lock /
 * idle budgets. A taken seq or key (23505) is a typed result, never an error.
 */
@Injectable()
export class AiNativePreferencesRepository implements AiNativePreferencesStore {
  private readonly admission = new BoundedResearchReadAdmission({
    maximumActive: AI_NATIVE_PREFERENCES_DB_BUDGET.maximumConcurrent,
    maximumQueued: AI_NATIVE_PREFERENCES_DB_BUDGET.maximumQueued,
    waitTimeoutMs: AI_NATIVE_PREFERENCES_DB_BUDGET.queueWaitMs,
    unavailable: () => AiNativeError.unavailable("AI Native preference storage is saturated; retry shortly."),
  });

  constructor(@Inject(CONTROL_API_POOL) private readonly pool: Pool) {}

  head(userId: string): Promise<UserPreferenceRevisionRow | null> {
    return this.run("read", async (client) => {
      const { rows } = await client.query(`SELECT * FROM ${TABLE} WHERE user_id = $1 ORDER BY seq DESC LIMIT 1`, [userId]);
      return rows[0] ? fromDb(rows[0] as Record<string, unknown>) : null;
    });
  }

  byKey(userId: string, idempotencyKey: string): Promise<UserPreferenceRevisionRow | null> {
    return this.run("read", async (client) => {
      const { rows } = await client.query(`SELECT * FROM ${TABLE} WHERE user_id = $1 AND idempotency_key = $2`, [userId, idempotencyKey]);
      return rows[0] ? fromDb(rows[0] as Record<string, unknown>) : null;
    });
  }

  async append(row: UserPreferenceRevisionRow): Promise<PreferenceAppendResult> {
    try {
      await this.run("write", (client) => client.query(
        `INSERT INTO ${TABLE} (revision_id, user_id, workspace_id, seq, preference_values, idempotency_key, request_digest, created_at_utc_ms)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)`,
        [row.revision_id, row.user_id, row.workspace_id, row.seq, JSON.stringify(row.values), row.idempotency_key, row.request_digest, row.created_at_utc_ms],
      ));
      return "APPENDED";
    } catch (error) {
      const cause = (error as { cause?: { code?: unknown; constraint?: unknown } }).cause;
      if (cause?.code === "23505") return cause.constraint === "user_preference_revisions_key_unique" ? "KEY_TAKEN" : "SEQ_TAKEN";
      throw error;
    }
  }

  private async run<T>(mode: "read" | "write", work: (client: PoolClient) => Promise<T>): Promise<T> {
    const release = await this.admission.acquire();
    let client: PoolClient | undefined;
    let began = false;
    try {
      client = await acquireResearchPoolClient(this.pool.connect(), AI_NATIVE_PREFERENCES_DB_BUDGET.acquireTimeoutMs, () => AiNativeError.unavailable());
      await client.query(mode === "read" ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN ISOLATION LEVEL READ COMMITTED");
      began = true;
      try {
        await client.query(`SET LOCAL ROLE ${RESEARCH_DB_RUNTIME_ROLE}`);
      } catch {
        throw AiNativeError.unavailable("AI Native storage authority is not configured.");
      }
      await client.query("SELECT set_config('statement_timeout', $1, true)", [`${AI_NATIVE_PREFERENCES_DB_BUDGET.statementTimeoutMs}ms`]);
      await client.query("SELECT set_config('lock_timeout', $1, true)", [`${AI_NATIVE_PREFERENCES_DB_BUDGET.lockTimeoutMs}ms`]);
      await client.query("SELECT set_config('idle_in_transaction_session_timeout', $1, true)", [`${AI_NATIVE_PREFERENCES_DB_BUDGET.idleTransactionTimeoutMs}ms`]);
      const result = await work(client);
      await client.query("COMMIT");
      began = false;
      return result;
    } catch (error) {
      if (began && client) await client.query("ROLLBACK").catch(() => undefined);
      if (error instanceof AiNativeError) throw error;
      const typed = AiNativeError.unavailable("AI Native is temporarily unavailable; retry shortly.");
      (typed as Error & { cause?: unknown }).cause = error;
      throw typed;
    } finally {
      client?.release();
      release();
    }
  }
}
