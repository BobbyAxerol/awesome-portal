# Phase report ANX-03 · V11 §18.1 template · S3 wave 1 · backend and worker

status: PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22) · 2026-10-23 · written by package S3-PD1 from the S3-B1 and S3-C1 package reports and the lead's lane facts. Wave 1 only: market context, analysis jobs, resource governor, dispatch, internal ingress, agent tools and the Python worker. Screen 02 Path B is wave 2 and is in progress (S3-A1). Nothing ran against a real venue, a real dataset, a real provider, a deployed transport, a container or a browser. Locators: `S3W1:` = branch tree after `patches/s3w1-over-f17ab8e4.patch` on `f17ab8e4`; `BE/` = `apps/control-api/src/ai-native/`, `AN/` = `BE/analysis/`, `BT/` = `apps/control-api/test/`, `WK/` = `apps/portal/backend/src/portal_api/ai_native/`, `WT/` = `apps/portal/backend/tests/ai_native/analysis_worker/`, `CT/` = `packages/contracts/ai-native/analysis/`, `IMPL:` = `upgrade/ai_native_loop/implementation/` (Mac mirror `tmp/ai-native-impl/`). Design authority `S3_COMMON.md` DX-91…DX-99; guide v1.1 §15.1–§15.4, §19.2–§19.4, §11.2, §11.4, §11.6, §10.1–§10.2 (`GUIDE11`).

**Phase / title:**
ANX-03 · wave 1 · Data/Candle reader and bounded analysis scratchpad: market context binding, bounded bars pages, episode scans, declared analysis jobs with attempts, artifacts, usage and allowance, resource governor, outbox dispatch to a sibling transport, internal result ingress, four agent tools, stdlib Python worker · GUIDE11 §15.1–§15.4, §19.2–§19.4; spec `hifi/docs/screens/02_write_indicator.md` §3 Path B, §6, §9, §11 for the backend half; `IMPL:API_AND_TOOL.md` §16.

**Base approved SHA / current branch / HEAD SHA:**
- Base approved SHA: 7818d5631e0da37563bca5715fd46d40b66ef1de (BR-00 ANSWERED).
- Current branch: `feat/ai-native/anx-00-01-thanhvuong`, pushed head `f17ab8e4` before this wave (S2 pushed).
- HEAD SHA after this wave: `4a8980e6` (commits `cf298d2a`, `6dce3356`, `e48c95f3`, `353a7b8d`, `4a8980e6` over `f17ab8e4`; scope guard over the range 99 rows PASS; SHAs recorded by a follow-up docs commit). `patches/s3w1-over-f17ab8e4.patch` (sha256-16 `8847db0e6ec90b27`, 90 `diff` headers, 67 new and 23 modified files, +27 489 −80 by `git apply --numstat -p1`) lands as 5 commits from `commit_plan_s3w1.py` (`IMPL:COMMIT_PLAN.md` "S3 wave 1"); SHAs recorded by a follow-up docs commit.

**HiFi/spec version / upstream contract snapshot / bridge version:**
- Hi-fi v5.0-P4 unchanged; no screen drawn in wave 1.
- Upstream contract snapshot: `7818d563`; `MarketCandlesService.candles` of the execution module imported read-only for VENUE bars (DX-92).
- AI Native contract: `ai-native-session.openapi.json` gains nine operations (seventeen → twenty-six in `ai-native-session.contract.spec.ts`), the components of §16.3, regenerated d.ts and two `contracts-snapshot.json` digests; the openapi `info.description` now says `BASELINE_RECEIVED 7818d563` instead of the stale `PENDING_BOBBY_BASELINE` (DX-103, `S3W1:packages/contracts/openapi/ai-native-session.openapi.json:6`). New worker contract `CT/job.schema.json`, `CT/result.schema.json` with 4 job and 5 result samples.
- Bridge version: `1.0.0-proposed`, unchanged.

**Scope: allowed files, wiring exceptions, protected files changed = 0:**

| Class | Files | Lines from the patch |
|---|---|---|
| New migration | `apps/control-api/migrations/1723680000148_ai-native-analysis-v1.sql` | +292 |
| New BE `AN/` | 17: `analysis.contract`, `analysis.ports`, `analysis.store`, `analysis.repository`, `market-context.service`, `market-fixture`, `episodes.engine`, `formula`, `governor.service`, `analysis.ingest`, `analysis.service`, `outbox.service`, `local-runner`, `analysis.controller`, `analysis-ingress.controller`, `analysis.tools.args`, `analysis.tools` | +4 320 |
| Shared ai-native BE, additive | 13: `session.contract.ts` (+814 −9), `ai-native.module.ts` (+56 −1), `message.service.ts` (+47 −2), `gateway/policy.ts` (+37 −1), `profile/exposure.service.ts` (+22), `projection.ts` (+21 −1), `gateway/agent-gateway.ts` (+11), `session.service.ts` (+8 −1), `gateway/tools.ts` (+7), `ids.ts` (+3 −1), `gateway/tool-registry.ts` (+3), `context/manifest.ts` (+2), `session.store.ts` (+2 −1) | +1 033 −17 |
| New BE specs | 2: `BT/ai-native-analysis.spec.ts` (1 007 lines, 37 tests), `BT/ai-native-analysis.db.spec.ts` (189 lines, 3 tests) | +1 196 |
| Changed BE specs | 3: `ai-native-session.contract.spec.ts` (+11 −1, nine operationIds), `ai-native-readers-2.spec.ts` (+2 −1, S2 tools checked as one contiguous run), `ai-native-profile.db.spec.ts` (+3 −2, DX-100) | +16 −4 |
| New worker `WK/` | 18: `worker.py` (19), `README.md` (103), `ai_native_analysis/{__init__, artifacts, bars, digests, episodes, errors, event_study, features, formula, job, limits, run_job, validator}.py`, `ai_native_analysis/contract/{README.md, job.schema.json, result.schema.json}` (byte copies of `CT/`) | +5 339 |
| New worker tests `WT/` | 18: `ai_native_analysis_support.py`, `ai_native_analysis_make_samples.py`, nine `test_ai_native_analysis_*.py`, seven `samples/job.c1.*.json` | +5 334 |
| Changed FE, additive | 2: `api/aiNativeRefusal.ts` (+16, 14 codes onto existing kinds), `__tests__/refusal.test.ts` (+2 −2, 30 → 44) | +18 −2 |
| Contracts | `CT/**` (2 schemas, 9 samples, new), `openapi/ai-native-session.openapi.json` (+3 451 −37), `generated/ai-native-session.d.ts` (+1 077 −17), `contracts-snapshot.json` (+2 −2), approved `additive_wiring` | +10 160 −56 |
| Wiring exceptions | `apps/control-api/src/config.ts` (+20, eight keys of §16.7); R2 `capability-inventory.v1.json` (+101 −1, ten rows, `route_count` 270 → 280, DX-57 pattern) | +121 −1 |

