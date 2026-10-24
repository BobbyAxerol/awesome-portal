"""Launcher of the AI Native worker sandbox (S11-B3, BR-38 / BR-46 / F6-10), safe under ``python3 -I``.

Puts exactly its own directory (the worker package root, an operator-chosen
path) on ``sys.path`` and runs ``ai_native_runtime.exec``: the profile of
``ai_native_runtime/config/sandbox.json`` is applied to this process, then
the named launcher (``worker.py`` or ``preview.py`` of this directory) runs in
it. Usage: ``python3 -I -B sandbox_exec.py --profile analysis_v1 --job-dir DIR
-- worker.py --job JOB.json --out RESULT.json --artifact-dir DIR``.

status: PROPOSED · BASELINE_RECEIVED 7818d563 (S11-B3, 2026-10-25)
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from ai_native_runtime.exec import main  # noqa: E402

if __name__ == "__main__":
    sys.exit(main())
