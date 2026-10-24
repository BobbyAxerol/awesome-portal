"""EVENT_STUDY — ``event_study.v1``: close paths around ``episodes.v1`` events.

Events are selected exactly as ``episodes.v1`` (same predicate, overlap,
censoring and label rules; ``horizon_bars`` 1…512 required, price definition
``CLOSE_TO_CLOSE`` only). For each kept event at binding index ``i`` and
``k = −pre_bars … horizon_bars``:

* ``rel_close[k] = close[i+k] / close[i] − 1`` (double, shortest round-trip
  string). The anchor is the event bar's close, known at t, so the pre-event
  side never uses a price unknown at t.
* ``k ≤ 0`` is computed when bar ``i+k`` is in the scan (else ``null`` with
  ``NOT_IN_SCAN``: before the scan start or inside a gap).
* ``k > 0`` is a LABEL: computed only when ``labels_allowed`` and bar ``i+k``
  is a scanned bar that has closed by ``cutoff_utc_ms`` (when set:
  ``t_open + interval_ms ≤ cutoff``, S11-C1 F15-01);
  otherwise ``null`` with ``LABELS_NOT_ALLOWED`` / ``PAST_CUTOFF`` /
  ``NOT_IN_SCAN``. Never 0.
* ``mfe = max(high[i+1..i+H]) / close[i] − 1`` and ``mae = min(low[i+1..i+H])
  / close[i] − 1`` only when the forward label is available and every bar of
  the window is present. OHLC bars do not say whether the high or the low
  came first (V11 §15.4): mfe and mae are independent extremes; nothing says
  which came first or whether a stop or a target would have filled.
* ``mean_path[k]`` = left-to-right mean of the non-null ``rel_close[k]``
  with ``n`` contributors. Overlapping windows make the means dependent; no
  interval is computed.
"""

from __future__ import annotations

from typing import Any

from . import errors
from .bars import BarSeries
from .episodes import EpisodeParams, label_allowed, parse_episode_parameters
from .features import ScanProgress, num_text

EVENT_STUDY_VERSION = "event_study.v1"


def parse_event_study_parameters(params: dict[str, Any]) -> tuple[EpisodeParams, int]:
    ep = parse_episode_parameters(params, extra=("pre_bars", "price_definition"), horizon_required=True)
    pre = params.get("pre_bars")
    if not isinstance(pre, int) or isinstance(pre, bool) or not 0 <= pre <= 512:
        raise errors.AnalysisError(errors.PARAMETERS_INVALID, "parameters.pre_bars must be an integer in [0, 512]")
    if params.get("price_definition") != "CLOSE_TO_CLOSE":
        raise errors.AnalysisError(errors.PARAMETERS_INVALID, "parameters.price_definition must be CLOSE_TO_CLOSE")
    return ep, pre


def run_paths(series: BarSeries, ep: EpisodeParams, pre: int, deadline: Any, progress: ScanProgress, *,
              labels_allowed: bool, cutoff_utc_ms: int | None) -> None:
    """Pass 3 (after scan + labels): per-event paths, mfe/mae and the mean path accumulators."""
    H = ep.horizon_bars or 1
    scanned = {b.index: b for b in series.bars[:progress.scanned]}
    sums = {k: 0.0 for k in range(-pre, H + 1)}
    ns = {k: 0 for k in range(-pre, H + 1)}
    paths: list[dict[str, Any]] = []
    progress.extra["paths"] = paths
    progress.extra["path_sums"] = (sums, ns)
    for ev in progress.rows:
        deadline.check()
        anchor_bar = series.bars[ev["position"]]
        anchor = anchor_bar.c
        ev["anchor_close"] = anchor_bar.raw["close"]
        for k in range(-pre, H + 1):
            bar = scanned.get(ev["index"] + k)
            value = None
            reason = None
            if bar is None:
                reason = "NOT_IN_SCAN"
            elif k > 0 and not labels_allowed:
                reason = "LABELS_NOT_ALLOWED"
            elif k > 0 and not label_allowed(series, bar.t, labels_allowed=True, cutoff_utc_ms=cutoff_utc_ms):
                reason = "PAST_CUTOFF"
            elif anchor == 0:
                reason = "ZERO_ANCHOR"
            else:
                value = bar.c / anchor - 1
                if num_text(value) is None:
                    value, reason = None, "NON_FINITE"
                else:
                    sums[k] = sums[k] + value
                    ns[k] += 1
            paths.append({"event_index": ev["index"], "k": k, "rel_close": num_text(value), "null_reason": reason})
        fwd = ev.get("forward") or {}
        window = [scanned.get(ev["index"] + j) for j in range(1, H + 1)]
        if fwd.get("label_available") and all(b is not None for b in window) and anchor != 0:
            ev["mfe"] = num_text(max(b.h for b in window) / anchor - 1)  # type: ignore[union-attr]
            ev["mae"] = num_text(min(b.l for b in window) / anchor - 1)  # type: ignore[union-attr]
        else:
            ev["mfe"] = None
            ev["mae"] = None


def mean_path_rows(progress: ScanProgress, pre: int, horizon: int, labels_allowed: bool) -> list[dict[str, Any]]:
    sums, ns = progress.extra.get("path_sums") or ({}, {})
    rows = []
    for k in range(-pre, horizon + 1):
        n = ns.get(k, 0)
        rows.append({
            "k": k,
            "side": "PRE" if k < 0 else ("ANCHOR" if k == 0 else "FORWARD"),
            "n": n,
            "mean_rel_close": num_text(sums[k] / n) if n else None,
            "label_gated": k > 0,
            "labels_allowed": labels_allowed if k > 0 else True,
        })
    return rows


def study_event_rows(progress: ScanProgress) -> list[dict[str, Any]]:
    rows = []
    for ev in progress.rows:
        fwd = ev.get("forward") or {}
        rows.append({"t_utc_ms": ev["t_utc_ms"], "index": ev["index"], "feature_value": ev.get("feature_value"),
                     "forward_return": fwd.get("return"), "label_available": bool(fwd.get("label_available")),
                     "censored": bool(ev.get("censored")), "anchor_close": ev.get("anchor_close"),
                     "mfe": ev.get("mfe"), "mae": ev.get("mae"), "intrabar_order": "UNKNOWN_NOT_ASSUMED"})
    return rows
