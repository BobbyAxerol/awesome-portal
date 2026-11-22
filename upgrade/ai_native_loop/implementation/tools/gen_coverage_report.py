"""RAG_COVERAGE_REPORT.md generator (S2-D1, DX-73; V11 §12.6 output 3).

Run:   python3 -I tools/gen_coverage_report.py [manifest] [--out PATH] [--registry PATH] [--check]
Default manifest: ../quantbt_rag_field_manifest.json next to this tools/ dir;
default output: RAG_COVERAGE_REPORT.md next to the manifest. `--check`
regenerates in memory and exits 1 when the file on disk differs (CI rule 6 of
QUANTBT_RAG_DATA_COVERAGE.md §5).

S11-E1 (F5-07): the tool map is no longer a hand table. It comes from the
code registry `packages/contracts/ai-native/evals/rag-coverage.v1.json`
(generated from apps/control-api/src/ai-native/context/rag-coverage.ts:
`tool_operations`, `operation_states`, the tools of each group and the
code measurements). `--registry PATH` names it; otherwise the generator
walks up from this file and from the manifest to the first
`packages/contracts/ai-native/evals/rag-coverage.v1.json`, and exits 2 when
there is none (never a stale table). An operation a manifest field names is
either read by a tool, carries a typed state with its basis
(PROTECTED_PRODUCER, COMMAND_NOT_A_READ, ...), is an artifact-internal path,
or is listed as UNTYPED: the report lists no read without its tool or state.
The output ends with exactly one newline.

What it never does: it never counts by hand, never reads a runtime, never
calls a service and never prints a timestamp, so the same manifest gives the
same bytes. Every number comes from the manifest; the only configuration is
the S2 tool table below (S2_COMMON.md, labelled [SUY RA] in the output where
it maps a tool to upstream operationIds) and the derived-gap rules of
QUANTBT_RAG_DATA_COVERAGE.md §4. Receipts read `NOT_RUN` until a real runtime
receipt exists (V11 §3.1); this generator has no receipt input.
Pure stdlib.
"""
import collections
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def _arg(name):
    if name in sys.argv:
        i = sys.argv.index(name)
        value = sys.argv[i + 1]
        del sys.argv[i:i + 2]
        return value
    return None


OUT_ARG = _arg("--out")
REGISTRY_ARG = _arg("--registry")
CHECK = "--check" in sys.argv
if CHECK:
    sys.argv.remove("--check")
MANIFEST = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE.parent / "quantbt_rag_field_manifest.json"
OUT = Path(OUT_ARG) if OUT_ARG else MANIFEST.parent / "RAG_COVERAGE_REPORT.md"

STATES = ["READY_STRUCTURED", "READY_ARTIFACT_READER", "PUBLISHED_BUT_SEMANTICS_PENDING",
          "NOT_PUBLISHED_IN_SCOPE", "DEPRECATED", "POLICY_EXCLUDED"]
ABBR = {"READY_STRUCTURED": "RS", "READY_ARTIFACT_READER": "RAR", "PUBLISHED_BUT_SEMANTICS_PENDING": "PSP",
        "NOT_PUBLISHED_IN_SCOPE": "NPIS", "DEPRECATED": "DEP", "POLICY_EXCLUDED": "PE"}
KINDS = ["read", "mixed", "command", "artifact_internal", None]

REGISTRY_RELATIVE = Path("packages/contracts/ai-native/evals/rag-coverage.v1.json")


def _find_registry():
    if REGISTRY_ARG:
        return Path(REGISTRY_ARG)
    for start in (HERE, MANIFEST.resolve().parent):
        for base in (start, *start.parents):
            candidate = base / REGISTRY_RELATIVE
            if candidate.is_file():
                return candidate
    return None


REGISTRY_PATH = _find_registry()
if REGISTRY_PATH is None or not REGISTRY_PATH.is_file():
    print(f"registry not found: pass --registry PATH ({REGISTRY_RELATIVE})", file=sys.stderr)
    sys.exit(2)
REGISTRY_RAW = REGISTRY_PATH.read_bytes()
REGISTRY = json.loads(REGISTRY_RAW)

