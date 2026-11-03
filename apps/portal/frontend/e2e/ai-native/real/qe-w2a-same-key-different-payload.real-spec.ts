/**
 * W2A · A3 §6.6 "same-key/different-payload" on the cell, at the canonical authority. Lane DOMAIN_API_REAL (Research's own
 * routes from the browser context, the calls New Run and an AI Native dispatch make; no page step, no injected response).
 *
 * Two live preflights of the built-in Delta that differ in their requested spec (windows), then two run creates sent at the
 * same time under ONE client intent, each with its own token and spec. Proves:
 *  - exactly one is accepted (202, or 503 RESEARCH_RUN_TRANSPORT_UNKNOWN when the Portal dispatch answer is late: the intent is
 *    durable either way) and the other is the typed 409 RESEARCH_RUN_INTENT_CONFLICT (never CREATE_INVALID, never a second run);
 *  - sending the losing request again is the same 409; sending the winning request again is the same run (replayed);
 *  - the canonical rows of the intent are one attempt, one run, one job and one producer row (cell psql, read-only).
 * The run is cancelled at the end (Research's cancel route). Not run by W2A (the cell was busy); the lead runs it in the closing.
 * Unit / DB halves: `ai-native-w2a-intent-faults.db.spec.ts` (concurrent), `research-a3d-intent-lookup.db.spec.ts` (sequential).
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

test.setTimeout(20 * 60_000);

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

test("QE-W2A-same-key: two creates under one client intent with different requests → one run, the other the typed RESEARCH_RUN_INTENT_CONFLICT", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const assertions: string[] = [];
  const intent = `qe-w2a-samekey-${randomUUID()}`;
  const h = await headers(context);
  const specs = [await deltaSpec(context, "2026-08-15T00:00"), await deltaSpec(context, "2026-08-14T00:00")];
  const tokens: string[] = [];
  for (const requested_spec of specs) {
    const preflight = await context.request.post("/api/v1/research/preflights", { headers: h, data: { requested_spec } });
    expect(preflight.status(), await preflight.text()).toBeLessThan(300);
    tokens.push((await preflight.json()).preflight_token);
  }
  expect(tokens[0]).not.toBe(tokens[1]);
  const send = (i: number) => context.request.post("/api/v1/research/runs", { headers: h,
    data: { schema_version: "research.run-create.v1", client_intent_id: intent, preflight_token: tokens[i], requested_spec: specs[i] } });
  const answers = await Promise.all([send(0), send(1)]);
  const bodies = await Promise.all(answers.map(async (response) => ({ status: response.status(), body: await response.json().catch(() => null) as Record<string, any> | null })));
  assertions.push(`concurrent creates under ${intent}: ${bodies.map((row) => `${row.status} ${row.body?.error?.code ?? row.body?.run_id ?? ""}`).join(" · ")}`);
  const conflict = bodies.findIndex((row) => row.status === 409);
  expect(conflict, "one create is the typed conflict").toBeGreaterThanOrEqual(0);
  expect(bodies[conflict]!.body?.error?.code).toBe("RESEARCH_RUN_INTENT_CONFLICT"); // Research errors are `{ error: { code } }` (http-error.filter.ts)
  const winner = 1 - conflict;
  expect([202, 503]).toContain(bodies[winner]!.status);
  if (bodies[winner]!.status === 503) expect(bodies[winner]!.body?.error?.code).toBe("RESEARCH_RUN_TRANSPORT_UNKNOWN");

  const again = await send(conflict);
  expect(again.status()).toBe(409);
  expect((await again.json()).error?.code).toBe("RESEARCH_RUN_INTENT_CONFLICT");
  let runId = bodies[winner]!.body?.run_id as string | undefined;
  await expect.poll(async () => {
    const replay = await send(winner);
    const body = await replay.json();
    if (replay.status() === 202) runId = body.run_id;
    return replay.status() === 202 ? body.replayed : body.error?.code;
  }, { timeout: 120_000, intervals: [5_000] }).toBe(true);
  assertions.push(`the losing request again: 409 RESEARCH_RUN_INTENT_CONFLICT; the winning request again: 202 replayed ${runId}`);

  const counts = await psql(`SELECT
      (SELECT count(*) FROM research.attempts WHERE client_intent_id = '${intent}') || ',' ||
      (SELECT count(*) FROM research.runs r JOIN research.attempts t ON t.workspace_id = r.workspace_id AND t.attempt_id = r.attempt_id WHERE t.client_intent_id = '${intent}') || ',' ||
      (SELECT count(*) FROM research.jobs j JOIN research.run_producers p ON p.workspace_id = j.workspace_id AND p.job_id = j.job_id WHERE p.client_intent_id = '${intent}') || ',' ||
      (SELECT count(*) FROM research.run_producers WHERE client_intent_id = '${intent}')`);
  expect(counts).toBe("1,1,1,1");
  assertions.push(`canonical rows of the intent (attempts, runs, jobs, producers; cell psql read-only): ${counts}`);

  const cancel = await context.request.post(`/api/v1/research/runs/${runId}/cancel`, { headers: h,
    data: { workspace_id: workspaceOf("cell-admin"), reason: `QE-W2A ${NONCE}: same-key fault run, not needed` } });
  assertions.push(`cleanup: cancel ${runId} → ${cancel.status()}`);

  writeReceipt({
    test_id: "QE-W2A-same-key", mapped_requirement_ids: ["A3 §6.1", "A3 §6.6", "BR-67", "DX-A3D-4"], lane: "DOMAIN_API_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL", actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "OFF",
    assertions, network: [], canonical_run_refs: runId ? [runId] : [],
    persistence_assertion_refs: ["research.attempts / runs / jobs / run_producers of the intent (cell psql, read-only)", "repeat of both requests after the race"],
    expected_source_refs: ["POST /api/v1/research/runs (ResearchRunCreateService.create)", "research.run_producers"],
    limitation: "API lane (the same call New Run and an AI Native dispatch make); the built-in Delta run is cancelled after the check",
  });
  await context.close();
});
