import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AuthPrincipal } from "../../../../auth/authApi";
import type { SessionValue } from "../../../../auth/session";
import { OverviewDeskGreeting } from "./OverviewDeskGreeting";

const sessionState = vi.hoisted(() => ({
  current: {
    principal: null,
    access: { kind: "unavailable", requestId: null },
  } as SessionValue,
}));

vi.mock("../../../../auth/session", async () => {
  const actual = await vi.importActual<typeof import("../../../../auth/session")>("../../../../auth/session");
  return {
    ...actual,
    useSession: () => sessionState.current,
  };
});

function makePrincipal(username: string, role = "ADMIN"): AuthPrincipal {
  return {
    principalId: `usr_${username}`,
    username,
    role,
    sessionId: "sess_test",
    mustChangePassword: false,
    authnMethods: ["password"],
    issuedAt: "2026-12-12T10:00:00Z",
    exp: 1_900_000_000,
  };
}

afterEach(() => {
  cleanup();
  sessionState.current = { principal: null, access: { kind: "unavailable", requestId: null } };
});

describe("OverviewDeskGreeting", () => {
  it("renders nothing when session principal is absent", () => {
    const { container } = render(<OverviewDeskGreeting environment="paper" autoRefresh />);
    expect(container.firstChild).toBeNull();
  });

  it("renders special Principal Desk greeting and full authority scope for bobby", () => {
    sessionState.current = {
      principal: makePrincipal("bobby", "ADMIN"),
      access: { kind: "ready", access: { userId: "usr_bobby", isOwner: true, ownerState: "OWNER", capabilities: ["*"] } },
    };
    const morningUtc = Date.UTC(2026, 11, 12, 8, 30, 0);
    render(<OverviewDeskGreeting environment="paper" autoRefresh nowMs={morningUtc} />);
    const el = screen.getByTestId("exec-ov-greeting");
    expect(el.getAttribute("data-desk-tier")).toBe("principal");
    expect(el.textContent).toContain("Good morning, Bobby");
    expect(el.textContent).toContain("Principal Desk · Owner Anchor");
    expect(el.textContent).toContain("All Research Workspaces");
    expect(el.textContent).toContain("08:30 UTC");
  });

  it("renders special Executive Desk greeting and authority scope for stan", () => {
    sessionState.current = {
      principal: makePrincipal("stan", "ADMIN"),
      access: { kind: "ready", access: { userId: "usr_stan", isOwner: false, ownerState: "NOT_OWNER", capabilities: ["research.read"] } },
    };
    const afternoonUtc = Date.UTC(2026, 11, 12, 15, 15, 0);
    render(<OverviewDeskGreeting environment="sandbox" autoRefresh={false} nowMs={afternoonUtc} />);
    const el = screen.getByTestId("exec-ov-greeting");
    expect(el.getAttribute("data-desk-tier")).toBe("executive");
    expect(el.textContent).toContain("Good afternoon, Stan");
    expect(el.textContent).toContain("Executive Desk · Full Authority");
    expect(el.textContent).toContain("Sandbox Desk");
    expect(el.textContent).toContain("15:15 UTC");
  });

  it("renders standard English desk greeting for other signed-in users", () => {
    sessionState.current = {
      principal: makePrincipal("claude-v13-admin", "ADMIN"),
      access: { kind: "ready", access: { userId: "usr_claude", isOwner: false, ownerState: "NOT_OWNER", capabilities: ["execution.read"] } },
    };
    const eveningUtc = Date.UTC(2026, 11, 12, 20, 45, 0);
    render(<OverviewDeskGreeting environment="live" autoRefresh nowMs={eveningUtc} />);
    const el = screen.getByTestId("exec-ov-greeting");
    expect(el.textContent).toContain("Good evening, claude-v13-admin");
    expect(el.textContent).toContain("Administrator Desk");
    expect(el.textContent).toContain("Real-funded Focus");
  });
});
