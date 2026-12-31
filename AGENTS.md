# AGENTS.md

本文件面向在本仓库工作的编码 Agent 和维护者，记录当前 Reintest 的 Agent 底层架构与 Agent 定义准则。修改 Agent 行为前先读本文件，并同步更新相关文档与检查（`pnpm check:agents`）。

## 1.1 测试生成 / 修复单主 Agent 循环（2026-12-30 架构升级，对齐 TestSprite）

- 目标产物是竞品级的端到端自然语言测试用例提案：每条用例自包含前置、执行真实业务事务、断言精确金额/状态/跨实体结果并彻底清理数据。生成与修复统一由**单一主 Agent（orchestrator）+ MCP 工具 + skill** 循环完成。heal 请求也在同一循环内处理：先读运行证据/必要时复现，再 `update_test_cases`（必要时 `save_test_code`）提交提案；`heal_runs` 的轮次预算/锁/验证状态机保留。
- 按需原生子 Agent：只在项目大、多个独立模块/调查值得并行，或已通过理解闸门需按切片起草时，使用 Codex 原生多 Agent 工具（工具列表中的 `multi_agent_v1__*`，如 spawn_agent / wait_agent / send_input / close_agent）派 2–3 个子 Agent；按业务问题/模块/流程分工，不按 web/code/docs 信息源分工。探索类子 Agent **可在自己切片内驱动真实应用做写探测**（只读浏览只能看到页面壳，看不到校验/计算/状态流转/跨实体同步），但必须使用 brief 分配的专属数据前缀、结束前清理自建记录并如实返回残留；仍禁止状态/用例/笔记/记忆/环境写入、切换账号角色、提问或再派生子 Agent，只返回结构化观察/候选用例 JSON，由主 Agent 核实、合并与写入。起草类子 Agent 仍为只读。
- **认领制切分（core 实体 ≥3 时的探索分工）**：主 Agent 不自行按模块切分探索任务。`record_inventory` 后 worker 写 `subagent_claim_request` 事件并 steer 两轮协议：① 认领轮——派 2–4 个子 Agent（认领轮本身只读），brief 附同一份实体清单，各自返回 `{claim, rationale, dependsOn, unknowns, confidence}`；② 合并——主 Agent 调用 `record_slice_plan` 记录合并结果，工具确定性校验「每个 core 实体恰好被一个切片认领」且「不引用清单外实体」，不通过即返回未认领/重复认领清单；③ 探测轮——按最终切片派探测子 Agent，每个 brief 带专属数据前缀并要求清理自建数据。关联实体（Actions 互相点名或带 `cross_entity`/`picker`/`reversal`/`conversion`）并入同一切片，残余跨片依赖写 `dependsOn` 并先探测被依赖切片。若多个认领者收敛到同一条强耦合主链而前置/独立实体无人认领，按 `dependsOn` 拆链或带明确排除重派，不要把剩余实体全留给自己。清理验证与 `record_behaviors` 仍在主线程。设计取舍与 swarm 评估见 `docs/optimization/subagent-slicing-claim-protocol-20261231.md`。
- 里程碑与确定性状态：`intake → inventory → probing → cleanup → understanding → drafting → review`。状态持久化在会话工作区 `work/.reintest/test-design-state.json`，通过 5 个增量工具维护：
  - `record_inventory`：goal/baseUrl、auth、conventions、pages 与 entities（core/secondary、路由、hasList/hasCreate、真实 Actions、capabilities、skipReason）；capabilities/actions 推导必需行为。
  - `record_behaviors`：增量记录 `B1...` 行为证据（entity/kind/status/claim/expected/evidence/source/confidence/tags；verified 必须有具体 browser 观察证据且 source 只能缺省或 browser，repo/doc/run/inference 只能 partial）。
  - `record_cleanup`：登记自建记录、按 marker×view 检查后 verify（Active 与 Deleted/Archived；软删必须 Purge），或如实 blocked；浏览器自动记录的 owned markers/URLs 并入待验证集合；清理后新建数据使验证过期。
  - `record_understanding`：记录知识黑板 `knowledge`（unknown/hypothesis/contradiction；blocking 的 open unknown 与 open contradiction 阻塞闸门）与 `understanding`（summary + draftStrategy.mode single/parallel + 覆盖全部 core 实体的 slices）。
  - `get_test_design_status`：单一只读事实源，返回里程碑、清单、行为台账、理解闸门与 open knowledge、缺口与建议探测、清理闸门、用例追踪与 nextActions。
