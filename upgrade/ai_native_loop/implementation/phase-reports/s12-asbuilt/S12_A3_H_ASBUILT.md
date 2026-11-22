# A3-H as-built · RAG, record refs, packs, cost consumer, provider host assertions (A3 §8.5–8.9, §14)

Clone `SP/a3h`, base 9d618e51, one local commit e53acb43 (not pushed). Patch: `SP/a3/H.patch` = `git diff --binary 9d618e51 HEAD`. Logs: `SP/a3/H_logs/`.
No migration (1723680000199 unused). No flag. No model or vendor call. `bridge/**` and `provider-test-adapter/**` untouched.

Environment note: `SP/s12w2/apps/control-api/node_modules` is broken (the macOS /tmp cleaner emptied its files on Nov 2: `@nestjs/common` has directories but no files). Every control-api spec fails to import there. I linked `SP/p30be/apps/control-api/node_modules` (intact) instead and did not repair s12w2. Other packets will hit the same error.

## 1. Files changed

| File | A3 code | Reason |
|---|---|---|
| `apps/control-api/src/ai-native/session.contract.ts` | C1 | `AiNativeReceiptRecordRefsSchema` + optional `record_refs` on `AiNativeReadReceiptSchema` (shared hot file: contracts) |
| `apps/control-api/src/ai-native/memory/memory.tools.ts` | C1 | `profileRecordRefs`, `deliveredCount`; profiles.read writes `record_refs`; `row_count` counts what reached the model |
| `apps/control-api/src/ai-native/profile/profile.service.ts` | C1 | `readForTool` also returns `beyond_page` and `page_limit` (additive) |
| `apps/control-api/src/ai-native/gateway/diagnose.tool.ts` | C1, §8.6 | diagnose receipt writes the cited ids (`ID_ONLY`) and `row_count`; passes the approved core; carries `test_frames` |
| `apps/control-api/src/ai-native/context/reasoning.ts` | §8.6 | intent `PRIOR_ATTEMPTS` (steps, question); `counts.deprioritised` apart from `rejected_candidates` |
| `apps/control-api/src/ai-native/context/diagnose.ts` | §8.6 | `testFrames` / `TEST_FRAME_RULES` for `DISCRIMINATING_NEXT_TEST`; optional `core` input |
| `apps/control-api/src/ai-native/context/rag-coverage.ts` | §8.6 | DR-06 on run_library_progress, data_requested_spec, compare_lineage (shared with C6 work) |
| `apps/control-api/src/ai-native/context/packs/skills.ts` | §8.7 | readout_reviewer 1.2.0 (its generated guidance now lists six intents); 1.1.0 kept verbatim as `READOUT_REVIEWER_V110_RETIRED` |
| `apps/control-api/src/ai-native/context/packs/registry.ts` | §8.7 | registers the retired 1.1.0 |
| `apps/control-api/src/ai-native/provider/conformance/scenarios.ts` | §14.2 | `ScenarioCheck.basis` (HOST / ADAPTER_STATEMENT), `Checks.said`, host checks on S03 S09 S12 S13 S14 S15 O2 (+ S02, S06, O1 statements marked) |
| `apps/control-api/src/ai-native/provider/conformance/harness.ts` | §14.2 | optional `plan_block_refs` in `ConformanceStateView`, `planBlockRefs()` |
| `apps/control-api/src/ai-native/provider/conformance/kit.ts` (new) | §14.3 | the smoke kit as data (`ai_native.provider_kit.v1`) |
| `apps/control-api/src/ai-native/provider/conformance/smoke.cli.ts` | §14.3 | `--kit`, `--kit=receipts` |
| `apps/control-api/test/ai-native-a3h.harness.ts`, `ai-native-a3h-record-refs.spec.ts`, `ai-native-a3h-rag-questions.spec.ts`, `ai-native-a3h-packs.spec.ts`, `ai-native-a3h-conformance.spec.ts` (new) | C1, §8.6, §8.7, §14.2/3 | new tests |
| `apps/control-api/test/ai-native-s11-c1.spec.ts`, `-s11-k1`, `-s11-k4`, `-s12-p2b-packs`, `-context` | §8.6, §8.7 | expectations for the sixth intent, the deprioritised count and readout_reviewer 1.2.0 / retired 1.1.0 |
| `apps/control-api/test/ai-native-s11-e1.db.spec.ts` | §14.2 | the PostgreSQL view also reads `plan_block_refs` (S13 host check) |
| `apps/portal/frontend/src/features/ai-native/screens/ReceiptCard.tsx`, `aiNative.css` | C1 | records / coverage rows and an id disclosure; each id opens 05 with it in focus |
| `apps/portal/frontend/src/features/ai-native/__tests__/a3hRecordRefs.test.tsx` (new) | C1 | FE test |
| `apps/portal/frontend/e2e/ai-native/real/qe-p12-retrieval.real-spec.ts` | C1 | asserts the ids on the profile and diagnose cards, and the link into 05 |
| **outside ai-native:** `packages/contracts/openapi/ai-native-session.openapi.json` | C1 | `AiNativeReceiptRecordRefs`, `ReceiptRecordKind`, `record_refs` property (shared hot file) |
| **outside ai-native:** `packages/contracts/generated/ai-native-session.d.ts` | C1 | regenerated with openapi-typescript 7.13.0 on the server (the same binary reproduced the base d.ts byte for byte first) |
| **outside ai-native:** `packages/contracts/ai-native/evals/diagnostic-retrieval.v1.json` | §8.6 | DR-06 PRIOR_ATTEMPTS |
| **outside ai-native:** `packages/contracts/ai-native/evals/rag-coverage.v1.json` | §8.6 | regenerated (`S11_WRITE_RAG_COVERAGE=1`) |
| **outside ai-native:** `packages/contracts/ai-native/evals/packs-manifest.v1.json`, `pack-evals.v1.json` | §8.7 | regenerated (`S7_WRITE_PACKS_MANIFEST=1`); REVIEW expects readout_reviewer 1.2.0 |
| **outside ai-native:** `packages/contracts/contracts-snapshot.json` | C1, §8.6, §8.7 | `python3 packages/contracts/tooling/snapshot.py` (6 digests; shared hot file, regenerate after merge) |

