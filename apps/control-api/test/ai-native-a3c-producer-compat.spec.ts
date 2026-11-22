/**
 * A3-C item 2 (A3 §8.3, C4, DX-375, QE-T093) · the layered consumer read of Research producer payloads.
 *
 * Proves, on the contracts Hub fixture (a real Research preview body) and edited copies of it:
 * - old shape (as published) and new shape (additive keys at the root, inside `core`, a metric and an availability) read the
 *   same known data; the new keys are quarantined with their paths, counted as coverage drift, and never part of the data
 *   a tool result is built from;
 * - an optional component that does not validate (a new enum inside it) is removed (its typed absence) and recorded,
 *   the rest stays; an optional component that is absent (older producer) is a typed absence, never a failure;
 * - nullable critical facts stay null (typed absence), decimal strings are kept verbatim, a number where a decimal string is
 *   published is refused (never coerced);
 * - a new enum value of a required or critical field, a breaking schema version, a provenance mismatch and a malformed
 *   critical key are typed refusals; the readers answer UNAVAILABLE carrying that refusal;
 * - the series read follows the same rule (unknown keys quarantined, every known field strict).
 * Before A3-C the reader ran the strict producer schema: every additive case was READ_UNAVAILABLE (`expectBaseRefused`).
 */

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import { AiNativeEvidenceReadError, DEFAULT_EVIDENCE_FIXTURE_FILE, FixtureEvidenceReader, hubOfProducer } from "../src/ai-native/context/evidence-reader";
import { producerDrift, producerRefusedMessage, resetProducerDrift } from "../src/ai-native/context/producer-compat";
import { hubMetricCells, hubOosPerformance, seriesOfProducer } from "../src/ai-native/context/readers/evidence";
import { ResearchEvidenceHubResponseSchema } from "../src/research/evidence.contract";

const RAW = JSON.parse(readFileSync(DEFAULT_EVIDENCE_FIXTURE_FILE, "utf8")) as Record<string, any>;
const RUN = RAW.run_id as string;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
/** What the strict producer schema (the reader before A3-C) answered for the same body. */
const expectBaseRefused = (body: unknown) => expect(ResearchEvidenceHubResponseSchema.safeParse(body).success).toBe(false);

beforeEach(() => resetProducerDrift());

describe("A3-C · C4 Hub: old and new shapes", () => {
  it("reads the published shape with no drift", () => {
    const read = hubOfProducer(RAW, RUN);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.drift).toEqual([]);
    expect(read.quarantine).toEqual([]);
    expect(read.data).toEqual(ResearchEvidenceHubResponseSchema.parse(RAW));
  });

  it("reads additive keys as drift: same known data, unknowns quarantined with paths, never in the data", () => {
    const next = clone(RAW);
    next.future_root_field = { introduced_by: "a later producer" };
    next.core.future_core_field = 7;
    next.metrics[0].future_metric_field = "z";
    next.metrics[0].availability.future_note = "n";
    expectBaseRefused(next);
    const read = hubOfProducer(next, RUN);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const base = hubOfProducer(RAW, RUN);
    if (!base.ok) throw new Error("base");
    expect(read.data).toEqual(base.data);
    expect(hubMetricCells(read.data)).toEqual(hubMetricCells(base.data));
    expect(hubOosPerformance(read.data)).toEqual(hubOosPerformance(base.data));
    expect(read.drift.every((row) => row.kind === "UNKNOWN_FIELD" && row.issue === null)).toBe(true);
    expect(read.drift.map((row) => row.path).sort()).toEqual(["$.core.future_core_field", "$.future_root_field", "$.metrics[0].availability.future_note",
      "$.metrics[0].future_metric_field"]);
    expect(read.quarantine.find((row) => row.path === "$.future_root_field")?.value).toEqual({ introduced_by: "a later producer" });
    expect(JSON.stringify(read.data)).not.toMatch(/future_/);
    expect(producerDrift().researchEvidenceHubGetV1?.["$.future_root_field"]).toEqual({ kind: "UNKNOWN_FIELD", count: 1 });
  });

  it("an absent optional component (older producer) is a typed absence; a new enum inside one quarantines that component only", () => {
    const older = clone(RAW);
    delete older.lifecycle;
    delete older.core.fold_navigation;
    const readOlder = hubOfProducer(older, RUN);
    expect(readOlder.ok && readOlder.data.lifecycle === undefined && readOlder.data.core.fold_navigation === undefined).toBe(true);
    if (readOlder.ok) expect(readOlder.drift).toEqual([]);

    const next = clone(RAW);
    next.core.fold_navigation.availability.state = "PUBLISHED_IN_A_LATER_RELEASE";
    expectBaseRefused(next);
    const read = hubOfProducer(next, RUN);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.data.core.fold_navigation).toBeUndefined();
    expect(read.data.metrics).toEqual(ResearchEvidenceHubResponseSchema.parse(RAW).metrics);
    expect(read.drift).toEqual([{ path: "$.core.fold_navigation", kind: "QUARANTINED_COMPONENT", issue: "invalid_enum_value" }]);
  });
});

