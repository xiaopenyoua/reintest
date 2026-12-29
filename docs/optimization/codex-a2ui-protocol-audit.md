# Codex App Server 与 A2UI 协议使用审计（2026-12-28）

## 目标复述

用户要的是一个**通用 Web 应用端到端测试生成平台**，不是某个站点专用脚本集合。Codex App Server 是 Agent Runtime（负责模型循环、线程/回合、工具调用与上下文恢复），A2UI 是 Agent 与用户之间的声明式交互界面协议（选择、摘要、审阅、进度卡片）。审计目标是确认两处协议集成没有“看起来能用、实际用法不对”的问题：字段名/枚举/握手/恢复/取消/工具结果格式/渲染器组件是否严格符合官方文档与源码，避免协议误用导致 Agent 能力、交互能力或可观测性被浪费。随后所有优化（提量、提质、提速、覆盖深度广度）必须用真实实验数据判断，不能伪造数据或为单一测试站点写专项规则。

## 官方依据

- 本机 Codex CLI `0.164.0-alpha.11.1`：`codex app-server generate-json-schema` 生成的协议 schema、`codex features list`、`codex app-server --strict-config --print-startup-config`。
- `openai/codex` 仓库 `codex-rs/app-server/README.md`、`app-server-protocol` schema、`sdk/typescript/src/appServer.ts`。
- A2UI v1.0 协议文档 `specification/v1_0/docs/a2ui_protocol.md`、`specification/v1_0/json/{agent_to_renderer,common_types}.json`、`catalogs/basic/v1/catalog.json` 与官方 43 个 basic 示例。

## 发现的问题与修复

### Codex App Server

| 问题 | 官方要求/风险 | 修复 |
|---|---|---|
| `initialized` 通知携带 `params:{}` | 官方 ClientNotification schema 仅要求 `method`，SDK 发送无 params 的消息 | `notify()` 支持省略 params，调用改为 `app.notify("initialized")` |
| `thread/resume` 未排除历史回合 | 官方 schema/文档建议 `excludeTurns: true`，否则恢复响应携带全部历史，浪费内存/延迟且与新分页历史不兼容 | resume 请求增加 `excludeTurns: true` |
| `turn/started` 未捕获 turnId | `turn/start` 响应返回前若需要 steer/interrupt，`turnId` 为空导致取消无效；通知本身已带 `turn.id` | 从 `turn/started` 捕获并校验 threadId，补齐 `activeTurn.turnId` |
| `turn/completed` 直接清空 activeTools | 中断/异常结束时未完成的工具没有 `tool_execution_end`，前端步骤会永久停在运行中 | 结束前为所有未完成工具补发 `tool_execution_end`（带中断原因）并收尾 reasoning |
| `abort()` 立即 resolve，不等 Codex 确认中断 | Codex 进程可能仍持有 running turn，或后台工具继续运行 | 发送 `turn/interrupt` 后等待 `turn/completed`（5s 超时兜底），再收敛状态 |
| `item/tool/requestUserInput` 返回 `{answers: []}` | 官方 `ToolRequestUserInputResponse` 要求 `answers` 是 questionId→answer 的 map，不是数组；非法响应会导致 Codex 解析失败 | 改为合法空 map `{answers: {}}`（平台自己的提问走 A2UI AskUserQuestion） |
| 未处理 `mcpServer/startupStatus/updated` | MCP server 启动失败/取消时 runtime 静默，模型可能没有工具却继续探索 | 监听 reintest MCP 状态；failed/cancelled 时记录错误、中断当前 turn，并在 `turn/completed` 以明确错误 reject；ready 时清除 |
| MCP `initialize` 无脑回显客户端 protocolVersion | MCP 规范要求服务器回复自己支持的版本，而非任意请求版本 | 仅回显支持的 `2025-06-18`/`2025-03-26`，否则返回服务端支持版本 |
| 配置未做官方严格校验 | 字段名/feature 名拼错会静默失效（例如工具禁用、MCP 配置不生效） | 用 `--strict-config --print-startup-config` 验证当前 config.toml 模板，exit=0；启动烟测确认 app-server 连接 MCP、工具列表可见 |
| MCP `tools/call` 不支持取消 | 用户停止或 turn/interrupt 时进行中的工具调用无法中止，停止按钮响应慢 | `mcp-server.ts` 跟踪 `id → AbortController`，处理 `notifications/cancelled`，把 signal 传入工具并 race 取消；烟测慢工具 209ms 内返回取消 |

