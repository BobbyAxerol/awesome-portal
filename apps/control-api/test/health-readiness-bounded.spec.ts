/**
 * A3-E · C2 / QE-T103 (A3 §11.1): `GET /api/control/readyz` answers within a
 * bound with real cancellation, a dependency-specific 503 the global filter
 * does not rewrite, a correlation id and no DSN; liveness stays independent;
 * repeated probes do not exhaust the pool.
 *
 * The database side is a real `pg.Pool` against a tiny PostgreSQL wire stub on
 * an ephemeral loopback port of this test process: it can complete the
 * startup handshake and then stall (paused database), never answer at all
 * (stalled accept), or answer `SELECT 1`. The stub counts the sockets it
 * accepted and the ones the client closed, so "no orphaned query" is a fact
 * the server side sees, not a promise resolved early.
 */

import { createServer, type Server, type Socket } from "node:net";

import { Controller, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Pool } from "pg";
import { afterEach, describe, expect, it } from "vitest";

import { HealthController, READINESS_PROBE_OPTIONS } from "../src/health/health.controller";
import { HttpErrorFilter } from "../src/http-error.filter";
import { CONTROL_API_CONFIG, CONTROL_API_POOL } from "../src/tokens";
import { testConfig } from "./harness";

type Mode = "STALL_ACCEPT" | "STALL_QUERY" | "OK";

interface Stub {
  port: number;
  mode: Mode;
  accepted: number;
  closed: number;
  queries: number;
  server: Server;
  sockets: Set<Socket>;
}

function message(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(5);
  head.write(type, 0, "ascii");
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
}
const AUTH_OK = message("R", Buffer.from([0, 0, 0, 0]));
const READY = message("Z", Buffer.from("I", "ascii"));
const SELECT_DONE = Buffer.concat([message("C", Buffer.from("SELECT 1\0", "ascii")), READY]);

