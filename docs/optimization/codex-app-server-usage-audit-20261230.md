# Codex App Server 使用审计与改造记录（2026-12-30）

范围：生成用例 + 修复用例控制平面（`backend/agent`）；执行平面（runner / executor / page-scout / code-exporter）不在本次改造内。
协议依据：本机 `codex-cli 0.164.0-alpha.11.1` 的 `codex app-server generate-json-schema` 输出、官方 app-server 文档、以及临时 `CODEX_HOME` 下的真实 app-server 烟测。

## 1. 审计结论（改造前的主要问题）

| # | 问题 | 证据 | 影响 | 处置 |
|---|---|---|---|---|
| 1 | 会话每次 Agent Run 都新建短命 app-server 进程，并重写项目共享 `.codex/config.toml` 的 model/effort/context/features；仅按 sessionId 加锁，同项目并发会话会串配置或读到半截文件 | `codex-runtime.ts`（旧 985-1005）、`worker.ts` | 稳定性：并发会话配置串台 | **已修**：`config.toml` 只写静态配置（内容不变不写）；model/reasoning effort/context/auto-compact/features/loopback 地址全部通过 `thread/start|resume` 的 `config` 覆盖传入。已用真实 app-server turn 验证 `features.multi_agent=true` 的 per-thread 覆盖生效（可用工具 `multi_agent_v1__spawn_agent / wait_agent / send_input / close_agent / resume_agent`） |
| 2 | 每次运行无条件 `cp` 全部 skills 并重写所有 `agents/*.md`，并发覆盖/半写风险 | `codex-runtime.ts`（`syncProjectAgentAssets`） | 稳定性/性能 | **已修**：逐文件比对内容，变化才以 tmp+rename 原子写；skill 目录递归按文件同步 |
| 3 | 原生 `multi_agent` 默认关闭，只作按项目名/环境变量触发的实验臂；平台自研 MCP `run_specialist` 同步委派 600s 超时会丢结果，超时后子任务继续跑 | `codex-runtime.ts`、`worker.ts`、`delegation-tool.ts` | 质量/稳定性/安全 | **已修**：删除 `REINTEST_MULTI_AGENT_ARM`/`EXP-MA-*` 实验分支与平台委派链（`delegation-tool` / `run.ts` / `list_agents` / `run_specialist`）；生成/修复 orchestrator 默认启用原生 `multi_agent`；按需派生规则写入 soul + skill |
| 4 | 子线程事件映射不全 + 线程判定 bug：非主线程只转发 MCP toolCall；`turn/started` 不校验 threadId 就清空全局 reasoning；无活跃 turn 时把任意线程当主线程；`tokenUsage/updated` 不区分线程；无 `heartbeat` | `codex-runtime.ts` 通知处理 | 可观测性/看门狗误杀 | **已修**：`turn/started` 校验 threadId；`isPrimaryThread` 以当前主线程 ID 判定；usage 仅记主线程；任意通知每 5s 触发 `heartbeat` 事件刷新 worker liveness；跟踪子线程并在 dispose 时关闭其独立 `browserKey` 的浏览器会话 |
| 5 | 子 Agent 只读保护依赖 `_meta.threadId`，且 deny 列表缺 `save_test_code`/`record_understanding`；子 Agent 调用计入主线程 BudgetTracker；browser `type` 误用父 `browserKey` | `mcp-server.ts`、`runtime-tools.ts`、`browser-tool.ts` | 安全/预算 | **已修**：deny 列表补 `save_test_code`、`record_understanding`；子线程跳过主线程 tool gate（独立预算）；子 Agent `browser(open, role)` 也被拒绝；修复 `typeBrowserRef` 使用 `effectiveBrowserKey` |
| 6 | `thread/resume` 失败仅 `console.warn` 后静默新建 thread；失败/中止路径不持久化 `runtimeSessionId` | `codex-runtime.ts`、`worker.ts` | 上下文丢失无感知 | **已修**：resume 失败发 `notice` 事件（`agent_notice`）；stall/abort/error 路径都保存 `runtimeSessionId` 与 `runtimeSessionFile` |
| 7 | 未处理 `configWarning` / `thread/compacted` / `contextCompacted` / `thread/status/changed` 等通知；错误码被丢弃、无瞬时错误重试 | `codex-runtime.ts` | 配置漂移静默、压缩不可见 | **部分修**：`configWarning`、`contextCompacted` 转为 `notice` 事件并入库；错误码保留待后续；未做自动重试 |
| 8 | 生成平面遗留多 Agent（discovery/planner/healer 等 7 个内置 Agent）、Evidence Brief 链、planner 兜底、healer 独立路径；heal 角色判定耦合在工具里 | `agent-defaults.ts`、`agent-tools.ts`、`evidence-brief.ts` 等 | 双轨事实源、改不动 | **已修**：删除 7 个生成专家、Evidence Brief 链与兜底、委派注入；heal 并入主 Agent 循环（orchestrator 新增 `save_test_code` / `propose_project_memory`，heal 轮次通过 `healMode` 保留原 healer 的“断言不削弱 / 必须先 update 再 save / 写 proposed 版本”护栏）；`heal_runs` 确定性状态机保留 |
| 9 | 黑板只有结果没有认知过程：无 unknown/hypothesis/contradiction/confidence/source；缺 Understanding Gate；第二阶段并行起草只靠提示 | `test-design/types.ts`、`tools.ts`、`coverage.ts` | 理解是否充分不可判定；并行起草不触发 | **已修**：`TestDesignState` 新增 `knowledge`（unknown/hypothesis/contradiction）与 `understanding`（summary + draftStrategy slices）；新增 `record_understanding` 工具；`record_behaviors` 支持 `source/confidence` 且非 browser 来源不能标 verified；新增 understanding milestone + 确定性闸门；闸门首次通过时 worker 发 `understanding_gate_passed` 事件并 `steer` 进入起草（parallel 模式提示派生只读起草子 Agent） |
| 10 | 动态上下文 suffix 每轮塞进 `baseInstructions` 破坏 prompt 缓存；上下文窗口/effort 硬编码；宿主 skills 可能被 Codex 原生发现；`AGENTS.md` 写而不读 | `codex-runtime.ts`、`worker.ts` | 速度/成本/技能污染 | **部分修**：auto-compact 默认由 100k 调到 200k（实测模型元数据 `model_context_window=258400`；2026-12-30 Invoicing 实测在 ~99k input tokens 触发 auto-compact 两次，分别约 5 分钟/约 2 分钟无事件、压缩后 context 降到 ~40k——是 17min 目标的重要耗时项）；suffix 仍在 `baseInstructions`（每 job 重传）；`model_context_window=1000000` 仍为覆盖值；Codex 仍可能发现 `~/.agents/skills` 宿主技能；`project_doc_max_bytes=0` 使 `.codex/AGENTS.md` 实际不被 Codex 读取（契约由 worker 注入 baseInstructions）。列为下一轮实验项 |

