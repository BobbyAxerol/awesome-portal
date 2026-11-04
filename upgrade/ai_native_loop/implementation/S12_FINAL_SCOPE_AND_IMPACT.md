# S12 final scope and impact (A3 §3.3, §17)

```text
status:     CLOSED 2026-11-04 · range 7818d563..abb978ab plus the DX-480 docs commit · started 2026-11-03 on 9d618e51 (= primus-origin head then, verified by ls-remote on the server checkout); the closing-4 cell ran 74e99572
authority:  A3 (Bobby, 2026-11-03, sha256-16 d2392551b8c49c93) · DX-443 (owner split) · DX-444 (AP-01…04) · DX-446 (guard rows)
base:       7818d5631e0da37563bca5715fd46d40b66ef1de (approved base) · range reviewed: 7818d563..HEAD
guard:      scope/scope_check.py --patch on 7818d563..abb978ab: 1 724 rows, 15 FAIL (the 14 of DX-446 and migration 1723680000198, each named in §1); on 7818d563..9d618e51 at the start: 1 481 rows, 14 FAIL
counts:     every count here and in the summaries comes from tools/closing_manifest.py (DX-445)
```

One row per changed file outside `apps/control-api/src/ai-native/**`, `apps/portal/frontend/src/features/ai-native/**`, their tests and the
cell, and per hunk where a file carries more than one reason. A row names the requirement, the A3 authority, what behaves differently,
the contract version it touches, the regression that covers it and how to roll it back. The scope manifest carries the same rows, one
entry per path with its A3 code; nothing is added as a wildcard (A3 §3.3, §17.3).

## 1. Approved before A3, approval now Bobby's (AP-01…04, DX-444)

| AP | Paths (as in `scope/SCOPE_MANIFEST.yaml` and `approved_hunks.json`) | First recorded | Regression still owed (A3 §1.2) |
|---|---|---|---|
| AP-01 | `apps/portal/registry/registry.json`, `links.v1.json`, `README.md`, `fixtures/*.public.json`, `fixtures/summary.*.json` | DX-415 (Vuong 2026-11-01) | revision 8 backend pins (DX-417), n29, FE consumers |
| AP-02 | `apps/portal/frontend/src/app/PortalRoutes.tsx`, `Sidebar.tsx`, `PortalShell.test.tsx`, `src/portal/navigation.test.ts` | DX-415 | Execution V1/V2 highlight and routes, visual baselines |
| AP-03 | `apps/portal/frontend/src/research/**` R1–R5 hunks | DX-419 | reverse links with return context, legacy rows |
| AP-04 | `apps/portal/frontend/src/execution/execution.test.tsx` (one pin) | DX-419 | behaviour of revision 8, not a renamed number |

## 2. A3 changes of this round

