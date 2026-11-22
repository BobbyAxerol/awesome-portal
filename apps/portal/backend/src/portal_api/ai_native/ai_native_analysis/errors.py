"""Typed worker failures. Every failure the worker can report has a code.

Two levels, as the S3-B1 result contract uses them: ``terminal_reason`` (a
general reason code on the attempt) and ``failure.code`` (the specific cause,
with a one-line ``detail``). The worker never puts a traceback, a path or a
value from the job into a detail: anything unexpected is reported as
``WORKER_INTERNAL_ERROR`` with the exception class name only.
"""

from __future__ import annotations

# ---- terminal_reason codes
JOB_INVALID = "JOB_INVALID"
JOB_UNREADABLE = "JOB_UNREADABLE"
INPUT_DIGEST_MISMATCH = "INPUT_DIGEST_MISMATCH"
BARS_INVALID = "INPUT_BARS_INVALID"
PARAMETERS_INVALID = "PARAMETERS_INVALID"
KIND_UNSUPPORTED = "ANALYSIS_KIND_UNSUPPORTED"
DEFINITION_VERSION_UNSUPPORTED = "DEFINITION_VERSION_UNSUPPORTED"
FORMULA_INVALID = "ANALYSIS_FORMULA_INVALID"
FORMULA_EVALUATION_FAILED = "FORMULA_EVALUATION_FAILED"
WALL_TIME_LIMIT = "WALL_TIME_LIMIT"
CPU_TIME_LIMIT = "CPU_TIME_LIMIT"
MEMORY_LIMIT = "MEMORY_LIMIT"
OUTPUT_CAP_REACHED = "OUTPUT_CAP_REACHED"
CANCELLED = "CANCELLED"
WORKER_INTERNAL_ERROR = "WORKER_INTERNAL_ERROR"

# ---- failure.code (specific causes)
CODE_MISMATCH = "CODE_DIGEST_MISMATCH"
BARS_DIGEST_MISMATCH = "BARS_DIGEST_MISMATCH"
FORMULA_NAME_NOT_ALLOWED = "FORMULA_NAME_NOT_ALLOWED"
FORMULA_CALL_NOT_ALLOWED = "FORMULA_CALL_NOT_ALLOWED"
# failure codes shared with the S3-B1 static check (analysis/formula.ts)
FORMULA_SYNTAX = "FORMULA_SYNTAX"
FORMULA_ATTRIBUTE_NOT_ALLOWED = "FORMULA_ATTRIBUTE_NOT_ALLOWED"
FORMULA_TOKEN_NOT_ALLOWED = "FORMULA_TOKEN_NOT_ALLOWED"
FORMULA_TOO_LARGE = "FORMULA_TOO_LARGE"
FORMULA_TOO_DEEP = "FORMULA_TOO_DEEP"
FORMULA_ARGUMENTS_INVALID = "FORMULA_ARGUMENTS_INVALID"
FORMULA_DIVISION_BY_ZERO = "FORMULA_DIVISION_BY_ZERO"
FORMULA_DOMAIN_ERROR = "FORMULA_DOMAIN_ERROR"
FORMULA_NON_FINITE = "FORMULA_NON_FINITE"
FORMULA_SHAPE_MISMATCH = "FORMULA_SHAPE_MISMATCH"
FORMULA_LOOKAHEAD_FORBIDDEN = "FORMULA_LOOKAHEAD_FORBIDDEN"

# ---- not_persisted_reason codes
NP_TIMED_OUT = "TIMED_OUT_BEFORE_WRITE"
NP_OUTPUT_CAP = "OUTPUT_CAP_REACHED"
NP_WRITE_FAILED = "STAGING_WRITE_FAILED"

_FORMULA_STATIC = {FORMULA_NAME_NOT_ALLOWED, FORMULA_CALL_NOT_ALLOWED, FORMULA_SYNTAX, FORMULA_ATTRIBUTE_NOT_ALLOWED,
                   FORMULA_TOKEN_NOT_ALLOWED, FORMULA_TOO_LARGE, FORMULA_TOO_DEEP, FORMULA_ARGUMENTS_INVALID}
_FORMULA_RUNTIME = {FORMULA_DIVISION_BY_ZERO, FORMULA_DOMAIN_ERROR, FORMULA_NON_FINITE, FORMULA_SHAPE_MISMATCH,
                    FORMULA_LOOKAHEAD_FORBIDDEN}


class AnalysisError(Exception):
    """A typed, user-explainable failure (status FAILED)."""

    def __init__(self, code: str, detail: str, terminal: str | None = None):
        super().__init__(f"{code}: {detail}")
        self.code = code
        self.detail = (detail or code)[:500]
        if terminal is None:
            if code in _FORMULA_STATIC:
                terminal = FORMULA_INVALID
            elif code in _FORMULA_RUNTIME:
                terminal = FORMULA_EVALUATION_FAILED
            elif code in (CODE_MISMATCH, BARS_DIGEST_MISMATCH):
                terminal = INPUT_DIGEST_MISMATCH
            else:
                terminal = code
        self.terminal = terminal


class BudgetExceeded(BaseException):
    """A budget stop (status TIMED_OUT or CANCELLED). Partial work stays available.

    A ``BaseException`` (like ``KeyboardInterrupt``) on purpose: no
    ``except Exception`` anywhere can turn a timeout or a cancellation into
    FAILED; only handlers that name it catch it.
    """

    code = WALL_TIME_LIMIT
    status = "TIMED_OUT"

    def __init__(self, detail: str = ""):
        super().__init__(detail)
        self.detail = detail or self.code


class WallTimeout(BudgetExceeded):
    code = WALL_TIME_LIMIT


class CpuTimeout(BudgetExceeded):
    code = CPU_TIME_LIMIT


class Cancelled(BudgetExceeded):
    code = CANCELLED
    status = "CANCELLED"
