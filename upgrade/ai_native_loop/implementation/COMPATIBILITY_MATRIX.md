# COMPATIBILITY_MATRIX · AI Native Loop V1.1 (DX-276; handoff H:1323, H:1483; guide G:1896-1916; addendum A: §10.1)

status: S11 · S11-D2 · 2026-10-25 (S9-D1 final pass 2 2026-10-24; wave 1 skeleton 2026-10-23) · BASELINE_RECEIVED 7818d563 · code locators relative to the wave-5 merged tree (K1 + K2 + K3 + F2 + K4 over `b621d17e`; amended by S11-D3); waves 1–4 code head `cb9577f9995f7eb4d91663835aef0eed89ed5911`, docs `2de007c4` (S11-20), `b621d17e` (S11-21); wave 5 code head `322f13085b1aa6bb37368382c086c061f2966936`, hand-off docs head `6b1173e4d9d7b2fbb5b22a23f131f5ac7d874915` (S11-26; branch head after S11 = the S11-27 SHA record). Every cell is filled from its receipt: S9 `phase-reports/ANX-09.md` §2, S10 `phase-reports/S10_CLOSEOUT.md` §3, S11 `phase-reports/S11_CLOSEOUT.md` §3, `phase-reports/S11_CA23_RESULT.md` and the S11 as-built notes with their lead audits. Endpoint-level compatibility lives in `INTEGRATION_MATRIX.md` and is linked, not copied (H:1326). Flags, settings, enable and rollback order: `ACCEPTANCE_AND_RUNBOOK.md` §2-§4. Lanes are reported apart, never summed (A: §10.1, DX-306).

Cell vocabulary: `TESTED · fixture` (memory store, fixture or scripted runtime), `TESTED · test DB` (PostgreSQL test cell 127.0.0.1:55432, disposable database per run), `PASS · test adapter` (scripted model events through the real gateway, services and stores, S11-C2), `UNTESTED`, `REFUSED_AT_BOOT`, `NOT_AVAILABLE` (the runtime does not exist yet, with its gap), `PENDING · <lane>`. A test adapter is never a real provider (H:1239, H:1510, A: §10.3).

## (a) Runtimes

