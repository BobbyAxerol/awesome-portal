"""A2 builder: quantbt_rag_field_manifest.json from the research openapi files.

Run: python3 -I build_manifest.py <SNAP root> <output json> [options]
Pure stdlib, read-only on SNAP.

Optional arguments (R2 re-diff 2026-10-22; with none of them the output is the
0.1.0 build of d3d99f26, byte for byte):
  --openapi-dir DIR       research-*.openapi.json directory; default <SNAP root>/packages/contracts/openapi
  --source-commit SHA     value written to manifest.source_commit; default d3d99f26
  --mapping-version VER   value written to manifest.mapping_version; default 0.1.0
  --expect-files N        assert this many research openapi files; default 17; 0 disables the check
  --keep-evaluation-cases PATH
                          S2-D1 (2026-10-22): carry the hand-curated layer of an existing manifest
                          into the new build: `status_detail`, `generated_by`, every group's
                          `evaluation_cases` (DX-73), and the derived per-field `evaluation_cases`
                          back-references (case ids whose expected_refs / expected_absence /
                          manifest_fields name the field). A case that names a field_id absent
                          from the new build stops the run (exit 3) and nothing is written.
                          Without this option the output is unchanged (0.1.0 / 0.2.0 bytes).
  --expand-external       A3-C (C6, 2026-11-03): expand an external $ref whose target file is in the tree
                          (relative to the openapi file), inlining the target's $defs as components named
                          <file stem>__<def>; refs inside the target follow it. Without this option external
                          refs stay opaque (GAP-A2-02), so earlier builds are unchanged byte for byte.
  --bind-opaque SPEC      A3-C (C6): SPEC = <openapi file>#<json pointer>=<ref>[|<ref>...]; the opaque object at the
                          pointer is replaced by oneOf of the refs (each an external file present in the tree), keeping
                          its description. Use it only where the published description names the document (for
                          RunRequestedSpec.requested_spec: "Exactly the research.requested-spec.v1 document", and
                          the zod ResearchRequestedSpecSchema admits v1 and v2). Needs --expand-external.
Baseline build: python3 -I build_manifest.py <pristine7818> quantbt_rag_field_manifest.json \
  --source-commit 7818d5631e0da37563bca5715fd46d40b66ef1de --mapping-version 0.2.0 --expect-files 23
Eval-preserving build (0.3.0): python3 -I build_manifest.py <pristine7818> <out> \
  --source-commit 7818d5631e0da37563bca5715fd46d40b66ef1de --mapping-version 0.3.0 --expect-files 23 \
  --keep-evaluation-cases quantbt_rag_field_manifest.json
"""
import json
import re
import sys
from pathlib import Path


def _opt(name, default):
    if name in sys.argv:
        i = sys.argv.index(name)
        value = sys.argv[i + 1]
        del sys.argv[i:i + 2]
        return value
    return default


OPENAPI_DIR = _opt("--openapi-dir", None)
SOURCE_COMMIT = _opt("--source-commit", "d3d99f26")
MAPPING_VERSION = _opt("--mapping-version", "0.1.0")
EXPECT_FILES = int(_opt("--expect-files", "17"))
KEEP_EVAL = _opt("--keep-evaluation-cases", None)
EXPAND_EXTERNAL = "--expand-external" in sys.argv
if EXPAND_EXTERNAL:
    sys.argv.remove("--expand-external")
BIND_OPAQUE = []
while "--bind-opaque" in sys.argv:
    BIND_OPAQUE.append(_opt("--bind-opaque", None))
if "--help" in sys.argv or "-h" in sys.argv or len(sys.argv) < 3:
    print(__doc__)
    sys.exit(0 if ("--help" in sys.argv or "-h" in sys.argv) else 2)
SNAP = Path(sys.argv[1])
OUT = Path(sys.argv[2])
OAPI = Path(OPENAPI_DIR) if OPENAPI_DIR else SNAP / "packages/contracts/openapi"
REG_TS = "apps/control-api/src/research/evidence-metric-registry.ts"
CS_ART = "apps/portal/backend/src/portal_api/services/current_source_artifacts.py"
WI_ART = "apps/portal/backend/src/portal_api/services/research_whatif_retention.py"
RR_ART = "apps/portal/backend/src/portal_api/services/research_retained_receipt.py"
EM_PY = "apps/portal/backend/src/portal_api/services/research_evidence_metrics.py"
QS_PY = "apps/portal/backend/src/portal_api/adapters/quantbt_summary.py"
RA_PY = "apps/portal/backend/src/portal_api/services/research_artifacts.py"

GROUPS = [
    ("alpha_source_version", "Alpha/source/version"),
    ("runtime_capabilities", "Runtime/capabilities"),
    ("data_requested_spec", "Data and requested spec"),
    ("run_library_progress", "Run library/progress"),
    ("evidence_claims", "Evidence/claims"),
    ("split_folds", "Split/folds"),
    ("search_trials", "Search/trials"),
    ("freeze_selection", "Freeze/selection"),
    ("execution_replay_native", "Execution/replay/native facts"),
    ("series_episodes", "Series/episodes"),
    ("compare_lineage", "Compare/lineage"),
    ("reports_artifacts_metadata", "Reports/artifacts/metadata"),
]
GROUP_LABEL = dict(GROUPS)

OP_GROUP = {
    "researchAlphaRegistryListV1": "alpha_source_version",
    "researchAlphaImportParseV1": "alpha_source_version",
    "researchAlphaImportGatesV1": "alpha_source_version",
    "researchAlphaImportRegisterV1": "alpha_source_version",
    "researchAlphaActivateV1": "alpha_source_version",
    "researchAttemptLineageGetV1": "compare_lineage",
    "researchCompareGetV1": "compare_lineage",
    "researchCurrentSourceEvidenceGetV1": "evidence_claims",
    "researchCurrentSourceEvidenceSeriesGetV1": "series_episodes",
    "researchCurrentSourceSplitGetV1": "split_folds",
    "researchCurrentSourceSearchGetV1": "search_trials",
    "researchCurrentSourceFreezeGetV1": "freeze_selection",
    "researchCurrentSourceWhatIfEvaluatePostV1": "freeze_selection",
    "researchCurrentSourceReplayGetV1": "execution_replay_native",
    "researchCurrentSourceReplayTransitionsGetV1": "execution_replay_native",
    "researchCurrentSourceReplayChildAuditGetV1": "execution_replay_native",
    "researchEvidenceHubGetV1": "evidence_claims",
    "researchEvidenceSeriesGetV1": "series_episodes",
    "researchJourneyGetV1": "runtime_capabilities",
    "researchEngineAtlasGetV1": "runtime_capabilities",
    "researchFreezeDetailGetV1": "freeze_selection",
    "researchFreezeVerifyPostV1": "freeze_selection",
    "researchPreflightCreateV1": "runtime_capabilities",
    "researchPreflightGetV1": "runtime_capabilities",
    "researchDatasetCatalogGetV1": "data_requested_spec",
    "researchProgressGetV1": "run_library_progress",
    "researchProgressStreamV1": "run_library_progress",
    "researchProgressConsoleGetV1": "run_library_progress",
    "researchRunRequestedSpecGetV1": "data_requested_spec",
    "researchProgressCancelV1": "run_library_progress",
    "researchReleaseCandidatePublicationGetV1": "reports_artifacts_metadata",
    "researchReleaseCandidatePublishV1": "reports_artifacts_metadata",
    "researchReleaseCandidateComposeGetV1": "reports_artifacts_metadata",
    "researchReleaseCandidateDraftPatchV1": "reports_artifacts_metadata",
    "researchReleaseCandidateLocalSealCreateV1": "reports_artifacts_metadata",
    "researchReleaseCandidatePackGetV1": "reports_artifacts_metadata",
    "researchReplayDetailGetV1": "execution_replay_native",
    "researchReportDetailGetV1": "reports_artifacts_metadata",
    "researchReportExportCreateV1": "reports_artifacts_metadata",
    "researchReportExportStatusGetV1": "reports_artifacts_metadata",
    "researchReportExportDownloadGetV1": "reports_artifacts_metadata",
    "researchRunCreateV1": "run_library_progress",
    "researchP04DeltaBindingInstallV1": "runtime_capabilities",
    "researchRunLibraryListV1": "run_library_progress",
    "researchRunLibrarySparklineV1": "series_episodes",
    "researchSearchDetailGetV1": "search_trials",
    "researchSplitDetailGetV1": "split_folds",
}
# R2 2026-10-22: the 16 operations added between d3d99f26 and 7818d563. Placed by
# judgement from path and response root, so every one is also in OP_GROUP_INFERRED.
OP_GROUP_R2 = {
    "researchAlphaVersionPublicationGetV1": "reports_artifacts_metadata",
    "researchChildAuditCompanionGetV1": "execution_replay_native",
    "researchDatasetCatalogGetV2": "data_requested_spec",
    "researchDatasetSymbolsGetV1": "data_requested_spec",
    "researchDatasetBarMetadataGetV1": "data_requested_spec",
    "researchDeclarationEstimatePostV1": "data_requested_spec",
    "researchFixedReplayObservationsGetV1": "execution_replay_native",
    "researchLinkedFinalAuditGetV1": "reports_artifacts_metadata",
    "researchLinkedFinalAuditCreateV1": "reports_artifacts_metadata",
    "researchNativeExecutionRecordsGetV1": "execution_replay_native",
    "researchRunVersionOptionsGetV1": "runtime_capabilities",
    "researchRunSetupOptionsGetV1": "runtime_capabilities",
    "researchRunWindowSuggestionPostV1": "runtime_capabilities",
    "researchWindowAnalyticsGetV1": "evidence_claims",
    "researchWindowObservationsGetV1": "series_episodes",
    "researchWindowCompareGetV1": "compare_lineage",
}
OP_GROUP.update(OP_GROUP_R2)
# Group placed by judgement, not by a SNAP or V11 locator.
OP_GROUP_INFERRED = {"researchJourneyGetV1", "researchP04DeltaBindingInstallV1", "researchRunCreateV1"} | set(OP_GROUP_R2)

