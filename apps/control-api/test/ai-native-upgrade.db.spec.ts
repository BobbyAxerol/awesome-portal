/**
 * S9-Q2 (DX-272, `G:1902`, `G:1908`), S10 update · migration proof on
 * disposable PostgreSQL databases: a fresh database up through the latest
 * migration in order, and a database stopped at 154, seeded with S7 rows
 * (session, turn, usage receipt, observation, rejected decision, retraction,
 * review attempt, compaction checkpoint with its TOOL and SUMMARY exposure
 * rows, capsule export), then upgraded with every later migration (155 …
 * latest: S8 155 / 156, S10 157 / 158).
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: the runner applies
 * every migration file once, in combined order, including the interleaved
 * Execution history and forward join; at 154 no later AI object exists; every S7 row
 * is the same (row digests per table, over `to_jsonb(row)` minus the columns a
 * later migration added, which must be NULL on every old row), the new tables
 * are empty, every S7 read (snapshot, activity, usage, exposures, profile,
 * review, compactions, capsule) answers the same body and ETag, no
 * constraint, trigger, index, function or grant of 145 … 154 is renamed,
 * dropped or redefined (only the listed new objects appear), and every
 * append-only guard still raises 55000. `-- Down` sections retain data by
 * design and are not executed (the runner only migrates up,
 * `src/cli/migrate.ts`). Uses named constraints only.
 *
 * S10: the seed runs the current code on a 154 schema, so it avoids the code
 * paths that need 157 / 158 objects. The COMPACTION checkpoint and its
 * SUMMARY rows are built with the S7 pure builders of `context/compaction.ts`
 * (unchanged since ANX-07) and written through the S7 statements
 * (`insertCheckpoint`, `insertExposure` without `facts`) instead of a context
 * v1 send, whose planner now reads `view_selections` (157) and writes
 * `exposure_events.facts` (158). The one read that asks a 158 table at 154 is
 * the profile with the readout flag on; see `withoutMemoryV2`.
 */

import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { UnavailableBridge } from "../src/ai-native/bridge/port";
import { AiNativeCapsulesRepository } from "../src/ai-native/capsules/capsules.repository";
import { AiNativeCapsulesService } from "../src/ai-native/capsules/capsules.service";
import { AiNativeClock } from "../src/ai-native/clock";
import { canonicalJson, sha256Digest } from "../src/ai-native/context/canonical";
import { buildCompaction, summaryExposureRows } from "../src/ai-native/context/compaction";
import { AiNativeContextRepository } from "../src/ai-native/context/context.repository";
import { AiNativeContextService } from "../src/ai-native/context/context.service";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { newAiNativeId } from "../src/ai-native/ids";
import type { AiNativeReviewEvidenceRead } from "../src/ai-native/memory/memory.contract";
import type { AiNativeFindingCheckPort } from "../src/ai-native/memory/memory.ports";
import { AiNativeMemoryRepository } from "../src/ai-native/memory/memory.repository";
import { AiNativeReviewsService } from "../src/ai-native/memory/reviews.service";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { AiNativeExposureService } from "../src/ai-native/profile/exposure.service";
import { AiNativeProfileRepository, type AiNativeProfileStore, type AiNativeProfileTx } from "../src/ai-native/profile/profile.repository";
import { AiNativeProfileService } from "../src/ai-native/profile/profile.service";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { ExposureRow } from "../src/ai-native/session.store";
import { migrateTestDatabase } from "./harness";

/**
 * node-pg-migrate's declarations sit behind conditional exports the CommonJS
 * resolver of this package cannot read (`test/harness.ts:1` fails `tsc` on
 * that import); the narrow local shape of `src/cli/migrate.ts` is used instead.
 */
type MigrateRunner = (options: { databaseUrl: string; dir: string; direction: "up"; migrationsTable: string; count: number; noLock: boolean;
  log: (line: string) => void }) => Promise<unknown>;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const migrate = (require("node-pg-migrate") as { runner: MigrateRunner }).runner;

const baseUrl = process.env.TEST_DATABASE_URL;
const suffix = randomUUID().replaceAll("-", "");
const freshName = `portal_ainative_upfresh_${suffix}`;
const upgradeName = `portal_ainative_up154_${suffix}`;
const MIGRATIONS_DIR = join(__dirname, "..", "migrations");
/** The runner's own order (node-pg-migrate `compareMigrationFileNames`): numeric prefix, then a numeric, punctuation-blind locale compare. */
const runnerOrder = (a: string, b: string) => Number(a.split("_")[0]) - Number(b.split("_")[0])
  || a.localeCompare(b, undefined, { usage: "sort", numeric: true, sensitivity: "variant", ignorePunctuation: true });
const MIGRATION_FILES = readdirSync(MIGRATIONS_DIR).filter((name) => /\.(sql|js)$/.test(name)).sort(runnerOrder);
const MIGRATION_NAMES = MIGRATION_FILES.map((name) => name.replace(/\.(sql|js)$/, ""));
// S10-B2 appends 157…159 (B1/B2/C1); integration retains the AI subsequence
// alongside the independent Execution migrations with the same numeric prefixes.
// S11: appends 159…16x (B1 159, B3 160, B4 161, B5 162; S11-C1 163; S11-F1 167; 165 left unused so a database at 166 still accepts it); the regex takes the 16x files too.
// S11-K3: 170 (tighter guards) is the first 17x file; the regex takes 17x too. S12-P2B: 180 (user preferences) is the first 18x file; S12-P12: 181 (storage_ref CHECK).
// A3 closeout: 19x files, in number order: A3-D 193 (preflight refusal receipts, F41), A3-E 195 (authority binding) and 196 (analysis
// budget ref), A3-G 198 (the Journey v6 pin of the AI Native Loop cards); the regex takes 19x too.
// A3 wave 2: 20x files; W2A 201 (`compute_places`, the bounded place of a HEAVY Research job, U-R4), W2D 204 (the experiment full verifications); A4-D 206 (source T205; the worker claim fence); the regex takes 20x too.
const AI_NATIVE_NAMES = MIGRATION_NAMES.filter((name) => /^1723680000(14[5-9]|15[0-9]|16[0-9]|17[0-9]|18[0-9]|19[0-9]|20[0-9])_ai-native-/.test(name));
const UPTO_154 = MIGRATION_NAMES.indexOf("1723680000154_ai-native-context-v1") + 1;
/**
 * Objects the migrations after 154 add (absent at 154, present after). A new
 * migration with a new object must extend these lists, or the catalog test
 * names it.
 */
