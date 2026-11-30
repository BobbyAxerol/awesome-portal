# S11-B3 as-built · worker / runtime (analysis + preview), wave 1

Tree: private APFS clone of 5939a3a5 at `scratchpad/sb_s11_b3`. No git writes, no installs, no listeners, no network, nothing outside the tree edited.
Scope guard: `upgrade/ai_native_loop/implementation/scope/scope_check.py` over `scratchpad/s11b3tools/changed.z` → rows=45 failed=0 result=PASS (all `editable`).
Whitespace: every A/M file ends with exactly one newline and has no trailing whitespace (`git diff --check` clean).
OpenAPI: hand patch by `scratchpad/s11b3tools/patch_openapi.py`, then `../s7b1/tools/post_patch.py`. d.ts and contracts snapshot NOT regenerated (lead).

## Files (45: 23 A · 22 M · 0 D)

- migration (A): `apps/control-api/migrations/1723680000160_ai-native-worker-runtime-v1.sql`.
- control-api src (A): `analysis/file-transport.ts`, `experiments/dispatch/run-status.projection.ts`.
- control-api src (M): `analysis/{analysis.events,analysis.ingest,analysis.ports,analysis.repository,analysis.service,analysis.store,governor.service,local-runner,outbox.service}.ts`,
  `experiments/dispatch/{command-read.service,pacing.service}.ts`, `experiments/experiments.contract.ts` (marked hunks),
  shared (marked `S11-B3`, append-only): `session.contract.ts` (artifact `rows_dropped`, compute `queued_previews`, subject kind `PREVIEW`), `ai-native.module.ts` (import, transport factory branch, 3 providers appended), `ids.ts` (prefix `rso`).
- control-api tests (A): `test/ai-native-s11-b3.spec.ts` (16), `test/ai-native-s11-b3.db.spec.ts` (4, skipped without `TEST_DATABASE_URL`).
- control-api tests (M): `test/ai-native-flag-off.spec.ts` (pure append, 2 rows), `test/ai-native-upgrade.db.spec.ts` (marked hunks: S11_B3 tables / functions, `NEW_COLUMNS` artifact_manifests.rows_dropped, `NEW_ON_EXISTING` shape check, 3 named constraints).
- worker `WK/` (A): `ai_native_runtime/{__init__,sandbox,exec,transport,cleanup,package_check}.py`, `ai_native_runtime/config/sandbox.json`, launchers `sandbox_exec.py`, `transport_worker.py`, `cleanup_staging.py`, `package_check.py`, `pyproject.toml`; (M) `README.md` (section "Worker runtime (S11-B3)" + limits table + cleanup runbook, appended).
- worker tests (A): `apps/portal/backend/tests/ai_native/runtime_worker/` (support + sandbox 13 · transport 8 · cleanup 5 · package 3 = 29).
- contracts (M): `openapi/ai-native-session.openapi.json`; `ai-native/live/samples/analysis-cancel.{cancelled,cancel-requested}.json` (contents swapped).
- frontend (M): `screens/AnalysisCard.tsx` (exported `artifactTruncationNote` + one `mono an-note` line); (A) `__tests__/s11Truncation.test.tsx` (2).

JSON hunks (DX-303, contiguous per schema): `AiNativeArtifactManifest.properties.rows_dropped` (+ description); `AiNativeComputeAxis.properties.queued_previews`; `AiNativeInvalidationSubject.kind.enum` + `"PREVIEW"` (+ description sentence); new component `AiNativeRunStatusProjection`; `AiNativeCommandRead…observation.properties.projection` (nullable ref). Result: 74 paths, 501 schemas, sha256 prefix 15a25b705509953a.

## Items

Failing-first evidence: `scratchpad/s11b3_ff/` = APFS clone of this tree with every non-test changed file restored by `git show 5939a3a5:<path>` (new src files left in place) and `ai_native_runtime/` parked in `scratchpad/s11b3_ff_parked/`.
- control-api `scratchpad/s11b3_failing_first_api.txt`: 16 failed / 17 passed (s11-b3 + flag-off). s11-b3: 15/16 fail; the pass is the heartbeat case of the new `file-transport.ts` (new file present in the ff tree). flag-off: the new transport row fails, the preview-flag-off row passes (unchanged behaviour by design).
- frontend `scratchpad/s11b3_failing_first_fe.txt`: 2/2 fail. Python `scratchpad/s11b3_failing_first_py.txt`: 4 modules error (package absent).

