"""Budgets and process limits: wall/CPU stops with partial artifacts, SIGALRM backstop, SIGTERM,
network/subprocess denial, stream tails, rlimits (macOS vs Linux)."""

from __future__ import annotations

import json
import os
import signal
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

import ai_native_analysis_support as s
from ai_native_analysis import errors, limits
from ai_native_analysis.features import FEATURE_NAMES, FeatureContext

_REAL_VALUE = FeatureContext.value


def slow_value(delay):
    def wrapper(self, name, i):
        time.sleep(delay)
        return _REAL_VALUE(self, name, i)
    return wrapper


def busy_value(self, name, i):
    end = time.process_time() + 0.004
    while time.process_time() < end:
        pass
    return _REAL_VALUE(self, name, i)


def heavy_job(n=8192, wall_ms=200, **kw):
    return s.make_job("CANDLE_FEATURES", {"features": list(FEATURE_NAMES), "window": 512, "events": []},
                      bars=s.lcg_series(n), budget={"wall_ms": wall_ms, **kw.pop("budget", {})}, **kw)


class CooperativeStops(unittest.TestCase):
    def test_wall_budget_gives_timed_out_with_partial_artifacts(self):
        job = s.make_job("EPISODES", {"predicate": {"feature": "range", "op": ">=", "value": "1.2"},
                                      "overlap_policy": "NON_OVERLAPPING_FIRST_WINS", "horizon_bars": 3},
                         bars=s.lcg_series(400), labels_allowed=True, budget={"wall_ms": 200})
        with mock.patch.object(FeatureContext, "value", slow_value(0.002)):
            r = s.run_inproc(job)
        self.assertEqual(r["status"], "TIMED_OUT")
        self.assertEqual(r["terminal_reason"], errors.WALL_TIME_LIMIT)
        self.assertEqual(r["failure"]["code"], errors.WALL_TIME_LIMIT)
        scanned = r["coverage"]["bars_scanned"]
        self.assertTrue(0 < scanned < 400, scanned)
        self.assertEqual(r["coverage"], {"state": "PARTIAL", "bars_scanned": scanned,
                                         "next_cursor": f"t:{s.T0 + scanned * s.H1}"})
        events = s.artifact(r, "events")
        self.assertEqual(events["coverage"], "PARTIAL")
        self.assertFalse(events["truncated"])
        self.assertEqual(r["episode_set"]["coverage"], "PARTIAL")
        self.assertEqual(r["episode_set"]["scanned_range"]["bars_scanned"], scanned)
        self.assertTrue(s.result_validator().is_valid(r))

    def test_cpu_budget_gives_cpu_time_limit(self):
        job = s.make_job("CANDLE_FEATURES", {"features": ["body"], "window": 20, "events": []},
                         bars=s.lcg_series(2000), budget={"cpu_ms": 150, "wall_ms": 20000})
        with mock.patch.object(FeatureContext, "value", busy_value):
            r = s.run_inproc(job)
        self.assertEqual(r["status"], "TIMED_OUT")
        self.assertEqual(r["terminal_reason"], errors.CPU_TIME_LIMIT)
        self.assertEqual(s.artifact(r, "features")["coverage"], "PARTIAL")

    def test_timed_out_formula_declares_its_output_not_persisted(self):
        job = s.make_job("FORMULA", {"expression": "rolling_std(a, 4000)", "output_name": "vol"},
                         series={"a": [str(i % 7) for i in range(8192)]}, budget={"wall_ms": 100, "cpu_ms": 100})
        r = s.run_inproc(job)
        self.assertEqual(r["status"], "TIMED_OUT")
        vol = s.artifact(r, "vol")
        self.assertEqual(vol["storage"], "NOT_PERSISTED")
        self.assertEqual(vol["not_persisted_reason"], errors.NP_TIMED_OUT)
        self.assertTrue(s.result_validator().is_valid(r))

    def test_sigalrm_backstop_interrupts_a_blocked_computation(self):
        calls = {"n": 0}

        def blocked(self, name, i):
            calls["n"] += 1
            if calls["n"] == 1:
                time.sleep(5)
            return _REAL_VALUE(self, name, i)

        job = s.make_job("CANDLE_FEATURES", {"features": ["body"], "window": 20, "events": []},
                         bars=s.lcg_series(10), budget={"wall_ms": 300})
        t0 = time.monotonic()
        with mock.patch.object(FeatureContext, "value", blocked):
            r = s.run_inproc(job, install_alarm=True)
        self.assertLess(time.monotonic() - t0, 2.5)
        self.assertEqual(r["status"], "TIMED_OUT")
        self.assertEqual(r["terminal_reason"], errors.WALL_TIME_LIMIT)

    def test_memory_error_is_typed(self):
        job = s.make_job("CANDLE_FEATURES", {"features": ["body"], "window": 20, "events": []}, bars=s.lcg_series(10))

        def oom(self, name, i):
            raise MemoryError

        with mock.patch.object(FeatureContext, "value", oom):
            r = s.run_inproc(job)
        self.assertEqual(r["status"], "FAILED")
        self.assertEqual(r["terminal_reason"], errors.MEMORY_LIMIT)
        self.assertEqual(r["artifacts"], [])


