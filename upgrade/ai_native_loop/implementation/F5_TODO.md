# F5 · items left after ANX-02 S2 wave 1 (F4 closed: F4-01…F4-07 all DONE 2026-10-22)

status: PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22) · opened 2026-10-23 by S2-PD from the S2-B1, S2-B2, S2-D1 reports and the lead's audit. Owner T unless noted.

| # | Item | Source | Status (2026-10-23) |
|---|---|---|---|
| F5-01 | Window `ANALYTICS` view for `research.read_replay` (`researchWindowAnalyticsGetV1` through `ResearchWindowExecutionService.read`), with its own receipt and paging | DX-S2-B2-13, BR-27 | OPEN |
| F5-02 | Persist observed index terms: parameter names and absence codes learned from receipts are held in process memory (≤ 500) and lost on restart; store them per workspace beside the build, append-only, or drop the feature | DX-S2-B2-9 | OPEN |
| F5-03 | BR-26 double-cursor encoding: current-source cursors of about 650 characters may not fit a 2 048-character continuation; keep long cursors server-side under a short handle or raise the cap in the receipt contract | BR-26 | OPEN |
| F5-04 | Fixture coverage for the `NOT_AVAILABLE_IN_FIXTURE` groups: historical search and freeze, what-if basis, evidence series, `WINDOW_EXECUTION`, release-candidate pack; and for the B1 `FIXTURE_NOT_PUBLISHED` reads: run spec, run library, historical split, current-source evidence. Ask Bobby for validating contracts fixtures, never invent one | BR-25, DX-S2-B2-3, DX-S2-B1-9 | OPEN · Q |
| F5-05 | Run `test/ai-native-rag.db.spec.ts` (migration 101, 4 tests) on the server test cell and record the receipt in `phase-reports/ANX-02.md` and `ACCEPTANCE_UPDATE_ANX02.md` | OI-S2-01 | DONE 2026-10-23 · 4/4 on the server cell after the DX-79 clock fix |
| F5-06 | Commit split of `commit_plan_s2.py`: S2-2 may not compile alone (imports from S2-3); merge or reorder before the server run | OI-S2-05, COMMIT_PLAN "S2 wave 1" | DONE 2026-10-23 · split kept (as in S1b: a green build at every commit boundary is not a rule; the lanes run on the wave head) |
| F5-07 | Align `tools/gen_coverage_report.py` `TOOL_OPERATIONS` with the executors (add the two window reads to `research.read_replay`, move `researchCurrentSourceEvidenceGetV1` from `read_evidence` to `read_evidence_bundle`, drop the sparkline from `list_runs`), regenerate, re-check | BR-27, GAP-A2-19, DX-S2-D1-6 | DONE 2026-10-23 · map corrected, report regenerated (20 uncovered) |
| F5-08 | Name the DX-77 side effect in the `research.read_report` catalog `request_summary` | DX-77, BR-21, API_AND_TOOL §13.1 | DONE 2026-10-23 · summary now names the bounded local repair, never QuantBT |
| F5-09 | Wave 2 S2-B3: profile, observation, assessment and decision records + exposure ledger (migration 102; `POST /observations`, `/assessments`, `/decisions`; `GET /profiles/{alpha_id}`) | S2_PLAN, DX-74 | OPEN |
| F5-10 | Wave 2 S2-A1: screen 05 Read results (dock, lane select, C06 cells, readout, Details drawer; fixture views historical / available / current-source / agent / recover) on the receipts of wave 1 | S2_PLAN, DX-74 | OPEN |
| F5-11 | Wave 2 PV6 browser round on screen 05, then F fixes | S2_PLAN | OPEN |
| F5-12 | Real readout through the REAL readers once a dev cell has a readable run (ANX-02 exit gate) | BR-04 | OPEN · Q grant |
| F5-13 | Live Nest boot with `FEATURE_AI_NATIVE=true` on the server cell to confirm the reader, lexical store and index tokens added in S2 wave 1 resolve outside the specs | B1 NOT_RUN | OPEN |