CONTRACT_DEFAULT_SCOPE = {
    "alpha-import": "alpha", "attempt-lineage": "alpha", "compare": "alpha",
    "foundation": "platform",
}

# ---------------------------------------------------------------- registry
reg_lines = (SNAP / REG_TS).read_text().splitlines()
REG_KEYS = {}
for i, line in enumerate(reg_lines, 1):
    m = re.search(r'key: "([A-Z_]+)"', line)
    if m and "definitionId" in line + (reg_lines[i] if i < len(reg_lines) else ""):
        REG_KEYS.setdefault(m.group(1), i)
    m = re.search(r'^\s*key: "([A-Z_]+)", sourceField', line)
    if m:
        REG_KEYS.setdefault(m.group(1), i)
for i, line in enumerate(reg_lines, 1):
    for m in re.finditer(r'key: "([A-Z_]+)"', line):
        REG_KEYS.setdefault(m.group(1), i)


def reg_vocab():
    out = []
    cur = None
    for i, line in enumerate(reg_lines, 1):
        m = re.search(r'key: "([A-Z_]+)"(?:, sourceField: "([a-z_]+)")?, label: "([^"]+)", unit: "([A-Z]+)", scope: "([A-Z_]+)", frequency: "([A-Z_]+)"', line)
        if m:
            cur = {"key": m.group(1), "source_field": m.group(2), "label": m.group(3), "unit": m.group(4),
                   "scope": m.group(5), "frequency": m.group(6), "locator": f"SNAP:{REG_TS}:{i}"}
            out.append(cur)
            continue
        if cur is not None:
            m2 = re.search(r'origin: "([A-Z_]+)", definitionId: "([^"]+)"', line)
            if m2 and "origin" not in cur:
                cur["origin"], cur["definition_id"] = m2.group(1), m2.group(2)
            m3 = re.search(r'sourceLocator: (null|"[^"]+")', line)
            if m3 and "source_locator" not in cur:
                cur["source_locator"] = None if m3.group(1) == "null" else m3.group(1).strip('"')
    reg_version = None
    for i, line in enumerate(reg_lines, 1):
        if "RESEARCH_METRIC_DEFINITIONS_V1:" in line:
            reg_version = "v1"
        elif "RESEARCH_METRIC_DEFINITIONS:" in line:
            reg_version = "v2"
        elif "RESEARCH_PERFORMANCE_METRIC_DEFINITIONS:" in line:
            reg_version = "v3"
        for item in out:
            if item["locator"].endswith(f":{i}"):
                item["registry_version"] = ("research.metric-registry." + reg_version) if reg_version else "research.metric-registry.v1+v2 (sharedTail)"
    return out


# ---------------------------------------------------------------- helpers
def short(fname):
    return fname[len("research-"):-len(".openapi.json")]


def line_of(relpath, needle, start=1):
    for i, line in enumerate((SNAP / relpath).read_text().splitlines(), 1):
        if i >= start and needle in line:
            return i
    return None


DEC_SAMPLES_OK = ["1.5", "-0.25", "0", "12"]


def classify_pattern(pat):
    try:
        rx = re.compile(pat)
    except re.error:
        return None
    ok = [bool(rx.fullmatch(s)) for s in DEC_SAMPLES_OK]
    bad = bool(rx.fullmatch("abc")) or bool(rx.fullmatch("A1"))
    if bad:
        return None
    if all(ok):
        return "decimal"
    if ok[3] and not ok[0] and not ok[1]:
        return "intstring"
    return None


REF_NAME_RX = re.compile(r"(^|_)(id|ids|digest|digests|ref|refs|locator|cursor|etag|href|revision|token|sha256|key)$")
TS_NAME_RX = re.compile(r"(_utc_ms|_at_ms|_at|_ms_utc|_utc)$")
DISPLAY_NAMES = {"label", "message", "copy", "text", "title", "display_label", "name", "detail", "summary",
                 "reason", "description", "headline", "note", "caption", "hint", "display_name", "explanation"}
UNIT_SUFFIX = [("_fraction", "fraction"), ("_utc_ms", "utc_ms"), ("_ms", "ms"), ("_count", "count"),
               ("_bps", "bps"), ("_pct", "percent"), ("_percent", "percent"), ("_days", "days"),
               ("_bars", "bars"), ("_bytes", "bytes"), ("_seconds", "seconds")]


EXTERNAL_REFS = set()
EXPANDED_REFS = set()  # A3-C (C6): (openapi file, external ref) expanded by --expand-external
EXPANDED_FROM = {}  # A3-C (C6): inlined component name -> "<schema file>#/$defs/<name>"


def _pointer(doc, pointer):
    target = doc
    for part in [p.replace("~1", "/").replace("~0", "~") for p in pointer.lstrip("/").split("/") if p]:
        target = target[part]
    return target


