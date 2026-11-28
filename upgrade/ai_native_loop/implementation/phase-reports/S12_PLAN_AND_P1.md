# S12 · V1.1-A2 real E2E qualification — plan (P1…P9) and P1 result (gate QE-0)

```text
status:     P1 DONE (docs only, no code, nothing run) · 2026-10-28 · branch feat/ai-native/anx-00-01-thanhvuong · tested HEAD adaa3b42fcc8f107c78241710679a827c22c183c
authority:  A2 §16.1 gates; thanhvuong decision 2026-10-28: "theo md và tự làm hết không cần Bobby" (DX-319)
not in scope of thanhvuong (A2 §2.2, §2.4): native third-party provider work (QE-P); edits to protected code. Those stay BLOCKED with a §5.2 request; no gate is relabelled.
```

## 1. Packages

| Package | Gate | Content | Needs the cell |
|---|---|---|---|
| P1 Inventory and triage | QE-0 | `REAL_E2E_BASELINE_RECEIPT.md`, `QUANTBT_E2E_READINESS.md` (QR-CODE / QR-CONTRACT + blocker register), `FEATURE_ACTIVATION_MATRIX.md`, `FEATURE_ACTION_TEST_MATRIX.json` + notes | no |
| P2 Backend domain | QE-3 (code) | durable batch continuation runner with `consent_state` / `execution_state` / `runner_presence` (QF-04-14); `tasks.control` PAUSE / RESUME / STEER (QF-SH-06..08); Loop Map attention counts and interaction cancel contracts (QF-00-07, QF-SH-13); 9 CONSUMER_GAP rows (Part II); runtime-specific instruction packs (A2 §13.3); question TTL release (A2 §12.3); preflight-TTL replay handling on the consumer side (BR-14 consumer half) | no |
| P3 Test adapter and agent actions | QE-3 (code) | server-side test adapter at the provider boundary for the 14 groups of A2 §12.2; `AGENT_ACTION_QUALIFICATION.md` | no |
| P4 Frontend 00–06 | QE-3 (code) | 19 FE MISSING rows, FE NO_OP rows, 14 UNMAPPED rows, 18 defects (`FEATURE_ACTION_TEST_MATRIX_NOTES.md` §3–§7); spec decision for the 9 BY_DESIGN no-op controls (remove or route, QE-T048); disabled reasons split "not built" / "not permitted" (A2 §2.1); auth.expired handling; layouts 1280 / 1440 / 1680 | no |
| P5 Dev cell and real browser lanes | QE-1 | self-hosted cell on primus-research (DX-319), own compose project / ports / DB / data snapshot; AI Native flags + 10 reader flags + portal flags; python worker for analysis / preview; identities ADMIN / researcher / non-member / revoked; Delta install seed; `--probe-network` smoke; Playwright lanes `BROWSER_DOMAIN_REAL`, `BROWSER_QUANTBT_REAL` without `route.fulfill` | yes |
| P6 Thin slice | QE-2 | QE-J01 manual Delta, QE-J03 imported → gates → DRAFT, QE-J04 AI Native manual fixed probe; QR-CELL / QR-MANUAL / QR-AI | yes |
| P7 Domain journeys | QE-3 | QE-J02, J05, J08, J09; positive and negative 00–06; clear-flow walk-through (A2 §11.4) | yes |
| P8 Protocol, faults, resources | QE-4 | QE-J06, J07, J10, J11, J12; fault matrix A2 §15.1; load in envelope; backup / restore; regression A2 §15.2 | yes |
| P9 Final qualification | QE-5 | affected reruns on the final tree, QE-T001…T108 receipts, A2 §18.2 answers, hand-off, status, actual Draft PR URL | yes |

Order: P1 → (P2 ∥ P3 ∥ P4) → P5 → P6 → (P7 ∥ P8) → P9. After each package: lanes, guard (14 expected FAIL), protected diff 0, small commits, push to the feature branch.

## 2. P1 result

| Deliverable | Content | Headline |
|---|---|---|
| `REAL_E2E_BASELINE_RECEIPT.md` | git / code-vs-docs / builds / upstream / cell / scope | HEAD `adaa3b42` is code-identical to code head `322f1308` |
| `QUANTBT_E2E_READINESS.md` Part I | QR-CODE + QR-CONTRACT, 14 groups | producer code identical to base `7818d563`; all 14 groups present and registered; consumer PARTIAL on capability / setup / progress / data / shared limits / navigation |
| `QUANTBT_E2E_READINESS.md` Part II | 81 open rows triaged | CONFIG_OR_ACCESS 29 (28 solved by self-hosting), CONSUMER_GAP 9, PRODUCER_SAFETY_GAP 3, PRODUCER_DATA_GAP 11, OPTIONAL 28, UNVERIFIED 1; 7 protected requests R1–R7 |
| `FEATURE_ACTIVATION_MATRIX.md` | 22 AI Native flags, 28 settings, 15 research flags | 16 REQUIRED_CORE; one required control is a stub (`tasks.control`); no compose path sets AI Native flags; control-api image has no python |
| `FEATURE_ACTION_TEST_MATRIX.json` + notes | 234 capability rows (A2 §7.1 union) | 24 MISSING, 16 NO_OP, 14 UNMAPPED, 180 OK_UNIT_ONLY; real-lane PASS 0 / 234; QE-T: 30 new, 64 partial reuse, 14 receipt / doc |

Corrections of earlier claims found by P1 (kept, not hidden):

- Run creation is atomic at the research authority (`UNIQUE (workspace_id, client_intent_id)` + `ON CONFLICT` + `FOR UPDATE`); the remaining BR-14 gap is replay after the 600 s preflight TTL and a collapsed conflict code, not a race.
- BR-16: none of the five research writes declares `x-portal-csrf` as a header parameter in OpenAPI.
- BR-13 is wider than recorded: every run create needs ADMIN, the built-in Delta included.
- `CAPSULE_IMPORT` also needs `READOUT`; `ANALYSIS` needs `FEATURE_AI_NATIVE` despite the config comment.
- `INTEGRATION_MATRIX.md` describes HTTP adapters the code does not have (the control-api consumers call Research in-process); `RUNTIME_INVENTORY.md` and `DEV_CELL_MANIFEST.md` cite stale `config.ts` lines and miss the portal flags, reader flags, data mounts and the Delta install seed.
- Every e2e browser test at HEAD is UI_FIXTURE (stubs answer every API call); there is no real browser lane yet.

## 3. Status

Handoff status stays `MODULES_READY_WITH_EXTERNAL_BLOCKERS` at the end of P1; A2 §16.4 allows `DOMAIN_READY_PROVIDER_PENDING` only after the real lanes of P5–P9.
