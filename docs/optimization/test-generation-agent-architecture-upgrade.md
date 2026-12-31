# 测试生成 / 修复 Agent 架构升级：调研与目标架构

日期：2026-12-30
范围：仅“生成用例 + 修复用例”控制平面；运行测试（executor / page-scout / code-exporter / runner / 调度）不在本次改造范围内，仅作为外部边界。

## 1. 目标

在 Reintest 里，用户输入“帮我测试项目 XXX”后，后台像一位 AI 测试工程师那样工作：

1. **自适应理解项目**：主 Agent 先判断项目复杂度。简单项目自己看完文档、扫代码、操一遍页面即可；复杂项目（多模块、权限、支付、计算等）按需派生几个子 Agent，按**业务问题 / 模块 / 流程**分工并行调查。
2. **多源交叉验证**：文档、代码、Web 实际行为互相印证——UI 上看不懂的回查代码/文档，代码里推不出的去 Web 上操作验证，发现矛盾要能标出来。子 Agent 不按信息源（code / web / docs）划分。
3. **充分理解后才设计用例**：形成共享“项目知识”（功能、实体、行为、业务规则、证据、置信度、未知项、矛盾），达到“理解充分”再开始写自然语言用例。
4. **运行交给执行平面**：用例由 Browser Use agent 程序化执行（不在本次范围）。
5. **修复也是一次调查**：有问题的用例连同运行失败现场一起交回 Agent，Agent 先复现、查证据/代码/文档定位根因，再修用例（和对应脚本）。

架构目标：把“生成 + 修复”从遗留的固定多 Agent 流水线（discovery / planner / healer / Evidence Brief 交接 / planner 兜底等）收敛为一套新架构——**单主 Agent 循环 + MCP 工具 + Skill + 确定性状态与闸门（Codex App Server）**，按需并行子调查，共享知识黑板，运行测试为外部边界。

## 2. 现状问题（遗留盘点）

当前已是“单 Agent 循环 + Skill + MCP + tools”，但早期多 Agent 的残留仍并存：

- `packages/shared/src/agent-defaults.ts`：generation 系统仍挂 7 个内置 Agent——`discovery / planner / healer / requirements-analyst / coverage-reviewer / diagnostician / data-designer`。
- Evidence Brief 链路：`evidence-brief.ts`、`brief-tools.ts`、`planner-context.ts`、`planner-tools.ts`、`partial-snapshot.ts`、`gap-gate.ts`、`save_evidence_brief`。
- `worker.ts`：`synthesizeBriefFromTestDesignState` → `plan_fallback_started` 的兜底路径。
- `delegation-tool.ts`：`list_agents` / `run_specialist` 的生成平面注入。
- `heal.ts` + `[reintest:heal_request]`：修复仍走独立 healer 专家路径。
- AGENTS.md、内置 soul、工具矩阵、`check:agents` 仍描述旧角色。

核心问题：

1. **双轨事实源**：`.reintest/test-design-state.json`（新）与 Evidence Brief（旧）并存，改一处不知另一处是否被兜底触发。
2. **能力被固化为角色**：浏览器、代码仓、文档、状态工具应是主 Agent 手里的能力，而不是固定 Agent。
3. **生成与修复分属不同角色与入口**：修复本质是同一种调查，却走了独立专家 Agent。
4. **理解不可判定**：状态模型（`test-design/types.ts`）只有 inventory / behaviors / cleanup / cases，没有 `unknowns / hypotheses / contradictions / confidence / source`；无法表达“哪些规则未证实”“UI 与代码矛盾”“哪个未知最影响写用例”。
5. **并行度不自适应**：要么全串行慢，要么固定三 Agent 割裂；缺少“值不值得并行、派几个、派什么”的决策。
6. **文档与契约漂移**：不先清干净，后续速度/质量升级会在新旧两条路上各补一半。

## 3. 调研：主流多 Agent 架构对比

