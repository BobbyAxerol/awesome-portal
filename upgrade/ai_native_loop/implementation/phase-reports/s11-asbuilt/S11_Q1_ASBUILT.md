# S11-Q1 as-built · acceptance CA-01…CA-24, missing application-side tests, CA-23 regression plan (wave 3)

Tree: `scratchpad/sb_s11_q1` (copy of the wave-2 merge `ae716bbe` for `apps/` and `packages/`; git HEAD of the clone is `5939a3a5` with the merged working tree). No git write (read-only git only), no install, no network, no listener, no product code edit. `diff -rq base_w3 sb_s11_q1` over `apps/` and `packages/` (node_modules / dist excluded): only the two new specs.
Scope guard: `python3 -I IMPL/scope_check.py --manifest IMPL/SCOPE_MANIFEST.yaml --diff q1work/ns.txt --root sb_s11_q1` → rows=2 failed=0 result=PASS (both `editable`).
Whitespace: every file written ends with exactly one newline, no trailing whitespace, no blank line at EOF.

## Files

| File | Kind | Note |
|---|---|---|
| `apps/control-api/test/ai-native-s11-q1.spec.ts` | test (A) | 8 tests: 7 pass, 1 `it.fails` defect probe (Q1-D1) |
| `apps/control-api/test/ai-native-s11-q1.db.spec.ts` | test (A) | 2 tests, PostgreSQL, one database for the file; skip without `TEST_DATABASE_URL` (NOT_RUN here) |
| `SCR/impl/s11_docs/S11_ACCEPTANCE_CA.md` | doc | one block per CA-01…CA-24, lane sub-rows, mapped UXB / VS / HF / BR ids, test file:line, evidence command, pending A1 / E1; defects and observations |
| `SCR/impl/s11_docs/acceptance_rows_s11.json` | doc | append-only fragment for `acceptance_matrix.v1.json`: `append_locators` for 7 existing rows, `new_family` CA with 24 rows; every test locator resolved verbatim |
| `SCR/impl/s11_docs/S11_CA23_REGRESSION_PLAN.md` | doc | server sheet: baseline `5939a3a5` vs candidate in the same environment (protected numstat, flag-off PG, research specs, P04 golden, Delta FE, FE + tsc diff, DX-270 classification, clean-up) |
| `SCR/q1work/build_docs.py` | scratch tool | builds the CA table and the fragment from one row list; fails on an absent or ambiguous test title; not a deliverable |

## Tests added (all `PASS · fixture`, memory stores, scripted run authority, fixture market)

| Test (`ai-native-s11-q1.spec.ts`) | CA | Crosses | Failing-first | Result |
|---|---|---|---|---|
| `:125` a parent's later switch never reaches an existing CAUSAL child, the child's switch never reaches the parent, exposure rows untouched | CA-09 | B4 branch × B4 scope | characterization (no defect) | PASS |
| `:151` a branch taken after the parent switched carries RETROSPECTIVE even from a pre-switch turn (DX-S11-B4-8) | CA-09 | B4 | characterization | PASS |
| `:168` member / outsider / owner-in-wrong-workspace: switch, list, scope, create → neutral 404, no scope / branch / audit row | CA-18, CA-09 | B4 ACL | characterization (B4 covered reads only) | PASS |
| `:240` analysis origin is provenance, not a grant: peer reads the draft, never the analysis; peer, other workspace and the author in another workspace cannot cite it | CA-07 | B1 × S3 ACL | characterization | PASS |
| `:307` `it.fails` CA-04 DEFECT Q1-D1: the author's `user_selected` must be the author's own preview | CA-04, CA-18 | B1 contract read × S4 previews | **fails on the tree** (`expected 20 to be 12`) | FAIL (reported, `it.fails`, vitest "expected fail") |
| `:434` after steer + re-approval the old continuation id steps nothing on either head; only a new START (new approval) continues | CA-14 | B5 × S6 remaining plan | characterization | PASS |
| `:471` an approving person who lost membership after START: step / STOP / START refused `EXPERIMENT_NOT_READABLE` 404, another member 403, nothing created, no continuation row | CA-13, CA-06 | B5 × membership | characterization | PASS |
| `:499` activity in workspace A never changes the actor or ADMIN totals of workspace B (body and ETag); unmeasured stays UNKNOWN; positive control REPORTED 1 200 tokens in A | CA-19 | B4 totals × usage v2 | characterization | PASS |
| `ai-native-s11-q1.db.spec.ts:121` CA-09 parent switch on PostgreSQL rows | CA-09 | migration 161 | — | NOT_RUN (no DB) |
| `ai-native-s11-q1.db.spec.ts:134` CA-18 refusals write no scope / branch / audit row on PostgreSQL | CA-18 | migration 161 | — | NOT_RUN (no DB) |

