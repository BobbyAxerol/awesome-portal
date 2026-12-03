# Manager surface census v3 (candidate)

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
