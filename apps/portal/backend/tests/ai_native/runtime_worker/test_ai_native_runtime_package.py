"""S11-B3 · packaging manifest of the worker directory (BR-47 / F6-09).

The real tree passes the check; a copy with an undeclared module, a package
without ``__init__.py`` or a package-data glob that matches nothing fails it.
The image build itself is a proposal (Dockerfiles are control-plane files).
"""

from __future__ import annotations

import shutil
import unittest
from pathlib import Path

from ai_native_runtime_support import WORKER_ROOT, temp_dir

from ai_native_runtime import package_check


class PackageTests(unittest.TestCase):
    def test_the_worker_directory_matches_its_manifest(self):
        report = package_check.check(WORKER_ROOT)
        self.assertEqual(report["problems"], [])
        self.assertTrue(report["ok"])
        files = report["files"]
        for name in ("worker.py", "preview.py", "sandbox_exec.py", "transport_worker.py", "cleanup_staging.py", "package_check.py", "pyproject.toml",
                     "README.md", "ai_native_analysis/contract/job.schema.json", "ai_native_analysis/contract/result.schema.json",
                     "ai_native_preview/contract/job.schema.json", "ai_native_runtime/config/sandbox.json", "ai_native_runtime/sandbox.py"):
            self.assertIn(name, files)
        self.assertTrue(all(digest.startswith("sha256:") and len(digest) == 71 for digest in files.values()))

    def copy(self) -> Path:
        target = temp_dir("package") / "ai_native"
        shutil.copytree(WORKER_ROOT, target, ignore=shutil.ignore_patterns("__pycache__"))
        return target

    def test_an_undeclared_module_or_package_fails(self):
        target = self.copy()
        (target / "stray.py").write_text("x = 1\n", encoding="utf-8")
        (target / "extra_pkg").mkdir()
        (target / "extra_pkg" / "__init__.py").write_text("", encoding="utf-8")
        problems = package_check.check(target)["problems"]
        self.assertIn("undeclared module stray.py", problems)
        self.assertIn("undeclared package extra_pkg", problems)

    def test_a_missing_init_or_data_file_fails(self):
        target = self.copy()
        (target / "ai_native_runtime" / "__init__.py").unlink()
        shutil.rmtree(target / "ai_native_runtime" / "config")
        report = package_check.check(target)
        self.assertFalse(report["ok"])
        self.assertIn("package ai_native_runtime: no __init__.py", report["problems"])
        self.assertIn("package-data ai_native_runtime/config/*.json: matches no file", report["problems"])


if __name__ == "__main__":
    unittest.main()


class SubsetReaderTests(unittest.TestCase):
    """Lead (S11 DB lane): the 3.10 worker cell has no ``tomllib``; the subset reader must read the manifest exactly."""

    def test_the_subset_reader_reads_the_manifest_as_tomllib_does(self):
        text = (WORKER_ROOT / "pyproject.toml").read_text(encoding="utf-8")
        parsed = package_check.loads_subset(text)
        self.assertEqual(parsed["tool"]["setuptools"]["packages"], ["ai_native_analysis", "ai_native_preview", "ai_native_runtime"])
        self.assertEqual(parsed["project"]["dependencies"], [])
        try:
            import tomllib
        except ModuleNotFoundError:
            return
        self.assertEqual(parsed, tomllib.loads(text))

    def test_the_subset_reader_refuses_what_it_does_not_read(self):
        for text in ('a = 1.5\n', '[[array]]\nx = 1\n', 'a = [\n  "x",\n]\n', 'a = { b = 1 }\n', 'just a line\n'):
            with self.assertRaises(ValueError, msg=text):
                package_check.loads_subset(text)
