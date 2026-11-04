-- AI Native Loop ANX-02 wave 2 · Alpha Research Profile records, decision
-- state log, profile revisions and the exposure ledger (S2_W2_COMMON DX-80,
-- DX-81; V11 §17.3–§17.6; status PROPOSED).
--
-- Additive to migrations 145 and 146.  Records (observation, assessment,
-- decision) are append-only; a decision state change is a new
-- `decision_states` row and the profile is a projection of these rows, never
-- an updated document.  Accepting a decision appends one `profile_revisions`
-- row whose `revision_seq` is gapless per (workspace, alpha): two concurrent
-- accepts cannot both win (unique key), so there is no last-write-wins on a
-- research decision.  The exposure ledger holds one row per card the
-- gateway persisted on a `tool.call.completed` event, written in that same
-- transaction; the browser never writes it.
--
-- These tables hold no metric authority: a record's `body` keeps the C06
-- value as the decimal string the source published, and no table has a
-- foreign key into `research.*` (run and alpha ids are text, like migration
-- 145).  No provider payload, credential or tool output is stored.
--
-- Runtime access goes through the existing NOLOGIN `portal_research_runtime`
-- role (no new role, DX-20): SELECT and INSERT only, never UPDATE or DELETE.

CREATE TABLE ai_native.profile_records (
  record_id         text PRIMARY KEY,
  workspace_id      text NOT NULL REFERENCES public.workspaces(workspace_id),
  alpha_id          text NOT NULL CHECK (alpha_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$'),
  kind              text NOT NULL CHECK (kind IN ('OBSERVATION', 'ASSESSMENT', 'DECISION')),
  run_id            text CHECK (run_id IS NULL OR run_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$'),
  session_id        text REFERENCES ai_native.sessions(session_id),
  body              jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object' AND octet_length(body::text) <= 262144),
  author_user_id    text NOT NULL CHECK (char_length(author_user_id) BETWEEN 1 AND 256),
  author_source     text NOT NULL CHECK (author_source IN ('USER', 'AGENT')),
  created_at_utc_ms bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  -- The id prefix names the kind; the body names the same id and kind.
  CHECK ((kind = 'OBSERVATION' AND record_id ~ '^obs_[a-z2-7]{20}$')
      OR (kind = 'ASSESSMENT' AND record_id ~ '^asm_[a-z2-7]{20}$')
      OR (kind = 'DECISION' AND record_id ~ '^dcn_[a-z2-7]{20}$')),
  CHECK (body->>'record_id' = record_id AND body->>'kind' = kind
         AND body->>'workspace_id' = workspace_id AND body->>'alpha_id' = alpha_id)
);
-- Profile lists: newest first per (workspace, alpha, kind).
CREATE INDEX ai_native_profile_records_list_idx
  ON ai_native.profile_records (workspace_id, alpha_id, kind, created_at_utc_ms DESC, record_id DESC);

CREATE TABLE ai_native.profile_revisions (
  profile_revision  text PRIMARY KEY CHECK (profile_revision ~ '^prv_[a-z2-7]{20}$'),
  workspace_id      text NOT NULL REFERENCES public.workspaces(workspace_id),
  alpha_id          text NOT NULL CHECK (alpha_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$'),
  decision_id       text NOT NULL UNIQUE REFERENCES ai_native.profile_records(record_id),
  -- Gapless per (workspace, alpha); the unique key separates concurrent accepts.
  revision_seq      integer NOT NULL CHECK (revision_seq >= 1),
  created_at_utc_ms bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  UNIQUE (workspace_id, alpha_id, revision_seq)
);

CREATE TABLE ai_native.decision_states (
  decision_id      text NOT NULL REFERENCES ai_native.profile_records(record_id),
  state            text NOT NULL CHECK (state IN ('PROPOSED', 'ACCEPTED', 'SUPERSEDED')),
  -- NULL exactly for PROPOSED; ACCEPTED names the revision it created, SUPERSEDED the revision that replaced it.
  profile_revision text REFERENCES ai_native.profile_revisions(profile_revision),
  actor            text NOT NULL CHECK (char_length(actor) BETWEEN 1 AND 256),
  at_utc_ms        bigint NOT NULL CHECK (at_utc_ms BETWEEN 0 AND 9007199254740991),
  CHECK ((state = 'PROPOSED') = (profile_revision IS NULL)),
  -- Each state at most once per decision: a second accept of the same decision is refused.
  PRIMARY KEY (decision_id, state)
);
CREATE INDEX ai_native_decision_states_revision_idx ON ai_native.decision_states (profile_revision);

CREATE TABLE ai_native.exposure_events (
  exposure_id         text PRIMARY KEY CHECK (exposure_id ~ '^exp_[a-z2-7]{20}$'),
  workspace_id        text NOT NULL REFERENCES public.workspaces(workspace_id),
  session_id          text NOT NULL REFERENCES ai_native.sessions(session_id),
  task_id             text CHECK (task_id IS NULL OR task_id ~ '^tsk_[a-z2-7]{20}$'),
  turn_id             text CHECK (turn_id IS NULL OR turn_id ~ '^trn_[a-z2-7]{20}$'),
  tool_call_id        text CHECK (tool_call_id IS NULL OR char_length(tool_call_id) BETWEEN 1 AND 200),
  channel             text NOT NULL CHECK (channel IN ('TOOL', 'PROMPT', 'CARD', 'SUMMARY')),
  operation_id        text NOT NULL CHECK (operation_id ~ '^research[A-Za-z0-9]{2,120}$'),
  "group"             text NOT NULL CHECK ("group" IN ('alpha_source_version', 'runtime_capabilities', 'data_requested_spec',
                                                       'run_library_progress', 'evidence_claims', 'split_folds', 'search_trials',
                                                       'freeze_selection', 'execution_replay_native', 'series_episodes',
                                                       'compare_lineage', 'reports_artifacts_metadata', 'lexical_discovery')),
  source_kind         text NOT NULL CHECK (source_kind IN ('REAL', 'FIXTURE')),
  ref                 jsonb NOT NULL CHECK (jsonb_typeof(ref) = 'object' AND octet_length(ref::text) <= 2048),
  complete            boolean NOT NULL,
  truncated           boolean NOT NULL,
  lane_state          text CHECK (lane_state IS NULL OR lane_state IN ('PENDING_SOURCE', 'PENDING_RETENTION', 'NOT_RETAINED_LEGACY', 'NOT_RETAINED_TERMINAL')),
  delivered_at_utc_ms bigint NOT NULL CHECK (delivered_at_utc_ms BETWEEN 0 AND 9007199254740991),
  policy              text NOT NULL CHECK (policy IN ('EXPOSED', 'EXPOSURE_REQUIRES_REVIEW')),
  -- V11 §17.6: an incomplete, truncated or lane-refused delivery is never plainly EXPOSED.
  CHECK (policy = 'EXPOSURE_REQUIRES_REVIEW' OR (complete AND NOT truncated AND lane_state IS NULL))
);
CREATE INDEX ai_native_exposure_events_session_idx
  ON ai_native.exposure_events (session_id, delivered_at_utc_ms DESC, exposure_id DESC);
CREATE INDEX ai_native_exposure_events_workspace_idx
  ON ai_native.exposure_events (workspace_id, delivered_at_utc_ms DESC, exposure_id DESC);

-- A decision state and a profile revision always point at a DECISION record of
-- the same workspace and alpha; an exposure always belongs to its session's workspace.
CREATE FUNCTION ai_native.profile_decision_target_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'decision_states' THEN
    IF NOT EXISTS (SELECT 1 FROM ai_native.profile_records r WHERE r.record_id = NEW.decision_id AND r.kind = 'DECISION') THEN
      RAISE EXCEPTION 'ai_native.decision_states must name a decision record' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'profile_revisions' THEN
    IF NOT EXISTS (
      SELECT 1 FROM ai_native.profile_records r
       WHERE r.record_id = NEW.decision_id AND r.kind = 'DECISION'
         AND r.workspace_id = NEW.workspace_id AND r.alpha_id = NEW.alpha_id
    ) THEN
      RAISE EXCEPTION 'ai_native.profile_revisions must name a decision of the same workspace and alpha' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'exposure_events' THEN
    IF NOT EXISTS (SELECT 1 FROM ai_native.sessions s WHERE s.session_id = NEW.session_id AND s.workspace_id = NEW.workspace_id) THEN
      RAISE EXCEPTION 'ai_native.exposure_events must match its session workspace' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ai_native_decision_states_target_guard
BEFORE INSERT ON ai_native.decision_states
FOR EACH ROW EXECUTE FUNCTION ai_native.profile_decision_target_guard();

CREATE TRIGGER ai_native_profile_revisions_target_guard
BEFORE INSERT ON ai_native.profile_revisions
FOR EACH ROW EXECUTE FUNCTION ai_native.profile_decision_target_guard();

CREATE TRIGGER ai_native_exposure_events_target_guard
BEFORE INSERT ON ai_native.exposure_events
FOR EACH ROW EXECUTE FUNCTION ai_native.profile_decision_target_guard();

-- Append-only guards, the same function as migration 145.
CREATE TRIGGER ai_native_profile_records_append_only_guard
BEFORE UPDATE OR DELETE ON ai_native.profile_records
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

CREATE TRIGGER ai_native_decision_states_append_only_guard
BEFORE UPDATE OR DELETE ON ai_native.decision_states
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

CREATE TRIGGER ai_native_profile_revisions_append_only_guard
BEFORE UPDATE OR DELETE ON ai_native.profile_revisions
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

CREATE TRIGGER ai_native_exposure_events_append_only_guard
BEFORE UPDATE OR DELETE ON ai_native.exposure_events
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.profile_decision_target_guard() FROM PUBLIC;

REVOKE ALL ON ai_native.profile_records, ai_native.decision_states, ai_native.profile_revisions, ai_native.exposure_events
  FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.profile_records, ai_native.decision_states, ai_native.profile_revisions, ai_native.exposure_events
  TO portal_research_runtime;

COMMENT ON TABLE ai_native.profile_records IS
  'Append-only Alpha Research Profile records (observation, assessment, decision in its PROPOSED form); the profile is a projection (DX-80). No metric authority.';
COMMENT ON TABLE ai_native.decision_states IS
  'Append-only decision state log (PROPOSED, ACCEPTED, SUPERSEDED once each); the projection takes the latest state.';
COMMENT ON TABLE ai_native.profile_revisions IS
  'Append-only profile revisions, one per accepted decision, gapless per (workspace, alpha); the expected revision of an accept is checked against the newest.';
COMMENT ON TABLE ai_native.exposure_events IS
  'Append-only exposure ledger (V11 §17.6): one row per card delivered on a persisted tool.call.completed, written in the same transaction (DX-81).';

-- Down migration deliberately retains the append-only profile records and exposure ledger.
SELECT 1;
