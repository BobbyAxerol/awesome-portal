-- Migration 207: QuantBT <-> Execution Alpha 360 & P21/R1/R2 Gate Links (v1)
-- Safe & idempotent: safe to re-run or apply onto Postgres 16+.

CREATE SCHEMA IF NOT EXISTS research;

CREATE TABLE IF NOT EXISTS research.execution_alpha_links_v1 (
  workspace_id text NOT NULL,
  execution_alpha_id text NOT NULL,
  research_alpha_id text,
  research_alpha_version_id text,
  run_id text,
  release_candidate_id text,
  r1_approval_id text,
  r2_approval_id text,
  dataset_id text,
  backtest_mode text,
  summary_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  note text,
  linked_by_user_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, execution_alpha_id)
);

CREATE INDEX IF NOT EXISTS research_execution_alpha_links_run_idx
  ON research.execution_alpha_links_v1 (workspace_id, run_id)
  WHERE run_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS research_execution_alpha_links_rc_idx
  ON research.execution_alpha_links_v1 (workspace_id, release_candidate_id)
  WHERE release_candidate_id IS NOT NULL;
