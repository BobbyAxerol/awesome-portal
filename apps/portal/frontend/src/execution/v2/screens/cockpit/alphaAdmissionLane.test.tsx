import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ExecutionApi } from "../../../api/ports";
import type {
  AlphaAdmissionLetterDto,
  AlphaAdmissionPort,
  ResearchAlphaAdmissionInboxResponse,
} from "../../../../research/alphaAdmissionClient";
import type { RegistryEntry } from "../../../../research/alphaImportClient";
import { AlphaProfilesPicker } from "../../../../research/AlphaProfilesPicker";
import { V2_ROLE_PRESETS } from "../../shell/roleNav";
import { AlphaAdmissionLane } from "./AlphaAdmissionLane";
import Cockpit from "./index";

afterEach(cleanup);

const sessionMock = vi.hoisted(() => ({
  current: null as unknown,
}));

vi.mock("../../../../auth/session", () => ({ useSession: () => sessionMock.current }));

beforeEach(() => {
  sessionMock.current = {
    principal: {
      principalId: "p_bobby",
      username: "bobby",
      role: "ADMIN",
      sessionId: "s_1",
      mustChangePassword: false,
      authnMethods: [],
      issuedAt: "",
      exp: 0,
    },
    access: {
      kind: "ready",
      access: {
        userId: "usr_bobby",
        isOwner: true,
        ownerState: "PORTAL_OWNER",
        capabilities: [...V2_ROLE_PRESETS.reviewer],
      },
    },
  };
});

const PENDING_LETTER: AlphaAdmissionLetterDto = {
  letter_id: "aal_pending_01",
  workspace_id: "ws_research_a",
  workspace_name: "Alpha Team A",
  alpha_id: "scalping-psar-v2",
  alpha_name: "Scalping PSAR 7-Class",
  version_id: "av_pending_01",
  version_label: "av_2_0_0",
  version_lifecycle_state: "DRAFT",
  status: "PENDING",
  requested_by_user_id: "usr_researcher",
  requested_by_username: "claude-v13-admin",
  request_summary: "Requesting technical admission for 7-class QuantBT 1.3.0 UnifiedStrategy.",
  technical_checklist: {
    alpha_id: "scalping-psar-v2",
    alpha_name: "Scalping PSAR 7-Class",
    version_label: "av_2_0_0",
    source_digest_prefix: "sha256:abcd1234",
    entrypoint: "unified_strategy.py:generate_signals",
    schema_version: "research.alpha-source.v2",
    declared_timeframes: ["1h", "4h"],
    required_columns: ["open", "high", "low", "close", "volume"],
    warmup_bars: 60,
    parameter_count: 6,
    ast_classes: [
      "StrategyParameters",
      "IndicatorEngine",
      "RegimeClassifier",
      "SignalModel",
      "RiskEnvelope",
      "PortfolioAllocator",
      "UnifiedStrategy",
    ],
  },
  decided_by_user_id: null,
  decided_by_username: null,
  decision_note: null,
  created_at_utc_ms: 1797142000000,
  decided_at_utc_ms: null,
  updated_at_utc_ms: 1797142000000,
};

const ACCEPTED_LETTER: AlphaAdmissionLetterDto = {
  ...PENDING_LETTER,
  letter_id: "aal_accepted_02",
  alpha_id: "delta-rsi-q130",
  alpha_name: "Delta RSI Polynomial",
  version_id: "av_active_02",
  version_label: "av_1_0_2",
  version_lifecycle_state: "ACTIVE",
  status: "ACCEPTED",
  decided_by_user_id: "usr_bobby",
  decided_by_username: "bobby",
  decision_note: "Verified all 7 classes and deterministic signal boundaries.",
  decided_at_utc_ms: 1797142500000,
  updated_at_utc_ms: 1797142500000,
};

const REJECTED_LETTER: AlphaAdmissionLetterDto = {
  ...PENDING_LETTER,
  letter_id: "aal_rejected_03",
  alpha_id: "bad-lookahead-03",
  alpha_name: "Unbounded Lookback",
  version_id: "av_rej_03",
  version_label: "av_0_1_0",
  version_lifecycle_state: "DRAFT",
  status: "REJECTED",
  decided_by_user_id: "usr_stan",
  decided_by_username: "stan",
  decision_note: "Warmup bars under-declared for 4h indicator.",
  decided_at_utc_ms: 1797142600000,
  updated_at_utc_ms: 1797142600000,
};

function makeInbox(reviewerAuthority: boolean): ResearchAlphaAdmissionInboxResponse {
  return {
    schema_version: "research.alpha-admission-inbox.v1",
    reviewer_authority: reviewerAuthority,
    approval_gate_enabled: true,
    letters: [PENDING_LETTER, ACCEPTED_LETTER, REJECTED_LETTER],
    audit_events: [
      {
        event_id: "aev_01",
        workspace_id: "ws_research_a",
        alpha_id: "scalping-psar-v2",
        version_id: "av_pending_01",
        action: "REQUEST_ADMISSION",
        actor_user_id: "usr_researcher",
        actor_username: "claude-v13-admin",
        note: "Initial submission for Bobby/Stan review",
        letter_id: "aal_pending_01",
        created_at_utc_ms: 1797142000000,
      },
    ],
  };
}

