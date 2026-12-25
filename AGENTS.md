# AGENTS.md

本文件面向在本仓库工作的编码 Agent 和维护者，记录当前 Reintest 的 Agent 底层架构与 Agent 定义准则。修改 Agent 行为前先读本文件，并同步更新相关文档与检查（`pnpm check:agents`）。

## 1.1 测试生成单智能体工作循环（2026-12-24 里程碑重构，对齐 TestSprite）

- 目标产物是竞品级的端到端自然语言测试用例提案：每条用例自包含前置、执行真实业务事务、断言精确金额/状态/跨实体结果并彻底清理数据。主 Agent（orchestrator）采用**单一 Agent + 工具 + skill** 循环，不把 discovery/planner/coverage-reviewer 作为固定多 Agent 流水线；只有 heal 请求才使用专项 Agent。
- 里程碑与确定性状态：`intake → inventory → probing → cleanup → drafting → review`。状态持久化在会话工作区 `.reintest/test-design-state.json`，通过 4 个增量工具维护：
  - `record_inventory`：goal/baseUrl、auth、conventions、pages 与 entities（core/secondary、路由、hasList/hasCreate、真实 Actions、capabilities、skipReason）；capabilities/actions 会推导出必需行为。
  - `record_behaviors`：增量记录 `B1...` 行为证据（entity/kind/status/claim/expected/evidence/tags；kind 含 create/read/search_filter/update/delete/state_transition/calculation/validation/negative/persistence/cross_entity/picker_prefill/conversion/reversal/unsaved_guard/report/auth_session/cleanup；verified 必须有具体 evidence；blocked 需写原因）。
  - `record_cleanup`：登记自建记录、按 marker×view 检查后 verify（Active 与 Deleted/Archived；软删必须 Purge），或如实 blocked。浏览器自动记录的 owned markers/URLs 会并入待验证集合；清理后新建数据会使验证过期。
  - `get_test_design_status`：单一只读事实源，返回里程碑、清单、行为台账、必需行为缺口与建议探测、清理闸门、用例追踪（uncoveredBehaviors/invalidBehaviorRefs）与 nextActions。
- 确定性闸门（`worker.ts` 的 `toolCallGate` → `gateTestDesignToolCall`）：`create_test_cases` 在状态缺失、清单缺失、覆盖缺口未关闭或清理 pending/stale 时会被拦截并返回可执行的下一步；补齐后重试即可。heal 请求跳过该闸门。
- Skills：`web-app-exploration`（入口/导航/清单/capabilities 与 notes）、`behavior-probing`（安全写入、按能力探测、证据记录与 Purge 清理闸门）、`natural-language-test-cases`（通过标准、真实文案 action/assertion、唯一前缀与清理断言、behaviorRefs、分组/优先级/关系元数据）、`coverage-audit`（覆盖审计与修复闭环）。模型通过 `read` 读取 SKILL.md，读取成功才写 `skill_loaded` 事件。
- 探索笔记：`write_exploration_notes` 写入 `.reintest/exploration-notes.md` 并广播 `exploration_notes` 事件；前端探索面板实时渲染 Exploration Notes。
- 用例契约：每条 description 必须以「通过标准（What counts as a pass）：」开头（运行时判定依据），steps 为 action/assertion 并含两者；写入类用例必须以 `${TIMESTAMP}` 唯一前缀、含清理 action 与清理后 assertion（软删需 Purge 并复查 Active 与 Deleted/Archived）；`behaviorRefs` 必须引用已验证行为且覆盖全部 verified 行为；create/update 工具会写入 `.reintest/test-cases/<caseKey>.md`（YAML frontmatter + Steps）并记录 `test_case_file` 事件。缺陷行为标注【已知缺陷观察】。
- A2UI：AskUserQuestion 自动生成 Basic Catalog A2UI 表单；`render_a2ui` 支持探索摘要、范围选择、计划审阅/进度卡片；用户按钮动作以 `[A2UI action]` 消息返回。只发送声明式 JSON。
- 真实浏览器：`browser` 默认由 Browser Use 1.0 驱动（`browser-use.ts` + `scripts/browser_use_bridge.py`）；`browser.ts` 保持 snapshot/ref/安全守卫/截图语义，实时帧写入 `data/exploration/<sessionId>/live.jpg`。快照额外暴露无 ARIA role 的自定义可点击控件（`clickable`，如 Lifecycle 下拉）；安全守卫对 discovery/orchestrator/planner 生效，破坏/修改操作只允许针对本会话唯一前缀自建记录；会话自建的 owned markers/URLs 持久化在 `.reintest/browser-ownership.json`，worker 重启或上下文压缩后仍可识别并清理自己的数据；浏览器默认空闲关闭时间为 30 分钟（`BROWSER_IDLE_MS` 可调），避免长时间推理/压缩期间丢失表单状态。
- 兜底：若运行结束仍无待审提案且没有新状态，worker 会由状态合成兼容 Evidence Brief（`synthesizeBriefFromTestDesignState`）并调用 planner 生成提案（`plan_fallback_started`）。