- 确定性闸门（`worker.ts` 的 `toolCallGate` → `gateTestDesignToolCall`）：`create_test_cases` 在状态缺失、清单缺失、主导航未映射、行为缺口未关闭、清理 pending/stale 或理解闸门未通过（缺 summary、阻塞未知/矛盾未解、起草切片未覆盖 core 实体）时被拦截并返回可执行下一步。理解闸门首次通过时 worker 写入 `understanding_gate_passed` 事件并 `steer` 进入起草（parallel 模式提示派生只读起草子 Agent）。heal 请求跳过测试设计闸门。
- Skills：`web-app-exploration`、`behavior-probing`、`natural-language-test-cases`、`coverage-audit`（orchestrator 绑定）；模型通过 `read` 读取 SKILL.md，读取成功才写 `skill_loaded` 事件。执行平面：`runtime-browser-execution`、`live-page-reconnaissance`、`playwright-python-test-scripts` 分别绑定 executor/page-scout/code-exporter。
- 探索笔记：`write_exploration_notes` 写入会话 `work/.reintest/exploration-notes.md` 并广播 `exploration_notes` 事件；前端探索面板实时渲染 Exploration Notes。
- 用例契约：每条 description 必须以「通过标准（What counts as a pass）：」开头，steps 为 action/assertion 并含两者；写入类用例必须以 `${TIMESTAMP}` 唯一前缀、含清理 action 与清理后 assertion（软删需 Purge 并复查 Active 与 Deleted/Archived）；`behaviorRefs` 必须引用已验证行为且覆盖全部 verified 行为；create/update 工具会写入 `work/.reintest/test-cases/<caseKey>.md` 并记录 `test_case_file` 事件。缺陷行为标注【已知缺陷观察】。
- 导航清单覆盖守卫：`browser` 快照自动记录主导航到会话 `work/.reintest/browser-navigation.json`；`get_test_design_status` 返回 `inventory.unmappedNavRoutes`，未映射到 inventory 实体的主导航路由会阻止 `create_test_cases` 并提示补全实体或 skipReason。
- A2UI：AskUserQuestion 自动生成 Basic Catalog A2UI 表单；`render_a2ui` 支持探索摘要、范围选择、计划审阅/进度卡片；用户按钮动作以 `[A2UI action]` 消息返回。只发送声明式 JSON。
- 多角色/多账号：项目支持多个环境（每个角色一个环境，名称注明角色）。`update_environment(makeCurrent:true)` 切换当前环境时会关闭该会话浏览器，下次 `browser open` 使用当前环境的加密凭据自动登录；`request_secret` 支持 `environmentId`/`environmentName` 精确绑定目标角色环境，按角色分别录入安全卡片；多角色任务必须分别为各环境收集凭据、分别探测并记录角色行为证据与权限差异用例，只有确实拿不到某角色凭据时才 blocked。
- 真实浏览器：`browser` 默认由 Browser Use 1.0 驱动（`browser-use.ts` + `scripts/browser_use_bridge.py`）；同一会话的主线程与原生子 Agent 线程共享一个 bridge 进程与一个 Chromium（每个 browserKey 一个 tab，登录态共享；显式切换不同角色时用独立 Chromium），Chromium 默认带 `--renderer-process-limit=1 --process-per-site`（`REINTEST_BU_CHROME_ARGS` 可覆盖）；`browser.ts` 保持 snapshot/ref/安全守卫/截图语义，实时帧写入 `<session outputs>/exploration/live.jpg`，仅在 UI 正在查看（API 刷新 `exploration/.live-watch` 15s 内）且由会话首个 browserKey 采集。快照额外暴露无 ARIA role 的自定义可点击控件（`clickable`）；安全守卫对 orchestrator 生效，破坏/修改操作只允许针对本会话唯一前缀自建记录；owned markers/URLs 持久化在会话 `work/.reintest/browser-ownership.json`；浏览器默认空闲关闭时间为 30 分钟（`BROWSER_IDLE_MS` 可调）。

## 1.2 Agent Runtime：Codex App Server（2026-12-24 迁移）

