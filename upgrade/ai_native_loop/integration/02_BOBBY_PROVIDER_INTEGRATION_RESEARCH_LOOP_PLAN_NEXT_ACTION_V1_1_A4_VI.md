# AI Native Loop — Luồng 2: Bobby nhận candidate, nối provider và tích hợp research-loop-plan

**Phiên bản:** V1.1-A4 / Track B  
**Ngày:** 2026-11-04  
**Owner:** Bobby — Quant Manager  
**Nguồn đóng góp:** `primus-origin/feat/ai-native/anx-00-01-thanhvuong`  
**Nhánh integration riêng đề xuất:** `feat/ai-native/provider-integration-bobby`  
**Destination tích hợp đợt này:** `docs/research-loop-plan` — tên theo báo cáo, phải xác minh remote ref trước khi dùng  
**Tài liệu đi cùng:** `01_THANHVUONG_NON_PROVIDER_QA_CI_CLOSEOUT_V1_1_A4_VI.md`

> **Quyết định quy trình:** Bobby không viết provider trên feature branch/worktree thanhvuong và chưa đưa candidate chưa qualify vào nhánh chung. Lấy một full SHA đã push (`T0` hoặc `T_FINAL`), tạo nhánh/worktree riêng, nối provider, nhận bản QA cuối của thanhvuong, ghép target Research hiện hành vào nhánh riêng để kiểm tổ hợp. Chỉ sau đó Bobby mới tích hợp vào `docs/research-loop-plan`. **Không merge, direct push hoặc promote `dev`/`main` trong đợt này.**

## Mục lục

