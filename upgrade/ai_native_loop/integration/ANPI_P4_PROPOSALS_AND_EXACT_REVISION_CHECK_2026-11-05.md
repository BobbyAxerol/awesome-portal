# ANPI-P4 — provider proposals and exact-revision checks

## Assignment and source

Bobby assigned P4 after P3 closed at
`c0e30341327efe87f67a7071d3b35a5d72557f07` on
`chore/ai-native-integration-20261104`. P3's captured normal-hook exit was 0:
1,942 contract tests and 14,417 backend tests passed; exact landed tree,
identity, clean worktree and final C4 were verified in
`/tmp/anpi-p3-t5t5p7vz/checks/P3_PHASE_CLOSEOUT.json`.

Authority: Unified §15.5 P4 and the integration A4 guide §7.3. Work remains in
the integration worktree. No source branch writes, push, deployment, domain
replacement, shared runtime activation or P5 work is authorized by this slice.

Private evidence root: `/tmp/anpi-p4-x90_er9q`, owner Bobby. New P4 allowance:
USD3, maximum two `claude-haiku-5-5` inference requests on the existing official
workspace-scoped connection. Previous grants are consumed and cannot be reused.
Native dispatch uses durable consumed-slot markers; ambiguous failures are
reconciled, never retried automatically. Keys remain outside Git and receipts.

## Implementation boundary

`proposals_enabled` is a separate optional connection boolean, false when
absent. Only Anthropic's API-key transport accepts it. The capability revision
includes that boolean. The adapter offers only `draft.propose_change` with
effect `PROPOSE_CHANGE` when present in the live materializer's tool subset.
Other proposal effects, Apply, Reject, Check candidate, registration and compute
are never added to the native tool aliases. OpenAI/DeepSeek remain text-only.

The existing gateway validates arguments, pins and mode and commits tool
request/result checkpoints. The received proposal service computes base,
candidate and payload digests and stores immutable candidate bytes. The bridge
neither writes drafts nor computes review decisions. Continuation requires
fresh materialization matching the exact committed result and request binding.

Apply/Reject use existing authenticated routes and the user's explicit action.
Check candidate uses the actual `AiNativeValidationService` →
`ResearchAlphaImportService` → signed private Python analysis endpoint. It reads
the applied revision and expected digest; the bridge never manufactures a
Portal user or a parser/gate result. Source and tool text retain data priority.

## Verification and acceptance

The frozen provider code digest is
`daf38927debdf518e5cbd3edec11a671f0d1fb85c1586f96d0f0ee6a4cea0b30`.
The native cell verified 3,557 source-file hashes and 1,037 compiled-file hashes;
source and compiled bytes stayed fixed throughout native qualification.

| Lane | Actual result | Private receipt |
|---|---|---|
| Offline source/transport | 13 files, 473 tests PASS, three existing skips; zero native POSTs | `checks/offline.result.json` |
| Build and types | Contracts/Control API build PASS; full source plus focused test types PASS; P4 retake 22/22 PASS; unchanged frontend typecheck/build PASS (457 built files) | `checks/types.result.json`, `browser-build.result.json`, build manifests/logs |
| Actual PostgreSQL, scripted transport | Positive 21 checks, Reject 19, stale-head 18, invalid-arguments 15 PASS | `checks/offline-{positive,reject,stale,invalid-args}/` |
| Native Anthropic | Proposal → committed gateway result → native continuation PASS; exactly two HTTP 200 SSE requests | `checks/native/qualification.json`, `native-http-{1,2}.json` |
| Canonical native checks | L1–L4 PASS; configured revoked-connection refusal, not vendor-key revocation | `checks/native/live-checks.json` |
| Review browser | Five checks PASS, zero page errors, zero provider POSTs; labelled proposal fixtures with actual user decisions and native parser/check; receipt persists after reload | `checks/browser/browser-complete.json`, `cell-result.json` |
| Source landing | `NORMAL_HOOK_ENFORCED_AT_LANDING`; no hook bypass | `checks/normal-commit.result.json`, `P4_PHASE_CLOSEOUT.json` after actual landing |