| File / hunk | Requirement | Authority | Behaviour change | Contract | Regression | Rollback |
|---|---|---|---|---|---|---|
| `apps/control-api/migrations/1723680000198_ai-native-journey-descriptor-v6.sql` (+12/−0, A3-G) | B2, P29-R6 | A3 §3.2, DX-443 | Journey v6 registry row (append-only INSERT into research.journey_descriptor_registry, the v5 pattern) | — | journey v6 specs, upgrade.db spec | drop row 6; v5 stays |
| `apps/control-api/src/health/health.controller.ts` (+114/−13, A3-E) | C2 | A3 §3.2, DX-443 | readyz bounded (2 s, connection closed on deadline), dependency 503 body kept by the filter | — | health specs, health DB spec, ops_check | revert to unbounded probe |
| `apps/control-api/src/http-error.filter.ts` (+8/−0, A3-E) | C2 | A3 §3.2, DX-443 | readyz bounded (2 s, connection closed on deadline), dependency 503 body kept by the filter | — | health specs, health DB spec, ops_check | revert to unbounded probe |
| `apps/control-api/src/research/alpha-import.service.ts` (+56/−0, A3-B) | U-R3 | A3 §3.2, DX-443 | registered source read (stored bytes, double digest, 256 KiB) | — | registered-source unit + DB spec | route unused |
| `apps/control-api/src/research/dataset-bars.client.ts` (+138/−0, A3-A) | U-R5 | A3 §3.2, DX-443 | bounded dataset bar read over the permitted snapshot (research.dataset-bars.v1) | — | dataset-bars specs, Python 16, qe-a3a real specs | route unused; consumers fall back to typed absence |
| `apps/control-api/src/research/dataset-bars.contract.ts` (+102/−0, A3-A) | U-R5 | A3 §3.2, DX-443 | bounded dataset bar read over the permitted snapshot (research.dataset-bars.v1) | — | dataset-bars specs, Python 16, qe-a3a real specs | route unused; consumers fall back to typed absence |
| `apps/control-api/src/research/foundation.contract.ts` (+2/−2, A3-G) | B2, P29-R6 | A3 §3.2, DX-443 | Journey v6 with four ai-native cards; route keys | — | journey v5+v6 27, foundation 19 | serve v5 |
| `apps/control-api/src/research/foundation.service.ts` (+1/−1, A3-G) | B2, P29-R6 | A3 §3.2, DX-443 | Journey v6 with four ai-native cards; route keys | — | journey v5+v6 27, foundation 19 | serve v5 |
| `apps/control-api/src/research/journey.descriptor.v6.ts` (+55/−0, A3-G) | B2, P29-R6 | A3 §3.2, DX-443 | Journey v6 with four ai-native cards; route keys | — | journey v5+v6 27, foundation 19 | serve v5 |
| `apps/control-api/src/research/report.service.ts` (+50/−0, A3-B) | U-R2 | A3 §3.2, DX-443 | readStored: stored report or typed absence, no repair | — | read-stored unit + DB spec | agent read_report refused again |
| `apps/control-api/src/research/repository.ts` (+190/−0, A3-B,D) | U-R1, U-R3 | A3 §3.2, DX-443 | intent lookup under one lock (D); registered source join (B) | — | as above | as above |
| `apps/control-api/src/research/run-admission.service.ts` (+16/−3, A3-D) | U-R1, F41 | A3 §3.2, DX-443 | reconcile past preflight TTL; same key + other payload typed conflict; refusal receipt | — | reconcile spec 18, producer DB 7 | previous TTL-bound lookup |
| `apps/control-api/src/research/run-create.error.ts` (+3/−1, A3-D) | U-R1, F41 | A3 §3.2, DX-443 | reconcile past preflight TTL; same key + other payload typed conflict; refusal receipt | — | reconcile spec 18, producer DB 7 | previous TTL-bound lookup |
| `apps/control-api/src/research/run-create.service.ts` (+77/−3, A3-D) | U-R1, F41 | A3 §3.2, DX-443 | reconcile past preflight TTL; same key + other payload typed conflict; refusal receipt | — | reconcile spec 18, producer DB 7 | previous TTL-bound lookup |
| `apps/control-api/test/fixtures/a3f/cell-causal-inner.current-source-freeze.json` (+1/−0, A3-F) | §7.6 | A3 §3.2, DX-443 | cell bodies of Search/Freeze reads | — | a3f spec | — |
| `apps/control-api/test/fixtures/a3f/cell-causal-inner.current-source-search.json` (+1/−0, A3-F) | §7.6 | A3 §3.2, DX-443 | cell bodies of Search/Freeze reads | — | a3f spec | — |
| `apps/control-api/test/fixtures/a3f/cell-wfo-global.current-source-freeze.json` (+1/−0, A3-F) | §7.6 | A3 §3.2, DX-443 | cell bodies of Search/Freeze reads | — | a3f spec | — |
| `apps/control-api/test/fixtures/a3f/cell-wfo-global.current-source-search.json` (+1/−0, A3-F) | §7.6 | A3 §3.2, DX-443 | cell bodies of Search/Freeze reads | — | a3f spec | — |
| `apps/control-api/test/health-readiness-bounded.spec.ts` (+260/−0, A3-E) | C2 | A3 §3.2, DX-443 | readyz bounded (2 s, connection closed on deadline), dependency 503 body kept by the filter | — | health specs, health DB spec, ops_check | revert to unbounded probe |
| `apps/control-api/test/health-readiness.db.spec.ts` (+75/−0, A3-E) | C2 | A3 §3.2, DX-443 | readyz bounded (2 s, connection closed on deadline), dependency 503 body kept by the filter | — | health specs, health DB spec, ops_check | revert to unbounded probe |
| `apps/control-api/test/health.spec.ts` (+16/−6, A3-E) | C2 | A3 §3.2, DX-443 | readyz bounded (2 s, connection closed on deadline), dependency 503 body kept by the filter | — | health specs, health DB spec, ops_check | revert to unbounded probe |
| `apps/control-api/test/research-a3d-intent-lookup.db.spec.ts` (+179/−0, A3-D) | U-R1, F41 | A3 §3.2, DX-443 | reconcile past preflight TTL; same key + other payload typed conflict; refusal receipt | — | reconcile spec 18, producer DB 7 | previous TTL-bound lookup |
| `apps/control-api/test/research-alpha-registered-source.spec.ts` (+89/−0, A3-B) | U-R3 | A3 §3.2, DX-443 | registered source read (stored bytes, double digest, 256 KiB) | — | registered-source unit + DB spec | route unused |
| `apps/control-api/test/research-journey-v5.spec.ts` (+9/−6, A3-G) | B2, P29-R6 | A3 §3.2, DX-443 | Journey v6 with four ai-native cards; route keys | — | journey v5+v6 27, foundation 19 | serve v5 |
| `apps/control-api/test/research-journey-v6.spec.ts` (+103/−0, A3-G) | B2, P29-R6 | A3 §3.2, DX-443 | Journey v6 with four ai-native cards; route keys | — | journey v5+v6 27, foundation 19 | serve v5 |
| `apps/control-api/test/research-report-read-stored.spec.ts` (+115/−0, A3-B) | U-R2 | A3 §3.2, DX-443 | readStored: stored report or typed absence, no repair | — | read-stored unit + DB spec | agent read_report refused again |
| `apps/portal/backend/src/portal_api/api/routes_research_internal.py` (+23/−0, A3-A) | U-R5 | A3 §3.2, DX-443 | bounded dataset bar read over the permitted snapshot (research.dataset-bars.v1) | — | dataset-bars specs, Python 16, qe-a3a real specs | route unused; consumers fall back to typed absence |
| `apps/portal/backend/src/portal_api/services/research_dataset_bars.py` (+175/−0, A3-A) | U-R5 | A3 §3.2, DX-443 | bounded dataset bar read over the permitted snapshot (research.dataset-bars.v1) | — | dataset-bars specs, Python 16, qe-a3a real specs | route unused; consumers fall back to typed absence |
| `apps/portal/backend/tests/test_frontend_handoff.py` (+2/−1, A3-G) | DX-417, AP-01 | A3 §3.2, DX-443 | revision 8 pins checked against behaviour; rev 7 rebuilt byte-equal | — | Portal Python 130 | — |
| `apps/portal/backend/tests/test_portal_links_api.py` (+6/−2, A3-G) | DX-417, AP-01 | A3 §3.2, DX-443 | revision 8 pins checked against behaviour; rev 7 rebuilt byte-equal | — | Portal Python 130 | — |
| `apps/portal/backend/tests/test_portal_registry_api.py` (+5/−1, A3-G) | DX-417, AP-01 | A3 §3.2, DX-443 | revision 8 pins checked against behaviour; rev 7 rebuilt byte-equal | — | Portal Python 130 | — |
| `apps/portal/backend/tests/test_portal_registry_contract.py` (+39/−2, A3-G) | DX-417, AP-01 | A3 §3.2, DX-443 | revision 8 pins checked against behaviour; rev 7 rebuilt byte-equal | — | Portal Python 130 | — |
| `apps/portal/backend/tests/test_portal_registry_navigation_revision7.py` (+21/−3, A3-G) | DX-417, AP-01 | A3 §3.2, DX-443 | revision 8 pins checked against behaviour; rev 7 rebuilt byte-equal | — | Portal Python 130 | — |
| `apps/portal/backend/tests/test_portal_summary_service.py` (+3/−2, A3-G) | DX-417, AP-01 | A3 §3.2, DX-443 | revision 8 pins checked against behaviour; rev 7 rebuilt byte-equal | — | Portal Python 130 | — |
| `apps/portal/backend/tests/test_research_dataset_bars.py` (+235/−0, A3-A) | U-R5 | A3 §3.2, DX-443 | bounded dataset bar read over the permitted snapshot (research.dataset-bars.v1) | — | dataset-bars specs, Python 16, qe-a3a real specs | route unused; consumers fall back to typed absence |
| `apps/portal/frontend/src/app/CommandPalette.tsx` (+11/−1, A3-G) | B4, C5 | A3 §3.2, DX-443 | flag-aware entry; per-pane error boundary | — | FE app tests, qe-a3g-entry | entry always shown |
| `apps/portal/frontend/src/app/ModuleErrorBoundary.tsx` (+82/−0, A3-G) | B4, C5 | A3 §3.2, DX-443 | flag-aware entry; per-pane error boundary | — | FE app tests, qe-a3g-entry | entry always shown |
| `apps/portal/frontend/src/app/PortalShell.tsx` (+13/−1, A3-G) | B4, C5 | A3 §3.2, DX-443 | flag-aware entry; per-pane error boundary | — | FE app tests, qe-a3g-entry | entry always shown |
| `apps/portal/frontend/src/lib/portalState.ts` (+3/−1, A3-G) | §13.2 | A3 §3.2, DX-443 | Portal Map tooltip for data_mode NONE (one string) | — | FE portal tests | old string |
| `apps/portal/frontend/src/research/ExecuteRoute.tsx` (+14/−0, A3-G) | U-R7, §7.6 | A3 §3.2, DX-443 | entry hooks; Back to 05 with the run | — | FE tests, a3f return spec | link hidden |
| `apps/portal/frontend/src/research/JourneyMap.tsx` (+16/−8, A3-G) | B2, P29-R6 | A3 §3.2, DX-443 | Journey v6 with four ai-native cards; route keys | — | journey v5+v6 27, foundation 19 | serve v5 |
| `apps/portal/frontend/src/research/NewRun.tsx` (+9/−0, A3-G) | C3, §7.6 | A3 §3.2, DX-443 | registry pages read to the end (bounded 25 × 200); return context kept | — | newRun.c3 (202 versions) | first page only |
| `apps/portal/frontend/src/research/NewRunRoute.tsx` (+49/−6, A3-F) | C3, §7.6 | A3 §3.2, DX-443 | registry pages read to the end (bounded 25 × 200); return context kept | — | newRun.c3 (202 versions) | first page only |
| `apps/portal/frontend/src/research/RunLibrary.tsx` (+12/−0, A3-G) | B1, U-R7 | A3 §3.2, DX-443 | Open in AI Native for the session owner; native runs keep Discuss | — | FE run library tests, qe-a3g-entry | link hidden |
| `apps/portal/frontend/src/research/RunLibraryRoute.tsx` (+5/−0, A3-G) | B1, U-R7 | A3 §3.2, DX-443 | Open in AI Native for the session owner; native runs keep Discuss | — | FE run library tests, qe-a3g-entry | link hidden |
| `apps/portal/frontend/src/research/RunProgress.tsx` (+12/−1, A3-G) | U-R7, §7.6 | A3 §3.2, DX-443 | entry hooks; Back to 05 with the run | — | FE tests, a3f return spec | link hidden |
| `apps/portal/frontend/src/research/RunProgressRoute.tsx` (+6/−0, A3-F,G) | U-R7, §7.6 | A3 §3.2, DX-443 | entry hooks; Back to 05 with the run | — | FE tests, a3f return spec | link hidden |
| `apps/portal/frontend/src/research/alphaImportClient.ts` (+28/−1, A3-F) | C3, §7.6 | A3 §3.2, DX-443 | registry pages read to the end (bounded 25 × 200); return context kept | — | newRun.c3 (202 versions) | first page only |
| `apps/portal/frontend/src/research/evidenceCursor.a3g.test.tsx` (+67/−0, A3-G) | F35 | A3 §3.2, DX-443 | cursor writes only its own address | — | evidenceCursor.a3g test | previous cursor |
| `apps/portal/frontend/src/research/foundationRoutes.tsx` (+7/−0, A3-G) | B2, P29-R6 | A3 §3.2, DX-443 | Journey v6 with four ai-native cards; route keys | — | journey v5+v6 27, foundation 19 | serve v5 |
| `apps/portal/frontend/src/research/newRun.c3.test.tsx` (+194/−0, A3-F) | C3, §7.6 | A3 §3.2, DX-443 | registry pages read to the end (bounded 25 × 200); return context kept | — | newRun.c3 (202 versions) | first page only |
| `apps/portal/frontend/src/research/newRun.test.tsx` (+1/−1, A3-D) | C3, §7.6 | A3 §3.2, DX-443 | registry pages read to the end (bounded 25 × 200); return context kept | — | newRun.c3 (202 versions) | first page only |
| `apps/portal/frontend/src/research/runCreateClient.test.ts` (+7/−1, A3-D) | U-R1, F41 | A3 §3.2, DX-443 | reconcile past preflight TTL; same key + other payload typed conflict; refusal receipt | — | reconcile spec 18, producer DB 7 | previous TTL-bound lookup |
| `apps/portal/frontend/src/research/runCreateClient.ts` (+6/−0, A3-D) | U-R1, F41 | A3 §3.2, DX-443 | reconcile past preflight TTL; same key + other payload typed conflict; refusal receipt | — | reconcile spec 18, producer DB 7 | previous TTL-bound lookup |
| `apps/portal/frontend/src/research/runLibrary.rf06.test.tsx` (+3/−2, A3-G) | B1, U-R7 | A3 §3.2, DX-443 | Open in AI Native for the session owner; native runs keep Discuss | — | FE run library tests, qe-a3g-entry | link hidden |
| `apps/portal/frontend/src/research/screenRoutes.ts` (+29/−1, A3-G) | B2, P29-R6 | A3 §3.2, DX-443 | Journey v6 with four ai-native cards; route keys | — | journey v5+v6 27, foundation 19 | serve v5 |
| `apps/portal/frontend/src/research/workspaceRoutes.test.tsx` (+9/−3, A3-G) | AP-03 | A3 §3.2, DX-443 | expectations of the reverse links | — | FE research lane | — |
| `packages/contracts/fixtures/research-foundation.journey-v6.valid.json` (+479/−0, A3-G) | B2, P29-R6 | A3 §3.2, DX-443 | Journey v6 with four ai-native cards; route keys | — | journey v5+v6 27, foundation 19 | serve v5 |
| `packages/contracts/generated/research-run-create.d.ts` (+1/−1, A3-D) | U-R1, F41 | A3 §3.2, DX-443 | reconcile past preflight TTL; same key + other payload typed conflict; refusal receipt | — | reconcile spec 18, producer DB 7 | previous TTL-bound lookup |
| `packages/contracts/openapi/research-run-create.openapi.json` (+2/−1, A3-D) | U-R1, F41 | A3 §3.2, DX-443 | reconcile past preflight TTL; same key + other payload typed conflict; refusal receipt | — | reconcile spec 18, producer DB 7 | previous TTL-bound lookup |
| `packages/contracts/test/research-foundation.spec.ts` (+13/−2, A3-G) | B2, P29-R6 | A3 §3.2, DX-443 | Journey v6 with four ai-native cards; route keys | — | journey v5+v6 27, foundation 19 | serve v5 |

