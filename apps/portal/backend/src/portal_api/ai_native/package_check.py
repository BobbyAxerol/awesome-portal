"""Launcher of the packaging manifest check of this directory (S11-B3, BR-47 / F6-09), safe under ``python3 -I``.

Checks ``pyproject.toml`` (beside this file) against the tree: every declared
package exists with its ``__init__.py``, every package-data file exists,
every launcher is shipped, nothing undeclared would ship; prints the file
list with sha256 digests. Usage: ``python3 -I -B package_check.py [--json]``.

status: PROPOSED · BASELINE_RECEIVED 7818d563 (S11-B3, 2026-10-25)
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from ai_native_runtime.package_check import main  # noqa: E402

if __name__ == "__main__":
    sys.exit(main())
