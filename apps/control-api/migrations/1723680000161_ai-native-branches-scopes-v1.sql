-- AI Native Loop S11-B4 · research branches, evaluation scope revisions,
-- capsule imports and the capsule list index (BR-85, BR-112, BR-83, BR-116;
-- S11_COMMON DX-300, DX-301; status PROPOSED).
--
-- Additive to migrations 145–160.  Nothing earlier is dropped, renamed or
-- re-added; the one touch on an existing table is one new index on
-- `capsule_exports` (the scope-only list of a session's capsules).
--
-- 1. `branches` (BR-85): a child session started from a settled turn of a
--    parent session of the same workspace, created by the owner of both.
--    One row per child (UNIQUE), depth 1 under a root session and ≤ 8; the
--    parent's exposure up to `parent_through_utc_ms` is inherited by every
--    read of the child (never copied, never reset).  Written only behind
--    FEATURE_AI_NATIVE_BRANCHES.
-- 2. `evaluation_scopes` (BR-112): the evaluation scope revisions of a
--    session.  No row = CAUSAL.  A switch to RETROSPECTIVE appends a gapless
--    revision (the unique key is the CAS); a branch child of a RETROSPECTIVE
--    parent starts with an inherited RETROSPECTIVE row.  Exposure is never
--    deleted by a switch.
-- 3. `capsule_imports` (BR-83): a validated, digest-checked capsule manifest
--    re-resolved for its importer; refs only, kept as UNTRUSTED_REFERENCE_DATA
--    (never instructions).  Written only behind
--    FEATURE_AI_NATIVE_CAPSULE_IMPORT.
--
-- Constraint names (DX-192): inline column CHECKs keep the PostgreSQL names
-- `<table>_<column>_check`; every table CHECK and unique key is named by its
-- purpose.  No credential, Portal user object, provider payload, metric value
-- or model text is stored.  No foreign key into research.*.  `*_utc_ms`
-- columns are bigint epoch milliseconds.  Runtime access goes through the
-- existing NOLOGIN `portal_research_runtime` role: SELECT and INSERT only.

-- ------------------------------------------------ research branches (BR-85)
CREATE TABLE ai_native.branches (
  branch_id               text PRIMARY KEY CHECK (branch_id ~ '^brn_[a-z2-7]{20}$'),
  workspace_id            text NOT NULL REFERENCES public.workspaces(workspace_id),
  parent_session_id       text NOT NULL REFERENCES ai_native.sessions(session_id),
  parent_turn_id          text NOT NULL REFERENCES ai_native.turns(turn_id),
  parent_checkpoint_id    text REFERENCES ai_native.checkpoints(checkpoint_id),
  parent_context_revision integer NOT NULL CHECK (parent_context_revision >= 1),
  parent_through_utc_ms   bigint NOT NULL CHECK (parent_through_utc_ms BETWEEN 0 AND 9007199254740991),
  child_session_id        text NOT NULL REFERENCES ai_native.sessions(session_id),
  root_session_id         text NOT NULL REFERENCES ai_native.sessions(session_id),
  depth                   integer NOT NULL CHECK (depth BETWEEN 1 AND 8),
  created_by              text NOT NULL CHECK (char_length(created_by) BETWEEN 1 AND 256),
  reason                  text CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 2000),
  created_at_utc_ms       bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  -- A child is never its own parent and starts after the turn it branched from.
  CONSTRAINT branches_lineage_shape_check CHECK (child_session_id <> parent_session_id AND created_at_utc_ms >= parent_through_utc_ms),
  CONSTRAINT branches_child_unique UNIQUE (child_session_id)
);
CREATE INDEX ai_native_branches_parent_idx ON ai_native.branches (parent_session_id, created_at_utc_ms DESC, branch_id DESC);

