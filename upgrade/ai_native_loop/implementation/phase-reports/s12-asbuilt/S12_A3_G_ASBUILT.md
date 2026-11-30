# A3-G as-built: registry rev 8, navigation, reverse links (FC-04b)

Clone `SP/a3g`. Base `9d618e51` (`SP/a3base`, not touched). Patch `SP/a3/G.patch` = `git diff --binary 9d618e51`, 67 files, +3128 / −76. New files went in by intent-to-add; the two `node_modules` symlinks are not in it. `git apply --check` on a3base is clean. Nothing committed, pushed, or added as a remote. Logs are in `SP/a3/G_logs/`.

Hot files I edited (declared): `session.contract.ts`, `ai-native.module.ts`, `packages/contracts/openapi/ai-native-session.openapi.json`, `packages/contracts/generated/ai-native-session.d.ts` (written by hand in generator style, because openapi-typescript is not installed here; the lead should regenerate it), one migration `1723680000198` (the number reserved for G), and a new journey fixture. `tooling/snapshot.py` tracks only the v5 fixture, so the snapshot needs the v6 fixture added (DX-298 area, tooling is not mine). The scope guard was not touched.

## 1. Files (A3 code · reason). OUT = outside the ai-native paths

| File | A3 code | Reason |
|---|---|---|
| control-api `src/ai-native/loop/availability.controller.ts` (new) | B4 / F57 | `GET /ai-native/availability`: the runtime state of FEATURE_AI_NATIVE plus the runtime-off switch. SessionGuard only, no module gate, so a flag-off server can say it is off |
| `src/ai-native/loop/run-origins.controller.ts`, `run-origins.service.ts` (new) | B1 | `GET /ai-native/run-origins?run_ids=`: which runs an AI Native command admitted, with the session only if the reader owns it |
| `src/ai-native/experiments/experiments.store.ts`, `.memory-store.ts`, `.repository.ts` | B1 | optional `runOrigins` tx. It joins command_states → dispatch_commands (REAL) → approvals → experiments, then LEFT JOIN sessions. No schema change |
| `src/ai-native/session.contract.ts` (hot) | B1, B4 | AiNativeAvailability*, AiNativeRunOrigin(s)*, RUN_ORIGINS_MAX 50 |
| `src/ai-native/ai-native.module.ts` (hot) | B1, B4 | two controllers and one provider |
| OUT `src/research/journey.descriptor.v6.ts` (new) | B2 / P29-R6 | v5 plus 4 cards (`ai-native-loop/next/start/read`), sha `291b1e13…a37ba`, 32 cards |
| OUT `src/research/foundation.service.ts`, `foundation.contract.ts` | B2 | serves v6 |
| OUT `migrations/1723680000198_ai-native-journey-descriptor-v6.sql` (new) | B2 | descriptor row v6. Named `ai-native-…` so it sorts with the AI Native files that `ai-native-upgrade.db.spec` checks |
| `test/ai-native-a3g-entry.spec.ts`, `.db.spec.ts`, `research-journey-v6.spec.ts` (new) | B1, B2, B4 | failing-first specs |
| `test/research-journey-v5.spec.ts`, `ai-native-flag-off(.db).spec.ts`, `ai-native-session.contract.spec.ts`, `ai-native-upgrade.db.spec.ts` | B1, B2, B4 | counts (105 routes; availability is the one ungated route), the v6 serving pin, the 19x migration regex |
| OUT `packages/contracts/openapi/ai-native-session.openapi.json`, `generated/ai-native-session.d.ts`, `fixtures/research-foundation.journey-v6.valid.json`, `test/research-foundation.spec.ts` | B1, B2, B4 | contract, fixture, revisions 3–6 |
| OUT `apps/portal/backend/tests/test_portal_registry_contract.py`, `_navigation_revision7.py`, `_registry_api.py`, `test_frontend_handoff.py`, `test_portal_links_api.py`, `test_portal_summary_service.py` | AP-01 / DX-417 | revision-8 pins, each checked against behaviour (§2 item 6) |
| OUT `frontend/src/research/screenRoutes.ts` | B2 / P29-R6 | `ai_native_*` keys resolve cold and bound; only `start` takes the run |
| OUT `frontend/src/research/JourneyMap.tsx`, `foundationRoutes.tsx` | B2, B4 | AI Native cards show OFF when the server says so. The availability read happens only when the descriptor has such cards |
| OUT `frontend/src/app/Sidebar.tsx`, `CommandPalette.tsx`, `PortalShell.tsx` | B4 / F57 | `runtimeOff` gives an entry an OFF badge, `data-runtime="off"` and the reason in its title |
| OUT `frontend/src/app/ModuleErrorBoundary.tsx` (new), `PortalRoutes.tsx` | C5 | one boundary per registry module pane. Retry reloads a chunk error and re-renders a render error; Back is there too; a path change resets it |
| OUT `frontend/src/research/RunLibrary.tsx`, `RunLibraryRoute.tsx`, `RunProgress.tsx`, `RunProgressRoute.tsx`, `ExecuteRoute.tsx`, `NewRun.tsx` | B1, U-R7, F20 | the entry link on each surface; one origins read per Library page |
| OUT `frontend/src/research/AlphaImport.tsx` | alpha_import Back | opens on step 3 for `#step=register` with an alpha |
| OUT `frontend/src/research/evidenceCursor.ts` | F35 (D5) | the cursor writes and reads only the address it was mounted on |
| OUT `frontend/src/research/EvidenceFlowRoute.tsx` | F48 | `CitedEvidenceLine`: the finding's locator, shown on the Hub |
| OUT `frontend/src/research/workspaceRoutes.test.tsx`, `runLibrary.rf06.test.tsx`, `aiNativeReverseLinks.test.tsx`, `evidenceCursor.a3g.test.tsx` (new) | B4, B1, alpha_import, F35 | the availability call is exempt from the workspace-scope check (it takes no params; the test asserts that); the origins call is filtered out of the Library-call assertions; step 3; D5 |
| OUT, **not on the allowed list** `frontend/src/lib/portalState.ts` | Portal Map NONE tooltip | the packet names this item, and the copy lives in this file. One string: "Feeds no Portal summary data — its screens read their own service, if it has one." The lead decides whether to take it |
| `features/ai-native/state/entryAvailability.ts`, `shell/RunEntryLink.tsx` (new) | B1, B4, F20 | availability reader (30 s TTL, no react-query), origins reader, entry link |
| `features/ai-native/state/returnContext.ts`, `navigation.ts`, `readout.ts`, `screens/ReadResults.tsx`, `screens/ProfileRecords.tsx` | F48, alpha_import, B2 | `journey_map` origin; `#step=register`; `parseEvidenceRef`/`citedEvidenceOf`; the cited ref travels inside `return_context` |
| `features/ai-native/shell/LibraryDialog.tsx` | B3 | the version's alpha is read from the server's registered pages, never guessed |
| `features/ai-native/AiNativeModule.tsx`, `api/types.ts` | B4 | a flag-off deep link explains why |
| `features/ai-native/__tests__/a3gEntry.test.tsx`, `a3gFinding.test.tsx`, `a3gVersionPin.test.tsx` (new) | all | unit lane |
| `e2e/ai-native/real/qe-a3g-entry.real-spec.ts` (new), `qe-p29-reverse-links.real-spec.ts` | closing proof | four real tests. The p29 Alpha Import arm now expects step Register (it pinned the old behaviour) |

