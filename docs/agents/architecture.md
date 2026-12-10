# Agent 编辑与实时调度：技术探索与架构落地

> 日期：2026-12-09  
> 范围：`/settings` 的 Agent 编辑器、会话右侧面板的实时 Agent 调度 tab、底层 Agent 运行时改造。  
> 前置约束：不破坏现有 5 个内置 Agent 的行为；保留现有自动化测试能力，并新增可重复执行的检查。

## 1. 结论

采用 **Postgres 作为 Agent 注册表 + 每轮编译配置 + 单一 RuntimeSession 适配器 + 从 `session_events` 投影调度图** 的方案：

- 只保留 **Pi Agent SDK** 一个运行时；`agents` 表（workspace 级）保存 soul、工具、子 Agent、**每个 Agent 自己的 model**、版本与启停；内置 5 个 Agent 由 `packages/shared/agent-defaults.ts` 幂等种入。
- 每轮 `agent.run` 开始时读取并编译配置；`agent_sessions.agent_snapshot` 记录本轮实际生效的完整配置（含 soul/model/source/configHash），仅作审计。
- **模型解析**：`agent.model ?? LLM_MODEL`。主 Agent 和每个子 Agent 各自使用自己的 model；子 Agent 由 `run_specialist` 拉起时不会继承主 Agent 的模型。
- **动态模型目录**：服务端从 `LLM_BASE_URL` 请求 `/v1/models`，把模型列表提供给编辑器；获取失败时回退到 `LLM_MODEL` + 手输。Pi 官方配置仍是 `models.json`，由 `.env` 的 `LLM_BASE_URL/LLM_API_KEY/LLM_MODEL` 在运行时生成。
- 子 Agent 委派由平台自己的 `run_specialist` 工具承载；子 Agent 限一层，工具自动裁剪。
- 实时调度图不新增事件总线或 `agent_runs` 表：新增 `agent_run_started/finished`，并在 `tool_start/tool_end/message` 上标注 `agentKey/agentRunId/depth`；前端用纯函数 `parseDispatch` 从 SSE 事件流派生两层 React Flow 图。
- 所有改动为加法迁移（0017 agents + agent_sessions 列；0018 约束检查），部署顺序必须是 `pnpm db:migrate` → API/Agent。

## 2. 开源项目探索（41 个）

研究覆盖 6 个方向、41 个项目；下表是直接影响本方案的结论，完整证据见各项目官方文档/GitHub。

### 2.1 图与多 Agent 编排引擎

