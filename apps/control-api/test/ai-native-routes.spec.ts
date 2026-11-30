/**
 * AI Native route wiring without a database: the Nest module resolves, every
 * route is gated by `FEATURE_AI_NATIVE` (404 `AI_NATIVE_NOT_ENABLED` before
 * the session guard), and with the flag on an unauthenticated call is a 401.
 * The pool points at a closed port; none of these paths may touch it.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

import { createControlApiApp } from "../src/app";
import { AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE } from "../src/ai-native/session.contract";
import { testConfig } from "./harness";

const ROUTES: Array<[method: "GET" | "POST" | "PATCH", url: string]> = [
  ["GET", "/api/v1/quantbt/ai-native/sessions"],
  ["POST", "/api/v1/quantbt/ai-native/sessions"],
  ["GET", "/api/v1/quantbt/ai-native/sessions/ses_aaaaaaaaaaaaaaaaaaaa/snapshot"],
  ["GET", "/api/v1/quantbt/ai-native/sessions/ses_aaaaaaaaaaaaaaaaaaaa/events"],
  ["PATCH", "/api/v1/quantbt/ai-native/sessions/ses_aaaaaaaaaaaaaaaaaaaa/context"],
  ["POST", "/api/v1/quantbt/ai-native/sessions/ses_aaaaaaaaaaaaaaaaaaaa/messages"],
  ["POST", "/api/v1/quantbt/ai-native/turns/trn_aaaaaaaaaaaaaaaaaaaa/retry"],
  ["POST", "/api/v1/quantbt/ai-native/tasks/tsk_aaaaaaaaaaaaaaaaaaaa/control"],
  ["POST", "/api/v1/quantbt/ai-native/interactions/int_aaaaaaaaaaaaaaaaaaaa/reply"],
  ["GET", "/api/v1/quantbt/ai-native/sessions/ses_aaaaaaaaaaaaaaaaaaaa/usage"],
  ["GET", "/api/v1/quantbt/ai-native/sessions/ses_aaaaaaaaaaaaaaaaaaaa/activity"],
];

async function boot(flag: "true" | "false") {
  const config = testConfig({ DATABASE_URL: "postgres://nobody:nothing@127.0.0.1:1/none", FEATURE_AI_NATIVE: flag });
  const pool = new Pool({ connectionString: config.DATABASE_URL, connectionTimeoutMillis: 200 });
  const app = await createControlApiApp(config, pool);
  return { app, pool };
}

describe("AI Native routes · feature gate and session guard", () => {
  let off: Awaited<ReturnType<typeof boot>>;
  let on: Awaited<ReturnType<typeof boot>>;

  beforeAll(async () => {
    off = await boot("false");
    on = await boot("true");
  });

  afterAll(async () => {
    for (const item of [off, on]) {
      await item?.app.close();
      await item?.pool.end();
    }
  });

  it("answers 404 AI_NATIVE_NOT_ENABLED on every route when the flag is off", async () => {
    for (const [method, url] of ROUTES) {
      const response = await off.app.inject({ method, url, headers: { "x-request-id": "req-gate-1" }, payload: method === "GET" ? undefined : {} });
      expect(response.statusCode, `${method} ${url}`).toBe(404);
      expect(response.json()).toEqual({
        error: { code: "AI_NATIVE_NOT_ENABLED", message: AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE },
        request_id: "req-gate-1",
      });
    }
  });

  it("requires a Portal session on every route when the flag is on", async () => {
    for (const [method, url] of ROUTES) {
      const response = await on.app.inject({ method, url, payload: method === "GET" ? undefined : {} });
      expect(response.statusCode, `${method} ${url}`).toBe(401);
      expect(response.json().error.code).toBe("SESSION_REQUIRED");
    }
  });
});
