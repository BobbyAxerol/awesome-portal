/**
 * AI Native Loop — chart legend (spec 02 §8.4 "Chart shell" legend, spec 03
 * §8.1; S4-A3).
 *
 * One chip per layer of the scene: the layer label, its role and stroke in
 * words plus a stroke swatch (baseline and candidate tell apart without
 * colour), the status badge in text (`running · last good kept`, `stale`,
 * `failed`, `not computed` with its reason), the receipt chip text from the
 * scene, and the actions `hide` / `show`, `inputs`, `remove from chart` as
 * native buttons.
 *
 * What this file never does: decide a status, compose a receipt, change a
 * layer itself (every action goes to `onLegendAction`), or use colour alone.
 */

import type { ChartHandlers, ChartLayer, ChartScene, ChartStroke } from "./chartScene";
import { statusWord } from "./scene";

const STROKE_WORD: Record<ChartStroke, string> = { SOLID: "solid", DASHED: "dashed", DOTTED: "dotted" };

function Swatch({ stroke }: { stroke: ChartStroke }) {
  return (
    <svg className="an-cs-swatch" viewBox="0 0 24 8" aria-hidden="true">
      <line className={`an-cs-stroke-${stroke.toLowerCase()}`} x1={1} y1={4} x2={23} y2={4} />
    </svg>
  );
}

function badgeClass(layer: ChartLayer): string {
  switch (layer.display_status) {
    case "CURRENT":
      return "";
    case "RUNNING_LAST_GOOD":
      return "teal";
    case "STALE":
      return "gold";
    case "FAILED":
      return "red";
    case "NOT_COMPUTED":
      return "grey";
  }
}

export function Legend({ scene, onLegendAction }: { scene: ChartScene; onLegendAction: ChartHandlers["onLegendAction"] }) {
  if (scene.layers.length === 0) {
    return (
      <div className="an-cs-legend mono" data-chart-legend>
        <span className="an-absent">no layer on this chart</span>
      </div>
    );
  }
  return (
    <ul className="an-cs-legend mono" data-chart-legend aria-label="chart legend">
      {scene.layers.map((layer) => {
        const market = layer.kind === "MARKET_BARS";
        return (
          <li
            key={layer.layer_id}
            className={`an-cs-chip ${layer.hidden ? "hidden" : ""}`.trim()}
            data-legend-layer={layer.layer_id}
            data-display-status={layer.display_status}
            data-stroke={layer.stroke}
            data-role={layer.role}
          >
            {market ? null : <Swatch stroke={layer.stroke} />}
            <span className="an-cs-chip-label" title={`${layer.kind} · ${layer.source_ref} · on ${layer.data_binding_ref || "no binding"}`}>
              {layer.label}
            </span>
            {market ? null : (
              <span className="an-cs-chip-meta" data-legend-role>
                {layer.role.toLowerCase()} · {STROKE_WORD[layer.stroke]}
              </span>
            )}
            {layer.display_status === "CURRENT" ? null : (
              <span className={`an-chip ${badgeClass(layer)}`.trim()} data-legend-badge={layer.display_status} title={layer.status_reason ?? undefined}>
                {statusWord(layer.display_status)}
              </span>
            )}
            {layer.display_status === "NOT_COMPUTED" || layer.display_status === "STALE" || layer.display_status === "FAILED" ? (
              <span className="an-cs-reason" data-legend-reason>
                {layer.status_reason ?? "no reason published"}
              </span>
            ) : null}
            {layer.resolution.sampled ? (
              <span className="an-cs-chip-meta" title="display keeps every k-th original row · timestamps unchanged · never a source for exact work">
                sampled
              </span>
            ) : null}
            {layer.receipt_chip ? (
              <span className="an-chip" data-legend-receipt title="preview receipt · not a QuantBT result">
                {layer.receipt_chip}
              </span>
            ) : null}
            <span className="an-cs-chip-actions">
              <button
                type="button"
                className="an-btn quiet mono"
                aria-pressed={layer.hidden}
                title={layer.hidden ? `show ${layer.label} · presentation only` : `hide ${layer.label} · presentation only · inputs unchanged`}
                onClick={() => onLegendAction(layer.layer_id, layer.hidden ? "show" : "hide")}
              >
                {layer.hidden ? "show" : "hide"}
              </button>
              {market ? null : (
                <>
                  <button type="button" className="an-btn quiet mono" title={`inputs of ${layer.label}`} onClick={() => onLegendAction(layer.layer_id, "inputs")}>
                    inputs
                  </button>
                  <button
                    type="button"
                    className="an-btn quiet mono"
                    title={`remove ${layer.label} from this chart · presentation only · nothing deleted`}
                    onClick={() => onLegendAction(layer.layer_id, "remove")}
                  >
                    remove from chart
                  </button>
                </>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
