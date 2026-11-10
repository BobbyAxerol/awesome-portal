# BACKEND_AND_OWNER_REQUESTS — A4 integrated-consumer QA

One row per request. Kinds: code · data · profile · compute · credentials/egress · scope/baseline · platform. Each row names the smallest change, the current fallback, the consumer test and the owner action; a reply is recorded under the row when it arrives. Nothing here is executed by thanhvuong before the named grant.

## R-01 · compute · disposable-cell QuantBT runs for the real_e2e lane (IQ1 / IQ5)

- Owner: Bobby (compute admission). Kind: compute envelope, not native, not production.
- Why: the assignment sets additional QuantBT runs = 0. A full `closing_run.sh --lane all` on C admits real runs on the disposable cell's `quant-worker-py` (TEST data, snapshot `2026-08-14T0847`): closing 10 on ca431a50 recorded 74 distinct `rrun_` ids across 116 receipts. 69 of the 190 real specs admit or approve a run (56 `Lane BROWSER_QUANTBT_REAL`, 8 BROWSER_DOMAIN_REAL and 1 DOMAIN_API_REAL that POST `/approvals`, 4 unannotated: qe-j03-j04-imported-probe, qe-j06-matched-batch, qe-p12-walkthrough-long-pacing, qe-w3-verify-controls); the 8 flag slots and the flag-off pair also start runs. List: `spec_classes.json` in the redacted pack.
- What runs without the grant (IQ1 now): offline lanes fast / db_worker, strict tsc, build, `--dry-run`, and `--lane real_e2e --spec-filter <121 no-compute specs>` (reads, refusals, UI, a11y, security, permissions). These create sessions / drafts / registrations on the disposable cell but no run.
- Requested envelope (bounded): candidate = C_QA of this campaign (first C `f50ffde7…`, then the frozen C_QA); workspace / actors = the four cell identities; profile = `p17.imported-signal-notional.v1` and the template `sma-regime-example@1.0.0` only (as in A4); data = cell snapshot BTCUSDT 1h / 1m windows 2026-05 → 2026-08-15; runs ≤ 90 per closing × ≤ 3 closings (IQ1 on C, IQ5 on C_QA, one rerun after a fix) = ≤ 270 runs; folds / trials as the specs fix them (Optuna trials 1, no search unless AR-1); caps: cell CPU as compose-bound, wall ≤ 4 h per closing, 0 USD, 0 native; custody = receipts under `~/.config/ai-native-cell/receipts/<sha12>/` (host-only), run rows in the disposable cell DB, torn down by `bootstrap_clean_checkout.sh` on the next closing; stop policy = first `FAIL_NO_OUTSIDE_CAUSE` is kept, no automatic retry; cleanup = cell reset.
- Consumer test: the same 190 specs with their receipts; the 69 compute specs stay NOT_RUN until the grant.
- Reply: ⟨pending⟩

## R-02 · data · sanitized receipt extracts from the source intake (IQ1 impact-reuse)

