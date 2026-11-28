"""Launcher that is safe under ``python3 -I`` (isolated mode).

``-I`` removes the current directory and the script directory from
``sys.path``, so ``python3 -I -m ai_native_analysis.run_job`` cannot find the
package. This file puts exactly its own directory (the worker package root,
a trusted path chosen by the operator) at the front of ``sys.path`` and runs
the CLI. Usage: ``python3 -I apps/portal/backend/src/portal_api/ai_native/worker.py
--job JOB.json --out RESULT.json [--artifact-dir DIR] [--no-rlimit]``.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from ai_native_analysis.run_job import main  # noqa: E402

if __name__ == "__main__":
    sys.exit(main())
