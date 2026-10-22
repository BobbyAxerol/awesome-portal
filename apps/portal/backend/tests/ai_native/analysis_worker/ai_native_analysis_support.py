"""Shared helpers for the worker tests (stdlib unittest only).

Works under pytest (default prepend import mode: this directory is on
``sys.path``) and under ``python3 -I -m unittest discover -s <this dir>``.
It locates the repository root by walking up to the first ancestor holding
``apps/portal/backend`` and puts the worker dir
``apps/portal/backend/src/portal_api/ai_native`` on ``sys.path`` so the
``ai_native_analysis`` package imports by its own name, independent of the
current directory and of ``PYTHONPATH``. Jobs are built in
the S3-B1 ``ai_native.analysis_job.v1`` shape, with real bars digests and
code digests computed by the worker's own canonical JSON.
"""

from __future__ import annotations

import copy
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

def _repo_root() -> Path:
    node = Path(__file__).resolve().parent
    while node.parent != node:
        if (node / "apps" / "portal" / "backend").is_dir():
            return node
        node = node.parent
    raise RuntimeError("repository root not found above the analysis worker tests")


REPO_ROOT = _repo_root()
WORKER_ROOT = REPO_ROOT / "apps" / "portal" / "backend" / "src" / "portal_api" / "ai_native"
if str(WORKER_ROOT) not in sys.path:
    sys.path.insert(0, str(WORKER_ROOT))

from ai_native_analysis.digests import canonical_json, sha256_digest, sha256_text  # noqa: E402

SAMPLES = Path(__file__).resolve().parent / "samples"
B1_SAMPLES = REPO_ROOT / "packages" / "contracts" / "ai-native" / "analysis" / "samples"
T0 = 1708387200000  # 2024-02-20T00:00:00Z
H1 = 3_600_000
B32 = "abcdefghijklmnopqrstuvwxyz234567"
VERSIONS = {"CANDLE_FEATURES": "candle_features.v1", "EPISODES": "episodes.v1",
            "EVENT_STUDY": "event_study.v1", "FORMULA": "formula.v1"}


def rid(prefix: str, word: str) -> str:
    body = "".join(ch for ch in word.lower() if ch in B32)[:20]
    return f"{prefix}_{body}{'2' * (20 - len(body))}"


MKT = rid("mkt", "samplebinding")


def bar(slot: int, o: str, h: str, l: str, c: str, v: str = "1000.000") -> dict[str, Any]:  # noqa: E741
    return {"t_open_utc_ms": T0 + slot * H1, "open": o, "high": h, "low": l, "close": c, "volume": v,
            "source_kind": "FIXTURE"}


def _cents(v: int) -> str:
    return f"{v // 100}.{v % 100:02d}"


def lcg_series(n: int, seed: int = 20261008, skip: tuple[int, ...] = ()) -> list[dict[str, Any]]:
    """Deterministic integer-only synthetic bars (cents); bar 0 hand-set, bar 10 zero range."""
    x = seed
    out: list[dict[str, Any]] = []
    close = 10500
    for i in range(n):
        x = (1103515245 * x + 12345) % 2**31
        step = (x % 121) - 60
        x = (1103515245 * x + 12345) % 2**31
        up = x % 50
        x = (1103515245 * x + 12345) % 2**31
        dn = x % 50
        vol = 1000 + x % 500
        if i == 0:
            o, h, lo, c = 10000, 11000, 9500, 10500
        elif i == 10:
            o = h = lo = c = close
        else:
            o = close
            c = max(100, close + step)
            h = max(o, c) + up
            lo = max(1, min(o, c) - dn)
        close = c
        if i not in skip:
            out.append(bar(i, _cents(o), _cents(h), _cents(lo), _cents(c), f"{vol}.000"))
    return out