- Total 90 files: 67 new, 23 modified, 0 deleted; +27 489 −80 (`git apply --numstat -p1`).
- Scope guard (lead): `scope_check.py` over the 90 rows PASS. The worker sits in the manifest's editable AI Native Python area `apps/portal/backend/src/portal_api/ai_native/**` and its tests in `apps/portal/backend/tests/ai_native/**` (DX-101).
- Protected files changed = 0: `src/research/**` and the execution module imported and called only; `app.module.ts` untouched; no file under `apps/portal/backend/src/portal_api/` outside `ai_native/` changed.

**Goal and acceptance IDs:**
Exit gate GUIDE11 phase row ANX-03: no alpha registry required; no network or secrets in the worker; artifact lifecycle correct; scope, selection and coverage never hidden; resource cap enforced; analysis flag off independently. Wave 1 delivers the backend half on stubs, fixtures and a disposable database; the screen half is wave 2.

| Id | Wave 1 result |
|---|---|
| 02-A02 agent cites an analysis | PARTIAL · `ANALYSIS_RECEIPT` card carries artifact refs and verbatim numbers; the answer audit needs a provider and screen 02 |
| 02-A03 cold chat, no alpha or data | NOT_IN_WAVE1 · screen 02 |
| 02-A04 E1 formula, no data | PASS on stubs · `FORMULA` needs no binding and no pin; worker `formula.v1` 83-test suite covers it |
| 02-A05 E1 candles, no alpha | PASS on stubs and the DB spec · binding + receipt, no registry write; `analyses` rows name `binding_ref`, never an alpha |
| 02-A07, 02-A08 | NOT_IN_WAVE1 · screen 02 |
| 02-A19 artifact crash, strict reject, 0 ≠ absence | PASS on stubs · `WORKER_RESULT_MISSING`, `WORKER_RESULT_INVALID`, zod strict ingest, `NOT_PERSISTED` with reason, null never 0 |
| 02-A22 overlapping and censored events | PASS on stubs · counts candidate / matched / eligible / labeled / censored / overlap_dropped per overlap policy; TS engine and worker agree bit for bit |
| HF-V11-04 multi-page | PASS on stubs · bars pages and persisted rows by cursor, coverage `PARTIAL` with `next_cursor` |
| HF-V11-31 counterexamples | PASS on stubs · `market.find_episodes` ANALYZE_BOUNDED; screen half wave 2 |
| Resource cap | PASS in code and tests on the Mac and the server for wall, CPU, output and tails; memory enforced on Linux only (BR-46); container NOT_PROVEN (BR-38) |

**Implemented FE:**
None beyond the refusal map: `FE/api/aiNativeRefusal.ts` maps the 14 new codes onto existing kinds; `refusal.test.ts` 30 → 44 cases. Screen 02 Path B is wave 2 (S3-A1).

**Implemented AI Native BE:**

Operations, under `/api/v1/quantbt/ai-native` (`AN/analysis.controller.ts:123`), guard order `FEATURE_AI_NATIVE` 404 → `FEATURE_AI_NATIVE_ANALYSIS` 404 `AI_NATIVE_ANALYSIS_NOT_ENABLED` (`:82`) → `SessionGuard` 401; writes check origin and CSRF; GETs answer `ETag`, `private, no-cache` and 304; 403 and 404 read the same; 503 carries `Retry-After`.

| Method and path | operationId | Effect | Success |
|---|---|---|---|
| `POST market-context/resolve` | `aiNativeMarketContextResolveV1` | READ_AUTHORIZED | 201, replay 200 |
| `GET market-context/{bindingRef}` | `aiNativeMarketContextGetV1` | READ_AUTHORIZED | 200 / 304 |
| `GET market-context/{bindingRef}/bars` | `aiNativeMarketContextBarsV1` | READ_AUTHORIZED | 200 page ≤ 2 048 bars, default 512 |
| `POST market-context/{bindingRef}/episodes` | `aiNativeMarketContextEpisodesV1` | ANALYZE_BOUNDED, synchronous | 200, scan ≤ 8 192 bars, cursor |
| `POST analyses` | `aiNativeAnalysisCreateV1` | ANALYZE_BOUNDED | 202 with `Location`, replay 200 |
| `GET analyses` | `aiNativeAnalysisListV1` | READ_AUTHORIZED | 200 / 304 |
| `GET analyses/{analysisId}` | `aiNativeAnalysisGetV1` | READ_AUTHORIZED | 200 / 304 |
| `POST analyses/{analysisId}/attempts` | `aiNativeAnalysisRerunV1` | ANALYZE_BOUNDED | 202, replay 200 |
| `GET analyses/{analysisId}/rows` | `aiNativeAnalysisRowsV1` | READ_AUTHORIZED | 200, ≤ 2 000 rows or 256 KiB per page |
| `POST /internal/ai-native/analysis/{analysisId}/attempts/{attemptId}` | none, `INTENTIONALLY_UNEXPOSED`, consumer WORKER | worker result ingress | 200 |

