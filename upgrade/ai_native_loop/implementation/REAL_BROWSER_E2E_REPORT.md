# AI Native · real browser E2E report (A2 §11, §16.2)

```text
status:   running register · last update 2026-10-30 (S12 P7 + P8 + P9 rechecks DX-337 / DX-338 + P10 DX-339…347 + P11 DX-349…358 + P12 DX-359…363 + P13 DX-364…370 + P14 DX-371…374 + P15 DX-375…381 + P16 DX-382…384 + P17 DX-385…387 + P19 DX-388…391 + P20 DX-392…395 + P22 DX-396…403 + P23/P24 DX-404…409 + P25/P27 DX-410…414 + P28 DX-415…418 + P29 DX-419…426, gates QE-3 / QE-4 PARTIAL)
cell:     ai-native-cell on primus-research (DX-319, DX-328), tested commit f4f7414c81c12a1ba889a336fc2509d03c01dd93, last migration 1723680000181
provider: TEST_ADAPTER (server-side scripted adapter, DX-325); no native provider; no AI lane PASS is claimed (DX-322)
receipts: owner-only files in the cell home (~/.config/ai-native-cell/receipts/f4f7414c81c1/<test_id>.json, mode 600), never in Git; this table carries their sha256-16
```

228 rows below ran in a real browser (Playwright, headless Chromium) against the cell's real BFF, Control API, portal-api, QuantBT worker, the separate analysis worker (`cell.sh worker separate`, DX-357) and PostgreSQL; the two QE-T004 rows, QE-P13-ops-metrics, the QE-P15 field-manifest, additive, load, quality-cost and dataset-metadata rows QE-P18-backend-reads and QE-P20A-capsule-read are API checks sent from the browser context (lane DOMAIN_API_REAL; their network log is empty or holds only what a page read) and BR-110 is a scripted drill. No `route.fulfill`, no HAR, no stub. Fault rows (J05, J10, J12, QE-P12-runner-restart, QE-P13-worker-restart, QE-P13-provider-off, QE-P14-worker-result, QE-P14-finalize-crash, QE-P15-dispatch-timeout) inject labelled dev-cell faults only: browser offline, `cell.sh compose restart control-api`, `cell.sh compose pause|unpause|kill|start control-api`, a cell psql session holding the manifest table or `research.runs`, `cell.sh compose stop|kill|start ai-native-worker`, the runtime off switch (`cell.sh ai-native off|on`), the provider slot off (`cell.sh adapter off`, then back to `test`); the expiry row runs on a 90 s question card TTL (`cell.sh ttl`, set back to 24 h after it). QF-04-15 runs with `FEATURE_AI_NATIVE_RUN_CANCEL` on in the cell only (`cell.sh flag`, DX-339). Specs: `apps/portal/frontend/e2e/ai-native/real/*.real-spec.ts`, config `playwright.real.config.ts`.

## Images of the tested commit

| Service | Image id |
|---|---|
| control-api (+ python worker) | `sha256:920a44ff8102ba3cd5d59fbd7986cf56dd990bbe9468ec8948a3a64231f5fb9b` |
| portal-api / quant-worker-py | `sha256:dee11f31e698a4949b347bb30f56d068cdddb14aff819c19ff2de08d6c234824` |
| portal-web | `sha256:4436e3d68ad6025847c813ec99d1b447202d59c053d14a40302f99c5de8c91b8` |
| portal-postgres | `sha256:cf78e76683b9ca8c5733cbbdce6c9262b45b6767934dd0a95e671f9a0fc20685` |
| portal-nats | `sha256:b83efabe3e7def1e0a4a31ec6e078999bb17c80363f881df35edc70fcb6bb927` |

## Receipts

