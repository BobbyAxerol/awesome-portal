"""formula.v1: allowlist, typed failures, semantics, numpy parity."""

from __future__ import annotations

import json
import math
import random
import unittest

import ai_native_analysis_support as s
from ai_native_analysis import NUMPY, errors
from ai_native_analysis.formula import Evaluator, parse_formula_parameters, validate_expression


class _NoDeadline:
    def check(self):
        pass


def evaluate(expr, series=None, scalars=None, labels=False, use_numpy=True):
    parsed = parse_formula_parameters({"expression": expr, "output_name": "out"}, series=series or {},
                                      scalars=scalars or {}, bar_series=None)
    ev = Evaluator(parsed["env"], labels_allowed=labels, deadline=_NoDeadline(), use_numpy=use_numpy)
    return ev.evaluate(parsed["tree"]), ev


class Allowlist(unittest.TestCase):
    def assertRejected(self, expr, code, names=("a", "k")):
        with self.assertRaises(errors.AnalysisError) as cm:
            validate_expression(expr, set(names))
        self.assertEqual(cm.exception.code, code, expr)
        self.assertEqual(cm.exception.terminal, errors.FORMULA_INVALID)

    def test_rejections(self):
        self.assertRejected("__import__('os')", errors.FORMULA_CALL_NOT_ALLOWED)
        self.assertRejected("__import__", errors.FORMULA_NAME_NOT_ALLOWED)
        self.assertRejected("a.real", errors.FORMULA_ATTRIBUTE_NOT_ALLOWED)
        self.assertRejected("a.__class__.__bases__", errors.FORMULA_ATTRIBUTE_NOT_ALLOWED)
        self.assertRejected("b + 1", errors.FORMULA_NAME_NOT_ALLOWED)
        self.assertRejected("open('x')", errors.FORMULA_CALL_NOT_ALLOWED)
        self.assertRejected("a[0]", errors.FORMULA_TOKEN_NOT_ALLOWED)
        self.assertRejected("a > 1", errors.FORMULA_TOKEN_NOT_ALLOWED)
        self.assertRejected("a and k", errors.FORMULA_TOKEN_NOT_ALLOWED)
        self.assertRejected("(lambda: 1)()", errors.FORMULA_CALL_NOT_ALLOWED)
        self.assertRejected("[x for x in a]", errors.FORMULA_TOKEN_NOT_ALLOWED)
        self.assertRejected("'abc'", errors.FORMULA_TOKEN_NOT_ALLOWED)
        self.assertRejected("True + 1", errors.FORMULA_TOKEN_NOT_ALLOWED)
        self.assertRejected("mean(a, k=1)", errors.FORMULA_CALL_NOT_ALLOWED)
        self.assertRejected("mean(*a)", errors.FORMULA_CALL_NOT_ALLOWED)
        self.assertRejected("a % 2", errors.FORMULA_TOKEN_NOT_ALLOWED)
        self.assertRejected("a // 2", errors.FORMULA_TOKEN_NOT_ALLOWED)
        self.assertRejected("~k", errors.FORMULA_TOKEN_NOT_ALLOWED)
        self.assertRejected("1j", errors.FORMULA_TOKEN_NOT_ALLOWED)
        self.assertRejected("a if k else a", errors.FORMULA_TOKEN_NOT_ALLOWED)
        self.assertRejected("(k := 1)", errors.FORMULA_TOKEN_NOT_ALLOWED)
        self.assertRejected("f'{a}'", errors.FORMULA_TOKEN_NOT_ALLOWED)
        self.assertRejected("x = 1", errors.FORMULA_SYNTAX)
        self.assertRejected("1 +" * 700 + "1", errors.FORMULA_TOO_LARGE)
        self.assertRejected("abs(" * 80 + "1" + ")" * 80, errors.FORMULA_TOO_DEEP)
        self.assertRejected("a" * 2001, errors.FORMULA_TOO_LARGE)

    def test_b1_static_check_limits_are_admitted(self):
        validate_expression("abs(" * 64 + "a" + ")" * 64, {"a"})  # 64 nesting levels
        validate_expression("+".join(["a"] * 256), {"a"})  # 511 tokens

    def test_input_names_cannot_shadow_functions(self):
        with self.assertRaises(errors.AnalysisError):
            parse_formula_parameters({"expression": "1", "output_name": "o"}, series={"mean": ["1"]}, scalars={}, bar_series=None)
        with self.assertRaises(errors.AnalysisError):
            parse_formula_parameters({"expression": "1", "output_name": "code"}, series={}, scalars={}, bar_series=None)


