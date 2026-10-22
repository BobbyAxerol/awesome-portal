# QUANTBT_RAG_DATA_COVERAGE · AI Native Loop ANX-00 (re-diffed on Bobby baseline)

```text
status:            PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22)
package:           A2 (re-diffed by R2)
source_commit:     7818d5631e0da37563bca5715fd46d40b66ef1de (SNAP = primus-origin/docs/research-loop-plan)
previous_build:    d3d99f26 · mapping_version 0.1.0 · 5158 fields
mapping_version:   0.2.0 (this build) · current 0.3.0 with evaluation_cases, sha256-16 3bfccbd0f7369fc1, 12650 lines (S2-D1, §5.5)
manifest:          tmp/ai-native-impl/quantbt_rag_field_manifest.json (sha256-16 88e9f83cbc485944, 12586 lines)
builder:           tmp/ai-native-impl/tools/build_manifest.py <pristine 7818d563 root> <out> --source-commit 7818d5631e0da37563bca5715fd46d40b66ef1de --mapping-version 0.2.0 --expect-files 23
authority:         V11 §12.6 · §12.7 · §12.8 ; PACK:docs/screens/05_read_results.md §6 ; PACK:docs/03_BACKEND_DEPENDENCIES.md §6
runtime:           nothing was called; every count below is a contract-level catalog count, not a retrieval or runtime receipt
```

Baseline: 7818d5631e0da37563bca5715fd46d40b66ef1de (primus-origin/docs/research-loop-plan), re-diffed 2026-10-22 from d3d99f26

This document is the catalog-coverage layer of the three levels in V11 §12.6. It says nothing about retrieval or prompt coverage. Every number is computed from the manifest by the script in §3; nothing is counted by hand. `SNAP` means the baseline tree at 7818d563.

Builder changes for this build, all optional and documented in the script header: `--openapi-dir`, `--source-commit`, `--mapping-version`, `--expect-files`; 16 new operations mapped to groups in `OP_GROUP_R2`, every one flagged `group_basis [SUY RA]`; refs that point inside a schema are followed; placeholder texts read the contract count and the episode tokens from the tree. Run without options on the d3d99f26 archive, the script reproduces the 0.1.0 manifest byte for byte (`cmp` = identical), so classification rules are unchanged.

## 1. Source surface and classification rules

Inventoried surface:

| Source | What was read | Locator |
|---|---|---|
| 23 research contracts | every 2xx and error response body, every SSE event schema, `components.schemas` coverage check | `SNAP:packages/contracts/openapi/research-*.openapi.json` |
| Metric registry v1, v2, v3 | 19 definitions copied into `metric_vocabulary`; file unchanged since d3d99f26 | `SNAP:apps/control-api/src/research/evidence-metric-registry.ts:29` … `:196` |
| Retained artifact tables | `observations`, `folds`, `trials`, `candidates`, `selection` | `SNAP:apps/portal/backend/src/portal_api/services/current_source_artifacts.py` table registry |
| What-if and receipt tables | `whatif_results`, `run_receipt` | `SNAP:apps/portal/backend/src/portal_api/services/research_whatif_retention.py` · `SNAP:apps/portal/backend/src/portal_api/services/research_retained_receipt.py` |
| Artifact documents | 11 small documents, `source_coverage` shape expanded | `SNAP:apps/portal/backend/src/portal_api/services/current_source_artifacts.py` `write_small_document` calls |
| OOS analytics writer | used only to confirm what the Hub republishes | `SNAP:apps/portal/backend/src/portal_api/services/research_evidence_metrics.py` `def oos_analytics` |

Artifact locators carry exact lines inside each manifest row; they are found by anchor text, not by fixed line numbers.

Correction: the 2026-10-19 table said 20 registry definitions; the builder extracted 19 on d3d99f26 and 19 on 7818d563 (`metric_vocabulary` length; `grep -c 'key: "[A-Z_]*".*label: '` = 19 on both). CORRECTED 20 → 19.

Rule precedence used by the builder for `consumer_state`:

