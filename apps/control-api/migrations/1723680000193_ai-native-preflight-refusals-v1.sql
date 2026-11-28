-- AI Native Loop A3-D · F41: the native facts of a refused JIT preflight,
-- kept as a command-stage receipt (A3 §6.5; status PROPOSED).
--
-- Additive; targets the `ai_native` schema only.
--
-- A refused preflight (dispatcher step D2: a typed 4xx / 503, an untyped
-- failure, or `run_admission.may_create_run: false`) sends nothing to run
-- create, so it writes no dispatch attempt and no outcome row: until now its
-- native status, code, gate and retry-after lived only in the command state
-- row's `reason_code` / `retry_after_seconds`.  `ai_native.preflight_refusals`
-- keeps one append-only row per refusal, written in the same transaction as
-- the state row it explains: the HTTP status, native code and fixed message
-- verbatim, `details.gate` and `details.retry_after_seconds` only when the
-- source gave them (NULL otherwise, never invented), the command state the
-- refusal settled, the plan revision, the fencing token and the request
-- correlation id.  It is not an execution attempt: no run intent was sent.
-- A later retry appends its own rows; earlier rows stay.
--
-- Constraint names (DX-192): inline column CHECKs keep the PostgreSQL names
-- `<table>_<column>_check`; the table CHECK is named by its purpose.
-- `*_utc_ms` columns are bigint epoch milliseconds.  Runtime access goes
-- through the existing NOLOGIN `portal_research_runtime` role (SELECT, INSERT).

CREATE TABLE ai_native.preflight_refusals (
  refusal_id          text PRIMARY KEY CHECK (refusal_id ~ '^pfr_[a-z2-7]{20}$'),
  command_id          text NOT NULL REFERENCES ai_native.dispatch_commands(command_id),
  workspace_id        text NOT NULL REFERENCES public.workspaces(workspace_id),
  plan_revision_id    text NOT NULL REFERENCES ai_native.plan_revisions(plan_revision_id),
  fencing_token       bigint NOT NULL CHECK (fencing_token BETWEEN 0 AND 9007199254740991),
  http_status         integer CHECK (http_status IS NULL OR http_status BETWEEN 100 AND 599),
  native_code         text CHECK (native_code IS NULL OR char_length(native_code) BETWEEN 1 AND 160),
  native_message      text CHECK (native_message IS NULL OR char_length(native_message) BETWEEN 1 AND 1024),
  gate                text CHECK (gate IS NULL OR char_length(gate) BETWEEN 1 AND 160),
  retry_after_seconds integer CHECK (retry_after_seconds IS NULL OR retry_after_seconds BETWEEN 0 AND 86400),
  settled_state       text NOT NULL CHECK (settled_state IN ('WAITING_RESOURCE', 'FAILED_BEFORE_ADMISSION', 'READY')),
  reason_code         text NOT NULL CHECK (char_length(reason_code) BETWEEN 1 AND 160),
  correlation_id      text NOT NULL CHECK (char_length(correlation_id) BETWEEN 1 AND 200),
  actor_user_id       text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  at_utc_ms           bigint NOT NULL CHECK (at_utc_ms BETWEEN 0 AND 9007199254740991),
  -- A native code always comes with the HTTP status it was answered with (an admission refusal may name a status and no code;
  -- an untyped failure names neither).
  CONSTRAINT preflight_refusals_native_shape_check CHECK (NOT (http_status IS NULL AND native_code IS NOT NULL))
);
CREATE INDEX ai_native_preflight_refusals_command_idx ON ai_native.preflight_refusals (command_id, at_utc_ms DESC);

-- The refusal belongs to its command's workspace and to the plan revision of the command's node.
CREATE FUNCTION ai_native.preflight_refusals_target_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM ai_native.dispatch_commands c JOIN ai_native.plan_nodes n ON n.node_id = c.node_id
     WHERE c.command_id = NEW.command_id AND c.workspace_id = NEW.workspace_id AND n.plan_revision_id = NEW.plan_revision_id
  ) THEN
    RAISE EXCEPTION 'ai_native.preflight_refusals must match its command workspace and plan revision' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ai_native_preflight_refusals_target_guard BEFORE INSERT ON ai_native.preflight_refusals
FOR EACH ROW EXECUTE FUNCTION ai_native.preflight_refusals_target_guard();

-- Append-only (same function as migration 145).
CREATE TRIGGER ai_native_preflight_refusals_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.preflight_refusals
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.preflight_refusals_target_guard() FROM PUBLIC;
REVOKE ALL ON ai_native.preflight_refusals FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.preflight_refusals TO portal_research_runtime;

COMMENT ON TABLE ai_native.preflight_refusals IS
  'F41 (A3 §6.5): native facts of a refused JIT preflight (status, code, gate, retry-after when given), one append-only row per refusal; not an execution attempt.';

-- Down migration deliberately retains the append-only refusal receipts.
SELECT 1;
