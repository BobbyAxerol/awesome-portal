# QUANTBT_E2E_READINESS · QuantBT readiness (QR layers) and the current blocker register (A2 §4, §5)

Part 0 is the measured QR-CELL / QR-MANUAL / QR-AI result of S12 P5–P8. Part I is the QR-CODE / QR-CONTRACT inventory of the 14 surface groups of A2 §4.2 (written at P1 on adaa3b42; refreshed on 2026-10-29 at the code head 45b95065 with the `reachable` and `native_receipt_ref` columns filled from the cell receipts). Part II is the triage of every open S11 gap into the six A2 §5.1 categories; it is the current register and links the original BR / F ids (INTEGRATION_GAPS.md, UPSTREAM_PROPOSALS.md stay as history).

# Part 0 · QR-CELL, QR-MANUAL and QR-AI (S12 P5–P8, measured; corrected by the P9 rechecks; updated by P10)

```text
measured:   2026-10-29 · cell ai-native-cell built from 247c5f184dbd5e317342b80bf5a13d785db44438, rerun on 8d3a45868f6e6d6a01333e5d36237601868ca4e6 (second recheck) and on 45b95065aeeb4f4b9f89ff7033dcb55e3513c038 (P10; images in REAL_BROWSER_E2E_REPORT.md)
engine:     quant-worker-py runs quantbt-engine 1.1.1 + native 0.4.2 (read inside the container); control-api has no engine
data:       bit-exact snapshot of the canonical historical market data, manifest sha256-16 1f16db3544a9fb59 (cell home, DX-328)
receipts:   REAL_BROWSER_E2E_REPORT.md (sha256-16 per receipt); Part I below is refreshed at 45b95065 (S12-P11) with row-level receipt refs
```

QR-CELL = the surface runs on the cell. QR-MANUAL = the manual Research path in a real browser (QE-J01 with AI Native ON and OFF). QR-AI = the AI Native path in a real browser with the scripted test adapter (inference only is scripted; every read, write and run goes through the real services).

| Group (A2 §4.2) | QR-CELL | QR-MANUAL | QR-AI | Evidence / limit |
|---|---|---|---|---|
| Identity / ACL | PASS | NOT_RUN (J01 is ADMIN only) | PARTIAL | T003 (ADMIN shell); T004 member / outsider checks are API reads (lane DOMAIN_API_REAL); J09 adds the revoked identity (cross-workspace 404 without echo, revoke ends the stream); `AUTH_MODE=dev`, the Access layer is not exercised |
| Capability | PASS | PASS | PASS | J01 setup options; J07 `read_more` capabilities SUCCEEDED |
| Data | PASS (dataset index, `cell.sh index`) | PASS | BLOCKED (bars) | J01 New Run profile; J02 CANDLE half and J09 cutoff need readable bars: fixture / venue candles off, datasets metadata only (R5) |
| Source / import | PASS | n/a (built-in) | PARTIAL | J03 template → contract error → native gates → DRAFT; duplicate replay and version conflict 409 sent through the API; preview and target check need bars (R5); cold Import not driven |
| Setup | PASS | PASS | PARTIAL | J01 window suggestions; J04 plan inputs typed by hand, pins required, no default invented; J06 types the 2×2 batch in 04's composer (DX-345); the J06 baseline, reuse and expiry plans are still sent through the API |
| Preflight / admission | PASS | PASS | PASS | J01 preflight 201; J04 / J06 admission through the authority; F5 import cap `503 RESEARCH_ADMISSION_SATURATED` (observed); the session probe allowance gate on 04 (J06; its size is not in a receipt) |
| Dispatch / worker | PASS | PASS | PASS | J01 / J04 / J05 / J06 runs on quant-worker-py; J06 one node per click (batch typed in the composer); J10 restart at approve → one run; QF-04-15 Cancel run → CANCELLED at the authority (`FEATURE_AI_NATIVE_RUN_CANCEL` on in the cell only) |
| Progress | PASS | PASS | PASS | J04 RUNNING → COMPLETED and evidence PENDING → PARTIAL; QF-04-15 `POST …/cancel` through 04 → CANCELLED; J12 a run admitted before the runtime off switch COMPLETES (DX-344); F12 stays for the env-flag path: a run executing when control-api is recreated is lost (P9 J12) |
| Evidence | PASS | PASS | PASS | J01 Hub 8 tiles = `GET /evidence`; J04 C06 cells and 6 Hub tiles; the J06 baseline reaches Hub readiness COMPLETE since the drafts size by weight 1 (F10 cause: the template's fixed notional, DX-342) |
| Research diagnostics | PASS | NOT_RUN (manual screens not driven) | PARTIAL | J05 / J07 freeze, lineage, requested spec SUCCEEDED; the search and release-candidate reads answered `FAILED READ_UNAVAILABLE` on 1-trial p17 runs (typed, recorded); Search / Freeze screens not opened |
| Compare / lineage | PASS | NOT_RUN (manual) | PASS | J07 Open in Compare → Research Compare pair mode; J05 lineage read; J08 child version lineage |
| Reports / publication | PASS | PASS | NOT_RUN | J01 report 6 headline values + 1 withheld with its reason; the only AI-path report read (J07 `read_more`) was `DENIED TOOL_NOT_IN_TASK_SUBSET`, so no AI-path report read succeeded |
| Shared limits | PASS | NOT_RUN (no manual-path limit shown) | PARTIAL | F5 import cap (observed), J06 `409 DISPATCH_PACING_ACTIVE` and the probe allowance gate on 04, J12 runtime-off 404; no shared manual / AI capacity read (R4, BLOCKED) |
| Navigation | PASS | NOT_RUN (manual navigation not driven beyond J01) | PARTIAL (AI Native side only) | J08 `/enter` resolver + Back to Evidence Hub, browser Back / Forward; Research-side entry hooks into AI Native not built (BR-09 / BR-86, protected) |

Not claimed here: reuse approved and shown on 04 (the exact-reuse plan is VERIFIED through the API in J06), a native provider (QE-P), Firefox / WebKit, a load lane, the Access layer, any positive QuantBT run by a non-ADMIN (run creation needs ADMIN, readiness Finding 9). Second recheck (DX-338): QR-AI is PASS only for Capability, Preflight / admission, Dispatch / worker, Evidence (readiness PARTIAL) and Compare / lineage; P10 adds Progress (cancel, runtime switch) and Evidence without the readiness caveat; QR-MANUAL is NOT_RUN where only AI Native evidence was cited (Identity / ACL, Shared limits, Navigation). Part I below was refreshed at 45b95065 (S12-P11): every locator re-read, the S12 consumer changes recorded (B9, B10, setup-options through the route handler), and each row's `reachable` names its receipt. Two row-level readings differ from this table and are left for the owner to settle: Compare / lineage (the browser Compare page's compare read answered 404 in J07, §4 item 10) and Research diagnostics (the search read failed on 1-trial runs).

# Part I · QR-CODE and QR-CONTRACT (refreshed at 45b95065 with cell evidence)


```text
package:       Part I refresh (S12-P11) · A2 QE-0 · AI Native Loop V1.1-A2 qualification
code head:     45b95065aeeb4f4b9f89ff7033dcb55e3513c038 (S12-P10). The tree read is the docs head 062fcc1c6531e8027e689bf14017d50388e2902f
               (tree b1b5d1923b12676ba7c66ca6ecb697691918b123); `git diff --name-only 45b95065 062fcc1c` = the J06 real spec + docs only, so the code is 45b95065
first written: P1 at adaa3b42fcc8f107c78241710679a827c22c183c (static read, every runtime column NOT_RUN)
refreshed:     2026-10-29. Every file:line below was re-read on the 45b95065 tree. 206 non-docs files changed between adaa3b42 and 45b95065, all under
               AN/, FE/features/ai-native/, apps/control-api/src/config.ts, migrations 171 and 180, packages/contracts (AI Native only), tests and e2e
               specs; 0 files changed under CA/, PY/, FE/research/, the research contracts, compose*.yaml, deploy/, scripts/ or apps/portal/registry/.
               Locators into unchanged files were kept after a line-content check; locators into changed files were re-located by content.
requirement:   A2 §4.1, §4.2 (14 groups, 8 columns), §4.3, §4.4
runtime facts: (a) the 17 receipts listed in REAL_BROWSER_E2E_REPORT.md, sha256-16 re-computed on the server, all equal to the table there;
               (b) the `network` arrays of their redacted `.shareable.json` copies (method, path, status), ids normalised;
               (c) the running cell's flags, read with `docker inspect` (variable names and true / false only, no other value printed);
               (d) the cell's quant-worker-py container log (one traceback, quoted in UPSTREAM_REQUESTS_A2_5_2.md F12).
               This refresh made no authenticated call and changed nothing on the cell.
```

Locator convention: paths are relative to the repo root; `CA/` = `apps/control-api/src/research/`, `AN/` = `apps/control-api/src/ai-native/`, `FE/` = `apps/portal/frontend/src/`, `PY/` = `apps/portal/backend/src/portal_api/`, `MIG/` = `apps/control-api/migrations/`, `CT/` = `packages/contracts/`, `CELL/` = `upgrade/ai_native_loop/implementation/cell/`.

Receipt keys used in the tables (all on the 45b95065 cell; files `~/.config/ai-native-cell/receipts/45b95065aeeb/<test_id>.json`, owner-only):

| key | test_id | sha256-16 | key | test_id | sha256-16 |
|---|---|---|---|---|---|
| T003 | `QE-T003-admin-shell` | `4e4f1bb66283e638` | J05 | `QE-J05-agent-actions` | `e036d67c14abd2f8` |
| T004m | `QE-T004-researcher-negatives` | `4c6f0a2dcb6d3828` | J06 | `QE-J06-matched-batch` | `e6eb0ad7860e51a2` |
| T004o | `QE-T004-outsider-session` | `faf7717a15612dc2` | J07 | `QE-J07-protocol-readout` | `a63375729c264f75` |
| J01on | `QE-J01-manual-delta-ai-native-ON` | `051ff9ffea615d58` | J08 | `QE-J08-evidence-next-version` | `f99576c8686decad` |
| J01off | `QE-J01-manual-delta-ai-native-OFF` | `2b5735708bfc5958` | J09 | `QE-J09-permissions-multi-user` | `b087a94f753ef9fe` |
| J02 | `QE-J02-cold-analysis` | `f843bba7ae0b3ffd` | J10 | `QE-J10-crash-reconnect` | `0b832ce02c5813ab` |
| J03 | `QE-J03-imported-draft` | `1794b21c66387de5` | J11 | `QE-J11-long-context` | `cf4d40b3477e1af0` |
| J04 | `QE-J04-fixed-probe` | `b8c3d50821d08716` | J12 | `QE-J12-flag-off-restore` | `a6507cdb3a78b3ff` |
| QF0415 | `QF-04-15-run-cancel` | `4dd11a5b2d9e2231` | BR110 | `BR-110-drill` (`receipts/br110/summary.txt`) | `5ee1c0f13f1d522e` |

How a receipt is cited: `net` = the call is in that receipt's network log with the status shown (browser HTTP); `exp` = the agent's in-process read is named in that receipt's exposure-row or tool-receipt list; `assert` = an assertion of the receipt shows the effect (for in-process calls that leave no network entry). J01on / J01off are the manual Research path, not AI Native. J04's network log starts with J03's requests (shared session). A network entry does not say which screen issued it.

## 0. Baseline facts that change how the rows read

Re-verified on the server checkout (the sandbox clone is shallow): `git diff --name-only 7818d563 45b95065 -- apps/control-api/src apps/portal/backend compose.yaml deploy apps/control-api/migrations scripts | grep -v -E 'ai[-_]native'` → `apps/control-api/src/app.module.ts`, `apps/control-api/src/config.ts`.

| # | Fact | Locator |
|---|---|---|
| B1 | The producer code is byte-identical to the approved base 7818d563 at 45b95065. The only non-AI-Native files changed between 7818d563 and 45b95065 in `apps/control-api/src`, `apps/portal/backend`, `compose.yaml`, `deploy`, `scripts` and migrations are `app.module.ts` (+6 lines: 3 code lines and 3 comments; P1 said +4) and `config.ts` (+202 lines of AI Native flags; +176 at adaa3b42). `CA/**` and every non-`ai_native` Python file are unchanged. | the command above |
| B2 | Frontend protected wiring touched by AI Native: `QuantBTModule.tsx` (+3 / −1: one lazy import, the screen regex extended with `ai-native(\/.*)?`, one route) and `QuantBTSubnav.tsx` (+2). Same at adaa3b42 and 45b95065. | `FE/features/quantbt/QuantBTModule.tsx:80`, `:256`, `:446`; `git diff --numstat 7818d563 45b95065 -- apps/portal/frontend/src/features/quantbt` |
| B3 | **AI Native's control-api consumers call Research in-process**, through injected Nest services. They do not call Research over HTTP, so the Research HTTP guards (SessionGuard, `isMember`, `x-portal-csrf`) do not run on the AI path; AI Native re-applies them in its own controllers and readers and passes the request's PortalUser to every upstream method that takes one. Since S12-P2B the compile service also calls the Research `setup-options` route handler itself in process (`ResearchRouteRunSetupProducer`, no copy). | `AN/experiments/dispatch/real-run-admission.ts:86-95` (injections), `:166-174` (`runs.create(user, …)`); `AN/experiments/run-setup.producer.ts:56-79`; `AN/authoring/validation.service.ts:197`, `:206`; `AN/authoring/registration.service.ts:159`; `AN/session.controller.ts:93`, `:404-413`; `AN/context/readers/evidence.ts:179` |
| B4 | **The browser half of AI Native calls Research HTTP directly** through the existing Research clients. On the cell the AI Native receipts' network logs hold `GET /api/v1/quantbt/runs/{run}/evidence` (J04, J05, J07, J08), `…/current-source/evidence` and `…/evidence/series` (J04, J08), `GET /api/v1/research/runs/{run}/requested-spec` (J04, J05, J07, J08), `GET /api/v1/quantbt/runs` and `GET /api/v1/research/datasets/catalog-v2` (all browser receipts), all 200. | `FE/features/ai-native/screens/LoopMap.tsx:435` (atlas), `:441` (catalog); `FE/features/ai-native/screens/ChooseRunCard.tsx:28`; `FE/features/ai-native/state/useRunEvidence.ts:120`, `:137`, `:154` |
| B5 | REAL vs FIXTURE is one switch per deployment for every reader: `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE`. Run admission uses `FEATURE_AI_NATIVE_FIXTURE_RUNS`. Both are `false` on the cell (docker inspect; forced by the overlay). | `AN/ai-native.module.ts:338-355`, `:488-493`; `apps/control-api/src/config.ts:218`, `:280`; `CELL/compose.ai-native-cell.yaml:46-47` |
| B6 | `compose.yaml` passes **no** `FEATURE_RESEARCH_*` and **no** `FEATURE_AI_NATIVE*` variable to control-api (`compose.yaml:9-45`). Research flags reach control-api only through `deploy/compose.research-progress.yaml:17-35`. No compose file, deploy file or script passes any AI Native variable (`git grep -i -E 'ai_native\|ai-native' 45b95065 -- 'compose*.yaml' deploy scripts` = 0). The cell passes them through its own overlay, which is outside those paths. | `compose.yaml:9-45`; `deploy/compose.research-progress.yaml:17-35`; `CELL/compose.ai-native-cell.yaml:21-59` |
| B7 | Every `FEATURE_RESEARCH_*` defaults to `"false"` at `config.ts:88…208` (unchanged since adaa3b42). The boot dependency rules moved from `:709-837` (adaa3b42) to `:735-863` (10 lines inserted at 376, 16 at 664). | `apps/control-api/src/config.ts:88`, `:98`, `:101`, `:109`, `:114`, `:119`, `:124`, `:129`, `:133`, `:139`, `:145-150`, `:157`, `:162`, `:168`, `:173`, `:179`, `:185`, `:192`, `:197`, `:202`, `:208`; rules `:735-863` |
| B8 | All 28 Research controllers and all AI Native controllers are registered unconditionally in `AppModule`. Feature gating happens inside services (Research: typed 503) or in guards (AI Native: typed 404). `AI_NATIVE_CONTROLLERS` now ends with the S12-P2A runner / Loop Map summary and the S12-P2B preferences controllers. | `apps/control-api/src/app.module.ts:357-384` (Research), `:386` (`...AI_NATIVE_CONTROLLERS`), `:676` (`...AI_NATIVE_PROVIDERS`); `AN/ai-native.module.ts:266-300` |
| B9 | New since P1 (S12-P10, DX-344): the runtime off switch. While the file named by `AI_NATIVE_RUNTIME_OFF_FILE` exists, the AI Native guard answers 404 and the background passes stop, without a control-api restart. The cell sets the path. J12 used it (assert: the admitted run COMPLETED, control-api not restarted). | `apps/control-api/src/config.ts:380-382`; `AN/runtime-switch.ts:1-14`; `AN/ai-native-enabled.guard.ts:24`; `CELL/compose.ai-native-cell.yaml:58` |
| B10 | New since P1 (S12-P2B): scope-only authority reads inside `RealRunAdmission`, used instead of a per-command `progress(user, …)` where no user is needed: Run Library `ids` status poll, the newest runs of one alpha, Hub core digests. The command lookup by `client_intent_id` is still unavailable (BR-14). | `AN/experiments/dispatch/real-run-admission.ts:98-110`, `:113-122`, `:125-138`; consumers `AN/experiments/dispatch/pacing.service.ts:175-183`, `AN/experiments/dispatch/reconcile.service.ts:324-325`, `AN/memory/readout.service.ts:112-113`, `AN/experiments/compile.service.ts:239-240`; lookup `AN/experiments/dispatch/run-admission.port.ts:148-153`, `AN/ai-native.module.ts:494` |

Column legend for §1 (A2 §4.2):

- `present_in_code`: YES or NO, with a locator on the 45b95065 tree.
- `registered_in_runtime`: module registration in code, then the cell state: `cell ON` / `cell OFF` names the gating flag as read from the running container (docker inspect, 2026-10-29). A route registered in code with its flag ON is still only reachable if a receipt shows it.
- `authorized`: the role or ACL rule, with a locator.
- `reachable`: `REACHED` = a receipt shows the call answering on the cell (key + how: `net`, `exp`, `assert`); `REACHED (indirect)` = a receipt shows an effect that cannot happen without the call, and the call itself is not logged; `ANSWERED <code>` = the surface answered with a typed refusal; `NOT_RUN` = no listed receipt shows it; `BLOCKED (<request>)` = the cell cannot answer it until the named upstream request or grant.
- `consumer_compatible`: YES, NO or PARTIAL, with the reason.
- `native_receipt_ref`: the receipt key(s) carrying the evidence for `reachable` (sha256-16 in the key table above); `—` when there is none.
- `status`: the class in the repo compose (code defaults, not the cell):
  - `CODE_PRESENT·DARK`: the code exists, and the default flag or compose leaves it off.
  - `CODE_PRESENT·UNFLAGGED`: no flag, but still needs a cell.
  - `PARTIAL`: a consumer gap.
  - `GAP`: missing.
