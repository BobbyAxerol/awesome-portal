# A3-B as-built · U-R2 readStored, U-R3 registered source, U-R6 helper preview (FC-02b)

Base `9d618e51`, clone `SP/a3b` (no commit, no push). Patch: `SP/a3/B.patch` (`git diff --binary 9d618e51`, new files included via `git add -N`; 60 files, +3888 / −338). It applies cleanly to the base (`git apply --check`), and with `--3way` on top of `A.patch` with no conflict (`B_logs/compose_with_A.log`).

STATUS: U-R2 done. U-R3 done. U-R6 done in worker, control plane and FE, with one integration step left (§5.1): a helper preview *on the cell* needs A3-A's DATASET read wired into the preview. That is two refusals plus a reader argument, and it only compiles after A lands. Three real specs are written and typechecked. I could not run them (§5).

## 1. Files changed with A3 code

`OUTSIDE` = outside `apps/control-api/src/ai-native/**`, `apps/control-api/test/**`, FE `features/ai-native/**`, `e2e/ai-native/**`. `HOT` = shared hot file.

| File | A3 code | Why |
|---|---|---|
| `apps/control-api/src/research/report.service.ts` **OUTSIDE** | U-R2 | new `readStored(scope, runId)` at :448 plus exported `ResearchStoredReportAbsence` / `ResearchStoredReportRead`; it calls only `repository.read`; no claim, materialize, mark or repair |
| `apps/control-api/src/research/repository.ts` **OUTSIDE** | U-R3 | `loadRegisteredAlphaSource` at :1542: read-only LEFT JOIN `alpha_versions → import_sources` in the scoped runtime-role transaction |
| `apps/control-api/src/research/alpha-import.service.ts` **OUTSIDE** | U-R3 | `registeredSource(scope, {alphaId, alphaVersionId, maxBytes})` at :360, `RESEARCH_REGISTERED_SOURCE_MAX_BYTES = 256 KiB` at :47; digest checked against both `source_digest` and `code_digest`; typed NOT_PUBLISHED / REFUSED |
| `packages/contracts/openapi/ai-native-session.openapi.json` **OUTSIDE HOT** | U-R3, U-R6 | path `aiNativeRegisteredSourceGetV1`; schemas `AiNativeRegisteredSource*`, `AiNativeHelperArg`; widened `AiNativePlotBindingLayer(Input)`; `AiNativePreviewSeriesRole` + HELPER; `AiNativePreviewSeries.layer_id` |
| `packages/contracts/generated/ai-native-session.d.ts` **OUTSIDE HOT** | U-R3, U-R6 | **hand-written in generator style** (openapi-typescript is not installed here). The lead must regenerate it |
| `packages/contracts/ai-native/evals/rag-coverage.v1.json` **OUTSIDE HOT** | U-R2 | regenerated (`S11_WRITE_RAG_COVERAGE=1`): the reports group is now reachable, 233 → 1583 / 1851 |
| `packages/contracts/ai-native/benchmark/results/fixture.json` **OUTSIDE HOT** | U-R3 | regenerated (`AI_NATIVE_BENCH_WRITE=1`): context-v1 chat tools 32 → 33 |
| `packages/contracts/ai-native/preview/job.schema.json` **OUTSIDE** | U-R6 | `Target.helpers`, `$defs.HelperBinding` / `HelperArg` (layer_id ≤ 25 chars) |
| `packages/contracts/ai-native/preview/result-artifacts.schema.json` **OUTSIDE** | U-R6 | artifact key `^helper_[a-z][a-z0-9_]{0,24}$`, SERIES only |
| `apps/portal/backend/src/portal_api/ai_native/ai_native_preview/helper_port.py` (new) **OUTSIDE** | U-R6 | the bounded helper adapter (§2.2) |
| `…/ai_native_preview/{job.py, loader_port.py, run_preview.py, result.py, contract/job.schema.json}` **OUTSIDE** | U-R6 | Target.helpers parse (CANDIDATE only, unique ids); `definition_validator()`; helper plans checked before any bar runs; `helper_<id>` series; bundled schema byte-identical to the packages copy (`cmp`) |
| `apps/portal/backend/tests/ai_native/preview_worker/test_ai_native_preview_helpers.py` (new) **OUTSIDE** | U-R6 | 7 tests |
| `apps/control-api/src/ai-native/ai-native.module.ts` **HOT** | U-R3 | `fixtureOrReal` provider `AI_NATIVE_REGISTERED_SOURCE_READER` + import |
| `apps/control-api/src/ai-native/gateway/policy.ts` **HOT (catalog)** | U-R2, U-R3 | new read_report summary; `research.read_alpha_source` catalog entry (:452) under flag `FEATURE_AI_NATIVE_CONTEXT_V1` (:548); `anx01ToolCandidates` filters `beforeReadStored` (:662), so the ANX-01 materializer lists and digests stay unchanged |
| ai-native control-api: `context/readers/reports.ts`, `context/readers/alpha-source.ts` (new), `context/rag-coverage.ts`, `gateway/side-effect-reads.ts`, `gateway/read-tools-2.ts`, `gateway/read-alpha-source(.args).ts` (new), `gateway/tool-registry.ts`, `provider/egress-classes.ts`, `drafts/drafts.{contract,controller,service,logic}.ts`, `authoring/{authoring.contract,preview.jobs,preview.service}.ts` | U-R2 / U-R3 / U-R6 | see §2 |
| FE `features/ai-native`: `api/draftsClient.ts`, `api/types.ts`, `state/drafts.ts`, `screens/RegisteredSourceView.tsx` (new), `screens/WritePathA.tsx`, `screens/RefineCandidate.tsx`, `chart/scene.ts`, `__tests__/a3bRegisteredSource.test.tsx`, `__tests__/a3bHelperLayer.test.ts` | U-R3 / U-R6 | see §2 |
| tests `apps/control-api/test/`: new `research-report-read-stored.spec.ts`, `research-alpha-registered-source.spec.ts`, `ai-native-a3b-registered-source.spec.ts`, `ai-native-a3b-read-stored.db.spec.ts`, `ai-native-a3b-registered-source.db.spec.ts`; changed `ai-native-authoring.spec.ts` (+3 U-R6), `ai-native-s11-k2.spec.ts`, `ai-native-readers-2.spec.ts`, `ai-native-session.contract.spec.ts`, `ai-native-tool-schemas.spec.ts` (36→37), `ai-native-flag-off.spec.ts` (routes 103→104), `ai-native-gateway.spec.ts` | all | |
| e2e real: new `qe-a3b-read-stored-absence`, `qe-a3b-registered-source`, `qe-a3b-helper-preview`; changed `qe-p15-report-readonly`, `qe-p19b-gateway-tools` | all | the two existing specs asserted the old refusal of `research.read_report`; they now assert the stored read (§4) |

