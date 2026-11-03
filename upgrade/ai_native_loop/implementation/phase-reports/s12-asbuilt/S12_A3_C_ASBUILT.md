# A3-C as-built · evidence compatibility, coverage, lane, units (FC-02c)

Clone `SP/a3c`, branch `feat/ai-native/anx-00-01-thanhvuong`, base 9d618e51, six local commits (da8a6c1c, 3f38dbff, 2b6beb52, af08d6ac, 1d326689, 8fc2851e). Nothing pushed.
Patch: `a3/C.patch` = `git diff --binary 9d618e51` (378 kB, sha256 `8ebaf0137bd36583`; `git apply --check` is clean on `SP/a3base`).
Logs: `a3/C_logs/` (red and green per item, lanes, tsc). Probe scripts and outputs: `a3/C_f10/`. Manifest build inputs: `a3/C_c6/`. Proposed doc diff: `a3/C_proposed/`.

Environment note: `SP/s12w2/apps/control-api/node_modules` is broken. No package has a `package.json` (for example `pg/` holds only `esm/` and `lib/`), so vitest cannot resolve `pg`. I linked `SP/p30be/apps/control-api/node_modules` instead, the same tree packet D uses. Other packets that link s12w2 will hit the same failure.

## 1. Files changed

The A3 code and the reason are on each line. **[outside]** marks a file outside the `ai-native` paths of COMMON's edit list.

