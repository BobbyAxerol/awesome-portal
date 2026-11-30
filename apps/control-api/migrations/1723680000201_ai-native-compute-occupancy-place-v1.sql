-- AI Native Loop W2A · U-R4 one occupancy authority for AI analysis and
-- QuantBT runs (A3 §6.2, §11.2; BR-12, BR-74; `src/research/compute-occupancy.ts`).
--
-- Additive; targets the `ai_native` schema only (no research table is
-- altered: the place refers to its Research job by id, refs-only).
--
-- `ai_native.compute_places` keeps the bounded PLACE of a HEAVY Research job
-- whose specific claim the workspace compute refused (the P06 class limit,
-- the workspace total that now counts AI Native analyses, or a place ranked
-- ahead of it). The P06 claim writes it under the workspace scheduler lock:
-- `place_until` = now + 300 s on the first refusal, renewed by every
-- same-intent retry, and set to the claim time when the job is claimed (so
-- it is over). It never moves a job's state, lease epoch or result. While it
-- is live and its job still waits (QUEUED, or RETRY_WAIT), a HEAVY job ranked
-- after it in the P06 fair order is not claimed and an analysis keeps one
-- unit free for it; past `place_until` it means nothing, so an abandoned
-- create never holds anyone back. One row per (workspace, job).
--
-- The Research claim reads ai_native.resource_reservations / analyses and
-- this table, and the analysis governor reads research.jobs /
-- worker_attempts / scheduler_fairness; both run as portal_research_runtime,
-- which already has SELECT on all of them. Runtime grants here: SELECT,
-- INSERT and UPDATE of the three mutable columns (no DELETE). Rollback: drop
-- the table.

CREATE TABLE ai_native.compute_places (
  workspace_id   text NOT NULL REFERENCES public.workspaces(workspace_id),
  job_id         text NOT NULL CHECK (job_id ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$'),
  place_until    timestamptz NOT NULL,
  refusal        text NOT NULL CHECK (refusal IN ('HEAVY_SLOT_HELD', 'WORKSPACE_UNITS_HELD', 'PLACE_AHEAD')),
  renewals       integer NOT NULL DEFAULT 0 CHECK (renewals BETWEEN 0 AND 2147483647),
  placed_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, job_id)
);
CREATE INDEX ai_native_compute_places_live_idx ON ai_native.compute_places (workspace_id, place_until);

GRANT SELECT, INSERT ON ai_native.compute_places TO portal_research_runtime;
GRANT UPDATE (place_until, refusal, renewals) ON ai_native.compute_places TO portal_research_runtime;

COMMENT ON TABLE ai_native.compute_places IS
  'W2A U-R4: bounded place of a HEAVY Research job (refs-only job_id) the shared compute occupancy refused; ranks it first in the P06 fair order until place_until. Never a state, lease or result.';
