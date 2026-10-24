"""event_study.v1: label gating, cutoff, scan bounds, mfe/mae, mean path."""

from __future__ import annotations

import unittest

import ai_native_analysis_support as s
from ai_native_analysis.features import num_text
from test_ai_native_analysis_episodes import wide_series


def study(labels=True, cutoff=None, pre=2, horizon=3, bars=None):
    return s.make_job("EVENT_STUDY", {"predicate": {"feature": "range", "op": ">=", "value": "2"},
                                      "overlap_policy": "NON_OVERLAPPING_FIRST_WINS", "horizon_bars": horizon,
                                      "pre_bars": pre, "price_definition": "CLOSE_TO_CLOSE"},
                      bars=bars or wide_series(20), range_hours=20, labels_allowed=labels, cutoff=cutoff)


class LabelGating(unittest.TestCase):
    def test_labels_not_allowed_gives_null_forward_and_null_paths(self):
        r = s.run_inproc(study(labels=False))
        self.assertEqual(r["status"], "SUCCEEDED")
        for e in r["episode_set"]["events"]:
            self.assertEqual(e["forward"]["return"], None)
            self.assertFalse(e["forward"]["label_available"])
        paths = s.artifact(r, "paths")["inline_rows"]
        fwd = [p for p in paths if p["k"] > 0]
        self.assertTrue(fwd)
        self.assertTrue(all(p["rel_close"] is None and p["null_reason"] in ("LABELS_NOT_ALLOWED", "NOT_IN_SCAN")
                            for p in fwd))
        mean = {row["k"]: row for row in s.artifact(r, "mean_path")["inline_rows"]}
        for k in (1, 2, 3):
            self.assertEqual(mean[k]["n"], 0)
            self.assertIsNone(mean[k]["mean_rel_close"])
        self.assertEqual(mean[0]["mean_rel_close"], "0")
        for row in s.artifact(r, "events")["inline_rows"]:
            self.assertIsNone(row["mfe"])
            self.assertIsNone(row["mae"])
            self.assertEqual(row["intrabar_order"], "UNKNOWN_NOT_ASSUMED")

    def test_labels_allowed_values(self):
        r = s.run_inproc(study())
        mean = {row["k"]: row for row in s.artifact(r, "mean_path")["inline_rows"]}
        self.assertEqual(mean[1]["n"], 4)  # events 2, 5, 9, 17
        self.assertEqual(mean[3]["n"], 3)  # event 17 has no bar 20: censored at the range end
        paths = [p for p in s.artifact(r, "paths")["inline_rows"] if p["event_index"] == 2]
        by_k = {p["k"]: p for p in paths}
        self.assertEqual(by_k[-2]["rel_close"], num_text(100.0 / 102.0 - 1))
        self.assertEqual(by_k[3]["rel_close"], num_text(105.0 / 102.0 - 1))
        ev = [row for row in s.artifact(r, "events")["inline_rows"] if row["index"] == 2][0]
        self.assertEqual(ev["mfe"], num_text(106.0 / 102.0 - 1))  # max high of bars 3..5 is bar 5 (wide) high 106
        self.assertEqual(ev["mae"], "0")  # min low of bars 3..5 is bar 3 (wide) low 102 = the anchor close
        self.assertEqual(ev["anchor_close"], "102.0")

    def test_cutoff_nulls_forward_path_bars_closing_after_it(self):
        # S11-C1 (F15-01): t_open + interval <= cutoff.
        r = s.run_inproc(study(cutoff=s.T0 + 7 * s.H1))
        paths = [p for p in s.artifact(r, "paths")["inline_rows"] if p["event_index"] == 5]
        by_k = {p["k"]: p for p in paths}
        self.assertIsNotNone(by_k[1]["rel_close"])  # bar 6 closes at the cutoff
        self.assertEqual(by_k[2]["null_reason"], "PAST_CUTOFF")

    def test_cutoff_nulls_the_bar_that_opens_at_it(self):
        # S11-C1 (F15-01): bar 6 opens at the cutoff and closes after it: PAST_CUTOFF, never a value.
        r = s.run_inproc(study(cutoff=s.T0 + 6 * s.H1))
        paths = [p for p in s.artifact(r, "paths")["inline_rows"] if p["event_index"] == 5]
        by_k = {p["k"]: p for p in paths}
        self.assertEqual(by_k[1]["null_reason"], "PAST_CUTOFF")
        self.assertIsNone(by_k[1]["rel_close"])

    def test_pre_bars_before_the_scan_are_null_not_zero(self):
        r = s.run_inproc(study(pre=3))
        paths = [p for p in s.artifact(r, "paths")["inline_rows"] if p["event_index"] == 2]
        by_k = {p["k"]: p for p in paths}
        self.assertEqual(by_k[-3]["null_reason"], "NOT_IN_SCAN")
        self.assertIsNone(by_k[-3]["rel_close"])

    def test_plot_spec_is_one_flat_declarative_row(self):
        r = s.run_inproc(study())
        plot = s.artifact(r, "mean_path_plot")
        self.assertEqual(plot["kind"], "PLOT_SPEC")
        self.assertEqual(plot["inline_rows"][0]["data_ref"], "mean_path")
        self.assertTrue(all(not isinstance(v, (dict, list)) for v in plot["inline_rows"][0].values()))


if __name__ == "__main__":
    unittest.main()
