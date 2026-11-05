-- AI Native Loop A4-D · the claim fence of the separate analysis worker
-- replicas (A4 QA-07 / §7.4, QE-J10 "stale worker fenced"; status PROPOSED).
--
-- Additive; targets the `ai_native` schema only.  No earlier object, CHECK or
-- trigger is touched.
--
-- With `AI_NATIVE_WORKER_TAKEOVER=true` the file staging transport (S11-B3)
-- records, per analysis attempt, which `ai-native-worker` instance holds the
-- claim of each claim epoch and settles a result only through this ledger:
--
--   HELD        the instance whose RUNNING report (or result) came first for
--               the epoch; one per (attempt, epoch);
--   TAKEN_OVER  the control-api saw that holder's heartbeat go stale while
--               another instance heartbeats, and re-offered the attempt as
--               the next epoch (at most 9); one per (attempt, epoch);
--   SETTLED     the holder's result was admitted to the ingest; one per
--               (attempt, epoch), only by the holder, never after TAKEN_OVER;
--   REFUSED     a result written under an epoch that is no longer the
--               holder's (the stale replica's late write), recorded once per
--               (attempt, epoch, instance) with `WORKER_LEASE_FENCED`.
--
-- The compare-and-set is the guard trigger: it serializes the rows of one
-- attempt with a transaction advisory lock and refuses (23514) a SETTLED of a
-- taken-over epoch or of another instance, a TAKEN_OVER of an epoch that is
-- settled, not held by the named instance, or of a terminal attempt, and a
-- HELD of an epoch that does not follow a takeover.  The attempt state log
-- (148) stays the only record of the attempt's status; its own fencing token
-- is unchanged (a takeover keeps the attempt, its reservation and its lease).
--
-- Constraint names (DX-192): inline column CHECKs keep the PostgreSQL names
-- `<table>_<column>_check`; table constraints are named by their purpose.
-- `*_utc_ms` columns are bigint epoch milliseconds.  Runtime access goes
-- through the existing NOLOGIN `portal_research_runtime` role: SELECT and
-- INSERT only, never UPDATE or DELETE (append-only).

CREATE TABLE ai_native.analysis_worker_fences (
  attempt_id   text NOT NULL CHECK (attempt_id ~ '^ana_[a-z2-7]{20}$'),
  claim_epoch  integer NOT NULL CHECK (claim_epoch BETWEEN 1 AND 9),
  event        text NOT NULL CHECK (event IN ('HELD', 'TAKEN_OVER', 'SETTLED', 'REFUSED')),
  worker_id    text NOT NULL CHECK (worker_id ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$'),
  reason_code  text CHECK (reason_code IS NULL OR reason_code ~ '^[A-Z][A-Z0-9_]{2,159}$'),
  at_utc_ms    bigint NOT NULL CHECK (at_utc_ms BETWEEN 0 AND 9007199254740991),
  CONSTRAINT analysis_worker_fences_writer_unique UNIQUE (attempt_id, claim_epoch, event, worker_id),
  CONSTRAINT analysis_worker_fences_reason_shape_check CHECK ((event = 'REFUSED') = (reason_code IS NOT NULL))
);
-- HELD, TAKEN_OVER and SETTLED happen once per epoch whoever writes them (23505 like the unique key).
CREATE UNIQUE INDEX ai_native_analysis_worker_fences_once_idx
  ON ai_native.analysis_worker_fences (attempt_id, claim_epoch, event) WHERE event <> 'REFUSED';
CREATE INDEX ai_native_analysis_worker_fences_recent_idx
  ON ai_native.analysis_worker_fences (at_utc_ms DESC, attempt_id);

CREATE FUNCTION ai_native.analysis_worker_fence_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  holder text;
BEGIN
  -- One writer of an attempt's fence at a time: every check below reads the rows committed before this lock was granted.
  PERFORM pg_advisory_xact_lock(hashtextextended('ai_native.analysis_worker_fences:' || NEW.attempt_id, 0));
  IF NOT EXISTS (SELECT 1 FROM ai_native.analysis_attempts s WHERE s.attempt_id = NEW.attempt_id AND s.seq = 1) THEN
    RAISE EXCEPTION 'ai_native.analysis_worker_fences name an analysis attempt' USING ERRCODE = '23514';
  END IF;
  IF NEW.event = 'REFUSED' THEN
    RETURN NEW;
  END IF;
  SELECT f.worker_id INTO holder FROM ai_native.analysis_worker_fences f
   WHERE f.attempt_id = NEW.attempt_id AND f.claim_epoch = NEW.claim_epoch AND f.event = 'HELD';
  IF NEW.event = 'HELD' THEN
    IF EXISTS (SELECT 1 FROM ai_native.analysis_worker_fences f WHERE f.attempt_id = NEW.attempt_id AND f.claim_epoch > NEW.claim_epoch)
       OR (NEW.claim_epoch > 1 AND NOT EXISTS (SELECT 1 FROM ai_native.analysis_worker_fences f
             WHERE f.attempt_id = NEW.attempt_id AND f.claim_epoch = NEW.claim_epoch - 1 AND f.event = 'TAKEN_OVER')) THEN
      RAISE EXCEPTION 'ai_native.analysis_worker_fences: a claim epoch is held only after the previous one was taken over' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF holder IS NULL OR holder <> NEW.worker_id THEN
    RAISE EXCEPTION 'ai_native.analysis_worker_fences: only the holder of the claim epoch' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM ai_native.analysis_worker_fences f
              WHERE f.attempt_id = NEW.attempt_id AND f.claim_epoch = NEW.claim_epoch AND f.event IN ('TAKEN_OVER', 'SETTLED')) THEN
    RAISE EXCEPTION 'ai_native.analysis_worker_fences: the claim epoch is already taken over or settled' USING ERRCODE = '23514';
  END IF;
  IF NEW.event = 'TAKEN_OVER' AND EXISTS (SELECT 1 FROM ai_native.analysis_attempts s
       WHERE s.attempt_id = NEW.attempt_id AND s.status IN ('SUCCEEDED', 'PARTIAL', 'FAILED', 'TIMED_OUT', 'CANCELLED')) THEN
    RAISE EXCEPTION 'ai_native.analysis_worker_fences: a terminal attempt is never taken over' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ai_native_analysis_worker_fences_guard BEFORE INSERT ON ai_native.analysis_worker_fences
FOR EACH ROW EXECUTE FUNCTION ai_native.analysis_worker_fence_guard();

-- Append-only (same function as migration 145).
CREATE TRIGGER ai_native_analysis_worker_fences_append_only_guard BEFORE UPDATE OR DELETE ON ai_native.analysis_worker_fences
FOR EACH ROW EXECUTE FUNCTION ai_native.prevent_append_only_mutation();

REVOKE ALL ON FUNCTION ai_native.analysis_worker_fence_guard() FROM PUBLIC;
REVOKE ALL ON ai_native.analysis_worker_fences FROM portal_research_runtime;
GRANT SELECT, INSERT ON ai_native.analysis_worker_fences TO portal_research_runtime;

COMMENT ON TABLE ai_native.analysis_worker_fences IS
  'A4-D: per analysis attempt and claim epoch, which ai-native-worker instance held, was taken over, settled, or was refused (append-only claim fence).';

-- Down migration deliberately retains the fence ledger.