| # | Condition | consumer_state | Basis |
|---|---|---|---|
| 1 | V11 group with a data family SNAP does not publish | `NOT_PUBLISHED_IN_SCOPE`, one placeholder `<group>.<family>.NOT_PUBLISHED` | brief A2 · V11 §12.6 |
| 2 | path exists only in a sealed artifact table or document | `READY_ARTIFACT_READER` | brief A2 |
| 3 | `deprecated: true` in the contract | `DEPRECATED` | V11 §12.6 |
| 4 | an operation returns it and semantics come from an openapi `description`, the metric registry or a sibling `unit` | `READY_STRUCTURED` | brief A2 |
| 5 | an operation returns it, no description, but the type is self-describing: closed enum or const, id or digest or cursor, UTC timestamp, boolean, container, reason code, display text | `READY_STRUCTURED` with `semantics_basis` STRUCTURAL / CLOSED_VOCABULARY / REASON_CODE / DISPLAY_TEXT | [ĐỀ XUẤT] |
| 6 | an operation returns it, no description, and it is a number, decimal string, integer or free string | `PUBLISHED_BUT_SEMANTICS_PENDING` | brief A2 · V11 §12.6 |

Rule 5 is a proposal. Read literally, the brief makes every field without a `description` semantics pending; that figure is printed in §3 as `strict_rule_pending_api` so the reviewer can choose. Unit names inside a field name such as `_fraction` go to `unit` with `unit_basis: "NAME_SUFFIX [SUY RA]"` but do not lift a numeric field to READY.

`POLICY_EXCLUDED` is not used because SNAP has no policy locator. `policy_scope` is `workspace` when every operation that reads the field has a `workspace_id` query; commands without that query and every artifact path read `workspace [SUY RA]`. `scope` is inferred from path tokens and schema names, so the whole column stays [SUY RA] until Bobby confirms.

Vocabulary extensions versus the brief template, all [ĐỀ XUẤT]: `field_type` adds `string`, `number`, `null`; `scope` adds `platform` for Atlas and Journey; each entry also carries `semantics_basis`, `unit_basis`, `owner_relative_path`, `response_root`, `response_status`, `operation_kind`.

## 2. Coverage by V11 §12.6 group

V11 §12.6 lists twelve groups; the A2 brief says eleven. All twelve are kept, see GAP-A2-17. State columns: RS `READY_STRUCTURED`, PSP `PUBLISHED_BUT_SEMANTICS_PENDING`, RAR `READY_ARTIFACT_READER`, NPIS `NOT_PUBLISHED_IN_SCOPE`, DEP `DEPRECATED`. Operations added since d3d99f26 are marked `*`.

