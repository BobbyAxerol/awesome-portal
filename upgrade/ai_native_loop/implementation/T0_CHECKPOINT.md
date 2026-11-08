# T0 checkpoint — AI Native Loop V1.1 Track T (A4 §3.3, §12.1)

Gửi: Bobby · Từ: thanhvuong · 2026-11-05

```text
remote:                primus-origin
branch:                feat/ai-native/anx-00-01-thanhvuong
checkpoint_t0_sha:     404d5f0c76e520650be3e11c61f3342eac63b71a   (ls-remote 2026-11-05, đã push)
approved_base_sha:     7818d5631e0da37563bca5715fd46d40b66ef1de   (= docs/research-loop-plan hiện tại trên primus-origin)
tested_checkout_sha:   74e9957297d046c0155941d04f4549472cc806e0   (closing 4; ba commit sau là docs-only: 64a53939, abb978ab, 404d5f0c)
product_tree_sha:      3c1564c86ed145fe775013cb8d90136b8c0aef8e   (product code head)
test_suite_sha:        df1ee61020758eab424bfc74f6b329620dd4d32a   (hai spec fix closing 4)
```

Đây là **technical receipt** để Bobby tạo worktree/branch provider riêng từ chính SHA này — không phải nghiệm thu cuối, không miễn các việc QA-01…QA-10 còn mở (A4 §12.1).

## Kit tối thiểu có trong T0

| Thành phần | Vị trí |
|---|---|
| Provider Integration Kit (host assertions S03 S09 S12 S13 S14 S15 O2, `basis HOST / ADAPTER_STATEMENT`) | `upgrade/ai_native_loop/implementation/PROVIDER_INTEGRATION_KIT.md` §7 |
| Test adapter server-side, 2 scripted profile (`profile_test_adapter`, `profile_test_adapter_b`), egress consent slot | `AGENT_ACTION_QUALIFICATION.md` §2, `cell/README.md` "Closing flag slots" |
| Conformance smoke (`--json`) | `apps/control-api/test/ai-native-a3h-conformance.spec.ts` |
| Contracts đã sinh | `packages/contracts/generated/portal-api.d.ts`, `packages/contracts/ai-native/**` (snapshot 662 file khớp) |
| Cell runbook | `cell/README.md`, `cell/cell.sh` |
| Receipt closing 4 | host `~/.config/ai-native-cell/receipts/74e9957297d0/` (mode 600); digest trong `REAL_BROWSER_E2E_REPORT.md` |

## Limitations hiện hành tại T0 (sẽ đóng trong Track T)

QA-01 F78 Run Library READY · QA-02 visual baselines chưa regenerate · QA-03 F77 heading 00–06 · QA-04 F63 dock tools 01/05 · QA-05 QF-03-16 sizing · QA-06 lineage 3 DECISION + DX-400 · QA-07 Mode 4/5, native imported profile (cần grant), hai worker fence (sẽ chạy trong cell T) · QA-08 runner closing còn độc bản trên host (`/tmp/cellrun_a3w4.sh`) · QA-09 Draft PR chưa mở · QA-10 scope pack 15 FAIL chưa đóng từng hunk.

## Ranh giới song song (A4 §1, §8)

- Một người viết chính mỗi nhánh; T tiếp tục trên nhánh trên, không nhận commit provider; Bobby không sửa worktree T.
- Cell `ai-native-cell` (compose project, ports, DB test, queue) đang là lượt của T cho closing 5; Bobby cần cell riêng hoặc nhận lượt sau khi T báo cleanup. Image theo digest và dataset read-only có thể dùng chung.
- Không force-push/rebase lịch sử sau T0.
