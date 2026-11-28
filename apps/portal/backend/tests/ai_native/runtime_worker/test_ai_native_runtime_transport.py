"""S11-B3 · worker side of the file staging transport (BR-36 / F6-01, F14-04).

The control-api side writes the envelope exactly as ``file-transport.ts``
does (the control-api spec checks the same layout from its side). A real
job runs the real analysis worker under its sandbox profile; the cancel and
wall-kill cases run a stand-in interpreter (``/bin/sh`` script with a trap)
with injected short limits, so nothing sleeps 10 s and nothing outlives the
test.
"""

from __future__ import annotations

import json
import os
import stat
import threading
import time
import unittest
from pathlib import Path

from ai_native_runtime_support import result_validator, sample_job, temp_dir

from ai_native_runtime import transport

B32 = "abcdefghijklmnopqrstuvwxyz234567"


def ident(prefix: str, seed: int) -> str:
    return prefix + "_" + "".join(B32[(seed * 7 + i * 3) % 32] for i in range(20))


def publish(root: Path, job: dict, subject: str = "ai_native.analysis.v1", wall_ms: int | None = None, out_file: str | None = None) -> str:
    """What `FileStagingAnalysisTransport.publish` writes: the staged job file and the id-only envelope."""
    analysis_id, attempt_id = job["analysis_id"], job["attempt_id"]
    attempt_dir = root / "staging" / analysis_id / attempt_id
    (attempt_dir / "artifacts").mkdir(parents=True, exist_ok=True)
    (attempt_dir / "job.json").write_text(json.dumps(job), encoding="utf-8")
    layout = transport.Layout(root)
    layout.ensure()
    layout.write_json(layout.path("jobs", attempt_id), {
        "schema_version": transport.JOB_SCHEMA, "subject": subject, "analysis_id": analysis_id, "attempt_id": attempt_id,
        "fencing_token": job["fencing_token"], "wall_ms": wall_ms if wall_ms is not None else job["budget"]["wall_ms"],
        "job_file": f"staging/{analysis_id}/{attempt_id}/job.json", "out_file": out_file or f"staging/{analysis_id}/{attempt_id}/result.json",
        "artifact_dir": f"staging/{analysis_id}/{attempt_id}/artifacts", "issued_at_utc_ms": 1790000000000,
    })
    return attempt_id


def fake_python(folder: Path, script: str) -> str:
    path = folder / "fake-python.sh"
    path.write_text("#!/bin/sh\n" + script + "\n", encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR)
    return str(path)


