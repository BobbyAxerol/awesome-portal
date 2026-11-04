# RAG_COVERAGE_REPORT · AI Native Loop ANX-02 (generated view)

```text
status:            PROPOSED · generated view of the manifest; do not edit by hand
status_detail:     PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22) · S11-C1 0.4.0 (2026-10-25): rebuilt from the contract snapshot at 4fd147ee with --keep-evaluation-cases (0 field rows changed: the research contracts are unchanged since 7818d563); adds retrieval_coverage, the code registry of apps/control-api/src/ai-native/context/rag-coverage.ts
source_commit:     4fd147ee9be620765a613711f5c589aadc777155 (origin/docs/research-loop-plan)
mapping_version:   0.4.0
schema_version:    ai_native.rag_field_manifest.v1
manifest:          quantbt_rag_field_manifest.json · sha256-16 b433b431840dbc9c · 12651 lines
manifest_by:       tmp/ai-native-impl/tools/build_manifest.py (python3 -I, stdlib only) at 0.2.0; 0.3.0 adds evaluation_cases (S2-D1, DX-73, 2026-10-22), re-emitted with --keep-evaluation-cases
generator:         tools/gen_coverage_report.py (python3 -I, stdlib only, deterministic)
registry:          rag-coverage.v1.json · sha256-16 cd095a52afff5270 · field_set_digest sha256:caed3d691dafc27dd166f3e4f6737f0380f56b3e27d529a5d295426f0bca2001 (S11-E1, F5-07: tool map, typed states and group tools from code)
authority:         V11 §12.6 · §12.7 · §12.8 · §12.12 · §17.6 ; S2_COMMON.md DX-69…DX-76 ; QUANTBT_RAG_DATA_COVERAGE.md §3 §4 §5
runtime:           NOT_RUN · no tool was called and no runtime receipt exists; every count is a catalog count
```

Three coverage levels of V11 §12.6 are kept apart: this report is the catalog level plus the evaluation plan. Retrieval coverage and prompt coverage exist only per real receipt, so their columns read `NOT_RUN`.

## 1. Denominator

```text
contracts 23
component_schemas 834 reached 717 request_only 26 parameter_only 12 unreferenced 79
schema_paths 12370 api 12313 artifact 57
classified 12370 100.0%
states READY_STRUCTURED 9622 READY_ARTIFACT_READER 57 PUBLISHED_BUT_SEMANTICS_PENDING 2690 NOT_PUBLISHED_IN_SCOPE 8 DEPRECATED 1 POLICY_EXCLUDED 0
placeholders 8
strict_rule_pending_api 11761
unresolved_items 146 (external_refs 13)
metric_vocabulary 19
```

12370 of 12370 inventoried schema paths carry a consumer state. This is not a completeness claim: 8 placeholder rows name families the baseline does not publish, 2690 published paths still wait for semantics and 13 external refs stay unexpanded.

## 2. Fields per consumer state per group

| group | fields | RS | RAR | PSP | NPIS | DEP | PE | classified | typed-absence rule |
|---|---|---|---|---|---|---|---|---|---|
| alpha_source_version | 12 | 4 | 2 | 5 | 1 | 0 | 0 | 100.0% | 0 |
| runtime_capabilities | 1032 | 681 | 0 | 351 | 0 | 0 | 0 | 100.0% | 104 |
| data_requested_spec | 300 | 234 | 1 | 65 | 0 | 0 | 0 | 100.0% | 118 |
| run_library_progress | 964 | 784 | 0 | 180 | 0 | 0 | 0 | 100.0% | 360 |
| evidence_claims | 2800 | 2260 | 1 | 536 | 3 | 0 | 0 | 100.0% | 1445 |
| split_folds | 647 | 506 | 8 | 132 | 0 | 1 | 0 | 100.0% | 247 |
| search_trials | 1090 | 820 | 6 | 264 | 0 | 0 | 0 | 100.0% | 486 |
| freeze_selection | 870 | 658 | 16 | 196 | 0 | 0 | 0 | 100.0% | 337 |
| execution_replay_native | 1380 | 1008 | 2 | 368 | 2 | 0 | 0 | 100.0% | 413 |
| series_episodes | 273 | 176 | 8 | 87 | 2 | 0 | 0 | 100.0% | 40 |
| compare_lineage | 1159 | 987 | 0 | 172 | 0 | 0 | 0 | 100.0% | 591 |
| reports_artifacts_metadata | 1851 | 1504 | 13 | 334 | 0 | 0 | 0 | 100.0% | 824 |
| **total** | 12378 | 9622 | 57 | 2690 | 8 | 1 | 0 | 100.0% | 4965 |

`typed-absence rule` counts rows whose `availability_rule` names a sibling state that carries the absence (DETERMINISTIC cases assert this, HF-V11-05/07).

## 3. Read path per group

| group | tool(s) | reader_operation present | no reader (gap) | read | mixed | command only | artifact only | reachable by a tool |
|---|---|---|---|---|---|---|---|---|
| alpha_source_version | `research.read_alpha`, `draft.read` | 11 | 1 | 1 | 4 | 4 | 2 | 5 (41.7%) |
| runtime_capabilities | `research.read_capabilities` | 1032 | 0 | 623 | 353 | 56 | 0 | 415 (40.2%) |
| data_requested_spec | `research.read_run_spec` | 300 | 0 | 236 | 12 | 51 | 1 | 11 (3.7%) |
| run_library_progress | `research.list_runs`, `research.read_run_progress`, `research.search_lexical` | 964 | 0 | 933 | 4 | 27 | 0 | 246 (25.5%) |
| evidence_claims | `research.read_evidence`, `research.read_evidence_bundle` | 2797 | 3 | 2789 | 7 | 0 | 1 | 2796 (99.9%) |
| split_folds | `research.read_split` | 647 | 0 | 639 | 0 | 0 | 8 | 639 (98.8%) |
| search_trials | `research.read_search` | 1090 | 0 | 1084 | 0 | 0 | 6 | 1084 (99.4%) |
| freeze_selection | `research.read_freeze` | 870 | 0 | 732 | 4 | 118 | 16 | 736 (84.6%) |
| execution_replay_native | `research.read_replay` | 1378 | 2 | 1376 | 0 | 0 | 2 | 1376 (99.7%) |
| series_episodes | `research.read_series` | 271 | 2 | 263 | 0 | 0 | 8 | 263 (96.3%) |
| compare_lineage | `research.read_compare`, `research.read_lineage` | 1159 | 0 | 1159 | 0 | 0 | 0 | 1159 (100.0%) |
| reports_artifacts_metadata | `research.read_release_candidate` | 1851 | 0 | 1517 | 314 | 7 | 13 | 1583 (85.5%) |

Groups without any field reachable by a tool: none (a group whose operations are all typed PROTECTED_PRODUCER or COMMAND_NOT_A_READ reads 0 here; section 3.1 names each state). Groups without a tool in the registry: none. `research.search_lexical` reads a derived per-workspace index (DX-71), not an upstream operation.

### 3.1 Upstream operations and the tool or typed state of each (code registry)

