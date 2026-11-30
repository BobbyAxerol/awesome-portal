import { randomBytes } from "node:crypto";
import { Controller, Get, Headers, Inject, Optional, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { Pool, PoolClient, QueryConfig } from "pg";
import { ControlApiConfig } from "../config";
import { isReadStoreUnavailable } from "../db/read-unavailable";
import { CONTROL_API_CONFIG, CONTROL_API_POOL, EXECUTION_DATA_POOL } from "../tokens";
import { enabledProfiles } from "../execution/profile-projection.worker";
import { readProjectionLag } from "./projection-lag";

/**
 * A3-E C2 (QE-T103, A3 §11.1): the readiness probe's bound. The compose
 * healthcheck allows 5 s per probe every 10 s; 2 s leaves the HTTP answer
 * and the container's `node -e fetch` well inside it.
 */
export const READINESS_DEADLINE_MS = 2_000;
export const READINESS_PROBE_OPTIONS = Symbol("READINESS_PROBE_OPTIONS");
export interface ReadinessProbeOptions { deadlineMs: number }

/** Why PostgreSQL is not ready, as a fixed code: never an error message, SQL, host or DSN. */
export type ReadinessReason = "TIMEOUT" | "POOL_SATURATED" | "CONNECTION_REFUSED" | "CONNECTION_LOST" | "DATABASE_STARTING_OR_STOPPING" | "QUERY_FAILED";
export interface ReadinessProbe { ready: boolean; reason: ReadinessReason | null; elapsedMs: number }

const REQUEST_ID = /^[A-Za-z0-9_-]{1,100}$/;

function reasonOf(error: unknown): ReadinessReason {
  const code = typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : "";
  if (code === "ECONNREFUSED") return "CONNECTION_REFUSED";
  if (/^57P0[123]$/.test(code)) return "DATABASE_STARTING_OR_STOPPING";
  if (error instanceof Error && error.message === "Query read timeout") return "TIMEOUT";
  return isReadStoreUnavailable(error) ? "CONNECTION_LOST" : "QUERY_FAILED";
}

@Controller("/api/control")
export class HealthController {
  private readonly deadlineMs: number;
  /** One check in flight at a time: repeated probes during a stall share it instead of queueing on the pool. */
  private inflight: Promise<ReadinessProbe> | null = null;

  constructor(
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
    @Inject(CONTROL_API_POOL) private readonly pool: Pool,
    @Optional() @Inject(READINESS_PROBE_OPTIONS) options: ReadinessProbeOptions | null = null,
    @Optional() @Inject(EXECUTION_DATA_POOL) private readonly executionPool?: Pool,
  ) {
    this.deadlineMs = options?.deadlineMs ?? READINESS_DEADLINE_MS;
  }

  /**
   * Per-profile snapshot age and lag state (OK / LAGGING / STALE).  A signal
   * only: it always answers 200 and is not consulted by readyz, so a stalled
   * profile can never cause a restart loop.  Scalars only; no payload, no secret.
   */
  @Get("/healthz/projection-lag")
  async projectionLag() {
    const workspaceId = this.config.EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID;
    if (this.config.FEATURE_EXECUTION_LOCAL_PROJECTION !== "true" || !workspaceId || !this.executionPool) {
      return { status: "disabled", profiles: [] };
    }
    return await readProjectionLag(this.executionPool, workspaceId, enabledProfiles(this.config), {
      laggingSeconds: this.config.EXECUTION_PROJECTION_LAG_LAGGING_SECONDS,
      staleSeconds: this.config.EXECUTION_PROJECTION_LAG_STALE_SECONDS,
    });
  }

  @Get("/healthz")
  health() {
    return {
      status: "ok",
      service: "control-api",
      version: "0.1.0",
      /*
       * Which source this build came from.
       *
       * dev-portal builds from a working tree, not from a git ref, so "it is
       * on branch X" is a guess unless the running process says otherwise.
       * Today that guess was wrong in a way nobody could see: the deploy
       * printed "image match" for both containers, which only compares the
       * running container to the `:dev` tag and says nothing about whether
       * that tag was rebuilt from the current source.
       *
       * `unknown` is the honest default when the deploy did not stamp one —
       * never a made-up commit, and never silence.
       */
      build_commit: process.env.PORTAL_BUILD_COMMIT ?? "unknown",
      /** `true` when the tree had uncommitted changes at build time. */
      build_dirty: process.env.PORTAL_BUILD_DIRTY === "true",
    };
  }

  /**
   * A3-E C2: the answer is written here, not thrown, so the global filter
   * never turns a dependency 503 into `Invalid request`; it names the
   * dependency and a fixed reason, carries the request's correlation id (or
   * a generated one) and is never cached. Liveness (`/healthz`) never reads
   * PostgreSQL, so a database outage marks the process not ready, not dead.
   */
  @Get("/readyz")
  async ready(@Res({ passthrough: true }) reply?: FastifyReply, @Headers("x-request-id") requestIdHeader?: string) {
    const requestId = typeof requestIdHeader === "string" && REQUEST_ID.test(requestIdHeader)
      ? requestIdHeader : `rdy_${randomBytes(12).toString("hex")}`;
    const probe = await this.probe();
    const postgres = { state: probe.ready ? "ready" : "unavailable", reason: probe.reason, elapsed_ms: probe.elapsedMs, deadline_ms: this.deadlineMs };
    reply?.header("cache-control", "no-store").header("x-request-id", requestId);
    if (probe.ready) {
      return {
        status: "ready",
        service: "control-api",
        version: "0.1.0",
        auth_mode: this.config.AUTH_MODE,
        dependencies: { postgres: "ready" },
        checks: { postgres },
        request_id: requestId,
      };
    }
    reply?.status(503);
    return {
      status: "not_ready",
      service: "control-api",
      version: "0.1.0",
      dependencies: { postgres: "unavailable" },
      checks: { postgres },
      request_id: requestId,
    };
  }

  /** The bounded PostgreSQL check; concurrent callers share the one in flight. Never rejects. */
  probe(): Promise<ReadinessProbe> {
    this.inflight ??= this.check().finally(() => { this.inflight = null; });
    return this.inflight;
  }

  /**
   * `SELECT 1` under one deadline that covers both waiting for a pool client
   * and the query. At the deadline the client is destroyed (its socket
   * closed, so no query is left running behind a settled race), and a client
   * the pool hands over after the deadline is destroyed on arrival instead of
   * being returned for reuse.
   */
  private async check(): Promise<ReadinessProbe> {
    const started = Date.now();
    let client: PoolClient | null = null;
    let settled = false;
    const release = (destroy: boolean) => {
      const held = client;
      client = null;
      held?.release(destroy);
    };
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<ReadinessReason>((resolve) => {
      timer = setTimeout(() => resolve(this.pool.totalCount >= (this.pool.options.max ?? 10) && client === null ? "POOL_SATURATED" : "TIMEOUT"), this.deadlineMs);
    });
    const work = (async (): Promise<ReadinessReason | null> => {
      const acquired = await this.pool.connect();
      if (settled) {
        acquired.release(true);
        return "TIMEOUT";
      }
      client = acquired;
      try {
        // pg's per-query read timeout (not in @types/pg's QueryConfig): the client side gives up even if the deadline timer lags.
        await acquired.query({ text: "SELECT 1", query_timeout: this.deadlineMs } as QueryConfig);
        if (!settled) release(false);
        return null;
      } catch (error) {
        if (!settled) release(true);
        return reasonOf(error);
      }
    })().catch((error: unknown) => reasonOf(error));
    try {
      const reason = await Promise.race([work, deadline]);
      return { ready: reason === null, reason, elapsedMs: Date.now() - started };
    } finally {
      settled = true;
      if (timer) clearTimeout(timer);
      release(true);
    }
  }
}
