# ANPI-P7 — source intake, mobile repair and final qualification

Status: ASSIGNED / SOURCE_INTAKE_IN_PROGRESS. Owner: Bobby integration.
Assignment: Bobby approved P7 on 2026-11-06, Unified §15.5/§15.19.
Private evidence root: `/tmp/anpi-p7-kzguozp2` (owner-only).

## Boundaries and source ledger

Only B `chore/ai-native-integration-20261104` is writable. No push, target merge,
production activation, release, provider POST or compute POST is authorized by
this source/UI assignment. P7 native/compute allowance is0. Preserve source
worktree WIP and exact source refs; record any later deltas separately.

| Source | Received base | Verified checkpoint | Meaning |
|---|---|---|---|
| B | P6 | `d52181bd24aeb9344450ebb01d35d0acfd769dc7` | P6 closed, normal hook and C4 PASS |
| T | `404d5f0c76e520650be3e11c61f3342eac63b71a` | `98257712b9813008201386ea132409340d576229` | Fetched primus-origin; 20 commits; checkpoint, not certified T_FINAL |
| R | `4b8622e50dc84e26886ecfdeb050968a1c245d3e` | `2faa8968fddbde59b2e59525e334ba3d83886144` | Local committed Research; 24 commits; exclude active WIP |
| R remote | — | `d3d99f26e531c0003415797b932cf2377215a478` | Canonical origin observed separately; verify ancestry before final freeze |

The original prepared T checkpoint was `08c339c24c5c1af8ec0073344cd0a022a00e1a99`.
A read-only remote recheck found5 later commits/17 paths at `98257712…` before
source landing. Preserve its earlier test receipts at their actual source pin.
The standard old merge was aborted only after saving its exact tree, complete
binary patch and owned-file hashes in `delta9825/recovery-checkpoint.json`.
The replacement standard merge receives the newer checkpoint; no commit was
lost or rewritten, and source worktrees/WIP are unchanged. Only the generated
contract snapshot conflicts; regenerate it as before. Merge the two shell
overlaps explicitly, retaining compact panes and the new conversation bypass.

The primus R mirror `7818d563…` is stale and is not R_FINAL. T and R incoming
path sets do not overlap. Legacy merge probes preserved under `checks/`.
The installed Git does not support modern merge-tree flags; failed probes are
retained, not reported as a clean merge.

## T checkpoint intake

Standard no-ff/no-commit merge on B. Conflict:
`packages/contracts/contracts-snapshot.json`; regenerated from combined source.
The actual difference against B is two AI Native schema/type digests; all
Research entries remain. Snapshot check:892 tracked files PASS. Normal root
hook and exact merge-parent/tree receipt are required before source-landed.

First normal-hook attempt correctly refused the new `GET …/ops/workers` route
missing from the live route ledger. Reviewed diff: one added route, no removals;
regenerated ledger438 routes using the existing generator. Checker unchanged.
The failed attempt is retained in `checks/t-attempt01/`. Closing harness26 tests
PASS; ResourceWarning messages from source helper file handles remain disclosed.

Reviewed delta: source migration205/analysis claim fencing (received as206 below), default-off
`AI_NATIVE_WORKER_TAKEOVER`, admin worker fleet read, fixed-sizing consistency,
semantic headings and action-row-controlled dock tools, bounded closing harness,
fixture QA and20 source-reviewed shared visual baseline updates. Existing P6
provider recovery/cache changes survive auto-merge. No automatic provider
multi-host failover is implied by analysis-worker fencing.

T open findings F84/F85 remain source debt: disabled dock/plot scroll focus,
and chart plot minimum height. The newer source registers closing5 and F86's
keyboard bypass while its6th-closing test repairs do not supply a certified
final manifest. Do not call the checkpoint T_FINAL or reuse its receipts as
final-candidate evidence. F86's long source-picker population remains disclosed.
Source A4 scope packet has owner dispositions pending; checker policy FAIL rows
stay honest. Receiving source does not amend immutable guides or waive acceptance.

