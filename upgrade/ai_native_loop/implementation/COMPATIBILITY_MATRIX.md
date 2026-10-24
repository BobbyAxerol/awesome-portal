# COMPATIBILITY_MATRIX · AI Native Loop V1.1 (DX-276; handoff H:1323, H:1483; guide G:1896-1916)

status: FINAL PASS 2 · S9-D1 · 2026-10-24 (wave 1 skeleton 2026-10-23) · BASELINE_RECEIVED 7818d563 · code locators relative to `7fa9910b` plus the S9 lane files and fixes. Every cell is filled from its receipt (`phase-reports/ANX-09.md` §2); S9 commits `4a6c690d..299d8a55` + SHA record, patch sha256-16 `156a1f3a9093079f`. Endpoint-level compatibility lives in `INTEGRATION_MATRIX.md` and is linked, not copied (H:1326). Flags, settings, enable and rollback order: `ACCEPTANCE_AND_RUNBOOK.md` §2-§4.

Cell vocabulary: `TESTED · fixture` (memory store, fixture or scripted runtime), `TESTED · test DB` (PostgreSQL test cell 127.0.0.1:55432, disposable database per run), `UNTESTED`, `REFUSED_AT_BOOT`, `NOT_AVAILABLE` (the runtime does not exist yet, with its gap), `PENDING · <lane>`. A test adapter is never a real provider (H:1239, H:1510).

## (a) Runtimes

