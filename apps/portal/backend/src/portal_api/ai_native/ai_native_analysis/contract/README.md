Bundled copies of S3-B1's `packages/contracts/ai-native/analysis/job.schema.json`
and `result.schema.json`, used only when the repo copy is not reachable (a worker
image without `packages/`). `apps/portal/backend/tests/ai_native/analysis_worker/test_ai_native_analysis_job.py`
(`test_repo_contract_is_used_and_bundled_copy_matches`)
fails when they drift; re-copy them, never edit them here.
status: PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22)
