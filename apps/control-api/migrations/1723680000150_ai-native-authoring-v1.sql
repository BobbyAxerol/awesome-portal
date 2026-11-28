-- AI Native Loop ANX-04 wave 1 · previews, Check candidate validations and
-- DRAFT registration receipts (S4_COMMON DX-119…DX-125; guide v1.1
-- G:408-430, G:1081-1093, G:1331-1343; status PROPOSED).
--
-- Additive to migrations 145–149.  A preview (`pv_` target, `vt_` E2 test)
-- names exactly one internal analysis row of kind ALPHA_PREVIEW (its attempts,
-- outbox row, reservation and artifacts reuse the S3 machinery unchanged) or,
-- when an identical SUCCEEDED preview exists, the preview it reuses (no job).
-- `request_seq` is per draft and orders "latest request wins" (DX-122); the
-- current preview is derived at read time, never stored.  A validation keeps
-- the upstream Import parse and gate receipts verbatim (`rasrc…`, `rgate…`
-- are upstream ids, never minted here).  A registration receipt stores the
-- upstream `research.alpha-registration.v1` response verbatim, or the
-- existing version a digest claim already held; one receipt per workspace and
-- source digest (UNIQUE), so a duplicate click or a crash replay never makes a
-- second one.  Nothing here activates, publishes or reads evidence.
--
-- The analysis kind CHECK gains ALPHA_PREVIEW (definition alpha_preview.v1)
-- and the outbox subject CHECK gains ai_native.preview.v1, the way 148
-- widened the interactions kind.  Reservations keep profile analysis_v1 (the
-- preview shares the governor slot, Q-04).  The public analysis API never
-- returns an ALPHA_PREVIEW row (filtered in the service, DX-119).
--
-- No foreign key into research.*.  No credential, provider payload, metric
-- or QuantBT result is stored.  All *_utc_ms columns are bigint epoch ms.
-- Runtime access goes through the existing NOLOGIN `portal_research_runtime`
-- role: SELECT and INSERT only, never UPDATE or DELETE.

-- ------------------------------------------------ widen the S3 CHECKs (DX-119)
-- The 148 column CHECKs carry generated names; drop them by definition so the
-- widening does not depend on a name, then add named constraints.
DO $$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT c.conname, c.conrelid::regclass::text AS relation
      FROM pg_constraint c
     WHERE c.contype = 'c'
       AND ((c.conrelid = 'ai_native.analyses'::regclass
             AND (pg_get_constraintdef(c.oid) LIKE '%CANDLE_FEATURES%' OR pg_get_constraintdef(c.oid) LIKE '%candle_features.v1%')
             AND pg_get_constraintdef(c.oid) NOT LIKE '%spec%')
         OR (c.conrelid = 'ai_native.job_outbox'::regclass AND pg_get_constraintdef(c.oid) LIKE '%ai_native.analysis.v1%'))
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', item.relation, item.conname);
  END LOOP;
END;
$$;

ALTER TABLE ai_native.analyses ADD CONSTRAINT analyses_kind_check
  CHECK (kind IN ('CANDLE_FEATURES', 'EPISODES', 'EVENT_STUDY', 'FORMULA', 'ALPHA_PREVIEW'));
ALTER TABLE ai_native.analyses ADD CONSTRAINT analyses_definition_version_check
  CHECK (definition_version IN ('candle_features.v1', 'episodes.v1', 'event_study.v1', 'formula.v1', 'alpha_preview.v1'));
-- An internal preview analysis always reads a market binding and never widens labels.
ALTER TABLE ai_native.analyses ADD CONSTRAINT analyses_alpha_preview_check
  CHECK (kind <> 'ALPHA_PREVIEW' OR (definition_version = 'alpha_preview.v1' AND binding_ref IS NOT NULL AND labels_allowed = false
         AND allowance_grant_ref IS NULL));
ALTER TABLE ai_native.job_outbox ADD CONSTRAINT job_outbox_subject_check
  CHECK (subject IN ('ai_native.analysis.v1', 'ai_native.preview.v1'));

-- ------------------------------------------------------------------ previews