| Axis | Mode | State | Evidence |
|---|---|---|---|
| Bridge | UNAVAILABLE (flags on, no bridge bound) | TESTED · fixture | `apps/control-api/test/ai-native-gateway.spec.ts::fails typed with PROVIDER_UNAVAILABLE when no bridge is configured` |
| Bridge | FIXTURE (`FEATURE_AI_NATIVE_FIXTURE_BRIDGE`) | TESTED · fixture, TESTED · test DB | server lane `phase-reports/ANX-08.md:16`; 20 transcripts through the boundary and the real gateway `:21` |
| Bridge | SCRIPTED (test only, `ai-native-bridge-conformance.harness.ts`) | TESTED · fixture | conformance lane `fixture` PASS `phase-reports/ANX-08.md:21`; L1 latency profile `scripted_latency.v1`: TESTED · fixture in the STREAM and MIX runs (`implementation/evidence/load/`); STREAM N=20 TTFT p50 6 642.19 ms after F12-L1-01 |
| Bridge | REAL adapter (Bobby) | NOT_AVAILABLE · BR-10, BR-96, BR-102 | `phase-reports/ANX-08.md:3`, `:38` |
| Bridge | `_PROVIDER_ADAPTER` on, no adapter registered | TESTED · fixture (typed absence, never a 500) | `ai-native-provider.spec.ts::names the absence instead of failing: adapter not registered, contract incompatible, not connected, bridge unavailable` |
| Bridge | `_PROVIDER_ADAPTER` + `_FIXTURE_BRIDGE` | REFUSED_AT_BOOT `AI_NATIVE_BRIDGE_CONFLICT` | `config.ts:634-636`; `ai-native-provider.spec.ts::defaults every S8 setting off or empty; refuses the adapter with the fixture bridge or without the provider flag` |
| Bridge | `_PROVIDER_ADAPTER` without `_PROVIDER` | REFUSED_AT_BOOT | `config.ts:637-639`; same test |
| Run admission | FIXTURE (`FEATURE_AI_NATIVE_FIXTURE_RUNS`, canonical contracts fixtures labelled FIXTURE) | TESTED · fixture, TESTED · test DB | `phase-reports/ANX-05.md:16`; PV9 `:27-28` |
| Run admission | scripted run authority (tests) | TESTED · fixture, TESTED · test DB | VS-C memory store `phase-reports/ANX-06.md:22`, PostgreSQL `:16` |
| Run admission | REAL binding against stubbed upstream services | TESTED · fixture | S5 / S6 lanes, `phase-reports/ANX-05.md:3` |
| Run admission | REAL on a dev cell | NOT_AVAILABLE · BR-66, BR-04 | ledger ANX-05, ANX-06 |
| Evidence readers | FIXTURE (`FEATURE_AI_NATIVE_FIXTURE_EVIDENCE`) | TESTED · fixture | `phase-reports/ANX-02.md:97`, `:108` |
| Evidence readers | REAL against stubbed research services | TESTED · fixture | `ACCEPTANCE_UPDATE_ANX02.md` (REAL reader tests) |
| Evidence readers | REAL on a dev cell with a readable run | NOT_AVAILABLE · BR-04, BR-66 | `phase-reports/ANX-02.md:110` |
| Analysis | local subprocess runner (`FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER`), real Python on fixture bars | TESTED · fixture (Mac 3.13 / 3.12 / 3.9.6, server 3.10.12) | `phase-reports/ANX-03.md:158-162` |
| Analysis | deployment transport (NATS or compose adapter) | NOT_AVAILABLE · BR-36 | `phase-reports/ANX-03.md:167` |
| Analysis | container sandbox enforcement | NOT_AVAILABLE · BR-38, BR-46 (records say `NOT_PROVEN`) | `phase-reports/ANX-03.md:209` |
| Preview | local subprocess with the exact upstream loader | TESTED · fixture (one real preview on the Mac) | `phase-reports/ANX-04.md:30` |
| Store | memory (tests only) | TESTED · fixture | Mac lanes, e.g. `phase-reports/ANX-08.md:24` |
| Store | PostgreSQL, migrations 145…156 in order | TESTED · test DB | `phase-reports/ANX-08.md:16`; S9 AI Native DB lane 848 passed (server, Node 20); fresh 1…156 and upgrade 154 → 156 with S7 rows TESTED · test DB (R7, `ai-native-upgrade.db.spec.ts`, server) |
| Load | in process, memory store | TESTED · fixture (label `IN_PROCESS_FIXTURE_MEMORY`, Mac, 24 runs, 9 / 9 invariants each) | DX-267, DX-268; `phase-reports/ANX-09.md` §2 load table |
| Load | in process, test DB on the shared server | NOT_RUN · BR-111 (opt-in env switch nobody sets) | S9 lead answer Q-18 |
| Browser | system Chrome on the Mac against the stub on 127.0.0.1:4418 | PV rounds PASS · fixture; committed lane TESTED · fixture (A1 wave 1 71 / 71; final strict lane 71 / 71, system Chrome) | `phase-reports/ANX-08.md:29-30`; `implementation/evidence/browser/s9-a1/`, `s9-final/`; PV13 rounds 1 and 2 (`phase-reports/ANX-09.md` §2) |
| Browser | server or CI browser | NOT_AVAILABLE · BR-109 | no Chrome on the server, installs forbidden |

## (b) Flags × runtimes

One row per flag of `config.ts:212-348`. Columns: memory store on the Mac, PostgreSQL test DB on the server, FIXTURE runtime, REAL runtime. The receipt is the server lane of the sprint that shipped the flag; the S9 rerun is the AI Native DB lane after F12-B (server primus-research, Node 20, 46 / 1 files, 848 passed); the final frontend lane is Mac 30 files 504 passed and server Node v20.20.2 30 / 503 twice before the lead's PV13 fixes.

