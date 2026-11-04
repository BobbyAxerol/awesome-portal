"""Job validation, result contract, timeout, determinism, CLI end to end, numpy-free runtime, contract copies."""

from __future__ import annotations

import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

import ai_native_preview_make_samples as make_samples
import ai_native_preview_support as s
from ai_native_preview import LABEL
from ai_native_preview.job import BUNDLED_CONTRACT_DIR, REPO_CONTRACT_DIR, load_contract

ROWS = s.fixture_rows(320, skip=(250, 251, 252))
SLOW_BODY = ("    total = 0.0\n    for i in range(400000):\n        total = total + i\n"
             + s.ret("0.0"))


def _target_job(**kw):
    return s.make_job("TARGET", [s.target("CANDIDATE", s.TEMPLATE)], s.window(ROWS, 96, len(ROWS), 96), **kw)


class Rejections(unittest.TestCase):
    def _reject(self, job, reason, code=None):
        r = s.run_inproc(job)
        self.assertEqual((r["status"], r["terminal_reason"]), ("FAILED", reason))
        if code:
            self.assertEqual(r["failure"]["code"], code)
        self.assertEqual(r["artifacts"], [])
        self.assertTrue(s.result_validator().is_valid(r))
        return r

    def test_schema_violation(self):
        job = _target_job()
        del job["loader"]
        self.assertIn("loader", self._reject(job, "JOB_INVALID")["stderr_tail"])

    def test_source_digest_must_match_the_bytes(self):
        job = _target_job()
        job["targets"][0]["source_text"] += "\n"
        self._reject(job, "INPUT_DIGEST_MISMATCH", "SOURCE_DIGEST_MISMATCH")

    def test_rows_digest_must_match(self):
        job = _target_job()
        job["bars"]["rows"][5]["close"] = "1.00"
        self._reject(job, "INPUT_DIGEST_MISMATCH", "BARS_DIGEST_MISMATCH")

    def test_mode_shape_rules(self):
        overlap = s.make_job("OVERLAP", [s.target("CANDIDATE", s.TEMPLATE)], s.window(ROWS, 96, 200, 96))
        self._reject(overlap, "JOB_INVALID")
        parity = s.make_job("REFACTOR_PARITY", [s.target("CANDIDATE", s.TEMPLATE)], s.window(ROWS, 96, 200, 96))
        self._reject(parity, "JOB_INVALID")
        bad_cut = s.make_job("PREFIX_INVARIANCE", [s.target("CANDIDATE", s.TEMPLATE)], s.window(ROWS, 96, 200, 96),
                             perturbation={"cutoff_index": 50, "seed": 1})
        self._reject(bad_cut, "JOB_INVALID")
        window = s.window(ROWS, 96, 200, 96)
        window["lead_in_count"] = 95
        window_job = s.make_job("TARGET", [s.target("CANDIDATE", s.TEMPLATE)], window)
        self._reject(window_job, "JOB_INVALID")

    def test_unaddressable_job_raises(self):
        from ai_native_preview import run_preview

        with self.assertRaises(run_preview.NoAddressableResult):
            s.run_inproc({"schema_version": "x"})


