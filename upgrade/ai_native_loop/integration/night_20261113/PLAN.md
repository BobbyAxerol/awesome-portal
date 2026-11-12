# ANPI-NIGHT-01 v1 — gói duyệt một lần cho 5 phase

Ngày theo giờ Việt Nam: 2026-11-13. Owner: Bobby.
Trạng thái: **DRAFT_FOR_OWNER_APPROVAL — CHƯA ĐƯỢC TRIỂN KHAI**.
Yêu cầu hiện tại chỉ giao lập gói. Không suy phê duyệt thực thi từ tài liệu này.

## 1. Mục tiêu, baseline và giới hạn của nghiệm thu

Hoàn tất nhận nguồn A5-R2, xử lý nợ UI có phạm vi, kiểm tổ hợp không gọi vendor,
và giao một candidate sạch cùng hồ sơ đủ để Bobby quyết nghiệm thu tiếp.
Không khởi động lại P1–P7 hoặc trả vòng bàn giao sang Thanhvuong.

| Input đang kiểm | Pin |
| --- | --- |
| Worktree duy nhất được ghi | `/home/bobby/portal-ai-native-integration` |
| Nhánh được ghi | `chore/ai-native-integration-20261104` |
| HEAD / A5-R1 đã nhận | `619e0b6ffaa20f816278d1a1fbd996b20c561e7a` |
| MERGE_HEAD / Research được nhận | `7c3d100000e1801a4389d04c8420caeebc6d6f01` |
| Index tree hiện tại | `42fb84087892e633d7e2eeacce0c17f4d441220c` |
| Thanhvuong T5 cần giữ ancestry | `d2e2651aaef901cc1179f31c148cc07723014f16` |
| Scope hiện có | 828 staged files, +88387/-1585, không có unstaged/untracked source |
| Lượt gần nhất | `/tmp/anpi-a5-r2-browser-cwd-XMguwiWu` — STOPPED |

Full frontend trên tree hiện tại:89597 ordinary PASS,5 expected-fail,8 skipped,
0 FAIL; AI Native fixture browser50/50 PASS. Execution browser mới1/17 PASS,
16 FAIL: cùng một thiếu sót fixture availability. Chưa có merge commit.
Các số này là evidence cũ đúng tree, không phải kết quả chạy gói đêm.

Không tự nhận checkpoint mới hơn. Research fast-forward độc lập chỉ được đọc,
kiểm ancestry và ghi audit; không sửa ref/worktree đó hoặc nhập thêm commit.
Nếu integration/index đổi ngoài gói thì dừng trước mutation và đối chiếu owner.

## 2. Một lần duyệt sẽ cấp những gì

Khi Bobby trả lời **“Duyệt ANPI-NIGHT-01 v1”**, toàn bộ N1–N5 và các hunk/file
được nêu dưới đây cùng được duyệt. Không cần hỏi lại để bắt đầu từng phase,
chạy normal hook, commit, kiểm Git/C4 hoặc chuyển sang phase kế tiếp đủ dependency.
Đây cũng là duyệt cụ thể thay interaction Show more bằng cửa sổ 50 hàng ở N3.

- Được đọc guides/code/handoff; sửa đúng allowlist và đúng loại hunk; thêm test;
  sửa private runner/cwd/mount/readback/public Compose env plumbing cần cho gói.
- Được tạo cell test mới, seed dữ liệu TEST có nhãn, migrate/backup/restore và
  fault-test **chỉ trong tài nguyên disposable do gói tạo và kiểm ownership**.
- Được tự khắc phục lỗi trong scope theo §8, rồi kiểm lại và commit bình thường.
- Được cập nhật Unified §15, receipt Bobby và hồ sơ gói; giữ nguyên journal cũ.
- Được duy trì controller/goal có state thực và theo dõi; không nói chạy nền khi
  không có process. Nếu chưa có goal, chỉ bắt đầu sau approval; không tự tạo goal
  hoặc tự đặt token budget thay Bobby.

**Trần cố định:** thêm native/provider requests=0; thêm canonical QuantBT runs=0;
USD allowance mới=0. Không thừa kế slot/grant P7 cũ. Unit test/DB fixture không
phải canonical compute; không chạy suite tự admit run dưới tên smoke/no-compute.

**Không được làm:** push/PR/send receipt ra ngoài; merge/promote Research/dev/main;
deploy/production enable; dùng subscription/proxy; đọc/in key thật; mở vendor egress;
đổi RBAC/Origin/CSRF/egress/pricing/grant semantics; sửa kernel/engine/profiles;
sửa/renumber migration đã có hoặc giả ledger; reset/truncate DB chung; sửa hook,
baseline PNG, checker/scope guard/expected hash để ép xanh; prune tài nguyên chung.

