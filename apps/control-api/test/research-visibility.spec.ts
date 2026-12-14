import { describe, expect, it, vi } from "vitest";
import { WorkspacesRepository } from "../src/repos/workspaces";
import { ResearchVisibilityService } from "../src/admin/research-visibility.service";
import { ResearchVisibilityController } from "../src/admin/research-visibility.controller";
import { ResearchVisibilitySelfController } from "../src/admin/research-visibility-self.controller";
import { resolveResearchWorkspaceAccess, RESEARCH_WORKSPACE_ACCESS_SQL, RESEARCH_WORKSPACE_WRITE_ACCESS_SQL } from "../src/research/workspace-access";
import { ResearchRunAttributionController } from "../src/research/run-attribution.controller";
import { ResearchRunLibraryController } from "../src/research/run-library.controller";
import { ResearchRunAdmissionService } from "../src/research/run-admission.service";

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
      if (sql.includes("research.alpha_versions") && sql.includes("created_at")) {
        throw new Error(`Unexpected created_at column in research.alpha_versions query: ${sql}`);
      }
      if (sql.includes("FROM research.alpha_versions WHERE workspace_id = $1 AND alpha_version_id = $2")) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes("FROM research.alpha_versions WHERE alpha_version_id = $1 ORDER BY registered_at DESC")) {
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

    // Omitting workspace_id with runId or alphaVersionId automatically resolves the owning workspace for granted users
    expect(
      await repo.resolveResearchWorkspace(undefined, "ws_bobby", "usr_bobby", { runId: "rrun_123", mode: "READ" }),
    ).toBe("ws_other");
    expect(
      await repo.resolveResearchWorkspace(undefined, "ws_bobby", "usr_bobby", { alphaVersionId: "av_other_1_0_0", mode: "READ" }),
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

  it("resolves cross-workspace run attribution and merged Run Library queries", async () => {
    const query = vi.fn(async (sql: string, args: unknown[] = []) => {
      if (sql.includes("FROM public.portal_owner_anchor")) return { rowCount: 1, rows: [{ user_id: "usr_bobby" }] };
      if (sql.includes("FROM workspace_members WHERE workspace_id")) return { rowCount: args[0] === "ws_bobby" ? 1 : 0, rows: [] };
      if (sql.includes("FROM public.research_visibility_grants")) {
        return {
          rowCount: 1,
          rows: [{
            grant_id: "rvg_bobby", user_id: "usr_bobby", scope: "ALL_WORKSPACES", access_level: "FULL_ACCESS",
            workspace_ids: [], state: "ACTIVE", note: null, granted_by_user_id: "usr_bobby",
            granted_at: new Date(), updated_at: new Date(),
          }],
        };
      }
      if (sql.includes("FROM workspaces WHERE workspace_id = $1")) return { rowCount: 1, rows: [{ "?column?": 1 }] };
      if (sql.includes("FROM research.runs WHERE workspace_id = $1 AND run_id = $2")) return { rowCount: 0, rows: [] };
      if (sql.includes("FROM research.runs WHERE run_id = $1")) return { rowCount: 1, rows: [{ workspace_id: "ws_claude" }] };
      if (sql.includes("AS created_by_username")) {
        return {
          rowCount: 1,
          rows: [{
            workspace_id: "ws_claude", workspace_name: "Claude Lab", run_id: "rrun_01",
            alpha_id: "alpha-one", alpha_version_id: "av_alpha_one_1_0_0",
            created_by_user_id: "usr_claude", created_by_username: "claude-v13-admin",
            created_by_display_name: "Claude V13 Admin", submitted_at_utc_ms: "1790000000000",
          }],
        };
      }
      return { rowCount: 0, rows: [] };
    });
    const repo = new WorkspacesRepository({ query } as never);
    const attrCtrl = new ResearchRunAttributionController({ query } as never, repo);
    const attr = await attrCtrl.attribution(
      { portalUser: { userId: "usr_bobby" }, portalWorkspaceId: "ws_bobby" } as never,
      "rrun_01",
      {},
    );
    expect(attr).toEqual({
      schema_version: "research.run-attribution.v1",
      run_id: "rrun_01",
      workspace_id: "ws_claude",
      workspace_name: "Claude Lab",
      alpha_id: "alpha-one",
      alpha_version_id: "av_alpha_one_1_0_0",
      created_by: {
        user_id: "usr_claude",
        username: "claude-v13-admin",
        display_name: "Claude V13 Admin",
      },
      submitted_at_utc_ms: 1790000000000,
    });

    const listSpy = vi.fn().mockResolvedValue({ items: [] });
    const mockWs = {
      listAccessibleResearchWorkspaces: vi.fn().mockResolvedValue([
        { workspaceId: "ws_bobby", name: "Bobby", ownerUserId: "usr_bobby", ownerUsername: "bobby", accessSource: "MEMBERSHIP", accessLevel: "FULL_ACCESS", runCount: 1, alphaCount: 1 },
        { workspaceId: "ws_claude", name: "Claude", ownerUserId: "usr_claude", ownerUsername: "claude-v13-admin", accessSource: "OWNER_ANCHOR", accessLevel: "FULL_ACCESS", runCount: 25, alphaCount: 3 },
      ]),
      resolveResearchWorkspace: vi.fn().mockResolvedValue("ws_bobby"),
    };
    const libCtrl = new ResearchRunLibraryController({ list: listSpy } as never, mockWs as never);
    await libCtrl.list({ portalUser: { userId: "usr_bobby" }, portalWorkspaceId: "ws_bobby" } as never, {});
    expect(listSpy).toHaveBeenCalledWith(
      { workspaceId: "ws_bobby", actorUserId: "usr_bobby" },
      expect.objectContaining({ scope: "all", workspace_id: "ws_bobby" }),
      ["ws_bobby", "ws_claude"],
    );
  });

  it("returns typed PROFILE_TRIAL_COUNT_NOT_ADMITTED on non-mode5 multi-trial Q130 requests and accepts research.alpha-source.v2", () => {
    const svc = new ResearchRunAdmissionService({} as never, {
      FEATURE_RESEARCH_RUN_PRODUCER: "true",
      FEATURE_RESEARCH_Q130_ROUTES: "true",
      FEATURE_RESEARCH_IMPORTED_EXECUTION: "true",
    } as never);
    const refusal = svc.importedConfigurationRefusal(
      {
        schema_version: "research.requested-spec.v2",
        strategy_id: "v2-1-q130-antichase-okx",
        alpha_binding: { alpha_id: "v2-1-q130-antichase-okx", alpha_version_id: "av_1", source_digest: "a".repeat(64) },
        execution_route: "intrabar_bracket",
        route_params: {},
        protocol: "three_window_decay",
        optimization_mode: "mode_1_decay",
        optimization_schedule: "global",
        optuna_trials: 4,
        early_stopping: null,
        random_seed: 42,
        client: { engine_release_id: "er_quantbt_130", config_digest: "b".repeat(64) },
        data: { dataset_id: "okx_perp_1h", symbol: "BTC-USDT-SWAP", timeframe: "1h" },
        windows: {
          in_sample: { start_utc_ms: 1, end_exclusive_utc_ms: 2 },
          validation: { start_utc_ms: 2, end_exclusive_utc_ms: 3 },
          out_of_sample: { start_utc_ms: 3, end_exclusive_utc_ms: 4 },
        },
        walk_forward: null,
        parameter_space_overrides: [{ name: "fast", kind: "pin", value: 12 }],
        optimization_config: { q130_mode: "standard" },
        not_publishable: false,
      } as never,
      {
        schema_version: "research.alpha-source.v2",
        entrypoint: "alpha:Alpha",
        timeframes: ["1h"],
        warmup_bars: 50,
        determinism: { seed_required: true },
        parameter_space: { fast: { kind: "int_range", low: 4, high: 48, step: 2 } },
      },
      "alpha:Alpha",
    );
    expect(refusal).toMatchObject({ reason_code: "PROFILE_TRIAL_COUNT_NOT_ADMITTED", field_path: ["optuna_trials"] });
  });
});
