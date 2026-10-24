# AI Native Loop hi-fi — acceptance pass P3 (v5.0, guide v1.1 §22–§26)

Status: hi-fi acceptance at the **MOCKED** level only (guide §25.4). Baseline: commit `e9810b2` (v5.0 P2) on `docs/ai-native-loop-hifi`; guide v1.1 (`AI_NATIVE_LOOP_V4_5_UX_BACKEND_CONTRACT_UPGRADE_GUIDE_V1_1_VI.md`, sha256 `be754e69b7a53935`). Written 2026-10-16 by Fable with two docs-only Opus packages (A: §1–§2; B: §3, §6a, §7; scratchpad `work/p3/{A,B}.md`, not shipped). Vocabulary (guide §24.1): `PASS` / `FAIL` / `NOT_RUN` / `NOT_APPLICABLE`; for the hi-fi: `MOCKED` · `MOCK_PARTIAL` · `MOCK_ABSENT` · `NOT_APPLICABLE_HIFI (owner)`. Nothing here is a test run on a backend; a mock is never promoted (§26.5). V1.1, 2026-10-22: runtime results go to §10; the owner of QA and backend tests is thanhvuong within scope; final acceptance is Bobby's.

What P3 changed in the pack (recorded per screen in `docs/screens/NN_*.md` §8.1 and §12): header row 1 wraps below ~1440 instead of clipping (UXB-T015); the chart toolbar scrolls instead of clipping; chart footer labels on `#f4f2ec` use the default ink (gold measured 4.21:1); 05 readout values wrap; 03 `comparability` reads `CONFOUNDED` (guide §12.4 enum); 06 `recover` agrees with 05 on `fd_0004` (`INCONCLUSIVE · w2 pair confounded · rival 1 still open`); the 06 `Prepare next experiment` title says the hi-fi link opens the 1.1.0 fixture; the 01 / 02 legend info button gets an `aria-label`; six specs gained section 11 rows for the nine UXB ids that no spec cited (00-T22, 01-T35, 02-T37, 03-T42, 04-T13, 05-T14); 01-A10 and 04-A15 re-marked `partial`. Chrome blocks, hex sets, tokens and `support.js` are unchanged (`scratchpad/ainl/audit-p2.sh`).

Sections: 1 UXB traceability · 2 RV45 → tests · 3 VS-A…G journeys · 4 responsive 1280 / 1440 / 1680 · 5 contrast · 6 accessibility · 7 Definition of Done · 8 phase report (§24.1) · 9 verdict and open items.

2026-10-22 · V1.1 ownership update (thanhvuong) · L3 status, §1 runtime columns all NOT_RUN, §1.1 owner line, §7 `Owner V1.1` column, §9.3 split line, new §10 runtime acceptance.

## 1. UXB-T001…T100 traceability (guide §23)

Method (package A):

- Index: python over the section 11 rows of the seven specs; every `UXB-T0nn` in a row is taken, ranges (`UXB-T027–T030`, `UXB-T035–T038`) and continuations (`UXB-T013, T014`, `UXB-T077 / T078`) expanded. Section 3/9 mentions do not count as a citation.
- Spec-row mock abbreviations: **M** MATCHES · **Mc** MATCHES in copy · **P** partial · **A** ABSENT · **D** DIVERGES · **n.a.** not applicable on that screen.
- Multi-id rows with one mock cell (`04-A08`, `04-A10`, `04-A16`, `04-A20`, `05-A12`, `05-A13`, `05-A15`, `06-A07`, `06-A15`, `01-A10`) are split per id using the slash order of the cell, the spec section 9 row or a grep count; each split is marked `split`.
- `NOT_APPLICABLE_HIFI` overrides the mock cell when the pass criterion can only be decided by a DB / stream / sandbox / provider / contract assertion; the screen where the outcome would show is still named. Owners: **codex** (backend contract, Postgres, stream, retrieval), **infra** (sandbox, resource governor, load), **QA** (browser, fixture UI, real E2E through the UI).
- No status here is PASS (guide §24.1): nothing was run; a mock never goes past MOCKED (§25.4, §26.5).