def expand_external(doc, fname, base_dir):
    """A3-C (C6): inline every external $ref whose file is in the tree; returns the doc (copied) with local refs only."""
    doc = json.loads(json.dumps(doc))
    schemas = doc.setdefault("components", {}).setdefault("schemas", {})
    for spec in BIND_OPAQUE:
        target_file, rest = spec.split("#", 1)
        if target_file != fname:
            continue
        pointer, refs = rest.split("=", 1)
        parent_ptr, key = pointer.rsplit("/", 1)
        parent = _pointer(doc, parent_ptr)
        node = parent[key]
        assert node.get("type") == "object" and "properties" not in node, f"--bind-opaque {spec}: not an opaque object"
        parent[key] = {**({"description": node["description"]} if "description" in node else {}),
                       "oneOf": [{"$ref": ref} for ref in refs.split("|")]}
    loaded = {}

    def local_name(path, defname):
        stem = path.name.split(".schema.json")[0].split(".json")[0].replace("-", "_").replace(".", "_")
        return f"{stem}__{defname}" if defname else stem

    def inline(path):
        """Load an external file once; copy its $defs (and itself) into components with rewritten refs."""
        if path in loaded:
            return
        loaded[path] = True
        ext = json.loads(path.read_text())

        def rewrite(node):
            if isinstance(node, dict):
                out = {}
                for k, v in node.items():
                    if k == "$ref" and isinstance(v, str):
                        out[k] = ref_of(path.parent, v, path)
                    elif k in ("$schema", "$id", "$defs"):
                        continue
                    else:
                        out[k] = rewrite(v)
                return out
            if isinstance(node, list):
                return [rewrite(x) for x in node]
            return node

        for defname, d in (ext.get("$defs") or {}).items():
            schemas[local_name(path, defname)] = {**rewrite(d), "x-expanded-from": f"{path.name}#/$defs/{defname}"}
            EXPANDED_FROM[local_name(path, defname)] = f"{path.name}#/$defs/{defname}"
        schemas[local_name(path, None)] = {**rewrite(ext), "x-expanded-from": path.name}
        EXPANDED_FROM[local_name(path, None)] = path.name

    def ref_of(base, ref, current=None):
        if ref.startswith("#/$defs/") and current is not None:
            return f"#/components/schemas/{local_name(current, ref.split('/')[-1])}"
        if ref.startswith("#"):
            return ref
        file_part, _, frag = ref.partition("#")
        path = (base / file_part).resolve()
        if not path.exists():
            return ref
        inline(path)
        if frag.startswith("/$defs/"):
            return f"#/components/schemas/{local_name(path, frag.split('/')[-1])}"
        return f"#/components/schemas/{local_name(path, None)}"

    def walk(node):
        if isinstance(node, dict):
            for k, v in list(node.items()):
                if k == "$ref" and isinstance(v, str) and not v.startswith("#"):
                    new = ref_of(base_dir, v)
                    if new != v:
                        EXPANDED_REFS.add((fname, v))
                        node[k] = new
                else:
                    walk(v)
        elif isinstance(node, list):
            for x in node:
                walk(x)

    walk({k: v for k, v in doc.items() if k != "components"})
    walk(doc["components"])
    return doc


class Ctx:
    def __init__(self, fname, doc):
        self.fname = fname
        self.doc = doc
        self.schemas = doc.get("components", {}).get("schemas", {})


def resolve(ctx, node):
    """Return (node, refname, pointer); follows $ref chains, keeps the first schema name."""
    first = None
    ptr0 = None
    while isinstance(node, dict) and "$ref" in node:
        node, nm, ptr = resolve1(ctx, node)
        first = first or nm
        ptr0 = ptr0 or ptr
        if "x-external-ref" in node:
            break
    return node, first, ptr0


def resolve1(ctx, node):
    if isinstance(node, dict) and "$ref" in node:
        ref = node["$ref"]
        if not ref.startswith("#/"):
            EXTERNAL_REFS.add((ctx.fname, ref))
            return {"x-external-ref": ref}, None, ref
        parts = ref[2:].split("/")
        target = ctx.doc
        for p in parts:
            target = target[p]
        return target, parts[-1] if parts[-2] == "schemas" else None, ref
    return node, None, None


def is_null(n):
    return isinstance(n, dict) and (n.get("type") == "null" or n.get("const", 1) is None and "const" in n)


def leaf_info(ctx, node, name, refname):
    """field_type, extra notes, enum values."""
    enum = None
    if "x-external-ref" in node:
        return "object", None
    if "const" in node:
        return "enum", [node["const"]]
    if "enum" in node:
        return "enum", list(node["enum"])
    t = node.get("type")
    if isinstance(t, list):
        nn = [x for x in t if x != "null"]
        t = nn[0] if nn else "null"
    nm = name or ""
    if refname in ("UtcMs", "UtcMilliseconds") or (t == "integer" and TS_NAME_RX.search(nm)):
        return "timestamp", enum
    if refname in ("ExactDecimal", "Decimal"):
        return "decimal_string", enum
    if t == "string":
        if node.get("format") in ("date-time", "date"):
            return "timestamp", enum
        pc = classify_pattern(node["pattern"]) if "pattern" in node else None
        if pc == "decimal":
            return "decimal_string", enum
        if pc == "intstring":
            return "decimal_string", ["INTEGER_STRING"]
        if refname in ("RunId", "WorkspaceId", "Digest", "Revision", "OpaqueCursor") or REF_NAME_RX.search(nm):
            return "ref", enum
        return "string", enum
    if t == "integer":
        return "integer", enum
    if t == "number":
        return "number", enum
    if t == "boolean":
        return "boolean", enum
    if t == "array":
        return "array", enum
    if t == "object" or "properties" in node or "additionalProperties" in node:
        return "object", enum
    if t == "null":
        return "null", enum
    return None, enum


TYPE_PRIORITY = ["decimal_string", "enum", "timestamp", "ref", "integer", "number", "boolean", "string",
                 "array", "object", "null", None]


