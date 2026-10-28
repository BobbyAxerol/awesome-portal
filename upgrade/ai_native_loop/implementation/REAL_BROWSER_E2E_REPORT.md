# AI Native · real browser E2E report (A2 §11, §16.2)

```text
status:   running register · last update 2026-10-29 (S12 P6, gate QE-2 thin slice)
cell:     ai-native-cell on primus-research (DX-319, DX-328), tested commit ef66464876b6f922bd552ede865eb4d3480c625b, last migration 180
provider: TEST_ADAPTER (server-side scripted adapter, DX-325); no native provider; no AI lane PASS is claimed (DX-322)
receipts: owner-only files in the cell home (~/.config/ai-native-cell/receipts/<commit12>/<test_id>.json, mode 600), never in Git; this table carries their sha256-16
```

Every row below ran in a real browser (Playwright, headless Chromium) against the cell's real BFF, Control API, portal-api, QuantBT worker and PostgreSQL. No `route.fulfill`, no HAR, no stub. Specs: `apps/portal/frontend/e2e/ai-native/real/*.real-spec.ts`, config `playwright.real.config.ts`.

## Images of the tested commit

| Service | Image id |
|---|---|
| control-api (+ python worker) | `sha256:c73e483ea90b5716802530a4d635012607b01d2f3873c0b68d517256a8a2adeb` |
| portal-api / quant-worker-py | `sha256:45ddd0e6631349512dec11643414a8616379d3079812ba91748b58ece59a0b3b` |
| portal-web | `sha256:016d313259dac9a9d673c1ce34ffce8760d663aa808610642f5efb7fd50fa397` |
| portal-postgres | `sha256:cf78e76683b9ca8c5733cbbdce6c9262b45b6767934dd0a95e671f9a0fc20685` |
| portal-nats | `sha256:b83efabe3e7def1e0a4a31ec6e078999bb17c80363f881df35edc70fcb6bb927` |

## Receipts

| Receipt (`test_id`) | Requirement | Lane | Actor | Result | Canonical run | sha256-16 |
|---|---|---|---|---|---|---|
| `QE-T003-admin-shell` | QE-T003, QE-T097 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `fe56326822bd89e1` |
| `QE-T004-researcher-negatives` | QE-T004 | BROWSER_DOMAIN_REAL | USER (member) | PASS | none | `2571e76f6b0d57b1` |
| `QE-T004-outsider-session` | QE-T004 | BROWSER_DOMAIN_REAL | USER (non-member) | PASS | none | `194b519dc558b446` |
| `QE-J01-manual-delta-ai-native-ON` | QE-J01, QE-T001, QE-T002 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_1bb7dc20b128c4f0c1247925f1b1948c` | `f59e1592a18d860d` |
| `QE-J01-manual-delta-ai-native-OFF` | QE-J01 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_1a952d120bc1b96ed6e5c5f6d2e72ef0` | `1c698ce7b1d66ad0` |
| `QE-J03-imported-draft` | QE-J03 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none (registration only) | `78bedcffc54d1161` |
| `QE-J04-fixed-probe` | QE-J04 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_aa1cba0e16748188aefd5e99a454dfd0` | `71face7283b01474` |

The J03 / J04 receipts were written by the spec as committed in the P6 follow-ups (05 Pin run, Results dock); the application images are those of the tested commit above.

## What each journey proved

**QE-J01 · manual Delta outside AI Native.** The flow is Research New Run with the built-in `av_delta_rsi_polynomial_alpha_1_0_0` → window suggestions (200) → preflight (201) → run create (202) → Run Progress RUNNING → COMPLETED.
- The API read back profile `p04.fixed-qualification.v1` and the same binding.
- Evidence Hub: 8 tiles, each exact server string found in `GET /evidence`, with unit words present.
- Report: 6 headline values match `GET /report`; 1 is withheld with its reason code.
- The page made no AI Native request.
- The same pass ran with the cell's AI Native flag OFF (module `404`) and ON (`200`), with the same result.

**QE-J03 · imported source → native gates → DRAFT.** In a BUILD session, 02 "Start from template" created a draft with no alpha id.
- Saving a controlled contract error (`fast` low 30 > high 20) made Check FAIL on native gate 4 (gates 5–7 SKIPPED). No registration happened.
- After the fix, Check PASSed with a native gate receipt.
- At review the person named the alpha id. Register DRAFT then answered `av_…` DRAFT with `replayed false` and asked for no performance evidence.
- After a reload, 03 read the registered DRAFT from the server.
- Duplicate bytes in a second draft: registration replayed the same version.
- Same alpha id and version with other bytes: `409 RESEARCH_IMMUTABLE_ALPHA_VERSION_CONFLICT`, nothing created.

**QE-J04 · AI Native manual fixed probe.** From that DRAFT, Prepare experiment opened 04.
- The plan inputs were typed by hand: data, four end-exclusive bounds, seed. The compiler asked for the range pins and they started empty. No default was invented.
- Check plan → `READY_TO_APPROVE`. Approve & run → `202`, with dispatch inside the request.
- The research authority admitted one canonical run (`p17.imported-signal-notional.v1`, binding = the J03 version), with no FIXTURE label. A reload mid-run kept the same run.
- 04 states: RUNNING → evidence PENDING_RUN_EVIDENCE → COMPLETED → evidence PARTIAL.
- 05: the person pinned the run.
  - The QuantBT Results dock shows the run's native C06 cells: `max_drawdown_fraction` PRESENT · 0, `TRADE_COUNT` PRESENT · 1, protocol, revision. Absences are typed with reason codes (`sharpe` NOT_APPLICABLE · `P13_OOS_RETURN_ZERO_VARIANCE`).
  - The memory readout card reads REAL and counts persisted reads only: `sourced` 0, EVIDENCE `NOT_EVALUATED · EVIDENCE_NOT_READ` (DX-200).
  - "Open in Evidence Hub" led to 6 native tiles, each equal to the `GET /evidence` string.
- 06: Create next draft made a child `derived_from_source` the version. The live region says no run and no evidence carried.

## Findings

| # | Finding | Kind | Disposition |
|---|---|---|---|
| F1 | A Blank / template draft has no alpha id and the 03 review never sent one: every such Register DRAFT was refused `422 REGISTRATION_ALPHA_ID_INVALID` | AI Native FE defect | fixed (DX-330), failing-first unit test |
| F2 | The re-read after a draft write could join the first in-flight snapshot read of a fresh session, leaving Save disabled on "no draft yet" | AI Native FE defect | fixed (DX-330), failing-first unit test |
| F3 | New Run offered no profile in a fresh cell (`SYMBOL_TIMEFRAME_COVERAGE_NOT_PUBLISHED`): the research dataset index is an operator step | cell configuration | `cell.sh index` (DX-328) |
| F4 | With `FEATURE_AI_NATIVE_READOUT` the 05 memory readout card counts persisted reads only (no native value until a read is recorded); checked: the native C06 cells of the pinned run are on the same page in the QuantBT Results dock | design (DX-200), not a gap | closed: QF-05-02 PASS |
| F5 | Research admits at most 8 unregistered import sources per actor (TTL 600 s; `503 RESEARCH_ADMISSION_SATURATED`); back-to-back J03 reruns hit it | research limit (correct behaviour) | reruns spaced; recorded |

## Not yet covered by this register

QE-J02, J05–J12, the fault matrix, load, backup/restore and the clear-flow walk-through (P7–P8); the J03 preview step (market pin) and every AI lane (native provider, QE-P). Status stays `MODULES_READY_WITH_EXTERNAL_BLOCKERS`.