## 3. Hồ sơ và ownership chung cho cả gói

Tất cả đường dẫn source trong §4–7 là tương đối với worktree đã pin ở §1.
Một writer/file; kiểm status/staged list trước mỗi thay đổi và commit. Không
git-add rộng, stash/reset hoặc lấy WIP session khác. Giữ mọi author/commit cũ.
Commit mới: author VÀ committer `BobbyAxerol <vugioan11022002@gmail.com>`.

Sau approval, được đưa bản duyệt này vào
`upgrade/ai_native_loop/integration/night_20261113/PLAN.md`; thêm đúng những hồ sơ:

- `APPROVAL.json`: ref phê duyệt thật, pins, caps; không tự ghi approved trước reply.
- `N1_SOURCE_CLOSEOUT.md`, `N2_DB_COMPATIBILITY.md`, `N3_UI_SCALE.md`,
  `N4_PROVIDER_OFFLINE.md`, `N5_FINAL_HANDOFF.md`.
- `EVIDENCE_INDEX.json`, `DEBT_REGISTER.json`, `ROLLBACK.md`: metadata/ref/digest
  và disposition, không raw log/secret/screenshot/database/generated test report.
- `isolated_cell.py`, `test_isolated_cell.py`: runner/guard test mới chỉ cho cell
  disposable; không monkey-patch app hay đổi semantics của hook/domain.

Được cập nhật `upgrade/UNIFIED_IMPLEMENTATION_PLAN.md` ở board §15.6,
A5-R2 §15.29 và một mục additive `ANPI-NIGHT-01` mới trong §15; không sửa lịch sử
Research/Execution hoặc chép trạng thái của campaign khác. Được append vào
`upgrade/ai_native_loop/integration/BOBBY_A5_R2_RESEARCH_CONVERGENCE_2026-11-12.md`.
Không sửa dossier gốc `implementation/phase-reports/A4_INTEGRATED_ACCEPTANCE/**`.

Mỗi phase thay đổi source phải kiểm/commit coherent slice và tracking ngay,
không gộp năm phase thành một commit mơ hồ. Không sửa staging khi hook chạy.
Mỗi tested tree, commit landing và docs-successor có identity riêng; không dựng
manifest tự chứa SHA của chính commit tạo ra nó. Raw evidence giữ private.

## 4. N1 — đóng A5-R2 source convergence

### Hunk được duyệt

1. `apps/portal/frontend/e2e/fixtures.ts`: thêm exact GET availability handler,
   body AVAILABLE/null theo contract hiện có; `cache-control: private, no-cache`,
   không ETag. Chỉ synthetic lane, không cấp quyền hoặc bật production flag.
   Giữ501 catch-all; method/path chưa được hỗ trợ và override đăng ký sau giữ
   nguyên nghĩa. Không bỏ console assertion để nuốt request thiếu fixture.
2. Mới `apps/portal/frontend/src/fixtureBff/portalAvailability.test.ts`: kiểm
   actual shared handler, body/header, GET-only, unknown/mutation501 và OFF override.
3. Chỉ tracking chung ở §3. Inventory/Admin repair đã duyệt trước giữ nguyên.

### Gate và điểm đóng

- Fixture regression + `src/fixtureBff/shell.test.ts`, source preservation,
  strict tsc, build production/V2, **fresh unfiltered full frontend**.
  Shared fixture được unit import nên không bê PASS cũ sang tree mới.
- Enumerate và chạy lại AI Native50-case và Execution17-case hiện hữu; tests mới
  ghi denominator riêng. Không flaky/skip/retry che failure.
- Worker affected tests, normal merge hook/commit, immutable visual comparisons
  (hiện131 cases; xác minh list thực), exact parents/tree/ancestry/identity,
  clean index/worktree và independent C4.
- Đóng bằng landed merge C_N1 và terminal source closeout. Không gọi source
  received hoặc mở dependent phase nếu merge/Git/C4 chưa đạt.

Tham chiếu request chi tiết đã đọc:
`/tmp/anpi-a5-r2-browser-cwd-XMguwiWu/AVAILABILITY_FIXTURE_SCOPE_REQUEST.md`.
Gói này, khi duyệt, thay phần “phải xin lại từng lần” bằng repair policy §8.

## 5. N2 — DB compatibility / restore qualification trong cell riêng

### Được làm

- Dùng runner mới §3, cell mới/no public ports, explicit TEST_DATABASE_URL;
  không để `lanes.sh` fallback vào127.0.0.1:55432 hoặc tên container cell cũ.
