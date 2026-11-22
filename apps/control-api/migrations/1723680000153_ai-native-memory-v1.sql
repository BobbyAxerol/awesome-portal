-- AI Native Loop ANX-07 · diagnosis, readout and next-version loop (memory):
-- review attempts and their outputs, record retractions, stated research
-- relations, the REJECTED decision state with its reason, and the exposure
-- groups of the profile / readout / compaction reads (S7_COMMON DX-199…DX-213,
-- DX-222; guide v1.1 G:1777-1791; status PROPOSED).
--
-- Additive to migrations 145–152.  The two decision_states CHECKs of 147
-- (the state list and the PROPOSED ⇔ no revision nullity) are dropped by the
-- names read from the catalog by definition, never assumed, and re-added
-- with explicit names that never equal `<table>_<column>_check` (DX-192): the
-- new `reason` column carries an inline CHECK that PostgreSQL names
-- `decision_states_reason_check`, so no added constraint takes that name.
-- The exposure group CHECK is widened by drop + add under its own name, as
-- 148, 149 and 151 did.
--
-- A review attempt names the REVIEW task, its AGENT turn and the evidence
-- revisions the request read; its state is derived on read, never stored.
-- A review output is the one accepted finding submission of an attempt
-- (`prose` stays UNVERIFIED).  A retraction is one tombstone per record.  A
-- research relation is only a stated motivation (MOTIVATED_BY_DECISION,
-- MOTIVATED_BY_OBSERVATION): derived edges (draft origin, registration, run
-- links) are never stored and no supports / contradicts edge exists (G:1241).
--
-- Every new table is append-only.  No credential, Portal user object, metric
-- authority, provider payload or prose of a model is stored beyond the review
-- output body (text items bounded, never parsed into a number).  No foreign
-- key into research.*.  All *_utc_ms columns are bigint epoch milliseconds.
-- Runtime access goes through the existing NOLOGIN `portal_research_runtime`
-- role: SELECT and INSERT only.

-- ------------------------------------------------ decision_states (DX-207)
DO $$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.contype = 'c'
       AND c.conrelid = 'ai_native.decision_states'::regclass
       AND (pg_get_constraintdef(c.oid) LIKE '%SUPERSEDED%' OR pg_get_constraintdef(c.oid) LIKE '%profile_revision IS NULL%')
  LOOP
    EXECUTE format('ALTER TABLE ai_native.decision_states DROP CONSTRAINT %I', item.conname);
  END LOOP;
END;
$$;

ALTER TABLE ai_native.decision_states
  ADD COLUMN reason text CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 500);
ALTER TABLE ai_native.decision_states ADD CONSTRAINT decision_states_state_v2_check
  CHECK (state IN ('PROPOSED', 'ACCEPTED', 'SUPERSEDED', 'REJECTED'));
-- NULL exactly for PROPOSED and REJECTED (neither names a profile revision).
ALTER TABLE ai_native.decision_states ADD CONSTRAINT decision_states_revision_shape_check
  CHECK ((state IN ('PROPOSED', 'REJECTED')) = (profile_revision IS NULL));
-- A reason only on a rejection.
ALTER TABLE ai_native.decision_states ADD CONSTRAINT decision_states_reason_shape_check
  CHECK (reason IS NULL OR state = 'REJECTED');
-- Accept and reject of one decision exclude each other: at most one outcome row per decision (a concurrent second loses, 23505).
CREATE UNIQUE INDEX ai_native_decision_states_outcome_idx ON ai_native.decision_states (decision_id) WHERE state IN ('ACCEPTED', 'REJECTED');

-- ------------------------------------------------ exposure groups (DX-206)
ALTER TABLE ai_native.exposure_events DROP CONSTRAINT IF EXISTS exposure_events_group_check;
ALTER TABLE ai_native.exposure_events ADD CONSTRAINT exposure_events_group_check
  CHECK ("group" IN ('alpha_source_version', 'runtime_capabilities', 'data_requested_spec',
                     'run_library_progress', 'evidence_claims', 'split_folds', 'search_trials',
                     'freeze_selection', 'execution_replay_native', 'series_episodes',
                     'compare_lineage', 'reports_artifacts_metadata', 'lexical_discovery',
                     'market_context', 'analysis_results', 'workspace_draft', 'workspace_experiment',
                     'workspace_profile', 'workspace_readout', 'context_checkpoint'));

