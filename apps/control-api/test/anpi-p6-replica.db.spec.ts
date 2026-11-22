import { randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrateTestDatabase } from "./harness";

const baseUrl = process.env.TEST_DATABASE_URL;
const name = `portal_anpi_p6_${randomUUID().replaceAll("-", "")}`;
const workspace = "ws_anpi_p6", actor = "usr_anpi_p6";
const urlFor = (database: string) => { const u = new URL(baseUrl!); u.pathname = `/${database}`; return u.toString(); };
const processes: ChildProcess[] = [];
async function participant(url: string, time: number) {
  const child = spawn(process.execPath, [join(process.cwd(), "test/fixtures/anpi-p6-cache.cjs")], { stdio: ["pipe", "pipe", "pipe"] });
  processes.push(child);
  const readers: Array<(x: Record<string, any>) => void> = [];
  const lines: Record<string, any>[] = [];
  createInterface({ input: child.stdout! }).on("line", line => {
    const value = JSON.parse(line); const waiting = readers.shift(); if (waiting) waiting(value); else lines.push(value);
  });
  const next = () => lines.length ? Promise.resolve(lines.shift()!) : new Promise<Record<string, any>>(resolve => readers.push(resolve));
  const call = (input: Record<string, unknown>) => { const result = next(); child.stdin!.write(JSON.stringify(input) + "\n"); return result; };
  const ready = await call({ action: "init", url, time }); expect(ready.status).toBe("READY");
  return { child, ready, call, read: () => call({ action: "read", workspace, actor }) };
}

describe.skipIf(!baseUrl)("ANPI-P6 two OS-process capability participants on real PostgreSQL (no native dispatch)", () => {
  let database: Pool;
  beforeAll(async () => {
    const admin = new Pool({ connectionString: urlFor("postgres"), connectionTimeoutMillis: 3000 });
    try { await admin.query(`CREATE DATABASE ${name}`); } finally { await admin.end(); }
    await migrateTestDatabase(urlFor(name));
    database = new Pool({ connectionString: urlFor(name), max: 3, connectionTimeoutMillis: 3000 });
    await database.query("INSERT INTO portal_users (user_id,username,display_name,role,status,must_change_password) VALUES ($1,$1,$1,'USER','ACTIVE',false)", [actor]);
    await database.query("INSERT INTO workspaces (workspace_id,name,owner_user_id) VALUES ($1,$1,$2)", [workspace, actor]);
    await database.query("INSERT INTO workspace_members (workspace_id,user_id,role) VALUES ($1,$2,'OWNER')", [workspace, actor]);
  }, 120000);
  afterAll(async () => {
    for (const child of processes) if (child.exitCode === null && child.signalCode === null) {
      const exit = once(child, "exit"); child.kill("SIGKILL"); await exit;
    }
    await database?.end();
    const admin = new Pool({ connectionString: urlFor("postgres"), connectionTimeoutMillis: 3000 });
    try { await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`); } finally { await admin.end(); }
  });
  it("R04: a revocation from a clock-behind replica invalidates both warm caches before their one-hour TTL", async () => {
    const high = Date.now() + 3600000, low = high - 86400000;
    const first = await participant(urlFor(name), high), second = await participant(urlFor(name), high);
    expect(first.ready.pid).not.toBe(second.ready.pid);
    for (const p of [first, second]) {
      expect(await p.read()).toMatchObject({ status: "PASS", source: "BRIDGE", queries: 1 });
      expect(await p.read()).toMatchObject({ status: "PASS", queries: 1 });
    }
    expect(await first.call({ action: "invalidate", workspace, actor, reason: "AUTH_REVOKED", time: low })).toMatchObject({ status: "INVALIDATED" });
    const rows = await database.query("SELECT count(*)::int AS count, min(created_at_utc_ms)::text AS time FROM ai_native.provider_cache_invalidations WHERE workspace_id=$1 AND actor_user_id=$2", [workspace, actor]);
    expect(rows.rows[0]).toEqual({ count: 1, time: String(low) });
    expect(await second.read()).toMatchObject({ status: "PASS", queries: 2, as_of: high });
    expect(await first.read()).toMatchObject({ status: "PASS", queries: 2, as_of: low });
    expect(await second.read()).toMatchObject({ queries: 2 });
    for (const p of [first, second]) expect(await p.call({ action: "close" })).toMatchObject({ status: "CLOSED" });
  }, 30000);
});