| Receipt (`test_id`) | Requirement | Lane | Actor | Receipt status | Canonical run | sha256-16 |
|---|---|---|---|---|---|---|
| `QE-T003-admin-shell` | QE-T003, QE-T097 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `04bd562af9eb8d20` |
| `QE-T004-researcher-negatives` | QE-T004, QE-T074 | DOMAIN_API_REAL | USER (member) | PASS | none | `02e121041f4c9c94` |
| `QE-T004-outsider-session` | QE-T004, QE-T073 | DOMAIN_API_REAL | ADMIN (setup) + USER (non-member) | PASS | none | `4e8bb2c64381bae9` |
| `QE-J01-manual-delta-ai-native-ON` | QE-J01, QE-T001, QE-T002 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_c008abfe2851a61f2756ef1dfca24a9f` | `f91cb7d97b7e387b` |
| `QE-J01-manual-delta-ai-native-OFF` | QE-J01, QE-T001, QE-T002 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_09927cc04f2f9b6aa2d9248eba231cda` | `301ce5f2f93cd2a4` |
| `QE-J02-cold-analysis` | QE-J02 | BROWSER_DOMAIN_REAL | USER (cell-researcher) + non-owner negatives | PASS | none | `69ea97917e423cb6` |
| `QE-J03-imported-draft` | QE-J03 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `2cc24a0898c7f594` |
| `QE-J04-fixed-probe` | QE-J04 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_cdba525e596628ca28cb2b234dbb783e` | `0c3854cb32794a20` |
| `QE-J05-agent-actions` | QE-J05, QE-J11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_f63b4d22233fe35ae3693a4d867efd67` | `305288574dfd1cba` |
| `QE-J06-matched-batch` | QE-J06 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_3ece2d93091679268f542e0a1960a300` | `59a6d69dca1d040a` |
| `QE-J07-protocol-readout` | QE-J07 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_500e7db9ee3d0f9819dc5f9d8d27915a`, `rrun_36b77b4dc67517a7339a256da562d457` | `4cf6816f77a5b77d` |
| `QE-J08-evidence-next-version` | QE-J08 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_f63b4d22233fe35ae3693a4d867efd67` | `09da2a7cbe6d15e5` |
| `QE-J09-permissions-multi-user` | QE-J09 | BROWSER_DOMAIN_REAL | ADMIN, member, outsider, revoked | PASS | none | `5bc1d69ed26c7db4` |
| `QE-J10-crash-reconnect` | QE-J10 | BROWSER_QUANTBT_REAL (fault) | ADMIN | PASS | `rrun_5a6de358d1761e3a39b3d65adee5e78a` | `5d2ac94257cec719` |
| `QE-J11-long-context` | QE-J11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_500e7db9ee3d0f9819dc5f9d8d27915a`, `rrun_36b77b4dc67517a7339a256da562d457` | `28926b426d24b217` |
| `QE-J12-flag-off-restore` | QE-J12, QE-T091 | BROWSER_QUANTBT_REAL (fault) | ADMIN | PASS | `rrun_cd0e36f788f8a4cc8cd688aaece53a97` | `82b412320947c6a2` |
| `QF-04-15-run-cancel` | QF-04-15, QE-J10 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_0c9f479c130c8fddb76fac49af28a5c4` | `76c712bc9ae264e0` |
| `QE-W1-cold-import` | QE-T017, QE-T008, QF-02-20 | BROWSER_DOMAIN_REAL | ADMIN (+ signed-out negative) | PASS | none | `f91ebc96882198a0` |
| `QE-W1-02-reject-undo` | QE-T020, QF-02-02, QF-02-04 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `2887c131d66728f0` |
| `QE-W1-03-agent-reject-apply-check` | QE-T055, QE-T020 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `1de0bd8cda387170` |
| `QE-W1-03-inputs-register-review` | QF-03-11, QF-03-04, QE-T040 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `5b8ea6e01d5910c2` |
| `QE-W1-03-fail-reload-semver` | QE-T022, QF-03-02, QE-T023 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `d177a764a2bc237d` |
| `QE-W1-03-duplicate-bytes` | QE-T023 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `54c6b81c8e508ef8` |
| `QE-W2-csrf-scope` | QE-T004, QE-T074, QF-BE-10 | BROWSER_DOMAIN_REAL | ADMIN (setup), member, outsider | PASS | none | `d31cbd69b1440c3e` |
| `QE-W2-revoke-artifacts` | QE-T073 | BROWSER_DOMAIN_REAL | revoked (SQL revoke on the cell DB) | PASS | none | `62f35e715aa2a6f8` |
| `QE-W3-T026-plan-before-approve` | QE-T026 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `1f0a0d802c431e77` |
| `QE-W3-T026-approve-cost` | QE-T026 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `2f6f8df8be1d43b4` |
| `QE-W3-T027-change-stales-grant` | QE-T027, QF-04-11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | none | `e236754ee0ee16c7` |
| `QE-W3-T031-two-tabs-one-run` | QE-T031, QF-04-23 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_aa480dc433ff68f8fdfb015ef1ff2421` | `0a7d409c36e4db5b` |
| `QE-W3-T035-steer-revoke-remaining` | QE-T035, QF-04-10, QF-04-12 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_a1532bce3634b045fc9c686f3e10a9ef` | `6536701c8d3c95d7` |
| `QE-W3-T036-backend-continuation` | QE-T036, QF-04-13, QF-04-14 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_7b04cf6c334fe389fddbdddf15873b8f`, `rrun_da334774119e502e51de98069ce4ddd4` | `4f4cd0dc0c0c5a00` |
| `QE-W3-reuse-composer` | QE-T033, QE-T034, QE-T041, QF-04-07 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_0323aafaabd5c177a2e68114c4f7b78c`, `rrun_0bb5bd54bdb062366614e6a68790391b` | `3f88b2f506561c1c` |
| `QE-W4-loop-map-counts` | QE-T037, QF-00-07 | BROWSER_DOMAIN_REAL | USER (member), ADMIN | PASS | none | `6ea8cf697804b49c` |
| `QE-W4-start-brief-composer` | QE-T038, QF-01-06, QF-SH-19 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `b93d118302cbea2d` |
| `QE-W4-suggestion-no-dispatch` | QE-T028, QF-SH-15 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `d4337676b2d41e7d` |
| `QE-W4-question-cancel-refused` | QE-T054, QF-SH-13 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `f60b1ad0b66205a2` |
| `QE-W4-stream-persistence` | QE-T050, QF-SH-05 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `57b18b089fad82b8` |
| `QE-W4-source-switch-mid-stream` | QE-T086, QF-SH-24 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `a1b411bbc5b82c7c` |
| `QE-W4-read-results-series` | QE-T042, QE-T063 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_f63b4d22233fe35ae3693a4d867efd67` | `1cfeb24af6b0f8da` |
| `QE-W4-next-capsule-child` | QE-T043, QE-T068, QE-T075, QF-06-03, QF-06-09, QF-06-12 | BROWSER_QUANTBT_REAL | ADMIN, member (negative) | PASS | `rrun_cdba525e596628ca28cb2b234dbb783e` | `67ae0d750f8214df` |
| `QE-W4-branch-child-cursor` | QE-T043, QE-T068 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_0bb5bd54bdb062366614e6a68790391b` | `d4557c3e7ad046d0` |
| `QF-W4-unknown-session-neutral` | QF-SH-31 | BROWSER_DOMAIN_REAL | ADMIN, outsider | PASS | none | `27724a96d2a3f594` |
| `QE-T046-real-widths` | QE-T046 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_870e1d67c6424c9a7ab272605f19c5c4` | `6bf38a5fbad35991` |
| `QE-T047-real-keyboard` | QE-T047, QF-SH-10 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_870e1d67c6424c9a7ab272605f19c5c4` | `fb7e50c22bd111a4` |
| `QE-W5-walkthrough-recheck` | walk-through #8, #13, #25, #26 (no QE-T row) | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `c5a62d3f5ce57f4c` |
| `QE-P12-worker-limits` | QE-T078 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `747017762a1d8761` |
| `QE-P12-concurrent-manual-job` | QE-J06 (concurrent manual job) | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_94e11cbbc8827ec8dcf66379effc910c`, `rrun_6248906b73d8f98524587ee3ebac4714` +3 | `9ffe215efd0ae4d2` |
| `QE-P12-retrieval-prior-evidence` | QE-T063, QF-GW-19, QF-GW-35, QF-BE-09 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_55e6398d021a44478c2905e9680e7106` | `2a87c5a16540f0bf` |
| `QE-P12-long-source` | A2 §11.4 long source | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `7536a2318a206923` |
| `QE-P12-pacing-reason` | A2 §11.4 two jobs in parallel, QF-04-17 (partial) | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_e49868535be5748c4d86b5e9d7dc1157`, `rrun_95bd817ce10a22e0474bbaf154c0e80d` | `653d5f62472bd1c7` |
| `QE-P12-runner-restart` | QE-T036, QF-04-14 | BROWSER_QUANTBT_REAL (fault) | ADMIN | PASS | `rrun_544f276cb2a919ffcea37b214b5f5f98`, `rrun_551dd2d3f7c84d754757cb0cad6d4088` | `0923301ef437f09e` |
| `QE-P12-interaction-expiry` | QE-T054, QF-SH-14 | BROWSER_DOMAIN_REAL | USER (cell-researcher) | PASS | none | `6ba5ce0d3f2b7d50` |
| `QE-P13-effective-flags` | QE-T003 | BROWSER_DOMAIN_REAL | ADMIN, USER, outsider | PASS | none | `56792e342a805169` |
| `QE-P13-analysis-cancel` | QE-T081, QF-02-14 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `d86f190f9fe90f19` |
| `QE-P13-worker-restart` | QE-T087 (worker side), QF-02-13 | BROWSER_DOMAIN_REAL (fault) | ADMIN | PASS | none | `8cb5adcd97f1a34f` |
| `QE-P13-ops-metrics` | QE-T103 (metrics ACL), QF-BE-01 | DOMAIN_API_REAL | ADMIN, USER, outsider | PASS | none | `aa2eba5c0231e736` |
| `QE-P13-dock-1280` | QE-T046 (02 dock, F16) | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `28bfbc01fe9f8a00` |
| `QE-P13-provider-off` | QE-T076 (provider OFF) | BROWSER_DOMAIN_REAL (fault) | ADMIN | PASS | none | `bde0c3f1ccabaa5a` |
| `QE-P13a-T057-gateway-refusals` | QE-T057, QF-GW-37 (partial) | BROWSER_DOMAIN_REAL | USER (cell-researcher) | PASS | none | `117078b7a6aefe83` |
| `QE-P13a-T076-provider-policy` | QE-T076 (TEST_ADAPTER), QF-SH-32 / 33 (partial) | BROWSER_DOMAIN_REAL | USER (cell-researcher) | PASS | none | `ebdc550b5c39cfe3` |
| `QE-P13a-T065-T066-packs` | QE-T065, QE-T066 | BROWSER_DOMAIN_REAL | USER (cell-researcher) | PASS | none | `c86c4401aa620981` |
| `QE-P13a-T069-T071-checkpoints` | QE-T069, QE-T071 | BROWSER_DOMAIN_REAL | USER (cell-researcher) | PASS | none | `7ec2c1b303fb5c9b` |
| `QE-P13a-T070-cross-user` | QE-T070 (draft path) | BROWSER_DOMAIN_REAL | USER, outsider | PASS | none | `4350a6e38a4ad0c9` |
| `QE-P13b-03-expired-ttl` | QE-T022, QE-T023, QF-03-02 | BROWSER_QUANTBT_REAL | ADMIN | PASS | none | `feec6c7f34b75b91` |
| `QE-P13b-04-binding-runtime` | QE-T006, T010, T011, T019 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_ef7713a1d55f2e9d32631e7cabc55626` | `3425260696d940e2` |
| `QE-P13b-research-split-search-freeze` | QE-T012 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_ef7713a1d55f2e9d32631e7cabc55626` | `2bed9bd479f3994a` |
| `QE-P13b-05-baseline-confounded` | QE-T064, QF-05-11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_ef7713a1d55f2e9d32631e7cabc55626` | `771ad20fd85ab754` |
| `QE-P13b-04-same-key-conflict` | QE-T030 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_b07fc6975743fc312f86221177e1433a` | `2c689132450e24fa` |
| `QE-P13b-05-baseline-intended` | QE-T064, QF-05-11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_b07fc6975743fc312f86221177e1433a`, `rrun_ef7713a1d55f2e9d32631e7cabc55626` | `bf55ae2d8218c41c` |
| `QE-P13c-T066-run-packs` | QE-T066 (Q), QF-GW-41 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_8888de912916a41a241368aeabc8d3c7`, `rrun_94e11cbbc8827ec8dcf66379effc910c` | `1314a6fec24b6b4d` |
| `QE-P13c-T052-diagnose` | QE-T052 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_8888de912916a41a241368aeabc8d3c7` | `9be34b1524e5ea23` |
| `QE-P13c-T062-T070-run-reads` | QE-T062 (first pages), QE-T070 (evidence cache) | BROWSER_QUANTBT_REAL | ADMIN, USER, outsider | PASS | `rrun_94e11cbbc8827ec8dcf66379effc910c` | `243483c085afa492` |
| `QE-P14-worker-result` | QE-T079 (DX-371) | BROWSER_DOMAIN_REAL (fault) | ADMIN | PASS | none | `f378325345635bc4` |
| `QE-P14-finalize-crash` | QE-T080 (DX-372) | BROWSER_DOMAIN_REAL (fault) | ADMIN | PASS | none | `ecd95c8af16ff109` |
| `QE-P14-history-paging` | QE-T062 (full history), QF-GW-12, QF-GW-09 (partial) | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_94e11cbbc8827ec8dcf66379effc910c` | `a21a8c650bffb71f` |
| `QE-P14-checkpoint-records` | QE-T069 (uncertainty, DX-373) | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_f63b4d22233fe35ae3693a4d867efd67` | `32dc23856796ccae` |
| `QE-P14-research-smoke-ON` | QE-T094 (flag ON reference) | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_c008abfe2851a61f2756ef1dfca24a9f` | `24cf177e39d570e0` |
| `QE-P14-research-smoke-OFF` | QE-T094 (flag OFF) | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_c008abfe2851a61f2756ef1dfca24a9f` | `4df16ad03af265c1` |
| `QE-P15-gateway-lanes` | QE-T051, QE-T089, QF-GW-07, QF-GW-09 | BROWSER_QUANTBT_REAL | ADMIN, USER, outsider | PASS | `rrun_ce7cc1e83f9a97c8af8464b7b58b75ac` | `c5ed12a32f8ca065` |
| `QE-P15-report-readonly` | QE-T090 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_e59d251acee01edea88f7495bac535a2` | `22e17854b54f41e2` |
| `QE-P15-dispatch-timeout` | QE-T032 (thanhvuong half), QF-04-16 | BROWSER_QUANTBT_REAL (fault) | ADMIN | PASS | `rrun_b76874bacd102cf22d90e992d83864e8` | `8810af4a5ee8001c` |
| `QE-P15-field-manifest` | QE-T061 | DOMAIN_API_REAL | ADMIN | PASS | `rrun_e59d251acee01edea88f7495bac535a2`, `rrun_d1d203147852ea5c928ae67c1c8a5184` +1 | `c3595137c7f5a09b` |
| `QE-P15-additive` | QE-T093 | DOMAIN_API_REAL | ADMIN | PASS | `rrun_e59d251acee01edea88f7495bac535a2` | `a971ff058ca3ce0e` |
| `QE-P15-load` | QE-T083, QE-T082 (aggregate half) | DOMAIN_API_REAL | ADMIN, USER, outsider | PASS | `rrun_867b7a3ad949b557e05728d880359971`, `rrun_a97ef422c6a24a9e2cbca9e65e1cef61` | `a9ae187eb8be49c0` |
| `QE-P15-quality-cost` | QE-T072 | DOMAIN_API_REAL | ADMIN | PASS | `rrun_cfb02edef01545b933e0c4d03b702f51` | `0745d43256897cc4` |
| `QE-P15-dataset-metadata` | QE-T005 (metadata half) | DOMAIN_API_REAL | ADMIN | PASS | none | `ec97eac00a7d41f2` |
| `QE-P16-causal-cutoff` | QE-T067, QE-J09 (causal half) | BROWSER_DOMAIN_REAL | ADMIN | PASS | `rrun_d27074ddfacefcabd07da0437b866458` | `65e44014cbeef6ab` |
| `QE-P17-gateway-reads` | QE-T048, QF-GW-04 … 36, F19 | BROWSER_QUANTBT_REAL | ADMIN, outsider | PASS | `rrun_b980a4075529a33096764eaf0260a72c` | `6e2b50639679330c` |
| `QE-P17-gateway-batch` | QE-T048, QF-GW-29 … 31 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `cf535cfefd3dcf1a` |
| `QE-P17-stop-after-receipt` | QE-T048, QF-GW-24, QF-GW-40 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `7a940c822d6a8180` |
| `QE-P18-loop-map` | QE-T048, QF-00-01 … 06 | BROWSER_DOMAIN_REAL | ADMIN, outsider | PASS | none | `1ca54cba55ad3563` |
| `QE-P18-backend-reads` | QE-T048, QF-BE-05 … 08 | DOMAIN_API_REAL | ADMIN, outsider | PASS | none | `29940358379befd8` |
| `QE-P18-task-controls` | QE-T048, QF-SH-06 … 08 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `75a8d83413d1419b` |
| `QE-P19A-assessment` | QF-BE-11 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `ec9bc495fbfc4051` |
| `QE-P19A-attachments` | QF-SH-17 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `fac47fcfa0cfa741` |
| `QE-P19A-chips` | QF-SH-16 | BROWSER_DOMAIN_REAL | USER | PASS | none | `16f4411570bcc4a3` |
| `QE-P19A-choose-data` | QF-01-01 | BROWSER_DOMAIN_REAL | USER | PASS | none | `b61f577a318dd914` |
| `QE-P19A-clock-clear` | QF-01-03 | BROWSER_DOMAIN_REAL | USER | PASS | none | `c1def68e2a79c41b` |
| `QE-P19A-conflict` | QF-SH-30, QF-SH-04, QF-01-01 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `5280722f61b9e8f3` |
| `QE-P19A-counterexamples` | QF-01-12 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `78372d27998a51d5` |
| `QE-P19A-evidence-link` | QF-SH-38 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `069c2da1aa9b2561` |
| `QE-P19A-expand` | QF-SH-18 | BROWSER_DOMAIN_REAL | USER | PASS | none | `34010b54086b3084` |
| `QE-P19A-gap` | QF-SH-29 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `f90da4c09431503d` |
| `QE-P19A-identity` | QF-SH-23 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `e49dd8e1f4140140` |
| `QE-P19A-import` | QF-01-08 | BROWSER_DOMAIN_REAL | USER | PASS | none | `4d6f0f2e9d99c662` |
| `QE-P19A-keys` | QF-SH-03 | BROWSER_DOMAIN_REAL | USER | PASS | none | `a476999b4efb5208` |
| `QE-P19A-mode` | QF-SH-04 | BROWSER_DOMAIN_REAL | USER | PASS | none | `c9d72cd379c09d88` |
| `QE-P19A-pin-run` | QF-01-04 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `a74514b7df780ff0` |
| `QE-P19A-provider` | QF-SH-32, QF-SH-33 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `7490dea13eeec46a` |
| `QE-P19A-quick-probe` | QF-01-10 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `cbbd1a1874178c47` |
| `QE-P19A-reconnect` | QF-SH-29 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `38362ceed86f5752` |
| `QE-P19A-reply` | QF-SH-11 | BROWSER_DOMAIN_REAL | USER | PASS | none | `3e1dbc10e76c0699` |
| `QE-P19A-send-actions` | QF-SH-02 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `47019d18853f817b` |
| `QE-P19A-skip` | QF-SH-12 | BROWSER_DOMAIN_REAL | USER | PASS | none | `3659bf3a79d2a778` |
| `QE-P19A-steps` | QF-SH-20 | BROWSER_DOMAIN_REAL | USER | PASS | none | `42b31599c8a1f9a3` |
| `QE-P19A-tabs` | QF-SH-21 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `abb38c7f57b550de` |
| `QE-P19A-test-claim` | QF-01-11 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `719b645df3be66ac` |
| `QE-P19A-unpin` | QF-01-05 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `d95f0f71c83d00db` |
| `QE-P19A-usage` | QF-SH-35 | BROWSER_DOMAIN_REAL | ADMIN, USER | PASS | none | `fc39bb73f2c01a29` |
| `QE-P19B-adapter-boundary` | QF-GW-38 | BROWSER_DOMAIN_REAL | USER | PASS | none | `77dcb9f6d0bc389b` |
| `QE-P19B-analysis-approval` | QF-02-31 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `df6ca75f9d0c8886` |
| `QE-P19B-analysis-card` | QF-02-12, QF-02-17, QF-02-27, QF-02-28 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `7204b2972672c33e` |
| `QE-P19B-analysis-rows` | QF-02-15 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `33b853ced9be3a03` |
| `QE-P19B-apply-review` | QF-02-01, QF-02-03, QF-02-24 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `0052fe41d2fc0374` |
| `QE-P19B-branch-to-edit` | QF-02-33 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `329a03cfcf3b3f2b` |
| `QE-P19B-cas-conflict` | QF-02-07, QE-T020 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `b1418221846e0f23` |
| `QE-P19B-cold-create` | QF-02-19 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `e59acaaf182064e8` |
| `QE-P19B-cold-pick` | QF-02-21 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `0952dc0e3f668f3e` |
| `QE-P19B-fe-branch-moves` | QF-02-33 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `adf28aff3083fc01` |
| `QE-P19B-fe-formula-dataset` | QF-02-12 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `fa98a97841f0781a` |
| `QE-P19B-fe-preview-words` | QF-02-01 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `f473ce7b8f8354d6` |
| `QE-P19B-fe-review-diff-dock` | QF-02-03 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `e6da0f8c0d9491f9` |
| `QE-P19B-gateway-errors` | QF-GW-37, QE-T057 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `6c4edc990d7a109a` |
| `QE-P19B-gateway-tools` | QF-GW-03, QF-GW-15, QF-GW-16, QF-GW-17, QF-GW-20, QF-GW-21, QF-GW-23 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_af9f5c7bdff2d8b9bfdd86bc46b71fcb` | `718b0e6bf30d642e` |
| `QE-P19B-market-context` | QF-02-10 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `f36790f211ea6686` |
| `QE-P19B-quick-probe` | QF-02-29 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `342516be62a085e3` |
| `QE-P19B-r5-absence` | QF-02-05, QF-02-06, QF-02-08, QF-02-11, QF-02-12, QF-02-16 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `659ac77bfa1078e3` |
| `QE-P19B-stale-regenerate` | QF-02-26 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `25ca952e0ef3d22a` |
| `QE-P19C-align-digest` | QF-03-16, QF-03-07 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `9514db4a8c4d8b3a` |
| `QE-P19C-batch-review` | QF-04-03, QF-04-18, QF-04-20, QE-T026 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_e288cc2311c435ab9c87144106e5cb6f`, `rrun_70e54e1ae8351678a4225f0120902131` | `de569dad49bf2ae9` |
| `QE-P19C-branch-check` | QF-03-09, QF-03-18, QF-03-21 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `228bda1ef9f2e6b4` |
| `QE-P19C-dock-run-stop` | QF-04-05, QF-04-25, QF-04-21 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_eb966e7230f6be8570ccafa7cdde58b6` | `67f40023c98ae8dd` |
| `QE-P19C-fix-problems` | QF-03-12 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `ffb7db5860287ff5` |
| `QE-P19C-gate-chips` | QF-03-03 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `a6ced25546f7c51a` |
| `QE-P19C-open-progress` | QF-04-21 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_eb966e7230f6be8570ccafa7cdde58b6` | `2c09a95a5d082f9d` |
| `QE-P19C-plan-head` | QF-04-19, QE-T027 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `b70f16a72f478b80` |
| `QE-P19C-plan-superseded` | QF-04-19 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `4b40d9314adc8948` |
| `QE-P19C-register-stage` | QF-04-06 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `b8eef06f4b8b0cf1` |
| `QE-P19C-register-stage-after` | QF-04-06 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `182ac3770b4bf376` |
| `QE-P19C-same-bytes` | QF-03-05, QE-T023 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `52f4e49bf0824dc7` |
| `QE-P19D-branch-scope` | QF-SH-09, QF-06-13, QF-06-17 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_500e7db9ee3d0f9819dc5f9d8d27915a` | `e7cb1c375fa07ac0` |
| `QE-P19D-capsule-list` | QF-06-11 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `b69ed18bb14318b9` |
| `QE-P19D-chart-absence` |  | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `374a6c822ab1fce3` |
| `QE-P19D-core-records` | QF-05-09, QF-05-10 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_4d482ae17d215635bdd4f94f5d375349` | `9314e7f70bc73865` |
| `QE-P19D-dataset-chart-state` |  | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `b28d3e3241776c9b` |
| `QE-P19D-lane-conflict` | QF-05-03 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_cf1a41ed2e29249f80197225fc36f28d` | `e941f768014982cb` |
| `QE-P19D-next-decisions` | QF-06-06, QF-06-07, QF-06-08 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `a626be1a4ca71b6c` |
| `QE-P19D-next-source` | QF-06-04, QF-06-05, QF-06-15 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `b965b4504e7f33e3` |
| `QE-P19D-provider-consent` |  | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `51a981a2b268baf0` |
| `QE-P19D-read-batch` | QF-05-18 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_81c559b9f079d075ff76c618e44bd3e0`, `rrun_059d457ac07cc097b254caca373f4bc2` | `18e902d3c41dcb9a` |
| `QE-P19D-read-cold` | QF-05-15 | BROWSER_DOMAIN_REAL | ADMIN | PASS | `rrun_70e54e1ae8351678a4225f0120902131`, `rrun_e288cc2311c435ab9c87144106e5cb6f` | `f8ac02d5b28a952d` |
| `QE-P19D-read-lanes` | QF-05-03 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_ce7cc1e83f9a97c8af8464b7b58b75ac`, `rrun_500e7db9ee3d0f9819dc5f9d8d27915a` | `a9344b4ba8d76f9a` |
| `QE-P19D-read-nav` | QF-05-04, QF-05-13, QF-05-14, QF-05-16, QF-05-23 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_f63b4d22233fe35ae3693a4d867efd67` | `fd183b1183593e88` |
| `QE-P19D-read-prepare` | QF-05-17 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `43d1b59703b4ce4d` |
| `QE-P19D-read-readout` | QF-05-12 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_319d941edac6da9a6e6bafc52d652579` | `eb782917a706d841` |
| `QE-P19E-bars-tools` | QF-GW-22, QF-GW-26 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `0f7a8aebd7029bda` |
| `QE-P20A-ask-follow-up` | QF-04-24 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_235db9b7f713a72c6204c06d6dc3fe94` | `5e157f57e52de2c4` |
| `QE-P20A-capsule-read` | QF-BE-03 | DOMAIN_API_REAL | ADMIN, USER | PASS | none | `52f02e7a4e068099` |
| `QE-P20A-choose-data` | QF-01-02 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `6a8608c56e5257f9` |
| `QE-P20A-clear-range` | QF-02-09 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `8d72a7058a3d034b` |
| `QE-P20A-continue-analysis` | QF-02-22 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `e0fff5a77877503d` |
| `QE-P20A-import-source` |  | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `61157374916d8e07` |
| `QE-P20A-library` | QF-SH-36 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `e568f2f3e42322cf` |
| `QE-P20A-next-actions` | QF-06-16 | BROWSER_QUANTBT_REAL | ADMIN | PASS | none | `2f47c4373b14723c` |
| `QE-P20A-next-records` | QF-06-14 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_235db9b7f713a72c6204c06d6dc3fe94` | `c611fd1b387e27bf` |
| `QE-P20A-preferences` | QF-BE-12 | BROWSER_DOMAIN_REAL | USER, ADMIN | PASS | none | `3d6b7efaeaa81f1c` |
| `QE-P20A-read-again` | QF-00-10 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `4dc3916521c87927` |
| `QE-P20A-read-cancel-home` | QF-05-20 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_7aca3d3613632d3c5d6bf51c2f2e1297` | `7b5c3dd9a182807a` |
| `QE-P20A-read-dock` | QF-05-21 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_235db9b7f713a72c6204c06d6dc3fe94` | `985a0e3c59cbaebc` |
| `QE-P20A-read-nav` | QF-05-22 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_235db9b7f713a72c6204c06d6dc3fe94` | `faa3405808cf0210` |
| `QE-P20A-refine-rows` | QF-03-17, QF-03-19 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `aa0cc7d2d96ea5fa` |
| `QE-P20A-route-chip` | QF-SH-22 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `6ded9468e2cb9103` |
| `QE-P20A-seed` |  | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_3a25777846e8c5165031fa89d6a4f249`, `rrun_70d399507dbf87536be60ecc0ade0c75` | `44adf88770319d1b` |
| `QE-P20A-start-actions` | QF-01-13 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_235db9b7f713a72c6204c06d6dc3fe94` | `8b9dad36a659a549` |
| `QE-P20A-start-dock` | QF-01-14 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `7398a463d6e18dcd` |
| `QE-P20A-verify-actions` | QF-04-22 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_235db9b7f713a72c6204c06d6dc3fe94` | `231ff2a1c4c73363` |
| `QE-P20A-write-actions` | QF-02-30 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_235db9b7f713a72c6204c06d6dc3fe94` | `8ed7386eab563389` |
| `QE-P20A-write-details` | QF-02-32 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `313872d30cf6764f` |
| `QE-P20B-attach-acl` | QF-SH-17 | BROWSER_DOMAIN_REAL | USER (non-member), ADMIN, USER | PASS | none | `3dc62864e5e8f64c` |
| `QE-P20B-attach-cutoff` | QF-SH-17, QE-T067 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `019e7ddb21245cd5` |
| `QE-P20B-digest-fault` | QF-03-07 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `440664a474820941` |
| `QE-P20B-gateway-reads` | QF-GW-03, QF-GW-16 | BROWSER_DOMAIN_REAL | ADMIN, USER (non-member) | PASS | none | `c973d345ce021f22` |
| `QE-P20B-kit-map` | QF-GW-38, QE-T049, QE-T050, QE-T060 | BROWSER_DOMAIN_REAL | ADMIN | PASS | `rrun_90940a019ce2c0b23eb184b397fa051f` | `887f1c78ba546c8a` |
| `QE-P20B-nav-lane` | QF-05-14, QE-T044 | BROWSER_DOMAIN_REAL | ADMIN | PASS | `rrun_235db9b7f713a72c6204c06d6dc3fe94` | `d24ba9cb209eca96` |
| `QE-P20B-pacing-permit` | QF-04-17, QF-04-20 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_cc8c9ab01670b416b6e9d36a781d8e8a`, `rrun_ef99ff81cea54cd6a064d324dc2e7d09` | `ed8f7dc41bc1cca9` |
| `QE-P20B-pin-next-turn` | QF-01-05 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `11c141b5e5e6dcd3` |
| `QE-P20B-quota-retry` | QF-04-17, QF-04-20 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_8e365c5ce1bf47e266bd3918e6d688f5` | `39d4bf7714ccd456` |
| `QE-P20B-regenerate-head` | QF-02-26 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `7370dad408baf1e8` |
| `QE-P20B-unknown-lookup` | QF-04-21 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_e6438f0eaae025d7025294d198624f3c` | `64681a239097f7a7` |
| `QE-P22A-capsule-selection` | QF-06-11 | BROWSER_DOMAIN_REAL | ADMIN | PASS | `rrun_cbb3f934d7caff8dcc66f1c7c1eb6681` | `ff6b0ed453a9a921` |
| `QE-P22A-finding-source` | QF-05-13 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_f63b4d22233fe35ae3693a4d867efd67` | `9febb0fe0eb428d9` |
| `QE-P22A-read-verify` | QF-05-16 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_70d399507dbf87536be60ecc0ade0c75` | `36bb26c70c892770` |
| `QE-P22A-readout` | QF-05-12 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_cbb3f934d7caff8dcc66f1c7c1eb6681` | `a66eec73b8399119` |
| `QE-P22A-start-bound` | QF-01-07 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `1a641e3fa176f175` |
| `QE-P22A-start-cold` | QF-01-07 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `a7eae002faeb85b0` |
| `QE-P22B-alpha-pin` | QF-01-05 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `44c555d516c0bfcc` |
| `QE-P22B-preferences-400` | QF-BE-12, F42 | BROWSER_DOMAIN_REAL | USER | PASS | none | `780535c551b14f27` |
| `QE-P22B-preferences-422` | QF-BE-12, F42 | BROWSER_DOMAIN_REAL | USER | PASS | none | `c65e442bba19a8ec` |
| `QE-P22B-recheck-clears-refusal` | F43, QF-03-07 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `c2eaea2c03ade3fb` |
| `QE-P22B-retry-failed-turn` | F39 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `5bbc4b699e29e60c` |
| `QE-P22B-tool-flag-off` | QF-GW-37 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `0649cff7c5035424` |
| `QE-P23-kit-auth-revoked` | QF-GW-38 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `3997bb1ecfedc657` |
| `QE-P23-kit-compaction` | QF-GW-38 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `5c8705a13368b490` |
| `QE-P23-kit-cut` | QF-GW-38 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `06a3de47742b4c78` |
| `QE-P23-kit-member-revoked` | QF-GW-38 | BROWSER_DOMAIN_REAL | USER, ADMIN | PASS | none | `be0b6cc17563c366` |
| `QE-P23-kit-order` | QF-GW-38 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `1956bd32036cb2d1` |
| `QE-P23-one-orchestrator` | QF-GW-38 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `2cc5605d991f26a4` |
| `QE-P23-retry-refused` | F46, QF-SH-10 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `b7d787b0514a2904` |
| `QE-P23-stopped-retry` | F45, QF-SH-10 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `45a6ff0fd21607c4` |
| `QE-P28-direct-routes` | OWNER-S12-P28-NAV-SPLIT | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `3f1479c6d3058f87` |
| `QE-P28-entries-admin` | OWNER-S12-P28-NAV-SPLIT | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `2ff14eec93491033` |
| `QE-P28-entries-user` | OWNER-S12-P28-NAV-SPLIT | BROWSER_DOMAIN_REAL | USER | PASS | none | `258807612ed39366` |
| `QE-P28-new-links` | OWNER-S12-P28-NAV-SPLIT | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_f63b4d22233fe35ae3693a4d867efd67`, `rrun_235db9b7f713a72c6204c06d6dc3fe94` +1 | `922750ef957682a8` |
| `QE-P28-quantbt-current` | OWNER-S12-P28-NAV-SPLIT | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `0178874c22e125d9` |
| `QE-P28-registry-links` | OWNER-S12-P28-NAV-SPLIT | BROWSER_DOMAIN_REAL | ADMIN, USER | PASS | none | `80286ed57c0a501e` |
| `QE-P28-removed-routes` | OWNER-S12-P28-NAV-SPLIT | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `292291364c95015e` |
| `QE-P28-run-links` | OWNER-S12-P28-NAV-SPLIT | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_f63b4d22233fe35ae3693a4d867efd67` | `df3eb1f13f4a865c` |
| `QE-P28-sidebar-switch` | OWNER-S12-P28-NAV-SPLIT | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `0de0e928c3f0ffc6` |
| `QE-P29-alpha-links` | OWNER-S12-P29-REVERSE-LINKS, BR-09, BR-86 | BROWSER_QUANTBT_REAL | ADMIN | PASS | none | `b89c2a7ea51359e8` |
| `QE-P29-discuss-run` | OWNER-S12-P29-REVERSE-LINKS, BR-09, BR-86 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_500e7db9ee3d0f9819dc5f9d8d27915a` | `ffaf308592e9154c` |
| `QE-P29-hub-return` | OWNER-S12-P29-REVERSE-LINKS, BR-09, BR-86 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_500e7db9ee3d0f9819dc5f9d8d27915a` | `d5e5ea0b2e2252d4` |
| `QE-P29-legacy-tab` | OWNER-S12-P29-REVERSE-LINKS, BR-09, BR-86 | BROWSER_QUANTBT_REAL | ADMIN | BLOCKED | none | `177218b7c52e0fe6` |
| `QE-P29C-modelled-absent` | QF-05-12 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_09927cc04f2f9b6aa2d9248eba231cda`, `rrun_1d748244c8b5e461a9d64dcc870ac1f1` | `aa6919b3e33a0b8a` |
| `QE-P29C-modelled-retained` | QF-05-12 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_cfb02edef01545b933e0c4d03b702f51` | `fb966784642605b7` |
| `QE-P29C-nav-rows` | QF-01-14, QF-05-21, QF-05-22 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_235db9b7f713a72c6204c06d6dc3fe94` | `b39f93a75b1e14ff` |
| `QE-P29g-lexical-part` | F31 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_cfae9342a23d7636c78093379aa7ba58` | `8ef094098bf06971` |
| `QE-P29g-revoked-probe` | QF-04-12 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `e6bb0ba83ecb1ce0` |
| `QE-P29g-send-after-receipt` | F26 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `425fac4cb72b7f57` |
| `BR-110-drill` (scripted, `receipts/br110-f4f7414c81c1/summary.txt`, step 4.4 read check) | QE-J12, BR-110 | OPS_DRILL | operator | PASS | none | `eeca36c8dcd46b50` |

