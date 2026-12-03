#!/usr/bin/env python3
"""Offline renderer for the PAPER_BINANCE_USDM realtime + projection revival (Paper Edge manifest refresh, Paper projection worker restart). DRAFT, NOT RUN on the host.

Boundary: reads docker-inspect JSON of the LIVE Paper Edge and the EXITED Paper worker plus the Paper realtime manifest copy (digests only); never calls docker, never opens a secret, no network.
Renders (O_EXCL, 0600) into --out and --rel:
  worker.binance-projection.compose.json   exited Paper worker config + image c + Manager S1 pin + release/pin binds (as the working OKX worker)
  worker.rollback.commands.txt             stop + rm
  edge.binance-realtime.compose.json       live Paper Edge + image c + manifest bind          (variant B)
  edge.binance-realtime-keep-image.compose.json  live Paper Edge, SAME image 167e031a + manifest bind (variant A, minimal)
  edge.rollback.compose.json               live Paper Edge unchanged
  realtime-manager-activation.c.json / .167e.json   3-tuple manifests (Binance tuple = Manager seal 4eaca507..., others as in the Paper manifest, adapter v6)
Reuses render_okx_realtime.py helpers and the pinned T3 renderer.
"""
from __future__ import annotations

import copy
import hashlib
import importlib.util
import json
import sys
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("render_okx_realtime", HERE / "render_okx_realtime.py")
ok = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ok)

IMAGE_C_ID = ok.NEW_IMAGE_ID
IMAGE_C_REF = ok.NEW_IMAGE_REF
OLD_ID = "sha256:167e031aa4999a7df43efdbce34e91204ce7b85cc862ec5174e989872c449054"
OLD_REF = "localhost/portal-execution-edge@" + OLD_ID
EDGE_CONTAINER = "portal-execution-edge-execution-edge-1"
WORKER_CONTAINER = "portal-execution-edge-manager-projection-worker-1"
BINANCE = ("paper", "PAPER_BINANCE_USDM", "portal-execution-edge-paper")
BINANCE_CATALOGUE = "sha256:4eaca507fbc256c3e7089b90c41fa533f698b4eb141914aba5f6136ee8cbfb46"  # Manager's served seal = t3-binance release catalogue_sha256
MANIFEST_DEST = ok.MANIFEST_DEST


def canonical(v) -> bytes:
    return json.dumps(v, sort_keys=True, separators=(",", ":"), ensure_ascii=True, allow_nan=False).encode()


def paper_s1_source_id() -> str:
    # stage_m0_release.py descriptor of the Paper v2 Manager (catalogue seal of the m0-r2 release 6d4c4a65...; the env was kept unchanged by T1/T2/T3)
    d = {"schema_version": "portal.execution.m0-source-incarnation.v1", "system_identifier": "7674585245102796834", "database": "trading_system",
         "database_oid": 74352923, "reset_bundle_sha256": "704a3f72382a9cda44cf777dba2793446124648e23d7905afc670f7b77530bb6",
         "source_contract_sha256": "81a3c3282875522d65cef53b68f346549ebe208a548ba45b7df2fbed76a32844",
         "catalogue_sha256": "6d4c4a6505c02f58d32f0be70a3a80c7073dfbd5666ce9a5490fba645c049142"}
    return "sha256:" + hashlib.sha256(canonical(d)).hexdigest()


def manifest(paper, image_id):
    m = copy.deepcopy(paper)
    hit = [p for p in m["profiles"] if p["profile_id"] == BINANCE[1]]
    if len(hit) != 1 or m["owner_approval"]["approved"] is not True:
        ok.stop("Paper manifest copy is not the expected approved 3-tuple file")
    hit[0]["catalogue_digest"] = BINANCE_CATALOGUE
    m["compatibility"]["projection_adapter_version"] = "portal.execution.manager-projection.manager-v2.runtime.v6"
    m["compatibility"]["edge_image_digest"] = image_id
    return m


