import collections, json, sys
m = json.load(open(sys.argv[1]))
rows = [f for g in m["groups"] for f in g["fields"]]
paths = [f for f in rows if not f.get("placeholder")]
api = [f for f in paths if f.get("operation_kind") != "artifact_internal"]
art = [f for f in paths if f.get("operation_kind") == "artifact_internal"]
six = {"READY_STRUCTURED", "READY_ARTIFACT_READER", "PUBLISHED_BUT_SEMANTICS_PENDING",
       "NOT_PUBLISHED_IN_SCOPE", "DEPRECATED", "POLICY_EXCLUDED"}
classified = [f for f in paths if f["consumer_state"] in six]
soft = {"STRUCTURAL", "CLOSED_VOCABULARY", "REASON_CODE", "DISPLAY_TEXT [SUY RA]"}
strict_pending = [f for f in api if f["consumer_state"] == "PUBLISHED_BUT_SEMANTICS_PENDING"
                  or (f["consumer_state"] == "READY_STRUCTURED" and f["semantics_basis"] in soft)]
cov = m["component_schema_coverage"]
print("contracts", len(m["contracts"]))
print("component_schemas", sum(c["component_schemas"] for c in cov.values()),
      "reached", sum(c["reached_from_responses"] for c in cov.values()),
      "request_only", sum(len(c["request_body_only"]) for c in cov.values()),
      "parameter_only", sum(len(c["parameter_only"]) for c in cov.values()),
      "unreferenced", sum(len(c["unreferenced"]) for c in cov.values()))
print("schema_paths", len(paths), "api", len(api), "artifact", len(art))
print("classified", len(classified), f"{100 * len(classified) / len(paths):.1f}%")
print("states", dict(collections.Counter(f["consumer_state"] for f in rows)))
print("placeholders", len(rows) - len(paths))
print("strict_rule_pending_api", len(strict_pending))
print("unresolved_items", len(m["unresolved"]))
