-- AI Native Loop S12-P2A · durable batch continuation runner, task controls
-- (PAUSE / RESUME / STEER), explicit interaction cancel (A2 §9.6, §12.2;
-- QF-04-14, QF-SH-06..08, QF-SH-13; status PROPOSED).
--
-- Additive to migrations 145–170; targets the `ai_native` schema only.
--
-- 1. `ai_native.interactions`: the 169 status CHECK (`interactions_status_v2_check`)
--    gives way to `interactions_status_v3_check`, which admits every value it
--    admitted plus CANCELLED (no existing row can fail it); two nullable
--    columns `cancelled_at` / `cancelled_by`, set exactly on a CANCELLED card
--    (`interactions_cancel_shape_check`; every existing row has both NULL).
--    A cancel records no answer and grants nothing.
-- 2. `ai_native.checkpoints`: the 145 inline kind CHECK gives way to
--    `checkpoints_kind_v2_check`, which adds CONTROL (a PAUSE request, a step
--    held at a safe point, a RESUME, a STEER note record).
-- 3. `ai_native.task_steer_notes`: a person's STEER note of a task; no side
--    effect of its own.  The next model attempt compiled in the session takes
--    the pending notes as a context block and records its attempt id
--    (`delivered_attempt_id` / `delivered_at_utc_ms`, set once, together).
-- 4. `ai_native.batch_runner_instances`: one row per runner process start
--    (`bri_…`) with its heartbeat; presence is read from the newest heartbeat.
-- 5. `ai_native.batch_runner_leases`: one row per experiment the runner has
--    stepped; a claim takes the row only when its lease expired and bumps the
--    fencing token; the dispatch claim transaction re-reads the row FOR UPDATE
--    under the experiment lock, so a runner whose lease was taken never
--    mints or leases a command.  The row also keeps the last step outcome.
--
-- Constraint names (DX-192): inline column CHECKs keep the PostgreSQL names
-- `<table>_<column>_check`; every table CHECK is named by its purpose.
-- `*_utc_ms` columns are bigint epoch milliseconds.  Runtime access goes
-- through the existing NOLOGIN `portal_research_runtime` role.

-- ------------------------------------------------------------ 1. interactions
ALTER TABLE ai_native.interactions DROP CONSTRAINT IF EXISTS interactions_status_v2_check;
ALTER TABLE ai_native.interactions ADD CONSTRAINT interactions_status_v3_check
  CHECK (status IN ('AWAITING_USER', 'ANSWERED', 'SKIPPED', 'SUPERSEDED', 'EXPIRED', 'CANCELLED'));

ALTER TABLE ai_native.interactions ADD COLUMN cancelled_at timestamptz;
ALTER TABLE ai_native.interactions ADD COLUMN cancelled_by text CHECK (cancelled_by IS NULL OR char_length(cancelled_by) BETWEEN 1 AND 256);
-- Set exactly on a CANCELLED card, both together.
ALTER TABLE ai_native.interactions ADD CONSTRAINT interactions_cancel_shape_check
  CHECK ((status = 'CANCELLED') = (cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL) AND (cancelled_at IS NULL) = (cancelled_by IS NULL));

GRANT UPDATE (cancelled_at, cancelled_by) ON ai_native.interactions TO portal_research_runtime;

-- ------------------------------------------------------------- 2. checkpoints
ALTER TABLE ai_native.checkpoints DROP CONSTRAINT IF EXISTS checkpoints_kind_check;
ALTER TABLE ai_native.checkpoints ADD CONSTRAINT checkpoints_kind_v2_check
  CHECK (kind IN ('TOOL_REQUEST', 'TOOL_RESULT', 'INTERACTION', 'STOP', 'COMPACTION', 'CONTROL'));

