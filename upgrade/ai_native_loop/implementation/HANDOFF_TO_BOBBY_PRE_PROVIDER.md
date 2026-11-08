# Hand-off to Bobby before the provider (addendum V1.1-A1 §12)

status: MODULES_READY_WITH_EXTERNAL_BLOCKERS (A4 §12.2) · A4 Track T closeout summary in §0, 2026-11-06 (DX-481…485); the A3 summary of 2026-11-04 is §0.A3 (DOMAIN_READY_PROVIDER_PENDING at 404d5f0c, DX-443…480), the A2 summary §0.A2; the A2 summary of 2026-10-29 is §0.A2, amended by the P9 end-to-end rechecks (DX-337, DX-338), P10 (DX-339…347), P11 (DX-349…358), P12 (DX-359…363), P13 (DX-364…370), P14 (DX-371…374), P15 (DX-375…381), P16 (DX-382…384), P17 (DX-385…387), P19 (DX-388…391), P20 (DX-392…395), P22 (DX-396…403), P23/P24 (DX-404…409), P25/P27 (DX-410…414), P28 (DX-415…418), P29 (DX-419…426), P30 (DX-427…438) and P31 (DX-439…442) · S11 record below: MODULES_READY_WITH_EXTERNAL_BLOCKERS · written 2026-10-25 by S11-D1 (CL-08, docs only), amended by the lead after wave 4 (F1, G1), CA-23 and the push, and by S11-D3 after wave 5 (audit fixes K1, K2, K3, F2; last leftovers K4) · single entry point (A: §12.1); every row points to a file in the branch unless it says otherwise. Paths are relative to `upgrade/ai_native_loop/implementation/` (this directory, mirror of the IMPL docs) unless they start with `apps/`, `packages/` or `upgrade/`. `AN/` = `apps/control-api/src/ai-native/`, `FE/` = `apps/portal/frontend/src/features/ai-native/`, `WK/` = `apps/portal/backend/src/portal_api/ai_native/`, `A:` = the addendum `AI_NATIVE_LOOP_THANHVUONG_COMPLETE_ALL_EXCEPT_PROVIDER_ADDENDUM_V1_1_VI.md` (not in the branch, sha256-16 `eb9e6f057997d925`, kept on thanhvuong's Mac).

## 0. S12 · A4 Track T closeout summary (A4 §11, §12.2), 2026-11-06

This section is the current state and answers A4 §11's two pages: what was done, on what it was tested, how scope was resolved, where the CI / build / evidence are, what exactly is left and which step Bobby runs first. §0.A3 and §0.A2 stay as records. Status words follow A4 §12.2.

```text
1) Branch, refs, checkout, data
   remote / ref:   primus-origin/feat/ai-native/anx-00-01-thanhvuong (approved base 7818d5631e0da37563bca5715fd46d40b66ef1de = tip of docs/research-loop-plan; review 7818d563...HEAD)
   T0:             404d5f0c76e520650be3e11c61f3342eac63b71a (sent 2026-11-05 with the kit; T0_CHECKPOINT.md and ACCESS_REQUEST_A4.md AR-1…6, filed in this directory by the T_FIX delta)
   A4 round:       404d5f0c → 83bcac1fd086919446d0fc759808890ff702f03a (T_FINAL; 23 commits + the manifest commit after it, COMMIT_PLAN.md §S12-A4, full SHAs); product code 8954fd2a (last product change: the Skip to conversation bypass block), test code 5981ffa1 (the last of three spec fixes after the run set, used by the reruns), harness 383d1e22 (closing runner umask) on f5ec5d03 / 82c9b8e5 (A4-E)
   T_FIX delta:    83bcac1f → the S12-A4-33 commit (its sha is written here by the manifest commit, S12-A4-34) (DX-486; COMMIT_PLAN.md §S12-A4 rows 24–34): product code 84d0ac6a (last product change: 01's Start entries wait for the session's own drafts.create row, F91; before it c818f7b3 the Hub re-read F89, 33ae981c the PENDING mapping F88), test code ca431a50 (the F92 setup of QE-P22A-start-cold; before it c8d89c28 F91 unit, c969b788 F90, b6fd5d38 F89 unit, 98f7c628 QE-A4B-dock-05-pending)
   tested:         ca431a50b34bc8e6b0b10468b97059bc8e0c26ed — closing 10 on a clean checkout (cell/bootstrap_clean_checkout.sh → cell/closing_run.sh --lane all): fresh cell volumes, images rebuilt from this sha; later commits docs only. T_FINAL's tested ba2ec362 (closing 6) is superseded: the product tree changed after it (33ae981c, c818f7b3, 84d0ac6a), so every closing-6 receipt is invalidated (DX-486)
   T_FINAL:        83bcac1fd086919446d0fc759808890ff702f03a (this section's commit b0905e3c + the finding-row commit 83bcac1f; the manifest commit after it pins 83bcac1f as final_handoff_sha and never names itself; the receipt outside Git: tmp/ai-native-impl/a4/T_FINAL_RECEIPT.md)
   T_FIX:          the S12-A4-33 commit (its sha is written here by the manifest commit, S12-A4-34) (this section's commit; the manifest commit after it pins it as final_handoff_sha and never names itself; the receipt outside Git: tmp/ai-native-impl/a4/T_FINAL_RECEIPT.md §T_FIX — delta 83bcac1f..the S12-A4-33 commit (its sha is written here by the manifest commit, S12-A4-34), the invalidated receipts named)
   cell:           ai-native-cell on primus-research, rootless Docker, loopback 18490, PORTAL_ENV=local, AUTH_MODE=dev, TEST_ADAPTER, analysis in the separate ai-native-worker;
                   images: run_identity.json#images of the closing-10 out dir (REAL_BROWSER_E2E_REPORT.md §Images); last migration 1723680000205 (A4-D worker fences)
   engine / data:  quantbt-engine 1.1.1 + native 0.4.2, primus-historical-market-data 0.1.0rc3; bit-exact snapshot hmd:2026-08-14T0847, manifest sha256-16 1f16db3544a9fb59
   manifest:       CLOSING_MANIFEST.json (schema v2: A4 §11 source / review / runtime / qualification / handoff blocks; tools/closing_manifest.py --check passes; it does not contain its own commit's sha)
2) What A4 closed (A4 §4 QA-01…QA-10; details phase-reports/S12_A4.md §4)
   QA-01 F78:      a spec defect, not a Library defect (no READY status; QUEUED rows listed and counted); spec fixed, QE-A4A-library-ready, three unit guards
   QA-02 visual:   20 baselines re-recorded after a per-pair reading on the pinned runner (9 Portal Map for registry revision 8, 11 Research Loop cells for the AI Native entries); acceptance 131 / 131 by a normal comparison; F81 / F82 / F83 fixed
   QA-03 a11y:     one h1 (the module), one h2 per focus, pane / card h3s as landmark names (F77 closed); a Skip to conversation bypass block (F86); qe-a4b-a11y-headings on 00–06 (outline, keyboard, Escape; axe where installed)
   QA-04 F63:      dock tools on 01 / 05 follow their action rows (enabled / disabled with the row's reason); Compare / Expand follow the pinned run's evidence; qe-a4b-dock-01-05
   QA-05 sizing:   one chain template → pack → plan → run (QuantBT 1.1.1 units); a FIXED pin at another value refused; the matched plan aligns pins and says why an axis stays; QE-A4C-sizing-consistency on a real run
   QA-06 lineage:  DECISION_LINEAGE_A4.md for the 3 DECISION_RECORDED and 5 DX-400 rows (old / new requirement, core before → after, missing clause, receipt digests recomputed)
   QA-07 fence:    two-replica worker fencing with a claim-epoch ledger (migration 205), ADMIN GET ops/workers, the two-replica-fence slot; QE-A4D-two-worker-fence; Mode 4 / 5 and native imported admitted branches written, BLOCKED-with-owner (AR-1 / AR-2)
   QA-08 harness:  cell/bootstrap_clean_checkout.sh (sha + pins), lanes.sh (+ lanes_baseline.json), closing_run.sh (plan / steps / summary / run_identity / receipts), export_review_pack.sh, leak_scan.py, runbook_check.sh; run for real twice (closings 5, 6); the CI job is a proposal (ci_ai_native_real.proposed.yml)
   QA-09 PR:       COMMIT_PLAN.md §S12-A4 (full SHAs); Draft PR body for docs/research-loop-plan (tmp/ai-native-impl/a4/PR_BODY_A4.md; Vuong opens it, no gh); nothing merged anywhere
   QA-10 scope:    SCOPE_RESOLUTION_A4.md — the 15 guard FAIL rows one by one (10 frozen hi-fi / guide inputs, 4 guard files, migration 198 with its invariants and tests), the DX-298 list, the A4 manifest entries table
3) Closings (clean checkout, fresh volumes, every real spec once, first attempts kept)
   closing 5 383d1e22: 191 specs, 181 first-attempt PASS, 6 ERR_NETWORK_CHANGED retries PASS (F70), 4 FAIL_NO_OUTSIDE_CAUSE (dock wrap → reverted, F84 open; two spec defects fixed; the 03 picker → bypass block, F86); 8 slots PASS incl. the two-replica fence; flag-off pair, walk, counts PASS; BR-110 diff 0 (77 tables, 33 174 rows); ops_check ×3; leak none; runbook PASS (DX-484; out dir kept as failure history)
   closing 6 partial ba2ec362: qe-a4b-a11y-headings PASS first attempt (the bypass block on the cell; Tab alone to the composer 97 / 41 / 33 / 33 / 33 / 30 stops on a fresh cell)
   closing 6 ba2ec362: 191 specs, 183 first-attempt PASS, 2 ERR_NETWORK_CHANGED retries PASS (F70), 6 FAIL_NO_OUTSIDE_CAUSE — four spec defects (fixed after the run set: f75ac644, 98257712, 5981ffa1), one cascade, one Chromium protocol error (F87) — all 17 tests of the six files green on the rerun from the cell's export tree (2026-11-07 02:54–02:58 UTC), first attempts kept under failed_attempt_refs; run_identity status FAIL; 8 slots PASS incl. two-replica fence; flag-off pair, walk, counts PASS; BR-110 diff 0 (77 tables, 31 896 rows); ops_check ×3 PASS; leak none; runbook PASS (DX-485)
   closing 7 98f7c628: 192 specs, 191 first-attempt PASS, 0 retries, 1 FAIL_NO_OUTSIDE_CAUSE = qe-a4b-dock-05-pending (new; the pending state observed, then 600 s at run · PENDING while the run was READY: F89); every other step PASS (2026-11-07 05:34 → 08:58 UTC; receipts kept as the F89 evidence only)
   closing 8 b6fd5d38: 192 specs, 191 first-attempt PASS, 0 retries, 1 FAIL_NO_OUTSIDE_CAUSE = qe-a4b-a11y-headings on 05 (the walk raced the session snapshot: F90, a spec precondition, fixed c969b788); qe-a4b-dock-05-pending PASS (F88 / F89 closed on the cell); lanes fast FAIL on compareDetail.test.tsx only (F79), db_worker PASS; 8 slots, flag-off, walk, counts, BR-110 diff 0 (77 tables, 32 381 rows), ops_check ×3, leak none, runbook PASS (2026-11-07 15:05 → 18:29 UTC; receipts kept as the F90 evidence and failure history)
   closing 9 c969b788: 192 specs, 191 first-attempt PASS, 0 retries, 1 FAIL_NO_OUTSIDE_CAUSE = qe-p22a-start-entries on its session-bound test (01's Start entries offered from the cold-entry row 52 ms before the session snapshot answered → a draft created and not pinned, 02 never opened: F91, a product defect, fixed 84d0ac6a); qe-a4b-a11y-headings PASS (F90 closed), qe-a4b-dock-05-pending PASS; lanes fast PASS, db_worker PASS; 8 slots, flag-off, walk, counts, BR-110 diff 0 (77 tables, 32 359 rows), ops_check ×3, leak none, runbook PASS (2026-11-08 04:41 → 08:19 UTC; receipts kept as the F91 evidence and failure history)
   closing 10 pre c8d89c28 / ca431a50: qe-p22a-start-entries alone on a fresh cell — the session-bound test PASS (the F91 fix on the cell); the cold test FAIL at its registered-version precondition (F92, spec setup, fixed ca431a50); on ca431a50 PASS first attempt (27 s, both tests, 2026-11-08 08:40 → 08:44 UTC, out `~/.config/ai-native-cell/closing/ca431a50b34b-20261108T084042Z`)
   closing 10 ca431a50: 192 specs, 192 first-attempt PASS, 0 retries, 0 FAIL_NO_OUTSIDE_CAUSE; qe-p22a-start-entries PASS (25 s, F91 / F92 closed on the cell), qe-a4b-a11y-headings PASS (60 s), qe-a4b-dock-05-pending PASS (18 s); lanes fast PASS, db_worker PASS; 8 slots incl. two-replica fence, flag-off pair, walk, counts, BR-110 diff 0 (77 tables, 32 376 rows), ops_check ×3, leak none, runbook PASS; 33 steps rc=0 (2026-11-08 08:46 → 12:15 UTC; out `~/.config/ai-native-cell/closing/ca431a50b34b-20261108T084617Z`) (the T_FIX acceptance closing; run_identity status PASS)
   lanes:          closing 10 on ca431a50: fast PASS (contracts 172 suites / 1 148, control-api tsc 0, FE vitest 5 868 passed / 0 failed / 3 skipped with the 2 axe-core suites = base, FE tsc 8 = base, real-spec tsc 3 = base; SAME_AS_BASELINE on every lane, F79 did not recur), db_worker PASS (1 162 suites, 3 775 passed / 20 skipped / 1 todo, 1 330 s) (phase-reports/S12_A4.md §2); closing 6: fast FAIL on compareDetail.test.tsx P24 only (F79, passes alone), db_worker PASS 3 775 / 20 skipped / 1 todo, contracts 1 148, tsc = base
   receipts:       ~/.config/ai-native-cell/receipts/ca431a50b34b/ (mode 600, never in Git; 300 (295 PASS, 5 BLOCKED with owner: AR-1 ×2, AR-2, cell data LEGACY row, the A4-C custody read-back) receipts, sha256-16 per row in REAL_BROWSER_E2E_REPORT.md §Receipts); review pack cell/export_review_pack.sh (redacted). Kept, not the acceptance set: receipts/c969b78854d4/ (closing 9, F91 evidence), receipts/b6fd5d380064/ (closing 8, F90), receipts/98f7c628877d/ (closing 7, F89), receipts/ba2ec36261b1/ (closing 6, invalidated by the T_FIX product changes)
4) Rows (regenerated from the closing-10 receipts by the lead's regen script, never frozen)
   matrix:         232 / 236 PASS, 4 NOT_RUN (3 DECISION_RECORDED, QF-06-10 NATIVE_PROVIDER_EXCLUDED), 0 PARTIAL, 0 BLOCKED; every PASS row on a closing-10 receipt (FEATURE_ACTION_TEST_MATRIX.json; a decision is never PASS; refusal receipts never stand for an active path)
   QE-T register:  106 PASS · 1 BLOCKED (QE-T101, DX-298 — Bobby) · 1 NOT_RUN (QE-T105, the Draft PR — Vuong) of 108 (QE_T_REGISTER.md)
   core open:      0 (every core row PASS on a closing-10 receipt; no decision counted as PASS; the refusal receipts of AR-1 / AR-2 stand for no active path)
5) Scope, approvals, PR
   guard over 7818d563..HEAD (--patch, --allow-hunks): 1 784 rows, 15 FAIL = the 14 of DX-446 + migration 198, each answered in SCOPE_RESOLUTION_A4.md; every A4 path outside the AI Native patterns has one manifest entry
   (approval_ref BOBBY-2026-11-04-A4, Vuong's chat approval 2026-11-06 named in the entry; Bobby reviews at merge); no edit under .github/, scripts/**, deploy, hooks, engine / accounting / WFO, Delta, Execution trading, ai-native/bridge/**, hifi/**
   PR:             Draft, review-only, target docs/research-loop-plan (AR-6); opened by Vuong from the compare page; merge is Bobby's and is not authorized by this hand-off
6) Status: MODULES_READY_WITH_EXTERNAL_BLOCKERS (A4 §12.2)
   every QA-01…QA-10 residual is closed or carried with its owner; what is not run needs a grant or a decision only Bobby can give — AR-1 / AR-2 (Mode 4 / 5, the imported search, the native imported value branch: specs written, BLOCKED-with-owner receipts), AR-5 (the CI job; `.github` is control plane), DX-298 (QE-T101), the F84 / F85 / F86 and shell-h1 rulings, the acceptance of the re-recorded baselines and of the chat-approved manifest entries. No implementation or test inside Track T remains, so IN_SCOPE_WORK_REMAINS does not apply; DOMAIN_READY_PROVIDER_PENDING is not claimed because A4 §12.2 asks that the missing profiles be handled with the grant, not with refusal receipts, and the grants were not given
   Bobby runs first: cell/README.md "Closing from a clean checkout" (bootstrap_clean_checkout.sh <sha> → closing_run.sh --candidate-sha <sha> --lane all) on the tested sha; then the native adapter behind providerAdapterFor with the kit (PROVIDER_INTEGRATION_KIT.md §7)
```

### 0.1 Evidence entry points

| What | Where |
|---|---|
| Closing manifest v2 (pins; A4 §11 blocks; matrix / QE-T / receipt totals) | `CLOSING_MANIFEST.json` (`tools/closing_manifest.py --check`) |
| Closing 10 run (plan, steps, summary with first / retry / class, run identity, lane outputs, per-spec logs and traces) | host `~/.config/ai-native-cell/closing/ca431a50b34b-20261108T084617Z/`; kept: closing 9 `c969b78854d4-20261108T044133Z` (F91), closing 8 `b6fd5d380064-20261107T150533Z` (F90), closing 7 `98f7c628877d-20261107T053436Z` (F89), closing 6 `ba2ec36261b1-20261106T083717Z`, closing 5 `383d1e22318f-20261106T035921Z` |
| Receipts (one per test id, failed attempts under `failed_attempt_refs`), images | `REAL_BROWSER_E2E_REPORT.md` §Receipts / §Images; host `~/.config/ai-native-cell/receipts/ca431a50b34b/` |
| QE-T001…T108, matrix | `QE_T_REGISTER.md`, `FEATURE_ACTION_TEST_MATRIX.json` + `_NOTES.md` |
| Decisions DX-481…486; findings F78–F92 | `ANX-00_DECISIONS.md`; `REAL_BROWSER_E2E_REPORT.md` §Findings |
| Phase report, packet as-builts | `phase-reports/S12_A4.md`; `phase-reports/s12-asbuilt/S12_A4_{A,B,C,D,E}_ASBUILT.md` |
| Visual baselines (runs, per-pair reasons, re-recorded list, acceptance run) | `VISUAL_BASELINES_A4.md`; before / after images on the host `~/a4lanes/F_keep/` |
| Scope resolution pack, decision lineage | `SCOPE_RESOLUTION_A4.md`, `DECISION_LINEAGE_A4.md`; `scope/SCOPE_MANIFEST.yaml`, `scope/approved_hunks.json` |
| Reusable harness | `cell/README.md` "Closing from a clean checkout"; `cell/bootstrap_clean_checkout.sh`, `lanes.sh`, `closing_run.sh`, `export_review_pack.sh`; CI proposal `ci_ai_native_real.proposed.yml` (local, sent with the hand-off) |
| Commit inventory | `COMMIT_PLAN.md` §S12-A4 |

### 0.2 Reproduce

```bash
ssh primus-research
CELL=~/awesome-primus-portal/upgrade/ai_native_loop/implementation/cell
bash $CELL/bootstrap_clean_checkout.sh ba2ec36261b1b41b530ca1289fb9f0bcbccc17c5 ~/a4lanes/clean7 --remote ~/awesome-primus-portal --link-from ~/awesome-primus-portal --allow-drift --accept-link-mismatch
cd ~/a4lanes/clean7/upgrade/ai_native_loop/implementation/cell
AI_NATIVE_CELL_CHECKOUT=~/a4lanes/clean7 bash closing_run.sh --candidate-sha ba2ec36261b1b41b530ca1289fb9f0bcbccc17c5 --lane all      # or --lane real_e2e --spec-filter <regex>
bash export_review_pack.sh <out dir>                                                                          # redacted review pack
```

`--link-from` reuses the host checkout's `node_modules` (pins_check reports PASS_WITH_ACCEPTED_LINK_MISMATCH on this host); without it `npm ci` runs from the locks. Receipts land under `~/.config/ai-native-cell/receipts/<sha12>/` (mode 600); the out dir keeps every first attempt.

### 0.3 Open items after A4 (the remaining ledger; each with its owner and why it is not thanhvuong's debt)

| Item | Owner · category | Next step |
|---|---|---|
| Native provider: API, subscription, credentials, transport, serialization, cache / usage; live-model quality (QE-P) | Bobby · provider (A4 §1 Track B) | wire the native adapter behind `providerAdapterFor`; run the kit (`PROVIDER_INTEGRATION_KIT.md` §7) |
| AR-1 WFO / FULL05 profiles, AR-2 native imported profile on the cell (Mode 4 / 5, imported search, QF-05-12 value branch) | Bobby · cell grant | admit the profiles; the admitted branches (`a4d-admitted.ts`, `qe-p19d-read-readout`, `qe-p29c-modelled`) then run positive on the same specs |
| AR-3 cgroup delegation (hard CPU quota) | platform | budgets and the wall kill are measured PASS in every closing's sandbox probe; a quota needs a rootful or delegated host |
| AR-5 the `ai-native-real` CI job (`.github/workflows/ci.yml`, runner portal-ci) | Bobby · control plane | apply or adapt `ci_ai_native_real.proposed.yml` (unvalidated by actionlint; private-repo fetch needs runner auth) |
| DX-298: the 14 guard FAIL rows + migration 198 (QE-T101) | Bobby · one-time decision | `SCOPE_RESOLUTION_A4.md` §1–§3, row by row |
| A4 manifest entries and hunks on Vuong's chat approval (AP-A4-1 and §4 of the pack); the three A3 chat-approved edits | Bobby · approval at merge | confirm, or ask for a revert before the merge |
| The 20 re-recorded visual baselines | Bobby · accept | `VISUAL_BASELINES_A4.md` §3–§4; the before / after pairs on the host |
| F84 axe scrollable-region-focusable (dock tools row, chart plot) vs the guide's no-tabindex rule vs the hi-fi single-row dock | owner · ruling | choose: focusable aria-disabled tools, a ruled exception, or a layout change |
| F85 the chart plot at its 60 px minimum at 1440 × 900 (fixture lane; pre-existing) | owner · ruling | the chart's height share against the inspector rows |
| F86 the 03 inline picker's length on a busy workspace (two stops per registered version) | owner · ruling | cap, page or collapse the registered section; the keyboard is served by the bypass block meanwhile |
| The shell `h1` ownership (VD-V43-X-3) | Bobby · shell | AI Native draws its own visually hidden `h1` until the Portal shell owns one |
| Draft PR to `docs/research-loop-plan` (QE-T105) | Vuong · process | open from the compare page; body `tmp/ai-native-impl/a4/PR_BODY_A4.md` |
| axe on the cell host | platform · tooling | install `@axe-core/playwright` on the lane host so the axe half of `qe-a4b-a11y-headings` runs there (the Mac unit a11y tests carry axe) |

## 0.A3 S12 · A3 final closeout summary (A3 §18.4), 2026-11-04 — superseded by §0 (A4) for the current state

This section supersedes §0-A2 and §1 for the current state; §0-A2 (now §0.A2 below) and §1–§11 stay as the A2 and S11 records. Status words follow A2 §16.4 and A3 §18.2–18.3. Bobby's A3 (2026-11-03) moved every non-provider backend and frontend item to thanhvuong; this is the result after three closings on fresh cell volumes.

```text
1) Branch, refs, images, data
   remote / ref:   primus-origin/feat/ai-native/anx-00-01-thanhvuong (base 7818d5631e0da37563bca5715fd46d40b66ef1de, BR-00)
   A3 round:       9d618e51 (A2 P31) → 74e9957297d046c0155941d04f4549472cc806e0, 33 commits + df1ee610 / 64a53939 (closing-4 specs and docs) + this follow-up (COMMIT_PLAN.md §S12-A3, full SHAs)
   product code:   3c1564c8 (last code commit: 03 parity offer, previews/:id read; contracts 2645d96f/5550550f, control-api 9e65265e/edee51f5/f7865b62/3c1564c8,
                   portal-api c4b545b7/1bd60388/4a0853bc/1a25ad5b, portal 79abbaec/5186d375/f7b851a9/4fe15f87/35b882fc/3c1564c8)
   test code:      f64c14a8 (real specs, the walk spec, the burst classifier; unit, DB) + df1ee610 (two spec fixes after the run set, used by the reruns)
   docs head:      the commit that carries this section (COMMIT_PLAN.md §S12-A3 last row)
   cell:           ai-native-cell on primus-research, rootless Docker, port 18490, PORTAL_ENV=local, AUTH_MODE=dev; closing 4 = `reset_p15.sh 74e99572`
                   (teardown → export 74e99572 → build → up → activate → seed → index; fresh volumes), analysis / preview in the separate ai-native-worker,
                   TEST_ADAPTER, FEATURE_AI_NATIVE_RUN_CANCEL on; three flag slots and the adapter-off slot run alone and restored (cell/README.md "Closing flag slots")
   images:         control-api sha256:ae9ea821ca94…, portal-api / quant-worker-py sha256:d58ac4579b9e…, portal-web sha256:64547799036e…, portal-postgres sha256:cf78e76683b9…, portal-nats sha256:b83efabe3e7d… (full ids: REAL_BROWSER_E2E_REPORT.md §Images); last migration 1723680000204 (A3 adds 193, 195, 196, 198, 201, 204)
   engine / data:  quantbt-engine 1.1.1 + native 0.4.2, primus-historical-market-data 0.1.0rc3; bit-exact snapshot hmd:2026-08-14T0847, manifest sha256-16 1f16db3544a9fb59
   closing manifest: CLOSING_MANIFEST.json (tools/closing_manifest.py --check passes on these inputs)
2) What ran for real in A3 (scripted model replaces inference only; gateway, DB, worker, QuantBT and browser are real)
   bars:           bounded research dataset bars on 01/02/03/04 charts (U-R5, A3-A: snapshot, timeframe, gaps, pan / zoom, legend, inspector, brush)
   analysis:       CANDLE analyses and counterexamples on a real snapshot in the separate worker (QE-T014/T015, W3C specs); helper preview through the
                   restricted loader (U-R6); preview with the contract pins (QF-GW-26); 02 preview / stale / range
   sources:        stored report read (U-R2), registered source text (U-R3), full history paged (C3 pages); RAG field manifest 0.6.0 (12 567 rows)
   reconcile:      past-TTL lookup by command identity (U-R1), refusal receipts (F41), one Reconcile state on 04 (DX-471), no duplicate run
   occupancy:      one compute occupancy authority for manual and AI (U-R4: `compute-occupancy.ts`, migration 201, W2A unit + DB specs; QE-T082); on the real lane QE-P15-load measures the aggregate only — a browser receipt of the shared slot is backlog (§0.3); permit resource eligibility and authority
   full verif.:    beyond p17 (A3-F): protocol / schedule / cutoff on 04/05, the experiment record, Inner frequency, return path to 05
   session:        authority binding, effective budget, logout ends the agent's readers (QE-A3E), causal cutoff, ACL negatives
   entry:          Run Library / Hub / Compare / Lineage → AI Native (B1–B4, U-R7, P29-R6: registry revision 8, Operations highlight, reverse links)
   worker:         F12: receipt retry and the terminal flush wait out a Control API restart (QE-A3W2B-F12-restart-run); F10b refusal facts typed end to end
   readiness:      C2 bounded readyz (2 s, dependency 503 kept)
   latest state:   F76 event re-reads never cancel (readAfterRead), gap recovery per session (DX-474); burst spec ≥ 202 versions with a request classifier;
                   stability_burst.sh 3 → 3 of 3 PASS at workload 202 (0 cancels, 0 invalid 304, 0 timeouts; the first set passed 2 of 3 and exposed the classifier's strong/weak ETag gap behind nginx gzip, DX-477) (on the closing-3 cell; the classifier fix is test code)
   provider:       scripted test adapter only; second scripted profile (QF-SH-32), TEST_ADAPTER egress consent Allow / revoke (QF-SH-33/34),
                   release candidates read (QF-GW-16); provider kit pipeable (`--json`, DX-464). Native provider NOT_RUN (Bobby, A3 §14.1)
3) Closings (fresh volumes each; every real spec once; BR-110 and ops_check after the specs)
   closing 1 bb8c18e2: 153 ok / 27 fail, all triaged (DX-463): two product defects (read_report cut at 8192, 03 Branch pins the child), 15 stale specs, 8 new-spec bugs
   closing 2 26b2b994: 165 ok / 22 fail (DX-470…472): four product defects (RAG manifest 0.6.0, 03 HEAD_REGISTERED detail, 04 attention Reconcile,
                       worker terminal flush) and one cell image gap (preview loader files), 10 spec bugs; BR-110 diff 0 over 76 tables / 30 138 rows; ops_check PASS ×3; leak scan none
   closing 3 1f39275e: 189 ok / 9 fail of 198 (DX-477, DX-478): none a product defect on its own path, nine spec defects or stale expectations; the parity spec exposed two
                       product defects on 03 (Test parity never offered while the chart showed the head's target; a `vt_` parity preview unreadable by id), fixed red then green;
                       BR-110 diff 0 over 76 tables / 31 654 rows; ops_check PASS ×3; leak scan none; walk 00–06 and stability_burst 3 of 3 on this cell
   closing 4 74e99572: 197 ok / 5 first attempts (3 lost to ERR_NETWORK_CHANGED and green on their one retry, the first attempt kept, F70; 2 spec defects fixed and rerun green on the same cell: `qe-p20b-nav-lane` green on its first rerun; `qe-p20b-unknown-lookup` green on its third — the first two reruns met the Q-08 race at the person's click and exposed F78 (the Run Library does not list a READY run); the failed attempts stay under the receipt's failed_attempt_refs) fail of 202 first attempts (205 runs with 3 retries) spec runs (the final closing on the fixed images; DX-479); no product defect; two spec defects (05 draws the session's first RUN pin, so the setup unpins the other runs in the same write; Q-08's automatic reconcile may answer the open lookup before the person's click, so the spec names the half not shown) fixed and rerun green on the same cell; three first attempts lost to ERR_NETWORK_CHANGED (F70) passed on their retry; BR-110 row / facts / content diff 0 over 76 tables, 32 258 rows; ops_check PASS ×3; leak scan none;
                       walk in the default and adapter-off slots PASS in both slots (default slot: 21 screens at the three viewports, the OFF half skipped as designed while a profile is admitted; adapter-off slot: 7 screens, mode NATIVE, no profile, no control locked for the provider)
   receipts:       ~/.config/ai-native-cell/receipts/74e9957297d0/ (mode 600, never in Git); 291 (one per test id, the failed attempts under each receipt's failed_attempt_refs) receipts, sha256-16 per row in REAL_BROWSER_E2E_REPORT.md §Receipts
4) Core rows (A3 §16.3: regenerated from the matrix, not frozen)
   matrix:         232 / 236 PASS, 0 PARTIAL, 0 BLOCKED, 3 decided (never counted as PASS), 1 (QF-06-10 provider capsule export, NATIVE_PROVIDER_EXCLUDED) NOT_RUN (FEATURE_ACTION_TEST_MATRIX.json, one status per row, disposition apart)
   core open:      none — 209 of 209 core rows PASS on closing-4 receipts (target 0 outside the provider). QF-05-12 is PASS on its closing-4 receipts (the typed absence rows and the modelled current-source lane: QE-P29C-modelled-absent / -retained, QE-P19D-read-readout) with one recorded
                   limitation: the Hub's own `core.native_execution` value branch needs a native imported profile the cell keeps off (owner action §0.3; DX-465's BLOCKED grade is superseded by these receipts, DX-480)
   QE-T register:  106 PASS · 1 BLOCKED (QE-T101, the DX-298 review of the 14 guard rows, Bobby) · 1 NOT_RUN (QE-T105, the Draft PR, Vuong) of 108 (QE_T_REGISTER.md); QE-T101 stays BLOCKED on the DX-298 guard review (Bobby), QE-T105 is the PR row (opened by Vuong after this commit)
   DX-400 rows:    the five decided rows were reopened and implemented or proved equivalent (A3-I, DX-455); DECISION_RECORDED is not PASS anywhere
5) Activation / access
   every screen 00–06 opened in a real browser with every core flag on, as cell-admin (ADMIN), cell-researcher (USER member) and cell-outsider (non-member),
   each in its own session (QE-P13-effective-flags, QE-T003); provider OFF fails every turn typed and locks no manual action the actor already had
   (QE-A3-walk-provider-off and QE-J01-manual-delta-ai-native-OFF on 74e99572; QE-P13-provider-off is the A2 record; A3 §13); flag off → 404 without a restart, a run in flight continues (QE-J01 OFF); walk 00–06 at 1280 × 800, 1440 × 900, 1680 × 1050: PASS — 21 screens at the three viewports and 7 with the provider OFF: each renders its root inside main, never scrolls sideways, carries no NOT_BUILT control; with the provider OFF (mode NATIVE, no profile) no control is disabled for the provider reason (receipts QE-A3-walk-viewports, QE-A3-walk-provider-off; DX-477)
6) Safety / recovery
   ACL and session: other workspace cannot read (QE-T004), logout ends the readers (QE-A3E), revoke blocks SSE / late reply / tool / dispatch (QE-J09);
   causal cutoff refused through data, notes, attachments, summary, the brief and attachments injection (QE-P16, W2E); idempotency: same key / different
   payload refused, intent retained past the preflight TTL (W2A); approval: branch takes the pins as of its turn (BR-85); resources: job budgets with typed
   reasons, hard wall kill, separate worker (no network, read-only root); restarts: worker stop / kill / restart, control-api kill during finalize and
   review, runner restart, the F12 run that ends during a restart; latest state: F76 burst 3 of 3 PASS at workload 202 (0 cancels, 0 invalid 304, 0 timeouts; the first set passed 2 of 3 and exposed the classifier's strong/weak ETag gap behind nginx gzip, DX-477); BR-110 restore row / facts / content diff 0 over 76 tables, 32 258 rows
7) Scope, approvals, PR, merge
   scope guard over 7818d563...HEAD (--patch, --allow-hunks): 1 720 rows, 15 FAIL = the 14 of DX-446 (read_only / protected_shared rows, DX-298 review
   pending with Bobby) + migration 198 (an append-only INSERT into research.journey_descriptor_registry, the v5 pattern; named exception). Every A3 path
   outside AI Native has one additive_wiring manifest entry with its A3 code (approval BOBBY-2026-11-03-A3; Vuong approved each manifest batch in chat after
   the classifier stopped the lead: 2026-11-03 ×3). AP-01…04 approved by Bobby (DX-444): registry revision 8 (n29 pins it), Operations highlight,
   Research reverse links, execution.test.tsx pin. Protected semantics untouched: QuantBT engine / accounting / WFO maths, Delta kernel, Execution
   trading, ai-native/bridge/**, scripts/** (n29 only run), hifi/**. Nothing merged to dev / main; the Draft PR into dev: opened by Vuong from the compare page right after this commit (no `gh` on the hosts); body prepared in tmp/ai-native-impl/pr/PR_BODY_A3.md (local); nothing merged
8) Hand-off status: DOMAIN_READY_PROVIDER_PENDING (A3 §18.2)
   §18.2 one by one: (1) every core non-provider row implemented with positive / negative / recovery evidence on the real cell (209 / 209 core rows, no required no-op, no backend TODO); (2) real bars, analyses, indicator / helper, sources, fixed probe, full verification beyond p17 and readout / RAG on real QuantBT runs; (3) session / ACL / causal / approval / idempotency / resource / isolation / latest-state proven, no blanket exception; (4) registry 8, navigation and shared regression checked, scope reconciled (manifest entries per path, approved hunks, 15 named guard FAIL); (5) one closing manifest, matrix and registers from the same receipts, runbook, BR-110 receipts on every closing; (6) kit, test adapter with two profiles, consent path and conformance smoke ready; (7) nothing merged, no live provider. Caveats, each with an owner: QE-T101 (DX-298 review) and QE-T105 (the PR) stay open on Bobby / Vuong; J07's Modes 4 / 5 and J10's second-replica fencing are cell resources, not code (§0.3); F77 (no HTML heading on 00–06) is a UX backlog item, not a core row.
   Bobby keeps: the native third-party provider (API, subscription, credentials, transport, serialization, cache / usage) and the live-model qualification
   (the kit, rubric and test adapter are ready: AGENT_ACTION_QUALIFICATION.md, PROVIDER_INTEGRATION_KIT.md §7); the DX-298 review of the 14 guard rows;
   the UX rulings listed in §0.3; a native imported profile on the cell for QF-05-12.
```

### 0.A3.1 Evidence entry points (A3 record)

| What | Where |
|---|---|
| One closing manifest (pins, matrix / QE-T / receipt totals, core open ids, matrix digest) | `CLOSING_MANIFEST.json` (`tools/closing_manifest.py --refs … --receipts … --check`) |
| Real-lane receipts of closing 4 (one row per receipt, sha256-16), images, A2 Pass line per journey, findings, fault matrix, walk-through | `REAL_BROWSER_E2E_REPORT.md` |
| QE-T001…T108 status with evidence | `QE_T_REGISTER.md` |
| HiFi action → status → receipt, one execution status per row, disposition apart | `FEATURE_ACTION_TEST_MATRIX.json` + `_NOTES.md` |
| What A3 changed, per file / hunk, with authority, behaviour change, regression and rollback; what was not changed and why | `S12_FINAL_SCOPE_AND_IMPACT.md` |
| Decisions DX-443…480 (owner split, AP-01…04, guard rows, packets, closings, rulings, defects, the audit closure) | `ANX-00_DECISIONS.md` |
| Packet as-builts A3-A…I, W2A…W2E, W3A…W3C, W3E | `phase-reports/s12-asbuilt/S12_A3_*_ASBUILT.md` |
| A3 phase report (waves, lanes, three closings, triage, burst, walk) | `phase-reports/S12_A3.md` |
| Upstream requests with the superseded owner column (implementation moved to thanhvuong, A3 §3.2) | `UPSTREAM_REQUESTS_A2_5_2.md` (`SEND_TO_CODEX_BOBBY_S12.md` named by A3 §18.1 does not exist on the branch; the reassignment record is here and in DX-443) |
| RAG coverage of the real runtime, field manifest 0.6.0, packs | `QUANTBT_RAG_DATA_COVERAGE.md` §9, `quantbt_rag_field_manifest.json`, `tools/rag_field_inventory.py` |
| Provider kit, test adapter, scripted profiles, egress consent | `PROVIDER_INTEGRATION_KIT.md` §7, `AGENT_ACTION_QUALIFICATION.md` §2 |
| Cell runbook, flag slots, burst runner | `cell/README.md`, `cell/stability_burst.sh`, `/tmp/cellrun_a3w3.sh` on the host (the closing runner; its slot lines are in `S12_A3_W3B_ASBUILT.md` §3) |
| Real-lane specs | `apps/portal/frontend/e2e/ai-native/real/*.real-spec.ts` (config `playwright.real.config.ts`; `burst.ts` classifier; `cell.ts` receipts) |
| BR-110 drill | `BACKUP_RESTORE_DRILL_BR110.md` + the closing-4 receipt (row / facts / content diff 0 over 76 tables, 32 258 rows); closing 3: diff 0 over 76 tables / 31 654 rows |
| Lanes on the final tree (74e99572) | contracts 1 148 · control-api + test DB 3 763 passed / 20 skipped / 1 todo · portal FE 5 839 passed (2 files = base: axe-core absent) · FE tsc 8 = base · e2e strict tsc 3 = base (files unchanged since 9d618e51) · Portal py: the Mac fails the same 72 runtime-bound tests on the base and on this head |
| Host receipts outside the JSON set, closing 4: ops_check ×3 (`ops-check/74e9957297d0.txt` `2d1ccbf6cc0651f5`, `.db-pause.txt` `b1186997f43df886`, `.db-stop.txt` `8a3a8deb70de080b`), BR-110 (`br110-74e9957297d0/summary.txt` `7d97fdcc6bceaec1`), leak scan (`leak-scan/74e9957297d0.txt` `a5b65494befa9dc2`), runbook check (`2c79c3a009dbcb45`), sandbox probe (`e5d1d52e38668a94`) | `~/.config/ai-native-cell/receipts/…` on the host (mode 600); the digests are here, in `QE_T_REGISTER.md` and in `BACKUP_RESTORE_DRILL_BR110.md` |
| Independent read-only audit of this closeout against the A3 text (2026-11-04): 11 findings, each answered | DX-480; `phase-reports/S12_A3.md` §9 |
| Scope guard, manifest, approved hunks | `scope/SCOPE_MANIFEST.yaml`, `scope/approved_hunks.json`, `scope/scope_check.py` |

### 0.A3.2 Reproduce (A3 record)

```bash
ssh primus-research
bash ~/awesome-primus-portal/upgrade/ai_native_loop/implementation/cell/cell.sh export 74e9957297d046c0155941d04f4549472cc806e0
bash ~/awesome-primus-portal/upgrade/ai_native_loop/implementation/cell/cell.sh build
bash ~/awesome-primus-portal/upgrade/ai_native_loop/implementation/cell/cell.sh up
cd ~/s12cell/src/apps/portal/frontend && ln -s ~/awesome-primus-portal/apps/portal/frontend/node_modules node_modules
npx playwright test -c e2e/ai-native/real/playwright.real.config.ts            # every real spec, default slot
bash ~/awesome-primus-portal/upgrade/ai_native_loop/implementation/cell/stability_burst.sh 3   # F76 burst, three runs
```

The three flag-slot specs (`qe-w3b-egress-consent`, `qe-w3b-provider-select`, `qe-w3b-release-candidate`) need their cell setting (`cell/README.md` "Closing flag slots"). Receipts land in `~/.config/ai-native-cell/receipts/<commit12>/` (mode 600). `cell.sh export` replaces the source tree, so the `node_modules` link is made again after each export.

### 0.A3.3 Open items after A3 (A3 record; the A4 state is §0.3)

| Item | Owner · category | Next step |
|---|---|---|
| Native provider: API, subscription, credentials, transport, serialization, cache / usage; live-model quality and cost (QE-P) | Bobby · provider | wire the native adapter behind `providerAdapterFor`; run the kit (`PROVIDER_INTEGRATION_KIT.md` §7) and the conformance smoke |
| QF-05-12 modelled Hub branch `core.native_execution` | Bobby · cell / owner action | qualify and enable a native imported profile on the cell (FEATURE_RESEARCH_IMPORTED_EXECUTION, FULL05 / WFO profiles); the absence rows are accepted (DX-465) |
| The 14 scope-guard FAIL rows (DX-446), QE-T101 | Bobby · DX-298 review | review each row as listed in DX-446; none is new in A3 |
| Draft PR into dev (QE-T105) | Vuong · process | open from the compare page (no `gh` on the hosts); body in `tmp/ai-native-impl/pr/` (local) |
| UX rulings kept as discrepancies: QF-03-16 `sizing` not alignable (route params are not a probe input); dock tools on 01 and 05 (F63); walk-through #11 / #17 | owner · ruling | confirm or send the change (A3 §13.2 closes them as thanhvuong's decisions once sent) |
| Container CPU quotas (job budgets and the hard wall kill hold) | platform | a rootful or cgroup-delegated host |
| The Access layer (`AUTH_MODE=dev` on the cell) | platform · gateway | a run behind Cloudflare Access when the gateway → BFF wiring allows it |
| Modes 4 / 5 and the imported search (J07 partial): the cell keeps the WFO / FULL05 profiles PROFILE_NOT_OPENED | Bobby · cell flags | open the profiles on the cell and run A3F-full-verification-return again |
| A second worker replica's fencing token (J10 partial) | platform · resource | a second ai-native-worker replica on the cell; the token is unit-tested |
| U-R4 shared occupancy on the real lane | thanhvuong · test backlog | a browser receipt that fills the shared slot from manual and AI and reads the refusal on both sides; the code and the W2A unit + DB specs are in, QE-P15-load measures the aggregate only |
| Visual baselines (`visual.spec.ts`, the AP-02 regression owed) | Bobby · accept or regenerate | the expected diffs are listed in `phase-reports/s12-asbuilt/S12_A3_G_ASBUILT.md` §2 6b; not regenerated blind (A3 §12.3) |
| Edits beyond AP-01…04 made on Vuong's chat approval: `scripts/research-loop-v11/p09-foundation.spec.ts`, `scripts/research-p23/w1-w2-read-receipt.mjs` (Journey pin 5 → 6), the n29 pack under `services/portal-execution-edge-rs/contracts/n29-product-acceptance-v1/` (registry revision 7 → 8 and two digests) | Bobby · approval confirmation | the manifest entries and hunks name the delegation (`approval_ref BOBBY-2026-11-03-A3`, "Vuong approved in chat"); confirm, or ask for a revert before the merge |
| F77 (no HTML heading element on 00–06, hi-fi §26.4); F69 (`workspaceRoutes.test.tsx` flake, did not recur in this round) | thanhvuong · UX / test backlog | headings per screen; keep watching the lane |

## 0.A2 S12 · A2 real E2E qualification summary (A2 §18.2), 2026-10-29 — superseded by §0 (A3)

This section supersedes §1 for the current state; §1–§11 stay as the S11 record. Status words follow A2 §16.4. Amended by the P9 end-to-end recheck (DX-337): three read-only audits (evidence, compliance, code) found overclaims in these documents and seven code defects; the code was fixed with failing-first tests, every real spec was rerun on a cell built from the fixed head, and the counts below are the corrected ones. Amended again by the second recheck (DX-338): three fresh audits found the lock still inferred from origin (fixed with an additive contract field), more PASS / MET verdicts resting on checks no receipt contains (re-graded), and owners or words that contradicted each other (made consistent); every real spec was rerun on 8d3a4586. Amended by P10 (DX-339…347): receipt evidence (A2 §16.2 fields, traces, failed attempts, shareable copies), the review retry hook, Cancel run on the cell, the F10 cause (template sizing, ours), the runtime off switch for F12, the 04 batch composer, the 05 assessment UI and chart pan / zoom / timeframe; every real spec and the BR-110 drill were rerun on 45b95065. Amended by P11 (DX-349…358): 14 new real spec files (authoring, security, verify controls, conversation and loop, layout / keyboard / walk-through), the defects they found fixed with failing-first tests, analysis / preview moved to an isolated worker container and probed, traces redacted and the cell scanned for leaks; every real spec, the BR-110 drill (now with a content diff) and the probes ran on d1113d4a. Amended by P12 (DX-359…363): six new real spec files (worker limits, concurrent manual job, retrieval of prior evidence, long source and pacing, runner restart, question expiry), a DB defect they found (no staged artifact could ever become READY, migration 181) and three FE defects fixed with failing-first tests; every real spec, the BR-110 drill and the probes ran on 5efe9df5. Amended by P13 (DX-364…370): eleven new real spec files (effective flags per actor, analysis cancel, worker stop / kill, ops metrics, the 02 dock, provider OFF, and the p13a / p13b / p13c rows: gateway refusals, packs, checkpoints, cross-user reads, EXPIRED validation, binding = approved manifest, Split / Search / Freeze, comparability, idempotency conflict, diagnose, run reads, evidence cache), the hard wall kill in the worker's transport loop, the BR-110 step 4.4 read check, retention / ACL / readiness checks, and three FE defects fixed with failing-first tests; every real spec, the drill and the probes ran on a4d0f0fc; the readiness answer of control-api on a stopped or stalled database is a codex item (Backend request C2). Amended by P14 (DX-371…374): three AI Native backend defects fixed with failing-first tests (a worker result is admitted only when it is the job's, artifact directories 0700, a checkpoint reads its carried records again), the `read_history` scripted scenario, six new real spec files (worker result, finalize crash, history paging, checkpoint records, manual OFF / ON smoke) and the review-recovery checks in J05; the first closing run on 9c4d2dcd over three days of cell volumes found New Run listing only the first registry page (built-in alpha missing past 200 versions; Research frontend, read-only here: request C3); the closing run is on fresh volumes of the cell built from 9e9b66fc (product code = 9c4d2dcd). Amended by P15 (DX-375…381): the load lane ran for the first time inside an envelope approved under Vuong's delegation (yours to withdraw, `cell/README.md`); it found and P15 fixed a race on PostgreSQL (two approvals of one actor both dispatched, F28); eight new real spec files (gateway lanes, report read-only, dispatch 5xx, field manifest, additive fields, load, quality / cost, dataset metadata); the closing run is on fresh volumes of the cell built from f73fdb09, every spec run PASS on its first run.

