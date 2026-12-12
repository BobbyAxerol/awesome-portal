-- Additive cross-workspace research visibility grants (owner + delegated manager controlled).
-- Allows authorized accounts (pre-seeded for owner anchor, bobby, and stan) to view and/or run
-- across all or selected research workspaces without altering personal workspace ownership or P22 ledger triggers.
-- Up Migration

CREATE TABLE IF NOT EXISTS public.research_visibility_grants (
  grant_id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES public.portal_users(user_id) ON DELETE CASCADE,
  scope text NOT NULL CHECK (scope IN ('ALL_WORKSPACES', 'SPECIFIC_WORKSPACES')),
  access_level text NOT NULL CHECK (access_level IN ('READ_ONLY', 'FULL_ACCESS')),
  workspace_ids text[] NOT NULL DEFAULT ARRAY[]::text[],
  state text NOT NULL DEFAULT 'ACTIVE' CHECK (state IN ('ACTIVE', 'REVOKED')),
  note text,
  granted_by_user_id text REFERENCES public.portal_users(user_id),
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_by_user_id text REFERENCES public.portal_users(user_id),
  revoked_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (scope = 'ALL_WORKSPACES' AND cardinality(workspace_ids) = 0)
    OR (scope = 'SPECIFIC_WORKSPACES' AND cardinality(workspace_ids) > 0)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS research_visibility_grants_active_user_idx
  ON public.research_visibility_grants(user_id)
  WHERE state = 'ACTIVE';

CREATE INDEX IF NOT EXISTS research_visibility_grants_state_idx
  ON public.research_visibility_grants(state, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.research_visibility_grant_events (
  event_id text PRIMARY KEY,
  grant_id text NOT NULL,
  user_id text NOT NULL REFERENCES public.portal_users(user_id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('GRANTED', 'UPDATED', 'REVOKED')),
  scope text,
  access_level text,
  workspace_ids text[],
  actor_user_id text REFERENCES public.portal_users(user_id),
  idempotency_key text UNIQUE,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS research_visibility_grant_events_user_idx
  ON public.research_visibility_grant_events(user_id, created_at DESC);

GRANT SELECT ON TABLE public.research_visibility_grants TO portal_research_runtime;

-- Extend RLS tenant policies on research.* companion & audit tables so cross-workspace visibility grants
-- work through `portal_research_runtime` when `research.actor_user_id` holds an ACTIVE grant.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY[
    'child_audit_companion_batches_v1',
    'child_audit_companion_rows_v1',
    'child_audit_companion_seals_v1',
    'fixed_replay_companion_batches_v1',
    'fixed_replay_companion_rows_v1',
    'fixed_replay_companion_seals_v1',
    'pinned_audit_targets_v1',
    'pinned_audit_receipts_v1',
    'window_execution_batches_v1',
    'window_execution_rows_v1',
    'window_execution_seals_v1'
  ] LOOP
    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'research' AND tablename = t AND policyname = t || '_tenant') THEN
      EXECUTE format(
        'ALTER POLICY %I ON research.%I USING (workspace_id = current_setting(''research.workspace_id'', true) AND (EXISTS (SELECT 1 FROM public.workspace_members m WHERE m.workspace_id = %I.workspace_id AND m.user_id = current_setting(''research.actor_user_id'', true)) OR EXISTS (SELECT 1 FROM public.research_visibility_grants g WHERE g.user_id = current_setting(''research.actor_user_id'', true) AND g.state = ''ACTIVE'' AND (g.scope = ''ALL_WORKSPACES'' OR %I.workspace_id = ANY(g.workspace_ids))))) WITH CHECK (workspace_id = current_setting(''research.workspace_id'', true) AND (EXISTS (SELECT 1 FROM public.workspace_members m WHERE m.workspace_id = %I.workspace_id AND m.user_id = current_setting(''research.actor_user_id'', true)) OR EXISTS (SELECT 1 FROM public.research_visibility_grants g WHERE g.user_id = current_setting(''research.actor_user_id'', true) AND g.state = ''ACTIVE'' AND g.access_level = ''FULL_ACCESS'' AND (g.scope = ''ALL_WORKSPACES'' OR %I.workspace_id = ANY(g.workspace_ids)))))',
        t || '_tenant', t, t, t, t, t
      );
    END IF;
  END LOOP;
END $$;

-- Seed ACTIVE ALL_WORKSPACES + FULL_ACCESS grants idempotently for owner anchor, bobby, and stan (including INVITED pre-provisioned stan).
WITH targets AS (
  SELECT DISTINCT u.user_id, lower(u.username) AS uname
  FROM public.portal_users u
  WHERE u.archived_at IS NULL
    AND (
      lower(u.username) IN ('bobby', 'stan')
      OR EXISTS (
        SELECT 1 FROM public.portal_owner_anchor a
        WHERE a.anchor_id = 'PORTAL_OWNER' AND a.user_id = u.user_id
      )
    )
),
owner_actor AS (
  SELECT user_id FROM public.portal_owner_anchor WHERE anchor_id = 'PORTAL_OWNER' LIMIT 1
),
inserted AS (
  INSERT INTO public.research_visibility_grants (
    grant_id, user_id, scope, access_level, workspace_ids, state, note, granted_by_user_id
  )
  SELECT
    'rvg_seed_' || t.uname || '_' || substr(md5(t.user_id), 1, 12),
    t.user_id,
    'ALL_WORKSPACES',
    'FULL_ACCESS',
    ARRAY[]::text[],
    'ACTIVE',
    'Pre-seeded full cross-workspace research visibility (owner / authorized full-access principal)',
    COALESCE((SELECT user_id FROM owner_actor), t.user_id)
  FROM targets t
  ON CONFLICT (user_id) WHERE state = 'ACTIVE' DO NOTHING
  RETURNING grant_id, user_id, scope, access_level, workspace_ids, granted_by_user_id, note
)
INSERT INTO public.research_visibility_grant_events (
  event_id, grant_id, user_id, action, scope, access_level, workspace_ids, actor_user_id, idempotency_key, note
)
SELECT
  'rvge_seed_' || substr(md5(i.grant_id), 1, 16),
  i.grant_id,
  i.user_id,
  'GRANTED',
  i.scope,
  i.access_level,
  i.workspace_ids,
  i.granted_by_user_id,
  'seed:research-visibility:' || i.user_id,
  i.note
FROM inserted i
ON CONFLICT (idempotency_key) DO NOTHING;

-- Down Migration
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY[
    'child_audit_companion_batches_v1',
    'child_audit_companion_rows_v1',
    'child_audit_companion_seals_v1',
    'fixed_replay_companion_batches_v1',
    'fixed_replay_companion_rows_v1',
    'fixed_replay_companion_seals_v1',
    'pinned_audit_targets_v1',
    'pinned_audit_receipts_v1',
    'window_execution_batches_v1',
    'window_execution_rows_v1',
    'window_execution_seals_v1'
  ] LOOP
    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'research' AND tablename = t AND policyname = t || '_tenant') THEN
      EXECUTE format(
        'ALTER POLICY %I ON research.%I USING (workspace_id = current_setting(''research.workspace_id'', true) AND EXISTS (SELECT 1 FROM public.workspace_members m WHERE m.workspace_id = %I.workspace_id AND m.user_id = current_setting(''research.actor_user_id'', true))) WITH CHECK (workspace_id = current_setting(''research.workspace_id'', true) AND EXISTS (SELECT 1 FROM public.workspace_members m WHERE m.workspace_id = %I.workspace_id AND m.user_id = current_setting(''research.actor_user_id'', true)))',
        t || '_tenant', t, t, t
      );
    END IF;
  END LOOP;
END $$;

REVOKE SELECT ON TABLE public.research_visibility_grants FROM portal_research_runtime;
DROP TABLE IF EXISTS public.research_visibility_grant_events;
DROP TABLE IF EXISTS public.research_visibility_grants;