@s.needs_definition_file
class ResultContract(unittest.TestCase):
    def test_every_sample_gives_a_schema_valid_result_with_the_expected_outcome(self):
        expected = json.loads((s.SAMPLES / "expected.json").read_text(encoding="utf-8"))
        validator = s.result_validator()
        for name, want in expected.items():
            job = s.job_sample(name)
            r = s.run_inproc(job)
            self.assertTrue(validator.is_valid(r), (name, validator.errors(r)))
            self.assertEqual((r["status"], r["terminal_reason"]), (want["status"], want["terminal_reason"]), name)
            if "differing_bars" in want:
                self.assertEqual(s.artifact(r, "e2")["inline_rows"][0]["differing_bars"], want["differing_bars"], name)
            loader = s.text_json(r, "loader")
            self.assertEqual(loader["label"], LABEL)

    def test_no_metric_or_link_field_is_ever_written(self):
        r = s.run_inproc(s.job_sample("job.preview.refactor_parity.json"))
        text = json.dumps(r).lower()
        for word in ("sharpe", "final_equity", "num_trades", "drawdown", "href", "http"):
            self.assertNotIn(word, text)

    def test_a_2048_bar_window_is_staged_or_partial_never_silently_cut(self):
        rows = s.fixture_rows(2100, skip=())
        job = s.make_job("TARGET", [s.target("CANDIDATE", s.CONTINUOUS, {"notional": 1000})],
                         s.window(rows, 52, 2100, 24), name="bigwindow")
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        staged = s.run_inproc(job, artifact_dir=Path(tmp.name))
        series = s.artifact(staged, "target_candidate")
        self.assertEqual((staged["status"], series["storage"], series["rows_count"], series["truncated"]),
                         ("SUCCEEDED", "STAGED", 2048, False))
        self.assertEqual(len(s.rows_of(staged, "target_candidate", Path(tmp.name))), 2048)
        inline = s.run_inproc(job)
        series = s.artifact(inline, "target_candidate")
        self.assertEqual((inline["status"], inline["terminal_reason"], series["truncated"], series["coverage"]),
                         ("PARTIAL", "OUTPUT_CAP_REACHED", True, "PARTIAL"))
        self.assertTrue(s.result_validator().is_valid(inline))

    def test_determinism_same_job_same_digests(self):
        job = s.job_sample("job.preview.overlap.json")
        a, b = s.run_inproc(job), s.run_inproc(job)
        self.assertEqual(s.deterministic_view(a), s.deterministic_view(b))
        self.assertEqual(a["reproducibility"]["code_digest"], job["targets"][0]["source_digest"])
        self.assertEqual(a["reproducibility"]["definitions_version"], "alpha_preview.v1")


@s.needs_definition_file
class Limits(unittest.TestCase):
    def test_wall_timeout_is_timed_out_with_a_partial_series(self):
        text = s.multi_def(SLOW_BODY)
        job = s.make_job("TARGET", [s.target("CANDIDATE", text, {})], s.window(ROWS, 8, 300, 8),
                         budget={"wall_ms": 1500}, name="slowwall")
        code, r, proc, tmp = s.run_cli(job, "--no-rlimit", timeout=60)
        self.addCleanup(shutil.rmtree, tmp, True)
        self.assertEqual(code, 0, proc.stderr)
        self.assertEqual((r["status"], r["terminal_reason"]), ("TIMED_OUT", "WALL_TIME_LIMIT"))
        series = s.artifact(r, "target_candidate")
        self.assertEqual(series["coverage"], "PARTIAL")
        self.assertGreater(series["rows_count"], 0)
        self.assertLess(series["rows_count"], 292)
        self.assertEqual(r["coverage"], {"state": "PARTIAL", "bars_scanned": series["rows_count"], "next_cursor": None})
        self.assertTrue(s.result_validator().is_valid(r))

    def test_cpu_limit_is_timed_out_cpu(self):
        text = s.multi_def(SLOW_BODY)
        job = s.make_job("TARGET", [s.target("CANDIDATE", text, {})], s.window(ROWS, 8, 300, 8),
                         budget={"cpu_ms": 1000}, name="slowcpu")
        code, r, proc, tmp = s.run_cli(job, timeout=60)
        self.addCleanup(shutil.rmtree, tmp, True)
        self.assertEqual(code, 0, proc.stderr)
        self.assertEqual((r["status"], r["terminal_reason"]), ("TIMED_OUT", "CPU_TIME_LIMIT"))
        self.assertEqual(s.artifact(r, "target_candidate")["coverage"], "PARTIAL")
        self.assertEqual(r["enforcement"]["rlimit_cpu"], "ENFORCED")

    def test_enforcement_record_names_every_limit(self):
        code, r, proc, tmp = s.run_cli(s.job_sample("job.preview.target.json"))
        self.addCleanup(shutil.rmtree, tmp, True)
        self.assertEqual(code, 0, proc.stderr)
        enf = r["enforcement"]
        self.assertEqual(set(enf), {"rlimit_as", "rlimit_cpu", "rlimit_fsize", "rlimit_nofile", "rlimit_core",
                                    "wall_alarm", "network", "subprocess", "container"})
        self.assertEqual((enf["network"], enf["subprocess"], enf["container"]), ("BEST_EFFORT", "BEST_EFFORT", "NOT_ENFORCED"))
        self.assertEqual(enf["rlimit_cpu"], "ENFORCED")
        self.assertEqual(enf["wall_alarm"], "ENFORCED")
        self.assertEqual(enf["rlimit_as"], "NOT_ENFORCED" if sys.platform == "darwin" else "ENFORCED")


