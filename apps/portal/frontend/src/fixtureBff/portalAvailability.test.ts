// @vitest-environment node
/** Shared Playwright fixture regression, not a production capability grant. */
import type { Page, Route } from "@playwright/test";
import { describe, expect, it } from "vitest";

import { stubPortalApi } from "../../e2e/fixtures";

const PATH = "/api/v1/quantbt/ai-native/availability";
const PATTERN = `**${PATH}`;
type Handler = (route: Route) => unknown;
type Answer = NonNullable<Parameters<Route["fulfill"]>[0]>;

/** Only models the two patterns under test and reverse-registration fallback. */
async function capturedRoutes() {
  const routes: { pattern: string; handler: Handler }[] = [];
  const page = {
    route: async (pattern: string, handler: Handler) => { routes.push({ pattern, handler }); },
  };
  await stubPortalApi(page as unknown as Page);
  async function dispatch(path = PATH, method = "GET"): Promise<Answer> {
    const matching = routes.filter(({ pattern }) =>
      pattern === "**/api/**" || (pattern === PATTERN && path === PATH)).reverse();
    let answer: Answer | undefined;
    let index = 0;
    const next = async (): Promise<void> => {
      const entry = matching[index++];
      if (!entry) throw new Error("Fixture unexpectedly fell through to the network");
      await entry.handler({
        request: () => ({ url: () => `http://fixture.invalid${path}`, method: () => method }),
        fulfill: async (options: Answer) => { answer = options; },
        fallback: next,
      } as unknown as Route);
    };
    await next();
    if (!answer) throw new Error("Fixture did not answer");
    return answer;
  }
  return { routes, dispatch };
}

describe("stubPortalApi: exact synthetic availability", () => {
  it("registers exactly the availability path, not a wildcard suffix", async () => {
    const { routes } = await capturedRoutes();
    expect(routes.filter(({ pattern }) => pattern.includes("ai-native/availability"))
      .map(({ pattern }) => pattern)).toEqual([PATTERN]);
    expect(routes.findIndex(({ pattern }) => pattern === "**/api/**"))
      .toBeLessThan(routes.findIndex(({ pattern }) => pattern === PATTERN));
  });

  it("returns the contract body with private revalidation and no ETag or credentials", async () => {
    const { dispatch } = await capturedRoutes();
    const answer = await dispatch();
    expect(answer.status).toBe(200);
    expect(answer.contentType).toBe("application/json");
    expect(answer.headers).toEqual({ "cache-control": "private, no-cache" });
    expect(JSON.parse(String(answer.body))).toEqual({
      schema_version: "ai_native.availability.v1", feature_id: "AI_NATIVE_LOOP",
      state: "AVAILABLE", reason_code: null,
    });
  });

  it.each(["HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])(
    "%s falls back to the unchanged strict 501 handler", async (method) => {
      const { dispatch } = await capturedRoutes();
      const answer = await dispatch(PATH, method);
      expect(answer.status).toBe(501);
      expect(JSON.parse(String(answer.body))).toEqual({ error: {
        code: "not_stubbed", message: `visual baseline has no fixture for http://fixture.invalid${PATH}`,
      } });
    },
  );

  it.each([`${PATH}/extra`, `${PATH}/`, `${PATH}?scope=other`, "/api/v1/quantbt/ai-native/unknown"])(
    "does not broaden to %s", async (path) => {
      const { dispatch } = await capturedRoutes();
      const answer = await dispatch(path);
      expect(answer.status).toBe(501);
      expect(JSON.parse(String(answer.body)).error.code).toBe("not_stubbed");
    },
  );

  it("allows a later explicit OFF handler to win", async () => {
    const { routes, dispatch } = await capturedRoutes();
    routes.push({ pattern: PATTERN, handler: (route) => route.fulfill({
      status: 200, contentType: "application/json", headers: { "cache-control": "private, no-cache" },
      body: JSON.stringify({ schema_version: "ai_native.availability.v1",
        feature_id: "AI_NATIVE_LOOP", state: "UNAVAILABLE", reason_code: "FEATURE_OFF" }),
    }) });
    expect(JSON.parse(String((await dispatch()).body))).toEqual({
      schema_version: "ai_native.availability.v1", feature_id: "AI_NATIVE_LOOP",
      state: "UNAVAILABLE", reason_code: "FEATURE_OFF",
    });
  });
});
