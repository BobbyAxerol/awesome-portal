import { Inject, Injectable, Optional } from "@nestjs/common";
import { Pool, PoolClient } from "pg";
import { CONTROL_API_POOL, CONTROL_API_CONFIG } from "../tokens";
import type { ControlApiConfig } from "../config";
import { retainedReview } from "../execution/retained-read-profile";
import { defaultWorkspaceGrantsEnabled, grantCovers, requiredEnvironments, EXECUTION_ENVIRONMENTS,
  type DefaultExecutionGrant, type ExecutionEnvironment } from "../execution/default-execution-workspace";

export type ResearchVisibilityScope = "ALL_WORKSPACES" | "SPECIFIC_WORKSPACES" | "OWN_WORKSPACE_ONLY";
export type ResearchVisibilityAccessLevel = "READ_ONLY" | "FULL_ACCESS" | "OWN_ONLY";

export interface ResearchVisibilityGrantRecord {
  grantId: string;
  userId: string;
  scope: "ALL_WORKSPACES" | "SPECIFIC_WORKSPACES";
  accessLevel: "READ_ONLY" | "FULL_ACCESS";
  workspaceIds: string[];
  state: "ACTIVE" | "REVOKED";
  note: string | null;
  grantedByUserId: string | null;
  grantedAt: Date;
  updatedAt: Date;
}

export interface EffectiveResearchVisibility {
  userId: string;
  isOwnerAnchor: boolean;
  scope: ResearchVisibilityScope;
  accessLevel: ResearchVisibilityAccessLevel;
  canViewAllWorkspaces: boolean;
  workspaceIds: string[];
  grant: ResearchVisibilityGrantRecord | null;
}

export interface ResearchWorkspaceResolveOptions {
  runId?: string;
  alphaId?: string;
  alphaVersionId?: string;
  mode?: "READ" | "WRITE";
}

export interface AccessibleResearchWorkspace {
  workspaceId: string;
  name: string;
  ownerUserId: string;
  ownerUsername: string | null;
  accessSource: "OWNER_ANCHOR" | "MEMBERSHIP" | "GRANT";
  accessLevel: "FULL_ACCESS" | "READ_ONLY";
  runCount: number;
  alphaCount: number;
}

export interface Workspace {
  workspaceId: string;
  name: string;
  ownerUserId: string;
  createdAt: Date;
}

interface WorkspaceRow {
  workspace_id: string;
  name: string;
  owner_user_id: string;
  created_at: Date;
}

@Injectable()
export class WorkspacesRepository {
  constructor(@Inject(CONTROL_API_POOL) private readonly pool: Pool | PoolClient,
    @Optional() @Inject(CONTROL_API_CONFIG) private readonly config?: ControlApiConfig) {}

  async findByMembership(userId: string): Promise<Workspace[]> {
    const result = await this.pool.query<WorkspaceRow>(
      `SELECT w.* FROM workspaces w
       JOIN workspace_members m ON m.workspace_id = w.workspace_id
       WHERE m.user_id = $1
       ORDER BY w.created_at`,
      [userId],
    );
    return result.rows.map((row) => ({
      workspaceId: row.workspace_id,
      name: row.name,
      ownerUserId: row.owner_user_id,
      createdAt: row.created_at,
    }));
  }

  async personalWorkspace(userId: string): Promise<Workspace | null> {
    const memberships = await this.findByMembership(userId);
    const owned = memberships.find((item) => item.ownerUserId === userId);
    if (owned) return owned;
    return null;
  }

  async createPersonal(userId: string, username: string): Promise<Workspace> {
    const workspaceId = await this.ensurePersonal(userId, username);
    const result = await this.pool.query<WorkspaceRow>(
      `SELECT * FROM workspaces WHERE workspace_id = $1`,
      [workspaceId],
    );
    const row = result.rows[0];
    return {
      workspaceId: row.workspace_id,
      name: row.name,
      ownerUserId: row.owner_user_id,
      createdAt: row.created_at,
    };
  }

  async ensurePersonal(userId: string, username: string): Promise<string> {
    const { newUlid } = await import("../id");
    const existing = await this.personalWorkspace(userId);
    if (existing) return existing.workspaceId;
    const workspaceId = newUlid("ws");
    // One statement is atomic for both a Pool and a caller-owned PoolClient:
    // a membership refusal must not leave a committed owner-only workspace.
    // This does not change personal-workspace selection, deduplicate concurrent
    // provisioning, or establish an actor/session-generation authority fence.
    const result = await this.pool.query<{ workspace_id: string }>(
      `WITH created AS (
         INSERT INTO workspaces (workspace_id, name, owner_user_id)
         VALUES ($1, $2, $3)
         RETURNING workspace_id
       ), member AS (
         INSERT INTO workspace_members (workspace_id, user_id, role)
         SELECT workspace_id, $3, 'OWNER' FROM created
         RETURNING workspace_id
       )
       SELECT workspace_id FROM member`,
      [workspaceId, `${username}'s workspace`, userId],
    );
    return result.rows[0].workspace_id;
  }