| 项目 | 借鉴点 |
| --- | --- |
| [LangGraph](https://github.com/langchain-ai/langgraph) + LangGraph Studio | 显式图（节点/边/条件边）+ durable checkpoint；调度 UI 从同一事件流派生，而不是维护第二套状态。 |
| [CrewAI](https://github.com/crewAIInc/crewAI) | 每个 Agent 是版本化配置行（role/goal/backstory + 工具 + allow_delegation），适合 Agent 编辑器。 |
| [Microsoft AutoGen](https://github.com/microsoft/autogen) / [AG2](https://github.com/ag2ai/ag2) | TeamState/写前日志式的可序列化运行快照；事件按 agent/channel 归属，映射到 `session_events`。 |
| [Semantic Kernel](https://github.com/microsoft/semantic-kernel) | OrchestrationHandoffs 把委派关系做成持久化的 (source, target, description) 白名单。 |
| [Google ADK](https://github.com/google/adk-python) | 每一步是带 author/branch/transfer 信息的 Event，可由事件重建调度树。 |
| [Haystack 2.x](https://github.com/deepset-ai/haystack) | Pipeline 的显式 connect + 类型校验；工具白名单按运行裁剪。 |

### 2.2 声明式 Agent 平台

| 项目 | 借鉴点 |
| --- | --- |
| [Dify](https://github.com/langgenius/dify) | Agent/工作流是版本化 DSL；编辑器与运行时共享同一份图文档。 |
| [Flowise](https://github.com/FlowiseAI/Flowise) | 每个 Agent 节点声明自己的授权工具列表与 checkpoint/resume。 |
| [n8n](https://github.com/n8n-io/n8n) | 工具与子 Agent 都是指向 Agent 节点的 typed edge，一份边集同时驱动运行时和 UI。 |
| [Langflow](https://github.com/langflow-ai/langflow) | “组件或 Agent 作为带 schema 的工具”统一了 `run_specialist` 与普通工具的调用契约。 |
| [Mastra](https://github.com/mastra-ai/mastra) | typed Agent record + agents-as-tools + runId/step/tool 事件；Studio 直接消费事件。 |
| [VoltAgent](https://github.com/VoltAgent/voltagent) | 每个委派事件带 `subAgentId/subAgentName`，前端可正确归属。 |

### 2.3 持久执行与队列

| 项目 | 借鉴点 |
| --- | --- |
| [Temporal](https://docs.temporal.io/encyclopedia/event-history) | 追加日志 + 重放；我们用现有 `session_events` 承担该角色，不引入服务端。 |
| [Inngest](https://www.inngest.com/docs/durable-execution/durable-agents) | 委派步骤以 `(agentKey, step, occurrence)` 标识并持久化结果。 |
| [Restate](https://docs.restate.dev/ai) | Virtual Object 的“每会话一个活动 turn”语义；现有 advisory lock 已覆盖。 |
| [Trigger.dev](https://trigger.dev/docs/ai-chat/overview) | 父 Agent 的委派 tool call 是 UI 锚点，子事件按 parent id 转发。 |
| [Motia / iii](https://iii.dev/docs) | 编排是一等元数据（flow + event 边），编辑器与运行时共用。 |
| [BullMQ](https://docs.bullmq.io/guide/flows) | at-least-once 队列要求 handler 幂等；`agent.run` 保持按 session 串行。 |

### 2.4 编码 Agent（Agent 定义与子 Agent）

| 项目 | 借鉴点 |
| --- | --- |
| [OpenHands](https://docs.openhands.dev/sdk/guides/agent-file-based.md) | Markdown + frontmatter 定义 Agent（tools/model/description），可版本化。 |
| [SWE-agent](https://swe-agent.com/latest/config/tools/) | 工具目录用声明式 signature/docstring/参数，运行时按 Agent 选择。 |
| [Aider](https://aider.chat/docs/usage/modes.html) | 主/编辑模型分离；为每个 Agent 提供独立 model 字段。 |
| [Cline](https://docs.cline.bot/cli/agent-teams.md) | 子 Agent 有独立上下文；协调产物与聊天消息分开保存。 |
| [Roo Code](https://roocodeinc.github.io/Roo-Code/features/custom-modes) | `roleDefinition + customInstructions + tools` 三元组，最接近本项目的 Agent 编辑器。 |
| [Goose](https://goose-docs.ai/docs/guides/context-engineering/subagents) | 子 Agent 在 spawn 时再次裁剪工具，返回机器可读结果。 |
| [Continue](https://github.com/continuedev/continue/blob/main/docs/cli/tool-permissions.mdx) | allow/ask/exclude 三档工具权限与参数 glob；当前 Alpha 先做 allowlist。 |

### 2.5 Agent SDK 与协议

| 项目 | 借鉴点 |
| --- | --- |
| [OpenAI Agents SDK](https://openai.github.io/openai-agents-python/) | handoff 与 agents-as-tool 是两种显式模型；本项目选择 agents-as-tool（`run_specialist`）。 |
| [PydanticAI](https://pydantic.dev/docs/ai/overview/) | capability 式组合：soul + tools + subagents 作为一个版本化 bundle。 |
| [Agno](https://docs.agno.com/) | run 记录与 session 元数据分离，都按 session 键控。 |
| [Claude Code Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) | 调研过其 `systemPrompt`/`resume`/MCP 工具桥接；本项目最终**不采用**，只保留 Pi 运行时。 |
| [MCP](https://modelcontextprotocol.io/docs/learn/architecture) | 工具以 name/description/JSON Schema 描述，可作为未来跨运行时工具目录的参考。 |
| [A2A](https://a2a-protocol.org/latest/specification/) | Task 状态机（submitted/working/completed/failed/canceled）可用于调度节点状态。 |
| [AG-UI](https://docs.ag-ui.com/introduction) | `RUN_STARTED`/`STEP_*` + `parentRunId` 的事件词汇直接对应右侧面板。 |

### 2.6 可观测性与图可视化

| 项目 | 借鉴点 |
| --- | --- |
| [Langfuse](https://github.com/langfuse/langfuse) | 扁平事件日志 + parent link，前端派生图；不维护服务端图状态。 |
| [Arize Phoenix](https://github.com/Arize-ai/phoenix) | 固定 span kind 驱动节点颜色/图标；事件保持小而稳定。 |
| [AgentOps](https://github.com/AgentOps-AI/agentops) | SESSION → AGENT → TOOL 层级；缺失 agent id 的工具事件归到 main。 |
| [OpenTelemetry GenAI](https://github.com/open-telemetry/semantic-conventions-genai) | `invoke_agent`/`execute_tool` 语义、session/agent 属性命名。 |
| [React Flow / xyflow](https://reactflow.dev/) | 只负责渲染有向图；本项目用固定两层布局 + `fitView`/Controls，避免布局引擎依赖。 |
| [LangGraph Studio](https://docs.langchain.com/langgraph-platform/langgraph-studio) | 运行时事件直接驱动画布，历史 turn 作为回放。 |
| [Dagre](https://github.com/dagrejs/dagre) / [ELK](https://github.com/kieler/elkjs) | 更大图时再引入；当前 5-20 节点用手工分层即可，避免新增依赖。 |

### 2.7 关键共性

1. **配置与运行分离**：Agent 定义是可版本化的数据，运行是事件日志；两者都不要互相污染。
2. **委派是显式数据**：子 Agent 关系存成边/白名单，运行时和 UI 共用同一份关系。
3. **状态从事件派生**：Studio/observability 产品都消费同一条流，不新增第二套 run 表。
4. **工具按 Agent 裁剪**：每个 Agent 的工具集在 spawn/start 时确定，子 Agent 不再递归。
5. **失败必须可解释**：未收到结束事件要有 interrupted/error 终态，不能永久 spinner。

## 3. 数据模型

迁移：`0017_agent_definitions.sql`（已应用到本地库）、`0018_agent_checks.sql`（约束）。

```sql
CREATE TABLE agents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  key text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  runtime text NOT NULL DEFAULT 'pi',
  model text,
  soul text NOT NULL DEFAULT '',
  tools jsonb NOT NULL DEFAULT '[]'::jsonb,
  subagents jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_orchestrator boolean NOT NULL DEFAULT false,
  is_builtin boolean NOT NULL DEFAULT false,
  enabled boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX agents_workspace_key_uq ON agents(workspace_id, key);
CREATE UNIQUE INDEX agents_one_orchestrator_uq ON agents(workspace_id)
  WHERE is_orchestrator;
CREATE INDEX agents_workspace_idx ON agents(workspace_id);

ALTER TABLE agent_sessions
  ADD COLUMN runtime text NOT NULL DEFAULT 'pi',
  ADD COLUMN runtime_session_id text,
  ADD COLUMN agent_snapshot jsonb;
```

`agents` 的 JSONB 数组在 ≤20 个 Agent/workspace 时读写成本可忽略；API 在写入时校验工具属于目录、子 Agent 存在且启用、无自引用/循环。

## 4. 运行时

`backend/agent/src/agents/`：

| 文件 | 职责 |
| --- | --- |
| `registry.ts` | 幂等种入内置 Agent、加载 workspace 配置、选 orchestrator；DB 不可用/未建表时回退内置定义。 |
| `runtime.ts` | `RuntimeSession` 契约、事件归一化、深度限制、系统提示词编译（含当前子 Agent roster）。 |
| `pi-runtime.ts` | Pi SDK 适配：`createAgentSession`、`SessionManager`、动态 policy allowlist。 |
| `pi-models.ts` | 用 `LLM_BASE_URL/LLM_API_KEY/LLM_MODEL` 生成官方 `models.json`，并确保当前 Agent 的 model 可解析。 |
| `create-session.ts` | 创建 Pi 运行时会话。 |
| `tool-catalog.ts` | 15 个平台工具的工厂表与按 Agent 选择。 |
| `delegation-tool.ts` | 动态 `run_specialist`（角色枚举来自当前子 Agent）。 |
| `run.ts` | 子 Agent 生命周期 + `agent_run_started/finished` + 工具事件。 |
| `event-utils.ts` | 事件摘要、截断、密钥脱敏。 |

Pi 映射：

| 能力 | 实现 |
| --- | --- |
| soul | `DefaultResourceLoader({systemPrompt})` |
| 历史 | `SessionManager.open(pi_session_file)` |
| 模型 | `agent.model ?? LLM_MODEL`；每个 Agent 独立 |
| 工具 | `customTools` 过滤 |
| 委派 | `run_specialist` |
| 允许 | 动态 policy allowlist |

## 5. 事件与实时调度

新增事件（`session_events`）：

| type | payload |
| --- | --- |
| `agent_run_started` | `runId, agentKey, agentName, role, runtime, model, version, configHash, parentRunId, depth, task` |
| `agent_run_finished` | `runId, agentKey, status, durationMs, summary/error` |
| `tool_start/tool_end` | 原有字段 + `agentKey, agentRunId, depth`（子 Agent 工具带 `depth=1`） |
| `message` | 原有字段 + `agentKey, agentRunId` |

前端 `agent-dispatch-data.ts` 的 `parseDispatch(events)`：

- 每个 `run_started` 开启一个 turn；只有出现了 `agent_run_started` 的 turn 才按新格式解析，混合历史中的旧 turn 单独合成。
- 图上只展示**最近一个 turn**；历史 turn 仍在事件流中，不污染当前图。
- `run_finished` 之后仍未结束的 run/tool 标记为 done/error，避免崩溃/回放缺口造成永久 spinner。
- `tool_end` 先于 `tool_start` 到达时创建工具记录；`tool_end.detail` 进入详情。
- 合成规则：旧会话用 `run_started` 造主 Agent，用 `run_specialist` 的 `tool_start/tool_end` 造子 Agent。

右侧面板：

- 仅在 `mode === "session"` 时显示固定 tab（图标 `Network`，运行中显示 live dot）。
- React Flow 两层树；运行中的节点发光、边动画；`Controls` + 可缩放/拖拽；节点集合变化时重新 fitView。
- 详情列出 task、工具与结果；`prefers-reduced-motion` 关闭动画。
- 预览模式（`?preview=1`）用 `mock-dispatch.ts` 展示同一套组件。

## 6. API

```text
GET    /v1/workspaces/:workspaceId/agents            # 返回 {agents, tools, models}，惰性种入默认
# models 来自 LLM_BASE_URL 的 /v1/models；?refreshModels=1 强制刷新
# 首项为“默认模型（LLM_MODEL）”；失败时回退并给出手输入口
POST   /v1/workspaces/:workspaceId/agents            # 新建（key 自动 slug）
PATCH  /v1/workspaces/:workspaceId/agents/:agentId   # 更新；expectedVersion → 409 version_conflict
DELETE /v1/workspaces/:workspaceId/agents/:agentId   # 仅非内置；清理其他 Agent 的引用并 bump version
POST   /v1/workspaces/:workspaceId/agents/:agentId/reset
```

写入要求 owner/admin；工具必须是目录子集；子 Agent 必须存在、启用、非自身、非 orchestrator（除非当前就是 orchestrator），且无环；`model` 可为空（继承 `LLM_MODEL`）或任意模型 ID（来自动态目录或手输）。每次写操作记录 `audit_events`。

## 7. 向后兼容

- 默认 5 个 Agent 的 soul、工具数组与 HEAD 逐字节一致；`pnpm check:agents` + 临时脚本已核对（含 orchestrator 5733 字符 prompt）。
- 旧会话：`agent_sessions.runtime` 默认 `pi`，`pi_session_file` 继续使用；`agent_snapshot` 为空时按工作区配置/内置定义运行。
- `runtime` 列保留为历史兼容，值固定为 `pi`；代码不再读取/切换运行时。
- 旧 `run_specialist` 调用与旧事件仍可被调度面板解析。
- 迁移必须先于 worker/API：`backend/agent/src/main.ts` 启动时执行 schema 预检，缺列直接退出并提示 `pnpm db:migrate`。

## 8. 已知边界

- 子 Agent 仅执行一层（`MAX_DELEGATION_DEPTH=1`）；UI 在非 orchestrator 上保留配置但运行时不生效。
- 模型目录失败时只能保证 `LLM_MODEL` 与手输模型；手输模型是否存在由 provider 决定。
- 单个会话事件回放为 O(n)；超长会话（>10k 事件）再考虑 `agent_*` 投影端点。
- `withSessionLock` 仍占用连接池连接直到整轮结束；当前 worker 串行消费，若未来提高并发需独立锁池。

## 9. 验收清单

```bash
pnpm -r typecheck
pnpm check:agents
pnpm check:dispatch
pnpm --filter @reintest/runner typecheck
pnpm --filter @reintest/agent smoke          # Pi echo smoke
pnpm --filter @reintest/runner smoke         # Midscene TodoMVC 2/2（需外部模型）
```

UI 验收（`pnpm dev:web` + `?preview=1`）：`/settings` → Agent 显示 5 个内置 Agent；项目会话右侧出现「Agent 调度」tab，项目页（未选会话）不出现。
