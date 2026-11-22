# A4 final-source intake and combined consumer acceptance

Owner assignment: Bobby, 2026-11-09 — receive the final Thanhvuong handoff,
reconcile Research on integration only, preserve both contributors' history
and Bobby's provider work, test and commit normally. This is not permission
to activate production, push, open a PR, promote Research/dev/main, spend a
provider allowance or admit new QuantBT runs.

## 1. Source identity and preservation

| Input | Exact identity |
|---|---|
| Integration worktree | `/home/bobby/portal-ai-native-integration` |
| Integration branch | `chore/ai-native-integration-20261104` |
| Bobby parent B | `5c8533b3b718f921412815d5f8ac04b0d308e073` |
| Received T_FINAL tip | `6770905c1afdd5967ea68b73985cf0eb59341fa7` |
| T_FIX handoff | `26e148cf38b2861fee8bd379afaea486e7de4fe5` |
| Contributor tested checkout | `ca431a50b34bc8e6b0b10468b97059bc8e0c26ed` |
| Contributor product commit | `84d0ac6ad27469a22dd3b2d5b1cd522f50f077b4` |
| Previously accepted T | `98257712b9813008201386ea132409340d576229` |
| R_FINAL, assigned local Research | `2faa8968fddbde59b2e59525e334ba3d83886144` |
| Tested combined source tree before tracking | `a4953960e4b02056cbd258f8a0eee2bdd7e9415a` |
| Private evidence directory | `/tmp/anpi-a4-final-intake-VKvwC3pH` |
| Approved test-only recovery evidence | `/tmp/anpi-a4-test-recovery-hEraNTXo` |

The incoming delta is14 commits,22 files,+5299/-754. It changes four runtime
frontend files, not the provider bridge, backend, contracts, migrations,
Execution implementation or protected strategy. A real non-fast-forward
merge preserves both parents and all original commit identities. Do not
squash, cherry-pick only the product commit, rewrite contributors' authors,
reset integration to T, or modify either source branch. Merge author AND
committer must be BobbyAxerol <vugioan11022002@gmail.com>.

Research R_FINAL is already an ancestor of B. No redundant Research merge
or rollback to an older remote mirror is needed. Recheck the actual local
Research ref before landing. Receiving T updates its remote-tracking ref;
that is not a write to the contributor's branch.

## 2. Reviewed implementation delta

| Change | Current combined treatment |
|---|---|
| F88 | Hub NOT_PUBLISHED with lifecycle IN_PROGRESS is pending, not absent; terminal absence stays absent. |
| F89 | Keep conditional ETag revalidation while IN_PROGRESS,2–10s bounded cadence. This is polling, not a terminal RUN/EVIDENCE event. |
| F90 | Contributor accessibility walk waits for the session's offered Send action before its keyboard assertions. |
| F91 | Session Start entries wait for that session's snapshot/actions; no cold-entry permission fallback or unpinned creation. |
| F92 | Cold-entry spec registers its own version instead of relying on another spec's execution order. |
| Shared StartResearch.tsx | Preserve Bobby's existing PanelReturn import/control AND both incoming loadingReason gates. |

No new command state is invented: ADMITTED is not run terminal state or
evidence publication. RUN/EVIDENCE invalidation remains a separately designed
backend improvement, not a silent ADMITTED→SETTLED change. Read-only review
and pane navigation must not dispatch tools, plans, provider calls or runs.

## 3. Independent affected qualification

Receipts are private local evidence, not committed generated reports.
`source-binding.json` records the prepared merge tree, exact22 paths and
numstat. Frozen inputs are exported from that Git tree; dependency lockfile
digests match the existing four Docker dependency caches. Source mounts are
read-only. Test cells have no public ports, bounded resources and teardown.

| Gate | Receipt / meaning |
|---|---|
| Full combined frontend, unfiltered | `frontend-result.json`; require success and zero failed tests, retain actual skips/expected-fail cases. |
| Strict frontend TypeScript | `typecheck-result.json`, exit0. |
| Production-true build | `build-result.json`, exit0; Execution preview false, Planning local-only. |
| Immutable visual comparisons | `visual-result.json`:131 expected,0 unexpected/skipped/flaky, retries0, updates none. |
| Responsive/keyboard/axe | `responsive-result.json`:8 scenarios ×5 widths,390–1680px; no horizontal overflow, native return controls and minimum110px plot. Fixture browser, not live provider. |
| Actual backend/browser | `current-api-browser-result.json`: current bundle, real Nest/FastAPI/PG, existing restored P5 READY data,5 widths, no mocked API responses or business writes. |
| Fresh/upgrade/restore | Same actual-API receipt: fresh migration plus migration of restored historical PG; no new compute. |
| Backend/runtime reuse |2576 source inputs and1044 compiled backend files checked against qualified C_GUIDANCE before using its compiled backend. |
| Native reuse | `native-evidence-reuse.json`: original audit/evidence hashes verified; unchanged bridge/domain/contracts retain historical native READY→six checks PASS→receipt→END_TURN. Not a new native execution on this merge. |
| Normal merge hook | `merge-normal.log` and `FINAL_SOURCE_CLOSEOUT.json`; exit0 required before any landed/source-closeout claim. No bypass or gate weakening. |
| Source/scope | Raw guard results retained as FAIL with exact accepted exceptions; see below. |

