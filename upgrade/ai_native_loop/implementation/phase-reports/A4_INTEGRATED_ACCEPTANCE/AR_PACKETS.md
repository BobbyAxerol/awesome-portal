# AR_PACKETS — exact owner-grant packets AR-1 and AR-2 (A4 integrated acceptance, IQ3)

These packets freeze what would run if Bobby grants the profile and the compute. Nothing in them is executed by thanhvuong before the named grant; while the grant is pending each spec records `BLOCKED` with its owner and skips (never PASS). The rows they close are `A4D-imported-search-admitted`, `A4D-mode4-mode5-admitted` (AR-1) and `QE-P29C-modelled-native` (AR-2) of the residual ledger (§9 of the assignment).

Candidate: C `f50ffde76530edd6497ac551e969ac7d03cde805` (or the frozen C_QA that supersedes it; the packet is re-bound to that sha, nothing else changes).

## AR-1 · imported-alpha search and Mode 4 / Mode 5 on the disposable cell

| Item | Frozen value |
|---|---|
| Specs (already in the tree, second test of each) | `apps/portal/frontend/e2e/ai-native/real/a3w2d-experiment-full-verification.real-spec.ts` → receipt `A4D-imported-search-admitted` (maps QA-07, QE-J07, A3-7.1, A3-7.6); `apps/portal/frontend/e2e/ai-native/real/a3f-full-verification-return.real-spec.ts` → receipt `A4D-mode4-mode5-admitted` (QA-07, QE-J07, A3-7.2, A3-7.6) |
| Admission read | `GET /api/v1/research/runs/setup-options` for the pinned probe's binding; a profile counts as admitted only when the server serves it `ENABLED` for that version — the spec never activates or invents one |
| Branch 1 (imported search) | the admin's newest experiment whose probe command linked a COMPLETED p17 imported run (QE-J03 / QE-J04 leave it); the first ENABLED advanced profile for that imported version; one run from 05 `Send to full verification` (CLONE_OF the probe, New Run's own preflight and Run); `POST experiments/{id}/full-verifications` 201 with protocol `{advanced, optimization_mode, optimization_schedule}`; `GET experiments/{id}` lists it; 05 reads the protocol after re-pin |
| Branch 2 (Mode 4 / Mode 5) | binding `delta-rsi-polynomial-alpha` / `av_delta_rsi_polynomial_alpha_1_0_0` pinned in a session; Mode 4 = the `per_fold_causal` schedule if served, else the first ENABLED Mode 4 row; Mode 5 = the first ENABLED Mode 5 row; one run per admitted mode from 05; each run's own current-source `split | search | freeze` reads prove Mode 4 executed fold by fold and Mode 5 selected a candidate other than the raw IS best; 05 reads protocol, fold navigation and the agent's search read |
| Denominators | Branch 1: 1 run · 1 full-verification row · the spec's assertion list (search executed, recorded, read on 05). Branch 2: 2 runs (Mode 4, Mode 5), one assertion set per mode; a mode not admitted stays `BLOCKED` with the served pair refusals in the receipt |
| Data | the cell snapshot (`2026-08-14T0847`, TEST data) the probes already used; span = the small A3-F span (two outer weekly folds); no new tape |
| Profiles the owner must open | as the specs' shared blocker words it (`e2e/ai-native/real/a4d-admitted.ts` `AR1_BLOCKER`): "WFO / FULL05 search profiles; Modes 4 / 5 and imported search PROFILE_NOT_OPENED on the cell" — the advanced (WFO / FULL05) profiles for the imported version (the cell admits p17 only for imported alphas) and Mode 4 / Mode 5 for the built-in version (pairs `PROFILE_NOT_OPENED`); `admitted(setup, mode)` in the same helper is the only admission test; on er_quantbt_111 the admitted built-in profiles are `p10.delta-signal-notional-wfo.v1/v2` and `p10.delta-signal-notional-causal-inner.v1` (fixed / causal-inner, not Mode 4 / 5) |
| Compute envelope asked | ≤ 3 canonical runs per attempt (1 + 2), ≤ 2 attempts (one rerun after a fix) = ≤ 6 runs; trials / folds exactly as each profile fixes them, no search beyond the profile, Optuna trials as served; wall ≤ 2 h per attempt; 0 USD; 0 native; receipts under `~/.config/ai-native-cell/receipts/<sha12>/` (host only); runs torn down by the next `bootstrap_clean_checkout.sh`; stop policy first `FAIL_NO_OUTSIDE_CAUSE` kept, no automatic retry |
| Claim limit | execution and selection, not edge (A3 §7.6); a refusal or scripted path is never recorded as positive acceptance |
| Owner action | Bobby: (1) open the named profiles on the disposable cell (`FEATURE_RESEARCH_*` flags / profile activation are owner-owned), (2) grant this envelope, (3) name the cell window. Reply recorded under R-04 |

## AR-2 · native imported profile (`core.native_execution`)

| Item | Frozen value |
|---|---|
| Spec (third test) | `apps/portal/frontend/e2e/ai-native/real/qe-p29c-modelled.real-spec.ts` → receipt `QE-P29C-modelled-native` (QF-05-12, A2 §9.7, S12-P29) |
| Precondition the owner resolves first | the meaning of `FEATURE_RESEARCH_FULL06_PROFILE` against the imported-execution flag: every native profile on the cell needs FULL06, off today, and an AI Native probe is the literal p17 profile, so no run the cell can make carries `core.native_execution` (spec header). Which native imported profile is the product's (FULL06 or an imported-execution profile) is Bobby's statement, not the consumer's |
| Workload once admitted | one run of an imported alpha under the admitted native profile (made through New Run, not by the spec); the spec then reads: 05 modelled row and the dock's execution rows = the Hub's `core.native_execution` values with unit and source; `Open replay` draws the ledger; the census over `GET quantbt/runs?status=COMPLETED` + `GET quantbt/runs/{id}/evidence` finds `native ≥ 1` |
| Denominators | 1 native run; the spec's value-branch assertions (row text, unit, source, replay) vs the two typed-absence branches already proven (WFO ledger, p04 / p17 absence) |
| Compute envelope asked | 1 run (+ 1 rerun) under the native profile; data = cell snapshot; 0 USD; 0 provider calls (TEST_ADAPTER); receipts host-only; torn down with the cell |
| Owner action | Bobby: state FULL06 vs imported-execution meaning (contract), open the profile on the cell, grant the run. Reply recorded under R-05 |

## What is NOT in these packets

- No change to `apps/portal/strategy/**`, QuantBT engine, WFO, profiles or flags by the consumer.
- No relabelling: a `BLOCKED` receipt stays `BLOCKED`; a PASS needs the run's own current-source evidence.
- No additional specs: the three tests exist in the tree at C and already carry the refusal branch.