# S11-E1 (F5-07): pre-S11 hand table, kept only for the record of what the registry replaced (not read below).
_S2_COMMON_GROUP_TOOLS = {
    "alpha_source_version": ["research.read_alpha"],
    "runtime_capabilities": ["research.read_capabilities"],
    "data_requested_spec": ["research.read_run_spec"],
    "run_library_progress": ["research.list_runs", "research.read_run_progress"],  # S10-C1 (BR-27): + read_run_progress
    "evidence_claims": ["research.read_evidence", "research.read_evidence_bundle"],
    "split_folds": ["research.read_split"],
    "search_trials": ["research.read_search"],
    "freeze_selection": ["research.read_freeze"],
    "execution_replay_native": ["research.read_replay"],
    "series_episodes": ["research.read_series"],
    "compare_lineage": ["research.read_compare", "research.read_lineage"],
    "reports_artifacts_metadata": ["research.read_report", "research.read_release_candidate"],
}
# S11-E1 (F5-07): the tools of each group, from the code registry (the read tools and the non-research tools a group answers through).
GROUP_TOOLS = {g["group"]: list(g["tools"]) for g in REGISTRY["groups"]}
LEXICAL_TOOL = "research.search_lexical"
# Upstream operationIds behind each tool; first inferred from S2_COMMON [SUY RA], then checked against the executors (2026-10-23)
# in-process service list (service method → contract operationId).
_S2_COMMON_TOOL_OPERATIONS = {
    # Checked against the executors on 2026-10-23 (read-tools-1.ts, read-tools-2.ts, readers/replay.ts REPLAY_OPERATIONS).
    "research.read_alpha": ["researchAlphaRegistryListV1"],
    "research.read_capabilities": ["researchJourneyGetV1"],
    "research.read_run_spec": ["researchRunRequestedSpecGetV1"],
    "research.list_runs": ["researchRunLibraryListV1"],
    "research.read_evidence": ["researchEvidenceHubGetV1"],
    "research.read_evidence_bundle": ["researchEvidenceHubGetV1", "researchCurrentSourceEvidenceGetV1"],
    "research.read_split": ["researchSplitDetailGetV1", "researchCurrentSourceSplitGetV1"],
    "research.read_search": ["researchSearchDetailGetV1", "researchCurrentSourceSearchGetV1"],
    "research.read_freeze": ["researchFreezeDetailGetV1", "researchCurrentSourceFreezeGetV1"],
    "research.read_replay": ["researchReplayDetailGetV1", "researchCurrentSourceReplayGetV1",
                             "researchCurrentSourceReplayTransitionsGetV1",
                             "researchCurrentSourceReplayChildAuditGetV1",
                             "researchWindowObservationsGetV1", "researchNativeExecutionRecordsGetV1",
                             # S10-C1 (BR-27, F5-01): readers/replay.ts REPLAY_OPERATIONS views WINDOW_ANALYTICS, WINDOW_COMPARE,
                             # CHILD_AUDIT_COMPANION, FIXED_OBSERVATIONS (gated by FEATURE_AI_NATIVE_CONTEXT_V1).
                             "researchWindowAnalyticsGetV1", "researchWindowCompareGetV1",
                             "researchChildAuditCompanionGetV1", "researchFixedReplayObservationsGetV1"],
    "research.read_series": ["researchEvidenceSeriesGetV1", "researchCurrentSourceEvidenceSeriesGetV1"],
    "research.read_compare": ["researchCompareGetV1"],
    "research.read_lineage": ["researchAttemptLineageGetV1"],
    "research.read_report": ["researchReportDetailGetV1"],
    "research.read_release_candidate": ["researchReleaseCandidateComposeGetV1", "researchReleaseCandidatePackGetV1"],
    # S10-C1 (BR-27): readers/run-progress.ts RUN_PROGRESS_OPERATIONS (context v1 subsets only).
    "research.read_run_progress": ["researchProgressConsoleGetV1", "researchRunLibrarySparklineV1"],
}
# S11-E1 (F5-07): the tool → operation map and the typed states of operations no tool reads in-process, from the code registry.
TOOL_OPERATIONS = {tool: list(ops) for tool, ops in REGISTRY["tool_operations"].items()}
OPERATION_STATES = REGISTRY["operation_states"]
# S2_COMMON: methods that need a PortalUser are exposed as NOT_AVAILABLE_IN_PROCESS (BR-20); superseded by OPERATION_STATES.
_S2_NOT_IN_PROCESS = {"researchProgressGetV1": "progress.read", "researchEngineAtlasGetV1": "foundation.atlas",
                  "researchLinkedFinalAuditGetV1": "final_audit.read"}