| id | what was built | failing-first test | result |
|---|---|---|---|
| F14-01 | Migration 160 `artifact_manifests.rows_dropped bigint` + `artifact_manifests_rows_dropped_shape_check` (NULL, or ≥ 0, not NOT_PERSISTED, 0 unless truncated). Ingest keeps the worker's count, NOT_PERSISTED → null; the in-process scan counts its cut rows. `manifestOf` publishes `rows_dropped` only when known and persisted (absent otherwise, never 0 for unknown). Zod optional + superRefine; OpenAPI optional. FE: artifact table note "truncated · N rows past the output cap not kept", or "… · count not published" when absent, mono | s11-b3 F14-01 (2), db F14-01, FE s11Truncation (2) | FAIL→PASS (DB NOT_RUN) |
| F14-04 | Durable cancel request: `ai_native.analysis_cancel_requests` (PK attempt_id, FK analysis / workspace, target guard 23514, append-only). `cancelAttempt` on a RUNNING attempt with a `durableCancel` transport stores one row (ON CONFLICT DO NOTHING → `replayed`), audits APPLIED / REPLAYED, wakes the outbox, answers `CANCEL_REQUESTED`. Every outbox pass calls `honourCancelRequests()`: a runner cancels requests for attempts it holds (`liveAttempts`). Governor slot released once at the settled exit. 409 only for a transport that can never see the row (`Unavailable`) | s11-b3 F14-04 (2: two runner instances in process, guard), db F14-04 | FAIL→PASS; multi-replica real NOT_RUN |
| F14-05 (+ BR-80 / BR-89 AI side) | `ai_native.run_status_observations` (seq 1..64 per command, source `COMMAND_READ`, target guard, append-only). `AiNativeRunStatusProjector.observe` stores the live native status on the existing command read only when it changed, announces it with the existing `commandChanged` SSE, caps at 64; `observation.projection` = `{authority:"PROJECTION", run_id, native_status, terminal, seq, source, observed_at_utc_ms}` (null when none; storage errors → null, the read still answers). Pacing: a stored terminal projection with the same run_id counts inactive without a live read (BR-80 cost bound for terminal runs). Never run authority; readout EXECUTION unchanged (BR-89 stays NOT_EVALUATED) | s11-b3 F14-05 (3), db F14-05 | FAIL→PASS (DB NOT_RUN) |
| F14-06 | Task STOP pages the session's analyses through read units until the last page (bound `TASK_STOP_SCAN_PAGES_MAX` = 200, warning when hit) | s11-b3 F14-06 (live analyses on page 5+) | FAIL→PASS |
| F14-10 | The two live cancel samples swapped back: `analysis-cancel.cancelled` is CANCELLED, `…cancel-requested` is CANCEL_REQUESTED | s11-b3 F14-10; contracts `npm test` | FAIL→PASS |
| F7-09 | Decision DX-S11-B3-3: previews keep counting in the shared-slot queued count; `compute.queued_previews` names how many of them are previews, only with the preview flag on (flag off → S10 bytes) | s11-b3 F7-09 | FAIL→PASS |
| BR-53 / F7-04 | Preview attempt transitions announce `AUTHORING_CHANGED` with subject `{kind:"PREVIEW", id, parent_id: draft_id, revision, state}` on the preview's session, same DX-293 fan-out (owner only, nothing without a session or with the flag off). Preview limits config = `sandbox.json` profile `preview_v1` | s11-b3 BR-53 | FAIL→PASS; container enforcement Q-ACCESS |
| BR-36 / F6-01 | `FileStagingAnalysisTransport` (`FILE_STAGING`): `<root>/transport/{jobs,claims,running,results,acked,cancel,workers,tmp}`, atomic tmp+rename, id-only envelope, bounds (64 pending, 32 MiB job, 16 KiB marker, 30 s heartbeat, 256 scan) equal to the Python `LIMITS`; available only with a fresh worker heartbeat (else 503 as before); `poll()` ingests RUNNING once, results via the local runner's `settleWorkerExit`, refused RUNNING → cancel file. Worker side `transport_worker.py`: claim by rename (two workers never share), sandboxed launch, SIGTERM on cancel, SIGKILL after wall + grace | s11-b3 BR-36 (5 incl. one real end-to-end job), runtime transport (8) | FAIL→PASS; compose = PROPOSAL |
| BR-47 / F6-09 | `WK/pyproject.toml` manifest (source-tree image, DX-S11-B3-5) + `package_check.py` (sha256 listing; fails on undeclared module / package, missing `__init__`, empty data glob). Backend root packaging untouched | runtime package (3) | FAIL→PASS; image = PROPOSAL |
| BR-38 / BR-46 / F6-10 | `sandbox.json` profiles + `sandbox_exec.py`: uid drop (refuses to stay root), `RLIMIT_NPROC` 1, core 0, umask 077, audit guard (sockets, DNS, spawn, ctypes, writes outside job dir); result `enforcement` gains 5 keys. Negative tests: fork bomb stops at first fork, NPROC alone refuses a fork, egress refused before traffic, spawn / ctypes refused, outside writes refused, memory cap (skip on darwin: RLIMIT_AS not enforced) | runtime sandbox (13) | FAIL→PASS; isolation NOT_PROVEN |
| BR-54 / F7-05, BR-37 | Proposal blocks P4, P5 below; nothing applied | n/a | PROPOSAL |
| BR-107 | `cleanup_staging.py`: dry run default, `--apply` explicit, min age 72 h, `--max-entries` / `--max-bytes` caps (`RUN_CAP_REACHED`), skips live claims and any dir holding a symlink, never lists `<root>/<workspace>/…` artifacts, refuses `/`, zero limits, absent root. Runbook in `WK/README.md`. Not run on any cell | runtime cleanup (5) | FAIL→PASS |

