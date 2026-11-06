# ANPI-P5 — provider experiment, real evidence and review

Status: `SOURCE_COMMITTED / NATIVE_REVIEW_PASS / FINAL_CLOSEOUT_ENFORCED_AT_LANDING`.
Owner: Bobby. Branch: `chore/ai-native-integration-20261104`.
Parent: `fb11cee18d04b999d63416b7f1e80430b455b500` (P4).
Authority: Unified §15.5 ANPI-P5 and §15.17; A4 provider integration guide.


> Current result (2026-11-06 Asia/Saigon): source `b53704565…` passed the
> full normal hook. Bobby approved 17 requests/USD17.15 total; native review
> passed on slots 13–15, so15 are consumed and16–17 remain unused. Reservation
> USD15.12288; actual bill UNKNOWN. The dated entries below remain historical,
> not dispatch authority. See the [final closeout packet](ANPI_P5_NATIVE_REVIEW_AND_PHASE_CLOSEOUT_2026-11-06.md)
> for 13 native checks, 41 receipts/facts, 7 functional browser checks and the
> final docs-hook/C4 acceptance predicate. Mobile debt ANPI-P7-UI-01 remains
> open for P7; P6 is unassigned. No more native or compute calls are needed.


## Scope delivered

Independent, default-off `experiments_enabled` and `reviews_enabled` connection
booleans admit only Anthropic API-key tools from the trusted materializer:
`experiments.prepare / PREPARE_EXPERIMENT` and
`reviews.submit / PROPOSE_CHANGE`. Capability revisions include both flags.
The bridge implementation is `anpi-p5.2` with usage mapping `anpi-p5.usage.1`;
public contract remains `1.1.0`.
OpenAI/DeepSeek remain text-only. Default/shared/production activation is off.

Compile, approve, dispatch, retry, reconcile, cancel, registration and finding
acceptance remain existing user actions. The adapter neither implements those
operations nor fabricates a domain receipt. Source, references and tool output
retain their trust boundary. No engine, kernel, run/evidence DB, domain schema,
OpenAPI, migration or source-branch change is included.

## Actual tests and failure history

Private root: `/tmp/anpi-p5-ng2kjz_1`, owner-only, retained through P7 review.

| Gate | Actual result / receipt |
|---|---|
| Control API build + 11 affected files | **347 passed, 3 skipped**, exit 0; `checks/offline.result.json` |
| Source and new-test TypeScript check + focused retake | exit 0; **25/25** P5 tests; `checks/types.result.json` |
| Real PG parser/import/compile, no provider or compute | **15 checks PASS**; `checks/prepare-*` |
| Scripted gateway DRAFT/continuation with actual PG/compiler | **19 checks PASS**, not native; `checks/gateway-prepare-*` |
| Real PG approval negatives | **21 checks PASS**, zero approvals/commands; `checks/approval-negatives-*` |
| Native DRAFT/continuation + real user compiler | **21 checks PASS**, two real HTTP 200 SSE calls; `checks/native/cell-result.json` |
| Imported-child confinement | existing AppArmor enforce; isolated user/net/mount/PID namespaces, loopback only, scratch permitted, outer mount denied; `checks/confinement.json` |
| Real manual baseline + exact approved-plan run | **11 checks PASS**, both COMPLETED; `checks/compute/cell-result.json` |
| Native review | **FAILED_PROVIDER / REVIEW_OUTPUT_MISSING**; read committed, no submission; `checks/review/` |
| Review diagnosis, no provider/compute | private snapshot restored and model's final text read; `checks/diagnose/` |
| Scripted review on actual evidence | **16 checks PASS**, including wrong value/revision refusal, persisted proposed finding and receipt-before-continuation; `checks/offline-review/`; no native calls |
| Browser, actual native-failure and scripted-ready snapshots | **7 checks PASS each**, desktop/mobile/reload, zero page errors or model/compute/accept POSTs; `checks/browser-native-failure/`, `checks/browser-scripted-ready/` |
| Normal hook / exact source landing | first candidate gate CANCELLED_SUPERSEDED, no commit landed; full combined-candidate hook result is `recovery-v1/checks/normal-commit.result.json`; a started job is not PASS |
| Qualification-cell C4 | **PASS**, zero exact owned resources remain, root 42.78% free; `checks/P5_QUALIFICATION_C4.json`; phase-wide C4 still waits for normal hook/recovery |