This document records gate requirements and available evidence; its presence
does not make an unfinished gate PASS. Only a successful normal merge,
verified parents/tree/identity, clean worktree and final C4 produce the
terminal closeout receipt. A failure stops delivery rather than auto-retrying.

The first full frontend admission stopped:891 files passed, one bundle suite
failed before its3 tests because the private runner omitted its writable dist
output. Preserve raw exit1,89405 PASS/5 expected fail/13 skipped. The private
harness now gives only fixture-bff/dist a64MiB tmpfs; source stays read-only.
The actual3 bundle cases then passed. A new unfiltered full retake is required
before normal merge admission; this is not a source/test/baseline repair.

That completed full retake returned exit1:891 file PASS/1 FAIL/3 skipped,
89407 test PASS/1 FAIL/5 expected fail/10 skipped. Only Search T09 in
`src/research/searchSurface.x2.test.tsx` failed the strict console guard for
a React update outside `act`. Its test blob is identical in B/T/R, not an
incoming T_FIX delta. All3 bundle cases passed. Preserve the actual full
failure and collector-only failures at their original paths.

On2026-11-09 Bobby approved exactly +4/-1 in that test's shared `settled`
helper: wrap the initial mount in the already-imported asynchronous `act`.
No assertion, console guard, runtime, fixture or baseline changes. The fresh
recovery requires three targeted repetitions, strict TypeScript and one new
unfiltered full suite; a failure stops it without automatic retry. Prove
runtime/dependency equality before reusing the prior build/visual/browser
and qualified native receipts. Record the new frozen tree and actual
results under `/tmp/anpi-a4-test-recovery-hEraNTXo`, separately from all old
failures. This repair is additional Bobby test scope, not rewritten source
history or a contributor-source defect.

Only `/tmp/anpi-a4-test-recovery-hEraNTXo/FINAL_SOURCE_CLOSEOUT.json` may now
establish successful landing, with the actual normal commit, exact two
parents/tree, Bobby author AND committer, clean worktree and final C4.
Neither a corrected collector nor a targeted PASS substitutes for the new
full suite. Native/compute/allowance additions remain0.

## 4. Scope and historical receipts

The raw whole-T contributor guard still reports15 FAIL rows, exactly the
same paths/status/classes/reasons as the accepted checkpoint. They remain
raw FAIL, not rewritten PASS. Bobby's prior exact15-item disposition is kept
at `/tmp/anpi-p7-kzguozp2/checks/owner-dispositions/owner-approval.json`.

The new22-file delta has21 raw PASS and one protected manifest FAIL. Review
confirms that manifest changes only four `approval_ref: BOBBY-2026-11-04-A4`
annotations, with no permission expansion or checker change. The current
owner-approved exact final-source intake receives those annotations. Existing
PNG decisions are not reopened; this intake changes no PNG or baseline.

The attached report is one Markdown file. Its192/192 closing-10 specs and
295 PASS/5 BLOCKED receipt counts are contributor-reported, not newly rerun
here. The referenced host-only receipt pack/refs10/run_identity and proposed
CI file are not supplied in that attachment. Request only a redacted pack
and actual review URL for archival completeness; do not export raw cookies,
credentials or private traces. Earlier closing6 is historical, not evidence
for the changed T_FIX product. Do not falsify Thanhvuong's original ledger.

## 5. All24 incoming residuals, with consumer disposition

