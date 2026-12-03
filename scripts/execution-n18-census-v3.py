#!/usr/bin/env python3
"""N18 census v3: v2 plus the two derived Paper publication views (public.binding_exposure,
public.execution_allocations). Purpose and boundary:

* v3 is a SUPERSET of v2. The 109 v2 relation entries stay byte-identical; two entries are appended.
  v1 and v2 directories are never touched (Core's compiler reads only v1 and the v2 column catalogue).
* The two views are `derived_only` facade views synthesized by the Trading System, so no PostgreSQL E1 capture
  contains them. Their fields come from Core's decision file CORE_TO_EDGE_TS_CENSUS_V3_AND_E1_BATCH_REPLY_20261203.md
  (classification PROJECTION_INPUT, consumer PROJECTION_REDUCER, phase N24, no screens) and the frozen TS column
  manifests of 2026-12-02; the E1 relation rows for them are marked as derived, not captured.
* Modes: --render writes the v3 files from the committed v2 files; --verify re-derives them in memory and compares
  byte for byte, then validates the v3 invariants. No network, no database, no runtime effect.
"""
from __future__ import annotations

import argparse
import copy
import csv
import hashlib
import io
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
CONTRACTS = ROOT / "services/portal-execution-edge-rs/contracts"
V2_DIR = CONTRACTS / "manager-surface-census-v2"
V3_DIR = CONTRACTS / "manager-surface-census-v3"
E1_V2_DIR = CONTRACTS / "maximum-data-return-v2"
E1_V3_DIR = CONTRACTS / "maximum-data-return-v3"
V3_SCHEMA = "portal.execution.manager-surface-census.v3"
V2_SCHEMA = "portal.execution.manager-surface-census.v2"
V3_TOTAL = 111
V3_CLASS_COUNTS = {"SCREEN_BOUND": 54, "PROJECTION_INPUT": 31, "AUDIT_ONLY": 13, "INTERNAL_ONLY": 13}
FREEZE = "2026-12-02"
EVIDENCE = "SANITIZED_TS_FACADE_SCHEMA_FREEZE_2026_12_02"
TS_MANIFEST_SHA = {  # sha256 of the TS column manifests in the Core inbox (ELP2-10), recorded as provenance only
    "binding_exposure": "55038460",
    "execution_allocations": "53f10639",
}
ADDED = ("binding_exposure", "execution_allocations")
UNAVAILABLE = {
    "reason": "RELATION_CATALOGUED_SOURCE_PRESENT_PORTAL_ADAPTER_PENDING_N19",
    "state": "UNAVAILABLE",
}


class CensusError(Exception):
    pass


