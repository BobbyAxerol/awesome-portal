# ANPI-NIGHT-01 — N1 source closeout

Status: `SOURCE_ACCEPTED_PRODUCT_GATES_OPEN` — terminal readback 2026-11-12 20:29 UTC.
Owner approval: [APPROVAL.json](APPROVAL.json). Scope: [PLAN.md §4](PLAN.md).
Private, single-shot attempt: `/tmp/anpi-night-n1-kme8WR6t`.

## Binding and changes

Integration parent `619e0b6ffaa20f816278d1a1fbd996b20c561e7a` and Research
parent `7c3d100000e1801a4389d04c8420caeebc6d6f01` remain pinned. Preserve T5
`d2e2651aaef901cc1179f31c148cc07723014f16` and every original contributor commit.
The approved starting tree is `42fb84087892e633d7e2eeacce0c17f4d441220c`.
The inherited 828 staged paths (+88387/-1585) are not this fixture repair's
authorship. The private binding records the exact tested tree and separate delta.

`e2e/fixtures.ts` adds exactly GET `/api/v1/quantbt/ai-native/availability`.
The published body is `ai_native.availability.v1`, `AI_NATIVE_LOOP`,
`AVAILABLE`, `reason_code: null`; cache is `private, no-cache`, with no ETag.
Other methods fall back to the unchanged strict 501; unknown paths remain
unstubbed, and later per-test OFF handlers retain precedence. This is a
synthetic module-availability response, not profile or runtime permission.

`src/fixtureBff/portalAvailability.test.ts` invokes the actual shared handler.
It checks exact registration/body/headers, unsupported methods, nearby paths
and explicit later OFF override. Its small route recorder is not a browser;
fresh Playwright suites independently exercise real routing and console guards.
No runtime, contract, assertion guard, PNG or earlier Admin/inventory repair is
changed by this slice. The original producer dossier remains byte-preserved.

## Evidence profile and acceptance

All impacted results are fresh; no old frontend/browser PASS is reused.
The immutable starting STOPPED attempts remain STOPPED. Reuse is restricted
to lock-bound installed dependencies, never a test outcome or build artifact.

| Gate | Required evidence | Status at preparation |
| --- | --- | --- |
| Source preservation | Exact named delta, old repair and incoming blobs | NOT_RUN |
| Fixture regressions | New file + existing fixtureBff shell tests | NOT_RUN |
| Static checks | Staged check, kernel, contracts, N29/EDS12, live routes | NOT_RUN |
| Frontend | Strict tsc, production build, fresh unfiltered full suite | NOT_RUN |
| AI browser | Enumerate and execute existing 50 cases, no skip/flaky | NOT_RUN |
| Execution browser | V2 build, enumerate and execute existing 17 cases | NOT_RUN |
| Worker | Terminal-subject and durable-worker affected tests | NOT_RUN |
| Normal commit | Installed hook, BobbyAxerol author and committer | NOT_RUN |
| Visual | Enumerate immutable baseline (expected 131), zero refresh | NOT_RUN |
| Independent readback | Exact parents/tree/history, clean Git and C4 | NOT_RUN |

The table records preparation, not future PASS. Actual commands/exits/counts,
raw-log digests and landed SHA are private in `DELIVERY_STATE.json`,
`SOURCE_BINDING.json`, gate receipts and terminal `SOURCE_CLOSEOUT.json` under
the attempt root. Only a successful terminal closeout establishes C_N1. It
must independently verify all gates, clean Git, identities, full ancestry,
zero changed exported source bytes and exact absence of owned resources.
No self-referential commit SHA is written into the commit being created.

## Transition, limits and remaining acceptance

N2–N5 are approved already, but implementation waits for N1 Git/C4 acceptance.
N2 may record a real historical-upgrade blocker without preventing independent
N3/N4. At most two input-changing, regression-tested remediation rounds apply
per phase; outside-scope failures become one concrete request. Never restart an
old single-shot attempt or silently repeat an unchanged failing tree.

Native requests, canonical QuantBT runs, new USD allowance, push and deploy: 0.
Historical migration/restore authority, large-picker UX, offline providers,
current-bundle real-API acceptance, profiles/custody/legacy and separately
authorized native qualification remain distinct from this source merge.
Source acceptance is not all-product or release acceptance.

## Seven-field delivery index

1. Phase: N1, fixture implementation; fresh checks and landing pending.
2. Changed files: the two named fixture/test paths and shared package tracking.
3. Exact numstat: frozen in `SOURCE_BINDING.json`, separate from inherited merge.
4. Alignment: consume the existing availability contract; preserve T/R histories.
5. Evidence: only actual receipts may replace NOT_RUN; no cached PASS substitution.
6. Next: fresh qualification, normal merge commit, visual and independent readback.
7. Transition: successful `SOURCE_CLOSEOUT.json` plus clean Git/C4 opens N2.

## Terminal readback (additive, after the prepared commit)

C_N1 is `5e9183f8dba18c30ad2f720ad16184f4638fad4c`, tree
`a256e31e80272a8f44e59f7d944abec211f16b95`. Exact parents above, BobbyAxerol
author and committer, all 102 incoming commits plus T5 preserved, clean Git.
Private terminal receipt: `/tmp/anpi-night-n1-kme8WR6t/SOURCE_CLOSEOUT.json`.

- Availability regression 13/13; focused frontend 122 PASS; strict tsc and both
  production/V2 builds PASS. Unfiltered frontend 908 passed files / 3 skipped,
  89,610 ordinary PASS + 5 expected failures + 8 skipped = 89,623 total; zero FAIL.
- AI fixture browser 50/50; Execution browser 17/17, no retries/flaky/skips.
  Affected worker exit0, 23 tests. Fresh catalogue PG 2/2.
- Normal hook exit0: contracts 113 files / 1,963 PASS; backend 796 passed files /
  33 skipped, 14,986 PASS / 182 skipped / 1 todo = 15,169 total, zero FAIL.
- Visual initial enumeration STOPPED before comparison because private runner
  omitted the pinned-image marker. Remediation 1/2 changed private plumbing
  only: image-bound marker and both existing suites (101+30). Four admission
  tests PASS, enumeration 131, immutable comparison 131/131; no PNG updates.
  Original failure and qualified inputs remain unchanged.
- Independent readback verified all receipts/input hashes, actual export and
  exact absence of 30 owned resources. C4 `NO_ACTION_NEEDED`; root free ~37%,
  three runner services active; aggregate 3 CPU / high6GiB / max8GiB unchanged.

N1 authored delta relative to the inherited starting tree: eight paths,
+616/-1; inherited 828-path merge is not reassigned authorship. The later
tracking update containing this section is a successor, not part of C_N1's
tested tree. N2–N5 may now begin under the existing package approval. Source
accepted is not profile/custody/legacy/native/product acceptance.
