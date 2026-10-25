# ai_native_analysis · AI Native analysis worker (ANX-03)

status: PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22)

Runs one declared analysis job (DX-91) and writes one result document (DX-98).

| Metadata | Value |
|---|---|
| Distribution name | `ai-native-analysis-py` (not installed; run from this directory) |
| Package | `ai_native_analysis`, version `0.1.1` (`PACKAGE_VERSION`; S11-K1: 0.1.1 = the label cutoff conformance fix `t_open + interval_ms <= cutoff`, definitions unchanged) |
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

## Worker runtime (S11-B3)

`ai_native_runtime/` adds what a deployed worker needs around the two job
packages. Standard library only; every launcher is safe under `python3 -I -B`.

| Piece | Launcher | What it does |
|---|---|---|
| Sandbox profiles | `sandbox_exec.py` | `ai_native_runtime/config/sandbox.json` profiles `analysis_v1` / `preview_v1` (non-root uid 65534, egress NONE, read-only mounts except the job dir, pids 1, 512 MiB, 30 s CPU, 60 s wall, 16 MiB outputs). Applied in-process: root drops to the profile uid (refuses to stay root, exit 5), `RLIMIT_NPROC` = 1, `RLIMIT_CORE` = 0, umask 077, and an audit guard (`sys.addaudithook`) that refuses sockets, name resolution, process creation, `ctypes` (so numpy is never loaded under the sandbox: the pure path is bit-identical by design) and any write / rename / mkdir / link outside the job dir. The result's `enforcement` gains `non_root`, `rlimit_nproc`, `egress_guard`, `spawn_guard`, `fs_write_guard`. |
| File staging transport | `transport_worker.py` | Worker side of the `FILE_STAGING` analysis transport (bound when `AI_NATIVE_ARTIFACT_ROOT` is set and the local runner is off; `apps/control-api/src/ai-native/analysis/file-transport.ts`): heartbeat in `<root>/transport/workers/`, claim `jobs/<attempt>.json` by rename into `claims/`, run `sandbox_exec.py` → `worker.py` / `preview.py` with an empty environment and its own process group, write `running/` and `results/` markers, stop on `cancel/<attempt>.json` (SIGTERM, SIGKILL 2 s later) and at wall + 10 s. |
| Staging cleanup | `cleanup_staging.py` | BR-107 mechanism, dry run by default (see the runbook below). |
| Packaging check | `package_check.py` | `pyproject.toml` (this directory) is the packaging manifest of a source-tree worker image; the check lists the shipped files with sha256 and fails on an undeclared module or package, a package without `__init__.py`, a data glob that matches nothing. |

| Limit | Mechanism here | macOS | Linux | Container |
|---|---|---|---|---|
| non-root | identity drop when started as root, else already non-root | ENFORCED (non-root) | ENFORCED | image user: NOT_PROVEN |
| pids | `RLIMIT_NPROC` = 1 + audit guard on fork / exec / spawn | ENFORCED | ENFORCED (not for root) | pids cgroup: NOT_PROVEN |
| egress | audit guard on socket creation and name resolution | BEST_EFFORT | BEST_EFFORT | network namespace: NOT_PROVEN |
| writes | audit guard: writes only under the job dir | BEST_EFFORT | BEST_EFFORT | read-only mounts: NOT_PROVEN |
| memory | worker `RLIMIT_AS` (S3) | NOT_ENFORCED | ENFORCED | cgroup memory: NOT_PROVEN |

Isolation stays NOT_PROVEN until a container runtime runs the negative tests
(`tests/ai_native/runtime_worker/test_ai_native_runtime_sandbox.py`) inside
the image (Q-ACCESS, BR-38 / BR-46).

```bash
# deployed worker (dev cell; compose wiring is a proposal in the S11-B3 as-built)
python3 -I -B apps/portal/backend/src/portal_api/ai_native/transport_worker.py --root "$AI_NATIVE_ARTIFACT_ROOT"
# tests of the runtime (stdlib)
T=apps/portal/backend/tests/ai_native/runtime_worker
python3 -I -m unittest discover -s $T -t $T
```

### Staging cleanup runbook (BR-107)

1. Dry run and read the report (nothing is deleted):
   `python3 -I -B cleanup_staging.py --root "$AI_NATIVE_ARTIFACT_ROOT"`.
   Candidates are files and directories older than `--min-age-hours` (72):
   a `staging/<analysis>/<attempt>/` directory only when its attempt is
   terminal and ingested (`transport/acked/<attempt>.json` exists), and
   `transport/{acked,tmp}/` files. Queued, claimed, unread and unmarked
   attempts are reported with their reason (`QUEUED`, `LIVE_CLAIM`,
   `RESULT_NOT_INGESTED`, `NOT_ACKED`) and never deleted, whatever their age;
   an acked marker stays while its staging attempt does (`STAGING_PRESENT`).
   Symlinks are never followed or deleted (S11-K3, C-L9).
2. Finalized artifacts `<root>/<workspace>/<analysis>/<artifact>.jsonl` are
   workspace data and are never listed; their retention needs an owner and a
   policy (Bobby, A: §8 Q-19).
3. Apply only on a dev cell, with the report in hand:
   `… --apply [--max-entries 500] [--max-bytes 1073741824]`; each run stops at
   the first cap and reports `RUN_CAP_REACHED` for the rest.
4. Not run on any shared cell (no policy, no owner yet).
