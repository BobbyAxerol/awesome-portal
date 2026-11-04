"""Canonical JSON and digests are byte-compatible with control-api canonical.ts."""

from __future__ import annotations

import json
import unittest

import ai_native_analysis_support as s
from ai_native_analysis.digests import canonical_json, es_number, sha256_digest, sha256_text

# String(x) in Node for the same doubles (verified once against node 20 on this Mac).
JS = {1.5: "1.5", 1e21: "1e+21", 1e20: "100000000000000000000", 1e-7: "1e-7", 1e-6: "0.000001",
      1.234e-6: "0.000001234", -2.5e-10: "-2.5e-10", 100.0: "100", 0.1 + 0.2: "0.30000000000000004",
      5e-324: "5e-324", 1.7976931348623157e308: "1.7976931348623157e+308", -0.0: "0"}


class Digests(unittest.TestCase):
    def test_numbers_format_like_ecmascript(self):
        for value, text in JS.items():
            self.assertEqual(es_number(value), text, repr(value))

    def test_canonical_json_matches_canonical_ts_rules(self):
        self.assertEqual(canonical_json({"b": 1, "a": [True, None, "x\n\"y"]}), '{"a":[true,null,"x\\n\\"y"],"b":1}')
        self.assertEqual(canonical_json({"x": 1.0, "é": "ü"}), '{"x":1,"é":"ü"}')
        self.assertEqual(canonical_json({"\U0001F600": 1, "￿": 2}), '{"\U0001F600":1,"￿":2}')  # UTF-16 order
        self.assertEqual(sha256_digest("abc"), sha256_text("abc"))

    def test_fast_and_slow_paths_agree(self):
        from ai_native_analysis.digests import _canonical_slow

        docs = [s.lcg_series(50), {"k": [1, "2", None, {"z": False, "a": " "}]}, {"f": 0.1, "big": 2**60}]
        for doc in docs:
            self.assertEqual(canonical_json(doc), _canonical_slow(doc))

    @unittest.skipUnless((s.B1_SAMPLES / "job.episodes.json").is_file(), "S3-B1 samples not present")
    def test_b1_bars_and_code_digests_reproduce(self):
        job = json.loads((s.B1_SAMPLES / "job.episodes.json").read_text())
        self.assertEqual(sha256_digest(job["bars"]["bars"]), job["bars"]["digest"])
        self.assertEqual(sha256_text(job["code"]["rendered"]), job["code"]["digest"])


if __name__ == "__main__":
    unittest.main()
