# A3-A as-built · U-R5 bounded dataset bars (FC-02a)

Clone `SP/a3a`, base 9d618e51, one local commit `528551b4` (not pushed). Patch `SP/a3/A.patch` = `git diff --binary 9d618e51` (the `apps/control-api/node_modules` symlink is not in it). Logs in `SP/a3/A_logs/`.

STATUS: items 1–4 done in code with tests; item 5 written, not runnable by me (needs the lead's rebuild of the cell: portal-api AND control-api AND portal-web from the integrated commit).

## 0. Port signature for A3-B (stable; published early, unchanged since)

Bind to level 2 (the AI Native facade). Level 1 is the raw port.

### Level 1 · `apps/control-api/src/ai-native/analysis/analysis.ports.ts`

```ts
export const AI_NATIVE_DATASET_BARS = Symbol("AI_NATIVE_DATASET_BARS");
export type AiNativeDatasetBarsQuery = ResearchDatasetBarsQuery;   // research/dataset-bars.contract.ts
export type AiNativeDatasetBarsRead = ResearchDatasetBars;         // zod ResearchDatasetBarsSchema, "research.dataset-bars.v1"
export interface AiNativeDatasetBarsPort {
  read(user: PortalUser, query: AiNativeDatasetBarsQuery, signal?: AbortSignal): Promise<AiNativeDatasetBarsRead>;
}
// ResearchDatasetBarsQuery = { dataset_id; symbol; timeframe ("1m"…"1d"); start_utc_ms; end_exclusive_utc_ms;
//   warmup_bars (0…2048); max_bars (1…2048, SLOTS of the viewport); expected_source_digest: "sha256:<hex>" | null }
// Refusals: ResearchDatasetBarsError { reasonCode, status: 400 | 404 | 409 | 502 | 503 } (503 retryable).
```

`research.dataset-bars.v1`: `clock {basis UTC_FIXED_INTERVAL_OPEN_TIME_V1, interval_convention OPEN_TIME_HALF_OPEN_V1, closed_bar_policy INTERVAL_END_AT_OR_BEFORE_AS_OF_V1, as_of_utc_ms}`, `source {source_digest, dataset_release_id, reader_version}`, `units {state NOT_PUBLISHED, reason_code HMD_READER_UNITS_NOT_PUBLISHED, value_encoding FLOAT64_SHORTEST_DECIMAL_V1}`, `warmup {start, end_exclusive (= viewport start), requested_bars, bars, gaps}`, `viewport {start, end_exclusive, bars, gaps, truncated, next_start_utc_ms, unclosed_from_utc_ms}`, `reason_code DATASET_BARS_NONE_IN_WINDOW | null`, `content_digest` (sha256 of sorted-key JSON `[warmup.bars, viewport.bars]`). Bars `{t_open_utc_ms, open, high, low, close, volume}` (decimal strings).

### Level 2 · `AiNativeMarketContextService` (same method names; existing call shapes unchanged)

- `scan(binding, cursorFrom, maxBars, options?: { reader?: MarketActor; warmupBars?: number })` reads DATASET bindings. `MarketScan` gains optional `receipt?: AiNativeMarketReadReceipt` (DATASET only: source digest, release, reader, clock basis, interval convention, closed-bar policy, value encoding, units NOT_PUBLISHED, as_of, one content digest per read, unclosed_from) and `warmup?: { startUtcMs, bars, gaps }` (only when `warmupBars > 0`, never mixed into `bars`).
- `pageOf(binding, cursor, limit, reader?)` / `barsPage(actor, ref, cursor, limit)` serve DATASET bars.
- DATASET `resolve` works on the agent path (the session owner re-read by id, `readerPerson`).
- For B: `authoring/authoring.logic.ts:103` and `authoring/preview.service.ts:220` still refuse DATASET. I left both to B. Removing them and calling `scan` as today is all a preview needs; pass `{ reader }` if the preview has the actor.

## 1. Gap inventory (written before coding, item 1)

- **Who holds the data.** Only portal-api. Its `app.state.market_data_provider` (`HistoricalMarketDataProvider` over the approved HMD wheel, `/data` mount, group `primus-market-data-readers`; `compose.yaml:73-88`) runs `provider.load(MarketDataQuery)` inside the P08 preflight (`services/research_preflight_snapshot.py:1180-1195`). The preflight then seals the frame as an immutable `research-hmd-ohlcv` snapshot (`services/data_catalog.py:148`), and the QuantBT worker opens that snapshot. The worker never reads HMD for an ad-hoc range.
- **What control-api had.** Metadata only. `research/dataset-catalog.client.ts` reads `/internal/research/datasets`. `research/dataset-index.client.ts` reads `datasets-v2`, `dataset-bar-metadata`, estimate and suggestion; its header says "safe index metadata only, no candles". `research/bounded-read.ts` is a DB read-admission helper, not a data read. The public `GET /api/v1/data/snapshots/{id}/series` deliberately answers 404 for the research family and decimates with a stride (`api/routes_data.py:10-21`, `data_catalog.py:331`).
- **Why the AI Native candle paths were blocked** (base line numbers):
  - `analysis/market-context.service.ts:194`: the agent path refused DATASET (no PortalUser).
  - `:309`: `scan` threw for DATASET.
  - `:338`: a DATASET page was empty, `DATASET_BARS_NOT_READABLE_IN_CONTROL_API`.
  - `analysis/analysis.service.ts:395` (episodes) and `:905` (analysis create) refused DATASET.
  - VENUE is off on the cell: `FEATURE_EXECUTION_PUBLIC_MARKET_CANDLES` is false and there is no egress. FIXTURE is forced off by the cell overlay.
  - FE: `state/useAnalysis.ts:97` never asked for DATASET bars. `state/writeIndicator.ts:865/892/944` blocked candle kinds. Screens showed "metadata only".
- **Gap.** No bounded bar read reachable by control-api existed. Least invasive fix:
  - one internal portal-api route that reuses the same `provider.load` hot path the P08 snapshot is sealed from (one source, one clock, no second reader);
  - a signed client next to `dataset-index.client.ts`;
  - an AI Native port bound to that client.

  No venue egress and no sandbox data access.

## 2. Files changed

| File | A3 code | Why |
|---|---|---|
| **`apps/portal/backend/src/portal_api/services/research_dataset_bars.py`** (new, OUTSIDE ai-native) | U-R5, A3 §3.2 "Read adapters: bounded bars", §5.1 | the bounded read over `provider.load`: closed bars, gaps, warmup apart, revision pin, 2 048 bars/section, 366-day source span per call, 2 concurrent reads (rest shed 503) |
| **`apps/portal/backend/src/portal_api/api/routes_research_internal.py`** (OUTSIDE) | U-R5 | `GET /internal/research/dataset-bars`, signed internal principal, typed `detail.reason_code`, `cache-control: no-store`, run in threadpool |
| **`apps/portal/backend/tests/test_research_dataset_bars.py`** (new, OUTSIDE) | U-R5 | 16 tests |
| **`apps/control-api/src/research/dataset-bars.contract.ts`** (new, OUTSIDE) | U-R5 | strict zod of `research.dataset-bars.v1`, re-checking ordering, alignment, closed bars, gaps = missing slots exactly, tiling of warmup/viewport |
| **`apps/control-api/src/research/dataset-bars.client.ts`** (new, OUTSIDE) | U-R5 | fixed-origin signed client: byte cap 1 MiB, deadline `RESEARCH_PREFLIGHT_TIMEOUT_MS`, echo checks, recomputed content digest, refusal mapping (a 404 without the adapter's reason means `DATASET_BARS_READ_NOT_DEPLOYED` 503) |
| `apps/control-api/src/ai-native/analysis/analysis.ports.ts` | U-R5 | `AI_NATIVE_DATASET_BARS` port |
| `apps/control-api/src/ai-native/analysis/market-context.service.ts` | U-R5 | DATASET resolve pins the source revision; DATASET pages and scans; reader ACL; receipt; warmup; scan stops at the cutoff (see §6) |
| `apps/control-api/src/ai-native/analysis/analysis.service.ts` | U-R5 | drop the two DATASET refusals; episode scan reads as the actor |
| `apps/control-api/src/ai-native/analysis/outbox.service.ts` | U-R5 | job bars read as the analysis actor |
| `apps/control-api/src/ai-native/analysis/analysis.tools.args.ts` | U-R5 | comment only |
| `apps/control-api/src/ai-native/ai-native.module.ts` (HOT FILE) | U-R5 | provides `ResearchDatasetBarsClient`, binds `AI_NATIVE_DATASET_BARS` (3 lines + import) |
| `apps/control-api/test/ai-native-a3-dataset-bars.spec.ts` (new) | U-R5 | 16 tests |
| `packages/contracts/openapi/ai-native-session.openapi.json`, `generated/ai-native-session.d.ts` (HOT FILE) | U-R5 | resolve route description: the old text said "its bars are not readable in this wave" (description string only) |
| `packages/contracts/contracts-snapshot.json` (HOT FILE) | U-R5 | regenerated with `tooling/snapshot.py`; `--check` matches 658 files. The lead regenerates after merging the other packets |
| FE `state/writeIndicator.ts`, `state/useAnalysis.ts`, `screens/{ReadResults,WriteIndicator,VerifyProbe,RefineCandidate,NextVersion,MarketResolver}.tsx` | U-R5 | `barsReadable(binding)`: a DATASET binding with a pinned revision reads and draws bars like VENUE/FIXTURE; a legacy one keeps the old typed "metadata only" absence (text unchanged); resolver copy updated |
| FE `__tests__/a3DatasetBars.test.tsx` (new) | U-R5 | 4 tests |
| `e2e/ai-native/real/qe-a3a-dataset-bars.real-spec.ts` (new) | U-R5 item 5 | 4 real specs (§4) |
| `e2e/ai-native/real/qe-p15-dataset-metadata`, `qe-p16-causal-cutoff`, `qe-p17-gateway-reads`, `qe-p19b-market-context`, `qe-p19d-chart-absence`, `qe-p19d-dataset-chart-state`, `qe-p20a-write-cold` | U-R5 | each asserted "DATASET has no bars". Updated to the new behaviour so the closing does not report false FAILs. `QE-P19B-r5-absence` is `test.skip` with the reason and where its rows moved |

The scope guard on my diff reports 32 rows, 5 FAIL, all expected: the 5 OUTSIDE files above (`read_only` ×4, `unclassified` ×1 for the backend test). The lead edits scope (`A_logs/scope_check.log`).

## 3. Per item

1. **Inventory: done** (§1).
2. **Bounded read: done.**
   - Dataset, snapshot and revision: `source_digest` = HMD release manifest digest, plus `dataset_release_id` and `reader_version`. The index catalog revision is kept in the binding's `snapshot.ref`.
   - Venue and instrument; timeframe as `interval_ms`.
   - Canonical UTC open-time stamps, `[start, end)` by open time. Crypto only: a non-UTC source (vn-stock-daily) is refused `DATASET_BARS_CLOCK_NOT_SUPPORTED` 409, never read as UTC-naive, never shifted.
   - OHLCV as the shortest round-trip decimal of the reader's float64. Units are typed `NOT_PUBLISHED`, because the reader does not publish them and I did not invent them.
   - Ordered and unique; duplicates or misaligned rows from the source are refused 503.
   - Gaps are listed and never filled. The unclosed tail is named (`unclosed_from_utc_ms`, page reason `DATASET_BARS_UNCLOSED_AFTER_AS_OF`), not counted as a gap.
   - Bounds: max 2 048 bars per section, 1 MiB response, one 366-day source span per call (a longer viewport is cut with `next_start_utc_ms`), 2 concurrent reads (the rest are shed with `DATASET_BARS_BUSY`).
   - Warmup is a separate section.
   - ACL: workspace membership is re-checked at every read (`store.withActor`), and the account is re-read (`readerPerson`).
   - Cutoff and evaluation scope: the existing check, plus the scan fix in §6.
   - Receipt: per-read content digest, and `MarketScan.receipt`.
   - Tests: Python red `py_dataset_bars_red.log` (module missing) → green 16/16 `py_dataset_bars_green.log`. Control-api red `ca_dataset_bars_red.log` (14/16 failed at base) → green 16/16 `ca_dataset_bars_green.log`.
3. **Consumers: done for candle analysis jobs (outbox), episodes and counterexample scans, the 02/05/06 chart viewport and pan, and the cutoff.**
   - The cutoff refusal is unchanged (window check before the read); it now applies to DATASET because the DATASET refusals are gone.
   - Synthetic bars appear only in unit tests and are labelled.
   - Preview is B's: two lines in `authoring/` are left to B.
   - FE red `fe_dataset_bars_red.log` (3/4 failed) → green 4/4.
4. **Negative tests: done.** Each is in `ai-native-a3-dataset-bars.spec.ts` and/or the Python tests:
   - unauthorized workspace, and a reader who left or was disabled: 404 or 422, the port is never called for them;
   - invalid range or cursor: 422 or 400 before any read;
   - too large: page clamped to 2 048, range > 200 000 bars refused, producer `max_bars`/`warmup_bars` > 2 048 refused 400, oversized body 502;
   - cursor expiry and revision mismatch: the cursor is positional inside a pinned revision and has no clock expiry. A changed revision gives 422 `DATASET_BARS_SOURCE_REVISION_CHANGED · … resolve again`. A legacy binding without a pin is refused;
   - missing bars: typed empty page, the whole range as a gap;
   - stale source: a stale metadata index gives 409 `MARKET_RANGE_UNAVAILABLE` with `HMD_METADATA_INDEX_SOURCE_REVISION_CHANGED`; an unpublished revision gives 503;
   - worker or source timeout and saturation: 503 `ANALYSIS_RESOURCE_UNAVAILABLE` with `retry_after_ms` 5 000; client deadline test included;
   - a drifted answer: 502 → 503, never shown.
5. **Real specs: written, not run.** §4.

**Lanes I ran** (Mac):
- control-api `test/ai-native*` (not db) + `research-dataset-index` + `research-w4-datasets` + `research-b3-s04-dataset-coverage`: see `ca_lane_ai_native.log`: 81 files, 1531 passed, 11 skipped, 1 todo, 0 failed (final code).
- FE `src/features/ai-native`: 76 files, 1205 passed.
- Python: 4 related files, 53 passed.
- DB on the server (`~/a3lanes/a`, flock): `ai-native-analysis.db.spec.ts` + `ai-native-s11-b1.db.spec.ts`, 2 files, 8 passed.
- control-api tsc clean.
- FE tsc: only the base's own case-collision errors in `src/research/dataDeclaration.ts` vs `DataDeclaration.tsx` (pre-existing, macOS, not mine), plus the known axe-core ones.

Deviation: `SP/s12w2/apps/control-api/node_modules` is hollow (directories, 0 files), so I linked `SP/p30be/apps/control-api/node_modules`, as packets B/C/D/E/H do.

## 4. Contract, migrations, flags; real specs for the closing

- Contract:
  - new private route `GET /internal/research/dataset-bars`, version `research.dataset-bars.v1` (internal, `include_in_schema=False`, like its siblings);
  - no public route, field or schema version change;
  - behaviour change on public v1: a DATASET binding's `snapshot.digest` is now the source revision, `resolver.operation_ids` ends with `researchDatasetBarsV1`, and bar pages carry DATASET bars;
  - new page `reason_code` values: `DATASET_BARS_NONE_IN_WINDOW` and `DATASET_BARS_UNCLOSED_AFTER_AS_OF`.
- Migrations: none (1723680000190 unused). Flags or config: none new.
- Real specs (`qe-a3a-dataset-bars.real-spec.ts`), each with what it proves:
  - `QE-A3A-bars-analysis`: bars → analysis → artifact. It walks every page against Research bar-metadata, checks that 02 draws the market pane, and checks that a worker EPISODES analysis scans exactly the pages' bars and gaps.
  - `QE-A3A-region-counterexamples`: region → counterexamples. It checks the region scan, the snapshot offering `analysis.find_counterexamples`, the negated scan on the same range and gaps, the overlap policy, no shared events, and censoring at the region end.
  - `QE-A3A-cutoff-values`: cutoff with bar values. Bars inside the cutoff are real, and labels whose horizon passes the cutoff are unavailable. `QE-P16` now also checks that the causal read inside the cutoff returned bars ("Read N bars").
  - `QE-A3A-chart-pan`: chart pan keeps historical values. Forward, overlapping and back pages agree per timestamp, the ETag is stable, and Next / First bars page on 02 work.
- Proposed DX rows (the lead numbers them):
  - `DX-A3A-1`: the U-R5 producer lives in portal-api (the only holder of the HMD mount); the client is in control-api research; AI Native has a port.
  - `DX-A3A-2`: DATASET bindings pin the HMD manifest digest; there is no time-based cursor expiry.
  - `DX-A3A-3`: units stay `NOT_PUBLISHED`; values are float64 shortest decimals.
  - `DX-A3A-4`: the scan bounded at the cutoff (§6).
  - `DX-A3A-5`: retire `QE-P19B-r5-absence` and the `blocked_by: R5` of J02/J09/P15/P19A/P18 receipts once the closing passes.
- Moves:
  - QE-T005 (bars half), QE-T014 (DATASET input; the unit test "stays a typed refusal" still holds for a deployment without the port), QE-T045, QE-T067 (bar values), QE-J02 CANDLE half, QE-J09 causal half;
  - QF-02-11, QF-02-12 and QF-02-16 positive halves; R5 of `UPSTREAM_REQUESTS_A2_5_2.md`, dataset half;
  - preview rows (QF-02-05/06/08, J03) depend on B.

## 5. Still blocked

- Proof on the cell. The lead's rebuild from the integrated commit must include portal-api: the new route is in portal-api, and control-api answers `DATASET_BARS_READ_NOT_DEPLOYED` 503 against an older portal-api.
- The 366-day source span per call is not measured on the cell's reader. The client deadline is the shared `RESEARCH_PREFLIGHT_TIMEOUT_MS` (5 s). If 1d pages time out on the cell, lower `MAXIMUM_SOURCE_SPAN_MS`. That is one constant, and receipts should show the measured load time.
- The VENUE half stays off: it needs an egress grant, and that is not code.

## 6. Noticed elsewhere

- **Fixed:** a causal-cutoff leak through gaps (all sources, pre-existing). `assertCausalCutoff` checks a *slot* window `[start, start + max_bars·interval)`, but `scan` counted *bars*. A gap therefore carried the scan past the admitted window, so bars after the cutoff reached the episode scan and the job document. Now, when the admitted window ends at or before the binding cutoff, the scan stops at the cutoff and returns `next_cursor` there. Red `ca_cutoff_gap_red.log` → green.
- `test/ai-native-s12-p2b-consumer.spec.ts` "DATASET … stays a typed refusal (QE-T014)" still passes. It now proves only the no-port deployment; its title overstates it.
- `qe-j02-cold-analysis` / `qe-j09` still carry `blocked_by: R5` text. They pass unchanged; the lead may retire it after the closing.
- `test/ai-native-analysis.spec.ts` "fails typed while the analysis flag is off and refuses DATASET in process" (`:919`) still passes, but it now proves only the case where no person resolver is bound. Its harness binds none, and the module does bind one.
