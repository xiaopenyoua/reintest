# Reintest 下一轮实施 Backlog（1:1 对齐 TestSprite）

> 输入：`docs/测试平台功能对齐矩阵.md`、`docs/parity/current-implementation.md`、`docs/parity/runner-slice.md`、`docs/parity/ui-spec.md`。
> 原则：先打通“对话 → 确认 → 计划 → 执行 → 结果”闭环，再做编辑/Auto-Heal/集成；每个切片必须能本地验证。

## 1. Keycloak 真实登录 + `/v1/me`

- Why：所有 API 都需要 Bearer；目前只到 Keycloak 登录页，未验证回调。
- Files：`frontend/src/keycloak.ts`、`frontend/src/main.tsx`、`backend/api/src/auth.ts`。
- Acceptance：浏览器从 `http://172.30.2.108:36013` 登录后回到 `/`，`GET /api/v1/me` 200，返回 user + workspace；刷新仍登录。
- Dep：测试账号（用户名/密码）。

## 2. Chat/SSE 前端接线

- Why：竞品的核心是事件流驱动聊天/工具卡；当前前端是静态 transcript。
- Files：`frontend/src/pages/ProjectPage.tsx`、`frontend/src/app-data.tsx`、`backend/api/src/routes/sessions.ts`。
- Acceptance：发送消息后 `POST /v1/sessions/:id/messages` → SSE 收到 `user_message/run_started/message/tool_start/tool_end/run_finished`；刷新带 `since` 续传；Stop 调 `session.abort`（后续 API）。
- Dep：切片 1。

## 3. Pending action 持久化 + confirm/reject/answer

- Why：竞品“一次只有一张卡在等”；写项目/计划/运行/secret 必须闸门。
- Files：`backend/agent/src/tools.ts`、`backend/agent/src/worker.ts`、`backend/api/src/routes/pending.ts`（新增）、`backend/db/src/schema.ts`。
- Acceptance：
  - 工具 `execute` 插入 `pending_actions`，返回 `details.pendingActionId`；
  - `POST /v1/pending-actions/:id/confirm|reject|answer` CAS；
  - confirmed 执行领域命令后 `session.prompt('[[reintest:pending_result]] ...')` 续跑；
  - 重复 confirm 幂等；composer 在 pending 时禁用。
- Dep：切片 2。

## 4. AskUserQuestion 工具 + 卡片

- Why：对话建项目第一步是结构化提问。
- Files：`backend/agent/src/tools.ts`、`frontend/src/pages/ProjectPage.tsx`、`packages/shared/src/index.ts`。
- Acceptance：Agent 调 `AskUserQuestion` → pending `kind=question`；UI 渲染 options/Recommended/自由文本；回答后继续；答案进入后续 `create_project` 参数。
- Dep：切片 3。

## 5. create_project 提案 + Draft→Created

- Why：竞品“Nothing is created until you click Create Project”。
- Files：`backend/agent/src/tools.ts`、`backend/api/src/routes/projects.ts`、`frontend/src/pages/ProjectPage.tsx`。
- Acceptance：`create_project` pending 卡片显示 “Ready to create {name}”；Review/Create Project/Not Now；确认后事务写 `projects` + `environments`，状态 `draft→created`；Setup 面板更新。
- Dep：切片 3/4。

## 6. Plan IR + proposal/diff/apply

- Why：计划是用例/步骤的自然语言 IR，是执行与 diff 的源头。
- Files：`backend/db/src/schema.ts`、`backend/api/src/routes/plan.ts`（新增）、`packages/shared/src/index.ts`、`frontend/src/pages/ProjectPage.tsx`。
- Acceptance：
  - `GET /v1/projects/:id/plan` 返回 `strategy.categories/cases/steps`；
  - Agent 生成 `plan_proposals` + changes；聊天出现 “N changes to the Test Plan”；
  - Review Changes 显示 +/~/−；勾选/Left out；
  - Apply Only 生成新 `plan_version`；Apply and Run 同时入执行队列；Reject 撤销。
- Dep：切片 3。

## 7. Gitea 代码上下文工具

- Why：复刻竞品“读代码写用例”，不是只把仓库名存起来。
- Files：`backend/agent/src/tools.ts`、`backend/api/src/gitea.ts`、`backend/agent/src/worker.ts`。
- Acceptance：Agent 可调 `gitea_tree`、`gitea_read_file`、`gitea_search_code`、`get_repo_summary`；计划/用例引用具体文件/路由；工具结果按 untrusted data 处理。
- Dep：切片 5。

## 8. execution.run pg-boss + runner adapter

- Why：Midscene runner 已能跑 golden fixture，但未接执行表/队列。
- Files：`backend/runner/src/main.ts`、`backend/runner/src/run-case.ts`、`backend/api/src/queue.ts`、`backend/db/src/schema.ts`。
- Acceptance：创建 execution → 每 case 一个 `execution.run` job → runner 生成临时 Midscene 项目并 `runTestProject` → 写 `execution_case_results/result_steps/artifacts` → `completed_count` 关闭 execution。
- Dep：切片 6。

## 9. Run 结果页 + artifacts

- Why：竞品 Run 页是核心证据面（状态/step/截图/报告）。
- Files：`frontend/src/pages/RunsPage.tsx`（新增）、`backend/api/src/routes/executions.ts`（新增）。
- Acceptance：List 视图显示 Queued/Running/Passed/Failed；点 case 看 step 列表与截图；报告链接可打开；失败步高亮。
- Dep：切片 8。

## 10. Secret 卡片 + 加密注入

- Why：测试账号/API key 不能进模型。
- Files：`backend/api/src/routes/secrets.ts`（新增）、`backend/api/src/crypto.ts`、`backend/agent/src/tools.ts`、`backend/runner/src/*`。
- Acceptance：`request_secret` pending `kind=secret`；UI 输入直达 API；AES-256-GCM 存 `secrets`；模型只见 last4；runner 解密注入环境变量，不写日志。
- Dep：切片 3。

## 11. 工程保障（并行）

- Vitest + `fastify.inject()`：auth、projects、gitea snapshot、sessions/SSE。
- Pi SDK 20 条契约测试（见架构 §7.8）。
- Playwright Test：4 个 UI 页面 + 关键交互。
- Docker Compose：web/api/agent/runner；Nginx 反代 `/api` `/events`。