| Axis | Mode | State | Evidence |
|---|---|---|---|
| Bridge | UNAVAILABLE (flags on, no bridge bound) | TESTED · fixture | `apps/control-api/test/ai-native-gateway.spec.ts::fails typed with PROVIDER_UNAVAILABLE when no bridge is configured` |
| Bridge | FIXTURE (`FEATURE_AI_NATIVE_FIXTURE_BRIDGE`) | TESTED · fixture, TESTED · test DB | server lane `phase-reports/ANX-08.md:16`; 20 transcripts through the boundary and the real gateway `:21` |
| Bridge | SCRIPTED (test only, `ai-native-bridge-conformance.harness.ts`) | TESTED · fixture | conformance lane `fixture` PASS `phase-reports/ANX-08.md:21`; L1 latency profile `scripted_latency.v1`: TESTED · fixture in the STREAM and MIX runs (`implementation/evidence/load/`); STREAM N=20 TTFT p50 6 642.19 ms after F12-L1-01 |
| Bridge | test adapter (S11-C2, `AN/provider/conformance/`) → `ValidatingBridge` → real gateway | `PASS · test adapter` on the memory stores (S01…S15 + O1…O3); repository stores TESTED · test DB in the server lane | `ai-native-s11-c2.spec.ts` (43); `ai-native-s11-e1.db.spec.ts` (server lane only); smoke runner `PASS 18 · FAIL 0 · NOT_RUN 0` (16 `PASS · test adapter`, S02 and S13 `PASS · fixture` after S11-K2); live checks L1…L4 `PASS · test adapter` with `AI_NATIVE_SMOKE_LIVE_CHECKS=all` (PASS 22, S11-K3) |
| Bridge | REAL adapter (Bobby) | NOT_AVAILABLE · BR-10, BR-96, BR-102 | `phase-reports/ANX-08.md:3`, `:38`; smoke runner bridge lane without a module `PASS 0 · FAIL 0 · NOT_RUN 22`, exit 3 (S11-K3); `PROVIDER_INTEGRATION_KIT.md` |
| Bridge | `_PROVIDER_ADAPTER` on, no adapter registered | TESTED · fixture (typed absence, never a 500) | `ai-native-provider.spec.ts::names the absence instead of failing: adapter not registered, contract incompatible, not connected, bridge unavailable` |
| Bridge | `_PROVIDER_ADAPTER` + `_FIXTURE_BRIDGE` | REFUSED_AT_BOOT `AI_NATIVE_BRIDGE_CONFLICT` | `config.ts:648-650` (after the S11-K2 setting); `ai-native-provider.spec.ts::defaults every S8 setting off or empty; refuses the adapter with the fixture bridge or without the provider flag`; `ai-native-flag-off.spec.ts::refuses the two adapter boots of config.ts:634-638 and boots the adapter with the provider on and the fixture bridge off` (title cites the S9 lines) |
| Bridge | `_PROVIDER_ADAPTER` without `_PROVIDER` | REFUSED_AT_BOOT | `config.ts:651-653`; same tests |
| Run admission | FIXTURE (`FEATURE_AI_NATIVE_FIXTURE_RUNS`, canonical contracts fixtures labelled FIXTURE) | TESTED · fixture, TESTED · test DB | `phase-reports/ANX-05.md:16`; PV9 `:27-28` |
| Run admission | scripted run authority (tests) | TESTED · fixture, TESTED · test DB | VS-C memory store `phase-reports/ANX-06.md:22`, PostgreSQL `:16`; S11-B5 continuation `ai-native-s11-b5.spec.ts` (22), `ai-native-s11-b5.db.spec.ts` (4, server lane) |
| Run admission | REAL binding against stubbed upstream services | TESTED · fixture | S5 / S6 lanes, `phase-reports/ANX-05.md:3`; S11-C3 routes 10–15 over HTTP with a real session in process (`ai-native-s11-c3-boots.spec.ts`, F9-04 characterization) |
| Run admission | REAL on a dev cell | NOT_AVAILABLE · BR-66, BR-04 | ledger ANX-05, ANX-06; dev-cell smoke NOT_READY (READY 3 · MISSING_SERVICE 1 · MISSING_FLAG 23 · MISSING_PERMISSION 1 · NOT_REACHABLE 5); journey B 1 / 0 / 7 (PASS / FAIL / BLOCKED) |
| Evidence readers | FIXTURE (`FEATURE_AI_NATIVE_FIXTURE_EVIDENCE`) | TESTED · fixture | `phase-reports/ANX-02.md:97`, `:108`; S11-C4 consumer fixtures with a provenance manifest (17 proven missing upstream, BR-25 / BR-69 / BR-77 PROPOSAL) |
| Evidence readers | REAL against stubbed research services | TESTED · fixture | `ACCEPTANCE_UPDATE_ANX02.md` (REAL reader tests); S11-E1 evidence cache on REAL reads with context v1 (`ai-native-s11-e1.spec.ts`) |
| Evidence readers | REAL on a dev cell with a readable run | NOT_AVAILABLE · BR-04, BR-66 | `phase-reports/ANX-02.md:110` |
| Analysis | local subprocess runner (`FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER`), real Python on fixture bars | TESTED · fixture (Mac 3.13 / 3.12 / 3.9.6, server 3.10.12) | `phase-reports/ANX-03.md:158-162` |
| Analysis | file staging transport `FILE_STAGING` (S11-B3: shared `AI_NATIVE_ARTIFACT_ROOT`, `transport_worker.py`, heartbeat) | TESTED · fixture (one real end-to-end job on the Mac) | `ai-native-s11-b3.spec.ts` BR-36 (5); worker `runtime_worker/` transport (8); `ai-native-flag-off.spec.ts::binds the unavailable transport with the analysis and preview flags off even with an artifact root; the file transport only with one of them on` |
| Analysis | deployment service (compose `ai-native-worker`, worker image) | NOT_AVAILABLE · BR-36 (P1), BR-47 (P2), PROPOSAL | `phase-reports/ANX-03.md:167`; `UPSTREAM_PROPOSALS.md` §3 |
| Analysis | durable cancel across runners | TESTED · fixture, TESTED · test DB (one request per attempt through the repository, guards 23514 / 55000); real multi-replica NOT_AVAILABLE · F15-03, Q-ACCESS | `ai-native-s11-b3.spec.ts` F14-04, `ai-native-s11-b3.db.spec.ts` (server lane) |
| Analysis | in-process sandbox profiles (`WK/ai_native_runtime/config/sandbox.json`, `sandbox_exec.py`) | TESTED · fixture (Mac; memory cap skipped on darwin) | worker `runtime_worker/` sandbox (13) |
| Analysis | container sandbox enforcement | NOT_AVAILABLE · BR-38, BR-46, Q-ACCESS (records say `NOT_PROVEN`) | `phase-reports/ANX-03.md:209`; `UPSTREAM_PROPOSALS.md` §3 (P3) |
| Preview | local subprocess with the exact upstream loader | TESTED · fixture (one real preview on the Mac) | `phase-reports/ANX-04.md:30`; S11-B3 preview events (subject `PREVIEW`, BR-53) |
| Store | memory (tests only) | TESTED · fixture | Mac lanes, e.g. `phase-reports/ANX-08.md:24` |
| Store | PostgreSQL, migrations 145 … 170 in order (165 and 168 unused, never applied) | TESTED · test DB through 167; 169 / 170 in the wave-5 server lane (1 337 passed / 17 skipped / 1 todo, vitest exit 0) | `phase-reports/ANX-08.md:16`; S9 AI Native DB lane 848 passed; S10 934 passed with upgrade 154 → latest 6 / 6; S11 server lane wave 3 1 222 passed / 15 skipped; CA-23 step 3 flag-off + upgrade 154 → latest 40 / 40 (`839e2f02`, server); wave 4 1 241 passed / 16 skipped with `ai-native-s11-f1.db.spec.ts` and the 167 upgrade rows; wave 5 1 337 passed / 17 skipped / 1 todo, vitest exit 0 with the 169 / 170 upgrade rows (`ai-native-upgrade.db.spec.ts` regex `17[0-9]`) |
| Load | in process, memory store | TESTED · fixture (label `IN_PROCESS_FIXTURE_MEMORY`, Mac, 24 runs, 9 / 9 invariants each) | DX-267, DX-268; `phase-reports/ANX-09.md` §2 load table |
| Load | in process, test DB on the shared server; cell lane `qe-p15-load` | 8 of 8 on the test DB and the cell SLOs met on `f73fdb09` (S12-P15, DX-376…378) | S9 lead answer Q-18; A: §8 Q-18; envelope `cell/README.md` |
| Browser | system Chrome on the Mac against route stubs on 127.0.0.1:4418 | PV rounds PASS · fixture; committed lane TESTED · fixture (S9 71 / 71; S10 79 / 79; S11 wave 3 107 / 107; after S11-F1 123 / 123; S11-F2 139 / 139 `PASS · fixture` on its tree; wave-5 final 139 / 139 `PASS · fixture`; Chrome 156.0.8078.47, Playwright 1.62.1) | `phase-reports/ANX-08.md:29-30`; `implementation/evidence/browser/s9-a1/`, `s9-final/`, `s11-final/` (F15-36 CLOSED); PV13 rounds 1 and 2 (`phase-reports/ANX-09.md` §2) |
| Browser | server or CI browser | NOT_AVAILABLE · BR-109 (decided: Mac lane accepted, A: §8 Q-24) | no Chrome on the server, installs forbidden |

