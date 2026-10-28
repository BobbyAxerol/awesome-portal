# START_RECEIPT — AI Native Loop implementation (V1.1)

status: **READY** · prepared 2026-10-19 by thanhvuong · baseline received 2026-10-22 (Bobby via Vuong) · bootstrap run on the server workspace 2026-10-22: branch `feat/ai-native/anx-00-01-thanhvuong` exists from `7818d563`, 15 commits `15c1d128..f7a5f592` (ANX-00 docs, pack import, ANX-01 code), scope guard PASS on the committed range.

S2 wave 1 (ANX-02 readers, receipts, lexical index, evaluation cases, 2026-10-23): patch `patches/s2w1-over-bb6d3165.patch` (sha256-16 `a54b6c232494c0e0`, 37 files) over `bb6d3165`, landing on the server as 5 commits from `commit_plan_s2.py`; commits `fa42f8b7..d309ef36` (5) on the server, guard 52 rows PASS, pushed 2026-10-23; status stays READY.

S2 wave 2 (ANX-02 profile records, exposure ledger, screen 05, migrations renumbered to 145/146/147 by DX-87, 2026-10-23): patch `patches/s2w2-over-ae463ed0.patch` (sha256-16 `a534d626750d142d`, 53 files (amended 2026-10-23, PV6)) over `ae463ed0`, 6 commits from `commit_plan_s2w2.py`, commits `ea9700be..f78ab7d3` (6) + `02d0f178` (SHA record) on the server, pushed 2026-10-23, guard over the range 64 rows PASS; (amended 2026-10-23, PV6) server DB lane PASS on the server test cell, 11 files, 245 passed, 0 skipped; PV6 browser round over a stub API PASS in rounds 2 and 3, findings `5a67c0fe83f6fe65` / `1ee59a660662e4d9`; scope guard 53 rows, 0 FAIL; status stays READY.

S3 wave 1 (ANX-03 market context, analysis jobs, governor, Python worker, 2026-10-23): patch `patches/s3w1-over-f17ab8e4.patch` (sha256-16 `8847db0e6ec90b27`, 90 files) over `f17ab8e4`, 5 commits from `commit_plan_s3w1.py`, commits `cf298d2a..4a8980e6` (5) pushed 2026-10-23, guard 99 rows PASS; Mac lane 269 passed / 19 skipped, server DB lane 13 files 288 passed 0 skipped, worker unittest 83 on four Pythons, scope guard 90 rows PASS; screen 02 Path B is wave 2; status stays READY.

S3 wave 2 (ANX-03 read model enforcement / rendered code / PLOT_SPEC, screen 02 Write Indicator Path B, 2026-10-23): patch `patches/s3w2-over-4010ed90.patch` (sha256-16 `aba61486453d1530`, 33 files) over `4010ed90`, 5 commits from `commit_plan_s3w2.py`, commits `17dc85a7..c2f91cf5` (5) pushed 2026-10-23, guard over the range 41 rows PASS; server DB lane 13 files 292 passed 0 skipped, frontend 15 files 240 passed, contracts 516 files match, scope guard 33 rows PASS; PV7 browser rounds 1–3 over a stub API; status stays READY.

S4 wave 1 (ANX-04 drafts, previews, authoring, preview sandbox, ChartAdapter, 2026-10-23): patch `patches/s4w1-over-5342fed6.patch` (sha256-16 `8fbee17e953dd5c5`, 109 files) over `5342fed6` + DX-134, 7 commits from `commit_plan_s4w1.py`, commits `deeddf49..e758a1b9` pushed 2026-10-23, guard over the range 117 rows PASS; server DB lane 17 files 358 passed 0 skipped, worker suites Ran 83 / Ran 52 on python3 and 3.10, frontend 257, contracts 516 match, scope guard 109 rows PASS; status stays READY.