Nothing under `research/**`, `health/**`, `auth/**`, `apps/portal/registry/**`, `apps/portal/frontend/src/app/**` or `src/research/**` changed.

## 2. Items

### Item 1 · C1 record refs — done
- Cause: `memory.tools.ts:180` (base) set `row_count: read.records.length` and the receipt carried no ids. Second defect found on the way: `writeBoundedSections` drops the whole `records` section when it does not fit `MEMORY_TOOL_MAX_CHARS` (8 192), and `row_count` still claimed the page size. A profile of 53 long observations gave `row_count 50` with no record in the model's content.
- Fix: `record_refs = { items[{record_id, kind, delivery}], page_limit, beyond_page, complete }`, bounded at 150 (three kinds × page of 50; a longer list is refused as an invalid receipt). Delivery BODY / TOMBSTONE / ID_ONLY / NOT_DELIVERED. `row_count` counts BODY + TOMBSTONE (profiles.read) or cited ids (diagnose). `indirect_evidence` is unchanged (still conservative). It reuses the card on the `tool.call.completed` event, so there is no second receipt table and no migration.
- Access on a follow-up read: a receipt holds ids only. 05 re-reads `GET /profiles/{alpha}` with the reader's access. The test turns the access port and membership off: both refuse it with 404 whatever the receipt says.
- UI: the card gets a `records` count row and a `coverage` row (the whole page; or "more X records than one page (50) · not read" in the absent tone). The ids sit behind a `<details>`, and each opens `readResultsPath(session)` with `read_focus` (the existing 05 focus). A receipt without `record_refs` draws nothing new.
- Tests: `test/ai-native-a3h-record-refs.spec.ts`, 5 tests, red at base (`H_logs/c1_red.log`) then green (`c1_green.log`); zod and OpenAPI-validated. `__tests__/a3hRecordRefs.test.tsx`, 3 tests, red (`c1_fe_red.log`) then green.

