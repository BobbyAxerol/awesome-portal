# AI Native · real browser E2E report (A2 §11, §16.2)

```text
status:   running register · last update 2026-10-30 (S12 P7 + P8 + P9 rechecks DX-337 / DX-338 + P10 DX-339…347 + P11 DX-349…358 + P12 DX-359…363 + P13 DX-364…370 + P14 DX-371…374 + P15 DX-375…381 + P16 DX-382…384 + P17 DX-385…387 + P19 DX-388…391 + P20 DX-392…395, gates QE-3 / QE-4 PARTIAL)
cell:     ai-native-cell on primus-research (DX-319, DX-328), tested commit 5737e24096f323ea3947c97d3afa293e4b7b1d5d, last migration 1723680000181
provider: TEST_ADAPTER (server-side scripted adapter, DX-325); no native provider; no AI lane PASS is claimed (DX-322)
receipts: owner-only files in the cell home (~/.config/ai-native-cell/receipts/5737e24096f3/<test_id>.json, mode 600), never in Git; this table carries their sha256-16
```

191 rows below ran in a real browser (Playwright, headless Chromium) against the cell's real BFF, Control API, portal-api, QuantBT worker, the separate analysis worker (`cell.sh worker separate`, DX-357) and PostgreSQL; the two QE-T004 rows, QE-P13-ops-metrics, the QE-P15 field-manifest, additive, load, quality-cost and dataset-metadata rows QE-P18-backend-reads and QE-P20A-capsule-read are API checks sent from the browser context (lane DOMAIN_API_REAL; their network log is empty or holds only what a page read) and BR-110 is a scripted drill. No `route.fulfill`, no HAR, no stub. Fault rows (J05, J10, J12, QE-P12-runner-restart, QE-P13-worker-restart, QE-P13-provider-off, QE-P14-worker-result, QE-P14-finalize-crash, QE-P15-dispatch-timeout) inject labelled dev-cell faults only: browser offline, `cell.sh compose restart control-api`, `cell.sh compose pause|unpause|kill|start control-api`, a cell psql session holding the manifest table or `research.runs`, `cell.sh compose stop|kill|start ai-native-worker`, the runtime off switch (`cell.sh ai-native off|on`), the provider slot off (`cell.sh adapter off`, then back to `test`); the expiry row runs on a 90 s question card TTL (`cell.sh ttl`, set back to 24 h after it). QF-04-15 runs with `FEATURE_AI_NATIVE_RUN_CANCEL` on in the cell only (`cell.sh flag`, DX-339). Specs: `apps/portal/frontend/e2e/ai-native/real/*.real-spec.ts`, config `playwright.real.config.ts`.

## Images of the tested commit

| Service | Image id |
|---|---|
| control-api (+ python worker) | `sha256:e21f2beb80b223b998b6525f50a497dec07c3bc5518a40a6dc04acc03d1c5b77` |
| portal-api / quant-worker-py | `sha256:2b972733502fbc23fdd9897bb99a2458f986817c0bb7b0098ad6324c64ab6ba6` |
| portal-web | `sha256:fcd718c23f0fbde854ea7d11670df0957c0aa1b9d09be4fe7e7390a250e6c6c6` |
| portal-postgres | `sha256:cf78e76683b9ca8c5733cbbdce6c9262b45b6767934dd0a95e671f9a0fc20685` |
| portal-nats | `sha256:b83efabe3e7def1e0a4a31ec6e078999bb17c80363f881df35edc70fcb6bb927` |

## Receipts