-- -------------------------------------------------------- 3. task steer notes
CREATE TABLE ai_native.task_steer_notes (
  steer_id             text PRIMARY KEY CHECK (steer_id ~ '^stn_[a-z2-7]{20}$'),
  session_id           text NOT NULL REFERENCES ai_native.sessions(session_id),
  task_id              text NOT NULL REFERENCES ai_native.tasks(task_id),
  note                 text NOT NULL CHECK (char_length(note) BETWEEN 1 AND 2000),
  note_digest          text NOT NULL CHECK (note_digest ~ '^sha256:[0-9a-f]{64}$'),
  actor_user_id        text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  created_at_utc_ms    bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  delivered_attempt_id text REFERENCES ai_native.turn_attempts(attempt_id),
  delivered_at_utc_ms  bigint CHECK (delivered_at_utc_ms IS NULL OR delivered_at_utc_ms BETWEEN 0 AND 9007199254740991),
  CONSTRAINT task_steer_notes_delivery_shape_check CHECK ((delivered_attempt_id IS NULL) = (delivered_at_utc_ms IS NULL))
);
CREATE INDEX ai_native_task_steer_notes_pending_idx
  ON ai_native.task_steer_notes (session_id, created_at_utc_ms, steer_id) WHERE delivered_attempt_id IS NULL;

-- A delivered note is never re-delivered or edited (only the two delivery columns move, once).
CREATE FUNCTION ai_native.task_steer_note_delivery_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.delivered_attempt_id IS NOT NULL
     OR NEW.steer_id IS DISTINCT FROM OLD.steer_id OR NEW.session_id IS DISTINCT FROM OLD.session_id
     OR NEW.task_id IS DISTINCT FROM OLD.task_id OR NEW.note IS DISTINCT FROM OLD.note
     OR NEW.note_digest IS DISTINCT FROM OLD.note_digest OR NEW.actor_user_id IS DISTINCT FROM OLD.actor_user_id
     OR NEW.created_at_utc_ms IS DISTINCT FROM OLD.created_at_utc_ms THEN
    RAISE EXCEPTION 'ai_native.task_steer_notes are delivered once and never edited' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ai_native_task_steer_notes_delivery_guard BEFORE UPDATE ON ai_native.task_steer_notes
FOR EACH ROW EXECUTE FUNCTION ai_native.task_steer_note_delivery_guard();
CREATE TRIGGER ai_native_task_steer_notes_no_delete BEFORE DELETE ON ai_native.task_steer_notes
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.task_steer_note_delivery_guard() FROM PUBLIC;
REVOKE ALL ON ai_native.task_steer_notes FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.task_steer_notes TO portal_research_runtime;
GRANT UPDATE (delivered_attempt_id, delivered_at_utc_ms) ON ai_native.task_steer_notes TO portal_research_runtime;

-- --------------------------------------------------- 4. batch runner instances
CREATE TABLE ai_native.batch_runner_instances (
  runner_id           text PRIMARY KEY CHECK (runner_id ~ '^bri_[a-z2-7]{20}$'),
  started_at_utc_ms   bigint NOT NULL CHECK (started_at_utc_ms BETWEEN 0 AND 9007199254740991),
  heartbeat_at_utc_ms bigint NOT NULL CHECK (heartbeat_at_utc_ms BETWEEN 0 AND 9007199254740991),
  stopped_at_utc_ms   bigint CHECK (stopped_at_utc_ms IS NULL OR stopped_at_utc_ms BETWEEN 0 AND 9007199254740991),
  CONSTRAINT batch_runner_instances_heartbeat_order_check CHECK (heartbeat_at_utc_ms >= started_at_utc_ms)
);
CREATE INDEX ai_native_batch_runner_instances_heartbeat_idx ON ai_native.batch_runner_instances (heartbeat_at_utc_ms DESC);

REVOKE ALL ON ai_native.batch_runner_instances FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.batch_runner_instances TO portal_research_runtime;
GRANT UPDATE (heartbeat_at_utc_ms, stopped_at_utc_ms) ON ai_native.batch_runner_instances TO portal_research_runtime;