class CliStops(unittest.TestCase):
    def test_cli_wall_limit_on_a_deliberately_slow_job(self):
        code, r, proc = s.run_cli(heavy_job(), "--no-rlimit")
        self.assertEqual(code, 0, proc.stderr)
        self.assertEqual(r["status"], "TIMED_OUT")
        feats = s.artifact(r, "features")
        self.assertEqual(feats["coverage"], "PARTIAL")
        self.assertLess(feats["rows_count"], 8192)
        self.assertEqual(r["coverage"]["next_cursor"], f"t:{s.T0 + r['coverage']['bars_scanned'] * s.H1}")
        self.assertTrue(s.result_validator().is_valid(r))

    def test_sigterm_is_cancelled_with_partial_artifacts(self):
        """Deterministic: the worker writes --running-out only once the job is validated and compute is
        about to start; the test waits for that file (no fixed sleep) and signals at once."""
        with tempfile.TemporaryDirectory() as tmp:
            job_path = Path(tmp) / "job.json"
            out = Path(tmp) / "out.json"
            running = Path(tmp) / "running.json"
            job_path.write_text(json.dumps(heavy_job(wall_ms=60000)))
            proc = subprocess.Popen([sys.executable, "-I", "-B", str(s.WORKER_ROOT / "worker.py"), "--job", str(job_path),
                                     "--out", str(out), "--running-out", str(running), "--no-rlimit"], cwd=tmp)
            deadline = time.monotonic() + 60
            while not running.exists() and proc.poll() is None and time.monotonic() < deadline:
                time.sleep(0.005)
            self.assertTrue(running.exists(), "the worker never reported RUNNING")
            proc.send_signal(signal.SIGTERM)
            self.assertEqual(proc.wait(timeout=60), 0)
            r = json.loads(out.read_text())
        self.assertEqual(r["status"], "CANCELLED", r["failure"])
        self.assertEqual(r["terminal_reason"], errors.CANCELLED)
        feats = s.artifact(r, "features")
        self.assertEqual(feats["coverage"], "PARTIAL")
        self.assertLess(feats["rows_count"], 8192)
        self.assertEqual(r["coverage"]["state"], "PARTIAL")
        self.assertTrue(s.result_validator().is_valid(r))

    def test_sigterm_before_compute_is_cancelled_not_failed(self):
        """A termination that lands while the job is still being loaded/validated (the server case)."""
        job = heavy_job(wall_ms=60000)
        with tempfile.TemporaryDirectory() as tmp:
            job_path = Path(tmp) / "job.json"
            out = Path(tmp) / "out.json"
            job_path.write_text(json.dumps(job))
            code = ("import os, signal, sys; sys.path.insert(0, %r)\n"
                    "from ai_native_analysis import run_job, job as jobmod\n"
                    "real = jobmod.validate_job\n"
                    "def validate(doc, contract=None):\n"
                    "    os.kill(os.getpid(), signal.SIGTERM)\n"
                    "    return real(doc, contract)\n"
                    "run_job.validate_job = validate\n"
                    "sys.exit(run_job.main(['--job', %r, '--out', %r, '--no-rlimit']))\n"
                    ) % (str(s.WORKER_ROOT), str(job_path), str(out))
            proc = subprocess.run([sys.executable, "-I", "-B", "-c", code], capture_output=True, text=True, timeout=60)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            r = json.loads(out.read_text())
        self.assertEqual(r["status"], "CANCELLED")
        self.assertEqual(r["terminal_reason"], errors.CANCELLED)
        self.assertEqual(r["artifacts"], [])
        self.assertTrue(s.result_validator().is_valid(r))

    def test_rlimits_are_reported_per_platform(self):
        job = s.make_job("CANDLE_FEATURES", {"features": ["body"], "window": 20, "events": []}, bars=s.lcg_series(8))
        code, r, proc = s.run_cli(job)
        self.assertEqual(code, 0, proc.stderr)
        line = [ln for ln in r["stderr_tail"].splitlines() if ln.startswith("limits:")][0]
        self.assertIn("rlimit_cpu=ENFORCED", line)
        self.assertIn("rlimit_fsize=ENFORCED", line)
        self.assertIn("network=ENFORCED", line)
        self.assertIn("container=NOT_ENFORCED", line)
        enf = r["enforcement"]
        self.assertEqual(enf["rlimit_cpu"], "ENFORCED")
        self.assertEqual(enf["network"], "BEST_EFFORT")
        self.assertEqual(enf["container"], "NOT_ENFORCED")
        self.assertEqual(enf["rlimit_as"], "NOT_ENFORCED" if sys.platform == "darwin" else "ENFORCED")
        if sys.platform == "darwin":
            self.assertIn("rlimit_as=NOT_ENFORCED", line)
        elif sys.platform.startswith("linux"):
            self.assertIn("rlimit_as=ENFORCED", line)

    @unittest.skipUnless(sys.platform.startswith("linux"), "RLIMIT_AS is not enforced by darwin (reported NOT_ENFORCED)")
    def test_linux_address_space_limit_stops_a_large_allocation(self):
        code = ("import sys; sys.path.insert(0, %r)\n"
                "from ai_native_analysis import limits\n"
                "enf = limits.apply_rlimits(limits.Budget(memory_bytes=128 * 1024 * 1024), True)\n"
                "assert enf['rlimit_as']['state'] == 'ENFORCED', enf\n"
                "try:\n    b = bytearray(512 * 1024 * 1024)\n    print('ALLOCATED')\n"
                "except MemoryError:\n    print('MEMORY_ERROR')\n") % str(s.WORKER_ROOT)
        out = subprocess.run([sys.executable, "-I", "-B", "-c", code], capture_output=True, text=True, timeout=60)
        self.assertIn("MEMORY_ERROR", out.stdout, out.stderr)


