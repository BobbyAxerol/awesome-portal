"""Shared helpers for the preview sandbox tests (stdlib unittest only).

Works under ``python3 -I -B -m unittest discover -s <this dir>`` and pytest.
Puts the worker dir ``apps/portal/backend/src/portal_api/ai_native`` first on
``sys.path`` (as ``preview.py`` does) and appends ``apps/portal/backend/src``.
Bars come from the S3 fixture generator (``lcg_series``, seed 20261008) of
``tests/ai_native/analysis_worker/ai_native_analysis_support.py``. Jobs follow
S4_COMMON §Job; digests use the S3 canonical JSON.

The 1.1.0 refactor candidate is built from the template with the exact
replacement chain of the hi-fi (``AI Native 03 Refine Candidate.dc.html``,
``const CANDIDATE = SOURCE.replace(…)``), and DR3 (``import math`` + rename)
with its ``const DR3`` chain; every replacement must apply exactly once.
"""

from __future__ import annotations

import ast
import copy
import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any


def _repo_root() -> Path:
    node = Path(__file__).resolve().parent
    while node.parent != node:
        if (node / "apps" / "portal" / "backend").is_dir():
            return node
        node = node.parent
    raise RuntimeError("repository root not found above the preview tests")


REPO_ROOT = _repo_root()
BACKEND_SRC = REPO_ROOT / "apps" / "portal" / "backend" / "src"
WORKER_ROOT = BACKEND_SRC / "portal_api" / "ai_native"
S3_TESTS = REPO_ROOT / "apps" / "portal" / "backend" / "tests" / "ai_native" / "analysis_worker"
if str(WORKER_ROOT) not in sys.path:
    sys.path.insert(0, str(WORKER_ROOT))
if str(BACKEND_SRC) not in sys.path:
    sys.path.append(str(BACKEND_SRC))