```text
1) Branch tested
   remote / ref:   primus-origin/feat/ai-native/anx-00-01-thanhvuong (base 7818d5631e0da37563bca5715fd46d40b66ef1de, BR-00)
   code head:      6f305579860456161c0745c9e6de17281622f01e (P31); later commits:
                   one spec, rerun on these images, comments, and docs
   docs head:      the commit that carries this section (full SHAs of every S12 commit in COMMIT_PLAN.md §S12)
   cell:           ai-native-cell on primus-research, rootless Docker, port 18490, PORTAL_ENV=local, AUTH_MODE=dev (the Cloudflare
                   Access layer is not exercised), built by `cell.sh teardown → export 6f305579 → build → up → activate → seed → index` (fresh volumes, DX-374), `cell.sh flag FEATURE_AI_NATIVE_RUN_CANCEL true`,
                   `cell.sh worker separate` (analysis / preview in the isolated ai-native-worker, DX-357)
   images:         control-api sha256:c5d40853e3dd…, portal-api / quant-worker-py sha256:650a1249f3c6…, portal-web sha256:6a5bcf843c93… (full ids in REAL_BROWSER_E2E_REPORT.md); last migration 1723680000181
   engine / data:  quant-worker-py quantbt-engine 1.1.1 + native 0.4.2 (constraints/portal.txt); bit-exact historical-data snapshot,
                   manifest sha256-16 1f16db3544a9fb59
2) QuantBT Backtest: in code and at runtime
   QR-CODE / QR-CONTRACT: static inventory refreshed at 45b95065 (QUANTBT_E2E_READINESS.md Part I, B9 / B10 added); producer paths
   byte-identical to the base on 6f305579
   QR-CELL / QR-MANUAL / QR-AI: measured on the cell (Part 0). The manual Delta path runs end to end (ADMIN only); QR-MANUAL is
   NOT_RUN for ACL, limits, navigation, diagnostics and compare. QR-AI is PASS in five groups and partial elsewhere: market bars
   are absent (R5: fixture / venue candles off, datasets metadata only), shared limits have no shared capacity read (R4),
   reconcile and entry hooks are protected (R1, R7), and two gateway reads answer FAILED READ_UNAVAILABLE (search, release
   candidate on 1-trial p17 runs)
3) Canonical runs (all on the research authority, binding verified by the API, never FIXTURE)
   runs:           every run of the closing pass is in its receipt's canonical_run_refs (`REAL_BROWSER_E2E_REPORT.md` §Receipts lists them on `6f305579`)
   correlation:    receipts carry the network log, command and request ids, run ids, persistence and expected-source refs, the
                   cell's data snapshot and engine release, a trace per attempt and the failed attempts (DX-340). Not recorded: a
                   joined request → domain → DB → engine trace, per-run params / lane / revision, the J06 batch-node run ids. Every
                   positive QuantBT run was made by ADMIN (run creation needs ADMIN; non-ADMIN stays refused, DX-339)
4) 00–06 core activation
   every screen opened in a real browser with every core flag on; FEATURE_AI_NATIVE_RUN_CANCEL is on in the dev cell only
   (`cell.sh flag`, DX-339; a deployment's flag stays an owner decision) (FEATURE_ACTIVATION_MATRIX.md). Positive paths are NOT
   all run: the HiFi action matrix has 198 / 236 rows at real PASS, 8 with partial real evidence, 19 blocked on the cell, 8 decided and the rest NOT_RUN; seven of
   twelve journeys meet their A2 Pass line (J03, J04, J05, J06, J09, J11, J12; REAL_BROWSER_E2E_REPORT.md "A2 Pass line per journey"). Steps sent
   through the API instead of the screen: the short validity (the UI never sends one), API fault probes labelled in each
   receipt, and setup drafts, Check, Register, probes and context pins labelled "setup (API, not under test)"
5) Agent actions
   the scripted test adapter replaces model inference only; tools, gateway, services, DB, worker and QuantBT are real
   (AGENT_ACTION_QUALIFICATION.md); since DX-337 it boots only with PORTAL_ENV=local; no fake data or backend in the real lane
   (no route.fulfill / HAR / stub; fixture runs and fixture evidence forced off on the cell). Analysis and preview run in the
   separate ai-native-worker (no network, read-only root, no capabilities, own memory / pids limits; probe PASS, QE-T077);
   job budgets enforced with typed reasons (wall, CPU, memory, output: QE-P12-worker-limits, QE-T078); the transport loop
   kills a job that ignores SIGTERM at wall + grace (worker_sandbox_probe.py part 3); a worker stopped, killed mid-job and
   restarted keeps every attempt typed (QE-P13-worker-restart); analysis cancel reaches the right attempt (QE-P13-analysis-
   cancel); provider OFF fails every turn typed and dispatches nothing (QE-P13-provider-off); gateway refusals of unknown
   tools, bad schema, injection and oversize never dispatch (QE-P13a); a worker result whose code or job digest is not the
   job's is refused WORKER_RESULT_MISMATCH and an edited artifact byte NOT_PERSISTED (QE-P14-worker-result, DX-371); a crash
   between the file move and the manifest commit is ingested once after restart (QE-P14-finalize-crash, DX-372); no AppArmor
   under rootless Docker; container CPU quotas are not driven
6) RAG / instructions / context / cache
   field coverage, runtime packs, causal admission, compaction, exposure ledger, usage invariants: unit / DB lanes (S11) and,
   on the cell, J05 / J07 reads with typed outcomes, J11 compaction (refs, receipts, exposure closure kept; branch carries
   exposure; usage counted once); a new session retrieves the prior session's decision and contradicting assessment through
   profiles.read and research.diagnose (QE-P12-retrieval, QE-T063; record ids not on the receipt, upstream C1); packs per task
   kind and per source route on real runs (QE-T065, T066), three chained checkpoints whose records carry the profile's state (QE-T069, DX-373),
   the evidence cache refuses other users (QE-T070), full history paged through the gateway (QE-T062), the causal cutoff refused
   through data, notes, attachments and summary (QE-T067, F29 fixed, limits in DX-383), a session with an UNKNOWN task reads PARTIAL
   (QE-T071, DX-384); live model quality and cost NOT_RUN (QE-P)
7) Batch
   Run the rest admits one node per click through the authority (J06; the first node reads admitted before the first click);
   approval expiry → Review remaining work → rev 2 gated by the session probe allowance; restart at approve keeps one run
   (J10); reuse declared and approved on 04 (W3); steer, pause / resume and revoke on 04 (W3); the durable background runner
   admits with the tab closed and Stop continuing holds (W3-T036), and keeps going across a control-api restart (QE-P12-runner-
   restart); a manual run beside the batch stays out of its counts (QE-P12-concurrent-manual-job); a probe deferred on pacing
   says so on 04 and waits for Retry dispatch (QE-P12-pacing-reason, DX-361); since DX-337 it backs off
   HELD / REFUSED / ACTOR_INELIGIBLE steps instead of re-stepping them every tick
8) Failures / skips / blocked: see "Open items" below; none hidden; F10's cause is ours and fixed (DX-342), F12 has a Research
   request in phase-reports/S12_P7_P8.md §6 and a thanhvuong mitigation (the runtime off switch, DX-344)
9) Protected scope / guard / PR / merge
   scope guard over 7818d563...HEAD: 1 481 rows at the docs head, 14 FAIL; the 14 FAIL are the same read_only / protected_shared rows as S11 (DX-298
   review pending); protected diff 0 beyond approved hunks; nothing merged to dev / main; the Draft PR into dev is NOT opened
   (no gh CLI on the hosts): thanhvuong opens it from the compare page; PR body: tmp/ai-native-impl/pr/PR_BODY_S12.md (local)
10) Hand-off status: IN_SCOPE_WORK_REMAINS (A2 §16.4); gates QE-0 PARTIAL (DX-298 pending), QE-1 PARTIAL,
   QE-2 PARTIAL (J03 preview / target need bars, R5), QE-3 PARTIAL, QE-4 PARTIAL, QE-5 NO
   QE_T_REGISTER.md: 90 PASS · 13 BLOCKED · 1 FAIL · 4 NOT_RUN of 108. The FAIL is QE-T103's health-dependency clause
   (control-api readiness, codex, Backend request C2). NOT_RUN rows: the action matrix (QE-T048, T106), the PR (QE-T105), the
   hand-off status (QE-T108); so the honest word is IN_SCOPE_WORK_REMAINS,
   not MODULES_READY_WITH_EXTERNAL_BLOCKERS. External blocks on top: market bars (R5), protected hooks / producers (R1, R4, R7),
   DX-298 review, consumer gap DX-339, F12, native provider (QE-P)
```

