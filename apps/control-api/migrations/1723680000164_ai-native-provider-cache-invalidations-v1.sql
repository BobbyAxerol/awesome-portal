-- AI Native Loop S11-C2 · provider capability cache invalidations shared by
-- every instance (F11-07, BR-100 consumer side; S11_COMMON DX-300, DX-301;
-- addendum A: §5.2, §7.3; status PROPOSED).
--
-- Additive to migrations 145–163; no earlier object, CHECK or trigger is
-- touched.  The capability read of an actor is cached in process for
-- `AI_NATIVE_CAPABILITY_TTL_MS` (S8-B1 DX-236).  A server-side fact that
-- makes that read stale for every instance appends one row here: the bridge
-- answered AUTH_REVOKED, a turn started under another capability revision,
-- the actor lost the workspace membership, or a binding named another actor
-- than its session owner (identity change).  Each instance compares the
-- newest row of (workspace, actor) with the key its cache entry was read
-- under and reads again on a mismatch.  No new auth signal is invented: a
-- Portal logout / account switch signal stays an upstream request (BR-100).
--
-- No credential, `connection_ref`, Portal user object, provider payload or
-- model text is stored.  Constraint names (DX-192): inline column CHECKs keep
-- the PostgreSQL names `<table>_<column>_check`; the table CHECK is named by
-- its purpose.  `*_utc_ms` columns are bigint epoch milliseconds.  Runtime
-- access goes through the existing NOLOGIN `portal_research_runtime` role:
-- SELECT and INSERT only.

CREATE TABLE ai_native.provider_cache_invalidations (
  invalidation_id   text PRIMARY KEY CHECK (invalidation_id ~ '^pci_[a-z2-7]{20}$'),
  workspace_id      text NOT NULL REFERENCES public.workspaces(workspace_id),
  actor_user_id     text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  reason            text NOT NULL CHECK (reason IN ('AUTH_REVOKED', 'CAPABILITY_REVISION_CHANGED', 'MEMBERSHIP_REVOKED', 'IDENTITY_CHANGED')),
  session_id        text REFERENCES ai_native.sessions(session_id),
  attempt_id        text REFERENCES ai_native.turn_attempts(attempt_id),
  created_at_utc_ms bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  CONSTRAINT provider_cache_invalidations_attempt_shape_check CHECK (attempt_id IS NULL OR session_id IS NOT NULL)
);
CREATE INDEX ai_native_provider_cache_invalidations_actor_idx
  ON ai_native.provider_cache_invalidations (workspace_id, actor_user_id, created_at_utc_ms DESC, invalidation_id DESC);

-- ------------------------------------------------ append-only guard (55000)
CREATE TRIGGER ai_native_provider_cache_invalidations_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.provider_cache_invalidations
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON ai_native.provider_cache_invalidations FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.provider_cache_invalidations TO portal_research_runtime;

COMMENT ON TABLE ai_native.provider_cache_invalidations IS
  'Provider capability cache invalidations (F11-07, BR-100 consumer side): one append-only row per server-side fact that makes an actor''s cached capability read stale on every instance; the newest row is the invalidation key.';

-- Down migration deliberately retains the append-only invalidation rows.
SELECT 1;
