# PAPER_OKX_SWAP realtime SSE + history projection: window runbook (2026-11-23)

Status: rendered offline, NOT applied. Ledger stays OFF (`EDGE_MANAGER_EVENT_LEDGER_ENABLED=false`): the OKX Manager has no events/anchor|tail routes.
Files (all under `/home/bobby/.local/state/portal-execution-edge/releases/okx-realtime-20261123/`): `render/edge.okx-realtime.compose.json`, `render/edge.rollback.compose.json`,
`render/worker.okx-projection.compose.json`, `render/worker.rollback.commands.txt`, `realtime-manager-activation.json`, `render/RENDER.sha256` (superseded by `okx-realtime-20261123-r5/`: r4 + worker env EDGE_MANAGER_PROJECTION_S1_SOURCE_ID; image 4a843a00... tag `okx-realtime-20261123c` (diagnosable CycleMetadataDrift), manifest with inherited Paper evidence, ACCEPTED by the Rust acceptor), `inspect/` (0600 inspect captures). Renderer: `scripts/epg10-08/okx-realtime/render_okx_realtime.py`.
Image `localhost/portal-execution-edge:okx-realtime-20261123` = `sha256:0057a24973375869746e8807e5d7b22e3c45a27ddf3d7aaa9001c1a41faf5372`. DB: `portal_projection_okx` in the existing projection-postgres container (already migrated 29/29 by the coordinator).

## Before the window (owner-only inputs; without them the manifest is a template the Rust acceptor refuses)
`realtime-manager-activation.json` carries real values for: four tuples (PAPER_OKX_SWAP audience `portal-execution-edge-paper-okx`, catalogue digest `sha256:0c43022b...` = published catalogue sha), adapter `runtime.v6`, edge image digest.
It carries the marker `OWNER_SUPPLIED_REQUIRED` (refused by `accept_manager_realtime_activation`, `realtime_manager_activation.rs`) for: `owner_approval.owner_id`, `.approved` (must be true) + `.approved_at`, `.evidence_sha256`, `compatibility.control_api_image_digest`,
`compatibility.snapshot_contract_digest`, and the nine `gate_evidence.*_sha256` (h2_mtls, auth_expiry, resume_gap_epoch, multi_replica_fanout, slow_consumer, source_loss_recovery, terminal_client, load, rollback). These cannot be derived from public data (the Paper manifest lives in the unreadable /srv dir).
Complete it: write an evidence JSON (keys: owner_id, approved_at, owner_evidence_sha256, control_api_image_digest, snapshot_contract_digest, gate{9 keys}) and re-run the renderer into a NEW `--out/--rel` pair (O_EXCL: it never overwrites), then use the new files and hashes.
Also: the live-tuple catalogue digest is a documented filler (`sha256("LIVE_BINANCE_USDM:no-manager-release-on-this-host")`); only the OKX tuple is enforced by the OKX Edge.
Projection owner digest (worker identity, non-secret): `sha256:39ce8e171066f51e5a9116717e0dffbcd653f60441252a5ac0563acd9e238b74` = sha256 of `portal-execution-edge-okx|manager-projection-worker|PAPER_OKX_SWAP`.

## Order
1. Pre-check (read-only): `sha256sum -c` the rendered files against RENDER.sha256; image id equals the one above; the two secret files exist (`ls -l`, never `cat`); no host measurement lock; load average below 30.
2. Start worker: `docker compose -f render/worker.okx-projection.compose.json up -d --no-deps --pull never`.
   Checks, 60 s: state running, RestartCount unchanged; logs show no repeating error; then wait for the first `N24 Manager projection cadence cycle committed` with `activated=true` (log line, `manager_projection_command.rs:844-852`; poll interval 60 s, allow 5 min).
   Read-only DB check: `docker exec portal-execution-edge-projection-postgres-1 sh -c 'psql -U "$POSTGRES_USER" -d portal_projection_okx -Atc "select status,count(*) from portal_projection.epochs group by 1; select profile_id,count(*) from portal_projection.manager_projection_cycles group by 1; select catalogue_digest from portal_projection.manager_projection_cycles order by 1 limit 1"'`
   expect ACTIVE=1, profile PAPER_OKX_SWAP, catalogue digest `sha256:0c43022b...` (equality with the manifest is what realtime admission enforces, `main.rs:4380-4385`; if it differs, fix the manifest, do not proceed).
3. Recreate Edge: `docker compose -f render/edge.okx-realtime.compose.json up -d --no-deps --pull never --force-recreate`.
4. Verify (below). Leave the worker running.
## Auto-rollback conditions
- Worker: not running or restarting twice in 60 s, or no committed cycle within 5 min, or `ProjectionCacheMismatch`/profile errors in its log -> `render/worker.rollback.commands.txt` (stop + rm). Nothing else is touched.
- Edge: container not healthy within 90 s, restarts, `/health` failing, or the verify checks fail -> `docker compose -f render/edge.rollback.compose.json up -d --no-deps --pull never --force-recreate` (image 8a968a68, live config byte-identical: sha256 `d01025ba...`). The worker may stay or be removed.
- Never touched: Paper/Sandbox/Live Edges, source proxies, the Paper projection database, secrets, certs.