  async isMember(workspaceId: string, userId: string): Promise<boolean> {
    const result = await this.pool.query(
      `SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
      [workspaceId, userId],
    );
    return result.rowCount !== null && result.rowCount > 0;
  }

  /** Explicitly adds a non-owner workspace membership (`MEMBER`). */
  async addMember(workspaceId: string, userId: string): Promise<{ inserted: boolean }> {
    const result = await this.pool.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role)
       VALUES ($1, $2, 'MEMBER')
       ON CONFLICT (workspace_id, user_id) DO NOTHING
       RETURNING workspace_id`,
      [workspaceId, userId],
    );
    return { inserted: (result.rowCount ?? 0) > 0 };
  }

  /** Explicitly removes a non-owner workspace membership; refuses removing an OWNER. */
  async removeMember(workspaceId: string, userId: string): Promise<{ removed: boolean }> {
    const result = await this.pool.query(
      `DELETE FROM workspace_members
       WHERE workspace_id = $1 AND user_id = $2 AND role <> 'OWNER'
       RETURNING workspace_id`,
      [workspaceId, userId],
    );
    return { removed: (result.rowCount ?? 0) > 0 };
  }

  /** DR-30 resolver. Only the configured projection workspace can ever be the default, only for an ACTIVE user,
   * only from an unrevoked, unexpired scoped grant. More than one candidate workspace is AMBIGUOUS and no
   * workspace is chosen (fail closed). Disabled feature/config is UNAVAILABLE. Database errors propagate. */
  async defaultExecutionGrant(userId: string): Promise<DefaultExecutionGrant> {
    const configured = this.config?.EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID;
    if (!defaultWorkspaceGrantsEnabled(this.config) || !configured) return { state: "UNAVAILABLE" };
    const result = await this.pool.query<{ workspace_id: string; execution_environments: string[] }>(
      `SELECT g.workspace_id, g.execution_environments FROM execution_retained_review_access g
        JOIN portal_users u ON u.user_id=g.user_id AND u.status='ACTIVE' AND NOT u.must_change_password AND u.archived_at IS NULL
        WHERE g.user_id=$1 AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp()
          AND cardinality(g.execution_environments)>0 ORDER BY g.workspace_id LIMIT 3`, [userId]);
    const workspaces = new Set(result.rows.map(row => row.workspace_id));
    if (workspaces.size === 0) return { state: "NONE" };
    if (workspaces.size > 1) return { state: "AMBIGUOUS" };
    const row = result.rows[0];
    if (row.workspace_id !== configured) return { state: "NONE" };
    const environments = row.execution_environments.filter((item): item is ExecutionEnvironment =>
      (EXECUTION_ENVIRONMENTS as readonly string[]).includes(item));
    return environments.length === 0 ? { state: "NONE" } : { state: "GRANTED", workspaceId: configured, environments };
  }

  /** The configured workspace id when this user's scoped grant covers every required environment, else null. */
  async defaultExecutionWorkspaceFor(userId: string, required: readonly ExecutionEnvironment[] | null): Promise<string | null> {
    const grant = await this.defaultExecutionGrant(userId);
    return grant.state === "GRANTED" && grantCovers(grant.environments, required) ? grant.workspaceId : null;
  }

  /** GET authority only. Never use this for Research, Governance decide or writes. */
  async canReadExecution(workspaceId: string, userId: string, environment?: string): Promise<boolean> {
    const configured = this.config?.EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID;
    if (configured && workspaceId === configured && defaultWorkspaceGrantsEnabled(this.config)) {
      // Several callers (manager lists/model) pass no environment: the environment is then enforced by the guard
      // (an unnamed environment needs the full grant) and by the per-environment read scopes. A named one is checked here.
      const grant = await this.defaultExecutionGrant(userId);
      if (grant.state === "GRANTED" && (environment === undefined ? grant.environments.length > 0
        : grantCovers(grant.environments, requiredEnvironments(environment)))) return true;
    }
    if (!retainedReview(this.config)) return this.isMember(workspaceId, userId);
    if (workspaceId !== this.config!.EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID ||
      (environment !== undefined && !["paper", "sandbox", "live", "all", "canary"].includes(environment))) return false;
    const result = await this.pool.query(`SELECT 1 FROM portal_users u WHERE u.user_id=$2
      AND u.status='ACTIVE' AND NOT u.must_change_password AND (
        EXISTS(SELECT 1 FROM portal_owner_anchor a WHERE a.anchor_id='PORTAL_OWNER' AND a.user_id=u.user_id)
        OR EXISTS(SELECT 1 FROM workspace_members m WHERE m.workspace_id=$1 AND m.user_id=u.user_id)
        OR EXISTS(SELECT 1 FROM execution_retained_review_access g WHERE g.workspace_id=$1 AND g.user_id=u.user_id
          AND cardinality(g.execution_environments)=0 AND g.revoked_at IS NULL AND g.expires_at>now()))`,[workspaceId,userId]);
    return Boolean(result.rowCount);
  }