def _load_s3_support() -> Any:
    spec = importlib.util.spec_from_file_location("ai_native_analysis_support_for_preview",
                                                  S3_TESTS / "ai_native_analysis_support.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)  # type: ignore[union-attr]
    return module


S3 = _load_s3_support()

import ai_native_preview  # noqa: E402
from ai_native_analysis.digests import sha256_digest  # noqa: E402

SAMPLES = Path(__file__).resolve().parent / "samples"
B2_SAMPLES = REPO_ROOT / "packages" / "contracts" / "ai-native" / "preview" / "samples"


# S10-C1 (F7-12): job samples are read from the published S4-B2 directory, never duplicated here
# (``samples/`` keeps ``expected.json`` only); without ``packages/`` they are rendered in memory.
def job_sample_path(name: str) -> Path | None:
    """The published job sample file, or None when the published directory is not in this tree."""
    return B2_SAMPLES / name if B2_SAMPLES.is_dir() else None


def job_sample(name: str) -> dict[str, Any]:
    """One preview job sample: the published copy, else the generator's rendering (same document)."""
    path = job_sample_path(name)
    if path is not None:
        return json.loads(path.read_text(encoding="utf-8"))
    import ai_native_preview_make_samples as make_samples  # noqa: PLC0415 - only without packages/

    return copy.deepcopy(make_samples.render()[name])
TEMPLATE_B1 = REPO_ROOT / "packages" / "contracts" / "ai-native" / "templates" / "sma_regime_example.py"
TEMPLATE_EXAMPLES = REPO_ROOT / "upgrade" / "ai_native_loop" / "examples" / "sma_regime_example.py"
TEMPLATE_PATH = TEMPLATE_B1 if TEMPLATE_B1.is_file() else TEMPLATE_EXAMPLES
TEMPLATE = TEMPLATE_PATH.read_text(encoding="utf-8")
TEMPLATE_SHA256 = "03bd222551a803c56cc05e52dbbe549800350262d785a81fad928f03dd768652"
RESEARCH_CHILD = BACKEND_SRC / "portal_api" / "workers" / "research_child.py"
DEFINITION_FILE = BACKEND_SRC / "portal_api" / "services" / "research_alpha_definition.py"
H1 = S3.H1
PINS = {"fast": 12, "slow": 48, "gate": 0.003, "notional": 1000}  # example pins, not tuned (gate fits this fixture)


def _replace_once(text: str, old: str, new: str) -> str:
    if text.count(old) != 1:
        raise AssertionError(f"hi-fi replacement does not apply exactly once: {old[:60]!r}")
    return text.replace(old, new)


def _js_replace(text: str, old: str, new: str) -> str:
    return _replace_once(text, old, new.replace("$&", old))


def candidate_1_1_0() -> str:
    """dr_0002 of the hi-fi: the template with its own vol_len gate window (five edits)."""
    text = TEMPLATE
    text = _js_replace(text, '"version": "1.0.0",', '"version": "1.1.0",')
    text = _js_replace(text, '        "slow": {"kind": "int_range", "low": 24, "high": 80, "step": 2},\n',
                       '$&        "vol_len": {"kind": "int_range", "low": 24, "high": 80, "step": 2},\n')
    text = _js_replace(text, '    slow = int(parameters["slow"])\n', '$&    vol_len = int(parameters["vol_len"])\n')
    text = _js_replace(text, 'if fast < slow and len(known) > slow:', 'if fast < slow and len(known) > max(slow, vol_len):')
    text = _js_replace(text, 'Indicators.mean_abs_return(known, slow)', 'Indicators.mean_abs_return(known, vol_len)')
    return text


def dr3_import_math() -> str:
    """dr_0003 of the hi-fi: dr_0002 + ``import math`` on line 3, math.sqrt, helper renamed."""
    text = candidate_1_1_0()
    text = _js_replace(text, '"""\n\nALPHA_CONTRACT = {', '"""\n\nimport math\nALPHA_CONTRACT = {')
    text = _js_replace(text, '    gate = float(parameters["gate"])\n',
                       '    gate = float(parameters["gate"]) * math.sqrt(vol_len / slow)\n')
    text = _js_replace(text, 'def mean_abs_return(', 'def mean_abs_ret(')
    text = _js_replace(text, 'Indicators.mean_abs_return(known, vol_len)', 'Indicators.mean_abs_ret(known, vol_len)')
    return text


def contract_header(warmup: int = 8, required: str = '["close"]', schema: str = "research.alpha-source.v1",
                    entry: str = "generate_signals") -> str:
    return (f'ALPHA_CONTRACT = {{"schema_version": "{schema}", "version": "0.0.1", "entrypoint": "{entry}", '
            f'"timeframes": ["1h"], "required_columns": {required}, "warmup_bars": {warmup}, '
            '"determinism": {"seed_required": False}, "parameter_space": {}}\n\n')


def multi_def(body: str, **kw: Any) -> str:
    """A multi-definition source (helper class + entrypoint) whose entrypoint body is ``body``."""
    return (contract_header(**kw) + "class H:\n    @staticmethod\n    def one(x):\n        return x\n\n\n"
            "def generate_signals(context):\n" + body)


def ret(expr: str) -> str:
    return ('    return {"schema_version": "research.imported-signal-notional-output.v1", "signal_notional": '
            + expr + "}\n")


SINGLE_FUNCTION = contract_header() + "def generate_signals(context):\n" + ret("0.0")
CONTINUOUS = multi_def(
    '    close = context["history"]["close"]\n'
    '    fast = H.one(sum(close[-5:]) / 5)\n'
    '    slow = sum(close) / len(close)\n'
    + ret('float(context["parameters"]["notional"]) * (fast / slow - 1.0) * 100.0'), warmup=24)


def sha(text: str) -> str:
    return "sha256:" + hashlib.sha256(text.encode("utf-8")).hexdigest()


def fixture_rows(n: int = 600, skip: tuple[int, ...] = (300, 301, 302)) -> list[dict[str, Any]]:
    """S3 fixture bars (seed 20261008) without ``source_kind`` (job rows carry none)."""
    return [{k: v for k, v in r.items() if k != "source_kind"} for r in S3.lcg_series(n, skip=skip)]


def window(rows: list[dict[str, Any]], start: int, end: int, lead_in: int) -> dict[str, Any]:
    """Evaluate rows[start:end] with up to ``lead_in`` rows before it."""
    first = max(0, start - lead_in)
    chunk = copy.deepcopy(rows[first:end])
    return {"binding_ref": S3.MKT, "source_kind": "FIXTURE", "interval_ms": H1, "rows": chunk,
            "gaps": gaps_of(chunk), "lead_in_count": start - first, "evaluation_count": end - start,
            "digest": sha256_digest(chunk), "as_of_utc_ms": 1790000000000}


def gaps_of(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out = []
    for a, b in zip(rows, rows[1:]):
        missing = (b["t_open_utc_ms"] - a["t_open_utc_ms"]) // H1 - 1
        if missing > 0:
            out.append({"start_inclusive_utc_ms": a["t_open_utc_ms"] + H1, "end_exclusive_utc_ms": b["t_open_utc_ms"],
                        "missing_bars": missing})
    return out


def target(role: str, text: str, pins: dict[str, Any] | None = None) -> dict[str, Any]:
    return {"role": role, "source_digest": sha(text), "source_text": text, "expected_entrypoint": None,
            "pins": dict(PINS if pins is None else pins)}


def make_job(mode: str, targets: list[dict[str, Any]], bars: dict[str, Any], *, name: str = "job",
             second_window: dict[str, Any] | None = None, perturbation: dict[str, int] | None = None,
             seed: int | None = None, budget: dict[str, Any] | None = None, preferred: str = "DEFINITION_FILE",
             allow_definition_file: bool = True) -> dict[str, Any]:
    job_budget = {"cpu_ms": 30000, "wall_ms": 60000, "memory_bytes": 536870912, "output_bytes": 16777216,
                  "inline_rows_max": 2000, "inline_bytes_max": 262144, "stdout_bytes": 8192, "stderr_bytes": 8192}
    job_budget.update(budget or {})
    job = {
        "schema_version": "ai_native.preview_job.v1",
        "preview_id": S3.rid("vt" if mode != "TARGET" else "pv", name),
        "analysis_id": S3.rid("an", name), "attempt_id": S3.rid("ana", name), "attempt_ordinal": 1, "fencing_token": 1,
        "workspace_id": "ws-main", "mode": mode, "targets": targets, "bars": bars, "seed": seed, "budget": job_budget,
        "loader": {"preferred": preferred, "allow_definition_file": allow_definition_file},
        "issued_at_utc_ms": 1790000000000,
    }
    if second_window is not None:
        job["second_window"] = second_window
    if perturbation is not None:
        job["perturbation"] = perturbation
    return job


def run_inproc(job: dict[str, Any] | None, artifact_dir: Path | None = None, **opts: Any) -> dict[str, Any]:
    from ai_native_preview import run_preview

    options = run_preview.Options(apply_rlimits=False, install_alarm=opts.pop("install_alarm", False),
                                  artifact_dir=artifact_dir)
    return run_preview.run(job, options=options, **opts)


def run_cli(job: dict[str, Any] | Path, *extra: str, env: dict[str, str] | None = None, timeout: float = 120,
            python: str | None = None) -> tuple[int, dict[str, Any] | None, subprocess.CompletedProcess, Path]:
    tmp = Path(tempfile.mkdtemp(prefix="ai-native-preview-"))
    job_path = job if isinstance(job, Path) else tmp / "job.json"
    if not isinstance(job, Path):
        job_path.write_text(json.dumps(job), encoding="utf-8")
    out = tmp / "result.json"
    cmd = [python or sys.executable, "-I", "-B", str(WORKER_ROOT / "preview.py"), "--job", str(job_path), "--out",
           str(out), "--artifact-dir", str(tmp / "artifacts"), *extra]
    full_env = dict(os.environ)
    full_env.update(env or {})
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, env=full_env, cwd=str(tmp))
    result = json.loads(out.read_text(encoding="utf-8")) if out.exists() else None
    return proc.returncode, result, proc, tmp


def artifact(result: dict[str, Any], key: str) -> dict[str, Any]:
    for a in result["artifacts"]:
        if a["artifact_key"] == key:
            return a
    raise KeyError(key)


def rows_of(result: dict[str, Any], key: str, tmp: Path | None = None) -> list[dict[str, Any]]:
    a = artifact(result, key)
    if a["storage"] == "STAGED":
        assert tmp is not None
        return [json.loads(line) for line in (tmp / a["staged_ref"]).read_text(encoding="utf-8").splitlines()]
    return a["inline_rows"]


def text_json(result: dict[str, Any], key: str, role: str = "CANDIDATE") -> Any:
    parts = sorted((r for r in artifact(result, key)["inline_rows"] if r["role"] == role), key=lambda r: r["part"])
    return json.loads("".join(r["json"] for r in parts))


def result_validator():
    from ai_native_preview.job import load_contract

    return load_contract().result_validator


def deterministic_view(result: dict[str, Any]) -> dict[str, Any]:
    keep = {k: result[k] for k in ("status", "terminal_reason", "failure", "coverage")}
    keep["artifacts"] = [{k: a[k] for k in ("artifact_key", "storage", "digest", "rows_count", "size_bytes", "truncated",
                                            "coverage")} for a in result["artifacts"]]
    keep["repro"] = {k: result["reproducibility"][k] for k in ("job_digest", "code_digest", "definitions_version",
                                                                "worker_digest", "seed")}
    return keep


# ------------------------------------------------------------ the reference


def upstream_definition_loader() -> Any:
    """``research_alpha_definition.py`` loaded by path, independently of loader_port."""
    spec = importlib.util.spec_from_file_location("preview_test_upstream_definition", DEFINITION_FILE)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)  # type: ignore[union-attr]
    return module.load_research_alpha_definition