CREATE TABLE ai_native.previews (
  preview_id             text PRIMARY KEY CHECK (preview_id ~ '^(pv|vt)_[a-z2-7]{20}$'),
  workspace_id           text NOT NULL REFERENCES public.workspaces(workspace_id),
  draft_id               text NOT NULL REFERENCES ai_native.drafts(draft_id),
  session_id             text REFERENCES ai_native.sessions(session_id),
  actor_user_id          text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  origin                 text NOT NULL CHECK (origin IN ('USER', 'AGENT', 'VALIDATION')),
  mode                   text NOT NULL CHECK (mode IN ('TARGET', 'OVERLAP', 'PREFIX_INVARIANCE', 'REFACTOR_PARITY')),
  request_seq            integer NOT NULL CHECK (request_seq BETWEEN 1 AND 1000000),
  -- ai_native.preview_spec as resolved by the server (target ref with digest, pins, window, binding digest).
  spec                   jsonb NOT NULL CHECK (jsonb_typeof(spec) = 'object' AND octet_length(spec::text) <= 32768),
  spec_digest            text NOT NULL CHECK (spec_digest ~ '^sha256:[0-9a-f]{64}$'),
  source_digest          text NOT NULL CHECK (source_digest ~ '^sha256:[0-9a-f]{64}$'),
  baseline_digest        text CHECK (baseline_digest IS NULL OR baseline_digest ~ '^sha256:[0-9a-f]{64}$'),
  pins_digest            text NOT NULL CHECK (pins_digest ~ '^sha256:[0-9a-f]{64}$'),
  -- DX-122 reuse key: (source, baseline, pins, plot binding, market binding, window, loader strategy).
  reuse_key              text NOT NULL CHECK (reuse_key ~ '^sha256:[0-9a-f]{64}$'),
  loader_preferred       text NOT NULL CHECK (loader_preferred IN ('RESEARCH_CHILD', 'DEFINITION_FILE')),
  analysis_id            text UNIQUE REFERENCES ai_native.analyses(analysis_id),
  reused_from_preview_id text REFERENCES ai_native.previews(preview_id),
  created_at_utc_ms      bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  UNIQUE (draft_id, request_seq),
  CHECK ((mode = 'TARGET') = (preview_id LIKE 'pv\_%')),
  -- Exactly one source of points: its own job, or the identical preview it reuses.
  CHECK ((analysis_id IS NULL) <> (reused_from_preview_id IS NULL)),
  CHECK (spec->>'mode' = mode)
);
CREATE INDEX ai_native_previews_draft_idx ON ai_native.previews (draft_id, mode, request_seq DESC);
CREATE INDEX ai_native_previews_session_idx ON ai_native.previews (session_id, created_at_utc_ms) WHERE session_id IS NOT NULL;
CREATE INDEX ai_native_previews_reuse_idx ON ai_native.previews (workspace_id, reuse_key, created_at_utc_ms DESC);

-- --------------------------------------------------------------- validations

