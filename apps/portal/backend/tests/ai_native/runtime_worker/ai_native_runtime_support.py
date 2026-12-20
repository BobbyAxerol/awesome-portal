"""Shared helpers for the worker runtime tests (S11-B3; stdlib unittest only).

Works under ``python3 -I -B -m unittest discover -s <this dir> -t <this dir>``
and pytest. Puts the worker dir ``apps/portal/backend/src/portal_api/ai_native``
first on ``sys.path`` (as the launchers do). Every negative sandbox test runs
in its own child interpreter with a short timeout, bounded loops and no
network: a probe asks for a forbidden thing once (or a few times) and prints
what happened as one JSON line.
"""

from __future__ import annotations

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
    raise RuntimeError("repository root not found above the runtime tests")


REPO_ROOT = _repo_root()
WORKER_ROOT = REPO_ROOT / "apps" / "portal" / "backend" / "src" / "portal_api" / "ai_native"
if str(WORKER_ROOT) not in sys.path:
    sys.path.insert(0, str(WORKER_ROOT))

ANALYSIS_SAMPLES = REPO_ROOT / "packages" / "contracts" / "ai-native" / "analysis" / "samples"
PREVIEW_SAMPLES = REPO_ROOT / "packages" / "contracts" / "ai-native" / "preview" / "samples"
PROBE_TIMEOUT_S = 20


def run_probe(body: str, job_dir: Path, profile: str = "analysis_v1", enter: bool = True) -> dict[str, Any]:
    """Run ``body`` in a child ``python3 -I -B`` after entering the sandbox profile; the body sets ``out`` (a dict)."""
    prelude = (
        "import json, os, sys\n"
        f"sys.path.insert(0, {str(WORKER_ROOT)!r})\n"
        "from pathlib import Path\n"
        "from ai_native_runtime import exec as sandbox_exec\n"
        f"job_dir = Path({str(job_dir)!r})\n"
        "out = {}\n"
        + (f"out['entries'] = {{k: v['state'] for k, v in sandbox_exec.enter({profile!r}, job_dir).items()}}\n" if enter else "")
    )
    script = prelude + body + "\nprint(json.dumps(out))\n"
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "PYTHONHASHSEED": "0"}
    if os.environ.get("LD_LIBRARY_PATH"):
        env["LD_LIBRARY_PATH"] = os.environ["LD_LIBRARY_PATH"]
    done = subprocess.run([sys.executable, "-I", "-B", "-c", script], capture_output=True, text=True, timeout=PROBE_TIMEOUT_S, env=env)
    lines = [line for line in done.stdout.splitlines() if line.startswith("{")]
    if done.returncode != 0 or not lines:
        raise AssertionError(f"probe failed ({done.returncode}): {done.stderr[-2000:]}")
    return json.loads(lines[-1])


def temp_dir(prefix: str) -> Path:
    return Path(tempfile.mkdtemp(prefix=f"ai-native-s11b3-{prefix}-"))


def sample_job(name: str, analysis_id: str | None = None, attempt_id: str | None = None) -> dict[str, Any]:
    job = json.loads((ANALYSIS_SAMPLES / f"job.{name}.json").read_text(encoding="utf-8"))
    if analysis_id:
        job["analysis_id"] = analysis_id
    if attempt_id:
        job["attempt_id"] = attempt_id
    return job


def result_validator():
    from ai_native_analysis.job import load_contract  # noqa: PLC0415

    return load_contract().result_validator
