-- AI Native Loop ANX-02 · bounded per-workspace lexical index (S2 DX-71,
-- HF-V11-19, status PROPOSED).
--
-- Additive to migration 145.  The index holds identifiers a research
-- conversation may name (run ids and labels, alpha ids, names and version
-- ids, modes, strategy ids, reason codes, parameter names) copied from
-- allowlisted Research reads of the same workspace.  It holds no metric,
-- no series, no artifact byte, no provider payload and no credential, and
-- it has no foreign key into `research.*` (refs are text, like migration
-- 145).  It is never semantic: search is a case-insensitive token/prefix
-- match done by the application.
--
-- A build is immutable.  A rebuild inserts a new build row and its entries;
-- readers use the newest build of their workspace.  Both tables are
-- append-only for the runtime role (no UPDATE, no DELETE); retiring old
-- builds is an owner-role retention job, not a runtime action.
--
-- Runtime access goes through the existing NOLOGIN `portal_research_runtime`
-- role (no new role, DX-20): SELECT and INSERT only.

CREATE TABLE ai_native.lexical_index_builds (
  build_id         text PRIMARY KEY CHECK (build_id ~ '^lxb_[a-z2-7]{20}$'),
  workspace_id     text NOT NULL REFERENCES public.workspaces(workspace_id),
  source_kind      text NOT NULL CHECK (source_kind IN ('REAL', 'FIXTURE')),
  -- Content fingerprint of the source the build was made from (`lx1_<sha256>`).
  source_revision  text NOT NULL CHECK (source_revision ~ '^lx1_[0-9a-f]{64}$'),
  watermark_utc_ms bigint NOT NULL CHECK (watermark_utc_ms BETWEEN 0 AND 9007199254740991),
  built_at_utc_ms  bigint NOT NULL CHECK (built_at_utc_ms BETWEEN 0 AND 9007199254740991),
  entry_count      integer NOT NULL CHECK (entry_count BETWEEN 0 AND 5000),
  -- False when the build hit its page or entry cap; a search then never claims completeness.
  complete         boolean NOT NULL,
  built_by         text NOT NULL CHECK (char_length(built_by) BETWEEN 1 AND 256)
);
CREATE INDEX ai_native_lexical_index_builds_latest_idx
  ON ai_native.lexical_index_builds (workspace_id, built_at_utc_ms DESC, build_id DESC);

CREATE TABLE ai_native.lexical_index (
  build_id         text NOT NULL REFERENCES ai_native.lexical_index_builds(build_id),
  workspace_id     text NOT NULL REFERENCES public.workspaces(workspace_id),
  entry_key        text NOT NULL CHECK (char_length(entry_key) BETWEEN 3 AND 200),
  kind             text NOT NULL CHECK (kind IN ('RUN', 'ALPHA', 'ALPHA_VERSION', 'MODE', 'STRATEGY', 'REASON_CODE', 'PARAMETER')),
  text             text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 512),
  source_operation text NOT NULL CHECK (source_operation ~ '^research[A-Za-z0-9]{2,120}$'),
  source_revision  text NOT NULL CHECK (source_revision ~ '^lx1_[0-9a-f]{64}$'),
  ref_run_id       text CHECK (ref_run_id IS NULL OR ref_run_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'),
  ref_alpha_id     text CHECK (ref_alpha_id IS NULL OR char_length(ref_alpha_id) BETWEEN 1 AND 128),
  watermark_utc_ms bigint NOT NULL CHECK (watermark_utc_ms BETWEEN 0 AND 9007199254740991),
  built_at_utc_ms  bigint NOT NULL CHECK (built_at_utc_ms BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (build_id, entry_key)
);
-- Every read is scoped by workspace and build first.
CREATE INDEX ai_native_lexical_index_scope_idx
  ON ai_native.lexical_index (workspace_id, build_id, entry_key);

-- An entry always belongs to the workspace of its build.
CREATE FUNCTION ai_native.lexical_index_same_workspace()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM ai_native.lexical_index_builds b
     WHERE b.build_id = NEW.build_id AND b.workspace_id = NEW.workspace_id AND b.source_revision = NEW.source_revision
  ) THEN
    RAISE EXCEPTION 'ai_native.lexical_index entry does not match its build' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ai_native_lexical_index_same_workspace_guard
BEFORE INSERT ON ai_native.lexical_index
FOR EACH ROW EXECUTE FUNCTION ai_native.lexical_index_same_workspace();

-- Append-only guards, the same function as migration 145.
CREATE TRIGGER ai_native_lexical_index_builds_append_only_guard
BEFORE UPDATE OR DELETE ON ai_native.lexical_index_builds
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

CREATE TRIGGER ai_native_lexical_index_append_only_guard
BEFORE UPDATE OR DELETE ON ai_native.lexical_index
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.lexical_index_same_workspace() FROM PUBLIC;

REVOKE ALL ON ai_native.lexical_index_builds, ai_native.lexical_index FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.lexical_index_builds, ai_native.lexical_index TO portal_research_runtime;

COMMENT ON TABLE ai_native.lexical_index_builds IS
  'Append-only lexical index builds per workspace (DX-71); the newest build is the one searched. No metric or artifact authority.';
COMMENT ON TABLE ai_native.lexical_index IS
  'Append-only identifier entries of one lexical build (at most 5000), copied from allowlisted Research reads of the same workspace.';

-- Down migration deliberately retains the append-only index builds.
SELECT 1;