# S2_COMMON "never" list: commands a reader never calls.
_S2_NEVER_CALLED = {"researchAlphaImportParseV1", "researchAlphaImportGatesV1", "researchAlphaImportRegisterV1",
                "researchAlphaActivateV1", "researchFreezeVerifyPostV1", "researchReportExportCreateV1",
                "researchReleaseCandidateDraftPatchV1", "researchReleaseCandidateLocalSealCreateV1",
                "researchReleaseCandidatePublishV1", "researchCurrentSourceWhatIfEvaluatePostV1",
                "researchLinkedFinalAuditCreateV1", "researchProgressCancelV1", "researchRunCreateV1",
                "researchP04DeltaBindingInstallV1", "researchPreflightCreateV1"}
# QUANTBT_RAG_DATA_COVERAGE.md §4: gap rows derived from field properties.
GAP_RULES = [
    ("GAP-A2-01", "Q", "Q_UPSTREAM_REQUEST", "consumer_state PUBLISHED_BUT_SEMANTICS_PENDING",
     lambda f: f["consumer_state"] == "PUBLISHED_BUT_SEMANTICS_PENDING"),
    ("GAP-A2-02", "T", "T_IN_SCOPE", "body or path below an unexpanded external $ref",
     lambda f: bool(f.get("external_ref"))),
    ("GAP-A2-03", "Q", "Q_UPSTREAM_REQUEST", "operation_kind artifact_internal (no consumer reader route)",
     lambda f: f.get("operation_kind") == "artifact_internal"),
    ("GAP-A2-05", "T", "T_IN_SCOPE", "group_basis [SUY RA]", lambda f: f.get("group_basis") == "[SUY RA]"),
    ("GAP-A2-10", "T", "T_IN_SCOPE", "consumer_state DEPRECATED", lambda f: f["consumer_state"] == "DEPRECATED"),
    ("GAP-A2-11", "T", "T_IN_SCOPE", "union_types with more than one non-null type",
     lambda f: len([t for t in (f.get("union_types") or []) if t != "null"]) > 1),
    ("GAP-A2-13", "T", "T_IN_SCOPE", "operation_kind command (cannot be re-read)",
     lambda f: f.get("operation_kind") == "command"),
]
TYPED = "typed absence via sibling"


def ops_of(field):
    ro = field.get("reader_operation")
    if ro is None:
        return []
    return [ro] if isinstance(ro, str) else list(ro)


def pct(a, b):
    return "n/a" if not b else f"{100 * a / b:.1f}%"


def table(header, rows):
    out = ["| " + " | ".join(header) + " |", "|" + "|".join("---" for _ in header) + "|"]
    out += ["| " + " | ".join(str(c).replace("|", "\\|") for c in r) + " |" for r in rows]
    return out