| File | A3 code | Reason |
|---|---|---|
| `apps/control-api/src/ai-native/memory/readout.service.ts` | §8.2 readout lane | The scope lane now comes from the session's lane binding (`laneOfPins`), not a hard-coded `HISTORICAL`. Facts are filtered to that lane. The Hub availability refinement is declared historical-only (`READOUT_AUTHORITY_EVIDENCE_LANES`). |
| `apps/control-api/src/ai-native/memory/readout.logic.ts` | §8.2 | `EvidenceFact.lane`, taken from the card or receipt. Adds `REVIEW_EVIDENCE_LANE` and `factsOfLane`. |
| `apps/control-api/src/ai-native/memory/reviews.service.ts` | §8.2 | The review lane is the declared constant. Review state reads only its own lane's facts, so a current-source revision can no longer make a historical review STALE. |
| `apps/control-api/src/ai-native/context/producer-compat.ts` (new) | C4 | Layered consumer read of producer payloads: envelope and critical fields, unknown keys quarantined as drift, then known fields strict. Includes `producerRefusedMessage`. |
| `apps/control-api/src/ai-native/context/evidence-reader.ts` | C4 | Adds `hubOfProducer` and `hubOrRefusal`. Both the REAL and FIXTURE readers use them. `AiNativeEvidenceReadError.compat` carries the refusal. |
| `apps/control-api/src/ai-native/context/readers/evidence.ts` | C4, §13.2 | The bundle reads the Hub and series through the compat layer. Adds `seriesOfProducer`. |
| `apps/control-api/src/ai-native/context/readers/series.ts` | C4 | The historical series goes through `seriesOfProducer`. |
| `apps/control-api/src/ai-native/context/readers/search.ts` | §13.2 read_search | No `native_limit` is sent any more. A fixed profile becomes the typed absence `FIXED_PROFILE_NO_SEARCH` (NOT_APPLICABLE). |
| `apps/control-api/src/ai-native/gateway/read-tools-1.ts` | C4, §13.2 series count | A producer refusal gives a specific READ_UNAVAILABLE message. The bundle summary names requested and present series kinds. |
| `apps/control-api/src/ai-native/gateway/read-tools-2.ts` | C4 | Same specific refusal message. |
| `apps/control-api/src/ai-native/gateway/tools.ts` | C4 | `research.read_evidence` gives the specific refusal message. |
| `apps/control-api/src/ai-native/context/rag-coverage.ts` | C6 | `RAG_TOOL_VIEW_PATHS` and `upstreamPathOf` (reader-view rebase). Published as `tool_view_paths`. |
| `apps/control-api/src/ai-native/context/packs/skills.ts` | F10a/F10b | Runtime pack `imported_signal_notional_v1` 1.2.0 states the measured unit, timing and refusal. 1.1.0 is retired with content and digest unchanged. |
| `apps/control-api/src/ai-native/context/packs/registry.ts` (**hot, shared**) | F10 | Registers 1.2.0. |
| `apps/control-api/test/ai-native-memory.spec.ts` (**shared**) | §8.2 | New describe block "A3-C · readout lane…" with 4 tests. |
| `apps/control-api/test/ai-native-s12-p2b-consumer.spec.ts` | §8.2 | The fixture scope lacked the `lane` the contract requires. Added it. |
| `apps/control-api/test/ai-native-a3c-producer-compat.spec.ts` (new) | C4 | 8 tests. |
| `apps/control-api/test/ai-native-a3c-field-coverage.spec.ts` (new) | C6 | 5 tests. |
| `apps/control-api/test/ai-native-a3c-runtime-units.spec.ts` (new) | F10 | 3 tests. |
| `apps/control-api/test/ai-native-a3c-wording.spec.ts` (new) | §13.2 | 3 tests. |
| `apps/control-api/test/ai-native-context.spec.ts`, `…-s11-c1.spec.ts`, `…-s12-p2b-packs.spec.ts`, `…-rag-eval.spec.ts` | F10, C6 | Expectations follow pack 1.2.0 (1.1.0 retired, still resolvable) and manifest 0.5.0. No assertion was dropped. |
| `apps/portal/frontend/src/features/ai-native/screens/EvidenceCard.tsx` | §13.2 ETag | Row label is now "agent etag", with `ETAG_RULE` on the value's title. |
| `apps/portal/frontend/src/features/ai-native/state/drafts.ts`, `state/writeIndicator.ts` | F10a | The default template is `sma-regime-example@1.1.0`. |
| `apps/portal/frontend/src/features/ai-native/__tests__/a3cEvidenceEtag.test.tsx` (new), `s12P22aStart.test.tsx`, `writeIndicatorPathA.test.tsx` | §13.2, F10a | New test, plus the template id in two tests. |
| `apps/portal/frontend/e2e/ai-native/real/qe-p15-additive.real-spec.ts` | C4 | Runs the consumer's `hubOfProducer` in the container. Asserts that additive fields are read and reported as drift, that unknown critical states, a breaking version and another run id are refused typed, and that no quarantined key leaks into the read data. |
| `apps/portal/frontend/e2e/ai-native/real/qe-p30d-cell-counts.real-spec.ts` | C6 | Applies the registry's `tool_view_paths` rebase and folds map keys into their map row. |
| `packages/contracts/ai-native/templates/sma_regime_weight.py` (new), `templates/index.json` | F10a | Template `@1.1.0`: weight fixed at 1, plus a sizing note. `@1.0.0` stays byte-identical to the upstream example. |
| `packages/contracts/ai-native/evals/pack-evals.v1.json`, `packs-manifest.v1.json` (**hot, shared, generated**) | F10 | Regenerated with `S7_WRITE_PACKS_MANIFEST=1` on `ai-native-context.spec.ts`. |
| `packages/contracts/ai-native/evals/rag-coverage.v1.json` (**hot, shared, generated**) | C6 | Regenerated with `S11_WRITE_RAG_COVERAGE=1` on `ai-native-s11-c1.spec.ts`. Adds `tool_view_paths`; new denominators. |
| `upgrade/ai_native_loop/implementation/tools/build_manifest.py` **[outside]** | C6 | Adds opt-in `--expand-external` and `--bind-opaque`. Without them the output is byte-identical to the 0.4.0 build (verified with `cmp`). |
| `upgrade/ai_native_loop/implementation/quantbt_rag_field_manifest.json` **[outside]** | C6 | Regenerated as 0.5.0 by the generator from the same 4fd147ee contract snapshot, spliced in the builder's line format by `a3/C_c6/splice_manifest.py`. C.md names this file, but it is not in COMMON's edit list, so the lead needs to accept it. |

No file under `apps/control-api/src/research/**`, `apps/portal/backend/**`, `packages/contracts/openapi/**`, the Python worker, the engine, or the scope guard was edited. No migration was added; 1723680000192 is unused.

## 2. Per item

### Item 1 · readout lane: **done**

- **Cause:** `readout.service.ts:227` (base) hard-coded `lane: HISTORICAL`. Facts were lane-blind, so a CURRENT_SOURCE READ_RECEIPT counted as historical evidence and the other way round. The review's attempt state saw facts from both lanes, so a current-source revision could make a historical review STALE. `nativeFacts` read the Hub (historical) whatever the lane.
- **Fix:**
  - The lane is `laneOfPins` of the session context. That is the same binding the snapshot's `selected.lane` and `PATCH context {lane}` use.
  - Facts carry their lane, and the readout counts only its scope's lane.
  - Reviews declare `REVIEW_EVIDENCE_LANE = HISTORICAL`, because their only evidence read is the scope-only Hub. Review waiting and stale states read only that lane.
  - The Hub availability refinement is declared historical-only and is not made on the current-source lane; the run status poll still runs.
  - The ETag changes with the lane.
