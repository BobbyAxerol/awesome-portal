# F7 · items left after ANX-04 S4 wave 1

status: PROPOSED · BASELINE_RECEIVED 7818d563 · opened 2026-10-23 by the lead. Owner T unless noted.

| # | Item | Source | Status (2026-10-23) |
|---|---|---|---|
| F7-01 | Stdlib-only upstream loader so single-function sources preview without the backend runtime | BR-50 | OPEN · Q |
| F7-02 | Helper layers (Study from alpha) | BR-51 | OPEN · Q |
| F7-03 | Agent-path Check candidate / Register prerequisites | BR-52 | OPEN · Q |
| F7-04 | Preview container enforcement and preview SSE | BR-53 | OPEN |
| F7-05 | Ship `packages/contracts/ai-native/templates` in the control-api image | BR-54 | OPEN · B |
| F7-06 | Long Q-08 sentence once the registered analysis digest is readable | BR-57 | OPEN · Q |
| F7-07 | Add 502 to `AiNativeErrorStatus`; stop mapping upstream bad gateway to 503 | BR-58 | OPEN |
| F7-08 | `snapshot.py` tracks `packages/contracts/ai-native/{analysis,preview,templates}` | BR-44 family, S4-B2 | OPEN |
| F7-09 | The compute axis queued count includes previews (shared slot); decide whether to split it | S4-B2 lead condition residual | OPEN |
| F7-10 | Real Import parse / gates / register / listPage on a dev cell | BR-04 | OPEN · Q |
| F7-11 | Wave 2: S4-A1 screen 02 Path A, S4-A2 screen 03, PV8, fixes, docs | S4 plan | DONE S4 wave 2 |
| F7-12 | Preview samples duplicated in contracts and worker tests (~34 000 lines); let the worker tests read the published samples | lead review | OPEN |
| F7-13 | Backend request: `version_label` parsed from ALPHA_CONTRACT on `AiNativeDraftRevisionHeader` (or the `draft` axis), so screen 02 shows the version without a preview | S4-A1 BR-a → BR-59 | OPEN · B (ours) |
| F7-14 | Backend request: default pins or a per-revision contract read (`GET drafts/{id}/revisions/{rid}/contract`), so the first preview does not send `{}` and Inputs are not NOT_EVALUATED before a preview | S4-A1 BR-b → BR-60 | OPEN · B (ours) |
| F7-15 | Path B `Draft a source from this` still reads `arrive in S4` (`DRAFTS_IN_S4`); reword or wire it to drafts.create | S4-A1 gap | OPEN |

