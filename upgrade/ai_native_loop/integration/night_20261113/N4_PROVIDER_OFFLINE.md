# N4 provider offline — tested-input receipt

Snapshot2026-11-13: remediation1 **OFFLINE_GATES_PASS / OFFLINE_ONLY**.
Tool session50960 ended exit0. Main applied the exact three tested source files
below; this receipt is staged with that coherent slice, not proof of a future
commit. Normal delivery/clean source acceptance is decided only by the terminal
`SOURCE_CLOSEOUT.json` in `/tmp/anpi-night-n4-delivery-KqNUE4aZ`, including the
actual unchanged hook witness, landed identity/tree and C4. No N3 source change
is included. Native/product acceptance is not claimed.

## Identity and immutable failure -> reproduction -> repair

- C_N1: `5e9183f8dba18c30ad2f720ad16184f4638fad4c`.
  Run HEAD: `43514f5ed7f2b0323f7d5675a2724d3acfd983b1`;
  tree: `fc4245ce872b90375d8a7cf451c2448e671edee2`.
- Actual initial0 remains immutable at
  `/tmp/anpi-night-n4-harness-mv1j61kc/runs/run-93f5a71264dd4474/STOPPED.json`
  (SHA256 `4f692f48df1eed36cf19db3ff9611129484d5206cc7f53f6fb76c830300f26ab`).
  Backend strict passed; cross-loop strict exited2 because unchanged frontend
  imports lacked FE dependency media. Test matrices were NOT_RUN. This was
  runner plumbing, not a product-bug finding. Original C4.json/C4_AFTER.json
  remain in that original run, not relabeled as successor execution.
- Main's actual real-decoder RED probe:
  `/tmp/anpi-openai-terminal-exec-fix-U0Kgktj4/REPRO_RESULT.json`
  (SHA256 `79527b78ba5cee495af18640069030f8d932543c16d52d03c32391d438805c05`).
  Exit1: two valid terminals matched, two invalid inputs incorrectly produced
  terminals. Adjacent C4_AFTER.json records exact probe cleanup. This was an
  actual defect reproduction, not a static hypothesis or native acceptance.
- Reviewed patch: `/tmp/anpi-night-n4-harness-Tgt1hA8Y/WIRE_MAPPING.patch`;
  review: `/tmp/anpi-night-n4-readonly-review-8MyNGmdx/REVIEW.md`.
  Successor retains copied, verified N1 FE dependencies mounted read-only for
  cross-loop compile; no install/tsconfig/assertion/resource-cap change.

## Exact approved delta and preservation

Only runtime hunk: `apps/control-api/src/ai-native/bridge/provider/wire.ts`,
**+4/-2**. END_TURN requires response.completed event AND completed status.
MAX_OUTPUT_TOKENS requires response.incomplete event AND incomplete status AND
exact max_output_tokens reason. Other terminal event/status pairs fail with
PROVIDER_UNAVAILABLE; other incomplete reasons fail CAPABILITY_UNSUPPORTED.
No terminal/FINAL is emitted on those errors. Shared finish, Anthropic,
DeepSeek, policy/auth/usage and all other runtime bytes remain unchanged.

Baseline wire SHA256: `d7d388f3a498d6569a6a094d2e1610591b0e9dd8d8a53c65fdf208bf099c5e70`.
Tested wire SHA256: `4688931095c829a8ec819c1d1c4775e7af6866aa98ce8a31f3684e1ffce9383b`.

Offline spec retains the complete original115 file as a byte-exact prefix
(SHA256 `642a4699d4328d1cadb59ed39dc84074605fa8260c9e217013d53ce57865ed20`).
Append **+34/-0**, two full real-bridge/mock-fetch regressions: incomplete/stop,
and completed-event/incomplete-body/max_output_tokens. Both assert typed error,
no turn.completed/FINAL and no resend: one fetch/transport/request, replay fails.
Final117 SHA256: `960d68fa41abfbec5653e425597a66f0f66cfe3af3d41f75b2844bb9f28be536`.
All seven DB assertion bodies remain unchanged; admitted DB overlay SHA256:
`12f5a7ddc81f767fc5544102dd7b6fc9ec268e8a7bd778e1b88c6e07e9782ae6`.
These are preparation-relative deltas, not a fabricated canonical Git numstat.

## Actual remediation1 evidence

Run R: `/tmp/anpi-night-n4-harness-Tgt1hA8Y/runs/run-4ad38d81f9b943d7`.
Every receipt/log below is at that exact run path; no PASS is copied from N3.