class Walker:
    def __init__(self):
        self.entries = {}  # key -> entry
        self.reached = {}  # fname -> set(schema names)

    def emit(self, key, data):
        e = self.entries.get(key)
        if e is None:
            self.entries[key] = data
            return
        # merge (union variants / same root from several operations)
        for op in data["_ops"]:
            if op not in e["_ops"]:
                e["_ops"].append(op)
        for o in data["_owners"]:
            if o not in e["_owners"]:
                e["_owners"].append(o)
        if data["_type"] != e["_type"]:
            e.setdefault("_union_types", {e["_type"]})
            e["_union_types"].add(data["_type"])
            if TYPE_PRIORITY.index(data["_type"]) < TYPE_PRIORITY.index(e["_type"]):
                e["_type"] = data["_type"]
        e["_required"] = e["_required"] and data["_required"]
        e["_nullable"] = e["_nullable"] or data["_nullable"]
        if not e["_desc"] and data["_desc"]:
            e["_desc"] = data["_desc"]
        if data.get("_enum"):
            ev = e.get("_enum") or []
            e["_enum"] = ev + [x for x in data["_enum"] if x not in ev]
        e["_deprecated"] = e["_deprecated"] or data["_deprecated"]
        e["_map"] = e["_map"] or data["_map"]
        if data.get("_registry") and not e.get("_registry"):
            e["_registry"] = data["_registry"]
        e["_unit_sibling"] = e["_unit_sibling"] or data["_unit_sibling"]
        e["_absence"] = sorted(set(e["_absence"]) | set(data["_absence"]))

    def flatten(self, ctx, node, stack, seen_desc=None):
        """Flatten composition: returns list of (resolved node, refname, desc_ptr, nullable, owner_names)."""
        out = []
        if not isinstance(node, dict):
            # boolean schema (true = any JSON value)
            return [({"type": "object", "additionalProperties": True, "x-any": True}, None, None, False, [], False)]
        node_r, refname, ptr = resolve(ctx, node)
        desc = None
        if isinstance(node, dict) and node.get("description"):
            desc = ("inline", node["description"])
        if refname:
            self.reached.setdefault(ctx.fname, set()).add(refname)
            if refname in stack:
                return [(node_r, refname, desc, False, [refname], True)]
            if node_r.get("description") and not desc:
                desc = (f"#/components/schemas/{refname}/description", node_r["description"])
            stack = stack + [refname]
        branches = None
        if "anyOf" in node_r or "oneOf" in node_r:
            branches = node_r.get("anyOf") or node_r.get("oneOf")
        if branches is not None:
            nullable = any(is_null(b) for b in branches)
            nonnull = [b for b in branches if not is_null(b)]
            for b in nonnull:
                for (n2, r2, d2, nl2, own2, rec2) in self.flatten(ctx, b, stack):
                    out.append((n2, r2 or refname, d2 or desc, nl2 or nullable, ([refname] if refname else []) + own2, rec2))
            if not nonnull:
                out.append(({"type": "null"}, refname, desc, True, [refname] if refname else [], False))
            # sibling keywords next to anyOf (rare)
            rest = {k: v for k, v in node_r.items() if k not in ("anyOf", "oneOf", "description")}
            if rest.get("properties"):
                out.append((rest, refname, desc, nullable, [refname] if refname else [], False))
            return out
        if "allOf" in node_r:
            merged = {"type": "object", "properties": {}, "required": []}
            owners = [refname] if refname else []
            for b in node_r["allOf"]:
                for (n2, r2, d2, nl2, own2, rec2) in self.flatten(ctx, b, stack):
                    merged["properties"].update(n2.get("properties", {}))
                    merged["required"] += n2.get("required", [])
                    for k in ("additionalProperties", "type", "items", "enum", "const", "pattern"):
                        if k in n2 and k not in merged.get("_set", ()):
                            if k == "type" and n2[k] == "object":
                                continue
                            merged[k] = n2[k]
                    owners += own2
                    if not desc and d2:
                        desc = d2
            for k in ("properties", "required"):
                if k in node_r:
                    if k == "properties":
                        merged["properties"].update(node_r["properties"])
                    else:
                        merged["required"] += node_r["required"]
            if not merged["properties"]:
                merged.pop("properties")
                if merged.get("type") == "object" and len(merged) <= 2:
                    pass
            return [(merged, refname, desc, False, owners, False)]
        return [(node_r, refname, desc, isinstance(node_r.get("type"), list) and "null" in node_r["type"],
                 [refname] if refname else [], False)]

    def walk(self, ctx, node, path, name, required, root, stack, ops, owner_ptr, parent_props, depth=0, rel="$"):
        variants = self.flatten(ctx, node, stack)
        for (n, refname, desc, nullable, owners, recursive) in variants:
            ftype, enum = leaf_info(ctx, n, name, refname)
            if ftype is None:
                ftype = "object" if "properties" in n else "string"
            is_map = ftype == "object" and bool(n.get("additionalProperties")) and not n.get("properties")
            if is_map and isinstance(n.get("additionalProperties"), dict):
                vnode, vref, _ = resolve(ctx, n["additionalProperties"])
                if vref:
                    self.reached.setdefault(ctx.fname, set()).add(vref)
                    self.mark_reached(ctx, vnode, set(stack))
            registry = None
            unit_sibling = False
            if parent_props is not None:
                keyprop = parent_props.get("key")
                if keyprop is not None:
                    kr, _, _ = resolve(ctx, keyprop)
                    kenum = kr.get("enum") or []
                    hit = [k for k in kenum if k in REG_KEYS]
                    if hit:
                        registry = hit
                if name in ("value", "value_decimal") and "unit" in parent_props:
                    unit_sibling = True
            # typed absence vocabulary: sibling availability/state with enum
            absence = []
            if parent_props is not None:
                for sib in ("availability", "state", "status"):
                    if sib in parent_props and sib != name:
                        sr, _, _ = resolve(ctx, parent_props[sib])
                        cand = sr
                        if "properties" in sr and "state" in sr["properties"]:
                            cand, _, _ = resolve(ctx, sr["properties"]["state"])
                        if "enum" in cand:
                            absence = [f"{sib}:{v}" for v in cand["enum"]]
                            break
            if path != "$" or "x-external-ref" in n or "x-expanded-from" in n:  # A3-C (C6): an expanded body keeps its body row
                key = (ctx.fname, root, path)
                self.emit(key, {
                    "_file": ctx.fname, "_root": root, "_path": path, "_name": name, "_type": ftype,
                    "_enum": enum, "_desc": desc, "_required": required, "_nullable": nullable,
                    "_ops": list(ops), "_owners": [o for o in owners if o] or [owner_ptr],
                    "_owner_ptr": owner_ptr, "_owner_rel": rel, "_deprecated": bool(n.get("deprecated")) or bool(
                        isinstance(node, dict) and node.get("deprecated")),
                    "_map": is_map, "_registry": registry, "_unit_sibling": unit_sibling,
                    "_absence": absence, "_recursive": recursive, "_external": n.get("x-external-ref"),
                    "_map_value": (resolve(ctx, n["additionalProperties"])[1] or
                                   n["additionalProperties"].get("type") if isinstance(n.get("additionalProperties"), dict) else None) if is_map else None,
                })
            if recursive or is_map:
                continue
            props = n.get("properties") or {}
            req = set(n.get("required") or [])
            ownername = refname or owner_ptr
            base_rel = "$" if refname else rel
            for pname, pnode in props.items():
                self.walk(ctx, pnode, f"{path}.{pname}", pname, pname in req, root, stack + ([refname] if refname and refname not in stack else []),
                          ops, ownername, props, depth + 1, f"{base_rel}.{pname}")
            if ftype == "array" and "items" in n:
                self.walk(ctx, n["items"], f"{path}[*]", name, True, root,
                          stack + ([refname] if refname and refname not in stack else []), ops, ownername, None, depth + 1, f"{base_rel}[*]")

    def mark_reached(self, ctx, node, seen):
        if isinstance(node, dict):
            if "$ref" in node:
                nm = node["$ref"].split("/")[-1]
                if node["$ref"].startswith("#/components/schemas/"):
                    # R2: a ref may point inside a schema (#/components/schemas/X/properties/y);
                    # the reached schema is X and the walk follows the full pointer.
                    parts = node["$ref"][2:].split("/")
                    nm = parts[2]
                    self.reached.setdefault(ctx.fname, set()).add(nm)
                    if node["$ref"] not in seen:
                        seen.add(node["$ref"])
                        target = ctx.doc
                        for part in parts:
                            target = target[part]
                        self.mark_reached(ctx, target, seen)
                return
            for v in node.values():
                self.mark_reached(ctx, v, seen)
        elif isinstance(node, list):
            for v in node:
                self.mark_reached(ctx, v, seen)


def collect_refs(ctx, node, acc):
    if isinstance(node, dict):
        if "$ref" in node and node["$ref"].startswith("#/components/schemas/"):
            nm = node["$ref"].split("/")[3]  # R2: schema name, also for refs that point inside a schema
            if nm not in acc:
                acc.add(nm)
                collect_refs(ctx, ctx.schemas[nm], acc)
        for v in node.values():
            collect_refs(ctx, v, acc)
    elif isinstance(node, list):
        for v in node:
            collect_refs(ctx, v, acc)


