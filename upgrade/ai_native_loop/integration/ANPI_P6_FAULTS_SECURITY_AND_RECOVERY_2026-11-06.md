# ANPI-P6 — faults, security and recovery

Status: `QUALIFICATION_PASS / FINAL_LANDING_GATED`. Final closure is determined
by the exact-commit receipt below, not by this pre-commit status text.
Owner: Bobby. Assigned 2026-11-06 under Unified §15.5.
Worktree `/home/bobby/portal-ai-native-integration`, branch
`chore/ai-native-integration-20261104`, starting commit
`c0875770f2fde9560948974cebd6ebe14a61ad09`.
Private evidence: `/tmp/anpi-p6-25gzevur` (owner-only, retained through P7).

## Scope and evidence policy

P5's final receipt is PASS with `phase_closed=true`. Its two real QuantBT runs,
native READY review and immutable usage/dispatch receipts are preserved. P6
does not reuse native slots16–17 or authorize additional compute. Faults are
injected through the actual provider core/gateway with explicitly SCRIPTED
wire responses; this is not a claim that a vendor emitted an error. Native
happy-path evidence from P1–P5 is reused only where dependency hashes permit;
changed transport behavior needs final candidate qualification in P7.

Only this integration branch may change. Protected engine/kernel, source
branches, shared runtime, production flags, secrets and visual baselines stay
outside the assignment. New tests, bounded operator recovery, provider fixes
supported by repros, and this Unified-index/receipt are in scope. No P7 work.

## Topology under qualification

The received encrypted provider journal has one owner on one host. P6 must
prove a competing process cannot dispatch, a real process restart retains
events/reservations/accepted submissions, and an uncertain request is reconciled
without resend. A crash must not cause automatic PID-lock deletion or budget
reset. Any operator recovery must bind the exact abandoned owner and preserved
journal bytes and refuse a live, foreign or changed owner.

Separately, independent PostgreSQL-backed capability consumers must observe
shared revocation/invalidation before cache TTL. That is a different property
from an active/active provider journal. Tests and receipts must name their
actual OS processes and database, distinguish these properties, and leave any
required but untested topology gate open. No distributed lease, vendor TCP
resume or transparent multi-host failover is claimed by the existing journal.

## Required fault matrix

Each row below passed against the final frozen source. Receipts record the
expected action, observed side-effect state and no-retry behavior. Counts below
are test/check counts, not an estimate of individual assertion calls.

| ID | Required behavior | Evidence lane | Status |
|---|---|---|---|
| P6-F01 | Disconnect/EOF retains unknown outcome and usage; no automatic resend | Provider core, scripted wire | PASS |
| P6-F02 | Duplicate/out-of-order/malformed native events refuse unsafe tool execution | Provider core, scripted wire | PASS |
| P6-F03 | HTTP401/403/429/5xx and malformed error bodies remain safe, typed, no fallback | Provider core, scripted wire | PASS |
| P6-F04 | Timeout/Stop before and after commit preserve actual side effects and receipts | Core + real PostgreSQL gateway | PASS |
| P6-F05 | Partial/unknown usage stays honest; cumulative snapshots are not added twice | Core + persisted usage | PASS |
| P6-S01 | Wrong actor/workspace/session, membership loss and connection disable prevent dependent work/replay | Core + real PostgreSQL gateway | PASS |
| P6-S02 | Egress refusal/injection never changes instruction trust or grants a tool/approval | Materializer/core/gateway | PASS |
| P6-S03 | Vendor errors/configuration/journal/receipts do not disclose credentials | Sentinel negatives + secret scan | PASS |
| P6-R01 | Real OS-process restart at safe/accepted-result boundary preserves sequence and budget | Encrypted journal/processes | PASS |
| P6-R02 | SIGKILL during dispatch retains IN_FLIGHT/UNKNOWN; bounded reconciliation never resends | Encrypted journal/processes | PASS |
| P6-R03 | Competing owner and changed/remote/live recovery inputs fail closed | Two OS processes | PASS |
| P6-R04 | Shared revocation invalidates two independent caches despite clock skew | Two processes + real PostgreSQL | PASS |
| P6-O01 | Feature OFF/provider OFF/connection disable has no provider or compute side effect | Actual module/configuration + gateway | PASS |
| P6-O02 | Application rollback and re-enable preserve sessions, canonical runs and immutable receipts | Private restored P5 PostgreSQL + journal | PASS |
| P6-C4 | Normal hook, exact landed tree, cleanup, capacity, source scope and secret scan | Actual source + exact owned cell | PRECOMMIT_PASS / FINAL_RECEIPT_GATED |

