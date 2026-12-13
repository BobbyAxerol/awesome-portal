"""P06 bounded QuantBT child entry point.

This module is intentionally *not* a generic plugin launcher.  P06 permits
only two server-installed operations: the pinned P04 Delta-RSI qualification
and (W1) the digest-pinned Delta signal-notional advanced WFO profile.  P07
owns imported/user strategy admission.  The parent supervisor starts this
module in a separate PID, mount, user and network namespace and hands it an
allowlisted receipt.
"""

from __future__ import annotations

import argparse
import ast
import hashlib
import json
import math
import os
import resource
from decimal import Decimal, localcontext
from pathlib import Path
from typing import Any, Mapping, Sequence
from portal_api.domain.research_full03_profiles import indexed_account_kwargs, indexed_execution_kwargs
from portal_api.domain.research_early_stopping import admitted_early_stopping, validate_study_trial_count


_BLOCKED_ENV_PREFIXES = (
    "AWS_",
    "DATABASE_",
    "EXECUTION_",
    "NATS_",
    "PORTAL_",
    "REDIS_",
)

_P04_DELTA_PARAMS: dict[str, float | int] = {
    "window": 32,
    "rsi_l": 20,
    "signalLength": 9,
    "len_atr1": 10,
    "len_atr2": 42,
    "rvol": 1.6,
    "len_vol": 16,
    "slpercent": 1.3,
}
# The progress ingress has a hard 28 KiB evidence-document limit.  Point count
# alone is not a byte bound (long decimal strings and four independent series
# used to overrun it), so the producer reserves headroom for the fixed receipt
# envelope and gives each visual series its own conservative budget.
# These caps are calculated against the Control API's 28 KiB ingress ceiling
# using the contract's *largest legal* decimal strings, not typical floats.
# They leave more than 3 KiB for the fixed source envelope/reason codes.
_MAX_EQUITY_EVIDENCE_POINTS = 32
_MAX_ROLLING_EVIDENCE_POINTS = 16
_MAX_MONTHLY_EVIDENCE_POINTS = 32
_MAX_DISTRIBUTION_BUCKETS = 12
# E16-R1: an overview, not a replay tape. Twelve extrema-preserving OHLC
# buckets leave the existing 24-KiB source-receipt budget intact.
_MAX_P04_CANDLE_OVERVIEW_BUCKETS = 12
_MAX_EVIDENCE_RECEIPT_BYTES = 24 * 1024
_MAX_CANDLE_OVERVIEW_BUCKETS = 48
_MIN_CANDLE_OVERVIEW_BUCKETS = 8
_ALLOWED_TASKS = frozenset({
    "P04_DELTA_SMOKE", "P10_DELTA_WFO", "P10_DELTA_THREE_WINDOW_OPTIMIZED", "P16_DELTA_WHATIF_GRID", "P17_IMPORTED_SIGNAL_NOTIONAL", "P23_PINNED_FINAL_AUDIT"
})

_IMPORTED_FORBIDDEN_NODES = (
    ast.Import, ast.ImportFrom, ast.ClassDef, ast.AsyncFunctionDef, ast.Lambda,
    ast.With, ast.AsyncWith, ast.Try, ast.Raise, ast.Global, ast.Nonlocal,
    ast.Yield, ast.YieldFrom, ast.Await, ast.While, ast.Delete, ast.Attribute,
)
_IMPORTED_SAFE_CALLS = frozenset({"abs", "bool", "enumerate", "float", "int", "len", "max", "min", "range", "round", "sum", "zip"})
_IMPORTED_MAX_AST_NODES = 20_000
_IMPORTED_MAX_AST_DEPTH = 96
_IMPORTED_MAX_WARMUP_BARS = 4_096


def _finite_decimal(value: object, *, label: str) -> Decimal:
    """Accept one finite engine scalar without losing decimal intent."""

    if isinstance(value, bool):
        raise ValueError(f"P13 {label} is not numeric")
    try:
        numeric = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"P13 {label} is not numeric") from exc
    if not math.isfinite(numeric):
        raise ValueError(f"P13 {label} is not finite")
    decimal = value if isinstance(value, Decimal) else Decimal(str(numeric))
    if not decimal.is_finite():
        raise ValueError(f"P13 {label} is not finite")
    return decimal


