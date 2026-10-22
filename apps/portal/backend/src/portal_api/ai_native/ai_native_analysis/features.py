"""CANDLE_FEATURES — ``candle_features.v1``, the S3-B1 shared definition.

Authority: ``AI_NATIVE_CANDLE_FEATURES`` in
``apps/control-api/src/ai-native/session.contract.ts`` and its TypeScript
implementation ``analysis/episodes.engine.ts`` (``computeFeature``). This
module mirrors that code operation by operation so the synchronous TS scan
and this worker give the SAME double for the same bars: IEEE-754 doubles
parsed from the published decimal strings, left-to-right sums starting at 0,
``(x − μ)²`` as ``d·d`` (fdlibm/V8 ``pow(x, 2)`` returns ``x·x``),
correctly rounded ``sqrt``, and every value emitted as its shortest
round-trip decimal string (ECMAScript ``String(x)``; ``-0`` → ``"0"``;
non-finite → ``null``). Never rounded for display.

Formulas (o h l c v of bar t, ``p`` = close of the immediately preceding
bar — undefined at the first bar of a scan and across a gap — and ``n`` =
``window``, default 20, 2…512):

====================  ==========================================================
body                  c − o
range                 h − l
body_ratio            |c − o| / (h − l); null when h = l
upper_wick_ratio      (h − max(o, c)) / (h − l); null when h = l
lower_wick_ratio      (min(o, c) − l) / (h − l); null when h = l
return                c / p − 1; null when p is undefined or 0
gap                   o − p
gap_pct               o / p − 1; null when p is undefined or 0
true_range            max(h, p) − min(l, p)
rolling_volatility    population stdev (ddof 0) of ``return`` over the last n
                      bars ending at t; needs n + 1 contiguous bars
rolling_volume_mean   mean volume of the last n bars ending at t; needs n
                      contiguous bars
volume_ratio          v / mean volume of the n bars BEFORE t; needs n + 1
                      contiguous bars; null when that mean is 0
range_ratio           range / mean range of the n bars BEFORE t; needs n + 1
                      contiguous bars; null when that mean is 0
====================  ==========================================================

Information set: bars ≤ t, known at the bar close. No warmup across the scan
start (a cursor boundary) and no window across a gap. A null feature makes
its bar a non-candidate; it is never 0. Nothing here depends on the order of
high and low inside a bar.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Callable

from . import errors
from .bars import Bar, BarSeries
from .digests import es_number

DEFINITIONS_VERSION = "candle_features.v1"
DEFAULT_WINDOW = 20
FEATURE_NAMES = ("body", "range", "body_ratio", "upper_wick_ratio", "lower_wick_ratio", "return", "gap", "gap_pct",
                 "true_range", "rolling_volatility", "rolling_volume_mean", "volume_ratio", "range_ratio")
FORMULAS = {
    "body": "c - o",
    "range": "h - l",
    "body_ratio": "|c - o| / (h - l); null when h = l",
    "upper_wick_ratio": "(h - max(o, c)) / (h - l); null when h = l",
    "lower_wick_ratio": "(min(o, c) - l) / (h - l); null when h = l",
    "return": "c / p - 1; null when p undefined or 0",
    "gap": "o - p",
    "gap_pct": "o / p - 1; null when p undefined or 0",
    "true_range": "max(h, p) - min(l, p)",
    "rolling_volatility": "population stdev (ddof 0) of return over the last n bars; needs n + 1 contiguous bars",
    "rolling_volume_mean": "mean volume of the last n bars; needs n contiguous bars",
    "volume_ratio": "v / mean volume of the n bars before t; needs n + 1 contiguous bars",
    "range_ratio": "range / mean range of the n bars before t; needs n + 1 contiguous bars",
}
OPS: dict[str, Callable[[float, float], bool]] = {
    ">": lambda a, b: a > b,
    "<": lambda a, b: a < b,
    ">=": lambda a, b: a >= b,
    "<=": lambda a, b: a <= b,
    "==": lambda a, b: a == b,
}


def num_text(value: float | None) -> str | None:
    """Shortest round-trip decimal of a finite double (TS ``decimalOf``)."""
    if value is None or not math.isfinite(value):
        return None
    return es_number(value)


def _finite(x: float) -> float | None:
    return x if math.isfinite(x) else None


def _ratio(num: float, den: float) -> float | None:
    if den == 0:
        return None
    return _finite(num / den)


def _mean(values: list[float]) -> float:
    total = 0.0
    for v in values:
        total = total + v
    return total / len(values)


def definitions_manifest() -> dict[str, Any]:
    return {
        "definition_version": DEFINITIONS_VERSION,
        "arithmetic": "IEEE-754 double, left-to-right sums, shortest round-trip decimal output",
        "information_set": "bars <= t, known at bar close; no warmup across the scan start or a gap",
        "default_window": DEFAULT_WINDOW,
        "window_bounds": [2, 512],
        "formulas": dict(FORMULAS),
    }


class FeatureContext:
    """Per-bar access to candle_features.v1 over one scan (mirror of ``computeFeature``)."""

    def __init__(self, series: BarSeries, window: int = DEFAULT_WINDOW):
        self.bars = series.bars
        self.window = window
        runs: list[int] = []
        for i, b in enumerate(self.bars):
            runs.append(runs[i - 1] + 1 if b.contiguous else 1)
        self.runs = runs

    def _prev_close(self, i: int) -> float | None:
        return self.bars[i - 1].c if self.bars[i].contiguous else None

    def _ret(self, i: int) -> float | None:
        p = self._prev_close(i)
        if p is None:
            return None
        if _ratio(self.bars[i].c, p) is None:
            return None
        return self.bars[i].c / p - 1

    def value(self, name: str, i: int) -> float | None:
        b: Bar = self.bars[i]
        rng = b.h - b.l
        n = self.window
        if name == "body":
            return _finite(b.c - b.o)
        if name == "range":
            return _finite(rng)
        if name == "body_ratio":
            return _ratio(abs(b.c - b.o), rng)
        if name == "upper_wick_ratio":
            return _ratio(b.h - max(b.o, b.c), rng)
        if name == "lower_wick_ratio":
            return _ratio(min(b.o, b.c) - b.l, rng)
        if name == "return":
            return self._ret(i)
        if name == "gap":
            p = self._prev_close(i)
            return None if p is None else _finite(b.o - p)
        if name == "gap_pct":
            p = self._prev_close(i)
            if p is None or p == 0:
                return None
            return _finite(b.o / p - 1)
        if name == "true_range":
            p = self._prev_close(i)
            return None if p is None else _finite(max(b.h, p) - min(b.l, p))
        if name == "rolling_volatility":
            if self.runs[i] < n + 1:
                return None
            values: list[float] = []
            for k in range(i - n + 1, i + 1):
                r = self._ret(k)
                if r is None:
                    return None
                values.append(r)
            mu = _mean(values)
            total = 0.0
            for v in values:
                d = v - mu
                total = total + d * d
            return _finite(math.sqrt(total / len(values)))
        if name == "rolling_volume_mean":
            if self.runs[i] < n:
                return None
            return _finite(_mean([x.v for x in self.bars[i - n + 1:i + 1]]))
        if name == "volume_ratio":
            if self.runs[i] < n + 1:
                return None
            return _ratio(b.v, _mean([x.v for x in self.bars[i - n:i]]))
        if name == "range_ratio":
            if self.runs[i] < n + 1:
                return None
            return _ratio(rng, _mean([x.h - x.l for x in self.bars[i - n:i]]))
        raise errors.AnalysisError(errors.PARAMETERS_INVALID, f"feature {name!r} is not a {DEFINITIONS_VERSION} feature")


@dataclass
class Predicate:
    feature: str
    op: str
    value_text: str
    threshold: float
    window: int
    raw: dict[str, Any]

    def holds(self, value: float | None) -> bool | None:
        if value is None:
            return None
        return OPS[self.op](value, self.threshold)


def predicate_window(params: Any) -> int:
    """``params.window`` (number or 1–3 digit string), default 20, 2…512 (TS ``predicateWindow``)."""
    raw = (params or {}).get("window") if isinstance(params, dict) else None
    if raw is None:
        return DEFAULT_WINDOW
    if isinstance(raw, bool):
        value = None
    elif isinstance(raw, int):
        value = raw
    elif isinstance(raw, str) and raw.isdigit() and 1 <= len(raw) <= 3:
        value = int(raw)
    else:
        value = None
    if value is None or not 2 <= value <= 512:
        raise errors.AnalysisError(errors.PARAMETERS_INVALID, "predicate params.window must be an integer in [2, 512]")
    return value


def parse_predicate(raw: Any, *, window: int | None = None) -> Predicate:
    if not isinstance(raw, dict):
        raise errors.AnalysisError(errors.PARAMETERS_INVALID, "predicate must be an object")
    feature, op, value = raw.get("feature"), raw.get("op"), raw.get("value")
    if feature not in FEATURE_NAMES:
        raise errors.AnalysisError(errors.PARAMETERS_INVALID, f"predicate feature is not a {DEFINITIONS_VERSION} feature")
    if op not in OPS:
        raise errors.AnalysisError(errors.PARAMETERS_INVALID, "predicate op must be one of > < >= <= ==")
    try:
        threshold = float(value)
    except (TypeError, ValueError):
        raise errors.AnalysisError(errors.PARAMETERS_INVALID, "predicate value must be a decimal string") from None
    w = window if window is not None else predicate_window(raw.get("params"))
    return Predicate(feature, op, value, threshold, w, raw)


@dataclass
class ScanProgress:
    """Mutable accumulator so a budget stop keeps the work already done."""

    scanned: int = 0  # bars fully processed (prefix length)
    rows: list[dict[str, Any]] = field(default_factory=list)
    extra: dict[str, Any] = field(default_factory=dict)


def parse_candle_parameters(params: dict[str, Any]) -> dict[str, Any]:
    unknown = set(params) - {"features", "window", "events"}
    if unknown:
        raise errors.AnalysisError(errors.PARAMETERS_INVALID, f"unknown parameters: {sorted(unknown)}")
    names = params.get("features")
    if (not isinstance(names, list) or not names or len(set(names)) != len(names)
            or any(n not in FEATURE_NAMES for n in names)):
        raise errors.AnalysisError(errors.PARAMETERS_INVALID, "parameters.features must list distinct candle_features.v1 names")
    window = params.get("window", DEFAULT_WINDOW)
    if not isinstance(window, int) or isinstance(window, bool) or not 2 <= window <= 512:
        raise errors.AnalysisError(errors.PARAMETERS_INVALID, "parameters.window must be an integer in [2, 512]")
    events = []
    seen: set[str] = set()
    for i, ev in enumerate(params.get("events") or []):
        name = ev.get("name") if isinstance(ev, dict) else None
        if not isinstance(name, str) or name in seen:
            raise errors.AnalysisError(errors.PARAMETERS_INVALID, f"parameters.events[{i}].name missing or repeated")
        seen.add(name)
        events.append((name, parse_predicate({k: ev[k] for k in ("feature", "op", "value")}, window=window)))
    return {"features": list(names), "window": window, "events": events}


def run_candle_features(series: BarSeries, parsed: dict[str, Any], deadline: Any, progress: ScanProgress) -> None:
    ctx = FeatureContext(series, parsed["window"])
    names: list[str] = parsed["features"]
    events: list[tuple[str, Predicate]] = parsed["events"]
    stats = {n: {"defined": 0, "undefined": 0, "min": None, "max": None, "sum": 0.0} for n in names}
    counts = [{"name": name, "feature": p.feature, "op": p.op, "value": p.value_text, "defined": 0, "matched": 0}
              for name, p in events]
    progress.extra["stats"] = stats
    progress.extra["event_counts"] = counts
    for i, bar in enumerate(series.bars):
        deadline.check()
        row: dict[str, Any] = {"t_utc_ms": bar.t, "index": bar.index}
        cache: dict[str, float | None] = {}
        for n in names:
            val = ctx.value(n, i)
            cache[n] = val
            st = stats[n]
            if val is None:
                st["undefined"] += 1
            else:
                st["defined"] += 1
                st["min"] = val if st["min"] is None or val < st["min"] else st["min"]
                st["max"] = val if st["max"] is None or val > st["max"] else st["max"]
                st["sum"] = st["sum"] + val
            row[n] = num_text(val)
        for (name, pred), cnt in zip(events, counts):
            val = cache[pred.feature] if pred.feature in cache else ctx.value(pred.feature, i)
            holds = pred.holds(val)
            if holds is not None:
                cnt["defined"] += 1
                cnt["matched"] += 1 if holds else 0
        progress.rows.append(row)
        progress.scanned = i + 1


def summary_rows(stats: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    rows = []
    for name, st in stats.items():
        mean = st["sum"] / st["defined"] if st["defined"] else None
        rows.append({"feature": name, "defined": st["defined"], "undefined": st["undefined"],
                     "min": num_text(st["min"]), "max": num_text(st["max"]), "mean": num_text(mean)})
    return rows
