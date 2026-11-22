-- AI Native Loop ANX-04 wave 1 · workspace drafts, immutable revisions,
-- structured proposals and their state log (S4_COMMON DX-111…DX-118; guide
-- v1.1 G:208-220, G:750-759; status PROPOSED).
--
-- Additive to migrations 145–148.  A draft is a container; its head is the
-- revision with the highest seq (derived, never stored), so no table needs
-- UPDATE.  Revisions are immutable: bytes (bytea ≤ 262 144, valid UTF-8),
-- sha256 digest bound in SQL, plot binding and its digest, kind CREATE |
-- SAVE | APPLY | RESTORE, the previous head as parent.  `UNIQUE(draft_id,
-- seq)` plus the parent-is-previous-head guard make two concurrent head moves
-- unable to both win (compare-and-set, DX-113); Undo is a new RESTORE
-- revision, nothing is deleted (DX-115).  A proposal stores the exact base it
-- was computed on, the edits, the candidate bytes and digests; its state is an
-- append-only log (PROPOSED, then at most one of ACCEPTED / REJECTED /
-- SUPERSEDED); STALE is derived at read time and never written.
--
-- These tables hold no registration and no evidence: a registered version
-- lives upstream (research.*, read-only) and its AI Native receipt in S4-B2's
-- migration 150.  No foreign key into research.*.  No credential, provider
-- payload or tool output is stored.  All *_utc_ms columns are bigint epoch
-- milliseconds.
--
-- Runtime access goes through the existing NOLOGIN `portal_research_runtime`
-- role (no new role, DX-20): SELECT and INSERT only, never UPDATE or DELETE.

CREATE TABLE ai_native.drafts (
  draft_id          text PRIMARY KEY CHECK (draft_id ~ '^dft_[a-z2-7]{20}$'),
  workspace_id      text NOT NULL REFERENCES public.workspaces(workspace_id),
  owner_user_id     text NOT NULL CHECK (char_length(owner_user_id) BETWEEN 1 AND 256),
  alpha_id          text CHECK (alpha_id IS NULL OR alpha_id ~ '^[a-z][a-z0-9-]{2,63}$'),
  origin_kind       text NOT NULL CHECK (origin_kind IN ('BLANK', 'TEMPLATE', 'PARENT_REVISION', 'REGISTERED_VERSION')),
  -- ai_native.draft.v1 origin as stored (template id + digest, parent revision, or upstream version id).
  origin            jsonb NOT NULL CHECK (jsonb_typeof(origin) = 'object' AND octet_length(origin::text) <= 2048),
  session_id        text REFERENCES ai_native.sessions(session_id),
  created_at_utc_ms bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  CHECK (origin->>'kind' = origin_kind),
  -- HF-V1-23: the built-in alpha is installed, never a draft.
  CHECK (alpha_id IS NULL OR alpha_id <> 'delta-rsi-polynomial-alpha')
);
CREATE INDEX ai_native_drafts_workspace_idx ON ai_native.drafts (workspace_id, created_at_utc_ms DESC, draft_id DESC);
CREATE INDEX ai_native_drafts_session_idx ON ai_native.drafts (workspace_id, session_id, created_at_utc_ms DESC, draft_id DESC)
  WHERE session_id IS NOT NULL;

