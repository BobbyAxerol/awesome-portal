-- AI Native Loop A3-E · the effective analysis budget pinned on the request
-- (A3 §11.3; S12 hand-off "budget mặc định", analysis.service.ts:407; status PROPOSED).
--
-- Two nullable columns on ai_native.analyses, written once on INSERT (the
-- 148 append-only guard and the SELECT / INSERT grant stay; no UPDATE):
-- - budget_ref: `abud:v1:<16 hex>`, the first 16 hex of the sha256 of the
--   canonical basis document;
-- - budget_basis: that document (`ai_native.analysis_budget_basis.v1`): the
--   ceiling (analysis_v1 profile caps), the person's setting as Settings
--   reported it with its revision seq, what was requested, what runs, the
--   bounds the setting lowered and the rule by origin (AGENT lowered to the
--   setting; USER / APPROVAL explicit; the episode scan the setting, else the
--   ceiling).
-- The values that run are in the spec itself (spec_digest, the governor's
-- reservation and the worker job use them); these columns are the
-- provenance. Rows written before this migration keep NULL. Rollback: drop
-- both columns.

ALTER TABLE ai_native.analyses ADD COLUMN budget_ref text
  CONSTRAINT analyses_budget_ref_shape_check CHECK (budget_ref IS NULL OR budget_ref ~ '^abud:v1:[0-9a-f]{16}$');
ALTER TABLE ai_native.analyses ADD COLUMN budget_basis jsonb
  CONSTRAINT analyses_budget_basis_shape_check CHECK (
    budget_basis IS NULL OR (
      jsonb_typeof(budget_basis) = 'object'
      AND budget_basis->>'schema_version' = 'ai_native.analysis_budget_basis.v1'
      AND octet_length(budget_basis::text) <= 4096
    )
  );
ALTER TABLE ai_native.analyses ADD CONSTRAINT analyses_budget_pinned_together_check CHECK ((budget_ref IS NULL) = (budget_basis IS NULL));

COMMENT ON COLUMN ai_native.analyses.budget_ref IS
  'A3-E: ref of the effective-budget basis the request was pinned to (abud:v1:<16 hex>).';
COMMENT ON COLUMN ai_native.analyses.budget_basis IS
  'A3-E: ceiling, the person''s setting (with seq), requested, effective, lowered bounds and rule by origin. Provenance only; the spec carries the values.';