All receipts were written on the images above, built from the committed head `f4f7414c` by `cell.sh export` on fresh cell volumes (teardown, same env, data snapshot and flags; the fresh start of DX-374). 148 of the 150 spec runs passed on their first run, `qe-j06` and `qe-p20b-kit-map` failed on spec assumptions and passed after spec fixes on the same images, and `qe-p29c-modelled` reran after `37341e72`; `qe-p13-provider-off`, the 149th spec file, ran in the fault pass and passed first time. 8 receipts name a failed attempt, by family prefix. `QE-P29-legacy-tab` is BLOCKED on cell data. `S12_P29.md` §3 names each. Receipts that still carry a limitation sentence written before a rebuild ("fails on the 45b95065 images", QE-P12-pacing-reason's "on the d1113d4a images the 04 checks fail") PASS on `f73fdb09`; those sentences no longer apply.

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

**S12-P29 · links from Research into AI Native, Send after a receipt, the last wording (DX-419…426).** 10 new receipts on `f4f7414c`, fresh cell volumes; the other 229 rewritten; 13 rows graded by a reviewer who did not see the authors' verdict.
- QE-P29-discuss-run, QE-P29-hub-return, QE-P29-alpha-links: from the Hub, Lineage, Alpha Import and Compare into 01, 06 and 05 with real clicks, the run or alpha carried, Back and the return link holding, nothing written before the first Send.
- QE-P29-legacy-tab is BLOCKED: no `LEGACY_1_0_8_METADATA` row on the cell, so the legacy tab proves nothing.
- QE-P29C-modelled-retained, QE-P29C-modelled-absent, QE-P29C-nav-rows: 05 reads modelled events from the retained ledger or as typed absence, and the snapshot publishes no navigation row for the dock tools.
- QE-P29g-send-after-receipt, QE-P29g-revoked-probe, QE-P29g-lexical-part: Send follows the server after a receipt, a revoked probe reads as revoked, and "rsi" finds `delta-rsi-polynomial-alpha` through its `-` part, read from the stored tool call.
- Links back into the session that made a run are not in these receipts: the Run Library has no control yet (B1).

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
- QE-P15-load: inside the envelope of DX-378, every SLO met: 30 turns p95 1 572 ms, 6 analyses through the governor with one cancel, 2 Delta runs at once, worker 19 / 1024 MiB, 0 5xx, nothing left behind (QE-T083, the aggregate half of QE-T082). The DB lane, run for the first time, found the race F28 (DX-376); 8 of 8 after the fix.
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
| F26 | Right after a reply row draws, Send can be enabled while the server still holds the task; a send then is a typed 409 `AI_NATIVE_TASK_BUSY` (retryable, shown) | AI Native FE observation | fixed, DX-421: `QE-P29g-send-after-receipt`, independent grade PASS; the spec failed on code without F60's fix |
| F27 | The evidence reader validates the hub with Research's strict schema: one additive field or a new state value and the whole hub reads READ_UNAVAILABLE | Research contract (fail closed, nothing misread) | recorded (DX-375); optional request C4 (codex) |
| F28 | Two approvals of one actor on two experiments at once both dispatched: the approve unit held only the experiment lock, and the two re-check reads were separate READ COMMITTED snapshots (INV-06, found by the first run of the DB load lane) | AI Native BE defect (race, PostgreSQL only) | fixed (DX-376): actor pacing lock, leased READY read first; 15 of 15 pairs dispatched twice before, 80 of 80 once after; `ai-native-batch.db.spec.ts` |
| F29 | The causal rule never bound in a real task: the planner passed no cutoff, so a causal task's brief and core texts were admitted as NO_CUTOFF, and `profiles.read` and `preview.request` took no cutoff at all (found building the QE-T067 spec) | AI Native BE defect | fixed (DX-382); limits named in DX-383 |
| F30 | A failed module leaves a blank page with nothing said: no `ErrorBoundary` or route `errorElement` exists in the frontend. Seen on the cell as `net::ERR_NETWORK_CHANGED` on `/start` assets (QE-J12, QE-P19A) and on the lazy `ExecuteRoute` chunk after Replay (QE-P19D-read-nav). A person on a brief network change loses the page | Portal shell (`app/PortalRoutes.tsx`, entry script) and Research (`src/research`), outside AI Native scope | open: request C5 for the shell owner; a boundary inside `features/ai-native` would catch neither case |
| F31 | `research.search_lexical` matches token prefixes and `-` does not split a token, so "rsi" finds nothing in `delta-rsi-polynomial-alpha` while "delta" does | AI Native BE (contract as pinned by `ai-native-readers-2.spec.ts`) | fixed, DX-423: `QE-P29g-lexical-part`, independent grade PASS |
| F32 | A template picked on 01 is not carried to 02: all five entries land on the same 02 and the title says so (QF-01-07) | AI Native FE gap | fixed, DX-396 (`QE-P22A-start-cold`, `-bound`) |
| F33 | Send to full verification carries no binding from 05 to New Run: the person starts the form again (QF-05-16) | Research New Run takes no prefill (C3) | wrong: New Run takes `?alpha=&av=`, 05 sent no binding; fixed, DX-397 (`QE-P22A-read-verify`) |
| F34 | An approval that never existed reads `APPROVAL_EXPIRED` | AI Native BE (wording) | fixed, DX-424: `QE-P19D-read-batch` and `QE-P29g-revoked-probe`, independent grade PASS, batch lane only |
| F35 | Back from the Hub keeps its hash; 06 says "Check candidate · not offered at this step"; an empty result chart reads as a gap until the row loads | Research (`src/research`, protected) and AI Native wording | partial, DX-422: the 06 PASS wording is real (`QE-P19C-branch-check`); Back from the Hub keeps its hash (D5, protected `evidenceCursor.ts`, no fix); the loading half is unit only |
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
| F47 | The Library dialog reads the first page of registered versions and has no next page; it says so | AI Native FE | fixed in code, DX-422, unit only: the cell has 51 versions and a page holds 200, so no real page |
| F48 | 05 opens the cited run's Hub at its head: `evidence_ref` names revision, lane and metric, and the Hub route takes a run only, so the metric is lost on the click (QF-05-13, R1 of the wave) | Research route (`src/research`, protected) | request: a Hub route query taking the evidence ref |
| F49 | A failure the provider marked not retryable read "the session has not offered a retry for this turn yet" on the provider card, and 01's next line read "retry the turn" (found on the first real run of `QE-P23-one-orchestrator`) | AI Native FE | fixed, DX-406 |
| F50 | `QE-P19C-align-digest` raced the page: the session's own read reaches a moved head in about 95 ms and closes the review, which is the design (the card bound the old digest), so a click after an actionability wait can land on no button | spec | fixed, DX-408: the spec scrolls first and clicks with no actionability wait |
| F51 | `QE-P20B-kit-map`'s `fully driven` count could not fail, kit checks the store can answer had no expect, and S13 named a receipt retired in P22 (found by the grade of QF-GW-38) | spec | fixed, DX-418: QF-GW-38 PASS, 18 of 18, with the limits written there |
| F52 | A second pick right after an accepted write went out on the old revision, came back 409 and read "changed in another view", though the person's own write had moved it (`QE-P19A-unpin`, closing run on `10e1aeec`) | AI Native FE | fixed, DX-411 |
| F53 | `qe-p12-concurrent-manual` left its wait in the window where the fourth node had left `not_started_nodes` with no run linked yet, then listed a run its read did not hold | spec | fixed, DX-413: the wait also reads `unresolved_nodes` |
| F54 | The Library dialog's run row test read the row by exact text after the row gained its `open ›` link | spec | fixed, DX-418 |
| F55 | `qe-p28-nav-split` took the newest imported run, whose lineage has no RUN node, matched both Copy buttons of a feature brief, and looked for a Conversation card on the Context tab | spec | fixed, DX-418 |
| F56 | Registry revision 8 fails pins it may not edit: `execution.test.tsx`, backend tests, `execution-n29-product-acceptance.py`, visual baselines | scope | open, DX-417; backend and Execution owners |
| F57 | With `FEATURE_AI_NATIVE` off the sidebar still shows AI Native Loop and the refusal misstates the cause | contract | partial, DX-422: the refusal states the cause (`QE-J01-manual-delta-ai-native-OFF`); the sidebar half stays open, B4 |
| F58 | No link leads from QuantBT back to AI Native on a run or alpha | contract | fixed for a run and an alpha, DX-419; Run Library stays open (B1), the journey cards R6, B2, and the legacy tab is BLOCKED on cell data |
| F59 | A view with no session asked `GET sessions/null/snapshot` (400): `refetch` ignores `enabled`. Found by the independent grade in the receipts of `14029521` | AI Native FE | fixed `5888149e`, DX-421 |
| F60 | Send was freed before any read after the receipt had answered when that read was replaced twice in a row: a replaced query read follows the next read only. Caught by `QE-P29g-send-after-receipt` on a rerun of `743e5b50` | AI Native FE | fixed `49ca7309`, DX-421 |
| F61 | `qe-p29-reverse-links` assumed the registered row on Alpha Import's first step, a run list that stands still under the durable batch, and a first Run Library page that holds a `qe-j0*` run | spec | fixed `743e5b50`, DX-426 |
| F62 | Four spec assumptions on the last closing runs: `qe-p29g` waited on `turn.completed`, which closes each step; `qe-j06` read a reason line that is rightly gone when Approve batch is enabled; `qe-p20b-kit-map` polled before the attempt row exists; the `qe-p29c-modelled` census read one page | spec | fixed `f4f7414c`, `d1feea42`, `37341e72`, DX-426 |
| F63 | The hi-fi spec and the matrix locators of QF-01-14 and QF-05-21 draw the dock tools disabled with a reason; the product routes them enabled (DX-P4A-11, DX-P4A-22), and 01 reads "no draft · nothing to check" beside an enabled Check | hi-fi discrepancy | open for the owner |
| F64 | What a receipt count overstates (independent grade): `QE-J08`, `QE-P19B`, `QE-P20A-read-dock` are PASS with `blocked_by` set; receipts bind the head, not the bytes of a spec corrected after it; `QE-J01-…-OFF` maps F57 whole and carries no limitation; `QE-P29-hub-return` names a picked fold no step picks and reads `#stage=` only; two assertion lines have no `expect` behind them (`QE-P29C-nav-rows` on `drafts.create`, the head-match words of `QE-P29g-lexical-part`); the Run Library "no control" check is a name regex; `QE-P20B-nav-lane` mapped to QE-T044 reads wider than it proves | evidence | recorded, DX-426 |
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
| Backup / restore | BR-110 on `f4f7414c`: content diff 0 and the control-api repository reads the restored copy, staged artifact bytes = manifest | REAL PASS |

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

S12-P11 recheck (`QE-W5-walkthrough-recheck`, rerun on `f4f7414c`): #8 and #13 still reproduce (recorded design items), #25 is fixed, #26 reproduces at 390 px only. Each item of the A2 §11.4 checklist is mapped to its evidence in `phase-reports/S12_P11.md` §4; S12-P12 adds the two items it left open, both on `5efe9df5` (`phase-reports/S12_P12.md` §3): **long source** (QE-P12-long-source): 203 406 bytes pasted with Control+V plus a typed line, the editor scrolls inside the dock at 1440 × 900 with Save and Check in view, Save stores exactly those bytes, Check passes 7 / 7 gates on them, 262 144 bytes save and check, 262 145 bytes and a multibyte source over the byte limit are refused 413 with "nothing was saved"; **two jobs in parallel** (QE-P12-pacing-reason, QE-P12-concurrent-manual-job): a second probe waits on pacing and 04 says so; a manual run next to a batch is kept apart.

S12-P13 (walk-through style, from the agents' reports on `5efe9df5` / `a4d0f0fc`): the 02 dock at 1280 × 800 and the stale Save reason are fixed (F16); still recorded, unclear or silent: 03 expired gate line "7 PASS · all_pass true · expired …Z" next to its note; `alpha.register_draft` disabled with VALIDATION_REQUIRED, not EXPIRED; 04 shows the source version id only and the comparability verdict only on 05; reading two runs' evidence means pin, read, pin, read ("Tool results: DENIED TOOL_REF_NOT_PINNED", then INSUFFICIENT_BINDING "missing · fact.lane, candidate.evidence, baseline.evidence" with no hint); the contract read lists the FIXED `notional` in `required_pins`; Research Split "span [2026-04-27, 2026-08-14)" does not say warmup; the agent's evidence etag differs from the Evidence Hub's at the same revision; "0 series as facts only" counts series kinds asked; `read_search` on a fixed-profile run says "unavailable right now"; "Tool results: FAILED AI_NATIVE_NOT_READABLE." gives no reason; 03 `authoring.validate` reason has no `data-reason-kind` and the 03 dock Check gives its reason in the title only.

What worked, per the walk-through: the sign-in page with no session; opening a page creates nothing (01 creates the session on the first Send); disabled actions carry reasons; 03 gate results name the exact revision; probe cost and allowance before approval; a refused formula queues nothing and says so.

## Not yet covered by this register

The AI lanes (native provider, QE-P); the CANDLE analysis half of J02 and the chart pan / zoom / timeframe on bars (no readable bars on the cell, R5); Research-side entry hooks (BR-09 / BR-86); modes 4 / 5 (consumer gap, DX-339); the Access layer (the cell runs `AUTH_MODE=dev`, so Cloudflare Access is not exercised); Firefox / WebKit. Hand-off status: `IN_SCOPE_WORK_REMAINS` (A2 §16.4).
