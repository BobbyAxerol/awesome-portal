# A4-D as-built — QA-07: two-worker fencing (real), Mode 4 / 5 and native imported readiness

> Lead note (A4 wave 1, DX-481): this packet's files were integrated by the lead and replayed on the server checkout through the hooks as commit `4625704e` on `feat/ai-native/anx-00-01-thanhvuong`; the packet-worktree shas named below are the agent's local history, not on the branch. The integrated lane results and the W1 register updates are in DX-481; QA-02 / QA-03 follow-ups in DX-482 and `VISUAL_BASELINES_A4.md`.

Branch `a4-D` on base `404d5f0c`, 8 commits (`6a9319c7` … the flag-off DB count fix after `9b5dd93c`), file list `SP/a4/D_FILES.txt` (25 paths). Nothing pushed, no container touched.

## What was found (D1, before any change)

- The `ai-native-worker` service is the Python file staging transport worker (`transport_worker.py` → `ai_native_runtime/transport.py`), `network_mode: none`, sharing only the artifact volume with control-api. Its id was `wk-<uuid12>` per process, so replicas already had distinct ids; no `container_name`, so the service was already scalable.
- The fence was **not** a takeover: a claim is an atomic rename (two workers never run one attempt), the attempt's DB `fencing_token` is fixed per attempt (a migration-148 guard forbids changing it inside an attempt), and a dead holder's attempt was only ended by the reservation lease sweep (`WORKER_LEASE_EXPIRED`, then the person's Rerun). A late result of a superseded worker was ignored silently after ack, never refused with a record. The unit-tested "two runners" fence is the control-api batch runner (migration 171), not this worker.

## Fence design (implemented)

| Part | Identity | Token | Refusal point |
|---|---|---|---|
| Worker (`transport.py`) | `--worker-id`, else env `WORKER_INSTANCE_ID`, else `wk-<hostname>-<6 hex per boot>` (hostname = compose container id, so two replicas and one container before / after a restart never share an id) | `claim_epoch` read from the envelope (absent = 1), written into every marker; epoch ≥ 2 markers named `<attempt>.e<n>.json`, result document `result.e<n>.json` | none on the worker side (it never decides; the control side does) |
| Ledger (migration `1723680000205_ai-native-worker-fences-v1.sql`, `ai_native.analysis_worker_fences`, append-only, runtime SELECT / INSERT only) | `worker_id` column per row | `(attempt_id, claim_epoch)`; events HELD / TAKEN_OVER / SETTLED once per epoch, REFUSED once per (epoch, instance) | guard trigger under a per-attempt `pg_advisory_xact_lock` = compare-and-set: SETTLED refused (23514) for a taken-over epoch or a non-holder; TAKEN_OVER only by the epoch's holder of a non-terminal, non-settled epoch; HELD of epoch n only after TAKEN_OVER of n−1 |
| Control-api (`file-transport.ts` + `worker-fence.ts`, on with `AI_NATIVE_WORKER_TAKEOVER=true`, default false = the S11 path byte for byte) | RUNNING report's `worker_id` holds the epoch (`hold`) | takeover in `poll()`: holder heartbeat > 30 s stale **and** another instance fresh → `takeOver` CAS → new envelope `claim_epoch+1` written to `jobs/`, stale RUNNING report set aside (`acked/<a>.e<n>.running.json`); at most epoch 3 | **`settle()` before the ingest**: a result reaches `settleWorkerExit` only if the ledger accepts SETTLED for its own (epoch, instance); otherwise REFUSED `WORKER_LEASE_FENCED` is recorded, the marker moves to `acked/<a>.e<n>.<worker>.refused.json`, no attempt state row, no artifact. A marker without an instance id is refused fail-closed |

Unchanged by design: the attempt's own fencing token, state machine, reservation and lease (a takeover keeps the reservation lease of wall + grace from dispatch; a takeover that cannot finish inside it still ends `WORKER_LEASE_EXPIRED`); QuantBT / analysis semantics; one-replica behaviour (no takeover without another fresh instance, and none with the flag off).

Read for the spec: `GET /api/v1/quantbt/ai-native/ops/workers[?attempt_id=]` on the existing `AiNativeOpsMetricsController` (same gates: FEATURE_AI_NATIVE 404, session 401, ADMIN else `NOT_PERMITTED` with every field null), answers the heartbeat instances (`worker_id`, `at_utc_ms`, `fresh`), the fence state, the ledger rows and the open holder per attempt; typed absence `TRANSPORT_NOT_FILE_STAGING` / `WORKER_TAKEOVER_NOT_ENABLED`, never an empty list for absent. Not in the OpenAPI document (no contracts tooling touched): see open items.

## Files changed

| Path | Change |
|---|---|
| `apps/control-api/migrations/1723680000205_ai-native-worker-fences-v1.sql` | new ledger table, once-per-epoch index, guard trigger (CAS), append-only trigger, grants |
| `apps/control-api/src/ai-native/analysis/worker-fence.ts` | new: types, `workerFenceRefusal` (the guard as a pure rule), `AiNativeWorkerFence` (hold / takeOver / settle / openEpoch / recent) |
| `apps/control-api/src/ai-native/analysis/analysis.store.ts` | optional tx methods `workerFences` / `insertWorkerFence` / `recentWorkerFences`; memory store applies the pure rule |
| `apps/control-api/src/ai-native/analysis/analysis.repository.ts` | Pg methods; a refused insert is a SAVEPOINT rollback returning false |
| `apps/control-api/src/ai-native/analysis/file-transport.ts` | fence-aware `poll()` (hold, takeover, settle before ingest, epoch markers), `workers()`, `fenced()`, envelope `claim_epoch` |
| `apps/control-api/src/config.ts` | `AI_NATIVE_WORKER_TAKEOVER` (default "false") |
| `apps/control-api/src/ai-native/ai-native.module.ts` | the fence wired into the file transport when the flag is on; fleet read provider |
| `apps/control-api/src/ai-native/metrics/worker-fleet.read.ts` | new ADMIN read model |
| `apps/control-api/src/ai-native/metrics/ops-metrics.controller.ts` | `GET ops/workers` (optional dependency: a hand-built controller answers 503) |
| `apps/portal/backend/src/portal_api/ai_native/ai_native_runtime/transport.py` | identity default, claim epoch, epoch marker / result names |
| `apps/portal/backend/tests/ai_native/runtime_worker/test_ai_native_runtime_transport.py` | +3 tests |
| `apps/control-api/test/ai-native-a4d-worker-fence.spec.ts` | new unit spec (6 tests) |
| `apps/control-api/test/ai-native-a4d-worker-fence.db.spec.ts` | new DB spec (3 tests) |
| `apps/control-api/test/ai-native-upgrade.db.spec.ts` | 205 inventory (table, function, 2 named constraints) |
| `apps/control-api/test/ai-native-flag-off.spec.ts`, `…flag-off.db.spec.ts` | route count 107 → 108, FEATURE_AI_NATIVE gated +1 |
| `upgrade/ai_native_loop/implementation/cell/cell.sh` | `worker replicas 1|2`, `worker takeover on|off`, `worker ps`, `worker fault pause|unpause|kill|start <worker_id>`; `up` passes `--scale ai-native-worker=<n>` when the separate worker is on |
| `upgrade/ai_native_loop/implementation/cell/compose.ai-native-cell.yaml` | control-api `AI_NATIVE_WORKER_TAKEOVER: ${AI_NATIVE_WORKER_TAKEOVER:-false}`; scalability comment on `ai-native-worker` |
| `upgrade/ai_native_loop/implementation/cell/README.md` | "Two-replica fencing slot" section + table |
| `apps/portal/frontend/e2e/ai-native/real/qe-a4d-two-worker-fence.real-spec.ts` | new real spec |
| `apps/portal/frontend/e2e/ai-native/real/a4d-admitted.ts` | new helper (D2 admitted branch checks) |
| `apps/portal/frontend/e2e/ai-native/real/a3f-full-verification-return.real-spec.ts`, `a3w2d-experiment-full-verification.real-spec.ts` | + one admitted-branch test each (D2); first tests unchanged |
| `apps/portal/frontend/e2e/ai-native/real/qe-p19d-read-readout.real-spec.ts`, `qe-p29c-modelled.real-spec.ts` | D3 value branch (p19d: provenance asserts inside the existing `if (native)`, absence branch code unchanged; p29c: + one test) |

## Tests and lanes

Red then green: the 3 new Python tests fail on base `transport.py` (1 FAIL, 2 ERROR) and pass after; the new TS specs import modules that do not exist on base.

- Local (Mac): control-api `ai-native-a4d-worker-fence.spec.ts` 6/6; `ai-native-s11-b3.spec.ts` + `ai-native-analysis.spec.ts` 60/60; `ai-native-flag-off.spec.ts` 34/34; `ai-native-s11-e1.spec.ts` 22/22; control-api `tsc -p tsconfig.build.json` 0 errors. Python (3.13) `test_ai_native_runtime_transport` 11/11.
- Server, Python 3.10 (system `python3`, no venv on the host): `test_ai_native_runtime_transport` + `test_ai_native_runtime_package` → `Ran 16 tests … OK`.
- Server lane `bash ~/a4lanes/lanes.sh D` (lines below are the lane output):

```
contracts vitest rc=0 · Test Files 77 passed (77) · Tests 1148 passed (1148)            = base
control-api tsc rc=0                                                                     = base
control-api DB rc=1 · Test Files 2 failed | 350 passed | 3 skipped (355) · Tests 2 failed | 3770 passed | 20 skipped | 1 todo (3793)
  ✓ test/ai-native-a4d-worker-fence.db.spec.ts (3 tests) · ✓ test/ai-native-a4d-worker-fence.spec.ts (6 tests)
  FAIL ai-native-flag-off.db.spec.ts (GATED_COUNTS FEATURE_AI_NATIVE=false 106 → 107: mine, fixed in the last commit; rerun: passed)
  FAIL ai-native-a3d.db.spec.ts U-R1 (reason_code DISPATCH_TIMEOUT expected, null received): not mine — passes alone on lane D 3/3 three times
       (with and without migration 205), passes on ~/a4lanes/base, and fails the same way in the A and C lane logs (load-sensitive 400 ms dispatch timeout)
fe rc=1 · Test Files 2 failed | 337 passed (339) · Tests 5839 passed | 3 skipped            = base (FoldTimeline / LinkedWindowCalendar, axe-core absent)
fe tsc rc=2 errors=8                                                                     = base
e2e tsc rc=2 errors=3 (qe-p14-worker-result, qe-p15-load, qe-w5-walkthrough-recheck)     = base
```
Net vs baseline (3 763 passed / 20 skipped / 1 todo): 3 770 passed + 2 failed = 3 772 = base + the 9 new A4-D tests; after the count fix the only failure left is the a3d flake. Quick server rerun (lead note, Mac node_modules gone): `ai-native-a4d-worker-fence.spec.ts`, `ai-native-flag-off.spec.ts`, `ai-native-s11-b3.spec.ts`, `ai-native-s11-e1.spec.ts` → 4 files, 78 passed; `ai-native-flag-off.db.spec.ts` alone after the fix → passed.

## Real specs (compile only; the lead runs them)

E2E strict tsc over `e2e/ai-native/real/*.ts`: 3 errors, the base set (qe-p14-worker-result, qe-p15-load, qe-w5-walkthrough-recheck); none in the new / changed files.

**`QE-A4D-two-worker-fence`** (mapped `QE-J10`, `QA-07`; lane BROWSER_DOMAIN_REAL). Expects env `WORKER_KILL_HOOK` = a command run without a shell as `<hook> pause|unpause <worker_id>` (the lead sets `WORKER_KILL_HOOK="bash $CELL/cell.sh worker fault"`). Precondition read `GET ops/workers`: PERMITTED, transport FILE_STAGING, fence ENABLED, ≥ 2 fresh distinct instance ids, hook set — else receipt **BLOCKED** (`blocked_by` lead · AR-4) and `test.skip`. Then: a FORMULA analysis (8 192 points, HEAVY rolling_std, wall 60 s) RUNNING → ledger names its epoch-1 holder W1 → hook `pause W1` → ledger TAKEN_OVER epoch 1 (W1) and epoch 2 HELD by W2 ≠ W1 → analysis SUCCEEDED, one attempt, transitions exactly QUEUED → RUNNING → SUCCEEDED, ledger exactly one SETTLED (epoch 2, W2) → hook `unpause W1` → ledger REFUSED epoch 1 W1 `WORKER_LEASE_FENCED` → re-read: same status, attempts, transitions, READY count → 02 card SUCCEEDED after reload. Every fence assertion is the DB ledger read back through the API, not the worker's output. Pause, not kill, is the stale writer: a killed process can never write late.

Cell slot lines for the lead (closing 5, AR-4; images of a commit that carries A4-D, control-api applies 205 at start):

```bash
bash $CELL/cell.sh worker separate && bash $CELL/cell.sh worker replicas 2 && bash $CELL/cell.sh worker takeover on && bash $CELL/cell.sh up
bash $CELL/cell.sh worker ps
WORKER_KILL_HOOK="bash $CELL/cell.sh worker fault" npx playwright test -c e2e/ai-native/real/playwright.real.config.ts qe-a4d-two-worker-fence
bash $CELL/cell.sh worker replicas 1 && bash $CELL/cell.sh worker takeover off && bash $CELL/cell.sh up
```

Envelope of the second replica: mem_limit 1g, pids_limit 64 (enforced); ≤ 1 core is NOT_ENFORCED (rootless, no cpu controller; the job's RLIMIT_CPU holds); `AI_NATIVE_ANALYSIS_MAX_ACTIVE` 1 keeps one job at a time across both.

**D2 admitted branches** (helper `a4d-admitted.ts`):
- `a3f` second test, receipt `A4D-mode4-mode5-admitted` (QA-07, QE-J07, A3-7.2, A3-7.6): from 05's setup-options read, the ENABLED Mode 4 (per_fold_causal preferred) and Mode 5 profiles of the Delta binding; none → BLOCKED-with-owner (Bobby · AR-1) with the served Mode 4/5 pair refusals, skip. Admitted: per mode, 05 → Send to full verification (URL carries `mode`, `schedule`, `profile`), recipe selected, A3-F small span, preflight, one CLONE_OF run COMPLETED; then from the run's current-source evidence: split / search / freeze AVAILABLE, `search_contract` = the profile's mode and schedule; **Mode 4**: chronology `SOURCE_OBSERVED_ADVANCED_WFO`, ≥ 2 folds, every fold has its own `mode4_selection` (OUTER_FOLD_SELECTION, `outer_oos_used_for_selection: false`, `strict_fold_local_retraining`) and `score.state AVAILABLE` (executed, not just recorded), Freeze `fold_ordering` PER_FOLD / per_fold_causal / OOS not used; **Mode 5**: `roles.raw_best_is_equals_selected === false`, selected trial id ≠ raw IS best id. On 05 (after re-pin): dock `protocol` = advanced, readout fold row = the Hub's `core.fold_navigation`, the agent's `read_history tool=search lane=CURRENT_SOURCE` is a READ_RECEIPT of that run. One mode admitted and not the other → BLOCKED for the missing one.
- `a3w2d` second test, receipt `A4D-imported-search-admitted`: the imported probe's first ENABLED advanced profile; none → BLOCKED-with-owner; admitted → the same run / evidence / 05 checks, plus `POST full-verifications` 201 with the declared advanced protocol and the experiment read listing it.

**D3** (QF-05-12): `qe-p19d-read-readout` — inside the existing `if (native)` branch: both execution rows not absent and titled with their `core.native_execution` source; without native the absence branch runs as before and the receipt adds a "BLOCKED-with-owner (AR-2)" line. `qe-p29c-modelled` third test `QE-P29C-modelled-native`: an imported (non-Delta) COMPLETED run whose Hub publishes `core.native_execution`; none → BLOCKED (Bobby · AR-2, FEATURE_RESEARCH_FULL06_PROFILE), skip; found → 05 modelled row = `fills … · orders … · modelled · <replay_authority>` from the Hub, not absent, titled with its source; dock notional unit / fill timing = the Hub values with their titles; same after reload. Engine / recipes untouched.

## Discrepancies vs the request

1. The request assumed a lease token the worker carries to a DB/gateway write. There was none for this worker; I added a claim-epoch ledger rather than reusing the attempt fencing token (its per-attempt immutability is a migration-148 guard I did not loosen).
2. "Stop that container … then the old instance restarts and its late write is refused": a stopped / killed replica cannot write late (its process is gone, a restart is a new instance id). The spec uses `pause` / `unpause` as the stale writer; `kill` / `start` stay available in the hook.
3. Takeover is behind `AI_NATIVE_WORKER_TAKEOVER` (default off) so QE-P13-worker-restart keeps its proven outcome (a restarted single worker has a new id and would otherwise take the attempt over instead of `WORKER_LEASE_EXPIRED`). With the flag on in the slot, P13's case 2 would change outcome: run P13 with the flag off.
4. The new route is not in `packages/contracts/openapi/ai-native-session.openapi.json` / generated types (contracts tooling is out of scope); the response type lives in `worker-fleet.read.ts`.

## Open items (missing clause)

- J10 "stale worker fenced" on the real cell: NOT RUN until the lead runs `QE-A4D-two-worker-fence` in the AR-4 slot on images carrying A4-D. The unit + DB lanes prove the rule and the CAS; they are not two-replica proof.
- Timing risk on the cell: the takeover waits ≥ 30 s of heartbeat staleness and must finish inside the reservation lease (wall 60 s + grace from dispatch); if the HEAVY expression takes more than ~40 s on a replica, the attempt ends `WORKER_LEASE_EXPIRED` and the spec FAILs at step 3 (it will say so). Lowering the expression is the knob, not the fence.
- A holder that dies between its claim and its RUNNING report is not taken over (no holder recorded); the lease sweep ends it, as today.
- D2 / D3 positive paths: BLOCKED-with-owner until Bobby grants AR-1 (WFO / FULL05) and AR-2 (native imported profile). The New Run span / inner fields of a Mode 4 / Mode 5 profile may need the profile's own bounds; the helper sets only the A3-F analysis span.
- Migration number 205: the brief says new migrations start at 205; if another packet also took 205 the lead renumbers (this file has no dependency beyond 148 / 145).
- OpenAPI entry for `aiNativeOpsWorkersGetV1` (contracts owner).

## Scope-manifest needs (for the lead)

New paths: the migration, `worker-fence.ts`, `worker-fleet.read.ts`, the two a4d control-api specs, `qe-a4d-two-worker-fence.real-spec.ts`, `a4d-admitted.ts`. Edited cell files: `cell.sh`, `compose.ai-native-cell.yaml`, `README.md` (additive; deletions: `cmd_up`'s one `compose up -d --no-build` line replaced, `cmd_worker`'s usage line replaced). Python worker `transport.py`: 14 lines replaced (marker / result writers gained the epoch argument), no removal of behaviour.
