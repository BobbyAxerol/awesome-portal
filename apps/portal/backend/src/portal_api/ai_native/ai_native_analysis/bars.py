"""Job bars (S3-B1 ``AiNativeAnalysisJobBarsSchema``) → a validated bar series.

The control-api fetches and digests the bars at dispatch; the worker never
fetches anything. Checks, all typed failures (never a silent drop):

* ``digest`` = sha256 of the canonical JSON of ``bars`` (sorted keys, no
  whitespace, UTF-8; byte-compatible with ``canonical.ts``) →
  ``BARS_DIGEST_MISMATCH``;
* ``interval_ms`` equals the timeframe; ``t_open_utc_ms`` strictly
  increasing, aligned to ``range_start_utc_ms + k·interval_ms``, inside
  ``[scan_start_utc_ms, range_end_exclusive_utc_ms)``;
* ``low ≤ min(open, close) ≤ max(open, close) ≤ high`` (an inconsistent bar
  is a data defect, not something to guess around).

Values: the published decimal strings are kept verbatim in ``raw``; the
numeric fields are IEEE doubles parsed exactly like JavaScript ``Number()``
(correctly rounded), because ``candle_features.v1`` is defined over doubles
(session.contract.ts ``AI_NATIVE_CANDLE_FEATURES``). A bar's binding
``index`` is ``(t − range_start_utc_ms) / interval_ms``. A bar is
``contiguous`` when the previous bar of the job is exactly one interval
earlier; the first bar of a scan never is.

``as_of_utc_ms`` (S10-C1, BR-42 / F6-02, optional) is when the control-api
read the bars; the worker never reads a clock for it and only carries it in
the job digest (``reproducibility.job_digest``).
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

from . import errors
from .digests import sha256_digest

TIMEFRAME_MS = {"1m": 60_000, "5m": 300_000, "15m": 900_000, "30m": 1_800_000, "1h": 3_600_000,
                "4h": 14_400_000, "1d": 86_400_000}


@dataclass(frozen=True)
class Bar:
    position: int  # position in the job's bars array
    index: int  # binding index
    t: int
    o: float
    h: float
    l: float  # noqa: E741 - OHLC naming
    c: float
    v: float
    contiguous: bool
    raw: dict[str, Any]


@dataclass
class BarSeries:
    bars: list[Bar]
    binding_ref: str
    timeframe: str
    interval_ms: int
    range_start: int
    range_end: int
    scan_start: int
    gaps: list[dict[str, Any]]
    coverage: str
    next_cursor: str | None
    digest: str

    def __post_init__(self) -> None:
        self.by_index = {b.index: b for b in self.bars}

    def cursor_at(self, position: int) -> str | None:
        """Cursor of the first bar not yet read when the scan stopped before ``position``."""
        if position < len(self.bars):
            return f"t:{self.bars[position].t}"
        return self.next_cursor


def _num(value: str, where: str) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        raise errors.AnalysisError(errors.BARS_INVALID, f"{where}: not a decimal string") from None


def load_series(job_bars: dict[str, Any]) -> BarSeries:
    bars_raw = job_bars["bars"]
    expected = job_bars["digest"]
    if sha256_digest(bars_raw) != expected:
        raise errors.AnalysisError(errors.BARS_DIGEST_MISMATCH, "bars digest differs from the job's bars.digest")
    tf = job_bars["timeframe"]
    interval = int(job_bars["interval_ms"])
    if TIMEFRAME_MS.get(tf) != interval:
        raise errors.AnalysisError(errors.BARS_INVALID, f"interval_ms {interval} does not match timeframe {tf}")
    start = int(job_bars["range_start_utc_ms"])
    end = int(job_bars["range_end_exclusive_utc_ms"])
    scan_start = int(job_bars["scan_start_utc_ms"])
    if not start <= scan_start <= end or end <= start:
        raise errors.AnalysisError(errors.BARS_INVALID, "scan start outside the binding range")
    out: list[Bar] = []
    prev_t: int | None = None
    for pos, raw in enumerate(bars_raw):
        where = f"bar {pos}"
        t = raw["t_open_utc_ms"]
        if (t - start) % interval != 0:
            raise errors.AnalysisError(errors.BARS_INVALID, f"{where}: open time not aligned to {tf}")
        if t < scan_start or t >= end:
            raise errors.AnalysisError(errors.BARS_INVALID, f"{where}: open time outside the scan range")
        if prev_t is not None and t <= prev_t:
            raise errors.AnalysisError(errors.BARS_INVALID, f"{where}: open times not strictly increasing")
        o, h, lo, c, v = (_num(raw[k], f"{where} {k}") for k in ("open", "high", "low", "close", "volume"))
        if not (lo <= min(o, c) and max(o, c) <= h):
            raise errors.AnalysisError(errors.BARS_INVALID, f"{where}: OHLC inconsistent (low <= open/close <= high)")
        contiguous = prev_t is not None and t - prev_t == interval
        verbatim = {k: raw[k] for k in ("open", "high", "low", "close", "volume")}
        out.append(Bar(pos, (t - start) // interval, t, o, h, lo, c, v, contiguous, verbatim))
        prev_t = t
    return BarSeries(out, job_bars["binding_ref"], tf, interval, start, end, scan_start, list(job_bars.get("gaps") or []),
                     job_bars["coverage"], job_bars.get("next_cursor"), expected)


def js_round(x: float) -> int:
    """JavaScript Math.round (half rounds up), not Python's half-even round."""
    return int(math.floor(x + 0.5))


def gaps_within(bars: list[Bar], interval_ms: int, start: int, end_exclusive: int) -> list[dict[str, int]]:
    """Missing bars inside ``[start, end_exclusive)`` (mirror of TS ``gapsWithin``, ≤ 256)."""
    gaps: list[dict[str, int]] = []
    expected = start
    for bar in bars:
        if bar.t > expected:
            gaps.append({"start_inclusive_utc_ms": expected, "end_exclusive_utc_ms": bar.t,
                         "missing_bars": js_round((bar.t - expected) / interval_ms)})
        expected = bar.t + interval_ms
    if expected < end_exclusive:
        gaps.append({"start_inclusive_utc_ms": expected, "end_exclusive_utc_ms": end_exclusive,
                     "missing_bars": js_round((end_exclusive - expected) / interval_ms)})
    return gaps[:256]
