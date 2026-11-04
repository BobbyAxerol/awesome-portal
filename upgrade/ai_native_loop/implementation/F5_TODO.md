# F5 · items left after ANX-02 S2 waves 1 and 2 (F4 closed: F4-01…F4-07 all DONE 2026-10-22)

status: PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22) · opened 2026-10-23 by S2-PD from the S2-B1, S2-B2, S2-D1 reports and the lead's audit. Owner T unless noted.

| # | Item | Source | Status (2026-10-23) |
|---|---|---|---|
| F5-01 | Window `ANALYTICS` view for `research.read_replay` (`researchWindowAnalyticsGetV1` through `ResearchWindowExecutionService.read`), with its own receipt and paging | DX-S2-B2-13, BR-27 | OPEN |
| F5-02 | Persist observed index terms: parameter names and absence codes learned from receipts are held in process memory (≤ 500) and lost on restart; store them per workspace beside the build, append-only, or drop the feature | DX-S2-B2-9 | OPEN |
| F5-03 | BR-26 double-cursor encoding: current-source cursors of about 650 characters may not fit a 2 048-character continuation; keep long cursors server-side under a short handle or raise the cap in the receipt contract | BR-26 | OPEN |
| F5-04 | Fixture coverage for the `NOT_AVAILABLE_IN_FIXTURE` groups: historical search and freeze, what-if basis, evidence series, `WINDOW_EXECUTION`, release-candidate pack; and for the B1 `FIXTURE_NOT_PUBLISHED` reads: run spec, run library, historical split, current-source evidence. Ask Bobby for validating contracts fixtures, never invent one | BR-25, DX-S2-B2-3, DX-S2-B1-9 | OPEN · Q |
| F5-05 | Run `test/ai-native-rag.db.spec.ts` (migration 101, renamed to 145/146/147 on 2026-10-23, DX-87; 4 tests) on the server test cell and record the receipt in `phase-reports/ANX-02.md` and `ACCEPTANCE_UPDATE_ANX02.md` | OI-S2-01 | DONE 2026-10-23 · 4/4 on the server cell after the DX-79 clock fix |
| F5-06 | Commit split of `commit_plan_s2.py`: S2-2 may not compile alone (imports from S2-3); merge or reorder before the server run | OI-S2-05, COMMIT_PLAN "S2 wave 1" | DONE 2026-10-23 · split kept (as in S1b: a green build at every commit boundary is not a rule; the lanes run on the wave head) |
| F5-07 | Align `tools/gen_coverage_report.py` `TOOL_OPERATIONS` with the executors (add the two window reads to `research.read_replay`, move `researchCurrentSourceEvidenceGetV1` from `read_evidence` to `read_evidence_bundle`, drop the sparkline from `list_runs`), regenerate, re-check | BR-27, GAP-A2-19, DX-S2-D1-6 | DONE 2026-10-23 · map corrected, report regenerated (20 uncovered) |
| F5-08 | Name the DX-77 side effect in the `research.read_report` catalog `request_summary` | DX-77, BR-21, API_AND_TOOL §13.1 | DONE 2026-10-23 · summary now names the bounded local repair, never QuantBT |
| F5-09 | Wave 2 S2-B3: profile, observation, assessment and decision records + exposure ledger (planned as migration 102, landed as `1723680000147_ai-native-profile-v1.sql`; `POST /observations`, `/assessments`, `/decisions`, `/decisions/{id}/accept`; `GET /profiles/{alpha_id}`, `GET /sessions/{id}/exposures`) | S2_PLAN, DX-74 | DONE 2026-10-23 in code · server DB lane F5-32 |
| F5-10 | Wave 2 S2-A1: screen 05 Read results (dock, lane select, C06 cells, readout, Details drawer; fixture views historical / available / current-source / agent / recover) on the receipts of wave 1 | S2_PLAN, DX-74 | DONE 2026-10-23 on fixtures · browser F5-11 |
| F5-11 | Wave 2 PV6 browser round on screen 05, then F fixes | S2_PLAN | DONE 2026-10-23 (amended 2026-10-23, PV6) · PV6 round 2 PASS with 3 BUGs, F-03 fixes confirmed in round 3; findings `5a67c0fe83f6fe65` / `1ee59a660662e4d9`; not driven: navigation clicks, Back, zoom, contrast |
| F5-12 | Real readout through the REAL readers once a dev cell has a readable run (ANX-02 exit gate) | BR-04 | OPEN · Q grant |
| F5-13 | Live Nest boot with `FEATURE_AI_NATIVE=true` on the server cell to confirm the reader, lexical store and index tokens added in S2 wave 1 resolve outside the specs | B1 NOT_RUN | OPEN |


