"""Offline OKX catalogue seal = the served 71 (gen_t3 okx_t3, seal 0c43022b) + two publication-only views (execution_allocations, binding_exposure).
Reuses gen_t3.py unchanged (exec of its source up to FILES) and the T3 tool binary; the views carry mode+venue so the tool's generic MODE_AND_VENUE rule selects them.
View entry shape = the served account_sync_effective view (key PENDING_QUERY_KEY, policy key_proof VIEW_SOURCE_COMPOSITE). Never touches a database or the host.
usage: gen_pub_views.py OUT_DIR TOOL_DIR TOOL_NAME INV_EXEC INV_BIND"""
import json, os, sys, copy
GEN = "/home/bobby/.worktrees/edge-t3-catalogue-20261119/scripts/epg10-08/t3-catalogue/catalogue/gen_t3.py"
OUTD, TDIR, TNAME, INV_EXEC, INV_BIND = sys.argv[1:6]
sys.argv = [GEN, OUTD, TDIR, TNAME, TDIR, TNAME]
src = open(GEN).read().split("FILES = (")[0]
G = {"__file__": GEN, "__name__": "gen_t3"}
exec(compile(src, GEN, "exec"), G)
VIEWS = {"execution_allocations": (INV_EXEC, [("allocation_id", "COLUMN")]), "binding_exposure": (INV_BIND, [("binding_id", "COLUMN"), ("currency", "COLUMN")])}
vcols = {}
for name, (path, _) in VIEWS.items():
    for l in open(path):
        p = l.rstrip("\n").split("|")
        if p[0] == "col" and p[1] == name: vcols.setdefault(name, []).append(dict(ordinal=int(p[2]), name=p[3], data_type=p[4], nullable=p[5] == "true"))
orig_entry = G["entry"]; review = G["g"]["review"]
def view_entry(name):
    out_cols, denied = [], 0
    for c in vcols[name]:
        cl, _ = review(name, c); denied += cl != "RETURNABLE"
        out_cols.append({"classification": cl, "data_type": c["data_type"], "name": c["name"], "nullable": c["nullable"], "ordinal": c["ordinal"]})
    rel = {"columns": out_cols, "key": {"candidates": [], "selected": {"columns": [], "name": None, "status": "PENDING_QUERY_KEY"}}, "kind": "VIEW", "owner": "bobby",
           "privileges": {"delete": False, "insert": False, "references": False, "select": True, "trigger": False, "truncate": False, "update": False},
           "profile_classification": "RELATION_PROFILE_MARKERS_PRESENT", "profile_columns": ["mode", "venue"], "query_status": "PENDING_TS_OC_03D", "relation": name, "schema": "public",
           "secret_cell_excluded_column_count": denied, "source_binding": "DISABLED"}
    pol = {"index_origin": "ADDITIVE_MIGRATION", "key_proof": "VIEW_SOURCE_COMPOSITE", "key_terms": [{"column": c, "kind": k} for c, k in VIEWS[name][1]],
           "profile_columns": ["mode", "venue"], "relation": name, "schema": "public"}
    return rel, pol
G["entry"] = lambda n, meta, scope: view_entry(n) if n in VIEWS else orig_entry(n, meta, scope)
T1, FIVE, T3_VENUE, T3_SHARED = G["T1"], G["FIVE"], G["T3_VENUE"], G["T3_SHARED"]
cat, pol = G["assemble"](T1 + T3_VENUE + list(VIEWS), FIVE + T3_SHARED)
out, err = G["tool"]("new", {"catalogue": cat, "policy": pol, "s1_m0": True})
if out is None: print("PREPARE REFUSED", err[:600]); sys.exit(2)
cand = json.loads(out)
inv = "".join(f'{r["schema"]}.{r["relation"]}|' + ",".join(c["name"] for c in r["columns"]) + "\n" for r in cand["catalogue"]["relations"])
out2, err2 = G["tool"]("new", {"refresh_m0": {"candidate": cand, "additions": [], "live_column_inventory": inv, "profile_id": "PAPER_OKX_SWAP", "venue": "OKX"}})
if out2 is None: print("REFRESH REFUSED", err2[:600]); sys.exit(3)
c = json.loads(out2); canon, release, sha = G["canon"], G["release"], G["sha"]
files = {"relation-catalogue.json": canon(c["catalogue"]), "serving-policy.json": canon(c["policy"]), "profile-selection.json": canon(c["profile_descriptor"]),
         "manager-catalogue-release.json": canon(release(c)), "catalogue-candidate.json": out2}
os.makedirs(OUTD, exist_ok=True); row = {}
for n, b in files.items(): open(f"{OUTD}/{n}", "wb").write(b); row[n] = sha(b)
s = c["catalogue"]["summary"]
row.update(seal=c["catalogue"]["catalogue_sha256"], relations=s["relation_count"], returnable=s["returnable_column_count"], denied=s["secret_cell_excluded_column_count"],
           profile_sha256=c["profile_sha256"], status=c.get("status"), view_scopes={x["relation"]: x["scope"] for x in c["selected_scopes"] if x["relation"] in VIEWS},
           view_denied={n: next(r for r in c["catalogue"]["relations"] if r["relation"] == n)["secret_cell_excluded_column_count"] for n in VIEWS})
print(json.dumps(row, indent=1, sort_keys=True))