| Flag | Shipped | Memory store | Test DB | FIXTURE runtime | REAL runtime |
|---|---|---|---|---|---|
| `FEATURE_AI_NATIVE` | S1 | TESTED · fixture | TESTED · test DB (`phase-reports/ANX-01.md:164`) | TESTED | NOT_AVAILABLE · BR-10 (model) |
| `FEATURE_AI_NATIVE_FIXTURE_BRIDGE` | S1 | TESTED · fixture | TESTED · test DB | TESTED | not applicable (dev only) |
| `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE` | S1b / S2 | TESTED · fixture | TESTED · test DB (`phase-reports/ANX-02.md:108`) | TESTED | not applicable (dev only) |
| `FEATURE_AI_NATIVE_ANALYSIS` | S3 | TESTED · fixture | TESTED · test DB (`phase-reports/ANX-03.md:154`) | TESTED | NOT_AVAILABLE · BR-04 (real bars), BR-36 |
| `FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER` | S3 | TESTED · fixture | TESTED · test DB | TESTED | not applicable (dev / test cells only) |
| `FEATURE_AI_NATIVE_DRAFTS` | S4 | TESTED · fixture | TESTED · test DB (`phase-reports/ANX-04.md:23`) | TESTED | not applicable (no upstream) |
| `FEATURE_AI_NATIVE_PREVIEW` | S4 | TESTED · fixture | TESTED · test DB | TESTED | NOT_AVAILABLE · BR-50, BR-53 |
| `FEATURE_AI_NATIVE_AUTHORING` | S4 | TESTED · fixture | TESTED · test DB | TESTED | NOT_AVAILABLE · BR-04, BR-52 (real Import parse / gates / register) |
| `FEATURE_AI_NATIVE_EXPERIMENTS` | S5 | TESTED · fixture | TESTED · test DB (`phase-reports/ANX-05.md:16`) | TESTED | NOT_AVAILABLE · BR-66 |
| `FEATURE_AI_NATIVE_DISPATCH` | S5 | TESTED · fixture | TESTED · test DB | TESTED | NOT_AVAILABLE · BR-66 (+ three research flags, §d) |
| `FEATURE_AI_NATIVE_FIXTURE_RUNS` | S5 | TESTED · fixture | TESTED · test DB | TESTED | not applicable (dev only) |
| `FEATURE_AI_NATIVE_BATCH` | S6 | TESTED · fixture | TESTED · test DB (`phase-reports/ANX-06.md:16`) | TESTED | NOT_AVAILABLE · BR-66, BR-74 |
| `FEATURE_AI_NATIVE_RUN_CANCEL` | S6 | TESTED · fixture (off / on / 409 / 503 in PV10) | TESTED · test DB | not applicable (REAL only) | NOT_AVAILABLE · BR-66; enable is an owner decision |
| `FEATURE_AI_NATIVE_READOUT` | S7 | TESTED · fixture | TESTED · test DB (`phase-reports/ANX-07.md:16`) | TESTED | NOT_AVAILABLE · BR-04 |
| `FEATURE_AI_NATIVE_REVIEWS` | S7 | TESTED · fixture | TESTED · test DB | TESTED | NOT_AVAILABLE · BR-10, BR-82 |
| `FEATURE_AI_NATIVE_CONTEXT_V1` | S7 | TESTED · fixture | TESTED · test DB | TESTED | NOT_AVAILABLE · BR-10 (native cache receipts) |
| `FEATURE_AI_NATIVE_CAPSULES` | S7 | TESTED · fixture | TESTED · test DB | TESTED | not applicable (workspace export only) |
| `FEATURE_AI_NATIVE_PROVIDER` | S8 | TESTED · fixture | TESTED · test DB (`phase-reports/ANX-08.md:16`) | TESTED (test adapter) | NOT_AVAILABLE · BR-10, BR-96, BR-97, BR-102 |
| `FEATURE_AI_NATIVE_PROVIDER_ADAPTER` | S8 | TESTED · fixture (typed absence, boot refusals) | TESTED · test DB | REFUSED_AT_BOOT with `_FIXTURE_BRIDGE` | NOT_AVAILABLE · BR-10 |
| `FEATURE_AI_NATIVE_USAGE_V2` | S8 | TESTED · fixture | TESTED · test DB | TESTED | NOT_AVAILABLE · BR-98 (pricing), BR-102 |

