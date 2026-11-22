-- AI Native Loop S11-B1 · drafts / authoring closeout (BR-59, BR-115;
-- S11_COMMON DX-300, DX-301; addendum V1.1-A1 §6.1; status PROPOSED).
--
-- Additive to migrations 145–158 in effect: no table, column, row, trigger,
-- index, function or grant of 145…158 is dropped or renamed.  Two touches on
-- existing tables:
--
-- 1. `draft_revisions.contract_summary` (BR-59): a new nullable column
--    (metadata-only in PostgreSQL) holding what the static `ALPHA_CONTRACT`
--    read of the revision's bytes found (`state`, typed `reason_code`, the
--    declared `version_label`), written in the same INSERT as the revision.
--    NULL on every revision stored before this migration: the service reads
--    those bytes again when it has them and otherwise answers NOT_PARSED, so
--    no row claims a version it was never read for.  Revisions stay
--    append-only (the 149 guard refuses UPDATE / DELETE), so nothing is
--    backfilled.
-- 2. `drafts.origin_kind` (BR-115): the 149 column CHECK
--    (`drafts_origin_kind_check`, the PostgreSQL name of an inline column
--    CHECK) admits one more value, ANALYSIS, through a purpose-named
--    replacement (`drafts_origin_kind_shape_check`) that also requires an
--    ANALYSIS origin to name its analysis and its source mapping.  Every row
--    the old CHECK admitted is admitted by the new one; the 149 table CHECK
--    `origin->>'kind' = origin_kind` is untouched.
--
-- Constraint names (DX-192): the added CHECKs are named by purpose
-- (`*_shape_check`), which no inline column CHECK takes.  No credential,
-- Portal user object, provider payload, metric value or source byte is
-- stored in the new column.  Runtime access is unchanged: the existing
-- NOLOGIN `portal_research_runtime` role keeps SELECT and INSERT only.

-- ------------------------------------------------ revision contract summary (BR-59)
ALTER TABLE ai_native.draft_revisions ADD COLUMN contract_summary jsonb;
ALTER TABLE ai_native.draft_revisions ADD CONSTRAINT draft_revisions_contract_summary_shape_check CHECK (
  -- COALESCE: a missing key reads NULL, which a CHECK would let through; it is refused instead (lead, S11 DB lane).
  contract_summary IS NULL OR COALESCE((
    jsonb_typeof(contract_summary) = 'object'
    AND octet_length(contract_summary::text) <= 1024
    AND contract_summary->>'state' IN ('PARSED', 'NO_CONTRACT', 'PARSE_FAILED')
    -- A parsed contract carries no reason; every other state names one.
    AND ((contract_summary->>'state' = 'PARSED') = (jsonb_typeof(contract_summary->'reason_code') = 'null'))
    AND (jsonb_typeof(contract_summary->'version_label') = 'null'
      OR contract_summary->>'version_label' ~ '^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$')
  ), false)
);

-- ------------------------------------------------ draft origin ANALYSIS (BR-115)
ALTER TABLE ai_native.drafts DROP CONSTRAINT drafts_origin_kind_check;
ALTER TABLE ai_native.drafts ADD CONSTRAINT drafts_origin_kind_shape_check CHECK (
  origin_kind IN ('BLANK', 'TEMPLATE', 'PARENT_REVISION', 'REGISTERED_VERSION', 'ANALYSIS')
  AND (origin_kind <> 'ANALYSIS' OR COALESCE((
    origin->>'analysis_id' ~ '^an_[a-z2-7]{20}$'
    AND origin->>'attempt_id' ~ '^ana_[a-z2-7]{20}$'
    AND jsonb_typeof(origin->'attempt_ordinal') = 'number'
    AND jsonb_typeof(origin->'source_map') = 'object'
  ), false))
);

COMMENT ON COLUMN ai_native.draft_revisions.contract_summary IS
  'S11-B1 (BR-59): static ALPHA_CONTRACT read of these bytes (state, reason_code, declared version_label); NULL before migration 159. A declared label, never a registered version.';

-- Down migration deliberately retains the column, its rows and the wider origin CHECK.
SELECT 1;