Tools (catalog `BE/gateway/policy.ts:263-290`, executors `AN/analysis.tools.ts`):

| Tool | Effect | Pin | Card | Note |
|---|---|---|---|---|
| `market.resolve_context` | READ_AUTHORIZED | none | `READ_RECEIPT`, group `market_context` | DATASET refused in process 422 `MARKET_BINDING_NOT_RESOLVABLE` (BR-39) |
| `market.read_bars` | READ_AUTHORIZED | MARKET | `READ_RECEIPT`, continuation `t:` | content ≤ 8 192 characters |
| `market.find_episodes` | ANALYZE_BOUNDED | MARKET | `ANALYSIS_RECEIPT` | persisted analysis `IN_PROCESS_TS` |
| `analysis.execute` | ANALYZE_BOUNDED | MARKET for candle kinds, none for FORMULA | `ANALYSIS_RECEIPT` | waits ≤ min(wall + 15 s, 75 s), then reports the state (`AN/analysis.tools.ts:67-68`, `:254`) |

Contract additions (`BE/session.contract.ts`, `AN/analysis.contract.ts`): ref kind `MARKET`; card `ANALYSIS_RECEIPT`; interaction kind `approval` with effect `GRANT_ONE_ANALYSIS` and an `approval` block checked by `superRefine` (`session.contract.ts:769-782`); optional snapshot axis `compute` (`:377`); effect class `ANALYZE_BOUNDED`; 14 error codes (`:207-221`); read groups `market_context`, `analysis_results`; the ReadReceipt and profile operation-id pattern widened to `^(research|aiNative)…`; ref gains `binding_ref`, `analysis_id`; limits `AI_NATIVE_ANALYSIS_LIMITS` (`:1573-1585`): CPU 30 000 ms, wall 60 000 ms, memory 536 870 912 bytes, output 16 777 216 bytes, bars page 512 default / 2 048 max, scan 8 192 bars, 2 048 events, 2 000 inline rows, 262 144 inline bytes, tails 8 192.

Migration 148 (`S3W1:apps/control-api/migrations/1723680000148_ai-native-analysis-v1.sql`, 292 lines): six tables `market_bindings` (`:28`), `analyses` (`:43`), `analysis_attempts` (`:73`), `artifact_manifests` (`:96`), `resource_reservations` (`:126`), `job_outbox` (`:145`); widened `interactions_kind_check` (+APPROVAL), `exposure_events_operation_id_check`, `exposure_events_group_check` (`:160-169`); target guards (`:213-225`), append-only guards on bindings, analyses, attempts, manifests (`:231-240`), `reservation_release_guard` ACTIVE → RELEASED once (`:258`), no-delete guards on reservations and outbox (`:261-264`); grants SELECT + INSERT on all six, UPDATE only on (`state`, `released_at_utc_ms`, `release_reason`) of reservations and (`claimed_at_utc_ms`, `claim_owner`, `acked_at_utc_ms`) of the outbox, never DELETE (`:273-276`). Detail in `IMPL:API_AND_TOOL.md` §16.6.

Dispatch (DX-95 as built): the `job_outbox` row is written in the same transaction as the QUEUED attempt; flush is single-flight with a lease sweep; one row is claimed `FOR UPDATE SKIP LOCKED` with a 120 s lease (`AN/outbox.service.ts:39`, `AN/analysis.repository.ts:407`); the reservation is taken under advisory lock `1723680000148` (`AN/analysis.repository.ts:355`), no slot gives the claim back; the job is built outside the transaction (bars read, digested, validated against `AiNativeAnalysisJobSchema`), published on the sibling port `AI_NATIVE_ANALYSIS_TRANSPORT` (`AN/analysis.ports.ts:26`), then acked. Build failure → FAILED `INPUT_BARS_UNAVAILABLE` / `INPUT_BARS_INVALID` and release `DISPATCH_FAILED`; publish failure → release, the claim expires. Wakeups on create, rerun and terminal ingest; a 5 s timer only when both analysis flags are on (`AN/outbox.service.ts:40`). `FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER=true` binds `LocalSubprocessRunner`, otherwise `UnavailableAnalysisTransport` and `POST analyses` answers 503 (`BE/ai-native.module.ts:184-190`).

Runner (`AN/local-runner.ts`): `<AI_NATIVE_ANALYSIS_PYTHON> -I <repo>/<AI_NATIVE_ANALYSIS_WORKER_DIR>/worker.py --job <staging>/<analysis_id>/<attempt_id>/job.json --out …/result.json --artifact-dir …/artifacts` (`:57`); staging `<AI_NATIVE_ARTIFACT_ROOT>/staging` or `<os tmp>/ai-native-analysis/staging`; cwd the worker dir; environment only `PATH`, `LANG` / `LC_ALL=C.UTF-8`, `PYTHONDONTWRITEBYTECODE=1`, `PYTHONHASHSEED=0` (`:100`); detached process group (`:102`); RUNNING ingested on spawn; at wall + 10 s SIGTERM, SIGKILL 2 s later (`:48`, `:113-115`); result validated with zod; failures `WORKER_RESULT_INVALID`, `TIMED_OUT` `WALL_TIME_LIMIT`, `WORKER_RESULT_MISSING` (any exit code), `RUNNER_SPAWN_FAILED`; stderr tail ≤ 8 KiB.