## Exit and next phase

P6 closes only after every required matrix row is backed by actual passing
receipts, normal commit/hook exit0 and phase-wide C4. Preserve failures beside
retakes. Record exact topology limits and all required NOT_RUN gates; passing
unit tests alone cannot qualify process restart, shared invalidation or rollback.
Default/shared/production remain OFF. P7 needs Bobby's separate assignment;
`ANPI-P7-UI-01` mobile clipping remains open and is not responsive acceptance.


## Delivered source and regression

`AiNativeCapabilityService` used an `unreadable:<timestamp>` cache key when the
invalidation query failed. Two failures in the same clock tick reused a cached
CONNECTED read after revocation. The new fixed-clock regression failed against
the old source (`checks/cache-repro/`) and passed after replacing the fallback
with a unique Symbol per failure (`checks/cache-fixed/`). Public contracts,
permission rules and schema are unchanged; the failure path now reads bridge
capability again instead of relying on wall-clock uniqueness.

The new provider recovery utility is an explicit operator command, never bridge
startup behavior. It refuses missing acknowledgement, changed digests,
foreign/live/unverifiable owners, unsafe custody and competing ownership. The
SIGKILL case proves reservations and encrypted bytes remain intact, replay
reports UNKNOWN/reconcile-first, and an exhausted grant does not regain a slot.
No provider wire/parser/tool execution code or economic rules changed in P6.

## Actual evidence index

All paths below are relative to `/tmp/anpi-p6-25gzevur` and are owner-only.
Source candidate digest:
`78ad13be8a808916efc6ef40006fba63b5674fde89ba764d335c54937cebca71`.
`candidate.json` binds 3,569 source files; `compiled-sha256.json` binds 1,039
compiled files. `checks/rollback-source-identity.json` also verifies all 1,037
previous compiled hashes against P5 baseline `b53704565`.

| Matrix rows | Actual final evidence | Result and retry/side-effect boundary |
|---|---|---|
| F01/F02/F03/F05, S01/S02/S03, O01 | `checks/final-source/offline.result.json`, `source/p6-final-source-tests.json` | Build PASS; 313 tests PASS, one pre-existing adapter-registration skip. Includes 24 new P6 provider negatives, 1 capability regression and 4 process tests. HTTP401/403/429/500/502/503 reserve once, never retry/fallback; malformed/EOF cannot settle success or execute a tool; partial usage/cost stays unknown |
| F04/S01/S02 | `checks/gateway-{positive,expired,stop,revoked-session,revoked-membership}/qualification.json` | Five real HTTP/PG hosts, SCRIPTED provider wire: 22/8/8/10/10 checks PASS. Wrong-owner/stale reply denied; late expired/Stop blocked; logout/membership loss after committed answer prevents continuation; consumer replay emits no extra dispatch |
| F04, R01/R02/R03/R04, S01, O01 | `checks/pg-final/vitest.json`, `cell-result.json` | 19 tests PASS, no skip across five files. Actual child processes, real SIGKILL, encrypted restart/accepted answer, committed-tool retry and shared PostgreSQL invalidation with clock skew. Two independent replica caches warm before TTL and both reread after the shared invalidation |
| S03 | `checks/secret-scan.json`, final-source negatives | Credential-shape scan PASS; vendor error sentinel absent from emitted events. No real provider credential is loaded by P6. No new browser fault-state acceptance claimed |
| O02 | `checks/ops/ops.json`, `cell-result.json` | Eight checks PASS, five OFF/rollback/re-enable stages. Real restored P5 snapshot, real session cookie, READY review byte-equivalent output; all 76 AI Native table row counts/digests unchanged, including 41 receipts and 41 facts. Fetch count0; native0; compute0 |
| Source types | `checks/final-types.result.json` | Production source plus P6 tests typecheck PASS |
| C4 / landing | `checks/P6_PRECOMMIT_C4.json`, `normal-commit.result.json`, `P6_PHASE_CLOSEOUT.json` | Precommit C4 PASS, zero owned resources remaining, root41.91% free. Final receipt is PASS/closed only after the unchanged normal hook, exact landed tree/identity, clean worktree and repeated phase-wide C4 |

