"""CLI: run one preview job and write one result document (DX-119…DX-123).

    python3 -I -B <worker_dir>/preview.py --job JOB.json --out RESULT.json \
        [--artifact-dir DIR] [--no-rlimit]

Exit codes as the S3 worker: 0 a schema-valid result was written (any status);
2 command-line error; 3 the result could not be written; 4 the job is
unusable and carries no valid analysis_id / attempt_id / fencing_token.

Limits: profile ``analysis_v1`` of S3 (``ai_native_analysis.limits``): RLIMIT_AS
512 MiB (Linux; darwin NOT_ENFORCED), RLIMIT_CPU 30 s, wall 60 s (cooperative
check per bar + SIGALRM backstop that also interrupts a long bar), outputs
≤ 16 MiB, stdout/stderr tails 8 KiB, sockets and subprocess entry points
replaced in-process (best effort; the container is the real enforcement,
BR-53). The result carries the ``enforcement`` record.

Status: SUCCEEDED; PARTIAL (output cap); FAILED with terminal_reason
``PREVIEW_LOADER_UNAVAILABLE`` / ``PREVIEW_SOURCE_REJECTED`` /
``PREVIEW_OUTPUT_INVALID`` / ``PREVIEW_RUNTIME_UNSUPPORTED`` /
``PREVIEW_PINS_INVALID`` / ``JOB_INVALID`` / ``INPUT_DIGEST_MISMATCH`` /
``MEMORY_LIMIT`` / ``WORKER_INTERNAL_ERROR``; TIMED_OUT (``WALL_TIME_LIMIT`` /
``CPU_TIME_LIMIT``) with the points computed so far as PARTIAL series;
CANCELLED on SIGTERM/SIGINT.
"""

from __future__ import annotations

import argparse
import os
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from ai_native_analysis import errors as s3errors
from ai_native_analysis import limits
from ai_native_analysis.artifacts import ArtifactWriter
from ai_native_analysis.digests import compact_json

from . import (LABEL, PREVIEW_ENTRYPOINT_RAISED, PREVIEW_OUTPUT_INVALID, RESULT_SCHEMA_VERSION, PreviewError)
from . import context_loop, helper_port, loader_port, modes
from .job import Contract, JobRejected, PreviewJob, load_contract, read_job_file, validate_job
from .result import (TEXT_COLUMNS, add_series, base_enforcement, enforcement_map, reproducibility, text_rows)

ASSEMBLY_ALARM_S = 5.0


@dataclass
class Options:
    artifact_dir: Path | None = None
    apply_rlimits: bool = True
    install_alarm: bool = True


@dataclass
class RunState:
    loads: dict[str, loader_port.LoadOutcome] = field(default_factory=dict)
    helper_plans: list[helper_port.HelperPlan] = field(default_factory=list)  # A3 U-R6
    refused: dict[str, PreviewError] = field(default_factory=dict)
    series: dict[str, list[context_loop.Point]] = field(default_factory=dict)
    receipt: modes.Receipt | None = None
    expected_series: list[str] = field(default_factory=list)


def _evaluate(job: PreviewJob, state: RunState, key: str, role: str, series: context_loop.Series,
              window: Any, deadline: limits.Deadline) -> list[context_loop.Point]:
    outcome = state.loads[role]
    points: list[context_loop.Point] = []
    state.series[key] = points
    context_loop.evaluate(outcome.entrypoint, outcome.contract, series, lead_in=window.lead_in_count,
                          evaluation_count=window.evaluation_count, pins=job.targets[role].pins, seed=job.seed,
                          facts=loader_port.upstream_facts(), deadline=deadline, out=points)
    return points


