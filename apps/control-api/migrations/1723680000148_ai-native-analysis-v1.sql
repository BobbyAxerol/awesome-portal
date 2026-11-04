-- AI Native Loop ANX-03 · market context bindings, analysis jobs, attempt
-- state log, artifact manifests, resource reservations and the job outbox
-- (S3_COMMON DX-91…DX-97; V11 §10.1–§10.4, §11.2, §15.2, §19.2–§19.4;
-- status PROPOSED).
--
-- Additive to migrations 145–147.  A binding records where bars come from
-- (VENUE / DATASET / FIXTURE), the UTC range, clock, cutoff and availability;
-- it stores no bar.  An analysis is an immutable spec (kind, versioned
-- definition, inputs, budget, seed, cutoff) with one or more attempts; a
-- rerun is a new attempt and never replaces an old attempt's artifacts.  The
-- attempt table is the append-only state log (one row per transition, each
-- status at most once per attempt, at most one terminal row).  Artifact
-- manifests are inserted once, already READY (hashed and finalized under
-- AI_NATIVE_ARTIFACT_ROOT) or NOT_PERSISTED with a reason; storage_ref is a
-- relative path the browser never sees.  Reservations are the analysis_v1
-- governor (1 active per cell by default) and are released idempotently;
-- the job outbox row is written in the transaction that writes the attempt.
--
-- No table holds a credential, a network address, a provider payload or a
-- price parsed into a number (bars are never stored here; artifact cells keep
-- decimal strings).  No foreign key into `research.*` or `execution.*`.
--
-- Runtime access goes through the existing NOLOGIN `portal_research_runtime`
-- role (no new role, DX-20): SELECT and INSERT everywhere, UPDATE only of the
-- reservation release columns and the outbox claim columns, never DELETE.
-- All `*_utc_ms` columns are bigint epoch milliseconds.

CREATE TABLE ai_native.market_bindings (
  binding_ref         text PRIMARY KEY CHECK (binding_ref ~ '^mkt_[a-z2-7]{20}$'),
  workspace_id        text NOT NULL REFERENCES public.workspaces(workspace_id),
  actor_user_id       text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  source_kind         text NOT NULL CHECK (source_kind IN ('VENUE', 'DATASET', 'FIXTURE')),
  -- ai_native.market_binding.v1 as published (symbol, timeframe, range, clock, cutoff, availability, resolver, acl).
  body                jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object' AND octet_length(body::text) <= 65536),
  idempotency_key     text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 8 AND 128),
  request_digest      text NOT NULL CHECK (request_digest ~ '^sha256:[0-9a-f]{64}$'),
  created_at_utc_ms   bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  CHECK (body->>'binding_ref' = binding_ref AND body->>'workspace_id' = workspace_id AND body->>'source_kind' = source_kind),
  UNIQUE (workspace_id, actor_user_id, idempotency_key)
);
CREATE INDEX ai_native_market_bindings_workspace_idx ON ai_native.market_bindings (workspace_id, created_at_utc_ms DESC);

