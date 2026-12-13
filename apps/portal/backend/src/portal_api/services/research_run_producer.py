"""P10's bounded Portal-side executor for the one installed Delta adapter.

The Control API owns browser admission, PostgreSQL intent identity and the
private signed hop.  This service owns none of those things.  It receives an
already-validated opaque P10 request from the durable worker, verifies the
immutable P08 snapshot identity again, creates a short-lived IS+OOS-only tape,
then invokes the existing P06 isolated child.

In particular this is *not* a generic strategy launcher: an imported Alpha
source never becomes executable merely because it is ACTIVE.  P10 supports the
single server-installed ``p04.delta-rsi.v1`` qualification adapter only.
"""

from __future__ import annotations

import asyncio
import errno
import hashlib
import json
import logging
import math
import os
import re
import shutil
import time
from dataclasses import dataclass, field, replace
from decimal import Decimal, InvalidOperation, ROUND_CEILING, ROUND_HALF_EVEN
from pathlib import Path
from collections.abc import Mapping
from typing import Any

import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq
from pydantic import ValidationError

from portal_api.domain.research_delta_wfo_profile import (
    DELTA_WFO_CPU_SECONDS,
    DELTA_WFO_OPTUNA_TRIALS,
    DELTA_WFO_PROFILE_DIGEST,
    DELTA_WFO_PROFILE_ID,
    DeltaWfoPreviewLongMisconfigured,
    delta_wfo_admitted_trials,
    delta_wfo_preview_long_enabled,
)
from portal_api.domain.research_run_producer import ResearchRunProducerRequest, sibling_pins
from portal_api.domain.research_delta_wfo_v2_profile import DELTA_WFO_V2_PROFILE_ID, DELTA_WFO_V2_PROFILE_DIGEST, temporal_controls
from portal_api.domain.research_delta_causal_inner_profile import DELTA_CAUSAL_INNER_PROFILE_ID, DELTA_CAUSAL_INNER_PROFILE_DIGEST, causal_inner_controls
from portal_api.domain.research_full02_profiles import (
    DELTA_PER_FOLD_DECAY_PROFILE_ID, DELTA_PER_FOLD_DECAY_PROFILE_DIGEST,
    DELTA_THREE_WINDOW_OPTIMIZED_PROFILE_ID, DELTA_THREE_WINDOW_OPTIMIZED_PROFILE_DIGEST,
    per_fold_decay_controls, full02_profile_enabled,
)
from portal_api.domain.research_full03_profiles import (
    full03_recipe, full03_controls, full03_execution_binding, full03_profile_enabled,
)
from portal_api.domain.research_whatif_profile import WHATIF_PROFILE_DIGEST, WHATIF_PROFILE_ID
from portal_api.domain.research_vn_observed_fixed_profile import vn_source_instant, vn_observed_fixed_enabled
from portal_api.serialization import canonicalize
from portal_api.services.data_catalog import DataCatalogError, SnapshotStore
from portal_api.services.research_preflight_snapshot import (
    normalize_q130_symbol_alias,
    resolve_q130_symbol_candidates,
)
from portal_api.services.research_supervisor import (
    DELTA_WFO_CHILD_LIMITS,
    DELTA_WFO_PREVIEW_LONG_CHILD_LIMITS,
    IMPORTED_ALPHA_CHILD_LIMITS,
    DeltaWfoChildReceipt,
    PinnedAuditChildReceipt,
    ImportedAlphaChildReceipt,
    IsolatedResearchSupervisor,
    ResearchChildLimits,
    ResearchChildReceipt,
    ResearchSupervisorError,
)
from portal_api.services.research_progress import ResearchProgressJournal
from portal_api.services.research_imported_source import ResearchImportedSourceClient, ResearchImportedSourceError


# The WFO child's validated QuantBT output is copied here, beside (not
# inside) the ``<run_id>`` engine directory the durable worker stages into its
# bundle.  The worker's P05/RS-02 retention reads it, then removes the whole
# engine root.  It is never a browser-visible artifact.
WFO_SOURCE_DIRNAME = ".p10-wfo-source"


def delta_wfo_enabled() -> bool:
    """W1 flag: default off, and meaningless without P05 retained artifacts."""

    def flag(name: str) -> bool:
        return os.getenv(name, "false").strip().lower() == "true"

    return flag("PORTAL_FEATURE_RESEARCH_WFO_PROFILE") and flag("PORTAL_FEATURE_RESEARCH_RETAINED_ARTIFACTS")


def whatif_enabled() -> bool:
    """W5a A10c flag: the what-if diagnostic rides on the WFO lane."""

    return delta_wfo_enabled() and os.getenv("PORTAL_FEATURE_RESEARCH_WHATIF", "false").strip().lower() == "true"


class ResearchRunProducerError(RuntimeError):
    """A bounded producer failure, safe for the durable worker to classify."""

    def __init__(self, message: str, *, code: str = "ENGINE_ERROR") -> None:
        super().__init__(message)
        self.code = code


def _storage_exhausted(exc: BaseException) -> bool:
    """Classify bounded Arrow/Python disk exhaustion without exposing paths."""

    if isinstance(exc, OSError) and exc.errno in (errno.ENOSPC, errno.EDQUOT):
        return True
    # ArrowIOError is an OSError with errno=None on the pinned PyArrow wheel.
    return isinstance(exc, (OSError, pa.ArrowException)) and bool(
        re.search(r"(?:\[errno (?:28|122)\]|no space left on device|disk quota exceeded)", str(exc), re.I)
    )


@dataclass(frozen=True, slots=True)
class TapeWindowCounts:
    """Measured rows copied into the confined child tape by P10.

    Counts are deliberately split by semantic time role.  They attest the
    derived tape, not physical Parquet row-group I/O: Arrow may have had to
    read a neighbouring row group before P10 removed rows at the holdout
    boundary.  P14 publishes that physical-I/O limitation explicitly.
    """

    warmup_bars: int
    warmup_start: pd.Timestamp | None
    is_bars: int
    outer_oos_bars: int

    @property
    def total_bars(self) -> int:
        return self.warmup_bars + self.is_bars + self.outer_oos_bars


def _utc_timestamp(value: object, *, label: str) -> pd.Timestamp:
    try:
        timestamp = pd.Timestamp(value)
    except (TypeError, ValueError) as exc:
        raise ResearchRunProducerError(f"P10 {label} is invalid") from exc
    if timestamp.tzinfo is None:
        timestamp = timestamp.tz_localize("UTC")
    return timestamp.tz_convert("UTC")


def _sha256_file(path: Path) -> str:
    """Hash a sealed snapshot without materialising it in worker memory."""

    digest = hashlib.sha256()
    try:
        with path.open("rb") as handle:
            while chunk := handle.read(1024 * 1024):
                digest.update(chunk)
    except OSError as exc:
        raise ResearchRunProducerError("P10 immutable preflight snapshot is unavailable") from exc
    return digest.hexdigest()


def _sha256_canonical_json(value: object) -> str:
    """Hash a public, bounded P14 fact with the same canonical bytes as P11."""

    try:
        encoded = json.dumps(canonicalize(value), sort_keys=True, separators=(",", ":")).encode("utf-8")
    except (TypeError, ValueError) as exc:
        raise ResearchRunProducerError("P14 source fact is not serializable") from exc
    return hashlib.sha256(encoded).hexdigest()


def parameter_bundle_digest(parameters: dict[str, Any]) -> str:
    """sha256 of a parameter bundle's canonical JSON (the P14 digest rule).

    Screen 03's hand-off cursor and every fold selection carry this digest,
    so a fixed P04 bundle matches its P14 ``parameter_bundle_digest``.
    """

    return _sha256_canonical_json(dict(parameters))


def _short_objective(value: str | None) -> str:
    """Three decimals for the tqdm line; the exact value stays on the event."""

    if value is None:
        return "—"
    return format(Decimal(value).quantize(Decimal("0.001"), rounding=ROUND_HALF_EVEN), "f")


class LiveStudyProgress:
    """Map the P06 child's live Optuna records onto P11 events (CG-P06-02).

    Every number here is a source observation: the trial number, state and
    objective come from the child's Optuna callback and CPU seconds from the
    child's own rusage. The ETA is the remaining search time at the observed
    trial rate, published only while trials remain; nothing is estimated for
    the retention and seal steps after the study. A repeated or out-of-range
    trial is ignored, never re-counted.
    """

    def __init__(
        self,
        progress: Any,
        *,
        trials_declared: int,
        cpu_cap_seconds: int,
        clock: Any = time.monotonic,
        per_fold: bool = False,
    ) -> None:
        self._progress = progress
        self._declared = trials_declared
        self._cpu_cap = cpu_cap_seconds
        self._clock = clock
        self._started = clock()
        self._last_trial = 0
        self._pruned = 0
        self._last_budget_pct = -1
        self._per_fold = per_fold

    @property
    def trials_observed(self) -> int:
        return self._last_trial

    def __call__(self, record: dict[str, Any]) -> None:
        trial = record.get("trial")
        if not isinstance(trial, int) or isinstance(trial, bool) or trial <= self._last_trial or trial > self._declared:
            return
        state = record.get("state")
        if state not in {"COMPLETE", "PRUNED", "INFEASIBLE", "FAILED"}:
            return
        objective = record.get("objective")
        best = record.get("best_objective")
        self._last_trial = trial
        if state != "COMPLETE":
            self._pruned += 1
        elapsed = max(0.0, self._clock() - self._started)
        remaining = self._declared - trial
        eta = math.ceil(elapsed / trial * remaining) if remaining > 0 and trial > 0 else None
        # Source-observed cumulative study throughput, not a browser clock or
        # an instantaneous/rolling rate. The decimal is bounded for the wire.
        rate = format(trial / elapsed, ".9f").rstrip("0").rstrip(".") if elapsed > 0 and math.isfinite(elapsed) else None
        if rate is not None and len(rate) > 24:
            rate = None
        tone = {"COMPLETE": "COMPLETE", "PRUNED": "INFO", "INFEASIBLE": "WARN", "FAILED": "ERROR"}[state]
        study_label = "per-fold studies" if self._per_fold else "global study"
        identities = {}
        if self._per_fold:
            for key in ("source_trial_id", "study_id"):
                value = record.get(key)
                if not isinstance(value, str) or re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,159}", value) is None:
                    raise ResearchRunProducerError("causal progress lacks actual source study/trial identity")
                identities[key] = value
        self._progress("trial_completed", {
            "study": "PER_FOLD_STUDY" if self._per_fold else "GLOBAL",
            **identities,
            "trial": trial,
            "state": state,
            "objective": objective,
            "best_objective": best,
            "eta_s": eta,
            "rate_trials_per_s": rate,
            "tqdm_line": (
                f"{study_label} · trial {trial}/{self._declared} · best IS Sharpe {_short_objective(best)}"
                f" · pruned {self._pruned}/{trial}"
            ),
            "console": {
                "tone": tone,
                "text": f"{'per-fold' if self._per_fold else 'global'} trial {trial} IS Sharpe={_short_objective(objective)} state={state}",
                "trial": trial,
            },
        })
        cpu = record.get("cpu_seconds")
        if isinstance(cpu, (int, float)) and not isinstance(cpu, bool) and math.isfinite(cpu) and cpu >= 0:
            tick = _cpu_budget_tick_payload(min(float(cpu), float(self._cpu_cap)), self._cpu_cap)
            if tick["pct"] != self._last_budget_pct:
                self._last_budget_pct = tick["pct"]
                self._progress("budget_tick", tick)


