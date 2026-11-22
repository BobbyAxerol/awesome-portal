-- AI Native Loop S11-C1 · retention of superseded lexical index builds
-- (BR-24, status PROPOSED; owner-role job, never run by the runtime).
--
-- Additive to migrations 146 and 158.  Lexical builds stay append-only for
-- the runtime role (SELECT and INSERT only, migration 146).  This migration
-- adds one function an operator runs under the schema owner role:
--
--   SELECT * FROM ai_native.prune_superseded_lexical_builds(
--     <now_utc_ms>, <retain_ms>, <max_builds>, <apply>);
--
-- A build is a candidate when a newer build of the same workspace exists
-- (the newest build of every workspace is never touched) and it was built
-- more than `retain_ms` before `now_utc_ms`.  At most `max_builds`
-- candidates are handled per call, oldest first.  With `apply` false (the
-- default the runbook uses first) the function only lists them
-- (`WOULD_DELETE`).  With `apply` true it locks both lexical tables, turns
-- their two append-only triggers off inside the same transaction, deletes
-- the entries and the build rows of the candidates, and turns the triggers
-- back on before it returns (`DELETED`); any error rolls the whole
-- transaction back, triggers included.  ALTER TABLE needs the table owner,
-- so the runtime role cannot apply it even if it could call it.
--
-- Bounds: `retain_ms` at least one hour, `max_builds` 1 … 10 000,
-- `now_utc_ms` a safe integer; anything else raises 22023.  EXECUTE is
-- revoked from PUBLIC; no grant to `portal_research_runtime`.
--
-- No existing object is changed: the 146 triggers, constraints and grants
-- are kept as they are.

CREATE FUNCTION ai_native.prune_superseded_lexical_builds(
  p_now_utc_ms bigint,
  p_retain_ms  bigint,
  p_max_builds integer,
  p_apply      boolean DEFAULT false
)
RETURNS TABLE (
  pruned_build_id        text,
  pruned_workspace_id    text,
  pruned_built_at_utc_ms bigint,
  pruned_entry_count     integer,
  action                 text
)
LANGUAGE plpgsql
AS $$
DECLARE
  candidate record;
BEGIN
  IF p_now_utc_ms IS NULL OR p_now_utc_ms < 0 OR p_now_utc_ms > 9007199254740991
     OR p_retain_ms IS NULL OR p_retain_ms < 3600000
     OR p_max_builds IS NULL OR p_max_builds < 1 OR p_max_builds > 10000
     OR p_apply IS NULL THEN
    RAISE EXCEPTION 'ai_native.prune_superseded_lexical_builds: invalid bounds' USING ERRCODE = '22023';
  END IF;

  IF p_apply THEN
    LOCK TABLE ai_native.lexical_index_builds, ai_native.lexical_index IN ACCESS EXCLUSIVE MODE;
    ALTER TABLE ai_native.lexical_index DISABLE TRIGGER ai_native_lexical_index_append_only_guard;
    ALTER TABLE ai_native.lexical_index_builds DISABLE TRIGGER ai_native_lexical_index_builds_append_only_guard;
  END IF;

  FOR candidate IN
    SELECT b.build_id, b.workspace_id, b.built_at_utc_ms, b.entry_count
      FROM ai_native.lexical_index_builds b
     WHERE b.built_at_utc_ms < p_now_utc_ms - p_retain_ms
       AND EXISTS (
         SELECT 1 FROM ai_native.lexical_index_builds n
          WHERE n.workspace_id = b.workspace_id
            AND (n.built_at_utc_ms, n.build_id) > (b.built_at_utc_ms, b.build_id)
       )
     ORDER BY b.built_at_utc_ms ASC, b.build_id ASC
     LIMIT p_max_builds
  LOOP
    IF p_apply THEN
      DELETE FROM ai_native.lexical_index e WHERE e.build_id = candidate.build_id;
      DELETE FROM ai_native.lexical_index_builds d WHERE d.build_id = candidate.build_id;
    END IF;
    pruned_build_id := candidate.build_id;
    pruned_workspace_id := candidate.workspace_id;
    pruned_built_at_utc_ms := candidate.built_at_utc_ms;
    pruned_entry_count := candidate.entry_count;
    action := CASE WHEN p_apply THEN 'DELETED' ELSE 'WOULD_DELETE' END;
    RETURN NEXT;
  END LOOP;

  IF p_apply THEN
    ALTER TABLE ai_native.lexical_index ENABLE TRIGGER ai_native_lexical_index_append_only_guard;
    ALTER TABLE ai_native.lexical_index_builds ENABLE TRIGGER ai_native_lexical_index_builds_append_only_guard;
  END IF;
  RETURN;
END;
$$;

REVOKE ALL ON FUNCTION ai_native.prune_superseded_lexical_builds(bigint, bigint, integer, boolean) FROM PUBLIC;

COMMENT ON FUNCTION ai_native.prune_superseded_lexical_builds(bigint, bigint, integer, boolean) IS
  'BR-24 owner-role retention job: lists (apply false) or deletes (apply true) lexical builds superseded for longer than retain_ms; the newest build of every workspace is kept. Never granted to the runtime role.';

-- Down migration deliberately retains the function (it deletes nothing on its own).
SELECT 1;
