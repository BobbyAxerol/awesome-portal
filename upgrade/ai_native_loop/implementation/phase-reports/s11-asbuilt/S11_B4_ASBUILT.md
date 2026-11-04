# S11-B4 as-built · memory, research branches, capsules, causal cutoff, usage totals

Tree: private APFS clone of 5939a3a5 at `scratchpad/sb_s11_b4`. No installs, no listeners, no network, no git writes (read-only git only), no commits.
Scope guard: `python3 -I IMPL/scope_check.py --manifest IMPL/SCOPE_MANIFEST.yaml --diff scratchpad/b4work/scope/ns.txt --patch scratchpad/b4work/scope/patch.diff --root sb_s11_b4` → rows=46 failed=1 result=FAIL.
The one FAIL is `apps/control-api/src/config.ts` (`additive_wiring`, "wiring hunk not approved (need approval_ref from Q)"). The hunk adds 11 lines and deletes none: the two flags DX-302 names plus the retention key. It needs an approval_ref (Q-ACCESS below). Every other row is `editable`.
Whitespace: every A/M file ends with exactly one newline and has no trailing whitespace. No hex colours, `tabIndex` or `scrollIntoView` in new FE code.
OpenAPI: hand patch through `scratchpad/b4work/patch_openapi.py` (idempotent: run twice, same sha), then `../s7b1/tools/post_patch.py`. Result sha256-16 `1ce5e4725b60cf90`, +2131/−19 (histogram). The −19 are five appended descriptions, the `branch` facts property turned into an `anyOf`, and enum lines that gained a comma.
d.ts: regenerated locally with `npm run generate:ai-native-session` (offline) so the FE compiles: sha256-16 `eeb127fb2227ccbd`, +877/−9. The lead regenerates it at merge.

## Files (46: 9 A · 37 M · 0 D)

- control-api src (A): `branches/{branches.contract,branches.read,branches.service,branches.controller}.ts`, `context/cutoff.ts`.
- control-api src (M), mine:
  - `capsules/{capsules.contract,capsules.service,capsules.controller,capsules.memory-store,capsules.repository}.ts`;
  - `profile/exposure.service.ts`;
  - `context/context-planner.ts` (cutoff and scope parts);
  - `usage/{usage-v2.contract,usage-v2.service,usage.controller}.ts` (totals read only).
- control-api src (M), shared hunks marked `S11-B4`:
  - `session.contract.ts`: 3 reasons, 3 ActionIds after `profile_core.approve`, 10 error codes, the `facts.branch` union, `inherited_from_branch` on the exposure, and `cutoff` in the analysis error details;
  - `ids.ts`: `brn` / `esc` / `cim`;
  - `commands.ts`: 3 operation ids;
  - `session.store.ts`, `session.repository.ts`, `session.memory-store.ts`: optional branch / scope / workspace-usage statements;
  - `memory/memory.contract.ts`: error details;
  - `ai-native.module.ts`: 3 controllers, the service, the scope port and 2 guards;
  - `config.ts`.
- control-api src (M), marked hunks in files of other packages (refusal hook and job field only):
  - `analysis/analysis.service.ts`: `cutoffRuleApplies`, `assertCausalCutoff`, the optional scope port;
  - `analysis/analysis.tools.ts`: the read_bars check, the DENIED mapping, the summary note;
  - `analysis/analysis.controller.ts`: details;
  - `analysis/outbox.service.ts`: the job `cutoff_utc_ms` field.
- migration (A): `migrations/1723680000161_ai-native-branches-scopes-v1.sql`.
- control-api tests (A): `test/ai-native-s11-b4.spec.ts` (17 tests) and `test/ai-native-s11-b4.db.spec.ts` (4 tests; they skip without `TEST_DATABASE_URL`).
- control-api tests (M), all marked:
  - `test/ai-native-session.contract.spec.ts`: ActionIds, 9 operationIds, the branches contract in the export spread;
  - `test/ai-native-flag-off.spec.ts`: 22 flags, 23 boots, 3 gate chains, routes 81 → 81 + 9, per-flag counts;
  - `test/ai-native-upgrade.db.spec.ts`: regex `16[0-9]`, 3 tables, 1 function, 1 index on `capsule_exports`, 4 named constraints.
- contracts (M): `openapi/ai-native-session.openapi.json` (contiguous JSON hunks, see OpenAPI above), `generated/ai-native-session.d.ts` (local regen).
- frontend (A): `__tests__/s11B4.test.tsx` (5 tests).
- frontend (M):
  - `screens/NextVersion.tsx` (06);
  - `state/nextVersion.ts`;
  - `api/{aiNativeClient,queryKeys,types}.ts`;
  - shared hunks marked `S11-B4`: `api/aiNativeRefusal.ts` (10 codes classified, copy) and `state/axes.ts` (3 reason sentences);
  - tests: `__tests__/{axes,refusal}.test.ts` (counts, marked).

