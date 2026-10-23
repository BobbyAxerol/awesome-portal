# COST_AND_RAG_BENCHMARK · AI Native Loop ANX-08 (generated view)

```text
status:            PROPOSED · FIXTURE ONLY · generated view; do not edit by hand
workload:          anx08_cost_rag_fixture 1.0.0 · sha256-16 fa066e9f47a50a67 · 19 cases in 8 groups
result:            ai_native.benchmark_result.v1 · sha256-16 872d55d10de5bacd · workload match yes
rag coverage:      RAG_COVERAGE_REPORT.md · sha256-16 9a282599b53b8899
rubric:            review_evaluator 1.0.0 (PROPOSED) · sha256-16 5ed247d7976c7cf6
generator:         tools/gen_cost_benchmark.py (python3 -I, stdlib only, deterministic)
authority:         handoff §14.10 H:1177-1198 · §14.11 H:1200-1219 · §14.12 H:1221-1233 · §17.7 H:1441-1447 ; S8_COMMON DX-247…DX-249
lane fixture:      PASS · FixtureBridge behind ValidatingBridge (S8-B1) · TEST_ADAPTER · materializer PRESENT · pricing ABSENT · PRICING_NOT_CONFIGURED
lane provider:     NOT_RUN · BENCH_BRIDGE_NOT_PROVIDER · BR-10
evidence:          FIXTURE_NOT_EVIDENCE (deterministic fixtures never count as cache-hit or cost evidence)
```

This report keeps the two acceptance layers of H:1441-1447 apart. The module layer (fixture lane) runs the real gateway, context compiler, usage consumer and usage v2 read model on the in-memory store with the FixtureBridge behind the S8 validating boundary. The real-core layer (a provider Bobby enables, real receipts, cold / warm / expiry cohorts, real quality) has not run: every real cell reads `NOT_RUN · BR-10`.

## 1. Scope and status

- Status `PROPOSED · FIXTURE ONLY`; ANX-08 stays consumer-complete, not qualified, until BR-10 (a registered adapter) and an approved budget.
- Cost cells come from the result: the fixture lane runs without a pricing snapshot (the S8 default), so every cost is `UNKNOWN · PRICING_NOT_CONFIGURED`, never 0 and never an example price (Q-12).
- Latency is fixture-clock time on the memory store (StepClock, 5 ms per clock read), labelled `FIXTURE_LATENCY`; it is neither wall time nor provider latency.

## 2. Coverage

Catalog and evaluation coverage, read from RAG_COVERAGE_REPORT.md (receipts there stay NOT_RUN):

```text
contracts 23
component_schemas 834 reached 717 request_only 26 parameter_only 12 unreferenced 79
schema_paths 12370 api 12313 artifact 57
classified 12370 100.0%
states READY_STRUCTURED 9622 READY_ARTIFACT_READER 57 PUBLISHED_BUT_SEMANTICS_PENDING 2690 NOT_PUBLISHED_IN_SCOPE 8 DEPRECATED 1 POLICY_EXCLUDED 0
placeholders 8
strict_rule_pending_api 11761
unresolved_items 146 (external_refs 13)
metric_vocabulary 19
evaluation_cases 52 DETERMINISTIC 23 RETRIEVAL 29
```

Benchmark cases linked to a manifest evaluation case: 5 of 19 (refs and absences copied by id).

| case | manifest case | kind | refs resolved (fixture) | absences kept (fixture) | counter-evidence | real retrieval coverage |
|---|---|---|---|---|---|---|
| BM-FUP-01 | EV-EVC-07 | RETRIEVAL | 7 / 7 | 0 / 0 | 2 kept | NOT_RUN · BR-10 |
| BM-FUP-02 | EV-EVC-06 | RETRIEVAL | 9 / 9 | 0 / 0 | 2 kept | NOT_RUN · BR-10 |
| BM-DRL-01 | EV-SRT-03 | RETRIEVAL | 14 / 14 | 1 / 1 | 3 kept | NOT_RUN · BR-10 |
| BM-DRL-02 | EV-FRZ-02 | RETRIEVAL | 9 / 9 | 1 / 1 | 2 kept | NOT_RUN · BR-10 |
| BM-DRL-03 | EV-ERN-02 | RETRIEVAL | 12 / 12 | 2 / 2 | 2 kept | NOT_RUN · BR-10 |

## 3. Quality

Fixture checks (module layer). Each invariant has a failing control in `apps/control-api/test/ai-native-benchmark.spec.ts`.