- Owner: Bobby. Needed: `FINAL_SOURCE_CLOSEOUT.json`, `frontend-result.json` (sha256 7f719b19444df9e4a65a5b4376e1181ab71ae54f1e13733fe731d7a967b45442), `typecheck-result.json`, `build-result.json`, `visual-result.json`, `responsive-result.json`, `current-api-browser-result.json`, `source-binding.json`, plus the P7 `INDEPENDENT_NATIVE_AUDIT.json` / `ALL38_USAGE_RECONCILED.json` hashes — redacted, through an approved channel (not Bobby's `/tmp`).
- Why: every REUSED row in IMPACT_AND_REUSE.md must cite the original hash and prove input equality; without the extracts the rows stay NOT_RUN or are rerun where offline.
- Fallback: rerun offline gates on C (lanes, tsc, build, 131 visual, 8×5 responsive) and mark native Q3 as REUSED-UNVERIFIED-INPUTS. The provider rows the extracts would turn into REUSED are listed in `PROVIDER_COVERAGE.md` §1. Reply: ⟨pending⟩

## R-03 · scope/baseline · review target for the new delivery (QE-T105)

- Owner: Bobby. Needed: the branch the Draft PR of `feat/ai-native/a4-integrated-acceptance-thanhvuong` targets (not `docs/research-loop-plan` by default). Fallback: PR body prepared, PR not opened; DELIVERY.md says NOT_CREATED with this reason. Reply: ⟨pending⟩

## R-04 · profile · AR-1 WFO / FULL05 profile (A4D-imported-search-admitted, A4D-mode4-mode5-admitted)

- Owner: Bobby. Needed: exact approval to activate the profile on the disposable cell plus a compute envelope for the positive branches (separate from R-01). Packet: `AR_PACKETS.md` §AR-1 (specs, admission read, branches, denominators, data, profiles to open, envelope ≤ 6 runs, claim limit). Reply: ⟨pending⟩

## R-05 · profile · AR-2 native imported profile (QE-P29C-modelled-native)

- Owner: Bobby. Needed: FULL06 vs imported-execution flag meaning confirmed, then the profile grant. Packet: `AR_PACKETS.md` §AR-2 (1 native imported run, spec third test, denominators). Reply: ⟨pending⟩

## R-06 · data · authoritative historical-window custody read-back (QE-A4C-sizing-consistency)

- Owner: Research custody. Needed: same-window pins with source / time / version to compare against the cell's values. Reply: ⟨pending⟩

## R-07 · data · authentic `LEGACY_1_0_8_METADATA` ref / population (QE-P29-legacy-tab)

- Owner: data owner. Needed: an authorized read-only legacy ref; synthetic fixtures cover layout only. Reply: ⟨pending⟩

## R-08 · scope/baseline · ANPI-P7-UI-02 decision

- Owner: Bobby. Question: the assignment §8 asks for the bounded long-picker to be landed in this campaign while P7 recorded it as Bobby-owned accepted debt. Default if no reply: land it inside `features/ai-native/**` (allowed pattern) with labelled stress fixtures 201 / 500 and record the decision as taken by the assignment text. Reply: ⟨pending⟩
- Taken (2026-11-09, contributor side, per the assignment text): landed as `screens/RegisteredVersionList.tsx` (filter · 50 at a time · one server page per click · honest count line), used by 01 `Open existing alpha` and 02 `Pick a source`; fixtures 201 (boundary) and 500 (labelled stress) in the e2e core stub (`registeredVersions`); regression `e2e/ai-native/anpi-p7-ui-02-source-picker.spec.ts` + unit `a4Ui02SourcePicker.test.tsx`. Bobby may still overrule; the slice is one commit and reverts cleanly.

## R-09 · platform · control_api_db lane refuses at C: migration order (IQ1 F-G1-03)

- Owner: Bobby (applied migrations are protected). Finding: on the lane database (`TEST_DATABASE_URL`, default `127.0.0.1:55432/portal_control`) the suite `apps/control-api/test/research-run-library-alpha-catalogue.pg.spec.ts` does not run: `Not run migration 1723680000012_z_n09-governance-workflow-legacy-compatibility is preceding already run migration 1723680000013_execution-staged-activation`. Tree C carries both files; the database ran 013 during the A4 T lanes before 012_z existed, so node-pg-migrate refuses the lower-numbered newcomer. Deterministic on that database (3805 other tests pass); baseline 404d5f0c had 0 failures in this lane. Any environment that applied 013 first (lane DB, possibly the cell DB) refuses identically.
- Smallest change (Bobby's choice): (a) renumber 012_z above the applied head, or (b) recreate the lane test database for this campaign, or (c) name it an accepted external blocker. The contributor does not touch the 55432 service or migrations.
- Fallback: lane `db_worker` recorded NEW_FAILURE with this single cause; closing on C / C_QA cannot reach `lanes=PASS` until resolved. Reply: ⟨pending⟩

## R-10 · code · two research FE suites flaky under the full fe_vitest lane (IQ1 F-G1-02)

- Owner: Bobby / research FE (`apps/portal/frontend/src/research/**` is protected). Finding: at C the full lane (1932 suites) fails `src/research/compareDetail.test.tsx` ("P24 pair picker keeps workspace…": expected 2 options, got 1) and `src/research/searchQaS06.test.tsx` ("D1 … arrows move inside": an `act(...)` warning caught by N29-FE-01 §5). In isolation on the same tree, 3 runs × 80 tests pass. Baseline failures (axe-core import in `FoldTimeline.test.tsx`, `LinkedWindowCalendar.test.tsx`) are unchanged.
- Ask: a fix or an explicit flake allowance for `lanes:fast` so a closing on C_QA is not failed by this pair. Fallback: recorded as FLAKY_UNDER_FULL_SUITE with the isolation evidence; the consumer does not retry a closing to hide it. Reply: ⟨pending⟩

## R-11 · scope/baseline · compact panes under 1024 px vs the 200 % zoom and 390 px walk-through checks (IQ2 F-G2-01)

- Owner: Bobby (the P7 compact shell, `src/features/ai-native/shell/AiNativeShell.tsx`, `nav[aria-label="Workspace panes"]`). Finding: under 1024 CSS px the shell shows one pane at a time, so the composer (Agent pane) and a header CTA (Workspace pane) are never both in the DOM. The fixture a11y check "200 % zoom at 1280" (640 × 400 CSS, scale 2) and the real `qe-w5-walkthrough-recheck` #26 (390 × 844) looked for the composer without a pane switch and failed on C (both passed on T, which had no compact shell).
- Consumer disposition (taken): the two specs now open the pane first — a local view change, no read and no write — and record it (`compact_panes: true`, "Agent pane opened"); zoom 6 / 6 PASS after, w5 to be rerun on the cell. The product is not changed.
- Question for the owner: at 200 % zoom (WCAG 1.4.10 reflow at 320 CSS px equivalent) is "composer reachable after one pane switch" the accepted design, or should the Agent pane be the default pane on screens whose primary action is Send (01, 02, 05)? Default if no reply: accepted design, recorded as such; the a11y receipt keeps the pane step visible so it is not mistaken for a one-pane layout. Reply: ⟨pending⟩

## R-12 · code · case-only file pair in `src/research` breaks case-insensitive checkouts (IQ2 F-G2-03)

- Owner: Bobby / Research FE (`apps/portal/frontend/src/research/**` is protected). Finding: `src/research/DataDeclaration.tsx` (components) and `src/research/dataDeclaration.ts` (model) differ only in case before the extension. An extension-less `import … from "./DataDeclaration"` is resolved as `./DataDeclaration.ts` first, which on a case-insensitive filesystem (macOS default) is `dataDeclaration.ts`, so `NewRun.tsx` loses six component exports: `vite build` fails (MISSING_EXPORT × 6) and `tsc` reports TS1149 "differs only in casing" (the 4-file fe_tsc baseline set, SAME_AS_BASELINE at C). Linux lanes and the server gates are unaffected.
- Smallest change: rename one side (e.g. `dataDeclaration.ts` → `dataDeclarationModel.ts`, or the components file to `DataDeclarationView.tsx`) and update the imports; or make every import of the pair extension-explicit. Consumer test: `npx tsc --noEmit -p tsconfig.json` and `vite build` on a macOS checkout; fe_tsc baseline shrinks by 4 files.
- Fallback: the Mac fixture lane stays dev-server only; production-build evidence comes from the server. Reply: ⟨pending⟩

## R-13 · code/diagnosis · `research.read_alpha` hands no registry rows on the C cell (IQ1 F-G1-05)

- Owner: codex (gateway reader S12-P30 / BR-20 as merged in C) with Bobby for the envelope. Facts at C (no-compute lane + one diagnostic turn on the live C cell, 2026-11-09T11:15Z): a fresh C cell has **no registry row for the built-in** `delta-rsi-polynomial-alpha` (`GET /api/v1/research/alphas` → total 0 before any import; `cell.sh seed` seeds identities only; `registration.service.ts:133` refuses the built-in id; the row comes with Research's run/binding path). `research.read_alpha` on the pinned built-in → `FAILED READ_NOT_READABLE`. This explains `qe-p20b-gateway-reads`, `qe-p30d-cell-counts` (0 manifest fields) and the built-in-once assertion of `a3f-new-run-registry-pages` under the 0-run envelope. Not explained: `qe-p30e-alpha-source` member test — the member registered its own alpha through AI Native, the person's `GET /research/alphas` had the row, `read_alpha` handed `registry_entries []`. REAL_BROWSER_E2E_REPORT F65 recorded these specs passing on the rebuilt T cell.
- Smallest ask: one diagnostic turn by the gateway owner on a C cell: register one alpha as `cell-researcher`, pin ALPHA, send `scenario:read_more`, read the TOOL_RESULT checkpoint (`ai_native.checkpoints`, as QE-P20B does) and say whether `registry_entries` is empty because of the merged reader (regression) or because of the envelope (no run). Recipe and the consumer's one-off spec: `A4_INTEGRATED_ACCEPTANCE` G1 findings, `a5/g4/diag-read-alpha.real-spec.ts` (not committed).
- Fallback: the three specs stay FAIL_PRECONDITION / NEEDS_DIAGNOSIS in the matrix; Bobby's integration closing with compute (R-01) decides. Reply: ⟨pending⟩

## R-14 · docs · closing from a clean checkout: the visual lane needs `apps/control-api/node_modules` inside the mount (IQ1 F-G1-06)

- Owner: codex (cell/README "Closing from a clean checkout"). Fact: `e2e/ai-native/stubs.ts` and `zodcheck.ts` import `apps/control-api/src/ai-native/preferences/preferences.contract.ts` (A4 QA-02, DX-482), which imports `zod`; `scripts/portal-web-visual.sh` runs `npm ci` for the two frontends only, inside `-v <checkout>:/repo`. A clean checkout with a symlinked control-api `node_modules` (outside the mount) fails every spec that touches the AI Native stubs with `Cannot find module 'zod'`. The consumer's harness used a hardlinked copy of the same lock's `node_modules`; the visual gate then passed 131/131.
- Smallest ask: one README line (install or copy control-api deps into the checkout before the visual lane), or extend the script's `npm ci` list (Bobby: `scripts/**` is run-only for contributors). Reply: CLOSED_BY_CONSUMER 2026-11-10 — `cell/README.md` is inside `upgrade/ai_native_loop/implementation/**` (editable, T_IN_SCOPE), so the note was written in pkt08; `scripts/portal-web-visual.sh` untouched. Owner review at merge.

## R-15 · code · BR-110 restore drill fails at C: table-only dump of `public.portal_users` vs B's guard trigger (IQ4 F-G4-01)

- Owner: codex (cell tooling `upgrade/ai_native_loop/implementation/cell/br110_drill.sh`) with Bobby (migration `1723680000153_execution-native-current-relations-custody.sql`, B-only, e8d4db696). Fact: the drill dumps `-t public.workspaces -t public.portal_users -t public.workspace_members` and restores with `--exit-on-error`; at C `portal_users` carries `native_current_authority_guard` → `public.portal_guard_native_current_authority()`, which a `-t` dump does not carry → `pg_restore: error: function … does not exist`; the drill stops before its counts/content diff. ops_fault lane 2026-11-09T11:18Z (`a5/g1/server/ops/`): br110 rc=1, the other four steps PASS (ops_check plain/--db-pause/--db-stop, leak scan none, runbook check 0/0/0).
- Smallest change: restore `public_refs.dump` through `pg_restore -L` with the TRIGGER entries filtered out (the drill target holds no authority rows to guard), or dump the guard function with the refs; then rerun the drill at C and record 73+ tables / content diff 0 again. Reply: CLOSED_BY_CONSUMER 2026-11-10 — `cell/br110_drill.sh` is editable (T_IN_SCOPE); pkt08 restores `public_refs.dump` through `pg_restore -L` without the TRIGGER entries (`public_refs_triggers_skipped=` in summary.txt). Drill rerun on a fresh C cell: rc=0, 77/77 tables, counts/facts/content diff 0, ai_native triggers 128/128 (F-G4-01). Migration 153 untouched; Bobby's integration closing re-runs the lane from a clean checkout. Owner review at merge.

## Carried upstream requests (no new number; the §9 row names the existing request)

| §9 row | Existing request | Owner | Consumer status at C |
|---|---|---|---|
| F20 | Run Library read model for a member's own alpha (REAL_BROWSER_E2E_REPORT F20; B1) | Research read model | own-alpha read delivered (DX-431, `QE-P30e-alpha-source`); the Library half stays open — locator `apps/control-api/src/research/*library*` read model, consumer assertion: a USER's own registered alpha with no run is listed once |
| F35 (Research half) | Back from the Hub keeps its hash (D5, protected `src/research/evidenceCursor.ts`) | Research | unchanged at C (file last changed 2026-11-03); AI Native wording half delivered (QE-P19C-branch-check) |
| F48 | Hub route query taking the evidence ref (`evidence_ref` names revision · lane · metric; the Hub route takes a run only) | Research routing | request unchanged; consumer test ready: 05 evidence card → Hub lands on the cited metric |
| F56 | DX-417 backend pins + `scripts/execution-n29-product-acceptance.py` re-acceptance | codex (backend tests) · Bobby (n29) | FE and backend pins hold at C (G1 lanes); n29 re-acceptance is Bobby's |
| F58 | Run Library reverse link (B1), journey cards (R6 / B2), legacy tab (BLOCKED on data, R-07) | Research producer | run and alpha reverse links delivered (DX-419); the rest unchanged |
| F71 | C6 field rows for `read_alpha` / `read_run_spec` (UPSTREAM_REQUESTS_A2_5_2 §C6) | Research contract owner via codex | wording fixes delivered (S12-130/131); reader cap kept and said; C6 open |
| F41 | native preflight facts on the command read (BACKEND request in REAL_BROWSER_E2E_REPORT F41) | AI Native BE (Bobby) | BLOCKED_ON_COMPUTE_ENVELOPE: the command read is `GET /api/v1/quantbt/ai-native/commands/{commandId}`; a command exists only after a 04 preflight/approval that admits a run; no `cmd_` id in the no-compute receipts → recorded when R-01 is granted, no client-invented facts |
