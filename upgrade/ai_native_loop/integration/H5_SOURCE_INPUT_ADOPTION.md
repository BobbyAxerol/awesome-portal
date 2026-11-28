# H5 SourceInput adoption — v1 / S1 foundation

Status: QUALIFICATION_PASS_DELIVERY_PENDING; maximum outcome FOUNDATION_ONLY.
H5/product acceptance remain OPEN. No production editor is replaced in S1.

## Approval / baseline

Bobby approved exactly H5-ADOPT-S1, packet
`/tmp/anpi-h5-bulk-candidate-2wD7wELz/attempt-2/SOURCE_INPUT_FOUNDATION_REQUEST.md`,
SHA256 `67d3cf54895a2218ecbc902d117f6dfced496adf8bc6eb4a71f987a941adf253`.
Clean integration baseline `9a83d72e989cd19d4911fac1338bad9b4afd8e11`, tree
`cc3baac7f63cc9ababbdde1f9718c92860cedd10`.
Read current root/app AGENTS, CLAUDE §§7/9, Unified §15, SourceEditor/sourceBuffer,
three mount sites, private ADOPTION_DESIGN/CONSUMER_INVENTORY, passing candidate
implementation/receipt, frontend config, package locks and console/token gates.
Private candidate: 17 pure tests/3 browser cases, 369388-byte ordinary fill111ms.
Those are feasibility results, NOT React or Portal qualification.

## Exact nine writable paths

Relative to repository root:

| Path | Responsibility |
| --- | --- |
| apps/portal/frontend/package.json | Exact commands6.11.1/state6.7.6/view6.43.15 pins |
| apps/portal/frontend/package-lock.json | Integrity-locked additions, preserve all old entries |
| apps/portal/frontend/src/features/ai-native/sourceInput/SourceInput.tsx | React input/view boundary |
| apps/portal/frontend/src/features/ai-native/sourceInput/bulkInput.ts | Reviewed guards/range/history mechanism |
| apps/portal/frontend/src/features/ai-native/sourceInput/sourceInput.css | Component-scoped semantic tokens |
| apps/portal/frontend/src/features/ai-native/__tests__/sourceInput.test.tsx | React/model invariants |
| apps/portal/frontend/src/features/ai-native/__tests__/sourceBulkInput.test.ts | Pure input invariants |
| upgrade/ai_native_loop/integration/H5_SOURCE_INPUT_ADOPTION.md | Design/inventory/actual evidence |
| upgrade/UNIFIED_IMPLEMENTATION_PLAN.md | Additive §15 index |

SourceEditor, sourceBuffer, WritePathA, RefineCandidate, RegisteredSourceView,
all existing tests, shared CSS/tokens, routes/auth/registry/backend and other
branches stay unchanged. No new product route or production mutable inspector.

## Contract / fixed policies

API: `SourceInput({value,onChange,readOnly?,label?,describedBy?,resetKey?})`.
One EditorView per live mount; destroy on unmount, including StrictMode replay.
No Save/storage/network/revision/digest/permission authority. Only user document
changes emit; selection-only updates never serialize. Echo preserves the view,
caret and history; callback/label/lock changes do not reset. Both state readOnly
and DOM editable lock user input; readonly source remains focusable/selectable.
No Tab indentation binding/focus trap, hidden input or composition-based swap.

`resetKey` explicitly starts a new document/history boundary, even for equal
bytes. Controlled non-echo replacement without a reset is silent, outside user
history; future server-adoption/Reload callers MUST additionally change resetKey.
Never bind it blindly to revision_id: late saved-head arrival may follow newer
typing. SourceEditor retains that fence, CAS409, Save/Reload, actor/draft buffer,
storage failure, step switch and logout rules. Save/mode locks do not reset.

### Raw bytes versus display

LF/CRLF/mixed input and trailing newlines have textarea-equivalent LF display.
Mount/echo/adoption/locks emit nothing, so raw parent revision/CAS/digest remain
untouched. A genuine edit emits the complete LF editable document, not a claim
to reconstruct arbitrary original line separators. Never normalize a stored
registered revision or calculate a replacement digest. Backend cap remains
262144 UTF-8 bytes; 369388 bytes is only a local-input fixture, not save authority.

### Bulk input / reuse

Only trusted, cancelable, unprevented insertText >=32768 UTF-16 units, outside
composition and both locks, uses the reviewed handler. One native target range
(or DOM selection fallback) inside contentDOM maps to checked model offsets;
invalid ranges are refused, not clamped. One isolated normal undo/redo item.
Small input, paste and composition keep library paths; no flags/package patches.
Use CodeMirror viewport and lineNumbers, not virtualized textContent as source.
Scoped CSS uses existing Portal semantic tokens, no global selector/token edit.

Exact official npm pins and required transitives reuse the inspected private
lock, all MIT; retain integrity entries and every existing Portal lock record.
Commands' dependency closure includes language; no language mode/basic-setup/
worker/plugin bundle is enabled. Reuse parent CAS/storage, token and console
gates rather than a second source authority. Unit transactions are NOT native
browser input/history/OS IME evidence.

## Future consumer inventory — read-only, not S1 execution/write scope

Nine units under src/features/ai-native/__tests__:
sourceEditor.test.tsx, s12P9SourceBuffer.test.tsx, s12P7ClearFlow.test.tsx,
writeIndicatorPathA.test.tsx, refineCandidate.test.tsx, a3bRegisteredSource.test.tsx,
s12P4a02.test.tsx, s12P22aStart.test.tsx, s12P12LongSource.test.ts.