- [0. Điều đã biết và điều chưa xác minh](#b00)
- [1. Phương án khuyến nghị và sơ đồ Git](#b01)
- [2. Bốn mốc nhận và nghiệm thu](#b02)
- [3. Quyền, ownership và phối hợp](#b03)
- [4. Bước B0: nhận checkpoint và xác minh graph](#b04)
- [5. Bước B1: tạo worktree/nhánh riêng](#b05)
- [6. Bước B2: dùng lại CI và dev cell an toàn](#b06)
- [7. Bước B3: nối provider tối thiểu rồi qualify](#b07)
- [8. Bước B4: nhận T_FINAL không mất phần provider](#b08)
- [9. Bước B5: ghép current research-loop-plan trên nhánh riêng](#b09)
- [10. Bước B6: kiểm candidate kết hợp và promotion có kiểm soát](#b10)
- [11. Chính sách tái sử dụng CI và artifacts](#b11)
- [12. Migration, runtime compatibility và rollback](#b12)
- [13. Manifest integration và tiêu chí đóng](#b13)
- [14. Các tình huống thường gặp](#b14)
- [15. Next action ngắn cho Bobby](#b15)
- [16. Nguồn](#b16)

<a id="b00"></a>
## 0. Điều đã biết và điều chưa xác minh

Báo cáo A3 ghi nhánh T có head `404d5f0c76e520650be3e11c61f3342eac63b71a`, approved base `7818d5631e0da37563bca5715fd46d40b66ef1de`, base thuộc `docs/research-loop-plan`; closing/product/test/docs có các mốc khác nhau. Đây là **thông tin từ báo cáo**, không phải current remote graph đã được xác nhận trong tài liệu này. [S1]

A3 báo cáo đã có real QuantBT/browser/worker tests nhưng vẫn có visual baselines, F78, F77, F63, sizing/decision rows, một số profile/replica và scope/CI receipts cần đóng. Review trước khuyến nghị nhận candidate để làm provider song song, không ký nhận non-provider completion từ headline PASS. [S3]

Tài liệu này là **runbook để Bobby thực hiện**. Các lệnh chưa được chạy trên repository, không có merge hoặc quyền production nào được thực hiện bởi việc soạn tài liệu. Full SHAs sử dụng trong thao tác phải lấy từ handoff và Git thật, không tự điền short SHA của report.

Tên `docs/research-loop-plan` không làm nhánh đó chỉ chứa docs; báo cáo mô tả đây là baseline tích hợp Research. Không đổi destination sang `dev` vì prefix tên nhánh có chữ `docs/`. Nếu ref thực đã đổi tên, Bobby ghi exact replacement trong manifest; không đoán alias hoặc tự tạo nhánh mới gần giống.

<a id="b01"></a>
## 1. Phương án khuyến nghị và sơ đồ Git

### 1.1. Chọn hai nhánh tác nghiệp, một đích tích hợp

| Ref | Ai viết | Công việc | Ai được merge vào đây? |
|---|---|---|---|
| `feat/ai-native/anx-00-01-thanhvuong` | Thanhvuong | Đóng non-provider, QA/CI, handoff | Không nhận provider ngược trong đợt closing |
| `feat/ai-native/provider-integration-bobby` | Bobby | Provider, nhận T_FINAL, ghép Research target và qualify | Bobby merge exact commits đã review |
| `docs/research-loop-plan` | Owner nhánh chung | Baseline tích hợp Research | Chỉ Bobby quyết promotion sau candidate kết hợp đạt |
| `dev`, `main` | Ngoài đợt này | Không promotion | Không ai được merge trong kế hoạch A4 |

Tên nhánh Bobby là đề xuất mới, không khẳng định đã tồn tại. Nếu đã có nhánh đúng vai trò, dùng lại sau khi kiểm ancestry/working tree; không reset nó để làm khớp ví dụ.

```text
Approved Research base
        |
        +-- T: ... -- T0 -- QA/CI fixes -- T_FINAL
        |             \                         \
        |              B: provider work -------- M_T -- merge R_PIN -- C
        |                                                        |
        +-- docs/research-loop-plan ... R_PIN                     |
                              ^                                  |
                              +---- Bobby promotion sau kiểm -----+

T0       = checkpoint đầu tiên Bobby nhận, có thể bằng T_FINAL nếu đợi xong.
M_T      = Bobby đã nhận T_FINAL, giữ cả provider lẫn QA fixes.
R_PIN    = exact target Research SHA dùng để qualify tổ hợp.
C        = candidate kết hợp T_FINAL + provider + R_PIN, có CI/evidence riêng.
```

### 1.2. Không cần đợi toàn bộ QA mới bắt đầu bridge

Luồng mặc định: lấy checkpoint `T0` sớm để Bobby làm bridge song song; chỉ **promotion** mới đợi `T_FINAL` và qualification của tổ hợp. Nếu Bobby muốn đợi thanhvuong bàn giao cuối rồi mới bắt đầu, đặt `T0 = T_FINAL`; quy trình còn lại giống nhau, bỏ bước nhận delta.

Không có lợi ích đáng kể từ việc hai người cùng commit trực tiếp trên T: closing đang test một SHA có thể bị trộn provider đang viết dở, và ownership/context dễ lẫn. Git worktree cho phép các working trees tách biệt để làm việc với các nhánh khác nhau. [W1]

### 1.3. Không đưa code non-provider vào nhánh chung trước chỉ để làm provider

Không đi theo đường `T → docs/research-loop-plan → viết provider ngay trên nhánh chung`. Dùng nhánh Bobby làm nơi tập hợp và giải conflict trước; nhánh chung chỉ nhận một candidate đã kiểm.

Cũng không checkout T rồi `git pull` vô điều kiện mỗi lần thanhvuong push. Fetch + chọn exact SHA + review delta rồi nhận là bước kiểm soát, không phải thủ tục thừa.

<a id="b02"></a>
## 2. Bốn mốc nhận và nghiệm thu

| Mốc | Được làm | Chưa được kết luận |
|---|---|---|
| **B-RECEIVE**: nhận T0 | Đọc, build, chạy smoke, viết provider trong nhánh riêng | Thanhvuong hết việc; scope PASS; cho merge |
| **T-CLOSE**: nhận T_FINAL | Chấp nhận phần non-provider đã có evidence; reuse QA/CI/artifacts | Provider/live-model đã qualify |
| **B-QUALIFY**: candidate C đạt | Xác nhận tổ hợp native provider + AI Native + QuantBT + Research target | Production đã enable hoặc `dev/main` được promotion |
| **R-PROMOTE**: Bobby tích hợp vào research-loop-plan | Nhánh chung nhận candidate đã kiểm, smoke sau tích hợp | Tự động merge dev/main hoặc deploy production |

Nhận một checkpoint để làm việc khác với ký nhận trạng thái `DOMAIN_READY_PROVIDER_PENDING`. Nếu còn residual do thanhvuong phải đóng, giữ trạng thái phù hợp; không ngăn Bobby làm bridge trong nhánh riêng.

Bobby có quyền tự nhận một residual để sửa nhanh hơn, nhưng phải ghi transfer ID, owner, risk/tests và commit đóng. Không tự biến thiếu feature/test thành `NATIVE_PROVIDER_EXCLUDED`.

<a id="b03"></a>
## 3. Quyền, ownership và phối hợp

### 3.1. Trách nhiệm của Bobby

- Provision native provider connection, credentials và egress policy đúng scope.
- Triển khai native request/roles/tool serialization, streaming, continuation, stop/revoke/retry semantics, capability và usage/cache/pricing mapping.
- Chốt những quyền hạ tầng thật còn thiếu cho test: profile, resource envelope, replica, cgroup/access staging và evidence access.
- Review exact scope/tooling/migration hunks chưa có approval; không xin lại AP-01…04 đã chốt.
- Giải conflict và kiểm target Research đang thay đổi; quyết định promotion nhánh chung.

### 3.2. Trách nhiệm thanhvuong không mất khi Bobby nhận code

UI/domain/RAG/instructions/context/tools, consumer compatibility và QA của phần đó tiếp tục thuộc thanhvuong. Provider chỉ mở điều kiện kiểm thật; không biến mọi lỗi chất lượng/model-output handling thành Bobby phải tự viết lại application.

Trong live tests: lỗi provider serialization do Bobby; retrieval lấy sai run/lane do thanhvuong; prompt/skill gây hiểu sai contract hoặc loop nghiệp vụ xử lý sai tool result do thanhvuong; engine economic semantics là quyết định riêng, không sửa lén.

### 3.3. Thống nhất những vùng dễ đụng nhau

Ghi exact adapter registration hunk, provider port/schema version, usage/capability mapping, migrations và workflow files có thể cùng thay. Contract đang `proposed` phải được chốt hoặc version rõ trước khi Bobby phụ thuộc; không yêu cầu thanhvuong ngừng toàn bộ QA.

Không để hai người dùng trùng migration ID. Namespace/schema mới chỉ thêm khi cần; migrations immutable đã chạy không sửa tại chỗ. Một migration chỉ ở test cell vẫn phải truy vết nơi đã áp và xử lý theo repository rule.

<a id="b04"></a>
## 4. Bước B0: nhận checkpoint và xác minh graph

### 4.1. Đầu vào tối thiểu

| Tài sản | Nội dung cần có |
|---|---|
| Checkpoint receipt | Full `T0`, approved base, remote/ref, status và limitations |
| Provider kit | Port/registration point, contract version, fixtures, tools/interaction callback, usage/capabilities, smoke entry |
| CI inventory | Workflow/scripts/tests, runtime pins, non-provider lane commands và artifact refs |
| Cell manifest | Services/ports, flags, test roles, dataset, images, DB/migrations và quotas |
| Scope/migration record | Những hunk đã có quyền, pending exact approvals và những migration cần so với target |

Checkpoint receipt có thể chưa phải final QA pack. Không bắt toàn bộ residual đóng mới cho Bobby xem code. Tuy nhiên không lấy một working tree chưa commit hoặc tự copy source từ máy thanhvuong.

### 4.2. Kiểm trên clone thuộc Bobby

Nếu hai người dùng cùng server nhưng khác Unix account, Bobby dùng clone của mình có remote `primus-origin` hoặc một shared bare mirror được cấp quyền rõ. Không chạy Git với `sudo` trong clone thanhvuong hoặc sửa quyền `.git` của họ để tiện dùng worktree.

Fetch cập nhật objects/refs của clone, không phải merge vào working branch. Kiểm ancestry bằng `merge-base --is-ancestor`; phải phân biệt contributor delta với các commits baseline đã có trước. [W2][W3]

**Không sử dụng lại con số “906 commits ahead of dev” như hiện trạng.** Đây chỉ là dữ kiện S12 lịch sử, minh họa vì sao không dùng `dev` làm base diff tùy tiện. [S4]

<a id="b05"></a>
## 5. Bước B1: tạo worktree/nhánh riêng

### 5.1. Script mẫu an toàn: fetch, kiểm và tạo worktree

Chạy bằng Bash trên clone đúng repo của Bobby. Điền ba biến required từ giao nhận thật; `T_SHA` có thể là checkpoint sớm hoặc final. Script **không push, không merge, không thay dev/main hoặc working tree hiện tại**; nó tạo một nhánh/worktree mới. Phải review script theo policy repo trước khi chạy.

```bash
#!/usr/bin/env bash
set -euo pipefail

: "${T_SHA:?Set exact full checkpoint/final SHA received from thanhvuong}"
: "${APPROVED_BASE_SHA:?Set full approved base from the Start Receipt}"
: "${BOBBY_WORKTREE:?Set a new absolute path allocated to Bobby}"

REMOTE='primus-origin'
T_BRANCH='feat/ai-native/anx-00-01-thanhvuong'
R_BRANCH='docs/research-loop-plan'  # verify this is the actual agreed remote ref
B_BRANCH='feat/ai-native/provider-integration-bobby'

fail() { printf 'STOP: %s\n' "$*" >&2; exit 1; }
for sha in "$T_SHA" "$APPROVED_BASE_SHA"; do
  [[ "$sha" =~ ^[0-9a-fA-F]{40}$ ]] || fail 'Full 40-hex SHA required for this repo.'
done
[[ "$BOBBY_WORKTREE" = /* ]] || fail 'Use an absolute worktree path.'
[[ ! -e "$BOBBY_WORKTREE" ]] || fail 'Destination exists; do not overwrite it.'
git rev-parse --show-toplevel >/dev/null
git remote get-url "$REMOTE" >/dev/null
git check-ref-format --branch "$B_BRANCH" >/dev/null
if git show-ref --verify --quiet "refs/heads/$B_BRANCH"; then
  fail 'Bobby branch already exists. Inspect/reuse it, do not reset it.'
fi

# Capture each FETCH_HEAD before the next fetch overwrites it.
git fetch --no-tags "$REMOTE" "refs/heads/$T_BRANCH"
T_REMOTE_SHA="$(git rev-parse --verify 'FETCH_HEAD^{commit}')"
git cat-file -e "${T_SHA}^{commit}"
git cat-file -e "${APPROVED_BASE_SHA}^{commit}"
git merge-base --is-ancestor "$T_SHA" "$T_REMOTE_SHA" \
  || fail 'Checkpoint not in fetched T history; verify remote or rewritten history.'
git merge-base --is-ancestor "$APPROVED_BASE_SHA" "$T_SHA" \
  || fail 'Checkpoint does not descend from approved base.'

git fetch --no-tags "$REMOTE" "refs/heads/$R_BRANCH"
R_OBSERVED_SHA="$(git rev-parse --verify 'FETCH_HEAD^{commit}')"
COMMON="$(git merge-base "$T_SHA" "$R_OBSERVED_SHA")" \
  || fail 'No common ancestor; do not use unrelated-histories.'

printf 'T remote: %s\nT selected: %s\nR observed: %s\nCommon: %s\n' \
  "$T_REMOTE_SHA" "$T_SHA" "$R_OBSERVED_SHA" "$COMMON"
git log --oneline --no-decorate "$APPROVED_BASE_SHA..$T_SHA"
git diff --stat "$APPROVED_BASE_SHA...$T_SHA"

git worktree add -b "$B_BRANCH" "$BOBBY_WORKTREE" "$T_SHA"
printf 'Created %s at %s\nNo branch was pushed or merged.\n' \
  "$BOBBY_WORKTREE" "$T_SHA"
```

Dùng separate clone tương đương nếu shared objects/worktree không phù hợp quyền host. Không tự `git worktree add -B` để reset branch tồn tại. Nếu clone shallow chưa có approved base, fetch lịch sử cần thiết theo quyền rồi kiểm lại; không bỏ ancestry check.

### 5.2. Sau khi tạo

Trong worktree Bobby: kiểm branch, `git status`, candidate SHA và kit; ghi `B_INTEGRATION_START` gồm T0/R_observed/common ancestor. Giữ record ngoài repo hoặc commit vào namespace docs được phép. Không commit secret/config thực.

Mọi build mới đặt artifact prefix của Bobby. Không dùng chung output directory với lượt CI thanhvuong đang chạy. Có thể đọc/review đúng image T đã qualify trước khi build B; phải giữ provenance hai loại image riêng.

<a id="b06"></a>
## 6. Bước B2: dùng lại CI và dev cell an toàn

### 6.1. “Lấy CI về” là ba nhóm, không chỉ checkout code

| Nhóm | Bobby nhận | Cách sử dụng |
|---|---|---|
| Automation | Workflow/scripts/specs, fixtures và lockfiles ở exact SHA | Chạy lại với candidate B/C và lane phù hợp |
| Build/data | Image/bundle digests, dataset snapshot manifest | Reuse đúng artifact đã kiểm; build lại phần code/config ảnh hưởng |
| Evidence | Closing manifest, reports, redacted traces/screenshots, failure index | Dùng làm baseline review; không đổi metadata thành một SHA mới |

GitHub artifacts tồn tại ngoài Git và khác dependency cache. Download theo run có quyền và trước retention expiry; dùng source/artifact manifest để nối về candidate. Nếu evidence ở cùng server, dùng restricted access tương đương thay download. [W5][W6]

Không tải nguyên raw trace chứa credentials vào workspace công khai hoặc CI artifacts. Cần bản sanitized và access path riêng cho raw. Không lưu provider secrets trong test reports, screenshot, command echo hay exception text.

### 6.2. Cùng host không có nghĩa dùng cùng cell đang mutable

Có hai cách vận hành hợp lệ; ưu tiên phù hợp resource hiện có:

- **Cell tách biệt:** worktree B, compose project/ports/DB/queue/staging/artifact prefix riêng; chia sẻ read-only dataset/images theo digest.
- **Một cell dùng nối tiếp:** giữ allocation/lease, kết thúc T closing và lưu receipts trước khi B rebuild/reseed. Không chạy migration/restart đè lên lượt test người kia.

Không bắt dựng hai hạ tầng lớn. Chỉ cần không có hai người cùng thay mutable state của cùng lượt nghiệm thu. Tổng quota của host được chia, không nhân đôi vì có hai luồng.

### 6.3. Smoke nhận trước khi viết bridge

Dùng provider OFF hoặc TEST_ADAPTER trên chính `T0` để xác nhận lệnh setup/build/test, auth dev, basic snapshot, một read evidence và workflow smoke chạy được. Nếu cùng exact artifact/cell manifest đã qualify, chỉ cần reception smoke phù hợp; không bắt rerun bốn fresh closings chỉ vì Bobby nhận code.

Nếu smoke fail do environment mapping, giải quyết trước khi quy lỗi provider. Phân baseline fail của T0 với fail do patch B; giữ cả hai refs.

<a id="b07"></a>
## 7. Bước B3: nối provider tối thiểu rồi qualify

### 7.1. Khóa biên contract, không khóa mọi lựa chọn provider

Đọc kit/contract **ở T0 thực tế**, không mặc định version `1.1.0-proposed` trong báo cáo cũ vẫn là current. Chốt request/event/tool/interaction/error/usage/capability version và fixtures; thay breaking phải có migration/compatibility note.

Bobby quyết API/subscription được phép, provider/model, credentials và native implementation. Lựa chọn này không làm thanhvuong chờ hoàn thiện RAG, memory hoặc UI. Tài liệu A4 không tự cấp quyền cho một hình thức subscription hoặc chốt vendor/cách trả phí.

### 7.2. Giữ một domain authority

```text
AI Native UI / domain / RAG / tools / approvals — thanhvuong
                         |
                Provider boundary có version
                         |
Native third-party bridge / credentials / transport — Bobby
```

Bridge gửi model context đã được phép và chuyển tool requests về gateway. Nó không tự gọi QuantBT ngoài workflow, không tự ghi draft/decision, không bypass approval. Nếu native SDK có tool loop sẵn, nó phải quay qua cùng domain gateway; không tạo hai orchestrator cùng thực hiện một side effect.

### 7.3. Thứ tự native integration hữu ích

| Bước | Kiểm tối thiểu |
|---|---|
| P1 — connection/text | Authentication, model/capability discovery, stream text, error và usage; no secret leakage |
| P2 — read tool | Một read lineage/run/evidence qua gateway thật; correct refs/actor/lane; native tool continuation |
| P3 — human interaction | Question/reply/timeout/cancel đúng task; reply không thành approval |
| P4 — proposals | Source proposal/diff/Apply/Reject, native check; code/data không thành system policy |
| P5 — experiment | Plan/approval → QuantBT thật → evidence → review; không tự approve compute |
| P6 — faults/security | Stop, disconnect, duplicate events, retry quanh tool, membership/session revoke, egress refusal, stream partial, usage incomplete |
| P7 — quality/cost | Retrieval-grounded diagnosis, authoring semantics, compaction/long context, budget/cache/usage thật và limitation |

Chỉ một provider thật đủ để đóng core native path ban đầu nếu đáp ứng requirement. Các adapter khác theo capability/policy, không bắt mọi vendor đều chạy để hoàn tất một vòng core.

Test model quality tách khỏi deterministic protocol tests. Không chỉ kiểm chuỗi văn bản đúng một câu; dùng rubric/expected evidence/tool choices, bất định và failure cases. Chi phí/latency/cache phải là usage native có nguồn, không copy số SCRIPTED_LATENCY hoặc token fixtures.

### 7.4. Lỗi domain phát hiện trong P1…P7

Gửi thanhvuong minimal repro cùng B SHA, T0/T_FINAL nguồn, contract/provider version, sanitized event/tool trace và failing assertion. Thanhvuong sửa domain ở branch T hoặc branch fix được Bobby điều phối; Bobby giữ vendor internals.

Không vì Bobby đang làm provider mà phải tự hoàn thiện F78, visual, RAG hoặc schema còn thiếu. Bobby có thể chọn tự sửa một phần, nhưng ghi transfer thay vì lặng lẽ thay acceptance.

<a id="b08"></a>
## 8. Bước B4: nhận T_FINAL không mất phần provider

### 8.1. Nhận bằng một immutable handoff

Đọc final handoff của thanhvuong: non-provider matrix, actual PR, scope resolution, CI refs, full T_FINAL, test/build/image/config mapping và residual ledger. Kiểm pushed SHA có trên đúng remote history.

Không dùng `git reset --hard T_FINAL` trong B: thao tác đó sẽ làm mất vị trí branch chứa provider. Không copy thư mục qua filesystem hoặc cherry-pick tùy ý chỉ các commit code mà bỏ migrations/tests/contracts.

### 8.2. Merge exact T_FINAL vào B, chưa chạm nhánh chung

Script mẫu dưới chỉ prepare merge trên **nhánh B**. Nó dừng trước merge commit nếu có thay đổi, để review conflicts và diff. Git `--no-commit` đi cùng `--no-ff` tránh một fast-forward vô tình đi qua điểm dừng dự kiến. [W4]

```bash
#!/usr/bin/env bash
set -euo pipefail
: "${T0_SHA:?Set full SHA used to create Bobby branch}"
: "${T_FINAL_SHA:?Set full final SHA from thanhvuong handoff}"
REMOTE='primus-origin'
T_BRANCH='feat/ai-native/anx-00-01-thanhvuong'
B_BRANCH='feat/ai-native/provider-integration-bobby'
fail() { printf 'STOP: %s\n' "$*" >&2; exit 1; }

[[ "$(git branch --show-current)" == "$B_BRANCH" ]] \
  || fail 'Run only inside the Bobby integration worktree.'
[[ -z "$(git status --porcelain)" ]] \
  || fail 'Working tree/index is not clean; do not auto-stash.'
for sha in "$T0_SHA" "$T_FINAL_SHA"; do
  [[ "$sha" =~ ^[0-9a-fA-F]{40}$ ]] || fail 'Require full 40-hex SHA.'
done

git fetch --no-tags "$REMOTE" "refs/heads/$T_BRANCH"
REMOTE_T="$(git rev-parse --verify 'FETCH_HEAD^{commit}')"
git cat-file -e "${T_FINAL_SHA}^{commit}"
git merge-base --is-ancestor "$T_FINAL_SHA" "$REMOTE_T" \
  || fail 'Final SHA is not in fetched contributor history.'
git merge-base --is-ancestor "$T0_SHA" "$T_FINAL_SHA" \
  || fail 'Contributor ancestry changed; review before integrating.'
git merge-base --is-ancestor "$T0_SHA" HEAD \
  || fail 'Bobby branch no longer contains its received baseline.'

git log --oneline "$T0_SHA..$T_FINAL_SHA"
git diff --stat "$T0_SHA..$T_FINAL_SHA"
if git merge-base --is-ancestor "$T_FINAL_SHA" HEAD; then
  printf 'T_FINAL is already in this branch; no merge needed.\n'
else
  git merge --no-ff --no-commit "$T_FINAL_SHA"
  printf 'Prepared merge on B only. Review diff/conflicts, then test and commit.\n'
fi
```

Nếu conflict, Git có thể trả nonzero và giữ merge state. Không tự chọn toàn `ours/theirs`; giải theo ownership, contract và migration semantics. `git merge --abort` chỉ dùng để hủy **merge đang prepare** khi bắt đầu từ worktree sạch; không tự reset work của người khác.

Sau review, chạy checks tối thiểu phù hợp rồi commit merge trên B, ghi `M_T_SHA`. Nếu hotfix T đến sau, nhận một delta mới theo cùng quy tắc; không cần recreate provider branch.

### 8.3. Nhận code không tự nhận PASS trên B

T_FINAL đã qua non-provider tests là nền rất tốt, nhưng B có provider/registration/config khác. Reuse suite và unaffected evidence, chạy integration/affected checks; không rename receipt T thành receipt B.

<a id="b09"></a>
## 9. Bước B5: ghép current research-loop-plan trên nhánh riêng

### 9.1. Chọn R_PIN sau khi đã biết candidate mình muốn nhận

Fetch ref Research thật, ghi full `R_PIN`. So graph/diff với approved base và B. Nếu R đã có một phần thay đổi upstream mới của Bobby, giải compatibility trong B; không merge vô điều kiện rồi chỉ sửa conflicts text.

Nếu R là ancestor của B, không cần tạo merge vô nghĩa. Nếu chưa, **merge R_PIN vào B** để kiểm combined candidate; đây không phải merge B vào R. Nhánh chung chưa đổi.

```bash
#!/usr/bin/env bash
set -euo pipefail
REMOTE='primus-origin'
R_BRANCH='docs/research-loop-plan'
B_BRANCH='feat/ai-native/provider-integration-bobby'
[[ "$(git branch --show-current)" == "$B_BRANCH" ]] \
  || { echo 'STOP: not the Bobby integration branch' >&2; exit 1; }
[[ -z "$(git status --porcelain)" ]] \
  || { echo 'STOP: dirty worktree/index' >&2; exit 1; }

git fetch --no-tags "$REMOTE" "refs/heads/$R_BRANCH"
R_PIN="$(git rev-parse --verify 'FETCH_HEAD^{commit}')"
git merge-base HEAD "$R_PIN" >/dev/null
printf 'Research target pinned for candidate qualification: %s\n' "$R_PIN"
git log --left-right --oneline "HEAD...$R_PIN"
git diff --stat "HEAD...$R_PIN"

if git merge-base --is-ancestor "$R_PIN" HEAD; then
  echo 'Research target is already included. Record R_PIN; proceed to tests.'
else
  git merge --no-ff --no-commit "$R_PIN"
  echo 'Prepared R_PIN -> B only. Review, resolve, test, then commit on B.'
fi
```

Ghi R_PIN ngoài shell session vào integration manifest ngay. Chốt merge/conflict resolutions rồi build candidate `C` từ **commit sạch**; full CI/receipts phải nói đúng SHA đã test. Không gọi test trên dirty merged index là qualification final mà thiếu tree manifest.

### 9.2. Những phần cần xem khi Research target đã tiến

- Engine/package/schema pins và capability inventory: không nâng release để tiện qua test; cập nhật RAG pack/consumer theo binding được owner chọn.
- API/evidence thêm fields, lane/revision, source read và command identity.
- Registry revisions, Journey/palette, navigation refs, reverse links và return context.
- Migrations trùng ID, dependencies mới, flags/budget defaults và auth policy.
- CI scripts/golden baselines/contracts đã đổi ở cả hai phía.

Không lấy historical “906 commits ahead” để quyết merge hiện tại. Dùng graph thực và exact target, giữ contributor delta và target compatibility là hai lượt review riêng.

<a id="b10"></a>
## 10. Bước B6: kiểm candidate kết hợp và promotion có kiểm soát

### 10.1. Gate cho candidate C

C phải chứa T_FINAL đã nhận, provider patch và R_PIN, đồng thời đáp ứng:

| Gate | Bằng chứng |
|---|---|
| Source/scope | Exact commits/tree, no unexpected protected changes, approved scope/migration resolutions |
| Non-provider regression | Reuse suites của thanhvuong, affected reruns, real bars/analysis/authoring/manual+agent workflows |
| Native provider | Text/tool/questions/proposal/approval/review, stop/revoke/retry/usage/egress trên connection thật |
| QuantBT | Manual baseline, imported workflow, protocol/search theo profile admit và evidence binding |
| FE/shared UX | Functional/visual/accessibility, Registry8/n29/navigation/reverse links và flag-off |
| Ops/security | Resource/sandbox, multi-worker scope được yêu cầu, readiness, artifact/DB integrity, session/ACL |
| Evidence | Run/artifact manifests, first-attempt failures, current target compatibility; native vs scripted tách |

Không yêu cầu mọi test phải rerun khi không liên quan; impact analysis phải có nguồn và không loại critical path của bridge/target merge. One-host không thay candidate qualification.

### 10.2. PR tích hợp cuối

Tạo/cập nhật PR **B → `docs/research-loop-plan`**, default Draft cho tới khi Bobby review xong. PR T trước đó giữ làm review record, không merge riêng T rồi merge B lần hai không cần thiết. Sau promotion có thể đóng/supersede PR T với link và receipt; không xóa lịch sử checks.

PR cuối ghi `T_FINAL`, provider commit(s), `R_PIN`, candidate C, migration impact, CI/QA refs, provider mode và final debt. Không đặt base là `dev` hoặc `main`.

### 10.3. Target di chuyển thì kiểm lại đúng tổ hợp

Trước promotion, fetch/check remote target. Nếu ref R đã tiến ngoài ancestry của candidate đã kiểm, nhận target mới vào B và chạy affected integration checks trước. Đừng dùng PASS của C cũ cho một tổ hợp mới chưa kiểm.

GitHub có phân biệt head và test-merge SHA; ghi tested SHA đúng loại. Required checks phải gắn commit có ý nghĩa cho merge đang xét. [W7][W8]

Nếu repository cho phép fast-forward và R_PIN là ancestor của C, có thể promotion đúng commit C theo quy tắc owner; nếu repo dùng merge commits thì review/test merge candidate tương ứng. Tài liệu không yêu cầu phá policy bằng force-push hoặc đổi branch protections.

**Không có lệnh push target/merge PR tự động trong runbook này.** Bobby ra quyết định cuối trên exact PR/ref sau gate. Merge vào research-loop-plan là thao tác có chủ đích, không hệ quả tự động của CI xanh.

### 10.4. Sau khi tích hợp

Ghi R_AFTER và run smoke phù hợp để xác nhận branch refs/artifact routing/flags. Integration branch merge không tự deploy production. `dev` và `main` giữ nguyên; promotion sang các nhánh đó là quyết định khác, ngoài A4.

Không bật production vendor/egress hoặc chạy live trading chỉ vì Research integration đã đạt.

<a id="b11"></a>
## 11. Chính sách tái sử dụng CI và artifacts

### 11.1. Dùng một hệ tests cho cả hai luồng

Thanhvuong chuẩn bị automation đọc candidate/lane/cell/provider mode; Bobby thay inputs để chạy B/C. Native-provider lane bổ sung vào cùng hệ, không copy toàn bộ suites sang một thư mục Bobby riêng rồi để hai bản drift.

Nếu dùng GitHub Actions, dùng workflow gọi lại hoặc common scripts đang có, inputs/secrets explicit và chỉ enable live lane có quyền. `workflow_call` là cơ chế chính thức cho reusable workflow. [W9]

CI ngoài GitHub vẫn dùng được nếu có versioned automation, run identity, input refs, logs và artifacts có thể kiểm. Không ép merge workflow lên `main` chỉ để có manual dispatch; dùng trigger/runner được phép trong khi giữ lệnh không merge. [W7]

Native-provider lane chỉ chạy khi Bobby chủ động cấp connection, budget và quyền egress cho exact candidate đã review. Không cấp provider keys cho mọi PR job hoặc tự động chạy code contributor với production secrets. Non-provider runner dùng quyền test tối thiểu; không dùng `pull_request_target` để checkout/chạy contributor code có secret, không gắn runner với tài khoản có quyền Execution production. Đây là yêu cầu vận hành của gói bàn giao, không khẳng định CI hiện tại đang vi phạm.

### 11.2. Ma trận reuse/rerun

| Thay đổi | Có thể dùng lại | Phải kiểm lại |
|---|---|---|
| Bobby nhận nguyên T0/T_FINAL và cùng binary | Evidence/module PASS trong phạm vi, dataset và immutable build | Reception smoke và access/config compatibility |
| Docs-only metadata correction | Product artifact và unaffected tests có diff proof | Manifest consistency, links, generation checks |
| Visual baseline/UI change | Backend receipts không bị ảnh hưởng có mapping | Visual comparison, affected functional/a11y browser |
| Provider bridge mới | Non-provider suite/config nền | Native conformance, egress/auth/revoke/tool/retry/context/usage và workflow thật |
| Receive QA fixes T0→T_FINAL | Unaffected bridge tests theo diff | Changes ở contract, wiring, migrations, UI/domain có tác động |
| Merge current R_PIN | Base evidence hữu ích để so | Target integration + affected schema/nav/DB/engine compatibility |
| Engine/runtime/flags/roles khác | Không tự giữ native claim | Phần capability/profile/security bị thay đổi |
| Dataset/migrations/worker topology khác | Source proof không đổi | Data-dependent tests, restore/invariants/resource/fencing liên quan |

Dependency cache giảm setup time, không thay test. Artifacts kiểm bằng digest/source provenance; dùng artifact khác thì không gán receipt cũ. [W5]

### 11.3. Mức kiểm cần sau nối provider

Tối thiểu chạy một vòng: login → chat context → read evidence → question/reply → source proposal → native check/register theo scope → approval → run QuantBT → review/next decision; thêm refuse/revoke/retry trước/sau side effect và stop/reconnect.

Không cần mỗi lượt test phải sinh một run mới nếu exact reuse hợp lệ và test không nhằm tạo run. Tuy nhiên phải có positive path canonical admission trong qualification, không chỉ đọc lại toàn bộ.

Native caching/cost benchmark có budget hạn chế và output đúng nguồn; không dùng chat transcript mẫu để claim tiết kiệm. Nếu capability cache không có ở provider chọn, ghi NOT_SUPPORTED với manifest thật thay vì giả cache-hit.

<a id="b12"></a>
## 12. Migration, runtime compatibility và rollback

### 12.1. Hai baseline dữ liệu đều cần được cân nhắc

Fresh-cell PASS không tự chứng minh upgrade từ DB target hiện hữu. Trước R promotion, so migration histories và chạy upgrade path trên disposable copy/snapshot được cấp, kiểm data/constraints/artifact refs. Dùng shared non-provider regression của thanhvuong; không viết trực tiếp protected evidence để seed một run giả.

Khi hai nhánh thêm migrations cùng ID, giải bằng repository rule và audit đã áp ở đâu. Không đổi body migration immutable rồi tiếp tục coi cùng version/digest. Nếu phải rebuild disposable cell thì giữ receipts cũ và ghi state reset có chủ đích.

### 12.2. Rollback provider và ứng dụng

Provider rollout tắt bằng feature/connection controls phù hợp trước; không xóa AI Native sessions hoặc canonical QuantBT runs. Stop generation không hủy run đã admit. Artifact cleanup chỉ ở test resources của lượt, không delete volume chung để quay lại code cũ.

Revert merge code không mặc định rollback DB. Runbook phải ghi schema backward compatibility và thao tác ops được owner duyệt. Production deployment/rollback là scope riêng, không suy từ việc merge research-loop-plan.

<a id="b13"></a>
## 13. Manifest integration và tiêu chí đóng

Dùng final handoff manifest của T làm input và một integration receipt cho B/C. Không rewrite receipt gốc của T.

```json
{
  "schema_version": "ai-native.bobby-integration.example.v1",
  "template_only": true,
  "remote": "primus-origin",
  "refs": {
    "contributor_branch": "feat/ai-native/anx-00-01-thanhvuong",
    "bobby_branch": "feat/ai-native/provider-integration-bobby",
    "target_branch": "docs/research-loop-plan",
    "t0_sha": null,
    "t_final_sha": null,
    "received_t_merge_sha": null,
    "research_target_pin_sha": null,
    "candidate_sha": null,
    "promoted_target_sha": null
  },
  "provider": {
    "contract_version": null,
    "adapter_source_ref": null,
    "model_capability_manifest_ref": null,
    "connection_handle_ref": null,
    "secrets_in_manifest": false,
    "native_qualification": "NOT_RUN"
  },
  "qualification": {
    "t_handoff_manifest_ref": null,
    "image_manifest_ref": null,
    "test_suite_ref": null,
    "ci_run_refs": [],
    "reused_evidence_refs": [],
    "impact_analysis_ref": null,
    "new_native_receipt_refs": [],
    "current_target_compatibility": "NOT_RUN",
    "remaining_debt_refs": []
  },
  "promotion": {
    "pr_url": null,
    "owner_review_ref": null,
    "research_target_merge_status": "NOT_PERFORMED",
    "dev_main_promotion_allowed": false
  }
}
```

Connection handle phải là opaque ref an toàn, không token/API key. Không xem template fields null/empty là kết quả đạt. Nếu add docs commit sau candidate qualification, ghi diff và explain product equivalence; promotion metadata nằm trong receipt riêng để tránh tự tham chiếu SHA bất khả thi.

### Checklist owner trước khi nhận cuối

- [ ] T_FINAL đúng remote/source và residual non-provider đã đóng/transfer rõ.
- [ ] Các quyền A3/AP đã reconcile; không có hidden acceptance downgrade.
- [ ] C có T_FINAL + provider patch + R_PIN hoặc evidence tương đương về composition.
- [ ] Native contract/usage/egress/auth/retry/cancel và tools qua gateway đã test.
- [ ] UI/backend/QuantBT/manual+agent/visual/shared tests phù hợp đạt; remaining environmental limits không bị giấu.
- [ ] CI reuse và artifact provenance rõ; secret-bearing raw data không được công khai.
- [ ] Upgrade/rollback/migrations được kiểm trên state phù hợp.
- [ ] Target PR chính xác `docs/research-loop-plan`, current target không làm stale qualification.
- [ ] Merge chỉ sau owner decision; dev/main vẫn không đổi.

<a id="b14"></a>
## 14. Các tình huống thường gặp

### Thanhvuong chưa xong visual nhưng bridge cần bắt đầu

Lấy T0/kit, ghi limitation và làm bridge trên B; thanhvuong tiếp tục QA-02. Không vì visual chưa đóng mà trì hoãn đọc code/provider, cũng không vì đã tạo B mà miễn QA-02.

### Bobby muốn đợi final handoff mới kéo code

Được: dùng T_FINAL làm T0. Chỉ bỏ bước nhận delta; vẫn tạo B riêng, không nối provider ngay trên T hoặc R. Như vậy thao tác đơn giản hơn nhưng hai bên không chạy song song phần code provider.

### Hai người cùng server, có thể dùng nguyên cell của thanhvuong không?

Có thể dùng nối tiếp sau khi đã giữ evidence và bàn giao allocation. Không mutate cùng cell trong hai lượt đồng thời. Same host giảm setup differences, không chứng minh cùng code/image/state.

### Native provider chưa xong nhưng non-provider đã đạt

Đóng phần thanhvuong theo receipt, giữ native qualification NOT_RUN và tiếp tục trên B. Không promotion candidate core vào nhánh chung theo đường mặc định này cho tới khi Bobby hoàn tất native integration và kiểm candidate kết hợp. Một quyết định partial promotion khác phải được Bobby ghi riêng, không suy từ tài liệu.

### R đã có thay đổi lớn sau approved base

Review actual graph, merge target vào B, resolve ở đó và test lại composition. Không lấy dev/main thay target, không `--allow-unrelated-histories`, không cherry-pick vài commit code rồi quên contract/migration dependencies.

### Bobby nhận tự sửa một lỗi non-provider

Ghi ID và owner transfer. Nếu sửa trên B thì gắn test và receipt B, không sửa báo cáo T để nói T đã làm. Lỗi chưa đóng vẫn là nợ thật; không gọi “provider pending” để che.

### CI workflow chưa chạy được trên feature branch

Dùng automation/server runner đã được cấp hoặc trigger hỗ trợ exact branch, ghi input/output identity. Không tạo PR merge vào default/main chỉ để kích hoạt CI. Reuse scripts hiện hành, không đợi provider hoặc sửa product workflow thành mock. [W7]

### Không có GitHub run URL nhưng đã có automated server job

Có thể chấp nhận nếu run ID, exact checkout, runner/workflow version, environment, reports, artifacts, raw failures và exit status đều truy được. Không chỉ một screenshot terminal. CI là cách automation được chạy có kiểm soát, không bắt buộc đồng nhất GitHub Actions.

<a id="b15"></a>
## 15. Next action ngắn cho Bobby

1. **Gửi Track T** để thanhvuong chốt non-provider, visual và reusable CI; cho phép thực hiện trong scope A3, cấp đúng access/resources còn thiếu.
2. **Nhận T0 hoặc T_FINAL**, kiểm full SHA/ancestry và tạo worktree/branch B riêng. Không code trực tiếp trên nhánh thanhvuong hoặc nhánh chung.
3. **Nhận automation + build/data + evidence**, chạy reception smoke và chốt boundary contract.
4. **Làm provider tối thiểu**, chạy native text/read tool/questions và faults sớm; mở rộng tới workflow QuantBT thật trong budget.
5. **Nhận T_FINAL/delta vào B**, resolve contract/migration/wiring, chạy affected suites.
6. **Fetch/pin Research target hiện hành vào B**, qualify candidate C bằng CI reuse và live-provider lane.
7. **Bobby review/promote C vào `docs/research-loop-plan`**, smoke sau merge; đóng/supersede PR review T bằng refs rõ.
8. **Dừng tại đây đối với Git promotion.** Chưa merge dev/main, chưa tự deploy production; quyết định sau là đợt riêng.

Bobby không cần tự tạo lại CI/QA. Điều cần nhận là code + scripts/workflows + artifact/receipt mapping đúng version, rồi dùng chúng kiểm những thay đổi mới do provider và target integration tạo ra.

<a id="b16"></a>
## 16. Nguồn

**Nội bộ:**

- **S1:** `SEND_TO_BOBBY_A3.md`, 2026-11-04, branch/base/head/closing, residual và receipt handling. Các SHAs trong tài liệu này chỉ là nguồn báo cáo cho đến khi fetch kiểm.
- **S2:** `AI_NATIVE_LOOP_S12_FINAL_CLOSEOUT_ALL_BACKEND_EXCEPT_PROVIDER_V1_1_A3_VI.md`, A3 scope/acceptance, no dev/main merge.
- **S3:** `AI_NATIVE_A3_REVIEW_CI_HANDOFF_AND_NEXT_ACTION_VI.md`, review và đề xuất nhận candidate/CI song song.
- **S4:** `PR_BODY_S12.md`, chỉ dùng cho lịch sử base-vs-dev và lý do không lấy dev làm target mặc định; không coi số ahead cũ là current graph.
- **S5:** Chỉ đạo Bobby hiện tại: hai luồng, cùng server, nhận commit từ thanhvuong, hoàn thiện provider rồi tích hợp research-loop-plan trước; chưa dev/main.

**Kỹ thuật chính thức đối chiếu ngày 2026-11-04:** chỉ giải thích Git/CI, không xác nhận trạng thái repository.

- **W1:** Git worktree: https://git-scm.com/docs/git-worktree
- **W2:** Git fetch: https://git-scm.com/docs/git-fetch
- **W3:** Git merge-base: https://git-scm.com/docs/git-merge-base
- **W4:** Git merge và no-commit/no-ff: https://git-scm.com/docs/git-merge
- **W5:** GitHub workflow artifacts: https://docs.github.com/en/actions/concepts/workflows-and-actions/workflow-artifacts
- **W6:** GitHub download workflow artifacts: https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts
- **W7:** GitHub workflow events / ref semantics: https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows
- **W8:** GitHub required status checks / head vs merge commit: https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks
- **W9:** GitHub reusable workflows: https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows

**Kết luận:** đúng là hai luồng song song, nhưng không phải hai người cùng sửa nhánh T. Thanhvuong chốt non-provider trên T; Bobby tích hợp provider và Research target trên B; chỉ candidate đã kiểm mới đi vào research-loop-plan. Workflow/scripts/artifacts được reuse có provenance; PASS cũ không tự chứng nhận composition mới. Dev/main nằm ngoài đợt này.