## R checkpoint intake

After T lands, receive exact committed R checkpoint on B. Expected conflict is
Unified append position: preserve R §§1–14 plus complete B §15. Review approval
native-custody fields, sibling binding and legacy-DR refusal; run affected normal
checks. Do not copy uncommitted Execution/Research work or modify source R.

## UI repair and qualification work order

1. Repair mobile shell overflow at390px: Layers and Agent panels become reachable
   without squeezing the workspace to zero; retain conversation/composer state,
   keyboard focus and reader-only pane preferences.
2. Browser checks at390/660/1280/1440/1680, normal contrast/a11y and nav/OFF;
   fixture evidence and real-API evidence stay distinct. Desktop hi-fi is the
   accepted reference; mobile is the owner-assigned refinement.
3. Review F84/F85 on the combined candidate; repair within assigned UI scope or
   record an exact accepted disposition, never silently waive axe/minimums.
4. Freeze clean candidate C containing final verified T/R pins and patches;
   run affected source/contract/backend/frontend/visual/a11y/migration/ops gates.
5. Run quality/cost native cases only after a new exact allowance; record usage
   provenance/cache unsupported or unknown, pricing revision and latency. New
   QuantBT admissions require an exact approved plan. Reuse prior evidence only
   with an explicit impact analysis, not as proof of changed candidate behavior.
6. Exact owned teardown, capacity/retention C4 and integration receipt; prepare
   B→Research handoff for owner review. No automatic push/merge/promotion.

## Current evidence and exit

P6 final receipt: `/tmp/anpi-p6-25gzevur/checks/P6_PHASE_CLOSEOUT.json`,
PASS/phase_closed=true at d52181bd…; normal hook1942 contracts/14520 backend PASS,
27 skipped/1todo. P7 source/intake checks are recorded as they actually finish.
P7 is open until final source handoff, mobile acceptance, exact-candidate rubric,
required gates and C4 are complete. Missing final source or budget is a named
external dependency; source/UI work continues independently.

## Confirmed intake defect and migration resolution

The private combined fresh migration refused the received worker-fence file:
`history join v1 refused: unreviewed historical catalog entry:
1723680000205_ai-native-worker-fences-v1.sql`. B already owns immutable
`1723680000205_integration-history-join-v1.js`; source T independently allocated
205. This is a real compatibility failure, not a SQL/body waiver.

Stop the owned normal-hook candidate, preserve its partial logs as
`checks/t-attempt02-interrupted-catalog/` (INTERRUPTED_NOT_PASS), and clean only
its recorded containers/network (C4 PASS). No commit or bypass occurred.

Receive the T fence under unused **integration version206**. The SQL bytes are
unchanged, SHA256 `268164d6fd89043b5b710aac511cb3b721c5a51e76f429de2bd708a89284b94c`.
Version206 is absent from pinned B/T/R before this intake. Preserve the existing
205 join file, immutable history catalog, old SQL, migration checker and all
source branches. The original T205 remains in source Git history; integration
versioning is explicit and is not a claim that the T205 source-cell database
has been upgraded. A database already carrying T205 is outside this bounded
upgrade path and must refuse until separately reconciled.

Recheck fresh combined installation and upgrade of the actual retained B/P5
snapshot, then the normal root hook, before source-landed. The first API-cell
failure and subsequent temporary-PG readiness race are retained separately;
the cell waits for the final TCP server, not the transient init Unix socket.

## Provisional affected checks

Private combined backend build and13 suites:322 PASS,1 existing skip. Exact
R native-custody/composition checks:31 PASS in3 suites. Python transport40 PASS
on identical source after correcting only private temporary-executable policy.
These are provisional combined-product evidence, not final C or T certification.