function makePort(reviewerAuthority: boolean): AlphaAdmissionPort & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    listLetters: vi.fn(async () => {
      calls.push("listLetters");
      return makeInbox(reviewerAuthority);
    }),
    requestLetter: vi.fn(async () => {
      throw new Error("not used");
    }),
    acceptLetter: vi.fn(async (letterId, note) => {
      calls.push(`accept:${letterId}:${note ?? ""}`);
      return {
        schema_version: "research.alpha-admission-decision.v1" as const,
        letter: { ...PENDING_LETTER, status: "ACCEPTED" as const, version_lifecycle_state: "ACTIVE" as const },
      };
    }),
    rejectLetter: vi.fn(async (letterId, note) => {
      calls.push(`reject:${letterId}:${note}`);
      return {
        schema_version: "research.alpha-admission-decision.v1" as const,
        letter: { ...PENDING_LETTER, status: "REJECTED" as const, decision_note: note },
      };
    }),
    archiveVersion: vi.fn(async (versionId, note) => {
      calls.push(`archive:${versionId}:${note}`);
      return {
        schema_version: "research.alpha-lifecycle-transition.v1" as const,
        workspace_id: "ws_research_a",
        alpha_id: "scalping-psar-v2",
        alpha_version_id: versionId,
        lifecycle_state: "ARCHIVED" as const,
        withdrawn_letter_id: letterIdFor(versionId),
        event: makeInbox(reviewerAuthority).audit_events[0]!,
      };
    }),
    retireVersion: vi.fn(async (versionId, note) => {
      calls.push(`retire:${versionId}:${note}`);
      return {
        schema_version: "research.alpha-lifecycle-transition.v1" as const,
        workspace_id: "ws_research_a",
        alpha_id: "scalping-psar-v2",
        alpha_version_id: versionId,
        lifecycle_state: "RETIRED" as const,
        withdrawn_letter_id: letterIdFor(versionId),
        event: makeInbox(reviewerAuthority).audit_events[0]!,
      };
    }),
  };
}

function letterIdFor(versionId: string): string | null {
  return versionId === "av_pending_01" ? "aal_pending_01" : null;
}

