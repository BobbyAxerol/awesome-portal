"""E2 modes (DX-123, guide G:1081-1093): exact string comparison, typed receipts.

Every receipt names ``mode``, ``scope``, ``compared_bars``, ``differing_bars``,
``first_difference`` (or null), ``tolerance: "exact"`` and ``not_covered``
(fixed text per mode). A bar is compared only when both sides are VALUE; a
WARMUP side is counted in ``warmup_excluded``, never as a difference and never
as a number. No receipt states that leakage is absent: PREFIX_INVARIANCE says
the property is structural and lists what it cannot see.
"""

from __future__ import annotations

import random
from dataclasses import dataclass, field
from typing import Any

from .context_loop import COLUMNS, Point, Series

TOLERANCE = "exact"
NOT_COVERED: dict[str, list[str]] = {
    "OVERLAP": [
        "higher-timeframe or timezone alignment",
        "hard-coded future knowledge in the source",
        "selection leakage in how the window was chosen",
        "windows other than the two compared",
    ],
    "PREFIX_INVARIANCE": [
        "hard-coded future knowledge in the source",
        "selection leakage in how the window or the parameters were chosen",
        "higher-timeframe or timezone alignment",
        "perturbations other than the seeded one",
    ],
    "REFACTOR_PARITY": [
        "parameter values other than the pinned ones",
        "higher-timeframe or timezone alignment",
        "hard-coded future knowledge in the source",
        "selection leakage in how the window was chosen",
    ],
}
PREFIX_PROPERTY = ("STRUCTURAL: the context holds only rows at or before the bar (history = rows[index - warmup .. "
                   "index]), so bars after the cutoff cannot reach outputs before it through the context; this run "
                   "checks it on one seeded perturbation")
PERTURB_PRICE = 0.05
PERTURB_VOLUME = 0.25


@dataclass
class Receipt:
    mode: str
    scope: str
    compared_bars: int = 0
    differing_bars: int = 0
    warmup_excluded: int = 0
    first_difference: dict[str, Any] | None = None
    inputs_identical: bool | None = None
    changed_after_cutoff: int | None = None
    property: str | None = None
    not_covered: list[str] = field(default_factory=list)

    def as_row(self) -> dict[str, Any]:
        fd = self.first_difference or {}
        return {
            "mode": self.mode, "scope": self.scope, "compared_bars": self.compared_bars,
            "differing_bars": self.differing_bars, "warmup_excluded": self.warmup_excluded,
            "first_difference_index": fd.get("index"), "first_difference_t_open_utc_ms": fd.get("t_open_utc_ms"),
            "first_difference_a": fd.get("a"), "first_difference_b": fd.get("b"), "tolerance": TOLERANCE,
            "inputs_identical": self.inputs_identical, "changed_after_cutoff": self.changed_after_cutoff,
            "property": self.property, "not_covered": " | ".join(self.not_covered),
        }


E2_COLUMNS = ["mode", "scope", "compared_bars", "differing_bars", "warmup_excluded", "first_difference_index",
              "first_difference_t_open_utc_ms", "first_difference_a", "first_difference_b", "tolerance",
              "inputs_identical", "changed_after_cutoff", "property", "not_covered"]


def _compare(receipt: Receipt, pairs: list[tuple[Point, Point]]) -> Receipt:
    for a, b in pairs:
        if a.state != "VALUE" or b.state != "VALUE":
            receipt.warmup_excluded += 1
            continue
        receipt.compared_bars += 1
        if a.value != b.value:
            receipt.differing_bars += 1
            if receipt.first_difference is None:
                receipt.first_difference = {"index": a.index, "t_open_utc_ms": a.t_open_utc_ms, "a": a.value, "b": b.value}
    return receipt


def _span(points: list[Point]) -> str:
    if not points:
        return "no bars"
    return f"#{points[0].index}..#{points[-1].index} (t {points[0].t_open_utc_ms}..{points[-1].t_open_utc_ms})"