| `scripts/execution-n29-product-acceptance.py` (+6/−2, lead) | DX-417, AP-01 | A3 §12.3, DX-443; Vuong chat 2026-11-03 | the exact registry pin moves 7 → 8 (never `>= 7`); every other check unchanged | n29 pack v1 | n29 PASS on revision 8 (`RELEASE_CANDIDATE_READY`, product NO_GO as before) | pin 7, pack back |
| `services/portal-execution-edge-rs/contracts/n29-product-acceptance-v1/product-acceptance.v1.json`, `MANIFEST.sha256` (lead) | DX-417, AP-01 | as above | accepted `registry_revision` 8 and the two registry evidence digests, written by the script's own `--refresh-evidence --write` | n29 pack v1 | as above | as above |
| `scripts/research-loop-v11/p09-foundation.spec.ts`, `scripts/research-p23/w1-w2-read-receipt.mjs` (lead) | B2 | as above | the served Journey is revision 6 (`291b1e13…`); revision 5 stays immutable | journey v1 | p09 spec on the DB lane | pin 5 |

| `apps/control-api/test/research-preview-upgrade.spec.ts` (+1/−1, lead) | B2 | A3 §3.2, DX-443 | the upgrade chain expects Journey revisions 1–6 | journey v1 | the spec on the DB lane | expect 1–5 |
| `apps/control-api/src/research/compute-occupancy.ts` (+209/−0 vs 7818d563, W2A) | U-R4 | A3 §3.2, DX-457 | one compute occupancy for AI analysis and manual QuantBT (2 units per workspace, bounded place for a refused HEAVY create) | — | DB occupancy spec 6, AN 1 745 | drop the shared read; per-side limits as before |
| `apps/control-api/src/research/evidence.contract.ts` (+52/−0 vs 7818d563, W2B) | F10b | A3 §3.2, DX-457 | `execution_refusals` published from the engine diagnostics; optional Hub `core.execution_refusals` | — | Python 3, control-api 18, FE 3 | field omitted; older Hub bodies unchanged |
| `apps/control-api/src/research/evidence.service.ts` (+23/−0 vs 7818d563, W2B) | F10b | A3 §3.2, DX-457 | `execution_refusals` published from the engine diagnostics; optional Hub `core.execution_refusals` | — | Python 3, control-api 18, FE 3 | field omitted; older Hub bodies unchanged |
| `apps/control-api/src/research/progress.contract.ts` (+3/−0 vs 7818d563, W2B) | F10b | A3 §3.2, DX-457 | `execution_refusals` published from the engine diagnostics; optional Hub `core.execution_refusals` | — | Python 3, control-api 18, FE 3 | field omitted; older Hub bodies unchanged |
| `apps/control-api/test/research-a3w2b-execution-refusals.spec.ts` (+123/−0 vs 7818d563, W2B) | F10b | A3 §3.2, DX-457 | `execution_refusals` published from the engine diagnostics; optional Hub `core.execution_refusals` | — | Python 3, control-api 18, FE 3 | field omitted; older Hub bodies unchanged |
| `apps/control-api/test/research-a3w2b-restart.db.spec.ts` (+333/−0 vs 7818d563, W2B) | F12 | A3 §3.2, DX-457 | receipt post and start acknowledgement retry within 45 s; no retry on an HTTP answer | — | Python 16, restart DB spec 2 | worker gives up as before |
| `apps/control-api/test/research-w2c-library-read-agreement.db.spec.ts` (+143/−0 vs 7818d563, W2C) | F20 | A3 §3.2, DX-457 | DB spec of list/read agreement (no product change) | — | 5/5 | — |
| `apps/portal/backend/src/portal_api/services/research_progress_relay.py` (+13/−2 vs 7818d563, W2B) | F12 | A3 §3.2, DX-457 | receipt post and start acknowledgement retry within 45 s; no retry on an HTTP answer | — | Python 16, restart DB spec 2 | worker gives up as before |
| `apps/portal/backend/src/portal_api/services/research_retained_receipt.py` (+47/−1 vs 7818d563, W2B) | F12 | A3 §3.2, DX-457 | receipt post and start acknowledgement retry within 45 s; no retry on an HTTP answer | — | Python 16, restart DB spec 2 | worker gives up as before |
| `apps/portal/backend/src/portal_api/workers/durable_worker.py` (+27/−4 vs 7818d563, W2B) | F12 | A3 §3.2, DX-457 | receipt post and start acknowledgement retry within 45 s; no retry on an HTTP answer | — | Python 16, restart DB spec 2 | worker gives up as before |
| `apps/portal/backend/src/portal_api/workers/research_child.py` (+44/−0 vs 7818d563, W2B) | F10b | A3 §3.2, DX-457 | `execution_refusals` published from the engine diagnostics; optional Hub `core.execution_refusals` | — | Python 3, control-api 18, FE 3 | field omitted; older Hub bodies unchanged |
| `apps/portal/backend/tests/test_a3w2b_f10b_execution_refusals.py` (+134/−0 vs 7818d563, W2B) | F10b | A3 §3.2, DX-457 | `execution_refusals` published from the engine diagnostics; optional Hub `core.execution_refusals` | — | Python 3, control-api 18, FE 3 | field omitted; older Hub bodies unchanged |
| `apps/portal/backend/tests/test_a3w2b_f12_worker_retry.py` (+293/−0 vs 7818d563, W2B) | F12 | A3 §3.2, DX-457 | receipt post and start acknowledgement retry within 45 s; no retry on an HTTP answer | — | Python 16, restart DB spec 2 | worker gives up as before |
| `apps/portal/frontend/src/research/EvidenceFlowRoute.tsx` (+52/−2 vs 7818d563, W2C) | F48 | A3 §3.2, DX-457 | cited metric line | — | FE tests | A3-G line |
| `apps/portal/frontend/src/research/NewRunRoute.tsx` (+115/−22 vs 7818d563, W2D) | §7.1, §7.6 | A3 §3.2, DX-457 | one prefill order; protocol from 05; walk-forward span derived or asked | — | New Run 77/77 (Linux) | A3-F prefill |
| `apps/portal/frontend/src/research/citedMetric.tsx` (+95/−0 vs 7818d563, W2C) | F48 | A3 §3.2, DX-457 | the Hub focuses the cited metric tile; typed fallback | — | FE tests | Hub opens at head |
| `apps/portal/frontend/src/research/citedMetric.w2c.test.tsx` (+103/−0 vs 7818d563, W2C) | F48 | A3 §3.2, DX-457 | the Hub focuses the cited metric tile; typed fallback | — | FE tests | Hub opens at head |
| `apps/portal/frontend/src/research/newRun.w2d.test.tsx` (+193/−0 vs 7818d563, W2D) | §7.1, §7.6 | A3 §3.2, DX-457 | one prefill order; protocol from 05; walk-forward span derived or asked | — | New Run 77/77 (Linux) | A3-F prefill |
| `apps/portal/frontend/src/research/newRunPrefill.ts` (+118/−0 vs 7818d563, W2D) | §7.1, §7.6 | A3 §3.2, DX-457 | one prefill order; protocol from 05; walk-forward span derived or asked | — | New Run 77/77 (Linux) | A3-F prefill |
| `packages/contracts/contracts-snapshot.json` (+181/−6 vs 7818d563, lead) | DX-298 | A3 §3.2, DX-457 | wave-2 contract digests; two TRACKED benchmark entries | — | snapshot --check 662 | — |
| `packages/contracts/generated/research-evidence.d.ts` (+36/−0 vs 7818d563, W2B) | F10b | A3 §3.2, DX-457 | `execution_refusals` published from the engine diagnostics; optional Hub `core.execution_refusals` | — | Python 3, control-api 18, FE 3 | field omitted; older Hub bodies unchanged |
| `packages/contracts/openapi/research-evidence.openapi.json` (+2/−1 vs 7818d563, W2B) | F10b | A3 §3.2, DX-457 | `execution_refusals` published from the engine diagnostics; optional Hub `core.execution_refusals` | — | Python 3, control-api 18, FE 3 | field omitted; older Hub bodies unchanged |
| `apps/portal/frontend/src/research/LineageRoute.tsx` (+12/−2 vs 26b2b994, W3) | Lineage's selected attempt opens 05 through the Library's entry component | A3 §3.2, DX-465…469, QF-05-14 | W3 | — | FE Lineage tests | drop the entry; Lineage links to 06 as before |
| `apps/portal/frontend/src/research/LineageDetail.tsx` (+11/−0 vs 26b2b994, W3) | attempt row carries the entry | A3 §3.2, DX-465…469, QF-05-14 | W3 | — | FE Lineage tests | as above |
| `apps/portal/frontend/src/research/lineageEntry.w3a.test.tsx` (+103/−0 vs 26b2b994, W3) | new test | A3 §3.2, DX-465…469, QF-05-14 | W3 | — | — | delete |
| `apps/portal/frontend/src/research/lineageDetail.test.tsx` (+4/−0 vs 26b2b994, W3) | fetch stub answers the availability read | A3 §3.2, DX-465…469, QF-05-14 | W3 | — | — | revert |
| `apps/portal/frontend/src/research/lineageDetail.w6b.test.tsx` (+2/−0 vs 26b2b994, W3) | fetch stub answers the availability read | A3 §3.2, DX-465…469, QF-05-14 | W3 | — | — | revert |
| `apps/control-api/src/config.ts` (+15/−0 vs 26b2b994, W3) | two TEST_ADAPTER-only keys, boot-refused outside TEST_ADAPTER, default off | A3 §3.2, DX-465…469, QF-SH-32, QF-SH-33/34 | W3 | — | control-api config + W3B specs | keys unset = before |
| `upgrade/ai_native_loop/implementation/cell/compose.ai-native-cell.yaml` (+4/−0 vs 26b2b994, W3) | cell passes the two keys through | A3 §3.2, DX-465…469, QF-SH-32, QF-SH-33/34 | W3 | — | cell boot | keys empty = before |
Scope manifest: every path above has one `additive_wiring` entry with its A3 code (approver BOBBY, approval
`BOBBY-2026-11-03-A3`, the measured deletion count as cap); Vuong approved the manifest edit in chat on 2026-11-03 after the
classifier stopped the lead's first attempt. No wildcard. Guard with `--patch` on the pushed head: 1 638 rows, 15 FAIL (the 14 of DX-446 and the one below). `1723680000198` also breaks `migration_rules` (an append-only INSERT into
`research.journey_descriptor_registry`); it stays a named exception for Bobby, like Bobby's own v5 migration `1723680000092`.