Wave 2 items, opened 2026-10-23 by S2-PD2 from the S2-B3 and S2-A1 reports and the lead's facts. F5-14…F5-24 are the eleven hi-fi discrepancies D-01…D-11 of `phase-reports/ANX-02.md` "Wave 2".

| # | Item | Source | Status (2026-10-23) |
|---|---|---|---|
| F5-14 | Units wording: cells print the Hub units `COUNT` / `FRACTION` / `RATIO`, the hi-fi prints `regimes` / `fraction` / `ratio`; decide whether 05 keeps the published unit (DX-85, no FE formatting) or the hi-fi copy changes; record a VD either way | D-01 | DONE · VISUAL_DECISION V2 accepted, units verbatim `RATIO` / `FRACTION` / `COUNT` (DX-89) (amended 2026-10-23, PV6) |
| F5-15 | `NOT_APPLICABLE` cells print the native code `P11_FIXED_WINDOWS_NO_FOLDS`; the hi-fi prints `fixed windows`; map the code to the §8.4 label with the code in `title`, without inventing a reason | D-02, 05-A01 | DONE · VISUAL_DECISION V2 accepted, `NOT_APPLICABLE · P11_FIXED_WINDOWS_NO_FOLDS` verbatim (DX-89) (amended 2026-10-23, PV6) |
| F5-16 | Window chip prints requested-spec start → `end_exclusive` raw ISO with `exclusive`; the hi-fi prints dates inclusive; no FE date formatting allowed, so either a published inclusive end or a VD accepting the raw form | D-03 | DONE · VISUAL_DECISION V2 accepted, ISO window with `exclusive` (DX-89) (amended 2026-10-23, PV6) |
| F5-17 | Run status prints native `durable_status` (`READY`); the hi-fi prints `sealed`; decide a mapping owned by the Research contract or a VD | D-04 | DONE · VISUAL_DECISION V2 accepted, dock status native `READY` (DX-89) (amended 2026-10-23, PV6) |
| F5-18 | `notional unit` and `fill timing` print `not measured · inferred`; real values need a reader that publishes them | D-05, 05-A14 | OPEN · Q · wording `not measured · inferred` accepted as VISUAL_DECISION V2 (DX-89) (amended 2026-10-23, PV6) |
| F5-19 | Current-source lane: only `max_drawdown_fraction` has a value and its unit `FRACTION` is taken from the field name; ask Q for units on the passport or print the unit as absent | D-06 | OPEN · fixable FE + Q |
| F5-20 | Readout chip shows the source `REAL` / `FIXTURE`; §8.4 says `proposed`; show `proposed` and keep the source label on the receipt row | D-08 | OPEN · fixable FE |
| F5-21 | `Replay` and `Open replay` both open Execute Replay; resolve with VD-F05-3 (codex) | D-09 | OPEN · codex |
| F5-22 | Chart, picker popovers, Plots, Source and the Expand table are not drawn on 05 | D-10, 05-A06 | OPEN · ANX-03 chart work · chart area keeps the Choose run card, chart UNBOUND: VISUAL_DECISION V1 (DX-89) (amended 2026-10-23, PV6) |
| F5-23 | Composer chips `@chart`, `@source`, `@indicator`, `@selected-range` absent on 05 | D-11 | OPEN · with F5-22 · the existing chips are `<button type="button">` since BUG-3 (amended 2026-10-23, PV6) |
| F5-24 | `Send to full verification` disabled while evidence is pending (spec §5 line 104 over hi-fi html ~905 and §8.4 line 198); record as a spec-over-html decision, no code change | D-07 | OPEN · record only |
| F5-25 | Exposure ledger channels and fields: PROMPT rows from the context manifest, SUMMARY rows with the closure of their sources, CARD rows, rows for tool outputs without a card; guide v1.1 §17.6 coverage, source availability time, purpose, evaluation unit and information set, branch | BR-30, BR-31 | OPEN · ANX-07 |
| F5-26 | Agent write path for `AGENT` / `PROPOSED` records through the gateway, a retract operation and a tombstone row | BR-33 | OPEN · ANX-07 |
| F5-27 | `Retry review` (`reviews.request`) and `experiments.prepare`, now disabled `NOT_AVAILABLE_IN_WAVE` | DX-86 | OPEN · ANX-07 / ANX-08 · also unblocks the hi-fi review-state header chips and the readout rows question / ran / keep / limits / rivals / next, kept as PV6 D1 and D3 (amended 2026-10-23, PV6) |
| F5-28 | Check `receipt_read_at_utc_ms` of a profile ref against a persisted card of the cited session inside the write transaction | BR-32 | OPEN |
| F5-29 | Bind `AI_NATIVE_REF_ACCESS` to a real resolver over the in-process readers | BR-29 | OPEN |
| F5-30 | Derive `SnapshotAxes.evidence` / `review` from the receipts, add `lane` to `ContextPatchRequest`, carry C06 cells on the `READ_RECEIPT` card; ask Q for the run-bound Hub deep link (VD-F05-1, VD-F05-2) | BR-34 | OPEN · T + Q |
| F5-31 | Server spec case posting the FE `evidence_ref` grammar `<run>@<revision>#<lane>/metrics/<metric>` with a realistic revision; check the 200-character bound | BR-35 | DONE 2026-10-23 (amended 2026-10-23, PV6) · `ai-native-profile.spec.ts:829` describe `S2-B3 · BR-35 screen 05 Save lesson with a browser-composed evidence_ref`, 3 tests; residual F5-36 |
| F5-32 | Server DB lane: migrations 145–147 on a disposable database and `ai-native-profile.db.spec.ts` (6 tests) with the other DB specs; record in `phase-reports/ANX-02.md` "Wave 2" and `ACCEPTANCE_UPDATE_ANX02.md` | OI-S2-07 | DONE 2026-10-23 (amended 2026-10-23, PV6) · server test cell 11 files, 245 passed, 0 skipped; `session.db` 6, `rag.db` 4, `profile.db` 6; migrations 145–147 on a disposable database |
| F5-33 | Comment residue of the DX-87 rename: migration 147 lines 5 and 18 still say "migrations 100 and 101" and "like migration 100", migration 146 line 10 says "100)"; comment-only fix | OI-S2-15 | DONE 2026-10-23 · headers of 146/147 now name 145/146 (lead) |