const S8_TABLES = ["provider_attempt_bindings", "egress_consents", "egress_consent_revocations", "session_provider_preferences", "usage_receipt_facts"] as const;
const S8_FUNCTIONS = ["provider_binding_target_guard", "egress_revocation_target_guard", "provider_preference_target_guard"] as const;
/** 157 (S10-B1, live state) and 158 (S10-B2, memory v2). */
const S10_TABLES = ["reuse_verification_order", "view_selections", "record_acceptances", "profile_core_entries", "profile_core_revisions", "lexical_observed_terms"] as const;
const S10_FUNCTIONS = ["view_selections_target_guard", "memory_v2_target_guard"] as const;
/** S11-B3 (160, worker runtime): the durable cancel requests (F14-04) and the run status projection (F14-05). */
const S11_B3_TABLES = ["analysis_cancel_requests", "run_status_observations"] as const;
const S11_B3_FUNCTIONS = ["worker_runtime_target_guard"] as const;
/** S11-B4: 161 (branches, evaluation scopes, capsule imports). */
const S11_B4_TABLES = ["branches", "evaluation_scopes", "capsule_imports"] as const;
const S11_B4_FUNCTIONS = ["branch_scope_target_guard"] as const;
/** S11-B5: 162 (the consented batch continuation, BR-76). */
const S11_B5_TABLES = ["batch_continuations"] as const;
const S11_B5_FUNCTIONS = ["batch_continuation_target_guard"] as const;
/** S11-C1: 163 (the owner-role retention job of superseded lexical builds, BR-24); no table, no grant, no object on 146 changed. */
const S11_C1_FUNCTIONS = ["prune_superseded_lexical_builds"] as const;
/** S11-C2: 164 (the shared provider capability cache invalidations, F11-07 / BR-100); no new function (the existing append-only guard). */
const S11_C2_TABLES = ["provider_cache_invalidations"] as const;
/** S11-F1: 167 (the session brief revisions, 01 Edit brief). */
const S11_F1_TABLES = ["session_briefs"] as const;
const S11_F1_FUNCTIONS = ["session_brief_target_guard"] as const;
/** S12-P2A: 171 (STEER notes, the batch runner's instances and leases). */
const S12_P2A_TABLES = ["task_steer_notes", "batch_runner_instances", "batch_runner_leases"] as const;
const S12_P2A_FUNCTIONS = ["task_steer_note_delivery_guard", "batch_runner_lease_target_guard"] as const;
/** S12-P2B: 180 (the actor's own user preference revisions, A2 §13.7). */
const S12_P2B_TABLES = ["user_preference_revisions"] as const;
const S12_P2B_FUNCTIONS = ["user_preference_target_guard"] as const;
/** A3-D: 193 (the native preflight refusal receipts, F41). */
const A3D_TABLES = ["preflight_refusals"] as const;
const A3D_FUNCTIONS = ["preflight_refusals_target_guard"] as const;
/** W2A: 201 (the bounded place of a HEAVY Research job the shared compute occupancy refused; refs-only job id, no guard function). */
const W2A_TABLES = ["compute_places"] as const;
/** A3 W2D: 204 (the full verification an experiment records for the run its probe linked). */
const A3W2D_TABLES = ["experiment_full_verifications"] as const;
const A3W2D_FUNCTIONS = ["experiment_full_verifications_target_guard"] as const;
/** A4-D: 206 (source T205; the claim fence of the separate analysis worker replicas, QA-07). */
const A4D_TABLES = ["analysis_worker_fences"] as const;
const A4D_FUNCTIONS = ["analysis_worker_fence_guard"] as const;
const NEW_TABLES: readonly string[] = [...S8_TABLES, ...S10_TABLES, ...S11_B3_TABLES, ...S11_B4_TABLES, ...S11_B5_TABLES, ...S11_C2_TABLES,
  ...S11_F1_TABLES, ...S12_P2A_TABLES, ...S12_P2B_TABLES, ...A3D_TABLES, ...W2A_TABLES, ...A3W2D_TABLES, ...A4D_TABLES]; // S11-B3, S11-B4, S11-B5, S11-C2, S11-F1, S12-P2A, S12-P2B, A3-D, W2A, A3 W2D, A4-D
/** S11-K3: 170 (C-L11, tighter target guards on branches / evaluation_scopes / provider_cache_invalidations; new triggers on 161 / 164 tables only). */
const S11_K3_FUNCTIONS = ["branch_scope_tight_guard", "provider_invalidation_target_guard"] as const;
const NEW_FUNCTIONS: readonly string[] = [...S8_FUNCTIONS, ...S10_FUNCTIONS, ...S11_B3_FUNCTIONS, ...S11_B4_FUNCTIONS, ...S11_B5_FUNCTIONS,
  ...S11_C1_FUNCTIONS, ...S11_F1_FUNCTIONS, ...S11_K3_FUNCTIONS, ...S12_P2A_FUNCTIONS, ...S12_P2B_FUNCTIONS, ...A3D_FUNCTIONS, ...A3W2D_FUNCTIONS, ...A4D_FUNCTIONS]; // S11-B3, S11-B4, S11-B5, S11-C1, S11-F1, S11-K3, S12-P2A, S12-P2B, A3 W2D, A4-D
/** 158 on an existing table: the nullable `exposure_events.facts`, its named CHECK and the PROMPT-once unique index. */
const NEW_COLUMNS: Readonly<Record<string, readonly string[]>> = { exposure_events: ["facts"], /* S11-B1 (159) */ draft_revisions: ["contract_summary"],
  /* S11-B3 (160, F14-01) */ artifact_manifests: ["rows_dropped"], /* S11-K2 (169), S12-P2A (171) */ interactions: ["expired_at", "expiry_reason", "cancelled_at", "cancelled_by"],
  /* A3-E (195) */ turn_attempts: ["authority_binding"], /* A3-E (196) */ analyses: ["budget_ref", "budget_basis"] };