## Read-only verify commands
- state: `docker inspect -f '{{.State.Status}} {{.State.Health.Status}} restarts={{.RestartCount}} image={{.Image}}' portal-execution-edge-okx-execution-edge-1 portal-execution-edge-okx-manager-projection-worker-1`
- non-secret env: `docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' portal-execution-edge-okx-execution-edge-1 | grep -E '^EDGE_(REALTIME_SSE_ENABLED|REALTIME_AUTHORITY_MODE|ANALYTICS_QUERY_ENABLED|MANAGER_PROJECTION_ENABLED|MANAGER_EVENT_LEDGER_ENABLED|MANAGER_V2_PROFILE_ID|DELEGATION_AUDIENCE)='`
  expect true / manager_projection / true / false / false / PAPER_OKX_SWAP / portal-execution-edge-paper-okx
- mounts: `docker inspect -f '{{range .Mounts}}{{.Destination}} rw={{.RW}}{{println}}{{end}}' portal-execution-edge-okx-execution-edge-1` (all rw=false, includes the two single-file binds)
- proxy: `docker ps --filter name=portal-execution-edge-okx-source-proxy-1 --format '{{.Names}} {{.Status}}'`
- health: `docker exec portal-execution-edge-okx-execution-edge-1 /usr/local/bin/portal-execution-edge healthcheck; echo rc=$?` (the health listener is 127.0.0.1:9100 inside the container; the 8443 endpoint needs mTLS and a delegated JWT, done by Core)
- logs (counts only): `docker logs --since 5m portal-execution-edge-okx-execution-edge-1 2>&1 | grep -ciE 'error|warn'`
- Core-side (not done here): realtime snapshot/stream for an OKX alpha return AVAILABLE; a 503 means no ACTIVE epoch or a catalogue digest mismatch.

## Paper Binance Edge
Nothing to change. It keeps image 167e031a and its own 3-tuple `/run/secrets/realtime-manager-activation.json`; the four-tuple file is bound only into the OKX container (single-file bind). The new image still accepts the exact 3-tuple manifest (tested: `accepts_exact_three_profile_release_and_selects_one_cell`), and the old image would refuse a 4-tuple one.

## Update 2026-11-23 (r3): worker fix
The first image (0057a249) refused every OKX cycle (`CycleMetadataDrift`): `validate_m0_page` hard-coded scope venue BINANCE for public.account_balances (`manager_projection_command.rs`, now `profile.venue()`).
Fixed image `localhost/portal-execution-edge:okx-realtime-20261123b` = `sha256:4bbd549d7e55019aa760520324975814bd0ef9428d0252ad5c28a613eaafeb33`. The running worker must be recreated with `render/worker.okx-projection.compose.json` of r3 (`up -d --no-deps --pull never --force-recreate`); the worker rollback is still stop + rm.
Remaining Binance literals in the projection/realtime/analytics path are in `#[cfg(test)]` modules only (checked by grep, file list in the commit message of the fix).

## Update (r5): Manager M0 source pin
Worker log from image c: `m0 feed=manager.portfolio: source_id snapshot=sha256:ac7c1cd2... expected=none`. The OKX Manager (`/opt/manager-s1/manager_s1.py`) puts `source_id` = its env `TS_PORTAL_MANAGER_S1_SOURCE_ID` into every account_balances/portfolios `source_snapshot` (edge-s1.v1, M0).
That value is a fixed incarnation id, sha256 of the descriptor in `scripts/epg10-08/okx-paper/okx_render.py` (system_identifier, database, database_oid, reset bundle, source contract, catalogue seal); recomputing it gives exactly `sha256:ac7c1cd2...`. It is constant across restarts and cycles and changes only on a DB reset or a re-rendered Manager.
`validate_m0_page` (`manager_projection_command.rs`, pin from `EDGE_MANAGER_PROJECTION_S1_SOURCE_ID`, `main.rs:423`) compares it with the snapshot: pinning the Manager's own value is the intended procedure (a changed incarnation then stops the worker). Only the worker reads it; the Edge does not project, so the Edge compose is unchanged.

## Update (r6): image d, query-analytics for PAPER_OKX_SWAP
Image `localhost/portal-execution-edge:okx-realtime-20261123d` = `sha256:795b2c8f4ef927a9a834d173e9abcb19d5bc68802dce4a32dc4da4bdf1601e31` (head 69b5514942822736d41c2234c574c0f2f6d2aba7). `manager_projection_authorize` (N25 query-analytics) now accepts the Edge's own bound profile through an exact allow-list (`EXTRA_PROJECTION_PROFILES`, `main.rs`): (paper, PAPER_OKX_SWAP) besides the compiled binding; the claims profile must equal the Edge's bound profile and be allowed.
Window step (Edge only; worker stays on image c): `docker compose -f okx-realtime-20261123-r6/render/edge.swap.compose.json up -d --no-deps --pull never --force-recreate`; rollback `edge.rollback.compose.json` (live state, image c). Verify as above plus Core: query-analytics for an OKX alpha no longer returns 403.
Not changed: current-source screens/relations remain Binance-bound for OKX (N14b acceptance, see the commit report).

