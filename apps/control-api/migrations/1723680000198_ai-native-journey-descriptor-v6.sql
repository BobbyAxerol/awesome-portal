-- A3-G (A3 §12.1 B2, AP-03, U-R7): the AI Native Loop cards on the Research Journey (research schema;
-- named ai-native- so it sorts with the AI Native files, ai-native-upgrade.db.spec.ts).
-- Append only; revisions 1-5 and their content hashes remain immutable.
-- The compiled descriptor is research/journey.descriptor.v6.ts.
INSERT INTO research.journey_descriptor_registry
  (descriptor_id, schema_version, revision, content_sha256)
VALUES
  ('quantbt_journey', 'research.journey.v1', 6,
   '291b1e13edbb9d7b9ca81d54b086e1eade47b16ccc94e2d94c9d3cb1ba6a37ba');

-- Registry history is intentionally retained on rollback.
SELECT 1;