## (b) Flags × runtimes

One row per flag of `config.ts:212-370` (22 flags; the flag-off matrix boots 23 configurations and gates 98 mounted routes). Columns: memory store on the Mac, PostgreSQL test DB on the server, FIXTURE runtime, REAL runtime. The receipt is the server lane of the sprint that shipped the flag. Reruns: S9 AI Native DB lane after F12-B (server primus-research, Node 20, 46 / 1 files, 848 passed); S10 server lane 934 passed; S11 server lane per wave (1 050 / 1 185 / 1 222 passed; wave 4 1 241 passed / 16 skipped / 1 todo; wave 5 1 337 passed / 17 skipped / 1 todo, vitest exit 0); final frontend lane S9 Mac 30 files 504 passed, S10 server 32 files 548 ×2, S11 wave 3 636 passed ×2, wave 4 646 ×2, wave 5 673 passed ×2.

| Flag | Shipped | Memory store | Test DB | FIXTURE runtime | REAL runtime |
|---|---|---|---|---|---|
| `FEATURE_AI_NATIVE` | S1 | TESTED · fixture | TESTED · test DB (`phase-reports/ANX-01.md:164`) | TESTED | NOT_AVAILABLE · BR-10 (model) |
| `FEATURE_AI_NATIVE_FIXTURE_BRIDGE` | S1 | TESTED · fixture | TESTED · test DB | TESTED | not applicable (dev only) |
| `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE` | S1b / S2 | TESTED · fixture | TESTED · test DB (`phase-reports/ANX-02.md:108`) | TESTED | not applicable (dev only) |
| `FEATURE_AI_NATIVE_ANALYSIS` | S3 | TESTED · fixture | TESTED · test DB (`phase-reports/ANX-03.md:154`) | TESTED | NOT_AVAILABLE · BR-04 (real bars), BR-36 |
| `FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER` | S3 | TESTED · fixture | TESTED · test DB | TESTED | not applicable (dev / test cells only) |
| `FEATURE_AI_NATIVE_DRAFTS` | S4 | TESTED · fixture | TESTED · test DB (`phase-reports/ANX-04.md:23`) | TESTED | not applicable (no upstream) |
| `FEATURE_AI_NATIVE_PREVIEW` | S4 | TESTED · fixture | TESTED · test DB | TESTED | NOT_AVAILABLE · BR-50 (PROPOSAL) |
| `FEATURE_AI_NATIVE_AUTHORING` | S4 | TESTED · fixture | TESTED · test DB | TESTED | NOT_AVAILABLE · BR-04, BR-52 (real Import parse / gates / register, F7-10) |
| `FEATURE_AI_NATIVE_EXPERIMENTS` | S5 | TESTED · fixture | TESTED · test DB (`phase-reports/ANX-05.md:16`) | TESTED | NOT_AVAILABLE · BR-66 |
| `FEATURE_AI_NATIVE_DISPATCH` | S5 | TESTED · fixture | TESTED · test DB | TESTED | NOT_AVAILABLE · BR-66 (+ three research flags, §d; F8-09) |
| `FEATURE_AI_NATIVE_FIXTURE_RUNS` | S5 | TESTED · fixture | TESTED · test DB | TESTED | not applicable (dev only) |
| `FEATURE_AI_NATIVE_BATCH` | S6 | TESTED · fixture | TESTED · test DB (`phase-reports/ANX-06.md:16`) | TESTED | NOT_AVAILABLE · BR-66, BR-74 (F9-05) |
| `FEATURE_AI_NATIVE_RUN_CANCEL` | S6 | TESTED · fixture (off / on / 409 / 503 in PV10) | TESTED · test DB | not applicable (REAL only) | NOT_AVAILABLE · BR-66; enable is an owner decision |
| `FEATURE_AI_NATIVE_READOUT` | S7 | TESTED · fixture | TESTED · test DB (`phase-reports/ANX-07.md:16`) | TESTED | NOT_AVAILABLE · BR-04 (F5-12) |
| `FEATURE_AI_NATIVE_REVIEWS` | S7 | TESTED · fixture | TESTED · test DB | TESTED | NOT_AVAILABLE · BR-10, BR-82 |
| `FEATURE_AI_NATIVE_CONTEXT_V1` | S7 | TESTED · fixture | TESTED · test DB | TESTED | NOT_AVAILABLE · BR-10 (native cache receipts) |
| `FEATURE_AI_NATIVE_CAPSULES` | S7 | TESTED · fixture | TESTED · test DB | TESTED | not applicable (workspace export only) |
| `FEATURE_AI_NATIVE_PROVIDER` | S8 | TESTED · fixture; `PASS · test adapter` (S11-C2) | TESTED · test DB (`phase-reports/ANX-08.md:16`; S11 `ai-native-s11-c2.db.spec.ts`) | TESTED (test adapter) | NOT_AVAILABLE · BR-10, BR-96, BR-97 residual, BR-102 |
| `FEATURE_AI_NATIVE_PROVIDER_ADAPTER` | S8 | TESTED · fixture (typed absence, boot refusals) | TESTED · test DB | REFUSED_AT_BOOT with `_FIXTURE_BRIDGE` | NOT_AVAILABLE · BR-10 |
| `FEATURE_AI_NATIVE_USAGE_V2` | S8 | TESTED · fixture | TESTED · test DB | TESTED | NOT_AVAILABLE · BR-98 (pricing), BR-102 |
| `FEATURE_AI_NATIVE_BRANCHES` | S11 (B4) | TESTED · fixture (`ai-native-s11-b4.spec.ts` BR-85) | TESTED · test DB (`ai-native-s11-b4.db.spec.ts`, server lane at the wave-1 merge) | TESTED | not applicable (AI Native rows only) |
| `FEATURE_AI_NATIVE_CAPSULE_IMPORT` | S11 (B4) | TESTED · fixture (`ai-native-s11-b4.spec.ts` BR-83) | TESTED · test DB (same) | TESTED | not applicable (workspace import only); provider export NOT_AVAILABLE · BR-117 |

