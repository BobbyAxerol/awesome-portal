# DEV_CELL_MANIFEST · what an AI Native dev cell must have before journeys B / C can run for real (S11-C3)

```text
status:     PROPOSED · S11-C3 (2026-10-25) · base 4fd147ee (wave-1 merged tree) · amended S11-D3 for S11-K2 (researcher identity, negative rows, audit A 7.3f)
authority:  A: §7.1 (BR-04, BR-66, vận hành) · §10.2 · CA-12 ; IMPL INTEGRATION_GAPS BR-04 / BR-66 ; F5-12, F7-10, F8-09, F9-05, F10-08, F14-11
machine:    apps/control-api/test/ai-native-journeys/dev-cell.manifest.json (schema ai_native.dev_cell_manifest.v1)
smoke:      apps/control-api/test/ai-native-journeys/dev-cell-smoke.mjs (+ .d.mts) ; tests apps/control-api/test/ai-native-s11-c3-smoke.spec.ts (13), apps/control-api/test/ai-native-s11-k2-devcell.spec.ts (4)
runtime:    the smoke never starts a service, opens a port or listens; offline is the default; network probes only with --probe-network and only to declared hosts
```

The JSON manifest is the source of truth; this page explains it. Port values come from `compose.yaml` and `apps/control-api/src/config.ts`. The manifest adds no port, service, flag or setting.

## 1. Services

| id | port (source) | URL key / default | health |
|---|---|---|---|
| control-api | 4000 (compose `expose`, portal-web upstream) | `AI_NATIVE_DEV_CELL_CONTROL_API_URL` / `http://control-api:4000` | `GET /api/control/readyz` → 200 (readyz runs `SELECT 1`) |
| portal-api | 8000 (compose, `PORTAL_API_BASE_URL` default) | `PORTAL_API_BASE_URL` / `http://portal-api:8000` | `GET /api/ready` → 200 |
| portal-postgres | 5432 (compose, `DATABASE_URL`) | `DATABASE_URL` / none | TCP open and close only (never authenticates or queries) |
| portal-nats | 4222 client, 8222 monitor (compose) | `AI_NATIVE_DEV_CELL_NATS_MONITOR_URL` / `http://portal-nats:8222` | `GET /healthz` → 200 |
| portal-minio | 9000 (compose) | `AI_NATIVE_DEV_CELL_MINIO_URL` / `http://portal-minio:9000` | `GET /minio/health/live` → 200 [SUY RA: compose itself uses `mc ready local`] |
| quant-worker-py | none (no healthcheck; `expose 8000` is not a health endpoint) | none | NONE: readiness shows only when a dispatched run consumes `QUANT_JOBS`, so the smoke reports `NOT_REACHABLE WORKER_HEALTH_NOT_OBSERVABLE` |
| ai-native-analysis-worker | no port (LocalSubprocessRunner or the S11-B3 file transport) | `AI_NATIVE_ANALYSIS_PYTHON` (python3), `AI_NATIVE_ANALYSIS_WORKER_DIR` | LOCAL_STATIC: interpreter on PATH and directory present; neither is executed |

Network probes may reach only the hosts in `probe_hosts`: loopback plus the compose service names. Any other host answers `HOST_NOT_DECLARED`.

## 2. Flags and settings

- **Research (5), all `true` for B / C:** `FEATURE_RESEARCH_IMPORTED_EXECUTION`, `_RUN_PRODUCER`, `_PROGRESS`, `_RETAINED_ARTIFACTS`, `_EVIDENCE` (config.ts:756-766).
- **AI Native (15), each listed with the journeys that need it:** `FEATURE_AI_NATIVE`, `_ANALYSIS`, `_ANALYSIS_LOCAL_RUNNER`, `_FIXTURE_EVIDENCE`, `_DRAFTS`, `_PREVIEW`, `_AUTHORING`, `_EXPERIMENTS`, `_DISPATCH`, `_READOUT`, `_REVIEWS`, `_CONTEXT_V1` (B, C), `_BRANCHES` (B, C), `_PROVIDER`, `_FIXTURE_BRIDGE`.
- **Must stay off:** `FEATURE_AI_NATIVE_FIXTURE_RUNS` (B, C: a canonical run must be real) and `FEATURE_AI_NATIVE_PROVIDER_ADAPTER` (C uses the declared test adapter, never a provider).
- **Settings:**
  - `INTERNAL_PRINCIPAL_SECRET`: checked for presence only; its value never enters the report. Required by the imported-execution flag.
  - `AI_NATIVE_ARTIFACT_ROOT`: must be non-empty, otherwise staged artifacts are recorded NOT_PERSISTED.

## 3. Identity and adapter binding

- **`identity.ai_native_admin`.**
  - Needs a Portal ADMIN, because run creation needs ADMIN (run-admission.service.ts:161-163, BR-13), plus membership of an AI Native workspace.
  - Keys: `AI_NATIVE_DEV_CELL_WORKSPACE_ID` and `AI_NATIVE_DEV_CELL_SESSION_TOKEN`. The token is an operator-created session cookie value; it is read only with `--probe-network`, sent only to the control-api URL, and never printed.
  - Probes: `GET /api/auth/context` must show role ADMIN, then the drafts cold-entry route for the workspace.