Ingress (`AN/analysis-ingress.controller.ts`): `POST /internal/ai-native/analysis/{analysisId}/attempts/{attemptId}` (`:40`, `:47`), the research progress mechanism copied: header `x-portal-principal` signed with `INTERNAL_PRINCIPAL_SECRET`, principal and username `ai-native-analysis-worker`, role ADMIN, authn method `ai_native_analysis_writer` (`:9-11`, `:30-31`); flag-gated 404; no secret → 503 `ANALYSIS_INGRESS_UNAVAILABLE` (`:67`); foreign principal → 403 `ANALYSIS_INGRESS_FORBIDDEN` (`:69`, `:78`); invalid body or id mismatch → 400 `ANALYSIS_RESULT_INVALID` (`:61`); body ≤ 1 000 000 bytes (`:37`); fencing token checked, stale → 409; a second terminal result → 409 `ANALYSIS_RESULT_CONFLICT` (`AN/analysis.ingest.ts:104`, `:129`).

Governor (DX-96 as built, `AN/governor.service.ts`): at most `AI_NATIVE_ANALYSIS_MAX_ACTIVE` (default 1) ACTIVE reservations per cell, each sized by the attempt budget ≤ 512 MiB, 30 s CPU, 60 s wall; lease wall + 30 s (`:102`); release idempotent; the sweep fails expired attempts `WORKER_LEASE_EXPIRED`, a late result answers 409; queue position 1-based; a dispatched attempt stays QUEUED with `reservation_ref` until RUNNING is observed (DX-S3-B1-5).

Allowance (DX-97 as built): per session 5 analyses and 300 000 ms CPU (`AI_NATIVE_ANALYSIS_ALLOWANCE_ANALYSES`, `AI_NATIVE_ANALYSIS_ALLOWANCE_CPU_MS`), counting attempts and CPU from usage or the estimate, over every session-bound analysis including in-session episode scans and reruns. Beyond it the agent path opens an `approval` interaction on the live attempt, the tool fails `ANALYSIS_ALLOWANCE_EXHAUSTED` and the task waits `WAITING_INPUT` (`AWAITING_ANALYSIS_APPROVAL`); the user path attaches the approval to the latest task when it is IDLE, COMPLETED or WAITING_INPUT, else 409 with `interaction_id` null and `next_action_id` `conversation.send`. `approve` creates the stored spec once (origin `APPROVAL`, `allowance_grant_ref`, idempotency key `approval-<int>`, exempt from the count) and the task goes WAITING_INPUT → COMPLETED without a model continuation; `deny` writes an audit row `NOT_APPLIED` `ANALYSIS_APPROVAL_DENIED`.

Artifacts: INLINE rows as canonical JSON with a digest, ≤ 256 KiB; STAGED files hash- and size-checked and renamed to `<root>/<workspace>/<analysis>/<artifact>.jsonl`, rows served by cursor ≤ 2 000 rows / 256 KiB; otherwise, and on a 16 MiB overrun, `NOT_PERSISTED` with a reason; an empty `AI_NATIVE_ARTIFACT_ROOT` gives `NOT_PERSISTED` `ARTIFACT_ROOT_NOT_CONFIGURED` for staged files (DX-S3-B1-17).

**Implemented worker (`WK/`, S3-C1):**
- Entry `worker.py` (19 lines) puts exactly its own directory on `sys.path` and runs `ai_native_analysis.run_job.main`, because `python3 -I -m` cannot import from the cwd (DX-S3-C1-3). Standard library only; numpy optional, element-wise FORMULA ops only, bit-identical. No `__init__.py` in `portal_api/ai_native`, so the backend wheel and `portal_api` imports are untouched (DX-101).
- Definitions, formulas from `WK/README.md` and the module docstrings:

| Definition | What it computes |
|---|---|
| `candle_features.v1` | 13 features per bar: body c − o; range h − l; body_ratio \|c − o\| / (h − l); upper and lower wick ratios; all three null when h = l; return c / p − 1; gap o − p; gap_pct o / p − 1; true_range max(h, p) − min(l, p); rolling_volatility population std of returns over n, needing n + 1 contiguous bars; rolling_volume_mean; volume_ratio v / mean of the previous n; range_ratio range / mean of the previous n; p undefined at the scan start and across gaps; n default 20, 2…512 (`WK/ai_native_analysis/features.py:1-45`) |
| `episodes.v1` | candidate = feature defined; matched = predicate true; `NON_OVERLAPPING_FIRST_WINS` drops an index < last kept + span, span = horizon or 1; eligible = matched − overlap_dropped; censored = forward bar not scanned; labeled = labels allowed, forward bar within the cutoff and close ≠ 0; forward return close[i+h] / close[i] − 1; ≤ 2 048 events, then PARTIAL + cursor |
| `event_study.v1` | rel_close path from −pre to horizon, k > 0 label-gated with reasons `LABELS_NOT_ALLOWED` / `PAST_CUTOFF` / `NOT_IN_SCAN`; mfe and mae with `intrabar_order UNKNOWN_NOT_ASSUMED`; artifacts mean path SERIES, per-event TABLE, PLOT_SPEC, method note TEXT |
| `formula.v1` | `ast` allowlist, never `eval`; functions abs min max mean std sum log exp sqrt pct_change rolling_mean rolling_std shift; `fsum`; sample std; negative shift only with labels allowed; static codes `FORMULA_NAME_NOT_ALLOWED` / `CALL` / `ATTRIBUTE` / `TOKEN` / `SYNTAX` / `TOO_LARGE` / `TOO_DEEP`; runtime `FORMULA_EVALUATION_FAILED` with `DIVISION_BY_ZERO` / `DOMAIN_ERROR` / `NON_FINITE` / `SHAPE_MISMATCH` / `LOOKAHEAD_FORBIDDEN` |

