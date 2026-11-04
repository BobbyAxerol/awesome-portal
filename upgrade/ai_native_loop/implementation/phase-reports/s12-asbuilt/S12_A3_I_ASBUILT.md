# A3-I as-built · frontend core rows, UX rulings, Resume summary, demo defects

Clone `SP/a3i` at 9d618e51, three local commits (never pushed):
- `959ce22e`: three fork patches merged (`I_ra.patch`, `I_rb.patch`, `I_rs.patch`).
- My own work.
- The real spec for my work.

The deliverable is `SP/a3/I.patch` (`git diff --binary 9d618e51`, 78 files, +4267 / −410). `git apply --check` passes on `SP/a3base`.

Parts of the work were run in three forks, each in its own clone. Their detailed notes stay next to this file:
- `I_logs/ra_notes.md`: QF-04-06 and QF-03-16.
- `I_logs/rb_notes.md`: QF-SH-16, QF-01-05 and QF-06-13.
- `I_logs/rs_notes.md`: Resume summary.

My own red and green logs are in `I_logs/own/`. The forks' logs are in `I_logs/ra|rb|rs/`.

control-api `node_modules` links to `SP/p30be/...`, as the lead's note says. `SP/s12w2` is damaged.

## 1. Files changed

Everything is inside the ai-native paths, except the three `packages/contracts/**` files marked **OUT**.

### My own work
| File | Item | Reason |
|---|---|---|
| `fe/state/workingDraft.ts` (new) | 2a | `usePinWorkingDraft`: pins a draft as the session's DRAFT through `context.update`, replacing any other DRAFT pin; returns the refusal text when the pin is refused |
| `fe/state/startDraft.ts` | 2a | 01 `Use template` / `Start blank` / `Open existing alpha` always pin the draft. Before this, they pinned only when a DRAFT was already pinned |
| `fe/screens/WritePathA.tsx` | 2a | 02 `createDraft`, `Draft a source from this` and `pickDraft` pin through `pinPatch` |
| `fe/screens/NextVersion.tsx` | 2a, 2b | 06 `Create next draft` / `Create child` and the picker's `Open` pin the draft. The Register gate gets the cases "already registered (unedited child)" and "checked on another draft" |
| `fe/state/nextVersion.ts` | 2b | `registeredBytesReason`, `checkedElsewhereReason` |
| `fe/screens/RefineCandidate.tsx` | 2a | 03 `openRegistered` and the picker's `Open` pin the draft |
| `fe/state/conversation.ts` | 2c | `ConversationTurn.refusedCalls`: each non-SUCCEEDED `tool.call.completed`, once per call, on its attempt's latest segment |
| `fe/screens/StartResearch.tsx` | 2c, 3 | `TurnMessage` draws `[data-refused-call]` lines; adds `refusedCallLine` and `CALL_REMEDY`. The 01 dock tools take `requires`, and `startDockStatus` replaces the constant "no draft · nothing to check" |
| `control-api/src/ai-native/provider-test-adapter/scenarios.ts` | 2c | the scripted `review_submit` closing says "Review not submitted…" when the gateway refused |
| `fe/state/axes.ts` | 3 | `AWAITING_CONFIRMATION` |
| `fe/state/refine.ts`, `fe/state/drafts.ts` | 3 | 03 Register review and 02 PROPOSED read `awaiting confirmation`; `awaiting approval` is left for the 04 compute approval |
| `fe/state/researchEvidence.ts`, `fe/screens/ReadResults.tsx` | 3 | `c06Display` (Research `formatMetric` by the published unit) is drawn beside the exact C06 value, plus a `CopyExact` button. The 05 dock routes take `requires` |
| `fe/shell/LibraryDialog.tsx` | 3 (F63) | `OpenFocusButton.requires` plus `requiredGate` |
| `fe/state/verifyInputs.ts`, `fe/screens/VerifyProbe.tsx` | 3 | `fixedPinNames`: a FIXED contract pin is drawn read-only on 04 and still goes into the spec |

Tests:
- New: `__tests__/a3iRefusedCall.test.tsx`.
- Edited: `nextVersion`, `s12P22aStart`, `writeIndicatorPathA`, `refineCandidate`, `s12P30a`, `readResults`, `s11B5`, `s12P4a01`, `s12P4a05`.
- control-api: `test/ai-native-s12-p3-groups.spec.ts`.
- New real spec: `e2e/ai-native/real/qe-a3i-working-draft.real-spec.ts`.

