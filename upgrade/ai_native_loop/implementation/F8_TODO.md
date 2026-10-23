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
