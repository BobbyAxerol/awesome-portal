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
