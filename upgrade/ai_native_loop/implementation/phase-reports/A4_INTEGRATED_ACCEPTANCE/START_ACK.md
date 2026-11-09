# START_ACK — A4 integrated-consumer QA (IQ0 intake)

Assignment: Bobby → thanhvuong, `FINAL_HANDOFF_FOR_THANHVUONG.md` (recorded 2026-11-09, "Post-integration acceptance assignment"). Acknowledged 2026-11-09 by thanhvuong (Vuong's account; Claude as frontend lead). Vuong approved the contributor-side decisions in chat (branch creation, workspace, read order, QA sequence); every Bobby-owned decision below stays a request.

## 1. Account, workspace, branch, remote

| Item | Actual |
|---|---|
| Account | thanhvuong (contributor), host primus-research, checkout `~/awesome-primus-portal`; only remote `primus-origin` = `git@github.com:PrimusSparkQuant/awesome-primus-portal.git`; contributor hooks `.githooks/` unchanged |
| Baseline C published by Bobby | `primus-origin/chore/ai-native/a4-integrated-baseline-20261109` = `f50ffde76530edd6497ac551e969ac7d03cde805` (verified by `git ls-remote`) |
| C identity verified | tree `e017f4b4bb749568ea4ee174d52ebd2157cc09b9`; parents B `5c8533b3b718f921412815d5f8ac04b0d308e073` + T_FINAL `6770905c1afdd5967ea68b73985cf0eb59341fa7`; ancestors confirmed: T 6770905c, R_FINAL 2faa8968, C_GUIDANCE 04c61d2c; B..C = 25 files, +5592 / −755 (matches the receipt) |
| Work branch | `feat/ai-native/a4-integrated-acceptance-thanhvuong` created at C in the contributor checkout; `scripts/verify-contributor-workspace.sh` → "Contributor workspace verification passed" (rc 0) |
| Old T checkpoint | `feat/ai-native/anx-00-01-thanhvuong` left at 6770905c, untouched; nothing merged back, nothing reset |
| Current HEAD | C (this file is the first commit on the work branch; its sha is in DELIVERY.md, never in this file) |
| Remote policy | push only this work branch to primus-origin, normal / non-force, after each coherent slice; no PR until Bobby names the review target (QE-T105 stays "PR prepared, not opened") |
| Commit identity | Vuong `thanhvuong11052003@gmail.com`, trailer `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>` (CLAUDE.md §9); normal `.githooks/pre-commit` by hand before every commit; no `--no-verify` |

## 2. Read table (from C, blob sha12)

| File | Blob |
|---|---|
| AGENTS.md | 3eb4b5a2464b |
| CONTRIBUTOR_AGENT_RULES.md | 1d98494393e3 |
| CLAUDE.md (§9 AI Native, commit rule line 464) | 251f76a05388 |
| upgrade/UNIFIED_IMPLEMENTATION_PLAN.md §15.5 (l.18208), §15.6 (l.18350), §15.7 (l.18414), §15.26 (l.19435), §15.27 (l.19491) | cfad068d3956 |
| upgrade/ai_native_loop/integration/BOBBY_A4_FINAL_SOURCE_ACCEPTANCE_2026-11-09.md | bf91d5143eea |
| upgrade/ai_native_loop/integration/ANPI_P7_NATIVE_QUALIFICATION_AND_FINAL_HANDOFF_2026-11-08.md (+ P1–P6 packets in the same directory, 20 files) | 403f7a74c5e1 |
| implementation/HANDOFF_TO_BOBBY_PRE_PROVIDER.md | 40dd8d653372 |
| implementation/PROVIDER_INTEGRATION_KIT.md (historical adapter instructions; C already carries Bobby's adapter under `apps/control-api/src/ai-native/bridge/provider/`) | 328cc122ec8d |
| implementation/AGENT_ACTION_QUALIFICATION.md | 8f1e023d159d |
| implementation/OWNERSHIP_AND_GAPS.md | 11db30efe2b6 |
| implementation/INTEGRATION_GAPS.md | 68d94f2551ec |
| implementation/ACCESS_REQUEST_A4.md | b6d679baf4be |
| implementation/SCOPE_RESOLUTION_A4.md | d6b1b7002b6b |
| implementation/QE_T_REGISTER.md | 3a9f26f49a63 |
| implementation/REAL_BROWSER_E2E_REPORT.md | 1cd19f7ac243 |
| implementation/CLOSING_MANIFEST.json (old source manifest, immutable from here) | 2ac1a8075f11 |
| implementation/FEATURE_ACTION_TEST_MATRIX.json | d6b85421a769 |
| implementation/scope/SCOPE_MANIFEST.yaml | b884058e1536 |
| implementation/scope/approved_hunks.json | 62021b85910f |
| implementation/cell/README.md, closing_run.sh (`--candidate-sha`, `--integration-target-sha`, `--lane`, `--spec-filter`, `--dry-run`, `--provider-mode OFF|TEST_ADAPTER`; no `provider_live` lane) | at C |

Distinction kept: §15.5–15.7 / §15.26–15.27 rows are historical narrative; terminal receipts are the ones named in the assignment (FINAL_SOURCE_CLOSEOUT.json, P7_PHASE_CLOSEOUT.json), which live in Bobby's private evidence directories and are not readable from this account. Nothing in this packet is treated as a new PASS.

## 3. Scope boundary

- Allowed (SCOPE_MANIFEST.yaml, owner T): `apps/portal/frontend/src/features/ai-native/**`, `apps/portal/frontend/e2e/ai-native/**`, `apps/control-api/src/ai-native/**` (consumer side only; the provider bridge under `bridge/provider/**` is Bobby's and is not edited), `packages/contracts/ai-native/**`, `upgrade/ai_native_loop/implementation/**` (this report directory included).
- Both named UI repairs are inside the allowed pattern: `screens/ChooseDataCard.tsx` (ANPI-A4-UI-01) and the source picker in `screens/StartResearch.tsx` (ANPI-P7-UI-02). No scope addendum needed unless a repair reaches a shared Research component.
- Not touched: provider bridge / native transport / auth / credentials, QuantBT engine / accounting / run admission / registry / evidence, Execution, shared shell, `.github`, `scripts/**`, deploy, hooks, manifests / checker / control-plane files. Needs there become requests in BACKEND_AND_OWNER_REQUESTS.md.
- Old A4 manifests, registers and receipts stay frozen; this campaign writes only under `phase-reports/A4_INTEGRATED_ACCEPTANCE/` plus a NEW manifest / matrix snapshot.

## 4. Proposed QA sequence

IQ0 this file → IQ1 regression on C (lanes fast / db_worker on a clean checkout of C, strict tsc, build, `closing_run.sh --candidate-sha C --integration-target-sha null --dry-run` first, then one TEST_ADAPTER real_e2e run; the P1–P7 matrix with a basis per row; impact-reuse table for every prior proof) → IQ2 UI (ANPI-A4-UI-01, ANPI-P7-UI-02 with 201 / 500 labelled stress fixtures, F25/C3 reproduction + protected request; 390 / 660 / 1280 / 1440 / 1680) ∥ IQ3 residual ledger (28 rows, each PASS / FAIL / NOT_RUN / REUSED / BLOCKED / OWNER_ACCEPTED_DEBT / DISPOSITION_RECORDED) ∥ IQ4 faults in the disposable cell without compute → IQ5 freeze C_QA, affected lanes + one full TEST_ADAPTER closing, new manifest / matrix → IQ6 dossier, redacted pack, DELIVERY.md, C4. External requests are sent as soon as IQ1 / IQ3 find them, not at the end.

## 5. Resource envelope (declared) and inventory

| Item | Value |
|---|---|
| Native requests / QuantBT runs / USD | 0 / 0 / 0 — any need becomes a bounded request (candidate, profile, payload, caps, custody, cleanup) and waits for an exact grant |
| Disposable cell | `ai-native-cell` on primus-research (rootless Docker, loopback 18490, 8 owned containers up: control-api, portal-web, portal-api, quant-worker-py, portal-postgres, portal-nats, roadmap-task-board-api, ai-native-worker); currently at ca431a50 (closing 10); will be rebuilt from C by `bootstrap_clean_checkout.sh` for IQ1 |
| Runtime mode | `AI_NATIVE_PROVIDER_ADAPTER_MODE` TEST_ADAPTER on the cell; LIVE not requested; `FEATURE_AI_NATIVE_PROVIDER*` / `FIXTURE_BRIDGE` present as env keys (values are cell config, read-only here) |
| Data | hmd snapshot `2026-08-14T0847`, release manifest sha256 1f16db3544a9fb59…; engine quantbt-engine 1.1.1, native 0.4.2, hmd 0.1.0rc3; last migration 1723680000205 |
| Host capacity | root 74 % used, 166 G free (above the 20 % floor, under the 30 % observation threshold is not reached: 26 % free); receipts 82 G + closing out dirs 19 G retained as failure history — no pruning |
| Host tools | pinned Playwright image 1.62.1-noble; no host Node / npm install; no sudo |

## 6. Missing inputs (exact)

| # | Missing | Owner | Needed for |
|---|---|---|---|
| 1 | Sanitized receipt / approval extracts named in the assignment (FINAL_SOURCE_CLOSEOUT.json, frontend-result.json sha 7f719b19…, visual / responsive / browser results) delivered through an approved channel | Bobby | IMPACT_AND_REUSE.md: input-equality proof for REUSED rows |
| 2 | Review target for the new delivery (not `docs/research-loop-plan` by default) | Bobby | QE-T105, DELIVERY.md, PR open |
| 3 | AR-1 (WFO / FULL05 profile), AR-2 (native imported profile) exact approvals | Bobby | A4D-imported-search / mode4-mode5 / QE-P29C positive branches |
| 4 | Authoritative historical-window custody read-back | Research custody | QE-A4C-sizing-consistency |
| 5 | Authentic `LEGACY_1_0_8_METADATA` ref / population | data owner | QE-P29-legacy-tab |
| 6 | Whether Bobby accepts ANPI-P7-UI-02 as debt or wants the bounded picker landed in this campaign (assignment §8 says land it; recorded here so the decision is explicit) | Bobby | IQ2 scope |

No credential values or credential file paths are recorded here. Status at IQ0: intake complete, no code edited, next step IQ1 on a clean checkout of C.