Responsive repair uses one visible mobile pane, preserving mounted workspace,
conversation and composer state. It retains English copy, server scope/action
rows and reader desktop widths. Native return controls fix keyboard scrolling
for disabled dock tools, plot panes and populated inspector values. The chart
retains its text alternative; plot viewport minimum110px. Pane controls44px;
long identity text wraps in its own row; toolbar items scroll without shrinking
labels into each other. Desktop three-pane layout is retained.

TypeScript,92 affected UI tests and build PASS after inspector repair. Final
CSS specificity preserves44px composer controls against later-loaded shared
Research button styles without editing those shared rules. The final26-test
design-token gate and rebuilt assets PASS. Strict browser acceptance PASS:
8 scenarios ×5 widths,40 combinations,158.87 seconds; no new axe waiver.
Strict browser checks cover8 scenarios ×5 widths, drafts, source scope,
keyboard return, populated inspector, API-schema-valid fixtures and no mutation.
All failed attempts remain: batch recovery's deliberate reconciliation is not
an idle no-mutation fixture; cursor tests must respect a disabled first-bar
control. Neither assertion nor axe rule is waived. The final fixture/browser
receipt is `checks/mobile-acceptance/acceptance.result.json`; it reports zero
native/compute POSTs and exact owned C4 PASS. The10 UI implementation/browser files match the
tested private source byte-for-byte; receipt does not certify final candidate C.

The separate real-API restored-P5-data browser cell PASS in46.2 seconds at all
five widths: actual READY review/run/readout agree, reload retains the review,
no page error, no horizontal document overflow and zero axe violations. It also
completed fresh migration and upgrade from the retained B/P5 snapshot under206.
Before/after digests and counts of77 AI Native tables are unchanged. The cell
had no provider credentials or dispatch, no compute and no public listener;
owned cleanup PASS. See `checks/real-browser-provisional/cell-result.json`,
`browser-complete.json` and `read-only-native-integrity.json`. This is actual
API evidence on restored prior native data, not a new native P7 qualification.

Screenshots were inspected at390px (authoring workspace and real review Agent)
and1280px (authoring). Mobile workspace/Agent are separately reachable; the
composer and pane buttons remain44px, drafts/scope persist, and desktop retains
three panes. Screenshot paths and source/fixture labels remain in the private
receipt tree. The source-reviewed20 PNG baselines were received unchanged;
none was regenerated here to absorb a failure.

Remaining: normal T merge hook on the corrected206/UI tree, exact R checkpoint
intake and normal hook, clean final-C checks/impact analysis, source residual
dispositions and separately funded native quality/cost qualification. P7 is
open; no source-final certification or endpoint activation is inferred.

## Broader regression review

Compare-only nonprovider visual gate: **130 PASS /1 FAIL**, not green. The
Command Center Operations/workstation mismatch is4548 pixels: module counts,
registry digest and the AI Native navigation entry differ from the old golden.
The same one-case check on unchanged pre-P7 `d52181bd…` reproduces the mismatch:
actual, expected and diff PNGs are byte-identical between pre-P7 and P7. Proof:
`checks/command-center-baseline-inheritance.json`. No baseline update or waiver
is implied; final visual disposition remains open for owner review.

The first unfiltered frontend run is FAIL:895 files (888 PASS,4 FAIL,3 skipped),
with89,395 PASS,5 expected failures,13 skipped and4 failures (89,417 cases).
Vitest's JSON passed count includes the5 expected failures; do not count them
twice or mistake nested suite totals for the number of failing files.

| Reviewed failure | B-only correction | Guard retained |
|---|---|---|
| Dock test expects exactly4 buttons after a keyboard-return control was added | Assert the4 domain actions separately; verify the return control focuses the selected Dock tab | Navigation and zero-mutation assertions unchanged |
| R2 capability inventory omits incoming `GET /ai-native/ops/workers` | Add the exact read route with existing ADMIN/session policy and no frontend consumer | Route census test, controller and permissions unchanged; no activation |
| Two Engine Atlas cases receive a lazy KaTeX update outside React `act()` | Await the real KaTeX JS/CSS imports inside the test render helper's async `act()` | All assertions, strict console guard, Formula and EngineAtlas production sources unchanged |