def _compute(job: PreviewJob, state: RunState, deadline: limits.Deadline) -> None:
    roles = [r for r in ("CANDIDATE", "BASELINE") if r in job.targets]
    for role in roles:
        try:
            state.loads[role] = loader_port.load(job.targets[role].source_text, preferred=job.preferred_loader,
                                                 allow_definition_file=job.allow_definition_file)
        except PreviewError as exc:
            state.refused[role] = exc
            raise
        deadline.check()
    loader_port.upstream_facts()  # the context literals are read from upstream for every strategy
    plan = ["target_candidate"]
    if "BASELINE" in job.targets:
        plan.append("target_baseline")
    if job.mode == "OVERLAP":
        plan.append("target_second")
    if job.mode == "PREFIX_INVARIANCE":
        plan.append("target_perturbed")
    # A3 U-R6: every helper binding is proven against the source before any bar is computed.
    candidate = job.targets["CANDIDATE"]
    if candidate.helpers:
        validate = loader_port.definition_validator()
        outcome = state.loads["CANDIDATE"]
        entry = str(outcome.receipt.get("entrypoint"))
        for raw in candidate.helpers:
            state.helper_plans.append(helper_port.check(candidate.source_text, entry, outcome.contract, candidate.pins,
                                                        helper_port.binding_of(raw), validate))
        outcome.receipt["helpers"] = [plan.receipt for plan in state.helper_plans]
    plan += [f"helper_{p.binding.layer_id}" for p in state.helper_plans]
    state.expected_series = plan
    s1 = context_loop.prepare(job.bars.rows, job.bars.interval_ms)
    cand = _evaluate(job, state, "target_candidate", "CANDIDATE", s1, job.bars, deadline)
    for helper in state.helper_plans:
        points: list[context_loop.Point] = []
        state.series[f"helper_{helper.binding.layer_id}"] = points
        fn = helper_port.callable_of(state.loads["CANDIDATE"].entrypoint, helper.binding.symbol)
        helper_port.evaluate(fn, helper, state.loads["CANDIDATE"].contract, s1, lead_in=job.bars.lead_in_count,
                             evaluation_count=job.bars.evaluation_count, pins=candidate.pins, facts=loader_port.upstream_facts(),
                             deadline=deadline, out=points)
    if job.mode == "OVERLAP":
        assert job.second_window is not None
        s2 = context_loop.prepare(job.second_window.rows, job.second_window.interval_ms)
        second = _evaluate(job, state, "target_second", "CANDIDATE", s2, job.second_window, deadline)
        state.receipt = modes.overlap(cand, second, job.bars.rows, job.second_window.rows)
    elif job.mode == "PREFIX_INVARIANCE":
        assert job.perturbation is not None
        k, seed = job.perturbation["cutoff_index"], job.perturbation["seed"]
        pert = _evaluate(job, state, "target_perturbed", "CANDIDATE", modes.perturb(s1, k, seed), job.bars, deadline)
        state.receipt = modes.prefix_invariance(cand, pert, k, seed)
    elif "BASELINE" in job.targets:
        base = _evaluate(job, state, "target_baseline", "BASELINE", s1, job.bars, deadline)
        if job.mode == "REFACTOR_PARITY":
            b, c = job.targets["BASELINE"], job.targets["CANDIDATE"]
            state.receipt = modes.refactor_parity(base, cand, b.source_digest, c.source_digest, b.pins, c.pins)