Retained failed offline attempts: the first affected run lacked the compiled
child entrypoint used by the existing P3 resume test (346 passed, one failed,
three skipped); another harness invoked a nonexistent contracts build script.
The corrected build/347-test run passed. Initial private gateway/negative
harnesses used a wrong table/node prefix; corrected published names passed.

Native PREPARE's initial driver startup refused an existing directory before
any POST. Native REVIEW's first attempt is a real failed qualification, not a
harness-only failure: Haiku read evidence and then ended without submitting.
The stopped setup turn dispatched zero calls, but its retained guidance was
reference data; the model refused to execute it. Preserve this limitation.

The scripted review harness initially expected READY before the final model
continuation. The domain correctly stays GENERATING then, although its output
and receipt are committed. Correct the harness to inspect committed output at
that boundary; READY is checked only after END_TURN. Browser startup initially
lacked empty dependency mountpoints and the frontend source/config tree in its
read-only snapshot. The full 3,951 tracked frontend/planning/contracts inputs
were then compared with current source and P4 build inputs, copied into the
private snapshot, and 457 built assets were checksum verified. No product code
or data changed. The two corrected browser cells passed.

Two inherited scripted-check labels used native wording;
`checks/offline-review/label-clarification.json` explicitly records all three
responses as SCRIPTED, with zero native posts. These are not native evidence.

## Exact approved compute result

Owner approval is [the concrete compute packet](ANPI_P5_EXACT_COMPUTE_APPROVAL_REQUEST_2026-11-05.md).
Plan `pl_wpcvlw3ei2y42umzsnda`, experiment `xpt_qe3smjdfgdkwxsahc6jb`,
manifest `sha256:4de4de52a9f47e8db55bcf0c8f2a776ea3cae25ef9a4f4c2a4681be8e675b3ae`.

| User path | Canonical run | Terminal / evidence |
|---|---|---|
| Manual baseline, same imported source/spec | `rrun_d37b198b076ad58e8f0ee467ed8a6479` | COMPLETED / COMPLETE / sealed |
| Exact plan approval | `rrun_c853eb71619fcad18771b9148d6965ee` | COMPLETED / COMPLETE / sealed |

Both used the actual durable worker and QuantBT **1.1.1**, p17 imported signal
notional, BTCUSDT 1h and the approved June 2026 windows, one trial each, serial.
Observed progress was RUNNING → COMPLETED; create/approval HTTP 202 was checked
as QUEUED/intent only. Replay of the exact approval reused its command and run.
There is one AI approval and one dispatch command; the manual run created none.
No automatic retry or additional compute is authorized.

Both runs share the exact requested/effective spec, dataset binding and manifest
digests. That is execution equivalence evidence, not an economic verdict or a
causal certificate. The manual baseline remains outside the single-node plan;
its comparability label is not silently changed. Holdout remains denied.

Real planned-run revision:
`p13r1_9b7d97c62d834e34d702f1bb4472e30a5a78750565a9c7feaeb0578bcd15fa7e`.
The Hub supplies the decimal strings; no sampled chart recomputation is used.
Artifacts and post-compute DB are private, checksum-bound and reusable for read
qualification without rerunning either job.

## Historical owner-approved correction and first native recovery

Bobby approved the exact current-USER `reviewTurnText` correction and replaced
the P5 ceiling with **seven total requests / USD 7.10**. His subsequent owner
instruction authorizes fixing received implementation in integration; source
branches remain unchanged. The approved function hunk and request/retry tests
are included here. Policy, skills, schemas, checks and permissions are unchanged.

