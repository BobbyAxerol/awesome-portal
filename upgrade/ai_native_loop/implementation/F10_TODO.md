# F10 · items left after ANX-07 (S7)

status: PROPOSED · BASELINE_RECEIVED 7818d563 · opened 2026-10-23 by the lead. Owner T unless noted.

| # | Item | Source | Status (2026-10-23) |
|---|---|---|---|
| F10-01 | Accept / reject affordances target only the newest PROPOSED decision; older proposals read "offered on <dcn> · the newest proposal first" | S7-A1 discrepancy (`memory.axis.ts`) | OPEN |
| F10-02 | `Run this batch` on 05 stays disabled: the S5 wiring only prepares a probe | S7-A2 | OPEN |
| F10-03 | Prepare on 05 reads the plan once on click for the registered source digest (the snapshot carries none) | S7-A2 | OPEN (backend field) |
| F10-04 | Review turns skip compaction (state NONE, `NOT_EVALUATED`); older compacted turns may travel as text in a review | S7-B2-F1 | OPEN |
| F10-05 | Register on 06 needs a PASS validation from 03 (Check is not on 06) | S7-A1 | OPEN (product) |
| F10-06 | Capsule selection built in the browser (≤ 32 records, ≤ 9 runs, no experiments) | S7-A1 | OPEN |
| F10-07 | The parent-solid / child-dashed chart on 06 has no test (drawn only with a parity preview) | S7-A1 NOT_RUN | NOT_RUN |
| F10-08 | Every REAL Hub read, review on a real provider, real lineage reader, native cache receipts | BR-04, BR-10, BR-82 | NOT_RUN |
| F10-09 | The two eval files (`ai-native/evals/*`) are not tracked by the contracts snapshot (same as BR-44) | S7-B2 | OPEN |

## S10 amendments (append-only, 2026-10-24, S10 closeout)

Status corrections for rows closed or re-routed by S10; the rows above are not rewritten (DX-289). Format: `- amend <id> · **<status>** · <evidence>`; `tools/gen_open_items.py` reads these lines. Receipts: `phase-reports/S10_CLOSEOUT.md`.

- amend F10-01 · **CLOSED · S10-A1** · 06: any PROPOSED decision the read shows is acceptable / rejectable against itself when the server enables the row; test `nextVersion.test.tsx`
- amend F10-02 · **CLOSED · S10-A1** · 05 `Run this batch` only with `experiments.dispatch_remaining`, one route-12 POST; test `readout.test.tsx`
- amend F10-03 · **CLOSED · S10-B1** · `axes.plan.registered_source` published; 05 Prepare uses it and drops the plan read (S10-A1); tests `ai-native-s10-b1.spec.ts` "F10-03", `readout.test.tsx`
- amend F10-04 · **CLOSED · S10-B2** · review turns go through `planner.commit`, so long reviews write the compaction checkpoint and carry it (DX-S10-B2-8); test `ai-native-s10-memory.spec.ts`
- amend F10-06 · **OPEN · B (BR-116, codex)** · no capsule selection read exists (`AN/capsules/capsules.controller.ts:48`, `:57`); S10-A1 recorded it, nothing drawn
- amend F10-07 · **CLOSED · S10-A1** · 06 parity preview: baseline layer SOLID, every other TARGET_PREVIEW layer DASHED; test `nextVersion.test.tsx`
- amend F10-09 · **CLOSED · lead (DX-298, BR-44)** · contracts snapshot TRACKED covers every `packages/contracts/ai-native/**` file (516 → 631)
