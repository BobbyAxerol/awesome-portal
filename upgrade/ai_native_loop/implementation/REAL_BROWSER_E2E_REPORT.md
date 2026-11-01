# AI Native · real browser E2E report (A2 §11, §16.2)

```text
status:   running register · last update 2026-10-30 (S12 P7 + P8 + P9 rechecks DX-337 / DX-338 + P10 DX-339…347 + P11 DX-349…358 + P12 DX-359…363 + P13 DX-364…370 + P14 DX-371…374 + P15 DX-375…381 + P16 DX-382…384 + P17 DX-385…387 + P19 DX-388…391 + P20 DX-392…395 + P22 DX-396…403 + P23/P24 DX-404…409 + P25/P27 DX-410…414 + P28 DX-415…418, gates QE-3 / QE-4 PARTIAL)
cell:     ai-native-cell on primus-research (DX-319, DX-328), tested commit 42a024332ceb0d8a63c9d74e39c42590ff5e09e5, last migration 1723680000181
provider: TEST_ADAPTER (server-side scripted adapter, DX-325); no native provider; no AI lane PASS is claimed (DX-322)
receipts: owner-only files in the cell home (~/.config/ai-native-cell/receipts/42a024332ceb/<test_id>.json, mode 600), never in Git; this table carries their sha256-16
```

218 rows below ran in a real browser (Playwright, headless Chromium) against the cell's real BFF, Control API, portal-api, QuantBT worker, the separate analysis worker (`cell.sh worker separate`, DX-357) and PostgreSQL; the two QE-T004 rows, QE-P13-ops-metrics, the QE-P15 field-manifest, additive, load, quality-cost and dataset-metadata rows QE-P18-backend-reads and QE-P20A-capsule-read are API checks sent from the browser context (lane DOMAIN_API_REAL; their network log is empty or holds only what a page read) and BR-110 is a scripted drill. No `route.fulfill`, no HAR, no stub. Fault rows (J05, J10, J12, QE-P12-runner-restart, QE-P13-worker-restart, QE-P13-provider-off, QE-P14-worker-result, QE-P14-finalize-crash, QE-P15-dispatch-timeout) inject labelled dev-cell faults only: browser offline, `cell.sh compose restart control-api`, `cell.sh compose pause|unpause|kill|start control-api`, a cell psql session holding the manifest table or `research.runs`, `cell.sh compose stop|kill|start ai-native-worker`, the runtime off switch (`cell.sh ai-native off|on`), the provider slot off (`cell.sh adapter off`, then back to `test`); the expiry row runs on a 90 s question card TTL (`cell.sh ttl`, set back to 24 h after it). QF-04-15 runs with `FEATURE_AI_NATIVE_RUN_CANCEL` on in the cell only (`cell.sh flag`, DX-339). Specs: `apps/portal/frontend/e2e/ai-native/real/*.real-spec.ts`, config `playwright.real.config.ts`.

## Images of the tested commit

| Service | Image id |
|---|---|
| control-api (+ python worker) | `sha256:75aca20a13118cd9b9531b7297637f1de97b707391d1c151cd1c877d7ae7baad` |
| portal-api / quant-worker-py | `sha256:8de9cfc3d9168304e2149be2b91ac367bb68b2ec96b91f068faa269189db3bae` |
| portal-web | `sha256:cfd5e8cd3daf0864c37d5f1084630c0c0a358fb5fc2690ebbb0ffc6761eecddf` |
| portal-postgres | `sha256:cf78e76683b9ca8c5733cbbdce6c9262b45b6767934dd0a95e671f9a0fc20685` |
| portal-nats | `sha256:b83efabe3e7def1e0a4a31ec6e078999bb17c80363f881df35edc70fcb6bb927` |

## Receipts

