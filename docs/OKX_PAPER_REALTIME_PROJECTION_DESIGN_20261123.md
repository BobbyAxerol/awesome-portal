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
- Whether the OKX Manager catalogue exposes the 12 feeds the projection requires (`feed_count = 12`, 0012:62) and a `venue`/`profile_id` visible marker: not checked.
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