describe("A3-C · C4 Hub: critical fields fail closed", () => {
  it("nullable critical facts stay null; decimal strings are verbatim; a number for a decimal string is refused", () => {
    expect(RAW.revision).toBeNull();
    const nulls = hubOfProducer(RAW, RUN);
    expect(nulls.ok && nulls.data.revision === null && nulls.data.etag === RAW.etag).toBe(true);

    const decimal = clone(RAW);
    decimal.metrics[1] = { ...decimal.metrics[1], value: "0.0310", availability: { state: "AVAILABLE", reason_code: null } };
    const kept = hubOfProducer(decimal, RUN);
    if (kept.ok) expect(kept.data.metrics[1]!.value).toBe("0.0310");
    else expect(kept.code).not.toBe("PRODUCER_CRITICAL_FIELD_INVALID"); // a body the producer itself refuses is not this case

    const numeric = clone(RAW);
    numeric.metrics[1] = { ...numeric.metrics[1], value: 0.031, availability: { state: "AVAILABLE", reason_code: null } };
    expect(hubOfProducer(numeric, RUN)).toEqual({ ok: false, code: "PRODUCER_CRITICAL_FIELD_INVALID", path: "$.metrics[1].value" });
  });

  it("a new enum of a required field or the readiness is an unknown critical state, never read as a known one", () => {
    const metric = clone(RAW);
    metric.metrics[0].availability.state = "PUBLISHED_IN_A_LATER_RELEASE";
    expect(hubOfProducer(metric, RUN)).toEqual({ ok: false, code: "PRODUCER_UNKNOWN_CRITICAL_STATE", path: "$.metrics[0].availability.state" });
    const readiness = clone(RAW);
    readiness.readiness = "READY_IN_A_LATER_RELEASE";
    expect(hubOfProducer(readiness, RUN)).toEqual({ ok: false, code: "PRODUCER_UNKNOWN_CRITICAL_STATE", path: "$.readiness" });
  });

  it("a breaking version, a provenance mismatch and malformed critical keys are typed refusals", () => {
    expect(hubOfProducer({ ...RAW, schema_version: "research.evidence-hub.v2" }, RUN)).toEqual({ ok: false, code: "PRODUCER_BREAKING_VERSION", path: "$.schema_version" });
    expect(hubOfProducer({ ...RAW, metric_registry_version: "research.metric-registry.v9" }, RUN)).toMatchObject({ code: "PRODUCER_BREAKING_VERSION" });
    expect(hubOfProducer(RAW, "rrun_ffffffffffffffffffffffffffffffff")).toEqual({ ok: false, code: "PRODUCER_PROVENANCE_MISMATCH", path: "$.run_id" });
    expect(hubOfProducer({ ...RAW, revision: "not-a-revision" }, RUN)).toEqual({ ok: false, code: "PRODUCER_CRITICAL_FIELD_INVALID", path: "$.revision" });
    const { run_id: _gone, ...noRun } = RAW;
    expect(hubOfProducer(noRun, RUN)).toEqual({ ok: false, code: "PRODUCER_CRITICAL_FIELD_INVALID", path: "$.run_id" });
    expect(hubOfProducer({ ...RAW, as_of_utc_ms: "1791000000000" }, RUN)).toEqual({ ok: false, code: "PRODUCER_CRITICAL_FIELD_INVALID", path: "$.as_of_utc_ms" });
    expect(hubOfProducer([RAW], RUN)).toEqual({ ok: false, code: "PRODUCER_NOT_AN_OBJECT", path: "$" });
    const stages = clone(RAW);
    stages.stages = stages.stages.slice(1);
    expect(hubOfProducer(stages, RUN)).toMatchObject({ ok: false, code: "PRODUCER_CRITICAL_FIELD_INVALID" });
  });

  it("the fixture reader answers the additive body and refuses a breaking one typed (UNAVAILABLE with the producer code)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "a3c-hub-"));
    const additive = join(dir, "additive.json");
    writeFileSync(additive, JSON.stringify({ ...RAW, future_root_field: 1 }));
    const read = await new FixtureEvidenceReader(additive).read({ actorUserId: "usr_a", workspaceId: "ws_a", runId: RUN });
    expect(JSON.stringify(read.hub)).not.toMatch(/future_root_field/);
    const breaking = join(dir, "breaking.json");
    writeFileSync(breaking, JSON.stringify({ ...RAW, schema_version: "research.evidence-hub.v2" }));
    const caught = await new FixtureEvidenceReader(breaking).read({ actorUserId: "usr_a", workspaceId: "ws_a", runId: RUN }).then(() => null, (error: unknown) => error);
    expect(caught).toBeInstanceOf(AiNativeEvidenceReadError);
    expect(caught).toMatchObject({ reason: "UNAVAILABLE", compat: { code: "PRODUCER_BREAKING_VERSION", path: "$.schema_version" } });
    // The tool failure names the layer that refused (code and path, never a value) and says a retry will not help.
    expect(producerRefusedMessage({ code: "PRODUCER_BREAKING_VERSION", detail: "refused at $.schema_version" })).toMatch(/PRODUCER_BREAKING_VERSION; refused at \$\.schema_version.*Retrying will not help/);
    expect(producerRefusedMessage({ code: "P13_SOURCE_EVIDENCE_NOT_PUBLISHED", detail: "x" })).toBeNull();
  });
});

