-- AI Native Loop S11-B3 · worker / runtime: the rows a truncated artifact
-- dropped (F14-01), the durable cancel request of an analysis attempt
-- (F14-04) and the stored projection of an upstream run status observed on a
-- command read (F14-05) (S11_COMMON DX-301; status PROPOSED).
--
-- Additive to migrations 145–158; no earlier object, CHECK or trigger is
-- touched.  `artifact_manifests.rows_dropped` is a new nullable column with
-- one purpose-named CHECK: a manifest written before this migration (or by a
-- worker that does not count) keeps NULL, a NOT_PERSISTED manifest never has
-- a count, and a count above zero is only ever on a truncated manifest.
--
-- `analysis_cancel_requests` holds one row per attempt a user or a task STOP
-- asked to cancel while no process of this control-api replica ran it: every
-- runner (each replica's local runner at its dispatcher cadence, the file
-- staging transport) reads the requests of the attempts it holds and stops
-- them.  The row is the request, never the outcome: the attempt state log
-- (148) stays the only record of CANCELLED, and the governor slot is
-- released by the terminal transition as before.
--
-- `run_status_observations` keeps the upstream run status a command read saw
-- (verbatim, with its observation time and source), one row per change and at
-- most 64 per command.  It is an AI Native projection for live updates and
-- AI-side pacing, never run authority: the command read keeps reading the run
-- authority live and the readout never reports EXECUTION OK from it.
--
-- Constraint names (DX-192): inline column CHECKs keep the PostgreSQL names
-- `<table>_<column>_check`; every table CHECK and unique key is named by its
-- purpose.  `*_utc_ms` columns are bigint epoch milliseconds.  Runtime access
-- goes through the existing NOLOGIN `portal_research_runtime` role: SELECT
-- and INSERT only, never UPDATE or DELETE.

-- ---------------------------------------------- truncation count (F14-01)
ALTER TABLE ai_native.artifact_manifests ADD COLUMN rows_dropped bigint;
ALTER TABLE ai_native.artifact_manifests ADD CONSTRAINT artifact_manifests_rows_dropped_shape_check
  CHECK (rows_dropped IS NULL OR (rows_dropped >= 0 AND state <> 'NOT_PERSISTED' AND (rows_dropped = 0 OR truncated)));

-- ------------------------------------------- durable cancel requests (F14-04)
CREATE TABLE ai_native.analysis_cancel_requests (
  attempt_id          text PRIMARY KEY CHECK (attempt_id ~ '^ana_[a-z2-7]{20}$'),
  analysis_id         text NOT NULL REFERENCES ai_native.analyses(analysis_id),
  workspace_id        text NOT NULL REFERENCES public.workspaces(workspace_id),
  actor_user_id       text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  reason_code         text NOT NULL CHECK (reason_code ~ '^[A-Z][A-Z0-9_]{2,159}$'),
  requested_at_utc_ms bigint NOT NULL CHECK (requested_at_utc_ms BETWEEN 0 AND 9007199254740991)
);

-- --------------------------------------- run status projection (F14-05)
CREATE TABLE ai_native.run_status_observations (
  observation_id     text PRIMARY KEY CHECK (observation_id ~ '^rso_[a-z2-7]{20}$'),
  workspace_id       text NOT NULL REFERENCES public.workspaces(workspace_id),
  command_id         text NOT NULL REFERENCES ai_native.dispatch_commands(command_id),
  seq                integer NOT NULL CHECK (seq BETWEEN 1 AND 64),
  run_id             text NOT NULL CHECK (run_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'),
  native_status      text NOT NULL CHECK (char_length(native_status) BETWEEN 1 AND 40),
  terminal           boolean NOT NULL,
  source             text NOT NULL CHECK (source IN ('COMMAND_READ')),
  observed_at_utc_ms bigint NOT NULL CHECK (observed_at_utc_ms BETWEEN 0 AND 9007199254740991),
  CONSTRAINT run_status_observations_status_shape_check CHECK (native_status !~ '[[:cntrl:]]'),
  CONSTRAINT run_status_observations_seq_unique UNIQUE (command_id, seq)
);
CREATE INDEX ai_native_run_status_observations_command_idx
  ON ai_native.run_status_observations (command_id, seq DESC);

-- Target guards: a cancel request names an attempt of its analysis in its workspace; an observation names a command of its workspace and
-- follows the previous observation of the same command (gapless; 23505 like the unique key).
CREATE FUNCTION ai_native.worker_runtime_target_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'analysis_cancel_requests' THEN
    IF NOT EXISTS (
      SELECT 1 FROM ai_native.analyses a JOIN ai_native.analysis_attempts s ON s.analysis_id = a.analysis_id AND s.seq = 1
       WHERE a.analysis_id = NEW.analysis_id AND a.workspace_id = NEW.workspace_id AND s.attempt_id = NEW.attempt_id
    ) THEN
      RAISE EXCEPTION 'ai_native.analysis_cancel_requests name an attempt of its analysis in its workspace' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM ai_native.dispatch_commands c WHERE c.command_id = NEW.command_id AND c.workspace_id = NEW.workspace_id) THEN
    RAISE EXCEPTION 'ai_native.run_status_observations name a command of its workspace' USING ERRCODE = '23514';
  END IF;
  IF NEW.seq > 1 AND NOT EXISTS (
    SELECT 1 FROM ai_native.run_status_observations o WHERE o.command_id = NEW.command_id AND o.seq = NEW.seq - 1
  ) THEN
    RAISE EXCEPTION 'ai_native.run_status_observations seq follows the previous observation' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ai_native_analysis_cancel_requests_target_guard BEFORE INSERT ON ai_native.analysis_cancel_requests
FOR EACH ROW EXECUTE FUNCTION ai_native.worker_runtime_target_guard();
CREATE TRIGGER ai_native_run_status_observations_target_guard BEFORE INSERT ON ai_native.run_status_observations
FOR EACH ROW EXECUTE FUNCTION ai_native.worker_runtime_target_guard();

-- ------------------------------------------------ append-only guards (55000)
CREATE TRIGGER ai_native_analysis_cancel_requests_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.analysis_cancel_requests
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_run_status_observations_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.run_status_observations
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.worker_runtime_target_guard() FROM PUBLIC;

REVOKE ALL ON ai_native.analysis_cancel_requests, ai_native.run_status_observations FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.analysis_cancel_requests, ai_native.run_status_observations TO portal_research_runtime;

COMMENT ON COLUMN ai_native.artifact_manifests.rows_dropped IS
  'Rows the output cap cut from a truncated artifact (F14-01); NULL when the worker did not count, never on NOT_PERSISTED.';
COMMENT ON TABLE ai_native.analysis_cancel_requests IS
  'Durable cancel request of an analysis attempt (F14-04): read by every runner that holds the attempt; the request, never the outcome.';
COMMENT ON TABLE ai_native.run_status_observations IS
  'Projection of the upstream run status a command read observed (F14-05): verbatim, one row per change, never run authority.';

-- Down migration deliberately retains the column, the requests and the observations.
SELECT 1;
