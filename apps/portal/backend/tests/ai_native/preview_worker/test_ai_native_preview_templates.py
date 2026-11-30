"""A3-W2E (A3 §8.7): the restricted loader's own verdict on every published template, so a template it refuses can never ship.

The template catalog (``packages/contracts/ai-native/templates/index.json``) is what ``Use template`` seeds a draft with; the
default is ``TEMPLATE_ID`` of ``apps/portal/frontend/src/features/ai-native/state/drafts.ts`` (``sma-regime-example@1.1.0``,
the weight template ``sma_regime_weight.py``). For each entry, over its exact bytes (digest and length as the index states):

1. the Research Loop child's loader, ``portal_api.workers.research_child._load_imported_entrypoint``, unchanged, when the
   backend runtime is importable here (pydantic v2), and the preview port's ``RESEARCH_CHILD`` strategy over it;
2. the preview port's ``DEFINITION_FILE`` strategy (``research_alpha_definition.load_research_alpha_definition`` unchanged, then
   the child's profile bounds read from ``research_child.py``);
3. one preview TARGET job on the fixture bars with the template's declared pins: every bar passes the child's per-bar output
   contract as the preview reads it (``SUCCEEDED``).

The gate is ``catalog_verdicts``: a refused entry is named with the loader's own message, and the default must be LOADED.
The negative case copies the catalog, swaps one template for a variant the loader refuses (``import math``) with an index that
matches the new bytes, and shows the gate names it. Nothing here re-implements a loader rule.
"""

from __future__ import annotations

import hashlib
import json
import re
import shutil
import tempfile
import unittest
from pathlib import Path
from typing import Any

import ai_native_preview_support as s
from ai_native_preview import PREVIEW_SOURCE_REJECTED, PreviewError
from ai_native_preview import loader_port as lp

TEMPLATE_DIR = s.REPO_ROOT / "packages" / "contracts" / "ai-native" / "templates"
DRAFTS_TS = s.REPO_ROOT / "apps" / "portal" / "frontend" / "src" / "features" / "ai-native" / "state" / "drafts.ts"
ROWS = s.fixture_rows(320, skip=(250, 251, 252))


def default_template_id() -> str:
    """``TEMPLATE_ID`` of the FE drafts state: the template ``Use template`` / ``Start from template`` creates a draft from."""
    match = re.search(r'^export const TEMPLATE_ID = "([^"]+)";', DRAFTS_TS.read_text(encoding="utf-8"), re.M)
    if match is None:
        raise AssertionError("TEMPLATE_ID not found in drafts.ts")
    return match.group(1)


def declared_pins(contract: dict[str, Any]) -> dict[str, Any]:
    """Pins inside the declared space: a fixed value as declared, a range at the example pins of the preview tests (else its low)."""
    pins: dict[str, Any] = {}
    for name, space in contract["parameter_space"].items():
        if space["kind"] == "fixed":
            pins[name] = space["value"]
        else:
            example = s.PINS.get(name)
            pins[name] = example if example is not None and space["low"] <= example <= space["high"] else space["low"]
    return pins


def verdict(text: str) -> dict[str, Any]:
    """Every loader that can run here, over these bytes; LOADED only if each one loads and the preview TARGET run succeeds."""
    out: dict[str, Any] = {"loaders": {}, "preview": None}
    try:
        outcome = lp.load(text, preferred=lp.DEFINITION_FILE, allow_definition_file=True)
        out["loaders"][lp.DEFINITION_FILE] = "LOADED"
        contract = outcome.contract
    except PreviewError as exc:
        out["loaders"][lp.DEFINITION_FILE] = f"{exc.terminal}: {exc.detail}"
        out["state"] = "REFUSED"
        return out
    if s.research_child_importable():
        from portal_api.workers import research_child  # noqa: PLC0415 - the backend runtime is present

        try:
            _fn, child_contract = research_child._load_imported_entrypoint(text, expected_entrypoint=contract["entrypoint"])
            out["loaders"]["research_child"] = "LOADED" if child_contract == contract else "CONTRACT_DIFFERS"
        except ValueError as exc:
            out["loaders"]["research_child"] = f"REFUSED: {exc}"
        try:
            out["loaders"][lp.RESEARCH_CHILD] = "LOADED" if lp.load(text, preferred=lp.RESEARCH_CHILD, allow_definition_file=False).receipt[
                "strategy"] == lp.RESEARCH_CHILD else "FELL_BACK"
        except PreviewError as exc:
            out["loaders"][lp.RESEARCH_CHILD] = f"{exc.terminal}: {exc.detail}"
    job = s.make_job("TARGET", [s.target("CANDIDATE", text, declared_pins(contract))], s.window(ROWS, 96, len(ROWS), 96))
    result = s.run_inproc(job)
    out["preview"] = result["status"] if result["status"] == "SUCCEEDED" else f"{result['status']} {result.get('terminal_reason')} {result.get('failure')}"
    out["state"] = "LOADED" if all(v == "LOADED" for v in out["loaders"].values()) and out["preview"] == "SUCCEEDED" else "REFUSED"
    return out


