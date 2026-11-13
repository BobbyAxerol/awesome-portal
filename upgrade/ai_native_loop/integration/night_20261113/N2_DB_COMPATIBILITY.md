# ANPI-NIGHT-01 — N2 disposable DB/history/full-guard restore

Status: `BLOCKED / HISTORICAL_GATE_OPEN / RESTORE_NOT_RUN`; approved scope [PLAN §5](PLAN.md).
Source prerequisite accepted: C_N1 `5e9183f8dba18c30ad2f720ad16184f4638fad4c`.
Initial private evidence: `/tmp/anpi-night-n2-TtrwnRaQ` (`STOPPED`, setup only).
Remediation1/2: `/tmp/anpi-night-n2-heJrw6m5`; no unchanged-input retry.
Remediation2/2: `/tmp/anpi-night-n2-JGGl6JhZ`; final permitted retake.

## Authority, lineage and safety

The new runner creates two physically independent PostgreSQL16 clusters under
an exact phase-owner label and internal Docker network, without published
ports. Every write/restore/teardown target must pass ownership, network and
resource-isolation checks. Explicit test URLs only; no shared DB, fallback to
localhost, old cell name, source branch mutation or production backup access.
All heavy commands use Bobby's `primus-build`; children stay in its aggregate
3CPU/high6GiB/max8GiB envelope. Credentials/data are labelled synthetic TEST.

Historical SQL is exported byte-for-byte from Git, not rebuilt from current
prose or a fabricated pgmigrations ledger:

| History | Commit | Qualification |
| --- | --- | --- |
| Research | `4b8622e50dc84e26886ecfdeb050968a1c245d3e` | Real old migrations → unchanged production CLI |
| Contributor | `404d5f0c76e520650be3e11c61f3342eac63b71a` | Real old migrations → unchanged production CLI |
| Pre-N09 rename | `726dbf4bf7a09ce1660ae896ceef512f061fcf6a` | Original29 SQL (ordinals0000–0028) → record raw order refusal and actual production-CLI outcome |

The production helper's narrowly scoped existing ledger recovery is not a
manually fabricated history. Any actual partial-history rejection stays open;
no fresh PASS, expected-negative assertion or owner approval converts that
historical upgrade into PASS. No original shared R-09 DB has been inspected.

## Required independent checks

1. Fresh current production migration runner, real ledger and seeded TEST
   identities/provider rows; unchanged catalogue PG in a separate disposable
   database, existing provider DB and cross-process capability revocation tests.
2. Full roles-only dump without role passwords and full custom database dump
   including create/ownership/functions/dependencies/all triggers; restore to
   the other physical cluster. No TOC omission, disabled trigger or replica role.
3. Compare schema/constraints/functions/views/indexes/ACL/RLS/sequences/roles and
   memberships with normalized identities, per-table count and sorted-content
   SHA256; verify physical identities differ. Exact test bootstrap-admin
   difference must be explicit, never treated as application equivalence.
4. Actual populated append-only mutations fail55000; invalid target/shape and
   duplicate rows are rejected; runtime role writes fail42501. The public
   CURRENT authority drain guard must still reject an authority change on both
   source and restore. These TEST obligations are not a genuine custody grant.
5. Strict backend typecheck and normal installed hook; exact stage manifests,
   commands, logs/digests and denominators; normal BobbyAxerol commit then clean
   Git/identity/ancestry/C4. Stop each failed attempt; at most two scoped repairs.

Runner admission stdlib tests:13 PASS before final remediation admission. Explicit suite
denominators: history3, restore SEED1, restore COMPARE1, unchanged affected DB10.
All DB/history/restore
and new source tests remain NOT_RUN at preparation. No normal commit or N2 PASS
is asserted by this document. Terminal private state and a clean successor
readback decide source acceptance; future tracking records actual results.

