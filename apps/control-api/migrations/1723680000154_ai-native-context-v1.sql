-- AI Native Loop ANX-07 · context v1 and capsules: the refs-only capsule
-- exports, the COMPACTION read index and the COMPACTION-only append-only
-- guard on the migration 145 `checkpoints` table (S7_COMMON DX-216, DX-220,
-- DX-222; Q-10, Q-13; status PROPOSED).
--
-- Additive to migrations 145–153, apart from them so the context / capsule
-- policy rolls back on its own (H:1230, G:1910).  The only touch on a 145
-- object is the trigger below: 145 gives `checkpoints` no append-only guard
-- (TOOL_REQUEST / TOOL_RESULT / INTERACTION / STOP rows stay as they are), a
-- COMPACTION row is a deterministic working state that is never rewritten
-- (a dependency change writes a new row that chains the previous one).  No
-- CHECK of 145…153 is dropped or re-added.  Grep at authoring time: no
-- UPDATE or DELETE statement on `ai_native.checkpoints` exists in the module.
--
-- A capsule export is a refs-only manifest of one research scope for the
-- workspace (`WORKSPACE_DOWNLOAD` only, BR-83): refs with kind / id / state /
-- body digest, source digests, protocol kinds, evidence scope, plan revision
-- ids with requested-spec digests, limit codes, exposure policy counts and
-- redaction counts — never a text body, a metric value, source bytes or bars.
-- Constraint names (DX-192): inline column CHECKs keep the PostgreSQL names
-- `capsule_exports_<column>_check`; the one table CHECK is named
-- `capsule_exports_manifest_shape_check`, which no column CHECK takes.
--
-- No credential, Portal user object, provider payload or model text is
-- stored.  No foreign key into research.*.  `*_utc_ms` columns are bigint
-- epoch milliseconds.  Runtime access goes through the existing NOLOGIN
-- `portal_research_runtime` role: SELECT and INSERT only.

-- ------------------------------------------------ capsule exports (DX-220)
CREATE TABLE ai_native.capsule_exports (
  capsule_id        text PRIMARY KEY CHECK (capsule_id ~ '^cap_[a-z2-7]{20}$'),
  workspace_id      text NOT NULL REFERENCES public.workspaces(workspace_id),
  session_id        text NOT NULL REFERENCES ai_native.sessions(session_id),
  actor_user_id     text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  target            text NOT NULL CHECK (target = 'WORKSPACE_DOWNLOAD'),
  selection         jsonb NOT NULL CHECK (jsonb_typeof(selection) = 'object' AND octet_length(selection::text) <= 8192),
  manifest          jsonb NOT NULL CHECK (jsonb_typeof(manifest) = 'object' AND octet_length(manifest::text) <= 262144),
  manifest_digest   text NOT NULL CHECK (manifest_digest ~ '^sha256:[0-9a-f]{64}$'),
  ref_count         integer NOT NULL CHECK (ref_count BETWEEN 0 AND 256),
  redacted_count    integer NOT NULL CHECK (redacted_count BETWEEN 0 AND 1000000),
  created_at_utc_ms bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  -- The stored manifest names this capsule, its digest and its schema; no provider egress field exists.
  CONSTRAINT capsule_exports_manifest_shape_check CHECK (
    manifest->>'schema_version' = 'ai_native.capsule_manifest.v1'
    AND manifest->>'capsule_id' = capsule_id
    AND manifest->>'manifest_digest' = manifest_digest
    AND jsonb_typeof(manifest->'refs') = 'array'
    AND jsonb_array_length(manifest->'refs') = ref_count
  )
);
CREATE INDEX ai_native_capsule_exports_actor_idx
  ON ai_native.capsule_exports (workspace_id, actor_user_id, created_at_utc_ms DESC, capsule_id DESC);

-- A capsule belongs to a session of its workspace that its actor owns (the creator is the session owner).
CREATE FUNCTION ai_native.capsule_target_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM ai_native.sessions s
     WHERE s.session_id = NEW.session_id AND s.workspace_id = NEW.workspace_id AND s.owner_user_id = NEW.actor_user_id
  ) THEN
    RAISE EXCEPTION 'ai_native.capsule_exports name a session of the same workspace owned by the actor' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ai_native_capsule_exports_target_guard BEFORE INSERT ON ai_native.capsule_exports
FOR EACH ROW EXECUTE FUNCTION ai_native.capsule_target_guard();
CREATE TRIGGER ai_native_capsule_exports_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.capsule_exports
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

-- ------------------------------------------------ compaction checkpoints (DX-216, Q-10)
-- The COMPACTION page and the latest-checkpoint read of a send (newest per task).
CREATE INDEX ai_native_checkpoints_compaction_idx
  ON ai_native.checkpoints (task_id, created_at DESC) WHERE kind = 'COMPACTION';

-- COMPACTION rows only: UPDATE or DELETE of one is refused (55000); other checkpoint kinds are untouched.
CREATE TRIGGER ai_native_checkpoints_compaction_append_only_guard
BEFORE UPDATE OR DELETE ON ai_native.checkpoints
FOR EACH ROW WHEN (OLD.kind = 'COMPACTION')
EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.capsule_target_guard() FROM PUBLIC;

REVOKE ALL ON ai_native.capsule_exports FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.capsule_exports TO portal_research_runtime;

COMMENT ON TABLE ai_native.capsule_exports IS
  'Refs-only capsule exports (DX-220): WORKSPACE_DOWNLOAD only, provider egress NONE; ids, states and digests, never bodies, values, source bytes or bars.';
COMMENT ON INDEX ai_native.ai_native_checkpoints_compaction_idx IS
  'COMPACTION checkpoints per task, newest first (DX-216); the rows are append-only through ai_native_checkpoints_compaction_append_only_guard.';

-- Down migration deliberately retains the append-only capsule exports and compaction checkpoints.
SELECT 1;