CREATE TABLE ai_native.draft_revisions (
  revision_id               text PRIMARY KEY CHECK (revision_id ~ '^dr_[a-z2-7]{20}$'),
  draft_id                  text NOT NULL REFERENCES ai_native.drafts(draft_id),
  workspace_id              text NOT NULL REFERENCES public.workspaces(workspace_id),
  seq                       integer NOT NULL CHECK (seq >= 1),
  kind                      text NOT NULL CHECK (kind IN ('CREATE', 'SAVE', 'APPLY', 'RESTORE')),
  source_bytes              bytea NOT NULL CHECK (octet_length(source_bytes) <= 262144),
  -- The digest is the sha256 of exactly these bytes; nothing else can claim it.
  source_digest             text NOT NULL CHECK (source_digest ~ '^sha256:[0-9a-f]{64}$'),
  byte_length               integer NOT NULL CHECK (byte_length BETWEEN 0 AND 262144),
  line_count                integer NOT NULL CHECK (line_count BETWEEN 0 AND 262145),
  plot_binding              jsonb NOT NULL CHECK (jsonb_typeof(plot_binding) = 'object' AND octet_length(plot_binding::text) <= 16384),
  binding_digest            text NOT NULL CHECK (binding_digest ~ '^sha256:[0-9a-f]{64}$'),
  parent_revision_id        text REFERENCES ai_native.draft_revisions(revision_id),
  proposal_id               text CHECK (proposal_id IS NULL OR proposal_id ~ '^pp_[a-z2-7]{20}$'),
  restored_from_revision_id text REFERENCES ai_native.draft_revisions(revision_id),
  author                    text NOT NULL CHECK (author IN ('USER', 'AGENT_PROPOSAL')),
  author_user_id            text NOT NULL CHECK (char_length(author_user_id) BETWEEN 1 AND 256),
  author_note               text CHECK (author_note IS NULL OR char_length(author_note) BETWEEN 1 AND 500),
  created_at_utc_ms         bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  UNIQUE (draft_id, seq),
  CHECK (source_digest = 'sha256:' || encode(sha256(source_bytes), 'hex')),
  CHECK (byte_length = octet_length(source_bytes)),
  CHECK (plot_binding->>'schema_version' = 'ai_native.plot_binding.v1'),
  CHECK ((kind = 'CREATE') = (seq = 1)),
  CHECK (kind = 'CREATE' OR parent_revision_id IS NOT NULL),
  CHECK ((kind = 'APPLY') = (proposal_id IS NOT NULL)),
  CHECK ((kind = 'APPLY') = (author = 'AGENT_PROPOSAL')),
  CHECK ((kind = 'RESTORE') = (restored_from_revision_id IS NOT NULL))
);
CREATE INDEX ai_native_draft_revisions_digest_idx ON ai_native.draft_revisions (workspace_id, source_digest, created_at_utc_ms);

CREATE TABLE ai_native.proposals (
  proposal_id            text PRIMARY KEY CHECK (proposal_id ~ '^pp_[a-z2-7]{20}$'),
  draft_id               text NOT NULL REFERENCES ai_native.drafts(draft_id),
  workspace_id           text NOT NULL REFERENCES public.workspaces(workspace_id),
  base_revision_id       text NOT NULL REFERENCES ai_native.draft_revisions(revision_id),
  base_digest            text NOT NULL CHECK (base_digest ~ '^sha256:[0-9a-f]{64}$'),
  -- DX-114: ≤ 64 hunks, replacements ≤ 65 536 bytes in total (checked by the service; bounded here).
  edits                  jsonb NOT NULL CHECK (jsonb_typeof(edits) = 'array' AND jsonb_array_length(edits) BETWEEN 1 AND 64
                                               AND octet_length(edits::text) <= 262144),
  candidate_bytes        bytea NOT NULL CHECK (octet_length(candidate_bytes) <= 262144),
  candidate_digest       text NOT NULL CHECK (candidate_digest ~ '^sha256:[0-9a-f]{64}$'),
  payload_digest         text NOT NULL CHECK (payload_digest ~ '^sha256:[0-9a-f]{64}$'),
  plot_binding_patch     jsonb CHECK (plot_binding_patch IS NULL OR (jsonb_typeof(plot_binding_patch) = 'object' AND octet_length(plot_binding_patch::text) <= 16384)),
  summary                jsonb NOT NULL CHECK (jsonb_typeof(summary) = 'object' AND octet_length(summary::text) <= 8192),
  supersedes_proposal_id text REFERENCES ai_native.proposals(proposal_id),
  created_by_kind        text NOT NULL CHECK (created_by_kind IN ('AGENT', 'USER')),
  session_id             text REFERENCES ai_native.sessions(session_id),
  task_id                text CHECK (task_id IS NULL OR task_id ~ '^tsk_[a-z2-7]{20}$'),
  turn_id                text CHECK (turn_id IS NULL OR turn_id ~ '^trn_[a-z2-7]{20}$'),
  actor_user_id          text NOT NULL CHECK (char_length(actor_user_id) BETWEEN 1 AND 256),
  created_at_utc_ms      bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  CHECK (candidate_digest = 'sha256:' || encode(sha256(candidate_bytes), 'hex'))
);
CREATE INDEX ai_native_proposals_draft_idx ON ai_native.proposals (draft_id, created_at_utc_ms DESC, proposal_id DESC);
CREATE INDEX ai_native_proposals_payload_idx ON ai_native.proposals (draft_id, payload_digest);

-- An APPLY revision names a proposal of the same draft (added after both tables exist).
ALTER TABLE ai_native.draft_revisions
  ADD CONSTRAINT draft_revisions_proposal_fk FOREIGN KEY (proposal_id) REFERENCES ai_native.proposals(proposal_id);

