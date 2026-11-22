-- AI Native Loop S10-B2 · memory, exposure and profile closeout (BR-30,
-- BR-31, BR-33, BR-84, F5-02; S10_COMMON DX-291, DX-295; status PROPOSED).
--
-- Additive to migrations 145–157.  Nothing of 145…157 is dropped, renamed
-- or re-added; the one touch on an existing table is a new nullable column
-- (`exposure_events.facts`, metadata-only in PostgreSQL) with its own named
-- CHECK and one partial unique index on the same table.
--
-- 1. `exposure_events.facts` (BR-31): the guide v1.1 §17.6 facts of a row
--    delivered under FEATURE_AI_NATIVE_CONTEXT_V1 (purpose, information set,
--    evaluation unit, typed absences for coverage / source availability /
--    branch, the conservative holdout touch).  NULL for every row written
--    before this migration or without the flag: no row claims a fact.
-- 2. One PROMPT row per (turn, source) (BR-30): a retry of a turn never
--    ledgers the same manifest source twice.
-- 3. `record_acceptances` (BR-33, DX-295): the user acceptance of one AGENT
--    PROPOSED observation or assessment, one per record; the record body is
--    never rewritten (the projection reads RECORDED from this row).
-- 4. `profile_core_entries` and `profile_core_revisions` (BR-84, DX-295):
--    core idea / invariant entries (drafts until named) and the approved
--    sets, one gapless revision chain per (workspace, alpha); the unique key
--    is the revision CAS, so two concurrent approvals cannot both win.
-- 5. `lexical_observed_terms` (F5-02): parameter names and absence codes
--    readers observed, per workspace, append-only (the service reads ≤ 500).
--
-- Constraint names (DX-192): inline column CHECKs keep the PostgreSQL names
-- `<table>_<column>_check`; every added table CHECK is named by its purpose
-- (`*_shape_check`), which no column CHECK takes.  No credential, Portal user
-- object, provider payload, metric value or model text is stored.  No
-- foreign key into research.*.  `*_utc_ms` columns are bigint epoch
-- milliseconds.  Runtime access goes through the existing NOLOGIN
-- `portal_research_runtime` role: SELECT and INSERT only.

-- ------------------------------------------------ exposure facts (BR-31)
ALTER TABLE ai_native.exposure_events ADD COLUMN facts jsonb;
ALTER TABLE ai_native.exposure_events ADD CONSTRAINT exposure_events_facts_shape_check CHECK (
  facts IS NULL OR (
    jsonb_typeof(facts) = 'object'
    AND octet_length(facts::text) <= 4096
    AND facts->>'schema_version' = 'ai_native.exposure_facts.v1'
    -- §17.6: never "untouched"; the holdout touch stays the conservative answer while coverage is absent.
    AND facts->>'holdout_touch' = 'EXPOSURE_REQUIRES_REVIEW'
  )
);

-- ------------------------------------------------ one PROMPT row per turn and source (BR-30)
CREATE UNIQUE INDEX ai_native_exposure_events_prompt_once_idx
  ON ai_native.exposure_events (turn_id, operation_id, "group", md5(ref::text))
  WHERE channel = 'PROMPT' AND turn_id IS NOT NULL;

-- ------------------------------------------------ record acceptances (BR-33, DX-295)
CREATE TABLE ai_native.record_acceptances (
  acceptance_id text PRIMARY KEY CHECK (acceptance_id ~ '^rac_[a-z2-7]{20}$'),
  workspace_id  text NOT NULL REFERENCES public.workspaces(workspace_id),
  record_id     text NOT NULL UNIQUE REFERENCES ai_native.profile_records(record_id),
  actor_user_id text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  at_utc_ms     bigint NOT NULL CHECK (at_utc_ms BETWEEN 0 AND 9007199254740991)
);