describe("A3-C · C4 series: unknown keys quarantined, known fields strict", () => {
  const series = {
    schema_version: "research.evidence-series.v1", run_id: RUN, revision: null, etag: null, kind: "EQUITY_OOS",
    availability: { state: "AVAILABLE", reason_code: null },
    source_sample: { source_observation_count: 2, emitted_point_count: 2, sampling: "FULL" },
    values: [{ at_utc_ms: 1, equity: "20000", drawdown_fraction: "0" }, { at_utc_ms: 2, equity: "20100.5", drawdown_fraction: "0" }],
  };
  it("reads an additive series as the known one; refuses a wrong kind, a numeric equity and a new sampling", () => {
    const read = seriesOfProducer({ ...series, future: 1, source_sample: { ...series.source_sample, future_sample: 2 } }, RUN, "EQUITY_OOS");
    expect(read.ok && read.data).toEqual(seriesOfProducer(series, RUN, "EQUITY_OOS").ok && (seriesOfProducer(series, RUN, "EQUITY_OOS") as { data: unknown }).data);
    if (read.ok) expect(read.drift.map((row) => row.path).sort()).toEqual(["$.future", "$.source_sample.future_sample"]);
    expect(seriesOfProducer(series, RUN, "MONTHLY_RETURNS")).toMatchObject({ ok: false, code: "PRODUCER_PROVENANCE_MISMATCH" });
    expect(seriesOfProducer({ ...series, values: [{ at_utc_ms: 1, equity: 20000, drawdown_fraction: "0" }, series.values[1]] }, RUN, "EQUITY_OOS"))
      .toMatchObject({ ok: false, code: "PRODUCER_CRITICAL_FIELD_INVALID" });
    expect(seriesOfProducer({ ...series, source_sample: { ...series.source_sample, sampling: "NEW_SAMPLING_V9" } }, RUN, "EQUITY_OOS"))
      .toMatchObject({ ok: false, code: "PRODUCER_UNKNOWN_CRITICAL_STATE", path: "$.source_sample.sampling" });
  });
});