  /** Resolves effective cross-workspace Research visibility (owner anchor implies ALL_WORKSPACES + FULL_ACCESS). */
  async getResearchVisibility(userId: string): Promise<EffectiveResearchVisibility> {
    const anchor = await this.pool.query<{ user_id: string }>(
      `SELECT user_id FROM public.portal_owner_anchor WHERE anchor_id = 'PORTAL_OWNER' LIMIT 2`,
    );
    const isOwnerAnchor = anchor.rowCount === 1 && anchor.rows[0]?.user_id === userId;

    const grantRes = await this.pool.query<{
      grant_id: string;
      user_id: string;
      scope: "ALL_WORKSPACES" | "SPECIFIC_WORKSPACES";
      access_level: "READ_ONLY" | "FULL_ACCESS";
      workspace_ids: string[] | null;
      state: "ACTIVE" | "REVOKED";
      note: string | null;
      granted_by_user_id: string | null;
      granted_at: Date;
      updated_at: Date;
    }>(
      `SELECT grant_id, user_id, scope, access_level, workspace_ids, state, note, granted_by_user_id, granted_at, updated_at
       FROM public.research_visibility_grants
       WHERE user_id = $1 AND state = 'ACTIVE'
       LIMIT 1`,
      [userId],
    );

    const row = grantRes.rows[0];
    const grant: ResearchVisibilityGrantRecord | null = row
      ? {
          grantId: row.grant_id,
          userId: row.user_id,
          scope: row.scope,
          accessLevel: row.access_level,
          workspaceIds: Array.isArray(row.workspace_ids) ? row.workspace_ids : [],
          state: row.state,
          note: row.note,
          grantedByUserId: row.granted_by_user_id,
          grantedAt: row.granted_at,
          updatedAt: row.updated_at,
        }
      : null;

    if (isOwnerAnchor) {
      return {
        userId,
        isOwnerAnchor: true,
        scope: "ALL_WORKSPACES",
        accessLevel: "FULL_ACCESS",
        canViewAllWorkspaces: true,
        workspaceIds: [],
        grant,
      };
    }

    if (grant) {
      return {
        userId,
        isOwnerAnchor: false,
        scope: grant.scope,
        accessLevel: grant.accessLevel,
        canViewAllWorkspaces: grant.scope === "ALL_WORKSPACES",
        workspaceIds: grant.workspaceIds,
        grant,
      };
    }

    return {
      userId,
      isOwnerAnchor: false,
      scope: "OWN_WORKSPACE_ONLY",
      accessLevel: "OWN_ONLY",
      canViewAllWorkspaces: false,
      workspaceIds: [],
      grant: null,
    };
  }

  /** Checks whether `userId` may READ or WRITE Research resources in `workspaceId`. */
  async canAccessResearchWorkspace(
    workspaceId: string,
    userId: string,
    mode: "READ" | "WRITE" = "READ",
  ): Promise<boolean> {
    if (await this.isMember(workspaceId, userId)) return true;
    const visibility = await this.getResearchVisibility(userId);
    if (mode === "WRITE" && visibility.accessLevel !== "FULL_ACCESS") return false;
    if (visibility.scope === "ALL_WORKSPACES") {
      const exists = await this.pool.query(`SELECT 1 FROM workspaces WHERE workspace_id = $1 LIMIT 1`, [workspaceId]);
      return (exists.rowCount ?? 0) > 0;
    }
    if (visibility.scope === "SPECIFIC_WORKSPACES") {
      return visibility.workspaceIds.includes(workspaceId);
    }
    return false;
  }

