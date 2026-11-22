-- AI Native Loop ANX-08 · usage v2: one facts row per inserted usage receipt
-- (S8_COMMON DX-246, DX-252; status PROPOSED).
--
-- A side table next to `ai_native.usage_receipts` (migration 145, untouched,
-- Q-11): the receipt facts the 145 row does not keep (model profile, mapping
-- version, usage schema, the receipt's own availability, cache outcome,
-- category basis, cache-write buckets, reasoning tokens inside output, cost
-- state and pricing ref).  Written in the same transaction as the receipt
-- and only when that receipt row was inserted, so a replay writes nothing
-- (HF-V11-23).  Disjoint from migration 155, so usage v2 rolls back apart
-- from the provider policy.  No 145…155 object or CHECK is touched.
--
-- No price is stored: cost is computed at read time from the Bobby-configured
-- pricing snapshot (DX-247), so a missing snapshot stays UNKNOWN and is
-- never written down as 0.  No provider payload, credential or model text.
-- Constraint names (DX-192): inline column CHECKs keep the PostgreSQL names
-- `<table>_<column>_check`; every table CHECK is named by its purpose
-- (`*_shape_check`), which no column CHECK takes.  `*_utc_ms` columns are
-- bigint epoch milliseconds.  Runtime access goes through the existing
-- NOLOGIN `portal_research_runtime` role: SELECT and INSERT only.

CREATE TABLE ai_native.usage_receipt_facts (
  usage_id                   text PRIMARY KEY REFERENCES ai_native.usage_receipts(usage_id),
  model_profile_ref          text NOT NULL CHECK (model_profile_ref ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$'),
  mapping_version            text NOT NULL CHECK (mapping_version ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$'),
  usage_schema_ref           text NOT NULL CHECK (usage_schema_ref ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$'),
  receipt_availability       text NOT NULL CHECK (receipt_availability IN ('REPORTED', 'PARTIAL', 'NOT_REPORTED', 'ESTIMATED')),
  cache_outcome              text NOT NULL CHECK (cache_outcome IN ('NO_CACHE_SUPPORT', 'USAGE_NOT_REPORTED', 'COLD_WRITE', 'PARTIAL_READ',
                                                                    'WARM_READ', 'CACHE_OPTION_REJECTED', 'NO_READ_NO_WRITE', 'UNKNOWN')),
  category_basis             jsonb NOT NULL,
  cache_write_buckets        jsonb NOT NULL,
  reasoning_tokens_in_output bigint CHECK (reasoning_tokens_in_output IS NULL OR reasoning_tokens_in_output BETWEEN 0 AND 9007199254740991),
  cost_state                 text NOT NULL CHECK (cost_state IN ('UNKNOWN', 'SUBSCRIPTION_QUOTA_NOT_PRICED', 'PRICEABLE_BY_SNAPSHOT')),
  pricing_ref                text CHECK (pricing_ref IS NULL OR pricing_ref ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$'),
  created_at_utc_ms          bigint NOT NULL CHECK (created_at_utc_ms BETWEEN 0 AND 9007199254740991),
  -- The four category bases of the receipt, verbatim (REPORTED | DERIVED | CONFIRMED_ABSENT | UNKNOWN).
  CONSTRAINT usage_receipt_facts_basis_shape_check CHECK (
    jsonb_typeof(category_basis) = 'object'
    AND category_basis ?& ARRAY['ordinary_input', 'cache_read', 'cache_write', 'output']
    AND octet_length(category_basis::text) <= 512
  ),
  -- At most 16 write buckets `{ bucket_ref, tokens }` (DX-246).
  CONSTRAINT usage_receipt_facts_buckets_shape_check CHECK (
    jsonb_typeof(cache_write_buckets) = 'array'
    AND jsonb_array_length(cache_write_buckets) <= 16
    AND octet_length(cache_write_buckets::text) <= 8192
  )
);

-- ------------------------------------------------ append-only guard (55000)
CREATE TRIGGER ai_native_usage_receipt_facts_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.usage_receipt_facts
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON ai_native.usage_receipt_facts FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.usage_receipt_facts TO portal_research_runtime;

COMMENT ON TABLE ai_native.usage_receipt_facts IS
  'Usage receipt facts (DX-246): one row per inserted usage receipt, none on a replay; no price, no provider payload; cost is computed at read time from the configured pricing snapshot or stays UNKNOWN.';

-- Down migration deliberately retains the append-only usage receipt facts.
SELECT 1;
