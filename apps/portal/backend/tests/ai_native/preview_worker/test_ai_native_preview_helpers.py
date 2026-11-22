"""A3 U-R6 (BR-51 / F7-02): a helper layer through the restricted loader.

The template's ``generate_signals`` calls ``Indicators.sma(known, fast)`` with
``known = close[:-1]`` (``close = context["history"]["close"]``) and
``fast = int(parameters["fast"])``. A helper layer bound to exactly that call
plots, bar for bar, the value the entrypoint computes there (recomputed here
by an independent reference over the same past-only history); the same
helper bound to ``close`` (the current bar included) is refused, so an SMA
that only looks similar never passes as parity. Faults: an undeclared
helper, a wrong arity, an undeclared or unpinned parameter, a helper that
raises or returns a non-number. Values of a bar do not change with the
window around it (pan / zoom), and nothing outside the loader's namespace is
called.
"""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

import ai_native_preview_support as s
from ai_native_preview import PREVIEW_OUTPUT_INVALID, PREVIEW_PINS_INVALID, PREVIEW_SOURCE_REJECTED

ROWS = s.fixture_rows()
SMA_KNOWN_FAST = {"layer_id": "sma_fast", "symbol": "Indicators.sma",
                  "args": [{"kind": "HISTORY", "column": "close", "start": None, "stop": -1}, {"kind": "PIN", "name": "fast", "cast": "int"}]}


def _job(text: str, helpers: list[dict], rows=ROWS, start: int = 0, end: int | None = None, pins=None) -> dict:
    target = s.target("CANDIDATE", text, pins or s.PINS)
    target["helpers"] = helpers
    end = len(rows) if end is None else end
    return s.make_job("TARGET", [target], s.window(rows, start, end, 0))


def _run(job: dict):
    tmp = tempfile.TemporaryDirectory()
    result = s.run_inproc(job, artifact_dir=Path(tmp.name))
    return result, tmp


def _reference_sma(rows, warmup: int, fast: int) -> dict[int, str | None]:
    closes = [float(r["close"]) for r in rows]
    out: dict[int, str | None] = {}
    for index in range(len(rows)):
        if index < warmup:
            out[index] = None
            continue
        known = tuple(closes[max(0, index - warmup):index + 1])[:-1]
        out[index] = repr(float(sum(known[-fast:]) / fast))
    return out


