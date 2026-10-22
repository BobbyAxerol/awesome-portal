# ai_native_analysis · AI Native analysis worker (ANX-03)

status: PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22)

Runs one declared analysis job (DX-91) and writes one result document (DX-98).

| Metadata | Value |
|---|---|
| Distribution name | `ai-native-analysis-py` (not installed; run from this directory) |
| Package | `ai_native_analysis`, version `0.1.0` (`PACKAGE_VERSION`) |
| Python | ≥ 3.10; standard library only, no declared dependency |
| numpy | optional, never required; element-wise FORMULA ops only, bit-identical results |
| Definitions | `candle_features.v1`, `episodes.v1`, `event_study.v1`, `formula.v1` |
| Job / result schemas | `ai_native.analysis_job.v1` / `ai_native.analysis_result.v1` |
| Location | `apps/portal/backend/src/portal_api/ai_native/` (no `__init__.py` here: the backend wheel and `portal_api` imports are untouched) |
Standard library only, Python ≥ 3.10. No network, no secrets, no package
installs, no registered alpha, no model-written code: a job carries a
definition id plus parameters, nothing executable.

| Kind | Definition id | What it computes |
|---|---|---|
| `CANDLE_FEATURES` | `candle_features.v1` | 13 bar features per bar + summary + named event counts |
| `EPISODES` | `episodes.v1` | predicate scan → candidate / matched / eligible / labeled / censored / overlap_dropped, events, coverage, cursor |
| `EVENT_STUDY` | `event_study.v1` | close paths around `episodes.v1` events, label-gated forward side, mfe/mae, mean path |
| `FORMULA` | `formula.v1` | safe arithmetic over declared series/scalars (and bar columns) |

`candle_features.v1` and `episodes.v1` are the S3-B1 shared definitions
(`apps/control-api/src/ai-native/session.contract.ts` `AI_NATIVE_CANDLE_FEATURES`,
`analysis/episodes.engine.ts`). This worker mirrors that TypeScript operation
by operation in IEEE doubles and emits shortest round-trip decimal strings, so
the synchronous TS scan and the worker agree bit for bit (cross-checked on
15 327 feature values and 480 episode scans, see the S3-C1 report). Exact
formulas live in the module docstrings (`features.py`, `episodes.py`,
`event_study.py`, `formula.py`).

## Contract

Input `ai_native.analysis_job.v1`, output `ai_native.analysis_result.v1`, both
owned by S3-B1: `packages/contracts/ai-native/analysis/{job,result}.schema.json`
(zod mirror `apps/control-api/src/ai-native/analysis/analysis.contract.ts`).
Schema source order: `$AI_NATIVE_ANALYSIS_CONTRACT_DIR` → the repo copy →
`ai_native_analysis/contract/` (bundled copies, kept identical by a test).
Every result is validated against `result.schema.json` before it is written;
an invalid result is replaced by a typed `WORKER_INTERNAL_ERROR`.

## Invocation

```bash
# isolated mode: -I drops cwd and the script dir from sys.path, so use the launcher
python3 -I apps/portal/backend/src/portal_api/ai_native/worker.py --job JOB.json --out RESULT.json \
    --artifact-dir STAGING_DIR [--running-out RUNNING.json] [--no-rlimit]
# module form, only with this directory on sys.path (cwd = this directory, no -I)
python3 -E -s -m ai_native_analysis.run_job --job JOB.json --out RESULT.json
```

`python3 -I -m ai_native_analysis.run_job` cannot import the package (isolated
mode never adds the cwd); `worker.py` adds exactly its own directory.

Exit codes: `0` result written (any analysis status) · `2` CLI error · `3`
result not writable · `4` the job is unusable and has no valid
`analysis_id`/`attempt_id`/`fencing_token`, so no result can be addressed.
SIGTERM → `CANCELLED` with partial artifacts.

## Limits (profile `analysis_v1`, guide §19.2–19.3)

| Limit | Mechanism | macOS | Linux |
|---|---|---|---|
| wall 60 s (job `wall_ms`) | cooperative deadline in every loop + `SIGALRM` backstop at wall + 250 ms | enforced | enforced |
| CPU 30 s (job `cpu_ms`) | cooperative `process_time` check + `RLIMIT_CPU` (ceil + 1 s, `SIGXCPU` → `CPU_TIME_LIMIT`) | enforced | enforced |
| memory 512 MiB | `RLIMIT_AS` (fallback `RLIMIT_DATA`) | NOT_ENFORCED (darwin refuses/ignores) | enforced (test) |
| outputs 16 MiB | artifact writer budget + `RLIMIT_FSIZE` (output + 4 MiB) | enforced | enforced |
| stdout/stderr 8 KiB | in-process capture into tail buffers | enforced | enforced |
| network | `socket` entry points replaced by raising stubs, proxy env cleared | in-process only | in-process only |
| subprocess | `os`/`subprocess` spawn entry points replaced | in-process only | in-process only |
| numeric threads | `OMP/OPENBLAS/MKL/NUMEXPR/VECLIB` = 1 before numpy import | set | set |
| container (non-root, no egress, read-only mounts, pids) | deployment | NOT_PROVEN | NOT_PROVEN |

Each result carries the optional `enforcement` record (ENFORCED / BEST_EFFORT /
NOT_ENFORCED / NOT_APPLICABLE per limit) and the same facts as one `limits: …`
line in `stderr_tail`.

Termination: SIGTERM/SIGINT recorders are installed before the job is read.
They only set a flag; compute loops stop at their next check with partial
artifacts (CANCELLED), a termination before compute gives CANCELLED with no
artifacts, and one seen during bar parsing or artifact writing turns a
SUCCEEDED/PARTIAL outcome into CANCELLED. `--running-out` is written after
validation, right before compute.

## Tests

Tests live in `apps/portal/backend/tests/ai_native/analysis_worker/` (module
names `test_ai_native_analysis_<topic>.py`, helper
`ai_native_analysis_support.py`, samples in `samples/`).

```bash
# backend CI form (pytest, Python >= 3.12)
PYTHONPATH=apps/portal/backend/src:apps/portal python -m pytest -c apps/portal/backend/pyproject.toml apps/portal/backend/tests/ai_native
# stdlib form, with and without numpy
T=apps/portal/backend/tests/ai_native/analysis_worker
python3 -I -m unittest discover -s $T -t $T
AI_NATIVE_ANALYSIS_NO_NUMPY=1 python3 -I -m unittest discover -s $T -t $T
python3 -I $T/ai_native_analysis_make_samples.py   # regenerate samples/ (S3-C1 extra jobs)
```
