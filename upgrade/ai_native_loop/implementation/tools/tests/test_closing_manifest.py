"""Unit tests of tools/closing_manifest.py, schema v1 and v2 (A4 §11; packet A4-E).

Run:   python3 -I -m unittest discover -s upgrade/ai_native_loop/implementation/tools/tests
Every test builds its own small root (matrix, registers, report, receipts) in a temporary directory; nothing outside
it is read or written.
"""
import json
import pathlib
import subprocess
import sys
import tempfile
import unittest

TOOLS = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(TOOLS))
import closing_manifest as cm  # noqa: E402

A = "a" * 40
B = "b" * 40


def matrix_row(fid, status="PASS", cat=None, missing=None, denied=()):
    return {"feature_id": fid, "status": status, "blocker_category": cat, "required_in_core": True,
            "happy_path_receipt_ref": f"cell receipts/{fid}.json" if status == "PASS" else None,
            "missing_clause": missing, "allowed_actor_test_refs": [], "denied_actor_test_refs": list(denied)}


def receipt(tid, assertions, status="PASS", limitation=None, blocked_by=None, failed=()):
    return {"test_id": tid, "status": status, "assertions": assertions, "limitation": limitation,
            "blocked_by": blocked_by, "failed_attempt_refs": list(failed), "mapped_requirement_ids": ["QF-00-01"]}


def v2_refs(**override):
    refs = {
        "approved_base_sha": A, "product_code_sha": A, "test_code_sha": A, "docs_sha": A, "dirty_tree": False,
        "runtime_binding_ref": "quantbt-engine==1.1.1", "images": {"control-api": "sha256:1"},
        "dataset_snapshot_refs": ["hmd:x"], "db_migration_head": "m.sql", "cell_config_digest": "c",
        "flags_digest": "f", "actor_capability_manifest_ref": "i", "run_set_id": "closing-5",
        "receipt_manifest_ref": "r", "canonical_run_refs": ["rrun_1"], "scope_approval_refs": ["DX-1"],
        "actual_draft_pr_url": "https://example.invalid/pr/1", "merged_to_dev_or_main": False,
        "source": {"remote": "primus-origin", "branch": "feat/x", "approved_base_sha": A, "checkpoint_t0_sha": A,
                   "final_handoff_sha": B, "tested_checkout_sha": B, "test_suite_sha": B, "workflow_sha": B,
                   "product_tree_sha": B},
        "review": {"draft_pr_url": "https://example.invalid/pr/1", "target_ref": "dev", "target_sha_observed": A,
                   "merge_authorized_by_this_handoff": False},
        "runtime": {"cell_id": "ai-native-cell", "image_manifest_ref": "run_identity.json#images",
                    "dataset_manifest_ref": "hmd:x", "migration_manifest_ref": "m.sql",
                    "sanitized_config_digest": "sha256-16:0", "provider_mode": "TEST_ADAPTER"},
        "qualification": {"non_provider_status": "PASS", "ci_run_refs": [], "scope_resolution_ref": "DX-1",
                          "redacted_artifact_manifest_ref": "pack/digests.json",
                          "raw_evidence_access_ref": "pack/raw_evidence_access.json"},
        "handoff": {"provider_kit_ref": "PROVIDER_INTEGRATION_KIT.md", "reproduction_entry_point": "cell/README.md",
                    "ci_reuse_entry_point": "ci_ai_native_real.proposed.yml", "explicit_bobby_transfers": [],
                    "live_provider_status": "NOT_RUN"},
        "not_applicable": {},
    }
    for key, value in override.items():
        block, _, field = key.partition("__")
        if field:
            refs[block][field] = value
        else:
            refs[block] = value
    return refs


