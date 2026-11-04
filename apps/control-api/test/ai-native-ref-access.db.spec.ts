/**
 * S9-F12 · BR-29 / F5-29 and BR-32 / F5-28 on a disposable PostgreSQL
 * database (migrations 145…156 applied by the harness).
 *
 * Skips cleanly without `TEST_DATABASE_URL`. Proves, with the PostgreSQL
 * session and profile repositories and membership read from
 * `workspace_members` by the real `WorkspacesRepository`: a ref pinned in the
 * actor's own session resolves, a readable unpinned ref resolves, an
 * unreadable ref of the same workspace and a ref of another workspace are the
 * neutral refusal (422 on a write, 404 on a profile read) and store nothing;
 * and a PRESENT lesson is stored only when its cited read time is the
 * `read_at_utc_ms` of a `READ_RECEIPT` card the cited session persisted in
 * `ai_native.events` (a forged time is 422 `OBSERVATION_VALUE_UNSOURCED`,
 * nothing written), read inside the record write transaction through the
 * least-privilege runtime role.
 */

import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

import { AiNativeError } from "../src/ai-native/ai-native.error";
import { AiNativeClock } from "../src/ai-native/clock";
import { AiNativeEvidenceReadError } from "../src/ai-native/context/evidence-reader";
import { ReaderRefAccess } from "../src/ai-native/context/reader-ref-access";
import { makeReadReceipt } from "../src/ai-native/context/readers/receipt";
import { AiNativeEventsFanout } from "../src/ai-native/events.fanout";
import type { AiNativeFindingCheckPort } from "../src/ai-native/memory/memory.ports";
import { AiNativeProfileRepository } from "../src/ai-native/profile/profile.repository";
import { AiNativeProfileService } from "../src/ai-native/profile/profile.service";
import type { AiNativeObservationCreateRequest } from "../src/ai-native/session.contract";
import { AiNativeSessionRepository } from "../src/ai-native/session.repository";
import { AiNativeSessionService } from "../src/ai-native/session.service";
import { WorkspacesRepository } from "../src/repos/workspaces";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_ainative_refacc_${randomUUID().replaceAll("-", "")}`;
const WS_A = "ws_refacc_db_a";
const WS_B = "ws_refacc_db_b";
const ALPHA = "alpha-refacc-db";
const RUN_PINNED = "rrun_0a050000000000000000000000000011";
const RUN_READABLE = "rrun_0a050000000000000000000000000012";
const RUN_HIDDEN = "rrun_0a050000000000000000000000000013";
const RUN_OTHER_WS = "rrun_0a050000000000000000000000000014";
const REV = `p13r1_${"e".repeat(64)}`;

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

/** A clock that only moves forward, started well past any wall-clock throttle a shared database may hold. */
class StepClock extends AiNativeClock {
  private t = Date.now() + 60_000;
  override now(): number {
    this.t += 3;
    return this.t;
  }
}

/** Scope-only reader doubles: the Hub sees RUN_READABLE in A and RUN_OTHER_WS in B; the Run Library lists ALPHA's runs in A. */
function readers() {
  const hub = new Map<string, string[]>([[WS_A, [RUN_READABLE]], [WS_B, [RUN_OTHER_WS]]]);
  const evidence = {
    read: async (input: { workspaceId: string; runId: string }) => {
      if (!(hub.get(input.workspaceId) ?? []).includes(input.runId)) throw new AiNativeEvidenceReadError("NOT_READABLE");
      return { source_kind: "FIXTURE" as const, hub: { run_id: input.runId } as never };
    },
  };
  const library = {
    read: async (input: { workspaceId: string; filters: { ids?: string[]; alpha?: string[] } }) => {
      const rows = input.workspaceId === WS_A ? [{ run_id: RUN_READABLE, alpha: ALPHA }] : [];
      const items = rows.filter((row) => (input.filters.ids ? input.filters.ids.includes(row.run_id) : true) && (input.filters.alpha ? input.filters.alpha.includes(row.alpha) : true));
      return { receipt: {} as never, data: { items: items.map((row) => ({ run_id: row.run_id })) } as never };
    },
  };
  const alphas = {
    read: async (input: { alphaId: string }) => ({ receipt: {} as never, data: { alpha_id: input.alphaId, registry: null, source: { state: "NOT_PUBLISHED", reason_code: "SOURCE_READ_NOT_PUBLISHED" } } as never }),
  };
  return { evidence, library, alphas };
}

const findingsPass: AiNativeFindingCheckPort = {
  checkValues: async (_scope, values) => values.map(() => ({ outcome: "PASS" as const, run_id: RUN_READABLE, revision: REV, checked_at_utc_ms: 1, source_kind: "FIXTURE" as const })),
  evidenceRead: async () => [],
};

const cite = (runId: string, readAt: number | null) => ({ operation_id: "researchEvidenceHubGetV1", ref: { run_id: runId, lane: "HISTORICAL" as const, revision: REV }, receipt_read_at_utc_ms: readAt });

function note(runId: string, sessionId: string | null = null): AiNativeObservationCreateRequest {
  return { alpha_id: ALPHA, run_id: null, session_id: sessionId, assertion: `note on ${runId}`, value: null, method: null,
    scope: { lane: "HISTORICAL", window: null, fold: null }, refs: [cite(runId, null)] };
}

function lesson(sessionId: string, readAt: number): AiNativeObservationCreateRequest {
  return { alpha_id: ALPHA, run_id: RUN_READABLE, session_id: sessionId, assertion: "w1 Sharpe is the published value",
    value: { state: "PRESENT", metric_id: "sharpe", value_decimal: "1.2300", unit: "ratio", evidence_ref: `${RUN_READABLE}@${REV}#HISTORICAL/metrics/sharpe` },
    method: "read from the Evidence Hub", scope: { lane: "HISTORICAL", window: "w1", fold: null }, refs: [cite(RUN_READABLE, readAt)] };
}

