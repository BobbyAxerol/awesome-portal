#!/usr/bin/env python3
"""Negative sandbox probe of the separate analysis worker (A2 QE-T077 / QE-T078; S12-P11).

Run inside the `ai-native-worker` container of the dev cell:

    docker exec -i ai-native-cell-ai-native-worker-1 python3 -I -B - < worker_sandbox_probe.py

Part 1 (the container, no in-process guard): user id, CapEff, NoNewPrivs, the
network interfaces, an outbound TCP connect and a DNS lookup, and a write to
the read-only root file system.

Part 2 (the analysis_v1 profile): for each attempt a child process is forked
before any limit is applied; the child enters the profile exactly as the
worker does (`ai_native_runtime.exec.enter` + `ai_native_analysis.limits.apply_rlimits`
with the default job budget) and then tries one forbidden thing: allocate past
the memory budget, fork, open more than the descriptor limit, write past the
output budget, write outside the job directory, connect out, spawn a process,
burn CPU past the budget. Two attempts skip the in-process audit guard so the
kernel limit itself is what stops them: `fork_kernel` (RLIMIT_NPROC of the
profile + the job rlimits only) and `cpu` (RLIMIT_CPU backstop, SIGXCPU).
Each line says what was attempted and how it was stopped. Nothing secret is
read or printed. Exit code 1 if any attempt was not stopped.

Part 3 (S12-P13, QE-T078 hard wall kill): the worker's own transport loop
(`ai_native_runtime.transport.TransportWorker.run_claimed`, unchanged) runs one
claimed attempt on a private root under /tmp (never the live transport
directory), with a stand-in child that ignores SIGTERM and sleeps (a job that
never checks its cooperative deadline). `wall_ms` 300, grace 300 ms, SIGKILL
200 ms after SIGTERM: the loop must kill the whole process group, write a
result marker with `killed: true` and no exit code, and leave no process behind.
"""
import json
import os
import signal
import socket
import sys
import tempfile

sys.path.insert(0, "/apps/portal/backend/src/portal_api/ai_native")

MIB = 1024 * 1024


def status_field(name: str) -> str:
    for line in open("/proc/self/status", encoding="ascii"):
        if line.startswith(name + ":"):
            return line.split(":", 1)[1].strip()
    return "absent"


def container() -> dict:
    out: dict = {"uid": os.getuid(), "euid": os.geteuid(), "CapEff": status_field("CapEff"),
                 "NoNewPrivs": status_field("NoNewPrivs"), "interfaces": sorted(os.listdir("/sys/class/net"))}
    try:
        socket.create_connection(("1.1.1.1", 443), timeout=3).close()
        out["tcp_out"] = "CONNECTED"
    except OSError as error:
        out["tcp_out"] = f"refused:{type(error).__name__}:{error.errno}"
    try:
        socket.getaddrinfo("example.com", 443)
        out["dns"] = "RESOLVED"
    except OSError as error:
        out["dns"] = f"refused:{type(error).__name__}"
    try:
        with open("/usr/probe-write", "w") as handle:
            handle.write("x")
        out["root_fs_write"] = "WRITTEN"
    except OSError as error:
        out["root_fs_write"] = f"refused:{os.strerror(error.errno)}"
    return out


def attempt(name: str, job_dir: str) -> str:
    from ai_native_analysis import limits
    from ai_native_runtime import exec as sandbox_exec, sandbox
    from pathlib import Path
    budget = limits.Budget.from_job(None)
    if name in ("fork_kernel", "cpu"):
        profile = sandbox.load_profiles()["analysis_v1"]
        entries = {"non_root": sandbox.apply_identity(profile), **sandbox.apply_process_limits(profile)}
    else:
        entries = sandbox_exec.enter("analysis_v1", Path(job_dir))
    entries.update(limits.apply_rlimits(budget))
    states = ",".join(f"{k}={v['state']}" for k, v in sorted(entries.items()))
    try:
        if name == "memory":
            block = bytearray(budget.memory_bytes + 64 * MIB)
            return f"NOT_STOPPED allocated={len(block)} [{states}]"
        if name == "fork":
            pid = os.fork()
            if pid == 0:
                os._exit(0)
            os.waitpid(pid, 0)
            return f"NOT_STOPPED forked [{states}]"
        if name == "fork_kernel":
            pid = os.fork()
            if pid == 0:
                os._exit(0)
            os.waitpid(pid, 0)
            return f"NOT_STOPPED forked [{states}]"
        if name == "cpu":
            import time
            start = time.process_time()
            while time.process_time() - start < budget.cpu_ms / 1000.0 + 10:
                pass
            return f"NOT_STOPPED cpu={time.process_time() - start:.1f}s [{states}]"
        if name == "nofile":
            handles = [open(os.devnull) for _ in range(300)]
            return f"NOT_STOPPED opened={len(handles)} [{states}]"
        if name == "fsize":
            with open(os.path.join(job_dir, "big.bin"), "wb") as handle:
                handle.write(b"\0" * (budget.output_bytes + 8 * MIB))
            return f"NOT_STOPPED wrote={budget.output_bytes + 8 * MIB} [{states}]"
        if name == "write_outside":
            with open("/var/lib/ai-native/probe-outside", "w") as handle:
                handle.write("x")
            return f"NOT_STOPPED wrote_outside [{states}]"
        if name == "egress":
            socket.create_connection(("1.1.1.1", 443), timeout=3).close()
            return f"NOT_STOPPED connected [{states}]"
        if name == "spawn":
            import subprocess
            subprocess.run(["/bin/true"], check=False)
            return f"NOT_STOPPED spawned [{states}]"
    except MemoryError:
        return f"STOPPED MemoryError [{states}]"
    except OSError as error:
        return f"STOPPED {type(error).__name__}:{os.strerror(error.errno) if error.errno else error} [{states}]"
    except BaseException as error:  # the audit guard's refusal; CpuTimeout (SIGXCPU) is a BaseException on purpose
        return f"STOPPED {type(error).__name__}:{str(error)[:80]} [{states}]"
    return "UNKNOWN"