@s.needs_definition_file
class HelperLayer(unittest.TestCase):
    def test_bound_helper_plots_the_exact_close_minus_one_slice_bar_for_bar(self):
        result, tmp = _run(_job(s.TEMPLATE, [SMA_KNOWN_FAST]))
        self.addCleanup(tmp.cleanup)
        self.assertEqual(result["status"], "SUCCEEDED", result["failure"])
        points = s.rows_of(result, "helper_sma_fast", Path(tmp.name))
        warmup = s.text_json(result, "contract")["warmup_bars"]
        reference = _reference_sma(ROWS, warmup, s.PINS["fast"])
        self.assertEqual(len(points), len(ROWS))
        for point in points:
            self.assertEqual(point["value"], reference[point["index"]], point["index"])
            self.assertEqual(point["state"], "WARMUP" if point["index"] < warmup else "VALUE")
        # The target layer is still computed next to it.
        self.assertEqual(len(s.rows_of(result, "target_candidate", Path(tmp.name))), len(ROWS))
        receipt = s.text_json(result, "loader")
        self.assertEqual(receipt["helpers"][0]["symbol"], "Indicators.sma")
        self.assertTrue(receipt["helpers"][0]["call_site_conditional"])

    def test_a_similar_sma_on_another_input_slice_is_refused_not_plotted(self):
        lookalike = dict(SMA_KNOWN_FAST, args=[{"kind": "HISTORY", "column": "close", "start": None, "stop": None},
                                               {"kind": "PIN", "name": "fast", "cast": "int"}])
        result, tmp = _run(_job(s.TEMPLATE, [lookalike]))
        self.addCleanup(tmp.cleanup)
        self.assertEqual((result["status"], result["terminal_reason"]), ("FAILED", PREVIEW_SOURCE_REJECTED))
        self.assertEqual(result["failure"]["code"], "PREVIEW_HELPER_CALL_SITE_MISMATCH")
        self.assertEqual(result["artifacts"] and [a["artifact_key"] for a in result["artifacts"] if a["artifact_key"].startswith("helper_")], [])
        # The cast is part of the call site too: fast without int(...) is another call.
        uncast = dict(SMA_KNOWN_FAST, args=[SMA_KNOWN_FAST["args"][0], {"kind": "PIN", "name": "fast", "cast": None}])
        result, tmp2 = _run(_job(s.TEMPLATE, [uncast]))
        self.addCleanup(tmp2.cleanup)
        self.assertEqual(result["failure"]["code"], "PREVIEW_HELPER_CALL_SITE_MISMATCH")

    def test_undeclared_helper_wrong_arity_and_parameters_are_typed(self):
        cases = [
            (dict(SMA_KNOWN_FAST, symbol="Indicators.ema"), PREVIEW_SOURCE_REJECTED, "PREVIEW_HELPER_NOT_DECLARED"),
            (dict(SMA_KNOWN_FAST, symbol="generate_signals", args=[SMA_KNOWN_FAST["args"][0]]), PREVIEW_SOURCE_REJECTED, "PREVIEW_HELPER_NOT_DECLARED"),
            (dict(SMA_KNOWN_FAST, args=SMA_KNOWN_FAST["args"][:1]), PREVIEW_SOURCE_REJECTED, "PREVIEW_HELPER_SIGNATURE_MISMATCH"),
            (dict(SMA_KNOWN_FAST, args=[SMA_KNOWN_FAST["args"][0], {"kind": "PIN", "name": "window", "cast": "int"}]), PREVIEW_SOURCE_REJECTED,
             "PREVIEW_HELPER_PARAM_NOT_DECLARED"),
        ]
        for helper, terminal, code in cases:
            result, tmp = _run(_job(s.TEMPLATE, [helper]))
            self.addCleanup(tmp.cleanup)
            self.assertEqual((result["status"], result["terminal_reason"], result["failure"]["code"]), ("FAILED", terminal, code), helper)
        pins = {k: v for k, v in s.PINS.items() if k != "fast"}
        result, tmp = _run(_job(s.TEMPLATE, [SMA_KNOWN_FAST], pins=pins))
        self.addCleanup(tmp.cleanup)
        self.assertEqual((result["status"], result["terminal_reason"]), ("FAILED", PREVIEW_PINS_INVALID))

    def test_a_single_function_source_has_no_helper(self):
        result, tmp = _run(_job(s.SINGLE_FUNCTION, [dict(SMA_KNOWN_FAST, symbol="helper")], pins={}))
        self.addCleanup(tmp.cleanup)
        self.assertEqual(result["status"], "FAILED")
        self.assertIn(result["failure"]["code"], ("PREVIEW_HELPER_NOT_DECLARED", "PREVIEW_LOADER_UNAVAILABLE"))

    def test_a_helper_that_raises_or_returns_a_non_number_fails_typed_with_no_numbers(self):
        raising = s.TEMPLATE.replace("        return sum(values[-length:]) / length", "        return sum(values[-length:]) / (length - length)")
        result, tmp = _run(_job(raising, [SMA_KNOWN_FAST]))
        self.addCleanup(tmp.cleanup)
        self.assertEqual((result["status"], result["terminal_reason"]), ("FAILED", PREVIEW_OUTPUT_INVALID))
        self.assertIn(result["failure"]["code"], ("PREVIEW_HELPER_RAISED", "PREVIEW_ENTRYPOINT_RAISED"))
        self.assertEqual([a for a in result["artifacts"] if a["kind"] == "SERIES"], [])

    def test_pan_and_zoom_keep_the_values_of_overlapping_bars(self):
        whole, tmp = _run(_job(s.TEMPLATE, [SMA_KNOWN_FAST]))
        self.addCleanup(tmp.cleanup)
        part, tmp2 = _run(_job(s.TEMPLATE, [SMA_KNOWN_FAST], start=150, end=450))
        self.addCleanup(tmp2.cleanup)
        by_time = {p["t_open_utc_ms"]: p for p in s.rows_of(whole, "helper_sma_fast", Path(tmp.name))}
        shifted = s.rows_of(part, "helper_sma_fast", Path(tmp2.name))
        compared = 0
        for point in shifted:
            if point["state"] == "VALUE" and by_time[point["t_open_utc_ms"]]["state"] == "VALUE":
                self.assertEqual(point["value"], by_time[point["t_open_utc_ms"]]["value"], point["t_open_utc_ms"])
                compared += 1
        self.assertGreater(compared, 100)

    def test_the_helper_comes_from_the_loader_namespace_and_nothing_else(self):
        from ai_native_preview import helper_port, loader_port

        outcome = loader_port.load(s.TEMPLATE, preferred="DEFINITION_FILE", allow_definition_file=True)
        fn = helper_port.callable_of(outcome.entrypoint, "Indicators.sma")
        self.assertIs(fn.__globals__, outcome.entrypoint.__globals__)
        self.assertNotIn("open", fn.__globals__["__builtins__"])
        with self.assertRaises(Exception):
            helper_port.callable_of(outcome.entrypoint, "__builtins__")


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