const NEW_ON_EXISTING = ["constraint ai_native.exposure_events exposure_events_facts_shape_check ", "index ai_native_exposure_events_prompt_once_idx ",
  // S11-B1 (159): the named CHECK of `draft_revisions.contract_summary` and the purpose-named replacement of the 149 origin_kind column CHECK.
  "constraint ai_native.draft_revisions draft_revisions_contract_summary_shape_check ", "constraint ai_native.drafts drafts_origin_kind_shape_check ",
  /* S11-B3 (160, F14-01) */ "constraint ai_native.artifact_manifests artifact_manifests_rows_dropped_shape_check ",
  /* S11-B4: 161 keyset index of the capsule list on the existing capsule_exports. */ "index ai_native_capsule_exports_session_idx ",
  /* S11-C4 (166): the fair-share tie-break index on the existing resource_reservations. */ "index ai_native_resource_reservations_acquired_idx ",
  /* S11-K2 (169): the widened status CHECK, the expiry columns' CHECKs and the sweep index on the existing interactions. */
  /* S12-P2A (171): v2 gave way to interactions_status_v3_check (every v2 value plus CANCELLED). */
  "constraint ai_native.interactions interactions_status_v3_check ", "constraint ai_native.interactions interactions_expiry_reason_check ",
  "constraint ai_native.interactions interactions_expiry_shape_check ", "index ai_native_interactions_expirable_idx ",
  /* S12-P2A (171): the cancel columns' CHECKs on interactions, the widened checkpoint kind CHECK (+ CONTROL). */
  "constraint ai_native.interactions interactions_cancel_shape_check ", "constraint ai_native.interactions interactions_cancelled_by_check ",
  "constraint ai_native.checkpoints checkpoints_kind_v2_check ",
  /* S12-P12 (181): the storage_ref CHECK without a repetition bound past PostgreSQL's 255 (DX-359). */
  "constraint ai_native.artifact_manifests artifact_manifests_storage_ref_shape_check ",
  /* A3-E (195): the attempt binding's shape CHECK; (196) the analysis budget ref / basis CHECKs (both nullable columns). */
  "constraint ai_native.turn_attempts turn_attempts_authority_binding_shape_check ",
  "constraint ai_native.analyses analyses_budget_ref_shape_check ", "constraint ai_native.analyses analyses_budget_basis_shape_check ",
  "constraint ai_native.analyses analyses_budget_pinned_together_check "] as const;
/* S11-B1 (159, DX-S11-B1-3): the one 145…154 object replaced, not dropped in effect: the 149 inline CHECK `drafts_origin_kind_check` gives way to
   `drafts_origin_kind_shape_check`, which admits every value it admitted plus ANALYSIS (BR-115). */
const REPLACED_ON_EXISTING = ["constraint ai_native.drafts drafts_origin_kind_check ",
  /* S11-K2 (169): the 145 inline status CHECK gives way to interactions_status_v2_check (every old value plus EXPIRED). */
  "constraint ai_native.interactions interactions_status_check ",
  /* S12-P2A (171): the 145 inline kind CHECK gives way to checkpoints_kind_v2_check (every old value plus CONTROL). */
  "constraint ai_native.checkpoints checkpoints_kind_check ",
  /* S12-P12 (181): the 148 inline storage_ref CHECK (bound {0,511}, refused by PostgreSQL with 2201B on every non-null value) gives way to
     artifact_manifests_storage_ref_shape_check (the same rule, the length by char_length). */
  "constraint ai_native.artifact_manifests artifact_manifests_storage_ref_check "] as const;
/** Purpose-named CHECK / UNIQUE constraints of 155 … 158 (DX-192: never `<table>_<column>_check` for a table constraint). */
const NEW_NAMED_CONSTRAINTS = ["egress_consents_classes_shape_check", "exposure_events_facts_shape_check", "lexical_observed_terms_term_shape_check",
  "profile_core_entries_refs_shape_check", "profile_core_revisions_invariants_shape_check", "provider_attempt_bindings_consents_shape_check",
  "reuse_verification_order_seq_unique", "usage_receipt_facts_basis_shape_check", "usage_receipt_facts_buckets_shape_check", "view_selections_node_shape_check",
  "view_selections_seq_unique", /* S11-B1 (159) */ "draft_revisions_contract_summary_shape_check", "drafts_origin_kind_shape_check",
  /* S11-B3 (160) */ "artifact_manifests_rows_dropped_shape_check", "run_status_observations_status_shape_check", "run_status_observations_seq_unique",
  /* S11-B4 (161) */ "branches_lineage_shape_check", "branches_child_unique", "evaluation_scopes_seq_unique", "capsule_imports_refs_shape_check",
  /* S11-B5 (162) */ "batch_continuations_reason_shape_check", "batch_continuations_seq_unique",
  /* S11-C2 (164) */ "provider_cache_invalidations_attempt_shape_check",
  /* S11-F1 (167) */ "session_briefs_fields_not_blank_check", "session_briefs_seq_unique",
  /* S11-K2 (169; status v2 → v3 in 171) */ "interactions_status_v3_check", "interactions_expiry_shape_check",
  /* S12-P2A (171) */ "interactions_cancel_shape_check", "checkpoints_kind_v2_check", "task_steer_notes_delivery_shape_check",
  "batch_runner_instances_heartbeat_order_check", "batch_runner_leases_step_shape_check",
  /* S12-P12 (181) */ "artifact_manifests_storage_ref_shape_check", /* A3-D (193) */ "preflight_refusals_native_shape_check",
  /* A3-E (195, 196) */ "turn_attempts_authority_binding_shape_check", "batch_continuations_authority_binding_shape_check",
  "batch_continuations_authority_binding_start_check", "analyses_budget_ref_shape_check", "analyses_budget_basis_shape_check",
  "analyses_budget_pinned_together_check",
  /* A3 W2D (204) */ "experiment_full_verifications_run_unique", "experiment_full_verifications_not_self_check", "experiment_full_verifications_protocol_shape_check",
  /* A4-D (206, source T205) */ "analysis_worker_fences_writer_unique", "analysis_worker_fences_reason_shape_check"] as const;
const RUN = `rrun_${"9".repeat(32)}`;
const REV = `p13r1_${"b".repeat(64)}`;
const ALPHA = "a-upgrade-db";
let keySeq = 0;
const key = () => `upgrade-db-key-${String(++keySeq).padStart(6, "0")}`;

function databaseUrlFor(name: string): string {
  const url = new URL(baseUrl as string);
  url.pathname = `/${name}`;
  return url.toString();
}

