/**
 * Profile & Access — the Governance matrix (A4-3/A4-4).
 *
 * The claims worth defending: the server's answer decides who sees the page;
 * the owner is not a row anybody could clear; See and Decide are separate
 * grants and the grid says so; a `.decide` grant shows its implied `.read` as
 * covered but NOT independently revocable; nothing is sent until the owner
 * confirms, and not then without a step-up; and every response says the change
 * has no effect outside the Portal.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SessionProvider } from "../../auth/session";
import type { AuthPrincipal } from "../../auth/authApi";
import { ProfileAccess } from "./ProfileAccess";

const ACCESS_SELF = "/api/admin/access/self";
const POLICY = "/api/admin/profile-access";
const STEP_UP = "/api/admin/step-up";

const OWNER_ACCESS = {
  user_id: "p-bobby",
  is_owner: true,
  owner_state: "OWNER",
  capabilities: ["administration.profile_access.manage"],
};

const account = (over: Record<string, unknown> = {}) => ({
  user_id: "u-stan",
  username: "stan",
  display_name: "Stan",
  is_owner: false,
  account_state: "ACTIVE",
  capabilities: [],
  ...over,
});

const OWNER_ROW = account({
  user_id: "u-bobby",
  username: "bobby",
  display_name: "Bobby",
  is_owner: true,
});

function principal(): AuthPrincipal {
  return {
    principalId: "p-bobby", username: "bobby", role: "ADMIN", sessionId: "s-bobby",
    mustChangePassword: false, authnMethods: ["access", "password"],
    issuedAt: "2026-09-16T09:00:00+00:00", exp: 1_800_000_000,
  };
}

const originalFetch = globalThis.fetch;
const calls: { url: string; method: string; body: unknown; headers: Record<string, string> }[] = [];
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const EXEC_GRANTS = "/api/admin/execution-grants";
const RESEARCH_VIS = "/api/admin/research-visibility";

function mount(options: {
  accounts?: unknown[];
  stepUp?: "ACTIVE" | "REQUIRED";
  access?: unknown;
  execGrants?: { max_term_days?: number; grants?: unknown[]; candidates?: unknown[] };
  researchVis?: { grants?: unknown[]; users?: unknown[]; workspaces?: unknown[]; activity?: unknown[] };
  onWrite?: () => Response;
} = {}) {
  const rows = options.accounts ?? [OWNER_ROW, account()];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({
      url, method,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      headers: (init?.headers ?? {}) as Record<string, string>,
    });
    if (url === ACCESS_SELF) return json(options.access ?? OWNER_ACCESS);
    if (url.startsWith(STEP_UP)) {
      return json({ state: options.stepUp ?? "ACTIVE", expires_at: "2026-09-16T10:00:00Z" });
    }
    if (url.startsWith(`${POLICY}/activity`)) return json({ activity: [] });
    if (url === POLICY && method === "GET") return json({ accounts: rows });
    if (url === EXEC_GRANTS && method === "GET" && options.execGrants) {
      return json({
        workspace_id: "ws_exec",
        max_term_days: options.execGrants.max_term_days ?? 366,
        grants: options.execGrants.grants ?? [],
        candidates: options.execGrants.candidates ?? [],
      });
    }
    if (url === RESEARCH_VIS && method === "GET" && options.researchVis) {
      return json({
        grants: options.researchVis.grants ?? [],
        users: options.researchVis.users ?? [],
        workspaces: options.researchVis.workspaces ?? [],
        activity: options.researchVis.activity ?? [],
      });
    }
    if (method !== "GET") {
      if (options.onWrite) return options.onWrite();
      if (url.startsWith(EXEC_GRANTS)) {
        return json({ outcome: method === "DELETE" ? "REVOKED" : "ISSUED", environments: ["paper"] }, 201);
      }
      if (url.startsWith(RESEARCH_VIS)) {
        return json({ outcome: method === "DELETE" ? "REVOKED" : "ISSUED", grant_id: "rvg_1", username: "thanhvuong" }, 201);
      }
      return json({ outcome: "APPLIED", event_id: "e1", external_effect: "NONE" }, 201);
    }
    return json({});
  }) as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <SessionProvider principal={principal()}>
        <ProfileAccess />
      </SessionProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  calls.length = 0;
  vi.spyOn(document, "cookie", "get").mockReturnValue("__Host-portal_csrf=csrf-token");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe("authority", () => {
  it("denies a non-owner and never asks for the policy", async () => {
    mount({ access: { user_id: "u-x", is_owner: false, owner_state: "NOT_OWNER", capabilities: [] } });
    expect(await screen.findByText(/belongs to the Portal owner/)).toBeTruthy();
    expect(calls.filter((c) => c.url === POLICY)).toHaveLength(0);
  });
});

describe("the matrix", () => {
  it("keeps the owner out of the grid and says why", async () => {
    // The owner's authority is the anchor, so there is no cell that could
    // clear it. A Portal whose owner can be un-granted has no way back.
    mount();
    await screen.findByTestId("access-matrix");
    expect(screen.queryByTestId("access-row-bobby")).toBeNull();
    expect(screen.getByTestId("access-row-stan")).toBeTruthy();
    expect(screen.getByText(/not in this grid/)).toBeTruthy();
  });

  it("shows See and Decide as separate grants", async () => {
    mount({
      accounts: [
        OWNER_ROW,
        account({
          capabilities: [
            { capability: "governance.r1.read", grant_id: "g1", workspace_id: null, grant_revision: 1 },
          ],
        }),
      ],
    });
    await screen.findByTestId("access-matrix");
    expect(screen.getByTestId("access-cell-stan-r1-read").getAttribute("data-held")).toBe("true");
    expect(screen.getByTestId("access-cell-stan-r1-decide").getAttribute("data-held")).toBe("false");
  });

  it("shows the read implied by a decide as covered but not revocable on its own", async () => {
    /*
     * `*.decide` implies `*.read` on the server. Rendering the See cell as
     * empty would be a lie; rendering it as an ordinary grant would make a
     * click that cannot work look like a broken control. It is a third state,
     * and it says so.
     */
    mount({
      accounts: [
        OWNER_ROW,
        account({
          capabilities: [
            { capability: "governance.r2.decide", grant_id: "g2", workspace_id: null, grant_revision: 3 },
          ],
        }),
      ],
    });
    await screen.findByTestId("access-matrix");
    const implied = screen.getByTestId("access-cell-stan-r2-read") as HTMLButtonElement;
    expect(implied.getAttribute("data-held")).toBe("implied");
    expect(implied.disabled).toBe(true);
    expect(implied.title).toContain("Revoke Decide");
  });

  it("offers nothing to an account with no Portal access", async () => {
    mount({ accounts: [OWNER_ROW, account({ account_state: "ARCHIVED" })] });
    await screen.findByTestId("access-matrix");
    const cell = screen.getByTestId("access-cell-stan-live-decide") as HTMLButtonElement;
    expect(cell.disabled).toBe(true);
    expect(cell.title).toContain("no access to the Portal");
  });
});

