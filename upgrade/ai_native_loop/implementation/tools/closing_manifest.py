"""One closing manifest for the A3 closeout (A3 §16.4, §16.5), versioned for A4 §11 (schema v2).

Run:   python3 -I tools/closing_manifest.py --refs refs.json [--receipts DIR] [--schema v1|v2] [--run-identity FILE]
                                             [--root DIR] [--write] [--check]
Inputs (read, next to this tools/ dir):
  FEATURE_ACTION_TEST_MATRIX.json  one row per action, keyed by `feature_id`; `status` is PASS or NOT_RUN and
                        `blocker_category` is what kept a NOT_RUN row from PASS;
  QE_T_REGISTER.md      rows `| QE-Tnnn | title | lane | status | evidence |`;
  --refs JSON           the pins the closing ran on: approved_base_sha, product_code_sha, test_code_sha, docs_sha,
                        dirty_tree, runtime_binding_ref, images, dataset_snapshot_refs, db_migration_head,
                        cell_config_digest, flags_digest, actor_capability_manifest_ref, run_set_id,
                        canonical_run_refs, scope_approval_refs, actual_draft_pr_url, merged_to_dev_or_main,
                        and `not_applicable` {field: reason} for a field that genuinely has no value;
  --receipts DIR        the receipt directory of the run set (`<test_id>.json`, each with `status` and
                        `failed_attempt_refs`; failed and skipped earlier attempts are counted apart, A3 §16.5).
Execution status and disposition are separate columns (A3 §16.5): the matrix's blocker_category becomes the
disposition, and the execution status is derived from it, never from a decision:
  PASS row                     → PASS            disposition —
  REAL_LANE_PARTIAL            → PARTIAL         disposition —
  EXTERNAL_BLOCKED, PROTECTED_HOOK_NOT_MOUNTED → BLOCKED   disposition = the category
  DECISION_RECORDED            → NOT_RUN         disposition DECISION_RECORDED (never counted as PASS)
  NATIVE_PROVIDER_EXCLUDED     → NOT_RUN         disposition PROVIDER_PENDING
  BE_MISSING, MISSING_IMPLEMENTATION, NO_OP, UNMAPPED and any other → NOT_RUN  disposition IN_SCOPE_OPEN
Totals are counted from unique ids; spec files, attempts, assertions and receipts are counted apart and never summed
into one rate. `--write` writes CLOSING_MANIFEST.json; `--check` exits 1 on a duplicate or unmapped id, a status
outside the vocabulary, a null pin without a not_applicable reason, or a written manifest that differs.
Schema v2 (`ai-native.closing-manifest.v2`, the default) keeps every v1 field and adds the A4 §11 blocks
`source`, `review`, `runtime`, `qualification`, `handoff` (TYPED below: read from the refs block of the same name, or
from --run-identity for the fields closing_run.sh is the authority for). Every `*_sha` is a full 40-hex sha; a null
needs a reason in `not_applicable` under `<block>.<field>`; `review.merge_authorized_by_this_handoff` is false;
`runtime.provider_mode` is OFF or TEST_ADAPTER; `handoff.live_provider_status` is NOT_RUN. DERIVED fields are computed,
and a refs file that types one is refused: the positive / refusal / ambiguous cases from the receipts' assertions
(rule at REFUSAL / POSITIVE), the missing clauses from the receipts (status, blocked_by, limitation) and the matrix
(missing_clause), the failed attempts, and `remaining_non_provider_debt` from a scan of the matrix, QE_T_REGISTER.md,
the findings of REAL_BROWSER_E2E_REPORT.md and the receipts (`debt_scan` records what was scanned, so an empty list is
a result, not a default). `--check` without --schema checks a written v1 manifest through v1.
Pure stdlib; the same inputs give the same bytes.
"""
import argparse
import collections
import hashlib
import json
import pathlib
import re
import sys

HERE = pathlib.Path(__file__).resolve().parent.parent
VOCAB = ("PASS", "PARTIAL", "BLOCKED", "FAIL", "NOT_RUN", "NOT_APPLICABLE")
PINS = ("approved_base_sha", "product_code_sha", "test_code_sha", "docs_sha", "dirty_tree", "runtime_binding_ref",
        "images", "dataset_snapshot_refs", "db_migration_head", "cell_config_digest", "flags_digest",
        "actor_capability_manifest_ref", "run_set_id", "receipt_manifest_ref", "canonical_run_refs",
        "scope_approval_refs", "actual_draft_pr_url", "merged_to_dev_or_main")
