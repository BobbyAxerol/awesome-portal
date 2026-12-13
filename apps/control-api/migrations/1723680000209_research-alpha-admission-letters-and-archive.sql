-- Migration 209: Alpha Admission Letters, Bobby/Stan Review Authority & Archive/Retire Lifecycle
-- Up Migration

DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'research.alpha_versions'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%lifecycle_state%'
  LOOP
    EXECUTE format('ALTER TABLE research.alpha_versions DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE research.alpha_versions
  ADD CONSTRAINT alpha_versions_lifecycle_state_check
  CHECK (lifecycle_state IN ('DRAFT', 'ACTIVE', 'SUPERSEDED', 'ABANDONED', 'ARCHIVED', 'RETIRED'));

CREATE TABLE IF NOT EXISTS research.alpha_admission_letters (
  letter_id text PRIMARY KEY,
  workspace_id text NOT NULL,
  alpha_id text NOT NULL,
  version_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'WITHDRAWN')),
  requested_by_user_id text NOT NULL REFERENCES public.portal_users(user_id),
  requested_by_username text NOT NULL CHECK (length(trim(requested_by_username)) BETWEEN 1 AND 128),
  request_summary text NOT NULL CHECK (length(trim(request_summary)) BETWEEN 4 AND 2000),
  technical_checklist_json jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(technical_checklist_json) = 'object' AND octet_length(technical_checklist_json::text) <= 32768),
  decided_by_user_id text REFERENCES public.portal_users(user_id),
  decided_by_username text,
  decision_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, alpha_id, version_id)
    REFERENCES research.alpha_versions(workspace_id, alpha_id, alpha_version_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS research_alpha_admission_letters_pending_version_idx
  ON research.alpha_admission_letters (workspace_id, version_id)
  WHERE status = 'PENDING';

CREATE INDEX IF NOT EXISTS research_alpha_admission_letters_status_idx
  ON research.alpha_admission_letters (status, created_at DESC);

CREATE INDEX IF NOT EXISTS research_alpha_admission_letters_version_idx
  ON research.alpha_admission_letters (workspace_id, version_id, created_at DESC);

CREATE TABLE IF NOT EXISTS research.alpha_lifecycle_audit_events (
  event_id text PRIMARY KEY,
  workspace_id text NOT NULL,
  alpha_id text NOT NULL,
  version_id text NOT NULL,
  action text NOT NULL CHECK (action IN (
    'REQUEST_ADMISSION',
    'ACCEPT_ADMISSION',
    'REJECT_ADMISSION',
    'WITHDRAW_ADMISSION',
    'ARCHIVE_VERSION',
    'RETIRE_VERSION'
  )),
  actor_user_id text NOT NULL REFERENCES public.portal_users(user_id),
  actor_username text NOT NULL CHECK (length(trim(actor_username)) BETWEEN 1 AND 128),
  note text,
  letter_id text REFERENCES research.alpha_admission_letters(letter_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, alpha_id, version_id)
    REFERENCES research.alpha_versions(workspace_id, alpha_id, alpha_version_id)
);

CREATE INDEX IF NOT EXISTS research_alpha_lifecycle_audit_events_version_idx
  ON research.alpha_lifecycle_audit_events (workspace_id, version_id, created_at DESC);

DROP TRIGGER IF EXISTS research_alpha_lifecycle_audit_immutable_guard
  ON research.alpha_lifecycle_audit_events;

CREATE TRIGGER research_alpha_lifecycle_audit_immutable_guard
  BEFORE UPDATE OR DELETE ON research.alpha_lifecycle_audit_events
  FOR EACH ROW EXECUTE FUNCTION research.prevent_immutable_log_mutation();

ALTER TABLE research.alpha_admission_letters ENABLE ROW LEVEL SECURITY;
ALTER TABLE research.alpha_lifecycle_audit_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS alpha_admission_letters_tenant ON research.alpha_admission_letters;
CREATE POLICY alpha_admission_letters_tenant ON research.alpha_admission_letters
  USING (
    workspace_id = current_setting('research.workspace_id', true)
    OR EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id = alpha_admission_letters.workspace_id
         AND m.user_id = current_setting('research.actor_user_id', true)
    )
    OR EXISTS (
      SELECT 1 FROM public.research_visibility_grants g
       WHERE g.user_id = current_setting('research.actor_user_id', true)
         AND g.state = 'ACTIVE'
         AND (g.scope = 'ALL_WORKSPACES' OR alpha_admission_letters.workspace_id = ANY(g.workspace_ids))
    )
  )
  WITH CHECK (
    workspace_id = current_setting('research.workspace_id', true)
    OR EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id = alpha_admission_letters.workspace_id
         AND m.user_id = current_setting('research.actor_user_id', true)
    )
    OR EXISTS (
      SELECT 1 FROM public.research_visibility_grants g
       WHERE g.user_id = current_setting('research.actor_user_id', true)
         AND g.state = 'ACTIVE'
         AND g.access_level = 'FULL_ACCESS'
         AND (g.scope = 'ALL_WORKSPACES' OR alpha_admission_letters.workspace_id = ANY(g.workspace_ids))
    )
  );