async function rejection(promise: Promise<unknown>): Promise<AiNativeError> {
  const caught = await promise.then(() => null, (error: unknown) => error);
  if (!(caught instanceof AiNativeError)) throw new Error(`expected an AiNativeError, got ${String(caught)}`);
  return caught;
}

describe.skipIf(!baseUrl)("AI Native S9-F12 · reader-backed ref access and persisted receipt times on disposable PostgreSQL", () => {
  let database: Pool;
  let sessionsRepository: AiNativeSessionRepository;
  let profiles: AiNativeProfileService;
  let sessionId: string;
  const a = { actorUserId: "usr_refacc_db_a" };
  const clock = new StepClock();

  async function recordCount(): Promise<number> {
    return (await database.query<{ n: number }>("SELECT count(*)::int AS n FROM ai_native.profile_records WHERE workspace_id = $1", [WS_A])).rows[0].n;
  }

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrlFor(databaseName));
    database = new Pool({ connectionString: databaseUrlFor(databaseName), max: 8 });
    await seedUser(database, a.actorUserId, WS_A);
    await seedUser(database, "usr_refacc_db_b", WS_B);
    sessionsRepository = new AiNativeSessionRepository(database);
    const r = readers();
    const access = new ReaderRefAccess(new WorkspacesRepository(database), clock, r.evidence, r.library, r.alphas);
    const config = { FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_READOUT: "true" };
    profiles = new AiNativeProfileService(new AiNativeProfileRepository(database), clock, access, config as never, findingsPass);
    const sessions = new AiNativeSessionService(sessionsRepository, new AiNativeEventsFanout(), clock, undefined, null);
    const { session } = await sessions.create(a, { workspace_id: WS_A, mode: "ASK", idempotency_key: "refacc-db-create-0001" }, WS_A);
    sessionId = session.session_id;
    await sessions.patchContext(a, sessionId, { expected_revision: 1, pin: [{ ref_kind: "RUN", ref: RUN_PINNED }] });
  });

  afterAll(async () => {
    await database?.end();
    const admin = new Pool({ connectionString: databaseUrlFor("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  it("BR-29: own pinned ref and a readable unpinned ref resolve; an unreadable ref of the same workspace and another workspace's ref are refused, nothing stored", async () => {
    await expect(profiles.createObservation(a, WS_A, note(RUN_PINNED, sessionId))).resolves.toMatchObject({ session_id: sessionId });
    await expect(profiles.createObservation(a, WS_A, note(RUN_READABLE))).resolves.toMatchObject({ refs: [{ ref: { run_id: RUN_READABLE } }] });
    const before = await recordCount();
    for (const runId of [RUN_HIDDEN, RUN_OTHER_WS]) {
      expect(await rejection(profiles.createObservation(a, WS_A, note(runId))), runId).toMatchObject({ code: "PROFILE_REF_NOT_RESOLVABLE", status: 422 });
    }
    expect(await recordCount()).toBe(before);
    await expect(profiles.profile(a, WS_A, ALPHA, undefined)).resolves.toMatchObject({ body: { alpha_id: ALPHA } });
    expect(await rejection(profiles.profile(a, WS_A, "alpha-hidden-db", undefined))).toMatchObject({ code: "AI_NATIVE_NOT_READABLE", status: 404 });
  });

  it("BR-32: a lesson citing a READ_RECEIPT persisted in ai_native.events is stored; a forged read time is 422 and writes nothing", async () => {
    const readAt = clock.now();
    const card = makeReadReceipt({ operation_id: "researchEvidenceHubGetV1", group: "evidence_claims", source_kind: "FIXTURE",
      ref: { run_id: RUN_READABLE, lane: "HISTORICAL", revision: REV }, read_at_utc_ms: readAt, complete: true });
    await sessionsRepository.withSystem(async (tx) => tx.appendEvents(sessionId, [{
      task_id: null, turn_id: null, attempt_id: null, type: "tool.call.completed",
      payload: { tool_call_id: "tc_refacc_db", name: "research.read_evidence", outcome: "SUCCEEDED", operation_receipt_ref: null, truncated: false, failure_code: null, summary: "x", card },
    }], clock.now()));
    const before = await recordCount();
    expect(await rejection(profiles.createObservation(a, WS_A, lesson(sessionId, readAt + 1)))).toMatchObject({ code: "OBSERVATION_VALUE_UNSOURCED", status: 422 });
    expect(await recordCount()).toBe(before);
    const stored = await profiles.createObservation(a, WS_A, lesson(sessionId, readAt));
    expect(stored).toMatchObject({ session_id: sessionId, value: { state: "PRESENT" } });
    expect(await recordCount()).toBe(before + 1);
  });
});