class Root:
    """A temporary root with the three registers and a receipt directory."""

    def __init__(self, rows=None, qe=None, findings=None, receipts=None):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = pathlib.Path(self.tmp.name)
        rows = rows if rows is not None else [matrix_row("QF-00-01")]
        (self.path / "FEATURE_ACTION_TEST_MATRIX.json").write_text(json.dumps(rows))
        qe = qe if qe is not None else [("QE-T001", "PASS")]
        (self.path / "QE_T_REGISTER.md").write_text(
            "| QE-T | Title | Lane | Status | Evidence |\n|---|---|---|---|---|\n"
            + "".join(f"| {i} | title of {i} | I | {s} | ev |\n" for i, s in qe))
        findings = findings if findings is not None else [("F1", "fixed (DX-1)")]
        (self.path / "REAL_BROWSER_E2E_REPORT.md").write_text(
            "## Findings\n\n| # | Finding | Kind | Disposition |\n|---|---|---|---|\n"
            + "".join(f"| {i} | something | FE | {d} |\n" for i, d in findings))
        self.receipts = self.path / "receipts"
        self.receipts.mkdir()
        for rec in receipts if receipts is not None else [receipt("QE-A", ["GET /x 200: the list draws 3 rows"])]:
            (self.receipts / f"{rec['test_id']}.json").write_text(json.dumps(rec))

    def build(self, refs, schema="v2", identity=None):
        errors = []
        if schema == "v1":
            doc = cm.build(refs, str(self.receipts), errors, self.path)
        else:
            doc = cm.build_v2(refs, str(self.receipts), errors, self.path, identity)
        return doc, errors

    def close(self):
        self.tmp.cleanup()


class V2Blocks(unittest.TestCase):
    def setUp(self):
        self.root = Root()

    def tearDown(self):
        self.root.close()

    def test_complete_refs_build_without_error_and_keep_every_v1_field(self):
        doc, errors = self.root.build(v2_refs())
        self.assertEqual(errors, [])
        self.assertEqual(doc["schema_version"], cm.SCHEMA_V2)
        v1, _ = self.root.build(v2_refs(), "v1")
        for key in v1:
            if key != "schema_version":
                self.assertEqual(doc[key], v1[key], key)
        for block in cm.TYPED:
            self.assertIn(block, doc)
        self.assertNotIn("source", v1)

    def test_short_sha_is_refused(self):
        _, errors = self.root.build(v2_refs(source__final_handoff_sha="404d5f0c"))
        self.assertIn("source.final_handoff_sha is not a full-length sha: '404d5f0c'", errors)

    def test_null_needs_a_not_applicable_reason(self):
        refs = v2_refs(review__draft_pr_url=None)
        _, errors = self.root.build(refs)
        self.assertIn("review.draft_pr_url is null without a not_applicable reason", errors)
        refs["not_applicable"] = {"review.draft_pr_url": "opened by Vuong from the compare page"}
        doc, errors = self.root.build(refs)
        self.assertEqual(errors, [])
        self.assertIsNone(doc["review"]["draft_pr_url"])

    def test_derived_fields_typed_by_hand_are_refused(self):
        refs = v2_refs()
        refs["qualification"]["passed_positive_cases"] = ["QE-A"]
        refs["handoff"]["remaining_non_provider_debt"] = []
        _, errors = self.root.build(refs)
        self.assertIn("qualification.passed_positive_cases is derived; it must not be typed in the refs", errors)
        self.assertIn("handoff.remaining_non_provider_debt is derived; it must not be typed in the refs", errors)

    def test_merge_authority_provider_mode_and_live_status_are_guarded(self):
        _, errors = self.root.build(v2_refs(review__merge_authorized_by_this_handoff=True,
                                            runtime__provider_mode="LIVE", handoff__live_provider_status="PASS"))
        self.assertTrue(any(e.startswith("review.merge_authorized_by_this_handoff must be false") for e in errors))
        self.assertTrue(any(e.startswith("runtime.provider_mode 'LIVE'") for e in errors))
        self.assertIn("handoff.live_provider_status must be NOT_RUN in a non-provider handoff", errors)

    def test_unknown_field_is_refused(self):
        _, errors = self.root.build(v2_refs(runtime__port=18490))
        self.assertIn("runtime.port is not a v2 field", errors)

    def test_run_identity_fills_and_conflicts(self):
        refs = v2_refs(source__tested_checkout_sha=None)
        doc, errors = self.root.build(refs, identity={"source.tested_checkout_sha": B})
        self.assertEqual(errors, [])
        self.assertEqual(doc["source"]["tested_checkout_sha"], B)
        _, errors = self.root.build(v2_refs(), identity={"runtime.provider_mode": "OFF"})
        self.assertIn("runtime.provider_mode: refs say 'TEST_ADAPTER', run_identity.json says 'OFF'", errors)

    def test_receipts_are_required_in_v2(self):
        errors = []
        cm.build_v2(v2_refs(), None, errors, self.root.path)
        self.assertIn("qualification: v2 needs --receipts (the cases are derived, never typed)", errors)


