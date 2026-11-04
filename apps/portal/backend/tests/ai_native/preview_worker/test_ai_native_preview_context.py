"""Context parity with research_child.py:1117-1147 and the output check (DX-121)."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

import ai_native_preview_support as s
from ai_native_preview import PREVIEW_ENTRYPOINT_RAISED, PREVIEW_OUTPUT_INVALID

ROWS = s.fixture_rows()  # 600 slots, gap at 300-302 → 597 rows


def _target_run(text: str, pins: dict, rows=ROWS, seed=None):
    job = s.make_job("TARGET", [s.target("CANDIDATE", text, pins)], s.window(rows, 0, len(rows), 0), seed=seed)
    tmp = tempfile.TemporaryDirectory()
    result = s.run_inproc(job, artifact_dir=Path(tmp.name))
    return result, s.rows_of(result, "target_candidate", Path(tmp.name)), tmp


@s.needs_definition_file
class TargetParity(unittest.TestCase):
    def _assert_parity(self, text: str, pins: dict):
        result, points, tmp = _target_run(text, pins)
        tmp.cleanup()
        self.assertEqual(result["status"], "SUCCEEDED", result["failure"])
        reference = s.reference_loop(text, ROWS, pins)
        self.assertEqual(len(points), len(reference))
        warmup = s.text_json(result, "contract")["warmup_bars"]
        for p, ref in zip(points, reference):
            if p["index"] < warmup:  # upstream writes 0.0, the preview writes absence (D-5)
                self.assertEqual((p["state"], p["value"], ref), ("WARMUP", None, 0.0))
            else:
                self.assertEqual((p["state"], p["value"]), ("VALUE", repr(ref)), p["index"])
        return points

    def test_template_target_equals_the_reference_loop_bar_for_bar(self):
        points = self._assert_parity(s.TEMPLATE, s.PINS)
        values = {p["value"] for p in points if p["state"] == "VALUE"}
        self.assertEqual(values, {"0.0", "1000.0", "-1000.0"})  # the fixture exercises all three regimes

    def test_continuous_floats_match_as_repr_strings(self):
        points = self._assert_parity(s.CONTINUOUS, {"notional": 1000})
        self.assertGreater(len({p["value"] for p in points}), 500)

    def test_gap_is_carried_and_flagged_never_filled(self):
        result, points, tmp = _target_run(s.TEMPLATE, s.PINS)
        tmp.cleanup()
        times = [r["t_open_utc_ms"] for r in ROWS]
        jump = next(i for i in range(1, len(times)) if times[i] - times[i - 1] > s.H1)  # first row after the gap
        self.assertEqual(jump, 300)
        for p in points:
            if p["state"] == "WARMUP":
                self.assertIsNone(p["history_spans_gap"])
            else:
                self.assertEqual(p["history_spans_gap"], p["index"] - 96 < jump <= p["index"], p["index"])
        self.assertEqual(len(points), 597)  # no synthetic bars for the 3 missing slots


@s.needs_definition_file
class ContextContent(unittest.TestCase):
    def test_bar_index_history_length_timestamp_parameters_and_seed(self):
        probes = {
            'context["bar_index"] * 10000 + len(context["history"]["close"])': lambda i, r: i * 10000 + 9,
            'context["timestamp_utc_ms"] / 1000': lambda i, r: r["t_open_utc_ms"] / 1000,
            'context["parameters"]["k"] + context["random_seed"]': lambda i, r: 7 + 5,
            'len(context["history"])': lambda i, r: 2,
        }
        for expr, expected in probes.items():
            text = s.multi_def(s.ret(expr), required='["close", "volume"]')
            result, points, tmp = _target_run(text, {"k": 7}, rows=ROWS[:40], seed=5)
            tmp.cleanup()
            self.assertEqual(result["status"], "SUCCEEDED", (expr, result["failure"]))
            for p in points[8:]:
                self.assertEqual(p["value"], repr(float(expected(p["index"], ROWS[p["index"]]))), expr)

    def test_history_is_past_only_and_ends_at_the_bar(self):
        text = s.multi_def(s.ret('context["history"]["close"][-1] - context["history"]["close"][0]'))
        result, points, tmp = _target_run(text, {}, rows=ROWS[:40])
        tmp.cleanup()
        for p in points[8:]:
            i = p["index"]
            self.assertEqual(p["value"], repr(float(ROWS[i]["close"]) - float(ROWS[i - 8]["close"])))


@s.needs_definition_file
class OutputCheck(unittest.TestCase):
    CONTRACT_MSG = "E17 imported Alpha returned an invalid output contract"
    SIGNAL_MSG = "E17 imported Alpha returned an invalid signal notional"

    def _fail(self, body: str):
        result, _points, tmp = None, None, None
        job = s.make_job("TARGET", [s.target("CANDIDATE", s.multi_def(body), {})], s.window(ROWS[:40], 0, 40, 0))
        result = s.run_inproc(job)
        self.assertEqual(result["status"], "FAILED")
        self.assertEqual(result["terminal_reason"], PREVIEW_OUTPUT_INVALID)
        self.assertNotIn("target_candidate", [a["artifact_key"] for a in result["artifacts"]])  # no numbers on FAILED
        self.assertTrue(s.result_validator().is_valid(result))
        return result["failure"]

    def test_wrong_schema_version_or_extra_key_is_the_contract_message(self):
        bad_version = '    return {"schema_version": "research.imported-signal-notional-output.v2", "signal_notional": 1.0}\n'
        extra_key = ('    return {"schema_version": "research.imported-signal-notional-output.v1", "signal_notional": 1.0, '
                     '"note": 1}\n')
        not_dict = "    return 1.0\n"
        for body in (bad_version, extra_key, not_dict):
            self.assertEqual(self._fail(body), {"code": PREVIEW_OUTPUT_INVALID, "detail": self.CONTRACT_MSG})

    def test_nan_bool_string_and_huge_values_are_the_signal_message(self):
        for expr in ('float("nan")', "True", '"1.0"', "1e13", 'float("inf")', "10 ** 400"):
            self.assertEqual(self._fail(s.ret(expr)), {"code": PREVIEW_OUTPUT_INVALID, "detail": self.SIGNAL_MSG}, expr)

    def test_an_entrypoint_exception_is_typed_without_traceback(self):
        failure = self._fail("    x = 1 / 0\n" + s.ret("0.0"))
        self.assertEqual(failure["code"], PREVIEW_ENTRYPOINT_RAISED)
        self.assertEqual(failure["detail"], "the entrypoint raised ZeroDivisionError at bar index 8")

    def test_more_than_twelve_pins_never_reach_the_entrypoint(self):
        job = s.make_job("TARGET", [s.target("CANDIDATE", s.TEMPLATE, {f"p{i}": i for i in range(13)})],
                         s.window(ROWS[:120], 96, 120, 96))
        result = s.run_inproc(job)
        self.assertEqual((result["status"], result["terminal_reason"]), ("FAILED", "JOB_INVALID"))


if __name__ == "__main__":
    unittest.main()