### Item 2 · RAG research questions §8.6 — done in process; live-model quality NOT_RUN
- Gap: five intents and no "have we tried this?" (DR-01…05). `reasoning.ts:244` (base) counted DEPRIORITISED as `rejected_candidates`, so "not prioritised" read as rejected. "Which hypothesis next" had no baseline / keep / refute frame.
- Fix: intent `PRIOR_ATTEMPTS` (list_runs every status, lineage with rejected attempts, requested spec; decisions and failed or budget-skipped nodes travel in the context pack), with DR-06 and a coverage registry entry. `counts.deprioritised` is a separate count. `test_frames` appears for DISCRIMINATING_NEXT_TEST only: per hypothesis, the baseline (pinned run, else `NO_BASELINE_PINNED`), keep unchanged (approved core revision + invariant count, else `NO_APPROVED_CORE`), the support and refute rules (only a recorded in-scope assessment settles it; a budget skip refutes nothing), rivals with their state, and `PROPOSAL_ONLY`.
- Tests: `test/ai-native-a3h-rag-questions.spec.ts`, 9 tests: RQ-01…RQ-06 through the real `research.diagnose` executor over stored-shape profile rows, graded against DR-0x sources, fields, absences, cited `record_refs` and must-not conclusions. On every case a model's PROPOSED assessment stays PENDING, no value is emitted, and REVISE vs DEPRIORITIZE are counted apart. Two compaction tests: pending survives a chained checkpoint, and a halved working state says truncated + REQUIRES_REVIEW. 7 of the 9 were red at base (`rag_red.log`). The 2 compaction tests pass at base: they pin existing behaviour.
- Limit: readout-shaped facts (failed or budget-skipped nodes, CONFOUNDED comparisons) go to the pure `diagnose` in the readout's own shape. The executor reads a readout only for a pinned experiment, which needs experiment tables this lane does not seed.

### Item 3 · instruction / runtime packs §8.7 — partly
- Already at base, with evidence: packs are resolved by ref + digest (`ai-native-s12-p2b-packs.spec.ts`). Imported and built-in packs never cross (same file). Injection through user message, pinned ref, tool output and code comment (PE-I01…I04) is in `ai-native-s11-c1.spec.ts` "A: §4.3 prompt injection" and `ai-native-context.spec.ts` HF-V11-10. The cache re-checks ACL, cutoff and revision (`ai-native-s11-c1.spec.ts` "A: §4.5 evidence cache", `ai-native-s11-k1.spec.ts` C-L8). Branches and compaction keep exposure (`ai-native-s11-k1.spec.ts` branch child; compaction closure).
- New: the sixth intent changed the generated guidance of `skill:readout_reviewer:1.1.0`, so its digest changed under the same version (the registry test caught it). It is now 1.2.0. 1.1.0 stays registered, never selected, with its exact published text; its digest `sha256:62f8…bb5b` is pinned in the p2b spec.
- New: `test/ai-native-a3h-packs.spec.ts`, 3 tests (coverage, no behaviour change, so no red). The published template the workflow seeds a draft with (digest-checked) meets every limit the imported pack states, with the limits read from the p17 recipe. The pack text names the same numbers. `declaredRuntime` admits the template and refuses a foreign pack. Each broken variant breaks exactly its rule.
- Not done: the restricted loader's own verdict on those bytes (Python, `research_child.py`). The Mac python lacks pydantic.RootModel; the cell has it and no A3-H real spec drives 03 Check candidate on the template. Injection through message attachments and the session brief has no dedicated case: the brief is CURRENT_TASK_DATA by construction, but no test proves that path.

### Item 4 · cost / telemetry consumer §8.8 — stale (done before A3), evidence below; live qualification NOT_RUN
- Missing usage or pricing is UNKNOWN, never 0: `ai-native-usage-v2.spec.ts` "typed states … never 0", "the default deployment … PRICING_NOT_CONFIGURED"; `ai-native-benchmark.spec.ts` UNKNOWN_NEVER_ZERO.
- Cached tokens are not free: cache_read is priced at its own snapshot price (`usage-v2.spec.ts` worked receipt "5100 × 0.1"). A null cache counter makes the cost COUNTER_UNKNOWN (`pricing.ts:131`).
- Duplicate and cumulative usage: `usage-v2.spec.ts` "two sends on reused provider request refs", `benchmark.spec.ts` USAGE_REPLAY_ONCE, `s12-p3-groups.spec.ts` "cumulative … 300, not 600", and the new S12 host checks (revisions unique 1, 2, 3).
- Harness and rubric: the benchmark provider lane (`AI_NATIVE_BENCH_BRIDGE=provider` + `AI_NATIVE_BENCH_BUDGET_APPROVED=1`) and `review-rubric.v1.json` already exist. The six DR cases are now the expected-refs data for live diagnostic qualification. Not added: a workload entry per DR case in `benchmark/workload.v1.json`, so a live run of the six questions is not one command yet.