class Cases(unittest.TestCase):
    def test_positive_refusal_and_ambiguous_cases(self):
        root = Root(rows=[matrix_row("QF-00-01", denied=["QE-D outsider"])], receipts=[
            receipt("QE-POS", ["setup (API, not under test): a draft", "POST /drafts 201; the revision holds the bytes"]),
            receipt("QE-REF", ["setup: a session", "outsider GET /sessions/x → 404 AI_NATIVE_NOT_FOUND",
                               "Send is disabled; nothing was dispatched"]),
            receipt("QE-AMB", ["branch 409 on plan READY", "Approve refused"]),
            receipt("QE-EMPTY", ["setup: only setup"]),
            receipt("QE-D", ["the outsider reads the panel"]),
            receipt("QE-BLK", ["x"], status="BLOCKED", blocked_by="cell data · no legacy row"),
        ])
        try:
            doc, errors = root.build(v2_refs())
            q = doc["qualification"]
            self.assertEqual([c["test_id"] for c in q["passed_positive_cases"]], ["QE-POS"])
            self.assertEqual([c["test_id"] for c in q["passed_refusal_cases"]], ["QE-REF"])
            self.assertEqual([c["test_id"] for c in q["ambiguous_cases"]], ["QE-AMB", "QE-D", "QE-EMPTY"])
            self.assertEqual(q["passed_positive_cases"][0]["mapped_requirement_ids"], ["QF-00-01"])
            debt = doc["handoff"]["remaining_non_provider_debt"]
            self.assertEqual([(d["id"], d["status"]) for d in debt], [("QE-BLK", "BLOCKED")])
            self.assertEqual(errors, [])
        finally:
            root.close()

    def test_missing_clauses_and_failed_attempts_are_derived(self):
        root = Root(rows=[matrix_row("QF-00-01"), matrix_row("QF-06-10", "NOT_RUN", "NATIVE_PROVIDER_EXCLUDED",
                                                             missing="export to a native provider target")],
                    receipts=[receipt("QE-A", ["GET / 200"], limitation="screenshots not compared",
                                      failed=["attempts/QE-A-1 (failed: timeout)", "attempts/QE-A-0 (skipped: no error text)"])])
        try:
            doc, _ = root.build(v2_refs())
            q = doc["qualification"]
            self.assertEqual([(c["ref"], c["kind"]) for c in q["missing_clauses"]],
                             [("QE-A", "receipt.limitation"), ("QF-06-10", "matrix.missing_clause")])
            self.assertEqual(q["failed_attempt_refs"], [{"test_id": "QE-A", "ref": "attempts/QE-A-1 (failed: timeout)"}])
            self.assertEqual(doc["handoff"]["debt_scan"]["excluded_from_debt"], {"matrix:PROVIDER_PENDING": 1})
        finally:
            root.close()


