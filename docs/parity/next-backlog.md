# Reintest 下一轮实施 Backlog（1:1 对齐 TestSprite）

> 更新：2026-12-07。pending-action 垂直切片已落地（New Project session-first、AskUserQuestion、create_project pending、confirm/reject/answer、问答/确认卡、composer 锁定），但尚未完成真实 UI 端到端验收；QA 报出的迁移/CORS/幂等/版本/校验问题全部保留为未关闭项。
> 输入：`docs/测试平台功能对齐矩阵.md`、`docs/parity/pm-gap-analysis.md`、`docs/parity/current-implementation.md`、`docs/parity/runner-slice.md`、`docs/parity/ui-spec.md`。
> 原则：先关闭“会阻塞验收”的正确性问题，再打通“确认 → 计划 → 执行 → 结果”闭环；每个切片必须能在本地或测试环境复现验收。

## 0. 本切片已落地（不等同于验收完成）

| 能力 | 代码位置 | 当前状态 | 未完成/待验证 |
|---|---|---|---|
| New Project session-first | `frontend/src/App.tsx`、`backend/api/src/routes/sessions.ts` | 已完成* | 未在真实 UI 从 New Project 重放完整旅程；`+`/`/`/模型仍是死控件 |
| AskUserQuestion | `backend/agent/src/tools.ts`、`frontend/src/components/PendingCard.tsx`、`backend/api/src/routes/pending.ts` | 已完成* | 本轮无活跃 proposed question；历史 live DB 有 answer confirmed 证据；Preview 交互已验证；answers 校验过宽 |
| create_project pending + Draft→Created | `tools.ts`、`pending.ts`、`ProjectPage.tsx` | 已完成* | 当前无 proposed confirm 可现场渲染，卡片仅代码核对；历史 live DB 有 succeeded + effectRef；无 outbox |
| confirm/reject/answer API | `backend/api/src/routes/pending.ts` | 已完成* | 迁移 0001 未应用（P1）；version 双增；CORS 缺 Idempotency-Key；answer 校验 |
| PendingCard + composer 锁定 | `PendingCard.tsx`、`usePendingAction.ts`、`Composer.tsx` | 已完成* | 问答卡与锁定矩阵 Preview 验证；确认卡锁定仅代码核对 |
| 状态映射与 SSE 续传 | `App.tsx`、`Sidebar.tsx`、`app-data.tsx`、`useSessionEvents.ts` | 已完成* | 无 plan proposal 状态；`Last-Event-ID` 头未用；All Projects 仍多为静态 |

## 1. P0 验收阻塞（必须先关闭）

### 1.1 应用迁移 0001 并验证一次一卡索引

- Why：QA 实测运行库 `drizzle.__drizzle_migrations` 只有 0000，`pending_actions_one_proposed_uq` 不存在；一次一卡仅靠应用层 pre-check，23505 回退永远不会触发。
- Files：`backend/db/migrations/0001_pending_one_waiting.sql`、`backend/db/src/schema.ts`。
- Acceptance：`pnpm --filter @reintest/db migrate` 成功；`SELECT indexname FROM pg_indexes WHERE tablename='pending_actions'` 含 `pending_actions_one_proposed_uq`；并发插入两个 proposed 行时第二个收到唯一冲突并转为 isError 工具结果。
- Dep：运行库 `DATABASE_URL`。

### 1.2 补齐 0001 snapshot

- Why：`migrations/meta` 只有 `0000_snapshot.json`；下一次 `drizzle-kit generate` 可能重复生成或失败。
- Files：`backend/db/migrations/meta/0001_snapshot.json`、`meta/_journal.json`。
- Acceptance：journal、SQL、snapshot 三者一致；再次 generate 不产生新 migration。

### 1.3 CORS 允许 `Idempotency-Key`

- Why：confirm/reject/answer 发送该头；跨域部署预检会失败，目前只有同源 Vite 代理可用。QA 已用 OPTIONS 验证。
- Files：`backend/api/src/main.ts`。
- Acceptance：`Access-Control-Allow-Headers` 含 `Idempotency-Key`；跨域 OPTIONS 返回 2xx。

### 1.4 真实 E2E：New Project → Ask → Confirm → Created

