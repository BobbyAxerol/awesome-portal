Bundled preview job schema `ai_native.preview_job.v1`: a byte copy of the published
`packages/contracts/ai-native/preview/job.schema.json` (owner S4-B2, re-copied 2026-10-23).
Source order at run time: `$AI_NATIVE_PREVIEW_CONTRACT_DIR` → the repo copy →
this bundled copy. `apps/portal/backend/tests/ai_native/preview_worker/test_ai_native_preview_run.py`
(`ContractCopies`) fails when the repo copy exists and differs; then re-copy it,
never edit it here. The result schema is the S3 `ai_native.analysis_result.v1`
(`packages/contracts/ai-native/analysis/result.schema.json`, else the S3 bundled copy).
status: PROPOSED · BASELINE_RECEIVED 7818d563 (S4-C1, 2026-10-23)