def render(a):
    t3 = ok.load_renderer(a["renderer"])
    edge_i, edge_e = ok.read(a["inspect-edge"]), ok.read(a["image-env-edge"])
    work_i, work_e = ok.read(a["inspect-worker"]), ok.read(a["image-env-worker"])
    if edge_i["Name"].lstrip("/") != EDGE_CONTAINER or edge_i["Image"] != OLD_ID:
        ok.stop("live Paper Edge is not the expected container/image 167e031a")
    project, svc, edge, top = t3.service_from_inspect(edge_i, edge_e)
    env = edge["environment"]
    if (env.get("EDGE_MANAGER_V2_PROFILE_ID"), env.get("EDGE_DELEGATION_AUDIENCE"), env.get("EDGE_REALTIME_AUTHORITY_MODE"), env.get("EDGE_REALTIME_SSE_ENABLED")) != (BINANCE[1], BINANCE[2], "manager_projection", "true"):
        ok.stop("live Paper Edge is not the expected PAPER_BINANCE_USDM realtime configuration")
    if env.get("EDGE_REALTIME_ACTIVATION_MANIFEST_FILE") != MANIFEST_DEST:
        ok.stop("live Paper Edge manifest path differs")
    rollback = copy.deepcopy(edge)
    out = {"edge.rollback.compose.json": ok.dump(t3.compose_for(project, svc, rollback, top))}
    for name, image in (("edge.binance-realtime.compose.json", IMAGE_C_REF), ("edge.binance-realtime-keep-image.compose.json", None)):
        new = copy.deepcopy(edge)
        if image:
            new["image"] = image
        manifest_src = a["rel"] + ("/realtime-manager-activation.c.json" if image else "/realtime-manager-activation.167e.json")
        new["volumes"].append(ok.bind(manifest_src, MANIFEST_DEST))
        ok.sorted_vols(new)
        for key in set(new) | set(rollback):
            if key not in ("image", "volumes") and new.get(key) != rollback.get(key):
                ok.stop(f"unexpected difference in {key}")
        if [v for v in new["volumes"] if v["target"] != MANIFEST_DEST] != rollback["volumes"]:
            ok.stop("existing binds changed")
        out[name] = ok.dump(t3.compose_for(project, svc, new, top))
    wp, ws, worker, wtop = t3.service_from_inspect(work_i, work_e)
    if worker.get("command") != ["manager-projection-run"] or "ports" in worker or worker["container_name"] != WORKER_CONTAINER:
        ok.stop("exited Paper worker is not the expected no-port manager-projection-run container")
    if work_i["State"]["Status"] != "exited":
        ok.stop("Paper worker is not exited")
    worker["image"] = IMAGE_C_REF
    worker.pop("healthcheck", None)
    we = worker["environment"]
    if we.get("EDGE_MANAGER_V2_PROFILE_ID") != BINANCE[1] or we.get("EDGE_DELEGATION_AUDIENCE") != BINANCE[2]:
        ok.stop("Paper worker is not bound to PAPER_BINANCE_USDM")
    for k in ("EDGE_MANAGER_CATALOGUE_RELEASE_FILE", "EDGE_MANAGER_CATALOGUE_RELEASE_SHA256", "EDGE_MANAGER_CATALOGUE_CACHE_TTL_MS", "EDGE_MANAGER_SOURCE_DB_PIN_FILE",
              "EDGE_MANAGER_SOURCE_DB_PIN_SHA256"):
        if k in env:
            we[k] = env[k]
    s1 = paper_s1_source_id()
    if not s1.startswith(a.get("s1-prefix", "sha256:f976491370b1")):
        ok.stop("recomputed Paper S1 source id does not match the live Manager prefix")
    we["EDGE_MANAGER_PROJECTION_S1_SOURCE_ID"] = s1
    we["EDGE_MANAGER_EVENT_LEDGER_ENABLED"] = "false"
    for m in edge["volumes"]:
        if m["target"] in ("/run/manager-release/catalogue.json", "/run/manager-source-pin/pin.json"):
            worker["volumes"].append(m)
    ok.sorted_vols(worker)
    out["worker.binance-projection.compose.json"] = ok.dump(t3.compose_for(wp, ws, worker, wtop))
    out["worker.rollback.commands.txt"] = f"docker stop {WORKER_CONTAINER}\ndocker rm {WORKER_CONTAINER}\n".encode()
    paper = ok.read(a["paper-manifest"])
    out["_c"] = ok.dump(manifest(paper, IMAGE_C_ID))
    out["_167e"] = ok.dump(manifest(paper, OLD_ID))
    return out


def main(argv):
    a = {argv[i][2:]: argv[i + 1] for i in range(1, len(argv), 2)}
    files = render(a)
    out, rel = Path(a["out"]), Path(a["rel"])
    out.mkdir(mode=0o700, parents=True, exist_ok=True)
    table = ""
    for name, data in files.items():
        dest = {"_c": rel / "realtime-manager-activation.c.json", "_167e": rel / "realtime-manager-activation.167e.json"}.get(name, out / name)
        ok.write_new(dest, data)
        table += f"{ok.sha(data)}  {dest.name}\n"
    ok.write_new(out / "RENDER.sha256", table.encode())
    print(table, end="")
    print("s1_source_id", paper_s1_source_id())
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv))
    except ok.Stop as e:
        print(e, file=sys.stderr)
        sys.exit(2)