- Why：本轮只有历史 DB/事件证据与 Preview 交互，没有一条真实 UI 旅程；确认卡未现场渲染。
- Files：`frontend/src/App.tsx`、`ProjectPage.tsx`、`usePendingAction.ts`、`backend/api/src/routes/sessions.ts`、`pending.ts`。
- Acceptance：
  - 从 New Project 输入 URL → 会话 → Agent 提问 → 回答 → Agent 调 create_project → 出现 “Ready to create” 卡 → Create Project → Draft 变 Created；
  - 确认前不存在 created 项目；确认后恰好 1 项目 1 环境；重复 confirm/双击/刷新不重复；
  - 刷新/第二设备恢复同一张卡，且不重复跑 Agent；
  - 有 pending 时确认卡整行禁用；问答卡自由回答、Send 禁用；
  - 拒绝后 Draft 保持 Draft，Agent 继续追问。
- Dep：1.1、1.3、可写测试 workspace。

### 1.5 关闭 resume 竞态 / 无 outbox

- Why：confirm/reject/answer 先提交事务再 enqueue；并发重复请求可能二次 resume；enqueue 失败时效果已提交但 pending_result 未送达。
- Files：`backend/api/src/routes/pending.ts`、`backend/api/src/queue.ts`、`backend/agent/src/worker.ts`。
- Acceptance：事务内先 claim resume（或 outbox 行），只有 claim 成功的请求 enqueue；重复请求读到 stored response 但不再 enqueue；enqueue 失败可由重试/巡检补齐。
- Dep：1.4 的并发测试。

### 1.6 统一 version 语义

- Why：confirm 在 executing 与 succeeded 各 +1（live DB 为 v2），reject/answer 只 +1；比较 version 的客户端行为不一致。
- Files：`backend/api/src/routes/pending.ts`。
- Acceptance：只在终态递增，或明确文档化并在客户端统一；CAS 仍以 status='proposed' 为准。

### 1.7 收紧 answer 校验

- Why：带 freeText 时，answers[qid] 可写入非选项 label；契约要求 answers 值必须是选项。
- Files：`backend/api/src/routes/pending.ts`。
- Acceptance：answers 值始终校验 label；自由文本只放 `freeText`；非法返回 422。

### 1.8 拍板问答卡 Next 语义

- Why：当前 Next 只要求“当前题已答”，最终 Answer 要求全部题已答；任务文本曾要求 Next 在全部答完前禁用。Preview 行为已按前者验证，需产品确认以哪个为准。
- Files：`frontend/src/components/PendingCard.tsx`。
- Acceptance：选定一种并补一个 UI 测试；若选严格模式，改 `Next` 的 disabled predicate 为 `!allAnswered`。

### 1.9 Preview confirm 卡与真实环境恢复

- Why：Preview mock 只种 `mockQuestionPending`，确认卡无法在预览复现；刷新后 Setup 无 GET environments，baseUrl 丢失。
- Files：`frontend/src/data/mock.ts`、`frontend/src/pages/ProjectPage.tsx`、`backend/api/src/routes/projects.ts`。
- Acceptance：Preview 可渲染 confirm 卡并点击；新增 `GET /v1/projects/:id/environments`（或项目详情含环境）后，刷新 Setup 能恢复 baseUrl。

### 1.10 Draft 清理策略

- Why：放弃的 New Project 会话会留下永久 Draft；当前无删除/归档。
- Files：`backend/api/src/routes/projects.ts`、`backend/api/src/routes/sessions.ts`、`backend/db/src/schema.ts`。
- Acceptance：定义并实现“无人访问 N 天自动归档/删除”或显式 Delete；Draft 不计入 created、不可运行。

## 2. Plan IR + proposal/diff/apply

- Why：计划是测试生命周期的核心可审资产；当前 Plan tab 仍为空/mock。
- Files：`packages/shared/src/index.ts`、`backend/db/src/schema.ts`、`backend/api/src/routes/plan.ts`（新增）、`backend/agent/src/tools.ts`、`frontend/src/pages/ProjectPage.tsx`。
- Acceptance：
  - `GET /v1/projects/:id/plan` 返回 `strategy.categories/cases/steps`；
  - Agent 生成 proposal（pending 或独立表），聊天出现 “N changes to the Test Plan”；
  - Review Changes 显示 +/~/−；勾选/Left out；Apply Only 生成新 plan_version；Apply and Run 入执行队列；Reject 撤销；
  - 计划字段含 title、priority、description(pass criterion)、step action/assertion、caseKey、hash。
