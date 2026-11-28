/**
 * QE-T003 / QE-T004 / QE-T097 (partial) · the cell answers the AI Native
 * shell for real actors, and the server — not the UI — enforces the
 * researcher and outsider limits. Lane BROWSER_DOMAIN_REAL.
 */
import { expect, test } from "@playwright/test";

import { ORIGIN, ROOT, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

test("QE-T003: admin opens the Loop Map on the cell; sessions come from the real Control API", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const sessions = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/v1/quantbt/ai-native/sessions");
  await page.goto(ROOT);
  const response = await sessions;
  expect(response.status()).toBe(200);
  await expect(page.locator("main")).toBeVisible();
  const assertions = [
    "GET /api/v1/quantbt/ai-native/sessions answered 200 by the cell",
    "the AI Native shell rendered a main landmark",
  ];
  writeReceipt({ test_id: "QE-T003-admin-shell",
    actors: ["cell-admin"],
    persistence_assertion_refs: ["the shell's session list is GET /sessions from the cell DB (200), drawn after the read answers"],
    expected_source_refs: ["GET /api/v1/quantbt/ai-native/sessions (the shell renders only what the server lists)"], mapped_requirement_ids: ["QE-T003", "QE-T097"],
    lane: "BROWSER_DOMAIN_REAL", status: "PASS", actor_roles: ["ADMIN"], provider_mode: "OFF",
    assertions, network: network.entries });
  await context.close();
});

test("QE-T004: researcher is refused workspace totals and ops metrics by the server", async ({ browser }) => {
  const context = await signedIn(browser, "cell-researcher");
  const workspace = workspaceOf("cell-admin");
  const totals = await context.request.get(`/api/v1/quantbt/ai-native/usage/totals?workspace_id=${workspace}&from_utc_ms=0&scope=WORKSPACE`);
  const metrics = await context.request.get("/api/v1/quantbt/ai-native/ops/metrics");
  const totalsBody = totals.ok() ? await totals.json() : null;
  const metricsBody = metrics.ok() ? await metrics.json() : null;
  const assertions = [
    `usage totals scope WORKSPACE -> ${totals.status()} scope_applied ${JSON.stringify(totalsBody?.scope_applied ?? null)}`,
    `ops metrics -> ${metrics.status()} access ${JSON.stringify(metricsBody?.access?.state ?? null)}`,
  ];
  expect(totals.status()).toBe(200);
  expect(totalsBody?.scope_applied).toBe("ACTOR");
  expect(metricsBody?.access?.state).toBe("NOT_PERMITTED");
  writeReceipt({ test_id: "QE-T004-researcher-negatives",
    actors: ["cell-researcher"],
    persistence_assertion_refs: ["usage totals and ops metrics are computed by the server from the cell DB for each request (no client state)"],
    expected_source_refs: ["usage totals policy: scope WORKSPACE needs ADMIN, a member gets ACTOR (scope_applied)", "ops metrics access policy: NOT_PERMITTED for role USER"], mapped_requirement_ids: ["QE-T004", "QE-T074"],
    lane: "DOMAIN_API_REAL", status: "PASS", actor_roles: ["USER"], provider_mode: "OFF",
    assertions, network: [] });
  await context.close();
});

test("QE-T004: outsider cannot read the admin's session; the admin can", async ({ browser }) => {
  const admin = await signedIn(browser, "cell-admin");
  const created = await admin.request.post("/api/v1/quantbt/ai-native/sessions", {
    headers: { "x-portal-csrf": await csrf(admin), Origin: ORIGIN },
    data: { mode: "ASK", title: "QE-T004 outsider probe", idempotency_key: `qe-t004-${Date.now()}` },
  });
  const createdBody = await created.json().catch(() => null);
  const sessionId: string | undefined = createdBody?.session?.session_id ?? createdBody?.session_id;
  expect([200, 201]).toContain(created.status());
  expect(sessionId).toBeTruthy();
  const own = await admin.request.get(`/api/v1/quantbt/ai-native/sessions/${sessionId}/snapshot`);
  const outsider = await signedIn(browser, "cell-outsider");
  const foreign = await outsider.request.get(`/api/v1/quantbt/ai-native/sessions/${sessionId}/snapshot`);
  const foreignBody = await foreign.json().catch(() => null);
  const assertions = [
    `admin POST sessions -> ${created.status()}`,
    `admin GET own session snapshot -> ${own.status()}`,
    `outsider GET admin session snapshot -> ${foreign.status()} ${JSON.stringify(foreignBody?.error?.code ?? null)}`,
  ];
  expect(own.status()).toBe(200);
  expect(foreign.status()).toBe(404);
  writeReceipt({ test_id: "QE-T004-outsider-session",
    actors: ["cell-admin", "cell-outsider"],
    persistence_assertion_refs: ["the session the admin created by POST is re-read by GET /snapshot (200) from the cell DB"],
    expected_source_refs: ["workspace isolation: a non-member reads a neutral 404 (AI_NATIVE_SESSION_NOT_FOUND), no id echoed"], mapped_requirement_ids: ["QE-T004", "QE-T073"],
    lane: "DOMAIN_API_REAL", status: "PASS", actor_roles: ["ADMIN", "USER"], provider_mode: "OFF",
    assertions, network: [] });
  await admin.close();
  await outsider.close();
});