Not changed: `packages/contracts/contracts-snapshot.json`. It is regenerated by `tooling/snapshot.py`, which belongs to the lead (DX-298). **The lead must regenerate it, along with the d.ts.** No migration (1723680000191 unused). No new flag.

## 2. Items

### 2.1 U-R2 readStored: DONE
- `ResearchReportService.readStored` (report.service.ts:448) gives STORED, or a typed absence: `RUN_NOT_TERMINAL`, `RUN_RECOVERY_REQUIRED`, `RUN_TERMINAL_WITHOUT_REPORT`, `REPORT_NOT_STORED`, `REPORT_REPAIR_RETRYING`, `REPORT_REPAIR_FAILED` (+`repair_failure_code`) or `NATIVE_REPORT_NOT_DELIVERED`. Each comes with `build_action` `{OPEN_REPORT researchReportDetailGetV1 may_materialize:true}`, `{AWAIT_RUN_TERMINAL researchProgressGetV1 false}` or null. Unknown run → 404; non-member → 403; missing recipe → 503.
- Agent reader `ResearchReportReader` (readers/reports.ts) calls `readStored`. An absence becomes the page `ai_native.stored_report_absence.v1` (`storedReportAbsencePage`, :93) with a receipt absence code. `SIDE_EFFECT_READ_TOOLS` is now empty (side-effect-reads.ts:34). The REAL refusal is gone from read-tools-2. rag-coverage no longer marks the report group PROTECTED_PRODUCER.
- Red → green: `B_logs/u-r2_unit_red.log` → `u-r2_unit_green.log` (5/5). DB (server, serialized): `ai-native-a3b-read-stored.db.spec.ts` (2 tests). It snapshots every row of `run_report_manifests_v1`, `run_report_annotations_v1`, `run_report_export_jobs_v1`, `run_report_materialization_retries_v1` and `research.audit_log` across 3 `readStored` plus 3 agent tool calls (REAL reader, real executor): all unchanged. The old detail read **does** write a FAILED retry row on the same fixture, which shows the split matters. Non-member 403, unknown 404. Logs: `db_green.log`, `db_green_final.log`.