def entry_of(text: str) -> str:
    for node in ast.parse(text).body:
        if isinstance(node, ast.Assign) and getattr(node.targets[0], "id", None) == "ALPHA_CONTRACT":
            return ast.literal_eval(node.value)["entrypoint"]
    raise AssertionError("no ALPHA_CONTRACT")


def reference_loop(text: str, rows: list[dict[str, Any]], pins: dict[str, Any], seed: int | None = None) -> list[float]:
    """The per-bar loop of research_child.py:1117-1147 (P17), written out for the test, warmup → 0.0."""
    import math

    entrypoint, contract = upstream_definition_loader()(text, expected_entrypoint=entry_of(text))
    market = {c: [float(r[c]) for r in rows] for c in ("open", "high", "low", "close", "volume")}
    required = list(contract["required_columns"])
    warmup = int(contract["warmup_bars"])
    signals: list[float] = []
    for index, row in enumerate(rows):
        if index < warmup:
            signals.append(0.0)
            continue
        start = max(0, index - warmup)
        context = {
            "schema_version": "research.imported-alpha-context.v1",
            "timestamp_utc_ms": row["t_open_utc_ms"],
            "bar_index": index,
            "history": {column: tuple(float(value) for value in market[column][start:index + 1]) for column in required},
            "parameters": dict(pins),
            "random_seed": seed,
        }
        output = entrypoint(context)
        if (not isinstance(output, dict) or output.get("schema_version") != "research.imported-signal-notional-output.v1"
                or set(output) != {"schema_version", "signal_notional"}):
            raise ValueError("E17 imported Alpha returned an invalid output contract")
        value = output.get("signal_notional")
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(float(value)) or abs(float(value)) > 1e12:
            raise ValueError("E17 imported Alpha returned an invalid signal notional")
        signals.append(float(value))
    return signals


