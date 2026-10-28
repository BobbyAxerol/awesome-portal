# AI Native · real browser E2E report (A2 §11, §16.2)

```text
status:   running register · last update 2026-10-29 (S12 P7 + P8, gates QE-3 / QE-4)
cell:     ai-native-cell on primus-research (DX-319, DX-328), tested commit 247c5f184dbd5e317342b80bf5a13d785db44438, last migration 1723680000180
provider: TEST_ADAPTER in the provider slot (server-side scripted adapter, DX-325); receipts with no agent turn (T003, T004, J01) record provider_mode OFF; no native provider; no AI lane PASS is claimed (DX-322)
receipts: owner-only files in the cell home (~/.config/ai-native-cell/receipts/247c5f184dbd/<test_id>.json, mode 600), never in Git; this table carries their sha256-16
```

Every row below ran in a real browser (Playwright, headless Chromium) against the cell's real BFF, Control API, portal-api, QuantBT worker and PostgreSQL. No `route.fulfill`, no HAR, no stub. Fault rows (J10, J12) inject labelled dev-cell faults only: browser offline, `cell.sh compose restart control-api`, the flag env toggle. Specs: `apps/portal/frontend/e2e/ai-native/real/*.real-spec.ts`, config `playwright.real.config.ts`.

## Images of the tested commit

| Service | Image id |
|---|---|
| control-api (+ python worker) | `sha256:46dc3769a6e520707af1d03b4cc1e82b38243a0ddcaf5ac96b6c482460283b1d` |
| portal-api / quant-worker-py | `sha256:45ddd0e6631349512dec11643414a8616379d3079812ba91748b58ece59a0b3b` |
| portal-web | `sha256:c978220bcfc7dc3cd5acb976bd4145b42f9a5b00bc38db24546842bc729b7f89` |
| portal-postgres | `sha256:cf78e76683b9ca8c5733cbbdce6c9262b45b6767934dd0a95e671f9a0fc20685` |
| portal-nats | `sha256:b83efabe3e7def1e0a4a31ec6e078999bb17c80363f881df35edc70fcb6bb927` |

## Receipts