| group | contracts/artifacts that publish it | field count | states breakdown | diagnostics this group unlocks | gaps |
|---|---|---|---|---|---|
| alpha_source_version · Alpha/source/version | `alpha-import`: researchAlphaRegistryListV1, researchAlphaImportParseV1, researchAlphaImportGatesV1, researchAlphaImportRegisterV1, researchAlphaActivateV1 · documents `source_strategy`, `source_contract` · PACK §6 T02, T04 | 12 | RS 4 · PSP 5 · RAR 2 · NPIS 1 | mechanism, invariants, schema-correct source per V11 §12.6 row 1 · "what is better in the new version" and "was this direction tried" per V11 §12.8 rows 1 and 5 | GAP-A2-02, GAP-A2-09, GAP-A2-12 |
| runtime_capabilities · Runtime/capabilities | `foundation`: researchEngineAtlasGetV1, researchJourneyGetV1 [SUY RA] · `preflight`: researchPreflightCreateV1, researchPreflightGetV1 · `run-create`: researchP04DeltaBindingInstallV1 [SUY RA] · `run-setup`*: researchRunVersionOptionsGetV1, researchRunSetupOptionsGetV1, researchRunWindowSuggestionPostV1 [SUY RA] · PACK §6 X01, T05 | 1032 | RS 681 · PSP 351 | pick a valid test without guessing semantics per V11 §12.6 row 2 · gate and admission reasons for "why no trades" per V11 §12.8 row 2 | GAP-A2-01, GAP-A2-05 |
| data_requested_spec · Data and requested spec | `preflight`: researchDatasetCatalogGetV1 · `progress`: researchRunRequestedSpecGetV1 · `dataset-index`*: researchDatasetCatalogGetV2, researchDatasetSymbolsGetV1, researchDatasetBarMetadataGetV1, researchDeclarationEstimatePostV1 [SUY RA] · document `source_config` · PACK §6 T03, T06 | 300 | RS 234 · PSP 65 · RAR 1 | reproduce conditions and check comparability per V11 §12.6 row 3 · fee, window and sizing confound check per V11 §12.8 row 1 | GAP-A2-01, GAP-A2-02 |
| run_library_progress · Run library/progress | `progress`: researchProgressGetV1, researchProgressStreamV1 with 5 SSE events, researchProgressConsoleGetV1, researchProgressCancelV1 · `run-library`: researchRunLibraryListV1 · `run-create`: researchRunCreateV1 · PACK §6 X02, T06 | 964 | RS 784 · PSP 180 | separate technical failure from research result, keep rejected and skipped attempts per V11 §12.6 row 4 · failures for "why no trades" per V11 §12.8 row 2 | GAP-A2-01, GAP-A2-03 |
| evidence_claims · Evidence/claims | `evidence`: researchEvidenceHubGetV1 with `metrics[]` registry v1/v2 and `oos_performance` registry v3 · `current-source`: researchCurrentSourceEvidenceGetV1 · `window-execution`*: researchWindowAnalyticsGetV1 [SUY RA] · document `source_metrics` · PACK §6 T07 · C06 | 2800 | RS 2260 · PSP 536 · RAR 1 · NPIS 3 | read results in the right scope, never lift calibration into OOS per V11 §12.6 row 5 · evidence part of V11 §12.8 row 1 | GAP-A2-01, GAP-A2-08, GAP-A2-11, GAP-A2-14 |
| split_folds · Split/folds | `split`: researchSplitDetailGetV1 · `current-source`: researchCurrentSourceSplitGetV1 · table `folds` · document `source_selected_fold_metrics` · PACK §6 X03 | 647 | RS 506 · PSP 132 · RAR 8 · DEP 1 | weak and strong folds under the causal schedule per V11 §12.6 row 6 · weak folds for "add a regime filter?" per V11 §12.8 row 4 | GAP-A2-01, GAP-A2-03, GAP-A2-10, GAP-A2-11 |
| search_trials · Search/trials | `search`: researchSearchDetailGetV1 with optional `native_search` · `current-source`: researchCurrentSourceSearchGetV1 with importance, interactions, pruned facts, sampler evidence · table `trials` · PACK §6 X03 | 1090 | RS 820 · PSP 264 · RAR 6 | sensitive regions, search pathology, parameter interactions per V11 §12.6 row 7 · "which parameter is fragile" per V11 §12.8 row 3 | GAP-A2-01, GAP-A2-03 |
| freeze_selection · Freeze/selection | `freeze`: researchFreezeDetailGetV1, researchFreezeVerifyPostV1 with optional `native_freeze` · `current-source`: researchCurrentSourceFreezeGetV1, researchCurrentSourceWhatIfEvaluatePostV1 · tables `candidates`, `selection`, `whatif_results` · document `whatif_results` · PACK §6 X03 | 870 | RS 658 · PSP 196 · RAR 16 | explain selection, plateau versus peak inside artifact limits per V11 §12.6 row 8 · selection and what-if part of V11 §12.8 row 3 | GAP-A2-01, GAP-A2-03 |
| execution_replay_native · Execution/replay/native facts | `replay`: researchReplayDetailGetV1 · `current-source`: researchCurrentSourceReplayGetV1, researchCurrentSourceReplayTransitionsGetV1, researchCurrentSourceReplayChildAuditGetV1 · `child-audit-companion`*, `fixed-replay-companion`*, `window-execution`* researchNativeExecutionRecordsGetV1 [SUY RA] · column `observations.bar_json` · document `source_account_contract` · PACK §6 X04 | 1380 | RS 1008 · PSP 368 · RAR 2 · NPIS 2 | timing, sizing, turnover without inferring fills per V11 §12.6 row 9 · target and execution facts for "why no trades", cost and turnover for the regime question per V11 §12.8 rows 2 and 4 | GAP-A2-01, GAP-A2-03, GAP-A2-07 |
| series_episodes · Series/episodes | `evidence`: researchEvidenceSeriesGetV1 · `current-source`: researchCurrentSourceEvidenceSeriesGetV1 · `run-library`: researchRunLibrarySparklineV1 · `window-execution`*: researchWindowObservationsGetV1 [SUY RA] · table `observations` · `drawdown_episodes` blocks · PACK §6 T07 | 273 | RS 176 · PSP 87 · RAR 8 · NPIS 2 | shape analysis without rebuilding metrics from sampled series per V11 §12.6 row 10 · drawdown episodes now published; market or regime episodes still absent for the regime question per V11 §12.8 row 4 | GAP-A2-01, GAP-A2-06, GAP-A2-08 |
| compare_lineage · Compare/lineage | `attempt-lineage`: researchAttemptLineageGetV1 · `compare`: researchCompareGetV1 · `window-execution`*: researchWindowCompareGetV1 [SUY RA] · PACK §6 X05 | 1159 | RS 987 · PSP 172 | learn across versions, find confounds and untried gaps per V11 §12.6 row 11 · V11 §12.8 rows 1 and 5 | GAP-A2-01 |
| reports_artifacts_metadata · Reports/artifacts/metadata | `report`: 4 operations with optional `native_report` · `release-candidate`: 4 operations · `release-candidate-publication`: 3 operations incl. researchAlphaVersionPublicationGetV1* · `final-audit`*: 2 operations [SUY RA] · documents `source_manifest`, `source_coverage` with 6 sub-paths, `current_source_summary`, `run_receipt` · table `run_receipt` · PACK §6 X06 | 1851 | RS 1504 · PSP 334 · RAR 13 | reopenable evidence for audit and reproduction per V11 §12.6 row 12 | GAP-A2-01, GAP-A2-04, GAP-A2-12 |
| **total** | 23 contracts · 63 operations · 7 artifact tables · 11 artifact documents | **12378** | RS 9622 · PSP 2690 · RAR 57 · NPIS 8 · DEP 1 | | |

