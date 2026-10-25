-- AI Native Loop S11-K2 · question card timeout (addendum A: §5.3, audit 5.5;
-- S11_COMMON DX-300, DX-301; status PROPOSED).
--
-- Additive to migrations 145–168.  A question card left AWAITING_USER for
-- `AI_NATIVE_INTERACTION_TTL_MS` becomes EXPIRED: no answer is recorded and
-- nothing is granted; its task stops (`INTERACTION_EXPIRED`).  The turn
-- worker's existing tick sweeps the oldest candidates and a reply re-checks
-- the TTL (409 AI_NATIVE_INTERACTION_EXPIRED).
--
-- On the existing `ai_native.interactions`:
-- - the 145 inline status CHECK (`interactions_status_check`) gives way to
--   the purpose-named `interactions_status_v2_check`, which admits every
--   value it admitted plus EXPIRED (no existing row can fail it);
-- - two nullable columns, `expired_at` and `expiry_reason`, set exactly on an
--   EXPIRED row (`interactions_expiry_shape_check`); every existing row has
--   status <> 'EXPIRED' and both NULL, so it passes;
-- - a partial index for the sweep (AWAITING_USER rows by age).
-- The runtime role gets UPDATE on the two new columns only (the 145 pattern:
-- column grants on status / answer / answered_by / answered_at).
--
-- Constraint names (DX-192): the inline column CHECK of `expiry_reason` keeps
-- the PostgreSQL name `interactions_expiry_reason_check`; table CHECKs are
-- named by their purpose.  No jsonb is added, so no COALESCE rule is needed.

ALTER TABLE ai_native.interactions DROP CONSTRAINT IF EXISTS interactions_status_check;
ALTER TABLE ai_native.interactions ADD CONSTRAINT interactions_status_v2_check
  CHECK (status IN ('AWAITING_USER', 'ANSWERED', 'SKIPPED', 'SUPERSEDED', 'EXPIRED'));

ALTER TABLE ai_native.interactions ADD COLUMN expired_at timestamptz;
ALTER TABLE ai_native.interactions ADD COLUMN expiry_reason text CHECK (expiry_reason IS NULL OR expiry_reason ~ '^[A-Z][A-Z0-9_]{2,63}$');
-- Set exactly on an EXPIRED card, both together.
ALTER TABLE ai_native.interactions ADD CONSTRAINT interactions_expiry_shape_check
  CHECK ((status = 'EXPIRED') = (expired_at IS NOT NULL AND expiry_reason IS NOT NULL) AND (expired_at IS NULL) = (expiry_reason IS NULL));

-- The expiry sweep: open cards, oldest first.
CREATE INDEX ai_native_interactions_expirable_idx ON ai_native.interactions (created_at, interaction_id) WHERE status = 'AWAITING_USER';

GRANT UPDATE (expired_at, expiry_reason) ON ai_native.interactions TO portal_research_runtime;

COMMENT ON COLUMN ai_native.interactions.expired_at IS
  'S11-K2: when an AWAITING_USER card expired (AI_NATIVE_INTERACTION_TTL_MS); NULL unless status = EXPIRED.';
COMMENT ON COLUMN ai_native.interactions.expiry_reason IS
  'S11-K2: why the card expired (INTERACTION_TTL_ELAPSED); NULL unless status = EXPIRED.';

-- Down migration deliberately retains the widened status set and the expiry columns (an EXPIRED row stays readable).
SELECT 1;