## Items

Failing-first evidence:
- `scratchpad/b4work/failfirst.sh` → `failfirst.txt` and `failfirst2.sh` → `failfirst2.txt`. Each run puts the pushed 5939a3a5 version of the item's existing files back, runs that item's tests, then restores the files (byte-checked; tree compared with a pre-run tarball, 0 differences).
- The branch service is reached statically through the module graph, so moving it aside makes the whole file fail to load (recorded in `failfirst.txt`). For BR-85 and the scope item, `failfirst2` reverts the store and its consumers instead.

| id | built | failing-first (reverted → restored) |
|---|---|---|
| BR-112 + F6-13 rule | `context/cutoff.ts`: `barAdmissible` (`t_open + interval ≤ cutoff`), `workerLabelCutoff` (cutoff − interval), `causalCutoffRefusal` facts, `effectiveScope`, port token, `AiNativeCutoffRefused` (409) | new module (absent at 5939a3a5) |
| BR-112 service / job / gateway | A causal (AUTHORING) task in a CAUSAL scope that asks for a bar window or a label cutoff past the binding cutoff is refused 409 `AI_NATIVE_ANALYSIS_CUTOFF_REFUSED` with `details.cutoff`, before the allowance (nothing is queued or charged): in `create`, `episodes` and the tool `market.read_bars` (DENIED `ToolRefusal`). Causal reads name the rule in their tool summaries. With CONTEXT_V1 the job carries `cutoff − interval` | 4 failed → 4 passed |
| BR-112 scope + context | `GET/POST sessions/{id}/evaluation-scope[/retrospective]`: CAUSAL by default; the switch is a gapless revision with a reason (CAS → `AI_NATIVE_SCOPE_REVISION_CONFLICT` + `current_scope_seq`; replay; `AI_NATIVE_SCOPE_NOT_SWITCHABLE`); exposure rows are kept; the affordance is published and re-checked. The plan of a causal or retrospective attempt records `evaluation_scope` | 2 failed → 2 passed |
| BR-85 | `POST/GET sessions/{id}/branches` behind `FEATURE_AI_NATIVE_BRANCHES` (+ CONTEXT_V1): starts from a settled turn only; pins as the task bound them, re-checked for the actor; parent immutable; replay / idempotency conflict; depth ≤ 8; lineage; children; a RETROSPECTIVE parent's scope is carried. The exposure page adds the parent's rows up to `parent_through_utc_ms` (`inherited_from_branch`) and never resets them; facts name the branch | 3 failed → 3 passed |
| BR-116 / F10-06 | `GET capsules/exports?session_id&cursor`: owner and scope only, 20 per page, keyset cursor, retention RETAINED / PAST_RETENTION / NO_POLICY, `capsules.import` affordance. `GET capsules/selection?session_id&alpha_id`: bounded by the server (32 / 9 / 4), truncated flags, retracted and unreadable refs counted only. 06 picker | 2 failed → 2 passed |
| BR-83 | `POST capsules/imports` + `GET capsules/imports/{id}` behind `FEATURE_AI_NATIVE_CAPSULE_IMPORT`: strict manifest schema (`field_path`), digest recomputed, every ref re-resolved for the importer (INVALID_REF / NOT_READABLE / RETRACTED / OTHER_WORKSPACE / LIMIT), stored as UNTRUSTED_REFERENCE_DATA with `instructions: NONE`, importer-only read. PROVIDER / EXTERNAL targets: typed `AI_NATIVE_CAPSULE_EGRESS_NOT_ALLOWED` naming the gate (provider flag off → the S7 refusal unchanged) | 3 failed → 3 passed |
| BR-101 | `GET usage/totals?workspace_id&from_utc_ms&scope`: ACTOR = own sessions; WORKSPACE only with the existing Portal ADMIN predicate, else own totals + `WORKSPACE_TOTALS_NOT_PERMITTED`; no new permission; the actor read is unchanged (shared summarize) | 1 failed → 1 passed |
| contract | zod ↔ openapi key for key for 17 components, 9 operations (CSRF on writes), enums, branch facts accept / refuse | 1 failed → 1 passed |
| FE 06 | Branch from the server affordance (dialog, reason, navigates to the child), "branched from" line, scope line + Switch to retrospective (reason required), server selection picker (decisions grouped), egress gate in the refusal, capsule history (older pages) + import in Details; absent reads keep the S10 text | 5 failed → 5 passed |

