# TestSprite 一页摘要

**它是什么**：AI 驱动的端到端测试平台。把测试包装成加入项目的 QA Agent：自然语言下达目标 → 探索真实应用 → 生成可审阅的测试计划 → 生成 Playwright/requests 代码 → 云端执行 → AI 归因 → CI/定时持续回归。

**核心架构一句话**：LLM 产出提案性 artifact（计划、代码、判定、分析）；确定性服务负责校验、提交、执行、计量。TestSprite 项目/计划/运行/密钥写入与 credits 花费经 typed tool + 人工确认闸门；执行面（队列、云沙箱、SSE、结果聚合）是确定性的。

## 两个关键机制

**1. 对话式创建项目**
- 会话是事件溯源日志（`seq/lastSeq`），通过 `/agent/sessions/{id}/stream` SSE 增量推送；关闭页面后可从游标恢复。
- Agent 是 tool-use 循环，工具包括 `read/grep/write/bash/web_fetch` + `create_project/ts_commit/ts_run/ts_secret/ts_connect/AskUserQuestion` 等领域工具。
- 先侦察（bash/浏览器）→ `AskUserQuestion` 结构化三问（登录/环境/资料）→ `create_project` 生成提案。
- 有副作用的工具**不直接执行**：服务端创建 pending action，会话进入 `idle + requires_action`，前端显示 "Ready to create" 卡片；用户 confirm（可带 overrides）后才调用 `POST /v3/project` 落库。
- 项目记忆是 `/brain/notes.md`：按主题 + `keywords:` 分节的 markdown，跨 session 共享。

**2. 对话式创建测试计划**
- 输入统一资源化：PRD/文档（`strategy-parse` 异步解析）、代码仓、Issue、Figma、爬取页面、Agent 探索、API 文档（`discover-apis`）。
- `POST /v3/project/{id}/test-strategy` 生成 `strategy`（use case 分类 + caseKeys）与 `cases`（title/priority/description + 自然语言 action/assertion steps）。
- Agent 用 `ts_dump` 导出 → `read/write/edit` 修改 → `ts_commit` 提交为**提案**；live plan 不变。
- Plan tab 三层 diff（计数/用例/步骤词级）；用户勾选/编辑后 Apply，前端只提交变更给 `apply-plan-edits`。
- 代码按需生成：Python + Playwright（UI）或 requests+pytest（API），带 `@@ts-step` 行级映射与 `VAR_{key}` 环境占位符；生成后验证，不过则标 Failed。
- 判定是双层：Playwright 断言 + AI judge 对照 pass criterion。

## 关键判断

- **最值得学**：副作用闸门、计划/代码分离、事件溯源会话、项目级记忆、三层 diff、`@@ts-step` 证据链。
- **最大风险**：多真相源漂移（plan/generated code/recorded steps/actual steps）、LLM 误判、pass 缺 step log、credits 成本不透明。
- **文档与实现不一致**：API 发现路径、Map View 形态、sync/async Playwright、Run Behavior 选项。

完整报告：`TestSprite-竞品拆解.md`（含 JSON 字段、接口清单、实测案例、证据锚点与置信度）。