### Item 5 · §14.2 host assertions and the §14.3 kit — done in process (memory and PostgreSQL); cell kit-map not updated
- The seven ids (DX-418): S03, S09, S12, S13, S14, S15, O2. Every check now names its basis, and each of the seven passes with `host:` checks beside its adapter statements:
  - S03: ANSWERED checkpoint CONTEXT_ONLY rev 1 on the attempt; `interaction.answered` stored before the INTERACTION_RESULT start; one attempt and one binding.
  - S09: one request and one result per call; one completed event each; no `turn.failed`; one attempt per turn.
  - S12: usage revisions unique and increasing.
  - S13: a stored delivery plan names the compaction checkpoint; the review stored generic events only.
  - S14: refused call → `turn.cancelled`, no TOOL_RESULTS continuation.
  - S15: interaction SUPERSEDED; no answer, no `interaction.answered`, no INTERACTION_RESULT start; the late call stored no event.
  - O2: one binding; request stored before result; requested → completed → next `turn.started`.
- Still an adapter statement only: the model's own receipt of an answer or result, the resume count, the pull bytes. These are native transport; in the bridge lane they stay NOT_RUN (`NOT_RUN_SCRIPTED`). S12 makes no adapter statement in process; on the cell the kit-map read the cut through `bridge_probe`.
- Independence: `test/ai-native-a3h-conformance.spec.ts` alters one stored fact per id after the run. The host check of that fact fails while every adapter statement still passes. 10 tests, all red at base (`conformance_red.log`) then green.
- Kit: `smoke.cli.js --kit` prints entry point, contract version `1.0.0-proposed`, schema versions, examples (fixture files), the registration hunk (checked against `provider.tokens.ts`), callbacks, switches for off / test / live / smoke, commands with expected totals, and exit codes (checked against `SMOKE_EXIT`). It runs nothing. `--kit=receipts` adds the per-id host checks and adapter statements.
- PostgreSQL: `ai-native-s11-e1.db.spec.ts` on the server test DB passed 2/2 (`db_e1.log`), including the S13 plan check over SQL.
- Not done: `qe-p20b-kit-map.real-spec.ts` (cell) still reads S03, S09, S12 and O2 partly through `bridge_probe`. Its read-only SQL helper could assert the same host facts (`ai_native.checkpoints` phase ANSWERED / per-call counts, `ai_native.events` order by sequence, `turn_attempts.context_plan` blocks, `usage_receipts` revisions). I did not write that hunk.

### Lane counts (this clone)
- control-api `npx vitest run test/ai-native` (memory lane, DB specs skip without TEST_DATABASE_URL): **81 files passed, 36 skipped; 1 515 tests passed, 175 skipped, 1 todo, 0 failed** (`H_logs/lane_control_api_ai_native.log`). The first run before the pack bump had 1 failure (`ai-native-context.spec.ts` pack registry digest), the reason for the readout_reviewer 1.2.0 bump.
- control-api `npx tsc --noEmit -p tsconfig.build.json`: exit 0.
- FE `npx vitest run src/features/ai-native`: **76 files, 1 204 tests passed** (`H_logs/lane_fe_ai_native.log`). FE `tsc -p tsconfig.json`: 0 errors under `src/features/ai-native` (22 elsewhere, §6).
- Server test DB (flock `/tmp/a3_db.lock`, `~/a3lanes/h`): `ai-native-s11-e1.db.spec.ts` 2/2, `ai-native-profile.db.spec.ts` 6/6, `ai-native-rag.db.spec.ts` 4/4, `ai-native-context.db.spec.ts` 4/4 (`H_logs/db_e1.log`, `db_more.log`).
- New specs: record-refs 5, rag-questions 9, packs 3, conformance 10 (control-api); a3hRecordRefs 3 (FE).
- Real specs: not run (cell runs 6f305579). The changed real spec `qe-p12-retrieval.real-spec.ts` was not type-run against a page.

