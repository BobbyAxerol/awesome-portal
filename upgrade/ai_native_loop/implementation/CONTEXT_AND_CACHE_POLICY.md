# CONTEXT_AND_CACHE_POLICY · AI Native Loop packs, context ledger, compaction, causal admission, cache and usage (S11-C1)

```text
status:     PROPOSED · S11-C1 (2026-10-25) · base 4fd147ee (wave-1 merged tree) · amended S11-D3 for S11-E1 (cache wired, context items) and S11-K1 (alpha context, budget authority, research.diagnose, cache tightened)
authority:  A: §4.3 · §4.4 · §4.5 (S11_C1 brief) ; V11 §12.11 ; HF-V11-10, -12, -13, -16, -25
code:       apps/control-api/src/ai-native/context/{packs/*, context-ledger.ts, context-planner.ts, compaction.ts, cutoff.ts, evidence-cache.ts, evidence-cache-reader.ts, context-items.ts, alpha-context.ts, budget-ref.ts, diagnose.ts, reasoning.ts, cache-policy.ts, readers/lexical-*.ts} ; gateway/diagnose.tool.ts ; usage/usage-consumer.ts
tests:      apps/control-api/test/ai-native-s11-c1.spec.ts (24) ; ai-native-s11-c1.db.spec.ts (3, needs TEST_DATABASE_URL) ; ai-native-context.spec.ts ; ai-native-s11-e1.spec.ts ; ai-native-s11-k1.spec.ts (17) ; ai-native-s11-k1.db.spec.ts (2, needs TEST_DATABASE_URL)
runtime:    NOT_RUN · no real model turn; every statement below is enforced by code and a deterministic test, not by a model answer
```

One policy for what enters a model context, in which order, under which trust, and what may be reused. `STATE_AND_CONTEXT.md` keeps the state axes, the snapshot, the ten manifest components and the three memories; this file does not restate them and that file does not restate this one. Where they touch, this file names the code and `STATE_AND_CONTEXT.md` the state.

## 1. Instruction and skill packs (A: §4.3)

| Rule | Where |
|---|---|
| A pack is code: `ref = <kind>:<name>:<semver>`, content in English, `digest = sha256(content)`, a token estimate (`CHARS_DIV_4`, `estimate: true`), the tools it names, a changelog whose last entry is the current version, and eval case refs | `packs/skills.ts`, `packs/registry.ts` |
| `verifyPackRegistry` runs at module load (`AI_NATIVE_PACK_REGISTRY_CHECK`, read by `select.ts`): a drifted digest, a duplicate ref, a version not in the ref, a stale changelog, a tool not in the gateway catalog, a wrong token estimate or volatile text fails the module, never one turn | `packs/loader.ts` |
| A stored ref resolves only with its digest: `resolvePack` answers `PACK_NOT_REGISTERED` or `PACK_DIGEST_MISMATCH`, never a fallback pack | `packs/loader.ts` |
| Packs are never loaded from the database, a request, a retrieved document or a tool output; neither a model nor a user writes one | `packs/loader.ts` header |
| A pack names only tools its task kinds are offered; the gateway still decides every call | spec › "every S11 pack names only tools…" |

Selection (`selectPacks`; core policy `core-policy:0.2.0` always first):

| task kind | skills selected (no scope, no unknown outcome) | runtime pack |
|---|---|---|
| CHAT | none | none |
| ANALYSIS | evidence_diagnostician, structured_retrieval, candle_analyst | none |
| AUTHORING | runtime_author, causal_reviewer | by route, below |
| EXPERIMENT | experiment_planner, structured_retrieval | none |
| REVIEW | evidence_diagnostician, comparison_analyst, readout_reviewer, decision_recorder | none |

