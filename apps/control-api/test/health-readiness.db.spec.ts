/**
 * A3-E C2 · QE-T103 DB lane: the bounded readiness probe against a real
 * PostgreSQL (`TEST_DATABASE_URL`, skipped without it). Proves on the server
 * side, through `pg_stat_activity`, that a timed-out probe leaves no
 * connection or query behind and that repeated probes never grow the
 * connection count past the pool; a pool held by slow work answers
 * POOL_SATURATED within the bound and ready again once it is free. The
 * stalled / refused database cases are in health-readiness-bounded.spec.ts;
 * the docker pause / stop of a cell PostgreSQL is `cell/ops_check.sh`.
 */

import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { HealthController } from "../src/health/health.controller";
import { testConfig } from "./harness";

const url = process.env.TEST_DATABASE_URL;
const APP = `a3e_readyz_${randomUUID().slice(0, 8)}`;
const DEADLINE_MS = 500;

describe.skipIf(!url)("A3-E C2 · readiness on a real PostgreSQL", () => {
  let pool: Pool;
  let observer: Pool;
  let controller: HealthController;

  const ours = async () => (await observer.query<{ n: string }>(
    "SELECT count(*)::text AS n FROM pg_stat_activity WHERE application_name = $1", [APP])).rows[0]!.n;
  const oursRunning = async () => (await observer.query<{ n: string }>(
    "SELECT count(*)::text AS n FROM pg_stat_activity WHERE application_name = $1 AND state = 'active'", [APP])).rows[0]!.n;

  beforeAll(() => {
    pool = new Pool({ connectionString: url, max: 3, connectionTimeoutMillis: 5_000, application_name: APP });
    pool.on("error", () => undefined);
    observer = new Pool({ connectionString: url, max: 1 });
    controller = new HealthController(testConfig({ AUTH_MODE: "dev" }), pool, { deadlineMs: DEADLINE_MS });
  });
  afterAll(async () => {
    await pool?.end();
    await observer?.end();
  });

  it("answers ready on a healthy database and returns its client to the pool", async () => {
    const reply = { header: () => reply, status: () => reply };
    await expect(controller.ready(reply as never, "req_db_1")).resolves.toMatchObject({
      status: "ready", dependencies: { postgres: "ready" }, checks: { postgres: { state: "ready" } }, request_id: "req_db_1",
    });
    expect(pool.idleCount).toBe(1);
  });

  it("a pool held by slow work answers POOL_SATURATED within the bound, leaks nothing, and is ready once the work ends", async () => {
    const held = await Promise.all([pool.connect(), pool.connect(), pool.connect()]);
    const slow = held.map((client) => client.query("SELECT pg_sleep(1.5)"));
    const started = Date.now();
    const answers = await Promise.all(Array.from({ length: 25 }, () => controller.probe()));
    expect(Date.now() - started).toBeLessThan(DEADLINE_MS + 300);
    expect(answers.every((answer) => !answer.ready && answer.reason === "POOL_SATURATED")).toBe(true);
    expect(Number(await ours())).toBe(3);
    await Promise.all(slow);
    held.forEach((client) => client.release());
    // The one waiter the probe left in the pool got a client after the deadline and destroyed it on arrival.
    for (let i = 0; i < 50 && pool.waitingCount > 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(pool.waitingCount).toBe(0);
    expect((await controller.probe()).ready).toBe(true);
    expect(Number(await ours())).toBeLessThanOrEqual(3);
  });

  it("two hundred sequential probes never grow the server-side connection count or leave a query running", async () => {
    for (let i = 0; i < 200; i += 1) expect((await controller.probe()).ready).toBe(true);
    expect(Number(await ours())).toBeLessThanOrEqual(3);
    expect(Number(await oursRunning())).toBe(0);
  });
});