### 2.2 U-R3 registered source: DONE
- Authority: the immutable stored bytes `research.import_sources.source_bytes` bound by `alpha_versions.source_file_ref` (repository.ts:1542). These are already retained with the version.
- Checks, all typed:
  - workspace (scoped tx, membership → 403);
  - association (version of another alpha / unknown → the existing neutral 404 `RESEARCH_ALPHA_IMPORT_SOURCE_NOT_FOUND`);
  - digest (sha256 of the bytes vs `source_digest` **and** `code_digest` → `SOURCE_DIGEST_MISMATCH`);
  - retention (bound row gone → `SOURCE_RETENTION_GONE`);
  - size (> 256 KiB or the caller's smaller bound → `SOURCE_TOO_LARGE` with byte_length / max_bytes);
  - `SOURCE_NOT_UTF8`;
  - no bound row → NOT_PUBLISHED `SOURCE_NOT_STORED`.
- "Built-in where allowed": built-in kernel rows have no stored bytes, and their source authority is `apps/portal/strategy/**`, which is forbidden. So they answer NOT_PUBLISHED `SOURCE_NOT_STORED`. That code replaces `BUILT_IN_SOURCE_NOT_PUBLISHED` everywhere, since it also covers pre-P07 rows. → DX-A3B-4.
- Wiring:
  - REAL / FIXTURE reader `AI_NATIVE_REGISTERED_SOURCE_READER` (readers/alpha-source.ts);
  - agent tool `research.read_alpha_source` (pin scope ALPHA_VERSION, deniedRefs, numbered lines like `draft.read`, `line_from` / `max_chars` continuation, egress SOURCE, typed absence receipts);
  - route `GET /api/v1/quantbt/ai-native/alpha-versions/{alphaVersionId}/source?alpha_id=` (drafts.controller.ts:205, ETag);
  - FE `RegisteredSourceView` (read-only `SourceEditor`, states LOADING / NOT_READABLE / NOT_PUBLISHED / REFUSED / AVAILABLE) behind "View source" in the 02 picker (WritePathA) and the 03 picker (RefineCandidate).
- Edit: `Branch to edit` = `drafts.create` origin REGISTERED_VERSION. For a version not registered by AI Native, `drafts.service.ts:411/520` (`externalOrigin`) seeds the child from those exact bytes after the digest check, with parent null and origin naming the version. A REFUSED version → 422 `DRAFT_ORIGIN_NOT_READABLE` naming the reason. Registered bytes are never written.
- Red → green: `u-r3_unit_red.log` → `u-r3_unit_green.log`. Unit: `research-alpha-registered-source.spec.ts` 5, `ai-native-a3b-registered-source.spec.ts` 10. DB: `ai-native-a3b-registered-source.db.spec.ts` 3: peer reads bytes another member imported; outsider 403 / NOT_READABLE; wrong alpha 404; unknown 404; digest mismatch; retention gone; oversize; no stored bytes; row snapshot of alphas / versions / import_sources / audit_log unchanged. FE `a3bRegisteredSource.test.tsx` 3.

### 2.3 U-R6 helper preview: DONE in code; the cell run waits on §5.1
- Restricted loader and sandbox found at `ai_native_preview/loader_port.py` → `research_alpha_definition.validate/load_research_alpha_definition` (DEFINITION_FILE). The helper is taken from the loaded entrypoint's own `__globals__` (`helper_port.callable_of`, :232). No eval, no import, no new namespace, and the sandbox is not relaxed: a test asserts `fn.__globals__ is entrypoint.__globals__` and that `open` is not in builtins.
- `helper_port.check` (:193) proves, before any bar is computed:
  - the symbol is a validated module function or `Class.method` (`PREVIEW_HELPER_NOT_DECLARED`);
  - arity (`…SIGNATURE_MISMATCH`);
  - every PIN is declared in `parameter_space` (`…PARAM_NOT_DECLARED`) and pinned (`PREVIEW_PINS_INVALID`);
  - the entrypoint makes **exactly** this call, resolved through single top-level assignments (`_Resolver`, :123) to HISTORY `{column,start,stop}` / PIN `{name,cast}` / LITERAL (`…CALL_SITE_MISMATCH`, so `close` ≠ `close[:-1]` and `fast` ≠ `int(fast)`).
- `evaluate` (:249) runs the helper on the entrypoint's own per-bar context (same `history[col]` window as `context_loop`), with a finite scalar check (`…OUTPUT_INVALID`) and a raise check (`…RAISED`). The receipt carries `call_line` and `call_site_conditional`.
- Control plane:
  - `normalizeBinding` (drafts.logic.ts:143) accepts HELPER layers next to the required target layer (`output_field return`, `unit source`, `helper_args`, layer_id ≤ 25 so `helper_<id>` fits the 32-char artifact key) and refuses every other shape `BINDING_HELPER_NOT_SUPPORTED`;
  - `bindingDigest` covers helper_args and call_site but never presentation;
  - `preview.jobs.ts` `helperBindingsOf` passes the target revision's (or proposal's) binding to the CANDIDATE job target, after a digest check against `spec.plot_binding_digest`;
  - the read model emits `role HELPER` + `layer_id` series from `helper_*` artifacts (preview.service.ts:603).
