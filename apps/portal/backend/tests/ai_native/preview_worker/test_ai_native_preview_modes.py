"""E2 modes (DX-123): OVERLAP pan parity, PREFIX_INVARIANCE, REFACTOR_PARITY; exact strings."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

import ai_native_preview_support as s
from ai_native_preview import context_loop, modes

ROWS = s.fixture_rows()  # 597 rows, gap at slots 300-302
END = len(ROWS)


def _run(job):
    tmp = tempfile.TemporaryDirectory()
    result = s.run_inproc(job, artifact_dir=Path(tmp.name))
    return result, Path(tmp.name), tmp


def _e2(result):
    rows = s.artifact(result, "e2")["inline_rows"]
    assert len(rows) == 1
    return rows[0]


@s.needs_definition_file
class Overlap(unittest.TestCase):
    def test_full_lead_in_windows_are_identical_on_the_overlap(self):
        job = s.make_job("OVERLAP", [s.target("CANDIDATE", s.TEMPLATE)], s.window(ROWS, 96, 400, 96),
                         second_window=s.window(ROWS, 200, END, 96), name="overlapfull")
        result, d, tmp = _run(job)
        self.addCleanup(tmp.cleanup)
        self.assertEqual(result["status"], "SUCCEEDED", result["failure"])
        e2 = _e2(result)
        self.assertEqual((e2["compared_bars"], e2["differing_bars"], e2["warmup_excluded"]), (200, 0, 0))
        self.assertIs(e2["inputs_identical"], True)
        self.assertEqual(e2["tolerance"], "exact")
        self.assertIsNone(e2["first_difference_index"])
        w1 = {p["t_open_utc_ms"]: p["value"] for p in s.rows_of(result, "target_candidate", d)}
        w2 = {p["t_open_utc_ms"]: p["value"] for p in s.rows_of(result, "target_second", d)}
        shared = sorted(set(w1) & set(w2))
        self.assertEqual(shared[0], ROWS[200]["t_open_utc_ms"])
        self.assertEqual(shared[-1], ROWS[399]["t_open_utc_ms"])
        self.assertEqual([w1[t] for t in shared], [w2[t] for t in shared])
        reference = s.reference_loop(s.TEMPLATE, ROWS, s.PINS)
        self.assertEqual([w1[t] for t in shared], [repr(reference[i]) for i in range(200, 400)])

    def test_short_lead_in_marks_warmup_never_different_numbers(self):
        job = s.make_job("OVERLAP", [s.target("CANDIDATE", s.TEMPLATE)], s.window(ROWS, 96, 400, 96),
                         second_window=s.window(ROWS, 200, END, 40), name="overlapshort")
        result, d, tmp = _run(job)
        self.addCleanup(tmp.cleanup)
        e2 = _e2(result)
        self.assertEqual((e2["differing_bars"], e2["warmup_excluded"], e2["compared_bars"]), (0, 56, 144))
        second = s.rows_of(result, "target_second", d)
        self.assertEqual([p["state"] for p in second[:56]], ["WARMUP"] * 56)
        self.assertTrue(all(p["value"] is None for p in second[:56]))
        self.assertEqual(second[56]["state"], "VALUE")

    def test_changed_inputs_on_the_overlap_are_reported(self):
        other = [dict(r) for r in ROWS]
        other[250]["close"] = "99.99"
        job = s.make_job("OVERLAP", [s.target("CANDIDATE", s.TEMPLATE)], s.window(ROWS, 96, 400, 96),
                         second_window=s.window(other, 200, END, 96), name="overlapchanged")
        result, _d, tmp = _run(job)
        self.addCleanup(tmp.cleanup)
        self.assertIs(_e2(result)["inputs_identical"], False)


@s.needs_definition_file
class PrefixInvariance(unittest.TestCase):
    def test_outputs_before_the_cutoff_are_identical_and_the_receipt_is_honest(self):
        job = s.make_job("PREFIX_INVARIANCE", [s.target("CANDIDATE", s.CONTINUOUS, {"notional": 1000})],
                         s.window(ROWS, 96, END, 96), perturbation={"cutoff_index": 350, "seed": 20261008}, name="prefix")
        result, d, tmp = _run(job)
        self.addCleanup(tmp.cleanup)
        self.assertEqual(result["status"], "SUCCEEDED", result["failure"])
        e2 = _e2(result)
        self.assertEqual((e2["compared_bars"], e2["differing_bars"]), (350 - 96, 0))
        self.assertGreater(e2["changed_after_cutoff"], 200)  # the perturbation is effective after k
        self.assertTrue(e2["property"].startswith("STRUCTURAL"))
        for item in ("hard-coded future knowledge", "selection leakage"):
            self.assertIn(item, e2["not_covered"])
        text = json.dumps(result).lower()
        for claim in ("no leakage", "leakage certified", "leak-free", "certified"):
            self.assertNotIn(claim, text)
        original = s.rows_of(result, "target_candidate", d)
        perturbed = s.rows_of(result, "target_perturbed", d)
        self.assertEqual([p["value"] for p in original if p["index"] < 350],
                         [p["value"] for p in perturbed if p["index"] < 350])

    def test_perturbation_is_deterministic_and_seeded(self):
        series = context_loop.prepare(ROWS, s.H1)
        a, b = modes.perturb(series, 300, 1), modes.perturb(series, 300, 1)
        c = modes.perturb(series, 300, 2)
        self.assertEqual(a.columns, b.columns)
        self.assertNotEqual(a.columns["close"][300:], c.columns["close"][300:])
        self.assertEqual(a.columns["close"][:300], series.columns["close"][:300])
        for i in range(300, len(ROWS)):
            self.assertGreaterEqual(a.columns["high"][i], max(a.columns["open"][i], a.columns["close"][i]))


@s.needs_definition_file
class RefactorParity(unittest.TestCase):
    def _job(self, vol_len, name):
        return s.make_job("REFACTOR_PARITY", [s.target("BASELINE", s.TEMPLATE),
                                              s.target("CANDIDATE", s.candidate_1_1_0(), dict(s.PINS, vol_len=vol_len))],
                          s.window(ROWS, 96, END, 96), name=name)

    def test_vol_len_pinned_to_slow_reproduces_the_baseline(self):
        result, _d, tmp = _run(self._job(s.PINS["slow"], "refactorslow"))
        self.addCleanup(tmp.cleanup)
        e2 = _e2(result)
        self.assertEqual((e2["mode"], e2["compared_bars"], e2["differing_bars"]), ("REFACTOR_PARITY", END - 96, 0))
        self.assertIn("vol_len=48", e2["scope"])

    def test_vol_len_24_differs_and_the_first_difference_is_reported(self):
        result, _d, tmp = _run(self._job(24, "refactor24"))
        self.addCleanup(tmp.cleanup)
        e2 = _e2(result)
        base = s.reference_loop(s.TEMPLATE, ROWS, s.PINS)
        cand = s.reference_loop(s.candidate_1_1_0(), ROWS, dict(s.PINS, vol_len=24))
        diffs = [i for i in range(96, END) if repr(base[i]) != repr(cand[i])]
        self.assertGreater(len(diffs), 0)
        self.assertEqual(e2["differing_bars"], len(diffs))
        first = diffs[0]
        self.assertEqual((e2["first_difference_index"], e2["first_difference_a"], e2["first_difference_b"]),
                         (first, repr(base[first]), repr(cand[first])))
        self.assertEqual(e2["first_difference_t_open_utc_ms"], ROWS[first]["t_open_utc_ms"])


if __name__ == "__main__":
    unittest.main()