def _decimal_text(value: object, *, label: str) -> str:
    """Render a finite source number as a non-exponent decimal string.

    The child is the last place QuantBT values exist as Python numerics.  Do
    not let a JSON float cross this boundary: it would give each later reader
    a chance to round differently or serialize an invalid NaN.
    """

    text = format(_finite_decimal(value, label=label), "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    text = "0" if text in {"", "-0"} else text
    # The ingress schema's exact-decimal field is deliberately finite.  Fail
    # in the isolated child before journalling rather than produce a receipt
    # that can only fail late at the Portal callback.
    if len(text) > 96:
        raise ValueError(f"P13 {label} exceeds exact-decimal transport bound")
    return text


def _ratio_minus_one(numerator: object, denominator: object, *, label: str) -> Decimal:
    """Return an exact bounded decimal ratio from source scalar text."""

    top = _finite_decimal(numerator, label=label)
    bottom = _finite_decimal(denominator, label=label)
    if bottom <= 0:
        raise ValueError(f"P13 {label} denominator is non-positive")
    # A fixed precision makes non-terminating source ratios deterministic and
    # guarantees their serialized text stays below the exact-decimal bound.
    with localcontext() as context:
        context.prec = 48
        return top / bottom - Decimal(1)


def _utc_ms(value: object, *, label: str) -> int:
    import pandas as pd

    try:
        timestamp = pd.Timestamp(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"P13 {label} timestamp is invalid") from exc
    if timestamp.tzinfo is None:
        timestamp = timestamp.tz_localize("UTC")
    else:
        timestamp = timestamp.tz_convert("UTC")
    milliseconds = int(timestamp.value // 1_000_000)
    if milliseconds < 0:
        raise ValueError(f"P13 {label} timestamp precedes UTC epoch")
    return milliseconds


def _evidence_indices(equity: list[float], *, maximum_points: int) -> list[int]:
    """Return bounded chronological points while preserving extrema.

    The full OOS vector remains in-memory only long enough for source metric
    calculations.  A chart sample is a rendering aid, never the metric input.
    Each interior bucket contributes its min and max point, preserving the
    visually material drawdown/extrema without LTTB's numeric ambiguity.
    """

    count = len(equity)
    if maximum_points < 2:
        raise ValueError("P13 evidence sampling requires room for both endpoints")
    if count <= maximum_points:
        return list(range(count))
    buckets = (maximum_points - 2) // 2
    selected = {0, count - 1}
    for bucket in range(buckets):
        start = 1 + ((count - 2) * bucket) // buckets
        end = 1 + ((count - 2) * (bucket + 1)) // buckets
        if end <= start:
            continue
        window = equity[start:end]
        minimum = min(range(start, end), key=lambda index: equity[index])
        maximum = max(range(start, end), key=lambda index: equity[index])
        selected.add(minimum)
        selected.add(maximum)
    return sorted(selected)


def _return_distribution(values: list[float]) -> dict[str, Any]:
    """Return a bounded deterministic histogram from actual OOS returns."""

    finite = [value for value in values if math.isfinite(value)]
    if not finite:
        return {
            "state": "NOT_APPLICABLE",
            "reason_code": "P04_SOURCE_DID_NOT_PUBLISH_FINITE_RETURN_OBSERVATIONS",
            "buckets": [],
        }
    lower, upper = min(finite), max(finite)
    if math.isclose(lower, upper, rel_tol=0.0, abs_tol=0.0):
        return {
            "state": "NOT_APPLICABLE",
            "reason_code": "P04_RETURN_DISTRIBUTION_ZERO_VARIANCE",
            "buckets": [],
        }
    bucket_count = _MAX_DISTRIBUTION_BUCKETS
    width = (upper - lower) / bucket_count
    counts = [0] * bucket_count
    for value in finite:
        index = min(bucket_count - 1, max(0, int((value - lower) / width)))
        counts[index] += 1
    buckets: list[dict[str, str]] = []
    for index in range(bucket_count):
        lower_bound = lower + width * index
        upper_bound = lower + width * (index + 1)
        # Every finite value must have exactly one home.  The final bucket is
        # upper-inclusive; labelling it upper-exclusive while placing `upper`
        # inside it made a mathematically false immutable receipt.
        buckets.append({
            "lower_inclusive": _decimal_text(lower_bound, label="distribution lower"),
            "upper": _decimal_text(upper_bound, label="distribution upper"),
            "upper_inclusive": "true" if index == bucket_count - 1 else "false",
            "count": str(counts[index]),
        })
    return {
        "state": "AVAILABLE",
        "reason_code": None,
        "buckets": buckets,
    }


def _monthly_returns(oos) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Build calendar returns from the previous calendar close, not first tick.

    A partial first month has no preceding close and is deliberately omitted.
    If a future run spans more than the receipt budget, the retained tail is
    explicitly labelled rather than pretending the chart is complete.
    """

    import pandas as pd

    all_months: list[dict[str, Any]] = []
    prior_close: float | None = None
    omitted_leading = 0
    frame = pd.DataFrame({"equity": oos})
    # Calendar grouping is explicitly UTC.  Source snapshots historically use
    # both tz-aware and naive-as-UTC indices, so normalize the latter rather
    # than relying on pandas' host-local default or raising after compute.
    utc_index = pd.DatetimeIndex(frame.index)
    if utc_index.tz is None:
        utc_index = utc_index.tz_localize("UTC")
    else:
        utc_index = utc_index.tz_convert("UTC")
    utc_periods = utc_index.tz_localize(None).to_period("M")
    for period, values in frame.groupby(utc_periods, sort=True):
        close = float(values["equity"].iloc[-1])
        if not math.isfinite(close) or close <= 0:
            raise ValueError("P13 P04 monthly evidence is invalid")
        if prior_close is None:
            omitted_leading += 1
        else:
            month_start = pd.Timestamp(period.start_time, tz="UTC")
            all_months.append({
                "month_start_utc_ms": _utc_ms(month_start, label="monthly"),
                "return_fraction": _decimal_text(
                    _ratio_minus_one(close, prior_close, label="monthly return"), label="monthly return",
                ),
            })
        prior_close = close
    omitted_transport = max(0, len(all_months) - _MAX_MONTHLY_EVIDENCE_POINTS)
    emitted = all_months[-_MAX_MONTHLY_EVIDENCE_POINTS:]
    return emitted, {
        "source_observation_count": len(oos),
        "emitted_point_count": len(emitted),
        "total_period_count": len(all_months),
        "omitted_leading_period_count": omitted_leading,
        "omitted_transport_period_count": omitted_transport,
        "sampling": "FULL" if omitted_transport == 0 else "TAIL_WINDOW_V1",
    }


def _rolling_returns(oos, equity: list[float]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Return a receipt-bounded sample of true 20-observation rolling facts."""

    full = [{
        "at_utc_ms": _utc_ms(oos.index[index], label="rolling"),
        "return_fraction": _decimal_text(
            _ratio_minus_one(equity[index], equity[index - 20], label="rolling return"), label="rolling return",
        ),
    } for index in range(20, len(equity))]
    if not full:
        return [], {
            "source_observation_count": 0,
            "emitted_point_count": 0,
            "sampling": "NOT_APPLICABLE",
            "window_observations": 20,
        }
    selected = _evidence_indices(
        [float(item["return_fraction"]) for item in full],
        maximum_points=_MAX_ROLLING_EVIDENCE_POINTS,
    )
    emitted = [full[index] for index in selected]
    return emitted, {
        "source_observation_count": len(full),
        "emitted_point_count": len(emitted),
        "sampling": "FULL" if len(emitted) == len(full) else "EXTREMA_BUCKET_V1",
        "window_observations": 20,
    }


def _p04_candle_overview(*, market, positions, oos_start_utc_ms: int) -> dict[str, Any]:
    """Retain a bounded OHLC overview from the exact child tape.

    This is deliberately not a per-bar replay series. Each bucket preserves
    its first open, last close, true maximum high and true minimum low.
    """

    import pandas as pd

    start = pd.Timestamp(oos_start_utc_ms, unit="ms", tz="UTC")
    oos = market.loc[market.index >= start]
    if oos.empty:
        raise ValueError("P17 P04 market overview has no OOS bars")
    required = ("open", "high", "low", "close")
    if any(name not in oos.columns for name in required):
        raise ValueError("P17 P04 market overview requires OHLC columns")
    if hasattr(positions, "columns"):
        position_column = next(
            (column for column in positions.columns if column.endswith("DEFAULT")),
            positions.columns[0],
        )
        position_series = positions[position_column]
    else:
        position_series = positions
    aligned_positions = position_series.reindex(market.index).loc[oos.index]
    if aligned_positions.isna().any():
        raise ValueError("P17 P04 market overview position chronology is incomplete")

    bucket_bars = max(1, math.ceil(len(oos) / _MAX_P04_CANDLE_OVERVIEW_BUCKETS))
    values: list[dict[str, Any]] = []
    maximum: tuple[Decimal, int] | None = None
    minimum: tuple[Decimal, int] | None = None
    previous_position: Decimal | None = None
    for first in range(0, len(oos), bucket_bars):
        frame = oos.iloc[first : first + bucket_bars]
        bucket_positions = aligned_positions.iloc[first : first + bucket_bars]
        highs = [_finite_decimal(value, label="candle high") for value in frame["high"].to_list()]
        lows = [_finite_decimal(value, label="candle low") for value in frame["low"].to_list()]
        high = max(highs)
        low = min(lows)
        high_at = _utc_ms(frame.index[highs.index(high)], label="candle high")
        low_at = _utc_ms(frame.index[lows.index(low)], label="candle low")
        if maximum is None or high > maximum[0]:
            maximum = (high, high_at)
        if minimum is None or low < minimum[0]:
            minimum = (low, low_at)
        transitions = 0
        for raw_position in bucket_positions.to_list():
            position = _finite_decimal(raw_position, label="position")
            if previous_position is not None and position != previous_position:
                transitions += 1
            previous_position = position
        volumes = frame["volume"].to_list() if "volume" in frame.columns else None
        volume = None if volumes is None else _decimal_text(
            sum((_finite_decimal(item, label="candle volume") for item in volumes), Decimal("0")),
            label="candle volume",
        )
        values.append({
            "first_ordinal": first,
            "last_ordinal": first + len(frame) - 1,
            "open_utc_ms": _utc_ms(frame.index[0], label="candle open"),
            "close_utc_ms": _utc_ms(frame.index[-1], label="candle close"),
            "open": _decimal_text(frame.iloc[0]["open"], label="candle open"),
            "high": _decimal_text(high, label="candle high"),
            "low": _decimal_text(low, label="candle low"),
            "close": _decimal_text(frame.iloc[-1]["close"], label="candle close"),
            "volume": volume,
            "transitions": transitions,
        })
    assert maximum is not None and minimum is not None
    return {
        "source_bar_count": len(oos),
        "emitted_bucket_count": len(values),
        "bucket_bars": bucket_bars,
        "sampling": "FULL" if bucket_bars == 1 else "OHLC_BUCKET_V1",
        "envelope": {
            "max_high": _decimal_text(maximum[0], label="max high"),
            "max_high_at_utc_ms": maximum[1],
            "min_low": _decimal_text(minimum[0], label="min low"),
            "min_low_at_utc_ms": minimum[1],
        },
        "values": values,
    }


def _candle_overview_absence(reason_code: str) -> dict[str, Any]:
    """The one absent shape; every field an available overview fills is null."""

    return {
        "state": "NOT_PUBLISHED",
        "reason_code": reason_code,
        "scope": "OOS_EQUITY_WINDOW",
        "source_bar_count": None,
        "emitted_bucket_count": 0,
        "bucket_bars": None,
        "sampling": None,
        "envelope": None,
        "values": [],
    }


def _candle_overview_buckets(frame, *, bucket_bars: int, has_volume: bool) -> dict[str, Any]:
    """Bucket the OOS bars, keeping each bucket's true high and low.

    A bucket's high is the maximum ``high`` and its low the minimum ``low`` of
    the bars it covers; its open is the first bar's open and its close the
    last bar's close.  Nothing is interpolated and nothing is averaged, so a
    downsample can never hide the window's price range -- the run envelope
    below is exactly the maximum/minimum of these true bucket extremes.
    """

    import pandas as pd

    # Bulk UTC conversion: `_utc_ms` builds one Timestamp per call, which a
    # per-bar loop over a multi-thousand-bar window would pay for twice over.
    utc_index = pd.DatetimeIndex(frame.index)
    utc_index = utc_index.tz_localize("UTC") if utc_index.tz is None else utc_index.tz_convert("UTC")
    timestamps = [int(value) // 1_000_000 for value in utc_index.asi8]
    if any(value < 0 for value in timestamps):
        raise ValueError("P13 candle overview timestamp precedes UTC epoch")
    opens = [float(value) for value in frame["open"].to_list()]
    highs = [float(value) for value in frame["high"].to_list()]
    lows = [float(value) for value in frame["low"].to_list()]
    closes = [float(value) for value in frame["close"].to_list()]
    volumes = [float(value) for value in frame["volume"].to_list()] if has_volume else None
    count = len(timestamps)
    values: list[dict[str, Any]] = []
    envelope_high: tuple[float, int] | None = None
    envelope_low: tuple[float, int] | None = None
    for start in range(0, count, bucket_bars):
        end = min(count, start + bucket_bars)
        span = range(start, end)
        high_index = max(span, key=lambda index: highs[index])
        low_index = min(span, key=lambda index: lows[index])
        high, low = highs[high_index], lows[low_index]
        # A tape whose own bar breaks OHLC would make a bucket the contract
        # must refuse, and that refusal would reject the whole evidence
        # receipt -- equity series included.  Fail here instead, so the
        # caller turns one bad tape into one typed absence.
        if (
            not math.isfinite(high) or not math.isfinite(low) or high < low
            or high < max(opens[start], closes[end - 1]) or low > min(opens[start], closes[end - 1])
        ):
            raise ValueError("P13 candle overview bucket range is invalid")
        if envelope_high is None or high > envelope_high[0]:
            envelope_high = (high, timestamps[high_index])
        if envelope_low is None or low < envelope_low[0]:
            envelope_low = (low, timestamps[low_index])
        bucket_volume: str | None = None
        if volumes is not None:
            window = volumes[start:end]
            if all(math.isfinite(value) for value in window):
                bucket_volume = _decimal_text(sum(window), label="bucket volume")
        values.append({
            "first_ordinal": start,
            "last_ordinal": end - 1,
            "open_utc_ms": timestamps[start],
            "close_utc_ms": timestamps[end - 1],
            "open": _decimal_text(opens[start], label="bucket open"),
            "high": _decimal_text(high, label="bucket high"),
            "low": _decimal_text(low, label="bucket low"),
            "close": _decimal_text(closes[end - 1], label="bucket close"),
            "volume": bucket_volume,
            # P04 publishes no execution ledger through this adapter, so a
            # per-bucket transition count would be invented.  The key stays
            # in the retained lane's shape and carries an explicit null.
            "transitions": None,
        })
    assert envelope_high is not None and envelope_low is not None  # count >= 1
    return {
        "state": "AVAILABLE",
        "reason_code": None,
        "scope": "OOS_EQUITY_WINDOW",
        "source_bar_count": count,
        "emitted_bucket_count": len(values),
        "bucket_bars": bucket_bars,
        "sampling": "FULL" if bucket_bars == 1 else "OHLC_BUCKET_V1",
        "envelope": {
            "max_high": _decimal_text(envelope_high[0], label="max high"),
            "max_high_at_utc_ms": envelope_high[1],
            "min_low": _decimal_text(envelope_low[0], label="min low"),
            "min_low_at_utc_ms": envelope_low[1],
        },
        "values": values,
    }


def _candle_overview(market, index, *, receipt_bytes: int, byte_budget: int) -> dict[str, Any]:
    """E16-R1 · retain a bounded OHLC overview while the child still holds the tape.

    The P10 producer deletes the derived tape before the artifact bundle is
    written (``research_run_producer._execute`` / ``finally: shutil.rmtree``),
    and the bundle keeps only two JSON documents.  This child is therefore the
    last place the run's OHLC exists; an overview not summarised here can
    never be recovered from the run's own artifacts, and nothing about the
    tape itself is retained -- this is a summary, not a second price store.

    The window is exactly the OOS equity window the replay replays, so a
    bucket ordinal and an OOS observation ordinal count the same bars.
    """

    required = ("open", "high", "low", "close")
    if any(column not in market.columns for column in required):
        return _candle_overview_absence("P04_TAPE_DID_NOT_PUBLISH_OHLC_COLUMNS")
    frame = market.loc[index, [*required, "volume"] if "volume" in market.columns else list(required)]
    count = len(frame.index)
    if count < 1:
        return _candle_overview_absence("P04_OOS_WINDOW_HAS_NO_PRICED_BAR")
    has_volume = "volume" in frame.columns
    # `"candle_overview":` plus the separating comma, so the fit is measured
    # against the receipt this block will actually be embedded in.
    overhead = len('"candle_overview":,')
    ladder: list[int] = []
    maximum = _MAX_CANDLE_OVERVIEW_BUCKETS
    while maximum > _MIN_CANDLE_OVERVIEW_BUCKETS:
        ladder.append(maximum)
        maximum //= 2
    ladder.append(_MIN_CANDLE_OVERVIEW_BUCKETS)
    for maximum in ladder:
        bucket_bars = max(1, math.ceil(count / maximum))
        block = _candle_overview_buckets(frame, bucket_bars=bucket_bars, has_volume=has_volume)
        encoded = len(json.dumps(block, separators=(",", ":"), ensure_ascii=True).encode("utf-8"))
        if receipt_bytes + overhead + encoded <= byte_budget:
            return block
    return _candle_overview_absence("P13_CANDLE_OVERVIEW_EXCEEDS_RECEIPT_BYTE_BUDGET")


def _fit_evidence_display(receipt: dict[str, Any], *, byte_budget: int, reserve_bytes: int) -> None:
    """Fit only declared display samples; all source metrics/digests stay exact.

    V1 and additive v2 facts share the original 24-KiB passport. Sampling
    each block independently does not bound their sum. Keep endpoints and
    extrema of the already extrema-preserving samples, updating coverage;
    never discard a metric, change a source count, or increase the budget.
    """
    def size() -> int:
        return len(json.dumps(receipt, separators=(",", ":"), ensure_ascii=True).encode("utf-8"))

    metadata = receipt["source"]["series_metadata"]
    for maximum in (16, 8, 4):
        if size() + reserve_bytes <= byte_budget:
            return
        points = receipt["equity_points"]
        if len(points) > maximum:
            selected = _evidence_indices([float(row["equity"]) for row in points], maximum_points=maximum)
            receipt["equity_points"] = [points[index] for index in selected]
            receipt["source"]["emitted_equity_points"] = len(selected)
            receipt["source"]["chart_sampling"] = "EXTREMA_BUCKET_V1"
            metadata["equity_oos"].update(emitted_point_count=len(selected), sampling="EXTREMA_BUCKET_V1")
        rolling = receipt["derived"]["rolling_returns_20_observations"]
        if len(rolling) > maximum:
            selected = _evidence_indices([float(row["return_fraction"]) for row in rolling], maximum_points=maximum)
            receipt["derived"]["rolling_returns_20_observations"] = [rolling[index] for index in selected]
            metadata["rolling_returns_20"].update(emitted_point_count=len(selected), sampling="EXTREMA_BUCKET_V1")
        # Additive v2 curves share the legacy core budget too. Coarsen only
        # display points; source counts, scalar facts and source digests stay.
        v2 = receipt["summary_analytics_v2"]
        for curve in (v2["strategy_curve"], v2["benchmark_curve"], v2["last_30d"]["points"]):
            if len(curve) > maximum:
                selected = _evidence_indices([float(row["value"]) for row in curve], maximum_points=maximum)
                curve[:] = [curve[index] for index in selected]
        is_curve = receipt["summary_analytics"]["in_sample_equity"]
        if len(is_curve["points"]) > maximum:
            selected = _evidence_indices([float(row["equity"]) for row in is_curve["points"]], maximum_points=maximum)
            is_curve["points"] = [is_curve["points"][index] for index in selected]
            is_curve.update(emitted_point_count=len(selected), sampling="EXTREMA_BUCKET_V1")
    if size() + reserve_bytes > byte_budget:
        raise ValueError("P13 mandatory evidence facts exceed the child byte budget")


def _p13_evidence_source(
    *,
    market,
    result,
    report: dict[str, Any],
    oos_start_utc_ms: int,
    execution_adapter_id: str = "p04.delta-rsi.v1",
    is_start_utc_ms: int | None = None,
    run_id: str | None = None,
    source_windows: dict[str, Any] | None = None,
    engine_version: str | None = None,
    native_execution: dict[str, Any] | None = None,
    execution_refusals: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Build the bounded evidence passport from the actual QuantBT result.

    It excludes raw OHLCV/source rows, fills, benchmark and funding. E16 adds
    only a bounded, extrema-preserving market overview; it is not a per-bar
    replay source and cannot be used to infer execution ordering.
    """

    import pandas as pd

    # Keep the engine adapter inside the isolated child entry point.  P13
    # evidence needs only its pinned version string; importing it here avoids
    # widening module import side effects for journal-only helpers while still
    # making the child receipt self-contained.
    from portal_api.adapters.quantbt import QuantBTGateway

    start = pd.Timestamp(oos_start_utc_ms, unit="ms", tz="UTC")
    equity_series = result.equity.reindex(market.index).astype(float)
    mask = equity_series.index >= start
    oos = equity_series.loc[mask].dropna()
    if oos.empty:
        raise ValueError("P13 P04 result did not publish any OOS equity observations")
    if not oos.index.is_monotonic_increasing or oos.index.has_duplicates:
        raise ValueError("P13 P04 OOS equity index is not a strict chronological series")

    equity = [float(value) for value in oos.to_list()]
    if any(not math.isfinite(value) or value <= 0 for value in equity):
        raise ValueError("P13 P04 OOS equity contains a non-finite or non-positive value")
    maximum = -math.inf
    drawdowns: list[Decimal] = []
    source_hash = hashlib.sha256()
    for timestamp, value in zip(oos.index, equity, strict=True):
        maximum = max(maximum, value)
        drawdown = _ratio_minus_one(value, maximum, label="drawdown")
        drawdowns.append(drawdown)
        source_hash.update(f"{_utc_ms(timestamp, label='OOS')}|{_decimal_text(value, label='equity')}\n".encode("utf-8"))

    selected = _evidence_indices(equity, maximum_points=_MAX_EQUITY_EVIDENCE_POINTS)
    points = [{
        "at_utc_ms": _utc_ms(oos.index[index], label="OOS"),
        "equity": _decimal_text(equity[index], label="equity"),
        "drawdown_fraction": _decimal_text(drawdowns[index], label="drawdown"),
    } for index in selected]

    months, monthly_metadata = _monthly_returns(oos)
    rolling, rolling_metadata = _rolling_returns(oos, equity)
    returns_series = result.returns.reindex(market.index).loc[mask].dropna().astype(float)
    distribution = _return_distribution([float(value) for value in returns_series.to_list()])

    initial = equity[0]
    final = float(report["final_equity"])
    if not math.isfinite(final) or final <= 0:
        raise ValueError("P13 P04 engine final equity is invalid")
    if not math.isclose(final, equity[-1], rel_tol=1e-9, abs_tol=1e-7):
        raise ValueError("P13 P04 engine final equity does not reconcile to the OOS series")
    receipt = {
        "schema_version": "research.p13.evidence-source.v1",
        "source": {
            "execution_adapter_id": execution_adapter_id,
            "engine_version": engine_version if engine_version is not None else QuantBTGateway().version(),
            "input_scope": "P08_OPTIONAL_WARMUP_PLUS_IS_OOS_ONLY",
            "oos_observation_count": len(equity),
            "emitted_equity_points": len(points),
            "chart_sampling": "FULL" if len(points) == len(equity) else "EXTREMA_BUCKET_V1",
            "source_transform_digest": source_hash.hexdigest(),
            # V1 receipts remain readable.  This marker selects the corrected
            # P13R2 immutable projection and prevents corrected series from
            # being confused with a historical P13R1 receipt.
            "evidence_transform_revision": "P13_SOURCE_R2",
            # Endpoint values reconcile to the OOS equity series.  Engine
            # counters, by contrast, cover the full confined child input
            # (optional warmup + IS + OOS).  Do not collapse these distinct
            # populations into a misleading one-word scope.
            "direct_metric_scopes": {
                "initial_equity": "OOS_EQUITY_SERIES",
                "final_equity": "OOS_EQUITY_SERIES",
                "num_trades": "FULL_CHILD_TAPE",
                "bars": "FULL_CHILD_TAPE",
            },
            "series_metadata": {
                "equity_oos": {
                    "source_observation_count": len(equity),
                    "emitted_point_count": len(points),
                    "sampling": "FULL" if len(points) == len(equity) else "EXTREMA_BUCKET_V1",
                },
                "monthly_returns": monthly_metadata,
                "rolling_returns_20": rolling_metadata,
                "return_distribution": {
                    "source_observation_count": len(returns_series),
                    "emitted_point_count": len(distribution["buckets"]),
                    "sampling": "FULL_RETURN_HISTOGRAM_V2",
                },
            },
        },
        "direct": {
            "initial_equity": _decimal_text(initial, label="initial equity"),
            "final_equity": _decimal_text(final, label="final equity"),
            "num_trades": str(int(report["num_trades"])),
            "bars": str(int(len(market))),
        },
        "derived": {
        "net_return_fraction": _decimal_text(
            _ratio_minus_one(final, initial, label="net return"), label="net return",
        ),
            "max_drawdown_fraction": _decimal_text(min(drawdowns), label="max drawdown"),
            "monthly_returns": months,
            "rolling_returns_20_observations": rolling,
            "return_distribution": distribution,
        },
        "equity_points": points,
        "unavailable": {
            "benchmark": {"state": "NOT_PUBLISHED", "reason_code": "P04_SOURCE_DID_NOT_PUBLISH_BENCHMARK"},
            "funding": {"state": "NOT_PUBLISHED", "reason_code": "P04_SOURCE_DID_NOT_PUBLISH_FUNDING"},
            "audited_fills": {"state": "NOT_PUBLISHED", "reason_code": "P04_SOURCE_DID_NOT_PUBLISH_AUDITED_FILLS"},
            "per_fold_metrics": {"state": "NOT_APPLICABLE", "reason_code": "P04_SINGLE_WINDOW_HAS_NO_PER_FOLD_METRICS"},
        },
    }
    if native_execution is not None:
        receipt['source']['native_execution']=native_execution
    if execution_refusals is not None:
        # Placed before the display fit, so the bounded receipt measures it.
        receipt["execution_refusals"] = execution_refusals
    from portal_api.services.research_retained_analytics import retained_analytics
    receipt["summary_analytics"] = retained_analytics(
        result=result, mode="FIXED", is_start_utc_ms=is_start_utc_ms,
        oos_start_utc_ms=oos_start_utc_ms,
    )
    from portal_api.services.research_portal_analytics import portal_analytics_v2
    close_digest = hashlib.sha256(market["close"].to_numpy(dtype="<f8").tobytes()).hexdigest()
    receipt["summary_analytics_v2"] = portal_analytics_v2(
        result=result, mode="FIXED", market_close=market["close"],
        benchmark_locator=f"P08.verified_tape:{close_digest}:close:OOS",
        is_start_utc_ms=is_start_utc_ms, oos_start_utc_ms=oos_start_utc_ms,
    )
    # RF-05 CG-P13-03/04/06: additive engine OOS analytics (services/research_evidence_metrics.py).
    # An analytics failure is a typed absence, never a failed child run.
    from portal_api.services import research_evidence_metrics as analytics
    from quantbt.errors import QuantBTEngineError
    # Reserve truthful absence envelopes before fitting display points. The
    # optional analytics may consume remaining space, but must leave room
    # for the final candle block even when no overview fits.
    absent_analytics = analytics.not_published_block()
    absent_candles = _candle_overview_absence("P13_CANDLE_OVERVIEW_EXCEEDS_RECEIPT_BYTE_BUDGET")
    def block_bytes(key: str, value: object) -> int:
        return len(json.dumps({key: value}, separators=(",", ":"), ensure_ascii=True).encode("utf-8"))
    candle_reserve = block_bytes("candle_overview", absent_candles)
    # Additive distribution facts must not starve an already available candle
    # overview. Reserve its smallest truthful bucket before fitting display
    # samples; never widen the receipt budget or change source metrics.
    try:
        minimum_overview = _candle_overview_buckets(market.reindex(oos.index),
            bucket_bars=max(1, math.ceil(len(oos) / _MIN_CANDLE_OVERVIEW_BUCKETS)),
            has_volume="volume" in market.columns)
        candle_reserve = max(candle_reserve, block_bytes("candle_overview", minimum_overview))
    except (KeyError, ValueError):
        pass  # The final bounded producer retains the existing typed refusal.
    _fit_evidence_display(receipt, byte_budget=_MAX_EVIDENCE_RECEIPT_BYTES,
                          reserve_bytes=block_bytes("oos_analytics", absent_analytics) + candle_reserve)
    try:
        receipt["oos_analytics"] = analytics.oos_analytics(result=result, market=market, oos_start_utc_ms=oos_start_utc_ms, byte_budget=_MAX_EVIDENCE_RECEIPT_BYTES - candle_reserve, receipt_bytes=len(json.dumps(receipt, separators=(",", ":"), ensure_ascii=True).encode("utf-8")))
    except (ValueError, QuantBTEngineError):
        receipt["oos_analytics"] = absent_analytics
    # E16-R1: last, so it measures itself against the finished receipt and
    # never pushes an existing series out of the budget.  An overview failure
    # is a typed absence, never a failed child run.
    try:
        receipt["candle_overview"] = _candle_overview(
            market,
            oos.index,
            receipt_bytes=len(json.dumps(receipt, separators=(",", ":"), ensure_ascii=True).encode("utf-8")),
            byte_budget=_MAX_EVIDENCE_RECEIPT_BYTES,
        )
    except (KeyError, ValueError):
        receipt["candle_overview"] = _candle_overview_absence("P13_CANDLE_OVERVIEW_SOURCE_BARS_ARE_UNREADABLE")
    encoded = json.dumps(receipt, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    if len(encoded) > _MAX_EVIDENCE_RECEIPT_BYTES:
        # This runs inside the bounded child before its terminal event is
        # journalled.  It is therefore a deterministic source error rather
        # than a late, unrecoverable sidecar-storage failure.
        raise ValueError("P13 evidence receipt exceeds the child byte budget")
    if run_id is not None:
        from portal_api.services.research_enrich_analysis import enrich_analysis, digest_rows
        from portal_api.services.research_evidence_metrics import decimal_text
        raw_rows = [{"at_utc_ms": _utc_ms(at, label="OOS"), "equity": decimal_text(value),
            "return_fraction": decimal_text(result.returns.loc[at]),
            "position": [decimal_text(v) for v in result.positions.loc[at]],
            "close": decimal_text(market.loc[at, "close"])} for at, value in oos.items()]
        receipt["enriched_analysis"] = enrich_analysis(run_id=run_id, result=result, mode="FIXED", market_close=market["close"],
            benchmark_locator=receipt["summary_analytics_v2"]["benchmark_locator"],
            is_start_utc_ms=is_start_utc_ms, oos_start_utc_ms=oos_start_utc_ms,
            source_tables=[{"name": "OBSERVATION", "row_count": len(raw_rows), "digest": digest_rows(raw_rows)}],
            analytics=receipt["summary_analytics_v2"], source_windows=source_windows)
    return receipt


def _safe_path(value: str, *, label: str) -> Path:
    path = Path(value).resolve(strict=True)
    if not path.is_file() or path.suffix != ".parquet":
        raise ValueError(f"{label} must name an existing Parquet file")
    return path


def _safe_imported_source_path(value: str) -> Path:
    unresolved = Path(value)
    if unresolved.is_symlink():
        raise ValueError("source_path must not be a symlink")
    path = unresolved.resolve(strict=True)
    if not path.is_file() or path.suffix != ".py":
        raise ValueError("source_path must name an existing Python source file")
    return path


def _assert_clean_environment() -> None:
    leaked = sorted(
        name for name in os.environ
        if name.startswith(_BLOCKED_ENV_PREFIXES)
    )
    if leaked:
        raise RuntimeError(f"blocked scheduler environment keys reached the child: {', '.join(leaked)}")


def _network_namespace() -> str:
    return os.readlink("/proc/self/ns/net")


def _enforced_limits() -> dict[str, int]:
    """Return only the caps imposed by the allowlisted parent supervisor."""

    scratch = os.statvfs(os.environ["TMPDIR"])
    return {
        "address_space_bytes": int(resource.getrlimit(resource.RLIMIT_AS)[0]),
        "cpu_seconds": int(resource.getrlimit(resource.RLIMIT_CPU)[0]),
        "file_bytes": int(resource.getrlimit(resource.RLIMIT_FSIZE)[0]),
        "fd_limit": int(resource.getrlimit(resource.RLIMIT_NOFILE)[0]),
        "nproc_limit": int(resource.getrlimit(resource.RLIMIT_NPROC)[0]),
        "scratch_bytes": int(scratch.f_frsize * scratch.f_blocks),
    }


def _capture_fixed_replay_source(*, receipt: dict[str, Any], receipt_dir: Path | None,
                                 market: Any, result: Any, output: dict[str, Any]) -> None:
    # Legacy scalar callers have no declared full OOS source or work directory.
    # They must not acquire a complete-observation claim from old samples.
    windows = receipt.get("source_windows")
    if receipt_dir is None or not isinstance(windows, dict) or not isinstance(windows.get("oos"), dict):
        return
    from portal_api.services.research_fixed_replay import capture_fixed_replay

    oos = windows["oos"]
    if oos.get("start_ms") != receipt.get("oos_start_utc_ms"):
        raise ValueError("fixed replay declared OOS boundary disagrees with child receipt")
    output["fixed_replay_source"] = capture_fixed_replay(
        result=result, market=market, output_directory=receipt_dir,
        oos_start_utc_ms=oos["start_ms"], oos_end_exclusive_utc_ms=oos["end_ms"],
    )


def _capture_is_qualification_source(*, receipt: dict[str, Any], receipt_dir: Path | None,
                                     market: Any, result: Any, output: dict[str, Any]) -> None:
    """Private source-time proof only, never part of a public run artifact."""
    if os.environ.get("RESEARCH_IS_QUALIFICATION_CAPTURE") != "true":
        return
    if receipt_dir is None or not isinstance(receipt.get("source_windows"), dict):
        raise ValueError("IS qualification needs the admitted fixed windows and private work directory")
    from portal_api.services.research_is_qualification import capture_is_qualification

    output["is_qualification_source"] = capture_is_qualification(
        result=result, market_close=market["close"], output_directory=receipt_dir,
        source_windows=receipt["source_windows"],
        binding={key: receipt[key] for key in ("run_id", "job_id", "worker_attempt_id", "lease_epoch")},
        benchmark_locator=output["evidence_source"]["summary_analytics_v2"]["benchmark_locator"],
    )


def _run_p04_delta_smoke(receipt: dict[str, Any], *, receipt_dir: Path | None = None) -> dict[str, Any]:
    """Run the pinned real P04 Delta calculation over an approved tape.

    The output is intentionally a tiny scalar receipt.  P05 owns artifact
    reservation/sealing; this child neither knows nor receives PostgreSQL,
    NATS, Execution, broker or CLI credentials.
    """

    import pandas as pd

    from portal_api.adapters.quantbt import QuantBTGateway
    from strategy.delta_rsi import generate_signals

    from portal_api.domain.research_engine_qualification import validate_engine_qualification_binding
    qualification_binding = receipt.get("qualification_binding")
    engine_version = validate_engine_qualification_binding(qualification_binding,
        release_id="er_quantbt_110" if qualification_binding is not None else "er_quantbt_130",
        profile_id="p04.fixed-qualification.v1",
        adapter_contract_digest=qualification_binding.get("adapter_contract_digest", "") if qualification_binding else "",
        confined_child=True)
    gateway = QuantBTGateway(expected_version=engine_version, confined_qualification_child=qualification_binding is not None)

    from portal_api.domain.research_native_profile import is_native_profile, native_profile
    native = is_native_profile(receipt.get('execution_profile_id',''))
    native_row = native_profile(receipt['execution_profile_id'],receipt.get('execution_profile_digest')) if native else None
    if native:
        from portal_api.adapters import research_native_routes
        if native_row['profile_id'] == 'p10.delta-intrabar-bracket-fixed-1h.v4':
            from portal_api.adapters import research_native_bracket_v4 as research_native_routes
        elif native_row['profile_id'] == 'p10.delta-event-driven-limit-oco-fixed-1h.v1':
            from portal_api.adapters import research_native_limit_oco_v1 as research_native_routes
        elif native_row['profile_id'] == 'p10.delta-event-driven-limit-oco-search-1h.v1':
            from portal_api.adapters import research_native_limit_oco_search_v1 as research_native_routes
        actual_hash=hashlib.sha256(Path(research_native_routes.__file__).read_bytes()).hexdigest()
        if qualification_binding is not None or native_row['descriptor']['native_input']['adapter_sha256'] != actual_hash:
            raise ValueError('native implementation/release differs from its immutable declaration')
    vn_observed = receipt.get("execution_profile_id") is not None and not native
    if vn_observed:
        from portal_api.domain.research_vn_observed_fixed_profile import VN_OBSERVED_FIXED_PROFILE_ID, VN_OBSERVED_FIXED_PROFILE_DIGEST
        from portal_api.domain.research_run_producer import VnSourceObservation
        if (receipt.get("execution_profile_id"), receipt.get("execution_profile_digest")) != (VN_OBSERVED_FIXED_PROFILE_ID, VN_OBSERVED_FIXED_PROFILE_DIGEST):
            raise ValueError("fixed child execution profile does not match its installed source tuple")
        observation = VnSourceObservation.model_validate(receipt.get("source_observation"))
    elif not native and (receipt.get("execution_profile_digest") is not None or receipt.get("source_observation") is not None):
        raise ValueError("legacy fixed child cannot carry another source profile's fields")

    parameters = receipt.get("p04_parameters", _P04_DELTA_PARAMS)
    if not isinstance(parameters, dict) or set(parameters) != set(_P04_DELTA_PARAMS):
        raise ValueError("P04 child receipt has an invalid parameter map")
    for name, expected in _P04_DELTA_PARAMS.items():
        value = parameters.get(name)
        if isinstance(value, bool) or not isinstance(value, (int, float)) or value != expected:
            raise ValueError("P04 child receipt parameter map does not match installed profile")
    market_path = _safe_path(str(receipt["market_path"]), label="market_path")
    market = pd.read_parquet(market_path)
    if native:
        index=pd.DatetimeIndex(market.index)
        start=receipt.get('is_start_utc_ms')
        if type(start) is not int or len(index[index < pd.Timestamp(start,unit='ms',tz='UTC')]) != 300:
            raise ValueError('native child requires the exact 300-bar P08 predecessor tape')
    if vn_observed:
        index = pd.DatetimeIndex(market.index)
        local = index.tz_convert("Asia/Ho_Chi_Minh") if index.tz is not None else None
        is_start = receipt.get("is_start_utc_ms")
        if (local is None or not index.is_monotonic_increasing or not index.is_unique
                or bool((local != local.normalize()).any()) or type(is_start) is not int
                or len(index[index < pd.Timestamp(is_start, unit="ms", tz="UTC")]) != 300
                or int(index[0].value // 1_000_000) != observation.warmup_start_utc_ms):
            raise ValueError("VN fixed child requires its exact observed predecessor tape and source-local clock")
    signal = generate_signals(market, dict(parameters))["pos_weight"]
    endpoint = gateway.signal_notional_endpoint(
        initial_capital=20_000,
        leverage=3,
        alloc_per_trade=2_000,
        fee_rate=0.0005,
        use_funding=False,
    )
    if native:
        run_native_delta,native_result_facts=research_native_routes.run_native_delta,research_native_routes.native_result_facts
        # The source pair travels inside a digest-bound native receipt, not a
        # browser-selected callable or order tape. Symbol is derived from P08.
        symbol=receipt.get('native_symbol')
        if symbol not in {'BTCUSDT','ETHUSDT','SOLUSDT'}:
            raise ValueError('native child requires exact P08 source symbol')
        optimization_summary = None
        if native_row['descriptor']['native_input']['optimizer'] == 'PINNED_QUANTBT_NATIVE_IS_SHARPE_V1':
            controls=receipt.get('native_optimization')
            if (not isinstance(controls,dict) or set(controls)!={'optuna_trials','random_seed','early_stopping'}
                    or receipt_dir is None):
                raise ValueError('native optimization requires exact controls and source custody')
            from portal_api.services.research_native_optimization import capture
            from portal_api.domain.research_early_stopping import admitted_early_stopping
            optimization=research_native_routes.optimize_native(market=market,is_end_utc_ms=receipt['oos_start_utc_ms'],
                symbol=symbol,trials=controls['optuna_trials'],seed=controls['random_seed'],gateway=gateway,
                baseline=dict(parameters),early_stopping=admitted_early_stopping(controls))
            optimization_summary=capture(optimization,output_directory=receipt_dir,
                requested_trials=controls['optuna_trials'],is_end_utc_ms=receipt['oos_start_utc_ms'],
                train_start_utc_ms=int(market.index[0].value//1_000_000))
            parameters=dict(optimization.selected_params)
        elif receipt.get('native_optimization') is not None:
            raise ValueError('fixed native recipe cannot accept optimizer controls')
        result=run_native_delta(route=native_row['descriptor']['execution_route'],market=market,
            symbol=symbol,parameters=dict(parameters),gateway=gateway)
    else:
        result = endpoint.backtest(data=market, signal=signal, **({"symbols": ["FPT"]} if vn_observed else {}))
    report = result.full_report()
    output = {
        "task": "P04_DELTA_SMOKE",
        "engine_version": gateway.version(),
        "bars": int(len(market)),
        "final_equity": float(report["final_equity"]),
        "num_trades": int(report["num_trades"]),
    }
    if qualification_binding is not None:
        output["qualification_binding"] = qualification_binding
    if vn_observed:
        output.update(execution_profile_id=receipt["execution_profile_id"],
            execution_profile_digest=receipt["execution_profile_digest"], source_observation=observation.model_dump(mode="json"))
    if native:
        output.update(execution_profile_id=native_row['profile_id'],execution_profile_digest=native_row['profile_digest'],
            native_execution=native_result_facts(route=native_row['descriptor']['execution_route'],result=result))
        if optimization_summary is not None:
            output['native_execution']['optimization']=optimization_summary
        from portal_api.services.research_window_execution import capture_native_windows
        output["window_execution_source"] = capture_native_windows(result=result, market=market,
            route=native_row["descriptor"]["execution_route"], symbol=symbol,
            source_windows=receipt["source_windows"], output_directory=receipt_dir)
    oos_start_utc_ms = receipt.get("oos_start_utc_ms")
    # Older P06 test receipts are intentionally still executable; P13 only
    # receives an evidence document when P10 supplied the immutable boundary.
    if isinstance(oos_start_utc_ms, int) and not isinstance(oos_start_utc_ms, bool) and oos_start_utc_ms >= 0:
        output["evidence_source"] = _p13_evidence_source(
            market=market,
            result=result,
            report=report,
            oos_start_utc_ms=oos_start_utc_ms,
            is_start_utc_ms=receipt.get("is_start_utc_ms"),
            run_id=receipt.get("run_id"),
            source_windows=receipt.get("source_windows"),
            engine_version=gateway.version(),
            execution_adapter_id='full03.delta-rsi.v1' if native else 'p04.delta-rsi.v1',
            native_execution=output.get('native_execution'),
        )
    _capture_fixed_replay_source(receipt=receipt, receipt_dir=receipt_dir, market=market, result=result, output=output)
    _capture_is_qualification_source(receipt=receipt, receipt_dir=receipt_dir, market=market, result=result, output=output)
    return output


def _load_imported_v2_entrypoint(tree: ast.Module, *, expected_entrypoint: str) -> tuple[Any, dict[str, Any]]:
    """Compile a bounded research.alpha-source.v2 module with scientific-only imports and zero IO authority."""
    import builtins as py_builtins

    from portal_api.services.research_alpha_analyzer import (
        ALLOWED_V2_IMPORT_ROOTS,
        MAX_AST_DEPTH,
        MAX_AST_NODES,
        _V2_FORBIDDEN_NAMES,
        _is_allowed_v2_import,
        _is_contract_assignment,
        _is_docstring,
        _is_literal_constant_stmt,
    )

    stack: list[tuple[ast.AST, int]] = [(tree, 1)]
    count = 0
    forbidden_v2_nodes = (
        ast.Global, ast.Nonlocal, ast.AsyncFunctionDef, ast.AsyncWith,
        ast.Await, ast.Yield, ast.YieldFrom, ast.Delete,
    )
    forbidden_names = _V2_FORBIDDEN_NAMES | {"memoryview"}
    while stack:
        node, depth = stack.pop()
        count += 1
        if count > MAX_AST_NODES or depth > MAX_AST_DEPTH:
            raise ValueError("E17 imported Alpha AST exceeds its bound")
        if isinstance(node, forbidden_v2_nodes):
            raise ValueError(f"E17 imported Alpha uses forbidden syntax: {type(node).__name__}")
        if isinstance(node, (ast.Import, ast.ImportFrom)) and not _is_allowed_v2_import(node):
            raise ValueError("E17 imported Alpha uses disallowed v2 import: Import")
        if isinstance(node, ast.Name) and (node.id.startswith("__") or node.id in forbidden_names):
            raise ValueError("E17 imported Alpha references a forbidden name")
        if isinstance(node, ast.Attribute) and node.attr.startswith("__"):
            raise ValueError("E17 imported Alpha uses forbidden syntax: Attribute")
        stack.extend((child, depth + 1) for child in ast.iter_child_nodes(node))

    contract: dict[str, Any] | None = None
    functions: list[ast.FunctionDef] = []
    for index, statement in enumerate(tree.body):
        if index == 0 and _is_docstring(statement):
            continue
        if isinstance(statement, ast.Assign) and _is_contract_assignment(statement):
            if contract is not None:
                raise ValueError("E17 imported Alpha contract may be assigned only once")
            try:
                parsed = ast.literal_eval(statement.value)
            except (ValueError, TypeError, MemoryError, RecursionError) as exc:
                raise ValueError("E17 imported Alpha contract is not literal") from exc
            if not isinstance(parsed, dict):
                raise ValueError("E17 imported Alpha contract is not literal")
            contract = parsed
            continue
        if isinstance(statement, ast.FunctionDef):
            functions.append(statement)
            continue
        if isinstance(statement, ast.ClassDef):
            continue
        if isinstance(statement, (ast.Import, ast.ImportFrom)) and _is_allowed_v2_import(statement):
            continue
        if _is_literal_constant_stmt(statement):
            continue
        raise ValueError("E17 imported Alpha v2 module contains disallowed top-level statements")

    if (
        contract is None
        or contract.get("schema_version") != "research.alpha-source.v2"
        or contract.get("entrypoint") != expected_entrypoint
        or sum(1 for fn in functions if fn.name == expected_entrypoint) != 1
    ):
        raise ValueError("E17 imported Alpha contract does not match the admitted source identity")
    warmup = contract.get("warmup_bars")
    required = contract.get("required_columns")
    if (
        isinstance(warmup, bool) or not isinstance(warmup, int) or not 0 <= warmup <= _IMPORTED_MAX_WARMUP_BARS
        or not isinstance(required, list) or not required
        or any(column not in {"open", "high", "low", "close", "volume"} for column in required)
    ):
        raise ValueError("E17 imported Alpha data contract exceeds the execution profile")

    def _safe_import(
        name: str,
        globals_dict: Mapping[str, Any] | None = None,
        locals_dict: Mapping[str, Any] | None = None,
        fromlist: tuple[str, ...] = (),
        level: int = 0,
    ) -> Any:
        root_pkg = name.split(".", 1)[0] if isinstance(name, str) else ""
        if level != 0 or root_pkg not in ALLOWED_V2_IMPORT_ROOTS:
            raise ImportError(f"Disallowed v2 import in confined child: {name!r}")
        return py_builtins.__import__(name, globals_dict, locals_dict, fromlist, level)

    safe_builtin_names = (
        "abs", "all", "any", "ArithmeticError", "bool", "classmethod", "dict", "enumerate", "Exception",
        "filter", "float", "frozenset", "hash", "int", "isinstance", "issubclass", "iter",
        "KeyError", "IndexError", "len", "list", "map", "max", "min", "next", "NotImplementedError",
        "object", "pow", "property", "range", "repr", "reversed", "round", "RuntimeError",
        "set", "slice", "sorted", "staticmethod", "str", "sum", "super", "tuple",
        "TypeError", "ValueError", "ZeroDivisionError", "zip",
    )
    safe_builtins: dict[str, Any] = {name: getattr(py_builtins, name) for name in safe_builtin_names}
    safe_builtins["__import__"] = _safe_import
    safe_builtins["__build_class__"] = py_builtins.__build_class__
    import sys as py_sys
    import types as py_types

    mod_name = "__imported_alpha_v2__"
    ephemeral_mod = py_types.ModuleType(mod_name)
    ephemeral_mod.__dict__.update({"__builtins__": safe_builtins, "__name__": mod_name})
    prev_mod = py_sys.modules.get(mod_name)
    py_sys.modules[mod_name] = ephemeral_mod
    try:
        # Temporarily register module in sys.modules so @dataclass + PEP 563 works cleanly.
        exec(compile(tree, "<imported-alpha-v2>", "exec"), ephemeral_mod.__dict__, ephemeral_mod.__dict__)  # noqa: S102
    finally:
        if prev_mod is None:
            py_sys.modules.pop(mod_name, None)
        else:
            py_sys.modules[mod_name] = prev_mod
    namespace = ephemeral_mod.__dict__
    entrypoint = namespace.get(expected_entrypoint)
    if not callable(entrypoint):
        raise ValueError("E17 imported Alpha entrypoint did not load")
    return entrypoint, contract


def _evaluate_imported_v2_signals(
    *,
    entrypoint: Any,
    contract: dict[str, Any],
    market: Any,
    parameters: Mapping[str, Any],
    seed: int | None,
) -> tuple[Any, Any]:
    """Evaluate a research.alpha-source.v2 entrypoint and return (signal_series, intent_frame_or_None)."""
    import inspect
    import numpy as np
    import pandas as pd

    required = list(contract["required_columns"])
    warmup = int(contract["warmup_bars"])
    frame_in = market[required].copy()
    params_copy = dict(parameters)

    sig_obj = None
    try:
        sig_obj = inspect.signature(entrypoint)
    except (TypeError, ValueError):
        sig_obj = None

    param_names = list(sig_obj.parameters.keys()) if sig_obj is not None else []
    if len(param_names) == 1 and param_names[0] == "context":
        # Support single-arg context-style v2 entrypoints too.
        signals: list[float] = []
        for idx, (timestamp, _row) in enumerate(market.iterrows()):
            if idx < warmup:
                signals.append(0.0)
                continue
            start = max(0, idx - warmup)
            ctx = {
                "schema_version": "research.imported-alpha-context.v1",
                "timestamp_utc_ms": _utc_ms(timestamp, label="imported bar"),
                "bar_index": idx,
                "history": {
                    col: tuple(float(v) for v in market[col].iloc[start : idx + 1].tolist())
                    for col in required
                },
                "parameters": dict(params_copy),
                "random_seed": seed,
            }
            out = entrypoint(ctx)
            if isinstance(out, Mapping) and "signal_notional" in out:
                val = float(out["signal_notional"])
            elif isinstance(out, (int, float)) and not isinstance(out, bool):
                val = float(out)
            else:
                raise ValueError("E17 imported v2 context Alpha returned an invalid output")
            if not math.isfinite(val) or abs(val) > 1e12:
                raise ValueError("E17 imported v2 Alpha returned a non-finite signal")
            signals.append(val)
        return pd.Series(signals, index=market.index, dtype="float64"), None

    try:
        raw_out = entrypoint(frame_in, params_copy)
    except TypeError:
        raw_out = entrypoint(frame_in)

    n = len(market)
    intent_frame = None
    if isinstance(raw_out, pd.DataFrame):
        aligned = raw_out.reindex(market.index)
        if "entry_signal" in aligned.columns:
            intent_frame = market.copy()
            entry_arr = pd.to_numeric(aligned["entry_signal"], errors="coerce").fillna(0.0).to_numpy(dtype=np.float64).copy()
            if warmup > 0:
                entry_arr[: min(warmup, n)] = 0.0
            intent_frame["entry_signal"] = entry_arr
            for col in ("stop_value", "take_profit_value", "trailing_value"):
                if col in aligned.columns:
                    arr = pd.to_numeric(aligned[col], errors="coerce").fillna(0.0).to_numpy(dtype=np.float64).copy()
                else:
                    arr = np.zeros(n, dtype=np.float64)
                if warmup > 0:
                    arr[: min(warmup, n)] = 0.0
                intent_frame[col] = np.maximum(0.0, arr)
            for col in ("exit_long", "exit_short"):
                if col in aligned.columns:
                    b_arr = aligned[col].fillna(False).astype(bool).to_numpy(dtype=bool).copy()
                else:
                    b_arr = np.zeros(n, dtype=bool)
                if warmup > 0:
                    b_arr[: min(warmup, n)] = False
                intent_frame[col] = b_arr

        if "pos_weight" in aligned.columns:
            vec = pd.to_numeric(aligned["pos_weight"], errors="coerce").fillna(0.0).to_numpy(dtype=np.float64).copy()
        elif "signal_notional" in aligned.columns:
            vec = pd.to_numeric(aligned["signal_notional"], errors="coerce").fillna(0.0).to_numpy(dtype=np.float64).copy()
        elif intent_frame is not None:
            # Derive causal stateful position from entry/exit/bracket columns for non-bracket routes.
            vec = np.zeros(n, dtype=np.float64)
            state = 0.0
            entry_px = 0.0
            sl_d = 0.0
            tp_d = 0.0
            c_arr = market["close"].to_numpy(dtype=np.float64)
            h_arr = market["high"].to_numpy(dtype=np.float64) if "high" in market.columns else c_arr
            l_arr = market["low"].to_numpy(dtype=np.float64) if "low" in market.columns else c_arr
            es_arr = intent_frame["entry_signal"].to_numpy(dtype=np.float64)
            sl_arr = intent_frame["stop_value"].to_numpy(dtype=np.float64)
            tp_arr = intent_frame["take_profit_value"].to_numpy(dtype=np.float64)
            xl_arr = intent_frame["exit_long"].to_numpy(dtype=bool)
            xs_arr = intent_frame["exit_short"].to_numpy(dtype=bool)
            for i in range(n):
                if state > 0.0 and (bool(xl_arr[i]) or (sl_d > 0.0 and l_arr[i] <= entry_px - sl_d) or (tp_d > 0.0 and h_arr[i] >= entry_px + tp_d)):
                    state = 0.0
                elif state < 0.0 and (bool(xs_arr[i]) or (sl_d > 0.0 and h_arr[i] >= entry_px + sl_d) or (tp_d > 0.0 and l_arr[i] <= entry_px - tp_d)):
                    state = 0.0
                if es_arr[i] > 0.0:
                    state = 1.0
                    entry_px = float(c_arr[i])
                    sl_d = float(sl_arr[i])
                    tp_d = float(tp_arr[i])
                elif es_arr[i] < 0.0:
                    state = -1.0
                    entry_px = float(c_arr[i])
                    sl_d = float(sl_arr[i])
                    tp_d = float(tp_arr[i])
                vec[i] = state
        elif "signal" in aligned.columns:
            vec = pd.to_numeric(aligned["signal"], errors="coerce").fillna(0.0).to_numpy(dtype=np.float64).copy()
        else:
            raise ValueError("E17 imported v2 Alpha DataFrame lacks pos_weight, signal_notional, entry_signal, or signal")
    elif isinstance(raw_out, pd.Series):
        vec = pd.to_numeric(raw_out.reindex(market.index), errors="coerce").fillna(0.0).to_numpy(dtype=np.float64).copy()
    elif hasattr(raw_out, "__len__") and len(raw_out) == n:
        vec = np.asarray(raw_out, dtype=np.float64).copy()
    else:
        raise ValueError("E17 imported v2 Alpha returned an unsupported signal container")

    if warmup > 0:
        vec[: min(warmup, n)] = 0.0
    if not bool(np.all(np.isfinite(vec))) or bool(np.any(np.abs(vec) > 1e12)):
        raise ValueError("E17 imported v2 Alpha returned non-finite or out-of-range signal values")
    return pd.Series(vec, index=market.index, dtype="float64"), intent_frame


def _load_imported_entrypoint(source_text: str, *, expected_entrypoint: str) -> tuple[Any, dict[str, Any]]:
    """Compile one structurally restricted function with no ambient authority."""

    try:
        tree = ast.parse(source_text, filename="<imported-alpha>", mode="exec")
    except SyntaxError as exc:
        raise ValueError("E17 imported Alpha source is not valid Python") from exc
    for statement in tree.body:
        if (
            isinstance(statement, ast.Assign)
            and len(statement.targets) == 1
            and isinstance(statement.targets[0], ast.Name)
            and statement.targets[0].id == "ALPHA_CONTRACT"
        ):
            try:
                maybe_contract = ast.literal_eval(statement.value)
            except (ValueError, TypeError, MemoryError, RecursionError):
                maybe_contract = None
            if isinstance(maybe_contract, dict) and maybe_contract.get("schema_version") == "research.alpha-source.v2":
                return _load_imported_v2_entrypoint(tree, expected_entrypoint=expected_entrypoint)
            break
    definitions = [node for node in tree.body if isinstance(node, (ast.FunctionDef, ast.ClassDef))]
    if any(isinstance(node, ast.ClassDef) for node in definitions) or len(definitions) > 1:
        from portal_api.services.research_alpha_definition import load_research_alpha_definition
        entrypoint, contract = load_research_alpha_definition(source_text, expected_entrypoint=expected_entrypoint)
        warmup, required = contract.get("warmup_bars"), contract.get("required_columns")
        if (
            type(warmup) is not int or not 0 <= warmup <= _IMPORTED_MAX_WARMUP_BARS
            or not isinstance(required, list) or not required
            or any(column not in {"open", "high", "low", "close", "volume"} for column in required)
        ):
            raise ValueError("E17 imported Alpha data contract exceeds the execution profile")
        return entrypoint, contract
    stack: list[tuple[ast.AST, int]] = [(tree, 1)]
    count = 0
    while stack:
        node, depth = stack.pop()
        count += 1
        if count > _IMPORTED_MAX_AST_NODES or depth > _IMPORTED_MAX_AST_DEPTH:
            raise ValueError("E17 imported Alpha AST exceeds its bound")
        if isinstance(node, _IMPORTED_FORBIDDEN_NODES):
            raise ValueError(f"E17 imported Alpha uses forbidden syntax: {type(node).__name__}")
        if isinstance(node, ast.Name) and (node.id.startswith("__") or node.id in {"open", "eval", "exec", "compile", "globals", "locals", "getattr", "setattr", "delattr", "vars", "dir", "input", "breakpoint", "memoryview"}):
            raise ValueError("E17 imported Alpha references a forbidden name")
        if isinstance(node, ast.Call):
            if not isinstance(node.func, ast.Name) or node.func.id not in _IMPORTED_SAFE_CALLS:
                raise ValueError("E17 imported Alpha may call only the bounded safe builtin set")
        stack.extend((child, depth + 1) for child in ast.iter_child_nodes(node))
    body = [node for node in tree.body if not (isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant) and isinstance(node.value.value, str))]
    if len(body) != 2:
        raise ValueError("E17 imported Alpha must contain one literal contract and one function")
    assignment = next((node for node in body if isinstance(node, ast.Assign)), None)
    function = next((node for node in body if isinstance(node, ast.FunctionDef)), None)
    if (
        assignment is None or len(assignment.targets) != 1 or not isinstance(assignment.targets[0], ast.Name)
        or assignment.targets[0].id != "ALPHA_CONTRACT" or function is None or function.name != expected_entrypoint
        or len(function.args.args) != 1 or function.args.defaults or function.args.vararg or function.args.kwarg
    ):
        raise ValueError("E17 imported Alpha definition does not match its immutable entrypoint")
    try:
        contract = ast.literal_eval(assignment.value)
    except (ValueError, TypeError, MemoryError, RecursionError) as exc:
        raise ValueError("E17 imported Alpha contract is not literal") from exc
    if not isinstance(contract, dict) or contract.get("schema_version") not in {"research.alpha-source.v1", "research.alpha-source.v2"} or contract.get("entrypoint") != expected_entrypoint:
        raise ValueError("E17 imported Alpha contract does not match the admitted source identity")
    warmup = contract.get("warmup_bars")
    required = contract.get("required_columns")
    if (
        isinstance(warmup, bool) or not isinstance(warmup, int) or not 0 <= warmup <= _IMPORTED_MAX_WARMUP_BARS
        or not isinstance(required, list) or not required
        or any(column not in {"open", "high", "low", "close", "volume"} for column in required)
    ):
        raise ValueError("E17 imported Alpha data contract exceeds the execution profile")
    safe_builtins = {name: getattr(__builtins__, name) for name in _IMPORTED_SAFE_CALLS} if not isinstance(__builtins__, dict) else {
        name: __builtins__[name] for name in _IMPORTED_SAFE_CALLS
    }
    namespace: dict[str, Any] = {"__builtins__": safe_builtins}
    module = ast.fix_missing_locations(ast.Module(body=[assignment, function], type_ignores=[]))
    exec(compile(module, "<imported-alpha>", "exec"), namespace, namespace)  # noqa: S102
    entrypoint = namespace.get(expected_entrypoint)
    if not callable(entrypoint):
        raise ValueError("E17 imported Alpha entrypoint did not load")
    return entrypoint, contract


_MAX_PUBLISHED_REJECT_CODES = 8


def _execution_refusals(result) -> dict[str, Any]:
    """S12-A3 W2B (F10b, A3 §7.4): the engine's own order refusals over the child tape.

    Read verbatim from ``result.diagnostics`` (per bar: ``rejected_orders``,
    ``reject_code``, ``turnover``) and only counted here. A refused target is
    retried by the engine on every later bar, so ``rejected_orders`` counts
    refused attempts, not distinct intents; ``filled_bars`` counts bars where
    the engine executed a change. Code names are the engine's own constants.
    Nothing is inferred from equity and the engine call is not changed.
    """

    from quantbt.core import vectorized as engine_codes

    absent = {
        "schema_version": "research.p13.execution-refusals.v1", "state": "NOT_PUBLISHED",
        "reason_code": "ENGINE_DID_NOT_PUBLISH_ORDER_DIAGNOSTICS", "scope": "FULL_CHILD_TAPE",
        "source_locator": "quantbt.result.diagnostics", "rejected_orders": None, "rejected_bars": None,
        "filled_bars": None, "reject_codes": [],
    }
    diagnostics = getattr(result, "diagnostics", None)
    if diagnostics is None or any(column not in diagnostics for column in ("rejected_orders", "reject_code", "turnover")):
        return absent
    rejected = diagnostics["rejected_orders"].to_numpy()
    turnover = diagnostics["turnover"].to_numpy(dtype="float64")
    codes = sorted({int(code) for code in diagnostics["reject_code"].to_numpy() if int(code) != 0})
    names = {value: name for name, value in vars(engine_codes).items()
             if name.startswith("REJECT_") and isinstance(value, int) and value != 0}
    return {
        **absent, "state": "PUBLISHED", "reason_code": None,
        "rejected_orders": str(int(rejected.sum())),
        "rejected_bars": str(int((rejected > 0).sum())),
        "filled_bars": str(int((turnover > 0).sum())),
        "reject_codes": [{"code": code, "name": names.get(code)} for code in codes[:_MAX_PUBLISHED_REJECT_CODES]],
    }


def _evaluate_imported_strategy(
    *,
    entrypoint: Any,
    contract: Mapping[str, Any],
    market: Any,
    parameters: Mapping[str, Any],
    seed: Any,
    required: Sequence[str],
    warmup: int,
) -> tuple[Any, Any]:
    """Evaluate a v1 or v2 imported entrypoint under confined past-only rules."""
    import pandas as pd

    if contract.get("schema_version") == "research.alpha-source.v2":
        return _evaluate_imported_v2_signals(
            entrypoint=entrypoint,
            contract=dict(contract),
            market=market,
            parameters=parameters,
            seed=seed if isinstance(seed, int) and not isinstance(seed, bool) else None,
        )
    signals: list[float] = []
    for index, (timestamp, _row) in enumerate(market.iterrows()):
        if index < warmup:
            signals.append(0.0)
            continue
        start = max(0, index - warmup)
        context = {
            "schema_version": "research.imported-alpha-context.v1",
            "timestamp_utc_ms": _utc_ms(timestamp, label="imported bar"),
            "bar_index": index,
            "history": {
                column: tuple(float(value) for value in market[column].iloc[start : index + 1].tolist())
                for column in required
            },
            "parameters": dict(parameters),
            "random_seed": seed,
        }
        output = entrypoint(context)
        if (
            not isinstance(output, dict)
            or output.get("schema_version") != "research.imported-signal-notional-output.v1"
            or set(output) != {"schema_version", "signal_notional"}
        ):
            raise ValueError("E17 imported Alpha returned an invalid output contract")
        value = output.get("signal_notional")
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(float(value)) or abs(float(value)) > 1e12:
            raise ValueError("E17 imported Alpha returned an invalid signal notional")
        signals.append(float(value))
    return pd.Series(signals, index=market.index, dtype="float64"), None


def _synthesize_intent_frame(market: Any, signal: Any) -> Any:
    """Derive a causal bracket intent frame when a signal-only strategy runs on intrabar_bracket."""
    import numpy as np
    import pandas as pd

    sig_vals = pd.to_numeric(signal, errors="coerce").fillna(0.0).to_numpy(dtype=np.float64)
    prev = np.empty_like(sig_vals)
    prev[0] = 0.0
    if len(sig_vals) > 1:
        prev[1:] = sig_vals[:-1]
    entry_signal = np.where((sig_vals > 0.0) & (prev <= 0.0), 1.0, np.where((sig_vals < 0.0) & (prev >= 0.0), -1.0, 0.0))
    exit_long = (prev > 0.0) & (sig_vals <= 0.0)
    exit_short = (prev < 0.0) & (sig_vals >= 0.0)
    return pd.DataFrame(
        {
            "entry_signal": entry_signal,
            "stop_value": np.full(len(market), 0.015, dtype=np.float64),
            "take_profit_value": np.full(len(market), 0.03, dtype=np.float64),
            "trailing_value": np.zeros(len(market), dtype=np.float64),
            "exit_long": exit_long,
            "exit_short": exit_short,
        },
        index=market.index,
    )


_PORTFOLIO_SIZING_MAP: dict[str, str] = {
    "signal": "signal",
    "signal_notional": "signal_notional",
    "notional": "notional",
    "unit": "unit",
    "target_units": "unit",
    "target_weight": "target_weight",
    "target_notional": "target_notional",
    "fixed_notional": "fixed_notional",
    "net_exposure": "net_exposure",
    "gross_exposure": "gross_exposure",
    "%_equity": "%_equity",
    "equal_weight": "target_weight",
    "risk_parity": "target_weight",
    "vol_target": "target_weight",
    "kelly_fraction": "target_weight",
    "atr_risk": "target_weight",
    "min_variance": "target_weight",
    "score_weighted": "target_weight",
    "dca_ladder": "signal_notional",
}


def _compute_multi_symbol_attribution(
    closes_by_symbol: Mapping[str, Any],
    positions_df: Any,
) -> dict[str, Any]:
    """Compute causal per-symbol performance and correlation attribution across portfolio legs."""
    import numpy as np
    from portal_api.adapters.quantbt_130_runner import _pearson_corr, _round4, _spearman_corr

    symbols = list(closes_by_symbol.keys())
    sym_rets: dict[str, list[float]] = {}
    rows: list[dict[str, Any]] = []
    for sym in symbols:
        c = closes_by_symbol[sym].astype(float)
        raw_ret = c.pct_change().fillna(0.0).to_numpy(dtype=np.float64)
        pos_s = positions_df[sym].shift(1).fillna(0.0).to_numpy(dtype=np.float64)
        strat_ret = np.clip(pos_s * raw_ret, -0.95, 5.0)
        rets_list = [float(x) if math.isfinite(x) else 0.0 for x in strat_ret]
        sym_rets[sym] = rets_list
        n = len(rets_list)
        mean_r = sum(rets_list) / n if n else 0.0
        var_r = sum((r - mean_r) ** 2 for r in rets_list) / n if n > 1 else 0.0
        std_r = math.sqrt(var_r)
        sharpe = (mean_r / std_r) * math.sqrt(8760.0) if std_r > 1e-12 else 0.0
        eq = 1.0
        for r in rets_list:
            eq *= 1.0 + r
        rows.append({
            "symbol": sym,
            "bars": n,
            "total_return_pct": _round4((eq - 1.0) * 100.0),
            "mean_bar_return_pct": _round4(mean_r * 100.0),
            "sharpe": _round4(sharpe),
            "active_bar_pct": _round4((float(np.sum(np.abs(pos_s) > 1e-12)) / max(1, n)) * 100.0),
        })

    pearson_matrix: list[list[float]] = []
    spearman_matrix: list[list[float]] = []
    off_diag_spearman: list[float] = []
    for i, s1 in enumerate(symbols):
        p_row: list[float] = []
        s_row: list[float] = []
        for j, s2 in enumerate(symbols):
            pr = _round4(_pearson_corr(sym_rets[s1], sym_rets[s2]))
            sr = _round4(_spearman_corr(sym_rets[s1], sym_rets[s2]))
            p_row.append(pr)
            s_row.append(sr)
            if j > i:
                off_diag_spearman.append(sr)
        pearson_matrix.append(p_row)
        spearman_matrix.append(s_row)

    avg_pairwise = sum(off_diag_spearman) / len(off_diag_spearman) if off_diag_spearman else 0.0
    m = max(1, len(symbols))
    effective_n = float(m) / (1.0 + (m - 1) * max(0.0, avg_pairwise))
    return {
        "symbols": rows,
        "pearson_matrix": pearson_matrix,
        "spearman_matrix": spearman_matrix,
        "avg_pairwise_spearman": _round4(avg_pairwise),
        "effective_n": _round4(effective_n),
    }


def _execute_q130_route(
    qbt: Any,
    *,
    execution_route: str,
    market: Any,
    signal: Any,
    intent_frame: Any,
    account_config: Any,
    route_params: Mapping[str, Any],
    symbol: str,
    signals_by_symbol: Mapping[str, Any] | None = None,
    markets_by_symbol: Mapping[str, Any] | None = None,
    attribution_out: dict[str, Any] | None = None,
) -> Any:
    """Execute one QuantBT 1.3.0 route cleanly inside the confined child."""
    import numpy as np
    import pandas as pd

    if account_config.margin_mode != "CROSS" or account_config.oms_mode != "NETTING":
        raise ValueError("QuantBT 1.3.0 linear routes support CROSS margin and NETTING only")

    if execution_route == "signal_notional":
        endpoint = qbt.QuantBTEndpoint.signal_notional(**account_config.to_endpoint_kwargs(qbt, execution_route="signal_notional"))
        return endpoint.backtest(data=market, signal=signal)

    if execution_route == "pct_equity":
        endpoint = qbt.QuantBTEndpoint.pct_equity(**account_config.to_endpoint_kwargs(qbt, execution_route="pct_equity"))
        return endpoint.backtest(data=market, signal=signal)

    if execution_route == "intrabar_bracket":
        intrabar_cfg = route_params.get("intrabar")
        cfg = intrabar_cfg if isinstance(intrabar_cfg, Mapping) else {}
        same_bar = str(cfg.get("same_bar_policy") or "conservative")
        path = "OLHC" if same_bar in {"tp_first", "target_first", "olhc_path"} else "OHLC"
        level_mode_str = str(cfg.get("level_mode") or "percent_distance")
        if level_mode_str == "absolute_price":
            level_mode = qbt.IntrabarLevelMode.ABSOLUTE_PRICE
        elif level_mode_str == "price_distance":
            level_mode = qbt.IntrabarLevelMode.PRICE_DISTANCE
        else:
            level_mode = qbt.IntrabarLevelMode.PERCENT_DISTANCE
        try:
            tick_size = float(cfg.get("tick_size") or 0.01)
        except (TypeError, ValueError):
            tick_size = 0.01
        if not math.isfinite(tick_size) or tick_size <= 0.0:
            tick_size = 0.01

        src_intent = intent_frame if intent_frame is not None else _synthesize_intent_frame(market, signal)
        base_cols = [col for col in ("open", "high", "low", "close", "volume") if col in market.columns]
        intent_df = market[base_cols].copy()
        for col in ("entry_signal", "stop_value", "take_profit_value", "trailing_value", "entry_size"):
            if col in src_intent.columns:
                intent_df[col] = pd.to_numeric(src_intent[col], errors="coerce").fillna(0.0).to_numpy(dtype=np.float64)
            elif col != "entry_size":
                intent_df[col] = np.zeros(len(market), dtype=np.float64)
        for col in ("exit_long", "exit_short"):
            if col in src_intent.columns:
                intent_df[col] = src_intent[col].fillna(False).to_numpy(dtype=bool)
            else:
                intent_df[col] = np.zeros(len(market), dtype=bool)
        if level_mode == qbt.IntrabarLevelMode.PERCENT_DISTANCE:
            closes = intent_df["close"].to_numpy(dtype=np.float64)
            for col, cap in (("stop_value", 0.5), ("take_profit_value", 0.75), ("trailing_value", 0.5)):
                vals = intent_df[col].to_numpy(dtype=np.float64)
                pos = vals[vals > 0.0]
                if len(pos) > 0 and float(np.median(pos)) > 0.5:
                    converted = np.divide(vals, closes, out=np.zeros_like(vals), where=closes > 1e-12)
                    intent_df[col] = np.clip(converted, 0.0, cap)

        endpoint = qbt.QuantBTEndpoint.intrabar_bracket_chronological(
            path=path,
            backend="rust",
            close_on_last_bar=True,
            report_level="audit",
            level_mode=level_mode,
            intrabar_sizing_mode=qbt.IntrabarSizingMode.FIXED_NOTIONAL,
            initial_capital=float(account_config.initial_capital_usd),
            leverage=float(account_config.leverage),
            maintenance_ratio=float(account_config.maintenance_margin_ratio),
            alloc_per_trade=float(account_config.initial_capital_usd) * (float(account_config.nav_pct) / 100.0),
            fee_rate=float(account_config.taker_fee_bps) / 10_000.0,
            slippage_bps=float(account_config.slippage_bps),
            use_funding=False,
            contract_size=1.0,
            tick_size=tick_size,
            qty_step=0.001,
            min_qty=0.001,
            min_notional=5.0,
            source_timezone="UTC",
            bar_timestamp_semantics="open",
        )
        intent_cols = {k: k for k in ("stop_value", "take_profit_value", "trailing_value", "exit_long", "exit_short")}
        if "entry_size" in intent_df.columns and bool(np.any(intent_df["entry_size"].to_numpy(dtype=np.float64) > 0.0)):
            intent_cols["entry_size"] = "entry_size"
        return endpoint.backtest(
            data=intent_df,
            signal_col="entry_signal",
            symbols=[symbol],
            intent_cols=intent_cols,
        )

    if execution_route == "dca_ladder":
        dca_cfg = route_params.get("dca")
        cfg = dca_cfg if isinstance(dca_cfg, Mapping) else {}
        base_notional = float(cfg.get("base_order_usd") or 1000.0)
        safety_orders = int(cfg.get("safety_orders") if cfg.get("safety_orders") is not None else 3)
        step_scale = float(cfg.get("step_scale") or 1.5)
        endpoint = qbt.QuantBTEndpoint.dca_ladder(
            initial_capital=float(account_config.initial_capital_usd),
            leverage=float(account_config.leverage),
            fee=float(account_config.taker_fee_bps) / 10_000.0,
            slippage=float(account_config.slippage_bps) / 10_000.0,
            dca_kwargs={
                "dca_base_notional": base_notional,
                "dca_max_safety_orders": safety_orders,
                "dca_step_scale": step_scale,
            },
        )
        return endpoint.backtest(data=market, signal=signal)

    if execution_route == "fill_replay":
        alloc_usd = float(account_config.initial_capital_usd) * (float(account_config.nav_pct) / 100.0)
        taker_fee = float(account_config.taker_fee_bps) / 10_000.0
        slip_frac = float(account_config.slippage_bps) / 10_000.0
        sig_arr = pd.to_numeric(signal, errors="coerce").fillna(0.0).to_numpy(dtype=np.float64)
        closes = market["close"].to_numpy(dtype=np.float64)
        rows: list[dict[str, Any]] = []
        prev = 0.0
        seq = 0
        for idx in range(len(sig_arr)):
            target = float(sig_arr[idx])
            delta = target - prev
            if abs(delta) > 1e-12:
                px = float(closes[idx])
                if px > 0.0 and math.isfinite(px):
                    fill_px = px * (1.0 + slip_frac) if delta > 0.0 else px * (1.0 - slip_frac)
                    signed_qty = (delta * alloc_usd) / fill_px
                    fee = abs(signed_qty * fill_px) * taker_fee
                    rows.append({
                        "bar_index": idx,
                        "sequence": seq,
                        "event_id": seq + 1,
                        "symbol": symbol,
                        "signed_qty": signed_qty,
                        "price": fill_px,
                        "fee": fee,
                    })
                    seq += 1
                    prev = target
        if rows:
            fill_df = pd.DataFrame(rows)
        else:
            fill_df = pd.DataFrame({
                "bar_index": pd.Series([], dtype="int64"),
                "sequence": pd.Series([], dtype="int64"),
                "event_id": pd.Series([], dtype="int64"),
                "symbol": pd.Series([], dtype="object"),
                "signed_qty": pd.Series([], dtype="float64"),
                "price": pd.Series([], dtype="float64"),
                "fee": pd.Series([], dtype="float64"),
            })
        ftape = qbt.FillReplayTapeV2.from_frame(fill_df, symbols=[symbol], contract_sizes=[1.0], fee_rate=taker_fee)
        endpoint = qbt.QuantBTEndpoint.fill_replay(
            accounting_backend="rust_v2",
            initial_capital=float(account_config.initial_capital_usd),
            leverage=float(account_config.leverage),
            maintenance_ratio=float(account_config.maintenance_margin_ratio),
            report_level="audit",
            invariant_checks=True,
        )
        return endpoint.backtest(data=market, fill_replay=ftape, symbols=[symbol])

    if execution_route == "portfolio":
        port_cfg = route_params.get("portfolio")
        cfg = port_cfg if isinstance(port_cfg, Mapping) else {}
        port_mode = str(cfg.get("mode") or "longshort")
        if port_mode not in {"longshort", "market_neutral", "directional", "equal_weight", "risk_parity", "beta_neutral"}:
            raise ValueError(f"unsupported portfolio mode: {port_mode!r}")
        raw_sizing = str(cfg.get("sizing") or "signal_notional")
        hedge_type = _PORTFOLIO_SIZING_MAP.get(raw_sizing, "signal_notional")
        # For linear signal scaling, target_weight / signal_notional produce clear non-zero equity attribution.
        if hedge_type in {"%_equity", "gross_exposure", "net_exposure"}:
            hedge_type = "target_weight"

        all_markets = {symbol: market}
        if markets_by_symbol:
            for s, df_s in markets_by_symbol.items():
                if s not in all_markets:
                    all_markets[s] = df_s
        all_signals = {symbol: signal}
        if signals_by_symbol:
            for s, sig_s in signals_by_symbol.items():
                if s not in all_signals:
                    all_signals[s] = sig_s
        eval_syms = list(all_markets.keys())
        closes_df = pd.DataFrame({s: all_markets[s]["close"] for s in eval_syms}).dropna()
        if len(closes_df) < 2:
            # Fall back cleanly to primary symbol if sibling date overlap is empty.
            eval_syms = [symbol]
            closes_df = pd.DataFrame({symbol: market["close"]}).dropna()
        idx = closes_df.index
        nav_scale = float(account_config.nav_pct) / 100.0
        per_leg_scale = nav_scale / float(max(1, len(eval_syms)))
        pos_cols = {
            s: pd.to_numeric(all_signals.get(s, signal), errors="coerce").reindex(idx).fillna(0.0) * per_leg_scale
            for s in eval_syms
        }
        positions_df = pd.DataFrame(pos_cols, index=idx)
        closes_map = {s: closes_df[s] for s in eval_syms}
        highs_map = {s: pd.to_numeric(all_markets[s]["high"], errors="coerce").reindex(idx).ffill().bfill() for s in eval_syms}
        lows_map = {s: pd.to_numeric(all_markets[s]["low"], errors="coerce").reindex(idx).ffill().bfill() for s in eval_syms}

        acc = qbt.AccountConfig(
            initial_capital=float(account_config.initial_capital_usd),
            leverage=float(account_config.leverage),
            maintenance_ratio=float(account_config.maintenance_margin_ratio),
            margin_mode=qbt.MarginMode.CROSS,
            oms_mode=qbt.OmsMode.NETTING,
        )
        alloc_usd = float(account_config.initial_capital_usd) * nav_scale
        endpoint = qbt.QuantBTEndpoint.portfolio(
            portfolio_mode=port_mode,
            account=acc,
            alloc_per_trade=alloc_usd,
            hedge_type=hedge_type,
            fee=float(account_config.taker_fee_bps) / 10_000.0,
            execution=qbt.ExecutionConfig(slippage_bps=float(account_config.slippage_bps)),
        )
        if attribution_out is not None:
            attribution_out["evaluated_symbols"] = list(eval_syms)
            attribution_out["portfolio_mode"] = port_mode
            attribution_out["portfolio_sizing"] = hedge_type
            attribution_out["portfolio_attribution"] = _compute_multi_symbol_attribution(closes_map, positions_df)
        return endpoint.backtest(
            symbols=eval_syms,
            closes=closes_map,
            highs=highs_map,
            lows=lows_map,
            positions=positions_df,
        )

    if execution_route == "basket":
        b_cfg = route_params.get("basket")
        cfg = b_cfg if isinstance(b_cfg, Mapping) else {}
        all_markets = {symbol: market}
        if markets_by_symbol:
            for s, df_s in markets_by_symbol.items():
                if s not in all_markets:
                    all_markets[s] = df_s
        eval_syms = list(all_markets.keys())
        common_idx = market.index
        for s in eval_syms[1:]:
            common_idx = common_idx.intersection(all_markets[s].index)
        if len(common_idx) < 2:
            eval_syms = [symbol]
            common_idx = market.index
        aligned_data = {s: all_markets[s].reindex(common_idx).ffill().bfill() for s in eval_syms}
        sig_aligned = pd.to_numeric(signal, errors="coerce").reindex(common_idx).fillna(0.0)
        alloc_usd = float(cfg.get("gross_notional") or (float(account_config.initial_capital_usd) * (float(account_config.nav_pct) / 100.0)))
        weight = 1.0 / float(max(1, len(eval_syms)))
        bspec = qbt.BasketSpec(
            basket_id="portal_q130_basket",
            legs=tuple(qbt.BasketLegSpec(symbol=s, ratio=weight) for s in eval_syms),
            gross_notional=alloc_usd,
            freeze_hedge=bool(cfg.get("freeze_hedge", True)),
        )
        acc = qbt.AccountConfig(
            initial_capital=float(account_config.initial_capital_usd),
            leverage=float(account_config.leverage),
            maintenance_ratio=float(account_config.maintenance_margin_ratio),
            margin_mode=qbt.MarginMode.CROSS,
            oms_mode=qbt.OmsMode.NETTING,
        )
        endpoint = qbt.QuantBTEndpoint.basket(
            basket=bspec,
            account=acc,
            fee=float(account_config.taker_fee_bps) / 10_000.0,
            execution=qbt.ExecutionConfig(slippage_bps=float(account_config.slippage_bps)),
        )
        if attribution_out is not None:
            attribution_out["evaluated_symbols"] = list(eval_syms)
            attribution_out["portfolio_mode"] = "basket"
            attribution_out["portfolio_sizing"] = "gross_notional"
        return endpoint.backtest(data=aligned_data, signal=sig_aligned)

    if execution_route == "arbitrage":
        a_cfg = route_params.get("arbitrage")
        cfg = a_cfg if isinstance(a_cfg, Mapping) else {}
        all_markets = {symbol: market}
        if markets_by_symbol:
            for s, df_s in markets_by_symbol.items():
                if s not in all_markets:
                    all_markets[s] = df_s
        eval_syms = list(all_markets.keys())
        if len(eval_syms) < 2:
            raise ValueError("Arbitrage route requires at least 2 loaded symbols in extra_market_paths/q130_symbols")
        s1, s2 = eval_syms[0], eval_syms[1]
        common_idx = all_markets[s1].index.intersection(all_markets[s2].index)
        if len(common_idx) < 2:
            raise ValueError("Arbitrage symbol pair lacks overlapping bar timestamps")
        df1 = all_markets[s1].reindex(common_idx).ffill().bfill()
        df2 = all_markets[s2].reindex(common_idx).ffill().bfill()
        sig_aligned = pd.to_numeric(signal, errors="coerce").reindex(common_idx).fillna(0.0)
        alloc_usd = float(cfg.get("notional") or (float(account_config.initial_capital_usd) * (float(account_config.nav_pct) / 100.0)))
        hedge_kind = str(cfg.get("hedge_policy") or "notional_neutral").lower()
        hedge_map = {
            "notional_neutral": qbt.HedgePolicyKind.NOTIONAL_NEUTRAL,
            "base_qty_equal": qbt.HedgePolicyKind.BASE_QTY_EQUAL,
            "delta_neutral": qbt.HedgePolicyKind.DELTA_NEUTRAL,
            "beta_neutral": qbt.HedgePolicyKind.BETA_NEUTRAL,
        }
        aspec = qbt.StatArbPairSpec(
            arb_id="portal_q130_stat_arb",
            legs=(
                qbt.ArbitrageLeg(symbol=s1, ratio=1.0, role="long"),
                qbt.ArbitrageLeg(symbol=s2, ratio=-1.0, role="short"),
            ),
            hedge_policy=qbt.HedgePolicy(kind=hedge_map.get(hedge_kind, qbt.HedgePolicyKind.NOTIONAL_NEUTRAL)),
            sizing_policy=qbt.SizingPolicy(kind=qbt.SizingPolicyKind.TARGET_GROSS_NOTIONAL, notional=alloc_usd),
        )
        acc = qbt.AccountConfig(
            initial_capital=float(account_config.initial_capital_usd),
            leverage=float(account_config.leverage),
            maintenance_ratio=float(account_config.maintenance_margin_ratio),
            margin_mode=qbt.MarginMode.CROSS,
            oms_mode=qbt.OmsMode.NETTING,
        )
        endpoint = qbt.QuantBTEndpoint.arbitrage(
            arb_type="stat_arb_pair",
            spec=aspec,
            account=acc,
            fee=float(account_config.taker_fee_bps) / 10_000.0,
            execution=qbt.ExecutionConfig(slippage_bps=float(account_config.slippage_bps)),
        )
        if attribution_out is not None:
            attribution_out["evaluated_symbols"] = [s1, s2]
            attribution_out["portfolio_mode"] = f"stat_arb_pair:{hedge_kind}"
            attribution_out["portfolio_sizing"] = "target_gross_notional"
        return endpoint.backtest(data={s1: df1, s2: df2}, signal=sig_aligned)

    raise ValueError(f"unsupported QuantBT 1.3.0 imported route: {execution_route!r}")


def _sample_mode5_candidates(
    contract: Mapping[str, Any],
    base_parameters: Mapping[str, Any],
    overrides: Sequence[Mapping[str, Any]],
    *,
    trials: int,
    seed: Any,
) -> list[dict[str, Any]]:
    """Build deterministic bounded Mode 5 parameter candidates within the declared contract space."""
    import random

    base = dict(base_parameters)
    cap = 8 if contract.get("schema_version") == "research.alpha-source.v1" else 32
    max_candidates = max(1, min(int(trials), cap))
    if max_candidates == 1:
        return [base]

    space = contract.get("parameter_space")
    if not isinstance(space, Mapping):
        return [base]
    override_map = {str(item["name"]): item for item in overrides if isinstance(item, Mapping) and "name" in item}

    variable_choices: dict[str, list[Any]] = {}
    for name, raw_spec in sorted(space.items()):
        if not isinstance(raw_spec, Mapping):
            continue
        kind = raw_spec.get("kind")
        ov = override_map.get(name)
        if ov and ov.get("kind") == "pin":
            continue
        if kind == "categorical" and isinstance(raw_spec.get("values"), list) and len(raw_spec["values"]) > 1:
            variable_choices[name] = list(raw_spec["values"])
        elif kind in {"int_range", "float_range"}:
            low = float(raw_spec["low"])
            high = float(raw_spec["high"])
            step = float(raw_spec["step"])
            if ov and ov.get("kind") == "sweep":
                low = max(low, float(ov["low"]))
                high = min(high, float(ov["high"]))
            if step <= 0.0 or low >= high:
                continue
            anchor = float(raw_spec["low"])
            k_low = max(0, round((low - anchor) / step))
            k_high = max(k_low, round((high - anchor) / step))
            count = k_high - k_low + 1
            if count <= 1:
                continue
            indices = [k_low + i for i in range(count)] if count <= 64 else [k_low + round(i * (count - 1) / 63) for i in range(64)]
            vals: list[Any] = []
            for k in indices:
                val = round(anchor + k * step) if kind == "int_range" else round(anchor + k * step, 8)
                if val not in vals:
                    vals.append(val)
            if len(vals) > 1:
                variable_choices[name] = vals

    if not variable_choices:
        return [base]

    rng = random.Random(int(seed) if isinstance(seed, int) and not isinstance(seed, bool) else 42)
    candidates = [base]
    seen = {tuple(sorted((k, repr(v)) for k, v in base.items()))}
    for _ in range(max_candidates * 8):
        if len(candidates) >= max_candidates:
            break
        cand = dict(base)
        for name, choices in variable_choices.items():
            cand[name] = rng.choice(choices)
        key = tuple(sorted((k, repr(v)) for k, v in cand.items()))
        if key not in seen:
            seen.add(key)
            candidates.append(cand)
    return candidates


def _score_mode5_candidate(result: Any, *, selector: str) -> float:
    """Deterministic Mode 5 risk-aware candidate ranking from real QuantBT results."""
    import numpy as np

    report = result.full_report()
    sharpe = float(report.get("sharpe") or 0.0)
    if not math.isfinite(sharpe):
        sharpe = 0.0
    total_ret = float(report.get("total_return_pct") or 0.0) / 100.0
    if not math.isfinite(total_ret):
        total_ret = 0.0
    max_dd = abs(float(report.get("max_drawdown_pct") or 0.0)) / 100.0
    if not math.isfinite(max_dd):
        max_dd = 1.0
    num_trades = int(report.get("num_trades") or 0)
    rets = result.returns.to_numpy(dtype=np.float64)
    rets = rets[np.isfinite(rets)]
    if len(rets) > 0:
        q05 = float(np.quantile(rets, 0.05))
        tail = rets[rets <= q05]
        cvar_95 = abs(float(np.mean(tail))) if len(tail) > 0 else 0.0
        vol = float(np.std(rets))
    else:
        cvar_95 = 0.0
        vol = 0.0

    if selector == "full_dro_cvar":
        return sharpe - 1.5 * cvar_95 * 10.0 - 2.0 * max_dd
    if selector == "full_sam_basin":
        return sharpe * max(0.0, 1.0 - max_dd) - 5.0 * vol
    if selector == "full_alpha_adaptive_invariant":
        trade_factor = min(1.0, math.sqrt(max(0, num_trades) / 30.0))
        return sharpe * trade_factor - 2.0 * max_dd
    # full_pareto_chebyshev
    return min(sharpe / 2.0, total_ret * 4.0, 1.0 - max_dd * 4.0) + 0.1 * sharpe


def _run_p17_imported_signal_notional(receipt: dict[str, Any], *, receipt_dir: Path | None = None) -> dict[str, Any]:
    """Execute one exact P07 source against past-only bounded bar contexts and optional Q130 route/mode."""

    import importlib
    import pandas as pd

    from portal_api.adapters.quantbt import QuantBTGateway
    from portal_api.adapters.quantbt_130_runner import AccountMarginConfig
    from portal_api.domain.research_imported_alpha_profile import (
        IMPORTED_ALPHA_ADAPTER_CONTRACT_DIGEST,
        IMPORTED_ALPHA_ADAPTER_ID,
        IMPORTED_ALPHA_MAX_SIGNAL_POINTS,
        IMPORTED_ALPHA_MAX_SOURCE_BYTES,
        IMPORTED_ALPHA_PROFILE_DIGEST,
        IMPORTED_ALPHA_PROFILE_ID,
    )

    if (
        receipt.get("execution_adapter_id") != IMPORTED_ALPHA_ADAPTER_ID
        or receipt.get("adapter_contract_digest") != IMPORTED_ALPHA_ADAPTER_CONTRACT_DIGEST
        or receipt.get("execution_profile_id") != IMPORTED_ALPHA_PROFILE_ID
        or receipt.get("execution_profile_digest") != IMPORTED_ALPHA_PROFILE_DIGEST
    ):
        raise ValueError("E17 child receipt does not name the installed profile")
    market_path = _safe_path(str(receipt["market_path"]), label="market_path")
    source_path = _safe_imported_source_path(str(receipt["source_path"]))
    source_bytes = source_path.read_bytes()
    source_digest = receipt.get("source_digest")
    if (
        not isinstance(source_digest, str) or len(source_digest) != 64
        or not 1 <= len(source_bytes) <= IMPORTED_ALPHA_MAX_SOURCE_BYTES
        or hashlib.sha256(source_bytes).hexdigest() != source_digest
    ):
        raise ValueError("E17 imported source bytes do not match the immutable digest")
    try:
        source_text = source_bytes.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise ValueError("E17 imported source is not UTF-8") from exc
    entrypoint_name = receipt.get("entrypoint")
    if not isinstance(entrypoint_name, str):
        raise ValueError("E17 imported source has no entrypoint")
    entrypoint, contract = _load_imported_entrypoint(source_text, expected_entrypoint=entrypoint_name)
    parameters = receipt.get("parameters")
    if not isinstance(parameters, dict) or len(parameters) > 64:
        raise ValueError("E17 imported parameters are invalid")
    market = pd.read_parquet(market_path)
    if not 2 <= len(market) <= IMPORTED_ALPHA_MAX_SIGNAL_POINTS:
        raise ValueError("E17 market input exceeds the signal profile bound")
    required = list(contract["required_columns"])
    if any(column not in market.columns for column in required):
        raise ValueError("E17 market input omits a declared required column")
    warmup = int(contract["warmup_bars"])
    seed = receipt.get("random_seed")
    q130_account = receipt.get("q130_account")
    q130_exec = receipt.get("q130_execution")

    if q130_exec is not None and not isinstance(q130_exec, dict):
        raise ValueError("E17 q130 execution configuration is invalid")
    if q130_account is not None and not isinstance(q130_account, dict):
        raise ValueError("E17 q130 account configuration is invalid")

    if q130_exec is None:
        signal, _intent_frame = _evaluate_imported_strategy(
            entrypoint=entrypoint, contract=contract, market=market, parameters=parameters,
            seed=seed, required=required, warmup=warmup,
        )
        if q130_account is None:
            endpoint = QuantBTGateway().signal_notional_endpoint(
                initial_capital=20_000, leverage=3, alloc_per_trade=2_000, fee_rate=0.0005, use_funding=False,
            )
            account_config = None
        else:
            account_config = AccountMarginConfig.from_mapping(q130_account)
            endpoint = QuantBTGateway().signal_notional_endpoint(**account_config.to_endpoint_kwargs(importlib.import_module("quantbt")))
        result = endpoint.backtest(data=market, signal=signal)
        report = result.full_report()
        q130_summary = None
    else:
        qbt = importlib.import_module("quantbt")
        account_config = AccountMarginConfig.from_mapping(q130_account)
        q130_mode = str(q130_exec.get("q130_mode") or "standard")
        execution_route = str(q130_exec.get("execution_route") or "signal_notional")
        effective_route = "portfolio" if (q130_mode == "portfolio_multi_symbol" and execution_route == "signal_notional") else execution_route
        route_params = q130_exec.get("route_params") if isinstance(q130_exec.get("route_params"), dict) else {}
        symbol = str(q130_exec.get("symbol") or "BTCUSDT")
        selector = str(q130_exec.get("q130_selector") or "full_pareto_chebyshev")
        trials = int(q130_exec.get("optuna_trials") or 1)
        overrides = q130_exec.get("parameter_space_overrides") if isinstance(q130_exec.get("parameter_space_overrides"), list) else []
        requested_symbols = q130_exec.get("q130_symbols") if isinstance(q130_exec.get("q130_symbols"), list) else [symbol]

        raw_extra_paths = receipt.get("extra_market_paths")
        extra_markets: dict[str, pd.DataFrame] = {}
        if isinstance(raw_extra_paths, dict):
            for extra_sym, raw_p in raw_extra_paths.items():
                epath = _safe_path(str(raw_p), label=f"extra_market_path[{extra_sym}]")
                sub_df = pd.read_parquet(epath)
                if 2 <= len(sub_df) <= IMPORTED_ALPHA_MAX_SIGNAL_POINTS and all(c in sub_df.columns for c in required):
                    extra_markets[str(extra_sym).upper()] = sub_df

        if q130_mode == "mode5_fullset":
            candidates = _sample_mode5_candidates(contract, parameters, overrides, trials=trials, seed=seed)
        else:
            candidates = [dict(parameters)]

        best_score = -math.inf
        best_result = None
        best_report = None
        best_attr: dict[str, Any] = {}
        best_cand: dict[str, Any] = candidates[0]
        for cand in candidates:
            signal, intent_frame = _evaluate_imported_strategy(
                entrypoint=entrypoint, contract=contract, market=market, parameters=cand,
                seed=seed, required=required, warmup=warmup,
            )
            signals_by_symbol: dict[str, Any] = {symbol: signal}
            markets_by_symbol: dict[str, Any] = {symbol: market, **extra_markets}
            if effective_route == "portfolio" and extra_markets:
                for extra_sym, extra_df in extra_markets.items():
                    ex_sig, _ = _evaluate_imported_strategy(
                        entrypoint=entrypoint, contract=contract, market=extra_df, parameters=cand,
                        seed=seed, required=required, warmup=warmup,
                    )
                    signals_by_symbol[extra_sym] = ex_sig

            attr_capture: dict[str, Any] = {}
            cand_res = _execute_q130_route(
                qbt,
                execution_route=effective_route,
                market=market,
                signal=signal,
                intent_frame=intent_frame,
                account_config=account_config,
                route_params=route_params,
                symbol=symbol,
                signals_by_symbol=signals_by_symbol,
                markets_by_symbol=markets_by_symbol,
                attribution_out=attr_capture,
            )
            score = _score_mode5_candidate(cand_res, selector=selector) if len(candidates) > 1 else 0.0
            if best_result is None or score > best_score:
                best_score = score
                best_result = cand_res
                best_report = cand_res.full_report()
                best_attr = attr_capture
                best_cand = dict(cand)
        assert best_result is not None and best_report is not None
        result = best_result
        report = best_report
        evaluated_syms = list(best_attr.get("evaluated_symbols") or [symbol])
        q130_summary = {
            "mode": q130_mode,
            "route": effective_route,
            "selector": selector if q130_mode == "mode5_fullset" else None,
            "candidates_evaluated": len(candidates),
            "best_params": best_cand,
            "evaluated_symbols": evaluated_syms,
            "requested_symbols": requested_symbols[:16],
            **({"portfolio_mode": best_attr["portfolio_mode"]} if "portfolio_mode" in best_attr else {}),
            **({"portfolio_sizing": best_attr["portfolio_sizing"]} if "portfolio_sizing" in best_attr else {}),
            **({"portfolio_attribution": best_attr["portfolio_attribution"]} if "portfolio_attribution" in best_attr else {}),
        }

    output: dict[str, Any] = {
        "task": "P17_IMPORTED_SIGNAL_NOTIONAL",
        "engine_version": QuantBTGateway().version(),
        "bars": int(len(market)),
        "final_equity": float(report["final_equity"]),
        "num_trades": int(report["num_trades"]),
        "source_digest": source_digest,
        "execution_profile_digest": IMPORTED_ALPHA_PROFILE_DIGEST,
        **({"q130_account": account_config.to_dict()} if (q130_account is not None and account_config is not None) else {}),
        **({"q130_execution": q130_summary} if q130_summary is not None else {}),
    }
    oos_start_utc_ms = receipt.get("oos_start_utc_ms")
    if isinstance(oos_start_utc_ms, int) and not isinstance(oos_start_utc_ms, bool) and oos_start_utc_ms >= 0:
        output["evidence_source"] = _p13_evidence_source(
            market=market,
            result=result,
            report=report,
            oos_start_utc_ms=oos_start_utc_ms,
            execution_adapter_id=IMPORTED_ALPHA_ADAPTER_ID,
            is_start_utc_ms=receipt.get("is_start_utc_ms"),
            run_id=receipt.get("run_id"),
            source_windows=receipt.get("source_windows"),
            execution_refusals=_execution_refusals(result),
        )
    _capture_fixed_replay_source(receipt=receipt, receipt_dir=receipt_dir, market=market, result=result, output=output)
    _capture_is_qualification_source(receipt=receipt, receipt_dir=receipt_dir, market=market, result=result, output=output)
    return output


def _wfo_output_root(receipt: dict[str, Any], receipt_dir: Path | None) -> Path:
    """Accept only the supervisor-created empty ``output`` sibling directory.

    It is on the real scratch filesystem (not this child's tmpfs) so the
    parent can read it after the mount namespace is gone.  Anything else --
    another path, a symlink, a pre-populated directory -- is refused.
    """

    if receipt_dir is None:
        raise ValueError("P10 WFO child requires its receipt directory")
    raw = receipt.get("output_root")
    if not isinstance(raw, str) or not raw:
        raise ValueError("P10 WFO child receipt has no output_root")
    expected = (receipt_dir / "output").resolve(strict=True)
    candidate = Path(raw)
    if candidate.is_symlink():
        raise ValueError("P10 WFO output_root must not be a symlink")
    resolved = candidate.resolve(strict=True)
    if resolved != expected or not resolved.is_dir():
        raise ValueError("P10 WFO output_root escapes the expected sibling output directory")
    tmpdir = os.environ.get("TMPDIR")
    if tmpdir and resolved.is_relative_to(Path(tmpdir).resolve()):
        raise ValueError("P10 WFO output_root must not be the child tmpfs")
    if any(resolved.iterdir()):
        raise ValueError("P10 WFO output_root must start empty")
    return resolved


class _ChildProgressWriter:
    """CG-P06-02: the child's bounded live progress channel.

    One append-only NDJSON file beside ``result.json``; exclusive create and
    no-follow, so it cannot be redirected. Each record is one Optuna trial as
    the engine saw it plus this process's own CPU seconds. It never carries a
    parameter value, market row, path or credential, and it stops silently at
    its record/line budget: it is an observation, not a result.
    """

    def __init__(self, path: Path, *, cumulative_trials: bool = False) -> None:
        from portal_api.services.research_supervisor import (
            CHILD_PROGRESS_MAX_LINE_BYTES,
            CHILD_PROGRESS_MAX_RECORDS,
            CHILD_PROGRESS_SCHEMA,
        )

        self._schema = CHILD_PROGRESS_SCHEMA
        self._max_records = CHILD_PROGRESS_MAX_RECORDS
        self._max_line = CHILD_PROGRESS_MAX_LINE_BYTES
        self._descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_APPEND, 0o600)
        self._sequence = 0
        self._cumulative_trials = cumulative_trials
        self._study_id: str | None = None

    def trial(self, study: Any, frozen_trial: Any) -> None:
        if self._sequence >= self._max_records:
            return
        state_name = getattr(getattr(frozen_trial, "state", None), "name", None)
        state = {"COMPLETE": "COMPLETE", "PRUNED": "PRUNED", "FAIL": "FAILED"}.get(state_name)
        number = getattr(frozen_trial, "number", None)
        if state is None or not isinstance(number, int) or isinstance(number, bool) or number < 0:
            return

        def decimal_or_none(value: object) -> str | None:
            try:
                return _decimal_text(value, label="trial objective")
            except (TypeError, ValueError):
                return None  # a pruned/-inf/NaN objective is not a number

        objective = decimal_or_none(getattr(frozen_trial, "value", None)) if state == "COMPLETE" else None
        try:
            best = decimal_or_none(study.best_value)
        except (ValueError, RuntimeError):
            best = None  # Optuna raises until one trial completes
        usage = resource.getrusage(resource.RUSAGE_SELF)
        record = {
            "schema_version": self._schema,
            "sequence": self._sequence + 1,
            "kind": "trial",
            "trial": self._sequence + 1 if self._cumulative_trials else number + 1,
            "state": state,
            "objective": objective,
            "best_objective": best,
            "cpu_seconds": round(usage.ru_utime + usage.ru_stime, 3),
        }
        if self._cumulative_trials:
            if self._study_id is None:
                return  # No source study identity: retained rows reconcile later.
            record.update(study_id=self._study_id, source_trial_id=str(number))
        line = (json.dumps(record, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")
        if len(line) > self._max_line:
            return
        os.write(self._descriptor, line)
        self._sequence += 1

    def close(self) -> None:
        os.close(self._descriptor)


def _observe_optuna_trials(writer: _ChildProgressWriter, *, sampler_trace: Any = None) -> Any:
    """Observe each finished trial through QuantBT's own study callback.

    ``quantbt.walkforward`` passes its module-level ``logging_callback`` to
    ``study.optimize`` at call time. Wrapping that one name lets the child
    see every finished trial without changing what the engine computes; the
    wrapper calls the original first and never lets an observation error
    reach the study. Returns the restore function. If the engine build has
    no such callback the channel stays silent and the retained trial table
    alone closes the study.
    """

    import quantbt.walkforward as walkforward

    original = getattr(walkforward, "logging_callback", None)
    if not callable(original):
        return lambda: None

    def observed(study: Any, frozen_trial: Any) -> None:
        original(study, frozen_trial)
        try:
            writer.trial(study, frozen_trial)
        except Exception:  # noqa: BLE001 - observation must never alter the study
            pass

    walkforward.logging_callback = observed
    original_optimize = walkforward.WalkForwardEngine.optimize_params
    observe_study_scope = writer._cumulative_trials or sampler_trace is not None
    if observe_study_scope:
        # Observe the engine's actual public study_id argument. Compact Optuna
        # trial attrs omit it; callback order is not a source identity.
        import inspect
        signature = inspect.signature(original_optimize)

        def observed_optimize(*args: Any, **kwargs: Any) -> Any:
            arguments = signature.bind(*args, **kwargs)
            arguments.apply_defaults()
            source_study = arguments.arguments["study_id"]
            previous = writer._study_id
            writer._study_id = str(source_study) if type(source_study) is int and source_study >= 0 else None
            try:
                return original_optimize(*args, **kwargs)
            finally:
                writer._study_id = previous

        walkforward.WalkForwardEngine.optimize_params = observed_optimize
    restore_sampler = (
        sampler_trace.install(source_study_id=lambda: writer._study_id)
        if sampler_trace is not None else lambda: None
    )

    def restore() -> None:
        restore_sampler()
        walkforward.logging_callback = original
        if observe_study_scope:
            walkforward.WalkForwardEngine.optimize_params = original_optimize

    return restore


def _utc_ms_field(receipt: dict[str, Any], name: str) -> int:
    value = receipt.get(name)
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise ValueError(f"P10 WFO child receipt {name} is invalid")
    return value


def _run_p10_delta_wfo(receipt: dict[str, Any], output_root: Path) -> dict[str, Any]:
    """Run the W1 §1.1 profile through the Portal advanced WFO runner.

    Every WFO knob comes from the digest-verified profile; the receipt only
    carries the admitted span, first OOS boundary and dataset labels.
    """

    from portal_api.domain.research_full03_profiles import (
        is_full03_profile, full03_recipe, validate_full03_execution_binding, full03_controls_from_receipt,
    )
    if is_full03_profile(receipt.get("execution_profile_id")):
        row = full03_recipe(receipt["execution_profile_id"], receipt.get("execution_profile_digest"))
        if row["descriptor"]["protocol"] != "advanced" or receipt.get("task") != "P10_DELTA_WFO":
            raise ValueError("FULL-03 child task does not match its exact Advanced recipe")
        required = {"schema_version", "task", "job_id", "run_id", "worker_attempt_id", "lease_epoch",
            "market_path", "artifact_root", "output_root", "execution_profile_id", "execution_profile_digest",
            "dataset_id", "symbol", "data_start_utc_ms", "data_end_exclusive_utc_ms", "first_oos_utc_ms", "execution_binding"}
        controls_key = "causal_inner_controls" if row["descriptor"]["optimization_schedule"] == "per_fold_causal" else "temporal_controls"
        if row["source_requirement"] == "IMPORTED_IMMUTABLE_SEARCH_BINDING":
            required.add("imported_source")
        from portal_api.domain.research_trial_budget import child_study_trials, expanded_trials
        if expanded_trials(row):
            required.add('optuna_trials')
        if not (required | {controls_key}) <= set(receipt) or set(receipt) - required - {controls_key, "pinned_parameters", "early_stopping"}:
            raise ValueError("FULL-03 Advanced child requires exactly its bounded task fields")
        validate_full03_execution_binding(receipt.get("execution_binding"), row)
        controls = full03_controls_from_receipt(receipt, row)
        nested = row["descriptor"]["optimization_schedule"] == "per_fold_causal" and "inner_constraints" in row["descriptor"]
        return _run_delta_wfo_study(receipt, output_root, optuna_trials=child_study_trials(row,receipt),
            temporal_controls=controls, profile_digest=row["profile_digest"],
            causal_inner=nested,
            per_fold_decay=row["descriptor"]["optimization_schedule"] == "per_fold_decay", exact_recipe=row)
    if receipt.get("execution_binding") is not None:
        raise ValueError("FULL-03 binding cannot enter a historical WFO child")
    from portal_api.domain.research_delta_wfo_profile import (
        DELTA_WFO_PREVIEW_LONG_MAX_TRIALS,
        DELTA_WFO_PREVIEW_LONG_MIN_TRIALS,
        DELTA_WFO_PROFILE,
        DELTA_WFO_PROFILE_DIGEST,
        DELTA_WFO_PROFILE_ID,
        delta_wfo_profile_digest,
    )

    from portal_api.domain.research_delta_wfo_v2_profile import DELTA_WFO_V2_PROFILE_ID, DELTA_WFO_V2_PROFILE_DIGEST, temporal_controls
    from portal_api.domain.research_delta_causal_inner_profile import DELTA_CAUSAL_INNER_PROFILE_ID, DELTA_CAUSAL_INNER_PROFILE_DIGEST, causal_inner_controls
    from portal_api.domain.research_full02_profiles import DELTA_PER_FOLD_DECAY_PROFILE_ID, DELTA_PER_FOLD_DECAY_PROFILE_DIGEST, per_fold_decay_controls
    temporal = receipt.get("execution_profile_id") == DELTA_WFO_V2_PROFILE_ID
    causal = receipt.get("execution_profile_id") == DELTA_CAUSAL_INNER_PROFILE_ID
    decay = receipt.get("execution_profile_id") == DELTA_PER_FOLD_DECAY_PROFILE_ID
    controls = None
    if causal:
        if receipt.get("execution_profile_digest") != DELTA_CAUSAL_INNER_PROFILE_DIGEST or "optuna_trials" in receipt or "temporal_controls" in receipt:
            raise ValueError("causal inner child requires its exact bounded profile, without preview overrides")
        raw = receipt.get("causal_inner_controls")
        if not isinstance(raw, dict) or set(raw) != {"split_frequency", "window_mode", "train_window", "label_horizon_bars", "purge_bars", "embargo_bars", "inner_split_frequency", "inner_window_mode", "inner_train_window", "inner_min_folds"}:
            raise ValueError("causal inner child requires exactly its bounded controls")
        controls = causal_inner_controls({"schema_version": "research.requested-spec.v2", "optimization_mode": "mode_1_decay", "optimization_schedule": "per_fold_causal", "walk_forward": {
            "frequency": raw["split_frequency"], "window_mode": raw["window_mode"], "train_window": raw["train_window"],
            **{key: raw[key] for key in ("label_horizon_bars", "purge_bars", "embargo_bars")},
            "inner": {"split_frequency": raw["inner_split_frequency"], "window_mode": raw["inner_window_mode"], "train_window": raw["inner_train_window"], "min_folds": raw["inner_min_folds"]}}})
    elif receipt.get("causal_inner_controls") is not None:
        raise ValueError("causal controls cannot enter another child profile")
    elif temporal or decay:
        expected_digest = DELTA_PER_FOLD_DECAY_PROFILE_DIGEST if decay else DELTA_WFO_V2_PROFILE_DIGEST
        if receipt.get("execution_profile_digest") != expected_digest:
            raise ValueError("P10 temporal child profile digest does not match its installed profile")
        if decay and "optuna_trials" in receipt:
            raise ValueError("per-fold decay has exactly three trials per study and no preview override")
        raw = receipt.get("temporal_controls")
        if not isinstance(raw, dict) or set(raw) != {"split_frequency", "window_mode", "train_window", "label_horizon_bars", "purge_bars", "embargo_bars"}:
            raise ValueError("P10 temporal child requires exactly its bounded controls")
        controls = (per_fold_decay_controls if decay else temporal_controls)({"schema_version": "research.requested-spec.v2", "optimization_mode": "mode_1_decay", "optimization_schedule": "per_fold_decay" if decay else "global",
            "walk_forward": {"frequency": raw["split_frequency"], **{k: v for k, v in raw.items() if k != "split_frequency"}}})
    elif receipt.get("execution_profile_id") != DELTA_WFO_PROFILE_ID:
        raise ValueError("P10 WFO child receipt names an uninstalled execution profile")
    if not temporal and not causal and not decay and (
        receipt.get("execution_profile_digest") != DELTA_WFO_PROFILE_DIGEST
        or delta_wfo_profile_digest(DELTA_WFO_PROFILE) != DELTA_WFO_PROFILE_DIGEST
    ):
        raise ValueError("P10 WFO child profile digest does not match the installed profile")
    optuna_trials = int(DELTA_WFO_PROFILE["optuna_trials"])
    if "optuna_trials" in receipt:
        # Research preview only: the parent adds this key solely when its
        # PORTAL_ENV=local preview flag admitted a long study (the child's
        # clean environment cannot see that flag itself).
        requested = receipt["optuna_trials"]
        if (
            isinstance(requested, bool) or not isinstance(requested, int)
            or not DELTA_WFO_PREVIEW_LONG_MIN_TRIALS <= requested <= DELTA_WFO_PREVIEW_LONG_MAX_TRIALS
        ):
            raise ValueError("P10 WFO child preview trial count is outside its admitted bound")
        optuna_trials = requested
    return _run_delta_wfo_study(receipt, output_root, optuna_trials=optuna_trials,
        temporal_controls=controls, profile_digest=DELTA_PER_FOLD_DECAY_PROFILE_DIGEST if decay else DELTA_CAUSAL_INNER_PROFILE_DIGEST if causal else DELTA_WFO_V2_PROFILE_DIGEST if temporal else DELTA_WFO_PROFILE_DIGEST,
        causal_inner=causal, per_fold_decay=decay)


def _run_delta_wfo_study(receipt: dict[str, Any], output_root: Path, *, optuna_trials: int,
        temporal_controls: dict[str, Any] | None = None, profile_digest: str | None = None, causal_inner: bool = False,
        per_fold_decay: bool = False, exact_recipe: dict[str, Any] | None = None) -> dict[str, Any]:
    """The locked W1 Delta WFO study, with a caller-verified trial count.

    Both the WFO profile (3 sampled trials) and the P16 what-if profile
    (1..81 enqueued trials) run this exact request: same data, same folds,
    same mode_1_decay/global objective, same seed. The caller has already
    verified its own pinned profile digest.
    """

    import pandas as pd

    from portal_api.adapters.market_data import DatasetDescriptor, prepare_market_data
    from portal_api.adapters.quantbt import QuantBTGateway
    from portal_api.domain.enums import OptimizationMode, OptimizationSchedule
    from portal_api.domain.requests import (
        AccountConfig,
        AdvancedWalkForwardConfig,
        ExecutionConfig,
        OptimizationConfig,
        ParameterSpaceConfig,
        ParameterSpec,
        PortalRunRequest,
    )
    from portal_api.domain.research_delta_wfo_profile import DELTA_WFO_PROFILE, DELTA_WFO_PROFILE_DIGEST
    from portal_api.repositories.artifacts import ArtifactRepository
    from portal_api.services.advanced_walkforward_runner import AdvancedWalkForwardRunner
    from strategy.specification import DELTA_RSI_SPECIFICATION

    # 81 is the what-if grid's own bound; 400 the research-preview long WFO.
    if isinstance(optuna_trials, bool) or not 1 <= optuna_trials <= 400:
        raise ValueError("P10 WFO study trial count is outside its admitted bound")
    raw_pins = receipt.get("pinned_parameters") or {}
    if not isinstance(raw_pins, dict) or not set(raw_pins) <= {"rvol", "slpercent"}:
        raise ValueError("P10 WFO child pins only the what-if axes")
    pins: dict[str, float] = {}
    for name, value in raw_pins.items():
        low, high, _step = DELTA_RSI_SPECIFICATION.parameter_space[name]
        if not isinstance(value, str):
            raise ValueError("P10 WFO pins are exact decimal text")
        pins[name] = float(Decimal(value))
        if not low <= pins[name] <= high:
            raise ValueError("P10 WFO pin leaves its declared range")
        if per_fold_decay or exact_recipe is not None:
            exact = Decimal(value)
            if not exact.is_finite() or (exact - Decimal(str(low))) % Decimal(str(_step)) != 0:
                raise ValueError("per-fold decay pin must lie on its declared step")
    if causal_inner:
        from portal_api.domain.research_delta_causal_inner_profile import DELTA_CAUSAL_INNER_PROFILE
    if per_fold_decay:
        from portal_api.domain.research_full02_profiles import DELTA_PER_FOLD_DECAY_PROFILE
    if causal_inner and per_fold_decay:
        raise ValueError("one child cannot combine causal and decay selection contracts")
    profile = exact_recipe["descriptor"] if exact_recipe is not None else DELTA_PER_FOLD_DECAY_PROFILE if per_fold_decay else DELTA_CAUSAL_INNER_PROFILE if causal_inner else DELTA_WFO_PROFILE
    per_fold = profile["optimization_schedule"] != "global"
    if per_fold and exact_recipe is None and optuna_trials != 3:
        raise ValueError("per-fold execution runs exactly 3 trials per outer study")
    run_id = receipt.get("run_id")
    dataset_id = receipt.get("dataset_id")
    symbol = receipt.get("symbol")
    if not all(isinstance(value, str) and value for value in (run_id, dataset_id, symbol)):
        raise ValueError("P10 WFO child receipt identity is invalid")
    start_ms = _utc_ms_field(receipt, "data_start_utc_ms")
    end_ms = _utc_ms_field(receipt, "data_end_exclusive_utc_ms")
    split_ms = _utc_ms_field(receipt, "first_oos_utc_ms")
    if not start_ms < split_ms < end_ms:
        raise ValueError("P10 WFO child span is invalid")
    if (per_fold_decay or exact_recipe is not None) and end_ms - start_ms > profile["max_span_days"] * 86_400_000:
        raise ValueError("per-fold decay child exceeds its bounded study span")

    market_path = _safe_path(str(receipt["market_path"]), label="market_path")
    market = prepare_market_data(
        pd.read_parquet(market_path),
        DatasetDescriptor(dataset_id=dataset_id, symbol=symbol, venue="BINANCE", timeframe=profile["timeframe"]),
    )
    if exact_recipe is not None:
        _validate_full03_market(market.frame, receipt, exact_recipe)
    imported = receipt.get("imported_source")
    strategy_fn, strategy_specification, imported_space = _full05_child_strategy(receipt, market.frame) if imported is not None else (None, None, None)
    start = pd.Timestamp(start_ms, unit="ms", tz="UTC")
    end = pd.Timestamp(end_ms, unit="ms", tz="UTC")
    split = pd.Timestamp(split_ms, unit="ms", tz="UTC")
    temporal = temporal_controls or {}
    if per_fold:
        plan = QuantBTGateway().walk_forward_fold_plan(index=market.frame.index[(market.frame.index >= start) & (market.frame.index < end)], config_fields={
            **temporal, "split_mode": split.isoformat(), "optimization_mode": profile["optimization_mode"], "optimization_schedule": profile["optimization_schedule"], "optuna_trials": optuna_trials,
            **profile.get("optimizer_settings", {})})
        outer = profile["fold_bounds"]
        inner = profile.get("inner_constraints", {}).get("fold_bounds", {"min": 2, "max": 16})
        if not outer["min"] <= len(plan) <= outer["max"] or (causal_inner and any(not inner["min"] <= len(fold["inner"] or []) <= inner["max"] for fold in plan)):
            raise ValueError("per-fold plan exceeds its admitted 2..16 outer/inner fold bounds")
        if exact_recipe is not None:
            from portal_api.domain.research_trial_budget import admitted_total_trials
            admitted_total_trials(exact_recipe,optuna_trials,len(plan))
    request = PortalRunRequest(
        strategy_id=imported["alpha_id"] if imported is not None else "delta-rsi-polynomial-alpha",
        dataset_id=dataset_id,
        symbol=symbol,
        timeframe=profile["timeframe"],
        protocol="advanced_walk_forward",
        parameter_space=imported_space if imported_space is not None else ParameterSpaceConfig({
            # W5a: a what-if sibling pins its two axes; everything else is searched.
            key: ParameterSpec(kind="fixed", value=pins[key]) if key in pins else ParameterSpec(
                kind="float_range" if isinstance(low, float) else "int_range",
                low=low,
                high=high,
                step=step,
            )
            for key, (low, high, step) in DELTA_RSI_SPECIFICATION.parameter_space.items()
        }),
        # Exact immutable recipe units; historical P04 remains notional.
        account=AccountConfig(**indexed_account_kwargs(exact_recipe)),
        execution=ExecutionConfig(target_mode=profile["execution_route"], **indexed_execution_kwargs(exact_recipe)),
        calibration=AdvancedWalkForwardConfig(
            data_start=start.to_pydatetime(),
            data_end_exclusive=end.to_pydatetime(),
            split_mode=split.isoformat(),
            split_frequency=temporal.get("split_frequency", "weekly"),
            window_mode=temporal.get("window_mode", "expanding"),
            **({k: v for k, v in temporal.items() if k not in {"split_frequency", "window_mode"}}),
            optimization_mode=OptimizationMode(profile["optimization_mode"]),
            optimization_schedule=OptimizationSchedule(profile["optimization_schedule"]),
            fold_boundary_position_policy="carry",
            optuna_trials=optuna_trials,
            optuna_early_stopping=admitted_early_stopping({"early_stopping":receipt.get("early_stopping"), "optuna_trials":optuna_trials}),
            random_seed=profile["random_seed"],
            optimization=OptimizationConfig(**{"min_trades_per_year": 50.0, "trade_penalty_factor": 0.5,
                **profile.get("optimizer_settings", {})}),
        ),
    )
    from portal_api.services.research_supervisor import CHILD_PROGRESS_FILENAME
    from portal_api.services.research_sampler_trace import SamplerPublicTrace

    writer = _ChildProgressWriter(output_root.parent / CHILD_PROGRESS_FILENAME, cumulative_trials=per_fold)
    trace = SamplerPublicTrace(run_id=run_id, engine_version=QuantBTGateway().version())
    restore = _observe_optuna_trials(writer, sampler_trace=trace)
    try:
        summary = AdvancedWalkForwardRunner(
            gateway=QuantBTGateway(),
            artifacts=ArtifactRepository(output_root),
        ).run(request, market, run_id, target_mode=profile["execution_route"],
            **({"strategy_callable": strategy_fn, "strategy_specification": strategy_specification} if imported is not None
               else {"strategy_callable": _full03_strategy_callable(market.frame)} if exact_recipe is not None else {}),
            **({"retain_mode_evidence": True} if profile.get("optimization_mode") != "mode_1_decay" and exact_recipe is not None else {}),
            retain_window_execution=exact_recipe is not None)
    finally:
        restore()
        writer.close()
    n_folds = int(summary.get("n_folds") or 0)
    bounds = profile["fold_bounds"]
    if not bounds["min"] <= n_folds <= bounds["max"]:
        raise ValueError(f"P10 WFO produced {n_folds} folds outside the admitted {bounds['min']}..{bounds['max']}")
    trials_path = output_root / run_id / "wfo" / "trials.parquet"
    trial_rows = len(pd.read_parquet(trials_path)) if trials_path.is_file() else 0
    patience = admitted_early_stopping({"early_stopping":receipt.get("early_stopping"), "optuna_trials":optuna_trials})
    validate_study_trial_count(trial_rows, optuna_trials * (n_folds if per_fold else 1), patience)
    if per_fold:
        trials = pd.read_parquet(trials_path)
        if "study_id" not in trials or len(trials.groupby("study_id")) != n_folds:
            raise ValueError("per-fold source did not publish the admitted trials for every outer study")
        for actual in trials.groupby("study_id").size():
            validate_study_trial_count(int(actual), optuna_trials, patience)
    trace.write(artifacts=ArtifactRepository(output_root), run_id=run_id)
    return {
        "task": "P10_DELTA_WFO",
        "engine_version": QuantBTGateway().version(),
        "bars": int(len(market.frame)),
        "n_folds": n_folds,
        "trial_rows": trial_rows,
        "execution_profile_digest": profile_digest or DELTA_WFO_PROFILE_DIGEST,
        # CG-P11-09: this process's own high-water RSS (Linux reports KiB).
        "peak_rss_bytes": int(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss) * 1024,
    }


def _run_p10_delta_three_window_optimized(receipt: dict[str, Any], output_root: Path) -> dict[str, Any]:
    """Exact FULL-02 calibration, freeze, then independent Holdout replay.

    A separate task/profile is required: the historical fixed P04 admission
    cannot accidentally gain search, overrides or a wider runtime budget.
    """
    import pandas as pd
    from portal_api.adapters.market_data import DatasetDescriptor, prepare_market_data
    from portal_api.adapters.quantbt import QuantBTGateway
    from portal_api.domain.research_full02_profiles import (
        DELTA_THREE_WINDOW_OPTIMIZED_PROFILE, DELTA_THREE_WINDOW_OPTIMIZED_PROFILE_ID,
        DELTA_THREE_WINDOW_OPTIMIZED_PROFILE_DIGEST,
    )
    from portal_api.domain.requests import AccountConfig, ExecutionConfig, OptimizationConfig, ParameterSpaceConfig, ParameterSpec, PortalRunRequest, ThreeWindowConfig
    from portal_api.repositories.artifacts import ArtifactRepository
    from portal_api.services.research_sampler_trace import SamplerPublicTrace
    from portal_api.services.research_supervisor import CHILD_PROGRESS_FILENAME
    from portal_api.services.three_window_runner import ThreeWindowRunner
    from portal_api.strategies import StrategyRegistry
    from strategy.specification import DELTA_RSI_SPECIFICATION
    from portal_api.domain.research_full03_profiles import is_full03_profile, full03_recipe, validate_full03_execution_binding

    full03 = is_full03_profile(receipt.get("execution_profile_id"))
    row = full03_recipe(receipt["execution_profile_id"], receipt.get("execution_profile_digest")) if full03 else None

    required = {"schema_version", "task", "job_id", "run_id", "worker_attempt_id", "lease_epoch",
        "market_path", "artifact_root", "output_root", "execution_profile_id", "execution_profile_digest",
        "dataset_id", "symbol", "data_start_utc_ms", "data_end_exclusive_utc_ms", "first_oos_utc_ms", "holdout_start_utc_ms"}
    if full03:
        required.add("execution_binding")
        from portal_api.domain.research_trial_budget import child_study_trials, expanded_trials
        if expanded_trials(row):
            required.add('optuna_trials')
        if row["source_requirement"] == "IMPORTED_IMMUTABLE_SEARCH_BINDING":
            required.add("imported_source")
    if not required <= set(receipt) or set(receipt) - required - {"pinned_parameters", "early_stopping"}:
        raise ValueError("optimized Three Window child requires exactly its bounded task fields")
    if full03:
        if row["descriptor"]["protocol"] != "three_window_decay" or receipt["task"] != "P10_DELTA_THREE_WINDOW_OPTIMIZED":
            raise ValueError("FULL-03 Three Window child requires its exact installed recipe")
        validate_full03_execution_binding(receipt["execution_binding"], row)
    elif (receipt["task"], receipt["execution_profile_id"], receipt["execution_profile_digest"]) != (
        "P10_DELTA_THREE_WINDOW_OPTIMIZED", DELTA_THREE_WINDOW_OPTIMIZED_PROFILE_ID, DELTA_THREE_WINDOW_OPTIMIZED_PROFILE_DIGEST):
        raise ValueError("optimized Three Window child requires its exact installed profile")
    profile = row["descriptor"] if full03 else DELTA_THREE_WINDOW_OPTIMIZED_PROFILE
    trials_admitted=child_study_trials(row,receipt) if full03 else 3
    run_id, dataset_id, symbol = (receipt.get(name) for name in ("run_id", "dataset_id", "symbol"))
    if not all(isinstance(value, str) and value for value in (run_id, dataset_id, symbol)):
        raise ValueError("optimized Three Window child identity is invalid")
    start_ms, split_ms, holdout_ms, end_ms = (_utc_ms_field(receipt, name) for name in (
        "data_start_utc_ms", "first_oos_utc_ms", "holdout_start_utc_ms", "data_end_exclusive_utc_ms"))
    if not start_ms < split_ms < holdout_ms < end_ms or end_ms - start_ms > profile["max_span_days"] * 86_400_000:
        raise ValueError("optimized Three Window child requires bounded contiguous IS/OOS/Holdout")
    raw_pins = receipt.get("pinned_parameters") or {}
    if not isinstance(raw_pins, dict) or not set(raw_pins) <= {"rvol", "slpercent"}:
        raise ValueError("optimized Three Window pins only qualified declared axes")
    pins: dict[str, float] = {}
    for name, value in raw_pins.items():
        if not isinstance(value, str):
            raise ValueError("optimized Three Window pins are exact decimal text")
        decimal = Decimal(value)
        low, high, step = DELTA_RSI_SPECIFICATION.parameter_space[name]
        if (not decimal.is_finite() or not Decimal(str(low)) <= decimal <= Decimal(str(high))
                or (decimal - Decimal(str(low))) % Decimal(str(step)) != 0):
            raise ValueError("optimized Three Window pin leaves its declared range")
        pins[name] = float(decimal)
    market = prepare_market_data(pd.read_parquet(_safe_path(str(receipt["market_path"]), label="market_path")),
        DatasetDescriptor(dataset_id=dataset_id, symbol=symbol, venue="BINANCE", timeframe=profile["timeframe"]))
    if full03:
        _validate_full03_market(market.frame, receipt, row)
    imported = receipt.get("imported_source")
    strategy_fn, strategy_specification, imported_space = _full05_child_strategy(receipt, market.frame) if imported is not None else (None, None, None)
    if len(market.frame) > 100_000:
        raise ValueError("optimized Three Window tape exceeds its admitted bar budget")
    timestamps = [pd.Timestamp(value, unit="ms", tz="UTC").to_pydatetime() for value in (start_ms, split_ms, holdout_ms, end_ms)]
    start, split, holdout, end = timestamps
    request = PortalRunRequest(strategy_id=imported["alpha_id"] if imported is not None else "delta-rsi-polynomial-alpha", dataset_id=dataset_id, symbol=symbol,
        timeframe=profile["timeframe"], protocol="three_window_decay",
        parameter_space=imported_space if imported_space is not None else ParameterSpaceConfig({key: ParameterSpec(kind="fixed", value=pins[key]) if key in pins else ParameterSpec(
            kind="float_range" if isinstance(low, float) else "int_range", low=low, high=high, step=step)
            for key, (low, high, step) in DELTA_RSI_SPECIFICATION.parameter_space.items()}),
        account=AccountConfig(**indexed_account_kwargs(row)),
        execution=ExecutionConfig(target_mode=profile["execution_route"], **indexed_execution_kwargs(row)),
        calibration=ThreeWindowConfig(is_start=start, is_end_exclusive=split, oos_start=split,
            oos_end_exclusive=holdout, holdout_start=holdout, holdout_end_exclusive=end,
            optuna_trials=trials_admitted, optuna_early_stopping=admitted_early_stopping({
                "early_stopping":receipt.get("early_stopping"), "optuna_trials":trials_admitted}), random_seed=profile["random_seed"],
            optimization=OptimizationConfig(min_trades_per_year=50.0, trade_penalty_factor=0.5)))
    gateway, artifacts = QuantBTGateway(), ArtifactRepository(output_root)
    writer = _ChildProgressWriter(output_root.parent / CHILD_PROGRESS_FILENAME)
    trace = SamplerPublicTrace(run_id=run_id, engine_version=gateway.version())
    restore = _observe_optuna_trials(writer, sampler_trace=trace)
    try:
        from portal_api.services.research_imported_search import ImportedStrategyRegistry
        strategies = ImportedStrategyRegistry(strategy_specification, imported_space) if imported is not None else StrategyRegistry()
        ThreeWindowRunner(gateway=gateway, strategies=strategies, artifacts=artifacts).run(request, market, run_id,
            retain_current_source=profile["execution_route"] == "pct_equity" and full03,
            **({"strategy_callable": strategy_fn} if imported is not None else {"strategy_callable": _full03_strategy_callable(market.frame)} if full03 else {}))
    finally:
        restore()
        writer.close()
    trials = pd.read_parquet(output_root / run_id / "wfo" / "trials.parquet")
    validate_study_trial_count(len(trials), trials_admitted, admitted_early_stopping({
        "early_stopping":receipt.get("early_stopping"), "optuna_trials":trials_admitted}))
    trace.write(artifacts=artifacts, run_id=run_id)
    return {"task": "P10_DELTA_THREE_WINDOW_OPTIMIZED", "engine_version": gateway.version(),
        "bars": len(market.frame), "n_folds": 1, "trial_rows": len(trials),
        "execution_profile_digest": row["profile_digest"] if full03 else DELTA_THREE_WINDOW_OPTIMIZED_PROFILE_DIGEST,
        "peak_rss_bytes": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * 1024}


def _full03_strategy_callable(history: Any) -> Any:
    """Supply indicator-only history; accounting and scoring keep engine indices.

    Each rolling/inner/outer slice gets its own actual 300 predecessors from
    the immutable child tape. No closure member at or after the scoring
    cutoff is exposed to the protected kernel, including independent Holdout.
    """
    def full03_fixed_bar_delta_signal(data, params, train_index, test_index, fold):
        import pandas as pd
        from strategy.delta_rsi import build_walkforward_signal

        if len(test_index) == 0:
            return pd.Series(dtype=float, index=test_index, name="pos_weight")
        if len(data) == 0 or not pd.DatetimeIndex(test_index).isin(data.index).all():
            raise ValueError("FULL-03 strategy requires engine-owned scoring indices")
        cutoff = test_index[-1]
        engine_data = data.loc[:cutoff]
        predecessors = history.loc[history.index < engine_data.index[0]].tail(300)
        if len(predecessors) != 300:
            raise ValueError("FULL-03 strategy lacks 300 observed predecessors before its engine slice")
        signal_history = pd.concat([predecessors, engine_data])
        return build_walkforward_signal(signal_history, params, train_index, test_index, fold).reindex(test_index)

    return full03_fixed_bar_delta_signal


def _validate_full03_market(frame: Any, receipt: dict[str, Any], row: dict[str, Any]) -> None:
    """Validate observed fixed-clock bars without manufacturing missing candles."""
    import pandas as pd
    from portal_api.domain.research_execution_recipes import is_compatible_crypto_dataset
    from portal_api.domain.research_full03_profiles import validate_full03_execution_binding

    validate_full03_execution_binding(receipt.get("execution_binding"), row)
    profile = row["descriptor"]
    if not is_compatible_crypto_dataset(receipt.get("dataset_id"), "crypto-binance-1m") or not isinstance(receipt.get("symbol"), str):
        raise ValueError("FULL-03 child requires its immutable crypto data binding")
    if not 0 < len(frame) <= row["budgets"]["planning_max_bars"]:
        raise ValueError("FULL-03 tape exceeds its admitted bar budget")
    interval_ns = profile["source_clock"]["bar_interval_ms"] * 1_000_000
    index = pd.DatetimeIndex(frame.index).as_unit("ns")
    if (index.tz is None or str(index.tz) != "UTC" or not index.is_monotonic_increasing
            or index.has_duplicates or bool((index.asi8 % interval_ns != 0).any())):
        raise ValueError("FULL-03 tape does not follow its exact UTC source clock")
    start_ms, end_ms = (_utc_ms_field(receipt, name) for name in ("data_start_utc_ms", "data_end_exclusive_utc_ms"))
    warmup = receipt["imported_source"]["binding"]["declaration"]["warmup_bars"] if row["source_requirement"] == "IMPORTED_IMMUTABLE_SEARCH_BINDING" else profile["alpha_binding_requirements"]["warmup_bars"]
    if int((index.asi8 < start_ms * 1_000_000).sum()) != warmup:
        raise ValueError("FULL-03 tape requires exactly 300 observed predecessor warmup bars")
    if int(index.asi8[0]) < start_ms * 1_000_000 - warmup * interval_ns:
        raise ValueError("FULL-03 warmup leaves its fixed target-bar predecessor interval")
    if int(index.asi8[-1]) + interval_ns > min(end_ms * 1_000_000, pd.Timestamp.now(tz="UTC").value):
        raise ValueError("FULL-03 tape contains a future or unclosed/out-of-window bar")


def _full05_child_strategy(receipt: dict[str, Any], history: Any) -> tuple[Any, Any, Any]:
    from portal_api.services.research_imported_search import imported_strategy
    raw = receipt.get("imported_source")
    if not isinstance(raw, dict) or set(raw) != {"binding", "source_path", "alpha_id", "alpha_version_id"}:
        raise ValueError("FULL05 source custody is absent")
    return imported_strategy(_safe_imported_source_path(raw["source_path"]).read_bytes(), raw["binding"], history,
        alpha_id=raw["alpha_id"], alpha_version_id=raw["alpha_version_id"])


def _engine_value(value: str, *, kind: type) -> int | float:
    """An exact decimal parameter as the declared engine type (int or float)."""

    exact = Decimal(value)
    if kind is int:
        if exact != exact.to_integral_value():
            raise ValueError("an integer parameter received a fractional what-if value")
        return int(exact)
    return float(exact)


def _parameter_identity(parameters: dict[str, Any]) -> tuple[tuple[str, str], ...]:
    """Canonical exact text for a parameter map (floats through their shortest repr)."""

    def text(value: Any) -> str:
        exact = Decimal(str(value)) if not isinstance(value, Decimal) else value
        normalized = exact.normalize()
        rendered = format(normalized, "f")
        return "0" if rendered in {"-0", "0"} else rendered

    return tuple(sorted((name, text(value)) for name, value in parameters.items()))


def _run_p16_delta_whatif(receipt: dict[str, Any], output_root: Path) -> dict[str, Any]:
    """W5a A10c: evaluate 1..81 exact configurations with QuantBT's own objective.

    The request is the parent WFO run's (same data span, same folds, same
    mode_1_decay/global objective, same seed). Each admitted configuration is
    enqueued as a fixed Optuna trial, so every value is scored by QuantBT's
    ``evaluate_params_is`` exactly as the parent's own trials were — the
    child adds no scorer and no interpolation. The results are one bounded
    ``whatif_results.json`` beside the engine output.
    """

    import optuna
    import pandas as pd

    from portal_api.domain.research_whatif_profile import (
        WHATIF_MAX_EVALUATIONS,
        WHATIF_PROFILE,
        WHATIF_PROFILE_DIGEST,
        WHATIF_PROFILE_ID,
        whatif_profile_digest,
    )
    from strategy.specification import DELTA_RSI_SPECIFICATION

    if receipt.get("execution_profile_id") != WHATIF_PROFILE_ID:
        raise ValueError("P16 what-if child receipt names an uninstalled execution profile")
    if (
        receipt.get("execution_profile_digest") != WHATIF_PROFILE_DIGEST
        or whatif_profile_digest(WHATIF_PROFILE) != WHATIF_PROFILE_DIGEST
    ):
        raise ValueError("P16 what-if child profile digest does not match the installed profile")
    grid_key = receipt.get("whatif_grid_key")
    evaluations = receipt.get("whatif_evaluations")
    if not isinstance(grid_key, str) or len(grid_key) != 64:
        raise ValueError("P16 what-if child receipt carries no grid key")
    if not isinstance(evaluations, list) or not 1 <= len(evaluations) <= WHATIF_MAX_EVALUATIONS:
        raise ValueError("P16 what-if child receipt must carry 1..81 evaluations")
    declared = DELTA_RSI_SPECIFICATION.parameter_space
    enqueued: list[tuple[str, dict[str, int | float]]] = []
    seen: set[str] = set()
    for entry in evaluations:
        if not isinstance(entry, dict):
            raise ValueError("P16 what-if evaluation is invalid")
        key = entry.get("evaluation_key")
        parameters = entry.get("parameters")
        if not isinstance(key, str) or len(key) != 64 or key in seen or not isinstance(parameters, dict):
            raise ValueError("P16 what-if evaluation identity is invalid")
        if set(parameters) != set(declared):
            raise ValueError("P16 what-if evaluation must name every declared Delta parameter")
        typed: dict[str, int | float] = {}
        for name, value in parameters.items():
            low, high, _step = declared[name]
            if not isinstance(value, str):
                raise ValueError("P16 what-if parameter values are exact decimal text")
            typed[name] = _engine_value(value, kind=int if isinstance(low, int) and isinstance(high, int) else float)
            if not low <= typed[name] <= high:
                raise ValueError("P16 what-if evaluation leaves its declared range")
        seen.add(key)
        enqueued.append((key, typed))

    original_create_study = optuna.create_study

    def create_study(*args: Any, **kwargs: Any) -> Any:
        # QuantBT creates its own study; the admitted configurations are
        # enqueued first so each trial evaluates exactly one of them.
        study = original_create_study(*args, **kwargs)
        for _key, parameters in enqueued:
            study.enqueue_trial(dict(parameters), skip_if_exists=False)
        return study

    optuna.create_study = create_study
    try:
        summary = _run_delta_wfo_study(receipt, output_root, optuna_trials=len(enqueued))
    finally:
        optuna.create_study = original_create_study

    run_id = str(receipt["run_id"])
    trials = pd.read_parquet(output_root / run_id / "wfo" / "trials.parquet")
    by_identity: dict[tuple[tuple[str, str], ...], dict[str, Any]] = {}
    for record in trials.to_dict(orient="records"):
        by_identity.setdefault(_parameter_identity(json.loads(record["params_json"])), record)
    results: list[dict[str, Any]] = []
    for key, parameters in enqueued:
        record = by_identity.get(_parameter_identity(parameters))
        if record is None:
            raise ValueError("P16 what-if engine did not evaluate an admitted configuration")
        objective = record.get("objective")
        defined = (
            not bool(record.get("pruned"))
            and isinstance(objective, (int, float))
            and not isinstance(objective, bool)
            and math.isfinite(float(objective))
        )
        results.append({
            "evaluation_key": key,
            "trial_id": str(int(record["trial_id"])),
            "state": "COMPLETE" if defined else "PRUNED",
            "objective": _decimal_text(objective, label="what-if objective") if defined else None,
        })
    document = {"schema_version": "research.whatif-results.v1", "grid_key": grid_key, "results": results}
    (output_root / run_id / "whatif_results.json").write_text(
        json.dumps(document, sort_keys=True, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    return {
        **summary,
        "task": "P16_DELTA_WHATIF_GRID",
        "execution_profile_digest": WHATIF_PROFILE_DIGEST,
        "whatif_results": len(results),
    }


def _run_p23_pinned_final_audit(receipt: dict[str, Any], output_root: Path) -> dict[str, Any]:
    from portal_api.domain.research_final_audit import (
        PINNED_FINAL_AUDIT_PROFILE_ID, PINNED_FINAL_AUDIT_PROFILE_DIGEST, PinnedSelectionAuditTarget,
    )
    from portal_api.repositories.artifacts import ArtifactRepository
    from portal_api.services.research_final_audit import run_pinned_final_audit

    keys = {"schema_version", "task", "job_id", "run_id", "worker_attempt_id", "lease_epoch", "market_path",
        "artifact_root", "output_root", "execution_profile_id", "execution_profile_digest", "audit_target", "audit_target_digest"}
    if set(receipt) != keys or (receipt["execution_profile_id"], receipt["execution_profile_digest"]) != (
        PINNED_FINAL_AUDIT_PROFILE_ID, PINNED_FINAL_AUDIT_PROFILE_DIGEST):
        raise ValueError("audit child requires exactly its pinned profile and target inputs")
    target = PinnedSelectionAuditTarget.model_validate(receipt["audit_target"])
    result = run_pinned_final_audit(target, expected_target_digest=receipt["audit_target_digest"],
        snapshot_path=Path(receipt["market_path"]), artifacts=ArtifactRepository(output_root), run_id=str(receipt["run_id"]),
        parent_retained_root=Path(receipt["artifact_root"]))
    return {"task": "P23_PINNED_FINAL_AUDIT", "engine_version": result["engine_version"],
        "bars": result["bars"], "n_folds": result["n_folds"], "trial_rows": 0,
        "execution_profile_digest": PINNED_FINAL_AUDIT_PROFILE_DIGEST,
        "peak_rss_bytes": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * 1024,
        "audit_receipt": result}


def execute_receipt(receipt: dict[str, Any], *, receipt_dir: Path | None = None) -> dict[str, Any]:
    _assert_clean_environment()
    if receipt.get("schema_version") != "research.p06.child-receipt.v1":
        raise ValueError("unsupported child receipt schema")
    task = receipt.get("task")
    if task not in _ALLOWED_TASKS:
        raise ValueError("P06 child task is not allowlisted")
    if task == "P23_PINNED_FINAL_AUDIT":
        result = _run_p23_pinned_final_audit(receipt, _wfo_output_root(receipt, receipt_dir))
    elif task == "P10_DELTA_WFO":
        result = _run_p10_delta_wfo(receipt, _wfo_output_root(receipt, receipt_dir))
    elif task == "P10_DELTA_THREE_WINDOW_OPTIMIZED":
        result = _run_p10_delta_three_window_optimized(receipt, _wfo_output_root(receipt, receipt_dir))
    elif task == "P16_DELTA_WHATIF_GRID":
        result = _run_p16_delta_whatif(receipt, _wfo_output_root(receipt, receipt_dir))
    elif task == "P17_IMPORTED_SIGNAL_NOTIONAL":
        result = _run_p17_imported_signal_notional(receipt, receipt_dir=receipt_dir)
    else:
        result = _run_p04_delta_smoke(receipt, receipt_dir=receipt_dir)
    result.update(
        {
            "child_pid": os.getpid(),
            "network_namespace": _network_namespace(),
            "credential_environment_clean": True,
            "enforced_limits": _enforced_limits(),
            "peak_rss_bytes": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * 1024,
        }
    )
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description="P06 isolated QuantBT child")
    parser.add_argument("--receipt", required=True)
    parser.add_argument("--result", required=True)
    arguments = parser.parse_args()
    receipt_path = Path(arguments.receipt).resolve(strict=True)
    result_path = Path(arguments.result).resolve()
    if result_path.parent != receipt_path.parent or result_path.name != "result.json":
        raise ValueError("child result path must be the sibling fixed result.json")
    receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
    result = execute_receipt(receipt, receipt_dir=receipt_path.parent)
    temporary = result_path.with_suffix(".tmp")
    temporary.write_text(json.dumps(result, sort_keys=True, separators=(",", ":")) + "\n", encoding="utf-8")
    os.replace(temporary, result_path)
    return 0


if __name__ == "__main__":  # pragma: no cover - spawned child entry point
    raise SystemExit(main())
