# Agent 架构 v2：角色、项目记忆与修复闭环

> 实施日期：2026-12-15
> 范围：Agent 角色分工、项目上下文（记忆）、运行按钮的生成调度、Healer 双入口。

## 1. 角色与权限

| Agent | 职责 | 可写项目上下文 | 可改自然语言用例 | 可写 Python 脚本 |
| --- | --- | --- | --- | --- |
| orchestrator | 对话、意图解析、分派、汇总 | ✅ `write_project_context` | ❌ | ❌ |
| discovery | 浏览真实页面、检查代码仓、返回事实笔记 | ✅ `write_project_context` | ❌ | ❌ |
| planner | 证据 + 用户回答 → 自然语言用例（`propose_test_plan`） | ❌（只读） | ✅ | ❌ |
| generator | 自然语言用例 → Playwright Python 脚本（`save_test_code`） | ❌（只读） | ❌ | ✅ |
| healer | 复盘失败证据，修订**自然语言用例** | 仅提案 `propose_context_entry` | ✅ `propose_test_plan` | ❌ |

内置定义在 `packages/shared/src/agent-defaults.ts`，工具目录在
`packages/shared/src/agent-tools.ts`。提高 `DEFAULT_AGENTS_VERSION` 会把未定制的
内置 Agent 滚动升级到新提示词/工具集。

## 2. 项目上下文（记忆）

`project_context` 表（migration 0024）保存项目级、结构化、可人工编辑的事实：

- 分类：`app_structure`、`auth`、`business_rules`、`test_data`、
  `known_issues`、`repair_lessons`、`conventions`。
- 状态：`active` / `proposed` / `rejected`。只有 `active` 进入模型提示词。
- 写入：
  - orchestrator / discovery 通过 `write_project_context` 写入或按
    `(project, category, title)` 更新 active 条目；
  - healer 只能通过 `propose_context_entry` 写 `proposed`，用户在
    「项目设置 → 上下文」接受后才成为记忆；
  - planner / generator 只读。
- 读取：每轮 `agent.run` 把 active 条目按分类注入系统提示词
  （`backend/agent/src/project-context.ts`，总计上限 8000 字符）；
  codegen 的脚本生成提示词同样注入。
- 人工入口：`GET/POST/PATCH/DELETE /v1/projects/:id/context` 与
  `/context/:entryId/accept`；前端组件
  `frontend/src/components/ProjectContextPanel.tsx`。

不写入密码、token、Cookie 或未经验证的猜测。

## 3. 运行按钮：分类 → 并发生成 → 类就绪 → 资源感知执行

`POST /v1/projects/:id/test-cases/run`（以及单用例 run、plan apply with run）
统一走 `dispatchCasesWithCodegen`（`backend/api/src/run-dispatch.ts`）：

1. **CLASSIFY**（`backend/api/src/scheduling.ts` 的
   `classifyExecutionClasses`）：按资源写入模式、`mutates` 资源族、
   `dependsOn` 依赖 DAG 与分类相似性把用例分成 class；class 元数据写入
   `executions.stats.classes`。
2. **PARALLEL_GENERATE**：每个 class 一个 `codegen.run` 作业，类内按
   `CODEGEN_CASE_CONCURRENCY` 并发；每条脚本生成后立即做语法/结构/定位器/
   fixture 占位符确定性检查（`script-writer.ts`），再对真实环境做一次实跑校验。
   失败只在本类内由 Generator 修复，最多 2 次，不进入 Healer。
3. **CLASS_READY_QUEUE**：某个 class 的所有脚本通过检查后立即派生
   `execution.chain`，不等其他 class。
4. **RESOURCE_AWARE_SCHEDULER**：写同一资源的用例在 class 内按
   `dependsOn`/`orderIndex` 串行；读与写不共享副作用；不同 class 可并发。
   每个用例仍使用独立登录会话，避免共享账号状态。
5. **EXECUTE**：runner 每完成一条用例立即写入 `execution_case_results`，
   SSE 快照随即推送，失败先于整轮结束可见。

## 4. Healer 双入口与准备层

两个入口汇合到同一个准备层（`backend/agent/src/heal.ts`）：

### 修复入口与交互（对齐 TestSprite）

- **入口 A（运行页按钮）**：`POST /v1/executions/:id/heal` 是运行级入口：一次为
  该运行的所有失败用例创建 `heal_runs` 行并入队 `heal.request`。
  - 会话选择规则：请求带 `sessionId` 且该会话 `idle`、没有待处理的
    `pending_actions`、也没有 `awaiting_approval` 的修复 → 复用该会话；
    否则自动新建会话（标题 `修复 · N 条失败用例`）。
  - 前端在复用当前会话时**不跳转**；新建会话时只把 URL 切到
    `…/sessions/<new>/runs/<runId>`，运行页仍在对话旁打开，不会丢掉运行结果。
  - 会话对话里会出现 `user_message` 请求（`让 Agent 修复失败用例：<caseKey>`）。
- **入口 B（对话框）**：orchestrator 先调用 `request_heal`，工具执行同一准备层
  并返回证据包；随后在同一轮调用 Healer。

