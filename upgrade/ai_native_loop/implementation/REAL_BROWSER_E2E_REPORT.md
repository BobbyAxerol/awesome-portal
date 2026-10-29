# AI Native · real browser E2E report (A2 §11, §16.2)

```text
status:   running register · last update 2026-10-30 (S12 P7 + P8 + P9 rechecks DX-337 / DX-338 + P10 DX-339…347 + P11 DX-349…358 + P12 DX-359…363 + P13 DX-364…370, gates QE-3 / QE-4 PARTIAL)
cell:     ai-native-cell on primus-research (DX-319, DX-328), tested commit a4d0f0fc29b0812c9a4d8788baaa74b66a6984c0, last migration 1723680000181
provider: TEST_ADAPTER (server-side scripted adapter, DX-325); no native provider; no AI lane PASS is claimed (DX-322)
receipts: owner-only files in the cell home (~/.config/ai-native-cell/receipts/a4d0f0fc29b0/<test_id>.json, mode 600), never in Git; this table carries their sha256-16
```

Sixty-nine rows below ran in a real browser (Playwright, headless Chromium) against the cell's real BFF, Control API, portal-api, QuantBT worker, the separate analysis worker (`cell.sh worker separate`, DX-357) and PostgreSQL; the two QE-T004 rows and QE-P13-ops-metrics are API checks sent from the browser context (lane DOMAIN_API_REAL, empty network log) and BR-110 is a scripted drill. No `route.fulfill`, no HAR, no stub. Fault rows (J10, J12, QE-P12-runner-restart, QE-P13-worker-restart, QE-P13-provider-off) inject labelled dev-cell faults only: browser offline, `cell.sh compose restart control-api`, `cell.sh compose stop|kill|start ai-native-worker`, the runtime off switch (`cell.sh ai-native off|on`), the provider slot off (`cell.sh adapter off`, then back to `test`); the expiry row runs on a 90 s question card TTL (`cell.sh ttl`, set back to 24 h after it). QF-04-15 runs with `FEATURE_AI_NATIVE_RUN_CANCEL` on in the cell only (`cell.sh flag`, DX-339). Specs: `apps/portal/frontend/e2e/ai-native/real/*.real-spec.ts`, config `playwright.real.config.ts`.

## Images of the tested commit

| Service | Image id |
|---|---|
| control-api (+ python worker) | `sha256:9d4ea155d1b1c7bf057c469d799eb71ee8ed2f47befe945d026d2665f42a90c4` |
| portal-api / quant-worker-py | `sha256:801849849414e3c6b2d7482d9c222e5ddc79d77769d8d29f7d77fd8e6e173d1f` |
| portal-web | `sha256:af921cc3700caa4ee7591cb51e3a1d1f9953233df4ee3c8d6643943e1b4b415c` |
| portal-postgres | `sha256:cf78e76683b9ca8c5733cbbdce6c9262b45b6767934dd0a95e671f9a0fc20685` |
| portal-nats | `sha256:b83efabe3e7def1e0a4a31ec6e078999bb17c80363f881df35edc70fcb6bb927` |

## Receipts