Per-flag off proof (global off and each sub-flag alone, row digests, byte-identical research reads): TESTED · fixture (R6 memory 8 / 8, Mac) and TESTED · test DB (R6 / R7 3 files 19 passed, server) (DX-271; `ai-native-flag-off.spec.ts`, `ai-native-flag-off.db.spec.ts`). With `FEATURE_AI_NATIVE_EXPERIMENTS` off the command reads are hidden, rows kept (Q2-OQ-3). With `FEATURE_AI_NATIVE_READOUT` off, ref access stays admit-all (F12-B, Q-10).

## (c) Versions

| Item | Value | Locator |
|---|---|---|
| Baseline | `7818d5631e0da37563bca5715fd46d40b66ef1de` (`primus-origin/docs/research-loop-plan`) | `START_RECEIPT.md`; BR-00 |
| Branch | `feat/ai-native/anx-00-01-thanhvuong` (primus-origin), pushed head `7fa9910b` (S8 SHA record), 90 commits over the baseline | `git log --oneline 7818d563..7fa9910b` in the clean checkout |
| S9 commits | `4a6c690d`, `d7bed090`, `889785e5`, `299d8a55` + SHA record (DX-283) | `COMMIT_PLAN.md` S9 section (final pass) |
| Migrations | `1723680000145` … `1723680000156`, additive, `up` only | `apps/control-api/migrations/` |
| Contracts snapshot | 516 tracked files | `phase-reports/ANX-08.md:18` |
| Bridge contract | `1.0.0-proposed`; v1.1.0-proposed awaits Bobby (BR-96) | `phase-reports/ANX-08.md:3`, `:32` |
| Hi-fi pack | v5.0-P4, bundle zip sha256-16 `9f8aef86a269849c` | `START_RECEIPT.md:39` |
| Guide v1.1 | sha256-16 `be754e69b7a53935` | `patches/hifi-pack-v5.0-P4.sha256` line 1; `hifi/docs/05_ACCEPTANCE.md:3` |
| Handoff V1.1 | Downloads copy, not in the branch (D-1) | `/Users/admin/Downloads/AI_NATIVE_LOOP_THANHVUONG_NEXT_ACTION_HANDOFF_V1_1_VI.md` |
| Node, Mac | v24.11.1 | `node -v` on the Mac, S9-D1 2026-10-23 |
| Python, Mac | 3.13.3 (worker also passed on 3.12 and 3.9.6) | `python3 -V` on the Mac; `phase-reports/ANX-03.md:158-161` |
| Node, server | v20.20.2 (primus-research) | lead server receipts 2026-10-23 / 24, `phase-reports/ANX-09.md` §2 |
| Python, server | 3.10.12 | `phase-reports/ANX-03.md:162` |

Commit ranges per sprint (all pushed; patch digests computed on the Mac with `shasum -a 256` over `tmp/ai-native-impl/patches/`, equal to the values recorded in `COMMIT_PLAN.md`):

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

## (d) Upstream research flags that change AI Native behaviour

| Research flag | Line | Effect on AI Native | Locator |
|---|---|---|---|
| `FEATURE_RESEARCH_RUN_PRODUCER` | `config.ts:88` | REAL approve needs it, else `409 DISPATCH_DEPENDENCY_REQUIRED`, nothing persisted | `experiments/experiments.service.ts:139` |
| `FEATURE_RESEARCH_IMPORTED_EXECUTION` | `config.ts:162` | same; also the only admission path for imported alphas (restricted adapter, ADMIN only), BR-13 | `experiments/experiments.service.ts:139`; `INTEGRATION_GAPS.md` BR-13 |
| `FEATURE_RESEARCH_PROGRESS` | `config.ts:98` | same; progress reads of the command read and pacing | `experiments/experiments.service.ts:139` |
| Research read flags (`_EVIDENCE` `:114`, `_RUN_LIBRARY` `:109`, `_SPLIT` `:119`, `_SEARCH` `:124`, `_FREEZE` `:129`, `_REPLAY` `:133`, `_CURRENT_SOURCE` `:139`, `_REPORTS` `:185`, `_LINEAGE` `:192`, `_COMPARE` `:197`, `_RELEASE_CANDIDATES` `:202`) | `config.ts` | `[SUY RA]` they gate the upstream routes; the REAL readers call the services in process, so a reader under an upstream flag off is UNTESTED | grep of `FEATURE_RESEARCH_` under `src/ai-native` finds only the three dispatch flags |