- Fresh migration trên schema hiện hành; chạy unchanged catalogue PG suite
  `apps/control-api/test/research-run-library-alpha-catalogue.pg.spec.ts` và
  affected AI Native DB/worker tests với URL cô lập được verify trước admission.
- Historical upgrade: chỉ dùng backup test đã được Bobby cho sử dụng có digest,
  hoặc tạo schema lịch sử thật bằng migration của checkpoint Git xác minh được.
  Ghi cách dựng rõ ràng; không chèn `pgmigrations` để giả một lịch sử thật.
- Reproduce R-09 nếu lịch sử013-before012_z thực sự có; giữ raw failure và
  missing/order/schema facts. Fresh PASS không đóng historical upgrade.
- Full-guard restore bổ sung: dump/restore dependencies/functions/roles/triggers
  của cell TEST; so counts/content/facts/constraints và kiểm unauthorized write
  vẫn bị từ chối. Không lấy BR-110 bỏ public TRIGGER làm full-authority DR proof.
- Mới `apps/control-api/test/anpi-night-restore-authority.pg.spec.ts` và
  `apps/control-api/test/anpi-night-migration-history.pg.spec.ts` cho các probes.
  Không đổi runtime/migration/BR-110 gốc hoặc gọi production backup.

### Điểm đóng và blocker hợp lệ

Đủ commands, actual PG ledger, data lineage, restore comparisons, authority
negative checks và C4; code/test có thay đổi phải normal hook/commit sạch.
Chỉ claim historical compatibility nếu actual upgrade PASS. Nếu chỉ reproduce
R-09 hoặc thiếu historical backup, ghi `REPRODUCED / HISTORICAL_GATE_OPEN`, không
PASS/owner-waived; chuẩn bị exact forward-fix/data request, không tự sửa schema.
N3/N4 được tiếp tục độc lập sau N1; N5 phải mang blocker này vào kết luận.

## 6. N3 — source picker có DOM bound và kiểm UX năm viewport

### Quyết định UX xin duyệt trong gói

`RegisteredVersionList` hiện tăng limit tới toàn bộ loaded rows sau Next page.
Thay Show more cộng dồn bằng cửa sổ **tối đa50 registered row nodes** với
Previous/Next trong rows đã load; fetch server page chỉ theo click rõ ràng.
Không thêm thư viện; không auto-walk tất cả cursor; không đổi server order,
selection authority, cursor semantics hoặc nói local filter là global search.
Count phân biệt range shown / matching loaded / loaded / published total /
remaining server pages. Version thứ201 và xa hơn vẫn phải truy cập được.

### Exact allowlist / loại hunk

- `apps/portal/frontend/src/features/ai-native/screens/RegisteredVersionList.tsx`:
  window controls, truthful counts, keyboard/focus và explicit loading/refusal.
- `apps/portal/frontend/src/features/ai-native/state/drafts.ts`: **chỉ**
  `useRegisteredPages`/`mergeRegisteredPages`; obsolete-request fencing/reset theo
  first-page identity/alpha scope, không sửa query/mutation hooks khác.
- `apps/portal/frontend/src/features/ai-native/screens/StartResearch.tsx` và
  `apps/portal/frontend/src/features/ai-native/screens/WritePathA.tsx`: chỉ props/selection wiring
  cần cho list; giữ cold-entry gates, Apply/Check/Send và permission semantics.
- `apps/portal/frontend/src/features/ai-native/aiNative.css`: chỉ `.an-registered-*`
  và, nếu chứng minh regression, `.an-dataset-*`/`.an-symbol*`; không shared tokens.
- `apps/portal/frontend/src/features/ai-native/screens/ChooseDataCard.tsx`:
  mặc định verify-only vì T5 đã sửa; chỉ bố cục/readability nếu current browser
  chứng minh lỗi, không đổi dataset/admission/selection semantics.
- `apps/portal/frontend/src/features/ai-native/__tests__/a4Ui02SourcePicker.test.tsx`;
  `apps/portal/frontend/e2e/ai-native/anpi-p7-ui-02-source-picker.spec.ts`;
  `apps/portal/frontend/e2e/ai-native/anpi-a4-ui-01-choose-data.spec.ts`;
  mới `apps/portal/frontend/src/features/ai-native/__tests__/nightRegisteredPages.test.tsx`.
  Được thay assertion Show more/400 mounted để kiểm UX mới đã duyệt, không xóa
  pagination/accessibility/zero-write/cursor/cross-scope guards.

### Gate