## 2. Items

| # | Item | State | Cause → fix | Failing-first → green |
|---|---|---|---|---|
| 1 | B1 run origin | **done** | The Run Library had no link back to a run's session. The fix is a join on the AI Native side (no schema). It shows `Open in AI Native` (04 Verify) only to the session owner. Others get the origin word, and native runs keep `Discuss this run` | `ai-native-a3g-entry.spec.ts` (ca_a3g_entry_red/green), DB `ai-native-a3g-entry.db.spec.ts` (db_lane_g), `a3gEntry.test.tsx` RunEntryLink |
| 2 | B2 + P29-R6 | **done** | `SCREEN_ROUTES` had no `ai_native_*` keys and the descriptor had no cards → v6 adds 4 cards (requires_run false), migration 198 and `screenRoutes.ts` keys. Cold and bound both resolve; only `start` carries the run | `research-journey-v6.spec.ts` (ca_journey_v6_red/green), `a3gEntry.test.tsx` Journey |
| 3 | B3 ALPHA_VERSION → Lineage | **partly** | The ContextRef is `{ref_kind, ref}` strict, with no alpha_id (`session.contract.ts:570`). LibraryDialog linked only when the first loaded page named the version. Now it reads the server's registered pages (each pairs version with alpha) until the version appears, up to 10 pages. Past that it shows "alpha not read" plus the reason. Nothing is guessed from a name. If the version is past page 10 or not in the reader's registered list, there is still no link → backend request B3 stands | `a3gVersionPin.test.tsx` (fe_b3_red: 2 failed → green) |
| 4 | B4 / F57 | **done** | The rail and palette offered an entry the flag refuses. Now availability drives the OFF badge on the rail, palette and Journey card, and a deep link shows `data-off-reason` with the words and Back to QuantBT. Unknown (old server, 401) draws nothing | `a3gEntry.test.tsx` B4; flag-off specs |
| 5 | U-R7 entry hooks | **done** | Journey (cards), Run Library (rows), Run Progress header, Execute Replay and New Run (`Plan the next version in AI Native` / `Start in AI Native`). Feature Registry: the AI_NATIVE_LOOP registry row is the rail entry and carries the OFF state. Portal Map cards come from the registry unchanged | `a3gEntry.test.tsx` |
| 6 | DX-417 pins + Portal Python tests | **done** for the pins | Each pin was checked against behaviour. The rev7 navigation test rebuilds rev 7 and compares it to the `29607a05^` registry byte for byte (py_rev7_reconstruction_check). 114 passed (py_pins_red_base: 7 failed). Still failing and not mine: `test_m0_freeze` ×3 + `test_release_report` hygiene (stale manifest, env drift) and `test_compat_parity` (fastapi OpenAPI drift) | py_pins_red_base → py_pins_green |
| 6a | m0-freeze `links_sidecar` (for the lead, not edited) | listed | `upgrade/backend/bar05/m0-freeze-manifest.json` `file_digests.links_sidecar` = `sha256:5fe5ea3f…a0a1a6`, while `apps/portal/registry/links.v1.json` is now `sha256:c7d1a608…ea215` (changed by `29607a05`). `file_digests.registry_source` `620c6cf8…` vs now `160adc0f…`. `frozen_at_commit 1da3a8cf`. 13 entries are stale in total (py_m0_freeze_base) | — |
| 6b | visual.spec.ts baselines (not regenerated) | listed | The baselines date from 2026-10-03, before rev 8. Expected diffs from rev 8's research group (QuantBT Backtest + AI Native Loop in place of Alpha Pool / Mining / Composer): every `SCREENS` shot with the rail visible (tablet/laptop/workstation × light/dark: command-center, portal-map, planning-*), `portal-map-*` at all breakpoints (AI Native Loop card), `RUN_SCREENS` laptop/workstation, `ADMIN_SCREENS` (users-access, profile-access, users-access-profile, alpha-version) laptop, `command-center-{partial,unavailable,empty}`. Not expected: `auth-*` (no shell), `*-print` (rail is no-print), and mobile non-map shots (rail in drawer). My change adds no visible pixel when the stub does not serve `/availability` (it reads as unknown) | — |
| 7 | n29 :365-366 | **reported** | On revision 8, base and mine alike: `N29 acceptance rejected: registry revision 7 drifted` (:365, `registry.json` and `fixtures/registry.public.json` are 8). :366 (`accepted_scope.br_ex_72.registry_revision == 7`) holds, because the pack pins 7. Probe (a patched copy in scratchpad, script untouched): the next failures are `evidence digest drifted: br72_registry_source_sha256` and `br72_registry_public_sha256`. Nothing else drifts. Fix needs `scripts/**` plus the n29 pack under `services/portal-execution-edge-rs/contracts/` (neither is mine) | n29_rev8.log |
| 8 | AP-02 regression | **done** | Highlights unchanged for `/execution`, `/governance/approvals`, `/deployments/alphas`, `/deployments/accounts`, research and AI Native. Only `/execution/operations` is listed as expected to change. Each registry route is wrapped by C5 with no behaviour change; `execution.test.tsx` green | `a3gEntry.test.tsx` AP-02; ai-native+execution lane |
| 9a | F20 | **partly** | The AI Native half is done. A Library opened with a `workspace_id` that is not the session's used to offer `Discuss this run`, which opens a session whose run read answers 404. Now origins answers 404 (boundWorkspaceId) and the row says `AI Native · other workspace` with the reason, and shows no link. The Run Progress and Hub per-run 404s already draw `Run not available` / RunNotFound (never empty success). The Research read model half (the list shows runs whose Research per-run reads 404) is not reproduced from code: both are workspace + membership scoped (`run-library.controller.ts:66`, `progress.repository.ts:380`). It needs the receipt's actor and workspace pair to pin down. Research owner | `a3gEntry.test.tsx` F20 (fe_f20_red → green) |
| 9b | F35 (D5) | **done** | `evidenceCursor.ts`. Back moves the browser (popstate, then hashchange) before React unmounts the Hub. The hashchange listener, and any late write (clamp, hand-off), then wrote `window.location.pathname` (now the previous route) + the Hub hash. Now the cursor writes and reads only the pathname it was mounted on, taken again when the run changes. The hash, cursor, fold and selection restore on Back as before (the existing cursor tests pass) | `evidenceCursor.a3g.test.tsx` (fe_f35_red: 2 failed → 3 green) |
| 9c | F48 | **done (with stated fallback)** | A finding's open now carries its `evidence_ref` (S9-F12 grammar, parsed strictly) inside `return_context.cited`, the one entry state the Hub's history writes keep. The Hub draws `cited by the finding · lane · registry · metric · revision`. The Hub cursor has no metric key, so it opens at the run's head and says so. A locator naming another run is stated, not placed. The fallback with no locator is the button title `NO_METRIC_LOCATOR` ("this finding names no metric locator · the Hub opens at the run's head") and `data-locator="NONE"`. The Research request (a Hub key for lane + metric) stays for focusing the metric itself | `a3gFinding.test.tsx` (fe_f48_red 5 failed → 5 green) |
| 9d | C5 | **done** | `ModuleErrorBoundary` per registry module pane | `a3gEntry.test.tsx` C5 |
| 9e | Portal Map NONE tooltip | **done** (file outside the list, see §1) | — | `a3gEntry.test.tsx` dataModeBanner |
| 9f | alpha_import Back → step 1 | **done** | `returnContext.ts` build appends `#step=register`; `AlphaImport.tsx` opens step 3 for a context alpha | `aiNativeReverseLinks.test.tsx` |
| — | Legacy rows | none seeded | No item needed a row the cell lacks. The real spec reads existing journey runs | — |

