"""Unit tests of the closing harness helpers in cell/ (closing_run.py, lanes_compare.py, review_pack.py; packet A4-E).

Run:   python3 -I -m unittest discover -s upgrade/ai_native_loop/implementation/tools/tests
Each test works in its own temporary directory; no cell, Docker, network or receipt of the host is touched.
"""
import contextlib
import importlib.util
import io
import json
import os
import pathlib
import tempfile
import unittest
import zipfile

CELL = pathlib.Path(__file__).resolve().parent.parent.parent / "cell"


def load(name):
    spec = importlib.util.spec_from_file_location(name, CELL / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


closing_run = load("closing_run")
lanes_compare = load("lanes_compare")
review_pack = load("review_pack")


def quiet(fn, *args):
    with contextlib.redirect_stdout(io.StringIO()) as out:
        rc = fn(*args)
    return rc, out.getvalue()


class Plan(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.tmp.name)
        spec_dir = self.root / closing_run.SPEC_DIR
        spec_dir.mkdir(parents=True)
        for name in ("a-head", "b-main", "c-main", "d-slot", "e-restart", "f-native", "g-new", "z-new"):
            (spec_dir / f"{name}.real-spec.ts").write_text("")
        self.order = {
            "head": ["a-head"], "flag_on": {"specs": ["b-main"], "spec_env": {"FLAG": "ON"}},
            "main": ["c-main", "b-main"], "restart_tail": ["e-restart"],
            "slots": [{"id": "s1", "kind": "env", "key": "K", "value": "v", "spec": "d-slot", "needs_provider_mode": "TEST_ADAPTER"}],
            "flag_off": {"specs": ["b-main"], "spec_env": {"FLAG": "OFF"}}, "walk": {"spec": "c-main"},
            "last": ["a-head"], "excluded": {"f-native": "native provider only"},
        }

    def tearDown(self):
        self.tmp.cleanup()

    def plan(self, lane="real_e2e", mode="TEST_ADAPTER", flt=None, order=None):
        path = self.root / "order.json"
        path.write_text(json.dumps(order or self.order))
        return closing_run.plan(str(self.root), str(path), lane, mode, flt)

    def test_new_specs_run_before_the_restart_group_in_alphabetical_order(self):
        steps, problems, info = self.plan()
        self.assertEqual(problems, [])
        self.assertEqual(info["new"], ["g-new", "z-new"])
        specs = [(s[1], s[2]) for s in steps if s[0] == "spec"]
        self.assertEqual(specs, [("head", "a-head"), ("flag_on", "b-main"), ("main", "c-main"), ("main", "b-main"),
                                 ("new", "g-new"), ("new", "z-new"), ("restart_tail", "e-restart"),
                                 ("slot:s1", "d-slot"), ("flag_off", "b-main"), ("last", "a-head")])
        self.assertNotIn("f-native", [s[2] for s in steps if s[0] == "spec"])
        self.assertEqual(steps[0], ("reset", "test"))

    def test_a_stale_name_is_a_plan_problem(self):
        order = dict(self.order, main=["c-main", "gone-spec"])
        _, problems, _ = self.plan(order=order)
        self.assertEqual(problems, ["closing_order.json names gone-spec, which is no spec file of the checkout"])

    def test_provider_off_skips_adapter_slots_and_the_second_walk(self):
        steps, _, _ = self.plan(lane="all", mode="OFF")
        kinds = [s[0] for s in steps]
        self.assertIn(("skip", "s1", "needs provider mode TEST_ADAPTER, this closing runs OFF"), steps)
        self.assertIn(("reset", "off"), steps)
        self.assertNotIn("adapter", kinds)
        self.assertEqual(kinds[:2], ["lanes", "lanes"])
        self.assertEqual(kinds[-6:], ["br110", "ops_check", "ops_check", "ops_check", "leak_scan", "runbook_check"])

    def test_spec_filter_keeps_only_matching_specs_and_their_slots(self):
        steps, _, _ = self.plan(flt="^d-")
        self.assertEqual([s[2] for s in steps if s[0] == "spec"], ["d-slot"])
        self.assertIn("slot_begin", [s[0] for s in steps])
        self.assertNotIn("ai_native_flag", [s[0] for s in steps])

    def test_visual_lane_walks_twice_around_the_adapter_off_slot(self):
        steps, _, _ = self.plan(lane="visual_shared")
        self.assertEqual(steps, [("spec", "walk", "c-main", ""), ("adapter", "off"),
                                 ("spec", "walk:adapter-off", "c-main", ""), ("adapter", "test")])


class Classify(unittest.TestCase):
    def test_outside_causes_are_read_from_the_log_and_the_trace(self):
        with tempfile.TemporaryDirectory() as out:
            pathlib.Path(out, "main-x.log").write_text("Error: net::ERR_NETWORK_CHANGED at /start")
            res = pathlib.Path(out, "res-main-x", "t1")
            res.mkdir(parents=True)
            with zipfile.ZipFile(res / "trace.zip", "w") as z:
                z.writestr("0.network", '{"status":503,"code":"RESEARCH_ADMISSION_SATURATED"}')
            self.assertEqual(closing_run.classify(out, "main", "x"), "ERR_NETWORK_CHANGED RESEARCH_ADMISSION_SATURATED")
            pathlib.Path(out, "main-y.log").write_text("expect(received).toBe(expected)")
            self.assertEqual(closing_run.classify(out, "main", "y"), "")


class Lanes(unittest.TestCase):
    def write(self, out, failures, error=None):
        lanes = {"fe_vitest": {"kind": "vitest", "group": "fast", "rc": 1, "failures": failures, "counts": {}}}
        if error:
            lanes["fe_vitest"]["error"] = error
        pathlib.Path(out, "result.json").write_text(json.dumps({"lanes": lanes}))

    def test_sets_are_compared(self):
        with tempfile.TemporaryDirectory() as out:
            pathlib.Path(out, "base.json").write_text(json.dumps({"schema_version": lanes_compare.SCHEMA, "tree_sha": "x",
                                                                  "lanes": {"fe_vitest": {"failures": ["a.test.tsx"]}}}))
            self.write(out, ["a.test.tsx"])
            self.assertEqual(quiet(lanes_compare.compare, f"{out}/result.json", f"{out}/base.json")[0], 0)
            self.write(out, [])
            rc, text = quiet(lanes_compare.compare, f"{out}/result.json", f"{out}/base.json")
            self.assertEqual(rc, 0)
            self.assertIn("FEWER_THAN_BASELINE", text)
            self.write(out, ["a.test.tsx", "b.test.tsx"])
            rc, text = quiet(lanes_compare.compare, f"{out}/result.json", f"{out}/base.json")
            self.assertEqual(rc, 1)
            self.assertIn("  new  b.test.tsx", text)
            self.write(out, None, error="no result: FileNotFoundError")
            self.assertEqual(quiet(lanes_compare.compare, f"{out}/result.json", f"{out}/base.json")[0], 1)

    def test_tsc_failures_are_file_and_code_pairs(self):
        with tempfile.NamedTemporaryFile("w", suffix=".log", delete=False) as log:
            log.write("src/a.tsx(3,4): error TS2307: Cannot find module 'axe-core'\n"
                      "src/a.tsx(9,1): error TS2307: Cannot find module 'axe-core'\nsrc/b.ts(1,1): error TS7006: x\n")
        try:
            failures, counts = lanes_compare.tsc(log.name, "apps/portal/frontend")
            self.assertEqual(failures, ["apps/portal/frontend/src/a.tsx: TS2307", "apps/portal/frontend/src/b.ts: TS7006"])
            self.assertEqual(counts, {"error_lines": 3})
        finally:
            os.unlink(log.name)


class ReviewPack(unittest.TestCase):
    def test_pack_redacts_refuses_and_keeps_raw_digests_apart(self):
        with tempfile.TemporaryDirectory() as tmp:
            src, pack = pathlib.Path(tmp, "r"), pathlib.Path(tmp, "pack")
            (src / "attempts" / "QE-X-1").mkdir(parents=True)
            (src / "QE-X.json").write_text(json.dumps({"test_id": "QE-X", "status": "PASS", "canonical_run_refs": ["rrun_1"]}))
            (src / "QE-X.shareable.json").write_text(json.dumps({"test_id": "QE-X"}))
            (src / "attempts" / "QE-X-1" / "attempt.json").write_text(json.dumps({"test_prefix": "QE-X", "status": "failed"}))
            with zipfile.ZipFile(src / "attempts" / "QE-X-1" / "trace.zip", "w") as z:
                z.writestr("0.network", '{"name":"cookie","value":"__Host-s=abcdefghijklmnopqrstuvwxyz0123"}')
            (src / "auth-state.json").write_text(json.dumps({"cookies": [], "origins": []}))
            rc, _ = quiet(review_pack.main, [str(src), str(pack)])
            self.assertEqual(rc, 0)
            manifest = json.loads((pack / "pack_manifest.json").read_text())
            self.assertEqual(manifest["refused"], [{"path": "auth-state.json", "reason": "auth storage state"}])
            with zipfile.ZipFile(pack / "attempts" / "QE-X-1" / "trace.zip") as z:
                self.assertEqual(z.read("0.network").decode(), '{"name":"cookie","value":"<redacted>"}')
            self.assertFalse((pack / "QE-X.json").exists())
            access = json.loads((pack / "raw_evidence_access.json").read_text())
            digests = json.loads((pack / "digests.json").read_text())
            raw_trace = access["raw_sha256"]["attempts/QE-X-1/trace.zip"]
            self.assertNotEqual(raw_trace, digests["attempts/QE-X-1/trace.zip"])
            self.assertIn({"raw": "attempts/QE-X-1/trace.zip", "redacted": "attempts/QE-X-1/trace.zip",
                           "transform": "redact_trace"}, access["mapping"])
            self.assertEqual(json.loads((pack / "run_ids.json").read_text())["QE-X"]["canonical_run_refs"], ["rrun_1"])

    def test_a_secret_shape_rejects_and_empties_the_pack(self):
        with tempfile.TemporaryDirectory() as tmp:
            src, pack = pathlib.Path(tmp, "r"), pathlib.Path(tmp, "pack")
            src.mkdir()
            (src / "QE-Y.shareable.json").write_text('{"note": "ghp_' + "a" * 36 + '"}')
            rc, _ = quiet(review_pack.main, [str(src), str(pack)])
            self.assertEqual(rc, 1)
            self.assertEqual(sorted(os.listdir(pack)), ["pack_manifest.json"])
            self.assertTrue(json.loads((pack / "pack_manifest.json").read_text())["status"].startswith("REJECTED"))


if __name__ == "__main__":
    unittest.main()