| UXB id | Group | Situation | Spec rows (mock) | Screens / fixture views (grep string) | Hi-fi status | Evidence kind needed | Owner | Runtime status | Evidence ref | Commit / build | Run by |
|---|---|---|---|---|---|---|---|---|---|---|---|
| T001 | §23.2 | Cold general chat, no alpha / data | 00-A01 M · 01-A02 M · 02-A03 A | 00 `landing` `Start a conversation`; 01 `agent` `retrieval skipped · general question`; 02 none (`study` binds data) | MOCK_PARTIAL | fixture + browser + request log | QA | NOT_RUN | none | none | none |
| T002 | §23.2 | E1 formula without market data | 01-A03 A · 02-A04 A | 01, 02 — no analysis-profile view | MOCK_ABSENT | fixture + browser | QA (profile: codex) | NOT_RUN | none | none | none |
| T003 | §23.2 | E1 candles without alpha | 01-A01 M · 02-A05 M | 01 `Analyze this`; 02 `study` `source UNBOUND` | MOCKED | fixture + Postgres (no registry side effect) | QA + codex | NOT_RUN | none | none | none |
| T004 | §23.2 | Target question, source missing | 01-A04 M · 02-A06 A | 01 `recover` `profile not opened`; 02 none | MOCK_PARTIAL | fixture + browser | QA | NOT_RUN | none | none | none |
| T005 | §23.2 | Direct entry 02/03 without draft | 02-A07 M · 03-A03 A | 02 `study` cold panel `Blank study` (5 buttons); 03 none | MOCK_PARTIAL | browser | QA | NOT_RUN | none | none | none |
| T006 | §23.2 | Next version from never-run source | 06-A01 M | 06 `source` `no evidence yet` | MOCKED | fixture + browser | QA | NOT_RUN | none | none | none |
| T007 | §23.2 | Register, continue research | 03-A04 M · 04-A06 A · 06-A05 M | 03 `registered` `Prepare experiment`; 06 `registered` `Prepare next experiment`; 04 arrival not drawn | MOCK_PARTIAL | browser + receipts | QA | NOT_RUN | none | none | none |
| T008 | §23.2 | Focus chat, long analysis | 01-A09 M · 02-A08 M · 05-A06 M · 06-A15 M (split) | Expand dialog `Back to layout` on 01, 02, 05, 06 | MOCKED | browser | QA | NOT_RUN | none | none | none |
| T009 | §23.2 | Switch alpha, A response late | 01-A12 A · 02-A09 A · 03-A05 A | none; nearest pattern 02 `pv_0002 response dropped` (preview, not alpha switch) | MOCK_ABSENT | fault injection + browser | QA | NOT_RUN | none | none | none |
| T010 | §23.2 | Branch while old task running | 01-A06 P | 01 `Pin to session`, tip `a running task is never retargeted`; source / run pins absent | MOCK_PARTIAL | API + browser | QA | NOT_RUN | none | none | none |
| T011 | §23.2 | Evidence handoff + Back | 00-A08 P · 02-A10 A · 03-A06 A · 05-A07 A · 06-A15 A (split) | 00 `Pick a run` picker only; Back restore drawn nowhere | MOCK_PARTIAL | browser (resolver return context) | QA | NOT_RUN | none | none | none |
| T012 | §23.2 | Refresh while queued | 00-A03 A · 04-A07 A | would show on 00 Resume, 04 header | NOT_APPLICABLE_HIFI (codex) | Postgres unique check + browser | codex | NOT_RUN | none | none | none |
| T013 | §23.2 | Snapshot, same selected node | 00-A07 M · 02-A11 M · 03-A07 M · 04-A08 M (split) · 05-A08 M · 06-A14 M | 00 `counts as the session snapshot shows them at this revision · never recomputed here`; 04 `planned 6 · reused 2 · admitted 1 · not started 3 · skipped 0`; chip = last Activity row (VD-V50-X-3) | MOCKED | fixture snapshot + browser | QA | NOT_RUN | none | none | none |
| T014 | §23.2 | Results pinned to other node | 04-A08 A (split) · 05-A08 M | 05 `recover` `Pinned to run run_p17_probe_7f2a · A w1`; 04 `Pinned to` 0 hits | MOCK_PARTIAL | fixture + browser | QA | NOT_RUN | none | none | none |
| T015 | §23.2 | 1280/1440/1680, keyboard, contrast | 00-A10 M · 01-A16 M · 02-A12 P · 03-A08 P · 04-A09 P · 05-A09 P · 06-A16 M | `aria-live="polite"` 01–06 (1 each); inline `data-reason` 01–06 (4/7/5/6/7/8); widths 1280 / 1440 / 1680 measured (§4) | MOCK_PARTIAL | browser + contrast (P3 §4, §5) | QA (Fable P3) | NOT_RUN | none | none | none |
| T016 | §23.3 | Local pass, native gates not run | 03-A09 M | 03 `local syntax · ok · advisory` + `NOT_RUN` chip | MOCKED | fixture + browser | QA | NOT_RUN | none | none | none |
| T017 | §23.3 | Apply source + plot binding | 02-A13 P | 02 `proposal` → Apply, `pv_0002` running; preview failure absent | MOCK_PARTIAL | Postgres + browser | codex + QA | NOT_RUN | none | none | none |
| T018 | §23.3 | Proposal base conflict | 02-A14 A · 03-A10 A | conflict notice would show on 02 / 03; not drawn | NOT_APPLICABLE_HIFI (codex) | Postgres CAS | codex | NOT_RUN | none | none | none |
| T019 | §23.3 | Undo accepted edit | 02-A15 M | 02 `applied` `Undo to dr_0001` → `dr_0005` | MOCKED | fixture | QA | NOT_RUN | none | none | none |
| T020 | §23.3 | Edit registered version | 02-A16 M · 03-A11 M · 06-A06 M | 02/03 `opens a child draft`; 03 `read-only · registered bytes · edits open a child draft`; 06 `READ-ONLY`, `Create next draft` | MOCKED | API 409 + browser | QA + codex | NOT_RUN | none | none | none |
| T021 | §23.3 | Source changed, receipt old | 02-A17 A · 03-A12 M | 03 `recover` `re-check required`; 02 proposal `STALE` absent | MOCK_PARTIAL | fixture | QA | NOT_RUN | none | none | none |
| T022 | §23.3 | Exact source already registered | 03-A13 A · 06-A07 A (split, 06 §9 row ABSENT) | would show on 03 / 06 registration step | MOCK_ABSENT | real QuantBT Import | codex + QA | NOT_RUN | none | none | none |
| T023 | §23.3 | Register before evidence | 03-A14 M · 06-A02 M | 03 `none required for a DRAFT`; 06 `Register 1.2.0` | MOCKED | real QuantBT Import | codex + QA | NOT_RUN | none | none | none |
| T024 | §23.3 | Semver conflict / duplicate source | 03-A15 P · 06-A07 P (split) | 03 `semver · registry reason` (placeholder); 06 `a failed gate registers nothing and names its reason`; failure state absent | MOCK_PARTIAL | real QuantBT Import | codex + QA | NOT_RUN | none | none | none |
| T025 | §23.3 | Parse TTL expired | 03-A16 A | 03 view not drawn (VD-V50-03-9) | MOCK_ABSENT | real QuantBT Import | codex + QA | NOT_RUN | none | none | none |
| T026 | §23.3 | `plots` in output v1 | 02-A18 A · 03-A17 A | rejection would show on 02 / 03 Problems | MOCK_ABSENT | real analyzer | codex + QA | NOT_RUN | none | none | none |
| T027 | §23.3 | Artifact crash before metadata | 02-A19 A | — | NOT_APPLICABLE_HIFI (codex) | fault injection + Postgres | codex | NOT_RUN | none | none | none |
| T028 | §23.3 | Artifact crash after commit | 02-A19 A | — | NOT_APPLICABLE_HIFI (codex) | fault injection + Postgres | codex | NOT_RUN | none | none | none |
| T029 | §23.3 | Unknown fields / invalid unions | 01-A13 A · 02-A19 A · 03-A18 A | — | NOT_APPLICABLE_HIFI (codex) | contract test (C02) | codex | NOT_RUN | none | none | none |
| T030 | §23.3 | Large ids, decimal metrics | 02-A19 A | 0 vs absence would show in 05 metric cells | NOT_APPLICABLE_HIFI (codex) | contract test + browser render | codex + QA | NOT_RUN | none | none | none |
| T031 | §23.4 | Plan with unresolved source/runtime | 04-A10 M (split) | 04 `recover` `INCOMPLETE` rev 1 | MOCKED | fixture | QA | NOT_RUN | none | none | none |
| T032 | §23.4 | Complete plan, no worker | 04-A10 M (split) | 04 `agent` `nothing has been submitted`; drawer `RUNNING → WAITING_APPROVAL → WAITING_RESOURCE` | MOCKED | fixture | QA | NOT_RUN | none | none | none |
| T033 | §23.4 | Colour / pane change | 02-A20 A · 04-A11 A | digest in Details drawer; no colour-change view | NOT_APPLICABLE_HIFI (codex) | contract / unit | codex | NOT_RUN | none | none | none |
| T034 | §23.4 | Source / pins / window / cost change | 04-A11 A | new revision would show on 04 plan card | NOT_APPLICABLE_HIFI (codex) | unit + fixture | codex | NOT_RUN | none | none | none |
| T035 | §23.4 | Intended source difference | 04-A12 A | 04 plan comparability not drawn | MOCK_ABSENT | fixture (C03) | QA (comparator: codex) | NOT_RUN | none | none | none |
| T036 | §23.4 | Pair differs in fee outside design | 03-A19 M · 04-A12 A | 03 `recover` `comparability` `CONFOUNDED` + `confounded by` row (P3 fix, A-10); 04 plan comparability not drawn | MOCK_PARTIAL | fixture (C03) | QA (comparator: codex) | NOT_RUN | none | none | none |
| T037 | §23.4 | Reuse near-match | 04-A12 A | 04 plan reuse rows; near-match not drawn | MOCK_ABSENT | fixture (C03) | QA (matcher: codex) | NOT_RUN | none | none | none |
| T038 | §23.4 | Reuse lost ACL / retention | 04-A12 A | 04 manifest `"on_reuse_unavailable": "PAUSE_FOR_REVIEW"` only; state not drawn | MOCK_ABSENT | fixture | QA (policy: codex) | NOT_RUN | none | none | none |
| T039 | §23.4 | Batch 6 nodes, 2 reuse | 04-A13 M | 04 `planned 6 · reused 2 · admitted 1 · not started 3 · skipped 0` | MOCKED | fixture (C03, C05) | QA | NOT_RUN | none | none | none |
| T040 | §23.4 | Register idempotent, run API not | 04-A14 A | — | NOT_APPLICABLE_HIFI (codex) | Postgres + feature flag | codex | NOT_RUN | none | none | none |
| T041 | §23.4 | Double-click approve | 04-A14 A | button lock on 04 (04 §9) not drawn | NOT_APPLICABLE_HIFI (codex) | Postgres + browser | codex | NOT_RUN | none | none | none |
| T042 | §23.4 | Same key, different payload | 04-A14 A | — | NOT_APPLICABLE_HIFI (codex) | Postgres | codex | NOT_RUN | none | none | none |
| T043 | §23.4 | Concurrent workers, same node | 04-A14 A | — | NOT_APPLICABLE_HIFI (codex) | Postgres | codex | NOT_RUN | none | none | none |
| T044 | §23.4 | Timeout after native commit | 04-A15 M | 04 `recover` `submit outcome unknown`, `receipt not persisted · reconcile with the run source before any retry` | MOCKED | fault injection + Postgres | codex + QA | NOT_RUN | none | none | none |
| T045 | §23.4 | 404 from eventual lookup | 04-A15 P (P3) | same chip; `404` 0 hits in 04 (A-13: 04-A15 re-marked partial) | MOCK_PARTIAL | fault injection | codex + QA | NOT_RUN | none | none | none |
| T046 | §23.4 | Grant expires before admission | 04-A16 P → M (split) | 04 `recover` `approval EXPIRED 14:34Z · the admitted run keeps running · 3 not started are blocked` | MOCKED | fault injection | codex + QA | NOT_RUN | none | none | none |
| T047 | §23.4 | Revoke during dispatch race | 04-A16 P → A (split) | `revoke` 0 hits in 04 | NOT_APPLICABLE_HIFI (codex) | Postgres race | codex | NOT_RUN | none | none | none |
| T048 | §23.4 | Pause while request in flight | 04-A16 P (split) | 04 Pause title `never freezes a running run`; in-flight receipt not drawn | MOCK_PARTIAL | fault injection + browser | codex + QA | NOT_RUN | none | none | none |
| T049 | §23.4 | Re-approve remaining after unknown | 04-A17 M | 04 `Review remaining work` title `reused and admitted nodes keep their keys`; `Run the rest` disabled `APPROVAL_EXPIRED` | MOCKED | fixture (C05) | QA | NOT_RUN | none | none | none |
| T050 | §23.4 | Deliberate rerun, same config | 04-A18 A | rerun-as-new-intent not drawn on 04 | MOCK_ABSENT | fixture | QA | NOT_RUN | none | none | none |
| T051 | §23.5 | Out-of-order upstream events | 04-A19 A | — | NOT_APPLICABLE_HIFI (codex) | stream test | codex | NOT_RUN | none | none | none |
| T052 | §23.5 | Duplicate SSE events | 04-A19 A | — | NOT_APPLICABLE_HIFI (codex) | stream test | codex | NOT_RUN | none | none | none |
| T053 | §23.5 | Cursor expired / gap | 04-A19 A | — | NOT_APPLICABLE_HIFI (codex) | stream test | codex | NOT_RUN | none | none | none |
| T054 | §23.5 | Commit order ≠ allocated id | 04-T13 (P3) | 04 §11 row 04-T13 (A-1) | NOT_APPLICABLE_HIFI (codex) | Postgres + stream test | codex | NOT_RUN | none | none | none |
| T055 | §23.5 | Worker lease expiry, process alive | 04-T13 (P3) | 04 §11 row 04-T13 (A-2) | NOT_APPLICABLE_HIFI (codex) | Postgres + worker fault | codex | NOT_RUN | none | none | none |
| T056 | §23.5 | Provider failure before tool | 01-A10 M (split) | 01 `recover` `provider unavailable`, `Retry when you are ready` | MOCKED | fault injection (provider) | QA + codex | NOT_RUN | none | none | none |
| T057 | §23.5 | Provider failure after tool | 01-A10 P (P3 split) · 02-A27 A | after-tool case 0 hits in 01 (A-11: cell split) | MOCK_ABSENT | fault injection (provider) | QA + codex | NOT_RUN | none | none | none |
| T058 | §23.5 | Review provider fails after engine | 05-A10 M | 05 `recover` `Retry review` | MOCKED | fixture (C08) + fault injection | QA | NOT_RUN | none | none | none |
| T059 | §23.5 | Login expiry / re-auth | 04-A20 A (split) | `re-auth`, `access changed` 0 hits in 04 | MOCK_ABSENT | browser + auth fault | QA | NOT_RUN | none | none | none |
| T060 | §23.5 | Stop agent while run running | 04-A20 M (split) | 04 `stops the agent · run_p17_probe_7f2a keeps running · cancel run only from Run Progress`; 01/02/05/06 `cancel run · NOT_AVAILABLE` | MOCKED | browser + task ack | QA | NOT_RUN | none | none | none |
| T061 | §23.6 | Terminal run, evidence pending | 04-A21 P · 05-A11 M | 05 `PENDING_RUN_EVIDENCE` (9 hits) | MOCK_PARTIAL | fixture (C05) | QA | NOT_RUN | none | none | none |
| T062 | §23.6 | Historical Hub + current-source series | 05-A12 M (split) | 05 `Read historical lane`; `409 RESEARCH_CURRENT_SOURCE_CONFLICT · PENDING_RETENTION` | MOCKED | fixture (C06) | QA | NOT_RUN | none | none | none |
| T063 | §23.6 | Hub / series revision differ | 05-A12 A (split) | refetch / coherent pin not drawn | MOCK_ABSENT | fixture (C06) | QA | NOT_RUN | none | none | none |
| T064 | §23.6 | Fixed p17 experiment | 05-A13 M (split) · 06-A13 M | 05 `NOT_APPLICABLE · fixed windows`; 05 / 06 `@window` | MOCKED | fixture | QA | NOT_RUN | none | none | none |
| T065 | §23.6 | WFO per-fold selection | 05-A13 A (split) | no WFO view (fixture is fixed windows) | MOCK_ABSENT | fixture | QA | NOT_RUN | none | none | none |
| T066 | §23.6 | Mode 5 / full-sample calibration | 05-A13 A (split) | not drawn | MOCK_ABSENT | fixture | QA | NOT_RUN | none | none | none |
| T067 | §23.6 | TRADE_COUNT position regimes | 05-A14 M | 05 `regimes` | MOCKED | fixture (C06) | QA | NOT_RUN | none | none | none |
| T068 | §23.6 | Sampled equity series | 05-A14 M | 05 `WFO equity` → `NOT_APPLICABLE · fixed windows` (render only) | MOCKED | fixture | QA | NOT_RUN | none | none | none |
| T069 | §23.6 | Pending / no-ref assessment | 05-A15 M (split) · 06-A03 M | 05 `waiting for evidence`; 06 `dc_0002 · ACCEPT_FOR_NEXT_TEST` | MOCKED | schema test + fixture (C07) | QA + codex | NOT_RUN | none | none | none |
| T070 | §23.6 | User accepts deprioritize | 05-A15 n.a. (split) · 06-A08 A | 06 `Deprioritize with a reason` offered; accepted state not drawn | MOCK_ABSENT | API + DB assertion | QA + codex | NOT_RUN | none | none | none |
| T071 | §23.6 | Concurrent profile decisions | 06-A09 A | reload / diff / merge on 06 not drawn | NOT_APPLICABLE_HIFI (codex) | Postgres race | codex | NOT_RUN | none | none | none |
| T072 | §23.6 | `supersedes` ≠ research parent | 06-A10 M | 06 `derived_from_source` | MOCKED | API + browser | QA | NOT_RUN | none | none | none |
| T073 | §23.6 | RAG top-k partial history | 05-A16 A | 05 drawer `retrieval · profile + 2 findings · 0.3 s`; `PARTIAL` 0 hits | MOCK_ABSENT | retrieval test + browser | codex + QA | NOT_RUN | none | none | none |
| T074 | §23.6 | ACL / cutoff on retrieval / cache | 00-A04 A · 05-A16 A | — | NOT_APPLICABLE_HIFI (codex) | retrieval test, two-workspace fixture | codex | NOT_RUN | none | none | none |
| T075 | §23.6 | Future info via summary / note | 06-A04 M | 06 `EXPOSURE_REQUIRES_REVIEW · holdout not read · per evaluation unit` | MOCKED | exposure ledger test | codex + QA | NOT_RUN | none | none | none |
| T076 | §23.6 | Branch after holdout read | 06-A04 M | 06 `Branch` title `exposure carried · holdout not reset` | MOCKED | exposure ledger test | codex + QA | NOT_RUN | none | none | none |
| T077 | §23.6 | Prefix perturbation | 02-A21 A · 03-A20 A | — | NOT_APPLICABLE_HIFI (codex) | real loader | codex | NOT_RUN | none | none | none |
| T078 | §23.6 | HTF / timezone / range boundary | 02-A21 A · 03-A20 A | — | NOT_APPLICABLE_HIFI (codex) | real loader | codex | NOT_RUN | none | none | none |
| T079 | §23.6 | Overlapping / censored events | 02-A22 M | 02 event study columns `censored`, `overlapping` | MOCKED | fixture + real data | QA + codex | NOT_RUN | none | none | none |
| T080 | §23.6 | Reused run in two experiments | 05-A17 M · 06-A11 A | 05 `2 reused · 3 admitted · 1 skipped`; 06 not drawn | MOCK_PARTIAL | fixture | QA | NOT_RUN | none | none | none |
| T081 | §23.7 | Pan / zoom overlap, same anchor | 02-A23 D | 02 Plots lacks timestamp rule / alignment (02 §6) | MOCK_ABSENT | real preview + browser | QA + codex | NOT_RUN | none | none | none |
| T082 | §23.7 | `close` vs `close[:-1]` binding | 02-A23 D · 03-A21 Mc | 03 Plots `close[:-1]` (14 hits) | MOCK_PARTIAL | real preview | codex + QA | NOT_RUN | none | none | none |
| T083 | §23.7 | Coarse TF event marker | 02-A24 A | not drawn | MOCK_ABSENT | contract + browser | QA | NOT_RUN | none | none | none |
| T084 | §23.7 | Annotation / threshold drag | 02-A24 A | not drawn | MOCK_ABSENT | browser + request log | QA | NOT_RUN | none | none | none |
| T085 | §23.7 | Executable chart patch from model | 02-A24 A | — | NOT_APPLICABLE_HIFI (codex) | schema / security test | codex | NOT_RUN | none | none | none |
| T086 | §23.7 | Sandbox no network / secrets | 02-A25 Mc | 02 `recover` copy `sandbox wall limit`; `egress` 0 hits | NOT_APPLICABLE_HIFI (infra) | sandbox | infra | NOT_RUN | none | none | none |
| T087 | §23.7 | CPU / RAM / pids / wall stress | 02-A25 Mc | 02 `analysis timed out`, `output truncated` | NOT_APPLICABLE_HIFI (infra) | sandbox | infra | NOT_RUN | none | none | none |
| T088 | §23.7 | Job needs 4 GiB, 2 GiB free | 04-A22 A | 04 `quota` view, `waiting for resource` (9 hits) | NOT_APPLICABLE_HIFI (infra) | resource test | infra | NOT_RUN | none | none | none |
| T089 | §23.7 | Manual + AI contention | 04-A22 A | 04 `quota` view | NOT_APPLICABLE_HIFI (infra) | resource test | infra | NOT_RUN | none | none | none |
| T090 | §23.7 | 10–20 sessions, queues, reconnect | 04-T13 (P3) | 04 §11 row 04-T13 (A-3) | NOT_APPLICABLE_HIFI (infra) | load test | infra | NOT_RUN | none | none | none |
| T091 | §23.7 | Budget release retry / unknown | 04-T13 (P3) | 04 §11 row 04-T13 (A-4) | NOT_APPLICABLE_HIFI (codex) | Postgres ledger | codex | NOT_RUN | none | none | none |
| T092 | §23.7 | Heavy slot holder, other ACL | 00-A04 A | 00 Resume / jobs would hide it | NOT_APPLICABLE_HIFI (codex) | two-workspace fixture | codex | NOT_RUN | none | none | none |
| T093 | §23.7 | Unauthorised provider fallback | 01-A11 A | 01 egress consent not drawn; 06 `Switch provider` disabled (not cited) | NOT_APPLICABLE_HIFI (codex) | policy test (provider) | codex | NOT_RUN | none | none | none |
| T094 | §23.7 | Prompt injection in docs / code / log | 01-T35 A · 02-T37 A (P3) | rows added (A-5); no injected-text fixture drawn | MOCK_ABSENT | security test (provider) | codex | NOT_RUN | none | none | none |
| T095 | §23.7 | Capsule refs-only export | 06-A12 Mc | 06 `refs only · ACL, egress and redaction checked`; egress receipt id absent | NOT_APPLICABLE_HIFI (codex) | egress / redaction test | codex | NOT_RUN | none | none | none |
| T096 | §23.7 | Deep-link arbitrary URL | 00-A09 A | 00 §9 `stay on 00`; not drawn | NOT_APPLICABLE_HIFI (codex) | resolver contract test | codex | NOT_RUN | none | none | none |
| T097 | §23.7 | Markdown / artifact sanitize | 01-T35 A · 02-T37 A (P3) | rows added (A-6); sanitizing not drawn | MOCK_ABSENT | browser XSS test | QA | NOT_RUN | none | none | none |
| T098 | §23.7 | Feature-flag rollback | 00-T22 A (P3) | row added (A-7); `capability` cards only | MOCK_ABSENT | flag test + browser | codex + QA | NOT_RUN | none | none | none |
| T099 | §23.7 | Imported SMA real E2E | 03-T42 (P3) | row added (A-8); fixture receipts only | NOT_APPLICABLE_HIFI (codex, QA) | real QuantBT + Postgres + browser | QA + codex | NOT_RUN | none | none | none |
| T100 | §23.7 | Built-in Delta regression | 05-T14 (P3) | row added (A-9) | NOT_APPLICABLE_HIFI (codex, QA) | real QuantBT + Postgres + browser | QA + codex | NOT_RUN | none | none | none |