async function seedUser(database: Pool, userId: string, workspaceId: string): Promise<void> {
  await database.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password)
    VALUES ($1, $1, $1, 'USER', 'ACTIVE', false)`, [userId]);
  await database.query("INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, $1, $2)", [workspaceId, userId]);
  await database.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER')", [workspaceId, userId]);
}

/** Steps 3 ms per read while seeding; `freeze()` pins it for the reads that are compared across the upgrade. */
class StepClock extends AiNativeClock {
  t = Date.now() + 60_000;
  frozen: number | null = null;
  override now(): number {
    if (this.frozen !== null) return this.frozen;
    this.t += 3;
    return this.t;
  }
}

/** The scope-only readiness read, scripted as in the S7 memory DB spec: the pinned run is AVAILABLE at one revision. */
const findings: AiNativeFindingCheckPort = {
  async checkValues() {
    return [];
  },
  async evidenceRead(_scope, runIds): Promise<AiNativeReviewEvidenceRead[]> {
    return runIds.map((runId) => ({ run_id: runId, revision: REV, readiness: "COMPLETE", availability_state: "AVAILABLE" }));
  },
};

async function runUp(databaseUrl: string, count: number): Promise<void> {
  await migrate({ databaseUrl, dir: MIGRATIONS_DIR, direction: "up", migrationsTable: "pgmigrations", count, noLock: true, log: () => {} });
}

async function appliedNames(database: Pool): Promise<string[]> {
  return (await database.query<{ name: string }>("SELECT name FROM pgmigrations ORDER BY id")).rows.map((row) => row.name);
}

async function aiNativeTables(database: Pool): Promise<string[]> {
  return (await database.query<{ table_name: string }>(`SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'ai_native' AND table_type = 'BASE TABLE'`)).rows.map((row) => row.table_name).sort();
}

/**
 * Row count and an order-independent digest per ai_native table, over
 * `to_jsonb(row)` minus the columns a later migration added (`NEW_COLUMNS`):
 * at 154 the key is absent and removing it is a no-op, after the upgrade it
 * is removed, so an old row digests the same unless an old column changed.
 * The added columns are checked to be NULL on every old row separately.
 */
async function rowDigests(database: Pool): Promise<Record<string, { rows: number; digest: string }>> {
  const out: Record<string, { rows: number; digest: string }> = {};
  for (const table of await aiNativeTables(database)) {
    const result = await database.query<{ rows: number; digest: string }>(`SELECT count(*)::int AS rows,
      md5(coalesce(string_agg((to_jsonb(t) - $1::text[])::text, E'\\n' ORDER BY (to_jsonb(t) - $1::text[])::text), '')) AS digest
      FROM ai_native."${table.replaceAll('"', '""')}" t`, [[...(NEW_COLUMNS[table] ?? [])]]);
    out[table] = result.rows[0];
  }
  return out;
}

/** Column names per ai_native table, in ordinal order. */
async function aiNativeColumns(database: Pool): Promise<Record<string, string[]>> {
  const result = await database.query<{ table_name: string; column_name: string }>(`SELECT table_name::text AS table_name, column_name::text AS column_name
    FROM information_schema.columns WHERE table_schema = 'ai_native' ORDER BY table_name, ordinal_position`);
  const out: Record<string, string[]> = {};
  for (const row of result.rows) (out[row.table_name] ??= []).push(row.column_name);
  return out;
}

/**
 * At 154 the migration 158 tables do not exist, and the current profile read
 * with the readout flag on asks them for the acceptances of the listed records
 * and the approved core (`profile.service.ts` `profile`: `acceptancesOf`,
 * `readCore`). For the read at 154 only, exactly those four statements answer
 * what the empty 158 tables answer after the upgrade ([] / null); every other
 * statement runs on the database. After the upgrade the read runs unwrapped
 * against the real (asserted empty) tables, so byte equality proves both that
 * the S7 rows read the same and that the new tables add nothing for them. The
 * readout-off profile read, which asks no 158 table, is compared unwrapped too.
 */
const EMPTY_MEMORY_V2: Pick<AiNativeProfileTx, "acceptancesOf" | "currentCoreRevision" | "listCoreEntries" | "coreEntriesByIds"> = {
  acceptancesOf: async () => [],
  currentCoreRevision: async () => null,
  listCoreEntries: async () => [],
  coreEntriesByIds: async () => [],
};
function withoutMemoryV2(store: AiNativeProfileStore): AiNativeProfileStore {
  return {
    withActor: (scope, mode, work) => store.withActor(scope, mode, (tx) => work(new Proxy(tx, {
      get: (target, property, receiver) => (typeof property === "string" && Object.hasOwn(EMPTY_MEMORY_V2, property)
        ? EMPTY_MEMORY_V2[property as keyof typeof EMPTY_MEMORY_V2]
        : Reflect.get(target, property, receiver)),
    }))),
  };
}

/**
 * S12-P2A (171): the session store as the code at 154 knew it, without the STEER notes reads / writes. The S7 rows are written while
 * the database stands at 154, where `task_steer_notes` does not exist yet; `pendingSteerGuidance` / `markSteerNotesOf` treat an absent
 * method as "no notes table" (steer-notes.ts). Only the pre-upgrade send path and the review request (memory unit) use this wrapper.
 */
function withoutSteerNotes(store: AiNativeSessionRepository): AiNativeSessionRepository {
  const strip = (tx: object) => new Proxy(tx, {
    get: (target, property, receiver) => (property === "pendingSteerNotes" || property === "markSteerNotesDelivered"
      ? undefined : Reflect.get(target, property, receiver)),
  });
  return new Proxy(store, {
    get: (target, property, receiver) => {
      if (property === "withActor") return (scope: never, mode: never, work: (tx: never) => Promise<unknown>) => target.withActor(scope, mode, (tx) => work(strip(tx) as never));
      if (property === "withSystem") return (work: (tx: never) => Promise<unknown>) => target.withSystem((tx) => work(strip(tx) as never));
      // The memory unit composes the session statements on its own client (memory.repository.ts `tx(client)`).
      if (property === "tx") return (client: never) => strip((target as unknown as { tx: (client: never) => object }).tx(client));
      return Reflect.get(target, property, receiver);
    },
  });
}

