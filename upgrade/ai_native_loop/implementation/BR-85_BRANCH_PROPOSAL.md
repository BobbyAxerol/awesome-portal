# BR-85 · research branch object: contract proposal and design note

Status: **SUPERSEDED by S11-B4** (2026-10-25; the branch object is built: routes under `sessions/{id}/branches`, migration 161, flag `FEATURE_AI_NATIVE_BRANCHES`; deviations from this note in DX-S11-B4-13; BR-85 CLOSED · T_IN_SCOPE). Kept as the S10 design record; no codex or Bobby decision is pending on it (DX-299). Original status: **PROPOSED** (S10-B2, 2026-10-24). This note adds no route, no table
and no flag. It is the contract to review before Branch is offered. Until
then Branch stays disabled with its reason. Code base: aa9a9939 plus S10-B2.

## 1. What exists today (evidence)

- `tasks.control` already takes `BRANCH` in its enum
  (`AN/session.contract.ts:145`). It always answers `applied:false` with
  `BRANCH_NOT_AVAILABLE` (`AN/message.service.ts:76`; the ANX-01 rule is
  that a control with no effect to apply is refused, not ignored).
- The exposure ledger is per session (`exposure_events`, migration 147).
  The profile adds `exposure_units[].inherited_from`
  `{alpha_id, alpha_version_id, draft_id}`
  (`AN/session.contract.ts:2036`). Inheritance is read through the alpha or
  draft lineage; nothing is copied.
- S10-B2 facts reserve the slot: every v1 row's `facts.branch` is
  `{ref:null, absence:"NO_BRANCH_OBJECT"}`, and `holdout_touch` is always
  `EXPOSURE_REQUIRES_REVIEW`.
- Context v1 compaction is per session and monotonic: a covered turn never
  comes back as raw text. Retained turns, checkpoints and pins are
  session-scoped.

## 2. The object

A branch is a **new session that starts from a fixed point of a parent
session**. It is not a fork of the event log. The parent is never rewritten.

```text
AiNativeBranch (ai_native.branch.v1)
  branch_id            brn_<20>                 # new id prefix
  workspace_id
  parent_session_id    ses_<20>
  parent_turn_id       trn_<20>                 # last parent turn the branch can see
  parent_checkpoint_id chk_<20> | null          # latest COMPACTION at or before parent_turn_id
  parent_context       {revision, manifest_ref} # pins as of parent_turn_id
  child_session_id     ses_<20>                 # created in the same transaction
  created_by           actor (must own the parent session)
  created_at_utc_ms
  reason               text <= 2000 | null
```

Rules:
1. One branch row creates one child session. The child's revision 1 is a
   copy of the parent's pins at `parent_turn_id`. Pins are refs only, so
   this copies no content.
2. The child's first context plan carries the parent checkpoint as its
   CARRIED compaction block (same `compaction:<id>` ref). It also carries the
   parent's retained tail up to `parent_turn_id` as **parent turns**: read
   only, never edited, ordered before the child's own turns. Later child
   compactions may cover parent turns. Monotonic retention applies across the
   boundary.
3. The owner of the parent session is the only creator (same check as the
   session guard). A peer cannot branch someone else's session.
4. Branching is append-only. A branch is never deleted or moved. Closing a
   child session leaves the branch row in place.

## 3. Exposure inheritance across threads

The child **inherits** the parent's exposure up to `parent_turn_id`. This
inheritance cannot be waived: a fact the model saw in the parent can drive
the child's choices. Nothing is copied.

- Ledger read for a child session = its own rows ∪ the parent's rows with
  `delivered_at_utc_ms <=` the commit time of `parent_turn_id`, applied
  recursively up the chain. The read is bounded: depth ≤ 8, and the existing
  page limits apply.
- Every inherited row is projected with
  `inherited_from_branch: {branch_id, parent_session_id}`. This is a new
  optional field on `AiNativeExposure`, present only when the branch flag is
  on.