Error bodies are counted once per contract and root schema; a shared `Problem` root sits in the group of its first operation. Command responses are included and marked `operation_kind: "command"` because they cannot be re-read later for retrieval. A path shared by several operations sits in the group of its first successful read, so the 16 new operations also enlarge groups through shared schemas.

### 2.0 Delta versus the previous build

Previous build: d3d99f26, mapping_version 0.1.0, 5158 fields (`python3 -I tools/denominator.py` on the 0.1.0 manifest). This build: 7818d563, mapping_version 0.2.0.

| metric | d3d99f26 · 0.1.0 | 7818d563 · 0.2.0 | delta |
|---|---|---|---|
| contracts | 17 | 23 | +6 |
| operations | 47 | 63 | +16 |
| fields total | 5158 | 12378 | +7220 |
| READY_STRUCTURED | 4047 | 9622 | +5575 |
| PUBLISHED_BUT_SEMANTICS_PENDING | 1045 | 2690 | +1645 |
| READY_ARTIFACT_READER | 57 | 57 | 0 |
| NOT_PUBLISHED_IN_SCOPE | 8 | 8 | 0 |
| DEPRECATED | 1 | 1 | 0 |
| POLICY_EXCLUDED | 0 | 0 | 0 |
| schema paths without placeholders | 5150 | 12370 | +7220 |
| API paths | 5093 | 12313 | +7220 |
| component schemas | 507 | 834 | +327 |
| reached from responses | 470 | 717 | +247 |
| unreferenced schemas | 3 | 79 | +76 |
| strict_rule_pending_api | 4764 | 11761 | +6997 |
| unresolved items | 42 | 146 | +104 |
| alpha_source_version | 12 | 12 | 0 |
| runtime_capabilities | 720 | 1032 | +312 |
| data_requested_spec | 43 | 300 | +257 |
| run_library_progress | 651 | 964 | +313 |
| evidence_claims | 386 | 2800 | +2414 |
| split_folds | 349 | 647 | +298 |
| search_trials | 625 | 1090 | +465 |
| freeze_selection | 566 | 870 | +304 |
| execution_replay_native | 582 | 1380 | +798 |
| series_episodes | 112 | 273 | +161 |
| compare_lineage | 591 | 1159 | +568 |
| reports_artifacts_metadata | 521 | 1851 | +1330 |

API paths per new contract in this build: child-audit-companion 69, dataset-index 257, final-audit 40, fixed-replay-companion 59, run-setup 270, window-execution 711. The largest growth inside old contracts: current-source 1538 → 4035, evidence 195 → 1184, report 292 → 1366, all from additive blocks such as `enriched_analysis`, `summary_analytics_v2`, `run_declaration`, `native_report`. Counted from `producer_contract_ref` of each manifest row.

### 2.1 C06 metric contract versus SNAP

PACK:docs/screens/05_read_results.md §6 defines C06: `PRESENT` with `metric_id`, `value_decimal`, `unit`, `evidence_ref`, or `PENDING` / `NOT_PUBLISHED` / `NOT_APPLICABLE` with `metric_id`, `native_reason_code`, `source_ref`. The A2 brief cites §5; the C06 text is in §6. The registry file is unchanged since d3d99f26, so this mapping still holds.