- 默认且唯一的 Agent runtime 为 **Codex App Server**（`codex app-server --listen stdio://`，JSON-RPC/stdio）；实现位于 `backend/agent/src/agents/codex-runtime.ts`，工作区文件工具由本地 `workspace-file-tools.ts` 实现。
- Codex CLI 解析顺序：`REINTEST_CODEX_BIN` / `CODEX_BIN` / `~/.codex/plugins/.plugin-appserver/codex-cli/bin/codex` / PATH 中的 `codex`。**一个项目一个 Codex Agent 根目录**：`data/workspaces/<workspaceId>/<projectId>/.codex/`（同时是项目共享的 `CODEX_HOME` 与 Agent 工作区根；每个会话对应其中一个 Codex thread），保留 Codex 原生结构（`config.toml`、`sessions/`、`state_*.sqlite`、`skills/.system/`、`tmp/` 等），平台上下文放在同一 `.codex` 下：`AGENTS.md`、`inputs/project-docs/`、`inputs/repo/`、`memory/`、`skills/<skill-key>/SKILL.md`、`agents/<agent-key>.md`、`workspace/sessions/sess--<sessionId>/{temp-docs,work,outputs}/`、`runs/`；创建项目阶段上传先缓存在 `data/tmp/<workspaceId>/uploadtmp--...`，`.codex` 初始化后移动到 `.codex/inputs/project-docs/`，已初始化项目上传直接落 `.codex`。Codex 会强制重建 `skills/.system`，Reintest 初始化后删除其中默认 Skill，仅保留 `.codex-system-skills.marker` 阻止重装。方案/用例提案按会话隔离：`plan_versions.strategy.sessionId` 记录提案归属，`GET /plan?sessionId=`、`create_test_cases` 合并/归档与前端应用状态都按当前会话过滤，避免同项目并发会话串扰。`config.toml` 只写静态配置（`approval_policy=never`、`sandbox_mode=read-only`、关闭 shell/unified_exec/browser/computer-use/plugins/apps 等），每轮动态的 loopback LLM/MCP 端口通过 `thread/start|resume` 的 `config` 覆盖传入，避免并发会话写坏共享 config.toml；`project_doc_max_bytes=0` 避免误读上层仓库 AGENTS.md，路径契约由 worker 注入 `baseInstructions` 并写入项目根 `AGENTS.md`。项目文档/临时文档/记忆/会话状态路径均为相对 `storageKey`，DB/事件不存绝对路径；`memory/projectmem--<status>--<category>--<slug>--<id>.md` 是 Agent 读取的项目记忆权威文件，DB `project_context` 为 UI 镜像；会话删除只删 `.codex/workspace/sessions/sess--<id>` 并通过 `thread/delete` 删除对应 Codex 线程，项目删除整体移除 `data/workspaces/<workspaceId>/<projectId>`。
- 平台工具与工作区工具（`browser`、`read/grep/find/ls`、`record_inventory/behaviors/cleanup/understanding/slice_plan/get_test_design_status`、`create_test_cases/update_test_cases`、`save_test_code`、`AskUserQuestion`、`render_a2ui` 等）通过进程内 **MCP Streamable HTTP**（`backend/agent/src/agents/mcp-server.ts` + `runtime-tools.ts`）暴露给 Codex；会话事件映射 Codex 通知为 RuntimeEvent（`tool_start/tool_end/message_end/notice/heartbeat/agent_settled`）。原生子 Agent 线程由 Codex `multi_agent` 管理；其 MCP 调用按 `_meta.threadId` 与主线程隔离：只读 deny-list（状态/用例/笔记/记忆/环境/保存脚本）、独立 browserKey、不计入主线程预算、子线程跳过主线程 tool gate。
- 每线程配置覆盖：`config.toml` 只写静态配置（原子、内容不变不写）；`model_reasoning_effort`、`model_context_window`、`model_auto_compact_token_limit`、`features`（含 `multi_agent`）、loopback LLM/MCP 地址全部通过 `thread/start|resume` 的 `config` 覆盖传入（已用真实 app-server 验证 per-thread `features.multi_agent=true` 生效）。项目共享 `skills/` 与 `agents/*.md` 按内容比对后原子写，避免并发覆盖。
- Codex 默认 `model_reasoning_effort="low"`（`CODEX_REASONING_EFFORT` 可覆盖），`model_context_window=1000000` / `model_auto_compact_token_limit=200000`（`CODEX_AUTO_COMPACT_TOKENS` 可调；实测模型元数据窗口约 258400，默认 200k 避免 100k 过早压缩造成数分钟停顿）；Codex 通过本机回环 LLM 输出代理访问网关，未指定时注入 `max_output_tokens`（默认 32768，`CODEX_MAX_OUTPUT_TOKENS` 可调）。`project_doc_max_bytes=0` 避免误读上层仓库 AGENTS.md，路径契约由 worker 注入 `baseInstructions` 并写入项目根 `AGENTS.md`（Codex 实际不读取该文件）。
- 线程持久化：`agent_sessions.runtime='codex'`，`runtime_session_id` 保存 Codex threadId；同一会话下一轮通过 `thread/resume` 恢复上下文；resume 失败发 `agent_notice`（`thread_resume_failed`）并新建线程；所有退出路径（完成/中止/错误/超时）都持久化 `runtimeSessionId/runtimeSessionFile`。`thread/steer` 对应运行时 `steer`（预算告警与理解闸门进入起草），`turn/interrupt` 对应 abort。
- 探索时限：移除固定墙钟硬超时（默认 `timeoutMs=0`，可用 `AGENT_ORCHESTRATOR_TIMEOUT_MS` 显式开启）；orchestrator 探索工具调用默认上限 400（`AGENT_BUDGET_MAX_EXPLORATION_CALLS_ORCHESTRATOR` 可调），达到上限后仍允许状态记录/清理/提交用例等 wrap-up 工具；原生子 Agent 不受主线程预算计数。另有**无活动看门狗**：整轮 10 分钟没有任何模型/工具/流式/心跳事件（`AGENT_STALL_MS` 可调）时自动中断并置 error；任意 Codex 通知每 5s 触发心跳刷新 liveness。用户点击停止时，控制任务会在确认无人持有会话 advisory lock 后把孤儿 running 会话收敛为 idle/aborted 并写入 `run_finished`。
- Agent system 枚举：`generation`（生成 + 修复）与 `execution`（执行），每个 system 各有一个启用的 orchestrator；当前内置 Agent 共 4 个：`orchestrator`、`executor`、`page-scout`、`code-exporter`。