| Incoming ID | Integration disposition / owner |
|---|---|
| QE-T101 | Exact15 historical scope failures reconciled with Bobby's prior decision; preserve raw results and new metadata-only review. |
| QE-T105 | Actual contributor PR URL not supplied. Local integration acceptance does not need a ceremonial return cycle; external PR creation/sending remains unperformed. |
| F12 | Preserve runtime OFF mitigation and existing P6 OFF/drain evidence; environment restart/drain runbook remains operational policy, not a newly granted deployment. |
| F20 | Own-alpha read delivered; Run Library read-model follow-up belongs to Research/Bobby, not a new provider defect. |
| F25 | New Run reads only the first registry page; built-in alpha can disappear beyond200 versions. Research frontend request C3 (`registryAll`) remains a separate bounded-pagination repair, not fixed by disposable-cell success. |
| F30 | Shared-shell error boundary is platform-owned follow-up, outside this four-file intake. |
| F35 | Branch/check wording delivered; Hub Back/hash and loading coverage limitations retained for Research. |
| F41 | Command read lacks requested native preflight facts; backend request retained, no client-invented facts. |
| F48 | Evidence-ref Hub deep-link request retained for Research; no new route contract invented. |
| F56 | Backend/Execution lifecycle request remains with those owners; no protected Execution edit in intake. |
| F57 | OFF refusal delivered; sidebar visibility follow-up remains platform/Research-owned. |
| F58 | Run/alpha reverse links delivered; Run Library/journey/legacy population limits remain explicit. |
| F69 | Historical workspaceRoutes full-lane flake retained. Current full-suite outcome is new evidence, not proof that flakiness is impossible. |
| F70 | Historical host ERR_NETWORK_CHANGED retained. Network-isolated browser results do not prove that external host-network fault fixed. |
| F71 | Scope/provider-mode/fault wording fixes retained; reader cap and C6 manifest follow-up not silently closed. |
| F79 | Research compareDetail under-load flake retained; current unfiltered full-suite result reported without deleting earlier failures. |
| F80 | Historical DB-lane spec timeout retained as test/runtime debt, not a fabricated product regression. |
| F84 | Already repaired in Bobby P7 via native return controls, no tabindex/axe waiver; revalidate current8×5 browser scenarios. Source report stays historical. |
| F85 | Already repaired in Bobby P7 with110px minimum plot and responsive allocation; same current strict browser proof. |
| A4D-imported-search-admitted | Positive imported-search/WFO/FULL05 profile compute remains NOT_RUN/Bobby-owned; no allowance or profile activation inferred. |
| A4D-mode4-mode5-admitted | Same AR-1 positive-profile gate; refusal is not positive-path qualification. |
| QE-A4C-sizing-consistency | Historical-window execution custody/read-back remains a Research authority gap; no invented sizing consistency. |
| QE-P29-legacy-tab | Needs an authentic scoped LEGACY_1_0_8_METADATA row; do not manufacture one in production. |
| QE-P29C-modelled-native | AR-2 native-imported profile remains unqualified. Resolve FULL06 versus imported-execution flag semantics before a compute packet. |

Additional retained boundaries: ANPI-P7-UI-02 long source-picker population is
Bobby-owned accepted UI debt; OpenAI/DeepSeek native and subscription proxy
are not qualified by Anthropic API-key results. Hard host CPU quota and the
unattached CI proposal need separate platform disposition, not root/systemd
or `.github` changes inferred from this assignment.

Manual screenshot review also finds **ANPI-A4-UI-01**: at390px the Choose Data
popover's symbol cards break BTCUSDT into single-character lines. The page
passes structural overflow/axe checks but this picker is not usable enough.
No incoming CSS/picker change causes it; preserve this as distinct Bobby UI
debt, not a new T_FIX regression or a silent extension of ANPI-P7-UI-02.
It needs a bounded picker layout/readability fix and its own browser test.
Evidence: `/tmp/anpi-a4-final-intake-VKvwC3pH/MANUAL_VISUAL_REVIEW.md` and the
current390px screenshot there. Complete responsive UX acceptance remains open.

## 6. Acceptance and feedback to Thanhvuong

Bobby can accept the handed-off source and maintain integration from here.
Producer delivery and consumer acceptance are separate records: retain the
source manifest unchanged, issue this Bobby receipt with the actual landed
SHA and evidence, and send back only a reproducible source-owned defect if
one is found. A second Thanhvuong sign-off is not required for Bobby's own
merge. This receipt has not been sent externally.

B4 source acceptance requires the terminal merge/C4 receipt; B5 is already
included Research. B6 provides bounded combined Anthropic/current-profile
qualification with the explicit impact reuse above. It does not claim all
profiles or complete product/release acceptance while the positive-profile,
sizing custody, authentic legacy-data and named mobile-picker gates remain open. Those belong in
one subsequent exact-scope/compute packet, not a restart of P1–P7.

## 7. Resource closeout, retention and rollback

Run final C4 after the normal hook: every exact-owned test container/network
must be gone; take root capacity, Docker disk and runner-service snapshots.
Root free space was about27% at admission, below30% observation threshold
but above20% build floor. Do not prune shared images, caches, volumes, backups
or worktrees. Keep private evidence, frozen source and keyed dependency
inputs through owner review/rollback; review this intake's temporary copies
for bounded cleanup on2026-11-23. Bobby owns that retention decision.

Rollback is a reviewed revert of the landed merge using first parent B;
never reset either contributor/Research branch or delete provider commits.
No runtime was deployed by this intake, so no production rollback is claimed.
The final receipt must identify both parents, landed tree, complete numstat,
normal hook exit, protected refs, unchanged runtime inputs and C4 decision.
