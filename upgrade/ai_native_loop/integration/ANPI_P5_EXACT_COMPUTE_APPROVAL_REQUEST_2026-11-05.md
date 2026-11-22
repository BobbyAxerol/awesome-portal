# ANPI-P5 — exact compute and review request

Status: OWNER_APPROVED (Bobby explicit reply, 2026-11-05): at most two runs and
at most five Haiku requests, still USD 6. This is the concrete user review required
by Unified §15.5 ANPI-P5 / §15.17 P5.3–P5.4, not another assignment to P5.

## Received native result

Two real `claude-haiku-5-5` requests returned HTTP 200 SSE. The gateway stored
an AGENT DRAFT and its matching tool receipt before continuation. The second
request ended END_TURN. The user compile route then produced this READY plan:

| Binding | Exact value |
|---|---|
| Experiment | `xpt_qe3smjdfgdkwxsahc6jb` |
| Plan revision | `pl_wpcvlw3ei2y42umzsnda` (seq 2) |
| Parent AGENT DRAFT | `pl_loyfjv744antm5npyibq` |
| Execution manifest | `sha256:4de4de52a9f47e8db55bcf0c8f2a776ea3cae25ef9a4f4c2a4681be8e675b3ae` |
| Node | `nod_j5dzib66qhwux5v2aqci` |
| Requested spec | `9e6bb95281c389d2851fa3f5436c239a115492d8b5203c20e42a4546639a65e8` |
| Registered version | `av_anpi_p5_sma_regime_1_0_0` |
| Source SHA-256 | `sha256:51509246236defc4c022b496bdbef7dee08dcbbc692bb49637398c60f170ffac` |
| Profile / engine release | `p17.imported-signal-notional.v1` / `er_quantbt_111` |
| Source / dataset / interval | HMD `crypto-binance-1m` / BTCUSDT / 1h |
| Plan budget | 1 new run, 1 trial, no reused run |
| Fixed parameters | fast=10; slow=40; gate=decimal 0.002; weight=1 from source; seed=17 |
| IS | [2026-06-01T00:00:00Z, 2026-06-15T00:00:00Z) |
| OOS | [2026-06-15T00:00:00Z, 2026-06-22T00:00:00Z) |
| Holdout | [2026-06-22T00:00:00Z, 2026-07-01T00:00:00Z) |

Registration remains DRAFT; activation was NOT_REQUESTED. Comparability is
`SINGLE_NODE_NO_COMPARATOR`, not a claim against a baseline. Compile does not
prove execution admission; the JIT preflight must still pass.

## Requested compute scope

- Run the one exact approved plan through user approval and the existing
  admission/dispatcher. Any revision/digest change requires a new review.
- Run one manual baseline through the user Research path using the same exact
  imported source and requested spec. This independently checks the manual
  baseline/imported workflow gate; it is not silently inserted into the plan.
- Total at most two new runs, one trial each, serial execution, no automatic
  retry or new run after an unknown outcome. Read and reconcile the original
  intent instead. Preserve all failures and real terminal receipts.
- Disposable cell only; frozen source, installed QuantBT 1.1.1, HMD read-only,
  reviewed imported-child confinement, private artifacts and no public ports.
  No engine/security-policy/shared-runtime change is included.

## Native review request count

Bobby granted USD 6 / at most four requests; two have been consumed. Actual
billed cost is UNKNOWN. Reserved upper-bound allowance for those two calls is
USD 2.01024000, not an invoice.

The received context manifest carries pinned run identities, not evidence
values (`context/manifest.ts`, `context-planner.ts`). To read genuine evidence,
submit a source-checked finding and continue after its receipt, REVIEW needs
three native requests. Request raising only the total request cap from four to
five, keeping the USD 6 cap. With the same 2048-output conservative pricing
ceiling, five reservations total USD 5.02560000. Bobby granted that fifth slot explicitly; do not replace the read with scripted
values or issue a sixth request.

## Custody and resume

Private exact plan/spec/recipe record:
`/tmp/anpi-p5-ng2kjz_1/checks/P5_EXACT_COMPUTE_REVIEW.json`.
Native receipts and the checksum-bound private database snapshot are under
`/tmp/anpi-p5-ng2kjz_1/checks/native/`. Its cell was torn down with no owned
resource remaining. Restore only this snapshot into a new disposable cell,
re-authenticate the same actor, recheck exact head/spec/source and perform
fresh JIT admission. This request creates no approval or dispatch command.

## Execution outcome (same approved scope)

Both approved jobs completed sequentially with real QuantBT 1.1.1 and sealed
COMPLETE evidence. Manual baseline: `rrun_d37b198b076ad58e8f0ee467ed8a6479`;
plan run: `rrun_c853eb71619fcad18771b9148d6965ee`. Approval replay reused one
canonical AI command/run. No further compute was issued or authorized.

Four of the five native slots are consumed. The first review read evidence but
ended without a submission; the typed review failure remains open. See the
[P5 working packet](ANPI_P5_EXPERIMENT_EVIDENCE_REVIEW_2026-11-05.md) and the
[separate recovery proposal](ANPI_P5_NATIVE_REVIEW_RECOVERY_REQUEST_2026-11-05.md).
This outcome does not grant the recovery proposal or close P5.