BLOCKED = {"EXTERNAL_BLOCKED", "PROTECTED_HOOK_NOT_MOUNTED"}


def row_status(row):
    cat = row.get("blocker_category")
    if row["status"] == "PASS":
        return "PASS", None
    if cat == "REAL_LANE_PARTIAL":
        return "PARTIAL", None
    if cat in BLOCKED:
        return "BLOCKED", cat
    if cat == "DECISION_RECORDED":
        return "NOT_RUN", "DECISION_RECORDED"
    if cat == "NATIVE_PROVIDER_EXCLUDED":
        return "NOT_RUN", "PROVIDER_PENDING"
    return "NOT_RUN", "IN_SCOPE_OPEN"


def matrix(errors, root=HERE):
    rows = json.loads((root / "FEATURE_ACTION_TEST_MATRIX.json").read_text())
    ids = collections.Counter(r.get("feature_id") for r in rows)
    for fid, n in sorted(ids.items(), key=lambda kv: str(kv[0])):
        if fid is None:
            errors.append(f"matrix: {n} row(s) without feature_id")
        elif n > 1:
            errors.append(f"matrix: {fid} appears {n} times")
    out = []
    for r in rows:
        if r["status"] not in ("PASS", "NOT_RUN"):
            errors.append(f"matrix: {r.get('feature_id')} status {r['status']!r} not in PASS/NOT_RUN")
        if r["status"] == "PASS" and r.get("blocker_category"):
            errors.append(f"matrix: {r['feature_id']} PASS with blocker {r['blocker_category']}")
        if r["status"] == "PASS" and not r.get("happy_path_receipt_ref"):
            errors.append(f"matrix: {r['feature_id']} PASS without a receipt ref")
        st, disp = row_status(r)
        out.append({"id": r["feature_id"], "core": bool(r.get("required_in_core")), "status": st,
                    "disposition": disp, "blocker_category": r.get("blocker_category"),
                    "receipt_ref": r.get("happy_path_receipt_ref")})
    return out


def register(errors, root=HERE):
    out = []
    for line in (root / "QE_T_REGISTER.md").read_text().splitlines():
        m = re.match(r"^\| (QE-T\d{3}) \|([^|]*)\|([^|]*)\|([^|]*)\|", line)
        if not m:
            continue
        st = m.group(4).strip()
        if st not in VOCAB:
            errors.append(f"register: {m.group(1)} status {st!r} outside the vocabulary")
        out.append({"id": m.group(1), "lane": m.group(3).strip(), "status": st, "title": m.group(2).strip()})
    ids = collections.Counter(r["id"] for r in out)
    errors += [f"register: {i} appears {n} times" for i, n in ids.items() if n > 1]
    return out


def receipts(path, errors):
    if path is None:
        return None
    files = sorted(pathlib.Path(path).glob("*.json"))
    st = collections.Counter()
    attempts = first_pass = failed = skipped = with_failed = 0
    for f in files:
        rec = json.loads(f.read_text())
        st[rec.get("status")] += 1
        # `failed_attempt_refs` keeps every earlier attempt directory of the receipt's spec file (A3 §16.5: failed
        # first attempts are kept, never replaced by the last green run); a "(skipped: …)" entry is a run that did
        # not reach the assertions and is counted apart from a "(failed: …)" one.
        refs = rec.get("failed_attempt_refs") or []
        n_failed = sum(1 for r in refs if "(failed:" in r)
        n_skipped = len(refs) - n_failed
        failed += n_failed
        skipped += n_skipped
        with_failed += 1 if n_failed else 0
        attempts += 1 + n_failed
        first_pass += 1 if rec.get("status") == "PASS" and not n_failed else 0
    return {"receipts": len(files), "by_status": dict(sorted(st.items(), key=lambda kv: str(kv[0]))),
            "attempts": attempts, "first_attempt_pass": first_pass, "failed_attempts": failed,
            "receipts_with_failed_attempts": with_failed, "skipped_attempt_dirs": skipped,
            "digest": hashlib.sha256(b"".join(f.read_bytes() for f in files)).hexdigest()[:16]}


def count(rows, key="status"):
    c = collections.Counter(r[key] for r in rows)
    return {k: c[k] for k in VOCAB if c[k]} if key == "status" else dict(sorted(c.items(), key=lambda kv: str(kv[0])))