### 0.A2.1 Evidence entry points (A2 record)

| What | Where |
|---|---|
| Real-lane receipts, A2 Pass line per journey, findings F1–F35, fault matrix, walk-through | `REAL_BROWSER_E2E_REPORT.md` |
| QE-T001…T108 status with evidence | `QE_T_REGISTER.md` |
| HiFi action → test → receipt (198 / 236 real PASS, 8 partial, 19 blocked, 8 decided) | `FEATURE_ACTION_TEST_MATRIX.json` + `_NOTES.md` |
| QR layers; upstream requests in A2 §5.2 form | `QUANTBT_E2E_READINESS.md` Part 0 / I; `UPSTREAM_REQUESTS_A2_5_2.md` |
| Phase reports | `phase-reports/S12_PLAN_AND_P1.md`, `S12_P2_P4.md`, `S12_P5_P6.md`, `S12_P7_P8.md` (with the P9 rechecks), `S12_P10.md`, `S12_P11.md`, `S12_P12.md`, `S12_P13.md`, `S12_P14.md`, `S12_P15.md`, `S12_P16.md`, `S12_P17.md`, `S12_P19.md`, `S12_P20.md`, `S12_P22.md`, `S12_P23.md`, `S12_P25.md`, `S12_P28.md`, `S12_P29.md`, `S12_P30.md`, `S12_P31.md` |
| Cell runbook | `cell/README.md` (`cell.sh init / export / build / up / adapter test\|off / flag / worker local\|separate / ttl / ai-native off\|on / identity / index / status / teardown`); hygiene: `redact_trace.py`, `leak_scan.py`, `runbook_check.sh`, `worker_sandbox_probe.py`; operations: `ops_check.sh`, `retention_probe.py`, `restore_read_check.cjs` |
| Real-lane specs | `apps/portal/frontend/e2e/ai-native/real/*.real-spec.ts` (config `playwright.real.config.ts`) |
| BR-110 drill | `BACKUP_RESTORE_DRILL_BR110.md` + scripted receipt (73 tables, 29 022 rows on `6f305579` fresh volumes, row / facts / content diff 0; step 4.4: the control-api analysis repository reads the restored copy and 9 staged artifacts match their bytes on the volume) |
| Lanes on the final tree (code = `6f305579`) | `phase-reports/S12_P31.md` §4: AI Native + test DB 1 645 passed / 17 skipped / 1 todo / 0 failed · DB load 8 of 8 · full no-DB 23 failed = the base list (diff 0 at file level, no AI Native file) · contracts 1 147 · snapshot 658 · FE ai-native 1 223 · FE full 3 base files (F69 passed this time) · FE tsc only the known axe-core / Research files · vite 0 · scope guard 1 480 rows at `9605f857`, 14 FAIL |