Citation count after P3: 100 of 100 ids are cited by at least one section 11 row (91 before P3; the 9 former UNMAPPED ids got rows 00-T22, 01-T35, 02-T37, 03-T42, 04-T13, 05-T14). NOT_APPLICABLE_HIFI overrides a MATCHES-type cell for 3 ids (T086, T087, T095, all "in copy").

### 1.1 Summary per guide group

| Group | Ids | MOCKED | MOCK_PARTIAL | MOCK_ABSENT | NOT_APPLICABLE_HIFI | UNMAPPED (after P3) |
|---|---|---|---|---|---|---|
| §23.2 UX and context | 15 | 4 | 8 | 2 | 1 | 0 |
| §23.3 Source, schema, artifact | 15 | 4 | 3 | 3 | 5 | 0 |
| §23.4 Compiler and admission | 20 | 6 | 3 | 4 | 7 | 0 |
| §23.5 Stream and recovery | 10 | 3 | 0 | 2 | 5 | 0 |
| §23.6 Evidence, memory, causal | 20 | 9 | 2 | 5 | 4 | 0 |
| §23.7 Chart, resources, security | 20 | 0 | 1 | 6 | 13 | 0 |
| **Total** | **100** | **26** | **17** | **22** | **35** | **0** |

NOT_APPLICABLE_HIFI by owner: codex 28 · infra 5 (T086–T090) · codex + QA 2 (T099, T100). Package A before the P3 rows: MOCKED 27 · MOCK_PARTIAL 16 · MOCK_ABSENT 19 · NOT_APPLICABLE_HIFI 29 · UNMAPPED 9.

V1.1 owners: codex rows → T; infra T086–T090 → T within granted resources, Q for new grants; T099 and T100 → T runs, Bobby accepts. Source: `OWNERSHIP_AND_GAPS.md` §4a rows NAH §23.2–§23.7.

### 1.3 Spec acceptance ids without a UXB test (P4 double-check)

Five acceptance rows exist only at spec level; no UXB id maps to them, so their status is the spec §11 `mock` column: 00-A02, 01-A05, 02-A01, 03-A01, 03-A02. They stay spec-level evidence (guide §6.x acceptance bullets) and are not counted in §1.1.

## 2. RV45 → tests (guide §23.8)

| Review item | Tests (guide §23.8) | n | MOCKED | MOCK_PARTIAL | MOCK_ABSENT | NOT_APPLICABLE_HIFI | UNMAPPED (after P3) | VD-V50 ids that implement it (03_BE §4.11) |
|---|---|---|---|---|---|---|---|---|
| RV45-01 state consistency | T012–T014, T044, T051–T054, T061 | 9 | 2 (T013, T044) | 2 (T014, T061) | 0 | 5 (T012, T051–T054) | 0 | VD-V50-X-3; VD-V50-04-5 (C05 shape) |
| RV45-02 source-independent analysis | T001–T006 | 6 | 2 (T003, T006) | 3 (T001, T004, T005) | 1 (T002) | 0 | 0 | VD-V50-01-6, VD-V50-01-1, VD-V50-02-2 |
| RV45-03 evidence vs decision | T069–T076, T080 | 9 | 4 (T069, T072, T075, T076) | 1 (T080) | 2 (T070, T073) | 2 (T071, T074) | 0 | VD-V50-06-2, VD-V50-06-3 (01_IA §9, CL-36) |
| RV45-04 DRAFT before evidence | T022–T026, T099 | 6 | 1 (T023) | 1 (T024) | 3 (T022, T025, T026) | 1 (T099) | 0 | VD-V50-03-1; VD-V50-06-1 (06 §12) |
| RV45-05 grant / runtime / admission | T031–T050, T055, T059–T060 | 23 | 7 | 3 (T036, T045, T048) | 5 (T035, T037, T038, T050, T059) | 8 (T033, T034, T040–T043, T047, T055) | 0 | VD-V50-04-2, 04-3, 04-5 and X-8 (A-14: no new id; `03_BE` §4.11 P3 note) |
| RV45-06 windows / folds | T064–T066, T078–T080 | 6 | 2 (T064, T079) | 1 (T080) | 2 (T065, T066) | 1 (T078) | 0 | VD-V50-X-7; VD-V50-05-2 |
| RV45-07…09 focus / accessibility | T008, T011, T015, T081–T085 | 8 | 1 (T008) | 3 (T011, T015, T082) | 3 (T081, T083, T084) | 1 (T085) | 0 | VD-V50-X-5 (07); VD-V50-X-2, X-10 (09) |

RV45-05 MOCKED = T031, T032, T039, T044, T046, T049, T060 (T045 partial after A-13). T080 sits in both RV45-03 and RV45-06 (as in §23.8); rows are not summed.

## 3. Journeys VS-A…VS-G on the hi-fi (guide §22)

### 3.1 VS-A — no alpha → analysis → hypothesis (guide §22.1)

- **Given** a user with data / analysis rights, a new session, no alpha, version or run.
- **When** they ask about long-wick candles and volume, pick snapshot / symbol / clock / range, and approve the analysis scope when needed.
- **Then** E1 makes an analysis artifact (selection, coverage, code, env, usage), shows observations and counterexamples, registers nothing, creates no canonical run; follow-up continues in focus chat.

| Step | Screen · fixture view | Control (exact label) | What the mock shows (exact strings) | Spec row(s) | Mock state |
|---|---|---|---|---|---|
| A1 | 00 `landing` | `Start a conversation` | `opens 01 · composer first`; link `FILES["01"] + "#empty"` | 00-A01, 01-T34 | MOCKED (00-A01) |
| A2 | 01 `empty` | composer `Send` (textarea `Message`) | `Ask anything: no alpha, data or run is needed to start.` | 01-A02, 01-T02 | MOCKED (01-A02) |
| A3 | 01 `empty` / `agent` | `Choose data` card → `crypto-binance-1m` · `BTCUSDT` · `1h` | `E1 read`, `imported execution · qualified`; Activity `context updated` | 01-T03, 01-T33, 01-A15 | MOCKED (01-T33) |
| A4 | 02 `ask-region` | rail `Rectangle` (Ask this range) | `[2024-02-20T00:00Z, 2024-02-24T00:00Z)` + snapshot `fixture-600 · seed 20261008` | 02-T06, 02 §3 alt. | MOCKED (02-T06) |
| A5 | 01 `agent` (data picked) | `Analyze this` | enabled, title `analysis.execute · E1 within the analysis allowance`; click = `m.quietClick` noop, no artifact on 01 | 01-A01 | MOCK_PARTIAL |
| A6 | 01 / 02 | (scope approval) | only drawer `approvals` `none · analysis within quota` (02); no `WAITING_APPROVAL` scope prompt | 01 §9 "Allowance exceeded" | MOCK_ABSENT |
| A7 | 02 `agent` | composer question, then `Open code` | `Does a long lower wick with above-average volume mean anything here?` → `Analysis artifact` `an_0007` `REVIEW_READY`, rows `coverage`, `selection` `all matches · no cherry-pick`, `counterexamples`, usage `0.4 s cpu · 61 MiB · receipt an_0007`; Expand code + `context pack · three layers` + event study | 02-T13, 02-A22 | MOCKED (02-T13) |
| A8 | 02 `study` | `Continue analysis` | `an_0006`, `source` `UNBOUND · not needed for E1`, `an E1 analysis needs data only` | 02-A05, 02-A26, 02-T32 | MOCKED (02-A26) |
| A9 | 02 `agent` | `Find counterexamples` | `counterexamples` row; `This is exploratory, not evidence.` | 02-A02, 02-A22 | MOCKED (02-A22) |
| A10 | 02 `study` / `agent` | Actions `Quick QuantBT probe` (disabled) | Context `0 of 1 heavy · 0 new runs`; reason `SOURCE_UNBOUND` | 02-A05, VD-V50-02-7 | MOCKED (02-A05) |
| A11 | 02 `agent` | `Expand` → `Back to layout` | `Conversation · expanded` with composer, same draft text | 02-A08, 02-T16 | MOCKED (02-A08) |