def build(refs, receipt_dir, errors, root=HERE):
    na = refs.get("not_applicable", {})
    pins = {}
    for k in PINS:
        v = refs.get(k)
        if v in (None, "", []) and k not in na:
            errors.append(f"pins: {k} is null without a not_applicable reason")
        pins[k] = v
    m = matrix(errors, root)
    q = register(errors, root)
    core = [r for r in m if r["core"]]
    blob = json.dumps(m, sort_keys=True).encode()
    return {
        "schema_version": "ai-native.closing-manifest.v1",
        "branch": "feat/ai-native/anx-00-01-thanhvuong",
        **pins,
        "not_applicable": na,
        "native_provider": "NOT_RUN",
        "matrix": {"rows": len(m), "unique_ids": len({r["id"] for r in m}), "status": count(m),
                   "core": {"rows": len(core), "status": count(core)},
                   "disposition": count([r for r in m if r["disposition"]], "disposition"),
                   "core_open_ids": sorted(r["id"] for r in core if r["status"] != "PASS"),
                   "matrix_digest": hashlib.sha256(blob).hexdigest()[:16]},
        "qe_t": {"rows": len(q), "status": count(q)},
        "receipts": receipts(receipt_dir, errors),
        "status": refs.get("status", "IN_SCOPE_WORK_REMAINS"),
    }


# ---- v2 (A4 §11): the source / review / runtime / qualification / handoff blocks on top of every v1 field --------------

SCHEMA_V1 = "ai-native.closing-manifest.v1"
SCHEMA_V2 = "ai-native.closing-manifest.v2"
SHA = re.compile(r"[0-9a-f]{40}")
TYPED = {
    "source": ("remote", "branch", "approved_base_sha", "checkpoint_t0_sha", "final_handoff_sha", "tested_checkout_sha",
               "test_suite_sha", "workflow_sha", "product_tree_sha"),
    "review": ("draft_pr_url", "target_ref", "target_sha_observed", "merge_authorized_by_this_handoff"),
    "runtime": ("cell_id", "image_manifest_ref", "dataset_manifest_ref", "migration_manifest_ref",
                "sanitized_config_digest", "provider_mode"),
    "qualification": ("non_provider_status", "ci_run_refs", "scope_resolution_ref", "redacted_artifact_manifest_ref",
                      "raw_evidence_access_ref"),
    "handoff": ("provider_kit_ref", "reproduction_entry_point", "ci_reuse_entry_point", "explicit_bobby_transfers",
                "live_provider_status"),
}
# Derived from the receipts, the matrix and the registers; a refs file that types one of them is refused.
DERIVED = {
    "qualification": ("passed_positive_cases", "passed_refusal_cases", "ambiguous_cases", "missing_clauses",
                      "failed_attempt_refs", "case_rule"),
    "handoff": ("remaining_non_provider_debt", "debt_scan"),
}
PROVIDER_MODES = ("OFF", "TEST_ADAPTER")
# Refusal / positive shapes of one assertion line (the receipt's `assertions`, setup lines dropped). A PASS receipt is
#   a refusal case   when every assertion is refusal-shaped and none is positive-shaped;
#   a positive case  when at least one assertion is not refusal-shaped;
#   ambiguous        when every assertion is refusal-shaped but some also read positive (a refusal next to a 2xx,
#                    a READY next to a 409, a count of real bars beside the refusal) or the receipt has no assertion,
#                    or the receipt is only ever cited as a denied-actor test of the matrix while it reads positive.
# Ambiguous cases are listed by id and counted in neither list: a person decides them (A4 §11).
REFUSAL = re.compile(r"refus|denied|forbidden|\b(?:40\d|41\d|42\d|50\d)\b|not offered|disabled|blocked|rejected|"
                     r"not_found|unavailable|no new\b|nothing (?:was )?(?:dispatched|written|sent)|\bnever\b", re.I)
POSITIVE = re.compile(r"\b20[0-4]\b|SUCCEEDED|COMPLETED|\bREADY\b|VERIFIED|\bsaved\b|\bregistered\b|dispatched once|"
                      r"\bdraws\b|\bholds\b|\banswers\b|\b\d+ (?:real )?(?:bars|rows|points|versions)\b", re.I)