| operation | fields | groups | tool or typed state |
|---|---|---|---|
| `ARTIFACT_READER:candidates` | 5 | freeze_selection | NO_CONSUMER_ROUTE (GAP-A2-03) |
| `ARTIFACT_READER:document:current_source_summary` | 1 | reports_artifacts_metadata | NO_CONSUMER_ROUTE (GAP-A2-03) |
| `ARTIFACT_READER:document:run_receipt` | 1 | reports_artifacts_metadata | NO_CONSUMER_ROUTE (GAP-A2-03) |
| `ARTIFACT_READER:document:source_account_contract` | 1 | execution_replay_native | NO_CONSUMER_ROUTE (GAP-A2-03) |
| `ARTIFACT_READER:document:source_config` | 1 | data_requested_spec | NO_CONSUMER_ROUTE (GAP-A2-03) |
| `ARTIFACT_READER:document:source_contract` | 1 | alpha_source_version | NO_CONSUMER_ROUTE (GAP-A2-03) |
| `ARTIFACT_READER:document:source_coverage` | 7 | reports_artifacts_metadata | NO_CONSUMER_ROUTE (GAP-A2-03) |
| `ARTIFACT_READER:document:source_manifest` | 1 | reports_artifacts_metadata | NO_CONSUMER_ROUTE (GAP-A2-03) |
| `ARTIFACT_READER:document:source_metrics` | 1 | evidence_claims | NO_CONSUMER_ROUTE (GAP-A2-03) |
| `ARTIFACT_READER:document:source_selected_fold_metrics` | 1 | split_folds | NO_CONSUMER_ROUTE (GAP-A2-03) |
| `ARTIFACT_READER:document:source_strategy` | 1 | alpha_source_version | NO_CONSUMER_ROUTE (GAP-A2-03) |
| `ARTIFACT_READER:document:whatif_results` | 1 | freeze_selection | NO_CONSUMER_ROUTE (GAP-A2-03) |
| `ARTIFACT_READER:folds` | 7 | split_folds | NO_CONSUMER_ROUTE (GAP-A2-03) |
| `ARTIFACT_READER:observations` | 9 | execution_replay_native, series_episodes | NO_CONSUMER_ROUTE (GAP-A2-03) |
| `ARTIFACT_READER:run_receipt` | 3 | reports_artifacts_metadata | NO_CONSUMER_ROUTE (GAP-A2-03) |
| `ARTIFACT_READER:selection` | 6 | freeze_selection | NO_CONSUMER_ROUTE (GAP-A2-03) |
| `ARTIFACT_READER:trials` | 6 | search_trials | NO_CONSUMER_ROUTE (GAP-A2-03) |
| `ARTIFACT_READER:whatif_results` | 4 | freeze_selection | NO_CONSUMER_ROUTE (GAP-A2-03) |
| `researchAlphaActivateV1` | 5 | alpha_source_version | COMMAND_NOT_A_READ (S2 never list) |
| `researchAlphaImportGatesV1` | 5 | alpha_source_version | COMMAND_NOT_A_READ (S2 never list (BR-52)) |
| `researchAlphaImportParseV1` | 5 | alpha_source_version | COMMAND_NOT_A_READ (S2 never list (BR-52)) |
| `researchAlphaImportRegisterV1` | 5 | alpha_source_version | COMMAND_NOT_A_READ (S2 never list) |
| `researchAlphaRegistryListV1` | 5 | alpha_source_version | `research.read_alpha` |
| `researchAlphaVersionPublicationGetV1` | 101 | reports_artifacts_metadata | PROTECTED_PRODUCER (release-candidate-publication.service takes a Portal user) |
| `researchAttemptLineageGetV1` | 299 | compare_lineage | `research.read_lineage` |
| `researchChildAuditCompanionGetV1` | 69 | execution_replay_native | `research.read_replay` |
| `researchCompareGetV1` | 548 | compare_lineage | `research.read_compare` |
| `researchCurrentSourceEvidenceGetV1` | 1238 | evidence_claims | `research.read_evidence_bundle` |
| `researchCurrentSourceEvidenceSeriesGetV1` | 221 | evidence_claims, series_episodes | `research.read_series` |
| `researchCurrentSourceFreezeGetV1` | 436 | evidence_claims, freeze_selection | `research.read_freeze` |
| `researchCurrentSourceReplayChildAuditGetV1` | 203 | evidence_claims, execution_replay_native | `research.read_replay` |
| `researchCurrentSourceReplayGetV1` | 564 | evidence_claims, execution_replay_native | `research.read_replay` |
| `researchCurrentSourceReplayTransitionsGetV1` | 199 | evidence_claims, execution_replay_native | `research.read_replay` |
| `researchCurrentSourceSearchGetV1` | 781 | evidence_claims, search_trials | `research.read_search` |
| `researchCurrentSourceSplitGetV1` | 430 | evidence_claims, split_folds | `research.read_split` |
| `researchCurrentSourceWhatIfEvaluatePostV1` | 19 | evidence_claims, freeze_selection | COMMAND_NOT_A_READ (S2 never list (a what-if evaluation computes; readers never ask)) |
| `researchDatasetBarMetadataGetV1` | 36 | data_requested_spec | PROTECTED_PRODUCER (dataset-index.client: an HTTP proxy, no in-process service (BR-64)) |
| `researchDatasetCatalogGetV1` | 43 | data_requested_spec, runtime_capabilities | PROTECTED_PRODUCER (dataset-catalog.client: an HTTP proxy, no in-process service (BR-64)) |
| `researchDatasetCatalogGetV2` | 111 | data_requested_spec | PROTECTED_PRODUCER (dataset-index.client: an HTTP proxy, no in-process service (BR-64)) |
| `researchDatasetSymbolsGetV1` | 83 | data_requested_spec | PROTECTED_PRODUCER (dataset-index.client: an HTTP proxy, no in-process service (BR-64)) |
| `researchDeclarationEstimatePostV1` | 63 | data_requested_spec | PROTECTED_PRODUCER (dataset-index.client: an HTTP proxy, no in-process service (BR-64)) |
| `researchEngineAtlasGetV1` | 366 | runtime_capabilities | `research.read_capabilities` · PROTECTED_PRODUCER (BR-20: research.read_capabilities reads foundation.atlas as the person and hands a summary; route, mode and claim facts are not handed) |
| `researchEvidenceHubGetV1` | 1159 | evidence_claims | `research.read_evidence`, `research.read_evidence_bundle` |
| `researchEvidenceSeriesGetV1` | 29 | evidence_claims, series_episodes | `research.read_series` |
| `researchFixedReplayObservationsGetV1` | 59 | execution_replay_native | `research.read_replay` |
| `researchFreezeDetailGetV1` | 307 | freeze_selection | `research.read_freeze` |
| `researchFreezeVerifyPostV1` | 110 | freeze_selection | COMMAND_NOT_A_READ (S2 never list) |
| `researchJourneyGetV1` | 53 | runtime_capabilities | `research.read_capabilities` |
| `researchLinkedFinalAuditCreateV1` | 40 | reports_artifacts_metadata | COMMAND_NOT_A_READ (S2 never list) |
| `researchLinkedFinalAuditGetV1` | 40 | reports_artifacts_metadata | PROTECTED_PRODUCER (BR-20: final_audit.read needs a Portal user) |
| `researchNativeExecutionRecordsGetV1` | 399 | evidence_claims | `research.read_replay` |
| `researchP04DeltaBindingInstallV1` | 11 | run_library_progress, runtime_capabilities | COMMAND_NOT_A_READ (S2 never list) |
| `researchPreflightCreateV1` | 340 | runtime_capabilities | COMMAND_NOT_A_READ (S2 never list) |
| `researchPreflightGetV1` | 340 | runtime_capabilities | PROTECTED_PRODUCER (preflight.service takes a Portal user (BR-64)) |
| `researchProgressCancelV1` | 8 | run_library_progress | COMMAND_NOT_A_READ (S2 never list) |
| `researchProgressConsoleGetV1` | 17 | run_library_progress | `research.read_run_progress` |
| `researchProgressGetV1` | 265 | run_library_progress | PROTECTED_PRODUCER (BR-20: progress.read needs a Portal user; the console and sparkline are read) |
| `researchProgressStreamV1` | 695 | run_library_progress | PROTECTED_PRODUCER (SSE of progress.service (Portal user); no in-process stream entry) |
| `researchReleaseCandidateComposeGetV1` | 161 | reports_artifacts_metadata | `research.read_release_candidate` |
| `researchReleaseCandidateDraftPatchV1` | 161 | reports_artifacts_metadata | COMMAND_NOT_A_READ (S2 never list) |
| `researchReleaseCandidateLocalSealCreateV1` | 11 | reports_artifacts_metadata | COMMAND_NOT_A_READ (S2 never list) |
| `researchReleaseCandidatePackGetV1` | 76 | reports_artifacts_metadata | `research.read_release_candidate` |
| `researchReleaseCandidatePublicationGetV1` | 95 | reports_artifacts_metadata | PROTECTED_PRODUCER (release-candidate-publication.service takes a Portal user) |
| `researchReleaseCandidatePublishV1` | 95 | reports_artifacts_metadata | COMMAND_NOT_A_READ (S2 never list) |
| `researchReplayDetailGetV1` | 303 | execution_replay_native | `research.read_replay` |
| `researchReportDetailGetV1` | 1350 | reports_artifacts_metadata | `research.read_report` · PROTECTED_PRODUCER (BR-21: ResearchReportService.read may repair a missing WFO report (a write); research.read_report answers REPORT_READ_HAS_SIDE_EFFECT until a side-effect-free readStored exists) |
| `researchReportExportCreateV1` | 18 | reports_artifacts_metadata | COMMAND_NOT_A_READ (S2 never list) |
| `researchReportExportDownloadGetV1` | 6 | reports_artifacts_metadata | PROTECTED_PRODUCER (binary export of a user command; no reader) |
| `researchReportExportStatusGetV1` | 18 | reports_artifacts_metadata | PROTECTED_PRODUCER (follows researchReportExportCreateV1, a user command readers never call) |
| `researchRunCreateV1` | 23 | run_library_progress | COMMAND_NOT_A_READ (runs are created only through plan, approval and admission) |
| `researchRunLibraryListV1` | 229 | run_library_progress | `research.list_runs` |
| `researchRunLibrarySparklineV1` | 28 | run_library_progress, series_episodes | `research.read_run_progress` |
| `researchRunRequestedSpecGetV1` | 15 | data_requested_spec, run_library_progress | `research.read_run_spec` |
| `researchRunSetupOptionsGetV1` | 197 | runtime_capabilities | PROTECTED_PRODUCER (BR-65: controller-private composition in run-setup.controller) |
| `researchRunVersionOptionsGetV1` | 37 | runtime_capabilities | PROTECTED_PRODUCER (BR-65: controller-private composition in run-setup.controller) |
| `researchRunWindowSuggestionPostV1` | 62 | runtime_capabilities | PROTECTED_PRODUCER (BR-65: controller-private composition in run-setup.controller) |
| `researchSearchDetailGetV1` | 310 | search_trials | `research.read_search` |
| `researchSplitDetailGetV1` | 216 | split_folds | `research.read_split` |
| `researchWindowAnalyticsGetV1` | 399 | evidence_claims | `research.read_replay` |
| `researchWindowCompareGetV1` | 312 | compare_lineage | `research.read_replay` |
| `researchWindowObservationsGetV1` | 399 | evidence_claims | `research.read_replay` |

0 read operations have neither a tool nor a typed state. Operations without a tool, by typed state: COMMAND_NOT_A_READ 15, PROTECTED_PRODUCER 16. A tool that names a PROTECTED_PRODUCER operation answers NOT_AVAILABLE_IN_PROCESS (BR-20).

## 4. Gap owners

