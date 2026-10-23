-- AI Native Loop ANX-05 · experiments, immutable plan revisions and nodes,
-- digest-bound approvals, dispatch commands with lease + fencing token, the
-- command state log, dispatch attempts and their outcomes, and reconcile
-- receipts (S5_COMMON DX-139…DX-151; guide v1.1 G:682-711, G:910-962;
-- status PROPOSED).
--
-- Additive to migrations 145–150.  An experiment is a container; its head
-- plan revision is the highest seq (derived, never stored), so experiments
-- need no UPDATE.  A plan revision is immutable: the probe spec, the compile
-- output (manifest, missing, refusals, comparability, budget), its
-- compilation status (DRAFT / INCOMPLETE / READY_TO_APPROVE; SUPERSEDED and
-- CLOSED are derived at read time) and, for READY_TO_APPROVE only, the
-- execution manifest digest.  `UNIQUE(experiment_id, seq)` plus the
-- parent-is-previous-head guard make two concurrent compiles unable to both
-- win (compare-and-set, DX-142).  One approval per plan revision ever
-- (`UNIQUE(plan_revision_id)`, natural dedupe of a double click, UXB-T041),
-- bound to the READY revision's digest.  One dispatch command per node
-- (`UNIQUE(node_id)`) with a stable `client_intent_id = ainl.<command_id>`,
-- unique per workspace like the upstream intent key; its only mutable
-- columns are the lease owner, the lease expiry and the fencing token (CAS,
-- G:707-711), and the token never goes back.  The command state log,
-- attempts, outcomes and reconcile receipts are append-only; a run id is
-- written at most once per command and never for two commands of a
-- workspace (DX-150: a run is linked only from an upstream 202).
--
-- These tables hold no credential, no Portal user object, no preflight body
-- beyond the token, no metric and no upstream id that AI Native mints:
-- `rpft_…` and `rrun_…` are stored verbatim as upstream returned them, and
-- upstream `ratt_` / `rjob_` / `rcmd_` are never stored.  No foreign key
-- into `research.*`.  All `*_utc_ms` columns are bigint epoch milliseconds.
--
-- Runtime access goes through the existing NOLOGIN `portal_research_runtime`
-- role (no new role, DX-20): SELECT and INSERT everywhere, UPDATE only of
-- the three lease columns of `dispatch_commands`, never DELETE.

-- ---------------------------------------------------------------- experiments

CREATE TABLE ai_native.experiments (
  experiment_id      text PRIMARY KEY CHECK (experiment_id ~ '^xpt_[a-z2-7]{20}$'),
  workspace_id       text NOT NULL REFERENCES public.workspaces(workspace_id),
  owner_user_id      text NOT NULL CHECK (char_length(owner_user_id) BETWEEN 1 AND 256),
  session_id         text REFERENCES ai_native.sessions(session_id),
  question           text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 2000),
  hypothesis         text CHECK (hypothesis IS NULL OR char_length(hypothesis) BETWEEN 1 AND 2000),
  origin             text NOT NULL CHECK (origin IN ('USER', 'AGENT')),
  created_by_task_id text CHECK (created_by_task_id IS NULL OR created_by_task_id ~ '^tsk_[a-z2-7]{20}$'),
  created_by_turn_id text CHECK (created_by_turn_id IS NULL OR created_by_turn_id ~ '^trn_[a-z2-7]{20}$'),
  created_at_utc_ms  bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  CHECK ((origin = 'AGENT') = (created_by_task_id IS NOT NULL AND created_by_turn_id IS NOT NULL))
);
CREATE INDEX ai_native_experiments_workspace_idx ON ai_native.experiments (workspace_id, created_at_utc_ms DESC, experiment_id DESC);
CREATE INDEX ai_native_experiments_session_idx ON ai_native.experiments (workspace_id, session_id, created_at_utc_ms DESC, experiment_id DESC)
  WHERE session_id IS NOT NULL;

-- ------------------------------------------------------------- plan revisions