-- ------------------------------------------------ review attempts (DX-202)
CREATE TABLE ai_native.review_attempts (
  review_id         text PRIMARY KEY CHECK (review_id ~ '^rvw_[a-z2-7]{20}$'),
  workspace_id      text NOT NULL REFERENCES public.workspaces(workspace_id),
  session_id        text NOT NULL REFERENCES ai_native.sessions(session_id),
  task_id           text NOT NULL UNIQUE REFERENCES ai_native.tasks(task_id),
  turn_id           text NOT NULL UNIQUE REFERENCES ai_native.turns(turn_id),
  scope             jsonb NOT NULL CHECK (jsonb_typeof(scope) = 'object' AND octet_length(scope::text) <= 4096),
  scope_key         text NOT NULL CHECK (char_length(scope_key) BETWEEN 1 AND 1024),
  ordinal           integer NOT NULL CHECK (ordinal BETWEEN 1 AND 1000),
  evidence_read     jsonb NOT NULL CHECK (jsonb_typeof(evidence_read) = 'array' AND jsonb_array_length(evidence_read) <= 9
                                          AND octet_length(evidence_read::text) <= 8192),
  actor_user_id     text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  created_at_utc_ms bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  -- The attempt cap per (session, scope) counts ordinals; a concurrent second attempt of the same ordinal is refused.
  UNIQUE (session_id, scope_key, ordinal)
);
CREATE INDEX ai_native_review_attempts_session_idx ON ai_native.review_attempts (session_id, created_at_utc_ms DESC, review_id DESC);

-- ------------------------------------------------ review outputs (DX-204)
CREATE TABLE ai_native.review_outputs (
  review_id         text PRIMARY KEY REFERENCES ai_native.review_attempts(review_id),
  workspace_id      text NOT NULL REFERENCES public.workspaces(workspace_id),
  body              jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object' AND octet_length(body::text) <= 65536 AND body->>'prose' = 'UNVERIFIED'),
  created_at_utc_ms bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991)
);

-- ------------------------------------------------ record retractions (DX-208)
CREATE TABLE ai_native.record_retractions (
  retraction_id text PRIMARY KEY CHECK (retraction_id ~ '^rtr_[a-z2-7]{20}$'),
  workspace_id  text NOT NULL REFERENCES public.workspaces(workspace_id),
  record_id     text NOT NULL UNIQUE REFERENCES ai_native.profile_records(record_id),
  actor_user_id text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  reason        text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 500),
  at_utc_ms     bigint NOT NULL CHECK (at_utc_ms BETWEEN 0 AND 9007199254740991)
);

-- ------------------------------------------------ research relations (DX-210)
CREATE TABLE ai_native.research_relations (
  relation_id       text PRIMARY KEY CHECK (relation_id ~ '^rel_[a-z2-7]{20}$'),
  workspace_id      text NOT NULL REFERENCES public.workspaces(workspace_id),
  kind              text NOT NULL CHECK (kind IN ('MOTIVATED_BY_DECISION', 'MOTIVATED_BY_OBSERVATION')),
  from_kind         text NOT NULL CHECK (from_kind IN ('DRAFT', 'OBSERVATION', 'ASSESSMENT', 'DECISION')),
  from_id           text NOT NULL CHECK (from_id ~ '^(dft|obs|asm|dcn)_[a-z2-7]{20}$'),
  to_kind           text NOT NULL CHECK (to_kind IN ('DECISION', 'OBSERVATION')),
  to_id             text NOT NULL CHECK (to_id ~ '^(dcn|obs)_[a-z2-7]{20}$'),
  actor_user_id     text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  author_source     text NOT NULL CHECK (author_source IN ('USER', 'AGENT')),
  created_at_utc_ms bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  -- The kind names its target; a relation never points at itself.
  CONSTRAINT research_relations_kind_target_check
    CHECK ((kind = 'MOTIVATED_BY_DECISION') = (to_kind = 'DECISION') AND from_id <> to_id),
  UNIQUE (workspace_id, kind, from_id, to_id)
);
CREATE INDEX ai_native_research_relations_from_idx ON ai_native.research_relations (workspace_id, from_id);
CREATE INDEX ai_native_research_relations_to_idx ON ai_native.research_relations (workspace_id, to_id);

