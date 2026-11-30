"""EPISODES — ``episodes.v1``, the S3-B1 shared definition (V11 §15.4, DX-98).

Mirror of ``scanEpisodes`` in ``apps/control-api/src/ai-native/analysis/
episodes.engine.ts`` (the synchronous TS path), so the worker and the TS
scan give the same counts and the same events for the same bars:

* ``candidate``  a scanned bar whose predicate feature is defined;
* ``matched``    a candidate meeting ``feature op value`` (double compare);
* overlap        ``span = horizon_bars`` (1 when there is no horizon).
  ``NON_OVERLAPPING_FIRST_WINS`` drops a match whose binding index is
  ``< last_kept_index + span`` (counted in ``overlap_dropped``);
  ``ALLOW_OVERLAP`` keeps every match (the worker additionally reports how
  many kept events start inside the previous one's span in the
  ``episode_counts`` artifact column ``overlapping``);
* ``eligible``   kept events (= matched − overlap_dropped); every one is
  listed, censored ones included;
* ``censored``   a kept event whose forward bar (index + horizon) is not a
  scanned bar: censoring at the scanned range end or at a gap;
* ``labeled``    a kept, uncensored event whose label is allowed:
  ``labels_allowed`` AND (no cutoff OR the forward bar has CLOSED by
  ``cutoff_utc_ms``: ``t_open + interval_ms ≤ cutoff``, S11-C1 F15-01)
  AND close[index] ≠ 0;
* forward return ``close[index + h] / close[index] − 1`` (CLOSE_TO_CLOSE),
  a double as its shortest round-trip string; ``null`` with
  ``label_available: false`` whenever it is not computed — never 0;
* at most 2 048 kept events: the scan then ends at the bar after the last
  kept event and the coverage is PARTIAL with the cursor of the next bar.

Raw event counts are not an effective independent sample size; nothing here
computes an interval or a p-value.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from . import errors
from .bars import BarSeries, gaps_within
from .features import FeatureContext, Predicate, ScanProgress, num_text, parse_predicate

EPISODES_VERSION = "episodes.v1"
OVERLAP_POLICIES = ("NON_OVERLAPPING_FIRST_WINS", "ALLOW_OVERLAP")
EVENTS_MAX = 2048


@dataclass
class EpisodeParams:
    predicate: Predicate
    overlap_policy: str
    horizon_bars: int | None


def parse_episode_parameters(params: dict[str, Any], *, extra: tuple[str, ...] = (),
                             horizon_required: bool = False) -> EpisodeParams:
    unknown = set(params) - {"predicate", "overlap_policy", "horizon_bars", *extra}
    if unknown:
        raise errors.AnalysisError(errors.PARAMETERS_INVALID, f"unknown parameters: {sorted(unknown)}")
    pred = parse_predicate(params.get("predicate"))
    policy = params.get("overlap_policy")
    if policy not in OVERLAP_POLICIES:
        raise errors.AnalysisError(errors.PARAMETERS_INVALID, f"parameters.overlap_policy must be one of {OVERLAP_POLICIES}")
    horizon = params.get("horizon_bars")
    if horizon is None and horizon_required:
        raise errors.AnalysisError(errors.PARAMETERS_INVALID, "parameters.horizon_bars is required")
    if horizon is not None and (not isinstance(horizon, int) or isinstance(horizon, bool) or not 1 <= horizon <= 512):
        raise errors.AnalysisError(errors.PARAMETERS_INVALID, "parameters.horizon_bars must be null or an integer in [1, 512]")
    return EpisodeParams(pred, policy, horizon)


def label_allowed(series: BarSeries, forward_t: int, *, labels_allowed: bool, cutoff_utc_ms: int | None) -> bool:
    # S11-C1 (F15-01): the bar must have CLOSED by the cutoff (t_open + interval <= cutoff), the TS engine's rule.
    return labels_allowed and (cutoff_utc_ms is None or forward_t + series.interval_ms <= cutoff_utc_ms)


def scan_events(series: BarSeries, ep: EpisodeParams, deadline: Any, progress: ScanProgress) -> None:
    """Pass 1: walk the bars, keep events. Appends kept events to ``progress.rows``."""
    ctx = FeatureContext(series, ep.predicate.window)
    span = ep.horizon_bars if ep.horizon_bars is not None else 1
    counts = {"candidate": 0, "matched": 0, "overlap_dropped": 0, "overlapping": 0}
    progress.extra["counts"] = counts
    progress.extra["stopped_by_cap"] = False
    last_kept: int | None = None
    bars = series.bars
    for pos, bar in enumerate(bars):
        deadline.check()
        value = ctx.value(ep.predicate.feature, pos)
        holds = ep.predicate.holds(value)
        progress.scanned = pos + 1
        if holds is None:
            continue
        counts["candidate"] += 1
        if not holds:
            continue
        counts["matched"] += 1
        inside = last_kept is not None and bar.index < last_kept + span
        if inside and ep.overlap_policy == "NON_OVERLAPPING_FIRST_WINS":
            counts["overlap_dropped"] += 1
            continue
        if inside:
            counts["overlapping"] += 1
        progress.rows.append({"position": pos, "index": bar.index, "t_utc_ms": bar.t, "value": value})
        last_kept = bar.index
        if len(progress.rows) >= EVENTS_MAX and pos < len(bars) - 1:
            progress.extra["stopped_by_cap"] = True
            break


def label_events(series: BarSeries, ep: EpisodeParams, progress: ScanProgress, *, labels_allowed: bool,
                 cutoff_utc_ms: int | None) -> dict[str, int]:
    """Pass 2: forward labels inside the scanned prefix; returns the contract counts."""
    scanned = {b.index: b for b in series.bars[:progress.scanned]}
    counts = progress.extra.get("counts") or {"candidate": 0, "matched": 0, "overlap_dropped": 0, "overlapping": 0}
    censored = labeled = 0
    for ev in progress.rows:
        ev["feature_value"] = num_text(ev["value"])
        ev["censored"] = False
        if ep.horizon_bars is None:
            continue
        fwd_bar = scanned.get(ev["index"] + ep.horizon_bars)
        forward: dict[str, Any] = {"horizon_bars": ep.horizon_bars, "price_definition": "CLOSE_TO_CLOSE",
                                   "return": None, "label_available": False}
        if fwd_bar is None:
            censored += 1
            ev["censored"] = True
        else:
            start = series.bars[ev["position"]].c
            if label_allowed(series, fwd_bar.t, labels_allowed=labels_allowed, cutoff_utc_ms=cutoff_utc_ms) and start != 0:
                text = num_text(fwd_bar.c / start - 1)
                if text is not None:
                    forward["return"] = text
                    forward["label_available"] = True
                    labeled += 1
        ev["forward"] = forward
    out = {"candidate": counts["candidate"], "matched": counts["matched"], "eligible": len(progress.rows),
           "labeled": labeled, "censored": censored, "overlap_dropped": counts["overlap_dropped"]}
    progress.extra["contract_counts"] = out
    return out


def scan_bounds(series: BarSeries, progress: ScanProgress, stopped: bool) -> tuple[int, int, str | None, str]:
    """(start, end_exclusive, next_cursor, coverage) of what was actually scanned."""
    start = series.scan_start
    n = len(series.bars)
    if stopped or progress.scanned < n:
        cursor = series.cursor_at(progress.scanned)
        end = int(cursor[2:]) if cursor else series.range_end
        return start, end, cursor, "PARTIAL"
    cursor = series.next_cursor
    end = int(cursor[2:]) if cursor else series.range_end
    coverage = "COMPLETE" if series.coverage == "COMPLETE" and cursor is None else "PARTIAL"
    return start, end, cursor, coverage


def episode_set(series: BarSeries, ep: EpisodeParams, progress: ScanProgress, counts: dict[str, int], *,
                analysis_id: str, as_of_utc_ms: int, labels_allowed: bool, stopped: bool) -> dict[str, Any]:
    start, end, cursor, coverage = scan_bounds(series, progress, stopped or bool(progress.extra.get("stopped_by_cap")))
    events = []
    for ev in progress.rows:
        item: dict[str, Any] = {"t_utc_ms": ev["t_utc_ms"], "index": ev["index"], "feature_value": ev["feature_value"]}
        if "forward" in ev:
            item["forward"] = ev["forward"]
        events.append(item)
    return {
        "schema_version": "ai_native.episode_set.v1",
        "binding_ref": series.binding_ref,
        "definition_version": EPISODES_VERSION,
        "predicate": ep.predicate.raw,
        "overlap_policy": ep.overlap_policy,
        "horizon_bars": ep.horizon_bars,
        "labels_allowed": labels_allowed,
        "counts": counts,
        "scanned_range": {"start_inclusive_utc_ms": start, "end_exclusive_utc_ms": end, "bars_scanned": progress.scanned},
        "excluded_gaps": gaps_within(series.bars[:progress.scanned], series.interval_ms, start, end),
        "events": events,
        "coverage": coverage,
        "next_cursor": cursor,
        "analysis_id": analysis_id,
        "as_of_utc_ms": as_of_utc_ms,
    }


def event_rows(progress: ScanProgress) -> list[dict[str, Any]]:
    rows = []
    for ev in progress.rows:
        fwd = ev.get("forward") or {}
        rows.append({"t_utc_ms": ev["t_utc_ms"], "index": ev["index"], "feature_value": ev.get("feature_value"),
                     "forward_return": fwd.get("return"), "label_available": bool(fwd.get("label_available")),
                     "censored": bool(ev.get("censored"))})
    return rows