CREATE TABLE ai_native.plan_revisions (
  plan_revision_id          text PRIMARY KEY CHECK (plan_revision_id ~ '^pl_[a-z2-7]{20}$'),
  experiment_id             text NOT NULL REFERENCES ai_native.experiments(experiment_id),
  workspace_id              text NOT NULL REFERENCES public.workspaces(workspace_id),
  seq                       integer NOT NULL CHECK (seq >= 1),
  parent_plan_revision_id   text REFERENCES ai_native.plan_revisions(plan_revision_id),
  author                    text NOT NULL CHECK (author IN ('USER', 'AGENT')),
  author_user_id            text NOT NULL CHECK (char_length(author_user_id) BETWEEN 1 AND 256),
  task_id                   text CHECK (task_id IS NULL OR task_id ~ '^tsk_[a-z2-7]{20}$'),
  turn_id                   text CHECK (turn_id IS NULL OR turn_id ~ '^trn_[a-z2-7]{20}$'),
  compilation_status        text NOT NULL CHECK (compilation_status IN ('DRAFT', 'INCOMPLETE', 'READY_TO_APPROVE')),
  -- The probe input (ai_native.experiment-plan.v1 spec) as the server normalised it.
  spec                      jsonb NOT NULL CHECK (jsonb_typeof(spec) = 'object' AND octet_length(spec::text) <= 32768),
  -- The canonical object the execution manifest digest is computed from (DX-144); null before a compile.
  manifest                  jsonb CHECK (manifest IS NULL OR (jsonb_typeof(manifest) = 'object' AND octet_length(manifest::text) <= 32768)),
  missing                   jsonb NOT NULL CHECK (jsonb_typeof(missing) = 'array' AND jsonb_array_length(missing) <= 32 AND octet_length(missing::text) <= 16384),
  refusals                  jsonb NOT NULL CHECK (jsonb_typeof(refusals) = 'array' AND jsonb_array_length(refusals) <= 32 AND octet_length(refusals::text) <= 16384),
  comparability             jsonb CHECK (comparability IS NULL OR (jsonb_typeof(comparability) = 'object' AND octet_length(comparability::text) <= 16384)),
  comparability_absence_reason text CHECK (comparability_absence_reason IS NULL OR comparability_absence_reason = 'SINGLE_NODE_NO_COMPARATOR'),
  execution_manifest_digest text CHECK (execution_manifest_digest IS NULL OR execution_manifest_digest ~ '^sha256:[0-9a-f]{64}$'),
  budget                    jsonb NOT NULL CHECK (jsonb_typeof(budget) = 'object' AND octet_length(budget::text) <= 2048),
  runtime                   text NOT NULL CHECK (runtime IN ('REAL', 'FIXTURE')),
  created_at_utc_ms         bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  UNIQUE (experiment_id, seq),
  CHECK ((seq = 1) = (parent_plan_revision_id IS NULL)),
  CHECK ((author = 'AGENT') = (task_id IS NOT NULL AND turn_id IS NOT NULL)),
  -- An agent writes DRAFT plans only (BR-64, Q-07); compile is the user's `Check plan`.
  CHECK (author = 'USER' OR compilation_status = 'DRAFT'),
  CHECK ((compilation_status = 'READY_TO_APPROVE') = (execution_manifest_digest IS NOT NULL)),
  CHECK (compilation_status <> 'READY_TO_APPROVE' OR manifest IS NOT NULL),
  CHECK (compilation_status <> 'DRAFT' OR manifest IS NULL)
);
CREATE INDEX ai_native_plan_revisions_experiment_idx ON ai_native.plan_revisions (experiment_id, seq DESC);

CREATE TABLE ai_native.plan_nodes (
  node_id               text PRIMARY KEY CHECK (node_id ~ '^nod_[a-z2-7]{20}$'),
  plan_revision_id      text NOT NULL REFERENCES ai_native.plan_revisions(plan_revision_id),
  workspace_id          text NOT NULL REFERENCES public.workspaces(workspace_id),
  node_key              text NOT NULL CHECK (node_key = 'probe'),
  operation             text NOT NULL CHECK (operation = 'NEW_QUANTBT_RUN'),
  profile_id            text NOT NULL CHECK (profile_id = 'p17.imported-signal-notional.v1'),
  -- research.requested-spec.v1 verbatim as the compiler built and parsed it.
  requested_spec        jsonb NOT NULL CHECK (jsonb_typeof(requested_spec) = 'object' AND octet_length(requested_spec::text) <= 65536
                                              AND requested_spec->>'schema_version' = 'research.requested-spec.v1'),
  requested_spec_digest text NOT NULL CHECK (requested_spec_digest ~ '^[0-9a-f]{64}$'),
  node_manifest_digest  text NOT NULL CHECK (node_manifest_digest ~ '^sha256:[0-9a-f]{64}$'),
  created_at_utc_ms     bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  UNIQUE (plan_revision_id, node_key)
);