| Receipt (`test_id`) | Requirement | Lane | Actor | Receipt status | Canonical run | sha256-16 |
|---|---|---|---|---|---|---|
| `QE-T003-admin-shell` | QE-T003, QE-T097 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `3c75ec7bf305e347` |
| `QE-T004-researcher-negatives` | QE-T004, QE-T074 | DOMAIN_API_REAL | USER (member) | PASS | none | `a684533fa7e1ed44` |
| `QE-T004-outsider-session` | QE-T004, QE-T073 | DOMAIN_API_REAL | ADMIN (setup) + USER (non-member) | PASS | none | `f02de66bfa9955bf` |
| `QE-J01-manual-delta-ai-native-ON` | QE-J01, QE-T001, QE-T002 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_94fe857d92786abbe1858ae33ed2e0a3` | `bb1ce1177d8834d9` |
| `QE-J01-manual-delta-ai-native-OFF` | QE-J01, QE-T001, QE-T002 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_63795179bd92212404b750c3e4498bdd` | `774aeab65105aef5` |
| `QE-J02-cold-analysis` | QE-J02 | BROWSER_DOMAIN_REAL | USER (cell-researcher) + non-owner negatives | PASS | none | `32f55b7cfb5c7058` |
| `QE-J03-imported-draft` | QE-J03 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `80bb5fa1200c9264` |
| `QE-J04-fixed-probe` | QE-J04 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_d3ee84f6479592ea249a3d23e67fc0b7` | `7b2baeecda332740` |
| `QE-J05-agent-actions` | QE-J05, QE-J11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_88d5bfb1d5f8ad7d663fc4582306c0bc` | `eabe64a938864511` |
| `QE-J06-matched-batch` | QE-J06 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_aa2885603d61b32941bd6f119e683459` | `6cb1dd1dc6f29293` |
| `QE-J07-protocol-readout` | QE-J07 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_58fed7eb9b0211991291b23c5a8e0b8e`, `rrun_34db725a4096e842d84ffb75435c6e39` | `76858917ed911a86` |
| `QE-J08-evidence-next-version` | QE-J08 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_88d5bfb1d5f8ad7d663fc4582306c0bc` | `b14be7c718e254dc` |
| `QE-J09-permissions-multi-user` | QE-J09 | BROWSER_DOMAIN_REAL | ADMIN, member, outsider, revoked | PASS | none | `1c823500bfd92ad6` |
| `QE-J10-crash-reconnect` | QE-J10 | BROWSER_QUANTBT_REAL (fault) | ADMIN | PASS | `rrun_39f33d8f82d19da4a6cc71ed8912a570` | `192de3ba6c52a8fa` |
| `QE-J11-long-context` | QE-J11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_58fed7eb9b0211991291b23c5a8e0b8e`, `rrun_34db725a4096e842d84ffb75435c6e39` | `f8edfb01cb0285cf` |
| `QE-J12-flag-off-restore` | QE-J12, QE-T091 | BROWSER_QUANTBT_REAL (fault) | ADMIN | PASS | `rrun_2dbce54cba9cdfc110cf3cdbd2209508` | `6efc153c6daba121` |
| `QF-04-15-run-cancel` | QF-04-15, QE-J10 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_07943781cc30959fb06483f4969771f5` | `da1bee718bd3de38` |
| `QE-W1-cold-import` | QE-T017, QE-T008, QF-02-20 | BROWSER_DOMAIN_REAL | ADMIN (+ signed-out negative) | PASS | none | `1f825a8103a18035` |
| `QE-W1-02-reject-undo` | QE-T020, QF-02-02, QF-02-04 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `75e2b918c6fd9969` |
| `QE-W1-03-agent-reject-apply-check` | QE-T055, QE-T020 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `f12a0b7586ef0563` |
| `QE-W1-03-inputs-register-review` | QF-03-11, QF-03-04, QE-T040 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `779f26637bee39cb` |
| `QE-W1-03-fail-reload-semver` | QE-T022, QF-03-02, QE-T023 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `ecbfca67c5959b56` |
| `QE-W1-03-duplicate-bytes` | QE-T023 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `ed958594ce26d8d2` |
| `QE-W2-csrf-scope` | QE-T004, QE-T074, QF-BE-10 | BROWSER_DOMAIN_REAL | ADMIN (setup), member, outsider | PASS | none | `8343267da77dc2ad` |
| `QE-W2-revoke-artifacts` | QE-T073 | BROWSER_DOMAIN_REAL | revoked (SQL revoke on the cell DB) | PASS | none | `44889d5b7d41acab` |
| `QE-W3-T026-plan-before-approve` | QE-T026 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `30f25127db757bd5` |
| `QE-W3-T026-approve-cost` | QE-T026 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `eb8ecd75f40723e3` |
| `QE-W3-T027-change-stales-grant` | QE-T027, QF-04-11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | none | `4e936db6758bfde4` |
| `QE-W3-T031-two-tabs-one-run` | QE-T031, QF-04-23 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_9b11d6243c1e957585e23e206b104c13` | `a4f9d4e6b19e05e3` |
| `QE-W3-T035-steer-revoke-remaining` | QE-T035, QF-04-10, QF-04-12 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_da8e7c2486a824839596ae49f003c2f4` | `1496aa36d11d04b5` |
| `QE-W3-T036-backend-continuation` | QE-T036, QF-04-13, QF-04-14 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_50c8475bea95673367b5debcac15d439`, `rrun_64fbae2db760ab0544f9f7617eb88e1a` | `42c1af7156930a85` |
| `QE-W3-reuse-composer` | QE-T033, QE-T034, QE-T041, QF-04-07 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_679d2d8d73c3eecc56af17a0cbbb6175`, `rrun_c560fb47378eb1f382924c5acca1704a` | `157194e9c16342d1` |
| `QE-W4-loop-map-counts` | QE-T037, QF-00-07 | BROWSER_DOMAIN_REAL | USER (member), ADMIN | PASS | none | `700e918fe9424643` |
| `QE-W4-start-brief-composer` | QE-T038, QF-01-06, QF-SH-19 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `3600278e6a7d08a2` |
| `QE-W4-suggestion-no-dispatch` | QE-T028, QF-SH-15 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `8cdac2ff17e925d3` |
| `QE-W4-question-cancel-refused` | QE-T054, QF-SH-13 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `0b09691516d90eb5` |
| `QE-W4-stream-persistence` | QE-T050, QF-SH-05 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `58aff10bcb3af173` |
| `QE-W4-source-switch-mid-stream` | QE-T086, QF-SH-24 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `28ef37c4d25f741c` |
| `QE-W4-read-results-series` | QE-T042, QE-T063 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_88d5bfb1d5f8ad7d663fc4582306c0bc` | `00794f5fda537814` |
| `QE-W4-next-capsule-child` | QE-T043, QE-T068, QE-T075, QF-06-03, QF-06-09, QF-06-12 | BROWSER_QUANTBT_REAL | ADMIN, member (negative) | PASS | `rrun_d3ee84f6479592ea249a3d23e67fc0b7` | `a46f056ee9d22099` |
| `QE-W4-branch-child-cursor` | QE-T043, QE-T068 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_c560fb47378eb1f382924c5acca1704a` | `f5a69ee8a8515dd5` |
| `QF-W4-unknown-session-neutral` | QF-SH-31 | BROWSER_DOMAIN_REAL | ADMIN, outsider | PASS | none | `d669586c8326cf6e` |
| `QE-T046-real-widths` | QE-T046 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_9fe421a3c7078731de7249fc8cf3a38f` | `d597cafa5167c137` |
| `QE-T047-real-keyboard` | QE-T047, QF-SH-10 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_9fe421a3c7078731de7249fc8cf3a38f` | `bdcd2c08afd9b37a` |
| `QE-W5-walkthrough-recheck` | walk-through #8, #13, #25, #26 (no QE-T row) | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `caeb4071b7609464` |
| `QE-P12-worker-limits` | QE-T078 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `7ecf1113e4fa9140` |
| `QE-P12-concurrent-manual-job` | QE-J06 (concurrent manual job) | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_8095e1a4212796a34f656aa602d5736f`, `rrun_1ad6c14048820192ba096cffa9eca9cb` +3 | `5d49ff26f7cc29e7` |
| `QE-P12-retrieval-prior-evidence` | QE-T063, QF-GW-19, QF-GW-35, QF-BE-09 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_de21c915a501e938b0faf852550850ee` | `660c76bc5562bccd` |
| `QE-P12-long-source` | A2 §11.4 long source | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `dfda27ab58a484d4` |
| `QE-P12-pacing-reason` | A2 §11.4 two jobs in parallel, QF-04-17 (partial) | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_e5963e9ca541ca86dee505009e7c124b`, `rrun_bdc8e10743bd2e6a71402c2f8c3abd0a` | `11bfeedf63b0667b` |
| `QE-P12-runner-restart` | QE-T036, QF-04-14 | BROWSER_QUANTBT_REAL (fault) | ADMIN | PASS | `rrun_b8a6d6f4f4d6c921d03103904f03209c`, `rrun_65461bcc421b874b9ab0d33e97c54832` | `c23261bea2166b1c` |
| `QE-P12-interaction-expiry` | QE-T054, QF-SH-14 | BROWSER_DOMAIN_REAL | USER (cell-researcher) | PASS | none | `033d7fbb2df3659c` |
| `QE-P13-effective-flags` | QE-T003 | BROWSER_DOMAIN_REAL | ADMIN, USER, outsider | PASS | none | `b304286b82354671` |
| `QE-P13-analysis-cancel` | QE-T081, QF-02-14 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `90c032fe0012ac01` |
| `QE-P13-worker-restart` | QE-T087 (worker side), QF-02-13 | BROWSER_DOMAIN_REAL (fault) | ADMIN | PASS | none | `e0ef5446f92c16fc` |
| `QE-P13-ops-metrics` | QE-T103 (metrics ACL), QF-BE-01 | DOMAIN_API_REAL | ADMIN, USER, outsider | PASS | none | `9a83dc5d951ff584` |
| `QE-P13-dock-1280` | QE-T046 (02 dock, F16) | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `2c6d1474c77d9936` |
| `QE-P13-provider-off` | QE-T076 (provider OFF) | BROWSER_DOMAIN_REAL (fault) | ADMIN | PASS | none | `11bb6f775193e5df` |
| `QE-P13a-T057-gateway-refusals` | QE-T057, QF-GW-37 (partial) | BROWSER_DOMAIN_REAL | USER (cell-researcher) | PASS | none | `a00046da67d3bef1` |
| `QE-P13a-T076-provider-policy` | QE-T076 (TEST_ADAPTER), QF-SH-32 / 33 (partial) | BROWSER_DOMAIN_REAL | USER (cell-researcher) | PASS | none | `1b35631fb7acdd10` |
| `QE-P13a-T065-T066-packs` | QE-T065, QE-T066 | BROWSER_DOMAIN_REAL | USER (cell-researcher) | PASS | none | `8006e98ca1ad11f8` |
| `QE-P13a-T069-T071-checkpoints` | QE-T069, QE-T071 | BROWSER_DOMAIN_REAL | USER (cell-researcher) | PASS | none | `8f8a0a7085dc72a0` |
| `QE-P13a-T070-cross-user` | QE-T070 (draft path) | BROWSER_DOMAIN_REAL | USER, outsider | PASS | none | `1e63f9ea79d7cda9` |
| `QE-P13b-03-expired-ttl` | QE-T022, QE-T023, QF-03-02 | BROWSER_QUANTBT_REAL | ADMIN | PASS | none | `f00b79e50a117fbe` |
| `QE-P13b-04-binding-runtime` | QE-T006, T010, T011, T019 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_a8c3283c8558a7fe58b5989121d64f92` | `f834bf83abb1f024` |
| `QE-P13b-research-split-search-freeze` | QE-T012 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_a8c3283c8558a7fe58b5989121d64f92` | `74066e1008837c28` |
| `QE-P13b-05-baseline-confounded` | QE-T064, QF-05-11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_a8c3283c8558a7fe58b5989121d64f92` | `ae9381c2f18acc00` |
| `QE-P13b-04-same-key-conflict` | QE-T030 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_fd2b3c445c99cd7629ffb5608df0ab24` | `823d6f9f01f24d09` |
| `QE-P13b-05-baseline-intended` | QE-T064, QF-05-11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_fd2b3c445c99cd7629ffb5608df0ab24`, `rrun_a8c3283c8558a7fe58b5989121d64f92` | `65d18eb16278fea8` |
| `QE-P13c-T066-run-packs` | QE-T066 (Q), QF-GW-41 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_ad4ea1f21d98c1920dd2dfcab8d9901a`, `rrun_8095e1a4212796a34f656aa602d5736f` | `39265d39a4b0e762` |
| `QE-P13c-T052-diagnose` | QE-T052 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_ad4ea1f21d98c1920dd2dfcab8d9901a` | `55d60b5ef47b5f04` |
| `QE-P13c-T062-T070-run-reads` | QE-T062 (first pages), QE-T070 (evidence cache) | BROWSER_QUANTBT_REAL | ADMIN, USER, outsider | PASS | `rrun_8095e1a4212796a34f656aa602d5736f` | `2fd5b0072e26dfe7` |
| `QE-P14-worker-result` | QE-T079 (DX-371) | BROWSER_DOMAIN_REAL (fault) | ADMIN | PASS | none | `2e404aadef35f1f2` |
| `QE-P14-finalize-crash` | QE-T080 (DX-372) | BROWSER_DOMAIN_REAL (fault) | ADMIN | PASS | none | `55940de3f902ec00` |
| `QE-P14-history-paging` | QE-T062 (full history), QF-GW-12, QF-GW-09 (partial) | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_8095e1a4212796a34f656aa602d5736f` | `def11d0a07e5a37e` |
| `QE-P14-checkpoint-records` | QE-T069 (uncertainty, DX-373) | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_88d5bfb1d5f8ad7d663fc4582306c0bc` | `62709b335901e8ac` |
| `QE-P14-research-smoke-ON` | QE-T094 (flag ON reference) | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_94fe857d92786abbe1858ae33ed2e0a3` | `891c09d861954bdc` |
| `QE-P14-research-smoke-OFF` | QE-T094 (flag OFF) | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_94fe857d92786abbe1858ae33ed2e0a3` | `2dd41a1b2bacd59d` |
| `QE-P15-gateway-lanes` | QE-T051, QE-T089, QF-GW-07, QF-GW-09 | BROWSER_QUANTBT_REAL | ADMIN, USER, outsider | PASS | `rrun_2ae71ad4f1f38b0ec667f51bd43a3aa6` | `64b23240a2c90eb6` |
| `QE-P15-report-readonly` | QE-T090 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_e569e3bb4e3577c6f6d51db46b4831c3` | `f5f31a2e6d376791` |
| `QE-P15-dispatch-timeout` | QE-T032 (thanhvuong half), QF-04-16 | BROWSER_QUANTBT_REAL (fault) | ADMIN | PASS | `rrun_8ffb7b66088d256870162efb7db07c70` | `386bc7a3ccce4d07` |
| `QE-P15-field-manifest` | QE-T061 | DOMAIN_API_REAL | ADMIN | PASS | `rrun_e569e3bb4e3577c6f6d51db46b4831c3`, `rrun_0d05906501e20ed037681149011bea0b` +1 | `6c3f82e249bc3ebc` |
| `QE-P15-additive` | QE-T093 | DOMAIN_API_REAL | ADMIN | PASS | `rrun_e569e3bb4e3577c6f6d51db46b4831c3` | `b882448761a6d422` |
| `QE-P15-load` | QE-T083, QE-T082 (aggregate half) | DOMAIN_API_REAL | ADMIN, USER, outsider | PASS | `rrun_d85a4b530303fb60ef008f5edb7d64d8`, `rrun_3559b174269bd9f35cfc5dfe1f6ca60d` | `209407ec3367cb3e` |
| `QE-P15-quality-cost` | QE-T072 | DOMAIN_API_REAL | ADMIN | PASS | `rrun_80bf20354494aec5d26445687725eedf` | `0b35f0bde3c0662b` |
| `QE-P15-dataset-metadata` | QE-T005 (metadata half) | DOMAIN_API_REAL | ADMIN | PASS | none | `2a56367849e80f10` |
| `QE-P16-causal-cutoff` | QE-T067, QE-J09 (causal half) | BROWSER_DOMAIN_REAL | ADMIN | PASS | `rrun_4a1535b6637ca56007a4dbcf434f31af` | `66bd344f1e139d80` |
| `QE-P17-gateway-reads` | QE-T048, QF-GW-04 … 36, F19 | BROWSER_QUANTBT_REAL | ADMIN, outsider | PASS | `rrun_daa0929ea0d7243a7b6ebcbcd642bda3` | `9fe2b20c5899be77` |
| `QE-P17-gateway-batch` | QE-T048, QF-GW-29 … 31 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `f45823dfe22a75d8` |
| `QE-P17-stop-after-receipt` | QE-T048, QF-GW-24, QF-GW-40 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `67b75d9d69a7f61b` |
| `QE-P18-loop-map` | QE-T048, QF-00-01 … 06 | BROWSER_DOMAIN_REAL | ADMIN, outsider | PASS | none | `b13830c96a2154a8` |
| `QE-P18-backend-reads` | QE-T048, QF-BE-05 … 08 | DOMAIN_API_REAL | ADMIN, outsider | PASS | none | `32359094266f4934` |
| `QE-P18-task-controls` | QE-T048, QF-SH-06 … 08 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `fb2730d775561098` |
| `QE-P19A-assessment` | QF-BE-11 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `fbf21816e8c43172` |
| `QE-P19A-attachments` | QF-SH-17 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `5b1f6faece10349c` |
| `QE-P19A-chips` | QF-SH-16 | BROWSER_DOMAIN_REAL | USER | PASS | none | `62f32564d006ccce` |
| `QE-P19A-choose-data` | QF-01-01 | BROWSER_DOMAIN_REAL | USER | PASS | none | `ee89ce9cf3f77018` |
| `QE-P19A-clock-clear` | QF-01-03 | BROWSER_DOMAIN_REAL | USER | PASS | none | `90b6d39d2e8957e9` |
| `QE-P19A-conflict` | QF-SH-30, QF-SH-04, QF-01-01 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `100a67c85da00c15` |
| `QE-P19A-counterexamples` | QF-01-12 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `8c32140ef5e8936a` |
| `QE-P19A-evidence-link` | QF-SH-38 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `4034dcca96eda236` |
| `QE-P19A-expand` | QF-SH-18 | BROWSER_DOMAIN_REAL | USER | PASS | none | `3137c584ead95b77` |
| `QE-P19A-gap` | QF-SH-29 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `067e619c688bb895` |
| `QE-P19A-identity` | QF-SH-23 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `0b2031087fdba50a` |
| `QE-P19A-import` | QF-01-08 | BROWSER_DOMAIN_REAL | USER | PASS | none | `509b09904b544881` |
| `QE-P19A-keys` | QF-SH-03 | BROWSER_DOMAIN_REAL | USER | PASS | none | `d97e006062c0574d` |
| `QE-P19A-mode` | QF-SH-04 | BROWSER_DOMAIN_REAL | USER | PASS | none | `853b216952ef22d4` |
| `QE-P19A-pin-run` | QF-01-04 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `37701b36f97d03c7` |
| `QE-P19A-provider` | QF-SH-32, QF-SH-33 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `6b3be15f41dfef48` |
| `QE-P19A-quick-probe` | QF-01-10 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `e4ed3491e95e2a03` |
| `QE-P19A-reconnect` | QF-SH-29 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `55bc68122a694c21` |
| `QE-P19A-reply` | QF-SH-11 | BROWSER_DOMAIN_REAL | USER | PASS | none | `38a180f4afb92394` |
| `QE-P19A-send-actions` | QF-SH-02 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `9d44e45c74fb21e3` |
| `QE-P19A-skip` | QF-SH-12 | BROWSER_DOMAIN_REAL | USER | PASS | none | `aec7284a9173fd78` |
| `QE-P19A-steps` | QF-SH-20 | BROWSER_DOMAIN_REAL | USER | PASS | none | `1b4b72c454da0bb7` |
| `QE-P19A-tabs` | QF-SH-21 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `94ed8cb1e00667d3` |
| `QE-P19A-test-claim` | QF-01-11 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `1083f75f35f7eb5b` |
| `QE-P19A-unpin` | QF-01-05 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `31e4887612dea2ee` |
| `QE-P19A-usage` | QF-SH-35 | BROWSER_DOMAIN_REAL | ADMIN, USER | PASS | none | `79eed957f73a52f9` |
| `QE-P19B-adapter-boundary` | QF-GW-38 | BROWSER_DOMAIN_REAL | USER | PASS | none | `f49be11790953079` |
| `QE-P19B-analysis-approval` | QF-02-31 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `90f32899a72132a6` |
| `QE-P19B-analysis-card` | QF-02-12, QF-02-17, QF-02-27, QF-02-28 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `3848ac954ccda229` |
| `QE-P19B-analysis-rows` | QF-02-15 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `51aec263a90b00ca` |
| `QE-P19B-apply-review` | QF-02-01, QF-02-03, QF-02-24 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `1d67c1d56f40d2a3` |
| `QE-P19B-branch-to-edit` | QF-02-33 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `a58e985d23ee7b86` |
| `QE-P19B-cas-conflict` | QF-02-07, QE-T020 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `7ce33e5574456d23` |
| `QE-P19B-cold-create` | QF-02-19 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `294eb4cf22b90a5c` |
| `QE-P19B-cold-pick` | QF-02-21 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `da71d0382ecaa69a` |
| `QE-P19B-fe-branch-moves` | QF-02-33 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `e47b4ccc50fa7032` |
| `QE-P19B-fe-formula-dataset` | QF-02-12 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `33c5dee90fbbf49d` |
| `QE-P19B-fe-preview-words` | QF-02-01 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `53f940eeb3208599` |
| `QE-P19B-fe-review-diff-dock` | QF-02-03 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `f5c3baba39e33b10` |
| `QE-P19B-gateway-errors` | QF-GW-37, QE-T057 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `e0f27921a4ef069b` |
| `QE-P19B-gateway-tools` | QF-GW-03, QF-GW-15, QF-GW-16, QF-GW-17, QF-GW-20, QF-GW-21, QF-GW-23 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_d36b6ca453136f4f2ca5ecdddae2f52c` | `678e7e01994dd5db` |
| `QE-P19B-market-context` | QF-02-10 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `f696461abc76c8df` |
| `QE-P19B-quick-probe` | QF-02-29 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `943af1e4b4872cb4` |
| `QE-P19B-r5-absence` | QF-02-05, QF-02-06, QF-02-08, QF-02-11, QF-02-12, QF-02-16 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `a98afb525e37e756` |
| `QE-P19B-stale-regenerate` | QF-02-26 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `f90b150ad0f50c69` |
| `QE-P19C-align-digest` | QF-03-16, QF-03-07 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `097f00c8d26eac20` |
| `QE-P19C-batch-review` | QF-04-03, QF-04-18, QF-04-20, QE-T026 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_f9bb8dee31a305000706d1e94058bf1e`, `rrun_d9cdfa684bb2cd58590e59ec15ee8f98` | `c6cded3f746a0a1e` |
| `QE-P19C-branch-check` | QF-03-09, QF-03-18, QF-03-21 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `cd06dd262ba7e25b` |
| `QE-P19C-dock-run-stop` | QF-04-05, QF-04-25, QF-04-21 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_dce6f721b1b5a39989500c76cc11a43e` | `bd992fb781e94186` |
| `QE-P19C-fix-problems` | QF-03-12 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `1140e5e7a7312841` |
| `QE-P19C-gate-chips` | QF-03-03 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `04e860da5a746a45` |
| `QE-P19C-open-progress` | QF-04-21 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_dce6f721b1b5a39989500c76cc11a43e` | `d8a7f305acc8daaa` |
| `QE-P19C-plan-head` | QF-04-19, QE-T027 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `80c920ac27034040` |
| `QE-P19C-plan-superseded` | QF-04-19 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `5403906b8e6c2e33` |
| `QE-P19C-register-stage` | QF-04-06 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `9e14272a20dea9a7` |
| `QE-P19C-register-stage-after` | QF-04-06 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `05f1b271872bf598` |
| `QE-P19C-same-bytes` | QF-03-05, QE-T023 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `da9c93697baddd11` |
| `QE-P19D-branch-scope` | QF-SH-09, QF-06-13, QF-06-17 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_58fed7eb9b0211991291b23c5a8e0b8e` | `e4ef2c2bba69b800` |
| `QE-P19D-capsule-list` | QF-06-11 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `172f7beeb87ff03f` |
| `QE-P19D-chart-absence` |  | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `3a88444c9b3ae9c1` |
| `QE-P19D-core-records` | QF-05-09, QF-05-10 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_91aa53b8862a94a4fcd3463da486720e` | `bf5a9689d8f8f1cb` |
| `QE-P19D-dataset-chart-state` |  | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `144d35903f0c0cdd` |
| `QE-P19D-lane-conflict` | QF-05-03 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_6baecb003feebd5593cc7a454e3a1d9e` | `5700310e52edad26` |
| `QE-P19D-next-decisions` | QF-06-06, QF-06-07, QF-06-08 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `34d03c65c5dbdbe1` |
| `QE-P19D-next-source` | QF-06-04, QF-06-05, QF-06-15 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `19c86be52767b55c` |
| `QE-P19D-provider-consent` |  | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `2b5401a75495cfe7` |
| `QE-P19D-read-batch` | QF-05-18 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_af49a201ae4160db9ee4955ffe942a49`, `rrun_baa714a7de8deaef425d8608a72859de` | `51e07120d4cb36eb` |
| `QE-P19D-read-cold` | QF-05-15 | BROWSER_DOMAIN_REAL | ADMIN | PASS | `rrun_d9cdfa684bb2cd58590e59ec15ee8f98`, `rrun_f9bb8dee31a305000706d1e94058bf1e` | `8d274fe33fbed0f4` |
| `QE-P19D-read-lanes` | QF-05-03 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_2ae71ad4f1f38b0ec667f51bd43a3aa6`, `rrun_58fed7eb9b0211991291b23c5a8e0b8e` | `59673c660cebd3b9` |
| `QE-P19D-read-nav` | QF-05-04, QF-05-13, QF-05-14, QF-05-16, QF-05-23 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_88d5bfb1d5f8ad7d663fc4582306c0bc` | `33b349ddd93c6431` |
| `QE-P19D-read-prepare` | QF-05-17 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `1fc95b9bdc956c73` |
| `QE-P19D-read-readout` | QF-05-12 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_baedf599de639da1812e6a8ceaf008f2` | `d4b8b7b4dc1627de` |
| `QE-P19E-bars-tools` | QF-GW-22, QF-GW-26 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `62d5166e9cce72af` |
| `QE-P20A-ask-follow-up` | QF-04-24 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_2a01dc2a70d17f16b078402a91e3216c` | `e34eb61ea6360c45` |
| `QE-P20A-capsule-read` | QF-BE-03 | DOMAIN_API_REAL | ADMIN, USER | PASS | none | `b38c0392951d59c5` |
| `QE-P20A-choose-data` | QF-01-02 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `98d29246aa2514b7` |
| `QE-P20A-clear-range` | QF-02-09 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `802e27488de01f92` |
| `QE-P20A-continue-analysis` | QF-02-22 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `c99e1da1e3899c74` |
| `QE-P20A-import-source` |  | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `bc690958b9924bb4` |
| `QE-P20A-library` | QF-SH-36 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `511308a0d11b5d06` |
| `QE-P20A-next-actions` | QF-06-16 | BROWSER_QUANTBT_REAL | ADMIN | PASS | none | `84816feef43f8a35` |
| `QE-P20A-next-records` | QF-06-14 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_2a01dc2a70d17f16b078402a91e3216c` | `f46adb6549b52a1e` |
| `QE-P20A-preferences` | QF-BE-12 | BROWSER_DOMAIN_REAL | USER, ADMIN | PASS | none | `108d23d24f6263fb` |
| `QE-P20A-read-again` | QF-00-10 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `fccf11a17d3dbb1c` |
| `QE-P20A-read-cancel-home` | QF-05-20 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_4fa39687d4e138acc0930f41d5ccbf75` | `86dbb8f8916d6a7b` |
| `QE-P20A-read-dock` | QF-05-21 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_2a01dc2a70d17f16b078402a91e3216c` | `5c70af2ae995659b` |
| `QE-P20A-read-nav` | QF-05-22 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_2a01dc2a70d17f16b078402a91e3216c` | `8bc69f21ba0f04dc` |
| `QE-P20A-refine-rows` | QF-03-17, QF-03-19 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `c8ff1432b519a313` |
| `QE-P20A-route-chip` | QF-SH-22 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `ddd099c542074cbe` |
| `QE-P20A-seed` |  | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_7be73f555d95e108743af28fcada6511`, `rrun_6c9e18c0166e0b7e1082889f612f3e1a` | `d37489214625cf40` |
| `QE-P20A-start-actions` | QF-01-13 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_2a01dc2a70d17f16b078402a91e3216c` | `26039cb78ffe82ce` |
| `QE-P20A-start-dock` | QF-01-14 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `f4a07be85a948f02` |
| `QE-P20A-verify-actions` | QF-04-22 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_2a01dc2a70d17f16b078402a91e3216c` | `542ded2b9d77435e` |
| `QE-P20A-write-actions` | QF-02-30 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_2a01dc2a70d17f16b078402a91e3216c` | `e80568dde78fd0ee` |
| `QE-P20A-write-details` | QF-02-32 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `ba07690fda0c70a1` |
| `QE-P20B-attach-acl` | QF-SH-17 | BROWSER_DOMAIN_REAL | USER (non-member), ADMIN, USER | PASS | none | `883f6df2aafcd057` |
| `QE-P20B-attach-cutoff` | QF-SH-17, QE-T067 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `6617004b3c541127` |
| `QE-P20B-digest-fault` | QF-03-07 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `17a8956568d8e1f1` |
| `QE-P20B-gateway-reads` | QF-GW-03, QF-GW-16 | BROWSER_DOMAIN_REAL | ADMIN, USER (non-member) | PASS | none | `07e63061f58ccc37` |
| `QE-P20B-kit-map` | QF-GW-38, QE-T049, QE-T050, QE-T060 | BROWSER_DOMAIN_REAL | ADMIN | PASS | `rrun_4e403d2155624bcf5d708855ab97c4dd` | `20a3918c917a3d50` |
| `QE-P20B-nav-lane` | QF-05-14, QE-T044 | BROWSER_DOMAIN_REAL | ADMIN | PASS | `rrun_2a01dc2a70d17f16b078402a91e3216c` | `977c3d1362568c81` |
| `QE-P20B-pacing-permit` | QF-04-17, QF-04-20 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_86e543266afa9116992cb2f1a1f9f23d`, `rrun_e76b6931f067249b16e4e66ee589e5fd` | `7dfdbeed23e5a49e` |
| `QE-P20B-pin-next-turn` | QF-01-05 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `2ba35d78bab12c41` |
| `QE-P20B-quota-retry` | QF-04-17, QF-04-20 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_f639f87c29d61b286943556b30d6413d` | `fe79baa077bd5503` |
| `QE-P20B-regenerate-head` | QF-02-26 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `0d0f735e43b7f677` |
| `QE-P20B-unknown-lookup` | QF-04-21 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_6e01fb7f1b113dea3af3f3068de38cdb` | `474877c0236adff0` |
| `QE-P22A-capsule-selection` | QF-06-11 | BROWSER_DOMAIN_REAL | ADMIN | PASS | `rrun_72e44a6dcf507f8709d9d37dff03e333` | `b921939f1b09bdb6` |
| `QE-P22A-finding-source` | QF-05-13 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_88d5bfb1d5f8ad7d663fc4582306c0bc` | `7f835821aad48bf4` |
| `QE-P22A-read-verify` | QF-05-16 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_6c9e18c0166e0b7e1082889f612f3e1a` | `50d1f067899fe2f1` |
| `QE-P22A-readout` | QF-05-12 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_72e44a6dcf507f8709d9d37dff03e333` | `631edd1ea7e8ef54` |
| `QE-P22A-start-bound` | QF-01-07 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `aef0c2113e1ecdf8` |
| `QE-P22A-start-cold` | QF-01-07 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `c2016581e098ba38` |
| `QE-P22B-alpha-pin` | QF-01-05 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `20e8fa3286cf61d6` |
| `QE-P22B-preferences-400` | QF-BE-12, F42 | BROWSER_DOMAIN_REAL | USER | PASS | none | `1f5954147884a174` |
| `QE-P22B-preferences-422` | QF-BE-12, F42 | BROWSER_DOMAIN_REAL | USER | PASS | none | `9fde2c0c2834f276` |
| `QE-P22B-recheck-clears-refusal` | F43, QF-03-07 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `60d7d00364810559` |
| `QE-P22B-retry-failed-turn` | F39 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `be6c6fadda157ae8` |
| `QE-P22B-tool-flag-off` | QF-GW-37 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `14d98df7d3bb11ef` |
| `QE-P23-kit-auth-revoked` | QF-GW-38 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `a6de2433d5919bf0` |
| `QE-P23-kit-compaction` | QF-GW-38 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `5453f5a9599908f4` |
| `QE-P23-kit-cut` | QF-GW-38 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `c81190be8e388939` |
| `QE-P23-kit-member-revoked` | QF-GW-38 | BROWSER_DOMAIN_REAL | USER, ADMIN | PASS | none | `473cb9f95d2dbee1` |
| `QE-P23-kit-order` | QF-GW-38 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `4b200157a8904732` |
| `QE-P23-one-orchestrator` | QF-GW-38 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `fa0230dc97c9644f` |
| `QE-P23-retry-refused` | F46, QF-SH-10 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `17a6494357b340d5` |
| `QE-P23-stopped-retry` | F45, QF-SH-10 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `9c15bb3b62790eca` |
| `QE-P28-direct-routes` | OWNER-S12-P28-NAV-SPLIT | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `39842878c1fe9b94` |
| `QE-P28-entries-admin` | OWNER-S12-P28-NAV-SPLIT | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `2fc9e0afe836bb57` |
| `QE-P28-entries-user` | OWNER-S12-P28-NAV-SPLIT | BROWSER_DOMAIN_REAL | USER | PASS | none | `21261f3d1c595159` |
| `QE-P28-new-links` | OWNER-S12-P28-NAV-SPLIT | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_88d5bfb1d5f8ad7d663fc4582306c0bc`, `rrun_4e403d2155624bcf5d708855ab97c4dd` +1 | `d0cbd6328ee50be3` |
| `QE-P28-quantbt-current` | OWNER-S12-P28-NAV-SPLIT | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `c99e8fabd856e5e4` |
| `QE-P28-registry-links` | OWNER-S12-P28-NAV-SPLIT | BROWSER_DOMAIN_REAL | ADMIN, USER | PASS | none | `90c071d08780afb4` |
| `QE-P28-removed-routes` | OWNER-S12-P28-NAV-SPLIT | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `94e7caa6076c380b` |
| `QE-P28-run-links` | OWNER-S12-P28-NAV-SPLIT | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_39f33d8f82d19da4a6cc71ed8912a570` | `4f4d6c4a9a44e975` |
| `QE-P28-sidebar-switch` | OWNER-S12-P28-NAV-SPLIT | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `d8ec4f6fccb3bcf5` |
| `BR-110-drill` (scripted, `receipts/br110-42a024332ceb/summary.txt`, step 4.4 read check) | QE-J12, BR-110 | OPS_DRILL | operator | PASS | none | `76d64c73211b2a76` |

