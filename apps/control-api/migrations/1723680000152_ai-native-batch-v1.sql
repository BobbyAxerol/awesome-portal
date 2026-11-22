-- AI Native Loop ANX-06 · mini batch: batch plan nodes (configs x window
-- sets) with a disposition and a dispatch order, declared exact reuse with
-- append-only verification receipts, experiment dispatch controls (pause /
-- resume), approval revocations, AI-side dispatch pacing receipts and run
-- cancel receipts (S6_COMMON DX-166…DX-190; guide v1.1 G:887-916,
-- G:1335-1359; status PROPOSED).
--
-- Additive to migrations 145–151.  The four 151 CHECKs that pinned a single
-- probe node are widened by drop + add (their generated names are read from
-- the catalog by definition, never assumed): node_key `probe` or
-- `<config_key>.<window_key>`, operation NEW_QUANTBT_RUN or REUSE_RUN, one to
-- nine approved node ids, and the BATCH_SEE_COMPARISONS absence reason.  The
-- agent-writes-DRAFT-only CHECK (`author = 'USER' OR compilation_status =
-- 'DRAFT'`) is kept.  A plan node gains its batch facts, all immutable:
-- disposition EXECUTE / REUSE / CARRIED / SKIPPED, dispatch order, the
-- reused run, the node whose command a CARRIED node keeps, the skip reason
-- and the run a deliberate rerun repeats.  A command is minted only for an
-- EXECUTE node (trigger), so a CARRIED or REUSE node can never be dispatched
-- again (G:962).  Comparisons, the stop policy and interpretation limits are
-- derived from the stored nodes on read and are not stored.
--
-- Every new table is append-only.  No credential, Portal user object, metric
-- or upstream id that AI Native mints is stored: run ids and upstream cancel
-- bodies are verbatim.  No foreign key into research.*.  All *_utc_ms
-- columns are bigint epoch milliseconds.  Runtime access goes through the
-- existing NOLOGIN `portal_research_runtime` role: SELECT and INSERT only.

-- ------------------------------------------------- widen the 151 CHECKs (DX-166)
DO $$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT c.conname, c.conrelid::regclass::text AS relation
      FROM pg_constraint c
     WHERE c.contype = 'c'
       AND ((c.conrelid = 'ai_native.plan_nodes'::regclass
             AND (pg_get_constraintdef(c.oid) LIKE '%node_key = ''probe''%' OR pg_get_constraintdef(c.oid) LIKE '%operation = ''NEW_QUANTBT_RUN''%'))
         OR (c.conrelid = 'ai_native.approvals'::regclass AND pg_get_constraintdef(c.oid) LIKE '%jsonb_array_length(node_ids)%')
         OR (c.conrelid = 'ai_native.plan_revisions'::regclass AND pg_get_constraintdef(c.oid) LIKE '%comparability_absence_reason%'))
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', item.relation, item.conname);
  END LOOP;
END;
$$;

ALTER TABLE ai_native.plan_nodes ADD CONSTRAINT plan_nodes_node_key_check
  CHECK (node_key = 'probe' OR node_key ~ '^[a-z][a-z0-9_]{0,31}\.[a-z][a-z0-9_]{0,31}$');
ALTER TABLE ai_native.plan_nodes ADD CONSTRAINT plan_nodes_operation_check
  CHECK (operation IN ('NEW_QUANTBT_RUN', 'REUSE_RUN'));
ALTER TABLE ai_native.approvals ADD CONSTRAINT approvals_node_ids_check
  CHECK (jsonb_typeof(node_ids) = 'array' AND jsonb_array_length(node_ids) BETWEEN 1 AND 9);
ALTER TABLE ai_native.plan_revisions ADD CONSTRAINT plan_revisions_comparability_absence_reason_check
  CHECK (comparability_absence_reason IS NULL OR comparability_absence_reason IN ('SINGLE_NODE_NO_COMPARATOR', 'BATCH_SEE_COMPARISONS'));

