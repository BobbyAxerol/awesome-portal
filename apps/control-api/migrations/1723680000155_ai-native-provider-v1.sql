-- AI Native Loop ANX-08 · provider consumer side: per-attempt provider
-- bindings (the request's actor context), egress consents and their
-- revocations, and session provider preferences (S8_COMMON DX-237, DX-239,
-- DX-240, DX-252; status PROPOSED).
--
-- Additive to migrations 145–154, apart from them so the provider policy
-- rolls back on its own (usage v2 is migration 156, disjoint tables).  No
-- 145…154 object or CHECK is touched.  Every table is append-only: a binding
-- is immutable per attempt, a revocation is a new row (one per consent), the
-- latest preference row wins and a switch never touches a live attempt.
-- Constraint names (DX-192): inline column CHECKs keep the PostgreSQL names
-- `<table>_<column>_check`; every table CHECK and UNIQUE is named by its
-- purpose (`*_shape_check`, `*_unique`), which no column CHECK takes.
--
-- No credential, `connection_ref`, Portal user object, provider payload or
-- model text is stored.  No foreign key into research.*.  `*_utc_ms` columns
-- are bigint epoch milliseconds.  Runtime access goes through the existing
-- NOLOGIN `portal_research_runtime` role: SELECT and INSERT only.

-- ------------------------------------------------ provider attempt bindings (DX-237)
CREATE TABLE ai_native.provider_attempt_bindings (
  binding_id           text PRIMARY KEY CHECK (binding_id ~ '^acx_[a-z2-7]{20}$'),
  attempt_id           text NOT NULL REFERENCES ai_native.turn_attempts(attempt_id),
  session_id           text NOT NULL REFERENCES ai_native.sessions(session_id),
  workspace_id         text NOT NULL REFERENCES public.workspaces(workspace_id),
  actor_user_id        text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  connection_owner     text NOT NULL CHECK (connection_owner IN ('USER', 'WORKSPACE', 'PLATFORM')),
  model_profile_ref    text NOT NULL CHECK (model_profile_ref ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$'),
  runtime_label        text NOT NULL CHECK (runtime_label IN ('TEST_ADAPTER', 'REAL_PROVIDER')),
  capability_revision  text NOT NULL CHECK (capability_revision ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$'),
  policy_revision      text NOT NULL CHECK (policy_revision ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$'),
  contract_version     text NOT NULL CHECK (contract_version ~ '^[0-9]+\.[0-9]+\.[0-9]+(-[a-z0-9.]+)?$'),
  egress_policy_digest text NOT NULL CHECK (egress_policy_digest ~ '^sha256:[0-9a-f]{64}$'),
  consent_ids          jsonb NOT NULL,
  selection_source     text NOT NULL CHECK (selection_source IN ('SESSION_PREFERENCE', 'DEPLOYMENT_DEFAULT', 'ONLY_ADMITTED', 'BRIDGE_ORDER')),
  created_at_utc_ms    bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  CONSTRAINT provider_attempt_bindings_attempt_unique UNIQUE (attempt_id),
  CONSTRAINT provider_attempt_bindings_consents_shape_check CHECK (
    jsonb_typeof(consent_ids) = 'array' AND jsonb_array_length(consent_ids) <= 16 AND octet_length(consent_ids::text) <= 1024
  )
);
CREATE INDEX ai_native_provider_attempt_bindings_session_idx
  ON ai_native.provider_attempt_bindings (session_id, created_at_utc_ms DESC, binding_id DESC);

-- ------------------------------------------------ egress consents (DX-239, Q-05)
CREATE TABLE ai_native.egress_consents (
  consent_id           text PRIMARY KEY CHECK (consent_id ~ '^egc_[a-z2-7]{20}$'),
  workspace_id         text NOT NULL REFERENCES public.workspaces(workspace_id),
  actor_user_id        text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  model_profile_ref    text NOT NULL CHECK (model_profile_ref ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$'),
  classes              jsonb NOT NULL,
  egress_policy_digest text NOT NULL CHECK (egress_policy_digest ~ '^sha256:[0-9a-f]{64}$'),
  idempotency_key      text NOT NULL CHECK (idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$'),
  created_at_utc_ms    bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  CONSTRAINT egress_consents_idempotency_unique UNIQUE (workspace_id, actor_user_id, idempotency_key),
  -- 1..8 known classes; ATTACHMENTS and PLATFORM_INSTRUCTIONS are never consentable but the CHECK only bounds the vocabulary.
  CONSTRAINT egress_consents_classes_shape_check CHECK (
    jsonb_typeof(classes) = 'array' AND jsonb_array_length(classes) BETWEEN 1 AND 8
    AND classes <@ '["PLATFORM_INSTRUCTIONS", "CONVERSATION", "WORKSPACE_REFERENCE", "AGGREGATE_METRICS", "SOURCE", "BAR_WINDOWS", "PRIVATE_NOTES", "ATTACHMENTS"]'::jsonb
  )
);
CREATE INDEX ai_native_egress_consents_actor_idx
  ON ai_native.egress_consents (workspace_id, actor_user_id, created_at_utc_ms DESC, consent_id DESC);

CREATE TABLE ai_native.egress_consent_revocations (
  revocation_id     text PRIMARY KEY CHECK (revocation_id ~ '^egr_[a-z2-7]{20}$'),
  consent_id        text NOT NULL REFERENCES ai_native.egress_consents(consent_id),
  workspace_id      text NOT NULL REFERENCES public.workspaces(workspace_id),
  actor_user_id     text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  reason            text CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 500),
  idempotency_key   text NOT NULL CHECK (idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$'),
  at_utc_ms         bigint NOT NULL CHECK (at_utc_ms BETWEEN 0 AND 9007199254740991),
  CONSTRAINT egress_consent_revocations_consent_unique UNIQUE (consent_id)
);

-- ------------------------------------------------ session provider preferences (DX-240)
CREATE TABLE ai_native.session_provider_preferences (
  preference_id     text PRIMARY KEY CHECK (preference_id ~ '^prf_[a-z2-7]{20}$'),
  session_id        text NOT NULL REFERENCES ai_native.sessions(session_id),
  workspace_id      text NOT NULL REFERENCES public.workspaces(workspace_id),
  actor_user_id     text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  model_profile_ref text NOT NULL CHECK (model_profile_ref ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$'),
  idempotency_key   text NOT NULL CHECK (idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$'),
  created_at_utc_ms bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  CONSTRAINT session_provider_preferences_idempotency_unique UNIQUE (session_id, idempotency_key)
);
CREATE INDEX ai_native_session_provider_preferences_session_idx
  ON ai_native.session_provider_preferences (session_id, created_at_utc_ms DESC, preference_id DESC);

-- ------------------------------------------------ target guards
-- A binding names an attempt of its session, a session of its workspace owned by its actor.
CREATE FUNCTION ai_native.provider_binding_target_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM ai_native.turn_attempts a
      JOIN ai_native.turns t ON t.turn_id = a.turn_id
      JOIN ai_native.sessions s ON s.session_id = t.session_id
     WHERE a.attempt_id = NEW.attempt_id AND s.session_id = NEW.session_id
       AND s.workspace_id = NEW.workspace_id AND s.owner_user_id = NEW.actor_user_id
  ) THEN
    RAISE EXCEPTION 'ai_native.provider_attempt_bindings name an attempt of a session of the same workspace owned by the actor' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

-- A revocation names a consent of the same actor and workspace.
CREATE FUNCTION ai_native.egress_revocation_target_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM ai_native.egress_consents c
     WHERE c.consent_id = NEW.consent_id AND c.workspace_id = NEW.workspace_id AND c.actor_user_id = NEW.actor_user_id
  ) THEN
    RAISE EXCEPTION 'ai_native.egress_consent_revocations name a consent of the same actor and workspace' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

-- A preference names a session of its workspace owned by its actor.
CREATE FUNCTION ai_native.provider_preference_target_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM ai_native.sessions s
     WHERE s.session_id = NEW.session_id AND s.workspace_id = NEW.workspace_id AND s.owner_user_id = NEW.actor_user_id
  ) THEN
    RAISE EXCEPTION 'ai_native.session_provider_preferences name a session of the same workspace owned by the actor' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ai_native_provider_attempt_bindings_target_guard BEFORE INSERT ON ai_native.provider_attempt_bindings
FOR EACH ROW EXECUTE FUNCTION ai_native.provider_binding_target_guard();
CREATE TRIGGER ai_native_egress_consent_revocations_target_guard BEFORE INSERT ON ai_native.egress_consent_revocations
FOR EACH ROW EXECUTE FUNCTION ai_native.egress_revocation_target_guard();
CREATE TRIGGER ai_native_session_provider_preferences_target_guard BEFORE INSERT ON ai_native.session_provider_preferences
FOR EACH ROW EXECUTE FUNCTION ai_native.provider_preference_target_guard();

-- ------------------------------------------------ append-only guards (55000)
CREATE TRIGGER ai_native_provider_attempt_bindings_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.provider_attempt_bindings
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_egress_consents_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.egress_consents
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_egress_consent_revocations_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.egress_consent_revocations
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_session_provider_preferences_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.session_provider_preferences
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.provider_binding_target_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION ai_native.egress_revocation_target_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION ai_native.provider_preference_target_guard() FROM PUBLIC;

REVOKE ALL ON ai_native.provider_attempt_bindings FROM portal_research_runtime;
REVOKE ALL ON ai_native.egress_consents FROM portal_research_runtime;
REVOKE ALL ON ai_native.egress_consent_revocations FROM portal_research_runtime;
REVOKE ALL ON ai_native.session_provider_preferences FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.provider_attempt_bindings TO portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.egress_consents TO portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.egress_consent_revocations TO portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.session_provider_preferences TO portal_research_runtime;

COMMENT ON TABLE ai_native.provider_attempt_bindings IS
  'One immutable provider binding per attempt (DX-237); its id is the bridge request actor_context_ref; never a connection_ref or secret.';
COMMENT ON TABLE ai_native.egress_consents IS
  'Egress consent per actor, workspace, model profile and data classes under one policy digest (DX-239); a policy change makes it STALE.';
COMMENT ON TABLE ai_native.egress_consent_revocations IS
  'One revocation per consent (DX-239); blocks future egress only, never claims recall.';
COMMENT ON TABLE ai_native.session_provider_preferences IS
  'Session provider preferences (DX-240); the latest row wins at the next attempt; no continuation is transferred.';

-- Down migration deliberately retains the append-only provider bindings, consents, revocations and preferences.
SELECT 1;
