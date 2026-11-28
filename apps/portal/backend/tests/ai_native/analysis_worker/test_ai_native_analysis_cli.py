"""CLI end to end: every sample → schema-valid result; RUNNING report; determinism; numpy off."""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import ai_native_analysis_support as s
from ai_native_analysis.job import BUNDLED_CONTRACT_DIR
from ai_native_analysis.validator import Validator

BUNDLED_RESULT = Validator(json.loads((BUNDLED_CONTRACT_DIR / "result.schema.json").read_text()))


def all_samples():
    paths = sorted(s.SAMPLES.glob("job.*.json"))
    if s.B1_SAMPLES.is_dir():
        paths = sorted(s.B1_SAMPLES.glob("job.*.json")) + paths
    return paths


class Samples(unittest.TestCase):
    def test_every_sample_writes_a_schema_valid_result(self):
        validator = s.result_validator()
        self.assertGreaterEqual(len(all_samples()), 7)
        for path in all_samples():
            with self.subTest(sample=path.name), tempfile.TemporaryDirectory() as tmp:
                code, r, proc = s.run_cli(path, "--no-rlimit", "--artifact-dir", str(Path(tmp) / "art"))
                self.assertEqual(code, 0, proc.stderr)
                self.assertEqual(validator.errors(r), [])
                self.assertEqual(BUNDLED_RESULT.errors(r), [])
                expected = "FAILED" if "invalid" in path.name else "SUCCEEDED"
                self.assertEqual(r["status"], expected, r["failure"])

    def test_running_report_then_result_with_rlimits_on(self):
        path = all_samples()[0]
        with tempfile.TemporaryDirectory() as tmp:
            running = Path(tmp) / "running.json"
            code, r, proc = s.run_cli(path, "--running-out", str(running), keep_dir=Path(tmp))
            report = json.loads(running.read_text())
        self.assertEqual(code, 0, proc.stderr)
        self.assertEqual(report["status"], "RUNNING")
        self.assertEqual(s.result_validator().errors(report), [])
        self.assertEqual(s.result_validator().errors(r), [])

    def test_module_entry_point_runs_with_the_worker_dir_on_the_path(self):
        path = all_samples()[0]
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "r.json"
            proc = subprocess.run([sys.executable, "-E", "-s", "-B", "-m", "ai_native_analysis.run_job", "--job", str(path),
                                   "--out", str(out), "--no-rlimit"], cwd=s.WORKER_ROOT, capture_output=True, text=True,
                                  timeout=60)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertEqual(s.result_validator().errors(json.loads(out.read_text())), [])


class Determinism(unittest.TestCase):
    def test_same_job_twice_and_without_numpy_gives_identical_outputs(self):
        for path in all_samples():
            with self.subTest(sample=path.name):
                _, r1, _ = s.run_cli(path, "--no-rlimit")
                _, r2, _ = s.run_cli(path, "--no-rlimit")
                _, r3, _ = s.run_cli(path, "--no-rlimit", env={"AI_NATIVE_ANALYSIS_NO_NUMPY": "1"})
                self.assertEqual(s.deterministic_view(r1), s.deterministic_view(r2))
                self.assertEqual(s.deterministic_view(r1), s.deterministic_view(r3))
                self.assertIsNone(r3["reproducibility"]["numpy"])


if __name__ == "__main__":
    unittest.main()
