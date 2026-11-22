/**
 * AI Native Loop — 05 `Compare with baseline` (S11-F1; spec 05 §5 Actions
 * row "comparability read"; guide §12.4).
 *
 * The action is one read of `GET sessions/{sid}/baseline-comparability` for
 * the readout's scope; the dialog draws the server's answer: the status, each
 * candidate / baseline pair with its five facts (lane, revision, window,
 * data, cost model), the differing facts of a NOT_COMPARABLE pair, what an
 * INSUFFICIENT_BINDING pair is missing, the declared variable and the limits.
 *
 * What this never does: compute, compare or rank a metric (the read carries
 * none: `values NOT_COMPUTED`), call a near match comparable, or start a run.
 */

import type { AiNativeBaselineComparability, AiNativeBaselineFact, AiNativeBaselinePair, AiNativeBaselineSide } from "../api/types";
import { Drawer } from "../shell/Drawer";
import { ResolveLink } from "../shell/LibraryDialog";

export const COMPARE_BASELINE_DOES = "reads the baseline comparability of this scope · five facts per pair · no metric is computed · comparability read";

const STATUS_TONE: Record<string, string> = { COMPARABLE: "teal", NOT_COMPARABLE: "red", INSUFFICIENT_BINDING: "gold", NO_BASELINE: "grey" };
const ABSENCE_LINE: Record<string, string> = {
  NO_EXPERIMENT: "no experiment in scope · a baseline is declared by a plan on 04 Verify",
  BASELINE_NOT_DECLARED: "the head plan declares no baseline · nothing is compared",
};
const FACT_WORD: Record<string, string> = { LANE: "lane", REVISION: "revision", WINDOW: "window", DATA: "data", COST_MODEL: "cost model" };

/** The one line the polite region says after a read. */
export function baselineLine(body: AiNativeBaselineComparability): string {
  if (body.status === "NO_BASELINE") return `baseline comparability · NO_BASELINE · ${body.absence ?? "none"}`;
  const differing = [...new Set(body.pairs.flatMap((pair) => pair.differing))].map((fact) => FACT_WORD[fact] ?? fact);
  return `baseline comparability · ${body.status} · ${body.pairs.length} pair${body.pairs.length === 1 ? "" : "s"}${differing.length > 0 ? ` · differs: ${differing.join(", ")}` : ""}`;
}

function sideText(side: AiNativeBaselineSide): string {
  const node = side.node_key ?? "baseline run";
  return `${node} · ${side.run_id ?? "run not linked"}`;
}

/** One fact row: the fact, its state and, for an evidence fact, the two values it compared. */
export function factLine(fact: AiNativeBaselineFact): string {
  const values = fact.source === "EVIDENCE_READ" ? ` · ${fact.candidate ?? "not read"} vs ${fact.baseline ?? "not read"}` : fact.axes.length > 0 ? ` · ${fact.axes.join(", ")}` : "";
  return `${FACT_WORD[fact.fact] ?? fact.fact} · ${fact.state}${values}`;
}

/** One side of a pair, with its run when one is linked; a fixture run names nothing in QuantBT. */
function SideLine({ word, side, runtime }: { word: string; side: AiNativeBaselineSide; runtime: string | null }) {
  return (
    <div className="an-note">
      {word} · {sideText(side)}
      <ResolveLink target="evidence_hub" targetRef={runtime === "FIXTURE" ? null : side.run_id} className="an-btn quiet mono an-drawer-link" aria-label={`open ${word} run ${side.run_id ?? ""}`.trim()} title={`opens ${side.run_id ?? "the run"} in the QuantBT Evidence Hub · read-only`} data-baseline-run={word}>
        open ›
      </ResolveLink>
    </div>
  );
}

function PairBlock({ pair, runtime }: { pair: AiNativeBaselinePair; runtime: string | null }) {
  return (
    <section className="an-acard" aria-label={`pair ${pair.window_key ?? "probe"}`} data-baseline-pair={pair.window_key ?? "probe"} data-baseline-status={pair.status}>
      <div className="ah">
        <span className={`an-chip ${STATUS_TONE[pair.status] ?? ""}`.trim()}>{pair.status}</span>
        <span className="t mono">{pair.window_key ? `window ${pair.window_key}` : "probe"}</span>
        <span className="an-chip mono" title="the compiler's comparison of the published requested specs, verbatim">
          plan {pair.plan_comparability_status ?? "not compiled"}
        </span>
      </div>
      <div className="ab mono">
        <SideLine word="candidate" side={pair.candidate} runtime={runtime} />
        <SideLine word="baseline" side={pair.baseline} runtime={runtime} />
        <ul className="an-baseline-facts">
          {pair.facts.map((fact) => (
            <li key={fact.fact} data-baseline-fact={fact.fact} data-fact-state={fact.state} className={fact.state === "DIFFERENT" ? "an-reason" : undefined}>
              {factLine(fact)}
            </li>
          ))}
        </ul>
        {pair.differing.length > 0 ? <div className="an-reason" data-baseline-differing>differs · {pair.differing.map((fact) => FACT_WORD[fact] ?? fact).join(", ")} · present apart, never ranked</div> : null}
        {pair.uncontrolled_differences.length > 0 ? <div className="an-note">uncontrolled · {pair.uncontrolled_differences.join(", ")}</div> : null}
        {pair.missing.length > 0 ? <div className="an-note" data-baseline-missing>missing · {pair.missing.join(", ")}</div> : null}
        {pair.intended_differences.length > 0 ? <div className="an-note">declared variable · {pair.intended_differences.join(", ")}</div> : null}
        {pair.interpretation_limits.map((limit) => (
          <div key={limit} className="an-note">limit · {limit}</div>
        ))}
      </div>
    </section>
  );
}

export function BaselineDrawer({ body, runtime, onClose }: { body: AiNativeBaselineComparability; /** The session's evidence source: this read publishes none of its own. */ runtime: string | null; onClose: () => void }) {
  return (
    <Drawer label="Compare with baseline" title={`Compare with baseline · ${body.status}`} onClose={onClose}>
      <div className="mono an-note" data-baseline-values>
        values {body.values} · facts only · no metric is computed or compared here{body.complete ? "" : " · partial read"}
      </div>
      {body.status === "NO_BASELINE" ? (
        <div className="mono an-note" data-baseline-absence={body.absence ?? ""}>
          {ABSENCE_LINE[body.absence ?? ""] ?? body.absence}
        </div>
      ) : (
        body.pairs.map((pair, index) => <PairBlock key={`${pair.window_key ?? "probe"}:${index}`} pair={pair} runtime={runtime} />)
      )}
    </Drawer>
  );
}