All4 affected cases pass in the strict3-file retake:61/61,14.01 seconds, owned
C4 PASS. An isolated unchanged pre-P7 Formula retake also passes10/10; it does
not reproduce the broad-run timing warning and is not claimed to do so.
These repairs add a12th UI/test path and one route-inventory path. No additional
runtime source, guard, test exclusion or visual baseline changed.

The second unfiltered frontend run on the corrected `08c339c24…` private tree
finished in961.31 seconds:89,399 PASS,5 expected failures,13 skipped,0 failed
assertions, but **exit1 /1 failed suite**. `fixtureBff/bundle.test.ts` could not
build its actual server bundle under the read-only `fixture-bff/dist` output.
This is not a green whole-suite receipt. Its JSON's zero failed assertions
must not hide the failed beforeAll. All4 original cases now pass. Keep the
original failure and this separate environment failure without relabelling.
Receipt: `checks/frontend-final-regression/result.json`.

The unchanged bundle test passes3/3 after mounting only its output directory
as64MiB private tmpfs; source/dependencies remain read-only, network disabled.
Neither the test nor build implementation changed. A third entire frontend run
is IN_PROGRESS on the newer `98257712…` combined tree with that bounded output
mount. Receipt: `delta9825/checks/frontend-full/result.json`. It must pass all
original89,417 cases plus the3 added source/P7 tests (89,420), retain the13
skips, and have no failed suite before a normal source hook starts. New build,
five-width strict browser/a11y and restored actual-API checks are also required;
the older source's PASS receipts do not attest the new shell.

The owned T normal hook was stopped before commit while this assertion was
corrected. Its source HEAD/merge parent remain unchanged; partial log and exact
owned C4 PASS are retained in `checks/t-attempt03-interrupted-ui-assertion/`.
The waiting R service was stopped before any Git writer. Resume normal source
intake only after the broad-run failures have been reviewed and the new full
run passes. The earlier single-failure supervisor stopped correctly when the
other3 failures appeared; its STOPPED receipt remains. Any new failure stops
the replacement supervisor before a Git writer starts.

The updated candidate differs from the preceding private product map in only
4 UI/test files (shell, heading tests, compact-pane tests and browser spec).
All2,500 mapped backend/contracts source inputs are identical. Reuse only the
matching1,042 compiled backend artifact bytes and prior backend-build receipt
for the new isolated API cell; do not rename that prior test run as new tests.
`delta9825/checks/backend-build-reuse.json` owns the hashes and limits. New
frontend and actual-API/browser gates still run against the newer source.

The first newer-source API retake correctly refused a duplicate worker205 SQL:
the B-only patch reconstruction added206 but omitted the deletion side of the
rename. Preserve that failed receipt at
`delta9825/checks/actual-api-attempt01-extra-migration/`. Remove only the extra
205 worker file (its exact body remains in206 and T Git). Existing history205,
catalog, migration checker and SQL bytes stay unchanged. File-census validation
now requires no missing **or extra** product files, rather than checking hashes
only for names already in the manifest; all4,609 canonical files match.

The active full frontend source tree is untouched. A separate corrected source
tree for the API has the same1,993 mapped frontend input files and omits only
that extra backend migration. Reuse the already-passing newer-source40 browser
combinations on those exact frontend bytes; rerun the failed fresh/upgrade and
actual-API browser checks on the corrected source. Source landing requires the
new full frontend result, corrected canonical census and new API/C4 receipts.
`delta9825/checks/extra-migration-repair.json` records the correction and limits.