| 方案 | 核心机制 | 优点 | 问题 | 适合度 |
|---|---|---|---|---|
| 固定角色团队 / 流水线（当前遗留，CrewAI 式） | 预设 Research/Planner/Healer 等角色，按阶段交接 | 简单、可预期 | 角色与信息源割裂；摘要交接失真；为走流程而走过场 | ❌ 要删 |
| Swarm / 点对点 handoff | Agent 间互相转交控制权 | 轻量、去中心 | 无中心事实源，难审计、难挂确定性闸门 | ❌ |
| Supervisor + 固定 worker（OpenAI Agents SDK handoffs、LangGraph supervisor） | 中心路由到固定专长 agent | 有中心控制 | worker 仍是固定角色；每轮路由有推理开销；应对开放式调查偏僵 | ⚠️ 借路由思想 |
| 静态 orchestrator-worker 并行（Anthropic 研究系统） | Lead 规划，并行派 3–5 个子 agent，各自独立上下文，汇总 | 复杂查询耗时最多降 ~90%；子 agent 是“智能过滤器”；子 agent 写文件、主 agent 拿轻量引用 | 多 agent 约 15× chat token；只适合可并行的 breadth-first 调研；边界模糊会重复劳动 | ✅ 并行调查可借 |
| Magentic 动态 manager（Magentic-One / MS Agent Framework） | Task Ledger（facts / guesses / plan）+ Progress Ledger（是否满足、是否循环、是否进展、下一个谁）+ stall 计数触发 replan | 最贴合“看进展动态决定下一步”的自适应调查 | manager 每轮重规划成本高；官方承认在原始设计外未充分验证 | ✅ 借 ledger 与 stall 检测，不做每轮重路由 |
| 黑板（Blackboard） | 所有人向结构化共享知识写 fact/evidence/confidence/unknown，协调者按黑板状态激活下一步 | 单一事实源、可审计、与现有状态文件同构 | 本身不含调度，需配 manager | ✅ 作为共享真相层 |

### 3.1 选型结论：Swarm 还是 Supervisor？

**都不是，采用混合形态：中心调度（Supervisor 骨架）+ 黑板共享上下文 + 任务型临时子 Agent 在自己范围内自由跨源调查。**

理由：

- **不是 Swarm**：点对点 handoff 没有中心事实源、难审计、难挂确定性闸门、难约束浏览器单写者与自建数据 ownership；平台核心价值是状态可追溯与硬闸门（Quality Bar v4 红线）。
- **不是每轮重路由的纯 Magentic / Supervisor**：探索主循环本质是同一调查者的连续推理；每轮重新选 agent 既慢又贵。只在“这块值得并行 / 深挖”时才派生。
- **准确的定位**：Manager-led Dynamic Investigation（Hierarchical Orchestrator-Worker + Blackboard）。

## 4. 目标架构

### 4.1 拓扑

```mermaid
flowchart TD
    U["用户：帮我测试 XXX"] --> M
    F["失败用例 + 运行证据（运行页「让 Agent 看看」）"] --> M

    subgraph RT["Codex App Server 运行时（每项目共享 .codex = CODEX_HOME）"]
        subgraph GEN["生成 / 修复控制平面（本次改造范围）"]
            M["主 Agent（orchestrator，单一 Codex thread）<br/>目标 · 知识黑板读写 · 闸门 · 唯一写者<br/>浏览器写探测 · 用例提案 · heal 修复"]
            S["按需原生只读子 Agent（multi_agent spawn/wait）<br/>按业务问题 / 模块 / 流程分工<br/>用完即弃 · 禁写状态/用例/笔记/记忆/click-type"]
            BB[("项目知识黑板：test-design-state.json<br/>inventory · behaviors(source/confidence) · evidence<br/>knowledge(unknown/hypothesis/contradiction)<br/>understanding(summary + draftStrategy slices)<br/>cleanup · cases")]
            G["确定性闸门 toolCallGate<br/>清单/导航覆盖 · 行为缺口 · 清理闸门<br/>+ Understanding Gate（阻塞未知/矛盾/切片覆盖）"]
            D["起草用例（single 或按 slices 并行子 Agent）<br/>→ 契约校验 → 待审提案"]
            R["修复：读运行证据 → 必要时 browser 复现<br/>→ 定位根因 → update_test_cases (+ save_test_code)"]
        end
    end

    X["执行平面（外部，不在本次范围）<br/>Browser Use Runner · executor · page-scout · code-exporter"]

    M -->|"自己调查（默认）：浏览器读/写探测（串行）"| BB
    M -->|"按需派生：独立只读任务（模块/问题）"| S
    S -->|"结构化观察 / 未知 / 候选用例 JSON"| M
    M --> BB
    BB <--> G
    G -->|"闸门通过 + steer"| D
    D --> X
    X --> F
    M --> R
    R --> D
    R --> BB
```



### 4.2 关键设计点