Lane counts (final):
- FE `src/features/ai-native` + `src/execution/execution.test.tsx`: **1637 / 1637 pass** (fe_ai_native_final).
- FE `src/research src/app src/portal`: 258 failed / 3876 passed. The 17 failing files are exactly the base's set (DataDeclaration / NewRun / coveragePrefill / w4; `diff` of the failing-file lists is empty). The base had 258 failed on the same files, so I add none. `engineAtlas.f3` flakes in the base; PortalShell "gives AI Native Loop the rail" failed once under load and passes alone.
- FE tsc: 22 errors, the same as base (DataDeclaration casing).
- control-api: tsc build clean; a3g-entry 17, journey v5+v6 27. Full non-`.db` suite (local, `ca_full_final.log`): 398 files passed, 66 failed (25 tests failed, 7169 passed, 2821 skipped). All 66 are environmental. They are PostgreSQL specs not named `.db.spec` (`ECONNREFUSED 127.0.0.1:5432`, then `undefined.app`/`.end` in their teardown), plus `eds08`/`maximum-data` reading `/services/…` from an unset repo root, `elp210` certs, and `environment-parity`. None import a file this patch touches, and every ai-native, journey and foundation spec passes. The lead should rerun the PG ones on the server lane.
- DB lane (server, flock, 55432): a3g-entry.db 2, upgrade.db 6, experiments.db 14, flag-off.db 5. All green.
- contracts `research-foundation.spec` 19/19.
- Portal Python 114 pass in the touched files.
- e2e: the new real spec typechecks. It was **not run**: it needs the patch deployed on a cell, and the dev cell must not be rebuilt.

