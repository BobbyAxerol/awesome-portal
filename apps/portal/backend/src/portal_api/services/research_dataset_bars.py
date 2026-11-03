"""A3 U-R5 · one bounded read of dataset bars, for Control API only.

The same approved HMD reader and the same ``provider.load`` hot path a P08
preflight seals for the Research worker, so a bar read here and a run's
snapshot come from one source and one clock. Nothing is resampled, filled,
rounded or shifted beyond what that reader already does:

- clock: crypto UTC, ``t`` is the bar open, a bar covers ``[t, t + interval)``
  and is selected by its open time in ``[start, end)``; a non-UTC source is
  refused rather than read as UTC-naive;
- only closed bars (interval end at or before the reader's as-of) are served;
  the unclosed tail is named, not reported as missing;
- missing slots inside the closed range are reported as gaps, never repaired;
- warmup is a separate section ending at the viewport start;
- at most 2 048 bars per section and one bounded source span per call; a
  longer viewport is cut and names where it continues;
- the read pins the release manifest digest; a caller holding another
  revision is refused (its cursor belongs to that revision).

What it never returns: a path, a source handle, a price the reader did not
produce, or bars of a range it was not asked for.
"""

from __future__ import annotations

import hashlib
import json
import threading
import time
from typing import Any

import numpy as np
import pandas as pd

from portal_api.adapters.market_data import MarketDataQuery, REQUIRED_MARKET_COLUMNS, fixed_interval_milliseconds
from portal_api.domain.errors import DataSchemaError, DatasetNotFoundError, PortalDomainError

SCHEMA_VERSION = "research.dataset-bars.v1"
MAXIMUM_BARS_PER_SECTION = 2_048
#: Source span one call may load (warmup + viewport). The reader resamples 1m
#: source rows, so the ceiling is a duration, not a bar count.
MAXIMUM_SOURCE_SPAN_MS = 366 * 86_400_000
#: Reads running at once; one more is shed with a typed 503, never queued.
_READS = threading.BoundedSemaphore(2)


class DatasetBarsError(Exception):
    def __init__(self, code: str, status: int, message: str) -> None:
        super().__init__(message)
        self.code, self.status = code, status


def _decimal(value: float) -> str:
    # Shortest decimal that round-trips the reader's float64; never rounded further.
    return np.format_float_positional(float(value), unique=True, trim="-")