- **默认单 Agent**：小项目零派生；派发条件 = 任务可独立完成 + 只读 / 无状态冲突 + 预计耗时值得。参考 Anthropic 的 effort scaling 设预算（简单任务 1 agent；复杂任务 2–4 子线程；并发与总预算上限）。
- **派生单位是“业务问题 / 模块 / 流程”，不是信息源**：子 Agent 在自己的任务范围内可自由看代码、查文档、提取路由/API；禁止跨子 Agent 通信。
- **子线程契约**：必须带目标、范围、已知信息、输出格式、证据要求、禁止事项；结果以结构化 fact + 证据引用 + 未知项返回，写独立 evidence 文件并由黑板引用，不靠长文摘要交接。
- **跨源回环的落点**：子 Agent 不能操作共享浏览器，若发现“代码说只有 PENDING 可取消，需要 UI 确认”，作为**待验证问题**写回黑板；主 Agent 在串行的浏览器阶段实测确认，必要时再派子 Agent 追查。即：**并行收集静态证据 → 主 Agent 串行做活的验证 → 矛盾/未知驱动下一轮**。
- **黑板**：在现有 test-design 状态上增加 `unknowns / hypotheses / contradictions / confidence / source`；所有写入走 MCP 工具（含并发写保护）；它是取代 Evidence Brief 的唯一交接媒介。
- **闸门**：现有 `toolCallGate`（清单/覆盖/清理）保留；前置 Understanding Gate（无未解关键未知/矛盾或显式 blocked 才允许起草）。动态调查只在探索/探测阶段内部，起草、清理仍由确定性规则把关。
- **修复**：同一主循环处理 `[reintest:heal_request]`：输入失败用例 + trace/DOM/console/screenshot/脚本 → 先复现（browser 探测或让执行平面重跑）→ 必要时派只读子线程查代码/文档 → 根因 → `update_test_cases` + 脚本提案；`heal_runs` 的预算/锁/验证状态机保留为修复护栏。
- **运行时可行性（待验证）**：Codex App Server 提供 thread/turn/事件/审批/工具与状态延续，但平台文档未承诺内置 subagent/fork/并行 thread；多 agent 编排应做在应用层——多个 thread + 共享工作区文件黑板 + MCP 工具。实现前实测：单 app-server 进程并发多 thread 的可行性、每线程动态 `config` 覆盖（当前 `thread/start` 已支持）。

### 4.3 遗留清理清单（落地时执行）

**删除 / 改造：**

- generation 的 7 个内置 Agent 定义及 soul/工具/委派
- Evidence Brief 整条链（含工具目录项）
- `worker.ts` 的 `synthesizeBriefFromTestDesignState` / `plan_fallback_started`
- 生成平面的 `list_agents` / `run_specialist` 注入
- healer 独立入口（并入主循环的修复请求）
- 相关 skill/文档/检查（`check:agents`、AGENTS.md、工具矩阵）

**保留：**

- 执行平面全部（executor / page-scout / code-exporter / runner / 调度 / 运行期取证）
- `heal_runs` 预算/锁/验证状态机（作为修复请求的确定性护栏）
- test-design 状态与确定性闸门

## 5. 验证指标与实验计划（遵守 AGENTS.md 2.2.1 实验驱动）

用全新项目、相同原始提示词做单因素对比（小 / 中 / 大三个项目）：

- 到 Understanding Gate 的墙钟时间
- token 与工具调用数（确认并行提速覆盖 token 成本）
- core 实体 verified 行为覆盖、用例数量 / 契约 / 清理
- 修复成功率与复现前置率

先裸跑基线，再决定是否把通用规则沉淀为 Skill。

## 6. 待确认

- [ ] 修复入口是否完全并入主循环（推荐）还是保留按需派生线程。
- [ ] Understanding Gate 的硬/软阈值（未解未知项、矛盾、低置信度行为）。
- [ ] 子线程最大并发与总预算默认值。

## 参考