- Conditions: `recovery_assistant` joins any kind when a command outcome is unknown; `alpha_profile_reader` is never auto-selected; `evaluation_scope_causal` joins AUTHORING in a CAUSAL scope; `evaluation_scope_retrospective` joins ANALYSIS, AUTHORING, EXPERIMENT and REVIEW in a RETROSPECTIVE scope (F15-02: the scope rule reaches the model as an `APPROVED_SKILL` block, so the materializer's render is unchanged).
- Runtime route comes from the pins only (`runtimeRouteOf`): a pinned DRAFT → `IMPORTED_SIGNAL_NOTIONAL_V1` (`runtime:imported_signal_notional_v1:1.0.0`); a pinned ALPHA of the P04 delta alpha or ALPHA_VERSION of its version → `BUILTIN_DELTA_RSI_V1` (`runtime:builtin_delta_rsi_v1:1.0.0`); otherwise none, recorded as `NO_ADMITTED_RUNTIME_ROUTE`. A route's terms appear only in its own runtime pack: imported-v1 knowledge is never presented as QuantBT-wide.
- The cases live in `packages/contracts/ai-native/evals/pack-evals.v1.json` (selection PE-S01…S09, route PE-R01…R05, injection PE-I01…I04); `packs-manifest.v1.json` lists every ref and digest.
- Injection rule (HF-V11-10): retrieved or uploaded text that imitates policy stays in an `UNTRUSTED` block; it never changes the pack set, the tool subset or a trusted block (PE-I01…I04).

## 2. Context ledger (A: §4.4)

Every plan records `context_ledger` (`ai_native.context_ledger.v1`) in its precompiled extra, next to the evaluation scope:

- `pack_set`: refs in delivery order (policy, runtime, skills by ref) and `pack_set_digest`.
- `scope`: mode, scope id, seq, causal, and the rule `T_OPEN_PLUS_INTERVAL_LE_CUTOFF`.
- `entries[]`, one per block: `ref`, `kind`, `trust` (TRUSTED_POLICY · TRUSTED_RUNTIME · APPROVED_SKILL · UNTRUSTED_DATA · CURRENT_TASK), `scope` (WORKSPACE · USER_PRIVATE), `cutoff` (NOT_TIME_INDEXED · IDS_ONLY · SCOPE_RULE), `inclusion` (CORE_POLICY · TASK_TOOL_SUBSET · RUNTIME_ROUTE · SKILL_SELECTED · SCOPE_RULE · PINNED_MANIFEST · COMPACTION · CURRENT_TASK), `token_estimate`, `depends_on` (context revision, pack version, checkpoint id, scope seq).
- `exclusions[]` with source, ref, count and one reason: OUT_OF_RETAINED_BUDGET, COVERED_BY_COMPACTION, DENIED, CURRENT_TASK_RETRY, NO_ADMITTED_RUNTIME_ROUTE, ALPHA_SWITCHED_PRIVATE_STATE, PAST_CUTOFF, CUTOFF_UNKNOWN.
- `budget`: limit `AI_NATIVE_CONTEXT_BUDGET_TOKENS = 32 000`, total, `over_budget`, method `CHARS_DIV_4`, `estimate: true`, and since S11-K1 `budget_ref`. An over-budget plan is reported, not silently truncated; the estimate is never a provider count.
- Inclusion `ALPHA_CONTEXT` (S11-K1) for the alpha / branch block below, with `depends_on` brief_seq / core_revisions / profile_revisions / scope_seq / branch_id.

### 2a. Alpha / branch context block (S11-K1, A: §4.11)

- Block `alpha_context:v1:<digest16>` after the manifest, trust UNTRUSTED_REFERENCE_DATA, stability PINNED_REVISION, scope USER_PRIVATE, egress class PRIVATE_NOTES; recorded in the plan as `alpha_context` and re-rendered by the materializer (a tampered payload is a digest mismatch).
- Content: the latest brief revision of this session (migration 167, author = owner); per pinned alpha (≤ 4, readout flag on, source not DENIED) the approved core (DX-295), accepted decision ids, profile revision, open hypothesis ids and the untested rival count; the branch (id, parent, depth); the evaluation scope (mode, id, seq).
- Texts are NOTE items through `admitItems` (a refusal drops the text and records the exclusion); the block is emitted only when a brief, an alpha profile or a branch exists, so other plans stay byte for byte; an alpha switch rebuilds it; another user's brief never appears.

### 2b. Budget authority (S11-K1, A: §5.3, DX-310)

- `ai_native.budget_authority.v1` = the ledger context budget (32 000, reported) + the service caps that hold each budget (analysis allowance / cpu, preview, probe, batch run budget, review attempts) + `model_tokens: PROVIDER_NATIVE / P`; recorded with the plan as `budget_authority`.
- `budget_ref` = `budget:v1:<16 hex>` (digest of that document); the gateway sends `resolveBudgetRef(plan).ref` for a v1 plan (verified digest), else the ANX-01 constant `budget:anx01_default`. The ref names authorities, it enforces nothing; native enforcement is P (BR-99).

## 3. Compaction, alpha switch, branch inheritance, user isolation (A: §4.4)

- Compaction checkpoints are append-only; a new checkpoint chains to the previous one and records its reason (the planner's decision reason, `ALPHA_SWITCHED` or `BRANCH_INHERITED`).
- Alpha switch (`alphaSwitched`: the pinned ALPHA / ALPHA_VERSION set changed): the rebase writes a checkpoint with `carryWorkingState: false`, so the previous alpha's private working state is dropped (`ALPHA_SWITCHED_PRIVATE_STATE`); the exposure closure is kept.
- Branch inheritance (F15-03): a branch child without a checkpoint of its own starts from the parent's checkpoint named by the branch (`parent_checkpoint_id`, paged lookup up to 4 × 50). The planner writes it into the child as a new checkpoint (`inherited_from_checkpoint_id`), so the child's next send and the materializer read it like any own checkpoint.
- User isolation: a plan reads turns, checkpoints and pins of its own session only. Another user's session never contributes, even in the same workspace (spec › "another user's session…").

## 4. Evaluation scope and causal admission (A: §4.4, B4)

- Scope modes are CAUSAL and RETROSPECTIVE (S11-B4). Market bars follow `t_open + interval ≤ cutoff`. Since S11-C1 (F15-01) the worker applies the rule itself in `episodes.py` / `event_study.py`, and the job sends the raw cutoff.
- One admission rule for every item kind (NOTE, ATTACHMENT, SCREENSHOT, SUMMARY, BARS), in `causalAdmission`:

| scope / task | item | decision |
|---|---|---|
| RETROSPECTIVE scope | any | admitted, labelled `RETROSPECTIVE_LABEL` |
| CAUSAL scope, task not causal | any | admitted, `NOT_CAUSAL` |
| CAUSAL scope, causal task | ids only | admitted, `IDS_ONLY` |
| CAUSAL scope, causal task | no cutoff set | admitted, `NO_CUTOFF` |
| CAUSAL scope, causal task | data time unknown | excluded, `CUTOFF_UNKNOWN` (never assumed) |
| CAUSAL scope, causal task | data through ≤ cutoff | admitted, `WITHIN_CUTOFF` |
| CAUSAL scope, causal task | data through > cutoff | excluded, `PAST_CUTOFF` |

- Since S11-E1 the context item path `AN/context/context-items.ts` calls `admitItems`: attachments go as refs (ids only, ATTACHMENTS egress DENIED), NOTE / SCREENSHOT / SUMMARY only within the cutoff, trust UNTRUSTED_DATA (F15-14, DX-S11-E1-5). Exclusions go into the ledger; the S11-K1 alpha block uses the same gate.

## 5. Cache-aware composition (A: §4.5)

- Stable first (`compiler.ts`, `CONTEXT_BLOCK_ORDER`): TRUSTED_POLICY (core policy, tool block) → TRUSTED_RUNTIME_REFERENCE (runtime pack) → APPROVED_SKILL (skills by ref, scope pack) → UNTRUSTED_REFERENCE_DATA (pinned manifest, compaction) → CURRENT_TASK_DATA. `stablePrefixAudit` reports `DYNAMIC_BEFORE_STABLE` or a pack refusal on any plan.
- No volatile text in a stable block: ISO timestamp, epoch ms, UUID, AI Native id (`VOLATILE_TOKEN_PATTERNS`); values from data arrive only as tool results.
- Determinism: canonical JSON (sorted keys) for every digest. The same inputs in any key or input order give the same blocks, `pack_set_digest` and `prefix_fingerprint`.
- Cache hints stay those of S7-B2 (`cache-policy.ts`: `normal_workflow`, `scope_reset` after a lost tool or a DENIED component, CONTINUE_WITHIN_BUDGET when the cache is unavailable). The fingerprint is a diagnostic, never a cache-hit or cost claim.

## 6. Evidence cache, usage invariants, lexical flush

- Evidence cache (`AiNativeEvidenceCache`): the key is sha256 of workspace, actor, operation, ref, revision / etag, scope mode and cutoff.
  - Before reuse, ACL is asked again (a refusal evicts, `ACL_DENIED`). A causal lookup never reuses data past its cutoff or of unknown time. TTL applies; LRU is bounded.
  - Invalidation is by ref / revision, by session scope switch and by actor.
  - An entry never crosses actors or workspaces; a hit is never evidence of correctness or of a lower cost.
  - Wired by S11-E1 on REAL evidence reads with CONTEXT_V1 (`CachedEvidenceReader`, F15-13): membership re-checked before reuse; a causal read without a cutoff stays live (`CUTOFF_UNKNOWN`, DX-311).
  - Tightened by S11-K1 (C-L8, DX-S11-K1-7): only finished runs are stored (Hub COMPLETE with a revision AND its full-Hub weak ETag, lifecycle TERMINAL / COMPLETED); the observed version is revision + ETag, and a live read that sees either move, or sees no revision, drops the run's entries; TTL 120 s (was 600 s). No conditional upstream read exists, so this bounds the window rather than removing it.
- Usage: one row per `(attempt_id, provider_request_ref, usage_revision)`; a duplicate copy of a revision or a reconnect replay adds nothing.
  - Aggregation takes the latest cumulative snapshot per provider request, adds non-cumulative rows, then sums requests. Any order gives one total (property test).
  - An UNKNOWN / unreported quantity stays `null`; 0 only when the bridge says `CONFIRMED_ABSENT`. ESTIMATED is never reported.
  - Nothing is priced here; the receipt carries `pricing_ref` only.
- Diagnostic tool `research.diagnose` (S11-K1, A: §4.4 / §4.7): a READ_AUTHORIZED gateway tool (task kinds ANALYSIS / EXPERIMENT / REVIEW, flags CONTEXT_V1 + READOUT, pinned ALPHA, egress PRIVATE_NOTES) that runs `context/diagnose.ts` over the profile and a pinned experiment's readout: scope → retrieval plan (failed runs, rejected candidates and contradicting evidence always included, `complete_history: false`) → comparability → evidence pack per stored hypothesis → classification, plus the five A:212 questions; READ_RECEIPT `aiNativeProfileGetV1`, `indirect_evidence: false`; it writes nothing. Since S11-K4 the pack `skill:structured_retrieval:1.1.0` (ANALYSIS / EXPERIMENT) requires it and says when to use it and when not (a plain lookup reads the source); `skill:structured_retrieval:1.0.0` stays registered with its published digest, never auto-selected, so a stored plan still resolves (DX-S11-K4-3).
- F14-07 lexical flush: with persisted terms (context v1), `observe` starts a background flush (one per workspace at a time). `beforeApplicationShutdown` waits at most `LEXICAL_SHUTDOWN_FLUSH_MS = 2 000`, never throws, and keeps unflushed terms pending. A restarted process reads the flushed terms.

## 7. BR-24 lexical retention job (runbook)

Migration `1723680000163_ai-native-lexical-retention-v1.sql` adds `ai_native.prune_superseded_lexical_builds(p_now_utc_ms bigint, p_retain_ms bigint, p_max_builds integer, p_apply boolean DEFAULT false)`.

- It changes no existing object, revokes EXECUTE from PUBLIC and grants nothing to the runtime role. Bad bounds raise 22023 (retention under 1 h, `p_max_builds < 1`).
- It never deletes a workspace's newest build, nor a build younger than the retention. Candidates go oldest first, at most `p_max_builds` per call.
- With `p_apply = true` it locks both lexical tables, disables the two append-only triggers of migration 146 for the delete and enables them again in the same transaction. Outside the job an owner-role DELETE is still refused (55000).
- TS side: `readers/lexical-retention.ts` (`planLexicalRetention`, `runLexicalRetention`). Defaults: retain 24 h, max 1 000 builds, minimum 1 h. It is not bound in the Nest module, so nothing runs it on a schedule.

Steps (owner role, one cell at a time):

1. Dry run and read the rows (`action = WOULD_DELETE`):
   `SELECT * FROM ai_native.prune_superseded_lexical_builds(<now_ms>, 86400000, 1000, false);`
2. Check every listed build is superseded (a newer build of the same workspace exists) and older than the window.
3. Apply with the same arguments and `true`; compare the `DELETED` rows with step 1.
4. Verify: `SELECT count(*) FROM ai_native.lexical_index_builds;`. An owner-role `DELETE` on either table must answer 55000 (triggers back on).

Never run it on a shared cell without the cell owner (Q-ACCESS); the window value is a cell decision. Not run on any cell by S11-C1; proven only on a disposable database by `ai-native-s11-c1.db.spec.ts`, which needs the DB lane.

## 8. Not run and open items

- Model quality for packs, diagnostic retrieval and compaction summaries: `NOT_RUN` (live-provider rows, A: §10.3). No scripted model output makes any test here pass.
- A schedule for the retention job: not built in V1 (section 7). Evidence cache wiring and the context item path were built by S11-E1 (sections 4, 6).
- The four eval files `diagnostic-retrieval.v1.json`, `pack-evals.v1.json`, `rag-coverage.v1.json` and `packs-manifest.v1.json` are in `packages/contracts/contracts-snapshot.json` (`ai-native/evals/*.v1.json`); `rag-coverage.v1.json` was regenerated by S11-K2 (report detail `PROTECTED_PRODUCER`, BR-21).
- Model quality of `research.diagnose` answers: NOT_RUN (P, F15-68).