## 3. Contract changes
- `AiNativeReadReceipt.record_refs` (optional, additive; zod `.strict()`, OpenAPI `additionalProperties: false`): new components `AiNativeReceiptRecordRefs` and `ReceiptRecordKind`. Session contract version string unchanged (`1.0.0-proposed`, additive).
- `research.diagnose` argument `intent` gains `PRIOR_ATTEMPTS` (tool JSON schema derived from zod). The diagnosis document (`ai_native.diagnosis.v1`, model-facing only) gains `context.counts.deprioritised` and `test_frames`. Semantics change: `rejected_candidates` no longer includes DEPRIORITISED.
- `row_count` on the profiles.read receipt now counts records that reached the model (it was the page size even when the section was cut).
- Packs: `skill:readout_reviewer:1.2.0` is selected for REVIEW; `1.1.0` is retired, still resolvable.
- Smoke JSON (`ai_native.provider_smoke.v1`): every check gains `basis`. New `ai_native.provider_kit.v1` via `--kit`.
- No migration, no flag, no route.

## 4. Proposed DX rows (lead numbers them)
- DX-A3H-1: C1 `record_refs` on READ_RECEIPT (ids only, bounded 150, delivery semantics), `row_count` = delivered. Moves: UPSTREAM C1, QE-T063's id gap (`qe-p12-retrieval` limitation line). Real proof in the closing: `qe-p12-retrieval.real-spec.ts`, A3-H lines (profile card ids = GET /profiles BODY; diagnose card ID_ONLY ⊇ {open hypothesis, observation}; `open ›` lands on 05 with `data-focused`).
- DX-A3H-2: PRIOR_ATTEMPTS + DR-06; deprioritised ≠ rejected; next-test frames are PROPOSAL_ONLY. Moves A3 §8.6 rows 5 and 6. Real proof: none on the cell (the cell's `scenario:diagnose` defaults to DISCRIMINATING_NEXT_TEST; a real spec could assert `test_frames` in the submitted tool output via activity, but the content reaches the model only).
- DX-A3H-3: readout_reviewer 1.2.0, 1.1.0 retired verbatim (pack digest discipline). Real proof: `qe-p13a-context.real-spec.ts` reads packs-manifest, so the regenerated manifest has to be on the cell image.
- DX-A3H-4: conformance check basis + host checks on the seven ids; `plan_block_refs` in the view. Moves QF-GW-38 / DX-418's "weaker than a consumer-side row" limit for in-process lanes. Real proof: still `qe-p20b-kit-map` (not updated, see §5).
- DX-A3H-5: `--kit` / `--kit=receipts` (A3 §14.3).

## 5. Blocked or left
- The restricted loader's verdict on the authoring template (Python): it needs the cell's Python environment and a real spec that drives 03 Check candidate on a template draft. Not a permission limit; not written for lack of time.
- The cell kit-map host SQL for S03, S09, S12, S13 and O2 is not written (§2 item 5). It needs the images of this code on the cell (lead rebuild).
- Live-model qualification (quality, native cache hits, cost): native provider, Bobby's lane, NOT_RUN.

## 6. Noticed elsewhere
- `SP/s12w2/apps/control-api/node_modules` is emptied (see top). `SP/node_modules` (FE) still works.
- FE `tsc -p tsconfig.json`: 22 errors, none in ai-native. They are case collisions in `src/research/DataDeclaration.ts` vs `dataDeclaration.ts` on the case-insensitive Mac FS, plus FoldTimeline / LinkedWindowCalendar. These are environment or base issues.
- control-api `tsc -p tsconfig.json` (with tests) has many errors from the base, unrelated (for example `ai-native-analysis.spec.ts:764`, `bootstrap.spec.ts:173`). The build config is clean.
- `PROVIDER_INTEGRATION_KIT.md` §7 should name `--kit`, `--kit=receipts` and the check `basis`. That is a lead edit, since the registers are read-only for me.