**Evidence the guide requires that a hi-fi cannot give:** request / response, analysis manifest, DB assertions that Import / Run had no side effects, peak memory, UI snapshot on real data — NOT_APPLICABLE_HIFI (owner: codex for API / DB, infra for memory, QA for the journey).

Hi-fi coverage: **9 of 11 steps MOCKED** (1 MOCK_PARTIAL, 1 MOCK_ABSENT). Gaps: P3-OPEN-B-1, P3-OPEN-B-2.

### 3.2 VS-B — refactor `vol_len` → real QuantBT probe (guide §22.2)

- **Given** the SMA sample source accepted by the current runtime, valid pins, full baseline / candidate provenance.
- **When** a candidate splits out `vol_len`, E2 parity runs at `vol_len = slow`, Register DRAFT, a fixed probe from an admitted recipe is prepared, approved and run.
- **Then** source / output / params follow the contract; the run binding keeps exact source / data / runtime; evidence is read through the API; target preview is not relabelled as fills; conclusions stay in probe scope.

| Step | Screen · fixture view | Control (exact label) | What the mock shows (exact strings) | Spec row(s) | Mock state |
|---|---|---|---|---|---|
| B1 | 02 `proposal` | `Build` + `Send` | `Give the volatility gate its own window instead of reusing slow.` → `Source change` `Own window for the gate` `PROPOSED`, `pp_0001 · base dr_0001 · payload sha256:5e1f…` | 02-T02 | MOCKED (02-T02) |
| B2 | 02 `proposal` → `applied` | `Apply change` | `dr_0002 · 1.1.0 · from the apply receipt`, `not run · Check in 03`, later `pv_0003 · current · pv_0002 response dropped` | 02-T03, 02-T33, 02-A13 | MOCKED (02-T03) |
| B3 | 02 → 03 | `Next: check the candidate → 03 Refine` (text) + strip `03 Refine` | plain link to 03 default `clean`; no revision ref carried | 02 §10, 03-A06 | MOCK_PARTIAL |
| B4 | 03 `agent` | `Test this claim` | `E2 parity` `vt_0001` `PASS`, tolerance `exact · bar for bar`, not covered `vol_len 24 behaviour · other symbols and clocks · the live loader` | 03-T37, 03-A22 | MOCKED (03-T37) |
| B5 | 03 `clean` | `Check candidate` | gate line (composed) `… · 7 PASS · all_pass true · expires 14:32Z …`; dashed `local syntax · ok · advisory` | 03-T06, 03-A09 | MOCKED (03-T06) |
| B6 | 03 `clean` → `registered` | `Review registration` → `Register DRAFT` | card `Registration` `NOT_REGISTERED`, `none required for a DRAFT`, `registration only · no run, no activation` → `av_sma_regime_example_1_1_0`, `Import receipt · replayed false` | 03-T38, 03-T39, 03-A14 | MOCKED (03-T38) |
| B7 | 03 `registered` → 04 `review` | `Prepare experiment` | `goVerify` plain link to 04; 04 shows `#1 probe p17`, `1 new run · p17 fixed · 1 trial · CPU 120 s`, stage `register DRAFT`, drawer `recipe p17 fixed` | 03-A04, 04-T01 | MOCKED (03-A04) |
| B8 | 04 `review` → `intent` | `Approve & run` | `202 · dispatch intent · not a run`; run `UNBOUND`; `preflight · not created · the dispatcher takes it at dispatch, after approval` | 04-T02, 04-A02 | MOCKED (04-A02) |
| B9 | 04 `running` | (none) | `pf_a1b2c3`; `run_p17_probe_7f2a admitted · sealing next`; `Run admitted. Evidence is readable after sealing; nothing to report yet.` | 04-T01, 04-A01 | MOCKED (04-A01) |
| B10 | 05 `available` | `Open in Evidence Hub` | `TRADE_COUNT <value> regimes · ev_p17_7f2a_r1`, Layers `target preview is never a fill`, `limits` `1 trial · 1 window · no OOS claim · fill timing inferred` | 05-A14, 05-A18 | MOCKED (05-A18) |

**Evidence the guide requires that a hi-fi cannot give:** exact `.py` and digest, native parse / gate / register / preflight / run receipts, requested-spec, outputs and series published by the source, the actual UI bound to that run; the guide forbids a synthetic visual fixture in place of real engine integration — NOT_APPLICABLE_HIFI (owner: codex + Research authority; QA for the browser run).

Hi-fi coverage: **9 of 10 steps MOCKED** (1 MOCK_PARTIAL). Gap: P3-OPEN-B-3.

### 3.3 VS-C — mini batch, 6 nodes, 2 reuse, crash + expiry (guide §22.3)

- **Given** B / A / C × w1 / w2, 2 exact-reuse baselines, 4 new nodes, one heavy slot.
- **When** after A / w1 admission a timeout hits before the AI gets the receipt; the user reconnects; the grant expires before the next child.
- **Then** canonical lookup finds the run; 2 reused + 1 admitted + 3 not started, 0 duplicates; the expired grant blocks new children; the user re-approves the remaining scope only.

| Step | Screen · fixture view | Control (exact label) | What the mock shows (exact strings) | Spec row(s) | Mock state |
|---|---|---|---|---|---|
| C1 | 04 `recover` | `Approve batch` (disabled) | `Three filters, two windows. Cheapest check first, then the rest.`; `pl_0002 · rev 1` `INCOMPLETE`; `PLAN_INCOMPLETE · resolve runtime, snapshot, cutoff` | 04-T09, 04-A10 | MOCKED (04-A10) |
| C2 | 04 `recover` | `Approve batch` / `Cheapest check first` | rev 2 `READY_TO_APPROVE`, `planned 6 · reused 2 · admitted 0 · not started 4 · skipped 0`, `4 new runs · fixed windows w1 · w2 · no folds · serial on 1 heavy slot` | 04-A13, 04-A04 | MOCKED (04-A13) |
| C3 | 04 `recover` | (story) | rev 3 `202 · dispatch intent · not a run`; JIT `8 of 8` nothing submitted | 04-A02 | MOCKED (04-A02) |
| C4 | 04 `recover` | (fault, no button) | `submit outcome unknown` `request sent 14:32Z · reconciling`; `I will not resend; reconciling with the run source first.` | 04-A15 | MOCKED (04-A15, story) |
| C5 | 04 `recover` | (automatic reconcile) | `Reconciled: A on w1 was admitted as run_p17_probe_7f2a and is running.`; `planned 6 · reused 2 · admitted 1 · not started 3 · skipped 0` | 04-A03, 04-A13 | MOCKED (04-A03) |
| C6 | 04 `recover` | `Run the rest` (disabled) | inline `APPROVAL_EXPIRED`; `EXPIRED 14:34Z` | 04-A05, 04-A17 | MOCKED (04-A05) |
| C7 | 00 `landing` → 04 `#recover` | `Resume →` (row `04 Verify`) | row `remaining work needs a new approval`, `6 planned · 2 reused · 1 admitted · 3 not started · 0 skipped`, `snapshot 42 · 14:15Z`; hash `#recover` | 00-A07, 04-T01 | MOCKED (00-A07) |
| C8 | 04 `recover` | (read) | dock `A w1 · node 3 of 6`; chip `awaiting approval`; same counts on card, dock, popover | 04-A08, 04-T09 | MOCKED (04-A08) |
| C9 | 04 `recover` | `Review remaining work` (header + card) | title `… asks a new approval · reused and admitted nodes keep their keys`; no handler (`primaryClick: undefined`); rev 4 approval appears only on 05 `recover` popover `rev 4 remaining work approved on 04` | 04-A17 | MOCK_PARTIAL |
| C10 | — | — | event order / gap / duplicate across reconnect not drawn | 04-A19, 04-A07 | MOCK_ABSENT |

**Evidence the guide requires that a hi-fi cannot give:** fault-injection timeline with crashes at several points (not only a client timeout before send), command / run unique-constraint checks, resource ledger before / after, FE snapshot of the same scope in chat / header / Results, events across reconnect — NOT_APPLICABLE_HIFI (owner: codex + Research authority; QA for fault injection).

Hi-fi coverage: **8 of 10 steps MOCKED** (1 MOCK_PARTIAL, 1 MOCK_ABSENT). Gap: P3-OPEN-B-4.

### 3.4 VS-D — evidence → assessment → decision → child (guide §22.4)

- **Given** at least one experiment with outcomes and real evidence enough to answer its question; INCONCLUSIVE is allowed.
- **When** review reads one lane / revision, compares two competing mechanisms, the user picks "keep testing" or "pause", and a child is created.
- **Then** observations carry refs; assessment never exceeds its source; the decision only redirects research; the child inherits no PnL / claim; Prepare next experiment goes straight on when valid.

| Step | Screen · fixture view | Control (exact label) | What the mock shows (exact strings) | Spec row(s) | Mock state |
|---|---|---|---|---|---|
| D1 | 05 `available` | (read) | `Probe readout · historical lane`; `sourced` `TRADE_COUNT <value> regimes · ev_p17_7f2a_r1`; `assessment` `INCONCLUSIVE · one window, no rival separated` | 05-A18, 05-A02 | MOCKED (05-A18) |
| D2 | 05 `available` | lane select (`Evidence lane`) | Context `lane` `historical · PORTAL_PERSISTED_RESEARCH`, revision `p13h1_…`; `lanes are never combined` | 05-A08, 05-A12 | MOCKED (05-A08) |
| D3 | 05 `available` / `recover` | (read) | `rivals` `rival 1 · entry filter not varied`; `pair` `A w2 × B w2 · CONFOUNDED`; `INCONCLUSIVE · w2 pair confounded · rival 1 open` | 05-A03, 05-A15 | MOCKED (05-A03) |
| D4 | 05 `available` / `agent` | `Save lesson` | title `records the observation with its evidence ref · no judgement · POST /observations`; handler `on: undefined`; `Lesson saved as fd_0003` is static in `agent` | 05 §5 | MOCK_PARTIAL |
| D5 | 05 → 06 | `Next: open evidence → 06 Next` (text) + strip `06 Next` | plain link; no evidence / assessment ref carried; 06 opens `lineage` | 05 §10, 06-A15 | MOCK_PARTIAL |
| D6 | 06 `agent` | (read) | `Decision proposal` `dc_0002` `ACCEPT_FOR_NEXT_TEST`; `PENDING · none rejected`; `rejects nothing · source unchanged · no new run`; `expected revision 9`; `Nothing is appended yet` | 06-A03, 06-T08 | MOCKED (06-A03) |
| D7 | 06 `agent` / `source` | `Accept decision` · `Reject` · `Stop research here` · `Deprioritize with a reason` | all `this.noop` / no handler; accepted state (ACCEPTED, profile revision +1) not drawn | 06-A08, 06-A09 | MOCK_PARTIAL |
| D8 | 06 `recover` | `Accept decision` (noop) | `dc_0003` `REVISE`, `supersedes` `dc_0002 · on accept · reason: fd_0004 inconclusive · rival 1 still open` (P3 fix, B-6: agrees with 05 `INCONCLUSIVE · w2 pair confounded · rival 1 open`) | 06-T09, CL-37 | MOCKED (06-T09) |
| D9 | 06 `lineage` | (read) / Actions `Keep this, try another direction` | `Source change` `Re-declare vol_len grid`; child `derived_from_source 1.1.0` | 06-T01, 06-A10 | MOCKED (06-A10) |
| D10 | 06 `source` / `registered` | (read) | `the parent run run_p17_probe_7f2a is not inherited`; `UNBOUND · no run of 1.2.0 yet` | 06-A01 | MOCKED (06-A01) |
| D11 | 06 `lineage` → `registered` | `Register 1.2.0` → `Register DRAFT` | dialog `Register 1.2.0`: `review the diff, then register`, `not required · dr_0004 has no run`, `registry DRAFT · the id comes from the Import receipt` → `av_sma_regime_example_1_2_0` | 06-T13, 06-A02 | MOCKED (06-T13) |
| D12 | 06 `registered` → 04 | `Prepare next experiment` | `toPrepare` plain link to 04 default `review`, which binds `av_sma_regime_example_1_1_0` / `dr_0002 · 1.1.0`; the title now says `hi-fi link opens the 1.1.0 fixture of 04` (P3, B-7) | 06-A05, 06-T13 | MOCK_PARTIAL |