Wave 2 closure items, opened 2026-10-23 by S2-PD3 from the PV6 rounds and the lead's facts (amended 2026-10-23, PV6).

| # | Item | Source | Status (2026-10-23) |
|---|---|---|---|
| F5-34 | At 1280 the dock status and the `window: fixed · … exclusive` chip clip at the dock's right edge; let the head wrap or shrink the chip without FE date formatting | PV6 round 3 `r05_recover-1280-r3-02dock.png`, D-21, OI-S2-17 | OPEN · visual nit |
| F5-35 | The NA-05 `evidenceCard` fixture in `__tests__/fixtures.ts:180-184` keeps a readable `revision` and `etag` below the contract regexes, with a comment, because wave 1 tests assert those strings; move it to contract-valid values and update the wave 1 assertions together | F-02, DX-88, OI-S2-18 | OPEN · test fixture |
| F5-36 | `evidence_ref` on observations is only `z.string().min(1).max(200)` at `session.contract.ts:1090`; [ĐỀ XUẤT] add a grammar check `<run>@<revision or UNREVISIONED>#<lane>/<registry>/<metric>` in zod and the openapi, and check the bound against the longest published revision | BR-35 residual, OI-S2-19 | OPEN · AI Native backend owner T |

## S9 amendments (append-only, 2026-10-24, ANX-09)

Status corrections for rows closed by S9-F12; the rows above are not rewritten (DX-278). Format: `- amend <id> · **<status>** · <evidence>`; `tools/gen_open_items.py` reads these lines.