- Dep：pending 闸门（已具备）。

## 3. Gitea 代码上下文工具

- Why：复刻“读代码写用例”；当前只有 4000 字符快照摘要。
- Files：`backend/agent/src/tools.ts`、`backend/agent/src/policy.ts`、`backend/api/src/gitea.ts`、`backend/agent/src/worker.ts`。
- Acceptance：Agent 可调 `gitea_tree`、`gitea_read_file`、`gitea_search_code`、`get_repo_summary`；工具结果按 untrusted data 处理；计划/用例引用具体文件/路由。
- Dep：repo snapshot。

## 4. execution.run pg-boss + runner adapter

- Why：Midscene runner 已能跑 golden fixture，但未接执行表/队列；pending 闸门不能替代执行。
- Files：`backend/runner/src/main.ts`、`backend/runner/src/run-case.ts`、`backend/api/src/queue.ts`、`backend/db/src/schema.ts`。
- Acceptance：创建 execution → 每 case 一个 job → runner 生成临时 Midscene 项目并执行 → 写 `execution_case_results/result_steps/artifacts` → `expectedCount` 到齐关闭；重复 Apply/Run 不重复。
- Dep：Plan IR。

## 5. Run 结果页 + artifacts

- Why：竞品 Run 页是核心证据面（状态/step/截图/报告）。
- Files：`frontend/src/pages/RunsPage.tsx`（新增）、`backend/api/src/routes/executions.ts`（新增）。
- Acceptance：List 视图 Queued/Running/Passed/Failed/Blocked；case → step 列表 → 截图/HTML；失败步高亮；基础失败分类 product/test/environment；2–3 秒轮询或 SSE，刷新可恢复；passed 无 step log 标 unverified。
- Dep：执行编排。

## 6. Secret 卡片 + 加密注入

- Why：测试账号/API key 不能进模型。
- Files：`backend/api/src/routes/secrets.ts`（新增）、`backend/api/src/crypto.ts`、`backend/agent/src/tools.ts`、`backend/runner/src/*`。
- Acceptance：`request_secret` pending `kind=secret`；UI 输入直达 API；AES-256-GCM 存 `secrets`；模型只见 last4；runner 解密注入，不写日志。
- Dep：pending 闸门（已具备）。

## 7. 探索可见性与项目记忆

- Why：Agent 对应用知识几乎为零；计划质量无法达到可审标准。
- Files：`backend/agent/src/worker.ts`、`backend/agent/src/tools.ts`、`backend/db/src/schema.ts`、`frontend/src/pages/ProjectPage.tsx`。
- Acceptance：Exploration tab 显示真实代码读取与 notes；brain notes 落库并在新会话 system prompt 注入；App parts / known failures / What counts as correct 三类结构；云浏览器直播可后置。
- Dep：Gitea 工具。

## 8. UI 真实数据化

- Why：All Projects 搜索/筛选/排序/分页多为静态；项目左栏多数 tab 不可点；Plan 面板 mock。
- Files：`frontend/src/pages/ProjectsPage.tsx`、`frontend/src/components/Sidebar.tsx`、`frontend/src/pages/ProjectPage.tsx`。
- Acceptance：真实项目数据渲染列/间距/空态；搜索/筛选/排序/分页可用；项目左栏 tab 可切换；无 mock 数据泄漏到真实模式。
- Dep：各后端 API。

## 9. 工程保障（并行）

- Vitest + `fastify.inject()`：auth、projects、gitea snapshot、sessions/SSE、pending confirm/reject/answer（CAS、幂等、并发、成员权限）。
- Playwright/Midscene E2E：New Project → Ask → Confirm → Created；Plan → Apply → Run。
- Docker Compose：web/api/agent/runner；Nginx 反代 `/api` `/events`。
- 验收口径：脚本化 E2E 通过才算完成，不以截图相似度或“页面存在”判定。

## 本轮已完成（2026-12-07 下午）