- Values: IEEE doubles emitted as shortest round-trip strings, `-0` → `"0"`, non-finite → null (DX-S3-C1-2).
- Limits, per platform (`WK/README.md` "Limits", `WK/ai_native_analysis/limits.py`); each result carries the `enforcement` record and one `limits:` line in `stderr_tail`:

| Limit | Mechanism | macOS | Linux |
|---|---|---|---|
| wall 60 s | in-loop deadline + `SIGALRM` backstop at wall + 250 ms | ENFORCED | ENFORCED |
| CPU 30 s | in-loop `process_time` + `RLIMIT_CPU`, `SIGXCPU` → `CPU_TIME_LIMIT` | ENFORCED | ENFORCED |
| memory 512 MiB | `RLIMIT_AS`, fallback `RLIMIT_DATA` | NOT_ENFORCED | ENFORCED, Linux-only test |
| output 16 MiB | writer budget + `RLIMIT_FSIZE` | ENFORCED | ENFORCED |
| stdout / stderr 8 KiB | tail buffers | ENFORCED | ENFORCED |
| files, cores | `RLIMIT_NOFILE` 256, `RLIMIT_CORE` 0 | ENFORCED | ENFORCED |
| network, subprocess | raising stubs, proxy env cleared | BEST_EFFORT | BEST_EFFORT |
| numeric threads | OMP / OPENBLAS / MKL / NUMEXPR / VECLIB = 1 | set | set |
| container isolation | deployment | NOT_PROVEN | NOT_PROVEN |

- Termination: SIGTERM / SIGINT handlers only set a flag; budget stops are `BaseException` subclasses so no generic `except` swallows them; result CANCELLED with partial artifacts (C1-F1 fixed a Linux case where SIGTERM during validation became FAILED; 4 tests added).
- Status mapping (DX-S3-C1-4): PARTIAL = output cap only; TIMED_OUT WALL or CPU with failure, PARTIAL artifacts and cursor `t:<first unread bar>`; a continuing scope is SUCCEEDED + PARTIAL coverage; truncated ⇒ PARTIAL; FAILED carries a general `terminal_reason` and a specific `failure.code`. Exit codes 0 / 2 / 3 / 4.
- Parity: the worker mirrors the TypeScript engine operation by operation; a one-time scratch check compared worker and TS on 15 327 feature values and 480 scan cases bit for bit, and two unit tests keep the golden result: `WT/test_ai_native_analysis_episodes.py:112` `test_events_bit_identical_to_the_ts_engine_sample` and `BT/ai-native-analysis.spec.ts:432` (candidate 96, matched 8, eligible 6, labeled 6, overlap 2). The scratch check itself is not committed.

**Reused existing components/services (Reuse report):**

| Reused | From | Used for |
|---|---|---|
| `MarketCandlesService.candles` (read-only import) | execution module at `7818d563` | VENUE bars |
| `ResearchDatasetIndexClient.metadata` behind port `AI_NATIVE_DATASET_METADATA` (`BE/ai-native.module.ts:178`) | research dataset index client (read-only) | DATASET metadata on the user routes only, needs `request.portalUser`; agent path `NOT_AVAILABLE_IN_PROCESS` (BR-39) |
| Research scheduler transport pattern and `/internal/research/progress` signed-principal mechanism | `research/scheduler-outbox.service.ts`, research progress ingress | outbox, sibling port, worker ingress (copied, never edited) |
| Session guards, module-local error filter, origin and CSRF check, ETag helper | `BE/session.controller.ts`, `BE/profile/profile.controller.ts` | `AiNativeAnalysisController` |
| `command_receipts`, `audit_log`, `prevent_append_only_mutation()`, interactions table | migrations 145–147 | idempotency, approval audit, append-only guards, approval interaction |
| Tool registry, pin gate, `ToolRefusal`, receipt pattern | S2 `BE/gateway/tool-registry.ts`, `read-tools-*.ts` | four analysis tools |
| Exposure hook | S2 `BE/profile/exposure.service.ts` | `ANALYSIS_RECEIPT` ledgered as operation `aiNativeAnalysisGetV1`, group `analysis_results`, `EXPOSED` only for SUCCEEDED + COMPLETE untruncated; market reads ride the `READ_RECEIPT` path |
| `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE` | DX-75 | FIXTURE binding `fixture-600 · seed 20261008` |
| DB spec harness | `BT/ai-native-profile.db.spec.ts` | `BT/ai-native-analysis.db.spec.ts` |
| FE refusal mapper kinds | `FE/api/aiNativeRefusal.ts` | 14 new codes, no new kind |

New, with reason: the worker package (no existing stdlib analysis runtime in the editable area), `episodes.engine.ts` (synchronous scans in process), `formula.ts` (static check before dispatch), `governor.service.ts`, `local-runner.ts`.

**Tests: command, PASS/FAIL/NOT_RUN/NOT_APPLICABLE, evidence refs:**

Case counts from the files: `BT/ai-native-analysis.spec.ts` 37, `BT/ai-native-analysis.db.spec.ts` 3, worker 83 `def test_` across nine modules.