- `owner_if_blocked`:
  - `TV`: thanhvuong (AI Native consumer, cell manifest).
  - `BOBBY`: producer or grant.
  - `CODEX`: backend authority.

Cell flag state used below (control-api unless noted): every `FEATURE_AI_NATIVE*` core flag ON, `FEATURE_AI_NATIVE_RUN_CANCEL` ON (cell only, DX-339), `FIXTURE_RUNS` / `FIXTURE_EVIDENCE` / `FIXTURE_BRIDGE` OFF, `AI_NATIVE_PROVIDER_ADAPTER_MODE=TEST_ADAPTER`, `AUTH_MODE=dev`, `PORTAL_ENV=local`; research ON: `RUN_PRODUCER`, `PROGRESS`, `RETAINED_ARTIFACTS`, `EVIDENCE`, `IMPORTED_EXECUTION`, `CURRENT_SOURCE`, `WFO_PROFILE`, `SPLIT`, `SEARCH`, `FREEZE`, `REPLAY`, `RUN_LIBRARY`, `LINEAGE`, `COMPARE`, `REPORTS`, `WHATIF`, `ARTIFACT_BYTE_VERIFY`; research OFF: `FULL02…FULL06_PROFILE`, `RELEASE_CANDIDATES`, `RELEASE_CANDIDATE_PUBLICATION`, `PREVIEW_LONG_WFO`; `FEATURE_EXECUTION_PUBLIC_MARKET_CANDLES` OFF. portal-api: `PORTAL_FEATURE_RESEARCH_RUN_PRODUCER` ON, `PORTAL_HISTORICAL_DATA_MODE=required`. quant-worker-py: `RUN_PRODUCER`, `PROGRESS`, `RETAINED_ARTIFACTS`, `IMPORTED_EXECUTION`, `WFO_PROFILE`, `WHATIF` ON, `FULL0x` OFF, data mode `disabled` (the worker re-hashes the sealed snapshot, Q1).

---

## 1. Runtime inventory, 14 groups (A2 §4.2)

### 1.1 Identity / ACL

| surface | present_in_code | registered_in_runtime | authorized | reachable | consumer_compatible | native_receipt_ref | status | owner_if_blocked |
|---|---|---|---|---|---|---|---|---|
| Session cookie guard (`SessionGuard`): ACTIVE session and user, no `mustChangePassword`, resolves the human workspace | YES `apps/control-api/src/facade/session.guard.ts:28`, `:100-105` | YES provider `app.module.ts:667-669`; cell: no flag | any ACTIVE user | REACHED: every browser receipt signs in; the revoked identity's open stream ends with `auth.expired` (J09 assert) | YES. Every AI Native controller has `@UseGuards(AiNative*EnabledGuard…, SessionGuard)`, e.g. `AN/session.controller.ts:93`, `AN/experiments/experiments.controller.ts:180`, `:239`, `AN/authoring/authoring.controller.ts:228` | T003, T004o, J09 | CODE_PRESENT·UNFLAGGED | — (the Cloudflare Access layer in front is not exercised: `AUTH_MODE=dev`) |
| Workspace membership (`WorkspacesRepository.isMember`) | YES. Research controllers (27 of 28) and AI Native: `AN/session.repository.ts:154`, `AN/commands.ts:117`, readers `AN/context/readers/evidence.ts:179`, `capabilities.ts:93`, `alpha.ts:86` | YES; cell: no flag | member, else typed 404 | REACHED: member and non-member read the admin's session, draft and save as `404` with no id or count echoed; Run Library outsider `404` (assert) | YES. AI checks membership itself before every in-process upstream call (`guardedRead`, e.g. `AN/context/readers/search.ts:148`) | T004m, T004o, J09 | CODE_PRESENT·UNFLAGGED | — |
| CSRF (`x-portal-csrf` double submit + Origin) | YES `apps/control-api/src/auth/cookies.ts` (`CSRF_HEADER`); Research copies, e.g. `CA/run-create.controller.ts` | YES; cell: no flag | same-origin browser | REACHED (positive only): AI Native writes with the header answer 2xx (J03 `POST …/authoring/validations` 201, J04 `POST …/approvals` 202, net). A refused write without the header is not in a listed receipt | YES (own copy). `AN/session.controller.ts:404-413`, `AN/experiments/dispatch/commands.controller.ts:101-112`, `AN/authoring/authoring.controller.ts:169`, `AN/analysis/analysis.controller.ts:252` | J03, J04 (positive); negative: unit only | CODE_PRESENT·UNFLAGGED | TV (a cell negative CSRF receipt) |
| Role rules | YES. Run create: `ADMIN`+ACTIVE+no forced password change (`CA/run-admission.service.ts:161-162`). Alpha activate: `ADMIN` (`CA/alpha-import.service.ts:51-52`). P04 install: `ADMIN` (`CA/p04-delta-binding.service.ts:38-44`). Cancel: requester or `ADMIN` (`CA/progress.service.ts:832-835`) | YES; cell: no flag | as listed | REACHED: a member's Check plan → INCOMPLETE `RESEARCH_RUN_CREATE_FORBIDDEN`, a forced approval → `409 PLAN_DIGEST_MISMATCH`, no run (J09 assert); ADMIN creates (J01on/off, J04); the requester (ADMIN) cancels (QF0415) | YES, by passthrough (`AN/experiments/dispatch/real-run-admission.ts:166-174`; `AN/experiments/dispatch/classify.ts:36-45`). Only ADMIN can create runs, manual or AI (decided DX-339) | J09, J01on, J04, QF0415 | CODE_PRESENT·UNFLAGGED | BOBBY if a non-ADMIN researcher must create runs (producer rule) |
| Identities seeded in a compose cell | YES `deploy/control-api/bootstrap-users.yaml` (bobby, stan, thanhvuong), baked by `deploy/images/control-api.Dockerfile:29`; command `compose.yaml:197`. The cell mounts its own `CELL/bootstrap-users.cell.yaml` (cell-admin ADMIN, cell-researcher, cell-outsider, cell-revoked) over it (`CELL/compose.ai-native-cell.yaml:60-62`) | YES (`control-api-bootstrap` one-shot) | INVITED users; activation is an operator command (`CELL/identities.py`) | REACHED: ADMIN shell (T003), member and non-member (T004m, T004o), revoked (J09) | n/a | T003, T004m, T004o, J09 | CODE_PRESENT | — (done on the cell; the repo file is unchanged) |

### 1.2 Capability

| surface | present_in_code | registered_in_runtime | authorized | reachable | consumer_compatible | native_receipt_ref | status | owner_if_blocked |
|---|---|---|---|---|---|---|---|---|
| `GET /api/v1/research/quantbt/atlas` (engine atlas) | YES `CA/foundation.controller.ts:44`; type `CT/generated/research-foundation.d.ts` | YES `app.module.ts:362`; cell: no flag | member | REACHED: manual New Run `GET …/atlas` 200 (J01on/off, net). AI path, indirect: the compile service reads it in process at Check plan (J04 assert `READY_TO_APPROVE`; the call is not logged). The agent capability read answered SUCCEEDED (J07 assert) with the atlas absent by code | PARTIAL. Browser reads it (`FE/features/ai-native/screens/LoopMap.tsx:435`; no AI Native receipt logs it). Compile service `foundation.atlas(user, {})` (`AN/experiments/compile.service.ts:184`). The agent capability reader still does not read it: `engine_atlas: NOT_AVAILABLE_IN_PROCESS` (`AN/context/readers/capabilities.ts:61`, `:70`, `:83`) | J01on, J01off, J04, J07 | CODE_PRESENT·UNFLAGGED | TV (agent reader gap, BR-20) |
| `GET /api/v1/research/journey` | YES `CA/foundation.controller.ts:24` | YES; cell: no flag | member | REACHED: browser `GET …/journey` 200 (J12, net); agent `researchJourneyGetV1` (J07, exp) | YES. Agent capability reader calls `foundation.journey(scope, …)` (`AN/context/readers/capabilities.ts:100`) | J12, J07 | CODE_PRESENT·UNFLAGGED | — |
| `GET /api/v1/research/runs/version-options` | YES `CA/run-setup.controller.ts:31` (`runVersionOptions`, `CA/run-setup.ts:38`) | YES `app.module.ts:361`; cell: no flag | member | REACHED on the manual path only (J01on/off `GET …/version-options` 200, net) | NO AI consumer (no call in `AN/**` or `FE/features/ai-native/**`). Discrepancy: the 04 chip text names it (`FE/features/ai-native/state/verify.ts:569-579`, "version-options / setup-options loaded") while Check plan reads setup-options only | J01on, J01off (manual) | CODE_PRESENT·UNFLAGGED | TV (chip wording, or a call) |
| `GET /api/v1/research/runs/setup-options` | YES `CA/run-setup.controller.ts:46`, `:106-110` | YES; cell: no flag | member | REACHED: manual `GET …/setup-options` 200 (J01on/off, net); AI path in process at Check plan (J04, J06 assert `READY_TO_APPROVE`; not logged) | YES (changed since P1). S12-P2B binds `ResearchRouteRunSetupProducer`, which calls the route's own handler `ResearchRunSetupController.options` in process with the request's PortalUser (`AN/experiments/run-setup.producer.ts:56-79`; bound `AN/ai-native.module.ts:485-487`; used `AN/experiments/compile.service.ts:192-201`). The P1 mirror (`:202-206`) runs only when the producer is unbound; the doc comment at `:172-176` still describes the mirror | J01on, J01off, J04, J06 | CODE_PRESENT·UNFLAGGED | — |
| `POST /api/v1/research/runs/window-suggestions` | YES `CA/run-setup.controller.ts:54` | YES; cell: no flag | member + CSRF | REACHED on the manual path only (J01on/off `POST …/window-suggestions` 200, net) | NO AI consumer. The producer states it never calls this CSRF write (`AN/experiments/run-setup.producer.ts:14-17`); no browser call in `FE/features/ai-native/**` | J01on, J01off (manual) | CODE_PRESENT·UNFLAGGED | TV (BR-65 browser half) |
| Recipe/profile admission table | YES `CA/execution-recipes.generated.ts` (326 recipes, generated from `apps/portal/registry/research-execution-recipes.v1.json`); activation reasons `CA/execution-recipes.ts:90-103`; profile visibility `CA/portal-admission.ts:24-36` | YES (static); cell: `RUN_PRODUCER`, `IMPORTED_EXECUTION`, `WFO_PROFILE` ON, `FULL02…06` OFF | — | REACHED: `p04.fixed-qualification.v1` admitted (J01on/off assert), `p17.imported-signal-notional.v1` admitted (J04 assert; the other imported runs of J05, J06, J10, J12 and QF0415 use the same profile per REAL_BROWSER_E2E_REPORT.md); no FULL recipe can be admitted on this cell (flags OFF) | YES. AI compile consumes the setup answer, including profile refusals `PROFILE_*_NOT_ADMITTED` / `PROFILE_NOT_ENABLED` (`CA/run-setup.ts:95-101`) | J01on, J04 | CODE_PRESENT·DARK (every recipe needs RUN_PRODUCER) | — |

### 1.3 Data

| surface | present_in_code | registered_in_runtime | authorized | reachable | consumer_compatible | native_receipt_ref | status | owner_if_blocked |
|---|---|---|---|---|---|---|---|---|
| `GET /api/v1/research/datasets` (catalog v1) | YES `CA/dataset-catalog.controller.ts:25` | YES `app.module.ts:359`; cell: no flag | member | NOT_RUN: no listed receipt calls v1 | Browser fallback only. `readDatasetCatalog` reads catalog-v2 first and v1 only when v2 answers 404 / 405 / 501 (`FE/research/datasetClient.ts:38-39`, `:90-104`; P1 named v1 as the browser read). Callers `FE/features/ai-native/screens/LoopMap.tsx:441`, `StartResearch.tsx:214`, `WriteIndicator.tsx:232` | — | CODE_PRESENT·UNFLAGGED | — |
| `GET /api/v1/research/datasets/catalog-v2` | YES `CA/dataset-index.controller.ts:143`; proxies to portal-api `/internal/research/datasets-v2` (`CA/dataset-index.client.ts:18`, `PY/api/routes_research_internal.py:174`) | YES `app.module.ts:360`; cell: no flag; index published by `cell.sh index` (F3) | member | REACHED: `GET …/catalog-v2` 200 in all 14 browser receipts (net) | YES. Browser primary read (row above). AI compile reads it in process only when the setup producer is unbound (`AN/experiments/compile.service.ts:184`); with the producer bound the Research route handler reads it | J01on … QF0415 (all browser receipts) | CODE_PRESENT·UNFLAGGED | — |
| `GET /api/v1/research/datasets/{id}/symbols` | YES `CA/dataset-index.controller.ts:151` | YES; cell: no flag | member | NOT_RUN | Browser client only (`FE/research/datasetClient.ts:140`); no AI-specific call | — | CODE_PRESENT·UNFLAGGED | — |
| `GET /api/v1/research/datasets/{id}/bar-metadata` | YES `CA/dataset-index.controller.ts:187`; portal-api `PY/api/routes_research_internal.py:257` | YES; cell: no flag | member | NOT_RUN: no listed receipt resolves a DATASET binding | PARTIAL. AI market-context resolve calls `datasets.metadata(portalUser, …)` on the user route only (`AN/analysis/market-context.service.ts:194-221`); the agent path refuses with `MARKET_BINDING_NOT_RESOLVABLE` (`:81`). Metadata only (bar count, range, revision); no OHLCV | — | CODE_PRESENT·UNFLAGGED | — |
| OHLCV bars for AI analysis | **The Research dataset (HMD) is not the source.** AI bars come from `AI_NATIVE_VENUE_CANDLES` → `ExecutionMarketCandlesService.candles` (`AN/ai-native.module.ts:390`, `AN/analysis/analysis.ports.ts:6-7`). That service fetches public Binance / OKX klines (`apps/control-api/src/execution/market-candles.service.ts:338`, `:379`) behind `FEATURE_EXECUTION_PUBLIC_MARKET_CANDLES` (`config.ts:464`, default false; gate `market-candles.service.ts:255-256`). The alternative is FIXTURE bars (`AN/analysis/market-fixture.ts`) | YES `app.module.ts:610`; cell: `FEATURE_EXECUTION_PUBLIC_MARKET_CANDLES` OFF, fixture bars not used (DX-339) | n/a | BLOCKED (R5): `POST /api/v1/quantbt/ai-native/market-context/resolve` → `422 MARKET_BINDING_NOT_RESOLVABLE` (J02, net + assert) | PARTIAL vs A2 §4.2 Data ("real candles, timezone, dataset revision; metadata does not replace OHLCV"). Analysis candles are venue egress, not the dataset revision a run uses. A2 §14.1 "no egress by default" also applies | J02 | CODE_PRESENT·DARK | TV (venue grant request), BOBBY (R5 dataset bars) |
| HMD market data inside portal-api | YES. Modes `disabled\|optional\|required` (`PY/main.py:68-76`); reader `PY/adapters/market_data.py` (datasets `crypto-binance-1m`, spot, quarterly `:563-565`, `vn-stock-daily` `:24-25`; UTC `:184-221`); manifest fallback `PORTAL_DATASET_MANIFEST` (`PY/main.py:65-67`) | YES; compose default `disabled` (`compose.yaml:72`); cell portal-api `required`, bit-exact snapshot, manifest sha256-16 `1f16db3544a9fb59` | n/a | REACHED (indirect): preflight 201 needs a sealed P08 snapshot (J01on/off net `POST …/preflights` 201) | n/a | J01on, J01off | CODE_PRESENT·DARK | — (cell snapshot; a shared-host data grant stays BOBBY) |
| `POST /api/v1/research/datasets/declaration-estimates` | YES `CA/dataset-index.controller.ts:71` | YES; cell: no flag | member + CSRF | REACHED on the manual path only (J01on/off 200, net) | NO AI consumer | J01on, J01off (manual) | CODE_PRESENT·UNFLAGGED | — |

### 1.4 Source / import

| surface | present_in_code | registered_in_runtime | authorized | reachable | consumer_compatible | native_receipt_ref | status | owner_if_blocked |
|---|---|---|---|---|---|---|---|---|
| `POST /api/v1/research/alphas/import/parse` | YES `CA/alpha-import.controller.ts:55`; portal-api analyser `/internal/research/alpha-analysis` (`PY/api/routes_research_internal.py:117`); type `CT/generated/research-alpha-import.d.ts` | YES `app.module.ts:357`; cell: no flag | member + CSRF; per-actor active-source cap (`RESEARCH_ALPHA_IMPORT_MAXIMUM_ACTIVE_SOURCES_PER_ACTOR`, `compose.yaml:31`) | REACHED (in process): 03 Check → `POST /api/v1/quantbt/ai-native/authoring/validations` 201, native gate receipt (J03 net + assert). The per-actor cap answered `503 RESEARCH_ADMISSION_SATURATED` in back-to-back reruns (F5, no receipt) | YES. `AN/authoring/validation.service.ts:197` calls `imports.parse(user, scope, {…}, requestId)` in process | J03 | CODE_PRESENT·UNFLAGGED | — |
| `POST …/import/gates` | YES `CA/alpha-import.controller.ts:74` | YES; cell: no flag | member + CSRF | REACHED (in process): Check FAIL on native gate 4, gates 5–7 SKIPPED, then PASS (J03 assert) | YES `AN/authoring/validation.service.ts:206` | J03 | CODE_PRESENT·UNFLAGGED | — |
| `POST …/import/register` (DRAFT; installs the p17 binding on the DRAFT AV) | YES `CA/alpha-import.controller.ts:93`; binding at register `CA/alpha-import.service.ts:178-196` | YES; cell: no flag | member + CSRF | REACHED (in process): `POST …/authoring/registrations` 201 → `av_…` DRAFT, `replayed false`; duplicate bytes replay; same id + other bytes `409 RESEARCH_IMMUTABLE_ALPHA_VERSION_CONFLICT` (both through the API) (J03 net + assert); J08 registers a child version | YES `AN/authoring/registration.service.ts:159`; AI refuses the built-in alpha id (`:133`) | J03, J08 | CODE_PRESENT·UNFLAGGED | — |
| `GET /api/v1/research/alphas` (registry list) | YES `CA/alpha-import.controller.ts:38` | YES; cell: no flag | member | REACHED: manual `GET /api/v1/research/alphas` 200 (J01on/off, net); AI sources picker in process (`GET …/authoring/sources` 200 in J03, net); the agent alpha tool answered SUCCEEDED and wrote an exposure row `researchAlphaRegistryListV1` (J07 exp), its payload not recorded | PARTIAL. The sources picker uses `imports.listPage(user, …)` (`AN/authoring/sources.service.ts:42`). The agent alpha reader in REAL mode still reads nothing and answers `NOT_AVAILABLE_IN_PROCESS` (`AN/context/readers/alpha.ts:83-105`) | J01on, J03, J07 | CODE_PRESENT·UNFLAGGED | TV (agent reader gap, BR-20) |
| `POST …/{alpha_version_id}/activate` | YES `CA/alpha-import.controller.ts:116` | YES; cell: no flag | `ADMIN` | NOT_RUN | Not consumed by AI (by design) | — | CODE_PRESENT | — |
| Imported source fetch from the worker | YES. Worker posts `/internal/research/progress/sources/imported` (`PY/services/research_imported_source.py:45`, `:51-54`; ingress `CA/progress-ingress.controller.ts:169`) | YES `app.module.ts:366`; cell: research-progress overlay env present (no value read) | signed internal principal ADMIN | REACHED (indirect): p17 runs of an imported DRAFT reach COMPLETED with evidence (J04, J06 assert); the internal call is not logged | n/a | J04, J06 | CODE_PRESENT·DARK | — |