def _assemble(job: PreviewJob, state: RunState, writer: ArtifactWriter, stopped: bool) -> None:
    loader_rows: list[dict[str, Any]] = []
    contract_rows: list[dict[str, Any]] = []
    for role in ("CANDIDATE", "BASELINE"):
        if role in state.loads:
            loader_rows += text_rows(role, dict(state.loads[role].receipt, label=LABEL))
            contract_rows += text_rows(role, state.loads[role].contract)
        elif role in state.refused:
            exc = state.refused[role]
            loader_rows += text_rows(role, {"strategy": exc.strategy, "outcome": exc.terminal, "code": exc.code,
                                            "origin": exc.origin, "notes": exc.notes, "label": LABEL})
    if loader_rows:
        writer.add("loader", "TEXT", "Preview loader receipt", loader_rows, columns=TEXT_COLUMNS)
    if contract_rows:
        writer.add("contract", "TEXT", "ALPHA_CONTRACT read by the loader", contract_rows, columns=TEXT_COLUMNS)
    for key in state.expected_series:
        points = state.series.get(key)
        if points is None:
            writer.declare_not_persisted(key, "SERIES", "Target preview (not computed)", s3errors.NP_TIMED_OUT)
            continue
        expected = (job.second_window or job.bars).evaluation_count if key == "target_second" else job.bars.evaluation_count
        add_series(writer, key, points, "PARTIAL" if stopped or len(points) < expected else "COMPLETE")
    if job.mode != "TARGET":
        if state.receipt is not None:
            writer.add("e2", "TABLE", f"E2 {job.mode} receipt", [state.receipt.as_row()], columns=modes.E2_COLUMNS)
        elif state.expected_series:
            writer.declare_not_persisted("e2", "TABLE", f"E2 {job.mode} receipt", s3errors.NP_TIMED_OUT,
                                         columns=modes.E2_COLUMNS)


def _modules_line() -> str:
    return "modules: " + " ".join(f"{m}={'loaded' if m in sys.modules else 'absent'}" for m in ("numpy", "pydantic"))


class NoAddressableResult(Exception):
    pass


