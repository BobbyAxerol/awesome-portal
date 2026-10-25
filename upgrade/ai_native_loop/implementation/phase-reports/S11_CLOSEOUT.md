# Phase report S11 closeout · complete everything except the provider (addendum V1.1-A1, CL-01…CL-08)

status: FINAL · BASELINE_RECEIVED 7818d563 · 2026-10-25 · written by S11-D1 (docs only) from S11_COMMON (DX-299…DX-308), `phase-reports/S11_REMAP.md`, the S11 as-built notes with their lead audits, `phase-reports/S11_CL01_BASELINE.md`, `phase-reports/S11_ACCEPTANCE_CA.md`, `UPSTREAM_PROPOSALS.md`, `PROVIDER_INTEGRATION_KIT.md` and the lead's merge and server-lane facts; amended by the lead after wave 4 (F1, G1), CA-23 (`S11_CA23_RESULT.md`), the D2 docs refresh and the push (DX-309…DX-314). Nothing here is a real model, a real provider or a real QuantBT run.

**Base / HEAD:** approved base `7818d5631e0da37563bca5715fd46d40b66ef1de` (BR-00); S11 start HEAD `5939a3a5f654b54763207bcfa9b95c3cd8dd161c` (S10 SHA record, pushed, 101 commits over the base). S11 commits on `feat/ai-native/anx-00-01-thanhvuong` (five per wave from `commit_plan_s11w1.py` … `w4.py`): wave 1 `b3a562a1..4fd147ee`, wave 2 `2601281c..ae716bbe`, wave 3 `b75dbf3a..839e2f02`, wave 4 + CL-08 `6d5b18c1..cb9577f9` + the CL-08 docs commit (code head `cb9577f9995f7eb4d91663835aef0eed89ed5911`). **Merged to `dev` / `main`: NO** (DX-308); Draft PR into `dev`: to be opened by thanhvuong from the GitHub compare page (no `gh` CLI on the Mac or the server, installs forbidden); never merged by the lead.

## 1. Scope

The addendum (`A:`) makes thanhvuong owner of all AI Native backend, RAG, instructions, context, worker and consumers (A: §0.2, §1, §6). CL-01 re-homed every open item at 5939a3a5 (79 gaps, 67 follow-ups) into `S11-<pkg>` / `PROPOSAL` / `P` / `Q-ACCESS` / `DECIDED` / `RECORD` (DX-299, `S11_REMAP.md`), recorded the full refs and the DX-298 diff, and ran the full-range guard with the policy included (`S11_CL01_BASELINE.md` §1–§3). Packages:

- **Wave 1** (base 5939a3a5): **B1** drafts / authoring (02 / 03), **B2** gateway / policy / affordances, **B3** worker / runtime, **B4** memory / branches / capsules / cutoff / usage totals (06), **B5** experiments (04).
- **Wave 2** (base 4fd147ee): **C1** RAG / reasoning / packs / context ledger / cache / usage invariants, **C2** provider boundary, test adapter conformance, integration kit, **C3** dev-cell manifest + smoke, in-process boots, journeys A / B / C, ops metrics, backup runbook, **C4** QuantBT readers, 05 inputs, consumer fixtures, AI-side fair share, consolidated upstream proposals.
- **Wave 3** (base ae716bbe): **A1** cross-cutting UX 00–06 + strict browser lane, **E1** backend leftovers of waves 1–2, **Q1** acceptance CA-01…CA-24 + missing application-side tests + CA-23 regression plan; lead fix of the Q1-D1 defect.
- **Wave 4** (base 839e2f02): **G1** DB-lane journeys harness (F15-21); **F1** brief revision write, baseline comparability read, effort level, Q1 observations, e2e scenarios for 04 plan inputs → READY → continuation and 06 capsule list / import (`F15_TODO.md` F15-24…F15-27, F15-30…F15-32).
- **CL-08** (lead): this report, register amendments, F15, decisions, `HANDOFF_TO_BOBBY_PRE_PROVIDER.md`, matrix merge, commit, push, Draft PR into `dev`.

## 2. Items, status and receipts

