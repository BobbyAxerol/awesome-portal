/**
 * S10-C1 (BR-42, F6-02, F6-03) · additive worker contract fields, no database.
 *
 * Proves: `JobBars.as_of_utc_ms` (the time the control-api read the bars) and
 * the worker artifact `rows_dropped` (rows a truncated output cut) get the
 * same verdict from zod and the hand-written JSON Schemas (strict Ajv 2020);
 * a NOT_PERSISTED artifact never carries a count and a positive count means
 * truncated; the published samples carry both fields; the dispatcher's job
 * names the read time of its bars; a job without the field still parses.
 */

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";

import type { ControlApiConfig } from "../src/config";
import { AiNativeAnalysisJobSchema, AiNativeAnalysisResultIngestSchema } from "../src/ai-native/analysis/analysis.contract";
import { AiNativeAnalysisIngestService, AiNativeAnalysisWakeup } from "../src/ai-native/analysis/analysis.ingest";
import type { AiNativeAnalysisTransport } from "../src/ai-native/analysis/analysis.ports";
import { DEFAULT_ANALYSIS_BUDGET } from "../src/ai-native/analysis/analysis.service";
import { AiNativeAnalysisMemoryStore, type AnalysisRow } from "../src/ai-native/analysis/analysis.store";
import { AiNativeAnalysisGovernor } from "../src/ai-native/analysis/governor.service";
import { AiNativeMarketContextService } from "../src/ai-native/analysis/market-context.service";
import { AiNativeAnalysisOutboxService } from "../src/ai-native/analysis/outbox.service";
import { AiNativeClock } from "../src/ai-native/clock";
import * as contract from "../src/ai-native/session.contract";
import { testConfig } from "./harness";

const contractsRoot = process.env.PORTAL_CONTRACTS_DIR ?? resolve(__dirname, "../../../packages/contracts");
const ANALYSIS_DIR = resolve(contractsRoot, "ai-native/analysis");
const read = (name: string) => JSON.parse(readFileSync(join(ANALYSIS_DIR, name), "utf8")) as Record<string, unknown>;
const sample = (name: string) => read(join("samples", name));

const ajv = new Ajv2020({ strict: true, allErrors: true });
const jobSchema = ajv.compile(read("job.schema.json"));
const resultSchema = ajv.compile(read("result.schema.json"));

function both(kind: "job" | "result", document: unknown): [boolean, boolean] {
  const zod = (kind === "job" ? AiNativeAnalysisJobSchema : AiNativeAnalysisResultIngestSchema).safeParse(document).success;
  const json = (kind === "job" ? jobSchema : resultSchema)(JSON.parse(JSON.stringify(document)));
  return [zod, json];
}

type Bars = Record<string, unknown>;
const withBars = (patch: Bars) => {
  const job = sample("job.episodes.json");
  const { as_of_utc_ms: _drop, ...bars } = job.bars as Bars;
  return { ...job, bars: { ...bars, ...patch } };
};

const truncated = () => sample("result.partial.truncated.json");
const artifactOf = (document: Record<string, unknown>) => (document.artifacts as Array<Record<string, unknown>>)[0]!;
const withArtifact = (patch: Record<string, unknown>) => {
  const document = truncated();
  return { ...document, artifacts: [{ ...artifactOf(document), ...patch }] };
};