-- ------------------------------------------------------ 5. batch runner leases
CREATE TABLE ai_native.batch_runner_leases (
  experiment_id           text PRIMARY KEY REFERENCES ai_native.experiments(experiment_id),
  workspace_id            text NOT NULL REFERENCES public.workspaces(workspace_id),
  continuation_id         text NOT NULL REFERENCES ai_native.batch_continuations(continuation_id),
  runner_id               text NOT NULL REFERENCES ai_native.batch_runner_instances(runner_id),
  fencing_token           bigint NOT NULL CHECK (fencing_token BETWEEN 1 AND 9007199254740991),
  lease_expires_at_utc_ms bigint NOT NULL CHECK (lease_expires_at_utc_ms BETWEEN 0 AND 9007199254740991),
  last_outcome            text CHECK (last_outcome IS NULL OR last_outcome IN ('STEPPED', 'REPLAYED', 'DEFERRED', 'HELD', 'STOPPED', 'DONE',
                                                                               'REFUSED', 'ACTOR_INELIGIBLE', 'LEASE_LOST')),
  last_reason_code        text CHECK (last_reason_code IS NULL OR last_reason_code ~ '^[A-Z][A-Z0-9_]{2,159}$'),
  last_node_id            text CHECK (last_node_id IS NULL OR last_node_id ~ '^nod_[a-z2-7]{20}$'),
  last_step_at_utc_ms     bigint CHECK (last_step_at_utc_ms IS NULL OR last_step_at_utc_ms BETWEEN 0 AND 9007199254740991),
  updated_at_utc_ms       bigint NOT NULL CHECK (updated_at_utc_ms BETWEEN 0 AND 9007199254740991),
  CONSTRAINT batch_runner_leases_step_shape_check CHECK ((last_outcome IS NULL) = (last_step_at_utc_ms IS NULL))
);

-- The lease names a continuation START of its experiment and workspace.
CREATE FUNCTION ai_native.batch_runner_lease_target_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM ai_native.batch_continuations c
     WHERE c.continuation_id = NEW.continuation_id AND c.experiment_id = NEW.experiment_id AND c.workspace_id = NEW.workspace_id
       AND c.action = 'START'
  ) THEN
    RAISE EXCEPTION 'ai_native.batch_runner_leases name a continuation START of their experiment' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.fencing_token < OLD.fencing_token THEN
    RAISE EXCEPTION 'ai_native.batch_runner_leases fencing token never goes backwards' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ai_native_batch_runner_leases_target_guard BEFORE INSERT OR UPDATE ON ai_native.batch_runner_leases
FOR EACH ROW EXECUTE FUNCTION ai_native.batch_runner_lease_target_guard();
CREATE TRIGGER ai_native_batch_runner_leases_no_delete BEFORE DELETE ON ai_native.batch_runner_leases
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.batch_runner_lease_target_guard() FROM PUBLIC;
REVOKE ALL ON ai_native.batch_runner_leases FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.batch_runner_leases TO portal_research_runtime;
GRANT UPDATE (continuation_id, runner_id, fencing_token, lease_expires_at_utc_ms, last_outcome, last_reason_code, last_node_id,
              last_step_at_utc_ms, updated_at_utc_ms) ON ai_native.batch_runner_leases TO portal_research_runtime;

COMMENT ON TABLE ai_native.task_steer_notes IS
  'S12-P2A: a person''s STEER note of a task (no side effect); delivered once to the next model attempt of the session as a context block.';
COMMENT ON TABLE ai_native.batch_runner_instances IS
  'S12-P2A: one row per batch continuation runner process start with its heartbeat (runner presence is read from the newest heartbeat).';
COMMENT ON TABLE ai_native.batch_runner_leases IS
  'S12-P2A: per-experiment lease + fencing token of the batch continuation runner and its last step outcome; the dispatch claim re-reads it under the experiment lock.';

-- Down migration deliberately retains the widened CHECKs, the cancel columns, the notes, the runner rows and the leases.
SELECT 1;