CREATE TABLE ai_native.validations (
  validation_id     text PRIMARY KEY CHECK (validation_id ~ '^val_[a-z2-7]{20}$'),
  workspace_id      text NOT NULL REFERENCES public.workspaces(workspace_id),
  draft_id          text NOT NULL REFERENCES ai_native.drafts(draft_id),
  revision_id       text NOT NULL REFERENCES ai_native.draft_revisions(revision_id),
  actor_user_id     text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  session_id        text REFERENCES ai_native.sessions(session_id),
  source_digest     text NOT NULL CHECK (source_digest ~ '^sha256:[0-9a-f]{64}$'),
  outcome           text NOT NULL CHECK (outcome IN ('PASS', 'FAIL', 'PARSE_FAILED', 'REGISTERED_BYTES')),
  statement         text NOT NULL CHECK (char_length(statement) BETWEEN 1 AND 500),
  -- Upstream research.alpha-source.v1 / research.alpha-import-gates.v1 documents, verbatim.
  upstream_parse    jsonb CHECK (upstream_parse IS NULL OR (jsonb_typeof(upstream_parse) = 'object' AND octet_length(upstream_parse::text) <= 65536)),
  upstream_gates    jsonb CHECK (upstream_gates IS NULL OR (jsonb_typeof(upstream_gates) = 'object' AND octet_length(upstream_gates::text) <= 65536)),
  registry_match    jsonb CHECK (registry_match IS NULL OR (jsonb_typeof(registry_match) = 'object' AND octet_length(registry_match::text) <= 1024)),
  e2_preview_ids    jsonb NOT NULL CHECK (jsonb_typeof(e2_preview_ids) = 'array' AND jsonb_array_length(e2_preview_ids) <= 3),
  source_file_ref   text CHECK (source_file_ref IS NULL OR source_file_ref ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$'),
  gate_receipt_id   text CHECK (gate_receipt_id IS NULL OR gate_receipt_id ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$'),
  expires_at_utc_ms bigint CHECK (expires_at_utc_ms IS NULL OR expires_at_utc_ms BETWEEN 0 AND 9007199254740991),
  created_at_utc_ms bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  CHECK ((outcome IN ('PASS', 'FAIL')) = (upstream_gates IS NOT NULL AND gate_receipt_id IS NOT NULL)),
  CHECK ((outcome = 'REGISTERED_BYTES') = (registry_match IS NOT NULL)),
  CHECK (outcome = 'PARSE_FAILED' OR outcome = 'REGISTERED_BYTES' OR upstream_parse IS NOT NULL)
);
CREATE INDEX ai_native_validations_digest_idx ON ai_native.validations (workspace_id, source_digest, created_at_utc_ms DESC);
CREATE INDEX ai_native_validations_draft_idx ON ai_native.validations (draft_id, created_at_utc_ms DESC);

-- ------------------------------------------------------------- registrations

CREATE TABLE ai_native.registrations (
  registration_id   text PRIMARY KEY CHECK (registration_id ~ '^reg_[a-z2-7]{20}$'),
  workspace_id      text NOT NULL REFERENCES public.workspaces(workspace_id),
  draft_id          text NOT NULL REFERENCES ai_native.drafts(draft_id),
  revision_id       text NOT NULL REFERENCES ai_native.draft_revisions(revision_id),
  validation_id     text NOT NULL REFERENCES ai_native.validations(validation_id),
  actor_user_id     text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  mode              text NOT NULL CHECK (mode IN ('NEW', 'REUSED_EXISTING')),
  recovered         boolean NOT NULL,
  alpha_id          text NOT NULL CHECK (alpha_id ~ '^[a-z][a-z0-9-]{2,63}$' AND alpha_id <> 'delta-rsi-polynomial-alpha'),
  alpha_version_id  text NOT NULL CHECK (alpha_version_id ~ '^av_[A-Za-z0-9][A-Za-z0-9_.-]{0,190}$'),
  version_label     text CHECK (version_label IS NULL OR char_length(version_label) BETWEEN 1 AND 200),
  lifecycle_state   text NOT NULL CHECK (lifecycle_state IN ('DRAFT', 'ACTIVE', 'SUPERSEDED', 'ABANDONED')),
  source_digest     text NOT NULL CHECK (source_digest ~ '^sha256:[0-9a-f]{64}$'),
  gate_receipt_id   text CHECK (gate_receipt_id IS NULL OR gate_receipt_id ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$'),
  -- research.alpha-registration.v1 as upstream answered (NEW only), verbatim.
  upstream          jsonb CHECK (upstream IS NULL OR (jsonb_typeof(upstream) = 'object' AND octet_length(upstream::text) <= 65536)),
  created_at_utc_ms bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  -- DX-125 / Q-02: one AI Native registration per workspace and exact bytes.
  UNIQUE (workspace_id, source_digest),
  CHECK ((mode = 'NEW') = (upstream IS NOT NULL)),
  CHECK (mode = 'REUSED_EXISTING' OR NOT recovered),
  CHECK (mode = 'REUSED_EXISTING' OR lifecycle_state = 'DRAFT')
);
CREATE INDEX ai_native_registrations_version_idx ON ai_native.registrations (workspace_id, alpha_version_id);
CREATE INDEX ai_native_registrations_draft_idx ON ai_native.registrations (draft_id, created_at_utc_ms DESC);

-- Guards: every row belongs to its draft's workspace; a preview's analysis is
-- an ALPHA_PREVIEW of the same workspace and a reused preview is of the same
-- workspace; a validation names a revision of its draft with the same digest;
-- a registration names a validation of the same workspace, draft, revision
-- and digest.
CREATE FUNCTION ai_native.authoring_target_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM ai_native.drafts d WHERE d.draft_id = NEW.draft_id AND d.workspace_id = NEW.workspace_id) THEN
    RAISE EXCEPTION 'ai_native.% must match its draft workspace', TG_TABLE_NAME USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'previews' THEN
    IF NEW.session_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM ai_native.sessions s WHERE s.session_id = NEW.session_id AND s.workspace_id = NEW.workspace_id
    ) THEN
      RAISE EXCEPTION 'ai_native.previews must match its session workspace' USING ERRCODE = '23514';
    END IF;
    IF NEW.analysis_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM ai_native.analyses a
       WHERE a.analysis_id = NEW.analysis_id AND a.workspace_id = NEW.workspace_id AND a.kind = 'ALPHA_PREVIEW'
    ) THEN
      RAISE EXCEPTION 'ai_native.previews names an ALPHA_PREVIEW analysis of its workspace' USING ERRCODE = '23514';
    END IF;
    IF NEW.reused_from_preview_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM ai_native.previews p
       WHERE p.preview_id = NEW.reused_from_preview_id AND p.workspace_id = NEW.workspace_id AND p.reuse_key = NEW.reuse_key
         AND p.analysis_id IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'ai_native.previews reuses an identical preview of its workspace that ran a job' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'validations' THEN
    IF NOT EXISTS (
      SELECT 1 FROM ai_native.draft_revisions r
       WHERE r.revision_id = NEW.revision_id AND r.draft_id = NEW.draft_id AND r.source_digest = NEW.source_digest
    ) THEN
      RAISE EXCEPTION 'ai_native.validations names a revision of its draft with the same digest' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'registrations' THEN
    IF NOT EXISTS (
      SELECT 1 FROM ai_native.validations v
       WHERE v.validation_id = NEW.validation_id AND v.workspace_id = NEW.workspace_id AND v.draft_id = NEW.draft_id
         AND v.revision_id = NEW.revision_id AND v.source_digest = NEW.source_digest
    ) THEN
      RAISE EXCEPTION 'ai_native.registrations names a validation of the same bytes' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ai_native_previews_target_guard
