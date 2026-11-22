/**
 * W2A · A3 §6.1 / §6.6 retention variant past the preflight TTL on the cell: a lookup after the intent's retention.
 * Lane DOMAIN_API_REAL (Research's own routes from the browser context; no page step, no injected response, no SQL write).
 *
 * Setup: three live preflights of the built-in Delta with different requests: P1 is accepted under intent I1 (its run is
 * cancelled at once), P2 is sent under nothing (an intent I2 that never reached the producer), P3 stays unused. The spec
 * then waits until all three are past their own `expires_at_utc_ms` (the cell's `RESEARCH_PREFLIGHT_TTL_SECONDS`, 10 min by
 * default) and triggers the producer's bounded expiry cleanup the only way a person does: a new preflight of the same actor
 * (`preflight.service.ts` cleans up before it stores). Proves, after the retention:
 *  - P1's manifest is kept (pinned by its accepted intent) and P2 / P3 are gone (cell psql, read-only);
 *  - the same request under I1 replays its known run (202, `replayed: true`, the same run id), never STALE / NOT_FOUND;
 *  - another request under I1 (P3's swept token) is the typed 409 RESEARCH_RUN_INTENT_CONFLICT, never a second run;
 *  - a create under I2 with P2's swept token is refused (404 RESEARCH_RUN_NOT_FOUND or 409 RESEARCH_RUN_PREFLIGHT_STALE) and
 *    writes nothing (0 attempts / producers for I2): the producer's NOT_BOUND closed proof (`lookupRunIntent`) holds;
 *  - I1 still holds exactly one attempt, run, job and producer row.
 * Not run by W2A (the cell was busy); the lead runs it in the closing. DB half: `ai-native-w2a-intent-faults.db.spec.ts`.
 */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test, type BrowserContext } from "@playwright/test";

import { ORIGIN, csrf, signedIn, workspaceOf, writeReceipt } from "./cell";