Fixes found by the failing tests: the selection scanned only limit+1 records per kind, so retracted or unreadable rows starved the page (31 of 32). It now scans 4× the limit per kind, and a full scan window also sets `truncated` (DX-S11-B4-9).

## Verification (Mac)

- control-api: `npm run build` exit 0; `npx tsc --noEmit -p tsconfig.build.json` exit 0; `npx vitest run test/ai-native`: files 39 passed | 19 skipped (58); tests 863 passed | 105 skipped | 1 todo (969).
- frontend:
  - `npx tsc -b`: 22 errors, 0 in ai-native. All 22 are the pre-existing `src/research` `DataDeclaration` casing errors (same 22 as `b2_tsc_fe.txt`).
  - vitest lane ×2, both runs the same: 33 files (1 failed | 32 passed), tests 552 passed | 1 failed (553).
  - The one failure is `r2Ledger.test.ts`, and only because of the 9 new routes below.
- contracts `npm test`: 77 files, 1147 tests passed.

## Migrations · flags · routes

- 161 `ai-native-branches-scopes-v1`:
  - tables: `branches` (`branches_lineage_shape_check`, `branches_child_unique`, `ai_native_branches_parent_idx`), `evaluation_scopes` (`evaluation_scopes_seq_unique`), `capsule_imports` (`capsule_imports_refs_shape_check`, `ai_native_capsule_imports_session_idx`);
  - index on the existing `capsule_exports`: `ai_native_capsule_exports_session_idx`;
  - guard `branch_scope_target_guard` (23514): same workspace / owner, parent turn, depth / root, gapless seq, own-branch inheritance, importer's session;
  - append-only (55000); runtime SELECT, INSERT.
- Flags (default off, appended to the flag-off spec): `FEATURE_AI_NATIVE_BRANCHES`, `FEATURE_AI_NATIVE_CAPSULE_IMPORT`. Config key `AI_NATIVE_CAPSULE_RETENTION_MS` (default 0 = NO_POLICY).
- Routes for the R2 ledger (lead appends):
  - `POST /api/v1/quantbt/ai-native/sessions/:sessionId/branches`
  - `GET /api/v1/quantbt/ai-native/sessions/:sessionId/branches`
  - `GET /api/v1/quantbt/ai-native/sessions/:sessionId/evaluation-scope`
  - `POST /api/v1/quantbt/ai-native/sessions/:sessionId/evaluation-scope/retrospective`
  - `GET /api/v1/quantbt/ai-native/capsules/exports`
  - `GET /api/v1/quantbt/ai-native/capsules/selection`
  - `POST /api/v1/quantbt/ai-native/capsules/imports`
  - `GET /api/v1/quantbt/ai-native/capsules/imports/:importId`
  - `GET /api/v1/quantbt/ai-native/usage/totals`

## Decisions

- DX-S11-B4-1: the branch is a Portal action of a person (`branches.create`). `tasks.control BRANCH` stays NOT_APPLIED, because `message.service.ts` is B2's.
- DX-S11-B4-2: the cutoff refusal and the evaluation scope ride `FEATURE_AI_NATIVE_CONTEXT_V1` (DX-302 allows only two new flags).
  - With every flag at its default the system is byte-identical.
  - With CONTEXT_V1 on, an AUTHORING read past a binding's cutoff is now refused. This is a behaviour change under an existing flag; the lead should confirm it.
- DX-S11-B4-3: the worker's label bound is `cutoff − interval`, sent through the job field `cutoff_utc_ms` under CONTEXT_V1. No worker code was changed (B3 owns it).
- DX-S11-B4-4: the scope travels as data, not as a rendered compiler block: recorded context facts (`evaluation_scope` in the attempt plan extras), refusal facts, the scope read, tool summaries and the job. `provider/materialize/render.ts` is not mine, so the materializer digest is unchanged.
- DX-S11-B4-5: BR-101's existing capability is the Portal role ADMIN (the cross-user predicate). The controller passes a boolean; no PortalUser reaches the service.
- DX-S11-B4-6: a capsule PROVIDER export always ends refused: the gate order is external, connection, rule, consent, then `PROVIDER_EXPORT_TRANSPORT_ABSENT`. No bridge operation exports a capsule.
- DX-S11-B4-7: inherited exposure is computed on read and never copied. The page ETag gains the lineage only when a chain exists, so root pages keep the S10 tag.
- DX-S11-B4-8: a branch of a RETROSPECTIVE parent writes an inherited RETROSPECTIVE revision. A switch back to CAUSAL is never offered (a new evaluation is a new session).
- DX-S11-B4-9: the selection scans 4× the limit per record kind (see Fixes).
- DX-S11-B4-10: import precedence is INVALID_REF → LIMIT → OTHER_WORKSPACE → NOT_READABLE → RETRACTED.
  - Unreadable wins over retracted, so a retraction is never disclosed to someone who cannot read the record.
  - WORKSPACE_DRAFT is always NOT_READABLE.
  - ALPHA_VERSION is kept with `body_digest: null` (not vouched for).