## 1.2 Agent Runtime：Codex App Server（2026-12-24 迁移）

- 默认且唯一的 Agent runtime 为 **Codex App Server**（`codex app-server --listen stdio://`，JSON-RPC/stdio）；实现位于 `backend/agent/src/agents/codex-runtime.ts`，工作区文件工具由本地 `workspace-file-tools.ts` 实现。旧会话运行时与相关配置已完全移除。
- Codex CLI 解析顺序：`REINTEST_CODEX_BIN` / `CODEX_BIN` / `~/.codex/plugins/.plugin-appserver/codex-cli/bin/codex` / PATH 中的 `codex`。每个会话使用隔离 `CODEX_HOME`（`data/sessions/codex/<sessionId>`，子 Agent 在 `runs/<agentRunId>`），写入独立 `config.toml`：`LLM_BASE_URL` + Responses API + `LLM_API_KEY`，`approval_policy=never`、`sandbox_mode=read-only`，并关闭 shell/unified_exec/browser/computer-use/plugins/apps 等内置能力。
- 平台工具与工作区工具（`browser`、`read/grep/find/ls/bash`、`record_inventory/behaviors/cleanup/get_test_design_status`、`create_test_cases`、`AskUserQuestion`、`render_a2ui`、动态委派等）通过进程内 **MCP Streamable HTTP**（`backend/agent/src/agents/mcp-server.ts` + `runtime-tools.ts`）暴露给 Codex；会话事件映射 Codex 通知为 RuntimeEvent（`tool_start/tool_end/message_end/agent_settled`）。
- Codex 默认 `model_reasoning_effort="low"`（`CODEX_REASONING_EFFORT` 可覆盖），`model_context_window=1000000` / `model_auto_compact_token_limit=100000`（`CODEX_AUTO_COMPACT_TOKENS` 可调；提前压缩上下文，行为证据与笔记已持久化在状态/文件中）；Codex 通过本机回环 LLM 输出代理访问网关，未指定时注入 `max_output_tokens`（默认 16384，`CODEX_MAX_OUTPUT_TOKENS` 可调），避免网关默认 4096 导致推理+工具调用被截断。
- 线程持久化：`agent_sessions.runtime='codex'`，`runtime_session_id` 保存 Codex threadId；同一会话下一轮通过 `thread/resume` 恢复上下文。`thread/steer` 对应运行时 `steer`，`turn/interrupt` 对应 abort。
- 探索时限：移除固定墙钟硬超时（默认 `timeoutMs=0`，可用 `AGENT_SPECIALIST_TIMEOUT_MS` / `AGENT_ORCHESTRATOR_TIMEOUT_MS` 显式开启）；改用探索工具调用上限与提前 steer 提醒（orchestrator 默认 400 次，`AGENT_BUDGET_MAX_EXPLORATION_CALLS_ORCHESTRATOR` 可调；discovery 默认 300 次），达到上限后仍允许记录状态/清理/提交用例等 wrap-up 工具。
- Agent system 枚举：`generation`（测试生成）与 `execution`（执行），每个 system 各有一个启用的 orchestrator。

## 2. Agent 定义准则