-- ------------------------------------------------ evaluation scope revisions (BR-112)
CREATE TABLE ai_native.evaluation_scopes (
  scope_id                 text PRIMARY KEY CHECK (scope_id ~ '^esc_[a-z2-7]{20}$'),
  workspace_id             text NOT NULL REFERENCES public.workspaces(workspace_id),
  session_id               text NOT NULL REFERENCES ai_native.sessions(session_id),
  seq                      integer NOT NULL CHECK (seq >= 1),
  mode                     text NOT NULL CHECK (mode IN ('CAUSAL', 'RETROSPECTIVE')),
  inherited_from_branch_id text REFERENCES ai_native.branches(branch_id),
  reason                   text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 2000),
  actor_user_id            text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  created_at_utc_ms        bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  -- The unique key separates two concurrent switches of one session (the CAS).
  CONSTRAINT evaluation_scopes_seq_unique UNIQUE (session_id, seq)
);

-- ------------------------------------------------ capsule imports (BR-83)
CREATE TABLE ai_native.capsule_imports (
  import_id              text PRIMARY KEY CHECK (import_id ~ '^cim_[a-z2-7]{20}$'),
  workspace_id           text NOT NULL REFERENCES public.workspaces(workspace_id),
  session_id             text NOT NULL REFERENCES ai_native.sessions(session_id),
  actor_user_id          text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  source_capsule_id      text NOT NULL CHECK (source_capsule_id ~ '^cap_[a-z2-7]{20}$'),
  source_manifest_digest text NOT NULL CHECK (source_manifest_digest ~ '^sha256:[0-9a-f]{64}$'),
  alpha_id               text NOT NULL CHECK (alpha_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$'),
  trust                  text NOT NULL CHECK (trust = 'UNTRUSTED_REFERENCE_DATA'),
  refs                   jsonb NOT NULL,
  ref_count              integer NOT NULL CHECK (ref_count BETWEEN 0 AND 256),
  redacted_count         integer NOT NULL CHECK (redacted_count BETWEEN 0 AND 1000000),
  redactions             jsonb NOT NULL,
  created_at_utc_ms      bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  -- Refs only: an array of at most 256 entries, bounded like a manifest; redactions are counts by reason.
  CONSTRAINT capsule_imports_refs_shape_check CHECK (
    jsonb_typeof(refs) = 'array' AND jsonb_array_length(refs) = ref_count AND octet_length(refs::text) <= 262144
    AND jsonb_typeof(redactions) = 'object' AND octet_length(redactions::text) <= 4096
  )
);
CREATE INDEX ai_native_capsule_imports_session_idx ON ai_native.capsule_imports (session_id, created_at_utc_ms DESC, import_id DESC);

-- ------------------------------------------------ capsule list (BR-116)
CREATE INDEX ai_native_capsule_exports_session_idx ON ai_native.capsule_exports (session_id, created_at_utc_ms DESC, capsule_id DESC);

-- ---------------------------------------------------------------------- guards
-- Target guards (DX-162: every NEW.<column> sits inside its own table-name IF branch).
CREATE FUNCTION ai_native.branch_scope_target_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  above ai_native.branches%ROWTYPE;
BEGIN
  IF TG_TABLE_NAME = 'branches' THEN
    -- Parent and child are sessions of this workspace owned by the creator; the parent turn is a turn of the parent.
    IF NOT EXISTS (
      SELECT 1 FROM ai_native.sessions p
       WHERE p.session_id = NEW.parent_session_id AND p.workspace_id = NEW.workspace_id AND p.owner_user_id = NEW.created_by
    ) OR NOT EXISTS (
      SELECT 1 FROM ai_native.sessions c
       WHERE c.session_id = NEW.child_session_id AND c.workspace_id = NEW.workspace_id AND c.owner_user_id = NEW.created_by
    ) THEN
      RAISE EXCEPTION 'ai_native.branches name a parent and a child session of the same workspace owned by the creator' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM ai_native.turns t WHERE t.turn_id = NEW.parent_turn_id AND t.session_id = NEW.parent_session_id) THEN
      RAISE EXCEPTION 'ai_native.branches name a turn of the parent session' USING ERRCODE = '23514';
    END IF;
    -- Depth and root follow the parent's own branch (a root session has none).
    SELECT * INTO above FROM ai_native.branches b WHERE b.child_session_id = NEW.parent_session_id;
    IF FOUND THEN
      IF NEW.depth <> above.depth + 1 OR NEW.root_session_id <> above.root_session_id THEN
        RAISE EXCEPTION 'ai_native.branches extend the parent branch by one level under the same root' USING ERRCODE = '23514';
      END IF;
    ELSIF NEW.depth <> 1 OR NEW.root_session_id <> NEW.parent_session_id THEN
      RAISE EXCEPTION 'ai_native.branches of a root session have depth 1 and that root' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'evaluation_scopes' THEN
    IF NOT EXISTS (SELECT 1 FROM ai_native.sessions s WHERE s.session_id = NEW.session_id AND s.workspace_id = NEW.workspace_id) THEN
      RAISE EXCEPTION 'ai_native.evaluation_scopes name a session of the same workspace' USING ERRCODE = '23514';
    END IF;
    IF NEW.seq <> COALESCE((SELECT max(e.seq) FROM ai_native.evaluation_scopes e WHERE e.session_id = NEW.session_id), 0) + 1 THEN
      RAISE EXCEPTION 'ai_native.evaluation_scopes revisions are gapless per session' USING ERRCODE = '23514';
    END IF;
    IF NEW.inherited_from_branch_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM ai_native.branches b WHERE b.branch_id = NEW.inherited_from_branch_id AND b.child_session_id = NEW.session_id) THEN
      RAISE EXCEPTION 'ai_native.evaluation_scopes inherit only from the branch of their own session' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'capsule_imports' THEN
    IF NOT EXISTS (
      SELECT 1 FROM ai_native.sessions s
       WHERE s.session_id = NEW.session_id AND s.workspace_id = NEW.workspace_id AND s.owner_user_id = NEW.actor_user_id
    ) THEN
      RAISE EXCEPTION 'ai_native.capsule_imports name a session of the same workspace owned by the importer' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ai_native_branches_target_guard BEFORE INSERT ON ai_native.branches
