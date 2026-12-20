"""S11-B3 · sandbox profiles and their negative tests (BR-38 / BR-46 / F6-10, BR-53 / F7-04).

Each negative test runs a child interpreter that enters the ``analysis_v1``
profile and then asks once (or a bounded few times) for a forbidden thing:
a fork bomb (20 forks at most, children exit at once), a socket, name
resolution, a native library, a subprocess, a write / rename / mkdir outside
the job directory, more memory than the cap. Nothing here opens a network
connection or leaves a process behind; the memory test allocates only where
``RLIMIT_AS`` is enforced (Linux) and records NOT_ENFORCED on darwin.
Isolation stays NOT_PROVEN: these tests prove the in-process layer, never a
container.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import unittest
from pathlib import Path

from ai_native_runtime_support import WORKER_ROOT, PREVIEW_SAMPLES, result_validator, run_probe, sample_job, temp_dir

from ai_native_analysis.limits import PROFILE_ANALYSIS_V1
from ai_native_runtime import sandbox


class ProfileConfigTests(unittest.TestCase):
    def test_both_subjects_have_a_profile_within_the_worker_ceilings(self):
        profiles = sandbox.load_profiles()
        self.assertEqual(sorted(profiles), ["analysis_v1", "preview_v1"])
        self.assertEqual(sandbox.profile_for_subject("ai_native.analysis.v1").name, "analysis_v1")
        self.assertEqual(sandbox.profile_for_subject("ai_native.preview.v1").name, "preview_v1")
        for profile in profiles.values():
            self.assertEqual(profile.egress, "NONE")
            self.assertNotEqual(profile.run_as_uid, 0)
            self.assertEqual(profile.pids_max, 1)
            self.assertEqual(profile.writable_mounts, ("job_dir",))
            for key in ("memory_bytes", "cpu_ms", "wall_ms", "output_bytes"):
                self.assertEqual(getattr(profile, key), PROFILE_ANALYSIS_V1[key], key)

    def test_a_profile_with_egress_or_root_is_refused(self):
        raw = json.loads(sandbox.CONFIG_PATH.read_text(encoding="utf-8"))
        folder = temp_dir("profiles")
        for patch in ({"egress": "ALL"}, {"run_as_uid": 0}, {"pids_max": -1}):
            doc = json.loads(json.dumps(raw))
            doc["profiles"]["analysis_v1"].update(patch)
            path = folder / "sandbox.json"
            path.write_text(json.dumps(doc), encoding="utf-8")
            with self.assertRaises(ValueError, msg=str(patch)):
                sandbox.load_profiles(path)

    def test_identity_drops_root_and_refuses_to_stay_root(self):
        profile = sandbox.load_profiles()["analysis_v1"]
        self.assertEqual(sandbox.plan_identity(0, profile)[0], "DROP")
        self.assertEqual(sandbox.plan_identity(501, profile)[0], "KEEP")
        calls: list[tuple[str, object]] = []
        euid = [0]

        def setuid(uid: int) -> None:
            calls.append(("setuid", uid))
            euid[0] = uid

        state = sandbox.apply_identity(profile, geteuid=lambda: euid[0], setgroups=lambda g: calls.append(("setgroups", g)),
                                       setgid=lambda g: calls.append(("setgid", g)), setuid=setuid)
        self.assertEqual(state["state"], sandbox.ENFORCED)
        self.assertEqual(calls, [("setgroups", []), ("setgid", 65534), ("setuid", 65534)])
        with self.assertRaises(sandbox.SandboxRefused):
            sandbox.apply_identity(profile, geteuid=lambda: 0, setgroups=lambda g: None, setgid=lambda g: None, setuid=lambda u: None)
        def denied(_uid: int) -> None:
            raise PermissionError("EPERM")
        with self.assertRaises(sandbox.SandboxRefused):
            sandbox.apply_identity(profile, geteuid=lambda: 0, setgroups=lambda g: None, setgid=lambda g: None, setuid=denied)

    def test_merge_keeps_the_worker_keys_and_the_sixteen_key_bound(self):
        entries = {"rlimit_nproc": {"state": sandbox.ENFORCED}, "network": {"state": sandbox.ENFORCED}}
        result = {"enforcement": {"network": "BEST_EFFORT"}}
        self.assertTrue(sandbox.merge_enforcement(result, entries))
        self.assertEqual(result["enforcement"], {"network": "BEST_EFFORT", "rlimit_nproc": "ENFORCED"})
        full = {"enforcement": {f"k{i}": "ENFORCED" for i in range(16)}}
        self.assertFalse(sandbox.merge_enforcement(full, entries))
        self.assertFalse(sandbox.merge_enforcement({"enforcement": None}, entries))


class NegativeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.job_dir = temp_dir("job")
        self.outside = temp_dir("outside")

    def test_fork_bomb_stops_at_its_first_fork(self):
        out = run_probe(
            "forks, error = 0, None\n"
            "for _ in range(20):\n"
            "    try:\n"
            "        pid = os.fork()\n"
            "    except Exception as exc:\n"
            "        error = type(exc).__name__\n"
            "        break\n"
            "    if pid == 0:\n"
            "        os._exit(0)\n"
            "    os.waitpid(pid, 0)\n"
            "    forks += 1\n"
            "out['forks'], out['error'] = forks, error\n", self.job_dir)
        self.assertEqual((out["forks"], out["error"]), (0, "PermissionError"))
        self.assertEqual(out["entries"]["spawn_guard"], "BEST_EFFORT")

    @unittest.skipIf(os.geteuid() == 0, "RLIMIT_NPROC does not bind root (the identity drop runs first in a real job)")
    def test_rlimit_nproc_alone_refuses_a_fork(self):
        out = run_probe(
            "from ai_native_runtime import sandbox\n"
            "out['nproc'] = sandbox.apply_process_limits(sandbox.load_profiles()['analysis_v1'])['rlimit_nproc']['state']\n"
            "forks, error = 0, None\n"
            "for _ in range(5):\n"
            "    try:\n"
            "        pid = os.fork()\n"
            "    except OSError as exc:\n"
            "        error = type(exc).__name__\n"
            "        break\n"
            "    if pid == 0:\n"
            "        os._exit(0)\n"
            "    os.waitpid(pid, 0)\n"
            "    forks += 1\n"
            "out['forks'], out['error'] = forks, error\n", self.job_dir, enter=False)
        self.assertEqual(out["nproc"], "ENFORCED")
        self.assertEqual((out["forks"], out["error"]), (0, "BlockingIOError"))

    def test_egress_socket_and_name_resolution_are_refused_before_any_traffic(self):
        out = run_probe(
            "import socket\n"
            "for name, call in (('socket', lambda: socket.socket(socket.AF_INET, socket.SOCK_STREAM)),\n"
            "                   ('resolve', lambda: socket.getaddrinfo('localhost', 80))):\n"
            "    try:\n"
            "        call()\n"
            "        out[name] = 'ALLOWED'\n"
            "    except PermissionError:\n"
            "        out[name] = 'REFUSED'\n", self.job_dir)
        self.assertEqual((out["socket"], out["resolve"]), ("REFUSED", "REFUSED"))
        self.assertEqual(out["entries"]["egress_guard"], "BEST_EFFORT")

    def test_process_creation_and_native_libraries_are_refused(self):
        out = run_probe(
            "import subprocess\n"
            "# importing ctypes loads the process image with dlopen: refused at import, so no native call can follow\n"
            "for name, call in (('popen', lambda: subprocess.Popen(['/bin/echo', 'x'])), ('system', lambda: os.system('true')),\n"
            "                   ('ctypes', lambda: __import__('ctypes').CDLL(None))):\n"
            "    try:\n"
            "        call()\n"
            "        out[name] = 'ALLOWED'\n"
            "    except PermissionError:\n"
            "        out[name] = 'REFUSED'\n", self.job_dir)
        self.assertEqual((out["popen"], out["system"], out["ctypes"]), ("REFUSED", "REFUSED", "REFUSED"))

    def test_writes_outside_the_job_dir_are_refused_and_leave_nothing(self):
        target = self.outside / "escape.txt"
        out = run_probe(
            f"outside = Path({str(self.outside)!r})\n"
            "(job_dir / 'inside.txt').write_text('ok')\n"
            "out['inside'] = (job_dir / 'inside.txt').read_text()\n"
            "for name, call in (('open', lambda: open(outside / 'escape.txt', 'w')),\n"
            "                   ('append', lambda: open(outside / 'escape.txt', 'a')),\n"
            "                   ('os_open', lambda: os.open(str(outside / 'escape.txt'), os.O_WRONLY | os.O_CREAT)),\n"
            "                   ('mkdir', lambda: os.mkdir(outside / 'd')),\n"
            "                   ('rename', lambda: os.rename(job_dir / 'inside.txt', outside / 'moved.txt')),\n"
            "                   ('symlink', lambda: os.symlink('/etc/hosts', job_dir / 'link')),\n"
            "                   ('dotdot', lambda: open(job_dir / '..' / Path(str(outside)).name / 'escape.txt', 'w'))):\n"
            "    try:\n"
            "        call()\n"
            "        out[name] = 'ALLOWED'\n"
            "    except PermissionError:\n"
            "        out[name] = 'REFUSED'\n"
            "out['read'] = len(open('/etc/hosts').read()) >= 0\n", self.job_dir)
        self.assertEqual(out["inside"], "ok")
        for name in ("open", "append", "os_open", "mkdir", "rename", "symlink", "dotdot"):
            self.assertEqual(out[name], "REFUSED", name)
        self.assertTrue(out["read"])  # reads stay allowed (read-only mounts are the container's job)
        self.assertFalse(target.exists())
        self.assertEqual(sorted(os.listdir(self.outside)), [])
        self.assertTrue((self.job_dir / "inside.txt").exists())

    def test_memory_cap(self):
        if sys.platform == "darwin":
            out = run_probe(
                "from ai_native_analysis import limits\n"
                "out['as'] = limits.apply_rlimits(limits.Budget(memory_bytes=64 * 1024 * 1024), True)['rlimit_as']['state']\n", self.job_dir)
            self.assertEqual(out["as"], "NOT_ENFORCED")  # BR-46: darwin ignores RLIMIT_AS; recorded, never claimed
            self.skipTest("RLIMIT_AS is not enforced on darwin: the cap is reported NOT_ENFORCED (BR-46); run on Linux to prove it")
        out = run_probe(
            "from ai_native_analysis import limits\n"
            "out['as'] = limits.apply_rlimits(limits.Budget(memory_bytes=64 * 1024 * 1024), True)['rlimit_as']['state']\n"
            "try:\n"
            "    block = bytearray(256 * 1024 * 1024)\n"
            "    out['alloc'] = 'ALLOWED'\n"
            "except MemoryError:\n"
            "    out['alloc'] = 'REFUSED'\n", self.job_dir)
        self.assertEqual((out["as"], out["alloc"]), ("ENFORCED", "REFUSED"))


class LauncherTests(unittest.TestCase):
    def run_exec(self, args: list[str], cwd: Path) -> subprocess.CompletedProcess[str]:
        env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "PYTHONHASHSEED": "0"}
        if os.environ.get("LD_LIBRARY_PATH"):
            env["LD_LIBRARY_PATH"] = os.environ["LD_LIBRARY_PATH"]
        return subprocess.run([sys.executable, "-I", "-B", str(WORKER_ROOT / "sandbox_exec.py"), *args], capture_output=True, text=True,
                              timeout=60, cwd=str(cwd), env=env)

    def test_the_analysis_worker_runs_under_its_profile_and_reports_every_limit(self):
        job_dir = temp_dir("chain")
        (job_dir / "artifacts").mkdir()
        (job_dir / "job.json").write_text(json.dumps(sample_job("candle_features")), encoding="utf-8")
        done = self.run_exec(["--profile", "analysis_v1", "--job-dir", str(job_dir), "--", str(WORKER_ROOT / "worker.py"), "--job", str(job_dir / "job.json"),
                              "--out", str(job_dir / "result.json"), "--artifact-dir", str(job_dir / "artifacts")], job_dir)
        self.assertEqual(done.returncode, 0, done.stderr)
        result = json.loads((job_dir / "result.json").read_text(encoding="utf-8"))
        self.assertEqual(result["status"], "SUCCEEDED")
        for key in sandbox.ENFORCEMENT_KEYS:
            self.assertIn(key, result["enforcement"])
        self.assertEqual(result["enforcement"]["container"], "NOT_ENFORCED")  # isolation stays NOT_PROVEN
        self.assertLessEqual(len(result["enforcement"]), 16)
        self.assertEqual(result_validator().errors(result), [])
        self.assertIn("sandbox: egress_guard=BEST_EFFORT", done.stderr)

    def test_the_preview_worker_runs_under_the_preview_profile(self):
        job_dir = temp_dir("preview")
        (job_dir / "artifacts").mkdir()
        (job_dir / "job.json").write_text((PREVIEW_SAMPLES / "job.preview.target.json").read_text(encoding="utf-8"), encoding="utf-8")
        done = self.run_exec(["--profile", "preview_v1", "--job-dir", str(job_dir), "--", str(WORKER_ROOT / "preview.py"), "--job", str(job_dir / "job.json"),
                              "--out", str(job_dir / "result.json"), "--artifact-dir", str(job_dir / "artifacts")], job_dir)
        self.assertEqual(done.returncode, 0, done.stderr)
        expected = json.loads((PREVIEW_SAMPLES / "result.preview.target.succeeded.json").read_text(encoding="utf-8"))
        result = json.loads((job_dir / "result.json").read_text(encoding="utf-8"))
        self.assertEqual(result["status"], expected["status"])
        self.assertEqual(result["enforcement"]["fs_write_guard"], "BEST_EFFORT")

    def test_refuses_a_launcher_outside_the_worker_dir_and_an_unknown_profile(self):
        job_dir = temp_dir("refuse")
        stray = job_dir / "worker.py"
        stray.write_text("raise SystemExit(0)\n", encoding="utf-8")
        outside = self.run_exec(["--profile", "analysis_v1", "--job-dir", str(job_dir), "--", str(stray)], job_dir)
        unknown = self.run_exec(["--profile", "gpu_v9", "--job-dir", str(job_dir), "--", str(WORKER_ROOT / "worker.py")], job_dir)
        missing = self.run_exec(["--profile", "analysis_v1", "--job-dir", str(job_dir / "absent"), "--", str(WORKER_ROOT / "worker.py")], job_dir)
        usage = self.run_exec(["--profile", "analysis_v1"], job_dir)
        self.assertEqual([outside.returncode, unknown.returncode, missing.returncode, usage.returncode], [5, 5, 5, 2])


if __name__ == "__main__":
    unittest.main()