  /**
   * Resolves the effective Research workspace ID for a request.
   * When `workspace_id` is omitted on a `:runId` / alpha request and the object lives in
   * another user's workspace, authorized cross-workspace principals resolve automatically.
   */
  async resolveResearchWorkspace(
    requestedWorkspaceId: string | undefined,
    fallbackWorkspaceId: string,
    userId: string,
    opts?: ResearchWorkspaceResolveOptions,
  ): Promise<string | null> {
    const mode = opts?.mode ?? "READ";
    if (requestedWorkspaceId) {
      return (await this.canAccessResearchWorkspace(requestedWorkspaceId, userId, mode))
        ? requestedWorkspaceId
        : null;
    }

    if (opts?.runId) {
      const inFallback = await this.pool.query(
        `SELECT 1 FROM research.runs WHERE workspace_id = $1 AND run_id = $2 LIMIT 1`,
        [fallbackWorkspaceId, opts.runId],
      );
      if ((inFallback.rowCount ?? 0) === 0) {
        const lookup = await this.pool.query<{ workspace_id: string }>(
          `SELECT workspace_id FROM research.runs WHERE run_id = $1 ORDER BY created_at DESC LIMIT 1`,
          [opts.runId],
        );
        const ownerWs = lookup.rows[0]?.workspace_id;
        if (ownerWs) {
          return (await this.canAccessResearchWorkspace(ownerWs, userId, mode)) ? ownerWs : null;
        }
      }
    }

    if (opts?.alphaVersionId) {
      const inFallback = await this.pool.query(
        `SELECT 1 FROM research.alpha_versions WHERE workspace_id = $1 AND alpha_version_id = $2 LIMIT 1`,
        [fallbackWorkspaceId, opts.alphaVersionId],
      );
      if ((inFallback.rowCount ?? 0) === 0) {
        const lookup = await this.pool.query<{ workspace_id: string }>(
          `SELECT workspace_id FROM research.alpha_versions WHERE alpha_version_id = $1 ORDER BY registered_at DESC LIMIT 1`,
          [opts.alphaVersionId],
        );
        const ownerWs = lookup.rows[0]?.workspace_id;
        if (ownerWs) {
          return (await this.canAccessResearchWorkspace(ownerWs, userId, mode)) ? ownerWs : null;
        }
      }
    }

    if (opts?.alphaId) {
      const inFallback = await this.pool.query(
        `SELECT 1 FROM research.alphas WHERE workspace_id = $1 AND alpha_id = $2 LIMIT 1`,
        [fallbackWorkspaceId, opts.alphaId],
      );
      if ((inFallback.rowCount ?? 0) === 0) {
        const lookup = await this.pool.query<{ workspace_id: string }>(
          `SELECT workspace_id FROM research.alphas WHERE alpha_id = $1 ORDER BY created_at DESC LIMIT 1`,
          [opts.alphaId],
        );
        const ownerWs = lookup.rows[0]?.workspace_id;
        if (ownerWs) {
          return (await this.canAccessResearchWorkspace(ownerWs, userId, mode)) ? ownerWs : null;
        }
      }
    }

    return (await this.canAccessResearchWorkspace(fallbackWorkspaceId, userId, mode))
      ? fallbackWorkspaceId
      : null;
  }

  /** Lists all Research workspaces the caller may view, with owner & run/alpha counts. */
  async listAccessibleResearchWorkspaces(userId: string): Promise<AccessibleResearchWorkspace[]> {
    const visibility = await this.getResearchVisibility(userId);
    const result = await this.pool.query<{
      workspace_id: string;
      name: string;
      owner_user_id: string;
      owner_username: string | null;
      is_member: boolean;
      run_count: string;
      alpha_count: string;
    }>(
      `SELECT
         w.workspace_id,
         w.name,
         w.owner_user_id,
         u.username AS owner_username,
         EXISTS (SELECT 1 FROM workspace_members m WHERE m.workspace_id = w.workspace_id AND m.user_id = $1) AS is_member,
         (SELECT count(*)::text FROM research.runs r WHERE r.workspace_id = w.workspace_id) AS run_count,
         (SELECT count(*)::text FROM research.alphas a WHERE a.workspace_id = w.workspace_id) AS alpha_count
       FROM workspaces w
       LEFT JOIN public.portal_users u ON u.user_id = w.owner_user_id
       WHERE
         EXISTS (SELECT 1 FROM workspace_members m WHERE m.workspace_id = w.workspace_id AND m.user_id = $1)
         OR $2::boolean
         OR ($3::boolean AND w.workspace_id = ANY($4::text[]))
       ORDER BY w.created_at ASC, w.workspace_id ASC`,
      [
        userId,
        visibility.scope === "ALL_WORKSPACES",
        visibility.scope === "SPECIFIC_WORKSPACES",
        visibility.workspaceIds,
      ],
    );

    return result.rows.map((row) => ({
      workspaceId: row.workspace_id,
      name: row.name,
      ownerUserId: row.owner_user_id,
      ownerUsername: row.owner_username,
      accessSource: row.is_member ? "MEMBERSHIP" : visibility.isOwnerAnchor ? "OWNER_ANCHOR" : "GRANT",
      accessLevel: row.is_member || visibility.accessLevel === "FULL_ACCESS" ? "FULL_ACCESS" : "READ_ONLY",
      runCount: Number(row.run_count) || 0,
      alphaCount: Number(row.alpha_count) || 0,
    }));
  }
}