| F7-16 | R2 ledger rows of the 19 S4 routes stay `unused_capability: true` although screens 02/03 consume them since S4 wave 2: the scope manifest allows the ledger append-only (`max_deleted_lines: 2`), so flipping existing rows needs a manifest change approved by Bobby/Q or Bobby re-homing the rows (BR-19) | S4 wave 2 lead, guard row FAIL "deletes 38 lines > cap 2" | OPEN · Q |
| F7-17 | Backend request: read the latest validation of a revision (`GET authoring/validations?draft_id&revision_id`, or `validation_id` on the `draft_validation` axis / `authoring.validate` target_ref), so screen 03 re-reads a FAIL or EXPIRED record after a reload | S4-A2 BR-S4-A2-1 → BR-61 | OPEN · B (ours) |
| F7-18 | Analyser line/span on a FAIL gate for a Problems line marker | S4-A2 BR-S4-A2-2 → BR-62 | OPEN · Q (Bobby) |
| F7-19 | Conversation projection of `PREVIEW_RECEIPT` cards (the agent's `vt_` reaches 03 only through the preview list) | S4-A2 | OPEN |
| F7-20 | Screen 03 step-strip link in the shell is still `to: null`; wire it to `ai_native_refine` | S4-A2 discrepancy 9 | DONE F-05a |
| F7-21 | At 1280 the screen 02/03 chart area leaves a 60–66 px scrolling plot body (dock and header heights); give the chart more room at that width (layout decision) | PV8 round 3 | OPEN |
| F7-22 | Confirm with codex whether a preview requested right after Apply should reuse the proposal preview (`preview.service.ts:224` reuse key) — the hi-fi draws a `running` state | PV8 round 2 | OPEN · B |

## S10 amendments (append-only, 2026-10-24, S10 closeout)

Status corrections for rows closed or re-routed by S10; the rows above are not rewritten (DX-289). Format: `- amend <id> · **<status>** · <evidence>`; `tools/gen_open_items.py` reads these lines. Receipts: `phase-reports/S10_CLOSEOUT.md`.

- amend F7-08 · **CLOSED · lead (DX-298, BR-44)** · contracts snapshot TRACKED covers every `packages/contracts/ai-native/**` file (516 → 631)
- amend F7-12 · **CLOSED · S10-C1** · preview tests read the published `job.preview.*` samples; local copies deleted; worker test `test_ai_native_preview_samples.py`
- amend F7-15 · **OPEN · B (BR-115, codex)** · S10-A1 rewrote the disabled reason (no later-sprint promise, points to Blank study / a template); a draft from an analysis needs an ANALYSIS draft origin (BR-115); test `s10Followups.test.tsx`
- amend F7-19 · **CLOSED · S10-A1** · 03 renders the agent's `PREVIEW_RECEIPT` cards of the draft from the conversation; tests `refineCandidate.test.tsx`, `s10Followups.test.tsx`

## S11 amendments (append-only, 2026-10-25, S11 closeout CL-08)

Status corrections for rows S11 closed, re-homed (DX-299, `phase-reports/S11_REMAP.md`) or kept open; the rows above are not rewritten (DX-289). Format: `- amend <id> · **<status>** · <evidence>`; `tools/gen_open_items.py` reads these lines. Owner class in the status: `T`, `Q · PROPOSAL` (consumer done, protected producer change in `UPSTREAM_PROPOSALS.md`), `Q · Q-ACCESS` (Bobby grants a privilege, service, host, install or policy value), `P` (provider-native). Commits: wave 1 `b3a562a1..4fd147ee`, wave 2 `2601281c..ae716bbe`, wave 3 `b75dbf3a..839e2f02`. Receipts: `phase-reports/S11_CLOSEOUT.md`.

- amend F7-01 · **OPEN · Q · PROPOSAL (BR-50)** · stdlib-only loader module proposed (`UPSTREAM_PROPOSALS.md` §1 BR-50 / F7-01)
- amend F7-02 · **OPEN · Q · PROPOSAL (BR-51)** · not buildable on the AI side (the public loader returns the entrypoint only); helper layers `NOT_COMPUTED BINDING_HELPER_NOT_SUPPORTED`; bound-helper call proposed (`UPSTREAM_PROPOSALS.md` §1 BR-51)
- amend F7-03 · **CLOSED IN SCOPE · S11-B1** · `read_validation` carries `prerequisites {head_revision_id, performed_by USER, check_candidate, register_draft}` from the snapshot's own affordance function (DX-S11-B1-6); test `apps/control-api/test/ai-native-s11-b1.spec.ts` "S11-B1 · F7-03 agent prerequisites…"; agent-run Check / Register = BR-52 (Q · PROPOSAL); wave 1
- amend F7-04 · **CLOSED IN SCOPE · S11-B3 (BR-53)** · preview SSE (`AUTHORING_CHANGED`, subject `PREVIEW`) and `preview_v1` limits; test `ai-native-s11-b3.spec.ts` "S11-B3 · BR-53 / F7-04 …"; container enforcement stays with BR-38 / BR-46 (Q-ACCESS); wave 1
- amend F7-05 · **OPEN · Q · PROPOSAL (BR-54, P4)** · templates copy in the control-api image proposed (`UPSTREAM_PROPOSALS.md` §3 P4)
- amend F7-06 · **OPEN · Q · PROPOSAL (BR-57)** · scope-only analysis digest read proposed (`UPSTREAM_PROPOSALS.md` §1 BR-57 / F7-06)
- amend F7-07 · **CLOSED · S9-F12-B + S11-B2** · 502 in `AiNativeErrorStatus` since S9-F12-B; S11-B2 keeps an executor's 502 / 503 code on the tool path; test `ai-native-s11-b2.spec.ts` "S11-B2 · F7-07 / BR-58 an upstream bad gateway keeps its…"; wave 1
- amend F7-09 · **CLOSED · S11-B3 + S11-A1** · decided (DX-S11-B3-3): previews stay in the shared queued count, `compute.queued_previews` names them (preview flag on only); 02 axis appends `(N of them previews)`; tests `ai-native-s11-b3.spec.ts` "S11-B3 · F7-09 previews on the compute axis", `s11A1.test.tsx` "the compute axis names its queued previews…"; waves 1 and 3
- amend F7-10 · **NOT_RUN · Q · Q-ACCESS (BR-66)** · real Import parse / gates / register / listPage need a cell (`DEV_CELL_MANIFEST.md` §5)
- amend F7-13 · **CLOSED · S11-B1 (BR-59)** · declared `version_label` on the revision header; see BR-59 in `INTEGRATION_GAPS.md` S11 amendments; wave 1
- amend F7-14 · **CLOSED · S11-B1 (BR-60) + lead fix Q1-D1** · per-revision contract read, required pins, no value invented; the reader's own previews only; see BR-60; waves 1 and 3
- amend F7-15 · **CLOSED · S11-B1 (BR-115)** · Path B `Draft a source from this` creates a draft with the ANALYSIS origin from the server affordance; `DRAFTS_IN_S4` removed; tests `writeIndicator.test.tsx` "Path B", `s10Followups.test.tsx`, lane `s11-path-b`; waves 1 and 3
- amend F7-16 · **OPEN · Q · Q-ACCESS (manifest approval to flip existing ledger rows, BR-19)** · not changed in S11: at 839e2f02 the R2 ledger has 348 rows, 95 AI Native, 29 of them `unused_capability: true`, including the S4 drafts / previews / authoring routes 02 / 03 consume; the manifest allows the ledger append-only (`max_deleted_lines: 2`); at the S11 head the ledger has 351 rows, 98 AI Native, still 29 `unused_capability: true` (the 3 S11-F1 rows are `false`; wave 5 adds no route, 351)
- amend F7-17 · **CLOSED · S11-B1 (BR-61)** · latest validation read by draft + revision; 03 re-reads FAIL / EXPIRED after a reload; see BR-61; wave 1
- amend F7-18 · **OPEN · Q · PROPOSAL (BR-62; AI-side spans done S11-B1)** · Problems lines from the AI Native parse, labelled as such (DX-S11-B1-7); tests `s11B1.test.tsx`, `refineCandidate.test.tsx` "gate's lines"; analyser span proposed (`UPSTREAM_PROPOSALS.md` §2)
- amend F7-21 · **CLOSED · S11-A1** · dock `max-height: clamp(160px, calc(100vh - 640px), 300px)` and a one-line scope banner: plot body 120 / 135 / 345 px at 1280 / 1440 / 1680 (was 60 at 1280, DX-S11-A1-5); lane `s11-write` W5; wave 3
- amend F7-22 · **CLOSED · S11-B1 (decided, DX-S11-B1-5)** · a preview right after Apply reuses the proposal's preview (same bytes, pins, binding and window → same reuse key); characterization tests on both sides (`ai-native-s11-b1.spec.ts` "… F7-22 preview after A…", `writeIndicatorPathA.test.tsx` "every declared pin carried"); wave 1