CREATE TABLE ai_native.analyses (
  analysis_id         text PRIMARY KEY CHECK (analysis_id ~ '^an_[a-z2-7]{20}$'),
  workspace_id        text NOT NULL REFERENCES public.workspaces(workspace_id),
  session_id          text NOT NULL REFERENCES ai_native.sessions(session_id),
  task_id             text REFERENCES ai_native.tasks(task_id),
  actor_user_id       text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  origin              text NOT NULL CHECK (origin IN ('USER', 'AGENT', 'APPROVAL')),
  kind                text NOT NULL CHECK (kind IN ('CANDLE_FEATURES', 'EPISODES', 'EVENT_STUDY', 'FORMULA')),
  definition_version  text NOT NULL CHECK (definition_version IN ('candle_features.v1', 'episodes.v1', 'event_study.v1', 'formula.v1')),
  -- The AnalysisSpec as accepted; immutable.  FORMULA inputs are bounded by the contract (≤ 16 series × 8 192 decimals).
  spec                jsonb NOT NULL CHECK (jsonb_typeof(spec) = 'object' AND octet_length(spec::text) <= 4194304),
  spec_digest         text NOT NULL CHECK (spec_digest ~ '^sha256:[0-9a-f]{64}$'),
  code_digest         text NOT NULL CHECK (code_digest ~ '^sha256:[0-9a-f]{64}$'),
  binding_ref         text REFERENCES ai_native.market_bindings(binding_ref),
  source_kind         text NOT NULL CHECK (source_kind IN ('REAL', 'FIXTURE')),
  labels_allowed      boolean NOT NULL,
  estimate            jsonb NOT NULL CHECK (jsonb_typeof(estimate) = 'object' AND octet_length(estimate::text) <= 2048),
  -- The approval interaction that granted this one analysis outside the session allowance (DX-97); NULL otherwise.
  allowance_grant_ref text UNIQUE REFERENCES ai_native.interactions(interaction_id),
  idempotency_key     text CHECK (idempotency_key IS NULL OR char_length(idempotency_key) BETWEEN 8 AND 128),
  created_at_utc_ms   bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  CHECK ((kind = 'FORMULA') OR binding_ref IS NOT NULL),
  CHECK (spec->>'kind' = kind AND spec->>'definition_version' = definition_version)
);
CREATE INDEX ai_native_analyses_session_idx ON ai_native.analyses (session_id, created_at_utc_ms DESC, analysis_id DESC);
CREATE UNIQUE INDEX ai_native_analyses_idempotency_idx
  ON ai_native.analyses (workspace_id, actor_user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- Append-only attempt state log (DX-94): seq 1 is QUEUED and names the attempt;
-- later rows are transitions.  The current state is the highest seq.
CREATE TABLE ai_native.analysis_attempts (
  attempt_id        text NOT NULL CHECK (attempt_id ~ '^ana_[a-z2-7]{20}$'),
  seq               integer NOT NULL CHECK (seq BETWEEN 1 AND 32),
  analysis_id       text NOT NULL REFERENCES ai_native.analyses(analysis_id),
  ordinal           integer NOT NULL CHECK (ordinal BETWEEN 1 AND 1000),
  runner            text NOT NULL CHECK (runner IN ('WORKER', 'IN_PROCESS_TS')),
  fencing_token     integer NOT NULL CHECK (fencing_token >= 1),
  status            text NOT NULL CHECK (status IN ('QUEUED', 'RUNNING', 'SUCCEEDED', 'PARTIAL', 'FAILED', 'TIMED_OUT', 'CANCELLED')),
  reason_code       text CHECK (reason_code IS NULL OR reason_code ~ '^[A-Z][A-Z0-9_]{2,159}$'),
  -- Terminal rows only: tails (≤ 8 KiB each), usage, reproducibility, coverage, episode set, bars digest, failure.
  detail            jsonb CHECK (detail IS NULL OR (jsonb_typeof(detail) = 'object' AND octet_length(detail::text) <= 1048576)),
  at_utc_ms         bigint NOT NULL CHECK (at_utc_ms BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (attempt_id, seq),
  UNIQUE (attempt_id, status),
  CHECK ((seq = 1) = (status = 'QUEUED')),
  CHECK (status NOT IN ('QUEUED', 'RUNNING') OR detail IS NULL),
  CHECK (status IN ('QUEUED', 'RUNNING', 'SUCCEEDED') OR reason_code IS NOT NULL)
);
CREATE UNIQUE INDEX ai_native_analysis_attempts_ordinal_idx ON ai_native.analysis_attempts (analysis_id, ordinal) WHERE seq = 1;
CREATE UNIQUE INDEX ai_native_analysis_attempts_terminal_idx
  ON ai_native.analysis_attempts (attempt_id) WHERE status IN ('SUCCEEDED', 'PARTIAL', 'FAILED', 'TIMED_OUT', 'CANCELLED');
CREATE INDEX ai_native_analysis_attempts_analysis_idx ON ai_native.analysis_attempts (analysis_id, attempt_id, seq);

CREATE TABLE ai_native.artifact_manifests (
  artifact_id          text PRIMARY KEY CHECK (artifact_id ~ '^art_[a-z2-7]{20}$'),
  workspace_id         text NOT NULL REFERENCES public.workspaces(workspace_id),
  analysis_id          text NOT NULL REFERENCES ai_native.analyses(analysis_id),
  attempt_id           text NOT NULL CHECK (attempt_id ~ '^ana_[a-z2-7]{20}$'),
  artifact_key         text NOT NULL CHECK (artifact_key ~ '^[a-z][a-z0-9_]{0,31}$'),
  kind                 text NOT NULL CHECK (kind IN ('TABLE', 'SERIES', 'PLOT_SPEC', 'TEXT', 'CODE')),
  schema_version       text NOT NULL CHECK (schema_version ~ '^[a-z][a-z0-9_.]{2,63}$'),
  title                text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  state                text NOT NULL CHECK (state IN ('STAGED', 'READY', 'NOT_PERSISTED')),
  columns              jsonb CHECK (columns IS NULL OR (jsonb_typeof(columns) = 'array' AND octet_length(columns::text) <= 8192)),
  rows_count           bigint CHECK (rows_count IS NULL OR rows_count >= 0),
  digest               text CHECK (digest IS NULL OR digest ~ '^sha256:[0-9a-f]{64}$'),
  size_bytes           bigint CHECK (size_bytes IS NULL OR size_bytes BETWEEN 0 AND 16777216),
  -- Relative to AI_NATIVE_ARTIFACT_ROOT; never an absolute path, never shown to a browser.
  storage_ref          text CHECK (storage_ref IS NULL OR storage_ref ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,511}$' AND storage_ref !~ '\.\.'),
  inline_rows          jsonb CHECK (inline_rows IS NULL OR (jsonb_typeof(inline_rows) = 'array' AND octet_length(inline_rows::text) <= 262144)),
  coverage             text NOT NULL CHECK (coverage IN ('COMPLETE', 'PARTIAL')),
  truncated            boolean NOT NULL,
  not_persisted_reason text CHECK (not_persisted_reason IS NULL OR not_persisted_reason ~ '^[A-Z][A-Z0-9_]{2,159}$'),
  created_at_utc_ms    bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  UNIQUE (attempt_id, artifact_key),
  CHECK ((state = 'NOT_PERSISTED') = (not_persisted_reason IS NOT NULL)),
  CHECK (state <> 'NOT_PERSISTED' OR (digest IS NULL AND storage_ref IS NULL AND inline_rows IS NULL)),
  CHECK (state <> 'READY' OR digest IS NOT NULL),
  CHECK (NOT truncated OR coverage = 'PARTIAL')
);
CREATE INDEX ai_native_artifact_manifests_analysis_idx ON ai_native.artifact_manifests (analysis_id, created_at_utc_ms, artifact_id);

-- analysis_v1 governor (DX-96): one row per dispatched attempt.  Release is idempotent (state ACTIVE → RELEASED once).
CREATE TABLE ai_native.resource_reservations (
  reservation_id        text PRIMARY KEY CHECK (reservation_id ~ '^rsv_[a-z2-7]{20}$'),
  profile               text NOT NULL CHECK (profile = 'analysis_v1'),
  workspace_id          text NOT NULL REFERENCES public.workspaces(workspace_id),
  analysis_id           text NOT NULL REFERENCES ai_native.analyses(analysis_id),
  attempt_id            text NOT NULL UNIQUE CHECK (attempt_id ~ '^ana_[a-z2-7]{20}$'),
  memory_bytes          bigint NOT NULL CHECK (memory_bytes BETWEEN 1 AND 536870912),
  cpu_ms                integer NOT NULL CHECK (cpu_ms BETWEEN 1 AND 30000),
  wall_ms               integer NOT NULL CHECK (wall_ms BETWEEN 1 AND 60000),
  state                 text NOT NULL CHECK (state IN ('ACTIVE', 'RELEASED')),
  acquired_at_utc_ms    bigint NOT NULL CHECK (acquired_at_utc_ms BETWEEN 0 AND 9007199254740991),
  lease_expires_utc_ms  bigint NOT NULL CHECK (lease_expires_utc_ms BETWEEN 0 AND 9007199254740991),
  released_at_utc_ms    bigint CHECK (released_at_utc_ms IS NULL OR released_at_utc_ms BETWEEN 0 AND 9007199254740991),
  release_reason        text CHECK (release_reason IS NULL OR release_reason IN ('TERMINAL_RESULT', 'LEASE_EXPIRED', 'DISPATCH_FAILED')),
  CHECK ((state = 'RELEASED') = (released_at_utc_ms IS NOT NULL AND release_reason IS NOT NULL))
);
CREATE INDEX ai_native_resource_reservations_active_idx ON ai_native.resource_reservations (profile, lease_expires_utc_ms) WHERE state = 'ACTIVE';

-- DX-95: one row per attempt, written with the attempt; id-only payload (no spec, no bars, no credential).
CREATE TABLE ai_native.job_outbox (
  outbox_id          text PRIMARY KEY CHECK (outbox_id ~ '^obx_[a-z2-7]{20}$'),
  workspace_id       text NOT NULL REFERENCES public.workspaces(workspace_id),
  analysis_id        text NOT NULL REFERENCES ai_native.analyses(analysis_id),
  attempt_id         text NOT NULL UNIQUE CHECK (attempt_id ~ '^ana_[a-z2-7]{20}$'),
  subject            text NOT NULL CHECK (subject = 'ai_native.analysis.v1'),
  payload            jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 2048),
  created_at_utc_ms  bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  claimed_at_utc_ms  bigint CHECK (claimed_at_utc_ms IS NULL OR claimed_at_utc_ms BETWEEN 0 AND 9007199254740991),
  claim_owner        text CHECK (claim_owner IS NULL OR char_length(claim_owner) BETWEEN 1 AND 128),
  acked_at_utc_ms    bigint CHECK (acked_at_utc_ms IS NULL OR acked_at_utc_ms BETWEEN 0 AND 9007199254740991)
);
CREATE INDEX ai_native_job_outbox_pending_idx ON ai_native.job_outbox (created_at_utc_ms, outbox_id) WHERE acked_at_utc_ms IS NULL;

-- DX-97: the server opens `APPROVAL` interactions (never the bridge).
ALTER TABLE ai_native.interactions DROP CONSTRAINT IF EXISTS interactions_kind_check;
ALTER TABLE ai_native.interactions ADD CONSTRAINT interactions_kind_check
  CHECK (kind IN ('CLARIFICATION', 'SUGGESTION', 'APPROVAL'));

-- S3-B1: market reads and analysis receipts are ledgered like research reads (V11 §17.6).
ALTER TABLE ai_native.exposure_events DROP CONSTRAINT IF EXISTS exposure_events_operation_id_check;
ALTER TABLE ai_native.exposure_events ADD CONSTRAINT exposure_events_operation_id_check
  CHECK (operation_id ~ '^(research|aiNative)[A-Za-z0-9]{2,120}$');
ALTER TABLE ai_native.exposure_events DROP CONSTRAINT IF EXISTS exposure_events_group_check;
ALTER TABLE ai_native.exposure_events ADD CONSTRAINT exposure_events_group_check
  CHECK ("group" IN ('alpha_source_version', 'runtime_capabilities', 'data_requested_spec',
                     'run_library_progress', 'evidence_claims', 'split_folds', 'search_trials',
                     'freeze_selection', 'execution_replay_native', 'series_episodes',
                     'compare_lineage', 'reports_artifacts_metadata', 'lexical_discovery',
                     'market_context', 'analysis_results'));

-- Every analysis row belongs to its session's workspace; every manifest,
-- reservation and outbox row to its analysis's workspace and an existing attempt.
CREATE FUNCTION ai_native.analysis_target_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'analyses' THEN
    IF NOT EXISTS (SELECT 1 FROM ai_native.sessions s WHERE s.session_id = NEW.session_id AND s.workspace_id = NEW.workspace_id) THEN
      RAISE EXCEPTION 'ai_native.analyses must match its session workspace' USING ERRCODE = '23514';
    END IF;
    IF NEW.binding_ref IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM ai_native.market_bindings b WHERE b.binding_ref = NEW.binding_ref AND b.workspace_id = NEW.workspace_id
    ) THEN
      RAISE EXCEPTION 'ai_native.analyses must name a binding of its workspace' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'analysis_attempts' THEN
    IF NEW.seq > 1 AND NOT EXISTS (
      SELECT 1 FROM ai_native.analysis_attempts a
       WHERE a.attempt_id = NEW.attempt_id AND a.seq = NEW.seq - 1 AND a.analysis_id = NEW.analysis_id
         AND a.ordinal = NEW.ordinal AND a.runner = NEW.runner AND a.fencing_token = NEW.fencing_token
         AND a.status NOT IN ('SUCCEEDED', 'PARTIAL', 'FAILED', 'TIMED_OUT', 'CANCELLED')
    ) THEN
      RAISE EXCEPTION 'ai_native.analysis_attempts transitions follow a non-terminal state of the same attempt' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM ai_native.analyses x WHERE x.analysis_id = NEW.analysis_id AND x.workspace_id = NEW.workspace_id) THEN
      RAISE EXCEPTION 'ai_native.% must match its analysis workspace', TG_TABLE_NAME USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM ai_native.analysis_attempts a WHERE a.attempt_id = NEW.attempt_id AND a.analysis_id = NEW.analysis_id AND a.seq = 1) THEN
      RAISE EXCEPTION 'ai_native.% must name an attempt of its analysis', TG_TABLE_NAME USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ai_native_analyses_target_guard