| C06 element | SNAP path in the manifest | Note |
|---|---|---|
| `metric_id` | `evidence_claims.evidence.EvidenceHub.metrics[*].key` and `.oos_performance.metrics[*].key` | registry keys, `metric_vocabulary` |
| `value_decimal` | `...metrics[*].value` as `decimal_string` | kept as published, never re-parsed into float |
| `unit` | `...metrics[*].unit` | registry units CURRENCY, FRACTION, COUNT, RATIO |
| `native_reason_code` | `...metrics[*].availability.reason_code` | |
| state | `...metrics[*].availability.state` ∈ AVAILABLE, NOT_PUBLISHED, PENDING_SOURCE_CALLBACK, LEGACY_METADATA_ONLY, NOT_APPLICABLE | two SNAP states have no C06 twin, GAP-A2-14 |
| `evidence_ref` lane and revision | `EvidenceHub.revision`, `.etag`, `.read_authority` | |

PACK spec 05 §6 says `sharpe` comes from `metrics[]`. In SNAP, `metrics[]` holds registry v1/v2 keys and Sharpe is `OOS_SHARPE` under `oos_performance.metrics`, per `SNAP:apps/control-api/src/research/evidence-metric-registry.ts:166`. The baseline also publishes `enriched_analysis.facts.metrics.*` on the Hub and the retained lane; those are separate values with their own availability, and the C06 wrapper must not merge them with registry metrics `[ĐỀ XUẤT]`. Recorded as GAP-A2-14.

## 3. Denominator

Computed from the manifest only. The script is `tools/denominator.py`:

```python
# python3 -I tools/denominator.py quantbt_rag_field_manifest.json
import collections, json, sys
m = json.load(open(sys.argv[1]))
rows = [f for g in m["groups"] for f in g["fields"]]
paths = [f for f in rows if not f.get("placeholder")]
api = [f for f in paths if f.get("operation_kind") != "artifact_internal"]
art = [f for f in paths if f.get("operation_kind") == "artifact_internal"]
six = {"READY_STRUCTURED", "READY_ARTIFACT_READER", "PUBLISHED_BUT_SEMANTICS_PENDING",
       "NOT_PUBLISHED_IN_SCOPE", "DEPRECATED", "POLICY_EXCLUDED"}
classified = [f for f in paths if f["consumer_state"] in six]
soft = {"STRUCTURAL", "CLOSED_VOCABULARY", "REASON_CODE", "DISPLAY_TEXT [SUY RA]"}
strict_pending = [f for f in api if f["consumer_state"] == "PUBLISHED_BUT_SEMANTICS_PENDING"
                  or (f["consumer_state"] == "READY_STRUCTURED" and f["semantics_basis"] in soft)]
cov = m["component_schema_coverage"]
print("contracts", len(m["contracts"]))
print("component_schemas", sum(c["component_schemas"] for c in cov.values()),
      "reached", sum(c["reached_from_responses"] for c in cov.values()),
      "request_only", sum(len(c["request_body_only"]) for c in cov.values()),
      "parameter_only", sum(len(c["parameter_only"]) for c in cov.values()),
      "unreferenced", sum(len(c["unreferenced"]) for c in cov.values()))
print("schema_paths", len(paths), "api", len(api), "artifact", len(art))
print("classified", len(classified), f"{100 * len(classified) / len(paths):.1f}%")
print("states", dict(collections.Counter(f["consumer_state"] for f in rows)))
print("placeholders", len(rows) - len(paths))
print("strict_rule_pending_api", len(strict_pending))
print("unresolved_items", len(m["unresolved"]))
```

Output at mapping_version 0.2.0 on 7818d563:

```text
contracts 23
component_schemas 834 reached 717 request_only 26 parameter_only 12 unreferenced 79
schema_paths 12370 api 12313 artifact 57
classified 12370 100.0%
states {'READY_STRUCTURED': 9622, 'PUBLISHED_BUT_SEMANTICS_PENDING': 2690, 'READY_ARTIFACT_READER': 57, 'NOT_PUBLISHED_IN_SCOPE': 8, 'DEPRECATED': 1}
placeholders 8
strict_rule_pending_api 11761
unresolved_items 146
```

Denominator statement: 12370 schema paths were inventoried, 12313 from response bodies and SSE events of the 23 contracts and 57 from retained artifacts; 12370 of 12370 carry one of the six consumer states, so the V11 §12.6 catalog exit gate reads 100% classified. That figure does not hide missing families: 8 placeholder rows name what SNAP does not publish, 2690 published paths still need semantics from Bobby, and 13 external `$ref` targets stay opaque because the builder does not expand them. 1 field is deprecated. Arrays use `[*]` and dynamic maps are one entry with `additionalProperties: true`, so no row of any payload was counted.

The 146 unresolved items split into 79 unreferenced component schemas, 43 union-typed fields, 13 external refs, 8 opaque bodies and 3 producer-internal notes. Under the literal brief rule, 11761 of 12313 API paths would be semantics pending.

