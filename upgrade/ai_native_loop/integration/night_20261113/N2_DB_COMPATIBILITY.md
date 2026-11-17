# ANPI-NIGHT-01 — N2 disposable DB/history/full-guard restore

Status: `COMPOSITE_QUALIFICATION_PASS / SOURCE_CLOSEOUT_ENFORCED_AT_LANDING`; original scope [PLAN §5](PLAN.md), retained failed R1 and approved R2–R4 below. This precommit note does not claim a future hook/commit result.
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

## Renewed ANPI-N2-HISTORY-01/R1 — approved 2026-11-14

Bobby explicitly approved the exact recovery packet
`/tmp/anpi-n2-history-review-Vt7xTZUK/HISTORICAL_RESTORE_RECOVERY_REQUEST.md`,
SHA256 `19ee1abfd55059c23174fc107d198b780592bfbe29fa8694ef179ca9dd2f7743`.
One new attempt plus at most two input-changing in-scope remediation rounds;
no unchanged retry, no old-attempt relabelling. Native/compute/USD/push/deploy0.
Private attempt1 root: `/tmp/anpi-night-n2-R1_RJHWje7S`; approval is bound in
`R1_APPROVAL.json`. Qualification is not yet PASS or source-delivered.

The original fixture selected the rename commit itself, not its parent.
Correct original SQL input is actual parent
`e18d21f223ea1a25e485801fad30265306b144d6`:29 files,0000–0027 with the two
original0012 siblings. All29 SQL hashes match the current reviewed catalogue;
the rename changed no SQL bytes. Whole filename/SHA256-map digest:
`55b21f512c75e96d37cfe406af525977e6b7cf8b856ff6a64833019dae246a79`.
The prior0015-before0028 construction failure is preserved above, not rerun.

R1 pins accepted C_N5 `e88f6458f4e5e6053616976cd1581ed78e30d4ab` plus
exact approved overlays, retaining C_N1/T5 ancestry and protected refs. Only
four approved PG-test/runner/admission files and six tracking paths may change.
Production CLI/history-join helpers, frozen migrations, guards and runtime
authority remain unchanged. Admission17/17 PASS; DB, restore, affected10 and
normal-hook/Git/C4 still NOT_RUN for this attempt.

The real parent must upgrade successfully, not pass an expected refusal.
Record raw missing-sentinel order refusal without ledger/data writes; then
the unchanged production helper must insert its assertion sentinel and
perform its exact controlled tail-ID shift, preserving original names and
microsecond timestamps. Require complete current ledger, combined join,
business-data preservation and idempotence. Fixture code never writes ledger
rows itself. This is reconstructed Git-SQL TEST history, not a production
backup or independent inspection of the original shared R-09 incident DB.

Full-guard restore retains all original comparisons and security assertions;
no TRIGGER exclusion, disabled guard, replica role, shared DB or real backup.
Standalone physical-prefix verifier still rejects merged prefix0158; SQL and
verifier are unchanged from C_N1. Preserve the raw tool discrepancy, not a
checker change or fake PASS. It does not replace production CLI qualification.

### H1 bounded continuation — 2026-11-16

Under approved ANPI-ACCEPTANCE-4H-01 v1, R1 attempt2 actually ran at
`/tmp/anpi-night-n2-H1durable_dmghjZQc`. Strict types PASS; three real history
upgrades/idempotence plus one pure preservation-oracle regression PASS4/4;
restore SEED PASS1/1. The complete roles/database archive restored to the
second physical cluster, but COMPARE failed its unchanged full snapshot
equality. No affected10 or source commit followed. Exact7 resources absent,
independent C4 NO_ACTION_NEEDED; this failure remains STOPPED, not reused PASS.

The TEST setup made portal the pinned initdb administrator only on source;
the restore creates portal as a normal role. PostgreSQL16 deliberately omits
shared-dependency entries referencing pinned objects. That asymmetry is a
deterministic defect in a fixture comparing raw ownership graphs; the retained
assertion log does not expose every differing category, so it is not claimed
to prove this was the only difference. Official reference:
https://www.postgresql.org/docs/16/catalog-pg-shdepend.html.

Final R1 remediation (attempt3, no allowance renewal) changes only TEST runner
initialization: source initdb uses night_seed, then creates the same synthetic
portal application owner and transfers only this newly owned TEST database.
Both application owners must be normal created roles, with an actual owner
dependency for public.portal_users on each side. Full unfiltered role dump,
every original restore/security/content assertion and raw snapshot equality
remain unchanged. Three new tiny admission regressions bring the suite to22
PASS. New root `/tmp/anpi-night-n2-H1final_PT8AgktT`; qualification NOT_RUN at
this note. Deadline remains2026-11-16T19:35:13Z; native/compute/USD/push/deploy0.

### Final R1 result — 2026-11-16 16:20 UTC

Attempt3 actually STOPPED again at unchanged COMPARE, exit1; it is not a PASS.
Strict types PASS513.15s, history4/4 PASS27.84s (three real upgrades plus one
pure oracle), SEED1/1 PASS14.34s. Full roles/custom archive restore succeeded;
owner topology receipt proves both portal owners non-pinned with exactly one
explicit public.portal_users ownership edge. That repair did not resolve the
remaining complete snapshot difference. Do not infer its exact cause from the
undifferentiated assertion log or call it harmless formatting.

