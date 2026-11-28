/**
 * W2A · the two §6.6 fault rows A3-D left without a canonical-authority proof (A3 §6.1, §6.6), on a disposable
 * PostgreSQL database with the real P10 producer (`ResearchRunCreateService`, the in-process call both a New Run click
 * and an AI Native dispatch make):
 *
 * - same key + different payload, concurrently: two creates under one client intent with different requests race the
 *   intent lock; exactly one is accepted (one attempt, run, job and producer row), the other is the typed
 *   `RESEARCH_RUN_INTENT_CONFLICT` 409; the lookup names the first request's token;
 * - retention past the TTL: after the preflight TTL and the bounded expiry cleanup (`cleanupExpiredPreflightManifests`,
 *   the intent's retention of unbound preflights), the bound intent's manifest is kept and the lookup still answers
 *   BOUND; the same request replays the known run, a different request under it is the typed conflict (never
 *   NOT_FOUND, never a second run); an intent nobody bound whose sent token was swept is NOT_BOUND closed, the proof of
 *   non-admission, and a create with that swept token is refused with nothing written.
 *
 * Counts are read from the canonical tables. Skips without `TEST_DATABASE_URL`.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { ResearchMetadataRepository } from "../src/research/repository";
import { ResearchP04DeltaBindingService } from "../src/research/p04-delta-binding.service";
import { ResearchRunAdmissionService } from "../src/research/run-admission.service";
import { ResearchRunCreateService } from "../src/research/run-create.service";
import { migrateTestDatabase } from "./harness";
import { flagConfig, manifestFor, p04Requested, w1Admin } from "./research-w1-wfo.fixture";

const baseUrl = process.env.TEST_DATABASE_URL;
const databaseName = `portal_w2a_intent_${randomUUID().replaceAll("-", "")}`;
function databaseUrl(name: string) {
  const url = new URL(baseUrl ?? "postgres://portal:portal@127.0.0.1:5432/portal_control_test");
  url.pathname = `/${name}`;
  return url.toString();
}
const a = { workspaceId: "w2a-int-ws", actorUserId: "w2a-int-a" };

describe.skipIf(!baseUrl)("W2A §6.6 · same key + different payload and retention past the TTL at the canonical producer (PostgreSQL)", () => {
  let pool: Pool;
  let repository: ResearchMetadataRepository;
  let service: ResearchRunCreateService;
  let tokenSeq = 0;
  const owner = { ...w1Admin, userId: a.actorUserId };
  const handleWrite = vi.fn(async (): Promise<unknown> => { throw new Error("test lost response"); });
  const config = flagConfig(true);

  beforeAll(async () => {
    const admin = new Pool({ connectionString: databaseUrl("postgres") });
    try { await admin.query(`CREATE DATABASE ${databaseName}`); } finally { await admin.end(); }
    await migrateTestDatabase(databaseUrl(databaseName));
    pool = new Pool({ connectionString: databaseUrl(databaseName), max: 8 });
    repository = new ResearchMetadataRepository(pool);
    await pool.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password)
      VALUES ($1, $1, 'W2A intent', 'ADMIN', 'ACTIVE', false)`, [a.actorUserId]);
    await pool.query("INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, 'W2A', $2)", [a.workspaceId, a.actorUserId]);
    await pool.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER')", [a.workspaceId, a.actorUserId]);
    await new ResearchP04DeltaBindingService(repository).install(owner, a);
    service = new ResearchRunCreateService(repository, new ResearchRunAdmissionService(repository, config as never), { handleWrite } as never, config as never);
  });
  afterAll(async () => {
    await pool?.end();
    const admin = new Pool({ connectionString: databaseUrl("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  /** A stored preflight; `variant` changes the request (its client config digest) so a live unbound manifest is not reused. */
  async function preflight(ttlMs = 60_000, variant = "a") {
    const spec = p04Requested({ client: { engine_release_id: "er_quantbt_111", config_digest: variant.repeat(64) } });
    const manifest = manifestFor(spec, { token: `rpft_w2a_${++tokenSeq}` });
    const stored = await repository.storePreflightManifest(a, { ...manifest, expiresAt: new Date(Date.now() + ttlMs) }, 16);
    return { spec, token: stored.preflightToken, expiresAt: stored.expiresAt.getTime() };
  }
  const create = (intent: string, token: string, spec: ReturnType<typeof p04Requested>) =>
    service.create(owner, a, { schema_version: "research.run-create.v1", client_intent_id: intent, preflight_token: token, requested_spec: spec, intent_kind: "NEW" }, `req_${intent}`);
  const pastExpiry = (expiresAt: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, expiresAt - Date.now()) + 40));
  /** The canonical rows of one intent: attempts, runs, jobs and producers. */
  async function canonical(intent: string) {
    const count = async (sql: string) => (await pool.query<{ n: number }>(sql, [a.workspaceId, intent])).rows[0].n;
    return {
      attempts: await count("SELECT count(*)::int AS n FROM research.attempts WHERE workspace_id = $1 AND client_intent_id = $2"),
      runs: await count(`SELECT count(*)::int AS n FROM research.runs r JOIN research.attempts t ON t.workspace_id = r.workspace_id AND t.attempt_id = r.attempt_id
        WHERE r.workspace_id = $1 AND t.client_intent_id = $2`),
      jobs: await count(`SELECT count(*)::int AS n FROM research.jobs j JOIN research.run_producers p ON p.workspace_id = j.workspace_id AND p.job_id = j.job_id
        WHERE j.workspace_id = $1 AND p.client_intent_id = $2`),
      producers: await count("SELECT count(*)::int AS n FROM research.run_producers WHERE workspace_id = $1 AND client_intent_id = $2"),
    };
  }
  const outcome = (promise: Promise<unknown>) => promise.then(() => "ACCEPTED", (error: { code?: string; status?: number }) => `${error.code}:${error.status}`);

  it("same key + different payload, concurrently: one acceptance, the other the typed RESEARCH_RUN_INTENT_CONFLICT; one attempt, run, job and producer", async () => {
    const intent = "ainl.cmd_w2a_samekey";
    const [first, second] = [await preflight(60_000, "1"), await preflight(60_000, "2")];
    expect(first.token).not.toBe(second.token);
    const answers = (await Promise.all([outcome(create(intent, first.token, first.spec)), outcome(create(intent, second.token, second.spec))])).sort();
    // The winner's Portal write is lost (TRANSPORT_UNKNOWN, the intent is durable); the loser waited on the intent lock and saw another request bound.
    expect(answers).toEqual(["RESEARCH_RUN_INTENT_CONFLICT:409", "RESEARCH_RUN_TRANSPORT_UNKNOWN:503"]);
    expect(await canonical(intent)).toEqual({ attempts: 1, runs: 1, jobs: 1, producers: 1 });
    const bound = await service.intentOutcome(a, { clientIntentId: intent, preflightTokens: [first.token, second.token] });
    expect(bound.state).toBe("BOUND");
    const winner = (bound as { preflightToken: string }).preflightToken;
    expect([first.token, second.token]).toContain(winner);
    // Either request again: the bound one replays the known run, the other stays the typed conflict.
    const loser = winner === first.token ? second : first;
    expect(await outcome(create(intent, loser.token, loser.spec))).toBe("RESEARCH_RUN_INTENT_CONFLICT:409");
    expect(await canonical(intent)).toEqual({ attempts: 1, runs: 1, jobs: 1, producers: 1 });
  });

  it("retention past the TTL: after the expiry cleanup the bound intent is still BOUND and replays; another request under it is the typed conflict; a swept unbound token is NOT_BOUND closed", async () => {
    const intent = "ainl.cmd_w2a_retained";
    const bound = await preflight(1_200, "3");
    expect(await outcome(create(intent, bound.token, bound.spec))).toBe("RESEARCH_RUN_TRANSPORT_UNKNOWN:503");
    const unbound = await preflight(1_200, "4"); // sent under another intent, never accepted (its create never reached the producer)
    const other = await preflight(1_200, "5");
    await pastExpiry(Math.max(bound.expiresAt, unbound.expiresAt, other.expiresAt));

    const swept = await repository.cleanupExpiredPreflightManifests(a, 64);
    expect(swept).toBeGreaterThanOrEqual(2);
    const manifests = await pool.query<{ preflight_token: string }>("SELECT preflight_token FROM research.preflight_manifests WHERE workspace_id = $1 AND preflight_token = ANY($2::text[])",
      [a.workspaceId, [bound.token, unbound.token, other.token]]);
    expect(manifests.rows.map((row) => row.preflight_token)).toEqual([bound.token]); // the accepted intent's manifest is pinned

    const answer = await service.intentOutcome(a, { clientIntentId: intent, preflightTokens: [bound.token] });
    expect(answer).toMatchObject({ state: "BOUND", dispatchState: "PENDING", preflightToken: bound.token });
    const runId = (answer as { runId: string }).runId;

    // A different request under the retained intent (a swept token): the typed conflict, never NOT_FOUND, never a run.
    expect(await outcome(create(intent, other.token, other.spec))).toBe("RESEARCH_RUN_INTENT_CONFLICT:409");
    // The same request replays the known run (its first claim's lease is recovered the way the scheduler does it).
    const job = (await pool.query("SELECT job_id, current_worker_attempt_id FROM research.jobs WHERE run_id = $1", [runId])).rows[0];
    await pool.query("UPDATE research.worker_attempts SET expires_at = now() - interval '1 second' WHERE worker_attempt_id = $1", [job.current_worker_attempt_id]);
    await repository.recoverExpiredDurableJobs(a);
    await pool.query("UPDATE research.jobs SET retry_not_before = now() - interval '1 second' WHERE job_id = $1", [job.job_id]);
    handleWrite.mockImplementationOnce(async () => ({ status: 202, body: { run_id: runId }, idempotencyKey: `research-run:${intent}`, replayed: false }));
    expect(await create(intent, bound.token, bound.spec)).toMatchObject({ run_id: runId, status: "QUEUED", replayed: true });
    expect(await canonical(intent)).toEqual({ attempts: 1, runs: 1, jobs: 1, producers: 1 });

    // An intent nobody bound, whose only sent token was swept: closed (no create with it can commit later) …
    const ghost = "ainl.cmd_w2a_swept";
    expect(await service.intentOutcome(a, { clientIntentId: ghost, preflightTokens: [unbound.token] })).toEqual({ state: "NOT_BOUND", closed: true, openUntilUtcMs: null });
    // … and a create with the swept token is refused with nothing written.
    expect(await outcome(create(ghost, unbound.token, unbound.spec))).toMatch(/^RESEARCH_RUN_(NOT_FOUND:404|PREFLIGHT_STALE:409)$/);
    expect(await canonical(ghost)).toEqual({ attempts: 0, runs: 0, jobs: 0, producers: 0 });
    expect(await service.intentOutcome(a, { clientIntentId: ghost, preflightTokens: [unbound.token] })).toMatchObject({ state: "NOT_BOUND", closed: true });
  });
});