| Receipt (`test_id`) | Requirement | Lane | Actor | Receipt status | Canonical run | sha256-16 |
|---|---|---|---|---|---|---|
| `QE-T003-admin-shell` | QE-T003, QE-T097 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `3d929ba215cac80f` |
| `QE-T004-researcher-negatives` | QE-T004, QE-T074 | DOMAIN_API_REAL | USER (member) | PASS | none | `20a300fd7f0319df` |
| `QE-T004-outsider-session` | QE-T004, QE-T073 | DOMAIN_API_REAL | ADMIN (setup) + USER (non-member) | PASS | none | `37e5c7c71f1d500f` |
| `QE-J01-manual-delta-ai-native-ON` | QE-J01, QE-T001, QE-T002 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_c2192f49ae4e3dd354a1b889a32bff6f` | `5bbe8e8ce7fee46d` |
| `QE-J01-manual-delta-ai-native-OFF` | QE-J01, QE-T001, QE-T002 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_d95cff695824c20e982d658066c0823f` | `826bf9d2cf44d79f` |
| `QE-J02-cold-analysis` | QE-J02 | BROWSER_DOMAIN_REAL | USER (cell-researcher) + non-owner negatives | PASS | none | `2512643baefe6f2d` |
| `QE-J03-imported-draft` | QE-J03 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `1c6e7adda2add9a6` |
| `QE-J04-fixed-probe` | QE-J04 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_075bbf43d7744648f4755c7ca070b905` | `a1118eb123eee6e6` |
| `QE-J05-agent-actions` | QE-J05, QE-J11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_85eb87f46ca23fd92d50814fc8f2916e` | `56ba8dcc97dcc61e` |
| `QE-J06-matched-batch` | QE-J06 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_72ff2c5d0309a0b0372989828058fc09` | `d36ace509c539f25` |
| `QE-J07-protocol-readout` | QE-J07 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_b906d3828395ef40f7faec3bd3380b5c`, `rrun_c3c85de9cbbb0c5c326d9173550449c1` | `5e232dd68d434a26` |
| `QE-J08-evidence-next-version` | QE-J08 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_85eb87f46ca23fd92d50814fc8f2916e` | `3e003b3a18bccae4` |
| `QE-J09-permissions-multi-user` | QE-J09 | BROWSER_DOMAIN_REAL | ADMIN, member, outsider, revoked | PASS | none | `510bd68d73a6092d` |
| `QE-J10-crash-reconnect` | QE-J10 | BROWSER_QUANTBT_REAL (fault) | ADMIN | PASS | `rrun_4654f61e39f0c344a16e75bb02fc297c` | `fc70a52fa27bfa08` |
| `QE-J11-long-context` | QE-J11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_b906d3828395ef40f7faec3bd3380b5c`, `rrun_c3c85de9cbbb0c5c326d9173550449c1` +1 | `87c598aebfde731f` |
| `QE-J12-flag-off-restore` | QE-J12, QE-T091 | BROWSER_QUANTBT_REAL (fault) | ADMIN | PASS | `rrun_e1c1e391114e4a9cce0dd9b5b2255b95` | `1a29e9f4fd1922be` |
| `QF-04-15-run-cancel` | QF-04-15, QE-J10 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_bd874ff754c5f9b7bfab776d0ccaeb33` | `16dc9f8a682078f7` |
| `QE-W1-cold-import` | QE-T017, QE-T008, QF-02-20 | BROWSER_DOMAIN_REAL | ADMIN (+ signed-out negative) | PASS | none | `77ac7640e2f4ec39` |
| `QE-W1-02-reject-undo` | QE-T020, QF-02-02, QF-02-04 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `be6b8a40746e0269` |
| `QE-W1-03-agent-reject-apply-check` | QE-T055, QE-T020 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `e0ccde71ba304c1f` |
| `QE-W1-03-inputs-register-review` | QF-03-11, QF-03-04, QE-T040 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `520795f3a9beced5` |
| `QE-W1-03-fail-reload-semver` | QE-T022, QF-03-02, QE-T023 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `7e0b731deb353360` |
| `QE-W1-03-duplicate-bytes` | QE-T023 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `e3e4816ab77b2e18` |
| `QE-W2-csrf-scope` | QE-T004, QE-T074, QF-BE-10 | BROWSER_DOMAIN_REAL | ADMIN (setup), member, outsider | PASS | none | `cc6d6b5a60d39fc9` |
| `QE-W2-revoke-artifacts` | QE-T073 | BROWSER_DOMAIN_REAL | revoked (SQL revoke on the cell DB) | PASS | none | `15c0114df776bf39` |
| `QE-W3-T026-plan-before-approve` | QE-T026 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `34904bb4fd2d92e1` |
| `QE-W3-T026-approve-cost` | QE-T026 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `1f5289c829c38a4a` |
| `QE-W3-T027-change-stales-grant` | QE-T027, QF-04-11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_7e293534009a5dca4d516a005cf031f4` | `996ec1b3450b6c6f` |
| `QE-W3-T031-two-tabs-one-run` | QE-T031, QF-04-23 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_3c316d478472fc4390ba22772e734fe9` | `7fbcd3a0d8f3a9f1` |
| `QE-W3-T035-steer-revoke-remaining` | QE-T035, QF-04-10, QF-04-12 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_871b41e82f38c17a68ee1d6efc11bc4f` | `651f5773bada8fb3` |
| `QE-W3-T036-backend-continuation` | QE-T036, QF-04-13, QF-04-14 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_9d722076b86688d0d65fd43e27325658`, `rrun_e63f45db39b9dae3d61c6a54c3a64727` | `d339d1efc8b09d1e` |
| `QE-W3-reuse-composer` | QE-T033, QE-T034, QE-T041, QF-04-07 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_5801dd3ce90a287da07ee7edb3a9b176`, `rrun_1870d5f3bba5f9f2fe2873c6c806b62c` | `50d2a1068b355d56` |
| `QE-W4-loop-map-counts` | QE-T037, QF-00-07 | BROWSER_DOMAIN_REAL | USER (member), ADMIN | PASS | none | `23c1ecfb5744a518` |
| `QE-W4-start-brief-composer` | QE-T038, QF-01-06, QF-SH-19 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `bd3f71638ffb6283` |
| `QE-W4-suggestion-no-dispatch` | QE-T028, QF-SH-15 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `9e4d8e819556d5eb` |
| `QE-W4-question-cancel-refused` | QE-T054, QF-SH-13 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `6af50884f1b2f6aa` |
| `QE-W4-stream-persistence` | QE-T050, QF-SH-05 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `e843baac16589246` |
| `QE-W4-source-switch-mid-stream` | QE-T086, QF-SH-24 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `dc67fce4feb2b28d` |
| `QE-W4-read-results-series` | QE-T042, QE-T063 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_85eb87f46ca23fd92d50814fc8f2916e`, `rrun_e28ef19e4b5eab2fcb3968d083d88d90` | `c6674b46be8b3919` |
| `QE-W4-next-capsule-child` | QE-T043, QE-T068, QE-T075, QF-06-03, QF-06-09, QF-06-12 | BROWSER_QUANTBT_REAL | ADMIN, member (negative) | PASS | `rrun_777ff4ed25355099794571681cdefa50` | `3e1111768c857df7` |
| `QE-W4-branch-child-cursor` | QE-T043, QE-T068 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_1870d5f3bba5f9f2fe2873c6c806b62c` | `f043ef9ac2591892` |
| `QF-W4-unknown-session-neutral` | QF-SH-31 | BROWSER_DOMAIN_REAL | ADMIN, outsider | PASS | none | `9c39f7cc015b46b3` |
| `QE-T046-real-widths` | QE-T046 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_f382510ace6b4f32b44a7c37e169b1fb` | `4ddb2ce83fa2885e` |
| `QE-T047-real-keyboard` | QE-T047, QF-SH-10 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_f382510ace6b4f32b44a7c37e169b1fb` | `275d397746f35605` |
| `QE-W5-walkthrough-recheck` | walk-through #8, #13, #25, #26 (no QE-T row) | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `8287b328ece13333` |
| `QE-P12-worker-limits` | QE-T078 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `305876188dd4a8df` |
| `QE-P12-concurrent-manual-job` | QE-J06 (concurrent manual job) | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_64d502505e10a4d46a28ea1003e5f67b`, `rrun_03c9b017a549af43ecce3d5c475f42e1` +3 | `2fa2b15316831150` |
| `QE-P12-retrieval-prior-evidence` | QE-T063, QF-GW-19, QF-GW-35, QF-BE-09 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_3f6ae9908870bc1901e5ede64c626461` | `456b0ebb5b1b85bf` |
| `QE-P12-long-source` | A2 §11.4 long source | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `363a715d9ca5b4a7` |
| `QE-P12-pacing-reason` | A2 §11.4 two jobs in parallel, QF-04-17 (partial) | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_2d9dc6aed959cb3ddce97093b505b37b`, `rrun_0ad514867f80ffc5c56089cd531cb02d` | `f10325034ea9cd57` |
| `QE-P12-runner-restart` | QE-T036, QF-04-14 | BROWSER_QUANTBT_REAL (fault) | ADMIN | PASS | `rrun_069f1a567e31d01cf2dbe492b32d41a2`, `rrun_0e3bdbfd27c2b71151d84425c1448b22` | `4e110c3b7624a34e` |
| `QE-P12-interaction-expiry` | QE-T054, QF-SH-14 | BROWSER_DOMAIN_REAL | USER (cell-researcher) | PASS | none | `612030a332c3f2c9` |
| `QE-P13-effective-flags` | QE-T003 | BROWSER_DOMAIN_REAL | ADMIN, USER, outsider | PASS | none | `e1b95ff515c2d366` |
| `QE-P13-analysis-cancel` | QE-T081, QF-02-14 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `167c016bc7384c98` |
| `QE-P13-worker-restart` | QE-T087 (worker side), QF-02-13 | BROWSER_DOMAIN_REAL (fault) | ADMIN | PASS | none | `0c5ff9aaae867a1c` |
| `QE-P13-ops-metrics` | QE-T103 (metrics ACL) | DOMAIN_API_REAL | ADMIN, USER, outsider | PASS | none | `489dba6584389a7a` |
| `QE-P13-dock-1280` | QE-T046 (02 dock, F16) | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `5fd799df298eb26f` |
| `QE-P13-provider-off` | QE-T076 (provider OFF) | BROWSER_DOMAIN_REAL (fault) | ADMIN | PASS | none | `7aff0936dc405740` |
| `QE-P13a-T057-gateway-refusals` | QE-T057, QF-GW-37 (partial) | BROWSER_DOMAIN_REAL | USER (cell-researcher) | PASS | none | `b0ea415e9c46f841` |
| `QE-P13a-T076-provider-policy` | QE-T076 (TEST_ADAPTER), QF-SH-32 / 33 (partial) | BROWSER_DOMAIN_REAL | USER (cell-researcher) | PASS | none | `8563fe0158a76264` |
| `QE-P13a-T065-T066-packs` | QE-T065, QE-T066 | BROWSER_DOMAIN_REAL | USER (cell-researcher) | PASS | none | `5fb6b47d81d184bb` |
| `QE-P13a-T069-T071-checkpoints` | QE-T069, QE-T071 (both open) | BROWSER_DOMAIN_REAL | USER (cell-researcher) | PASS | none | `9a2a7a9700fbf29a` |
| `QE-P13a-T070-cross-user` | QE-T070 (draft path) | BROWSER_DOMAIN_REAL | USER, outsider | PASS | none | `93a16a116e1282fc` |
| `QE-P13b-03-expired-ttl` | QE-T022, QE-T023, QF-03-02 | BROWSER_QUANTBT_REAL | ADMIN | PASS | none | `f86b4f64544f348d` |
| `QE-P13b-04-binding-runtime` | QE-T006, T010, T011, T019 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_3f5eb29e70677f08740abb4d24f2844f` | `3339498784f5101a` |
| `QE-P13b-research-split-search-freeze` | QE-T012 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_3f5eb29e70677f08740abb4d24f2844f` | `1b4f094c2fe54c09` |
| `QE-P13b-05-baseline-confounded` | QE-T064, QF-05-11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_3f5eb29e70677f08740abb4d24f2844f` | `3d0cbb130c762a95` |
| `QE-P13b-04-same-key-conflict` | QE-T030 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_86b41e070d154c6ada564509b9b2f667` | `ff8a3d7f433cd5c7` |
| `QE-P13b-05-baseline-intended` | QE-T064, QF-05-11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_86b41e070d154c6ada564509b9b2f667`, `rrun_3f5eb29e70677f08740abb4d24f2844f` | `9fe0fef92eb7b905` |
| `QE-P13c-T066-run-packs` | QE-T066 (Q), QF-GW-41 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_6dbc8099d24cd4999e4de06f7b2f34b6`, `rrun_64d502505e10a4d46a28ea1003e5f67b` | `8143f9e8613efee4` |
| `QE-P13c-T052-diagnose` | QE-T052 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_6dbc8099d24cd4999e4de06f7b2f34b6` | `5c3d6616a6b77a26` |
| `QE-P13c-T062-T070-run-reads` | QE-T062 (open), QE-T070 (evidence cache) | BROWSER_QUANTBT_REAL | ADMIN, USER, outsider | PASS | `rrun_64d502505e10a4d46a28ea1003e5f67b` | `b7a89696528f261b` |
| `BR-110-drill` (scripted, `receipts/br110-a4d0f0fc29b0/summary.txt`, step 4.4 read check) | QE-J12, BR-110 | OPS_DRILL | operator | PASS | none | `1e9b241a87367d21` |