def _cpu_budget_tick_payload(used_cpu_seconds: float, cpu_cap_seconds: int) -> dict[str, Any]:
    """Render measured/enforced child CPU as the P11 core-minute budget fact."""

    if isinstance(used_cpu_seconds, bool) or not isinstance(used_cpu_seconds, (int, float)):
        raise ResearchRunProducerError("P11 child CPU usage is invalid")
    if isinstance(cpu_cap_seconds, bool) or not isinstance(cpu_cap_seconds, int) or cpu_cap_seconds < 1:
        raise ResearchRunProducerError("P11 child CPU cap is invalid")
    try:
        used_seconds = Decimal(str(used_cpu_seconds))
    except InvalidOperation as exc:
        raise ResearchRunProducerError("P11 child CPU usage is invalid") from exc
    if not used_seconds.is_finite() or used_seconds < 0:
        raise ResearchRunProducerError("P11 child CPU usage is invalid")

    cap_seconds = Decimal(cpu_cap_seconds)
    used_core_minutes = (used_seconds / Decimal(60)).quantize(Decimal("0.001"), rounding=ROUND_CEILING)
    cap_core_minutes = (cap_seconds / Decimal(60)).quantize(Decimal("0.001"), rounding=ROUND_CEILING)
    pct = int((used_seconds * Decimal(100) / cap_seconds).to_integral_value(rounding=ROUND_CEILING))
    return {
        "used": format(used_core_minutes, "f"),
        "cap": format(cap_core_minutes, "f"),
        "pct": min(100, max(0, pct)),
    }


def _timestamp_index_column(schema: pa.Schema) -> str:
    """Resolve the one Pandas index field from a sealed SnapshotStore parquet.

    P08 snapshots are written by :class:`SnapshotStore` with an explicit
    Pandas DatetimeIndex.  We deliberately read that metadata rather than
    guessing a user-controlled column name, and refuse a different layout
    rather than widening the child input surface.
    """

    raw_metadata = schema.metadata or {}
    raw_pandas = raw_metadata.get(b"pandas")
    if raw_pandas is None:
        raise ResearchRunProducerError("P10 immutable snapshot omits its Pandas index metadata")
    try:
        metadata = json.loads(raw_pandas.decode("utf-8"))
        fields = metadata["index_columns"]
    except (UnicodeDecodeError, KeyError, TypeError, ValueError) as exc:
        raise ResearchRunProducerError("P10 immutable snapshot has invalid Pandas index metadata") from exc
    if not isinstance(fields, list) or len(fields) != 1 or not isinstance(fields[0], str):
        raise ResearchRunProducerError("P10 immutable snapshot must have one timestamp index")
    name = fields[0]
    if name not in schema.names:
        raise ResearchRunProducerError("P10 immutable snapshot index is not present in its frame")
    if not pa.types.is_timestamp(schema.field(name).type):
        raise ResearchRunProducerError("P10 immutable snapshot index is not a timestamp")
    return name