## 3. Contract / route / field / migration / flag changes

- `GET /api/v1/quantbt/ai-native/availability` (`aiNativeAvailabilityGetV1`): `{schema_version "ai_native.availability.v1", feature_id "AI_NATIVE_LOOP", state AVAILABLE|UNAVAILABLE, reason_code AI_NATIVE_NOT_ENABLED|AI_NATIVE_RUNTIME_OFF|null}`. SessionGuard only, **ungated** (the one route of the module the flag does not close). `private, no-cache`, no ETag.
- `GET /api/v1/quantbt/ai-native/run-origins?run_ids=a,b[&workspace_id]` (`aiNativeRunOriginsGetV1`): items `{run_id, origin AI_NATIVE|NO_AI_NATIVE_COMMAND, experiment_id, command_id, session_id (owner only), session_access OWNER|NOT_OWNER|NO_SESSION|null}`, 1–50 distinct ids, strict. Gates: module + experiments + session. Membership neutral 404; a named foreign workspace is 404. ETag/304.
- Route count 103 → 105. Flag-off gates 104; experiments-off adds 1.
- Journey descriptor revision **6** (sha `291b1e13eb…a37ba`) + migration `1723680000198_ai-native-journey-descriptor-v6.sql` (one insert into the descriptor registry). Fixture etag `W/"research-journey-0a9b872e9eeb8f4cc3f7e699"`.
- FE screen keys `ai_native_{loop,start,write,refine,verify,read,next}`. RETURN_ORIGINS `journey_map`. `return_context.cited` (an optional evidence ref, re-parsed on read). `#step=register` on the alpha_import way back.
- No flag added or changed. No schema change.