Placeholders re-verified on 7818d563: `event_episodes` stays NOT_PUBLISHED because the only episode tokens are `drawdown_episodes` and `open_episode_present`; `audited_fills` and `route_ledger` stay NOT_PUBLISHED for the retained current-source lane (`SNAP:apps/portal/backend/src/portal_api/services/current_source_artifacts.py:289-290`, `:1067-1069`) while the native lane publishes FILL rows through researchNativeExecutionRecordsGetV1; `benchmark_return`, `funding_total`, `oos_sharpe_decay` stay NOT_PUBLISHED in the unchanged registry (`SNAP:apps/control-api/src/research/evidence-metric-registry.ts:39`, `:44`, `:196-197`); `rolling_beta_63` stays a typed absence; `authorized_source_bytes_read` stays absent.

## 4. Gaps

Owner T thanhvuong, P Bobby provider bridge, Q Bobby QuantBT/platform. Category per V11 §15.4.

| id | owner | category | gap | locator | affected action or test |
|---|---|---|---|---|---|
| GAP-A2-01 | Q | Q_UPSTREAM_REQUEST | 2690 published paths have no description, registry entry or unit sibling; 943 are decimal strings such as `replay.rows[*].bar.fee`, `passport.initial_equity`, `fold_verdicts.rows[*].decay` | manifest rows with `consumer_state` PSP | RAG may show them raw but may not state an economic conclusion, V11 §12.6 |
| GAP-A2-02 | T | T_IN_SCOPE | external schemas `research-alpha-import.v1.schema.json` and `research-requested-spec.v1/v2.schema.json` exist in the baseline tree and already existed at d3d99f26, CORRECTED; the builder keeps the 13 refs opaque, so the 5 alpha-import response bodies are one entry each. Expanding them is a builder change `[ĐỀ XUẤT]` | `SNAP:packages/contracts/schemas/research-alpha-import.v1.schema.json` · `research-alpha-import.openapi.json#/components/schemas/ResearchAlphaSourceV1` | next mapping_version |
| GAP-A2-03 | Q | Q_UPSTREAM_REQUEST | artifact tables and documents have no consumer reader route; `reader_href` is typed `null` | `SNAP:packages/contracts/openapi/research-progress.openapi.json#/components/schemas/ProgressRetainedArtifact` `reader_href` type null | 57 RAR paths stay producer-internal until a named reader contract exists; companions and window pages cover parts of `observations` through typed pages |
| GAP-A2-04 | Q | Q_UPSTREAM_REQUEST | 10 artifact documents have no declared inner schema | `SNAP:apps/portal/backend/src/portal_api/services/current_source_artifacts.py` `write_small_document` calls | documents can be cited by name only |
| GAP-A2-05 | T | T_IN_SCOPE | Journey, P04 binding install, run create and the 16 new operations are grouped by judgement; 1586 rows carry `group_basis [SUY RA]`, was 75 | manifest `group_basis: "[SUY RA]"`; `tools/build_manifest.py` `OP_GROUP_R2` | confirm at NA-02 |
| GAP-A2-06 | T | T_IN_SCOPE | no market event or regime episodes in any research contract; only drawdown episodes are published; regime episodes would come from the AI Native market-context module [ĐỀ XUẤT] | PACK:docs/03_BACKEND_DEPENDENCIES.md §6 row N08; placeholder `series_episodes.event_episodes.NOT_PUBLISHED` | regime-filter diagnostic, V11 §12.8 row 4 |
| GAP-A2-07 | Q | Q_UPSTREAM_REQUEST | audited fills and route ledger declared `SOURCE_UNSUPPORTED_CONFIRMED` on the retained lane; native lane FILL records exist behind REPLAY | `SNAP:apps/portal/backend/src/portal_api/services/current_source_artifacts.py:289-290`; `research-window-execution.openapi.json` `record_kind` | "why no trades" can use native records only when the run is native and REPLAY is on, V11 §12.8 row 2 |
| GAP-A2-08 | Q | Q_UPSTREAM_REQUEST | benchmark return, funding total, OOS Sharpe decay and rolling beta are typed NOT_PUBLISHED | `SNAP:apps/control-api/src/research/evidence-metric-registry.ts:39` · `:44` · `:196` · `research-evidence.openapi.json#/components/schemas/SeriesKind` | no benchmark-relative or funding-adjusted claim |
| GAP-A2-09 | Q | Q_UPSTREAM_REQUEST | no read operation returns authorized source bytes for editor or agent | PACK:docs/03_BACKEND_DEPENDENCIES.md §6 row N16 | Source tab and agent source read |
| GAP-A2-10 | T | T_IN_SCOPE | `SplitDetail.source_absences` is deprecated; read `absence_index` | `research-split.openapi.json#/components/schemas/SplitDetail` | split reader |
| GAP-A2-11 | T | T_IN_SCOPE | union-typed values such as `claim.*.value` boolean or string and `guards.*.value`; consumer needs type guards | manifest `union_types`, 43 unresolved rows, was 18 | evidence and split readers |
| GAP-A2-12 | Q | Q_UPSTREAM_REQUEST | 79 component schemas are declared but unreferenced, was 3; most are copied `EnrichedAnalysis*` blocks, and 28 sit inside `research-dataset-index` where no operation reaches them | `component_schema_coverage.*.unreferenced` | ask whether they are published |
| GAP-A2-13 | T | T_IN_SCOPE | 263 paths come only from command responses and cannot be re-read for retrieval, was 98 | manifest `operation_kind: "command"` | retrieval must persist the receipt it gets |
| GAP-A2-14 | T | T_IN_SCOPE | C06 wrapper must read `metrics[]` and `oos_performance.metrics[]`, map PENDING_SOURCE_CALLBACK and LEGACY_METADATA_ONLY, and keep `enriched_analysis` metrics apart | §2.1 · PACK:docs/screens/05_read_results.md §6 | T07 C06 wrapper, PACK §6 |
| GAP-A2-15 | T | T_IN_SCOPE | every `evaluation_cases` is empty in 0.2.0 | manifest | ANX-02 adds cases; the 5 spec-level ids of PACK:docs/05_ACCEPTANCE.md §1.3 stay spec-level |
| GAP-A2-16 | T | T_IN_SCOPE | `quantbt_summary.py` contributes to the portal summary outside the 23 contracts | `SNAP:apps/portal/backend/src/portal_api/adapters/quantbt_summary.py` | inventory with the registry contracts in a later package |
| GAP-A2-17 | T | T_IN_SCOPE | the A2 brief says 11 groups, V11 §12.6 lists 12 | V11 §12.6 table | none, 12 kept |
| GAP-A2-18 | Q | Q_UPSTREAM_REQUEST | `scope` and `policy_scope` are inferred [SUY RA] | manifest | confirm aggregation level per V11 §12.2 |
| GAP-A2-19 | T | T_IN_SCOPE | read operations without an S2 tool: 20 in the regenerated `RAG_COVERAGE_REPORT.md` §3.1 (the first generator map listed 21; corrected against the executors 2026-10-23), 20 in code once the generator's tool map is aligned with the executors (two window reads are covered by `research.read_replay`, the Run Library sparkline is not read by `research.list_runs`) | `RAG_COVERAGE_REPORT.md` §3.1; `tools/gen_coverage_report.py` `TOOL_OPERATIONS`; INTEGRATION_GAPS BR-27 | fields of those operations are not reachable by the agent; candidate tools for a later wave |
| GAP-A2-20 | Q | Q_UPSTREAM_REQUEST | PortalUser-only reads: alpha registry `list`/`listPage`, progress `read`, engine `atlas`, methodology `claims[]` of the evidence hub, final audit `read`; the in-process readers never fabricate a user | `SNAP:apps/control-api/src/research/alpha-import.service.ts:240`, `:248`; `progress.service.ts:362`; `foundation.service.ts:69`; `evidence.service.ts:391`; `final-audit.service.ts:57`; INTEGRATION_GAPS BR-20 | `research.read_alpha`, atlas half of `research.read_capabilities`, live progress, methodology claims answer `NOT_AVAILABLE_IN_PROCESS` |