-- Append-only proposal state log: seq 1 is PROPOSED; at most one terminal row follows.
CREATE TABLE ai_native.proposal_states (
  proposal_id           text NOT NULL REFERENCES ai_native.proposals(proposal_id),
  seq                   integer NOT NULL CHECK (seq BETWEEN 1 AND 8),
  state                 text NOT NULL CHECK (state IN ('PROPOSED', 'ACCEPTED', 'REJECTED', 'SUPERSEDED')),
  resulting_revision_id text REFERENCES ai_native.draft_revisions(revision_id),
  reason                text CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 500),
  actor                 text NOT NULL CHECK (char_length(actor) BETWEEN 1 AND 256),
  at_utc_ms             bigint NOT NULL CHECK (at_utc_ms BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (proposal_id, seq),
  UNIQUE (proposal_id, state),
  CHECK ((seq = 1) = (state = 'PROPOSED')),
  CHECK ((state = 'ACCEPTED') = (resulting_revision_id IS NOT NULL))
);
-- One terminal state per proposal: two concurrent applies (or apply + reject) cannot both land; one ACCEPTED at most.
CREATE UNIQUE INDEX ai_native_proposal_states_terminal_idx
  ON ai_native.proposal_states (proposal_id) WHERE state IN ('ACCEPTED', 'REJECTED', 'SUPERSEDED');

-- S4-B1 (DX-126): `draft.read` receipts are ledgered like research reads (V11 §17.6).
ALTER TABLE ai_native.exposure_events DROP CONSTRAINT IF EXISTS exposure_events_group_check;
ALTER TABLE ai_native.exposure_events ADD CONSTRAINT exposure_events_group_check
  CHECK ("group" IN ('alpha_source_version', 'runtime_capabilities', 'data_requested_spec',
                     'run_library_progress', 'evidence_claims', 'split_folds', 'search_trials',
                     'freeze_selection', 'execution_replay_native', 'series_episodes',
                     'compare_lineage', 'reports_artifacts_metadata', 'lexical_discovery',
                     'market_context', 'analysis_results', 'workspace_draft'));

-- Guards: a draft belongs to its session's workspace; a revision to its
-- draft's workspace, with valid UTF-8 bytes, a CREATE parent of the same
-- workspace and any other parent equal to the previous head (seq - 1) of the
-- same draft; a restore source and an apply proposal of the same draft; a
-- proposal's base is a revision of its draft; a state transition follows the
-- PROPOSED row, and ACCEPTED names the APPLY revision of that proposal.
CREATE FUNCTION ai_native.drafts_target_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'drafts' THEN
    IF NEW.session_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM ai_native.sessions s WHERE s.session_id = NEW.session_id AND s.workspace_id = NEW.workspace_id
    ) THEN
      RAISE EXCEPTION 'ai_native.drafts must match its session workspace' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'draft_revisions' THEN
    IF NOT EXISTS (SELECT 1 FROM ai_native.drafts d WHERE d.draft_id = NEW.draft_id AND d.workspace_id = NEW.workspace_id) THEN
      RAISE EXCEPTION 'ai_native.draft_revisions must match its draft workspace' USING ERRCODE = '23514';
    END IF;
    -- Raises 22021 on bytes that are not valid UTF-8.
    PERFORM convert_from(NEW.source_bytes, 'UTF8');
    IF NEW.kind = 'CREATE' THEN
      IF NEW.parent_revision_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM ai_native.draft_revisions p WHERE p.revision_id = NEW.parent_revision_id AND p.workspace_id = NEW.workspace_id
      ) THEN
        RAISE EXCEPTION 'ai_native.draft_revisions CREATE parent must be a revision of the same workspace' USING ERRCODE = '23514';
      END IF;
    ELSIF NOT EXISTS (
      SELECT 1 FROM ai_native.draft_revisions p
       WHERE p.revision_id = NEW.parent_revision_id AND p.draft_id = NEW.draft_id AND p.seq = NEW.seq - 1
    ) THEN
      -- Compare-and-set at the storage layer: the parent must be the head this row follows (DX-113).
      RAISE EXCEPTION 'ai_native.draft_revisions parent must be the previous head of the same draft' USING ERRCODE = '23505';
    END IF;
    IF NEW.restored_from_revision_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM ai_native.draft_revisions r WHERE r.revision_id = NEW.restored_from_revision_id AND r.draft_id = NEW.draft_id
    ) THEN
      RAISE EXCEPTION 'ai_native.draft_revisions restores only a revision of the same draft' USING ERRCODE = '23514';
    END IF;
    IF NEW.proposal_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM ai_native.proposals x
       WHERE x.proposal_id = NEW.proposal_id AND x.draft_id = NEW.draft_id AND x.candidate_digest = NEW.source_digest
    ) THEN
      RAISE EXCEPTION 'ai_native.draft_revisions APPLY carries the candidate bytes of a proposal of the same draft' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'proposals' THEN
    IF NOT EXISTS (
      SELECT 1 FROM ai_native.draft_revisions r
       WHERE r.revision_id = NEW.base_revision_id AND r.draft_id = NEW.draft_id AND r.workspace_id = NEW.workspace_id AND r.source_digest = NEW.base_digest
    ) THEN
      RAISE EXCEPTION 'ai_native.proposals base must be a revision of its draft with the same digest' USING ERRCODE = '23514';
    END IF;
    IF NEW.supersedes_proposal_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM ai_native.proposals x WHERE x.proposal_id = NEW.supersedes_proposal_id AND x.draft_id = NEW.draft_id
    ) THEN
      RAISE EXCEPTION 'ai_native.proposals supersedes only a proposal of the same draft' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'proposal_states' THEN
    IF NEW.seq > 1 AND NOT EXISTS (
      SELECT 1 FROM ai_native.proposal_states s WHERE s.proposal_id = NEW.proposal_id AND s.state = 'PROPOSED'
    ) THEN
      RAISE EXCEPTION 'ai_native.proposal_states transitions follow the PROPOSED row' USING ERRCODE = '23514';
    END IF;
    IF NEW.state = 'ACCEPTED' AND NOT EXISTS (
      SELECT 1 FROM ai_native.draft_revisions r WHERE r.revision_id = NEW.resulting_revision_id AND r.kind = 'APPLY' AND r.proposal_id = NEW.proposal_id
    ) THEN
      RAISE EXCEPTION 'ai_native.proposal_states ACCEPTED names the APPLY revision of its proposal' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ai_native_drafts_target_guard
