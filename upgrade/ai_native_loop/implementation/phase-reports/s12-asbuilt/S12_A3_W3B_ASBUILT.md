# A3-W3B as-built · scripted provider paths and gateway real specs

Base `26b2b994` (clone `SP/w3b`). Deliverable: `SP/a3/W3B.patch` (`git diff --binary 26b2b994`, new files intent-to-add; 19 files, applies cleanly to `a3base3`). Nothing committed, nothing pushed. Logs in `SP/a3/W3B_logs/`. The dev cell was not touched; `/tmp/cellrun_a3.sh` was only read (for the slot style).

## 1. Files changed

| File | A3 code / row | Why |
|---|---|---|
| `apps/control-api/src/ai-native/provider-test-adapter/scenarios.ts` | QF-GW-26 | `bars_tools only=preview` now reads the revision with `draft.read` (pages followed by `next_line_from`), parses its ALPHA_CONTRACT with the server's static reader (`declarationOf(parseAlphaContract(...))`, never executed) and sends `preview.request` with the declared pins (range = low end, categorical = first value, fixed = declared value). The preview call has call id `…_1`, so the step after it closes. `declaredPins` exported. |
| `apps/control-api/src/ai-native/provider-test-adapter/capabilities.ts` | QF-SH-32 | `TEST_ADAPTER_SECOND_PROFILE_REF = "profile_test_adapter_b"`, `withSecondProfile(doc)`: appends a copy of profile A with its own ref/model/cache resolution, same in-process connection. Default document unchanged byte for byte (`ai-native-s12-p3-adapter.spec.ts` still passes). |
| `apps/control-api/src/ai-native/provider-test-adapter/index.ts` | QF-SH-32 | hook `secondProfile`; the module factory passes `AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE`; composes with the S12-P23 loop hook. |
| `apps/control-api/src/ai-native/provider/egress.ts` | QF-SH-33/34 | `testAdapterOnlyPolicy(text)` and `refineTestAdapterEgressPolicySetting` (empty, or a valid policy whose every rule names `runtime_label: TEST_ADAPTER`). |
| `apps/control-api/src/ai-native/provider/capability.service.ts` | QF-SH-33/34 | the policy is `AI_NATIVE_EGRESS_POLICY || AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY` (the first is empty under TEST_ADAPTER by boot rule). 2 lines. |
| **`apps/control-api/src/config.ts`** (OUTSIDE ai-native) | QF-SH-32, QF-SH-33/34 (A3 §16.6: UI actions are not under the provider exception) | append-only: one import line, two keys `AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE` (`""` \| `profile_test_adapter_b`) and `AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY` (refined), and two boot refusals `AI_NATIVE_TEST_ADAPTER_HOOK_WITHOUT_TEST_ADAPTER` like the two S12 hooks above them. The S12-P3 rule "TEST_ADAPTER never with `AI_NATIVE_EGRESS_POLICY`" is unchanged. Existing manifest entry (`additive_wiring`, FEATURE_FLAG) covers it: guard PASS, 0 deleted lines. |
| `apps/portal/frontend/src/features/ai-native/shell/ProviderPanel.tsx` | QF-SH-33 (defect) | see §6.1: `EGRESS_CONSENT_REQUIRED` is excluded from the F49 "provider said no retry" local disable. 1 line + comment. |
| `apps/portal/frontend/src/features/ai-native/__tests__/provider.test.tsx` | QF-SH-33 | red→green test of that defect. |
| `apps/control-api/test/ai-native-s12-p3.harness.ts` (shared test harness) | QF-GW-26, QF-SH-32 | wires the real `AiNativePreviewService` + `AiNativePreviewJobs` (outbox) + `AiNativePreviewController` + authoring store (memory or repository); Check candidate is a labelled double (g), off; passes `secondProfile` from config to the adapter. Other packets editing this harness: merge by hand. |
| `apps/control-api/test/ai-native-s12-p3-groups.spec.ts` | QF-GW-26 | the S12-P30 `only=preview` test now expects `draft.read, preview.request`. |
| `apps/control-api/test/ai-native-a3-w3b.spec.ts` (new) | all | 8 tests, memory lane. |
| `apps/control-api/test/ai-native-a3-w3b.db.spec.ts` (new) | all | 3 tests, PostgreSQL lane, every fact by SQL. |
| `apps/control-api/test/ai-native-a3-w3b.fixtures.ts` (new) | QF-SH-33/34 | `CONSENT_POLICY` JSON shared by both lanes and the slot. |
| `upgrade/ai_native_loop/implementation/cell/compose.ai-native-cell.yaml` | slots | passes `AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE` and `AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY` from the env file (empty default). `AI_NATIVE_EGRESS_POLICY: ""` unchanged. |
| `e2e/ai-native/real/qe-p19b-gateway-tools.real-spec.ts` | QF-GW-15, QF-GW-20, QF-GW-21 | §4 |
| `e2e/ai-native/real/qe-p19e-bars-tools.real-spec.ts` | QF-GW-22, QF-GW-26 | §4 |
| `e2e/ai-native/real/qe-w3b-egress-consent.real-spec.ts` (new) | QF-SH-33, QF-SH-34 | §4 |
| `e2e/ai-native/real/qe-w3b-release-candidate.real-spec.ts` (new) | QF-GW-16 | §4 |
| `e2e/ai-native/real/qe-w3b-provider-select.real-spec.ts` (new) | QF-SH-32 | §4 |

