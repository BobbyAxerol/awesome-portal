# AI Native dev cell (S12 P5, gate QE-1)

```text
status:    first bring-up 2026-10-28 on primus-research (rootless Docker 29.7.2, compose v5.4.0) · DX-319, DX-328
authority: A2 §6.1–§6.4, §11.2 · decision of thanhvuong 2026-10-28 (self-hosted, no wait on BR-66)
```

A real cell for the A2 real lanes: the branch's own images (control-api, portal-api / quant-worker-py, portal-web), its own PostgreSQL and NATS, the real QuantBT engine pinned by `constraints/portal.txt`, a bit-exact snapshot of the canonical historical market data, four test identities and every AI Native core flag. Only model inference is replaced: the provider slot is the fixture bridge or the S12 P3 scripted test adapter (`cell.sh adapter fixture|test`, DX-325; `off` turns both off for the provider-OFF check, S12-P13), never a native provider, so no AI lane PASS comes from this cell. Fixture runs and fixture evidence are forced off by the overlay.

## Files

| File | Role |
|---|---|
| `cell.sh` | lifecycle: `init`, `export <commit>`, `snapshot`, `build`, `up`, `activate`, `seed`, `adapter fixture\|test\|off`, `index`, `status`, `down`, `teardown`, `compose …` |
| `compose.ai-native-cell.yaml` | last overlay on `compose.yaml` + `deploy/compose.research-progress.yaml` + `deploy/research-preview/compose.research-preview.yaml` (all used read-only) |
| `control-api-python.Containerfile` | control-api image of the same build + `python3`, the AI Native worker package and the contract files the module resolves at runtime |
| `bootstrap-users.cell.yaml` | `cell-admin` (ADMIN, owner), `cell-researcher`, `cell-outsider`, `cell-revoked` (USER) |
| `identities.py` | one-time credential → random password (owner-only store), personal workspace provisioning, `check` |
| `seed-identities.sql` | labelled identity seed: `cell-researcher` becomes MEMBER of `cell-admin`'s workspace; nothing else |
| `worker_sandbox_probe.py` | piped into `ai-native-worker`: container isolation, `analysis_v1` limits, and (S12-P13) the transport loop's hard wall kill on a private `/tmp` root |
| `restore_read_check.cjs` | piped into control-api by the BR-110 drill (step 4.4, S12-P13): the analysis repository reads the restored drill DB; staged artifact bytes on the volume vs the restored manifest |
| `retention_probe.py`, `ops_check.sh` | S12-P13 (QE-T103): staging cleanup dry runs on the live root (`--apply` only on a `/tmp` copy), lexical prune dry run and ACL, readiness, log ACL; `ops_check.sh --db-pause` / `--db-stop` add the readiness fault (the cell PostgreSQL paused or stopped) |
| `bootstrap_clean_checkout.sh`, `pins_check.py`, `pins.json` | A4-E: a detached checkout of one full sha from the configured remote, its declared pins (Node engines, the Python image pin, Playwright 1.62.1 and its image digest, the lockfiles) checked against the host, `npm ci` or a verified `--link-from`, Chromium as the lock pins it; record in `.git/ai-native-bootstrap.json` |
| `closing_run.sh`, `closing_run.py`, `closing_order.json` | A4-E: the closing runner (the versioned `cellrun_a3w4.sh` + `reset_p15.sh`): plan, refusals, fresh cell, every real spec once with a classified retry, flag slots, walk, BR-110, ops, scans, `summary.txt`, `run_identity.json` |
| `br110_drill.sh` | A4-E: the BR-110 drill the A3 closings ran from the host (`/tmp/br110_drill.sh`), versioned unchanged but for its paths; A4 integrated acceptance (F-G4-01): the `public_refs.dump` restore goes through a `pg_restore -L` list without the TRIGGER entries, because a table-only dump names the triggers of `public.portal_users` but not the guard function B's migration 153 gave them (`public_refs_triggers_skipped=` in `summary.txt`) |
| `lanes.sh`, `lanes_compare.py`, `lanes_baseline.json` | A4-E: the fast / db_worker lanes and their comparison with the baseline commit's failure SETS |
| `export_review_pack.sh`, `review_pack.py` | A4-E: the two-layer evidence export (A4 §10): a redacted review pack with its own digests, and the access record of the raw layer that stays on the host |