| Receipt (`test_id`) | Requirement | Lane | Actor | Receipt status | Canonical run | sha256-16 |
|---|---|---|---|---|---|---|
| `QE-T003-admin-shell` | QE-T003, QE-T097 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `de0ca9c198ba9768` |
| `QE-T004-researcher-negatives` | QE-T004, QE-T074 | DOMAIN_API_REAL | USER (member) | PASS | none | `42270c63266357b5` |
| `QE-T004-outsider-session` | QE-T004, QE-T073 | DOMAIN_API_REAL | ADMIN (setup) + USER (non-member) | PASS | none | `e0234a44e666753e` |
| `QE-J01-manual-delta-ai-native-ON` | QE-J01, QE-T001, QE-T002 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_fdefe9f0717b2e58266c2ed7d565487e` | `5c9d57473935afb2` |
| `QE-J01-manual-delta-ai-native-OFF` | QE-J01, QE-T001, QE-T002 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_1fbd2d75d25e29ee3e6400aa449bbf9c` | `a154f656d702abbb` |
| `QE-J02-cold-analysis` | QE-J02 | BROWSER_DOMAIN_REAL | USER (cell-researcher) + non-owner negatives | PASS | none | `b1915b1be2ec6515` |
| `QE-J03-imported-draft` | QE-J03 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `16e8108899853854` |
| `QE-J04-fixed-probe` | QE-J04 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_0a5893f714f91d6852eee959ac77ba92` | `ecb2ad7d950eba45` |
| `QE-J05-agent-actions` | QE-J05, QE-J11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_d35c1d4ed9fb3ca285739e3aa68a0fa3` | `505517254bcb7d86` |
| `QE-J06-matched-batch` | QE-J06 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_c06f568b9746d636d89e63b829f475a4` | `827b6813b95c1d0b` |
| `QE-J07-protocol-readout` | QE-J07 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_3f4a57381be2f6e91bcf14a98e42c414`, `rrun_336d41fdd8c9d70a2254a9bcd02eb5be` | `f1bfb4945bbf5a9e` |
| `QE-J08-evidence-next-version` | QE-J08 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_d35c1d4ed9fb3ca285739e3aa68a0fa3` | `aa9c57d67940b379` |
| `QE-J09-permissions-multi-user` | QE-J09 | BROWSER_DOMAIN_REAL | ADMIN, member, outsider, revoked | PASS | none | `9ab256c31442561b` |
| `QE-J10-crash-reconnect` | QE-J10 | BROWSER_QUANTBT_REAL (fault) | ADMIN | PASS | `rrun_bb67e08afebbefb1948ee3760e68d33d` | `c546eea34199fcb4` |
| `QE-J11-long-context` | QE-J11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_3f4a57381be2f6e91bcf14a98e42c414`, `rrun_336d41fdd8c9d70a2254a9bcd02eb5be` | `635fa13a1a029a9f` |
| `QE-J12-flag-off-restore` | QE-J12, QE-T091 | BROWSER_QUANTBT_REAL (fault) | ADMIN | PASS | `rrun_6c3a4d6895191c4afd381de94595449f` | `e15226efeb3150ef` |
| `QF-04-15-run-cancel` | QF-04-15, QE-J10 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_c4075c186bb3c7fcd76b8ca1a16e0a51` | `9381bc8d9aca6def` |
| `QE-W1-cold-import` | QE-T017, QE-T008, QF-02-20 | BROWSER_DOMAIN_REAL | ADMIN (+ signed-out negative) | PASS | none | `887246645fb18095` |
| `QE-W1-02-reject-undo` | QE-T020, QF-02-02, QF-02-04 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `0c8207fa295552e6` |
| `QE-W1-03-agent-reject-apply-check` | QE-T055, QE-T020 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `40e38d7ad534262f` |
| `QE-W1-03-inputs-register-review` | QF-03-11, QF-03-04, QE-T040 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `588a9544b4d744d3` |
| `QE-W1-03-fail-reload-semver` | QE-T022, QF-03-02, QE-T023 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `9e434c3c83884c9f` |
| `QE-W1-03-duplicate-bytes` | QE-T023 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `84ead7e1c1c0066d` |
| `QE-W2-csrf-scope` | QE-T004, QE-T074, QF-BE-10 | BROWSER_DOMAIN_REAL | ADMIN (setup), member, outsider | PASS | none | `9e83b5572ef5afa6` |
| `QE-W2-revoke-artifacts` | QE-T073 | BROWSER_DOMAIN_REAL | revoked (SQL revoke on the cell DB) | PASS | none | `d595498ca618d7b0` |
| `QE-W3-T026-plan-before-approve` | QE-T026 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `4fb3aa84d3ca219d` |
| `QE-W3-T026-approve-cost` | QE-T026 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `7c83e5b637899643` |
| `QE-W3-T027-change-stales-grant` | QE-T027, QF-04-11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | none | `6bc83ccea55e71ea` |
| `QE-W3-T031-two-tabs-one-run` | QE-T031, QF-04-23 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_396b1ba746361c9bf1fb324cc32e41a1` | `6ae2dcbfd863ed28` |
| `QE-W3-T035-steer-revoke-remaining` | QE-T035, QF-04-10, QF-04-12 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_f7c3536b5da4c13c150e5e7aeababa58` | `f35bf26916ad92ad` |
| `QE-W3-T036-backend-continuation` | QE-T036, QF-04-13, QF-04-14 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_a15816d7b282e68f0d2f9cc1470382a1`, `rrun_1c90620ee646cdc1d0e29bc686fe0ada` | `867b3d9b96280d59` |
| `QE-W3-reuse-composer` | QE-T033, QE-T034, QE-T041, QF-04-07 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_9fc42efae11088c662a876e57a52cc99`, `rrun_8481811824fd66e534e580fadac78904` | `b6b68d367b599eb0` |
| `QE-W4-loop-map-counts` | QE-T037, QF-00-07 | BROWSER_DOMAIN_REAL | USER (member), ADMIN | PASS | none | `359e7e175737f35f` |
| `QE-W4-start-brief-composer` | QE-T038, QF-01-06, QF-SH-19 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `2da8ee3600ef9663` |
| `QE-W4-suggestion-no-dispatch` | QE-T028, QF-SH-15 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `d9355773de88bc0a` |
| `QE-W4-question-cancel-refused` | QE-T054, QF-SH-13 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `1394c732e7e1c775` |
| `QE-W4-stream-persistence` | QE-T050, QF-SH-05 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `6eff74f059caea31` |
| `QE-W4-source-switch-mid-stream` | QE-T086, QF-SH-24 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `0b9c04ff6dd90f2b` |
| `QE-W4-read-results-series` | QE-T042, QE-T063 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_d35c1d4ed9fb3ca285739e3aa68a0fa3` | `100eaa252c7f8005` |
| `QE-W4-next-capsule-child` | QE-T043, QE-T068, QE-T075, QF-06-03, QF-06-09, QF-06-12 | BROWSER_QUANTBT_REAL | ADMIN, member (negative) | PASS | `rrun_0a5893f714f91d6852eee959ac77ba92` | `8dbd883f87a65af5` |
| `QE-W4-branch-child-cursor` | QE-T043, QE-T068 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_8481811824fd66e534e580fadac78904` | `aa471d7b822d21cd` |
| `QF-W4-unknown-session-neutral` | QF-SH-31 | BROWSER_DOMAIN_REAL | ADMIN, outsider | PASS | none | `b228df576470cb41` |
| `QE-T046-real-widths` | QE-T046 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_ecf09a73db2b7a4a0175087590d839c5` | `f02df7b546e0eef3` |
| `QE-T047-real-keyboard` | QE-T047, QF-SH-10 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_ecf09a73db2b7a4a0175087590d839c5` | `81a153c138b1906e` |
| `QE-W5-walkthrough-recheck` | walk-through #8, #13, #25, #26 (no QE-T row) | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `6b7a6f95a1106759` |
| `QE-P12-worker-limits` | QE-T078 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `72bfb8bf9d17fd8b` |
| `QE-P12-concurrent-manual-job` | QE-J06 (concurrent manual job) | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_fa9723adeed58f8e7fee010f997b22d8`, `rrun_b948e74166185b89588df51863f76a1c` +3 | `fcbfb4dbb61c88f1` |
| `QE-P12-retrieval-prior-evidence` | QE-T063, QF-GW-19, QF-GW-35, QF-BE-09 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_e5de0b0ecb65977269657df71f4c57b9` | `8f1ce03d128e178c` |
| `QE-P12-long-source` | A2 §11.4 long source | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `c82630533c10c09a` |
| `QE-P12-pacing-reason` | A2 §11.4 two jobs in parallel, QF-04-17 (partial) | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_90e4a744dd66a065d20e9c1d26e45c5b`, `rrun_a0df9192c77c6ae7d4c84ead208fb689` | `5da5802951c26509` |
| `QE-P12-runner-restart` | QE-T036, QF-04-14 | BROWSER_QUANTBT_REAL (fault) | ADMIN | PASS | `rrun_1cdab8a61f1eacf247c65ac7872718a5`, `rrun_29fed419abcdeb33136f63fac54a6dd2` | `ac9710dc9315bc36` |
| `QE-P12-interaction-expiry` | QE-T054, QF-SH-14 | BROWSER_DOMAIN_REAL | USER (cell-researcher) | PASS | none | `07ffbfeb25d550fb` |
| `QE-P13-effective-flags` | QE-T003 | BROWSER_DOMAIN_REAL | ADMIN, USER, outsider | PASS | none | `92f715f54f90d453` |
| `QE-P13-analysis-cancel` | QE-T081, QF-02-14 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `f7369587569c6143` |
| `QE-P13-worker-restart` | QE-T087 (worker side), QF-02-13 | BROWSER_DOMAIN_REAL (fault) | ADMIN | PASS | none | `698a5bfc3fa3c853` |
| `QE-P13-ops-metrics` | QE-T103 (metrics ACL), QF-BE-01 | DOMAIN_API_REAL | ADMIN, USER, outsider | PASS | none | `dcb3a67b1f794582` |
| `QE-P13-dock-1280` | QE-T046 (02 dock, F16) | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `15561eb3cbde42d5` |
| `QE-P13-provider-off` | QE-T076 (provider OFF) | BROWSER_DOMAIN_REAL (fault) | ADMIN | PASS | none | `30ab687e913327cb` |
| `QE-P13a-T057-gateway-refusals` | QE-T057, QF-GW-37 (partial) | BROWSER_DOMAIN_REAL | USER (cell-researcher) | PASS | none | `de6c9ea685fa3469` |
| `QE-P13a-T076-provider-policy` | QE-T076 (TEST_ADAPTER), QF-SH-32 / 33 (partial) | BROWSER_DOMAIN_REAL | USER (cell-researcher) | PASS | none | `d303e53ddb9a9692` |
| `QE-P13a-T065-T066-packs` | QE-T065, QE-T066 | BROWSER_DOMAIN_REAL | USER (cell-researcher) | PASS | none | `9ea28f70c9685a1a` |
| `QE-P13a-T069-T071-checkpoints` | QE-T069, QE-T071 | BROWSER_DOMAIN_REAL | USER (cell-researcher) | PASS | none | `4974694964304428` |
| `QE-P13a-T070-cross-user` | QE-T070 (draft path) | BROWSER_DOMAIN_REAL | USER, outsider | PASS | none | `5ea73104a222fb93` |
| `QE-P13b-03-expired-ttl` | QE-T022, QE-T023, QF-03-02 | BROWSER_QUANTBT_REAL | ADMIN | PASS | none | `44f283bc7f1ad656` |
| `QE-P13b-04-binding-runtime` | QE-T006, T010, T011, T019 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_b23180cbff4950d23c6040909ba0ba5b` | `f71b520ff51c7b81` |
| `QE-P13b-research-split-search-freeze` | QE-T012 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_b23180cbff4950d23c6040909ba0ba5b` | `e2c46e7f3db4aae2` |
| `QE-P13b-05-baseline-confounded` | QE-T064, QF-05-11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_b23180cbff4950d23c6040909ba0ba5b` | `dcbf979210bc6ac9` |
| `QE-P13b-04-same-key-conflict` | QE-T030 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_ce7b3e4fd94c955af0e49841146f8222` | `cad1a919619dbb18` |
| `QE-P13b-05-baseline-intended` | QE-T064, QF-05-11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_ce7b3e4fd94c955af0e49841146f8222`, `rrun_b23180cbff4950d23c6040909ba0ba5b` | `98a96b2fac14dcbb` |
| `QE-P13c-T066-run-packs` | QE-T066 (Q), QF-GW-41 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_62e4d3c150cd475a789639c89b4ce066`, `rrun_fa9723adeed58f8e7fee010f997b22d8` | `9b4fe9a97c00c6cc` |
| `QE-P13c-T052-diagnose` | QE-T052 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_62e4d3c150cd475a789639c89b4ce066` | `9bcca82168b5fbc0` |
| `QE-P13c-T062-T070-run-reads` | QE-T062 (first pages), QE-T070 (evidence cache) | BROWSER_QUANTBT_REAL | ADMIN, USER, outsider | PASS | `rrun_fa9723adeed58f8e7fee010f997b22d8` | `ef60421f20bbbdb4` |
| `QE-P14-worker-result` | QE-T079 (DX-371) | BROWSER_DOMAIN_REAL (fault) | ADMIN | PASS | none | `23d36d750cb9af4c` |
| `QE-P14-finalize-crash` | QE-T080 (DX-372) | BROWSER_DOMAIN_REAL (fault) | ADMIN | PASS | none | `f3f3f78f9b8bd298` |
| `QE-P14-history-paging` | QE-T062 (full history), QF-GW-12, QF-GW-09 (partial) | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_fa9723adeed58f8e7fee010f997b22d8` | `de4dcf1f32d30ee9` |
| `QE-P14-checkpoint-records` | QE-T069 (uncertainty, DX-373) | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_d35c1d4ed9fb3ca285739e3aa68a0fa3` | `8c47570a66c81a46` |
| `QE-P14-research-smoke-ON` | QE-T094 (flag ON reference) | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_fdefe9f0717b2e58266c2ed7d565487e` | `b1e199373cf134ad` |
| `QE-P14-research-smoke-OFF` | QE-T094 (flag OFF) | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_fdefe9f0717b2e58266c2ed7d565487e` | `5a9d6972caba3bd1` |
| `QE-P15-gateway-lanes` | QE-T051, QE-T089, QF-GW-07, QF-GW-09 | BROWSER_QUANTBT_REAL | ADMIN, USER, outsider | PASS | `rrun_8ab747b754f8e1faf90efff1d499dc44` | `0bbcc5e87c7b8d6e` |
| `QE-P15-report-readonly` | QE-T090 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_70e9b6570d439cd01d7573225e1cfe67` | `2667a5d86119d9f1` |
| `QE-P15-dispatch-timeout` | QE-T032 (thanhvuong half), QF-04-16 | BROWSER_QUANTBT_REAL (fault) | ADMIN | PASS | `rrun_71f226cce9cbe80204896c9f6bb741b2` | `7f334e8395a1e315` |
| `QE-P15-field-manifest` | QE-T061 | DOMAIN_API_REAL | ADMIN | PASS | `rrun_70e9b6570d439cd01d7573225e1cfe67`, `rrun_544af0c6dbb7537b674e79bde2fa0284` +1 | `de7e9dd7388c1135` |
| `QE-P15-additive` | QE-T093 | DOMAIN_API_REAL | ADMIN | PASS | `rrun_70e9b6570d439cd01d7573225e1cfe67` | `ef40516d9b6d47b4` |
| `QE-P15-load` | QE-T083, QE-T082 (aggregate half) | DOMAIN_API_REAL | ADMIN, USER, outsider | PASS | `rrun_d856f12d94500186179e5d99df8d19ef`, `rrun_ac051ae114dddaf306dc7623d9c7b507` | `f77e93a3474641d6` |
| `QE-P15-quality-cost` | QE-T072 | DOMAIN_API_REAL | ADMIN | PASS | `rrun_0820b6847d428de0aaaa25d97e618581` | `d45dbd1524a3c276` |
| `QE-P15-dataset-metadata` | QE-T005 (metadata half) | DOMAIN_API_REAL | ADMIN | PASS | none | `fba7e923f96d3be4` |
| `QE-P16-causal-cutoff` | QE-T067, QE-J09 (causal half) | BROWSER_DOMAIN_REAL | ADMIN | PASS | `rrun_5cfcc56ee9cda30550127ddc6551afbf` | `2ca0782cec1fab17` |
| `QE-P17-gateway-reads` | QE-T048, QF-GW-04 … 36, F19 | BROWSER_QUANTBT_REAL | ADMIN, outsider | PASS | `rrun_a9a0f6b1553da5df624f92b5de2114e4` | `a421234f3bfa6758` |
| `QE-P17-gateway-batch` | QE-T048, QF-GW-29 … 31 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `8017d3123855e69c` |
| `QE-P17-stop-after-receipt` | QE-T048, QF-GW-24, QF-GW-40 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `f537b5c662d41024` |
| `QE-P18-loop-map` | QE-T048, QF-00-01 … 06 | BROWSER_DOMAIN_REAL | ADMIN, outsider | PASS | none | `61f9677464c4e6af` |
| `QE-P18-backend-reads` | QE-T048, QF-BE-05 … 08 | DOMAIN_API_REAL | ADMIN, outsider | PASS | none | `55a10138455e65ae` |
| `QE-P18-task-controls` | QE-T048, QF-SH-06 … 08 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `ae7f07e08388b323` |
| `QE-P19A-assessment` | QF-BE-11 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `bd27055b9877bd0a` |
| `QE-P19A-attachments` | QF-SH-17 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `a636fae2c62c8f3b` |
| `QE-P19A-chips` | QF-SH-16 | BROWSER_DOMAIN_REAL | USER | PASS | none | `2e251395238db740` |
| `QE-P19A-choose-data` | QF-01-01 | BROWSER_DOMAIN_REAL | USER | PASS | none | `b0fdb8b7f31341a4` |
| `QE-P19A-clock-clear` | QF-01-03 | BROWSER_DOMAIN_REAL | USER | PASS | none | `d0a79075f2ef9b6c` |
| `QE-P19A-conflict` | QF-SH-30, QF-SH-04, QF-01-01 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `1e5b542a0ba50e71` |
| `QE-P19A-counterexamples` | QF-01-12 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `cfd5b46253e07c60` |
| `QE-P19A-draft-entries` | QF-01-07 | BROWSER_DOMAIN_REAL | USER | PASS | none | `ed495bce86b7f82a` |
| `QE-P19A-evidence-link` | QF-SH-38 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `81b241249624d914` |
| `QE-P19A-expand` | QF-SH-18 | BROWSER_DOMAIN_REAL | USER | PASS | none | `e0223c21e8e44bef` |
| `QE-P19A-gap` | QF-SH-29 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `59c1cc14092229e6` |
| `QE-P19A-identity` | QF-SH-23 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `c268ec461870d467` |
| `QE-P19A-import` | QF-01-08 | BROWSER_DOMAIN_REAL | USER | PASS | none | `2bf6bda1f9f270fe` |
| `QE-P19A-keys` | QF-SH-03 | BROWSER_DOMAIN_REAL | USER | PASS | none | `66e7574713eb3565` |
| `QE-P19A-mode` | QF-SH-04 | BROWSER_DOMAIN_REAL | USER | PASS | none | `8701d2ed13ce9144` |
| `QE-P19A-pin-run` | QF-01-04 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `f51b5bd89197155e` |
| `QE-P19A-provider` | QF-SH-32, QF-SH-33 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `b733d7b447e5da09` |
| `QE-P19A-quick-probe` | QF-01-10 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `3303ec550e13d2e2` |
| `QE-P19A-reconnect` | QF-SH-29 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `7ec962682a74713e` |
| `QE-P19A-reply` | QF-SH-11 | BROWSER_DOMAIN_REAL | USER | PASS | none | `296549e8ea6b9f01` |
| `QE-P19A-send-actions` | QF-SH-02 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `cbf282caba1b159b` |
| `QE-P19A-skip` | QF-SH-12 | BROWSER_DOMAIN_REAL | USER | PASS | none | `b12a995741677165` |
| `QE-P19A-steps` | QF-SH-20 | BROWSER_DOMAIN_REAL | USER | PASS | none | `fb3a2706b82c6cfc` |
| `QE-P19A-tabs` | QF-SH-21 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `3371243e920c4811` |
| `QE-P19A-test-claim` | QF-01-11 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `84e7dc126975e801` |
| `QE-P19A-unpin` | QF-01-05 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `d38c40bb41559ac4` |
| `QE-P19A-usage` | QF-SH-35 | BROWSER_DOMAIN_REAL | ADMIN, USER | PASS | none | `3f03fd1e7b977ba6` |
| `QE-P19B-adapter-boundary` | QF-GW-38 | BROWSER_DOMAIN_REAL | USER | PASS | none | `d1143e57e8d6f134` |
| `QE-P19B-analysis-approval` | QF-02-31 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `2d187970f4f830f1` |
| `QE-P19B-analysis-card` | QF-02-12, QF-02-17, QF-02-27, QF-02-28 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `2fb7bc66a2c93d9f` |
| `QE-P19B-analysis-rows` | QF-02-15 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `2073e1d79ffe344e` |
| `QE-P19B-apply-review` | QF-02-01, QF-02-03, QF-02-24 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `8eb449b3b8cb5513` |
| `QE-P19B-branch-to-edit` | QF-02-33 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `0ae19c9f5084d5c6` |
| `QE-P19B-cas-conflict` | QF-02-07, QE-T020 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `10dcae6a8ec9e5f5` |
| `QE-P19B-cold-create` | QF-02-19 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `99f6ef3e7230beeb` |
| `QE-P19B-cold-pick` | QF-02-21 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `3a6c9b94e88e9612` |
| `QE-P19B-fe-branch-moves` | QF-02-33 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `9f7b0a8ef2b3da6c` |
| `QE-P19B-fe-formula-dataset` | QF-02-12 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `c6356c1d5b069997` |
| `QE-P19B-fe-preview-words` | QF-02-01 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `19102dbc9966984a` |
| `QE-P19B-fe-review-diff-dock` | QF-02-03 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `d882d7ecbde093eb` |
| `QE-P19B-gateway-errors` | QF-GW-37, QE-T057 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `df2afe912839331d` |
| `QE-P19B-gateway-tools` | QF-GW-03, QF-GW-15, QF-GW-16, QF-GW-17, QF-GW-20, QF-GW-21, QF-GW-23 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_acbb1b9beff8fe895d5d9271602bfc62` | `343fa431b4c9c6c0` |
| `QE-P19B-market-context` | QF-02-10 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `58d3e2e33a94e9f9` |
| `QE-P19B-quick-probe` | QF-02-29 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `04b261d472cc4d3d` |
| `QE-P19B-r5-absence` | QF-02-05, QF-02-06, QF-02-08, QF-02-11, QF-02-12, QF-02-16 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `634405eef68bd609` |
| `QE-P19B-stale-regenerate` | QF-02-26 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `4d64e9373186414d` |
| `QE-P19C-align-digest` | QF-03-16, QF-03-07 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `6c62e4f2482c1b2f` |
| `QE-P19C-batch-review` | QF-04-03, QF-04-18, QF-04-20, QE-T026 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_21dfceaa818c87407c5102e1ac6c3857`, `rrun_002af394a8ab99729444f46c07c77007` | `26532f866427cadf` |
| `QE-P19C-branch-check` | QF-03-09, QF-03-18, QF-03-21 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `fe27b03a66d25268` |
| `QE-P19C-dock-run-stop` | QF-04-05, QF-04-25, QF-04-21 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_97acae9083055259fd4b83710a942da4` | `3d10df76c301be77` |
| `QE-P19C-fix-problems` | QF-03-12 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `decb69e02186af5a` |
| `QE-P19C-gate-chips` | QF-03-03 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `eaf45f7a1f54c95a` |
| `QE-P19C-open-progress` | QF-04-21 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_97acae9083055259fd4b83710a942da4` | `bc5bd8f6d3f671ff` |
| `QE-P19C-plan-head` | QF-04-19, QE-T027 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `1a15eab334b797be` |
| `QE-P19C-plan-superseded` | QF-04-19 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `3a9a78b5cb677327` |
| `QE-P19C-register-stage` | QF-04-06 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `2e0e94d2f9c5626c` |
| `QE-P19C-register-stage-after` | QF-04-06 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `356452c221eb6388` |
| `QE-P19C-same-bytes` | QF-03-05, QE-T023 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `fe7ffb007084b122` |
| `QE-P19D-branch-scope` | QF-SH-09, QF-06-13, QF-06-17 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_3f4a57381be2f6e91bcf14a98e42c414` | `92ef7ab054d21a77` |
| `QE-P19D-capsule-list` | QF-06-11 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `7f65826d7a164793` |
| `QE-P19D-chart-absence` |  | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `6a3ff4e792276ed4` |
| `QE-P19D-core-records` | QF-05-09, QF-05-10 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_64a48375a5d7640a7083127ce0bf9b8b` | `5d1d1be7a81d1cec` |
| `QE-P19D-dataset-chart-state` |  | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `78cf1d7611822324` |
| `QE-P19D-lane-conflict` | QF-05-03 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_ef64629236e97e0a7b64f525c592539d` | `10649a31871945c9` |
| `QE-P19D-next-decisions` | QF-06-06, QF-06-07, QF-06-08 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `3f443ff7fc8d6217` |
| `QE-P19D-next-source` | QF-06-04, QF-06-05, QF-06-15 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `5cbd18021236fbdf` |
| `QE-P19D-provider-consent` |  | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `93b7b80ac8065baa` |
| `QE-P19D-read-batch` | QF-05-18 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_8815386f44b835603c9d055b6b838f39`, `rrun_de720440bf282860184d4393d9eda21b` | `85a276ddb55b3b76` |
| `QE-P19D-read-cold` | QF-05-15 | BROWSER_DOMAIN_REAL | ADMIN | PASS | `rrun_002af394a8ab99729444f46c07c77007`, `rrun_21dfceaa818c87407c5102e1ac6c3857` | `0dfd05052ff9158e` |
| `QE-P19D-read-lanes` | QF-05-03 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_8ab747b754f8e1faf90efff1d499dc44`, `rrun_3f4a57381be2f6e91bcf14a98e42c414` | `bf47572623d2689e` |
| `QE-P19D-read-nav` | QF-05-04, QF-05-13, QF-05-14, QF-05-16, QF-05-23 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_d35c1d4ed9fb3ca285739e3aa68a0fa3` | `2e8ceda30995c692` |
| `QE-P19D-read-prepare` | QF-05-17 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `4a377f0f90531a91` |
| `QE-P19D-read-readout` | QF-05-12 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_9a30474469aef9e624ce2181980a944a` | `d6242a68c5bb8d91` |
| `QE-P19E-bars-tools` | QF-GW-22, QF-GW-26 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `eb0e13c659255c0e` |
| `QE-P20A-ask-follow-up` | QF-04-24 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_9f4896f3984da108033fc09cf5e1a181` | `3832a39b78a426e7` |
| `QE-P20A-capsule-read` | QF-BE-03 | DOMAIN_API_REAL | ADMIN, USER | PASS | none | `1233022af46042f6` |
| `QE-P20A-choose-data` | QF-01-02 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `bee33f343c0fe06b` |
| `QE-P20A-clear-range` | QF-02-09 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `e57b0d85da2c1710` |
| `QE-P20A-continue-analysis` | QF-02-22 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `a09b4a23003a7cb9` |
| `QE-P20A-import-source` |  | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `adaa6d7116ec9f0f` |
| `QE-P20A-library` | QF-SH-36 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `28bd2d1f091785bc` |
| `QE-P20A-next-actions` | QF-06-16 | BROWSER_QUANTBT_REAL | ADMIN | PASS | none | `7522f276bdfaf869` |
| `QE-P20A-next-records` | QF-06-14 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_9f4896f3984da108033fc09cf5e1a181` | `d6a5df57ab656058` |
| `QE-P20A-preferences` | QF-BE-12 | BROWSER_DOMAIN_REAL | USER, ADMIN | PASS | none | `fde61c117faff81e` |
| `QE-P20A-read-again` | QF-00-10 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `f8b72695b4fa7e16` |
| `QE-P20A-read-cancel-home` | QF-05-20 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_1314b46e1c0c5661224b7e4829eddc43` | `3912bb3b12059a2c` |
| `QE-P20A-read-dock` | QF-05-21 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_ede0622b69b3bd37f3f195b639ea85e9` | `dd22d81ecc77f05e` |
| `QE-P20A-read-nav` | QF-05-22 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_ede0622b69b3bd37f3f195b639ea85e9` | `9f051dab18db866b` |
| `QE-P20A-refine-rows` | QF-03-17, QF-03-19 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `a5cb3222dfd1e6f5` |
| `QE-P20A-route-chip` | QF-SH-22 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `52f3ecb0bc2b88b3` |
| `QE-P20A-seed` |  | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_5dfba9532b597ed18c306be37d4c1ead`, `rrun_85363044cf9385cb6b6f3a209a02a5c0` | `76842fcaa393dbb1` |
| `QE-P20A-start-actions` | QF-01-13 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_9f4896f3984da108033fc09cf5e1a181` | `fa15340f66c6d029` |
| `QE-P20A-start-dock` | QF-01-14 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `983f89a0862dd16b` |
| `QE-P20A-verify-actions` | QF-04-22 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_9f4896f3984da108033fc09cf5e1a181` | `e317d82f4408a831` |
| `QE-P20A-write-actions` | QF-02-30 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_9f4896f3984da108033fc09cf5e1a181` | `d6ebff1588552fd3` |
| `QE-P20A-write-details` | QF-02-32 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `d5fb6e54e424a264` |
| `QE-P20B-attach-acl` | QF-SH-17 | BROWSER_DOMAIN_REAL | USER (non-member), ADMIN, USER | PASS | none | `1af8308ef17956b7` |
| `QE-P20B-attach-cutoff` | QF-SH-17, QE-T067 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `4a0a2d568e552ff9` |
| `QE-P20B-digest-fault` | QF-03-07 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `582e1a02645ec28a` |
| `QE-P20B-gateway-reads` | QF-GW-03, QF-GW-16 | BROWSER_DOMAIN_REAL | ADMIN, USER (non-member) | PASS | none | `4cdefba6ce317ecc` |
| `QE-P20B-kit-map` | QF-GW-38, QE-T049, QE-T050, QE-T060 | BROWSER_DOMAIN_REAL | ADMIN | PASS | `rrun_ede0622b69b3bd37f3f195b639ea85e9` | `952c19fb2eddeced` |
| `QE-P20B-nav-lane` | QF-05-14, QE-T044 | BROWSER_DOMAIN_REAL | ADMIN | PASS | `rrun_ede0622b69b3bd37f3f195b639ea85e9` | `5b761f8dd553e91e` |
| `QE-P20B-pacing-permit` | QF-04-17, QF-04-20 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_a01b5d7bbad2aee2d342dfaa26c345b8`, `rrun_dff5d39410a33e9ce887fac9dfc701dc` | `0701148b33379746` |
| `QE-P20B-pin-next-turn` | QF-01-05 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `3086be1e8dc730dc` |
| `QE-P20B-quota-retry` | QF-04-17, QF-04-20 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_92704f2fea160bad724bba075a8f2820` | `35c42846b26b7020` |
| `QE-P20B-readout-review` | QF-05-12 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_6b4081c068bdd639fb9dfba997403c58` | `beb6b27539eb1ab6` |
| `QE-P20B-regenerate-head` | QF-02-26 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `d08b542fba6fc7a9` |
| `QE-P20B-unknown-lookup` | QF-04-21 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_e103bffd4b2a5b93053ea4fa69f4dbec` | `281501b4fdab3208` |
| `BR-110-drill` (scripted, `receipts/br110-5737e24096f3/summary.txt`, step 4.4 read check) | QE-J12, BR-110 | OPS_DRILL | operator | PASS | none | `59e32c420468c53c` |

