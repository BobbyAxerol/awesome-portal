"""Artifacts and result blocks in the S3 ``ai_native.analysis_result.v1`` shape (DX-119).

Artifact keys (the S3 schema allows ``^[a-z][a-z0-9_]{0,31}$``, so the
``target.candidate`` spelling of DX-119 is written with an underscore):

| key | kind | content |
|---|---|---|
| ``loader`` | TEXT | per role: canonical JSON of the loader receipt (strategy, upstream files + sha256, python, bounds) or of the refusal |
| ``contract`` | TEXT | per role: canonical JSON of the ALPHA_CONTRACT the loader returned, verbatim |
| ``target_candidate`` | SERIES | candidate points of window 1 |
| ``target_baseline`` | SERIES | baseline points (TARGET with a baseline, REFACTOR_PARITY) |
| ``target_second`` | SERIES | candidate points of window 2 (OVERLAP) |
| ``target_perturbed`` | SERIES | candidate points on the perturbed rows (PREFIX_INVARIANCE) |
| ``e2`` | TABLE | one receipt row (modes.E2_COLUMNS) |

SERIES columns: ``t_open_utc_ms, index, value, state, history_spans_gap``
(value = ``repr(float)`` string or null with state WARMUP). TEXT columns:
``role, part, json``: the JSON text split in parts of at most 4000 characters,
concatenated in ``part`` order. Only the S3 helpers ``artifacts``, ``digests``
and ``limits`` are used; none of the S3 analysis kinds.
"""

from __future__ import annotations

import math
import platform
import sys
from pathlib import Path
from typing import Any

from ai_native_analysis import limits
from ai_native_analysis.artifacts import ArtifactWriter
from ai_native_analysis.digests import canonical_json, package_digest, sha256_text

from . import DEFINITION_VERSION, PACKAGE_NAME, PACKAGE_VERSION
from .context_loop import Point

SERIES_COLUMNS = ["t_open_utc_ms", "index", "value", "state", "history_spans_gap"]
TEXT_COLUMNS = ["role", "part", "json"]
PART_CHARS = 4000
NO_CODE_DIGEST = sha256_text("")
SERIES_TITLES = {
    "target_candidate": "Target preview · candidate",
    "target_baseline": "Target preview · baseline",
    "target_second": "Target preview · candidate, second window",
    "target_perturbed": "Target preview · candidate, perturbed rows",
}
_WORKER_DIGEST: str | None = None


def worker_digest() -> str:
    global _WORKER_DIGEST
    if _WORKER_DIGEST is None:
        _WORKER_DIGEST = package_digest(Path(__file__).resolve().parent)
    return _WORKER_DIGEST


def jsonable(value: Any, depth: int = 0) -> Any:
    """JSON view of a literal contract; non-JSON literals become ``{"$repr": …}`` (never dropped)."""
    if depth > 64:
        return {"$repr": "<depth limit>"}
    if value is None or isinstance(value, (bool, str)):
        return value
    if isinstance(value, int):
        return value if abs(value) <= 2**53 - 1 else {"$repr": repr(value)[:200]}
    if isinstance(value, float):
        return value if math.isfinite(value) else {"$repr": repr(value)}
    if isinstance(value, (list, tuple)):
        return [jsonable(v, depth + 1) for v in value]
    if isinstance(value, dict):
        return {(k if isinstance(k, str) else repr(k)[:200]): jsonable(v, depth + 1) for k, v in value.items()}
    return {"$repr": repr(value)[:200]}


def text_rows(role: str, value: Any) -> list[dict[str, Any]]:
    text = canonical_json(jsonable(value))
    return [{"role": role, "part": i, "json": text[o:o + PART_CHARS]}
            for i, o in enumerate(range(0, max(len(text), 1), PART_CHARS))]


def series_rows(points: list[Point]) -> list[dict[str, Any]]:
    return [{"t_open_utc_ms": p.t_open_utc_ms, "index": p.index, "value": p.value, "state": p.state,
             "history_spans_gap": p.history_spans_gap} for p in points]


def add_series(writer: ArtifactWriter, key: str, points: list[Point], coverage: str) -> None:
    title = SERIES_TITLES[key] if key in SERIES_TITLES else f"Helper preview · {key[len('helper_'):]}"  # A3 U-R6: helper_<layer_id>
    writer.add(key, "SERIES", title + (" (partial)" if coverage == "PARTIAL" else ""),
               series_rows(points), columns=SERIES_COLUMNS, coverage=coverage)


def numpy_version() -> str | None:
    module = sys.modules.get("numpy")
    version = getattr(module, "__version__", None)
    return str(version)[:64] if version else None


def reproducibility(doc: dict[str, Any] | None, job: Any) -> dict[str, Any]:
    from ai_native_analysis.digests import sha256_digest

    code_digest = NO_CODE_DIGEST
    if job is not None:
        code_digest = job.targets["CANDIDATE"].source_digest
    return {
        "worker_package": PACKAGE_NAME,
        "worker_version": PACKAGE_VERSION,
        "worker_digest": worker_digest(),
        "job_digest": job.job_digest if job is not None else sha256_digest(doc if isinstance(doc, dict) else {}),
        "code_digest": code_digest,
        "definitions_version": DEFINITION_VERSION,
        "seed": job.seed if job is not None else None,
        "python_version": platform.python_version(),
        "numpy": numpy_version(),
    }


def base_enforcement() -> dict[str, dict[str, str]]:
    skipped = {"state": limits.SKIPPED, "detail": "not applied"}
    return {
        "rlimit_as": dict(skipped), "rlimit_cpu": dict(skipped), "rlimit_fsize": dict(skipped),
        "rlimit_nofile": dict(skipped), "rlimit_core": dict(skipped), "wall_alarm": dict(skipped),
        "network": dict(skipped), "subprocess": dict(skipped),
        "container": {"state": limits.NOT_ENFORCED, "detail": "deployment property, not provable in-process (BR-53)"},
    }


_BEST_EFFORT = ("network", "subprocess")


def enforcement_map(enf: dict[str, dict[str, str]]) -> dict[str, str]:
    """Same mapping as the S3 worker: stubs BEST_EFFORT, ``--no-rlimit`` NOT_APPLICABLE."""
    out: dict[str, str] = {}
    for name, value in sorted(enf.items()):
        state = value.get("state")
        if state == limits.SKIPPED:
            out[name] = "NOT_APPLICABLE"
        elif state == limits.ENFORCED:
            out[name] = "BEST_EFFORT" if name in _BEST_EFFORT else "ENFORCED"
        else:
            out[name] = "NOT_ENFORCED"
    return out


__all__ = ["SERIES_COLUMNS", "TEXT_COLUMNS", "add_series", "base_enforcement", "enforcement_map", "jsonable",
           "reproducibility", "series_rows", "text_rows", "worker_digest"]