def research_child_importable(python: str | None = None) -> bool:
    """``import portal_api.workers.research_child`` works (pydantic v2): its single-function path runs."""
    code = "import sys; sys.path.append(sys.argv[1]); import portal_api.workers.research_child"
    proc = subprocess.run([python or sys.executable, "-I", "-B", "-c", code, str(BACKEND_SRC)], capture_output=True,
                          text=True, timeout=120)
    return proc.returncode == 0


def backend_runtime_available(python: str | None = None) -> bool:
    """The full portal backend runtime: research_child and the portal_api.services package (jsonschema, …)."""
    code = ("import sys; sys.path.extend(sys.argv[1:]); import portal_api.workers.research_child as m; "
            "import portal_api.services.research_alpha_definition; assert callable(m._load_imported_entrypoint)")
    proc = subprocess.run([python or sys.executable, "-I", "-B", "-c", code, str(BACKEND_SRC), str(BACKEND_SRC.parents[1])],
                          capture_output=True, text=True, timeout=120)
    return proc.returncode == 0


def _definition_file_loads() -> bool:
    try:
        upstream_definition_loader()
        return True
    except Exception:  # noqa: BLE001 - e.g. AttributeError ast.Match on Python 3.9
        return False


DEFINITION_FILE_LOADS = _definition_file_loads()
needs_definition_file = unittest.skipUnless(
    DEFINITION_FILE_LOADS, "research_alpha_definition.py does not load on this Python (needs >= 3.10, ast.Match)")
NUMPY_HIDDEN = os.environ.get("AI_NATIVE_ANALYSIS_NO_NUMPY", "") not in ("", "0")
