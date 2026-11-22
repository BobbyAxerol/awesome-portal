-- AI Native Loop ANX-01 · session / task / turn / event / interaction /
-- checkpoint / usage store (API_AND_TOOL §2, status PROPOSED).
--
-- This schema holds the conversation workflow only.  It has no QuantBT run,
-- worker, preflight, approval, artifact-byte, Execution or market-data
-- authority, and no foreign key into `research.*` (ANX-01 stores refs as
-- text with a `ref_kind`).  It never stores a provider credential, a raw
-- provider payload or provider continuation: model text is persisted only as
-- the typed `text.delta` events and the agent turn text, and bounded tool
-- output lives only in gateway checkpoints (a replay reuses it instead of
-- running the tool again) and is never projected to the browser.  A missing
-- usage quantity is NULL, never 0.  The event log and usage receipts are
-- append-only; a correction is a new row with a higher revision, never an
-- UPDATE.
--
-- Runtime access goes through the existing NOLOGIN `portal_research_runtime`
-- role (no new role, DX-20): it may read and insert, and may update only the
-- mutable workflow columns named below.  It may never DELETE.

CREATE SCHEMA IF NOT EXISTS ai_native;
REVOKE ALL ON SCHEMA ai_native FROM PUBLIC;

CREATE TABLE ai_native.sessions (
  session_id        text PRIMARY KEY CHECK (session_id ~ '^ses_[a-z2-7]{20}$'),
  workspace_id      text NOT NULL REFERENCES public.workspaces(workspace_id),
  owner_user_id     text NOT NULL REFERENCES public.portal_users(user_id),
  title             text CHECK (title IS NULL OR char_length(title) BETWEEN 1 AND 200),
  mode              text NOT NULL CHECK (mode IN ('ASK', 'BUILD')),
  status            text NOT NULL CHECK (status IN ('ACTIVE', 'ARCHIVED')),
  context_revision  integer NOT NULL CHECK (context_revision >= 0),
  snapshot_revision bigint NOT NULL CHECK (snapshot_revision >= 0),
  created_at        timestamptz NOT NULL,
  updated_at        timestamptz NOT NULL,
  last_activity_at  timestamptz NOT NULL
);

-- 00 Resume rows: keyset `last_activity_at DESC, session_id DESC` per owner.
CREATE INDEX ai_native_sessions_activity_idx
  ON ai_native.sessions (workspace_id, last_activity_at DESC, session_id DESC);
CREATE INDEX ai_native_sessions_owner_activity_idx
  ON ai_native.sessions (workspace_id, owner_user_id, last_activity_at DESC, session_id DESC);

CREATE TABLE ai_native.session_context (
  session_id           text NOT NULL REFERENCES ai_native.sessions(session_id),
  context_revision     integer NOT NULL CHECK (context_revision >= 1),
  context_manifest_ref text NOT NULL UNIQUE CHECK (context_manifest_ref ~ '^ctx_[a-z2-7]{20}$'),
  mode                 text NOT NULL CHECK (mode IN ('ASK', 'BUILD')),
  manifest             jsonb NOT NULL CHECK (jsonb_typeof(manifest) = 'object' AND octet_length(manifest::text) <= 16384),
  pinned_refs          jsonb NOT NULL CHECK (jsonb_typeof(pinned_refs) = 'array' AND octet_length(pinned_refs::text) <= 16384),
  created_by           text NOT NULL,
  created_at           timestamptz NOT NULL,
  PRIMARY KEY (session_id, context_revision)
);

CREATE TABLE ai_native.tasks (
  task_id      text PRIMARY KEY CHECK (task_id ~ '^tsk_[a-z2-7]{20}$'),
  session_id   text NOT NULL REFERENCES ai_native.sessions(session_id),
  kind         text NOT NULL CHECK (kind IN ('CHAT', 'ANALYSIS', 'AUTHORING', 'EXPERIMENT', 'REVIEW')),
  -- Task axis only (01_IA §17.1); never merged with run / approval / evidence.
  state        text NOT NULL CHECK (state IN ('IDLE', 'RUNNING', 'WAITING_INPUT', 'WAITING_APPROVAL',
                                              'WAITING_RESOURCE', 'PAUSED', 'STOPPED', 'COMPLETED', 'FAILED')),
  state_reason text CHECK (state_reason IS NULL OR state_reason ~ '^[A-Z][A-Z0-9_]{2,159}$'),
  -- Immutable binding captured at creation: a later context patch never retargets it.
  binding      jsonb NOT NULL CHECK (jsonb_typeof(binding) = 'object' AND octet_length(binding::text) <= 16384),
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL,
  updated_at   timestamptz NOT NULL,
  stopped_at   timestamptz
);
CREATE INDEX ai_native_tasks_session_idx ON ai_native.tasks (session_id, created_at DESC, task_id DESC);

