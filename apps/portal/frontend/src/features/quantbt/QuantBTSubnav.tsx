/**
 * QuantBT module subnav — the feature keeps local tabs while the shell owns
 * primary navigation (v0.4 §P0.9).
 *
 * Run identity lives in the path, so switching tabs cannot lose the selection
 * the way a dropped `?run=` used to.
 */
import { Link, useLocation } from "react-router-dom";

import { AI_NATIVE_ROOT } from "../ai-native/routes";
import { aiNativeEntryPath } from "../ai-native/state/returnContext";
import { QUANTBT_TABS, runTabPath } from "./routes";

const LABELS: Record<(typeof QUANTBT_TABS)[number], string> = {
  overview: "Overview",
  optimization: "Optimization",
  parameters: "Parameters",
  execution: "Execution",
  audit: "Audit",
};

export function QuantBTSubnav({ runId }: { runId: string }) {
  const location = useLocation();
  return (
    <nav className="portal-subnav" aria-label="QuantBT Backtest">
      {QUANTBT_TABS.map((tab) => {
        const to = runTabPath(runId, tab);
        const active = location.pathname === to;
        return (
          <Link
            key={tab}
            to={to}
            className={`navtab ${active ? "navtab-active" : ""}`}
            aria-current={active ? "page" : undefined}
          >
            {LABELS[tab]}
          </Link>
        );
      })}
      {/* S12-P29 R5: the route's run rides to 01 as 00 `Discuss a run` hands it; nothing is created until the first Send. */}
      <Link to={runId ? aiNativeEntryPath("ai_native_start", { run: runId, from: "run_overview_legacy", fromRef: runId }) : AI_NATIVE_ROOT} className="navtab">AI Native</Link>
    </nav>
  );
}