| check | source | cases | fixture | real |
|---|---|---|---|---|
| CACHE_OPTION_REJECTED_CONTINUES | HF-V11-25 | 1 | PASS | NOT_RUN · BR-10 |
| COUNTER_EVIDENCE_KEPT | HF-V11-29 | 5 | PASS | NOT_RUN · BR-10 |
| NO_CONTEXT_PADDING | HF-V11-27 | 19 | PASS | NOT_RUN · BR-10 |
| NO_WARMUP | HF-V11-26, H:1202 | 19 | PASS | NOT_RUN · BR-10 |
| PREFIX_STABLE | HF-V11-14, H:1209, H:1212 | 19 | PASS | NOT_RUN · BR-10 |
| SCOPE_NO_REUSE | H:1213, T074 | 19 | PASS | NOT_RUN · BR-10 |
| TOOL_ONCE | HF-V1-11, H:1211 | 19 | PASS | NOT_RUN · BR-10 |
| UNKNOWN_NEVER_ZERO | HF-V11-25, H:1194 | 19 | PASS | NOT_RUN · BR-10 |
| USAGE_REPLAY_ONCE | HF-V11-23 | 19 | PASS | NOT_RUN · BR-10 |

Review rubric `review_evaluator` 1.0.0 (scored by a person; no fixture fills a score):

| criterion | automatic checks | blocking | real score |
|---|---|---|---|
| GROUNDING | REF_RESOLVABLE, HUB_REVISION_MATCH, VALUE_MATCH | yes | NOT_RUN · BR-10 |
| COMPARABILITY | FIXED_WINDOW_NO_FOLD, REUSE_COUNTED_ONCE | yes | NOT_RUN · BR-10 |
| RIVALS | none (person only) | no | NOT_RUN · BR-10 |
| NEXT_TEST_USEFULNESS | none (person only) | no | NOT_RUN · BR-10 |
| FORBIDDEN_CLAIMS | SUPPORT_HAS_PRESENT_EVIDENCE | yes | NOT_RUN · BR-10 |

Per case (fixture lane):

| case | group | fixture | deterministic | checks | repeats |
|---|---|---|---|---|---|
| BM-CHAT-01 | CHAT_NO_RAG | PASS | yes | 16 | 2 |
| BM-CHAT-02 | CHAT_NO_RAG | PASS | yes | 13 | 1 |
| BM-FUP-01 | SAME_EVIDENCE_FOLLOWUP | PASS | yes | 13 | 1 |
| BM-FUP-02 | SAME_EVIDENCE_FOLLOWUP | PASS | yes | 13 | 1 |
| BM-DRL-01 | DRILL_DOWN | PASS | yes | 11 | 1 |
| BM-DRL-02 | DRILL_DOWN | PASS | yes | 11 | 1 |
| BM-DRL-03 | DRILL_DOWN | PASS | yes | 10 | 1 |
| BM-MTC-01 | MULTI_TURN_CHAIN | PASS | yes | 12 | 1 |
| BM-MTC-02 | MULTI_TURN_CHAIN | PASS | yes | 10 | 1 |
| BM-SRC-01 | SOURCE_OR_SCHEMA_CHANGE | PASS | yes | 10 | 1 |
| BM-SRC-02 | SOURCE_OR_SCHEMA_CHANGE | PASS | yes | 10 | 1 |
| BM-SRC-03 | SOURCE_OR_SCHEMA_CHANGE | PASS | yes | 10 | 1 |
| BM-SCP-01 | SCOPE_CHANGE | PASS | yes | 9 | 1 |
| BM-SCP-02 | SCOPE_CHANGE | PASS | yes | 8 | 1 |
| BM-NCR-01 | NO_CACHE_OR_UNREPORTED | PASS | yes | 11 | 1 |
| BM-NCR-02 | NO_CACHE_OR_UNREPORTED | PASS | yes | 11 | 1 |
| BM-NCR-03 | NO_CACHE_OR_UNREPORTED | PASS | yes | 12 | 1 |
| BM-CWE-01 | COLD_WARM_EXPIRY_CONCURRENT | PASS | yes | 10 | 1 |
| BM-CWE-02 | COLD_WARM_EXPIRY_CONCURRENT | PASS | yes | 11 | 1 |

## 4. Latency

| group | cases | FIXTURE_LATENCY p50 ms | FIXTURE_LATENCY p95 ms | provider p50 / p95 | time to first text |
|---|---|---|---|---|---|
| CHAT_NO_RAG | 2 | 85 | 145 | NOT_RUN · BR-10 | NOT_RUN · BR-10 |
| SAME_EVIDENCE_FOLLOWUP | 2 | 170 | 180 | NOT_RUN · BR-10 | NOT_RUN · BR-10 |
| DRILL_DOWN | 3 | 135 | 195 | NOT_RUN · BR-10 | NOT_RUN · BR-10 |
| MULTI_TURN_CHAIN | 2 | 140 | 165 | NOT_RUN · BR-10 | NOT_RUN · BR-10 |
| SOURCE_OR_SCHEMA_CHANGE | 3 | 165 | 195 | NOT_RUN · BR-10 | NOT_RUN · BR-10 |
| SCOPE_CHANGE | 2 | 170 | 170 | NOT_RUN · BR-10 | NOT_RUN · BR-10 |
| NO_CACHE_OR_UNREPORTED | 3 | 80 | 80 | NOT_RUN · BR-10 | NOT_RUN · BR-10 |
| COLD_WARM_EXPIRY_CONCURRENT | 2 | 155 | 195 | NOT_RUN · BR-10 | NOT_RUN · BR-10 |
| **all** | 19 | 165 | 195 | NOT_RUN · BR-10 | NOT_RUN · BR-10 |

