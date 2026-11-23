#!/usr/bin/env python3
"""Offline renderer: swap ONLY the image of a live OKX Edge (already running realtime/analytics) and refresh its N26 manifest evidence. DRAFT, NOT RUN on the host.

Inputs: docker inspect JSON of the live OKX Edge + its image env list (never calls docker), the inherited-evidence JSON, the pinned T3 renderer.
Outputs (O_EXCL, 0600): edge.swap.compose.json (live state with the new image, manifest bind source -> the new manifest), edge.rollback.compose.json (live state unchanged),
realtime-manager-activation.json (four tuples, edge_image_digest = new image). The compose differs from the live state ONLY in image and the manifest bind source.
Usage: render_edge_image_swap.py --renderer F --inspect-edge F --image-env-edge F --live-image-id sha256:.. --new-image-id sha256:.. --evidence F --out DIR --rel DIR
"""
from __future__ import annotations

import copy
import importlib.util
import sys
from pathlib import Path

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("render_okx_realtime", Path(__file__).resolve().parent / "render_okx_realtime.py")
ok = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ok)


def render(a):
    t3 = ok.load_renderer(a["renderer"])
    live, new_id = a["live-image-id"], a["new-image-id"]
    inspect = ok.read(a["inspect-edge"])
    if inspect["Name"].lstrip("/") != ok.EDGE_CONTAINER or inspect["Image"] != live:
        ok.stop("live OKX Edge is not the expected container/image")
    project, svc, edge, top = t3.service_from_inspect(inspect, ok.read(a["image-env-edge"]))
    env = edge["environment"]
    if (env.get("EDGE_MANAGER_V2_PROFILE_ID"), env.get("EDGE_REALTIME_SSE_ENABLED"), env.get("EDGE_ANALYTICS_QUERY_ENABLED"), env.get("EDGE_MANAGER_EVENT_LEDGER_ENABLED")) != ("PAPER_OKX_SWAP", "true", "true", "false"):
        ok.stop("live OKX Edge is not the realtime/analytics configuration expected")
    rollback = copy.deepcopy(edge)
    new = copy.deepcopy(edge)
    new["image"] = "localhost/portal-execution-edge@" + new_id
    manifest_src = a["rel"] + "/realtime-manager-activation.json"
    hit = [v for v in new["volumes"] if v["target"] == ok.MANIFEST_DEST]
    if len(hit) != 1:
        ok.stop("live Edge has no single manifest bind")
    hit[0]["source"] = manifest_src
    for key in set(new) | set(rollback):
        if key not in ("image", "volumes") and new.get(key) != rollback.get(key):
            ok.stop(f"unexpected difference in {key}")
    ok.NEW_IMAGE_ID = new_id
    manifest = ok.manifest(ok.read(a["evidence"]))
    return {"edge.rollback.compose.json": ok.dump(t3.compose_for(project, svc, rollback, top)),
            "edge.swap.compose.json": ok.dump(t3.compose_for(project, svc, new, top)), "_manifest": ok.dump(manifest)}


def main(argv):
    a = {argv[i][2:]: argv[i + 1] for i in range(1, len(argv), 2)}
    files = render(a)
    out, rel = Path(a["out"]), Path(a["rel"])
    out.mkdir(mode=0o700, parents=True, exist_ok=True)
    table = ""
    for name, data in files.items():
        dest = rel / "realtime-manager-activation.json" if name == "_manifest" else out / name
        ok.write_new(dest, data)
        table += f"{ok.sha(data)}  {dest.name}\n"
    ok.write_new(out / "RENDER.sha256", table.encode())
    print(table, end="")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv))
    except ok.Stop as e:
        print(e, file=sys.stderr)
        sys.exit(2)