All receipts were written on the images above, built from the committed head `42a02433` by `cell.sh export` on fresh cell volumes (teardown, same env, data snapshot and flags; the fresh start of DX-374). 143 of the 146 spec runs passed on their first run, `qe-p19c-same-bytes` on its one allowed retry (`ERR_NETWORK_CHANGED`), `qe-p20a-route-library` and `qe-p28-nav-split` failed on spec assumptions and passed after spec fixes on the same images, and `qe-p20b-kit-map` reran after `6f5884c0`; `qe-p13-provider-off`, the 145th spec file, ran in the fault pass and passed first time. 31 receipts name a failed attempt, by family prefix. `S12_P28.md` §3 names each. Receipts that still carry a limitation sentence written before a rebuild ("fails on the 45b95065 images", QE-P12-pacing-reason's "on the d1113d4a images the 04 checks fail") PASS on `f73fdb09`; those sentences no longer apply.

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

**S12-P28 · AI Native Loop as its own sidebar entry, and the links to QuantBT (DX-415…418).** 9 new receipts on `42a02433`, fresh cell volumes; the other 219 rewritten; QF-GW-38 graded again by the same reviewer, who did not see the authors' verdict.
- QE-P28-entries-admin, QE-P28-entries-user, QE-P28-direct-routes, QE-P28-quantbt-current, QE-P28-sidebar-switch: the two sidebar entries in order, current state, breadcrumb and a click from one to the other, as admin and as researcher.
- QE-P28-run-links, QE-P28-new-links: each link opens the same object on its QuantBT screen with real content, and Back returns; QE-P28-new-links carries `blocked_by` for `run_overview_legacy`.
- QE-P28-removed-routes, QE-P28-registry-links: the three routes still resolve to their briefs, and the registry and links read as DX-415 says.
- Reverse links from QuantBT are not in these receipts: there are none yet (DX-416).

**S12-P25/P27 · the last gaps of QF-GW-38 and a revision the page read too late (DX-410…413).** No new receipt: 219 rewritten on `d589c47b` (fresh cell volumes), QF-GW-38 graded a last time by the same reviewer, who did not see the authors' verdict.
- QE-P20B-kit-map and QE-P23: S01 task, binding and runtime, S03 the effect, S05 commands counted through the plan's nodes, S12 a replayed receipt, S13 generic operations and the review's rows, S15 the refused answer, O1 from the stored binding and start, O2 from the adapter's own call list.
- QE-P19A-unpin found F52 and stays the test of it.

**S12-P23/P24 · the kit gaps of QF-GW-38 and the stopped-turn Retry (DX-404…409).** 8 new receipts on `85f2ef50` (fresh cell volumes), QF-GW-38 graded by a reviewer who did not see the authors' verdict.
- QE-P23: a replaying cut around a tool, compaction, the order of checkpoints and side effects, AUTH_REVOKED, a membership revoked while the stream holds, an SDK loop bridge refused, a stopped turn's Retry on 02–06, a refused Retry.

**S12-P22 · rows short because the product lacked something (DX-396…403).** 12 new receipts on `b21dcbaa` (fresh cell volumes), the eight rows graded by two reviewers who did not see the authors' verdicts.
- QE-P22A: Send to full verification with its binding, finding and metric to source, readout rows, capsule selection, draft entries on 01 cold and bound.
- QE-P22B: Retry on a failed turn, a re-check that clears its refusal, ALPHA pin, Settings' 400 and 422 on the screen, a tool flag off through the gateway.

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
- QE-P15-load: inside the envelope of DX-378, every SLO met: 30 turns p95 1 380 ms, 6 analyses through the governor with one cancel, 2 Delta runs at once, worker 23 / 1024 MiB, 0 5xx, nothing left behind (QE-T083, the aggregate half of QE-T082). The DB lane, run for the first time, found the race F28 (DX-376); 8 of 8 after the fix.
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
| F32 | A template picked on 01 is not carried to 02: all five entries land on the same 02 and the title says so (QF-01-07) | AI Native FE gap | fixed, DX-396 (`QE-P22A-start-cold`, `-bound`) |
| F33 | Send to full verification carries no binding from 05 to New Run: the person starts the form again (QF-05-16) | Research New Run takes no prefill (C3) | wrong: New Run takes `?alpha=&av=`, 05 sent no binding; fixed, DX-397 (`QE-P22A-read-verify`) |
| F34 | An approval that never existed reads `APPROVAL_EXPIRED` | AI Native BE (wording) | recorded for codex |
| F35 | Back from the Hub keeps its hash; 06 says "Check candidate · not offered at this step"; an empty result chart reads as a gap until the row loads | Research (`src/research`, protected) and AI Native wording | recorded |
| F36 | An OUTCOME_UNKNOWN past the preflight TTL holds that actor's pacing slot for good: later dispatches defer, no screen control clears it, only a BR-14 lookup can | AI Native BE, BR-14 (R1) | recorded high (DX-393); the gate stays, a double run is worse |
| F37 | The hi-fi's generic `Pin to session` is not built; pins are per kind and ALPHA has no pin control (QF-01-05) | AI Native FE gap, or a decision that per-kind controls are the row | decided, DX-400: the per-kind pickers are the row; ALPHA has its control (`QE-P22B-alpha-pin`) |
| F38 | 05 draws no selected params and no modeled events (QF-05-12); the plan's pins exist, modeled events live on Replay | AI Native FE gap | fixed, DX-396 (`QE-P22A-readout`); a modelled value needs a native run, unit-tested |
| F39 | 03, 04 and 06 offer no Retry turn after a failed agent turn; the card is on 01, 02 and 05 (seen on 03 on the cell, 04 and 06 by code reading) | AI Native FE gap | fixed, DX-396, on 02 too (`QE-P22B-retry-failed-turn`) |
| F40 | The Hub publishes one fold for a fixed-window run while 05 says fixed windows are never folds (`core.fold_navigation`) | Research Hub or AI Native wording: needs a decision | decided, DX-398: 05 draws the Hub's fold with no OOS claim |
| F41 | 04's quota view reads `details.gate` not published although the server named the gate: a refused preflight writes no attempt row | AI Native BE | narrowed: the cell is dropped on 04; Backend request for the preflight's native facts on the command read |
| F42 | Settings cannot reach its typed 422 line: `max={limit}` lets the browser stop the submit; on this cell every limit equals the schema ceiling, so a POST above it answers 400 | AI Native FE | fixed, DX-396 (`QE-P22B-preferences-400`, `-422`) |
| F43 | After a refused registration, the banner's Check again passes but the `alpha.register_draft` refusal stays on screen until Register is tried again or the page reloads (read in `RefineCandidate.tsx:427`, which clears `authoring.validate` only; not asserted on the cell) | AI Native FE | fixed, DX-396 (`QE-P22B-recheck-clears-refusal`) |
| F44 | A focused button that disables itself leaves focus on the body, so `Drawer` lost Esc and Tab (found by `QE-P22B-alpha-pin`) | AI Native FE | fixed, DX-399 |
| F45 | A stopped turn has its Retry card on 01 only: `recover: "STOPPED"` is ignored on 02–06 | AI Native FE | fixed, DX-405 (`QE-P23-stopped-retry`) |
| F46 | A refused Retry reads `not sent · … · your text is kept`; for a retry there is no text | AI Native FE wording | fixed, DX-405 (`QE-P23-retry-refused`) |
| F47 | The Library dialog reads the first page of registered versions and has no next page; it says so | AI Native FE | recorded |
| F48 | 05 opens the cited run's Hub at its head: `evidence_ref` names revision, lane and metric, and the Hub route takes a run only, so the metric is lost on the click (QF-05-13, R1 of the wave) | Research route (`src/research`, protected) | request: a Hub route query taking the evidence ref |
| F49 | A failure the provider marked not retryable read "the session has not offered a retry for this turn yet" on the provider card, and 01's next line read "retry the turn" (found on the first real run of `QE-P23-one-orchestrator`) | AI Native FE | fixed, DX-406 |
| F50 | `QE-P19C-align-digest` raced the page: the session's own read reaches a moved head in about 95 ms and closes the review, which is the design (the card bound the old digest), so a click after an actionability wait can land on no button | spec | fixed, DX-408: the spec scrolls first and clicks with no actionability wait |
| F51 | `QE-P20B-kit-map`'s `fully driven` count could not fail, kit checks the store can answer had no expect, and S13 named a receipt retired in P22 (found by the grade of QF-GW-38) | spec | fixed, DX-418: QF-GW-38 PASS, 18 of 18, with the limits written there |
| F52 | A second pick right after an accepted write went out on the old revision, came back 409 and read "changed in another view", though the person's own write had moved it (`QE-P19A-unpin`, closing run on `10e1aeec`) | AI Native FE | fixed, DX-411 |
| F53 | `qe-p12-concurrent-manual` left its wait in the window where the fourth node had left `not_started_nodes` with no run linked yet, then listed a run its read did not hold | spec | fixed, DX-413: the wait also reads `unresolved_nodes` |
| F54 | The Library dialog's run row test read the row by exact text after the row gained its `open ›` link | spec | fixed, DX-418 |
| F55 | `qe-p28-nav-split` took the newest imported run, whose lineage has no RUN node, matched both Copy buttons of a feature brief, and looked for a Conversation card on the Context tab | spec | fixed, DX-418 |
| F56 | Registry revision 8 fails pins it may not edit: `execution.test.tsx`, backend tests, `execution-n29-product-acceptance.py`, visual baselines | scope | open, DX-417; backend and Execution owners |
| F57 | With `FEATURE_AI_NATIVE` off the sidebar still shows AI Native Loop and the refusal misstates the cause | contract | open, DX-417, B4 |
| F58 | No link leads from QuantBT back to AI Native on a run or alpha | contract | open, DX-416, R1–R6, B1–B3 |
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
| Backup / restore | BR-110 on `42a02433`: content diff 0 and the control-api repository reads the restored copy, staged artifact bytes = manifest | REAL PASS |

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

S12-P11 recheck (`QE-W5-walkthrough-recheck`, rerun on `42a02433`): #8 and #13 still reproduce (recorded design items), #25 is fixed, #26 reproduces at 390 px only. Each item of the A2 §11.4 checklist is mapped to its evidence in `phase-reports/S12_P11.md` §4; S12-P12 adds the two items it left open, both on `5efe9df5` (`phase-reports/S12_P12.md` §3): **long source** (QE-P12-long-source): 203 406 bytes pasted with Control+V plus a typed line, the editor scrolls inside the dock at 1440 × 900 with Save and Check in view, Save stores exactly those bytes, Check passes 7 / 7 gates on them, 262 144 bytes save and check, 262 145 bytes and a multibyte source over the byte limit are refused 413 with "nothing was saved"; **two jobs in parallel** (QE-P12-pacing-reason, QE-P12-concurrent-manual-job): a second probe waits on pacing and 04 says so; a manual run next to a batch is kept apart.

S12-P13 (walk-through style, from the agents' reports on `5efe9df5` / `a4d0f0fc`): the 02 dock at 1280 × 800 and the stale Save reason are fixed (F16); still recorded, unclear or silent: 03 expired gate line "7 PASS · all_pass true · expired …Z" next to its note; `alpha.register_draft` disabled with VALIDATION_REQUIRED, not EXPIRED; 04 shows the source version id only and the comparability verdict only on 05; reading two runs' evidence means pin, read, pin, read ("Tool results: DENIED TOOL_REF_NOT_PINNED", then INSUFFICIENT_BINDING "missing · fact.lane, candidate.evidence, baseline.evidence" with no hint); the contract read lists the FIXED `notional` in `required_pins`; Research Split "span [2026-04-27, 2026-08-14)" does not say warmup; the agent's evidence etag differs from the Evidence Hub's at the same revision; "0 series as facts only" counts series kinds asked; `read_search` on a fixed-profile run says "unavailable right now"; "Tool results: FAILED AI_NATIVE_NOT_READABLE." gives no reason; 03 `authoring.validate` reason has no `data-reason-kind` and the 03 dock Check gives its reason in the title only.

What worked, per the walk-through: the sign-in page with no session; opening a page creates nothing (01 creates the session on the first Send); disabled actions carry reasons; 03 gate results name the exact revision; probe cost and allowance before approval; a refused formula queues nothing and says so.

## Not yet covered by this register

The AI lanes (native provider, QE-P); the CANDLE analysis half of J02 and the chart pan / zoom / timeframe on bars (no readable bars on the cell, R5); Research-side entry hooks (BR-09 / BR-86); modes 4 / 5 (consumer gap, DX-339); the Access layer (the cell runs `AUTH_MODE=dev`, so Cloudflare Access is not exercised); Firefox / WebKit. Hand-off status: `IN_SCOPE_WORK_REMAINS` (A2 §16.4).