-- ------------------------------------------------ core idea / invariant entries (BR-84)
CREATE TABLE ai_native.profile_core_entries (
  entry_id          text PRIMARY KEY CHECK (entry_id ~ '^cor_[a-z2-7]{20}$'),
  workspace_id      text NOT NULL REFERENCES public.workspaces(workspace_id),
  alpha_id          text NOT NULL CHECK (alpha_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$'),
  kind              text NOT NULL CHECK (kind IN ('CORE_IDEA', 'INVARIANT')),
  text              text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 2000),
  refs              jsonb NOT NULL,
  author_user_id    text NOT NULL CHECK (char_length(author_user_id) BETWEEN 1 AND 256),
  author_source     text NOT NULL CHECK (author_source IN ('USER', 'AGENT')),
  session_id        text REFERENCES ai_native.sessions(session_id),
  created_at_utc_ms bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  -- At most 16 cited refs, bounded like a record's.
  CONSTRAINT profile_core_entries_refs_shape_check CHECK (
    jsonb_typeof(refs) = 'array' AND jsonb_array_length(refs) <= 16 AND octet_length(refs::text) <= 16384
  )
);
CREATE INDEX ai_native_profile_core_entries_list_idx
  ON ai_native.profile_core_entries (workspace_id, alpha_id, created_at_utc_ms DESC, entry_id DESC);

-- ------------------------------------------------ approved core sets (BR-84, DX-295)
CREATE TABLE ai_native.profile_core_revisions (
  core_revision_id    text PRIMARY KEY CHECK (core_revision_id ~ '^crv_[a-z2-7]{20}$'),
  workspace_id        text NOT NULL REFERENCES public.workspaces(workspace_id),
  alpha_id            text NOT NULL CHECK (alpha_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$'),
  -- Gapless per (workspace, alpha); the unique key separates concurrent approvals (the CAS).
  revision_seq        integer NOT NULL CHECK (revision_seq >= 1),
  core_idea_entry_id  text REFERENCES ai_native.profile_core_entries(entry_id),
  invariant_entry_ids jsonb NOT NULL,
  actor_user_id       text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  at_utc_ms           bigint NOT NULL CHECK (at_utc_ms BETWEEN 0 AND 9007199254740991),
  CONSTRAINT profile_core_revisions_invariants_shape_check CHECK (
    jsonb_typeof(invariant_entry_ids) = 'array' AND jsonb_array_length(invariant_entry_ids) <= 16
  ),
  UNIQUE (workspace_id, alpha_id, revision_seq)
);

-- ------------------------------------------------ observed lexical terms (F5-02)
CREATE TABLE ai_native.lexical_observed_terms (
  workspace_id       text NOT NULL REFERENCES public.workspaces(workspace_id),
  kind               text NOT NULL CHECK (kind IN ('REASON_CODE', 'PARAMETER')),
  term               text NOT NULL CHECK (char_length(term) BETWEEN 1 AND 160),
  source_operation   text NOT NULL CHECK (source_operation ~ '^(research|aiNative)[A-Za-z0-9]{2,120}$'),
  run_id             text CHECK (run_id IS NULL OR run_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'),
  observed_at_utc_ms bigint NOT NULL CHECK (observed_at_utc_ms BETWEEN 0 AND 9007199254740991),
  -- The term grammar the index admits (REASON / PARAMETER patterns of lexical-index.ts).
  CONSTRAINT lexical_observed_terms_term_shape_check CHECK (
    (kind = 'REASON_CODE' AND term ~ '^[A-Z][A-Z0-9_]{2,159}$') OR (kind = 'PARAMETER' AND term ~ '^[A-Za-z][A-Za-z0-9_]{0,63}$')
  ),
  PRIMARY KEY (workspace_id, kind, term)
);
CREATE INDEX ai_native_lexical_observed_terms_read_idx
  ON ai_native.lexical_observed_terms (workspace_id, observed_at_utc_ms ASC, kind ASC, term ASC);

-- ---------------------------------------------------------------------- guards
-- Target guards (DX-162: every NEW.<column> sits inside its own table-name IF branch).
CREATE FUNCTION ai_native.memory_v2_target_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'record_acceptances' THEN
    -- Only an AGENT PROPOSED observation or assessment of the same workspace is accepted; a decision has its own state log.
    IF NOT EXISTS (
      SELECT 1 FROM ai_native.profile_records r
       WHERE r.record_id = NEW.record_id AND r.workspace_id = NEW.workspace_id
         AND r.kind IN ('OBSERVATION', 'ASSESSMENT') AND r.author_source = 'AGENT' AND r.body->>'review_status' = 'PROPOSED'
    ) THEN
      RAISE EXCEPTION 'ai_native.record_acceptances name an AGENT PROPOSED observation or assessment of the same workspace' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'profile_core_entries' THEN
    IF NEW.session_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM ai_native.sessions s WHERE s.session_id = NEW.session_id AND s.workspace_id = NEW.workspace_id) THEN
      RAISE EXCEPTION 'ai_native.profile_core_entries name a session of the same workspace' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'profile_core_revisions' THEN
    -- The core idea is a CORE_IDEA entry and every invariant an INVARIANT entry of the same workspace and alpha.
    IF NEW.core_idea_entry_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM ai_native.profile_core_entries e
       WHERE e.entry_id = NEW.core_idea_entry_id AND e.workspace_id = NEW.workspace_id AND e.alpha_id = NEW.alpha_id AND e.kind = 'CORE_IDEA'
    ) THEN
      RAISE EXCEPTION 'ai_native.profile_core_revisions name a CORE_IDEA entry of the same alpha' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(NEW.invariant_entry_ids) AS x(entry_id)
       WHERE NOT EXISTS (
         SELECT 1 FROM ai_native.profile_core_entries e
          WHERE e.entry_id = x.entry_id AND e.workspace_id = NEW.workspace_id AND e.alpha_id = NEW.alpha_id AND e.kind = 'INVARIANT'
       )
    ) THEN
      RAISE EXCEPTION 'ai_native.profile_core_revisions name INVARIANT entries of the same alpha' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ai_native_record_acceptances_target_guard BEFORE INSERT ON ai_native.record_acceptances