## Defect found (product, not fixed: not test-only)

**Q1-D1 · contract read mixes users in pins provenance (CA-04, CA-18), owner T.**
- Where: `apps/control-api/src/ai-native/authoring/preview.service.ts:478-487` (`latestPins` takes the newest USER / AGENT TARGET preview of the bytes from `listPreviews`, which has no actor filter: `authoring.store.ts:239-240`, `authoring.repository.ts:231-234`); published by `apps/control-api/src/ai-native/drafts/drafts.service.ts:528-547` as `user_selected` / `suggested` without the actor; consumed by FE `apps/portal/frontend/src/features/ai-native/state/drafts.ts:853` (`previewPinsPlan` sends it as `USER_SELECTED`).
- Why it happens: a peer may preview the author's workspace draft from the peer's own session (`preview.service.ts:205-208` checks the session owner, not the draft owner).
- Repro: `cd apps/control-api && npx vitest run test/ai-native-s11-q1.spec.ts` (expected fail); switch `it.fails` to `it` → `AssertionError: expected 20 to be 12`.
- Minimum fix (for the lead / E1, AN only, additive): in `latestPins` keep rows with `row.actor_user_id === scope.actorUserId` (USER and AGENT alike), or publish `actor_user_id` beside each value and let only the reader's own values feed `user_selected`; then flip the probe to `it`. No migration, no contract break.

## Observations / environment (recorded, not defects)
- Q1-OBS-1 analysis-origin scaffold copies the analysis question / definition / artifact digests into a workspace-readable draft (`drafts/analysis-origin.ts:31-50`, by DX-112); confirm by decision.
- Q1-OBS-2 branch of a switched parent from a pre-switch turn is RETROSPECTIVE (`branches/branches.service.ts:192-197`); pinned.
- Q1-OBS-3 membership loss refuses every continuation path but does not stop the continuation row; a restored member's ACTIVE consent would continue (not asserted). Question for thanhvuong.
- Q1-ENV-1 `test/ai-native-rag-eval.spec.ts:125` fails on this clone and on the untouched ae716bbe clone: the tree's docs-mirror manifest is 0.3.0, C1's 0.4.0 sits in `s11_docs/` (lead copies it). Present before any Q1 file.

## CA table summary (lane sub-rows; never summed across lanes)

| Lane | PASS | FAIL | NOT_RUN | NOT_APPLICABLE |
|---|---|---|---|---|
| contract-unit | 17 | 3 | 3 | 1 |
| DB-artifact-worker | 3 | 0 | 12 | 0 |
| browser-fixture | 0 | 0 | 11 | 0 |
| domain-integration | 5 | 0 | 0 | 0 |
| QuantBT-integration | 0 | 0 | 7 | 1 |
| provider-scripted | 5 | 0 | 0 | 0 |
| live-provider | 0 | 0 | 3 | 0 |
| process (not an A: §10.1 lane) | 1 | 1 | 2 | 0 |

FAIL sub-rows: CA-04 and CA-18 (Q1-D1), CA-16 (Q1-ENV-1 tree composition), CA-01 (full-range guard 14 policy rows, CL01 §3). Fragment collapse per CA row: PASS CA-06 / CA-17 / CA-22; PARTIAL 15 rows; FAIL CA-01 / CA-04 / CA-16 / CA-18; NOT_RUN CA-10 / CA-24.

Pending A1 (re-check `SCR/impl/briefs/S11_A1_ASBUILT.md`, `apps/portal/frontend/e2e/ai-native/**`, `../a1/out_s11`): browser rows of CA-02, 03, 04, 05, 07, 08, 09, 10, 11, 21, 23. Pending E1 (re-check `SCR/impl/briefs/S11_E1_ASBUILT.md`, `apps/control-api/test/ai-native-s11-e1*.spec.ts`, `SCR/impl/s11_docs/gen_coverage_report.py`): CA-16 generator tool map, CA-18 notes / attachments context path, CA-19 evidence cache wiring, CA-20 / CA-21 conformance list on the DB stores.