### 1.5 Setup

| surface | present_in_code | registered_in_runtime | authorized | reachable | consumer_compatible | native_receipt_ref | status | owner_if_blocked |
|---|---|---|---|---|---|---|---|---|
| Setup options, version options, window suggestion | see §1.2 rows | — | member | setup-options REACHED on both paths; version options and window suggestions on the manual path only | PARTIAL. Setup options go through the Research route handler (S12-P2B); version options and window suggestions have no AI consumer. On 04 the person types the plan inputs (J04: data, four end-exclusive bounds, seed; pins required, no default invented) and the 2×2 batch in the composer (J06, DX-345) | J01on, J04, J06 | CODE_PRESENT·UNFLAGGED | TV |
| Requested-spec schema | YES `CA/preflight.contract.ts:43-91` (`protocol: three_window_decay\|advanced` `:54`; mode and schedule free identifiers `:73-74`); JSON `CT/schemas/research-requested-spec.v2.schema.json:237-240`, `:417-428` | YES | — | REACHED: the requested spec of an imported run reads `three_window_decay · mode_1_decay · schedule global · trials 1 · route signal_notional` (J07 assert); a plan naming `optimization_mode` → `400 AI_NATIVE_EXPERIMENTS_INVALID` (J07 assert) | YES. AI plan nodes validate with the same zod `ResearchRequestedSpecSchema` (`AN/experiments/compiler.ts:34`, `AN/experiments/experiments.contract.ts:35`, `AN/experiments/dispatch/real-run-admission.ts:141`). Not checked by any receipt: requested spec = approved manifest (J04 Pass line, REAL_BROWSER_E2E_REPORT.md) | J07 | CODE_PRESENT | TV (the J04 comparison) |
| Built-in Delta RSI pins | YES `CA/p04-delta.binding.ts:11-65` (adapter `p04.delta-rsi.v1`, alpha `delta-rsi-polynomial-alpha`, AV `av_delta_rsi_polynomial_alpha_1_0_0`, fixed parameters `:21-30`) | YES (static) | — | REACHED: manual runs bind `av_delta_rsi_polynomial_alpha_1_0_0` and the API reads back `p04.fixed-qualification.v1` (J01on/off assert) | YES. AI context packs and drafts import the same constants (`AN/context/packs/skills.ts:18`, `AN/context/packs/select.ts:24`, `AN/drafts/drafts.service.ts:30`) | J01on, J01off | CODE_PRESENT | — |

### 1.6 Preflight / admission

| surface | present_in_code | registered_in_runtime | authorized | reachable | consumer_compatible | native_receipt_ref | status | owner_if_blocked |
|---|---|---|---|---|---|---|---|---|
| `POST /api/v1/research/preflights` (201; P08 snapshot via portal-api `/internal/research/preflight-snapshots`) | YES `CA/preflight.controller.ts:40`; `PY/api/routes_research_internal.py:285`; type `CT/generated/research-preflight.d.ts` | YES `app.module.ts:358`; cell: no flag (needs HMD `required`, set) | member + CSRF; per-actor live-manifest cap 8 under `pg_advisory_xact_lock` (`CA/repository.ts:2263-2300`) | REACHED: manual 201 (J01on/off, net); AI path in process inside Approve & run (J04, J06 net `POST …/approvals` 202 + canonical run) | YES. `preflights.create(user, scope, spec, requestId)` + `admission.admissionFacts(...)` composed like the route (`AN/experiments/dispatch/real-run-admission.ts:140-156`) | J01on, J01off, J04, J06 | CODE_PRESENT·UNFLAGGED | — |
| `GET /api/v1/research/preflights/{token}` | YES `CA/preflight.controller.ts:67` | YES; cell: no flag | member (actor-scoped token) | NOT_RUN as a shown call: J10 restart right after Approve & run keeps exactly one run (J10 assert), but the receipt does not show whether reconcile read the stored token | YES `AN/experiments/dispatch/real-run-admission.ts:158-164`; used by reconcile replay (`AN/experiments/dispatch/reconcile.service.ts:349-355`) | — (J10 shows the outcome only) | CODE_PRESENT·UNFLAGGED | — |
| `POST /api/v1/research/runs` (202) | YES `CA/run-create.controller.ts:32-33`; service `CA/run-create.service.ts:59-504`; type `CT/generated/research-run-create.d.ts` | YES `app.module.ts:363`; cell: `RUN_PRODUCER` ON | member + CSRF + `ADMIN` (`CA/run-admission.service.ts:161`); `FEATURE_RESEARCH_RUN_PRODUCER` (`CA/run-create.service.ts:65`) | REACHED: manual 202 (J01on/off, net); AI in process, canonical runs `rrun_1a3b…` (J04), `rrun_1d48…` (J05), `rrun_12c4…` (J06 baseline; batch nodes admitted 1 → 4), `rrun_fd3f…` (J10), `rrun_43e3…` (J12), `rrun_f942…` (QF0415) (assert) | YES. AI body: `schema_version research.run-create.v1`, `client_intent_id = command.client_intent_id`, the fresh preflight token, the node's spec, `intent_kind NEW` (`AN/experiments/dispatch/dispatcher.service.ts:148-158`); accepted only with an `rrun_` id, `QUEUED` and a boolean `replayed` (`:357`). **The 202 carries a real run id, not an intent handle** (`CA/run-create.contract.ts:80-88`). REAL approve is gated on RUN_PRODUCER, IMPORTED_EXECUTION and PROGRESS (`config.ts:270-276` comment) | J01on, J04, J05, J06, J10, J12, QF0415 | CODE_PRESENT·DARK | — |
| P04 binding install `POST /api/v1/research/run-producer/p04-delta/install` | YES `CA/p04-delta-binding.controller.ts:34`; advisory lock + ON CONFLICT `CA/repository.ts:662-786` | YES `app.module.ts:364`; cell: no flag | `ADMIN` | REACHED (indirect): the manual runs bind the installed version (J01on/off). The install call is made by the cell script `CELL/manual-delta-run.mjs:61`, not by a listed receipt | Not consumed by AI (excluded). No migration seeds the Delta alpha | J01on (effect only) | CODE_PRESENT | — |

### 1.7 Dispatch / worker

| surface | present_in_code | registered_in_runtime | authorized | reachable | consumer_compatible | native_receipt_ref | status | owner_if_blocked |
|---|---|---|---|---|---|---|---|---|
| control-api → portal-api `POST /api/runs` through the facade outbox | YES `CA/run-create.service.ts:386-412` (`idempotencyKey research-run:<client_intent_id>`, `retryPending: true`); `apps/control-api/src/facade/proxy.service.ts:265-423` | YES; cell: `RUN_PRODUCER` ON | signed internal principal `researchRunProducer` (`facade/proxy.service.ts:255`, `:266`) | REACHED (indirect): every canonical run above leaves QUEUED and reaches the worker (J04 RUNNING → COMPLETED, assert) | n/a (AI reaches it only through `ResearchRunCreateService`) | J04, J01on | CODE_PRESENT·DARK | — |
| portal-api research intake → NATS | YES `PY/api/routes_runs.py:210-256` (flag `PORTAL_FEATURE_RESEARCH_RUN_PRODUCER`, principal ADMIN + `research_run_producer` `:225`); publisher `PY/main.py:200-217` | YES; compose `portal-api` has no `PORTAL_FEATURE_RESEARCH_*` (overlays only); cell portal-api `PORTAL_FEATURE_RESEARCH_RUN_PRODUCER` ON | internal principal | REACHED (indirect), as above | n/a | J04, J01on | CODE_PRESENT·DARK | — |
| NATS JetStream | YES. Stream `QUANT_JOBS`, subjects `quant.run.requested.>`, retention workqueue (`PY/services/job_broker.py:71-72`, `:95-97`); durable consumer `quant-worker-py`; research subject `quant.run.requested.research` (`PY/workers/durable_worker.py:220-226`); routed by `schema_version == research.run-producer-job.v1` (`:237`) | YES `compose.yaml` service `portal-nats` (`-js`); cell container healthy | n/a | REACHED (indirect), as above | n/a | J04, J01on | CODE_PRESENT | — |
| `quant-worker-py` executor | YES `PY/workers/durable_worker_main.py:49-101`; the research executor exists only if `PORTAL_FEATURE_RESEARCH_RUN_PRODUCER=true` (`:62`). `ResearchRunProducerExecutor` → `IsolatedResearchSupervisor` (`unshare -Urnmpf`, `PY/services/research_supervisor.py:679-681`, `:1239-1256`) → `PY/workers/research_child.py` | YES compose `quant-worker-py`; cell ON; **still no healthcheck** (`docker ps` shows no health state for it, unlike the other cell services) | n/a | REACHED: runs execute on quantbt-engine 1.1.1 + native 0.4.2 (read inside the container, Part 0) and complete (J01on, J04 assert); a refused retained-receipt post during a control-api restart aborts the attempt (F12, worker log) | n/a | J01on, J04; F12 log | CODE_PRESENT·DARK | BOBBY (F12 resilience request; AppArmor confinement NOT_PROVEN on the rootless cell, `CELL/README.md`) |
| Control-api scheduler outbox `research.scheduler.v1` | YES `CA/scheduler-outbox.service.ts:11-49` (port type only); no NATS client in control-api | — | — | NOT_RUN | n/a. UNVERIFIED that anything consumes this subject; the Python worker does not | — | CODE_PRESENT (no transport) | CODEX |
| AI Native analysis / preview worker | YES. Local subprocess `python3 -I -B <dir>/worker.py\|preview.py` (`AN/analysis/local-runner.ts:131-141`, `:202`) or file transport (`AN/analysis/file-transport.ts`) with subject `ai_native.analysis.v1` (`AN/analysis/analysis.ports.ts:9-17`) | NO repo compose service, and the stock control-api image has no python (`deploy/images/control-api.Dockerfile:1`, `:12`, `:24-29`). The cell extends the control-api image with python3 and the worker package (`CELL/control-api-python.Containerfile:9-21`) and sets `FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER` ON | n/a | REACHED: `POST /api/v1/quantbt/ai-native/analyses` 202 → SUCCEEDED on the python worker, TABLE artifact READY (J02 net + assert) | n/a | J02 | GAP (repo packaging); cell-local LOCAL_RUNNER, isolation NOT_PROVEN | TV (separate worker or a P1 gate condition) |

### 1.8 Progress

| surface | present_in_code | registered_in_runtime | authorized | reachable | consumer_compatible | native_receipt_ref | status | owner_if_blocked |
|---|---|---|---|---|---|---|---|---|
| `GET /api/v1/research/runs/{id}/progress` | YES `CA/progress.controller.ts:66`; type `CT/generated/research-progress.d.ts` | YES `app.module.ts:365`; cell: `PROGRESS` ON | member | REACHED: browser `GET …/progress` 200 (J01on/off, J04, J08, QF0415, net); AI in process (J04 states RUNNING → COMPLETED on 04, assert) | YES. `progressService.read(user, scope, runId)` (`AN/experiments/dispatch/real-run-admission.ts:184-190`), used by pacing (`AN/experiments/dispatch/pacing.service.ts:146`) and the run-progress reader (`AN/context/readers/run-progress.ts:28`); status where no user is needed now comes from the Run Library `ids` poll (B10) | J01on, J04, J08, QF0415 | CODE_PRESENT·DARK (`FEATURE_RESEARCH_PROGRESS`, `CA/progress.service.ts:1020-1024`) | — |
| `GET …/requested-spec` | YES `CA/progress.controller.ts:84` | YES; cell: `PROGRESS` ON | member | REACHED: browser 200 (J04, J05, J07, J08, net); agent `researchRunRequestedSpecGetV1` (J05, J07, J11, exp) | YES. Server link verify (`AN/experiments/dispatch/real-run-admission.ts:176-182`) and browser (`FE/features/ai-native/state/useRunEvidence.ts:154`) | J04, J05, J07, J08, J11 | CODE_PRESENT·DARK | — |
| `GET …/events` (SSE) and `GET …/console` | YES `CA/progress.controller.ts:115`, `:97` | YES; cell: `PROGRESS` ON | member, lease re-check | events REACHED on the manual Run Progress screen only (J01on/off, net); console 200 on the manual screen (J01on/off) and on Run Progress opened by URL (QF0415, net); no AI Native receipt shows either | PARTIAL. No AI consumer of `events`. `console` **is** consumed by the agent run-progress reader (`AN/context/readers/run-progress.ts:6`, `:114`, behind CONTEXT_V1; P1 said "grep = 0", which was wrong: that file is unchanged since adaa3b42) | J01on, J01off, QF0415 (manual / Research screens) | CODE_PRESENT·DARK | TV (A2 §4.2 reconnect via events not exercised on the AI path) |
| `POST …/cancel` (202) | YES `CA/progress.controller.ts:281`; ACL `CA/progress.service.ts:832-835` | YES; cell: `PROGRESS` ON, `FEATURE_AI_NATIVE_RUN_CANCEL` ON (cell only) | requester or ADMIN | REACHED: 04 Cancel run → `POST /api/v1/quantbt/ai-native/commands/{cmd}/cancel-run` 202 → research progress CANCELLED, read back after reload (QF0415 net + assert) | YES. `progressService.cancel(user, …)` (`AN/experiments/dispatch/real-run-admission.ts:193-203`), behind `FEATURE_AI_NATIVE_RUN_CANCEL` (`config.ts:300`) | QF0415 | CODE_PRESENT·DARK | — (the deployment flag stays an owner decision, DX-339) |
| Worker → progress ingress | YES. 14 routes `CA/progress-ingress.controller.ts:36-300`; relay `PY/services/research_progress_relay.py:80`, `:93-100` (needs `CONTROL_API_INTERNAL_URL`, `INTERNAL_PRINCIPAL_SECRET`) | YES `app.module.ts:366`; compose `quant-worker-py` lacks both env vars (overlay only, `deploy/compose.research-progress.yaml:103-107`); cell uses the overlay | signed internal ADMIN | REACHED (indirect): progress RUNNING → COMPLETED (J04), CANCELLED (QF0415); a run admitted before the runtime off switch COMPLETES (J12). Refused while control-api restarts (F12) | n/a | J04, J12, QF0415 | CODE_PRESENT·DARK | BOBBY (F12) |

### 1.9 Evidence

| surface | present_in_code | registered_in_runtime | authorized | reachable | consumer_compatible | native_receipt_ref | status | owner_if_blocked |
|---|---|---|---|---|---|---|---|---|
| `GET /api/v1/quantbt/runs/{id}/evidence` (Hub) | YES `CA/evidence.controller.ts:30`; type `CT/generated/research-evidence.d.ts` | YES `app.module.ts:368`; cell: `EVIDENCE` ON | member | REACHED: browser 200 (J01on/off, J04, J05, J07, J08, net); each Hub tile equals the `GET /evidence` string (J01on, J04 assert); agent `researchEvidenceHubGetV1` (J05, J07, exp); the J06 baseline reaches readiness COMPLETE (assert) | YES. Server: `evidence.hub(scope, runId)` (`AN/experiments/dispatch/real-run-admission.ts:205-212`, Hub core for reuse `:125-138`), bundle reader `AN/context/readers/evidence.ts:210`, `:251`. Browser `FE/features/ai-native/state/useRunEvidence.ts:120`. Values kept as strings, typed absences (`FE/features/ai-native/state/researchEvidence.ts:55-80`) | J01on, J04, J05, J06, J07, J08 | CODE_PRESENT·DARK (`FEATURE_RESEARCH_EVIDENCE`) | — |
| `GET …/evidence/series` | YES `CA/evidence.controller.ts:47` | YES; cell: `EVIDENCE` ON | member | REACHED: browser 200 (J01on/off, J04, J08, net); agent `researchEvidenceSeriesGetV1` (J07, exp) | YES `AN/context/readers/series.ts:131` | J01on, J04, J07, J08 | CODE_PRESENT·DARK | — |
| current-source lane (`/current-source/evidence`, `/series`, `/split`, `/search`, `/freeze`, `/replay*`) | YES `CA/current-source.controller.ts:34-99` | YES `app.module.ts:375`; cell: `CURRENT_SOURCE` ON | member | REACHED: browser `GET …/current-source/evidence` 200 (J01on/off, J04, J08, net); agent reads below (§1.10) | YES. Server `AN/context/readers/evidence.ts:188`, `split.ts:112`, `search.ts:155`, `freeze.ts:149`, `replay.ts:286`. Browser `FE/features/ai-native/state/useRunEvidence.ts:137` | J01on, J04, J08 | CODE_PRESENT·DARK (`FEATURE_RESEARCH_CURRENT_SOURCE`) | — |

### 1.10 Research diagnostics

| surface | present_in_code | registered_in_runtime | authorized | reachable | consumer_compatible | native_receipt_ref | status | owner_if_blocked |
|---|---|---|---|---|---|---|---|---|
| `GET …/split` | YES `CA/split.controller.ts:26`; flag gate `CA/split.service.ts:410` | YES `app.module.ts:369`; cell: `SPLIT` ON | member | REACHED: agent `researchSplitDetailGetV1` SUCCEEDED (J07, exp + assert); Research Split screen not opened | YES `AN/context/readers/split.ts:113` | J07 | CODE_PRESENT·DARK | — |
| `GET …/search` | YES `CA/search.controller.ts:26`; gate `CA/search.service.ts:580` | YES `:370`; cell: `SEARCH` ON | member | ANSWERED: the agent search read is `FAILED READ_UNAVAILABLE` on 1-trial p17 runs (J07 assert; the receipt does not record the upstream code); Research Search screen not opened | YES `AN/context/readers/search.ts:148` | J07 | CODE_PRESENT·DARK | TV (an admitted search / WFO run, QE-T012) |
| `GET …/freeze`, `POST …/freeze/verify` | YES `CA/freeze.controller.ts:35`, `:56`; gate `CA/freeze.service.ts:611` | YES `:371`; cell: `FREEZE` ON | member (+CSRF on verify) | Read REACHED: agent `researchFreezeDetailGetV1` (J05, J07, J11, exp); verify NOT_RUN | Read YES (`AN/context/readers/freeze.ts:144`); verify not consumed | J05, J07, J11 | CODE_PRESENT·DARK | — |
| Replay (`/execute/replay`, `/replay/observations`, window pages, companions) | YES `CA/replay.controller.ts:25`, `CA/fixed-replay-companion.controller.ts:16`, `CA/window-execution.controller.ts:14-20`, `CA/child-audit-companion.controller.ts:20` | YES `:374-378`; cell: `REPLAY` ON | member | REACHED: agent `researchReplayDetailGetV1` SUCCEEDED (J07, exp + assert); window pages NOT_RUN | YES `AN/context/readers/replay.ts:281-315` | J07 | CODE_PRESENT·DARK (`FEATURE_RESEARCH_REPLAY`) | — |
| Modes admitted in code | YES. See §3 Q2 | cell: `WFO_PROFILE` ON, `FULL02…06` OFF | — | ANSWERED: a plan naming `optimization_mode mode_4_walk_forward` → `400 AI_NATIVE_EXPERIMENTS_INVALID` (J07 assert); no search / WFO run made on the cell | PARTIAL. The AI Native experiment contract fixes p17 `three_window_decay · mode_1_decay · 1 trial`; modes 4 / 5, walk-forward and per-fold causal are a consumer gap (DX-339), not NOT_APPLICABLE. The batch compiler still builds `ResearchRequestedSpec` (`AN/experiments/batch-compiler.ts:35`) | J07 | CODE_PRESENT·DARK | TV (consumer gap); BOBBY (FULL0x flags on a deployment) |