CREATE TABLE ai_native.turns (
  turn_id              text PRIMARY KEY CHECK (turn_id ~ '^trn_[a-z2-7]{20}$'),
  task_id              text NOT NULL REFERENCES ai_native.tasks(task_id),
  session_id           text NOT NULL REFERENCES ai_native.sessions(session_id),
  role                 text NOT NULL CHECK (role IN ('USER', 'AGENT')),
  client_message_id    text,
  text                 text CHECK (text IS NULL OR char_length(text) BETWEEN 1 AND 65536),
  context_manifest_ref text NOT NULL,
  status               text NOT NULL CHECK (status IN ('PENDING', 'STREAMING', 'COMPLETED', 'FAILED', 'CANCELLED')),
  created_at           timestamptz NOT NULL,
  completed_at         timestamptz,
  UNIQUE (session_id, client_message_id),
  CHECK ((role = 'USER') = (client_message_id IS NOT NULL))
);
CREATE INDEX ai_native_turns_session_idx ON ai_native.turns (session_id, created_at DESC, turn_id DESC);

CREATE TABLE ai_native.turn_attempts (
  attempt_id           text PRIMARY KEY CHECK (attempt_id ~ '^att_[a-z2-7]{20}$'),
  turn_id              text NOT NULL REFERENCES ai_native.turns(turn_id),
  ordinal              integer NOT NULL CHECK (ordinal BETWEEN 1 AND 1000),
  bridge_version       text,
  request_key          text NOT NULL UNIQUE,
  status               text NOT NULL CHECK (status IN ('PENDING', 'STREAMING', 'AWAITING_TOOL_RESULTS',
                                                      'AWAITING_INTERACTION', 'COMPLETED', 'FAILED', 'CANCELLED')),
  terminal_reason      text CHECK (terminal_reason IS NULL OR terminal_reason ~ '^[A-Z][A-Z0-9_]{2,159}$'),
  -- Last bridge sequence persisted for this attempt; a replay at or below it is a no-op.
  bridge_last_sequence bigint NOT NULL CHECK (bridge_last_sequence >= 0),
  started_at           timestamptz,
  ended_at             timestamptz,
  prefix_fingerprint   text CHECK (prefix_fingerprint IS NULL OR prefix_fingerprint ~ '^sha256:[0-9a-f]{64}$'),
  context_plan         jsonb CHECK (context_plan IS NULL OR octet_length(context_plan::text) <= 65536),
  UNIQUE (turn_id, ordinal)
);

CREATE TABLE ai_native.events (
  event_id       text PRIMARY KEY CHECK (event_id ~ '^evt_[a-z2-7]{20}$'),
  session_id     text NOT NULL REFERENCES ai_native.sessions(session_id),
  -- Monotonic and gapless per session: assigned as max+1 under the session row lock.
  sequence       bigint NOT NULL CHECK (sequence >= 1),
  task_id        text,
  turn_id        text,
  attempt_id     text,
  -- turn.accepted (DX-29) persists the USER turn at send so its text survives a reload.
  type           text NOT NULL CHECK (type IN ('turn.accepted', 'turn.started', 'text.delta', 'tool.call.requested', 'tool.call.completed',
                                               'interaction.requested', 'interaction.answered', 'usage.updated',
                                               'turn.completed', 'turn.failed', 'turn.cancelled', 'task.state_changed',
                                               'context.updated', 'snapshot.invalidated')),
  payload        jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 131072),
  schema_version text NOT NULL CHECK (schema_version = 'ai_native.event.v1'),
  created_at     timestamptz NOT NULL,
  UNIQUE (session_id, sequence)
);