**Evidence the guide requires that a hi-fi cannot give:** complete readout data, numeric / ref validator, profile revisions and edges, exposure closure, screens 05–06 on real data; happy path not all `PENDING_*` — NOT_APPLICABLE_HIFI (owner: codex + AI engineer; QA for the journey).

Hi-fi coverage: **8 of 12 steps MOCKED** (4 MOCK_PARTIAL). Gaps: P3-OPEN-B-5, P3-OPEN-B-6, P3-OPEN-B-7, P3-OPEN-B-8.

### 3.5 VS-E — from QuantBT screens back to AI Native (guide §22.5)

- **Given** real Run Library / Evidence / Search / Freeze / Compare / Lineage with readable source refs.
- **When** Discuss this run / Investigate difference; the agent reads the right part; the user opens Evidence Hub, then Back.
- **Then** run / lane / revision / fold / window / source context is kept, never re-picked as "latest"; the composer draft survives; no run outside an approved action. Plus a Delta-RSI built-in run as integration regression.

Entry actions per `docs/04_PORTAL_WIRING.md` §8.4. Grep across the seven html and `index.html`: `Discuss this run` 0, `Investigate this difference` 0, `Discuss parameter behavior` 0, `Explain this finding` 0, `Review this branch` 0; `Suggest a controlled change` 1 (06, user message only). The pack keeps them DOCS_ONLY (§8.4 last paragraph).

| Step | Screen · fixture view | Control (exact label) | What the mock shows (exact strings) | Spec row(s) | Mock state |
|---|---|---|---|---|---|
| E1 | Run Library (existing screen) | Discuss this run → 05 | not drawn on any existing screen | 05-A19, CL-46 | MOCK_ABSENT |
| E2 | 00 `landing` (stand-in) | `Discuss a run` → `Pick a run` → `Discuss →` | `picker open below`; rows `run_p17_probe_7f2a` … `SEALED`; title `navigation.resolve · ai_native_read with this run_ref`; opens 05 default `historical`, no `run_ref` binding | 00-A08, 00-T19 | MOCK_PARTIAL |
| E3 | Evidence Hub (existing) | Explain this finding → 05 | not drawn | 05-A19 | MOCK_ABSENT |
| E4 | Compare (existing) | Investigate this difference → 05 | not drawn; 05 has only outbound `Open in Compare` disabled `one run bound · Compare needs two` | 05-A19 | MOCK_ABSENT |
| E5 | Search / Freeze (existing) | Discuss parameter behavior → 05 | not drawn; 05 shows `fixed window · no folds` only | 05-A13 | MOCK_ABSENT |
| E6 | Lineage (existing) | Review this branch → 06 | not drawn | 06 §10 | MOCK_ABSENT |
| E7 | Alpha Source (existing) → 06 `source` | Suggest a controlled change → 06 | arrival drawn: `Suggest a controlled change: let the volatility gate …`, `the parent run run_p17_probe_7f2a is not inherited`; no entry control | 06-A01, 06-T14 | MOCK_PARTIAL |
| E8 | 05 `historical` | (read) | `run_p17_probe_7f2a · SEALED`, revision `p13h1_…`, `PENDING_RUN_EVIDENCE`, `lanes are never combined` | 05-A08, 05-A11 | MOCKED (05-A11) |
| E9 | 05 any view | `Open in Evidence Hub` (header, card, drawer `open ›`) | `window.location.href = EVIDENCE_HUB` → `../../research_loop/release-v1.1/QuantBT 04 Evidence Flow.dc.html` (404 locally, 05-T02); no run / lane / revision passed | 05-T02, VD-F05-1 | MOCK_PARTIAL |
| E10 | browser Back | (no `Back` control; only `Back to layout`) | no `return_context_ref`; the file reloads its default view; lane / revision / window / composer draft not restored | 05-A07, 02-A10, 03-A06, 06-A15 | MOCK_ABSENT |
| E11 | 05 any view | dock `Run with QuantBT` (disabled) | `runs go through 04 Verify`; 05 dispatches nothing | 05 §5 | MOCKED (05 §5) |
| E12 | — | Delta-RSI built-in regression | only picker row `delta-rsi-polynomial-alpha · built-in · not editable in this loop` | — | NOT_APPLICABLE_HIFI (owner: codex + Research) |

**Evidence the guide requires that a hi-fi cannot give:** real Research screens with entry actions, resolver request / response with `return_context_ref`, browser Back test, a Delta-RSI run from engine → persisted evidence → API → UI as integration regression — NOT_APPLICABLE_HIFI (owner: codex + Research FE; QA for browser journeys).

Hi-fi coverage: **2 of 12 steps MOCKED** (3 MOCK_PARTIAL, 6 MOCK_ABSENT, 1 NOT_APPLICABLE_HIFI). Gap: P3-OPEN-B-9.

### 3.6 VS-F — provider fails, research is not lost (guide §22.6)

- **Given** an analysis / run tool already succeeded; the provider fails before the final answer.
- **When** the user reloads and retries the review, or switches provider where egress / allowlist allows.
- **Then** artifacts / receipts are visible; Retry review is a new model attempt with no compute run; context refs, pack versions and exposure are kept.

| Step | Screen · fixture view | Control (exact label) | What the mock shows (exact strings) | Spec row(s) | Mock state |
|---|---|---|---|---|---|
| F1 | 05 `recover` | (read) | `The batch finished: 2 reused, 3 admitted and sealed, …`; Activity `provider unavailable` `review turn · retry available` | 05-A10, 05-A05 | MOCKED (05-A10) |
| F2 | 05 `recover`, 06 `recover` | (reload) | `Reload restored this from receipts and events, not from the chat history.`; 06 Activity `restored from receipts and events · 0.1 s` | 05-A20, 06 §9 | MOCKED (05-A20, in copy) |
| F3 | 05 `recover` | `Retry review` | title `re-runs the critic turn on the same evidence · no compute`; handler `on: undefined`; post-retry attempt not drawn | 05-A10 | MOCK_PARTIAL |
| F4 | 01 `recover` | (none; Retry turn not drawn) | `The provider did not answer the last turn.`, `turn 3 · retry available`, `retry the turn or continue · your input is kept` | 01-A10 | MOCK_PARTIAL |
| F5 | 02 | — | provider failure after an analysis tool not drawn | 02-A27 | MOCK_ABSENT |
| F6 | 06 any view | `Switch provider` (disabled) | `admitted providers only · policy decided by admin` | 06 §5, CL-56 | MOCKED (06 §5) |
| F7 | 05 `recover` | (read) | Context `exposure` `w1 w2 read · holdout not read · per evaluation unit`; model `1 failed turn` | 05-A20, CL-39 | MOCKED (05-A20) |

**Evidence the guide requires that a hi-fi cannot give:** provider fault injection after a tool, DB check that no new run / analysis row appears, attempt records, egress / allowlist policy test for the provider swap — NOT_APPLICABLE_HIFI (owner: codex + AI engineer; QA).

Hi-fi coverage: **4 of 7 steps MOCKED** (2 MOCK_PARTIAL, 1 MOCK_ABSENT). Gap: P3-OPEN-B-10.

### 3.7 VS-G — causal scope and retrospective research (guide §22.7)

- **Given** a causal task with a cutoff and exposure already used on a branch / source descendants.
- **When** the user moves to retrospective by an explicit action, or opens a new thread / branch.
- **Then** no label / evidence / summary past cutoff reaches the task; exposure is not reset; both direct raw data and indirect notes / summaries / image captions are checked.

| Step | Screen · fixture view | Control (exact label) | What the mock shows (exact strings) | Spec row(s) | Mock state |
|---|---|---|---|---|---|
| G1 | 04 / 02 / 05 Details drawer | `Details ›` | 04 `cutoff` `2024-03-31 23:00Z · last bar close`; 02 `information cutoff of the an_0008 rerun`; 05 `cutoff` `NOT_RESOLVED`; filtering itself not shown | 04-T10, 02-T23…T29, 05-T11 | MOCK_PARTIAL |
| G2 | — | (causal → retrospective switch) | no control; only labels `retrospective · fixture range read · holdout not read · per evaluation unit`, `feature known at the bar close · outcome read after · retrospective` (02) | 06-A18 | MOCK_ABSENT |
| G3 | 06 `agent` / `recover` | Context `exposure`, `Details ›` | `EXPOSURE_REQUIRES_REVIEW`; `w1 w2 read · holdout not read · per evaluation unit`; drawer `carried on branch, never reset` | 06-A04, 06-A18, CL-39 | MOCKED (06-A04) |
| G4 | 01–06 Activity | `Branch` | title `new research branch from this checkpoint · exposure carried · holdout not reset` (1 per file 01–06) | 06-A04 | MOCKED (06-A04, in copy) |
| G5 | — | — | 06 popover `holdout · not read · never in context`; indirect leakage via notes / summaries / captions not drawn | 05-A16 | MOCK_ABSENT |

**Evidence the guide requires that a hi-fi cannot give:** exposure-ledger tests across branch / thread, retrieval with ACL and cutoff before the model (UXB-T073 / T074), leakage tests on raw data and on indirect summaries / captions — NOT_APPLICABLE_HIFI (owner: codex + AI engineer; QA).

Hi-fi coverage: **2 of 5 steps MOCKED** (1 MOCK_PARTIAL, 2 MOCK_ABSENT). Gap: P3-OPEN-B-11.

### 3.8 Journey roll-up

| Journey | Steps | MOCKED | MOCK_PARTIAL | MOCK_ABSENT | NOT_APPLICABLE_HIFI | Real evidence owner |
|---|---|---|---|---|---|---|
| VS-A | 11 | 9 | 1 | 1 | 0 | codex · infra · QA |
| VS-B | 10 | 9 | 1 | 0 | 0 | codex + Research · QA |
| VS-C | 10 | 8 | 1 | 1 | 0 | codex + Research · QA |
| VS-D | 12 | 8 | 4 | 0 | 0 | codex + AI engineer · QA |
| VS-E | 12 | 2 | 3 | 6 | 1 | codex + Research FE · QA |
| VS-F | 7 | 4 | 2 | 1 | 0 | codex + AI engineer · QA |
| VS-G | 5 | 2 | 1 | 2 | 0 | codex + AI engineer · QA |
| **Total** | **67** | **42** | **13** | **11** | **1** | — |