| Gate | Actual result | R receipt |
| --- | --- | --- |
| Full strict backend/test types | exit0,393.433s | strict-backend-test-types.json + .log |
| Cross-loop strict types | exit0,215.182s | strict-cross-loop-test-types.json + .log |
| Fresh runtime compile | exit0,224.422s | fresh-runtime-build.json + .log; FRESH_DIST.json |
| New offline matrix | 117/117 PASS,0fail/skip,exit0 | new-offline117.json + .log |
| Existing affected suites | 337PASS/338,1 allowed skip,0fail,14 files,exit0 | existing-affected.json + .log |
| Fresh PG/migrations/synthetic TEST seed | exit0 | fresh-migrations-and-test-seed.json + .log |
| New real-PG MOCK_FETCH suite | 7/7 PASS,0fail/skip,exit0 | new-db7.json + .log |
| Existing DB suites | 5/5 PASS,0fail/skip,2 files,exit0 | existing-db-affected.json + .log |

The one existing allowed skip is `test/ai-native-provider.spec.ts`:
`S8-B1 · samples (zod + OpenAPI / JSON Schema) regenerates the samples from the services`.
It is not counted as PASS. No new retry, skip or timeout waiver was added.
FRESH_DIST records empty-before-build/current compiler output and unchanged
actual OS-process restart fixtures for anpi-p3-provider/anpi-p6-recovery, not
stale dist. Fresh dist SHA256:
`098eec11facbedae96988704bbfff7598cf234fdaaf3b549048a69ebec9a81f9`.

RESULT.json SHA256: `ae0b64b373d248927a7d2abae34195004518c13d566567d92960be8721d95ef7`.
Frozen harness SHA256: `1334ecbfe3e3b91a74a1988321602cfd702270392a057a642be49b6f84fbf49f`.
Run input fingerprint: `5ba34783778567b9db0a1f7b9e3393b42a87c400226bf0aa729c56b3dea1faec`.
Private export SHA256: `419e9d268a383b60f2570113d25d4edd860481de59fc5a39584a764af98121cd`.
SOURCE_INPUTS.json, DEPENDENCIES.json, FRONTEND_DEPENDENCIES.json and
WIRE_OVERLAY.json retain exact tested-input/media lineage.

## Actual C4 and remaining Main actions

R/C4.json: **NO_ACTION_NEEDED**, errors=[]; exact11 owned resources are listed,
with final owned container/network sets empty. C4_BEFORE/C4_AFTER retain Docker
system-df, root bytes, three active unchanged runners and unchanged aggregate
3CPU/high6GiB/max8GiB/swap0/pids2048. Final root free236305985536/665811062784
bytes (>20%). oom0/oom_kill11 unchanged; pressure high69739->72006 retained.
oom_group_kill is absent/unsupported on both snapshots, NOT asserted zero.
C4.json SHA256: `07f4ecf0434725f60395e9ca553db66ed0743b1aff376a74809f481cf7f3b300`.
C4_AFTER.json SHA256: `f7741b3819a161b5d1cbc09a408adc0dd8736055659b8dbc187873ef7264ac57`.
This document reads retained C4 receipts; it performs no fresh Docker readback.

WIRE_OVERLAY.json explicitly says **PRIVATE_OVERLAY_NOT_LANDED** and repository
writes0. Therefore this evidence proves the isolated patched export, NOT that
unmodified Git43514f5 is repaired. Main must review/apply only the approved N4
wire/test/tracking changes, run the normal hook, commit and bind landed Git/C4
and evidence-impact disposition. Normal hook/commit/landed source closeout are
**NOT_RUN** here; no N3 source application is included or inferred.

Acceptance remains **OFFLINE_ONLY / NATIVE_REQUALIFICATION_REQUIRED**:
native qualification NOT_REQUALIFIED, OpenAI/DeepSeek text-only, no tool/full-loop
capability expansion, no vendor egress or real credentials. Native/provider
requests0, canonical compute0,newUSD0. Earlier Anthropic native evidence cannot
be transplanted onto changed provider-input bytes. Real production journal is
EncryptedProviderJournal with its explicit single-host/process contract; DB7
does not prove distributed dispatch. Duplicate usage_id suspicion remains
UNPROVEN_NOT_A_BLOCKER_CLAIM. N2 historical and N5/product/native acceptance
remain separate and open. Original failure and repro receipts remain immutable.


## N3 independence and landing boundary

The original N3 six PASS receipts are retained, but its Kq8 continuation stopped
before browser on host0:0 vs sandbox65534 metadata interpretation. All three
exact mountpoints remain empty0755 with the same inode/ctime. This is a private
harness namespace error, not changed source or failed UI tests. Owner approved
the exact host-metadata packet177851bf003168b30a88e3b1fc86b742741a339a38a5b8b53f2d766d9923307b
and one further continuation (call_d25ac3b9d96e4e3686249d998bf3fdfc/0).
N3 browser/visual/manual/source landing and N5 real API remain pending; N4 may
land independently. Later N3 may bind ONLY this N4-only clean descendant and
unchanged complete frontend/dependency/spec/PNG inputs after actual impact checks.
No full frontend rerun, automatic retry or extra native/compute/USD is authorized.
