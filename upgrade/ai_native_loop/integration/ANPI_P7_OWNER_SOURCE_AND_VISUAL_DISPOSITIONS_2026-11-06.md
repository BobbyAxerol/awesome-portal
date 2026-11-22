# ANPI-P7 exact owner source and visual dispositions

Owner: Bobby. Receipt recorded 2026-11-06T14:28:14.560501+00:00.
Owner answers: “Duyệt đúng packet scope/checkpoint” and
“Duyệt đúng một PNG candidate”. Decision manifest SHA256 `880034fab17239788e1bb42e600dd95ed4de8a5829cb79fa0b266334180a94b6`;
owner receipt SHA256 `f3cc6eaf739947c3f44c17988c0d291c3b537fdc4802845c050e672c3f27b572`.

## Checkpoint and scope acceptance

Accept committed T `98257712b9813008201386ea132409340d576229` and R `2faa8968fddbde59b2e59525e334ba3d83886144` as the P7 intake checkpoints.
This is owner checkpoint acceptance, not an invented contributor T_FINAL
closing manifest or authority to receive later source deltas unreviewed.
Source refs, worktrees and WIP remain read-only; integration B alone changes.

Accept exactly these15 source policy exceptions:10 frozen input copies,
4 guard infrastructure files and Journey migration198. Receive the exact
source bundle, including the disclosed Next Version DX-61 input discrepancy.
The unchanged raw scope result stays1769 PASS /15 FAIL. This disposition
does not rewrite the checker, approved hunks, SQL, catalog or original verdicts.
Functional tests and normal merge hooks remain independent required gates.

| Approved exact path | Received source SHA256 |
|---|---|
| `apps/control-api/migrations/1723680000198_ai-native-journey-descriptor-v6.sql` | `93fcd092f0831ad0423cade62988e005e5c51b41628d1ea4904c6068e5784ebc` |
| `upgrade/ai_native_loop/AI_NATIVE_LOOP_V4_5_UX_BACKEND_CONTRACT_UPGRADE_GUIDE_V1_1_VI.md` | `be754e69b7a5393539ee212baf7ea236946d333fa9089ee9467bdf4e334e5d58` |
| `upgrade/ai_native_loop/hifi/AI Native 00 Loop Map.dc.html` | `555fdee59c263f8b7e665df1ee12b9474bc6fd02b961b40986ef637488423b7d` |
| `upgrade/ai_native_loop/hifi/AI Native 01 Start Research.dc.html` | `aa0a038fc537459f8216a5f16a0f64d533c085f0e9e214040466932a70fdd6f2` |
| `upgrade/ai_native_loop/hifi/AI Native 02 Write Indicator.dc.html` | `8b385488434cff95f8071be62bc156f50a31380b0b8e46c952db82845a42ad44` |
| `upgrade/ai_native_loop/hifi/AI Native 03 Refine Candidate.dc.html` | `0ee36ec58d7bce7e74de47f355100b1d86ed2f14b53e45b02c5d9b39776c4d9b` |
| `upgrade/ai_native_loop/hifi/AI Native 04 Verify with QuantBT.dc.html` | `acc5228a58bb736f177cefb60eea6f215851fc59806c16d042706994acfe42c7` |
| `upgrade/ai_native_loop/hifi/AI Native 05 Read Results.dc.html` | `898007c104d7c781e530850e2a44a4ab86111d6b336ea4388a4e8bfa3454d60d` |
| `upgrade/ai_native_loop/hifi/AI Native 06 Next Version.dc.html` | `a518667f8fb5c9c7af080ac6c4ad395ab45a2afa47ebca16ff25e9232c9cbd07` |
| `upgrade/ai_native_loop/hifi/index.html` | `b84cd07a5ebf3771f153c9a3c19c94ad7c6c7aab942a5449110fa2d9f0d26557` |
| `upgrade/ai_native_loop/hifi/support.js` | `8fe7df74405f3c55f49b7249c74ea1397e65d07dea2b1bd3b4a489bec2e28cbe` |
| `upgrade/ai_native_loop/implementation/scope/SCOPE_MANIFEST.yaml` | `930665335ee63b2632f7f1266de0ffb9dda12a467b44db9d47fe91e418cb5197` |
| `upgrade/ai_native_loop/implementation/scope/approved_hunks.json` | `b0a7002282a6d09df387e2c01c6a05e8a3f73aec70e405f7a85d04a4dd515c5c` |
| `upgrade/ai_native_loop/implementation/scope/scope_check.py` | `a576fc7c2e66513d3e5fb1d0a3dad724e1f213b975e55c271b0d51426af4c5c8` |
| `upgrade/ai_native_loop/implementation/scope/test_scope_check.py` | `5f30385863553a5de339f85ce764030dd8a88995e91bbdcdaf4459cbb76796a6` |

