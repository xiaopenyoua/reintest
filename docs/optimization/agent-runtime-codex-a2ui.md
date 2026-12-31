# 测试生成 Agent Runtime：Codex App Server + A2UI（2026-12-24）

> ⚠️ **历史档案**：本文写于 2026-12-24，描述当时的旧多 Agent 架构（discovery / planner / healer / Evidence Brief 等）。这些组件已于 2026-12-30 移除，现行架构以仓库根 `AGENTS.md` §1.1/§1.2 为准。本文仅保留历史研究与决策价值，不代表现行实现。
>
> 文中 CODEX_HOME 每会话隔离拓扑、multi_agent 关闭、token 预算数值（16384/100000）均已被 2026-12-30 改造推翻；现行事实见 `codex-app-server-usage-audit-20261230.md` 与 AGENTS.md §1.2。

## 结论与背景

用户确认此前“将 Pi Agent SDK 换成 Claude Code SDK”的说法需更正：生成用例阶段的 Agent runtime 改用 **Codex App Server**。竞品录屏分析仍成立：TestSprite 生成用例阶段是单 Agent 工作循环（一个对话流、右侧 Live 浏览器 + Exploration Notes），不是固定多 Agent 流水线。Reintest 保留的测试生成单 Agent 循环不变，只替换底层执行 runtime。

## Codex App Server 集成

- 入口：`backend/agent/src/agents/codex-runtime.ts`，唯一 runtime 为 `codex`；Pi runtime、Pi 模型配置与 `@earendil-works/pi-coding-agent` 依赖已全部移除，工作区工具由本地 `workspace-file-tools.ts` 实现。
- 二进制：`REINTEST_CODEX_BIN` / `CODEX_BIN` / `~/.codex/plugins/.plugin-appserver/codex-cli/bin/codex` / PATH `codex`。
- 每会话隔离 `CODEX_HOME`（`SESSION_DIR/codex/<sessionId>`），运行时生成 `config.toml`：
  - `model_provider=reintest`，`base_url=$LLM_BASE_URL`，`wire_api="responses"`，`env_key="LLM_API_KEY"`（网关 `/responses` 已验证可用）；
  - `approval_policy="never"`、`sandbox_mode="read-only"`、`web_search="disabled"`、`project_doc_max_bytes=0`；
  - 关闭 shell/unified_exec/shell_snapshot/view_image/multi_agent/computer_use/browser_use/apps/plugins 等内置能力，避免绕过平台最小权限工具；
  - `[mcp_servers.reintest]` 指向进程内 MCP Streamable HTTP 服务，`default_tools_approval_mode="approve"`。
- 工具桥接：`runtime-tools.ts` 组装平台工具 + 工作区工具（read/grep/find/ls/bash）+ 委派工具；`mcp-server.ts` 暴露 `initialize` / `tools/list` / `tools/call`。工具执行沿用 `toolCallGate`（预算/缺口闸门）、路径白名单、凭据脱敏。
- 协议映射：`thread/start`（或 `thread/resume` 续接 `runtimeSessionId`）→ `turn/start`；`item/started`/`item/completed` 的 `mcpToolCall` 映射为 `tool_execution_start/end`（保留真实 toolCallId、参数、耗时、错误与结果内容）；`item/agentMessage/delta` + `item/completed` 生成 `message_delta`（节流持久化）与 `message_end`；`item/reasoning/*`（`summaryTextDelta` / `textDelta` / `reasoning` item）映射为 `activity` thinking 事件（start/delta/end），前端在对话栏实时展示当前活动、思考过程与已用时间；`turn/completed` 生成 `agent_settled` 并结束 `prompt()`；`turn/steer` → `steer`，`turn/interrupt` → `abort`。
- 持久化：`agent_sessions.runtime='codex'`，`runtime_session_id` 存 Codex threadId；数据库约束迁移 `0034_agent_runtime_codex.sql` 允许 `pi/codex/claude-code`（保留旧值兼容滚动升级）。

## 探索时间约束