Wave 2 (DX-457…462): the rows above marked W2A…W2E and lead have one manifest entry each (19 new entries, approval
BOBBY-2026-11-03-A3), and three caps were raised to the measured deletions: NewRunRoute 6→22, EvidenceFlowRoute 1→2,
contracts-snapshot 4→6. Vuong approved this second manifest batch in chat on 2026-11-03 after the classifier stopped the
first attempt. Guard on the wave-2 tree: 1 692 rows, 15 FAIL (the DX-446 fourteen plus migration 198).

Wave 3E (DX-473…476) and the second closing triage (DX-471/472) touch AI Native files, the cell folder and one
wired line pair in `durable_worker.py` (additive inside its wave-2 entry, 0 deletions after 1a25ad5b); no new manifest
entry. Guard on 1a25ad5b: 1 714 rows, 15 FAIL.

Closing-3 triage (DX-478) changed two AI Native product files with failing-first tests — `screens/RefineCandidate.tsx` (Test parity offered while the chart shows the head's target) and `ai-native/authoring/authoring.controller.ts` (`GET previews/:previewId` accepts the `vt_` ids of parity / E2 previews) — plus real specs, the walk spec and the burst classifier; no manifest entry. Guard on 74e99572: 1 722 rows, 15 FAIL. Closing 4 on 74e99572 is the closing `CLOSING_MANIFEST.json` pins (DX-479).

## 3. Not changed, and why

| Item | Reason |
|---|---|
| `upgrade/backend/bar05/m0-freeze-manifest.json` | `upgrade/**` docs of another owner; the `links_sidecar` drift is reported with the exact diff |
| QuantBT engine, accounting, WFO maths, Delta kernel, Execution trading, `ai-native/bridge/**` | excluded by A3 §3.2, §14.1, §17.4 |
