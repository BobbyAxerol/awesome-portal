"""S10-C1 (BR-42, F6-02, F6-03): `JobBars.as_of_utc_ms` is accepted; STAGED and truncated manifests say how many rows were cut."""

from __future__ import annotations

import copy
import tempfile
import unittest
from pathlib import Path

import ai_native_analysis_support as s
from ai_native_analysis import errors, limits
from ai_native_analysis.artifacts import ArtifactWriter
from ai_native_analysis.job import load_contract

ROWS = [{"i": i, "v": f"{i}.5"} for i in range(100)]
COLUMNS = ["i", "v"]


def writer(tmp=None, **budget):
    b = limits.Budget.from_job({**limits.DEFAULT_BUDGET, **budget})
    return ArtifactWriter(b, Path(tmp) if tmp else None, limits.IoCounter())


def episodes_job():
    return s.make_job("EPISODES", {"predicate": {"feature": "range", "op": ">=", "value": "1.2"},
                                   "overlap_policy": "NON_OVERLAPPING_FIRST_WINS", "horizon_bars": 3},
                      bars=s.lcg_series(32), labels_allowed=True)


class BarsAsOf(unittest.TestCase):
    def test_bars_read_time_is_accepted(self):
        job = episodes_job()
        job["bars"]["as_of_utc_ms"] = 1790000000000
        r = s.run_inproc(job)
        self.assertEqual(r["status"], "SUCCEEDED", r["stderr_tail"])
        self.assertTrue(s.result_validator().is_valid(r))

    def test_bars_read_time_is_a_utc_ms(self):
        job = episodes_job()
        job["bars"]["as_of_utc_ms"] = -1
        r = s.run_inproc(job)
        self.assertEqual(r["terminal_reason"], errors.JOB_INVALID)

    def test_a_job_without_it_still_runs(self):
        self.assertEqual(s.run_inproc(episodes_job())["status"], "SUCCEEDED")


class RowsDropped(unittest.TestCase):
    def test_truncated_staged_file_counts_the_cut_rows(self):
        with tempfile.TemporaryDirectory() as tmp:
            m = writer(tmp, inline_rows_max=10, output_bytes=1500).add("t", "TABLE", "T", ROWS, columns=COLUMNS)
        self.assertEqual(m["storage"], "STAGED")
        self.assertTrue(m["truncated"])
        self.assertGreater(m["rows_dropped"], 0)
        self.assertEqual(m["rows_count"] + m["rows_dropped"], 100)

    def test_paginated_staged_file_drops_nothing(self):
        with tempfile.TemporaryDirectory() as tmp:
            m = writer(tmp, inline_rows_max=10).add("t", "TABLE", "T", ROWS, columns=COLUMNS)
        self.assertEqual(m["storage"], "STAGED")
        self.assertFalse(m["truncated"])
        self.assertEqual(m["rows_dropped"], 0)

    def test_truncated_inline_prefix_counts_the_cut_rows(self):
        m = writer(inline_rows_max=10).add("t", "TABLE", "T", ROWS, columns=COLUMNS)
        self.assertEqual(m["storage"], "INLINE")
        self.assertEqual(m["rows_dropped"], 90)

    def test_complete_inline_and_not_persisted_carry_no_count(self):
        self.assertNotIn("rows_dropped", writer().add("t", "TABLE", "T", ROWS, columns=COLUMNS))
        self.assertNotIn("rows_dropped", writer(output_bytes=1).add("t", "TABLE", "T", ROWS, columns=["i"]))

    def test_partial_job_result_validates_with_the_count(self):
        job = s.make_job("CANDLE_FEATURES", {"features": ["body", "range"], "window": 20, "events": []},
                         bars=s.lcg_series(300), budget={"inline_rows_max": 50, "output_bytes": 12000})
        with tempfile.TemporaryDirectory() as tmp:
            r = s.run_inproc(job, artifact_dir=Path(tmp))
        features = s.artifact(r, "features")
        self.assertEqual(r["status"], "PARTIAL")
        self.assertEqual(features["rows_count"] + features["rows_dropped"], 300)
        self.assertTrue(s.result_validator().is_valid(r))


class Schema(unittest.TestCase):
    def setUp(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.staged = writer(tmp, inline_rows_max=10, output_bytes=1500).add("t", "TABLE", "T", ROWS, columns=COLUMNS)
        self.result = load_contract().result_validator

    def wrap(self, artifact):
        r = s.run_inproc(episodes_job())
        r = copy.deepcopy(r)
        r["status"], r["terminal_reason"] = "PARTIAL", errors.OUTPUT_CAP_REACHED
        r["artifacts"] = [artifact]
        return r

    def test_staged_count_validates(self):
        self.assertEqual(self.result.errors(self.wrap(self.staged)), [])

    def test_count_is_never_on_a_not_persisted_artifact(self):
        bad = {**self.staged, "storage": "NOT_PERSISTED", "inline_rows": None, "staged_ref": None, "digest": None,
               "size_bytes": None, "rows_count": None, "not_persisted_reason": errors.NP_OUTPUT_CAP}
        self.assertNotEqual(self.result.errors(self.wrap(bad)), [])

    def test_a_positive_count_means_truncated(self):
        bad = {**self.staged, "truncated": False, "coverage": "COMPLETE"}
        self.assertNotEqual(self.result.errors(self.wrap(bad)), [])


if __name__ == "__main__":
    unittest.main()
