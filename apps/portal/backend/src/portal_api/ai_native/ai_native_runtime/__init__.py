"""AI Native worker runtime (S11-B3): sandbox profiles, the file staging
transport worker and the staging cleanup tool.

* ``sandbox`` — the ``analysis_v1`` / ``preview_v1`` profiles of
  ``config/sandbox.json`` (non-root uid, no egress, read-only mounts, pids /
  memory / CPU / wall) applied to one worker process where the host allows:
  ``RLIMIT_NPROC`` and ``RLIMIT_CORE``, a non-root identity when started as
  root, and an in-process audit guard (``sys.addaudithook``) that refuses
  sockets, process creation, native library loading and writes outside the
  job directory. Every limit is reported; the container stays NOT_PROVEN
  here (BR-38 / BR-46 / F6-10).
* ``transport`` — the worker side of the control-api file staging transport
  (``apps/control-api/src/ai-native/analysis/file-transport.ts``, BR-36 /
  F6-01): heartbeat, claim, run under the sandbox, RUNNING and result
  markers, cancel and wall kill.
* ``cleanup`` — orphan / staging cleanup, dry run by default, age and size
  caps, never workspace data (BR-107).
* ``package_check`` — the packaging manifest check of this directory
  (``pyproject.toml`` beside the launchers, BR-47 / F6-09).

Standard library only, Python ≥ 3.10 (``package_check`` uses ``tomllib`` on
3.11 and its own reader of the manifest's TOML subset on 3.10). It never
opens a network connection, never reads a secret and never installs anything.

status: PROPOSED · BASELINE_RECEIVED 7818d563 (S11-B3, 2026-10-25)
"""

from __future__ import annotations

PACKAGE_NAME = "ai_native_runtime"
PACKAGE_VERSION = "0.1.0"

__all__ = ["PACKAGE_NAME", "PACKAGE_VERSION"]