Đọc spec + HiFi01/02, source contract và handoff trước hunk. Matrix
HiFi→component→DTO/action→assertion; browser widths390/660/1280/1440/1680.
201 boundary,500 và5000 labelled stress; no page overflow; registered DOM<=50
qua nhiều lần chuyển trang/filter, selected item vẫn đúng, no duplicate fetch,
late scope answer bị bỏ, cursor rejection/partial/unknown total hiện thật.
Keyboard/focus/axe/console/zero unintended writes; ảnh private before/after,
manual inspection và strict tsc/build + affected/full frontend theo impact.
Không chỉ chụp một ảnh rồi claim HiFi complete. Normal hook/commit và C4.
N2 không chặn fixture UI; real-API acceptance của UI thuộc N5.

## 7. N4 — provider matrix ngoại tuyến; N5 — candidate và handoff cuối

### N4: Anthropic / OpenAI / DeepSeek, không vendor egress

- Chạy provider-shaped transcript qua bridge thật với fetch mock/network deny,
  chỉ synthetic credentials; không đọc `.env.ai-native-provider.local` hay key thật.
- Native framing/terminal mapping, partial usage/null-vs-zero, cancellation,
  EOF/timeout/auth/quota, reservation/dedup, schema guidance/citation, scoped
  selection/OFF/consent/revocation và unsupported continuation phải giữ fail-closed.
- Anthropic historical native Q3 là evidence đúng candidate cũ. OpenAI/DeepSeek
  hiện **text-only**; không thêm tool calling/interaction/proposal/full loop hoặc
  gắn nhãn native-qualified chỉ vì scripted tests xanh. Subscription/proxy OFF.
- Được thêm đúng `apps/control-api/test/anpi-night-provider-offline.spec.ts`
  và `apps/control-api/test/anpi-night-provider-offline.db.spec.ts`; chạy lại
  existing `anpi-p1`…`anpi-p7`, provider/materializer/capability/recovery tests
  liên quan theo actual input graph, không sửa assertion gốc để làm xanh.
- Nếu tìm được lỗi, chỉ được sửa existing serialization/framing/usage mapping
  trong `apps/control-api/src/ai-native/bridge/provider/wire.ts` và `sse.ts`,
  giữ published contract/allowed capabilities/endpoint/precision/unknown semantics.
  Không sửa adapter authorization, connections/grants/pricing/journal/domain/tools.
  Lỗi ngoài hai file này thành consolidated request; tiếp tục test độc lập.
- Đóng bằng offline matrix + actual tests/normal hook/commit/C4 nếu có source.
  Nếu sửa provider input được native test cũ tiêu thụ, **không** reuse native
  qualification cho candidate mới; ghi `NATIVE_REQUALIFICATION_REQUIRED`.

### N5: kiểm candidate hiện hành, không gom “tất cả PASS” từ nhiều SHA

- Pin descendant C_FINAL của C_N1 chứa các phase thực hiện. Kiểm actual ancestry,
  author/committer, tracked source, full numstat và clean Git; không nhận thêm T/R.
- Run/reuse evidence bằng input hashes/impact table; fresh build/type/full frontend
  khi affected. Normal hook luôn chạy nguyên bản, không thay bằng cached receipt.
- Current-bundle real Nest/FastAPI/PG read-only browser trên cell riêng, dữ liệu
  TEST/restored P5 đã được cấp; no provider/no run dispatch. Kiểm version/source
  identity, deep link/Back/reload, scoped reads, deny/OFF states và picker 5 widths.
- `apps/portal/frontend/e2e/ai-native/real/night-readonly-acceptance.real-spec.ts`
  là file mới được phép cho read-only browser; guard cấm business mutation,
  canonical run/provider dispatch, external host hoặc unspecified workspace.
- Immutable visual131 hiện tại và browser enumerated denominator đúng candidate;
  không update expected PNG. Lệch cần owner design/baseline disposition thì ghi mở.
- N5 chỉ viết shared docs §3; không tự vá runtime ngoài allowlist N1/N3/N4.
- Receipt cuối reconcile original24 residuals + A5 register36 rows + findings mới,
  dedupe ID/provenance; giữ riêng producer-reported, independently verified,
  REUSED, FAIL, NOT_RUN/BLOCKED, OWNER_ACCEPTED_DEBT. Không sửa dossier cũ.
- Read-only readiness của AR-1/AR-2, custody/legacy và provider khác: ghi exact
  missing profile/contract/data/credential/egress/budget ref. Không tự mở profiles,
  tạo fake legacy rows, claim sizing consistency hoặc chạy QuantBT.
- Handoff cho Bobby, draft receipt để gửi Thanhvuong nếu Bobby muốn; không gửi,
  push hoặc promote. Kết luận source accepted != all-product/release accepted.