S4 wave 2 (ANX-04 screen 02 Path A, screen 03 Refine, 2026-10-23): patch `patches/s4w2-over-a8494f10.patch` (sha256-16 `488f3a556182f245`, 29 files) over `a8494f10`, 4 commits from `commit_plan_s4w2.py`, commits `35247ee3..f889f3c5` pushed 2026-10-23, guard over the range 36 rows PASS; frontend 21 files 333 passed on the Mac and the server, scope guard 29 rows PASS; PV8 browser rounds 1–3 over a stub API; status stays READY.

S5 (ANX-05 experiments, plans, one approval per exact plan, synchronous dispatch, reconcile, screen 04 Verify, 2026-10-23): patch `patches/s5-over-39d139b6.patch` (sha256-16 `10c56f83e77a4af5`, 71 files) over `39d139b6`, 6 commits from `commit_plan_s5.py`, commits `f7f6ff6f..2296492f` (6), guard over the range 78 rows PASS; server DB lane 21 files 452 passed 0 skipped, worker suites Ran 83 / Ran 52, frontend 355, contracts 516 match, scope guard 71 rows PASS; PV9 browser rounds over a stub API; ANX-05 exit gate NOT_MET pending BR-66 (dev cell); status stays READY.

S6 (ANX-06 mini batch: compiler, exact reuse, pacing, Run the rest, pause / resume, revoke, cancel, screen 04 batch, 2026-10-23): patch `patches/s6-over-01da24d0.patch` (sha256-16 `e8013442d998ba78`, 76 files) over `01da24d0`, 6 commits from `commit_plan_s6.py`, commits `ea810cad..d3e2d9e2` (6), guard over the range 83 rows PASS; server DB lane 25 files 519 passed 0 skipped, frontend 372, contracts 516 match, scope guard 76 rows PASS; PV10 browser round over a stub API; ANX-06 exit gate NOT_MET pending BR-66; status stays READY.

S7 (ANX-07 readout / lineage: reviews, decisions, lineage, packs, compaction, capsules, screens 05 / 06, 2026-10-23): patch `patches/s7-over-80107131.patch` (sha256-16 `8e8feee65793fe07`, 112 files) over `80107131`, 6 commits from `commit_plan_s7.py`, commits `bfaf943d..6ee11aaa` (6), guard over the range 119 rows PASS; server DB lane 31 files 598 passed 0 DB skipped, frontend 420, contracts 516 match, scope guard 112 rows PASS; PV11 browser rounds over a stub API; ANX-07 exit gate NOT_MET pending BR-04 / BR-10; status stays READY.