BEFORE INSERT ON ai_native.analyses
FOR EACH ROW EXECUTE FUNCTION ai_native.analysis_target_guard();
CREATE TRIGGER ai_native_analysis_attempts_target_guard
BEFORE INSERT ON ai_native.analysis_attempts
FOR EACH ROW EXECUTE FUNCTION ai_native.analysis_target_guard();
CREATE TRIGGER ai_native_artifact_manifests_target_guard
BEFORE INSERT ON ai_native.artifact_manifests
FOR EACH ROW EXECUTE FUNCTION ai_native.analysis_target_guard();
CREATE TRIGGER ai_native_resource_reservations_target_guard
BEFORE INSERT ON ai_native.resource_reservations
FOR EACH ROW EXECUTE FUNCTION ai_native.analysis_target_guard();
CREATE TRIGGER ai_native_job_outbox_target_guard
BEFORE INSERT ON ai_native.job_outbox
FOR EACH ROW EXECUTE FUNCTION ai_native.analysis_target_guard();

-- Append-only guards (same function as migration 145).  Reservations and the
-- outbox are mutable only in the columns granted below; DELETE is never granted.
CREATE TRIGGER ai_native_market_bindings_append_only_guard
BEFORE UPDATE OR DELETE ON ai_native.market_bindings
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_analyses_append_only_guard
BEFORE UPDATE OR DELETE ON ai_native.analyses
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_analysis_attempts_append_only_guard
BEFORE UPDATE OR DELETE ON ai_native.analysis_attempts
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_artifact_manifests_append_only_guard
BEFORE UPDATE OR DELETE ON ai_native.artifact_manifests
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