def overlap(w1: list[Point], w2: list[Point], rows1: list[dict[str, Any]], rows2: list[dict[str, Any]]) -> Receipt:
    by_t = {p.t_open_utc_ms: p for p in w2}
    pairs = [(p, by_t[p.t_open_utc_ms]) for p in w1 if p.t_open_utc_ms in by_t]
    shared = [a for a, _ in pairs]
    scope = (f"window 1 {_span(w1)} vs window 2 {_span(w2)}; overlap {len(pairs)} bars"
             + (f" t {shared[0].t_open_utc_ms}..{shared[-1].t_open_utc_ms}" if shared else ""))
    rows_by_t = {r["t_open_utc_ms"]: r for r in rows2}
    common = [r for r in rows1 if r["t_open_utc_ms"] in rows_by_t]
    identical = all(r == rows_by_t[r["t_open_utc_ms"]] for r in common)
    return _compare(Receipt("OVERLAP", scope, inputs_identical=identical, not_covered=list(NOT_COVERED["OVERLAP"])), pairs)


def perturb(series: Series, cutoff_index: int, seed: int) -> Series:
    """Deterministic seeded perturbation of every row at or after ``cutoff_index``.

    Per row one price factor ``1 + u·0.05`` (u uniform in [-1, 1)) scales open,
    high, low and close together (so high ≥ max(open, close) ≥ low holds) and one
    volume factor ``1 + u·0.25``; rows before the cutoff are untouched.
    ``random.Random(seed).random()`` is stable across CPython versions.
    """
    rng = random.Random(seed)
    columns = {c: list(series.columns[c]) for c in COLUMNS}
    for i in range(cutoff_index, len(series.times)):
        price = 1.0 + (rng.random() * 2.0 - 1.0) * PERTURB_PRICE
        volume = 1.0 + (rng.random() * 2.0 - 1.0) * PERTURB_VOLUME
        for c in ("open", "high", "low", "close"):
            columns[c][i] = columns[c][i] * price
        columns["volume"][i] = columns["volume"][i] * volume
    return Series(list(series.times), columns, list(series.jumps_prefix))


def prefix_invariance(original: list[Point], perturbed: list[Point], cutoff_index: int, seed: int) -> Receipt:
    before = [(a, b) for a, b in zip(original, perturbed) if a.index < cutoff_index]
    after = [(a, b) for a, b in zip(original, perturbed) if a.index >= cutoff_index]
    scope = (f"evaluated bars before cutoff row #{cutoff_index}: {_span([a for a, _ in before])}; rows ≥ #{cutoff_index} "
             f"perturbed with seed {seed}")
    receipt = Receipt("PREFIX_INVARIANCE", scope, property=PREFIX_PROPERTY,
                      not_covered=list(NOT_COVERED["PREFIX_INVARIANCE"]))
    receipt.changed_after_cutoff = sum(1 for a, b in after if (a.state, a.value) != (b.state, b.value))
    return _compare(receipt, before)


def refactor_parity(baseline: list[Point], candidate: list[Point], baseline_digest: str, candidate_digest: str,
                    baseline_pins: dict[str, Any], candidate_pins: dict[str, Any]) -> Receipt:
    by_index = {p.index: p for p in candidate}
    pairs = [(p, by_index[p.index]) for p in baseline if p.index in by_index]
    pins = ", ".join(f"{k}={candidate_pins[k]}" for k in sorted(candidate_pins))
    scope = (f"baseline {baseline_digest[:19]}… vs candidate {candidate_digest[:19]}… on {_span(baseline)}; "
             f"candidate pins {pins}")
    differing = sorted(k for k in set(baseline_pins) | set(candidate_pins) if baseline_pins.get(k) != candidate_pins.get(k))
    if differing:
        scope += "; pins differ on " + ", ".join(differing)
    return _compare(Receipt("REFACTOR_PARITY", scope[:4000], not_covered=list(NOT_COVERED["REFACTOR_PARITY"])), pairs)


__all__ = ["E2_COLUMNS", "NOT_COVERED", "PREFIX_PROPERTY", "Receipt", "TOLERANCE", "overlap", "perturb",
           "prefix_invariance", "refactor_parity"]
