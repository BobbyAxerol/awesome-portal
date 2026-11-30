"""AI Native analysis worker (ANX-03, DX-91 / DX-98).

Executes one declared analysis job (CANDLE_FEATURES, EPISODES, EVENT_STUDY,
FORMULA) read from a JSON file and writes one result JSON file. It never
opens a network connection, never reads secrets, never runs a registered
alpha, never installs packages and never executes model-written code: the
only "code" a job carries is a declared definition id plus parameters.

Standard library only. numpy is optional (``AI_NATIVE_ANALYSIS_NO_NUMPY=1``
hides it) and is used solely for element-wise IEEE operations whose results
are bit-identical to the pure-Python path, so digests never depend on numpy.

status: PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22)
"""

from __future__ import annotations

import os

PACKAGE_NAME = "ai-native-analysis-py"
#: S11-K1 (C-L10): 0.1.1 = the S11-C1 label cutoff conformance fix (t_open + interval_ms <= cutoff, the shared
#: episodes.v1 / event_study.v1 rule of the TS engine); the definitions keep their v1 ids. Results carry it in
#: ``reproducibility.worker_version``, so a result of the S10 worker (0.1.0) is distinguishable.
PACKAGE_VERSION = "0.1.1"
RESULT_SCHEMA_VERSION = "ai_native.analysis_result.v1"
JOB_SCHEMA_VERSION = "ai_native.analysis_job.v1"


#: Numeric libraries never spawn their own thread pools (guide §19.3).
THREAD_ENV = ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "NUMEXPR_NUM_THREADS", "VECLIB_MAXIMUM_THREADS")


def _load_numpy():
    for name in THREAD_ENV:
        os.environ.setdefault(name, "1")
    if os.environ.get("AI_NATIVE_ANALYSIS_NO_NUMPY", "") not in ("", "0"):
        return None
    try:  # pragma: no cover - depends on the host
        import numpy  # type: ignore

        return numpy
    except Exception:  # pragma: no cover
        return None


NUMPY = _load_numpy()

__all__ = [
    "PACKAGE_NAME",
    "PACKAGE_VERSION",
    "RESULT_SCHEMA_VERSION",
    "JOB_SCHEMA_VERSION",
    "NUMPY",
]
