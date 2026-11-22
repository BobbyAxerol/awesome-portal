"""Regenerates samples/*.json (next to this file): S3-C1 extra job samples in the S3-B1 shape.

The canonical samples are S3-B1's under packages/contracts/ai-native/analysis/samples/
(the CLI test runs those too). These add the paths B1's samples do not
exercise: a gap, labels off, a cutoff, ALLOW_OVERLAP, a continued scope
(next_cursor), a rejected formula, a formula over bars. Run
``python3 -I apps/portal/backend/tests/ai_native/analysis_worker/ai_native_analysis_make_samples.py``; ``test_samples_are_current`` fails if a
committed sample differs from what this script writes.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import ai_native_analysis_support as s  # noqa: E402
from ai_native_analysis.features import FEATURE_NAMES  # noqa: E402

WIDE = {"feature": "range", "op": ">=", "value": "1.2"}


def samples() -> dict[str, dict]:
    bars64 = s.lcg_series(64)
    bars_gap = s.lcg_series(64, skip=(40, 41))
    return {
        "job.c1.candle_features.json": s.make_job(
            "CANDLE_FEATURES",
            {"features": list(FEATURE_NAMES),
             "window": 20, "events": [{"name": "wide", "feature": "range", "op": ">=", "value": "1.2"},
                                      {"name": "quiet", "feature": "rolling_volatility", "op": "<", "value": "0.004"}]},
            bars=bars64, name="cicandle", question="All candle_features.v1 columns on 64 hourly fixture bars"),
        "job.c1.episodes_gap.json": s.make_job(
            "EPISODES", {"predicate": WIDE, "overlap_policy": "NON_OVERLAPPING_FIRST_WINS", "horizon_bars": 3},
            bars=bars_gap, range_hours=64, labels_allowed=True, name="ciepisodesgap",
            question="Wide bars, 3-bar forward return, with a 2-bar gap in the data"),
        "job.c1.episodes_allow_overlap.json": s.make_job(
            "EPISODES", {"predicate": WIDE, "overlap_policy": "ALLOW_OVERLAP", "horizon_bars": 3},
            bars=bars64, labels_allowed=True, cutoff=s.T0 + 50 * s.H1, name="ciepisodesoverlap",
            question="Wide bars, overlap allowed, labels only up to a cutoff"),
        "job.c1.event_study_labels_off.json": s.make_job(
            "EVENT_STUDY", {"predicate": WIDE, "overlap_policy": "NON_OVERLAPPING_FIRST_WINS", "horizon_bars": 4,
                            "pre_bars": 2, "price_definition": "CLOSE_TO_CLOSE"},
            bars=bars64, labels_allowed=False, name="cistudyoff",
            question="Close path around wide bars for a causal authoring task (labels not allowed)"),
        "job.c1.partial_scope.json": s.make_job(
            "EPISODES", {"predicate": {"feature": "body_ratio", "op": ">", "value": "0.6"},
                         "overlap_policy": "NON_OVERLAPPING_FIRST_WINS", "horizon_bars": None},
            bars=bars64[:32], range_hours=64, coverage="PARTIAL", next_cursor=f"t:{s.T0 + 32 * s.H1}",
            name="cipartial", question="Strong-body bars in the first page only"),
        "job.c1.formula_bars.json": s.make_job(
            "FORMULA", {"expression": "rolling_mean(pct_change(close), 5) * 100", "output_name": "mean_change_pct"},
            bars=bars64, name="ciformulabars", question="5-bar rolling mean of the close percentage change"),
        "job.c1.formula_invalid.json": s.make_job(
            "FORMULA", {"expression": "__import__('os').system('id')", "output_name": "x"},
            scalars={"k": "1"}, name="ciformulainvalid", question="Rejected expression"),
    }


def render(doc: dict) -> str:
    return json.dumps(doc, indent=2, ensure_ascii=False) + "\n"


if __name__ == "__main__":
    s.SAMPLES.mkdir(exist_ok=True)
    for name, doc in samples().items():
        (s.SAMPLES / name).write_text(render(doc), encoding="utf-8")
        print("wrote", name)