async function stub(mode: Mode): Promise<Stub> {
  const state = { mode, accepted: 0, closed: 0, queries: 0, sockets: new Set<Socket>() } as Omit<Stub, "port" | "server">;
  const server = createServer((socket) => {
    state.accepted += 1;
    state.sockets.add(socket);
    socket.on("close", () => {
      state.closed += 1;
      state.sockets.delete(socket);
    });
    socket.on("error", () => undefined);
    let started = false;
    let buffer = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (!started) {
          if (buffer.length < 4) return;
          const length = buffer.readInt32BE(0);
          if (buffer.length < length) return;
          buffer = buffer.subarray(length);
          started = true;
          if ((state as Stub).mode === "STALL_ACCEPT") return;
          socket.write(Buffer.concat([AUTH_OK, READY]));
          continue;
        }
        if (buffer.length < 5) return;
        const length = buffer.readInt32BE(1);
        if (buffer.length < length + 1) return;
        const type = String.fromCharCode(buffer[0]!);
        buffer = buffer.subarray(length + 1);
        if (type === "Q") {
          state.queries += 1;
          if ((state as Stub).mode === "OK") socket.write(SELECT_DONE);
        }
        if (type === "X") socket.end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  return Object.assign(state, { port, server }) as Stub;
}

const SECRET_DSN = (port: number) => `postgres://portal:dsn-secret-xyz@127.0.0.1:${port}/portal_control`;

const opened: Array<{ close(): Promise<void> }> = [];
afterEach(async () => {
  for (const item of opened.splice(0).reverse()) await item.close().catch(() => undefined);
});

function poolFor(port: number, overrides: Partial<ConstructorParameters<typeof Pool>[0]> = {}): Pool {
  const pool = new Pool({ connectionString: SECRET_DSN(port), max: 10, connectionTimeoutMillis: 5_000, idleTimeoutMillis: 30_000, ...overrides });
  pool.on("error", () => undefined);
  opened.push({ close: () => pool.end() });
  return pool;
}

async function stubFor(mode: Mode): Promise<Stub> {
  const s = await stub(mode);
  opened.push({ close: () => new Promise<void>((resolve) => { for (const socket of s.sockets) socket.destroy(); s.server.close(() => resolve()); }) });
  return s;
}

const DEADLINE_MS = 400;
const controllerFor = (pool: Pool) => new HealthController(testConfig({ AUTH_MODE: "dev" }), pool, { deadlineMs: DEADLINE_MS });

async function settle(predicate: () => boolean, withinMs = 2_000): Promise<void> {
  const until = Date.now() + withinMs;
  while (!predicate() && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 10));
}

describe("A3-E C2 · bounded readiness with real cancellation", () => {
  it("a stalled database (handshake done, query never answered) answers 503 within the bound and the stalled connection is closed", async () => {
    const db = await stubFor("STALL_QUERY");
    const pool = poolFor(db.port);
    const controller = controllerFor(pool);
    const started = Date.now();
    const answer = await controller.probe();
    const elapsed = Date.now() - started;
    expect(elapsed).toBeLessThan(DEADLINE_MS + 250);
    expect(answer).toMatchObject({ ready: false, reason: "TIMEOUT" });
    expect(db.queries).toBe(1);
    // Real cancellation: the client that carried the query is destroyed, not left to hang behind a resolved race.
    await settle(() => db.closed === db.accepted);
    expect(db.closed).toBe(db.accepted);
    expect(pool.totalCount).toBe(0);
  });

  it("a database that never completes the handshake (paused) answers 503 within the bound; the late connect is destroyed, never pooled", async () => {
    const db = await stubFor("STALL_ACCEPT");
    const pool = poolFor(db.port);
    const controller = controllerFor(pool);
    const started = Date.now();
    const answer = await controller.probe();
    expect(Date.now() - started).toBeLessThan(DEADLINE_MS + 250);
    expect(answer).toMatchObject({ ready: false, reason: "TIMEOUT" });
    // pg-pool's own connection timeout ends the pending connect; the probe must not leave it in the pool afterwards.
    db.mode = "OK";
    await settle(() => pool.waitingCount === 0 && pool.idleCount === 0, 6_000);
    expect(pool.idleCount).toBe(0);
  }, 15_000);

  it("twenty concurrent probes during a stall share one in-flight check: one connection, all answered within the bound", async () => {
    const db = await stubFor("STALL_QUERY");
    const pool = poolFor(db.port, { max: 2 });
    const controller = controllerFor(pool);
    const started = Date.now();
    const answers = await Promise.all(Array.from({ length: 20 }, () => controller.probe()));
    expect(Date.now() - started).toBeLessThan(DEADLINE_MS + 250);
    expect(answers.every((answer) => !answer.ready && answer.reason === "TIMEOUT")).toBe(true);
    expect(db.accepted).toBe(1);
    // Then sequential probes for several deadlines: never more than one stalled socket open at a time, the pool never saturates.
    for (let i = 0; i < 5; i += 1) {
      await controller.probe();
      await settle(() => db.closed === db.accepted);
      expect(db.accepted - db.closed).toBe(0);
    }
    expect(pool.waitingCount).toBe(0);
  }, 15_000);

  it("a stopped database (connection refused) answers 503 at once naming the cause; recovery answers ready", async () => {
    const db = await stubFor("OK");
    const port = db.port;
    await new Promise<void>((resolve) => db.server.close(() => resolve()));
    const pool = poolFor(port);
    const controller = controllerFor(pool);
    const started = Date.now();
    const down = await controller.probe();
    expect(Date.now() - started).toBeLessThan(DEADLINE_MS);
    expect(down).toMatchObject({ ready: false, reason: "CONNECTION_REFUSED" });
    const back = await stubFor("OK");
    const recovered = await controllerFor(poolFor(back.port)).probe();
    expect(recovered).toMatchObject({ ready: true, reason: null });
  });
});

@Controller()
class EmptyController {}

describe("A3-E C2 · the HTTP answer of readyz and healthz", () => {
  async function appFor(pool: Pool): Promise<NestFastifyApplication> {
    @Module({
      controllers: [HealthController, EmptyController],
      providers: [
        { provide: CONTROL_API_CONFIG, useValue: testConfig({ AUTH_MODE: "dev" }) },
        { provide: CONTROL_API_POOL, useValue: pool },
        { provide: READINESS_PROBE_OPTIONS, useValue: { deadlineMs: DEADLINE_MS } },
      ],
    })
    class HealthTestModule {}
    const app = await NestFactory.create<NestFastifyApplication>(HealthTestModule, new FastifyAdapter(), { logger: false, abortOnError: false });
    app.useGlobalFilters(new HttpErrorFilter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    opened.push({ close: () => app.close() });
    return app;
  }

  it("a stalled database: 503 with the dependency, reason, correlation id, no-store and no DSN; the global filter does not rewrite it", async () => {
    const db = await stubFor("STALL_QUERY");
    const app = await appFor(poolFor(db.port));
    const started = Date.now();
    const response = await app.getHttpAdapter().getInstance().inject({ method: "GET", url: "/api/control/readyz", headers: { "x-request-id": "req_probe_1" } });
    expect(Date.now() - started).toBeLessThan(DEADLINE_MS + 250);
    expect(response.statusCode).toBe(503);
    const body = response.json() as Record<string, unknown>;
    expect(body).toMatchObject({
      status: "not_ready",
      service: "control-api",
      dependencies: { postgres: "unavailable" },
      checks: { postgres: { state: "unavailable", reason: "TIMEOUT", deadline_ms: DEADLINE_MS } },
      request_id: "req_probe_1",
    });
    expect(body.error).toBeUndefined();
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["x-request-id"]).toBe("req_probe_1");
    expect(response.body).not.toContain("dsn-secret-xyz");
    expect(response.body).not.toContain("127.0.0.1");
    // Liveness does not touch PostgreSQL: still ok while not ready.
    const live = await app.getHttpAdapter().getInstance().inject({ method: "GET", url: "/api/control/healthz" });
    expect(live.statusCode).toBe(200);
    expect(live.json()).toMatchObject({ status: "ok" });
  });

  it("a ready database: 200 ready naming postgres; a missing or malformed request id gets a generated one", async () => {
    const db = await stubFor("OK");
    const app = await appFor(poolFor(db.port));
    const response = await app.getHttpAdapter().getInstance().inject({ method: "GET", url: "/api/control/readyz", headers: { "x-request-id": "bad id with spaces" } });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { request_id: string };
    expect(body).toMatchObject({ status: "ready", dependencies: { postgres: "ready" }, checks: { postgres: { state: "ready", reason: null } } });
    expect(body.request_id).toMatch(/^rdy_[0-9a-f]{24}$/);
    expect(response.headers["x-request-id"]).toBe(body.request_id);
  });
});

describe("A3-E C2 · the global filter keeps a 503 a service answer", () => {
  it("an HttpException 503 elsewhere is SERVICE_UNAVAILABLE, never REQUEST_REJECTED / Invalid request", async () => {
    const { ServiceUnavailableException } = await import("@nestjs/common");
    const sent: { status?: number; body?: unknown; headers: Record<string, string> } = { headers: {} };
    const reply = {
      header(name: string, value: string) { sent.headers[name.toLowerCase()] = value; return reply; },
      status(code: number) { sent.status = code; return reply; },
      send(body: unknown) { sent.body = body; return reply; },
    };
    const host = { switchToHttp: () => ({ getResponse: () => reply, getRequest: () => ({ headers: { "x-request-id": "req_9" }, method: "GET" }) }) };
    new HttpErrorFilter().catch(new ServiceUnavailableException({ status: "not_ready" }), host as never);
    expect(sent.status).toBe(503);
    expect(sent.body).toEqual({ error: { code: "SERVICE_UNAVAILABLE", message: "Service temporarily unavailable." }, request_id: "req_9" });
  });
});
