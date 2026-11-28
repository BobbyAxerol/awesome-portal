#!/usr/bin/env python3
"""Stdlib unit tests for scripts/quantbt-surface-fingerprint.py."""
from __future__ import annotations

import importlib.util
import json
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
        head = qsf.compute_fingerprint(REPO, "HEAD")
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
            code, res = qsf.verify_receipt(REPO, fixture_receipt, "HEAD")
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
            code, res = qsf.verify_receipt(REPO, partial_receipt, "HEAD")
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
            code, res = qsf.verify_receipt(REPO, real_receipt, "HEAD")
            self.assertEqual(code, 0)
            self.assertEqual(res["summary"]["reused_verified"], 6)
            self.assertEqual(res["summary"]["reverify_required"], 0)


if __name__ == "__main__":
    unittest.main()
