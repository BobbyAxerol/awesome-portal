"""S11-K3 · cleanup never deletes a job that is not terminal and ingested (code audit C-L9).

A worker down for 72 h leaves queued jobs; a control-api down for 72 h leaves
results it has not ingested. ``--apply`` must keep both, and an attempt with
no transport marker at all (ingest state not provable from files), whatever
their age. Only an attempt whose result marker the control-api moved to
``transport/acked/`` is a candidate; its acked marker stays while the staging
attempt does. Dry run stays the default. Every case uses its own temporary
artifact root.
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
    targets = [path] + ([Path(base) / name for base, dirs, files in os.walk(path) for name in dirs + files] if path.is_dir() else [])
    for target in targets:
        os.utime(target, (stamp, stamp), follow_symlinks=False)


def staged(root: Path, attempt_id: str, hours: float = 200) -> Path:
    path = root / "staging" / f"an_{attempt_id}" / attempt_id
    (path / "artifacts").mkdir(parents=True)
    (path / "job.json").write_text("{}", encoding="utf-8")
    (path / "artifacts" / "part.jsonl").write_text("{}\n", encoding="utf-8")
    age(path, hours)
    return path


def marker(root: Path, sub: str, name: str, hours: float = 200) -> Path:
    path = root / "transport" / sub / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("{}", encoding="utf-8")
    age(path, hours)
    return path


class CleanupIngestStateTests(unittest.TestCase):
    def setUp(self) -> None:
        self.root = temp_dir("artifacts_k3")
        self.queued = staged(self.root, "ana_queued")
        marker(self.root, "jobs", "ana_queued.json")
        self.claimed = staged(self.root, "ana_claimed")
        marker(self.root, "claims", "ana_claimed.json")
        self.unread = staged(self.root, "ana_unread")
        marker(self.root, "claims", "ana_unread.json")
        marker(self.root, "results", "ana_unread.json")
        self.local = staged(self.root, "ana_local")  # no transport marker: the in-process runner, ingest state unknown
        self.done = staged(self.root, "ana_done")
        self.done_marker = marker(self.root, "acked", "ana_done.json")
        self.done_claim = marker(self.root, "acked", "ana_done.claim.json")
        self.gone_marker = marker(self.root, "acked", "ana_gone.json")  # its staging was cleaned in an earlier run

    def run_main(self, *extra: str) -> dict:
        buffer = StringIO()
        with redirect_stdout(buffer):
            code = cleanup.main(["--root", str(self.root), *extra])
        self.assertEqual(code, 0)
        return json.loads(buffer.getvalue())

    def test_apply_keeps_queued_claimed_unread_and_unknown_attempts_whatever_their_age(self):
        report = self.run_main("--apply")
        reasons = {item["path"]: item["reason"] for item in report["skipped"]}
        self.assertEqual(reasons["staging/an_ana_queued/ana_queued"], "QUEUED")
        self.assertEqual(reasons["staging/an_ana_claimed/ana_claimed"], "LIVE_CLAIM")
        self.assertEqual(reasons["staging/an_ana_unread/ana_unread"], "RESULT_NOT_INGESTED")
        self.assertEqual(reasons["staging/an_ana_local/ana_local"], "NOT_ACKED")
        for path in (self.queued, self.claimed, self.unread, self.local):
            self.assertTrue((path / "job.json").exists(), path)
            self.assertTrue((path / "artifacts" / "part.jsonl").exists(), path)

    def test_only_an_acked_attempt_goes_and_its_marker_outlives_it(self):
        report = self.run_main("--apply")
        self.assertEqual(sorted(report["removed"]), ["staging/an_ana_done/ana_done", "transport/acked/ana_gone.json"])
        self.assertFalse(self.done.exists())
        reasons = {item["path"]: item["reason"] for item in report["skipped"]}
        self.assertEqual(reasons["transport/acked/ana_done.json"], "STAGING_PRESENT")
        self.assertEqual(reasons["transport/acked/ana_done.claim.json"], "STAGING_PRESENT")
        self.assertTrue(self.done_marker.exists() and self.done_claim.exists())
        # Next run: the staging is gone, so the acked markers are ordinary old candidates.
        second = self.run_main("--apply")
        self.assertEqual(sorted(second["removed"]), ["transport/acked/ana_done.claim.json", "transport/acked/ana_done.json"])

    def test_dry_run_stays_the_default_and_deletes_nothing(self):
        report = self.run_main()
        self.assertEqual(report["mode"], "DRY_RUN")
        self.assertEqual(report["removed"], [])
        self.assertEqual([item["path"] for item in report["candidates"]], ["staging/an_ana_done/ana_done", "transport/acked/ana_gone.json"])
        self.assertTrue(self.done.exists() and self.gone_marker.exists())

    def test_a_result_written_after_the_scan_is_never_lost(self):
        # The scan sees no result for ana_claimed; it is LIVE_CLAIM, so apply never reaches it even if a result lands meanwhile.
        candidates, skipped = cleanup.scan(self.root, 72, 500, 1 << 30)
        marker(self.root, "results", "ana_claimed.json", 0)
        cleanup.apply(candidates, self.root)
        self.assertTrue(self.claimed.exists())
        self.assertIn({"path": "staging/an_ana_claimed/ana_claimed", "reason": "LIVE_CLAIM"}, skipped)


if __name__ == "__main__":
    unittest.main()
