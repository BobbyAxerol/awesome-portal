-- AI Native Loop S11-B5 · the consented continuation of a finite approved
-- batch (BR-76; S11_COMMON DX-300, DX-301; addendum A: §6.3; status
-- PROPOSED).
--
-- Additive to migrations 145–158; no earlier object, CHECK or trigger is
-- touched.  `batch_continuations` keeps the approving person's START (consent
-- to dispatch the remaining EXECUTE nodes of one approval one at a time,
-- without a click, while the dispatch flag, the approval, the plan head, the
-- dispatch control and the run budget hold) and STOP rows, append-only with
-- a gapless seq per experiment.  The continuation state (ACTIVE / HELD /
-- STOPPED / DONE) is derived on read from these rows, the head approval, its
-- revocation, the dispatch controls and the node states; it is never stored.
-- A row never dispatches anything: every step is a user-session request
-- through route 12, which re-checks the continuation under the experiment
-- lock (DX-304), and the canonical client intent of each node is unchanged.
--
-- Constraint names (DX-192): inline column CHECKs keep the PostgreSQL names
-- `<table>_<column>_check`; every table CHECK and unique key is named by its
-- purpose.  `*_utc_ms` columns are bigint epoch milliseconds.  Runtime access
-- goes through the existing NOLOGIN `portal_research_runtime` role: SELECT
-- and INSERT only.

CREATE TABLE ai_native.batch_continuations (
  continuation_id  text PRIMARY KEY CHECK (continuation_id ~ '^bcn_[a-z2-7]{20}$'),
  workspace_id     text NOT NULL REFERENCES public.workspaces(workspace_id),
  experiment_id    text NOT NULL REFERENCES ai_native.experiments(experiment_id),
  approval_id      text NOT NULL REFERENCES ai_native.approvals(approval_id),
  plan_revision_id text NOT NULL REFERENCES ai_native.plan_revisions(plan_revision_id),
  seq              integer NOT NULL CHECK (seq >= 1),
  action           text NOT NULL CHECK (action IN ('START', 'STOP')),
  reason_code      text CHECK (reason_code IS NULL OR reason_code ~ '^[A-Z][A-Z0-9_]{2,159}$'),
  actor_user_id    text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  at_utc_ms        bigint NOT NULL CHECK (at_utc_ms BETWEEN 0 AND 9007199254740991),
  CONSTRAINT batch_continuations_reason_shape_check CHECK ((action = 'START') = (reason_code IS NULL)),
  CONSTRAINT batch_continuations_seq_unique UNIQUE (experiment_id, seq)
);
CREATE INDEX ai_native_batch_continuations_approval_idx
  ON ai_native.batch_continuations (approval_id, seq DESC);

-- Target guard: the approval is of the row's experiment, plan revision and workspace; the seq follows the
-- previous row of the experiment (gapless; 23505 like the unique key).
CREATE FUNCTION ai_native.batch_continuation_target_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM ai_native.approvals a
     WHERE a.approval_id = NEW.approval_id AND a.experiment_id = NEW.experiment_id AND a.plan_revision_id = NEW.plan_revision_id
       AND a.workspace_id = NEW.workspace_id
  ) THEN
    RAISE EXCEPTION 'ai_native.batch_continuations name an approval of their experiment and plan revision' USING ERRCODE = '23514';
  END IF;
  IF NEW.seq > 1 AND NOT EXISTS (
    SELECT 1 FROM ai_native.batch_continuations c WHERE c.experiment_id = NEW.experiment_id AND c.seq = NEW.seq - 1
  ) THEN
    RAISE EXCEPTION 'ai_native.batch_continuations seq follows the previous row' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ai_native_batch_continuations_target_guard BEFORE INSERT ON ai_native.batch_continuations
FOR EACH ROW EXECUTE FUNCTION ai_native.batch_continuation_target_guard();

-- ------------------------------------------------ append-only guard (55000)
CREATE TRIGGER ai_native_batch_continuations_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.batch_continuations
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.batch_continuation_target_guard() FROM PUBLIC;

REVOKE ALL ON ai_native.batch_continuations FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.batch_continuations TO portal_research_runtime;

COMMENT ON TABLE ai_native.batch_continuations IS
  'Consented continuation of a finite approved batch (BR-76): START / STOP rows of the approving person, append-only, gapless seq; the state is derived on read and every step is a user-session request that re-checks it.';

-- Down migration deliberately retains the append-only continuation rows.
SELECT 1;