FOR EACH ROW EXECUTE FUNCTION ai_native.branch_scope_target_guard();
CREATE TRIGGER ai_native_evaluation_scopes_target_guard BEFORE INSERT ON ai_native.evaluation_scopes
FOR EACH ROW EXECUTE FUNCTION ai_native.branch_scope_target_guard();
CREATE TRIGGER ai_native_capsule_imports_target_guard BEFORE INSERT ON ai_native.capsule_imports
FOR EACH ROW EXECUTE FUNCTION ai_native.branch_scope_target_guard();

-- Append-only guards (same function as migration 145) on every new table (55000).
CREATE TRIGGER ai_native_branches_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.branches
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_evaluation_scopes_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.evaluation_scopes
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_capsule_imports_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.capsule_imports
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.branch_scope_target_guard() FROM PUBLIC;

REVOKE ALL ON ai_native.branches, ai_native.evaluation_scopes, ai_native.capsule_imports FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.branches, ai_native.evaluation_scopes, ai_native.capsule_imports TO portal_research_runtime;

COMMENT ON TABLE ai_native.branches IS
  'Research branches (BR-85): a child session from a settled parent turn; exposure inherited up to parent_through_utc_ms, never reset; append-only.';
COMMENT ON TABLE ai_native.evaluation_scopes IS
  'Evaluation scope revisions (BR-112): no row = CAUSAL; a RETROSPECTIVE switch appends a gapless revision and never deletes exposure.';
COMMENT ON TABLE ai_native.capsule_imports IS
  'Capsule imports (BR-83): validated, digest-checked, re-resolved refs only, kept as UNTRUSTED_REFERENCE_DATA (never instructions).';
COMMENT ON INDEX ai_native.ai_native_capsule_exports_session_idx IS
  'The scope-only capsule list of a session, newest first (BR-116).';

-- Down migration deliberately retains the append-only branches, scope revisions and imports.
SELECT 1;