-- ------------------------------------------------------------------ approvals

CREATE TABLE ai_native.approvals (
  approval_id               text PRIMARY KEY CHECK (approval_id ~ '^apv_[a-z2-7]{20}$'),
  workspace_id              text NOT NULL REFERENCES public.workspaces(workspace_id),
  experiment_id             text NOT NULL REFERENCES ai_native.experiments(experiment_id),
  -- One approval per plan revision, ever: a second approve answers the first (UXB-T041).
  plan_revision_id          text NOT NULL UNIQUE REFERENCES ai_native.plan_revisions(plan_revision_id),
  execution_manifest_digest text NOT NULL CHECK (execution_manifest_digest ~ '^sha256:[0-9a-f]{64}$'),
  node_ids                  jsonb NOT NULL CHECK (jsonb_typeof(node_ids) = 'array' AND jsonb_array_length(node_ids) BETWEEN 1 AND 1),
  actor_user_id             text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  session_id                text REFERENCES ai_native.sessions(session_id),
  budget                    jsonb NOT NULL CHECK (jsonb_typeof(budget) = 'object' AND octet_length(budget::text) <= 2048),
  consent                   jsonb NOT NULL CHECK (consent = '{"execute_exact_plan": true, "automatic_new_experiment": false, "new_provider_egress": false}'::jsonb),
  policy_version            text NOT NULL CHECK (policy_version = 'ai_native.approval-policy.v1'),
  issued_at_utc_ms          bigint NOT NULL CHECK (issued_at_utc_ms BETWEEN 0 AND 9007199254740991),
  expires_at_utc_ms         bigint NOT NULL CHECK (expires_at_utc_ms BETWEEN 0 AND 9007199254740991),
  CHECK (expires_at_utc_ms > issued_at_utc_ms)
);
CREATE INDEX ai_native_approvals_session_idx ON ai_native.approvals (workspace_id, session_id) WHERE session_id IS NOT NULL;
CREATE INDEX ai_native_approvals_experiment_idx ON ai_native.approvals (experiment_id, issued_at_utc_ms DESC);

-- ------------------------------------------------------------ dispatch commands

CREATE TABLE ai_native.dispatch_commands (
  command_id               text PRIMARY KEY CHECK (command_id ~ '^cmd_[a-z2-7]{20}$'),
  workspace_id             text NOT NULL REFERENCES public.workspaces(workspace_id),
  approval_id              text NOT NULL REFERENCES ai_native.approvals(approval_id),
  node_id                  text NOT NULL UNIQUE REFERENCES ai_native.plan_nodes(node_id),
  client_intent_id         text NOT NULL,
  requested_spec_digest    text NOT NULL CHECK (requested_spec_digest ~ '^[0-9a-f]{64}$'),
  runtime                  text NOT NULL CHECK (runtime IN ('REAL', 'FIXTURE')),
  -- The only mutable columns (G:707-711): a lease and its fencing token, compare-and-set on the token.
  lease_owner              text CHECK (lease_owner IS NULL OR char_length(lease_owner) BETWEEN 1 AND 200),
  lease_expires_at_utc_ms  bigint CHECK (lease_expires_at_utc_ms IS NULL OR lease_expires_at_utc_ms BETWEEN 0 AND 9007199254740991),
  fencing_token            integer NOT NULL CHECK (fencing_token BETWEEN 0 AND 2147483647),
  created_at_utc_ms        bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  UNIQUE (workspace_id, client_intent_id),
  CHECK (client_intent_id = 'ainl.' || command_id),
  CHECK ((lease_owner IS NULL) = (lease_expires_at_utc_ms IS NULL))
);