| Check | Command | Result | Evidence |
|---|---|---|---|
| control-api build | `cd apps/control-api && npm run build` | PASS · exit 0 | lead, Mac |
| control-api ai-native lane, Mac | `npx vitest run test/ai-native-*.spec.ts` | PASS · 9 files passed + 4 skipped, 269 passed / 19 skipped | the 4 skipped files are the DB specs without `TEST_DATABASE_URL`: `session.db` 6, `rag.db` 4, `profile.db` 6, `analysis.db` 3 |
| control-api ai-native lane, server with DB | `TEST_DATABASE_URL=… npx vitest run test/ai-native-*.spec.ts` on a disposable database of the server test cell | PASS · 13 files, 288 passed, 0 skipped; migrations 145–148 applied in order | the 3 new analysis DB tests ran; one profile DB assertion was over-specified on the exact trigger set and was loosened to containment (DX-100, `S3W1:apps/control-api/test/ai-native-profile.db.spec.ts:124`) |
| LocalSubprocessRunner happy path | inside `BT/ai-native-analysis.spec.ts` | PASS · runs the real worker | spec header `:15` |
| contracts | `npm run generate && npx vitest run`; `python3 -I tooling/snapshot.py --check` | PASS · 1 147 tests; snapshot matches 516 tracked files | lead |
| frontend ai-native + r2Ledger | `npx vitest run src/features/ai-native src/execution/r2Ledger.test.ts` | PASS · 175 tests | lead |
| worker unittest, Mac 3.13 | `python3 -I -m unittest discover -s WT -t WT` | PASS · 82 passed + 1 skipped (Linux-only RLIMIT_AS) | lead |
| worker unittest, Mac 3.13 no numpy | `AI_NATIVE_ANALYSIS_NO_NUMPY=1 …` | PASS · 81 + 2 skipped | lead |
| worker unittest, Mac 3.12 | same | PASS · 81 + 2 skipped | lead |
| worker unittest, Mac 3.9.6 | same | PASS · 81 + 2 skipped; README declares ≥ 3.10 | lead |
| worker unittest, server 3.10.12 | same, three runs, plus one no-numpy run | PASS · 82 + 1 skipped each run; no-numpy PASS | lead |
| worker bytecode | `python3 -m compileall` | PASS · clean | lead |
| worker pytest in backend CI | `PYTHONPATH=… python -m pytest -c apps/portal/backend/pyproject.toml apps/portal/backend/tests/ai_native` | NOT_RUN · pytest is not installed on the Mac or the server (BR-48) | none |
| scope guard | `scope_check.py` over the change set | PASS · 90 rows | lead |
| runner wall-clock kill path | SIGTERM then SIGKILL at wall + 10 s | NOT_RUN | BR-38 |
| deployment transport and container | NATS or compose adapter | NOT_RUN · no adapter (BR-36) | |
| Linux RLIMIT_AS on the Mac | | NOT_APPLICABLE on darwin; Linux test ran on the server | BR-46 |
| browser | screen 02 | NOT_IN_WAVE1 · PV7 in wave 2 | |

**Real vs fixture: provider / QuantBT / data / browser:**
- Provider: FIXTURE bridge, unchanged.
- QuantBT: not touched; no registered alpha is ever required.
- Data: FIXTURE bars `fixture-600 · seed 20261008` and stubbed VENUE candles in the specs; no live venue call, no dataset bars (BR-39).
- Browser: none.

**Resource measurements and limits:**
Measurements on a real job NOT_RUN. Limits in code: profile `analysis_v1` 1 active, 512 MiB, 30 s CPU, 60 s wall; bars page 512 / 2 048; scan 8 192 bars; events 2 048; inline rows 2 000 / 256 KiB; output 16 MiB; tails 8 KiB; ingress body 1 000 000 bytes; outbox lease 120 s; reservation lease wall + 30 s; runner kill wall + 10 s; tool content 8 192 characters; `analysis.execute` wait ≤ 75 s; allowance 5 analyses / 300 000 ms CPU.

**RAG field/retrieval coverage; unsupported fields and Bobby gap refs:**
Two read groups added (`market_context`, `analysis_results`); the field manifest and `RAG_COVERAGE_REPORT.md` are not regenerated in this wave. Gaps BR-36…BR-48.

**Instruction/skill/context-layout versions; invalidation/compaction tests:**
Unchanged (`core-policy@0.1.0`, `ai_native.prompt_layout.v0`); `context/manifest.ts` maps the new ref kind `MARKET` to the `data` component (+2).

**API usage/cache telemetry: simulated vs real, cold/warm, total cost per valid task:**
NOT_APPLICABLE · no model call depends on the new tools outside fixtures.

**Quality/grounding before vs after optimization; pricing/mapping refs:**
NOT_RUN.

**Security/ACL/egress checks:**
- Workspace membership checked in the store and repository before reads and writes; 403 and 404 neutral (`ANALYSIS_NOT_READABLE`, `AN/analysis.store.ts:221`).
- MARKET pin checked in the executors; the registry is WORKSPACE-scoped and the model cannot pin (DX-S3-B1-8).
- Ingress accepts only the signed worker principal; no secret → 503; 1 MB cap; fencing token.
- Worker: no network, no subprocess (best effort in process), no secrets in its environment, `-I` isolated mode, cwd the worker dir; container isolation NOT_PROVEN (BR-38, BR-46).
- Runtime role on the six tables: SELECT and INSERT, column-limited UPDATE on two tables, never DELETE; DB spec PASS on the server.
- Approval is server-authored; only `approve` grants exactly one analysis (`GRANT_ONE_ANALYSIS`); nothing else grants compute.

