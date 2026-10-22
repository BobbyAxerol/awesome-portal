"""AI Native preview sandbox (ANX-04, DX-119…DX-123).

Runs one imported-alpha source (a workspace revision or a proposal candidate)
over a bounded bar window, through the EXACT upstream loader, and writes one
result document in the S3 ``ai_native.analysis_result.v1`` shape. Modes:
TARGET, OVERLAP, PREFIX_INVARIANCE, REFACTOR_PARITY (E2 receipts, exact
string equality). Every output is "Preview — not a QuantBT result".

It never ``exec``s source itself: the alpha runs only inside the restricted
namespace the upstream loader builds (``loader_port``). It never imports
numpy or the S3 analysis kinds; it reuses only the S3 helper modules
``ai_native_analysis.{limits,digests,artifacts,validator}``. Standard library
only, Python ≥ 3.10 (``research_alpha_definition.py`` uses ``ast.Match``).

status: PROPOSED · BASELINE_RECEIVED 7818d563 (S4-C1, 2026-10-23)
"""

from __future__ import annotations

import os

PACKAGE_NAME = "ai_native_preview"
PACKAGE_VERSION = "0.1.0"
JOB_SCHEMA_VERSION = "ai_native.preview_job.v1"
RESULT_SCHEMA_VERSION = "ai_native.analysis_result.v1"
DEFINITION_VERSION = "alpha_preview.v1"
LABEL = "Preview — not a QuantBT result"


def _import_s3_helpers_without_numpy() -> None:
    """Import the S3 package with numpy hidden, so this process never loads numpy.

    ``ai_native_analysis/__init__.py`` imports numpy unless
    ``AI_NATIVE_ANALYSIS_NO_NUMPY`` is set; the preview runtime must stay
    numpy-free (DX-119). The variable is restored afterwards. When the package
    was already imported by the host process (a shared test run) nothing changes.
    """
    previous = os.environ.get("AI_NATIVE_ANALYSIS_NO_NUMPY")
    os.environ["AI_NATIVE_ANALYSIS_NO_NUMPY"] = "1"
    try:
        import ai_native_analysis  # noqa: F401
    finally:
        if previous is None:
            os.environ.pop("AI_NATIVE_ANALYSIS_NO_NUMPY", None)
        else:
            os.environ["AI_NATIVE_ANALYSIS_NO_NUMPY"] = previous


_import_s3_helpers_without_numpy()

# ---- worker terminal reasons / failure codes (S4_COMMON §Error codes, worker part)
PREVIEW_LOADER_UNAVAILABLE = "PREVIEW_LOADER_UNAVAILABLE"
PREVIEW_SOURCE_REJECTED = "PREVIEW_SOURCE_REJECTED"
PREVIEW_OUTPUT_INVALID = "PREVIEW_OUTPUT_INVALID"
PREVIEW_RUNTIME_UNSUPPORTED = "PREVIEW_RUNTIME_UNSUPPORTED"
PREVIEW_PINS_INVALID = "PREVIEW_PINS_INVALID"
# failure.code refinements (terminal_reason stays one of the codes above)
PREVIEW_ENTRYPOINT_RAISED = "PREVIEW_ENTRYPOINT_RAISED"
PREVIEW_UPSTREAM_DRIFT = "PREVIEW_UPSTREAM_DRIFT"
PREVIEW_ENTRYPOINT_UNREADABLE = "PREVIEW_ENTRYPOINT_UNREADABLE"
SOURCE_DIGEST_MISMATCH = "SOURCE_DIGEST_MISMATCH"
BARS_DIGEST_MISMATCH = "BARS_DIGEST_MISMATCH"
BARS_INVALID = "INPUT_BARS_INVALID"


class PreviewError(Exception):
    """A typed preview failure (status FAILED).

    ``origin`` says who wrote ``detail``: ``UPSTREAM`` = the message of the
    upstream loader or output check, verbatim; ``PREVIEW_WORKER`` = this package.
    """

    def __init__(self, terminal: str, detail: str, *, code: str | None = None, origin: str = "PREVIEW_WORKER"):
        super().__init__(f"{terminal}: {detail}")
        self.terminal = terminal
        self.code = code or terminal
        self.detail = (detail or self.code)[:500]
        self.origin = origin
        self.strategy: str | None = None  # loader strategy that refused, when the loader refused
        self.notes: list[str] = []


__all__ = [
    "PACKAGE_NAME", "PACKAGE_VERSION", "JOB_SCHEMA_VERSION", "RESULT_SCHEMA_VERSION", "DEFINITION_VERSION", "LABEL",
    "PreviewError",
]
