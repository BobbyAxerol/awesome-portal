"""S11-K1 (C-L10): the label cutoff rule is episodes.v1 / event_study.v1 as defined (no definition bump),
and a worker that applies it is distinguishable from the S10 worker that did not.

episodes.v1 has meant ``t_open + interval_ms <= cutoff`` since S3-B1 (the TS engine, DX-98); the S10 Python
worker applied "opens at or before the cutoff" (a conformance bug, fixed by S11-C1 F15-01). The fix is a
package patch (0.1.0 -> 0.1.1), carried in every result's ``reproducibility.worker_version``, not a new
definition: the same job gives the TS engine's labels again.
"""

from __future__ import annotations

import unittest

import ai_native_analysis_support as s
from ai_native_analysis import PACKAGE_VERSION, episodes, event_study
from ai_native_analysis.run_job import all_definitions

from test_ai_native_analysis_episodes import ep_job

#: The rule text of the shared definition (TS engine `episodes.engine.ts`: t_open + interval_ms <= cutoff).
SHARED_RULE = "t_open + interval_ms <= cutoff"


class LabelRuleConformance(unittest.TestCase):
    def test_definitions_keep_their_v1_ids_and_name_the_shared_rule(self):
        self.assertEqual(episodes.EPISODES_VERSION, "episodes.v1")
        self.assertEqual(event_study.EVENT_STUDY_VERSION, "event_study.v1")
        self.assertIn(SHARED_RULE, all_definitions()["episodes"]["labels"])

    def test_the_conforming_worker_is_a_patch_release_reported_in_reproducibility(self):
        # Failing first on the S11-C1 tree: the package still said 0.1.0, like the S10 worker that labelled
        # the bar straddling the cutoff, so the two results were indistinguishable.
        self.assertEqual(PACKAGE_VERSION, "0.1.1")
        r = s.run_inproc(ep_job(cutoff=s.T0 + 8 * s.H1))
        self.assertEqual(r["reproducibility"]["worker_version"], "0.1.1")
        self.assertEqual(r["reproducibility"]["definitions_version"], "episodes.v1")
        # The bar opening at the cutoff closes an hour later: no label (the TS engine's answer for this job).
        labeled = [e["index"] for e in r["episode_set"]["events"] if e["forward"]["label_available"]]
        self.assertEqual(labeled, [2])


if __name__ == "__main__":
    unittest.main()