### Forks
- **ra:**
  - new `screens/StageRegister.tsx`, `screens/MatchedPlanCard.tsx` and `state/matchedPlan.ts`;
  - hunks in `VerifyProbe.tsx` and `RefineCandidate.tsx`;
  - 2 tests and 2 real specs.
- **rb:**
  - new `state/pinToSession.ts`;
  - hunks in `StartResearch.tsx`, `BriefCard.tsx`, `RefineCandidate.tsx`, `VerifyProbe.tsx`, `NextVersion.tsx` and `state/nextVersion.ts`;
  - `test/ai-native-s11-b4.spec.ts`;
  - 1 new real spec, and 2 real specs edited.
- **rs:**
  - control-api `session.*`, plus `drafts/`, `authoring/`, `experiments/` and `analysis/` stores, repositories, ports and services;
  - `screens/LoopMap.tsx` and `state/axes.ts`;
  - `state/resumeFacts.ts` deleted;
  - 2 new control-api specs (one of them a `.db.spec`), the contract spec, and 2 real specs edited.
  - **OUT** (A3 code "Resume summary", §3.2 `packages/contracts/**`):
    - `packages/contracts/openapi/ai-native-session.openapi.json`
    - `packages/contracts/generated/ai-native-session.d.ts`: **written by hand**. The lead must run `npm run generate:ai-native-session` and diff.
    - `packages/contracts/contracts-snapshot.json`: two digests.

**Shared hot files the lead must merge with care:**
- `session.contract.ts`: additive `Session.summary`.
- the generated contracts.
- `StartResearch.tsx`, `NextVersion.tsx`, `RefineCandidate.tsx`, `VerifyProbe.tsx`: three hands edited these, and they merged cleanly here.

There is no `ai-native.module.ts` change and no migration. The reserved number 1723680000189 is unused.

## 2. Items

### Item 1 · five DX-400 rows: built
All five are built or proven. None is PASS until the closing runs its real spec.

| Row | State | Condition → action → result (short) | Evidence |
|---|---|---|---|
| QF-04-06 | **done (unit)** | Plan source = the session draft's head, and the server's `alpha.register_draft` row is enabled for those bytes → `Register DRAFT` on the 04 stage → one confirmation → `POST authoring/registrations`, the same request as 03. Nothing runs or is approved. When the row is not offered, the button is disabled with the server's reason and `Register on 03` stays. | `a3iStageRegister.test.tsx`: 4/4 red on base, then green. Real spec `qe-a3i-stage-register` |
| QF-03-16 | **done (unit) / partly vs hi-fi** | The head probe is CONFOUNDED → card listing differs / same / stays different → the person picks which inputs to align (data, windows, seed), using the baseline's requested spec → head re-check if the head moved → `POST experiments/{id}/plans` (CAS) → 04. Approval stays on 04. The hi-fi's `sizing` is `route_params`, which no probe input sets, so it is listed as not alignable. | `a3iMatchedPlan.test.tsx`: 4/4 red on base, then green. Real spec `qe-a3i-matched-plan` (skips when the workspace has no completed probe run) |
| QF-SH-16 | **done (unit)** | A chip in the sent message resolves to an unpinned ref → one `context.update` → `conversation.send` at the answered revision. A refused pin means nothing is sent, and the screen says so. A chip whose ref is already pinned, or that has no ref, writes nothing. The pin goes through the same dispatch and one-per-kind rule, so there is still one pin authority. | `a3iPinsChips.test.tsx`. Real spec `qe-a3i-pins-chips` (06 part) |
| QF-01-05 | **done (unit)** | Generic `Pin to session` on 01: on the brief card (pins the working draft) and on the Context › `can pin` rows (any ref kind 01 holds), plus Unpin. A brief is not a context ref kind, so only the draft is pinned. | `a3iPinsChips.test.tsx`. `qe-a3i-pins-chips` (01 part), `qe-p20b-pin-next-turn` |
| QF-06-13 | **proven, semantics unchanged** | BR-85: the child gets its own cursor and history, takes the branch turn's pins once (re-checked), does not carry later pins, carries exposure, and leaves the parent unchanged. The dialog now gains `pins` and `history` rows saying so. A2's wording "pins not inherited" is what must change. | `ai-native-s11-b4.spec.ts` QF-06-13. It also passes on base, since this proves existing behaviour, so there is no red log. `s11B4.test.tsx`. `qe-p19d-branch-scope` gains 2 assertions |