# ---------------------------------------------------------------- main walk
walker = Walker()
PARAM_REFS = {}
files = sorted(OAPI.glob("research-*.openapi.json"))
assert EXPECT_FILES == 0 or len(files) == EXPECT_FILES, len(files)
contracts = {}
request_refs = {}
op_meta = {}
for f in files:
    doc = json.loads(f.read_text())
    own_components = len(doc.get("components", {}).get("schemas", {}))
    if EXPAND_EXTERNAL:
        doc = expand_external(doc, f.name, f.parent)  # A3-C (C6)
    ctx = Ctx(f.name, doc)
    contracts[f.name] = {"title": doc["info"]["title"], "version": doc["info"]["version"],
                         "component_schemas": own_components}
    req_acc = set()
    param_acc = set()
    collect_refs(ctx, doc.get("components", {}).get("parameters", {}), param_acc)
    PARAM_REFS[f.name] = param_acc
    for p, ops in doc["paths"].items():
        for m, o in ops.items():
            if m not in ("get", "post", "put", "patch", "delete"):
                continue
            opid = o["operationId"]
            params = []
            for x in o.get("parameters", []) + ops.get("parameters", []):
                if "$ref" in x:
                    x = doc["components"]["parameters"][x["$ref"].split("/")[-1]]
                params.append(x["name"])
            op_meta[opid] = {"file": f.name, "method": m.upper(), "path": p,
                             "kind": "read" if m == "get" else "command", "workspace_param": "workspace_id" in params}
            if "requestBody" in o:
                collect_refs(ctx, o["requestBody"], req_acc)
            for code, r in o.get("responses", {}).items():
                if "$ref" in r:
                    r = doc["components"]["responses"][r["$ref"].split("/")[-1]]
                for ct, c in (r.get("content") or {}).items():
                    sch = c.get("schema")
                    if not sch:
                        continue
                    if "$ref" in sch:
                        root = sch["$ref"].split("/")[-1]
                    elif any(k in sch for k in ("oneOf", "anyOf")) and all("$ref" in b for b in (sch.get("oneOf") or sch.get("anyOf"))):
                        root = "|".join(b["$ref"].split("/")[-1] for b in (sch.get("oneOf") or sch.get("anyOf")))
                    elif sch.get("type") in ("string",) or sch == {"type": "object"}:
                        root = f"{opid}.{code}.{ct.split('/')[-1]}"
                    else:
                        root = f"{opid}.{code}.inline"
                    if root.endswith(".csv") or sch.get("type") == "string" or sch == {"type": "object"}:
                        # opaque body (csv/sse text/object download): one entry
                        key = (f.name, root, "$body")
                        walker.emit(key, {
                            "_file": f.name, "_root": root, "_path": "$body", "_name": None,
                            "_type": "string" if sch.get("type") == "string" else "object", "_enum": None,
                            "_desc": None, "_required": True, "_nullable": False, "_ops": [f"{opid}:{code}"],
                            "_owners": [root], "_owner_ptr": root, "_deprecated": False,
                            "_map": sch == {"type": "object"}, "_registry": None, "_unit_sibling": False,
                            "_absence": [], "_recursive": False, "_map_value": None, "_opaque": ct})
                        continue
                    walker.mark_reached(ctx, sch, set())
                    walker.walk(ctx, sch, "$", None, True, root, [], [f"{opid}:{code}"], root, None)
                sse = r.get("x-sse-event-schemas")
                if sse:
                    for ev, sch in sse.items():
                        root = sch["$ref"].split("/")[-1]
                        walker.mark_reached(ctx, sch, set())
                        walker.walk(ctx, sch, "$", None, True, root, [], [f"{opid}:{code}:{ev}"], sch["$ref"].split("/")[-1], None)
            # o.get x-sse at op level too
    request_refs[f.name] = req_acc

# ---------------------------------------------------------------- entries
def group_of(entry):
    ops = [o.split(":")[0] for o in entry["_ops"]]
    ok = [o for o in ops if o in OP_GROUP]
    # prefer 2xx-success op of a read
    succ = [o.split(":")[0] for o in entry["_ops"] if o.split(":")[1].startswith("2")]
    pick = (succ or ok)[0]
    return OP_GROUP[pick], pick


def scope_of(entry, contract_short, group):
    toks = re.split(r"[.\[\]*$]+", entry["_path"]) + [o.lower() for o in entry["_owners"] if o]
    toks = [t.lower() for t in toks if t]
    for t in reversed(toks):
        if "trial" in t or "candidate" in t:
            return "trial"
        if "fold" in t:
            return "fold"
        if "attempt" in t:
            return "attempt"
        if "window" in t:
            return "window"
        if "dataset" in t:
            return "dataset"
    if group == "data_requested_spec" and contract_short == "preflight":
        return "dataset"
    return CONTRACT_DEFAULT_SCOPE.get(contract_short, "run")


def unit_of(entry):
    if entry["_unit_sibling"]:
        return "row:unit", "SIBLING_FIELD"
    nm = entry["_name"] or ""
    if entry["_type"] in ("decimal_string", "integer", "number", "timestamp"):
        for suf, u in UNIT_SUFFIX:
            if nm.endswith(suf) or nm == suf[1:]:
                return u, "NAME_SUFFIX [SUY RA]"
        if entry["_type"] == "timestamp":
            return "utc_ms", "SCHEMA_REF"
    return None, None


fields_by_group = {g: [] for g, _ in GROUPS}
COMP_NAMES = {f.name: set(json.loads(f.read_text())["components"]["schemas"]) for f in files}
seen_ids = set()
for key in sorted(walker.entries, key=lambda k: (k[0], k[1], k[2])):
    e = walker.entries[key]
    cshort = short(e["_file"])
    group, primary_op = group_of(e)
    owner = e.get("_owner_ptr") or e["_root"]
    orel = e.get("_owner_rel", "$")
    comp_names = COMP_NAMES[e["_file"]]
    if e["_path"] == "$body":
        pref = f"{e['_file']}#/paths/{primary_op} (opaque {e.get('_opaque')})"
    elif owner in comp_names:
        pref = f"{e['_file']}#/components/schemas/{owner}"
    elif owner in EXPANDED_FROM:  # A3-C (C6): a schema inlined by --expand-external names its source file
        pref = f"{EXPANDED_FROM[owner]} (expanded from {e['_file']})"
    else:
        pref = f"{e['_file']}#/paths/{primary_op} (inline response {owner})"
    # semantics
    basis = None
    sref = None
    if e["_desc"]:
        loc, _text = e["_desc"]
        basis = "OPENAPI_DESCRIPTION"
        sref = f"{pref} @ {orel} description" if loc == "inline" else f"{e['_file']}{loc}"
    if e["_registry"]:
        basis = basis or "METRIC_REGISTRY"
        lines = sorted({REG_KEYS[k] for k in e["_registry"]})
        sref = (sref + " ; " if sref else "") + f"SNAP:{REG_TS}:{lines[0]} (registry keys {len(e['_registry'])}, by row key)"
    if e["_unit_sibling"] and not basis:
        basis = "UNIT_SIBLING"
        sref = f"{pref} @ {orel.rsplit('.', 1)[0]}.unit"
    if not basis:
        if e["_type"] == "enum":
            basis, sref = "CLOSED_VOCABULARY", f"{pref} @ {orel}"
        elif e["_type"] in ("ref", "timestamp", "boolean", "array", "object", "null"):
            basis, sref = "STRUCTURAL", f"{pref} @ {orel}"
        elif e["_type"] == "string" and re.search(r"(^|_)(reason_code|code|reason_codes|error_code)$", e["_name"] or ""):
            basis, sref = "REASON_CODE", f"{pref} @ {orel}"
        elif e["_type"] == "string" and (e["_name"] or "") in DISPLAY_NAMES:
            basis, sref = "DISPLAY_TEXT [SUY RA]", f"{pref} @ {orel}"
        else:
            basis, sref = "NONE", None
    # state
    if e.get("_external"):
        basis, sref = "NONE", None
    if e["_deprecated"]:
        state = "DEPRECATED"
    elif basis == "NONE":
        state = "PUBLISHED_BUT_SEMANTICS_PENDING"
    else:
        state = "READY_STRUCTURED"
    unit, unit_basis = unit_of(e)
    ftype = e["_type"]
    if ftype in (None, "null"):
        ftype = "null"
    precision = {"decimal_string": "decimal string kept as is", "integer": "integer"}.get(ftype, "n/a")
    if ftype == "decimal_string" and e.get("_enum") == ["INTEGER_STRING"]:
        precision = "integer string kept as is"
    if ftype == "number":
        precision = "json number as published, no decimal guarantee"
    avail = []
    avail.append("required" if e["_required"] else "optional")
    if e["_nullable"]:
        avail.append("nullable")
    if e["_absence"]:
        avail.append("typed absence via sibling " + "|".join(e["_absence"][:8]) + (" ..." if len(e["_absence"]) > 8 else ""))
    if e["_recursive"]:
        avail.append("recursive ref, expanded once")
    if e.get("_external"):
        avail.append(f"body schema is external ref {e['_external']}, " + ("file present in the tree but not expanded by this builder" if (OAPI / e['_external'].split('#')[0]).exists() else "file absent from SNAP") + " (GAP-A2-02)")
    reader_ops = sorted({o.split(":")[0] for o in e["_ops"]})
    status_codes = sorted({o.split(":")[1] for o in e["_ops"]})
    kinds = sorted({op_meta[o]["kind"] for o in reader_ops})
    path_clean = e["_path"].lstrip("$").lstrip(".") or "body"
    fid = f"{group}.{cshort}.{e['_root']}.{path_clean}"
    assert fid not in seen_ids, fid
    seen_ids.add(fid)
    entry = {
        "field_id": fid,
        "producer_contract_ref": pref,
        "owner_relative_path": orel if e["_path"] != "$body" else "$",
        "response_root": e["_root"],
        "schema_path": e["_path"] if e["_path"] != "$body" else "$",
        "field_type": ftype,
        "semantics_ref": sref,
        "semantics_basis": basis,
        "unit": unit,
        "unit_basis": unit_basis,
        "scope": scope_of(e, cshort, group),
        "reader_operation": reader_ops[0] if len(reader_ops) == 1 else reader_ops,
        "response_status": status_codes,
        "operation_kind": kinds[0] if len(kinds) == 1 else "mixed",
        "availability_rule": "; ".join(avail),
        "precision_rule": precision,
        "policy_scope": "workspace" if all(op_meta[o]["workspace_param"] for o in reader_ops) else "workspace [SUY RA]",
        "consumer_state": state,
        "evaluation_cases": [],
    }
    if e.get("_enum") and ftype == "enum":
        entry["enum_values"] = e["_enum"][:40]
        if len(e["_enum"]) > 40:
            entry["enum_values_truncated"] = len(e["_enum"])
    if e["_map"]:
        entry["additionalProperties"] = True
        if e.get("_map_value"):
            entry["map_value_type"] = e["_map_value"]
    if e.get("_union_types"):
        entry["union_types"] = sorted(t for t in e["_union_types"] if t)
    if e.get("_external"):
        entry["external_ref"] = e["_external"]
    if primary_op in OP_GROUP_INFERRED:
        entry["group_basis"] = "[SUY RA]"
    fields_by_group[group].append(entry)

