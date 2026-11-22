"""Artifact placement: INLINE, STAGED (paginated), truncated (output cap), NOT_PERSISTED; digests and sizes."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

import ai_native_analysis_support as s
from ai_native_analysis import errors, limits
from ai_native_analysis.artifacts import ArtifactWriter
from ai_native_analysis.digests import canonical_json, sha256_bytes, sha256_text

ROWS = [{"i": i, "v": f"{i}.5", "ok": i % 2 == 0, "n": None} for i in range(100)]


def writer(tmp=None, **budget):
    b = limits.Budget.from_job({**limits.DEFAULT_BUDGET, **budget})
    return ArtifactWriter(b, Path(tmp) if tmp else None, limits.IoCounter())


class Placement(unittest.TestCase):
    def test_inline_digest_is_canonical_json_of_the_rows(self):
        w = writer()
        m = w.add("t", "TABLE", "T", ROWS, columns=["i", "v", "ok", "n"])
        self.assertEqual(m["storage"], "INLINE")
        text = canonical_json(m["inline_rows"])
        self.assertEqual(m["digest"], sha256_text(text))
        self.assertEqual(m["size_bytes"], len(text.encode()))
        self.assertEqual(m["rows_count"], 100)
        self.assertFalse(m["truncated"])

    def test_staged_jsonl_is_paginated_not_truncated(self):
        with tempfile.TemporaryDirectory() as tmp:
            w = writer(tmp, inline_rows_max=10)
            m = w.add("t", "TABLE", "T", ROWS, columns=["i", "v", "ok", "n"])
            data = (Path(tmp) / "t.jsonl").read_bytes()
        self.assertEqual(m["storage"], "STAGED")
        self.assertEqual(m["staged_ref"], "t.jsonl")
        self.assertEqual(m["digest"], sha256_bytes(data))
        self.assertEqual(m["size_bytes"], len(data))
        self.assertEqual(m["rows_count"], 100)
        self.assertEqual(len(m["inline_rows"]), 10)
        self.assertFalse(m["truncated"])
        self.assertEqual(m["coverage"], "COMPLETE")
        lines = data.decode().splitlines()
        self.assertEqual([json.loads(x) for x in lines], ROWS)
        self.assertEqual(lines[0], canonical_json(ROWS[0]))

    def test_output_cap_truncates_the_staged_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            w = writer(tmp, inline_rows_max=10, output_bytes=2000)
            m = w.add("t", "TABLE", "T", ROWS, columns=["i", "v", "ok", "n"])
            rows_in_file = len((Path(tmp) / "t.jsonl").read_text().splitlines())
        self.assertEqual(m["storage"], "STAGED")
        self.assertTrue(m["truncated"])
        self.assertEqual(m["coverage"], "PARTIAL")
        self.assertEqual(m["rows_count"], rows_in_file)
        self.assertLess(rows_in_file, 100)
        self.assertLessEqual(w.used_bytes, 2000)

    def test_no_artifact_dir_keeps_an_inline_prefix_marked_truncated(self):
        w = writer(inline_rows_max=10)
        m = w.add("t", "TABLE", "T", ROWS, columns=["i", "v", "ok", "n"])
        self.assertEqual(m["storage"], "INLINE")
        self.assertTrue(m["truncated"])
        self.assertEqual(m["rows_count"], 10)
        self.assertEqual(m["coverage"], "PARTIAL")

    def test_nothing_fits_is_not_persisted(self):
        w = writer(output_bytes=1)
        m = w.add("t", "TABLE", "T", ROWS, columns=["i"])
        self.assertEqual(m["storage"], "NOT_PERSISTED")
        self.assertEqual(m["not_persisted_reason"], errors.NP_OUTPUT_CAP)
        self.assertIsNone(m["digest"])
        self.assertIsNone(m["inline_rows"])

    def test_cells_must_be_flat(self):
        w = writer()
        with self.assertRaises(ValueError):
            w.add("t", "TABLE", "T", [{"a": {"nested": 1}}])
        with self.assertRaises(ValueError):
            w.add("t2", "TABLE", "T", [{"a": 1.5}])
        with self.assertRaises(ValueError):
            w.add("Bad", "TABLE", "T", [])


class InJobs(unittest.TestCase):
    def job(self, **budget):
        return s.make_job("CANDLE_FEATURES", {"features": ["body", "range"], "window": 20, "events": []},
                          bars=s.lcg_series(300), budget=budget)

    def test_paginated_job_succeeds(self):
        with tempfile.TemporaryDirectory() as tmp:
            r = s.run_inproc(self.job(inline_rows_max=50), artifact_dir=Path(tmp))
            self.assertTrue((Path(tmp) / "features.jsonl").is_file())
        self.assertEqual(r["status"], "SUCCEEDED")
        self.assertEqual(s.artifact(r, "features")["storage"], "STAGED")
        self.assertEqual(r["coverage"]["state"], "COMPLETE")

    def test_output_cap_makes_the_job_partial_not_timed_out(self):
        with tempfile.TemporaryDirectory() as tmp:
            r = s.run_inproc(self.job(inline_rows_max=50, output_bytes=12000), artifact_dir=Path(tmp))
        self.assertEqual(r["status"], "PARTIAL")
        self.assertEqual(r["terminal_reason"], errors.OUTPUT_CAP_REACHED)
        self.assertIsNone(r["failure"])
        self.assertTrue(s.artifact(r, "features")["truncated"])
        self.assertEqual(r["coverage"]["state"], "PARTIAL")
        self.assertIsNone(r["coverage"]["next_cursor"])  # the scan itself was complete
        self.assertTrue(s.result_validator().is_valid(r))


if __name__ == "__main__":
    unittest.main()
