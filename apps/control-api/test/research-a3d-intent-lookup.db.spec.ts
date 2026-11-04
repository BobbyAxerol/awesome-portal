/**
 * A3-D U-R1 (BR-14, BR-63, BR-67) · the producer half on a disposable
 * PostgreSQL database: the intent lookup past the preflight TTL, its proof
 * of non-admission, the freshness re-check under the intent lock, the typed
 * intent conflict and the lock order against a concurrent acceptance.
 * Skips without `TEST_DATABASE_URL` (the `.db.spec.ts` lane).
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
const databaseName = `portal_a3d_intent_${randomUUID().replaceAll("-", "")}`;
function databaseUrl(name: string) {
  const url = new URL(baseUrl ?? "postgres://portal:portal@127.0.0.1:5432/portal_control_test");
  url.pathname = `/${name}`;
  return url.toString();
}
const a = { workspaceId: "a3d-ws-a", actorUserId: "a3d-user-a" };
const b = { workspaceId: "a3d-ws-a", actorUserId: "a3d-user-b" };
const outsider = { workspaceId: "a3d-ws-a", actorUserId: "a3d-user-out" };

describe.skipIf(!baseUrl)("A3-D U-R1 · producer intent lookup on PostgreSQL", () => {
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
    for (const user of [a, b, outsider]) {
      await pool.query(`INSERT INTO portal_users (user_id, username, display_name, role, status, must_change_password)
        VALUES ($1, $1, 'A3-D intent', 'ADMIN', 'ACTIVE', false)`, [user.actorUserId]);
    }
    await pool.query(`INSERT INTO workspaces (workspace_id, name, owner_user_id) VALUES ($1, 'A3-D', $2)`, [a.workspaceId, a.actorUserId]);
    for (const user of [a, b]) {
      await pool.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'OWNER')`, [user.workspaceId, user.actorUserId]);
    }
    await new ResearchP04DeltaBindingService(repository).install(owner, a);
    service = new ResearchRunCreateService(repository, new ResearchRunAdmissionService(repository, config as never),
      { handleWrite } as never, config as never);
  });
  afterAll(async () => {
    await pool?.end();
    const admin = new Pool({ connectionString: databaseUrl("postgres") });
    try { await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`); } finally { await admin.end(); }
  });

  async function preflight(scope = a, ttlMs = 60_000) {
    const spec = p04Requested();
    const manifest = manifestFor(spec, { token: `rpft_a3d_${++tokenSeq}` });
    // An identical live unbound manifest is reused by the store (its token and expiry come back): use what it returns.
    const stored = await repository.storePreflightManifest(scope, { ...manifest, expiresAt: new Date(Date.now() + ttlMs) }, 16);
    return { spec, token: stored.preflightToken, expiresAt: stored.expiresAt.getTime() };
  }
  const create = (intent: string, token: string, spec = p04Requested(), user = owner, scope = a) =>
    service.create(user, scope, { schema_version: "research.run-create.v1", client_intent_id: intent, preflight_token: token, requested_spec: spec, intent_kind: "NEW" },
      `req_${intent}`);
  // A stored manifest is immutable (trigger): a test waits for its own short expiry instead of rewriting it.
  const pastExpiry = (expiresAt: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, expiresAt - Date.now()) + 40));
  const producerOf = async (intent: string) => (await pool.query("SELECT run_id, dispatch_state FROM research.run_producers WHERE client_intent_id = $1", [intent])).rows;
  const attemptsOf = async (intent: string) => (await pool.query("SELECT attempt_id FROM research.attempts WHERE client_intent_id = $1", [intent])).rowCount;

  it("an accepted intent is BOUND past its preflight TTL; the same request replays it (finishing the PENDING dispatch), never STALE, never a second run", async () => {
    const { spec, token, expiresAt } = await preflight(a, 1_500);
    await expect(create("ainl.cmd_a3d_bound", token, spec)).rejects.toMatchObject({ code: "RESEARCH_RUN_TRANSPORT_UNKNOWN" });
    const [row] = await producerOf("ainl.cmd_a3d_bound");
    expect(row).toMatchObject({ dispatch_state: "PENDING" });
    await pastExpiry(expiresAt);
    const answer = await service.intentOutcome(a, { clientIntentId: "ainl.cmd_a3d_bound", preflightTokens: [token] });
    expect(answer).toMatchObject({ state: "BOUND", runId: row.run_id, dispatchState: "PENDING", preflightToken: token });
    // The first claim's lease ran out (as the scheduler recovers it); the replay claims again and the Portal write lands.
    const job = (await pool.query("SELECT job_id, current_worker_attempt_id FROM research.jobs WHERE run_id = $1", [row.run_id])).rows[0];
    await pool.query("UPDATE research.worker_attempts SET expires_at = now() - interval '1 second' WHERE worker_attempt_id = $1", [job.current_worker_attempt_id]);
    await repository.recoverExpiredDurableJobs(a);
    await pool.query("UPDATE research.jobs SET retry_not_before = now() - interval '1 second' WHERE job_id = $1", [job.job_id]);
    handleWrite.mockImplementationOnce(async () => ({ status: 202, body: { run_id: row.run_id }, idempotencyKey: "research-run:ainl.cmd_a3d_bound", replayed: false }));
    const replay = await create("ainl.cmd_a3d_bound", token, spec);
    expect(replay).toMatchObject({ run_id: row.run_id, status: "QUEUED", replayed: true });
    expect(await producerOf("ainl.cmd_a3d_bound")).toEqual([{ run_id: row.run_id, dispatch_state: "DISPATCHED" }]);
    expect(await create("ainl.cmd_a3d_bound", token, spec)).toMatchObject({ run_id: row.run_id, replayed: true });
    expect(await attemptsOf("ainl.cmd_a3d_bound")).toBe(1);
    // A demoted account cannot replay it; the run is untouched.
    await expect(create("ainl.cmd_a3d_bound", token, spec, { ...owner, role: "USER" } as never)).rejects.toMatchObject({ code: "RESEARCH_RUN_CREATE_FORBIDDEN", status: 403 });
  });

  it("NOT_BOUND names the latest live expiry while a sent token lives, and is closed once every sent token is expired or gone", async () => {
    const live = await preflight(a, 800);
    const open = await service.intentOutcome(a, { clientIntentId: "ainl.cmd_a3d_open", preflightTokens: [live.token, "rpft_a3d_never_stored"] });
    expect(open).toMatchObject({ state: "NOT_BOUND", closed: false });
    expect((open as { openUntilUtcMs: number }).openUntilUtcMs).toBeGreaterThan(Date.now());
    await pastExpiry(live.expiresAt);
    expect(await service.intentOutcome(a, { clientIntentId: "ainl.cmd_a3d_open", preflightTokens: [live.token] })).toEqual({ state: "NOT_BOUND", closed: true, openUntilUtcMs: null });
    expect(await service.intentOutcome(a, { clientIntentId: "ainl.cmd_a3d_open", preflightTokens: [] })).toEqual({ state: "NOT_BOUND", closed: true, openUntilUtcMs: null });
  });

  it("the freshness re-check under the intent lock refuses a new intent whose token expired after admission read it: no attempt, run, job or producer row", async () => {
    const { spec, token, expiresAt } = await preflight(a, 1_000);
    // The race window: admission read the token fresh, then it expires before the acceptance transaction runs.
    const original = repository.createOrReplayRunProducerIntent.bind(repository);
    const spy = vi.spyOn(repository, "createOrReplayRunProducerIntent").mockImplementationOnce(async (scope, input) => {
      await pastExpiry(expiresAt);
      return original(scope, input);
    });
    await expect(create("ainl.cmd_a3d_late", token, spec)).rejects.toMatchObject({ code: "RESEARCH_RUN_PREFLIGHT_STALE", status: 409 });
    spy.mockRestore();
    expect(await attemptsOf("ainl.cmd_a3d_late")).toBe(0);
    expect(await producerOf("ainl.cmd_a3d_late")).toHaveLength(0);
    expect((await pool.query("SELECT 1 FROM research.runs r JOIN research.attempts t ON t.attempt_id = r.attempt_id WHERE t.client_intent_id = $1", ["ainl.cmd_a3d_late"])).rowCount).toBe(0);
    expect(await service.intentOutcome(a, { clientIntentId: "ainl.cmd_a3d_late", preflightTokens: [token] })).toMatchObject({ state: "NOT_BOUND", closed: true });
  });

  it("a lookup waits for an acceptance holding the intent lock and then sees its commit (never a snapshot taken before it)", async () => {
    const { spec, token } = await preflight();
    const holder = await pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`research.run_intent:${a.workspaceId}:ainl.cmd_a3d_race`]);
      const lookup = service.intentOutcome(a, { clientIntentId: "ainl.cmd_a3d_race", preflightTokens: [token] });
      await new Promise((resolve) => setTimeout(resolve, 100));
      await holder.query("COMMIT");
      expect(await lookup).toMatchObject({ state: "NOT_BOUND", closed: false });
    } finally {
      holder.release();
    }
    await expect(create("ainl.cmd_a3d_race", token, spec)).rejects.toMatchObject({ code: "RESEARCH_RUN_TRANSPORT_UNKNOWN" });
    const concurrent = await Promise.all([
      service.intentOutcome(a, { clientIntentId: "ainl.cmd_a3d_race", preflightTokens: [token] }),
      service.intentOutcome(a, { clientIntentId: "ainl.cmd_a3d_race", preflightTokens: [token] }),
    ]);
    expect(concurrent.map((row) => row.state)).toEqual(["BOUND", "BOUND"]);
  });

  it("invariant under a racing expiry: whatever the lookup answered, a closed answer is never followed by a run under that intent", async () => {
    for (let i = 0; i < 6; i += 1) {
      const intent = `ainl.cmd_a3d_inv_${i}`;
      const { spec, token } = await preflight(a, 150 + i * 20);
      const [created, looked] = await Promise.all([
        create(intent, token, spec).then(() => "ACK", (error: { code?: string }) => error.code ?? "ERR"),
        new Promise((resolve) => setTimeout(resolve, 150 + i * 20)).then(() => service.intentOutcome(a, { clientIntentId: intent, preflightTokens: [token] })),
      ]);
      const after = await service.intentOutcome(a, { clientIntentId: intent, preflightTokens: [token] });
      const runs = await producerOf(intent);
      if (looked.state === "NOT_BOUND" && looked.closed) expect([runs.length, after.state], `${intent} ${String(created)}`).toEqual([0, "NOT_BOUND"]);
      if (looked.state === "BOUND") expect(runs).toHaveLength(1);
      expect(runs.length).toBeLessThanOrEqual(1);
    }
  });

  it("same intent with a different request is the typed RESEARCH_RUN_INTENT_CONFLICT (no longer the schema-error code), and keeps the first run", async () => {
    const first = await preflight();
    await expect(create("ainl.cmd_a3d_conflict", first.token, first.spec)).rejects.toMatchObject({ code: "RESEARCH_RUN_TRANSPORT_UNKNOWN" });
    const second = await preflight();
    await expect(create("ainl.cmd_a3d_conflict", second.token, second.spec)).rejects.toMatchObject({ code: "RESEARCH_RUN_INTENT_CONFLICT", status: 409 });
    expect(await producerOf("ainl.cmd_a3d_conflict")).toHaveLength(1);
    expect(await service.intentOutcome(a, { clientIntentId: "ainl.cmd_a3d_conflict", preflightTokens: [second.token] })).toMatchObject({ state: "BOUND", preflightToken: first.token });
  });

  it("another member's intent is FOREIGN (no run id); a non-member is refused 403, never answered NOT_BOUND", async () => {
    const { spec, token } = await preflight();
    await expect(create("ainl.cmd_a3d_foreign", token, spec)).rejects.toMatchObject({ code: "RESEARCH_RUN_TRANSPORT_UNKNOWN" });
    expect(await service.intentOutcome(b, { clientIntentId: "ainl.cmd_a3d_foreign", preflightTokens: [] })).toEqual({ state: "FOREIGN" });
    await expect(service.intentOutcome(outsider, { clientIntentId: "ainl.cmd_a3d_foreign", preflightTokens: [] })).rejects.toMatchObject({ code: "RESEARCH_RUN_CREATE_FORBIDDEN", status: 403 });
    await expect(service.intentOutcome(outsider, { clientIntentId: "ainl.cmd_a3d_absent", preflightTokens: [] })).rejects.toMatchObject({ status: 403 });
  });
});