# ---------------------------------------------------------------- artifacts
ART_TABLE_GROUP = {"observations": "series_episodes", "folds": "split_folds", "trials": "search_trials",
                   "candidates": "freeze_selection", "selection": "freeze_selection",
                   "whatif_results": "freeze_selection", "run_receipt": "reports_artifacts_metadata"}
ART_DOC_GROUP = {"source_manifest": "reports_artifacts_metadata", "source_config": "data_requested_spec",
                 "source_strategy": "alpha_source_version", "source_metrics": "evidence_claims",
                 "source_coverage": "reports_artifacts_metadata", "source_contract": "alpha_source_version",
                 "source_selected_fold_metrics": "split_folds", "source_account_contract": "execution_replay_native",
                 "current_source_summary": "reports_artifacts_metadata", "whatif_results": "freeze_selection",
                 "run_receipt": "reports_artifacts_metadata"}
PA_TYPE = {"exact_decimal": "decimal_string", "ordinal": "integer", "utc_ms": "timestamp",
           "json_text": "object", "pa.string()": "string", "pa.int64()": "integer"}
CS_UNITS = {"equity": "currency", "return_fraction": "fraction", "accepted_position": "position_weight",
            "drawdown_fraction": "fraction", "signal_target": "position_weight"}


def parse_tables(relpath, start_line, end_line):
    lines = (SNAP / relpath).read_text().splitlines()
    tables = []
    cur = None
    obs_fields = []
    for i in range(start_line - 1, min(end_line, len(lines))):
        line = lines[i]
        m = re.search(r'table_kind="([a-z_]+)"', line)
        if m:
            cur = {"kind": m.group(1), "line": i + 1, "cols": []}
            tables.append(cur)
            if cur["kind"] == "observations":
                cur["cols"] = list(obs_fields)
            continue
        m = re.search(r'pa\.field\("([a-z_]+)", ([a-z_.()0-9]+), nullable=(True|False)\)', line)
        if m:
            col = (m.group(1), m.group(2), m.group(3) == "True", i + 1)
            if cur is None:
                obs_fields.append(col)
            else:
                cur["cols"].append(col)
    return tables


art_entries = []
cs_start = line_of(CS_ART, "def current_source_schema_registry")
cs_end = line_of(CS_ART, "class CurrentSourceArtifactAdapter")
cs_tables = parse_tables(CS_ART, cs_start, cs_end)
wi_tables = [{"kind": "whatif_results", "line": line_of(WI_ART, 'table_kind="whatif_results"'),
              "cols": [(c[0], c[1], c[2], c[3]) for c in [
                  (m.group(1), m.group(2), m.group(3) == "True", i)
                  for i, l in enumerate((SNAP / WI_ART).read_text().splitlines(), 1)
                  for m in [re.search(r'pa\.field\("([a-z_]+)", ([a-z_.()0-9]+), nullable=(True|False)\)', l)] if m]]}]
rr_tables = [{"kind": "run_receipt", "line": line_of(RR_ART, 'table_kind="run_receipt"'),
              "cols": [(m.group(1), m.group(2), m.group(3) == "True", i)
                       for i, l in enumerate((SNAP / RR_ART).read_text().splitlines(), 1)
                       for m in [re.search(r'pa\.field\("([a-z_]+)", ([a-z_.()0-9]+), nullable=(True|False)\)', l)] if m]}]
api_names = {}
for g, lst in fields_by_group.items():
    for x in lst:
        nm = x["schema_path"].split(".")[-1].replace("[*]", "")
        api_names.setdefault((g, nm), []).append(x["field_id"])

for relpath, tables in ((CS_ART, cs_tables), (WI_ART, wi_tables), (RR_ART, rr_tables)):
    for t in tables:
        g0 = ART_TABLE_GROUP[t["kind"]]
        for (col, pat, nullable, ln) in t["cols"]:
            g = "execution_replay_native" if col == "bar_json" else g0
            ftype = PA_TYPE.get(pat, "string")
            if col.endswith("_id") or col in ("evaluation_key", "receipt_digest", "source_index_utc", "selection_role"):
                ftype = "ref" if col != "selection_role" else "enum"
            if relpath == WI_ART and col == "objective":
                ftype = "decimal_string"  # validated by _DECIMAL_TEXT in the same module
            if col == "state":
                ftype = "enum"
            unit = CS_UNITS.get(col) if t["kind"] == "observations" else None
            sem = f"SNAP:{relpath}:{ln}"
            basis = "ARTIFACT_SCHEMA"
            if col == "bar_json":
                sem += f" ; SNAP:{CS_ART}:{line_of(CS_ART, 'one ``bar_json`` block per bar')}"
                basis = "ARTIFACT_DOCSTRING"
            if unit:
                sem += f" ; SNAP:{CS_ART}:{line_of(CS_ART, 'units={', cs_start)} (units map)"
            also = api_names.get((g, col), [])
            e = {
                "field_id": f"{g}.artifact.{t['kind']}.{col}",
                "producer_contract_ref": f"SNAP:{relpath}:{t['line']} (table_kind {t['kind']})",
                "response_root": f"ARTIFACT_TABLE[{t['kind']}]",
                "schema_path": f"$.tables.{t['kind']}[*].{col}",
                "field_type": ftype,
                "semantics_ref": sem,
                "semantics_basis": basis,
                "unit": unit,
                "unit_basis": "ARTIFACT_UNITS_MAP" if unit else None,
                "scope": {"observations": "run", "folds": "fold", "trials": "trial", "candidates": "trial",
                          "selection": "run", "whatif_results": "trial", "run_receipt": "run"}[t["kind"]],
                "reader_operation": f"ARTIFACT_READER:{t['kind']}",
                "operation_kind": "artifact_internal",
                "availability_rule": ("nullable" if nullable else "required")
                + "; producer-internal ResearchArtifactReader.read_page, no consumer HTTP route in SNAP (GAP-A2-03)",
                "precision_rule": {"decimal_string": "decimal string kept as is", "integer": "integer"}.get(ftype, "n/a"),
                "policy_scope": "workspace [SUY RA]",
                "consumer_state": "READY_ARTIFACT_READER",
                "evaluation_cases": [],
            }
            if ftype == "object":
                e["additionalProperties"] = True
            if also:
                e["name_match_in_api [SUY RA]"] = also[:6]
            art_entries.append((g, e))