## 4. Proposed DX rows (the lead numbers them) and what they move

| Row | Decision | Moves | Real spec at closing |
|---|---|---|---|
| DX-A3G-1 | `/availability` is ungated (SessionGuard only), so a flag-off server can say it is off; it is the module's one exception | B4, F57 (sidebar half), QF-GW-37 note | `QE-A3G-availability` (on); the off arm is unit-tested, since the env cannot be changed |
| DX-A3G-2 | Run origin is a read-side join on AI Native tables, owner-only session id, no RunLibraryItem field | B1, U-R7 (Library) | `QE-A3G-library-origin` |
| DX-A3G-3 | Journey descriptor v6 + migration 198; cards need no run, only `start` carries one | B2, P29-R6 | `QE-A3G-journey` |
| DX-A3G-4 | Entry hooks on Library, Progress, Execute, New Run, Journey; no link is ever drawn while off | U-R7 | `QE-A3G-library-origin`, `QE-A3G-journey` |
| DX-A3G-5 | ModuleErrorBoundary per registry pane | C5 | unit only (a real chunk failure cannot be forced on the cell without route stubs) |
| DX-A3G-6 | Portal Map NONE copy (`lib/portalState.ts`, outside the list) | Portal Map tooltip | unit |
| DX-A3G-7 | alpha_import Back lands on Register (`#step=register`); `qe-p29-reverse-links` updated | QE-P29-alpha-links limitation removed | `QE-P29-alpha-links` (rerun) |
| DX-A3G-8 | the cursor owns only its mount address (D5) | F35, D5; the `atHub` wait in qe-p29 is no longer needed | `QE-A3G-hub-back` |
| DX-A3G-9 | a finding carries its evidence ref; the Hub shows it, with a fixed fallback | F48, QF-05-13 (still partial until the Hub can focus a metric) | QE-P24 finding spec + check `[data-cited-evidence]` (not added: no stable PRESENT finding on the cell found from code) |
| DX-A3G-10 | a version pin's alpha is read from registered pages (≤10), never guessed | B3 partial | unit; real needs a version pinned past page 1 |
| DX-A3G-11 | a Library of another workspace says AI Native cannot discuss its runs | F20 AI Native half | unit; real needs a member of two workspaces |
| DX-A3G-12 | test exemption: the availability call takes no workspace params (workspaceRoutes) | — | — |