@s.needs_definition_file
class Cli(unittest.TestCase):
    def test_cli_end_to_end_with_the_samples(self):
        expected = json.loads((s.SAMPLES / "expected.json").read_text(encoding="utf-8"))
        # S10-C1 (F7-12): the published files; without packages/ the rendered documents.
        names = sorted(p.name for p in s.B2_SAMPLES.glob("job.preview.*.json")) if s.B2_SAMPLES.is_dir() else sorted(expected)
        self.assertTrue(names)
        for name in names:
            code, r, proc, tmp = s.run_cli(s.job_sample_path(name) or s.job_sample(name))
            self.addCleanup(shutil.rmtree, tmp, True)
            self.assertEqual(code, 0, (name, proc.stderr))
            self.assertTrue(s.result_validator().is_valid(r), name)
            if name in expected:
                self.assertEqual(r["status"], expected[name]["status"], name)
            self.assertIn("modules: numpy=absent", r["stderr_tail"])
            self.assertIsNone(r["reproducibility"]["numpy"])

    def test_results_do_not_depend_on_numpy_being_hidden(self):
        job = s.job_sample("job.preview.prefix_invariance.json")
        views = []
        for env in ({"AI_NATIVE_ANALYSIS_NO_NUMPY": "1"}, {"AI_NATIVE_ANALYSIS_NO_NUMPY": ""}):
            code, r, proc, tmp = s.run_cli(job, env=env)
            self.addCleanup(shutil.rmtree, tmp, True)
            self.assertEqual(code, 0, proc.stderr)
            self.assertIn("modules: numpy=absent", r["stderr_tail"])
            views.append(s.deterministic_view(r))
        self.assertEqual(views[0], views[1])

    def test_bad_arguments_and_unreadable_job(self):
        code, r, proc, tmp = s.run_cli(s.SAMPLES / "does-not-exist.json")
        self.addCleanup(shutil.rmtree, tmp, True)
        self.assertEqual((code, r), (4, None))


class ContractCopies(unittest.TestCase):
    def test_bundled_job_schema_matches_the_published_copy(self):
        if REPO_CONTRACT_DIR is None:
            self.skipTest("S4-B2 packages/contracts/ai-native/preview/job.schema.json not landed")
        self.assertEqual((REPO_CONTRACT_DIR / "job.schema.json").read_bytes(),
                         (BUNDLED_CONTRACT_DIR / "job.schema.json").read_bytes())

    def test_samples_validate_and_are_freshly_rendered(self):
        contract = load_contract()
        rendered = make_samples.render()
        # S10-C1 (F7-12): only expected.json lives here; the published job samples are checked in test_ai_native_preview_samples.py.
        self.assertEqual((s.SAMPLES / "expected.json").read_text(encoding="utf-8"), make_samples.text_of(rendered["expected.json"]))
        for name, doc in rendered.items():
            if name.startswith("job."):
                self.assertEqual(contract.job_validator.errors(doc), [], name)
                self.assertEqual(contract.job_validator.errors(s.job_sample(name)), [], name)

    def test_result_schema_is_the_s3_one(self):
        self.assertEqual(load_contract().result_path.name, "result.schema.json")
        self.assertEqual(load_contract().result_path.parent.name, "analysis")


if __name__ == "__main__":
    unittest.main()