## 2. Agent 定义准则

### 2.1 角色与职责
- **Project Agent（orchestrator）**：唯一对话控制平面，也是测试生成与失败修复的主执行者。负责理解目标、自适应探索（必要时派生只读原生子 Agent）、维护测试设计状态与知识黑板、通过理解闸门、提交待审用例提案并自查覆盖；失败用例的复现/诊断/修订也在本循环内完成。它不是固定流水线，也不要求每个请求都先问问题。
- **按需原生子 Agent（非注册表 Agent）**：通过 Codex 原生多 Agent 工具临时派生、用完即弃的子线程；按业务问题/模块/流程分工，不按信息源分工；探索类可在本切片内写探测（限专属前缀数据 + 自清理），禁状态/用例/笔记/记忆/环境写入、禁切换角色、禁再派生，返回结构化事实/未知项/残留清单/候选用例 JSON；主 Agent 负责核实、写黑板与提交提案。简单应用不派生。
- **Execution 系统（不在本次生成侧清理范围）**：
  - `executor`：运行时执行主 Agent（Runtime Browser Agent）：按自然语言步骤由 Browser Use Agent 框架驱动 observe → act → verify；不生成脚本、不进入对话会话。
  - `page-scout`：页面摸排 Agent（execution 系统，只读）：按自然语言用例步骤逐步走查页面，输出中文“页面摸排报告”；遵循 `live-page-reconnaissance` skill。
  - `code-exporter`：运行后 Code 导出 Agent：从 action trace 生成只读 Playwright Python 代码；遵循 `playwright-python-test-scripts` skill。
- **用例编写归属**：主 Agent 直接持有 `create_test_cases` / `update_test_cases`（heal 轮次另有 `save_test_code`），按里程碑、知识黑板与契约校验提交提案。规则在 `natural-language-test-cases` / `coverage-audit` skill 中。
- **行为驱动的测试生成闭环（通用，不针对具体项目）**：`intake → inventory → probing → cleanup → understanding → drafting → review`（详见 1.1 与 `docs/optimization/test-generation-v2-milestones.md`）：`record_inventory` 记录实体与 capabilities，`record_behaviors` 增量记录行为证据（含 source/confidence），`record_cleanup` 逐视图验证清理，`record_understanding` 记录理解总结/阻塞未知与矛盾/起草切片，`get_test_design_status` 返回缺口/理解/清理/用例追踪；确定性闸门阻止在状态缺失、缺口未关闭、清理 pending 或理解闸门未通过时提交用例。

### 2.2 提示词（soul）写法
- 一个 Agent 只承担一个清晰职责；先说明身份/目标，再说明可用工具、输入来源、输出格式、禁止事项和失败处理。
- 原生子 Agent 的任务 brief 必须明确：目标问题、范围与排除、已知事实、允许工具、禁止事项（禁写平台状态/禁切换角色/禁再派生；写探测须带专属前缀并自清理）、输出格式（结构化 JSON 或简洁总结）、预算；主 Agent 评估子 Agent 失败状态而不是假设成功，失败切片由主 Agent 自行补查或记录 blocked。
- 主 Agent 提示词应写原则而非固定编号 SOP：意图明确先行动；只在缺少阻塞决策时提问（最多一轮、推荐项优先）；按需派生子 Agent、酌情并行；不按信息源拆 Agent；保留确认闸门；不写站点专项规则。
- 敏感信息规则：密码/Token 不进提示词或工具参数；凭据走 `request_secret` 安全卡片。

### 2.2.1 Agent / Skill 迭代准则（实验驱动）