-- Append-only command state log: seq 1 is READY (written with the approval).
CREATE TABLE ai_native.command_states (
  command_id          text NOT NULL REFERENCES ai_native.dispatch_commands(command_id),
  workspace_id        text NOT NULL REFERENCES public.workspaces(workspace_id),
  seq                 integer NOT NULL CHECK (seq >= 1),
  state               text NOT NULL CHECK (state IN ('READY', 'DISPATCHING', 'WAITING_RESOURCE', 'OUTCOME_UNKNOWN', 'ADMITTED',
                                                     'FAILED_BEFORE_ADMISSION', 'RUN_LINK_MISMATCH')),
  reason_code         text CHECK (reason_code IS NULL OR char_length(reason_code) BETWEEN 1 AND 160),
  run_id              text CHECK (run_id IS NULL OR run_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'),
  link_verified       boolean NOT NULL DEFAULT false,
  retry_after_seconds integer CHECK (retry_after_seconds IS NULL OR retry_after_seconds BETWEEN 0 AND 86400),
  fencing_token       integer NOT NULL CHECK (fencing_token BETWEEN 0 AND 2147483647),
  attempt_id          text CHECK (attempt_id IS NULL OR attempt_id ~ '^dsa_[a-z2-7]{20}$'),
  actor_user_id       text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  at_utc_ms           bigint NOT NULL CHECK (at_utc_ms BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (command_id, seq),
  CHECK (seq <> 1 OR state = 'READY'),
  CHECK (state <> 'ADMITTED' OR run_id IS NOT NULL),
  CHECK (run_id IS NULL OR state = 'ADMITTED'),
  CHECK (NOT link_verified OR run_id IS NOT NULL)
);
-- DX-141, DX-150: a run is linked at most once per command and never to two commands of a workspace.
CREATE UNIQUE INDEX ai_native_command_states_one_run_idx ON ai_native.command_states (command_id) WHERE run_id IS NOT NULL;
CREATE UNIQUE INDEX ai_native_command_states_run_idx ON ai_native.command_states (workspace_id, run_id) WHERE run_id IS NOT NULL;

CREATE TABLE ai_native.dispatch_attempts (
  attempt_id        text PRIMARY KEY CHECK (attempt_id ~ '^dsa_[a-z2-7]{20}$'),
  command_id        text NOT NULL REFERENCES ai_native.dispatch_commands(command_id),
  workspace_id      text NOT NULL REFERENCES public.workspaces(workspace_id),
  ordinal           integer NOT NULL CHECK (ordinal BETWEEN 1 AND 1000),
  kind              text NOT NULL CHECK (kind IN ('SUBMIT', 'RETRY_SUBMIT', 'RECONCILE_REPLAY')),
  fencing_token     integer NOT NULL CHECK (fencing_token BETWEEN 1 AND 2147483647),
  preflight_token   text CHECK (preflight_token IS NULL OR preflight_token ~ '^rpft_[A-Za-z0-9_.-]{1,155}$'),
  sent_at_utc_ms    bigint CHECK (sent_at_utc_ms IS NULL OR sent_at_utc_ms BETWEEN 0 AND 9007199254740991),
  actor_user_id     text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  created_at_utc_ms bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  UNIQUE (command_id, ordinal),
  CHECK (ordinal = 1 OR kind <> 'SUBMIT')
);

-- One classified outcome per attempt, plus at most one late answer under the same fencing token (W3, DX-147).
CREATE TABLE ai_native.dispatch_attempt_outcomes (
  attempt_id          text NOT NULL REFERENCES ai_native.dispatch_attempts(attempt_id),
  command_id          text NOT NULL REFERENCES ai_native.dispatch_commands(command_id),
  workspace_id        text NOT NULL REFERENCES public.workspaces(workspace_id),
  late                boolean NOT NULL,
  outcome             text NOT NULL CHECK (outcome IN ('ADMITTED', 'FAILED_BEFORE_ADMISSION', 'OUTCOME_UNKNOWN', 'RETRYABLE_BEFORE_ADMISSION')),
  native_status       integer CHECK (native_status IS NULL OR native_status BETWEEN 100 AND 599),
  native_code         text CHECK (native_code IS NULL OR char_length(native_code) BETWEEN 1 AND 160),
  native_message      text CHECK (native_message IS NULL OR char_length(native_message) BETWEEN 1 AND 1024),
  -- The upstream body verbatim (≤ 64 KiB); messages are never parsed for control flow.
  upstream_body       jsonb CHECK (upstream_body IS NULL OR (jsonb_typeof(upstream_body) = 'object' AND octet_length(upstream_body::text) <= 65536)),
  retry_after_seconds integer CHECK (retry_after_seconds IS NULL OR retry_after_seconds BETWEEN 0 AND 86400),
  run_id              text CHECK (run_id IS NULL OR run_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'),
  replayed            boolean,
  fencing_token       integer NOT NULL CHECK (fencing_token BETWEEN 1 AND 2147483647),
  at_utc_ms           bigint NOT NULL CHECK (at_utc_ms BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (attempt_id, late),
  CHECK ((outcome = 'ADMITTED') = (run_id IS NOT NULL))
);

CREATE TABLE ai_native.reconcile_receipts (
  reconcile_id         text PRIMARY KEY CHECK (reconcile_id ~ '^rcl_[a-z2-7]{20}$'),
  command_id           text NOT NULL REFERENCES ai_native.dispatch_commands(command_id),
  workspace_id         text NOT NULL REFERENCES public.workspaces(workspace_id),
  method               text NOT NULL CHECK (method IN ('RUN_ID_VERIFY', 'COMMAND_LOOKUP', 'SAME_INTENT_REPLAY', 'NONE')),
  answer               text NOT NULL CHECK (answer IN ('FOUND', 'PROCESSING', 'TERMINAL_REJECTED', 'CONFIRMED_NOT_ACCEPTED', 'UNKNOWN')),
  created_on_reconcile boolean NOT NULL,
  attempt_id           text REFERENCES ai_native.dispatch_attempts(attempt_id),
  run_id               text CHECK (run_id IS NULL OR run_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'),
  reason_code          text CHECK (reason_code IS NULL OR char_length(reason_code) BETWEEN 1 AND 160),
  -- Upstream refs the lookup used (ids and digests only), never a body.
  upstream_refs        jsonb CHECK (upstream_refs IS NULL OR (jsonb_typeof(upstream_refs) = 'object' AND octet_length(upstream_refs::text) <= 4096)),
  actor_user_id        text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  at_utc_ms            bigint NOT NULL CHECK (at_utc_ms BETWEEN 0 AND 9007199254740991),
  CHECK (NOT created_on_reconcile OR (method = 'SAME_INTENT_REPLAY' AND answer = 'FOUND')),
  CHECK (answer <> 'FOUND' OR run_id IS NOT NULL)
);
CREATE INDEX ai_native_reconcile_receipts_command_idx ON ai_native.reconcile_receipts (command_id, at_utc_ms DESC);

-- S5-B1 (DX-153): `experiments.read` receipts are ledgered like research reads (V11 §17.6).
ALTER TABLE ai_native.exposure_events DROP CONSTRAINT IF EXISTS exposure_events_group_check;
ALTER TABLE ai_native.exposure_events ADD CONSTRAINT exposure_events_group_check
  CHECK ("group" IN ('alpha_source_version', 'runtime_capabilities', 'data_requested_spec',
                     'run_library_progress', 'evidence_claims', 'split_folds', 'search_trials',
                     'freeze_selection', 'execution_replay_native', 'series_episodes',
                     'compare_lineage', 'reports_artifacts_metadata', 'lexical_discovery',
                     'market_context', 'analysis_results', 'workspace_draft', 'workspace_experiment'));

-- ---------------------------------------------------------------------- guards
-- Target guards: an experiment belongs to its session's workspace; a plan
-- revision to its experiment's workspace, with a parent equal to the
-- previous head (seq - 1, raised as 23505: compare-and-set at the storage
-- layer); a node to a non-DRAFT revision of its workspace; an approval to a
-- READY_TO_APPROVE revision of its experiment with the same digest, naming
-- that revision's nodes; a command to an approval of its workspace whose
-- node list holds it; a state, attempt, outcome or reconcile row to a
-- command of its workspace; an attempt's fencing token never exceeds the
-- command's; a late outcome follows the attempt's first outcome.
CREATE FUNCTION ai_native.experiments_target_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'experiments' THEN
    IF NEW.session_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM ai_native.sessions s WHERE s.session_id = NEW.session_id AND s.workspace_id = NEW.workspace_id
    ) THEN
      RAISE EXCEPTION 'ai_native.experiments must match its session workspace' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'plan_revisions' THEN
    IF NOT EXISTS (SELECT 1 FROM ai_native.experiments e WHERE e.experiment_id = NEW.experiment_id AND e.workspace_id = NEW.workspace_id) THEN
      RAISE EXCEPTION 'ai_native.plan_revisions must match its experiment workspace' USING ERRCODE = '23514';
    END IF;
    IF NEW.seq > 1 AND NOT EXISTS (
      SELECT 1 FROM ai_native.plan_revisions p
       WHERE p.plan_revision_id = NEW.parent_plan_revision_id AND p.experiment_id = NEW.experiment_id AND p.seq = NEW.seq - 1
    ) THEN
      RAISE EXCEPTION 'ai_native.plan_revisions parent must be the previous head of the same experiment' USING ERRCODE = '23505';
    END IF;
  ELSIF TG_TABLE_NAME = 'plan_nodes' THEN
    IF NOT EXISTS (
      SELECT 1 FROM ai_native.plan_revisions p
       WHERE p.plan_revision_id = NEW.plan_revision_id AND p.workspace_id = NEW.workspace_id AND p.compilation_status <> 'DRAFT'
    ) THEN
      RAISE EXCEPTION 'ai_native.plan_nodes belong to a compiled plan revision of the same workspace' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'approvals' THEN
    IF NOT EXISTS (
      SELECT 1 FROM ai_native.plan_revisions p
       WHERE p.plan_revision_id = NEW.plan_revision_id AND p.experiment_id = NEW.experiment_id AND p.workspace_id = NEW.workspace_id
         AND p.compilation_status = 'READY_TO_APPROVE' AND p.execution_manifest_digest = NEW.execution_manifest_digest
    ) THEN
      RAISE EXCEPTION 'ai_native.approvals bind a READY_TO_APPROVE plan revision and its exact digest' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(NEW.node_ids) AS n(node_id)
       WHERE NOT EXISTS (SELECT 1 FROM ai_native.plan_nodes x WHERE x.node_id = n.node_id AND x.plan_revision_id = NEW.plan_revision_id)
    ) THEN
      RAISE EXCEPTION 'ai_native.approvals name only nodes of the approved plan revision' USING ERRCODE = '23514';
    END IF;
    IF NEW.session_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM ai_native.sessions s WHERE s.session_id = NEW.session_id AND s.workspace_id = NEW.workspace_id
    ) THEN
      RAISE EXCEPTION 'ai_native.approvals must match its session workspace' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'dispatch_commands' THEN
    IF NOT EXISTS (
      SELECT 1 FROM ai_native.approvals a
       WHERE a.approval_id = NEW.approval_id AND a.workspace_id = NEW.workspace_id AND a.node_ids ? NEW.node_id
    ) THEN
      RAISE EXCEPTION 'ai_native.dispatch_commands execute a node their approval names' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM ai_native.plan_nodes x WHERE x.node_id = NEW.node_id AND x.requested_spec_digest = NEW.requested_spec_digest) THEN
      RAISE EXCEPTION 'ai_native.dispatch_commands carry their node requested spec digest' USING ERRCODE = '23514';
    END IF;
  ELSE
    -- command_states, dispatch_attempts, dispatch_attempt_outcomes, reconcile_receipts
    IF NOT EXISTS (SELECT 1 FROM ai_native.dispatch_commands c WHERE c.command_id = NEW.command_id AND c.workspace_id = NEW.workspace_id) THEN
      RAISE EXCEPTION 'ai_native.% must match its command workspace', TG_TABLE_NAME USING ERRCODE = '23514';
    END IF;
    -- Rule (B1-F1): this function is shared by tables with different columns, and PL/pgSQL does not
    -- short-circuit `TG_TABLE_NAME = ... AND <expr with NEW.col>`: every NEW.<column> that not all attached
    -- tables have must sit inside its own table-name IF branch (fencing_token, late: not on reconcile_receipts).
    IF TG_TABLE_NAME IN ('dispatch_attempts', 'dispatch_attempt_outcomes', 'command_states') THEN
      IF EXISTS (SELECT 1 FROM ai_native.dispatch_commands c WHERE c.command_id = NEW.command_id AND c.fencing_token < NEW.fencing_token) THEN
        RAISE EXCEPTION 'ai_native.% carries a fencing token the command never issued', TG_TABLE_NAME USING ERRCODE = '23514';
      END IF;
    END IF;
    IF TG_TABLE_NAME = 'dispatch_attempt_outcomes' THEN
      IF NOT EXISTS (SELECT 1 FROM ai_native.dispatch_attempts t WHERE t.attempt_id = NEW.attempt_id AND t.command_id = NEW.command_id AND t.fencing_token = NEW.fencing_token) THEN
        RAISE EXCEPTION 'ai_native.dispatch_attempt_outcomes answer an attempt of the same command under its fencing token' USING ERRCODE = '23514';
      END IF;
      IF NEW.late THEN
        IF NOT EXISTS (SELECT 1 FROM ai_native.dispatch_attempt_outcomes o WHERE o.attempt_id = NEW.attempt_id AND NOT o.late) THEN
          RAISE EXCEPTION 'ai_native.dispatch_attempt_outcomes late answers follow the first outcome' USING ERRCODE = '23514';
        END IF;
      END IF;
    ELSIF TG_TABLE_NAME = 'reconcile_receipts' THEN
      IF NEW.attempt_id IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM ai_native.dispatch_attempts t WHERE t.attempt_id = NEW.attempt_id AND t.command_id = NEW.command_id) THEN
          RAISE EXCEPTION 'ai_native.reconcile_receipts name an attempt of the same command' USING ERRCODE = '23514';
        END IF;
      END IF;
    ELSIF TG_TABLE_NAME = 'command_states' THEN
      IF NEW.attempt_id IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM ai_native.dispatch_attempts t WHERE t.attempt_id = NEW.attempt_id AND t.command_id = NEW.command_id) THEN
          RAISE EXCEPTION 'ai_native.command_states name an attempt of the same command' USING ERRCODE = '23514';
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ai_native_experiments_target_guard BEFORE INSERT ON ai_native.experiments
FOR EACH ROW EXECUTE FUNCTION ai_native.experiments_target_guard();
CREATE TRIGGER ai_native_plan_revisions_target_guard BEFORE INSERT ON ai_native.plan_revisions
FOR EACH ROW EXECUTE FUNCTION ai_native.experiments_target_guard();
CREATE TRIGGER ai_native_plan_nodes_target_guard BEFORE INSERT ON ai_native.plan_nodes
FOR EACH ROW EXECUTE FUNCTION ai_native.experiments_target_guard();
CREATE TRIGGER ai_native_approvals_target_guard BEFORE INSERT ON ai_native.approvals
FOR EACH ROW EXECUTE FUNCTION ai_native.experiments_target_guard();
CREATE TRIGGER ai_native_dispatch_commands_target_guard BEFORE INSERT ON ai_native.dispatch_commands
FOR EACH ROW EXECUTE FUNCTION ai_native.experiments_target_guard();
CREATE TRIGGER ai_native_command_states_target_guard BEFORE INSERT ON ai_native.command_states
FOR EACH ROW EXECUTE FUNCTION ai_native.experiments_target_guard();
CREATE TRIGGER ai_native_dispatch_attempts_target_guard BEFORE INSERT ON ai_native.dispatch_attempts
FOR EACH ROW EXECUTE FUNCTION ai_native.experiments_target_guard();
CREATE TRIGGER ai_native_dispatch_attempt_outcomes_target_guard BEFORE INSERT ON ai_native.dispatch_attempt_outcomes
FOR EACH ROW EXECUTE FUNCTION ai_native.experiments_target_guard();
CREATE TRIGGER ai_native_reconcile_receipts_target_guard BEFORE INSERT ON ai_native.reconcile_receipts
FOR EACH ROW EXECUTE FUNCTION ai_native.experiments_target_guard();

