"""S11-K4 · the README cleanup runbook states the rule the tool applies (K3 leftover).

S11-K3 (C-L9) changed ``cleanup.py``: a staging attempt is a candidate only
when its acked marker exists; queued, claimed, unread and unmarked attempts
are reported and never deleted, and an acked marker stays while its staging
attempt does. Runbook step 1 in the package README still described the old
"no live transport claim" rule. This test reads step 1 and checks it names
every skip reason the tool reports for an attempt that is not ingested,
the acked marker path and ``STAGING_PRESENT``, and no longer the old rule.
"""

from __future__ import annotations

import inspect
import re
import unittest

from ai_native_runtime_support import WORKER_ROOT

from ai_native_runtime import cleanup


def runbook_step_one() -> str:
    text = (WORKER_ROOT / "README.md").read_text(encoding="utf-8")
    section = text.split("### Staging cleanup runbook (BR-107)", 1)[1]
    step = section.split("\n1. ", 1)[1].split("\n2. ", 1)[0]
    return " ".join(step.split())


class RunbookStepOneTest(unittest.TestCase):
    def test_names_every_reason_the_tool_reports_for_an_attempt_not_ingested(self) -> None:
        reasons = re.findall(r'return "([A-Z_]+)"', inspect.getsource(cleanup._not_ingested_reason))
        self.assertEqual(sorted(reasons), ["LIVE_CLAIM", "NOT_ACKED", "QUEUED", "RESULT_NOT_INGESTED"])
        step = runbook_step_one()
        for reason in reasons + ["STAGING_PRESENT"]:
            self.assertIn(f"`{reason}`", step)
        self.assertIn("`transport/acked/<attempt>.json`", step)
        self.assertIn("never deleted", step)

    def test_no_longer_states_the_old_live_claim_rule(self) -> None:
        self.assertNotIn("no live transport claim names", runbook_step_one())


if __name__ == "__main__":
    unittest.main()