@dataclass(frozen=True, slots=True)
class ResearchRunProducerExecutor:
    """Execute exactly one P10 Delta qualification under P06 confinement."""

    snapshots: SnapshotStore
    supervisor: IsolatedResearchSupervisor
    market_root: Path
    child_limits: ResearchChildLimits = field(default_factory=ResearchChildLimits)
    wfo_child_limits: ResearchChildLimits = DELTA_WFO_CHILD_LIMITS
    imported_child_limits: ResearchChildLimits = IMPORTED_ALPHA_CHILD_LIMITS
    imported_source_client: ResearchImportedSourceClient | None = None
    parent_retained_root: Path | None = None
    market_data_provider: Any = None

    def causal_planned_trials(self, request: ResearchRunProducerRequest) -> int:
        """Plan against the exact immutable snapshot before opening P11."""
        from portal_api.adapters.quantbt import QuantBTGateway
        research = request.research
        from portal_api.domain.research_native_profile import native_enabled, native_profile
        native = research.is_native_fixed
        if native and not native_enabled(research.execution_profile_id, dict(os.environ)):
            raise ResearchRunProducerError('native fixed recipe is not enabled', code='CAPABILITY_MISMATCH')
        row = full03_recipe(research.execution_profile_id, research.execution_profile_digest) if research.is_full03 else None
        decay = row["descriptor"]["optimization_schedule"] == "per_fold_decay" if row else research.execution_profile_id == DELTA_PER_FOLD_DECAY_PROFILE_ID
        if (row and row["descriptor"]["optimization_schedule"] not in {"per_fold_decay", "per_fold_causal"}) or (not row and research.execution_profile_id not in {DELTA_CAUSAL_INNER_PROFILE_ID, DELTA_PER_FOLD_DECAY_PROFILE_ID}):
            raise ResearchRunProducerError("causal trial planning requires its immutable profile")
        identity, _ = self.snapshots.describe(research.snapshot_id)
        frame_path = self.snapshots.snapshot_path(research.snapshot_id) / "frame.parquet"
        if identity.content_hash != research.snapshot_content_hash or _sha256_file(frame_path) != identity.content_hash:
            raise ResearchRunProducerError("causal trial planning snapshot binding changed")
        parquet = pq.ParquetFile(frame_path)
        index = pd.DatetimeIndex(parquet.read(columns=[_timestamp_index_column(parquet.schema_arrow)]).column(0).to_pandas())
        wf = research.requested_spec["walk_forward"]
        start = _utc_timestamp(wf["start"], label="walk-forward start")
        end = _utc_timestamp(wf["end_exclusive"], label="walk-forward end")
        if row:
            interval = pd.Timedelta(milliseconds=row["descriptor"]["source_clock"]["bar_interval_ms"])
            warmup_count = research.imported_search_binding["declaration"]["warmup_bars"] if research.is_imported_search else 300
            warmup = index[(index >= start - warmup_count * interval) & (index < start)]
            if len(warmup) != warmup_count or len(index[(index >= start - warmup_count * interval) & (index < end)]) > row["budgets"]["planning_max_bars"]:
                raise ResearchRunProducerError("FULL-03 immutable snapshot lacks 300 target-bar predecessors or exceeds its bar budget")
        controls = full03_controls(research.requested_spec, row) if row else per_fold_decay_controls(research.requested_spec) if decay else causal_inner_controls(research.requested_spec)
        from portal_api.domain.research_trial_budget import admitted_study_trials
        trial_count = admitted_study_trials(row, research.requested_spec['optuna_trials']) if row else 3
        plan = QuantBTGateway().walk_forward_fold_plan(index=index[(index >= start) & (index < end)], config_fields={
            **controls, "split_mode": wf["split_mode"],
            "optimization_mode": row["descriptor"]["optimization_mode"] if row else "mode_1_decay", "optimization_schedule": "per_fold_decay" if decay else "per_fold_causal", "optuna_trials": trial_count})
        outer = row["descriptor"]["fold_bounds"] if row else {"min": 2, "max": 16}
        inner = row["descriptor"].get("inner_constraints", {}).get("fold_bounds", {"min": 2, "max": 16}) if row else {"min": 2, "max": 16}
        nested_causal = not decay and (not row or "inner_constraints" in row["descriptor"])
        if not outer["min"] <= len(plan) <= outer["max"] or nested_causal and any(not inner["min"] <= len(fold["inner"] or []) <= inner["max"] for fold in plan):
            raise ResearchRunProducerError("causal inner immutable tape exceeds profile fold bounds")
        if row and trial_count * len(plan) > row["descriptor"]["max_total_trials"]:
            raise ResearchRunProducerError("FULL-03 total study trials exceed the exact recipe budget")
        return trial_count * len(plan)

    async def __call__(
        self,
        request_json: dict[str, Any],
        run_id: str,
        artifact_root: Path,
        *,
        progress_journal: ResearchProgressJournal | None = None,
    ) -> dict[str, Any]:
        try:
            request = ResearchRunProducerRequest.model_validate(request_json)
        except ValidationError as exc:
            raise ResearchRunProducerError("P10 durable request no longer satisfies its private contract") from exc
        if request.run_id != run_id:
            raise ResearchRunProducerError("P10 durable run identity does not match its worker envelope")
        # asyncio.to_thread cannot cancel its running child. Join its bounded
        # supervisor thread before the worker can mark the lease terminal or
        # retire scratch; otherwise it could delete a still-running child's
        # files and allow post-terminal writes.
        running = asyncio.create_task(
            asyncio.to_thread(self._execute_sync, request, artifact_root, progress_journal)
        )
        try:
            return await asyncio.shield(running)
        except asyncio.CancelledError:
            while not running.done():
                try:
                    await asyncio.shield(running)
                except asyncio.CancelledError:
                    continue
                except Exception:
                    break
            if running.done() and not running.cancelled():
                running.exception()  # Consume a child failure after cancellation.
            raise

    @staticmethod
    def _q130_account(requested_spec: Mapping[str, Any]) -> dict[str, Any] | None:
        """The QuantBT 1.3.0 account declaration of the request, or None when it declares none.

        Only the account/margin/fee keys count; `q130_mode` and `q130_symbols` select a protocol,
        not an account. An invalid declaration is a refusal here, never a silent default.
        """
        client = requested_spec.get("client")
        if not isinstance(client, Mapping) or client.get("engine_release_id") != "er_quantbt_130":
            return None
        config = requested_spec.get("optimization_config")
        if not isinstance(config, Mapping):
            return None
        keys = {key: value for key, value in config.items() if isinstance(key, str) and key.startswith("q130_")
                and key not in {"q130_mode", "q130_symbols", "q130_selector"}}
        if not keys:
            return None
        from portal_api.adapters.quantbt_130_runner import AccountMarginConfig

        try:
            account = AccountMarginConfig.from_mapping(keys)
            if account.margin_mode != "CROSS" or account.oms_mode != "NETTING":
                raise ValueError("the signal-notional account supports CROSS margin and NETTING only")
            return account.to_dict()
        except (TypeError, ValueError) as exc:
            raise ResearchRunProducerError(f"q130 account declaration is invalid: {exc}", code="CAPABILITY_MISMATCH") from exc

    @staticmethod
    def _q130_execution(requested_spec: Mapping[str, Any]) -> dict[str, Any] | None:
        """Extract QuantBT 1.3.0 route, mode, selector, symbols, and Mode 5 trial configuration."""
        client = requested_spec.get("client")
        if not isinstance(client, Mapping) or client.get("engine_release_id") != "er_quantbt_130":
            return None
        from portal_api.adapters.quantbt_130_runner import MODE5_SELECTORS_V130
        from portal_api.domain.research_run_producer import Q130_EXECUTABLE_IMPORTED_ROUTES, Q130_EXECUTABLE_MODES

        route = str(requested_spec.get("execution_route") or "signal_notional")
        if route not in Q130_EXECUTABLE_IMPORTED_ROUTES:
            raise ResearchRunProducerError(f"unsupported q130 execution route: {route!r}", code="CAPABILITY_MISMATCH")
        raw_route_params = requested_spec.get("route_params")
        route_params = dict(raw_route_params) if isinstance(raw_route_params, Mapping) else {}
        config = requested_spec.get("optimization_config")
        opt_cfg = config if isinstance(config, Mapping) else {}
        q130_mode = str(opt_cfg.get("q130_mode") or "standard")
        if q130_mode not in Q130_EXECUTABLE_MODES:
            raise ResearchRunProducerError(f"unsupported q130 mode: {q130_mode!r}", code="CAPABILITY_MISMATCH")
        q130_selector = opt_cfg.get("q130_selector")
        selector = str(q130_selector) if q130_selector is not None else "full_pareto_chebyshev"
        if selector not in MODE5_SELECTORS_V130:
            raise ResearchRunProducerError(f"unsupported q130 Mode 5 selector: {selector!r}", code="CAPABILITY_MISMATCH")
        trials = requested_spec.get("optuna_trials", 1)
        if not isinstance(trials, int) or isinstance(trials, bool) or not 1 <= trials <= 64:
            raise ResearchRunProducerError("q130 optuna_trials must be in 1..64", code="CAPABILITY_MISMATCH")
        if route == "signal_notional" and q130_mode == "standard" and trials == 1 and not route_params:
            return None
        data_cfg = requested_spec.get("data")
        primary_symbol = str(data_cfg.get("symbol") if isinstance(data_cfg, Mapping) else "") or "BTCUSDT"
        raw_symbols = opt_cfg.get("q130_symbols")
        top_symbols = requested_spec.get("symbols")
        if isinstance(raw_symbols, str) and raw_symbols.strip():
            symbols = [s.strip().upper() for s in raw_symbols.split(",") if s.strip()][:16]
        elif isinstance(top_symbols, list) and top_symbols:
            symbols = [str(s).strip().upper() for s in top_symbols if isinstance(s, str) and s.strip()][:16]
        else:
            symbols = [primary_symbol]
        if primary_symbol not in symbols:
            symbols = [primary_symbol, *symbols]
        symbols = list(dict.fromkeys(symbols))[:8]
        raw_overrides = requested_spec.get("parameter_space_overrides")
        overrides = [dict(row) for row in raw_overrides if isinstance(row, Mapping)] if isinstance(raw_overrides, list) else []
        return {
            "execution_route": route,
            "route_params": route_params,
            "symbol": primary_symbol,
            "q130_mode": q130_mode,
            "q130_selector": selector,
            "q130_symbols": symbols,
            "optuna_trials": trials,
            "parameter_space_overrides": overrides,
        }

    def _write_extra_symbol_tapes(
        self,
        *,
        requested_spec: Mapping[str, Any],
        q130_exec: Mapping[str, Any] | None,
        primary_tape_path: Path,
        job_directory: Path,
        end_exclusive: pd.Timestamp,
        snapshot_id: str | None = None,
    ) -> dict[str, Path]:
        """Materialize holdout-free sibling symbol parquets for portfolio, basket, and arbitrage routes."""
        if not q130_exec:
            return {}
        route = str(q130_exec.get("execution_route") or "signal_notional")
        q130_mode = str(q130_exec.get("q130_mode") or "standard")
        if route not in {"portfolio", "basket", "arbitrage"} and q130_mode != "portfolio_multi_symbol":
            return {}

        data_cfg = requested_spec.get("data") if isinstance(requested_spec.get("data"), Mapping) else {}
        dataset_id = str(data_cfg.get("dataset_id") or "")
        primary_symbol = str(data_cfg.get("symbol") or q130_exec.get("symbol") or "").strip().upper()
        timeframe = str(data_cfg.get("timeframe") or "1h")
        if not dataset_id or not primary_symbol:
            return {}

        primary_df = pd.read_parquet(primary_tape_path)
        if primary_df.empty:
            return {}
        query_start = pd.Timestamp(primary_df.index.min())
        q_start_utc = query_start.tz_convert("UTC") if query_start.tzinfo is not None else query_start.tz_localize("UTC")
        end_utc = end_exclusive.tz_convert("UTC") if end_exclusive.tzinfo is not None else end_exclusive.tz_localize("UTC")
        columns = tuple(str(col) for col in primary_df.columns)
        logger = logging.getLogger(__name__)
        extra_paths: dict[str, Path] = {}
        file_idx = 1

        # Stage 1: read sealed preflight sibling snapshots (preserves worker confinement with zero /data mount).
        if snapshot_id and re.fullmatch(r"dss_[0-9a-f]{32}", snapshot_id):
            manifest_path = self.snapshots.root / "q130-siblings" / f"{snapshot_id}.json"
            if manifest_path.is_file():
                try:
                    manifest_doc = json.loads(manifest_path.read_text(encoding="utf-8"))
                except (OSError, ValueError) as exc:
                    logger.warning("unreadable q130 sibling manifest for %s (%s)", snapshot_id, exc)
                    manifest_doc = None
                raw_symbols = manifest_doc.get("symbols") if isinstance(manifest_doc, Mapping) else None
                if isinstance(raw_symbols, Mapping) and raw_symbols:
                    manifest_refs: dict[str, tuple[str, str]] = {}
                    for raw_sym, meta in raw_symbols.items():
                        if not isinstance(raw_sym, str) or not isinstance(meta, Mapping):
                            continue
                        sub_sid = meta.get("snapshot_id")
                        sub_hash = meta.get("content_hash")
                        if (
                            isinstance(sub_sid, str)
                            and re.fullmatch(r"dss_[0-9a-f]{32}", sub_sid)
                            and isinstance(sub_hash, str)
                            and re.fullmatch(r"[0-9a-f]{64}", sub_hash)
                        ):
                            manifest_refs[raw_sym.strip().upper()] = (sub_sid, sub_hash)
                    avail_keys = sorted(manifest_refs.keys())
                    ordered = resolve_q130_symbol_candidates(
                        requested_spec=requested_spec,
                        primary_symbol=primary_symbol,
                        dataset_id=dataset_id,
                        available_symbols=avail_keys,
                        q130_symbols=list(q130_exec.get("q130_symbols") or []),
                    )
                    for extra_key in avail_keys:
                        if extra_key not in ordered:
                            ordered.append(extra_key)
                    primary_alias = normalize_q130_symbol_alias(primary_symbol, set(avail_keys))
                    for sym in ordered:
                        if sym in {primary_symbol, primary_alias} or sym in extra_paths:
                            continue
                        ref = manifest_refs.get(sym)
                        if ref is None:
                            continue
                        sub_sid, sub_hash = ref
                        try:
                            sub_identity, _ = self.snapshots.describe(sub_sid)
                            if sub_identity.content_hash != sub_hash:
                                logger.warning("q130 sibling snapshot %s hash mismatch", sub_sid)
                                continue
                            sub_frame_path = self.snapshots.snapshot_path(sub_sid) / "frame.parquet"
                            if not sub_frame_path.is_file() or _sha256_file(sub_frame_path) != sub_hash:
                                logger.warning("q130 sibling snapshot %s bytes hash mismatch", sub_sid)
                                continue
                            sub_df = pd.read_parquet(sub_frame_path)
                            if sub_df.empty or any(col not in sub_df.columns for col in columns):
                                continue
                            idx_utc = pd.DatetimeIndex(pd.to_datetime(sub_df.index, utc=True))
                            mask = (idx_utc >= q_start_utc) & (idx_utc < end_utc)
                            bounded_df = sub_df.loc[mask, list(columns)].copy()
                            if len(bounded_df) < 2:
                                continue
                            safe_name = re.sub(r"[^A-Za-z0-9._-]+", "_", sym)
                            out_path = job_directory / f"symbol_{file_idx}_{safe_name}.parquet"
                            bounded_df.to_parquet(out_path, index=True)
                            os.chmod(out_path, 0o600)
                            extra_paths[sym] = out_path
                            file_idx += 1
                            if len(extra_paths) >= 7:
                                break
                        except Exception as exc:
                            logger.warning("skipping q130 sibling snapshot %s (%s)", sym, exc)
                            continue

        # Stage 2: optional direct HMD provider fallback when enabled/injected (e.g. unit tests or in-process runs).
        provider = self.market_data_provider
        if provider is None and os.getenv("PORTAL_HISTORICAL_DATA_MODE", "disabled").strip().lower() in {"optional", "required"}:
            try:
                from portal_api.main import _default_provider
                provider = _default_provider()
            except Exception:
                provider = None
        if provider is None or len(extra_paths) >= 7:
            return extra_paths

        available_symbols: list[str] = []
        try:
            from portal_api.services.research_dataset_catalog import build_research_dataset_catalog
            catalog = build_research_dataset_catalog(provider)
            ds_entry = next((ds for ds in catalog.get("datasets", []) if ds.get("dataset_id") == dataset_id), None)
            if isinstance(ds_entry, dict):
                available_symbols = [
                    str(item["symbol"]).upper()
                    for item in ds_entry.get("symbols", {}).get("items", [])
                    if isinstance(item, dict) and item.get("symbol")
                ]
        except Exception:
            available_symbols = []

        avail_set = set(available_symbols)
        resolved = resolve_q130_symbol_candidates(
            requested_spec=requested_spec,
            primary_symbol=primary_symbol,
            dataset_id=dataset_id,
            available_symbols=available_symbols,
            q130_symbols=list(q130_exec.get("q130_symbols") or []),
        )
        primary_alias = normalize_q130_symbol_alias(primary_symbol, avail_set)

        from portal_api.adapters.market_data import MarketDataQuery
        for sym in resolved[:8]:
            if sym in {primary_symbol, primary_alias} or sym in extra_paths:
                continue
            try:
                loaded = provider.load(
                    MarketDataQuery(
                        dataset_id=dataset_id,
                        symbol=sym,
                        timeframe=timeframe,
                        start=q_start_utc,
                        end_exclusive=end_utc,
                        columns=columns,
                    )
                )
                sub_frame = loaded.frame.loc[:, list(columns)].copy()
                if len(sub_frame) < 2:
                    continue
                safe_name = re.sub(r"[^A-Za-z0-9._-]+", "_", sym)
                out_path = job_directory / f"symbol_{file_idx}_{safe_name}.parquet"
                sub_frame.to_parquet(out_path, index=True)
                os.chmod(out_path, 0o600)
                extra_paths[sym] = out_path
                file_idx += 1
                if len(extra_paths) >= 7:
                    break
            except Exception as exc:
                logger.warning(
                    "skipping sibling symbol %s for multi-symbol q130 tape (%s)", sym, exc
                )
                continue
        return extra_paths

    def retire_terminal_scratch(
        self, *, job_id: str, run_id: str, worker_attempt_id: str, lease_epoch: int
    ) -> bool:
        """Worker-only cleanup after an exact durable terminal transition."""
        return self.supervisor.retire_terminal_scratch(
            job_id=job_id,
            run_id=run_id,
            worker_attempt_id=worker_attempt_id,
            lease_epoch=lease_epoch,
        )

    async def execute_with_progress(
        self,
        request_json: dict[str, Any],
        run_id: str,
        artifact_root: Path,
        progress_journal: ResearchProgressJournal,
    ) -> dict[str, Any]:
        """Explicit P11 hook; plain test executors retain the three-arg API.

        Keeping this separate means a generic/mocked executor cannot acquire
        implied progress authority merely because P11 is enabled.
        """

        return await self(
            request_json,
            run_id,
            artifact_root,
            progress_journal=progress_journal,
        )

    def _execute_sync(
        self,
        request: ResearchRunProducerRequest,
        artifact_root: Path,
        progress_journal: ResearchProgressJournal | None = None,
    ) -> dict[str, Any]:
        def progress(event_type: str, payload: dict[str, Any] | None = None) -> None:
            if progress_journal is not None:
                progress_journal.emit(event_type, payload)

        if request.research.is_final_audit:
            return self._execute_final_audit_sync(request, artifact_root, progress)
        if request.research.is_delta_wfo or request.research.is_whatif:
            return self._execute_delta_wfo_sync(request, artifact_root, progress)

        research = request.research
        imported = research.is_imported_alpha
        vn_observed = research.is_vn_observed_fixed
        from portal_api.domain.research_native_profile import native_profile
        native = research.is_native_fixed
        if vn_observed and not vn_observed_fixed_enabled():
            raise ResearchRunProducerError("VN observed fixed profile is not enabled", code="CAPABILITY_MISMATCH")
        progress("stage_started", {"stage": "S1"})
        try:
            identity, _ = self.snapshots.describe(research.snapshot_id)
        except DataCatalogError as exc:
            raise ResearchRunProducerError("P10 immutable preflight snapshot is unavailable") from exc
        if identity.content_hash != research.snapshot_content_hash:
            raise ResearchRunProducerError("P10 immutable preflight snapshot hash no longer matches")
        frame_path = self.snapshots.snapshot_path(research.snapshot_id) / "frame.parquet"
        # `SnapshotStore.open()` is intentionally convenient for small API
        # reads, but a P10 worker must not copy a potentially 512 MiB P08
        # snapshot only to discard the sealed holdout.  Verify the raw sealed
        # bytes once, then stream bounded record batches into a derived tape.
        if _sha256_file(frame_path) != identity.content_hash:
            raise ResearchRunProducerError("P10 immutable preflight snapshot bytes no longer match")

        windows = research.requested_spec["windows"]
        assert isinstance(windows, dict)  # enforced by the private DTO
        is_window = windows["is"]
        oos_window = windows["oos"]
        holdout_window = windows["holdout"]
        assert isinstance(is_window, dict) and isinstance(oos_window, dict) and isinstance(holdout_window, dict)
        def source_instant(value: object, label: str) -> pd.Timestamp:
            return pd.Timestamp(vn_source_instant(value)) if vn_observed else _utc_timestamp(value, label=label)
        is_start = source_instant(is_window.get("start"), "IS start")
        oos_start = source_instant(oos_window.get("start"), "OOS start")
        oos_end = source_instant(oos_window.get("end_exclusive"), "OOS end")
        holdout_start = source_instant(holdout_window.get("start"), "holdout start")
        holdout_end = source_instant(holdout_window.get("end_exclusive"), "holdout end")
        if is_start >= oos_start or oos_start >= oos_end or oos_end != holdout_start or holdout_start >= holdout_end:
            raise ResearchRunProducerError("P10 three-window chronology is invalid")
        from portal_api.services.research_enrich_analysis import declared_source_windows
        # Reuse the immutable declaration, normalized by the same UTC parser
        # as the tape. Bounds disclose no holdout rows or evaluated account.
        source_windows = declared_source_windows({kind: {
            edge: source_instant(windows[kind].get(edge), f"{kind} {edge}").isoformat()
            for edge in ("start", "end_exclusive")
        } for kind in ("is", "oos", "holdout")})

        job_directory = self.market_root / request.job_id / request.worker_attempt_id
        tape_path = job_directory / "is_oos_only.parquet"
        source_path = job_directory / "imported_alpha.py"
        if job_directory.exists():
            # A redelivery may see a stale partial temporary directory after a
            # killed worker.  It contains no accepted artifact; clear exactly
            # this validated job/lease path before rebuilding its tape.
            shutil.rmtree(job_directory)
        job_directory.mkdir(mode=0o700, parents=True)
        try:
            tape_counts = self._write_is_oos_tape(
                frame_path=frame_path,
                tape_path=tape_path,
                is_start=is_start,
                oos_start=oos_start,
                oos_end=oos_end,
            )
            # P08 already verified the requested warmup policy.  A valid
            # zero-warmup snapshot can begin exactly at IS start, so requiring
            # a row strictly before that boundary here would reject a truthful
            # P08 manifest.  The producer's own invariant is narrower: enough
            # IS/OOS rows to run the fixed adapter, and no row at/after OOS
            # end (the sealed holdout boundary).
            if tape_counts.total_bars < 2 or tape_counts.is_bars < 1 or tape_counts.outer_oos_bars < 1:
                raise ResearchRunProducerError("P10 immutable snapshot cannot form a bounded IS/OOS tape")
            if vn_observed:
                observation = research.source_observation
                assert observation is not None
                if tape_counts.warmup_bars != 300 or tape_counts.warmup_start is None \
                        or int(tape_counts.warmup_start.value // 1_000_000) != observation.warmup_start_utc_ms:
                    raise ResearchRunProducerError("VN observed snapshot does not retain the exact 300 predecessor warmup")
            os.chmod(tape_path, 0o600)
            if imported:
                if self.imported_source_client is None:
                    raise ResearchRunProducerError(
                        "E17 imported source authority is not configured",
                        code="CAPABILITY_MISMATCH",
                    )
                try:
                    source = self.imported_source_client.fetch(request)
                except ResearchImportedSourceError as exc:
                    raise ResearchRunProducerError(str(exc), code=exc.code) from exc
                source_path.write_bytes(source.source_bytes)
                os.chmod(source_path, 0o600)
            # The tape is now verified, bounded and holdout-free.  This is the
            # real S1 hook, not a timer/progress estimate in a browser.
            progress("stage_completed", {"stage": "S1"})
            progress("stage_started", {"stage": "S2"})
            if imported:
                assert research.imported_source_digest is not None
                assert research.imported_entrypoint is not None
                assert research.imported_parameters is not None
                q130_exec_cfg = self._q130_execution(research.requested_spec)
                extra_market_paths = self._write_extra_symbol_tapes(
                    requested_spec=research.requested_spec,
                    q130_exec=q130_exec_cfg,
                    primary_tape_path=tape_path,
                    job_directory=job_directory,
                    end_exclusive=oos_end,
                    snapshot_id=research.snapshot_id,
                )
                receipt = ImportedAlphaChildReceipt(
                    job_id=request.job_id,
                    run_id=request.run_id,
                    worker_attempt_id=request.worker_attempt_id,
                    lease_epoch=request.lease_epoch,
                    market_path=tape_path,
                    source_path=source_path,
                    source_digest=research.imported_source_digest,
                    entrypoint=research.imported_entrypoint,
                    parameters=dict(research.imported_parameters),
                    random_seed=research.requested_spec.get("random_seed"),
                    artifact_root=artifact_root,
                    oos_start_utc_ms=int(oos_start.value // 1_000_000),
                    is_start_utc_ms=int(is_start.value // 1_000_000),
                    source_windows=source_windows,
                    q130_account=self._q130_account(research.requested_spec),
                    q130_execution=q130_exec_cfg,
                    extra_market_paths=extra_market_paths or None,
                )
            else:
                assert research.p04_parameters is not None
                receipt = ResearchChildReceipt(
                    job_id=request.job_id,
                    run_id=request.run_id,
                    worker_attempt_id=request.worker_attempt_id,
                    lease_epoch=request.lease_epoch,
                    market_path=tape_path,
                    artifact_root=artifact_root,
                    p04_parameters=dict(research.p04_parameters),
                    oos_start_utc_ms=int(oos_start.value // 1_000_000),
                    is_start_utc_ms=int(is_start.value // 1_000_000),
                    source_windows=source_windows,
                    qualification_binding=research.qualification_binding,
                    **({"execution_profile_id": research.execution_profile_id,
                        "execution_profile_digest": research.execution_profile_digest,
                        "source_observation": research.source_observation.model_dump(mode="json")} if vn_observed else {}),
                    **({'execution_profile_id':research.execution_profile_id,'execution_profile_digest':research.execution_profile_digest,
                        'native_symbol':research.requested_spec['data']['symbol'],
                        **({'native_optimization':{k:research.requested_spec[k] for k in ('optuna_trials','random_seed','early_stopping')}}
                           if native_profile(research.execution_profile_id,research.execution_profile_digest)['public_profile']['trial_count']['max']>1 else {})} if native else {}),
                )
            # P10 has one server-installed fixed qualification, not a generic
            # optimizer.  S2 therefore records preparation of that exact one
            # study and never invents a sweep/trial count.
            progress("stage_completed", {"stage": "S2"})
            progress("stage_started", {"stage": "S3"})
            # The private request has already fixed the P04 parameter map and
            # the child receipt is immutable from this point onward.
            progress("stage_completed", {"stage": "S3"})
            progress("stage_started", {"stage": "S4"})
            # Publish the exact CPU ceiling before entering P06. CPU usage is
            # not observable from this parent callback while the child runs;
            # the measured value is published immediately after its receipt.
            limits = self.imported_child_limits if imported else self.child_limits
            if native:
                limits = ResearchChildLimits(**{key:value for key,value in native_profile(
                    research.execution_profile_id,research.execution_profile_digest)['budgets'].items()
                    if key in ResearchChildLimits.__dataclass_fields__})
            progress("budget_tick", _cpu_budget_tick_payload(0, limits.cpu_seconds))
            if imported:
                assert isinstance(receipt, ImportedAlphaChildReceipt)
                child = self.supervisor.run_imported_alpha_qualification(
                    receipt,
                    limits=limits,
                    on_child_alive=(lambda: progress("heartbeat", {})) if progress_journal is not None else None,
                )
            else:
                assert isinstance(receipt, ResearchChildReceipt)
                child = self.supervisor.run_p04_delta_qualification(
                    receipt,
                    limits=limits,
                    on_child_alive=(lambda: progress("heartbeat", {})) if progress_journal is not None else None,
                )
            if child.fixed_replay_source is not None and child.fixed_replay_source["state"] == "AVAILABLE":
                from portal_api.services.research_fixed_replay import FILE_NAME, copy_fixed_replay_file

                if child.fixed_replay_path is None:
                    raise ResearchRunProducerError("fixed replay available source has no verified child file")
                replay_directory = artifact_root / request.run_id / "research"
                replay_directory.mkdir(mode=0o700, parents=True, exist_ok=True)
                copy_fixed_replay_file(child.fixed_replay_path, replay_directory / FILE_NAME, child.fixed_replay_source)
            if child.window_execution_source is not None:
                from portal_api.services.research_window_execution import read_rows, verify_source
                if child.window_execution_path is None:
                    raise ResearchRunProducerError("native window execution source has no verified file")
                verify_source(child.window_execution_source, read_rows(child.window_execution_path))
                replay_directory = artifact_root / request.run_id / "research"
                replay_directory.mkdir(mode=0o700, parents=True, exist_ok=True)
                shutil.copyfile(child.window_execution_path, replay_directory / "window-execution.parquet")
            progress("budget_tick", _cpu_budget_tick_payload(
                child.cpu_seconds,
                child.enforced_limits.get("cpu_seconds", 0),
            ))
            # A fixed profile has no search: one fold, one trial, no
            # objective. The percentage is derived by the journal from these
            # facts, not supplied here.
            native_optimizer=child.native_execution.get('optimization') if child.native_execution else None
            if native_optimizer is not None:
                from portal_api.services.research_native_optimization import verify
                if child.native_optimization_path is None:
                    raise ResearchRunProducerError('native optimizer omitted its verified trial source')
                population=verify(child.native_optimization_path,native_optimizer).to_pylist()
                target=artifact_root/request.run_id/'research'
                target.mkdir(mode=0o700,parents=True,exist_ok=True)
                shutil.copyfile(child.native_optimization_path,target/'native-optimizer-trials.parquet')
                os.chmod(target/'native-optimizer-trials.parquet',0o600)
                for ordinal,trial in enumerate(population,1):
                    progress('trial_completed',{'study':'GLOBAL','trial':ordinal,
                        'state':{'COMPLETE':'COMPLETE','PRUNED':'PRUNED','FAIL':'FAILED','FAILED':'FAILED'}[trial['state']],
                        'eta_s':None,'objective':trial['objective'],
                        'tqdm_line':f'native IS trial {ordinal}/{len(population)} · verified engine population (not observed live)'})
            else:
                progress("trial_completed", {
                "fold": 1,
                "trial": 1,
                "state": "COMPLETE",
                "eta_s": None,
                "tqdm_line": "fixed profile · fold 1/1 · trial 1/1 · no search",
                "console": {
                    "tone": "COMPLETE",
                    "text": "restricted imported Alpha qualification completed" if imported else "fixed P04 qualification completed",
                    "fold": 1,
                    "trial": 1,
                },
            })
            progress("fold_completed", {
                "fold": 1,
                "selection": {
                    "scope": "GLOBAL_STUDY" if native_optimizer is not None else "IMPORTED_FIXED_PROFILE" if imported else "FIXED_PROFILE",
                    "trial": native_optimizer['selected_trial_number']+1 if native_optimizer is not None else 1,
                    "objective": native_optimizer['selected_objective'] if native_optimizer is not None else None,
                    "params_digest": parameter_bundle_digest(dict(
                        native_optimizer['selected_parameters'] if native_optimizer is not None else research.imported_parameters if imported else research.p04_parameters or {}
                    )),
                },
            })
            progress("stage_completed", {"stage": "S4"})
        except ResearchSupervisorError as exc:
            # Operator-only diagnosis: the bounded child stderr tail stays in the worker log, never in the user-visible receipt.
            logging.getLogger(__name__).error(
                "isolated research child failed run=%s code=%s detail=%s", request.run_id, exc.code, str(exc)[:2000]
            )
            raise ResearchRunProducerError(
                "E17 isolated imported Alpha qualification exceeded its resource budget"
                if imported and exc.code == "RESOURCE_EXCEEDED"
                else "E17 isolated imported Alpha qualification failed"
                if imported
                else "P10 isolated Delta qualification exceeded its resource budget"
                if exc.code == "RESOURCE_EXCEEDED"
                else "P10 isolated Delta qualification failed",
                code=exc.code,
            ) from exc
        finally:
            # This tape is a short-lived derived work input, not a second
            # historical store. Its stable identity is the P08 digest retained
            # by Control API; source rows never remain under worker scratch.
            if job_directory.exists():
                shutil.rmtree(job_directory)

        engine_directory = artifact_root / request.run_id
        engine_directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        (engine_directory / "config").mkdir(mode=0o700, exist_ok=True)
        (engine_directory / "research").mkdir(mode=0o700, exist_ok=True)
        # Artifacts are later read through named, authorized BFFs.  They are
        # not a private worker-envelope store: keep user-reviewable requested
        # values and immutable public digests, but never persist the opaque
        # preflight capability, worker/job/lease fence, snapshot locator/hash
        # or work digest where a future artifact reader could expose them.
        provenance = ({"execution_profile_id": research.execution_profile_id,
            "execution_profile_digest": research.execution_profile_digest,
            "source_observation": research.source_observation.model_dump(mode="json"),
            "account_model": "GENERIC_SIGNAL_NOTIONAL_RESEARCH_NOT_VN_VENUE", "calendar_authority": "NOT_PUBLISHED"}
            if vn_observed else {})
        if research.qualification_binding is not None:
            provenance["qualification_binding"] = research.qualification_binding
        if native:
            provenance.update(execution_profile_id=research.execution_profile_id,
                execution_profile_digest=research.execution_profile_digest,native_execution=child.native_execution)
        public_config = {
            "schema_version": "research.p17.imported-run-config.v1" if imported else "research.p10.run-config.v1",
            "run_id": request.run_id,
            "alpha_id": research.alpha_id,
            "alpha_version_id": research.alpha_version_id,
            "execution_adapter_id": research.execution_adapter_id,
            "requested_spec": research.requested_spec,
            "requested_spec_digest": research.requested_spec_digest,
            "effective_spec_digest": research.effective_spec_digest,
            "dataset_binding_digest": research.dataset_binding_digest,
            "manifest_digest": research.manifest_digest,
            **({
                "execution_profile_id": research.execution_profile_id,
                "execution_profile_digest": research.execution_profile_digest,
                "source_digest": research.imported_source_digest,
                "entrypoint": research.imported_entrypoint,
                "parameters": research.imported_parameters,
            } if imported else {"p04_parameters": research.p04_parameters}),
            "input_scope": "P08_OPTIONAL_WARMUP_PLUS_IS_OOS_ONLY",
        }
        public_config.update(provenance)
        request_path = engine_directory / "config" / "request.json"
        request_path.write_text(
            json.dumps(canonicalize(public_config), sort_keys=True, indent=2) + "\n",
            encoding="utf-8",
        )
        os.chmod(request_path, 0o600)
        receipt_document = {
            "schema_version": "research.p17.imported-qualification-receipt.v1" if imported else "research.p10.delta-qualification-receipt.v1",
            "run_id": request.run_id,
            "execution_adapter_id": research.execution_adapter_id,
            "requested_spec_digest": research.requested_spec_digest,
            "effective_spec_digest": research.effective_spec_digest,
            "dataset_binding_digest": research.dataset_binding_digest,
            "manifest_digest": research.manifest_digest,
            **({
                "execution_profile_id": research.execution_profile_id,
                "execution_profile_digest": research.execution_profile_digest,
                "source_digest": research.imported_source_digest,
                "entrypoint": research.imported_entrypoint,
                "parameters": research.imported_parameters,
            } if imported else {"p04_parameters": research.p04_parameters}),
            "input_scope": "P08_OPTIONAL_WARMUP_PLUS_IS_OOS_ONLY",
            "holdout_rows_exposed_to_child": 0,
            "engine": {
                "version": child.engine_version,
                "final_equity": child.final_equity,
                "num_trades": child.num_trades,
                "bars": child.bars,
            },
            "resource": {
                "elapsed_seconds": child.elapsed_seconds,
                "peak_rss_bytes": child.peak_rss_bytes,
                "cpu_seconds": child.cpu_seconds,
                "enforced_limits": child.enforced_limits,
            },
        }
        receipt_document.update(provenance)
        if research.qualification_binding is not None:
            receipt_document["qualification_binding"] = research.qualification_binding
        split_source = self._p14_split_source(
            request=request,
            imported_source_digest=child.imported_source_digest,
            tape_counts=tape_counts,
            is_start=is_start,
            oos_start=oos_start,
            oos_end=oos_end,
            holdout_end=holdout_end,
            source_transform_digest=(
                child.evidence_source.get("source", {}).get("source_transform_digest")
                if isinstance(child.evidence_source, dict) else None
            ),
        )
        if native and child.native_execution.get('optimization') is not None:
            split_source['protocol']['selection'].update(state='NATIVE_OPTIMIZATION_SEALED_SEPARATELY',
                native_optimization=child.native_execution['optimization'],
                parameter_bundle_digest=parameter_bundle_digest(child.native_execution['optimization']['selected_parameters']))
        receipt_document["split_source"] = split_source
        if child.evidence_source is not None:
            # The evidence receipt is generated while the confined child owns
            # the full result. It is copied into the sealed bundle and later
            # relayed through P11; it is not an artifact path or a database
            # source and does not expand P10's private input capability.
            receipt_document["evidence_source"] = child.evidence_source
        if getattr(child, "q130_account", None) is not None:
            receipt_document["q130_account"] = child.q130_account
        if getattr(child, "q130_execution", None) is not None:
            receipt_document["q130_execution"] = child.q130_execution
        if child.fixed_replay_source is not None:
            receipt_document["fixed_replay_source"] = child.fixed_replay_source
        if child.window_execution_source is not None:
            receipt_document["window_execution_source"] = child.window_execution_source
        receipt_path = engine_directory / "research" / "p10-receipt.json"
        receipt_path.write_text(
            json.dumps(canonicalize(receipt_document), sort_keys=True, indent=2) + "\n",
            encoding="utf-8",
        )
        os.chmod(receipt_path, 0o600)
        return {
            "status": "COMPLETED",
            "research_receipt": receipt_document,
            "research_evidence": child.evidence_source,
            "research_split": split_source,
            "fixed_replay_source": child.fixed_replay_source,
            **({"q130_execution": child.q130_execution} if getattr(child, "q130_execution", None) is not None else {}),
            # Ephemeral worker-only handles; do not add to receipt_document or
            # engine_directory, whose files become user-reviewable artifacts.
            "is_qualification_source": child.is_qualification_source,
            "is_qualification_path": child.is_qualification_path,
        }

    def _execute_final_audit_sync(
        self, request: ResearchRunProducerRequest, artifact_root: Path, progress: Any,
    ) -> dict[str, Any]:
        """Evaluate the original byte-pinned snapshot without a new HMD load.

        P06 only accepts its named market root. Copy the original snapshot
        byte-for-byte there (never crop/rewrite/resample it), then let the
        confined child verify the snapshot and original retained selection.
        The worker later seals the output with its live cancellation fence.
        """
        if not delta_wfo_enabled() or self.parent_retained_root is None:
            raise ResearchRunProducerError("Pinned audit requires the WFO/P05 custody binding", code="CAPABILITY_MISMATCH")
        research = request.research
        target = research.final_audit_target
        if target is None or research.final_audit_target_digest != target.target_digest():
            raise ResearchRunProducerError("Pinned audit target is not bound", code="CAPABILITY_MISMATCH")
        progress("stage_started", {"stage": "S1"})
        identity, _ = self.snapshots.describe(target.snapshot_id)
        if identity.content_hash != target.snapshot_content_hash:
            raise ResearchRunProducerError("Pinned audit snapshot identity changed", code="CAPABILITY_MISMATCH")
        frame = self.snapshots.snapshot_path(target.snapshot_id) / "frame.parquet"
        # All parent directories must be ordinary immutable-custody paths.
        if any(path.is_symlink() for path in (frame, *frame.parents)) or not frame.is_file():
            raise ResearchRunProducerError("Pinned audit snapshot is not an immutable file")
        if not 0 < frame.stat().st_size <= 64 * 1024 ** 2:
            raise ResearchRunProducerError("Pinned audit snapshot exceeds its byte cap", code="RESOURCE_EXCEEDED")
        job_directory = self.market_root / request.job_id / request.worker_attempt_id
        job_directory.mkdir(mode=0o700, parents=True, exist_ok=False)
        tape = job_directory / "original-snapshot.parquet"
        try:
            sha = hashlib.sha256()
            count = 0
            with frame.open("rb") as original, tape.open("xb") as copy:
                for block in iter(lambda: original.read(64 * 1024), b""):
                    count += len(block)
                    if count > 64 * 1024 ** 2:
                        raise ResearchRunProducerError("Pinned audit snapshot grew beyond its cap", code="RESOURCE_EXCEEDED")
                    sha.update(block)
                    copy.write(block)
                copy.flush()
                os.fsync(copy.fileno())
            os.chmod(tape, 0o600)
            if sha.hexdigest() != target.snapshot_content_hash:
                raise ResearchRunProducerError("Pinned audit original snapshot bytes changed")
            progress("stage_completed", {"stage": "S1"})
            progress("stage_started", {"stage": "S2"})
            receipt = PinnedAuditChildReceipt(job_id=request.job_id, run_id=request.run_id,
                worker_attempt_id=request.worker_attempt_id, lease_epoch=request.lease_epoch,
                market_path=tape, artifact_root=self.parent_retained_root, target=target,
                expected_target_digest=research.final_audit_target_digest)
            progress("stage_completed", {"stage": "S2"})
            # Stage 3 resolves the frozen target, not a candidate search.
            progress("stage_started", {"stage": "S3"})
            progress("stage_completed", {"stage": "S3"})
            progress("stage_started", {"stage": "S4"})
            child = self.supervisor.run_delta_wfo(receipt, limits=DELTA_WFO_CHILD_LIMITS,
                on_child_alive=lambda: progress("heartbeat", {}))
            try:
                source = artifact_root / WFO_SOURCE_DIRNAME / request.run_id
                source.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                shutil.copytree(child.output_root / request.run_id, source, symlinks=False)
                engine = artifact_root / request.run_id
                (engine / "research").mkdir(mode=0o700, parents=True, exist_ok=True)
                (engine / "config").mkdir(mode=0o700, exist_ok=True)
                public_receipt = {"schema_version": "research.p10.pinned-audit-receipt.v1",
                    "run_id": request.run_id, "execution_profile_id": research.execution_profile_id,
                    "execution_profile_digest": research.execution_profile_digest,
                    "requested_spec_digest": research.requested_spec_digest,
                    "effective_spec_digest": research.effective_spec_digest,
                    "dataset_binding_digest": research.dataset_binding_digest,
                    "manifest_digest": research.manifest_digest,
                    "audit": child.audit_receipt,
                    "resource": {"elapsed_seconds": child.elapsed_seconds,
                        "peak_rss_bytes": child.peak_rss_bytes, "cpu_seconds": child.cpu_seconds,
                        "enforced_limits": child.enforced_limits}}
                for path, body in ((engine / "config/request.json", {
                        "schema_version": "research.p10.run-config.v1", "run_id": request.run_id,
                        "alpha_id": research.alpha_id, "alpha_version_id": research.alpha_version_id,
                        "execution_profile_id": research.execution_profile_id,
                        "requested_spec": research.requested_spec,
                        "audit_target_digest": research.final_audit_target_digest}),
                        (engine / "research/p10-receipt.json", public_receipt)):
                    path.write_text(json.dumps(canonicalize(body), sort_keys=True, indent=2) + "\n", encoding="utf-8")
                    os.chmod(path, 0o600)
                progress("budget_tick", _cpu_budget_tick_payload(min(child.cpu_seconds, 120), 120))
                progress("stage_completed", {"stage": "S4"})
                return {"status": "COMPLETED", "research_receipt": public_receipt,
                    "research_evidence": None, "research_split": None}
            finally:
                shutil.rmtree(child.output_root)
        except ResearchSupervisorError as exc:
            raise ResearchRunProducerError("Pinned audit isolated child failed", code=exc.code) from exc
        finally:
            shutil.rmtree(job_directory)

    def _execute_delta_wfo_sync(
        self,
        request: ResearchRunProducerRequest,
        artifact_root: Path,
        progress: Any,
    ) -> dict[str, Any]:
        """W1 row D: the Delta signal-notional WFO through the same P06 child.

        Holdout is not part of an advanced topology, so the child tape is the
        P08 snapshot bounded to rows before ``walk_forward.end_exclusive``.
        The child writes real QuantBT advanced-WFO output; this method copies
        the validated tree to ``engine_root/.p10-wfo-source/<run_id>`` for the
        worker's P05/RS-02 retention.  It publishes no P13 evidence and no P14
        split receipt (both are P04-shaped hubs), and it does not claim any
        fold: folds are emitted by the worker from the retained tables. Trials
        are observed live from the child's Optuna callback through the P06
        progress channel (``LiveStudyProgress``) and reconciled by the worker
        against the retained TRIAL rows.
        """

        if not delta_wfo_enabled():
            raise ResearchRunProducerError(
                "P10 Delta WFO profile is not enabled (PORTAL_FEATURE_RESEARCH_WFO_PROFILE "
                "and PORTAL_FEATURE_RESEARCH_RETAINED_ARTIFACTS are both required)",
                code="CAPABILITY_MISMATCH",
            )
        research = request.research
        whatif = research.whatif if research.is_whatif else None
        row = full03_recipe(research.execution_profile_id, research.execution_profile_digest) if research.is_full03 else None
        if row and not full03_profile_enabled(research.execution_profile_id):
            raise ResearchRunProducerError("FULL-03 exact recipe is not enabled", code="CAPABILITY_MISMATCH")
        controls = full03_controls(research.requested_spec, row) if row else None
        full02 = research.execution_profile_id in {DELTA_PER_FOLD_DECAY_PROFILE_ID, DELTA_THREE_WINDOW_OPTIMIZED_PROFILE_ID}
        three_window = research.is_three_window_optimized
        if full02 and not full02_profile_enabled(research.execution_profile_id):
            raise ResearchRunProducerError("FULL-02 recipe is not enabled", code="CAPABILITY_MISMATCH")
        if research.is_whatif:
            # W5a A10c: the diagnostic re-runs its parent's exact study with
            # its admitted evaluations enqueued; nothing else changes.
            if not whatif_enabled() or whatif is None:
                raise ResearchRunProducerError(
                    "P16 what-if diagnostic is not enabled (PORTAL_FEATURE_RESEARCH_WHATIF)",
                    code="CAPABILITY_MISMATCH",
                )
            if research.execution_profile_digest != WHATIF_PROFILE_DIGEST:
                raise ResearchRunProducerError("P16 what-if profile digest no longer matches", code="CAPABILITY_MISMATCH")
        elif not row and research.execution_profile_digest != (DELTA_PER_FOLD_DECAY_PROFILE_DIGEST if research.execution_profile_id == DELTA_PER_FOLD_DECAY_PROFILE_ID else DELTA_THREE_WINDOW_OPTIMIZED_PROFILE_DIGEST if three_window else DELTA_CAUSAL_INNER_PROFILE_DIGEST if research.execution_profile_id == DELTA_CAUSAL_INNER_PROFILE_ID else DELTA_WFO_V2_PROFILE_DIGEST if research.execution_profile_id == DELTA_WFO_V2_PROFILE_ID else DELTA_WFO_PROFILE_DIGEST):
            raise ResearchRunProducerError("P10 Delta WFO profile digest no longer matches", code="CAPABILITY_MISMATCH")
        # Research preview only: a long study runs the spec's own admitted
        # trial count under the preview child limits. Off, both stay locked.
        try:
            preview_long = whatif is None and not row and not full02 and research.execution_profile_id != DELTA_CAUSAL_INNER_PROFILE_ID and delta_wfo_preview_long_enabled()
            study_trials = (
                research.requested_spec['optuna_trials'] if row else delta_wfo_admitted_trials(research.requested_spec) if preview_long else DELTA_WFO_OPTUNA_TRIALS
            )
        except (DeltaWfoPreviewLongMisconfigured, ValueError) as exc:
            raise ResearchRunProducerError(str(exc), code="CAPABILITY_MISMATCH") from exc
        child_limits = (
            DELTA_WFO_PREVIEW_LONG_CHILD_LIMITS
            if preview_long and self.wfo_child_limits is DELTA_WFO_CHILD_LIMITS
            else self.wfo_child_limits
        )
        if row:
            from portal_api.domain.research_trial_budget import expanded_trials, admitted_study_trials
            study_trials=admitted_study_trials(row,study_trials)
            # New descriptor owns the raised limits. Caller-supplied narrower
            # confinement still wins; historical default limits stay unchanged.
            base=row['budgets'] if expanded_trials(row) and self.wfo_child_limits is DELTA_WFO_CHILD_LIMITS else None
            child_limits = ResearchChildLimits(**{name: row['budgets'][name] if base is not None else min(getattr(self.wfo_child_limits, name), row["budgets"][name])
                for name in ("memory_bytes", "cpu_seconds", "wall_seconds", "scratch_bytes", "file_bytes", "fd_limit")})
        progress("stage_started", {"stage": "S1"})
        try:
            identity, _ = self.snapshots.describe(research.snapshot_id)
        except DataCatalogError as exc:
            raise ResearchRunProducerError("P10 immutable preflight snapshot is unavailable") from exc
        if identity.content_hash != research.snapshot_content_hash:
            raise ResearchRunProducerError("P10 immutable preflight snapshot hash no longer matches")
        frame_path = self.snapshots.snapshot_path(research.snapshot_id) / "frame.parquet"
        if _sha256_file(frame_path) != identity.content_hash:
            raise ResearchRunProducerError("P10 immutable preflight snapshot bytes no longer match")

        windows = research.requested_spec.get("windows") if three_window else None
        walk_forward = ({"start": windows["is"]["start"], "split_mode": windows["oos"]["start"],
                        "end_exclusive": windows["holdout"]["end_exclusive"]}
                        if three_window else research.requested_spec["walk_forward"])
        assert isinstance(walk_forward, dict)  # enforced by the private DTO
        span_start = _utc_timestamp(walk_forward.get("start"), label="walk-forward start")
        first_oos = _utc_timestamp(walk_forward.get("split_mode"), label="walk-forward first OOS")
        span_end = _utc_timestamp(walk_forward.get("end_exclusive"), label="walk-forward end")
        if not span_start < first_oos < span_end:
            raise ResearchRunProducerError("P10 walk-forward chronology is invalid")
        data = research.requested_spec.get("data")
        assert isinstance(data, dict)

        job_directory = self.market_root / request.job_id / request.worker_attempt_id
        tape_path = job_directory / "wfo_span.parquet"
        if job_directory.exists():
            shutil.rmtree(job_directory)
        job_directory.mkdir(mode=0o700, parents=True)
        source_root = artifact_root / WFO_SOURCE_DIRNAME
        warmup_count = research.imported_search_binding["declaration"]["warmup_bars"] if research.is_imported_search else 300
        imported_source = None
        holdout_bars: int | None = None
        try:
            tape_counts = self._write_is_oos_tape(
                frame_path=frame_path,
                tape_path=tape_path,
                is_start=span_start,
                oos_start=first_oos,
                oos_end=span_end,
                warmup_lower_bound=span_start - pd.Timedelta(milliseconds=warmup_count * row["descriptor"]["source_clock"]["bar_interval_ms"]) if row else None,
            )
            if row and (tape_counts.warmup_bars != warmup_count or tape_counts.total_bars > row["budgets"]["planning_max_bars"]):
                raise ResearchRunProducerError("FULL-03 immutable snapshot lacks 300 target-bar predecessors or exceeds its bar budget")
            if research.is_imported_search:
                if self.imported_source_client is None:
                    raise ResearchRunProducerError("FULL05 imported source custody is unavailable", code="CAPABILITY_MISMATCH")
                try:
                    source = self.imported_source_client.fetch(request)
                except ResearchImportedSourceError as exc:
                    raise ResearchRunProducerError(str(exc), code=exc.code) from exc
                source_path = job_directory / "imported_alpha.py"
                source_path.write_bytes(source.source_bytes)
                os.chmod(source_path, 0o600)
                imported_source = {"binding": research.imported_search_binding, "source_path": str(source_path),
                    "alpha_id": research.alpha_id, "alpha_version_id": research.alpha_version_id}
            if tape_counts.is_bars < 1 or tape_counts.outer_oos_bars < 1:
                raise ResearchRunProducerError("P10 immutable snapshot cannot form a bounded walk-forward tape")
            if three_window:
                holdout_start = _utc_timestamp(windows["holdout"]["start"], label="holdout start")
                parquet = pq.ParquetFile(tape_path)
                index = pd.DatetimeIndex(parquet.read(columns=[_timestamp_index_column(parquet.schema_arrow)]).column(0).to_pandas())
                holdout_bars = int(((index >= holdout_start) & (index < span_end)).sum())
                tape_counts = replace(tape_counts, outer_oos_bars=tape_counts.outer_oos_bars - holdout_bars)
                if holdout_bars < 1 or tape_counts.outer_oos_bars < 1:
                    raise ResearchRunProducerError("P10 optimized Three Window cannot form its independent OOS and Holdout tapes")
            os.chmod(tape_path, 0o600)
            progress("stage_completed", {"stage": "S1"})
            progress("stage_started", {"stage": "S2"})
            receipt = DeltaWfoChildReceipt(
                job_id=request.job_id,
                run_id=request.run_id,
                worker_attempt_id=request.worker_attempt_id,
                lease_epoch=request.lease_epoch,
                market_path=tape_path,
                artifact_root=artifact_root,
                execution_profile_id=WHATIF_PROFILE_ID if whatif is not None else research.execution_profile_id,
                execution_profile_digest=WHATIF_PROFILE_DIGEST if whatif is not None else str(research.execution_profile_digest),
                dataset_id=str(data.get("dataset_id")),
                symbol=str(data.get("symbol")),
                data_start_utc_ms=int(span_start.value // 1_000_000),
                data_end_exclusive_utc_ms=int(span_end.value // 1_000_000),
                first_oos_utc_ms=int(first_oos.value // 1_000_000),
                task="P16_DELTA_WHATIF_GRID" if whatif is not None else "P10_DELTA_THREE_WINDOW_OPTIMIZED" if three_window else "P10_DELTA_WFO",
                # A what-if diagnostic scores full configurations, so it never
                # carries its parent's pins; a sibling WFO run does.
                pinned_parameters=() if whatif is not None or research.is_imported_search else tuple(
                    (name, format(Decimal(str(value)).normalize(), "f"))
                    for name, value in sorted(sibling_pins(research.requested_spec).items())
                ),
                whatif_grid_key=whatif.grid_key if whatif is not None else None,
                whatif_evaluations=tuple(
                    {"evaluation_key": entry.evaluation_key, "parameters": dict(entry.parameters)}
                    for entry in whatif.evaluations
                ) if whatif is not None else (),
                optuna_trials=study_trials if preview_long or row and expanded_trials(row) else None,
                temporal_controls=controls if row and row["descriptor"]["optimization_schedule"] != "per_fold_causal" else per_fold_decay_controls(research.requested_spec) if research.execution_profile_id == DELTA_PER_FOLD_DECAY_PROFILE_ID else temporal_controls(research.requested_spec) if research.execution_profile_id == DELTA_WFO_V2_PROFILE_ID else None,
                causal_inner_controls=controls if row and row["descriptor"]["optimization_schedule"] == "per_fold_causal" else causal_inner_controls(research.requested_spec) if research.execution_profile_id == DELTA_CAUSAL_INNER_PROFILE_ID else None,
                holdout_start_utc_ms=int(_utc_timestamp(windows["holdout"]["start"], label="holdout start").value // 1_000_000) if three_window else None,
                execution_binding=full03_execution_binding(row) if row else None,
                imported_source=imported_source,
                early_stopping=research.requested_spec.get("early_stopping") if whatif is None else None,
            )
            progress("stage_completed", {"stage": "S2"})
            progress("stage_started", {"stage": "S3"})
            progress("stage_completed", {"stage": "S3"})
            progress("stage_started", {"stage": "S4"})
            cpu_cap = child_limits.cpu_seconds if preview_long or row else min(child_limits.cpu_seconds, DELTA_WFO_CPU_SECONDS)
            progress("budget_tick", _cpu_budget_tick_payload(0, cpu_cap))
            declared_trials = len(whatif.evaluations) if whatif is not None else study_trials
            causal = row["descriptor"]["optimization_schedule"] == "per_fold_causal" if row else research.execution_profile_id == DELTA_CAUSAL_INNER_PROFILE_ID
            per_fold = causal or (row["descriptor"]["optimization_schedule"] == "per_fold_decay" if row else research.execution_profile_id == DELTA_PER_FOLD_DECAY_PROFILE_ID)
            if per_fold:
                from portal_api.adapters.quantbt import QuantBTGateway
                index = pd.read_parquet(tape_path).index
                plan = QuantBTGateway().walk_forward_fold_plan(index=index[(index >= span_start) & (index < span_end)], config_fields={
                    **(controls if row else causal_inner_controls(research.requested_spec) if causal else per_fold_decay_controls(research.requested_spec)), "split_mode": first_oos.isoformat(), "optimization_mode": row["descriptor"]["optimization_mode"] if row else "mode_1_decay", "optimization_schedule": "per_fold_causal" if causal else "per_fold_decay", "optuna_trials": study_trials})
                outer = row["descriptor"]["fold_bounds"] if row else {"min": 2, "max": 16}
                inner = row["descriptor"].get("inner_constraints", {}).get("fold_bounds", {"min": 2, "max": 16}) if row else {"min": 2, "max": 16}
                nested = causal and (row is None or "inner_constraints" in row["descriptor"])
                if not outer["min"] <= len(plan) <= outer["max"] or nested and any(not inner["min"] <= len(fold["inner"] or []) <= inner["max"] for fold in plan):
                    raise ResearchRunProducerError("causal inner immutable tape exceeds profile fold bounds")
                declared_trials = study_trials * len(plan)
                if row and declared_trials > row["descriptor"]["max_total_trials"]:
                    raise ResearchRunProducerError("FULL-03 total study trials exceed the exact recipe budget")
            live = LiveStudyProgress(progress, trials_declared=declared_trials, cpu_cap_seconds=cpu_cap, per_fold=per_fold)
            child = self.supervisor.run_delta_wfo(
                receipt,
                limits=child_limits,
                on_child_alive=(lambda: progress("heartbeat", {})),
                on_child_progress=live,
            )
            try:
                progress("budget_tick", _cpu_budget_tick_payload(min(child.cpu_seconds, cpu_cap), cpu_cap))
                destination = source_root / request.run_id
                if destination.exists():
                    shutil.rmtree(destination)
                source_root.mkdir(mode=0o700, parents=True, exist_ok=True)
                shutil.copytree(child.output_root / request.run_id, destination, symlinks=True)
            finally:
                shutil.rmtree(child.output_root, ignore_errors=True)
        except ResearchSupervisorError as exc:
            raise ResearchRunProducerError(
                "P10 isolated Delta WFO exceeded its resource budget"
                if exc.code == "RESOURCE_EXCEEDED"
                else "P10 isolated Delta WFO failed",
                code=exc.code,
            ) from exc
        finally:
            if job_directory.exists():
                shutil.rmtree(job_directory)

        engine_directory = artifact_root / request.run_id
        engine_directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        (engine_directory / "config").mkdir(mode=0o700, exist_ok=True)
        (engine_directory / "research").mkdir(mode=0o700, exist_ok=True)
        public_config = {
            "schema_version": "research.p10.run-config.v1",
            "run_id": request.run_id,
            "alpha_id": research.alpha_id,
            "alpha_version_id": research.alpha_version_id,
            "execution_adapter_id": research.execution_adapter_id,
            "execution_profile_id": research.execution_profile_id,
            "execution_profile_digest": research.execution_profile_digest,
            "requested_spec": research.requested_spec,
            "requested_spec_digest": research.requested_spec_digest,
            "effective_spec_digest": research.effective_spec_digest,
            "dataset_binding_digest": research.dataset_binding_digest,
            "manifest_digest": research.manifest_digest,
            "input_scope": "P08_OPTIONAL_WARMUP_PLUS_INDEPENDENT_THREE_WINDOWS" if three_window else "P08_OPTIONAL_WARMUP_PLUS_WFO_SPAN",
        }
        if research.is_imported_search:
            public_config["imported_search_binding"] = research.imported_search_binding
        request_path = engine_directory / "config" / "request.json"
        request_path.write_text(
            json.dumps(canonicalize(public_config), sort_keys=True, indent=2) + "\n",
            encoding="utf-8",
        )
        os.chmod(request_path, 0o600)
        receipt_document = {
            "schema_version": "research.p10.delta-wfo-receipt.v1",
            "run_id": request.run_id,
            "execution_adapter_id": research.execution_adapter_id,
            "execution_profile_id": research.execution_profile_id,
            "execution_profile_digest": research.execution_profile_digest,
            "requested_spec_digest": research.requested_spec_digest,
            "effective_spec_digest": research.effective_spec_digest,
            "dataset_binding_digest": research.dataset_binding_digest,
            "manifest_digest": research.manifest_digest,
            "input_scope": "P08_OPTIONAL_WARMUP_PLUS_INDEPENDENT_THREE_WINDOWS" if three_window else "P08_OPTIONAL_WARMUP_PLUS_WFO_SPAN",
            "tape": {
                "warmup_bars": tape_counts.warmup_bars,
                "is_bars": tape_counts.is_bars,
                "outer_oos_bars": tape_counts.outer_oos_bars,
            },
            "engine": {
                "version": child.engine_version,
                "bars": child.bars,
                "n_folds": child.n_folds,
                "trial_rows": child.trial_rows,
                "output_files": child.output_files,
                "output_bytes": child.output_bytes,
            },
            "resource": {
                "elapsed_seconds": child.elapsed_seconds,
                "peak_rss_bytes": child.peak_rss_bytes,
                "cpu_seconds": child.cpu_seconds,
                "enforced_limits": child.enforced_limits,
            },
        }
        if research.is_imported_search:
            receipt_document["imported_search_binding"] = research.imported_search_binding
            receipt_document["alpha_version_id"] = research.alpha_version_id
        if whatif is not None:
            receipt_document["whatif"] = {
                "parent_run_id": whatif.parent_run_id,
                "grid_key": whatif.grid_key,
                "evaluations": len(whatif.evaluations),
            }
        if three_window:
            receipt_document["tape"]["holdout_bars"] = holdout_bars
            receipt_document["tape"]["holdout_used_for_selection"] = False
        receipt_path = engine_directory / "research" / "p10-receipt.json"
        receipt_path.write_text(
            json.dumps(canonicalize(receipt_document), sort_keys=True, indent=2) + "\n",
            encoding="utf-8",
        )
        os.chmod(receipt_path, 0o600)
        return {
            "status": "COMPLETED",
            "research_receipt": receipt_document,
            "research_evidence": None,
            "research_split": None,
        }

    @staticmethod
    def _p14_split_source(
        *,
        request: ResearchRunProducerRequest,
        tape_counts: TapeWindowCounts,
        is_start: pd.Timestamp,
        oos_start: pd.Timestamp,
        oos_end: pd.Timestamp,
        holdout_end: pd.Timestamp,
        source_transform_digest: object,
        imported_source_digest: str | None = None,
    ) -> dict[str, Any]:
        """Build P14's exact current-adapter chronology receipt.

        This is intentionally not a generic WFO/fold schema.  The installed
        adapter publishes one fixed-profile IS/OOS observation and no search
        trace, purge/embargo, gap scan, holdout evaluation, release seal or
        unlock authority.  Encoding those absences here prevents a later
        reader from mistaking a visual placeholder for an engine fact.
        """

        if not isinstance(source_transform_digest, str) or not re.fullmatch(r"[0-9a-f]{64}", source_transform_digest):
            raise ResearchRunProducerError("P14 fixed adapter did not publish its OOS source transform digest")
        research = request.research

        def range_document(start: pd.Timestamp, end: pd.Timestamp) -> dict[str, int]:
            return {
                "start_utc_ms": int(start.value // 1_000_000),
                "end_exclusive_utc_ms": int(end.value // 1_000_000),
            }

        absence = lambda reason: {"state": "NOT_PUBLISHED", "reason_code": reason}
        if tape_counts.warmup_bars:
            if tape_counts.warmup_start is None:
                raise ResearchRunProducerError("P14 warmup count is missing its exact source start")
            warmup: dict[str, Any] = {
                "state": "AVAILABLE",
                "bars": tape_counts.warmup_bars,
                "data_role": "WARMUP_NOT_SCORED",
                "child_input_state": "EXPOSED_TO_CHILD_TAPE",
                **range_document(tape_counts.warmup_start, is_start),
            }
        else:
            warmup = {"state": "NOT_APPLICABLE", "bars": 0, "reason_code": "P08_WARMUP_NOT_REQUESTED"}

        imported = research.is_imported_alpha
        if imported and imported_source_digest != research.imported_source_digest:
            raise ResearchRunProducerError("E17 child source identity differs from its immutable admission")
        parameters = research.imported_parameters if imported else research.p04_parameters
        if parameters is None:
            raise ResearchRunProducerError("P14 fixed adapter did not publish its exact parameter bundle")
        parameter_bundle_digest = _sha256_canonical_json(dict(parameters))
        absence_prefix = "E17_IMPORTED_FIXED_PROFILE" if imported else "P04_FIXED_PROFILE"
        return {
            "schema_version": "research.p14.split-source.v1",
            "source": {
                "execution_adapter_id": research.execution_adapter_id,
                **({"imported_source_digest": imported_source_digest} if imported else {}),
                "engine_version": "1.1.0" if research.qualification_binding is not None else "1.3.0",
                "input_scope": "P08_OPTIONAL_WARMUP_PLUS_IS_OOS_ONLY",
                "source_transform_digest": source_transform_digest,
                "manifest_digest": research.manifest_digest,
                "physical_io": {
                    "state": "NOT_ATTESTED",
                    "reason_code": "P10_ROW_GROUP_PHYSICAL_IO_BOUNDARY_NOT_PUBLISHED",
                },
            },
            "protocol": {
                "kind": "THREE_WINDOW_CURRENT",
                "fold_plan": absence(f"{absence_prefix}_DOES_NOT_PUBLISH_FOLD_PLAN"),
                "selection": {
                    "state": "FIXED_PROFILE_NO_SEARCH",
                    "parameter_bundle_digest": parameter_bundle_digest,
                    "strict_outer_oos": {
                        "state": "NOT_ASSERTED",
                        "reason_code": f"{absence_prefix}_DOES_NOT_PUBLISH_STRICT_OUTER_OOS_SELECTION_FACTS",
                    },
                },
            },
            # RS-01 made the ingress contract explicit: when warmup bars exist
            # the timeline starts at the warmup, and every window is contiguous
            # with the next. Starting it at IS made every real terminal event
            # with warmup fail ingestion (found on the RF-02 real-API lane).
            "timeline": range_document(
                tape_counts.warmup_start if tape_counts.warmup_bars else is_start,
                holdout_end,
            ),
            "windows": {
                "warmup": warmup,
                "is": {
                    **range_document(is_start, oos_start),
                    "bars": tape_counts.is_bars,
                    "data_role": "IS_CALIBRATION_HISTORY",
                    "child_input_state": "EXPOSED_TO_CHILD_TAPE",
                },
                "outer_oos": {
                    **range_document(oos_start, oos_end),
                    "bars": tape_counts.outer_oos_bars,
                    "data_role": "OUTER_OOS_OBSERVATION",
                    "child_input_state": "EXPOSED_TO_CHILD_TAPE",
                    "evaluation_state": (
                        "IMPORTED_ALPHA_OBSERVED_AFTER_FIXED_PROFILE"
                        if imported else "VN_OBSERVED_AFTER_FIXED_PROFILE" if research.is_vn_observed_fixed else "P04_OBSERVED_AFTER_FIXED_PROFILE"
                    ),
                },
                "holdout": {
                    **range_document(oos_end, holdout_end),
                    "bars": None,
                    "data_role": "HOLDOUT",
                    "child_input_state": "NOT_EXPOSED_TO_CHILD_TAPE",
                    "evaluation_state": "NOT_EVALUATED",
                    "result_exposure_state": "NOT_EXPOSED",
                    "snapshot_integrity_state": "P08_METADATA_BOUND",
                },
            },
            "absences": {
                "purge": absence(f"{absence_prefix}_DOES_NOT_PUBLISH_PURGE"),
                "embargo": absence(f"{absence_prefix}_DOES_NOT_PUBLISH_EMBARGO"),
                "inner_folds": absence(f"{absence_prefix}_DOES_NOT_PUBLISH_INNER_FOLDS"),
                "theta_per_fold": absence(f"{absence_prefix}_DOES_NOT_PUBLISH_THETA_PER_FOLD"),
                "gap_scan": absence(f"{absence_prefix}_DOES_NOT_PUBLISH_GAP_SCAN"),
                "holdout_unlock": absence("DR01_HOLDOUT_UNLOCK_AUTHORITY_NOT_PUBLISHED"),
            },
        }

    @staticmethod
    def _write_is_oos_tape(
        *,
        frame_path: Path,
        tape_path: Path,
        oos_end: pd.Timestamp,
        is_start: pd.Timestamp,
        oos_start: pd.Timestamp,
        warmup_lower_bound: pd.Timestamp | None = None,
    ) -> TapeWindowCounts:
        """Write a bounded P08 warmup+IS+OOS tape without reading holdout.

        `iter_batches` caps the in-memory frame slice at 65,536 records.  The
        output has the same Pandas index metadata as the source so the already
        audited P04 child can read it normally, while every row at or after
        the OOS end (including sealed Holdout) is structurally absent.
        """

        try:
            parquet = pq.ParquetFile(frame_path)
            index_column = _timestamp_index_column(parquet.schema_arrow)
        except (OSError, pa.ArrowException) as exc:
            raise ResearchRunProducerError("P10 immutable snapshot Parquet is unreadable") from exc

        temporary = tape_path.with_suffix(".partial")
        writer: pq.ParquetWriter | None = None
        warmup_bars = 0
        warmup_start: pd.Timestamp | None = None
        is_bars = 0
        outer_oos_bars = 0
        try:
            for batch in parquet.iter_batches(batch_size=65_536):
                table = pa.Table.from_batches([batch])
                timestamps = pd.DatetimeIndex(
                    pd.to_datetime(table.column(index_column).to_pandas(), utc=True)
                )
                mask = timestamps < oos_end
                if warmup_lower_bound is not None:
                    mask &= timestamps >= warmup_lower_bound
                if not bool(mask.any()):
                    continue
                filtered = table.filter(pa.array(mask.tolist(), type=pa.bool_()))
                if writer is None:
                    writer = pq.ParquetWriter(temporary, filtered.schema, compression="snappy")
                writer.write_table(filtered)
                filtered_timestamps = timestamps[mask]
                warmup_mask = filtered_timestamps < is_start
                warmup_bars += int(warmup_mask.sum())
                if bool(warmup_mask.any()):
                    candidate = pd.Timestamp(filtered_timestamps[warmup_mask][0])
                    warmup_start = candidate if warmup_start is None else min(warmup_start, candidate)
                is_bars += int(((filtered_timestamps >= is_start) & (filtered_timestamps < oos_start)).sum())
                outer_oos_bars += int(((filtered_timestamps >= oos_start) & (filtered_timestamps < oos_end)).sum())
            if writer is None:
                raise ResearchRunProducerError("P10 immutable snapshot has no allowed IS/OOS rows")
            writer.close()
            writer = None
            os.replace(temporary, tape_path)
            return TapeWindowCounts(
                warmup_bars=warmup_bars,
                warmup_start=warmup_start,
                is_bars=is_bars,
                outer_oos_bars=outer_oos_bars,
            )
        except ResearchRunProducerError:
            raise
        except (OSError, pa.ArrowException, TypeError, ValueError) as exc:
            if _storage_exhausted(exc):
                raise ResearchRunProducerError(
                    "P10 immutable snapshot tape exhausted its disk or filesystem quota",
                    code="RESOURCE_EXCEEDED",
                ) from exc
            raise ResearchRunProducerError("P10 immutable snapshot cannot form a bounded IS/OOS tape") from exc
        finally:
            if writer is not None:
                writer.close()
            if temporary.exists():
                temporary.unlink(missing_ok=True)


__all__ = [
    "ResearchRunProducerError",
    "ResearchRunProducerExecutor",
    "WFO_SOURCE_DIRNAME",
    "delta_wfo_enabled",
]