- 移除 discovery 与 orchestrator 的固定墙钟硬超时：默认 `timeoutMs=0`（不启用硬时间限制）；仍可用 `AGENT_SPECIALIST_TIMEOUT_MS` / `AGENT_ORCHESTRATOR_TIMEOUT_MS` 显式覆盖。
- 用探索预算约束防无限探索：
  - orchestrator 单 Agent：默认最多 400 次探索工具调用（`AGENT_BUDGET_MAX_EXPLORATION_CALLS_ORCHESTRATOR`），66% 时通过 `steer` 提醒收敛范围；
  - discovery 子 Agent：默认最多 300 次（`AGENT_BUDGET_MAX_EXPLORATION_CALLS`）；
  - 达上限只阻断探索类工具，仍放行 `write_exploration_notes` / `read_exploration_notes` / `save_evidence_brief` / `create_test_cases` / `update_test_cases` / memory 写入等收尾工具；
  - 读取 `SKILL.md` 不计入探索调用预算。

## Google A2UI v1.0 交互

- 协议实现：`packages/shared/src/a2ui.ts` 提供 v1.0 消息类型、数据模型 JSON Pointer 更新、动态绑定解析、`applyA2UIMessages` reducer 与 question bundle 解析。
- AskUserQuestion 集成：`backend/agent/src/a2ui.ts` 将问题转为 Basic Catalog 的 A2UI surface（Column/Card/Text/Button/TextField、action event、dataModel），写入 pending action 的 `display.a2ui`。前端 `frontend/src/components/A2UI.tsx` 通用渲染器负责渲染，选项点击/自由文本通过 A2UI 数据模型与 action 解析后继续走现有 `/pending-actions/:id/answer` 审批链路。
- 通用交互工具 `render_a2ui`：测试生成单 Agent 与 planner 可提交 `createSurface/updateComponents/updateDataModel/deleteSurface`，服务端校验后写入 `a2ui` 会话事件，前端在对话流中渲染 surface；用户点击按钮 action 以 `[A2UI action]` 消息回到 Agent。
- 设计约束：只发送声明式 JSON，不发送可执行客户端代码；客户端只渲染 Basic Catalog 组件子集。

## 验证

- 单元/构建：`pnpm --filter @reintest/shared typecheck`、`pnpm --filter @reintest/agent typecheck`、`pnpm --filter @reintest/web typecheck`、`pnpm check:agents`。
- 实测：Codex runtime 直连 echo 工具（tool_start/tool_end/message_end/agent_settled、thread/session 文件持久化）；UI 端 AskUserQuestion 生成 A2UI 表单、多题填写/提交、pending answer 入库并触发 Codex `thread/resume` 继续执行；随后进入浏览器探索流程。


## Browser Use 探索浏览器集成

- 默认探索浏览器能力从原生 CDP 切换到 Browser Use 1.0：`backend/agent/scripts/browser_use_bridge.py`（Browser + 持久 Python Repl，提供 `js/cdp/click_at_xy/type_text/press_key/scroll/screenshot`，结果经文件回传避免输出截断）+ `backend/agent/src/browser-use.ts`（实现 `CdpLike` 适配器）。
- `browser.ts` 保留原有 snapshot/ref、安全写入守卫（owned markers/created urls）、截图与 `browser_step` 事件，只替换底层传输；实时帧用轮询 `Page.captureScreenshot` 写 `live.jpg`。
- 配置：`REINTEST_EXPLORATION_BROWSER=browser-use`（默认）或 `cdp` 回退；Browser Use bridge 启动失败时自动回退 CDP；`REINTEST_BROWSER_USE_PYTHON` 可指定 Python。
- 冒烟验证：open/read + `clickBrowserRef` + `typeBrowserRef`（Input.insertText 经 browser-use CDP helper）均通过；UI 端实测 Browser Use 进程被 worker 调用，探索正常推进且 `live.jpg` 更新。
- LLM 输出预算：Codex 经本机回环代理访问 `LLM_BASE_URL`，对没有 `max_output_tokens` 的 Responses 请求注入 `CODEX_MAX_OUTPUT_TOKENS`（默认 16384），避免网关默认 4096 导致长推理+工具调用返回 `Incomplete response returned, reason: max_output_tokens`；代理只监听 127.0.0.1 并透传 Authorization。
- Codex 配置补充：默认 `model_reasoning_effort="low"`（网关 Responses API 支持 `reasoning.effort=low`；low 保留规划推理，实测 echo 调用 2.6s；可用 `CODEX_REASONING_EFFORT` 覆盖）；`model_context_window=1000000`、`model_auto_compact_token_limit=100000`，避免长探索上下文膨胀。