## Verification (this tree, Mac, 2026-10-25)

- control-api: `npm run build` 0; `npx tsc --noEmit -p tsconfig.build.json` 0; `npx vitest run test/ai-native` → files 39 passed / 19 skipped (58), tests 864 passed / 105 skipped / 1 todo (970).
- frontend: `npx tsc -b` → 0 errors in `features/ai-native` (exit 1 from 22 pre-existing `src/research/*` errors, the same 22 with 5939a3a5 sources in `s11b3_ff`); vitest lane ×2 → 33 files, 550 / 550 both runs (r2Ledger unchanged: no new routes).
- Python stdlib `python3 -I -m unittest discover`: analysis_worker 94 OK (1 skip), preview_worker 56 OK (3 skip), runtime_worker 29 OK (1 skip); with `AI_NATIVE_ANALYSIS_NO_NUMPY=1`: OK (2 / 3 / 1 skip).
- contracts `npm test`: 77 files, 1147 / 1147.

## Migrations · flags · routes · error codes

- Migration 160 only: column + named CHECK on `ai_native.artifact_manifests`; tables `ai_native.analysis_cancel_requests`, `ai_native.run_status_observations` (+ `run_status_observations_status_shape_check`, `run_status_observations_seq_unique`, index); function `ai_native.worker_runtime_target_guard()`; target + append-only triggers; grants SELECT / INSERT to `portal_research_runtime` (no UPDATE / DELETE). Down keeps data (retains).
- Flags: none new (DX-302). Routes added: none (no ledger rows). Error codes: none. SSE event types: none (existing `snapshot.invalidated` / `AUTHORING_CHANGED`, new subject kind value only).

## Decisions (DX-S11-B3-n)

1. File transport is bound when the analysis or preview flag is on, `AI_NATIVE_ARTIFACT_ROOT` is set and the local runner is off; no `config.ts` change; no fresh heartbeat → `available()` false → the S10 503.
2. A durable cancel row is a request, not an outcome; the outcome stays the attempt's settled state. An orphaned process (its runner gone) ends at its lease (FAILED `WORKER_LEASE_EXPIRED`, S3 path).
3. Previews stay in the shared queued count; `queued_previews` names them (F7-09).
4. The run status projection is written only by the command read, only on change, capped at 64 per command; it is never authority (readout EXECUTION, dispatch and pacing of non-terminal runs still read live).
5. Worker image = source tree of `WK/` per `pyproject.toml`; no wheel needed.
6. Sandbox = in-process audit guard + rlimits; numpy disabled under the sandbox (ctypes refused) → pure path.
7. `PREVIEW` subject kind rides `AUTHORING_CHANGED`. FE A1 must add `PREVIEW` to `KNOWN_SUBJECTS` when the lead regenerates the d.ts (an exhaustive `Record` will fail `tsc` until then).