### 0.A2.2 Reproduce (A2 record)

```bash
ssh primus-research
bash ~/awesome-primus-portal/upgrade/ai_native_loop/implementation/cell/cell.sh export <code head>
bash ~/awesome-primus-portal/upgrade/ai_native_loop/implementation/cell/cell.sh build
bash ~/awesome-primus-portal/upgrade/ai_native_loop/implementation/cell/cell.sh up
cd ~/s12cell/src/apps/portal/frontend && ln -s ~/awesome-primus-portal/apps/portal/frontend/node_modules node_modules
npx playwright test -c e2e/ai-native/real/playwright.real.config.ts
```

Receipts land in `~/.config/ai-native-cell/receipts/<commit12>/` (mode 600). `cell.sh export` replaces the source tree, so the `node_modules` link is made again after each export. J01 OFF toggles `FEATURE_AI_NATIVE` in the owner-only cell env and recreates control-api; J12 uses the runtime off switch (`cell.sh ai-native off|on`, no restart); J10 restarts control-api (dev cell only). QF-04-15 needs `cell.sh flag FEATURE_AI_NATIVE_RUN_CANCEL true`. QE-P12-interaction-expiry needs a short question card TTL: `cell.sh ttl 90000`, `cell.sh up`, the spec with `QE_INTERACTION_TTL_MS=90000`, then `cell.sh ttl 86400000` and `cell.sh up`. QE-P12-runner-restart restarts control-api itself; run it after J10. Run J03 first on a fresh cell (research import cap F5). Drain in-flight runs before an env flag toggle (F12); the runtime switch needs no drain.