- **先裸跑**：新能力/新场景先用朴素最小提示词与默认工具跑基线，记录失败现象与根因，不预先堆叠规则。
- **第二次才沉淀为 Skill**：同一个错误在独立新项目中**第二次出现**后，才把该通用规则/检查项写入对应 Skill；每次沉淀记录错误 ID、出现次数、触发条件与证据。仅出现一次的问题先修复或继续观察。
- **优先改底层逻辑**：能从确定性代码/守卫/契约/工具校验/状态机从根源避免的问题，优先改底层逻辑，不依赖提示词约束；只有无法确定性解决时再写 Skill/提示。
- **实验对比**：Agent/Skill/编排改动按 `docs/optimization/test-generation-acceptance-plan-20261230.md` 用全新项目、相同数据集原始提示词做单因素对比，以客观指标（数量、覆盖、契约、清理、耗时、token/工具调用、静默等）决定；实验原始输出为本地未入库产物；仅主观偏好（业务优先级权重、文案风格、可接受折中等）由人决定。
- **保持通用**：不得为某个测试数据写站点专项规则或临时修改 Agent 设定换取通过。

### 2.3 工具权限原则
- 每个 Agent 的 `tools` 是最小权限白名单：只给完成本职责必需的工具。
  - **Project Agent（orchestrator）**：`create_project`、`update_environment`、`request_secret`、`AskUserQuestion`、`control_panel`、项目/环境/代码仓/用例/运行/记忆读取、`write_project_memory`、`delete_project_memory`、`propose_project_memory`、`browser`、`write_exploration_notes` / `read_exploration_notes`、`record_inventory` / `record_behaviors` / `record_cleanup` / `record_understanding` / `record_slice_plan` / `get_test_design_status`、`get_coverage_snapshot`、`create_test_cases` / `update_test_cases`、`save_test_code`（heal 轮次使用）、`render_a2ui`、`workspace_sync` + `read/grep/find/ls`；不拥有 `bash`。
  - **Execution 主 Agent（executor）**：项目/环境/代码仓/用例/运行/记忆读取、`browser`、`workspace_sync` + `read/grep/find/ls`；不拥有任何项目/环境/用例/上下文写工具。
  - **Code Exporter（execution）**：项目/环境/代码仓/用例/运行/记忆读取、`workspace_sync` + `read/grep/find/ls`；只读。
  - **Page Scout（execution）**：`browser`、项目/环境/代码仓/用例/运行/记忆读取、`workspace_sync` + `read/grep/find/ls`；只读。
- 环境/凭据/项目创建/上下文/测试设计状态/用例提案/失败修复归生成主 Agent；执行侧通过 `EXECUTION_FORBIDDEN_TOOLS` 在运行时硬过滤写权限。
- Skill（`backend/agent/skills/`）采用懒加载目录：`runtime-tools.ts` 的 `buildSkillCatalog` 把该 Agent 绑定的 skill 名称、描述与 `SKILL.md` 路径写入提示词（orchestrator: `web-app-exploration` + `behavior-probing` + `natural-language-test-cases` + `coverage-audit`；executor: `runtime-browser-execution`；code-exporter: `playwright-python-test-scripts`；page-scout: `live-page-reconnaissance`）；模型匹配任务后用 `read` 工具读取 `SKILL.md`。`policy.ts` 只读放行 skill 目录，模型真实读取成功后写入 `skill_loaded` 事件（带 `toolCallId`）。
- 新工具加入 `AGENT_TOOL_CATALOG`（`packages/shared/src/agent-tools.ts`）和 `backend/agent/src/agents/tool-catalog.ts` 工厂，否则 `check:agents` 会失败。
- 右侧面板页签采用“Agent 跟随模式”：默认 `following`，用户手动点击任意面板/页面页签后进入 `user` 控制状态，Agent 的 `panel_state` 只记录建议页签，不再抢切页；点击面板顶部“跟随 Agent / 由我控制”可恢复跟随并打开最新建议页签。
- 需要用户确认的副作用必须通过 `pending_actions`/提案机制，不允许子 Agent 或普通工具绕过；保持每会话一张等待卡的不变量。

### 2.3.1 默认工具矩阵（最小权限）

| 能力 | Orchestrator | Executor | Page Scout | Code Exporter |
|---|---|---|---|---|
| 项目/环境/代码仓读取 | ✓ | ✓ | ✓ | ✓ |
| 用例列表/单条详情读取 | ✓ | ✓ | ✓ | ✓ |
| 用例脚本读取 | ✓ | ✓ | ✓ | ✓ |
| 运行/失败证据读取 | ✓ | ✓ | ✓ | ✓ |
| 项目记忆读取（目录+单条） | ✓ | ✓ | ✓ | ✓ |
| 项目记忆写入/删除 active | ✓ | — | — | — |
| 项目记忆 propose | ✓ | — | — | — |
| 项目/环境/凭据/交互/面板写工具 | ✓ | — | — | — |
| 测试设计状态 / 知识黑板 | ✓ | — | — | — |
| 创建/修改用例提案 | ✓ | — | — | — |
| 保存脚本（heal / script 回退模式） | ✓（heal） | — | — | — |
| 浏览器 | ✓ | ✓ | ✓ | — |
| 工作区代码读取 | ✓ | ✓ | ✓ | ✓ |
| 原生子 Agent（运行时原生 multi_agent，探索类可写探测） | ✓ | — | — | — |