### Item 2 · demo defects: done

**(a) Working draft never pinned.**
- Cause: `state/startDraft.ts:104-105` pinned only `if hasPinned`. `screens/WritePathA.tsx:398-399` was the same. 06 `createChild` / `Open` (`NextVersion.tsx` ~649, ~1225) and 03 `openRegistered` / `Open` never pinned at all.
- The server's draft axis falls back to the session's newest draft (`drafts.service.ts:759`), so the screen showed a draft the agent could not see.
- Fix: one hook, `usePinWorkingDraft`, used by every entry, so switching drafts re-pins. A refused pin is shown, and 01 does not open 02 after one.
- Tests that failed first, then passed (`own/pin_register_red.log`, `own/pin_02_red.log`, then `pin_register_green.log`, `pin_02_green.log`):
  - `s12P22aStart` "with a session the create carries it". This existing test asserted `patches()=0`, which encoded the bug, so its assertion is changed.
  - `s12P22aStart` "A3I: a refused pin stays on 01".
  - `writeIndicatorPathA` "A3I: a draft created with no DRAFT pinned is pinned".
  - `nextVersion` "Create next draft pins the child".

**(b) 06 Register stuck on "reading the gate receipt".**
- Cause: the register affordance targets the newest validation on the head digest, which can belong to any draft (`validation.service.ts:351`). A check on an unedited child reuses the parent draft's record (`validation.service.ts:154-161`).
- 06 drops a record of another draft (`NextVersion.tsx:478`, `validation = held … draft_id === draft.draft_id`). It then waited forever. The red log shows exactly the owner's "Register draft · reading the gate receipt".
- Registering that record would register the other draft (`registration.service.ts:114`, `getDraft(validation.draft_id)`). For an unedited child it would just replay the parent version (`:120-121`).
- Fix: 06 says why instead:
  - `already registered · <version> · these are its exact bytes · edit and save the child, check it, then register a new version`, when the head bytes are already a registered version and the registration is not this draft's;
  - `checked on draft <id> · that check registers <id>, not this draft · …`, when the record belongs to another draft.
  - In both cases nothing is posted.
- Tests: `nextVersion` "an unedited child …" and "a check on the same bytes that belongs to another draft …". Red, then green.
- Not changed: the server still offers Register enabled for an unedited child (`authoring.axis.ts:65`, `registered_alpha_version_id` only when `registration.draft_id === head.draft_id`). See §6.

**(c) review_submit in ASK.**
- Ruling, from the gateway rules: `reviews.submit` is `task_kinds: ["REVIEW"]` (`policy.ts:396-398`). Its effect `PROPOSE_CHANGE` is allowed in both ASK and BUILD (`policy.ts:105`).
- The refusal comes from the task kind, not the mode: a chat turn is CHAT. A person's `Request review` on 05 opens a REVIEW task in ASK and works; `ai-native-s12-p3-groups.spec.ts:687` already proves that.
- So ASK keeps allowing reviews only through Request review, and the gateway is unchanged.
- UI fix: every refused or failed tool call is drawn on its reply as `<tool> · DENIED <CODE> · not done · <server words> · next · <remedy> · the reply's words do not change this`, and rebuilt from the stored event after a reload.
- The scripted adapter's closing no longer says "Review submitted" over a refusal.
- Tests: `a3iRefusedCall.test.tsx` (`own/refused_red.log`, then green). `ai-native-s12-p3-groups.spec.ts` "outside a review task" (`own/review_text_red.log`: "expected 'Review submitted…' not to contain", then green).

### Item 3 · UX rulings: done except the Portal Map row, which is G's
1. **`awaiting approval` on 03.**
   - 03 Register review and 02 PROPOSED now read `awaiting confirmation`. The title says it is the person's own confirmation, runs nothing, and is not a compute approval.
   - 04 keeps `awaiting approval` (Approve & run).
   - `refineCandidate`, `s12P30a` #11 and `writeIndicatorPathA` were red, then green (`own/ux_confirm_*`).
   - The 04 journeys' "awaiting approval" is unchanged.
2. **Raw metric.**
   - The exact C06 value stays as the cell text, the value a lesson cites and that real specs compare against.
   - Beside it: `reads <formatMetric by unit>`, shown only when the unit is one Research formats and the reading differs from the exact value.
   - A `copy` button copies the exact decimal. It says `copied`, or `copy not available · select the value`.
   - No unit is guessed.
   - `readResults` C06 test was red, then green (`own/ux_metric_*`).