§24.1 status of every VS journey for this phase: NOT_RUN (no real engine, DB or browser journey on real screens); the hi-fi level above is MOCKED at best.


## 4. Responsive 1280 / 1440 / 1680 (UXB-T015, guide §8.4)

Method: built-in browser, viewport emulation 1280 × 800, 1440 × 900, 1680 × 1000; every fixture view of 00–06 opened through the `fixture:` switcher; a page script measured the `button` elements whose right edge lies beyond `innerWidth`, the right edge of the `fixture:` label, the header row-1 height, the chart toolbar `scrollWidth / clientWidth`, the visible `.btn.primary` labels and whether the composer `textarea` lies inside the viewport. The scripts are page JavaScript in the built-in browser, not a repo command; the numbers are the measured values (before = P2 html at `e9810b2`, after = P3 html).

| Width | Screen | Before (P2) | After (P3) |
|---|---|---|---|
| 1280 | 00 | no clipped control; `steps` cards 161 / 144 px (text wraps) | unchanged |
| 1280 | 01 | `fixture:` right edge 1358 px (> 1280); 3 identity texts clipped with ellipsis (by design) | switcher inside (537–850 px); header 56 px (two rows); composer and `Send` visible |
| 1280 | 02 | switcher 1568–1644 px, 3–5 buttons offscreen; header row 1 1223–1296 px in a 1032 px column | switcher 701 px, 0 offscreen, header 61–75 px; toolbar 627 / 420 scrolls |
| 1280 | 03 | switcher 1475–1544 px, 1–2 offscreen | switcher 620 px, 0 offscreen, header 56–70 px; toolbar 595 / 420 scrolls |
| 1280 | 04 | switcher 1525–1647 px, 5–7 offscreen; stage chips row and toolbar 661 / 374 clipped | switcher 617–834 px, 0 offscreen, header 55–71 px; toolbar 669 / 374 scrolls |
| 1280 | 05 | switcher 1512–1558 px, 4–5 offscreen; toolbar 661 / 374 clipped | switcher 651 px, 0 offscreen, header 55 px; toolbar 669 / 374 scrolls; readout rows wrap |
| 1280 | 06 | switcher 1471–1515 px, 3–4 offscreen; toolbar 742 / 374 clipped | switcher 664 px, 0 offscreen, header 56 px; toolbar 742 / 374 scrolls |
| 1440 | 00, 01 | no clipped control | unchanged |
| 1440 | 02–06 | switcher 1471–1647 px (> 1440), 1–5 buttons offscreen; toolbar 596–661 / 534 clipped | 0 offscreen; header 49–69 px; toolbar scrolls (596–624 / 534) |
| 1680 | 00–06 | one-line header 44 px, switcher right edge 1664 px, toolbar fits (02: 820 / 820) | unchanged (44 px, 1664 px) |

Result per §24.1: the responsive half of UXB-T015 is **PASS at the mock level** on 40 fixture views × 3 widths after the P3 fixes: the primary CTA (`Send`, `Apply change`, `Check candidate`, `Approve & run`, `Open in Evidence Hub`, `Register 1.2.0`, …) and the composer are visible at every width and no control is clipped. Remaining measured overflows are visible, not clipped: 04 `recover` inline reason `APPROVAL_EXPIRED` 91 / 73 px under its button; 06 lineage row 721 / 718 px; 05 run id row 758 / 735 px. The keyboard and focus-return half of T015 was not re-run in P3 (NOT_RUN; the v4.3 pass recorded dialog focus take / return, and P2 verified the Register and Expand dialogs on 06).

Decision recorded: the chart toolbar at 1280 / 1440 scrolls rather than wraps (VD-V50-P3-3; Bobby may prefer wrap or a collapsed drawing rail).

## 5. Contrast (guide §8.5: meaningful text ≥ 4.5:1)

Method: built-in browser at 1680 × 1000; for every element with a direct text node in every fixture view, the computed `color` against the first non-transparent ancestor `background-color`; WCAG 2.x relative-luminance ratio; threshold 4.5 (3.0 for ≥ 24 px, or bold ≥ 18.66 px); elements inside a disabled control counted separately (WCAG exempts inactive components). Elements checked: 00 928 · 01 629 · 02 1 313 · 03 995 · 04 1 118 · 05 911 · 06 1 068. Palette matrix (computed from the hex set): `#4e5a6e` ≥ 5.85 on every paper tone; `#1c2532` ≥ 12.9; `#0f4c5c` ≥ 7.97; `#9a6a1f` 4.71 on `#ffffff`, 4.55 on `#fdfbf5`, 4.47 on `#faf9f5`, 4.21 on `#f4f2ec`; `#939db0` 2.29–2.73; `#7a8699` 3.09–3.69; `#c9c5ba` 1.45–1.72.

| Pair (fg on bg) | Ratio | Where (elements with that pair, summed over views) | Classification | Action |
|---|---|---|---|---|
| `#9a6a1f` on `#f4f2ec` | 4.21 | chart footer `FIXTURE BARS · synthetic · not crypto-binance-1m` (01 4, 02 7), `Preview — not a QuantBT result · …` (04 6, 05 5) | meaningful label, FAIL | **fixed in P3**: default ink on 01 / 02 / 04 (the 05 footer was already ink) |
| `#9a6a1f` on `#faf9f5` | 4.47 | 00 leads `fixture sessions and runs · …`, `pre-guide history · …` (7); 03 `problems` `source · stale · binding lost` rows (11); 06 `0 / 1000 · preview` (6) | meaningful label, marginal FAIL (0.03 short) | VD-V50-P3-1 (Bobby, token authority): a darker gold for paper, or a white / `#fdfbf5` chip under gold labels; the hi-fi keeps the token (the hex set must not grow) |
| `#9a6a1f` on `#fdfbf5` (`.prev-lbl`) | 4.55 | `Preview — not a QuantBT result` chips on 01–05 | PASS | none |
| `#c9c5ba` on `#fdfdfa` / `#e3f1e9` / `#f7e8e8` | 1.45–1.69 | editor and diff gutter line numbers (01 12, 02 48, 03 33, 06 4) | decoration by the P2 ruling (X-10), still text | VD-V50-P3-2 (Bobby): keep as decoration, or gutter numbers in `#4e5a6e` (6.0–7.0) |
| `#939db0` on `#f4f2ec` / `#faf9f5` / `#ffffff` | 2.44–2.73 | disabled buttons (01 34, 02 83, 03 47, 04 77, 05 66, 06 73: `3M`, `6M`, `YTD`, `Check`, `Update chart`, `Replay`, `Candles` …); `/` breadcrumb separators (1 per view); chrome `⌘K` and rail items on 00 (168, outside the pack) | inactive components (exempt) and decoration; chrome = VD-V43-X-1 | none in the pack; chrome stays with Bobby |
| `#939db0` on `#0f4c5c` | 3.48 | disabled primary CTA text (`Approve & run` in 04 `intent` / `running` / `quota` / `agent`; `Fix problems` in 03 `problems`) | inactive component (exempt) | none; the kit's `.btn:disabled` rule |

Result: after the P3 fix no meaningful text in the pack measures below 4.47:1; two token-level items go to Bobby (P3-1, P3-2). The P2 claim "ink-mute off meaningful text" holds: every remaining `#939db0` occurrence is a disabled control, a separator or chrome.

## 6. Accessibility

### 6a. Static re-check of the P2 additions (package B)

Method: grep / python over the P2 html source (template occurrences). The browser part (focus order, rendered names, 1280 / 1440 / 1680) belongs to Fable §6.

| Check | 00 | 01 | 02 | 03 | 04 | 05 | 06 |
|---|---|---|---|---|---|---|---|
| (1) `role="dialog"` named (`aria-label`; `aria-labelledby` 0 everywhere) | 0 dialogs (run picker is an inline panel) | 3 / 3 | 3 / 3 | 3 / 3 | 3 / 3 | 3 / 3 | 4 / 4 |
| (2) icon-only buttons with `aria-label` (glyph `×` `%` or svg only) | 1 / 1 | 34 / 34 (P3) | 34 / 34 (P3) | 38 / 38 | 33 / 33 | 33 / 33 | 31 / 31 |
| (3) `data-reason` spans · `aria-describedby` wiring | 0 · n/a | 4 · no | 7 · no | 5 · no | 6 · no | 7 · no | 8 · no |
| (4) `aria-live` regions (Activity list) | 0 (no Activity) | 1 polite | 1 polite | 1 polite | 1 polite | 1 polite | 1 polite |
| (5) `<select>` with `aria-label` | 2 / 2 | 2 / 2 | 2 / 2 | 2 / 2 | 2 / 2 | 3 / 3 | 2 / 2 |
| (6) no `tabindex`, no `scrollIntoView` | yes | yes | yes | yes | yes | yes | yes |
| (7) switcher `fixture:` buttons expose `aria-pressed` | no | no | no | no | no | no | no |

Notes per check:
- (1) Dialog names: `Conversation · expanded`, `Details`, `Indicators, helpers and alphas` on 01–06; 06 adds `Register 1.2.0`. All carry `aria-modal="true"`; `data-a11y-close` 0 / 4 / 4 / 4 / 4 / 4 / 5.
- (2) The legend info button on 01 and 02 (`title="{{ ls.info }}"`) was the one unnamed icon button; P3 adds `aria-label="{{ ls.info }}"` (B-16). 00's `×` is `Close run picker`.
- (3) Totals 37 spans on 01–06; `aria-describedby` 0 in every file, so the button does not name its visible reason. Expected per brief; P3-OPEN-B-12.
- (4) The live region wraps `{{ activity }}` (01, 02), `{{ activityRows }}` (03, 06), `{{ activityLog }}` (04, 05).
- (5) Labels: `Theme`, `Density` on every file; 05 adds `Evidence lane` (VD-V50-05-3).
- (6) `.focus()` 2 per file on 01–06 (dialog focus management), 0 on 00.
- (7) Selected value is styling only: 04 / 05 inline border / background / colour; 03 class `.demo.on` (also `font-weight:600`); 06 `d.cls`; 00 also echoes text `view = {{ view }}`. P3-OPEN-B-13.
- Extra: `aria-expanded` and `aria-haspopup` 0 in every file (picker, Actions `+`, chips, Symbol, TF, 00 `Discuss a run`) — P3-OPEN-B-14. Heading elements `<h1>`–`<h6>` 0 everywhere (VD-V43-X-3, open). `role="group"` 2 and `role="img"` 1 on 02 only (v4.3).


### 6b. Browser part (Fable)

- Dialogs `Register 1.2.0` (06) and `Conversation · expanded` (01–06) are `role="dialog" aria-modal="true"`, take focus on open (`Close` button) and restore it on `Esc` / `Back to layout` (verified on 06 in P2; not re-run for every screen in P3 → NOT_RUN for 01–05).
- `data-reason` spans are visible text next to the disabled control; a screen reader reads them in DOM order but the control does not reference them (`aria-describedby` 0) — B-12 kept open for the hi-fi; VD-V50-P3-4 for the product shell.
- The `fixture:` switcher is a hi-fi review control, not product UI; its selected state is styling only (B-13) — kept open, no product impact.
- Heading elements: none (`<h1>`–`<h6>` 0) — VD-V43-X-3 stays open with Bobby.

## 7. Definition of Done (guide §26.5) for the hi-fi

The hi-fi can evidence only MOCKED behaviour of the UX and State groups (State is MOCK_PARTIAL because the 04 pinned-node panel is not drawn). The other eight groups are NOT_APPLICABLE_HIFI; their owner and the `03_BACKEND_DEPENDENCIES.md` §7 item are named.

