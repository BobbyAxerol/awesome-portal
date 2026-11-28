-- AI Native Loop A3 W2D · the full verification an experiment records for
-- the run its probe linked (A3 §7.1, §7.6; status PROPOSED).
--
-- Additive; targets the `ai_native` schema only.
--
-- `Send to full verification` (05) opens New Run with the probe run's
-- declaration; the person picks a native protocol there and Research creates
-- the run with `lineage: CLONE_OF <probe run>`.  Until now the experiment
-- never learned about that run: it came back through the session's pins only.
-- `ai_native.experiment_full_verifications` keeps one append-only row per
-- (experiment, run), written only after the server read, as the actor, that
-- the parent run is linked by a command of the experiment, that the run's
-- requested spec binds the same AlphaVersion, and that its Research attempt
-- is a CLONE_OF child of the probe run's attempt.  It records the revision,
-- node and command whose run it verifies, the evidence lane it is read in and
-- the declared protocol / mode / schedule / execution profile verbatim.  It
-- never starts, changes or owns a run; evidence stays Research's.
--
-- Constraint names (DX-192): inline column CHECKs keep the PostgreSQL names
-- `<table>_<column>_check`; table constraints are named by their purpose.
-- `*_utc_ms` columns are bigint epoch milliseconds.  Runtime access goes
-- through the existing NOLOGIN `portal_research_runtime` role (SELECT, INSERT).

CREATE TABLE ai_native.experiment_full_verifications (
  verification_id     text PRIMARY KEY CHECK (verification_id ~ '^fvr_[a-z2-7]{20}$'),
  workspace_id        text NOT NULL REFERENCES public.workspaces(workspace_id),
  experiment_id       text NOT NULL REFERENCES ai_native.experiments(experiment_id),
  plan_revision_id    text NOT NULL REFERENCES ai_native.plan_revisions(plan_revision_id),
  node_id             text NOT NULL REFERENCES ai_native.plan_nodes(node_id),
  command_id          text NOT NULL REFERENCES ai_native.dispatch_commands(command_id),
  parent_run_id       text NOT NULL CHECK (parent_run_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'),
  run_id              text NOT NULL CHECK (run_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'),
  relation            text NOT NULL CHECK (relation = 'CLONE_OF'),
  alpha_version_id    text NOT NULL CHECK (char_length(alpha_version_id) BETWEEN 1 AND 192),
  lane                text NOT NULL CHECK (lane IN ('HISTORICAL', 'CURRENT_SOURCE')),
  protocol            jsonb NOT NULL,
  actor_user_id       text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  recorded_at_utc_ms  bigint NOT NULL CHECK (recorded_at_utc_ms BETWEEN 0 AND 9007199254740991),
  CONSTRAINT experiment_full_verifications_run_unique UNIQUE (experiment_id, run_id),
  CONSTRAINT experiment_full_verifications_not_self_check CHECK (run_id <> parent_run_id),
  CONSTRAINT experiment_full_verifications_protocol_shape_check CHECK (
    jsonb_typeof(protocol) = 'object'
    AND protocol ->> 'protocol' IN ('three_window_decay', 'advanced')
    AND char_length(coalesce(protocol ->> 'optimization_mode', '')) BETWEEN 1 AND 80
    AND char_length(coalesce(protocol ->> 'optimization_schedule', '')) BETWEEN 1 AND 80
    AND (protocol -> 'execution_profile_id' IS NULL OR jsonb_typeof(protocol -> 'execution_profile_id') IN ('string', 'null'))
  )
);
CREATE INDEX ai_native_experiment_full_verifications_experiment_idx
  ON ai_native.experiment_full_verifications (experiment_id, recorded_at_utc_ms DESC);

-- The row belongs to its experiment's workspace, and the command to a node of a revision of that experiment.
CREATE FUNCTION ai_native.experiment_full_verifications_target_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM ai_native.experiments e
      JOIN ai_native.plan_revisions r ON r.experiment_id = e.experiment_id
      JOIN ai_native.plan_nodes n ON n.plan_revision_id = r.plan_revision_id
      JOIN ai_native.dispatch_commands c ON c.node_id = n.node_id
     WHERE e.experiment_id = NEW.experiment_id AND e.workspace_id = NEW.workspace_id
       AND r.plan_revision_id = NEW.plan_revision_id AND n.node_id = NEW.node_id
       AND c.command_id = NEW.command_id AND c.workspace_id = NEW.workspace_id
  ) THEN
    RAISE EXCEPTION 'ai_native.experiment_full_verifications must match its experiment workspace, revision, node and command' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ai_native_experiment_full_verifications_target_guard BEFORE INSERT ON ai_native.experiment_full_verifications
FOR EACH ROW EXECUTE FUNCTION ai_native.experiment_full_verifications_target_guard();

-- Append-only (same function as migration 145).
CREATE TRIGGER ai_native_experiment_full_verifications_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.experiment_full_verifications
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.experiment_full_verifications_target_guard() FROM PUBLIC;
REVOKE ALL ON ai_native.experiment_full_verifications FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.experiment_full_verifications TO portal_research_runtime;

COMMENT ON TABLE ai_native.experiment_full_verifications IS
  'A3 W2D (A3 §7.1, §7.6): a run recorded as the full verification of the probe run a command of the experiment linked (CLONE_OF read from Research lineage); append-only, one row per (experiment, run).';

-- Down migration deliberately retains the append-only verification rows.
SELECT 1;