29 specs under e2e/ai-native/real, each with suffix .real-spec.ts:
qe-a3b-registered-source, qe-j02-cold-analysis, qe-j03-j04-imported-probe,
qe-j08-evidence-next-version, qe-p12-walkthrough-long-pacing,
qe-p13b-probe-binding, qe-p13b-validation-expiry, qe-p18-loop-map,
qe-p19b-apply-review, qe-p19b-branch-probe, qe-p19b-cas-conflict,
qe-p19b-cold-entry, qe-p19b-market-context, qe-p19b-stale-regenerate,
qe-p19c-align-digest, qe-p19c-branch-check, qe-p19c-gate-chips-fix,
qe-p19c-same-bytes, qe-p20a-refine-rows, qe-p20a-route-library,
qe-p20a-rows-batch, qe-p20b-digest-fault, qe-p20b-regenerate-head,
qe-p22a-start-entries, qe-p22b-recheck-clears-refusal,
qe-w1-proposals-refine, qe-w3c-preview-02, qe-w3c-refine-03,
qe-w5-walkthrough-recheck.

Before S2 review exact selectors/custom labels/value/scroll/no-write oracles;
separate complete public-model readout, focusable control and scroll container.
Inventory does not authorize real provider/registration/compute journeys.

## Actual gates / bounded delivery

Private evidence: `/tmp/anpi-h5-s1-lX2EpNr9`. One qualification plus at most two
evidence-based same-scope remediation passes. Node22 pinned containers through
Bobby primus-build, aggregate3CPU/high6/max8GiB; no host node/npm.

| Gate | Actual state |
| --- | --- |
| Baseline/branch/identity/clean staging before edits | PASS |
| Dependency closure / old-lock preservation | PASS:360 existing records unchanged,12 necessary additions; network0 |
| New pure/React units + existing token gate | PASS69/69:28 pure +15 React +26 tokens;0fail/skip |
| Strict TypeScript / build | PASS exit0;214.979s /41.254s |
| Installed normal hook / source commit | Pending at staging; actual result in source closeout below |
| Git parent/tree/both identities/clean worktree | Pending actual commit |
| Phase-local C4 | SATISFIED after qualification; final delivery readback still required |

Qualification history is retained, not overwritten. Initial admission stopped
before tests because the private cache check required optional packages for
other platforms. Remediation1 corrected that inventory (no version/integrity
drift); units then returned67 PASS/2 FAIL: four JSX attribute strings used
literal backslashes instead of real LF/CRLF. Pure28/28 and tokens26/26 PASS.
Remediation2 fixes only those four fixtures, keeping every assertion. C4's
private absence parser also needs case-insensitive Docker error recognition;
readback proves the exact container absent. CI's transient auto-restart state
is NOT added to the allowlist; admission must observe its approved start-pre
or active/running state. No service action or third remediation is authorized.

Final remediation2 actually completed2026-11-19T06:25:37Z. Exact logs/commands,
image and source seals are in private remediation-2/unit.json, strict.json,
build.json and C4_AFTER.json under the evidence root. All three exact containers
are absent, caps unchanged, old oom_kill11 unchanged; root available188828905472
of665811062784bytes (above20%,below30% observation retained). Publication was
active/running at this final snapshot, but the external CI incident is NOT
declared repaired. Current source/tests are independently complete and ready
for their own unchanged normal-hook commit; do not wait for S2/S3/product gates.
Full frontend suite/browser/visual/responsive/real zoom/OS IME NOT_RUN in S1.
Actual commit SHA/parent/tree/identity/clean Git/normal-hook witness/final C4:
`/tmp/anpi-h5-s1-lX2EpNr9/SOURCE_CLOSEOUT.json` ONLY after that file exists.
Until then source delivery is pending, not preclaimed. This commit's tracking
records the pre-hook state deliberately; the closeout is the readback authority.

Unmodified contributor scope guard on the staged nine-path diff:5 PASS/4 FAIL.
Raw FAILs are package.json/package-lock.json (no contributor hunk approval) and
the two tracking documents (read_only to contributors). Owner disposition is
the explicit nine-path Bobby S1 packet above, NOT a changed manifest/checker or
a relabeled raw PASS. Exact owner-approved staged-path boundary is satisfied.

Incremental coherent commits use unchanged normal hook and both identities
BobbyAxerol <vugioan11022002@gmail.com>; staging frozen during hook.
Local C4 retains external ANPI-CI-READINESS-01 OPEN, owned by Bobby CI host
operator. Do not restart runner/daemon/worker; local cleanup is not host health.
Native/provider requests, QuantBT compute, USD, push/deploy, service actions and
screenshots/baseline changes =0. Preserve every previous raw FAIL receipt.

## Exit / separately approved next work

S1 closes FOUNDATION_ONLY after required gates, normal commit, Git and local C4.
S2 needs separate approval: integrate SourceEditor and exact consumers, prove
CAS409/Reload/actor-draft storage/logout/late-save/registered bytes/no-write.
S3 needs separate approval: actual Screen02/population201/390px ordinaryfill20s,
fullmodel10s/localcopy/scope/console/schema, keyboard, responsive, real zoom and
manual HiFi. Native OS IME remains NOT_RUN. Historical/profile AR-1/AR-2,
custody/legacy and provider-native/product acceptance remain separate.
Rollback: reviewed revert of each independent S1 commit, no data/schema/flags.