CREATE TABLE ai_native.interactions (
  interaction_id         text PRIMARY KEY CHECK (interaction_id ~ '^int_[a-z2-7]{20}$'),
  session_id             text NOT NULL REFERENCES ai_native.sessions(session_id),
  task_id                text NOT NULL REFERENCES ai_native.tasks(task_id),
  turn_id                text NOT NULL REFERENCES ai_native.turns(turn_id),
  attempt_id             text NOT NULL REFERENCES ai_native.turn_attempts(attempt_id),
  -- Opaque id the bridge used for this card; only the gateway sends it back.
  bridge_interaction_ref text NOT NULL,
  revision               integer NOT NULL CHECK (revision >= 1),
  context_revision       integer NOT NULL CHECK (context_revision >= 0),
  kind                   text NOT NULL CHECK (kind IN ('CLARIFICATION', 'SUGGESTION')),
  status                 text NOT NULL CHECK (status IN ('AWAITING_USER', 'ANSWERED', 'SKIPPED', 'SUPERSEDED')),
  -- ai_native.user_interaction.v1 card; effect is always CONTEXT_ONLY.
  card                   jsonb NOT NULL CHECK (jsonb_typeof(card) = 'object' AND octet_length(card::text) <= 65536),
  answer                 jsonb CHECK (answer IS NULL OR octet_length(answer::text) <= 65536),
  answered_by            text,
  answered_at            timestamptz,
  created_at             timestamptz NOT NULL
);
CREATE INDEX ai_native_interactions_session_idx ON ai_native.interactions (session_id, status, created_at DESC);

CREATE TABLE ai_native.checkpoints (
  checkpoint_id text PRIMARY KEY CHECK (checkpoint_id ~ '^chk_[a-z2-7]{20}$'),
  task_id       text NOT NULL REFERENCES ai_native.tasks(task_id),
  turn_id       text NOT NULL REFERENCES ai_native.turns(turn_id),
  attempt_id    text REFERENCES ai_native.turn_attempts(attempt_id),
  kind          text NOT NULL CHECK (kind IN ('TOOL_REQUEST', 'TOOL_RESULT', 'INTERACTION', 'STOP', 'COMPACTION')),
  tool_call_id  text,
  payload       jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 65536),
  created_at    timestamptz NOT NULL
);
CREATE INDEX ai_native_checkpoints_task_idx ON ai_native.checkpoints (task_id, created_at);
-- A retry (DX-30) looks up an earlier attempt's tool receipt by turn and tool call id.
CREATE INDEX ai_native_checkpoints_turn_tool_idx ON ai_native.checkpoints (turn_id, kind, tool_call_id) WHERE tool_call_id IS NOT NULL;
-- A tool call is requested and answered at most once per attempt (no second dispatch on replay).
CREATE UNIQUE INDEX ai_native_checkpoints_tool_once_idx
  ON ai_native.checkpoints (attempt_id, kind, tool_call_id) WHERE tool_call_id IS NOT NULL;

CREATE TABLE ai_native.usage_receipts (
  usage_id                 text PRIMARY KEY CHECK (usage_id ~ '^usg_[a-z2-7]{20}$'),
  attempt_id               text NOT NULL REFERENCES ai_native.turn_attempts(attempt_id),
  provider_request_ref     text NOT NULL,
  receipt_ref              text NOT NULL,
  usage_revision           integer NOT NULL CHECK (usage_revision >= 1),
  cumulative               boolean NOT NULL,
  final                    boolean NOT NULL,
  ordinary_input_tokens    bigint CHECK (ordinary_input_tokens IS NULL OR ordinary_input_tokens >= 0),
  cache_read_input_tokens  bigint CHECK (cache_read_input_tokens IS NULL OR cache_read_input_tokens >= 0),
  cache_write_input_tokens bigint CHECK (cache_write_input_tokens IS NULL OR cache_write_input_tokens >= 0),
  output_tokens            bigint CHECK (output_tokens IS NULL OR output_tokens >= 0),
  availability             text NOT NULL CHECK (availability IN ('REPORTED', 'PARTIAL', 'NOT_REPORTED', 'UNKNOWN')),
  pricing_ref              text,
  raw_ref                  text,
  created_at               timestamptz NOT NULL,
  UNIQUE (attempt_id, provider_request_ref, usage_revision)
);