- amend F5-28 · **CLOSED · S9-F12-B (BR-32)** · receipt read time must match a persisted READ_RECEIPT / EVIDENCE card of the cited session inside the write transaction, else 422 `OBSERVATION_VALUE_UNSOURCED`, behind `FEATURE_AI_NATIVE_READOUT`; tests `apps/control-api/test/ai-native-memory.spec.ts` (forged time) + `ai-native-ref-access.db.spec.ts`; `phase-reports/ANX-09.md` §6
- amend F5-29 · **CLOSED · S9-F12-B (BR-29)** · `AN/context/reader-ref-access.ts` scope-only reader-backed ref access bound under READOUT (flag off byte-identical); tests `ai-native-ref-access.spec.ts`, `ai-native-ref-access.db.spec.ts`
- amend F5-34 · **CLOSED · S9-F12-A** · dock head and 05 window chip wrap at 1280 without FE date formatting; test `__tests__/s9F12a.test.tsx`; PV13 round 2 `f12-wrap-*`
- amend F5-36 · **CLOSED · S9-F12-B** · `evidence_ref` grammar in zod + openapi component `AiNativeEvidenceRef` (additive, READOUT flag, stored rows readable); contract sample + negative probe

## S10 amendments (append-only, 2026-10-24, S10 closeout)

Status corrections for rows closed or re-routed by S10; the rows above are not rewritten (DX-289). Format: `- amend <id> · **<status>** · <evidence>`; `tools/gen_open_items.py` reads these lines. Receipts: `phase-reports/S10_CLOSEOUT.md`.

- amend F5-01 · **CLOSED IN SCOPE · S10-C1 (BR-27)** · replay views WINDOW_ANALYTICS, WINDOW_COMPARE, CHILD_AUDIT_COMPANION, FIXED_OBSERVATIONS and `research.read_run_progress` behind the CONTEXT_V1 read gate; test `ai-native-read-views.spec.ts`; operations needing a PortalUser stay with BR-20
- amend F5-02 · **CLOSED · S10-B2** · observed lexical terms persisted per workspace (`lexical_observed_terms`, migration 158, cap 500) and read back at index build under CONTEXT_V1; test `ai-native-s10-memory.spec.ts`; residual F14-07 (terms observed before a restart without a search are lost)
- amend F5-03 · **CLOSED · S10-C1 (BR-26)** · compressed continuation token `anc2.` past 2 048 characters, `anc1.` unchanged; test `ai-native-continuation.spec.ts`
- amend F5-20 · **CLOSED · S10-A1** · 05 readout chip reads `proposed`, the receipt source sits on its own row; test `readResults.test.tsx` (S10-A1 · F5-20 / F13-03)
- amend F5-23 · **CLOSED · S10-A1** · 05 composer chips `@chart`, `@source`, `@indicator`, `@selected-range`, each enabled only when the session pins what it names, else disabled with its reason; test `s10Followups.test.tsx`
- amend F5-25 · **CLOSED · S10-B2 (BR-30 / BR-31)** · PROMPT, uncarded TOOL and SUMMARY exposure rows with optional facts under CONTEXT_V1; test `ai-native-s10-memory.spec.ts`
- amend F5-26 · **CLOSED · S10-B2 (BR-33)** · agent proposals pass the ref-access and receipt read-time checks; user accept writes an append-only acceptance; test `ai-native-s10-memory.spec.ts`
- amend F5-35 · **CLOSED · S10-A1** · `CARD_REVISION` / `CARD_ETAG` fixtures match the contract regexes (test-side change only); test `evidence.test.tsx`

## S11 amendments (append-only, 2026-10-25, S11 closeout CL-08)

Status corrections for rows S11 closed, re-homed (DX-299, `phase-reports/S11_REMAP.md`) or kept open; the rows above are not rewritten (DX-289). Format: `- amend <id> · **<status>** · <evidence>`; `tools/gen_open_items.py` reads these lines. Owner class in the status: `T`, `Q · PROPOSAL` (consumer done, protected producer change in `UPSTREAM_PROPOSALS.md`), `Q · Q-ACCESS` (Bobby grants a privilege, service, host, install or policy value), `P` (provider-native). Commits: wave 1 `b3a562a1..4fd147ee`, wave 2 `2601281c..ae716bbe`, wave 3 `b75dbf3a..839e2f02`. Receipts: `phase-reports/S11_CLOSEOUT.md`.

