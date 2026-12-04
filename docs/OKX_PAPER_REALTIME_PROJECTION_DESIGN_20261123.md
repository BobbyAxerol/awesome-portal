# PAPER_OKX_SWAP realtime, event ledger and durable projection: design (2026-11-23)

Status: design plus a code slice, tested locally: unit tests of manager-projection (76), source-qualification (28) and projection-store-pg (23), the Postgres-backed integration suites of projection-store-pg against a --rm scratch Postgres 16 (epg10_04 bootstrap/p16, epg10_06 manager incl. an OKX commit/read-back test, epg10_07), and `cargo test -p edge-service --no-run` compiles. Not shadow-certified, no image built. Read-only survey of `origin/dev` 407ea5f9f. Paths below are under
`services/portal-execution-edge-rs/crates/`. Anything marked "not checked" was not opened.

## 1. Where the profile set is hard-coded

| Site | file:line (dev) | Effect for PAPER_OKX_SWAP | This slice |
|---|---|---|---|
| Ordinary-read authority table | `manager-compat-authority/src/lib.rs:57-82` `ACCEPTED_PROFILES` (4 tuples, commit 4dea9b515) | already accepts OKX | none |
| Edge startup profile check | `edge-service/src/main.rs:2186-2198` prefix rule `PAPER_[A-Z0-9_]+` | accepts OKX | none |
| N26 realtime activation | `source-qualification/src/realtime_manager_activation.rs:154-175` exact three tuples | SSE fails at start (`main.rs:1137-1150`) | accept exact 3 or exact 4 |
| Projection profile enum | `manager-projection/src/lib.rs:54-90` `ManagerProjectionProfile`, `from_binding` | `edge-service/src/manager_projection_command.rs:281,586` fail with `ProfileBindingMismatch` | add `PaperOkx` |
| Visible venue marker | `manager-projection/src/lib.rs:168` fixed `"BINANCE"` | OKX rows with a `venue` column would be refused | `profile.venue()` |
| Projection store profile gate | `projection-store-pg/src/manager_projection.rs:2078-2085` `profile_matches` (used :1891, :1945) | refuses commits | add tuple |
| DB CHECK on profile | `projection-store-pg/migrations/0012_manager_projection.sql:33-35,57-59`, `0015_manager_projection_heartbeat.sql:7-9` | insert rejected by Postgres | new `0029_...sql` widens all three |
| Legacy shadow tables | `0007_d4_source_checkpoint.sql:7`, `0008_shared_consumer_lease.sql:4`, `shared-consumer-core/src/lib.rs:102`, `projection-store-pg/src/shared_consumer.rs:210` (Binance only) | only the `legacy_shadow` mode; `manager_projection` mode does not use them (`main.rs:700-715`) | none, do not use legacy_shadow |
| Market-context extension | `manager-extension-contract/src/lib.rs:504,570,645` `require_binance_usdm` | market-context reads refuse OKX; not needed by ledger/realtime | not changed (separate feature) |

Realtime runtime dependency (`main.rs:700-722`): `manager_projection` mode needs `EDGE_MANAGER_V2_READ_ENABLED` and `EDGE_ANALYTICS_QUERY_ENABLED`; both need
`EDGE_PROJECTION_DATABASE_URL_FILE` (`main.rs:638-646`) and `EDGE_REALTIME_ACTIVATION_MANIFEST_FILE` (`:647`). Realtime routes: `/internal/v1/realtime/snapshot`
(`main.rs:1202`), `/internal/v1/realtime/stream` (`:1235`); admission checks the manifest profile and the ACTIVE projection epoch (`main.rs:4373-4385`).

