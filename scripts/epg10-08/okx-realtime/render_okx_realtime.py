#!/usr/bin/env python3
"""Offline renderer for the PAPER_OKX_SWAP realtime + projection window (OKX Edge recreate + no-port projection worker). DRAFT, NOT RUN on the host.

Purpose and boundary: from `docker inspect` JSON files handed in (this module never calls docker, never opens a secret file, never touches the network) it renders
  edge.okx-realtime.compose.json   = the live OKX Edge service with ONLY: image, the realtime/analytics/projection env keys below, two added single-file binds
  edge.rollback.compose.json       = the live OKX Edge service unchanged (image 8a968a68)
  worker.okx-projection.compose.json = no-port `manager-projection-run` worker, modelled on the exited Paper worker (limits, user, rootfs, network, secrets mount) plus the OKX profile env
  worker.rollback.commands.txt     = stop + rm of the worker
  realtime-manager-activation.json = N26 manifest (four tuples); complete only when --evidence supplies the owner-only digests, else a template with explicit markers that the Rust acceptor refuses
It REUSES `service_from_inspect` of the T3 renderer (render_t3.py, pinned by sha256 below, passed with --renderer). Never prints env values. Writes with O_EXCL, 0600.
Usage: render_okx_realtime.py --renderer render_t3.py --inspect-edge F --image-env-edge F --inspect-worker F --image-env-worker F --inspect-paper-edge F --image-env-paper-edge F --out DIR --rel DIR [--evidence F]
"""
from __future__ import annotations

import copy
import hashlib
import importlib.util
import json
import os
import sys
from pathlib import Path

sys.dont_write_bytecode = True
RENDERER_SHA256 = "a6e5e62b9f6fd7c80a4ebb729f730b9634900f9d878ab60d883c0c76b9cc129a"  # render_t3.py on feat/t3-catalogue-4-relations-20261119 @ 5e026d107
NEW_IMAGE_ID = "sha256:4a843a00a022eb7539d4242d724f9d1b38c62187fa9a4e95f392f310d98aa55b"
NEW_IMAGE_REF = "localhost/portal-execution-edge@" + NEW_IMAGE_ID  # tag localhost/portal-execution-edge:okx-realtime-20261123c points at the same id
OLD_IMAGE_ID = "sha256:8a968a68aa57fbe16ece0ac14b7a19c7fedb98419d0272b42ce04c744cc875a7"
OKX = {"environment": "paper", "profile_id": "PAPER_OKX_SWAP", "audience": "portal-execution-edge-paper-okx"}
EDGE_CONTAINER = "portal-execution-edge-okx-execution-edge-1"
WORKER_CONTAINER = "portal-execution-edge-okx-manager-projection-worker-1"
DB_URL_DEST = "/run/secrets/projection-database-url"
DB_URL_SRC = "/home/bobby/secure/portal-edge-okx-projection-20261123/projection-database-url"   # path only, never opened here
MANIFEST_DEST = "/run/secrets/realtime-manager-activation.json"
# Manager M0 source incarnation id of the OKX Manager (env TS_PORTAL_MANAGER_S1_SOURCE_ID there). Reproduced as sha256 of S1_DESCRIPTOR in scripts/epg10-08/okx-paper/okx_render.py (s1_source_id()).
# Worker-only pin: validate_m0_page compares it with snapshot.source_id of account_balances and portfolios.
OKX_S1_SOURCE_ID = "sha256:ac7c1cd2081f78e3ee7c04772cf7c109d8e5ad271c4f65eef4f63c0e55c5b175"
MARK = "OWNER_SUPPLIED_REQUIRED"
GATE_KEYS = ["h2_mtls_sha256", "auth_expiry_sha256", "resume_gap_epoch_sha256", "multi_replica_fanout_sha256", "slow_consumer_sha256",
             "source_loss_recovery_sha256", "terminal_client_sha256", "load_sha256", "rollback_sha256"]