Every fix has a failing-first receipt in its package note (B1 `s11b1tools/failing_first.log`, B2 `s11b2_failing_first_*.txt`, B3 `s11b3_failing_first_*.txt`, B4 `b4work/failfirst*.txt`, B5 `s11b5tools/failfirst*.txt`, C1 `c1work/failfirst*.txt`, C2 `c2work/failing_first_*.txt`, C3 `c3work/ff_*.txt`, C4 `c4work/ff_*.txt`, A1 `a1/s11/ff_vitest.txt`, E1 `e1work/ff_*.txt`); characterization rows (passing before and after) are labelled as such. Per-item status lines with file:test and commit range: `INTEGRATION_GAPS.md` and `F5…F14_TODO.md` "S11 amendments", new gaps BR-117…BR-119 ("S11 gaps"), follow-ups `F15_TODO.md`.

| Package | Items | Status | Main receipts (control-api tests under `apps/control-api/test/`, FE under `…/features/ai-native/__tests__/`) |
|---|---|---|---|
| B1 | BR-59 / F7-13, BR-60 / F7-14, BR-61 / F7-17, BR-115 / F7-15, BR-49 / F6-20, F7-03, F7-22, F7-18 / BR-62 (AI side), F7-02 | CLOSED except F7-02 / BR-51, BR-52, BR-62 producer halves (PROPOSAL) | `ai-native-s11-b1.spec.ts` (20), `ai-native-s11-b1.db.spec.ts` (5), `s11B1.test.tsx` (11); migration 159 |
| B2 | BR-114, F14-02, F14-03, F6-06 / BR-41, F7-07 / BR-58, A: §7.3 path audit | CLOSED | `ai-native-s11-b2.spec.ts` (17), `s11B2SendAction.test.tsx` (6) |
| B3 | F14-01, F14-04, F14-05 (+ BR-80 / BR-89 AI side), F14-06, F14-10, F7-09, BR-53 / F7-04, BR-36 / F6-01, BR-47 / F6-09, BR-38 / BR-46 / F6-10, BR-107, BR-54 / BR-37 proposals | CLOSED in scope; container / compose / image = Q-ACCESS / PROPOSAL; BR-107 run = Q-ACCESS | `ai-native-s11-b3.spec.ts` (16), `ai-native-s11-b3.db.spec.ts` (4), worker `runtime_worker/` (29), `s11Truncation.test.tsx` (2); migration 160 |
| B4 | BR-112 + F6-13, BR-85, BR-116 / F10-06, BR-83, BR-101 | CLOSED (BR-83 residual BR-117 P) | `ai-native-s11-b4.spec.ts` (17), `ai-native-s11-b4.db.spec.ts` (4), `s11B4.test.tsx` (5); migration 161; flags BRANCHES, CAPSULE_IMPORT |
| B5 | BR-71 / F8-01, BR-76, F5-27, F8-10 / BR-63 (AI side), proposal blocks BR-13 / 14 / 64 / 65 / 67 / 70 / 72 / 73 / 75 | CLOSED in scope; producer halves PROPOSAL | `ai-native-s11-b5.spec.ts` (22), `ai-native-s11-b5.db.spec.ts` (4), `s11B5.test.tsx` (7); migration 162 |
| C1 | A: §4.1–§4.5 (coverage registry, reasoning, packs, context ledger, cache / usage invariants), F14-07, BR-24, B4-F15-01…03 | CLOSED in scope; BR-24 run = Q-ACCESS; model quality NOT_RUN (P) | `ai-native-s11-c1.spec.ts` (24), `ai-native-s11-c1.db.spec.ts` (3), worker episodes / event_study; evals `packages/contracts/ai-native/evals/*`; migration 163 |
| C2 | A: §5.3 conformance (15 scenarios + 3 orchestrator rules), A: §5.4, F11-04 / BR-104, F11-07, BR-100 consumer, BR-97, BR-95 / BR-103 prep, integration kit, B4-F15-04 / 05 | CLOSED in scope; BR-95 / BR-103 / BR-100 platform half stay P / PROPOSAL | `ai-native-s11-c2.spec.ts` (43), `ai-native-s11-c2.db.spec.ts` (5), `s11C2Branch.test.ts` (2), smoke runner PASS 18 · FAIL 0 · NOT_RUN 0; migration 164 |
| C3 | dev-cell manifest + smoke, F5-13, F6-15, F9-04, flag-off boot, journeys A / B / C, BR-108, BR-110 runbook | CLOSED in scope (F5-13 / F6-15 / F9-04 in process, characterization); real-cell rows and the drill Q-ACCESS | `ai-native-s11-c3-{smoke,metrics,boots,journeys}.spec.ts` (13 / 8 / 6 / 2); journeys A 5 / 0 / 0, B 1 / 0 / 7, C 4 / 0 / 2 (PASS / FAIL / BLOCKED) |
| C4 | BR-34 / F5-30 (T half), F5-18, F5-19, BR-113, F5-04 / BR-25, BR-69 / F8-07, BR-77, F6-21, BR-12 / BR-74 / F9-06 (AI side), B5-F15-01…03, `UPSTREAM_PROPOSALS.md` | CLOSED in scope; producer halves PROPOSAL | `ai-native-s11-c4.spec.ts`, `ai-native-s11-c4-governor.spec.ts` (7), `ai-native-s11-c4-continuation.spec.ts`, `ai-native-s11-c4.db.spec.ts`, `s11C4ReadInputs.test.ts`; migration 166 |
| A1 | required no-op sweep 00–06, BR-09 / 18 / 19 / 86 AI side, 02 scope banner, F7-09 / F14-05 display, batch window sets, contract pins, branch refresh, capsule receipt, usage totals, provider-off states, F5-21, F5-22, F7-21, F9-07, F10-05, Q-23, 05 lane switch; two lane-found bugs | CLOSED; protected hooks PROPOSAL | `s11A1.test.tsx` (18) + appended blocks (`readResults` +6, `nextVersion` +3, `s11B5` +5); strict lane 107 / 107 `PASS · fixture` |
| E1 | evidence cache wired, context item path, F5-07 generator, ops metrics read route, `db_write_rate`, journey C with context v1, conformance on the repositories, STOPPED continuation id, review fallback catalog | CLOSED | `ai-native-s11-e1.spec.ts` (22), `ai-native-s11-e1-journeys.spec.ts` (1), `ai-native-s11-e1.db.spec.ts` (2); route `GET ops/metrics` |
| Q1 | CA-01…CA-24 table, 8 cross-package tests, 2 DB tests, CA-23 plan; defect Q1-D1 | Q1-D1 fixed by the lead (wave 3); CA table is a draft at ae716bbe (see §3) | `ai-native-s11-q1.spec.ts` (8), `ai-native-s11-q1.db.spec.ts` (2), `S11_ACCEPTANCE_CA.md`, `S11_CA23_REGRESSION_PLAN.md` |
| F1 | F15-24…F15-27, F15-30…F15-32 | CLOSED (OBS-1 / OBS-2 as decisions DX-S11-F1-6 / 7) | `ai-native-s11-f1.spec.ts` (12), `ai-native-s11-f1.db.spec.ts` (4), `s11F1.test.tsx` (10), strict-lane walkers `s11f-*` (4 × 3 widths); migration 167 |
| G1 | F15-21 | CLOSED | `ai-native-s11-g1-journeys.db.spec.ts` (2, server test DB 2 / 2): journeys A / B / C and the context v1 variant on the PostgreSQL repositories, lane `IN_PROCESS_TEST_DB` |

