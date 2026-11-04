"""One closing manifest for the A3 closeout (A3 §16.4, §16.5).

Run:   python3 -I tools/closing_manifest.py --refs refs.json [--receipts DIR] [--write] [--check]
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


def matrix(errors):
    rows = json.loads((HERE / "FEATURE_ACTION_TEST_MATRIX.json").read_text())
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


def register(errors):
    out = []
    for line in (HERE / "QE_T_REGISTER.md").read_text().splitlines():
        m = re.match(r"^\| (QE-T\d{3}) \|([^|]*)\|([^|]*)\|([^|]*)\|", line)
        if not m:
            continue
        st = m.group(4).strip()
        if st not in VOCAB:
            errors.append(f"register: {m.group(1)} status {st!r} outside the vocabulary")
        out.append({"id": m.group(1), "lane": m.group(3).strip(), "status": st})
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


def build(refs, receipt_dir, errors):
    na = refs.get("not_applicable", {})
    pins = {}
    for k in PINS:
        v = refs.get(k)
        if v in (None, "", []) and k not in na:
            errors.append(f"pins: {k} is null without a not_applicable reason")
        pins[k] = v
    m = matrix(errors)
    q = register(errors)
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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--refs", required=True)
    ap.add_argument("--receipts")
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    errors = []
    doc = build(json.loads(pathlib.Path(a.refs).read_text()), a.receipts, errors)
    text = json.dumps(doc, indent=2, sort_keys=False, ensure_ascii=False) + "\n"
    target = HERE / "CLOSING_MANIFEST.json"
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