def _gaps(present: set[int], start: int, end: int, interval: int) -> list[dict[str, int]]:
    gaps: list[dict[str, int]] = []
    slot = start
    while slot < end:
        if slot in present:
            slot += interval
            continue
        first = slot
        while slot < end and slot not in present:
            slot += interval
        gaps.append({"start_inclusive_utc_ms": first, "end_exclusive_utc_ms": slot, "missing_bars": (slot - first) // interval})
    return gaps


def _source_digest(provider) -> tuple[str, dict[str, Any]]:
    runtime = getattr(provider, "_runtime", None)
    digest = getattr(runtime, "manifest_digest", None)
    if not isinstance(digest, str) or len(digest) != 64 or any(c not in "0123456789abcdef" for c in digest):
        raise DatasetBarsError("DATASET_BARS_SOURCE_REVISION_UNPUBLISHED", 503,
            "The historical source does not publish a release revision; no bar is served without one.")
    return f"sha256:{digest}", {"dataset_release_id": getattr(runtime, "dataset_release_id", None),
        "reader_version": getattr(runtime, "reader_version", None)}


def read_dataset_bars(provider, *, dataset_id: str, symbol: str, timeframe: str, start_utc_ms: int,
        end_exclusive_utc_ms: int, warmup_bars: int = 0, max_bars: int = MAXIMUM_BARS_PER_SECTION,
        expected_source_digest: str | None = None) -> dict[str, Any]:
    try:
        interval = fixed_interval_milliseconds(timeframe)
    except DataSchemaError as exc:
        raise DatasetBarsError("DATASET_BARS_RANGE_INVALID", 400, "The timeframe is not a fixed interval.") from exc
    if not 1 <= max_bars <= MAXIMUM_BARS_PER_SECTION or not 0 <= warmup_bars <= MAXIMUM_BARS_PER_SECTION:
        raise DatasetBarsError("DATASET_BARS_REQUEST_TOO_LARGE", 400, f"At most {MAXIMUM_BARS_PER_SECTION} bars per section.")
    if (start_utc_ms < 0 or start_utc_ms >= end_exclusive_utc_ms or start_utc_ms % interval or end_exclusive_utc_ms % interval
            or start_utc_ms - warmup_bars * interval < 0):
        raise DatasetBarsError("DATASET_BARS_RANGE_INVALID", 400, "The range must be [start, end) on UTC bar boundaries.")
    warmup_start = start_utc_ms - warmup_bars * interval
    if start_utc_ms - warmup_start + interval > MAXIMUM_SOURCE_SPAN_MS:
        raise DatasetBarsError("DATASET_BARS_REQUEST_TOO_LARGE", 400, "The warmup alone exceeds the bounded source span of one read.")

    descriptor = next((row for row in provider.list_datasets() if row.dataset_id == dataset_id), None)
    if descriptor is None:
        raise DatasetBarsError("DATASET_BARS_DATASET_NOT_FOUND", 404, "Dataset not found.")
    if descriptor.availability != "available":
        raise DatasetBarsError("DATASET_BARS_SOURCE_UNAVAILABLE", 503, "The historical dataset is unavailable.")
    if (descriptor.source_timezone or "UTC") != "UTC":
        raise DatasetBarsError("DATASET_BARS_CLOCK_NOT_SUPPORTED", 409,
            "This dataset is not on a UTC fixed-interval clock; its bars are not read as UTC.")
    source_digest, release = _source_digest(provider)
    if expected_source_digest is not None and expected_source_digest != source_digest:
        raise DatasetBarsError("DATASET_BARS_SOURCE_REVISION_CHANGED", 409,
            "The historical source revision changed since this context was bound; resolve it again.")

    viewport_end = min(end_exclusive_utc_ms, start_utc_ms + max_bars * interval,
        warmup_start + MAXIMUM_SOURCE_SPAN_MS // interval * interval)
    reason: str | None = None
    try:
        market = provider.load(MarketDataQuery(dataset_id=dataset_id, symbol=symbol, timeframe=timeframe,
            start=pd.Timestamp(warmup_start, unit="ms", tz="UTC"), end_exclusive=pd.Timestamp(viewport_end, unit="ms", tz="UTC"),
            columns=REQUIRED_MARKET_COLUMNS))
        frame, metadata = market.frame, dict(getattr(market, "load_metadata", {}) or {})
    except DatasetNotFoundError:
        frame, metadata, reason = None, {}, "DATASET_BARS_NONE_IN_WINDOW"
    except DataSchemaError as exc:
        raise DatasetBarsError("DATASET_BARS_QUERY_REFUSED", 400, "The source does not publish this symbol or timeframe.") from exc
    except (PortalDomainError, OSError, ValueError, RuntimeError) as exc:
        raise DatasetBarsError("DATASET_BARS_SOURCE_UNAVAILABLE", 503, "The historical source cannot be read right now.") from exc
    as_of = metadata.get("observed_as_of_utc_ms")
    as_of = int(as_of) if isinstance(as_of, (int, np.integer)) else int(time.time() * 1000)
    closed_end = min(viewport_end, as_of // interval * interval)

    bars: dict[int, dict[str, Any]] = {}
    if frame is not None and len(frame):
        index = pd.DatetimeIndex(frame.index)
        index = index.tz_localize("UTC") if index.tz is None else index.tz_convert("UTC")
        stamps = index.as_unit("ms").asi8
        if len(set(stamps.tolist())) != len(stamps) or any(int(t) % interval for t in stamps):
            raise DatasetBarsError("DATASET_BARS_SOURCE_UNAVAILABLE", 503, "The source returned duplicate or misaligned bars.")
        values = frame.loc[:, list(REQUIRED_MARKET_COLUMNS)].to_numpy(dtype=np.float64)
        for t, row in zip(stamps.tolist(), values):
            if warmup_start <= t < closed_end:
                bars[t] = {"t_open_utc_ms": t, "open": _decimal(row[0]), "high": _decimal(row[1]), "low": _decimal(row[2]),
                    "close": _decimal(row[3]), "volume": _decimal(row[4])}
    ordered = [bars[t] for t in sorted(bars)]
    warmup_rows = [bar for bar in ordered if bar["t_open_utc_ms"] < start_utc_ms]
    viewport_rows = [bar for bar in ordered if bar["t_open_utc_ms"] >= start_utc_ms]
    if not viewport_rows and reason is None:
        reason = "DATASET_BARS_NONE_IN_WINDOW"
    present = set(bars)
    truncated = viewport_end < end_exclusive_utc_ms
    canonical = json.dumps([warmup_rows, viewport_rows], sort_keys=True, separators=(",", ":"))
    return {
        "schema_version": SCHEMA_VERSION,
        "dataset_id": dataset_id, "symbol": symbol, "timeframe": timeframe, "interval_ms": interval,
        "clock": {"basis": "UTC_FIXED_INTERVAL_OPEN_TIME_V1", "interval_convention": "OPEN_TIME_HALF_OPEN_V1",
            "closed_bar_policy": "INTERVAL_END_AT_OR_BEFORE_AS_OF_V1", "as_of_utc_ms": as_of},
        "source": {"source_digest": source_digest, **release},
        "units": {"state": "NOT_PUBLISHED", "reason_code": "HMD_READER_UNITS_NOT_PUBLISHED",
            "value_encoding": "FLOAT64_SHORTEST_DECIMAL_V1"},
        "warmup": {"start_utc_ms": warmup_start, "end_exclusive_utc_ms": start_utc_ms, "requested_bars": warmup_bars,
            "bars": warmup_rows, "gaps": _gaps(present, warmup_start, min(start_utc_ms, closed_end), interval)},
        "viewport": {"start_utc_ms": start_utc_ms, "end_exclusive_utc_ms": viewport_end, "bars": viewport_rows,
            "gaps": _gaps(present, start_utc_ms, closed_end, interval),
            "truncated": truncated, "next_start_utc_ms": viewport_end if truncated else None,
            "unclosed_from_utc_ms": closed_end if closed_end < viewport_end else None},
        "reason_code": reason,
        "content_digest": "sha256:" + hashlib.sha256(canonical.encode("utf-8")).hexdigest(),
    }


def shed_or_read(provider, **query) -> dict[str, Any]:
    """Run one read inside the concurrency bound; a read past it is refused at once (DATASET_BARS_BUSY)."""
    if not _READS.acquire(blocking=False):
        raise DatasetBarsError("DATASET_BARS_BUSY", 503, "Dataset bar reads are saturated; retry shortly.")
    try:
        return read_dataset_bars(provider, **query)
    finally:
        _READS.release()
