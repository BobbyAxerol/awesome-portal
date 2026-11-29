#!/usr/bin/env python3
"""Stdlib unit tests for scripts/quantbt-surface-fingerprint.py."""
from __future__ import annotations

import importlib.util
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SCRIPT = REPO / "scripts" / "quantbt-surface-fingerprint.py"

spec = importlib.util.spec_from_file_location("quantbt_surface_fingerprint", SCRIPT)
assert spec and spec.loader
qsf = importlib.util.module_from_spec(spec)
spec.loader.exec_module(qsf)


class QuantbtSurfaceFingerprintTests(unittest.TestCase):
    def test_v150_and_ex1_head_have_identical_quantbt_surface_and_inherit_all_6_flows(self) -> None:
        base = qsf.compute_fingerprint(REPO, "v1.5.0")
        head = qsf.compute_fingerprint(REPO, "a403a7ee6")
        self.assertEqual(base["engine_pin_line"], "quantbt-engine[optimization]==1.1.1")
        self.assertEqual(head["engine_pin_line"], "quantbt-engine[optimization]==1.1.1")
        self.assertEqual(base["overall_sha256"], head["overall_sha256"])

        cmp_result = qsf.compare_fingerprints(REPO, base, head)
        self.assertTrue(cmp_result["overall_identical"])
        self.assertEqual(cmp_result["summary"]["reused_verified"], 6)
        self.assertEqual(cmp_result["summary"]["reverify_required"], 0)

    def test_ai_native_branch_triggers_selective_reverify_only_on_changed_surfaces(self) -> None:
        base = qsf.compute_fingerprint(REPO, "v1.5.0")
        ai_native = qsf.compute_fingerprint(REPO, "efaec6f5a")
        cmp_result = qsf.compare_fingerprints(REPO, base, ai_native)

        self.assertFalse(cmp_result["overall_identical"])
        self.assertEqual(cmp_result["surface_status"]["engine_pin"], "UNCHANGED")
        self.assertEqual(cmp_result["surface_status"]["strategy_kernel"], "UNCHANGED")
        self.assertEqual(cmp_result["surface_status"]["research_backend"], "CHANGED")
        self.assertEqual(cmp_result["surface_status"]["research_frontend"], "CHANGED")
        self.assertGreater(len(cmp_result["changed_files_by_surface"]["research_backend"]), 0)
        self.assertEqual(cmp_result["summary"]["reverify_required"], 6)

    def test_verify_receipt_fails_closed_on_fixture_lane_and_partial_flows(self) -> None:
        base = qsf.compute_fingerprint(REPO, "v1.5.0")
        all_pass = {fid: "PASS" for fid in qsf.FLOW_SPECS}

        with tempfile.TemporaryDirectory() as tmp:
            fixture_receipt = Path(tmp) / "fixture.json"
            fixture_receipt.write_text(
                json.dumps(
                    {
                        "schema_version": qsf.RECEIPT_SCHEMA_VERSION,
                        "lane": "FIXTURE_ONLY",
                        "fingerprint": base,
                        "flow_verdicts": all_pass,
                    }
                ),
                encoding="utf-8",
            )
            code, res = qsf.verify_receipt(REPO, fixture_receipt, "a403a7ee6")
            self.assertEqual(code, 1)
            self.assertEqual(res["summary"]["reused_verified"], 0)
            self.assertEqual(res["summary"]["reverify_required"], 6)

            partial_receipt = Path(tmp) / "partial.json"
            partial_verdicts = dict(all_pass, **{"QB-F6": "NOT_RUN"})
            partial_receipt.write_text(
                json.dumps(
                    {
                        "schema_version": qsf.RECEIPT_SCHEMA_VERSION,
                        "lane": "REAL_E2E_STABLE",
                        "fingerprint": base,
                        "flow_verdicts": partial_verdicts,
                    }
                ),
                encoding="utf-8",
            )
            code, res = qsf.verify_receipt(REPO, partial_receipt, "a403a7ee6")
            self.assertEqual(code, 1)
            self.assertEqual(res["summary"]["reused_verified"], 5)
            self.assertEqual(res["flows"]["QB-F6"]["verdict"], "REVERIFY_REQUIRED")

            real_receipt = Path(tmp) / "real.json"
            real_receipt.write_text(
                json.dumps(
                    {
                        "schema_version": qsf.RECEIPT_SCHEMA_VERSION,
                        "lane": "REAL_E2E_STABLE",
                        "fingerprint": base,
                        "flow_verdicts": all_pass,
                    }
                ),
                encoding="utf-8",
            )
            code, res = qsf.verify_receipt(REPO, real_receipt, "a403a7ee6")
            self.assertEqual(code, 0)
            self.assertEqual(res["summary"]["reused_verified"], 6)
            self.assertEqual(res["summary"]["reverify_required"], 0)

    def test_include_worktree_marks_dirty_surface_changed_without_mutating_repo(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            temp_repo = Path(tmp) / "repo"
            temp_repo.mkdir()
            subprocess.run(["git", "-C", str(temp_repo), "init", "-q"], check=True)
            subprocess.run(["git", "-C", str(temp_repo), "config", "user.email", "test@example.com"], check=True)
            subprocess.run(["git", "-C", str(temp_repo), "config", "user.name", "Test"], check=True)
            target_file = temp_repo / "apps/portal/backend/src/sample.py"
            target_file.parent.mkdir(parents=True)
            target_file.write_text("x = 1\n", encoding="utf-8")
            subprocess.run(["git", "-C", str(temp_repo), "add", "."], check=True)
            subprocess.run(["git", "-C", str(temp_repo), "commit", "-q", "-m", "init"], check=True)

            base = qsf.compute_fingerprint(temp_repo, "HEAD")
            target_file.write_text("x = 2\n", encoding="utf-8")
            dirty = qsf.dirty_surface_files(temp_repo)
            self.assertEqual(dirty, {"research_backend": ["apps/portal/backend/src/sample.py"]})

            cmp_res = qsf.compare_fingerprints(temp_repo, base, base, worktree_files=dirty)
            self.assertEqual(cmp_res["surface_status"]["research_backend"], "CHANGED")
            self.assertEqual(cmp_res["summary"]["reverify_required"], 6)
            self.assertFalse(cmp_res["overall_identical"])

    def test_select_gates_reports_quantbt_reused_verified_on_unchanged_tree(self) -> None:
        proc = subprocess.run(
            ["bash", str(REPO / "scripts/select-gates.sh"), "00e835b6c"],
            cwd=REPO,
            env={**os.environ, "QUANTBT_BASELINE_REF": "HEAD"},
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("QUANTBT: REUSED_VERIFIED (6/6 flows match baseline)", proc.stdout)

        proc_reverify = subprocess.run(
            ["bash", str(REPO / "scripts/select-gates.sh"), "00e835b6c"],
            cwd=REPO,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc_reverify.returncode, 0, proc_reverify.stderr)
        self.assertIn("QUANTBT: REVERIFY_REQUIRED (surfaces: research_backend; 6/6 flows)", proc_reverify.stdout)


if __name__ == "__main__":
    unittest.main()