SETUP = re.compile(r"\s*setup\b", re.I)
# F-findings (REAL_BROWSER_E2E_REPORT.md §Findings, last column = disposition): open when the disposition starts with
# one of OPEN_HEAD or says "stays open" / "BLOCKED" / "open:"; closed when it starts with one of CLOSED_HEAD and says neither;
# anything else (recorded, watched without "open", free text) is ambiguous and listed for a person.
OPEN_HEAD = re.compile(r"^(?:open|partial|partly|request|research request|narrowed)\b", re.I)
OPEN_ANY = re.compile(r"stays open|\bBLOCKED\b|\bopen:", re.I)
CLOSED_HEAD = re.compile(r"^(?:fixed|closed|decided|not a defect|spec fixed|cell\.sh|recorded high)\b", re.I)
FINDING = re.compile(r"^\| (F\d+[a-z]?) \|(.*)\|([^|]*)\|\s*$")


def na_reason(na, key):
    return na.get(key)


def typed_block(refs, block, na, errors, run_identity=None):
    given = dict(refs.get(block) or {})
    for key in DERIVED.get(block, ()):
        if key in given:
            errors.append(f"{block}.{key} is derived; it must not be typed in the refs")
            given.pop(key)
    out = {}
    for key in TYPED[block]:
        value = given.pop(key, None)
        ident = (run_identity or {}).get(f"{block}.{key}")
        if ident is not None:
            if value not in (None, ident):
                errors.append(f"{block}.{key}: refs say {value!r}, run_identity.json says {ident!r}")
            value = ident
        if value in (None, "", []) and key not in ("ci_run_refs", "explicit_bobby_transfers"):
            if not na_reason(na, f"{block}.{key}"):
                errors.append(f"{block}.{key} is null without a not_applicable reason")
            value = None
        if key.endswith("_sha") and value is not None and not (isinstance(value, str) and SHA.fullmatch(value)):
            errors.append(f"{block}.{key} is not a full-length sha: {value!r}")
        out[key] = value if value is not None or key not in ("ci_run_refs", "explicit_bobby_transfers") else []
    for key in given:
        errors.append(f"{block}.{key} is not a v2 field")
    return out


def classify(rec, denied_only):
    lines = [a for a in rec.get("assertions") or [] if isinstance(a, str) and not SETUP.match(a)]
    if not lines:
        return "ambiguous", "no assertion besides setup"
    refusal = [bool(REFUSAL.search(a)) for a in lines]
    positive = [bool(POSITIVE.search(a)) for a in lines]
    if all(refusal) and not any(positive):
        return "refusal", None
    if all(refusal):
        return "ambiguous", "every assertion reads as a refusal, some also as a positive observation"
    if rec["test_id"] in denied_only:
        return "ambiguous", "cited only as a denied-actor test in the matrix, but its assertions read positive"
    return "positive", None


def qualification_derived(receipt_dir, matrix_rows, errors):
    if receipt_dir is None:
        errors.append("qualification: v2 needs --receipts (the cases are derived, never typed)")
        return {}
    files = sorted(pathlib.Path(receipt_dir).glob("*.json"))
    cited, denied = set(), set()
    for r in matrix_rows:
        for ref in r.get("allowed_actor_test_refs") or []:
            cited.add(str(ref))
        for ref in r.get("denied_actor_test_refs") or []:
            denied.add(str(ref))
    positive, refusal, ambiguous, clauses, failed = [], [], [], [], []
    recs = []
    for f in files:
        rec = json.loads(f.read_text())
        if "test_id" not in rec:
            errors.append(f"receipts: {f.name} has no test_id")
            continue
        recs.append(rec)
    ids = {rec["test_id"] for rec in recs}
    denied_only = {t for t in ids if any(t in d for d in denied) and not any(t in c for c in cited)}
    for rec in recs:
        tid = rec["test_id"]
        if rec.get("status") == "PASS":
            kind, why = classify(rec, denied_only)
            entry = {"test_id": tid, "mapped_requirement_ids": sorted(rec.get("mapped_requirement_ids") or [])}
            if kind == "positive":
                positive.append(entry)
            elif kind == "refusal":
                refusal.append(entry)
            else:
                ambiguous.append({**entry, "why": why})
        else:
            clauses.append({"ref": tid, "kind": "receipt.status", "clause": f"status {rec.get('status')}"})
        if rec.get("blocked_by"):
            clauses.append({"ref": tid, "kind": "receipt.blocked_by", "clause": rec["blocked_by"]})
        if rec.get("limitation"):
            clauses.append({"ref": tid, "kind": "receipt.limitation", "clause": rec["limitation"]})
        for ref in rec.get("failed_attempt_refs") or []:
            if "(failed:" in ref:
                failed.append({"test_id": tid, "ref": ref})
    for r in matrix_rows:
        if r.get("missing_clause"):
            clauses.append({"ref": r["feature_id"], "kind": "matrix.missing_clause", "clause": r["missing_clause"]})
    key = lambda e: (e.get("ref", e.get("test_id")), e.get("kind", ""), e.get("clause", e.get("ref", "")))
    return {
        "passed_positive_cases": sorted(positive, key=lambda e: e["test_id"]),
        "passed_refusal_cases": sorted(refusal, key=lambda e: e["test_id"]),
        "ambiguous_cases": sorted(ambiguous, key=lambda e: e["test_id"]),
        "missing_clauses": sorted(clauses, key=key),
        "failed_attempt_refs": sorted(failed, key=lambda e: (e["test_id"], e["ref"])),
        "case_rule": "tools/closing_manifest.py REFUSAL / POSITIVE / SETUP: refusal = every non-setup assertion "
                     "refusal-shaped and none positive-shaped; ambiguous = counted in neither list",
    }


