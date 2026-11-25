-- PAPER_OKX_SWAP joins the manager projection profile set (Paper environment, OKX venue).
-- Widening only: every row accepted before is still accepted; the three Binance profiles are unchanged.
-- Constraint names are the PostgreSQL defaults for the inline column checks of 0012 and 0015.
ALTER TABLE portal_projection.manager_projection_commits
    DROP CONSTRAINT IF EXISTS manager_projection_commits_profile_id_check,
    ADD CONSTRAINT manager_projection_commits_profile_id_check CHECK (profile_id IN (
      'PAPER_BINANCE_USDM', 'SANDBOX_BINANCE_USDM', 'LIVE_BINANCE_USDM', 'PAPER_OKX_SWAP'
    ));

ALTER TABLE portal_projection.manager_projection_cycles
    DROP CONSTRAINT IF EXISTS manager_projection_cycles_profile_id_check,
    ADD CONSTRAINT manager_projection_cycles_profile_id_check CHECK (profile_id IN (
      'PAPER_BINANCE_USDM', 'SANDBOX_BINANCE_USDM', 'LIVE_BINANCE_USDM', 'PAPER_OKX_SWAP'
    ));

ALTER TABLE portal_projection.manager_projection_heartbeats
    DROP CONSTRAINT IF EXISTS manager_projection_heartbeats_profile_id_check,
    ADD CONSTRAINT manager_projection_heartbeats_profile_id_check CHECK (profile_id IN (
      'PAPER_BINANCE_USDM', 'SANDBOX_BINANCE_USDM', 'LIVE_BINANCE_USDM', 'PAPER_OKX_SWAP'
    ));