Per-flag off proof (global off and each sub-flag alone, row digests, byte-identical research reads): TESTED · fixture and TESTED · test DB (DX-271; `ai-native-flag-off.spec.ts`, `ai-native-flag-off.db.spec.ts`). Receipts: S9 R6 memory 8 / 8 (Mac) and R6 / R7 3 files 19 passed (server); S10 flag-off DB 81 routes (server); S11 CA-23 step 3 3 files 40 / 40 passed (server, fresh DB, `839e2f02`, 95 routes); at 98 routes (S11-F1) memory and DB specs passed in the wave-4 server lane (1 241 / 16 skipped); wave 5 adds no route (K1 / K2 flag-off rows appended, 1 337 passed / 17 skipped / 1 todo, vitest exit 0). Gated counts per boot (spec): `FEATURE_AI_NATIVE` 98, `_ANALYSIS` 11, `_DRAFTS` 22, `_PREVIEW` 3, `_AUTHORING` 6, `_EXPERIMENTS` 16, `_DISPATCH` 4, `_BATCH` 6, `_RUN_CANCEL` 1, `_READOUT` 16, `_REVIEWS` 2, `_CONTEXT_V1` 7, `_CAPSULES` 6, `_PROVIDER` 5, `_USAGE_V2` 2, `_BRANCHES` 2, `_CAPSULE_IMPORT` 2, the four runtime-selection flags and the adapter row 0. With every flag at its default the system is byte-identical to `5939a3a5`. With `FEATURE_AI_NATIVE_EXPERIMENTS` off the command reads are hidden, rows kept (Q2-OQ-3). With `FEATURE_AI_NATIVE_READOUT` off, ref access stays admit-all (F12-B, Q-10).