# documents
doc_lines = (SNAP / CS_ART).read_text().splitlines()
for name, g in ART_DOC_GROUP.items():
    rel = CS_ART
    ln = line_of(CS_ART, f'write_small_document("{name}"')
    if ln is None:
        rel = WI_ART if name == "whatif_results" else RR_ART
        ln = line_of(rel, f'write_small_document("{name}"')
    cond = None
    if name in ("source_contract", "source_selected_fold_metrics", "source_account_contract"):
        cond = "conditional: written only when the source tree carries it"
    e = {
        "field_id": f"{g}.artifact.document.{name}",
        "producer_contract_ref": f"SNAP:{rel}:{ln} (document {name})",
        "response_root": f"ARTIFACT_DOCUMENT[{name}]",
        "schema_path": f"$.documents.{name}",
        "field_type": "object",
        "semantics_ref": f"SNAP:{rel}:{ln}",
        "semantics_basis": "ARTIFACT_DOCUMENT_NAME_ONLY",
        "unit": None, "unit_basis": None,
        "scope": "run",
        "reader_operation": f"ARTIFACT_READER:document:{name}",
        "operation_kind": "artifact_internal",
        "availability_rule": "; ".join(x for x in [cond or "required in a sealed artifact", "inner shape not declared in a schema (GAP-A2-04)", "no consumer HTTP route in SNAP (GAP-A2-03)"] if x),
        "precision_rule": "n/a",
        "policy_scope": "workspace [SUY RA]",
        "consumer_state": "READY_ARTIFACT_READER",
        "evaluation_cases": [],
        "additionalProperties": True,
    }
    art_entries.append((g, e))
# source_coverage has an inline declared shape
cov_ln = line_of(CS_ART, 'write_small_document("source_coverage"')
for sub, ftype, extra in [("schema_version", "enum", {"enum_values": ["research.current-source-coverage.v1"]}),
                          ("source_adapter_id", "ref", {}), ("profile_id", "ref", {}),
                          ("source_transform_digest", "ref", {}),
                          ("available[*]", "enum", {"enum_values": ["observations", "returns", "positions", "folds", "trials", "candidates", "selection"]}),
                          ("unavailable", "object", {"additionalProperties": True, "enum_values": ["route_ledger:SOURCE_UNSUPPORTED_CONFIRMED", "audited_fills:SOURCE_UNSUPPORTED_CONFIRMED", "benchmark:SOURCE_UNSUPPORTED_CONFIRMED"]})]:
    e = {
        "field_id": f"reports_artifacts_metadata.artifact.document.source_coverage.{sub}",
        "producer_contract_ref": f"SNAP:{CS_ART}:{cov_ln} (document source_coverage)",
        "response_root": "ARTIFACT_DOCUMENT[source_coverage]",
        "schema_path": f"$.documents.source_coverage.{sub}",
        "field_type": ftype,
        "semantics_ref": f"SNAP:{CS_ART}:{cov_ln}",
        "semantics_basis": "ARTIFACT_INLINE_LITERAL",
        "unit": None, "unit_basis": None, "scope": "run",
        "reader_operation": "ARTIFACT_READER:document:source_coverage",
        "operation_kind": "artifact_internal",
        "availability_rule": "required; no consumer HTTP route in SNAP (GAP-A2-03)",
        "precision_rule": "n/a", "policy_scope": "workspace [SUY RA]",
        "consumer_state": "READY_ARTIFACT_READER", "evaluation_cases": [],
    }
    e.update(extra)
    art_entries.append(("reports_artifacts_metadata", e))
for g, e in art_entries:
    assert e["field_id"] not in seen_ids, e["field_id"]
    seen_ids.add(e["field_id"])
    fields_by_group[g].append(e)

# ---------------------------------------------------------------- not-published families
EPISODE_TOKENS = sorted({t for f in files for t in re.findall(r'"([A-Za-z_]*episode[A-Za-z_]*)"', f.read_text())})
if EPISODE_TOKENS:
    EPISODE_WHY = (f"No market event or regime episode family in any of the {len(files)} research contracts; the only "
                   f"'episode' tokens are {', '.join(EPISODE_TOKENS)} (equity drawdown, counted as published paths).")
    EPISODE_LOC = f"grep 'episode' over SNAP:packages/contracts/openapi/research-*.openapi.json = tokens {', '.join(EPISODE_TOKENS)}"
else:
    EPISODE_WHY = f"No schema property or token 'episode' in any of the {len(files)} research contracts."
    EPISODE_LOC = "grep 'episode' over SNAP:packages/contracts/openapi/research-*.openapi.json = 0 hits"
FILL_NOTE = ""
_wx = OAPI / "research-window-execution.openapi.json"
if _wx.exists() and '"FILL"' in _wx.read_text():
    FILL_NOTE = (" The native lane separately publishes FILL rows through researchNativeExecutionRecordsGetV1"
                 " record_kind; those paths are counted in this group, this placeholder covers the retained current-source lane only.")
NP = [
    ("series_episodes", "event_episodes", EPISODE_WHY,
     EPISODE_LOC, "Q", "Q_UPSTREAM_REQUEST", "GAP-A2-06"),
    ("execution_replay_native", "audited_fills", "Source coverage document declares audited fills unsupported." + FILL_NOTE,
     f"SNAP:{CS_ART}:{cov_ln}", "Q", "Q_UPSTREAM_REQUEST", "GAP-A2-07"),
    ("execution_replay_native", "route_ledger", "Source coverage document declares route ledger unsupported.",
     f"SNAP:{CS_ART}:{cov_ln}", "Q", "Q_UPSTREAM_REQUEST", "GAP-A2-07"),
    ("evidence_claims", "benchmark_return", "Registry key BENCHMARK_RETURN_FRACTION has scope and origin NOT_PUBLISHED.",
     f"SNAP:{REG_TS}:{REG_KEYS.get('BENCHMARK_RETURN_FRACTION')}", "Q", "Q_UPSTREAM_REQUEST", "GAP-A2-08"),
    ("evidence_claims", "funding_total", "Registry key FUNDING_TOTAL has scope and origin NOT_PUBLISHED.",
     f"SNAP:{REG_TS}:{REG_KEYS.get('FUNDING_TOTAL')}", "Q", "Q_UPSTREAM_REQUEST", "GAP-A2-08"),
    ("evidence_claims", "oos_sharpe_decay", "Registry key OOS_SHARPE_DECAY origin NOT_PUBLISHED, IS not separable from warmup.",
     f"SNAP:{REG_TS}:{REG_KEYS.get('OOS_SHARPE_DECAY')}", "Q", "Q_UPSTREAM_REQUEST", "GAP-A2-08"),
    ("series_episodes", "rolling_beta_63", "SeriesKind ROLLING_BETA_63 stays a typed NOT_PUBLISHED absence until a benchmark series exists.",
     "research-evidence.openapi.json#/components/schemas/SeriesKind/description", "Q", "Q_UPSTREAM_REQUEST", "GAP-A2-08"),
    ("alpha_source_version", "authorized_source_bytes_read", f"No read operation in the {len(files)} contracts returns authorized source bytes for editor or agent; parse, gates and register are commands whose body schemas are external (GAP-A2-02).",
     "operationIds of research-alpha-import.openapi.json; PACK:docs/03_BACKEND_DEPENDENCIES.md §6 row N16", "Q", "Q_UPSTREAM_REQUEST", "GAP-A2-09"),
]
for g, fam, why, loc, owner, cat, gap in NP:
    fid = f"{g}.{fam}.NOT_PUBLISHED"
    fields_by_group[g].append({
        "field_id": fid, "producer_contract_ref": None, "response_root": None, "schema_path": None,
        "field_type": None, "semantics_ref": loc, "semantics_basis": "ABSENCE_LOCATOR", "unit": None,
        "scope": None, "reader_operation": None, "availability_rule": why, "precision_rule": "n/a",
        "policy_scope": None, "consumer_state": "NOT_PUBLISHED_IN_SCOPE", "evaluation_cases": [],
        "placeholder": True, "gap_ref": gap, "gap_owner": owner, "gap_category": cat,
    })