Files outside AI Native needing a **new** manifest entry: **none**. `config.ts` has its entry and passes the guard (`W3B_logs/guard.txt`: 19 rows, 0 FAIL). No hot shared file (contracts, `ai-native.module.ts`, migrations, snapshot projection) is touched; no migration.

## 2. Rows

| Row | State | Cause at HEAD → change | Test red → green |
|---|---|---|---|
| **QF-GW-26** preview.request | **done (unit + DB); real spec written** | `scenarios.ts` (bars_tools) sent `pins: {}` → `preview.service.ts:230` `PreviewPinsRequired`. Now draft.read → declared pins → SUCCEEDED, one AGENT preview row with pins `{fast:5, slow:24, gate:{decimal:"0.002"}, notional:1000}`, card `PREVIEW_RECEIPT` (the catalog effect class is PREVIEW_CANDIDATE); the preview actually ran (Python worker) and is SUCCEEDED in process. A revision without a readable contract sends `{}` and the server stays the authority. | memory: red `FAILED AI_NATIVE_PREVIEW_PINS_REQUIRED` → green; DB: red → green (`w3b_db_*`) |
| **QF-SH-32** provider.select | **done (unit + DB); real spec written (own slot)** | one admitted profile → `provider.axis.ts:136-140` `AI_NATIVE_REASON_SINGLE_PROVIDER`. With `AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE=profile_test_adapter_b`: capabilities admit A and B, `provider.select` enabled `AI_NATIVE_REASON_NONE`, first attempt binds A `BRIDGE_ORDER`, POST `sessions/{id}/provider` B → next attempt's binding row B `SESSION_PREFERENCE`, `turn.started.model_profile_ref` B. Off by default (regression test passes at base and after). Boot refuses it outside TEST_ADAPTER. | red (2 profiles expected, 1 seen; hook missing; boot not refused) → green |
| **QF-SH-33** consent Allow | **done (unit + DB + FE defect); real spec written (own slot)** | the cell's policy had no CONSENT_REQUIRED class and boot refused any egress policy with TEST_ADAPTER (`config.ts:682`). New hook `AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY` (TEST_ADAPTER-only rules; CONVERSATION CONSENT_REQUIRED in the slot): turn fails `EGRESS_CONSENT_REQUIRED` WAIT_USER with no adapter call; snapshot `consent_missing_classes [CONVERSATION]`, `provider.consent` enabled, `turns.retry` disabled `AI_NATIVE_REASON_EGRESS_CONSENT_REQUIRED`; POST consent → consent row; retry → attempt COMPLETED with the consent id in its binding row. FE: Retry turn on the card was disabled by F49 (§6.1), fixed. | unit/DB red → green; FE `fe_red.log` (button disabled) → `fe_green.log` |
| **QF-SH-34** consent revoke | **done (unit + DB); real spec written (same slot)** | POST revoke → revocation row; the next turn fails `EGRESS_CONSENT_REQUIRED` again and the class is missing again. | red → green (same tests) |
| **QF-GW-20** market.resolve_context | **real spec fixed** (behaviour already built by A3-A: `market-context.service.ts:242` resolves DATASET as the session owner) | p19b asserted the old refusal. Now: SUCCEEDED; handed binding = the person's resolve on source_kind, symbol, timeframe, range, availability, snapshot, and = GET market-context/{handed ref}. | real spec only (not runnable here) |
| **QF-GW-21** market.read_bars | **real spec fixed** | asserted `DATASET_BARS_NOT_READABLE_IN_CONTROL_API`; now bars equal the person's GET bars, row_count = bars length > 0. | real spec only |
| **QF-GW-15** research.read_report STORED | **real spec extended** | the person GETs `/quantbt/runs/{id}/report` first (asserts `research.report-detail.v1`), then the handed report's schema, run, `report_revision` (and `sealed_at_utc_ms` when present) equal it; card ref revision too. | real spec only |
| **QF-GW-22** market.find_episodes source | **real spec extended** | every event is a bar of the person's GET bars (all pages), `feature_value` = \|c−o\|/(h−l) computed in the spec, > 0.8; person's bars of `scanned_range` = `bars_scanned`; `matched` = count over threshold; events = matched − overlap_dropped. | real spec only |
| **QF-GW-16** read_release_candidate | **real spec written (own slot); outcome unknown until run** | the flag is a cell setting. Spec: Delta run COMPLETED, person opens Report and GET release-candidate; 200 → agent SUCCEEDED and the handed head (schema, run, state, run status, report_sealed, availability, source_fingerprint) = the person's read, receipt PASS; non-200 (not 503) → agent must not succeed, receipt **BLOCKED** with the native refusal, never PASS; 503 fails the spec (slot not set). | — |