class TransportTests(unittest.TestCase):
    def setUp(self) -> None:
        self.root = temp_dir("root")

    def marker(self, name: str, attempt_id: str) -> dict:
        return json.loads(transport.Layout(self.root).path(name, attempt_id).read_text(encoding="utf-8"))

    def test_limits_and_layout_match_the_control_api_side(self):
        self.assertEqual(transport.LIMITS, {"maxPendingJobs": 64, "maxJobBytes": 33_554_432, "maxMarkerBytes": 16_384, "heartbeatFreshMs": 30_000,
                                            "maxScanFiles": 256})
        self.assertEqual(transport.DIRS, ("jobs", "claims", "running", "results", "acked", "cancel", "workers", "tmp"))

    def test_runs_a_real_job_under_its_profile_and_writes_running_and_result_markers(self):
        job = sample_job("formula", ident("an", 1), ident("ana", 1))
        attempt_id = publish(self.root, job)
        worker = transport.TransportWorker(transport.Options(root=self.root, worker_id="wk-test-1"))
        self.assertEqual(worker.loop(once=True), 1)
        heartbeat = json.loads((self.root / "transport" / "workers" / "wk-test-1.json").read_text(encoding="utf-8"))
        self.assertEqual(heartbeat["schema_version"], transport.WORKER_SCHEMA)
        self.assertEqual(self.marker("running", attempt_id)["attempt_id"], attempt_id)
        result_marker = self.marker("results", attempt_id)
        self.assertEqual((result_marker["exit_code"], result_marker["killed"], result_marker["cancel_reason"]), (0, False, None))
        self.assertTrue((self.root / "transport" / "claims" / f"{attempt_id}.json").exists())
        self.assertFalse((self.root / "transport" / "jobs" / f"{attempt_id}.json").exists())
        result = json.loads((self.root / "staging" / job["analysis_id"] / attempt_id / "result.json").read_text(encoding="utf-8"))
        self.assertEqual(result["status"], "SUCCEEDED")
        self.assertEqual(result["enforcement"]["rlimit_nproc"], "ENFORCED")
        self.assertEqual(result_validator().errors(result), [])

    def test_a_job_cancelled_before_it_started_never_spawns(self):
        job = sample_job("formula", ident("an", 2), ident("ana", 2))
        attempt_id = publish(self.root, job)
        layout = transport.Layout(self.root)
        layout.write_json(layout.path("cancel", attempt_id), {"schema_version": transport.CANCEL_SCHEMA, "attempt_id": attempt_id,
                                                              "reason_code": "TASK_STOPPED", "requested_at_utc_ms": 1})
        transport.TransportWorker(transport.Options(root=self.root)).loop(once=True)
        self.assertFalse(layout.path("running", attempt_id).exists())
        self.assertEqual(self.marker("results", attempt_id)["cancel_reason"], "TASK_STOPPED")

    def test_cancel_file_stops_a_running_process_with_sigterm(self):
        job = sample_job("formula", ident("an", 3), ident("ana", 3))
        attempt_id = publish(self.root, job)
        log = self.root / "signals.log"
        python = fake_python(self.root, f"trap 'echo TERM >> {log}; exit 0' TERM\necho START >> {log}\nwhile :; do sleep 0.02; done")
        worker = transport.TransportWorker(transport.Options(root=self.root, python=python, poll_s=0.02))
        layout = transport.Layout(self.root)

        def cancel_when_running() -> None:
            for _ in range(500):
                if layout.path("running", attempt_id).exists() and log.exists():
                    layout.write_json(layout.path("cancel", attempt_id), {"schema_version": transport.CANCEL_SCHEMA, "attempt_id": attempt_id,
                                                                          "reason_code": "USER_CANCELLED", "requested_at_utc_ms": 1})
                    return
                time.sleep(0.01)

        helper = threading.Thread(target=cancel_when_running)
        helper.start()
        started = time.monotonic()
        worker.loop(once=True)
        helper.join(timeout=10)
        marker = self.marker("results", attempt_id)
        self.assertEqual((marker["killed"], marker["cancel_reason"], marker["exit_code"]), (False, "USER_CANCELLED", 0))
        self.assertEqual(log.read_text().split(), ["START", "TERM"])
        self.assertLess(time.monotonic() - started, 15)

    def test_wall_limit_kills_a_process_that_ignores_sigterm(self):
        job = sample_job("formula", ident("an", 4), ident("ana", 4))
        attempt_id = publish(self.root, job, wall_ms=1_500)  # a shell can take > 300 ms to start here (F6-14 note)
        log = self.root / "signals.log"
        # The trap handles SIGTERM and keeps looping (the F6-14 pattern), so only the SIGKILL after the delay ends it.
        python = fake_python(self.root, f"trap 'echo TERM >> {log}' TERM\necho START >> {log}\nwhile :; do sleep 0.02; done")
        worker = transport.TransportWorker(transport.Options(root=self.root, python=python, poll_s=0.02, kill_grace_ms=100, sigkill_after_ms=300))
        started = time.monotonic()
        worker.loop(once=True)
        elapsed = time.monotonic() - started
        marker = self.marker("results", attempt_id)
        self.assertEqual((marker["killed"], marker["cancel_reason"], marker["exit_code"]), (True, None, None))
        self.assertEqual(log.read_text().split()[:2], ["START", "TERM"])
        self.assertGreaterEqual(elapsed, 1.85)  # killed by the SIGKILL after the delay, not by the SIGTERM it handled
        self.assertLess(elapsed, 10)

    def test_refuses_an_envelope_that_leaves_the_attempt_dir_without_running_it(self):
        job = sample_job("formula", ident("an", 5), ident("ana", 5))
        attempt_id = publish(self.root, job, out_file="../escape.json")
        transport.TransportWorker(transport.Options(root=self.root)).loop(once=True)
        marker = self.marker("results", attempt_id)
        self.assertIn("job refused", marker["stderr_tail"])
        self.assertFalse(transport.Layout(self.root).path("running", attempt_id).exists())
        self.assertFalse((self.root.parent / "escape.json").exists())
        other = sample_job("formula", ident("an", 6), ident("ana", 6))
        unknown = publish(self.root, other, subject="ai_native.gpu.v9")
        transport.TransportWorker(transport.Options(root=self.root)).loop(once=True)
        self.assertIn("unknown subject", self.marker("results", unknown)["stderr_tail"])

    def test_two_workers_never_claim_the_same_job(self):
        attempt_id = publish(self.root, sample_job("formula", ident("an", 7), ident("ana", 7)))
        first = transport.TransportWorker(transport.Options(root=self.root, worker_id="wk-a"))
        second = transport.TransportWorker(transport.Options(root=self.root, worker_id="wk-b"))
        self.assertEqual(first.claim_next(), attempt_id)
        self.assertIsNone(second.claim_next())

    def test_a_taken_over_claim_runs_under_its_epoch_with_its_own_result_and_markers(self):
        """A4-D (QA-07): an envelope offered again as claim epoch 2 writes ``result.e2.json`` and markers ``<attempt>.e2.json`` with its epoch."""
        job = sample_job("formula", ident("an", 8), ident("ana", 8))
        attempt_id = publish(self.root, job, out_file=f"staging/{job['analysis_id']}/{ident('ana', 8)}/result.e2.json")
        layout = transport.Layout(self.root)
        envelope = json.loads(layout.path("jobs", attempt_id).read_text(encoding="utf-8"))
        layout.write_json(layout.path("jobs", attempt_id), {**envelope, "claim_epoch": 2})
        transport.TransportWorker(transport.Options(root=self.root, worker_id="wk-b")).loop(once=True)
        self.assertFalse(layout.path("running", attempt_id).exists())
        self.assertFalse(layout.path("results", attempt_id).exists())
        running = json.loads(layout.path("running", attempt_id, 2).read_text(encoding="utf-8"))
        result = json.loads(layout.path("results", attempt_id, 2).read_text(encoding="utf-8"))
        self.assertEqual((running["worker_id"], running["claim_epoch"]), ("wk-b", 2))
        self.assertEqual((result["worker_id"], result["claim_epoch"], result["exit_code"]), ("wk-b", 2, 0))
        staged = self.root / "staging" / job["analysis_id"] / attempt_id
        self.assertTrue((staged / "result.e2.json").is_file())
        self.assertFalse((staged / "result.json").exists())

    def test_epoch_one_markers_keep_their_name_and_carry_the_epoch_and_a_bad_epoch_is_refused(self):
        job = sample_job("formula", ident("an", 9), ident("ana", 9))
        attempt_id = publish(self.root, job)
        transport.TransportWorker(transport.Options(root=self.root, worker_id="wk-a")).loop(once=True)
        self.assertEqual(self.marker("results", attempt_id)["claim_epoch"], 1)
        self.assertEqual(self.marker("running", attempt_id)["claim_epoch"], 1)
        other = sample_job("formula", ident("an", 10), ident("ana", 10))
        bad = publish(self.root, other)
        layout = transport.Layout(self.root)
        envelope = json.loads(layout.path("jobs", bad).read_text(encoding="utf-8"))
        layout.write_json(layout.path("jobs", bad), {**envelope, "claim_epoch": 0})
        transport.TransportWorker(transport.Options(root=self.root)).loop(once=True)
        self.assertIn("claim epoch", self.marker("results", bad)["stderr_tail"])
        self.assertFalse(layout.path("running", bad).exists())

    def test_instance_identity_is_the_configured_id_else_hostname_and_boot(self):
        """A4-D: two replicas (or one container before and after a restart) never share a worker id."""
        previous = os.environ.pop("WORKER_INSTANCE_ID", None)
        try:
            first, second = transport.default_worker_id(), transport.default_worker_id()
            self.assertNotEqual(first, second)
            for value in (first, second):
                self.assertRegex(value, r"^wk-[A-Za-z0-9_.-]+-[0-9a-f]{6}$")
                self.assertLessEqual(len(value), 64)
            os.environ["WORKER_INSTANCE_ID"] = "wk-replica-2"
            self.assertEqual(transport.Options(root=self.root).worker_id, "wk-replica-2")
            os.environ["WORKER_INSTANCE_ID"] = "../bad"
            self.assertRegex(transport.Options(root=self.root).worker_id, r"^wk-")
        finally:
            os.environ.pop("WORKER_INSTANCE_ID", None)
            if previous is not None:
                os.environ["WORKER_INSTANCE_ID"] = previous

    def test_cli_refuses_a_missing_root(self):
        self.assertEqual(transport.main(["--root", str(self.root / "absent"), "--once"]), 2)
        self.assertEqual(transport.main(["--root", str(self.root), "--once", "--worker-id", "../bad"]), 2)


if __name__ == "__main__":
    unittest.main()