**Compatibility changes received from Bobby:**
None.

**Open issues: owner, action blocked, safe behavior, independent work:**

| Id | Issue | Owner | Blocked | Safe behaviour | Independent work |
|---|---|---|---|---|---|
| OI-S3-01 | no deployment transport, staging of large jobs | T + Q, BR-36 | analysis outside dev cells | `UnavailableAnalysisTransport` → 503 | F6-01 |
| OI-S3-02 | worker → control-api route through gateway / BFF | Q, BR-37 | deployed ingress | flag-gated loopback only | none |
| OI-S3-03 | real enforcement needs a container; RLIMIT_AS ignored on darwin | Q, BR-38, BR-46 | ANX-03 exit gate "resource cap enforced" on deploy | in-process limits, `enforcement` record says NOT_PROVEN | F6-10 |
| OI-S3-04 | DATASET bars not readable in control-api | Q, BR-39 | DATASET analyses | 422 `MARKET_BINDING_NOT_RESOLVABLE` | F6-07 |
| OI-S3-05 | no SSE for analysis transitions | T, BR-40 | live card updates | poll with ETag | F6-04 |
| OI-S3-06 | no cancel route; task STOP does not cancel analyses | T, BR-43 | cancel | analysis runs to its wall limit | F6-05 |
| OI-S3-07 | worker wheel packaging and pytest lane | T + Q, BR-47, BR-48 | worker image, backend CI | unittest lane on both machines | F6-09, F6-11 |
| OI-S3-08 | `ANALYSIS_KIND_UNSUPPORTED` declared but never thrown; an unknown kind fails zod as 400 `AI_NATIVE_ANALYSIS_INVALID` [SUY RA] | T | error vocabulary | 400 with the generic invalid message | F6-12 |

**Technical debt: none within exited scope, or explicit exception pending:**
Exception pending: OI-S3-01…08 and F6-01…F6-12.

**Dev build URL/ref and isolated environment:**
No dev build URL. Mac sandbox2 at `f17ab8e4` + the S3 wave 1 change set; server workspace after the commits.

**Rollback procedure and tested result:**
`FEATURE_AI_NATIVE_ANALYSIS=false` (default) keeps the nine routes and the ingress at 404 `AI_NATIVE_ANALYSIS_NOT_ENABLED` and the four tools out of reach; `FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER=false` (default) binds the unavailable transport; `FEATURE_AI_NATIVE=false` keeps every AI Native route at 404. Migration 148 is additive with no FK into `research.*`; the down migration keeps the tables. Tested: `BT/ai-native-analysis.spec.ts` describe `S3-B1 · the nine routes and the ingress are gated by both flags` (`:899`, `:917`), the ingress 404 with the flag off (`:794`) and the tool failure `AI_NATIVE_ANALYSIS_NOT_ENABLED` (`:840`) PASS; DB rollback NOT_RUN.

**Decisions index:**
DX-91…DX-99 (S3_COMMON as built), DX-100…DX-103 (lead), DX-S3-B1-1…18, DX-S3-C1-1…11 in `IMPL:ANX-00_DECISIONS.md`. Gaps BR-36…BR-48 in `IMPL:INTEGRATION_GAPS.md`. Follow-ups `IMPL:F6_TODO.md`.

**Next phase / handoff artifacts (wave 2):**
- S3-A1: screen 02 Write Indicator Path B on routes `ai-native/write` and `/write/:sessionId`: cold entry, data context resolver → `POST market-context/resolve` → MARKET pin, market-only bars, `Ask this range`, `Analyze this`, `Find counterexamples`, approval card, analysis card with Expand, `Rerun · same binding`, `Next page`, chat with results; Path A controls disabled `NOT_AVAILABLE_IN_WAVE` (DX-99).
- PV7: browser round on screen 02 over a stub API, views `study`, `ask-region`, `agent`, `recover`.
- S3-PD2: wave 2 report, acceptance rows, traceability §9 update.
- Handoff: `IMPL:API_AND_TOOL.md` §16, `IMPL:INTEGRATION_GAPS.md` BR-36…BR-48, `IMPL:F6_TODO.md`, `CT/samples/*`, `WK/README.md`.

---

# Phase report ANX-03 · V11 §18.1 template · S3 wave 2 · read model and screen 02 Path B

status: PROPOSED · BASELINE_RECEIVED 7818d563 · 2026-10-23 · written by the lead from the S3-B1-F1, S3-A1, A1-F1 and F-04 package reports, the PV7 browser rounds 1–3 and the lead's lane facts. Nothing ran against a real venue, a real dataset or a deployed cell (BR-04).

**Phase / title:**
ANX-03 · wave 2 · analysis read model completed (attempt enforcement, rendered code, typed PLOT_SPEC) and screen 02 Write Indicator Path B: data resolver, market pane with the fixture gap, range pin, `Analyze this`, analysis card polled with ETag (QUEUED → RUNNING → terminal), Expand (code, tables, line plot), rerun, next rows page, counterexamples, approval card, typed refusals, Details limits rows · spec `hifi/docs/screens/02_write_indicator.md` §3 Path B, §5, §8.3–§8.5, §9, §11.