FOR EACH ROW EXECUTE FUNCTION ai_native.memory_v2_target_guard();
CREATE TRIGGER ai_native_profile_core_entries_target_guard BEFORE INSERT ON ai_native.profile_core_entries
FOR EACH ROW EXECUTE FUNCTION ai_native.memory_v2_target_guard();
CREATE TRIGGER ai_native_profile_core_revisions_target_guard BEFORE INSERT ON ai_native.profile_core_revisions
FOR EACH ROW EXECUTE FUNCTION ai_native.memory_v2_target_guard();

-- Append-only guards (same function as migration 145) on every new table (55000).
CREATE TRIGGER ai_native_record_acceptances_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.record_acceptances
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_profile_core_entries_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.profile_core_entries
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_profile_core_revisions_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.profile_core_revisions
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();
CREATE TRIGGER ai_native_lexical_observed_terms_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.lexical_observed_terms
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.memory_v2_target_guard() FROM PUBLIC;

REVOKE ALL ON ai_native.record_acceptances, ai_native.profile_core_entries, ai_native.profile_core_revisions, ai_native.lexical_observed_terms
  FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.record_acceptances, ai_native.profile_core_entries, ai_native.profile_core_revisions, ai_native.lexical_observed_terms
  TO portal_research_runtime;

COMMENT ON COLUMN ai_native.exposure_events.facts IS
  'Guide v1.1 §17.6 facts of a row delivered under context v1 (BR-31): purpose, information set, evaluation unit, typed absences; NULL = not recorded.';
COMMENT ON TABLE ai_native.record_acceptances IS
  'User acceptances of AGENT PROPOSED observations / assessments (DX-295): one per record; the body is never rewritten.';
COMMENT ON TABLE ai_native.profile_core_entries IS
  'Core idea and invariant entries of an alpha (BR-84): drafts until an approved core revision names them; never deleted.';
COMMENT ON TABLE ai_native.profile_core_revisions IS
  'Approved core sets (BR-84, DX-295): gapless per (workspace, alpha); the unique key is the CAS of an approval.';
COMMENT ON TABLE ai_native.lexical_observed_terms IS
  'Parameter names and absence codes observed in read receipts (F5-02), per workspace, append-only; the index reads at most 500.';

-- Down migration deliberately retains the append-only rows and the facts column.
SELECT 1;
