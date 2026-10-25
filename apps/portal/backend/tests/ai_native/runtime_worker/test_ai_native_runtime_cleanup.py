"""S11-B3 · staging / orphan cleanup (BR-107): dry run by default, age and size caps, never workspace data.

Every case builds its own temporary artifact root; nothing outside it is
listed or touched. Ages are set with ``os.utime``.
"""

from __future__ import annotations

import json
import os
import time
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path

from ai_native_runtime_support import temp_dir

from ai_native_runtime import cleanup

HOUR = 3600.0


def age(path: Path, hours: float) -> None:
    stamp = time.time() - hours * HOUR
    for base, dirs, files in os.walk(path) if path.is_dir() else [(str(path.parent), [], [path.name])]:
        for name in dirs + files:
            os.utime(os.path.join(base, name), (stamp, stamp), follow_symlinks=False)
    os.utime(path, (stamp, stamp), follow_symlinks=False)


def attempt(root: Path, analysis: str, attempt_id: str, hours: float) -> Path:
    path = root / "staging" / analysis / attempt_id
    (path / "artifacts").mkdir(parents=True)
    (path / "job.json").write_text("{}" * 100, encoding="utf-8")
    (path / "result.json").write_text("{}", encoding="utf-8")
    age(path, hours)
    return path


class CleanupTests(unittest.TestCase):
    def setUp(self) -> None:
        self.root = temp_dir("artifacts")
        self.old = attempt(self.root, "an_old", "ana_old", 100)
        self.young = attempt(self.root, "an_young", "ana_young", 2)
        self.live = attempt(self.root, "an_live", "ana_live", 200)
        claims = self.root / "transport" / "claims"
        claims.mkdir(parents=True)
        (claims / "ana_live.json").write_text("{}", encoding="utf-8")
        acked = self.root / "transport" / "acked"
        acked.mkdir(parents=True)
        (acked / "ana_done.json").write_text("{}", encoding="utf-8")
        age(acked / "ana_done.json", 90)
        # S11-K3 (C-L9): the old attempt was ingested (its result marker moved to acked/); its marker stays while the staging does.
        (acked / "ana_old.json").write_text("{}", encoding="utf-8")
        age(acked / "ana_old.json", 100)
        # Finalized artifacts: workspace data under <root>/<workspace>/…, older than anything; never a candidate.
        self.workspace = self.root / "ws_a" / "an_old"
        self.workspace.mkdir(parents=True)
        (self.workspace / "art_x.jsonl").write_text("{}\n", encoding="utf-8")
        age(self.root / "ws_a", 1000)

    def run_main(self, *extra: str) -> dict:
        buffer = StringIO()
        with redirect_stdout(buffer):
            code = cleanup.main(["--root", str(self.root), *extra])
        self.assertEqual(code, 0)
        return json.loads(buffer.getvalue())

    def test_dry_run_reports_old_orphans_only_and_deletes_nothing(self):
        report = self.run_main()
        self.assertEqual(report["mode"], "DRY_RUN")
        self.assertEqual(sorted(item["path"] for item in report["candidates"]), ["staging/an_old/ana_old", "transport/acked/ana_done.json"])
        self.assertIn({"path": "staging/an_live/ana_live", "reason": "LIVE_CLAIM"}, report["skipped"])
        self.assertEqual(report["removed"], [])
        self.assertTrue(self.old.exists() and self.young.exists() and self.live.exists())
        self.assertTrue((self.workspace / "art_x.jsonl").exists())
        self.assertFalse(any("ws_a" in item["path"] for item in report["candidates"] + report["skipped"]))

    def test_apply_deletes_exactly_the_candidates(self):
        report = self.run_main("--apply")
        self.assertEqual(sorted(report["removed"]), ["staging/an_old/ana_old", "transport/acked/ana_done.json"])
        self.assertFalse(self.old.exists())
        self.assertTrue(self.young.exists() and self.live.exists())
        self.assertTrue((self.workspace / "art_x.jsonl").exists())

    def test_caps_stop_the_run_and_say_so(self):
        report = self.run_main("--max-entries", "1")
        self.assertEqual(len(report["candidates"]), 1)
        self.assertTrue(any(item["reason"] == "RUN_CAP_REACHED" for item in report["skipped"]))
        tiny = self.run_main("--max-bytes", "10")  # the 2-byte acked marker fits, the ~200-byte staging attempt does not
        self.assertEqual([item["kind"] for item in tiny["candidates"]], ["TRANSPORT_ACKED"])
        self.assertTrue(any(item["reason"] == "RUN_CAP_REACHED" for item in tiny["skipped"]))

    def test_never_follows_or_deletes_through_a_symlink(self):
        outside = temp_dir("outside")
        (outside / "keep.txt").write_text("keep", encoding="utf-8")
        linked = attempt(self.root, "an_link", "ana_link", 300)
        os.symlink(outside, linked / "escape")
        age(linked, 300)
        report = self.run_main("--apply")
        self.assertIn({"path": "staging/an_link/ana_link", "reason": "SYMLINK_INSIDE"}, report["skipped"])
        self.assertTrue((outside / "keep.txt").exists())
        self.assertTrue(linked.exists())

    def test_refuses_the_filesystem_root_and_zero_limits(self):
        with redirect_stdout(StringIO()):
            self.assertEqual(cleanup.main(["--root", "/"]), 2)
            self.assertEqual(cleanup.main(["--root", str(self.root), "--min-age-hours", "0"]), 2)
            self.assertEqual(cleanup.main(["--root", str(self.root / "absent")]), 2)


if __name__ == "__main__":
    unittest.main()