-- A reservation is released once: ACTIVE → RELEASED, never back, never re-released.
CREATE FUNCTION ai_native.reservation_release_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.state <> 'ACTIVE' OR NEW.state <> 'RELEASED'
     OR NEW.reservation_id <> OLD.reservation_id OR NEW.attempt_id <> OLD.attempt_id OR NEW.analysis_id <> OLD.analysis_id
     OR NEW.workspace_id <> OLD.workspace_id OR NEW.acquired_at_utc_ms <> OLD.acquired_at_utc_ms THEN
    RAISE EXCEPTION 'ai_native.resource_reservations is released once and otherwise immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ai_native_resource_reservations_release_guard
BEFORE UPDATE ON ai_native.resource_reservations
FOR EACH ROW EXECUTE FUNCTION ai_native.reservation_release_guard();
CREATE TRIGGER ai_native_resource_reservations_no_delete_guard
BEFORE DELETE ON ai_native.resource_reservations
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_job_outbox_no_delete_guard
BEFORE DELETE ON ai_native.job_outbox
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.analysis_target_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION ai_native.reservation_release_guard() FROM PUBLIC;

REVOKE ALL ON ai_native.market_bindings, ai_native.analyses, ai_native.analysis_attempts, ai_native.artifact_manifests,
  ai_native.resource_reservations, ai_native.job_outbox FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.market_bindings, ai_native.analyses, ai_native.analysis_attempts, ai_native.artifact_manifests,
  ai_native.resource_reservations, ai_native.job_outbox TO portal_research_runtime;