BEFORE INSERT ON ai_native.drafts
FOR EACH ROW EXECUTE FUNCTION ai_native.drafts_target_guard();

CREATE TRIGGER ai_native_draft_revisions_target_guard
BEFORE INSERT ON ai_native.draft_revisions
FOR EACH ROW EXECUTE FUNCTION ai_native.drafts_target_guard();

CREATE TRIGGER ai_native_proposals_target_guard
BEFORE INSERT ON ai_native.proposals
FOR EACH ROW EXECUTE FUNCTION ai_native.drafts_target_guard();

CREATE TRIGGER ai_native_proposal_states_target_guard
BEFORE INSERT ON ai_native.proposal_states
FOR EACH ROW EXECUTE FUNCTION ai_native.drafts_target_guard();

-- Append-only guards (same function as migration 145).
CREATE TRIGGER ai_native_drafts_append_only_guard
BEFORE UPDATE OR DELETE ON ai_native.drafts
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

CREATE TRIGGER ai_native_draft_revisions_append_only_guard
BEFORE UPDATE OR DELETE ON ai_native.draft_revisions
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

CREATE TRIGGER ai_native_proposals_append_only_guard
BEFORE UPDATE OR DELETE ON ai_native.proposals
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

CREATE TRIGGER ai_native_proposal_states_append_only_guard
BEFORE UPDATE OR DELETE ON ai_native.proposal_states
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.drafts_target_guard() FROM PUBLIC;

REVOKE ALL ON ai_native.drafts, ai_native.draft_revisions, ai_native.proposals, ai_native.proposal_states FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.drafts, ai_native.draft_revisions, ai_native.proposals, ai_native.proposal_states
  TO portal_research_runtime;

COMMENT ON TABLE ai_native.drafts IS
  'Workspace drafts (DX-112): a container; the head is the highest-seq revision (derived). Owner writes in V1; members read.';
COMMENT ON TABLE ai_native.draft_revisions IS
  'Immutable draft revisions (DX-112, DX-113, DX-115): bytes with an SQL-bound sha256, plot binding, CAS by UNIQUE(draft_id, seq) and the parent-is-previous-head guard; Undo is a RESTORE row.';
COMMENT ON TABLE ai_native.proposals IS
  'Structured proposals (DX-114): exact base, line edits, candidate bytes and digests, payload digest; never applied by themselves.';
COMMENT ON TABLE ai_native.proposal_states IS
  'Append-only proposal state log: PROPOSED then at most one of ACCEPTED (with its APPLY revision), REJECTED, SUPERSEDED; STALE is derived, never stored.';

-- Down migration deliberately retains the append-only drafts, revisions and proposals.
SELECT 1;
