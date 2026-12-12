import { describe, expect, it, vi } from "vitest";
import { WorkspacesRepository } from "../src/repos/workspaces";
import { ResearchVisibilityService } from "../src/admin/research-visibility.service";
import { ResearchVisibilityController } from "../src/admin/research-visibility.controller";
import { ResearchVisibilitySelfController } from "../src/admin/research-visibility-self.controller";
import { resolveResearchWorkspaceAccess, RESEARCH_WORKSPACE_ACCESS_SQL, RESEARCH_WORKSPACE_WRITE_ACCESS_SQL } from "../src/research/workspace-access";

describe("cross-workspace research visibility grants", () => {
  it("keeps strict SQL compatibility with FROM workspace_members while allowing active visibility grants", () => {
    expect(RESEARCH_WORKSPACE_ACCESS_SQL).toContain("FROM workspace_members");
    expect(RESEARCH_WORKSPACE_ACCESS_SQL).toContain("research_visibility_grants");
    expect(RESEARCH_WORKSPACE_WRITE_ACCESS_SQL).toContain("access_level = 'FULL_ACCESS'");
  });

  it("grants owner anchor ALL_WORKSPACES + FULL_ACCESS and lets granted principals view other workspaces", async () => {
    const query = vi.fn(async (sql: string, args: unknown[] = []) => {
      if (sql.includes("FROM public.portal_owner_anchor")) {
        return { rowCount: 1, rows: [{ user_id: "usr_bobby" }] };
      }
      if (sql.includes("FROM workspace_members WHERE workspace_id")) {
        const [ws, uid] = args;
        return { rowCount: ws === "ws_stan" && uid === "usr_stan" ? 1 : 0, rows: [] };
      }
      if (sql.includes("FROM public.research_visibility_grants")) {
        const [uid] = args;
        if (uid === "usr_stan") {
          return {
            rowCount: 1,
            rows: [
              {
                grant_id: "rvg_stan",
                user_id: "usr_stan",
                scope: "ALL_WORKSPACES",
                access_level: "FULL_ACCESS",
                workspace_ids: [],
                state: "ACTIVE",
                note: "Pre-seeded",
                granted_by_user_id: "usr_bobby",
                granted_at: new Date("2026-12-12T00:00:00Z"),
                updated_at: new Date("2026-12-12T00:00:00Z"),
              },
            ],
          };
        }
        if (uid === "usr_reader") {
          return {
            rowCount: 1,
            rows: [
              {
                grant_id: "rvg_reader",
                user_id: "usr_reader",
                scope: "SPECIFIC_WORKSPACES",
                access_level: "READ_ONLY",
                workspace_ids: ["ws_other"],
                state: "ACTIVE",
                note: null,
                granted_by_user_id: "usr_bobby",
                granted_at: new Date("2026-12-12T00:00:00Z"),
                updated_at: new Date("2026-12-12T00:00:00Z"),
              },
            ],
          };
        }
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes("FROM workspaces WHERE workspace_id = $1")) {
        return { rowCount: 1, rows: [{ "?column?": 1 }] };
      }
      if (sql.includes("FROM research.runs WHERE workspace_id = $1 AND run_id = $2")) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes("FROM research.runs WHERE run_id = $1")) {
        return { rowCount: 1, rows: [{ workspace_id: "ws_other" }] };
      }
      return { rowCount: 0, rows: [] };
    });

    const repo = new WorkspacesRepository({ query } as never);

    expect(await repo.canAccessResearchWorkspace("ws_other", "usr_bobby", "WRITE")).toBe(true);
    expect(await repo.canAccessResearchWorkspace("ws_other", "usr_stan", "WRITE")).toBe(true);
    expect(await repo.canAccessResearchWorkspace("ws_other", "usr_reader", "READ")).toBe(true);
    expect(await repo.canAccessResearchWorkspace("ws_other", "usr_reader", "WRITE")).toBe(false);
    expect(await repo.canAccessResearchWorkspace("ws_blocked", "usr_reader", "READ")).toBe(false);

    // Omitting workspace_id with runId automatically resolves the run's owning workspace for granted users
    expect(
      await repo.resolveResearchWorkspace(undefined, "ws_bobby", "usr_bobby", { runId: "rrun_123", mode: "READ" }),
    ).toBe("ws_other");
    // Minimal { isMember } mocks still work seamlessly
    expect(
      await resolveResearchWorkspaceAccess({ isMember: async () => true }, "ws_x", "ws_x", "usr_x"),
    ).toBe("ws_x");
  });

  it("refuses downgrading or revoking the portal owner anchor and requires step-up + idempotency key on controller", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rowCount: 0, rows: [] };
      if (sql.includes("FROM public.research_visibility_grant_events WHERE idempotency_key")) return { rowCount: 0, rows: [] };
      if (sql.includes("FROM public.portal_users")) return { rowCount: 1, rows: [{ user_id: "usr_bobby", username: "bobby", archived_at: null }] };
      if (sql.includes("FROM public.portal_owner_anchor")) return { rowCount: 1, rows: [{ user_id: "usr_bobby" }] };
      return { rowCount: 0, rows: [] };
    });
    const pool = { connect: vi.fn().mockResolvedValue({ query, release: vi.fn() }), query };
    const service = new ResearchVisibilityService(pool as never, new WorkspacesRepository(pool as never));
    const controller = new ResearchVisibilityController(
      service,
      { stepUpExpiry: vi.fn().mockResolvedValue(new Date(Date.now() + 60_000)) } as never,
    );

    await expect(
      controller.upsert(
        {
          headers: { "x-portal-idempotency-key": "test-key-0001" },
          portalUser: { userId: "usr_bobby" } as never,
          portalSession: { sessionId: "sess_1" },
        } as never,
        { username: "bobby", scope: "ALL_WORKSPACES", access_level: "READ_ONLY" },
      ),
    ).rejects.toMatchObject({ status: 422, code: "OWNER_ANCHOR_FULL_ACCESS_REQUIRED" });

    await expect(
      controller.revoke(
        {
          headers: { "x-portal-idempotency-key": "test-key-0002" },
          portalUser: { userId: "usr_bobby" } as never,
          portalSession: { sessionId: "sess_1" },
        } as never,
        "bobby",
      ),
    ).rejects.toMatchObject({ status: 422, code: "OWNER_ANCHOR_FULL_ACCESS_REQUIRED" });

    // Self controller delegates cleanly
    const selfCtrl = new ResearchVisibilitySelfController({
      self: vi.fn().mockResolvedValue({ scope: "ALL_WORKSPACES" }),
    } as never);
    await expect(selfCtrl.self({ portalUser: { userId: "usr_stan", username: "stan" } } as never)).resolves.toEqual({
      scope: "ALL_WORKSPACES",
    });
  });
});
