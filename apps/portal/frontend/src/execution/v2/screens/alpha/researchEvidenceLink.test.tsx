import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EvidenceTab } from "./TableTabs";
import { readObservedAlphas } from "../../readers/observedAnalytics";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Alpha 360 Research Evidence DB Link & R1/R2 Gate hydration", () => {
  it("parses R1/R2/P21 governance metadata from observed alphas response", () => {
    const parsed = readObservedAlphas({
      schema_version: "portal.execution.observed-alphas.v1",
      environment: "paper",
      profile_id: "PAPER_OKX_SWAP",
      window: "30d",
      as_of_ms: 1700000000000,
      alphas: [
        {
          alpha_id: "alpha@v1@bb_scalping",
          label: "bb_scalping",
          portfolio_id: "pf_1",
          deployment_id: "dep_1",
          account_id: "acc_1",
          currency: "USDT",
          research_evidence: {
            state: "LINKED",
            run_id: "rrun_01",
            dataset_id: "crypto-okx-1m",
            status: "COMPLETED",
            note: "Linked Mode 5",
            research_alpha_id: "v2_1_q130",
            release_candidate_id: "rc_01",
            r1_approval_id: "apr_r1",
            r1_status: "APPROVED",
            r2_approval_id: "apr_r2",
            r2_status: "PENDING",
            backtest_mode: "mode5_fullset",
            summary_kpis: { sharpe: 2.217 },
          },
        },
      ],
    });
    expect(parsed).not.toBeNull();
    const re = parsed!.alphas[0]!.researchEvidence;
    expect(re.r1Status).toBe("APPROVED");
    expect(re.r2Status).toBe("PENDING");
    expect(re.releaseCandidateId).toBe("rc_01");
    expect(re.backtestMode).toBe("mode5_fullset");
  });

  it("renders R1/R2 badges when linked and saves new QuantBT/Gate binding via POST", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        state: "LINKED",
        link: {
          research_alpha_id: "v2_1_q130",
          run_id: "rrun_new",
          release_candidate_id: "rc_new",
          r1_approval_id: "apr_r1_new",
          r1_status: "APPROVED",
          r2_approval_id: "apr_r2_new",
          r2_status: "APPROVED",
          backtest_mode: "mode5_fullset",
        },
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter>
        <EvidenceTab
          view={null}
          researchReason={null}
          alphaId="alpha@v1@bb_scalping"
          env="paper"
          observedEvidence={{ state: "UNLINKED", runId: null, datasetId: null, status: null, note: "Unlinked" }}
        />
      </MemoryRouter>,
    );

    const drawer = document.querySelector("[data-research-link-drawer]") as HTMLDetailsElement;
    expect(drawer).not.toBeNull();
    fireEvent.change(document.querySelector('[data-link-field="research_alpha_id"]') as HTMLInputElement, {
      target: { value: "v2_1_q130" },
    });
    fireEvent.change(document.querySelector('[data-link-field="run_id"]') as HTMLInputElement, {
      target: { value: "rrun_new" },
    });
    fireEvent.change(document.querySelector('[data-link-field="r1_approval_id"]') as HTMLInputElement, {
      target: { value: "apr_r1_new" },
    });
    fireEvent.submit(document.querySelector("[data-research-link-form]") as HTMLFormElement);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.body.textContent).toContain("rrun_new"));
    expect(document.body.textContent).toContain("APPROVED");
  });
});
