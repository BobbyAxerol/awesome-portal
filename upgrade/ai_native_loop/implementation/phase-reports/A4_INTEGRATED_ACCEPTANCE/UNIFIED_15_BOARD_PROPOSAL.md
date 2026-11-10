# Proposed §15 board update (for Bobby to apply; the consumer does not edit `upgrade/UNIFIED_IMPLEMENTATION_PLAN.md`)

## 15.28. A4 integrated-consumer QA on C — thanhvuong (2026-11-09)

Assigned by Bobby (FINAL_HANDOFF_FOR_THANHVUONG.md) after the final source acceptance at C `f50ffde76530edd6497ac551e969ac7d03cde805` (tree e017f4b4; parents B 5c8533b3 + T 6770905c). Work branch `feat/ai-native/a4-integrated-acceptance-thanhvuong` on primus-origin; dossier under `upgrade/ai_native_loop/implementation/phase-reports/A4_INTEGRATED_ACCEPTANCE/`. Envelope used: native 0 · QuantBT runs 0 · USD 0.

| Row | Status | Note |
|---|---|---|
| IQ0 START_ACK | DONE (3f1bb296) | baseline C verified, read table, scope, envelope |
| IQ1 lanes on cleanC @C | DONE · two named causes | 4 lanes SAME_AS_BASELINE; fe_vitest flaky research pair (R-10); control_api_db migration order on the shared lane DB (R-09) |
| IQ1 real_e2e no-compute | DONE · 104/118 PASS | 11 FAIL = runs absent (R-01), 3 FAIL = read_alpha registry rows (F-G1-05, R-13); slots/restart/fence PASS |
| IQ1/IQ5 real_e2e full (R-01 granted via Vuong 2026-11-10) | DONE · 192/192 on 9dc29d63 | 6017780d 183/192 → two C-only causes (B's CITED_READ_RESULT envelope = F-G1-05 cause, B's refusal sentence case) fixed in the specs (pkt09); 9dc29d63 attempt 3 192/192 first try; attempts 1–2 reboot-killed / host-saturated (F-G9-01/02) |
| IQ2 UI | DONE · owner review pending | ANPI-A4-UI-01 (7cbc48e2), ANPI-P7-UI-02 (7f208bea, R-08), compact-pane spec adaptations (10478099, R-11), F30 proof (72c97fb4) |
| IQ2 F25/C3 | VERIFIED | a3f at C: every page read once; with runs present (full closings) the built-in is offered — a3f-new-run-registry-pages PASS; registryAll continuation stays a carried hardening proposal |
| IQ3 residuals | 36 rows | RESIDUAL_REGISTER.json; R-01…R-15; AR-1/AR-2 packets frozen; provider coverage reconciled |
| IQ4 faults | DONE | fence / restart / reconnect / slots PASS; ops_check ×3, leak scan, runbook PASS; BR-110 restore failed at C on 2026-11-09 (B's migration 153 trigger vs table-only dump) and passes on 2026-11-10 with the pkt08 drill repair (77/77 tables, diff 0; R-15 closed) |
| IQ5 freeze C_QA | DONE · lanes db_worker FAIL (R-09) | C_QA = 9dc29d63 (tree 370c7a32); closing all 192/192 + br110 32 367 rows diff 0 + ops/leak/runbook + visual_shared PASS; CLOSING_MANIFEST_CQA check PASS (600 receipts: 590 PASS, 10 BLOCKED provider rows; 86 runs); visual gate 131/131 at C |
| IQ6 dossier | DONE | 10 required files + IQ1_FINDINGS, IQ4_FAULTS, CLOSING_MANIFEST_C + CLOSING_MANIFEST_CQA (both check PASS), MATRIX_SNAPSHOT_C; packs `review_pack_a5` (C working pack) and `review_pack_a5_cqa` (export_review_pack.sh on 9dc29d63) |
Final status: **PARTIAL_ACCEPTANCE_WITH_NAMED_EXTERNAL_BLOCKERS** — remaining: R-09 (shared lane DB, Bobby) and the PR to open (R-03 decided: target `chore/ai-native/a4-integrated-baseline-20261109`). R-01 granted via Vuong (verbal, recorded), R-13/R-14/R-15 closed by the consumer (pkt08/pkt09).
