import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ExecutionApi } from "../../api/ports";
import type { ProfileEnvelope } from "../../api/profileRead";
import { EquityBlock } from "../screens/account/readPanels";

function makeProfile(rows: Record<string, unknown>[]): ProfileEnvelope {
  return {
    schemaVersion: "execution.account-resource.v1",
    state: "ready",
    freshness: "FRESH",
    completeness: "COMPLETE",
    asOf: "2026-11-28T05:00:00Z",
    asOfMs: Date.UTC(2026, 10, 28, 5, 0, 0),
    readAt: "2026-11-28T05:00:05Z",
    readAtMs: Date.UTC(2026, 10, 28, 5, 0, 5),
    workspaceId: "ws_1",
    deliveryProfile: "PAPER_OKX_SWAP",
    readProfiles: ["PAPER_BINANCE_USDM", "PAPER_OKX_SWAP"],
    selectedEnvironment: "paper",
    capabilities: [],
    panels: {},
    unavailableBranches: [],
    data: { account_equity: rows },
    objects: {},
  } as unknown as ProfileEnvelope;
}

describe("Account 360 EquityBlock snapshot fallback", () => {
  it("renders observed snapshot equity (honestly labelled not TS-qualified) when /views/equity-chart fails", async () => {
    const api = {
      getFinancialChart: vi.fn(async () => ({
        ok: false as const,
        status: "unavailable" as const,
        reason: "EDS07_DURABLE_MIRROR_READS_DISABLED",
      })),
    } as unknown as ExecutionApi;
    const profile = makeProfile([
      { account_id: "acct_okx_1", mode: "paper", currency: "USDT", ts: "2026-11-27T01:00:00Z", equity: "10000.00" },
      { account_id: "acct_okx_1", mode: "paper", currency: "USDT", ts: "2026-11-27T02:00:00Z", equity: "10150.50" },
    ]);
    render(<EquityBlock api={api} accountId="acct_okx_1" environment="paper" workspaceId="ws_1" currency="USDT" profile={profile} />);
    expect(await screen.findByText(/Observed snapshots · not TS-qualified/)).toBeTruthy();
    expect(screen.getByText(/account_equity_snapshots \(not TS-qualified\)/)).toBeTruthy();
    expect(screen.getByText(/Durable history mirror reads are disabled on this environment \(owner: Portal Core\)/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/EDS07_/);
  });

  it("keeps the honest unavailable PanelState without raw EDS07 codes when both /views/equity-chart and snapshots are absent", async () => {
    const api = {
      getFinancialChart: vi.fn(async () => ({
        ok: false as const,
        status: "unavailable" as const,
        reason: "EDS07_DURABLE_MIRROR_READS_DISABLED",
      })),
    } as unknown as ExecutionApi;
    render(<EquityBlock api={api} accountId="acct_okx_1" environment="paper" workspaceId="ws_1" currency="USDT" profile={makeProfile([])} />);
    expect(await screen.findByText(/Durable history mirror reads are disabled on this environment \(owner: Portal Core\)/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/EDS07_/);
  });
});