The current native request carried the intended instruction. Slot 5 read
canonical evidence; slot 6 hit MAX_OUTPUT_TOKENS at the private 2048-token cap.
Review `rvw_kbovam65jrvv2kw4tn7y` (ordinal 2) correctly exposes
FAILED_PROVIDER / REVIEW_OUTPUT_MISSING; no partial review/tool call executed.
Six slots are consumed and slot 7 is unused. Reserved ceiling so far is
USD 6.03072; actual billed/cache cost is UNKNOWN. No phase slot is reset.

Recovery root: `/tmp/anpi-p5-ng2kjz_1/recovery-v1`. Its affected build/347 tests
(3 skips), source/test types and 25 provider tests passed. Real-PG foreign actor,
controlled unavailable reader, wrong value/revision, no-write and scripted
review passed 19 checks. Seven browser checks on the actual MAX_OUTPUT snapshot
passed, with no provider/compute/accept POSTs. The retained actual PG snapshot
contains 18 usage receipts/facts; canonical counts remain one approval, one
command, zero acceptances. The two real compute runs remain the only runs.

Two harness preflight failures consumed zero native slots: the injected Python
HTTP fault did not cover PG-retained evidence, and the guard incorrectly
refused legitimate automatic tool selection. Failures are retained and both
were corrected/rehearsed. Actual positive/native reads retain the real reader.

The [recovery packet](ANPI_P5_NATIVE_REVIEW_RECOVERY_REQUEST_2026-11-05.md)
now records the actual result and a pending replacement allowance of **nine
requests / USD 9.10 total**, slots 7–9 at the implemented 4096-output-token
ceiling (full reserve USD 9.06144). The 4096 configuration passed 19 offline
checks; it has not been natively dispatched or authorized by that proposal.
Do not consume slot 7 until the actual owner budget reply is recorded.

Official references used for reservations and native tool protocol:
[Haiku 5.5](https://platform.claude.com/docs/en/models/haiku-5-5/overview),
[tool definitions](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools).
A reservation is not a bill; usage/cache gaps are not filled with invented facts.

## Resources and exit

Initial root free: **44.10%**. All qualification source/dependencies are frozen,
read-only and digest checked; HMD is read-only; artifacts/PG belong to disposable
private cells, PGDATA is bounded tmpfs, and no public ports are published.
No shared service, image/cache prune, source-branch write, push or deploy.

P5.1–P5.5 now have actual source/native/compute evidence; earlier failed
attempts remain in the history above. P5.6 closes only after the final docs
normal-hook landing and exact-tree phase-wide C4 both PASS; the final packet
names those receipts and their acceptance predicate. P6 requires Bobby's
separate assignment. P7 retains the open mobile responsive gate.


## Final native qualification and closeout — 2026-11-06

The replacement 17-request/USD17.15 approval was recorded before dispatch.
Source `b53704565f305db73e4d40a74ba671332a31cf0c` passed 1,942 contract and 14,490
backend tests under the full normal hook; earlier cancelled/failed hooks remain
historical evidence. Slots 13–15 read actual canonical evidence, submit a
source-checked proposed observation and reach END_TURN after committed receipt.
Review `rvw_gsjgqlu7h7mnflsg5qsi` is READY; 13 native checks PASS,41 usage
receipts/facts persisted. No new compute or finding acceptance occurred.

The actual native snapshot passed 7 browser functional checks. This does not
accept the 390px layout: unchanged pane widths crop review/composer, recorded
as ANPI-P7-UI-01 for P7 frontend qualification. All native/browser owned cells
were removed; operational C4 PASS at43.41% root free. Stop at 15/17 native calls,
USD15.12288 reserved, bill UNKNOWN. Slots16–17 remain unused.

The [final packet](ANPI_P5_NATIVE_REVIEW_AND_PHASE_CLOSEOUT_2026-11-06.md) records exact run/revision, source tree,
normal docs-hook/final C4 receipts, mobile debt and next-phase boundary. A
started docs hook is not phase closure; only the final PASS receipt closes P5.