class Semantics(unittest.TestCase):
    def test_scalar_and_vector_arithmetic(self):
        self.assertEqual(evaluate("2 ** 10 / 4 - 1")[0], 255.0)
        v, _ = evaluate("a * k + 1", series={"a": ["1", "2", "3"]}, scalars={"k": "0.5"})
        self.assertEqual(v, [1.5, 2.0, 2.5])
        self.assertEqual(evaluate("-a", series={"a": ["1", "-2"]})[0], [-1.0, 2.0])

    def test_functions(self):
        a = {"a": ["1", "2", "3", "4", "5", "6"]}
        self.assertEqual(evaluate("rolling_mean(a, 3)", series=a)[0], [None, None, 2.0, 3.0, 4.0, 5.0])
        self.assertEqual(evaluate("shift(a, 2)", series=a)[0], [None, None, 1.0, 2.0, 3.0, 4.0])
        self.assertEqual(evaluate("pct_change(a)", series=a)[0][1], 1.0)
        self.assertEqual(evaluate("sum(a)", series=a)[0], 21.0)
        self.assertEqual(evaluate("mean(a)", series=a)[0], 3.5)
        self.assertAlmostEqual(evaluate("std(a)", series=a)[0], math.sqrt(17.5 / 5), places=15)
        self.assertEqual(evaluate("max(a)", series=a)[0], 6.0)
        self.assertEqual(evaluate("min(a, 3)", series=a)[0], [1.0, 2.0, 3.0, 3.0, 3.0, 3.0])
        self.assertEqual(evaluate("mean(rolling_mean(a, 3))", series=a)[0], 3.5)  # nulls skipped
        rs = evaluate("rolling_std(a, 2)", series=a)[0]
        self.assertIsNone(rs[0])
        self.assertAlmostEqual(rs[1], math.sqrt(0.5), places=15)
        self.assertAlmostEqual(evaluate("log(exp(2))")[0], 2.0, places=15)
        self.assertEqual(evaluate("abs(-3) + sqrt(16)")[0], 7.0)

    def test_typed_runtime_failures(self):
        cases = [
            ("1 / 0", errors.FORMULA_DIVISION_BY_ZERO, {}),
            ("a / (a - 1)", errors.FORMULA_DIVISION_BY_ZERO, {"a": ["1", "2"]}),
            ("log(0)", errors.FORMULA_DOMAIN_ERROR, {}),
            ("sqrt(-1)", errors.FORMULA_DOMAIN_ERROR, {}),
            ("(-8) ** 0.5", errors.FORMULA_DOMAIN_ERROR, {}),
            ("9 ** 9 ** 9", errors.FORMULA_NON_FINITE, {}),
            ("exp(1000)", errors.FORMULA_NON_FINITE, {}),
            ("a + b", errors.FORMULA_SHAPE_MISMATCH, {"a": ["1"], "b": ["1", "2"]}),
            ("shift(a, -1)", errors.FORMULA_LOOKAHEAD_FORBIDDEN, {"a": ["1", "2"]}),
            ("rolling_mean(a, 0)", errors.FORMULA_ARGUMENTS_INVALID, {"a": ["1", "2"]}),
            ("mean(a, a)", errors.FORMULA_ARGUMENTS_INVALID, {"a": ["1", "2"]}),
        ]
        for expr, code, series in cases:
            with self.assertRaises(errors.AnalysisError, msg=expr) as cm:
                evaluate(expr, series=series)
            self.assertEqual(cm.exception.code, code, expr)

    def test_negative_shift_allowed_only_with_labels(self):
        v, _ = evaluate("shift(a, -1)", series={"a": ["1", "2"]}, labels=True)
        self.assertEqual(v, [2.0, None])


class NumpyParity(unittest.TestCase):
    @unittest.skipIf(NUMPY is None, "numpy absent or disabled (AI_NATIVE_ANALYSIS_NO_NUMPY=1)")
    def test_numpy_and_pure_paths_are_bit_identical(self):
        rng = random.Random(20261008)
        a = [repr(rng.uniform(0.5, 2.0)) for _ in range(1000)]
        b = [repr(rng.uniform(0.5, 2.0)) for _ in range(1000)]
        expr = "sqrt(abs(a * b - a / b + 3)) - rolling_mean(a, 7) * 2"
        v1, e1 = evaluate(expr, series={"a": a, "b": b}, use_numpy=True)
        v2, e2 = evaluate(expr, series={"a": a, "b": b}, use_numpy=False)
        self.assertTrue(e1.numpy_used)
        self.assertFalse(e2.numpy_used)
        self.assertEqual(v1, v2)


class FormulaJobs(unittest.TestCase):
    def test_failed_job_is_typed_with_failure_code(self):
        job = s.make_job("FORMULA", {"expression": "a / 0", "output_name": "x"}, series={"a": ["1"]})
        r = s.run_inproc(job)
        self.assertEqual(r["status"], "FAILED")
        self.assertEqual(r["terminal_reason"], errors.FORMULA_EVALUATION_FAILED)
        self.assertEqual(r["failure"]["code"], errors.FORMULA_DIVISION_BY_ZERO)
        job = s.make_job("FORMULA", {"expression": "__import__('os')", "output_name": "x"}, scalars={"k": "1"})
        r = s.run_inproc(job)
        self.assertEqual(r["terminal_reason"], errors.FORMULA_INVALID)
        self.assertEqual(r["artifacts"], [])

    def test_formula_over_bars(self):
        job = s.make_job("FORMULA", {"expression": "close - open", "output_name": "body"}, bars=s.lcg_series(8))
        r = s.run_inproc(job)
        rows = s.artifact(r, "body")["inline_rows"]
        self.assertEqual(rows[0], {"index": 0, "t_utc_ms": s.T0, "value": "5"})

    @unittest.skipUnless((s.B1_SAMPLES / "job.formula.json").is_file(), "S3-B1 samples not present")
    def test_b1_formula_sample(self):
        r = s.run_inproc(json.loads((s.B1_SAMPLES / "job.formula.json").read_text()))
        self.assertEqual(r["status"], "SUCCEEDED")
        values = [row["value"] for row in s.artifact(r, "spread")["inline_rows"]]
        self.assertEqual(values, [None, None, "2.5", "4", "5.5", "7"])


if __name__ == "__main__":
    unittest.main()
