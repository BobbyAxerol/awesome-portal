import type { ResearchWorkspaceResolveOptions, WorkspacesRepository } from "../repos/workspaces";

/**
 * Shared Research tenant-access SQL used inside `portal_research_runtime` transactions.
 *
 * Keeps `FROM workspace_members` literally present in the query string so existing
 * unit-test SQL matchers remain compatible while admitting active cross-workspace
 * visibility grants stored in `public.research_visibility_grants`.
 */
export const RESEARCH_WORKSPACE_ACCESS_SQL = `SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2
UNION ALL
SELECT 1 FROM public.research_visibility_grants
WHERE user_id = $2 AND state = 'ACTIVE'
  AND (scope = 'ALL_WORKSPACES' OR $1 = ANY(workspace_ids))
LIMIT 1`;

/** Write-capable tenant check requiring workspace membership or a FULL_ACCESS visibility grant. */
export const RESEARCH_WORKSPACE_WRITE_ACCESS_SQL = `SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2
UNION ALL
SELECT 1 FROM public.research_visibility_grants
WHERE user_id = $2 AND state = 'ACTIVE' AND access_level = 'FULL_ACCESS'
  AND (scope = 'ALL_WORKSPACES' OR $1 = ANY(workspace_ids))
LIMIT 1`;

/**
 * Resolves a Research workspace ID with automatic cross-workspace `runId`/`alphaId`
 * fallback and visibility grant enforcement. Falls back cleanly to `isMember` when
 * a controller unit test injects a minimal `{ isMember }` mock.
 */
export async function resolveResearchWorkspaceAccess(
  workspaces: Pick<WorkspacesRepository, "isMember"> & Partial<Pick<WorkspacesRepository, "resolveResearchWorkspace" | "canAccessResearchWorkspace">>,
  requestedWorkspaceId: string | undefined,
  fallbackWorkspaceId: string,
  userId: string,
  opts?: ResearchWorkspaceResolveOptions,
): Promise<string | null> {
  if (typeof workspaces.resolveResearchWorkspace === "function") {
    return workspaces.resolveResearchWorkspace(requestedWorkspaceId, fallbackWorkspaceId, userId, opts);
  }
  const workspaceId = requestedWorkspaceId ?? fallbackWorkspaceId;
  return (await workspaces.isMember(workspaceId, userId)) ? workspaceId : null;
}

/** Re-validates an already-resolved workspace ID (used by SSE lease monitors). */
export async function canAccessResolvedResearchWorkspace(
  workspaces: Pick<WorkspacesRepository, "isMember"> & Partial<Pick<WorkspacesRepository, "canAccessResearchWorkspace">>,
  workspaceId: string,
  userId: string,
  mode: "READ" | "WRITE" = "READ",
): Promise<boolean> {
  if (typeof workspaces.canAccessResearchWorkspace === "function") {
    return workspaces.canAccessResearchWorkspace(workspaceId, userId, mode);
  }
  return workspaces.isMember(workspaceId, userId);
}