## Bring-up (on the cell host, as the contributor; no sudo)

Every path has a default under `$HOME` and an override, so the runbook names no personal path:

| Variable | Default | What |
|---|---|---|
| `AI_NATIVE_CELL_CHECKOUT` | `$HOME/awesome-primus-portal` | the checkout `export` archives from |
| `AI_NATIVE_CELL_SRC` | `$HOME/s12cell/src` | the build context (replaced by every `export`) |
| `AI_NATIVE_CELL_HOME` | `$HOME/.config/ai-native-cell` | owner-only env, credentials, identity, receipts |
| `AI_NATIVE_CELL_SNAPSHOT_DIR` | `$HOME/s12cell/hmd-snapshot` | the bit-exact market-data snapshot |
| `AI_NATIVE_CELL_HMD_WHEEL` | `$HOME/pool_alpha/wheels/primus_historical_market_data-0.1.0rc3-py3-none-any.whl` | the approved reader wheel (sha-checked) |

`cell/runbook_check.sh` runs the read-only commands below from `/` (any working directory works) and records the result in the cell home (S12-P11, QE-T084 / QE-T104).

```bash
CELL="$(git -C "${AI_NATIVE_CELL_CHECKOUT:-$HOME/awesome-primus-portal}" rev-parse --show-toplevel)/upgrade/ai_native_loop/implementation/cell"
bash $CELL/cell.sh init                 # ~/.config/ai-native-cell/cell.env (600), port 18490
bash $CELL/cell.sh export <full-sha>    # git archive of the commit under test + approved reader wheel (sha-checked)
bash $CELL/cell.sh snapshot             # bit-exact manifest + crypto / vn datasets, readable by the containers
bash $CELL/cell.sh build
bash $CELL/cell.sh up                   # waits for /api/control/readyz and /api/ready; records image ids
bash $CELL/cell.sh activate             # one-time credentials -> ~/.config/ai-native-cell (600), nothing printed
python3 -I $CELL/identities.py setup    # passwords -> identities.json (600); provisions personal workspaces
bash $CELL/cell.sh seed
bash $CELL/cell.sh index                # research dataset index (BTC/ETH 1h/4h) the New Run setup needs
python3 -I $CELL/identities.py check
```

Real-lane switches (S12-P10, dev cell only):

```bash
bash $CELL/cell.sh adapter test         # scripted test adapter; also sets the review select hook for `qe-j05-` alphas (DX-340)
bash $CELL/cell.sh flag FEATURE_AI_NATIVE_RUN_CANCEL true   # one flag in the cell env, then `cell.sh up` (QF-04-15, DX-339)
bash $CELL/cell.sh ai-native off        # AI Native answers 404 without a control-api restart; a QuantBT run in flight continues (DX-344)
bash $CELL/cell.sh ai-native on
bash $CELL/cell.sh identity             # re-record commit, images, data snapshot, engine release and flags for the receipts
bash $CELL/cell.sh worker separate      # analysis / preview in the isolated ai-native-worker (no network, read-only root, own limits; DX-357), then `up`
bash $CELL/cell.sh worker local         # back to the subprocess runner inside control-api, then `up`
```

Closing flag slots (S12-A3 W3B, DX-467): three real specs need a cell setting the default run does not carry. Each slot sets one key in the cell env (`~/.config/ai-native-cell/cell.env`, mode 600), runs `cell.sh up`, runs its spec alone, then removes the key and runs `up` again before the next slot; since A4-E the slots are data in `closing_order.json` (`slots`) and `closing_run.sh` applies them (A3: `/tmp/cellrun_a3w3.sh` on the host, phase-reports/s12-asbuilt/S12_A3_W3B_ASBUILT.md §3).