# ---------------------------------------------------------------- component coverage
comp_cov = {}
unresolved = []
for f in files:
    doc = json.loads(f.read_text())
    names = set(doc["components"]["schemas"])
    reached = walker.reached.get(f.name, set()) & names
    req = request_refs[f.name] & names
    req_only = sorted(req - reached)
    par = PARAM_REFS[f.name] & names
    par_only = sorted(par - reached - req)
    orphan = sorted(names - reached - req - par)
    comp_cov[f.name] = {"component_schemas": len(names), "reached_from_responses": len(reached),
                        "request_body_only": req_only, "parameter_only": par_only, "unreferenced": orphan}
    for o in orphan:
        unresolved.append({"item": f"{f.name}#/components/schemas/{o}",
                           "reason": "component schema not referenced by any response, SSE event or request body; not inventoried as a published path"})

# union-typed entries and opaque bodies
for g, lst in fields_by_group.items():
    for x in lst:
        if x.get("union_types") and len([t for t in x["union_types"] if t != "null"]) > 1:
            unresolved.append({"item": x["field_id"], "reason": f"anyOf/oneOf with distinct non-null types {x['union_types']}; field_type set to the highest-priority branch"})
        if x["response_root"] and x["schema_path"] == "$" and x["field_type"] in ("string", "object"):
            unresolved.append({"item": x["field_id"], "reason": "opaque response body (csv/sse text/untyped object); typed per SSE event schema or export kind elsewhere, body itself not field-typed"})

for f in files:
    for m_ in re.finditer(r'"\$ref":\s*"([^#"][^"]*)"', f.read_text()):
        EXTERNAL_REFS.add((f.name, m_.group(1)))
for fname, ref in sorted(EXTERNAL_REFS):
    if (fname, ref) in EXPANDED_REFS:
        continue  # A3-C (C6): expanded by --expand-external; its fields are enumerated above
    if (OAPI / ref.split("#")[0]).exists():
        unresolved.append({"item": f"{fname} -> {ref}", "reason": "external $ref target present in the source tree but not expanded by this builder (refs stay opaque, same rule as 0.1.0); fields below this ref are not enumerated (GAP-A2-02)"})
    else:
        unresolved.append({"item": f"{fname} -> {ref}", "reason": "external $ref target not present in SNAP (git archive holds packages/contracts/openapi only); fields below this ref are not enumerable (GAP-A2-02)"})
unresolved.append({"item": f"SNAP:{QS_PY}", "reason": f"QuantBT portal summary contribution; contract lives under apps/portal/registry schemas, outside the {len(files)} research contracts; not inventoried in this manifest"})
unresolved.append({"item": f"SNAP:{EM_PY}:{line_of(EM_PY, 'def oos_analytics')} oos_analytics block inside run_receipt document",
                   "reason": "producer-internal receipt block; consumer sees it as EvidenceHub.oos_performance and EvidenceSeries ROLLING_SHARPE_63 / MONTHLY_RETURNS; not enumerated twice"})
unresolved.append({"item": f"SNAP:{RA_PY}", "reason": "generic sealed-artifact store; table kinds come from registries in current_source_artifacts.py, research_whatif_retention.py, research_retained_receipt.py, enumerated here; artifact manifest.json keys (parts, digests, quotas) are custody metadata, not research fields"})

manifest = {
    "schema_version": "ai_native.rag_field_manifest.v1",
    "status": "PROPOSED",
    "status_detail": "PROPOSED · PENDING_BOBBY_BASELINE",
    "source_commit": SOURCE_COMMIT,
    "source_branch": "origin/docs/research-loop-plan",
    "mapping_version": MAPPING_VERSION,
    "generated_by": "scratchpad impl/a2/build_manifest.py (python3 -I, stdlib only)",
    "group_vocabulary": [{"group": g, "v11_label": l} for g, l in GROUPS],
    "group_vocabulary_note": "V11 §12.6 table lists 12 rows; the A2 brief says 11. All 12 are kept.",
    "contracts": contracts,
    "component_schema_coverage": comp_cov,
    "metric_vocabulary": reg_vocab(),
    "groups": [{"group": g, "v11_label": GROUP_LABEL[g], "fields": fields_by_group[g]} for g, _ in GROUPS],
    "unresolved": unresolved,
}


def case_field_refs(case):
    """Manifest field_ids a DX-73 evaluation case names."""
    if case.get("kind") == "DETERMINISTIC":
        return list(case.get("expected_refs") or []) + list(case.get("expected_absence") or [])
    return list(case.get("manifest_fields") or [])


def attach_evaluation_cases(m, cases_by_group):
    """Set group `evaluation_cases` and per-field back-references; return dangling (case_id, field_id)."""
    index = {f["field_id"]: f for g in m["groups"] for f in g["fields"]}
    for f in index.values():
        f["evaluation_cases"] = []
    dangling = []
    for g in m["groups"]:
        cases = cases_by_group.get(g["group"])
        if cases is None:
            continue
        g["evaluation_cases"] = cases
        for case in cases:
            for fid in case_field_refs(case):
                if fid not in index:
                    dangling.append((case["id"], fid))
                elif case["id"] not in index[fid]["evaluation_cases"]:
                    index[fid]["evaluation_cases"].append(case["id"])
    return dangling


if KEEP_EVAL:
    _old = json.loads(Path(KEEP_EVAL).read_text())
    manifest["status_detail"] = _old.get("status_detail", manifest["status_detail"])
    manifest["generated_by"] = _old.get("generated_by", manifest["generated_by"])
    _dangling = attach_evaluation_cases(manifest, {g["group"]: g["evaluation_cases"] for g in _old["groups"] if "evaluation_cases" in g})
    if _dangling:
        for _cid, _fid in _dangling:
            print(f"dangling evaluation case ref {_cid} -> {_fid}", file=sys.stderr)
        sys.exit(3)


def dump(m):
    parts = ["{"]
    keys = list(m)
    for i, k in enumerate(keys):
        comma = "," if i < len(keys) - 1 else ""
        if k == "groups":
            parts.append(' "groups": [')
            for gi, g in enumerate(m["groups"]):
                parts.append('  {"group": %s, "v11_label": %s, "fields": [' % (json.dumps(g["group"]), json.dumps(g["v11_label"], ensure_ascii=False)))
                for fi, fld in enumerate(g["fields"]):
                    parts.append("   " + json.dumps(fld, ensure_ascii=False) + ("," if fi < len(g["fields"]) - 1 else ""))
                if "evaluation_cases" in g:
                    parts.append('  ], "evaluation_cases": [')
                    for ci, case in enumerate(g["evaluation_cases"]):
                        parts.append("   " + json.dumps(case, ensure_ascii=False) + ("," if ci < len(g["evaluation_cases"]) - 1 else ""))
                parts.append("  ]}" + ("," if gi < len(m["groups"]) - 1 else ""))
            parts.append(" ]" + comma)
        elif k in ("unresolved", "metric_vocabulary"):
            parts.append(f' "{k}": [')
            for ui, u in enumerate(m[k]):
                parts.append("  " + json.dumps(u, ensure_ascii=False) + ("," if ui < len(m[k]) - 1 else ""))
            parts.append(" ]" + comma)
        else:
            parts.append(f' {json.dumps(k)}: ' + json.dumps(m[k], ensure_ascii=False) + comma)
    parts.append("}")
    return "\n".join(parts) + "\n"


OUT.write_text(dump(manifest))
print("entries", sum(len(v) for v in fields_by_group.values()))
