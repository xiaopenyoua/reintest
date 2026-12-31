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
    F["失败用例 + 运行证据（来自执行平面）"] --> M

    subgraph GEN["生成 / 修复控制平面（本次范围）"]
        M["主 Agent（常驻 Codex thread / Manager）<br/>目标 · 黑板读写 · 复杂度判断 · 闸门<br/>浏览器（唯一写者）· 用例提案"]
        W1["临时子 Agent · 文档阅读<br/>只读 · 用完即弃"]
        W2["临时子 Agent · 代码 / 路由 / API<br/>只读 · 用完即弃"]
        W3["临时子 Agent · 模块深挖<br/>（权限 / 支付 / 状态机…）"]
        BB[("项目知识黑板<br/>facts · behaviors · evidence(source/confidence)<br/>unknowns · contradictions · inventory · cleanup · cases")]
        G["确定性闸门<br/>toolCallGate + 导航覆盖守卫 + 清理闸门<br/>+ Understanding Gate"]
        D["起草自然语言用例 → 审阅 → 提案"]
        R["修复：复现 → 定位根因 → 改用例 / 脚本"]
    end

    X["执行平面（外部，不在本次范围）<br/>Browser Use Runner · executor · page-scout · code-exporter"]

    M -->|"自己调查（默认）：Web 操作 / 探测（串行）"| BB
    M -->|"按需派生：独立、只读、预计耗时"| W1
    M -->|"按需派生"| W2
    M -->|"按需派生"| W3
    W1 --> BB
    W2 --> BB
    W3 --> BB
    BB <--> G
    G --> D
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