- **`identity.ai_native_researcher`** (S11-K2).
  - A non-ADMIN Portal USER who is a member of the dev workspace. Not a prerequisite: it gates only the negative rows of §3b.
  - Keys: `AI_NATIVE_DEV_CELL_RESEARCHER_SESSION_TOKEN` (operator-created cookie value, read only with `--probe-network`, sent only to the control-api URL, never printed) and the shared `AI_NATIVE_DEV_CELL_WORKSPACE_ID`.
  - Probes: `GET /api/auth/context` must show role USER (an ADMIN token is refused `ROLE_NOT_RESEARCHER`), then the drafts cold entry.
- **`binding.imported_alpha`.**
  - Profile `p17.imported-signal-notional.v1`, gated by `FEATURE_RESEARCH_IMPORTED_EXECUTION`.
  - Key `AI_NATIVE_DEV_CELL_ALPHA_VERSION_ID`.
  - Probe `GET /api/v1/research/alpha-versions/{id}/publication` → 200, which proves a registered, digest-bound version the actor can read.

## 3b. Negative rows (S11-K2; all run as the researcher, GET only)

| row | request | expected (PASS = refused as declared) | flags |
|---|---|---|---|
| `negative.workspace_totals_denied` | usage totals, scope WORKSPACE | 200, `scope_applied` ACTOR, `WORKSPACE_TOTALS_NOT_PERMITTED` | FEATURE_AI_NATIVE, _USAGE_V2 |
| `negative.other_session_not_found` | snapshot of `AI_NATIVE_DEV_CELL_OTHER_SESSION_ID` (e.g. one the ADMIN owns) | 404 `AI_NATIVE_SESSION_NOT_FOUND` | FEATURE_AI_NATIVE |
| `negative.ops_metrics_admin_only` | `GET ops/metrics` | 200, `access.state` NOT_PERMITTED, metrics null | FEATURE_AI_NATIVE |
| `negative.run_create_admin_only` | POST research runs | 403 `RESEARCH_RUN_CREATE_FORBIDDEN`; `JOURNEY_ONLY`: never issued by the smoke | research flags |

An answered row is a permission leak: FAIL and verdict NOT_READY. A refused row never makes the cell READY.

## 4. dev-cell-smoke

Run it from `apps/control-api`:

```bash
node test/ai-native-journeys/dev-cell-smoke.mjs                       # offline (default): env + config only
node test/ai-native-journeys/dev-cell-smoke.mjs --env-file <file>     # read flags from an env file instead of the shell
node test/ai-native-journeys/dev-cell-smoke.mjs --probe-network       # GET / TCP to declared hosts only (operator, on the cell)
node test/ai-native-journeys/dev-cell-smoke.mjs --json                # ai_native.dev_cell_smoke report
```

- **Verdicts per prerequisite:** READY / MISSING_SERVICE / MISSING_FLAG / MISSING_PERMISSION / NOT_REACHABLE, each with a `reason_code`.
- **Exit codes:** 0 READY, 2 not ready, 64 usage error.
- **Negatives (report key `negatives`, text lines prefixed `researcher` / `negative`):** PASS (refused as declared) / FAIL (answered: a permission leak, verdict NOT_READY) / NOT_RUN with the reason (identity not probed, role not researcher, flag off, input not configured, write not probed).
- An absent setting maps to MISSING_FLAG with `SETTING_ABSENT`. A probe that throws maps to NOT_REACHABLE with `PROBE_FAILED`.
- The journeys harness consumes this report and names, step by step, the prerequisites that are not READY.

**Run on this machine (2026-10-25, offline, exit 2): NOT_READY.**

- READY 3: FIXTURE_RUNS off, PROVIDER_ADAPTER off, analysis-worker static check.
- MISSING_SERVICE 1: portal-postgres, `URL_NOT_CONFIGURED`.
- MISSING_FLAG 23: every research and AI Native flag, both settings, and the binding (`BINDING_FLAG_OFF`).
- MISSING_PERMISSION 1: identity, `IDENTITY_NOT_PROBED`.
- NOT_REACHABLE 5:
  - control-api, portal-api, nats and minio: `NETWORK_PROBE_DISABLED`
  - quant-worker-py: `WORKER_HEALTH_NOT_OBSERVABLE`
- After S11-K2 (same totals): `researcher MISSING_PERMISSION identity.ai_native_researcher (IDENTITY_NOT_PROBED)`; three negatives NOT_RUN `FLAG_OFF_FEATURE_AI_NATIVE`; the write row NOT_RUN `WRITE_NOT_PROBED_BY_SMOKE`.

Evidence: `SCR/c3work/smoke_offline.txt`.

## 5. Real-cell rows (kept NOT_RUN · Q-ACCESS)

None of these rows ran: the smoke has not proven any granted path. All six share the same missing inputs:

- every flag of §2
- a reachable control-api / portal-api / postgres / nats / minio
- an ADMIN session token and AI Native workspace id (and a researcher token for the negative rows)
- an imported alpha version id

Row by row:

| row | what it needs on top of the shared inputs | owner |
|---|---|---|
| F5-12 real readout through REAL readers | a readable canonical run in the cell (BR-04) | Q-ACCESS |
| F7-10 real Import parse / gates / register / listPage | portal-api reachable, binding READY (BR-04) | Q-ACCESS |
| F8-09 real dispatch | ADMIN identity, the five research flags, quant-worker-py consuming (BR-66, BR-04) | Q-ACCESS |
| F9-05 REAL batch progress / cancel / create / preflightGet | as F8-09 | Q-ACCESS |
| F10-08 REAL Hub reads, real provider review, lineage, native cache receipts | as F8-09, plus a provider (BR-10, BR-82) | Q-ACCESS |
| F14-11 worker cancel on a real runner, B2 writes on a real cell | as F8-09 | Q-ACCESS |