DROP POLICY IF EXISTS alpha_lifecycle_audit_events_tenant ON research.alpha_lifecycle_audit_events;
CREATE POLICY alpha_lifecycle_audit_events_tenant ON research.alpha_lifecycle_audit_events
  USING (
    workspace_id = current_setting('research.workspace_id', true)
    OR EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id = alpha_lifecycle_audit_events.workspace_id
         AND m.user_id = current_setting('research.actor_user_id', true)
    )
    OR EXISTS (
      SELECT 1 FROM public.research_visibility_grants g
       WHERE g.user_id = current_setting('research.actor_user_id', true)
         AND g.state = 'ACTIVE'
         AND (g.scope = 'ALL_WORKSPACES' OR alpha_lifecycle_audit_events.workspace_id = ANY(g.workspace_ids))
    )
  )
  WITH CHECK (
    workspace_id = current_setting('research.workspace_id', true)
    OR EXISTS (
      SELECT 1 FROM public.workspace_members m
       WHERE m.workspace_id = alpha_lifecycle_audit_events.workspace_id
         AND m.user_id = current_setting('research.actor_user_id', true)
    )
    OR EXISTS (
      SELECT 1 FROM public.research_visibility_grants g
       WHERE g.user_id = current_setting('research.actor_user_id', true)
         AND g.state = 'ACTIVE'
         AND g.access_level = 'FULL_ACCESS'
         AND (g.scope = 'ALL_WORKSPACES' OR alpha_lifecycle_audit_events.workspace_id = ANY(g.workspace_ids))
    )
  );

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'portal_research_runtime') THEN
    REVOKE ALL ON research.alpha_admission_letters FROM PUBLIC;
    REVOKE ALL ON research.alpha_lifecycle_audit_events FROM PUBLIC;
    GRANT SELECT, INSERT, UPDATE ON research.alpha_admission_letters TO portal_research_runtime;
    GRANT SELECT, INSERT ON research.alpha_lifecycle_audit_events TO portal_research_runtime;
  END IF;
END $$;

-- Down Migration
DROP TRIGGER IF EXISTS research_alpha_lifecycle_audit_immutable_guard
  ON research.alpha_lifecycle_audit_events;
DROP POLICY IF EXISTS alpha_lifecycle_audit_events_tenant ON research.alpha_lifecycle_audit_events;
DROP POLICY IF EXISTS alpha_admission_letters_tenant ON research.alpha_admission_letters;
DROP TABLE IF EXISTS research.alpha_lifecycle_audit_events;
DROP TABLE IF EXISTS research.alpha_admission_letters;
DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'research.alpha_versions'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%lifecycle_state%'
  LOOP
    EXECUTE format('ALTER TABLE research.alpha_versions DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE research.alpha_versions
  ADD CONSTRAINT alpha_versions_lifecycle_state_check
  CHECK (lifecycle_state IN ('DRAFT', 'ACTIVE', 'SUPERSEDED', 'ABANDONED'));