Counts after the S11 amendments (`tools/gen_open_items.py --check`, this tree): gaps 120 rows, **57 closed**, **63 open** = P 11 · Q group 52 (PROPOSAL 43, Q-ACCESS 9) · DECISION 0 · T 0; follow-ups **30 open** = P 2 · Q group 28 (PROPOSAL 17, Q-ACCESS 11) · T 0. S11 closed 19 gaps and 73 follow-ups (40 existing F rows, 33 F15 rows) and re-homed every other open row with an owner class.

## 3. Lanes

Lanes are reported apart and never summed (A: §10.1, DX-306). Server = primus-research test DB lane run by the lead at each wave merge; per-file receipts are in the lead's server logs.

| Lane | Wave 1 (4fd147ee) | Wave 2 (ae716bbe) | Wave 3 (839e2f02) | Wave 4 (F1 + CL-08) |
|---|---|---|---|---|
| control-api AI Native, server with `TEST_DATABASE_URL` (DB specs included) | 1 050 passed / 14 skipped | 1 185 passed / 15 skipped | 1 222 passed / 15 skipped | 1 241 passed / 16 skipped / 1 todo (G1 DB spec included) |
| frontend vitest lane (ai-native + r2Ledger + disabledReason + tokens) | 591 passed | 604 passed | 636 passed, run twice | 646 passed, run twice |
| contracts `npm test` | 1 147 passed | 1 147 passed | 1 147 passed | 1 147 passed |
| contracts snapshot `file_digests` | 637 | 646 | 646 | 651 |
| R2 ledger `route_count` | 347 | 347 | 348 | 351 (append-only; DX-313) |
| flag-off route total (memory and DB specs) | 94 | 94 | 95 | 98 |
| full-range scope guard `7818d563...head`, policy included | 863 rows, 14 FAIL | 915 rows, 14 FAIL | 941 rows, 14 FAIL | 965 rows, 14 FAIL (at `cb9577f9`) |
| strict browser lane (Mac, Q-24) | — | — | 107 / 107 `PASS · fixture` | 123 / 123 `PASS · fixture` (receipts `evidence/browser/s11-final/`) |

