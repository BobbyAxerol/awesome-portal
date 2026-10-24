# F8 · items left after ANX-05 (S5)

status: PROPOSED · BASELINE_RECEIVED 7818d563 · opened 2026-10-23 by the lead. Owner T unless noted.

| # | Item | Source | Status (2026-10-23) |
|---|---|---|---|
| F8-01 | Human-only path cannot reach a READY plan: screen 04 has no windows input and prepare never carries windows or a seed, so every 03 / 02 / picker entry lands INCOMPLETE `PROBE_WINDOWS_REQUIRED`; only an agent DRAFT with windows reaches READY. Decide a windows input on 04 (product) or upstream window suggestions (BR-65) | S5-A1 DX-S5-A1-5 → BR-71 | OPEN · decision |
| F8-02 | Backend: carry the progress read `status` verbatim in `observation.progress.native` | S5-A1 request (a) | OPEN |
| F8-03 | Backend: preflight resource facts (expiry, active / limit) on the dispatch attempt (DX-151 c) | S5-A1 request (b) | OPEN |
| F8-04 | Backend: counts on `GET experiments/{id}` (only the session axis carries them) | S5-A1 request (c) | OPEN |
| F8-05 | Backend: optional experiment ordinal for `Experiment #n` | S5-A1 request (d) | OPEN |
| F8-06 | Conversation projection of `EXPERIMENT_PLAN` cards (04 reads the plan from the API) | S5-A1 DX-S5-A1-10 | OPEN |
| F8-07 | Canonical fixtures for an admitting preflight, a run-create response and a full progress read, so the FIXTURE runtime can reach intent / running / ADMITTED | S5-B2 → BR-69 | OPEN · Q |
| F8-08 | Upstream run create takes no AbortSignal: a create in flight keeps its own PortalUser reference after our timeout; ask for a signal or a delegated create | S5-B2 → BR-70 | OPEN · Q |
| F8-09 | Real dispatch on a dev cell with an ADMIN identity and the five research flags; ANX-05 exit gate NOT_MET until then | BR-66, BR-04 | OPEN · Q |
| F8-10 | Stranded QUEUED intent after 503/502/crash once the preflight expires | BR-63 | OPEN · Q |
| F8-11 | Agent-path compile and native status reads without a PortalUser | BR-64 | OPEN · Q |
| F8-12 | Run setup options / window suggestions service entry (the compiler and the REAL preflight mirror controller-private compositions behind parity tests) | BR-65 | OPEN · Q |
| F8-13 | Distinct native code for an intent conflict | BR-67 | OPEN · Q |
| F8-14 | SSE for experiment / command transitions (polling with ETag until then) | BR-68 | OPEN |

## S10 amendments (append-only, 2026-10-24, S10 closeout)

Status corrections for rows closed or re-routed by S10; the rows above are not rewritten (DX-289). Format: `- amend <id> · **<status>** · <evidence>`; `tools/gen_open_items.py` reads these lines. Receipts: `phase-reports/S10_CLOSEOUT.md`.

- amend F8-02 · **CLOSED · S6 (pinned in S10-B1)** · `progress.native_status` already in zod and OpenAPI since S6; pin test `ai-native-s10-b1.spec.ts` "F8-02…F8-05"; FE prints it verbatim (S10-A1)
- amend F8-03 · **CLOSED · S6 (pinned in S10-B1)** · attempt `preflight` already published; same pin test; FE preflight facts with typed absences (S10-A1)
- amend F8-04 · **CLOSED · S6 (pinned in S10-B1)** · experiment `counts` already published; same pin test
- amend F8-05 · **CLOSED · S6 (pinned in S10-B1)** · experiment `ordinal` already published; same pin test; FE `Experiment #n`, `null` → `ordinal not published` (S10-A1)
- amend F8-06 · **CLOSED · S10-A1** · `EXPERIMENT_PLAN` cards folded once per tool call and drawn on 04; tests `verifyProbe.test.tsx`, `s10Followups.test.tsx`
- amend F8-14 · **CLOSED · S10-B1 (BR-68)** · experiment and command subjects on `snapshot.invalidated`; test `ai-native-s10-b1.spec.ts` "BR-68"; residual F14-05