- Facts on rows written in a child session: `branch {ref: branch_id,
  absence: null}` instead of `NO_BRANCH_OBJECT`. The facts shape stays
  additive: `ref` widens from `null` to `brn_<20> | null`, and `absence`
  becomes `"NO_BRANCH_OBJECT" | null`, with exactly one of the two set.
- Evaluation units (`exposure_units`) union the chain. A unit reached only
  through the parent says so (`inherited_from_branch`). The policy is the
  most conservative over the union (`EXPOSURE_REQUIRES_REVIEW` wins).
- The holdout touch stays `EXPOSURE_REQUIRES_REVIEW` until a holdout-coverage
  reader exists (BR-31 rule). A branch never resets it.
- A branch is not a way to forget: no API removes an inherited row from a
  child's read.

## 4. Proposed contract (S10 text; superseded, as built by S11-B4)

```text
POST /api/v1/ai-native/sessions/{sessionId}/branches        aiNativeSessionBranchCreateV1
  body  {parent_turn_id, reason?, idempotency_key}
  201   {schema_version:"ai_native.branch.v1", branch, child_session: AiNativeSession}
  404   neutral (not the owner / unknown session or turn)
  409   BRANCH_PARENT_TURN_NOT_SETTLED   (the turn's task is not terminal)
  409   BRANCH_DEPTH_EXCEEDED            (depth > 8)
GET  /api/v1/ai-native/sessions/{sessionId}/branches         aiNativeSessionBranchListV1
  200   {items: AiNativeBranch[] (children of this session), parent: AiNativeBranch | null, etag}
tasks.control BRANCH
  = POST branches with parent_turn_id = the task's last settled AGENT turn
  -> applied:true, reason_code:null, plus an optional result field
     `branch_ref {branch_id, child_session_id}` (additive)
  -> unchanged BRANCH_NOT_AVAILABLE with the flag off
```

- Flag: a new sub-flag `FEATURE_AI_NATIVE_BRANCH` under
  `FEATURE_AI_NATIVE_CONTEXT_V1`. Both must be on. With either one off,
  routes return the typed 404, and the control answers as it does today,
  byte for byte. DX-292 forbids a new flag unless a brief names it, so the
  S11 brief has to name this one.
- Migration (next free number): `ai_native.branches` (append-only, target
  guard: parent and child share a workspace, the creator owns the parent,
  `parent_turn_id` belongs to the parent, depth ≤ 8, UNIQUE on
  `child_session_id`). Add `sessions.branch_id` as a nullable column, or keep
  it as a side table only. Side table preferred: it leaves the sessions table
  unchanged.
- SSE: the existing `snapshot.invalidated` with a new reason
  `BRANCH_CREATED` and `subject {kind BRANCH, id, parent_id}` on the parent
  session (DX-293).
- Context: the planner reads parent turns through the branch row inside the
  same unit. The compiler sees them as retained history with
  `origin:"PARENT"`. A new prompt layout version is not needed if parent
  turns reuse the history block shape. If they cannot, the new layout
  version is a context v1.1 decision.
- Packs / capsules: a capsule of a child session lists the branch and the
  inherited units. It never inlines parent text beyond what the child's own
  context carried.

## 5. Not in this proposal

- Merging a branch back into its parent. A merge would need a decision on
  whose exposure wins, and no use case asks for it.
- Branching from a draft or an experiment. Those already have their own
  lineage (`inherited_from.draft_id`, experiment plans).
- Any change to QuantBT runs, the bridge contract or research screens.

## 6. Open questions

1. Should a child session count against the same per-scope review attempt
   cap as its parent (`AI_NATIVE_REVIEW_MAX_ATTEMPTS_PER_SCOPE`)? Proposed:
   yes. The scope key gains the root session id.
2. Does usage v2 roll a child's cost up to the parent? Proposed: no. Each
   session reports its own usage, and actor totals already cover both.
3. FE (A-lane): what does 06 Next version show for the branch tree? Proposed:
   a single "branched from" line with a link. No tree view in V1.1.