### 1.11 Compare / lineage

| surface | present_in_code | registered_in_runtime | authorized | reachable | consumer_compatible | native_receipt_ref | status | owner_if_blocked |
|---|---|---|---|---|---|---|---|---|
| `GET /api/v1/research/alphas/{alphaId}/compare` | YES `CA/compare.controller.ts:31` | YES `app.module.ts:381`; cell: `COMPARE` ON | member | Agent read REACHED: `read_more` compare SUCCEEDED, exposure row `researchCompareGetV1` (J07, exp + assert). Browser: Open in Compare reaches the Research Compare route in pair mode, but that page's `GET /api/v1/research/alphas/qe-j06-…/compare` answered **404** (J07 network log and `failed_network_summary`) | YES `AN/context/readers/compare-lineage.ts:140` | J07 | CODE_PRESENT·DARK (`COMPARE`) | TV (explain the 404 before the browser half is called PASS; see §4 item 10) |
| `GET …/{alphaId}/lineage` | YES `CA/lineage.controller.ts:34` | YES `:380`; cell: `LINEAGE` ON | member | REACHED: agent `researchAttemptLineageGetV1` (J05, J07, J11, exp); J08 child version lineage (assert) | YES `AN/context/readers/compare-lineage.ts:160` | J05, J07, J08, J11 | CODE_PRESENT·DARK (`LINEAGE`) | — |
| `GET /api/v1/quantbt/windows/compare` | YES `CA/window-execution.controller.ts:20` | YES; cell: `REPLAY` ON | member | NOT_RUN | YES `AN/context/readers/replay.ts:305` | — | CODE_PRESENT·DARK | — |
| Run library list / sparkline | YES `CA/run-library.controller.ts:38`, `:51` | YES `:367`; cell: `RUN_LIBRARY` ON | member | REACHED: browser `GET /api/v1/quantbt/runs` 200 in 12 receipts (net); agent `researchRunLibraryListV1`, `researchRunLibrarySparklineV1` (J07, exp); runs counted through the `alpha` filter (J10, J12 assert) | YES. Server `AN/context/readers/run-library.ts:87`, `AN/context/readers/run-progress.ts:111`, lexical index `AN/context/readers/lexical-index.ts:223`; scope-only status and candidates (B10). Browser `FE/features/ai-native/screens/ChooseRunCard.tsx:28` | J01on, J04, J07, J10, J12 | CODE_PRESENT·DARK (`RUN_LIBRARY`) | — |

### 1.12 Reports / publication

| surface | present_in_code | registered_in_runtime | authorized | reachable | consumer_compatible | native_receipt_ref | status | owner_if_blocked |
|---|---|---|---|---|---|---|---|---|
| `GET …/report` | YES `CA/report.controller.ts:38` | YES `app.module.ts:379`; cell: `REPORTS` ON (with EVIDENCE, SPLIT, SEARCH, FREEZE, REPLAY, `config.ts:827-836`) | member | REACHED on the manual Report screen: 6 headline values match `GET /report`, 1 withheld with its reason (J01on/off net + assert). Agent: `read_more` report `DENIED TOOL_NOT_IN_TASK_SUBSET` (J07 assert); no AI-path report read succeeded | PARTIAL by design. The REAL agent report tool is refused (`REPORT_READ_HAS_SIDE_EFFECT`, `AN/gateway/side-effect-reads.ts:32-45`) wherever FIXTURE readers are not bound, which is the cell; reader `AN/context/readers/reports.ts:142` | J01on, J01off, J07 | CODE_PRESENT·DARK | BOBBY (R2 `readStored`) |
| Report exports `POST/GET …/report/exports*` | YES `CA/report.controller.ts:52-87` | YES; cell: `REPORTS` ON | member + CSRF | NOT_RUN | Not consumed (correct for "read-only, do not materialize") | — | CODE_PRESENT·DARK | — |
| RC compose / pack, publication | YES `CA/release-candidate.controller.ts:42-96`, `CA/release-candidate-publication.controller.ts:32`, `:47`, `CA/alpha-version-publication.controller.ts:24` | YES `:382-384`; cell: `RELEASE_CANDIDATES` OFF, `RELEASE_CANDIDATE_PUBLICATION` OFF | member; publish human only | ANSWERED: the agent release-candidate read is `FAILED READ_UNAVAILABLE` (J07 assert), consistent with the RC flag OFF on the cell (`CA/release-candidate.service.ts:873`); the receipt does not record the upstream code. Manual: `GET /api/v1/research/alpha-versions/av_delta…/publication` 200 (J01on/off, net) | Read only `AN/context/readers/reports.ts:33-37`; no publish / seal call | J07, J01on | CODE_PRESENT·DARK | — (RC is outside the cell scope) |

### 1.13 Shared limits

| surface | present_in_code | registered_in_runtime | authorized | reachable | consumer_compatible | native_receipt_ref | status | owner_if_blocked |
|---|---|---|---|---|---|---|---|---|
| Research preflight cap (8 live unbound manifests per actor) | YES `CA/repository.ts:2263-2300` | YES | — | NOT_RUN (not hit in a listed receipt). The separate alpha-import source cap answered `503 RESEARCH_ADMISSION_SATURATED` in reruns (F5, observed, no receipt) | YES (shared). AI calls the same `ResearchPreflightService.create`, so manual and AI share the cap | — | CODE_PRESENT | — |
| Research scheduler fairness / job claim | YES `CA/repository.ts:2896`, `:2963-2968`; tables `MIG/1723680000039_research-durable-scheduler.sql:61`, `:69` | YES; cell: `RUN_PRODUCER` ON | — | REACHED (indirect): every run is claimed and executed (J04); fairness between a manual and an AI job is not shown (J06 "concurrent manual job not checked") | YES (shared). AI runs enter through the same run-create path | J04 | CODE_PRESENT·DARK | BOBBY (R4 occupancy read) |
| AI pacing (`AI_NATIVE_BATCH_MAX_ACTIVE`, default 1) | YES `AN/experiments/dispatch/pacing.service.ts:1-30`; `config.ts:302` | YES; cell: `BATCH` ON | — | ANSWERED `409 DISPATCH_PACING_ACTIVE` while a node's run was active (J06 receipt of the 8d3a4586 cell, sha256-16 `47fa6db3161c3bd7`); the 45b95065 J06 rerun did not hit it and admitted 1 → 4 one per click (J06 assert) | PARTIAL by design: an extra AI-only limit on top of the shared authority, so the two cannot exceed the shared total, but it is a second limiter. Status reads now use the scope-only Run Library poll (`pacing.service.ts:175-183`) | J06 (+ J06@8d3a4586) | CODE_PRESENT·DARK | — |
| AI analysis governor (`AI_NATIVE_ANALYSIS_MAX_ACTIVE`) | YES `AN/analysis/governor.service.ts:1-30`; `config.ts:238` | YES; cell: `ANALYSIS` ON | — | REACHED (indirect): the J02 analysis is admitted and reaches SUCCEEDED (assert); the reservation itself is not logged (the F6 re-insert defect was fixed in DX-331) | n/a (separate resource: the analysis / preview worker, not QuantBT runs) | J02 | CODE_PRESENT·DARK | BOBBY (R4 hook to charge it to the same slots) |

### 1.14 Navigation

| surface | present_in_code | registered_in_runtime | authorized | reachable | consumer_compatible | native_receipt_ref | status | owner_if_blocked |
|---|---|---|---|---|---|---|---|---|
| Route mount `/research/quantbt/ai-native/*` | YES `FE/features/quantbt/QuantBTModule.tsx:80`, `:256`, `:446` (protected file edited) | YES (static route); cell: module answers 200 with `FEATURE_AI_NATIVE` ON, 404 OFF (J01off) | session | REACHED: every AI Native receipt opens it; OFF → "AI Native is not available in your current workspace." (J01off, J12 assert) | n/a. **Not registry-driven**: no `ai-native` entry in `apps/portal/registry/registry.json` or `links.v1.json` (grep = 0 at 45b95065) | T003, J01off, J12 | CODE_PRESENT | BOBBY (R7 registry entry); TV (protected-wiring receipt) |
| Hand-off to Research screens | YES `FE/features/ai-native/routes.ts:13`, `:123-124` → `FE/research/runScreenHref.ts:70` | YES | — | REACHED: Back to Evidence Hub leaves the module; browser Back / Forward restore 05 (J08 assert); Open in Compare → Research Compare route (J07 assert; see the 404 in §1.11) | YES (same resolver as Research) | J07, J08 | CODE_PRESENT | — |
| `/enter` resolver (direct entry) | YES `FE/features/ai-native/AiNativeModule.tsx:187` (`<Route path="enter" element={<EntryResolver />} />`, allowlist described at `:20`) | YES (static) | session | REACHED: `/enter?target=ai_native_read&from=evidence_hub` → 05 with Back to Evidence Hub (J08 assert) | YES for direct entry; the Research-side links into it do not exist (`FE/research/**` has 0 `ai-native/enter` links) | J08 | CODE_PRESENT | BOBBY (R7 hooks BR-09 / BR-86) |
| Journey descriptor | YES `CA/foundation.controller.ts:24`; descriptor revision 5 (`CA/journey.descriptor.v5.ts:11`), SHA check `CA/foundation.service.ts:45` | YES | member | REACHED (journey read, §1.2); it has no AI Native entry | YES `AN/context/readers/capabilities.ts:100` | J12, J07 | CODE_PRESENT·UNFLAGGED | BOBBY (R7 descriptor row) |

---

## 2. Group summary (QR-CODE / QR-CONTRACT, with the QR-CELL reading of the rows)

| group | QR-CODE | QR-CONTRACT | QR-CELL (Part 0, re-read from the rows) | main reason |
|---|---|---|---|---|
| Identity/ACL | PRESENT | PASS-static | PASS (T003, T004m, T004o, J09); cell negative CSRF NOT_RUN; Access layer not exercised | in-process passthrough of PortalUser; run create ADMIN-only on both paths |
| Capability | PRESENT | PARTIAL | PASS on the manual path (J01); AI setup-options in process (J04) | agent reader skips atlas; version-options and window-suggestions not consumed by AI; setup-options now called through the route handler (no copy) |
| Data | PRESENT | PARTIAL | PASS for catalog-v2 and the HMD snapshot (J01, all browser receipts); bars BLOCKED (J02 422, R5) | analysis OHLCV from Execution venue klines (OFF on the cell), not the HMD dataset revision; v1 catalog is a browser fallback only |
| Source/import | PRESENT | PARTIAL | PASS (J03 parse / gates / register in process, J08 child version) | agent alpha reader REAL = `NOT_AVAILABLE_IN_PROCESS` |
| Setup | PRESENT | PARTIAL | PASS (J01 manual; J04 / J06 inputs typed on 04) | setup-options compatible; version options / window suggestions unused by AI; requested spec = approved manifest not compared by a receipt |
| Preflight/admission | PRESENT | PASS-static | PASS (J01 201 / 202; J04, J06 approve 202 + canonical runs) | same services, same body; 202 carries the run id |
| Dispatch/worker | PRESENT | n/a (no direct consumer) | PASS (runs complete); AI analysis worker runs as LOCAL_RUNNER (J02), isolation NOT_PROVEN; worker has no healthcheck | dark in base compose; repo has no compose service for the AI analysis worker |
| Progress | PRESENT | PARTIAL | PASS (progress, requested-spec, cancel QF0415, runtime switch J12); events on the manual screen only | `events` SSE not consumed by AI; `console` consumed by the agent reader (P1 row corrected) |
| Evidence | PRESENT | PASS-static | PASS (Hub, series, current-source in browser and agent; J06 readiness COMPLETE) | server + browser read the same Hub / current-source lanes |
| Research diagnostics | PRESENT | PASS-static (reads) | PARTIAL: split, freeze, replay reads SUCCEEDED (J07); search `FAILED READ_UNAVAILABLE` on 1-trial runs; no search / WFO run; modes 4 / 5 refused by the AI contract | freeze verify not consumed (correct) |
| Compare/lineage | PRESENT | PASS-static | PARTIAL: agent compare and lineage reads SUCCEEDED (J05, J07, J11); the browser Compare page's compare read answered 404 (J07) | see §4 item 10 |
| Reports/publication | PRESENT | PASS-static | PASS on the manual Report screen (J01); AI path: report tool DENIED / refused by design, RC read FAILED with the RC flag OFF | read only, no publish |
| Shared limits | PRESENT | PARTIAL | PARTIAL: AI pacing 409 (P9 receipt), governor (J02); no shared occupancy read (R4) | AI pacing is a second, stricter limiter; preflight cap and scheduler are shared |
| Navigation | PRESENT | PARTIAL | PASS for AI Native's own routes and the direct `/enter` (J08); registry / Journey / Research hooks absent (R7) | hard-coded nested route in a protected file, not registry-driven |