-- -------------------------------------------------- batch facts of a plan node
ALTER TABLE ai_native.plan_nodes
  ADD COLUMN config_key text CHECK (config_key IS NULL OR config_key ~ '^[a-z][a-z0-9_]{0,31}$'),
  ADD COLUMN window_key text CHECK (window_key IS NULL OR window_key ~ '^[a-z][a-z0-9_]{0,31}$'),
  ADD COLUMN disposition text NOT NULL DEFAULT 'EXECUTE' CHECK (disposition IN ('EXECUTE', 'REUSE', 'CARRIED', 'SKIPPED')),
  ADD COLUMN dispatch_order integer NOT NULL DEFAULT 1 CHECK (dispatch_order BETWEEN 1 AND 64),
  ADD COLUMN reuse_run_id text CHECK (reuse_run_id IS NULL OR reuse_run_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'),
  ADD COLUMN carried_from_node_id text REFERENCES ai_native.plan_nodes(node_id),
  ADD COLUMN skip_reason text CHECK (skip_reason IS NULL OR char_length(skip_reason) BETWEEN 1 AND 160),
  ADD COLUMN deliberate_rerun_of_run_id text CHECK (deliberate_rerun_of_run_id IS NULL OR deliberate_rerun_of_run_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$');
-- Coherence (DX-167): a batch node key spells its config and window keys; REUSE ⇔ REUSE_RUN ⇔ a reused run;
-- CARRIED ⇔ the node owning its command; SKIPPED ⇔ a skip reason; only an EXECUTE node can be a deliberate rerun.
ALTER TABLE ai_native.plan_nodes ADD CONSTRAINT plan_nodes_batch_keys_check
  CHECK ((config_key IS NULL) = (window_key IS NULL)
         AND (config_key IS NULL OR node_key = config_key || '.' || window_key)
         AND (config_key IS NOT NULL OR node_key = 'probe'));
ALTER TABLE ai_native.plan_nodes ADD CONSTRAINT plan_nodes_disposition_shape_check
  CHECK ((disposition = 'REUSE') = (operation = 'REUSE_RUN')
         AND (disposition = 'REUSE') = (reuse_run_id IS NOT NULL)
         AND (disposition = 'CARRIED') = (carried_from_node_id IS NOT NULL)
         AND (disposition = 'SKIPPED') = (skip_reason IS NOT NULL)
         AND (deliberate_rerun_of_run_id IS NULL OR disposition = 'EXECUTE'));
CREATE UNIQUE INDEX ai_native_plan_nodes_dispatch_order_idx ON ai_native.plan_nodes (plan_revision_id, dispatch_order);
CREATE INDEX ai_native_plan_nodes_carried_idx ON ai_native.plan_nodes (carried_from_node_id) WHERE carried_from_node_id IS NOT NULL;

-- --------------------------------------------------------- reuse verifications
-- DX-170: one append-only receipt per check (compile, and again before the
-- approve transaction); the run authority's fields verbatim; basis
-- REQUESTED_SPEC_DIGEST, snapshot not re-resolved (BR-72).
CREATE TABLE ai_native.reuse_verifications (
  verification_id               text PRIMARY KEY CHECK (verification_id ~ '^ruv_[a-z2-7]{20}$'),
  workspace_id                  text NOT NULL REFERENCES public.workspaces(workspace_id),
  experiment_id                 text NOT NULL REFERENCES ai_native.experiments(experiment_id),
  plan_revision_id              text NOT NULL REFERENCES ai_native.plan_revisions(plan_revision_id),
  node_key                      text NOT NULL CHECK (node_key ~ '^[a-z][a-z0-9_]{0,31}\.[a-z][a-z0-9_]{0,31}$'),
  run_id                        text NOT NULL CHECK (run_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'),
  expected_requested_spec_digest text NOT NULL CHECK (expected_requested_spec_digest ~ '^[0-9a-f]{64}$'),
  expected_alpha_version_id     text NOT NULL CHECK (char_length(expected_alpha_version_id) BETWEEN 1 AND 191),
  outcome                       text NOT NULL CHECK (outcome IN ('VERIFIED', 'NOT_EXACT', 'NOT_COMPLETED', 'NOT_READABLE', 'NOT_VERIFIED_FIXTURE')),
  basis                         text NOT NULL CHECK (basis = 'REQUESTED_SPEC_DIGEST'),
  native                        jsonb NOT NULL CHECK (jsonb_typeof(native) = 'object' AND octet_length(native::text) <= 4096),
  checked_on                    text NOT NULL CHECK (checked_on IN ('COMPILE', 'APPROVE')),
  actor_user_id                 text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  checked_at_utc_ms             bigint NOT NULL CHECK (checked_at_utc_ms BETWEEN 0 AND 9007199254740991)
);
CREATE INDEX ai_native_reuse_verifications_run_idx
  ON ai_native.reuse_verifications (workspace_id, run_id, expected_requested_spec_digest, checked_at_utc_ms DESC);

-- --------------------------------------------------------- experiment controls
-- DX-178: pause / resume new dispatch; append-only with a gapless seq per experiment.
CREATE TABLE ai_native.experiment_controls (
  control_id    text PRIMARY KEY CHECK (control_id ~ '^ctl_[a-z2-7]{20}$'),
  workspace_id  text NOT NULL REFERENCES public.workspaces(workspace_id),
  experiment_id text NOT NULL REFERENCES ai_native.experiments(experiment_id),
  seq           integer NOT NULL CHECK (seq >= 1),
  control       text NOT NULL CHECK (control IN ('PAUSE_DISPATCH', 'RESUME_DISPATCH')),
  reason        text CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 500),
  actor_user_id text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  at_utc_ms     bigint NOT NULL CHECK (at_utc_ms BETWEEN 0 AND 9007199254740991),
  UNIQUE (experiment_id, seq)
);

-- -------------------------------------------------------- approval revocations
-- DX-179: one revocation per approval ever; revoke is not cancel (I09).
CREATE TABLE ai_native.approval_revocations (
  revocation_id text PRIMARY KEY CHECK (revocation_id ~ '^rvk_[a-z2-7]{20}$'),
  workspace_id  text NOT NULL REFERENCES public.workspaces(workspace_id),
  approval_id   text NOT NULL UNIQUE REFERENCES ai_native.approvals(approval_id),
  actor_user_id text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  reason        text CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 500),
  at_utc_ms     bigint NOT NULL CHECK (at_utc_ms BETWEEN 0 AND 9007199254740991)
);

-- ---------------------------------------------------- dispatch pacing receipts
-- DX-172: one receipt per evaluated node of every dispatch-capable request
-- (the AI-side serial dispatch trace; never the governor, BR-74).
CREATE TABLE ai_native.dispatch_pacing_receipts (
  pacing_id        text PRIMARY KEY CHECK (pacing_id ~ '^pcr_[a-z2-7]{20}$'),
  workspace_id     text NOT NULL REFERENCES public.workspaces(workspace_id),
  experiment_id    text NOT NULL REFERENCES ai_native.experiments(experiment_id),
  plan_revision_id text NOT NULL REFERENCES ai_native.plan_revisions(plan_revision_id),
  node_id          text NOT NULL REFERENCES ai_native.plan_nodes(node_id),
  decision         text NOT NULL CHECK (decision IN ('DISPATCH', 'DEFER')),
  reason_code      text CHECK (reason_code IS NULL OR char_length(reason_code) BETWEEN 1 AND 160),
  active_limit     integer NOT NULL CHECK (active_limit BETWEEN 0 AND 64),
  active           jsonb NOT NULL CHECK (jsonb_typeof(active) = 'array' AND jsonb_array_length(active) <= 8 AND octet_length(active::text) <= 8192),
  actor_user_id    text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  at_utc_ms        bigint NOT NULL CHECK (at_utc_ms BETWEEN 0 AND 9007199254740991),
  CHECK ((decision = 'DEFER') = (reason_code IS NOT NULL))
);
CREATE INDEX ai_native_dispatch_pacing_receipts_experiment_idx ON ai_native.dispatch_pacing_receipts (experiment_id, at_utc_ms DESC);

-- --------------------------------------------------------- run cancel receipts
-- DX-180: the upstream research.progress-cancel.v1 body (or its typed refusal) verbatim; the command state never changes.
CREATE TABLE ai_native.run_cancel_receipts (
  cancel_id     text PRIMARY KEY CHECK (cancel_id ~ '^rcx_[a-z2-7]{20}$'),
  workspace_id  text NOT NULL REFERENCES public.workspaces(workspace_id),
  command_id    text NOT NULL REFERENCES ai_native.dispatch_commands(command_id),
  run_id        text NOT NULL CHECK (run_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'),
  outcome       text NOT NULL CHECK (outcome IN ('ACCEPTED', 'REFUSED')),
  native_status integer CHECK (native_status IS NULL OR native_status BETWEEN 100 AND 599),
  native_code   text CHECK (native_code IS NULL OR char_length(native_code) BETWEEN 1 AND 160),
  upstream      jsonb CHECK (upstream IS NULL OR (jsonb_typeof(upstream) = 'object' AND octet_length(upstream::text) <= 16384)),
  reason        text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 500),
  actor_user_id text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  at_utc_ms     bigint NOT NULL CHECK (at_utc_ms BETWEEN 0 AND 9007199254740991),
  CHECK ((outcome = 'ACCEPTED') = (upstream IS NOT NULL AND native_code IS NULL))
);
CREATE INDEX ai_native_run_cancel_receipts_command_idx ON ai_native.run_cancel_receipts (command_id, at_utc_ms DESC);

-- ---------------------------------------------------------------------- guards
-- Target guards of the batch tables.  Rule (DX-162): this function is shared
-- by tables with different columns and PL/pgSQL does not short-circuit, so
-- every NEW.<column> sits inside its own table-name IF branch.
CREATE FUNCTION ai_native.batch_target_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'plan_nodes' THEN
    -- A CARRIED node keeps the command of an EXECUTE node with the same key in an
    -- earlier revision of the same experiment, and that command exists (G:962).
    IF NEW.carried_from_node_id IS NOT NULL THEN
      IF NOT EXISTS (
        SELECT 1 FROM ai_native.plan_nodes origin
          JOIN ai_native.plan_revisions op ON op.plan_revision_id = origin.plan_revision_id
          JOIN ai_native.plan_revisions np ON np.plan_revision_id = NEW.plan_revision_id
          JOIN ai_native.dispatch_commands c ON c.node_id = origin.node_id
         WHERE origin.node_id = NEW.carried_from_node_id AND origin.workspace_id = NEW.workspace_id
           AND origin.node_key = NEW.node_key AND origin.disposition = 'EXECUTE'
           AND op.experiment_id = np.experiment_id AND op.seq < np.seq
      ) THEN
        RAISE EXCEPTION 'ai_native.plan_nodes carries the command of an earlier EXECUTE node of the same key' USING ERRCODE = '23514';
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'reuse_verifications' THEN
    IF NOT EXISTS (
      SELECT 1 FROM ai_native.plan_revisions p
       WHERE p.plan_revision_id = NEW.plan_revision_id AND p.experiment_id = NEW.experiment_id AND p.workspace_id = NEW.workspace_id
    ) THEN
      RAISE EXCEPTION 'ai_native.reuse_verifications must match its plan revision workspace' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'experiment_controls' THEN
    IF NOT EXISTS (SELECT 1 FROM ai_native.experiments e WHERE e.experiment_id = NEW.experiment_id AND e.workspace_id = NEW.workspace_id) THEN
      RAISE EXCEPTION 'ai_native.experiment_controls must match its experiment workspace' USING ERRCODE = '23514';
    END IF;
    IF NEW.seq > 1 AND NOT EXISTS (
      SELECT 1 FROM ai_native.experiment_controls c WHERE c.experiment_id = NEW.experiment_id AND c.seq = NEW.seq - 1
    ) THEN
      RAISE EXCEPTION 'ai_native.experiment_controls seq follows the previous control' USING ERRCODE = '23505';
    END IF;
  ELSIF TG_TABLE_NAME = 'approval_revocations' THEN
    IF NOT EXISTS (SELECT 1 FROM ai_native.approvals a WHERE a.approval_id = NEW.approval_id AND a.workspace_id = NEW.workspace_id) THEN
      RAISE EXCEPTION 'ai_native.approval_revocations must match its approval workspace' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'dispatch_pacing_receipts' THEN
    IF NOT EXISTS (
      SELECT 1 FROM ai_native.plan_nodes n JOIN ai_native.plan_revisions p ON p.plan_revision_id = n.plan_revision_id
       WHERE n.node_id = NEW.node_id AND n.plan_revision_id = NEW.plan_revision_id AND p.experiment_id = NEW.experiment_id
         AND p.workspace_id = NEW.workspace_id
    ) THEN
      RAISE EXCEPTION 'ai_native.dispatch_pacing_receipts name a node of the plan revision of its experiment' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'run_cancel_receipts' THEN
    IF NOT EXISTS (SELECT 1 FROM ai_native.dispatch_commands c WHERE c.command_id = NEW.command_id AND c.workspace_id = NEW.workspace_id) THEN
      RAISE EXCEPTION 'ai_native.run_cancel_receipts must match its command workspace' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ai_native_plan_nodes_batch_guard BEFORE INSERT ON ai_native.plan_nodes
FOR EACH ROW EXECUTE FUNCTION ai_native.batch_target_guard();
CREATE TRIGGER ai_native_reuse_verifications_target_guard BEFORE INSERT ON ai_native.reuse_verifications
FOR EACH ROW EXECUTE FUNCTION ai_native.batch_target_guard();
CREATE TRIGGER ai_native_experiment_controls_target_guard BEFORE INSERT ON ai_native.experiment_controls
FOR EACH ROW EXECUTE FUNCTION ai_native.batch_target_guard();
CREATE TRIGGER ai_native_approval_revocations_target_guard BEFORE INSERT ON ai_native.approval_revocations
FOR EACH ROW EXECUTE FUNCTION ai_native.batch_target_guard();
CREATE TRIGGER ai_native_dispatch_pacing_receipts_target_guard BEFORE INSERT ON ai_native.dispatch_pacing_receipts
FOR EACH ROW EXECUTE FUNCTION ai_native.batch_target_guard();
CREATE TRIGGER ai_native_run_cancel_receipts_target_guard BEFORE INSERT ON ai_native.run_cancel_receipts
FOR EACH ROW EXECUTE FUNCTION ai_native.batch_target_guard();

-- DX-167: a command is minted only for an EXECUTE node; a CARRIED, REUSE or SKIPPED node is never dispatched.
CREATE FUNCTION ai_native.dispatch_commands_node_executable_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM ai_native.plan_nodes n WHERE n.node_id = NEW.node_id AND n.disposition = 'EXECUTE') THEN
    RAISE EXCEPTION 'ai_native.dispatch_commands execute an EXECUTE node only' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ai_native_dispatch_commands_node_executable_guard BEFORE INSERT ON ai_native.dispatch_commands
