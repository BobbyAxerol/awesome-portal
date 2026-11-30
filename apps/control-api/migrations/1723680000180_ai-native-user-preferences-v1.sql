-- AI Native Loop S12-P2B · server-side user preferences (A2 §13.7
-- "Personalized UX không biến thành quyền mới"; DX-P2B-05; status PROPOSED).
--
-- Additive to migrations 145–170 (numbered 180 inside the P2B range 180–189).
-- Nothing earlier is dropped, renamed or re-added; no existing table is
-- touched; only the ai_native schema is written.
--
-- `user_preference_revisions`: the preference revisions of one user (layout,
-- chart view, a default model profile, budget defaults, display).  The key is
-- the user, never a workspace or a session: user B can never read user A's
-- rows.  A save appends a gapless revision that replaces the values (jsonb,
-- validated by the API); the unique key (user_id, seq) is the CAS of two
-- concurrent saves and (user_id, idempotency_key) the replay key.
-- `workspace_id` records where the save came from (audit only).  A revision
-- is never updated or deleted and never carries a grant, a role or a limit.
--
-- Constraint names (DX-192): inline column CHECKs keep the PostgreSQL names
-- `<table>_<column>_check`; the table CHECKs and unique keys are named by
-- their purpose.  No credential, Portal user object, provider payload or
-- model text is stored.  `*_utc_ms` columns are bigint epoch milliseconds.
-- Runtime access goes through the existing NOLOGIN `portal_research_runtime`
-- role: SELECT and INSERT only.

CREATE TABLE ai_native.user_preference_revisions (
  revision_id       text PRIMARY KEY CHECK (revision_id ~ '^upr_[a-z2-7]{20}$'),
  user_id           text NOT NULL CHECK (char_length(user_id) BETWEEN 1 AND 256),
  workspace_id      text NOT NULL REFERENCES public.workspaces(workspace_id),
  seq               integer NOT NULL CHECK (seq >= 1),
  preference_values jsonb NOT NULL,
  idempotency_key   text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 8 AND 128),
  request_digest    text NOT NULL CHECK (request_digest ~ '^sha256:[0-9a-f]{64}$'),
  created_at_utc_ms bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  -- The five groups of the API shape, an object of bounded size; never a grant key.
  CONSTRAINT user_preference_revisions_values_shape_check CHECK (
    jsonb_typeof(preference_values) = 'object'
    AND octet_length(preference_values::text) <= 4096
    AND preference_values ?& ARRAY['layout', 'chart_view', 'model_profile_ref', 'budget_defaults', 'display']
    AND NOT (preference_values ?| ARRAY['grants', 'role', 'roles', 'permissions'])
  ),
  CONSTRAINT user_preference_revisions_seq_unique UNIQUE (user_id, seq),
  CONSTRAINT user_preference_revisions_key_unique UNIQUE (user_id, idempotency_key)
);

-- ---------------------------------------------------------------------- guards
-- Target guard (DX-162: every NEW.<column> sits inside its own table-name IF branch): gapless revisions per user.
CREATE FUNCTION ai_native.user_preference_target_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'user_preference_revisions' THEN
    IF NEW.seq <> COALESCE((SELECT max(p.seq) FROM ai_native.user_preference_revisions p WHERE p.user_id = NEW.user_id), 0) + 1 THEN
      RAISE EXCEPTION 'ai_native.user_preference_revisions are gapless per user' USING ERRCODE = '23505';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ai_native_user_preference_revisions_target_guard BEFORE INSERT ON ai_native.user_preference_revisions
FOR EACH ROW EXECUTE FUNCTION ai_native.user_preference_target_guard();

-- Append-only guard (same function as migration 145) (55000).
CREATE TRIGGER ai_native_user_preference_revisions_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.user_preference_revisions
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.user_preference_target_guard() FROM PUBLIC;

REVOKE ALL ON ai_native.user_preference_revisions FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.user_preference_revisions TO portal_research_runtime;

COMMENT ON TABLE ai_native.user_preference_revisions IS
  'User preference revisions (S12-P2B, A2 §13.7): keyed by user, gapless per user (the CAS), append-only; display and defaults only, never a grant.';

-- Down migration deliberately retains the append-only preference revisions.
SELECT 1;