def make_job(kind: str, parameters: dict[str, Any], *, bars: list[dict[str, Any]] | None = None,
             range_hours: int | None = None, labels_allowed: bool = False, cutoff: int | None = None,
             budget: dict[str, Any] | None = None, name: str = "job", question: str = "test question",
             coverage: str = "COMPLETE", next_cursor: str | None = None, series: dict[str, list[str]] | None = None,
             scalars: dict[str, str] | None = None, seed: int | None = None, scan_start: int | None = None) -> dict[str, Any]:
    version = VERSIONS[kind]
    has_bars = bars is not None
    if has_bars and range_hours is None:
        last = bars[-1]["t_open_utc_ms"] if bars else T0
        range_hours = (last - T0) // H1 + 1
    job_budget = {"cpu_ms": 30000, "wall_ms": 60000, "memory_bytes": 536870912, "output_bytes": 16777216,
                  "inline_rows_max": 2000, "inline_bytes_max": 262144, "stdout_bytes": 8192, "stderr_bytes": 8192}
    job_budget.update(budget or {})
    spec = {
        "question": question,
        "kind": kind,
        "definition_version": version,
        "inputs": {"binding_ref": MKT if has_bars else None, "cursor_from": f"t:{scan_start or T0}" if has_bars else None,
                   "max_bars": 8192 if has_bars else None, "series": series or {}, "scalars": scalars or {}},
        "budget": {k: job_budget[k] for k in ("cpu_ms", "wall_ms", "memory_bytes", "output_bytes")},
        "seed": seed,
        "cutoff_utc_ms": cutoff,
        "labels_allowed": labels_allowed,
        "parameters": parameters,
    }
    rendered = canonical_json({"definition_version": version, "kind": kind, "parameters": parameters})
    job: dict[str, Any] = {
        "schema_version": "ai_native.analysis_job.v1",
        "analysis_id": rid("an", name),
        "attempt_id": rid("ana", name),
        "attempt_ordinal": 1,
        "fencing_token": 1,
        "workspace_id": "ws-main",
        "spec": spec,
        "labels_allowed": labels_allowed,
        "cutoff_utc_ms": cutoff,
        "seed": seed,
        "bars": None,
        "budget": job_budget,
        "code": {"definition_version": version, "rendered": rendered, "digest": sha256_text(rendered)},
        "issued_at_utc_ms": 1790000000000,
    }
    if has_bars:
        job["bars"] = {
            "binding_ref": MKT, "source_kind": "FIXTURE", "symbol": "BTCUSDT", "timeframe": "1h", "interval_ms": H1,
            "range_start_utc_ms": T0, "range_end_exclusive_utc_ms": T0 + range_hours * H1,
            "scan_start_utc_ms": scan_start or T0, "bars": bars, "gaps": [], "coverage": coverage,
            "next_cursor": next_cursor, "digest": sha256_digest(bars),
        }
    return job


def rebuild(job: dict[str, Any]) -> dict[str, Any]:
    """Recompute digests after a test edited the parameters or bars of a job."""
    job = copy.deepcopy(job)
    spec = job["spec"]
    rendered = canonical_json({"definition_version": spec["definition_version"], "kind": spec["kind"],
                               "parameters": spec["parameters"]})
    job["code"] = {"definition_version": spec["definition_version"], "rendered": rendered, "digest": sha256_text(rendered)}
    if job.get("bars"):
        job["bars"]["digest"] = sha256_digest(job["bars"]["bars"])
    return job


def run_inproc(job: dict[str, Any] | None, **opts: Any) -> dict[str, Any]:
    from ai_native_analysis import run_job

    options = run_job.Options(apply_rlimits=False, install_alarm=opts.pop("install_alarm", False),
                              artifact_dir=opts.pop("artifact_dir", None), use_numpy=opts.pop("use_numpy", True))
    return run_job.run(job, options=options, **opts)


def run_cli(job: dict[str, Any] | Path, *extra: str, env: dict[str, str] | None = None, timeout: float = 120,
            keep_dir: Path | None = None) -> tuple[int, dict[str, Any] | None, subprocess.CompletedProcess]:
    with tempfile.TemporaryDirectory() as tmp:
        tmpdir = keep_dir or Path(tmp)
        if isinstance(job, Path):
            job_path = job
        else:
            job_path = tmpdir / "job.json"
            job_path.write_text(json.dumps(job), encoding="utf-8")
        out = tmpdir / "result.json"
        cmd = [sys.executable, "-I", "-B", str(WORKER_ROOT / "worker.py"), "--job", str(job_path), "--out", str(out), *extra]
        full_env = dict(os.environ)
        full_env.update(env or {})
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, env=full_env, cwd=tmp)
        result = json.loads(out.read_text(encoding="utf-8")) if out.exists() else None
        return proc.returncode, result, proc


def result_validator():
    from ai_native_analysis.job import load_contract

    return load_contract().result_validator


def artifact(result: dict[str, Any], key: str) -> dict[str, Any]:
    for a in result["artifacts"]:
        if a["artifact_key"] == key:
            return a
    raise KeyError(key)


def deterministic_view(result: dict[str, Any]) -> dict[str, Any]:
    """Everything in a result that must not change between two runs of the same job."""
    keep = {k: result[k] for k in ("status", "terminal_reason", "failure", "coverage", "episode_set")}
    keep["artifacts"] = [{k: a[k] for k in ("artifact_key", "storage", "digest", "rows_count", "size_bytes",
                                             "truncated", "coverage")} for a in result["artifacts"]]
    keep["repro"] = {k: result["reproducibility"][k] for k in ("job_digest", "code_digest", "definitions_version",
                                                                "worker_digest", "seed")}
    return keep