Lane counts I ran (local unless noted):
- control-api `npx vitest run test/ai-native test/config.spec.ts`: 103 files passed, 46 skipped; 1 737 passed, 203 skipped, 1 todo, 0 failed (`cabe_ai_native_lane.log`). `tsc -p tsconfig.build.json` clean.
- W3B memory spec: red 7 failed / 1 passed (the off-by-default guard) on base source → green 8/8.
- DB on primus-research (`~/a3lanes/w3b`, `w3b_red`; flock, test DB 55432): red 3/3 failed → green `ai-native-a3-w3b.db` 3 + `ai-native-s12-p3.db` 7 + `ai-native-provider.db` 4 = 14/14.
- FE `npx vitest run src/features/ai-native`: 93 files, 1 311 passed (`fe_lane.log`). FE tsc: no error in `features/ai-native`; on the Mac `src/research` reports file-name casing errors (`DataDeclaration.tsx` vs `dataDeclaration.ts` both tracked; untouched here).
- Real specs: the five files plus `cell.ts` typecheck (`SP/a3/tsconfig.w3b-e2e.json`, rc 0). Not run (cell busy).
- Scope guard on the diff: 19 rows PASS.

## 3. Contract, flags, migrations, and the closing flag slots

No route, field or contract version changes; no migration; no generated file. Two new **test-adapter-only** config keys, both default empty, both boot-refused unless `AI_NATIVE_PROVIDER_ADAPTER_MODE=TEST_ADAPTER`:
- `AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE` (`""` | `profile_test_adapter_b`).
- `AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY` (`ai_native.egress_policy.v1`, every rule `match.runtime_label = "TEST_ADAPTER"`, so it can only narrow the in-process rule; ATTACHMENTS stays DENIED by the built-in rule).

Deviation from the brief, on purpose: the brief named `AI_NATIVE_EGRESS_POLICY`. Changing its S12-P3 boot refusal deletes lines in `config.ts`, which the guard refuses (additive only, cap 0), and would weaken the "test mode never carries an egress policy" invariant for the deployment key. The separate hook keeps both.

Slot lines for `/tmp/cellrun_a3.sh`, in the style of the analysis-off / SDK-loop slots (same `$ENV`, `$C`, `$OUT`, `run`). Each slot runs alone; restore before the next. Compose (single-quoted env-file value) was checked to pass the JSON verbatim (`docker compose config` on a throw-away file in my lane dir, removed).