### 2.1 角色与职责
- **Project Agent（orchestrator）**：唯一对话控制平面，也是常规测试生成的主执行者。负责理解目标、探索应用、维护测试设计状态、提交待审用例提案并自查覆盖；它不是固定流水线，也不要求每个请求都先问问题。仅 heal 等明确专项请求才委派子 Agent。
- **专项子 Agent**：每个子 Agent 是**有明确专长和工具集的能力体**，不是可互换的通用 Agent。本平台当前只支持 **Web 应用端到端测试**（不支持 API 测试）。当前内置：
  - **测试生成系统**：
    - `discovery`：勘察网页/代码仓/文档，输出事实笔记与证据，可写项目上下文；浏览器中可对自己创建的 `${TIMESTAMP}` 前缀数据做安全写入验证（创建→观察计算结果/状态流转/持久化/关联视图→清理并确认），绝不修改站点既有数据；不写计划。
    - `planner`：基于 discovery 证据（Evidence Brief 的 facts/behaviors）、用户目标和约束起草/修改自然语言用例，通过 `create_test_cases` / `update_test_cases` 批量提交提案；按行为覆盖矩阵（实体 CRUD/生命周期、业务不变量与计算、状态流转、跨实体关联、持久化、校验/负向、认证、清理）把每个 verified 行为落到用例，禁止“运行时确认/不提交”等未验证预期；不写脚本。
    - `healer`：复盘失败证据，按根因修订自然语言用例和/或对应脚本，但必须保持用例原意与断言强度；遵循自然语言用例与 Playwright 脚本 skill；只提交提案，不改动已应用版本。
    - `requirements-analyst`：读取 PRD、产品/接口文档与代码仓，把需求规范化为可验证的验收标准、业务规则、数据与清理要求及待验证问题（只读为主，可写项目记忆）；不写用例/脚本。面向 Web 应用端到端测试，不做 API 测试。
    - `coverage-reviewer`：只读审计 Evidence Brief（coverage + behaviors + verified facts）与现有/待审用例的行为覆盖、可判定性（具体预期结果、清理步骤、优先级规范）、重复用例、关系元数据与证据一致性，输出带可执行 `suggestedIntent` 的缺口清单与补充建议；不改用例。
    - `diagnostician`：只读结合运行结果、失败步骤、脚本、失败现场（URL/标题/文本/ARIA/元素/截图/console/失败请求）、历史运行与项目记忆判定失败根因（脚本/用例预期/产品缺陷/环境/数据/flaky），给出 Error/Cause/Fix 诊断与建议；不改用例或脚本。
    - `data-designer`：只读为 Web 用例与依赖链设计确定性测试数据契约（唯一前缀、create、cleanup、destructive、资源族与依赖顺序、隔离策略）；不执行写入。
  - **Execution 系统**：
    - `executor`：运行时执行主 Agent（Runtime Browser Agent）：点击运行后在真实浏览器中按自然语言步骤由 Browser Use Agent 框架（browser-use 1.0）驱动 observe → act → verify；Runtime Engine 读取它的 soul/model 作为决策策略，不生成脚本、不进入对话会话。
    - `page-scout`：页面摸排 Agent（execution 系统，只读）：按自然语言用例步骤用真实浏览器逐步走查页面，记录每步 URL/标题、可交互元素、真实文案、定位器候选与 blocked 原因，输出中文“页面摸排报告”；遵循 `live-page-reconnaissance` skill。`backend/agent/src/agents/page-recon.ts` 的 grounding 使用其 soul/model/skill。
    - `code-exporter`：运行后 Code 导出 Agent：从 action trace 生成只读 Playwright Python 代码，仅用于审阅/复现/下载；不参与运行时决策；遵循 `playwright-python-test-scripts` skill。
  - 工作区自定义 Agent：通过 `/settings → Agent` 新增，默认 `system=generation`、`enabled=true`、`is_orchestrator=false`，会被同系统主 Agent 自动发现（也可通过 API 指定 `system`）。适合 UI 审查、安全检查等专项能力。