const NONCE = `${Date.now().toString(36)}`;
const CELL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..", "upgrade", "ai_native_loop", "implementation", "cell", "cell.sh");
const psql = async (sql: string) =>
  (await promisify(execFile)("bash", [CELL_SH, "compose", "exec", "-T", "portal-postgres", "psql", "-U", "portal", "-d", "portal_control", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
    { timeout: 120_000 })).stdout.trim();

test.setTimeout(40 * 60_000);

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function deltaSpec(context: BrowserContext, holdoutEnd: string): Promise<Record<string, unknown>> {
  const install = await context.request.post("/api/v1/research/run-producer/p04-delta/install", { headers: await headers(context), data: {} });
  expect(install.status(), await install.text()).toBeLessThan(300);
  const binding = await install.json();
  const release = (await (await context.request.get("/api/v1/research/quantbt/atlas")).json()).atlas.current_release;
  return {
    schema_version: "research.requested-spec.v1",
    alpha_binding: { alpha_id: binding.alpha_id, alpha_version_id: binding.alpha_version_id },
    not_publishable: false, strategy_id: binding.alpha_id, execution_route: "signal_notional", route_params: {},
    data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" },
    protocol: "three_window_decay",
    windows: { is: { start: "2026-05-01T00:00", end_exclusive: "2026-07-01T00:00" }, oos: { start: "2026-07-01T00:00", end_exclusive: "2026-08-01T00:00" },
      holdout: { start: "2026-08-01T00:00", end_exclusive: holdoutEnd } },
    optimization_mode: "mode_1_decay", optimization_schedule: "global", parameter_space_overrides: [], optuna_trials: 1, early_stopping: null,
    random_seed: null, optimization_config: {}, client: { engine_release_id: release.release_id, config_digest: release.config_digest },
  };
}

test("QE-W2A-retention: after the preflight TTL and the expiry cleanup the accepted intent still replays, another request is the typed conflict, a swept unbound token writes nothing", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const assertions: string[] = [];
  const h = await headers(context);
  const I1 = `qe-w2a-retained-${randomUUID()}`;
  const I2 = `qe-w2a-swept-${randomUUID()}`;
  const specs = [await deltaSpec(context, "2026-08-15T00:00"), await deltaSpec(context, "2026-08-13T00:00"), await deltaSpec(context, "2026-08-12T00:00")];
  const preflights: Array<{ token: string; expiresAt: number }> = [];
  for (const requested_spec of specs) {
    const response = await context.request.post("/api/v1/research/preflights", { headers: h, data: { requested_spec } });
    expect(response.status(), await response.text()).toBeLessThan(300);
    const body = await response.json();
    preflights.push({ token: body.preflight_token, expiresAt: body.expires_at_utc_ms ?? Date.parse(body.expires_at) });
  }
  const [P1, P2, P3] = preflights as [typeof preflights[0], typeof preflights[0], typeof preflights[0]];
  const create = (intent: string, token: string, spec: Record<string, unknown>) => context.request.post("/api/v1/research/runs", { headers: h,
    data: { schema_version: "research.run-create.v1", client_intent_id: intent, preflight_token: token, requested_spec: spec } });

  const accepted = await create(I1, P1.token, specs[0]!);
  const acceptedBody = await accepted.json();
  expect([202, 503], JSON.stringify(acceptedBody)).toContain(accepted.status());
  let runId = acceptedBody.run_id as string | undefined;
  if (!runId) runId = await psql(`SELECT run_id FROM research.run_producers WHERE client_intent_id = '${I1}'`);
  expect(runId).toMatch(/^rrun_[0-9a-f]{32}$/);
  const cancel = await context.request.post(`/api/v1/research/runs/${runId}/cancel`, { headers: h,
    data: { workspace_id: workspaceOf("cell-admin"), reason: `QE-W2A ${NONCE}: retention fault run, not needed` } });
  assertions.push(`setup: I1 accepted P1 → ${accepted.status()} ${runId}; cancelled → ${cancel.status()}; P2, P3 live and unused; expiries ${preflights.map((p) => new Date(p.expiresAt).toISOString()).join(", ")}`);

  const until = Math.max(P1.expiresAt, P2.expiresAt, P3.expiresAt) + 2_000;
  await expect.poll(() => Date.now() >= until, { timeout: Math.max(60_000, until - Date.now() + 60_000), intervals: [15_000] }).toBe(true);
  // The retention: the producer's bounded expiry cleanup (at most 8 of the actor's oldest expired rows per call) runs before a new
  // preflight of the same actor is stored; an identical live one is reused, so repeating it is cheap. Bounded: 30 calls.
  const keptOf = () => psql(`SELECT coalesce(string_agg(preflight_token, ',' ORDER BY preflight_token), '') FROM research.preflight_manifests
    WHERE preflight_token IN ('${P1.token}', '${P2.token}', '${P3.token}')`);
  const triggerSpec = await deltaSpec(context, "2026-08-11T00:00");
  let triggers = 0;
  for (; triggers < 30 && (await keptOf()) !== P1.token; triggers += 1) {
    const trigger = await context.request.post("/api/v1/research/preflights", { headers: h, data: { requested_spec: triggerSpec } });
    expect(trigger.status(), await trigger.text()).toBeLessThan(300);
  }
  expect(await keptOf()).toBe(P1.token);
  assertions.push(`after the TTL + ${triggers} cleanup-triggering preflights (cell psql, read-only): of P1/P2/P3 only P1 is kept (pinned by I1)`);

  const replay = await create(I1, P1.token, specs[0]!);
  const replayBody = await replay.json();
  expect(replay.status(), JSON.stringify(replayBody)).toBe(202);
  expect(replayBody).toMatchObject({ run_id: runId, replayed: true });
  const other = await create(I1, P3.token, specs[2]!);
  expect(other.status()).toBe(409);
  expect((await other.json()).error?.code).toBe("RESEARCH_RUN_INTENT_CONFLICT"); // Research errors are `{ error: { code } }` (http-error.filter.ts)
  const swept = await create(I2, P2.token, specs[1]!);
  const sweptBody = await swept.json();
  expect([`${swept.status()} ${sweptBody.error?.code}`]).toEqual([expect.stringMatching(/^(404 RESEARCH_RUN_NOT_FOUND|409 RESEARCH_RUN_PREFLIGHT_STALE)$/)]);
  assertions.push(`past the retention: I1 same request → 202 replayed ${runId}; I1 with P3 → 409 RESEARCH_RUN_INTENT_CONFLICT; I2 with swept P2 → ${swept.status()} ${sweptBody.error?.code}`);

  const rows = async (intent: string) => psql(`SELECT
      (SELECT count(*) FROM research.attempts WHERE client_intent_id = '${intent}') || ',' ||
      (SELECT count(*) FROM research.runs r JOIN research.attempts t ON t.workspace_id = r.workspace_id AND t.attempt_id = r.attempt_id WHERE t.client_intent_id = '${intent}') || ',' ||
      (SELECT count(*) FROM research.jobs j JOIN research.run_producers p ON p.workspace_id = j.workspace_id AND p.job_id = j.job_id WHERE p.client_intent_id = '${intent}') || ',' ||
      (SELECT count(*) FROM research.run_producers WHERE client_intent_id = '${intent}')`);
  expect(await rows(I1)).toBe("1,1,1,1");
  expect(await rows(I2)).toBe("0,0,0,0");
  assertions.push(`canonical rows (attempts, runs, jobs, producers): I1 ${await rows(I1)} · I2 ${await rows(I2)}`);

  writeReceipt({
    test_id: "QE-W2A-retention", mapped_requirement_ids: ["A3 §6.1", "A3 §6.6", "BR-14", "BR-63", "DX-393"], lane: "DOMAIN_API_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL", actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "OFF",
    assertions, network: [], canonical_run_refs: [runId!],
    persistence_assertion_refs: ["research.preflight_manifests after the cleanup (cell psql, read-only)", "research.attempts / runs / jobs / run_producers of I1 and I2"],
    expected_source_refs: ["POST /api/v1/research/preflights (cleanupExpiredPreflightManifests before store)", "POST /api/v1/research/runs (boundReplay past the TTL)"],
    limitation: "waits out the cell's own preflight TTL (about 10 min); the lookup itself has no browser route, so its answer is shown through the producer's replay / refusal and the canonical rows",
  });
  await context.close();
});