- Commit tracking bình thường, verify clean successor và phase-wide C4 cuối.

## 8. Tự sửa, tự chuyển, dừng đúng chỗ

1. Mỗi phase có initial run và tối đa **2 vòng remediation**. Mỗi vòng phải có
   repro/root-cause, diff thuộc allowlist, regression và input-bound retake.
   Không lặp cùng test/tree không đổi để tìm PASS. Không sửa timeout/retry/skip,
   expected status/hash hoặc checker trừ assertion UX được duyệt cụ thể ở N3.
2. Lỗi runner/cwd/mount/Compose public-env plumbing được tự sửa trong private
   harness; redaction giữ nguyên, không preserve secret env hoặc đổi source hook.
   Cũng tính vào tối đa2 remediation/phase; receipts STOPPED cũ bất biến.
3. Sau PASS + commit/Git/C4 của phase prerequisite thì tự mở phase dependent.
   Không xin lại phase/commit/budget=0 đã duyệt. N2 expected historical blocker
   hoặc N4 unsupported capability không ngăn N3/N4 độc lập; ghi reason và dependency.
4. **Hard stop toàn chuỗi:** candidate/index không còn đúng ownership, source
   branch bị ghi, mất contributor code/history, secret/egress ngoài scope,
   shared DB/production mutation, authority bypass, C4 không teardown được,
   root free<20%, hoặc thiếu process/resource isolation. Không tự tăng quyền.
5. Hết2 vòng hoặc cần path/UX/contract/authority/budget ngoài gói: giữ failing
   gate, tạo một request cụ thể; dừng dependent work, làm phần độc lập đã duyệt.
   Không spin/retry vô hạn hoặc gọi phase/product COMPLETE khi required gate mở.
6. `primus-build` busy/exit75: chờ slot hợp lệ, không chạy ngoài launcher; ghi
   QUEUED, không báo đang test. Không chiếm sole slot khi chờ sự kiện ngoài.

## 9. Resource, receipts và điều kiện kết thúc goal

Tất cả heavy build/test đi qua `/usr/local/bin/primus-build --wait -- ...` bằng
Bobby, không sudo-prefix. Aggregate3CPU/high6GiB/max8GiB; Docker children cùng
slice. Không nhân envelope bằng subagent/jobs. Node/Playwright/dependencies pin
theo lock/images hiện có; không host npm hoặc cài thêm dependency không có scope.
Có thể đọc/audit song song; mọi mutation shared file và heavy gate tuần tự.

Cell dùng project/network/container/volume unique names + owner label và explicit
test-only URL. Trước DB write/fault/teardown kiểm target allowlist/ownership;
không dùng tên `ai-native-cell-*` hardcoded hoặc copy state/key môi trường khác.
Teardown chỉ tài nguyên gói tạo; readback exact absence, capacity,3 runner states,
envelope trước/sau. Không reset/phá cell đang được session khác dùng.

Mỗi phase có command/exits/denominator/fail/skip/provenance/hash/numstat và7-field
report. Screenshot/raw logs/dumps private, sanitized; không secret trong prompt,
Git hay receipt. Không xóa evidence cũ; retention review sau nghiệm thu thuộc Bobby.

Mục tiêu thời gian: làm liên tục theo dependency, không cam kết xong trong một
đêm lịch. Full frontend gần28 phút; normal hook và resource queue có thể dài hơn.
Một goal không bỏ giới hạn budget/quyền hoặc biến elapsed time thành PASS.

Kết thúc bằng bảng5 phase thật, landed commits và điều kiện còn mở. Gói hoàn tất
phần xử lý trong scope khi mỗi phần có PASS hoặc disposition/blocker thật theo
policy trên; **full acceptance vẫn mở nếu historical/native/profile/custody/legacy
required gates thiếu**. Goal không đánh COMPLETE nếu objective còn đòi các gate đó.

## 10. Quyết định cần Bobby trả lời

Khuyến nghị duyệt **toàn bộ ANPI-NIGHT-01 v1**, gồm5 phase, UX cửa sổ50 hàng,
exact allowlists, tối đa2 remediation/phase, automatic transition hợp lệ,
disposable-only DB checks và caps native0/compute0/USD0; không cần duyệt lẻ lại.
Sau reply thật, ghi approval binding/digest rồi mới thực thi N1.

Muốn native OpenAI/DeepSeek, chạy AR-1/AR-2 hoặc promotion: cần packet riêng có
exact model/profile/candidate/data/egress/connection và trần tiền/run; không nằm
trong cụm từ “auto duyệt phạm vi” của gói này.