### 0.A2.3 Open items (A2 record)

| Item | Owner · category | Next step |
|---|---|---|
| Market bars on the cell (CANDLE analyses, counterexamples, preview, chart; the causal cutoff refusal itself needs no bar, QE-T067) | R5 · fixture / venue candles off by cell config (owner decision; venue needs an egress grant) and dataset bars a protected producer (Bobby) | ask for a venue-candle grant or readable dataset bars (fixture bars would not meet A2 §6.4); then rerun J02 CANDLE, J03 preview, the cutoff read with bar values |
| Registry revision 8 fails pins this branch may not edit: backend tests and `scripts/execution-n29-product-acceptance.py`, plus the visual baselines (F56, DX-417) | codex · backend tests; Bobby · n29 re-acceptance | bump or loosen the pins; the FE pin in `execution.test.tsx` is done under Vuong's approval (DX-419) |
| Run Library and the journey cards have no link into AI Native; with the flag off the sidebar keeps the entry (F57, F58) | codex · B1, B2, B4; R6 | Backend request in `S12_P29.md` §7 |
| Dock tools on 01 and 05 route enabled where the hi-fi draws them disabled with a reason (F63, DX-P4A-11, DX-P4A-22) | owner · ruling | confirm the routing or restore the disabled state |
| Modes 4 / 5, walk-forward, per-fold causal | decided (DX-339): the AI Native experiment contract keeps p17; a consumer gap (A2 §4.4), not NOT_APPLICABLE | at least one admitted search / WFO protocol through manual Research with Split / Search / Freeze opened (QE-T012) |
| F12 env-flag path (a restart aborts a run in flight) | research worker owner · resilience | Research request (`S12_P7_P8.md` §6); the runtime switch (DX-344) is the no-restart path; the runbook drains before an env toggle |
| F10 follow-ups | template owner · wording; Research · a sizing note for `signal_notional` | requests in DX-342 |
| Container CPU quotas (QE-T078 PASS: job budgets and the hard wall kill) | platform (rootless quotas) | container quotas need a rootful or cgroup-delegated host |
| control-api readiness: no answer on a stalled database, the dependency name lost on a stopped one (QE-T103 FAIL, F18) | codex · platform | Backend request C2 (`UPSTREAM_REQUESTS_A2_5_2.md`); `cell/ops_check.sh --db-pause` / `--db-stop` re-checks it |
| The Run Library lists admin-workspace runs to a member whose per-run reads answer 404 (F20, the alpha half is fixed, DX-388) | BR-20 owner | Research read model |
| A failed module leaves a blank page with nothing said (F30); `QF-06-13` `pins not inherited` against BR-85 | Portal shell owner · request C5; owner ruling | a boundary in AI Native catches neither case; the label or the design moves |
| An OUTCOME_UNKNOWN past the preflight TTL holds that actor's pacing slot for good (F36, DX-393) | BR-14 owner · R1 | the gate stays, a double run is worse; until the lookup exists a stuck actor needs a database write |
| A finding opens the cited run's Hub at its head: the Hub route takes a run, not the evidence ref, so the metric is lost on the click (F48) | Research · request | QF-05-13 stays partial until the route takes it |
| A refused preflight writes no attempt row, so 04 cannot name the gate or the status (F41) | codex · Backend request | 04 drops the cell and says what it has |
| Record ids on the profiles.read / diagnose receipt (QE-T063 is PASS on revision and count) | codex · contract (upstream C1) | the optional `record_refs` field; then one Kv row on the receipt card |
| 02 dock at 1280 × 800 (P12 wrote "04" by mistake; DX-361) | thanhvuong · UX | done (DX-364): Save and Check in view at 1280 × 800, 1440 × 900 and 1680 × 1050 (QE-P13-dock-1280) |
| The Access layer (the cell runs `AUTH_MODE=dev`) | platform · gateway | a run behind Cloudflare Access when the gateway → BFF wiring allows it |
| The agent's readers run as the session owner on the account's checks, not a Portal session (DX-431); a Portal session ending does not stop a running turn (DX-436) | Bobby · review with DX-S12-P2A-1; owner · ruling | accept, or store the session on the attempt and check it each step |
| Progress, methodology claims and final audit agent readers (the rest of BR-20) | Research / BR-20 owner · request | the alpha and atlas readers are done (DX-431), the same pattern applies |
| Source text of versions registered outside AI Native (BR-11 external half, R3) | Bobby · request | versions registered here are readable through `draft.read` (DX-432) |
| Walk-through #11 (`awaiting approval` on 03) and #17 (raw metric cell) | owner · ruling, DX-436 | keep the hi-fi, or record a discrepancy |
| Walk-through: §11.4 checklist mapped (`S12_P11.md` §4, `S12_P12.md` §3, `S12_P30.md` §2); open: #8 (Check only opens 03, F63), #26 phone layout (outside the approved viewports, design request) | thanhvuong · UX | the design items |
| Research-side entry hooks into AI Native | Bobby · protected (BR-09 / BR-86) | hook proposal |
| Native provider, live model quality / cost | Bobby · QE-P | provider bridge |
| New Run lists only the first registry page; the built-in alpha disappears past 200 registered versions (F25, DX-374) | Research frontend owner (Bobby or named) · request C3 | land the C3 hunk (`registryAll`, written and tested in S12-P14, withdrawn by the scope guard) |
| The 4 NOT_RUN rows of `QE_T_REGISTER.md` (action matrix, PR, hand-off status) and the 38 NOT_RUN matrix rows (19 blocked on the cell) | thanhvuong · NOT_RUN | what is left on the cell needs bars (R5), a second profile, a protected hook, or the owner's ruling on the five rows of DX-400; the PR from the compare page |
| Additive Evidence Hub fields blank the consumer's evidence reads (F27, DX-375) | Research contract owner via codex · request C4 | optional: a passthrough reader schema or a versioned additive rule |
| CLARITY items left after P31: the rows not closed are listed in `S12_P31.md` §6 and REAL_BROWSER_E2E_REPORT.md; adapter and gateway wording is with codex (`S12_P30.md` §7) | thanhvuong · UX backlog; codex · wording | listed |
| RAG runtime counts and the ops read on the cell | thanhvuong · docs | done: `RAG_COVERAGE_REPORT.md` §10.3, `OPS_METRICS_BR108.md` |

## 1. Summary (A: §12.2)

> §1–§11 are the S11 record, kept as written. Where they say BR-66 blocks the real rows, the BR-110 drill is NOT_RUN, nothing steps without an open page, or no real QuantBT integration has run, §0 supersedes them: the cell is self-hosted, the drill ran, the durable runner exists (DB-tested), and real QuantBT runs are in `REAL_BROWSER_E2E_REPORT.md`.

```text
Handoff status: MODULES_READY_WITH_EXTERNAL_BLOCKERS (2026-10-25, CL-08 + wave 5)
                The read-only audits of b621d17e (A addendum, B docs, C code) found open
                thanhvuong-owned work; wave 5 fixed it: S11-K1 (RAG / context / profile / budget),
                S11-K2 (gateway / questions / review / journeys / dev cell), S11-K3 (provider
                boundary, bridge contract candidate, capsules, worker cleanup), S11-F2 (frontend),
                S11-K4 (last leftovers of K1 / K3 / F2). §5.3 lists every audit T item and how it closed.
                Not DOMAIN_READY_PROVIDER_PENDING: no real QuantBT integration has run
                (journey B live steps BLOCKED on BR-66; CA-12 / CA-13 / CA-14 upstream halves
                are protected-producer proposals).
Branch / approved base / full HEAD:
                primus-origin/feat/ai-native/anx-00-01-thanhvuong
                base 7818d5631e0da37563bca5715fd46d40b66ef1de (BR-00)
                S11 start 5939a3a5f654b54763207bcfa9b95c3cd8dd161c
                waves 1-4 code head cb9577f9995f7eb4d91663835aef0eed89ed5911; docs 2de007c4 (S11-20), b621d17e (S11-21)
                wave 5 code head 322f13085b1aa6bb37368382c086c061f2966936
                hand-off head 6b1173e4d9d7b2fbb5b22a23f131f5ac7d874915 (the docs commit that carries this file)
                full SHAs per commit: COMMIT_PLAN.md "S11" (`ac193076..322f1308` (code) + S11-26 docs + S11-27 record; full SHAs in `COMMIT_PLAN.md`); S11 line in START_RECEIPT.md
Build IDs:      control-api `dist` digest `463c8b99038a1c4f`, frontend `vite build` `dist` digest `bbff704b70e2906b` (sha256 over the sorted file digests, server, at `322f1308`) (control-api dist digest, vite build manifest hash, from the final server lane)
Merged to dev/main: NO (Draft PR into dev: thanhvuong opens it from the GitHub compare page because no
                `gh` CLI exists on the hosts; PR URL opened by thanhvuong from https://github.com/PrimusSparkQuant/awesome-primus-portal/compare/dev...feat/ai-native/anx-00-01-thanhvuong (no `gh` CLI on the hosts); never merge, DX-308)
AI Native FE + domain backend implemented:
                yes for screens 00-06 and every AI Native domain (§3)
RAG + instructions + context + cache implemented:
                yes: coverage registry, reasoning pipeline reachable as the read tool research.diagnose
                (K1), 5 skill packs + 1 runtime pack with digests and evals, context ledger with the
                alpha / branch block and a recorded budget authority (K1), causal admission,
                compaction, evidence cache (wired, sealed REAL reads only, TTL 120 s), open hypotheses
                and rivals on the profile (K1), usage invariants (§3.3); model-quality evals NOT_RUN (P)
Provider consumer + test adapter implemented:
                yes: validating boundary, one orchestrator, one egress verdict, revocation between
                events, capability cache with shared invalidation, content pull port, connection
                resolver token, question timeout (K2); test adapter conformance 18 / 18 PASS
                (16 PASS · test adapter, S02 and S13 PASS · fixture) on the memory stores; the same
                18 scenarios on the repository stores are a DB spec (ai-native-s11-e1.db.spec.ts,
                server lane only); live checks L1-L4 (K3); bridge contract candidate 1.1.0-proposed
                (K3, not accepted); smoke runner swaps the adapter by configuration only
QuantBT real integration executed / blocked cases:
                executed: none on a real cell.
                blocked: journey B 1 PASS / 0 FAIL / 7 BLOCKED (Q_ACCESS, BR-66); journey C live halves
                C5 / C6; real Import parse / gates / register (F7-10), real dispatch (F8-09), REAL batch
                paths (F9-05), REAL Hub and lineage reads (F10-08), real readout (F5-12), worker cancel on
                a real runner (F14-11); authority lookup / permit / reuse are proposals (BR-14, BR-75,
                BR-72/73)
Module tests and browser lanes:
                control-api AI Native server lane 1 337 passed / 17 skipped / 1 todo, vitest exit 0 (wave 4: 1 241 passed / 16 skipped / 1 todo);
                frontend lane 673 passed ×2 (wave 4: 646 x2); contracts 1 147 passed; snapshot 658
                (657 before K4); ledger 351; flag-off gated routes 98;
                journeys in process A 5 / 0 / 0, B 1 / 0 / 7, C 8 / 0 / 2 (K2); on the repositories
                ai-native-s11-g1-journeys.db.spec.ts in the server lane;
                CA-23 same-environment sheet: protected diff 0, research specs 1 799 = 1 799;
                strict browser lane 139 / 139 `PASS · fixture` PASS · fixture (Mac, Q-24; 123 / 123 at wave 4, 139 / 139 on the F2 tree);
                worker stdlib unittest (Mac) analysis 98 / preview 56 / runtime 37 OK;
                per-lane CA rows in phase-reports/S11_ACCEPTANCE_CA.md (register of record, lanes never summed);
                lane receipts evidence/lanes/s11-final/ and evidence/lanes/s11-ca23/
Live provider: NOT_RUN (no receipts; bridge lane of the smoke runner NOT_RUN 22, exit 3)
Protected diff / policy changes:
                DX-298 (snapshot.py TRACKED + 6 manifest lines) awaiting Bobby's review;
                full-range guard 965 rows at cb9577f9 and 1 021 at 2de007c4 (S11-20), 14 FAIL each = the expected
                policy / immutable-input rows; 1 064 rows at the code head `322f1308` and 1 154 rows at the hand-off docs head `6b1173e4`, 14 expected FAIL each;
                every product path PASS; no protected producer edited (proposals only)
Remaining T-owned defects:
                the audit T items are closed in wave 5 (§5.3 table), the K4 leftovers F15-63...F15-66
                too; open T rows: the Draft PR URL and the npx cache entry (§5.3 "Still open")
Remaining provider-native work for Bobby:
                §5.1 (11 gaps, 3 follow-ups)
Remaining protected upstream/access dependencies, if any:
                §5.2: 43 PROPOSAL gaps + 17 follow-ups; 9 Q-ACCESS gaps + 12 follow-ups
                (F7-16 ledger flag flip needs a manifest approval, DX-313)
Run / test / smoke / rollback entry points: §6
```