- FE `chart/scene.ts` `boundHelperLayer` (:278) draws the HELPER series of the same layer_id verbatim (WARMUP null, BAR_CLOSE). A missing series → NOT_COMPUTED "helper layer not computed by this preview". Target status (STALE / RUNNING_LAST_GOOD / FAILED + code) applies. HELPER series never feed the target layer.
- Stale on source / params change: the preview identity already includes source digest, pins digest and plot_binding_digest. A changed arg or slice → no reuse, a new job, the old preview not current (TS test). A styling-only change → same digest → succeeded preview reused, no job.
- Pan / zoom: values of overlapping bars are equal across windows 0..N and 150..450 (py test).
- Bars: the helper reuses the target preview's job bars (`readPreviewWindow`), the seam. Whatever bars A3-A gives the preview, the helper gets the same rows.
- Red → green:
  - Python `u-r6_py_red.log` → `u-r6_py_green.log` (7);
  - TS `u-r6_ts_red.log` (3 failed against base `preview.service/preview.jobs/drafts.logic`) → `u-r6_ts_green.log` (authoring spec 32/32);
  - FE `u-r6_fe_red.log` (2 failed against base `scene.ts`) → green in the lane.

### Lane counts (final, after every change)
- control-api AI Native lane (`npx vitest run test/ai-native test/research-report-read-stored.spec.ts test/research-alpha-registered-source.spec.ts`): **118 files (80 passed, 38 DB-skipped) · 1510 passed / 180 skipped / 1 todo / 0 failed** (`B_logs/control_api_ai_native_lane.log`). `tsc -p tsconfig.build.json` is clean.
- DB, server serialized (`flock /tmp/a3_db.lock`, `~/a3lanes/b`): `ai-native-a3b-read-stored`, `ai-native-a3b-registered-source`, `ai-native-authoring.db`, `ai-native-drafts.db`: **4 files, 15 passed** (`db_green_final.log`).
- FE (`npx vitest run src/features/ai-native`): **77 files, 1206 passed** (`fe_ai_native_lane.log`). `tsc -p tsconfig.json`: 0 errors in `features/ai-native` or `e2e`. The only errors are pre-existing macOS case-only `src/research/DataDeclaration` vs `dataDeclaration` (TS1149 / TS2305), not touched. The 5 new and changed real specs typecheck with an e2e tsconfig (`SP/tsconfig.a3b-e2e.json`).
- Python preview worker (`python3 -I -B -m unittest discover -s tests/ai_native/preview_worker`): **63 OK, 4 skipped** (`py_preview_lane.log`). analysis_worker and runtime_worker were OK earlier in the packet and their inputs are untouched since.