## Proposal blocks (nothing applied; safe behaviour now in each)

- P1 BR-36 compose (`compose.yaml` / `deploy/compose.production.yaml`): add service `ai-native-worker` (image P2, user 65534, `network_mode: none`, `read_only: true`, `pids_limit: 64`, `mem_limit: 1g`, volume `${AI_NATIVE_ARTIFACT_ROOT}` rw shared with control-api, command `python3 -I -B transport_worker.py --root /artifacts`); control-api gets the same volume + `AI_NATIVE_ARTIFACT_ROOT=/artifacts`. Now: no worker heartbeat → transport unavailable → 503 typed.
- P2 BR-47 image (`deploy/images/ai-native-worker.Dockerfile`, new): `python:3.12-slim`, `COPY apps/portal/backend/src/portal_api/ai_native /worker`, `RUN python3 -I -B /worker/package_check.py`, `USER 65534`, no pip install. Now: none built.
- P3 BR-38 / BR-46 container profile: seccomp default, `cap_drop: [ALL]`, `no-new-privileges`, cgroup memory / pids, run `runtime_worker` negative tests inside the image as the acceptance. Now: NOT_PROVEN, enforcement keys report host truth.
- P4 BR-54 (`deploy/images/control-api.Dockerfile`): `COPY packages/contracts/ai-native/templates …` next to the contracts copy. Now: TEMPLATE origin 503, override `AI_NATIVE_DRAFT_TEMPLATE_DIR`.
- P5 BR-37 worker → control-api ingress: no longer needed for the file transport (results are ingested in-process from the shared root); keep only if a remote worker without the shared volume is wanted (flag-gated, signed principal, ≤ 1 000 000 bytes, loopback).
- P6 BR-80 / BR-89 producer: a scope-only native run status read or status-change event from QuantBT so the projection can be fed without a user read and EXECUTION can read OK. Now: projection only from reads; EXECUTION NOT_EVALUATED typed.

## Leftovers

- Lead (T): regenerate `generated/ai-native-session.d.ts` + `contracts-snapshot.json` (openapi now 15a25b70…; the two sample hashes are swapped: cancel-requested f9c12b51…, cancelled 534575ac…); remap rows in `S11_REMAP.md`.
- T (Q1 / server): DB lane — `ai-native-s11-b3.db.spec.ts` (4) + upgrade spec on the server test DB: NOT_RUN here.
- T (A1): FE `PREVIEW` subject, `queued_previews` and `observation.projection` display.
- Q-ACCESS (Bobby): container runtime for P1–P3; multi-replica real cancel NOT_RUN; BR-107 apply on a shared cell needs owner + retention policy (Q-19).
- PROPOSAL (codex / Bobby): P1–P6.

## Discrepancies

1. The brief names `AI_NATIVE_ANALYSIS_TRANSPORT`; no such config key exists. The transport is named `FILE_STAGING` on the port and selected by DX-S11-B3-1 (adding a key would touch `config.ts`, additive_wiring).
2. The memory cap negative test is skipped on darwin (`RLIMIT_AS` not enforced, as in S3); it runs on Linux.
3. The in-process scan's `rows_dropped` is covered inside the F14-01 spec case, not by a separate test.
4. Scratch dirs outside the tree, not cleaned: `scratchpad/b3smoke`, `scratchpad/s11b3_ff`, `scratchpad/s11b3_ff_parked`.

## Lead audit (2026-10-25)
- Accepted. Migration 160 reviewed (named CHECKs, append-only guards, SELECT / INSERT grants, gapless seq guard; a concurrent observation loses on 23505 and `append` returns false). The run-status projection writes only on a user-driven command read (no timer, S5 Q-02) and is labelled `authority: PROJECTION`.
- Merged into `../sandbox3`; flag-off conflict with B2 resolved by concatenation; `AiNativeCommandReadService` constructor order fixed as (store, clock, admission, projector, config) and the B5 specs adjusted. Lead added the FE `PREVIEW` subject (`state/live.ts` + `__tests__/s11LivePreview.test.ts`, 2 tests) so tsc stays green after the d.ts regen; display of `queued_previews` / projection stays with A1.
- Proposal blocks P1…P6 go to `UPSTREAM_PROPOSALS.md` (C4 consolidates).