- **Tests:** `ai-native-memory.spec.ts` › "A3-C · readout lane from the session binding", 4 tests. Red: 3 failed (`C_logs/item1_red.log`). Green: `item1_green.log`.
- **Not done:** the readout scope still has no `revision` field. Per-run revisions stay in the facts and the review. Adding the field is a contract change I did not need for the fix.

### Item 2 · C4 additive evidence: **done** (consumer side)

- **Cause:** AI Native validated Hub and series bodies with the producer's strict zod schemas (`readers/evidence.ts:214/218`, `FixtureEvidenceReader`, `series.ts:132`). Any additive key or new enum value blanked the whole read as READ_UNAVAILABLE.
- **Fix:** `producer-compat.ts`, in three layers:
  1. **Critical fields.** The envelope and critical fields are the producer's own field schemas (`schema_version`, `read_authority` and `metric_registry_version` as version keys; `run_id` against the run asked for; `revision`, `etag`, `availability`, `readiness`, `as_of_utc_ms`). A failure is a typed refusal: `PRODUCER_BREAKING_VERSION`, `PRODUCER_PROVENANCE_MISMATCH`, `PRODUCER_UNKNOWN_CRITICAL_STATE` or `PRODUCER_CRITICAL_FIELD_INVALID`.
  2. **Unknown keys.** They are removed, guided by the strict schema itself (no `.passthrough()`, no `any`). Each one goes to a bounded quarantine with its path and is counted as coverage drift in process (`producerDrift()`). Quarantined values never enter the read data.
  3. **Known fields.** These are parsed strictly. If an optional component fails (for example an unknown enum inside `core.fold_navigation`), that component is removed and becomes its typed absence. Any other failure is a refusal.