`PASS-static` = code and type compatibility only. QR-CELL above is read from the row evidence; where it differs from the Part 0 table (Research diagnostics, Compare / lineage, Shared limits are PASS in Part 0's QR-CELL column), the difference is that Part 0 asks "does the surface run on the cell" while this column also counts the typed failures and the 404 seen in the receipts.

---

## 3. Specific answers

§3–§5 were written at P1 on adaa3b42. The S12-P11 refresh changed only locators that moved by 45b95065 (the `config.ts` boot rules and AN/ files) and added notes where the cell now answers a P1 question; the producer files they cite are unchanged since 7818d563.

### Q1 · How `quant-worker-py` gets the QuantBT engine

| item | value | locator |
|---|---|---|
| Image | Same image as portal-api: `${PORTAL_IMAGE_PREFIX}-portal-api:${PORTAL_IMAGE_TAG}`, built from `deploy/images/portal-api.Dockerfile` | `compose.yaml` service `quant-worker-py`; Dockerfile `:4` base `python:3.12.14-slim@sha256:2c941e86…` |
| Engine package | PyPI `quantbt-engine==1.1.1` (import name `quantbt`), extra `[optimization]` | `apps/portal/backend/pyproject.toml:24`; `constraints/portal.txt:13` |
| Native | `quantbt-native==0.4.2`, only on linux x86_64 with py3.12. The adapter strictly requires native only for engine 1.1.0 | `constraints/portal.txt:17`; `PY/adapters/quantbt.py:73-74` |
| Install | `pip install --constraint /tmp/portal-constraints.txt .`. No lockfile (no uv.lock or poetry.lock), no vendored wheel for QuantBT | `deploy/images/portal-api.Dockerfile:19`, `:25-26` |
| Other pins | `duckdb==1.5.5`, `pandas==2.3.3`, `pyarrow==24.0.0`, `nats-py==2.10.0`, `minio==7.2.18`, `primus-historical-market-data==0.1.0rc3` | `constraints/portal.txt:4-19` |
| HMD reader wheel | Optional, staged into `vendor/hmd-reader/` (git-ignored); sha-checked; build fails only if `PORTAL_HMD_READER_REQUIRED=true` | `deploy/images/portal-api.Dockerfile:6-8`, `:35-42`; `vendor/hmd-reader/README.md:11-16` |
| User | Non-root `portal` uid 10001 | `deploy/images/portal-api.Dockerfile:64-69` |
| Strategy code | `apps/portal/strategy` copied into the image; Delta wrapper `apps/portal/strategy/delta_rsi.py:55`, `:63`; kernel sha `apps/portal/strategy/PROTECTED_SHA256` = `CA/p04-delta.binding.ts:15-16` | Dockerfile `:59` |
| Entrypoint | `python -m portal_api.workers.durable_worker_main` | `compose.yaml` (quant-worker-py `command`) |
| NATS | `NATS_URL` (default `nats://portal-nats:4222`); stream `QUANT_JOBS`; subject `quant.run.requested.>`; durable consumer `quant-worker-py`; research subject `quant.run.requested.research`; job schema `research.run-producer-job.v1` | `PY/workers/durable_worker_main.py:49-52`; `PY/services/job_broker.py:71-72`, `:95-97`; `PY/workers/durable_worker.py:220-226`, `:237` |
| Lease | `PORTAL_WORKER_LEASE_SECONDS` / `PORTAL_WORKER_GRACE_SECONDS`; heartbeat every lease/3 | `PY/workers/durable_worker_main.py:89-90`; `PY/workers/durable_worker.py:979-999` |
| Research executor enable | `PORTAL_FEATURE_RESEARCH_RUN_PRODUCER=true`, also `_PROGRESS`, `_WFO_PROFILE`, `_RETAINED_ARTIFACTS`, `_IMPORTED_EXECUTION`, `_WHATIF`, `FULL0x` | `PY/workers/durable_worker_main.py:62`, `:96`; `PY/workers/durable_worker.py:314-329` |
| Talk-back | `CONTROL_API_INTERNAL_URL` + `INTERNAL_PRINCIPAL_SECRET` → `/internal/research/progress/*`. **Not set in base compose; only in `deploy/compose.research-progress.yaml:90-108`** | `PY/services/research_progress_relay.py:80`, `:93-100` |
| Sandbox | `unshare -Urnmpf --mount-proc`; needs seccomp `deploy/research-preview/seccomp-research-child.json`, `apparmor=portal-research-child` and `systempaths=unconfined` | `PY/services/research_supervisor.py:679-681`, `:1239-1256`; `deploy/compose.research-progress.yaml:86-89` |
| Volumes | `portal-artifacts:/var/lib/portal/artifacts` (shared with portal-api). **No `/data` mount**; `PORTAL_HISTORICAL_DATA_MODE: disabled` | `compose.yaml` quant-worker-py `volumes`/`environment` |
| Data in the worker | Not needed. The worker re-hashes the P08 snapshot sealed by portal-api in `<artifact_root>/snapshots` | `PY/services/research_run_producer.py:475-486`; `PY/main.py:223-228` |
| Artifact storage | **Filesystem only.** `PORTAL_ARTIFACT_ROOT=/var/lib/portal/artifacts/runs` → `durable/`, `durable-store/` (content-addressed), `durable-store/research-retained`, `snapshots/`, `p10-market/`, `p10-scratch/`; plus `PORTAL_ALPHA_IMPORT_ROOT`, `PORTAL_ALPHA_ARTIFACT_ROOT`. **MinIO is not used by any runtime code**: no `minio`, boto3 or `@aws-sdk` import in apps or services; the only bucket string `quant-platform` is in `apps/portal/scripts/export_release_report.py:125` | `PY/workers/durable_worker_main.py:53-71`; `PY/services/artifact_store.py:1-8`, `:52-62` |
| UNVERIFIED | `unshare` and `mount` present in the slim image (only a compose comment asserts it); arm64 behaviour without `quantbt-native`; whether anything publishes bare `quant.run.requested` (it would not match the `.>` stream filter) | — |

### Q2 · Built-in alpha, imported profile, recipes and modes

| item | value | locator |
|---|---|---|
| Built-in Delta RSI | alpha `delta-rsi-polynomial-alpha`, AV `av_delta_rsi_polynomial_alpha_1_0_0`, adapter `p04.delta-rsi.v1`, engine release `er_quantbt_111`, route `signal_notional`, protocol `three_window_decay`, timeframes 1h/4h/1d, warmup 300 | `CA/p04-delta.binding.ts:11-65` |
| Other Delta bindings | FULL03 `full03.delta-rsi.v1` / AV `…1_0_1` (`CA/full03-delta.binding.ts:5-7`); FULL06 AV 1.0.2 (`CA/full06-delta.binding.ts:7-14`); native AV 1_0_3…1_0_12 (`CA/native-delta-bindings.generated.ts`) | — |
| Seed | No migration inserts the alpha; `POST …/p04-delta/install` (ADMIN) creates it idempotently | `CA/repository.ts:662-786`; `CA/p04-delta-binding.service.ts:38-48` |
| Imported profile | `p17.imported-signal-notional.v1` (adapter id = profile id); contract `research.p17.imported-adapter-binding.v1`, security policy `research.imported-python-restricted.v1`, engine `er_quantbt_111`. Digest drift throws at module load | `CA/imported-alpha.profile.ts:14-30`, `:53-58` |
| Recipes | 326 in `CA/execution-recipes.generated.ts`, all need `FEATURE_RESEARCH_RUN_PRODUCER`. `p04.fixed-qualification.v1` (no extra flag); `p17.imported-signal-notional.v1` (IMPORTED_EXECUTION); `p10.delta-signal-notional-wfo.v1/.v2`, `…-causal-inner.v1` (WFO_PROFILE); FULL02 (2 recipes); FULL03 (56); FULL03+FULL04 mode 2–5 (70); `p10.imported-*` (54, WFO+IMPORTED+FULL05); pct-equity (126, FULL06); native (13, FULL06) | `CA/execution-recipes.generated.ts:6`, `:50-52`, `:68`, `:271`, `:492`, `:541-544` (sub-investigation counts) |
| Admission order | RUN_PRODUCER → ADMIN → spec digest → early stopping → scratch refusal → eligibility → version precheck → imported (DRAFT/ACTIVE + IMPORTED flag + digest, search via `importedSearchRecipe`, fixed via `importedUnsupportedReason`) or native (ACTIVE + exact binding) | `CA/run-admission.service.ts:124-294` |
| Modes admitted | Fixed P04: mode_1_decay/global, 1 trial, no seed (`CA/run-admission.service.ts:743-756`). Mode 1 / per_fold_causal (Mode 4 causal inner) need WFO_PROFILE (Delta 1h) or FULL03 (indexed). Mode 2/3/5 and mode_4_is_only_robust need FULL03+FULL04 (Delta) or FULL05 (imported). Mode 4 refuses nested inner (`:639-642`). Mode 5 needs exactly one full-span fold (`:666-667`). Imported search needs seed 42 (`:527-551`) | — |
| Protocol kinds | Requested-spec protocol is `three_window_decay \| advanced` only (`CA/preflight.contract.ts:54`). Split, search and freeze are post-run reads behind their own flags; there is no `fixed/search/split/freeze` protocol enum | `CA/split.service.ts:410`; `CA/search.service.ts:580`; `CA/freeze.service.ts:611` |
| Consequence for A2 §4.3–4.4 | Minimum imported fixed probe = RUN_PRODUCER + PROGRESS + RETAINED_ARTIFACTS + EVIDENCE + IMPORTED_EXECUTION (`config.ts:785-795`; `:759-769` at adaa3b42). Imported search/walk-forward additionally needs WFO_PROFILE (which needs CURRENT_SOURCE) + FULL05. Mode 5 imported = FULL05; Delta Mode 5 = FULL03+FULL04. Cell: the five probe flags, CURRENT_SOURCE and WFO_PROFILE ON, FULL02…06 OFF (docker inspect, 2026-10-29) | `config.ts:746-769` (`:720-743` at adaa3b42) |

### Q3 · Market data

| item | value | locator |
|---|---|---|
| Source | `primus-historical-market-data` 0.1.0rc3 (loader `hmd-loader-v1`) reading `HISTORICAL_MARKET_DATA_ROOT` (= wheel `STORAGE_DIR`); release manifest `_primus_metadata/release_manifest.json` validated against `binance_perpetual_spot_quarterly` | `PY/adapters/market_data.py:27-32`, `:500-549`; `scripts/validate_historical_data_mount.py:30` |
| Datasets | `crypto-binance-1m`, `crypto-binance-spot-1m`, `crypto-binance-quarterly-1m`, `vn-stock-daily` (VN flag) | `PY/adapters/market_data.py:23-25`, `:563-565` |
| Layout | `crypto/binance_futures/1m/symbol=*/year=*/month=*`; columns OHLCV; timeframes 1min…1D | `PY/adapters/market_data.py:22`, `:956`, `:1034-1062` |
| Timezone | UTC everywhere; VN `Asia/Ho_Chi_Minh` converted to UTC; P08 refuses non-UTC | `PY/adapters/market_data.py:184-221`, `:627-660`; `PY/services/research_preflight_snapshot.py:1055` |
| Mode | `PORTAL_HISTORICAL_DATA_MODE` ∈ disabled/optional/required (default disabled in compose) | `PY/main.py:68-76`; `compose.yaml:72` |
| Host path used by the shared preview | `/srv/primus/historical-market-data/storage`, group `primus-market-data-readers` → `PORTAL_HMD_READER_GID` | `scripts/research-preview/preview.sh:84`, `:103-105` |
| Fallback | `PORTAL_DATASET_MANIFEST` (example `apps/portal/config/datasets.example.json`: `ethusdt-1h-local`). End-to-end acceptance by control-api is UNVERIFIED | `PY/main.py:65-67` |
| Minimum for a cell | `crypto-binance-1m` / `BTCUSDT` / `1h`, IS 2026-05-01..07-01, OOS 07-01..08-01, holdout 08-01..08-15 (seed defaults); Delta warmup 300 bars | `scripts/research-preview/seed-run.mjs:79-97`; `CA/p04-delta.binding.ts:36-65` |
| AI analysis bars | Execution venue klines (Binance `fapi` / OKX), not HMD | §1.3 row "OHLCV bars" |

### Q4 · Run-creation idempotency (A2 §5.3)

| question | answer | locator |
|---|---|---|
| Atomic binding of command identity | **YES at the Research authority.** One transaction (`withScopedWrite`): `INSERT INTO research.attempts … ON CONFLICT (workspace_id, client_intent_id) DO NOTHING`, then insert runs/jobs/run_producers/outbox; on conflict `SELECT … FOR UPDATE` | `CA/repository.ts:1784-1806`, `:1894-1901`, `:5300-5368` |
| Unique constraint | `UNIQUE (workspace_id, client_intent_id)` on `research.attempts` and on `research.run_producers`; `UNIQUE (workspace_id, command_id)` on jobs; trigger forbids changing `client_intent_id` | `MIG/1723680000037_research-schema-foundation.sql:114`, `:169`; `MIG/1723680000043_research-run-producer-v1.sql:81`, `:113` |
| Same id + same payload | 202, same deterministic `run_id` (sha256 of schema, client_intent_id, preflight_token, requested_spec, intent_kind[, lineage]), `replayed:true` | `CA/run-create.service.ts:106-117`, `:356-359`; `CA/repository.ts:1931-1936` |
| Same id + different payload | `RESEARCH_IDEMPOTENCY_PAYLOAD_CONFLICT` → public **409 `RESEARCH_RUN_CREATE_INVALID`**, the same code as the 400 schema error (no distinct code, BR-67) | `CA/repository.ts:1906-1909`; `CA/run-create.service.ts:532-533` |
| Caveat 1 · admission before replay | `admission.require` (fresh preflight check) runs before the replay lookup, so a replay after the preflight TTL (600 s default) gets 409 `RESEARCH_RUN_PREFLIGHT_STALE` instead of the bound result | `CA/run-create.service.ts:89-94`; `CA/run-admission.service.ts:130`; `CA/repository.ts:2352-2353` |
| Caveat 2 · preflight token in the digest | A retry with a new preflight token is a different payload, so it gets a conflict when the first send committed. AI Native sends a fresh JIT preflight on retry (`AN/experiments/dispatch/dispatcher.service.ts:251`, `:270`), classifies 409 `RESEARCH_RUN_CREATE_INVALID` as `MAY_FOLLOW_INSERT` (`AN/experiments/dispatch/classify.ts:44-45`), and reconcile replays with the **stored** token only while it is unexpired (`AN/experiments/dispatch/reconcile.service.ts:349-355`; `:283-289` at adaa3b42) | — |
| Caveat 3 · facade outbox | control-api → portal-api dedupe is `facade outbox` key `research-run:<client_intent_id>`, `idempotency_key text NOT NULL UNIQUE`, **global, not per workspace**; a fresh lease body → `IDEMPOTENCY_KEY_REUSE` → 502 `RESEARCH_RUN_UPSTREAM_REJECTED` (inferred, no test found: UNVERIFIED) | `MIG/1723680000001_control-facade.sql:53`; `apps/control-api/src/facade/proxy.service.ts:283-331`; `CA/run-create.service.ts:394-419` |
| Caveat 4 · Python side | `/api/runs` has no DB dedupe; NATS publish sets no Msg-Id; redelivery dedupe is file-based (`mkdir` without exist_ok, `os.replace`, no flock); concurrency safety UNVERIFIED | `PY/api/routes_runs.py:214-256`; `PY/services/job_broker.py:158-161`; `PY/services/durable_runs.py:150-154`, `:327-333` |
| Lookup by intent | No public lookup by `(workspace_id, client_intent_id)`; AI binds `UnavailableCommandLookup` (`LOOKUP_UNAVAILABLE_BR14`). `research.command_dedup` exists but has 0 references in `src`. Since S12-P2B reconcile also lists the newest runs of the alpha as candidates (scope-only Run Library, never a link: `AN/experiments/dispatch/reconcile.service.ts:324-325`) | `AN/experiments/dispatch/run-admission.port.ts:148-153`; `AN/ai-native.module.ts:494`; `MIG/1723680000037_research-schema-foundation.sql:431-438` |
| Verdict | §5.3 guarantee "same identity + same payload = one create; different payload = conflict" is **met in code at the authority** (DB unique + ON CONFLICT + FOR UPDATE in one transaction). Gaps: no distinct conflict code; replay unavailable after preflight expiry; no lookup, so crash-after-send reconciliation beyond TTL ends `UNKNOWN`. Runtime proof NOT_RUN | — |

### Q5 · Services, env and secrets for a self-hosted dev cell

**Services (base `compose.yaml`)**:

- `portal-api`
- `roadmap-task-board-api` (portal-web depends on it, healthy)
- `portal-web`
- `control-api-migrate` (one-shot; applies every migration including AI Native 145–170)
- `control-api-bootstrap` (one-shot)
- `control-api`
- `portal-postgres`
- `portal-nats`
- `portal-minio` (no code consumer, see Q1)
- `quant-worker-py`

**Required overlays for real research**:

- `deploy/compose.research-progress.yaml`: control-api `FEATURE_RESEARCH_*`, portal-api and worker `PORTAL_FEATURE_RESEARCH_*`, worker `CONTROL_API_INTERNAL_URL`, `INTERNAL_PRINCIPAL_SECRET`, seccomp/apparmor.
- `deploy/research-preview/compose.research-preview.yaml`: data mode `required`, preview bootstrap users.

**Missing everywhere** in the repo deploy paths: a compose path for `FEATURE_AI_NATIVE*` / `AI_NATIVE_*` into control-api, and a python runtime for the AI Native analysis/preview worker (B6, §1.7). The S12 cell supplies both from `CELL/compose.ai-native-cell.yaml` and `CELL/control-api-python.Containerfile`, outside those paths.

**Env names (no values)**:

| service | env names |
|---|---|
| control-api (+migrate, bootstrap) | `PORTAL_BUILD_COMMIT`, `PORTAL_BUILD_DIRTY`, `PORTAL_ENV`, `AUTH_MODE`(←`CONTROL_API_AUTH_MODE`), `DATABASE_URL`, `PORTAL_PUBLIC_ORIGIN`, `PORTAL_API_BASE_URL`, `PLANNING_API_BASE_URL`, `FEATURE_PROXY_PORTAL`, `FEATURE_PROXY_PLANNING`, `PORTAL_SSE_CONNECT_TIMEOUT_MS`, `FEATURE_EXECUTION_EDGE`, `FEATURE_EXECUTION_REALTIME_SSE`, `FEATURE_EXECUTION_ANALYTICS_QUERY`, `FEATURE_EXECUTION_COMMAND_CENTER_SNAPSHOT`, `FEATURE_EXECUTION_COMMAND_RELAY`, `INTERNAL_PRINCIPAL_SECRET`, `RESEARCH_ALPHA_IMPORT_TTL_SECONDS`, `RESEARCH_ALPHA_IMPORT_ANALYSIS_TIMEOUT_MS`, `RESEARCH_ALPHA_IMPORT_MAXIMUM_ACTIVE_SOURCES_PER_ACTOR`, `CLOUDFLARE_TEAM_DOMAIN`, `CLOUDFLARE_ACCESS_ISSUER`, `CLOUDFLARE_ACCESS_AUD`, `CLOUDFLARE_ACCESS_JWKS_URI`, `CLOUDFLARE_ALLOWED_EMAIL_DOMAIN`, `QUERY_CURSOR_ACTIVE_KEY_ID`, `QUERY_CURSOR_KEYS_JSON`, `QUERY_CURSOR_KEYS_FILE`, `QUERY_CURSOR_TTL_SECONDS`, `GOVERNANCE_APPLY_ACTIVE_KEY_ID`, `GOVERNANCE_APPLY_KEYS_JSON`, `GOVERNANCE_APPLY_KEYS_FILE`, `GOVERNANCE_PLAN_TTL_SECONDS` (`compose.yaml:9-45`). Overlay adds `FEATURE_RESEARCH_*` (`deploy/compose.research-progress.yaml:17-35`). To add for AI Native (no compose path today): `FEATURE_AI_NATIVE`, `_ANALYSIS`, `_ANALYSIS_LOCAL_RUNNER`, `_DRAFTS`, `_PREVIEW`, `_AUTHORING`, `_EXPERIMENTS`, `_DISPATCH`, `_BATCH`, `_RUN_CANCEL`, `_READOUT`, `_REVIEWS`, `_CONTEXT_V1`, `_CAPSULES`, `_USAGE_V2`, `_BRANCHES`, plus `AI_NATIVE_ARTIFACT_ROOT`, `AI_NATIVE_ANALYSIS_PYTHON`, `AI_NATIVE_ANALYSIS_WORKER_DIR`, `AI_NATIVE_PREVIEW_PYTHON`, with `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE`, `_FIXTURE_RUNS`, `_FIXTURE_BRIDGE`, `_PROVIDER_ADAPTER` = false for a real lane (`config.ts:209-385` at 45b95065; S12 added `AI_NATIVE_PROVIDER_ADAPTER_MODE`, `AI_NATIVE_RUNTIME_OFF_FILE`, `AI_NATIVE_TEST_ADAPTER_REVIEW_FAIL_FIRST_ALPHA_PREFIX`); optional `FEATURE_EXECUTION_PUBLIC_MARKET_CANDLES` (venue egress) |
| portal-api | `PORTAL_ARTIFACT_ROOT`, `PORTAL_ALPHA_IMPORT_ROOT`, `PORTAL_ALPHA_ARTIFACT_ROOT`, `PORTAL_HISTORICAL_DATA_MODE`, `HISTORICAL_MARKET_DATA_ROOT`, `PORTAL_CRYPTO_RESAMPLE_ENGINE`, `PORTAL_SUMMARY_DEADLINE_MS`, `PORTAL_ENVIRONMENT`, `PORTAL_PLANNING_SUMMARY_MODE`, `PORTAL_PLANNING_API_BASE_URL`, `PORTAL_PLANNING_SUMMARY_TIMEOUT_MS`, `PORTAL_PLANNING_SUMMARY_MAX_BYTES`, `INTERNAL_PRINCIPAL_SECRET`; mount var `PORTAL_HISTORICAL_DATA_DIR`, `PORTAL_HMD_READER_GID`; overlay `PORTAL_FEATURE_RESEARCH_*`, `NATS_URL`, optional `PORTAL_DATASET_MANIFEST`, `PORTAL_SNAPSHOT_ROOT` |
| quant-worker-py | `NATS_URL`, `PORTAL_ARTIFACT_ROOT`, `PORTAL_ALPHA_IMPORT_ROOT`, `PORTAL_ALPHA_ARTIFACT_ROOT`, `PORTAL_HISTORICAL_DATA_MODE`, `PORTAL_CRYPTO_RESAMPLE_ENGINE`, `PORTAL_WORKER_LEASE_SECONDS`, `PORTAL_WORKER_GRACE_SECONDS`; overlay `PORTAL_ENV`, `PORTAL_FEATURE_RESEARCH_*`, `PORTAL_RECIPE_QUALIFICATION_PROFILE_ID`, `CONTROL_API_INTERNAL_URL`, `INTERNAL_PRINCIPAL_SECRET`, `PORTAL_RESEARCH_PROGRESS_RELAY_TIMEOUT_SECONDS`; optional `PORTAL_SNAPSHOT_ROOT`, `PORTAL_RESEARCH_P10_MARKET_ROOT`, `PORTAL_RESEARCH_P10_SCRATCH_ROOT`, `PORTAL_RESEARCH_RETAINED_ROOT` |
| portal-web | `PORTAL_WEB_UPSTREAM`; build args `ROADMAP_TASK_BOARD_LOCAL_ONLY`, `ROADMAP_TASK_BOARD_PERSISTENCE`, `ROADMAP_TASK_BOARD_API_BASE`, `EXECUTION_PREVIEW_ENABLED`, `EXECUTION_V2_SCREENS` |
| roadmap-task-board-api | `PORTAL_ENV`, `PORTAL_DATABASE_PATH`, `PORTAL_PUBLIC_URL`, `PORTAL_DEFAULT_ACTOR`, `PORTAL_CORS_ORIGINS`, `PORTAL_LOG_LEVEL`, `DISCORD_WEBHOOK_URL`, `LARK_WEBHOOK_URL`, `LARK_WEBHOOK_SIGN_SECRET`, `LARK_APP_ID`, `LARK_APP_SECRET`, `LARK_ORG_USER_ID_MAP`, `LARK_MESSAGE_FORMAT`, `PORTAL_NOTIFY_CHANNELS` |
| portal-postgres / portal-minio | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` / `MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD` |

**Secrets (names only)**:

- `CONTROL_API_INTERNAL_PRINCIPAL_SECRET` (→ `INTERNAL_PRINCIPAL_SECRET` in control-api, portal-api and the worker).
- `CONTROL_API_SECRETS_DIR` mounted at `/run/secrets/control-api`, holding `query-cursor-keys.json` and `governance-apply-keys.json` (`deploy/.env.production.example:72-78`), or the `*_KEYS_JSON` variables.
- `bootstrap-users.yaml` (image) and one-time activation credentials (operator command).
- An ADMIN session cookie plus a non-ADMIN member cookie for the smoke (`AI_NATIVE_DEV_CELL_SESSION_TOKEN`, `AI_NATIVE_DEV_CELL_RESEARCHER_SESSION_TOKEN`, from `apps/control-api/test/ai-native-journeys/dev-cell.manifest.json`).
- Optional: the HMD wheel CI secret `HMD_READER_WHEEL_BASE64`.

**Host-port remap (forbidden list 4317–4320, 8080, 8081, 8090, 8095, 8096, 8098, 18081, 55432, 55437, 55438, 80, 443, 2000)**:

| source | host port | collision | remap |
|---|---|---|---|
| `compose.yaml` portal-web | `127.0.0.1:${PORTAL_HTTP_PORT:-8080}:80` | 8080 | set `PORTAL_HTTP_PORT` to a free port (e.g. not 8095/8096/8097/18080) |
| `scripts/research-preview/preview.sh:81`, `:91` | `RESEARCH_PREVIEW_PORT` default 8095 → `PORTAL_HTTP_PORT` | 8095 | do not use preview.sh defaults; its project name `portal-research-preview` (`:21`) is the shared stack |
| `scripts/research-p23/cell.mjs:11`, `:120`, `:128` | 8096 | 8096 | do not reuse |
| `deploy/research-preview/compose.research-e17.yaml:6` | `127.0.0.1:8098:4000` hard-coded | 8098 | exclude this overlay |
| `deploy/research-preview/compose.research-p22-publication.yaml:6-7` | 8097 default | none (not in list) | avoid anyway (shared) |
| every other service | `expose` only, no host port | none | use a distinct `PORTAL_STACK_NAME` (project/network/volume isolation, `compose.yaml:1`) |
| 80/443, 8081, 8090, 18081 | host nginx `deploy/nginx/portal-loopback.conf:21`, `:32`, `:86`, `:97`, `:143`, `:151` | not published by compose | do not install or reload host nginx for the cell |
| 4317–4320, 55432/55437/55438, 2000 | no hits in compose, deploy or scripts | none | — |

---

## 4. Discrepancies vs existing docs

1. **RUNTIME_INVENTORY.md config locators are stale at HEAD.** F12, F13 and F18 cite `config.ts:86…206` and `:533-661`. At adaa3b42 the flags are `config.ts:88…208` and the boot rules `:709-837` (at 45b95065: flags unchanged, boot rules `:735-863`) (AI Native inserted lines 5-6 and 209-375). Its `SNAP` = 7818d563 label is correct; the lines are not valid for HEAD.
2. **RUNTIME_INVENTORY F23 and the A2 wording "portal-api executes".** Research runs execute in `quant-worker-py` (`PY/workers/durable_worker_main.py:61-82`). portal-api only publishes (`PY/api/routes_runs.py:228-245`) and seals the P08 snapshot. Base compose leaves both dark.
3. **INTEGRATION_MATRIX.md describes HTTP adapters** (`ainl.quantbt.*`, namespace `<control-api>/research/ai-native/**`). The implementation instead consumes Research in-process from `AN/context/readers/*` and `AN/experiments/dispatch/real-run-admission.ts`, and the browser uses the Research HTTP clients. The matrix's `EXISTING_CONFIRMED` means "no flag", not "consumed" or "reachable".
4. **The matrix S1 row (bar-metadata for data) conflicts with the code.** AI analysis OHLCV comes from Execution venue candles (`AN/ai-native.module.ts:390` at 45b95065; `:366` at adaa3b42), not from Research datasets.
5. **DEV_CELL_MANIFEST.md / dev-cell.manifest.json:**
   - They list `portal-minio` as a prerequisite, but no runtime code uses MinIO.
   - Missing:
     - the portal-api and worker `PORTAL_FEATURE_RESEARCH_*` flags
     - the `deploy/compose.research-progress.yaml` overlay (worker env, seccomp/apparmor)
     - HMD data mode `required` + the `/data` mount for preflight
     - `CONTROL_API_INTERNAL_URL`
     - WFO_PROFILE + CURRENT_SOURCE (+FULL05) for search/walk-forward
     - the P04 install seed for the Delta baseline
     - the fact that compose has no path for `FEATURE_AI_NATIVE*`
     - the fact that the control-api image has no python for `ai-native-analysis-worker`
   - Its imported-flag locator `config.ts:756-766` is `:759-769` at adaa3b42 and `:785-795` at 45b95065.
6. **API docs vs code on the conflict code.** A conflicting retry surfaces as 409 `RESEARCH_RUN_CREATE_INVALID` (`CA/run-create.service.ts:532-533`), not a dedicated idempotency code. The classify table already encodes this (`AN/experiments/dispatch/classify.ts:44-45`). Any doc claiming a distinct conflict code is wrong (BR-67 open).
7. **Progress cancel docstring** says admin-only (`CA/progress.service.ts:603`); the code allows the requester or ADMIN (`:832-835`).
8. **Navigation.** AI Native is mounted by hard-coded nested routes in the protected `QuantBTModule.tsx` (`:80`, `:256`, `:446`), not from `GET /api/v1/portal/registry` (no `ai-native` registry entry). This conflicts with the CLAUDE.md rule "nav render from registry" and needs a protected-wiring receipt.
9. **REAL agent readers that read nothing.**
   - Alpha registry: `AN/context/readers/alpha.ts:83-105`.
   - Engine atlas: `AN/context/readers/capabilities.ts:61-71`.
   - Both answer `NOT_AVAILABLE_IN_PROCESS` because the agent carries no PortalUser.
   - Docs counting "12 RAG groups covered" should note these two REAL gaps.
10. **Compare in the browser (found by the S12-P11 refresh).** Part 0 counts Compare / lineage as QR-AI PASS on J07's "Open in Compare → Research Compare pair mode". The J07 receipt's network log and `failed_network_summary` hold `GET /api/v1/research/alphas/qe-j06-…/compare` → **404**, issued by that page right after the route opened. The agent's in-process compare read in the same receipt is SUCCEEDED (`researchCompareGetV1` exposure row). The receipt does not record the 404 body, so whether it is a typed "no comparable pair" or a defect is not known; the browser half should not be read as a successful compare read until it is explained.
11. **P1 §1.8 said no AI consumer of `console` (grep = 0).** That was wrong at adaa3b42 too: the agent run-progress reader calls `ResearchProgressService.console(scope, runId, after_seq, limit)` (`AN/context/readers/run-progress.ts:6`, `:114`; the file is unchanged since adaa3b42). `events` (SSE) has no AI consumer.
12. **04 chip wording.** The options chip says "version-options / setup-options loaded" and names both endpoints (`FE/features/ai-native/state/verify.ts:569-579`), but Check plan reads setup-options only; no AI Native code calls version-options.
13. **Compile service doc comment.** `AN/experiments/compile.service.ts:172-176` still describes `setupOptions` as a mirror of the private controller composition (copy risk BR-65); since S12-P2B the bound producer calls the route handler (`:192-201`) and the mirror (`:202-206`) runs only when the producer is unbound.
14. **Dataset catalog version.** P1 named catalog v1 as the browser read. `readDatasetCatalog` reads catalog-v2 first and falls back to v1 only on 404 / 405 / 501 (`FE/research/datasetClient.ts:90-104`); every browser receipt logs catalog-v2, none logs v1.

## 5. Cell bring-up prerequisites (from code only; written at P1)

Kept as written at P1. The S12 cell (`CELL/README.md`, DX-319, DX-328) followed these steps with the deviations recorded there: a bit-exact data snapshot instead of the host mount, seccomp without AppArmor on the rootless daemon, no MinIO, CPU quotas not enforced, analysis / preview as LOCAL_RUNNER inside the control-api container, the P04 install made by `CELL/manual-delta-run.mjs`, identities from `CELL/bootstrap-users.cell.yaml`.

1. Build `portal-api` (with the staged HMD wheel and `PORTAL_HMD_READER_REQUIRED=true`), `control-api`, `portal-web` and `roadmap-task-board-api` images from adaa3b42. Stamp `PORTAL_BUILD_COMMIT`. Use a dedicated `PORTAL_STACK_NAME` and `PORTAL_HTTP_PORT` outside the forbidden list (Q5).
2. Compose `compose.yaml` + `deploy/compose.research-progress.yaml` + a thanhvuong-owned cell overlay. Do **not** use `preview.sh` defaults or `compose.research-e17.yaml`. The cell overlay must:
   - set HMD `PORTAL_HISTORICAL_DATA_MODE=required` and mount `PORTAL_HISTORICAL_DATA_DIR` read-only with `PORTAL_HMD_READER_GID` on portal-api;
   - pass every `FEATURE_AI_NATIVE*` / `AI_NATIVE_*` variable to control-api (no compose path exists today).
3. Host prerequisites for the worker sandbox: AppArmor profile `portal-research-child` loaded, the seccomp file present, an x86_64 host (quantbt-native marker). `unshare` availability in the image is UNVERIFIED.
4. Flags, control-api and portal-api/worker mirrored:
   - Minimum for an imported fixed probe: RUN_PRODUCER, PROGRESS, RETAINED_ARTIFACTS, EVIDENCE, IMPORTED_EXECUTION, with `INTERNAL_PRINCIPAL_SECRET` set.
   - For search/walk-forward and diagnostics: + CURRENT_SOURCE, WFO_PROFILE, SPLIT, SEARCH, FREEZE, REPLAY, RUN_LIBRARY, LINEAGE, COMPARE, REPORTS.
   - For imported Mode 1/4/5 search: + FULL05.
   - Respect the boot rules `config.ts:735-863` (45b95065; `:709-837` at adaa3b42).
5. AI Native flags for a real lane: `FEATURE_AI_NATIVE`, DRAFTS, AUTHORING, PREVIEW, EXPERIMENTS, DISPATCH (+BATCH, RUN_CANCEL, READOUT, REVIEWS, CONTEXT_V1 as scoped). Keep `FIXTURE_EVIDENCE`, `FIXTURE_RUNS`, `FIXTURE_BRIDGE` and `PROVIDER_ADAPTER` false. Set a non-empty `AI_NATIVE_ARTIFACT_ROOT`.
6. AI Native analysis/preview runtime: a python3 runtime with `apps/portal/backend/src/portal_api/ai_native` and an isolated container (A2 §14.1). The stock control-api image cannot run the local runner. Decide whether analysis bars come from venue egress (`FEATURE_EXECUTION_PUBLIC_MARKET_CANDLES`) or stay FIXTURE, and record that the source is not the HMD dataset.
7. Data: an HMD release containing at least `crypto-binance-1m` / BTCUSDT for 2026-05-01..2026-08-15 plus 300 h of warmup (seed windows, `scripts/research-preview/seed-run.mjs:79-97`).
8. Identities: run `control-api-migrate` (applies migrations through 170) and `control-api-bootstrap`. Activate one ADMIN, one non-ADMIN member of the same workspace and one actor in a different workspace (A2 §6.3). Note that run creation is ADMIN-only on both paths.
9. Seed: ADMIN calls `POST /api/v1/research/run-producer/p04-delta/install` once per workspace (the Delta baseline is not seeded by migrations). The imported path needs a registered DRAFT AV via parse → gates → register.
10. Observability gaps the cell must work around: `quant-worker-py` has no healthcheck (readiness shows only through a consumed job), and there is no public lookup by `client_intent_id` (BR-14). Receipts must capture run ids from the 202 body and progress reads.

# Part II · Blocker triage


- HEAD: `adaa3b42fcc8f107c78241710679a827c22c183c`. Its code is identical to the S11 wave-5 code head `322f13085b1aa6bb37368382c086c061f2966936` (the two later commits change docs only: `git log 322f1308..HEAD` = `6b1173e4`, `adaa3b42`).
- Cell: none. No real cell exists yet, and P1-B started nothing. Every piece of evidence below is static source reading at HEAD, plus one read-only run of `tools/gen_open_items.py` (no `--write`) to enumerate the open rows.
- Requirements: A2 §2.1, §2.2, §5.1–§5.4, §16.4 (also §6.3, §12.2 and §14.3 where a row depends on them).
- Row source: the S11 register as `gen_open_items.py` prints it at HEAD. That gives 52 Q-group gaps (43 PROPOSAL + 9 Q-ACCESS) and 29 Q-group follow-ups (17 + 12). The 11 P gaps and 3 P follow-ups are listed at the end with the provider exclusion; they carry no A2 category. The 3 still-open T housekeeping items are listed too. The 9 pre-S11 `F2_TODO.md` rows have no status column; the generator does not count them, and they were not triaged.
- Path abbreviations: `RS/` = `apps/control-api/src/research/` (protected producer). `AN/` = `apps/control-api/src/ai-native/`. `MIG/` = `apps/control-api/migrations/`. `OA/` = `packages/contracts/openapi/`. `PB/` = `apps/portal/backend/src/portal_api/`. `WK/` = `PB/ai_native/`.
- Owner labels: T = thanhvuong, PO = protected-owner request (Bobby or the owner he names), P = provider-native.
- Self-host column: YES / NO / PARTIAL. It answers whether a thanhvuong self-hosted dev cell (own compose override and image outside protected paths, own DB, seeded identities, flags) resolves the row without a protected edit.

## Key findings that change S11's framing

1. **§5.3 atomic dedupe exists in the producer.**
   - `research.attempts` has `UNIQUE (workspace_id, client_intent_id)` (`MIG/1723680000037_research-schema-foundation.sql:114`, table at :94). So does `research.run_producers` (`MIG/1723680000043_research-run-producer-v1.sql:81`, table at :44).
   - The create binds through `INSERT … ON CONFLICT (workspace_id, client_intent_id) DO NOTHING` (`RS/repository.ts:1790`). Otherwise it reloads the row `FOR UPDATE` and compares the payload digest (`RS/repository.ts:1899-1908`, `:1920-1929`). A different payload gives `RESEARCH_IDEMPOTENCY_PAYLOAD_CONFLICT`.
   - The payload digest includes `preflight_token` (`RS/run-create.service.ts:106-113`). A resubmit with the same `ainl.<cmd>` intent can therefore never produce a second run.
   - What is missing is reconcile after the preflight TTL. Freshness is checked before the bind (`RS/run-create.service.ts:89` → `RS/run-admission.service.ts:130` → `RS/repository.ts:2353`), so a stale retry gets 409 `PREFLIGHT_STALE` and never reaches the replay branch. The conflict code is also collapsed into `RESEARCH_RUN_CREATE_INVALID` (`RS/run-create.service.ts:532-533`).
   - So dispatch is not an unsafe path and may be enabled on the cell. Only "crash or timeout, then more than 600 s, then which run?" stays UNKNOWN (BR-14 / BR-63).
2. **Most agent reads are already scope-only and REAL-bound.** These readers call services without a PortalUser:
   - Search, Freeze, Hub bundle, series, split, replay, windows, compare, lineage, RC, Run Library, console, sparkline, requested spec, journey (`AN/context/readers/*.ts`, constructor `Pick<Research*Service,…>` lines, e.g. `search.ts:139`, `freeze.ts:129`, `evidence.ts:177`).
   - `ResearchEvidenceService.hub(scope, runId, signal, user?)` needs a user only for methodology claims (`RS/evidence.service.ts:391-404`).
   - BR-20 blocks only these: alpha registry list, live progress read, atlas, methodology claims, final-audit read (`RS/alpha-import.service.ts:248`, `RS/progress.service.ts:362`, `RS/foundation.service.ts:69`, `RS/final-audit.service.ts:57`).
3. **Scope-only run status already exists.** `ResearchRunLibraryService.list(scope, query)` (`RS/run-library.service.ts:432`) accepts `ids` polling of at most 50 run ids (`RS/run-library.contract.ts:45-46`, exclusive with filters at :63-74) and returns a per-item `status` (contract :231). That covers BR-80 and BR-89 consumer-side. AI Native instead calls `progress(user, …)` per command (`AN/experiments/dispatch/pacing.service.ts:132`), and the readout hard-codes EXECUTION as NOT_EVALUATED (`AN/memory/readout.logic.ts:270-282`).
4. **Evidence readiness is already readable scope-only.** `RealRunAdmission.evidenceAvailability` calls `hub(scope, run)` without a user (`AN/experiments/dispatch/real-run-admission.ts:144-147`), so BR-81 is consumer work.
5. **The human paths already use the request's own PortalUser.**
   - Import parse, gates and register through AI Native: `AN/authoring/validation.service.ts:197`, `:206` and `AN/authoring/registration.service.ts:159`.
   - The alpha registry list: `AN/authoring/sources.service.ts:42`.
   - Dispatch, synchronously inside the approve request: `AN/experiments/dispatch/dispatcher.service.ts:1-45`.
   - So F7-10, F8-09, F9-05 and F10-08 need a cell, not a producer change.
6. **Agent turns run in an outbox worker, outside the request** (`AN/gateway/turn-worker.ts:2-10`). On the agent path no request PortalUser exists. Building one server-side from `UsersRepository.findById` (`apps/control-api/src/repos/users.ts:51`) for the real actor is not "fake". It does, however, touch platform auth policy, so BR-20 stays UNVERIFIED and fail-closed.
7. **BR-21 cannot be worked around by config.** The report read repairs when `FEATURE_RESEARCH_CURRENT_SOURCE=true` (`RS/report.service.ts:394-405`). It also always repairs for native profiles, through `nativeReportAbsence` (`RS/report.service.ts:431-444`).
8. **Discrepancy: BR-16 is not "5/5 documented with the header".**
   - None of the five writes declares an `x-portal-csrf` header parameter.
   - The final-audit write names it only in prose (`OA/research-final-audit.openapi.json:156`). Report export, the two RC writes and window-suggestions mention CSRF only in descriptions (`OA/research-report.openapi.json:76`, `OA/research-release-candidate.openapi.json:65`, `:120`, `OA/research-run-setup.openapi.json:287`).
   - The old wrong name `x-csrf-token` is gone (grep = 0). AI Native performs none of these writes, so the row is non-blocking. It should not be closed as "documented", though.
9. **BR-13 is wider than the register says.** Every run create needs ADMIN, including the built-in Delta (`RS/run-admission.service.ts:161-163`). A self-hosted cell therefore needs a seeded ADMIN identity for any dispatch. The researcher identity serves the negative rows (A2 §6.3).
10. **There is an existing authenticated route for run-setup options and window suggestions.** `GET setup-options` and `POST window-suggestions` (CSRF) in `RS/run-setup.controller.ts:46`, `:54` are reachable from the browser session of the person. Screen 04 can call them directly, which makes BR-64 (human compile) and BR-65 consumer work.

## Triage table (81 rows: 43 PROPOSAL + 9 Q-ACCESS + 29 follow-ups)

| # | id | one-line need | orig label | A2 category | evidence at HEAD | self-host | new owner | blocked core actions / tests | next step |
|---|---|---|---|---|---|---|---|---|---|
| 1 | BR-09 | Journey card linking to AI Native entry | PROPOSAL (Q) | PRODUCER_DATA_GAP (protected nav hook) | `RS/journey.descriptor.v5.ts:11` revision 5; SHA check `RS/foundation.service.ts:45`; manifest `contributor_may_edit: false` | NO | PO | Final connected-UX sign-off only (§5.2); direct-route tests proceed | Request R7; test direct route `/research/quantbt/ai-native/enter?…` now |
| 2 | BR-11 | Agent reads registered-version source text | PROPOSAL (Q) | PRODUCER_DATA_GAP (narrowed) | `RS/alpha-import.service.ts:63-150` returns no text; AN registrations store `draft_id`/`revision_id`/`source_digest` (`AN/authoring/registration.service.ts:56-74`) | PARTIAL | T (AN-registered) + PO (external) | Agent source read on 02/03 for versions imported outside AI Native | T: serve source from the AN draft revision when the digest equals the registry `source_digest`; Request R3 for external versions |
| 3 | BR-12 | Shared manual + AI heavy-slot admission / occupancy read | PROPOSAL (Q) | PRODUCER_DATA_GAP | `MIG/1723680000039_research-durable-scheduler.sql:61` fairness table; no occupancy read in `OA/research-*.json`; AI runs already pass research admission (`RS/run-create.service.ts:307`, `RESEARCH_ADMISSION_SATURATED` :539) | PARTIAL | PO (+T static envelope) | §14.3 aggregate accounting; UXB-T088…T092 shared part | T: static RAM/slot split in cell config and aggregate measurement; Request R4 |
| 4 | BR-13 | Admission for imported versions / non-ADMIN | PROPOSAL (Q) | CONFIG_OR_ACCESS | `RS/run-admission.service.ts:158-163` (producer flag + ADMIN for all creates); `apps/control-api/src/config.ts:759-768` imported flag deps | YES | T | QE-J03/J04 real dispatch | Cell: 5 research flags + `INTERNAL_PRINCIPAL_SECRET` + seeded ADMIN; scope beyond p17 stays optional (Research policy) |
| 5 | BR-14 | Run lookup by `(workspace, client_intent_id)` for reconcile | PROPOSAL (Q) | PRODUCER_SAFETY_GAP (reconcile half only) | Atomic bind exists (Finding 1); lookup absent: `AN/experiments/dispatch/run-admission.port.ts:103-107`, `reconcile.service.ts:205-222` | NO | PO | §5.3 bullet 3 after preflight TTL; reconcile UNKNOWN rows | Request R1; dispatch itself may be enabled (no double create possible) |
| 6 | BR-15 | Server navigation resolver | PROPOSAL (Q, optional) | OPTIONAL_ENHANCEMENT | Client allowlisted `navigation.resolve` (`AN/gateway/policy.ts:842`; register cites :791, stale) | n/a | none | none | Close |
| 7 | BR-16 | OpenAPI CSRF drift on 5 writes | PROPOSAL (confirm) | OPTIONAL_ENHANCEMENT | Finding 8: prose-only, no header param in any of the 5 | n/a | PO (docs) | none (AI Native does none of these writes) | Correct register: not "documented"; non-blocking |
| 8 | BR-17 | Bounded bar values for research datasets | PROPOSAL (Q) | PRODUCER_DATA_GAP | `AN/analysis/market-context.service.ts:75`, `:81` (422); research-hmd snapshots deliberately opaque (`PB/api/routes_data.py:14-21`) | NO | PO | DATASET-bound analysis rows only; VENUE path (`market-context.service.ts:6`) covers real market E1 | Request R5 (same as BR-39) |
| 9 | BR-18 | Feature Registry nav entry | PROPOSAL (Q) | PRODUCER_DATA_GAP (protected nav hook) | `apps/portal/registry/registry.json`, `links.v1.json`: 0 `ai-native` hits; `apps/portal/registry/**` protected_shared | NO | PO | Final connected-UX sign-off only; QuantBT subnav fallback exists | Request R7 |
| 10 | BR-19 | Confirm owner labels of R2 ledger rows | PROPOSAL (confirm) | OPTIONAL_ENHANCEMENT | Labels only; no code depends | n/a | PO | none | Confirm or ignore |
| 11 | BR-20 | Agent-path reads that take a PortalUser | PROPOSAL (Q) | UNVERIFIED | Finding 2 + Finding 6 | PARTIAL | T investigates | Agent `research.read_alpha`, live progress, atlas, claims, final-audit; not Search/Freeze/Hub | T: decide (DX) between (a) an actor-bound resolver that loads the real actor row per call (ACTIVE, not locked, session revalidated, never elevated) with negative tests, and (b) browser-read pins; if platform auth forbids (a), open a scope-only producer request then |
| 12 | BR-21 | Side-effect-free report read (`readStored`) | PROPOSAL (Q) | PRODUCER_SAFETY_GAP (narrow) | Finding 7; consumer refusal `AN/gateway/side-effect-reads.ts:25-48` | NO | PO | Agent `research.read_report` REAL only; Hub/Search/Freeze reads unaffected (§5.2) | Request R2 |
| 13 | BR-22 | Exported `WhatIfBasisSchema` | PROPOSAL (Q) | OPTIONAL_ENHANCEMENT | `RS/whatif.service.ts:57` interface only; consumer mirror `AN/context/readers/freeze.ts` | n/a | none | none (§5.2: public-shape validation suffices) | Keep mirror and drift test |
| 14 | BR-23 | Run Library revision / ETag | PROPOSAL (Q) | OPTIONAL_ENHANCEMENT | `RS/run-library.service.ts:510` tx clock; AI fingerprint works | n/a | none | none | Keep fingerprint |
| 15 | BR-25 | Canonical fixtures for 17 NOT_PUBLISHED reads | PROPOSAL (Q) | OPTIONAL_ENHANCEMENT | Fixture lane only; REAL readers bound on a cell | n/a | none | FIXTURE lane rows only; real lane unaffected | Leave fixture lane typed absent |
| 16 | BR-34 | Evidence route deep link with lane / revision | PROPOSAL (Q) | OPTIONAL_ENHANCEMENT | Protected FE route; CTA opens run Evidence route and shows revision | n/a | PO (optional) | none | Keep |
| 17 | BR-36 | Compose service for analysis worker | PROPOSAL (B_DEPLOY) | CONFIG_OR_ACCESS | `compose.yaml`/`deploy/**` protected_shared; transport keys `AN/analysis/analysis.ports.ts:30`, `apps/control-api/src/config.ts:233` | YES | T | Analysis/preview with FILE_STAGING on a cell | Cell-local compose override in an editable path (worker user 65534, `network_mode: none`, shared `AI_NATIVE_ARTIFACT_ROOT`); repo compose change stays a later PO request |
| 18 | BR-37 | Worker → control-api ingress route | PROPOSAL (optional) | OPTIONAL_ENHANCEMENT | File transport needs no ingress (UPSTREAM_PROPOSALS §3 P5) | n/a | none | none | Close unless remote worker wanted |
| 19 | BR-39 | Bounded DATASET bars read | PROPOSAL (Q) | PRODUCER_DATA_GAP | As BR-17; `AN/ai-native.module.ts` metadata client only | NO | PO | DATASET analysis (02) | Request R5 |
| 20 | BR-47 | Worker image from source tree | PROPOSAL (B_DEPLOY) | CONFIG_OR_ACCESS | `deploy/images/**` protected_shared; manifest in `WK/` (S11-B3) | YES | T | Worker deployment on a cell | Cell-local Dockerfile (python:3.12-slim, COPY `WK/`, `package_check.py`, USER 65534) outside protected paths |
| 21 | BR-50 | Stdlib-only loader for single-function previews | PROPOSAL (Q) | CONFIG_OR_ACCESS | `PB/workers/research_child.py:998`; override `AI_NATIVE_PREVIEW_PYTHON` (`apps/control-api/src/config.ts:260`) | YES | T | 03 preview of single-function sources | Set `AI_NATIVE_PREVIEW_PYTHON` to the backend runtime inside the container profile (BR-38); producer refactor optional |
| 22 | BR-51 | Bound-helper call in loader (Study from alpha) | PROPOSAL (Q) | PRODUCER_DATA_GAP | `PB/workers/research_child.py:998` returns entrypoint only | NO | PO | 02 helper layers only | Request R6 |
| 23 | BR-52 | Agent performs Check / Register | PROPOSAL (Q) | OPTIONAL_ENHANCEMENT | Human path via AN with request PortalUser (`AN/authoring/validation.service.ts:197`, `:206`; `registration.service.ts:159`) | n/a | none | none (agent offers, person performs: equivalent core path) | Keep; test the human path on the cell |
| 24 | BR-54 | Templates copied into control-api image | PROPOSAL (B_DEPLOY) | CONFIG_OR_ACCESS | Override `AI_NATIVE_DRAFT_TEMPLATE_DIR` exists | YES | T | 02 TEMPLATE origin | Set override in the cell image/env |
| 25 | BR-57 | Registered version analysis digest | PROPOSAL (Q) | OPTIONAL_ENHANCEMENT | Registry entry has no analysis digest (`RS/alpha-import.contract.ts:161-189`); copy-only effect | n/a | none | none (short Q-08 form is truthful) | Optional: use the AN validation row for AN-registered versions |
| 26 | BR-62 | Structured span on FAIL gate | PROPOSAL (Q) | OPTIONAL_ENHANCEMENT | AI-side spans exist (S11-B1) | n/a | none | none | Keep |
| 27 | BR-63 | Stranded intent after 503/502/crash past TTL | PROPOSAL (Q) | PRODUCER_SAFETY_GAP (= BR-14) | `AN/experiments/stranded.ts:10`; Finding 1 | NO | PO | Reconcile after TTL | Folded into R1 |
| 28 | BR-64 | Setup options / catalog / progress without PortalUser | PROPOSAL (Q) | CONSUMER_GAP | Browser route `RS/run-setup.controller.ts:46`; status via Run Library `ids` (Finding 3) | YES | T | Human compile convenience; agent compile stays DRAFT-only (BR-71 path) | T: 04 calls the existing setup-options route with the session; status from Run Library `ids` |
| 29 | BR-65 | Window suggestions as a service | PROPOSAL (Q) | CONSUMER_GAP | `POST window-suggestions` `RS/run-setup.controller.ts:54` (CSRF, read-only) | YES | T | 04 suggested windows | T: 04 calls the route from the browser; keep parity tests |
| 30 | BR-67 | Distinct intent-conflict code | PROPOSAL (Q) | OPTIONAL_ENHANCEMENT | Collapse at `RS/run-create.service.ts:532-533`; DB conflict itself correct (`RS/repository.ts:1908`) | n/a | PO (inside R1) | none (OUTCOME_UNKNOWN is safe) | Sub-item of R1 |
| 31 | BR-69 | Fixtures: admitting preflight, create, progress | PROPOSAL (Q) | OPTIONAL_ENHANCEMENT | Fixture lane only | n/a | none | FIXTURE runtime only | Real lane on cell instead |
| 32 | BR-70 | AbortSignal on run create | PROPOSAL (Q) | OPTIONAL_ENHANCEMENT | Timeout → OUTCOME_UNKNOWN + late-answer link (`AN/experiments/dispatch/dispatcher.service.ts:24-31`); atomic bind prevents duplicates | n/a | none | none (§5.3 bullet 3: timeout never read as "no run") | Keep |
| 33 | BR-72 | Authority-confirmed exact reuse | PROPOSAL (Q) | CONSUMER_GAP | Hub core publishes requested/effective spec, dataset binding, manifest digests, engine version, readiness (`RS/evidence.contract.ts:577-596`), scope-only | YES | T | Batch exact reuse (QE-J06) | T: confirm reuse by comparing the node's JIT preflight digests with candidate Hub core digests and readiness; label otherwise |
| 34 | BR-73 | Lookup runs by requested-spec digest | PROPOSAL (Q) | OPTIONAL_ENHANCEMENT | No digest filter in `RS/run-library.contract.ts:31-48`; `requestedSpec(scope,run)` scope-only (`RS/progress.service.ts:673`) | n/a | none | none (author or agent declares candidates) | Optional bounded scan by alpha filter |
| 35 | BR-74 | Shared governor read + fair-share hook | PROPOSAL (Q) | PRODUCER_DATA_GAP (= BR-12) | As BR-12 | PARTIAL | PO | As BR-12 | Folded into R4 |
| 36 | BR-75 | Permit checked in run-create transaction | PROPOSAL (Q) | OPTIONAL_ENHANCEMENT (for synchronous dispatch) | D0/D3 gates re-checked under experiment + command locks immediately before create; producer re-checks actor role at commit (`dispatcher.service.ts:33-42`, `RS/run-admission.service.ts:161`) | n/a | PO only if server-side continuation wanted | none for page-driven / approve-request dispatch | Record the D3 boundary as the contract; becomes PRODUCER_SAFETY_GAP only with a userless continuation |
| 37 | BR-77 | Fixtures: COMPLETED + SEALED, cancel answer | PROPOSAL (Q) | OPTIONAL_ENHANCEMENT | Fixture lane only | n/a | none | FIXTURE lane only | Real lane on cell |
| 38 | BR-80 | Bounded run-status list for pacing | PROPOSAL (Q) | CONSUMER_GAP | Finding 3 (`RS/run-library.contract.ts:45-46`, :231) vs `pacing.service.ts:132` | YES | T | Pacing cost; status projection without user | T: pacing / projection reads Run Library `ids` (≤ 50) scope-only |
| 39 | BR-81 | Evidence-ready signal | PROPOSAL (Q) | CONSUMER_GAP | Finding 4 (`real-run-admission.ts:144-147`) | YES | T | Evidence ready → review (§12.2) | T: bounded scope-only availability poll while an experiment is active; producer event optional |
| 40 | BR-86 | Entry links inside protected Research screens | PROPOSAL (Q) | PRODUCER_DATA_GAP (protected nav hook) | `apps/portal/frontend/src/research/**` read_only; no `ai-native/enter` link there | NO | PO | Final connected-UX sign-off only | Request R7 |
| 41 | BR-87 | Hub read of a stated revision | PROPOSAL (Q) | OPTIONAL_ENHANCEMENT | `RS/evidence.service.ts:391` current only; stale detection works | n/a | none | none | Keep |
| 42 | BR-89 | Native run status for EXECUTION diagnosis | PROPOSAL (Q) | CONSUMER_GAP | `AN/memory/readout.logic.ts:270-282` hard NOT_EVALUATED; Run Library status + Hub `core.native_execution` scope-only | YES | T | Readout EXECUTION row (05) | T: feed EXECUTION from Run Library `ids` status + Hub; keep projection non-authoritative |
| 43 | BR-100 | Logout / identity-change signal | PROPOSAL (Q) | OPTIONAL_ENHANCEMENT | Per-actor cache + actor-mismatch + `AUTH_REVOKED` invalidation; keys are actor-scoped (no cross-user leak) | n/a | PO (optional) | none | Keep |
| 44 | BR-24 | Lexical build retention (DELETE grant, window) | Q-ACCESS | CONFIG_OR_ACCESS | Mechanism done S11-C1; nothing deleted | YES | T | Retention dry-run/enforce (§14.5) | Cell: grant on `ai_native.*` in own DB (allowed regex), run dry-run then enforce |
| 45 | BR-38 | Container runtime for worker limits | Q-ACCESS | CONFIG_OR_ACCESS | Isolation NOT_PROVEN (S11-B3) | YES | T | §14.1 isolation proof | Rootless container on own cell; run `runtime_worker` negatives inside image |
| 46 | BR-46 | Container cgroup / pids / RLIMIT enforcement | Q-ACCESS | CONFIG_OR_ACCESS | darwin `NOT_ENFORCED` | YES | T | §14.1 | With BR-38 on Linux cell |
| 47 | BR-48 | pytest with dev extras | Q-ACCESS | CONFIG_OR_ACCESS | stdlib lane only | YES | T | pytest worker lane | Own cell venv |
| 48 | BR-66 | Dev cell: flags, portal-api / NATS / worker, identities, p17 binding | Q-ACCESS | CONFIG_OR_ACCESS | Manifest `apps/control-api/test/ai-native-journeys/dev-cell.manifest.json`; DEV_CELL_MANIFEST §2–§3 | YES | T | Journey B 7 BLOCKED, C5/C6, every real QuantBT row | Self-host the cell; seed ADMIN + researcher; add the out-of-workspace user and the revoked/expired actor that §6.3 needs (missing from the manifest); real market snapshot; run the smoke `--probe-network` |
| 49 | BR-107 | Artifact / staging retention values + permission to run cleanup | Q-ACCESS | CONFIG_OR_ACCESS | `cleanup.py` acked-only, dry-run default | YES | T | §14.5 cleanup | Set cell values; dry-run, then enforce on own cell |
| 50 | BR-110 | pg tools + disposable DB for drill | Q-ACCESS | CONFIG_OR_ACCESS | Runbook `BACKUP_RESTORE_DRILL_BR110.md` | YES | T | §14.5 backup/restore | Run drill on own cell |
| 51 | BR-111 | Resource envelope for load runs | Q-ACCESS | CONFIG_OR_ACCESS | Shared-server envelope needed only for shared host | YES (own hardware) | T | §14.4 load profile | State own-cell envelope in the resource profile; shared server stays a PO grant |
| 52 | BR-119 | Capsule retention window value | Q-ACCESS | CONFIG_OR_ACCESS | `AI_NATIVE_CAPSULE_RETENTION_MS` default 0 (`apps/control-api/src/config.ts:372`) | YES | T | 06 retention line | Set a cell value; production value stays a PO decision |
| 53 | F5-04 | Fixture coverage (BR-25) | follow-up · PROPOSAL | OPTIONAL_ENHANCEMENT | as BR-25 | n/a | none | FIXTURE lane | — |
| 54 | F5-12 | Real readout through REAL readers | follow-up · Q-ACCESS | CONFIG_OR_ACCESS | REAL readers bound (Finding 2) | YES | T | ANX-02 exit, QE-J07 | Run on own cell |
| 55 | F5-18 | Target-notional currency / fill timing unit | follow-up · PROPOSAL | OPTIONAL_ENHANCEMENT | `OA/research-evidence.openapi.json` `native_execution` (no currency); shown "not measured · inferred" | n/a | PO (optional) | none (honest absence) | — |
| 56 | F5-19 | Units on current-source passport / v2 values | follow-up · PROPOSAL | OPTIONAL_ENHANCEMENT | Hub metrics carry `Metric.unit`; current-source not | n/a | PO (optional) | Citation of current-source values only | — |
| 57 | F5-30 | Deep link (BR-34) | follow-up · PROPOSAL | OPTIONAL_ENHANCEMENT | as BR-34 | n/a | none | none | — |
| 58 | F6-01 | Deployment transport + compose (BR-36) | follow-up · PROPOSAL | CONFIG_OR_ACCESS | as BR-36 | YES | T | as BR-36 | as BR-36 |
| 59 | F6-07 | DATASET bars (BR-39) | follow-up · PROPOSAL | PRODUCER_DATA_GAP | as BR-39 | NO | PO | as BR-39 | R5 |
| 60 | F6-09 | Worker packaging (BR-47) | follow-up · PROPOSAL | CONFIG_OR_ACCESS | as BR-47 | YES | T | as BR-47 | as BR-47 |
| 61 | F6-10 | Container enforcement (BR-38/46) | follow-up · Q-ACCESS | CONFIG_OR_ACCESS | as BR-38 | YES | T | §14.1 | as BR-38 |
| 62 | F6-11 | pytest lane (BR-48) | follow-up · Q-ACCESS | CONFIG_OR_ACCESS | as BR-48 | YES | T | pytest lane | as BR-48 |
| 63 | F7-01 | Stdlib loader (BR-50) | follow-up · PROPOSAL | CONFIG_OR_ACCESS | as BR-50 | YES | T | as BR-50 | as BR-50 |
| 64 | F7-02 | Helper layers (BR-51) | follow-up · PROPOSAL | PRODUCER_DATA_GAP | as BR-51 | NO | PO | as BR-51 | R6 |
| 65 | F7-05 | Templates in image (BR-54) | follow-up · PROPOSAL | CONFIG_OR_ACCESS | as BR-54 | YES | T | as BR-54 | as BR-54 |
| 66 | F7-06 | Long Q-08 sentence (BR-57) | follow-up · PROPOSAL | OPTIONAL_ENHANCEMENT | as BR-57 | n/a | none | none | — |
| 67 | F7-10 | Real Import parse / gates / register / listPage | follow-up · Q-ACCESS | CONFIG_OR_ACCESS | Human path with request PortalUser (Finding 5) | YES | T | QE-J03 | Run on own cell (ADMIN + researcher) |
| 68 | F7-16 | Flip R2 ledger `unused_capability` rows | follow-up · Q-ACCESS | CONFIG_OR_ACCESS | Manifest append-only `max_deleted_lines: 2`; `upgrade/ai_native_loop/implementation/scope/**` protected_shared | NO | PO (manifest approval) | Ledger accuracy only; no runtime action | Ask once with R7 batch; non-blocking |
| 69 | F7-18 | Analyser span (BR-62) | follow-up · PROPOSAL | OPTIONAL_ENHANCEMENT | as BR-62 | n/a | none | none | — |
| 70 | F8-07 | Fixtures (BR-69) | follow-up · PROPOSAL | OPTIONAL_ENHANCEMENT | as BR-69 | n/a | none | FIXTURE lane | — |
| 71 | F8-08 | AbortSignal (BR-70) | follow-up · PROPOSAL | OPTIONAL_ENHANCEMENT | as BR-70 | n/a | none | none | — |
| 72 | F8-09 | Real dispatch with ADMIN + flags | follow-up · Q-ACCESS | CONFIG_OR_ACCESS | Finding 1 (safe) + `RS/run-admission.service.ts:161` | YES | T | ANX-05 exit, QE-J04 | Run on own cell |
| 73 | F8-11 | Agent compile / status without PortalUser (BR-64) | follow-up · PROPOSAL | CONSUMER_GAP | as BR-64 | YES | T | as BR-64 | as BR-64 |
| 74 | F8-12 | Setup options service (BR-65) | follow-up · PROPOSAL | CONSUMER_GAP | as BR-65 | YES | T | as BR-65 | as BR-65 |
| 75 | F8-13 | Intent-conflict code (BR-67) | follow-up · PROPOSAL | OPTIONAL_ENHANCEMENT | as BR-67 | n/a | PO (in R1) | none | — |
| 76 | F9-05 | REAL progress / cancel / create / preflightGet for batch | follow-up · Q-ACCESS | CONFIG_OR_ACCESS | REAL binding `AN/experiments/dispatch/real-run-admission.ts` | YES | T | QE-J06 | Run on own cell |
| 77 | F10-08 | REAL Hub / lineage reads (+ review on real provider) | follow-up · Q-ACCESS (+P) | CONFIG_OR_ACCESS | Hub/lineage scope-only (`AN/context/readers/evidence.ts:177`, `compare-lineage.ts:152`) | PARTIAL (provider half is P) | T (+P) | QE-J07/J08 real reads | Run reads on own cell; review via test adapter |
| 78 | F14-11 | Worker cancel on real runner; writes on real cell | follow-up · Q-ACCESS | CONFIG_OR_ACCESS | — | YES | T | §14.2 cancel | Run on own cell |
| 79 | F15-03 | Analysis cancel across real replicas | follow-up · Q-ACCESS | CONFIG_OR_ACCESS | Proven in-process only | YES | T | §14.2 multi-replica (only if multi-replica is in the approved deployment) | Run 2 control-api replicas on own cell, or declare single-worker qualification |
| 80 | F15-18 | Live executors B4, B6–B8 of journey B | follow-up · Q-ACCESS | CONSUMER_GAP | Executors answer `LIVE_EXECUTOR_NEEDS_CELL_*` | YES | T | Journey B live | Write the executors once the own cell answers |
| 81 | F15-67 | Journey C live halves + researcher negatives | follow-up · Q-ACCESS | CONFIG_OR_ACCESS | Manifest §3b negatives | YES | T | Journey C5/C6, §6.3 | Run on own cell |

### Outside the A2 categories (listed for completeness)

| id | class | note |
|---|---|---|
| BR-10, BR-82, BR-88, BR-95, BR-96, BR-98, BR-99, BR-102, BR-103, BR-117, BR-118; F11-06, F15-16, F15-68; residual egress rule for a real profile (BR-97) | provider-native (§2.2 exclusion) | They stay with Bobby. They do not block manual, session, source, read, analysis or experiment actions (`NATIVE_PROVIDER_NOT_CONNECTED` rule) |
| A 2.3 Draft PR URL, A 1.7 npx cache entry, optional A 6.3 / 4.2 / CA-18 | T housekeeping | thanhvuong; not gaps |

## Counts per category

| Category | PROPOSAL (43) | Q-ACCESS (9) | Follow-ups (29) | Total (81) |
|---|---|---|---|---|
| CONFIG_OR_ACCESS | 5 | 9 | 15 | **29** (28 resolvable by self-hosting; F7-16 not) |
| CONSUMER_GAP | 6 | 0 | 3 | **9** |
| PRODUCER_SAFETY_GAP | 3 | 0 | 0 | **3** (BR-14, BR-63, BR-21) |
| PRODUCER_DATA_GAP | 9 | 0 | 2 | **11** (6 of them are protected nav hooks or duplicates; see requests) |
| OPTIONAL_ENHANCEMENT | 19 | 0 | 9 | **28** |
| UNVERIFIED | 1 | 0 | 0 | **1** (BR-20) |

## thanhvuong work now (CONSUMER_GAP + CONFIG resolvable by self-hosting): 37 rows

**Consumer code (9 rows: BR-64, BR-65, BR-72, BR-80, BR-81, BR-89, F8-11, F8-12, F15-18):**

1. Pacing, status projection and the readout EXECUTION row read run status from `ResearchRunLibraryService.list(scope, { ids })` (≤ 50, scope-only) instead of a per-command `progress(user, …)`. Rows: BR-80, BR-89.
2. A bounded scope-only Hub availability poll drives "evidence ready → review". Row: BR-81.
3. Exact-reuse confirmation compares the node's JIT preflight digests with the candidate Hub `core.*_digest`, engine version and readiness. Row: BR-72.
4. Screen 04 calls the existing authenticated `setup-options` / `window-suggestions` routes from the person's session. Rows: BR-64, BR-65, F8-11, F8-12.
5. Journey B live executors B4, B6–B8. Row: F15-18.
6. Investigate BR-20 (UNVERIFIED) and record the DX. Optionally serve AN-registered source text by digest (BR-11, T half).

**Self-hosted cell config / runs (28 rows):**

| Theme | Rows |
|---|---|
| The cell itself | BR-66, BR-13 |
| Its runs | F5-12, F7-10, F8-09, F9-05, F10-08 (non-provider half), F14-11, F15-67 |
| Worker packaging (cell-local, outside protected paths) | BR-36, F6-01, BR-47, F6-09, BR-54, F7-05, BR-50, F7-01 |
| Isolation and replicas | BR-38, BR-46, F6-10, F15-03 |
| Tooling, ops, retention, load | BR-48, F6-11, BR-24, BR-107, BR-119, BR-110, BR-111 |

What the cell must have:
- Seeded identities: ADMIN, a researcher, an out-of-workspace user, and a revoked/expired actor.
- The five research flags plus `INTERNAL_PRINCIPAL_SECRET`.
- A real market snapshot.
- Seeds limited to identity and config, with no canonical rows (§6.4).

## Minimal protected-producer requests (A2 §5.2 format; only the true PRODUCER_* rows)

Superseded for sending by `UPSTREAM_REQUESTS_A2_5_2.md` (S12-P11): the same R1–R7 plus F12 and the two F10 follow-ups, in the full A2 §5.2 form, with locators re-read at the code head 45b95065 and the cell receipts. The tables below stay as the P1-B record (their AN/ locators are at adaa3b42).

Facts shared by every request:
- Full HEAD `adaa3b42fcc8f107c78241710679a827c22c183c` (code = `322f1308…`).
- Cell: none yet. The self-hosted cell is pending, and these repros are static or in-process.
- Contracts snapshot: `packages/contracts/contracts-snapshot.json`.
- The repro commands are the S11 register's tests. P1-B did not run them.

### R1 · BR-14 + BR-63 (+ BR-67 sub-item) · PRODUCER_SAFETY_GAP · reconcile lookup by command identity

| Field | Content |
|---|---|
| Protected path / operation | `RS/run-create.service.ts:89`, `:106-114`, `:532-533`; `RS/run-admission.service.ts:130`; `RS/repository.ts:1790`, `:1899-1929`, `:2353`; `POST /api/v1/research/runs` (`OA/research-run-create.openapi.json`) |
| Expected | §5.3 bullet 3. After a crash or timeout, the caller can learn the run bound to `(workspace_id, client_intent_id)`, or a typed "not bound", at any time. |
| Observed | Same identity + payload is atomic, with a single create (UNIQUE `MIG/…037…sql:114`, `MIG/…043…sql:81`, `ON CONFLICT` `:1790`). Freshness is asserted before the bind, so after the 600 s preflight TTL a retry gets 409 `RESEARCH_RUN_PREFLIGHT_STALE` and never reaches the replay. A new preflight with the same intent gets 409 `RESEARCH_IDEMPOTENCY_PAYLOAD_CONFLICT`, collapsed into `RESEARCH_RUN_CREATE_INVALID`, with no run id. |
| Repro (redacted) | `cd apps/control-api && npx vitest run test/ai-native-s11-b5.spec.ts -t "stranded"` (F8-10 row: 503 TRANSPORT_UNKNOWN, stored once, reconcile UNKNOWN after the window) |
| Refs | `AN/experiments/dispatch/reconcile.service.ts:205-222` (`LOOKUP_UNAVAILABLE_BR14`), `AN/experiments/dispatch/run-admission.port.ts:103-107` |
| Core action / test blocked | 04 reconcile after TTL (QE-J10 crash/reconnect). Dispatch itself is not blocked: double create is impossible. |
| Existing interface tried | Re-POST inside the TTL replays (works). Run Library has no intent filter (`RS/run-library.contract.ts:31-48`). Deriving `rrun_` from the private `stableId` is refused (port Q-03). |
| Minimum producer change | Either a scope- and owner-scoped `GET /api/v1/research/runs?client_intent_id=` answering `{run_id, dispatch_state}` or 404 `NOT_BOUND`, or moving the replay lookup before `assertPreflightManifestFresh` for an already-bound intent. Optionally (BR-67), keep `RESEARCH_IDEMPOTENCY_PAYLOAD_CONFLICT` in the 409 body. |
| Consumer ready | `AiNativeRunCommandLookup.byClientIntent` port and DI token `AI_NATIVE_RUN_COMMAND_LOOKUP`; only the binding changes |
| Safety now | Reconcile answers UNKNOWN with an Open Run Library link; never a re-submit with a new intent |
| Continues | Real dispatch, approval, batch and readout on the cell |

### R2 · BR-21 · PRODUCER_SAFETY_GAP (narrow) · side-effect-free stored report read

| Field | Content |
|---|---|
| Protected path / operation | `RS/report.service.ts:382-415` (`claimMissingWfo` / `materialize` / `markRepairOutcome`), `:431-444` (native profiles, no flag) |
| Expected | A read tool never writes |
| Observed | A read without a stored report may claim and materialize a repair. A config workaround is impossible because native profiles repair regardless of `FEATURE_RESEARCH_CURRENT_SOURCE`. |
| Repro (redacted) | `npx vitest run test/ai-native-s11-k2.spec.ts -t read_report` |
| Refs | `AN/gateway/side-effect-reads.ts:25-48` |
| Core action / test blocked | Agent `research.read_report` on REAL only. Hub, Search and Freeze reads are unaffected (§5.2). |
| Existing interface tried | FIXTURE reader (dev only); the person opens the Report screen |
| Minimum producer change | `readStored(scope, runId)`, returning the stored report or a typed absence without claim or materialize |
| Consumer ready | Swap the reader binding and drop the `SIDE_EFFECT_READ_TOOLS` entry |
| Safety now | Typed `REPORT_READ_HAS_SIDE_EFFECT` refusal at the gateway and in the executor |
| Continues | Every other read tool |

### R3 · BR-11 (external half) · PRODUCER_DATA_GAP · scope-only source text of a registered version

| Field | Content |
|---|---|
| Path | `RS/alpha-import.service.ts` (no text-returning operation); `OA/research-alpha-import.openapi.json` `SourceResponse` |
| Expected / observed | Expected: the server-side agent reads source text by version for one member actor. Observed: none. |
| Repro | `ai-native-s11-b1.spec.ts` contract read |
| Blocked | Agent source read on 02/03 for versions registered outside AI Native |
| Tried | AN-registered versions can be served from the AN draft revision by digest (T, to implement) |
| Minimum change | `sourceText(scope, alphaVersionId)` with bounded bytes, returning text + digest; server-only, never a browser route |
| Consumer | Worker parse path; AST/summary only to the browser |
| Safety | Typed `SOURCE_READ_NOT_PUBLISHED` |
| Continues | All AN-drafted sources |

### R4 · BR-12 + BR-74 · PRODUCER_DATA_GAP · shared occupancy read and capacity hook (§14.3)

| Field | Content |
|---|---|
| Path | `MIG/1723680000039_research-durable-scheduler.sql:61`, `RS/utility-verify-admission.service.ts`; no occupancy read in `OA/research-*.json` |
| Expected / observed | Expected: one authority counts manual and AI heavy work. Observed: AI analysis jobs are counted only by `AN/analysis/governor.service.ts`. |
| Repro | `ai-native-batch-faults.spec.ts` `it.todo` (F9-06) |
| Blocked | §14.3 aggregate accounting; UXB-T088…T092 shared rows |
| Tried | AI runs already pass research admission; static split on the own cell (interim) |
| Minimum change | Scope-only `GET research/admission/occupancy` (counts, own queue position, memory reserved), plus a hook that charges AI Native analysis reservations to the same slots |
| Consumer | AI governor fair share and backpressure (S11-C4) |
| Safety | AI-only queue position, 1 active AI run per actor |
| Continues | All analysis on the cell under the static envelope |

### R5 · BR-17 + BR-39 (F6-07) · PRODUCER_DATA_GAP · holdout-aware bounded DATASET bars

| Field | Content |
|---|---|
| Path | `RS/dataset-index.controller.ts` (metadata only); `PB/api/routes_data.py:14-21` (research-hmd snapshots deliberately opaque) |
| Expected / observed | Expected: bounded bars for dataset, symbol, timeframe and range, never inside a sealed holdout. Observed: metadata only. |
| Repro | `market.resolve_context` `source_kind DATASET` → 422 (`AN/analysis/market-context.service.ts:75`, `:81`) |
| Blocked | DATASET-bound analysis (02). VENUE real bars are unaffected. |
| Tried | Public `GET /api/v1/data/snapshots/{id}/series` serves only non-opaque families |
| Minimum change | Scope-only bounded bars read (≤ the analysis bar cap) that refuses sealed ranges, or a worker-side reader a job can name |
| Consumer | DATASET binding metadata; VENUE/FIXTURE bars |
| Safety | No synthesized bars |
| Continues | VENUE-based analysis |

### R6 · BR-51 (F7-02) · PRODUCER_DATA_GAP · bound-helper call in the restricted loader

| Field | Content |
|---|---|
| Path | `PB/workers/research_child.py:998` `_load_imported_entrypoint` (entrypoint only) |
| Expected / observed | Expected: call a declared helper with arguments and a bar slice (Study from alpha). Observed: not supported. |
| Repro | `BINDING_HELPER_NOT_SUPPORTED` rows |
| Blocked | 02 helper layers only |
| Tried | A worker-side re-implementation would be a source copy around the restricted loader (forbidden, §2.4) |
| Minimum change | Stdlib-only bound-helper call in the loader |
| Consumer | Typed absence layer |
| Safety | NOT_COMPUTED |
| Continues | All other chart layers |

### R7 · BR-09 + BR-18 + BR-86 (+ F7-16 manifest note) · PRODUCER_DATA_GAP (protected nav hooks)

| Field | Content |
|---|---|
| Paths | `RS/journey.descriptor.v5.ts` + `RS/foundation.service.ts:45` (SHA) + an append-only descriptor migration row; `apps/portal/registry/registry.json` + `links.v1.json` (0 `ai-native` hits); `apps/portal/frontend/src/research/**` run screens |
| Expected / observed | Expected: entry into `/research/quantbt/ai-native/enter?target=…&from=…` from the Journey, Feature Registry and run screens. Observed: none. |
| Repro | `s11A1.test.tsx` resolver; registry grep = 0 |
| Blocked | Final connected-UX acceptance only. Direct-route tests proceed (§5.2). |
| Tried | QuantBT subnav fallback (approved additive hunk) |
| Minimum change | One descriptor row (`requires_run false`), one registry feature entry gated by the AI Native flag, and one link per run screen with `from_ref` |
| Consumer | Allowlisted entry resolver with `Back to <origin>` |
| Safety | Reachable from AI Native's own routes |
| Continues | Everything |
| F7-16 | Ask the same reviewer for the scope-manifest approval to flip the ledger flags (non-blocking) |

S12-P30: thanhvuong took the agent-actor resolver for the alpha and atlas readers (DX-431, for Bobby's review with DX-S12-P2A-1). Progress, methodology claims and final audit stay open.