## (c) Versions

| Item | Value | Locator |
|---|---|---|
| Baseline | `7818d5631e0da37563bca5715fd46d40b66ef1de` (`primus-origin/docs/research-loop-plan`) | `START_RECEIPT.md`; BR-00 |
| Branch | `feat/ai-native/anx-00-01-thanhvuong` (primus-origin); S11 start `5939a3a5f654b54763207bcfa9b95c3cd8dd161c` (S10 SHA record, pushed, 101 commits over the baseline); S11 waves 1–3 pushed to `839e2f02`; wave 4 `6d5b18c1, a88ba494, 2025d9f2, cb9577f9` + docs `2de007c4` (S11-20) + `b621d17e` (S11-21); wave 5 code head `322f13085b1aa6bb37368382c086c061f2966936`, hand-off docs head `6b1173e4d9d7b2fbb5b22a23f131f5ac7d874915` (S11-26; branch head after S11 = the S11-27 SHA record); not merged to `dev` / `main` (DX-308) | `phase-reports/S11_CLOSEOUT.md` base / HEAD line |
| S9 commits | `4a6c690d`, `d7bed090`, `889785e5`, `299d8a55` + SHA record `aa9a9939` (DX-283) | `COMMIT_PLAN.md` S9 section (final pass) |
| S10 commits | `e3761a52`, `07276f27`, `1e79f663`, `cb18b26d`, `b41fb199` + SHA record | `COMMIT_PLAN.md` "S10"; `phase-reports/S10_CLOSEOUT.md` |
| S11 commits | wave 1 `b3a562a1..4fd147ee`, wave 2 `2601281c..ae716bbe`, wave 3 `b75dbf3a..839e2f02` (five each); wave 4 `6d5b18c1..cb9577f9` + `2de007c4`, `b621d17e`; wave 5 and S11-D3 `ac193076..322f1308` (code) + S11-26 docs + S11-27 record; full SHAs in `COMMIT_PLAN.md` | `commit_plan_s11w1.py`…`commit_plan_s11w5.py` (in `implementation/`); full SHAs in `COMMIT_PLAN.md` "S11" |
| Migrations | `1723680000145` … `1723680000170`, 24 files, additive, `up` only; S10 157 / 158; S11 159…164, 166, 167, 169 (K2 interaction expiry), 170 (K3 guards); 165 and 168 unused, never applied (167 renumbered from F1's 165 so a database already at 166 accepts it); every down section `SELECT 1`, data retained | `apps/control-api/migrations/`; `ai-native-upgrade.db.spec.ts:88-89` |
| Contracts snapshot | 658 tracked files (`file_digests`); 516 (S9) → 631 (S10, DX-298) → 637 / 646 / 646 (S11 waves 1–3) → 651 (S11-F1: 5 brief / baseline samples) → 657 (wave 5 before K4: K1 hypotheses sample, K3 five bridge fixtures) | `packages/contracts/contracts-snapshot.json`; `phase-reports/ANX-08.md:18` (516) |
| R2 ledger | `route_count` 351 (98 AI Native rows); 329 → 334 (S10) → 347 / 347 / 348 (S11 waves 1–3) → 351 (S11-F1 brief read / save, baseline comparability); wave 5 K1 / K2 / K3 / F2 add none | `upgrade/upgrade_frontend_plan_hifi/hifi_execution_loop/r2_ledger/capability-inventory.v1.json` |
| Bridge contract | `1.0.0-proposed` (`PROVIDER_BRIDGE_CONTRACT_V1.md`); candidate `1.1.0-proposed` written by S11-K3 (`PROVIDER_BRIDGE_CONTRACT_V1_1_0_PROPOSED.md`: K11-01…K11-11, the five-row pull refusal table BR-118 as K11-03, CI-12 fixtures, compatibility report), not accepted, awaits Bobby (BR-96, PB-K3-1); validator 25 fixtures, 9 / 9 probes | `phase-reports/ANX-08.md:3`, `:32`; `PROVIDER_INTEGRATION_KIT.md` §5, §7 |
| Hi-fi pack | v5.0-P4, bundle zip sha256-16 `9f8aef86a269849c` | `START_RECEIPT.md:39` |
| Guide v1.1 | sha256-16 `be754e69b7a53935` | `patches/hifi-pack-v5.0-P4.sha256` line 1; `hifi/docs/05_ACCEPTANCE.md:3` |
| Handoff V1.1 | `AI_NATIVE_LOOP_THANHVUONG_NEXT_ACTION_HANDOFF_V1_1_VI.md`, a Downloads copy on the Mac, not in the branch (D-1) | thanhvuong's Mac (no repository path) |
| Addendum V1.1-A1 | `AI_NATIVE_LOOP_THANHVUONG_COMPLETE_ALL_EXCEPT_PROVIDER_ADDENDUM_V1_1_VI.md` (`A:`), not in the branch, sha256-16 `eb9e6f057997d925` | thanhvuong's Mac (no repository path); CA rows at `A:493…516` (`phase-reports/S11_ACCEPTANCE_CA.md` header) |
| Node, Mac | v24.11.1 | `node -v` on the Mac, S9-D1 2026-10-23; S11 strict lane environment (`S11_CLOSEOUT.md` §3) |
| Python, Mac | 3.13.3 (worker also passed on 3.12 and 3.9.6) | `python3 -V` on the Mac; `phase-reports/ANX-03.md:158-161` |
| macOS, Chrome, Playwright (strict lane) | macOS 26.5.1 (Darwin 25.5.0), Google Chrome 156.0.8078.47 (system, `channel: chrome`), Playwright 1.62.1 | `S11_CLOSEOUT.md` §3; S11-F1 as-built "Strict browser lane" |
| Node, server | v20.20.2 (primus-research) | lead server receipts 2026-10-23 / 24 / 25, `phase-reports/ANX-09.md` §2, `S11_CA23_RESULT.md` |
| Python, server | 3.10.12 (the worker runtime reads TOML with a stdlib subset reader on 3.10, `tomllib` on ≥ 3.11) | `phase-reports/ANX-03.md:162`; `S11_CA23_RESULT.md`; `S11_CLOSEOUT.md` §7 |
| Analysis worker package (`ai-native-analysis-py`) | 0.1.1 since S11-K1 (conformance fix of the label cutoff rule, definition ids unchanged, DX-S11-K1-6); carried in every result's `reproducibility.worker_version`; results of 0.1.0 (`ai_native_analysis` / `ai-native-analysis-py`) for label-gated EPISODES / EVENT_STUDY jobs with a cutoff end FAILED `WORKER_VERSION_UNSUPPORTED`, nothing admitted (S11-K4, F15-63) | `WK/ai_native_analysis/__init__.py`; `WK/README.md` |

Commit ranges per sprint (S0…S10 and S11 waves 1–3 pushed; patch digests computed on the Mac with `shasum -a 256` over `tmp/ai-native-impl/patches/`, equal to the values recorded in `COMMIT_PLAN.md`; S11 was committed from merged trees by commit plans, no sprint patch in the sources):

| Sprint | Phase | Commits | Patch | sha256-16 | Guard rows |
|---|---|---|---|---|---|
| S0 / S1 | ANX-00 / ANX-01 | `15c1d128..9af00188` | `anx01-tracked-7818d563.patch` | `7cab43d30bd71e4f` | `COMMIT_PLAN.md` day N |
| S1b | NA-05 | `b391636f..bb6d3165` | `s1b-over-9af00188.patch` | `e331a976a89750a6` | 28 (`phase-reports/ANX-01.md:178`) |
| S2 w1 | ANX-02 | `fa42f8b7..ae463ed0` | `s2w1-over-bb6d3165.patch` | `a54b6c232494c0e0` | 37 (`phase-reports/ANX-02.md:107`) |
| S2 w2 | ANX-02 | `ea9700be..f17ab8e4` | `s2w2-over-ae463ed0.patch` | `a534d626750d142d` | `COMMIT_PLAN.md:49` |
| S3 w1 | ANX-03 | `cf298d2a..4010ed90` | `s3w1-over-f17ab8e4.patch` | `8847db0e6ec90b27` | 90 (`phase-reports/ANX-03.md:165`) |
| S3 w2 | ANX-03 | `17dc85a7..5342fed6` | `s3w2-over-4010ed90.patch` | `aba61486453d1530` | 41 |
| S4 w1 | ANX-04 | `deeddf49..a8494f10` | `s4w1-over-5342fed6.patch` | `8fbee17e953dd5c5` | `COMMIT_PLAN.md:104` |
| S4 w2 | ANX-04 | `35247ee3..39d139b6` | `s4w2-over-a8494f10.patch` | `488f3a556182f245` | 29 (`phase-reports/ANX-04.md:59`) |
| S5 | ANX-05 | `f7f6ff6f..01da24d0` | `s5-over-39d139b6.patch` | `10c56f83e77a4af5` | 78 |
| S6 | ANX-06 | `ea810cad..80107131` | `s6-over-01da24d0.patch` | `e8013442d998ba78` | 83 |
| S7 | ANX-07 | `bfaf943d..a5f1fe97` | `s7-over-80107131.patch` | `8e8feee65793fe07` | 119 |
| S8 | ANX-08 | `aa7d8414..7fa9910b` | `s8-over-a5f1fe97.patch` | `a7d6da89f1a4a9a0` | 128 |
| S9 | ANX-09 | `4a6c690d..299d8a55` + SHA record | `s9-over-7fa9910b.patch` | `156a1f3a9093079f` | 73 over the whole S9 delta, 0 failed (S9_F12A lead audit); R1 over `7818d563..7fa9910b` 588 rows 0 FAIL |
| S10 | ANX-09 module layer | `e3761a52..b41fb199` + SHA record (base `aa9a9939`) | `s10-over-aa9a9939.patch` | `124115081622bc79` | 156 rows PASS over the full S10 delta |
| S11 w1–w3 | addendum V1.1-A1 (CL-01…CL-07) | `b3a562a1..4fd147ee`, `2601281c..ae716bbe`, `b75dbf3a..839e2f02` | none (commit plans) | — | full-range guard `7818d563...head` with the policy: 863 / 915 / 941 rows, 14 FAIL each = the expected policy / immutable-input rows (`S11_CL01_BASELINE.md` §3) |
| S11 w4 (F1, G1) + CL-08 | addendum V1.1-A1 | `6d5b18c1..cb9577f9` + docs `2de007c4`, `b621d17e` | none (commit plans) | — | 965 rows at `cb9577f9`, 1 021 at `2de007c4`, 14 FAIL each (expected) |
| S11 w5 (K1, K2, K3, F2, K4) + S11-D3 | audit fixes of `b621d17e` | `ac193076..322f1308` (code) + S11-26 docs + S11-27 record; full SHAs in `COMMIT_PLAN.md` | none (commit plans) | — | 1 064 rows / 14 expected FAIL at the code head `322f1308` |

## (d) Upstream research flags that change AI Native behaviour

| Research flag | Line | Effect on AI Native | Locator |
|---|---|---|---|
| `FEATURE_RESEARCH_RUN_PRODUCER` | `config.ts:88` | REAL approve needs it, else `409 DISPATCH_DEPENDENCY_REQUIRED`, nothing persisted | `experiments/experiments.service.ts:139` |
| `FEATURE_RESEARCH_IMPORTED_EXECUTION` | `config.ts:162` | same; also the only admission path for imported alphas (restricted adapter, ADMIN only), BR-13 | `experiments/experiments.service.ts:139`; `INTEGRATION_GAPS.md` BR-13 |
| `FEATURE_RESEARCH_PROGRESS` | `config.ts:98` | same; progress reads of the command read and pacing | `experiments/experiments.service.ts:139` |
| Research read flags (`_EVIDENCE` `:114`, `_RUN_LIBRARY` `:109`, `_SPLIT` `:119`, `_SEARCH` `:124`, `_FREEZE` `:129`, `_REPLAY` `:133`, `_CURRENT_SOURCE` `:139`, `_REPORTS` `:185`, `_LINEAGE` `:192`, `_COMPARE` `:197`, `_RELEASE_CANDIDATES` `:202`) | `config.ts` | `[SUY RA]` they gate the upstream routes; the REAL readers call the services in process, so a reader under an upstream flag off is UNTESTED | grep of `FEATURE_RESEARCH_` under `src/ai-native` finds only the three dispatch flags (S11 tree) |

## (e) Old client × new enum (G:1908)

| Case | Expected | State |
|---|---|---|
| Snapshot carries an enum value the client does not know | "not supported here", never a completed state | TESTED · fixture (`apps/portal/frontend/src/features/ai-native/__tests__/unknownEnum.test.tsx`: 7 tests in the S9 A1 unit lane, 13 in the S11 tree, inside the FE lane); since F12-A1-6 the approval / evidence / review / draft chips read `unknown state · not supported by this client` and an unknown command state is its own `unsupported` view; PV13 round 2 shots `r04_unknown-<w>-f12-unknown-enum.png`; the raw spots F13-02 and F13-03 closed in S10 with tests (`S10_CLOSEOUT.md` §2, PV14) |
| Server with a flag off answers a client built with it on | typed `404 <CAPABILITY>_NOT_ENABLED`, neutral panel, no crash | server half TESTED · fixture + test DB (R6; S11 CA-23 step 3); browser TESTED · fixture: S9 final strict lane neutral panel on 13 of 13 routes, 0 crashed (F12-A1-4 fixed); S11 strict lane found the 04 hook-order blank page with the flag off, fixed by A1; PV13 shots `flag_off-<w>-f12-neutral-flag-off.png` |

## (f) Widths × screens

Source: A1 walkers on the Mac with system Chrome against route stubs: every journey step PASS at each width, zod 0 failures, 0 unhandled requests. A screen counts as tested at a width when a passing walker step at that width names it. S9 walkers (`implementation/evidence/browser/s9-a1/vs-*.json`, final strict lane `s9-final/`); S10 `vs-s10`; S11 `vs-s11` (A1, 21 passing rows) and `vs-s11f` (F1, 12 passing rows), and `vs-s11f2` (S11-F2, 9 passing rows), each walker at 1280 / 1440 / 1680 and under axe at 1440 (`a11y`, `WIDTHS[1]`); strict lane 123 / 123 `PASS · fixture` at wave 4 (receipts `evidence/browser/s11-final/`), 139 / 139 on the F2 tree, final 139 / 139 `PASS · fixture`. Visual review: PV13 round 2 F12 checks PASS at 1280 / 1440 / 1680 (`tmp/shots/s9/round2/*-<w>-f12-*`); contrast measured at 1440 only (F13-05); S10 PV14 contrast 19 states × 3 widths, 0 below threshold.

| Screen | 1280 | 1440 | 1680 | Source |
|---|---|---|---|---|
| 00 Loop Map | UNTESTED in A1 | TESTED · fixture (a11y per screen) | UNTESTED in A1 | `a11y-screens.json`; prior PV12 regression at 1440 (`phase-reports/ANX-08.md:30`); no S11 walker names 00 |
| 01 Start research | TESTED · fixture | TESTED · fixture | TESTED · fixture | VS-E partial and VS-F walkers; S11 provider / usage totals walker; S11-F1 `s11f-brief-baseline` (Edit brief, Context brief / level rows); prior PV12 consent at the three widths |
| 02 Write indicator | TESTED · fixture | TESTED · fixture | TESTED · fixture | VS-A walker and lesson (`vs-a.json`, `vs-a-lesson.json`); S10 cancel; S11 entry resolver → cold entry → scope switch, plot body at 1280, Path B draft; prior PV7 round 3 (`phase-reports/ANX-03.md:277`) |
| 03 Refine candidate | TESTED · fixture | TESTED · fixture | TESTED · fixture | VS-B fixture walker (`vs-b-fixture.json`); S11-F2 `s11f2-inputs` (Inputs provenance, pins) and `s11f2-check-reload` (FAIL / EXPIRED after reload); prior PV8 (`phase-reports/ANX-04.md:61`) |
| 04 Verify with QuantBT | TESTED · fixture | TESTED · fixture | TESTED · fixture | VS-B, VS-C, VS-D walkers; S11 batch recover; S11-F1 `s11f-verify-inputs` (plan inputs → READY) and `s11f-verify-continuation`; prior PV9 / PV10 (`phase-reports/ANX-05.md:27`, `ANX-06.md:27`) |
| 05 Read results | TESTED · fixture | TESTED · fixture | TESTED · fixture | VS-A, VS-D, VS-G walkers; S10 proposals; S11 market chart / Replay / Expand table; S11-F1 Compare with baseline; unknown session or flag off draws the neutral panel since F12-A1-4 (shots `landing-<w>-f12-neutral-unknown-sid.png`); prior PV11 (`phase-reports/ANX-07.md:27-28`) |
| 06 Next version | TESTED · fixture | TESTED · fixture | TESTED · fixture | VS-D, VS-D reject, VS-G walkers; S11 child draft / branch walker; S11-F1 `s11f-next-capsules` (capsule history, import); prior PV11 round 2 |