Matrix / QE-T: B1, B2, B4, P29-R6, U-R7, F35, F48 (fallback), C5 → PASS once the real specs run green on a deployed cell. B3 and F20 stay partial.


## 5. Blockers (exact limit)

- **B3 fully**: the `AiNativeContextRef` is `.strict()` `{ref_kind, ref}`, so it cannot carry the validated alpha id. A version past 10 registered pages, or not in the reader's list, has no link. Backend request (@codex): an `alpha_id` on ALPHA_VERSION pins, set by the server at pin time, or `authoring/sources?alpha_version_id=`.
- **F20 Research half**: the Research read model is not mine. I could not reproduce from code a run that the list shows and its per-run read refuses in the same workspace. The receipt's actor and workspace pair is needed.
- **F48 metric focus**: needs a Hub cursor key for lane/metric (Research request from S12_P22 §7 stands).
- **n29**: the fix lives in `scripts/execution-n29-product-acceptance.py` (revision pin) and in the n29 pack's `product-acceptance.v1.json` evidence digests + MANIFEST under `services/portal-execution-edge-rs/` (both forbidden to me).
- **Scripts pinning revision 5** (not edited): `scripts/research-loop-v11/p09-foundation.spec.ts` (imports v5, expects registry rows up to 5) and `scripts/research-p23/w1-w2-read-receipt.mjs:38-39` (revision 5 + its sha) will need revision 6.
- **m0 freeze / visual baselines**: the lead or Bobby must regenerate them (listed in §2 6a/6b).
- The real spec is not run: a cell with this patch deployed is required, and the dev cell must not be rebuilt.

## 6. Noticed elsewhere

- The AI Native capabilities reader still points at the journey **v5** fixture (`JOURNEY_FIXTURE`). It should follow the served revision.
- `readout.service.ts:227` hard-codes `lane: HISTORICAL` (already raised in S12_P29).
- The AI Native entry resolver drops `workspace_id` (AI Native is session-bound, DX-P2B-06). That is consistent, but a Research screen of another workspace is now the only place that says so (F20).
- `npx tsx` fetched `tsx@4.23.15` from npm into the npx cache during an early fixture generation (no vendor or model API; disclosed).
- `apps/control-api/node_modules` and `packages/contracts/node_modules` in the clone are symlinks to `SP/p30be/apps/control-api/node_modules`, because the s12w2 copy was emptied by the macOS /tmp cleaner. They are not in the patch.