-- Append-only guards (same function as migration 145) on every table but dispatch_commands.
CREATE TRIGGER ai_native_experiments_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.experiments
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_plan_revisions_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.plan_revisions
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_plan_nodes_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.plan_nodes
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_approvals_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.approvals
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_command_states_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.command_states
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_dispatch_attempts_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.dispatch_attempts
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_dispatch_attempt_outcomes_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.dispatch_attempt_outcomes
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_reconcile_receipts_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.reconcile_receipts
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

-- A command changes only its lease: owner, expiry and a fencing token that never goes back (G:707-711).
CREATE FUNCTION ai_native.dispatch_command_lease_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.command_id IS DISTINCT FROM OLD.command_id OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
     OR NEW.approval_id IS DISTINCT FROM OLD.approval_id OR NEW.node_id IS DISTINCT FROM OLD.node_id
     OR NEW.client_intent_id IS DISTINCT FROM OLD.client_intent_id OR NEW.requested_spec_digest IS DISTINCT FROM OLD.requested_spec_digest
     OR NEW.runtime IS DISTINCT FROM OLD.runtime OR NEW.created_at_utc_ms IS DISTINCT FROM OLD.created_at_utc_ms
     OR NEW.fencing_token < OLD.fencing_token THEN
    RAISE EXCEPTION 'ai_native.dispatch_commands changes only its lease, and the fencing token never goes back' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ai_native_dispatch_commands_lease_guard BEFORE UPDATE ON ai_native.dispatch_commands
