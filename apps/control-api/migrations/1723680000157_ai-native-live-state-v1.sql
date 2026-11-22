-- AI Native Loop S10-B1 · live state and control: the creation order of a
-- reuse check (F9-03) and the persisted view-context selection (BR-78)
-- (S10_COMMON DX-291; status PROPOSED).
--
-- Additive to migrations 145–156; no earlier object, CHECK or trigger is
-- touched.  `reuse_verification_order` is a side table of
-- `reuse_verifications` (migration 152, untouched): one row per check,
-- written in the same transaction, whose identity column gives the order of
-- creation, so two checks of one run and digest in the same millisecond
-- resolve by creation order instead of by the random verification id.  A
-- check written before this migration has no order row (read NULLS LAST,
-- then by id, as before).
--
-- `view_selections` keeps the experiment / node a user selected in one view
-- context of a session (append-only, gapless seq per session and view
-- context; both ids null = cleared).  Written only by the user's selection
-- call behind FEATURE_AI_NATIVE_CONTEXT_V1; read by the snapshot of that view
-- context and, as UI_SELECTION refs only, by the agent context.  A node is
-- selected inside its experiment (trigger).
--
-- Constraint names (DX-192): inline column CHECKs keep the PostgreSQL names
-- `<table>_<column>_check`; every table CHECK and unique key is named by its
-- purpose.  `*_utc_ms` columns are bigint epoch milliseconds.  Runtime access
-- goes through the existing NOLOGIN `portal_research_runtime` role: SELECT
-- and INSERT only (the identity needs no sequence grant).

-- ------------------------------------------------ reuse check order (F9-03)
CREATE TABLE ai_native.reuse_verification_order (
  verification_id text PRIMARY KEY REFERENCES ai_native.reuse_verifications(verification_id),
  created_seq     bigint GENERATED ALWAYS AS IDENTITY,
  CONSTRAINT reuse_verification_order_seq_unique UNIQUE (created_seq)
);

-- ---------------------------------------------- view-context selections (BR-78)
CREATE TABLE ai_native.view_selections (
  selection_id      text PRIMARY KEY CHECK (selection_id ~ '^vsl_[a-z2-7]{20}$'),
  workspace_id      text NOT NULL REFERENCES public.workspaces(workspace_id),
  session_id        text NOT NULL REFERENCES ai_native.sessions(session_id),
  view_context_id   text NOT NULL CHECK (view_context_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'),
  seq               integer NOT NULL CHECK (seq >= 1),
  experiment_id     text REFERENCES ai_native.experiments(experiment_id),
  node_id           text REFERENCES ai_native.plan_nodes(node_id),
  actor_user_id     text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  created_at_utc_ms bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  CONSTRAINT view_selections_node_shape_check CHECK (node_id IS NULL OR experiment_id IS NOT NULL),
  CONSTRAINT view_selections_seq_unique UNIQUE (session_id, view_context_id, seq)
);
CREATE INDEX ai_native_view_selections_session_idx
  ON ai_native.view_selections (session_id, created_at_utc_ms DESC);

-- Target guard: the session, experiment and node are of the row's workspace; the experiment is the session's; the node is the experiment's;
-- the seq follows the previous selection of the same view context (gapless; 23505 like the unique key).
CREATE FUNCTION ai_native.view_selections_target_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM ai_native.sessions s WHERE s.session_id = NEW.session_id AND s.workspace_id = NEW.workspace_id) THEN
    RAISE EXCEPTION 'ai_native.view_selections must match its session workspace' USING ERRCODE = '23514';
  END IF;
  IF NEW.experiment_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM ai_native.experiments e
     WHERE e.experiment_id = NEW.experiment_id AND e.workspace_id = NEW.workspace_id AND e.session_id = NEW.session_id
  ) THEN
    RAISE EXCEPTION 'ai_native.view_selections select an experiment of its session' USING ERRCODE = '23514';
  END IF;
  IF NEW.node_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM ai_native.plan_nodes n JOIN ai_native.plan_revisions p ON p.plan_revision_id = n.plan_revision_id
     WHERE n.node_id = NEW.node_id AND p.experiment_id = NEW.experiment_id AND p.workspace_id = NEW.workspace_id
  ) THEN
    RAISE EXCEPTION 'ai_native.view_selections select a node of the selected experiment' USING ERRCODE = '23514';
  END IF;
  IF NEW.seq > 1 AND NOT EXISTS (
    SELECT 1 FROM ai_native.view_selections v
     WHERE v.session_id = NEW.session_id AND v.view_context_id = NEW.view_context_id AND v.seq = NEW.seq - 1
  ) THEN
    RAISE EXCEPTION 'ai_native.view_selections seq follows the previous selection' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ai_native_view_selections_target_guard BEFORE INSERT ON ai_native.view_selections
FOR EACH ROW EXECUTE FUNCTION ai_native.view_selections_target_guard();

-- ------------------------------------------------ append-only guards (55000)
CREATE TRIGGER ai_native_reuse_verification_order_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.reuse_verification_order
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_view_selections_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.view_selections
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.view_selections_target_guard() FROM PUBLIC;

REVOKE ALL ON ai_native.reuse_verification_order, ai_native.view_selections FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.reuse_verification_order, ai_native.view_selections TO portal_research_runtime;

COMMENT ON TABLE ai_native.reuse_verification_order IS
  'Creation order of each reuse check (F9-03): a same-millisecond tie of one run and digest follows created_seq, never the random verification id.';
COMMENT ON TABLE ai_native.view_selections IS
  'Persisted view-context selection (BR-78): the experiment / node a user selected in one view context of a session; append-only, gapless seq; read by the snapshot and, scope only, by the agent context.';

-- Down migration deliberately retains the append-only order rows and selections.
SELECT 1;