No row is `P_CONTRACT_DEPENDENCY`: Research data does not pass through the provider bridge. No row is `OPTIONAL_DISABLED`.

## 5. RAG_COVERAGE_REPORT.md generation rule

`RAG_COVERAGE_REPORT.md` is a view generated from the manifest, not a second hand count, as in the V11 §12.6 output list. [ĐỀ XUẤT] generation rule:

1. The only input is `quantbt_rag_field_manifest.json` at one `mapping_version` and one `source_commit`; the report header prints both with the manifest sha256.
2. The denominator section is the output of the §3 script on that exact file.
3. The group table takes counts per `consumer_state` of each group; no cell is typed by hand.
4. List every `NOT_PUBLISHED_IN_SCOPE` placeholder, every PSP field grouped by group and `gap_ref`, and the whole `unresolved` array.
5. The receipt column is filled only with a Start Receipt and a real runtime receipt per V11 §3.1; before that it prints `NO_RECEIPT · PENDING_BOBBY_BASELINE`.
6. When Bobby publishes new fields per V11 §11.3: rerun the builder, raise `mapping_version`, regenerate the report; CI compares the committed report with the regenerated one and fails on any difference.
7. The report never says "complete" while placeholders or unexpanded external refs remain; it prints the classified ratio next to the count of missing families, per the V11 §12.6 exit gate.