FOR EACH ROW EXECUTE FUNCTION ai_native.dispatch_command_lease_guard();
CREATE TRIGGER ai_native_dispatch_commands_no_delete_guard BEFORE DELETE ON ai_native.dispatch_commands
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.experiments_target_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION ai_native.dispatch_command_lease_guard() FROM PUBLIC;

REVOKE ALL ON ai_native.experiments, ai_native.plan_revisions, ai_native.plan_nodes, ai_native.approvals, ai_native.dispatch_commands,
  ai_native.command_states, ai_native.dispatch_attempts, ai_native.dispatch_attempt_outcomes, ai_native.reconcile_receipts
  FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.experiments, ai_native.plan_revisions, ai_native.plan_nodes, ai_native.approvals, ai_native.dispatch_commands,
  ai_native.command_states, ai_native.dispatch_attempts, ai_native.dispatch_attempt_outcomes, ai_native.reconcile_receipts
  TO portal_research_runtime;
GRANT UPDATE (lease_owner, lease_expires_at_utc_ms, fencing_token) ON ai_native.dispatch_commands TO portal_research_runtime;

COMMENT ON TABLE ai_native.experiments IS
  'Experiments (DX-139): a container of plan revisions; the head is the highest-seq revision (derived). Owner writes; members read.';
