# A4-E as-built: QA-08, a reusable QA/CI harness in the repo

> Lead note (A4 wave 1, DX-481): this packet's files were integrated by the lead and replayed on the server checkout through the hooks as commit `f5ec5d03` on `feat/ai-native/anx-00-01-thanhvuong`; the packet-worktree shas named below are the agent's local history, not on the branch. The integrated lane results and the W1 register updates are in DX-481; QA-02 / QA-03 follow-ups in DX-482 and `VISUAL_BASELINES_A4.md`.

Branch `a4-E` (worktree `SP/a4w/E`), base `404d5f0c`, 9 commits `272e5a2a`…`f689f9e5`. No push, no product code, no control-api file, nothing under `.github/`, `scripts/`, `scope/` or `hifi/`.

## 1. What changed (all under `upgrade/ai_native_loop/implementation/`)

| Path | One line |
|---|---|
| `cell/bootstrap_clean_checkout.sh` | new. Step 1: fetches one full sha from the configured remote into a detached checkout, runs `pins_check.py`, then `npm ci` or `--link-from`, installs Chromium only if the locked revision is missing, writes `.git/ai-native-bootstrap.json`. Flags: `--remote --link-from --allow-drift --accept-link-mismatch --full-history --skip-browser`. Exit codes 0/1/2/3 |
| `cell/pins_check.py`, `cell/pins.json` | new. Each pin is PASS, DRIFT or FAIL. Pins checked: Node engines and `.nvmrc`, the Python image pin from `portal-api.Dockerfile`, Playwright 1.62.1 (lock, visual script tag, image digest in `pins.json`), and the sha of the four lane lockfiles. With `--link-from`, the linked `node_modules/.package-lock.json` is compared entry by entry with the lock |
| `cell/lanes.sh`, `cell/lanes_compare.py` | new. Runs the fast lanes (contracts, control-api tsc, FE vitest, FE tsc, e2e tsc) and the db_worker lane (control-api DB under `flock`). Takes `<tree> [--out] [--lane fast\|db_worker\|all] [--baseline] [--write-baseline <sha>]`. Failures are compared as sets: Vitest file, or tsc `file: TSnnnn`. Exits 1 on a new failure or a lane that produced no result. Never prints the DB URL |
| `cell/lanes_baseline.json` | new. The failure sets on 404d5f0c. Two timing failures were removed by hand (see §4) |
| `cell/closing_run.sh` | new. The closing runner: the versioned form of cellrun_a3w4 + reset_p15. Flags as in the request, plus `--dry-run`. Exit codes: 0 pass, 1 a spec or step failed, 2 refused, 3 reset failed |
| `cell/closing_run.py` | new. The data parts of the runner: `plan` (the spec set from the checkout's `*.real-spec.ts` glob), `classify` (outside causes, read from the log and every trace member), `summary` (first rc / s, retry rc / s, classification), `identity` (`run_identity.json`) |
| `cell/closing_order.json` | new. Where each spec runs, reproduced from closing 4: head, flag_on, main (163), restart_tail (5), 8 slots, flag_off, walk, last. A spec named nowhere runs alphabetically before restart_tail. A name with no matching spec file stops the plan. Two specs are excluded, each with a reason |
| `cell/br110_drill.sh` | new. `/tmp/br110_drill.sh` copied unchanged except its paths: `cell.sh` comes from its own directory, identity from `$AI_NATIVE_CELL_HOME` |
| `cell/export_review_pack.sh`, `cell/review_pack.py` | new. Writes the two-layer export (§10). The review pack holds: shareable copies, `run_ids.json`, `failed_attempts.json`, re-redacted traces, screenshots, text-redacted `run/…`, `digests.json` (digests of the redacted files), `pack_manifest.json`, `raw_evidence_access.json` (raw path, owner, mode, retention, raw sha256, mapping raw↔pack). Refused: auth storage state, `.env`, keys, dumps, the cell home or a home directory. The secret-shape scan and `leak_scan.py --dir` both run; a hit empties the pack and exits 1 |
| `cell/leak_scan.py` | `--dir <path>` mode added: same values and patterns, counts only, writes nothing, exits 1 on a hit. The commit12 mode is unchanged |
| `cell/README.md` | Files table gets 5 rows (still 2 columns). Slots paragraph now points to `closing_order.json`. New section "Closing from a clean checkout": the 4 commands, inputs §9.2→flags, outputs, exit codes, rules, and how Bobby's integration run differs. No `sudo`, no `/home/` |
| `tools/closing_manifest.py` | schema v2 (see §3). `--root` and `--run-identity` added. v1 output is byte-identical |
| `tools/tests/test_closing_manifest.py`, `tools/tests/test_closing_harness.py` | new. 16 tests for the manifest, 10 for plan / classify / lanes / pack |

Outside the repo: `SP/a4/ci_ai_native_real.proposed.yml`. It is a `workflow_call` workflow on `[self-hosted, linux, x64, portal-ci]`:
- inputs are the §9.2 names plus `retention_days`;
- concurrency group is `ai-native-cell-${cell_id}`;
- it runs the four steps;
- it uploads only the review pack (lanes-only runs upload `compare.txt` + `lanes_result.json`, after a scan).

## 2. Verification (gate)

**Bootstrap.** `bash ~/a4lanes/E/…/bootstrap_clean_checkout.sh 404d5f0c… ~/a4lanes/clean --link-from ~/awesome-primus-portal` exits rc 1 **as written in the gate**. It says `pin_locks=FAIL` because the shared install was not made from 404d5f0c's locks:
- control-api: 7 version/integrity mismatches (`fastify`, `@nestjs/platform-fastify`, `undici`, `fastq`, `brace-expansion`, `@fastify/proxy-addr`, `ajv/fast-uri`), 1 package installed but not in the lock, 3 locked packages missing;
- contracts: `zod` missing;
- FE: `@axe-core/playwright` and `axe-core` missing (this is the known base cause of the 2 failing FE files).

The host also drifts: Node v20.20.2 against `>=22.12 <23`, and python3 3.10.12 against the 3.12.14 image pin. Playwright is PASS (digest `sha256:dcc5531e…`).

With `--allow-drift --accept-link-mismatch` the bootstrap reaches rc 0, `pins=PASS_WITH_ACCEPTED_LINK_MISMATCH`, and every differing entry is listed in the record. The checkout is clean; the only untracked paths are the 4 node_modules links.

**Lanes.** `lanes.sh ~/a4lanes/clean --lane fast --out ~/a4lanes/clean_out` gives `lanes=PASS`. Every lane is SAME_AS_BASELINE:

| Lane | Result | Failure set |
|---|---|---|
| contracts | 1148 passed | ∅ |
| control-api tsc | 0 errors | ∅ |
| FE vitest | 5839 passed / 3 pending | the 2 axe files |
| FE tsc | 8 error lines | 4 pairs |
| e2e tsc | 3 errors | qe-p14-worker-result, qe-p15-load, qe-w5-walkthrough-recheck |

These numbers match the lead baseline exactly. The first clean run found a real gap: the bootstrap did not link the roadmap frontend's node_modules, which `@/*` in the FE tsconfig needs, so FE tsc showed 34 new pairs. Fixed in `f689f9e5`.

That first run also showed the known **F69** flake: `src/research/workspaceRoutes.test.tsx` failed once ("expected null not to be null", line 128) and passed on the rerun.

The db_worker lane was **not** rerun on the clean checkout: this packet changes no control-api file (lead note). It was run once on `~/a4lanes/E` while writing the baseline: 3762 passed / 20 skipped / 1 todo, plus 1 failure (see §4).

**Dry-run.** `closing_run.sh --help` prints usage. The `--dry-run` with `AI_NATIVE_CELL_CHECKOUT=~/a4lanes/clean` exits rc 0 with "refusal checks: none" and plan `spec_files=184 new=0 excluded=2`. That is 185 spec runs, the same number of invocations as `cellrun_a3w4` (2 + 2 + 168 + 8 slots + 2 off + 2 walk + 1 counts). Nothing was started, built or written.

Head of the dry-run output:
```text
closing_run DRY RUN (nothing is started, built, written or changed)
candidate=404d5f0c76e520650be3e11c61f3342eac63b71a lane=all provider_mode=TEST_ADAPTER cell_id=ai-native-cell integration_target=null
checkout=…/a4lanes/clean work_dir(git archive target)=…/s12cell/src cell_home=…/.config/ai-native-cell suite=…/a4lanes/E/…/cell
bootstrap_record=…/clean/.git/ai-native-bootstrap.json verdict=PASS_WITH_ACCEPTED_LINK_MISMATCH
images to build (cell.sh build, from the archive of 404d5f0c76e5): control-api-migrate portal-api portal-web roadmap-task-board-api, then control-api …
plan: spec_files=184 new=0  excluded=qe-a3w2e-diagnostic-qualification,qe-p13-provider-off
refusal checks: none
      step  lanes fast · lanes db_worker · reset test · sandbox_probe
   1  spec  head  qe-t003-cell-smoke … 185 spec last qe-p30d-cell-counts · br110 · ops_check ×3 · leak_scan · runbook_check
```
A short sha combined with LIVE gives "WOULD REFUSE" for both (and for the head mismatch), exit 1.

**Review pack.** Run on a copy of `receipts/74e9957297d0` (3.2 G) in `~/a4lanes/pack_test` (mode 700): rc 0 in 17 min 29 s.
- Pack contents: 941 files (291 shareable copies, 304 re-redacted traces, 335 screenshots, 304 attempts indexed), 0 refused, 1 left out (`smoke/research-smoke-ON.json`, which stays in the raw layer).
- Shape scan: clean. `leak_scan --dir` checked 10 secret values across 943 sources: 0 hits.
- `~/a4lanes/pack_test` and its log were **deleted** afterwards. No receipt copy was made anywhere else; local tests use synthetic files only.

**Manifest.**
- `closing_manifest.py --refs SP/a3/refs3.json --receipts SP/a3/r4 --check`: rc 0. It notes "CLOSING_MANIFEST.json is v1, checked through v1".
- `python3 -I -m unittest discover -s upgrade/ai_native_loop/implementation/tools/tests`: 26 tests OK. Local run on the Mac; it needs no node_modules.

## 3. Manifest v2 (`ai-native.closing-manifest.v2`)

- Every v1 field is kept, plus the A4 §11 blocks `source`, `review`, `runtime`, `qualification`, `handoff`, with exactly the field names of §11.
- Typed fields come from the refs block of the same name, or from `--run-identity` (`source.tested_checkout_sha`, `runtime.cell_id`, `runtime.provider_mode`). If refs and run identity disagree, it is an error.
- Rules: every `*_sha` must be 40-hex. A null needs a reason under `not_applicable["<block>.<field>"]`. `merge_authorized_by_this_handoff` must be false. `provider_mode` must be OFF or TEST_ADAPTER. `live_provider_status` must be NOT_RUN. An unknown field is an error, and so is a derived field typed in the refs.

Derived fields:
- **`passed_positive_cases` / `passed_refusal_cases` / `ambiguous_cases`** come from the PASS receipts' `assertions`, with setup lines dropped:
  - a receipt is a **refusal** case when every assertion matches REFUSAL and none matches POSITIVE;
  - it is **ambiguous** when every assertion matches REFUSAL but some also match POSITIVE, when there are no assertions, or when the receipt is cited only as a matrix `denied_actor_test_refs` but reads positive;
  - otherwise it is **positive**.
  - Ambiguous cases are counted in neither list.
- **`missing_clauses`** come from the receipts (`status` not PASS, `blocked_by`, `limitation`) and from the matrix (`missing_clause`).
- **`failed_attempt_refs`** are the `(failed:` refs; skipped refs are not included.
- **`remaining_non_provider_debt`** collects:
  - matrix rows not PASS, except PROVIDER_PENDING and DECISION_RECORDED (those are counted under `excluded_from_debt`);
  - QE-T rows that are BLOCKED / NOT_RUN / PARTIAL / FAIL;
  - open F-findings: the disposition starts with open / partial / partly / request / narrowed, or says "stays open" / "BLOCKED" / "open:";
  - receipts that are not PASS.
  - `debt_scan` records the source digests and the rows scanned, so an empty list is a scan result. `explicit_bobby_transfers` marks rows `transferred_to`; a transfer naming a row that is not open is an error.

On closing 4 (diagnostic only, v2 refs not typed yet):
- Cases: 279 positive, 4 refusal (P22B-preferences-400, P22B-retry-failed-turn, P23-retry-refused, P30e-analysis-off), 7 ambiguous (A3A-cutoff-values, A3W2B-F10b-refused-orders, P19B-gateway-errors, P19C-plan-superseded, P19C-register-stage-after, P22B-tool-flag-off, QF-W4-unknown-session-neutral).
- Also derived: 294 missing clauses and 22 failed attempts.
- Debt, 19 rows: QE-T101, QE-T105, QE-P29-legacy-tab, and F12 F20 F25 F30 F35 F41 F48 F56 F57 F58 F63 F69 F70 F71 F77 F78.
- 9 ambiguous findings, listed for a person to decide: F3 F5 F10 F11 F15 F21 F27 F33 F64.

The lead types the v2 refs at closing 5.

Tests (16): v1 keys kept; short sha refused; null needs a reason; derived field typed by hand refused; merge / LIVE / live status guarded; unknown field refused; run identity fills and conflicts; receipts required; positive / refusal / ambiguous / setup / denied-only cases; missing clauses and failed attempts; empty debt comes with the scan; open rows, findings and transfers; transfer of a row that is not open; missing report; `--check` reads v1 through v1 and then v2 once written; same bytes for the same inputs.

## 4. Discrepancies vs the request

1. **The `--link-from` gate fails as written.** The shared node_modules do not match 404d5f0c's lock (§2). I added the named flag `--accept-link-mismatch` rather than weakening the check. Lane results on a linked tree are results on that install, and the record says so. The cell images themselves `npm ci` from the lock in their own build. A true `npm ci` clean checkout was not run (network, about 2 GB; and it would no longer reproduce the baseline, because `axe-core` would then be present).
2. **The host does not meet the declared pins** (Node 22, Python 3.12). Recorded as DRIFT, accepted only with `--allow-drift`. Whether Node 22 is installed on the host or the lanes run in a container is a lead/Bobby decision.
3. **The baseline was edited by hand for two single-test timing failures** seen in the run that wrote it:
   - `src/research/executeRoute.seq.test.tsx`: "expected '720' to be '721'"; it passes 5/5 when run alone;
   - `test/ai-native-a3d.db.spec.ts` U-R1: OUTCOME_UNKNOWN past the TTL, under load from other packets' lanes.
   Both are excluded from the base failures because the lead's baseline counts (5 839 FE / 3 763 DB passed) do not contain them; the reason is in the baseline's `note`. They are not marked flaky-allowed: if they recur, they gate. Another known flake, F69 (`workspaceRoutes.test.tsx`), appeared once in the clean run.
4. **"Spec list derived (no hand list)":** the set comes from the glob. `closing_order.json` holds only positions (the cellrun order), plus the slots as data and the excluded specs with reasons. I chose this over alphabetical order because closing 4 has hidden order dependencies (J05 → P14 readers, P15 gateway-lanes → P19D/P29C readers, P20 seed first, restarts last).
5. **`/tmp/br110_drill.sh` and `reset_p15.sh` were host-only too.** BR-110 is now `cell/br110_drill.sh`; the reset steps are inside `closing_run.sh` (`reset_cell`).
6. **db_worker scope:** only the control-api DB lane. The Portal Python worker tests have no venv on the host (`~/awesome-primus-portal/apps/portal/backend/.venv` is absent), so they are not part of `lanes.sh`.

## 5. Open items (missing clause)

- **The real closing has not been run with `closing_run.sh`** (as of this as-built; the lead's first real run, closing 5 on ef21fd61, stopped at the reset: the runner's `umask 077` made the exported tree 0600 / 0700 and the rootless containers could not read their bind mounts — fixed in 383d1e22 with `umask 022`, DX-483). The reset, slot, flag-off, retry and identity paths are proven only by dry-run and unit tests, not on the cell. Closing 5 (lead) is their first real run.
- **`qe-p13-provider-off` is excluded** because closing 4 did not run it. Should it join the adapter-off slot? Lead decision. `qe-a3w2e-diagnostic-qualification` is excluded as native-provider only.
- **`--integration-target-sha` needs a candidate that already contains the target** (an integration commit) and a `--full-history` bootstrap. It is not exercised on a real pair.
- **The CI proposal is unvalidated:** no actionlint run, and `--remote` uses the https URL, so a private-repo fetch needs runner auth (Bobby).
- **`stability_burst.sh` (post3) is not part of the closing plan**, same as closing 4.
- **Scope manifest:** the new files are all under `upgrade/ai_native_loop/implementation/{cell,tools}/`. No deletions. The lead adds scope entries if the guard needs them.
