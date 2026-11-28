"""candle_features.v1 on hand-built series with known values."""

from __future__ import annotations

import math
import statistics
import unittest

import ai_native_analysis_support as s
from ai_native_analysis import errors
from ai_native_analysis.bars import load_series
from ai_native_analysis.digests import sha256_digest
from ai_native_analysis.features import FEATURE_NAMES, FeatureContext, num_text, parse_candle_parameters, predicate_window


def series_of(bars, start=s.T0, hours=None):
    hours = hours or ((bars[-1]["t_open_utc_ms"] - start) // s.H1 + 1)
    return load_series({"binding_ref": s.MKT, "timeframe": "1h", "interval_ms": s.H1, "range_start_utc_ms": start,
                        "range_end_exclusive_utc_ms": start + hours * s.H1, "scan_start_utc_ms": start, "bars": bars,
                        "gaps": [], "coverage": "COMPLETE", "next_cursor": None, "digest": sha256_digest(bars)})


HAND = [
    s.bar(0, "100", "110", "95", "105", "1000"),
    s.bar(1, "105", "106", "104", "105.5", "2000"),
    s.bar(2, "105.5", "109.5", "105.5", "109.5", "3000"),
    s.bar(3, "109.5", "109.5", "109.5", "109.5", "0"),  # zero range, zero volume
    s.bar(5, "110", "111", "108", "108", "500"),  # after a one-bar gap
    s.bar(6, "108", "112", "107", "111", "1500"),
    s.bar(7, "111", "113", "110", "112", "2500"),
]


class HandBuiltValues(unittest.TestCase):
    def setUp(self):
        self.ctx = FeatureContext(series_of(HAND), window=2)

    def v(self, name, i):
        return num_text(self.ctx.value(name, i))

    def test_first_bar_ratios_and_no_previous_close(self):
        self.assertEqual(self.v("body", 0), "5")
        self.assertEqual(self.v("range", 0), "15")
        self.assertEqual(self.v("body_ratio", 0), "0.3333333333333333")
        self.assertEqual(self.v("upper_wick_ratio", 0), "0.3333333333333333")
        self.assertEqual(self.v("lower_wick_ratio", 0), "0.3333333333333333")
        for name in ("return", "gap", "gap_pct", "true_range", "rolling_volatility", "volume_ratio", "range_ratio"):
            self.assertIsNone(self.v(name, 0), name)

    def test_lagged_features(self):
        self.assertEqual(self.v("return", 1), num_text(105.5 / 105 - 1))
        self.assertEqual(self.v("gap", 1), "0")
        self.assertEqual(self.v("gap_pct", 1), "0")
        self.assertEqual(self.v("true_range", 1), "2")
        self.assertEqual(self.v("true_range", 2), "4")

    def test_zero_range_is_null_never_zero(self):
        self.assertIsNone(self.v("body_ratio", 3))
        self.assertIsNone(self.v("upper_wick_ratio", 3))
        self.assertIsNone(self.v("lower_wick_ratio", 3))
        self.assertEqual(self.v("range", 3), "0")

    def test_gap_restarts_lagged_and_rolling_features(self):
        # bar index 4 (slot 5) follows a missing slot: no previous close, no window
        for name in ("return", "gap", "gap_pct", "true_range", "rolling_volatility", "rolling_volume_mean",
                     "volume_ratio", "range_ratio"):
            self.assertIsNone(self.v(name, 4), name)
        self.assertEqual(self.v("rolling_volume_mean", 5), "1000")  # (500 + 1500) / 2, two contiguous bars
        self.assertIsNone(self.v("volume_ratio", 5))  # needs window + 1 contiguous bars
        self.assertEqual(self.v("volume_ratio", 6), "2.5")  # 2500 / mean(500, 1500)
        self.assertEqual(self.v("range_ratio", 6), num_text(3 / ((3 + 5) / 2)))

    def test_rolling_windows_known_values(self):
        self.assertEqual(self.v("rolling_volume_mean", 2), "2500")
        self.assertEqual(self.v("volume_ratio", 2), "2")
        self.assertEqual(self.v("range_ratio", 2), num_text(4 / ((15 + 2) / 2)))
        r1, r2 = 105.5 / 105 - 1, 109.5 / 105.5 - 1
        got = self.ctx.value("rolling_volatility", 2)
        self.assertAlmostEqual(got, abs(r1 - r2) / 2, places=15)
        self.assertAlmostEqual(got, statistics.pstdev([r1, r2]), places=15)

    def test_zero_mean_volume_ratio_is_null(self):
        bars = [s.bar(0, "1", "2", "1", "2", "0"), s.bar(1, "2", "3", "1", "2", "0"), s.bar(2, "2", "3", "1", "2", "5")]
        ctx = FeatureContext(series_of(bars), window=2)
        self.assertIsNone(ctx.value("volume_ratio", 2))


class SixtyFourBars(unittest.TestCase):
    def test_defined_counts_follow_the_window_rule(self):
        ser = series_of(s.lcg_series(64))
        ctx = FeatureContext(ser, window=20)
        defined = {n: sum(ctx.value(n, i) is not None for i in range(64)) for n in FEATURE_NAMES}
        self.assertEqual(defined["body"], 64)
        self.assertEqual(defined["body_ratio"], 63)  # bar 10 has a zero range
        self.assertEqual(defined["return"], 63)
        self.assertEqual(defined["rolling_volume_mean"], 64 - 19)
        self.assertEqual(defined["rolling_volatility"], 64 - 20)
        self.assertEqual(defined["volume_ratio"], 64 - 20)

    def test_values_are_shortest_round_trip_strings(self):
        ser = series_of(s.lcg_series(64))
        ctx = FeatureContext(ser, window=20)
        for i in range(64):
            for n in FEATURE_NAMES:
                text = num_text(ctx.value(n, i))
                if text is not None:
                    self.assertEqual(float(text), ctx.value(n, i))
                    self.assertNotIn("e+", text.replace("e+21", ""))
                    self.assertTrue(math.isfinite(float(text)))


class Parameters(unittest.TestCase):
    def test_parameters_validated(self):
        ok = parse_candle_parameters({"features": ["body"], "window": 5, "events": []})
        self.assertEqual(ok["window"], 5)
        for bad in ({"features": [], "window": 5, "events": []}, {"features": ["nope"], "window": 5, "events": []},
                    {"features": ["body"], "window": 1, "events": []}, {"features": ["body"], "window": 5, "events": [], "x": 1},
                    {"features": ["body", "body"], "window": 5, "events": []}):
            with self.assertRaises(errors.AnalysisError):
                parse_candle_parameters(bad)

    def test_predicate_window_rules_mirror_ts(self):
        self.assertEqual(predicate_window(None), 20)
        self.assertEqual(predicate_window({"window": 7}), 7)
        self.assertEqual(predicate_window({"window": "48"}), 48)
        for bad in ({"window": 1}, {"window": "1000"}, {"window": "4.5"}, {"window": True}):
            with self.assertRaises(errors.AnalysisError):
                predicate_window(bad)

    def test_inconsistent_ohlc_is_a_typed_failure(self):
        with self.assertRaises(errors.AnalysisError) as cm:
            series_of([s.bar(0, "10", "9", "8", "9.5")])
        self.assertEqual(cm.exception.terminal, errors.BARS_INVALID)

    def test_bars_digest_mismatch_is_typed(self):
        bars = s.lcg_series(4)
        jb = {"binding_ref": s.MKT, "timeframe": "1h", "interval_ms": s.H1, "range_start_utc_ms": s.T0,
              "range_end_exclusive_utc_ms": s.T0 + 4 * s.H1, "scan_start_utc_ms": s.T0, "bars": bars, "gaps": [],
              "coverage": "COMPLETE", "next_cursor": None, "digest": "sha256:" + "0" * 64}
        with self.assertRaises(errors.AnalysisError) as cm:
            load_series(jb)
        self.assertEqual(cm.exception.code, errors.BARS_DIGEST_MISMATCH)
        self.assertEqual(cm.exception.terminal, errors.INPUT_DIGEST_MISMATCH)


class CandleJob(unittest.TestCase):
    def test_candle_job_end_to_end_inproc(self):
        job = s.make_job("CANDLE_FEATURES", {"features": ["body_ratio", "return"], "window": 20,
                                             "events": [{"name": "full_body", "feature": "body_ratio", "op": ">", "value": "0.8"}]},
                         bars=s.lcg_series(64))
        r = s.run_inproc(job)
        self.assertEqual(r["status"], "SUCCEEDED")
        feats = s.artifact(r, "features")
        self.assertEqual(feats["rows_count"], 64)
        self.assertEqual(feats["inline_rows"][0]["body_ratio"], num_text(5 / 15))
        self.assertIsNone(feats["inline_rows"][0]["return"])
        counts = s.artifact(r, "event_counts")["inline_rows"][0]
        self.assertEqual(counts["defined"], 63)
        self.assertEqual(r["coverage"], {"state": "COMPLETE", "bars_scanned": 64, "next_cursor": None})


if __name__ == "__main__":
    unittest.main()