- amend F5-04 · **OPEN · Q · PROPOSAL (BR-25; consumer index done S11-C4)** · 3 AVAILABLE producer fixtures served verbatim with provenance, 17 NOT_PUBLISHED scan-proven (`packages/contracts/ai-native/fixtures/consumer-fixtures.manifest.json`); test `apps/control-api/test/ai-native-s11-c4.spec.ts` "S11-C4 · F5-04 / BR-25 / BR-69 / BR-77 consumer fixtures…"; publishing the missing fixtures is the producer's (`UPSTREAM_PROPOSALS.md` §1); wave 2
- amend F5-12 · **NOT_RUN · Q · Q-ACCESS (BR-66)** · real readout through the REAL readers needs a cell with a readable run; S11-C3 smoke names the missing prerequisites (`DEV_CELL_MANIFEST.md` §5)
- amend F5-13 · **CLOSED IN SCOPE · S11-C3 (in-process AppModule boot, characterization)** · whole AppModule with `FEATURE_AI_NATIVE=true` resolves the 17 reader tokens, lexical store / index, tool readers, RealRunAdmission, LocalSubprocessRunner and the ops-metrics provider; test `apps/control-api/test/ai-native-s11-c3-boots.spec.ts` "S11-C3 · F5-13 the whole AppModule…"; a live boot on a server cell stays with BR-66 (Q-ACCESS); wave 2
- amend F5-18 · **OPEN · Q · PROPOSAL (units; consumer done S11-C4)** · notional unit and fill timing shown verbatim from `core.native_execution` when published, `not measured · inferred` naming the field otherwise; test `s11C4ReadInputs.test.ts` "F5-18"; `target_notional_currency` proposed (`UPSTREAM_PROPOSALS.md` §1 F5-18 / F5-19); wave 2
- amend F5-19 · **OPEN · Q · PROPOSAL (units; consumer done S11-C4)** · current-source values shown `<value> · unit not published` and not citable (`c06: null`, DX-S11-C4-5); test `s11C4ReadInputs.test.ts` "F5-19"; a `unit` beside each passport / v2 value proposed (`UPSTREAM_PROPOSALS.md` §1); wave 2
- amend F5-21 · **CLOSED · S11-A1** · toolbar and card Replay share `replayTitle(run)` and one `execute_replay` navigation (DX-S11-A1-3); tests `readResults.test.tsx` "S11-A1 · 05" Replay, lane `s11-read` R2; wave 3
- amend F5-22 · **CLOSED · S11-A1** · 05 market chart from the session MARKET pin (candles only), Indicators picker dialog, Plots / Source rows (NOT_PUBLISHED typed), Expand → `Results table` dialog (DX-S11-A1-9); tests `readResults.test.tsx` "S11-A1 · 05" ×5, `s11A1.test.tsx` "F5-22: the Source rows…", lane `s11-read` R1–R5; wave 3
- amend F5-24 · **CLOSED · RECORD (lead, S11 remap)** · spec-over-html decision kept: `Send to full verification` stays disabled while evidence is pending; no code change
- amend F5-27 · **CLOSED · S11-B5** · `reviews.request` retry (ordinal 2) existed since S7; 05 Retry review and prepare rows now read server facts instead of `NOT_AVAILABLE_IN_WAVE`, the probe runs through `experiments.prepare` with the axis source (DX-S11-B5-6); tests `s11B5.test.tsx` "F5-27", `ai-native-reviews.spec.ts` "retries as ordinal 2"; wave 1
- amend F5-30 · **OPEN · Q · PROPOSAL (deep link; T half closed S11-C4 + S11-A1)** · evidence / review axes from receipts, `lane` on the context patch, 05 wired (see BR-34 in `INTEGRATION_GAPS.md` S11 amendments); the run-bound Evidence Hub deep link (`lane`, `revision`) is the producer's (`UPSTREAM_PROPOSALS.md` §1 BR-34)