def sha256_file(path: pathlib.Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def dump_json(value: object) -> str:
    return json.dumps(value, indent=2, sort_keys=True, ensure_ascii=False) + "\n"


def new_entry(name: str) -> dict:
    return {
        "classification": "PROJECTION_INPUT",
        "consumer": "PROJECTION_REDUCER",
        "delivery_phase": "N24",
        "kind": "VIEW",
        "owner": "TRADING_SYSTEM_SOURCE_OWNER",
        "profile_availability": {p: dict(UNAVAILABLE) for p in ("LIVE", "PAPER", "SANDBOX")},
        "relation_id": f"public.{name}",
        "screen_ids": [],
        "source_authority": "TRADING_SYSTEM",
        "source_capability": "managerRelationRecords",
        "source_snapshot_evidence": EVIDENCE,
        "source_snapshot_state": "NONEMPTY",
    }


def derive_census(v2_text: str, e1_relations_sha: str) -> dict:
    census = json.loads(v2_text)
    if census["schema_version"] != V2_SCHEMA or len(census["relations"]) != 109:
        raise CensusError("input is not the committed census v2")
    existing = {r["relation_id"] for r in census["relations"]}
    if any(f"public.{n}" in existing for n in ADDED):
        raise CensusError("v2 already contains an added relation")
    out = copy.deepcopy(census)
    out["schema_version"] = V3_SCHEMA
    out["relations"] = out["relations"] + [new_entry(n) for n in ADDED]
    out["relations"].sort(key=lambda r: r["relation_id"])
    out["counts"]["relations"] = V3_TOTAL
    out["source_artifacts"]["e1_census_v3_relations"] = {
        "path": "services/portal-execution-edge-rs/contracts/maximum-data-return-v3/DATABASE_RELATION_CENSUS.csv",
        "sha256": "sha256:" + e1_relations_sha,
    }
    out["evidence_time"]["derived_views_schema_freeze"] = FREEZE
    return out


def derive_e1_relations(v2_csv: str) -> str:
    reader = csv.DictReader(io.StringIO(v2_csv))
    fields = reader.fieldnames or []
    rows = list(reader)
    if len(rows) != 109:
        raise CensusError("E1 v2 relation CSV does not have 109 rows")
    template = next(r for r in rows if r["relation"] == "account_sync_effective")
    for name in ADDED:
        row = {f: "" for f in fields}
        row.update(
            {
                "source_system": template["source_system"],
                "schema": "public",
                "relation": name,
                "kind": "VIEW",
                "database_owner_fingerprint_sha256": template["database_owner_fingerprint_sha256"],
                "owner_service": "portal_execution_owner",
                "data_class": "DERIVED_PUBLICATION_VIEW",
                "source_file": "derived_relations.py",
                "baseline_status": "DERIVED_ONLY_NOT_IN_PG_CAPTURE",
                "authority_disposition": "DERIVED_READ_MODEL_CANDIDATE_E2_REQUIRED",
                "mutability_disposition": "DERIVED_VIEW_OR_SNAPSHOT_E2_REQUIRED",
                "access_status": "METADATA_READABLE_WITH_SELECT",
                "schema_usage_granted": "true",
                "select_granted": "true",
                "stable_key_status": "NO_DECLARED_STABLE_KEY_E2_REQUIRED",
                "keyset_status": "NO_SAFE_KEYSET_CANDIDATE_E2_REQUIRED",
                "ordering_disposition": "ORDERING_E2_REQUIRED",
                "scope_dimensions": "mode|venue",
                "time_column_count": "0",
                "foreign_key_count": "0",
                "total_bytes": "0",
                "estimated_rows": "-1",
                "estimated_rows_source": "DERIVED_ONLY_NOT_IN_PG_CAPTURE",
                "stats_live_rows": "0",
                "stats_dead_rows": "0",
                "persistence": "virtual",
                "is_partition": "false",
                "has_subclass": "false",
                "freshness_disposition": template["freshness_disposition"],
                "retention_disposition": template["retention_disposition"],
                "change_semantics_disposition": template["change_semantics_disposition"],
                "publication_disposition": template["publication_disposition"],
                "portal_usefulness": template["portal_usefulness"],
                "empty_semantics": template["empty_semantics"],
                "sensitivity_summary": "NON_SECRET_METADATA",
            }
        )
        rows.append(row)
    rows.sort(key=lambda r: (r["schema"], r["relation"]))
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=fields, lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    return buf.getvalue()


def derive_schema(v2_schema_text: str) -> str:
    text = v2_schema_text.replace(V2_SCHEMA, V3_SCHEMA).replace("Census v2", "Census v3")
    text = text.replace("manager-surface-census.v2.schema", "manager-surface-census.v3.schema")
    text = text.replace('"relations": {"const": 109}', f'"relations": {{"const": {V3_TOTAL}}}')
    text = text.replace('"minItems": 109', f'"minItems": {V3_TOTAL}').replace('"maxItems": 109', f'"maxItems": {V3_TOTAL}')
    return text


def derive_provenance(v2_prov: dict, rel_sha: str, cols_sha: str, columns: int) -> dict:
    out = copy.deepcopy(v2_prov)
    out["schema_version"] = "portal.execution.e1-census-subset.v3"
    out["selection_rule"] = (
        "the 109 rows of maximum-data-return-v2 verbatim from the 2026-11-16T10:54:04Z PostgreSQL E1 capture, plus 2 "
        "derived_only Trading System facade views (public.binding_exposure, public.execution_allocations) that no "
        "PostgreSQL capture can contain"
    )
    out["subset"] = {
        "columns": columns,
        "columns_csv_sha256": cols_sha,
        "relations": V3_TOTAL,
        "relations_csv_sha256": rel_sha,
    }
    out["derived_rows"] = {
        "relations": [f"public.{n}" for n in ADDED],
        "origin": f"Trading System schema freeze {FREEZE} (services/portal_execution_owner/derived_relations.py) and the "
        "W-FACADE2 probe of 2026-12-03; not a PostgreSQL capture",
        "column_manifest_sha256_prefix": TS_MANIFEST_SHA,
        "columns_csv": "v2 columns catalogue copied byte-identical; the derived views' columns are not added here and "
        "stay in the Trading System column manifests until an E2 pass classifies them",
    }
    return out


def render_all() -> dict[pathlib.Path, str]:
    v2_text = (V2_DIR / "manager-surface-census.v2.json").read_text()
    e1_csv = derive_e1_relations((E1_V2_DIR / "DATABASE_RELATION_CENSUS.csv").read_text())
    rel_sha = hashlib.sha256(e1_csv.encode()).hexdigest()
    cols_text = (E1_V2_DIR / "COLUMN_SEMANTICS_CATALOG.csv").read_text()
    cols_sha = hashlib.sha256(cols_text.encode()).hexdigest()
    columns = len(list(csv.DictReader(io.StringIO(cols_text))))
    census = dump_json(derive_census(v2_text, rel_sha))
    schema = derive_schema((V2_DIR / "manager-surface-census.v2.schema.json").read_text())
    prov = dump_json(derive_provenance(json.loads((E1_V2_DIR / "E1_CAPTURE_PROVENANCE.json").read_text()), rel_sha, cols_sha, columns))
    out = {
        V3_DIR / "manager-surface-census.v3.json": census,
        V3_DIR / "manager-surface-census.v3.schema.json": schema,
        E1_V3_DIR / "DATABASE_RELATION_CENSUS.csv": e1_csv,
        E1_V3_DIR / "COLUMN_SEMANTICS_CATALOG.csv": cols_text,
        E1_V3_DIR / "E1_CAPTURE_PROVENANCE.json": prov,
    }
    return out


README_V3 = """# Manager surface census v3 (candidate)

Superset of `../manager-surface-census-v2` (never modified): the 109 v2 entries are byte-identical plus the two
derived Paper publication views `public.binding_exposure` and `public.execution_allocations`, 111 relations.

- `schema_version` is `portal.execution.manager-surface-census.v3`; `counts.relations` is 111.
- Both added relations are `VIEW`, `PROJECTION_INPUT`, consumer `PROJECTION_REDUCER`, phase `N24`, no `screen_ids`,
  `source_snapshot_state` `NONEMPTY` (12 rows each in the W-FACADE2 probe). Class counts: SCREEN_BOUND 54,
  PROJECTION_INPUT 31, AUDIT_ONLY 13, INTERNAL_ONLY 13.
- A release manifest still enables only the relations it names (`restrict_to_pinned_catalogue`), so a larger census
  changes no runtime behaviour. Decisions: CORE_TO_EDGE_TS_CENSUS_V3_AND_E1_BATCH_REPLY_20261203.md.

Regenerate or verify with `scripts/execution-n18-census-v3.py --render|--verify`. The E1 pack is
`../maximum-data-return-v3`. No v1 or v2 file is touched.
"""

README_E1 = """# Maximum data return v3 (E1 subset, metadata only)

`DATABASE_RELATION_CENSUS.csv` has 111 rows: the 109 of `../maximum-data-return-v2` verbatim from the 2026-11-16
PostgreSQL E1 capture, plus 2 rows for the `derived_only` Trading System facade views, which no PostgreSQL capture
contains (`baseline_status` and `estimated_rows_source` say `DERIVED_ONLY_NOT_IN_PG_CAPTURE`).
`COLUMN_SEMANTICS_CATALOG.csv` is the v2 catalogue byte-identical; the views' columns stay in the Trading System
manifests until an E2 pass classifies them. See `E1_CAPTURE_PROVENANCE.json`.
"""


def manifest(directory: pathlib.Path, files: dict[pathlib.Path, str]) -> str:
    lines = []
    for path in sorted(files, key=lambda p: p.name):
        if path.parent == directory and path.name != "MANIFEST.sha256":
            lines.append(f"{hashlib.sha256(files[path].encode()).hexdigest()}  {path.name}\n")
    return "".join(lines)


def full_render() -> dict[pathlib.Path, str]:
    files = render_all()
    files[V3_DIR / "README.md"] = README_V3
    files[E1_V3_DIR / "README.md"] = README_E1
    for d in (V3_DIR, E1_V3_DIR):
        files[d / "MANIFEST.sha256"] = manifest(d, files)
    return files


def validate(census: dict) -> None:
    rels = census["relations"]
    ids = [r["relation_id"] for r in rels]
    if census["schema_version"] != V3_SCHEMA or census["counts"]["relations"] != V3_TOTAL:
        raise CensusError("v3 schema or relation count")
    if len(rels) != V3_TOTAL or len(set(ids)) != V3_TOTAL or ids != sorted(ids):
        raise CensusError("v3 relations are not 111 unique sorted ids")
    counts: dict[str, int] = {}
    for r in rels:
        counts[r["classification"]] = counts.get(r["classification"], 0) + 1
    if counts != V3_CLASS_COUNTS:
        raise CensusError(f"v3 class counts {counts}")
    v2 = json.loads((V2_DIR / "manager-surface-census.v2.json").read_text())
    v2_by_id = {r["relation_id"]: r for r in v2["relations"]}
    for r in rels:
        if r["relation_id"] in v2_by_id and r != v2_by_id[r["relation_id"]]:
            raise CensusError(f"{r['relation_id']} differs from v2")
    added = {r["relation_id"] for r in rels} - set(v2_by_id)
    if added != {f"public.{n}" for n in ADDED}:
        raise CensusError(f"unexpected additions {sorted(added)}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--render", action="store_true")
    group.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    files = full_render()
    if args.render:
        for path, text in files.items():
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)
        print(f"wrote {len(files)} files; census v3 sha256 {sha256_file(V3_DIR / 'manager-surface-census.v3.json')}")
        return 0
    for path, text in files.items():
        if not path.exists() or path.read_text() != text:
            raise CensusError(f"{path.relative_to(ROOT)} differs from the derivation")
    validate(json.loads((V3_DIR / "manager-surface-census.v3.json").read_text()))
    print("census v3 verify ok")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except CensusError as error:
        print(f"census v3: {error}", file=sys.stderr)
        sys.exit(1)
