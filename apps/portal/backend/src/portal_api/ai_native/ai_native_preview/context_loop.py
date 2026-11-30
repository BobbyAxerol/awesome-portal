"""Per-bar context and output check of the Research Loop child (DX-121).

Mirrors ``research_child.py`` ``_run_p17_imported_signal_notional`` per-bar
loop (lines 1117-1147 at 5342fed6) over one job window:

* ``index`` = the row position in the window (the child's ``index`` is the row
  position in the market frame it receives, so a window behaves like a frame
  that starts at its first lead-in row);
* bars with ``index < warmup_bars`` are WARMUP: the child writes ``0.0`` there
  (``facts.warmup_fill_value``), the preview writes ``value: null`` +
  ``state: WARMUP`` (guide G:1305, discrepancy D-5); parity tests map the rule;
* context = ``{schema_version: research.imported-alpha-context.v1,
  timestamp_utc_ms: t_open_utc_ms, bar_index: index, history: {column:
  tuple(float(v) for v in rows[index-warmup .. index])} for each required
  column, parameters: dict(pins), random_seed: seed}``;
* output check identical to the child: a dict whose ``schema_version`` is the
  output version and whose keys are exactly ``{schema_version,
  signal_notional}``; the value is int/float, not bool, finite, ``|v| ≤ 1e12``.
  Failures carry the child's message verbatim (``PREVIEW_OUTPUT_INVALID``);
* the point value is ``repr(float(value))``; ``history_spans_gap`` is true when
  the rows ``[index-warmup, index]`` contain a timestamp jump larger than the
  interval (a gap is carried, never filled).

Every literal (schema versions, key set, bound, messages, pins bound) comes
from ``loader_port.upstream_facts()``, read from research_child.py by ``ast``.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any, Callable

from ai_native_analysis.errors import BudgetExceeded
from ai_native_analysis.limits import Deadline

from . import PREVIEW_ENTRYPOINT_RAISED, PREVIEW_OUTPUT_INVALID, PREVIEW_PINS_INVALID, PreviewError
from .loader_port import UpstreamFacts

COLUMNS = ("open", "high", "low", "close", "volume")


@dataclass
class Point:
    t_open_utc_ms: int
    index: int
    value: str | None
    state: str  # VALUE | WARMUP
    history_spans_gap: bool | None


@dataclass
class Series:
    """Float columns of one window (``float(decimal string)``, as the child's ``float(value)``)."""

    times: list[int]
    columns: dict[str, list[float]]
    jumps_prefix: list[int]  # jumps_prefix[i] = timestamp jumps > interval among rows 1..i


def prepare(rows: list[dict[str, Any]], interval_ms: int) -> Series:
    times = [int(r["t_open_utc_ms"]) for r in rows]
    columns = {c: [float(r[c]) for r in rows] for c in COLUMNS}
    prefix = [0] * len(rows)
    for i in range(1, len(rows)):
        prefix[i] = prefix[i - 1] + (1 if times[i] - times[i - 1] > interval_ms else 0)
    return Series(times, columns, prefix)


def check_pins(pins: dict[str, Any], facts: UpstreamFacts) -> None:
    if not isinstance(pins, dict) or len(pins) > facts.max_pins:
        raise PreviewError(PREVIEW_PINS_INVALID, f"more than {facts.max_pins} pins")


def evaluate(entrypoint: Callable[[dict[str, Any]], Any], contract: dict[str, Any], series: Series, *, lead_in: int,
             evaluation_count: int, pins: dict[str, Any], seed: int | None, facts: UpstreamFacts, deadline: Deadline,
             out: list[Point]) -> list[Point]:
    """Append one point per evaluated row to ``out`` (kept on a budget stop: partial series)."""
    check_pins(pins, facts)
    warmup = int(contract["warmup_bars"])
    required = list(contract["required_columns"])
    cols = series.columns
    times = series.times
    for index in range(lead_in, lead_in + evaluation_count):
        deadline.check()
        t = times[index]
        if index < warmup:
            out.append(Point(t, index, None, "WARMUP", None))
            continue
        start = max(0, index - warmup)
        context = {
            "schema_version": facts.context_schema_version,
            "timestamp_utc_ms": t,
            "bar_index": index,
            "history": {column: tuple(cols[column][start:index + 1]) for column in required},
            "parameters": dict(pins),
            "random_seed": seed,
        }
        try:
            output = entrypoint(context)
        except BudgetExceeded:
            raise
        except (MemoryError, RecursionError):
            raise
        except Exception as exc:  # noqa: BLE001 - the child would fail the run; typed here, no traceback
            raise PreviewError(PREVIEW_OUTPUT_INVALID, f"the entrypoint raised {type(exc).__name__} at bar index {index}",
                               code=PREVIEW_ENTRYPOINT_RAISED) from None
        if (not isinstance(output, dict) or output.get("schema_version") != facts.output_schema_version
                or set(output) != facts.output_keys):
            raise PreviewError(PREVIEW_OUTPUT_INVALID, facts.output_contract_message, origin="UPSTREAM")
        value = output.get("signal_notional")
        try:
            bad = (isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(float(value))
                   or abs(float(value)) > facts.max_abs_signal)
        except OverflowError:
            bad = True
        if bad:
            raise PreviewError(PREVIEW_OUTPUT_INVALID, facts.signal_message, origin="UPSTREAM")
        spans = series.jumps_prefix[index] - series.jumps_prefix[start] > 0
        out.append(Point(t, index, repr(float(value)), "VALUE", spans))
    return out


__all__ = ["COLUMNS", "Point", "Series", "check_pins", "evaluate", "prepare"]