- The 14 guard FAILs are the expected policy rows of `S11_CL01_BASELINE.md` §3 (10 immutable hi-fi / guide inputs imported in `15c1d128`, 4 guard / policy files under `implementation/scope/`); every product path passes. B4's `config.ts` hunk is covered by the existing FEATURE_FLAG approval (`BOBBY-2026-10-19-DELEGATION`, lead audit).
- Strict lane environment: macOS 26.5.1 (Darwin 25.5.0), Google Chrome 156.0.8078.47 (system, `channel: chrome`), Playwright 1.62.1, Node v24.11.1, vite production build of the A1 tree, `page.route` stubs on contract samples + FE fixtures, every body zod-checked; 0 findings, 0 unhandled requests, clean console. Per spec: a11y 33, fonts-routes 7, load-client 2, recovery 12, vs-a 6, vs-b-fixture 3, vs-c 3, vs-d 6, vs-e-partial 3, vs-f 3, vs-g 3, vs-s10 6, vs-s11 21.
- Package Mac lanes (DB specs skipped without `TEST_DATABASE_URL`): B1 868 / 107 skipped / 1 todo; B2 865 / 101 / 1; B3 864 / 105 / 1 + worker 94 / 56 / 29 OK; B4 863 / 105 / 1; B5 869 / 105 / 1; C1 970 / 122 / 1 + worker 96 / 56 / 31 OK; C2 990 / 124 / 1; C3 975 / 119 / 1; C4 970 / 122 / 1; E1 1 094 / 132 / 1 with 1 pre-existing failure (Q1-ENV-1, clone artefact); Q1 1 076 + 1 expected fail (Q1-D1, since fixed) / 132 / 1 with the same artefact failure. `npx tsc -b` on the Mac: 22 pre-existing errors in `src/research/**` (case-insensitive `DataDeclaration` casing), 0 in ai-native, every package.
- Smoke runner (`node dist/ai-native/provider/conformance/smoke.cli.js`, built dist, offline): test adapter lane `PASS 18 · FAIL 0 · NOT_RUN 0` (17 `PASS · test adapter`, S02 `PASS · fixture`) at C2 and again after the E1 harness refactor; bridge lane without a module `PASS 0 · FAIL 0 · NOT_RUN 18`.
- Dev-cell smoke (`node test/ai-native-journeys/dev-cell-smoke.mjs`, offline): exit 2, NOT_READY (READY 3 · MISSING_SERVICE 1 · MISSING_FLAG 23 · MISSING_PERMISSION 1 · NOT_REACHABLE 5).
- Acceptance: `S11_ACCEPTANCE_CA.md` is Q1's table at ae716bbe; its browser rows were `pending A1` (now the strict lane above), its Mac DB sub-rows NOT_RUN by DX-S11-Q1-2 (the server lane above ran them at the merges), its CA-04 / CA-18 FAIL rows are fixed (Q1-D1), CA-16 FAIL was the clone artefact Q1-ENV-1, CA-23 ran on the server (`S11_CA23_RESULT.md`). The S11-Q1 `append_locators` are merged into `acceptance/acceptance_matrix.v1.json` (7 rows, four titles re-pinned, `gen_acceptance_matrix.py --check` OK); the CA family stays in its own register (DX-309).

