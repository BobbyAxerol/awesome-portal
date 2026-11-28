# I2 Account golden review — exact proposed delta

Status: **OWNER_APPROVED_EXACT_CANDIDATE / APPLIED / FOCUSED_QUALIFIED**.

Owner decision on 2026-11-04: **“Duyệt đúng candidate 22 case”**. Applied only
the reviewed candidate with SHA256
`fcf3df268f42dfbe998ebd685565784d3f9c1393dc35f9f2e7541af30fdc6709`.
The original SHA256 is
`47ea8323328c13301f45771fc2bce55b338cc8a3df85187ea0737c122089a178`.
Exactly 22 SHA/byte-length entries change; 871 cases and all visual snapshots
stay byte-identical. The approval/application receipt is retained outside Git
as `checks/account-golden.owner-approval-applied.json` in the I3 evidence root.

Bobby's current follow-through assignment permits integration fixes. The
existing source-QA packet explicitly retains an owner decision for accepted
baseline changes; this packet prepares that exact decision. No visual snapshot,
contract fixture, money calculation or screen implementation is changed.

## Reproduction and field-level finding

The same 22 failures reproduce on exact Research and on integration. Compare
current producer responses with the same producer using only the historical
Account canonical fixture from `11c49fdcd`. All **22/22** historical responses
then match the existing golden SHA256 exactly. This is a controlled input
comparison, not a claim that the entire historical tree was rerun.

The current canonical Account fixture adds precisely:

| Response | Field | Previous | Current published fixture |
|---|---|---|---|
| Account screen | `capabilities[]` | No differences capability | Explicit `derived.differences`, AVAILABLE |
| Screen/resource | `data.broker_sync[0].currency` | Absent | `USDT` |
| Screen/resource | `data.broker_sync[0].buying_power` | Absent | Exact string `799.90` |

All 22 response deltas consist only of these fields. They expose already
published fixture facts; the integration computes no balance or ratio. The
893-case matrix retains **871 byte-identical** cases and all 48 gap cases.
No route, test assertion, guard, permission or provider flag changes.

## Concrete candidate for owner review

`/tmp/portal-ai-native-intake-ktb4irm3/checks/account-golden-field-review.json`
contains every case, old/new SHA256/byte length and exact field delta.
`account-golden.reviewed-candidate.json` in the same directory changes only
the 22 recorded SHA256/length entries. It was prepared outside Git and is now
applied under the exact owner decision above; no unrelated golden was recaptured.

The unchanged equivalence, real HTTP/schema and bundled-server checks pass
**200/200 across three files**, with no skips. The golden matrix is still 893
cases and all 48 gap cases retain their meaning. Evidence:
`checks/i3-approved-golden-parity.json` and `.result.json` in the I3 root.
This closes R-QA-I2-02 on B only; Research/T copies are unchanged. No unrelated
golden or visual snapshot was recaptured. The original golden and failed-run
receipts remain in source history and the I3 packet.