class InProcessCancellation(unittest.TestCase):
    def tearDown(self):
        limits.CANCEL.reset()

    def job(self):
        return s.make_job("CANDLE_FEATURES", {"features": ["body"], "window": 20, "events": []}, bars=s.lcg_series(200))

    def test_cancel_during_compute_keeps_partial_rows(self):
        calls = {"n": 0}

        def value(self_, name, i):
            calls["n"] += 1
            if calls["n"] == 50:
                limits.CANCEL.requested = True
            return _REAL_VALUE(self_, name, i)

        with mock.patch.object(FeatureContext, "value", value):
            r = s.run_inproc(self.job())
        self.assertEqual(r["status"], "CANCELLED")
        self.assertEqual(s.artifact(r, "features")["rows_count"], 50)
        self.assertEqual(r["coverage"], {"state": "PARTIAL", "bars_scanned": 50, "next_cursor": f"t:{s.T0 + 50 * s.H1}"})

    def test_cancel_before_compute_and_after_compute(self):
        limits.CANCEL.requested = True
        r = s.run_inproc(self.job())
        self.assertEqual((r["status"], r["artifacts"]), ("CANCELLED", []))
        limits.CANCEL.reset()
        from ai_native_analysis import run_job as rj
        real = rj._assemble

        def assemble(*a, **k):
            limits.CANCEL.requested = True  # e.g. SIGTERM while artifacts are written
            return real(*a, **k)

        with mock.patch.object(rj, "_assemble", assemble):
            r = s.run_inproc(self.job())
        self.assertEqual(r["status"], "CANCELLED")
        self.assertEqual(s.artifact(r, "features")["rows_count"], 200)
        self.assertTrue(s.result_validator().is_valid(r))

    def test_budget_stops_are_not_swallowed_by_generic_handlers(self):
        self.assertFalse(issubclass(errors.Cancelled, Exception))
        self.assertFalse(issubclass(errors.WallTimeout, Exception))


class Sandbox(unittest.TestCase):
    def test_network_and_subprocess_are_denied_then_restored(self):
        os.environ["HTTPS_PROXY"] = "http://proxy.invalid:1"
        try:
            with limits.sandboxed_process() as enf:
                self.assertEqual(enf["network"]["state"], limits.ENFORCED)
                with self.assertRaises(OSError):
                    socket.socket()
                with self.assertRaises(OSError):
                    socket.create_connection(("127.0.0.1", 9))
                with self.assertRaises(PermissionError):
                    subprocess.run(["true"])
                with self.assertRaises(PermissionError):
                    os.system("true")
                self.assertNotIn("HTTPS_PROXY", os.environ)
            sock = socket.socket()
            sock.close()
            self.assertEqual(os.environ.get("HTTPS_PROXY"), "http://proxy.invalid:1")
        finally:
            os.environ.pop("HTTPS_PROXY", None)

    def test_tail_buffer_keeps_the_last_bytes(self):
        buf = limits.TailBuffer(8192)
        buf.write("x" * 20000 + "END")
        self.assertEqual(len(buf.tail().encode()), 8192)
        self.assertTrue(buf.tail().endswith("END"))
        self.assertTrue(buf.truncated)

    def test_budget_is_clamped_to_the_profile(self):
        b = limits.Budget.from_job({"wall_ms": 10**9, "cpu_ms": 5, "memory_bytes": 10**12, "output_bytes": 10**12,
                                    "inline_rows_max": 10**6, "inline_bytes_max": 10**9, "stdout_bytes": 10**6,
                                    "stderr_bytes": 1})
        self.assertEqual((b.wall_ms, b.cpu_ms, b.memory_bytes, b.output_bytes), (60000, 5, 512 * 1024 * 1024, 16 * 1024 * 1024))
        self.assertEqual((b.inline_rows_max, b.inline_bytes_max, b.stdout_bytes, b.stderr_bytes), (2000, 262144, 8192, 1))


if __name__ == "__main__":
    unittest.main()