说明：执行平面在运行时按 `EXECUTION_FORBIDDEN_TOOLS` 硬过滤所有写项目/环境/用例/记忆工具；用例新增/修改和脚本修订只生成待用户确认的提案版本，应用后才生效。写前页面摸排与运行期动作证据写入 grounding stats / execution_touches。

### 2.4 定义存储、版本与发布
- 内置 Agent 定义在 `packages/shared/src/agent-defaults.ts`；改变内置提示词/工具/描述时递增 `DEFAULT_AGENTS_VERSION`。`registry.ts` 的 `ensureWorkspaceAgents` 会把未定制（`is_customized=false`）的内置 Agent 滚动到新版本；用户手工编辑过的保留。
- 工作区 Agent 定义存 Postgres `agents` 表（workspace 级，`soul/tools/model/subagents/enabled/is_orchestrator/system/version`）；每个 `system`（generation / execution）各有且只有一个 `is_orchestrator=true` 的启用 Agent（唯一索引 `(workspace_id, system)` 保证）。
- Agent 的 `model` 可为空（继承 `LLM_MODEL`）或指定模型；每个子 Agent 独立解析模型，不继承主 Agent 模型。
- 新增/修改 Agent 后必须运行：
  ```bash
  pnpm -r typecheck
  pnpm check:agents
  pnpm test
  ```
- 需要真实行为验证时，使用 `browser-skill` 打开 Reintest UI，检查对话步骤轨迹与 Agent 运行状态、计划确认卡、用例提案与覆盖审计、代码生成/执行结果与修复状态。

### 2.5 测试与稳定性约定
- 原生子 Agent 单次任务 brief 要限定范围（业务问题/模块/文件/期望 JSON 输出），避免开放式勘察；子 Agent 失败或超时视为该切片未覆盖，由主 Agent 自行补查或如实记录 blocked。平台状态写入由 MCP deny-list 强制，破坏性操作由 browser 的会话级 owned-marker 守卫强制（该守卫对子 Agent 同样生效，因为 ownership 集合按会话共享）。
- 并行子 Agent 共享同一会话工作目录与项目 `.codex`，各自使用独立 browserKey（`${browserKey}:${threadId}`）以避免争抢同一个 CDP 页面；但 `ownedMarkers`/`createdUrls` 是**会话级共享的同一 Set**（`browser.ts` 的 `sessionOwnership`），所以子 Agent 建的记录会进入主线程可见的待清理集合，破坏性守卫也对子 Agent 生效。平台状态与提案仍只在主线程写入；`persistOwnership` 使用带 pid+序号的唯一临时文件名，避免并发写坏 `browser-ownership.json`。
- 代码生成/修复流程的既有约束：
  - 写脚本前必须先由 `page-scout` / `page-recon.ts` 在真实浏览器中按自然语言步骤逐步摸排页面；脚本只能使用摸排报告中真实观察到的 role/name/label/placeholder/testid/href 与文案，禁止凭计划文字猜测定位器；摸排报告写入 `executions.stats.grounding` 并在运行页“探索过程”与“运镜”回放中展示；
  - `save_test_code` 必须通过锚点/结构/locator 校验与 live 验证；
  - `BASE_URL` 必须保留环境配置原值（含子路径/尾斜杠），脚本统一使用 `page_url()` 拼接；grounding / verify / Runner 使用统一 `PAGE_LOCALE`（默认 `zh-CN`）；
  - Runner 对 Playwright click/fill/select/press/check/upload/assert/goto 注入动作级取证（elementMeta.actionType/locator/label/box/viewport/stepIndex/stepDescription + 动作截图），供运行页元素框选和步骤回放使用；
  - 失败修复（heal 轮次，由主 Agent 处理）必须先 `update_test_cases` 再 `save_test_code`（脚本修订挂在提案版本上），且不得削弱断言、不得改变用例测试目标；`healMode` 修复模式保留断言数量与提案附件校验；
  - 失败分类在准备层确定性完成，不要为了省事把所有失败都交给主 Agent 修复；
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
| 运行时/提示词编译/工具桥 | `backend/agent/src/agents/runtime.ts`、`codex-runtime.ts`、`mcp-server.ts`、`runtime-tools.ts`、`tool-catalog.ts`、`coverage-tools.ts` |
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

## 5. 测试用例生成质量验收标准（Quality Bar v4，对标 TestSprite）