describe("AlphaAdmissionLane", () => {
  it("lists, filters letters, and displays full AST technical checklist & audit trail", async () => {
    const port = makePort(true);
    render(<AlphaAdmissionLane api={port} />);

    await screen.findByText("Bobby / Stan Reviewer Authority");
    expect(screen.getByText("Admission Gate Active")).toBeTruthy();
    expect(screen.getByText(/StrategyParameters, IndicatorEngine, RegimeClassifier/)).toBeTruthy();
    expect(screen.getByText("REQUEST_ADMISSION")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Rejected \(1\)/ }));
    const queue = screen.getByRole("region", { name: "Admission Letter Queue" });
    expect(within(queue).queryByText("Scalping PSAR 7-Class")).toBeNull();
    expect(within(queue).getByText("Unbounded Lookback")).toBeTruthy();
  });

  it("allows Bobby/Stan to accept, reject (>=4 chars), archive, and retire versions", async () => {
    const port = makePort(true);
    render(<AlphaAdmissionLane api={port} />);

    await screen.findByText("Bobby / Stan Reviewer Authority");

    const rejectBtn = screen.getByRole("button", { name: "Reject Letter" }) as HTMLButtonElement;
    expect(rejectBtn.disabled).toBe(true);

    const decisionBox = screen.getByLabelText(/Review rationale/);
    fireEvent.change(decisionBox, { target: { value: "Looks clean" } });
    fireEvent.click(screen.getByRole("button", { name: "Accept & Activate" }));
    await waitFor(() => expect(port.acceptLetter).toHaveBeenCalledWith("aal_pending_01", "Looks clean"));

    fireEvent.change(decisionBox, { target: { value: "Missing regime guard" } });
    fireEvent.click(screen.getByRole("button", { name: "Reject Letter" }));
    await waitFor(() => expect(port.rejectLetter).toHaveBeenCalledWith("aal_pending_01", "Missing regime guard"));

    const lifecycleBox = screen.getByLabelText(/Governance halt rationale/);
    fireEvent.change(lifecycleBox, { target: { value: "Deprecated strategy family" } });
    fireEvent.click(screen.getByRole("button", { name: "Archive Alpha Version" }));
    await waitFor(() => expect(port.archiveVersion).toHaveBeenCalledWith("av_pending_01", "Deprecated strategy family"));

    fireEvent.change(lifecycleBox, { target: { value: "Permanent risk halt" } });
    fireEvent.click(screen.getByRole("button", { name: "Retire Alpha Version" }));
    await waitFor(() => expect(port.retireVersion).toHaveBeenCalledWith("av_pending_01", "Permanent risk halt"));
  });

  it("enforces read-only UI for non-reviewers", async () => {
    const port = makePort(false);
    render(<AlphaAdmissionLane api={port} />);

    await screen.findByText("Researcher Read-Only View");
    expect(screen.getByText("Read-only authority")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Accept & Activate" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject Letter" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Archive Alpha Version" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Retire Alpha Version" })).toBeNull();
  });

  it("mounts inside DecisionCockpit at ?view=alpha-admissions and preserves URL parameter", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(makeInbox(true)), { status: 200, headers: { "content-type": "application/json" } })));
    try {
      const dummyApi = {
        listApprovals: async () => ({
          ok: true,
          value: { page: { rows: [], totalCount: 0, filteredCount: 0, hasMore: false, nextCursor: null }, counts: { pending: 0, overdue: 0, dueSoon: 0 }, rawRows: [], readAt: 1 },
          warnings: [],
        }),
        getApprovalHistory: async () => ({ ok: true, value: { rows: [] } }),
      } as unknown as ExecutionApi;

      function Where() {
        const loc = useLocation();
        return <div data-testid="where">{`${loc.pathname}${loc.search}`}</div>;
      }

      render(
        <MemoryRouter initialEntries={["/governance/approvals?view=alpha-admissions"]}>
          <Cockpit api={dummyApi} />
          <Where />
        </MemoryRouter>,
      );

      await screen.findByText("Alpha Admission Letters");
      expect(screen.getByTestId("where").textContent).toBe("/governance/approvals?view=alpha-admissions");
      expect(screen.getByTestId("ck-alpha-admissions-toggle").getAttribute("aria-pressed")).toBe("true");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("marks ARCHIVED versions non-runnable and surfaces PENDING APPROVAL badge in AlphaProfilesPicker", () => {
    const draftPending = {
      alpha_id: "scalping-psar-v2",
      alpha_version_id: "av_pending_01",
      version_label: "av_2_0_0",
      display_name: "Scalping PSAR 7-Class",
      strategy_id: "scalping-psar-v2",
      source_digest: "a".repeat(64),
      source_digest_prefix: "sha256:abcd1234",
      lifecycle_state: "DRAFT",
      entrypoint: "unified_strategy.py:generate_signals",
      declaration: {
        timeframes: ["1h"],
        required_columns: ["open", "high", "low", "close"],
        warmup_bars: 60,
        parameter_space: {},
        determinism: { seed_required: true },
      },
      alpha_revision: 1,
      registered_at_utc_ms: 1797142000000,
      may_activate: false,
      may_activate_reason: "ROLE_NOT_ADMIN",
      run_admission: { may_create_run: false, code: "RESEARCH_RUN_ALPHA_NOT_ACTIVE" },
      latest_admission_letter: {
        letter_id: "aal_pending_01",
        status: "PENDING",
        decided_by_username: null,
        decision_note: null,
        created_at_utc_ms: 1797142000000,
        decided_at_utc_ms: null,
      },
    } as unknown as RegistryEntry;
    const archivedEntry = {
      ...draftPending,
      alpha_version_id: "av_archived_02",
      version_label: "av_1_9_0",
      lifecycle_state: "ARCHIVED",
      latest_admission_letter: null,
    } as unknown as RegistryEntry;

    render(
      <AlphaProfilesPicker
        draft={{ bound: true, alphaId: "scalping-psar-v2", alphaVersionId: "av_pending_01" }}
        registry={[draftPending, archivedEntry]}
        bindingsByVersion={new Map()}
        onSelectAlpha={vi.fn()}
        onUseProfile={vi.fn()}
      />,
    );

    expect(screen.getByText("PENDING APPROVAL")).toBeTruthy();
    const toggleBtn = document.querySelector("[data-toggle-non-runnable]") as HTMLButtonElement;
    expect(toggleBtn).toBeTruthy();
    fireEvent.click(toggleBtn);
    expect(screen.getAllByText("ARCHIVED").length).toBeGreaterThan(0);
    const archivedBtn = document.querySelector('[data-use-profile="av_archived_02"]') as HTMLButtonElement;
    expect(archivedBtn.disabled).toBe(true);
  });

  it("allows USER role with empty execution capabilities (e.g. stan) to open ?view=alpha-admissions", async () => {
    sessionMock.current = {
      principal: {
        principalId: "p_stan",
        username: "stan",
        role: "USER",
        sessionId: "s_stan",
        mustChangePassword: false,
        authnMethods: [],
        issuedAt: "",
        exp: 0,
      },
      access: {
        kind: "ready",
        access: {
          userId: "usr_stan",
          isOwner: false,
          ownerState: "NONE",
          capabilities: [],
        },
      },
    };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(makeInbox(true)), { status: 200, headers: { "content-type": "application/json" } })));
    try {
      const dummyApi = {
        listApprovals: async () => ({ ok: false, status: 403, reason: "Denied" }),
        getApprovalHistory: async () => ({ ok: true, value: { rows: [] } }),
      } as unknown as ExecutionApi;

      render(
        <MemoryRouter initialEntries={["/governance/approvals?view=alpha-admissions"]}>
          <Cockpit api={dummyApi} />
        </MemoryRouter>,
      );

      await screen.findByText("Alpha Admission Letters");
      await screen.findByText("Bobby / Stan Reviewer Authority");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