## Update (r7, 2026-11-25): worker image e
Image `localhost/portal-execution-edge:okx-realtime-20261125e` = `sha256:13459865097b198164d530c39cdbcd9e22ea62149bc364c11e45995477c234c7`. Worker-only fixes: a restarted process with the same owner digest and epoch reclaims its own unexpired lease (fence +1, old proof refused); a failed cycle releases its lease; the state digest and the cycle seal no longer decode payload jsonb for the whole epoch (payload rows one entity kind at a time; digest byte-identical).
Window: `docker compose -f okx-realtime-20261125-r7/render/worker.okx-projection.compose.json up -d --no-deps --pull never --force-recreate` (4 GiB, memswap 4 GiB, restart unless-stopped); rollback = previous worker compose (image c) or stop + rm. The Edge needs no new image (it runs no projection write path); keep image d.
Finding: the ACTIVE OKX epoch grew from 1774 to ~13k records (EVENT 7193, ORDER 3039, FILL 2576), so the lease TTL is 60 s + 30 s per 2000 records = 240 s (the 4:00 observed). The 80,000-record cap will be reached if events keep growing.

## Update (r8, 2026-11-25): recent retention window, image f
Image `localhost/portal-execution-edge:okx-realtime-20261125f` = `sha256:8cb74c6f03df8a9b40247dc5817fe0b370e86171ee642c230e6b48a22269af31`. Worker env `EDGE_MANAGER_PROJECTION_RETENTION_DAYS=7` (0 = off, max 3650, default 7).
Design: windowed feeds and their source time columns (OKX relation catalogue): relation.domain_events.event_ts, manager.fill -> fills.trade_time, manager.order -> orders.updated_at only for terminal statuses (FILLED, CANCELED, REJECTED, RISK_REJECTED, EXPIRED; any other status is always kept). Other feeds (positions, accounts, balances, policies, reservations, allocations, risk profiles, portfolios, deployments) are not windowed: they are small current-state tables. Fail open: a missing or non-timestamp time column keeps the row.
Applied Edge-side, page by page, before facts are accumulated (the Manager facade has no time filter and pages by primary key with limit 200). Every cycle still reads all pages: cost is linear in source history; the 100-page / 20,000-row per-feed paging cap (MAXIMUM_FEED_PAGES) is NOT lifted by the window. Rows leaving the window become ordinary removals in the next snapshot (tombstones), so realtime consumers see one delete per aged-out row. Window 0 leaves the page untouched (same code path as before).
Readers do not need the window to function; it is visible only in the worker log (`retention_days`), not in epoch metadata (would need a schema change).
Window: `docker compose -f okx-realtime-20261125-r8/render/worker.okx-projection.compose.json up -d --no-deps --pull never --force-recreate`; rollback = r7 worker compose (image e) or stop + rm. Edge unchanged.

## Update (r9, 2026-11-25): image g, memory cut, page ceiling by env
Image `localhost/portal-execution-edge:okx-realtime-20261125g` = `sha256:261d499079f5a4ebe129c3e12ec09309acc608de7738f43aea0f3e820f2189a9` (head 8886387b07105a9a57670e3c03c5ae9ee5de1a6f). Worker env adds `EDGE_MANAGER_PROJECTION_MAXIMUM_FEED_PAGES=400` (validated 1..1000, default 400; source pages of 200 rows per feed and cycle); `EDGE_MANAGER_PROJECTION_RETENTION_DAYS=7` stays.
Changes: state-input and per-kind digests are streamed element by element (byte-identical to `canonical_digest`, tests `streamed_cycle_digests_are_byte_identical_to_the_legacy_canonical_digests` and `streamed_array_digest_equals_canonical_digest_of_the_same_values`); feed snapshots share their facts (`Arc`), so the `complete_cycle` deep clone is gone; the 20,000-row feed and 80,000-row cycle caps count RETAINED rows, the page ceiling counts SOURCE pages; one log line per cycle `N24 Manager projection cycle phases` (pages_read, rows_read, rows_retained, records_in_cycle, load/build/commit/seal ms).
Reader-visible: the first cycle under a window removes rows older than 7 days (one-time deletes in the realtime stream; events older than 7 days today about 1,250); nothing else changes. Digests of an unchanged epoch are unchanged.
Window: `docker compose -f okx-realtime-20261125-r9/render/worker.okx-projection.compose.json up -d --no-deps --pull never --force-recreate`; rollback = r7 worker compose (image e) or stop + rm. Edge unchanged.
