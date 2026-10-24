# F14 · items left after the S10 closeout (ANX-09 module layer, plan v2)

status: PROPOSED · BASELINE_RECEIVED 7818d563 · opened 2026-10-24 by S10-D1 from the S10 as-built notes and lead audits; renumbered across packages (C1 F14-01…03, B1 F14-04…06, B2 F14-07…08, A1 F14-09…11). Owner in the status cell: T thanhvuong, `lead`, `B (codex)` counts as Q (lead decision S9 D1 Q2), Q Bobby.

| # | Item | Source | Status (2026-10-24) |
|---|---|---|---|
| F14-01 | `rows_dropped` lives only in the worker job / result contract; the public `AiNativeArtifactManifest` does not carry it, which needs a migration column (DX-S10-C1-6) | S10_C1 leftovers (was C1 F14-01) | OPEN · B (codex) |
| F14-02 | The gateway does not enforce a tool's `task_kinds` at execution for v0 attempts; only the planner subset filters | S10_C1 leftovers (was C1 F14-02) | OPEN · B (codex) |
| F14-03 | An idempotent replay of a send with `action_id` is refused 409 when its flags were turned off after the first send: the classifier runs before the replay lookup (`AN/gateway/policy.ts` `classifySendAction`, `AN/message.service.ts:114`); accepted, to be documented | S10_C1 leftovers (was C1 F14-03), lead audit | OPEN (record only, T) |
| F14-04 | Only `LocalSubprocessRunner` can cancel a RUNNING attempt (`AN/analysis/analysis.ports.ts` `cancel?`, `AN/analysis/local-runner.ts:107`); with several control-api replicas or a remote transport, cancel answers 409 `ANALYSIS_CANCEL_NOT_AVAILABLE` | S10_B1 leftovers (was B1 F14-04) | OPEN · B (codex) |
| F14-05 | The upstream run status after admission is read live on `GET commands/{id}` and never stored, so it has no transition to announce; the FE keeps its command poll (DX-S10-A1-4) | S10_B1 leftovers (was B1 F14-05) | OPEN · B (codex) |
| F14-06 | Task STOP cancels the session's analyses by scanning at most 4 pages (`AN/analysis/analysis.service.ts:584` `onTaskStopped`) | S10_B1 leftovers (was B1 F14-06) | OPEN · lead |
| F14-07 | Lexical terms observed in a process that restarts before any search is served are lost: `observe` (`AN/gateway/read-tools-2.ts:433`, `index.observe` at `:438`) does not await a flush to `lexical_observed_terms` | S10_B2 leftovers, lead audit | OPEN · T |
| F14-08 | The S9-Q2 upgrade spec is now "upgrade 154 → latest with S7 rows" (`apps/control-api/test/ai-native-upgrade.db.spec.ts:276`); every later migration must keep it and the "fresh database up through the latest migration" describe (`:244`) green | S10_B2 leftovers; lead server run 6 / 6 | CLOSED · lead (rewritten, server 6 / 6) |
| F14-09 | `src/execution/r2Ledger.test.ts` failed on the 5 S10 routes (cancel, accept, core-entries, core/approve, selection) | S10_A1 leftovers | CLOSED · lead (ledger `route_count` 329 → 334; FE 546 / 546) |
| F14-10 | The B1 live sample names are swapped: `ai-native/live/samples/analysis-cancel.cancel-requested.json` carries `outcome: CANCELLED`, `analysis-cancel.cancelled.json` carries `CANCEL_REQUESTED`; tests and the A1 lane pick by `outcome` | S10_A1 discrepancies | OPEN · T |
| F14-11 | Worker cancel on a real runner, B2 writes on a real cell: NOT_RUN (the A1 lane and the Mac lanes are `PASS · fixture`) | S10_A1 leftovers | NOT_RUN · Q (BR-66) |