| gap | owner | category | rule or row | fields | per group |
|---|---|---|---|---|---|
| GAP-A2-01 | Q | Q_UPSTREAM_REQUEST | consumer_state PUBLISHED_BUT_SEMANTICS_PENDING | 2690 | alpha_source_version 5; runtime_capabilities 351; data_requested_spec 65; run_library_progress 180; evidence_claims 536; split_folds 132; search_trials 264; freeze_selection 196; execution_replay_native 368; series_episodes 87; compare_lineage 172; reports_artifacts_metadata 334 |
| GAP-A2-02 | T | T_IN_SCOPE | body or path below an unexpanded external $ref | 5 | alpha_source_version 5 |
| GAP-A2-03 | Q | Q_UPSTREAM_REQUEST | operation_kind artifact_internal (no consumer reader route) | 57 | alpha_source_version 2; data_requested_spec 1; evidence_claims 1; split_folds 8; search_trials 6; freeze_selection 16; execution_replay_native 2; series_episodes 8; reports_artifacts_metadata 13 |
| GAP-A2-05 | T | T_IN_SCOPE | group_basis [SUY RA] | 1586 | runtime_capabilities 330; data_requested_spec 257; run_library_progress 23; evidence_claims 399; execution_replay_native 128; compare_lineage 312; reports_artifacts_metadata 137 |
| GAP-A2-10 | T | T_IN_SCOPE | consumer_state DEPRECATED | 1 | split_folds 1 |
| GAP-A2-11 | T | T_IN_SCOPE | union_types with more than one non-null type | 43 | runtime_capabilities 3; data_requested_spec 4; run_library_progress 8; evidence_claims 11; split_folds 13; search_trials 2; freeze_selection 1; execution_replay_native 1 |
| GAP-A2-13 | T | T_IN_SCOPE | operation_kind command (cannot be re-read) | 263 | alpha_source_version 4; runtime_capabilities 56; data_requested_spec 51; run_library_progress 27; freeze_selection 118; reports_artifacts_metadata 7 |
| GAP-A2-09 | Q | Q_UPSTREAM_REQUEST | placeholder `alpha_source_version.authorized_source_bytes_read.NOT_PUBLISHED` | 1 | alpha_source_version |
| GAP-A2-08 | Q | Q_UPSTREAM_REQUEST | placeholder `evidence_claims.benchmark_return.NOT_PUBLISHED` | 1 | evidence_claims |
| GAP-A2-08 | Q | Q_UPSTREAM_REQUEST | placeholder `evidence_claims.funding_total.NOT_PUBLISHED` | 1 | evidence_claims |
| GAP-A2-08 | Q | Q_UPSTREAM_REQUEST | placeholder `evidence_claims.oos_sharpe_decay.NOT_PUBLISHED` | 1 | evidence_claims |
| GAP-A2-07 | Q | Q_UPSTREAM_REQUEST | placeholder `execution_replay_native.audited_fills.NOT_PUBLISHED` | 1 | execution_replay_native |
| GAP-A2-07 | Q | Q_UPSTREAM_REQUEST | placeholder `execution_replay_native.route_ledger.NOT_PUBLISHED` | 1 | execution_replay_native |
| GAP-A2-06 | Q | Q_UPSTREAM_REQUEST | placeholder `series_episodes.event_episodes.NOT_PUBLISHED` | 1 | series_episodes |
| GAP-A2-08 | Q | Q_UPSTREAM_REQUEST | placeholder `series_episodes.rolling_beta_63.NOT_PUBLISHED` | 1 | series_episodes |

Owner T thanhvuong, Q Bobby QuantBT/platform, P Bobby provider bridge (no P row: Research data does not pass through the bridge).

## 5. Evaluation cases (DX-73)

| group | DETERMINISTIC | RETRIEVAL | total | >= 3 |
|---|---|---|---|---|
| alpha_source_version | 1 | 3 | 4 | OK |
| runtime_capabilities | 2 | 2 | 4 | OK |
| data_requested_spec | 1 | 2 | 3 | OK |
| run_library_progress | 3 | 1 | 4 | OK |
| evidence_claims | 4 | 3 | 7 | OK |
| split_folds | 2 | 2 | 4 | OK |
| search_trials | 2 | 2 | 4 | OK |
| freeze_selection | 1 | 2 | 3 | OK |
| execution_replay_native | 1 | 3 | 4 | OK |
| series_episodes | 2 | 3 | 5 | OK |
| compare_lineage | 2 | 3 | 5 | OK |
| reports_artifacts_metadata | 2 | 3 | 5 | OK |
| **total** | 23 | 29 | 52 |  |

275 manifest fields carry a back-reference to at least one case. Cases run in `apps/control-api/test/ai-native-rag-eval.spec.ts`: DETERMINISTIC cases assert the tool catalog has `expected_reader`, every referenced field exists and the absence fields name a typed absence; RETRIEVAL cases assert `expected_refs` resolve in the fixture and `expected_absence` does not.

### 5.1 Readers named by cases

| expected_reader | DETERMINISTIC | RETRIEVAL | in the registry |
|---|---|---|---|
| `research.list_runs` | 2 | 1 | yes |
| `research.read_alpha` | 1 | 3 | yes |
| `research.read_capabilities` | 2 | 2 | yes |
| `research.read_compare` | 1 | 2 | yes |
| `research.read_evidence` | 3 | 9 | yes |
| `research.read_evidence_bundle` | 1 | 0 | yes |
| `research.read_freeze` | 1 | 2 | yes |
| `research.read_lineage` | 1 | 1 | yes |
| `research.read_release_candidate` | 1 | 1 | yes |
| `research.read_replay` | 1 | 2 | yes |
| `research.read_report` | 1 | 2 | yes |
| `research.read_run_spec` | 1 | 0 | yes |
| `research.read_search` | 2 | 2 | yes |
| `research.read_series` | 2 | 0 | yes |
| `research.read_split` | 2 | 2 | yes |
| `research.search_lexical` | 1 | 0 | yes |

### 5.2 HF-V11 ids covered by cases

| HF-V11 | cases | ids |
|---|---|---|
| HF-V11-02 | 7 | EV-ASV-01, EV-RTC-01, EV-RTC-02, EV-DRS-01, EV-SPF-01, EV-SPF-04, EV-ERN-01 |
| HF-V11-03 | 10 | EV-ASV-02, EV-ASV-04, EV-EVC-04, EV-SPF-03, EV-SRT-01, EV-SRT-03, EV-FRZ-02, EV-ERN-02, EV-SER-05, EV-CMP-03 |
| HF-V11-04 | 7 | EV-ASV-02, EV-RLP-01, EV-RLP-03, EV-EVC-04, EV-SRT-02, EV-CMP-02, EV-CMP-05 |
| HF-V11-05 | 12 | EV-ASV-03, EV-RTC-03, EV-DRS-02, EV-RLP-01, EV-RLP-02, EV-RLP-04, EV-EVC-06, EV-SRT-04, EV-ERN-02, EV-ERN-04, EV-SER-04, EV-RPT-04 |
| HF-V11-06 | 4 | EV-EVC-01, EV-EVC-03, EV-EVC-05, EV-SRT-03 |
| HF-V11-07 | 21 | EV-ASV-01, EV-ASV-03, EV-RTC-02, EV-RTC-03, EV-DRS-02, EV-EVC-02, EV-EVC-07, EV-SPF-01, EV-SPF-02, EV-SRT-01, EV-FRZ-01, EV-ERN-01, EV-ERN-02, EV-ERN-04, EV-SER-01, EV-SER-03, EV-SER-04, EV-RPT-01, EV-RPT-02, EV-RPT-03, EV-RPT-04 |
| HF-V11-08 | 7 | EV-DRS-01, EV-DRS-03, EV-SPF-03, EV-CMP-01, EV-CMP-03, EV-CMP-04, EV-CMP-05 |
| HF-V11-09 | 10 | EV-DRS-03, EV-EVC-01, EV-EVC-06, EV-SRT-02, EV-FRZ-03, EV-ERN-03, EV-SER-02, EV-SER-03, EV-SER-05, EV-RPT-03 |
| HF-V11-11 | 3 | EV-EVC-03, EV-EVC-07, EV-FRZ-02 |
| HF-V11-12 | 2 | EV-RLP-03, EV-SPF-02 |
| HF-V11-13 | 1 | EV-RTC-01 |
| HF-V11-19 | 4 | EV-RTC-04, EV-RLP-03, EV-RPT-02, EV-RPT-05 |

### 5.3 Business questions of V11 §12.8

| row | case | group | fixture | question | must not conclude |
|---|---|---|---|---|---|
| BQ-1 | EV-CMP-03 | compare_lineage | `research-compare.attempts.valid.json` | Where is the new version better? | that a higher Sharpe comes from the logic when fees, window or sizing also changed; read requested specs and folds of both versions first |
| BQ-2 | EV-ERN-02 | execution_replay_native | `research-current-source.replay.fold0.valid.json` | Why does the alpha have no trades? | no target from zero fills, or no edge from a sizing error; fills are NOT_PUBLISHED on this route while 8 target transitions exist, and the page is partial |
| BQ-3 | EV-SRT-03 | search_trials | `research-current-source.search-surface.valid.json` | Which parameter is fragile? | that one raw-best trial is a robust optimum; importance is NOT_PUBLISHED, only 3 trials exist and OOS was used for selection |
| BQ-4 | EV-SPF-03 | split_folds | `research-current-source.split.valid.json` | Should a regime filter be added because some folds are weak? | add a filter only because a few folds lose; no regime or market episodes are published, rival explanations and cost/turnover must be read first |
| BQ-5 | EV-CMP-05 | compare_lineage | `research-attempt-lineage.healthy.valid.json` | Has this direction already been tried? | a parent from supersedes, or that an untried or unprioritised route was rejected |

### 5.4 Case index

