import type { Pool } from "pg";
import type { PortalUser } from "../domain";

/**
 * Alpha governance authority (Bobby & Stan).
 *
 * Returns true ONLY for an ACTIVE user who either:
 *   1. Holds the singular `PORTAL_OWNER` anchor (`bobby`), OR
 *   2. Holds an `ACTIVE` cross-workspace research grant with
 *      `scope = 'ALL_WORKSPACES'` and `access_level = 'FULL_ACCESS'` (`stan`).
 *
 * Ordinary workspace ADMINs (e.g. research-admin service accounts) and standard
 * USERs receive `false` and must submit Alpha Admission Letters rather than
 * self-accepting or retiring alphas across workspaces.
 */
export async function isAlphaGovernanceReviewer(
  pool: Pick<Pool, "query">,
  user: Pick<PortalUser, "userId" | "status">,
): Promise<boolean> {
  if (user.status !== "ACTIVE" || !user.userId) {
    return false;
  }
  const result = await pool.query<{ ok: boolean }>(
    `SELECT (
       EXISTS (
         SELECT 1
           FROM public.portal_owner_anchor a
           JOIN public.portal_users u ON u.user_id = a.user_id
          WHERE a.anchor_id = 'PORTAL_OWNER'
            AND a.user_id = $1
            AND u.status = 'ACTIVE'
            AND u.archived_at IS NULL
       )
       OR EXISTS (
         SELECT 1
           FROM public.research_visibility_grants g
           JOIN public.portal_users u ON u.user_id = g.user_id
          WHERE g.user_id = $1
            AND g.state = 'ACTIVE'
            AND g.scope = 'ALL_WORKSPACES'
            AND g.access_level = 'FULL_ACCESS'
            AND u.status = 'ACTIVE'
            AND u.archived_at IS NULL
       )
     ) AS ok`,
    [user.userId],
  );
  return result.rows[0]?.ok === true;
}