**Base approved SHA / current branch / HEAD SHA:**
- Base approved SHA: 7818d5631e0da37563bca5715fd46d40b66ef1de (BR-00 ANSWERED).
- Branch `feat/ai-native/anx-00-01-thanhvuong`, pushed head `4010ed90` before this wave.
- `patches/s3w2-over-4010ed90.patch` (sha256-16 `aba61486453d1530`, 33 `diff` headers, 9 new and 24 modified files, +6 517 −32 by `git apply --numstat -p1`) lands as 5 commits from `commit_plan_s3w2.py`. HEAD after this wave: `c2f91cf5` (commits `17dc85a7`, `9f37da4e`, `7bfa2463`, `04b97fc5`, `c2f91cf5` over `4010ed90`; scope guard over the range 41 rows PASS; SHAs recorded by a follow-up docs commit).

**Scope:**

| Class | Files |
|---|---|
| Contracts, additive | `openapi/ai-native-session.openapi.json`, `generated/ai-native-session.d.ts`, `contracts-snapshot.json` (approved additive_wiring), `ai-native/analysis/result.schema.json` (`$defs.PlotSpecRow` only; `job.schema.json` byte-identical) |
| BE `BE/` | `session.contract.ts`, `analysis/analysis.contract.ts`, `analysis/analysis.ingest.ts`, `analysis/analysis.service.ts`, `analysis/local-runner.ts` |
| BE spec | `test/ai-native-analysis.spec.ts` |
| FE new | `screens/WriteIndicator.tsx`, `screens/AnalysisCard.tsx`, `screens/MarketPane.tsx`, `screens/MarketResolver.tsx`, `state/writeIndicator.ts`, `state/useAnalysis.ts`, `api/analysisClient.ts`, `__tests__/writeIndicator.test.tsx`, `__tests__/writeContract.test.ts` |
| FE changed | `AiNativeModule.tsx`, `routes.ts`, `aiNative.css`, `api/types.ts`, `api/queryKeys.ts`, `api/aiNativeRefusal.ts`, `state/ConversationStore.tsx`, `state/WorkspaceStore.tsx`, `state/conversation.ts`, `shell/AiNativeShell.tsx`, `shell/ActionButton.tsx`, `screens/StartResearch.tsx`, `__tests__/fixtures.ts`, `__tests__/readResults.test.tsx` |

- Scope guard (lead) over the 33 rows PASS; no migration; R2 ledger unchanged; protected files changed = 0; the worker tree is unchanged (`WK/` emits the PLOT_SPEC row the contract now types).

**Lanes (final patch):**

| Lane | Machine | Result |
|---|---|---|
| control-api ai-native specs with the test DB | server | 13 files, 292 passed, 0 skipped |
| control-api ai-native specs, no DB | Mac | 273 passed, 19 skipped (DB) |
| control-api build | both | passes |
| contracts `snapshot.py --check` / vitest | both / Mac | 516 tracked files match / 77 files 1 147 passed |
| frontend ai-native + `r2Ledger.test.ts` | both | 15 files, 240 passed (server: 2 consecutive runs after DX-108) |
| frontend `tsc` | Mac | 22 errors, repo baseline; 0 in ai-native |
| static scan `features/ai-native` | Mac | 0 raw hex, 0 tabindex/scrollIntoView, 0 FE number formatting, 0 chart product names |
| worker unittest | server | (corrected 2026-10-23, DX-133) the command used discovered **0 tests** and printed OK, so this row was unsupported; run correctly at `5342fed6` it gave 83 tests, **1 failure** (`test_repo_contract_is_used_and_bundled_copy_matches`: the bundled `result.schema.json` lacked B1-F1's `PlotSpecRow`), 1 skipped; fixed in S4 wave 1 |
| vite build | server | `AiNativeModule` chunk built; copied to the Mac for PV7 |

**Browser evidence (PV7, stub API on 127.0.0.1:4418, headless Chrome):**
- Round 1 (dist6): 171 steps; 5 BUGs (focus return after Open code, no live region on the Conversation tab, plot title clipped and corner point, mono ligatures, four layout defects) and 1 hi-fi discrepancy (card rows) → F-04. Every served or received body parsed with the control-api zod (972 ok, 0 fail); polling never showed RUNNING before the stub; backoff 1 s / 2 s / 4 s; 0 console errors.
- Round 2 (dist7): every item PASS except a range bar clip at 1280 with a pinned range; 168 bodies ok; screen 05 regression PASS; screen 01 Actions popover NOT_RUN (disabled by design until ANX-04).
- Round 3 (dist8): range bar PASS at 1280/1440/1680 with a pinned and a draft range (`Clear range`, `Ask this range`, `UTC` fully visible; the chip ellipses only when needed, full text in its title); shared `.an-range` regression on screens 05 and 01 PASS (screen 01 at 1280 now ellipses its unbound note instead of hiding `UTC`; title on that note is F6-22); 0 console errors.
- Shots: `tmp/shots/s3/` (191), `round2/`, `round3/` on the Mac, not committed.

**Decisions:** DX-104…DX-110 (`IMPL:ANX-00_DECISIONS.md`). **Gaps:** BR-49 (session-less import affordance). **Accepted divergences from the hi-fi:** line plot of `mean_rel_close` over `k` instead of bars (DX-106), canonical JSON code on one wrapped line, enforcement rows in Details, fixture identity text (DX-109), cold-entry Import source disabled (DX-110).

**Reuse report:** ActionRow unchanged; plot table reuses `an-artifact-table` / `an-table`; chips reuse the `an-chip` tones; drawer rows reuse `an-kv`; `EnforcementList` is one component for Expand and Details; Composer Actions popover change shared by every AI Native screen; no new dependency.

**NOT_RUN:** REAL venue / dataset path (BR-04); keyboard range selection (candles are mouse-only, spec ABSENT); live Nest boot with the analysis flag and the local runner (F6-15); pytest lane (BR-48).

**Next:** S4 = ANX-04 drafts, preview, Register DRAFT (plan v2).