- **用例编写归属**：常规测试生成中，主 Agent 直接持有 `create_test_cases` / `update_test_cases`，按里程碑状态与契约校验提交提案；`planner` 仅用于兼容的兜底/专项流程。用例编写规则在 `natural-language-test-cases` skill 中，不在 soul 里重复固定 SOP。
- **行为驱动的测试生成闭环（通用，不针对具体项目）**：针对任意 Web 应用的“帮我测试/规划用例”请求，主 Agent 按 `intake → inventory → probing → cleanup → drafting → review` 推进（详见 1.1 与 `docs/optimization/test-generation-v2-milestones.md`）：`record_inventory` 记录 core/secondary 实体与 capabilities，`record_behaviors` 增量记录 verified/partial/blocked/missing 证据，`record_cleanup` 逐视图验证自建数据清理（含 Purge），`get_test_design_status` 返回缺口/清理/用例追踪；确定性闸门阻止在状态缺失、缺口未关闭或清理 pending 时提交用例。Evidence Brief 仅保留给旧专项 Agent/兜底桥接。

### 2.2 提示词（soul）写法
- 一个 Agent 只承担一个清晰职责；先说明身份/目标，再说明可用工具、输入来源、输出格式、禁止事项和失败处理。
- 子 Agent 提示词必须明确：
  - 什么时候由主 Agent 调用它（同时写在 `description` 与 orchestrator 的 subagent 调用说明里）；
  - 输入需要哪些证据（URL、页面事实、环境、用例 key、失败证据等）；
  - 输出必须是简洁的最终文字总结，不能只调用工具后沉默（`runSubagent` 对空结果有兜底，但不应依赖它）；
  - 禁止修改不属于自己职责的产物（例如 Discovery 不提交计划、Healer 不得改变用例测试目标或削弱断言）。
- 主 Agent 提示词应写原则而非固定编号 SOP：意图明确先行动；只在缺少阻塞决策时提问（最多一轮、推荐项优先）；先 `list_agents` 再按专长委派；独立任务并行、依赖任务串行；评估子 Agent 的失败状态而不是假设成功；保留确认闸门。
- 不在提示词中写死角色枚举或固定顺序；角色清单由工作区注册表动态注入（`buildSystemPrompt`）。
- 敏感信息规则：密码/Token 不进提示词或工具参数；凭据走 `request_secret` 安全卡片；子 Agent 任务中只传 `testAccount({username, loginUrl?})`。

### 2.3 工具权限原则
- 每个 Agent 的 `tools` 是最小权限白名单：只给完成本职责必需的工具。
  - **Project Agent**：`create_project`、`update_environment`、`request_secret`、`AskUserQuestion`、`control_panel`、项目/环境/代码仓/用例/运行/记忆读取、`write_project_memory`、`delete_project_memory`、`browser`、`write_exploration_notes` / `read_exploration_notes`、`record_inventory` / `record_behaviors` / `record_cleanup` / `get_test_design_status`、`get_coverage_snapshot`、`create_test_cases` / `update_test_cases`、`render_a2ui`、`workspace_sync` + `read/grep/find/ls`；不拥有 `save_test_code` / `propose_project_memory` / `bash`。heal 请求才动态注入 `list_agents` / `run_specialist`。
  - **Discovery（generation）**：`browser`、`get_project_info`、`get_environment_info`、`get_repo_info`、`list_test_cases`、`get_test_case`、`list_project_memory`、`read_project_memory`、`write_project_memory`、`delete_project_memory`、`workspace_sync` + `read/grep/find/ls/bash`；不写环境、不写用例、不读不修改脚本。
  - **Planner（generation）**：`browser`、`get_project_info`、`get_environment_info`、`get_repo_info`、`list_test_cases`、`get_test_case`、`list_project_memory`、`read_project_memory`、`create_test_cases`、`update_test_cases`、`workspace_sync` + `read/grep/find/ls`；不写脚本、不写环境、不读脚本。
  - **Healer（generation）**：`get_project_info`、`get_environment_info`、`get_repo_info`、`list_test_cases`、`get_test_case`、`get_test_case_code`、`list_test_runs`、`get_test_run`、`get_test_case_result`、`list_project_memory`、`read_project_memory`、`update_test_cases`、`save_test_code`、`propose_project_memory`、`browser`、`workspace_sync` + `read/grep/find/ls`；不写环境；只能修改已有用例，不能新增用例。
  - **Execution 主 Agent（executor）**：`get_project_info`、`get_environment_info`、`get_repo_info`、`list_test_cases`、`get_test_case`、`get_test_case_code`、`list_test_runs`、`get_test_run`、`get_test_case_result`、`list_project_memory`、`read_project_memory`、`browser`、`save_test_code`、`workspace_sync` + `read/grep/find/ls`（+ 同系统 `list_agents/run_specialist`）；不拥有任何项目/环境/用例/上下文写工具。
  - **Code Exporter（execution）**：`get_project_info`、`get_environment_info`、`get_repo_info`、`list_test_cases`、`get_test_case`、`get_test_case_code`、`list_test_runs`、`get_test_run`、`get_test_case_result`、`list_project_memory`、`read_project_memory`、`workspace_sync` + `read/grep/find/ls`；只读，不修改用例/项目/环境/脚本。
  - **Page Scout（execution）**：`browser`、`get_project_info`、`get_environment_info`、`get_repo_info`、`list_test_cases`、`get_test_case`、`get_test_case_code`、`list_test_runs`、`get_test_run`、`get_test_case_result`、`list_project_memory`、`read_project_memory`、`workspace_sync` + `read/grep/find/ls`；只读，不写脚本/用例/项目/环境。