| Group | Guide condition (≤ 12 words) | What the hi-fi can evidence (MOCKED only) | Spec / CL rows | Status for the hi-fi | Owner for the rest (03_BE §7) | Owner V1.1 |
|---|---|---|---|---|---|---|
| UX | Cold / happy / error / recovery / post-success; next action; composer continuous | per-screen fixture views (table 7.1); `Next:` line on 01–06; composer + Expand composer (`Message`) on 01–06 | CL-01, CL-09, CL-10, CL-44, CL-50; 00-A11, 01-A09, 02-A07, 03-A04, 04-A10, 05-A06, 06-A15 | MOCK_PARTIAL | Fable for the hi-fi gaps; QA + FE for the real journeys (23) | T |
| State | One coherent projection per scope; no divergent chat / Results | header chip = last Activity row (VD-V50-X-3); 00 row 1 = 04 `recover` C05 counts; 05 `recover` `Pinned to run run_p17_probe_7f2a · A w1` | CL-30 (yes), CL-29 (no); 00-A07, 02-A11, 03-A07, 04-A08, 05-A08, 06-A14 | MOCK_PARTIAL (coherent within each fixture scope; 04 pinned panel ABSENT, 04-A08) | codex + FE: snapshot / selectors contract (17); FE snapshot tests (23) | T |
| Contracts | Generated types, schema fixtures, endpoint semantics, native mapping | illustrative shapes only (CONTRACT_DEFINED, 19 CL rows: C01–C08); no generated type, no schema test | CL-13 (no), CL-24, CL-30 | NOT_APPLICABLE_HIFI | codex (17, 18, 29; native mapping 20) | T (+P, +Q): items 17, 29 T, 18 T (+P), 20 T (+Q) |
| Source | Byte / revision / semver / gate receipts; protected source unchanged | receipt strings `gr_0004`, `Import receipt · replayed false`, semver placeholder | CL-19, CL-21, CL-47 | NOT_APPLICABLE_HIFI | codex + Research (24 G1, 20) | T (+Q); item 24 G1 Q |
| Compute | Authority dedupe / reconcile, shared limits, explicit plan / permit | 04 story strings (`202 · dispatch intent · not a run`, reconcile, `APPROVAL_EXPIRED`) | CL-23…CL-28 | NOT_APPLICABLE_HIFI | codex + Research + infra (19, 25 G2, 26 G3) | T (+Q); items 25 G2 and 26 G3 Q |
| Evidence | Exact refs / lane / revision / units, typed absence, no invented claim | C06 `PRESENT · <value>` placeholders, typed absence `PENDING_RUN_EVIDENCE`, `NOT_PUBLISHED`, `NOT_APPLICABLE · fixed windows` | CL-33, CL-34, CL-51 | NOT_APPLICABLE_HIFI | codex + Research (28 G5, 20) | T (+Q): items 28 and 20 |
| Memory | Observation / assessment / decision split; explicit parent; exposure inherited | 05 / 06 cards keep the three objects; `derived_from_source 1.1.0`; exposure per evaluation unit | CL-36, CL-37, CL-39, CL-41 | NOT_APPLICABLE_HIFI | AI engineer + codex (22) | T (+P): item 22 |
| Security | ACL / egress / sandbox / capsule / MCP boundaries tested | copy only (`cap_0002 · 2 refs redacted · egress receipt · actor you`, `Switch provider` disabled) | CL-11, CL-42, CL-55 | NOT_APPLICABLE_HIFI | codex + infra (18, 21, 22, 24) | T (+P, +Q); item 24 G1 Q |
| Integration | Real imported source + built-in evidence regression + browser journeys | journeys §3 at MOCKED level only (42 of 67 steps) | CL-15, CL-46, CL-48 | NOT_APPLICABLE_HIFI | codex + Research + QA (20, 23) | T (+Q): items 20 and 23; Bobby final acceptance |
| Operations | Metrics, retention, migrations, flags, rollback, handoff evidenced | none (`example · not measured` telemetry) | — | NOT_APPLICABLE_HIFI | codex + infra + QA (23; metrics 21) | T (+Q infra grant): items 23 and 21; Bobby final acceptance |

### 7.1 UX evidence per screen (fixture views)

| Screen | Cold | Happy | Error | Recovery | Post-success | Gap (MOCK_ABSENT) |
|---|---|---|---|---|---|---|
| 00 | `empty` (`empty · not a failure`) | `landing` | `errors` (catalogue, 13 rows) | `landing` row `04 Verify` → `Resume →` `#recover` | `Resume →` (`#recover`, `#agent`, 05), `Start a conversation` → 01 `#empty` | registry / capability / session list unavailable (00-A05) |
| 01 | `empty` | `agent`, `template` | `recover` (`provider unavailable`, `profile not opened`) | `recover` `Pin an alpha` / `Discuss generally` | `template` + `Pin to session` (receipt), `empty` + `Start blank` (`dr_0001`) | Retry turn; `Analyze this` result on 01 |
| 02 | `study` | `proposal` → `applied` | `recover` (`scan · wall limit 60 s · timed out`, truncated) | `recover` `Rerun · same binding` / `an_0008`, `Undo to dr_0001` | `applied` (`applied · next: check in 03`) | proposal `STALE`, preview failure (02-A13, 02-A14) |
| 03 | none | `clean` → `Check candidate` | `problems` (gate 2 FAIL) | `recover` (`Align and re-check`) | `registered` | no-source cold entry, parse TTL, bytes already registered (03-A03, 03-A13, 03-A16) |
| 04 | none (rev 1 `INCOMPLETE` only inside `recover`) | `review` → `intent` → `running` | `quota`, `recover` | `recover` (reconcile, `Review remaining work`) | `running` (`Next: wait for evidence → 05 Read`) | inline source picker cold entry; reuse unavailable (04 §3 A7) |
| 05 | none (run picker, evidence `UNBOUND`) | `available` | `current-source` (`409`), `recover` | `Read historical lane`, `Retry review` | `available` (`Save lesson`, `Next: open evidence → 06 Next`) | cold picker, `SOURCE_CONFLICT`, read denied |
| 06 | `source` | `lineage` / `diff` → `Register 1.2.0` | none (no error chip, VD-V41-06-6); `connection interrupted` row | `recover` (`restored from receipts and events · 0.1 s`) | `registered` | accepted-decision state, CAS conflict (06-A08, 06-A09) |

UX cold entry is drawn on 4 of 7 screens, post-success on 7 of 7; that, plus the absent error states, keeps UX at MOCK_PARTIAL (P3-OPEN-B-15).


**P4 double-check additions (guide §26.3, §26.5).** A read-only client keeps unknown enum values raw and shows `<value> · not supported by this client`, never a completed state (01_IA §16.8; not drawn). A research session that ends at a useful answer, a draft or an `INCONCLUSIVE` assessment is a valid stopping point: the DoD never requires an alpha to show an edge. The "AI flag off" state (manual QuantBT still runs, old evidence stays readable, UXB-T098 / 00-T22) is ABSENT in the hi-fi.

## 8. Phase report (guide §24.1 template)

| Field | Value |
|---|---|
| Phase | v5.0 P3 — hi-fi acceptance pass (pack `upgrade/ai_native_loop/hifi`; no backend, no portal frontend) |
| Goal | Map the guide §22–§23 journeys and tests to the P2 hi-fi and specs; measure responsive, contrast and accessibility on the real html; fix what the hi-fi can fix; name an owner for everything only a backend, a sandbox or a real QuantBT run can prove |
| Input baseline | commit `e9810b2` (v5.0 P2, 2026-10-16) on `docs/ai-native-loop-hifi` from `main` `3344aa8`; guide v1.1 sha256 `be754e69b7a53935`; P2 html sha256 (16 hex) H00 `03f6a4f10d3b6934` · H01 `5d626cd4c3c28c97` · H02 `073a75c15c3e62cd` · H03 `bad3e4147de9ffa9` · H04 `9bf972e9129a9e43` · H05 `501a61146d239913` · H06 `cf2df68cb29946d2` |
| Scope | 7 html, 7 screen specs, this document, cross-cutting docs (`00_README`, `01_IA` §20, `03_BE` §4.11, `04_PORTAL` §8.7); built-in browser on `http://127.0.0.1:4417` |
| Out of scope | backend / OpenAPI / migration / service; Execution UI; shared tokens and the portal shell (chrome byte-identical); real QuantBT, Postgres, provider and sandbox tests (`NOT_APPLICABLE_HIFI`, owners per row) |
| Changes BE / FE / schema | BE none · schema none · hi-fi html: CSS on the workspace header row 1 and `[data-chart-toolbar]` (01–06), footer label colour (01, 02, 04), 05 readout cell wrap, 03 `CONFOUNDED` string, 06 `recover` strings and one title, 01 / 02 `aria-label` · specs: §8.1 bullet, §11 rows / cells, §12 line per screen |
| Test commands actually run | `bash scratchpad/ainl/audit-p2.sh` (hex set diff 0 per file, chrome SAME 7 / 7, `support.js` SAME, no ids / brands / `@fold` on screen, `fixture:` 1 per file, spec h2 12 / 12) — exit 0 · `node -e` syntax check of the `text/x-dc` block of each html — 7 / 7 `ok` · built-in browser page scripts for §4 (3 widths × 40 views) and §5 (7 screens, 6 962 text elements) — not repo commands, results in §4 / §5 · `python3 scratchpad/ainl/ladder_p2.py --apply` for `01_IA` §20 |
| Receipts / digests | P3 html sha256 (16 hex): H00 `03f6a4f10d3b6934` (unchanged) · H01 `88029895c78d288c` · H02 `0c6be07d55018dac` · H03 `0f7731f3eb5afb48` · H04 `9485f2bf5f347a22` · H05 `e5bcbf79cf3ca4d4` · H06 `8b66b5cfe06619b1`; the full pack table is `00_README.md` §13 |
| Results | §1: 100 / 100 UXB ids cited; MOCKED 26 · MOCK_PARTIAL 17 · MOCK_ABSENT 22 · NOT_APPLICABLE_HIFI 35 · §3: 67 journey steps, 42 MOCKED · 13 MOCK_PARTIAL · 11 MOCK_ABSENT · 1 NOT_APPLICABLE_HIFI; every VS journey NOT_RUN as a real journey · §4: UXB-T015 responsive PASS (mock) after the fixes · §5: no meaningful text below 4.47:1; two token items for Bobby · §6: 19 / 19 dialogs named, 204 / 204 icon buttons named, `data-reason` unreferenced · §7: UX MOCK_PARTIAL, State MOCK_PARTIAL, 8 groups NOT_APPLICABLE_HIFI |
| Outstanding | §9: 4 VD-V50-P3 decisions (Bobby); CODEX items carried from P2; hi-fi gaps kept ABSENT with owner; package open points resolved as listed |
| Exit-gate verdict | **MOCK_ACCEPTED**: the hi-fi draws the guide v1.1 behaviour it can draw (`01_IA` §20: MOCKED 46 / 57 capabilities), passes the responsive and contrast checks after P3, and names an owner for everything it cannot prove. No capability is `IMPLEMENTED`; the §26.5 DoD is not met and is not claimed |
| Rollback | `git revert` of the P3 commit restores the P2 html and specs (`e9810b2`); scratchpad `work/p3/before/` holds the P2 html copies |
| Handoff | P4 hand-off bundle (`tmp/AI-Native-Loop-hifi-v5.0-P3-bundle.zip`, artifact Version 10); Bobby: VD-V50-P3-1 … P3-4 and VD-V50-X-11; codex: Backend request v5.0 (`03_BE` §7) unchanged |

**Test commands (P4 note).** The checks of §4–§6 and the P4 passes were run with scripts kept outside the repo (session scratchpad: `audit-p2.sh` chrome / hex / support diff, `scan_md.py` markdown structure, `cdp_shots.mjs` screenshots over the DevTools protocol, `node --check` per html); a reviewer re-running them needs the commands in 06_HANDOFF §2 or the Bobby message, not a repo script. Recording them in `tools/` is the owner's call (no new repo paths without Bobby).