All receipts were written on the images above, built from the committed head `a4d0f0fc` by `cell.sh export`, with analysis and preview in the separate worker (no network, read-only root, no capabilities; probe in `receipts/sandbox-probe/a4d0f0fc29b0.txt`, with the hard wall kill). The P13 specs ran before J10, the worker stop / kill spec right before it, then the runner restart, the expiry spec on its short TTL and J01 OFF; every spec passed on its first run. The provider-OFF spec ran after the drill on the same images with the provider slot off, which was then set back to TEST_ADAPTER (DX-370). Later commits are documentation and the readiness output of `cell/ops_check.sh`. Receipts that still carry a limitation sentence written before a rebuild ("fails on the 45b95065 images", QE-P12-pacing-reason's "on the d1113d4a images the 04 checks fail") PASS on `a4d0f0fc`; those sentences no longer apply.

A receipt status PASS means every assertion the spec makes held on the cell; it is not the A2 journey verdict. Where a step was driven through the API instead of the screen, or not driven, the journey text below says so, and the A2 Pass line is judged in the next table.

Receipt fields (A2 §16.2): every receipt carries `tested_head_sha`, `app_build_digests`, `cell_id`, `last_migration`, `test_id`, `mapped_requirement_ids`, `lane`, `status`, `actor_roles`, `provider_mode`, `assertions` and `network`. `canonical_run_refs` is absent where no run is made (none); `limitation` is absent in QE-J01-manual-delta-ai-native-OFF, QE-J01-manual-delta-ai-native-ON, QE-J04-fixed-probe, QE-T003-admin-shell, QE-T004-outsider-session, QE-T004-researcher-negatives; the network log is empty in QE-P13-ops-metrics, QE-T004-outsider-session, QE-T004-researcher-negatives (API checks). Since S12-P10 (DX-340) every receipt also carries `qualification_id`, `actor_role`, `actor_pseudonyms`, `workspace_ref` (pseudonym), `data_snapshot_refs`, `engine_release_ref` (where QuantBT ran), `command_ids`, `request_ids`, `persistence_assertion_refs` and `expected_source_refs` (a PASS without them is refused by the writer), `trace_refs`, `failed_attempt_refs`, `console_summary`, `failed_network_summary`, `environment` (OS, browser, Playwright, config digest) and `feature_snapshot`; `blocked_by` where a blocker applies. Every attempt keeps its trace and screenshots under `attempts/<qualification_id>/` (mode 600), so a failed attempt is kept next to the passing one, and a redacted `<test_id>.shareable.json` (typed ids hashed) is written beside each receipt.

## A2 Pass line per journey (A2 §10)

| Journey | A2 Pass line | Verdict | Why |
|---|---|---|---|
| QE-J01 | canonical result, binding right, UI metrics = source, no model, no regression from AI Native | NOT MET (partial) | each run's Hub tiles and report values = its API; the OFF and ON runs are not compared and the other manual screens were not smoke-tested OFF / ON |
| QE-J02 | real worker / DB / artifacts, no fake run or registry, origin / ACL / exposure kept, other workspace cannot read the artifact | NOT MET (partial) | formula half met; candle analysis, its plot and counterexamples not run (R5) |
| QE-J03 | native receipts and a real registered version, defaults not invented, a failed gate does not register, DRAFT needs no performance evidence | MET | gates, DRAFT and no evidence asked (J03, W1 cold import); 03 Inputs read "default · not declared" against the contract, none invented (W1 inputs); a FAIL never offers Review (W1 fail-reload); duplicate bytes replay the same version and a semver conflict is refused on 03 (W1). The preview and target-check steps need bars (R5) |
| QE-J04 | run created by the real authority, requested spec = approved manifest, no fake completion, run and evidence apart, child inherits no result | MET | J04 (run, evidence, child) and QE-P13b-04-binding-runtime: the approval's manifest digest and plan revision = the plan's, the node's requested-spec digest = the Research requested-spec, progress and evidence reads, the stored requested spec = the node's field by field |
| QE-J05 | no result inserted by the adapter, answering a question runs nothing, a duplicate tool event has no second effect, scripted inference labelled | MET | setup (probe draft, Check, Register, pins) went through the API; review failure → retry review added (DX-340) |
| QE-J06 | reuse not counted as compute, remaining plan never reruns admitted nodes, backend counts, background continuation meets the core contract or reports a real blocker | MET | reuse declared on 04 and approved (budget new 1 · reused 1, the approval covers the EXECUTE node only, a not-exact pick refused on the line: W3 reuse-composer); remaining plan, steer, pause and revoke on 04 (J06, W3); counts from the backend; continuation by the server runner with the tab closed (W3-T036) and across a control-api restart (QE-P12-runner-restart); a manual Research run next to the continued batch stays out of its counts, pacing receipts and commands, Run Library lists each run once (QE-P12-concurrent-manual-job). Short validity is API-only by design |
| QE-J07 | actual protocol / schedule / cutoff shown, raw best ≠ selected, fixed windows never folds, Mode 5 never independent OOS, unadmitted modes refused | NOT MET | fixed windows and the refusal met; Split / Search / Freeze open and say "fixed profile no search" (QE-P13b-research-split-search-freeze); raw best ≠ selected and modes 4 / 5 need an executed search, a consumer gap (DX-339); two reads FAILED READ_UNAVAILABLE |
| QE-J08 | no model-built URL, child / parent and evidence authority apart, no dead `release-v1.1` link; direct entry does not replace the protected entry hook | NOT MET | direct entry met; the Research entry hooks are protected (R7, BR-09 / BR-86) |
| QE-J09 | revoke blocks SSE / late reply / tool / dispatch; causal scope refuses the future; counts and errors leak nothing | NOT MET (partial) | revoke and no-leak met; the causal refusal needs bars (R5) |
| QE-J10 | persisted state restored, stale worker fenced, no blind resubmit, no half-committed artifact, stopping the agent does not cancel a run | NOT MET (partial) | restore and one run met; the analysis worker crash mid-job fails the attempt typed with no artifact and a late report moves nothing (QE-P13-worker-restart, QE-P13-analysis-cancel); a second worker replica's fencing token is unit-only; a crash at artifact finalize and stop-agent not injected on the cell |
| QE-J11 | scope / coverage checkable, refs right after summary, exposure kept, review retry does not rerun the backtest, usage counted once | MET | review failure → retry review in J05 (receipt maps QE-J11): READY on retry, runs 1 before and after |
| QE-J12 | rollback deletes no canonical run, no execution side effect, nothing uncontrolled while off, the admitted run continues under its owner | MET | runtime off switch without a restart (DX-344): the admitted run COMPLETED under Research, AI Native rows unchanged while off and equal after; the env flag path still restarts control-api (F12) |

Six of twelve journeys meet their A2 Pass line (J03, J04, J05, J06, J11, J12; the second recheck, DX-338, found J01, J03 and J04 rested on checks no receipt contains; J03 is met again on the S12-P11 receipts, J06 on the S12-P12 receipts, J04 on the S12-P13 receipts). This is why gates QE-2, QE-3 and QE-4 are PARTIAL and the hand-off status is `IN_SCOPE_WORK_REMAINS`.

Not in the receipts (A2 §11.6, disclosed): video, and a per-run request → domain → DB → engine correlation (receipts carry the command and request ids and the run refs, not a joined trace). Every positive QuantBT run was made by ADMIN (run creation needs ADMIN). Analysis and preview run in the separate worker on this cell (DX-357; before S12-P11 they ran in the control-api container: LOCAL_RUNNER, `cell/README.md`); the sandbox probe shows its isolation (QE-T077) and QE-P12-worker-limits its job limits (QE-T078); container CPU quotas are not enforced (rootless, platform).

## What each journey proved

**QE-J01 · manual Delta outside AI Native.** The flow is Research New Run with the built-in `av_delta_rsi_polynomial_alpha_1_0_0` → window suggestions (200) → preflight (201) → run create (202) → Run Progress RUNNING → COMPLETED.
- The API read back profile `p04.fixed-qualification.v1` and the same binding.
- Evidence Hub: 8 tiles, each exact server string found in `GET /evidence`, with unit words present.
- Report: 6 headline values match `GET /report`; 1 is withheld with its reason code.
- The page made no AI Native request.
- The same pass ran with the cell's AI Native flag OFF (module `404`) and ON (`200`); each run matched its own API. The two runs are different runs and are not compared value by value, so "no regression" is not proven.

**QE-J03 · imported source → native gates → DRAFT.** In a BUILD session, 02 "Start from template" created a draft with no alpha id.
- Saving a controlled contract error (`fast` low 30 > high 20) made Check FAIL on native gate 4 (gates 5–7 SKIPPED). No registration happened.
- After the fix, Check PASSed with a native gate receipt.
- At review the person named the alpha id. Register DRAFT then answered `av_…` DRAFT with `replayed false` and asked for no performance evidence.
- After a reload, 03 read the registered DRAFT from the server.
- Duplicate bytes in a second draft (sent through the API, not the 03 screen): registration replayed the same version.
- Same alpha id and version with other bytes (through the API): `409 RESEARCH_IMMUTABLE_ALPHA_VERSION_CONFLICT`, nothing created.
- Not driven: preview and the target check (no readable bars, R5).

**QE-J04 · AI Native manual fixed probe.** From that DRAFT, Prepare experiment opened 04. (Its receipt's network log starts with J03's requests: the two share a session, and logs are not scoped per receipt.)
- The plan inputs were typed by hand: data, four end-exclusive bounds, seed. The compiler asked for the range pins and they started empty. No default was invented.
- Check plan → `READY_TO_APPROVE`. Approve & run → `202`, with dispatch inside the request.
- The research authority admitted one canonical run (`p17.imported-signal-notional.v1`, binding = the J03 version), with no FIXTURE label. A reload mid-run kept the same run.
- 04 states: RUNNING → evidence PENDING_RUN_EVIDENCE → COMPLETED → evidence PARTIAL.
- 05: the person pinned the run.
  - The QuantBT Results dock shows the run's native C06 cells: `max_drawdown_fraction` PRESENT · 0, `TRADE_COUNT` PRESENT · 1, protocol, revision. Absences are typed with reason codes (`sharpe` NOT_APPLICABLE · `P13_OOS_RETURN_ZERO_VARIANCE`).
  - The memory readout card reads REAL and counts persisted reads only: `sourced` 0, EVIDENCE `NOT_EVALUATED · EVIDENCE_NOT_READ` (DX-200).
  - "Open in Evidence Hub" led to 6 native tiles, each equal to the `GET /evidence` string.
- 06: Create next draft made a child `derived_from_source` the version. The live region says no run and no evidence carried.

**QE-J02 · cold analysis.** A cold 01 Send created the session; the reply is labelled TEST_ADAPTER.
- `POST analyses` (FORMULA, USER origin) → 202 QUEUED → SUCCEEDED on the python worker, chip REAL. The card shows the code digest, the rendered code and a TABLE artifact (READY · 1 row · coverage COMPLETE · sha256).
- Find counterexamples on a FORMULA card is disabled with its typed reason (needs an episode analysis on bars).
- Draft a source from this → draft with origin ANALYSIS whose scaffold cites the analysis; edit, Save, reload keeps the bytes.
- The non-owner and the other identities read `404 ANALYSIS_NOT_READABLE` / `DRAFT_NOT_READABLE`.
- CANDLE half BLOCKED: FIXTURE and VENUE contexts answer `422 MARKET_BINDING_NOT_RESOLVABLE` on this cell (no readable bars, R5).

**QE-J05 · agent actions (scripted adapter).** Setup through the API, no UI step: the probe draft, its Check and Register, and the run and alpha pins (`PATCH` context).
- `read_context` / `read_evidence` on 05: REAL receipt cards and exposure rows from gateway tool calls (evidence hub, lineage, freeze, requested spec, session context).
- Question card → the person's Send answer → closed `answered`; the continued turn says nothing was approved or run; no approval POST, Run Library unchanged.
- `authoring_propose` on 03: one proposal under Problems › Proposed fix; the person's Apply fix moves the draft head (receipt names the checkpoint). `err_repeated_ids`: one proposal for a repeated call id.
- `experiment_prepare` on 04: a DRAFT plan; the agent's `experiments.approve` is DENIED (not a tool). The person's Check plan → READY_TO_APPROVE → Approve & run → one canonical run binding the registered version.
- `memory_propose` on 05: observation + decision CONTINUE, both PROPOSED for the person.
- Request review on the memory card → `rvw_…` FAILED_PROVIDER (scripted `review_model_error`, the cell's select hook for `qe-j05-` alphas, DX-340) → reload → Retry review → a new `rvw_…` READY (scripted `review_submit`, not inference). Runs of the alpha 1 before and 1 after: a review never reruns QuantBT. After reload the card reads "review ready".

**QE-J06 · matched batch.** Setup registers an always-exposed test rule (not an alpha) through the API.
- Baseline probe approved on 04 → COMPLETED, Hub readiness COMPLETE (equity 19 521 → 19 302, net return −1.1 %; the drafts size by weight 1 since DX-342, F10).
- Reuse on a node whose pins differ → INCOMPLETE `REUSE_NOT_EXACT`. Exact-spec reuse of the baseline run → READY_TO_APPROVE, budget new_runs 3 · reused_runs 1: positive reuse VERIFIED (plan through the API; that plan was not approved).
- 2×2 batch typed by the person in 04's batch composer (windows, configs, pins, baseline; DX-345) → Check batch plan → READY_TO_APPROVE (new_runs 4, reused 0) → Approve batch → 202; right after it the counts read admitted 0 · unresolved 1, and the first node reads admitted before the first Run the rest click lands. Run the rest, each a double click, admits one node per click with one dispatch request, 1 → 4; the P9 receipt also recorded `409 DISPATCH_PACING_ACTIVE` on 04 while a node's run was active (serial on one heavy slot, nothing sent), this rerun's clicks did not hit it; backend counts planned 4 · admitted 4.
- Set through the API, not the screen: the baseline experiment and plan, both reuse plans (their answers are read from the API and never shown on 04; the composer declares no reuse), the expiry experiment and its +20 s approval (the UI never sends a validity), and the context pins. The person typed the 2×2 batch, clicked Approve, Run the rest and Review remaining work and read 04.
- On the 45b95065 rerun the composer step failed twice on the spec's locator (`getByLabel` matched the label that wraps the select; failed attempts kept under `attempts/QE-J06-*`) and passed once the spec looked the comboboxes up by role (spec-only commits `d1ac46d7`, `afcb7d88`).
- Pause dispatch is not offered once every node is admitted (recorded, no reason shown).
- An approval valid +20 s lapses: 04 shows EXPIRED, Run the rest is replaced by "Review remaining work", the node admitted under it is kept; Review remaining work → rev 2 READY_TO_APPROVE for the node not started, the admitted node not rerun. The new approval is gated by the session's probe allowance: 04 reads `Approve batch` disabled · "probe allowance used for this session · nothing dispatched" (the server's reason).

**QE-J07 · protocol and readout.** The requested spec of an imported run reads `three_window_decay · mode_1_decay · 1 trial`.
- 05 shows the protocol as published; the window chip lists IS / OOS / holdout from the requested spec (title: fixed windows are never folds), no fold label.
- `read_context` and `read_more` outcome lines give each gateway read its typed outcome, verbatim: most SUCCEEDED, two reads `FAILED READ_UNAVAILABLE` (search and release candidate, on 1-trial p17 runs), one read `DENIED TOOL_NOT_IN_TASK_SUBSET`; exposure rows are written per operation (readout, sparkline, series, replay, split, hub, profile, compare, alpha registry, run library, journey, session context…).
- Open in Compare → pick the second run → Research Compare in pair mode.
- A plan request naming `optimization_mode` → `400 AI_NATIVE_EXPERIMENTS_INVALID`. Modes 4 / 5, walk-forward and per-fold causal are refused because the AI Native experiment contract fixes p17; this is a consumer gap (A2 §4.4), not NOT_APPLICABLE, and is an open item.
- Not shown: Search trials and raw best vs selected (1-trial runs); since S12-P13 the Research Split / Search / Freeze screens of the run open and say what it did (QE-P13b-research-split-search-freeze).

**QE-J08 · evidence → next version.** 00 Discuss a run → 01 pending → first Send pins the run server-side. `/enter?target=ai_native_read&from=evidence_hub` → 05 with Back to Evidence Hub.
- Save lesson › observation (cites the card's receipts); Save lesson › assessment typed by the person on 05 (hypothesis, rival, the cited observation, INCONCLUSIVE, reasoning; DX-346) → its own ASSESSMENT record; decision draft CONTINUE → Review decision → 06 Accept → ACCEPTED; observation, assessment and decision stay three separate records in the profile.
- 06 Create next draft → child `REGISTERED_VERSION` origin, no run or evidence inherited; edited on 02 → 06 Check PASS → Register DRAFT → a new version, parent unchanged.
- Back to Evidence Hub leaves the module; browser Back / Forward restore 05 and the return link.

**QE-J09 · permissions, causal scope, revoke.** Through the API: member and non-member read the admin's session, draft and save as `404` with no id or count echoed; Run Library outsider `404`; usage totals WORKSPACE only for ADMIN (member gets ACTOR with the reason). On the second-recheck rerun J09 failed once before any assertion: the researcher's page could not load a lazy chunk (`net::ERR_NETWORK_CHANGED`, a host network change; the trace shows a blank page), and it passed on rerun on the same images.
- A member (role USER) gets a registered DRAFT in the personal workspace (draft, Check and Register sent through the API as setup); Check plan → INCOMPLETE `RESEARCH_RUN_CREATE_FORBIDDEN` (the receipt records the code; the `refused ·` wording of DX-335 is proven by unit test); a forced approval → `409 PLAN_DIGEST_MISMATCH`; no run.
- Scope CAUSAL → empty reason refused client-side → RETROSPECTIVE with a reason (seq 0 → 1); the session had no exposure rows at that point (0 kept), so exposure carry is shown by J11, not here. The causal refusal of future data needs bars (R5) and was not run.
- cell-revoked's membership removed by SQL while its question waits: the open stream ends the session (`auth.expired`, "Portal session expired"), the card and data are gone; late reply `404 AI_NATIVE_INTERACTION_NOT_FOUND`, next message `404`, nothing dispatched.

**QE-J10 · crash, reconnect, restart (labelled dev-cell faults).** Setup drafts, registration and the probe experiment are sent through the API. On the P9 rerun J10 failed once: an earlier failed card (F11) was read as the `once_then_fail` turn's failure, so the proposal count was taken too early. The spec now waits for a proposal on the new draft and for the task to leave RUNNING, reloads before Retry, and counts runs through the Run Library `alpha` filter; on the second-recheck rerun (`8d3a4586`) it passed at the first attempt.
- Offline plus a control-api restart cut the open stream: 01 shows "reconnecting · events after cursor N · nothing is replayed"; back online the stream resumes and the next reply arrives live. (Playwright offline alone does not cut an open EventSource.)
- A second tab on the same session shows the reply to a message sent in the first, without reload.
- Restart while a question waits: after reload the same card takes the answer (revision 1, CONTEXT_ONLY); the scripted adapter lost its in-memory turn, so the gateway reports `PROVIDER_UNAVAILABLE` typed, nothing dispatched (F11); Retry turn → 202, a new attempt.
- Restart right after Approve & run: after reload 04 reads the run id; the Run Library holds exactly one run of that alpha (no blind resubmit).
- `once_then_fail`: the model fails after the committed proposal → Retry turn → "Retried; the proposal exists once.", proposals 1 before and after.

**QE-J11 · long context.** Two completed imported runs, a FAILED run and the alpha pinned.
- After five 15 000-character turns the configured compaction wrote a checkpoint covering 9 turns: every pinned ref kept exactly, 4 tool receipts (session context, requested spec, freeze, lineage), exposure closure 16 · EXPOSURE_REQUIRES_REVIEW.
- `read_context` after the checkpoint resolves; every earlier exposure row kept (8 → 44); pins unchanged.
- Usage, with the scripted receipts as expected values: cumulative → FINAL 300 / 20 counted once; revisioned 100 → 150 keeps 150 / 12; reported zero keeps cache_read 0 (REPORTED); missing → UNKNOWN with null counters (never 0). 01 Context › model lists the tasks.
- 06 Details lists the checkpoint; Branch → child session, 50 exposure rows inherited from the parent (carried, never reset); back on the parent the first message and receipts are listed.
- Review failure → retry review: driven in J05 (receipt maps QE-J11): FAILED_PROVIDER → reload → Retry review → READY, the run count unchanged.

**QE-J12 · runtime off, re-enable, restore.** Setup (draft, registration, experiment) through the API; a probe admitted through 04, then AI Native switched off at runtime (`cell.sh ai-native off` writes `AI_NATIVE_RUNTIME_OFF_FILE`, DX-344); control-api is not restarted (same container start time before and after).
- The module answers 404; 01 reads "AI Native is not available in your current workspace."; `/research/quantbt` loads; the Run Library still lists every earlier run.
- No AI Native row moved while off (analysis attempts, outbox, job outbox, dispatch attempts, turn attempts, review attempts, provider bindings, events).
- The admitted run belongs to Research and kept running: it reached COMPLETED under the Research owner while AI Native was off; the Run Library holds exactly one run of this alpha (not resubmitted). The env flag `FEATURE_AI_NATIVE` still needs a restart, which aborts a run in flight (F12, Research request); the runbook drains before an env toggle.
- Re-enabled: snapshot 200, session / draft / revision counts equal to before, 01 shows the first message, 04 still binds the run.
- BR-110 drill (scripted, `receipts/br110/summary.txt`, cell commit `45b95065aeeb` recorded in the receipt): 73 tables · 20 613 rows (earlier runs: 11 219 on `247c5f18`, 14 127 on `fa03cb8b`, 16 235 on `8d3a4586`, 18 480 on `e2ef9889`) · 28 functions · 122 triggers dumped and restored into a disposable DB of the cell PostgreSQL; row-count diff 0, facts diff 0, 0 unvalidated constraints; append-only refuses an UPDATE on the copy; the drill DB dropped and the dump deleted. The counts and both dumps read one exported snapshot (`pg_export_snapshot`, `pg_dump --snapshot`): the first second-recheck attempt read them in two transactions and found `batch_runner_instances` one row off, because the cell's runner registered in between. 9 `artifact_manifests` rows before and after; artifact bytes on the volume were not checked (`artifact_bytes_checked=no`) and no API read ran on the restored copy, so QE-T102 stays NOT_RUN.

**QF-04-15 · Cancel run on 04 (S12-P10, DX-339).** The cell turns `FEATURE_AI_NATIVE_RUN_CANCEL` on (`cell.sh flag`; a deployment's flag stays an owner decision). Setup through the API: a template draft, its Check, its DRAFT registration, a probe over 2025-01 → 2026-08 and the pins 04 reads.
- The person's Approve & run on 04 → a run admitted by the research authority.
- While it is active, Cancel run → the confirm dialog (it says Stop agent does not cancel the run) → its own "cancel run" button → `POST …/cancel-run` 202, the authority's body kept verbatim in the receipt.
- The research progress reads CANCELLED; after a reload 04 still binds the run; Run Progress opened by URL shows the CANCELLED pill; the Run Library lists the run once.

**S12-P12 · limits, retrieval, restart, expiry, long source, pacing (DX-359…363).** Seven receipts on `5efe9df5`:
- QE-P12-worker-limits: five formula jobs in the separate worker through the API (the 02 form has no budget field). The control job SUCCEEDED and its 8 192-row staged artifact is READY with rows read by the issued cursor (it was NOT_PERSISTED before migration 181). `wall_ms` 1 and `cpu_ms` 50 on a heavy job → TIMED_OUT, `output_bytes` 1 → FAILED / PARTIAL, `memory_bytes` 1 MiB → not SUCCEEDED, each with a typed reason; 02 cards equal the server's status after reload.
- QE-P12-concurrent-manual-job: the person runs a 2 × 2 batch with Continue the rest and, in a second tab, the built-in Delta run from Research New Run. The manual run completes on its own and is in no node, command or pacing receipt; the batch's 4 runs are distinct and counted once; 04 and Run Progress equal the server after reload. The research scheduler ran one run at a time across its queues (recorded as data).
- QE-P12-retrieval-prior-evidence: a prior session leaves an observation, a contradicting assessment, a later inconclusive one and an accepted decision; a new session on the same alpha draws them on 05, profiles.read returns a REAL receipt at that profile revision with its record count, research.diagnose packs the open hypothesis citing the contradicting assessment. Which record ids the agent read is not visible (upstream C1).
- QE-P12-long-source and QE-P12-pacing-reason: see the walk-through section.
- QE-P12-runner-restart: Continue the rest, the tab closed, then `cell.sh compose restart control-api` with the continuation ACTIVE (last step DEFERRED on pacing, admitted 1). After it the consent is still ACTIVE, a runner heartbeats and steps (both after the restart), admitted 1 → 2 with no page open, no node twice, Run Library lists each run once; reopened 04 reads the counts. The in-flight run's own status at the restart is not recorded.
- QE-P12-interaction-expiry: on a 90 s TTL the unanswered question turns "Expired · no answer in time" from the sweep in two tabs and after reload; the task STOPPED `INTERACTION_EXPIRED`; a late reply → 409 `AI_NATIVE_INTERACTION_EXPIRED`, no event added. The cell is set back to 24 h after it.
- BR-110 drill on `5efe9df5`: 73 tables · 45 686 rows dumped and restored, row-count, facts and per-table content diff 0; 34 artifact manifests (20 inline, 1 with a storage ref, the rest NOT_PERSISTED); the staged file's bytes on the volume and an API read on the restored copy were not checked on that head (both added in S12-P13, below).

**S12-P13 · flags per actor, cancel, worker faults, retention, restore read, gateway, packs, admin-run reads (DX-364…370).** Twenty-one receipts on `a4d0f0fc`:
- QE-P13-effective-flags: three actors, 01–06 each: every drawn control with an action id against that actor's affordances; usage totals WORKSPACE for the ADMIN, ACTOR `WORKSPACE_TOTALS_NOT_PERMITTED` for the USERs, equal on the Context drawer.
- QE-P13-analysis-cancel and QE-P13-worker-restart: Cancel analysis and Rerun on 02 against the separate worker; the worker stopped, started and killed mid-job; typed outcomes, no artifact on a crash, nothing moved by a late report.
- QE-P13-dock-1280 (F16), QE-P13-ops-metrics, QE-P13-provider-off (the provider slot off; DX-370).
- QE-P13a (cell-researcher): gateway refusals of four asks, provider policy refusals, packs per task kind and per source route, three checkpoints, cross-user draft reads.
- QE-P13b (cell-admin): EXPIRED gate record and the TTL refusal, binding = approved manifest = Research run, Split / Search / Freeze, the confounded and intended baseline comparisons, same key with another body.
- QE-P13c (cell-admin): runtime pack on a real run, research.diagnose, run reads against the expected sources, the evidence cache across users.
- BR-110 drill on `a4d0f0fc`: 73 tables · 60 749 rows, content diff 0; step 4.4 reads the restored copy through the control-api analysis repository, 5 staged artifacts MATCH their bytes on the volume, a non-member read refused (QE-T102 PASS).
- `cell/ops_check.sh`: staging and lexical retention dry runs (apply on a copy only), ACL, readiness, log ACL PASS; the readiness answer on a stalled or stopped database is F18.

## Findings

| # | Finding | Kind | Disposition |
|---|---|---|---|
| F1 | A Blank / template draft has no alpha id and the 03 review never sent one: every such Register DRAFT was refused `422 REGISTRATION_ALPHA_ID_INVALID` | AI Native FE defect | fixed (DX-330), failing-first unit test |
| F2 | The re-read after a draft write could join the first in-flight snapshot read of a fresh session, leaving Save disabled on "no draft yet" | AI Native FE defect | fixed (DX-330), failing-first unit test |
| F3 | New Run offered no profile in a fresh cell (`SYMBOL_TIMEFRAME_COVERAGE_NOT_PUBLISHED`): the research dataset index is an operator step | cell configuration | `cell.sh index` (DX-328) |
| F4 | With `FEATURE_AI_NATIVE_READOUT` the 05 memory readout card counts persisted reads only; the native C06 cells of the pinned run are on the same page in the QuantBT Results dock | design (DX-200), not a gap | closed: QF-05-02 PASS |
| F5 | Research admits at most 8 unregistered import sources per actor (TTL 600 s; `503 RESEARCH_ADMISSION_SATURATED`); back-to-back J03 reruns hit it | research limit (correct behaviour) | reruns spaced; recorded |
| F6 | An analysis stayed QUEUED: the governor re-inserted a released reservation (23505) and the cell artifact volume was root-owned | AI Native BE defect + cell | fixed (DX-331), failing-first tests; volume owned by `node` in the cell image |
| F7 | 05 drew no card for an agent question; 06 accepted a stale decision target; an unedited child draft was read-only | AI Native FE defects | fixed (DX-332, DX-333, DX-334), failing-first tests |
| F8 | Nine correctness defects: eight from the walk-through (#1, #3, #7, #10, #12, #16, #18, #19) and one from J07 (#28, window chip ignored `requested_spec.windows`) | AI Native FE defects | fixed (DX-335), failing-first tests |
| F9 | DX-335 #7 restored a stale buffer when the editor remounted around a successful Save ("Save will be refused (CAS)"), caught by J02 / J03 / J08 on the first rebuilt cell | AI Native FE regression | fixed (DX-336), failing-first tests; receipts above are on the fixed images |
| F10 | p17 imported-signal-notional runs kept flat equity (20 000 → 20 000), so Hub readiness stayed PARTIAL and exact reuse could not be shown. Cause (DX-342): `signal_notional` reads the signal as a weight (`target_units = signal × alloc / close`); the template's fixed notional 1 000 asked for 2 000 000 USD, every order was refused | AI Native template (ours) + doc gap upstream | the drafts and specs size by weight 1 (DX-342); J06 exact reuse VERIFIED; template wording request to its owner and a sizing note request to Research |
| F11 | The scripted adapter keeps a turn in process memory: after a control-api restart it no longer knows a waiting turn, so the gateway reports `PROVIDER_UNAVAILABLE` typed ("nothing was dispatched"); the answer stays stored and Retry turn starts a new attempt | test adapter limitation (correct platform behaviour) | recorded; native resume semantics are a provider question |
| F13 | The worker-limits control job (an 8 192-row result staged as a file) ended NOT_PERSISTED: migration 148 bounded `storage_ref` with `(0, 511)`, past PostgreSQL's 255 limit, so every row with a storage ref raised 2201B and no staged artifact could ever become READY; the failed ingest also orphaned the moved file | AI Native BE defect (DB) | fixed: migration 181 (DX-359) and a retry-safe ingest (DX-360), failing-first DB and unit tests; QE-P12-worker-limits READY on `5efe9df5`; BR-110 restores the storage-ref row |
| F14 | A long source grew the 02 editor instead of scrolling (Save / Check out of view); a probe deferred on pacing read "admission pending" with no way forward; an oversize save did not say why | AI Native FE defects | fixed (DX-361), failing-first tests; at 1280 × 800 the dock still scrolls by 90 px (recorded) |
| F15 | The profiles.read receipt carried no count; record ids are not on the READ_RECEIPT | AI Native BE gap + contract | count added (DX-362); ids: upstream request C1 (codex) |
| F16 | At 1280 × 800 the 02 dock body was 67 px tall (the 160 px F7-21 dock minus a 93 px head that wraps in the 372 px column) and Save sat below it; right after Start from template Save read "no draft yet" next to "saved · dr_…" (the snapshot read before the create) | AI Native FE defects | fixed (DX-364, DX-365): the dock takes 220 px at 800 px tall while the editor is open, Save's reason sits beside it, a pending line until the snapshot catches up; QE-P13-dock-1280 failed first on `5efe9df5`, PASS on `a4d0f0fc` |
| F17 | A second evidence read of the same run in a later task was not drawn: cards were deduped by `tool_call_id`, which the scripted adapter repeats per step across tasks (p13c D1) | AI Native FE defect | fixed (DX-366): cards keyed by task and call id, unit test; QE-P13c-T062-T070-run-reads PASS |
| F18 | `/api/control/readyz` does not answer while the database is stalled (no query timeout) and answers a stopped database with 503 `REQUEST_REJECTED` "Invalid request." (request_id unknown), so the dependency is not named | control-api platform (codex) | Backend request C2 (DX-368); QE-T103 FAIL for this clause |
| F19 | A ref nobody here can read shows BOUND: an outsider's pin of another user's DRAFT reads source BOUND while every read is refused (`READER_JUDGED_REF_KINDS` = RUN, ALPHA); the session usage line reads REPORTED while one task is UNKNOWN | AI Native BE (honesty) | recorded (DX-369), follow-up task; QE-T071 stays open on the second |
| F20 | A member's own registered alpha with no run cannot be read anywhere in AI Native (alpha reader NOT_AVAILABLE_IN_PROCESS, BR-20; Run Library fallback empty); the Run Library lists admin-workspace runs to a member whose per-run reads answer 404 | AI Native BE + Research read model | recorded (DX-369); BR-20 owner |
| F21 | The worker container (PID 1) does not act on SIGTERM, so `docker stop` / `compose restart` waits out the 10 s grace and a short job finishes inside it | cell (worker image) | recorded (DX-367); the crash case is `compose kill` |
| F12 | The flag is an env var, so the runbook recreates control-api; the QuantBT worker posts run progress and retained receipts to control-api, the post is refused during the restart, the attempt aborts and Research fails the run after the lease (not resubmitted) | research worker (resilience) + AI Native (the restart is our flag design) | research request filed (S12_P7_P8.md §6); thanhvuong mitigation done: the runtime off switch needs no restart (DX-344, J12 MET); the env flag keeps the runbook rule: drain in-flight runs before a toggle |

## Fault matrix (A2 §15.1)

| Fault | Evidence | State |
|---|---|---|
| Session expiry / membership revoke | J09: revoke while a question waits → `auth.expired`, Portal session expired frame, data gone, late reply / next message 404, nothing dispatched | REAL PASS |
| Source edited while preview / validation runs | `ai-native-authoring.spec.ts` "latest request wins: a late older result is never current…", "TTL passed → EXPIRED; head moved → STALE…" | UNIT / DB |
| Proposal Apply in two tabs | `ai-native-s12-p3.db.spec.ts` "Apply on a moved head is refused and adds no row"; `ai-native-drafts.spec.ts` stale head 409 with the current head | UNIT / DB |
| Parse / preflight TTL expired | `ai-native-batch-faults.spec.ts` W1 crash in the JIT preflight → lease expiry → one run; F5 research TTL on the cell | UNIT / DB + REAL (F5) |
| Quota / resource full | QE-P12-pacing-reason: a probe approved while another run of the person is RUNNING stays READY `PACING_RUN_ACTIVE`, 04 names the wait and what the pacing receipt saw, nothing sends it for 60 s after that run ended, Retry dispatch admits it; J06 `409 DISPATCH_PACING_ACTIVE` while a node's run is active (in the P9 receipt; the P8 receipt did not record it); F5 `503 RESEARCH_ADMISSION_SATURATED` (observed in reruns, no receipt); `ai-native-experiments-faults.spec.ts` F6 preflight 503 quota → WAITING_RESOURCE, nothing automatic | REAL + UNIT |
| Approval expired in a batch | J06: EXPIRED shown, admitted node kept, Review remaining work → rev 2 asks a new approval | REAL PASS |
| Create timeout / 502 / 503 after send | `ai-native-dispatch.spec.ts` "a timeout → OUTCOME_UNKNOWN; a late 202 … ADMITTED late"; `ai-native-experiments-faults.spec.ts` F4 / F7 reconcile | UNIT / DB |
| Two dispatch workers / double click | J06 double clicks admit one node each; J10 restart at approve → one run; `ai-native-s12-p2a-runner.spec.ts` two runners step once (lease fence) | REAL + UNIT |
| Worker crash / result after lease | QE-P13-worker-restart: the analysis worker killed mid-job → FAILED `WORKER_LEASE_EXPIRED` after the lease, no artifact, Rerun SUCCEEDS; jobs queued while the worker is down run when it is back, a stale worker refuses new jobs 503; QE-P13-analysis-cancel: a late report after a cancel moves nothing; hard wall kill in the worker's transport loop (`worker_sandbox_probe.py`); `ai-native-analysis.spec.ts` fenced terminal-once; J12 shows the Research owner failing a lost run after its lease (F12) | REAL + UNIT |
| Runner / control-api restart during a continuation | QE-P12-runner-restart: consent stays ACTIVE, a new runner heartbeats and steps after the restart, admits the rest with no page open, nothing twice | REAL PASS |
| Question past its TTL | QE-P12-interaction-expiry: the sweep expires the card, the task stops, a late reply → 409 `AI_NATIVE_INTERACTION_EXPIRED` | REAL PASS |
| App restart while a question waits | J10: card and revision survive, answer stored CONTEXT_ONLY, nothing started by default; continuation typed failure + Retry (F11) | REAL PASS (F11) |
| Evidence completed, not published | J04: 04 RUNNING → PENDING_RUN_EVIDENCE → COMPLETED → evidence PARTIAL, run and evidence states apart | REAL PASS |
| Hub / series revision mismatch | `ai-native-s12-p2b-consumer.spec.ts`, `ai-native-context.spec.ts` (revisioned reads, lane conflict 409 kept as data) | UNIT |
| Report reader with a side effect | `ai-native-readers-2.spec.ts` REAL report: NOT_READY pending absence, the tool refuses a REAL reader | UNIT |
| Provider unavailable / review failure | J10 `once_then_fail` → Retry reuses the proposal; J05 review FAILED_PROVIDER → reload → Retry review → READY, runs unchanged; `ai-native-reviews.spec.ts` FAILED_PROVIDER keeps the readout, retry ordinal 2 | REAL PASS + UNIT |
| Large / truncated output | QE-P12-worker-limits: `output_bytes` 1 → FAILED / PARTIAL with a typed reason; an 8 192-row result staged READY and paged by cursor; J07 `read_more` "one page is not the whole ledger"; J11 compaction with typed closure policy; `ai-native-readers-1.spec.ts` truncated exactly when something was left out | REAL + UNIT |
| Identity / alpha change while streaming | J09 revoke ends the stream; `ai-native-s11-c1.spec.ts` alpha switch rebases and keeps the exposure closure; `ai-native-s11-c2.spec.ts` identity change refused | REAL + UNIT |
| Flag off / rollback | J01 OFF (env flag); J12 runtime off switch: new work refused (404), data intact, the admitted run COMPLETED, no restart; the env-flag restart path still aborts a run in flight (F12) | REAL PASS (runtime switch); env-flag path F12 |
| Provider off | QE-P13-provider-off: every turn fails typed `PROVIDER_UNAVAILABLE`, nothing dispatched, no usage, no admitted profile, the screen says so, manual QuantBT answers | REAL PASS |
| Database stalled / stopped | `cell/ops_check.sh --db-pause` / `--db-stop`: readyz unanswered while stalled; 503 within 5 s while stopped, body without the dependency name; ready again after (F18) | REAL · FAIL (codex) |
| Backup / restore | BR-110 on `a4d0f0fc`: content diff 0 and the control-api repository reads the restored copy, staged artifact bytes = manifest | REAL PASS |

## Clear-flow walk-through (A2 §11.4)

An AI persona (cell-researcher, USER role) walked 00–06 on the cell at 1440×900 and 390×844, with one slow-network pass (`route.continue` after 4 s, no fulfill). It read only what the pages exposed. It is not a human usability study. Evidence (aria snapshots, screenshots, traces) stays in the owner-only cell home (`walk/`).

| # | Screen | Finding | Severity | Disposition |
|---|---|---|---|---|
| 1 | 02 | resolve refusal hid the server reason and request id and named the source already chosen | CORRECTNESS | fixed DX-335 |
| 2 | 01 / 02 | 01 invites candle analysis; datasets are metadata only and fixture / venue candles are off on the cell | CLARITY | same root as R5 (no readable bars); recorded |
| 3 | 02 | formula placeholder used bar columns that need a binding; no function list | CORRECTNESS | fixed DX-335 |
| 4 | 02 | output-name refusal text names the wrong rule for a 48-character name | CLARITY | recorded |
| 5 | 02 | a formula card shows receipts, not the value, until Open code | CLARITY | recorded |
| 6 | 01 | the session on 01 does not list its analysis cards | CLARITY | recorded |
| 7 | 02 → 03 | unsaved source edits vanished on a step change; Check then read the older revision | CORRECTNESS | fixed DX-335 (+ DX-336) |
| 8 | 02 / 05 | toolbar Check / Run with QuantBT only navigate; also shown on read-only 05 | CLARITY | recorded |
| 9 | 02 / 03 | the same toolbar buttons are enabled on one screen and disabled on the other with no source | CLARITY | recorded |
| 10 | 03 / 04 | draft / version pickers listed ids only | CORRECTNESS | fixed DX-335 |
| 11 | 03 | review registration reads "awaiting approval" for the person's own confirmation | CLARITY | recorded |
| 12 | 04 | a USER's refused plan read PLAN_INCOMPLETE and "awaiting your approval" | CORRECTNESS | fixed DX-335 |
| 13 | 04 | dataset / symbol / timeframe are free text | CLARITY | recorded |
| 14 | 04 | "Experiment #1" becomes "#2" after Check plan (same experiment, new revision) | CLARITY | recorded |
| 15 | 05 | Run Library / Lineage leave the module without saying so | CLARITY | recorded |
| 16 | 05 | Choose run listed run ids only, workspace-wide | CORRECTNESS | fixed DX-335 |
| 17 | 05 | values read as raw codes (`PRESENT · 0 FRACTION`) while the Run Library shows `+0.00%` | CLARITY | recorded |
| 18 | 01 | slow load looked empty (welcome, "waiting for input") | CORRECTNESS | fixed DX-335 |
| 19 | 01 | header said MARKET pinned while the source bar and Layers said none | CORRECTNESS | fixed DX-335 |
| 20 | 01 | nothing says in plain words that replies are scripted | CLARITY | recorded (TEST_ADAPTER label shown) |
| 21 | 01 | the conversation is one text node to assistive tech | CLARITY | fixed DX-350 (turns are articles; QE-T047 receipt) |
| 22 | 01 | research brief stays empty after six messages | CLARITY | recorded (brief is the person's to write) |
| 23 | 00 | rows "untitled · no title set", told apart only by id; no stage map on 00 | CLARITY | recorded |
| 24 | 00 | row does not reflect draft, analyses or an incomplete plan; "needs action 0" | CLARITY | recorded |
| 25 | 06 | "Register 1.0.0" offered on a template draft that has no alpha id | CLARITY | fixed DX-350 (disabled with its reason; W5 receipt) |
| 26 | 00 / 01 / 02 | 390 px: 00 scrolls sideways; 01 / 02 composer partly off screen | CLARITY | outside the approved viewports (A2 §11.5: 1280 / 1440 / 1680, all PASS in QE-T046); design request (DX-358) |
| 27 | all | breadcrumb never names AI Native | COSMETIC | recorded |

S12-P11 recheck (`QE-W5-walkthrough-recheck`, rerun on `a4d0f0fc`): #8 and #13 still reproduce (recorded design items), #25 is fixed, #26 reproduces at 390 px only. Each item of the A2 §11.4 checklist is mapped to its evidence in `phase-reports/S12_P11.md` §4; S12-P12 adds the two items it left open, both on `5efe9df5` (`phase-reports/S12_P12.md` §3): **long source** (QE-P12-long-source): 203 406 bytes pasted with Control+V plus a typed line, the editor scrolls inside the dock at 1440 × 900 with Save and Check in view, Save stores exactly those bytes, Check passes 7 / 7 gates on them, 262 144 bytes save and check, 262 145 bytes and a multibyte source over the byte limit are refused 413 with "nothing was saved"; **two jobs in parallel** (QE-P12-pacing-reason, QE-P12-concurrent-manual-job): a second probe waits on pacing and 04 says so; a manual run next to a batch is kept apart.

S12-P13 (walk-through style, from the agents' reports on `5efe9df5` / `a4d0f0fc`): the 02 dock at 1280 × 800 and the stale Save reason are fixed (F16); still recorded, unclear or silent: 03 expired gate line "7 PASS · all_pass true · expired …Z" next to its note; `alpha.register_draft` disabled with VALIDATION_REQUIRED, not EXPIRED; 04 shows the source version id only and the comparability verdict only on 05; reading two runs' evidence means pin, read, pin, read ("Tool results: DENIED TOOL_REF_NOT_PINNED", then INSUFFICIENT_BINDING "missing · fact.lane, candidate.evidence, baseline.evidence" with no hint); the contract read lists the FIXED `notional` in `required_pins`; Research Split "span [2026-04-27, 2026-08-14)" does not say warmup; the agent's evidence etag differs from the Evidence Hub's at the same revision; "0 series as facts only" counts series kinds asked; `read_search` on a fixed-profile run says "unavailable right now"; "Tool results: FAILED AI_NATIVE_NOT_READABLE." gives no reason; 03 `authoring.validate` reason has no `data-reason-kind` and the 03 dock Check gives its reason in the title only.

What worked, per the walk-through: the sign-in page with no session; opening a page creates nothing (01 creates the session on the first Send); disabled actions carry reasons; 03 gate results name the exact revision; probe cost and allowance before approval; a refused formula queues nothing and says so.

## Not yet covered by this register

The AI lanes (native provider, QE-P); the CANDLE analysis half of J02, the chart pan / zoom / timeframe on bars and the causal cutoff refusal of J09 (no readable bars on the cell, R5); Research-side entry hooks (BR-09 / BR-86); modes 4 / 5 (consumer gap, DX-339); the Access layer (the cell runs `AUTH_MODE=dev`, so Cloudflare Access is not exercised); a separate load lane; Firefox / WebKit. Hand-off status: `IN_SCOPE_WORK_REMAINS` (A2 §16.4).