FOR EACH ROW EXECUTE FUNCTION ai_native.dispatch_commands_node_executable_guard();

-- Append-only guards (same function as migration 145) on every new table.
CREATE TRIGGER ai_native_reuse_verifications_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.reuse_verifications
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_experiment_controls_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.experiment_controls
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_approval_revocations_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.approval_revocations
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_dispatch_pacing_receipts_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.dispatch_pacing_receipts
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_run_cancel_receipts_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.run_cancel_receipts
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.batch_target_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION ai_native.dispatch_commands_node_executable_guard() FROM PUBLIC;

REVOKE ALL ON ai_native.reuse_verifications, ai_native.experiment_controls, ai_native.approval_revocations, ai_native.dispatch_pacing_receipts,
  ai_native.run_cancel_receipts FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.reuse_verifications, ai_native.experiment_controls, ai_native.approval_revocations, ai_native.dispatch_pacing_receipts,
  ai_native.run_cancel_receipts TO portal_research_runtime;

COMMENT ON TABLE ai_native.reuse_verifications IS
  'Declared exact reuse checks (DX-170): requested-spec digest + alpha version + COMPLETED, native fields verbatim; basis REQUESTED_SPEC_DIGEST, snapshot not re-resolved (BR-72).';
COMMENT ON TABLE ai_native.experiment_controls IS
  'Pause / resume new dispatch of an experiment (DX-178): append-only, gapless seq; never cancels a run.';
COMMENT ON TABLE ai_native.approval_revocations IS
  'Approval revocations (DX-179): one per approval; never-sent commands stop, admitted runs continue; not cancel.';
COMMENT ON TABLE ai_native.dispatch_pacing_receipts IS
  'AI-side pacing decisions (DX-172): one per evaluated node with the active runs observed; never the governor, no fairness claim (BR-74).';
COMMENT ON TABLE ai_native.run_cancel_receipts IS
  'In-04 run cancel receipts (DX-180): upstream body or typed refusal verbatim; the command state never changes.';

-- Down migration deliberately retains the append-only batch records and the widened CHECKs.
SELECT 1;
