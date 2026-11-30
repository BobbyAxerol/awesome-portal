/**
 * A3-G F48: a finding opens its cited run with the evidence locator it names (`<run>@<revision>#<lane>/<registry>/<metric>`),
 * and the Hub shows it; a finding with no metric locator says the Hub opens at the run's head.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";

import { CitedEvidenceLine } from "../../../research/EvidenceFlowRoute";
import { withReturnContext } from "../state/navigation";
import { citedEvidenceOf, NO_METRIC_LOCATOR, parseEvidenceRef } from "../state/returnContext";

afterEach(cleanup);

const REF = "rrun_a@rev_3#holdout/research.metrics.v1/sharpe_ratio";

describe("A3-G F48 · finding → run + evidence locator", () => {
  it("parses the S9-F12 grammar and refuses anything else", () => {
    expect(parseEvidenceRef(REF)).toEqual({ evidence_ref: REF, run_id: "rrun_a", revision: "rev_3", lane: "holdout", registry: "research.metrics.v1", metric: "sharpe_ratio" });
    expect(parseEvidenceRef("rrun_a@UNREVISIONED#is/r/m")?.revision).toBe("UNREVISIONED");
    for (const bad of ["", "rrun_a", "rrun_a#holdout/r/m", "rrun_a@rev#holdout/r", "a b@r#l/r/m", 42, null]) expect(parseEvidenceRef(bad)).toBeNull();
  });

  it("the cited ref rides inside return_context, the one entry state the Hub's history writes keep", () => {
    const state = withReturnContext("evidence_hub", "/research/quantbt/ai-native/read-results/ses_1", { cited_evidence: REF }) as Record<string, unknown>;
    expect(state).not.toHaveProperty("cited_evidence");
    expect(state.return_context).toEqual({ origin: "ai_native_read", ref: "ses_1", cited: REF });
    expect(citedEvidenceOf(state)?.metric).toBe("sharpe_ratio");
    expect(citedEvidenceOf({ return_context: { origin: "ai_native_read", ref: null, cited: "garbage" } })).toBeNull();
    expect(withReturnContext("evidence_hub", "/research/quantbt/ai-native/read-results/ses_1", undefined)).toEqual({ return_context: { origin: "ai_native_read", ref: "ses_1" } });
  });

  function hub(state: unknown, runId = "rrun_a") {
    return render(
      <MemoryRouter initialEntries={[{ pathname: `/research/quantbt/runs/${runId}/evidence`, state }]}>
        <Routes>
          <Route path="/research/quantbt/runs/:runId/evidence" element={<CitedEvidenceLine runId={runId} />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it("the Hub names the cited lane, registry, metric and revision", () => {
    const { container } = hub({ return_context: { origin: "ai_native_read", ref: "ses_1", cited: REF } });
    const line = container.querySelector("[data-cited-evidence]");
    expect(line?.getAttribute("data-cited-evidence")).toBe(REF);
    expect(line?.textContent).toContain("lane holdout");
    expect(line?.textContent).toContain("metric sharpe_ratio");
    expect(line?.textContent).toContain("revision rev_3");
  });

  it("a locator for another run is said, not placed; a cold URL draws nothing", () => {
    hub({ return_context: { origin: "ai_native_read", ref: "ses_1", cited: REF } }, "rrun_b");
    expect(screen.getByText(/locator names run rrun_a, not this run/)).toBeTruthy();
    cleanup();
    const { container } = hub(null);
    expect(container.querySelector("[data-cited-evidence]")).toBeNull();
  });

  it("the fallback words are fixed", () => {
    expect(NO_METRIC_LOCATOR).toBe("this finding names no metric locator · the Hub opens at the run's head");
  });
});
