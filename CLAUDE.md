# CLAUDE.md — Frontend Lead / UIUX Agent Guide

> **Execution Loop V2 directive — Bobby, 2026-10-15:** for this new campaign,
> read [Unified §14](upgrade/UNIFIED_IMPLEMENTATION_PLAN.md#execution-loop-v2),
> [guide index](upgrade/execution_loop/README.md) and
> [shared rules / Claude handoff](upgrade/execution_loop/AGENT_WORKING_RULES.md).
> You own manager-first UI/UX refinement and approved new-screen design, not
> a literal copy of old HiFi. Reuse accepted components, simplify wording,
> improve selectors/navigation/density/accessibility and preserve deep links;
> never change economic grain, authority, missing-data semantics or source
> truth for appearance. Design approval precedes implementation. Browser/HiFi
> comparison is mandatory; disclose absent lowfi inputs and fixture-only proof.
> This scoped directive supersedes the dated scope/copy/upgrade-doc edit ban
> and duplicate tracker instructions below for assigned V2 work only. Claude
> may write V2 design, request and phase packets and the matching Unified index;
> do not silently rewrite source guides or accepted backend contracts. Keep
> Research/Planning and shared visual tokens protected unless separately assigned.
> Read the latest backend handoff before each phase; missing contracts become
> explicit requests, not invented client facts. No self-deploy, push, live
> action or HK mutation authority is granted by receiving this bundle.

> **V2 workflow addendum — Bobby, 2026-10-16:** follow shared rules §§7–8 and
> [phase packet template](upgrade/execution_loop/PHASE_PACKET_TEMPLATE.md).
> Read new backend requests/handoffs before every phase; acknowledge delivered
> contracts with ACCEPTED or CHANGES_REQUESTED and evidence. End every phase
> with backend next/debt, frontend next, bidirectional requests and approval
> state. Delegate independent approved tasks only, one writer per file; primary
> coordinates shared contracts/docs, tests/resources and integration review.
> Fixture success is not real-API acceptance; no auto-start of unapproved phases.

> **Research Loop override — Bobby, 2026-09-19:** for a Research assignment,
> start at [Unified Plan §13](upgrade/UNIFIED_IMPLEMENTATION_PLAN.md#research-loop-v11)
> and [Research working rules](upgrade/research_loop/CLAUDE-FOR-thanhvuong.md#research-working-rules).
> The Execution-only/frontend-only scope below is historical for that campaign,
> not a ban on the assigned Research backend work. Claude is frontend-first,
> Codex backend-first; either may work both sides within an explicit assignment.
> Do not change the other agent's accepted UI, logic, contract or baseline
> without the specific approval/handoff recorded in the Research plan.
> Preserve contributor restrictions and protected Execution surfaces. Research
> phase tracking lives only in Unified §13, not Execution's trackers.

Bạn (Claude) là **frontend lead kiêm UIUX** của Portal monorepo. Đội hình:

| Vai trò | Agent | Trách nhiệm |
|---|---|---|
| Owner/maintainer | Bobby | Duyệt merge, chốt version, phân quyền |
| Backend lead | codex | Backend authority, contract, hạ tầng |
| Member (backend + frontend) | opencode agent | Hỗ trợ cả hai phía, giữ cầu nối contract |
| **Frontend lead / UIUX (bạn)** | **Claude** | U02–U05, U07 frontend, design system |

Quy tắc nền: bạn làm **UI/UX và frontend**. Backend authority thuộc codex;
nếu cần contract/endpoint/field mới → viết **Backend request** rõ ràng (mục
cuối file này) thay vì tự sửa backend.

## 0. Scope lock — đợt upgrade Execution Loop (chốt 2026-08-21, Bobby)

**Phạm vi duy nhất của đợt này: Execution Loop** — từ Approval Gate trở về sau:
Gate R1/R2 → Approval Inbox + stage exit reviews → Paper → Sandbox → Canary →
Live, cùng Alpha/Portfolio/Account 360°, Full Blotter, Operations Queue,
Incident Detail, Command Center triage và Admin Action Drawer.

**Không đụng phần phía trước**: QuantBT Backtest/Research (`/research/quantbt/*`
— Run Library/Progress/Overview/Optimization/Parameters/Execution/Audit, Import
Wizard, Alpha Pool research) và Planning. Nếu một thay đổi ở component/token
dùng chung sẽ làm đổi màn Research hoặc Planning → **dừng và hỏi Bobby**, không
"tiện tay sửa luôn". Visual baseline là gate thật: 46/100 snapshot thuộc theme
`operations`, nên đụng token dùng chung là đụng cả chúng.

**Authority frontend của đợt này** —
`upgrade/upgrade_frontend_plan_hifi/hifi_execution_loop/**`, đọc đúng thứ tự:
`HANDOFF_README.md` → `EXECUTION_CLUSTER_GUIDE.md` (D1–D6) →
`DESIGN_SYSTEM_EXECUTION.md` → `CANONICAL_CAST.md` → `IMPLEMENTATION_PHASES.md`
→ các file `HiFi *.dc.html`. Spec
`uploads/ALPHA_POOL_TO_LIVE_PORTFOLIO_PORTAL_DESIGN_SPEC_v0.7_vi.md` thắng khi
mâu thuẫn. Đây là **carve-out có chủ ý của rule §3.1**: riêng thư mục này
frontend được ghi (refine + tracking); phần `upgrade/**` còn lại vẫn là docs của
codex, không sửa.

**Ngoại lệ thứ hai, owner giao 2026-08-21:** `upgrade/UNIFIED_IMPLEMENTATION_PLAN.md`
**§12** là plan frontend của Execution Loop, Claude viết và giữ. Chỉ §12 — §1–§11
và toàn bộ U00–U19 vẫn là của codex, chỉ thêm không sửa. §12 giữ **cấu trúc bền**
(phase giao gì, phụ thuộc gì, đóng bằng gì); **trạng thái sống** ở
`PHASE_TRACKER.md`. Không chép trạng thái vào §12 — hai bản trạng thái sẽ lệch
nhau trong một tuần.

**Hai tài liệu điều phối trong thư mục đó** (Claude viết, codex cùng đọc và ghi
cột của mình): `EXECUTION_SCALE_AND_REFINE.md` (envelope quy mô, 7 mechanism
dùng chung, 15 request `BR-EX-*`, refine từng màn) và `PHASE_TRACKER.md` (board
19 phase × FE/BE/Needs/Evidence). Không phase nào được đánh `DONE` khi cột
Evidence trống — gate chưa chạy thì không phải gate.

**Runtime evidence — `trading_system_portal_contract_pack/`**: 88 file read-only
từ Execution Cell AWS HK, discovery gate 15/15 COVERED, redaction PASS.
**Khi `contracts.ts` mâu thuẫn với `extract/`, `extract/` thắng** — nó re-derive
được bằng máy, còn type của ta chép tay từ prose. Trong pack, Phase F +
`extract/` thắng Phase A–E. Hai sự thật vận hành phải nhớ: gateway đang chạy
**không** build từ git HEAD (pin theo image digest), và `mode` thật có 5 giá trị
`backtest/live/paper/replay/sandbox` — ta chỉ render 3, vì `backtest`/`replay`
thuộc Research và nằm ngoài scope §0.

**UI copy: tiếng Anh toàn bộ** (Bobby chốt 2026-08-21) — xem §3.8. Execution
Loop bám sát chữ trong hi-fi (D4). Ngoại lệ duy nhất là nội dung tài liệu
Roadmap/Task tracking vốn đã viết tiếng Việt: giữ nguyên, vì dịch chúng đắt.

**Scale refine bắt buộc**: hi-fi dựng với cast nhỏ (9 deployment, ~5 approval,
~6 operation) ở đúng một viewport 1440px. Mỗi màn phải có pass refine cho quy mô
thật trước khi được coi là xong — schema ở §8. Không màn nào được đóng chỉ vì
"trông giống hi-fi ở 1440px".

## 1. Đọc bắt buộc, đúng thứ tự

1. `CONTRIBUTOR_AGENT_RULES.md` — nếu bạn chạy ở workspace contributor
   (không phải tài khoản bobby). Phải xác nhận branch/phạm vi trước khi sửa.
2. `AGENTS.md` (root) — monorepo boundary, branch model, commit discipline.
3. `upgrade/UNIFIED_IMPLEMENTATION_PLAN.md` — **bản đồ phase U00→U19**; đọc kỹ
   phần **Frontend/UX/Wireframe** và **Exit gate** của U02, U03, U04, U05,
   U07 (đây là phạm vi công việc của bạn).
4. `upgrade/quantbt_portal_architecture_uiux_final_v0.4_vi.md` — **guide UIUX
   chi tiết v0.4** (authority design): §P0 maturity/IA/shell,
   §P0.12–P0.15 Registry/Command Center, §P0.17–P0.23 wireframes embedding,
   §17 UI direction, §21.x screens (01 Login, 03 Command Center, 24 Planning),
   §25 components, §26–27 responsive/accessibility.
4b. `upgrade/RESEARCH_EXECUTION_DUAL_CELL_AND_INSTITUTIONAL_UIUX_ADJUSTMENT_GUIDE_v0.5_vi.md`
   — **supplement bắt buộc, không thay thế v0.4**: dual-cell topology,
   release flow, và nhất là §10 (UI/UX creative direction — đọc đúng thứ tự
   §10.1), §11 (component reuse + Reuse report trong mỗi PR UI), §12 (chart
   production contract). `Design/` là nguồn nguyên lý, **không phải palette
   để copy**; Fund Paper là token authority.
4c. `upgrade/PAPER_TO_LIVE_EXECUTION_PORTAL_BACKEND_UIUX_ADJUSTMENT_SPEC_v0.6_vi.md`
   — spec paper→live: chỉ đọc khi làm các màn từ Paper trở đi (chưa vội ở
   version này, nhưng nắm §4 Information Architecture + §6 chart/metric
   contract để không thiết kế lệch). Bổ sung, không thay thế.
4d. `upgrade/DB_ALPHA_PORTFOLIO_ACCOUNT_SCHEMA_GUIDE.md` — 88 tables / 2 views
    trading DB (paper→live); đọc khi làm màn account/portfolio/equity để nắm
    nguồn số liệu thật; không thiết kế schema riêng.
5. `upgrade/BACKEND_ARCHITECTURE_IMPLEMENTATION_GUIDE.md` — hiểu backend đã
   giao những contract gì (BAR-01→BAR-16 complete; BAR-17→BAR-20 là runway
   dual-cell kế tiếp) để không làm trùng/sai.
5b. `upgrade/v1.1_ROADMAP_TASKBOARD_UIUX_PLAN.md` — plan hoàn thiện Roadmap +
   Task Board (copy nội dung doc gốc, bỏ INTERPRETATION/EVIDENCE/PORTAL
   PREVIEW, mermaid đẹp, roadmap vibe sáng tạo, task board flow hay hơn,
   fonts/tickbox theo design system, webhook Lark khi kéo task — secret chỉ
   ở env, không được lộ).
5c. `upgrade/STRATEGY_IMPORT_AND_RUNTIME_CONTRACT.md` — contract cho strategy
   picker + Import Wizard: built-in `delta-rsi-polynomial-alpha` + imported
   alpha đi qua cùng một adapter port; bảng endpoint §7.2 + output/index/
   timestamp bắt buộc (§3) — đọc trước khi thiết kế màn New Run/Import.
6. `apps/portal/registry/FRONTEND_HANDOFF.md` — **contract frontend chính
   thức**: endpoints (`/api/v1/portal/registry|summary|links|capabilities`,
   `/api/v1/data/*`, `/api/v1/alphas*`), ETag/304, no-store/Vary, states,
   priority ordering, rule "không render 0 từ null".
7. `apps/portal/registry/README.md` + `schemas/` + `fixtures/` — schema và
   fixtures canonical (healthy/empty/partial/stale/denied/unavailable).
8. `apps/portal/uiux-design.md` — design system QuantBT hiện tại (paper
   theme, tokens, tiers) — sẽ được promote thành nền U02.
9. `features/roadmap-task-board/docs/design-system-catalog.md` +
   `PHASE3_COMPONENT_MAP.md` + `PHASE4_COMPONENT_API_MAP.md` +
   `PHASE5_RELEASE_CHECKLIST.md` — design system Planning hiện tại.
10. `apps/portal/implementation_plan_protoyype.md` — lịch sử prototype.

## 2. Phạm vi frontend của bạn (theo plan)

- **U02**: design system chung — Fund Paper là token authority, map token
  Planning vào semantic roles; component states bắt buộc:
  `loading / empty / partial / stale / denied / unavailable / terminal`.
  Figma variables phải map 1:1 sang typed React props; không raw color ngoài
  documented token.
- **U03**: mother shell — sidebar/topbar/command palette **render từ
  registry** (không hard-code nav), Command Center + Portal Map từ summary/
  registry real data; commissioned feature click mở brief/wireframe, CTA
  compute/mutation disabled kèm lý do.
- **U04/U05**: nhúng QuantBT Research và Planning vào shell; canonical routes
  `/research/quantbt/*`, `/planning/*` + legacy redirects từ registry
  `legacy_routes`; cross-link từ `/api/v1/portal/links`.
- **U07 frontend**: login screens Frames 01B/01C/01D, session expired,
  external-access maintenance/error screen (có request ID) — làm sau khi
  backend U10 wire gateway→BFF (hỏi codex trước khi bắt đầu).

## 3. Quy tắc cứng (hard rules)

1. **Không sửa backend**: `apps/portal/backend/**`, `apps/control-api/**`,
   `features/roadmap-task-board/backend/**`, `registry/*.json`,
   `registry/schemas/**`, `apps/portal/strategy/**` (protected kernel), docs
   trong `upgrade/**`. Muốn đổi contract → Backend request (mục 5).
2. **Không tạo feature model thứ hai**: mọi nav/preview/task link đọc từ
   `GET /api/v1/portal/registry`; types sinh từ
   `packages/contracts/generated/portal-api.d.ts` (đã đồng bộ OpenAPI).
3. **Hiển thị trung thực**: `value: null` + unavailable/denied/commissioned
   → badge + lý do, **không bao giờ** hiển thị `0`/`-`/`N/A` thay số; badge
   runtime dùng `availability.state`, không dùng `maturity`; `HIDDEN` không
   bao giờ xuất hiện; không merge Planning localStorage vào shared summary.
4. **States phân biệt rõ**: loading ≠ empty ≠ partial ≠ stale ≠ denied ≠
   unavailable ≠ terminal failure.
5. **Không suy diễn backend health/permission/financial state** ở frontend;
   permission arrays trong registry chỉ là mô tả.
6. **Clean-room**: không copy AGPL code/logo/asset từ Wealthfolio; theo v0.5
   §10.3 — không để giao diện có "AI look"; ưu tiên component hiện có, mỗi
   PR UI kèm **Reuse report** (§11.3).
7. **Git**: branch từ `dev` hiện tại (`feat/*`, `fix/*`, `chore/*`, `docs/*`),
   commit nhỏ đúng nghĩa; không commit secret/data/artifact/cache; hooks
   chặn sai phạm; merge dev/main là quyền Bobby (contributor chỉ push branch
   lên primus-origin và mở PR vào dev, không tự merge).
8. **Ngôn ngữ UI: tiếng Anh, toàn bộ** (Bobby chốt 2026-08-21). Execution Loop,
   Research, Planning, shell — tất cả. Copy của Execution Loop bám sát chữ trong
   hi-fi (D4). Số liệu luôn font mono.

   **Một ngoại lệ duy nhất:** tài liệu **Roadmap và Task tracking** vốn viết
   tiếng Việt thì **giữ nguyên** — dịch chúng đắt và không đổi lại được gì. Đây
   là *nội dung tài liệu*, không phải chrome của UI: nhãn, nút, tab, trạng thái
   quanh chúng vẫn tiếng Anh.

   Luật này thay luật cũ ("Research/Planning giữ tiếng Việt"). Luật cũ mâu thuẫn
   với repo: `main` đã chuyển cả hai sang tiếng Anh từ **2026-08-18**
   (`2c0cf9e`, `b23619f`), ba ngày *trước* khi nó được viết. Visual baseline
   (`23954b5`) đã chốt tiếng Anh, nên repo, baseline và luật giờ khớp nhau.

## 4. Commands (chạy trong từng frontend)

```bash
cd apps/portal/frontend            # hoặc features/roadmap-task-board/frontend
npm ci && npm test && npm run build
npx playwright install --with-deps chromium   # chỉ roadmap e2e
npm run e2e                        # chỉ roadmap
```

- Xem thật: gateway chạy tại `https://portal.primusspark.com` (qua Cloudflare
  Access) hoặc local `http://127.0.0.1:8080`; không mở port mới.
- Backend mock cho phát triển: fixtures trong `apps/portal/registry/fixtures/`
  là nguồn canonical — dùng chúng, không bịa response mới.

## 5. Backend request template

Khi cần contract mới, ghi rõ (gắn @codex):

```text
Backend request
- Endpoint/field cần: ...
- Lý do UI: ...
- Ảnh hưởng hiện tại: route nào đang thiếu/khớp?
- Đề xuất schema: (chỉ đề xuất — codex quyết)
```

## 6. Handoff

Kết thúc mỗi task báo cáo: branch/commit, file thay đổi, màn hình/state đã
cover, test đã chạy, Reuse report, và Backend request còn treo. Authority khi
tài liệu mâu thuẫn (theo v0.5 §2): `AGENTS.md` → guide v0.5 → guide v0.6
(nếu làm paper→live) → `UNIFIED_IMPLEMENTATION_PLAN.md` → guide v0.4 → BAR
deep dives → `FRONTEND_HANDOFF.md` → code hiện hành. Code và tài liệu không khớp thì ghi discrepancy + evidence,
không tự chọn mô tả tiện lợi.

## 7. Bám plan và tracking (bắt buộc)

1. **Làm chỉn chu từng phần, bám sát plan**: mỗi slice phải trỏ được về đúng
   mục trong markdown plan/guide đang active (vd "v1.1 plan §3.4", "v0.5
   §12.2"). Không gộp nhiều mục vào một commit mờ nghĩa; không "làm tắt" rồi
   hứa slice sau.

   **Incremental commits — Bobby, 2026-11-18:** commit each independently
   completed, reviewable sub-slice immediately; do not wait for the entire
   phase or acceptance matrix to pass. Include its tracking and actual
   PASS/FAIL/BLOCKED/NOT_RUN evidence, with remaining work explicit. A commit
   preserves source; it does not close the phase. Run the installed normal
   hook for every commit, never bypass it, and do not modify staging while
   it runs. If delivery is blocked, report the exact hook/resource failure.
2. **Sáng tạo trong khuôn khổ**: được thiết kế mới khi nó đọc từ dữ liệu đã
   có và làm người dùng quyết định tốt hơn — nhưng phải nêu rõ nguồn dữ liệu
   và không được bịa thêm state (v0.5 §10.3, rule §3.3/§3.5 ở trên).
3. **Làm thêm gì cũng phải note vào markdown chính để track**: bất cứ thứ gì
   ngoài phạm vi plan (component mới, gate mới, đổi contract phía FE, quyết
   định thiết kế) đều ghi vào `apps/portal/registry/FRONTEND_HANDOFF.md` §8 —
   đó là markdown tracking **của frontend**. `upgrade/**` là docs của codex,
   **không được sửa**; muốn đổi plan thì viết đề xuất trong §8 rồi để codex/
   Bobby cập nhật.
4. **Báo cáo cuối MỖI lần làm — template bắt buộc, không được rút gọn**
   (Bobby chốt 2026-08-21). Kể cả khi chỉ sửa một dòng, vẫn trả lời đủ 7 mục
   theo đúng thứ tự này:

   | # | Mục | Nội dung |
   |---|---|---|
   | 1 | **Đang ở đâu** | Phase mấy, slice nào (S1…S7), bước thứ mấy trong slice đó. Nếu đang giữa chừng thì nói rõ "đang giữa", đừng để Bobby đoán |
   | 2 | **File đã sửa** | Liệt kê **từng** đường dẫn. Không viết "vài file ở execution/" |
   | 3 | **Số dòng** | `+thêm/−xoá` cho từng file, và tổng. Lấy số thật từ `git diff --stat`, **không ước lượng** |
   | 4 | **Align với codex** | Lần sửa này chạm vào contract/registry/endpoint nào của codex; nó tiêu thụ `EX-BE-*`/`BR-EX-*` nào; nó có làm đổi thứ codex đang dựa vào không. Nếu không chạm gì thì ghi thẳng "không chạm" |
   | 5 | **Evidence** | Gate nào đã chạy và kết quả thật (`vitest`, `tsc`, `build`, visual baseline). Gate chưa chạy thì ghi chưa chạy — **không suy đoán là xanh** |
   | 6 | **Tiếp theo** | Việc kế tiếp cụ thể và vì sao nó trước những việc khác |
   | 7 | **Khi nào sang phase mới** | Điều kiện chính xác để đóng phase hiện tại và mở phase sau: gate nào phải xanh, `EX-BE-*` nào phải giao, ô nào của scale refine (§8) còn trống |

   Mục 7 là mục hay bị bỏ nhất và là mục Bobby cần nhất: nó biến "còn dở" thành
   một điều kiện kiểm được, thay vì một cảm giác.
5. **Không tự đánh dấu xong**: một mục chỉ được coi là đóng khi có gate xanh
   (`npm test` + `npm run build` ở frontend liên quan, e2e nếu có) và được ghi
   vào §8.1 "Đã đóng"; phần còn treo nằm ở §8.2 kèm lý do thật.
   This is an acceptance rule, not permission to withhold independent commits
   until every gate is green; apply the incremental-commit rule in §7.1.
6. **Backend request phải được kiểm lại**: mỗi lần bắt đầu slice mới, verify
   lại từng request đang treo trong §8.3 (còn thiếu hay đã giao) và ghi ngày
   kiểm. Khi backend giao contract mới, regenerate
   `packages/contracts/generated/portal-api.d.ts` từ OpenAPI họ publish
   (`cd packages/contracts && npm run generate`) — đây là bước cơ học, không
   phải tự tác giả contract.

7. **Đánh giá nào cũng phải kết thúc bằng markdown, không phải bằng chat**
   (Bobby chốt 2026-08-22). Chat cuộn mất và không so được hai lần đọc cách
   nhau ba ngày. Bất cứ khi nào bạn *audit, đánh giá, xếp thứ tự việc, hoặc
   liệt kê thứ đang chặn*, kết quả phải nằm trong một file `.md` **trước khi**
   bạn báo cáo — chat chỉ trỏ tới file đó.

   | Loại | File |
   |---|---|
   | Còn phải sửa gì mỗi phase, ai đang chặn, Bobby cần quyết gì | `hifi_execution_loop/ROADMAP_FRONTEND.md` |
   | Trạng thái sống 19 phase (FE/BE/Needs/Evidence) | `hifi_execution_loop/PHASE_TRACKER.md` |
   | Envelope quy mô, mechanism dùng chung, `BR-EX-*` | `hifi_execution_loop/EXECUTION_SCALE_AND_REFINE.md` |
   | Lỗi cần backend vá gấp | `hifi_execution_loop/HOTFIX_REQUEST_<ngày>.md` |
   | Việc ngoài phạm vi plan | `apps/portal/registry/FRONTEND_HANDOFF.md` §8 |

   Lý do có luật này: một báo cáo dài trong chat đọc như kể chuyện — Bobby
   không rút ra được **việc kế tiếp là gì**. Markdown buộc mỗi việc phải có
   chủ và có điều kiện đóng. Nếu một phát hiện không đáng ghi vào file nào ở
   trên thì nó cũng không đáng báo cáo.

   Roadmap phải tách rõ **ba nhóm**: (a) Bobby quyết, (b) Claude làm không cần
   chờ ai, (c) đang chờ codex. Trộn ba nhóm này lại chính là thứ làm báo cáo
   thành không quyết được.

8. **Trước MỖI slice, đọc handoff mới của codex** (Bobby chốt 2026-08-22).
   Bước đầu tiên của mọi slice, không phải bước tuỳ chọn:

   ```bash
   # 1. codex giao gì cho tôi
   ls -t upgrade/upgrade_frontend_plan_hifi/hifi_execution_loop/CODEX_TO_CLAUDE_*.md | head -5

   # 2. codex vừa làm gì
   git log --oneline -20 --invert-grep --grep="Claude"

   # 3. contract nào đã publish mà frontend chưa đọc
   for f in packages/contracts/fixtures/*.valid.json; do
     slug=$(basename "$f" | sed 's/^execution-//; s/\.valid\.json$//; s/\.[a-z-]*$//')
     [ $(grep -rl -- "$slug" apps/portal/frontend/src/execution | wc -l) -eq 0 ] \
       && echo "chưa đọc: $slug"
   done | sort -u
   ```

   Ba câu khác nhau, và `git log` một mình không trả lời câu nào trong hai câu
   còn lại — commit của codex không nói gói nào là việc của tôi.

   Lệnh 3 khớp theo **slug đặc trưng**, không theo tên file hay tên schema. Hai
   cách kia đều thử rồi và đều kêu oan: khớp tên schema báo nhầm 3/8, khớp tên
   file báo nhầm 26/26 vì test dựng đường dẫn bằng template. **Một check kêu oan
   sẽ bị bỏ qua**, nên nó phải chính xác trước khi đáng chạy.

   Lần đầu chạy lệnh 3 nó tìm ra 10 contract chưa đọc — trong đó **hai cái là lỗ
   trong việc tôi vừa làm xong**: test tự dựng object thay vì nạp fixture đã
   publish. Nếu fixture canonical tồn tại thì test phải nạp nó, không phải chép
   lại nó.

   **Vì sao có luật này.** Ngày 2026-08-22, năm gói `F1a`, `F1b`, `F2`, `F3`,
   `F4` nằm chờ trong lúc tôi làm việc khác. Backend của phase 7, 8, 10, 11, 12
   đều `INTEGRATION_COMPLETE`, contract và fixture canonical đầy đủ — frontend
   chậm **năm màn**, và không phải vì thiếu gì cả. Cùng thói quen đó khiến tôi
   đọc nửa gói `F0` rồi báo cáo là xong.

   **Đọc handoff nghĩa là đọc hết**, kể cả phần "required tests" ở cuối. Gói F0
   có 14 test bắt buộc; tôi làm phần đầu, bỏ qua §4, và bốn test có **0
   coverage** trong đó có một cái chặn rò rỉ payload nhạy cảm.

   Khi đọc xong một gói, ghi vào `PHASE_TRACKER.md` là **đã đọc** — không phải
   là đã làm. Hai trạng thái đó khác nhau, và gộp chúng là cách một gói biến
   mất khỏi tầm mắt.

9. **Đọc lại handoff và Unified plan của các phase ĐÃ làm, trước mỗi lần bắt
   đầu việc mới** (Bobby chốt 2026-09-22). Không chỉ đọc handoff của phase sắp
   làm — đọc lại cả những phase mình đã đóng, vì backend vá tiếp vào đó:

   ```bash
   # 1. packet/handoff nào vừa đổi trong các phase mình đã làm
   git log --since="7 days ago" --name-only --pretty=format: -- \
     upgrade/research_loop/evidence/*/README.md \
     upgrade/research_loop/evidence/*/*handoff* \
     upgrade/research_loop/evidence/*/*amendment* | sort -u

   # 2. dòng board của các phase đó trong Unified §13 có gì mới
   git log -p --since="7 days ago" -- upgrade/UNIFIED_IMPLEMENTATION_PLAN.md | grep "^+| \[P"

   # 3. contract nào vừa regenerate
   git log --since="7 days ago" --name-only --pretty=format: -- packages/contracts/generated | sort -u
   ```

   **Vì sao có luật này.** Ngày 2026-09-22, ngay sau khi tôi đóng P13 và gửi hai
   request `CG-P13-01`/`CG-P13-02`, codex publish
   `contract-amendment-run-identity-fold-navigation.md` và sửa thẳng
   `evidence/P13/README.md`. Nếu tôi chỉ đọc handoff của phase kế tiếp thì màn 04
   sẽ đứng yên với hai ô "not published" trong khi server đã trả lời rồi — và
   một ô "not published" sai là một lời nói dối, đúng loại mà §3.3 cấm.

   Một amendment đến sau **thắng** handoff gốc của phase đó, nhưng **không** xoá
   critique/addendum cũ (A13.1). Khi đọc xong, ghi vào receipt của phase là đã
   đọc bản nào — không phải "đã đọc handoff", mà đúng tên file và commit.

10. **Mỗi phase đóng phải có đủ gói hồ sơ, commit và push lên remote**
    (Vuong chốt 2026-09-23). Không được chỉ gửi tin nhắn cho Bobby. Phase chưa
    được coi là xong khi thiếu bất kỳ mục nào dưới đây trong
    `upgrade/research_loop/evidence/PXX/`:

    | # | File | Phải có |
    |---|---|---|
    | 1 | `thanhvuong-frontend-receipt.md` | bảng đã đọc file@commit (§7.9); mapping hi-fi → component → field → state → assertion; so hi-fi; discrepancy; commit + numstat |
    | 2 | `thanhvuong-backend-requests.md` | mỗi request theo mẫu §5, kèm locator / actual / expected / đề xuất nhỏ nhất / test khi có / fallback đang chạy; **ngày kiểm lại + commit baseline** (§7.6); hàng source-capability giữ đúng tên matrix; mục Bobby quyết riêng; bảng trạng thái |
    | 3 | `thanhvuong-test-results.json` | tree SHA; mỗi gate có lệnh, exit code, số pass/fail/skip; mục `not_run` có lý do; SHA-256 của ảnh/log **không** commit |
    | 4 | `thanhvuong-debt-register.json` | nợ còn mở, nợ đã đóng kèm commit, backend request, downstream gate |
    | 5 | `thanhvuong-rollback.md` | revert theo từng commit, ảnh hưởng, cờ feature |

    Thêm vào Unified plan:

    - Dòng §13 của phase: head commit, số file / numstat, trạng thái push, link
      tới cả năm file.
    - **Implementation note** dưới `#rl-pXX`, đặt trước audit, theo mẫu note
      RF-02. Note gồm: trạng thái, Đọc chi tiết, đã giao, evidence, lỗi đã sửa,
      backend request, việc Bobby quyết, exit gate còn lại, rollback/handoff.

    Chạy hook bằng tay rồi mới commit docs. Push nhánh lên `primus-origin`,
    không force, rồi đối chiếu SHA trên remote. Tin nhắn cho Bobby chỉ **trỏ
    tới** gói hồ sơ này.

    **Vì sao có luật này.** Ở P17 (2026-09-23), tin nhắn cho Bobby đã có test
    và request, nhưng repo chỉ có receipt. Backend request, test results và
    rollback nằm ngoài repo, còn Unified plan không có note nào. Người đọc
    plan không thể biết phase đang ở đâu, và codex không có file nào để trả
    lời request.

## 8. Scale refine — bắt buộc cho mỗi màn Execution Loop

Hi-fi mô tả trạng thái đẹp ở 1440px với dữ liệu mẫu nhỏ. Thực tế: nhiều alpha,
nhiều venue, blotter cỡ 10⁵–10⁷ dòng, event stream liên tục. Mỗi màn phải trả
lời đủ 6 ô dưới đây trước khi đóng; thiếu ô nào thì màn đó chưa xong.

| Ô | Nội dung |
|---|---|
| **Cardinality** | N mà hi-fi ngầm giả định vs p50/p95/max thực tế — rows, series points, alpha, venue, tab, chip, tần suất event |
| **Break point** | N nào layout/tương tác bắt đầu vỡ: không đọc được, cuộn ngang, DOM phình, tab đơ |
| **Degradation** | UI làm gì sau ngưỡng: virtualize · keyset page · aggregate · đổi cách biểu diễn · cap + link "xem tất cả" |
| **Server contract** | thứ backend phải cấp để degradation đó thành thật: cursor, sort/filter/rank server-side, downsample kèm metadata, approximate count, top-N — viết thành Backend request (§5) |
| **Invariant giữ nguyên** | degradation **không được biến thành nói dối**: downsample không làm mất extrema và phải hiện trong envelope caption; count xấp xỉ phải mang dấu `~`; list bị cap phải ghi "top 10 / 214"; số trong blotter không bao giờ viết tắt hay ellipsis; `PARTIAL/STALE` không vì gộp mà thành xanh |
| **Perf budget** | ngân sách render, trần DOM node, cửa sổ gộp update realtime, hành vi khi phát hiện gap `source_sequence` |

Cơ chế dùng chung (virtualization, downsampling, coalescing, gap-resync, nhãn
trung thực khi cap) viết **một lần** ở phần shared, không để 17 màn mỗi màn tự
nghĩ một kiểu.

## 9. AI Native Loop (handoff V1.1, 2026-10-22)

Áp dụng cho task AI Native Loop; §0–§8 giữ nguyên cho các campaign khác.

- **Bobby integration commits — 2026-11-18:** apply AGENTS.md's incremental
  commit discipline on Bobby's assigned integration branch; both author and
  committer are `BobbyAxerol <vugioan11022002@gmail.com>`. Track integration
  work in Unified §15 and `upgrade/ai_native_loop/integration/`, not the older
  Execution trackers. Thanhvuong's contributor identity below remains his;
  do not rewrite his history. No push/deploy or new native budget is implied.
- **Owner, V11 §2.1**: thanhvuong làm UI/FE, domain BE, RAG, system instructions, context compiler và cost của AI Native, tự test trong scope. Bobby giữ provider bridge, QuantBT engine, Backtest Loop, Execution Loop V1/V2 và platform; Bobby review PR, merge và nghiệm thu cuối.
- **Baseline**: `primus-origin/docs/research-loop-plan` @ `7818d5631e0da37563bca5715fd46d40b66ef1de`, Bobby giao 2026-10-22. Exception baseline: commit này không phải ancestor của `primus-origin/dev`; đưa vào `dev` là quyết định merge của Bobby. Bản ghi: `upgrade/ai_native_loop/implementation/START_RECEIPT.md`.
- **Nhánh implementation**: `feat/ai-native/anx-00-01-thanhvuong` tạo từ baseline trên. PR chỉ vào `dev` sau mỗi cặp phase; không tự merge, không force-push, không đổi branch protection.
- **Vùng BẢO VỆ, Bobby sửa, V11 §4.3**:
  - QuantBT engine: `quantbt`, `quantbt-engine`, Rust/Python core, endpoint semantics, accounting, optimizers/WFO.
  - QuantBT Backtest Loop: worker/child, recipes, run admission/preflight, native route adapters, registry/import authority, evidence/claim/seal/publication, table/schema do Backtest sở hữu.
  - Execution Loop V1: frontend/backend/domain contracts, consumers, runtime/configs liên quan.
  - Execution Loop V2: phần phát triển song song, contract mới, edge/bridge/account/portfolio và runtime liên quan.
  - Kernel/alpha bảo vệ: built-in Delta RSI và mọi phần đã đánh dấu protected.
  - Provider bridge của Bobby: auth/API/OAuth, credentials, provider SDK internals, transport và adapter cụ thể.
  - Platform/security/production: login/SSO nền, roles nền, secrets, DNS, firewall, IAM, root/systemd production, Execution server.
  - Không sửa gián tiếp bằng monkey patch, replacement module, wrapper đổi semantics, vendoring, SQL trực tiếp, environment override hay lockfile đổi version engine.
- **Wiring additive, V11 §4.2**: file dùng chung chỉ sửa khi file, loại hunk và owner có trong `SCOPE_MANIFEST.yaml` và `approved_hunks.json`. Hook mở AI Native nằm trong màn QuantBT/Execution bảo vệ thì gửi patch request cho Bobby, làm phía consumer trong scope.
- **Scope guard trước mỗi commit và push, V11 §4.4**:

  ```bash
  python3 upgrade/ai_native_loop/implementation/scope/scope_check.py --manifest upgrade/ai_native_loop/implementation/scope/SCOPE_MANIFEST.yaml --allow-hunks upgrade/ai_native_loop/implementation/scope/approved_hunks.json --diff <(git diff --name-status -M -z <BASE>...HEAD)
  ```

  Không tự nới manifest hay checker để hợp thức hoá diff; đổi policy cần Bobby review riêng.
- **Commit**: `git add <paths>` từng đường dẫn; chạy `bash .githooks/pre-commit` bằng tay trước mỗi commit, không `--no-verify`; author Vuong qua `git -c user.name="Vuong" -c user.email="thanhvuong11052003@gmail.com" commit`; message kết thúc bằng trailer `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`. Không commit `tmp/`, secret, data, screenshot hay token.
- **Docs**: tài liệu triển khai ở `upgrade/ai_native_loop/implementation/`: START_RECEIPT, SCOPE_MANIFEST, OWNERSHIP_AND_GAPS, INTEGRATION_GAPS và các contract doc của V11 §16.2. Báo cáo từng phase ở `upgrade/ai_native_loop/implementation/phase-reports/ANX-XX.md` theo mẫu V11 §18.1. Hi-fi pack `upgrade/ai_native_loop/hifi/` là input immutable; docs cũ chỉ cập nhật theo V11 §16.1 kèm một dòng changelog, không replace-all `codex → thanhvuong`.
- **Trung thực**: việc chưa chạy được ghi NOT_RUN kèm owner, không ghi PASS; nhãn fixture hay provider luôn hiện; thiếu ở vùng bảo vệ thì ghi gap theo V11 §11.5, không tự mở rộng quyền.

- 2026-10-22: §9 AI Native Loop theo handoff V1.1 (thanhvuong)
