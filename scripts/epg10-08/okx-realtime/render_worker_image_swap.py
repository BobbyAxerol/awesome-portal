#!/usr/bin/env python3
"""Offline: derive a new worker compose from an earlier rendered one (image, memory limits, restart policy only). DRAFT, NOT RUN on the host.
Optional: --env KEY=VALUE (one extra environment key, e.g. EDGE_MANAGER_PROJECTION_RETENTION_DAYS=7).
Usage: render_worker_image_swap.py --base worker.okx-projection.compose.json --image-id sha256:.. --memory 4294967296 --out DIR   (O_EXCL, 0600; prints sha256)
"""
import hashlib, json, os, sys
a = {sys.argv[i][2:]: sys.argv[i + 1] for i in range(1, len(sys.argv), 2)}
doc = json.load(open(a["base"]))
(name, svc), = doc["services"].items()
before = json.loads(json.dumps(svc))
svc["image"] = "localhost/portal-execution-edge@" + a["image_id"] if "image_id" in a else "localhost/portal-execution-edge@" + a["image-id"]
svc["mem_limit"] = a["memory"]
svc["memswap_limit"] = a["memory"]
svc["restart"] = "unless-stopped"
if "env" in a:
    key, _, value = a["env"].partition("=")
    svc["environment"][key] = value
changed = sorted(k for k in set(svc) | set(before) if svc.get(k) != before.get(k))
assert set(changed) <= {"image", "mem_limit", "memswap_limit", "restart", "environment"}, changed
data = (json.dumps(doc, indent=2, sort_keys=True) + "\n").encode()
os.makedirs(a["out"], mode=0o700, exist_ok=True)
fd = os.open(os.path.join(a["out"], "worker.okx-projection.compose.json"), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
os.write(fd, data); os.close(fd)
print(hashlib.sha256(data).hexdigest(), "worker.okx-projection.compose.json", "changed:", changed)