def findings(root, errors):
    path = root / "REAL_BROWSER_E2E_REPORT.md"
    if not path.exists():
        errors.append("debt: REAL_BROWSER_E2E_REPORT.md is missing, so open findings cannot be scanned")
        return [], [], 0
    open_, ambiguous, n = [], [], 0
    for line in path.read_text().splitlines():
        m = FINDING.match(line)
        if not m:
            continue
        n += 1
        fid, disposition = m.group(1), m.group(3).strip()
        if OPEN_HEAD.match(disposition) or OPEN_ANY.search(disposition):
            open_.append({"id": fid, "source": "REAL_BROWSER_E2E_REPORT.md#findings", "status": "OPEN",
                          "detail": disposition})
        elif not CLOSED_HEAD.match(disposition):
            ambiguous.append({"id": fid, "disposition": disposition})
    return open_, ambiguous, n


def debt(root, matrix_rows, register_rows, receipt_dir, transfers, errors):
    items, excluded = [], collections.Counter()
    for r in matrix_rows:
        if r["status"] == "PASS":
            continue
        if r["disposition"] in ("PROVIDER_PENDING", "DECISION_RECORDED"):
            excluded[f"matrix:{r['disposition']}"] += 1
            continue
        items.append({"id": r["id"], "source": "FEATURE_ACTION_TEST_MATRIX.json", "status": r["status"],
                      "detail": r["disposition"] or r["blocker_category"]})
    for q in register_rows:
        if q["status"] in ("BLOCKED", "NOT_RUN", "PARTIAL", "FAIL"):
            items.append({"id": q["id"], "source": "QE_T_REGISTER.md", "status": q["status"], "detail": q["title"]})
    open_f, ambiguous_f, n_f = findings(root, errors)
    items += open_f
    n_receipts = 0
    if receipt_dir is not None:
        for f in sorted(pathlib.Path(receipt_dir).glob("*.json")):
            rec = json.loads(f.read_text())
            n_receipts += 1
            if rec.get("status") not in ("PASS", None):
                items.append({"id": rec.get("test_id"), "source": "receipts", "status": rec.get("status"),
                              "detail": rec.get("blocked_by")})
    by_id = {}
    for t in transfers or []:
        if not isinstance(t, dict) or not t.get("id") or not t.get("to"):
            errors.append(f"handoff.explicit_bobby_transfers: entry {t!r} needs id and to")
            continue
        by_id[t["id"]] = t
    for item in items:
        if item["id"] in by_id:
            item["transferred_to"] = by_id[item["id"]]["to"]
            item["transfer_ref"] = by_id[item["id"]].get("ref")
    for tid in sorted(set(by_id) - {i["id"] for i in items}):
        errors.append(f"handoff.explicit_bobby_transfers: {tid} is not an open row of any register")
    digest = lambda name: hashlib.sha256((root / name).read_bytes()).hexdigest()[:16] if (root / name).exists() else None
    scan = {"sources": {name: digest(name) for name in ("FEATURE_ACTION_TEST_MATRIX.json", "QE_T_REGISTER.md",
                                                        "REAL_BROWSER_E2E_REPORT.md")},
            "rows_scanned": {"matrix": len(matrix_rows), "qe_t": len(register_rows), "findings": n_f,
                             "receipts": n_receipts},
            "excluded_from_debt": dict(sorted(excluded.items())),
            "ambiguous_findings": ambiguous_f,
            "rule": "debt = matrix rows not PASS (except PROVIDER_PENDING / DECISION_RECORDED), QE-T rows BLOCKED / "
                    "NOT_RUN / PARTIAL / FAIL, open F-findings (OPEN_HEAD / OPEN_ANY), receipts not PASS"}
    return sorted(items, key=lambda i: (i["source"], str(i["id"]))), scan