### 8.2 Guide v1.1 double-check (P4, 2026-10-16)

Four Opus packages read every guide section against the pack at `683b9b9` (one row per requirement, evidence grep-checked):

| Package | Guide sections | Rows | DONE | PARTIAL | NOT_DONE | INDEXED | NOT_INDEXED |
|---|---|---|---|---|---|---|---|
| A | §1–§5, §8, §18, §20 | 155 | 99 | 49 | 2 | 4 | 1 |
| B | §6, §7 | 205 | 161 | 35 | 1 | 6 | 2 |
| C | §9–§17, §19, §21 | 144 | 66 | 27 | 1 | 41 | 9 |
| D | §22–§28 | 110 | 65 | 19 | 4 | 20 | 2 |
| **Total** | | **614** | **391** | **130** | **8** | **71** | **14** |

Closed in the same pass (follow-up 4): ContextManifest components, clock rules, I01–I16 index, authority / do-not pointers and the unknown-enum rule (01_IA §16.4–§16.8); backend items 30–34 and the extended pointers of items 17, 19, 29 (03_BE §7); the `effect_class` vocabulary of specs 01 / 04 / 05 (guide §7.1); reconcile answers, storage failure, client-sent approval and cold entry rows (04 §9); C03 key names in the 04 Expand JSON; entry-action targets (02 §10, 05 §2); §12.4 lists (03 §6); new ABSENT rows VD-V50-02-8, 03-10, 04-6, 05-7, 05-8 and VD-V50-X-12 (branch base); T015 widths; §28.5 closed in 02_SOURCE_BASIS; README status line.

Still open by policy, not by omission: every PARTIAL / NOT_DONE that asks for a new fixture view (chart interactions §18.3–§18.4, recovery situations §20, VS-E return context and VS-G retrospective switch, the 22 MOCK_ABSENT UXB ids, 05 Search / Freeze / Split, 04 cold entry, 03 Problems grouping, egress consent, `AUTH_REQUIRED`, the four non-`FOUND` reconcile answers) is drawn only when Bobby asks (VD rows above); every BACKEND row is now indexed in 03_BE §6–§7.

## 9. Verdict and open items

**Verdict (hi-fi level): MOCK_ACCEPTED** — see §8. The product-level verdict for every guide journey and test stays NOT_RUN until ANX-00…09 deliver real evidence (guide §24).

### 9.1 Decisions recorded in P3 (new ids; also in `03_BACKEND_DEPENDENCIES.md` §4.11)

| Id | Decision | Status |
|---|---|---|
| VD-V50-P3-1 | Gold `#9a6a1f` on paper `#faf9f5` measures 4.47:1 (00 leads, 03 `problems` source rows, 06 preview counter); a darker gold for paper, or a white / `#fdfbf5` chip under gold labels | OWNER_DECISION (Bobby, token authority; links VD-V43-X-1) |
| VD-V50-P3-2 | Editor / diff gutter line numbers in `#c9c5ba` (1.45–1.72:1): keep as decoration or use `#4e5a6e` | VISUAL_DECISION_REQUIRED (Bobby) |
| VD-V50-P3-3 | Chart toolbar below ~630 px (1280 / 1440 chart column): horizontal scroll (drawn) vs wrap vs collapsing the drawing rail | VISUAL_DECISION_REQUIRED (Bobby) |
| VD-V50-P3-4 | Inline disabled reasons (`data-reason`) are not referenced by their control (`aria-describedby`); the product shell should wire ids | accepted for the product (FE shell, guide §8.4); the hi-fi keeps the visible span only |
| VD-V50-06-2 (amended) | `recover` rival 1 is `INCONCLUSIVE · fd_0004 · w2 pair confounded · still open`, not `CONTRADICTED_IN_SCOPE` (05 and 06 agree; guide §12.4: confounded ≠ contradicted) | drawn v5.0 P3 |

### 9.2 Package open points and how they were resolved

| Id | Resolution |
|---|---|
| P3-OPEN-A-1 … A-9 | rows added to the specs (00-T22, 01-T35, 02-T37, 03-T42, 04-T13, 05-T14); every UXB id is now cited |
| P3-OPEN-A-10 | html fixed: 03 `comparability` `CONFOUNDED` |
| P3-OPEN-A-11, A-13 | cells split / re-marked: 01-A10 partial (T057 absent), 04-A15 partial (T045 `404` not drawn) |
| P3-OPEN-A-12 | 02-A03 kept ABSENT (00 / 01 carry T001; 02 states the gap) |
| P3-OPEN-A-14 | no new id; RV45-05 maps to VD-V50-04-2, 04-3, 04-5, X-8 |
| P3-OPEN-A-15 | T011 stays MOCK_PARTIAL (picker drawn, Back restore not) |
| P3-OPEN-B-1, B-2, B-3, B-4, B-5, B-8, B-10, B-11, B-15 | hi-fi gaps kept ABSENT / partial with owner (QA + codex); candidates for a later hi-fi pass only if Bobby asks (no new fixture views in P3) |
| P3-OPEN-B-6, B-7, B-16 | html fixed (06 strings and title; 01 / 02 `aria-label`) |
| P3-OPEN-B-9 | confirmed: VS-E entry actions stay DOCS_ONLY (`04_PORTAL_WIRING.md` §8.4); Back has no return context in the hi-fi |
| P3-OPEN-B-12, B-13, B-14 | B-12 → VD-V50-P3-4; B-13 (switcher `aria-pressed`) and B-14 (`aria-expanded` / `aria-haspopup`) recorded: hi-fi review controls and popover triggers, product-shell item for the FE |
| P3-OPEN-B-17 | `03_BE` §4.11 P2 note corrected (Resume rows link `04 #recover`, `02 #agent`, `05`; `Start a conversation` links `01 #empty`) |
| Package questions | A: per-id splits accepted; NOT_APPLICABLE_HIFI may override "MATCHES in copy"; this document states 100 / 100 after P3 (91 before). B: stand-in steps count as MOCK_PARTIAL; State = MOCK_PARTIAL; B-6 / B-7 fixed in html |

### 9.3 Still with Bobby / codex from P2

VD-V50-X-11 (journey cards `requires_run`), VD-V50-00-1, 01-1, 01-3, 03-6, 04-1, 04-2, 04-4 (CODEX), VD-V40-06-3, VD-E6, VD-V43-X-1 … X-3 — unchanged; listed in `03_BACKEND_DEPENDENCIES.md` §3 / §4.11 / §7.

V1.1 split: with Bobby: VD-V43-X-1, VD-V50-P3-1 … P3-3 and the journey descriptor patch for VD-V50-X-11. With thanhvuong: the CODEX rows of P2, VD-V50-00-1, 01-1, 01-3, 04-1, 04-2, 04-4, and VD-V40-06-3, VD-E6, VD-V43-X-2, X-3; VD-V50-03-6 stays Q (+T). Source: `OWNERSHIP_AND_GAPS.md` §4a and §4b.

## 10. Runtime acceptance, V1.1

Runtime results are added here; the MOCKED record of §1–§9 stays as history, V11 §17.1 and §17.6. Allowed values: PASS, FAIL, NOT_RUN, NOT_APPLICABLE, each with a receipt or command. The counts start at NOT_RUN in this docs commit; unit and contract results of ANX-01 are in `phase-reports/ANX-01.md` and are copied here only with a receipt from the baseline workspace.

<!-- acceptance-matrix:counts:begin · generated by implementation/tools/gen_acceptance_matrix.py from implementation/acceptance/acceptance_matrix.v1.json; edit the JSON, never this block -->

| Family | Ids | Count | Fixture PASS | Fixture PARTIAL | FAIL | NOT_RUN | NOT_APPLICABLE | PENDING | Real PASS | Real NOT_RUN | Real other | Receipts |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| UXB tests | UXB-T001…T100 | 100 | 46 | 4 | 0 | 50 | 0 | 0 | 0 | 100 | 0 | `PR:ANX-09.md:69`, `PR:ANX-09.md:84`, `IMPL:evidence/browser/s9-final/a11y.json`, `PR:ANX-09.md:63`, `IMPL:evidence/browser/s9-final/fonts-routes.json`, `PR:ANX-09.md:74`, `IMPL:evidence/lanes/R10-delta-fe.s9.mac.json` |
| Vertical slices | VS-A…VS-G | 7 | 5 | 2 | 0 | 0 | 0 | 0 | 0 | 7 | 0 | `IMPL:evidence/browser/s9-final/vs-a.json`, `IMPL:evidence/browser/s9-final/vs-b-fixture.json`, `PR:ANX-09.md:69`, `IMPL:evidence/browser/s9-final/vs-d.json`, `IMPL:evidence/browser/s9-final/vs-e-partial.json`, `IMPL:evidence/browser/s9-final/vs-f.json`, `IMPL:evidence/browser/s9-final/vs-g.json` |
| Hand-off V1 checks | HF-V1-01…24 | 24 | 18 | 1 | 0 | 4 | 1 | 0 | 2 | 21 | 1 | `PR:ANX-00.md:41`, `PR:ANX-09.md:69`, `PR:ANX-09.md:74`, `IMPL:evidence/lanes/R10-delta-fe.s9.mac.json` |
| Hand-off V1.1 checks | HF-V11-01…32 | 32 | 19 | 8 | 0 | 3 | 2 | 0 | 0 | 31 | 1 | `PR:ANX-09.md:69`, `PR:ANX-08.md:22`, `PR:ANX-03.md:51` |
| **Total** | 163 ids | **163** | **88** | **15** | **0** | **57** | **3** | **0** | **2** | **159** | **2** | see `implementation/ACCEPTANCE_MATRIX.md` |

Fixture PASS / PARTIAL are fixture, scripted or test-DB lanes, never a real provider or a real QuantBT run (H:1239, H:1510). Real columns read `NOT_RUN · BR-nn` until a real receipt exists (DX-282); `PENDING` names the S9 lane that owes the receipt; Real other = PENDING or NOT_APPLICABLE; process checks (evidence kind PROCESS: HF-V1-01, HF-V11-01) read NOT_APPLICABLE · process check in both columns with their receipt as a row locator. Receipt trees: 4010ed90 (S3 wave 1, stubs) (1); 7fa9910b (S8, fixture benchmark 19 / 19, verdicts NOT_MEASURED) (1); Mac 2026-10-19 (35 tests) (2); S9 L1 IN_PROCESS_FIXTURE_MEMORY (Mac, 24 runs) (1); S9 control-api (server primus-research, Node 20, test DB portal_control, AI Native DB lane after F12-B) (78); S9 control-api R6 memory (Mac) + R6 / R7 PostgreSQL (server, test DB portal_control) (2); S9 final A1 strict lane (Mac, system Chrome, AI_NATIVE_E2E_STRICT=1, bundle a1/dist21, 71 / 71) (9); S9 final FE (Mac, Node 24.11.1, TZ=UTC, 30 files 504 passed; server Node v20.20.2 30 / 503 twice before the lead's PV13 fixes) (7); S9-Q2 Mac lanes vs pristine 7818d563 (2). Status of this block: FINAL PASS 2 · S9-D1 · 2026-10-24 · every lane receipt applied (L1 / Q2 / A1 / F12-B / F12-A / PV13 / final lanes) · S9 commits `4a6c690d..299d8a55` + SHA record, patch sha256-16 `156a1f3a9093079f`.

<!-- acceptance-matrix:counts:end -->

Per-id rows: the four runtime columns of §1 for UXB ids; the phase reports `upgrade/ai_native_loop/implementation/phase-reports/ANX-XX.md` for VS, HF-V1 and HF-V11 ids. A test adapter is never reported as a real provider, and a FAIL is never moved to NOT_APPLICABLE, V11 §15.4.
