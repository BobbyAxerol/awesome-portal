-- AI Native Loop S11-K3 · tighter target guards on branches, evaluation
-- scopes and provider cache invalidations (code audit C-L11; S11_COMMON
-- DX-300, DX-301; status PROPOSED).
--
-- Additive to migrations 145–169: two new guard functions and three new
-- BEFORE INSERT triggers.  No earlier function, trigger, CHECK, index or grant
-- is replaced or dropped; the 161 guard keeps running beside the new one.
-- A BEFORE INSERT trigger judges only rows inserted after it exists, so no
-- existing row can be rejected by this migration; every rule below is one the
-- services already keep on every write (S11-K3 as-built, upgrade + DB specs):
--
-- 1. `evaluation_scopes`: the actor of a revision owns the session (the
--    switch runs under `ownedSession`; an inherited row is written by the
--    branch creator, who owns the child), and an inherited row is the child's
--    first revision and RETROSPECTIVE (a branch never resets a scope).
-- 2. `branches`: `parent_checkpoint_id`, when set, is a COMPACTION
--    checkpoint of a task of the parent session (the service picks it from
--    the parent's compactions).
-- 3. `provider_cache_invalidations`: a named session belongs to the row's
--    workspace and a named attempt to that session (every writer takes both
--    from the session the event or binding was observed on).
--
-- Constraint names (DX-192) are unchanged: no new constraint.  Errors use
-- 23514 like the 161 / 164 guards.  Runtime grants are unchanged.

CREATE FUNCTION ai_native.branch_scope_tight_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'evaluation_scopes' THEN
    IF NOT EXISTS (
      SELECT 1 FROM ai_native.sessions s
       WHERE s.session_id = NEW.session_id AND s.workspace_id = NEW.workspace_id AND s.owner_user_id = NEW.actor_user_id
    ) THEN
      RAISE EXCEPTION 'ai_native.evaluation_scopes revisions are written by the owner of their session' USING ERRCODE = '23514';
    END IF;
    IF NEW.inherited_from_branch_id IS NOT NULL AND (NEW.seq <> 1 OR NEW.mode <> 'RETROSPECTIVE') THEN
      RAISE EXCEPTION 'ai_native.evaluation_scopes inherit only as the first RETROSPECTIVE revision of a branch child' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'branches' THEN
    IF NEW.parent_checkpoint_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM ai_native.checkpoints c JOIN ai_native.tasks t ON t.task_id = c.task_id
       WHERE c.checkpoint_id = NEW.parent_checkpoint_id AND c.kind = 'COMPACTION' AND t.session_id = NEW.parent_session_id
    ) THEN
      RAISE EXCEPTION 'ai_native.branches name a compaction checkpoint of the parent session' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION ai_native.provider_invalidation_target_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'provider_cache_invalidations' THEN
    IF NEW.session_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM ai_native.sessions s WHERE s.session_id = NEW.session_id AND s.workspace_id = NEW.workspace_id) THEN
      RAISE EXCEPTION 'ai_native.provider_cache_invalidations name a session of their workspace' USING ERRCODE = '23514';
    END IF;
    IF NEW.attempt_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM ai_native.turn_attempts a JOIN ai_native.turns t ON t.turn_id = a.turn_id
       WHERE a.attempt_id = NEW.attempt_id AND t.session_id = NEW.session_id
    ) THEN
      RAISE EXCEPTION 'ai_native.provider_cache_invalidations name an attempt of their session' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ai_native_evaluation_scopes_tight_guard BEFORE INSERT ON ai_native.evaluation_scopes
FOR EACH ROW EXECUTE FUNCTION ai_native.branch_scope_tight_guard();
CREATE TRIGGER ai_native_branches_tight_guard BEFORE INSERT ON ai_native.branches
FOR EACH ROW EXECUTE FUNCTION ai_native.branch_scope_tight_guard();
CREATE TRIGGER ai_native_provider_cache_invalidations_target_guard BEFORE INSERT ON ai_native.provider_cache_invalidations
FOR EACH ROW EXECUTE FUNCTION ai_native.provider_invalidation_target_guard();

REVOKE ALL ON FUNCTION ai_native.branch_scope_tight_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION ai_native.provider_invalidation_target_guard() FROM PUBLIC;

-- Down migration deliberately keeps the guards (they reject nothing the services write; dropping them is a new migration).
SELECT 1;