The source SEED snapshot covers269 tables and33 negative-write/control checks.
COMPARE source/restored capability probes passed before equality failed, but
post-equality negative writes on restored DB did NOT_RUN. AffectedDB10,
normal hook/commit and source acceptance also NOT_RUN. Both source and restored
structural snapshots were not serialized by the old test, so a per-category
diff is unavailable from this receipt. No comparison category is waived.

Actual final root `/tmp/anpi-night-n2-H1final_PT8AgktT`; STATE SHA256
`aaa9af121f13ef1bc4a799177cfb87b822ca61d4ce09fbb053ff93626c59a9a1`.
History receipt `c940998ad4147bbf9a9d099dc2fe133a9445268683371c35240d4567eeb5f6ad`;
COMPARE failure `0fc76f45cd3326f9e891d7a8669e4a4cbe09093d5d5a1b31fe5dfbb8f0e8eb85`.
All7 exact owned resources absent; teardown SHA256
`7b857b43f3025cbe79626d135151c3e0851780256ff1ded6af1933ade8402814`;
capacity/C4 NO_ACTION_NEEDED. Service terminal, MainPID0, Restart=no.

R1 initial plus both remediations are exhausted. No fourth qualification,
automatic service restart or accepted-source commit is authorized by R1.
H1 stays BLOCKED, H5 runtime repair NOT_STARTED; H2/H3/H4 independent readiness
packets are complete. Private proposal H1_RESTORE_FORENSICS_R2_REQUEST.md under
the four-hour live packet asks for explicit forensic-only scope/allowance;
it is NOT APPROVED and adds no native/compute/USD/push/deploy authority.

## H1 R2–R4 reviewed composite — 2026-11-17

The preceding R1/R2/R3 STOPPED records are retained history, not the current
qualification result. Bobby approved R2 forensic scope, then the exact R3
structural-equivalence v2 packet, R4 compiled-fixture continuation and its
bounded successors. The final R3 donor is
`/tmp/anpi-night-n2-R3final_azLnZa8N`: strict types PASS443.82s; history4/4
(three real reconstructed Git upgrades/idempotence plus one pure oracle),
SEED4/4 and COMPARE4/4. Its affected9/10 failure remains FAIL, not reused.

The full, unfiltered roles/custom database restore preserves ordinary
application ownership and explicit owner dependency across two physically
different PG16 clusters. All24 structural categories and269 table count/
content digests are retained. **Raw representation equality remains FAIL.**
The independently labelled, owner-approved
`anpi.night.verified-structural-equivalence.v2` proof passes: PostgreSQL TEMP
parse/deparse proves five named CHECK expressions; complete effective ACL
proof covers the one named table; all other facts remain exact. Negative
regressions reject changed semantics, ownership, grants, rows and sequences.
This is not a regex normalization or waiver of raw/security assertions.

R4's first reader admission STOPPED; its next successor STOPPED exit125
before compiler entrypoint because nested mountpoints were missing beneath
read-only binds. Both consumed markers/logs/C4 remain immutable. Bobby's
mount-recovery approval is SHA256
`2f09a8a9e5e71f2b5a5d21dcac1b575a197bb64592d1041fe8072fe0aaa18b33`.
The same two TEST Python paths create/refuse-conflict/check five exact empty
owned destinations only in a fresh export/dependency copy; no dependency file,
source byte, read-only alias, runtime, SQL, test timeout or assertion changes.
Tiny admission40/40 and private composite/delivery guards15/15 PASS.

Fresh root `/tmp/anpi-night-n2-R4mount_son0I82Z` actually completed:

| Gate | Actual result |
| --- | --- |
| Fresh pinned compiler, `tsconfig.build.json` | PASS exit0,283.38s; empty-before-build output inventory retained |
| Unchanged fixture, network none | PASS6.77s; INIT/READY/CLOSE/CLOSED/exit0, stderr empty, five compiled modules resolved |
| Affected DB, original four specs | PASS10/10,0 skip,66.46s; provider4,worker-fence3,catalogue2,replica1 |
| Immutable export/source/dependency review | PASS10993 tracked files, zero export mismatches; full byte/mode/link-target closure |
| Composite independent reader and primary review | PASS; four donor positives explicitly reused, three fresh gates, never22 distinct DB cases |
| Diagnostic and affected C4 | NO_ACTION_NEEDED; exact four containers and one internal network absent, independent Docker readback |

`COMPOSITE_QUALIFICATION.json` schema `anpi.night.composite-qualification.v1`,
SHA256 `51db461b8de3747e924236d62f2f203817f828365a493abcadb11082655e4710`,
binds every actual command/log/image/limit, original case identity, source/
dependency/proof hash and exact teardown. Both single-shot services exited0,
Restart=no. No previously green strict/history/restore gate was rerun.

Only successful `/tmp/anpi-night-n2-R4mount_son0I82Z/SOURCE_CLOSEOUT.json`
establishes the actual unchanged normal-hook witness, N5 parent, tree, both
BobbyAxerol identities, contributor ancestry, clean Git and final C4. The
prepared helper stages only these ten approved paths; H5 is a separate slice
after that terminal result. Before landing, source acceptance is PENDING.

This qualifies reconstructed synthetic Git-SQL TEST history/full-guard restore,
not an authentic operational backup or the original R-09 DB. The unchanged
physical-prefix0158 checker discrepancy, positive AR1/AR2, custody/genuine
legacy, current native and full HiFi/responsive remain separate open gates.
Deadline10:00 Vietnam18Nov; native/auth/compute/USD/push/deploy additions0.
