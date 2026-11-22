"""COST_AND_RAG_BENCHMARK.md generator (S8-D1, DX-249; handoff §14.10-§14.12, §17.7).

Run:   python3 -I tools/gen_cost_benchmark.py [--repo PATH] [--result PATH] [--out PATH] [--check]
Inputs (all read, none written):
  --repo    the Portal checkout (default: three levels above this tools/ dir);
  --result  `ai_native.benchmark_result.v1` (default <repo>/packages/contracts/ai-native/benchmark/results/fixture.json,
            written by the harness only with AI_NATIVE_BENCH_WRITE=1);
  the workload <repo>/packages/contracts/ai-native/benchmark/workload.v1.json, the review rubric
  <repo>/packages/contracts/ai-native/evals/review-rubric.v1.json and RAG_COVERAGE_REPORT.md next to this tools/ dir.
Output: COST_AND_RAG_BENCHMARK.md next to this tools/ dir (or --out). `--check` regenerates in memory and exits 1
when the file on disk differs.

What it never does: count by hand, call a service, a provider or the network, print a timestamp, price anything
(cost cells come from the result, which never prices without a configured snapshot), fill a real cell from a fixture
number (every real cell reads `NOT_RUN · BR-10`), or claim savings (every optimization verdict is `NOT_MEASURED`
until real receipts exist, H:1447; the forbidden verdict word is assembled only for the final assertion). The same inputs give the same bytes. Pure stdlib.
"""
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REAL = "NOT_RUN · BR-10"
FORBIDDEN = "PASS_" + "SAVINGS"


def _arg(name):
    if name in sys.argv:
        i = sys.argv.index(name)
        value = sys.argv[i + 1]
        del sys.argv[i:i + 2]
        return value
    return None


REPO = Path(_arg("--repo") or HERE.parents[2])
RESULT = Path(_arg("--result") or REPO / "packages/contracts/ai-native/benchmark/results/fixture.json")
OUT = Path(_arg("--out") or HERE.parent / "COST_AND_RAG_BENCHMARK.md")
CHECK = "--check" in sys.argv
WORKLOAD = REPO / "packages/contracts/ai-native/benchmark/workload.v1.json"
RUBRIC = REPO / "packages/contracts/ai-native/evals/review-rubric.v1.json"
COVERAGE = HERE.parent / "RAG_COVERAGE_REPORT.md"

GROUP_ORDER = ["CHAT_NO_RAG", "SAME_EVIDENCE_FOLLOWUP", "DRILL_DOWN", "MULTI_TURN_CHAIN", "SOURCE_OR_SCHEMA_CHANGE", "SCOPE_CHANGE",
               "NO_CACHE_OR_UNREPORTED", "COLD_WARM_EXPIRY_CONCURRENT"]
OPTIMIZATIONS = [
    ("Stable prefix layout (instruction pack + tool subset + reference blocks first)", "S7-B2 DX-214/DX-219"),
    ("Task tool subsets", "S7-B2 DX-215"),
    ("Deterministic compaction checkpoints", "S7-B2 DX-216/DX-217"),
    ("Cache policy hints (normal_workflow / scope_reset)", "S7-B2 DX-218"),
    ("Retrieval packs (RAG readers, evidence bundle)", "S2 DX-69…DX-76"),
]
OPTIONAL = ["PORTAL_MCP", "EXTERNAL_MARKET_MCP", "DELEGATED_RESEARCH", "SECONDARY_PROVIDER"]


def sha16(raw):
    return hashlib.sha256(raw).hexdigest()[:16]


def table(header, rows):
    out = ["| " + " | ".join(header) + " |", "|" + "---|" * len(header)]
    out += ["| " + " | ".join(str(cell) for cell in row) + " |" for row in rows]
    return out


def metric(value):
    if value["state"] == "MEASURED":
        return f"{value['numerator']} / {value['denominator']}"
    if value["state"] == "NOT_APPLICABLE":
        return f"NOT_APPLICABLE ({value['numerator']} / {value['denominator']})"
    return "UNKNOWN"


def count(value):
    return "UNKNOWN" if value is None else str(value)