## 2. 协议能力使用对照（0.164.0-alpha.11.1）

| 能力 | 改造后状态 | 用途/建议 |
|---|---|---|
| `thread/start|resume|delete` | 已用 | resume 失败已可见；子线程由 Codex 管理 |
| `turn/start|interrupt|steer` | 已用 | steer 已用于预算告警与 Understanding Gate 进入起草；`turn/start` 的 `model/effort/outputSchema` 未用 |
| `thread/start|resume` `config` 覆盖 | **已用（扩展）** | model_reasoning_effort / context / auto-compact / features.multi_agent / loopback / MCP 均走 per-thread 覆盖 |
| 原生 `multi_agent`（spawn_agent / wait_agent / send_input / close_agent / resume_agent） | **默认启用（生成/修复）** | 按业务问题/模块派只读子 Agent；起草切片并行 |
| `thread/fork` / `thread/compact/start` / `thread/inject_items` / `thread/goal/*` / `thread/read|turns/list|items/list` / `skills/list` / `model/list` / `mcpServerStatus/list` | 未用 | 下一轮：分区压缩、结构化输出、技能白名单、模型能力探测 |
| `turn/start.outputSchema` | 未用 | 可用于子 Agent 证据 JSON 与起草切片输出校验 |
| `item/mcpToolCall/progress`、MCP progress | 未用 | 长工具进度/心跳（当前用 5s 通知心跳兜底） |
| `requestUserInput` / permissions / approvals / elicitation | 空答案 / cancel / never | 平台侧确认闸门继续走 MCP `pending_actions`/A2UI；Codex 层保持 `approval_policy=never` + `sandbox=read-only` |
| 子线程事件 | 部分 | 子线程 MCP 工具调用映射到 tool_start/tool_end；消息/推理不注入主对话，但心跳保持 liveness；`collabAgentToolCall`/`subAgentActivity` 映射为原生工具事件 |

## 3. 实测证据

- 临时 `CODEX_HOME` 启动真实 `codex app-server`，`thread/start` 的 `config` 传入 `features.multi_agent=true` 与 `model_reasoning_effort:"low"`，`thread/start` 返回 `reasoningEffort:"low"`；实际 turn 中模型可见工具：`multi_agent_v1__close_agent, multi_agent_v1__resume_agent, multi_agent_v1__send_input, multi_agent_v1__spawn_agent, multi_agent_v1__wait_agent`。证明 per-thread 覆盖对 features 与 effort 均生效。
- 未设置 `web_search="disabled"` 时网关拒绝 Codex 的 `web_search` 工具（400 unknown variant），生产 `config.toml` 已保持 `web_search = "disabled"`。

## 4. 下一轮待办（未在本轮实施）

1. 时间预算 17min：以三数据集实测为主；视结果启用 `turn/start` 阶段化 model/effort、`thread/compact/start` 阶段压缩、浏览器批量只读动作、快照裁剪。
2. 子 Agent 输出结构化：`turn/start.outputSchema` 或平台校验，降低主 Agent 合并成本。
3. 黑板并发写：`saveTestDesignState` 目前直接 writeFile，需要加锁 + tmp/rename；如需子 Agent 直接写黑板，追加 append-only 证据区。
4. 技能隔离：`skills/list` 校验并禁用宿主技能；决定 `.codex/AGENTS.md` 的去留（当前 Codex 不读）。
5. prompt 缓存：稳定 `baseInstructions`，动态 suffix 走追加消息/`thread/inject_items`，实测 cacheRead。
6. 看门狗与超时：区分长任务与无响应；为 `-32001`/429/5xx 增加退避重试；把 MCP 取消贯通到浏览器操作。
