-- AI Native Loop S12-P12 · the artifact `storage_ref` CHECK without a
-- repetition bound past PostgreSQL's limit (DX-359; status PROPOSED).
--
-- Migration 148 wrote the rule as `storage_ref ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,511}$'`.
-- PostgreSQL's regular expressions accept repetition bounds up to 255, so
-- the CHECK raised 2201B ("invalid repetition count(s)") on every row with a
-- non-null `storage_ref`: no staged (file) artifact could become READY, and
-- the ingest answered AI_NATIVE_UNAVAILABLE.  Found on the cell by the
-- S12-P12 worker-limits run (an 8 192-row formula result).
--
-- The 148 inline CHECK (`artifact_manifests_storage_ref_check`, the
-- PostgreSQL name of an inline column CHECK) gives way to a purpose-named
-- replacement (DX-192, as 159 did for `drafts_origin_kind_check`),
-- `artifact_manifests_storage_ref_shape_check`, with the same rule: 1 to 512
-- characters, the first a letter or a digit, the rest letters, digits,
-- `.`, `_`, `/` or `-`, and no `..`.  The length moves to char_length().
-- No row can hold a non-null `storage_ref` today (the old CHECK refused
-- every one), so the new CHECK validates an empty set.  Nothing else
-- changes: no trigger, grant, index or other constraint.

ALTER TABLE ai_native.artifact_manifests DROP CONSTRAINT artifact_manifests_storage_ref_check;
ALTER TABLE ai_native.artifact_manifests ADD CONSTRAINT artifact_manifests_storage_ref_shape_check CHECK (
  storage_ref IS NULL OR (
    char_length(storage_ref) BETWEEN 1 AND 512
    AND storage_ref ~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$'
    AND storage_ref !~ '\.\.'
  )
);