- 环境/凭据/项目创建/上下文/测试设计状态与常规用例提案归测试生成主 Agent（兜底时可用 Planner）；失败用例修订（自然语言用例及对应脚本提案）归 Healer；常规脚本生成与运行结果归 Execution plane；执行侧通过 `EXECUTION_FORBIDDEN_TOOLS` 在运行时硬过滤写权限。
- Skill（`backend/agent/skills/`）采用懒加载目录：`runtime-tools.ts` 的 `buildSkillCatalog` 把该 Agent 绑定的 skill 名称、描述与 `SKILL.md` 路径写入提示词（discovery: `web-app-exploration` + `behavior-probing` + `ui-review-checklist`；planner: 用例 + 覆盖审计；executor: `runtime-browser-execution`；code-exporter: Playwright 脚本；page-scout: `live-page-reconnaissance`；healer: 两者；orchestrator: `web-app-exploration` + `behavior-probing` + `natural-language-test-cases` + `coverage-audit`）；模型匹配任务后用 `read` 工具读取 `SKILL.md`。`policy.ts` 只读放行 skill 目录，模型真实读取成功后写入 `skill_loaded` 事件（带 `toolCallId`），前端“Agent 调度”把它显示为 TOOL TRACE 的 `skill` 行；没有真实读取就不会显示 Skill 使用。
- 新工具加入 `AGENT_TOOL_CATALOG`（`packages/shared/src/agent-tools.ts`）和 `backend/agent/src/agents/tool-catalog.ts` 工厂，否则 `check:agents` 会失败。
- 自动注入的工具：`list_agents` 与 `run_specialist` 在存在可用子 Agent 时自动启用，不需要也不应写进静态工具目录。
- 右侧面板页签采用“Agent 跟随模式”：默认 `following`，用户手动点击任意面板/页面页签后进入 `user` 控制状态，Agent 的 `panel_state` 只记录建议页签，不再抢切页；点击面板顶部“跟随 Agent / 由我控制”可恢复跟随并打开最新建议页签。
- 需要用户确认的副作用必须通过 `pending_actions`/提案机制，不允许子 Agent 或普通工具绕过；保持每会话一张等待卡的不变量。

### 2.3.1 默认工具矩阵（最小权限）

