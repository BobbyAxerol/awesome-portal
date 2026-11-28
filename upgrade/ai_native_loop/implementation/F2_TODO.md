# F2 — fixes queued from F1 review, PD code reading and (pending) PV QA
| # | Item | Source |
|---|---|---|
| F2-01 | Offer `Retry turn` after CANCELLED too (DX-39) | F1 Q2 |
| F2-02 | Range presets disabled until a DATASET ref is bound; reason inline (DX-40) | F1 discrepancy |
| F2-03 | `.an-shell` own font-size/line-height; no `.research-screen` restyle (DX-41) | F1 discrepancy |
| F2-04 | Backend emits `snapshot.invalidated` on context patch, task state change and attempt end (SC-01) | PD |
| F2-05 | Ask/Build mode persisted in the session (`sessions.mode`), restored on reload; `context.update` carries `mode` (SC-02) | PD |
| F2-06 | `navigation.resolve` target keys aligned: backend emits `ai_native_loop`/`ai_native_start`/`ai_native_session` (SC-03) | PD |
| F2-07 | Context component states `STALE` (after `snapshot.invalidated` touching the component) and `DENIED` (ACL refusal on pin) produced by the backend | PD |
| F2-08 | Usage read used by the Context `model` row drill-down (Details) | PD |
| F2-09 | PV findings marked BUG | PV (pending) |