/** Constraints, triggers, indexes, functions and runtime grants of the ai_native schema, one line each. */
async function catalog(database: Pool): Promise<string[]> {
  const lines: string[] = [];
  const constraints = await database.query<{ line: string }>(`SELECT 'constraint ' || conrelid::regclass::text || ' ' || conname::text || ' ' || contype::text || ' ' || pg_get_constraintdef(oid) AS line
    FROM pg_constraint WHERE connamespace = 'ai_native'::regnamespace`);
  const triggers = await database.query<{ line: string }>(`SELECT 'trigger ' || tgname::text || ' ' || pg_get_triggerdef(t.oid) AS line
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE c.relnamespace = 'ai_native'::regnamespace AND NOT t.tgisinternal`);
  const indexes = await database.query<{ line: string }>("SELECT 'index ' || indexname::text || ' ' || indexdef AS line FROM pg_indexes WHERE schemaname = 'ai_native'");
  const functions = await database.query<{ line: string }>(`SELECT 'function ' || proname::text || ' ' || md5(pg_get_functiondef(oid)) AS line
    FROM pg_proc WHERE pronamespace = 'ai_native'::regnamespace AND prokind = 'f'`);
  const grants = await database.query<{ line: string }>(`SELECT 'grant ' || grantee::text || ' ' || table_name::text || ' ' || privilege_type::text AS line
    FROM information_schema.role_table_grants WHERE table_schema = 'ai_native' AND grantee = 'portal_research_runtime'`);
  for (const result of [constraints, triggers, indexes, functions, grants]) lines.push(...result.rows.map((row) => row.line));
  return lines.sort();
}

/** True when a catalog line belongs to an object of 155 … 158: on one of their tables, a grant on one, one of their guard functions, or a listed 158 object on `exposure_events`. */
const isNewObject = (line: string) =>
  NEW_TABLES.some((table) => line.includes(`ai_native.${table} `) || line.startsWith(`grant portal_research_runtime ${table} `))
  || NEW_FUNCTIONS.some((fn) => line.startsWith(`function ${fn} `))
  || NEW_ON_EXISTING.some((prefix) => line.startsWith(prefix));

async function sqlState(promise: Promise<unknown>): Promise<string | undefined> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  return (caught as { code?: string } | null)?.code;
}

describe.skipIf(!baseUrl)("AI Native S9-Q2 · fresh database up through the latest migration in order (DX-272)", () => {
  let database: Pool;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${freshName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(freshName));
    database = new Pool({ connectionString: databaseUrlFor(freshName), max: 4 });
  }, 180_000);

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${freshName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("records every migration once in combined order, retaining the exact AI Native subsequence", async () => {
    expect(AI_NATIVE_NAMES.length).toBeGreaterThanOrEqual(12); // S10-B2: 145…156 plus the S10 files present
    expect(MIGRATION_NAMES.filter((name) => name.includes("_ai-native-"))).toEqual(AI_NATIVE_NAMES);
    const applied = await appliedNames(database);
    expect(applied).toEqual(MIGRATION_NAMES);
    expect([...applied].sort()).toEqual([...new Set(applied)].sort());
    const order = await database.query<{ name: string; run_on: Date }>("SELECT name, run_on FROM pgmigrations WHERE name = ANY($1::text[]) ORDER BY id", [AI_NATIVE_NAMES]);
    expect(order.rows.map((row) => row.name)).toEqual(AI_NATIVE_NAMES);
    for (let index = 1; index < order.rows.length; index += 1) {
      expect(order.rows[index].run_on.getTime()).toBeGreaterThanOrEqual(order.rows[index - 1].run_on.getTime());
    }
    const tables = await aiNativeTables(database);
    for (const table of NEW_TABLES) expect(tables, table).toContain(table);
  });
});