## 4. Migrations

- **159 `ai-native-drafts-authoring-v2` (B1):** `draft_revisions.contract_summary jsonb` with `draft_revisions_contract_summary_shape_check`; the 149 origin CHECK replaced by the superset `drafts_origin_kind_shape_check` (ANALYSIS origin); no backfill; grants unchanged.
- **160 `ai-native-worker-runtime-v1` (B3):** `artifact_manifests.rows_dropped` + `artifact_manifests_rows_dropped_shape_check`; tables `analysis_cancel_requests`, `run_status_observations` (`run_status_observations_status_shape_check`, `run_status_observations_seq_unique`); `worker_runtime_target_guard()`; append-only; SELECT / INSERT.
- **161 `ai-native-branches-scopes-v1` (B4):** tables `branches`, `evaluation_scopes`, `capsule_imports` with named checks and indexes; index `ai_native_capsule_exports_session_idx` on the existing `capsule_exports`; `branch_scope_target_guard` (23514); append-only (55000); SELECT / INSERT.
- **162 `ai-native-batch-continuation-v1` (B5):** `batch_continuations` (`batch_continuations_reason_shape_check`, `batch_continuations_seq_unique`), `batch_continuation_target_guard()`; append-only; SELECT / INSERT.
- **163 `ai-native-lexical-retention-v1` (C1):** owner-only function `prune_superseded_lexical_builds` (dry run default, 22023 on bad bounds), EXECUTE revoked from PUBLIC, no runtime grant; down `SELECT 1`.
- **164 `ai-native-provider-cache-invalidations-v1` (C2):** `provider_cache_invalidations` (`pci_…`, four reasons, `provider_cache_invalidations_attempt_shape_check`), append-only, SELECT / INSERT.
- **165:** unused (never applied; DX-314).
- **167 `ai-native-session-briefs-v1` (F1):** table `session_briefs` (`session_briefs_fields_not_blank_check`, `session_briefs_seq_unique`), `session_brief_target_guard()` (owner in workspace, gapless seq), append-only trigger, SELECT / INSERT; numbered 167 so a database already at 166 accepts it (node-pg-migrate checks order, DX-314); down retains data.
- **166 `ai-native-fair-share-v1` (C4):** index `ai_native_resource_reservations_acquired_idx` on the existing `resource_reservations`; down `SELECT 1`.
- Every down section retains data; each migration joined the upgrade spec "154 → latest" lists with a fresh-DB case (name regex widened to `16[0-9]` by B4 / B5).

## 5. Flags and settings

Two new flags, both default `"false"` and in the flag-off spec: `FEATURE_AI_NATIVE_BRANCHES` (branches routes, `BRANCH_CHANGED`) and `FEATURE_AI_NATIVE_CAPSULE_IMPORT` (capsule import routes); one setting `AI_NATIVE_CAPSULE_RETENTION_MS` (default 0 = NO_POLICY, value = BR-119). Everything else rides existing sub-flags (DX-302): drafts / authoring / preview (B1), CONTEXT_V1 (send kinds, cutoff refusal, evaluation scope, packs, ledger, evidence cache, context items), ANALYSIS (fair share, file transport with the artifact root), EXPERIMENTS / DISPATCH / BATCH (continuation), READOUT (evidence axis, `lane`), PROVIDER / PROVIDER_ADAPTER (cache invalidations, revocation, one egress verdict), `FEATURE_AI_NATIVE` + ADMIN (ops metrics read). With every flag at its default the system is byte-identical to 5939a3a5 (flag-off rows appended by every package; route totals edited in place where a controller was added).