All receipts were written on the images above, built from the committed head `5737e240` by `cell.sh export` on fresh cell volumes (teardown, same env, data snapshot and flags; the fresh start of DX-374). 130 of the 132 spec runs passed on their first run; the 2 failures and the specs an independent grade corrected were rerun on the same images, `S12_P20.md` §3 names each one, and each failed attempt stays in `failed_attempt_refs`. Receipts that still carry a limitation sentence written before a rebuild ("fails on the 45b95065 images", QE-P12-pacing-reason's "on the d1113d4a images the 04 checks fail") PASS on `f73fdb09`; those sentences no longer apply.

A receipt status PASS means every assertion the spec makes held on the cell; it is not the A2 journey verdict. Where a step was driven through the API instead of the screen, or not driven, the journey text below says so, and the A2 Pass line is judged in the next table.

Receipt fields (A2 §16.2): every receipt carries `tested_head_sha`, `app_build_digests`, `cell_id`, `last_migration`, `test_id`, `mapped_requirement_ids`, `lane`, `status`, `actor_roles`, `provider_mode`, `assertions` and `network`. `canonical_run_refs` is absent where no run is made (none); `limitation` is absent in QE-J01-manual-delta-ai-native-OFF, QE-J01-manual-delta-ai-native-ON, QE-J04-fixed-probe, QE-T003-admin-shell, QE-T004-outsider-session, QE-T004-researcher-negatives; the network log is empty in QE-P13-ops-metrics, QE-P15-additive, QE-P15-dataset-metadata, QE-P15-field-manifest, QE-P15-load, QE-T004-outsider-session, QE-T004-researcher-negatives (API checks). Since S12-P10 (DX-340) every receipt also carries `qualification_id`, `actor_role`, `actor_pseudonyms`, `workspace_ref` (pseudonym), `data_snapshot_refs`, `engine_release_ref` (where QuantBT ran), `command_ids`, `request_ids`, `persistence_assertion_refs` and `expected_source_refs` (a PASS without them is refused by the writer), `trace_refs`, `failed_attempt_refs`, `console_summary`, `failed_network_summary`, `environment` (OS, browser, Playwright, config digest) and `feature_snapshot`; `blocked_by` where a blocker applies. Every attempt keeps its trace and screenshots under `attempts/<qualification_id>/` (mode 600), so a failed attempt is kept next to the passing one, and a redacted `<test_id>.shareable.json` (typed ids hashed) is written beside each receipt.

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
| QE-J09 | revoke blocks SSE / late reply / tool / dispatch; causal scope refuses the future; counts and errors leak nothing | MET | revoke and no-leak met; QE-P16-causal-cutoff refuses the future through data and notes on a bound cutoff, an analysis after the retrospective switch writes new exposure; the DATASET binding reads no bars (R5), so the refusal is what is proven, not a bar value |
| QE-J10 | persisted state restored, stale worker fenced, no blind resubmit, no half-committed artifact, stopping the agent does not cancel a run | NOT MET (partial) | restore and one run met; the analysis worker crash mid-job fails the attempt typed with no artifact and a late report moves nothing (QE-P13-worker-restart, QE-P13-analysis-cancel); a second worker replica's fencing token is unit-only; a crash at artifact finalize and stop-agent not injected on the cell |
| QE-J11 | scope / coverage checkable, refs right after summary, exposure kept, review retry does not rerun the backtest, usage counted once | MET | review failure → retry review in J05 (receipt maps QE-J11): READY on retry, runs 1 before and after |
| QE-J12 | rollback deletes no canonical run, no execution side effect, nothing uncontrolled while off, the admitted run continues under its owner | MET | runtime off switch without a restart (DX-344): the admitted run COMPLETED under Research, AI Native rows unchanged while off and equal after; the env flag path still restarts control-api (F12) |

Seven of twelve journeys meet their A2 Pass line (J03, J04, J05, J06, J09, J11, J12; the second recheck, DX-338, found J01, J03 and J04 rested on checks no receipt contains; J03 is met again on the S12-P11 receipts, J06 on the S12-P12 receipts, J04 on the S12-P13 receipts). This is why gates QE-2, QE-3 and QE-4 are PARTIAL and the hand-off status is `IN_SCOPE_WORK_REMAINS`.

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

**S12-P14 · worker result admission, finalize crash, full history, checkpoint records, manual OFF / ON smoke (DX-371…374).** Six new receipts on `9e9b66fc` (fresh cell volumes) plus J05 with the review-recovery checks:
- QE-P14-worker-result: in the separate worker the job's own result is admitted (code digest = the analysis's, job digest = the staged job.json recomputed in the test, artifact bytes = the stored 0600 file); with control-api paused, an edited code digest ends FAILED `WORKER_RESULT_MISMATCH` with nothing admitted and an edited artifact byte `NOT_PERSISTED ARTIFACT_DIGEST_MISMATCH`; 02 reads both after reload (DX-371).
- QE-P14-finalize-crash: a psql session holds the manifest table so the ingest moves the file and waits on its INSERT; control-api SIGKILL there leaves nothing committed; the restart ingests the kept result once (one READY manifest, file 0600, directory 0700; DX-372).
- QE-P14-history-paging: the scripted `read_history` pages the Delta alpha's lineage one entry per page to its complete last page, reads the EQUITY_OOS series whole (8 values = `GET /evidence/series`) and stops typed on a fixed-profile run's trial search; the closing line comes back after reload.
- QE-P14-checkpoint-records: PROPOSED records ride in checkpoint 1 as PROPOSED; after the person rejects the decision, the rebased checkpoint reads REJECTED and the observation still PROPOSED (DX-373).
- QE-P14-research-smoke-ON / -OFF: eleven manual Research screens with the flag ON and then OFF, same roots, reads and exact strings (Compare keeps every ON value and adds the rows of Delta runs made between the passes), no AI Native request with the flag off; the QE-J01 OFF Delta run has the ON run's requested spec digest, profile and evidence headline.
- QE-J05-agent-actions: with the first review FAILED_PROVIDER, Evidence Hub, toolbar Replay and Compare open; after a control-api restart the review still reads FAILED_PROVIDER and Retry review makes it READY (QE-T088, QF-05-24).
- BR-110 drill on `9e9b66fc`: 73 tables · 7 261 rows (fresh volumes), row-count, facts and content diff 0; the restored copy read through the control-api analysis repository, 4 staged artifacts MATCH their bytes on the volume.
- The first closing run on `9c4d2dcd` (the accumulated volumes) is kept as the record of DX-374: New Run's Alpha select lacked the built-in alpha (first registry page only), and two specs waited wrongly (fixed in `9e9b66fc`).

