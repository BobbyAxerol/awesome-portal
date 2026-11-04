/**
 * QE-T061 (the field manifest against the actual contracts and every data group), on the cell (A2 §17; S12-P15).
 * Lane DOMAIN_API_REAL (API reads from the browser context; no screen is under test).
 *
 * `quantbt_rag_field_manifest.json` classifies every published field path of the research contracts per reader operation
 * (12 378 rows, 12 groups). This spec reads the real producer bodies on the cell, one call per reader operation that needs no
 * more than a run, an alpha, a version or a dataset id (a fixed Delta run, a walk-forward Delta run, an imported run, the
 * Delta alpha), walks every JSON path of each 200 body (arrays as `[*]`) and checks each against the manifest rows of that
 * operation: a path is covered when the manifest names it, or when it lies under an object the manifest declares without
 * children (an open map, e.g. parameter values keyed by name). An uncovered path is drift between the producer and the
 * manifest and fails the spec, listed by operation; a body the manifest names only at its root (not inventoried) is a gap that
 * passes only when the manifest's `unresolved` list gives its typed reason. A call that does not answer 200 is recorded with its status and typed
 * code; the groups the reads reached are counted against the manifest's 12.
 *
 * Setup through the API (not under test): the walk-forward run (Research's own routes, ADMIN).
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext } from "@playwright/test";

import { ORIGIN, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");
const MANIFEST_PATH = join(REPO, "upgrade", "ai_native_loop", "implementation", "quantbt_rag_field_manifest.json");
const ALPHA = "delta-rsi-polynomial-alpha";

test.setTimeout(30 * 60_000);

type Field = { field_id: string; group: string; schema_path: string | null; field_type: string; reader_operation: string | string[] | null; response_status?: string[]; response_root: string };

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

/** Setup (not under test): one built-in Delta walk-forward run through Research's own routes, followed to COMPLETED. */
async function walkForwardRun(context: BrowserContext): Promise<string> {
  const h = { Origin: ORIGIN, "x-portal-csrf": await csrf(context) };
  const install = await context.request.post("/api/v1/research/run-producer/p04-delta/install", { headers: h, data: {} });
  expect(install.status(), await install.text()).toBeLessThan(300);
  const binding = await install.json();
  const release = (await getJson(context, "/api/v1/research/quantbt/atlas")).atlas.current_release;
  const requested_spec = {
    schema_version: "research.requested-spec.v1", alpha_binding: { alpha_id: binding.alpha_id, alpha_version_id: binding.alpha_version_id },
    not_publishable: false, strategy_id: binding.alpha_id, execution_route: "signal_notional", route_params: {},
    data: { dataset_id: "crypto-binance-1m", symbol: "BTCUSDT", timeframe: "1h" }, protocol: "advanced",
    walk_forward: { start: "2026-06-01T00:00:00Z", end_exclusive: "2026-07-15T00:00:00Z", split_mode: "2026-07-01T00:00:00Z", frequency: "weekly", window_mode: "expanding" },
    optimization_mode: "mode_1_decay", optimization_schedule: "global", parameter_space_overrides: [], optuna_trials: 3, early_stopping: null,
    random_seed: 42, optimization_config: {}, client: { engine_release_id: release.release_id, config_digest: release.config_digest },
  };
  const preflight = await context.request.post("/api/v1/research/preflights", { headers: h, data: { requested_spec } });
  expect(preflight.status(), await preflight.text()).toBeLessThan(300);
  const created = await context.request.post("/api/v1/research/runs", { headers: h,
    data: { schema_version: "research.run-create.v1", client_intent_id: `qe-p15-${randomUUID()}`, preflight_token: (await preflight.json()).preflight_token, requested_spec } });
  expect(created.status(), await created.text()).toBeLessThan(300);
  const body = await created.json();
  const runId = (body.run_id ?? body.run?.run_id) as string;
  await expect.poll(async () => (await getJson(context, `/api/v1/research/runs/${runId}/progress`)).current?.effective_status, { timeout: 15 * 60_000, intervals: [5_000] }).toBe("COMPLETED");
  return runId;
}

/** Every path of a JSON value: objects by key, arrays as `[*]` (each element walked), the root itself excluded. */
function pathsOf(value: unknown, at = "$", out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    const inner = `${at}[*]`;
    if (value.length > 0) out.add(inner);
    for (const item of value) pathsOf(item, inner, out);
  } else if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      const next = `${at}.${key}`;
      out.add(next);
      pathsOf(child, next, out);
    }
  }
  return out;
}