```bash
# A3-W3B (QF-SH-33/34): the test adapter's TEST_ADAPTER-only egress policy (CONVERSATION CONSENT_REQUIRED); every turn waits for consent while it is on
W3B_POLICY='{"schema_version":"ai_native.egress_policy.v1","rules":[{"match":{"runtime_label":"TEST_ADAPTER"},"classes":{"PLATFORM_INSTRUCTIONS":"ALLOWED","CONVERSATION":"CONSENT_REQUIRED","WORKSPACE_REFERENCE":"ALLOWED","AGGREGATE_METRICS":"ALLOWED","SOURCE":"ALLOWED","BAR_WINDOWS":"ALLOWED","PRIVATE_NOTES":"ALLOWED","ATTACHMENTS":"DENIED"}}]}'
grep -v '^AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY=' $ENV > $ENV.new; printf "AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY='%s'\n" "$W3B_POLICY" >> $ENV.new; chmod 600 $ENV.new; mv $ENV.new $ENV
bash $C up >> /tmp/cell_ttl.log 2>&1; echo "egress consent rc=$? value=$(docker exec ai-native-cell-control-api-1 printenv AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY | head -c 60)" | tee -a $OUT/summary_p15.txt
run qe-w3b-egress-consent X=1
grep -v '^AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY=' $ENV > $ENV.new; chmod 600 $ENV.new; mv $ENV.new $ENV
bash $C up >> /tmp/cell_ttl.log 2>&1; echo "egress consent off rc=$? value=[$(docker exec ai-native-cell-control-api-1 printenv AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY)]" | tee -a $OUT/summary_p15.txt

# A3-W3B (QF-SH-32): a second scripted TEST_ADAPTER profile, so Switch provider has two admitted profiles
grep -v '^AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE=' $ENV > $ENV.new; echo 'AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE=profile_test_adapter_b' >> $ENV.new; chmod 600 $ENV.new; mv $ENV.new $ENV
bash $C up >> /tmp/cell_ttl.log 2>&1; echo "second profile rc=$? value=$(docker exec ai-native-cell-control-api-1 printenv AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE)" | tee -a $OUT/summary_p15.txt
run qe-w3b-provider-select X=1
grep -v '^AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE=' $ENV > $ENV.new; chmod 600 $ENV.new; mv $ENV.new $ENV
bash $C up >> /tmp/cell_ttl.log 2>&1; echo "second profile off rc=$? value=[$(docker exec ai-native-cell-control-api-1 printenv AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE)]" | tee -a $OUT/summary_p15.txt

# A3-W3B (QF-GW-16): Research's release candidate composer (its prerequisites REPORTS and LINEAGE are already on in the cell env)
grep -v '^CONTROL_API_FEATURE_RESEARCH_RELEASE_CANDIDATES=' $ENV > $ENV.new; echo 'CONTROL_API_FEATURE_RESEARCH_RELEASE_CANDIDATES=true' >> $ENV.new; chmod 600 $ENV.new; mv $ENV.new $ENV
bash $C up >> /tmp/cell_ttl.log 2>&1; echo "release candidates rc=$? value=$(docker exec ai-native-cell-control-api-1 printenv FEATURE_RESEARCH_RELEASE_CANDIDATES)" | tee -a $OUT/summary_p15.txt
run qe-w3b-release-candidate X=1
grep -v '^CONTROL_API_FEATURE_RESEARCH_RELEASE_CANDIDATES=' $ENV > $ENV.new; chmod 600 $ENV.new; mv $ENV.new $ENV
bash $C up >> /tmp/cell_ttl.log 2>&1; echo "release candidates off rc=$? value=$(docker exec ai-native-cell-control-api-1 printenv FEATURE_RESEARCH_RELEASE_CANDIDATES)" | tee -a $OUT/summary_p15.txt
```

`qe-p19b-gateway-tools` and `qe-p19e-bars-tools` run in the default slot (release candidates off there: p19b keeps its `FAILED READ_UNAVAILABLE` / 503 branch for read_release_candidate). The images must be rebuilt from the integrated head first (the slots need the new keys in control-api and the compose overlay).

## 4. Real specs (what each proves; receipts carry `mapped_requirement_ids`)