GRANT UPDATE (state, released_at_utc_ms, release_reason) ON ai_native.resource_reservations TO portal_research_runtime;
GRANT UPDATE (claimed_at_utc_ms, claim_owner, acked_at_utc_ms) ON ai_native.job_outbox TO portal_research_runtime;

COMMENT ON TABLE ai_native.market_bindings IS
  'Append-only market context bindings (DX-92): source, symbol, timeframe, UTC range, clock, cutoff, availability; no bar is stored.';
COMMENT ON TABLE ai_native.analyses IS
  'Append-only analysis specs (DX-91, DX-94): declared kind + versioned definition + inputs + budget; one or more attempts.';
COMMENT ON TABLE ai_native.analysis_attempts IS
  'Append-only attempt state log: seq 1 QUEUED, each status at most once, at most one terminal row; a rerun is a new attempt.';
COMMENT ON TABLE ai_native.artifact_manifests IS
  'Append-only artifact manifests (V11 §10.2): READY only after hash + finalize, NOT_PERSISTED typed with a reason.';
COMMENT ON TABLE ai_native.resource_reservations IS
  'analysis_v1 governor reservations (DX-96): acquired at dispatch, released once on the terminal result or lease expiry.';
COMMENT ON TABLE ai_native.job_outbox IS
  'Analysis job outbox (DX-95): one id-only row per attempt, written with the attempt, published through the transport port.';

-- Down migration deliberately retains the append-only analysis records.
SELECT 1;
