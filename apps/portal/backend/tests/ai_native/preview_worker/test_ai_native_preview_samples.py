"""S10-C1 (F7-12): the preview tests read the published S4-B2 job samples; the generator still checks them for drift."""

from __future__ import annotations

import json
import unittest

import ai_native_preview_make_samples as make_samples
import ai_native_preview_support as s


class PublishedSamples(unittest.TestCase):
    def test_no_job_sample_is_duplicated_under_the_worker_tests(self):
        self.assertEqual(sorted(p.name for p in s.SAMPLES.glob("job.preview.*.json")), [])
        self.assertTrue((s.SAMPLES / "expected.json").is_file())

    @unittest.skipUnless(s.B2_SAMPLES.is_dir(), "packages/contracts/ai-native/preview/samples not in this tree")
    def test_job_samples_come_from_the_published_directory(self):
        for name in json.loads((s.SAMPLES / "expected.json").read_text(encoding="utf-8")):
            self.assertEqual(s.job_sample_path(name), s.B2_SAMPLES / name)
            self.assertEqual(s.job_sample(name), json.loads((s.B2_SAMPLES / name).read_text(encoding="utf-8")))

    @unittest.skipUnless(s.B2_SAMPLES.is_dir(), "packages/contracts/ai-native/preview/samples not in this tree")
    def test_published_samples_equal_a_fresh_rendering(self):
        rendered = make_samples.render()
        names = sorted(n for n in rendered if n.startswith("job."))
        self.assertEqual(names, sorted(p.name for p in s.B2_SAMPLES.glob("job.preview.*.json")))
        for name in names:
            self.assertEqual(json.loads((s.B2_SAMPLES / name).read_text(encoding="utf-8")), rendered[name], name)

    def test_without_the_published_directory_jobs_are_rendered_in_memory(self):
        saved = s.B2_SAMPLES
        try:
            s.B2_SAMPLES = s.SAMPLES / "not-there"
            self.assertIsNone(s.job_sample_path("job.preview.target.json"))
            self.assertEqual(s.job_sample("job.preview.target.json"), make_samples.render()["job.preview.target.json"])
        finally:
            s.B2_SAMPLES = saved


if __name__ == "__main__":
    unittest.main()