The initial attempt stopped before test admission: the socket readiness probe
returned ready but the following system-identity SQL exited2. Exact SQL stderr
was not retained, so the database's immediate reason is not asserted. The
runner could admit the image's temporary socket-only initialization server;
remediation1 requires its final TCP listener and retains exception stderr.
Two new admission regressions cover TCP selection and refusal. Initial C4
confirms both owned resources absent, all three runners active and the resource
envelope unchanged. Initial failure/receipts remain immutable.

Remediation1 reached strict backend typecheck, then exited139 with V8 heap
exhaustion at3072MiB; it reported no TypeScript diagnostic. Its four resources
are absent and C4 is NO_ACTION_NEEDED. Final remediation changes only the
compiler child to6GiB with5120MiB old-space; normal test children stay4GiB.
All children remain in the unchanged aggregate3CPU/high6GiB/max8GiB slice.
The new regression rejects larger child shapes; no compiler option, test,
application, migration, hook or authority is weakened. No further retake is
implicitly approved if this attempt fails.

## Disposition and next

### Final permitted attempt — 2026-11-12 21:02 UTC

`/tmp/anpi-night-n2-JGGl6JhZ/STATE.json` is STOPPED, not PASS. Strict full
backend typecheck passed (exit0,362.97s). Explicit history suite:2 PASS /1 FAIL /
0 skipped. Research and contributor histories both executed their actual SQL,
upgraded through the unchanged production CLI, preserved original ledger/data
and passed idempotence. The pre-rename case failed while constructing its
original29-file history, before the production upgrade/order-refusal probes.

The actual PostgreSQL error is `relation "governance_approval_known_limitations"
does not exist`. Original migration0015 references that relation before
original0028 creates it. This is a history-fixture reconstruction blocker;
it does **not** reproduce R-09 or qualify pre-rename upgrade compatibility.
The failed DB, both clusters, both compiler/test children and their network
are absent. Independent C4 at21:02:01UTC: `NO_ACTION_NEEDED`, three runner
services active, root capacity and aggregate resource envelope within limits.

Restore SEED, dump/full restore, COMPARE and the affected10 DB executions are
NOT_RUN because the single-shot runner stopped at history. Existing N1 fresh
catalogue2/2 remains historical evidence, not a replacement N2 qualification.
Both remediation rounds are exhausted; no third retake or migration repair is
authorized. The original three attempts and logs remain immutable. A normal
commit may preserve this test/runner/disposition slice; it cannot turn its
explicit failed history run or unexecuted restore gates into PASS.

### Consolidated request ANPI-N2-HISTORY-01 (not executed)

- Owner: Bobby/platform migration-history authority, not contributor UI.
- Need: an owner-approved, labelled disposable backup of a genuinely executed
  pre-rename schema/ledger with digest and provenance, or a separately reviewed
  reconstruction proposal using exact historical SQL and justified execution
  order. Do not fabricate `pgmigrations`, patch old SQL, reset a shared DB or
  treat an unordered construction as a real historical upgrade.
- After approval: verify original ledger/schema/dependencies, reproduce raw
  ordering failure, run unchanged production CLI and preserve all source data;
  then run the still-missing full-authority restore and affected DB checks.
- Required extension: a new explicit bounded N2 remediation allowance, because
  package v1's two input-changing rounds are exhausted. No vendor/compute/USD
  allowance is needed. Pending approval, N2 qualification stays BLOCKED.
- Independent N3/N4 may proceed after N1 under PLAN §5/§8. N5 must carry this
  blocker forward. No whole-product or disaster-recovery acceptance is implied.

If exact old history cannot upgrade, record `HISTORICAL_GATE_OPEN` with original
ledger, missing SQL/order facts and a concrete forward-fix/data request; do not
edit an immutable migration, reset DB or weaken the checker. N3 and N4 remain
independently eligible after N1; N5 carries the blocker into final acceptance.

Native/vendor requests0; canonical QuantBT runs0; new allowance0; push/deploy0.
Private logs/dumps/URLs/screenshots are retained outside Git; checked-in docs
contain refs and digests only. Rollback: revert the N2 test/runner/tracking slice,
not inherited migrations or contributor history; teardown exact owned resources.