**S12-P20 · the 34 rows left that the cell can reach (DX-392…395).** 34 new receipts on `5737e240` (fresh cell volumes), all 34 rows graded by two reviewers who did not see the authors' verdicts.
- QE-P20A: Read again, route chip, library, 01 dock, cold 02, rows on 02, 03, 04, 05 and 06, Settings, capsule read.
- QE-P20B: attachment ACL and cutoff, digest refusals under a labelled fault, gateway reads, kit map, nav lane, pacing permit, pin on the next turn, quota retry, readout review, Regenerate on the head, unknown lookup.

**S12-P19 · 01–06 and the gateway through the action matrix (DX-388…391).** 74 new receipts on `86450f04` (fresh cell volumes), each of the 104 rows graded by two reviewers who did not see the authors' verdicts.
- QE-P19A: composer, attachments, conflict, interaction, shell, data, start, provider, assessment. An unreadable attachment is now refused; a CONTRADICTED assessment and another user's are refused too.
- QE-P19B: apply and review, CAS conflict, stale and regenerate, cold entry, branch and probe, market context, analysis card, rows and approval, gateway tools, adapter boundary.
- QE-P19C: gate chips, alignment digest, same bytes, branch and Check, dock run and stop, register stage, batch review, plan head.
- QE-P19D: read lanes, cold entry, navigation, readout, prepare, batch, core records, next decisions and source, capsule list, branch scope, provider consent, chart absence, dataset chart state.
- QE-P19E-bars-tools: `market.find_episodes` and `preview.request` on a DATASET context give typed refusals; a positive answer needs bars (R5).