### 5.5 Receipts and the generated report (S2 wave 1, 2026-10-23)

Rule 5 above is now implemented by the generated `RAG_COVERAGE_REPORT.md`; this file keeps the classification rules and the gaps, the report carries every count.

| Item | State |
|---|---|
| Report | `RAG_COVERAGE_REPORT.md`, 526 lines, generated from `quantbt_rag_field_manifest.json` mapping_version 0.3.0, sha256-16 `3bfccbd0f7369fc1`, 12 650 lines; header prints both, no timestamp |
| Regenerate | `python3 -I tools/gen_coverage_report.py` from this folder (default manifest and output next to `tools/`); after a manifest rebuild with `python3 -I tools/build_manifest.py … --keep-evaluation-cases <previous manifest>` so cases survive the rebuild (exit 3 when a case names a vanished field) |
| Check | `python3 -I tools/gen_coverage_report.py --check` exits 1 when the committed report differs from the regenerated one (rule 6); S2-PD rerun 2026-10-23: `Check OK`, exit 0 |
| Receipts column | §6 of the report prints `NOT_RUN`: no real runtime receipt exists yet (BR-04); retrieval and prompt coverage stay `NOT_RUN` until real `READ_RECEIPT` cards are collected from a REAL session |
| Evaluation cases | 52 in `evaluation_cases` per group: 23 DETERMINISTIC, 29 RETRIEVAL; per group DETERMINISTIC / RETRIEVAL: alpha_source_version 1 / 3, runtime_capabilities 2 / 2, data_requested_spec 1 / 2, run_library_progress 3 / 1, evidence_claims 4 / 3, split_folds 2 / 2, search_trials 2 / 2, freeze_selection 1 / 2, execution_replay_native 1 / 3, series_episodes 2 / 3, compare_lineage 2 / 3, reports_artifacts_metadata 2 / 3; 275 fields carry back-references; executed by `apps/control-api/test/ai-native-rag-eval.spec.ts` (56 tests PASS). GAP-A2-15 is addressed by 0.3.0 |
| Business questions | BQ-1 EV-CMP-03, BQ-2 EV-ERN-02, BQ-3 EV-SRT-03, BQ-4 EV-SPF-03, BQ-5 EV-CMP-05, each with a must-not-conclude note (report §5.3) |
| Uncovered read operations | 21 listed by the first report (20 after the 2026-10-23 map correction: the two window reads are read by `research.read_replay`, `researchRunLibrarySparklineV1` is not read by `research.list_runs`): `researchAlphaVersionPublicationGetV1`, `researchChildAuditCompanionGetV1`, `researchDatasetBarMetadataGetV1`, `researchDatasetCatalogGetV1`, `researchDatasetCatalogGetV2`, `researchDatasetSymbolsGetV1`, `researchDeclarationEstimatePostV1`, `researchFixedReplayObservationsGetV1`, `researchNativeExecutionRecordsGetV1`, `researchPreflightGetV1`, `researchProgressConsoleGetV1`, `researchProgressStreamV1`, `researchReleaseCandidatePublicationGetV1`, `researchReportExportDownloadGetV1`, `researchReportExportStatusGetV1`, `researchRunSetupOptionsGetV1`, `researchRunVersionOptionsGetV1`, `researchRunWindowSuggestionPostV1`, `researchWindowAnalyticsGetV1`, `researchWindowCompareGetV1`, `researchWindowObservationsGetV1`. Correction from the executors (GAP-A2-19, BR-27): `researchWindowObservationsGetV1` and `researchNativeExecutionRecordsGetV1` are read by `research.read_replay`; `researchRunLibrarySparklineV1` is not read by any tool; 20 uncovered in code. The report changes only after `TOOL_OPERATIONS` is aligned and regenerated (F5-07) |
| Reachable share | lowest `data_requested_spec` 3.7 % and `runtime_capabilities` 5.1 %, highest `search_trials` 99.4 %; no group unreachable (report §3, `[SUY RA]` map) |