def run(doc: dict[str, Any] | None, *, read_bytes: int | None = None, options: Options | None = None,
        started_wall: float | None = None, started_cpu: float | None = None, load_error: JobRejected | None = None,
        enforcement: dict[str, dict[str, str]] | None = None) -> dict[str, Any]:
    """Execute one preview job document in-process and return the result document."""
    options = options or Options(apply_rlimits=False, install_alarm=False)
    started_wall = time.monotonic() if started_wall is None else started_wall
    started_cpu = time.process_time() if started_cpu is None else started_cpu
    io_counter = limits.IoCounter(read_bytes=read_bytes or 0)
    enf = base_enforcement()
    enf.update(enforcement or {})
    budget = limits.Budget()
    deadline = limits.Deadline(budget.wall_ms, budget.cpu_ms, started_wall, started_cpu)
    contract: Contract | None = None
    job: PreviewJob | None = None
    rejected: JobRejected | None = None
    try:
        contract = load_contract()
        if load_error is not None:
            raise load_error
        job = validate_job(doc or {}, contract)
    except JobRejected as rej:
        rejected = rej
    except s3errors.BudgetExceeded as exc:
        rejected = JobRejected(exc.code, exc.detail, doc=doc)
        limits.CANCEL.requested = limits.CANCEL.requested or exc.code == s3errors.CANCELLED
    except Exception as exc:  # noqa: BLE001 - unreadable/unsupported contract is a worker defect
        rejected = JobRejected(s3errors.WORKER_INTERNAL_ERROR, f"contract load failed ({type(exc).__name__})", doc=doc)

    result: dict[str, Any] = {
        "schema_version": RESULT_SCHEMA_VERSION, "analysis_id": None, "attempt_id": None, "fencing_token": None,
        "status": "FAILED", "terminal_reason": None, "artifacts": [], "stdout_tail": "", "stderr_tail": "",
        "usage": None, "reproducibility": None, "coverage": None, "episode_set": None, "failure": None,
    }
    writer = ArtifactWriter(budget, options.artifact_dir, io_counter)
    out_tail = err_tail = ""
    if rejected is None and limits.CANCEL.requested:
        assert job is not None
        rejected = JobRejected(s3errors.CANCELLED, "cancelled before compute started", doc=job.raw)
    if rejected is not None:
        a, b, f = rejected.ids()
        if a is None or b is None or f is None:
            raise NoAddressableResult(f"{rejected.code}: {rejected.detail}")
        if limits.CANCEL.requested or rejected.code == s3errors.CANCELLED:
            result.update(analysis_id=a, attempt_id=b, fencing_token=f, status="CANCELLED",
                          terminal_reason=s3errors.CANCELLED,
                          failure={"code": s3errors.CANCELLED, "detail": "termination received before compute started"})
        else:
            result.update(analysis_id=a, attempt_id=b, fencing_token=f, status="FAILED", terminal_reason=rejected.code,
                          failure={"code": rejected.failure_code, "detail": rejected.detail})
            err_tail = "".join(f"{e}\n" for e in rejected.errors[:20])[-budget.stderr_bytes:] if budget.stderr_bytes else ""
    else:
        assert job is not None
        result.update(analysis_id=job.analysis_id, attempt_id=job.attempt_id, fencing_token=job.fencing_token)
        budget = job.budget
        writer.budget = budget
        if options.apply_rlimits:
            enf.update(limits.apply_rlimits(budget, True))
        deadline = limits.Deadline(budget.wall_ms, budget.cpu_ms, started_wall, started_cpu)
        if options.install_alarm:
            enf["wall_alarm"] = limits.install_wall_alarm(deadline.remaining_wall_s() + limits.ALARM_GRACE_MS / 1000.0)
        state = RunState()
        status, reason, failure, stopped = "SUCCEEDED", None, None, False
        with limits.sandboxed_process() as sb, limits.captured_streams(budget.stdout_bytes, budget.stderr_bytes) as (out, err):
            enf.update(sb)
            try:
                try:
                    _compute(job, state, deadline)
                except PreviewError as exc:
                    status, reason, failure = "FAILED", exc.terminal, {"code": exc.code, "detail": exc.detail}
                except s3errors.BudgetExceeded as exc:
                    status, reason, stopped = exc.status, exc.code, True
                    failure = {"code": exc.code, "detail": f"{exc.detail}; bars after the last computed one were not computed"}
                except MemoryError:
                    status, reason = "FAILED", s3errors.MEMORY_LIMIT
                    failure = {"code": s3errors.MEMORY_LIMIT, "detail": "the attempt reached its memory limit"}
                    state.series.clear()
                except RecursionError:
                    status, reason = "FAILED", PREVIEW_OUTPUT_INVALID
                    failure = {"code": PREVIEW_ENTRYPOINT_RAISED, "detail": "the entrypoint reached the recursion limit"}
                except Exception as exc:  # noqa: BLE001 - typed, never a traceback
                    status, reason = "FAILED", s3errors.WORKER_INTERNAL_ERROR
                    failure = {"code": s3errors.WORKER_INTERNAL_ERROR, "detail": f"unexpected {type(exc).__name__}"}
                finally:
                    limits.clear_wall_alarm()
                if status == "FAILED":
                    state.series.clear()  # a failed preview never shows numbers (no partial series on FAILED)
                    state.receipt = None
                    state.expected_series = []
                if options.install_alarm:
                    limits.install_wall_alarm(max(deadline.remaining_wall_s() + limits.ALARM_GRACE_MS / 1000.0,
                                                  ASSEMBLY_ALARM_S))
                try:
                    _assemble(job, state, writer, stopped)
                except s3errors.BudgetExceeded:
                    writer.manifests = []
                    if status == "SUCCEEDED":
                        status, reason = "TIMED_OUT", s3errors.WALL_TIME_LIMIT
                        failure = {"code": s3errors.WALL_TIME_LIMIT, "detail": "artifact assembly exceeded the wall limit"}
                finally:
                    limits.clear_wall_alarm()
                computed = len(state.series.get("target_candidate") or [])
                if computed or status in ("SUCCEEDED", "TIMED_OUT", "CANCELLED"):
                    complete = not stopped and computed == job.bars.evaluation_count
                    result["coverage"] = {"state": "COMPLETE" if complete else "PARTIAL", "bars_scanned": computed,
                                          "next_cursor": None}
            except s3errors.BudgetExceeded as exc:  # a late alarm outside the inner handlers
                limits.clear_wall_alarm()
                status, reason = exc.status, exc.code
                failure = {"code": exc.code, "detail": exc.detail}
                writer.manifests = []
            print(limits.enforcement_line(enf), file=err)
            print(_modules_line(), file=err)
            strategy = ",".join(f"{r}:{o.receipt.get('strategy')}" for r, o in sorted(state.loads.items())) or "none"
            print(f"preview {job.preview_id} analysis {job.analysis_id} mode {job.mode} loader {strategy} finished",
                  file=err)
        if status == "SUCCEEDED" and writer.truncated_any:
            status, reason = "PARTIAL", s3errors.OUTPUT_CAP_REACHED
        if limits.CANCEL.requested and status in ("SUCCEEDED", "PARTIAL"):
            status, reason = "CANCELLED", s3errors.CANCELLED
            failure = {"code": s3errors.CANCELLED, "detail": "termination received after compute; artifacts as written"}
        if writer.truncated_any and result["coverage"] is not None:
            result["coverage"]["state"] = "PARTIAL"
        result.update(status=status, terminal_reason=reason, failure=failure if status not in ("SUCCEEDED", "PARTIAL") else None)
        out_tail, err_tail = out.tail(), err.tail()
    result["artifacts"] = writer.manifests
    result["stdout_tail"] = out_tail
    result["stderr_tail"] = err_tail
    result["usage"] = limits.usage_block(deadline, io_counter)
    if job is not None:
        result["enforcement"] = enforcement_map(enf)
    result["reproducibility"] = reproducibility(doc, job)
    if contract is not None:
        problems = contract.result_validator.errors(result)
        if problems:
            safe = dict(result)
            safe.update(status="FAILED", terminal_reason=s3errors.WORKER_INTERNAL_ERROR, artifacts=[], coverage=None,
                        failure={"code": s3errors.WORKER_INTERNAL_ERROR, "detail": "the result failed result.schema.json"})
            safe["stderr_tail"] = ("".join(p[:300] + "\n" for p in problems[:20]))[-8192:]
            return safe
    return result


