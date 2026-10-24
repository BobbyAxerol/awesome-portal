/**
 * S10-B2 · migration 158 (exposure facts, the PROMPT once-index, record
 * acceptances, core entries / revisions, observed lexical terms) and the
 * S10-B2 paths on a disposable PostgreSQL database.
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: the four new tables are
 * append-only with SELECT/INSERT runtime grants and their guards; the named
 * shape CHECKs read from pg_constraint (no added table CHECK takes a
 * `<table>_<column>_check` name, DX-192); a context v1 send writes its PROMPT
 * rows with facts in the send transaction and a second PROMPT row for the same
 * (turn, source) is refused (23505); facts round-trip through the repository
 * and a malformed facts body is refused (23514); a user acceptance is one row
 * per record (23505), only of an AGENT PROPOSED observation or assessment
 * (23514) and never rewritten (55000); core revisions are a gapless CAS chain
 * (23505 on a reused seq, the service answers CORE_REVISION_CONFLICT) whose
 * entries must be of the right kind and alpha (23514); observed terms persist
 * once per (workspace, kind, term) and read back in order.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import { UnavailableBridge } from "../src/ai-native/bridge/port";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeContextPlanner } from "../src/ai-native/context/context-planner";
import { AiNativeContextRepository } from "../src/ai-native/context/context.repository";
import { AiNativeLexicalIndexRepository } from "../src/ai-native/context/readers/lexical-index";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import { AiNativeExperimentsRepository } from "../src/ai-native/experiments/experiments.repository";
import { AgentGateway } from "../src/ai-native/gateway/agent-gateway";
import { AiNativeToolExecutor } from "../src/ai-native/gateway/tools";
import { AiNativeTurnWorker } from "../src/ai-native/gateway/turn-worker";
import { newAiNativeId } from "../src/ai-native/ids";
import type { AiNativeFindingCheckPort } from "../src/ai-native/memory/memory.ports";
import { AiNativeMemoryRepository } from "../src/ai-native/memory/memory.repository";
import { AiNativeMemoryProposalsService } from "../src/ai-native/memory/proposals.service";
import { AiNativeMessageService } from "../src/ai-native/message.service";
import { exposureFactsOf } from "../src/ai-native/profile/exposure.service";
import { AiNativeProfileRepository } from "../src/ai-native/profile/profile.repository";
import { AiNativeProfileService } from "../src/ai-native/profile/profile.service";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import type { ExposureRow } from "../src/ai-native/session.store";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_s10_memory_${randomUUID().replaceAll("-", "")}`;
const RUN = `rrun_${"5".repeat(32)}`;
const ALPHA = "a-s10-memory-db";
const OTHER_ALPHA = "a-s10-memory-db-other";
const NEW_TABLES = ["record_acceptances", "profile_core_entries", "profile_core_revisions", "lexical_observed_terms"] as const;
let keySeq = 0;
const key = () => `s10-memory-db-${String(++keySeq).padStart(6, "0")}`;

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

class StepClock extends AiNativeClock {
  t = Date.now() + 60_000;
  override now(): number {
    this.t += 3;
    return this.t;
  }
}

async function sqlState(promise: Promise<unknown>): Promise<string | undefined> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  return (caught as { code?: string } | null)?.code;
}

const findings: AiNativeFindingCheckPort = {
  async checkValues() {
    return [];
  },
  async evidenceRead(_scope, runIds) {
    return runIds.map((runId) => ({ run_id: runId, revision: "p13r1_rev", readiness: "COMPLETE" as const, availability_state: "AVAILABLE" as const }));
  },
};

describe.skipIf(!baseUrl)("AI Native S10-B2 · memory, exposure and profile on disposable PostgreSQL (migration 158)", () => {
  let database: Pool;
  let sessionRepository: AiNativeSessionRepository;
  let sessions: AiNativeSessionService;
  let messages: AiNativeMessageService;
  let profiles: AiNativeProfileService;
  let proposals: AiNativeMemoryProposalsService;
  let lexical: AiNativeLexicalIndexRepository;
  let clock: StepClock;
  const a = { actorUserId: "usr_s10_memory_db_a" };
  const WS = "ws_s10_memory_db_a";
  const config = {
    FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_CONTEXT_V1: "true", FEATURE_AI_NATIVE_READOUT: "true", FEATURE_AI_NATIVE_REVIEWS: "true",
    FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true", AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS: 8,
  };

  /** A session pinned to ALPHA and RUN that persisted one evidence receipt of RUN (the S9 receipt the agent cites). */
  async function sessionWithReceipt(): Promise<string> {
    const created = await sessions.create(a, { workspace_id: WS, mode: "BUILD", initial_context: { refs: [{ ref_kind: "ALPHA", ref: ALPHA }, { ref_kind: "RUN", ref: RUN }] },
      idempotency_key: key() }, WS);
    const sessionId = created.session.session_id;
    const card = { kind: "READ_RECEIPT", operation_id: "researchEvidenceHubGetV1", group: "evidence_claims", source_kind: "FIXTURE", ref: { run_id: RUN, lane: "HISTORICAL" },
      read_at_utc_ms: clock.t - 10_000, complete: true, continuation: null, truncated: false };
    await sessionRepository.withSystem((tx) => tx.appendEvents(sessionId, [{ task_id: null, turn_id: null, attempt_id: null, type: "tool.call.completed",
      payload: { tool_call_id: `tc_${key()}`, name: "research.read_evidence_bundle", outcome: "SUCCEEDED", operation_receipt_ref: null, truncated: false, failure_code: null,
        summary: "evidence read", card } }], clock.now()));
    return sessionId;
  }

  async function agentObservation(sessionId: string): Promise<string> {
    const scope = { actorUserId: a.actorUserId, workspaceId: WS, sessionId, taskId: newAiNativeId("tsk"), taskKind: "CHAT" as const, turnId: newAiNativeId("trn"),
      pinnedRefs: [{ ref_kind: "ALPHA" as const, ref: ALPHA }, { ref_kind: "RUN" as const, ref: RUN }] };
    const written = await proposals.proposeObservation(scope, { alpha_id: ALPHA, observation: { assertion: "The breakout holds.", value: null, method: null,
      scope: { lane: "HISTORICAL", window: null, fold: null }, run_id: null,
      refs: [{ operation_id: "researchEvidenceHubGetV1", ref: { run_id: RUN, lane: "HISTORICAL" }, receipt_read_at_utc_ms: null }] } });
    return written.record_ids[0];
  }

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    await seedUser(database, a.actorUserId, WS);
    clock = new StepClock();
    sessionRepository = new AiNativeSessionRepository(database);
    const profileRepository = new AiNativeProfileRepository(database);
    const experimentsRepository = new AiNativeExperimentsRepository(database);
    const contextRepository = new AiNativeContextRepository(database, sessionRepository, profileRepository, experimentsRepository);
    const planner = new AiNativeContextPlanner(contextRepository, config as never);
    const fanout = new AiNativeEventsFanout();
    const gateway = new AgentGateway(sessionRepository, new UnavailableBridge(), fanout, clock, new AiNativeToolExecutor(null));
    const worker = new AiNativeTurnWorker(sessionRepository, gateway, clock, { FEATURE_AI_NATIVE: "false" });
    sessions = new AiNativeSessionService(sessionRepository, fanout, clock);
    messages = new AiNativeMessageService(sessionRepository, fanout, clock, gateway, worker, { FEATURE_AI_NATIVE_FIXTURE_BRIDGE: "false" }, null, planner);
    const memory = new AiNativeMemoryRepository(database, sessionRepository, profileRepository, experimentsRepository);
    profiles = new AiNativeProfileService(profileRepository, clock, undefined, config as never, findings);
    proposals = new AiNativeMemoryProposalsService(memory, clock, findings, config as never, null);
    lexical = new AiNativeLexicalIndexRepository(database);
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("applies migration 158: four append-only tables with SELECT/INSERT grants, the facts column, the PROMPT once-index and named shape CHECKs", async () => {
    for (const table of NEW_TABLES) {
      const shape = await database.query<Record<string, boolean>>(`
        SELECT
          to_regclass($1) IS NOT NULL AS present,
          EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = $2) AS append_only_guard,
          has_table_privilege('portal_research_runtime', $1, 'SELECT') AS can_select,
          has_table_privilege('portal_research_runtime', $1, 'INSERT') AS can_insert,
          has_table_privilege('portal_research_runtime', $1, 'UPDATE') AS can_update,
          has_table_privilege('portal_research_runtime', $1, 'DELETE') AS can_delete
      `, [`ai_native.${table}`, `ai_native_${table}_append_only_guard`]);
      expect(shape.rows[0], table).toEqual({ present: true, append_only_guard: true, can_select: true, can_insert: true, can_update: false, can_delete: false });
    }
    const guards = await database.query<{ tgname: string }>(`SELECT tgname FROM pg_trigger WHERE tgname LIKE 'ai_native_%_target_guard'
      AND tgrelid IN ('ai_native.record_acceptances'::regclass, 'ai_native.profile_core_entries'::regclass, 'ai_native.profile_core_revisions'::regclass) ORDER BY tgname`);
    expect(guards.rows.map((row) => row.tgname)).toEqual(["ai_native_profile_core_entries_target_guard", "ai_native_profile_core_revisions_target_guard",
      "ai_native_record_acceptances_target_guard"]);
    const named = await database.query<{ conname: string; relname: string; columns: number }>(`SELECT c.conname, t.relname, coalesce(array_length(c.conkey, 1), 0) AS columns
      FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
      WHERE c.connamespace = 'ai_native'::regnamespace AND c.contype = 'c' AND c.conname LIKE '%_shape_check'
        AND t.relname IN ('exposure_events', 'profile_core_entries', 'profile_core_revisions', 'lexical_observed_terms') ORDER BY c.conname`);
    expect(named.rows.map((row) => row.conname)).toEqual(expect.arrayContaining(["exposure_events_facts_shape_check", "lexical_observed_terms_term_shape_check",
      "profile_core_entries_refs_shape_check", "profile_core_revisions_invariants_shape_check"]));
    // DX-192: a column CHECK keeps <table>_<column>_check; no multi-column (table) CHECK of these tables takes that form.
    const table = await database.query<{ conname: string; relname: string; columns: string[] }>(`SELECT c.conname, t.relname,
        array(SELECT a.attname FROM pg_attribute a WHERE a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey) ORDER BY a.attnum)::text[] AS columns
      FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
      WHERE c.connamespace = 'ai_native'::regnamespace AND c.contype = 'c'
        AND t.relname IN ('record_acceptances', 'profile_core_entries', 'profile_core_revisions', 'lexical_observed_terms')`);
    for (const row of table.rows) {
      if (row.columns.length !== 1) expect(row.conname, row.relname).toMatch(/_shape_check$/);
      if (row.conname.endsWith("_shape_check")) continue;
      expect(row.conname).toBe(`${row.relname}_${row.columns[0]}_check`);
    }
    const column = await database.query<{ data_type: string; is_nullable: string }>(`SELECT data_type, is_nullable FROM information_schema.columns
      WHERE table_schema = 'ai_native' AND table_name = 'exposure_events' AND column_name = 'facts'`);
    expect(column.rows).toEqual([{ data_type: "jsonb", is_nullable: "YES" }]);
    const index = await database.query<{ indexdef: string }>("SELECT indexdef FROM pg_indexes WHERE schemaname = 'ai_native' AND indexname = 'ai_native_exposure_events_prompt_once_idx'");
    expect(index.rows[0]?.indexdef).toMatch(/UNIQUE INDEX .*\(turn_id, operation_id, "group", md5\(\(ref\)::text\)\) WHERE \(+channel = 'PROMPT'::text\) AND \(turn_id IS NOT NULL\)+/);
  });

  it("a context v1 send writes its PROMPT rows with facts in the send transaction; the same (turn, source) twice is 23505; facts round-trip and are shape-checked", async () => {
    const sessionId = await sessionWithReceipt();
    const sent = await messages.send(a, sessionId, { client_message_id: key(), idempotency_key: key(), text: "what changed?", mode: "BUILD",
      context_revision: (await sessions.snapshot(a, sessionId, null)).body.context.revision });
    const prompt = await database.query<ExposureRow & { facts: Record<string, unknown> | null }>(
      "SELECT * FROM ai_native.exposure_events WHERE session_id = $1 AND channel = 'PROMPT' ORDER BY \"group\"", [sessionId]);
    expect(prompt.rows.map((row) => [row.group, row.ref, row.turn_id, row.policy, row.operation_id])).toEqual([
      ["alpha_source_version", { alpha_id: ALPHA }, sent.attempt.turn_id, "EXPOSURE_REQUIRES_REVIEW", "aiNativeSessionContextPatchV1"],
      ["run_library_progress", { run_id: RUN }, sent.attempt.turn_id, "EXPOSURE_REQUIRES_REVIEW", "aiNativeSessionContextPatchV1"],
    ]);
    expect(prompt.rows[1].facts).toMatchObject({ schema_version: "ai_native.exposure_facts.v1", information_set: "REF_IDENTITY", evaluation_unit: { run_id: RUN, lane: null },
      holdout_touch: "EXPOSURE_REQUIRES_REVIEW" });
    const again = { ...prompt.rows[1], exposure_id: newAiNativeId("exp"), delivered_at_utc_ms: clock.now() } as ExposureRow;
    // The unique index answers 23505; the repository maps it to its typed conflict (`session.repository.ts`, unique-violation branch).
    expect(await sqlState(sessionRepository.withSystem((tx) => tx.insertExposure(again)))).toBe("AI_NATIVE_IDEMPOTENCY_CONFLICT");
    // Round trip through the repository: the facts key only where the column is set.
    const turn = { task_id: sent.task.task_id, turn_id: sent.attempt.turn_id };
    const withFacts: ExposureRow = { exposure_id: newAiNativeId("exp"), workspace_id: WS, session_id: sessionId, ...turn, tool_call_id: "tc_facts", channel: "TOOL",
      operation_id: "researchEvidenceHubGetV1", group: "evidence_claims", source_kind: "FIXTURE", ref: { run_id: RUN, lane: "HISTORICAL" }, complete: true, truncated: false,
      lane_state: null, delivered_at_utc_ms: clock.now(), policy: "EXPOSED", facts: exposureFactsOf({ run_id: RUN, lane: "HISTORICAL" }, "CHAT", "READ_RESULT") };
    const bare: ExposureRow = { ...withFacts, exposure_id: newAiNativeId("exp"), tool_call_id: "tc_bare", facts: undefined };
    delete bare.facts;
    await sessionRepository.withSystem(async (tx) => {
      await tx.insertExposure(withFacts);
      await tx.insertExposure(bare);
    });
    const read = await sessionRepository.withSystem((tx) => tx.listExposures(sessionId, null, 50));
    expect(read.find((row) => row.exposure_id === withFacts.exposure_id)?.facts).toEqual(withFacts.facts);
    expect(Object.keys(read.find((row) => row.exposure_id === bare.exposure_id)!)).not.toContain("facts");
    expect(await sqlState(database.query(`INSERT INTO ai_native.exposure_events (exposure_id, workspace_id, session_id, channel, operation_id, "group", source_kind, ref, complete,
      truncated, delivered_at_utc_ms, policy, facts) VALUES ($1, $2, $3, 'TOOL', 'researchEvidenceHubGetV1', 'evidence_claims', 'FIXTURE', '{}'::jsonb, false, false, $4,
      'EXPOSURE_REQUIRES_REVIEW', $5::jsonb)`, [newAiNativeId("exp"), WS, sessionId, clock.now(), JSON.stringify({ ...withFacts.facts, holdout_touch: "UNTOUCHED" })]))).toBe("23514");
    expect(await sqlState(database.query("UPDATE ai_native.exposure_events SET facts = NULL WHERE exposure_id = $1", [withFacts.exposure_id]))).toBe("55000");
  });

  it("a user acceptance is one append-only row per AGENT PROPOSED record; the profile reads RECORDED; USER records and second rows are refused by the table", async () => {
    const sessionId = await sessionWithReceipt();
    const recordId = await agentObservation(sessionId);
    const acceptance = await profiles.acceptRecord(a, WS, recordId, { idempotency_key: key() });
    expect((await database.query("SELECT record_id, actor_user_id FROM ai_native.record_acceptances WHERE acceptance_id = $1", [acceptance.acceptance_id])).rows)
      .toEqual([{ record_id: recordId, actor_user_id: a.actorUserId }]);
    expect((await database.query("SELECT body->>'review_status' AS status FROM ai_native.profile_records WHERE record_id = $1", [recordId])).rows).toEqual([{ status: "PROPOSED" }]);
    const { body } = await profiles.profile(a, WS, ALPHA, undefined);
    expect(body.observations.find((row) => row.record_id === recordId)).toMatchObject({ review_status: "RECORDED", accepted: { acceptance_id: acceptance.acceptance_id } });
    const second = await profiles.acceptRecord(a, WS, recordId, { idempotency_key: key() }).then(() => null, (error: unknown) => error);
    expect((second as AiNativeError).code).toBe("RECORD_NOT_ACCEPTABLE");
    const insert = (record: string) => database.query("INSERT INTO ai_native.record_acceptances (acceptance_id, workspace_id, record_id, actor_user_id, at_utc_ms) VALUES ($1, $2, $3, $4, $5)",
      [newAiNativeId("rac"), WS, record, a.actorUserId, clock.now()]);
    expect(await sqlState(insert(recordId))).toBe("23505");
    const user = await profiles.createObservation(a, WS, { alpha_id: ALPHA, run_id: null, session_id: null, assertion: "mine", value: null, method: null,
      scope: { lane: null, window: null, fold: null }, refs: [{ operation_id: "researchEvidenceHubGetV1", ref: { run_id: RUN, lane: "HISTORICAL" }, receipt_read_at_utc_ms: null }] });
    expect(await sqlState(insert(user.record_id))).toBe("23514");
    expect(await sqlState(database.query("UPDATE ai_native.record_acceptances SET actor_user_id = 'x' WHERE acceptance_id = $1", [acceptance.acceptance_id]))).toBe("55000");
    expect(await sqlState(database.query("DELETE FROM ai_native.record_acceptances WHERE acceptance_id = $1", [acceptance.acceptance_id]))).toBe("55000");
  });

  it("core revisions are a gapless CAS chain of user approvals; the table refuses a reused seq, a wrong kind or alpha and any rewrite", async () => {
    const entry = (kind: "CORE_IDEA" | "INVARIANT", text: string, alphaId = ALPHA) => profiles.createCoreEntry(a, WS, alphaId, { kind, text, refs: [], session_id: null,
      idempotency_key: key() });
    const idea = await entry("CORE_IDEA", "Breakouts after compression carry momentum.");
    const rule = await entry("INVARIANT", "Never trade the first five minutes.");
    const other = await entry("INVARIANT", "Other alpha rule.", OTHER_ALPHA);
    const first = await profiles.approveCore(a, WS, ALPHA, { expected_core_revision: null, core_idea_entry_id: idea.entry_id, invariant_entry_ids: [rule.entry_id],
      idempotency_key: key() });
    expect(first.core).toMatchObject({ revision_seq: 1, absence: null, drafts: [] });
    const stale = await profiles.approveCore(a, WS, ALPHA, { expected_core_revision: null, core_idea_entry_id: idea.entry_id, invariant_entry_ids: [], idempotency_key: key() })
      .then(() => null, (error: unknown) => error);
    expect(stale).toMatchObject({ code: "CORE_REVISION_CONFLICT", details: { current_core_revision: first.core.core_revision } });
    const revision = (seq: number, coreIdea: string | null, invariants: unknown) => database.query(`INSERT INTO ai_native.profile_core_revisions (core_revision_id, workspace_id,
      alpha_id, revision_seq, core_idea_entry_id, invariant_entry_ids, actor_user_id, at_utc_ms) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)`,
      [newAiNativeId("crv"), WS, ALPHA, seq, coreIdea, JSON.stringify(invariants), a.actorUserId, clock.now()]);
    expect(await sqlState(revision(1, idea.entry_id, []))).toBe("23505");
    expect(await sqlState(revision(2, rule.entry_id, []))).toBe("23514");
    expect(await sqlState(revision(2, null, [other.entry_id]))).toBe("23514");
    expect(await sqlState(revision(2, null, Array.from({ length: 17 }, () => rule.entry_id)))).toBe("23514");
    expect(await sqlState(database.query("UPDATE ai_native.profile_core_entries SET text = 'changed' WHERE entry_id = $1", [idea.entry_id]))).toBe("55000");
    expect(await sqlState(database.query("DELETE FROM ai_native.profile_core_revisions WHERE alpha_id = $1", [ALPHA]))).toBe("55000");
    const second = await profiles.approveCore(a, WS, ALPHA, { expected_core_revision: first.core.core_revision, core_idea_entry_id: idea.entry_id, invariant_entry_ids: [],
      idempotency_key: key() });
    expect(second.core.revision_seq).toBe(2);
    expect((await database.query<{ seq: number }>("SELECT revision_seq AS seq FROM ai_native.profile_core_revisions WHERE alpha_id = $1 ORDER BY revision_seq", [ALPHA])).rows)
      .toEqual([{ seq: 1 }, { seq: 2 }]);
    expect((await profiles.profile(a, WS, ALPHA, undefined)).body.core).toEqual(second.core);
  });

  it("observed terms persist once per (workspace, kind, term), read back in observation order and refuse a malformed term or a rewrite", async () => {
    const terms = [
      { kind: "PARAMETER" as const, term: "signalLength", source_operation: "researchSearchTrialsGetV1", run_id: RUN },
      { kind: "REASON_CODE" as const, term: "P13_SOURCE_EVIDENCE_NOT_PUBLISHED", source_operation: "researchSearchTrialsGetV1", run_id: null },
    ];
    await lexical.insertObservedTerms(WS, terms, 1_000);
    await lexical.insertObservedTerms(WS, [terms[0], { kind: "PARAMETER", term: "atrWindow", source_operation: "researchSearchTrialsGetV1", run_id: null }], 2_000);
    expect(await lexical.observedTerms(WS, 500)).toEqual([...terms, { kind: "PARAMETER", term: "atrWindow", source_operation: "researchSearchTrialsGetV1", run_id: null }]);
    expect(await lexical.observedTerms(WS, 1)).toEqual([terms[0]]);
    expect(await sqlState(database.query(`INSERT INTO ai_native.lexical_observed_terms (workspace_id, kind, term, source_operation, run_id, observed_at_utc_ms)
      VALUES ($1, 'REASON_CODE', 'lower_case', 'researchSearchTrialsGetV1', NULL, 1)`, [WS]))).toBe("23514");
    expect(await sqlState(database.query("UPDATE ai_native.lexical_observed_terms SET observed_at_utc_ms = 0 WHERE workspace_id = $1", [WS]))).toBe("55000");
  });
});