Nothing above says only the provider remains: real QuantBT integration is blocked on access (BR-66) and on protected producers.

## 2. Assets (A: §12.1 table)

| Component | Where |
|---|---|
| Git / build | Refs and the DX-298 diff: `phase-reports/S11_CL01_BASELINE.md` §1–§3. Commits and lanes per wave: `phase-reports/S11_CLOSEOUT.md` (base / HEAD line, §3). Commit plans `commit_plan_s11w1.py` … `commit_plan_s11w5.py` in this directory, `COMMIT_PLAN.md` (full SHAs, `ac193076..322f1308` (code) + S11-26 docs + S11-27 record; full SHAs in `COMMIT_PLAN.md`). Scope policy `scope/SCOPE_MANIFEST.yaml` + `scope/scope_check.py` (approved hunks `scope/approved_hunks.json`). Build: control-api `npm run build`; frontend `npx vite build` (server); build IDs control-api `dist` digest `463c8b99038a1c4f`, frontend `vite build` `dist` digest `bbff704b70e2906b` (sha256 over the sorted file digests, server, at `322f1308`). Merged to `dev` / `main`: NO |
| Functional completion | §3 below; per item `INTEGRATION_GAPS.md` / `F5…F14_TODO.md` "S11 amendments" and "S11 wave 5 amendments", `F15_TODO.md` (F15-37…F15-68 for wave 5); acceptance `phase-reports/S11_ACCEPTANCE_CA.md` (CA-01…CA-24, register of record, every row amended after wave 5), `ACCEPTANCE_MATRIX.md` (UXB / VS / HF families, S11-Q1 locators merged; the CA family stays in `S11_ACCEPTANCE_CA.md`, DX-309) |
| Ownership closure | `phase-reports/S11_REMAP.md` (DX-299), `ANX-00_DECISIONS.md` (DX-299…DX-318, DX-S11-<pkg>-n with a Rollback column), open items by owner `phase-reports/ANX-09.md` §7 (generated, with implementation owner and permission needed per row) |
| Provider integration kit | `PROVIDER_INTEGRATION_KIT.md` (ports, registration point, three config modes, egress policy shape, request / event / error fixtures, callback lifecycle, content pull, capability and usage mapping, smoke runner with live checks and exit codes, NOT_RUN list); contract `PROVIDER_BRIDGE_CONTRACT_V1.md` (1.0.0-proposed) and the candidate `PROVIDER_BRIDGE_CONTRACT_V1_1_0_PROPOSED.md` (S11-K3, not accepted); fixtures `packages/contracts/ai-native/bridge/` (25, validator `tools/validate_bridge_fixtures.py`) |
| RAG / instructions / context | `QUANTBT_RAG_DATA_COVERAGE.md` + `quantbt_rag_field_manifest.json` (mapping 0.4.0), `RAG_COVERAGE_REPORT.md` (generator `tools/gen_coverage_report.py`, regenerated after K2), `CONTEXT_AND_CACHE_POLICY.md` (context ledger, alpha / branch block, budget authority, causal admission, compaction, caches, `research.diagnose`, lexical retention runbook §7), evals `packages/contracts/ai-native/evals/` (`diagnostic-retrieval.v1.json`, `pack-evals.v1.json`, `rag-coverage.v1.json`, `packs-manifest.v1.json`), packs `AN/context/packs/**`, `COST_AND_RAG_BENCHMARK.md` (S8) |
| Runtime / dev | `DEV_CELL_MANIFEST.md` (services, ports, health, flags, settings, ADMIN and researcher identities, negative rows, smoke verdicts), `apps/control-api/test/ai-native-journeys/dev-cell.manifest.json` + `dev-cell-smoke.mjs`, `JOURNEYS_REPORT.md`, worker runtime and sandbox bounds `WK/README.md` "Worker runtime (S11-B3)" + `WK/ai_native_runtime/config/sandbox.json`, `ACCEPTANCE_AND_RUNBOOK.md` §1–§3 (prerequisites, flags, settings, enable order; S11 state), `RUNTIME_INVENTORY.md`. No secret in the repository: provider credentials, connection handles and the egress policy are configuration Bobby supplies (kit §3) |
| Evidence | Test commands §6; lane results `phase-reports/S11_CLOSEOUT.md` §3; server-lane receipts with skip / todo titles and environment `evidence/lanes/s11-final/`, CA-23 receipts `evidence/lanes/s11-ca23/`; browser receipts `evidence/browser/` (S9, S10, S11 wave-4 run `s11-final/` with its build helper); fixture vs real: every PASS in S11 is `PASS · fixture`, `PASS · test adapter`, a Mac worker run or the server test DB; no canonical QuantBT run, no real provider (§8); benchmark environment `COST_AND_RAG_BENCHMARK.md`; per-package as-built notes with lead audits `phase-reports/s11-asbuilt/` |
| Operations | Flags, settings and rollback order `ACCEPTANCE_AND_RUNBOOK.md` §2, §4 + §7 below; stop / recovery incident cards `ACCEPTANCE_AND_RUNBOOK.md` §6 (question expired, report read refused, smoke exit 3 added); backup / restore `BACKUP_RESTORE_DRILL_BR110.md` (drill NOT_RUN, counts recounted at migration 170); metrics `OPS_METRICS_BR108.md` + ADMIN-only `GET /api/v1/quantbt/ai-native/ops/metrics`; retention runbooks (lexical builds `CONTEXT_AND_CACHE_POLICY.md` §7, staging cleanup `WK/README.md`); rollback never deletes canonical runs (down sections retain data) |
| Remaining work | §5.1 provider-native, §5.2 protected upstream / access, §5.3 T-owned, each listed apart |

## 3. What is implemented and tested (module view)

Labels follow A: §10.1; the per-item receipts are in the S11 amendments. Every screen action below is published as a server affordance with a typed reason and re-checked at the execution path (DX-304).

### 3.1 Screens 00–06 (`FE/**`)

- **00 Loop map:** `Discuss a run` opens 05 cold entry; step strip session-aware.
- **01 Start research:** draft controls open 02; `+ Actions` rows each read their server action (S11-F2; before it eight of nine rows were a client table, audit C M2); one `Indicators, helpers and alphas` dialog; `Edit brief` saves an append-only brief revision against the revision read (F15-25, F1).
- **02 Write:** cold-entry `Import source` (BR-49), declared version (BR-59), Path B draft from an analysis (BR-115), send kinds from server affordances (BR-114), evaluation scope banner + retrospective switch with reason (BR-112), queued previews (F7-09), truncation note (F14-01), plot body at 1280 (F7-21), analysis cancel (S10); effort level row from `axes.effort_level` with typed absence (F15-27, F1); a question card past its TTL reads `Expired · no answer in time` with no reply control (S11-K2); the per-card `Find counterexamples` reads a per-analysis affordance on the analysis read (S11-K4; it enabled locally before).
- **03 Refine:** Inputs provenance and required pins (BR-60, no default invented), latest Check after reload (BR-61), Problems lines from the AI Native parse (F7-18 AI side), one Check module shared with 06; `Find counterexamples` from the server action `analysis.find_counterexamples` and `Send to full verification` = `navigation.resolve` → `new_run` once a version is registered (S11-F2; both were hard-coded absent, audit A 3.4).
- **04 Verify:** person-only plan inputs → READY (BR-71), batch window sets, contract pins, consented continuation START / STOP, stranded intent state and manual reconcile (F8-10), run-status projection row (F14-05), recover default node (F9-07); e2e of plan inputs → READY → continuation on the strict lane (F15-24, F1). The continuation is page-driven: each step is sent by the open 04 page of the approving person; closing the page stops stepping and the consent stays ACTIVE (audit A 6.17; a server loop needs BR-64 / BR-75). Counts the server does not publish read "count not published", never "0 runs" (S11-F2, audit A 3.9).
- **05 Read results:** evidence axis and lane from receipts (BR-34 T half), one Replay (F5-21), chart from the MARKET pin, Indicators / Plots / Source / Expand table (F5-22), Retry review and prepare (F5-27), units shown only when published (F5-18 / F5-19); `Compare with baseline` reads five comparability facts, values NOT_COMPUTED (F15-26, F1).
- **06 Next version:** branches (BR-85), capsule list / server selection / import with redaction receipt (BR-116, BR-83), Check from 06 (F10-05; the row reads `NOT_READABLE` / reading / `NOT_RUN · no check on these bytes`, S11-F2), usage totals by capability (BR-101); 06 keyed by session so a branch never keeps the parent's cursor (S11-F2); 06 capsule list / import e2e on the strict lane (F15-24, F1).
- **Cross-cutting:** required no-op sweep; the COUNTS_TITLE that blamed the backend is reworded and a copy sweep found no other wave / backend / codex blame in shipped strings (S11-F2, audit A 3.10: the earlier claim here was wrong); entry resolver `/research/quantbt/ai-native/enter` with return context; provider-absent / incompatible states; Q-23 contrast inside AI Native; focus trap and Esc on the four S11 dialogs (S11-F2, CA-23); flag-off pages (04 hook-order bug fixed).

### 3.2 Domain backend (`AN/**`, migrations 159–164, 166, 167, 169, 170)

Drafts / authoring (static contract parse, contract read, latest validation, ANALYSIS origin, cold entry) · gateway (one gate on every attempt path incl. retry reuse and v0, task kinds, flags, membership revocation, replay before flag refusal, config-aware catalog, side-effect reads refused where the REAL report reader is bound, K2) · questions (TTL `AI_NATIVE_INTERACTION_TTL_MS`, sweep on the turn-worker tick and on reply, EXPIRED with its task STOPPED, migration 169, K2) · worker runtime (file staging transport, durable cancel, run-status projection, preview SSE, sandbox profiles, package check, staging cleanup that deletes only acked attempts, K3; analysis worker 0.1.1, K1) · memory (causal cutoff refusal, evaluation scopes, research branches with the checked turn settled, capsule list / selection / import with run checks in a read unit and ownership before egress, usage totals; open hypotheses and rivals on the profile, K1) · experiments (human-only READY, consented continuation, stranded sweep, membership stop, counterexample action, F2) · readers (evidence axis from receipts, public-shape checks, consumer fixtures with provenance, AI-side fair share) · provider (send actions disabled while no egress policy is configured, invalidation key `count:max(id)`, K3) · operations (metrics registry + ADMIN read, committed-write counter, dev-cell manifest / smoke with a researcher identity and negative rows, in-process boots and journeys) · DB guards tightened on branches, scopes and invalidations (migration 170, K3).

### 3.3 RAG, instructions, context, cache (A: §4)

Coverage measured three ways from code (`AN/context/rag-coverage.ts`, 12 groups, every read operation has a tool or a typed state; the report detail read is `PROTECTED_PRODUCER`, BR-21); reasoning pipeline with comparability axes (`AN/context/reasoning.ts`, cases DR-01…05) reachable as the read tool `research.diagnose` for ANALYSIS / EXPERIMENT / REVIEW (S11-K1, R1; named with when-to-use guidance by `skill:structured_retrieval:1.1.0`, S11-K4); 5 skill packs + `builtin_delta_rsi_v1` runtime pack with version, digest, changelog and eval refs, verified at load (`AN/context/packs/**`), prompt-injection negatives; context ledger on every plan (trust, scope, cutoff, inclusion, tokens, exclusions, budget 32 000 reported, never silently truncating) with the alpha / branch block `alpha_context:v1` (brief, approved core, accepted decisions, hypotheses, branch, scope; S11-K1, R3) and `budget_ref` `budget:v1:<16 hex>` naming the recorded authority (S11-K1, A 5.3); alpha-switch and user isolation, causal admission for 5 item kinds, attachments / notes as refs under the cutoff; compaction inherited by branches; evidence cache on sealed REAL reads (membership re-check, revision + full-Hub ETag, TTL 120 s, causal reads live; S11-K1 C-L8); open hypotheses and rivals projected from stored assessments (S11-K1, R2); usage dedupe on `(request, usage_revision)` with a property test, UNKNOWN never 0. Quality with a real model: NOT_RUN (A: §10.3, F15-16, F15-68).

### 3.4 Provider consumer (A: §5)

`PROVIDER_INTEGRATION_KIT.md` §1–§7. Conformance scenarios S01…S15 + O1…O3 through `ProviderTestAdapter` → `ValidatingBridge` → real gateway and services on the memory stores; S13 now also proves the positive `reviews.submit` branch (S11-K2, `PASS · fixture` readiness double); since S11-E1 the same scenarios also run on the repository stores in `ai-native-s11-e1.db.spec.ts` (server lane only, skipped on the Mac). Smoke runner `node dist/ai-native/provider/conformance/smoke.cli.js`: test adapter lane PASS 18 · FAIL 0 · NOT_RUN 0 (22 with the S11-K3 live checks); bridge lane NOT_RUN 22, exit 3, until Bobby's module exists. Bridge contract candidate `1.1.0-proposed` with changelog, compatibility report, five fixtures and validator rows (S11-K3, PB-K3-1).

## 4. Ownership closure

- CL-01 re-homed 79 gaps and 67 follow-ups (DX-299). After S11 waves 1–5 (`tools/gen_open_items.py --check`): gaps 120 rows, 57 closed, 63 open (P 11, PROPOSAL 43, Q-ACCESS 9, DECISION 0, T 0); follow-ups 32 open (P 3, PROPOSAL 17, Q-ACCESS 12, T 0; S11-K4 closed F15-63…F15-66); S11 closed 19 gaps and 73 follow-ups by CL-08, and wave 5 recorded 30 closed rows (F15-37…F15-66).
- Every former B_CONTRACT row is closed by T code (BR-49, BR-59, BR-60, BR-61, BR-112, BR-113, BR-114, BR-115, BR-116); every former DECISION row is closed or re-homed (BR-71, BR-76, BR-83, BR-85, BR-97, BR-101 closed; BR-109 DECIDED by A: §8 Q-24; BR-111 → Q-ACCESS by A: §8 Q-18). No AI Native artefact is codex-owned: BR-118 and the bridge candidate are P (Bobby), `BR-85_BRANCH_PROPOSAL.md` is marked SUPERSEDED by S11-B4.
- Decisions taken without asking (A: §8): `S11_CL01_BASELINE.md` §5; S11 decisions DX-299…DX-318 and 156 package decisions in `ANX-00_DECISIONS.md` (S11 section: A1 12, B1 9, B2 6, B3 7, B4 13, B5 6, C1 9, C2 7, C3 8, C4 7, E1 10, Q1 5, F1 10, G1 8, K1 8, K2 9, K3 8, F2 8, K4 6), each with a Rollback cell.