def write_json(path: Path, doc: dict[str, Any]) -> int:
    data = (compact_json(doc) + "\n").encode("utf-8")
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(tmp, flags, 0o640)
    with os.fdopen(fd, "wb") as fh:
        fh.write(data)
    os.replace(tmp, path)
    return len(data)


def main(argv: list[str] | None = None) -> int:
    previous = limits.install_termination_handlers()
    try:
        return _main(argv)
    finally:
        limits.restore_handlers(previous)


def _main(argv: list[str] | None) -> int:
    started_wall, started_cpu = time.monotonic(), time.process_time()
    parser = argparse.ArgumentParser(prog="ai_native_preview.run_preview", description="Run one AI Native preview job.")
    parser.add_argument("--job", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--artifact-dir", type=Path, default=None)
    parser.add_argument("--no-rlimit", action="store_true", help="skip setrlimit (tests); deadlines still apply")
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:
        return 2 if exc.code else 0
    enforcement: dict[str, dict[str, str]] = {}
    if not args.no_rlimit:
        enforcement.update(limits.apply_rlimits(limits.Budget(), True))
    artifact_dir = None
    if args.artifact_dir is not None:
        try:
            args.artifact_dir.mkdir(parents=True, exist_ok=True)
            artifact_dir = args.artifact_dir
        except OSError:
            print("artifact dir not writable", file=sys.stderr)
            return 2
    doc: dict[str, Any] | None = None
    load_error: JobRejected | None = None
    read_bytes = 0
    try:
        doc, read_bytes = read_job_file(args.job)
    except JobRejected as rej:
        load_error = rej
    options = Options(artifact_dir=artifact_dir, apply_rlimits=not args.no_rlimit, install_alarm=True)
    try:
        result = run(doc, read_bytes=read_bytes, options=options, started_wall=started_wall, started_cpu=started_cpu,
                     load_error=load_error, enforcement=enforcement)
    except NoAddressableResult as exc:
        limits.clear_wall_alarm()
        print(f"no addressable result: {exc}", file=sys.stderr)
        return 4
    limits.clear_wall_alarm()
    try:
        write_json(args.out, result)
    except OSError:
        print("result could not be written", file=sys.stderr)
        return 3
    return 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
