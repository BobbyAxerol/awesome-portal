# W3E as-built · F76 / F69 / F70 / F75: the latest state after a finite burst (A3 §9.1, §9.2, §9.4)

Base: `832aa150` (fetched from `primus-research:awesome-primus-portal feat/ai-native/anx-00-01-thanhvuong` into `SP/w3e`).
Patch: `SP/a3/W3E.patch` = `git diff --binary 832aa150` with the new files added intent-to-add first. `git apply --check` passes on a clean `832aa150`.
Nothing is committed in the clone: the patch is the deliverable. The dev cell was not touched: no HTTP, no SSH into it, no writes. The server DB lanes were not used because this packet has no DB spec.
Logs: `SP/a3/W3E_logs/`.

## 1. Files changed

Every path is inside AI Native (`apps/portal/frontend/src/features/ai-native/**`, `apps/portal/frontend/e2e/ai-native/**`, `upgrade/ai_native_loop/implementation/cell/**`), so **no new scope-manifest entry is needed**.

| File | A3 code | Why |
|---|---|---|
| `src/features/ai-native/state/readAfterRead.ts` (new) | §9.1, F76 | F72's rule for any cached read. With no read in flight, the read starts at once. With a read in flight, it is left to answer and one read is owed after it. The debt is kept per query hash, through a QueryCache subscription. The copy is always marked stale, so no invalidation is dropped. Only active queries read. A write's own `invalidateQueries` still replaces the read in flight. |
| `src/features/ai-native/state/live.ts` | §9.1, F76 | `applyLiveEvent`: the subject reads (experiment, analysis, the session's analyses, command, preview, branch) and the provider read go through `readAfterRead`. Before, they used `invalidateQueries`, whose default `cancelRefetch: true` cancelled the read in flight on every event. |
| `src/features/ai-native/state/useAnalysis.ts` | §9.1, F76 | `useRereadOnRevision(sessionId, revision, queryKey)`: it asks the cache through `readAfterRead`. Before, it used the render's `isFetching` and a cancelling `refetch`. **The signature changed**; its only caller is below. |
| `src/features/ai-native/screens/SessionAnalyses.tsx` | §9.1, F76 | Passes the list's query key to the new signature. |
| `src/features/ai-native/state/ConversationStore.tsx` (shared hot file) | §9.1, F76 | (a) `onGap` reads the snapshot through `readAfterEvent`. Before, it called `refetchSnapshot`, which cancelled. (b) The F26 "snapshot older than the invalidation" effect does the same. (c) **New defect found and fixed:** the gap's Activity read had no scope guard. When it answered after a session switch, it applied the old session's events to the new session's projection, moved the cursor and reopened the new session's stream. `recovering` is now per session and compared with the session currently shown. |
| `src/features/ai-native/screens/StartResearch.tsx` | §9.1 (spec support) | `data-activity-seq` on 01's Activity rows, so the real spec compares rows by sequence with the server's Activity. |
| `src/features/ai-native/__tests__/a3w3eLatestAfterBurst.test.tsx` (new) | §9.1 | The failing-first unit tests (§2). |
| `src/features/ai-native/__tests__/a3w3eBurstClassifier.test.ts` (new) | §9.4 | Pins the classes of the spec's classifier through a stand-in page that emits Playwright's lifecycle events. |
| `src/features/ai-native/__tests__/s12P29a.test.tsx` | §9.1 | Two tests had the gap's cancel as their premise ("an invalidation replaces the post-receipt read"). Their event lands as a client gap: the stream opens at 0 and the event is sequence 7. Rewritten to the new contract: nothing replaces the post-receipt read, Send waits for it, and one read follows. Both new versions are red on the base. |
| `src/features/ai-native/__tests__/s12P31ListBurst.test.tsx` | §9.1 | The four `useRereadOnRevision` cases now use the new signature with a real QueryClient and held reads. They keep the same claims: nothing on mount, one read after the read in flight, the last revision of a burst is read, and no read is owed to another session. |
| `e2e/ai-native/real/burst.ts` (new) | §9.2, §9.4, F69/F70/F75 | Observation-only recorders. `recordReads` keeps the request lifecycle and classifies each request. `recordStream` is a second reader of the session's SSE, run from Node with the context's own cookies and dev identity. `largestGap` is a small helper. |
| `e2e/ai-native/real/cell.ts` (shared) | §9.4 | `Receipt.burst?: BurstEvidence`, an optional typed field. `writeReceipt` already spreads it into the receipt and into the redacted copy. Additive only. |
| `e2e/ai-native/real/qe-p30d-library-page.real-spec.ts` | §9.1, §9.2, §9.4, F76 | Rewritten burst part plus pagination generalised to N pages (§2 item 2). |
| `upgrade/ai_native_loop/implementation/cell/stability_burst.sh` (new, 0755) | §9.2 | The targeted runner (§2 item 3). |
| `upgrade/ai_native_loop/implementation/cell/README.md` | §9.2 | One paragraph on the runner. |

## 2. Per item

### Item 1 · code (F76 in code): **done**

Causes at `832aa150`:
- `state/ConversationStore.tsx:402` `onGap` → `void refetchRef.current()`. That is `refetchSnapshot`, a write's re-read, which replaces the read in flight.
- `state/ConversationStore.tsx:348` (F26 effect): the same cancelling call.
- `state/useAnalysis.ts:114-125` with `screens/SessionAnalyses.tsx:21-23`: the hook gated on the render's `isFetching`, then called the query's `refetch()`, whose default is `cancelRefetch: true`.
- `state/live.ts:208,213` `invalidateQueries(..., refetchType: "active")`: the default `cancelRefetch: true` cancelled the subject read on every event. This is the same shape as F72, so it was changed too.
- `state/ConversationStore.tsx:404-418`: the gap's `readActivityAfter(...).then/finally` had no check that the session was still the one shown.

Rules the change keeps:
- **No invalidation is dropped.** The copy is marked stale even when no read starts.
- **A read that answers after a newer scope never overwrites it.** Keys are per actor, workspace and session. The owed debt is per query hash, so an inactive old scope sends nothing. The gap's Activity read is guarded.
- **After a save or approval receipt the next read reaches that revision.** A write's re-read still replaces the read in flight: `invalidateQueries` on the screens, and `refetchSnapshot` for the snapshot, unchanged. An event during that read is owed one read after it.
- I did not refactor `WorkspaceStore.readAfterEvent` onto `readAfterRead`, to keep the hunk tight. It is the same rule and could be unified later.

Unit tests, red on the old code and green on the new:

| Test (file) | Base `832aa150` | Candidate |
|---|---|---|
| `a3w3eLatestAfterBurst.test.tsx`: 202 experiment events during a read; 202 attempt events on the analysis and the session's list; a failed read keeps the debt; a write's re-read replaces and the event follows; 202 revisions plus attempt events on 01's list (DOM rows = server latest); a gap during a snapshot read; a gap's Activity read answering after a session switch | **7 red** (201 aborted reads; the gap aborted the snapshot read; the new session's `lastSeq` became 4) | 7 green |
| same file: "stale for its next mount" and "owed read not paid by another scope" (guards) | 2 green (by design, not a regression) | 2 green |
| `s12P29a.test.tsx` 2 rewritten cases | 2 red (the gap replaced the read) | 2 green |
| `s12P31ListBurst.test.tsx` 4 hook cases | 4 red (signature: the old hook calls the key as a function) | 4 green |
| `a3w3eBurstClassifier.test.ts` 3 cases | n/a (new module) | 3 green |

Red log: `fe_red.log` (new file alone) and `fe_red_all_on_base.log` (13 red / 26 green across the three files on a base worktree). Green log: `fe_green.log`, `fe_green_all.log` (42/42).

Lanes:
- AI Native FE lane: base 1309 passed / 16 skipped (`fe_lane_base.log`); candidate 1321 passed / 16 skipped, twice in a row and once after the last edit (`fe_lane_cand_1/2/final.log`).
- The first candidate lane, kept as `fe_lane_cand_0_before_s12P29a_adapt.log`, failed 3. Two were the s12P29a premise above. The third was `s12P30a` "a session with no analysis draws nothing", on an `act()` warning from `WorkspaceRunCard`. It passed in 3 isolated runs and in the 3 later full lanes, and on the base lane. It is recorded here and not explained.
- `tsc -p tsconfig.json`: the same 22 errors as the base (`src/research/**` casing on macOS), none in AI Native.
- e2e typecheck: `SP/a3/tsconfig.w3e-e2e.json` (strict, `noUnused*`) passes on the spec, `burst.ts`, `cell.ts` and `receipt-reporter.ts`.
- Full FE lane on the Mac: 270 failures, identical file by file on base and candidate (`fe_full_base_1.log`, `fe_full_cand_1.log`: macOS case-insensitive `dataDeclaration`/`DataDeclaration`, plus `src/execution/*`). The candidate has 12 more passing tests (the new ones).

### Item 2 · spec (F76 in the spec): **done, written and typechecked, not run** (the lead runs it)

`qe-p30d-library-page.real-spec.ts`, test `QE-P30d-library-next-page`. What each assertion proves:
- **Workload.** Every run registers max(202 closing floor, `P30D_BURST`, the largest workload recorded in any earlier receipt of this test). An older receipt is read from its "N registered in" line; a new one from `burst.workload`. The burst is never skipped: `TARGET` and `P30D_SETUP_MAX` are removed, and the run fails if fewer than the workload were acknowledged. It runs at 4 at once, like the closing; another `P30D_SETUP_PARALLEL` value goes into the run's limitation. A fresh tag comes from `P30D_RUN_TAG` plus a time-based nonce.
- **Never (0, not ≤ 1).** This applies to every snapshot and 01 analyses-list read of the session from the first write to quiet. `burst.ts` classifies each request by what it got first, then by how it ended:
  - The classes that must stay at 0: `APP_CANCELLED` (ERR_ABORTED with no status, same page, same session), `CACHE_304_INVALID`, `HTTP_4XX`, `HTTP_503`, `HTTP_5XX`, `TIMEOUT` (ERR_TIMED_OUT, or no end at the close), `NAVIGATION_ABORT`, `SCOPE_SWITCH` and `OTHER_FAILURE`.
  - `CACHE_304_VALID` requires If-None-Match to equal the ETag a 200 of the same URL gave this page, under the same signed-in context.
  - `NETWORK_CHANGED` (F70) is counted apart and written into the run's limitation. The payload checks still apply to it.
  - F75: a 304 followed by Chromium's ERR_ABORTED counts by its status, never as a cancel.
  - Raw records go to `burst.request_lifecycle`, each with its class, failure text, the page's session at failure and `navigated_while_open`.
- **Floor and bounds.**
  - Every `snapshot.invalidated` the stream reader saw is followed within 2 s by a snapshot answer that leaves the page holding that revision. This is read from the body the page holds; a valid 304 keeps its 200's body.
  - The page's snapshot revision moves at least once.
  - At least one list read answers, and one starts after the page took its last revision.
  - Snapshot reads ≤ events + 2 × page stream reopenings + 2. List reads ≤ revision moves + 2. Together these mean reads are coalesced and there is no cancel loop.
- **Stream.** The spec reads the session's own SSE from Node beside the page. It records sequence, type, reason, announced `snapshot_revision` and local receive time into `burst.stream_events`, plus any terminal frame.
- **Latest payload, after a wait for quiet.** Quiet means 3 s with no stream event and no snapshot or list read in flight, waited for at most 60 s; not reaching quiet is itself a failure.
  - The snapshot the page holds has `event_cursor` ≥ the last event's sequence and `snapshot_revision` ≥ the last announced revision.
  - It equals the spec's own GET of the same URL on revision, cursor, context revision, pins and actions.
  - The footer shows `snapshot R · cursor C` of the server's read.
  - 01's Activity rows (`data-activity-seq`) equal the server's Activity, every page, minus the four types 01 draws no row for.
  - The Context tab's `[data-pinned-ref]` (the selection) equals the server's pins.
  - The analyses list the page holds, and its DOM rows, equal the server's list.
- **Per run text.** The first assertion is the run's target. The limitation is assembled from what happened in that run (parallelism, NETWORK_CHANGED, stream reopenings, a terminal frame, an early stop) plus two fixed scope sentences. The fixed F72/F73 texts ("809 aborted", "154 aborted") are gone.
- **Failure receipts.** The receipt is written on failure too (`status: FAIL`, with `burst` evidence), then the error is rethrown. Burst checks are `expect.soft`, so all of them report.
- **Pagination (F47).** The Library dialog is walked to the end: one click per server page, each sending a cursor the page's own reads answered, and the rows and count line equal the spec's own reads of every page. This is needed because the total now grows by the workload every run.
- `mapped_requirement_ids: ["F47", "F76", "QF-SH-36"]`. No matrix row names F72, F73 or F76; the lead may want a QF row for "latest after burst".

### Item 3 · runner: **done** (dry run only)

```
bash upgrade/ai_native_loop/implementation/cell/stability_burst.sh <n>
```

- It runs the burst spec n times in a row from `apps/portal/frontend` with the real config and its reporters (the receipt reporter still keeps every attempt's trace). The workload is the spec's rule; each run gets a fresh `P30D_RUN_TAG`.
- For each run it keeps, under `receipts/<commit12>/stability/<UTC stamp>/run-<i>/`, every file that run wrote: the receipt, the shareable copy and the Playwright JSON report (found by mtime_ns and size), plus `playwright.log` and the new attempt folder names. Failures are kept too.
- It prints one line per run (rc, status, workload, acked, stream events, quiet, snapshot and list classes, page stream count, folder) and a summary: passes, the longest run of passes in a row, whether three were in a row, and where everything was kept. The summary also goes to `summary.txt`.
- Exit codes: 0 only if every run passed, 1 otherwise, 2 on bad usage.
- It never calls `cell.sh`, docker or compose, opens no port and reads no credential.
- Checked: `bash -n`, the usage errors, and a dry run with a fake `npx` in a scratch home (pass/fail alternation, receipts copied, summary). It has not been run against the cell.

## 3. Contract changes

- No API route, field or migration. No flags.
- Receipt: an additive optional `burst` object, typed as `BurstEvidence` in `burst.ts`, in the `v1-proposed` receipt.
- DOM: `data-activity-seq` on 01's Activity rows.
- The `useRereadOnRevision` signature changed (internal).

## 4. Proposed DX rows and what this moves

- **DX-A3W3E-1.** Event and revision re-reads never replace the read in flight: `readAfterRead` for the subject and provider reads and 01's list; `readAfterEvent` for the gap and F26 snapshot re-reads. A write's re-read still replaces. The two s12P29a cases were rewritten because their premise was the gap's cancel.
- **DX-A3W3E-2.** The gap recovery is scoped to its session. This was a new defect: the old session's late Activity answer reached the new session's projection and reopened its stream.
- **DX-A3W3E-3.** The burst spec's rules: workload = max(202, env, recorded); never = 0 with a classifier; follow ≤ 2 s by payload revision; latest = payload equal to the server's reads after quiet; receipt on failure; N-page walk.
- **DX-A3W3E-4.** `stability_burst.sh` gives at least 3 targeted runs at the same workload, with every receipt kept.

Findings:
- F76 code part: fixed. Spec part: rewritten. It needs one full closing on fresh volumes plus `stability_burst.sh 3` (A3 §9.2).
- F72 last-event clause: now payload-based.
- F73 path: covered by a unit test; the spec asserts its list bounds.
- F75: classifier in this spec only. `cell.ts`'s `failed_network_summary` still lists 304s as failed, unchanged.
- F70: counted apart.
- F69 (`workspaceRoutes.test.tsx`): **not addressed**. It passed in 1 of 1 full lane each on base and candidate here, which is too few to say anything.

Real specs that must prove this in the closing:
- `QE-P30d-library-next-page`, three times consecutively through the runner.
- `QE-P19A-gap` and `QE-P19A-reconnect`, because `onGap` changed.
- `QE-P30e-*`, which use 01's analyses list.

## 5. Still blocked / limits

- Nothing is blocked by a right or a resource. The real spec and the runner have never run against a cell (this wave's rule).
- Assumptions the closing will confirm or refute:
  - `snapshot.invalidated`'s `payload.snapshot_revision` is on the same scale as the snapshot's `snapshot_revision`. It is the same counter in `invalidation.ts:67`.
  - The cell accepts the Node SSE reader with the context's cookies plus `x-dev-access-email`.
  - 2 s is enough on the cell for every invalidation. It is a stated target, not tuned.
- If the test hits its Playwright timeout (50 min), the catch does not run and there is no receipt; the reporter's attempt folder keeps the trace.
- Each run adds the workload's versions to cell-outsider's personal workspace, so the dialog has more pages after every run. Nothing else on the cell reads that list.

## 6. Noticed elsewhere

- `cell.ts` `observe()` still reports every 304 as a failed request in `failed_network_summary` (F75) for every other spec. The classifier in `burst.ts` could replace it, but that is a cross-spec change for the lead.
- The `s12P30a` `act()` flake noted in §2 (seen once).

## Reuse report

Reused:
- F72's rule, in the same words and semantics.
- TanStack's own `invalidateQueries` / `refetchQueries({ cancelRefetch: false })` and the QueryCache subscription; no new store.
- `registerOne`, `newSession`, `registeredPage`, `distinct` and `median` of the existing spec.
- `writeReceipt`, `observe`, `signedIn` and `devEmail` of `cell.ts`.
- The FakeEventSource pattern of the existing unit tests.
- Existing DOM hooks: `#an-agent-panel`, `[data-pinned-ref]`, `[data-session-analysis]`, `footer.an-footer`, the Agent tablist.

New:
- `readAfterRead.ts`: F72 generalised to any key; the snapshot keeps its own copy for now.
- `burst.ts`.
- `stability_burst.sh`, which follows `runbook_check.sh` conventions.