## 5. Remaining work, in three separate lists

Every row names its implementation owner and the permission needed (A: §7.1); request facts with the full code head `322f13085b1aa6bb37368382c086c061f2966936`, contract version and affected action / test are in `UPSTREAM_PROPOSALS.md` per block (A: §7.2).

### 5.1 Provider-native (Bobby, P)

| Id | What Bobby does | Consumer already done | Implementation owner | Permission needed |
|---|---|---|---|---|
| BR-10 | Real adapter module under `AN/bridge/provider/**` exporting `AI_NATIVE_PROVIDER_ADAPTERS`; two additive lines in `AN/ai-native.module.ts` (kit §2) | port, validating boundary, registration point, smoke runner with live checks | Bobby | provider-native change |
| BR-96 (PB-K3-1) | Accept, amend or refuse the candidate `PROVIDER_BRIDGE_CONTRACT_V1_1_0_PROPOSED.md` (its §5 checklist), bump `BRIDGE_CONTRACT_VERSION`; credential custody, connection lifecycle, CI-01…CI-15 acceptance | candidate, fixtures, validator rows, capability service, typed absences | Bobby | provider contract acceptance |
| BR-102 | First real provider, dev connection, native fixtures; run the smoke runner bridge lane and the live checks | 18 scenarios with the test adapter, L1…L4 live checks | Bobby | provider-native change |
| BR-82, BR-88, BR-98, BR-99 | Real qualification / cost / latency, native usage and cache-token mapping, pricing / quota / billing signals, what the bridge enforces from `budget_ref` | usage v2 upsert per revision, `fixtures/native_usage_*_shaped.json`, `fixtures/cache_*.json`, `budget:v1:<16 hex>` recorded authority (K1) | Bobby | provider-native change |
| BR-95 | The adapter calls the content pull port after `startTurn` (kit §5) | `AiNativeContentPullPort`, `pullContent`, refusal mapping | Bobby | provider-native change |
| BR-103 (PB-C2-2) | Optionally bind `{ provide: AI_NATIVE_CONNECTION_RESOLVER, useClass: <resolver> }` in the adapter providers | token, `"default"` fallback, invalid handle → typed absence | Bobby | none beyond the adapter registration |
| BR-117 | A bridge operation `exportCapsule(binding, manifest_ref, classes)` returning a receipt id | gates external → connection → rule → consent, typed refusal `PROVIDER_EXPORT_TRANSPORT_ABSENT` | Bobby | provider-native change |
| BR-118 (PB-C2-1) | Accept the five-row pull refusal → bridge error table, written as clause K11-03 of the candidate with `transcript_pull_refused.json` | `materializeRefusalToBridgeError`, every row `NONE_DISPATCHED` | Bobby | provider contract acceptance |
| Egress policy for a real profile (BR-97 residual) | Set `AI_NATIVE_EGRESS_POLICY` with a rule for the real `REAL_PROVIDER` profile (kit §3) | one verdict on every send path; without a rule the send actions are not offered and nothing leaves (K3) | Bobby | policy owner decision |
| F11-06, F15-16, F15-68 | Live conformance cohorts, quality and latency; model quality of packs, diagnostic retrieval, `research.diagnose` and compaction; question expiry on a real provider | harness, rubric cases and budget-config interface | Bobby | provider-native change |

### 5.2 Protected upstream and access blockers (Bobby, minimal requests)

**PROPOSAL** (AI Native consumer finished and fail-closed; the minimum producer change, with path, reproduction, safe behaviour and request facts, is in `UPSTREAM_PROPOSALS.md` unless marked *here*). Implementation owner: the producer owner (Bobby); permission needed: approval to edit the protected producer named in the row.

| Id(s) | Minimum producer change | Where |
|---|---|---|
| BR-14 / BR-63 (F8-10 AI side done) | `GET research/runs?client_intent_id=` owner-scoped, or a lookup step before admission | §5 |
| BR-75 (+ BR-64 for a server-side continuation) | optional `permit {approval_id, expires_at_utc_ms, digest}` checked in the run-create transaction | §5 |
| BR-72 / BR-73 | authority-confirmed reuse read; workspace lookup by requested-spec digest | §5 |
| BR-64 / F8-11, BR-65 / F8-12 | actor-scoped setup-options / catalog / progress entries; run-setup composition exported as a service | §5 |
| BR-67 / F8-13, BR-70 / F8-08, BR-13 | keep the native intent-conflict code; `create(…, { signal })`; admission scope beyond p17 | §5 |
| BR-20, BR-21, BR-22, BR-23, BR-57 / F7-06, BR-81, BR-87 | scope-only research reads; `readStored` (until then `research.read_report` is refused where the REAL reader is bound, K2); `WhatIfBasisSchema` export; Run Library revision / ETag; scope-only analysis digest; evidence-ready read or event; Hub read of a stated revision | §1 |
| BR-11, BR-52, BR-50 / F7-01, BR-51 / F7-02, BR-62 / F7-18 | scope-only source text; scope-only parse / gates; stdlib-only loader; bound-helper call; `span` on the analyser gate row | §1, §2 |
| BR-17 / BR-39 / F6-07 | scope-only bounded dataset bars read | §1 |
| BR-25 / F5-04, BR-69 / F8-07, BR-77 | publish the 17 NOT_PUBLISHED canonical fixtures | §1 |
| BR-12 / BR-74 (F9-06 AI side done) | scope-only occupancy / queue read and one admission charging AI reservations to the same slots | §1 |
| BR-34 / F5-30, F5-18 / F5-19 | `lane` / `revision` query on the Evidence route; `target_notional_currency` and a `unit` beside each passport / v2 value | §1 |
| BR-80 / BR-89 (P6) | scope-only native run status read or status-change event | §3 |
| BR-36 / F6-01 (P1), BR-47 / F6-09 (P2), BR-54 / F7-05 (P4), BR-37 (P5, optional) | compose service `ai-native-worker`; worker image from the source tree; templates copy in the control-api image; remote-worker ingress only if wanted | §3 |
| BR-15 (optional), BR-16 (confirm) | no V1 change needed; confirm or close (BR-113 is closed by T code, S11-C4; an optional producer zod export is only a note in `UPSTREAM_PROPOSALS.md` §1) | §1 |
| BR-09 | one journey descriptor row in `apps/control-api/src/research/foundation.service.ts` (`research.journey_descriptor_registry` row + SHA) linking `/research/quantbt/ai-native/enter?target=ai_native_loop&from=quantbt` (`requires_run false`) | §6 (S11-A1) |
| BR-18 | one feature entry in `apps/portal/registry/registry.json` + `links.v1.json`, route `/research/quantbt/ai-native`, availability from the AI Native flag | §6 (S11-A1) |
| BR-86 | one link per protected run screen (`apps/portal/frontend/src/research/` Run Library, Run Progress, Execute Replay, Evidence Hub, Alpha Import, New Run), e.g. Evidence Hub `…/enter?target=ai_native_read&from=evidence_hub&from_ref=<runId>`; 05 then shows `Back to Evidence Hub` | §6 (S11-A1) |
| BR-19 | confirm or re-home the owner labels (`claude`) of the AI Native rows in `upgrade/upgrade_frontend_plan_hifi/hifi_execution_loop/r2_ledger/capability-inventory.v1.json` (351 rows, 98 AI Native; 17 added by S11: B1 3, B4 9, B5 1, E1 1, F1 3; 351); no code depends on them | §6 (S11-A1) |
| BR-100 (PB-C2-3) | a platform logout / identity-change signal calls `AiNativeCapabilityService.invalidatePersisted(scope, "IDENTITY_CHANGED")`; today the server-detected actor mismatch and `AUTH_REVOKED` invalidate | §7 (S11-C2) |

**Q-ACCESS** (a grant, not code). Implementation owner: thanhvuong runs the item once granted; permission needed: the grant in the row.

| Id(s) | Minimal grant | Unblocks |
|---|---|---|
| BR-66 (F5-12, F7-10, F8-09, F9-05, F10-08, F14-11, F15-18, F15-67) | a dev cell: the five research flags, a dispatching portal-api / NATS / worker, an ADMIN test identity and a non-ADMIN researcher identity in the AI Native workspace, an imported alpha binding (p17); the smoke (`DEV_CELL_MANIFEST.md` §5) lists every missing row | journey B, journey C live halves, CA-12 / CA-13 / CA-14 real halves, researcher negative rows, every real QuantBT row, live executors B4 / B6–B8 |
| BR-38, BR-46 (F6-10), F15-03 | a container runtime for the worker / preview (profile P3) and replicas or a deployed worker | isolation proof (now NOT_PROVEN), real multi-replica cancel |
| BR-24, BR-107, BR-119 | owners, window values and permission to run the dry-run-by-default retention / cleanup jobs on a cell; the capsule retention value | retention enforcement (nothing is deleted today) |
| BR-110 | pg client tools and a disposable database for the drill | backup / restore proof |
| BR-111 | a resource envelope for a server load run: approved under Vuong's delegation (DX-378), yours to withdraw | test-DB load profile (run, 8 of 8) |
| BR-48 (F6-11) | pytest with the dev extras on a CI cell | the pytest worker lane (the stdlib lane stands) |
| F7-16 | approval to flip existing R2 ledger rows (`unused_capability`) beyond the append-only rule | ledger accuracy for the consumed S4 routes |

### 5.3 Remaining T-owned work (thanhvuong, not hidden)

The audits of `b621d17e` listed T items (A addendum §14, B docs, C code). Each one and how it closed:

| Audit item | What was wrong | Closed by | Implementation owner | Permission needed |
|---|---|---|---|---|
| A 7.3c (T1) | `research.read_report` READ_AUTHORIZED although the REAL reader may repair a WFO report | S11-K2: refused `REPORT_READ_HAS_SIDE_EFFECT` where the REAL reader is bound (F15-37) | thanhvuong | none |
| A 4.4 / 4.7 (T2, R1) | reasoning pipeline imported by no task path | S11-K1: read tool `research.diagnose` (F15-38) | thanhvuong | none |
| A 4.5 (T3, R2) | no open hypotheses / rivals on the profile | S11-K1: projection from assessments (F15-39) | thanhvuong | none |
| A 4.11 (T4, R3) | no alpha / branch context block | S11-K1: `alpha_context:v1` block, ledger `ALPHA_CONTEXT` (F15-40) | thanhvuong | none |
| A 5.5 (T5) | no question timeout | S11-K2: TTL, sweep, EXPIRED, migration 169 (F15-42) | thanhvuong | none |
| A 5.2 (T6) | no bridge contract candidate, CI-12 fixtures outside the bridge dir | S11-K3: candidate 1.1.0-proposed, 5 fixtures, validator rows (F15-46); acceptance stays P | thanhvuong (candidate); Bobby (acceptance) | provider contract acceptance |
| A 5.3 (T7) | constant `budget_ref` | S11-K1: `budget:v1:<16 hex>` (F15-41) | thanhvuong | none |
| A 5.9 (T8) | S13 refusal-only | S11-K2: positive review branch (F15-43) | thanhvuong | none |
| CA-22 (T9) | bridge lane S01 / S10 only; benchmark lane could not load a bridge | S11-K3: live checks L1…L4, one loader (F15-47); running them live stays P | thanhvuong | none |
| A 10.5 (T10) | journey C without proposal / retrieval; C5 / C6 blocked wholesale | S11-K2: C4P, C4R, C5F, C6F (F15-44) | thanhvuong | none |
| A 3.4 (T11) | 03 `Find counterexamples` / `Send to full verification` hard-coded absent | S11-F2: server action + `navigation.resolve` (F15-48) | thanhvuong | none |
| A 3.9 (T12) | `?? 0` printed as "0 runs" | S11-F2: "count not published" (F15-49) | thanhvuong | none |
| A 3.10 (T13) | COUNTS_TITLE blamed the backend | S11-F2: reworded, copy sweep (F15-50) | thanhvuong | none |
| K1 / K3 / F2 leftovers | worker 0.1.0 label results shown, not refused; no pack named `research.diagnose`; 02 per-card counterexample enabled locally; WK README cleanup step stale | S11-K4 (F15-63…F15-66; DX-S11-K4-1…6) | thanhvuong | none |
| CA-03 / 04 / 05, CA-23 (T14) | no walkers; focus traps for two dialogs only | S11-F2: three walkers, four dialog cases (F15-51); final lane 139 / 139 `PASS · fixture` | thanhvuong | none |
| A 7.3f (T15) | ADMIN-only dev-cell identity | S11-K2: researcher identity + negative rows (F15-45); granting it is BR-66 | thanhvuong (manifest); Bobby (grant) | identity grant on a cell |
| C M1, C M2, C L1…L11 | code review findings | S11-F2 (M1, M2, L4), S11-K2 (L1), S11-K3 (L2, L3, L5, L6, L7, L9, L11), S11-K1 (L8, L10) (F15-48, F15-52…F15-61) | thanhvuong | none |
| A 1.4, 2.1, 6.17, 7.1, 7.2, 8.2, 10.2, 12.1, 12.9, CA-24; B F-01…F-11, S-01…S-31, R-01…R-09, P-01…P-06 | docs: owner residue, START_RECEIPT S11 line, BR-76 limit, owner / permission columns, request facts, decision log with rollback, lane receipts, full SHAs, this table, stale register | S11-D3 (F15-62); lane receipts `evidence/lanes/s11-final/`, `s11-ca23/` and full SHAs added by the lead (`ac193076..322f1308` (code) + S11-26 docs + S11-27 record; full SHAs in `COMMIT_PLAN.md`) | thanhvuong (lead) | none |

Still open (T):

| Id | Item | State | Implementation owner | Permission needed |
|---|---|---|---|---|
| A 2.3 | open the Draft PR into `dev` and record its URL | opened by thanhvuong from https://github.com/PrimusSparkQuant/awesome-primus-portal/compare/dev...feat/ai-native/anx-00-01-thanhvuong (no `gh` CLI on the hosts) | thanhvuong | none (never merge, DX-308) |
| A 1.7 | remove the `tsx@4.23.15` entry S11-C4 fetched into the Mac npx cache, confirm in the PR | done 2026-11-02: moved to the Trash; the PR body confirms it | thanhvuong | none |
| optional (A 6.3, 4.2, CA-18) | move the Q1-D1 actor filter into the SQL query; diagnostic cases for the three groups with `diagnostics: []`; a long multi-checkpoint test | not done; optional by the audit | thanhvuong | none |

Closed in wave 4 and CL-08 (details in `F15_TODO.md`): F15-24…F15-27, F15-30…F15-32 (S11-F1; OBS-1 / OBS-2 as DX-S11-F1-6 / 7, OBS-3 as sticky STOP `APPROVER_MEMBERSHIP_ENDED`), F15-21 (S11-G1), F15-34 (CA-23 sheet), F15-35 (matrix merge, DX-309), F15-36 (strict-lane receipts), F15-23 / F15-02 / F15-22 (DECIDED DX-311 / 310 / 312), F15-28 (text).