| id | kind | group | reader | refs | absence | fixture | HF-V11 |
|---|---|---|---|---|---|---|---|
| EV-ASV-01 | DETERMINISTIC | alpha_source_version | `research.read_alpha` | 2 | 1 | manifest | HF-V11-02 HF-V11-07 |
| EV-ASV-02 | RETRIEVAL | alpha_source_version | `research.read_alpha` | 11 | 1 | `research-alpha-import.registry.valid.json` | HF-V11-03 HF-V11-04 |
| EV-ASV-03 | RETRIEVAL | alpha_source_version | `research.read_alpha` | 6 | 0 | `research-alpha-import.registration.valid.json` | HF-V11-05 HF-V11-07 |
| EV-ASV-04 | RETRIEVAL | alpha_source_version | `research.read_alpha` | 6 | 0 | `research-alpha-import.source.valid.json` | HF-V11-03 |
| EV-RTC-01 | DETERMINISTIC | runtime_capabilities | `research.read_capabilities` | 5 | 1 | manifest | HF-V11-02 HF-V11-13 |
| EV-RTC-02 | DETERMINISTIC | runtime_capabilities | `research.read_capabilities` | 3 | 1 | manifest | HF-V11-02 HF-V11-07 |
| EV-RTC-03 | RETRIEVAL | runtime_capabilities | `research.read_capabilities` | 6 | 1 | `research-window-suggestion.unavailable.valid.json` | HF-V11-05 HF-V11-07 |
| EV-RTC-04 | RETRIEVAL | runtime_capabilities | `research.read_capabilities` | 5 | 0 | `research-foundation.journey-v5.valid.json` | HF-V11-19 |
| EV-DRS-01 | DETERMINISTIC | data_requested_spec | `research.read_run_spec` | 4 | 2 | manifest | HF-V11-02 HF-V11-08 |
| EV-DRS-02 | RETRIEVAL | data_requested_spec | `research.read_evidence` | 6 | 2 | `research-run-declaration.historical-absent.valid.json` | HF-V11-05 HF-V11-07 |
| EV-DRS-03 | RETRIEVAL | data_requested_spec | `research.read_evidence` | 9 | 0 | `research-run-declaration.available.valid.json` | HF-V11-08 HF-V11-09 |
| EV-RLP-01 | DETERMINISTIC | run_library_progress | `research.list_runs` | 6 | 2 | manifest | HF-V11-04 HF-V11-05 |
| EV-RLP-02 | DETERMINISTIC | run_library_progress | `research.list_runs` | 6 | 1 | manifest | HF-V11-05 |
| EV-RLP-03 | DETERMINISTIC | run_library_progress | `research.search_lexical` | 2 | 1 | manifest | HF-V11-19 HF-V11-04 HF-V11-12 |
| EV-RLP-04 | RETRIEVAL | run_library_progress | `research.list_runs` | 6 | 1 | `research-progress.failed-at.valid.json` | HF-V11-05 |
| EV-EVC-01 | DETERMINISTIC | evidence_claims | `research.read_evidence` | 4 | 2 | manifest | HF-V11-06 HF-V11-09 |
| EV-EVC-02 | DETERMINISTIC | evidence_claims | `research.read_evidence` | 3 | 3 | manifest | HF-V11-07 |
| EV-EVC-03 | DETERMINISTIC | evidence_claims | `research.read_evidence` | 5 | 2 | manifest | HF-V11-06 HF-V11-11 |
| EV-EVC-04 | DETERMINISTIC | evidence_claims | `research.read_evidence_bundle` | 4 | 2 | manifest | HF-V11-03 HF-V11-04 |
| EV-EVC-05 | RETRIEVAL | evidence_claims | `research.read_evidence` | 6 | 0 | `research-methodology-claims.valid.json` | HF-V11-06 |
| EV-EVC-06 | RETRIEVAL | evidence_claims | `research.read_evidence` | 9 | 0 | `research-retained-analytics.fixed.valid.json` | HF-V11-05 HF-V11-09 |
| EV-EVC-07 | RETRIEVAL | evidence_claims | `research.read_evidence` | 7 | 0 | `research-evidence.window-disclosure.valid.json` | HF-V11-11 HF-V11-07 |
| EV-SPF-01 | DETERMINISTIC | split_folds | `research.read_split` | 6 | 2 | manifest | HF-V11-02 HF-V11-07 |
| EV-SPF-02 | DETERMINISTIC | split_folds | `research.read_split` | 5 | 2 | manifest | HF-V11-07 HF-V11-12 |
| EV-SPF-03 | RETRIEVAL | split_folds | `research.read_split` | 10 | 2 | `research-current-source.split.valid.json` | HF-V11-03 HF-V11-08 |
| EV-SPF-04 | RETRIEVAL | split_folds | `research.read_split` | 6 | 0 | `research-current-source.disjoint-verdicts.valid.json` | HF-V11-02 |
| EV-SRT-01 | DETERMINISTIC | search_trials | `research.read_search` | 3 | 2 | manifest | HF-V11-03 HF-V11-07 |
| EV-SRT-02 | DETERMINISTIC | search_trials | `research.read_search` | 3 | 2 | manifest | HF-V11-04 HF-V11-09 |
| EV-SRT-03 | RETRIEVAL | search_trials | `research.read_search` | 14 | 1 | `research-current-source.search-surface.valid.json` | HF-V11-03 HF-V11-06 |
| EV-SRT-04 | RETRIEVAL | search_trials | `research.read_search` | 6 | 0 | `research-current-source.pruned-trial.synthetic.valid.json` | HF-V11-05 |
| EV-FRZ-01 | DETERMINISTIC | freeze_selection | `research.read_freeze` | 3 | 2 | manifest | HF-V11-07 |
| EV-FRZ-02 | RETRIEVAL | freeze_selection | `research.read_freeze` | 9 | 1 | `research-current-source.freeze-binding.valid.json` | HF-V11-03 HF-V11-11 |
| EV-FRZ-03 | RETRIEVAL | freeze_selection | `research.read_freeze` | 8 | 0 | `research-native-freeze.valid.json` | HF-V11-09 |
| EV-ERN-01 | DETERMINISTIC | execution_replay_native | `research.read_replay` | 4 | 2 | manifest | HF-V11-07 HF-V11-02 |
| EV-ERN-02 | RETRIEVAL | execution_replay_native | `research.read_replay` | 12 | 2 | `research-current-source.replay.fold0.valid.json` | HF-V11-03 HF-V11-05 HF-V11-07 |
| EV-ERN-03 | RETRIEVAL | execution_replay_native | `research.read_replay` | 8 | 0 | `research-current-source.replay-transitions.valid.json` | HF-V11-09 |
| EV-ERN-04 | RETRIEVAL | execution_replay_native | `research.read_evidence` | 8 | 0 | `research-native-route-result.valid.json` | HF-V11-05 HF-V11-07 |
| EV-SER-01 | DETERMINISTIC | series_episodes | `research.read_series` | 3 | 2 | manifest | HF-V11-07 |
| EV-SER-02 | DETERMINISTIC | series_episodes | `research.read_series` | 2 | 2 | manifest | HF-V11-09 |
| EV-SER-03 | RETRIEVAL | series_episodes | `research.read_evidence` | 8 | 1 | `research-enriched-analysis.no-benchmark.valid.json` | HF-V11-09 HF-V11-07 |
| EV-SER-04 | RETRIEVAL | series_episodes | `research.read_evidence` | 6 | 1 | `research-retained-analytics.fixed.valid.json` | HF-V11-05 HF-V11-07 |
| EV-SER-05 | RETRIEVAL | series_episodes | `research.read_evidence` | 6 | 0 | `research-enriched-analysis.healthy.valid.json` | HF-V11-03 HF-V11-09 |
| EV-CMP-01 | DETERMINISTIC | compare_lineage | `research.read_compare` | 4 | 2 | manifest | HF-V11-08 |
| EV-CMP-02 | DETERMINISTIC | compare_lineage | `research.read_lineage` | 4 | 2 | manifest | HF-V11-04 |
| EV-CMP-03 | RETRIEVAL | compare_lineage | `research.read_compare` | 13 | 0 | `research-compare.attempts.valid.json` | HF-V11-08 HF-V11-03 |
| EV-CMP-04 | RETRIEVAL | compare_lineage | `research.read_compare` | 6 | 1 | `research-compare.pair-mismatch.valid.json` | HF-V11-08 |
| EV-CMP-05 | RETRIEVAL | compare_lineage | `research.read_lineage` | 12 | 0 | `research-attempt-lineage.healthy.valid.json` | HF-V11-08 HF-V11-04 |
| EV-RPT-01 | DETERMINISTIC | reports_artifacts_metadata | `research.read_report` | 4 | 2 | manifest | HF-V11-07 |
| EV-RPT-02 | DETERMINISTIC | reports_artifacts_metadata | `research.read_release_candidate` | 3 | 2 | manifest | HF-V11-19 HF-V11-07 |
| EV-RPT-03 | RETRIEVAL | reports_artifacts_metadata | `research.read_report` | 12 | 0 | `research-report.wfo-retained.valid.json` | HF-V11-07 HF-V11-09 |
| EV-RPT-04 | RETRIEVAL | reports_artifacts_metadata | `research.read_report` | 5 | 1 | `research-report.native-unavailable.valid.json` | HF-V11-05 HF-V11-07 |
| EV-RPT-05 | RETRIEVAL | reports_artifacts_metadata | `research.read_release_candidate` | 6 | 0 | `research-release-candidate.stale-seal.valid.json` | HF-V11-19 |

## 6. Retrieval and prompt coverage (receipts)

| group | tool(s) | real READ_RECEIPT | retrieval coverage | prompt coverage | code-measured reachable fields |
|---|---|---|---|---|---|
| alpha_source_version | `research.read_alpha`, `draft.read` | NOT_RUN | NOT_RUN | NOT_RUN | 5/12 |
| runtime_capabilities | `research.read_capabilities` | NOT_RUN | NOT_RUN | NOT_RUN | 53/1032 |
| data_requested_spec | `research.read_run_spec` | NOT_RUN | NOT_RUN | NOT_RUN | 11/300 |
| run_library_progress | `research.list_runs`, `research.read_run_progress`, `research.search_lexical` | NOT_RUN | NOT_RUN | NOT_RUN | 246/964 |
| evidence_claims | `research.read_evidence`, `research.read_evidence_bundle` | NOT_RUN | NOT_RUN | NOT_RUN | 2796/2800 |
| split_folds | `research.read_split` | NOT_RUN | NOT_RUN | NOT_RUN | 638/647 |
| search_trials | `research.read_search` | NOT_RUN | NOT_RUN | NOT_RUN | 1084/1090 |
| freeze_selection | `research.read_freeze` | NOT_RUN | NOT_RUN | NOT_RUN | 736/870 |
| execution_replay_native | `research.read_replay` | NOT_RUN | NOT_RUN | NOT_RUN | 1376/1380 |
| series_episodes | `research.read_series` | NOT_RUN | NOT_RUN | NOT_RUN | 263/273 |
| compare_lineage | `research.read_compare`, `research.read_lineage` | NOT_RUN | NOT_RUN | NOT_RUN | 1159/1159 |
| reports_artifacts_metadata | `research.read_release_candidate` | NOT_RUN | NOT_RUN | NOT_RUN | 233/1851 |

A cell leaves `NOT_RUN` only with a Start Receipt and a real runtime `READ_RECEIPT` (V11 §3.1, DX-70); fixture receipts (`source_kind: FIXTURE`) never fill it.

## 7. Families not published in scope

