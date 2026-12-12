import { Inject, Injectable } from "@nestjs/common";
import type { Pool } from "pg";
import { newUlid } from "../id";
import { WorkspacesRepository } from "../repos/workspaces";
import { CONTROL_API_POOL } from "../tokens";

export class ResearchVisibilityError extends Error {
  constructor(
    readonly reasonCode: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface UpsertResearchVisibilityInput {
  actorUserId: string;
  username: string;
  scope: "ALL_WORKSPACES" | "SPECIFIC_WORKSPACES";
  accessLevel: "READ_ONLY" | "FULL_ACCESS";
  workspaceIds?: readonly string[];
  note?: string | null;
  idempotencyKey: string;
}

export interface RevokeResearchVisibilityInput {
  actorUserId: string;
  username: string;
  idempotencyKey: string;
}

@Injectable()
export class ResearchVisibilityService {
  constructor(
    @Inject(CONTROL_API_POOL) private readonly pool: Pool,
    @Inject(WorkspacesRepository) private readonly workspaces: WorkspacesRepository,
  ) {}

  async self(userId: string, username: string) {
    const [visibility, accessibleWorkspaces] = await Promise.all([
      this.workspaces.getResearchVisibility(userId),
      this.workspaces.listAccessibleResearchWorkspaces(userId),
    ]);
    return {
      schema_version: "portal.research-visibility-self.v1" as const,
      record_authority: "PORTAL_CONTROL" as const,
      user_id: userId,
      username,
      is_owner_anchor: visibility.isOwnerAnchor,
      scope: visibility.scope,
      access_level: visibility.accessLevel,
      can_view_all_workspaces: visibility.canViewAllWorkspaces,
      workspace_ids: visibility.workspaceIds,
      grant: visibility.grant
        ? {
            grant_id: visibility.grant.grantId,
            scope: visibility.grant.scope,
            access_level: visibility.grant.accessLevel,
            workspace_ids: visibility.grant.workspaceIds,
            state: visibility.grant.state,
            note: visibility.grant.note,
            granted_at: visibility.grant.grantedAt.toISOString(),
            updated_at: visibility.grant.updatedAt.toISOString(),
          }
        : null,
      accessible_workspaces: accessibleWorkspaces.map((ws) => ({
        workspace_id: ws.workspaceId,
        name: ws.name,
        owner_user_id: ws.ownerUserId,
        owner_username: ws.ownerUsername,
        access_source: ws.accessSource,
        access_level: ws.accessLevel,
        run_count: ws.runCount,
        alpha_count: ws.alphaCount,
      })),
    };
  }

  async listAdminView() {
    const [grantsRes, usersRes, workspacesRes, activityRes] = await Promise.all([
      this.pool.query<{
        grant_id: string;
        user_id: string;
        username: string;
        display_name: string | null;
        role: string;
        user_status: string;
        is_owner_anchor: boolean;
        scope: "ALL_WORKSPACES" | "SPECIFIC_WORKSPACES";
        access_level: "READ_ONLY" | "FULL_ACCESS";
        workspace_ids: string[] | null;
        state: "ACTIVE" | "REVOKED";
        note: string | null;
        granted_by_user_id: string | null;
        granted_by_username: string | null;
        granted_at: Date;
        updated_at: Date;
      }>(
        `SELECT
           g.grant_id,
           g.user_id,
           u.username,
           u.display_name,
           u.role,
           u.status AS user_status,
           EXISTS (SELECT 1 FROM public.portal_owner_anchor a WHERE a.anchor_id = 'PORTAL_OWNER' AND a.user_id = g.user_id) AS is_owner_anchor,
           g.scope,
           g.access_level,
           g.workspace_ids,
           g.state,
           g.note,
           g.granted_by_user_id,
           actor.username AS granted_by_username,
           g.granted_at,
           g.updated_at
         FROM public.research_visibility_grants g
         JOIN public.portal_users u ON u.user_id = g.user_id
         LEFT JOIN public.portal_users actor ON actor.user_id = g.granted_by_user_id
         WHERE g.state = 'ACTIVE' AND u.archived_at IS NULL
         ORDER BY is_owner_anchor DESC, g.updated_at DESC, u.username ASC`,
      ),
      this.pool.query<{
        user_id: string;
        username: string;
        display_name: string | null;
        role: string;
        status: string;
        is_owner_anchor: boolean;
      }>(
        `SELECT
           u.user_id,
           u.username,
           u.display_name,
           u.role,
           u.status,
           EXISTS (SELECT 1 FROM public.portal_owner_anchor a WHERE a.anchor_id = 'PORTAL_OWNER' AND a.user_id = u.user_id) AS is_owner_anchor
         FROM public.portal_users u
         WHERE u.archived_at IS NULL
         ORDER BY is_owner_anchor DESC, CASE WHEN u.status = 'ACTIVE' THEN 0 ELSE 1 END, u.username ASC`,
      ),
      this.pool.query<{
        workspace_id: string;
        name: string;
        owner_user_id: string;
        owner_username: string | null;
        run_count: string;
        alpha_count: string;
      }>(
        `SELECT
           w.workspace_id,
           w.name,
           w.owner_user_id,
           u.username AS owner_username,
           (SELECT count(*)::text FROM research.runs r WHERE r.workspace_id = w.workspace_id) AS run_count,
           (SELECT count(*)::text FROM research.alphas a WHERE a.workspace_id = w.workspace_id) AS alpha_count
         FROM public.workspaces w
         LEFT JOIN public.portal_users u ON u.user_id = w.owner_user_id
         ORDER BY (SELECT count(*) FROM research.runs r WHERE r.workspace_id = w.workspace_id) DESC, w.created_at ASC`,
      ),
      this.pool.query<{
        event_id: string;
        grant_id: string;
        user_id: string;
        username: string | null;
        action: "GRANTED" | "UPDATED" | "REVOKED";
        scope: string | null;
        access_level: string | null;
        workspace_ids: string[] | null;
        actor_user_id: string | null;
        actor_username: string | null;
        note: string | null;
        created_at: Date;
      }>(
        `SELECT
           e.event_id,
           e.grant_id,
           e.user_id,
           u.username,
           e.action,
           e.scope,
           e.access_level,
           e.workspace_ids,
           e.actor_user_id,
           actor.username AS actor_username,
           e.note,
           e.created_at
         FROM public.research_visibility_grant_events e
         LEFT JOIN public.portal_users u ON u.user_id = e.user_id
         LEFT JOIN public.portal_users actor ON actor.user_id = e.actor_user_id
         ORDER BY e.created_at DESC
         LIMIT 40`,
      ),
    ]);

    return {
      schema_version: "portal.research-visibility-grants.v1" as const,
      record_authority: "PORTAL_CONTROL" as const,
      grants: grantsRes.rows.map((row) => ({
        grant_id: row.grant_id,
        user_id: row.user_id,
        username: row.username,
        display_name: row.display_name,
        role: row.role,
        user_status: row.user_status,
        is_owner_anchor: row.is_owner_anchor,
        scope: row.scope,
        access_level: row.access_level,
        workspace_ids: Array.isArray(row.workspace_ids) ? row.workspace_ids : [],
        state: row.state,
        note: row.note,
        granted_by_user_id: row.granted_by_user_id,
        granted_by_username: row.granted_by_username,
        granted_at: row.granted_at.toISOString(),
        updated_at: row.updated_at.toISOString(),
      })),
      users: usersRes.rows.map((row) => ({
        user_id: row.user_id,
        username: row.username,
        display_name: row.display_name,
        role: row.role,
        status: row.status,
        is_owner_anchor: row.is_owner_anchor,
      })),
      workspaces: workspacesRes.rows.map((row) => ({
        workspace_id: row.workspace_id,
        name: row.name,
        owner_user_id: row.owner_user_id,
        owner_username: row.owner_username,
        run_count: Number(row.run_count) || 0,
        alpha_count: Number(row.alpha_count) || 0,
      })),
      activity: activityRes.rows.map((row) => ({
        event_id: row.event_id,
        grant_id: row.grant_id,
        user_id: row.user_id,
        username: row.username,
        action: row.action,
        scope: row.scope,
        access_level: row.access_level,
        workspace_ids: Array.isArray(row.workspace_ids) ? row.workspace_ids : [],
        actor_user_id: row.actor_user_id,
        actor_username: row.actor_username,
        note: row.note,
        created_at: row.created_at.toISOString(),
      })),
    };
  }

  async upsertGrant(input: UpsertResearchVisibilityInput) {
    const cleanNote = input.note ? input.note.trim().slice(0, 240) : null;
    const normalizedIds =
      input.scope === "ALL_WORKSPACES"
        ? []
        : [...new Set((input.workspaceIds ?? []).map((id) => id.trim()).filter(Boolean))].sort();

    if (input.scope === "SPECIFIC_WORKSPACES" && normalizedIds.length === 0) {
      throw new ResearchVisibilityError(
        "WORKSPACES_REQUIRED",
        "Choose at least one workspace when scope is SPECIFIC_WORKSPACES.",
        422,
      );
    }

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");

      const replay = await client.query<{ grant_id: string }>(
        `SELECT grant_id FROM public.research_visibility_grant_events WHERE idempotency_key = $1 LIMIT 1`,
        [input.idempotencyKey],
      );
      if ((replay.rowCount ?? 0) > 0) {
        await client.query("COMMIT");
        return {
          schema_version: "portal.research-visibility-grant-change.v1" as const,
          record_authority: "PORTAL_CONTROL" as const,
          outcome: "NO_CHANGE" as const,
          grant_id: replay.rows[0].grant_id,
          username: input.username,
          scope: input.scope,
          access_level: input.accessLevel,
          workspace_ids: normalizedIds,
        };
      }

      const targetRes = await client.query<{
        user_id: string;
        username: string;
        archived_at: Date | null;
      }>(
        `SELECT user_id, username, archived_at
         FROM public.portal_users
         WHERE lower(username) = lower($1)
         LIMIT 1`,
        [input.username.trim()],
      );
      const target = targetRes.rows[0];
      if (!target || target.archived_at !== null) {
        throw new ResearchVisibilityError(
          "ACCOUNT_NOT_ELIGIBLE",
          "That account does not exist or has been archived.",
          404,
        );
      }

      const anchorRes = await client.query<{ user_id: string }>(
        `SELECT user_id FROM public.portal_owner_anchor WHERE anchor_id = 'PORTAL_OWNER' LIMIT 1`,
      );
      const isOwnerAnchor = anchorRes.rows[0]?.user_id === target.user_id;
      if (isOwnerAnchor && (input.scope !== "ALL_WORKSPACES" || input.accessLevel !== "FULL_ACCESS")) {
        throw new ResearchVisibilityError(
          "OWNER_ANCHOR_FULL_ACCESS_REQUIRED",
          "The Portal owner anchor always retains full cross-workspace research access.",
          422,
        );
      }

      if (normalizedIds.length > 0) {
        const wsCheck = await client.query<{ workspace_id: string }>(
          `SELECT workspace_id FROM public.workspaces WHERE workspace_id = ANY($1::text[])`,
          [normalizedIds],
        );
        if (wsCheck.rows.length !== normalizedIds.length) {
          throw new ResearchVisibilityError(
            "INVALID_WORKSPACES",
            "One or more selected workspaces do not exist.",
            422,
          );
        }
      }

      const existingRes = await client.query<{
        grant_id: string;
        scope: string;
        access_level: string;
        workspace_ids: string[] | null;
        note: string | null;
      }>(
        `SELECT grant_id, scope, access_level, workspace_ids, note
         FROM public.research_visibility_grants
         WHERE user_id = $1 AND state = 'ACTIVE'
         FOR UPDATE`,
        [target.user_id],
      );
      const existing = existingRes.rows[0];

      let grantId: string;
      let outcome: "GRANTED" | "UPDATED" | "NO_CHANGE";

      if (existing) {
        const existingIds = [...(existing.workspace_ids ?? [])].sort();
        const same =
          existing.scope === input.scope &&
          existing.access_level === input.accessLevel &&
          JSON.stringify(existingIds) === JSON.stringify(normalizedIds) &&
          (existing.note ?? null) === cleanNote;

        grantId = existing.grant_id;
        if (same) {
          outcome = "NO_CHANGE";
        } else {
          await client.query(
            `UPDATE public.research_visibility_grants
             SET scope = $2,
                 access_level = $3,
                 workspace_ids = $4::text[],
                 note = $5,
                 granted_by_user_id = $6,
                 updated_at = now()
             WHERE grant_id = $1`,
            [grantId, input.scope, input.accessLevel, normalizedIds, cleanNote, input.actorUserId],
          );
          outcome = "UPDATED";
        }
      } else {
        grantId = newUlid("rvg");
        await client.query(
          `INSERT INTO public.research_visibility_grants (
             grant_id, user_id, scope, access_level, workspace_ids, state, note, granted_by_user_id
           ) VALUES ($1, $2, $3, $4, $5::text[], 'ACTIVE', $6, $7)`,
          [grantId, target.user_id, input.scope, input.accessLevel, normalizedIds, cleanNote, input.actorUserId],
        );
        outcome = "GRANTED";
      }

      if (outcome !== "NO_CHANGE") {
        await client.query(
          `INSERT INTO public.research_visibility_grant_events (
             event_id, grant_id, user_id, action, scope, access_level, workspace_ids, actor_user_id, idempotency_key, note
           ) VALUES ($1, $2, $3, $4, $5, $6, $7::text[], $8, $9, $10)`,
          [
            newUlid("rvge"),
            grantId,
            target.user_id,
            outcome,
            input.scope,
            input.accessLevel,
            normalizedIds,
            input.actorUserId,
            input.idempotencyKey,
            cleanNote,
          ],
        );
      }

      await client.query("COMMIT");
      return {
        schema_version: "portal.research-visibility-grant-change.v1" as const,
        record_authority: "PORTAL_CONTROL" as const,
        outcome,
        grant_id: grantId,
        username: target.username,
        scope: input.scope,
        access_level: input.accessLevel,
        workspace_ids: normalizedIds,
      };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async revokeGrant(input: RevokeResearchVisibilityInput) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");

      const replay = await client.query<{ grant_id: string }>(
        `SELECT grant_id FROM public.research_visibility_grant_events WHERE idempotency_key = $1 LIMIT 1`,
        [input.idempotencyKey],
      );
      if ((replay.rowCount ?? 0) > 0) {
        await client.query("COMMIT");
        return {
          schema_version: "portal.research-visibility-grant-change.v1" as const,
          record_authority: "PORTAL_CONTROL" as const,
          outcome: "NO_CHANGE" as const,
          grant_id: replay.rows[0].grant_id,
          username: input.username,
        };
      }

      const targetRes = await client.query<{ user_id: string; username: string }>(
        `SELECT user_id, username FROM public.portal_users WHERE lower(username) = lower($1) LIMIT 1`,
        [input.username.trim()],
      );
      const target = targetRes.rows[0];
      if (!target) {
        throw new ResearchVisibilityError(
          "ACCOUNT_NOT_ELIGIBLE",
          "That account does not exist.",
          404,
        );
      }

      const anchorRes = await client.query<{ user_id: string }>(
        `SELECT user_id FROM public.portal_owner_anchor WHERE anchor_id = 'PORTAL_OWNER' LIMIT 1`,
      );
      if (anchorRes.rows[0]?.user_id === target.user_id) {
        throw new ResearchVisibilityError(
          "OWNER_ANCHOR_FULL_ACCESS_REQUIRED",
          "The Portal owner anchor cannot be stripped of cross-workspace visibility.",
          422,
        );
      }

      const revokedRes = await client.query<{
        grant_id: string;
        scope: string;
        access_level: string;
        workspace_ids: string[] | null;
      }>(
        `UPDATE public.research_visibility_grants
         SET state = 'REVOKED',
             revoked_by_user_id = $2,
             revoked_at = now(),
             updated_at = now()
         WHERE user_id = $1 AND state = 'ACTIVE'
         RETURNING grant_id, scope, access_level, workspace_ids`,
        [target.user_id, input.actorUserId],
      );
      const revoked = revokedRes.rows[0];
      if (!revoked) {
        await client.query("COMMIT");
        return {
          schema_version: "portal.research-visibility-grant-change.v1" as const,
          record_authority: "PORTAL_CONTROL" as const,
          outcome: "NO_CHANGE" as const,
          grant_id: null,
          username: target.username,
        };
      }

      await client.query(
        `INSERT INTO public.research_visibility_grant_events (
           event_id, grant_id, user_id, action, scope, access_level, workspace_ids, actor_user_id, idempotency_key
         ) VALUES ($1, $2, $3, 'REVOKED', $4, $5, $6::text[], $7, $8)`,
        [
          newUlid("rvge"),
          revoked.grant_id,
          target.user_id,
          revoked.scope,
          revoked.access_level,
          revoked.workspace_ids ?? [],
          input.actorUserId,
          input.idempotencyKey,
        ],
      );

      await client.query("COMMIT");
      return {
        schema_version: "portal.research-visibility-grant-change.v1" as const,
        record_authority: "PORTAL_CONTROL" as const,
        outcome: "REVOKED" as const,
        grant_id: revoked.grant_id,
        username: target.username,
      };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
}
