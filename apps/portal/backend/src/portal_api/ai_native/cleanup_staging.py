"""Launcher of the AI Native staging / orphan cleanup tool (S11-B3, BR-107), safe under ``python3 -I``.

Dry run unless ``--apply``; never touches finalized artifacts (workspace
data). Usage: ``python3 -I -B cleanup_staging.py --root ARTIFACT_ROOT
[--min-age-hours 72] [--max-entries 500] [--max-bytes 1073741824] [--apply]``.

status: PROPOSED · BASELINE_RECEIVED 7818d563 (S11-B3, 2026-10-25)
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from ai_native_runtime.cleanup import main  # noqa: E402

if __name__ == "__main__":
    sys.exit(main())