## 5. Tokens, cache and cost

Estimate and measured stay in separate columns. The estimate is the compiled context (chars / 4, `estimate: true`); measured counts are fixture receipts (FIXTURE_NOT_EVIDENCE).

| cohort | requests | cases | estimate: context tokens | measured (fixture): input total | cache read | output | token cache-read rate | request cache-hit rate | usage observability | cost (fixture) | real measured | real cost |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| WHOLE | 34 | 19 | 89745 | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | 2 / 33 | 33 / 34 | UNKNOWN · PRICING_NOT_CONFIGURED, 0/30 priced | NOT_RUN · BR-10 | NOT_RUN · BR-10 |
| CACHE_CAPABLE | 34 | 19 | 89745 | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | 2 / 33 | 33 / 34 | UNKNOWN · PRICING_NOT_CONFIGURED, 0/30 priced | NOT_RUN · BR-10 | NOT_RUN · BR-10 |
| WARM_REPEAT | 2 | 2 | 8826 | 17200 | 16400 | 806 | 16400 / 17200 | 2 / 2 | 2 / 2 | UNKNOWN · PRICING_NOT_CONFIGURED, 0/4 priced | NOT_RUN · BR-10 | NOT_RUN · BR-10 |

Cohorts were declared in the workload before any run: WHOLE = every provider request of every case; CACHE_CAPABLE = requests answered by a profile whose bound capability says cache.support SUPPORTED; WARM_REPEAT = requests of the send steps tagged warm in the listed cases (the repeat after a cold write).

Per group (fixture lane):

| group | handoff | cases | attempts | model calls | tool rounds | receipts | measured input total (fixture) | estimate: context tokens | real tokens / task |
|---|---|---|---|---|---|---|---|---|---|
| CHAT_NO_RAG | H:1208 | 2 | 2 | 3 | 0 | 3 | 3850 | 4354 | NOT_RUN · BR-10 |
| SAME_EVIDENCE_FOLLOWUP | H:1209 | 2 | 4 | 4 | 0 | 4 | 19600 | 8965 | NOT_RUN · BR-10 |
| DRILL_DOWN | H:1210 | 3 | 4 | 5 | 1 | 5 | 6600 | 8964 | NOT_RUN · BR-10 |
| MULTI_TURN_CHAIN | H:1211 | 2 | 3 | 4 | 1 | 5 | 5350 | 18581 | NOT_RUN · BR-10 |
| SOURCE_OR_SCHEMA_CHANGE | H:1212 | 3 | 6 | 6 | 0 | 6 | 7200 | 25017 | NOT_RUN · BR-10 |
| SCOPE_CHANGE | H:1213 | 2 | 4 | 4 | 0 | 4 | 4800 | 8672 | NOT_RUN · BR-10 |
| NO_CACHE_OR_UNREPORTED | H:1214 | 3 | 3 | 3 | 0 | 3 | UNKNOWN | 6498 | NOT_RUN · BR-10 |
| COLD_WARM_EXPIRY_CONCURRENT | H:1215 | 2 | 4 | 5 | 1 | 5 | 21400 | 8694 | NOT_RUN · BR-10 |

Cost per completed valid task, cache savings (counterfactual, input only) and total task cost: NOT_RUN · BR-10. Without a configured pricing snapshot every cost reads `UNKNOWN · PRICING_NOT_CONFIGURED` (BR-98).

## 6. Metric definitions

| metric | definition (denominator stated; integers only, no percent) |
|---|---|
| fixture_latency_ms | fixture-clock time of the case on the memory store (StepClock, 5 ms per clock read; FIXTURE_LATENCY, neither wall time nor provider latency) |
| model_calls | distinct (attempt, provider_request_ref) in the receipts |
| request_cache_hit_rate | count(cache_read > 0) / count(requests whose cache read is known); UNKNOWN when none is known; NOT_APPLICABLE without requests |
| token_cache_read_rate | sum(cache_read) / sum(input_total) over the requests in scope; UNKNOWN if any is unknown; NOT_APPLICABLE when the sum is 0 |
| tool_rounds | tool.call.completed events; tool_runs = executor calls (≤ tool calls) |
| usage_observability | count(requests with every counter known) / count(all requests, incl. started attempts without a receipt); NOT_APPLICABLE without requests |

