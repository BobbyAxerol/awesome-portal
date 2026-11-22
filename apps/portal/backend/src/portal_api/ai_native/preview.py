"""Launcher of the AI Native preview sandbox, safe under ``python3 -I`` (DX-119).

``-I`` drops the current directory and the script directory from ``sys.path``.
This file puts exactly two trusted, operator-chosen paths on it:

* its own directory (``portal_api/ai_native``), so ``ai_native_preview`` and
  the S3 helpers ``ai_native_analysis.{limits,digests,artifacts,validator}``
  import by name;
* ``apps/portal/backend/src`` (appended, never first), so the RESEARCH_CHILD
  loader strategy can ``import portal_api.workers.research_child`` when the
  interpreter is the portal backend runtime (``AI_NATIVE_PREVIEW_PYTHON``).

Usage: ``python3 -I -B apps/portal/backend/src/portal_api/ai_native/preview.py
--job JOB.json --out RESULT.json --artifact-dir DIR [--no-rlimit]``.

status: PROPOSED · BASELINE_RECEIVED 7818d563 (S4-C1, 2026-10-23)
"""

import os
import sys

_HERE = os.path.dirname(os.path.abspath(__file__))
_BACKEND_SRC = os.path.dirname(os.path.dirname(_HERE))
sys.path.insert(0, _HERE)
if _BACKEND_SRC not in sys.path:
    sys.path.append(_BACKEND_SRC)

from ai_native_preview.run_preview import main  # noqa: E402

if __name__ == "__main__":
    sys.exit(main())