## 6. Run, test, smoke and rollback entry points

No command needs a cookie, a key or a personal path. Commands that need a database name a fresh test database; nothing below listens on a port or reaches a provider.

```bash
# control-api (Node 20)
cd apps/control-api
npm ci
npm run build
npx tsc --noEmit -p tsconfig.build.json
npx vitest run test/ai-native                                   # memory lane; DB specs skip
TEST_DATABASE_URL=<fresh test database URL> npx vitest run test/ai-native   # DB specs, upgrade 154 -> latest, flag-off DB (route total 98), journeys on PostgreSQL
npx vitest run test/ai-native-flag-off.spec.ts test/ai-native-flag-off.db.spec.ts test/ai-native-upgrade.db.spec.ts   # rollback / flag-off lane

# migrations: the existing runner apps/control-api/src/cli/migrate.ts (ACCEPTANCE_AND_RUNBOOK.md §1 row 2), up only;
# S11 adds 1723680000159 … 164, 166, 167, 169 and 170 (165 and 168 unused, never applied, DX-314); down sections retain data

# provider conformance smoke (after npm run build)
node dist/ai-native/provider/conformance/smoke.cli.js                       # test adapter lane, expect PASS 18 · FAIL 0 · NOT_RUN 0, exit 0
AI_NATIVE_SMOKE_LIVE_CHECKS=all node dist/ai-native/provider/conformance/smoke.cli.js   # + live checks L1-L4 against the test adapter, expect PASS 22
node dist/ai-native/provider/conformance/smoke.cli.js --only=S14_USER_REVOKED,O3_PROVIDER_RETRY_NEVER_RERUNS --json
AI_NATIVE_SMOKE_ADAPTER=bridge AI_NATIVE_SMOKE_BRIDGE_MODULE=<built adapter module> AI_NATIVE_EGRESS_POLICY='<policy JSON>' \
  node dist/ai-native/provider/conformance/smoke.cli.js                     # Bobby's bridge lane (kit §7); without a module NOT_RUN 22, exit 3

# dev-cell smoke (offline by default; never starts anything)
node test/ai-native-journeys/dev-cell-smoke.mjs                             # typed READY / MISSING_* / NOT_REACHABLE + negatives, exit 2 while NOT_READY
node test/ai-native-journeys/dev-cell-smoke.mjs --probe-network             # probes declared hosts only
npx vitest run test/ai-native-s11-c3-journeys.spec.ts test/ai-native-s11-e1-journeys.spec.ts   # journeys A / B / C in process

# frontend
cd apps/portal/frontend
npm ci
npx tsc -b                                                                  # 0 errors in features/ai-native
npx vitest run src/features/ai-native src/execution/r2Ledger.test.ts src/execution/disabledReason.test.ts src/styles/tokens.test.ts
npx vite build --outDir <dist dir>                                          # case-sensitive FS; on macOS use evidence/browser/s11-final/build_a1.mjs
AI_NATIVE_E2E_STRICT=1 AI_NATIVE_E2E_BASE_URL=http://127.0.0.1:4418 AI_NATIVE_E2E_OUT=<out dir> AI_NATIVE_E2E_DIST=<dist dir> \
  npx playwright test -c e2e/ai-native/playwright.config.ts                 # strict lane, serves the build through page.route, expect 139 / 139 `PASS · fixture`

# contracts and worker
cd packages/contracts && npm test                                           # 1 147 passed
python3 -I upgrade/ai_native_loop/implementation/tools/validate_bridge_fixtures.py packages/contracts/ai-native/bridge   # from the repo root: PASS, 25 fixtures, 9 / 9 probes
cd apps/portal/backend/tests/ai_native/analysis_worker && python3 -I -B -m unittest discover -s . -t .   # likewise preview_worker, runtime_worker
```

- Enable order and smoke checks: `ACCEPTANCE_AND_RUNBOOK.md` §3; S11: `FEATURE_AI_NATIVE_BRANCHES` needs `FEATURE_AI_NATIVE_CONTEXT_V1` on; `FEATURE_AI_NATIVE_CAPSULE_IMPORT` gates the capsule import routes only; `research.diagnose` needs `_CONTEXT_V1` + `_READOUT`; `analysis.find_counterexamples` rides `_ANALYSIS`.
- Rollback: flags only, never a down migration (`ACCEPTANCE_AND_RUNBOOK.md` §4). S11 delta: turn `FEATURE_AI_NATIVE_CAPSULE_IMPORT` and `FEATURE_AI_NATIVE_BRANCHES` off first (rows kept, reads gone), then the §4 order; question expiry off with `AI_NATIVE_INTERACTION_TTL_MS=0`; a continuation stays ACTIVE in the database but nothing steps without an open page and route 12 (`FEATURE_AI_NATIVE_BATCH` off stops it). Flag off is byte-identical to 5939a3a5 (flag-off specs). Per-decision rollbacks: `ANX-00_DECISIONS.md` S11 Rollback column.
- Server commands of earlier lanes: `evidence/lanes/SERVER_COMMANDS.md`; CA-23 sheet: `phase-reports/S11_CA23_REGRESSION_PLAN.md`.

## 7. Operations deltas of S11 (also folded into `ACCEPTANCE_AND_RUNBOOK.md`)

- Flags: `FEATURE_AI_NATIVE_BRANCHES`, `FEATURE_AI_NATIVE_CAPSULE_IMPORT` (default `"false"`); settings `AI_NATIVE_CAPSULE_RETENTION_MS` (0 = NO_POLICY) and `AI_NATIVE_INTERACTION_TTL_MS` (default 86 400 000, 0 = never; S11-K2).
- New error codes in wave 5: `AI_NATIVE_INTERACTION_EXPIRED` (409, K2), `AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED` (409, F2); new action `analysis.find_counterexamples`; new tool `research.diagnose`; tool failure `REPORT_READ_HAS_SIDE_EFFECT`; smoke runner exit 3 when nothing ran.
- Worker: `FILE_STAGING` transport is bound when the analysis or preview flag is on, `AI_NATIVE_ARTIFACT_ROOT` is set and the local runner is off; without a fresh worker heartbeat it is unavailable (503 typed). Sandbox limits `WK/ai_native_runtime/config/sandbox.json`. Analysis worker package 0.1.1 (K1).
- Stop / recovery: analysis cancel works across runners through durable cancel requests; stranded dispatch intents become OUTCOME_UNKNOWN and are reconciled by a person; a continuation stops for good on steer, supersede, expiry, revoke, pause, a node failure or the approver's membership ending; an expired question stops its task (new message = new task).
- Backup / restore: `BACKUP_RESTORE_DRILL_BR110.md`, drill NOT_RUN; expected counts recounted statically at migration 170 by S11-D3: 69 tables, 25 functions, 116 triggers (C3's 105 at migration 162 left out 5 single-event triggers; confirm on the drill database).
- Retention: lexical builds (migration 163, dry run, owner-only), staging cleanup (`cleanup_staging.py`, dry run, deletes only acked attempts since K3), capsules reported only; nothing deletes by itself.
- Metrics: in-process registry, ADMIN-only read, `db_write_rate` counter; no platform export.

## 8. Evidence: fixture versus real

| Kind | What it proves | Where |
|---|---|---|
| `PASS · fixture` | contract / service / UI behaviour on labelled fixtures, memory stores or the scripted run authority (labelled a test double) | control-api specs, FE vitest, strict browser lane |
| `PASS · test adapter` | scripted model events through the real gateway, services and stores | `ai-native-s11-c2.spec.ts`, `ai-native-s11-e1.db.spec.ts`, `ai-native-s11-k3-live.spec.ts`, smoke runner |
| server test DB | migrations, constraints, repositories on PostgreSQL | server AI Native lane per wave (`S11_CLOSEOUT.md` §3, receipts `evidence/lanes/s11-final/`) |
| Mac worker run | the real stdlib Python worker and sandbox on the Mac (memory cap skipped on darwin) | worker unittest, `ai-native-s11-c3-boots.spec.ts` F6-15 |
| real QuantBT / real provider | nothing yet | NOT_RUN, §5.1 / §5.2 |

## 9. DX-298 transparency (A: §2.4)

`phase-reports/S11_CL01_BASELINE.md` §2 gives the manifest before / after (one 6-line hunk making `packages/contracts/tooling/snapshot.py` editable for additive `TRACKED` entries of `packages/contracts/ai-native/**`), the basis (thanhvuong's approval of 2026-10-24, the DX-24 TRACKED_LIST hunk already approved since ANX-00) and what reopens if Bobby rejects it (BR-44, F6-08, F7-08, F10-09, F11-05). S11 used the same scope for its new contract files (snapshot 631 → 637 → 646 → 651 → 657 before K4, 658). §3 gives the full-range guard with the policy included (no directory excluded) and the table of the 14 expected FAIL rows. Bobby has not reviewed DX-298; CA-01 stays FAIL until he does.

## 10. A: §14 checklist, as it stands

| Check | State |
|---|---|
| In-scope backend / UI / AI-side work owned by thanhvuong, none waits for codex | yes (DX-299; no B_CONTRACT row open; codex residue relabelled by S11-D3; bridge candidate written by K3) |
| RAG, packs, context, memory, causal controls, cache-aware consumer with code, content and tests | yes after wave 5 (R1 `research.diagnose`, R2 hypotheses / rivals, R3 alpha block); model-quality NOT_RUN (P) |
| Part B requests and follow-ups reconciled, producer dependencies split out | yes (S11 and wave-5 amendments, §5.2) |
| Flows without a real provider run by tools / manual path | yes in process (journeys A, C 8 / 0 / 2; B in process to its first live step); 03 controls server-driven (F2); real cell blocked (BR-66) |
| Native QuantBT receipts vs fixture evidence kept apart; partial gate never called core PASS | yes (§8; no native receipt exists) |
| No-op / required-disabled / empty / recovery states complete | yes after wave 5 (03 no-ops, `?? 0` leaks and the question timeout fixed); the 02 per-card affordance is server-driven since K4 |
| Sandbox / permission / gateway / idempotency / rollback evidence, no blanket P1 exception | yes for the in-process sandbox and gateway, side-effect reads refused (K2), researcher negatives declared (K2); container isolation NOT_PROVEN (Q-ACCESS) |
| One read model; reload / reconnect / late responses never duplicate or mix users | yes (fencing tests, Q1 CA-18, Q1-D1 fixed, branch pins from the checked turn, K2) |
| Provider kit sufficient without rewriting domain / RAG / UI | yes (`PROVIDER_INTEGRATION_KIT.md`, live checks and candidate contract) |
| Provider work, upstream / access blockers and T debt in three groups | yes (§5.1–§5.3; §5.3 lists the audit items) |
| Full HEAD / build / tests / diff / scope recorded; DX-298 permission stated | code head `322f13085b1aa6bb37368382c086c061f2966936`, hand-off head `6b1173e4d9d7b2fbb5b22a23f131f5ac7d874915`, full SHAs in `COMMIT_PLAN.md` (`ac193076..322f1308` (code) + S11-26 docs + S11-27 record; full SHAs in `COMMIT_PLAN.md`), build IDs control-api `dist` digest `463c8b99038a1c4f`, frontend `vite build` `dist` digest `bbff704b70e2906b` (sha256 over the sorted file digests, server, at `322f1308`), lanes in `S11_CLOSEOUT.md` §3 and `evidence/lanes/s11-final/`; DX-298 in §9 |
| Not merged into `dev` / `main`; no production / live provider enabled | yes |

## 11. Wave 5 (audit fixes of `b621d17e`)

| Package | What it fixed | Audit references | Main receipts | Migrations / contract |
|---|---|---|---|---|
| S11-K1 | `research.diagnose` (reasoning pipeline reachable), open hypotheses and rivals, alpha / branch context block, recorded `budget_ref`, evidence cache sealed reads + TTL 120 s, analysis worker 0.1.1 | A 4.4, 4.5, 4.7, 4.11, 5.3; C L8, L10 | `ai-native-s11-k1.spec.ts` (17), `ai-native-s11-k1.db.spec.ts` (2), worker `test_ai_native_analysis_s11_k1.py` (2) | none; openapi profile fields, sample `profile-open-hypotheses.json` |
| S11-K2 | side-effect report read refused, question timeout, S13 positive review branch, journey C fixture halves, researcher identity + negatives, branch pins from the checked turn | A 7.3c, 5.5, 5.9, 10.5, 7.3f; C L1 | `ai-native-s11-k2.spec.ts` (9), `-k2-branches` (2), `-k2-devcell` (4), `-k2.db` (5), FE `s11K2Expired.test.tsx` (3) | 169; setting `AI_NATIVE_INTERACTION_TTL_MS`; error `AI_NATIVE_INTERACTION_EXPIRED`; `rag-coverage.v1.json` |
| S11-K3 | bridge contract candidate 1.1.0-proposed + CI-12 fixtures, live checks L1…L4, smoke exit 3, send not offered without egress policy, invalidation key, capsule run checks and ownership order, cleanup acked-only, DB guards | A 5.2, CA-22; C L2, L3, L5, L6, L7, L9, L11 | `ai-native-s11-k3.spec.ts` (9), `-k3-live` (9), `-k3-bridge` (12), `-k3.db` (4), worker cleanup_k3 (4) | 170; 5 bridge fixtures |
| S11-F2 | 03 counterexamples and full verification, 01 actions from server, `?? 0` leaks, COUNTS_TITLE, 06 check row and branch cursor, walkers CA-03 / 04 / 05, S11 dialog focus traps, chart re-fit | A 3.4, 3.9, 3.10, CA-03, CA-04, CA-05, CA-10, CA-23; C M1, M2, L4 | `ai-native-s11-f2.spec.ts` (8), FE `s11F2.test.tsx` (16), strict lane 139 / 139 on its tree | none; action `analysis.find_counterexamples`, error `AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED`, 2 reason codes |
| S11-K4 | worker 0.1.0 label results end FAILED `WORKER_VERSION_UNSUPPORTED`, `skill:structured_retrieval:1.1.0` names `research.diagnose` (1.0.0 kept registered), per-analysis `available_actions` row for `analysis.find_counterexamples` read by the 02 card, WK README cleanup step | K1 / K3 / F2 leftovers (F15-63…F15-66) | `ai-native-s11-k4.spec.ts` (10), `-k4.db` (2), `writeIndicator.test.tsx` S11-K4 (2), worker `test_ai_native_runtime_cleanup_k4.py` (2) | none (171 unused); openapi `AiNativeAnalysis.available_actions`, sample `analysis.counterexample-affordance.json`, packs manifest and pack evals |
| S11-D3 | IMPL docs: every audit B finding, the addendum document rows, registers, decisions with rollback, this section | A 1.4, 2.1, 6.17, 7.1, 7.2, 8.2, 10.2, 12.1, 12.9, CA-24; B all | `tools/gen_open_items.py --check`, `tools/gen_acceptance_matrix.py --check` | none |