| Slot | Key (empty by default; the two `AI_NATIVE_TEST_ADAPTER_*` keys are refused at boot outside `AI_NATIVE_PROVIDER_ADAPTER_MODE=TEST_ADAPTER`) | Spec | Proves |
|---|---|---|---|
| egress consent | `AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY` = an `ai_native.egress_policy.v1` document whose every rule has `match.runtime_label = "TEST_ADAPTER"` (CONVERSATION `CONSENT_REQUIRED`); it can only narrow the built-in rule, ATTACHMENTS stays DENIED | `qe-w3b-egress-consent` | QF-SH-33 Allow, QF-SH-34 revoke; the Retry turn stays offered after Allow |
| second profile | `AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE=profile_test_adapter_b` | `qe-w3b-provider-select` | QF-SH-32 Switch provider between two admitted scripted profiles |
| release candidates | `CONTROL_API_FEATURE_RESEARCH_RELEASE_CANDIDATES=true` (REPORTS and LINEAGE are on in the cell env already) | `qe-w3b-release-candidate` | QF-GW-16 `read_release_candidate` answers on a COMPLETED Delta run; `qe-p19b-gateway-tools` keeps its 503 branch in the default slot |

Two-replica fencing slot (A4-D, QA-07 / QE-J10; the lead runs it under access request AR-4): two `ai-native-worker` replicas with their own instance ids (`wk-<container hostname>-<boot>`, set by `transport.py`; never a shared `WORKER_INSTANCE_ID`), the claim fence of migration 205 on (`AI_NATIVE_WORKER_TAKEOVER=true`, control-api recreated), one real spec, then back to one replica and the fence off. The images and the migration must be of a commit that carries A4-D (`cell.sh export` + `build`; control-api applies 205 at start).

```bash
bash $CELL/cell.sh worker separate && bash $CELL/cell.sh worker replicas 2 && bash $CELL/cell.sh worker takeover on && bash $CELL/cell.sh up
bash $CELL/cell.sh worker ps            # two replicas, each "<name> <hostname> running"
WORKER_KILL_HOOK="bash $CELL/cell.sh worker fault" npx playwright test -c e2e/ai-native/real/playwright.real.config.ts qe-a4d-two-worker-fence
bash $CELL/cell.sh worker replicas 1 && bash $CELL/cell.sh worker takeover off && bash $CELL/cell.sh up
```