def build(raw):
    m = json.loads(raw)
    sha = hashlib.sha256(raw).hexdigest()
    line_count = raw.count(b"\n")
    groups = m["groups"]
    rows = [f for g in groups for f in g["fields"]]
    paths = [f for f in rows if not f.get("placeholder")]
    api = [f for f in paths if f.get("operation_kind") != "artifact_internal"]
    art = [f for f in paths if f.get("operation_kind") == "artifact_internal"]
    classified = [f for f in paths if f["consumer_state"] in STATES]
    soft = {"STRUCTURAL", "CLOSED_VOCABULARY", "REASON_CODE", "DISPLAY_TEXT [SUY RA]"}
    strict_pending = [f for f in api if f["consumer_state"] == "PUBLISHED_BUT_SEMANTICS_PENDING"
                      or (f["consumer_state"] == "READY_STRUCTURED" and f.get("semantics_basis") in soft)]
    cov = m["component_schema_coverage"]
    placeholders = [f for f in rows if f.get("placeholder")]
    ext_refs = [u for u in m["unresolved"] if "external $ref" in u["reason"]]
    tool_ops = {op for ops in TOOL_OPERATIONS.values() for op in ops}
    cases = [(g["group"], c) for g in groups for c in g.get("evaluation_cases", [])]

    L = ["# RAG_COVERAGE_REPORT · AI Native Loop ANX-02 (generated view)", "", "```text"]
    L += [f"status:            {m.get('status')} · generated view of the manifest; do not edit by hand",
          f"status_detail:     {m.get('status_detail')}",
          f"source_commit:     {m.get('source_commit')} ({m.get('source_branch')})",
          f"mapping_version:   {m.get('mapping_version')}",
          f"schema_version:    {m.get('schema_version')}",
          f"manifest:          quantbt_rag_field_manifest.json · sha256-16 {sha[:16]} · {line_count} lines",
          f"manifest_by:       {m.get('generated_by')}",
          "generator:         tools/gen_coverage_report.py (python3 -I, stdlib only, deterministic)",
          f"registry:          rag-coverage.v1.json · sha256-16 {hashlib.sha256(REGISTRY_RAW).hexdigest()[:16]} · field_set_digest "
          f"{REGISTRY['manifest'].get('field_set_digest')} (S11-E1, F5-07: tool map, typed states and group tools from code)",
          "authority:         V11 §12.6 · §12.7 · §12.8 · §12.12 · §17.6 ; S2_COMMON.md DX-69…DX-76 ; QUANTBT_RAG_DATA_COVERAGE.md §3 §4 §5",
          "runtime:           NOT_RUN · no tool was called and no runtime receipt exists; every count is a catalog count",
          "```", ""]
    L += ["Three coverage levels of V11 §12.6 are kept apart: this report is the catalog level plus the evaluation "
          "plan. Retrieval coverage and prompt coverage exist only per real receipt, so their columns read `NOT_RUN`.", ""]

    # 1 denominator
    L += ["## 1. Denominator", "", "```text",
          f"contracts {len(m['contracts'])}",
          "component_schemas {} reached {} request_only {} parameter_only {} unreferenced {}".format(
              sum(c["component_schemas"] for c in cov.values()), sum(c["reached_from_responses"] for c in cov.values()),
              sum(len(c["request_body_only"]) for c in cov.values()), sum(len(c["parameter_only"]) for c in cov.values()),
              sum(len(c["unreferenced"]) for c in cov.values())),
          f"schema_paths {len(paths)} api {len(api)} artifact {len(art)}",
          f"classified {len(classified)} {pct(len(classified), len(paths))}",
          "states " + " ".join(f"{s} {sum(1 for f in rows if f['consumer_state'] == s)}" for s in STATES),
          f"placeholders {len(placeholders)}",
          f"strict_rule_pending_api {len(strict_pending)}",
          f"unresolved_items {len(m['unresolved'])} (external_refs {len(ext_refs)})",
          f"metric_vocabulary {len(m.get('metric_vocabulary', []))}",
          "```", "",
          f"{len(classified)} of {len(paths)} inventoried schema paths carry a consumer state. This is not a completeness "
          f"claim: {len(placeholders)} placeholder rows name families the baseline does not publish, "
          f"{sum(1 for f in rows if f['consumer_state'] == 'PUBLISHED_BUT_SEMANTICS_PENDING')} published paths still wait "
          f"for semantics and {len(ext_refs)} external refs stay unexpanded.", ""]

    # 2 states per group
    hdr = ["group", "fields"] + [ABBR[s] for s in STATES] + ["classified", "typed-absence rule"]
    trs, tot = [], collections.Counter()
    for g in groups:
        c = collections.Counter(f["consumer_state"] for f in g["fields"])
        ta = sum(1 for f in g["fields"] if TYPED in (f.get("availability_rule") or ""))
        gp = [f for f in g["fields"] if not f.get("placeholder")]
        cl = sum(1 for f in gp if f["consumer_state"] in STATES)
        trs.append([g["group"], len(g["fields"])] + [c[s] for s in STATES] + [pct(cl, len(gp)), ta])
        tot.update(c)
        tot["_n"] += len(g["fields"])
        tot["_ta"] += ta
    trs.append(["**total**", tot["_n"]] + [tot[s] for s in STATES] + [pct(len(classified), len(paths)), tot["_ta"]])
    L += ["## 2. Fields per consumer state per group", ""] + table(hdr, trs)
    L += ["", "`typed-absence rule` counts rows whose `availability_rule` names a sibling state that carries the absence "
          "(DETERMINISTIC cases assert this, HF-V11-05/07).", ""]

    # 3 read paths
    hdr = ["group", "tool(s)", "reader_operation present", "no reader (gap)", "read", "mixed", "command only", "artifact only",
           "reachable by a tool"]
    trs = []
    unreached_groups = []
    for g in groups:
        f_ = g["fields"]
        k = collections.Counter(f.get("operation_kind") for f in f_)
        present = sum(1 for f in f_ if ops_of(f))
        reach = sum(1 for f in f_ if set(ops_of(f)) & tool_ops)
        if reach == 0:
            unreached_groups.append(g["group"])
        trs.append([g["group"], ", ".join(f"`{t}`" for t in GROUP_TOOLS.get(g["group"], [])) or "NONE", present,
                    len(f_) - present, k["read"], k["mixed"], k["command"], k["artifact_internal"], f"{reach} ({pct(reach, len(f_))})"])
    L += ["## 3. Read path per group", ""] + table(hdr, trs)
    # S11-E1 (F5-07): the header's tool column now comes from the code registry (no [SUY RA] mapping left).
    L += ["", f"Groups without any field reachable by a tool: {', '.join(unreached_groups) if unreached_groups else 'none'} "
          "(a group whose operations are all typed PROTECTED_PRODUCER or COMMAND_NOT_A_READ reads 0 here; section 3.1 names each state). "
          f"Groups without a tool in the registry: {', '.join(g['group'] for g in groups if not GROUP_TOOLS.get(g['group'])) or 'none'}. "
          f"`{LEXICAL_TOOL}` reads a derived per-workspace index (DX-71), not an upstream operation.", ""]
    op_fields = collections.Counter()
    op_groups = collections.defaultdict(set)
    for g in groups:
        for f in g["fields"]:
            for op in ops_of(f):
                op_fields[op] += 1
                op_groups[op].add(g["group"])
    op_tool = collections.defaultdict(list)
    for t, ops in TOOL_OPERATIONS.items():
        for op in ops:
            op_tool[op].append(t)
    trs = []
    typed = collections.Counter()
    for op in sorted(op_fields):
        state = OPERATION_STATES.get(op)
        if op in op_tool:
            status = ", ".join(f"`{t}`" for t in op_tool[op])
            if state:
                status += f" · {state['state']} ({state['basis']})"
        elif state:
            status = f"{state['state']} ({state['basis']})"
            typed[state["state"]] += 1
        elif op.startswith("ARTIFACT_READER:"):
            status = "NO_CONSUMER_ROUTE (GAP-A2-03)"
        else:
            status = "UNTYPED (no tool and no typed state)"
        trs.append([f"`{op}`", op_fields[op], ", ".join(sorted(op_groups[op])), status])
    L += ["### 3.1 Upstream operations and the tool or typed state of each (code registry)", ""]
    L += table(["operation", "fields", "groups", "tool or typed state"], trs)
    no_tool = [op for op in sorted(op_fields) if op not in op_tool and op not in OPERATION_STATES and not op.startswith("ARTIFACT_READER:")]
    L += ["", f"{len(no_tool)} read operations have neither a tool nor a typed state"
          + (": " + ", ".join(f"`{o}`" for o in no_tool) if no_tool else "") + ". "
          + (f"Operations without a tool, by typed state: {', '.join(f'{k} {v}' for k, v in sorted(typed.items()))}. " if typed else "")
          + "A tool that names a PROTECTED_PRODUCER operation answers NOT_AVAILABLE_IN_PROCESS (BR-20).", ""]

    # 4 gaps
    trs = []
    for gid, owner, cat, rule, pred in GAP_RULES:
        per = collections.Counter(g["group"] for g in groups for f in g["fields"] if pred(f))
        trs.append([gid, owner, cat, rule, sum(per.values()), "; ".join(f"{k} {v}" for k, v in per.items())])
    for f in placeholders:
        trs.append([f.get("gap_ref") or "n/a", f.get("gap_owner") or "n/a", f.get("gap_category") or "n/a",
                    f"placeholder `{f['field_id']}`", 1, f["field_id"].split(".")[0]])
    L += ["## 4. Gap owners", ""] + table(["gap", "owner", "category", "rule or row", "fields", "per group"], trs)
    L += ["", "Owner T thanhvuong, Q Bobby QuantBT/platform, P Bobby provider bridge (no P row: Research data does not "
          "pass through the bridge).", ""]

    # 5 evaluation cases
    kinds = ["DETERMINISTIC", "RETRIEVAL"]
    trs, ktot = [], collections.Counter()
    for g in groups:
        c = collections.Counter(x["kind"] for x in g.get("evaluation_cases", []))
        ktot.update(c)
        trs.append([g["group"]] + [c[k] for k in kinds] + [sum(c.values()), "OK" if sum(c.values()) >= 3 else "BELOW_3"])
    trs.append(["**total**"] + [ktot[k] for k in kinds] + [sum(ktot.values()), ""])
    L += ["## 5. Evaluation cases (DX-73)", ""] + table(["group", "DETERMINISTIC", "RETRIEVAL", "total", ">= 3"], trs)
    backrefs = sum(1 for f in rows if f.get("evaluation_cases"))
    L += ["", f"{backrefs} manifest fields carry a back-reference to at least one case. Cases run in "
          "`apps/control-api/test/ai-native-rag-eval.spec.ts`: DETERMINISTIC cases assert the tool catalog has "
          "`expected_reader`, every referenced field exists and the absence fields name a typed absence; RETRIEVAL "
          "cases assert `expected_refs` resolve in the fixture and `expected_absence` does not.", ""]
    readers = collections.Counter(c["expected_reader"] for _, c in cases)
    rk = collections.defaultdict(collections.Counter)
    for _, c in cases:
        rk[c["expected_reader"]][c["kind"]] += 1
    L += ["### 5.1 Readers named by cases", ""]
    L += table(["expected_reader", "DETERMINISTIC", "RETRIEVAL", "in the registry"],
               [[f"`{r}`", rk[r]["DETERMINISTIC"], rk[r]["RETRIEVAL"],
                 "yes" if r in TOOL_OPERATIONS or r == LEXICAL_TOOL else "NO"] for r in sorted(readers)])
    hf = collections.defaultdict(list)
    for _, c in cases:
        for h in c.get("hf_v11", []):
            hf[h].append(c["id"])
    L += ["", "### 5.2 HF-V11 ids covered by cases", ""]
    L += table(["HF-V11", "cases", "ids"], [[h, len(v), ", ".join(v)] for h, v in sorted(hf.items())])
    bq = [(c.get("business_question"), g, c) for g, c in cases if c.get("business_question")]
    L += ["", "### 5.3 Business questions of V11 §12.8", ""]
    L += table(["row", "case", "group", "fixture", "question", "must not conclude"],
               [[b, c["id"], g, f"`{Path(c.get('fixture', '')).name}`", c["question"], c.get("must_not_conclude", "")]
                for b, g, c in sorted(bq, key=lambda x: x[0])])
    L += ["", "### 5.4 Case index", ""]
    L += table(["id", "kind", "group", "reader", "refs", "absence", "fixture", "HF-V11"],
               [[c["id"], c["kind"], g, f"`{c['expected_reader']}`", len(c["expected_refs"]), len(c.get("expected_absence") or []),
                 f"`{Path(c['fixture']).name}`" if c.get("fixture") else "manifest", " ".join(c.get("hf_v11", []))]
                for g, c in cases])
    L += [""]

    # 6 receipts
    L += ["## 6. Retrieval and prompt coverage (receipts)", ""]
    per_group = REGISTRY["measurements"]["retrieval"]["per_group"]
    L += table(["group", "tool(s)", "real READ_RECEIPT", "retrieval coverage", "prompt coverage", "code-measured reachable fields"],
               [[g["group"], ", ".join(f"`{t}`" for t in GROUP_TOOLS.get(g["group"], [])), "NOT_RUN", "NOT_RUN", "NOT_RUN",
                 per_group.get(g["group"], {}).get("reachable_share", "n/a")]
                for g in groups])
    L += ["", "A cell leaves `NOT_RUN` only with a Start Receipt and a real runtime `READ_RECEIPT` (V11 §3.1, DX-70); "
          "fixture receipts (`source_kind: FIXTURE`) never fill it.", ""]

    # 7 placeholders and PSP
    L += ["## 7. Families not published in scope", ""]
    L += table(["placeholder", "gap", "owner", "reason"],
               [[f"`{f['field_id']}`", f.get("gap_ref"), f.get("gap_owner"), f.get("availability_rule")] for f in placeholders])
    psp = collections.defaultdict(collections.Counter)
    for g in groups:
        for f in g["fields"]:
            if f["consumer_state"] == "PUBLISHED_BUT_SEMANTICS_PENDING":
                psp[g["group"]][f.get("field_type")] += 1
    types = sorted({t for c in psp.values() for t in c}, key=str)
    L += ["", "### 7.1 Semantics pending per group and field type (GAP-A2-01, owner Q)", ""]
    L += table(["group"] + [str(t) for t in types] + ["total"],
               [[g] + [psp[g][t] for t in types] + [sum(psp[g].values())] for g in [x["group"] for x in groups]])
    L += [""]

    # 8 unresolved
    cls = collections.Counter()
    for u in m["unresolved"]:
        r = u["reason"]
        cls["unreferenced component schema" if r.startswith("component schema not referenced") else
            "union-typed field" if r.startswith("anyOf/oneOf") else
            "external $ref" if "external $ref" in r else
            "opaque body" if r.startswith("opaque response body") else "producer-internal note"] += 1
    L += ["## 8. Unresolved items", ""] + table(["class", "items"], sorted(cls.items()))
    L += ["", "<details><summary>All unresolved items</summary>", ""]
    L += table(["item", "reason"], [[f"`{u['item']}`", u["reason"]] for u in m["unresolved"]])
    L += ["", "</details>", ""]

    # 9 exit gate
    L += ["## 9. Exit gate reading", "",
          f"- Catalog: {pct(len(classified), len(paths))} classified, with {len(placeholders)} missing families, "
          f"{len(ext_refs)} unexpanded external refs and {sum(1 for f in rows if f['consumer_state'] == 'PUBLISHED_BUT_SEMANTICS_PENDING')} "
          "semantics-pending paths open; the catalog is not called complete.",
          f"- Readers: {len(no_tool)} read operations without a tool or a typed state; "
          f"{sum(typed.values())} without a tool carry a typed state (section 3.1).",
          f"- Evaluation: {sum(ktot.values())} cases ({ktot['DETERMINISTIC']} DETERMINISTIC, {ktot['RETRIEVAL']} RETRIEVAL); "
          "the research-quality layer of V11 §12.12 needs reviewer samples and is not in this manifest.",
          "- Receipts: NOT_RUN for every group.", ""]
    while L and L[-1] == "":
        L.pop()  # S11-E1: exactly one final newline
    return "\n".join(L) + "\n", {
        "sha16": sha[:16], "mapping_version": m.get("mapping_version"), "fields": len(rows), "paths": len(paths),
        "classified": len(classified), "placeholders": len(placeholders), "cases": sum(ktot.values()),
        "deterministic": ktot["DETERMINISTIC"], "retrieval": ktot["RETRIEVAL"], "no_tool_ops": len(no_tool),
        "unreached_groups": unreached_groups, "backrefs": backrefs,
    }


def main():
    raw = MANIFEST.read_bytes()
    text, s = build(raw)
    if CHECK:
        same = OUT.exists() and OUT.read_text() == text
        print("check", "OK" if same else "DIFFERS", OUT)
        sys.exit(0 if same else 1)
    OUT.write_text(text)
    print(f"wrote {OUT} ({text.count(chr(10))} lines)")
    print(f"manifest sha256-16 {s['sha16']} mapping_version {s['mapping_version']}")
    print(f"fields {s['fields']} schema_paths {s['paths']} classified {s['classified']} placeholders {s['placeholders']}")
    print(f"evaluation_cases {s['cases']} (DETERMINISTIC {s['deterministic']}, RETRIEVAL {s['retrieval']}); fields with back-refs {s['backrefs']}")
    print(f"read operations without a tool or a typed state {s['no_tool_ops']}; groups unreachable by any tool: {s['unreached_groups'] or 'none'}")
    print("receipts NOT_RUN")


if __name__ == "__main__":
    main()
