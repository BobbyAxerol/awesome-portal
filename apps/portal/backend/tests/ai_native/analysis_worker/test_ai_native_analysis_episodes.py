"""episodes.v1: counts, overlap policies, censoring, labels, cutoff, cap, parity with S3-B1's TS sample."""

from __future__ import annotations

import json
import unittest
from unittest import mock

import ai_native_analysis_support as s
from ai_native_analysis import episodes
from ai_native_analysis.features import num_text

WIDE_AT = (2, 3, 5, 9, 10, 17, 18, 19)


def wide_series(n=20, skip=()):
    """Range 2 at WIDE_AT, range 1 elsewhere; closes rise by 1 per bar from 100."""
    out = []
    for i in range(n):
        if i in skip:
            continue
        c = 100 + i
        o = c - 0.5
        hi, lo = (c + 1, c - 1) if i in WIDE_AT else (c + 0.25, c - 0.75)
        out.append(s.bar(i, repr(o), repr(hi), repr(lo), repr(float(c))))
    return out


def ep_job(policy="NON_OVERLAPPING_FIRST_WINS", horizon=3, labels=True, cutoff=None, bars=None, n=20, **kw):
    return s.make_job("EPISODES", {"predicate": {"feature": "range", "op": ">=", "value": "2"},
                                   "overlap_policy": policy, "horizon_bars": horizon},
                      bars=bars or wide_series(n), range_hours=n, labels_allowed=labels, cutoff=cutoff, **kw)


class Counts(unittest.TestCase):
    def test_non_overlapping_first_wins(self):
        r = s.run_inproc(ep_job())
        es = r["episode_set"]
        self.assertEqual(r["status"], "SUCCEEDED")
        self.assertEqual(es["counts"], {"candidate": 20, "matched": 8, "eligible": 4, "labeled": 3, "censored": 1,
                                        "overlap_dropped": 4})
        self.assertEqual([e["index"] for e in es["events"]], [2, 5, 9, 17])
        last = es["events"][-1]["forward"]
        self.assertEqual(last, {"horizon_bars": 3, "price_definition": "CLOSE_TO_CLOSE", "return": None,
                                "label_available": False})
        first = es["events"][0]["forward"]
        self.assertEqual(first["return"], num_text(105.0 / 102.0 - 1))
        self.assertTrue(first["label_available"])

    def test_allow_overlap_keeps_everything_and_counts_overlap(self):
        r = s.run_inproc(ep_job(policy="ALLOW_OVERLAP"))
        es = r["episode_set"]
        self.assertEqual(es["counts"], {"candidate": 20, "matched": 8, "eligible": 8, "labeled": 5, "censored": 3,
                                        "overlap_dropped": 0})
        row = s.artifact(r, "episode_counts")["inline_rows"][0]
        self.assertEqual(row["overlapping"], 5)
        self.assertEqual(len(es["events"]), es["counts"]["eligible"])

    def test_censoring_at_a_gap(self):
        r = s.run_inproc(ep_job(horizon=2, bars=wide_series(20, skip=(7,))))
        es = r["episode_set"]
        ev5 = [e for e in es["events"] if e["index"] == 5][0]
        self.assertIsNone(ev5["forward"]["return"])  # forward bar 7 is in the gap
        self.assertEqual(es["excluded_gaps"], [{"start_inclusive_utc_ms": s.T0 + 7 * s.H1,
                                                "end_exclusive_utc_ms": s.T0 + 8 * s.H1, "missing_bars": 1}])
        rows = {row["index"]: row for row in s.artifact(r, "events")["inline_rows"]}
        self.assertTrue(rows[5]["censored"])

    def test_labels_not_allowed_gives_null_returns(self):
        r = s.run_inproc(ep_job(labels=False))
        es = r["episode_set"]
        self.assertEqual(es["counts"]["labeled"], 0)
        for e in es["events"]:
            self.assertIsNone(e["forward"]["return"])
            self.assertFalse(e["forward"]["label_available"])

    def test_cutoff_blocks_labels_whose_forward_bar_closes_after_it(self):
        # S11-C1 (F15-01): the worker applies t_open + interval <= cutoff itself (the TS engine's rule).
        r = s.run_inproc(ep_job(cutoff=s.T0 + 9 * s.H1))  # forward bars 5 and 8 close by 9h, 12 does not
        labeled = [e["index"] for e in r["episode_set"]["events"] if e["forward"]["label_available"]]
        self.assertEqual(labeled, [2, 5])

    def test_cutoff_refuses_the_forward_bar_that_opens_at_it(self):
        # S11-C1 (F15-01): bar 8 opens at the cutoff but closes an interval later, so its label would leak.
        r = s.run_inproc(ep_job(cutoff=s.T0 + 8 * s.H1))
        labeled = [e["index"] for e in r["episode_set"]["events"] if e["forward"]["label_available"]]
        self.assertEqual(labeled, [2])

    def test_no_horizon_no_forward_block(self):
        r = s.run_inproc(ep_job(horizon=None))
        es = r["episode_set"]
        self.assertEqual(es["counts"]["censored"], 0)
        self.assertEqual(es["counts"]["overlap_dropped"], 0)  # span 1: nothing overlaps
        self.assertTrue(all("forward" not in e for e in es["events"]))

    def test_event_cap_ends_the_scan_with_a_cursor(self):
        with mock.patch.object(episodes, "EVENTS_MAX", 2):
            r = s.run_inproc(ep_job())
        es = r["episode_set"]
        self.assertEqual(len(es["events"]), 2)
        self.assertEqual(es["coverage"], "PARTIAL")
        self.assertEqual(es["next_cursor"], f"t:{s.T0 + 6 * s.H1}")
        self.assertEqual(r["coverage"], {"state": "PARTIAL", "bars_scanned": 6, "next_cursor": f"t:{s.T0 + 6 * s.H1}"})
        # forward of event 5 is bar 8, outside the scanned prefix: censored at the scanned range end (DX-98)
        self.assertEqual(es["counts"]["censored"], 1)
        self.assertIsNone(es["events"][1]["forward"]["return"])

    def test_scope_continuing_at_a_cursor_is_partial(self):
        r = s.run_inproc(ep_job(horizon=None, bars=wide_series(10), n=20, next_cursor=f"t:{s.T0 + 10 * s.H1}",
                                coverage="PARTIAL"))
        self.assertEqual(r["status"], "SUCCEEDED")
        self.assertEqual(r["coverage"]["state"], "PARTIAL")
        self.assertEqual(r["coverage"]["next_cursor"], f"t:{s.T0 + 10 * s.H1}")
        self.assertEqual(r["episode_set"]["scanned_range"]["end_exclusive_utc_ms"], s.T0 + 10 * s.H1)


class ParityWithS3B1(unittest.TestCase):
    @unittest.skipUnless((s.B1_SAMPLES / "job.episodes.json").is_file(), "S3-B1 samples not present")
    def test_events_bit_identical_to_the_ts_engine_sample(self):
        job = json.loads((s.B1_SAMPLES / "job.episodes.json").read_text())
        expected = json.loads((s.B1_SAMPLES / "result.episodes.succeeded.json").read_text())
        r = s.run_inproc(job)
        self.assertEqual(r["episode_set"]["events"], expected["episode_set"]["events"])
        self.assertEqual(r["episode_set"]["counts"], expected["episode_set"]["counts"])
        self.assertEqual(r["episode_set"]["scanned_range"], expected["episode_set"]["scanned_range"])
        self.assertEqual(r["coverage"], expected["coverage"])


if __name__ == "__main__":
    unittest.main()