| Item | Value |
|---|---|
| Identity | each replica's heartbeat `transport/workers/<id>.json`; `GET /api/v1/quantbt/ai-native/ops/workers` (ADMIN) lists them with `fresh` |
| Token | the claim epoch of the attempt (1, +1 per takeover, at most 3), in the envelope and in every marker (`claim_epoch`) |
| Takeover | control-api poll: the RUNNING holder's heartbeat older than 30 s while another replica's is fresh → ledger `TAKEN_OVER` (guard trigger, compare-and-set) → the attempt offered again as the next epoch (`result.e<n>.json`) |
| Refusal point | a result is ingested only after the ledger accepts `SETTLED` for its own epoch and instance; a superseded replica's late result → `REFUSED WORKER_LEASE_FENCED`, marker set aside as `acked/<attempt>.e<n>.<worker>.refused.json`, no state row |
| Hook | `WORKER_KILL_HOOK` = a command the spec runs as `<hook> pause|unpause <worker_id>`; `cell.sh worker fault` touches only this project's `ai-native-worker` containers (pause = a stale writer that wakes later; `kill` / `start` also accepted) |
| Envelope | the second replica: mem_limit 1g, pids_limit 64 (enforced); CPU ≤ 1 core is NOT_ENFORCED in this rootless cell (no cpu controller; the job's `RLIMIT_CPU` holds); at most `AI_NATIVE_ANALYSIS_MAX_ACTIVE` (1) attempt runs at a time, so the two replicas never run two jobs at once |
| Limits | a takeover keeps the attempt's reservation lease (wall + 30 s from dispatch): a takeover that cannot finish inside it still ends `WORKER_LEASE_EXPIRED`; a claim whose holder died before its RUNNING report is not taken over (the lease sweep ends it) |

Evidence hygiene (S12-P11): `receipt-reporter.ts` passes every kept trace through `cell/redact_trace.py` (session / CSRF cookies, the CSRF header and the sign-in credential become `<redacted>`; a trace that cannot be redacted is deleted). `python3 -I $CELL/leak_scan.py <commit12>` scans the container logs, receipts, shareable copies, traces and the walk-through folder for the cell's secret values and secret-shaped strings and writes counts only to `receipts/leak-scan/<commit12>.txt`. Run Playwright with `--output` under a directory of mode 700: the raw output keeps the unredacted trace until the reporter copies it.

Burst stability (S12-A3 W3E, A3 §9.2): `bash $CELL/stability_burst.sh <n>` runs `QE-P30d-library-next-page` n times in a row on the running cell at the same workload (max(202, `P30D_BURST`, the largest workload an earlier receipt of the test records)), a fresh tag per run, and keeps each run's receipt, shareable copy, Playwright log and report under `receipts/<commit12>/stability/<stamp>/run-<i>/`, failures included; it prints one line per run and a summary, and exits 0 only when every run passed. It never calls `cell.sh`, Docker or compose: no volume reset, no restart. Each run adds the workload's versions to cell-outsider's personal workspace, so the Library dialog has more pages every run.

Browser (Mac): `ssh -N -L 18490:127.0.0.1:18490 primus-research`, then `http://localhost:18490` (the `__Host-` Secure cookies work on localhost). In `AUTH_MODE=dev` every request of an identity carries `x-dev-access-email: <username>@azdag.com` (the only form `verifyAccessIdentity` accepts); the Playwright real lanes set it per browser context.

## Closing from a clean checkout (A4 §9.2–§9.3, §10; A4-E)

A closing needs no shell history and no host-only script: four versioned commands, in this order, on the cell host as the contributor. `CELL` below is this directory in the checkout that carries the scripts (the suite); the checkout under test is the clean one step 1 makes.

```bash
SHA=<full 40-hex candidate sha>
bash $CELL/bootstrap_clean_checkout.sh $SHA "$WORK/clean"           # 1 clone at SHA, pins, npm ci (or --link-from), Chromium
bash $CELL/lanes.sh "$WORK/clean" --out "$WORK/lanes"                # 2a fast + db_worker lanes vs lanes_baseline.json (sets)
AI_NATIVE_CELL_CHECKOUT="$WORK/clean" \
  bash $CELL/closing_run.sh --candidate-sha $SHA --dry-run           # 2b the plan and every refusal, nothing touched
AI_NATIVE_CELL_CHECKOUT="$WORK/clean" \
  bash $CELL/closing_run.sh --candidate-sha $SHA --lane all          # 2c the closing (the lanes of 2a run again inside it)
bash $CELL/export_review_pack.sh "${AI_NATIVE_CELL_HOME:-$HOME/.config/ai-native-cell}/receipts/${SHA:0:12}" "$WORK/pack" \
  --run-dir <the closing_run out dir>                                # 3 review pack + raw access record, scanned
python3 -I $CELL/../tools/closing_manifest.py --refs <refs.json> --receipts <receipt dir> \
  --run-identity <out dir>/run_identity.json --schema v2 --write     # 4 the v2 closing manifest
```

The `visual_shared` lane (`scripts/portal-web-visual.sh`) runs inside the pinned Playwright image with the checkout mounted at `/repo`, and the AI Native e2e stubs import `apps/control-api/src/ai-native/preferences/preferences.contract.ts` (→ `zod`): `apps/control-api/node_modules` must therefore be a real directory inside the checkout (`npm ci`, the bootstrap default, or a hard-link copy such as `cp -al` from a checkout with the same lockfile). A `--link-from` symlink points outside the mount and the lane fails every spec with `Cannot find module 'zod'` (A4 integrated acceptance F-G1-06).

`WORK` is any directory the contributor owns; when the suite lives in the clean checkout itself (the normal case after the scripts are merged), `CELL="$WORK/clean/upgrade/ai_native_loop/implementation/cell"` and `AI_NATIVE_CELL_CHECKOUT` can be left out.

Inputs (A4 §9.2 logical names → the real flags):

| A4 §9.2 input | Flag / variable | Rule |
|---|---|---|
| `candidate_sha` | `bootstrap_clean_checkout.sh <sha>`, `closing_run.sh --candidate-sha` | full 40-hex; `latest`, a branch, a tag or a short sha is refused; the checkout must be clean and at it |
| `suite_ref` | the checkout holding `closing_run.sh` (recorded as `suite.path` / `suite.sha` in `run_identity.json`) | default the candidate checkout itself; another suite is recorded, never silent |
| `lane` | `closing_run.sh --lane fast\|db_worker\|real_e2e\|visual_shared\|ops_fault\|all`; `lanes.sh --lane fast\|db_worker\|all` | `provider_live` is not a lane here (Bobby's) |
| `provider_mode` | `--provider-mode OFF\|TEST_ADAPTER` | LIVE is refused; slots that need the test adapter are skipped and named under OFF |
| `cell_profile` / `cell_id` | `--cell-id ai-native-cell`, `AI_NATIVE_CELL_HOME` (env, ports, identities) | `cell.sh` drives the `ai-native-cell` project only |
| `dataset_manifest_ref` | `cell.sh snapshot` (once per host); recorded as `dataset_snapshot_ref` | the manifest digest is read from the snapshot, never typed |
| `artifact_destination` | `closing_run.sh --out`, `export_review_pack.sh <out-dir>` | a new directory per run, mode 700 |
| `integration_target_sha` | `closing_run.sh --integration-target-sha <sha>\|null` | null for a T-only closing |

Outputs and where they land:

| Output | Where |
|---|---|
| bootstrap record (pins, install mode, toolchain) | `<clean>/.git/ai-native-bootstrap.json`, `ai-native-pins.json` (600) |
| lane results and comparison | `lanes.sh --out DIR`: `<lane>.log`, `<lane>.json`, `lanes_result.json`, `compare.txt` |
| plan, steps, per-spec first attempt / retry / classification | `closing_run.sh` out dir (default `$AI_NATIVE_CELL_HOME/closing/<commit12>-<stamp>`): `plan.tsv`, `steps.tsv`, `summary.tsv`, `summary.txt` |
| run identity (checkout sha, image digests, migration head, dataset snapshot, flags digest, sanitized config digest, Node / Python / Playwright / Docker versions, compose project, start / end, host) | `<out>/run_identity.json` |
| receipts, shareable copies, attempts, traces | `$AI_NATIVE_CELL_HOME/receipts/<commit12>/` (the reporter writes them; raw layer) |
| BR-110, ops checks, sandbox probe, leak scan, runbook check | `$AI_NATIVE_CELL_HOME/receipts/{br110-,ops-check/,sandbox-probe/,leak-scan/,runbook-check/}<commit12>…` |
| review pack (shareable) | `export_review_pack.sh <out-dir>`: `receipts/*.shareable.json`, `run_ids.json`, `failed_attempts.json`, redacted traces, screenshots, `run/…`, `digests.json`, `pack_manifest.json`, `raw_evidence_access.json`, `leak_scan.txt` |

Exit codes: `bootstrap_clean_checkout.sh` 0 ready · 1 pin FAIL (or DRIFT without `--allow-drift`), install or browser failure · 2 usage · 3 fetch / checkout. `lanes.sh` 0 same as (or fewer than) the baseline · 1 a new failure or a lane without a result · 2 usage. `closing_run.sh` 0 every step passed · 1 a spec or step failed · 2 refused / usage · 3 the cell reset failed. `export_review_pack.sh` 0 pack written, both scans clean · 1 a scan hit (pack emptied) · 2 usage / refused.

Rules the scripts hold: one attempt per spec, the first attempt kept; a retry only on a classified outside cause (`RESEARCH_ADMISSION_SATURATED`, `ERR_NETWORK_CHANGED`, read from the log and every trace member), both attempts in the summary; no `--update-snapshots` in any acceptance lane (the visual lane compares only, in the pinned image); fresh disposable cell volumes for `real_e2e` and `all`, never a delete of receipts or evidence already handed over; the spec set is the checkout's `e2e/ai-native/real/*.real-spec.ts` (`closing_order.json` only places specs; a new spec runs before the restart group, an excluded one needs a written reason).

Bobby's integration run differs in one place: the candidate is the integration commit (the PR merged onto the target) and `--integration-target-sha` names the target it was built on. Bootstrap with `--full-history` so `closing_run.sh` can prove the target is an ancestor of the candidate; both shas, the suite sha and the images go into `run_identity.json`, and a PASS on the T-only sha is never carried over to the integration sha (A4 §9.4).

The proposed reusable CI job that runs these four steps on the `portal-ci` runner is with the lead (`ci_ai_native_real.proposed.yml`); nothing under `.github/` is changed by this cell.

## Limits of this cell (kept, not hidden)

| Limit | Why | Effect on claims |
|---|---|---|
| CPU quotas not enforced | the rootless daemon is delegated only the `memory` and `pids` cgroup controllers | memory / pids limits hold; container CPU quotas NOT_ENFORCED (a job's own `RLIMIT_CPU` still holds) |
| No AppArmor on `quant-worker-py` | rootless Docker cannot attach a host AppArmor profile; the reviewed seccomp policy stays | research child confinement NOT_PROVEN here; only trusted test sources run |
| Market data is a snapshot | canonical storage is readable only via the host group ACL, which rootless containers never carry | snapshot path + manifest digest in `REAL_E2E_BASELINE_RECEIPT.md`; reader still verifies the manifest |
| MinIO not started | no code path uses object storage; the pinned quay.io digest no longer resolves anonymously | none |
| Artifact volume owned by `node` (DX-331) | the image creates `/var/lib/ai-native` as `node`; a named volume takes that owner only when first created | a cell created before DX-331: `cell.sh compose stop control-api`, `cell.sh compose rm -f control-api`, `docker volume rm ai-native-cell_ai-native-artifacts`, `cell.sh up` (the volume is empty until an analysis succeeds) |
| Analysis / preview: `cell.sh worker local` runs them in the control-api container (`FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER`), `cell.sh worker separate` in the `ai-native-worker` service (DX-357) | the local runner is the config's dev / test-cell runner; the separate worker is the file staging transport with its own container | separate mode, probed with `worker_sandbox_probe.py` on `d2929169` and `5efe9df5` (QE-T077): non-root, no network (only `lo`, TCP / DNS refused), read-only root, CapEff 0, NoNewPrivs; inside `analysis_v1` memory, fork (audit guard and, without the guard, `RLIMIT_NPROC`), descriptors, file size, writes outside the job, egress, spawn and CPU (`RLIMIT_CPU`, SIGXCPU) are all stopped; on `5efe9df5` the worker's transport loop also killed a SIGTERM-ignoring child at wall + grace (S12-P13). The worker container itself (PID 1) does not act on SIGTERM, so `docker stop` waits the 10 s grace; no AppArmor; local mode keeps no container boundary |

## Load envelope (BR-111, DX-378)

Approved for this cell under Vuong's delegation of the S12-P15 decisions; written before any load ran, never tuned after. Bobby may withdraw it; no product setting depends on it.

| Lane | Envelope | SLOs (fail = the run fails) |
|---|---|---|
| DB (`apps/control-api/test/ai-native-load.db.spec.ts`, opt-in `AI_NATIVE_LOAD_DB_ENVELOPE=BR-111`) | Q-18: ≤ 20 sessions, ≤ 2 Python workers, ≤ 15 min, the test database only (its own disposable database, dropped after), no port | the nine DX-267 invariants; no error that is not a typed shed; every typed 503 "saturated; retry shortly" served on a client retry and counted (DX-377) |
| Cell (`qe-p15-load.real-spec.ts`) | three actors, 10 sessions (admin 4, researcher 4, outsider 2), 3 scripted turns each (TEST_ADAPTER); 6 FORMULA analyses (2 per actor) into the governor (`AI_NATIVE_ANALYSIS_MAX_ACTIVE` 1) with one cancel; 2 built-in Delta runs at once | 0 failed turns; turn completion p95 ≤ 20 s; every analysis terminal ≤ 6 min, the cancelled one CANCELLED ≤ 15 s after its cancel; each actor's first analysis starts before any actor's second ends; no 5xx; both runs COMPLETED; analysis worker below its memory limit; 0 non-terminal attempts and 0 lock waits at the end |

Measured and kept raw in the receipt: turn latency per actor, analysis queue wait and run time, cancel latency, `docker stats` every 2 s (CPU %, memory per container), PostgreSQL connections and lock waits, run time of the heavy jobs. CPU quotas stay NOT_ENFORCED (see Limits), so CPU numbers are observations, not limits. The shared capacity of manual and AI work is Research's (R4, BR-12 / BR-74); the cell lane measures only the aggregate the two make together.

## Teardown

`bash $CELL/cell.sh teardown` removes only the `ai-native-cell` containers and volumes. The snapshot directory and `~/.config/ai-native-cell` are removed by hand.
