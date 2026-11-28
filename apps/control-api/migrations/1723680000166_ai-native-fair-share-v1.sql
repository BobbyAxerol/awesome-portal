-- AI Native Loop S11-C4 · AI-side fair share of the analysis governor
-- (BR-12, BR-74 AI side, F9-06; S11_COMMON DX-301; status PROPOSED).
--
-- Additive to migrations 145–162; no table, column, CHECK or trigger is
-- added or touched.  One index on the existing `resource_reservations`
-- (148): the governor's fair order breaks a tie between two people by who
-- was served least recently, so it reads the newest reservations of the
-- `analysis_v1` profile (bounded, newest first) on each admission decision.
-- Without the index that read would scan the whole reservation history.
--
-- The index serves reads only; runtime grants are unchanged (the existing
-- NOLOGIN `portal_research_runtime` role keeps its 148 privileges).

CREATE INDEX ai_native_resource_reservations_acquired_idx
  ON ai_native.resource_reservations (profile, acquired_at_utc_ms DESC);

COMMENT ON INDEX ai_native.ai_native_resource_reservations_acquired_idx IS
  'Newest analysis_v1 reservations first: the fair-share tie-break by least recently served person (S11-C4, BR-12).';

-- Down migration deliberately retains the index (dropping it is harmless but never needed).
SELECT 1;