describe("S10-C1 · JobBars.as_of_utc_ms (F6-02)", () => {
  it("is optional and a UTC millisecond in zod and the JSON Schema", () => {
    expect(both("job", withBars({}))).toEqual([true, true]);
    expect(both("job", withBars({ as_of_utc_ms: 1_790_000_000_000 }))).toEqual([true, true]);
    expect(both("job", withBars({ as_of_utc_ms: -1 }))).toEqual([false, false]);
    expect(both("job", withBars({ as_of_utc_ms: 1.5 }))).toEqual([false, false]);
    expect(both("job", withBars({ as_of_utc_ms: "1790000000000" }))).toEqual([false, false]);
  });

  it("is carried by every published candle job sample", () => {
    for (const name of ["job.candle_features.json", "job.episodes.json", "job.event_study.json"]) {
      const bars = sample(name).bars as Bars;
      expect(bars.as_of_utc_ms, name).toEqual(expect.any(Number));
      expect(both("job", sample(name)), name).toEqual([true, true]);
    }
  });

  it("is the time the dispatcher read the bars", async () => {
    const cfg = testConfig({ FEATURE_AI_NATIVE: "true", FEATURE_AI_NATIVE_ANALYSIS: "true", FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: "true", AI_NATIVE_ARTIFACT_ROOT: "" }) as ControlApiConfig;
    const store = new AiNativeAnalysisMemoryStore();
    store.addMember("ws_jobc_a", "usr_jobc_a");
    let now = 1_790_000_000_000;
    const clock = new (class extends AiNativeClock {
      override now(): number {
        return now;
      }
    })();
    const wakeup = new AiNativeAnalysisWakeup();
    const governor = new AiNativeAnalysisGovernor(store, clock, cfg);
    const market = new AiNativeMarketContextService(store, clock, cfg, null, null);
    const ingest = new AiNativeAnalysisIngestService(store, governor, clock, cfg, wakeup);
    const transport: AiNativeAnalysisTransport = { name: "TEST", available: () => true, publish: async () => undefined } as AiNativeAnalysisTransport;
    const outbox = new AiNativeAnalysisOutboxService(store, governor, market, transport, ingest, clock, cfg, wakeup);
    const { binding } = await market.resolve({ actorUserId: "usr_jobc_a", workspaceId: "ws_jobc_a" }, {
      source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h",
      range: { start_inclusive_utc_ms: Date.UTC(2024, 1, 20), end_exclusive_utc_ms: Date.UTC(2024, 1, 21) }, idempotency_key: "jobc-bind-0001",
    }, null);
    const spec = contract.AiNativeAnalysisSpecSchema.parse({
      question: "Full-body candles", kind: "EPISODES", definition_version: "episodes.v1",
      inputs: { binding_ref: binding.binding_ref, cursor_from: null, max_bars: null, series: {}, scalars: {} },
      budget: DEFAULT_ANALYSIS_BUDGET, seed: null, cutoff_utc_ms: null, labels_allowed: false,
      parameters: { predicate: { feature: "body_ratio", op: ">", value: "0.8" }, overlap_policy: "NON_OVERLAPPING_FIRST_WINS", horizon_bars: null },
    });
    now += 5_000;
    const row = { analysis_id: "an_jobcaaaaaaaaaaaaaaaa", workspace_id: "ws_jobc_a", spec, labels_allowed: false } as AnalysisRow;
    const job = await outbox.buildJob(row, "ana_jobcaaaaaaaaaaaaaaaa", 1, 1);
    expect(job.bars?.as_of_utc_ms).toBe(now);
    expect(job.issued_at_utc_ms).toBe(now);
    expect(both("job", job)).toEqual([true, true]);
  });
});

describe("S10-C1 · worker artifact rows_dropped (F6-03)", () => {
  it("is optional, a count, and agrees in zod and the JSON Schema", () => {
    expect(both("result", withArtifact({ rows_dropped: undefined }))).toEqual([true, true]);
    expect(both("result", withArtifact({ rows_dropped: 12 }))).toEqual([true, true]);
    expect(both("result", withArtifact({ rows_dropped: -1 }))).toEqual([false, false]);
    expect(both("result", withArtifact({ rows_dropped: "12" }))).toEqual([false, false]);
  });

  it("is never on a NOT_PERSISTED artifact, and a positive count means truncated", () => {
    const notPersisted = { storage: "NOT_PERSISTED", inline_rows: null, staged_ref: null, digest: null, size_bytes: null, rows_count: null, not_persisted_reason: "OUTPUT_CAP_REACHED" };
    expect(both("result", withArtifact({ ...notPersisted, rows_dropped: undefined }))).toEqual([true, true]);
    expect(both("result", withArtifact({ ...notPersisted, rows_dropped: 0 }))).toEqual([false, false]);
    expect(both("result", withArtifact({ rows_dropped: 3, truncated: false, coverage: "COMPLETE" }))).toEqual([false, false]);
    expect(both("result", withArtifact({ rows_dropped: 0, truncated: false, coverage: "COMPLETE" }))).toEqual([true, true]);
  });

  it("is carried by the published truncated STAGED sample", () => {
    const artifact = artifactOf(truncated());
    expect(artifact).toMatchObject({ storage: "STAGED", truncated: true });
    expect(artifact.rows_dropped).toEqual(expect.any(Number));
    expect(artifact.rows_dropped as number).toBeGreaterThan(0);
  });
});