describe("granting", () => {
  it("sends nothing until the owner confirms", async () => {
    mount();
    await screen.findByTestId("access-matrix");
    fireEvent.click(screen.getByTestId("access-cell-stan-canary-decide"));
    await screen.findByTestId("access-confirm");
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  it("names the capability, the consequence and that nothing leaves the Portal", async () => {
    mount();
    await screen.findByTestId("access-matrix");
    fireEvent.click(screen.getByTestId("access-cell-stan-canary-decide"));
    const dialog = await screen.findByTestId("access-confirm");
    expect(dialog.textContent).toContain("governance.canary.decide");
    expect(dialog.textContent).toContain("NONE");
    // A grant never bypasses the gate's own rules, and the copy says so.
    expect(dialog.textContent).toContain("Evidence, quorum, expiry and self-approval");
  });

  it("blocks the change until the owner has stepped up", async () => {
    mount({ stepUp: "REQUIRED" });
    await screen.findByTestId("access-matrix");
    fireEvent.click(screen.getByTestId("access-cell-stan-r1-read"));
    await screen.findByTestId("access-confirm");
    const submit = screen.getByTestId("access-confirm-submit") as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(submit.title).toContain("Re-enter your password");
  });

  it("posts the capability with CSRF and an idempotency key", async () => {
    mount();
    await screen.findByTestId("access-matrix");
    fireEvent.click(screen.getByTestId("access-cell-stan-r2-decide"));
    await screen.findByTestId("access-confirm");
    fireEvent.click(screen.getByTestId("access-confirm-submit"));

    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    const write = calls.find((c) => c.method === "POST")!;
    expect(write.body).toMatchObject({
      grantee_user_id: "u-stan",
      capability: "governance.r2.decide",
    });
    expect(write.headers["x-portal-csrf"]).toBe("csrf-token");
    expect(write.headers["x-portal-idempotency-key"]).toBeTruthy();
  });

  it("revokes a held grant by its id and revision, not by capability name", async () => {
    // The revision is what stops two owners interleaving; sending the
    // capability alone would make "revoke" mean "revoke whatever is there now".
    mount({
      accounts: [
        OWNER_ROW,
        account({
          capabilities: [
            { capability: "governance.live.read", grant_id: "g9", workspace_id: null, grant_revision: 4 },
          ],
        }),
      ],
    });
    await screen.findByTestId("access-matrix");
    fireEvent.click(screen.getByTestId("access-cell-stan-live-read"));
    await screen.findByTestId("access-confirm");
    fireEvent.click(screen.getByTestId("access-confirm-submit"));

    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
    const write = calls.find((c) => c.method === "DELETE")!;
    expect(write.url).toContain("/g9");
    expect(write.body).toMatchObject({ expected_revision: 4 });
  });

  it("repeats the server's refusal in the server's own words", async () => {
    mount({
      onWrite: () =>
        json(
          {
            error: {
              code: "GRANTEE_NOT_IN_WORKSPACE",
              message: "stan is not a member of that workspace. A grant says what somebody may do, never where they may go.",
            },
          },
          409,
        ),
    });
    await screen.findByTestId("access-matrix");
    fireEvent.click(screen.getByTestId("access-cell-stan-r1-decide"));
    await screen.findByTestId("access-confirm");
    fireEvent.click(screen.getByTestId("access-confirm-submit"));

    expect(await screen.findByText(/never where they may go/)).toBeTruthy();
    expect(screen.getByText("GRANTEE_NOT_IN_WORKSPACE")).toBeTruthy();
  });

  it("hides disabled/archived accounts by default when active accounts exist, sorts active first, and offers direct step-up unlock", async () => {
    mount({
      stepUp: "REQUIRED",
      accounts: [
        OWNER_ROW,
        account({ user_id: "u-old", username: "z-old", display_name: "Archived User", account_state: "ARCHIVED" }),
        account({ user_id: "u-stan", username: "stan", display_name: "Stan", account_state: "ACTIVE" }),
      ],
    });
    await screen.findByTestId("access-matrix");
    expect(screen.getByTestId("access-row-stan")).toBeTruthy();
    expect(screen.queryByTestId("access-row-z-old")).toBeNull();
    const toggle = screen.getByTestId("access-hide-withdrawn") as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    fireEvent.click(toggle);
    expect(screen.getByTestId("access-row-z-old")).toBeTruthy();

    // Direct step-up unlock trigger opens the StepUpPrompt without clicking a locked cell first.
    fireEvent.click(screen.getByTestId("access-unlock-step-up"));
    expect(screen.getByText(/Confirm it is you/i)).toBeTruthy();
  });

  it("lets the Portal owner grant and revoke Admin columns while keeping them locked for a delegated Manager", async () => {
    mount({
      accounts: [
        OWNER_ROW,
        account({ user_id: "u-stan", username: "stan", display_name: "Stan", capabilities: [] }),
      ],
    });
    await screen.findByTestId("access-matrix");
    fireEvent.click(screen.getByTestId("access-cell-stan-admin-users"));
    await screen.findByTestId("access-confirm");
    expect(screen.getByTestId("access-confirm").textContent).toContain("administration.users.manage");
    fireEvent.click(screen.getByTestId("access-confirm-submit"));

    await waitFor(() =>
      expect(calls.some((c) => c.method === "POST" && (c.body as { capability?: string })?.capability === "administration.users.manage")).toBe(true),
    );

    cleanup();
    calls.length = 0;
    mount({
      access: {
        user_id: "u-mgr",
        is_owner: false,
        role_preset: "MANAGER",
        owner_state: "NOT_OWNER",
        capabilities: ["administration.profile_access.manage"],
      },
      accounts: [
        OWNER_ROW,
        account({
          user_id: "u-thanhvuong",
          username: "thanhvuong",
          display_name: "Thanhvuong",
          capabilities: [{ capability: "administration.profile_access.manage", grant_id: "g-admin-1", workspace_id: null, grant_revision: 1 }],
        }),
      ],
    });
    await screen.findByTestId("access-matrix");
    const mgrAdminCell = screen.getByTestId("access-cell-thanhvuong-admin-profile_access") as HTMLButtonElement;
    expect(mgrAdminCell.disabled).toBe(true);
    expect(mgrAdminCell.title).toContain("Only the Portal owner");
  });

  it("unifies Execution View (Paper/Sandbox/Live) and Research (View/Run) toggles cleanly into the matrix", async () => {
    const execState = {
      grants: [] as unknown[],
    };
    const tvRow = account({ user_id: "u-tv", username: "thanhvuong", display_name: "Thanhvuong", capabilities: [] });
    mount({
      accounts: [OWNER_ROW, tvRow],
      execGrants: execState,
      researchVis: {
        grants: [
          {
            grant_id: "rvg_tv",
            user_id: "u-tv",
            username: "thanhvuong",
            display_name: "Thanhvuong",
            role: "ADMIN",
            user_status: "ACTIVE",
            is_owner_anchor: false,
            scope: "ALL_WORKSPACES",
            access_level: "FULL_ACCESS",
            workspace_ids: [],
            state: "ACTIVE",
            note: null,
            granted_by_user_id: "u-bobby",
            granted_by_username: "bobby",
            granted_at: "2026-12-14T10:00:00Z",
            updated_at: "2026-12-14T10:00:00Z",
          },
        ],
      },
    });

    // Wait for optional Execution View & Research queries to resolve into headers/cells
    const paperBtn = await screen.findByTestId("access-cell-thanhvuong-exec-paper");
    expect(paperBtn.getAttribute("data-held")).toBe("false");

    // 1. Grant Paper view (POST /api/admin/execution-grants)
    fireEvent.click(paperBtn);
    await screen.findByTestId("access-confirm");
    expect(screen.getByTestId("access-confirm").textContent).toContain("Execution View · Paper");
    fireEvent.click(screen.getByTestId("access-confirm-submit"));
    await waitFor(() =>
      expect(calls.some((c) => c.url === EXEC_GRANTS && c.method === "POST" && (c.body as { username?: string })?.username === "thanhvuong")).toBe(true),
    );
    const grantCall = calls.find((c) => c.url === EXEC_GRANTS && c.method === "POST")!;
    expect(grantCall.body).toMatchObject({ username: "thanhvuong", environments: ["paper"], term_days: 366 });

    // 2. Research Run active implies View disabled ("implied"), clicking Run revokes via DELETE
    const viewBtn = screen.getByTestId("access-cell-thanhvuong-research-view") as HTMLButtonElement;
    const runBtn = screen.getByTestId("access-cell-thanhvuong-research-run") as HTMLButtonElement;
    expect(viewBtn.getAttribute("data-held")).toBe("implied");
    expect(viewBtn.disabled).toBe(true);
    expect(runBtn.getAttribute("data-held")).toBe("true");
    fireEvent.click(runBtn);
    await screen.findByTestId("access-confirm");
    expect(screen.getByTestId("access-confirm").textContent).toContain("Research · Own workspace only");
    fireEvent.click(screen.getByTestId("access-confirm-submit"));
    await waitFor(() =>
      expect(calls.some((c) => c.url === `${RESEARCH_VIS}/thanhvuong` && c.method === "DELETE")).toBe(true),
    );

    // 3. Re-mount with active Execution Paper grant & no Research grant -> toggle Sandbox (renew), toggle off Paper (revoke), toggle Research Run ON (upsert)
    cleanup();
    calls.length = 0;
    mount({
      access: {
        user_id: "u-mgr",
        is_owner: false,
        role_preset: "MANAGER",
        owner_state: "NOT_OWNER",
        capabilities: ["administration.profile_access.manage"],
      },
      accounts: [OWNER_ROW, tvRow],
      execGrants: {
        grants: [
          {
            user_id: "u-tv",
            username: "thanhvuong",
            display_name: "Thanhvuong",
            environments: ["paper"],
            term_started_at: "2026-12-14T10:00:00Z",
            expires_at: "2027-12-14T10:00:00Z",
            revoked_at: null,
            status: "ACTIVE",
          },
        ],
      },
      researchVis: { grants: [] },
    });

    const sbxBtn = await screen.findByTestId("access-cell-thanhvuong-exec-sandbox");
    fireEvent.click(sbxBtn);
    await screen.findByTestId("access-confirm");
    fireEvent.click(screen.getByTestId("access-confirm-submit"));
    await waitFor(() =>
      expect(calls.some((c) => c.url === `${EXEC_GRANTS}/thanhvuong/renew` && c.method === "POST")).toBe(true),
    );
    expect(calls.find((c) => c.url === `${EXEC_GRANTS}/thanhvuong/renew`)!.body).toMatchObject({
      environments: ["paper", "sandbox"],
    });

    fireEvent.click(screen.getByTestId("access-cell-thanhvuong-exec-paper"));
    await screen.findByTestId("access-confirm");
    fireEvent.click(screen.getByTestId("access-confirm-submit"));
    await waitFor(() =>
      expect(calls.some((c) => c.url === `${EXEC_GRANTS}/thanhvuong` && c.method === "DELETE")).toBe(true),
    );

    fireEvent.click(screen.getByTestId("access-cell-thanhvuong-research-run"));
    await screen.findByTestId("access-confirm");
    expect(screen.getByTestId("access-confirm").textContent).toContain("Research · Run all");
    fireEvent.click(screen.getByTestId("access-confirm-submit"));
    await waitFor(() =>
      expect(calls.some((c) => c.url === RESEARCH_VIS && c.method === "POST")).toBe(true),
    );
    expect(calls.find((c) => c.url === RESEARCH_VIS && c.method === "POST")!.body).toMatchObject({
      username: "thanhvuong",
      scope: "ALL_WORKSPACES",
      access_level: "FULL_ACCESS",
    });

    // Manager still sees Admin columns locked while Execution & Research remain clickable
    expect((screen.getByTestId("access-cell-thanhvuong-admin-users") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("access-cell-thanhvuong-exec-sandbox") as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByTestId("access-cell-thanhvuong-research-run") as HTMLButtonElement).disabled).toBe(false);
  });

  it("renders the legend, per-account posture summary, and domain focus filter pills cleanly", async () => {
    const tvRow = account({ user_id: "u-tv", username: "thanhvuong", display_name: "Thanhvuong", capabilities: [] });
    mount({
      accounts: [OWNER_ROW, tvRow],
      execGrants: {
        grants: [
          {
            user_id: "u-tv",
            username: "thanhvuong",
            display_name: "Thanhvuong",
            environments: ["paper", "sandbox", "live"],
            term_started_at: "2026-12-14T10:00:00Z",
            expires_at: "2027-12-14T10:00:00Z",
            revoked_at: null,
            status: "ACTIVE",
          },
        ],
      },
      researchVis: {
        grants: [
          {
            grant_id: "rvg_tv",
            user_id: "u-tv",
            username: "thanhvuong",
            display_name: "Thanhvuong",
            role: "ADMIN",
            user_status: "ACTIVE",
            is_owner_anchor: false,
            scope: "ALL_WORKSPACES",
            access_level: "FULL_ACCESS",
            workspace_ids: [],
            state: "ACTIVE",
            note: null,
            granted_by_user_id: "u-bobby",
            granted_by_username: "bobby",
            granted_at: "2026-12-14T10:00:00Z",
            updated_at: "2026-12-14T10:00:00Z",
          },
        ],
      },
    });

    await screen.findByTestId("access-matrix-legend");
    expect(screen.getByTestId("access-matrix-legend").textContent).toContain("Implied");
    expect(screen.getByTestId("access-posture-thanhvuong").textContent).toBe("Exec 3/3 · Research Run");

    // Focus solely on Execution View -> Governance/Admin columns hide while Execution View stays visible
    fireEvent.click(screen.getByTestId("access-domain-execution"));
    expect(screen.getByTestId("access-cell-thanhvuong-exec-paper")).toBeTruthy();
    expect(screen.queryByTestId("access-cell-thanhvuong-r1-read")).toBeNull();
    expect(screen.queryByTestId("access-cell-thanhvuong-admin-users")).toBeNull();

    // Restore All domains -> every column group returns
    fireEvent.click(screen.getByTestId("access-domain-all"));
    expect(screen.getByTestId("access-cell-thanhvuong-r1-read")).toBeTruthy();
    expect(screen.getByTestId("access-cell-thanhvuong-admin-users")).toBeTruthy();
  });
});
