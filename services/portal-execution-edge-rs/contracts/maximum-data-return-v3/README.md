# Maximum data return v3 (E1 subset, metadata only)

`DATABASE_RELATION_CENSUS.csv` has 111 rows: the 109 of `../maximum-data-return-v2` verbatim from the 2026-11-16
PostgreSQL E1 capture, plus 2 rows for the `derived_only` Trading System facade views, which no PostgreSQL capture
contains (`baseline_status` and `estimated_rows_source` say `DERIVED_ONLY_NOT_IN_PG_CAPTURE`).
`COLUMN_SEMANTICS_CATALOG.csv` is the v2 catalogue byte-identical; the views' columns stay in the Trading System
manifests until an E2 pass classifies them. See `E1_CAPTURE_PROVENANCE.json`.