CREATE TABLE ai_native.outbox (
  outbox_id  text PRIMARY KEY CHECK (outbox_id ~ '^obx_[a-z2-7]{20}$'),
  session_id text NOT NULL REFERENCES ai_native.sessions(session_id),
  kind       text NOT NULL CHECK (kind IN ('TURN_START', 'TURN_CONTINUE_INTERACTION')),
  payload    jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 4096),
  created_at timestamptz NOT NULL,
  claimed_at timestamptz,
  acked_at   timestamptz
);
CREATE INDEX ai_native_outbox_pending_idx ON ai_native.outbox (created_at, outbox_id) WHERE acked_at IS NULL;

CREATE TABLE ai_native.audit_log (
  audit_id      text PRIMARY KEY CHECK (audit_id ~ '^aud_[a-z2-7]{20}$'),
  workspace_id  text NOT NULL REFERENCES public.workspaces(workspace_id),
  actor_user_id text NOT NULL,
  operation_id  text NOT NULL CHECK (operation_id ~ '^aiNative[A-Za-z]+V1$'),
  effect_class  text NOT NULL,
  target_ref    text,
  outcome       text NOT NULL CHECK (outcome IN ('APPLIED', 'REPLAYED', 'NOT_APPLIED')),
  reason_code   text,
  created_at    timestamptz NOT NULL
);
CREATE INDEX ai_native_audit_log_workspace_idx ON ai_native.audit_log (workspace_id, created_at DESC);

-- API_AND_TOOL §1 idempotency rule `(workspace_id, idempotency_key)` for every
-- keyed write; the stored receipt is returned on replay with `replayed: true`.
CREATE TABLE ai_native.command_receipts (
  workspace_id    text NOT NULL REFERENCES public.workspaces(workspace_id),
  idempotency_key text NOT NULL,
  operation_id    text NOT NULL CHECK (operation_id ~ '^aiNative[A-Za-z]+V1$'),
  actor_user_id   text NOT NULL,
  request_digest  text NOT NULL CHECK (request_digest ~ '^sha256:[0-9a-f]{64}$'),
  response        jsonb NOT NULL CHECK (jsonb_typeof(response) = 'object' AND octet_length(response::text) <= 262144),
  created_at      timestamptz NOT NULL,
  PRIMARY KEY (workspace_id, idempotency_key)
);

-- Append-only guard, same shape as the research descriptor registry (042).
CREATE FUNCTION ai_native.prevent_append_only_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'ai_native.% is append-only', TG_TABLE_NAME USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER ai_native_events_append_only_guard
BEFORE UPDATE OR DELETE ON ai_native.events
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

CREATE TRIGGER ai_native_usage_receipts_append_only_guard
BEFORE UPDATE OR DELETE ON ai_native.usage_receipts
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.prevent_append_only_mutation() FROM PUBLIC;

GRANT USAGE ON SCHEMA ai_native TO portal_research_runtime;
REVOKE ALL ON ALL TABLES IN SCHEMA ai_native FROM portal_research_runtime;
GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA ai_native TO portal_research_runtime;
GRANT UPDATE (title, mode, status, context_revision, snapshot_revision, updated_at, last_activity_at)
  ON ai_native.sessions TO portal_research_runtime;
GRANT UPDATE (state, state_reason, updated_at, stopped_at) ON ai_native.tasks TO portal_research_runtime;
GRANT UPDATE (text, status, completed_at) ON ai_native.turns TO portal_research_runtime;
GRANT UPDATE (bridge_version, status, terminal_reason, bridge_last_sequence, started_at, ended_at)
  ON ai_native.turn_attempts TO portal_research_runtime;
GRANT UPDATE (status, answer, answered_by, answered_at) ON ai_native.interactions TO portal_research_runtime;
GRANT UPDATE (claimed_at, acked_at) ON ai_native.outbox TO portal_research_runtime;

COMMENT ON SCHEMA ai_native IS
  'AI Native Loop ANX-01 conversation workflow (sessions, tasks, turns, events, interactions, usage). No QuantBT run, approval or Execution authority.';
COMMENT ON TABLE ai_native.events IS
  'Append-only per-session event log; sequence is gapless and monotonic. The SSE stream and the Activity tab read it.';
COMMENT ON TABLE ai_native.usage_receipts IS
  'Append-only bridge usage receipts keyed by (attempt, provider request, revision); unknown quantities are NULL, never 0.';

-- Down migration deliberately retains the append-only event and usage log.
SELECT 1;