## Verification (Mac, `apps/control-api`, darwin-arm64, Node v24.11.1)
- `npm run build` exit 0; `npx tsc --noEmit -p tsconfig.build.json` exit 0; `npx tsc --noEmit -p tsconfig.json` 319 errors, 0 in the Q1 specs (319 pre-existing, as C2 / C3 reported).
- `npx vitest run test/ai-native` before Q1: files 1 failed | 51 passed | 25 skipped (77); tests 1 failed | 1 069 passed | 130 skipped | 1 todo (1 201).
- After Q1: files 1 failed | 52 passed | 26 skipped (79); tests 1 failed | 1 076 passed | 1 expected fail | 132 skipped | 1 todo (1 211). The one failure is Q1-ENV-1 in both runs; the expected fail is Q1-D1.
- Q1 files alone: 1 passed | 1 skipped (2); 7 passed | 1 expected fail | 2 skipped (10). Flag-off + upgrade specs: 27 passed | 11 skipped.

## Regression commands for the lead
- Mac / server, no DB: `cd apps/control-api && npx vitest run test/ai-native-s11-q1.spec.ts` (expect 7 passed | 1 expected fail).
- Server DB: `cd apps/control-api && TEST_DATABASE_URL=<cell>/<fresh db> npx vitest run test/ai-native-s11-q1.db.spec.ts` (expect 2 passed; the spec creates and drops `portal_ainative_s11q1_*`).
- After a Q1-D1 fix: change `it.fails` to `it` at `ai-native-s11-q1.spec.ts:307`, rerun, expect 8 passed.
- CA-23: `SCR/impl/s11_docs/S11_CA23_REGRESSION_PLAN.md` steps 0–8.
- Matrix: the fragment needs a CA family in `tools/gen_acceptance_matrix.py` FAMILIES, the schema's 163 bound lifted and an `A:` prefix (else treat `A:` as unverified like `H:`); `append_locators` can be merged now (locators + notes only).

## Decisions (DX-S11-Q1-n)
1. A test that exposes a product defect is kept as `it.fails` with the defect id in the title: the lane stays honest (vitest prints "expected fail", never "passed") and turns red when the defect is fixed. The CA table carries it as FAIL.
2. A DB sub-row without a receipt on this tree is NOT_RUN even where the lead reported a server PASS at the wave-1 merge (4fd147ee).
3. A `process` lane carries scope / refs / hand-off checks (as HF-V1-01); it is not one of the seven A: §10.1 lanes.
4. Real columns of the fragment follow the matrix convention (NOT_RUN · BR-66 / BR-10 / …), process rows NOT_APPLICABLE with reason.
5. Tests were written only where the package specs left a cross-package, ACL or negative case open; existing coverage is mapped, not duplicated.

## Leftovers (owner)
- T: fix Q1-D1 (AN, E1 or a follow-up); decide Q1-OBS-1 / Q1-OBS-3.
- T (lead): run `ai-native-s11-q1.db.spec.ts` and the CA-23 sheet on the server; copy C1's 0.4.0 manifest into the docs mirror (clears Q1-ENV-1); merge the fragment; re-check pending A1 / E1 rows.
- Q-ACCESS / P / PROPOSAL rows unchanged (BR-66, BR-04, BR-38, BR-10, BR-14, BR-72 …).

## Discrepancies
- The brief asks for tests "failing-first where they expose a defect": seven of eight new tests are characterization tests (they passed on first run); only Q1-D1 failed first.
- The DB spec was written blind (no PostgreSQL on the Mac), following the lessons: one database per file, `buildPool` app pool, admin pool with a connection timeout, `::text` casts.
- The fragment's CA rows carry `maps_to` and per-lane `notes` beyond schema v1 keys (`maps_to` is not admitted; drop or extend).

## Lead audit (2026-10-25)
- Accepted; merged first into `../sandbox5` (2 test files).
- Defect Q1-D1 fixed by the lead in `AN/authoring/preview.service.ts` (`latestPins` counts the reader's own previews only); the probe is now a plain `it` and passes (it failed before the fix). CA-04 / CA-18 contract-unit rows move to PASS once the server lane confirms.
- Q1-ENV-1 is a clone artefact: the server mirror carries the 0.4.0 manifest and `ai-native-rag-eval.spec.ts` expects 0.4.0 since the wave-2 merge (server lane PASS).
- The acceptance fragment and the CA family in `gen_acceptance_matrix.py` are applied by the lead in CL-08.
