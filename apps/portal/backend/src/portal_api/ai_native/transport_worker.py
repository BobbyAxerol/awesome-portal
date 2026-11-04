"""Launcher of the AI Native file staging transport worker (S11-B3, BR-36 / F6-01), safe under ``python3 -I``.

Puts exactly its own directory on ``sys.path`` and runs
``ai_native_runtime.transport``: heartbeat, claim a job of
``<root>/transport/jobs``, run it under its sandbox profile, write the
RUNNING and result markers, honour cancel files and the wall limit. Usage:
``python3 -I -B transport_worker.py --root ARTIFACT_ROOT [--python python3]
[--preview-python PY] [--worker-id ID] [--once] [--max-jobs N]``.

status: PROPOSED · BASELINE_RECEIVED 7818d563 (S11-B3, 2026-10-25)
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from ai_native_runtime.transport import main  # noqa: E402

if __name__ == "__main__":
    sys.exit(main())
