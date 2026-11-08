# AI Native · real browser E2E report (A2 §11, §16.2)

```text
status:   closing register · last update 2026-11-07 (S12-A4 closing 6 on ba2ec362, DX-485; the six reruns of 2026-11-07 with first attempts kept; closing 5 on 383d1e22 DX-484; A3: closing 4 on 74e99572 DX-479, closing 3 DX-477 / DX-478) · earlier: S12 P7…P31
cell:     ai-native-cell on primus-research (DX-319, DX-328), tested commit ca431a50b34bc8e6b0b10468b97059bc8e0c26ed, last migration 1723680000205
provider: TEST_ADAPTER (server-side scripted adapter, DX-325); no native provider; no AI lane PASS is claimed (DX-322)
receipts: owner-only files in the cell home (~/.config/ai-native-cell/receipts/ca431a50b34b/<test_id>.json, mode 600), never in Git; this table carries their sha256-16
```

300 rows below ran in a real browser (Playwright, headless Chromium) against the cell's real BFF, Control API, portal-api, QuantBT worker, the separate analysis worker (`cell.sh worker separate`, DX-357) and PostgreSQL; the two QE-T004 rows, QE-P13-ops-metrics, the QE-P15 field-manifest, additive, load, quality-cost and dataset-metadata rows QE-P18-backend-reads and QE-P20A-capsule-read are API checks sent from the browser context (lane DOMAIN_API_REAL; their network log is empty or holds only what a page read) and BR-110 is a scripted drill. No `route.fulfill`, no HAR, no stub. Fault rows (J05, J10, J12, QE-P12-runner-restart, QE-P13-worker-restart, QE-P13-provider-off, QE-P14-worker-result, QE-P14-finalize-crash, QE-P15-dispatch-timeout) inject labelled dev-cell faults only: browser offline, `cell.sh compose restart control-api`, `cell.sh compose pause|unpause|kill|start control-api`, a cell psql session holding the manifest table or `research.runs`, `cell.sh compose stop|kill|start ai-native-worker`, the runtime off switch (`cell.sh ai-native off|on`), the provider slot off (`cell.sh adapter off`, then back to `test`); the expiry row runs on a 90 s question card TTL (`cell.sh ttl`, set back to 24 h after it). QF-04-15 runs with `FEATURE_AI_NATIVE_RUN_CANCEL` on in the cell only (`cell.sh flag`, DX-339). Specs: `apps/portal/frontend/e2e/ai-native/real/*.real-spec.ts`, config `playwright.real.config.ts`.

## Images of the tested commit

| Service | Image id |
|---|---|
| control-api | `sha256:c202a5554309cd00810f90a24eb3eed9e8495ea6559036acefb8305c2accd7ce` |
| portal-api | `sha256:b428a83067bdac156a50d4d7b7ca4b1c2893a3356a64aee7dad071577c1e7443` |
| quant-worker-py | `sha256:b428a83067bdac156a50d4d7b7ca4b1c2893a3356a64aee7dad071577c1e7443` |
| portal-web | `sha256:b174c4636b496c10c4316a93c824f6eaf2763ef794e4e96a486c3114379f36d5` |
| roadmap-task-board-api | `sha256:298807d1d89e7fc8cf48946e80dbbaf6ead929d1666460e31aa20ca842ac2e7d` |
| portal-postgres | `sha256:cf78e76683b9ca8c5733cbbdce6c9262b45b6767934dd0a95e671f9a0fc20685` |
| portal-nats | `sha256:b83efabe3e7def1e0a4a31ec6e078999bb17c80363f881df35edc70fcb6bb927` |

## Receipts