-- ---------------------------------------------------------------------- guards
-- Target guards of the memory tables.  Rule (DX-162): this function is shared
-- by tables with different columns and PL/pgSQL does not short-circuit, so
-- every NEW.<column> sits inside its own table-name IF branch.
CREATE FUNCTION ai_native.memory_target_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'review_attempts' THEN
    -- The attempt names a REVIEW task of its session, that task's AGENT turn, and its session's workspace.
    IF NOT EXISTS (
      SELECT 1 FROM ai_native.sessions s
        JOIN ai_native.tasks t ON t.session_id = s.session_id
        JOIN ai_native.turns tr ON tr.task_id = t.task_id
       WHERE s.session_id = NEW.session_id AND s.workspace_id = NEW.workspace_id
         AND t.task_id = NEW.task_id AND t.kind = 'REVIEW'
         AND tr.turn_id = NEW.turn_id AND tr.role = 'AGENT'
    ) THEN
      RAISE EXCEPTION 'ai_native.review_attempts name a REVIEW task and its AGENT turn of the same session workspace' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'review_outputs' THEN
    IF NOT EXISTS (SELECT 1 FROM ai_native.review_attempts a WHERE a.review_id = NEW.review_id AND a.workspace_id = NEW.workspace_id) THEN
      RAISE EXCEPTION 'ai_native.review_outputs name an attempt of the same workspace' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'record_retractions' THEN
    IF NOT EXISTS (SELECT 1 FROM ai_native.profile_records r WHERE r.record_id = NEW.record_id AND r.workspace_id = NEW.workspace_id) THEN
      RAISE EXCEPTION 'ai_native.record_retractions name a record of the same workspace' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'research_relations' THEN
    IF NOT EXISTS (
      SELECT 1 FROM ai_native.profile_records r
       WHERE r.record_id = NEW.to_id AND r.workspace_id = NEW.workspace_id AND r.kind = NEW.to_kind
    ) THEN
      RAISE EXCEPTION 'ai_native.research_relations point at a record of the same workspace and kind' USING ERRCODE = '23514';
    END IF;
    IF NEW.from_kind = 'DRAFT' THEN
      IF NOT EXISTS (SELECT 1 FROM ai_native.drafts d WHERE d.draft_id = NEW.from_id AND d.workspace_id = NEW.workspace_id) THEN
        RAISE EXCEPTION 'ai_native.research_relations start at a draft of the same workspace' USING ERRCODE = '23514';
      END IF;
    ELSIF NOT EXISTS (
      SELECT 1 FROM ai_native.profile_records r
       WHERE r.record_id = NEW.from_id AND r.workspace_id = NEW.workspace_id AND r.kind = NEW.from_kind
    ) THEN
      RAISE EXCEPTION 'ai_native.research_relations start at a record of the same workspace and kind' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ai_native_review_attempts_target_guard BEFORE INSERT ON ai_native.review_attempts
FOR EACH ROW EXECUTE FUNCTION ai_native.memory_target_guard();
CREATE TRIGGER ai_native_review_outputs_target_guard BEFORE INSERT ON ai_native.review_outputs
FOR EACH ROW EXECUTE FUNCTION ai_native.memory_target_guard();
CREATE TRIGGER ai_native_record_retractions_target_guard BEFORE INSERT ON ai_native.record_retractions
FOR EACH ROW EXECUTE FUNCTION ai_native.memory_target_guard();
CREATE TRIGGER ai_native_research_relations_target_guard BEFORE INSERT ON ai_native.research_relations
FOR EACH ROW EXECUTE FUNCTION ai_native.memory_target_guard();

-- Append-only guards (same function as migration 145) on every new table.
CREATE TRIGGER ai_native_review_attempts_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.review_attempts
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_review_outputs_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.review_outputs
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_record_retractions_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.record_retractions
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_research_relations_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.research_relations
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.memory_target_guard() FROM PUBLIC;

REVOKE ALL ON ai_native.review_attempts, ai_native.review_outputs, ai_native.record_retractions, ai_native.research_relations
  FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.review_attempts, ai_native.review_outputs, ai_native.record_retractions, ai_native.research_relations
  TO portal_research_runtime;

COMMENT ON TABLE ai_native.review_attempts IS
  'Review attempts (DX-202): a REVIEW task, its AGENT turn and the evidence revisions the request read; state derived on read; never a QuantBT run.';
COMMENT ON TABLE ai_native.review_outputs IS
  'The one accepted finding submission of a review attempt (DX-204): record ids, keep / limits / next test, check results; prose UNVERIFIED.';
COMMENT ON TABLE ai_native.record_retractions IS
  'Record retractions (DX-208): one per record; the user projection keeps the body, every model-facing read gets a tombstone.';
COMMENT ON TABLE ai_native.research_relations IS
  'Stated research motivations only (DX-210): MOTIVATED_BY_DECISION / MOTIVATED_BY_OBSERVATION; derived edges are never stored, no supports edge exists.';

-- Down migration deliberately retains the append-only memory records and the widened CHECKs.
SELECT 1;