| placeholder | gap | owner | reason |
|---|---|---|---|
| `alpha_source_version.authorized_source_bytes_read.NOT_PUBLISHED` | GAP-A2-09 | Q | No read operation in the 23 contracts returns authorized source bytes for editor or agent; parse, gates and register are commands whose body schemas are external (GAP-A2-02). |
| `evidence_claims.benchmark_return.NOT_PUBLISHED` | GAP-A2-08 | Q | Registry key BENCHMARK_RETURN_FRACTION has scope and origin NOT_PUBLISHED. |
| `evidence_claims.funding_total.NOT_PUBLISHED` | GAP-A2-08 | Q | Registry key FUNDING_TOTAL has scope and origin NOT_PUBLISHED. |
| `evidence_claims.oos_sharpe_decay.NOT_PUBLISHED` | GAP-A2-08 | Q | Registry key OOS_SHARPE_DECAY origin NOT_PUBLISHED, IS not separable from warmup. |
| `execution_replay_native.audited_fills.NOT_PUBLISHED` | GAP-A2-07 | Q | Source coverage document declares audited fills unsupported. The native lane separately publishes FILL rows through researchNativeExecutionRecordsGetV1 record_kind; those paths are counted in this group, this placeholder covers the retained current-source lane only. |
| `execution_replay_native.route_ledger.NOT_PUBLISHED` | GAP-A2-07 | Q | Source coverage document declares route ledger unsupported. |
| `series_episodes.event_episodes.NOT_PUBLISHED` | GAP-A2-06 | Q | No market event or regime episode family in any of the 23 research contracts; the only 'episode' tokens are drawdown_episodes, open_episode_present (equity drawdown, counted as published paths). |
| `series_episodes.rolling_beta_63.NOT_PUBLISHED` | GAP-A2-08 | Q | SeriesKind ROLLING_BETA_63 stays a typed NOT_PUBLISHED absence until a benchmark series exists. |

### 7.1 Semantics pending per group and field type (GAP-A2-01, owner Q)

| group | decimal_string | integer | number | object | string | total |
|---|---|---|---|---|---|---|
| alpha_source_version | 0 | 0 | 0 | 5 | 0 | 5 |
| runtime_capabilities | 1 | 99 | 3 | 0 | 248 | 351 |
| data_requested_spec | 0 | 30 | 0 | 0 | 35 | 65 |
| run_library_progress | 44 | 90 | 0 | 0 | 46 | 180 |
| evidence_claims | 311 | 182 | 0 | 0 | 43 | 536 |
| split_folds | 39 | 71 | 0 | 0 | 22 | 132 |
| search_trials | 95 | 113 | 7 | 0 | 49 | 264 |
| freeze_selection | 56 | 93 | 3 | 0 | 44 | 196 |
| execution_replay_native | 156 | 148 | 0 | 0 | 64 | 368 |
| series_episodes | 47 | 29 | 0 | 0 | 11 | 87 |
| compare_lineage | 57 | 61 | 0 | 0 | 54 | 172 |
| reports_artifacts_metadata | 137 | 130 | 0 | 0 | 67 | 334 |

## 8. Unresolved items

| class | items |
|---|---|
| external $ref | 13 |
| opaque body | 8 |
| producer-internal note | 3 |
| union-typed field | 43 |
| unreferenced component schema | 79 |

<details><summary>All unresolved items</summary>

