# Production DB Migration Runbook — QuantBT 1.3.0 & Research-to-Execution Alpha Link

- **Date:** 2026-12-11
- **Target Database:** Control API PostgreSQL (`portal_control`)
- **Baseline Reference (Stable):** `portal-stable-v1-0-1-portal-postgres-1` (`core_v16` lineage: **154** rows in `public.pgmigrations`, head `1723680000160_execution-default-workspace-grants`)
- **Verified Dev Database:** `portal-portal-postgres-1` (**157** rows in `public.pgmigrations`, head `1723680000207_research-execution-alpha-links-v1`)
- **Migration Runner Entrypoint:** `apps/control-api/package.json` `"migrate:up": "node dist/cli/migrate.js"` (`apps/control-api/src/cli/migrate.ts`, requires `DATABASE_URL`)

---

## 1. Exact Schema & Ledger Delta (`stable v1.0.1` -> `dev / Q130`)

Stable `v1.0.1` sits at **154** applied migrations (`core_v16` lineage ending at `1723680000160_execution-default-workspace-grants`). Between `160` and the head of `apps/control-api/migrations/`, the catalog contains 20 files (`161`..`207`):

1. **Historical Intake Catalog (`161`..`204`, joined automatically via `205`)**
   - `1723680000161`..`1723680000204` AI-Native / Research intake SQL files (registered in `apps/control-api/migrations/support/history-join-v1.json`, total catalog files = `187`; lineages: `core_v16=154`, `research=152`, `contributor=171`).
2. **Forward Migrations Executed After `core_v16` (`205`..`207`)**
   - `1723680000205_integration-history-join-v1.js` (with `support/history-join-v1.cjs`): validates the pre-join lineage (`154`-row `core_v16`), executes missing catalog SQL statements atomically inside a single transaction, and writes an immutable receipt into `public.portal_migration_history_joins_v1`.
   - `1723680000206_ai-native-worker-fences-v1.sql`: additive `ai_native.analysis_worker_fences` table, indexes, and trigger guard.
   - `1723680000207_research-execution-alpha-links-v1.sql`: additive & idempotent (`CREATE SCHEMA IF NOT EXISTS research; CREATE TABLE IF NOT EXISTS ...`) table `research.execution_alpha_links_v1` + 2 partial indexes (`research_execution_alpha_links_run_idx`, `research_execution_alpha_links_rc_idx`) linking Execution Alphas to `run_read_models`, P21 `release_candidate_id`, and Gate R1/R2 rows in `governance_approval_requests`.

### Explicitly Untouched Data Stores (DO NOT MODIFY)
- `portal_execution` PostgreSQL database (no DDL changes in this upgrade)
- OKX HMD storage and SQLite ledgers (`/mnt/primus_market_data_01/primus/historical-market-data/...`, `f4_clean_v1/ledger.sqlite`, `checkpoint.sqlite`)

---

## 2. Pre-Flight Checklist (Mandatory Before Production Apply)

1. Confirm the target container / PostgreSQL cluster identity and current `pgmigrations` head:
   ```bash
   sudo -n docker exec <prod-postgres-container> psql -U portal -d portal_control -c \
     "SELECT count(*) AS count, max(name) AS latest_migration FROM pgmigrations;"
   ```
   Expected on `stable v1.0.1`: `count = 154`, `latest_migration = 1723680000160_execution-default-workspace-grants`.

2. Create a verified compressed logical backup (`pg_dump -Fc`) and record its SHA-256 before any DDL/migration runs:
   ```bash
   BACKUP_FILE="/tmp/portal_control_pre_q130_$(date -u +%Y%m%dT%H%M%SZ).dump"
   sudo -n docker exec <prod-postgres-container> pg_dump -U portal -d portal_control -Fc \
     > "${BACKUP_FILE}"
   sha256sum "${BACKUP_FILE}"
   pg_restore --list "${BACKUP_FILE}" | tail -n 10
   ```

3. Check for active DDL locks or long-running queries on `portal_control`:
   ```bash
   sudo -n docker exec <prod-postgres-container> psql -U portal -d portal_control -c \
     "SELECT pid, state, wait_event_type, left(query, 80) AS query FROM pg_stat_activity WHERE datname = 'portal_control' AND pid <> pg_backend_pid();"
   ```

4. Ensure OKX HMD resource rules do not contend during container rebuilds (`primus-build --wait` / clean drain protocol if building on the same host).

---

## 3. Execution Paths

### Path A — Full Branch Promotion (Recommended Standard Upgrade)
When promoting the full Control API image containing `dist/cli/migrate.js` and `apps/control-api/migrations/`:

1. Confirm `DATABASE_URL` points to production `portal_control` (`postgres://portal:***@<host>:<port>/portal_control`) and run the shipped migration CLI from the **new** Control API container/release image:
   ```bash
   sudo -n docker exec -e DATABASE_URL="<prod-portal-control-url>" <prod-control-api-container> \
     npm run migrate:up
   ```
   What `migrate:up` (`node dist/cli/migrate.js`) does automatically:
   - Acquires advisory lock `7241865325823964` (`history-join-v1.cjs`).
   - Runs `recoverLegacyN09BeforeMigrate` and `recordN09LedgerSentinel` checks.
   - Verifies catalog checksums (`history-join-v1.json`) — all migrations `> 1723680000205` (`206`, `207`) are accepted as forward migrations.
   - Applies `1723680000205_integration-history-join-v1` + `1723680000206` + `1723680000207` cleanly using `node-pg-migrate` (`pgmigrations` goes `154 -> 157`).

### Path B — Targeted Additive DDL Only (Temporary / Pre-Rollout Standalone Prep)
If you need `research.execution_alpha_links_v1` created prior to rolling the full `205` history-join image:

1. Execute ONLY the idempotent DDL (do **NOT** insert `1723680000207_research-execution-alpha-links-v1` into `pgmigrations` ahead of `205`! Inserting `207` before `205` would cause `node-pg-migrate` `checkOrder` and `historyBeforeJoin` to refuse `0205` later because `0207` sorts after `0205`):
   ```bash
   sudo -n docker exec -i <prod-postgres-container> psql -U portal -d portal_control \
     < /home/bobby/portal-core-v17-work/apps/control-api/migrations/1723680000207_research-execution-alpha-links-v1.sql
   ```
2. When full promotion later runs Path A (`npm run migrate:up`), `1723680000207_research-execution-alpha-links-v1.sql` uses `CREATE SCHEMA IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`, and `CREATE INDEX IF NOT EXISTS`, so `migrate:up` completes `205 -> 206 -> 207` cleanly without object-already-exists errors.

---

## 4. Post-Migration Verification

1. Verify `pgmigrations` and history-join receipt:
   ```bash
   sudo -n docker exec <prod-postgres-container> psql -U portal -d portal_control -c \
     "SELECT count(*) AS count, max(name) AS head FROM pgmigrations;"
   sudo -n docker exec <prod-postgres-container> psql -U portal -d portal_control -c \
     "SELECT version, receipt->>'lineage' AS lineage, jsonb_array_length(receipt->'executed_names') AS joined_count FROM public.portal_migration_history_joins_v1;"
   ```
   Expected for Path A: `count = 157`, `head = 1723680000207_research-execution-alpha-links-v1`, `lineage = core_v16`.

2. Verify `research.execution_alpha_links_v1` table, PK, and partial indexes:
   ```bash
   sudo -n docker exec <prod-postgres-container> psql -U portal -d portal_control -c \
     "\d research.execution_alpha_links_v1"
   ```
   Expected indexes:
   - `execution_alpha_links_v1_pkey` (`PRIMARY KEY (workspace_id, execution_alpha_id)`)
   - `research_execution_alpha_links_run_idx` (`(workspace_id, run_id) WHERE run_id IS NOT NULL`)
   - `research_execution_alpha_links_rc_idx` (`(workspace_id, release_candidate_id) WHERE release_candidate_id IS NOT NULL`)

3. Smoke check the authenticated read endpoint on Control API:
   - `GET /api/v1/execution/observed/alphas/<alphaId>/research-link?environment=paper` returns HTTP `200` with `schema_version: "portal.execution.observed-alpha-research-link.v1"` and `state: "UNLINKED"` or `"LINKED"`.

---

## 5. Safe Rollback Procedure

> **Important:** `1723680000205_integration-history-join-v1.js` sets `exports.down = false` (append-only forward join; never run an older Control API binary or downward migration against a post-join ledger).

- **If rolling back Path A (full `205..207` upgrade):**
  1. Stop the new Control API container and redeploy the previous `stable v1.0.1` Control API image.
  2. Restore the pre-migration verified backup created in Section 2 into a clean `portal_control` database:
     ```bash
     sudo -n docker exec -i <prod-postgres-container> pg_restore -U portal -d portal_control --clean --if-exists < "${BACKUP_FILE}"
     ```
  3. Confirm `pgmigrations` returns to `count = 154` / `1723680000160_execution-default-workspace-grants`.

- **If rolling back Path B (standalone additive DDL before `205`, only if `research.execution_alpha_links_v1` has 0 rows or links are safe to discard):**
  ```sql
  SELECT count(*) FROM research.execution_alpha_links_v1;
  DROP TABLE IF EXISTS research.execution_alpha_links_v1;
  ```