**S12-P17 · gateway tools, the entries of 00, read routes and task controls on the cell, F19 closed (DX-385…387).** Six new receipts on `267c4869` (fresh cell volumes).
- QE-P17-gateway-reads: `read_more` and `read_resolve_validation` through the gateway on a run: capabilities, list, split, replay, compare, run progress and readout compared with the person's own reads, `authoring.read_validation` names the Check. An outsider's pin of the admin's DRAFT now reads DENIED (F19, DX-385).
- QE-P17-gateway-batch: `experiments.read`, `.steer` and `.review_remaining` on 2 × 2 compiled plans; each head compared with GET /experiments/{id}, commands unchanged.
- QE-P17-stop-after-receipt: Stop after a committed `draft.propose_change`, then Retry: the tool is asked twice, one proposal exists.
- QE-P18-loop-map: Start, Show more, Explore capabilities, Open 05 Read, Discuss a run with its ACL, Resume with the view context and the event cursor.
- QE-P18-backend-reads: activity paging, experiment, plan, command, draft and authoring reads compared with the writes, another user refused on each (404).
- QE-P18-task-controls: Pause, Steer, Resume, Stop on Activity; the note reaches the next attempt.
- Correction: the run column of the receipts table above still named runs of earlier cell volumes on 39 rows of the P16 table while the hand-off said it listed the closing pass; every cell is now rewritten from the receipts.