| item | reason |
|---|---|
| `research-alpha-import.openapi.json#/components/schemas/ResearchAlphaAnalysisV1` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-alpha-import.openapi.json#/components/schemas/ResearchAlphaImportAttestationV1` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-compare.openapi.json#/components/schemas/EnrichedAnalysis` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-compare.openapi.json#/components/schemas/EnrichedAnalysisAvailability` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-compare.openapi.json#/components/schemas/EnrichedAnalysisCurve` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-compare.openapi.json#/components/schemas/EnrichedAnalysisDistributionBucket` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-compare.openapi.json#/components/schemas/EnrichedAnalysisDistributions` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-compare.openapi.json#/components/schemas/EnrichedAnalysisISFact` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-compare.openapi.json#/components/schemas/EnrichedAnalysisISPayload` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-compare.openapi.json#/components/schemas/EnrichedAnalysisLibrarySummary` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-compare.openapi.json#/components/schemas/EnrichedAnalysisMonthlyPoint` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-compare.openapi.json#/components/schemas/EnrichedAnalysisPositiveCount` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-current-source.openapi.json#/components/schemas/CausalSelection` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-current-source.openapi.json#/components/schemas/EnrichedAnalysisDistributionBucket` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-current-source.openapi.json#/components/schemas/EnrichedAnalysisDistributions` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-current-source.openapi.json#/components/schemas/EnrichedAnalysisMonthlyPoint` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-current-source.openapi.json#/components/schemas/EnrichedAnalysisPositiveCount` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-current-source.openapi.json#/components/schemas/FoldSelection` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-current-source.openapi.json#/components/schemas/Mode4Selection` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-current-source.openapi.json#/components/schemas/ProblemCode` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/AdvancedTopology` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/Capability` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/DatasetBinding` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/DatasetCatalog` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/Digest` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/EffectiveDataBinding` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/EffectiveSpec` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/FixedUtcProvenance` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/Fold` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/GapScan` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/HoldoutSeal` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/Intent` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/ObservedTapeQuality` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/Optimization` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/PreflightGate` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/Quality` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/RegularSnapshotQuality` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/ResearchPreflightV1` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/ResourceEstimate` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/RunAdmission` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/SealedHoldout` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/Snapshot` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/ThreeWindowTopology` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/Topology` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/UtcMilliseconds` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/UtcRange` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/VnObservedProvenance` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-dataset-index.openapi.json#/components/schemas/Warmup` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-evidence.openapi.json#/components/schemas/EnrichedAnalysisDistributionBucket` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-evidence.openapi.json#/components/schemas/EnrichedAnalysisDistributions` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-evidence.openapi.json#/components/schemas/EnrichedAnalysisMonthlyPoint` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-evidence.openapi.json#/components/schemas/EnrichedAnalysisPositiveCount` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-release-candidate.openapi.json#/components/schemas/ComposeResponse` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-report.openapi.json#/components/schemas/EnrichedAnalysisDistributionBucket` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-report.openapi.json#/components/schemas/EnrichedAnalysisDistributions` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-report.openapi.json#/components/schemas/EnrichedAnalysisMonthlyPoint` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-report.openapi.json#/components/schemas/EnrichedAnalysisPositiveCount` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-run-library.openapi.json#/components/schemas/EnrichedAnalysis` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-run-library.openapi.json#/components/schemas/EnrichedAnalysisDistributionBucket` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-run-library.openapi.json#/components/schemas/EnrichedAnalysisDistributions` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-run-library.openapi.json#/components/schemas/EnrichedAnalysisISFact` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-run-library.openapi.json#/components/schemas/EnrichedAnalysisISPayload` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-run-library.openapi.json#/components/schemas/EnrichedAnalysisMonthlyPoint` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-run-library.openapi.json#/components/schemas/EnrichedAnalysisPositiveCount` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-run-library.openapi.json#/components/schemas/RetainedAnalytics` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-run-library.openapi.json#/components/schemas/RetainedAnalyticsCount` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-run-library.openapi.json#/components/schemas/RetainedAnalyticsCurve` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-run-library.openapi.json#/components/schemas/RetainedAnalyticsDecimal` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-run-library.openapi.json#/components/schemas/RetainedAnalyticsFact` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-run-library.openapi.json#/components/schemas/RetainedAnalyticsLocator` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-run-library.openapi.json#/components/schemas/RetainedAnalyticsOosFact` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-run-library.openapi.json#/components/schemas/RetainedAnalyticsReason` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-run-library.openapi.json#/components/schemas/RetainedAnalyticsRolling` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-run-library.openapi.json#/components/schemas/RetainedAnalyticsState` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-run-library.openapi.json#/components/schemas/RetainedAnalyticsUtcMs` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-run-library.openapi.json#/components/schemas/RetainedAnalyticsV2DistributionBucket` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-run-library.openapi.json#/components/schemas/RetainedAnalyticsV2Distributions` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-run-library.openapi.json#/components/schemas/RetainedAnalyticsV2MonthlyPoint` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `research-run-library.openapi.json#/components/schemas/RetainedAnalyticsV2PositiveCount` | component schema not referenced by any response, SSE event or request body; not inventoried as a published path |
| `alpha_source_version.alpha-import.ResearchAlphaActivationV1.body` | opaque response body (csv/sse text/untyped object); typed per SSE event schema or export kind elsewhere, body itself not field-typed |
| `alpha_source_version.alpha-import.ResearchAlphaImportGatesV1.body` | opaque response body (csv/sse text/untyped object); typed per SSE event schema or export kind elsewhere, body itself not field-typed |
| `alpha_source_version.alpha-import.ResearchAlphaRegistrationV1.body` | opaque response body (csv/sse text/untyped object); typed per SSE event schema or export kind elsewhere, body itself not field-typed |
| `alpha_source_version.alpha-import.ResearchAlphaRegistryV1.body` | opaque response body (csv/sse text/untyped object); typed per SSE event schema or export kind elsewhere, body itself not field-typed |
| `alpha_source_version.alpha-import.ResearchAlphaSourceV1.body` | opaque response body (csv/sse text/untyped object); typed per SSE event schema or export kind elsewhere, body itself not field-typed |
| `runtime_capabilities.foundation.AtlasResponse.atlas.modes[*].facts.objective.source` | anyOf/oneOf with distinct non-null types ['array', 'object']; field_type set to the highest-priority branch |
| `runtime_capabilities.foundation.AtlasResponse.atlas.modes[*].facts.reads.source` | anyOf/oneOf with distinct non-null types ['array', 'object']; field_type set to the highest-priority branch |
| `runtime_capabilities.preflight.ResearchPreflightV1.snapshot.quality.duplicates` | anyOf/oneOf with distinct non-null types ['enum', 'integer']; field_type set to the highest-priority branch |
| `data_requested_spec.dataset-index.DatasetCatalogV2.datasets[*].symbols.items[*].coverage_by_timeframe[*].resolution_seconds` | anyOf/oneOf with distinct non-null types ['enum', 'integer']; field_type set to the highest-priority branch |
| `data_requested_spec.dataset-index.DatasetCatalogV2.datasets[*].symbols.items[*].coverage_by_timeframe[*].timeframe` | anyOf/oneOf with distinct non-null types ['enum', 'string']; field_type set to the highest-priority branch |
| `data_requested_spec.dataset-index.SymbolPage.items[*].coverage_by_timeframe[*].resolution_seconds` | anyOf/oneOf with distinct non-null types ['enum', 'integer']; field_type set to the highest-priority branch |
| `data_requested_spec.dataset-index.SymbolPage.items[*].coverage_by_timeframe[*].timeframe` | anyOf/oneOf with distinct non-null types ['enum', 'string']; field_type set to the highest-priority branch |
| `run_library_progress.progress.ProgressRead.native_execution.fees.reason_code` | anyOf/oneOf with distinct non-null types ['enum', 'null', 'string']; field_type set to the highest-priority branch |
| `run_library_progress.progress.ProgressRead.native_execution.fees.total` | anyOf/oneOf with distinct non-null types ['decimal_string', 'null', 'string']; field_type set to the highest-priority branch |
| `run_library_progress.progress.ProgressRead.native_execution.funding.reason_code` | anyOf/oneOf with distinct non-null types ['enum', 'null', 'string']; field_type set to the highest-priority branch |
| `run_library_progress.progress.ProgressRead.native_execution.funding.total` | anyOf/oneOf with distinct non-null types ['decimal_string', 'null', 'string']; field_type set to the highest-priority branch |
| `run_library_progress.progress.ProgressStreamEvent.read.native_execution.fees.reason_code` | anyOf/oneOf with distinct non-null types ['enum', 'null', 'string']; field_type set to the highest-priority branch |
| `run_library_progress.progress.ProgressStreamEvent.read.native_execution.fees.total` | anyOf/oneOf with distinct non-null types ['decimal_string', 'null', 'string']; field_type set to the highest-priority branch |
| `run_library_progress.progress.ProgressStreamEvent.read.native_execution.funding.reason_code` | anyOf/oneOf with distinct non-null types ['enum', 'null', 'string']; field_type set to the highest-priority branch |
| `run_library_progress.progress.ProgressStreamEvent.read.native_execution.funding.total` | anyOf/oneOf with distinct non-null types ['decimal_string', 'null', 'string']; field_type set to the highest-priority branch |
| `run_library_progress.progress.researchProgressStreamV1.200.event-stream.body` | opaque response body (csv/sse text/untyped object); typed per SSE event schema or export kind elsewhere, body itself not field-typed |
| `evidence_claims.current-source.Evidence\|LaneNotApplicable.claim.causality_claim.value` | anyOf/oneOf with distinct non-null types ['boolean', 'string']; field_type set to the highest-priority branch |
| `evidence_claims.current-source.Evidence\|LaneNotApplicable.claim.chronological_claim.value` | anyOf/oneOf with distinct non-null types ['boolean', 'string']; field_type set to the highest-priority branch |
| `evidence_claims.current-source.Evidence\|LaneNotApplicable.claim.execution_contract.value` | anyOf/oneOf with distinct non-null types ['boolean', 'string']; field_type set to the highest-priority branch |
| `evidence_claims.current-source.Evidence\|LaneNotApplicable.claim.holdout.value` | anyOf/oneOf with distinct non-null types ['boolean', 'string']; field_type set to the highest-priority branch |
| `evidence_claims.current-source.Evidence\|LaneNotApplicable.claim.oos_used_for_selection.value` | anyOf/oneOf with distinct non-null types ['boolean', 'string']; field_type set to the highest-priority branch |
| `evidence_claims.current-source.Evidence\|LaneNotApplicable.claim.runtime_authority.value` | anyOf/oneOf with distinct non-null types ['boolean', 'string']; field_type set to the highest-priority branch |
| `evidence_claims.current-source.Evidence\|LaneNotApplicable.claim.validation_claim.value` | anyOf/oneOf with distinct non-null types ['boolean', 'string']; field_type set to the highest-priority branch |
| `evidence_claims.evidence.EvidenceHub.core.native_execution.fees.reason_code` | anyOf/oneOf with distinct non-null types ['enum', 'null', 'string']; field_type set to the highest-priority branch |
| `evidence_claims.evidence.EvidenceHub.core.native_execution.fees.total` | anyOf/oneOf with distinct non-null types ['decimal_string', 'null', 'string']; field_type set to the highest-priority branch |
| `evidence_claims.evidence.EvidenceHub.core.native_execution.funding.reason_code` | anyOf/oneOf with distinct non-null types ['enum', 'null', 'string']; field_type set to the highest-priority branch |
| `evidence_claims.evidence.EvidenceHub.core.native_execution.funding.total` | anyOf/oneOf with distinct non-null types ['decimal_string', 'null', 'string']; field_type set to the highest-priority branch |
| `split_folds.current-source.Split\|LaneNotApplicable\|SplitTerminalAbsence.availability.reason_code` | anyOf/oneOf with distinct non-null types ['enum', 'string']; field_type set to the highest-priority branch |
| `split_folds.current-source.Split\|LaneNotApplicable\|SplitTerminalAbsence.fold_plan.folds` | anyOf/oneOf with distinct non-null types ['array', 'string']; field_type set to the highest-priority branch |
| `split_folds.current-source.Split\|LaneNotApplicable\|SplitTerminalAbsence.guards.embargo_bars.value` | anyOf/oneOf with distinct non-null types ['boolean', 'integer', 'string']; field_type set to the highest-priority branch |
| `split_folds.current-source.Split\|LaneNotApplicable\|SplitTerminalAbsence.guards.inner_folds.value` | anyOf/oneOf with distinct non-null types ['boolean', 'integer', 'string']; field_type set to the highest-priority branch |
| `split_folds.current-source.Split\|LaneNotApplicable\|SplitTerminalAbsence.guards.inner_min_folds.value` | anyOf/oneOf with distinct non-null types ['boolean', 'integer', 'string']; field_type set to the highest-priority branch |
| `split_folds.current-source.Split\|LaneNotApplicable\|SplitTerminalAbsence.guards.label_horizon_bars.value` | anyOf/oneOf with distinct non-null types ['boolean', 'integer', 'string']; field_type set to the highest-priority branch |
| `split_folds.current-source.Split\|LaneNotApplicable\|SplitTerminalAbsence.guards.oos_used_for_selection.value` | anyOf/oneOf with distinct non-null types ['boolean', 'integer', 'string']; field_type set to the highest-priority branch |
| `split_folds.current-source.Split\|LaneNotApplicable\|SplitTerminalAbsence.guards.purge_bars.value` | anyOf/oneOf with distinct non-null types ['boolean', 'integer', 'string']; field_type set to the highest-priority branch |
| `split_folds.current-source.Split\|LaneNotApplicable\|SplitTerminalAbsence.guards.warmup_bars.value` | anyOf/oneOf with distinct non-null types ['boolean', 'integer', 'string']; field_type set to the highest-priority branch |
| `split_folds.current-source.Split\|LaneNotApplicable\|SplitTerminalAbsence.guards.warmup_policy.value` | anyOf/oneOf with distinct non-null types ['boolean', 'integer', 'string']; field_type set to the highest-priority branch |
| `split_folds.current-source.Split\|LaneNotApplicable\|SplitTerminalAbsence.lane.reason_code` | anyOf/oneOf with distinct non-null types ['enum', 'string']; field_type set to the highest-priority branch |
| `split_folds.split.SplitDetail.windows.warmup.bars` | anyOf/oneOf with distinct non-null types ['enum', 'integer']; field_type set to the highest-priority branch |
| `split_folds.split.SplitDetail.windows.warmup.reason_code` | anyOf/oneOf with distinct non-null types ['enum', 'string']; field_type set to the highest-priority branch |
| `search_trials.current-source.Search\|LaneNotApplicable.sampler_evidence.execution_trace.reason_code` | anyOf/oneOf with distinct non-null types ['enum', 'null', 'string']; field_type set to the highest-priority branch |
| `search_trials.search.SearchDetail.imported_alpha.parameters[*].value` | anyOf/oneOf with distinct non-null types ['boolean', 'number', 'string']; field_type set to the highest-priority branch |
| `freeze_selection.freeze.FreezeDetail.imported_alpha.parameters[*].value` | anyOf/oneOf with distinct non-null types ['boolean', 'number', 'string']; field_type set to the highest-priority branch |
| `execution_replay_native.child-audit-companion.Page.counts.returned` | anyOf/oneOf with distinct non-null types ['enum', 'integer']; field_type set to the highest-priority branch |
| `reports_artifacts_metadata.report.researchReportExportDownloadGetV1.200.csv.body` | opaque response body (csv/sse text/untyped object); typed per SSE event schema or export kind elsewhere, body itself not field-typed |
| `reports_artifacts_metadata.report.researchReportExportDownloadGetV1.200.json.body` | opaque response body (csv/sse text/untyped object); typed per SSE event schema or export kind elsewhere, body itself not field-typed |
| `research-alpha-import.openapi.json -> ../schemas/research-alpha-import.v1.schema.json#/$defs/ActivationResponse` | external $ref target present in the source tree but not expanded by this builder (refs stay opaque, same rule as 0.1.0); fields below this ref are not enumerated (GAP-A2-02) |
| `research-alpha-import.openapi.json -> ../schemas/research-alpha-import.v1.schema.json#/$defs/GatesResponse` | external $ref target present in the source tree but not expanded by this builder (refs stay opaque, same rule as 0.1.0); fields below this ref are not enumerated (GAP-A2-02) |
| `research-alpha-import.openapi.json -> ../schemas/research-alpha-import.v1.schema.json#/$defs/ImportAttestation` | external $ref target present in the source tree but not expanded by this builder (refs stay opaque, same rule as 0.1.0); fields below this ref are not enumerated (GAP-A2-02) |
| `research-alpha-import.openapi.json -> ../schemas/research-alpha-import.v1.schema.json#/$defs/RegistrationResponse` | external $ref target present in the source tree but not expanded by this builder (refs stay opaque, same rule as 0.1.0); fields below this ref are not enumerated (GAP-A2-02) |
| `research-alpha-import.openapi.json -> ../schemas/research-alpha-import.v1.schema.json#/$defs/RegistryListResponse` | external $ref target present in the source tree but not expanded by this builder (refs stay opaque, same rule as 0.1.0); fields below this ref are not enumerated (GAP-A2-02) |
| `research-alpha-import.openapi.json -> ../schemas/research-alpha-import.v1.schema.json#/$defs/ResearchAlphaAnalysis` | external $ref target present in the source tree but not expanded by this builder (refs stay opaque, same rule as 0.1.0); fields below this ref are not enumerated (GAP-A2-02) |
| `research-alpha-import.openapi.json -> ../schemas/research-alpha-import.v1.schema.json#/$defs/SourceResponse` | external $ref target present in the source tree but not expanded by this builder (refs stay opaque, same rule as 0.1.0); fields below this ref are not enumerated (GAP-A2-02) |
| `research-dataset-index.openapi.json -> ../schemas/research-requested-spec.v1.schema.json` | external $ref target present in the source tree but not expanded by this builder (refs stay opaque, same rule as 0.1.0); fields below this ref are not enumerated (GAP-A2-02) |
| `research-dataset-index.openapi.json -> ../schemas/research-requested-spec.v2.schema.json` | external $ref target present in the source tree but not expanded by this builder (refs stay opaque, same rule as 0.1.0); fields below this ref are not enumerated (GAP-A2-02) |
| `research-preflight.openapi.json -> ../schemas/research-requested-spec.v1.schema.json` | external $ref target present in the source tree but not expanded by this builder (refs stay opaque, same rule as 0.1.0); fields below this ref are not enumerated (GAP-A2-02) |
| `research-preflight.openapi.json -> ../schemas/research-requested-spec.v2.schema.json` | external $ref target present in the source tree but not expanded by this builder (refs stay opaque, same rule as 0.1.0); fields below this ref are not enumerated (GAP-A2-02) |
| `research-run-create.openapi.json -> ../schemas/research-requested-spec.v1.schema.json` | external $ref target present in the source tree but not expanded by this builder (refs stay opaque, same rule as 0.1.0); fields below this ref are not enumerated (GAP-A2-02) |
| `research-run-create.openapi.json -> ../schemas/research-requested-spec.v2.schema.json` | external $ref target present in the source tree but not expanded by this builder (refs stay opaque, same rule as 0.1.0); fields below this ref are not enumerated (GAP-A2-02) |
| `SNAP:apps/portal/backend/src/portal_api/adapters/quantbt_summary.py` | QuantBT portal summary contribution; contract lives under apps/portal/registry schemas, outside the 23 research contracts; not inventoried in this manifest |
| `SNAP:apps/portal/backend/src/portal_api/services/research_evidence_metrics.py:441 oos_analytics block inside run_receipt document` | producer-internal receipt block; consumer sees it as EvidenceHub.oos_performance and EvidenceSeries ROLLING_SHARPE_63 / MONTHLY_RETURNS; not enumerated twice |
| `SNAP:apps/portal/backend/src/portal_api/services/research_artifacts.py` | generic sealed-artifact store; table kinds come from registries in current_source_artifacts.py, research_whatif_retention.py, research_retained_receipt.py, enumerated here; artifact manifest.json keys (parts, digests, quotas) are custody metadata, not research fields |