BEFORE INSERT ON ai_native.previews
FOR EACH ROW EXECUTE FUNCTION ai_native.authoring_target_guard();
CREATE TRIGGER ai_native_validations_target_guard
BEFORE INSERT ON ai_native.validations
FOR EACH ROW EXECUTE FUNCTION ai_native.authoring_target_guard();
CREATE TRIGGER ai_native_registrations_target_guard
BEFORE INSERT ON ai_native.registrations
FOR EACH ROW EXECUTE FUNCTION ai_native.authoring_target_guard();

-- Append-only guards (same function as migration 145).
CREATE TRIGGER ai_native_previews_append_only_guard
BEFORE UPDATE OR DELETE ON ai_native.previews
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_validations_append_only_guard
BEFORE UPDATE OR DELETE ON ai_native.validations
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_registrations_append_only_guard
BEFORE UPDATE OR DELETE ON ai_native.registrations
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.authoring_target_guard() FROM PUBLIC;

REVOKE ALL ON ai_native.previews, ai_native.validations, ai_native.registrations FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.previews, ai_native.validations, ai_native.registrations TO portal_research_runtime;

COMMENT ON TABLE ai_native.previews IS
  'Append-only previews (DX-119, DX-122): one ALPHA_PREVIEW analysis or the identical preview reused; latest request wins per draft and mode (derived). Never a QuantBT result.';
COMMENT ON TABLE ai_native.validations IS
  'Append-only Check candidate records (DX-124): upstream parse and gate receipts kept verbatim on exact bytes; STALE and EXPIRED are derived.';
COMMENT ON TABLE ai_native.registrations IS
  'Append-only DRAFT registration receipts (DX-125): upstream research.alpha-registration.v1 verbatim or the existing version; one per workspace and digest; never activated.';

-- Down migration deliberately retains the append-only authoring records and the widened CHECKs.
SELECT 1;