## 3. Contract changes, migrations, flags
- New op `aiNativeRegisteredSourceGetV1` `GET /api/v1/quantbt/ai-native/alpha-versions/{alphaVersionId}/source?alpha_id=`. Body `ai_native.registered_source.v1` is AVAILABLE `{source_digest, byte_length, line_count, source_text, entrypoint, lifecycle_state, registered_at_utc_ms, origin ALPHA_IMPORT, retention RETAINED_WITH_VERSION}` | NOT_PUBLISHED | REFUSED `{code_digest, reason_code}` + etag. 404 is neutral; FIXTURE → 503. Routes 103 → 104.
- New tool `research.read_alpha_source` (args `ai_native.tool.read_alpha_source.args.v1`: alpha_id, alpha_version_id, line_from?, max_chars 256..8192?), pin ALPHA_VERSION, egress SOURCE, flag `FEATURE_AI_NATIVE_CONTEXT_V1`, task kinds CHAT / ANALYSIS / AUTHORING / EXPERIMENT. Tool schemas 36 → 37.
- `research.read_report` now answers on REAL: the stored report, or `ai_native.stored_report_absence.v1` `{availability:{state NOT_STORED, reason_code}, build_action, repair_failure_code?}`. `REPORT_READ_HAS_SIDE_EFFECT` is no longer emitted.
- Reason code renamed `BUILT_IN_SOURCE_NOT_PUBLISHED` → `SOURCE_NOT_STORED`.
- Plot binding V1 layer: `kind TARGET_PREVIEW|HELPER`, `call_site entrypoint|fn|Class.method`, `output_field signal_notional|return`, `unit notional|source`, optional `helper_args[≤8]` (`AiNativeHelperArg` HISTORY / PIN / LITERAL). Schema version unchanged (`ai_native.plot_binding.v1`). Older bindings are still valid.
- Preview: series role + HELPER with `layer_id`; job target `helpers[≤7]`; result artifact `helper_<layer_id>` SERIES.
- Migrations: none. Flags: none new.

## 4. Proposed DX rows, register moves, real specs
- **DX-A3B-1** (U-R2 / DX-77): agent report reads go through `readStored`; absence is typed with `build_action`; `SIDE_EFFECT_READ_TOOLS` is empty; ANX-01 candidate lists are kept by filtering read_report out of the compile digest set (`beforeReadStored`).
- **DX-A3B-2** (U-R3 / BR-11): the registered-source authority is `import_sources.source_bytes` via `source_file_ref`, with a double digest check. 256 KiB bound. Neutral 404 for association. One route plus one agent tool share one service method.
- **DX-A3B-3** (U-R3): `drafts.create` REGISTERED_VERSION of a version not registered in AI Native seeds the child from the verified stored bytes (parent null, origin names the version). REFUSED → 422 `DRAFT_ORIGIN_NOT_READABLE` with the reason.
- **DX-A3B-4** (U-R3): `SOURCE_NOT_STORED` replaces `BUILT_IN_SOURCE_NOT_PUBLISHED`. The built-in kernel stays NOT_PUBLISHED until a producer route publishes its bytes (needs codex; the kernel path is protected).
- **DX-A3B-5** (U-R6 / BR-51): HELPER binding layer; the worker proves the call site by AST resolution (exact slice, cast, pins) before running the helper from the loader's own namespace. Refusal codes `PREVIEW_HELPER_{NOT_DECLARED,SIGNATURE_MISMATCH,CALL_SITE_MISMATCH,PARAM_NOT_DECLARED,RAISED,OUTPUT_INVALID}`.
- **DX-A3B-6** (U-R6): helper layer_id ≤ 25 chars (artifact key `helper_<id>` ≤ 32, the analysis artifact key regex).
- **DX-A3B-7**: `contracts-snapshot.json` and the d.ts must be regenerated by the lead (tooling is out of scope; the d.ts here is hand-written).
- Register moves for the lead (registers are read-only to me):
  - UPSTREAM R2, R3 and R6 are closed by code;
  - the QE-T090 receipt `QE-P15-report-readonly` is superseded (it asserted the refusal; the spec now asserts the stored read);
  - QE-P19B gateway-tools "R2 · read_report needs a side-effect-free read" is no longer a blocker;
  - BR-11 alpha-source NOT_PUBLISHED for outside imports (QE-P30E) becomes AVAILABLE through the new route. QE-P30E checks `read_alpha` / `draft.read`, not this route, so it still holds.