The initial PG run (19 PASS) and initial offline run (306 PASS/1 existing skip)
are retained separately; final receipts above supersede them. The four process
tests occur in both final source and PG runs; do not add the denominators as
unique tests. The existing conformance skip is not used to satisfy a P6 gate:
actual current adapter/core/gateway/process tests provide the required evidence.

Two failed operations rehearsals remain in `checks/ops-attempt01/` and
`checks/ops-attempt02/`: a private-script dependency path error, then a private
script setting ADAPTER=true while PROVIDER=false. Fixes changed the qualification
scripts only. The application configuration guard was preserved. The third run
is the passing `checks/ops/` receipt. Red/green cache evidence is likewise kept.

The offline gateway host was derived from the P3 harness, stripped of all native
credential/dispatch paths, then rerun against current compiled bytes. Its legacy
assertion names mentioning native refer to protocol events over SCRIPTED wire;
`mode=offline`, `native_post_count=0` and the no-egress Docker network are the
actual qualification authority. No native allowance is consumed or inferred.

## Bounded journal recovery runbook

1. Quiesce this exact provider cell. Retain the encrypted journal, key custody,
   owner.lock and request/usage receipts; reconcile the actual request outcome.
   Run under the same service UID, host and PID namespace as the failed owner.
   A dead PID alone is insufficient; PID reuse or uncertain liveness refuses.
2. Inspect owner-only directory/files and record SHA256 of `owner.lock` and
   `turns.enc` without printing credentials or decrypting history. Independently
   confirm the owner is dead and no other operator/restart is racing this action.
3. Against the reviewed compiled candidate, run the operator CLI with the exact
   absolute canonical journal directory and the two reviewed digests:

   ```sh
   node apps/control-api/dist/ai-native/bridge/provider/recovery.cli.js \
     /absolute/private/journal OWNER_SHA256 JOURNAL_SHA256 \
     --acknowledge-unknown-outcome
   ```

4. Require `OWNER_LOCK_RELEASED` from the command. The fsynced
   `recovery-<owner digest>.json` authorizes the exact release, but alone does not
   prove completion: a crash between authorization and unlink needs fresh
   operator reconciliation. Never remove a receipt to force a retry.
5. Restart the one owner with the preserved journal/key and reconcile UNKNOWN
   outcomes. Never resend an uncertain request, refund reservations, remove the
   encrypted journal or reset a grant to force success. An exact-digest mismatch,
   foreign owner, live/reused PID, permissive or linked file fails closed.

This is same-host fenced recovery, not distributed leasing, arbitrary snapshot
restore, multi-host active/active or vendor TCP resume. None is silently claimed.
The replica gate covers two independent PostgreSQL capability participants.
There is no schema migration in P6; application rollback uses the unchanged
schema. The five operations stages preserve canonical run references in the
restored dispatch rows; actual P5 engine artifacts remain retained and untouched.

## Final closeout contract and handoff

`checks/normal-commit.result.json` must show exit0, no hook bypass, exact reviewed
and landed tree, clean worktree and BobbyAxerol author/committer. Only then may
`checks/P6_PHASE_CLOSEOUT.json` record `status=PASS, phase_closed=true` after all
owned cells and the transient commit supervisor have exited. An absent/failing
receipt keeps P6 open. Source branches, protected kernel and Unified sections
before §15 are hash/ref checked; default/shared/production activation is unchanged.

C4 decision: NO_ACTION_NEEDED, subject to the final read-only capacity receipt.
Retain owner-only evidence, failed attempts, source/compiled manifests and P5
snapshot identity through P7. Exact disposable cells were removed; no shared
container, runner, volume, build cache or source worktree was pruned/restarted.

Next-ready work is P7: receive/reconcile final T/R deltas, fix and browser-check
`ANPI-P7-UI-01`, then qualify the exact candidate for native quality/cost and
release review. P7 requires a separate Bobby assignment and any new native
allowance; neither unused P5 slots nor this P6 assignment authorizes it.
