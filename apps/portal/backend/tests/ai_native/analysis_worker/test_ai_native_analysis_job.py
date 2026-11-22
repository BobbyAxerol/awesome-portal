"""Job loading: contract source, schema and semantic rejections, validator subset, samples."""

from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path

import ai_native_analysis_make_samples as make_samples
import ai_native_analysis_support as s
from ai_native_analysis import errors, run_job
from ai_native_analysis.job import BUNDLED_CONTRACT_DIR, REPO_CONTRACT_DIR, load_contract
from ai_native_analysis.validator import SchemaUnsupported, Validator


def base_job():
    return s.make_job("EPISODES", {"predicate": {"feature": "range", "op": ">=", "value": "1.2"},
                                   "overlap_policy": "NON_OVERLAPPING_FIRST_WINS", "horizon_bars": 3},
                      bars=s.lcg_series(32), labels_allowed=True)


class Rejections(unittest.TestCase):
    def test_schema_violation_is_job_invalid_with_errors_in_stderr(self):
        job = base_job()
        del job["spec"]["question"]
        r = s.run_inproc(job)
        self.assertEqual(r["status"], "FAILED")
        self.assertEqual(r["terminal_reason"], errors.JOB_INVALID)
        self.assertIn("question", r["stderr_tail"])
        self.assertTrue(s.result_validator().is_valid(r))

    def test_code_artifact_must_render_the_spec(self):
        job = base_job()
        job["spec"]["parameters"]["horizon_bars"] = 5  # code still renders horizon 3
        r = s.run_inproc(job)
        self.assertEqual(r["terminal_reason"], errors.INPUT_DIGEST_MISMATCH)
        self.assertEqual(r["failure"]["code"], errors.CODE_MISMATCH)

    def test_bars_digest_must_match(self):
        job = base_job()
        job["bars"]["bars"][3]["close"] = job["bars"]["bars"][3]["high"]
        r = s.run_inproc(job)
        self.assertEqual(r["status"], "FAILED")
        self.assertEqual(r["terminal_reason"], errors.INPUT_DIGEST_MISMATCH)
        self.assertEqual(r["failure"]["code"], errors.BARS_DIGEST_MISMATCH)

    def test_effective_labels_never_widen_the_request(self):
        job = base_job()
        job["spec"]["labels_allowed"] = False
        r = s.run_inproc(job)
        self.assertEqual(r["terminal_reason"], errors.JOB_INVALID)

    def test_bars_must_belong_to_the_binding(self):
        job = base_job()
        job["spec"]["inputs"]["binding_ref"] = s.rid("mkt", "other")
        r = s.run_inproc(job)
        self.assertEqual(r["terminal_reason"], errors.JOB_INVALID)

    def test_misaligned_bar_is_typed(self):
        job = base_job()
        job["bars"]["bars"][2]["t_open_utc_ms"] += 1
        r = s.run_inproc(s.rebuild(job))
        self.assertEqual(r["terminal_reason"], errors.BARS_INVALID)

    def test_no_ids_means_no_addressable_result(self):
        job = base_job()
        job["analysis_id"] = "bad"
        with self.assertRaises(run_job.NoAddressableResult):
            s.run_inproc(job)
        code, r, proc = s.run_cli(job, "--no-rlimit")
        self.assertEqual(code, 4)
        self.assertIsNone(r)
        with tempfile.TemporaryDirectory() as tmp:
            garbage = Path(tmp) / "g.json"
            garbage.write_text("{not json")
            code, r, _ = s.run_cli(garbage, "--no-rlimit")
        self.assertEqual(code, 4)


class Contract(unittest.TestCase):
    @unittest.skipUnless((REPO_CONTRACT_DIR / "job.schema.json").is_file(), "S3-B1 contract not in this tree")
    def test_repo_contract_is_used_and_bundled_copy_matches(self):
        self.assertEqual(load_contract().source, "REPO")
        for name in ("job.schema.json", "result.schema.json"):
            self.assertEqual((BUNDLED_CONTRACT_DIR / name).read_bytes(), (REPO_CONTRACT_DIR / name).read_bytes(),
                             f"re-copy {name} from packages/contracts/ai-native/analysis/")

    def test_env_override_selects_the_bundled_copy(self):
        old = os.environ.get("AI_NATIVE_ANALYSIS_CONTRACT_DIR")
        os.environ["AI_NATIVE_ANALYSIS_CONTRACT_DIR"] = str(BUNDLED_CONTRACT_DIR)
        try:
            self.assertEqual(load_contract().source, "ENV")
            self.assertEqual(s.run_inproc(base_job())["status"], "SUCCEEDED")
        finally:
            if old is None:
                os.environ.pop("AI_NATIVE_ANALYSIS_CONTRACT_DIR", None)
            else:
                os.environ["AI_NATIVE_ANALYSIS_CONTRACT_DIR"] = old

    @unittest.skipUnless(s.B1_SAMPLES.is_dir(), "S3-B1 samples not present")
    def test_b1_samples_validate(self):
        c = load_contract()
        for path in sorted(s.B1_SAMPLES.glob("*.json")):
            v = c.job_validator if path.name.startswith("job.") else c.result_validator
            self.assertEqual(v.errors(json.loads(path.read_text())), [], path.name)

    def test_samples_are_current(self):
        for name, doc in make_samples.samples().items():
            self.assertEqual((s.SAMPLES / name).read_text(), make_samples.render(doc), f"run ai_native_analysis_make_samples.py ({name})")


class ValidatorSubset(unittest.TestCase):
    def test_unknown_keyword_fails_closed(self):
        with self.assertRaises(SchemaUnsupported):
            Validator({"type": "object", "dependentRequired": {"a": ["b"]}})

    def test_keywords(self):
        v = Validator({
            "type": "object", "additionalProperties": False, "required": ["k"],
            "properties": {"k": {"oneOf": [{"type": "integer", "minimum": 0}, {"type": "string", "pattern": "^x"}]},
                           "u": {"type": "array", "uniqueItems": True, "items": {"type": "integer"}},
                           "m": {"type": "object", "propertyNames": {"pattern": "^[a-z]+$"}, "additionalProperties": {"type": "string"}}},
            "allOf": [{"if": {"properties": {"k": {"const": 1}}}, "then": {"required": ["u"]}}],
        })
        self.assertTrue(v.is_valid({"k": 0}))
        self.assertTrue(v.is_valid({"k": "xy"}))
        self.assertFalse(v.is_valid({"k": -1}))
        self.assertFalse(v.is_valid({"k": 1}))  # if/then
        self.assertTrue(v.is_valid({"k": 1, "u": [1, 2]}))
        self.assertFalse(v.is_valid({"k": 1, "u": [1, 1]}))
        self.assertFalse(v.is_valid({"k": 0, "m": {"A": "x"}}))
        self.assertFalse(v.is_valid({"k": 0, "z": 1}))
        self.assertFalse(v.is_valid({"k": True}))  # bool is not an integer


if __name__ == "__main__":
    unittest.main()