- Real specs (BROWSER_*_REAL; not run by me):
  - `qe-a3b-read-stored-absence.real-spec.ts` QE-A3B-read-stored (QE-T090): a cancelled Delta run; `scenario:read_more` twice → `research.read_report` SUCCEEDED with the typed absence (from the TOOL_RESULT checkpoint), the same answer both turns, and the md5 of every report table plus audit row of the run identical before and after each turn and after a reload.
  - `qe-a3b-registered-source.real-spec.ts` QE-A3B-registered-source (BR-11): Alpha Import registers fresh bytes outside AI Native. 02 Pick a source › View source reads the route, the read-only editor holds exactly those bytes (sha256 = registry digest), and nothing is created. cell-outsider gets 403/404 with no text. Branch to edit → POST drafts 201 origin REGISTERED_VERSION; the head equals the bytes. 03 Check → REGISTERED_BYTES of that version. Everything survives a reload.
  - `qe-a3b-helper-preview.real-spec.ts` QE-A3B-helper-preview (BR-51, F7-02): HELPER `Indicators.sma(close[:-1], int(fast))` on the template, on a DATASET context. The HELPER series is READY. Each VALUE bar equals the mean of the `fast` closes before it, recomputed from the person's own bars page. 02 shows the legend row. A styling-only save reuses the preview. A helper bound to `close` FAILS with `PREVIEW_HELPER_CALL_SITE_MISMATCH`.
  - Changed: `qe-p15-report-readonly`, `qe-p19b-gateway-tools` (read_report SUCCEEDED, rows unchanged).

## 5. Blocked / left to the lead
1. **DATASET bars into the preview (A3-A seam, needs A.patch applied).** A left two refusals to B. After A lands:
   - `authoring/authoring.logic.ts:102`: drop the `DATASET` throw in `readPreviewWindow`, add a `reader?: { actorUserId; workspaceId }` parameter, and call `market.scan(binding, …, { reader })`;
   - `authoring/preview.service.ts:220`: drop the DATASET refusal in `create` (pass the request actor into its `readPreviewWindow` calls);
   - `authoring/preview.jobs.ts:106-107`: pass `{ actorUserId: analysis.actor_user_id, workspaceId: analysis.workspace_id }` (as A did in `outbox.service.ts`).

   I did not make this change because it does not compile without A's `scan(…, options)`. Until it is made, `qe-a3b-helper-preview` stops at POST previews 422 `PREVIEW_BINDING_REQUIRED`.
2. Real specs need the lead's cell rebuild from the integrated commit (the cell runs 6f305579 images; I may not rebuild it).
3. `contracts-snapshot.json` and the d.ts regeneration (tooling out of scope, openapi-typescript not installed).
4. No commit in my clone. `git commit` needs the hooks, and running it with hooks disabled was refused as a bypass. The patch is the deliverable.

## 6. Noticed
- No helper-layer binding editor exists in 02 / 03. Helper layers are saved through the revision API (the real spec does that). The "Indicators" toolbar is still absent by hi-fi decision (QF-02-30 / QF-03-20 comments), and existing copy "helper plots NOT_COMPUTED · BR-51" in `WriteIndicator.tsx:565` / `state/drafts.ts:114` now under-describes a bound helper. It should become "helper plots via binding" once a UI exists (hi-fi discrepancy to record, no evidence image taken).
- The TEST_ADAPTER has no scenario calling `research.read_alpha_source`, so the agent half of U-R3 is unit-only. Proposal: a `scenario:alpha_version_source` next to `alpha_source` in `provider-test-adapter/scenarios.ts`.
- The analysis artifact key regex (`^[a-z][a-z0-9_]{0,31}$`, analysis.contract.ts:141) silently bounds helper layer ids. It is enforced in `normalizeBinding` and the schemas.
- FE `tsc` on macOS reports case-only path errors in `src/research/` (DataDeclaration vs dataDeclaration). They are pre-existing and outside scope.
- `apps/control-api/node_modules` in my clone is a symlink to `SP/p30be` (s12w2 is damaged). It is excluded from the patch.