test("QE-P15-field-manifest: every path of the real producer bodies is a row of the field manifest for its reader operation, or lies under an object the manifest declares open", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) as { mapping_version: string; groups: { group: string; fields: Omit<Field, "group">[] }[]; unresolved: { item: string; reason: string }[] };
  const byOperation = new Map<string, Field[]>();
  for (const group of manifest.groups) {
    for (const field of group.fields) {
      for (const op of [field.reader_operation].flat()) {
        if (!op || !field.schema_path || (field.response_status && !field.response_status.includes("200"))) continue;
        byOperation.set(op, [...(byOperation.get(op) ?? []), { ...field, group: group.group }]);
      }
    }
  }
  assertions.push(`manifest ${manifest.mapping_version}: ${[...byOperation.values()].reduce((n, rows) => n + rows.length, 0)} (operation, path) rows over ${byOperation.size} reader operations, ${manifest.groups.length} groups`);

  /* The ids the reads need. */
  const ws = workspaceOf("cell-admin");
  const library = await getJson(context, `/api/v1/quantbt/runs?workspace_id=${ws}&status=COMPLETED&limit=50`);
  const items = (library.items ?? []) as { run_id: string; binding?: { alpha_id?: string | null; alpha_version_id?: string | null } | null }[];
  const fixed = items.find((row) => row.binding?.alpha_id === ALPHA)?.run_id;
  const imported = items.find((row) => row.binding?.alpha_id?.startsWith("qe-"));
  expect(fixed, "a COMPLETED built-in Delta run").toMatch(/^rrun_/);
  expect(imported?.run_id, "a COMPLETED imported run").toMatch(/^rrun_/);
  const wfo = await walkForwardRun(context);
  const versionId = (await getJson(context, `/api/v1/research/runs/${fixed}/requested-spec`)).alpha_version_id as string;
  assertions.push(`setup: fixed Delta run ${fixed}, imported run ${imported!.run_id} (${imported!.binding?.alpha_id}), walk-forward Delta run ${wfo} made through Research's routes (not under test), version ${versionId}`);

  const calls: [string, string][] = [
    ["researchAlphaRegistryListV1", `/api/v1/research/alphas?workspace_id=${ws}`],
    ["researchAttemptLineageGetV1", `/api/v1/research/alphas/${ALPHA}/lineage`],
    ["researchCompareGetV1", `/api/v1/research/alphas/${ALPHA}/compare`],
    ["researchDatasetCatalogGetV2", "/api/v1/research/datasets/catalog-v2"],
    ["researchDatasetSymbolsGetV1", "/api/v1/research/datasets/crypto-binance-1m/symbols"],
    ["researchDatasetCatalogGetV1", "/api/v1/research/datasets"],
    ["researchEngineAtlasGetV1", "/api/v1/research/quantbt/atlas"],
    ["researchRunLibraryListV1", `/api/v1/quantbt/runs?workspace_id=${ws}&limit=20`],
    ["researchRunVersionOptionsGetV1", `/api/v1/research/runs/version-options?alpha_id=${ALPHA}&alpha_version_id=${versionId}`],
    ["researchAlphaVersionPublicationGetV1", `/api/v1/research/alpha-versions/${versionId}/publication`],
  ];
  for (const run of [fixed!, imported!.run_id, wfo]) {
    calls.push(
      ["researchProgressGetV1", `/api/v1/research/runs/${run}/progress`],
      ["researchRunRequestedSpecGetV1", `/api/v1/research/runs/${run}/requested-spec`],
      ["researchProgressConsoleGetV1", `/api/v1/research/runs/${run}/console`],
      ["researchEvidenceHubGetV1", `/api/v1/quantbt/runs/${run}/evidence`],
      ["researchEvidenceSeriesGetV1", `/api/v1/quantbt/runs/${run}/evidence/series?kind=EQUITY_OOS`],
      ["researchSplitDetailGetV1", `/api/v1/quantbt/runs/${run}/split`],
      ["researchSearchDetailGetV1", `/api/v1/quantbt/runs/${run}/search`],
      ["researchFreezeDetailGetV1", `/api/v1/quantbt/runs/${run}/freeze`],
      ["researchReplayDetailGetV1", `/api/v1/quantbt/runs/${run}/execute/replay`],
      ["researchRunLibrarySparklineV1", `/api/v1/quantbt/runs/${run}/sparkline`],
      ["researchReleaseCandidateComposeGetV1", `/api/v1/quantbt/runs/${run}/release-candidate`],
      ["researchReportDetailGetV1", `/api/v1/quantbt/runs/${run}/report`],
      ["researchCurrentSourceEvidenceGetV1", `/api/v1/quantbt/runs/${run}/current-source/evidence`],
      ["researchCurrentSourceEvidenceSeriesGetV1", `/api/v1/quantbt/runs/${run}/current-source/evidence/series?kind=EQUITY`],
      ["researchCurrentSourceSplitGetV1", `/api/v1/quantbt/runs/${run}/current-source/split`],
      ["researchCurrentSourceSearchGetV1", `/api/v1/quantbt/runs/${run}/current-source/search`],
      ["researchCurrentSourceFreezeGetV1", `/api/v1/quantbt/runs/${run}/current-source/freeze`],
      ["researchCurrentSourceReplayGetV1", `/api/v1/quantbt/runs/${run}/current-source/replay`],
      ["researchCurrentSourceReplayTransitionsGetV1", `/api/v1/quantbt/runs/${run}/current-source/replay/transitions`],
    );
  }

  const drift: string[] = [];
  const typedGaps = new Map<string, string>();
  const reachedGroups = new Set<string>();
  const perOperation = new Map<string, { calls: number; ok: number; paths: number; covered: number }>();
  const notOk: string[] = [];
  for (const [op, path] of calls) {
    const stat = perOperation.get(op) ?? { calls: 0, ok: 0, paths: 0, covered: 0 };
    stat.calls += 1;
    perOperation.set(op, stat);
    const response = await context.request.get(path);
    if (response.status() !== 200) {
      const code = await response.json().then((body) => body?.error?.code ?? body?.code ?? "no code").catch(() => "no JSON body");
      notOk.push(`${op} ${path.replace(/rrun_[0-9a-f]{32}/, "{run}")} ${response.status()} ${code}`);
      continue;
    }
    stat.ok += 1;
    const rows = byOperation.get(op) ?? [];
    if (rows.length === 0) { drift.push(`${op}: no manifest row for this reader operation`); continue; }
    /* A body the manifest names only at its root is not inventoried: a gap, accepted only with the manifest's own typed reason. */
    if (rows.every((row) => row.schema_path === "$")) {
      const roots = [...new Set(rows.map((row) => row.response_root))];
      const reasons = manifest.unresolved.filter((entry) => roots.some((root) => entry.item.includes(root) || entry.item.includes(root.replace(/V1$/, ""))));
      if (reasons.length > 0) typedGaps.set(op, `${roots.join("|")}: ${reasons.map((entry) => entry.reason.split(";")[0]).join(" / ")}`);
      else drift.push(`${op}: body not inventoried and no typed reason in the manifest's unresolved list`);
      stat.paths += pathsOf(await response.json()).size;
      continue;
    }
    const declared = new Map(rows.map((row) => [row.schema_path!, row]));
    const openObjects = new Set(rows.filter((row) => row.field_type === "object" && !rows.some((other) => other.schema_path!.startsWith(`${row.schema_path}.`) || other.schema_path!.startsWith(`${row.schema_path}[`))).map((row) => row.schema_path!));
    const observed = pathsOf(await response.json());
    for (const observedPath of observed) {
      stat.paths += 1;
      const exact = declared.get(observedPath);
      const ancestor = [...openObjects].find((open) => observedPath.startsWith(`${open}.`) || observedPath.startsWith(`${open}[`));
      if (exact || ancestor) {
        stat.covered += 1;
        reachedGroups.add((exact ?? declared.get(ancestor!))!.group);
      } else if (!drift.includes(`${op}: ${observedPath}`)) {
        drift.push(`${op}: ${observedPath}`);
      }
    }
  }
  for (const [op, stat] of perOperation) assertions.push(`${op}: ${stat.calls} call(s), ${stat.ok} answered 200; ${stat.paths} observed path(s), ${stat.covered} covered by the manifest`);
  assertions.push(`calls without a 200 (typed, recorded): ${notOk.length === 0 ? "none" : notOk.join("; ")}`);
  assertions.push(`groups reached by covered paths: ${reachedGroups.size} of ${manifest.groups.length} (${[...reachedGroups].sort().join(", ")}); not reached: ${manifest.groups.map((g) => g.group).filter((g) => !reachedGroups.has(g)).join(", ") || "none"}`);
  assertions.push(`bodies the manifest does not inventory, with its typed reason: ${typedGaps.size === 0 ? "none" : [...typedGaps].map(([op, why]) => `${op} (${why})`).join("; ")}`);
  assertions.push(`uncovered paths (drift between the producer and the manifest): ${drift.length}${drift.length > 0 ? ` · ${drift.slice(0, 40).join(" · ")}` : ""}`);
  expect(drift, drift.slice(0, 40).join(" | ")).toEqual([]);

  writeReceipt({
    test_id: "QE-P15-field-manifest",
    mapped_requirement_ids: ["QE-T061"],
    lane: "DOMAIN_API_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: [fixed!, imported!.run_id, wfo],
    persistence_assertion_refs: ["every body read from the cell's producer routes (cell database behind them)"],
    expected_source_refs: [`quantbt_rag_field_manifest.json ${manifest.mapping_version}`, ...[...perOperation.keys()].map((op) => `GET ${op}`)],
    limitation: "operations that need a cursor, a fold, a job, a release candidate or a preflight token are not called; a path the manifest names but the body omits (optional or not published) is not a failure",
  });
  await context.close();
});