**S12-P16 · the causal cutoff reaches a real task, session usage reads PARTIAL (DX-382…384).** One new receipt on `3c47b140` (fresh cell volumes).
- QE-P16-causal-cutoff: a DATASET context with a cutoff, an alpha with a run and a saved brief pinned. Contrast: in a CHAT task the reads pass and the plan carries the brief. From 03's composer (`authoring.request`): a read inside the cutoff passes, a read past it and `profiles.read` are DENIED `AI_NATIVE_ANALYSIS_CUTOFF_REFUSED` with no card, the brief leaves the plan (`NOT_ADMITTED`, excluded `CUTOFF_UNKNOWN`). Two attachments travel as ids only. A checkpoint after a turn naming a future note holds neither that note nor the brief. After the retrospective switch an analysis writes new exposure and the same reads pass; the exposure already recorded stays. Building this found that the rule never bound in a real task (F29, DX-382); the limits are in DX-383 (QE-T067, J09).
- QE-P13a-T069-T071-checkpoints now asserts that a session with one UNKNOWN task reads PARTIAL on the usage read and the snapshot (QE-T071, DX-384).

**S12-P15 · load, the race it found, gateway lanes, the field manifest, additive fields, quality / cost (DX-375…381).** Eight new receipts on `f73fdb09` (fresh cell volumes).
- QE-P15-gateway-lanes: on a WFO Delta run the scripted model reads spec, search, freeze and lineage with `lane=CURRENT_SOURCE`, revisions = the sources; the current-source search paged to its complete last page (10 pages at limit 1); the evidence bundle read in each lane on its own, a continuation of one lane refused in the other (`READ_CONTINUATION_INVALID`, no card); a member's and an outsider's outcomes equal their own direct Research reads (QE-T051, T089).
- QE-P15-report-readonly: `research.read_report` DENIED `TOOL_NOT_IN_TASK_SUBSET`, no card, no report row, the later reads run; the person's manual Report read adds no row (QE-T090).
- QE-P15-dispatch-timeout: `research.runs` held by a labelled fault: the create answers 5xx after send, the command goes OUTCOME_UNKNOWN, two automatic reconciles then only Reconcile, no Retry dispatch, 0 runs; after the release the person's Reconcile admits the one run (QE-T032 thanhvuong half, QF-04-16; past the preflight TTL stays R1).
- QE-P15-field-manifest: 29 reader operations on fixed, imported and WFO runs against the manifest (13 908 rows): 13 460 observed paths, 0 drift, 11 of 12 groups; `alpha_source_version` is the manifest's own typed gap (QE-T061).
- QE-P15-additive: real bodies on the built consumer: additive fields and unknown states refused typed, never read as known; an unknown run status keeps the pacing slot held (QE-T093; F27, request C4).
- QE-P15-load: inside the envelope of DX-378, every SLO met: 30 turns p95 1 371 ms, 6 analyses through the governor with one cancel, 2 Delta runs at once, worker 22 / 1024 MiB, 0 5xx, nothing left behind (QE-T083, the aggregate half of QE-T082). The DB lane, run for the first time, found the race F28 (DX-376); 8 of 8 after the fix.
- QE-P15-quality-cost: the eight benchmark groups, 13 cases, through the cell gateway on the scripted adapter, every attempt labelled TEST_ADAPTER, estimate apart from the counters, the native column NOT_RUN · BR-10 (QE-T072).
- QE-P15-dataset-metadata: a DATASET context carries Research's `bar-metadata` verbatim (168 of 168 bars, revision, UTC, no gap list claimed); off-grid and unpublished ranges refused typed; the bar page is empty with the typed R5 reason (QE-T005 metadata half).
- BR-110 drill on `3c47b140`: 73 tables · 9 326 rows (fresh volumes), row-count, facts and content diff 0; the restored copy read through the control-api analysis repository, 9 staged artifacts MATCH their bytes on the volume.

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
| F19 | A ref nobody here can read shows BOUND: an outsider's pin of another user's DRAFT read source BOUND while every read was refused; the session usage line read REPORTED while one task was UNKNOWN | AI Native BE (honesty) | fixed: usage half DX-384 (QE-T071), DRAFT half DX-385 (`QE-P17-gateway-reads`: the source component reads DENIED, no digest of the draft in the snapshot) |
| F20 | A member's own registered alpha with no run could not be read anywhere in AI Native (alpha reader NOT_AVAILABLE_IN_PROCESS, BR-20; Run Library fallback empty); the Run Library lists admin-workspace runs to a member whose per-run reads answer 404 | AI Native BE + Research read model | alpha half fixed (DX-388); the Run Library half stays with the BR-20 owner |
| F21 | The worker container (PID 1) does not act on SIGTERM, so `docker stop` / `compose restart` waits out the 10 s grace and a short job finishes inside it | cell (worker image) | recorded (DX-367); the crash case is `compose kill` |
| F22 | The analysis ingest admitted whatever package, code digest and job digest a worker result reported | AI Native BE defect | fixed (DX-371): a result that admits anything must be the job's (package of the subject, the analysis's code digest, the canonical digest of the staged job); FAILED `WORKER_RESULT_MISMATCH` otherwise; QE-P14-worker-result |
| F23 | Stored artifact directories were 0755 (files 0600) | AI Native BE defect | fixed (DX-372): directories 0700; QE-P14-finalize-crash |
| F24 | A rebased checkpoint kept a decision PROPOSED after the person rejected it on the profile route | AI Native BE defect | fixed (DX-373), failing-first unit test; QE-P14-checkpoint-records |
| F25 | New Run lists only the first registry page; in a workspace with more than 200 registered versions the built-in alpha is missing from the Alpha select | Research FE defect (outside the scope guard) | request C3 with the hunk (DX-374); the closing run uses fresh cell volumes |
| F26 | Right after a reply row draws, Send can be enabled while the server still holds the task; a send then is a typed 409 `AI_NATIVE_TASK_BUSY` (retryable, shown) | AI Native FE observation | recorded (DX-374); seen once in J10 on the accumulated cell, not reproduced on the fresh volumes |
| F27 | The evidence reader validates the hub with Research's strict schema: one additive field or a new state value and the whole hub reads READ_UNAVAILABLE | Research contract (fail closed, nothing misread) | recorded (DX-375); optional request C4 (codex) |
| F28 | Two approvals of one actor on two experiments at once both dispatched: the approve unit held only the experiment lock, and the two re-check reads were separate READ COMMITTED snapshots (INV-06, found by the first run of the DB load lane) | AI Native BE defect (race, PostgreSQL only) | fixed (DX-376): actor pacing lock, leased READY read first; 15 of 15 pairs dispatched twice before, 80 of 80 once after; `ai-native-batch.db.spec.ts` |
| F29 | The causal rule never bound in a real task: the planner passed no cutoff, so a causal task's brief and core texts were admitted as NO_CUTOFF, and `profiles.read` and `preview.request` took no cutoff at all (found building the QE-T067 spec) | AI Native BE defect | fixed (DX-382); limits named in DX-383 |
| F30 | A failed module leaves a blank page with nothing said: no `ErrorBoundary` or route `errorElement` exists in the frontend. Seen on the cell as `net::ERR_NETWORK_CHANGED` on `/start` assets (QE-J12, QE-P19A) and on the lazy `ExecuteRoute` chunk after Replay (QE-P19D-read-nav). A person on a brief network change loses the page | Portal shell (`app/PortalRoutes.tsx`, entry script) and Research (`src/research`), outside AI Native scope | open: request C5 for the shell owner; a boundary inside `features/ai-native` would catch neither case |
| F31 | `research.search_lexical` matches token prefixes and `-` does not split a token, so "rsi" finds nothing in `delta-rsi-polynomial-alpha` while "delta" does | AI Native BE (contract as pinned by `ai-native-readers-2.spec.ts`) | recorded (DX-391); changing it is a contract decision, not a closing-run fix |
| F32 | A template picked on 01 is not carried to 02: all five entries land on the same 02 and the title says so (QF-01-07) | AI Native FE gap | open |
| F33 | Send to full verification carries no binding from 05 to New Run: the person starts the form again (QF-05-16) | Research New Run takes no prefill (C3) | open with C3 |
| F34 | An approval that never existed reads `APPROVAL_EXPIRED` | AI Native BE (wording) | recorded for codex |
| F35 | Back from the Hub keeps its hash; 06 says "Check candidate · not offered at this step"; an empty result chart reads as a gap until the row loads | Research (`src/research`, protected) and AI Native wording | recorded |
| F36 | An OUTCOME_UNKNOWN past the preflight TTL holds that actor's pacing slot for good: later dispatches defer, no screen control clears it, only a BR-14 lookup can | AI Native BE, BR-14 (R1) | recorded high (DX-393); the gate stays, a double run is worse |
| F37 | The hi-fi's generic `Pin to session` is not built; pins are per kind and ALPHA has no pin control (QF-01-05) | AI Native FE gap, or a decision that per-kind controls are the row | open |
| F38 | 05 draws no selected params and no modeled events (QF-05-12); the plan's pins exist, modeled events live on Replay | AI Native FE gap | open |
| F39 | 03, 04 and 06 offer no Retry turn after a failed agent turn; the card is on 01, 02 and 05 (seen on 03 on the cell, 04 and 06 by code reading) | AI Native FE gap | open |
| F40 | The Hub publishes one fold for a fixed-window run while 05 says fixed windows are never folds (`core.fold_navigation`) | Research Hub or AI Native wording: needs a decision | open |
| F41 | 04's quota view reads `details.gate` not published although the server named the gate: a refused preflight writes no attempt row | AI Native BE | recorded, small |
| F42 | Settings cannot reach its typed 422 line: `max={limit}` lets the browser stop the submit; on this cell every limit equals the schema ceiling, so a POST above it answers 400 | AI Native FE | open (QF-BE-12) |
| F43 | After a refused registration, the banner's Check again passes but the `alpha.register_draft` refusal stays on screen until Register is tried again or the page reloads (read in `RefineCandidate.tsx:427`, which clears `authoring.validate` only; not asserted on the cell) | AI Native FE | open, small |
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
| Create timeout / 502 / 503 after send | QE-P15-dispatch-timeout: `research.runs` held by a labelled fault, the create answers 5xx after send → OUTCOME_UNKNOWN, automatic reconciles then only Reconcile, no Retry dispatch; after the release Reconcile admits the one run; the 30 s deadline: `ai-native-dispatch.spec.ts` "a timeout → OUTCOME_UNKNOWN; a late 202 … ADMITTED late"; `ai-native-experiments-faults.spec.ts` F4 / F7 reconcile | REAL PASS (5xx) + UNIT |
| Two dispatch workers / double click | J06 double clicks admit one node each; J10 restart at approve → one run; `ai-native-s12-p2a-runner.spec.ts` two runners step once (lease fence) | REAL + UNIT |
| Worker crash / result after lease | QE-P13-worker-restart: the analysis worker killed mid-job → FAILED `WORKER_LEASE_EXPIRED` after the lease, no artifact, Rerun SUCCEEDS; jobs queued while the worker is down run when it is back, a stale worker refuses new jobs 503; QE-P13-analysis-cancel: a late report after a cancel moves nothing; hard wall kill in the worker's transport loop (`worker_sandbox_probe.py`); `ai-native-analysis.spec.ts` fenced terminal-once; J12 shows the Research owner failing a lost run after its lease (F12) | REAL + UNIT |
| Runner / control-api restart during a continuation | QE-P12-runner-restart: consent stays ACTIVE, a new runner heartbeats and steps after the restart, admits the rest with no page open, nothing twice | REAL PASS |
| Question past its TTL | QE-P12-interaction-expiry: the sweep expires the card, the task stops, a late reply → 409 `AI_NATIVE_INTERACTION_EXPIRED` | REAL PASS |
| App restart while a question waits | J10: card and revision survive, answer stored CONTEXT_ONLY, nothing started by default; continuation typed failure + Retry (F11) | REAL PASS (F11) |
| Evidence completed, not published | J04: 04 RUNNING → PENDING_RUN_EVIDENCE → COMPLETED → evidence PARTIAL, run and evidence states apart | REAL PASS |
| Hub / series revision mismatch | QE-P15-gateway-lanes: a continuation of one lane refused in the other `READ_CONTINUATION_INVALID`, no card; `research-evidence.service.spec.ts:431` (producer), `ai-native-s12-p2b-consumer.spec.ts`, `ai-native-context.spec.ts` | REAL + UNIT |
| Report reader with a side effect | QE-P15-report-readonly: `research.read_report` DENIED `TOOL_NOT_IN_TASK_SUBSET`, no report row, the later reads run; `ai-native-readers-2.spec.ts` REAL report: NOT_READY pending absence | REAL PASS + UNIT |
| Provider unavailable / review failure | J10 `once_then_fail` → Retry reuses the proposal; J05 review FAILED_PROVIDER → reload → Retry review → READY, runs unchanged; `ai-native-reviews.spec.ts` FAILED_PROVIDER keeps the readout, retry ordinal 2 | REAL PASS + UNIT |
| Large / truncated output | QE-P12-worker-limits: `output_bytes` 1 → FAILED / PARTIAL with a typed reason; an 8 192-row result staged READY and paged by cursor; J07 `read_more` "one page is not the whole ledger"; J11 compaction with typed closure policy; `ai-native-readers-1.spec.ts` truncated exactly when something was left out | REAL + UNIT |
| Identity / alpha change while streaming | J09 revoke ends the stream; `ai-native-s11-c1.spec.ts` alpha switch rebases and keeps the exposure closure; `ai-native-s11-c2.spec.ts` identity change refused | REAL + UNIT |
| Flag off / rollback | J01 OFF (env flag); J12 runtime off switch: new work refused (404), data intact, the admitted run COMPLETED, no restart; the env-flag restart path still aborts a run in flight (F12) | REAL PASS (runtime switch); env-flag path F12 |
| Provider off | QE-P13-provider-off: every turn fails typed `PROVIDER_UNAVAILABLE`, nothing dispatched, no usage, no admitted profile, the screen says so, manual QuantBT answers | REAL PASS |
| Database stalled / stopped | `cell/ops_check.sh --db-pause` / `--db-stop`: readyz unanswered while stalled; 503 within 5 s while stopped, body without the dependency name; ready again after (F18) | REAL · FAIL (codex) |
| Worker result forged / artifact edited | QE-P14-worker-result: an edited code digest → FAILED `WORKER_RESULT_MISMATCH`, nothing admitted; an edited artifact byte → `NOT_PERSISTED ARTIFACT_DIGEST_MISMATCH` | REAL PASS |
| Crash between file move and manifest commit | QE-P14-finalize-crash: SIGKILL while the INSERT waits → nothing committed; the restart ingests the kept result once | REAL PASS |
| Producer additive field / unknown state | QE-P15-additive: edited copies of real bodies on the built consumer: refused typed or read verbatim, never as a known state (F27) | REAL PASS |
| Load inside the envelope | QE-P15-load: 10 sessions, 6 queued analyses with a cancel, 2 Delta runs at once: every SLO of DX-378 met; DB lane 8 of 8 (F28 fixed, sheds counted, DX-377) | REAL PASS |
| Backup / restore | BR-110 on `5737e240`: content diff 0 and the control-api repository reads the restored copy, staged artifact bytes = manifest | REAL PASS |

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