def build_v2(refs, receipt_dir, errors, root=HERE, run_identity=None):
    doc = build(refs, receipt_dir, errors, root)
    doc["schema_version"] = SCHEMA_V2
    na = refs.get("not_applicable", {})
    m = matrix([], root)
    q = register([], root)
    source = typed_block(refs, "source", na, errors, run_identity)
    review = typed_block(refs, "review", na, errors, run_identity)
    if review.get("merge_authorized_by_this_handoff") is not False:
        errors.append("review.merge_authorized_by_this_handoff must be false (merge is Bobby's, never this handoff's)")
        review["merge_authorized_by_this_handoff"] = False
    runtime = typed_block(refs, "runtime", na, errors, run_identity)
    if runtime.get("provider_mode") not in PROVIDER_MODES:
        errors.append(f"runtime.provider_mode {runtime.get('provider_mode')!r} not in {PROVIDER_MODES} "
                      "(a non-provider closing has no vendor egress)")
    qual = typed_block(refs, "qualification", na, errors, run_identity)
    if qual.get("non_provider_status") not in (None,) + VOCAB:
        errors.append(f"qualification.non_provider_status {qual['non_provider_status']!r} outside the vocabulary")
    raw = json.loads((root / "FEATURE_ACTION_TEST_MATRIX.json").read_text())
    qual.update(qualification_derived(receipt_dir, raw, errors))
    hand = typed_block(refs, "handoff", na, errors, run_identity)
    if hand.get("live_provider_status") != "NOT_RUN":
        errors.append("handoff.live_provider_status must be NOT_RUN in a non-provider handoff")
    hand["remaining_non_provider_debt"], hand["debt_scan"] = debt(root, m, q, receipt_dir,
                                                                  hand.get("explicit_bobby_transfers"), errors)
    for key in na:
        if "." in key and key.split(".", 1)[0] not in TYPED:
            errors.append(f"not_applicable: {key} names no v2 block")
    doc.update({"source": source, "review": review, "runtime": runtime, "qualification": qual, "handoff": hand})
    return doc


def identity_defaults(path):
    """run_identity.json of closing_run.sh → the v2 fields it is the authority for."""
    if path is None:
        return None
    ident = json.loads(pathlib.Path(path).read_text())
    out = {"source.tested_checkout_sha": ident.get("checkout_sha"), "runtime.cell_id": ident.get("cell_id"),
           "runtime.provider_mode": ident.get("provider_mode")}
    return {k: v for k, v in out.items() if v is not None}


def main():
    ap = argparse.ArgumentParser(description="AI Native closing manifest (v1 A3 §16.4–16.5, v2 A4 §11)")
    ap.add_argument("--refs", required=True)
    ap.add_argument("--receipts")
    ap.add_argument("--schema", choices=("v1", "v2"), help="default v2; with --check on a written v1 manifest, v1")
    ap.add_argument("--run-identity", help="run_identity.json of closing_run.sh (v2: tested sha, cell id, provider mode)")
    ap.add_argument("--root", help="directory holding the matrix and the registers (default: next to tools/)")
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    root = pathlib.Path(a.root).resolve() if a.root else HERE
    target = root / "CLOSING_MANIFEST.json"
    schema = a.schema
    if schema is None:
        written = json.loads(target.read_text()).get("schema_version") if target.exists() else None
        # a written v1 manifest is still checked as v1 until a v2 one replaces it (--schema v2 --write)
        schema = "v1" if a.check and not a.write and written == SCHEMA_V1 else "v2"
        if schema == "v1":
            print("closing_manifest: CLOSING_MANIFEST.json is v1, checked through v1", file=sys.stderr)
    errors = []
    refs = json.loads(pathlib.Path(a.refs).read_text())
    if schema == "v1":
        doc = build(refs, a.receipts, errors, root)
    else:
        doc = build_v2(refs, a.receipts, errors, root, identity_defaults(a.run_identity))
    text = json.dumps(doc, indent=2, sort_keys=False, ensure_ascii=False) + "\n"
    if a.write:
        target.write_text(text)
    if a.check and target.exists() and target.read_text() != text:
        errors.append("CLOSING_MANIFEST.json differs from its inputs")
    sys.stdout.write(text)
    for e in errors:
        print("ERROR", e, file=sys.stderr)
    return 1 if (a.check and errors) else 0


if __name__ == "__main__":
    sys.exit(main())
