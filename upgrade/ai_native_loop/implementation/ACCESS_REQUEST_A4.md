# Access request A4 (một lần, A4 §2.2) — thanhvuong → Bobby, 2026-11-05

Mỗi mục: scope · mục đích · resource envelope · thời gian giữ · cleanup. Code và script cho từng mục đã/đang được chuẩn bị trong Track T; chỉ chạy khi grant tới. Không mục nào cần sudo, rootful Docker, secrets, DNS/firewall hay global ADMIN.

| # | Quyền / tài nguyên | Mục đích (QA) | Envelope | Giữ | Cleanup |
|---|---|---|---|---|---|
| AR-1 | Mở profile **WFO** và **FULL05** trên cell T (`FEATURE_RESEARCH_*` / profile admit cho actor cell-researcher) | QA-07: J07 Modes 4/5 (per-fold causal + search thực thi), imported search ngoài p17 — spec `a3f-full-verification-return` + `a3w2d-experiment-full-verification` đã có nhánh chờ `PROFILE_NOT_OPENED` | 1 run WFO 6 fold + 1 run FULL05 trên dataset đã ghim (hmd 2026-08-14); CPU ≤ 4 core, ≤ 60 phút mỗi run | trong lượt closing 5 của T | profile đóng lại sau closing; run giữ như canonical receipt |
| AR-2 | Admit **native imported profile** (`FEATURE_RESEARCH_IMPORTED_EXECUTION`) trên cell T | QA-07 / QF-05-12: nhánh Hub `core.native_execution` có giá trị thật; nếu không cấp, hàng giữ PASS-với-giới-hạn + capability/refusal receipt | 1 imported alpha built-in (`delta-rsi-polynomial-alpha`), 1 run | cùng lượt | như AR-1 |
| AR-3 | Xác nhận **cgroup delegation / rootless limits** hiện tại của host là final cho đợt này | §7.4: phân biệt hard CPU quota (cần cgroup) với CPU budget + wall-kill (đã đo, PASS); nếu không cấp, ghi limitation, không đổi wording | không tài nguyên thêm | — | — |
| AR-4 | Cho phép **scale `ai-native-worker` = 2 replica** trong compose project của cell T | QA-07 J10: lease/fence takeover thật (replica cũ không ghi lại được) | +1 container, ≤ 1 GB RAM, ≤ 1 core, trong cell T | 1 slot trong closing 5 | `--scale 1` ngay sau spec |
| AR-5 | Job CI **`ai-native-real`** (hoặc reusable workflow) trong `.github/workflows/ci.yml` chạy `cell/closing_run.sh` trên runner `portal-ci` với inputs `candidate_sha / lane / provider_mode / cell_id / integration_target_sha` | QA-08: hệ kiểm nhận lại được từ CI team; `.github/**` là control-plane nên tôi gửi **file đề xuất** (`tmp/ai-native-impl/a4/ci_ai_native_real.proposed.yml` sau gói A4-E), không tự sửa | runner hiện có | — | — |
| AR-6 | Ref đích PR: xác nhận `docs/research-loop-plan` @ `7818d563…` là target review (đã tồn tại trên primus-origin) | QA-09 | — | — | — |

Không yêu cầu: quyền sửa engine/accounting, provider credentials, production, tài khoản khác.