The real-PG/native cases verify that proposals do not mutate the draft head;
base/candidate/payload digests and TOOL_REQUEST/TOOL_RESULT checkpoints are
stored before continuation. Another actor cannot discover or apply the proposal.
Wrong payload/head are refused; repeated Apply with the same or a new request
key returns the same revision. Reject preserves source bytes and remains
rejected after consumer replay. Malformed model arguments create no proposal.
A mismatched source digest is rejected before contacting the check producer.
The successful native check reaches the unchanged signed Python parser/gates
and attests the exact revision created by the user's Apply.

Both P4 dispatch slots are consumed and cannot be retried/reset. Final usage
receipts report input/output pairs 5,943/255 and 6,692/92. Cache read/write counts
are reported as zero; cache outcome and actual billed cost remain UNKNOWN.
The conservative full-context reservation is USD2.01024000 against the approved
USD3 ceiling; this is a reservation, not an invoice. Official references:
[Haiku 5.5](https://platform.claude.com/docs/en/models/haiku-5-5/overview) and
[tool definitions](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools).

## Failure history and corrections

- Initial unit assertions mistook `SubmitAck` refusals for `{accepted:false}`
  instead of `BridgeErrorV1` and used invalid draft/revision prefixes. New tests
  were corrected; original failures remain in the private packet.
- A private snapshot lacked the received upstream template; the missing bytes
  were copied without changing any baseline or production implementation.
- Container-to-host Python analysis was unreachable (actual HTTP 503). The
  harness now uses the pinned dependency image with frozen Python source on
  the private Docker network; no firewall or shared runtime changes.
- Replacing the first line of a multiline template docstring correctly produced
  PARSE_FAILED. The qualification request now inserts a comment before the
  intact template; parser/kernel/check semantics are unchanged.
- Browser attempts preserve read-only mount/startup failures, cold Vite timeout,
  an over-restrictive private egress guard and an incorrect index-based diff
  assertion for a line insertion. These are harness failures, not native passes.
  The retake compares exact stored candidate bytes with one added line and zero
  deleted lines. PostgreSQL data uses bounded tmpfs in later browser attempts.
- The private frontend production build first exhausted the default 2-GiB Node
  heap. The bounded retake uses a 4-GiB heap in a 6-GiB container; 19 GiB host
  memory was available. Missing received `fixture-bff` TypeScript dependencies
  were copied unchanged for the build only; no fixture BFF server is started.
  The production-bundle browser retake passed all five checks without source
  changes. Snapshot revision 6 retains the exact applied draft and validation;
  the earlier dev-server symptom is not a proven product defect.

## C4, resource ownership and retention

All cells are private and publish no ports. Exact containers/networks are
recorded in each `owned-resources.json`; no shared stack is recreated. A P4
cleanup audit found ten anonymous PG volumes left by the early private runner.
Read-only catalog hashes, the exact `anpi_p4` database marker, anonymous labels,
creation window and absence of mounts established ownership before exact
removal. `checks/p4-volume-ownership-proof.json` and `p4-volume-cleanup.json`
retain proof; no volume/image/cache prune or other-phase cleanup occurred.

Native/final C4 receipts also verify the selected-key leak scan, removal of the
transient browser login and journal key, exact resource absence, root free
space, Docker capacity and runner state. Private frozen source, manifests,
receipts and screenshots are retained for Bobby/P7 reconciliation under
`checks/P4_RESOURCE_RETENTION.json`. Pinned dependency images/caches are retained
with lineage; deletion requires a separate named maintenance action.

## Phase boundary

P4 closes only after the required source, native, exact-revision domain,
review/browser and C4 evidence passes and the coherent slice lands through
normal hooks. Producer absence remains a named blocker, never a synthetic PASS.
P5 may be proposed only after P4 acceptance and still needs Bobby's assignment.