- `qe-p19b-gateway-tools` → QF-GW-03, 15, 16, 17, 20, 21, 23 (unchanged ids; `blocked_by` R5 removed). New: person opens the Report first; STORED read compared; resolve SUCCEEDED and compared with the person's resolve and GET market-context/{ref}; read_bars bars = person's GET bars, row_count > 0.
- `qe-p19e-bars-tools` → QF-GW-22, QF-GW-26. New: episode source vs the person's GET bars (every page) with body_ratio recomputed; ASK: draft.read then DENIED BUILD_MODE_REQUIRED; BUILD: draft.read SUCCEEDED, preview.request SUCCEEDED, card PREVIEW_RECEIPT, GET previews = that one row, GET previews/{id} pins = declared pins, status equal once terminal.
- `qe-w3b-egress-consent` → QF-SH-33, QF-SH-34. Actor **cell-researcher** (QE-P19A-provider and QE-P19D-provider-consent assert cell-admin has no consent at all; using cell-admin would break them in a later run on the same volumes). Card → Allow → consent row → Retry turn on the card → attempt completed with the consent bound (binding row SQL) → Revoke in the drawer → revocation → next turn asks again, also after reload. Guard: fails with the slot name if CONVERSATION is not CONSENT_REQUIRED.
- `qe-w3b-provider-select` → QF-SH-32. Two admitted profiles; select enabled; first binding A BRIDGE_ORDER; Switch provider B in Context → preference row → next attempt `turn.started` B, snapshot B SESSION_PREFERENCE, latest binding row B; reload shows B.
- `qe-w3b-release-candidate` → QF-GW-16, PASS or BLOCKED as §2.

Reuse report (FE): no new component. The only product UI change is one condition in `ProviderPanel.tsx`; the specs drive existing `ConsentCard`, `ConsentList`/`RevokeConfirm`, `ProviderSwitch` by their existing `data-*` hooks.

## 5. Proposed DX rows

- `DX-A3W3B-1`: the scripted adapter takes preview pins from the bytes `draft.read` handed it, via the server's static contract reader; the choice (range low end, first categorical, fixed as declared) is the script's, not a model claim. Moves QF-GW-26.
- `DX-A3W3B-2`: a second scripted TEST_ADAPTER profile is a configuration-only test hook (`AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE`), boot-refused outside TEST_ADAPTER, default off; the positive switch is proven on it in its own flag slot. Moves QF-SH-32 (matrix note "positive switch needs native provider" no longer holds).
- `DX-A3W3B-3`: consentable classes for the scripted lane come from a separate hook `AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY` (TEST_ADAPTER-only rules), not from `AI_NATIVE_EGRESS_POLICY`, whose S12-P3 refusal next to TEST_ADAPTER stays. Moves QF-SH-33, QF-SH-34.
- `DX-A3W3B-4`: `EGRESS_CONSENT_REQUIRED` is not "the provider said no retry": the consent card's Retry turn follows the server's `turns.retry` row (fixes an F49 side effect, §6.1).
- `DX-A3W3B-5`: QF-GW-16 has a PASS-or-BLOCKED real spec in its own slot; a Research refusal is recorded as BLOCKED, never PASS.

Matrix rows moved (pending the closing receipts): QF-GW-15, 16, 20, 21, 22, 26, QF-SH-32, 33, 34. Specs the closing must run: the five above, three of them in the slots of §3.

## 6. Limits and things noticed

1. **FE defect found and fixed (QF-SH-33)**: `ProviderPanel.tsx` S12-P24 (F49) set `notRetryable` from `failure.payload.retryable`; the gateway sends `EGRESS_CONSENT_REQUIRED` with `retryable: false` (`gateway-hooks.ts` `fail(...)`), so after Allow the card's Retry turn stayed disabled even when the server enabled `turns.retry`. Never seen on the cell because no consentable class existed. The existing S9-F12 test only checked the button exists.
2. QF-GW-16 may end BLOCKED if Research refuses the composition for a COMPLETED p04-delta run; I could not try it (cell busy). Not an AI Native limit if so; the spec records the native code.
3. The p19b STORED branch assumes the person's GET report answers `research.report-detail.v1` for a COMPLETED Delta run; if it answers the native absence the spec fails at that assertion, which names it.
4. The consent spec pins the turn's reply text of scenario `general` ("I can discuss this without reading any data.").
5. Docs the lead may want to touch: `AGENT_ACTION_QUALIFICATION.md:27` (boot rules of TEST_ADAPTER: add the two hooks), the scenario summary of `bars_tools` if a doc lists it, the cell README's list of slots.
6. Commit: none made (the patch is the deliverable).
