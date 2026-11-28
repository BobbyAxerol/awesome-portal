-- AI Native Loop S11-F1 · session research brief revisions (01 `Edit brief`;
-- addendum A: §3.1; spec 01 §2 "Save brief", 01-A08; S11_COMMON DX-300,
-- DX-301; status PROPOSED).
--
-- Additive to migrations 145–166 (numbered 167 by the lead so a database
-- already at 166 accepts it; 165 stays unused).  Nothing earlier is dropped,
-- renamed or re-added; no existing table is touched.
--
-- `session_briefs`: the brief revisions of a session.  No row = no brief
-- (every field reads `not set`).  A save appends a gapless revision that
-- replaces the four fields (`question`, `data`, `keep_unchanged`, `scope`;
-- NULL = not set); the unique key (session_id, seq) is the CAS of two
-- concurrent saves.  The author owns the session.  A revision is never
-- updated or deleted and never edits a turn.  Written only behind
-- FEATURE_AI_NATIVE_CONTEXT_V1.
--
-- Constraint names (DX-192): inline column CHECKs keep the PostgreSQL names
-- `<table>_<column>_check`; the table CHECK and the unique key are named by
-- their purpose.  No credential, Portal user object, provider payload, metric
-- value or model text is stored.  No foreign key into research.*.
-- `*_utc_ms` columns are bigint epoch milliseconds.  Runtime access goes
-- through the existing NOLOGIN `portal_research_runtime` role: SELECT and
-- INSERT only.

CREATE TABLE ai_native.session_briefs (
  brief_revision_id text PRIMARY KEY CHECK (brief_revision_id ~ '^sbr_[a-z2-7]{20}$'),
  workspace_id      text NOT NULL REFERENCES public.workspaces(workspace_id),
  session_id        text NOT NULL REFERENCES ai_native.sessions(session_id),
  seq               integer NOT NULL CHECK (seq >= 1),
  question          text CHECK (question IS NULL OR char_length(question) BETWEEN 1 AND 2000),
  data              text CHECK (data IS NULL OR char_length(data) BETWEEN 1 AND 500),
  keep_unchanged    text CHECK (keep_unchanged IS NULL OR char_length(keep_unchanged) BETWEEN 1 AND 2000),
  scope             text CHECK (scope IS NULL OR char_length(scope) BETWEEN 1 AND 2000),
  author_user_id    text NOT NULL CHECK (char_length(author_user_id) BETWEEN 1 AND 256),
  created_at_utc_ms bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  -- A set field is never blank (the API trims nothing and refuses whitespace-only text).
  CONSTRAINT session_briefs_fields_not_blank_check CHECK (
    COALESCE(question ~ '\S', true) AND COALESCE(data ~ '\S', true) AND COALESCE(keep_unchanged ~ '\S', true) AND COALESCE(scope ~ '\S', true)
  ),
  -- The unique key separates two concurrent saves of one session (the CAS).
  CONSTRAINT session_briefs_seq_unique UNIQUE (session_id, seq)
);

-- ---------------------------------------------------------------------- guards
-- Target guard (DX-162: every NEW.<column> sits inside its own table-name IF branch).
CREATE FUNCTION ai_native.session_brief_target_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'session_briefs' THEN
    -- The session belongs to this workspace and to the author.
    IF NOT EXISTS (
      SELECT 1 FROM ai_native.sessions s
       WHERE s.session_id = NEW.session_id AND s.workspace_id = NEW.workspace_id AND s.owner_user_id = NEW.author_user_id
    ) THEN
      RAISE EXCEPTION 'ai_native.session_briefs name a session of the same workspace owned by the author' USING ERRCODE = '23514';
    END IF;
    IF NEW.seq <> COALESCE((SELECT max(b.seq) FROM ai_native.session_briefs b WHERE b.session_id = NEW.session_id), 0) + 1 THEN
      RAISE EXCEPTION 'ai_native.session_briefs revisions are gapless per session' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ai_native_session_briefs_target_guard BEFORE INSERT ON ai_native.session_briefs
FOR EACH ROW EXECUTE FUNCTION ai_native.session_brief_target_guard();

-- Append-only guard (same function as migration 145) (55000).
CREATE TRIGGER ai_native_session_briefs_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.session_briefs
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.session_brief_target_guard() FROM PUBLIC;

REVOKE ALL ON ai_native.session_briefs FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.session_briefs TO portal_research_runtime;

COMMENT ON TABLE ai_native.session_briefs IS
  'Session research brief revisions (S11-F1): gapless per session (the CAS), the four brief fields, append-only; never edits a turn.';

-- Down migration deliberately retains the append-only brief revisions.
SELECT 1;