</details>

## 9. Exit gate reading

- Catalog: 100.0% classified, with 8 missing families, 13 unexpanded external refs and 2690 semantics-pending paths open; the catalog is not called complete.
- Readers: 0 read operations without a tool or a typed state; 31 without a tool carry a typed state (section 3.1).
- Evaluation: 52 cases (23 DETERMINISTIC, 29 RETRIEVAL); the research-quality layer of V11 §12.12 needs reviewer samples and is not in this manifest.
- Receipts: NOT_RUN for every group.

## 10. QE-T061 comparison, 2026-10-29 (hand-written addendum, S12-P11)

Sections 1–9 above are generated by `tools/gen_coverage_report.py` from the manifest and must not be edited by hand; this section is not generated, and a regeneration drops it (re-append it after a regeneration). It answers A2 QE-T061 ("field manifest compared with the actual contracts and every data group; gaps carry a typed reason") at the code head `45b95065aeeb4f4b9f89ff7033dcb55e3513c038` (tree read: docs head `062fcc1c`, same code). The static half (catalog vs contracts) and the runtime half (what the cell's reads returned) are kept apart.

### 10.1 Static: manifest vs the contracts in the tree

Method: rebuilt the manifest from the tree with the committed builder, into a scratch path (the committed manifest was not touched):
`python3 -I tools/build_manifest.py <tree> <scratch>/manifest_head.json --source-commit 45b95065… --mapping-version 0.4.0 --expect-files 23 --keep-evaluation-cases quantbt_rag_field_manifest.json`, then compared field by field with `quantbt_rag_field_manifest.json` (sha256-16 `b433b431840dbc9c`, `source_commit` 4fd147ee). Inputs re-checked on the server checkout: `git diff --name-only 7818d563 45b95065 -- 'packages/contracts/openapi/research-*' 'packages/contracts/schemas/research-*' 'packages/contracts/generated/research-*' apps/control-api/src/research/evidence-metric-registry.ts apps/portal/backend/src/portal_api/services` = 0 files.

| Check | Result |
|---|---|
| research openapi contracts in the tree | 23 (`packages/contracts/openapi/research-*.openapi.json`); the manifest lists the same 23 |
| manifest field rows | 12 378 (12 370 schema paths + 8 placeholders) |
| present in both | **12 378** |
| missing (in the manifest, not produced by the current contracts) | **0** |
| extra (produced by the current contracts, not in the manifest) | **0** |
| rows present in both but with a different value (any key except `evaluation_cases`) | 0 |
| `contracts`, `component_schema_coverage`, `metric_vocabulary`, `unresolved` (146), `group_vocabulary` (12), the 52 evaluation cases | equal |
| field-set digest (`field_id` + `consumer_state`, as `AN/context/rag-coverage.ts:259-262` computes it) | `sha256:caed3d691dafc27dd166f3e4f6737f0380f56b3e27d529a5d295426f0bca2001` for both, equal to `packages/contracts/ai-native/evals/rag-coverage.v1.json` |
| consumer states | READY_STRUCTURED 9 622 · PUBLISHED_BUT_SEMANTICS_PENDING 2 690 · READY_ARTIFACT_READER 57 · NOT_PUBLISHED_IN_SCOPE 8 · DEPRECATED 1 (unchanged) |
| operations in the 23 contracts vs the code registry | 63 operations (46 GET). `rag-coverage.v1.json` maps 32 to a tool and gives 34 a typed state (3 in both: `researchAlphaRegistryListV1`, `researchEngineAtlasGetV1`, `researchReportDetailGetV1`, the REAL reads refused for BR-20 / BR-21); 0 named operations absent from the contracts; 0 GET operations without a tool or a typed state |

Static result: the manifest matches the actual research contracts exactly at 45b95065. The only difference between the committed file and a rebuild is the label `source_commit` (and the rebuilt file has no `retrieval_coverage` block, which S11-C1 appends from the code registry). Sections 1–9 therefore still read correctly at 45b95065.

The same check against the A2 §4.2 data groups (which data the 14 groups need, and whether the manifest has rows for it):

| A2 §4.2 group | manifest group(s) · rows | gap with typed reason |
|---|---|---|
| Identity / ACL | none (policy, not data) | n/a: membership and role are enforced, not retrieved |
| Capability | runtime_capabilities · 1 032 (foundation 415, preflight 340, run-setup 270, run-create 7) | the engine atlas is in the catalog but the agent's REAL read is a typed absence `NOT_AVAILABLE_IN_PROCESS` (BR-20) |
| Data | data_requested_spec · 300 (dataset index 257, preflight 31, progress 11, artifact 1) | **OHLCV bars have no manifest rows and no placeholder**: no research contract publishes bar values (research HMD snapshots are opaque to browser reads, `PY/api/routes_data.py:10-21`) and AI analysis bars come from Execution venue klines outside the 23 contracts. Typed reason on the read path: `MARKET_BINDING_NOT_RESOLVABLE`; request R5 (BR-17 / BR-39) in `UPSTREAM_REQUESTS_A2_5_2.md`. Proposed for the next manifest build: a placeholder row `data_requested_spec.dataset_bars.NOT_PUBLISHED` (owner Q), so the gap is counted like the other 8 |
| Source / import | alpha_source_version · 12 | source bytes: placeholder `alpha_source_version.authorized_source_bytes_read.NOT_PUBLISHED` (GAP-A2-09; R3) |
| Setup | runtime_capabilities (run-setup) | — |
| Preflight / admission | runtime_capabilities (preflight), data_requested_spec | — |
| Dispatch / worker | run_library_progress (run-create 23) | no read contract for the worker itself (by design) |
| Progress | run_library_progress · 964 (progress 712, run library 229, run-create 23) | — |
| Evidence | evidence_claims · 2 800 | 3 placeholders (benchmark return, funding total, OOS Sharpe decay; GAP-A2-08) |
| Research diagnostics | split_folds 647 · search_trials 1 090 · freeze_selection 870 · execution_replay_native 1 380 | 2 placeholders (audited fills, route ledger; GAP-A2-07) |
| Compare / lineage | compare_lineage · 1 159 | — |
| Reports / publication | reports_artifacts_metadata · 1 851 | the report detail read is a typed PROTECTED_PRODUCER state (BR-21, R2) |
| Shared limits | none | **no occupancy read exists in the 23 contracts**, so there is nothing to inventory; request R4 (BR-12 / BR-74) |
| Navigation | runtime_capabilities (journey, inside foundation) | the Journey has no AI Native entry (R7); not a field gap |

### 10.2 Runtime: what the cell's reads returned

The cell half was not done by calling the reads: every research read needs a signed-in session, and obtaining one means handling an identity's credential, which this docs pass does not do. Instead the runtime half reads the evidence the 45b95065 cell already holds: the receipts listed in `REAL_BROWSER_E2E_REPORT.md` (sha256-16 re-computed on the server, all equal) and their redacted `.shareable.json` copies (assertions, exposure-row lists, network logs). No authenticated call was made and nothing on the cell changed.

The receipts carry, per agent read, the tool outcome and the upstream operation of each exposure row; they do not carry the read payloads. So the runtime comparison is per group and per operation; **runtime field counts (present / missing / extra fields in a real answer) cannot be computed from this evidence** and stay NOT_RUN.

| group | agent tool(s) | agent outcome on the cell | operations with an exposure row (receipt) | browser reads of the same data (network log, 200 unless noted) |
|---|---|---|---|---|
| alpha_source_version | `research.read_alpha` | SUCCEEDED (J07); the REAL reader returns a typed absence `NOT_AVAILABLE_IN_PROCESS` by code (`AN/context/readers/alpha.ts:88-105`, test `ai-native-readers-1.spec.ts:327`); the payload is not in the receipt | `researchAlphaRegistryListV1` (J07) | `GET /api/v1/research/alphas` (J01, manual path) |
| runtime_capabilities | `research.read_capabilities` | SUCCEEDED (J07); atlas absent by code | `researchJourneyGetV1` (J07) | atlas, setup-options, version-options, window-suggestions (J01, manual); journey (J12) |
| data_requested_spec | `research.read_run_spec` | SUCCEEDED (J07); REAL receipt card (J05) and tool receipt (J11) | `researchRunRequestedSpecGetV1` (J05, J07, J11) | requested-spec (J04, J05, J07, J08); catalog-v2 (all 14 browser receipts); bar-metadata not called |
| run_library_progress | `research.list_runs`, `research.read_run_progress`, `research.search_lexical` | SUCCEEDED (J07: runs, lexical, progress) | `researchRunLibraryListV1`, `researchRunLibrarySparklineV1` (J07) | `GET /api/v1/quantbt/runs` (12 receipts); progress (J01, J04, J08, QF-04-15) |
| evidence_claims | `research.read_evidence`, `research.read_evidence_bundle` | SUCCEEDED (J07 bundle); REAL receipt card (J05) | `researchEvidenceHubGetV1` (J05, J07) | Hub (J01, J04, J05, J07, J08); current-source evidence (J01, J04, J08) |
| split_folds | `research.read_split` | SUCCEEDED (J07) | `researchSplitDetailGetV1` (J07) | none |
| search_trials | `research.read_search` | **FAILED READ_UNAVAILABLE** (J07, on 1-trial p17 runs; the upstream code is not in the receipt) | none | none |
| freeze_selection | `research.read_freeze` | SUCCEEDED (J07); REAL receipt card (J05) and tool receipt (J11) | `researchFreezeDetailGetV1` (J05, J07, J11) | none |
| execution_replay_native | `research.read_replay` | SUCCEEDED (J07) | `researchReplayDetailGetV1` (J07) | none |
| series_episodes | `research.read_series` | SUCCEEDED (J07) | `researchEvidenceSeriesGetV1` (J07) | evidence series (J01, J04, J08) |
| compare_lineage | `research.read_compare`, `research.read_lineage` | SUCCEEDED (J07 compare and lineage); lineage also a REAL receipt card (J05) and tool receipt (J11) | `researchCompareGetV1` (J07), `researchAttemptLineageGetV1` (J05, J07, J11) | `GET /api/v1/research/alphas/{alpha}/compare` **404** on the Research Compare page (J07) |
| reports_artifacts_metadata | `research.read_release_candidate` (report detail is a typed PROTECTED_PRODUCER state) | **FAILED READ_UNAVAILABLE** for the release candidate (J07; the cell has `FEATURE_RESEARCH_RELEASE_CANDIDATES` OFF); the report call was `DENIED TOOL_NOT_IN_TASK_SUBSET` (J07) | none | report (J01, manual path, 6 headline values = `GET /report`) |

Receipts: J05 `QE-J05-agent-actions` `e036d67c14abd2f8`, J07 `QE-J07-protocol-readout` `a63375729c264f75`, J11 `QE-J11-long-context` `cf4d40b3477e1af0`, J01 `QE-J01-manual-delta-ai-native-ON` `051ff9ffea615d58` / `-OFF` `2b5735708bfc5958`, J04 `b8c3d50821d08716`, J08 `f99576c8686decad`, J12 `a6507cdb3a78b3ff`, QF-04-15 `4dd11a5b2d9e2231`.

Runtime result (group level, 12 groups): 10 groups answered SUCCEEDED for their agent tool on real readers (in alpha_source_version the answer is a typed absence, not data); 2 did not (search_trials `FAILED READ_UNAVAILABLE`; reports_artifacts_metadata: release candidate `FAILED READ_UNAVAILABLE`, report `DENIED`). 12 distinct research operations wrote exposure rows (all named in J07; J05 and J11 add none). Field level: NOT_RUN (payloads not recorded). Section 6's "real READ_RECEIPT NOT_RUN" stays true at field level; at group level the receipts above are the first runtime evidence.

What would close the runtime half: a receipt field that records, per agent read, the returned top-level field paths (or their digest against the manifest's `field_id` set) with typed absences, written by the cell's receipt writer; or a scripted read-only pass run by the cell owner with the identity credentials kept in the owner-only store.

### 10.3 Runtime field counts on the cell, 2026-11-02 (hand-written, S12-P30)

Read of `a203d826` by `QE-P30d-rag-runtime` `22f5395ce4b1b50c`, read-only SQL on `ai_native.checkpoints` and `ai_native.events`; rerun `qe-p30d-cell-counts`. Stored tool results of the manifest's tools: 599 of 905 TOOL_RESULT rows, each joined to its one tool.call.completed. Paths compare a tool's returned JSON with the manifest paths of its operations; `$` alone and Problem rows are left out.

| tool | calls | succeeded | truncated | unparsed | manifest paths | present | missing | extra |
|---|---|---|---|---|---|---|---|---|
| research.list_runs | 47 | 45 | 41 | 0 | 225 | 149 | 76 | 12 |
| research.read_alpha | 46 | 44 | 0 | 0 | 0 | 0 | 0 | 127 |
| research.read_capabilities | 46 | 46 | 46 | 0 | 409 | 11 | 398 | 54 |
| research.read_compare | 42 | 40 | 6 | 0 | 544 | 113 | 431 | 8 |
| research.read_evidence | 22 | 16 | 0 | 0 | 1155 | 5 | 1150 | 65 |
| research.read_evidence_bundle | 45 | 41 | 41 | 0 | 1492 | 169 | 1323 | 87 |
| research.read_freeze | 21 | 18 | 18 | 0 | 673 | 158 | 515 | 17 |
| research.read_lineage | 25 | 25 | 23 | 0 | 295 | 237 | 58 | 14 |
| research.read_release_candidate | 41 | 0 | 0 | 0 | 225 | 0 | 225 | 0 |
| research.read_replay | 41 | 39 | 0 | 0 | 1553 | 56 | 1497 | 15 |
| research.read_report | 41 | 0 | 0 | 0 | 1346 | 0 | 1346 | 0 |
| research.read_run_progress | 42 | 39 | 0 | 0 | 35 | 24 | 11 | 12 |
| research.read_run_spec | 21 | 18 | 0 | 0 | 11 | 1 | 10 | 66 |
| research.read_search | 36 | 12 | 8 | 0 | 1041 | 551 | 490 | 103 |
| research.read_series | 42 | 40 | 0 | 0 | 216 | 17 | 199 | 16 |
| research.read_split | 41 | 39 | 39 | 0 | 591 | 180 | 411 | 70 |

| group | manifest rows | catalog READ_IN_PROCESS | rows seen at runtime |
|---|---|---|---|
| alpha_source_version | 12 | 4 | 0 |
| runtime_capabilities | 1032 | 35 | 11 |
| data_requested_spec | 300 | 11 | 1 |
| run_library_progress | 964 | 200 | 151 |
| evidence_claims | 2800 | 2260 | 216 |
| split_folds | 647 | 506 | 218 |
| search_trials | 1090 | 820 | 590 |
| freeze_selection | 870 | 570 | 213 |
| execution_replay_native | 1380 | 1008 | 95 |
| series_episodes | 273 | 176 | 58 |
| compare_lineage | 1159 | 987 | 352 |
| reports_artifacts_metadata | 1851 | 199 | 0 |
| all groups | 12378 | 6776 | 1905 |

Tool outcomes, all tools (tool.call.completed): DENIED 80; FAILED 90; SUCCEEDED 735. Exposure_events by channel, policy: PROMPT EXPOSURE_REQUIRES_REVIEW 430 (complete 0, truncated 0); SUMMARY EXPOSURE_REQUIRES_REVIEW 73 (complete 73, truncated 0); TOOL EXPOSED 282 (complete 282, truncated 0); TOOL EXPOSURE_REQUIRES_REVIEW 403 (complete 1, truncated 223). Exposure_events source_kind: REAL 1188; 24 operations, 19 groups, 97 sessions. Lexical_index rows 927, builds 12, observed terms 8.

Reading: 1905 of 12378 manifest rows have been seen in a real tool result, against 6776 the catalog counts READ_IN_PROCESS. The two sets are not nested: a seen row can sit in another typed state, such as NOT_UNDERSTOOD. This is what the specs on this cell asked, not a limit of the tools: a missing path can be an uncalled branch, an empty array, a null, or a reader's trim. A stored result is what the model was handed, not the upstream answer. `research.read_alpha` maps to no reader operation of the manifest, so `alpha_source_version` reads 0 whatever it returned. `read_report` succeeded on no call and `reports_artifacts_metadata` reads 0 (BR-21). Section 6's `real READ_RECEIPT NOT_RUN` and the header's `runtime: NOT_RUN` are out of date at field level for the catalog's read tools. No quality of retrieval or of an answer is measured.