describe.skipIf(!baseUrl)("AI Native S9-Q2 · upgrade 154 → latest with S7 rows (DX-272)", () => {
  let database: Pool;
  let clock: StepClock;
  let sessionRepository: AiNativeSessionRepository;
  let sessions: AiNativeSessionService;
  let profiles: AiNativeProfileService;
  /** The same service over `withoutMemoryV2` (the read at 154 only), and the readout-off profile (asks no 158 table). */
  let profilesAt154: AiNativeProfileService;
  let profilesReadoutOff: AiNativeProfileService;
  let reviews: AiNativeReviewsService;
  let contexts: AiNativeContextService;
  let capsules: AiNativeCapsulesService;
  let exposures: AiNativeExposureService;
  const a = { actorUserId: "usr_upgrade_db_a" };
  const WS = "ws_upgrade_db_a";
  const config = {
    FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_REVIEWS: "true", AI_NATIVE_REVIEW_MAX_ATTEMPTS_PER_SCOPE: 3,
    FEATURE_AI_NATIVE_CONTEXT_V1: "true", AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS: 8, FEATURE_AI_NATIVE_CAPSULES: "true", AI_NATIVE_CAPSULE_MAX_REFS: 64,
  };
  const ids = { chat: "", review: "", reviewSession: "", compaction: "", capsule: "", capsuleSession: "" };
  let readAt: number | undefined;
  let before154: { digests: Record<string, { rows: number; digest: string }>; catalog: string[]; reads: Record<string, string>; tables: string[];
    columns: Record<string, string[]> };

  /** Twelve completed CHAT tasks older than any send (the S7 context DB spec seed); returns the 24 turns in order. */
  async function seedHistory(sessionId: string): Promise<Array<{ turn_id: string; task_id: string; role: "USER" | "AGENT" }>> {
    const turns: Array<{ turn_id: string; task_id: string; role: "USER" | "AGENT" }> = [];
    return sessionRepository.withSystem(async (tx) => {
      const context = (await tx.getContext(sessionId, 1))!;
      for (let index = 0; index < 12; index += 1) {
        const at = clock.t - 1_000_000 + index * 10;
        const taskId = newAiNativeId("tsk");
        await tx.insertTask({ task_id: taskId, session_id: sessionId, kind: "CHAT", state: "COMPLETED", state_reason: null,
          binding: { context_revision: 1, context_manifest_id: context.context_manifest_ref, mode: "ASK", pinned_refs: [] },
          created_by: a.actorUserId, created_at: at, updated_at: at, stopped_at: null });
        for (const [offset, role] of [[0, "USER"], [1, "AGENT"]] as const) {
          const turnId = newAiNativeId("trn");
          await tx.insertTurn({ turn_id: turnId, task_id: taskId, session_id: sessionId, role, client_message_id: role === "USER" ? `seed-${turnId}` : null,
            text: `${role} ${index} `.padEnd(2_000, "x"), context_manifest_ref: context.context_manifest_ref, status: "COMPLETED", created_at: at + offset, completed_at: at + offset });
          turns.push({ turn_id: turnId, task_id: taskId, role });
        }
      }
      return turns;
    });
  }

  /** Every S7 read the upgrade must leave byte for byte, at a frozen clock. */
  async function s7Reads(profileService: AiNativeProfileService): Promise<Record<string, string>> {
    // One instant for both reads, a second after the last seeded write.
    readAt ??= clock.t + 1_000;
    clock.frozen = readAt;
    try {
      const out: Record<string, string> = {};
      const put = (name: string, read: { body: unknown; etag?: string }) => {
        out[name] = JSON.stringify({ body: read.body, etag: read.etag ?? null });
      };
      put("chat.snapshot", await sessions.snapshot(a, ids.chat, null));
      put("chat.activity", await sessions.activity(a, ids.chat, { after_seq: 0, limit: 200 }));
      put("chat.usage", await sessions.usage(a, ids.chat));
      put("chat.exposures", await exposures.list(a, ids.chat, undefined));
      put("compaction.session.snapshot", await sessions.snapshot(a, ids.compaction, null));
      put("compaction.compactions", await contexts.compactions(a, ids.compaction, undefined));
      put("compaction.exposures", await exposures.list(a, ids.compaction, undefined));
      put("profile", await profileService.profile(a, WS, ALPHA, undefined));
      put("profile.readout_off", await profilesReadoutOff.profile(a, WS, ALPHA, undefined));
      put("review", await reviews.get(a, WS, ids.review));
      put("review.session.activity", await sessions.activity(a, ids.reviewSession, { after_seq: 0, limit: 200 }));
      put("capsule", await capsules.read(a, WS, ids.capsule));
      return out;
    } finally {
      clock.frozen = null;
    }
  }

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${upgradeName}`); } finally { await admin.end(); }
    expect(UPTO_154).toBeGreaterThan(12);
    await runUp(databaseUrlFor(upgradeName), UPTO_154);
    database = new Pool({ connectionString: databaseUrlFor(upgradeName), max: 8 });
    await seedUser(database, a.actorUserId, WS);
    clock = new StepClock();
    // The S7 wiring (no provider, usage v2 or materializer argument): the S8 code with the S8 flags off.
    sessionRepository = new AiNativeSessionRepository(database);
    const profileRepository = new AiNativeProfileRepository(database);
    const experimentsRepository = new AiNativeExperimentsRepository(database);
    const contextRepository = new AiNativeContextRepository(database, sessionRepository, profileRepository, experimentsRepository);
    const fanout = new AiNativeEventsFanout();
    const sessionRepositoryAt154 = withoutSteerNotes(sessionRepository);
    const gateway = new AgentGateway(sessionRepositoryAt154, new UnavailableBridge(), fanout, clock, new AiNativeToolExecutor(null));
    const worker = new AiNativeTurnWorker(sessionRepositoryAt154, gateway, clock, { FEATURE_AI_NATIVE: "false" });
    sessions = new AiNativeSessionService(sessionRepository, fanout, clock);
    const plainMessages = new AiNativeMessageService(sessionRepositoryAt154, fanout, clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "false" });
    profiles = new AiNativeProfileService(profileRepository, clock, undefined, config as never, findings);
    profilesAt154 = new AiNativeProfileService(withoutMemoryV2(profileRepository), clock, undefined, config as never, findings);
    profilesReadoutOff = new AiNativeProfileService(profileRepository, clock, undefined, { ...config, FEATURE_AI_NATIVE_READOUT: "false" } as never, findings);
    const memory = new AiNativeMemoryRepository(database, sessionRepositoryAt154, profileRepository, experimentsRepository);
    reviews = new AiNativeReviewsService(memory, clock, findings, null, null, config as never);
    contexts = new AiNativeContextService(contextRepository, clock, config as never);
    capsules = new AiNativeCapsulesService(new AiNativeCapsulesRepository(database, sessionRepository, profileRepository, experimentsRepository), clock, config as never);
    exposures = new AiNativeExposureService(sessionRepository, clock);

    /* S12-P21: send only kicks the worker, which ends the turn afterwards; the reads before the upgrade must not race it (a compaction snapshot moved from revision 2 to 3 between them). */
    const turnSettled = async (sessionId: string) => {
      for (let i = 0; i < 500; i += 1) {
        const open = await database.query("SELECT 1 FROM ai_native.tasks WHERE session_id = $1 AND state NOT IN ('STOPPED', 'COMPLETED', 'FAILED')", [sessionId]);
        if (open.rows.length === 0) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error(`turn of ${sessionId} did not settle`);
    };

    // Chat (145): a session, a sent turn, a usage receipt.
    const chat = await sessions.create(a, { workspace_id: WS, mode: "ASK", idempotency_key: key() }, WS);
    ids.chat = chat.session.session_id;
    const sent = await plainMessages.send(a, ids.chat, { client_message_id: key(), idempotency_key: key(), text: "hello before the upgrade", mode: "ASK", context_revision: 1 });
    await turnSettled(ids.chat);
    await sessionRepository.withSystem((tx) => tx.insertUsageReceipt({
      usage_id: newAiNativeId("usg"), attempt_id: sent.attempt.attempt_id, provider_request_ref: "preq_upgrade_1", receipt_ref: "rcpt_upgrade_1",
      usage_revision: 1, cumulative: true, final: true, ordinary_input_tokens: 10, cache_read_input_tokens: 0,
      cache_write_input_tokens: 0, output_tokens: 2, availability: "REPORTED", pricing_ref: null, raw_ref: null, created_at: clock.now(),
    }));
    // Profile (147, 153): an observation, a rejected decision, a retracted note.
    await profiles.createObservation(a, WS, { alpha_id: ALPHA, run_id: RUN, session_id: null, assertion: "kept across the upgrade", value: null, method: null,
      scope: { lane: "HISTORICAL", window: "w1", fold: null },
      refs: [{ operation_id: "researchEvidenceHubGetV1", ref: { run_id: RUN, lane: "HISTORICAL" }, receipt_read_at_utc_ms: 1_790_500_000_000 }] });
    const decision = await profiles.createDecision(a, WS, { alpha_id: ALPHA, decision: "PAUSE", rationale: "wait for evidence", refs: [], assessment_ids: [] });
    await profiles.rejectDecision(a, WS, decision.record_id, { reason: "edit instead", idempotency_key: key() });
    const note = await profiles.createObservation(a, WS, { alpha_id: ALPHA, run_id: RUN, session_id: null, assertion: "a duplicate note", value: null, method: null,
      scope: { lane: "HISTORICAL", window: "w1", fold: null },
      refs: [{ operation_id: "researchEvidenceHubGetV1", ref: { run_id: RUN, lane: "HISTORICAL" }, receipt_read_at_utc_ms: 1_790_500_000_000 }] });
    await profiles.retractRecord(a, WS, note.record_id, { reason: "duplicate", idempotency_key: key() });
    // Review (153): a review attempt on a BUILD session.
    const reviewSession = await sessions.create(a, { workspace_id: WS, mode: "BUILD", initial_context: { refs: [{ ref_kind: "ALPHA", ref: ALPHA }, { ref_kind: "RUN", ref: RUN }] },
      idempotency_key: key() }, WS);
    ids.reviewSession = reviewSession.session.session_id;
    ids.review = (await reviews.request(a, WS, { session_id: ids.reviewSession, scope: { run_ids: [RUN] }, idempotency_key: key() })).review_id;
    // Context v1 (154): history with one TOOL exposure, a send, then the COMPACTION checkpoint and SUMMARY rows that S7 commits with that send.
    // Built with the S7 pure builders and written through the S7 statements (see the file header): no 157 / 158 object is read or written.
    const compaction = await sessions.create(a, { workspace_id: WS, mode: "ASK", idempotency_key: key() }, WS);
    ids.compaction = compaction.session.session_id;
    const history = await seedHistory(ids.compaction);
    const tool: ExposureRow = { exposure_id: newAiNativeId("exp"), workspace_id: WS, session_id: ids.compaction, task_id: history[1].task_id, turn_id: history[1].turn_id,
      tool_call_id: "tc_upgrade_1", channel: "TOOL", operation_id: "researchEvidenceHubGetV1", group: "evidence_claims", source_kind: "FIXTURE", ref: { run_id: RUN },
      complete: true, truncated: false, lane_state: null, delivered_at_utc_ms: clock.t - 500_000, policy: "EXPOSED" };
    await sessionRepository.withSystem((tx) => tx.insertExposure(tool));
    const long = await plainMessages.send(a, ids.compaction, { client_message_id: key(), idempotency_key: key(), text: "long history", mode: "ASK", context_revision: 1 });
    const payload = buildCompaction({
      previous: null,
      coveredTurns: history.map((turn) => ({ turn_id: turn.turn_id, role: turn.role })),
      facts: { pinned_refs: [], experiment_ids: [], plan_revision_ids: [], approval_ids: [], command_ids: [], records: [], tool_checkpoints: [], exposures: [tool] },
      basis: { instruction_pack_digest: sha256Digest("upgrade-db instruction pack"), pins_digest: sha256Digest(canonicalJson([])) },
      reason: "THRESHOLD",
    });
    await turnSettled(ids.compaction);
    const compactedAt = clock.now();
    await sessionRepository.withSystem(async (tx) => {
      await tx.insertCheckpoint({ checkpoint_id: newAiNativeId("chk"), task_id: long.task.task_id, turn_id: long.attempt.turn_id, attempt_id: long.attempt.attempt_id,
        kind: "COMPACTION", tool_call_id: null, payload: payload as unknown as Record<string, unknown>, created_at: compactedAt });
      for (const row of summaryExposureRows({ payload, sources: [tool], session: { session_id: ids.compaction, workspace_id: WS }, task_id: long.task.task_id,
        turn_id: long.attempt.turn_id, deliveredAtUtcMs: compactedAt, newId: () => newAiNativeId("exp") })) await tx.insertExposure(row);
    });
    // Capsule (154): one refs-only export.
    const capsuleSession = await sessions.create(a, { workspace_id: WS, mode: "ASK", initial_context: { refs: [{ ref_kind: "RUN", ref: RUN }] }, idempotency_key: key() }, WS);
    ids.capsuleSession = capsuleSession.session.session_id;
    ids.capsule = (await capsules.create(a, WS, { session_id: ids.capsuleSession,
      selection: { alpha_id: ALPHA, experiment_ids: [], run_ids: [RUN], record_ids: [], include_decisions: false }, target: "WORKSPACE_DOWNLOAD", idempotency_key: key() })).capsule_id;

    // Reads first: a read that wrote would then show up as a changed digest at the second read, never as an upgrade change.
    const reads = await s7Reads(profilesAt154);
    before154 = { reads, digests: await rowDigests(database), catalog: await catalog(database), tables: await aiNativeTables(database), columns: await aiNativeColumns(database) };
    await runUp(databaseUrlFor(upgradeName), Infinity);
  }, 240_000);

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${upgradeName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("stopped at 154 without any later object; the upgrade applies exactly 155 … latest, in order", async () => {
    for (const table of NEW_TABLES) expect(before154.tables, table).not.toContain(table);
    expect(before154.catalog.filter((line) => NEW_FUNCTIONS.some((fn) => line.startsWith(`function ${fn} `)) || NEW_ON_EXISTING.some((prefix) => line.startsWith(prefix))))
      .toEqual([]);
    expect(before154.columns.exposure_events).not.toContain("facts");
    expect(before154.columns.draft_revisions).not.toContain("contract_summary"); // S11-B1 (159)
    const applied = await appliedNames(database);
    expect(applied).toEqual(MIGRATION_NAMES);
    const later = AI_NATIVE_NAMES.filter((name) => Number(name.split("_")[0]) > 1723680000154);
    expect(later.slice(0, 4).map((name) => name.split("_")[0])).toEqual(["1723680000155", "1723680000156", "1723680000157", "1723680000158"]);
    // Combined history also carries Execution migrations. Assert the complete
    // suffix AND the exact AI subsequence; neither domain may be omitted.
    expect(applied.slice(UPTO_154)).toEqual(MIGRATION_NAMES.slice(UPTO_154));
    expect(applied.slice(UPTO_154).filter((name) => AI_NATIVE_NAMES.includes(name))).toEqual(later);
    const tables = await aiNativeTables(database);
    expect(tables).toEqual([...before154.tables, ...NEW_TABLES].sort());
    // Old tables keep their columns in order; the only added column is the nullable `exposure_events.facts` (158).
    const columns = await aiNativeColumns(database);
    for (const [table, names] of Object.entries(before154.columns)) expect(columns[table], table).toEqual([...names, ...(NEW_COLUMNS[table] ?? [])]);
  });

  it("keeps every S7 row byte for byte (row count and digest per table, new columns NULL) and writes nothing into the new tables", async () => {
    const after = await rowDigests(database);
    const seeded = Object.entries(before154.digests).filter(([, value]) => value.rows > 0).map(([table]) => table);
    for (const table of ["sessions", "tasks", "turns", "turn_attempts", "events", "usage_receipts", "profile_records", "decision_states", "record_retractions",
      "review_attempts", "checkpoints", "capsule_exports", "exposure_events"]) {
      expect(seeded, `seeded ${table}`).toContain(table);
    }
    for (const [table, value] of Object.entries(before154.digests)) expect(after[table], table).toEqual(value);
    for (const table of NEW_TABLES) expect(after[table], table).toEqual({ rows: 0, digest: "d41d8cd98f00b204e9800998ecf8427e" });
    const filled = await database.query<{ n: number }>("SELECT count(*)::int AS n FROM ai_native.exposure_events WHERE facts IS NOT NULL");
    expect(filled.rows[0].n).toBe(0);
    // S11-B1 (159): no old revision claims a contract summary.
    const summarized = await database.query<{ n: number }>("SELECT count(*)::int AS n FROM ai_native.draft_revisions WHERE contract_summary IS NOT NULL");
    expect(summarized.rows[0].n).toBe(0);
    // S11-B3 (160): the new manifest column is NULL on every old row.
    const counted = await database.query<{ n: number }>("SELECT count(*)::int AS n FROM ai_native.artifact_manifests WHERE rows_dropped IS NOT NULL");
    expect(counted.rows[0].n).toBe(0);
  });

  it("answers every S7 read with the same body and ETag after the upgrade", async () => {
    // The profile now runs unwrapped against the real (empty) 158 tables; see `withoutMemoryV2`.
    const after = await s7Reads(profiles);
    expect(Object.keys(after)).toEqual(Object.keys(before154.reads));
    for (const [name, value] of Object.entries(before154.reads)) expect(after[name], name).toBe(value);
  });

  it("renames, drops or redefines no constraint, trigger, index, function or grant of 145…154; only the 155 … 158 objects are new", async () => {
    const after = await catalog(database);
    const missing = before154.catalog.filter((line) => !after.includes(line));
    // S11-B1 (159): only the listed replaced CHECK is gone, and its purpose-named replacement is present.
    expect(missing.filter((line) => !REPLACED_ON_EXISTING.some((prefix) => line.startsWith(prefix)))).toEqual([]);
    for (const prefix of REPLACED_ON_EXISTING) expect(missing.filter((line) => line.startsWith(prefix)), prefix).toHaveLength(before154.catalog.some((line) => line.startsWith(prefix)) ? 1 : 0);
    const added = after.filter((line) => !before154.catalog.includes(line));
    expect(added.length).toBeGreaterThan(0);
    expect(added.filter((line) => !isNewObject(line))).toEqual([]);
    for (const prefix of NEW_ON_EXISTING) expect(added.filter((line) => line.startsWith(prefix)), prefix).toHaveLength(1);
    for (const fn of NEW_FUNCTIONS) expect(added.filter((line) => line.startsWith(`function ${fn} `)), fn).toHaveLength(1);
    // DX-192 names of 155 … 158: purpose-named table constraints, never `<table>_<column>_check` for a table constraint.
    const named = await database.query<{ conname: string }>(`SELECT conname::text AS conname FROM pg_constraint WHERE connamespace = 'ai_native'::regnamespace
      AND conname = ANY($1::text[])`, [[...NEW_NAMED_CONSTRAINTS]]);
    expect(named.rows.map((row) => row.conname).sort()).toEqual([...NEW_NAMED_CONSTRAINTS].sort());
  });

  it("still raises 55000 from every append-only guard on the S7 rows after the upgrade", async () => {
    const guarded = await database.query<{ table_name: string; def: string }>(`SELECT c.relname AS table_name, pg_get_triggerdef(t.oid) AS def
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_proc p ON p.oid = t.tgfoid
      WHERE c.relnamespace = 'ai_native'::regnamespace AND NOT t.tgisinternal AND p.proname = 'prevent_append_only_mutation' ORDER BY c.relname`);
    const tested: string[] = [];
    for (const row of guarded.rows) {
      if (/\bWHEN\b/i.test(row.def) || !/\bDELETE\b/i.test(row.def)) continue;
      if ((before154.digests[row.table_name]?.rows ?? 0) === 0) continue;
      const table = `ai_native."${row.table_name.replaceAll('"', '""')}"`;
      const client = await database.connect();
      try {
        await client.query("BEGIN");
        const state = await sqlState(client.query(`DELETE FROM ${table} WHERE ctid = (SELECT ctid FROM ${table} LIMIT 1)`));
        await client.query("ROLLBACK");
        expect(state, `${row.table_name} DELETE`).toBe("55000");
      } finally {
        client.release();
      }
      tested.push(row.table_name);
    }
    for (const table of ["events", "usage_receipts", "record_retractions", "review_attempts", "capsule_exports"]) expect(tested, table).toContain(table);
    // The COMPACTION-only guard of 154 (WHEN old.kind = 'COMPACTION').
    const compaction = await database.query<{ checkpoint_id: string }>("SELECT checkpoint_id FROM ai_native.checkpoints WHERE kind = 'COMPACTION' LIMIT 1");
    expect(compaction.rows).toHaveLength(1);
    expect(await sqlState(database.query("UPDATE ai_native.checkpoints SET payload = '{}'::jsonb WHERE checkpoint_id = $1", [compaction.rows[0].checkpoint_id]))).toBe("55000");
    expect(await sqlState(database.query("DELETE FROM ai_native.checkpoints WHERE checkpoint_id = $1", [compaction.rows[0].checkpoint_id]))).toBe("55000");
    expect(await sqlState(database.query("UPDATE ai_native.usage_receipts SET output_tokens = 0"))).toBe("55000");
    expect(await sqlState(database.query("UPDATE ai_native.decision_states SET reason = 'changed' WHERE reason = 'edit instead'"))).toBe("55000");
  });
});
