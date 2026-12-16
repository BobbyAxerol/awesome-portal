-- Additive indexes for durable mirror retention pruning and FK delete checks.
-- Up Migration
CREATE INDEX IF NOT EXISTS execution_durable_mirror_observations_prune_idx
  ON execution_durable_mirror_observations (workspace_id, environment, profile_id, observed_at);
CREATE INDEX IF NOT EXISTS execution_durable_mirror_revisions_batch_idx
  ON execution_durable_mirror_revisions (batch_id);
CREATE INDEX IF NOT EXISTS execution_durable_mirror_range_rows_first_batch_idx
  ON execution_durable_mirror_range_rows (first_observed_batch_id);
CREATE INDEX IF NOT EXISTS execution_durable_mirror_current_entities_first_batch_idx
  ON execution_durable_mirror_current_entities (first_observed_batch_id);
CREATE INDEX IF NOT EXISTS execution_durable_mirror_current_entities_last_batch_idx
  ON execution_durable_mirror_current_entities (last_observed_batch_id);
CREATE INDEX IF NOT EXISTS execution_durable_mirror_current_entities_last_rev_idx
  ON execution_durable_mirror_current_entities (last_read_model_revision);
CREATE INDEX IF NOT EXISTS execution_durable_mirror_continuations_last_batch_idx
  ON execution_durable_mirror_continuations (last_batch_id);
CREATE INDEX IF NOT EXISTS execution_durable_mirror_continuations_last_rev_idx
  ON execution_durable_mirror_continuations (last_read_model_revision);
CREATE INDEX IF NOT EXISTS execution_durable_mirror_conflicts_batch_idx
  ON execution_durable_mirror_conflicts (batch_id);
CREATE INDEX IF NOT EXISTS execution_durable_mirror_gaps_batch_idx
  ON execution_durable_mirror_gaps (batch_id);

-- Down Migration
DROP INDEX IF EXISTS execution_durable_mirror_gaps_batch_idx;
DROP INDEX IF EXISTS execution_durable_mirror_conflicts_batch_idx;
DROP INDEX IF EXISTS execution_durable_mirror_continuations_last_rev_idx;
DROP INDEX IF EXISTS execution_durable_mirror_continuations_last_batch_idx;
DROP INDEX IF EXISTS execution_durable_mirror_current_entities_last_rev_idx;
DROP INDEX IF EXISTS execution_durable_mirror_current_entities_last_batch_idx;
DROP INDEX IF EXISTS execution_durable_mirror_current_entities_first_batch_idx;
DROP INDEX IF EXISTS execution_durable_mirror_range_rows_first_batch_idx;
DROP INDEX IF EXISTS execution_durable_mirror_revisions_batch_idx;
DROP INDEX IF EXISTS execution_durable_mirror_observations_prune_idx;