- [Anthropic — How we built our multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- [Microsoft Research — Magentic-One](https://www.microsoft.com/en-us/research/articles/magentic-one-a-generalist-multi-agent-system-for-solving-complex-tasks/)
- [Microsoft Learn — Magentic orchestration (Agent Framework)](https://learn.microsoft.com/en-us/agent-framework/user-guide/workflows/orchestrations/magentic)
- [OpenAI — Codex as a platform](https://developers.openai.com/blog/codex-as-a-platform)

## 7. 实施状态（2026-12-30）

已完成（详见 `docs/optimization/codex-app-server-usage-audit-20261230.md`）：

- 遗留清理：删除 generation 的 7 个内置 Agent（discovery/planner/healer/requirements-analyst/coverage-reviewer/diagnostician/data-designer）、Evidence Brief 整条链（shared/agent 两侧）、planner 兜底（`synthesizeBriefFromTestDesignState`/`plan_fallback_started`）、平台委派（`list_agents`/`run_specialist`、`delegation-tool.ts`、`run.ts`）、`REINTEST_MULTI_AGENT_ARM`/`EXP-MA-*` 实验分支；保留执行平面（executor/page-scout/code-exporter）与 `heal_runs` 确定性护栏。内置 Agent 现为 4 个（orchestrator + execution 3 个），`DEFAULT_AGENTS_VERSION=73`。
- 修复并入主循环：orchestrator 新增 `save_test_code` / `propose_project_memory`；heal 轮次通过 `healMode` 保留原 healer 的断言不削弱、先 update 后 save、写 proposed 版本护栏；`formatHealContext` 改为要求主 Agent 自行读证据/复现/修订。
- 原生按需子 Agent：`codex-runtime.ts` 为生成/修复线程默认启用 `features.multi_agent=true`（per-thread config 覆盖）；子线程 MCP 只读 deny-list 增补 `save_test_code`/`record_understanding`、禁止 `browser(open, role)`、独立 browserKey、跳过主线程 tool gate；主 Agent 事件映射修复 threadId/usage/isPrimaryThread 判定，增加 5s 通知心跳与 `notice` 事件（resume 失败/configWarning/contextCompacted）；子线程浏览器在 dispose 时关闭。
- 知识黑板 + Understanding Gate：`TestDesignState` 新增 `knowledge`（unknown/hypothesis/contradiction）与 `understanding`（summary + draftStrategy slices）；`record_behaviors` 支持 `source/confidence`（非 browser 来源不可 verified）；新增 `record_understanding` 工具；新增 understanding milestone 与确定性闸门；闸门首次通过时 worker 写 `understanding_gate_passed` 事件并 steer 进入起草（parallel 模式提示派生只读起草子 Agent）。
- Codex App Server 使用修正：`config.toml` 仅静态、原子写；model/effort/context/auto-compact/features/loopback 全部 per-thread 覆盖（真实 app-server turn 验证 multi_agent 工具可见）；项目共享 skills/agents 变为内容比对 + 原子写；所有退出路径持久化 runtimeSessionId/sessionFile；子 Agent 调用不计入主预算；修复 `typeBrowserRef` 使用子线程 browserKey。
- Skills 更新：4 个生成 skill 增加原生只读子 Agent 调研/起草契约、知识黑板与 Understanding Gate 说明；用户/维护文档（AGENTS.md、README、user docs agent-settings）同步；新增验收方案 `docs/optimization/test-generation-acceptance-plan-20261230.md`（17min 基线、三数据集、五维 + 稳定性 + heal + 防作弊）。

待办（下一轮）：17 分钟三数据集实测与稳定性验收；已针对实测发现补充：`record_inventory` 后若 ≥3 个 core 实体且尚未派生原生子 Agent，worker 发 `subagent_parallel_hint` 并 steer 要求只读并行勘察；auto-compact 默认由 100k 调整到 200k（实测 `model_context_window=258400`，100k 过早压缩导致 2–5 分钟停顿）；prompt 缓存（动态 suffix 不进 baseInstructions）、阶段化 model/effort、`turn/start.outputSchema`、阶段压缩、技能白名单、验收脚本改造。

## 8. 首轮实测（2026-12-30，Invoicing，新架构）

- `run_generation_acceptance.py --projects invoicing-react-demo --timeout-min 20`：20 分钟超时，0 用例；快照 16 实体（6 core）、22 verified 行为、cleanup verified、191 次 browser 调用、最大静默 187s。明细见 `docs/optimization/acceptance-20261230/README.md` 与 `invoicing-r1-timeout.json`。
- 归因：① 主 Agent 串行探索/探测（原生子 Agent 未被主动使用）；② `CODEX_AUTO_COMPACT_TOKENS=100k` 在 ~99k input tokens 触发 auto-compact 两次，分别停顿约 5 分钟/2 分钟（实测模型元数据窗口 258400）。
- 已追加的通用改进：auto-compact 默认调到 200k；`record_inventory` 后若 ≥3 个 core 实体且尚未派生原生子 Agent，worker 写入 `subagent_parallel_hint` 并 steer 要求按实体/模块派生 2–4 个只读子 Agent 并行勘察。6 分钟快速验证确认 steer 生效：record_inventory 后主 Agent 调用 `native_spawnAgent` 3 次（3 个只读子 Agent），无只读守卫报错。下一步仍需实测并行写探测/起草切片与 17min 门槛差距。

## 9. 后续：认领制切分（2026-12-31）

第三轮实测（20.3 分钟 `completed`，22 verified 行为、清理 verified、0 用例）确认瓶颈是「必需行为矩阵规模 × 主线程单线程探测速度 > 17 分钟」，而非架构机制失效；并纠正了「steer 未送达」的错误判断（实为 grep 了未触发 hint 的会话 rollout）。

拆分依据从「按模块」改为**认领制**：`record_inventory` 后 worker 发 `subagent_claim_request`（原 `subagent_parallel_hint`）并 steer 两轮协议——先派子 Agent 认领 core 实体，主 Agent 用新工具 `record_slice_plan` 合并（确定性校验 core 实体恰好被一个切片认领、不引用清单外实体），再按切片派探测子 Agent。完整评估（含 swarm 可行性核实、子 Agent 写探测限制与 ownership 归属缺陷、未解决问题）见 `docs/optimization/subagent-slicing-claim-protocol-20261231.md`。
