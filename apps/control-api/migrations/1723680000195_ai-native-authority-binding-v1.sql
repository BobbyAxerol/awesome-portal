-- AI Native Loop A3-E · the authority binding of AI Native work (A3 §10.1–§10.2;
-- DX-431, DX-436 (1), DX-S12-P2A-1; status PROPOSED).
--
-- Two nullable jsonb columns, written once on INSERT and never updated (no
-- UPDATE grant, the 145 / 162 append-only guards stay):
-- - ai_native.turn_attempts.authority_binding: the PORTAL_SESSION binding of
--   the request that opened the attempt (send, retry, review request): the
--   Portal session id, the account generation (`session_version`) and the
--   session's absolute expiry, scopes TOOL / EGRESS. The gateway re-reads the
--   session and the account before every tool call and every provider send;
--   an ended, expired or superseded session cancels the model turn by policy.
--   A continuation (card answer, RESUME) carries its own binding on its
--   outbox payload, so a person who signed in again re-authorises it.
-- - ai_native.batch_continuations.authority_binding: the DURABLE_GRANT of a
--   START (scope DISPATCH, the approval and the START row, the account
--   generation at consent, the approval's expiry). The background runner
--   re-checks it at every step; logout does not stop a consented finite
--   batch, a revoke-all / password change, an inactive person, a lost
--   membership or the approval's expiry do.
--
-- Never a token, cookie, CSRF secret or credential: the CHECKs bound the
-- shape (object, schema_version, kind, 4 KiB). Rows written before this
-- migration keep NULL: an attempt without a binding is refused
-- AUTHORITY_UNBOUND once the reader is wired (fail-closed; a bounded turn
-- in flight at deploy ends typed), a START without one keeps the DX-323
-- account re-check. Rollback: drop both columns (nothing else reads them).

ALTER TABLE ai_native.turn_attempts ADD COLUMN authority_binding jsonb
  CONSTRAINT turn_attempts_authority_binding_shape_check CHECK (
    authority_binding IS NULL OR (
      jsonb_typeof(authority_binding) = 'object'
      AND authority_binding->>'schema_version' = 'ai_native.authority_binding.v1'
      AND authority_binding->>'kind' = 'PORTAL_SESSION'
      AND octet_length(authority_binding::text) <= 4096
    )
  );

ALTER TABLE ai_native.batch_continuations ADD COLUMN authority_binding jsonb
  CONSTRAINT batch_continuations_authority_binding_shape_check CHECK (
    authority_binding IS NULL OR (
      jsonb_typeof(authority_binding) = 'object'
      AND authority_binding->>'schema_version' = 'ai_native.authority_binding.v1'
      AND authority_binding->>'kind' = 'DURABLE_GRANT'
      AND octet_length(authority_binding::text) <= 4096
    )
  );
ALTER TABLE ai_native.batch_continuations ADD CONSTRAINT batch_continuations_authority_binding_start_check
  CHECK (authority_binding IS NULL OR action = 'START');

COMMENT ON COLUMN ai_native.turn_attempts.authority_binding IS
  'A3-E: PORTAL_SESSION binding of the request that opened the attempt (session id, account generation, expiry; never a token). Re-checked before every tool call and provider send.';
COMMENT ON COLUMN ai_native.batch_continuations.authority_binding IS
  'A3-E: DURABLE_GRANT of a START (DISPATCH, approval, account generation at consent, approval expiry). Re-checked by the runner at every step.';