- Tools keep the READ_UNAVAILABLE / EVIDENCE_UNAVAILABLE codes, but the message now names the refusal code and path and says a retry will not help.
- **Tests:** `ai-native-a3c-producer-compat.spec.ts`, 8 tests: old and new shapes, absent optional component, nullable critical facts, decimal string kept, number refused, new enum in a required field, unknown readiness, breaking version, provenance mismatch, malformed or missing critical key, fixture-reader refusal, series. Red: module missing (`item2_c4_red.log`); each additive case also asserts that the old strict parse refused it. Green: `item2_c4_green.log`.
- **Not done:**
  - Drift is counted in process only; it is not exposed through ops metrics.
  - A new enum value inside a required array (a metric's `availability.state`) still refuses the whole Hub, typed. I treat it as critical. An alternative is typed per-cell unknown, but that changes the C06 cell type.

### Item 3 · C6 field rows and coverage: **done**; the doc section is a proposed diff

- **Cause:**
  1. The manifest had no rows below the alpha registry body (an external `$ref` the builder kept opaque, GAP-A2-02) and none under `$.requested_spec.*` (published as an opaque object).
  2. The runtime count compared the tools' reader view (`registry`, `registry_entries`, `identity`) with upstream paths.
- **Fix:**
  - The generator expands external refs found in the tree.
  - `--bind-opaque` binds `RunRequestedSpec.requested_spec` to the published `research-requested-spec.v1|v2` schemas. Basis: the openapi description "Exactly the research.requested-spec.v1 document", and the zod `ResearchRequestedSpecSchema` admits v1 and v2.
  - Manifest 0.5.0: 12 378 → 12 554 rows (+176, 0 removed); `alpha_source_version` 12 → 120, `data_requested_spec` 300 → 368.
  - `rag-coverage.v1.json` was regenerated. `alpha_source_version` reachable 51/120 (READ_IN_PROCESS 43, NOT_UNDERSTOOD 8, COMMAND_NOT_A_READ 66). `data_requested_spec` 79/368.
  - The declared rebase `RAG_TOOL_VIEW_PATHS` is used by the cell-counts spec.
- **Runtime count, measured offline.** I read the stored TOOL_RESULT rows of the 6f305579 cell DB with `BEGIN READ ONLY` (`C_logs/item3_c6_cell_counts.log`):
  - `research.read_alpha`: manifest paths 0 → 46, present 0 → 46.
  - `research.read_run_spec`: manifest paths 11 → 79, present 1 → 54. The 25 missing are route_params of routes no stored spec used, plus two override bounds.
- **Tests:** `ai-native-a3c-field-coverage.spec.ts`, 5 tests. Red at base: 3 of 4 failed (`item3_c6_red.log`); the fifth test was added after that capture. Green: `item3_c6_green.log`.
- **§8.4 inventory:** generated, not hand-typed, by `a3/C_c6/inventory.py`. Per group: rows, tools, unit rows, sampling/censoring rows, lane/revision rows, access and cutoff, support states, and the not-read reason. It is a proposed new §9 for `QUANTBT_RAG_DATA_COVERAGE.md` in `a3/C_proposed/QUANTBT_RAG_DATA_COVERAGE.diff`, which applies cleanly. The lead applies it.
- **Not done:** I did not regenerate RAG_COVERAGE_REPORT §10.3 or the doc's stale §6.1 table. The closing rerun of `qe-p30d-cell-counts` replaces both.

### Item 4 · F10a/F10b: **partly done**

**Runtime contract, measured on the cell.** The probe ran on the installed QuantBT 1.1.1 in `ai-native-cell-quant-worker-py-1`, read-only compute, with the same constructor `_run_p17_imported_signal_notional` uses (`C_logs/item4_f10_probes.log`):
- `signal_notional` is a weight. Weight 1 holds 2 000 USD (19.4175 units at close 103), filled at the close of the change bar and held until the next change. Weights 0.5 and 3 scale linearly; −1 is the same position short.
- Orders of 60 000 USD or more (weight ≥ 30) are refused on every bar with `REJECT_INSUFFICIENT_MARGIN` (`quantbt/core/vectorized.py`, code 1). The result's `diagnostics.rejected_orders` and `reject_code` hold the facts.
- `full_report().num_trades` is 1 on a fully refused run and also on a run with no signal, so it is not a fill count.
- I put both templates through the cell's own restricted loader `_load_imported_entrypoint` and the p17 call loop:
  - `@1.0.0` (fixed 1 000): 504 exposed bars, 504 refused, final equity exactly 20 000.
  - `@1.1.0` (weight 1): 0 refused, first entry 2 000 USD on the change bar, final equity 20 614.55.

**Done:**
- Template `sma-regime-example@1.1.0` (`weight` fixed 1, sizing note) is now the default in 01 and 02. `@1.0.0` stays in the catalog, byte-identical to the upstream example, for drafts and real specs that pin it.
- Runtime pack 1.2.0 states the unit, timing and margin refusal, with provenance, and forbids reading a flat run as "no signal". It is selected for AUTHORING on the imported route only. 1.1.0 is retired and still resolvable by its unchanged digest.
- Tests: `ai-native-a3c-runtime-units.spec.ts`, 3 tests. Red: 3 failed (`item4_f10_red.log`). Green: `item4_f10_green.log`.

**Not done** (the F10b half that needs the producer): "a run whose orders were all rejected shows computation COMPLETED with execution rejection facts". See §5.

### Item 5 · §13.2 wording: **done**

- **read_search on a fixed run → NOT_APPLICABLE.**
  - On the cell, 18 of 36 `research.read_search` calls failed READ_UNAVAILABLE ("unavailable right now"). All were HISTORICAL on fixed runs; I read this from cell events, read-only.
  - Cause: the reader always sent `native_limit`. `search.service.ts` answers 400 `RESEARCH_SEARCH_INVALID` ("Native ledger is not retained for this run") on a run without a native ledger. The test proves this with the real `ResearchSearchService`.
  - Fix: no bound is sent; the producer's default page is the same 200 rows (`native-read.service.ts` `search(…, limit=200)`). `source_profile.state FIXED_PROFILE_NO_SEARCH` becomes the absence `FIXED_PROFILE_NO_SEARCH`, with detail "historical search: NOT_APPLICABLE …", and 0 rows.
- **Series count.** The bundle summary now reads "series kinds requested N, present P (KINDS); not present: KIND STATE…". With no kind asked it says "no series kind requested" instead of "0 series".
- **ETag rule.** The Hub's ETag is a hash of the full semantic snapshot (`evidence.service.ts:834-837`). That snapshot includes the person's methodology `claims`, and the agent reads without a Portal user. So the agent's card ETag differs from the Evidence Hub page's at the same revision. The rule: the same evidence is the same `revision`; ETags compare only reads of one representation. The evidence card labels the value "agent etag" and states this rule on the value's title (`ETAG_RULE`). Nothing compares the two ETags.
- **Tests:** `ai-native-a3c-wording.spec.ts` (3 tests) and FE `a3cEvidenceEtag.test.tsx` (1 test). Red: 3 failed (`item5_wording_red.log`). Green: `item5_wording_green.log`.

### Lane counts (on the final tree)

| Lane | Result | Log |
|---|---|---|
| control-api, every `test/ai-native*.spec.ts` except DB specs | 81 files; 1 510 passed, 11 skipped, 1 todo; 0 failed | `lane_control_api_ai_native.log` |
| control-api tsc (`tsconfig.build.json`) | exit 0 | `tsc_control_api.log` |
| DB specs on the server (`flock`, test DB): `ai-native-memory.db`, `ai-native-s10-memory.db`, `ai-native-s11-c4.db` | 3 files, 11 passed | `lane_db_specs.log` |
| FE `src/features/ai-native` | 76 files, 1 202 passed | `lane_fe_ai_native.log` |
| FE tsc | Same error set as base: pre-existing casing errors in `src/research/*` on macOS; none in ai-native. FoldTimeline and LinkedWindowCalendar did not appear in this environment. | `tsc_fe.log`, `tsc_fe_base.files`, `tsc_fe_head.files` |
| Changed real specs (`qe-p15-additive`, `qe-p30d-cell-counts`) | type-check clean; not run against my code (the cell runs 6f305579) | — |

## 3. Contract, migration and flag changes

- **Routes:** none.
- **Readout:** `scope.lane` keeps the same field and enum. Its value now follows the session's lane binding, so a session pinned `lane:CURRENT_SOURCE` reads `CURRENT_SOURCE` (was always `HISTORICAL`).
- **Review attempts:** `scope.lane` is unchanged (`HISTORICAL`), now as the declared capability.
- **Tool outputs:**
  - The READ_UNAVAILABLE / EVIDENCE_UNAVAILABLE message text names the producer refusal code and path; the codes themselves are unchanged.
  - The `research.read_evidence_bundle` summary text changed.
  - `research.read_search` HISTORICAL on a fixed run now succeeds with absence `FIXED_PROFILE_NO_SEARCH` (it was a failure).
- **Generated contracts:**
  - `rag-coverage.v1.json` gains `tool_view_paths`, with new counts and digest.
  - `quantbt_rag_field_manifest.json` moves to `mapping_version` 0.5.0.
  - `packs-manifest.v1.json` adds `runtime:imported_signal_notional_v1:1.2.0`; 1.1.0's `applies_to` is now NOT_AUTO_SELECTED, with digest unchanged.
  - `pack-evals.v1.json` PE-S05 now expects 1.2.0.
  - The template index adds `sma-regime-example@1.1.0`.
- **FE:** `TEMPLATE_ID` is `sma-regime-example@1.1.0`. The cold-entry copy says "sma-regime-example 1.1.0", which departs from the hi-fi text "1.0.0" (proposed VD row below). The evidence card row label is "agent etag".
- **Migrations:** none. **Flags:** none. The OpenAPI document and generated d.ts are untouched; no schema changed.

## 4. Proposed DX rows and what they move

| Row | Content |
|---|---|
| DX-A3C-1 | The readout lane is the session's lane binding. Evidence facts carry their lane, and each section counts only its lane. Reviews read one lane (`REVIEW_EVIDENCE_LANE = HISTORICAL`, Hub only). The run-authority Hub refinement is declared historical-only and is not made on current-source. This closes the Backend request in DX-425. |
| DX-A3C-2 | C4: layered consumer read of Hub and series (`producer-compat.ts`): critical layer, quarantine with drift, then strict known fields. An optional component that fails becomes its typed absence; anything else is a typed refusal. This closes DX-375 and C4 on the consumer side and moves QE-T093 (the real spec changes from "read or refused" to "read with drift"). |
| DX-A3C-3 | C6: generator options `--expand-external` and `--bind-opaque`; manifest 0.5.0 (+176 rows); reader-view rebase `tool_view_paths`. Closes DX-441 / F71. The runtime count in the closing must come from `qe-p30d-cell-counts` on the integrated build. |
| DX-A3C-4 | F10a: p17 unit measured (weight × 2 000 USD, close of the change bar, margin refusal at ≥ 60 000 USD). Template 1.1.0 is the default, 1.0.0 is kept, runtime pack 1.2.0 states the unit. This supersedes DX-342's "template bytes stay" for the default. The `unitWeight` helper in real specs is now only needed where a spec pins 1.0.0. |
| DX-A3C-5 | §13.2: read_search on a fixed run is NOT_APPLICABLE (no `native_limit`; absence `FIXED_PROFILE_NO_SEARCH`). The series summary names requested and present kinds. ETag rule: compare revisions; an ETag is per representation, and the agent's carries no methodology claims. |
| VD-A3C-1 | The cold-entry template label reads `sma-regime-example 1.1.0` instead of the hi-fi's `1.0.0`. Evidence: the probe log, where 1.0.0 is refused on every bar. |

**Real specs that must prove this in the closing:**
- `qe-p15-additive` (C4).
- `qe-p30d-cell-counts` (C6 runtime counts).
- A J06-style run started from the default template with no `unitWeight`. It should complete with nonzero trades and equity that is not flat. Name: `qe-a3c-template-default.real-spec.ts`, not written. Its assertion: the draft created from TEMPLATE_ID 1.1.0 with no source edit gives Hub `FINAL_EQUITY ≠ INITIAL_EQUITY`.
- A read_search on a fixed run in an agent turn, asserting the receipt absence is `FIXED_PROFILE_NO_SEARCH` and the outcome is SUCCEEDED.
- The 05 lane switch: after `PATCH context {lane: CURRENT_SOURCE}`, `GET readout` gives `scope.lane CURRENT_SOURCE`.

**Matrix rows these touch:** QF-01-07 and QF-02-19 (template), the QF-05 readout and evidence rows (lane), and the readers of QF-03/05 that use `read_search` and `read_evidence_bundle`. The lead maps the exact rows.

## 5. Still blocked

- **F10b, typed all-refused run (the producer half).** The p17 worker does not publish the engine's refusal facts. `_run_p17_imported_signal_notional` (`apps/portal/backend/src/portal_api/workers/research_child.py`) builds `output` from `final_equity`, `num_trades` and `evidence_source`; it never reads `result.diagnostics`. So no Research read can show "COMPLETED, N orders refused INSUFFICIENT_MARGIN", and AI Native cannot do it truthfully: inferring refusal from flat equity is forbidden.
  - **Limit:** an edit right. COMMON allows `apps/portal/backend/**` tests only. This is not an engine semantics change.
  - **Minimal hunk:**
    1. In the p17 worker, add `output["execution_refusals"] = {"rejected_orders": int(result.diagnostics["rejected_orders"].sum()), "reject_codes": sorted({int(c) for c in result.diagnostics["reject_code"] if c})}`, and pass it into `evidence_source`.
    2. Publish it as an optional, typed Hub field: `core.execution_refusals` in `ResearchEvidenceHubResponseSchema` and the research-evidence openapi.
    3. AI Native shows it on the EVIDENCE card and in the readout's EXECUTION row. With C4 in place, the optional additive field does not break older consumers.
  - **Interim:** runtime pack 1.2.0 tells the agent that a flat run may be a margin refusal, and the default template no longer produces one.
- **Coverage drift exposure.** Drift is counted in process (`producerDrift()`) but not exposed through `GET ops/metrics`. That needs an additive ops-metrics contract field (`ops-metrics.contract.ts`, a hot shared file); I left it out to keep hunks tight.
- **Cell runtime counts for the whole report.** These come from the lead's closing rerun of `qe-p30d-cell-counts` on the integrated build. My offline reading covers only the two C6 tools.

## 6. Noticed elsewhere

- `SP/s12w2/apps/control-api/node_modules` has no `package.json` in any package (see the header). Packets A, B and E–I link it.
- QuantBT's `full_report().num_trades` is 1 on a run with no fills, so any surface that shows "1 trade" for a flat p17 run overstates it. I did not check the Hub's metric mapping for that number.
- `QUANTBT_RAG_DATA_COVERAGE.md` §6.1 lists `alpha_source_version 0/12 | 0/0/1/7/4/0` and `reports_artifacts_metadata 1583/1851`, but the registry at base already published 5/12 and 233/1851. The doc is stale against its own generated file.
- `ai-native-s12-p2b-consumer.spec.ts` `readoutOf` built a readout scope without the contract's required `lane`, and the cast hid it. Fixed in the fixture.
- The earlier `qe-p15-additive` accepted either answer ("read or refused") for each case, so it could not detect the C4 defect. It now asserts the outcome.
- Recommendation (not done): the AI Native reader `FixtureEvidenceReader`'s doc says the fixture is the Hub minus `core.run_identity` "which the current Hub schema no longer accepts". With C4 such a stale key would be quarantined instead of refusing the fixture, so the fixture could be re-captured.