| Receipt (`test_id`) | Requirement | Lane | Actor | Receipt status | Canonical run | sha256-16 |
|---|---|---|---|---|---|---|
| `A3F-full-verification-return` | DX-339, A3-7.1, A3-7.2, A3-7.6, QE-T012 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_c381a8cd94a2f1fdc4576d335d28122c`, `rrun_1c3616a7c5e5dbdddaeead9aefb221c4` | `774e7500cbb7c307` |
| `A3F-new-run-registry-pages` | C3, DX-374, FC-04a, A3-7.5 | BROWSER_QUANTBT_REAL | ADMIN + RESEARCHER | PASS | none | `e56b6db4856ea8fa` |
| `A3W2D-experiment-full-verification` | DX-339, A3-7.1, A3-7.6 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_081e5d57b5c3427af10bdbd9b1db7b8e`, `rrun_856acf420c3704ab6baea7cb57a9b52d` | `2fc646b9a2c68389` |
| `A4D-imported-search-admitted` | QA-07, QE-J07, A3-7.1, A3-7.6 | BROWSER_QUANTBT_REAL | ADMIN | BLOCKED | `rrun_081e5d57b5c3427af10bdbd9b1db7b8e` | `e7a77ea3ba065b53` |
| `A4D-mode4-mode5-admitted` | QA-07, QE-J07, A3-7.2, A3-7.6 | BROWSER_QUANTBT_REAL | ADMIN | BLOCKED | `rrun_c381a8cd94a2f1fdc4576d335d28122c` | `c1c8e839f94e8b6f` |
| `QE-A3-walk-provider-off` | A3-13, QE-T076 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `aa96ef2c5b0de3a1` |
| `QE-A3-walk-viewports` | A3-13, A3-18.4, QE-T003, QF-00-01, QF-SH-01 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `69b89b5e9f3ec0d3` |
| `QE-A3A-bars-analysis` | QE-T005, QE-J02 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `cd7e079026b4bc99` |
| `QE-A3A-chart-pan` | QE-T045, QF-02-11, QF-SH-27 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `73f2cc3213e4e1ca` |
| `QE-A3A-cutoff-values` | QE-T067, QE-J09 | DOMAIN_API_REAL | ADMIN | PASS | none | `fa1ccd517c5c80cf` |
| `QE-A3A-region-counterexamples` | QF-02-16 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `f81393367b153dfc` |
| `QE-A3B-helper-preview` | BR-51, F7-02, QF-02-25 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `80b4144081d1e616` |
| `QE-A3B-read-stored` | QE-T090 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_410dbb0e743b6fa6aee26154cc5fb335` | `92c9ae70fcec154e` |
| `QE-A3B-registered-source` | BR-11 | BROWSER_DOMAIN_REAL | ADMIN + USER | PASS | none | `bfa83cabaffaf133` |
| `QE-A3D-preflight-refusal` | F41, QF-04-20 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_5a932e8c5034f54d01dcc669387f9fa6` | `e4b71931f071b100` |
| `QE-A3D-unknown-past-ttl` | BR-14, BR-63, F36, DX-393 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_b900a5727cab9e89d389284e374452b1` | `f1c8e9b2170653be` |
| `QE-A3E-session-logout` | A3 §10.2, DX-431, DX-436 (1), DX-S12-P2A-1 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `f81553b10f13a0a8` |
| `QE-A3G-availability` | A3-12-B1, A3-12-B2, A3-12-B4, A3-12-U-R7, F20, F35, BR-09 | BROWSER_QUANTBT_REAL | ADMIN | PASS | none | `194e03a3a67a53ac` |
| `QE-A3G-hub-back` | A3-12-B1, A3-12-B2, A3-12-B4, A3-12-U-R7, F20, F35, BR-09 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_b900a5727cab9e89d389284e374452b1` | `223558b279fffa9f` |
| `QE-A3G-journey` | A3-12-B1, A3-12-B2, A3-12-B4, A3-12-U-R7, F20, F35, BR-09 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_b900a5727cab9e89d389284e374452b1` | `ead4bd4d35a532c2` |
| `QE-A3G-library-origin` | A3-12-B1, A3-12-B2, A3-12-B4, A3-12-U-R7, F20, F35, BR-09 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_b900a5727cab9e89d389284e374452b1`, `rrun_410dbb0e743b6fa6aee26154cc5fb335` | `3161f5e41e586ddd` |
| `QE-A3I-matched-plan` | QF-03-16 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_5a932e8c5034f54d01dcc669387f9fa6` | `2ba258d79de34b91` |
| `QE-A3I-pin-dataset` | QF-01-05 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `bc354a2c7ad7c0d1` |
| `QE-A3I-pins-chips` | QF-01-05, QF-SH-16 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `702416935dd37f74` |
| `QE-A3I-stage-register` | QF-04-06 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `151f759aaa1c1625` |
| `QE-A3I-working-draft` | A3I-2a, A3I-2c, QF-01-07, QF-02-33 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `91909d5236d227ec` |
| `QE-A3W2B-F10b-refused-orders` | F10b, QF-05 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_a1a690bc863dd6bf57c57555bb7873a3`, `rrun_081e5d57b5c3427af10bdbd9b1db7b8e` | `dc5b6f670d656078` |
| `QE-A3W2B-F12-restart-run` | F12, QE-J10, QE-J12 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_d40ce9ff58344a7408f41e5dc74569b0`, `rrun_1bb7baf43d790849b68ef226196fe6d7` | `a1e9150ce4fe6030` |
| `QE-A4A-library-ready` | QF-00-08, QE-T082, F78 | BROWSER_QUANTBT_REAL | ADMIN + USER + outsider | PASS | `rrun_eba245ce0e1e544dea69eb51abff1a0e` | `4758fafd53f7c29a` |
| `QE-A4B-a11y-headings` | A4-QA-03, F77, DX-477, QE-T047, UXB-T015, F86, F90 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `2a0279ed623489af` |
| `QE-A4B-dock-01-05` | QF-01-14, QF-05-21, A4-QA-04, F63 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_eba245ce0e1e544dea69eb51abff1a0e` | `d67aa14275b5957d` |
| `QE-A4B-dock-05-pending` | A4-QA-04, F63, QF-05-21, DX-485 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_b419cf8c9b234ac5664dea8a387b4fad` | `13c78bd31c7a1a75` |
| `QE-A4C-sizing-consistency` | QF-03-16 | BROWSER_QUANTBT_REAL | ADMIN | BLOCKED | `rrun_24be4fc7c0a707c73d2ff423042633da` | `99a22d8de2511942` |
| `QE-A4D-two-worker-fence` | QE-J10, QA-07 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `872e2872b4a472e6` |
| `QE-J01-manual-delta-ai-native-OFF` | QE-J01, QE-T001, QE-T002, F57 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_9058f569de1a40fd8d626065f51b052b` | `4a1dd4526528dc63` |
| `QE-J01-manual-delta-ai-native-ON` | QE-J01, QE-T001, QE-T002 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_63cb13ba4da8070b1869db8bc97279c7` | `c2b53f5c91e1c6cb` |
| `QE-J02-cold-analysis` | QE-J02 | BROWSER_DOMAIN_REAL | USER | PASS | none | `29cc0eb67869107c` |
| `QE-J03-imported-draft` | QE-J03 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `7ebdf79c30fa86ed` |
| `QE-J04-fixed-probe` | QE-J04 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_246841a9f2d99d5ddd39d0188ca122f3` | `10dc2502451be2b9` |
| `QE-J05-agent-actions` | QE-J05, QE-J11, QE-T088, QF-05-24 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_ca8235036db74e4faec71d717b3173ea` | `37b6d2502ff7a2d0` |
| `QE-J06-matched-batch` | QE-J06 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_67222705ff5fd44d8b60972117d5d5e4`, `rrun_315c311ae6c7c3d436bab06f6f645994`, `rrun_7341b7db385c165c3557440fb3a05660` | `e78ba51413a8647b` |
| `QE-J07-protocol-readout` | QE-J07 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_7341b7db385c165c3557440fb3a05660`, `rrun_315c311ae6c7c3d436bab06f6f645994` | `3e4d6b323eb9e564` |
| `QE-J08-evidence-next-version` | QE-J08 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_ca8235036db74e4faec71d717b3173ea` | `9ce64febb3abafec` |
| `QE-J09-permissions-multi-user` | QE-J09 | BROWSER_DOMAIN_REAL | ADMIN + USER + NONE | PASS | none | `c57d54fb298180f9` |
| `QE-J10-crash-reconnect` | QE-J10 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_d38558862385640d426f73661261dd72` | `18f6b0680e26d75b` |
| `QE-J11-long-context` | QE-J11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_7341b7db385c165c3557440fb3a05660`, `rrun_315c311ae6c7c3d436bab06f6f645994` | `f35a72f1cadeb2b6` |
| `QE-J12-flag-off-restore` | QE-J12, QE-T091 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_7cab4bdc5d665c4c00974de4112cd1dd` | `593ce5ac50820cfa` |
| `QE-P12-concurrent-manual-job` | QE-J06 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_2661559839628e6b0a0435c5b95b6aa4`, `rrun_957061a251be296603c8ad9aa9e3b529`, `rrun_e9311aa245b3379cd56b1ae515955c61` (+2) | `9dbcd2a04c2bf3d9` |
| `QE-P12-interaction-expiry` | QE-T054 | BROWSER_DOMAIN_REAL | USER | PASS | none | `8bd5ad702c7a1e95` |
| `QE-P12-long-source` | A2-11.4-long-source | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `f06b98976c7b49b5` |
| `QE-P12-pacing-reason` | A2-11.4-two-jobs-parallel | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_9c7c46e28e6816b6cc708f68c9fb0641`, `rrun_caf61536e83d0b380cea9bba3d1cee97` | `3a5098d4033894a9` |
| `QE-P12-retrieval-prior-evidence` | QE-T063 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_22d54e9cbc5775b468a7714d5bfc1623` | `302d984cd0fe0d40` |
| `QE-P12-runner-restart` | QE-T036 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_9fdb44dbb7aa40da145cb9fe94b8659b`, `rrun_dccd9945a29601d7a2466f09b83b1999` | `d4f61d764ccb6f17` |
| `QE-P12-worker-limits` | QE-T078 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `94e12e14cd18edbe` |
| `QE-P13-analysis-cancel` | QE-T081, QF-02-14 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `11e0d84e83d1bd67` |
| `QE-P13-dock-1280` | QE-T046 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `8a0861ff6fdc6383` |
| `QE-P13-effective-flags` | QE-T003 | BROWSER_DOMAIN_REAL | ADMIN + USER + USER | PASS | none | `adc10cdbf35d49e9` |
| `QE-P13-ops-metrics` | QE-T103, QF-BE-01 | DOMAIN_API_REAL | ADMIN + USER + USER | PASS | none | `a7004f11063cbe50` |
| `QE-P13-worker-restart` | QE-T087 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `8587c63121546424` |
| `QE-P13a-T057-gateway-refusals` | QE-T057 | BROWSER_DOMAIN_REAL | USER | PASS | none | `68aa8175b4eda25c` |
| `QE-P13a-T065-T066-packs` | QE-T065, QE-T066 | BROWSER_DOMAIN_REAL | USER | PASS | none | `ba91a621c8f1a0c4` |
| `QE-P13a-T069-T071-checkpoints` | QE-T069, QE-T071 | BROWSER_DOMAIN_REAL | USER | PASS | none | `60f214d81477dc06` |
| `QE-P13a-T070-cross-user` | QE-T070 | BROWSER_DOMAIN_REAL | USER + USER (non-member) | PASS | none | `3f0d071dcfd81764` |
| `QE-P13a-T076-provider-policy` | QE-T076 | BROWSER_DOMAIN_REAL | USER | PASS | none | `ea4c7667685e6e6f` |
| `QE-P13b-03-expired-ttl` | QE-T022, QE-T023, QF-03-02 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `164b6e202fce8664` |
| `QE-P13b-04-binding-runtime` | QE-T011, QE-T006, QE-T010, QE-T019 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_a40ddf4a99fc4e85d5f8cfd3a25737b7` | `81570bb46bb56d83` |
| `QE-P13b-04-same-key-conflict` | QE-T030 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_0033ac60c4dc469f0b71db87b31a62e8` | `d2cf65d6cca6165b` |
| `QE-P13b-05-baseline-confounded` | QE-T064, QF-05-11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_a40ddf4a99fc4e85d5f8cfd3a25737b7` | `079f94a5cf60dc78` |
| `QE-P13b-05-baseline-intended` | QE-T064, QF-05-11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_0033ac60c4dc469f0b71db87b31a62e8`, `rrun_a40ddf4a99fc4e85d5f8cfd3a25737b7` | `2d60be4a25b6cca5` |
| `QE-P13b-research-split-search-freeze` | QE-T012 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_a40ddf4a99fc4e85d5f8cfd3a25737b7` | `ce329e8c8f2250db` |
| `QE-P13c-T052-diagnose` | QE-T052 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_6ce938f20d47995a95404402973cc0e7` | `1cbec009d0ed6fbc` |
| `QE-P13c-T062-T070-run-reads` | QE-T062, QE-T070 | BROWSER_QUANTBT_REAL | ADMIN + USER (member) + USER (non-member) | PASS | `rrun_2661559839628e6b0a0435c5b95b6aa4` | `30c56bcb6e139373` |
| `QE-P13c-T066-run-packs` | QE-T066 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_6ce938f20d47995a95404402973cc0e7`, `rrun_2661559839628e6b0a0435c5b95b6aa4` | `078a815dbb53a894` |
| `QE-P14-checkpoint-records` | QE-T069 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_ca8235036db74e4faec71d717b3173ea` | `bfd51014cc8c4be9` |
| `QE-P14-finalize-crash` | QE-T080 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `077955e5474f5f1c` |
| `QE-P14-history-paging` | QE-T062 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_2661559839628e6b0a0435c5b95b6aa4` | `88522ced9b25f7ca` |
| `QE-P14-research-smoke-OFF` | QE-T094 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_63cb13ba4da8070b1869db8bc97279c7` | `ee363e551a7a50e6` |
| `QE-P14-research-smoke-ON` | QE-T094 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_63cb13ba4da8070b1869db8bc97279c7` | `4454f05a5e118c9b` |
| `QE-P14-worker-result` | QE-T079 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `78b570eb8972da8d` |
| `QE-P15-additive` | QE-T093 | DOMAIN_API_REAL | ADMIN | PASS | `rrun_b0ea6b2464c0a1da09b4f775f45cf841` | `d36827fc386ef562` |
| `QE-P15-dataset-metadata` | QE-T005 | DOMAIN_API_REAL | ADMIN | PASS | none | `663da2c158db3231` |
| `QE-P15-dispatch-timeout` | QE-T032 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_49f2de42a743b389225de7d90cda12ef` | `cffd7c2e1d57f450` |
| `QE-P15-field-manifest` | QE-T061 | DOMAIN_API_REAL | ADMIN | PASS | `rrun_b0ea6b2464c0a1da09b4f775f45cf841`, `rrun_b95222e84b50c86a31606535af9be583`, `rrun_723dde039dc746255f5cf00b9f005664` | `d45fbedc5eb5c769` |
| `QE-P15-gateway-lanes` | QE-T051, QE-T089, QF-GW-09 | BROWSER_QUANTBT_REAL | ADMIN + USER + USER (non-member) | PASS | `rrun_46d41c052cf162d1b3a9bdea00c924aa` | `5abfdfd7c0fdcb31` |
| `QE-P15-load` | QE-T083, QE-T082 | DOMAIN_API_REAL | ADMIN + USER + USER (non-member) | PASS | `rrun_c9e8105b89e1a40c7abbb54a7f5f5719`, `rrun_334f1044d907a41e9f8ac5a5940aab1a` | `93c628850a70a38d` |
| `QE-P15-quality-cost` | QE-T072 | DOMAIN_API_REAL | ADMIN | PASS | `rrun_723dde039dc746255f5cf00b9f005664` | `20bd233ccc8cfb0a` |
| `QE-P15-report-readonly` | QE-T090 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_b0ea6b2464c0a1da09b4f775f45cf841` | `34f9e1466e6054a3` |
| `QE-P16-causal-cutoff` | QE-T067, QE-J09 | BROWSER_DOMAIN_REAL | ADMIN | PASS | `rrun_1307a0ca4b6ab22be8c2d50920bd30a9` | `143541207b62db3c` |
| `QE-P17-gateway-batch` | QF-GW-29, QF-GW-30, QF-GW-31 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `ca03aa3e9afb2073` |
| `QE-P17-gateway-reads` | QF-GW-03, QF-GW-04, QF-GW-06, QF-GW-08, QF-GW-11, QF-GW-13, QF-GW-17, QF-GW-18, QF-GW-20, QF-GW-27, QF-GW-36 | BROWSER_QUANTBT_REAL | ADMIN + outsider | PASS | `rrun_20ceb2647d05deecab4e09cc7630c33e` | `34207ea758e19dc7` |
| `QE-P17-stop-after-receipt` | QF-GW-24, QF-GW-40 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `bfc7c20ee0931e4d` |
| `QE-P18-backend-reads` | QF-BE-05, QF-BE-06, QF-BE-07, QF-BE-08 | DOMAIN_API_REAL | ADMIN + outsider | PASS | none | `5cad39d6e3e16041` |
| `QE-P18-loop-map` | QF-00-01, QF-00-02, QF-00-03, QF-00-04, QF-00-05, QF-00-06 | BROWSER_DOMAIN_REAL | ADMIN + outsider | PASS | none | `0fc87049394837a4` |
| `QE-P18-resume-facts` | QF-00-05 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `baf03143245c5d90` |
| `QE-P18-task-controls` | QF-SH-06, QF-SH-07, QF-SH-08 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `f12448719c82a4fc` |
| `QE-P19A-assessment` | QF-BE-11 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `1cf4e36de4f60133` |
| `QE-P19A-attachments` | QF-SH-17 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `457afb1904bd79f7` |
| `QE-P19A-chips` | QF-SH-16 | BROWSER_DOMAIN_REAL | USER | PASS | none | `7522c0ae6cb3da78` |
| `QE-P19A-choose-data` | QF-01-01 | BROWSER_DOMAIN_REAL | USER | PASS | none | `570565602aa25862` |
| `QE-P19A-clock-clear` | QF-01-03 | BROWSER_DOMAIN_REAL | USER | PASS | none | `6c429205ee91f26d` |
| `QE-P19A-conflict` | QF-SH-30, QF-SH-04, QF-01-01 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `695f43bb173ad8e9` |
| `QE-P19A-counterexamples` | QF-01-12 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `d92afe84165e76b9` |
| `QE-P19A-evidence-link` | QF-SH-38 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `b661266c8ad27fdd` |
| `QE-P19A-expand` | QF-SH-18 | BROWSER_DOMAIN_REAL | USER | PASS | none | `ee80515a568a1190` |
| `QE-P19A-gap` | QF-SH-29 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `0c3cda1f4146e326` |
| `QE-P19A-identity` | QF-SH-23 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `203dc90de3edf61e` |
| `QE-P19A-import` | QF-01-08 | BROWSER_DOMAIN_REAL | USER | PASS | none | `3c4820978a989689` |
| `QE-P19A-keys` | QF-SH-03 | BROWSER_DOMAIN_REAL | USER | PASS | none | `296cfa65a25875ea` |
| `QE-P19A-mode` | QF-SH-04 | BROWSER_DOMAIN_REAL | USER | PASS | none | `df3e5e2fe7bb011a` |
| `QE-P19A-pin-run` | QF-01-04 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `8e8ef156990f0f99` |
| `QE-P19A-provider` | QF-SH-32, QF-SH-33 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `3fb8dd0430faa52b` |
| `QE-P19A-quick-probe` | QF-01-10 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `fdfd31df8d4a0561` |
| `QE-P19A-reconnect` | QF-SH-29 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `fe5a091aa188b053` |
| `QE-P19A-reply` | QF-SH-11 | BROWSER_DOMAIN_REAL | USER | PASS | none | `3db2b802c8eac18d` |
| `QE-P19A-send-actions` | QF-SH-02 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `3346147aaf0b3bab` |
| `QE-P19A-skip` | QF-SH-12 | BROWSER_DOMAIN_REAL | USER | PASS | none | `977c478b43386374` |
| `QE-P19A-steps` | QF-SH-20 | BROWSER_DOMAIN_REAL | USER | PASS | none | `f83f638e2c19b463` |
| `QE-P19A-tabs` | QF-SH-21 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `1c88067e3323ebcf` |
| `QE-P19A-test-claim` | QF-01-11 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `5c07c3302a35836c` |
| `QE-P19A-unpin` | QF-01-05 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `3c79aea9db6bae46` |
| `QE-P19A-usage` | QF-SH-35 | BROWSER_DOMAIN_REAL | ADMIN + USER | PASS | none | `cdd1a1da5a03f8a7` |
| `QE-P19B-adapter-boundary` | QF-GW-38 | BROWSER_DOMAIN_REAL | USER | PASS | none | `c082d6141cb6d1c1` |
| `QE-P19B-analysis-approval` | QF-02-31 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `a14a57ce3e09d87a` |
| `QE-P19B-analysis-candle-kinds` | QF-02-12 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `5cae53b2ae4ec702` |
| `QE-P19B-analysis-card` | QF-02-12, QF-02-17, QF-02-27, QF-02-28 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `05fdb067c98be460` |
| `QE-P19B-analysis-rows` | QF-02-15 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `f6cb0bfa8a48dd7c` |
| `QE-P19B-apply-review` | QF-02-01, QF-02-03, QF-02-24 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `ca490d52a9297b12` |
| `QE-P19B-branch-to-edit` | QF-02-33 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `189c351de0f1992c` |
| `QE-P19B-cas-conflict` | QF-02-07, QE-T020 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `4449fe057682dc4a` |
| `QE-P19B-cold-create` | QF-02-19 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `9c0e1f36cf85bf37` |
| `QE-P19B-cold-pick` | QF-02-21 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `cf038dfa4eda2afc` |
| `QE-P19B-fe-branch-moves` | QF-02-33 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `a3df88ec5353c723` |
| `QE-P19B-fe-formula-dataset` | QF-02-12 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `947703bfa27f052b` |
| `QE-P19B-fe-preview-words` | QF-02-01 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `cf68d1386d0847d0` |
| `QE-P19B-fe-review-diff-dock` | QF-02-03 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `6d0ba9fbe61c6eb0` |
| `QE-P19B-gateway-errors` | QF-GW-37, QE-T057 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `a669aed5530e44b9` |
| `QE-P19B-gateway-tools` | QF-GW-03, QF-GW-15, QF-GW-16, QF-GW-17, QF-GW-20, QF-GW-21, QF-GW-23 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_25061c30ef04c9ba6e28c55c24cd4872` | `a5e91285ddcc1a00` |
| `QE-P19B-market-context` | QF-02-10 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `aff5ce185c6faa70` |
| `QE-P19B-quick-probe` | QF-02-29 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `657456f4d795efd6` |
| `QE-P19B-stale-regenerate` | QF-02-26 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `30b248bc741f1c24` |
| `QE-P19C-align-digest` | QF-03-16, QF-03-07 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `0fa0fee1f132c942` |
| `QE-P19C-batch-review` | QF-04-03, QF-04-18, QF-04-20, QE-T026 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_cf90f3732b5f1eb1b8167a0b69b2e0e9`, `rrun_1fb5bd14d11a7d836e36dd4ea3ac3fde` | `39eb15b92eebd1ff` |
| `QE-P19C-branch-check` | QF-03-09, QF-03-18, QF-03-21 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `c95705b05c2f1a82` |
| `QE-P19C-dock-run-stop` | QF-04-05, QF-04-25, QF-04-21 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_4ff6b40a5933f04e63f94d9d168b03e8` | `a42aa14e37c2b76d` |
| `QE-P19C-fix-problems` | QF-03-12 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `9125cf5d290aa960` |
| `QE-P19C-gate-chips` | QF-03-03 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `399a9b82190cb1c0` |
| `QE-P19C-open-progress` | QF-04-21 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_4ff6b40a5933f04e63f94d9d168b03e8` | `24059928d2b4da9e` |
| `QE-P19C-plan-head` | QF-04-19, QE-T027 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `0bceae866a0ca7ca` |
| `QE-P19C-plan-superseded` | QF-04-19 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `25b5df7a6a5257b5` |
| `QE-P19C-register-stage` | QF-04-06 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `0df58271f9da870e` |
| `QE-P19C-register-stage-after` | QF-04-06 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `87405e2ba5589850` |
| `QE-P19C-same-bytes` | QF-03-05, QE-T023 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `c0b3be6300215c59` |
| `QE-P19D-branch-scope` | QF-SH-09, QF-06-13, QF-06-17 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_7341b7db385c165c3557440fb3a05660` | `ecbde4232d5f2360` |
| `QE-P19D-capsule-list` | QF-06-11 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `19e58bd97100db25` |
| `QE-P19D-chart-absence` |  | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `89061a87f28a51a9` |
| `QE-P19D-core-records` | QF-05-09, QF-05-10 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_b9b77c9571f0aabf516200c6d1f08c27` | `ad2278cde5838989` |
| `QE-P19D-dataset-chart-state` |  | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `2e8c6d2bf7e0211d` |
| `QE-P19D-lane-conflict` | QF-05-03 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_a66c07dc37ff9df7c54e45fbe121c72b` | `d3c7b82536d57243` |
| `QE-P19D-next-decisions` | QF-06-06, QF-06-07, QF-06-08 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `4dbfa6f7d3a147ae` |
| `QE-P19D-next-source` | QF-06-04, QF-06-05, QF-06-15 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `49c3b62d80f16f03` |
| `QE-P19D-provider-consent` |  | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `3c34579896d1a77b` |
| `QE-P19D-read-batch` | QF-05-18 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_14f94acd6fb4d256f813b3982f6ef28d`, `rrun_649c7ce30af9cf20404ee47382abd5fc` | `fcfd1c8059bba373` |
| `QE-P19D-read-cold` | QF-05-15 | BROWSER_DOMAIN_REAL | ADMIN | PASS | `rrun_1fb5bd14d11a7d836e36dd4ea3ac3fde`, `rrun_cf90f3732b5f1eb1b8167a0b69b2e0e9` | `e848eab56c9e7cb4` |
| `QE-P19D-read-lanes` | QF-05-03 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_46d41c052cf162d1b3a9bdea00c924aa`, `rrun_7341b7db385c165c3557440fb3a05660` | `77978c53b0a6a1d3` |
| `QE-P19D-read-nav` | QF-05-04, QF-05-13, QF-05-14, QF-05-16, QF-05-23 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_ca8235036db74e4faec71d717b3173ea` | `276b5e945ecfee10` |
| `QE-P19D-read-prepare` | QF-05-17 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `7ee27b68cb37963c` |
| `QE-P19D-read-readout` | QF-05-12 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_8c1a6dae0644a26a2140648b9c1e986b` | `0633f5fd701e5f4d` |
| `QE-P19E-bars-tools` | QF-GW-22, QF-GW-26 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `836aee76334031f4` |
| `QE-P20A-ask-follow-up` | QF-04-24 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_1158e529506cd9415a8402d154be3c85` | `278c9892bd147053` |
| `QE-P20A-capsule-read` | QF-BE-03 | DOMAIN_API_REAL | ADMIN + USER | PASS | none | `ed5fff3404fa8788` |
| `QE-P20A-choose-data` | QF-01-02 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `0d866f58bb88580e` |
| `QE-P20A-clear-range` | QF-02-09 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `b552cd2ad905081c` |
| `QE-P20A-continue-analysis` | QF-02-22 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `3850bd191db23efa` |
| `QE-P20A-import-source` |  | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `2d99980dbd607657` |
| `QE-P20A-library` | QF-SH-36 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `fbae866ff81f0857` |
| `QE-P20A-next-actions` | QF-06-16 | BROWSER_QUANTBT_REAL | ADMIN | PASS | none | `886ba80d813996c9` |
| `QE-P20A-next-records` | QF-06-14 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_1158e529506cd9415a8402d154be3c85` | `3878bc63fff81899` |
| `QE-P20A-preferences` | QF-BE-12 | BROWSER_DOMAIN_REAL | USER + ADMIN | PASS | none | `7cd7465704de973b` |
| `QE-P20A-read-again` | QF-00-10 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `eea636d99b999d11` |
| `QE-P20A-read-cancel-home` | QF-05-20 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_37246a6b964227e3927d9efe6e828f79` | `d7946ac7ffd52543` |
| `QE-P20A-read-dock` | QF-05-21 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_1158e529506cd9415a8402d154be3c85` | `ac834bec2c05ace8` |
| `QE-P20A-read-nav` | QF-05-22 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_1158e529506cd9415a8402d154be3c85` | `aebb46b215909d54` |
| `QE-P20A-refine-rows` | QF-03-17, QF-03-19 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `67316bd9c1dd364d` |
| `QE-P20A-route-chip` | QF-SH-22 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `8abe8f270b608209` |
| `QE-P20A-seed` |  | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_4ff0123f91bd9fc12882f91cd9500d31`, `rrun_3bd9ef5928f8f314bc005598b0ecc73b` | `a764b660e1488def` |
| `QE-P20A-start-actions` | QF-01-13 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_1158e529506cd9415a8402d154be3c85` | `5521f6075f96656b` |
| `QE-P20A-start-dock` | QF-01-14 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `4ca897b37951accc` |
| `QE-P20A-verify-actions` | QF-04-22 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_1158e529506cd9415a8402d154be3c85` | `0a50268608355028` |
| `QE-P20A-write-actions` | QF-02-30 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_1158e529506cd9415a8402d154be3c85` | `55fcdcffa9a804d6` |
| `QE-P20A-write-details` | QF-02-32 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `1e1c0e6599c3a4ee` |
| `QE-P20B-attach-acl` | QF-SH-17 | BROWSER_DOMAIN_REAL | USER (non-member) + ADMIN + USER | PASS | none | `7ca0afd3048de74e` |
| `QE-P20B-attach-cutoff` | QF-SH-17, QE-T067 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `ef75f81e3a323ee0` |
| `QE-P20B-digest-fault` | QF-03-07 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `e650594e13c2884f` |
| `QE-P20B-gateway-reads` | QF-GW-03, QF-GW-16 | BROWSER_DOMAIN_REAL | ADMIN + USER (non-member) | PASS | none | `9ebb261094b6ac91` |
| `QE-P20B-kit-map` | QF-GW-38, QE-T049, QE-T050, QE-T060 | BROWSER_DOMAIN_REAL | ADMIN | PASS | `rrun_1158e529506cd9415a8402d154be3c85` | `ba2baf2d4ed9b6c0` |
| `QE-P20B-nav-entries` | QF-05-14, QE-T044 | BROWSER_DOMAIN_REAL | ADMIN | PASS | `rrun_1158e529506cd9415a8402d154be3c85` | `4fe11dd675f95996` |
| `QE-P20B-nav-lane` | QF-05-14, QE-T044 | BROWSER_DOMAIN_REAL | ADMIN | PASS | `rrun_1158e529506cd9415a8402d154be3c85` | `23bea800096b039b` |
| `QE-P20B-pacing-permit` | QF-04-17, QF-04-20 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_d189d33355b0c4b6fbe62026baa3198b`, `rrun_4207321439053fff848c1511ab759fd6` | `cc30410533f4975e` |
| `QE-P20B-pin-next-turn` | QF-01-05 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `58ea6925746ab047` |
| `QE-P20B-quota-retry` | QF-04-17, QF-04-20 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_a730d4fabfdd909ee976b31c9f397b5e` | `6c1e699eb128d4aa` |
| `QE-P20B-regenerate-head` | QF-02-26 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `e8e3942cf7310505` |
| `QE-P20B-unknown-lookup` | QF-04-21 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_aec344182f397341e68e4620dff58dda` | `da29b059b49c3aa9` |
| `QE-P22A-capsule-selection` | QF-06-11 | BROWSER_DOMAIN_REAL | ADMIN | PASS | `rrun_2c5e4403e87b747181149ce2b7b727de` | `8f7dd290ee95f893` |
| `QE-P22A-finding-source` | QF-05-13 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_ca8235036db74e4faec71d717b3173ea` | `0f2ef2baa8567af7` |
| `QE-P22A-read-verify` | QF-05-16 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_3bd9ef5928f8f314bc005598b0ecc73b` | `e0cc16d8f201df20` |
| `QE-P22A-readout` | QF-05-12 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_2c5e4403e87b747181149ce2b7b727de` | `fe472e18b22f940c` |
| `QE-P22A-start-bound` | QF-01-07 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `7407aea7ac308c86` |
| `QE-P22A-start-cold` | QF-01-07, F92 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `2a9813ac545d8994` |
| `QE-P22B-alpha-pin` | QF-01-05 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `e3030015e849ad87` |
| `QE-P22B-preferences-400` | QF-BE-12, F42 | BROWSER_DOMAIN_REAL | USER | PASS | none | `c02bb7fdf0779b3c` |
| `QE-P22B-preferences-422` | QF-BE-12, F42 | BROWSER_DOMAIN_REAL | USER | PASS | none | `1f8181a1e880bb45` |
| `QE-P22B-recheck-clears-refusal` | F43, QF-03-07 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `de6860618163a2ca` |
| `QE-P22B-retry-failed-turn` | F39 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `2c6bcc69a9c62d14` |
| `QE-P22B-tool-flag-off` | QF-GW-37 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `d8d4100768e9d8d5` |
| `QE-P23-kit-auth-revoked` | QF-GW-38 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `4ad12af98490e4aa` |
| `QE-P23-kit-compaction` | QF-GW-38 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `016b1faf39ff7729` |
| `QE-P23-kit-cut` | QF-GW-38 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `836281ed6ae37ffd` |
| `QE-P23-kit-member-revoked` | QF-GW-38 | BROWSER_DOMAIN_REAL | USER + ADMIN | PASS | none | `88e60579f1ecf5a6` |
| `QE-P23-kit-order` | QF-GW-38 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `a86fc963e43109f0` |
| `QE-P23-one-orchestrator` | QF-GW-38 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `ea533ed41771743b` |
| `QE-P23-retry-refused` | F46, QF-SH-10 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `50ec4c802cdbd683` |
| `QE-P23-stopped-retry` | F45, QF-SH-10 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `8ff19b43f4d0f3ab` |
| `QE-P28-direct-routes` | OWNER-S12-P28-NAV-SPLIT | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `d54e4b5a6b720968` |
| `QE-P28-entries-admin` | OWNER-S12-P28-NAV-SPLIT | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `8040c560d56ae580` |
| `QE-P28-entries-user` | OWNER-S12-P28-NAV-SPLIT | BROWSER_DOMAIN_REAL | USER | PASS | none | `c4be380222d770a7` |
| `QE-P28-new-links` | OWNER-S12-P28-NAV-SPLIT | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_ca8235036db74e4faec71d717b3173ea`, `rrun_1158e529506cd9415a8402d154be3c85`, `rrun_37246a6b964227e3927d9efe6e828f79` | `d8e70233cdd5f8b5` |
| `QE-P28-quantbt-current` | OWNER-S12-P28-NAV-SPLIT | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `cc4ae30502bab4dc` |
| `QE-P28-registry-links` | OWNER-S12-P28-NAV-SPLIT | BROWSER_DOMAIN_REAL | ADMIN + USER | PASS | none | `1040271830ab17ba` |
| `QE-P28-removed-routes` | OWNER-S12-P28-NAV-SPLIT | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `05d0d74e813e1b17` |
| `QE-P28-run-links` | OWNER-S12-P28-NAV-SPLIT | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_ca8235036db74e4faec71d717b3173ea` | `7b0dedfcce71066b` |
| `QE-P28-sidebar-switch` | OWNER-S12-P28-NAV-SPLIT | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `fbbdbad04cfe8b9d` |
| `QE-P29-alpha-links` | OWNER-S12-P29-REVERSE-LINKS, BR-09, BR-86 | BROWSER_QUANTBT_REAL | ADMIN | PASS | none | `999a2b1db840319b` |
| `QE-P29-discuss-run` | OWNER-S12-P29-REVERSE-LINKS, BR-09, BR-86 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_7341b7db385c165c3557440fb3a05660` | `5b2dca8a40d723f1` |
| `QE-P29-hub-return` | OWNER-S12-P29-REVERSE-LINKS, BR-09, BR-86 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_7341b7db385c165c3557440fb3a05660` | `1ce92f5deb7f80b5` |
| `QE-P29-legacy-tab` | OWNER-S12-P29-REVERSE-LINKS, BR-09, BR-86 | BROWSER_QUANTBT_REAL | ADMIN | BLOCKED | none | `7b721a3b07508e23` |
| `QE-P29C-modelled-absent` | QF-05-12 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_25061c30ef04c9ba6e28c55c24cd4872`, `rrun_b95222e84b50c86a31606535af9be583` | `3d301001485fd49d` |
| `QE-P29C-modelled-native` | QF-05-12, QA-07 | BROWSER_QUANTBT_REAL | ADMIN | BLOCKED | none | `74568c8230f202ad` |
| `QE-P29C-modelled-retained` | QF-05-12 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_46d41c052cf162d1b3a9bdea00c924aa` | `1b1550852fc267f2` |
| `QE-P29C-nav-rows` | QF-01-14, QF-05-21, QF-05-22 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_1158e529506cd9415a8402d154be3c85` | `d0464723f0c8035c` |
| `QE-P29g-lexical-part` | F31 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_c381a8cd94a2f1fdc4576d335d28122c` | `6ac452b4ea5d635a` |
| `QE-P29g-revoked-probe` | QF-04-12 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `d048643b711df0d1` |
| `QE-P29g-send-after-receipt` | F26 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `37347aeaa4ebb071` |
| `QE-P30B-preferences-applied` | QF-BE-12 | BROWSER_DOMAIN_REAL | USER | PASS | none | `6570bbec12d53115` |
| `QE-P30d-library-next-page` | F47, F76, QF-SH-36 | BROWSER_DOMAIN_REAL | USER | PASS | none | `8fc079754d069c38` |
| `QE-P30d-ops-delta` | QE-T103, QF-BE-01 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `778b30e394e74842` |
| `QE-P30d-ops-read` | QE-T103, QF-BE-01 | DOMAIN_API_REAL | ADMIN | PASS | none | `f919112f1de34760` |
| `QE-P30d-rag-runtime` | QE-T061 | DOMAIN_API_REAL | — | PASS | none | `73413ddcf91fe18f` |
| `QE-P30e-01-analyses` | QF-01-09 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `02724a771ed632f6` |
| `QE-P30e-alpha-source` | BR-11, R12 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `481d1306547a8962` |
| `QE-P30e-alpha-source-member` | F20, BR-20, QF-GW-03 | BROWSER_DOMAIN_REAL | USER | PASS | none | `d5d896a95552203d` |
| `QE-P30e-analysis-off` | QF-00-05 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `b25fdf281017b823` |
| `QE-P30e-composer-options` |  | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `6ea533f393b43569` |
| `QE-P30e-dock-reading` |  | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `9f2c82d42c01cb53` |
| `QE-P30e-draft-read-failed` |  | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `9f72cd40d38c3494` |
| `QE-P30e-resume-states` | QF-00-05 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `3b070fe4084c11be` |
| `QE-P30e-session-workspace` | D5, R19 | DOMAIN_API_REAL | USER (member of the admin workspace) + USER (non-member) + ADMIN (owner of the addressed session, setup and control) | PASS | none | `018d453c6b202b32` |
| `QE-T003-admin-shell` | QE-T003, QE-T097 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `1f588c3a0ffb0081` |
| `QE-T004-outsider-session` | QE-T004, QE-T073 | DOMAIN_API_REAL | ADMIN + USER | PASS | none | `5a5f847a786a0cfa` |
| `QE-T004-researcher-negatives` | QE-T004, QE-T074 | DOMAIN_API_REAL | USER | PASS | none | `fc885a19172b4fec` |
| `QE-T046-real-widths` | QE-T046 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_757951e176fd419ac8af8eb3d742a309` | `5a3b47d2e2f7b2ba` |
| `QE-T047-real-keyboard` | QE-T047 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_757951e176fd419ac8af8eb3d742a309` | `7fd9f601251a5703` |
| `QE-W1-02-reject-undo` | QE-T020, QF-02-02, QF-02-04 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `7f3cb3217ae383ad` |
| `QE-W1-03-agent-reject-apply-check` | QE-T055, QE-T020 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `53fe6399fed59d43` |
| `QE-W1-03-duplicate-bytes` | QE-T023 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `f31306872cc14c27` |
| `QE-W1-03-fail-reload-semver` | QE-T022, QF-03-02, QE-T023 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `2b1808204e29a842` |
| `QE-W1-03-inputs-register-review` | QF-03-11, QF-03-04, QE-T040 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `d3c9ac8170ace596` |
| `QE-W1-cold-import` | QE-T017, QE-T008, QF-02-20 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `ac07333b700198e0` |
| `QE-W2-csrf-scope` | QE-T004, QE-T074, QF-BE-10 | BROWSER_DOMAIN_REAL | ADMIN + USER + USER (non-member) | PASS | none | `fab312bf40337377` |
| `QE-W2-revoke-artifacts` | QE-T073 | BROWSER_DOMAIN_REAL | USER | PASS | none | `e4eb9adef65e7264` |
| `QE-W2A-retention` | A3 §6.1, A3 §6.6, BR-14, BR-63, DX-393 | DOMAIN_API_REAL | ADMIN | PASS | `rrun_ede58cdf1594732c4d5912edad040e32` | `1cc6ea0c13ed7cd6` |
| `QE-W2A-same-key` | A3 §6.1, A3 §6.6, BR-67, DX-A3D-4 | DOMAIN_API_REAL | ADMIN | PASS | `rrun_d9e3794794f84289ae2aa9d6363817be` | `58f747e3a13d0512` |
| `QE-W2C-finding-metric` | A3-12-B3, F48, QF-05-13 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_856acf420c3704ab6baea7cb57a9b52d` | `283168099fab9ca4` |
| `QE-W2C-version-pin` | A3-12-B3, F48, QF-05-13 | BROWSER_QUANTBT_REAL | ADMIN + USER | PASS | none | `f6bd848b7d1d4343` |
| `QE-W3-T026-approve-cost` | QE-T026 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `76f8dde674b3b615` |
| `QE-W3-T026-plan-before-approve` | QE-T026 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `5d246eaccc46de1f` |
| `QE-W3-T027-change-stales-grant` | QE-T027, QF-04-11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | none | `b09d0244ebd7492c` |
| `QE-W3-T031-two-tabs-one-run` | QE-T031, QF-04-23 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_79a7266a1f369a6248e1a9b7dd4fdc65` | `f03fe60a3f0ca6bc` |
| `QE-W3-T035-steer-revoke-remaining` | QE-T035, QF-04-10, QF-04-12 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_7479cf8c760635a0af55dcf7e3b036bb` | `3d24ade9655fb2af` |
| `QE-W3-T036-backend-continuation` | QE-T036, QF-04-13, QF-04-14 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_b500b2051d70d990fd8349eda94b8af3`, `rrun_8851523ea370e9c48f33c146d4e7f76a` | `756e993d03d97a48` |
| `QE-W3-reuse-composer` | QE-T033, QE-T034, QE-T041 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_749dc1d0c0101832750453048fc56989`, `rrun_e3f782435f9443bad05ef4640d77c62a` | `3f3f7a18b94749a5` |
| `QE-W3A-chart-brush` | QF-SH-26 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `88e1e7c2fb6284a8` |
| `QE-W3A-chart-legend` | QF-SH-25 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `c7ec6cf32a51e478` |
| `QE-W3B-egress-consent` | QF-SH-33, QF-SH-34 | BROWSER_DOMAIN_REAL | USER | PASS | none | `f96a9e1733dc0878` |
| `QE-W3B-provider-select` | QF-SH-32 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `a3435201f30ba9fe` |
| `QE-W3B-release-candidate` | QF-GW-16 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_b562046b515640702d7d85ef716ae17d` | `fdcb190b54b1038d` |
| `QE-W3C-counterexamples-03` | QF-03-15 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `a1432fecbc7a075a` |
| `QE-W3C-parity-03` | QF-03-14 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `1f4929236af40a25` |
| `QE-W3C-preview-02` | QF-02-05, QF-02-06, QF-02-08 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `b0878fcb08c2886a` |
| `QE-W4-branch-child-cursor` | QE-T043, QE-T068 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_e3f782435f9443bad05ef4640d77c62a` | `fcc8f3e6223a5a26` |
| `QE-W4-loop-map-counts` | QE-T037, QF-00-07 | BROWSER_DOMAIN_REAL | USER + ADMIN | PASS | none | `3a3fd3c0815d9d66` |
| `QE-W4-next-capsule-child` | QE-T043, QE-T068, QE-T075, QF-06-03, QF-06-12 | BROWSER_QUANTBT_REAL | ADMIN + USER | PASS | `rrun_246841a9f2d99d5ddd39d0188ca122f3` | `0c0991199c360c35` |
| `QE-W4-question-cancel-refused` | QE-T054, QF-SH-13 | BROWSER_DOMAIN_REAL | USER | PASS | none | `6cbbdaff58ba95a6` |
| `QE-W4-read-results-series` | QE-T042 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_ca8235036db74e4faec71d717b3173ea` | `f31d8571e8781a50` |
| `QE-W4-source-switch-mid-stream` | QE-T086, QF-SH-24 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `52b75395d2434ee9` |
| `QE-W4-start-brief-composer` | QE-T038, QF-01-06, QF-SH-19 | BROWSER_DOMAIN_REAL | USER | PASS | none | `14e830cecd4d7f64` |
| `QE-W4-stream-persistence` | QE-T050 | BROWSER_DOMAIN_REAL | USER | PASS | none | `94881730ea14fe57` |
| `QE-W4-suggestion-no-dispatch` | QE-T028, QF-SH-15 | BROWSER_DOMAIN_REAL | USER | PASS | none | `58e3df3d64526907` |
| `QE-W5-walkthrough-recheck` |  | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `b67f06668aa27386` |
| `QF-04-15-run-cancel` | QF-04-15, QE-J10 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_bd8b70b6e1b9ac5f67c44b1c3b7c3956` | `d886555025609d41` |
| `QF-W4-unknown-session-neutral` | QF-SH-31 | BROWSER_DOMAIN_REAL | ADMIN + USER + USER | PASS | none | `cb23b194b20d3975` |

All receipts were written on the images above, built from the committed head `6f305579` by `cell.sh export` on fresh cell volumes (teardown, same env, data snapshot and flags; the fresh start of DX-374). 156 of the 159 spec runs passed on their first run. Two failed on `ERR_NETWORK_CHANGED` and passed on the automatic retry (`qe-p14-research-smoke`, `qe-p30e-walkthrough`; F70). `qe-p30d-library-page` failed on 304s counted as aborted (F75) and passed on its third attempt after three spec commits on the same images, on 58 versions where the closing run had 202 (DX-442). `qe-p13-provider-off` ran in the fault pass. Receipts that still carry a limitation sentence written before a rebuild ("fails on the 45b95065 images", QE-P12-pacing-reason's "on the d1113d4a images the 04 checks fail") PASS on `f73fdb09`; those sentences no longer apply.

A receipt status PASS means every assertion the spec makes held on the cell; it is not the A2 journey verdict. Where a step was driven through the API instead of the screen, or not driven, the journey text below says so, and the A2 Pass line is judged in the next table.

Receipt fields (A2 §16.2): every receipt carries `tested_head_sha`, `app_build_digests`, `cell_id`, `last_migration`, `test_id`, `mapped_requirement_ids`, `lane`, `status`, `actor_roles`, `provider_mode`, `assertions` and `network`. `canonical_run_refs` is absent where no run is made (none); `limitation` is absent in QE-J01-manual-delta-ai-native-OFF, QE-J01-manual-delta-ai-native-ON, QE-J04-fixed-probe, QE-T003-admin-shell, QE-T004-outsider-session, QE-T004-researcher-negatives; the network log is empty in QE-P13-ops-metrics, QE-P15-additive, QE-P15-dataset-metadata, QE-P15-field-manifest, QE-P15-load, QE-T004-outsider-session, QE-T004-researcher-negatives (API checks). Since S12-P10 (DX-340) every receipt also carries `qualification_id`, `actor_role`, `actor_pseudonyms`, `workspace_ref` (pseudonym), `data_snapshot_refs`, `engine_release_ref` (where QuantBT ran), `command_ids`, `request_ids`, `persistence_assertion_refs` and `expected_source_refs` (a PASS without them is refused by the writer), `trace_refs`, `failed_attempt_refs`, `console_summary`, `failed_network_summary`, `environment` (OS, browser, Playwright, config digest) and `feature_snapshot`; `blocked_by` where a blocker applies. Every attempt keeps its trace and screenshots under `attempts/<qualification_id>/` (mode 600), so a failed attempt is kept next to the passing one, and a redacted `<test_id>.shareable.json` (typed ids hashed) is written beside each receipt.

## A2 Pass line per journey (A2 §10)

| Journey | A2 Pass line | Verdict | Why |
|---|---|---|---|
| QE-J01 | canonical result, binding right, UI metrics = source, no model, no regression from AI Native | MET | each run's Hub tiles and report values = its API (J01 ON and OFF); every manual Research screen smoke-tested ON then OFF with the same values (QE-P14-research-smoke ON / OFF, QE-T094); a direct metric-by-metric comparison of the OFF run against the ON run is not asserted (two runs, each equal to its own API) |
| QE-J02 | real worker / DB / artifacts, no fake run or registry, origin / ACL / exposure kept, other workspace cannot read the artifact | MET | formula and candle halves: EPISODES and CANDLE_FEATURES / EVENT_STUDY analyses on the real snapshot in the separate worker (QE-A3A-bars-analysis, QE-P19B-analysis-candle-kinds), the plot (QE-A3B-helper-preview, QE-W3C-preview-02) and counterexamples with overlap, censoring and gaps (QE-A3A-region-counterexamples, QE-W3C-counterexamples-03); origin / ACL / exposure kept (QE-T004, QE-T070) |
| QE-J03 | native receipts and a real registered version, defaults not invented, a failed gate does not register, DRAFT needs no performance evidence | MET | gates, DRAFT and no evidence asked (J03, W1 cold import); 03 Inputs read "default · not declared" against the contract, none invented (W1 inputs); a FAIL never offers Review (W1 fail-reload); duplicate bytes replay the same version and a semver conflict is refused on 03 (W1). The preview and target-check steps need bars (R5) |
| QE-J04 | run created by the real authority, requested spec = approved manifest, no fake completion, run and evidence apart, child inherits no result | MET | J04 (run, evidence, child) and QE-P13b-04-binding-runtime: the approval's manifest digest and plan revision = the plan's, the node's requested-spec digest = the Research requested-spec, progress and evidence reads, the stored requested spec = the node's field by field |
| QE-J05 | no result inserted by the adapter, answering a question runs nothing, a duplicate tool event has no second effect, scripted inference labelled | MET | setup (probe draft, Check, Register, pins) went through the API; review failure → retry review added (DX-340) |
| QE-J06 | reuse not counted as compute, remaining plan never reruns admitted nodes, backend counts, background continuation meets the core contract or reports a real blocker | MET | reuse declared on 04 and approved (budget new 1 · reused 1, the approval covers the EXECUTE node only, a not-exact pick refused on the line: W3 reuse-composer); remaining plan, steer, pause and revoke on 04 (J06, W3); counts from the backend; continuation by the server runner with the tab closed (W3-T036) and across a control-api restart (QE-P12-runner-restart); a manual Research run next to the continued batch stays out of its counts, pacing receipts and commands, Run Library lists each run once (QE-P12-concurrent-manual-job). Short validity is API-only by design |
| QE-J07 | actual protocol / schedule / cutoff shown, raw best ≠ selected, fixed windows never folds, Mode 5 never independent OOS, unadmitted modes refused | NOT MET (partial) | fixed windows, the refusal, the advanced per-fold causal copy made from 05 and read back (A3F-full-verification-return, a3w2d-experiment-full-verification) are met; raw best ≠ selected and Modes 4 / 5 need an executed search, which the cell's profiles keep PROFILE_NOT_OPENED (owner flag; A3F receipt limitation) |
| QE-J08 | no model-built URL, child / parent and evidence authority apart, no dead `release-v1.1` link; direct entry does not replace the protected entry hook | MET | direct entry; the Research entry hooks are mounted (A3-G: Run Library row → 04 / 01, Journey Map ai_native_* cards cold and bound with Back to Journey Map, Hub Back with no #stage= carried; QE-A3G-library-origin, QE-A3G-journey, QE-A3G-hub-back); no model-built URL (QE-T083) |
| QE-J09 | revoke blocks SSE / late reply / tool / dispatch; causal scope refuses the future; counts and errors leak nothing | MET | revoke and no-leak met; QE-P16-causal-cutoff refuses the future through data and notes on a bound cutoff, an analysis after the retrospective switch writes new exposure; the DATASET binding reads no bars (R5), so the refusal is what is proven, not a bar value |
| QE-J10 | persisted state restored, stale worker fenced, no blind resubmit, no half-committed artifact, stopping the agent does not cancel a run | NOT MET (partial) | restore, one run, the analysis worker crash mid-job (QE-P13-worker-restart), a crash at artifact finalize ingested once (QE-P14-finalize-crash), the run that ends during a Control API restart kept COMPLETED (QE-A3W2B-restart-run, F12) and stop-agent not cancelling a run are met; a second worker replica's fencing token stays unit-only (one worker on the cell) |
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
- `cell/ops_check.sh`: staging and lexical retention dry runs (apply on a copy only), ACL, readiness, log ACL PASS; the readiness answer on a stalled or stopped database (F18) is PASS since A3-E C2 (closing-4 `--db-pause` / `--db-stop` receipts).

**S12-P14 · worker result admission, finalize crash, full history, checkpoint records, manual OFF / ON smoke (DX-371…374).** Six new receipts on `9e9b66fc` (fresh cell volumes) plus J05 with the review-recovery checks:
- QE-P14-worker-result: in the separate worker the job's own result is admitted (code digest = the analysis's, job digest = the staged job.json recomputed in the test, artifact bytes = the stored 0600 file); with control-api paused, an edited code digest ends FAILED `WORKER_RESULT_MISMATCH` with nothing admitted and an edited artifact byte `NOT_PERSISTED ARTIFACT_DIGEST_MISMATCH`; 02 reads both after reload (DX-371).
- QE-P14-finalize-crash: a psql session holds the manifest table so the ingest moves the file and waits on its INSERT; control-api SIGKILL there leaves nothing committed; the restart ingests the kept result once (one READY manifest, file 0600, directory 0700; DX-372).
- QE-P14-history-paging: the scripted `read_history` pages the Delta alpha's lineage one entry per page to its complete last page, reads the EQUITY_OOS series whole (8 values = `GET /evidence/series`) and stops typed on a fixed-profile run's trial search; the closing line comes back after reload.
- QE-P14-checkpoint-records: PROPOSED records ride in checkpoint 1 as PROPOSED; after the person rejects the decision, the rebased checkpoint reads REJECTED and the observation still PROPOSED (DX-373).
- QE-P14-research-smoke-ON / -OFF: eleven manual Research screens with the flag ON and then OFF, same roots, reads and exact strings (Compare keeps every ON value and adds the rows of Delta runs made between the passes), no AI Native request with the flag off; the QE-J01 OFF Delta run has the ON run's requested spec digest, profile and evidence headline.
- QE-J05-agent-actions: with the first review FAILED_PROVIDER, Evidence Hub, toolbar Replay and Compare open; after a control-api restart the review still reads FAILED_PROVIDER and Retry review makes it READY (QE-T088, QF-05-24).
- BR-110 drill on `9e9b66fc`: 73 tables · 7 261 rows (fresh volumes), row-count, facts and content diff 0; the restored copy read through the control-api analysis repository, 4 staged artifacts MATCH their bytes on the volume.
- The first closing run on `9c4d2dcd` (the accumulated volumes) is kept as the record of DX-374: New Run's Alpha select lacked the built-in alpha (first registry page only), and two specs waited wrongly (fixed in `9e9b66fc`).

**S12-P31 · F73 re-read, F71 items (DX-439…442).** Receipts rewritten on `6f305579`, fresh cell volumes, same 254 ids. The burst spec on a real cell showed F73's count was a browser artefact (F75); five claims graded by a reviewer who saw only the packet: `S12_P31.md` §5.

**S12-P30 · agent readers, preferences, walk-through, cell measures (DX-427…438).** 15 new receipts on `a203d826`, fresh cell volumes; the others rewritten; 11 requirements graded by a reviewer who saw only the receipts, specs and product files.
- QE-P20B-gateway-reads, QE-P30e-alpha-source: the agent reads the alpha registry as the session owner, row by row against the person's own read; a registered version's text comes through `draft.read` with the digest equal to the registry's, and an alpha imported elsewhere stays not published.
- QE-P30B-preferences-applied: budget defaults fill the 01 and 02 forms, an edit wins, a batch default is a note on 04.
- QE-P30e-session-workspace: naming another workspace is the neutral 404, for a member too, and writes no row.
- QE-P30d-library-next-page: the Library's next page on a real page of more than 200 versions.
- QE-P18-resume-facts, QE-P30e-resume-states, QE-P30e-analysis-off: Resume rows carry facts, and a list that was not read says so in the server's words, never `none`.
- QE-P30e-01-analyses, QE-P30e-composer-options, QE-P30e-dock-reading, QE-P30e-draft-read-failed: analyses on 01 with one GET, plan data fields, the dock while reading, a failed draft read typed by who failed.
- QE-P30d-rag-runtime, QE-P30d-ops-read: one reading of the cell, not a coverage claim and not a deployment number. QE-P30d-ops-delta: one turn moves the ops counts by what the cell stored for it.
- F72: a burst of stream events no longer starves the snapshot read, read during `QE-P30d-library-next-page`'s 202 writes.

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
- QE-P15-load: inside the envelope of DX-378, every SLO met: 30 turns p95 2 070 ms, 6 analyses through the governor with one cancel, 2 Delta runs at once, worker 27 / 1024 MiB, 0 5xx, nothing left behind (QE-T083, the aggregate half of QE-T082). The DB lane, run for the first time, found the race F28 (DX-376); 8 of 8 after the fix.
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
| F18 | `/api/control/readyz` does not answer while the database is stalled (no query timeout) and answers a stopped database with 503 `REQUEST_REJECTED` "Invalid request." (request_id unknown), so the dependency is not named | control-api (A3-E, thanhvuong under A3 §3.2) | fixed: `health.controller.ts` bounds the probe at 2 s and names postgres, `http-error.filter.ts` keeps the 503 body; closing-4 `ops_check --db-pause` / `--db-stop` PASS (`ops-check/74e9957297d0.db-pause.txt` `b1186997f43df886`, `.db-stop.txt` `8a3a8deb70de080b`); QE-T103 PASS |
| F19 | A ref nobody here can read shows BOUND: an outsider's pin of another user's DRAFT read source BOUND while every read was refused; the session usage line read REPORTED while one task was UNKNOWN | AI Native BE (honesty) | fixed: usage half DX-384 (QE-T071), DRAFT half DX-385 (`QE-P17-gateway-reads`: the source component reads DENIED, no digest of the draft in the snapshot) |
| F20 | A member's own registered alpha with no run could not be read anywhere in AI Native (alpha reader NOT_AVAILABLE_IN_PROCESS, BR-20; Run Library fallback empty); the Run Library lists admin-workspace runs to a member whose per-run reads answer 404 | AI Native BE + Research read model | alpha half fixed, DX-431: `QE-P30e-alpha-source-member` (PASS), a USER's own alpha with no run reads through the gateway; the Run Library half is a Research read model and stays open |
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
| F47 | The Library dialog reads the first page of registered versions and has no next page; it says so | AI Native FE | fixed, DX-422, DX-434: `QE-P30d-library-next-page`, independent grade PASS on `a203d826` with 202 versions; the P31 rerun holds 360 versions, as a USER |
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
| F63 | The hi-fi spec and the matrix locators of QF-01-14 and QF-05-21 draw the dock tools disabled with a reason; the product routes them enabled (DX-P4A-11, DX-P4A-22), and 01 reads "no draft · nothing to check" beside an enabled Check | hi-fi discrepancy | closed (A4-B, QA-04, DX-481): the dock tools on 01 and 05 are enabled exactly when their action row is (authoring.validate, preview.request, proposal.apply, experiments.approve) and disabled with that row's reason and detail; Compare / Expand on 05 follow the pinned run's evidence; unit a4bDock.test.tsx, real QE-A4B-dock-01-05 and the four specs that clicked every tool (QE-P20A-start-dock / read-dock, QE-P29C-nav-rows, QE-W5 #8) PASS on closing 6; the pending-evidence clause stays unit-only (S12_A4_B_ASBUILT.md §5) |
| F64 | What a receipt count overstates (independent grade): `QE-J08`, `QE-P19B`, `QE-P20A-read-dock` are PASS with `blocked_by` set; receipts bind the head, not the bytes of a spec corrected after it; `QE-J01-…-OFF` maps F57 whole and carries no limitation; `QE-P29-hub-return` names a picked fold no step picks and reads `#stage=` only; two assertion lines have no `expect` behind them (`QE-P29C-nav-rows` on `drafts.create`, the head-match words of `QE-P29g-lexical-part`); the Run Library "no control" check is a name regex; `QE-P20B-nav-lane` mapped to QE-T044 reads wider than it proves | evidence | recorded, DX-426 |
| F65 | `qe-p20b-gateway-reads` asserted the old `read_alpha` (no registry) and would have failed on the rebuilt cell; the same review found `QE-P30d-rag-runtime` counted a tool before checking its outcome, and `QE-P30d-ops-read` kept an empty `network`. Found by an independent review of the uncommitted change, 18 findings, 14 confirmed and 4 plausible, all handled before the first commit; item 18's cancel branch is written and did not run | spec, AI Native FE, AN | fixed before `25e92f80`, `84aa5067`, `26cf69df` |
| F66 | A failed draft read was typed PRECONDITION, so `The request did not reach the server.` read as a state the reader can reach. Found by the P30E walk | AI Native FE | fixed `bb5fcde5`, `QE-P30e-draft-read-failed` |
| F67 | `25e92f80` changed `ai-native/evals/rag-coverage.v1.json` and left `contracts-snapshot.json` behind; neither the hook nor the guard runs `snapshot.py --check`, only the closing lane does. Caught at the closing lanes | contracts | fixed `97dc57aa`. One hash, no runtime file |
| F72 | Every `snapshot.invalidated` on the stream replaced the snapshot read in flight, so a session taking events faster than one read answered none: 809 reads aborted in 42 s while 202 versions were registered through four routes each, about 20 events a second, the screen on its old copy for the whole burst. Found by the independent grade in the receipts of `55df2b8f` | AI Native FE | fixed `3d130e7c`: an event during a read asks for one read after it, a write's re-read still replaces. `QE-P30d-library-next-page` reads it during the burst, `s12P30fSnapshotBurst.test.tsx` failed first on the old behaviour. The subject reads of `applyLiveEvent` (experiment, analysis) keep the old cancel, with smaller counts on these receipts (28 in `QE-J06`), and were not changed. P31: the snapshot clause is MET in the grade on 58 and 202 versions; the last-event clause is PARTIAL, by headers only. The count of 28 in `QE-J06` predates F75 and may hold 304s |
| F68 | `QE-P30d-ops-read` on `55df2b8f` ran just after a flag restart, so it read an empty process: 0 observations, 0 series, 2 counters, and passed. The independent grade called the row NOT_PROVED: nothing compared a count with what the cell did | spec | fixed `a203d826`: `QE-P30d-ops-delta` sends one turn and compares each delta with the stored events |
| F69 | `src/research/searchQaS06.test.tsx` and `workspaceRoutes.test.tsx` failed once in the full FE lane on `55df2b8f` and passed 3 of 3 alone: an `act()` warning trapped by the console guard, and a button read before it drew. No P30 change touches `src/research/**` | Research tests, timing under load | open, watched: `workspaceRoutes.test.tsx` failed 2 of 4 full lanes, alone 3 of 3; no recurrence in the A3 full FE lanes (which proves nothing about the flake); backlog in HANDOFF §0.3 |
| F70 | `QE-P30e-resume-states` failed 2 runs of 5 with `ERR_NETWORK_CHANGED` on chunks, on the delayed page only, and left a blank page. Docker shows no container or network event around both. The delay moved after the module's chunks load and 3 of 3 passed, too few to name the cause; the closing run had no failure. The blank page itself is F30 | spec, cause not found | open, watched: closing 4 lost 3 first attempts to ERR_NETWORK_CHANGED, closing 5 (383d1e22) 6 (`qe-w3-verify-controls`, `qe-p19b-adapter-boundary`, `qe-p19d-read-nav`, `qe-p15-report-readonly`, `qe-p30e-walkthrough`, `qe-a4b-dock-01-05`), closing 6 (ba2ec362) 2 (`qe-p19d-branch-scope`, `qe-p20a-seed`); each green on its one retry with the first attempt kept under `failed_attempt_refs` (DX-479, DX-484, DX-485); the runner's classifier names this cause and only this one |
| F71 | `qe-p13-ops-metrics` reads through `page.request`, so its receipt's `network` stays empty; every successful `read_capabilities`, `read_evidence_bundle`, `read_freeze` and `read_split` was trimmed on the cell, so the model never got a whole answer from those tools; `read_run_spec` carries 43 real paths under `$.requested_spec.*` with no manifest row; 02's scope line still ends `budget analysis_v1` when the row has changed `cpu_ms`. From the second grade: `QE-P30e-draft-read-failed` blocks `/previews` and `/revisions` too while the spec says one request; `alpha_source_version` reads 0 at runtime because `read_alpha` maps to no manifest operation, which is blindness and not absence; the resumed stream's 200 came 15 s after the resume reads in `QE-P18-loop-map`, cause unconfirmed, perhaps the first write on a quiet stream; `qe-p20a-preferences` records `provider_mode: "OFF"` on a test that stores an admitted profile | spec, reader cap, manifest, AI Native FE | partly done, DX-440, DX-441: scope line, `provider_mode` and the draft fault wording fixed in S12-130 / 131; the ops network clause was already fixed at S12-127. Reader cap kept, manifest rows are request C6, the rest stands |
| F73 | With the snapshot answering during a burst, each new revision re-reads the session's analyses on 01 (`useRereadOnRevision`) and replaces the list read in flight: 154 reads aborted over 22 s of `QE-P30d-library-next-page` on `a203d826`, about 7 a second. The list stands on its old copy for the burst and the last read answers. Same shape as F72, smaller, and only at about 20 events a second | AI Native FE | not a defect, DX-439: the 154 reads were answered 304s (F75), no overlap. S12-130 stays as hardening; the independent grade found the path did not run on the cell |
| F74 | `[data-note-done]` sits on the no-evidence card, which goes as soon as the profile read shows the new proposal, so that visible line lasts milliseconds; the status line and the proposal card carry the same fact. `qe-p19d-next-decisions` raced it and failed on the closing of `a203d826` | spec, AI Native FE | spec fixed `5fa6f496`, rerun 3 of 3 on the same images; the short-lived line stays |
| F75 | Chromium reports every fetch answered 304 as failed with `net::ERR_ABORTED`, with no abort: 10 of 10 on a local server, with or without a signal. So F73's count was wrong, and `failed_network_summary` in receipts lists 304 reads as failed. `qe-p20a-read-again` counts under a block, where no 304 comes, and `qe-p28-nav-split` ignores ERR_ABORTED | test instrument | spec fixed for `qe-p30d-library-page`; receipts of earlier runs and `cell.ts` keep the noise |
| F76 | From the P31 grade, on `qe-p30d-library-page`: the burst checks run only at 50 or more versions, so a default rerun passes without them; abort limits are `<= 1` under the word "never"; no lower bound on list reads; the answered floor is weak; the ETag compare is literal, reads headers only and has no wait for quiet; stream events are not recorded; the assertion embeds fixed F72 / F73 text; the limitation sentence and target are not per run. In code: `onGap` still calls a cancelling re-read, and `useRereadOnRevision` uses the default cancelling refetch | spec, AI Native FE | fixed in W3E: `burst.ts` classifier (strong / weak ETag compare, CACHE_304_VALID / INVALID, abort and answered floors, per-run limitation), workload 202 on every closing run, `onGap` and `useRereadOnRevision` through `readAfterRead` (DX-473 / DX-474); 3 of 3 on 1f39275e (DX-477), PASS on 74e99572 (`QE-P30d-library-next-page`) |
| F77 | The AI Native screens 00–06 render no HTML heading element (`h1`–`h6`), so the walk's landmark is `main .an-root` and the heading structure of hi-fi §26.4 is not met | AI Native FE · UX | closed (A4-B, QA-03, DX-481 / DX-482): one visually hidden h1 (the module), one h2 per focus in the shell header, pane and 00 card h3s naming their landmarks, no level skipped; unit a4bHeadings.test.tsx, real QE-A4B-a11y-headings PASS on closing 6 (the axe half records not run on the cell host, axe-core absent there); the shell h1 ownership (VD-V43-X-3) stays Bobby's |
| F78 | Reported at closing 4 as "the Run Library does not list a READY run" ("77 of 77 runs match" with 78 runs): the second rerun of `qe-p20b-unknown-lookup` did not find the run it had just admitted on the Library page. The trace shows what happened: the Library has no READY status (an admitted run waiting for a worker reads QUEUED), every list read answered 77 of 77 rows (72 completed, 5 cancelled), the newest run was first on the page under its display_label, and the spec searched the page text for the short id — the "READY" in the trace is the AI Native command's state (run_id null), not a run status | spec (closed by A4-A) | closed, a spec defect, not a Library defect (A4-A, DX-481): the Library has no READY status — an admitted run waiting for a worker reads QUEUED and is listed and counted; the closing-4 rerun trace shows 77 of 77 rows (72 completed, 5 cancelled) with the newest run first on the page under its display_label, and the spec searched for the short id. `qe-p20b-unknown-lookup` now finds the row by data-run-id; QE-A4A-library-ready observes an admitted run from its first read to COMPLETED |
| F79 | `src/research/compareDetail.test.tsx` "P24 pair picker keeps workspace on its options GET" fails under load (length 1 vs 2) while other lanes run on the host, and passes 60 / 60 alone; seen in the A4-A lane and in the integrated wave-1 lane | Research tests, timing under load | open, watched (DX-481, DX-485): not touched by A4; it failed the full fe_vitest lane of closing 6 twice on the clean checkout (the lane's only new failure, lanes:fast FAIL) and passes alone 60 / 60; closing 5's lane passed it; Research owner's test (`src/research`) |
| F80 | `apps/control-api/test/ai-native-a3d.db.spec.ts` U-R1 (OUTCOME_UNKNOWN past the TTL: `DISPATCH_TIMEOUT` expected, null received) fails under other packets' DB lanes around its 400 ms dispatch timeout and passes alone 3 / 3, with and without migration 205; seen in the A, C, D and E lanes, not in the integrated lane | AI Native DB spec, timing under load | open, watched (DX-481): the timeout is the spec's, not the product's |
| F81 | `research-loop.visual.spec.ts` answered neither AI Native entry read of the Research screens (`availability`, `run-origins`, S12-A3), so every cell failed on the lane's 501 catch-all before any image was compared | Research Loop visual lane (spec gap) | closed (A4 QA-02, DX-482): `aiNativeEntries` answers both as a server with the module on and no AI Native command; `VISUAL_BASELINES_A4.md` |
| F82 | S07/S08 (`ExecuteRoute.tsx`, A3 U-R7): the `Discuss this run` row was drawn outside the screen frame — flush to the viewport edge at 1440, clipped at 390 px | AI Native entry on a Research screen (layout) | closed (A4 QA-02, DX-482): the row takes the frame's width and gutter (`mx-auto w-full max-w-[1440px] px-6 pt-3`); re-recorded baselines show it inside the gutter; one line replaced under the A3 approval, cap 0 → 1 |
| F83 | The committed AI Native fixture lane (`e2e/ai-native/stubs.ts`) answered none of five reads the shell makes since S12-P30 / S12-P2A / S12-A3 (`availability` 56 tests, `preferences` 57, `analyses` 13, `loop/summary` 3, `experiments/{id}/continuation/runner` 3; and `authoring/sources`, which only a 1680 px 05 makes): 37 of its first 51 tests failed on `every request answered by a stub route` | AI Native fixture lane (stale stubs) | closed (A4 QA-03, DX-482): six neutral core answers (module on; never-saved preferences under today's ceilings; nothing running; empty analysis list; `AI_NATIVE_NEUTRAL_NOT_FOUND` for the runner; an empty source list), `PreferencesZ` in `zodcheck.ts`; the S11-F1 journey reads the FIXED `notional` pin as A3-I's read-only output |
| F84 | axe `scrollable-region-focusable` (serious) on `.an-dock-tools` (05 with every tool disabled: a sideways-scrolling row with nothing focusable) and on `.an-cs-plot` (02 / 03 / 05, every settled state) | AI Native a11y (guide §26.4) | open, owner ruling (A4 QA-03, DX-482): three constraints collide — the hi-fi single-row dock, the guide's `no tabindex` (five unit guards), and axe's focusable scroll region. A tab-stop attribute was tried and reverted (the guards); a wrapping toolbar was tried and reverted after closing 5 failed `qe-p13-dock-1280` (Save pushed out of the 1280 × 800 frame, the F16 lineage). Candidates for the ruling: `aria-disabled` tools that stay focusable (their reason reachable by keyboard, DX-P4A-11's rows unchanged), or a ruled exception for the two scroll regions; the plot half is F85 |
| F85 | At 1440 × 900 in the fixture lane the chart plot of 02 / 03 / 05 is its 60 px minimum and scrolls (`data-chart-fit=scroll`); the S11 F7-21 check (`journeys-s11.ts`, ≥ 110 px) fails at 60. Present on 404d5f0c before any A4 change; the chart column's room is taken by the inspector rows and controls added since S12-P10. The cell's real `QE-W5-walkthrough-recheck` passed with its data | AI Native chart layout (pre-existing) | open, owner ruling (A4 QA-03, DX-482): the chart's height share on 02 / 05 against the inspector (hi-fi), and a focusable plot control or a ruled exception to `no tabindex`; evidence: trace frames of `s11-read` / `s11-write` on the Mac lane (`SP/a4/dbg_shots`), not committed |
| F86 | On 03 with no source picked the inline `Pick a source` picker (hi-fi 03 "No source → inline picker"; DX-129 lists the registered rows verbatim) precedes the agent column in the Tab order: one `Open` per workspace draft and two buttons per registered version (`opens a child draft`, `View source`). On the closing-5 cell (50 drafts, 169 registered versions after 190 specs) Tab alone did not reach the composer or Send within 400 stops, so `qe-a4b-a11y-headings` read FAIL_NO_OUTSIDE_CAUSE on 383d1e22; the focus trace of a debug spec read 02 composer @40 and 03 still inside the picker at stop 400 | AI Native 03 keyboard (UXB-T015: the CTA and the composer never lost) | closed for the keyboard, open for the picker (A4 QA-03, DX-484): the shell gained a bypass block — `Skip to conversation`, the first stop inside the shell, the Portal shell's `.portal-skip-link` reused (drawn only while focused), no tab-index attribute, focusing the composer every focus 01–06 keeps under the agent column; `a4bHeadings.test.tsx` holds it in unit and the real spec now asserts the bypass lands on the composer, Send follows within eight stops, the header CTA is reached by Tab alone, and records the Tab-alone count. The picker's length on a busy workspace (a cap, paging, or a collapsed registered section) is the owner's call |
| F91 | `QE-P22A-start-entries` on closing 9 (c969b788, the only failure of 192; PASS on closings 6, 7 and 8 in 24–27 s): with a session, 01's Start entries were gated by the cold-entry capability — `useStartDraft` read `drafts/cold-entry` whenever the snapshot was null and took its `drafts.create` row — so they were enabled before the session snapshot answered. The spec clicked `Start from template · SMA regime` 52 ms before that read landed (goto `/s/ses_…` 06:44:01.187Z; snapshot GET 06:44:01.738Z + 429 ms = :02.167Z; click :02.115Z): `POST /drafts` 201 with the session id (:02.169Z), then `usePinWorkingDraft` answered "the session is still loading", the page said `Start from template · SMA regime · created dft_ckblohh3yocbtmcjm46o · not pinned · the session is still loading` and 02 never opened — a draft the agent never saw, carrying the session. A product defect, not a spec precondition: an action is offered by the session's own row (A2 §2.1 typed absence), and the cold-entry row is the gate for no session only. | frontend 01 (thanhvuong) | fixed (A4 T_FIX, server commit 84d0ac6a, product): with a session the entries and the picker's child-draft rows read the session snapshot's `drafts.create` row only and are disabled with the typed reason `the session snapshot has not offered drafts.create yet` until it lands; the cold-entry read stays for no session. Unit `s12P22aStart.test.tsx` F91 (c8d89c28): the snapshot never answers → the four entries are disabled with the reason, a click posts nothing, no `context.update`, cold-entry not read, 01 stays. Closing 10 pre on c8d89c28: the session-bound test PASS first attempt (the entries waited for the session's row, the draft pinned, 02 opened); the cold test failed at its own precondition (F92); closing 10 pre on ca431a50: PASS first attempt (27 s, both tests, 2026-11-08 08:40 → 08:44 UTC, out `~/.config/ai-native-cell/closing/ca431a50b34b-20261108T084042Z`); closing 10 on ca431a50: PASS first attempt (25 s, both tests; the T_FIX acceptance closing, 192 / 192). Closing 9's receipts stay as the evidence and the failure history (`receipts/c969b78854d4/`). |
| F92 | `QE-P22A-start-cold` on closing 10 pre (c8d89c28, the spec alone on a fresh cell): `expect(version, "a registered version this actor registered from a draft").toBeTruthy()` received undefined — the picker step needs a version this actor registered from a draft and found one only because earlier specs of the run set (`qe-p19c-register-stage`, `qe-a3i-stage-register`, …) had registered theirs; the spec carried an inter-spec data dependence no header named. Closings 6–9 passed it in run-set order. | test (thanhvuong) | fixed (A4 T_FIX, ca431a50, test only): the setup reads `GET authoring/sources` and, when no version registered from a draft exists, checks and registers one template draft through the API (not under test; the example template with unit notional, as QE-P22A-readout / QE-A4A), then the picker rows are compared with the sources as before; receipt QE-P22A-start-cold maps F92. Closing 10 pre on ca431a50: PASS first attempt (27 s, both tests, 2026-11-08 08:40 → 08:44 UTC, out `~/.config/ai-native-cell/closing/ca431a50b34b-20261108T084042Z`); closing 10: PASS first attempt (25 s, both tests; the T_FIX acceptance closing, 192 / 192). |
| F90 | `QE-A4B-a11y-headings` raced the session snapshot on 05 (closing 8 on b6fd5d38, the only failure of 192): the walk started as soon as the composer was visible, but the composer is drawn before the session snapshot answers and until that read lands Send is disabled with its typed reason (`the session snapshot has not offered Send yet`, `Composer` → `actionState`), so Tab skipped it and fell off the end of the document (active element BODY, then the walk restarted at `Skip to main content`). Trace: snapshot GET 18:07:40.283Z + 367 ms = :40.650Z; Tab from Build :40.629Z; BODY :40.645Z. Closing 7 passed the same screen (Send @4) because its snapshot answered sooner. The product behaviour is by design (typed absence until the server offers the action; A2 §2.1) — a keyboard user sees Send disabled with its reason and is not moved onto it. | test (thanhvuong) | fixed (A4 T_FIX, c969b788, test only): the spec waits for Send to be offered (`toBeEnabled`, 60 s) before the walk on each of 01–06; closing 9 pre on c969b788: PASS first attempt (42 s); closing 9 on c969b788: PASS first attempt (65 s); closing 10 on ca431a50: PASS first attempt (60 s). Closing 8's receipts stay as the evidence and the failure history (`receipts/b6fd5d380064/`). |
| F89 | 05 keeps `evidence pending` after the pinned run's evidence is published, until a reload. Closing 7 on 98f7c628 (the F88 fix in the images): `QE-A4B-dock-05-pending` observed the pending state as required (Open in Compare and Expand disabled `evidence pending · lane not published`, kind SOURCE_INVALID, Hub `NOT_PUBLISHED · P13_SOURCE_EVIDENCE_NOT_PUBLISHED · lifecycle RUNNING phase IN_PROGRESS`), then waited 600 s for the tools to open and failed: the page stayed at `run · PENDING` while the run had reached `state READY` 8 s after admission (research.runs, terminal materialization and evidence source rows written 08:48:41 UTC). The Playwright trace shows no request from the page after the RUN pin (08:48:34 → 08:58:36); the session's event table ends at the pin's `CONTEXT_UPDATED` (sequence 23): the server appends nothing to a session when a pinned run reaches terminal or its evidence is published (the command subject stays `ADMITTED`; `AiNativeCommandState` has no terminal state; `InvalidationReason` has no run / evidence reason). `state/useRunEvidence.ts` read the Hub once and revalidated it only on a stream event of a known subject kind (DX-293), and by its own header never polled — so the pending state, now drawn correctly (F88), could never leave the page without a reload. Screen 04 has the same situation and polls the command read while the run is not terminal (`keepPolling`, `commandPollDelay` 2 s → 10 s). | frontend 05 (thanhvuong) · session stream vocabulary (codex, Backend request) | fixed (A4 T_FIX, DX-486, server commit c818f7b3): while the Hub's own lifecycle says `phase IN_PROGRESS` the Hub read is revalidated with its ETag on Screen 04's cadence (`hubKeepsReading` / `hubReadDelay`, `commandPollDelay`), and stops at the first answer no longer in progress; a settled Hub is read once as before. DX-293 allows it: a poll stops only for a kind the stream announced, and the stream announces no run or evidence subject. Unit `readResults.test.tsx` (F89: predicate, delay 2000 / 4000 / 10000, the query's `refetchInterval` returns 2000 while in progress and false once settled); real `QE-A4B-dock-05-pending` on closing 8 (PASS first attempt: pending observed 555 ms after admission, both tools enabled 9 418 ms later on the same page without a reload) on closing 9 (PASS first attempt, 19 s) and on closing 10 (PASS first attempt, 18 s). Backend request to codex (not required for this closing): announce a `RUN` (or `EVIDENCE`) subject on the session stream when a pinned run's terminal materialization lands, so the client can stop this read on the event (DX-293) instead of on its own next answer; and let a command leave `ADMITTED` when its run is terminal. |
| F88 | 05 readout tools open on an unpublished lane of a run still in progress. `QE-A4B-dock-05-pending` (the real spec written for the unit-only clause of QA-04) read Open in Compare and Expand **enabled with no reason** 0.7 s after the run was ADMITTED (run RUNNING; the Hub answered `availability NOT_PUBLISHED · P13_SOURCE_EVIDENCE_NOT_PUBLISHED · readiness NOT_READY · lifecycle RUNNING phase IN_PROGRESS`). `state/readResults.ts hubLaneRead` mapped every reason code not starting with `PENDING` to readiness ABSENT, and the readout tools disable only for PENDING / NOT_READ (`EVIDENCE_PENDING_REASON`), so the tools opened on nothing until the lane was published (the unit fixture used `PENDING_RUN_EVIDENCE`, which the cell's Hub does not say while a run is in progress) | frontend 05 (thanhvuong) · the Hub's reason vocabulary (codex, note) | fixed (A4 T_FIX, DX-486, server commit 33ae981c): a NOT_PUBLISHED answer with the Hub's own lifecycle `phase: IN_PROGRESS` is readiness PENDING — the tools stay disabled with `evidence pending · lane not published` (kind SOURCE_INVALID), the status line says `PENDING · P13_SOURCE_EVIDENCE_NOT_PUBLISHED`; a run no longer in progress with nothing published stays ABSENT; nothing is inferred from RUNNING alone (the phase is the published field). Unit `readResults.test.tsx` (F88); real `QE-A4B-dock-05-pending` requires the pending state to be observed (closing 7). Backend note for codex, not required: the Hub says `P13_SOURCE_COMPLETION_PENDING` on one path (`evidence.service.ts`) and `P13_SOURCE_EVIDENCE_NOT_PUBLISHED` on this one; one PENDING-family code while a run is in progress would let clients read the pending state without the lifecycle |
| F87 | `qe-a3g-entry` QE-A3G-hub-back: `page.goBack()` right after `page.goto(…, { waitUntil: "commit" })` failed once with the Chromium protocol error `Page.getNavigationHistory: Not attached to an active page` (closing 6 first attempt, 16 s; the runner classifies only ERR_NETWORK_CHANGED as an outside cause, so the row reads FAIL_NO_OUTSIDE_CAUSE); the rerun on the same cell passed with no change (4 / 4 tests) | Playwright / Chromium 151 (test tooling) | recorded (A4 closing 6, DX-485): one occurrence in 191 specs × 6 closings; kept as a first attempt under the receipt's failed_attempt_refs; no spec or product change; if it recurs, the spec can wait for `load` before Back at the cost of the case it tests (Back the moment the Hub opens) |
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
| Provider off | QE-P13-provider-off (A2 record on 55df2b8f): every turn fails typed `PROVIDER_UNAVAILABLE`, nothing dispatched, no usage, no admitted profile, the screen says so, manual QuantBT answers; closing 4: `QE-A3-walk-provider-off` (mode NATIVE, no profile, 7 screens, no control locked for the provider) and `QE-J01-manual-delta-ai-native-OFF` | REAL PASS |
| Database stalled / stopped | `cell/ops_check.sh --db-pause` / `--db-stop` on 74e99572: readyz 503 `postgres: unavailable` (reason TIMEOUT, 2 000 ms deadline, request id) after 2.19 s / 2.22 s, 200 ready after the fault (`ops-check/74e9957297d0.db-pause.txt` `b1186997f43df886`, `.db-stop.txt` `8a3a8deb70de080b`); the A2 record (unanswered while stalled, body rewritten) was F18 | REAL PASS (A3-E C2) |
| Worker result forged / artifact edited | QE-P14-worker-result: an edited code digest → FAILED `WORKER_RESULT_MISMATCH`, nothing admitted; an edited artifact byte → `NOT_PERSISTED ARTIFACT_DIGEST_MISMATCH` | REAL PASS |
| Crash between file move and manifest commit | QE-P14-finalize-crash: SIGKILL while the INSERT waits → nothing committed; the restart ingests the kept result once | REAL PASS |
| Producer additive field / unknown state | QE-P15-additive: edited copies of real bodies on the built consumer: refused typed or read verbatim, never as a known state (F27) | REAL PASS |
| Load inside the envelope | QE-P15-load: 10 sessions, 6 queued analyses with a cancel, 2 Delta runs at once: every SLO of DX-378 met; DB lane 8 of 8 (F28 fixed, sheds counted, DX-377) | REAL PASS |
| Backup / restore | BR-110 on `74e99572` (closing 4): row / facts / content diff 0 over 76 tables, 32 258 rows (`br110-74e9957297d0/summary.txt` `7d97fdcc6bceaec1`); closing 3 on `1f39275e`: 31 654 rows; the `6f305579` run (A2) read the restored copy through the control-api repository, staged artifact bytes = manifest | REAL PASS |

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

S12-P11 recheck (`QE-W5-walkthrough-recheck`, rerun on `6f305579`): #8 and #13 still reproduce (recorded design items), #25 is fixed, #26 reproduces at 390 px only. Each item of the A2 §11.4 checklist is mapped to its evidence in `phase-reports/S12_P11.md` §4; S12-P12 adds the two items it left open, both on `5efe9df5` (`phase-reports/S12_P12.md` §3): **long source** (QE-P12-long-source): 203 406 bytes pasted with Control+V plus a typed line, the editor scrolls inside the dock at 1440 × 900 with Save and Check in view, Save stores exactly those bytes, Check passes 7 / 7 gates on them, 262 144 bytes save and check, 262 145 bytes and a multibyte source over the byte limit are refused 413 with "nothing was saved"; **two jobs in parallel** (QE-P12-pacing-reason, QE-P12-concurrent-manual-job): a second probe waits on pacing and 04 says so; a manual run next to a batch is kept apart.

S12-P13 (walk-through style, from the agents' reports on `5efe9df5` / `a4d0f0fc`): the 02 dock at 1280 × 800 and the stale Save reason are fixed (F16); still recorded, unclear or silent: 03 expired gate line "7 PASS · all_pass true · expired …Z" next to its note; `alpha.register_draft` disabled with VALIDATION_REQUIRED, not EXPIRED; 04 shows the source version id only and the comparability verdict only on 05; reading two runs' evidence means pin, read, pin, read ("Tool results: DENIED TOOL_REF_NOT_PINNED", then INSUFFICIENT_BINDING "missing · fact.lane, candidate.evidence, baseline.evidence" with no hint); the contract read lists the FIXED `notional` in `required_pins`; Research Split "span [2026-04-27, 2026-08-14)" does not say warmup; the agent's evidence etag differs from the Evidence Hub's at the same revision; "0 series as facts only" counts series kinds asked; `read_search` on a fixed-profile run says "unavailable right now"; "Tool results: FAILED AI_NATIVE_NOT_READABLE." gives no reason; 03 `authoring.validate` reason has no `data-reason-kind` and the 03 dock Check gives its reason in the title only.

What worked, per the walk-through: the sign-in page with no session; opening a page creates nothing (01 creates the session on the first Send); disabled actions carry reasons; 03 gate results name the exact revision; probe cost and allowance before approval; a refused formula queues nothing and says so.

## Not yet covered by this register

The AI lanes (native provider, QE-P); the CANDLE analysis half of J02 and the chart pan / zoom / timeframe on bars (no readable bars on the cell, R5); Research-side entry hooks (BR-09 / BR-86); modes 4 / 5 (consumer gap, DX-339); the Access layer (the cell runs `AUTH_MODE=dev`, so Cloudflare Access is not exercised); Firefox / WebKit. Hand-off status: `IN_SCOPE_WORK_REMAINS` (A2 §16.4).
