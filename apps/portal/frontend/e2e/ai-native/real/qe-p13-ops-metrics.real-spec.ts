/**
 * QE-T103 · metrics read ACL on the cell (A2 §17; S12-P13). Lane DOMAIN_API_REAL.
 *
 * `GET ops/metrics` through the gateway, signed in as each cell actor: the Portal ADMIN reads the in-process registry
 * (PERMITTED, lane IN_PROCESS, typed absence: a measure never observed has a null count, never 0); a workspace USER and a
 * user outside the workspace read `access.state NOT_PERMITTED` with `metrics: null`. The rest of QE-T103 (staging and
 * lexical retention, readiness dependency, log ACL) is `cell/ops_check.sh`.
 */
import { expect, test } from "@playwright/test";

import { observe, signedIn, writeReceipt, type Actor } from "./cell";

const URL = "/api/v1/quantbt/ai-native/ops/metrics";

test("QE-P13-ops-metrics: ops metrics answer the Portal ADMIN only; everyone else reads NOT_PERMITTED with no values", async ({ browser }) => {
  const assertions: string[] = [];
  const entries: ReturnType<typeof observe>["entries"] = [];
  const actors: Actor[] = ["cell-admin", "cell-researcher", "cell-outsider"];
  for (const actor of actors) {
    const context = await signedIn(browser, actor);
    const page = await context.newPage();
    const network = observe(page);
    const response = await page.request.get(URL);
    expect(response.status(), actor).toBe(200);
    /* A `page.request` read fires no page event, so `observe` never sees it. */
    entries.push({ method: "GET", path: URL, status: response.status(), requestId: response.headers()["x-request-id"] ?? null, at: new Date().toISOString() });
    const body = await response.json();
    if (actor === "cell-admin") {
      expect(body.access).toEqual({ state: "PERMITTED", reason_code: null });
      expect(body.metrics).not.toBeNull();
      const measures = body.metrics.measures as { measure: string; state: string; count: number | null }[];
      for (const measure of measures) {
        if (measure.state !== "MEASURED") expect(measure.count, `${measure.measure} ${measure.state}`).toBeNull();
      }
      expect(measures.length).toBeGreaterThan(0);
      expect(measures.filter((m) => m.state === "MEASURED").length).toBeGreaterThan(0);
      const series = body.metrics.series as { measure: string; count: number }[];
      expect(series.length).toBeGreaterThan(0);
      for (const measure of measures.filter((m) => m.state === "MEASURED")) {
        if (measure.measure !== "db_write_rate") expect(measure.count, measure.measure).toBe(series.filter((row) => row.measure === measure.measure).reduce((sum, row) => sum + row.count, 0));
      }
      const modelBefore = measures.find((m) => m.measure === "model_latency_ms")?.count ?? 0;
      const states = measures.reduce<Record<string, number>>((all, m) => ({ ...all, [m.state]: (all[m.state] ?? 0) + 1 }), {});
      assertions.push(`cell-admin (ADMIN) → 200 PERMITTED · ${measures.length} measures ${JSON.stringify(states)} · ${body.metrics.series.length} series · ${body.metrics.counters.length} counters · every measure not MEASURED has count null`);
      /* A person's turn is one more model call in the registry, read a second time. */
      await page.goto("/research/quantbt/ai-native/write");
      await page.getByRole("textbox", { name: "Message" }).fill(`QE-P13 metrics ${Date.now()}`);
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
      let modelAfter = 0;
      await expect.poll(async () => {
        const again = await (await page.request.get(URL)).json();
        modelAfter = (again.metrics.measures as typeof measures).find((m) => m.measure === "model_latency_ms")?.count ?? 0;
        return modelAfter;
      }, { timeout: 120_000, intervals: [2_000] }).toBeGreaterThan(modelBefore);
      assertions.push(`each MEASURED count equals the sum of its series; one turn sent on 02 moves model_latency_ms from ${modelBefore} to ${modelAfter} on a second read`);
    } else {
      expect(body.access).toEqual({ state: "NOT_PERMITTED", reason_code: "PORTAL_ADMIN_REQUIRED" });
      expect(body.metrics).toBeNull();
      assertions.push(`${actor} → 200 NOT_PERMITTED (PORTAL_ADMIN_REQUIRED), metrics null`);
    }
    entries.push(...network.entries);
    await context.close();
  }
  writeReceipt({
    test_id: "QE-P13-ops-metrics",
    mapped_requirement_ids: ["QE-T103", "QF-BE-01"],
    lane: "DOMAIN_API_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors, actor_roles: ["ADMIN", "USER", "USER"], provider_mode: "TEST_ADAPTER",
    assertions, network: entries, canonical_run_refs: [],
    persistence_assertion_refs: ["the registry is in-process: values are those of the running control-api, not a deployment metric"],
    expected_source_refs: ["GET /ai-native/ops/metrics per signed-in actor"],
    limitation: "the read is a request through the gateway, not a screen (no 00–06 screen shows ops metrics); a metrics export pipeline is not part of the cell and is not checked",
  });
});
