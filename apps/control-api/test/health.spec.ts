import { describe, expect, it, vi } from "vitest";
import { HealthController } from "../src/health/health.controller";
import { testConfig } from "./harness";

describe("control API health contract", () => {
  it("keeps liveness independent from PostgreSQL and proves PostgreSQL readiness", async () => {
    const release = vi.fn();
    const query = vi.fn().mockResolvedValue({ rows: [{ "?column?": 1 }] });
    const connect = vi.fn().mockResolvedValue({ query, release });
    const controller = new HealthController(testConfig({ AUTH_MODE: "dev" }), { connect, totalCount: 0, options: { max: 10 } } as never);

    expect(controller.health()).toMatchObject({ status: "ok", service: "control-api" });
    await expect(controller.ready()).resolves.toMatchObject({
      status: "ready",
      dependencies: { postgres: "ready" },
    });
    expect(query).toHaveBeenCalledWith(expect.objectContaining({ text: "SELECT 1" }));
    expect(release).toHaveBeenCalledWith(false);
  });

  // A3-E C2: the 503 is written by the controller (bounded, dependency-specific); test/health-readiness-bounded.spec.ts covers the HTTP answer.
  it("fails readiness closed when PostgreSQL is unavailable", async () => {
    const connect = vi.fn().mockRejectedValue(Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }));
    const status = vi.fn();
    const reply = { header: vi.fn(() => reply), status };
    const controller = new HealthController(testConfig({ AUTH_MODE: "dev" }), { connect, totalCount: 0, options: { max: 10 } } as never);

    await expect(controller.ready(reply as never)).resolves.toMatchObject({
      status: "not_ready",
      dependencies: { postgres: "unavailable" },
      checks: { postgres: { reason: "CONNECTION_REFUSED" } },
    });
    expect(status).toHaveBeenCalledWith(503);
  });
});