| Receipt (`test_id`) | Requirement | Lane | Actor | Result | Canonical run | sha256-16 |
|---|---|---|---|---|---|---|
| `QE-T003-admin-shell` | QE-T003, QE-T097 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `b1292de695768a36` |
| `QE-T004-researcher-negatives` | QE-T004 | BROWSER_DOMAIN_REAL | USER (member) | PASS | none | `d351c6f97ca29dc1` |
| `QE-T004-outsider-session` | QE-T004 | BROWSER_DOMAIN_REAL | USER (non-member) | PASS | none | `878fef2fe012792f` |
| `QE-J01-manual-delta-ai-native-ON` | QE-J01, QE-T001, QE-T002 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_92a07c1052e8ab4232a682682765dbe4` | `7f29fadc116ca9d2` |
| `QE-J01-manual-delta-ai-native-OFF` | QE-J01 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_1cf01e08b24deab1a89a4370fbf41764` | `b8d34ecf22c99b42` |
| `QE-J02-cold-analysis` | QE-J02 | BROWSER_DOMAIN_REAL | ADMIN + outsider | PASS | none | `a0c52935447896ee` |
| `QE-J03-imported-draft` | QE-J03 | BROWSER_DOMAIN_REAL | ADMIN | PASS | none | `b68192743084cd63` |
| `QE-J04-fixed-probe` | QE-J04 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_ff6c9fe00624b5b7e2a2614bae92a309` | `024199084558ab90` |
| `QE-J05-agent-actions` | QE-J05 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_bf836d28154ecbbabe3a0d242f0e208c` | `e33fe8ff2c9cd4df` |
| `QE-J06-matched-batch` | QE-J06 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_422e92db9bac958197be17989372d691` | `8c7833292530382d` |
| `QE-J07-protocol-readout` | QE-J07 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_22ab289782387db81e18b185c9a46f39`, `rrun_d1aad6101ec593de808c99bf8c8c3c1d` | `550a38072bf4e87f` |
| `QE-J08-evidence-next-version` | QE-J08 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_bf836d28154ecbbabe3a0d242f0e208c` | `aa924cf0d4564133` |
| `QE-J09-permissions-multi-user` | QE-J09 | BROWSER_DOMAIN_REAL | ADMIN, member, outsider, revoked | PASS | none | `ff2420631625deaf` |
| `QE-J10-crash-reconnect` | QE-J10 | BROWSER_QUANTBT_REAL (fault) | ADMIN | PASS | `rrun_9a4f1c1506712ca50bef6ee9ffec6759` | `f26a8f3c83d37094` |
| `QE-J11-long-context` | QE-J11 | BROWSER_QUANTBT_REAL | ADMIN | PASS | `rrun_22ab289782387db81e18b185c9a46f39`, `rrun_d1aad6101ec593de808c99bf8c8c3c1d` +1 | `a290caebb6aecc19` |
| `QE-J12-flag-off-restore` | QE-J12 | BROWSER_QUANTBT_REAL (fault) | ADMIN | PASS | `rrun_28467bb2e318e4d61552db4621202b91` | `a7b4ccb313813922` |
| `BR-110-drill` (scripted, `receipts/br110/summary.txt`) | QE-J12, BR-110 | OPS_DRILL | operator | PASS | none | `e3ae1c5a0ac06950` |

All receipts were written on the images above, built from the committed head by `cell.sh export`. Later commits change documentation and one real-lane spec (the J06 final wait for the next snapshot read); specs are not part of the images, and the J06 receipt above was written by that spec.

## What each journey proved

**QE-J01 · manual Delta outside AI Native.** The flow is Research New Run with the built-in `av_delta_rsi_polynomial_alpha_1_0_0` → window suggestions (200) → preflight (201) → run create (202) → Run Progress RUNNING → COMPLETED.
- The API read back profile `p04.fixed-qualification.v1` and the same binding.
- Evidence Hub: 8 tiles, each exact server string found in `GET /evidence`, with unit words present.
- Report: 6 headline values match `GET /report`; 1 is withheld with its reason code.
- The page made no AI Native request.
- The same pass ran with the cell's AI Native flag OFF (module `404`) and ON (`200`), with the same result.

**QE-J03 · imported source → native gates → DRAFT.** In a BUILD session, 02 "Start from template" created a draft with no alpha id.
- Saving a controlled contract error (`fast` low 30 > high 20) made Check FAIL on native gate 4 (gates 5–7 SKIPPED). No registration happened.
- After the fix, Check PASSed with a native gate receipt.
- At review the person named the alpha id. Register DRAFT then answered `av_…` DRAFT with `replayed false` and asked for no performance evidence.
- After a reload, 03 read the registered DRAFT from the server.
- Duplicate bytes in a second draft: registration replayed the same version.
- Same alpha id and version with other bytes: `409 RESEARCH_IMMUTABLE_ALPHA_VERSION_CONFLICT`, nothing created.

**QE-J04 · AI Native manual fixed probe.** From that DRAFT, Prepare experiment opened 04.
- The plan inputs were typed by hand: data, four end-exclusive bounds, seed. The compiler asked for the range pins and they started empty. No default was invented.
- Check plan → `READY_TO_APPROVE`. Approve & run → `202`, with dispatch inside the request.
- The research authority admitted one canonical run (`p17.imported-signal-notional.v1`, binding = the J03 version), with no FIXTURE label. A reload mid-run kept the same run.
- 04 states: RUNNING → evidence PENDING_RUN_EVIDENCE → COMPLETED → evidence PARTIAL.
- 05: the person pinned the run.
  - The QuantBT Results dock shows the run's native C06 cells: `max_drawdown_fraction` PRESENT · 0, `TRADE_COUNT` PRESENT · 1, protocol, revision. Absences are typed with reason codes (`sharpe` NOT_APPLICABLE · `P13_OOS_RETURN_ZERO_VARIANCE`).
  - The memory readout card reads REAL and counts persisted reads only: `sourced` 0, EVIDENCE `NOT_EVALUATED · EVIDENCE_NOT_READ` (DX-200).
  - "Open in Evidence Hub" led to 6 native tiles, each equal to the `GET /evidence` string.
- 06: Create next draft made a child `derived_from_source` the version. The live region says no run and no evidence carried.

**QE-J02 · cold analysis.** A cold 01 Send created the session; the reply is labelled TEST_ADAPTER.
- `POST analyses` (FORMULA, USER origin) → 202 QUEUED → SUCCEEDED on the python worker, chip REAL. The card shows the code digest, the rendered code and a TABLE artifact (READY · 1 row · coverage COMPLETE · sha256).
- Find counterexamples on a FORMULA card is disabled with its typed reason (needs an episode analysis on bars).
- Draft a source from this → draft with origin ANALYSIS whose scaffold cites the analysis; edit, Save, reload keeps the bytes.
- The non-owner and the other identities read `404 ANALYSIS_NOT_READABLE` / `DRAFT_NOT_READABLE`.
- CANDLE half BLOCKED: FIXTURE and VENUE contexts answer `422 MARKET_BINDING_NOT_RESOLVABLE` on this cell (no readable bars, R5).

**QE-J05 · agent actions (scripted adapter).** A run and an alpha pinned from the Run Library.
- `read_context` / `read_evidence` on 05: REAL receipt cards and exposure rows from gateway tool calls (evidence hub, lineage, freeze, requested spec, session context).
- Question card → the person's Send answer → closed `answered`; the continued turn says nothing was approved or run; no approval POST, Run Library unchanged.
- `authoring_propose` on 03: one proposal under Problems › Proposed fix; the person's Apply fix moves the draft head (receipt names the checkpoint). `err_repeated_ids`: one proposal for a repeated call id.
- `experiment_prepare` on 04: a DRAFT plan; the agent's `experiments.approve` is DENIED (not a tool). The person's Check plan → READY_TO_APPROVE → Approve & run → one canonical run binding the registered version.
- `memory_propose` on 05: observation + decision CONTINUE, both PROPOSED for the person. Request review → `rvw_…` READY (scripted `review_submit`, not inference).

**QE-J06 · matched batch.** Setup registers an always-exposed test rule (not an alpha) through the API.
- Baseline probe approved on 04 → COMPLETED, Hub readiness PARTIAL (flat equity, F10).
- Reuse on a node whose pins differ → INCOMPLETE `REUSE_NOT_EXACT`. Exact-spec reuse → INCOMPLETE `REUSE_RUN_NOT_COMPLETED` (readiness PARTIAL, not COMPLETE): positive reuse BLOCKED by F10.
- 2×2 batch without reuse → READY_TO_APPROVE (new_runs 4, reused 0) → Approve batch → Run the rest (each a double click) admits exactly one node per click, 0 → 4, retrying while `409 DISPATCH_PACING_ACTIVE`; backend counts planned 4 · admitted 4.
- Pause dispatch is not offered once every node is admitted (recorded, no reason shown).
- An approval valid +20 s lapses: 04 shows EXPIRED, Run the rest is replaced by "Review remaining work", the node admitted under it is kept; Review remaining work → rev 2 READY_TO_APPROVE for the node not started, the admitted node not rerun. The new approval is gated by the session's probe allowance (3 approvals used: baseline, batch, short validity): 04 reads `Approve batch` disabled · "probe allowance used for this session · nothing dispatched" (the server's reason; until the next snapshot read the old head's row reads "not offered").

**QE-J07 · protocol and readout.** The requested spec of an imported run reads `three_window_decay · mode_1_decay · 1 trial`.
- 05 shows the protocol as published; the window chip lists IS / OOS / holdout from the requested spec (title: fixed windows are never folds), no fold label.
- `read_context` and `read_more` outcome lines give each gateway read its typed outcome, verbatim: most SUCCEEDED, the search read `FAILED READ_UNAVAILABLE`, one read `DENIED TOOL_NOT_IN_TASK_SUBSET`; exposure rows are written per operation (readout, sparkline, series, replay, split, hub, profile, compare, alpha registry, run library, journey, session context…).
- Open in Compare → pick the second run → Research Compare in pair mode.
- A plan request naming `optimization_mode` → `400 AI_NATIVE_EXPERIMENTS_INVALID`; modes 4 / 5, walk-forward and per-fold causal are not in the AI Native contract.

**QE-J08 · evidence → next version.** 00 Discuss a run → 01 pending → first Send pins the run server-side. `/enter?target=ai_native_read&from=evidence_hub` → 05 with Back to Evidence Hub.
- Save lesson › observation (cites the card's receipts); an assessment by API (no UI); decision draft CONTINUE → Review decision → 06 Accept → ACCEPTED, three separate records in the profile.
- 06 Create next draft → child `REGISTERED_VERSION` origin, no run or evidence inherited; edited on 02 → 06 Check PASS → Register DRAFT → a new version, parent unchanged.
- Back to Evidence Hub leaves the module; browser Back / Forward restore 05 and the return link.

**QE-J09 · permissions, causal scope, revoke.** Member and non-member read the admin's session, draft and save as `404` with no id or count echoed; Run Library outsider `404`; usage totals WORKSPACE only for ADMIN (member gets ACTOR with the reason).
- A member (role USER) registers a DRAFT in the personal workspace; Check plan → INCOMPLETE `RESEARCH_RUN_CREATE_FORBIDDEN` (after DX-335: 04 reads `refused · RESEARCH_RUN_CREATE_FORBIDDEN`); a forced approval → `409 PLAN_DIGEST_MISMATCH`; no run.
- Scope CAUSAL → empty reason refused client-side → RETROSPECTIVE with a reason (seq 0 → 1), exposure kept.
- cell-revoked's membership removed by SQL while its question waits: the open stream ends the session (`auth.expired`, "Portal session expired"), the card and data are gone; late reply `404 AI_NATIVE_INTERACTION_NOT_FOUND`, next message `404`, nothing dispatched.

**QE-J10 · crash, reconnect, restart (labelled dev-cell faults).**
- Offline plus a control-api restart cut the open stream: 01 shows "reconnecting · events after cursor N · nothing is replayed"; back online the stream resumes and the next reply arrives live. (Playwright offline alone does not cut an open EventSource.)
- A second tab on the same session shows the reply to a message sent in the first, without reload.
- Restart while a question waits: after reload the same card takes the answer (revision 1, CONTEXT_ONLY); the scripted adapter lost its in-memory turn, so the gateway reports `PROVIDER_UNAVAILABLE` typed, nothing dispatched (F11); Retry turn → 202, a new attempt.
- Restart right after Approve & run: after reload 04 reads the run id; the Run Library holds exactly one run of that alpha (no blind resubmit).
- `once_then_fail`: the model fails after the committed proposal → Retry turn → "Retried; the proposal exists once.", proposals 1 before and after.

**QE-J11 · long context.** Two completed imported runs, a FAILED run and the alpha pinned.
- After five 15 000-character turns the configured compaction wrote a checkpoint covering 9 turns: every pinned ref kept exactly, 4 tool receipts (session context, requested spec, freeze, lineage), exposure closure 16 · EXPOSURE_REQUIRES_REVIEW.
- `read_context` after the checkpoint resolves; every earlier exposure row kept (8 → 44); pins unchanged.
- Usage, with the scripted receipts as expected values: cumulative → FINAL 300 / 20 counted once; revisioned 100 → 150 keeps 150 / 12; reported zero keeps cache_read 0 (REPORTED); missing → UNKNOWN with null counters (never 0). 01 Context › model lists the tasks.
- 06 Details lists the checkpoint; Branch → child session, 50 exposure rows inherited from the parent (carried, never reset); back on the parent the first message and receipts are listed.
- Review failure → retry review BLOCKED (no select hook on the cell).

**QE-J12 · flag-off, re-enable, restore.** A probe admitted through 04, then `FEATURE_AI_NATIVE=false` by the runbook path (env + recreate control-api).
- The module answers 404; 01 reads "AI Native is not available in your current workspace."; `/research/quantbt` loads; the Run Library still lists every earlier run.
- No AI Native row moved while off (analysis attempts, outbox, job outbox, dispatch attempts, turn attempts, review attempts, provider bindings, events).
- The admitted run belongs to Research: its worker's progress post to control-api failed (`Connection refused`) while control-api was recreated, the attempt stopped at its last heartbeat and Research failed it after the lease; AI Native did not resubmit it (one run for its logical key) — F12.
- Re-enabled: snapshot 200, session / draft / revision counts equal to before, 01 shows the first message, 04 still binds the run.
- BR-110 drill (scripted, `receipts/br110/summary.txt`): 73 tables · 6 552 rows · 28 functions · 122 triggers dumped and restored into a disposable DB of the cell PostgreSQL; row-count diff 0, facts diff 0, 0 unvalidated constraints; append-only refuses an UPDATE on the copy; the drill DB dropped and the dump deleted. The 3 artifact manifests are inline rows (no bytes on the volume).

## Findings

| # | Finding | Kind | Disposition |
|---|---|---|---|
| F1 | A Blank / template draft has no alpha id and the 03 review never sent one: every such Register DRAFT was refused `422 REGISTRATION_ALPHA_ID_INVALID` | AI Native FE defect | fixed (DX-330), failing-first unit test |
| F2 | The re-read after a draft write could join the first in-flight snapshot read of a fresh session, leaving Save disabled on "no draft yet" | AI Native FE defect | fixed (DX-330), failing-first unit test |
| F3 | New Run offered no profile in a fresh cell (`SYMBOL_TIMEFRAME_COVERAGE_NOT_PUBLISHED`): the research dataset index is an operator step | cell configuration | `cell.sh index` (DX-328) |
| F4 | With `FEATURE_AI_NATIVE_READOUT` the 05 memory readout card counts persisted reads only; the native C06 cells of the pinned run are on the same page in the QuantBT Results dock | design (DX-200), not a gap | closed: QF-05-02 PASS |
| F5 | Research admits at most 8 unregistered import sources per actor (TTL 600 s; `503 RESEARCH_ADMISSION_SATURATED`); back-to-back J03 reruns hit it | research limit (correct behaviour) | reruns spaced; recorded |
| F6 | An analysis stayed QUEUED: the governor re-inserted a released reservation (23505) and the cell artifact volume was root-owned | AI Native BE defect + cell | fixed (DX-331), failing-first tests; volume owned by `node` in the cell image |
| F7 | 05 drew no card for an agent question; 06 accepted a stale decision target; an unedited child draft was read-only | AI Native FE defects | fixed (DX-332, DX-333, DX-334), failing-first tests |
| F8 | Eight clear-flow correctness defects from the walk-through (#1, #3, #7, #10/#16, #12, #18, #19) and J07 (#28, window chip ignored `requested_spec.windows`) | AI Native FE defects | fixed (DX-335), failing-first tests |
| F9 | DX-335 #7 restored a stale buffer when the editor remounted around a successful Save ("Save will be refused (CAS)"), caught by J02 / J03 / J08 on the first rebuilt cell | AI Native FE regression | fixed (DX-336), failing-first tests; receipts above are on the fixed images |
| F10 | p17 imported-signal-notional runs keep flat equity (20 000 → 20 000, net return 0) even for a constant non-zero signal; Hub readiness PARTIAL, so exact reuse (needs COMPLETE) cannot be shown positive | research runtime (protected) | Research request filed (S12_P7_P8.md §6); J06 records `REUSE_RUN_NOT_COMPLETED` |
| F11 | The scripted adapter keeps a turn in process memory: after a control-api restart it no longer knows a waiting turn, so the gateway reports `PROVIDER_UNAVAILABLE` typed ("nothing was dispatched"); the answer stays stored and Retry turn starts a new attempt | test adapter limitation (correct platform behaviour) | recorded; native resume semantics are a provider question |
| F12 | The flag is an env var, so the runbook recreates control-api. The QuantBT worker (`quant-worker-py`, engine 1.1.1 / native 0.4.2) posts run progress and retained receipts to control-api over HTTP (`research_retained_receipt._post`); while control-api restarts the post fails `Connection refused`, the attempt aborts at its last heartbeat, and Research fails the run after the lease (not resubmitted) | research worker (protected) / runbook | Research request filed; runbook rule: drain in-flight runs before a toggle |

## Fault matrix (A2 §15.1)

| Fault | Evidence | State |
|---|---|---|
| Session expiry / membership revoke | J09: revoke while a question waits → `auth.expired`, Portal session expired frame, data gone, late reply / next message 404, nothing dispatched | REAL PASS |
| Source edited while preview / validation runs | `ai-native-authoring.spec.ts` "latest request wins: a late older result is never current…", "TTL passed → EXPIRED; head moved → STALE…" | UNIT / DB |
| Proposal Apply in two tabs | `ai-native-s12-p3.db.spec.ts` "Apply on a moved head is refused and adds no row"; `ai-native-drafts.spec.ts` stale head 409 with the current head | UNIT / DB |
| Parse / preflight TTL expired | `ai-native-batch-faults.spec.ts` W1 crash in the JIT preflight → lease expiry → one run; F5 research TTL on the cell | UNIT / DB + REAL (F5) |
| Quota / resource full | J06 `409 DISPATCH_PACING_ACTIVE` with retry; F5 `503 RESEARCH_ADMISSION_SATURATED`; `ai-native-experiments-faults.spec.ts` F6 preflight 503 quota → WAITING_RESOURCE, nothing automatic | REAL + UNIT |
| Approval expired in a batch | J06: EXPIRED shown, admitted node kept, Review remaining work → rev 2 asks a new approval | REAL PASS |
| Create timeout / 502 / 503 after send | `ai-native-dispatch.spec.ts` "a timeout → OUTCOME_UNKNOWN; a late 202 … ADMITTED late"; `ai-native-experiments-faults.spec.ts` F4 / F7 reconcile | UNIT / DB |
| Two dispatch workers / double click | J06 double clicks admit one node each; J10 restart at approve → one run; `ai-native-s12-p2a-runner.spec.ts` two runners step once (lease fence) | REAL + UNIT |
| Worker crash / result after lease | `ai-native-analysis.spec.ts` fenced terminal-once; `ai-native-experiments.spec.ts` crash window W1 fences the old token; J12 shows the Research owner failing a lost run after its lease (F12) | UNIT / DB + REAL |
| App restart while a question waits | J10: card and revision survive, answer stored CONTEXT_ONLY, nothing started by default; continuation typed failure + Retry (F11) | REAL PASS (F11) |
| Evidence completed, not published | J04: 04 RUNNING → PENDING_RUN_EVIDENCE → COMPLETED → evidence PARTIAL, run and evidence states apart | REAL PASS |
| Hub / series revision mismatch | `ai-native-s12-p2b-consumer.spec.ts`, `ai-native-context.spec.ts` (revisioned reads, lane conflict 409 kept as data) | UNIT |
| Report reader with a side effect | `ai-native-readers-2.spec.ts` REAL report: NOT_READY pending absence, the tool refuses a REAL reader | UNIT |
| Provider unavailable / review failure | J10 `once_then_fail` → Retry reuses the proposal; `ai-native-reviews.spec.ts` FAILED_PROVIDER keeps the readout, retry ordinal 2; browser review failure BLOCKED (no select hook on the cell) | REAL + UNIT; review browser BLOCKED |
| Large / truncated output | J07 `read_more` "one page is not the whole ledger"; J11 compaction with typed closure policy; `ai-native-readers-1.spec.ts` truncated exactly when something was left out | REAL + UNIT |
| Identity / alpha change while streaming | J09 revoke ends the stream; `ai-native-s11-c1.spec.ts` alpha switch rebases and keeps the exposure closure; `ai-native-s11-c2.spec.ts` identity change refused | REAL + UNIT |
| Flag off / rollback | J01 OFF, J12: new work refused (404), data intact, accepted canonical work left to Research (F12) | REAL PASS (F12) |

## Clear-flow walk-through (A2 §11.4)

An AI persona (cell-researcher, USER role) walked 00–06 on the cell at 1440×900 and 390×844, with one slow-network pass (`route.continue` after 4 s, no fulfill). It read only what the pages exposed. It is not a human usability study. Evidence (aria snapshots, screenshots, traces) stays in the owner-only cell home (`walk/`).

| # | Screen | Finding | Severity | Disposition |
|---|---|---|---|---|
| 1 | 02 | resolve refusal hid the server reason and request id and named the source already chosen | CORRECTNESS | fixed DX-335 |
| 2 | 01 / 02 | 01 invites candle analysis; datasets are metadata only and fixture / venue candles are off on the cell | CLARITY | same root as R5 (no readable bars); recorded |
| 3 | 02 | formula placeholder used bar columns that need a binding; no function list | CORRECTNESS | fixed DX-335 |
| 4 | 02 | output-name refusal text names the wrong rule for a 48-character name | CLARITY | recorded |
| 5 | 02 | a formula card shows receipts, not the value, until Open code | CLARITY | recorded |
| 6 | 01 | the session on 01 does not list its analysis cards | CLARITY | recorded |
| 7 | 02 → 03 | unsaved source edits vanished on a step change; Check then read the older revision | CORRECTNESS | fixed DX-335 (+ DX-336) |
| 8 | 02 / 05 | toolbar Check / Run with QuantBT only navigate; also shown on read-only 05 | CLARITY | recorded |
| 9 | 02 / 03 | the same toolbar buttons are enabled on one screen and disabled on the other with no source | CLARITY | recorded |
| 10 | 03 / 04 | draft / version pickers listed ids only | CORRECTNESS | fixed DX-335 |
| 11 | 03 | review registration reads "awaiting approval" for the person's own confirmation | CLARITY | recorded |
| 12 | 04 | a USER's refused plan read PLAN_INCOMPLETE and "awaiting your approval" | CORRECTNESS | fixed DX-335 |
| 13 | 04 | dataset / symbol / timeframe are free text | CLARITY | recorded |
| 14 | 04 | "Experiment #1" becomes "#2" after Check plan (same experiment, new revision) | CLARITY | recorded |
| 15 | 05 | Run Library / Lineage leave the module without saying so | CLARITY | recorded |
| 16 | 05 | Choose run listed run ids only, workspace-wide | CORRECTNESS | fixed DX-335 |
| 17 | 05 | values read as raw codes (`PRESENT · 0 FRACTION`) while the Run Library shows `+0.00%` | CLARITY | recorded |
| 18 | 01 | slow load looked empty (welcome, "waiting for input") | CORRECTNESS | fixed DX-335 |
| 19 | 01 | header said MARKET pinned while the source bar and Layers said none | CORRECTNESS | fixed DX-335 |
| 20 | 01 | nothing says in plain words that replies are scripted | CLARITY | recorded (TEST_ADAPTER label shown) |
| 21 | 01 | the conversation is one text node to assistive tech | CLARITY | recorded |
| 22 | 01 | research brief stays empty after six messages | CLARITY | recorded (brief is the person's to write) |
| 23 | 00 | rows "untitled · no title set", told apart only by id; no stage map on 00 | CLARITY | recorded |
| 24 | 00 | row does not reflect draft, analyses or an incomplete plan; "needs action 0" | CLARITY | recorded |
| 25 | 06 | "Register 1.0.0" offered on a template draft that has no alpha id | CLARITY | recorded |
| 26 | 00 / 01 / 02 | 390 px: 00 scrolls sideways; 01 / 02 composer partly off screen | CLARITY | recorded |
| 27 | all | breadcrumb never names AI Native | COSMETIC | recorded |

What worked, per the walk-through: the sign-in page with no session; opening a page creates nothing (01 creates the session on the first Send); disabled actions carry reasons; 03 gate results name the exact revision; probe cost and allowance before approval; a refused formula queues nothing and says so.

## Not yet covered by this register

The AI lanes (native provider, QE-P); the CANDLE analysis half of J02 and the causal cutoff refusal of J09 (no readable bars on the cell, R5); review failure → retry review in the browser (no select hook); positive exact reuse (F10); Research-side entry hooks (BR-09 / BR-86); a separate load lane; Firefox / WebKit. The full QE-T status is `QE_T_REGISTER.md` (42 PASS · 13 BLOCKED · 53 NOT_RUN); hand-off status `IN_SCOPE_WORK_REMAINS`.
