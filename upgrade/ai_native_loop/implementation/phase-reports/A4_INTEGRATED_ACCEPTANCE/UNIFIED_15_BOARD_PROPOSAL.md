# Proposed §15 board update (for Bobby to apply; the consumer does not edit `upgrade/UNIFIED_IMPLEMENTATION_PLAN.md`)

## 15.28. A4 integrated-consumer QA on C — thanhvuong (2026-11-09)

Assigned by Bobby (FINAL_HANDOFF_FOR_THANHVUONG.md) after the final source acceptance at C `f50ffde76530edd6497ac551e969ac7d03cde805` (tree e017f4b4; parents B 5c8533b3 + T 6770905c). Work branch `feat/ai-native/a4-integrated-acceptance-thanhvuong` on primus-origin; dossier under `upgrade/ai_native_loop/implementation/phase-reports/A4_INTEGRATED_ACCEPTANCE/`. Envelope used: native 0 · QuantBT runs 0 · USD 0.

| Row | Status | Note |
|---|---|---|
| IQ0 START_ACK | DONE (3f1bb296) | baseline C verified, read table, scope, envelope |
| IQ1 lanes on cleanC @C | DONE · two named causes | 4 lanes SAME_AS_BASELINE; fe_vitest flaky research pair (R-10); control_api_db migration order on the shared lane DB (R-09) |
| IQ1 real_e2e no-compute | DONE · 104/118 PASS | 11 FAIL = runs absent (R-01), 3 FAIL = read_alpha registry rows (F-G1-05, R-13); slots/restart/fence PASS |
| IQ2 UI | DONE · owner review pending | ANPI-A4-UI-01 (7cbc48e2), ANPI-P7-UI-02 (7f208bea, R-08), compact-pane spec adaptations (10478099, R-11), F30 proof (72c97fb4) |
| IQ2 F25/C3 | pagination VERIFIED · built-in half BLOCKED | a3f at C: every page read once; the built-in is not a registry row without a run (R-01) |
| IQ3 residuals | 32 rows | RESIDUAL_REGISTER.json; R-01…R-15; AR-1/AR-2 packets frozen; provider coverage reconciled |
| IQ4 faults | DONE | fence / restart / reconnect / slots PASS; ops_check ×3, leak scan, runbook PASS; BR-110 restore failed at C on 2026-11-09 (B's migration 153 trigger vs table-only dump) and passes on 2026-11-10 with the pkt08 drill repair (77/77 tables, diff 0; R-15 closed) |
| IQ5 freeze C_QA | NOT_RUN as a full closing | needs R-01 (69 compute specs + visual_shared) and R-09; visual gate 131/131 at C |
| IQ6 dossier | DONE | 10 required files + IQ1_FINDINGS, IQ4_FAULTS, CLOSING_MANIFEST_C (check PASS), MATRIX_SNAPSHOT_C; pack `review_pack_a5` (331 files) |
Final status: **PARTIAL_ACCEPTANCE_WITH_NAMED_EXTERNAL_BLOCKERS** (R-01, R-09, R-13; R-03 for the PR; R-14/R-15 closed by the consumer in pkt08).