| 能力 | Orchestrator | Discovery | Planner | Healer | Executor | Page Scout | Code Exporter |
|---|---|---|---|---|---|---|---|
| 项目/环境/代码仓读取 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 用例列表/单条详情读取 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 用例脚本读取 | ✓ | — | — | ✓ | ✓ | ✓ | ✓ |
| 运行/失败证据读取 | ✓ | — | — | ✓ | ✓ | ✓ | ✓ |
| 项目记忆读取（目录+单条） | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 项目记忆写入/删除 active | ✓ | ✓ | — | — | — | — | — |
| 项目记忆 propose | — | — | — | ✓ | — | — | — |
| 项目/环境/凭据/交互/面板写工具 | ✓ | — | — | — | — | — | — |
| 创建用例提案 | — | — | ✓ | — | — | — | — |
| 修改用例提案 | — | — | ✓ | ✓ | — | — | — |
| 保存脚本（仅旧 script 模式导出/提案） | — | — | — | ✓ | — | — | — |
| 浏览器 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| 工作区代码读取 | — | ✓（+bash） | ✓ | ✓ | ✓ | ✓ | ✓ |
| 动态委派 `list_agents`/`run_specialist` | ✓ | — | — | — | ✓ | — | — |



扩展专项 Agent 工具白名单（同样遵循最小权限）：

| 能力 | Requirements Analyst | Coverage Reviewer | Diagnostician | Data Designer |
|---|---|---|---|---|
| 项目/环境/代码仓读取 | ✓ | ✓ | ✓ | ✓ |
| 用例列表/详情读取 | ✓ | ✓ | ✓ | ✓ |
| 用例脚本读取 | — | — | ✓ | — |
| 运行/失败证据读取 | — | — | ✓ | — |
| 项目记忆读取 | ✓ | ✓ | ✓ | ✓ |
| 项目记忆写入 active | ✓ | — | — | — |
| Evidence Brief / 覆盖快照 | 读 Brief | 读 Brief + 覆盖快照 | 读 Brief | 读 Brief |
| 创建/修改用例提案 | — | — | — | — |
| 保存脚本 | — | — | — | — |
| 浏览器 | ✓ | — | ✓ | ✓ |
| 工作区只读 | ✓ | ✓ | ✓ | ✓ |

说明：执行平面（Executor/Page Scout/Code Exporter）在运行时按 `EXECUTION_FORBIDDEN_TOOLS` 硬过滤所有写项目/环境/用例/记忆工具；用例新增/修改和脚本修订只生成待用户确认的提案版本，应用后才生效。写前页面摸排与运行期动作证据（元素坐标、动作类型、步骤映射）写入 grounding stats / execution_touches，运行页“探索过程”与步骤回放“运镜”据此框选被操作元素。

### 2.4 定义存储、版本与发布
- 内置 Agent 定义在 `packages/shared/src/agent-defaults.ts`；改变内置提示词/工具/描述时递增 `DEFAULT_AGENTS_VERSION`。`registry.ts` 的 `ensureWorkspaceAgents` 会把未定制（`is_customized=false`）的内置 Agent 滚动到新版本；用户手工编辑过的保留。
- 工作区 Agent 定义存 Postgres `agents` 表（workspace 级，`soul/tools/model/subagents/enabled/is_orchestrator/system/version`）；每个 `system`（generation / execution）各有且只有一个 `is_orchestrator=true` 的启用 Agent（唯一索引 `(workspace_id, system)` 保证）。
- Agent 的 `model` 可为空（继承 `LLM_MODEL`）或指定模型；每个子 Agent 独立解析模型，不继承主 Agent 模型。
- 新增/修改 Agent 后必须运行：
  ```bash
  pnpm -r typecheck
  pnpm check:agents
  pnpm check:dispatch
  pnpm test
  ```
- 需要真实行为验证时，使用 `browser-skill` 打开 Reintest UI，检查调度图、计划确认卡、代码生成/执行结果与修复状态；至少覆盖：明确 URL 探索不强制固定提问、自定义专项 Agent 动态发现、并行 `tasks`、计划 apply、脚本生成/执行、失败分类与修复路由。