准备层负责：

| 步骤 | 行为 |
| --- | --- |
| 失败分类 | 确定性规则（`packages/shared/src/heal.ts`）：`generation_error`/`syntax_error` → Generator；`environment_issue` → 检查环境；`likely_flaky` → 重跑确认；`product_defect` → 缺陷报告；`case_intent` → 用户确认；其余 → Healer |
| 轮次预算 | 仅在**一次修复请求内**生效（`budget_key`：一次运行页点击批次，或一条聊天消息对应的 `run_started` turn），同一 `caseResultId + budget_key` 最多 `HEAL_MAX_ROUNDS=2` 个 Healer 回合；只统计 `classification='script_issue'` 记录的最大 `round`。新点击、新消息或新会话都会开启新的预算；Generator 重生成失败不消耗 Healer 预算；超出仅标记本请求的 `escalated` |
| 用例级锁 | `heal_runs_one_active_uq` 保证同一 case result 只有一个 queued/running 修复 |
| 证据包 | 失败字段、执行步骤、元素触碰、原用例、项目记忆、历史修复 |

Healer 只修订自然语言用例；脚本由 Generator 在计划应用后重新生成。
Healer 的修复经验以 `proposed` 上下文提案落库，人工确认后进入记忆。

### 修复验证闭环（先确认，再应用并验证）

1. Healer 完成后，worker 查找本轮新产生的 `proposed` 计划版本；若目标用例的
   语义哈希发生变化，`heal_runs` 进入 `awaiting_approval` 并记录
   `plan_version_id`（**不自动应用**）。没有修订时标记 `completed` 并注明未提交修改。
2. 会话对话里出现计划变更卡片（`plan_proposal` 事件，按钮：查看变更 / 拒绝 /
   仅应用 / **应用并运行 N 条测试**）；卡片未处理时输入框禁用并提示
   「请先处理上方的测试计划变更」。卡片只应用/运行本次实际变更的用例
   （`changedCaseKeys`）。
3. 点击「应用并运行 N 条测试」→ `POST /v1/projects/:id/plan/apply`：归档旧版本、
   应用新版本、创建仅含变更用例的执行，并把对应 `heal_runs` 从
   `awaiting_approval` 链接为 `verifying`（`verify_execution_id` /
   `verify_case_result_id`）。点击「拒绝」→ `plan/reject` 归档提案，相关 heal 行标记
   `skipped`。
4. 验证通过 → `completed`；失败 → `failed`（还有轮次）或 `escalated`（达到上限）。
   读取运行详情时按验证结果惰性对账，不依赖 runner 版本。
5. 脚本生成/编译错误（`generation_error` / `syntax_error`）不需要修改自然语言用例：
   准备层直接创建单用例验证执行并强制重新生成脚本，`heal_runs` 直接进入
   `verifying`，在运行页显示「已交由 Generator 重新生成脚本并验证」。
6. 上一轮验证失败的原始错误（`verificationFailures`）会随下一轮证据包交给
   Healer，避免重复提交同一个错误修订。

### 稳定性与性能约束

- 托管模型的推理默认开启，长推理会让单次调用耗时数分钟甚至耗尽输出预算返回空内容。
  Pi 模型配置把 `thinkingLevel: off` 映射为 `reasoning_effort: "none"`；脚本生成
  直连接口同样显式关闭推理并设置输出上限，避免 210s 超时中止。
- 子 Agent 有超时上限（healer 默认 120s，其余 300s，可用
  `AGENT_HEALER_TIMEOUT_MS` / `AGENT_SPECIALIST_TIMEOUT_MS` 覆盖）；父会话被中止
  时子 Agent 会轮询 `stop_reason=abort_requested` 并一起中止。
- Healer 必须在结束前调用 `propose_test_plan`；否则平台最多追问 2 次，仍未调用则
  以 `healer_no_proposal` 失败结束，避免 Orchestrator 无限重试。
- Orchestrator 对一次 heal 请求只调用一次 Healer；失败时汇报原因，不自动重试。

## 5. 事件与 UI

- 新增 `heal_requested` / `heal_skipped` / `heal_generator_requested` /
  `heal_awaiting_approval` / `heal_verification_started` 会话事件。
- 运行页「让 Agent 看看」是运行级入口：一次修复该运行所有失败用例；失败区域按
  状态汇总（分析中 / 重新生成并验证 / 待你确认 / 已验证 / 未通过 / 未进入 Healer）
  并给出验证运行入口；修复进行中按钮禁用。
- 一次点击 = 一个 heal 批次：会话对话里只追加一条消息（如
  「让 Agent 修复这次运行失败的 6 条用例」）；需要 Healer 时 Orchestrator 只调用
  一次 Healer，多个用例的修订在同一次 `propose_test_plan` 中提交，对话里只出现
  一张计划变更卡片，应用后一起重跑变更用例。
- 设置页新增「上下文」tab，支持新增/编辑/删除/接受/丢弃。

## 6. 验证

```bash
pnpm -r typecheck
pnpm check:agents
pnpm db:migrate
```