def catalog_verdicts(directory: Path = TEMPLATE_DIR) -> dict[str, dict[str, Any]]:
    """Per template id: the bytes check against the index, then the loaders' verdict."""
    index = json.loads((directory / "index.json").read_text(encoding="utf-8"))
    verdicts: dict[str, dict[str, Any]] = {}
    for entry in index["templates"]:
        data = (directory / entry["file"]).read_bytes()
        if "sha256:" + hashlib.sha256(data).hexdigest() != entry["source_digest"] or len(data) != entry["byte_length"]:
            verdicts[entry["template_id"]] = {"state": "BYTES_DIFFER_FROM_INDEX"}
            continue
        verdicts[entry["template_id"]] = verdict(data.decode("utf-8"))
    return verdicts


@s.needs_definition_file
class PublishedTemplates(unittest.TestCase):
    def test_every_published_template_loads_through_the_restricted_loader(self):
        verdicts = catalog_verdicts()
        self.assertEqual(sorted(verdicts), ["sma-regime-example@1.0.0", "sma-regime-example@1.1.0"])
        for template_id, found in verdicts.items():
            self.assertEqual(found["state"], "LOADED", f"{template_id}: {found}")
            self.assertEqual(found["preview"], "SUCCEEDED", template_id)
        if s.research_child_importable():
            for template_id, found in verdicts.items():
                self.assertEqual(set(found["loaders"]), {lp.DEFINITION_FILE, "research_child", lp.RESEARCH_CHILD}, template_id)

    def test_the_default_template_is_in_the_catalog_and_loads(self):
        default = default_template_id()
        self.assertEqual(default, "sma-regime-example@1.1.0")
        self.assertEqual(catalog_verdicts()[default]["state"], "LOADED")

    def test_the_weight_template_declares_weight_one_and_the_weight_space(self):
        index = json.loads((TEMPLATE_DIR / "index.json").read_text(encoding="utf-8"))
        entry = next(item for item in index["templates"] if item["template_id"] == default_template_id())
        outcome = lp.load((TEMPLATE_DIR / entry["file"]).read_text(encoding="utf-8"), preferred=lp.DEFINITION_FILE, allow_definition_file=True)
        self.assertEqual(outcome.contract["parameter_space"]["weight"], {"kind": "fixed", "value": 1})
        self.assertEqual(outcome.contract["version"], "1.0.0")  # the ALPHA_CONTRACT version of the bytes; the catalog version is the id's
        self.assertEqual(declared_pins(outcome.contract), {"fast": 12, "slow": 48, "gate": 0.003, "weight": 1})

    def test_a_template_the_loader_refuses_is_named_by_the_gate(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp) / "templates"
            shutil.copytree(TEMPLATE_DIR, directory)
            index = json.loads((directory / "index.json").read_text(encoding="utf-8"))
            entry = next(item for item in index["templates"] if item["template_id"] == default_template_id())
            refused = (directory / entry["file"]).read_text(encoding="utf-8").replace("ALPHA_CONTRACT = {", "import math\nALPHA_CONTRACT = {", 1)
            (directory / entry["file"]).write_text(refused, encoding="utf-8")
            entry["source_digest"] = "sha256:" + hashlib.sha256(refused.encode("utf-8")).hexdigest()
            entry["byte_length"] = len(refused.encode("utf-8"))
            (directory / "index.json").write_text(json.dumps(index), encoding="utf-8")
            found = catalog_verdicts(directory)[entry["template_id"]]
            self.assertEqual(found["state"], "REFUSED")
            self.assertTrue(found["loaders"][lp.DEFINITION_FILE].startswith(f"{PREVIEW_SOURCE_REJECTED}: "), found)
            self.assertIn("Import", found["loaders"][lp.DEFINITION_FILE])  # the upstream message, verbatim
            # Drifted bytes (the index no longer matches) are named apart, before any loader runs.
            (directory / entry["file"]).write_text(refused + "\n", encoding="utf-8")
            self.assertEqual(catalog_verdicts(directory)[entry["template_id"]], {"state": "BYTES_DIFFER_FROM_INDEX"})


if __name__ == "__main__":
    unittest.main()
