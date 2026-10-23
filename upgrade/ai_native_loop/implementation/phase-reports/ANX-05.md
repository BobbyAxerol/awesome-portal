# Phase report ANX-05 · V11 §18.1 template · S5 · Quick Probe (experiments, approval, dispatch, reconcile, screen 04)

status: PROPOSED · BASELINE_RECEIVED 7818d563 · 2026-10-23 · written by the lead from the S5-PLAN design, the S5-B1 (+B1-F1), S5-B2 (+B2-F1), S5-D1 and S5-A1 (+A1-F1) package reports, the PV9 browser round and the lead's lane facts. **Exit gate NOT_MET**: a canonical QuantBT run needs a dev cell with an ADMIN identity and the research flags (BR-66, BR-04); everything below runs against stubbed upstream services, a scripted run authority and a labelled FIXTURE runtime.

**Phase / title:**
ANX-05 · Quick Probe · experiment domain (experiment, plan revisions compiled on the user's session from upstream setup options / atlas / catalog, missing inputs and refusals verbatim, comparability, budget facts never summed), one approval per exact plan revision bound to its digest with expiry, dispatch synchronously inside the approve request (preflight → run create through the `AI_NATIVE_RUN_ADMISSION` port, REAL and FIXTURE bindings, classification by status + native code only, unknown → OUTCOME_UNKNOWN, never a retry), lease + fencing token on the command, reconcile (run id verify → command lookup unavailable BR-14 → same-intent re-POST while the preflight is fresh → UNKNOWN), retry after the retry deadline, command read with a live progress / evidence observation, agent tools `experiments.prepare` (DRAFT only) and `experiments.read`, screen 04 Verify with Budget summary and Stop agent, entries from 03 `Prepare experiment` and 02 `Quick QuantBT probe` · GUIDE11 Quick Probe / Verify sections; S5_COMMON DX-139…DX-158; lead DX-159…DX-165.

**Base / HEAD:** pushed head `39d139b6` before this sprint. `patches/s5-over-39d139b6.patch` (sha256-16 `10c56f83e77a4af5`, 71 `diff` headers, +18 640 −92) lands as 6 commits `f7f6ff6f..2296492f` from `commit_plan_s5.py` (guard over the range 78 rows PASS). HEAD after S5: recorded in `COMMIT_PLAN.md`.

**Scope:** control-api `experiments/**` (contract, compiler, compile service, store / repository / memory store, service, controller, axis, tools, expiry) and `experiments/dispatch/**` (admission port, REAL and FIXTURE bindings, classifier, dispatcher, reconcile, command read, commands controller); migration 151; additive `session.contract.ts`, `ids.ts`, `commands.ts`, `config.ts` (3 flags default off, 4 settings), `session.service.ts`, `gateway/{policy,tool-registry}.ts`, `ai-native.module.ts`, `context/manifest.ts`, `profile/exposure.service.ts`; contracts openapi (+9 operations), d.ts, snapshot, `ai-native/experiments/samples/*` (7); frontend `screens/VerifyProbe.tsx`, `state/verify.ts`, `api/experimentsClient.ts`, refusal / axes vocabularies, marked blocks in shared files, 03 and 02 entries; R2 ledger +9 rows consumed, route_count 299 → 308 (1 existing line changed, DX-165). Scope guard 71 rows PASS; protected files changed = 0.

**Lanes (server, S5 tree):**

| Lane | Result |
|---|---|
| control-api ai-native specs with the test DB | 21 files, 452 passed, 0 skipped (migrations 145–151 in order; crash windows W1–W5 on two pools; approval race; fencing CAS race; append-only guards 55000) |
| control-api build + `tsc -p tsconfig.build.json` | pass |
| contracts snapshot check | 516 tracked files match |
| analysis / preview worker suites | Ran 83 / Ran 52, OK; no `__pycache__` |
| frontend ai-native + r2Ledger | 22 files, 355 passed (twice, after A1-F2; screen 04 20/20 with the command read delayed 300 ms) |

Mac: control-api 408 passed / 44 skipped (DB), fault matrix F1–F14 PASS on the memory store (no row ever produced a second run for one intent; no PortalUser retained after a call, by field inspection), frontend 350 before A1-F2 (355 after), tsc 0 in ai-native.

**Findings fixed during the sprint:** FND-1 link_verified rule split (DX-161); expired never-sent commands kept their allowance charged (DX-160); migration 151 shared trigger read `NEW.fencing_token` on tables without it — 42703 on PostgreSQL only (DX-162); a run-link conflict during settle was reported FOUND while nothing was linked, masked on the memory store and exposed by the server crash windows (DX-163); screen 04 tests raced the command read on Node 20, and the delayed run exposed a Results row that dropped to NOT_READABLE between polls (DX-164).

**Browser evidence (PV9, stub API on 127.0.0.1:4418, headless Chrome, dist12):**
- Round 1: 124 steps, 108 PASS; 4 BUGs → A1-F2 (an expired never-sent approval was routed to the `rejected` view and told the user the run authority refused it; the lease-live 409 on reconcile read "outcome already known" while OUTCOME_UNKNOWN; the run id lacked the FIXTURE label in four places; Experiment card and Budget values truncated at every width). PASS at 1280 / 1440 / 1680 for review, running and unknown (exactly 3 automatic reconciles at 2.6 / 5.0 / 15.0 s, then manual; budget facts never summed; one live region per tab); intent and Check plan double clicks sent one POST each; quota retry only after the deadline; rejected, mismatch, flags off, non-ADMIN, Stop agent, the Details drawer, and the 03 / 02 entries PASS; polling 2 / 4 / 8 / 10 s with If-None-Match → 304. Stub zod 1 573 ok (the 3 failures are the known S4 preview bodies from PV8); S5 schemas 463 / 0; validate12 164 / 164. Regression at 1440 PASS apart from the intended S5 change on 03 `Prepare experiment`.
- Round 2 (dist13, after A1-F2): the 4 BUGs fixed — `approval expired` view with `run · not sent` and the refund wording only when Budget shows it; the lease-live 409 line held from 2.7 s to the next answer, automatic reconciles exactly 3 at 2.6 / 7.6 / 22.6 s (409 → 200 → 200) then manual; Experiment / Budget values wrap at 1280 / 1440 / 1680; `Approve & run` solid primary; cold strip only `no plan yet`. One residual: the Results run_id tooltip lacked `· FIXTURE`; the lead fixed it (the tooltip goes through `runLabel`, asserted in the FIXTURE test) and corrected a test fixture `rcl_` id that broke `^rcl_[a-z2-7]{20}$`. Stub zod 354 ok / 0 fail; console only the known catalog-v2 404s. NOT_RUN: unknown and fixture at 1280 / 1680, REAL runtime.

**Lead answers:** Q-01…Q-14 in `S5_OPEN_QUESTIONS` (Q-02 overridden: synchronous dispatch, DX-159).

**Gaps:** BR-63…BR-71 (BR-66 dev cell; BR-69 FIXTURE bodies; BR-70 cancellable run create; BR-71 human-only READY path). Follow-ups `F8_TODO.md`.

**Reuse report:** drafts / authoring module patterns (store, CAS, receipts, axis readers, flags, error filters), S3 approval interaction kind, command receipts, S4 registrations by digest, canonical `packages/contracts/fixtures/` bodies for FIXTURE, frontend shell / drawer / action rows / state notices / receipt and interaction cards / composer / chart adapter / 03 read-hook pattern; no new dependency.

**NOT_RUN:** every real setup / atlas / catalog / preflight / run create / progress / evidence call; a canonical run; real ADMIN identity; in-04 cancel (ANX-06).

**Next:** S6 = ANX-06 mini batch (plan v2).