## (e) Old client × new enum (G:1908)

| Case | Expected | State |
|---|---|---|
| Snapshot carries an enum value the client does not know | "not supported here", never a completed state | TESTED · fixture (`apps/portal/frontend/src/features/ai-native/__tests__/unknownEnum.test.tsx` 7 tests passed, A1 unit lane, Mac); since F12-A1-6 the approval / evidence / review / draft chips read `unknown state · not supported by this client` and an unknown command state is its own `unsupported` view; PV13 round 2 shots `r04_unknown-<w>-f12-unknown-enum.png`; two raw spots remain (F13-02, F13-03) |
| Server with a flag off answers a client built with it on | typed `404 <CAPABILITY>_NOT_ENABLED`, neutral panel, no crash | server half TESTED · fixture + test DB (R6); browser TESTED · fixture: final strict lane neutral panel on 13 of 13 routes, 0 crashed (F12-A1-4 fixed); PV13 shots `flag_off-<w>-f12-neutral-flag-off.png` |

## (f) Widths × screens

Source: A1 walkers on the Mac with system Chrome against route stubs (`implementation/evidence/browser/s9-a1/vs-*.json`): every journey step PASS at each width, zod 0 failures, 0 unhandled requests. A screen counts as tested at a width when a passing walker step at that width names it; the final strict lane repeats every walker at the three widths (`implementation/evidence/browser/s9-final/`). Visual review: PV13 round 2 F12 checks PASS at 1280 / 1440 / 1680 (`tmp/shots/s9/round2/*-<w>-f12-*`); contrast measured at 1440 only (F13-05).

| Screen | 1280 | 1440 | 1680 | Source |
|---|---|---|---|---|
| 00 Loop Map | UNTESTED in A1 | TESTED · fixture (a11y per screen) | UNTESTED in A1 | `a11y-screens.json`; prior PV12 regression at 1440 (`phase-reports/ANX-08.md:30`) |
| 01 Start research | TESTED · fixture | TESTED · fixture | TESTED · fixture | VS-E partial and VS-F walkers; prior PV12 consent at the three widths |
| 02 Write indicator | TESTED · fixture | TESTED · fixture | TESTED · fixture | VS-A walker and lesson (`vs-a.json`, `vs-a-lesson.json`); prior PV7 round 3 (`phase-reports/ANX-03.md:277`) |
| 03 Refine candidate | TESTED · fixture | TESTED · fixture | TESTED · fixture | VS-B fixture walker (`vs-b-fixture.json`); prior PV8 (`phase-reports/ANX-04.md:61`) |
| 04 Verify with QuantBT | TESTED · fixture | TESTED · fixture | TESTED · fixture | VS-B, VS-C, VS-D walkers; prior PV9 / PV10 (`phase-reports/ANX-05.md:27`, `ANX-06.md:27`) |
| 05 Read results | TESTED · fixture | TESTED · fixture | TESTED · fixture | VS-A, VS-D, VS-G walkers; unknown session or flag off draws the neutral panel since F12-A1-4 (shots `landing-<w>-f12-neutral-unknown-sid.png`); prior PV11 (`phase-reports/ANX-07.md:27-28`) |
| 06 Next version | TESTED · fixture | TESTED · fixture | TESTED · fixture | VS-D, VS-D reject, VS-G walkers; prior PV11 round 2 |