S12-P11 recheck (`QE-W5-walkthrough-recheck`, rerun on `5737e240`): #8 and #13 still reproduce (recorded design items), #25 is fixed, #26 reproduces at 390 px only. Each item of the A2 §11.4 checklist is mapped to its evidence in `phase-reports/S12_P11.md` §4; S12-P12 adds the two items it left open, both on `5efe9df5` (`phase-reports/S12_P12.md` §3): **long source** (QE-P12-long-source): 203 406 bytes pasted with Control+V plus a typed line, the editor scrolls inside the dock at 1440 × 900 with Save and Check in view, Save stores exactly those bytes, Check passes 7 / 7 gates on them, 262 144 bytes save and check, 262 145 bytes and a multibyte source over the byte limit are refused 413 with "nothing was saved"; **two jobs in parallel** (QE-P12-pacing-reason, QE-P12-concurrent-manual-job): a second probe waits on pacing and 04 says so; a manual run next to a batch is kept apart.

S12-P13 (walk-through style, from the agents' reports on `5efe9df5` / `a4d0f0fc`): the 02 dock at 1280 × 800 and the stale Save reason are fixed (F16); still recorded, unclear or silent: 03 expired gate line "7 PASS · all_pass true · expired …Z" next to its note; `alpha.register_draft` disabled with VALIDATION_REQUIRED, not EXPIRED; 04 shows the source version id only and the comparability verdict only on 05; reading two runs' evidence means pin, read, pin, read ("Tool results: DENIED TOOL_REF_NOT_PINNED", then INSUFFICIENT_BINDING "missing · fact.lane, candidate.evidence, baseline.evidence" with no hint); the contract read lists the FIXED `notional` in `required_pins`; Research Split "span [2026-04-27, 2026-08-14)" does not say warmup; the agent's evidence etag differs from the Evidence Hub's at the same revision; "0 series as facts only" counts series kinds asked; `read_search` on a fixed-profile run says "unavailable right now"; "Tool results: FAILED AI_NATIVE_NOT_READABLE." gives no reason; 03 `authoring.validate` reason has no `data-reason-kind` and the 03 dock Check gives its reason in the title only.

What worked, per the walk-through: the sign-in page with no session; opening a page creates nothing (01 creates the session on the first Send); disabled actions carry reasons; 03 gate results name the exact revision; probe cost and allowance before approval; a refused formula queues nothing and says so.

## Not yet covered by this register

The AI lanes (native provider, QE-P); the CANDLE analysis half of J02 and the chart pan / zoom / timeframe on bars (no readable bars on the cell, R5); Research-side entry hooks (BR-09 / BR-86); modes 4 / 5 (consumer gap, DX-339); the Access layer (the cell runs `AUTH_MODE=dev`, so Cloudflare Access is not exercised); Firefox / WebKit. Hand-off status: `IN_SCOPE_WORK_REMAINS` (A2 §16.4).