Corrected-source API retake PASS in50.53 seconds: fresh installation, retained
P5 snapshot upgrade, five-width actual-data browser/keyboard/a11y and77-table
read-only integrity. Native/compute0; exact owned cleanup PASS. The40 fixture
combinations also PASS on the newer frontend (263.49 seconds). Frontend build
and TypeScript PASS (206.71 seconds). The unfiltered full frontend now PASS
(1,106.64 seconds):892 passed/3 skipped files;89,405 PASS,5 expected failures,
10 skipped/0 failures across89,420 tests, exit0 and exact owned C4 PASS.

The strict precommit reconciler first stopped because the skip count fell from
13 to10. Exact comparison proves the3 cases in `fixtureBff/bundle.test.ts`
(lane identity, byte-for-byte API equality and SIGTERM exit0) were blocked by
the earlier beforeAll and now actually ran/PASS after the bounded output mount.
All10 other skips are unchanged; there is no new skipped or removed case. The
original4 assertion failures all PASS, and the3 new source/P7 cases also PASS.
Keep the stopped reconciliation receipt and both earlier whole-run failures;
no failing gate was waived or relabelled. Full JSON's89,410 passed includes
the5 expected failures, which are reported separately in the actual CLI count.

## Exact-source scope review

The unchanged source scope checker, run against an exact Git archive of
T98257712 (not integration's renamed migration tree), returns1,784 rows:
1,769 PASS /15 policy FAIL. These are the same10 frozen-input additions,
4 protected guard files and the journey-descriptor migration198 named in the
source scope-resolution pack. No new worker-migration policy FAIL exists on
the exact source tree. An initial diagnostic used the integration root and
therefore reported its absent205 path; that invalid-context result is retained
at `delta9825/checks/source-scope-attempt01-wrong-root/`, not used as T evidence.
Authoritative result: `delta9825/checks/source-scope/result.json`.

Scope policy rows remain pending the named owner disposition; tests passing
does not approve them. Checkpoint receipt and normal merge are distinct from
certifying T_FINAL, final visual acceptance and candidate/native qualification.

## Source finding disposition versus integration acceptance

| Source finding | Integration treatment | Evidence and limit |
|---|---|---|
| F84: disabled Dock tools and chart plot cannot receive keyboard focus for scrolling | Native return controls inside existing scroll regions; populated inspector also has a return control | Strict browser40 combinations, zero axe violations, keyboard-return assertions; no tabindex or axe exemption |
| F85: plot reaches60px instead of the required110px | Responsive chart allocation and minimum plot viewport110px; preserve local controls and desktop panes | Same strict five-width browser gate; no shared hi-fi/token rewrite |

These are tested B repairs, pending source landing and final-C binding. Source
reports remain immutable receipts of their original failures. Neither this
table nor receiving the checkpoint certifies a new T closing manifest or waives
the remaining source scope/visual/native qualification gates.

The new conversation bypass is integrated with compact panes: reveal Agent
before focus, keep its draft/scope, and use the selected Agent tab if the
composer is disabled. Focus stays within the current shell and does not enable
or invoke an action. This is an affected B repair requiring new unit/browser
receipts, not acceptance inherited from the older source.


## Full frontend retake before source landing

The newer-T unfiltered full run completed with exit0:
Test Files  892 passed | 3 skipped (895)
Tests  89405 passed | 5 expected fail | 10 skipped (89420)

All89,417 original cases plus3 reviewed new cases (89,420),10 skips;
the3 formerly blocked bundle cases now ran and PASS; no new skip.
all4 original failing cases now
PASS. The5 expected failures remain disclosed. No case reuse, filter,
console exemption, production Formula change or baseline update.
The initial broad FAIL and stopped supervisor are retained. Exact
reconciliation: `delta9825/checks/frontend-full/reconciled-result.json`.
This allows normal source hooks to resume; visual130/1, final-source
dispositions and final-C native qualification remain open. P7 is not
closed; native/compute0. Landing still requires normal-hook exit0,
exact parents/tree, Bobby identity, clean worktree and owned C4.

## Normal-hook failure and bounded source retake — 2026-11-06

The first complete hook on newer T exited1 after4902.53seconds. Contracts1942
PASS; backend751files/14441tests PASS,4files failed,6 assertion failures,
112 skipped/one todo. Two failed suites never passed their beforeAll admission;
the larger skip count is not a newly accepted waiver. No commit landed and
R/C correctly stopped. Preserve the complete result/log, stopped-service
receipts and exact-owned cleanup under `checks/t-attempt04-full-backend-fail/`.

Five failures are stale integration-owned history-join assertions: the real
forward worker migration206 now needs its own ordinary ledger row after the
immutable205 receipt. Extend exact expected order, old-row preservation and
forward-not-join provenance; move the temporary future-migration fixture to207.
Do not alter SQL, the immutable catalog, join runner or provenance guard.
The stream failure and two blocked native suites reject the private harness's
alphabetic `p7t` hostname suffix. Use unique numeric suffixes in the private T/R
drivers, matching the normal runner and unchanged disposable-host guards.
Do not broaden the guards or skip the Execution suites.

Run the affected real-PG suites and restore drill, then the unchanged full
normal hook. This retake changes integration-owned tests and private harness
plumbing only; product and previously tested frontend bytes remain unchanged.

## Owner approval scope correction — 2026-11-06

Bobby approved the three-service source sequence and preparation of a C-bound
budget packet. The exact message explicitly says “chưa cấp allowance”. The
previous interpretation as a conditional native allowance was incorrect.
Preserve the rejected private interpretation as superseded evidence; the
current authority receipt is
`checks/qualification-preparation/owner-sequence-approval.json`.
At most14 requests/USD14.15 remains a proposal, not a granted allowance.
No provider key was loaded, no dispatch grant installed and no native request
or QuantBT compute occurred. Native and compute allowance/counters remain0.
After source gates and clean C, produce the exact packet for owner budget review.
This sequencing approval does not waive the15 source-policy rows, inherited
visual mismatch or C4.


## Actual PostgreSQL repair retake

The six affected suites ran through the unchanged repository Control API
build/isolated-PG/restore runner with a numeric disposable hostname.
Actual result: Test Files  6 passed (6); Tests  112 passed (112); exit0, restore
and exact-owned cleanup PASS. Includes the formerly blocked native
suites, history206 ordering/provenance/data preservation and the worker
fence/old154 upgrade cases. No source SQL, catalog, runtime guard or
Execution test was changed. Receipt: `checks/backend-repair-retake/`.
This focused evidence does not replace the full normal T/R hooks.
The pre-R check matches4606 mapped files now and defers only3 exact
committed R files. The unchanged post-R check still requires all4609.
The rejected preflight compared a pre-R tree to a combined map;
retain that stop as a harness failure, not a product failure.
Native/compute0;14/USD14.15 remains proposed, not granted.


## Exact R intake and remaining acceptance

The preceding T checkpoint/206/UI merge landed through the normal root
hook at `8b3eaea0b53e80611b3e3c21364c522cf167e58a`. Its exact-tree/parents/identity and source C4
receipts PASS. Receive only committed R checkpoint
`2faa8968fddbde59b2e59525e334ba3d83886144` (28 paths), leaving source refs and WIP unchanged.
The Unified conflict preserves the exact18-line Research append and
complete B section15; all27 other incoming files match source bytes.
The combined product matches the private tested product digest map.
This R merge is source-landed only if its normal-hook/parent/tree/C4
receipts PASS. P7 stays open for clean final-C and native
qualification. Bobby approved the source sequence and preparing
a C-bound packet. Proposed14 Haiku requests/USD14.15 is not
granted; no native dispatch. Actual native/compute0.
Bobby accepted the exact15 source exceptions/checkpoints and one
Command Center PNG; raw guard output is unchanged. The full131
visual retake PASS is bound to exact B render/test/image bytes.
See ANPI_P7_OWNER_SOURCE_AND_VISUAL_DISPOSITIONS_2026-11-06.md.