# Paper Edge realtime/analytics keys copied verbatim (values read from the live Paper Edge inspect, never printed)
REALTIME_KEYS = ["EDGE_REALTIME_EPOCH_JITTER_MS", "EDGE_REALTIME_FRESHNESS_POLICY_VERSION", "EDGE_REALTIME_FRESHNESS_STALE_AFTER_MS",
                 "EDGE_REALTIME_FRESHNESS_WARNING_AFTER_MS", "EDGE_REALTIME_HEARTBEAT_SECONDS", "EDGE_REALTIME_MAXIMUM_FUTURE_SKEW_MS",
                 "EDGE_REALTIME_POLL_BATCH", "EDGE_REALTIME_POLL_INTERVAL_MS", "EDGE_REALTIME_QUEUE_CAPACITY", "EDGE_REALTIME_REPLAY_LIMIT",
                 "EDGE_REALTIME_VENUE_SESSION"]
# Public catalogue digests (release files of the live Edges). The OKX tuple is the only one the OKX Edge enforces; the others are format-valid evidence.
CATALOGUE = {"PAPER_OKX_SWAP": "sha256:0c43022bc2a8d1a1ec7619d880fed84cdb02b661cda228fe753fe87cdb4a5135",
             "PAPER_BINANCE_USDM": "sha256:4f38c58fed81c7600aea3d5c57dbca64443fc6b47c8ffa54d60296d7cd83c811",
             "SANDBOX_BINANCE_USDM": "sha256:3852c844e7d06f70317bd54e53776081213d82569c6d203f78f05caa5bda15df"}


class Stop(SystemExit):
    pass


def stop(msg):
    raise Stop(f"STOP: {msg}")


def sha(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def dump(v) -> bytes:
    return (json.dumps(v, indent=2, sort_keys=True) + "\n").encode()


def write_new(path: Path, data: bytes):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "wb") as h:
        h.write(data)