3. **F63 dock tools (01, 05).**
   - A tool is enabled when its navigation row and the action its target performs are both offered: `authoring.validate`, `preview.request`, `proposal.apply`, `experiments.approve`.
   - It is disabled with the real reason when that action is absent (switched off) or refused as NOT_PERMITTED / NOT_ENABLED / UPSTREAM.
   - A precondition the target screen resolves (no draft yet) keeps the route open.
   - The 01 status line no longer says "nothing to check" beside an enabled Check.
   - Red, then green (`own/ux_f63_*`). Two older tests now give their snapshot the rows a deployment with every feature on publishes.
4. **FIXED `notional`.**
   - A FIXED contract pin is drawn read-only on 04 as `<value> · fixed by the source's contract · bound as declared`.
   - It is still sent in the plan spec; the test asserts `pins.fee_bps` is in the POST.
   - `s11B5` was red, then green (`own/ux_fixed_*`).
5. **`AI_NATIVE_NOT_READABLE` / `TOOL_REF_NOT_PINNED`.**
   - `CALL_REMEDY` adds a remedy line for these codes, plus TOOL_NOT_IN_TASK_KIND / SUBSET and BUILD_MODE_REQUIRED.
   - The unreadable remedy never says a record exists or belongs to someone.
   - Red, then green (`own/ux_remedy_*`).
6. **Portal Map `data_mode: NONE`: not edited.** A3-G owns the Portal Map. Copy I propose to G: `no dataset needed · this feature reads no market data`, instead of "No data contract yet".

### Item 4 · Resume summary: done (fork rs)
- `GET sessions` rows carry an additive `summary`, `ai_native.session_summary.v1`, with:
  - pins;
  - draft: id, head, seq, registration, validation;
  - plan: status, seq, derived, approval;
  - analyses: an exact count and the newest status.
- A part that could not be read is typed `NOT_READ` with `NOT_ENABLED` or `UNAVAILABLE`.
- It is computed with a fixed set of `= ANY($n)` batch queries per page: 36 SELECTs whether the page has 3, 12 or 50 rows (server DB spec).
- The ETag includes the summary, and the cursor is the existing one.
- 00 draws every row from the summary, row 11 and "Show more" pages included. The per-row reads are removed.

Measured at 50 rows on the server test DB:

| | requests | bytes | rows with facts |
|---|---|---|---|
| before | 21 | 71 629 (a lower bound) | 10 / 50 |
| after | 1 | 31 286 | 50 / 50 |

The 21 requests come from the cell's QE-P30e receipt. Neither byte figure was measured on the cell (blocked, §5).

Lost: the `run` / `evidence` lines that rows 1–10 used to show, and `plan.derived` for an approved head, because command state cannot be batched (DX-A3I-rs-1).

Tests:
- New backend unit spec: 12/12 red, then green.
- Contract spec: 2 red, then green.
- New DB spec: green on the server.
- `s12P30a`: 9 red, then green.

### Item 5 · walk of 00–06 on the cell: not done (blocked)
- The browser pane and the proxy answer 401 `SESSION_REQUIRED`.
- Signing in means `/__live/signin`, which reads `identities.json`, closed by COMMON.
- So no click-walk, no 1280/1440/1680 check, no provider-OFF manual path and no no-op list exists from the cell.
- What exists instead is unit and real-spec code:
  - Apply ≠ Register ≠ Run: Register posts no plan or approval (ra tests); Apply in `writeIndicatorPathA`.
  - Alpha B never receives A's response: the projection keys per task and call.
  - The new dock gating and refusal lines make two silent paths honest.
- None of this replaces the walk.

### Lanes (final tree)
- FE `npx vitest run src/features/ai-native`: **79 files, 1226 / 1226 passed** (`own/lane_fe_final.log`).
- FE tsc: 22 errors, all in `src/research/**` (the `DataDeclaration` / `dataDeclaration` case clash on macOS, already at base); none in ai-native.
- control-api tsc (build config): clean.
- control-api non-DB ai-native lane: **78 files, 1500 passed / 11 skipped / 1 todo**.
- DB spec (rs): 2/2 on the server through the flock recipe.
- The new real spec typechecks (temporary tsconfig at `I_logs/tsconfig.realspec.json`).
- None of the 4 new real specs was run: the cell runs 6f305579.
- One flake: twice, a 3-file FE run failed every test with `ReferenceError: window is not defined` at setup. Single-file reruns and the full lane pass. It looks like shared `SP/node_modules` environment noise; fork rs saw it too.