Event ledger (`edge-service/src/manager_event_ledger_command.rs`) is already profile-generic: profile comes from config, the admission manifest must match
`environment` and `profile_id` (:618-635). Needs beyond `EDGE_MANAGER_EVENT_LEDGER_ENABLED` (`main.rs:431-452`): `EDGE_MANAGER_V2_READ_ENABLED`,
`EDGE_MANAGER_EVENT_LEDGER_ADMISSION_FILE` (schema `portal.execution.eds11r.event-ledger-runtime-manifest.v1`, :47), `EDGE_MANAGER_EVENT_LEDGER_STATE_FILE`
(mode 0600, :637-651), the projection Postgres (anchor + authoritative event store, migrations 0017/0018, no profile CHECK in them), a source client identity
(:691-696) and a Manager-side event log for the OKX profile (not checked: the Manager facade event-log support for OKX; `docs/OKX_PAPER_PROFILE_PLAN_20261118.md:81`
says the OKX instance's need for ledger files was not checked).

Core `DURABLE_MIRROR_READS`: only found as `FEATURE_EXECUTION_DURABLE_MIRROR_READS` (Control API flag, default false) in
`upgrade/backend/EDS_05_06_DERIVATION_DURABLE_MIRROR_IMPLEMENTATION_PLAN.md:97`; the Edge routes it consumes were not mapped (not checked).

## 2. What the existing generalisation did
Commits 4dea9b515 (profile set per environment, N19 matrix + runtime activation documents) and e0159488c (wire proof for `paper_okx_swap_wire.rs`). Its plan
(`docs/OKX_PAPER_EDGE_AUTHORITY_PLAN_20261118.md:98`) deliberately kept realtime, projection and ledger Binance-only.

## 3. Minimal change (implemented in this slice, NOT compiled or run)
1. `ManagerProjectionProfile::PaperOkx` (environment `paper`, id `PAPER_OKX_SWAP`, venue OKX), `from_binding` arm, `venue()` used by the marker check.
2. `profile_matches` arm in projection-store.
3. Migration `0029_manager_projection_okx_paper_profile.sql`: widens the three CHECKs (constraint names assumed to be PostgreSQL defaults; not run).
4. N26 activation: profile set must equal the legacy three or those three plus the OKX tuple (audience `portal-execution-edge-paper-okx`); OKX alone, replacement,
   duplicates, wrong audience or disabled entry are refused.
Three existing profiles: same accept/refuse behaviour; the only visible change is that a four-tuple manifest is now valid.
Tests added: `okx_paper_tuple_is_accepted_only_as_the_exact_four_profile_set` (source-qualification), `okx_paper_profile_binds_only_its_own_tuple_and_venue` (manager-projection).

## 4. Digests and manifests to regenerate
- The N19/N18 constants and the matrix/activation documents are unaffected (`manager-compat-authority/src/lib.rs:46-51`; already cover OKX).
- N26 manifest is rendered outside Git (`contracts/n26-manager-realtime-v2/README.md`), no committed digest changes; a new OKX one needs: OKX catalogue digest, edge image digest,
  control-api image digest, snapshot contract digest, gate evidence digests, owner approval with evidence digest.
- A new projection adapter version is NOT needed by this slice; the migration adds a file to the sqlx migrator (`projection-store-pg/src/lib.rs:80`).
- Event-ledger admission manifest for `PAPER_OKX_SWAP` (new, rendered by `scripts/execution-profile-runtime-prepare.sh`, :91/:115; not checked whether the script needs an OKX case).
- Image rebuild changes the Edge image digest, so the EDS-12 / N29 ledgers (`refresh-release-integrity-ledgers.sh --check`) must be re-checked (not run).

## 5. New runtime pieces (names only)
- Postgres for the OKX projection (new database/instance, migrations 0001-0029) and a no-port worker container running the projection command (`run_forever`,
  `manager_projection_command.rs:798`) plus a one-shot ledger worker; Binance Paper/Sandbox/Live have their own, none exists for OKX.
- Env keys on the Edge: `EDGE_REALTIME_SSE_ENABLED`, `EDGE_REALTIME_AUTHORITY_MODE=manager_projection`, `EDGE_REALTIME_ACTIVATION_MANIFEST_FILE`,
  `EDGE_PROJECTION_DATABASE_URL_FILE`, `EDGE_ANALYTICS_QUERY_ENABLED`, `EDGE_MANAGER_PROJECTION_ENABLED`, `EDGE_MANAGER_EVENT_LEDGER_ENABLED`,
  `EDGE_MANAGER_EVENT_LEDGER_ADMISSION_FILE`, `EDGE_MANAGER_EVENT_LEDGER_STATE_FILE`, `EDGE_MANAGER_PROJECTION_OWNER_DIGEST` (field `manager_projection_owner_digest`), `EDGE_MANAGER_PROJECTION_S1_SOURCE_ID`, `EDGE_REALTIME_*` tuning (defaults exist).
- Secrets by name: projection database URL file, realtime activation manifest, event-ledger admission manifest, source client identity, source CA.

## 6. Unknowns
- Toolchain: rustup 1.85.1 + crates cache at /home/bobby/.cache/edge-rust-1.85.1 (3.0G), used via qdl-rust-builder:1.82.0-v2.3.2 (the rust-toolchain.toml makes rustup fetch 1.85.1).
- epg10_11_restore needs a restored database with bootstrap rows; it fails the same way on origin/dev 407ea5f9f (empty DB: `generations > 0` assertion), so it is a fixture precondition, not this slice.
- Migration 0029: verified on scratch Postgres 16 after 0001-0028 with a Binance heartbeat row present (OKX insert refused before, accepted after, unknown id refused, default constraint names matched).
- Caution: sqlx `migrate!` does not track new migration files; a reused target dir kept a stale binary until src/lib.rs was touched. Build images from a clean target.
- Whether the OKX Manager catalogue exposes the 12 feeds the projection requires (13 feeds: `FEEDS` at `manager-projection/src/lib.rs:247`; the 12 in `0012_manager_projection.sql:62` was widened to 12 or 13 by `0013_manager_query_analytics.sql:8`) and a `venue`/`profile_id` visible marker: not checked.
- Whether the OKX Manager facade supports the event-log anchor/tail extension: not checked.
- Analytics/tiles OKX-specific rendering (`analytics/src/tiles.rs` Binance only in tests): not checked.
- Whether Core needs realtime/ledger/history from these Edge routes or from Core-side mirrors: not checked.

## 7. Estimate (hours)
Compile fix + tests of this slice: 3-4 (needs a toolchain with a registry cache). Postgres-backed tests incl. migration: 3. Review fixes: 2. Image build + digests + ledgers: 3-4.
Runtime preparation (DB, worker, manifests, owner evidence): 6-8. Host window (create DB, start worker, bootstrap epoch, enable flags, SSE and ledger proof, rollback): 3-4.
Total about 20-25 hours, of which 3-4 is a host window.

## 8. What remains for the image build (not built)
- Recipe: `deploy/images/execution-edge.Dockerfile` (stage 1 `rust:1.85.1-slim-bookworm`, `cargo build --locked --release --package edge-service`); plans in
  `docs/EDGE_IMAGE_BUILD_AND_ROLL_PLAN_20261116.md` section 3 (3a repo Dockerfile, 3b capped binary build + overlay) and `docs/OKX_PAPER_EDGE_AUTHORITY_PLAN_20261118.md:51-71`
  (the 8a968a68 image: `DOCKER_BUILDKIT=0 docker build --pull=false --network none -t localhost/portal-execution-edge:okx-paper-20261118 $CTX`).
- Tag convention on the host: `localhost/portal-execution-edge:<purpose>-<YYYYMMDD>` (from-running-source-20261116 = 167e031a, okx-paper-20261118 = 8a968a68, 128MB).
- Rebuilt crates: manager-projection, projection-store-pg, source-qualification, and edge-service (depends on all three: edge-service/Cargo.toml:29,37,46), plus their dependents.
- Size/time: image 100-130 MB. Release build time not measured; a cold debug `--no-run` of edge-service at 1 CPU took 6m27s, so budget 15-25 min for release at --cpus 2.
- Also: new image digest means EDS-12/N29 ledger re-check, a new N26 manifest, runtime pieces of section 5, and the compose files under `deploy/` (compose.execution-manager-realtime.yaml, compose.execution-edge.yaml) for the OKX instance (not checked whether they need an OKX variant).

## 9. Checklist against the OKX Manager catalogue (names only)
Feeds (`manager-projection/src/lib.rs:247-355`, `FEEDS`, 13). A complete cycle is refused with `MissingCatalogueFeed` unless every relation below exists in the catalogue
(`validate_catalogue_for_complete_cycle`, lib.rs:223-236). Named feeds map to relations at lib.rs:195-205 (`ManagerProjectionSource::relation_id`).
- manager.order -> public.orders (Transactional)
- manager.fill -> public.fills (Transactional)
- manager.position -> public.positions_v2 (AccountState)
- manager.account -> public.accounts (AccountState)
- manager.reconciliation -> public.reconciliation_findings (AccountState)
- manager.portfolio -> public.portfolios (Metadata)
- relation.strategy_deployments -> public.strategy_deployments (Metadata)
- relation.account_balances -> public.account_balances (AccountState)
- relation.account_policies -> public.account_policies (Metadata)
- relation.account_reservations -> public.account_reservations (AccountState)
- relation.portfolio_allocations -> public.portfolio_allocations (Metadata)
- relation.risk_profiles -> public.risk_profiles (Metadata)
- relation.domain_events -> public.domain_events (Transactional)
Every relation must have a non-empty key (primary key) column list: the stable source key is built from it (lib.rs:421-441). public.command_journal is mapped (lib.rs:204) but is not one of the 13 feeds.
Profile markers: a relation may declare only these `profile_columns` (lib.rs:173-191); any other declared marker returns `ProfileBindingMismatch`:
- `profile_id` must equal PAPER_OKX_SWAP; `mode` and `environment` must equal `paper`; `venue` must equal `OKX` (changed by this slice, `ManagerProjectionProfile::venue`).
- Only visible values are checked: a missing field is not an error (lib.rs:184-190). Hidden markers/fixed context are not scope proof.
- `catalogue.relation(schema, relation)` is how the Edge looks them up; catalogue digest must be the same across all feeds of a cycle (`validate_feed`, lib.rs:893-905).
Realtime also needs (`main.rs:4373-4385`): the ACTIVE manager projection epoch's profile_id and catalogue_digest must equal the N26 manifest entry.

## 10. Event ledger: what the Manager must serve
Edge side: `manager-extension-contract/src/lib.rs`. Operations (fixed paths, no arbitrary path, lib.rs:177-194):
- GET `/portal/execution/v2/manager/events/anchor?resync=<bool>` (operation_id `managerEventLedgerAnchorV1`)
- GET `/portal/execution/v2/manager/events/tail?lease_token=<opaque>&cursor=<opaque>&page_rows=<1..1000>` (operation_id `managerEventLedgerTailV1`; max 1000 rows, 8 MiB response, lib.rs:25-26)
Outer envelope (decode_extension_success_for_profile, lib.rs:355-395): `contract_revision`=`trading-system.portal-execution.event-ledger.v1`, `authority`=`EXECUTION_CELL`, `profile_id`=PAPER_OKX_SWAP,
`availability`=AVAILABLE, `schema_version`=`trading-system.portal-execution.event-ledger-envelope.v1` (lib.rs:29), `freshness` in FRESH|AGING|DEGRADED|STALE, `completeness` in COMPLETE|PARTIAL|POLL_BOUNDED, `as_of_ms` >= 0, `data` object.
Anchor `data` (lib.rs:775-811): `operation_id`, `snapshot_semantics`=EVENT_LOG_ANCHOR, `source_epoch`, `epoch` (lease epoch), `lease_token`, `cursor`, `lease_expires_at`, and `snapshot` { `snapshot_semantics`=EVENT_LOG_ANCHOR,
`records`=[] (must be empty: no backfill), `source_epoch` (equal to the outer one), `watermark_sequence`, `retention_floor` (>=1 and <= watermark+1), `observed_at` }.
Tail `data` (lib.rs:813-860): `operation_id`, `snapshot_semantics`=EVENT_LOG_ANCHOR, `source_epoch`, `epoch`, `cursor` (next), `retention_floor` (>=1), `as_of`, `events`[] with consecutive `source_sequence` (gap = error).
Event (lib.rs:863-920): `source_sequence` (>0), `event_id`, `entity`, `entity_id`, `entity_version`, `operation` UPSERT|DELETE, `observed_at`, `record` object with `occurred_at` and none of the keys raw, raw_request, raw_response, credential, secret, payload (lib.rs:1061-1077);
`supersedes_event_id` required for DELETE and forbidden for UPSERT.
Edge usage: `manager_event_ledger_command.rs` (anchor at :347-387, admission manifest check :618-635, request through `admitted_extension_execute` :706). The Manager must also have the route allowed by the OKX source proxy location files (not checked).
This is the Edge contract only; whether the OKX Manager implements these two routes is not checked here.

## 11. Image built, and the runtime recipe for PAPER_OKX_SWAP (2026-11-23; nothing applied, nothing started)
Image: `localhost/portal-execution-edge:okx-realtime-20261123`, id `sha256:0057a24973375869746e8807e5d7b22e3c45a27ddf3d7aaa9001c1a41faf5372`, 34,059,161 bytes (shared layers with 167e031a), built from branch head
`7aae34919bf5cfd8d6811fb4fdb37bc14da4866f` (label `org.opencontainers.image.revision`). Binary sha256 `67c7095902cffaae31690f32ffc774ba45caead3971b0d630df0393b5046e1d6` (22,053,744 bytes).
Recipe = overlay as for 8a968a68 (base `localhost/portal-execution-edge@sha256:167e031a...`, `COPY --chown=0:0`, `DOCKER_BUILDKIT=0 docker build --pull=false --network none`, 5 s).
Binary: `docker run --rm --pull=never --network none --cpus 2 --memory 6g -e RUSTUP_TOOLCHAIN=1.85.1-x86_64-unknown-linux-gnu -e CARGO_NET_OFFLINE=true -v <cache>/rustup:/ru -v <cache>/cargo:/cg -v <clean out dir>:/out -v <worktree>:/repo:ro -w /repo/services/portal-execution-edge-rs qdl-rust-builder:1.82.0-v2.3.2 cargo build --locked --release --offline --package edge-service` (clean target dir, 8m10s wall, jobs 2).
Offline smoke (`--network none --read-only`, no env, no mounts): `serve` -> `Error: Config(Missing("EDGE_ENVIRONMENT"))` exit 1; `projection-check` -> `Config(Missing("EDGE_PROJECTION_DATABASE_URL_FILE"))` exit 1; `manager-event-ledger-once` -> `Config(Missing("EDGE_ENVIRONMENT"))` exit 1.

### 11.1 BLOCKER for the shared Paper projection database
The manager projection scope is `(workspace_execution_manager, "paper")` (`manager_projection_command.rs:296,588`; reads use `(claims.workspace_id, state.environment)`, `main.rs:3002,3305,3697,4459`). `profile_id` is only a column.
`uq_projection_one_active_epoch` allows ONE active epoch per `(workspace_id, environment)` (`0001_projection_foundation.sql:23-25`). An OKX worker in the same database would build epochs in the same scope as the Binance worker
and contend for its lease and its ACTIVE epoch; realtime admission then compares the active epoch's `profile_id`/`catalogue_digest` (`main.rs:4380-4385`) and would refuse one of the two. So the shared database is NOT safe for the manager projection as the code stands.
Options (not implemented): (a) make the worker workspace id configurable per profile and give the OKX Edge a workspace claim that matches (needs the Control API claim, not checked); (b) a separate database/schema. The event ledger is separate: its streams are keyed by a binding digest that includes the profile (`0017_eds09_authoritative_event_store.sql:8-9`), so it is profile-safe in a shared database.

### 11.2 Env diff for the OKX Edge (current OKX Edge -> realtime SSE, `manager_projection`), non-secret keys only
Values copied from the running PAPER_BINANCE_USDM Edge where they are profile-neutral; keys containing SECRET/KEY/PASSWORD/TOKEN/DSN/URL are named, values not shown.
- change `EDGE_REALTIME_SSE_ENABLED` false -> true; change `EDGE_ANALYTICS_QUERY_ENABLED` false -> true
- add `EDGE_REALTIME_AUTHORITY_MODE=manager_projection`
- add `EDGE_REALTIME_ACTIVATION_MANIFEST_FILE=/run/secrets/realtime-manager-activation.json` (a manifest with the four tuples, section 4; does not exist for OKX yet)
- add `EDGE_QUERY_CURSOR_KEYS_FILE`, `EDGE_QUERY_CURSOR_ACTIVE_KEY_ID` (secrets; Paper has them), `EDGE_QUERY_CURSOR_TTL_SECONDS=300` (needed by analytics/shadow query; not checked whether analytics alone requires them)
- add tuning as on Paper: `EDGE_REALTIME_EPOCH_JITTER_MS=5000`, `EDGE_REALTIME_FRESHNESS_POLICY_VERSION=paper.realtime.v1`, `EDGE_REALTIME_FRESHNESS_STALE_AFTER_MS=10000`, `EDGE_REALTIME_FRESHNESS_WARNING_AFTER_MS=2000`, `EDGE_REALTIME_HEARTBEAT_SECONDS=15`, `EDGE_REALTIME_MAXIMUM_FUTURE_SKEW_MS=2000`, `EDGE_REALTIME_POLL_BATCH=512`, `EDGE_REALTIME_POLL_INTERVAL_MS=100`, `EDGE_REALTIME_QUEUE_CAPACITY=256`, `EDGE_REALTIME_REPLAY_LIMIT=1024`, `EDGE_REALTIME_VENUE_SESSION=UNKNOWN`
- already present on the OKX Edge: `EDGE_MANAGER_V2_READ_ENABLED=true`, `EDGE_MANAGER_V2_PROFILE_ID=PAPER_OKX_SWAP`, `EDGE_PROJECTION_DATABASE_URL_FILE` (which database it names was not read)
- `EDGE_MANAGER_PROJECTION_ENABLED` stays false on the Edge on Paper too (the worker runs it); `EDGE_PROJECTION_INGESTION_ENABLED=false` (legacy_shadow only).
Event ledger (Edge or worker; the Paper Edge has the keys but ledger disabled, `EDGE_MANAGER_EVENT_LEDGER_STATE_FILE` empty): `EDGE_MANAGER_EVENT_LEDGER_ENABLED=true`, `EDGE_MANAGER_EVENT_LEDGER_ADMISSION_FILE=/run/secrets/event-ledger-runtime-paper-okx.json` (new manifest for PAPER_OKX_SWAP),
`EDGE_MANAGER_EVENT_LEDGER_STATE_FILE=<file in a writable state dir, mode 0600>`, `EDGE_MANAGER_EVENT_LEDGER_POLL_INTERVAL_MS=2000`, `EDGE_MANAGER_EVENT_LEDGER_PAGE_ROWS=200`, `EDGE_MANAGER_EVENT_LEDGER_REANCHOR_AUTHORIZED=false`.
Mounts for the OKX Edge today: `/srv/primus/portal/execution-edge -> /run/secrets` (ro), catalogue release json -> `/run/manager-release/catalogue.json` (ro), `pin.okx.json` -> `/run/manager-source-pin/pin.json` (ro). New: the two manifests and the cursor key file inside the secrets dir, plus a writable state directory only for the ledger worker.

### 11.3 No-port workers, modelled on `portal-execution-edge-manager-projection-worker-1` (exited 143, restart no, cpus 1, mem 1g, user 65532:65532, read-only rootfs, network `portal-execution-edge_execution-private`, no ports, mount `/srv/primus/portal/execution-edge -> /run/secrets` ro)
- Projection worker: same image; entrypoint `/usr/local/bin/portal-execution-edge`, command `manager-projection-run`. Env as the Paper worker with these differences: `EDGE_DELEGATION_AUDIENCE=portal-execution-edge-paper-okx`, `EDGE_MANAGER_V2_PROFILE_ID=PAPER_OKX_SWAP`, `EDGE_SOURCE_ORIGIN` = the OKX Edge's source origin (a different port from Paper's 8444), `EDGE_MANAGER_PROJECTION_ENABLED=true`,
  `EDGE_MANAGER_V2_READ_ENABLED=true`, `EDGE_MANAGER_PROJECTION_OWNER_DIGEST=<new owner digest>`, `EDGE_MANAGER_PROJECTION_POLL_INTERVAL_MS=60000`, `EDGE_PROJECTION_DATABASE_URL_FILE`, the OKX catalogue release and pin variables and mounts (the Paper worker had none of them in its env; the Edge config builder reads them, `main.rs:322-335`, whether the worker needs them was not checked), plus the same TLS/JWKS/source identity files. Rebuild/rollback authorization stay false.
- Ledger worker: same image and mounts, command `manager-event-ledger-run` (`main.rs:~862`), env as above for the ledger plus a writable bind for the state directory. Its first run anchors with `manager-event-ledger-once`; re-anchor only with `manager-event-ledger-reanchor` and `EDGE_MANAGER_EVENT_LEDGER_REANCHOR_AUTHORIZED=true`.
- Migration: the subcommand is `projection-migrate` (`main.rs:828`); `projection-check` only connects and pings (`main.rs:5430-5440`). Run once with the new image before any worker: it applies only 0029 if the shared DB is at 28 (assuming checksums of 0001-0028 equal the applied ones: not checked).

### 11.4 What the old Edge image (167e031a) does against the DB after 0029
`PgProjectionStore::connect` only opens a pool (`projection-store-pg/src/lib.rs:145-157`) and `ping` runs `SELECT 1` (:229-232); neither reads `_sqlx_migrations`. The only caller of `migrate()` in the service is the `projection-migrate` subcommand (`main.rs:5435`). So `serve` and the Paper workers keep running; the CHECK widening
does not affect Binance rows. An old image running `projection-migrate` after 0029 would fail with `Migration(VersionMissing(29))` (observed in a test run).
