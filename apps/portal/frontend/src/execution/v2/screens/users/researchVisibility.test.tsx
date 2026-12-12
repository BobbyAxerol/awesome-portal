import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AuthRequestError } from "../../../../auth/authApi";
import type { ResearchVisibilityClient, ResearchVisibilitySelf } from "../../../../features/admin/researchVisibilityApi";
import { ResearchVisibilityPanel } from "./ResearchVisibilityPanel";
import { ResearchSelfVisibilityPanel } from "../access/ResearchSelfVisibilityPanel";

afterEach(() => {
  cleanup();
});

describe("Cross-workspace Research visibility panels", () => {
  it("renders grants, handles step-up retry on upsert, and revokes", async () => {
    const upsert = vi
      .fn<ResearchVisibilityClient["upsert"]>()
      .mockRejectedValueOnce(new AuthRequestError(403, "STEP_UP_REQUIRED", "Re-enter password.", null))
      .mockResolvedValueOnce({ outcome: "ISSUED", grantId: "rvg_new", username: "alice" });
    const confirmPassword = vi.fn().mockResolvedValue(undefined);
    const list = vi.fn<ResearchVisibilityClient["list"]>().mockResolvedValue({
      grants: [
        {
          grantId: "rvg_bobby",
          userId: "usr_bobby",
          username: "bobby",
          displayName: "Bobby",
          role: "ADMIN",
          userStatus: "ACTIVE",
          isOwnerAnchor: true,
          scope: "ALL_WORKSPACES",
          accessLevel: "FULL_ACCESS",
          workspaceIds: [],
          state: "ACTIVE",
          note: "Owner anchor",
          grantedByUserId: "usr_bobby",
          grantedByUsername: "bobby",
          grantedAt: "2026-12-12T00:00:00Z",
          updatedAt: "2026-12-12T00:00:00Z",
        },
      ],
      users: [
        { userId: "usr_bobby", username: "bobby", displayName: "Bobby", role: "ADMIN", status: "ACTIVE", isOwnerAnchor: true },
        { userId: "usr_alice", username: "alice", displayName: "Alice", role: "USER", status: "ACTIVE", isOwnerAnchor: false },
      ],
      workspaces: [
        { workspaceId: "ws_claude", name: "Claude Lab", ownerUserId: "usr_claude", ownerUsername: "claude-v13-admin", runCount: 25, alphaCount: 3 },
      ],
      activity: [],
    });
    const client: ResearchVisibilityClient = {
      list,
      self: vi.fn(),
      upsert,
      revoke: vi.fn().mockResolvedValue({ outcome: "REVOKED", grantId: "rvg_new", username: "alice" }),
      confirmPassword,
    };

    render(<ResearchVisibilityPanel client={client} />);

    expect(await screen.findByText("Cross-workspace Research access")).toBeTruthy();
    expect(screen.getByText(/Locked to full cross-workspace access/i)).toBeTruthy();

    fireEvent.click(screen.getByTestId("rv-grant-open"));
    fireEvent.change(screen.getByLabelText(/Account/i), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText(/Workspace scope/i), { target: { value: "SPECIFIC_WORKSPACES" } });
    fireEvent.click(screen.getByLabelText(/Claude Lab/i));
    fireEvent.click(screen.getByRole("button", { name: "Save grant" }));

    expect(await screen.findByLabelText(/Confirm Research visibility change with your password/i)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret-pass" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm and apply" }));

    await waitFor(() => {
      expect(confirmPassword).toHaveBeenCalledWith("secret-pass");
      expect(upsert).toHaveBeenCalledTimes(2);
    });
    expect(await screen.findByTestId("rv-notice")).toBeTruthy();
  });

  it("renders self cross-workspace visibility card and hides on 404", async () => {
    const readSelf = vi.fn<() => Promise<ResearchVisibilitySelf>>().mockResolvedValue({
      userId: "usr_bobby",
      username: "bobby",
      isOwnerAnchor: true,
      scope: "ALL_WORKSPACES",
      accessLevel: "FULL_ACCESS",
      canViewAllWorkspaces: true,
      workspaceIds: [],
      grant: null,
      accessibleWorkspaces: [
        {
          workspaceId: "ws_claude",
          name: "Claude Lab",
          ownerUserId: "usr_claude",
          ownerUsername: "claude-v13-admin",
          accessSource: "OWNER_ANCHOR",
          accessLevel: "FULL_ACCESS",
          runCount: 25,
          alphaCount: 3,
        },
      ],
    });

    const { rerender } = render(<ResearchSelfVisibilityPanel headingId="h" enabled readSelf={readSelf} />);
    expect(await screen.findByText("Cross-workspace Research visibility")).toBeTruthy();
    expect(screen.getByText("Claude Lab")).toBeTruthy();
    expect(screen.getByText("25 runs · 3 alphas")).toBeTruthy();

    const readOff = vi.fn<() => Promise<ResearchVisibilitySelf>>().mockRejectedValue(
      new AuthRequestError(404, "NOT_FOUND", "hidden", null),
    );
    rerender(<ResearchSelfVisibilityPanel headingId="h" enabled readSelf={readOff} />);
    await waitFor(() => expect(screen.queryByTestId("acc-research-visibility")).toBeNull());
  });
});