验证：`pnpm test` 通过；独立烟测启动真实 Codex app-server + Reintest MCP server，完成 `initialize → initialized → thread/start → mcpServerStatus/list`，返回 MCP 状态 `connected`、工具 `["ping"]`、无启动错误。

### A2UI

| 问题 | 官方要求/风险 | 修复 |
|---|---|---|
| `render_a2ui` 只校验顶层消息结构，不校验 catalog/组件/属性 | 模型实际输出过 `catalogId:"basic"`、`variant:"h2"`、`usageHint`、`alignment`、动态 `Button.variant` 等非法内容，严格 A2UI renderer 会拒绝或显示错误 | 在 shared 新增 `validateA2UIMessages`：校验 catalogId、组件白名单/必填字段/枚举/未知属性、ChildList、Action、DataBinding、@checks、updateDataModel 必带 value、重复 createSurface、root 约束等；`render_a2ui` 先严格校验，返回可执行错误 |
| `buildQuestionA2UI` 使用不存在的 `Text.variant:"title"` 与动态 `Button.variant` | 不符合 Basic Catalog v1 schema | 改用官方 `ChoicePicker`（字符串数组绑定）与 `TextField`；提交按钮使用字面量 variant |
| 旧 A2UI 渲染器仅实现少数组件且属性名偏离官方 | Tabs/Modal/Slider/DateTimeInput/Icon/Video/AudioPlayer 不可用；ChoicePicker 语义错误；Row/Column 对齐值未转换；Text 不渲染 Markdown；Image 使用错误 alt 字段 | 重写 `frontend/src/components/A2UI.tsx`：完整支持 Basic Catalog 组件、Markdown 文本、justify/align、weight、ChoicePicker 单选/多选与 filter、TextField 各 variant、@checks 错误展示、媒体 URL 安全校验、Tabs/Modal 交互、模板列表相对/绝对路径作用域 |
| Action 回路信息不完整 | 官方 action 包含 timestamp、catalogId、sourceComponentId、context；sendDataModel 时需带数据模型 | 生成 action 时补齐字段；`sendDataModel:true` 时在 action metadata 附带 `a2uiRendererDataModel`；ProjectPage `[A2UI action]` 序列化完整字段 |
| AskUserQuestion 提交无法处理数组答案 | ChoicePicker 绑定的是字符串数组 | `PendingA2UIQuestions` 统一归一化单选/多选数组答案 |
| 工具说明未给出官方 schema | 模型只能猜属性名，导致能力误用 | 工具 description 注入官方 Basic Catalog v1 规则摘要；orchestrator A2UI 指引同步更新，`DEFAULT_AGENTS_VERSION` 升至 70 |

验证：`validateA2UIMessages` 验证官方 `catalogs/basic/v1/examples` 下 **43/43** 示例全部通过；错误样例能准确报出 catalogId/unknown property/variant/enum 等问题；`buildQuestionA2UI` 生成的 AskUserQuestion 消息通过严格校验；`pnpm test`（含全仓 typecheck、check:agents、API plan tests）通过。

## 仍保持的边界

- 仍采用 MCP 工具桥接而不是 Codex experimental `dynamicTools`：本机生成 schema 的 `ThreadStartParams` 未暴露该实验字段，而 MCP 路径已由真实 app-server 烟测确认可连接并发现工具。
- A2UI 的 `callRendererFunction`/`agentFunctionResponse` 未实现；如模型发送会被严格校验明确拒绝并提示使用受支持消息类型，不会静默渲染错误 UI。
- A2UI 渲染器已实现常用校验/格式化函数（required、regex、email、length、numeric、and/or/not、formatString、formatNumber、formatCurrency、formatDate、pluralize）；`openUrl` 等需要用户激活的系统函数仍由宿主按需扩展。
- 旧历史会话中已写入的非法 A2UI 记录仍由宽松 `applyA2UIMessages` 渲染以保持兼容，新工具调用走严格校验。
