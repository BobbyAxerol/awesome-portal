"""Render the S4-C1 preview job samples and write their expected outcomes (``samples/expected.json``).

S4-B2 publishes the job samples in ``packages/contracts/ai-native/preview/samples/``;
the tests read them there (S10-C1, F7-12: no copy under ``samples/``) and
``test_ai_native_preview_samples.py`` checks that the published documents equal
this rendering (drift check). Regenerate ``expected.json``:
``python3 -I -B ai_native_preview_make_samples.py`` (deterministic).
status: PROPOSED · BASELINE_RECEIVED 7818d563 (S4-C1, 2026-10-23; S10-C1 2026-10-24)
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import ai_native_preview_support as s  # noqa: E402


def render() -> dict[str, dict]:
    rows = s.fixture_rows(320, skip=(250, 251, 252))  # 317 rows, a 3-bar gap
    full = s.window(rows, 96, len(rows), 96)
    jobs = {
        "job.preview.target.json": s.make_job("TARGET", [s.target("CANDIDATE", s.TEMPLATE)], full, name="sampletarget"),
        "job.preview.overlap.json": s.make_job(
            "OVERLAP", [s.target("CANDIDATE", s.TEMPLATE)], s.window(rows, 96, 250, 96), name="sampleoverlap",
            second_window=s.window(rows, 150, len(rows), 96)),
        "job.preview.prefix_invariance.json": s.make_job(
            "PREFIX_INVARIANCE", [s.target("CANDIDATE", s.TEMPLATE)], full, name="sampleprefix",
            perturbation={"cutoff_index": 240, "seed": 20261008}),
        "job.preview.refactor_parity.json": s.make_job(
            "REFACTOR_PARITY", [s.target("BASELINE", s.TEMPLATE),
                                s.target("CANDIDATE", s.candidate_1_1_0(), dict(s.PINS, vol_len=48))],
            full, name="samplerefactor"),
        "job.preview.single_function.json": s.make_job(
            "TARGET", [s.target("CANDIDATE", s.SINGLE_FUNCTION, {})], s.window(rows, 8, 40, 8), name="samplesingle"),
        "job.preview.forbidden_import.json": s.make_job(
            "TARGET", [s.target("CANDIDATE", s.dr3_import_math(), dict(s.PINS, vol_len=24))], full,
            name="sampleforbidden"),
    }
    expected = {
        "job.preview.target.json": {"status": "SUCCEEDED", "terminal_reason": None},
        "job.preview.overlap.json": {"status": "SUCCEEDED", "terminal_reason": None, "differing_bars": 0},
        "job.preview.prefix_invariance.json": {"status": "SUCCEEDED", "terminal_reason": None, "differing_bars": 0},
        "job.preview.refactor_parity.json": {"status": "SUCCEEDED", "terminal_reason": None, "differing_bars": 0},
        "job.preview.single_function.json": {"status": "FAILED", "terminal_reason": "PREVIEW_LOADER_UNAVAILABLE"},
        "job.preview.forbidden_import.json": {"status": "FAILED", "terminal_reason": "PREVIEW_SOURCE_REJECTED"},
    }
    out = {name: job for name, job in jobs.items()}
    out["expected.json"] = expected
    return out


def text_of(doc: dict) -> str:
    return json.dumps(doc, indent=1, ensure_ascii=False, sort_keys=True) + "\n"


def main() -> int:
    s.SAMPLES.mkdir(exist_ok=True)
    (s.SAMPLES / "expected.json").write_text(text_of(render()["expected.json"]), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