- DX-S11-B4-11: in the 06 picker, decisions are one group because S7's `include_decisions` adds every decision. Other refs can be unticked one by one; the picker never adds a ref.
- DX-S11-B4-12: retention is reported only, never enforced: past-retention capsules stay listed and nothing is deleted. 0 = NO_POLICY [SUY RA].
- DX-S11-B4-13: deviations from `BR-85_BRANCH_PROPOSAL.md`:
  - routes live under `/api/v1/quantbt/ai-native/sessions/{id}/branches`;
  - `parent_turn_id` is optional (default: the latest settled AGENT turn);
  - no SSE `BRANCH_CREATED` reason (the parent list revalidates by ETag);
  - the child gets the parent's pins and instruction pack, but no turn text and no compaction.

## Proposal block

**BR-117 · provider capsule export transport (P, owner Bobby).**
- Path: `provider/*` bridge consumer, which has no export operation.
- Expected: a PROVIDER capsule target is delivered to an admitted connection once its egress rule and consent allow it.
- Observed: `capsules.service.ts refuseEgress` stops at `PROVIDER_EXPORT_TRANSPORT_ABSENT` even when the rule is ALLOWED.
- Reproduction: `ai-native-s11-b4.spec.ts`, test "BR-83 egress", last gate.
- Minimum producer change: a bridge operation `exportCapsule(binding, manifest_ref, classes)` that returns a receipt id. The service would then call it in place of the last refusal.
- Safe behaviour now: refused with a typed gate, nothing leaves the workspace.

## Leftovers

- Q-ACCESS: approval_ref for the `config.ts` additive hunk (2 flags + 1 key, 0 deletions).
- T (lead):
  - R2 ledger rows for the 9 routes;
  - authoritative d.ts regeneration;
  - run `ai-native-s11-b4.db.spec.ts` and the updated upgrade DB spec on the server.
- F15-01 (T, B3): `apps/portal/backend/src/portal_api/ai_native/ai_native_analysis/episodes.py:71` admits a label when `forward_t <= cutoff`. The worker should apply `forward_t + interval <= cutoff` itself; outbox's `workerLabelCutoff` shift must be dropped in the same change.
- F15-02 (T, C1/C2): render the evaluation scope as a context block in the compiler / materializer, so the model reads the rule before its first tool call.
- F15-03 (T, C1): a branch child should receive the parent's compaction summary (`parent_checkpoint_id` is recorded, not delivered).
- F15-04 (Q, B2): map `tasks.control BRANCH` to `branches.create`, or keep it NOT_APPLIED.
- F15-05 (T): SSE invalidation of the parent's branch list when a child is created.
- Q (Bobby): the retention window value (0 today = NO_POLICY).

## Discrepancies

- F6-13 is listed as "DONE in code", but the Python worker compares the forward bar's OPEN time with the cutoff (`episodes.py:71`, also used in `event_study.py:72`). The TypeScript engine applies `t_open + interval ≤ cutoff`. The job bound now makes the two agree; the code itself is left to F15-01.
- The brief says scope "through context and summaries". Summaries carry it (tool summaries, refusal facts), but the prompt render does not (DX-S11-B4-4 / F15-02).
- The capsule list path is `GET capsules/exports?session_id` (beside the existing POST), not `GET capsules`, to keep one resource.

## Lead audit (2026-10-25)
- Accepted. `config.ts` hunk (2 flags + `AI_NATIVE_CAPSULE_RETENTION_MS`, 11 added, 0 deleted) is covered by the existing FEATURE_FLAG approval (`BOBBY-2026-10-19-DELEGATION`); the server range guard shows it PASS "approved wiring". No new approval needed.
- Merged into `../sandbox3` last of wave 1: openapi by JSON three-way merge (ActionId description joined, enum reordered to the zod order), 11 conflicts resolved by the lead; B2's enum-position test widened for the B4 trio; ledger + 9 rows (347). Server DB lane PASS after lead fixes in other packages' specs.
- Follow-ups F15-01…05 assigned in wave 2 (C1, C2); retention window value stays Q.