## 6. Routes and error codes

- 14 new routes (R2 ledger 334 → 348): B1 `GET drafts/cold-entry`, `GET drafts/:draftId/revisions/:revisionId/contract`, `GET authoring/validations`; B4 `POST/GET sessions/:sessionId/branches`, `GET sessions/:sessionId/evaluation-scope`, `POST …/evaluation-scope/retrospective`, `GET capsules/exports`, `GET capsules/selection`, `POST capsules/imports`, `GET capsules/imports/:importId`, `GET usage/totals`; B5 `POST experiments/:experimentId/continuation`; E1 `GET ops/metrics` (`unused_capability: true`). All under `/api/v1/quantbt/ai-native/`.
- New error codes: B1 `AI_NATIVE_DRAFT_ORIGIN_NOT_CITABLE`, `AI_NATIVE_PREVIEW_PINS_REQUIRED`; B4 ten codes (cutoff refusal, scope revision conflict / not switchable, capsule egress not allowed and the import / branch refusals, listed in `AN/session.contract.ts` hunk `S11-B4`). No other package added an error code (B2 tool failure codes are free strings; B5, C2, E1 reuse existing codes).
- New event vocabulary: subject kinds `PREVIEW` (B3) and `BRANCH` (C2), reason `BRANCH_CHANGED` (C2); no new SSE event type.
- New FE route: `/research/quantbt/ai-native/enter` (A1, inside the module).

## 7. Defects found and fixed during S11

