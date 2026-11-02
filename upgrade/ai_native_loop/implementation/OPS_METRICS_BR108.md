# OPS_METRICS_BR108 · in-process AI Native operations metrics (S11-C3)

```text
status:     BUILT · lane IN_PROCESS · S11-C3 (2026-10-25)
authority:  IMPL INTEGRATION_GAPS BR-108 ; A: H:1094-1098 (the H:1096 measure list)
code:       apps/control-api/src/ai-native/metrics/ops-metrics.ts ; hooks marked `// S11-C3 (BR-108)` in gateway/turn-worker.ts, gateway/agent-gateway.ts,
            analysis/analysis.ingest.ts, experiments/dispatch/dispatcher.service.ts, memory/proposals.service.ts ; provider in ai-native.module.ts
tests:      apps/control-api/test/ai-native-s11-c3-metrics.spec.ts (8) ; ai-native-flag-off.spec.ts (S11-C3 describe, flag off records 0)
```

There is one process registry, `AI_NATIVE_OPS_METRICS`, bound as the `AiNativeOpsMetrics` provider. It holds no timer, no library and no external sink: control-api has none, and BR-108 asks for none.

## Measures

| measure | unit | observed at | labels |
|---|---|---|---|
| queue_wait_ms | ms | turn outbox row created → claimed; analysis attempt first QUEUED row → RUNNING row | queue TURN / ANALYSIS |
| model_latency_ms | ms | gateway, one bridge step: startTurn or tool results submission → turn.completed / turn.failed | step FIRST / AFTER_TOOLS, outcome |
| ttft_ms | ms | gateway: startTurn → first text.delta of a fresh turn | phase START |
| tool_latency_ms | ms | gateway: tool executor call | tool, outcome |
| preview_latency_ms | ms | analysis ingest: preview attempt first QUEUED → terminal | status |
| sandbox_peak_rss_bytes | bytes | analysis ingest: worker `usage.rss_peak_bytes` of a terminal result | runtime ANALYSIS / PREVIEW |
| db_write_rate | writes/s | instrumented since S11-E1: committed-write counter in every AI Native store (`apps/control-api/src/ai-native/metrics/ops-metrics.ts`, `instrumented: true`, F15-20) | in-process registry, ADMIN read `GET ops/metrics` |
| artifact_io_bytes | bytes | analysis ingest: bytes of READY manifests finalized by one terminal result | direction FINALIZED |
| run_admission_delay_ms | ms | dispatcher: D3 attempt `sent_at` → the ADMITTED row this process wrote | runtime |
| review_delay_ms | ms | review attempt created → its finding output committed (after the commit only) | none |

## Rules

- **Values and storage.**
  - Values are integers, so there are no float sums.
  - Each series keeps exact count / sum / min / max plus a reservoir of the latest 512 values for nearest-rank p50 / p95.
  - At most 128 series; a new label set beyond that is counted in `dropped_series` and not recorded.
- **Honest absence.**
  - A measure with no observation reads `NOT_OBSERVED` with count 0 and no value.
  - `db_write_rate` read `NOT_INSTRUMENTED` with count `null` at S11-C3; S11-E1 instrumented it (`AN/metrics/ops-metrics.ts:45` `instrumented: true`; committed INSERT / UPDATE / DELETE / MERGE statements counted in every AI Native store, a rollback records nothing, `rate_milli_per_s`; F15-20, DX-S11-E1-6).
  - A negative, non-finite or unknown value, or a bad label, is refused and never recorded.
- **Clock discipline.**
  - Pure in-process durations (TTFT, model and tool latency) use the monotonic process clock (`opsMonotonicMs`).
  - Measures that span stored rows subtract timestamps the service already holds: the RUNNING row's time, the ADMITTED row's `now`, the review commit's `now`.
  - An observation therefore never reads the injected `AiNativeClock`. The S8-D1 benchmark's committed `fixture.json` proves this byte for byte: an early draft that read the clock changed `fixture_latency_ms`, and the fix restored it.
- **Export.**
  - One `ai_native.ops_metrics.v1` JSON line goes through the existing Nest logger (`AiNativeOpsMetrics` context) every 256 observations and on `flush()`. Nothing is logged when nothing was observed.
  - The line carries no ids, content or secrets: only measure names, enum labels and numbers.
  - Read route (S11-E1): ADMIN-only `GET /api/v1/quantbt/ai-native/ops/metrics` (`AN/metrics/ops-metrics.controller.ts:26`, R2 ledger row 348, `unused_capability: true`); a non-ADMIN gets a typed 200 `NOT_PERMITTED` with no values (DX-S11-E1-8); API-only, no screen (DX-312).
- **Flag off.**
  - Every hook sits behind code its AI Native flag already gates, so a boot with `FEATURE_AI_NATIVE=false` records 0 observations across every mounted AI Native route (flag-off spec).
  - With the flag off, the provider is bound but stays empty.
- **Lane.** Every number is `lane: IN_PROCESS`: one process, whatever runtime it serves, never a deployment SLA. Real-cell numbers need BR-04 / BR-66 (Q-ACCESS).

## Cell read, 2026-11-02 (S12-P30)

`QE-P30d-ops-read` `a98ba8f0da5a54f2`, `GET ops/metrics` as the Portal ADMIN on `a203d826`; rerun `qe-p30d-cell-counts`. Lane IN_PROCESS: one control-api process since its last start, not a deployment number. Registry: {"observations":5,"dropped_series":0}; 10 measures, 5 series, 4 counters.

| measure | state | count | p50 | p95 | max |
|---|---|---|---|---|---|
| queue_wait_ms (TURN) | MEASURED | 1 | 109 | 109 | 109 |
| model_latency_ms (COMPLETED AFTER_TOOLS) | MEASURED | 1 | 79 | 79 | 79 |
| model_latency_ms (COMPLETED FIRST) | MEASURED | 1 | 126 | 126 | 126 |
| ttft_ms (START) | MEASURED | 1 | 199 | 199 | 199 |
| tool_latency_ms (SUCCEEDED research.read_session_context) | MEASURED | 1 | 1 | 1 | 1 |
| preview_latency_ms | NOT_OBSERVED | null | | | |
| sandbox_peak_rss_bytes | NOT_OBSERVED | null | | | |
| db_write_rate | MEASURED | 63 writes | | | |
| artifact_io_bytes | NOT_OBSERVED | null | | | |
| run_admission_delay_ms | NOT_OBSERVED | null | | | |
| review_delay_ms | NOT_OBSERVED | null | | | |

A model latency here is the scripted adapter's, not a provider's. NOT_OBSERVED is this process since its start. The registry is empty after a restart, and the closing run restarts control-api just before this read, so the row counts are small (F68).

The counts follow what the cell stored: `QE-P30d-ops-delta` `4e8c170efb8be43b` sends one turn and reads the registry before and after. queue_wait_ms: 0 → 1, delta 1 = one turn sent · ttft_ms: 0 → 1, delta 1 = one turn sent · tool_latency_ms: 0 → 1, delta 1 = 1 tool.call.completed events stored · model_latency_ms: 0 → 2, delta 2 = 2 turn.completed events stored. The database write counters are not compared.