### 2.5 测试与稳定性约定
- 子 Agent 单次任务 brief 要限定范围（页面/文件/步骤/期望输出），避免开放式勘察耗尽 300s 超时（`AGENT_SPECIALIST_TIMEOUT_MS`，Healer 默认 120s）；超时/失败必须以结构化结果返回由主 Agent 决策。
- 并行子 Agent 共享同一会话工作目录与浏览器，当前仅适合无写冲突的独立只读任务；有副作用的操作应串行或放在执行平面。
- 代码生成/修复流程的既有约束：
  - 写脚本前必须先由 `page-scout` / `page-recon.ts` 在真实浏览器中按自然语言步骤逐步摸排页面；脚本只能使用摸排报告中真实观察到的 role/name/label/placeholder/testid/href 与文案，禁止凭计划文字猜测定位器；摸排报告写入 `executions.stats.grounding` 并在运行页“探索过程”与“运镜”回放中展示；
  - `save_test_code` 必须通过锚点/结构/locator 校验与 live 验证；
  - `BASE_URL` 必须保留环境配置原值（含子路径/尾斜杠），脚本统一使用 `page_url()` 拼接；Discovery / grounding / verify / Runner 使用统一 `PAGE_LOCALE`（默认 `zh-CN`）；
  - Runner 对 Playwright click/fill/select/press/check/upload/assert/goto 注入动作级取证（elementMeta.actionType/locator/label/box/viewport/stepIndex/stepDescription + 动作截图），供运行页元素框选和步骤回放使用；
  - Healer 必须先 `update_test_cases` 再 `save_test_code`（脚本修订挂在提案版本上），且不得削弱断言、不得改变用例测试目标；
  - 失败分类在准备层确定性完成，不要为了省事把所有失败都交给 LLM Healer；
  - 修改修复流程时保留 `heal_runs` 的预算、锁与验证状态机。

## 3. 代码定位速查

| 主题 | 文件 |
|---|---|
| 内置 Agent 默认定义/版本 | `packages/shared/src/agent-defaults.ts` |
| 测试设计状态/里程碑/闸门 | `backend/agent/src/test-design/types.ts`、`state.ts`、`coverage.ts`、`tools.ts` |
| 测试生成 Skill | `backend/agent/skills/{web-app-exploration,behavior-probing,natural-language-test-cases,coverage-audit}/SKILL.md` |
| 工具目录与默认工具集 | `packages/shared/src/agent-tools.ts` |
| Agent 类型 | `packages/shared/src/agent-types.ts` |
| Agent 注册表/滚动升级 | `backend/agent/src/agents/registry.ts` |
| 运行时/发现/提示词编译 | `backend/agent/src/agents/runtime.ts`、`codex-runtime.ts`、`mcp-server.ts`、`runtime-tools.ts` |
| 发现与委托工具 | `backend/agent/src/agents/delegation-tool.ts` |
| 子 Agent 执行与结果 | `backend/agent/src/agents/run.ts` |
| 会话封装 | `backend/agent/src/session.ts` |
| Worker/队列/事件 | `backend/agent/src/worker.ts` |
| 项目上下文 | `backend/agent/src/project-context.ts`、`packages/shared/src/project-context.ts` |
| 失败分类/修复 | `packages/shared/src/heal.ts`、`backend/agent/src/heal.ts` |
| 写前页面摸排/页面证据 | `backend/agent/src/agents/page-recon.ts`、`grounding.ts`、`backend/agent/skills/live-page-reconnaissance/SKILL.md` |
| 运行期 Runtime Browser Agent | `backend/runner/engine/run_agent_case.py`、`backend/runner/src/worker.ts` |
| 运行期动作/元素框选证据 | `backend/runner/engine/run_agent_case.py`、`run_script_case.py`、`frontend/src/components/RunGroundingTrace.tsx`、`frontend/src/pages/ProjectPage.tsx` |
| 执行调度/语义哈希 | `backend/api/src/scheduling.ts`、`backend/api/src/run-dispatch.ts`、`backend/queue/src/index.ts`、`packages/shared/src/test-case-hash.ts` |
| Runtime 验收（复用已有用例） | `scripts/acceptance/run_runtime_acceptance.py`、`docs/optimization/runtime-agent-execution-refactor.md` |

## 4. 测试目标项目数据集

用于平台功能测试/回归的 Web 项目数据集位于 `docs/test-datasets/`：机器可读数据 `web-projects.json`，说明与选型见 `README.md`。