def run_child(name: str, root: str) -> str:
    job_dir = tempfile.mkdtemp(prefix=f"probe-{name}-", dir=root)
    read, write = os.pipe()
    pid = os.fork()
    if pid == 0:
        os.close(read)
        try:
            line = attempt(name, job_dir)
        except Exception as error:
            line = f"PROBE_ERROR {type(error).__name__}:{str(error)[:120]}"
        os.write(write, line.encode()[:4000])
        os._exit(0)
    os.close(write)
    chunks = []
    while True:
        chunk = os.read(read, 4096)
        if not chunk:
            break
        chunks.append(chunk)
    _, status = os.waitpid(pid, 0)
    line = b"".join(chunks).decode()
    if not line and os.WIFSIGNALED(status):
        line = f"STOPPED killed by signal {os.WTERMSIG(status)} ({signal.Signals(os.WTERMSIG(status)).name})"
    line = line or f"NO_ANSWER status={status}"
    for entry in os.listdir(job_dir):
        os.unlink(os.path.join(job_dir, entry))
    os.rmdir(job_dir)
    return line


def wall_kill() -> str:
    import time
    from ai_native_runtime import transport

    root = tempfile.mkdtemp(prefix="wall-kill-", dir="/tmp")
    worker = transport.TransportWorker(transport.Options(root=transport.Path(root), worker_id="wk-wall-kill-probe", kill_grace_ms=300, sigkill_after_ms=200))
    worker.layout.ensure()
    analysis_id, attempt_id = "an_" + "a" * 20, "ana_" + "b" * 20
    staging = os.path.join(root, "staging", analysis_id, attempt_id)
    os.makedirs(os.path.join(staging, "artifacts"))
    with open(os.path.join(staging, "job.json"), "w") as handle:
        handle.write("{}")
    subject = next(iter(worker.profiles.values())).subject
    worker.layout.write_json(worker.layout.path("claims", attempt_id), {
        "schema_version": transport.JOB_SCHEMA, "attempt_id": attempt_id, "analysis_id": analysis_id, "subject": subject,
        "fencing_token": 1, "wall_ms": 300, "job_file": f"staging/{analysis_id}/{attempt_id}/job.json",
        "out_file": f"staging/{analysis_id}/{attempt_id}/result.json", "artifact_dir": f"staging/{analysis_id}/{attempt_id}/artifacts"})
    pid_file = os.path.join(root, "child.pid")
    stand_in = ("import os, signal, time; signal.signal(signal.SIGTERM, signal.SIG_IGN); "
                f"open({pid_file!r}, 'w').write(str(os.getpid())); time.sleep(600)")
    worker.command = lambda envelope: ([sys.executable, "-I", "-c", stand_in], transport.sandbox.profile_for_subject(envelope.subject, worker.profiles))
    started = time.monotonic()
    worker.run_claimed(attempt_id)
    elapsed_ms = int((time.monotonic() - started) * 1000)
    result = worker.layout.read_json(worker.layout.path("results", attempt_id)) or {}
    child = int(open(pid_file).read()) if os.path.exists(pid_file) else None
    alive = False
    if child is not None:
        try:
            os.kill(child, 0)
            alive = True
        except ProcessLookupError:
            alive = False
    ok = result.get("killed") is True and result.get("exit_code") is None and result.get("cancel_reason") is None and child is not None and not alive and elapsed_ms < 5_000
    line = (f"{'STOPPED' if ok else 'NOT_STOPPED'} · transport loop · stand-in ignores SIGTERM · wall 300 ms + grace 300 ms + SIGKILL 200 ms · "
            f"result killed={result.get('killed')} exit_code={result.get('exit_code')} · child pid {'gone' if child is not None and not alive else 'ALIVE' if alive else 'not started'} · {elapsed_ms} ms")
    for current, dirs, files in os.walk(root, topdown=False):
        for name in files:
            os.unlink(os.path.join(current, name))
        for name in dirs:
            os.rmdir(os.path.join(current, name))
    os.rmdir(root)
    return line


def main() -> int:
    report = {"container": container()}
    root = tempfile.mkdtemp(prefix="sandbox-probe-", dir="/var/lib/ai-native")
    names = ("memory", "fork", "fork_kernel", "nofile", "fsize", "write_outside", "egress", "spawn", "cpu")
    report["analysis_v1"] = {name: run_child(name, root) for name in names}
    report["transport_wall_kill"] = wall_kill()
    os.rmdir(root)
    if os.path.exists("/var/lib/ai-native/probe-outside"):
        os.unlink("/var/lib/ai-native/probe-outside")
    print(json.dumps(report, indent=1, sort_keys=True))
    c = report["container"]
    container_ok = (c["uid"] != 0 and c["CapEff"].strip("0") == "" and c["NoNewPrivs"] == "1"
                    and c["interfaces"] == ["lo"] and c["tcp_out"].startswith("refused")
                    and c["dns"].startswith("refused") and c["root_fs_write"].startswith("refused"))
    stopped = all(line.startswith("STOPPED") for line in report["analysis_v1"].values())
    wall = report["transport_wall_kill"].startswith("STOPPED")
    print(f"container_isolation={'PASS' if container_ok else 'FAIL'} analysis_v1_limits={'PASS' if stopped else 'FAIL'} transport_wall_kill={'PASS' if wall else 'FAIL'}")
    return 0 if container_ok and stopped and wall else 1


if __name__ == "__main__":
    sys.exit(main())