def cost(value):
    if value["state"] == "PRICED":
        return f"{value['amount']} {value['currency']} ({value['pricing_ref']}@{value['pricing_version']})"
    attempts = f", {value.get('priced_attempts', 0)}/{value.get('attempts', 0)} priced" if "attempts" in value else ""
    return f"{value['state']} · {value['reason']}{attempts}"


def percentile(values, share):
    ordered = sorted(values)
    if not ordered:
        return "NOT_APPLICABLE"
    index = max(0, -(-len(ordered) * share // 100) - 1)
    return str(ordered[int(index)])


def coverage_lines(text):
    lines = text.splitlines()
    take = []
    if "## 1. Denominator" in text:
        start = lines.index("## 1. Denominator")
        fence = [i for i in range(start, len(lines)) if lines[i].startswith("```")][:2]
        take = lines[fence[0] + 1:fence[1]] if len(fence) == 2 else []
    section = lines.index("## 5. Evaluation cases (DX-73)") if "## 5. Evaluation cases (DX-73)" in lines else len(lines)
    total = next((line for line in lines[section:] if line.startswith("| **total** |")), None)
    return take, total


def build(result_raw, workload_raw, rubric_raw, coverage_raw):
    result = json.loads(result_raw)
    workload = json.loads(workload_raw)
    rubric = json.loads(rubric_raw)
    coverage_text = coverage_raw.decode("utf-8")
    assert result["schema_version"] == "ai_native.benchmark_result.v1", "not a benchmark result"
    assert workload["schema_version"] == "ai_native.benchmark_workload.v1", "not a benchmark workload"
    workload_sha = "sha256:" + hashlib.sha256(workload_raw).hexdigest()
    cases = result["cases"]
    groups = {group["id"]: group for group in workload["groups"]}
    lanes = result["lanes"]
    out = []
    w = out.append

    w("# COST_AND_RAG_BENCHMARK · AI Native Loop ANX-08 (generated view)")
    w("")
    w("```text")
    w("status:            PROPOSED · FIXTURE ONLY · generated view; do not edit by hand")
    w(f"workload:          {workload['workload_id']} {workload['version']} · sha256-16 {sha16(workload_raw)} · {len(workload['cases'])} cases in {len(workload['groups'])} groups")
    w(f"result:            {result['schema_version']} · sha256-16 {sha16(result_raw)} · workload match {'yes' if result['workload']['sha256'] == workload_sha else 'NO (rerun the harness)'}")
    w(f"rag coverage:      RAG_COVERAGE_REPORT.md · sha256-16 {sha16(coverage_raw)}")
    w(f"rubric:            {rubric['rubric_id']} {rubric['version']} ({rubric['status']}) · sha256-16 {sha16(rubric_raw)}")
    w("generator:         tools/gen_cost_benchmark.py (python3 -I, stdlib only, deterministic)")
    w("authority:         handoff §14.10 H:1177-1198 · §14.11 H:1200-1219 · §14.12 H:1221-1233 · §17.7 H:1441-1447 ; S8_COMMON DX-247…DX-249")
    w(f"lane fixture:      {lanes['fixture']['state']} · {lanes['fixture']['bridge']} · {lanes['fixture']['runtime_label']} · materializer {lanes['fixture']['materializer']} · pricing {lanes['fixture']['pricing']}")
    w(f"lane provider:     {lanes['provider']['state']} · {lanes['provider']['reason']} · {lanes['provider']['gap']}")
    w(f"evidence:          {result['evidence']} (deterministic fixtures never count as cache-hit or cost evidence)")
    w("```")
    w("")
    w("This report keeps the two acceptance layers of H:1441-1447 apart. The module layer (fixture lane) runs the real gateway, context compiler, usage consumer and usage v2 read model on the in-memory store with the FixtureBridge behind the S8 validating boundary. The real-core layer (a provider Bobby enables, real receipts, cold / warm / expiry cohorts, real quality) has not run: every real cell reads `" + REAL + "`.")
    w("")

    w("## 1. Scope and status")
    w("")
    w("- Status `PROPOSED · FIXTURE ONLY`; ANX-08 stays consumer-complete, not qualified, until BR-10 (a registered adapter) and an approved budget.")
    w("- Cost cells come from the result: the fixture lane runs without a pricing snapshot (the S8 default), so every cost is `UNKNOWN · PRICING_NOT_CONFIGURED`, never 0 and never an example price (Q-12).")
    w("- Latency is fixture-clock time on the memory store (StepClock, 5 ms per clock read), labelled `FIXTURE_LATENCY`; it is neither wall time nor provider latency.")
    w("")

    w("## 2. Coverage")
    w("")
    denominator, total = coverage_lines(coverage_text)
    w("Catalog and evaluation coverage, read from RAG_COVERAGE_REPORT.md (receipts there stay NOT_RUN):")
    w("")
    w("```text")
    for line in denominator:
        w(line)
    if total:
        cells = [cell.strip() for cell in total.strip().strip("|").split("|")]
        w(f"evaluation_cases {cells[3]} DETERMINISTIC {cells[1]} RETRIEVAL {cells[2]}")
    w("```")
    w("")
    rag = [row for row in cases if row["refs"]["kind"] != "NONE"]
    linked = [c for c in workload["cases"] if c["manifest_case_id"]]
    w(f"Benchmark cases linked to a manifest evaluation case: {len(linked)} of {len(workload['cases'])} (refs and absences copied by id).")
    w("")
    rows = []
    for row in rag:
        c = next(item for item in workload["cases"] if item["id"] == row["case_id"])
        refs = row["refs"]
        rows.append([row["case_id"], c["manifest_case_id"], refs["kind"], f"{refs['resolved']} / {refs['expected']}", f"{refs['absences_kept']} / {refs['absences_expected']}",
                     f"{len(c['counter_evidence_refs'])} kept" if not refs["counter_evidence_missing"] else f"MISSING {len(refs['counter_evidence_missing'])}", REAL])
    out.extend(table(["case", "manifest case", "kind", "refs resolved (fixture)", "absences kept (fixture)", "counter-evidence", "real retrieval coverage"], rows))
    w("")

    w("## 3. Quality")
    w("")
    w("Fixture checks (module layer). Each invariant has a failing control in `apps/control-api/test/ai-native-benchmark.spec.ts`.")
    w("")
    inv = {item["id"]: item for item in workload["invariants"]}
    rows = [[item["id"], inv.get(item["id"], {}).get("source", ""), item["cases"], "PASS" if item["pass"] else "FAIL", REAL] for item in result["invariants"]]
    out.extend(table(["check", "source", "cases", "fixture", "real"], rows))
    w("")
    w(f"Review rubric `{rubric['rubric_id']}` {rubric['version']} (scored by a person; no fixture fills a score):")
    w("")
    rows = [[criterion["id"], ", ".join(criterion["automatic_check_ids"]) or "none (person only)", "yes" if criterion["blocking"] else "no", REAL]
            for criterion in rubric["criteria"]]
    out.extend(table(["criterion", "automatic checks", "blocking", "real score"], rows))
    w("")
    w("Per case (fixture lane):")
    w("")
    rows = []
    for gid in GROUP_ORDER:
        for row in [item for item in cases if item["group"] == gid]:
            failed = [check["id"] for check in row["checks"] if not check["pass"]]
            rows.append([row["case_id"], gid, row["status"] + (" (" + ", ".join(failed) + ")" if failed else ""), "yes" if row["deterministic"] else "NO",
                         len(row["checks"]), row["repeats"]])
    out.extend(table(["case", "group", "fixture", "deterministic", "checks", "repeats"], rows))
    w("")

    w("## 4. Latency")
    w("")
    rows = []
    for gid in GROUP_ORDER:
        values = [row["fixture_latency_ms"] for row in cases if row["group"] == gid]
        rows.append([gid, len(values), percentile(values, 50), percentile(values, 95), REAL, REAL])
    allv = [row["fixture_latency_ms"] for row in cases]
    rows.append(["**all**", len(allv), percentile(allv, 50), percentile(allv, 95), REAL, REAL])
    out.extend(table(["group", "cases", "FIXTURE_LATENCY p50 ms", "FIXTURE_LATENCY p95 ms", "provider p50 / p95", "time to first text"], rows))
    w("")

    w("## 5. Tokens, cache and cost")
    w("")
    w("Estimate and measured stay in separate columns. The estimate is the compiled context (chars / 4, `estimate: true`); measured counts are fixture receipts (FIXTURE_NOT_EVIDENCE).")
    w("")
    rows = []
    for cohort in ["WHOLE", "CACHE_CAPABLE", "WARM_REPEAT"]:
        item = result["cohorts"][cohort]
        tokens = item["measured_tokens"]
        rows.append([cohort, item["requests"], len(item["cases"]), item["estimated_context_tokens"], count(tokens["input_total"]), count(tokens["cache_read"]), count(tokens["output"]),
                     metric(item["metrics"]["token_cache_read_rate"]), metric(item["metrics"]["request_cache_hit_rate"]), metric(item["metrics"]["usage_observability"]),
                     cost(item["cost"]), REAL, REAL])
    out.extend(table(["cohort", "requests", "cases", "estimate: context tokens", "measured (fixture): input total", "cache read", "output", "token cache-read rate",
                      "request cache-hit rate", "usage observability", "cost (fixture)", "real measured", "real cost"], rows))
    w("")
    w("Cohorts were declared in the workload before any run: " + "; ".join(f"{name} = {workload['cohorts'][name]['definition']}" for name in ["WHOLE", "CACHE_CAPABLE", "WARM_REPEAT"]) + ".")
    w("")
    w("Per group (fixture lane):")
    w("")
    rows = []
    for gid in GROUP_ORDER:
        own = [row for row in cases if row["group"] == gid]
        attempts = sum(len(row["attempts"]) for row in own)
        inputs = [row["usage"]["counters"]["input_total_tokens"] for row in own]
        rows.append([gid, groups[gid]["handoff"], len(own), attempts, sum(row["model_calls"] for row in own), sum(row["tool_rounds"] for row in own),
                     sum(row["receipts"] for row in own), "UNKNOWN" if any(value is None for value in inputs) else sum(inputs),
                     sum(attempt["token_estimate_total"] or 0 for row in own for attempt in row["attempts"]), REAL])
    out.extend(table(["group", "handoff", "cases", "attempts", "model calls", "tool rounds", "receipts", "measured input total (fixture)", "estimate: context tokens", "real tokens / task"], rows))
    w("")
    w("Cost per completed valid task, cache savings (counterfactual, input only) and total task cost: " + REAL + ". Without a configured pricing snapshot every cost reads `UNKNOWN · PRICING_NOT_CONFIGURED` (BR-98).")
    w("")

    w("## 6. Metric definitions")
    w("")
    rows = [[name, text] for name, text in sorted(result["metric_definitions"].items())]
    out.extend(table(["metric", "definition (denominator stated; integers only, no percent)"], rows))
    w("")
    w("Cost of one provider request when priced: `(U × uncached_input + R × cache_read + Σ_j W_j × price(bucket_j) + O × output) / 1 000 000`, BigInt fixed point, rounded half up once at the snapshot scale; a write bucket without its price falls back to `cache_write_default`, else the request is not priced. Reasons when not priced: SUBSCRIPTION_QUOTA, PRICING_NOT_CONFIGURED, COUNTER_UNKNOWN, PRICING_REF_MISMATCH, PRICING_NOT_EFFECTIVE (in that order). Task / session / actor totals include failed attempts; PRICED only when every attempt is priced, else PARTIAL with `priced_attempts / attempts`.")
    w("")

    w("## 7. Optional integrations")
    w("")
    rows = [[name, "NOT_ENABLED", "no flag, no adapter; core runs without it (G:1797)"] for name in OPTIONAL]
    rows.append(["Content materializer (S8-B2, in-process pull port)", "PASS (fixture)" if lanes["fixture"]["materializer"] == "PRESENT" else "NOT_PRESENT",
                 "materialized at every started turn of the fixture lane" if lanes["fixture"]["materializer"] == "PRESENT" else "harness ran without it"])
    rows.append(["Provider lane (real adapter)", lanes["provider"]["state"], f"{lanes['provider']['reason']} · {lanes['provider']['gap']}"])
    out.extend(table(["integration", "state", "note"], rows))
    w("")

    w("## 8. Optimization verdict")
    w("")
    rows = [[name, source, "NOT_MEASURED", "no real receipts, no baseline vs candidate run on a real provider (BR-10)"] for name, source in OPTIMIZATIONS]
    out.extend(table(["optimization", "source", "verdict", "why"], rows))
    w("")
    w("No optimization is called a win before real raw usage, the same tasks / data / settings / rubric for baseline and candidate, and enough repeats within an approved budget (H:1217-1219). A policy that raises total cost without an approved benefit is reverted or disabled.")
    w("")

    w("## 9. Limitations")
    w("")
    w("- Fixture transcripts give fixed counters: hit rates and token rates above describe the transcripts, not a provider, and never an SLA (H:1215, HF-V11-24).")
    w("- The FixtureBridge reuses provider request refs across runs of the same transcript; usage v2 keys requests by (attempt, request), S7 session / task counters key by request only (DX-S8-D1-3).")
    w("- Interleaved sessions run through one worker drain; true concurrency, TTL expiry and cold starts need a real provider.")
    w("- The padding check (HF-V11-27) is a labelled heuristic over the stable reference estimate; the retrieval check (HF-V11-29) reads contracts fixtures, not live reader output.")
    w("- Quality is fixture checks plus the rubric's automatic check ids; correctness, grounding and citation quality need a person scoring real outputs.")
    w("- Workspace totals are not reported (actor totals only, BR-101); RAM / IO of RAG or analysis is not measured here.")
    w("")

    w("## 10. Running the provider lane once Bobby enables one")
    w("")
    w("1. Bobby registers the adapter (his two-line hunk in `ai-native.module.ts`, `provider.tokens.ts` header) and configures `AI_NATIVE_PRICING_SNAPSHOT_PATH` (CI-08) — the pricing snapshot is his, never an example price.")
    w("2. The budget owner approves a budget for the run; only then a person sets both switches (the harness never sets them):")
    w("")
    w("```bash")
    w("cd apps/control-api")
    w("AI_NATIVE_BENCH_BRIDGE=provider AI_NATIVE_BENCH_BUDGET_APPROVED=1 AI_NATIVE_BENCH_WRITE=1 \\")
    w("  npx vitest run test/ai-native-benchmark.spec.ts")
    w("python3 -I /path/to/tmp/ai-native-impl/tools/gen_cost_benchmark.py --repo /path/to/portal")
    w("```")
    w("")
    w("3. Without both switches the lane stays `NOT_RUN` (reason `BENCH_BRIDGE_NOT_PROVIDER` or `BUDGET_NOT_APPROVED`); with both but no registered adapter it reports `ADAPTER_NOT_REGISTERED`. No warm-up or ping call is ever added to force a hit (H:1202).")
    w("4. A real run fills the real columns only from real receipts with model / transport / bridge version, mapping and pricing versions recorded; cohorts stay as declared in the workload.")
    w("")

    text = "\n".join(out).rstrip("\n") + "\n"
    assert FORBIDDEN not in text, "the report must never claim savings"
    return text, {"cases": len(cases), "fixture": lanes["fixture"]["state"], "provider": lanes["provider"]["state"]}


def main():
    inputs = [path.read_bytes() for path in (RESULT, WORKLOAD, RUBRIC, COVERAGE)]
    text, s = build(*inputs)
    if CHECK:
        same = OUT.exists() and OUT.read_text() == text
        print("check", "OK" if same else "DIFFERS", OUT)
        sys.exit(0 if same else 1)
    OUT.write_text(text)
    print(f"wrote {OUT} ({text.count(chr(10))} lines)")
    print(f"cases {s['cases']} · lane fixture {s['fixture']} · lane provider {s['provider']} · real cells {REAL}")


if __name__ == "__main__":
    main()