- New Project → AskUserQuestion（4 个模型生成问题）→ create_project 确认 → Draft→Created → resume：真实 UI 全链路通过。
- Pending action 迁移/唯一索引已应用；CORS 已加 `Idempotency-Key`。
- Agent 控制右侧面板：`control_panel` 写 `panel_state`；前端自动切 Setup/Exploration/Plan 并展开/收起。
- 项目上下文：`get_project_context` 读取项目/环境/仓库摘要/已有计划用例；Agent 在提问/提案前调用。
- Plan 提案：`propose_test_plan` 写 plans/plan_versions/test_cases/test_case_steps；`GET /v1/projects/:id/plan`；Plan tab 显示真实分组/步骤/勾选。
- 重复覆盖检测：同一项目再次请求“首页标题”时，Agent 识别 plan v1 已含标题断言，给出“新增独立用例 / 从现有用例拆分 / 先看现有用例”三选项；选拆分后生成 plan v2（3 条）。
- 中文 UI 文案 + Agent 默认中文回复 + 右侧 panel 顶栏图标/展开按钮对齐。

## 下一步（按优先级）

1. **Plan Apply/Reject + diff**：把 proposed plan 变 active version；“N changes” 卡片、计数/用例级 diff、Apply Only/Apply and Run/Reject。
2. **execution.run**：Apply and Run 入队，runner 按 plan 生成 Midscene YAML，写 execution_case_results/result_steps/artifacts。
3. **Runs 证据页**：case 状态、step 截图/HTML、失败步高亮、基础失败分类。
4. **Test Cases / Test Runs / Insights 页面**：接真实 plan/execution 数据，去掉空导航。
5. **Gitea 工具**：`gitea_tree/read_file/search_code` 注册给 Agent，计划引用源码。
6. **Secret 卡片**：request_secret + AES-GCM + runner 注入。
7. **Draft 弃置清理 / 刷新恢复**：GET environments、确认卡 mock、双击/409 回归。

## 本轮后半段已落地（执行/运行页）

- Plan Apply Only / Apply and Run：`POST /v1/projects/:id/plan/apply`，active version 更新、execution + case results 创建。
- `execution.run` pg-boss worker：生成临时 Midscene config + case YAML，`runTestProject` 执行，写 case 状态与 report artifact，`completedCount` 到齐后 execution=completed。
- Runs 列表/详情页：2.5s 轮询，显示状态/进度/用例失败分类/HTML report 路径。
- 实测：Apply and Run 创建 2 个 case job；两 case 因旧断言与 example.com 当前内容不符而 failed；execution 正确 completed（2/2），report artifact 落库。

## 接下来

1. **Step 证据**：解析 Midscene per-attempt result，写 `result_steps` + 截图/HTML，Run 详情展开每步。
2. **Run 确认卡/环境选择**：把 Apply and Run 拆成 pending run 卡，支持 environment/Not Now。
3. **Test Cases / Insights 页面**：接真实 plan/execution 数据。
4. **Plan diff/卡片**：N changes、勾选 Left out、Reject/Apply 卡片（当前仅面板按钮）。
5. **Draft 刷新恢复 / 双击 409 / 弃置清理**。

## 本轮新增完成（Step 证据）

- Runner 解析 Midscene `attempts[].resultFile`，写 `result_steps`（node/status/action/duration）。
- Runs 详情按 case 展开 step 列表，失败步可定位。
- 实测 execution e63705ee：4/4 完成，9 条 step 落库；详情页显示 `aiAct/aiAssert` 步骤与失败原因。

## 本轮新增完成（Gitea 代码上下文）

- Agent 工具：`get_repo_summary`、`gitea_tree`、`gitea_read_file`、`gitea_search_code`。
- 真实会话实测：读取仓库摘要/文件树，逐个读 README.md/main.go/Dockerfile，并引用源码说明技术栈与“无 Web 路由”的结论。
- 权限：Gitea token 只在服务端 env，不下发前端。

## 2026-12-09 更新（迁移与运行器）

- 数据库已实际包含全部 28 张 public 表；`pending_actions_one_proposed_uq` 存在。
- 迁移顺序已修复：`meta/_journal.json` 现包含 0000–0013（缺 0006 为历史编号空缺），
  0001 已改为 `IF NOT EXISTS`；当前库与全新空库均验证 `drizzle-kit migrate` 成功，
  `drizzle.__drizzle_migrations` 记录 13 条。
- 生成链已加最新快照（0013）：`drizzle-kit generate` 报告 “No schema changes”。
- Runner 已由 Midscene 替换为 Playwright + Python LLM Agent（见 `runner-engine.md`）。
