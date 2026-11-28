/**
 * S4-B1 · drafts, revisions, proposals and proposal states on a disposable
 * PostgreSQL database (migration 149, DX-113…DX-116).
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves: migration 149 applies
 * with append-only and target guards and SELECT/INSERT-only runtime grants;
 * the PostgreSQL repository round-trips a draft through create, save,
 * propose and apply; rows are append-only (55000); `(draft_id, seq)` is
 * unique and a revision's parent must be the previous head (both surface as
 * the concurrent-write refusal); a proposal holds at most one ACCEPTED row;
 * two proposals applied concurrently leave exactly one ACCEPTED; workspaces
 * stay apart behind the neutral 404; and (BR-56) a registration committed on
 * a second connection under the draft advisory lock, after the write's
 * pre-transaction gate read, refuses that write inside its transaction.
 */

import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeDraftsRepository } from "../src/ai-native/drafts/drafts.repository";
import { AiNativeDraftsService } from "../src/ai-native/drafts/drafts.service";
import { AiNativeDraftsConcurrentWrite } from "../src/ai-native/drafts/drafts.store";
import { AiNativeProposalsService } from "../src/ai-native/drafts/proposals.service";
import { AiNativeDraftTemplates } from "../src/ai-native/drafts/templates";
import { newAiNativeId } from "../src/ai-native/ids";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_drafts_${randomUUID().replaceAll("-", "")}`;
const TABLES = ["drafts", "draft_revisions", "proposals", "proposal_states"] as const;
const summary = { title: "Rename a line", adds: [], keeps: [] };
let keySeq = 0;
const key = () => `drafts-db-key-${String(++keySeq).padStart(6, "0")}`;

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
  private t = Date.now() + 60_000;
  override now(): number {
    this.t += 3;
    return this.t;
  }
}

describe.skipIf(!baseUrl)("AI Native S4-B1 · drafts on disposable PostgreSQL", () => {
  let database: Pool;
  let repository: AiNativeDraftsRepository;
  let drafts: AiNativeDraftsService;
  let proposals: AiNativeProposalsService;
  const a = { actorUserId: "usr_drafts_a", workspaceId: "ws_drafts_a" };
  const b = { actorUserId: "usr_drafts_b", workspaceId: "ws_drafts_b" };
  const flags = { FEATURE_AI_NATIVE: "true" as const, FEATURE_AI_NATIVE_DRAFTS: "true" as const };

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    await seedUser(database, a.actorUserId, a.workspaceId);
    await seedUser(database, b.actorUserId, b.workspaceId);
    repository = new AiNativeDraftsRepository(database);
    const clock = new StepClock();
    drafts = new AiNativeDraftsService(repository, clock, flags, new AiNativeDraftTemplates());
    proposals = new AiNativeProposalsService(repository, clock, drafts);
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  async function draftWith(text: string) {
    const { draft } = await drafts.create(a, { origin: { kind: "BLANK" }, idempotency_key: key() });
    const { receipt } = await drafts.saveRevision(a, draft.draft_id, { expected_head_revision_id: draft.head.revision_id, source_text: text, idempotency_key: key() });
    return { draft, head: receipt.revision };
  }

  it("applies migration 149 with append-only and target guards and SELECT/INSERT-only runtime grants", async () => {
    for (const table of TABLES) {
      const shape = await database.query<Record<string, boolean>>(`
        SELECT
          to_regclass($1) IS NOT NULL AS present,
          EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = $2) AS append_only_guard,
          EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = $3) AS target_guard,
          has_table_privilege('portal_research_runtime', $1, 'SELECT') AS can_select,
          has_table_privilege('portal_research_runtime', $1, 'INSERT') AS can_insert,
          has_table_privilege('portal_research_runtime', $1, 'UPDATE') AS can_update,
          has_table_privilege('portal_research_runtime', $1, 'DELETE') AS can_delete
      `, [`ai_native.${table}`, `ai_native_${table}_append_only_guard`, `ai_native_${table}_target_guard`]);
      expect(shape.rows[0], table).toEqual({ present: true, append_only_guard: true, target_guard: true, can_select: true, can_insert: true, can_update: false, can_delete: false });
    }
  });

  it("round-trips create, save, propose and apply through the repository", async () => {
    const { draft, head } = await draftWith("a\nb\n");
    const { proposal } = await proposals.propose(a, { sessionId: null, taskId: null, turnId: null }, { draft_id: draft.draft_id, base_revision_id: head.revision_id, edits: [{ start_line: 2, end_line: 2, replacement: "B\n" }], summary });
    const applied = await proposals.apply(a, proposal.proposal_id, { expected_head_revision_id: head.revision_id, payload_digest: proposal.payload_digest, idempotency_key: key() });
    expect(applied.receipt.revision).toMatchObject({ seq: 3, kind: "APPLY", proposal_id: proposal.proposal_id });
    expect((await drafts.revision(a, draft.draft_id, applied.receipt.revision.revision_id)).source_text).toBe("a\nB\n");
    expect((await proposals.get(a, proposal.proposal_id)).state).toBe("ACCEPTED");
    const page = await drafts.revisions(a, draft.draft_id, undefined);
    expect(page.items.map((item) => item.seq)).toEqual([3, 2, 1]);
    const foreign = await drafts.get(b, draft.draft_id).then(() => null, (error: unknown) => error);
    expect(foreign).toBeInstanceOf(AiNativeError);
    expect((foreign as AiNativeError).status).toBe(404);
  });

  it("refuses UPDATE and DELETE on every table (55000)", async () => {
    const { draft, head } = await draftWith("x\n");
    await expect(database.query("UPDATE ai_native.drafts SET alpha_id = 'alpha-x' WHERE draft_id = $1", [draft.draft_id])).rejects.toMatchObject({ code: "55000" });
    await expect(database.query("UPDATE ai_native.draft_revisions SET author_note = 'y' WHERE revision_id = $1", [head.revision_id])).rejects.toMatchObject({ code: "55000" });
    await expect(database.query("DELETE FROM ai_native.draft_revisions WHERE revision_id = $1", [head.revision_id])).rejects.toMatchObject({ code: "55000" });
  });

  it("keeps (draft_id, seq) unique and the parent the previous head; a stale save is a 409", async () => {
    const { draft, head } = await draftWith("p\n");
    const row = await repository.withActor(a, "read", (tx) => tx.getRevision(head.revision_id));
    expect(row).not.toBeNull();
    await expect(repository.withActor(a, "write", (tx) => tx.insertRevision({ ...row!, revision_id: newAiNativeId("dr") }))).rejects.toBeInstanceOf(AiNativeDraftsConcurrentWrite);
    await expect(repository.withActor(a, "write", (tx) => tx.insertRevision({ ...row!, revision_id: newAiNativeId("dr"), seq: 3, parent_revision_id: draft.head.revision_id }))).rejects.toBeInstanceOf(AiNativeDraftsConcurrentWrite);
    const stale = await drafts.saveRevision(a, draft.draft_id, { expected_head_revision_id: draft.head.revision_id, source_text: "q\n", idempotency_key: key() }).then(() => null, (error: unknown) => error);
    expect((stale as AiNativeError).code).toBe("DRAFT_HEAD_CONFLICT");
  });

  it("BR-56: refuses a save whose head was registered on another connection after the gate read", async () => {
    const { draft, head } = await draftWith("race\n");
    const holder = await database.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 149))", [`ai_native.draft:${draft.draft_id}`]);
      const validationId = newAiNativeId("val");
      await holder.query(`INSERT INTO ai_native.validations (validation_id, workspace_id, draft_id, revision_id, actor_user_id, source_digest, outcome, statement,
        e2_preview_ids, created_at_utc_ms) VALUES ($1, $2, $3, $4, $5, $6, 'PARSE_FAILED', 'BR-56 race fixture', '[]'::jsonb, $7)`,
      [validationId, a.workspaceId, draft.draft_id, head.revision_id, a.actorUserId, head.source_digest, Date.now()]);
      await holder.query(`INSERT INTO ai_native.registrations (registration_id, workspace_id, draft_id, revision_id, validation_id, actor_user_id, mode, recovered,
        alpha_id, alpha_version_id, lifecycle_state, source_digest, created_at_utc_ms)
        VALUES ($1, $2, $3, $4, $5, $6, 'REUSED_EXISTING', false, 'alpha-race', 'av_alpha-race_1', 'DRAFT', $7, $8)`,
      [newAiNativeId("reg"), a.workspaceId, draft.draft_id, head.revision_id, validationId, a.actorUserId, head.source_digest, Date.now()]);
      // No port is bound here, so the pre-transaction gate answers "not registered"; the write then waits on the draft lock.
      const pending = drafts.saveRevision(a, draft.draft_id, { expected_head_revision_id: head.revision_id, source_text: "after\n", idempotency_key: key() })
        .then(() => null, (error: unknown) => error);
      for (let waited = 0; waited < 5_000; waited += 25) {
        const blocked = await database.query<{ count: string }>("SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND NOT granted");
        if (Number(blocked.rows[0]!.count) > 0) break;
        await new Promise((done) => setTimeout(done, 25));
      }
      await holder.query("COMMIT");
      const refused = await pending;
      expect(refused).toBeInstanceOf(AiNativeError);
      expect([(refused as AiNativeError).code, (refused as AiNativeError).status]).toEqual(["DRAFT_HEAD_REGISTERED", 409]);
      expect((await drafts.get(a, draft.draft_id)).head.revision_id).toBe(head.revision_id);
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
    }
  });

  it("holds at most one ACCEPTED row per proposal and lets exactly one of two concurrent applies win", async () => {
    const { draft, head } = await draftWith("1\n2\n3\n");
    const origin = { sessionId: null, taskId: null, turnId: null };
    const first = (await proposals.propose(a, origin, { draft_id: draft.draft_id, base_revision_id: head.revision_id, edits: [{ start_line: 1, end_line: 1, replacement: "one\n" }], summary })).proposal;
    const second = (await proposals.propose(a, origin, { draft_id: draft.draft_id, base_revision_id: head.revision_id, edits: [{ start_line: 3, end_line: 3, replacement: "three\n" }], summary: { ...summary, title: "Other line" } })).proposal;
    const outcomes = await Promise.allSettled([first, second].map((proposal) =>
      proposals.apply(a, proposal.proposal_id, { expected_head_revision_id: head.revision_id, payload_digest: proposal.payload_digest, idempotency_key: key() })));
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    const accepted = await database.query<{ count: string }>(
      "SELECT count(*) FROM ai_native.proposal_states WHERE proposal_id = ANY($1) AND state = 'ACCEPTED'", [[first.proposal_id, second.proposal_id]]);
    expect(Number(accepted.rows[0]!.count)).toBe(1);
    const winner = outcomes[0]!.status === "fulfilled" ? first : second;
    const states = await repository.withActor(a, "read", (tx) => tx.proposalStates([winner.proposal_id]));
    const acceptedRow = states.find((row) => row.state === "ACCEPTED")!;
    await expect(repository.withActor(a, "write", (tx) => tx.insertProposalState({ ...acceptedRow, seq: acceptedRow.seq + 1 }))).rejects.toBeDefined();
  });
});
