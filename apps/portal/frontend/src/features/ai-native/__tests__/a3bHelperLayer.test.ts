/**
 * A3 U-R6 (BR-51) · a bound HELPER layer in the chart scene: drawn from the
 * preview's HELPER series of the same `layer_id` (the worker's values,
 * verbatim, WARMUP null never 0), in its own legend row next to the target;
 * a preview without that series leaves the layer NOT_COMPUTED with the reason;
 * a stale preview marks the helper STALE like the target; HELPER series are
 * never drawn as the target layer; a presentation change keeps the
 * input digest (styling is not an economic trial).
 */
import { describe, expect, it } from "vitest";

import { applyPresentation, buildScene, HELPER_NOT_IN_PREVIEW, TARGET_LABEL, type PreviewInput } from "../chart/scene";
import { ANCHOR, DIGEST, HOUR, MKT } from "./fixtures";

const PV = "pv_aaaaaaaaaaaaaaaaaaa1";
const helperPoints = [
  { t_open_utc_ms: ANCHOR, index: 0, value: null, state: "WARMUP" as const },
  { t_open_utc_ms: ANCHOR + HOUR, index: 1, value: "101.25", state: "VALUE" as const },
  { t_open_utc_ms: ANCHOR + 2 * HOUR, index: 2, value: "102.5", state: "VALUE" as const },
];
const targetPoints = helperPoints.map((point) => ({ ...point, value: point.value === null ? null : "1000.0" }));

function preview(series: PreviewInput["series"], patch: Partial<PreviewInput> = {}): PreviewInput {
  return { preview_id: PV, status: "SUCCEEDED", current: true, source_digest: DIGEST, pins_digest: `sha256:${"77".repeat(32)}`, reused_from_preview_id: null,
    spec: { target: { kind: "WORKSPACE_REVISION", revision_id: "dr_aaaaaaaaaaaaaaaaaaa1" }, binding_ref: MKT, plot_binding_digest: `sha256:${"b1".repeat(32)}` },
    series, failure: null, ...patch };
}

const TARGET = { layer_id: "target", kind: "TARGET_PREVIEW" as const, call_site: "entrypoint", output_field: "signal_notional" as const, pane: 2, unit: "notional" as const,
  timestamp_rule: "BAR_CLOSE" as const, alignment: "SAME_BAR" as const, presentation: { stroke: "solid", label: TARGET_LABEL } };
const HELPER = { layer_id: "sma_fast", kind: "HELPER" as const, call_site: "Indicators.sma", output_field: "return" as const, pane: 1, unit: "source" as const,
  timestamp_rule: "BAR_CLOSE" as const, alignment: "SAME_BAR" as const,
  helper_args: [{ kind: "HISTORY" as const, column: "close" as const, start: null, stop: -1 }, { kind: "PIN" as const, name: "fast", cast: "int" as const }],
  presentation: { stroke: "dashed", label: "sma(close[:-1], fast)" } };
const BINDING = { schema_version: "ai_native.plot_binding.v1" as const, layers: [TARGET, HELPER] };

describe("A3 U-R6 · bound helper layer", () => {
  it("draws the HELPER series of its layer id verbatim on its pane; the target layer never takes it", () => {
    const scene = buildScene({ interval_ms: HOUR, binding: BINDING, previews: [{ preview: preview([
      { role: "CANDIDATE", points_page: { points: targetPoints, next_cursor: null } },
      { role: "HELPER", layer_id: "sma_fast", points_page: { points: helperPoints, next_cursor: null } },
    ]) }] });
    const helper = scene.layers.find((layer) => layer.layer_id === "helper:sma_fast:candidate")!;
    expect(helper).toMatchObject({ kind: "STUDY_SERIES", display_status: "CURRENT", pane_id: "price", stroke: "DASHED", label: "sma(close[:-1], fast) · Indicators.sma" });
    expect(helper.points!.map((point) => point.value)).toEqual([null, "101.25", "102.5"]);
    expect(helper.points![1]!.canonical_utc_ms).toBe(ANCHOR + 2 * HOUR); // BAR_CLOSE
    const targets = scene.layers.filter((layer) => layer.kind === "TARGET_PREVIEW");
    expect(targets).toHaveLength(1);
    expect(targets[0]!.points!.map((point) => point.value)).toEqual([null, "1000.0", "1000.0"]);
    // Styling only: the digest the layer carries does not move.
    const restyled = applyPresentation(scene, { op: "SET_STROKE", layer_id: helper.layer_id, stroke: "SOLID" });
    const after = restyled.layers.find((layer) => layer.layer_id === helper.layer_id)!;
    expect(after.stroke).toBe("SOLID");
    expect(after.input_digest).toBe(helper.input_digest);
    expect(after.points).toEqual(helper.points);
  });

  it("no HELPER series for the layer → NOT_COMPUTED with the reason, nothing drawn; a stale preview marks it STALE", () => {
    const missing = buildScene({ interval_ms: HOUR, binding: BINDING, previews: [{ preview: preview([{ role: "CANDIDATE", points_page: { points: targetPoints, next_cursor: null } },
      { role: "HELPER", layer_id: "other", points_page: { points: helperPoints, next_cursor: null } }]) }] });
    const helper = missing.layers.find((layer) => layer.layer_id === "helper:sma_fast:candidate")!;
    expect(helper).toMatchObject({ display_status: "NOT_COMPUTED", points: null, status_reason: HELPER_NOT_IN_PREVIEW });
    const failed = buildScene({ interval_ms: HOUR, binding: BINDING, previews: [{ preview: preview([], { status: "FAILED", failure: { code: "PREVIEW_HELPER_CALL_SITE_MISMATCH", message: "x" } }) }] });
    const refused = failed.layers.find((layer) => layer.layer_id === "helper:sma_fast:candidate")!;
    expect(refused.display_status).toBe("NOT_COMPUTED");
    expect(refused.status_reason).toContain("PREVIEW_HELPER_CALL_SITE_MISMATCH");
    const stale = buildScene({ interval_ms: HOUR, binding: BINDING, previews: [{ stale_reason: "source changed", preview: preview([
      { role: "CANDIDATE", points_page: { points: targetPoints, next_cursor: null } },
      { role: "HELPER", layer_id: "sma_fast", points_page: { points: helperPoints, next_cursor: null } }]) }] });
    expect(stale.layers.find((layer) => layer.layer_id === "helper:sma_fast:candidate")).toMatchObject({ display_status: "STALE", status_reason: "source changed" });
  });
});