任何“帮我测试某 Web 应用/某几个功能模块”的生成结果，都按以下标准验收；验收只使用真实项目会话记录与 `pnpm`/数据库可复核证据，不以口头总结或单次演示作为通过依据。标准必须保持**应用无关**，禁止为某个具体站点写专用规则或临时调参。

### 5.1 验收方法（可复核）
1. 在同一工作区创建一个**全新项目 + 全新会话**，输入用户原始通用提示词；通过真实浏览器 UI（`browser-skill`）观察并操作确认卡片，不篡改 Agent 提示词、skill、工具白名单或模型参数。**提示词必须像真实用户随口说的一句话**：只给 URL，最多补一句是否需要登录（如「帮我测试 <url> 这个项目，站点可免登录访问」）。禁止在提示词里塞覆盖清单（计算/状态流转/跨实体/校验与负向/搜索筛选/权限角色/持久化）、清理要求、文档链接或仓库路径——那等于把评分标准提前告诉被测 Agent，属于作弊，该轮结果作废。
2. 校验证据源：`.reintest/test-design-state.json`（inventory/behaviors/cleanup/cases）、`plan_versions` 与 `test_cases` 中应用版本的真实行数、`.reintest/test-cases/*.md` 文件数、`session_events` 中的工具/清理记录；报告任何一项不一致即视为未通过。
3. 记录基线：对同一应用/同一原始提示词，统计竞品（参考 TestSprite 生成用例录屏/现有基线文档）生成的用例数、覆盖模块与断言深度；示例基线：Invoice Ninja Demo 为 11 条用例。默认数量门槛为 $\ge 5\times N_{comp}$（全部/全量测试）；若任务限定模块，则以同范围竞品基线乘 5，且每个目标模块都必须有足够独立用例；若用户指定更高倍数 $K$，按 $\max(5, K)\times N_{comp}$ 执行。所有测试数据均需达到 5×，且质量与功能覆盖度不得低于竞品。
4. 生成验收记录（应用、提示词、竞品基线、行为数、用例数、清理状态、红线、各项得分、总分、结论、遗留缺口），建议写入 `docs/optimization/acceptance-<YYYYMMDD>/`。

### 5.2 数量门槛
- 默认：竞品同范围用例数的 **≥5 倍**（例如竞品 11 条 → ≥55 条）；用户明确要求更高倍数时按更高倍数执行；模块化任务同时满足每个目标模块至少 1 条完整交易用例，且目标模块合计达到门槛。
- **禁止凑数，同时保持端到端场景完整性**：每条用例应是一个有业务意义的完整 E2E 场景/事务（可串联多个相关的功能点、步骤与断言，覆盖同一业务规则链）；不要为了数量把一个连续场景机械拆成多个微用例/原子步骤用例。不同前置条件、角色、业务变体或独立风险/负向分支应形成不同场景。近似重复、重复断言、只写页面检查会被数量质量双扣分。

### 5.2.1 低数量归因诊断（低于数量门槛时强制执行）
不能直接以“应用小/功能少”结案；必须用证据区分以下两类根因并修复：
1. **探索深度/广度不足（信息不足）**：inventory 漏掉可见模块或把可访问模块随意标 secondary/skipReason；core/secondary 仅有页面壳或只读行为；capabilities 与必需行为缺口未关闭；没有探测校验/负向、状态变体、边界计算、权限/多角色、持久化、跨实体、搜索空态/边界；blocked/partial 没有实际尝试或没有收集可用凭据/环境。修复方式：回到 `web-app-exploration` + `behavior-probing` 补全模块/能力/行为证据，先补信息再写用例。
2. **用例设计不足（信息充足但场景覆盖太少）**：verified 行为数量不少，但只写了少数 happy path，缺少不同业务场景/变体（如校验/负向、权限角色、边界计算、状态反转、搜索空态、持久化、导出/报表等）；或把本应保留完整业务链的场景写成零散检查。修复方式：在 `natural-language-test-cases` / `coverage-audit` 中按“完整业务场景/独立变体 = 一条用例”补充场景；一个 E2E 场景可以覆盖多个相关功能点，不要机械拆碎，禁止制造近似重复用例凑数。
- 验收报告必须给出：模块总数/已覆盖模块、每个 core 实体的 verified 行为数、verified 行为数/用例数比值、场景覆盖审计结论（哪些业务场景/变体/角色/负向缺失）、数量缺口，以及归因属于探索不足还是场景设计不足或两者兼有。
- 为达到 5× 而不凑数，按实体/模块系统设计端到端业务场景：创建/读取/更新/删除完整事务、校验或非法/重复/边界负向场景、取消/未保存场景、列表/筛选/搜索空态与分页排序场景、每个计算变体（固定/百分比/税/数量边界）、每个状态流转与反转场景、跨实体同步、选择器预填、转换/克隆、每个角色的权限差异、刷新持久化、导出/报表/审计等。一个完整业务场景应串联其必要的多步操作与多个相关断言，不要把一个连续流程机械拆成微步骤用例；不同前置条件/角色/变体/独立风险才拆成不同场景。