S8 (ANX-08 provider consumer: boundary, consent, materializer, usage v2, benchmark, provider UI, 2026-10-23): patch `patches/s8-over-a5f1fe97.patch` (sha256-16 `a7d6da89f1a4a9a0`, 119 files) over `a5f1fe97`, 6 commits from `commit_plan_s8.py`, commits `aa7d8414..3ea1b8fd` (6), guard over the range 128 rows PASS; server DB lane 39 files 779 passed 0 DB skipped, frontend 449, contracts 516 match, scope guard 119 rows PASS; PV12 browser rounds over a stub API; consumer complete, ANX-08 exit gate NOT_MET (Bobby's bridge absent, BR-10 / BR-95…104); status stays READY.

```yaml
schema_version: ai_native.start_receipt.v1
status: READY
owner: bobby
implementer: thanhvuong
repository_url: git@github.com:PrimusSparkQuant/awesome-primus-portal.git
remote: primus-origin
workspace: <server checkout>   # server contributor checkout (uid thanhvuong), currently on feat/gap_frontend_thanhvuong c259d06b, clean
approved_remote_ref: primus-origin/docs/research-loop-plan   # Bobby, 2026-10-22 (via Vuong)
base_commit_sha: 7818d5631e0da37563bca5715fd46d40b66ef1de    # head of that ref on 2026-10-22; NOT an ancestor of primus-origin/dev → Bobby's exception baseline (BR-00 ANSWERED)
baseline_exception: "docs/research-loop-plan carries the Research Loop code that dev does not; Bobby chose it as the base. Integration into dev is Bobby's merge decision."
integration_target: dev
implementation_branch: feat/ai-native/anx-00-01-thanhvuong
approved_hifi: v5.0-P4
hifi_bundle_sha256_16: 9f8aef86a269849c          # AI-Native-Loop-hifi-v5.0-P4-bundle.zip, 1,385,271 B
numbered_flow_bundle: v5.0-P4
numbered_bundle_sha256_16: 4a3a1d0f865d9b2d      # AI-Native-Loop-danh-so-v5.0-P4.zip, 26,262,156 B
handoff_v11_sha256_16: 6697a2bb57e766b5          # AI_NATIVE_LOOP_THANHVUONG_NEXT_ACTION_HANDOFF_V1_1_VI.md
guide_v11_sha256_16: be754e69b7a53935
upstream_contract_snapshot_ref: 7818d5631e0da37563bca5715fd46d40b66ef1de   # inventory re-diffed 2026-10-22 from the pre-baseline read d3d99f26 (541 commits apart)
pre_baseline_snapshot: d3d99f26e531c0003415797b932cf2377215a478
mac_baseline_debt: "On a case-insensitive filesystem (macOS) a pristine 7818d563 shows 22 tsc errors and 19 failing frontend test files (research/* import casing dataDeclaration vs DataDeclaration, execution/* realtime); identical with and without the ANX-01 patch; none in ai-native; src/styles/tokens.test.ts passes 26/26 (DX-27 closed, DX-58)."
scope_manifest_ref: upgrade/ai_native_loop/implementation/scope/SCOPE_MANIFEST.yaml (PROPOSED; placed under scope/ by bootstrap.sh)
dev_environment_ref: NOT_GRANTED   # BR-04: server test cell 127.0.0.1:55432 (portal_control) is used for DB specs; no cell with a readable QuantBT run for thanhvuong yet (grant G1–G7 open since FG-07)
```

## Observations recorded before the baseline (facts, not decisions)

| Observation | Evidence (2026-10-19) |
|---|---|
| `primus-origin/dev` has no `apps/control-api/src/research` and no `upgrade/research_loop` | `git ls-tree origin/dev apps/control-api/src/` on the Mac mirror; `research_dirs_on_dev=0` on the server |
| The Research Loop (Backtest Loop) lives on `docs/research-loop-plan` (`d3d99f26`) and feature branches | `git ls-remote`, `git ls-tree origin/docs/research-loop-plan` |
| `docs/research-loop-plan` is not an ancestor of `dev` | `git merge-base --is-ancestor` → NOT in dev |
| No `ai-native` branch or new SHA on `primus-origin` | `git ls-remote --heads` (server + Mac) |
| Hi-fi pack branch `docs/ai-native-loop-hifi` (`ae3977b`) exists only on the Mac, from `main` `3344aa8` | VD-V50-X-12 |

## Facts recorded when the baseline arrived (2026-10-22, Mac mirror, read-only)

| Fact | Evidence |
|---|---|
| `7818d563` exists and is the head of `origin/docs/research-loop-plan` | `git cat-file -t` → commit; `git rev-parse origin/docs/research-loop-plan` → same SHA |
| Not an ancestor of `dev` | `git merge-base --is-ancestor 7818d563 origin/dev` → no |
| `d3d99f26` is an ancestor of `7818d563`; 541 commits, 3 582 files between them | `git log --oneline d3d99f26..7818d563 \| wc -l`; `git diff --stat` |
| No `ai-native` file exists upstream | `git grep -il "ai[-_]native" 7818d563 -- apps packages` → none |
| The hi-fi pack is not on the branch (`upgrade/ai_native_loop/` holds only the positioning guide and `examples/`) | `git ls-tree 7818d563 upgrade/ai_native_loop` |
| ANX-01 patch re-applied: 3 context conflicts resolved by hand, single patch applies clean on a pristine checkout | `patches/anx01-tracked-7818d563.patch`, `git apply --check` |
| Verification on `7818d563` + patch | control-api build 0 errors, ai-native specs 73 pass / 6 DB skipped; contracts 1 147 pass, `snapshot.py --check` 516 files; frontend ai-native 114 pass, `r2Ledger.test.ts` 22 pass; bridge fixtures 19/19 |

## Bootstrap procedure for day N (`bootstrap.sh` is the runnable form; run on the server 2026-10-22, log kept outside the repo)

```bash
# on the server workspace, as thanhvuong
set -euo pipefail
BOBBY_BASE_SHA=7818d5631e0da37563bca5715fd46d40b66ef1de
BOBBY_BASE_REF=primus-origin/docs/research-loop-plan
cd ~/awesome-primus-portal
test -z "$(git status --short)" || { echo 'worktree not clean'; exit 1; }
git remote get-url primus-origin
git fetch primus-origin --prune
BASE="$(git rev-parse --verify "${BOBBY_BASE_SHA}^{commit}")"
[ "$BASE" = "$BOBBY_BASE_SHA" ] || { echo 'use the full SHA'; exit 1; }
git merge-base --is-ancestor "$BASE" "$BOBBY_BASE_REF" || { echo 'ref does not contain the SHA'; exit 1; }
git merge-base --is-ancestor "$BASE" primus-origin/dev || echo 'WARNING: baseline not in dev — expected: Bobby wrote this exception on 2026-10-22 (BR-00)'
git switch -c feat/ai-native/anx-00-01-thanhvuong "$BASE"
git status --short --branch; git rev-parse HEAD
./scripts/verify-contributor-workspace.sh
```
Then: copy `tmp/ai-native-impl/*` into `upgrade/ai_native_loop/implementation/`, set this receipt to `READY`, run `scope_check.py`, commit `docs(ai-native): ANX-00 start receipt and scope manifest`.

S8 correction (appended 2026-10-24, S9-D1): the S8 line above reads frontend 449 and scope guard 119 rows; the S8 receipts are frontend 450 passed and scope guard 128 rows (`phase-reports/ANX-08.md:8`, `:19`).

S9 (ANX-09 qualification core, operations and hand-off: load harness, regression, flag-off / rollback / upgrade, browser lane, ANX-09 fixes, acceptance matrix, runbook, compatibility matrix, hand-off, 2026-10-23…): patch `patches/s9-over-7fa9910b.patch` (sha256-16 `156a1f3a9093079f`) over `7fa9910b`, commits from `commit_plan_s9.py` `4a6c690d`, `d7bed090`, `889785e5`, `299d8a55` + SHA record (DX-283), scope guard over the whole S9 delta 73 rows 0 failed, R1 over `7818d563..7fa9910b` 588 rows 0 FAIL and the S9-Q2 delta 3 rows 0 FAIL (Mac); lanes L1 24 runs 9 / 9 invariants `PASS · fixture` (Mac, test-DB load NOT_RUN · BR-111), Q2 R1…R10 Mac receipts in `implementation/evidence/lanes/`, server R2 470 files 4 failed outside AI Native (classified), AI Native DB lane 46 / 1 files 848 passed, R6 / R7 19 passed (server, Node 20), F12-B BR-29 / BR-32 / F5-36 / BR-58 / F12-L1-01 fixed, F12-A F12-A1-1…7 / F12-Q2-1 / F11-01 fixed, final FE Mac 30 files 504 passed (server Node v20.20.2 final server count 30 files / 504 passed, twice (server Node v20.20.2, 2026-10-24, same code as the commit tree)), final A1 strict lane 71 / 71 `PASS · fixture` (Mac, system Chrome), PV13 rounds 1 and 2 done, every T-owned P1 fixed; module layer complete, accepted candidate, ANX-09 exit gate NOT_MET until milestone C (no real model BR-10, no real QuantBT run BR-04 / BR-66); status stays READY.

S10 (thanhvuong-owned closeout after plan v2: live state and control, memory / exposure / profile, worker / samples / reads, frontend, 2026-10-24): patch `patches/s10-over-aa9a9939.patch` (sha256-16 `124115081622bc79`) over `aa9a9939`, commits from `commit_plan_s10.py` `e3761a52`, `07276f27`, `1e79f663`, `cb18b26d`, `b41fb199` + SHA record; scope guard over the full S10 delta 156 rows PASS (Mac); migrations 157 `ai-native-live-state-v1`, 158 `ai-native-memory-v2` (159 unused); no new flag; R2 ledger 329 → 334 routes; contracts snapshot 516 → 631 (DX-298); Mac lanes control-api AI Native 846 passed / 101 skipped / 1 todo (before A1), FE 32 files 546 passed, contracts 1 147, strict A1 lane 79 / 79 `PASS · fixture`; server AI Native DB lane 934 passed / 13 skipped / 1 todo, FE 548 ×2 (Node v20.20.2), contracts 1 147 / snapshot 631, worker 94 + 56 OK; PV14 131 steps 124 PASS, F13-02 / F13-03 fixed by the lead, F13-04 / F13-05 PASS; gaps closed BR-26, BR-27 (in scope), BR-30, BR-31, BR-33, BR-40, BR-42, BR-43, BR-44, BR-68, BR-78, BR-84, BR-94; new BR-113…BR-116 (codex); follow-ups F14 (`F14_TODO.md`); report `phase-reports/S10_CLOSEOUT.md`; module layer complete, accepted candidate, ANX-09 core gate still waits for milestone C.

S11 (addendum V1.1-A1, complete everything except the provider, CL-01…CL-08 and the wave-5 audit fixes, 2026-10-25): approved base `7818d5631e0da37563bca5715fd46d40b66ef1de` (BR-00); S11 start `5939a3a5f654b54763207bcfa9b95c3cd8dd161c` (S10 SHA record, pushed); waves 1–4 code head `cb9577f9995f7eb4d91663835aef0eed89ed5911`, docs `2de007c4` (S11-20), `b621d17e` (S11-21, read by the wave-5 audits); wave 5 (K1, K2, K3, F2, K4) and the S11-D3 docs: code head `322f13085b1aa6bb37368382c086c061f2966936`, hand-off head `6b1173e4d9d7b2fbb5b22a23f131f5ac7d874915` (full SHAs per commit in `COMMIT_PLAN.md` "S11"); commits from `commit_plan_s11w1.py` … `commit_plan_s11w5.py` (in `implementation/`); no sprint patch (merged trees); migrations 159–164, 166, 167, 169, 170 (165, 168 unused); flags `FEATURE_AI_NATIVE_BRANCHES`, `FEATURE_AI_NATIVE_CAPSULE_IMPORT`; settings `AI_NATIVE_CAPSULE_RETENTION_MS`, `AI_NATIVE_INTERACTION_TTL_MS`; R2 ledger 334 → 351 (351); contracts snapshot 631 → 657 before K4 (658); flag-off gated routes 98; full-range guard 1 064 rows / 14 expected FAIL at the code head `322f1308`; lanes in `phase-reports/S11_CLOSEOUT.md` §3 and the lane receipts `evidence/lanes/s11-ca23/`, `evidence/lanes/s11-final/`. Not merged to `dev` / `main` (DX-308).

S12 (V1.1-A2 real E2E qualification, 2026-10-28): start HEAD `adaa3b42fcc8f107c78241710679a827c22c183c` (remote branch HEAD read at the same time, clean); approved base unchanged `7818d5631e0da37563bca5715fd46d40b66ef1de`; receipt `REAL_E2E_BASELINE_RECEIPT.md`.