def load_renderer(path: str):
    data = Path(path).read_bytes()
    if sha(data) != RENDERER_SHA256:
        stop(f"renderer sha256 {sha(data)} differs from the pinned {RENDERER_SHA256}")
    spec = importlib.util.spec_from_file_location("render_t3", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def read(p):
    return json.loads(Path(p).read_text())


def owner_digest() -> str:
    # stable, non-secret worker identity (deploy/runbooks/execution-n24-durable-projection-release-and-rollback.md:49-50)
    return "sha256:" + sha(b"portal-execution-edge-okx|manager-projection-worker|PAPER_OKX_SWAP")


def bind(source, target):
    return {"type": "bind", "source": source, "target": target, "read_only": True, "bind": {"create_host_path": False}}


def sorted_vols(s):
    s["volumes"] = sorted(s["volumes"], key=lambda v: v["target"])


def manifest(evidence):
    ev = evidence or {}
    g = ev.get("gate", {})
    tuples = [("paper", "PAPER_BINANCE_USDM", "portal-execution-edge-paper"), ("sandbox", "SANDBOX_BINANCE_USDM", "portal-execution-edge-sandbox"),
              ("live", "LIVE_BINANCE_USDM", "portal-execution-edge-live"), ("paper", "PAPER_OKX_SWAP", "portal-execution-edge-paper-okx")]
    inherited = ev.get("profile_catalogue", {})  # Paper manifest digests for the three Binance tuples (not enforced by the OKX Edge)
    live_filler = "sha256:" + sha(b"LIVE_BINANCE_USDM:no-manager-release-on-this-host")
    return {
        "schema_version": "execution.manager-realtime-activation.v2", "delivery_profile": "current_projection", "resource": "execution:manager-realtime",
        "profiles": [{"environment": e, "profile_id": p, "audience": a, "catalogue_digest": CATALOGUE["PAPER_OKX_SWAP"] if p == "PAPER_OKX_SWAP" else inherited.get(p, CATALOGUE.get(p, live_filler)), "enabled": True} for e, p, a in tuples],
        "compatibility": {"projection_schema_version": "portal.execution.manager-projection.v2",
                          "projection_adapter_version": "portal.execution.manager-projection.manager-v2.runtime.v6",
                          "realtime_contract_revision": "execution.realtime.v2", "edge_image_digest": NEW_IMAGE_ID,
                          "control_api_image_digest": ev.get("control_api_image_digest", MARK), "snapshot_contract_digest": ev.get("snapshot_contract_digest", MARK)},
        "gate_evidence": {k: g.get(k, MARK) for k in GATE_KEYS},
        "authority_set": "PROJECTION_QUERY_REALTIME_COMMANDS_DISABLED",
        "owner_approval": {"owner_id": ev.get("owner_id", MARK), "approved": bool(evidence), "approved_at": ev.get("approved_at"),
                           "evidence_sha256": ev.get("owner_evidence_sha256", MARK)},
    }


def render(a):
    t3 = load_renderer(a["renderer"])
    edge_i, edge_e = read(a["inspect-edge"]), read(a["image-env-edge"])
    work_i, work_e = read(a["inspect-worker"]), read(a["image-env-worker"])
    pap_i, pap_e = read(a["inspect-paper-edge"]), read(a["image-env-paper-edge"])
    if edge_i["Name"].lstrip("/") != EDGE_CONTAINER or edge_i["Image"] != OLD_IMAGE_ID:
        stop("live OKX Edge is not the expected container/image 8a968a68")
    project, svc, edge, top = t3.service_from_inspect(edge_i, edge_e)
    env = edge.get("environment", {})
    if env.get("EDGE_MANAGER_V2_PROFILE_ID") != OKX["profile_id"] or env.get("EDGE_DELEGATION_AUDIENCE") != OKX["audience"]:
        stop("live OKX Edge is not bound to PAPER_OKX_SWAP / portal-execution-edge-paper-okx")
    for k in ("EDGE_REALTIME_SSE_ENABLED", "EDGE_ANALYTICS_QUERY_ENABLED", "EDGE_MANAGER_PROJECTION_ENABLED", "EDGE_MANAGER_EVENT_LEDGER_ENABLED"):
        if env.get(k) != "false":
            stop(f"live OKX Edge {k} is not false")
    if "EDGE_PROJECTION_DATABASE_URL_FILE" not in env or env["EDGE_PROJECTION_DATABASE_URL_FILE"] != DB_URL_DEST:
        stop("live OKX Edge EDGE_PROJECTION_DATABASE_URL_FILE is not the expected /run/secrets path (value not printed)")
    _, _, paper, _ = t3.service_from_inspect(pap_i, pap_e)
    penv = paper.get("environment", {})
    missing = [k for k in REALTIME_KEYS if k not in penv]
    if missing:
        stop(f"live Paper Edge lacks realtime keys {missing}")
    owner = owner_digest()
    rollback = copy.deepcopy(edge)
    new = copy.deepcopy(edge)
    new["image"] = NEW_IMAGE_REF
    ne = new["environment"]
    ne.update({"EDGE_REALTIME_SSE_ENABLED": "true", "EDGE_ANALYTICS_QUERY_ENABLED": "true", "EDGE_REALTIME_AUTHORITY_MODE": "manager_projection",
               "EDGE_REALTIME_ACTIVATION_MANIFEST_FILE": MANIFEST_DEST, "EDGE_MANAGER_PROJECTION_OWNER_DIGEST": owner,
               "EDGE_MANAGER_PROJECTION_POLL_INTERVAL_MS": penv.get("EDGE_MANAGER_PROJECTION_POLL_INTERVAL_MS", "60000"),
               "EDGE_MANAGER_PROJECTION_REBUILD_AUTHORIZED": "false", "EDGE_MANAGER_PROJECTION_ROLLBACK_AUTHORIZED": "false"})
    ne.update({k: penv[k] for k in REALTIME_KEYS})
    new["volumes"] += [bind(DB_URL_SRC, DB_URL_DEST), bind(a["rel"] + "/realtime-manager-activation.json", MANIFEST_DEST)]
    sorted_vols(new)
    # enforce: ONLY image, environment (added/changed keys above) and the two added binds differ from the live state
    for key in set(new) | set(rollback):
        if key in ("image", "environment", "volumes"):
            continue
        if new.get(key) != rollback.get(key):
            stop(f"unexpected difference in {key}")
    if [v for v in new["volumes"] if v["target"] not in (DB_URL_DEST, MANIFEST_DEST)] != rollback["volumes"]:
        stop("existing binds changed")
    out = {"edge.okx-realtime.compose.json": dump(t3.compose_for(project, svc, new, top)),
           "edge.rollback.compose.json": dump(t3.compose_for(project, svc, rollback, top))}
    # worker: Paper worker limits/user/rootfs/network/secrets mount, OKX profile env and release/pin mounts from the live OKX Edge
    wp, ws, worker, wtop = t3.service_from_inspect(work_i, work_e)
    if worker.get("command") != ["manager-projection-run"] or "ports" in worker:
        stop("Paper worker is not a no-port manager-projection-run container")
    worker["container_name"] = WORKER_CONTAINER
    worker["image"] = NEW_IMAGE_REF
    worker.pop("healthcheck", None)
    we = worker["environment"]
    for k in ("EDGE_DELEGATION_AUDIENCE", "EDGE_MANAGER_V2_PROFILE_ID", "EDGE_SOURCE_ORIGIN", "EDGE_SOURCE_GATEWAY_DIGEST", "EDGE_MANAGER_CATALOGUE_RELEASE_FILE",
              "EDGE_MANAGER_CATALOGUE_RELEASE_SHA256", "EDGE_MANAGER_CATALOGUE_CACHE_TTL_MS", "EDGE_MANAGER_SOURCE_DB_PIN_FILE", "EDGE_MANAGER_SOURCE_DB_PIN_SHA256"):
        we[k] = env[k]
    we.update({"EDGE_MANAGER_PROJECTION_ENABLED": "true", "EDGE_MANAGER_V2_READ_ENABLED": "true", "EDGE_MANAGER_PROJECTION_OWNER_DIGEST": owner,
               "EDGE_PROJECTION_DATABASE_URL_FILE": DB_URL_DEST, "EDGE_MANAGER_EVENT_LEDGER_ENABLED": "false", "EDGE_REALTIME_SSE_ENABLED": "false",
               "EDGE_ANALYTICS_QUERY_ENABLED": "false",
               "EDGE_MANAGER_PROJECTION_S1_SOURCE_ID": OKX_S1_SOURCE_ID})
    for m in edge["volumes"]:
        if m["target"] in ("/run/manager-release/catalogue.json", "/run/manager-source-pin/pin.json"):
            worker["volumes"].append(m)
    worker["volumes"].append(bind(DB_URL_SRC, DB_URL_DEST))
    sorted_vols(worker)
    out["worker.okx-projection.compose.json"] = dump(t3.compose_for("portal-execution-edge-okx", "manager-projection-worker-okx", worker, wtop))
    out["worker.rollback.commands.txt"] = (f"docker stop {WORKER_CONTAINER}\ndocker rm {WORKER_CONTAINER}\n").encode()
    out["_manifest"] = dump(manifest(read(a["evidence"]) if a.get("evidence") else None))
    return out


def main(argv):
    a, i = {}, 1
    while i < len(argv):
        a[argv[i][2:]] = argv[i + 1]
        i += 2
    files = render(a)
    out, rel = Path(a["out"]), Path(a["rel"])
    out.mkdir(mode=0o700, parents=True, exist_ok=True)
    table = ""
    for name, data in files.items():
        dest = rel / "realtime-manager-activation.json" if name == "_manifest" else out / name
        write_new(dest, data)
        table += f"{sha(data)}  {dest.name}\n"
    write_new(out / "RENDER.sha256", table.encode())
    print(table, end="")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv))
    except Stop as e:
        print(e, file=sys.stderr)
        sys.exit(2)