### 5.3 质量评分（100 分，低于 80 分不得交付）
| 维度 | 分值 | 满分要求 |
|---|---|---|
| 1. 行为覆盖完整性 | 25 | 所有 `verified` 行为均被至少一条用例实际断言（`uncoveredBehaviors=[]`），无无效引用；core 实体具备 create/read/update/delete/计算/状态流转等能力推导出的必需行为；跨实体同步、选择器预填、转换/冲销、未保存守卫、校验/负向、搜索过滤、报表/聚合、认证会话等全局行为按证据覆盖；secondary 有轻量读或明确 skipReason。 |
| 2. 业务深度与断言强度 | 25 | 用例是自包含真实业务事务：自建前置 → 执行业务操作 → 精确断言金额/状态/跨页面/跨实体结果；`description` 以「通过标准（What counts as a pass）：」开头且给出可判定的终态；steps 同时含 action 与 assertion，文案/路由/金额/状态为探测到的真实值；无“运行时确认/可能/若出现…”等不可判定占位；对同一规则覆盖关键变体（如固定+百分比折扣、部分+全额付款、状态流转+回滚）。 |
| 3. 证据真实性与可追溯 | 15 | `behaviorRefs` 全部指向 `verified` 行为且对应断言真的证明该行为；不虚构 UI 文案、金额、清理动作或实际未探测的能力；blocked/gap 如实保留原因；缺陷行为标注【已知缺陷观察】且断言仍按合理业务预期书写（不把缺陷写成期望）。 |
| 4. 数据隔离与清理闭环 | 15 | 写用例全部使用 `${TIMESTAMP}` 唯一前缀并自包含创建前置；清理步骤按依赖逆序、只使用实际观察到的清理能力（有 Purge 才写 Purge，软删无 Purge 时如实标注 Deleted 残留）；有清理 action 与清理后 assertion；`mutates`/`dependsOn`/`isolationScope` 准确且无自依赖/环；清理后证据状态为 verified 或有具体 blocked 说明。 |
| 5. 可执行与可交付性 | 10 | 步骤可被另一个执行 Agent/人员无歧义复现；路由、字段名、按钮/菜单文案、选项与状态值均来自真实观察；不依赖隐藏上下文、临时浏览器 ref 或网站特定假设；16:9 常规桌面视口下可操作；case md 工件与计划版本一致。 |
| 6. 缺陷、风险与未覆盖透明度 | 10 | 明确列出未验证/blocked 行为、已知缺陷及清理限制、依赖或环境假设；不夸大覆盖；对不确定预期给出可验证问题而不是猜测断言。 |

### 5.4 红线（任一触发即验收失败）
- 伪造探索证据、行为记录、用例数量、测试文件或清理结果；口头声称与数据库/状态文件不一致。
- 写入未观察到的清理动作（例如 UI 无 Purge 却写 Purge）、虚构金额/状态/页面文案，或断言依赖“运行时确认/可能/待确认”。
- `behaviorRefs` 缺失、引用未验证行为或出现 `invalidBehaviorRefs`；存在 `uncoveredBehaviors` 却宣称通过。
- 写用例缺少唯一前缀、清理 action/assertion，或清理处于 pending/stale 仍通过。
- 用重复/拆碎用例凑数量；用静态“页面有某列/按钮”主导计划。
- 将密码、Token 等凭据写入提示词、笔记、事件或工具参数；或用站点专属硬编码/临时修改 Agent 设定换取特定验收通过。

### 5.5 等级与竞品对比结论
- **A+**：≥90 分，达到数量门槛（含倍数要求），零红线，且相对竞品无遗漏覆盖并至少在深度/数量上明确优于竞品。
- **A**：≥80 分，达到默认数量门槛，零红线，覆盖完整、断言可判定。
- **B（需改进）**：70–79 分或数量达到但深度/清理/证据存在可修复缺口。
- **Fail**：<70 分或触发任一红线。
- 与竞品对比必须输出覆盖矩阵（实体/模块 × 行为类型）、精确断言对比、数量、已知缺陷与清理状态；不得只比较总数。

### 5.6 标准演进（用标准提升质量）
- 标准版本化（当前 **Quality Bar v4**）；每一轮验收后复盘最大失分项与竞品差距，将新发现的质量要求沉淀为本文件的更高门槛（例如新增必测行为族、提高断言/清理/独立性要求、提高倍数或每个模块最低用例数），再应用到所有后续测试数据集。
- 任何标准调整必须是通用的、可复核的，并同步记录版本与理由；不得为单一测试数据做专项规则或绕过红线。