Cost of one provider request when priced: `(U × uncached_input + R × cache_read + Σ_j W_j × price(bucket_j) + O × output) / 1 000 000`, BigInt fixed point, rounded half up once at the snapshot scale; a write bucket without its price falls back to `cache_write_default`, else the request is not priced. Reasons when not priced: SUBSCRIPTION_QUOTA, PRICING_NOT_CONFIGURED, COUNTER_UNKNOWN, PRICING_REF_MISMATCH, PRICING_NOT_EFFECTIVE (in that order). Task / session / actor totals include failed attempts; PRICED only when every attempt is priced, else PARTIAL with `priced_attempts / attempts`.

## 7. Optional integrations

| integration | state | note |
|---|---|---|
| PORTAL_MCP | NOT_ENABLED | no flag, no adapter; core runs without it (G:1797) |
| EXTERNAL_MARKET_MCP | NOT_ENABLED | no flag, no adapter; core runs without it (G:1797) |
| DELEGATED_RESEARCH | NOT_ENABLED | no flag, no adapter; core runs without it (G:1797) |
| SECONDARY_PROVIDER | NOT_ENABLED | no flag, no adapter; core runs without it (G:1797) |
| Content materializer (S8-B2, in-process pull port) | PASS (fixture) | materialized at every started turn of the fixture lane |
| Provider lane (real adapter) | NOT_RUN | BENCH_BRIDGE_NOT_PROVIDER · BR-10 |

## 8. Optimization verdict

| optimization | source | verdict | why |
|---|---|---|---|
| Stable prefix layout (instruction pack + tool subset + reference blocks first) | S7-B2 DX-214/DX-219 | NOT_MEASURED | no real receipts, no baseline vs candidate run on a real provider (BR-10) |
| Task tool subsets | S7-B2 DX-215 | NOT_MEASURED | no real receipts, no baseline vs candidate run on a real provider (BR-10) |
| Deterministic compaction checkpoints | S7-B2 DX-216/DX-217 | NOT_MEASURED | no real receipts, no baseline vs candidate run on a real provider (BR-10) |
| Cache policy hints (normal_workflow / scope_reset) | S7-B2 DX-218 | NOT_MEASURED | no real receipts, no baseline vs candidate run on a real provider (BR-10) |
| Retrieval packs (RAG readers, evidence bundle) | S2 DX-69…DX-76 | NOT_MEASURED | no real receipts, no baseline vs candidate run on a real provider (BR-10) |

No optimization is called a win before real raw usage, the same tasks / data / settings / rubric for baseline and candidate, and enough repeats within an approved budget (H:1217-1219). A policy that raises total cost without an approved benefit is reverted or disabled.

## 9. Limitations

- Fixture transcripts give fixed counters: hit rates and token rates above describe the transcripts, not a provider, and never an SLA (H:1215, HF-V11-24).
- The FixtureBridge reuses provider request refs across runs of the same transcript; usage v2 keys requests by (attempt, request), S7 session / task counters key by request only (DX-S8-D1-3).
- Interleaved sessions run through one worker drain; true concurrency, TTL expiry and cold starts need a real provider.
- The padding check (HF-V11-27) is a labelled heuristic over the stable reference estimate; the retrieval check (HF-V11-29) reads contracts fixtures, not live reader output.
- Quality is fixture checks plus the rubric's automatic check ids; correctness, grounding and citation quality need a person scoring real outputs.
- Workspace totals are not reported (actor totals only, BR-101); RAM / IO of RAG or analysis is not measured here.

## 10. Running the provider lane once Bobby enables one

1. Bobby registers the adapter (his two-line hunk in `ai-native.module.ts`, `provider.tokens.ts` header) and configures `AI_NATIVE_PRICING_SNAPSHOT_PATH` (CI-08) — the pricing snapshot is his, never an example price.
2. The budget owner approves a budget for the run; only then a person sets both switches (the harness never sets them):

```bash
cd apps/control-api
AI_NATIVE_BENCH_BRIDGE=provider AI_NATIVE_BENCH_BUDGET_APPROVED=1 AI_NATIVE_BENCH_WRITE=1 \
  npx vitest run test/ai-native-benchmark.spec.ts
python3 -I /path/to/tmp/ai-native-impl/tools/gen_cost_benchmark.py --repo /path/to/portal
```

3. Without both switches the lane stays `NOT_RUN` (reason `BENCH_BRIDGE_NOT_PROVIDER` or `BUDGET_NOT_APPROVED`); with both but no registered adapter it reports `ADAPTER_NOT_REGISTERED`. No warm-up or ping call is ever added to force a hit (H:1202).
4. A real run fills the real columns only from real receipts with model / transport / bridge version, mapping and pricing versions recorded; cohorts stay as declared in the workload.