class Debt(unittest.TestCase):
    def test_empty_debt_is_a_scan_result(self):
        root = Root()
        try:
            doc, errors = root.build(v2_refs())
            self.assertEqual(errors, [])
            self.assertEqual(doc["handoff"]["remaining_non_provider_debt"], [])
            scan = doc["handoff"]["debt_scan"]
            self.assertEqual(scan["rows_scanned"], {"matrix": 1, "qe_t": 1, "findings": 1, "receipts": 1})
            self.assertTrue(all(scan["sources"].values()))
        finally:
            root.close()

    def test_open_rows_findings_and_transfers(self):
        root = Root(qe=[("QE-T101", "BLOCKED"), ("QE-T105", "NOT_RUN"), ("QE-T001", "PASS")],
                    findings=[("F30", "open: request C5 for the shell owner"), ("F20", "alpha half fixed; the Run Library half stays open"),
                              ("F16", "fixed (DX-364): the dock takes 220 px while the editor is open, Save beside it"),
                              ("F64", "recorded, DX-426"), ("F35", "partial, DX-422")])
        try:
            refs = v2_refs(handoff__explicit_bobby_transfers=[{"id": "QE-T101", "to": "Bobby", "ref": "DX-298"}])
            doc, errors = root.build(refs)
            self.assertEqual(errors, [])
            debt = {d["id"]: d for d in doc["handoff"]["remaining_non_provider_debt"]}
            self.assertEqual(sorted(debt), ["F20", "F30", "F35", "QE-T101", "QE-T105"])
            self.assertEqual(debt["QE-T101"]["transferred_to"], "Bobby")
            self.assertEqual(doc["handoff"]["debt_scan"]["ambiguous_findings"], [{"id": "F64", "disposition": "recorded, DX-426"}])
        finally:
            root.close()

    def test_transfer_of_a_row_that_is_not_open_is_refused(self):
        root = Root()
        try:
            _, errors = root.build(v2_refs(handoff__explicit_bobby_transfers=[{"id": "QE-T001", "to": "Bobby"}]))
            self.assertIn("handoff.explicit_bobby_transfers: QE-T001 is not an open row of any register", errors)
        finally:
            root.close()

    def test_missing_report_means_debt_cannot_be_proven(self):
        root = Root()
        try:
            (root.path / "REAL_BROWSER_E2E_REPORT.md").unlink()
            _, errors = root.build(v2_refs())
            self.assertIn("debt: REAL_BROWSER_E2E_REPORT.md is missing, so open findings cannot be scanned", errors)
        finally:
            root.close()


class Cli(unittest.TestCase):
    def run_cli(self, root, refs, *args):
        refs_path = root.path / "refs.json"
        refs_path.write_text(json.dumps(refs))
        return subprocess.run([sys.executable, "-I", str(TOOLS / "closing_manifest.py"), "--refs", str(refs_path),
                               "--receipts", str(root.receipts), "--root", str(root.path), *args],
                              capture_output=True, text=True)

    def test_check_reads_a_written_v1_manifest_through_v1_and_v2_once_written(self):
        root = Root()
        try:
            refs = v2_refs()
            self.assertEqual(self.run_cli(root, refs, "--schema", "v1", "--write").returncode, 0)
            done = self.run_cli(root, refs, "--check")
            self.assertEqual(done.returncode, 0, done.stderr)
            self.assertIn("checked through v1", done.stderr)
            self.assertEqual(json.loads(done.stdout)["schema_version"], cm.SCHEMA_V1)
            self.assertEqual(self.run_cli(root, refs, "--schema", "v2", "--check").returncode, 1)
            self.assertEqual(self.run_cli(root, refs, "--schema", "v2", "--write").returncode, 0)
            done = self.run_cli(root, refs, "--check")
            self.assertEqual(done.returncode, 0, done.stderr)
            self.assertEqual(json.loads(done.stdout)["schema_version"], cm.SCHEMA_V2)
        finally:
            root.close()

    def test_same_inputs_give_the_same_bytes(self):
        root = Root()
        try:
            first = self.run_cli(root, v2_refs()).stdout
            self.assertEqual(first, self.run_cli(root, v2_refs()).stdout)
        finally:
            root.close()


if __name__ == "__main__":
    unittest.main()