## 3. Contracts, migrations, flags
- Additive `summary` on `ai_native.session_list.v1` items. It is the zod schema `AiNativeSessionSummarySchema`; the OpenAPI component `SessionSummary` is also additive.
- No route, flag or migration.
- The scripted adapter's text is the only test-adapter change.

## 4. Proposed DX rows (the lead numbers them) and what moves

DX rows:
- **DX-A3I-1 (2a):** every entry that makes a draft the screen's working draft pins it as the session's DRAFT, replacing the old one; a refused pin is said and 02 is not opened. Hi-fi: no visual change.
- **DX-A3I-2 (2b):** 06 Register on an unedited child, or on a check that belongs to another draft, reads a typed reason; nothing is posted. Hi-fi: new reason words.
- **DX-A3I-3 (2c):**
  - Ruling: `reviews.submit` stays REVIEW-task only in Ask and Build, reached through Request review on 05.
  - A refused or failed call is drawn beside the reply with its code, the server's words and a remedy.
  - The scripted `review_submit` closing tells the truth.
  - Hi-fi: the hi-fi has no refused-call line.
- **DX-A3I-4 (§13.2, closes DX-436 (2)):** `awaiting confirmation` on 02 and 03, `awaiting approval` on 04 only. A recorded discrepancy against the hi-fi word. The evidence is spec 03's non-goal "no approval (04)".
- **DX-A3I-5 (closes DX-436 (3)):** the exact C06 value stays primary; a formatted reading appears beside it plus a copy of the exact value. A discrepancy: the hi-fi draws the exact cell only.
- **DX-A3I-6 (closes F63):** dock tools are gated by the route and by the target's action. The hi-fi's all-disabled drawing is the fixture's state, not a rule.
- **DX-A3I-7:** a FIXED pin is read-only on 04 and still bound.
- **DX-A3I-8:** `CALL_REMEDY` wording.
- **DX-A3I-9:** the Portal Map NONE copy proposal for G.
- From the forks: DX-A3I-ra-1…3, DX-A3I-1…3 (rb; renumber), DX-A3I-rs-1…3.

Moved by this packet:
- **Matrix:** QF-04-06, QF-03-16, QF-SH-16, QF-01-05 and QF-06-13 move from DECISION_RECORDED to candidates for the closing; also QF-01-14, QF-05-21 (F63) and QF-01-07 / QF-02-33 (2a).
- **Findings:** F63; the S12-P13 walk-through lines on FIXED `notional` and on NOT_READABLE / TOOL_REF_NOT_PINNED; DX-436 (2) and (3).

Real specs the closing must run:
- `qe-a3i-working-draft`: 2a and 2c. It proves the POST drafts → PATCH pin order, the snapshot pin, the next turn's stored context naming the draft, and the DENIED `reviews.submit` line with "Review not submitted"; it reloads. (2b is unit only.)
- `qe-a3i-stage-register`.
- `qe-a3i-matched-plan`.
- `qe-a3i-pins-chips`.
- `qe-p19d-branch-scope`.
- `qe-p30e-walkthrough` (QE-P30e-resume-states rewritten).

## 5. Blocked (exact resource)
- **Cell walk (item 5) and the cell byte measurement (item 4):** this needs a signed-in dev session cookie for http://localhost:18490 for `cell-admin`. The sign-in route reads `identities.json`, closed by COMMON. Either the lead runs the walk, or the lead allows this packet a sign-in for that identity.
- **Generated d.ts:** openapi-typescript is not installed in any usable copy under SP, so the file is hand-written. The lead runs `npm run generate:ai-native-session`.

## 6. Noticed elsewhere
- The server's `alpha.register_draft` affordance (`authoring.axis.ts:65`, `authoring.affordances.ts:62-69`) is enabled on a head whose bytes are already registered by another draft, and its `target_ref` can name another draft's validation. Registering through it registers that draft (`registration.service.ts:114`). 06 now refuses this case in the UI; 03 still lets the person "register" held bytes, which replays the parent registration. A server gate on these bytes would be the cleaner fix. Not changed here.
- `qe-p19c-register-stage.real-spec.ts`: its limitation sentence ("04 has no inline register") goes stale with QF-04-06.
- The `SP/s12w2/apps/control-api/node_modules` link named in COMMON is damaged.
- `src/research/NewRun.tsx:48` has the import case clash behind the 22 tsc errors.