The six contextual section4 paths retain their existing pre-P7 B/P6 bytes;
do not overwrite them with the narrower T copies or reapprove their behavior.

| Preserved context path | B/P6 SHA256 |
|---|---|
| `packages/contracts/tooling/snapshot.py` | `0a0fdcfa34dfe6de110f22b475573b55538d69a3ebade368f122fa8ec0ff8fe1` |
| `packages/contracts/tooling/verify-generated.sh` | `cb54aa87e637071fc2857371bfaed7837647f90c35b651d5ab804a89507f2ead` |
| `scripts/research-loop-v11/p09-foundation.spec.ts` | `78d83f684d09b6f65d08f4a5a29a32b3e423035b91dc676ad497def1f3d77e1a` |
| `scripts/research-p23/w1-w2-read-receipt.mjs` | `17d458834cb63ceb0731032c7ab33fb9efe58f3bd0d24f4a9d812d85ab733bf5` |
| `services/portal-execution-edge-rs/contracts/n29-product-acceptance-v1/MANIFEST.sha256` | `c5e8c45ba37056673b37914047e50ff40cb56d83489dc88feb2c532dd4d5677e` |
| `services/portal-execution-edge-rs/contracts/n29-product-acceptance-v1/product-acceptance.v1.json` | `3375e8291646821d870e6fe5e754fe7c375ed470e1c0c419cb11a08c7221625c` |

## Single visual baseline and real comparison

Target: `apps/portal/frontend/e2e/visual.spec.ts-snapshots/command-center-operations-workstation-chromium-linux.png`.
Old SHA256 `b93d24a04b7e883ffe3fb4915157ba5b2d9c08c691cd033de86d91fa3c0a1cf1`.
Approved replacement SHA256 `1eed3a5e57424fa80613dbfa19794b85bde455a75efb70a57f723e124fc29cad`.
Exactly this existing candidate is copied; no screenshot update mode is used.
Full pinned-browser, fixture/non-provider comparison:131 PASS,0 failed,
0 skipped,0 flaky; build exit0, comparison exit0, exact owned cleanup PASS.
Private receipt `checks/approved-visual-retake/result.json`, SHA256
`ffd9c27557f8f653dc4f7b2bcc4e7f47f2e66472c4165dfcfa5a4f184f14a8ea`. Every archived render,
test, fixture and expected-image input is hash-bound and rechecked against B
at application and final C; this is not live backend or native evidence.
The earlier130/1 failure and unchanged pre-P7 reproduction remain preserved.

## Transferred residual and remaining phase gates

ANPI-P7-UI-02: long source-picker population remains Bobby UI debt.
F86 keyboard bypass is fixed/tested separately; do not label the unbounded
picker load tested or source-author closed. Follow-up must exercise realistic
large populations with bounded rendering and keyboard selection in B.
This disclosed transfer was part of owner checkpoint acceptance.

P7 remains open for actual T/R normal-hook receipts, clean exact C,
candidate-bound native quality/cost qualification after its separate allowance,
and final phase C4. Native requests0, compute0 and native allowance0 here.
The frozen review packet's old budget assertion is superseded by the explicit
source-sequence receipt:14 requests/USD14.15 is proposed, not granted.
No promotion, push, provider activation or new compute is authorized here.