COMMENT ON TABLE ai_native.plan_revisions IS
  'Immutable plan revisions (DX-142…DX-144): probe spec, compile output, digest only when READY_TO_APPROVE; CAS by UNIQUE(experiment_id, seq) and the parent-is-previous-head guard; SUPERSEDED / CLOSED derived.';
COMMENT ON TABLE ai_native.plan_nodes IS
  'The node of a compiled plan revision (S5: one NEW_QUANTBT_RUN on p17.imported-signal-notional.v1): research.requested-spec.v1 verbatim and its digests.';
COMMENT ON TABLE ai_native.approvals IS
  'Digest-bound approvals (DX-145): one per plan revision ever; actor, issue time and expiry from the server; effectiveness computed at read time.';
COMMENT ON TABLE ai_native.dispatch_commands IS
  'Node execution intents (DX-140, DX-146): one per node, client_intent_id ainl.<command_id>; only the lease and its fencing token change.';
COMMENT ON TABLE ai_native.command_states IS
  'Append-only command state log (DX-147, DX-148): READY first; a run id at most once per command and once per workspace (DX-150).';
COMMENT ON TABLE ai_native.dispatch_attempts IS
  'Each outbound run-create call of a command (SUBMIT, RETRY_SUBMIT, RECONCILE_REPLAY) under the fencing token it was sent with.';
COMMENT ON TABLE ai_native.dispatch_attempt_outcomes IS
  'Classified upstream answers (DX-148): native status, code, message and body verbatim; one per attempt plus at most one late answer (W3).';
COMMENT ON TABLE ai_native.reconcile_receipts IS
  'Reconcile receipts (DX-149): method and answer per call; 404 is never CONFIRMED_NOT_ACCEPTED; never linked by timestamp.';

-- Down migration deliberately retains the append-only experiment, approval and dispatch records and the widened CHECK.
SELECT 1;