| Defect | Found by | Fix |
|---|---|---|
| Migration 159 jsonb CHECK let a missing key through (a key read as NULL passes a CHECK) | server DB lane at the wave-1 merge | `COALESCE(…, false)` around both 159 shape checks (lead; comment in the migration); binding lesson for later migrations |
| Worker runtime used `tomllib`, which the worker cell's Python 3.10 lacks | wave-1 merge (the worker cell runs Python 3.10) | `package_check.py` uses `tomllib` on ≥ 3.11 and a stdlib subset reader on 3.10 |
| Queue position on PostgreSQL: a dispatched attempt with no RUNNING row stays QUEUED + reserved in the repository and must keep its queue place first | wave-2 server DB lane (C4 fair share) | fixed by the lead at the wave-2 merge so the PostgreSQL path follows the rule; binding lesson (S11_COMMON wave-2 lesson 1) |
| Q1-D1: the revision contract read mixed users in pins provenance (`user_selected` / `suggested` from any actor's newest preview) | Q1 probe `ai-native-s11-q1.spec.ts` (`it.fails`) | `AN/authoring/preview.service.ts` `latestPins` counts the reader's own previews only (lead, wave 3); the probe is a plain `it` and passes |
| 04 VerifyProbe returned before 7 hooks (React error 300, blank page with the flag off), introduced with S11-B5 | A1 strict lane `fonts-routes` | session refusal returns after the last hook (A1) |
| 05 chart plot scrolled without its own height (axe `scrollable-region-focusable`) | A1 strict lane `a11y · axe · vs-a` | `.an-chart[data-read-chart]` height `clamp(240px, 36vh, 380px)` (A1) |
| Capsule selection scanned only limit + 1 rows per kind (retracted / unreadable rows starved the page) | B4 failing test | scan 4× the limit per kind, `truncated` on a full window (DX-S11-B4-9) |
| An extra clock read in the ops metrics moved the S8-D1 benchmark bytes | C3 benchmark run | observations use `performance.now()` / held timestamps (DX-S11-C3-6) |
| FIXTURE WINDOW_OBSERVATIONS served the analytics fixture rows; S10 read-views test sent a revision the contract refuses | C4 | mapping fixed with a row-kind self-check; test revision corrected (marked hunk) |
| S10 live cancel sample names swapped (F14-10); STOPPED continuation receipt named the STOP row | B3; C4 → E1 | samples swapped back; receipts name the START row |

## 8. Rule breaches reported (none hidden)

- Server: one `git add -N` in the server workspace, undone by the lead before any commit.
- S11-B1: one `git checkout -- packages/contracts/openapi/ai-native-session.openapi.json` in its own APFS clone (working-tree write, nothing committed); afterwards restores by copy only.
- S11-B5: `git add -N .` in its own clone (index write), undone at once with `git reset -q -- <10 paths>`; `git diff --cached` empty.
- S11-C4: one `npx tsx …` probe fetched `tsx@4.23.15` from npm into the Mac npx cache (network + install, forbidden); no project file depends on it; the cache entry is left for thanhvuong to remove or keep.
- Lead (CL-08): 28 existing R2 ledger rows were flipped to `unused_capability: false` in the merge tree, then reverted before any commit (manifest append-only, DX-313); nothing of it reached a commit.
- No secret, key, cookie or listener was added; nothing was merged to `dev` / `main`.

## 9. What stays NOT_RUN, and why

| Row | Why | Owner |
|---|---|---|
| Live provider: real adapter, auth, inference, native cache / usage, cost, latency, model quality of packs / retrieval / compaction (BR-10, BR-82, BR-88, BR-96, BR-98, BR-99, BR-102, F11-06, F15-16; CA-17 / CA-19 / CA-22 live rows) | no real provider is connected; scripted events never stand for a model (A: §10.3) | P (Bobby) |
| Real QuantBT: journey B live steps (1 / 0 / 7), CA-12 canonical run and evidence, F5-12, F7-10, F8-09, F9-05, F10-08, F14-11, live fixture comparison (C4) | no dev cell with the research flags, an ADMIN identity and an imported alpha (BR-66); smoke names each missing prerequisite | Q-ACCESS (Bobby) |
| CA-13 / CA-14 authority halves (lookup by intent, permit at admission, authority-confirmed reuse) | protected producer changes (BR-14, BR-75, BR-72 / BR-73) | PROPOSAL (Bobby) |
| Container isolation of worker / preview limits, compose service, worker image (BR-38, BR-46, BR-36 P1, BR-47 P2) | no container runtime in this work; in-process sandbox + negative tests are host truth | Q-ACCESS / PROPOSAL |
| Real multi-replica analysis cancel (F15-03) | needs replicas or a deployed worker | Q-ACCESS |
| Backup / restore drill (BR-110), retention / cleanup runs (BR-24, BR-107) | no pg client tools or drill database; deletion never run without the owner (A: §8 Q-19) | Q-ACCESS |
| Server load profile (BR-111) | no granted envelope (A: §8 Q-18); the S9 in-process L1 lane stands | Q-ACCESS |
| Server / CI browser lane | decided: Mac lane accepted (A: §8 Q-24, BR-109) | — |
| pytest lane for the worker (BR-48) | installs forbidden; stdlib unittest lane stands | Q-ACCESS |
| CA-23 real halves: a real built-in Delta run and a real manual Backtest on a granted cell | the same-environment sheet ran on the server (`S11_CA23_RESULT.md`, all protected checks 0 diff); the real-run half needs a cell | Q-ACCESS (BR-66 / BR-04) |

## 10. Reuse report

- Existing affordance shape (`ActionAffordance`, `available_actions`) for every new action: send kinds, cold entry, evaluation scope switch, branch, capsule import, continuation START / STOP (DX-304).
- The S7 profile / revision patterns (CAS, gapless seq, append-only rows, target guards) for evaluation scopes, branches, continuations, cancel requests, run-status observations, cache invalidations.
- The existing fan-out and `snapshot.invalidated` with new subject kinds / one new reason, no new event type.
- The S3 runner, governor and lease paths for the file transport, durable cancel and fair share; the S6 dispatch / pacing path for each continuation step (no new executor, DX-S11-B5-1).
- The S8 validating bridge, egress policy, capability service and materializer for the C2 conformance harness and smoke runner; the S9-L1 `app.inject` pattern for C3 boots and journeys.
- The S9 A1 lane harness, stubs and journeys extended with seven S11 walkers; `../s7b1/tools/post_patch.py` for every openapi hand patch; `tools/gen_open_items.py` amendment reader; `tools/gen_coverage_report.py` (corrected by E1). No new dependency.

## 11. Leftovers by owner

- **T (thanhvuong / lead):** none open. Closed in wave 4 / CL-08: F15-24…27, F15-30…32 (F1), F15-21 (G1), F15-28, F15-34, F15-35, F15-36 (lead), F15-02 / F15-22 / F15-23 (DECIDED DX-310 / 312 / 311); `ACCEPTANCE_AND_RUNBOOK.md` and `COMPATIBILITY_MATRIX.md` brought to S11 by S11-D2 (they were still at S9, see D-S11-9); A1 / C2 blocks appended to `UPSTREAM_PROPOSALS.md` §6 / §7.
- **PROPOSAL (Bobby, protected producers):** 43 gaps and 17 follow-ups, minimal changes in `UPSTREAM_PROPOSALS.md` §1–§5 and `HANDOFF_TO_BOBBY_PRE_PROVIDER.md` §5.2.
- **Q-ACCESS (Bobby):** BR-66 dev cell (the single biggest blocker: every real QuantBT row), BR-38 / BR-46 container runtime, BR-24 / BR-107 / BR-119 retention values and runs, BR-110 drill, BR-111 load envelope, BR-48 pytest, F7-16 ledger row flip approval, F15-03, F15-18.
- **P (Bobby):** BR-10, BR-82, BR-88, BR-95, BR-96, BR-98, BR-99, BR-102, BR-103, BR-117, BR-118; F11-06, F15-16.
- **Bobby review:** DX-298 (`S11_CL01_BASELINE.md` §2), the B4 `config.ts` hunk under the FEATURE_FLAG approval, DX-S11-B4-2 (cutoff refusal under CONTEXT_V1).
- Open items by owner after S11: `phase-reports/ANX-09.md` §7 (regenerated by `tools/gen_open_items.py --write`).

## 12. Discrepancies

- D-S11-1 The as-built notes live with the briefs, not in IMPL; the per-item evidence in the S11 amendments names the spec titles and commit ranges so it can be checked on the branch without them.
- D-S11-2 (resolved) S11-C2's PB-C2-1…3 and S11-A1's BR-09 / BR-18 / BR-19 / BR-86 blocks are now `UPSTREAM_PROPOSALS.md` §6 / §7; PB-C2-1 is filed as BR-118.
- D-S11-3 (resolved) Per-commit SHAs of S11 are in `COMMIT_PLAN.md` "S11".
- D-S11-4 Server lane totals are the lead's per-wave numbers; which 14 / 15 tests the server skipped is not in the inputs of this report.
- D-S11-5 BR-15, BR-16 and BR-37 are kept open as optional / confirm proposals although their packages found no V1 producer change needed (C4, B3); Bobby closes them.
- D-S11-6 F5-13, F6-15 and F9-04 are closed in scope by in-process characterization tests (C3, which passed on pre-C3 wiring); the "on the server cell" half stays with BR-66.
- D-S11-7 `S11_COMMON.md` in `phase-reports/` is an earlier, shorter copy of the briefs' version (no wave-2…4 sections); the briefs' copy was used.
- D-S11-9 `ACCEPTANCE_AND_RUNBOOK.md` and `COMPATIBILITY_MATRIX.md` still carried the S9-D1 content (not S10, as this report first said); S11-D2 folded S10 and S11 in (notes in the lead's D2 staging, discrepancies D2-1…D2-13: e.g. `BACKUP_RESTORE_DRILL_BR110.md` counts predate migrations 164 / 167, the flag-off spec title cites `config.ts:634-638` while the boot refusals are at 645-650).
- D-S11-10 G1's first DB run read `analysis_attempts` as one row per attempt; it is an append-only status log. Test-side fix by the lead, not a product defect.
- D-S11-8 F6-13 asked for the guide patch map to carry the cutoff rule; the guide is an immutable input (read_only), so the rule is carried in code, the 02 banner and these docs only.
