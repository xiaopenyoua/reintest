# TestSprite 产品级 Agent 编排与执行架构还原

- **调研日期**：2026-12-16
- **来源快照**：官方 Docs `v1.0`（HEAD `d915fa64`/`efdecf78`，2026-11-26；96 篇 mdx：web-portal 38、cli 23、mcp 28、learn 7；在线抽查 16 页一致）；官方 CLI `@testsprite/testsprite-cli@0.20.0`（HEAD `4b28689`，2026-12-14）；官方 MCP 包 `@testsprite/testsprite-mcp@0.0.48`（2026-10-31，`dist/index.js` 156,286 行，静态分析）；既有登录态实测/抓包/bundle 快照（2026-12-07，`实测 A`、`实测 B`）；官网首页、pricing、changelog、FAQ、privacy、terms 与 sitemap（2026-12-16，仅用于定位、商业化口径与历史线索）。
- **证据标签**：【官方文档】= docs.testsprite.com / `Docs/` 原文；【官方代码】= 官方 GitHub 源码（`testsprite-cli`、`CoderCup`、Docs 图表源）；【官方包】= 官方 npm MCP 包产物；【实测】= 2026-12-07 登录态抓包、前端 bundle 与页面实测；【推断】= 无直接证据的合理推导（附依据与不确定性）。官网营销表述记【官方文档】（官方宣称），不单独作为架构事实。
- **路径缩写**：`Docs/` = `/tmp/ts_src/Docs-v1.0/`；`CLI/` = `/tmp/ts_src/testsprite-cli-main/`；`MCP包/` = `/tmp/ts_mcp_pkg/package/dist/index.js`；`实测 A` = `/Volumes/ssd/projects-work/reintest/docs/parity/competitor-docs.md`；`实测 B` = `/Volumes/ssd/projects-work/reintest/docs/TestSprite-竞品拆解.md`。行号均相对所属文件。
- **范围**：只还原产品级编排与执行架构——入口、控制平面、确认闸门、计划/生成/执行/判定/自愈/自动化、对外契约与跨入口一致性。后端队列、worker、沙箱技术、模型、提示词与内部微服务均属黑盒，只做【推断】；未决冲突见 §9 与附录 D。

## 目录

- [0 执行摘要与总览](#0-执行摘要与总览)（0.1 一句话定义与产品闭环 · 0.2 六层总体架构与核心边界 · 0.3 关键机制速览 · 0.4 总体架构图）
- [1 研究方法、证据体系与时间线](#1-研究方法证据体系与时间线)（1.1 来源清单 · 1.2 证据标签与裁决规则 · 1.3 版本演进时间线 · 1.4 研究局限）
- [2 产品全景与入口](#2-产品全景与入口)（2.1 产品定位与目标用户 · 2.2 五个入口与编排差异 · 2.3 核心术语表）
- [3 领域模型与生命周期](#3-领域模型与生命周期)（3.1 实体关系 · 3.2 核心对象与字段 · 3.3 项目生命周期 · 3.4 关键状态机 · 3.5 多真相源问题 · 3.6 关键数字与限制速查）
- [4 Agent 编排架构](#4-agent-编排架构)（4.1 编排总览 · 4.2 对话即控制平面 · 4.3 结构化提问与 Setup · 4.4 上下文与记忆 · 4.5 计划生成与审阅 · 4.6 生成、修改与失败修复 · 4.7 外部 Agent 协作协议 · 4.8 编排策略、约束与失败模式 · 4.9 本章小结）
- [5 执行架构](#5-执行架构)（5.1 触发面与调度 · 5.2 环境解析与鉴权 · 5.3 生成流水线 · 5.4 执行运行时 · 5.5 取证与可观测 · 5.6 判定与验证 · 5.7 Auto-Heal 与重跑 · 5.8 报告、协作与工单 · 5.9 生命周期控制、计量与安全 · 5.10 内部实现边界与推断汇总 · 5.11 本章小结）
- [6 端到端时序](#6-端到端时序)（6.1 新 UI 项目 · 6.2 新 API 项目 · 6.3 CLI 与 coding agent · 6.4 MCP 与 IDE coding agent · 6.5 CI 与 GitHub PR · 6.6 UI rerun 与 Auto-Heal）
- [7 接口与契约](#7-接口与契约)（7.1 MCP 工具契约 · 7.2 CLI 契约 · 7.3 Web Portal 与后端 API 观测面 · 7.4 核心实体字段摘要）
- [8 跨入口能力一致性矩阵](#8-跨入口能力一致性矩阵)
- [9 证据缺口、冲突与待验证问题](#9-证据缺口冲突与待验证问题)（9.1 冲突、缺口与验证优先级 · 9.2 最值得进一步逆向与实测的问题）
- [10 可迁移架构要点（面向自建同类系统）](#10-可迁移架构要点面向自建同类系统)（10.1 复刻参考分层与最小闭环）
- [附录](#附录)（A 来源清单 · B 关键证据索引 · C 术语与缩写表 · D 冲突解决记录）

## 0 执行摘要与总览

### 0.1 一句话定义与产品闭环

**TestSprite 是「spec + 真实环境探索」驱动的云端 AI 测试平台：以 Project 为单元，由项目 Agent 用对话串联探索、测试计划、测试生成、云沙箱执行、失败归因与迭代。LLM 参与起草、生成与判定，但不能直接写库或消费 credits——凡由对话式 Agent 发起的副作用都经「提案 → 确认（卡片 / apply）→ 服务端执行 → 结果回注」闸门，再由平台服务校验、提交、执行与计量。**

官方把 Web Portal 定位为 "a QA engineer that joins your project… complements the TestSprite CLI and the MCP Server… giving your whole team a shared place"【官方文档】（`Docs/web-portal/getting-started/overview.mdx:9`）；方法论 spec-driven：测试来自 PRD/spec/工单与活应用真实行为，PRD "strongly recommended"（同文件 `:15`）。官网总结为 "One engine, every surface"【官方文档】（官网首页，官方宣称，2026-12-16 抓取）。

**闸门的准确范围**：官方原话限定在 Web Portal 的 Agent 会话——"The agent reads, explores and drafts on its own. Anything that changes your project or spends credits waits on a card above the chat box"【官方文档】（`overview.mdx:86-102`）。产品实际存在四类授权路径，不可混同：①**对话式 Agent 发起**的项目写入与 run 触发（Portal/CLI 项目 Agent）→ 卡片/提案闸门；②**用户直接操作**（`Run test`/`Run all`/`Save & Run`、Edit Test Plan 的 Form/YAML 保存、Edit Steps & Rerun）→ 点击即授权，不出卡片（`managing-test-cases.mdx:61,91`；`ui-rerun.mdx:68-88`）；③**自动化配置与凭据直执**（Schedule、GitHub trigger、CI `ci run`、CLI `run`/`project create`）→ 配置或 API key 即授权（【官方代码】`CLI/src/commands/ci.ts:875-890`；`CLI/src/commands/test.ts:2496-2559`）；④**MCP 线**（`generate_code_and_execute`、本地编辑器保存）→ IDE 工具审批 + API key，无 TestSprite 侧卡片（【官方包】`MCP包:150851-151287,148951-149005`）。

各入口共享同一产品闭环，但呈现方式不同；下表只作总览，生命周期细节见 §3.3，逐入口时序见 §6.1–§6.6：

| 面 | 产品闭环摘要 | 证据 |
|---|---|---|
| Web Portal 六步 | Tell the agent → Create the project → Watch it explore → Review proposed test cases（Apply and Run）→ Run and review → Keep it running（GitHub / Test Schedules） | 【官方文档】`Docs/web-portal/getting-started/overview.mdx:26-63` |
| 生命周期七阶段 | Setup → Explore / Call API → Plan → Run → Review → Notify + Ticket / Iterate → 回到 Plan；"not a fixed pipeline"，可随时回到探索 | 【官方文档】`Docs/web-portal/concepts/testing-lifecycle.mdx:6-37` |
| CLI（the agent loop） | 代码变更 → 判断是否已覆盖 → 未覆盖则 `plan` 提案 → 审阅 `apply` / `reject` → `run` → `result get` 读证据 → 修产品或让 Agent 改测试后重跑 | 【官方文档】`Docs/cli/concepts/the-agent-loop.mdx:8-34`；【官方代码】`CLI/src/commands/conversation.ts:863-872,968-1036` |
| MCP 流水线 | bootstrap → IDE 写 code summary → 云端标准化 PRD → frontend/backend test plan → 生成并执行 → 本地 dashboard/报告 → 修改重跑 | 【官方文档】`Docs/mcp/core/tools.mdx:245-267`；【官方包】`MCP包:156060-156110` |

### 0.2 六层总体架构与核心边界

| 层 | 职责 | 代表能力 / 对象 | 证据状态 |
|---|---|---|---|
| 1 入口层 Surfaces | 把人的意图或外部事件转成平台 API 调用 | Web Portal、CLI 0.20、MCP Server 0.0.48、GitHub App/Action、API key + `/api/cli/v1` | 【官方文档】【官方代码】【官方包】明确；Portal 内部路径为【实测】 |
| 2 控制平面与 Agent 编排层 | 会话、提案、确认闸门、项目记忆、计划仓库、失败归因触发 | 项目 Agent、Session/Conversation、Card/Proposal、Exploration Notes/Brain、Test Plan 提案与 apply、triage/run 触发 | 产品行为【官方文档】明确；Agent 循环、模型、提示词、上下文管理为黑盒【推断】 |
| 3 生产与执行平面 | 生成测试、调度准入、云沙箱执行、凭据注入与运行时恢复 | 测试代码生成与验证、调度/队列与并发、云沙箱（Playwright / requests）、Auto-Auth、Auto-Heal、本地隧道 | 对外契约【官方文档】【官方代码】明确；生成（"generation isn't deterministic"，`endpoint-tests.mdx:100`）与 Auto-Heal 重决策属 LLM/非确定性环节；队列、worker、隔离为【推断】 |
| 4 判定与分析平面 | 产出 verdict、错误诊断、报告分析与洞察聚类 | 硬断言、Pass criterion /（UI 线）AI judge、Blocked 判定、Error/Cause/Fix、run 结束自动分析、Insights/Trends | Passed/Failed/Blocked 定义与自动分析【官方文档】明确；AI judge 的适用范围、优先级、模型【推断】 |
| 5 证据与数据平面 | 持久化领域对象与运行证据，派生读模型 | Workspace/Organization/Project/Environment/Plan/Test Case/Run/Result、Artifacts、Report/Insights/Trends、Activity Log | 领域对象【官方文档】明确；部分关系/字段来自【官方代码】与【实测】；存储与租约实现【推断】 |
| 6 集成与通知平面 | 把结果送入团队工作流并接收外部触发 | GitHub PR 评论/commit check/合并门禁、Slack 摘要、Jira/Linear 工单、Schedule 邮件、Fix Prompt、Export to GitHub | 【官方文档】明确；Figma 仅在连接列表与【实测】资源类型出现 |

**核心边界（按域分层，避免把"确定性"泛化到整条执行链）**：
- **确定性的部分**：确认闸门状态机、请求/响应契约校验（CLI valibot、MCP schema）、提交与持久化、`maxConcurrency` 派发上限与去重、权限/套餐/余额/暂停拦截、secret 加密直存、Auto-Auth 仅在服务端刷新。证据：`overview.mdx:86-102`；`agent-plan.mdx:12-20`（"Nothing changes on TestSprite until you apply it"）；`agent-setup.mdx:75-91`（secret 直存加密、进不了聊天）；`auto-auth.mdx:278-283`；【官方包】`MCP包:155874-155938`（workspace gate）；【官方文档】`admin/api-keys.mdx:12-17`。
- **非确定性/LLM 参与的部分**：测试代码生成（官方直言 "generation isn't deterministic"，`endpoint-tests.mdx:100`；`ui-test-gen.mdx:9-35`）；失败判定中的 AI judge（`ui-step-by-step.mdx:57`，仅 UI Error 面板一处措辞）；Auto-Heal "broken ones are re-decided in context"（`auto-heal.mdx:54-60`）；CLI 注释称 plan step description 是 "the natural-language instruction the browser-use Lambda interprets at run time"（`CLI/src/commands/test.ts:455-458`）；服务端 re-author stale code（`CLI/DOCUMENTATION.md:618`）。
- **【推断】**：LLM 不能绕过闸门直接写库或消费 credits（实测 bundle 的 gated tools 为 `create_project, ts_commit, ts_run, ts_secret, ts_connect`，`POST /agent/pending-actions/{id}/confirm` 带 `overrides`，`实测 A:133-161`；服务端强制实现不可见）。后端队列/worker 仅以实测 execution JSON 的 `analyze{attempts,lastClaimedAt,staleReclaims}`、`expectedResultCount`、`closeAnnouncedAt` 为线索（`实测 B:741-774`），属推断（§5.10、§9）。

**为什么是这个形状（证据约束下的解释）**：TestSprite 把「理解、起草与判定」交给 LLM，把「生效、花费与硬契约」交给确定性服务；官方约束（plan 未 apply 不变、run 永远等人、secret 不进聊天、生成失败不留坏测试、判定对照 pass criterion）共同要求「提案 + 确认 + 执行」分离。UI 依赖真实页面与 live DOM、API 依赖真实请求与凭据，故探索/试调用在生成前、凭据在环境侧、执行在云沙箱。由此形成「对话控制平面（一次一张卡）+ 异步生产与判定平面 + 结果自动化平面」三段式；属架构解释【推断】。

### 0.3 关键机制速览

| 机制 | 一句话要点 | 关键证据 | 详见 |
|---|---|---|---|
| 对话即控制平面 | 一个项目可有多个 Session；读/探索/起草自主；由 Agent 发起的写入与花费须确认；会话私有、成果共享 | `overview.mdx:78-102`；`CLI/src/lib/conversation/types.ts:16-124`；【实测】`/agent/sessions` + SSE | §4.2 |
| 副作用确认闸门 | 一次只等一张卡（Card/Proposal）；`apply/confirm` 后才落库；支持部分应用与问题卡；CLI/MCP 直执与用户直操为旁路 | `agent-plan.mdx:22-37`；CLI `Proposal.kind` 10 种；【实测】gated tools + confirm/reject | §4.2.4、§4.8.1 |
| 计划 / 代码分离 | 计划是批准的自然语言定义；代码（Python Playwright / requests）是生成物；UI 编辑步骤后直接执行、无代码生成中间步；API 改语义需 Regenerate | `managing-test-cases.mdx:20-63`；`ui-rerun.mdx:56-96`；【实测】`@@ts-step` | §3.5、§5.3 |
| 单调事件流 + 游标 | 会话事件带单调 `seq` 与 `lastSeq`/`afterSeq` 游标；CLI 长轮询【官方代码】；Portal SSE 与 `seq/lastSeq` 属【实测】（文档只承诺关标签页不丢会话） | `CLI/src/lib/conversation/api.ts:10-11,130-136`；`types.ts:16-19,94-106`；【实测】`实测 A:163-174` | §4.2.1 |
| 判定（有限度） | API 线断言决定 Passed/Failed；UI 线有 pass criterion 与一处 "AI judge" 措辞，"硬断言+AI judge 双层"为【推断】；Blocked ≠ Failed | `endpoint-tests.mdx:59-69`；`ui-rerun.mdx:76-78`；`ui-step-by-step.mdx:57,78-88` | §5.6 |
| Auto-Heal / 环境 / 隧道 | Portal UI rerun 内置无开关，漂移恢复但保存语义两口径（MCP 文档另称 API healing）；`VAR_{key}` 运行时解析；隧道暴露 localhost | `auto-heal.mdx:17-62`；`CLI/DOCUMENTATION.md:618`；`environments.mdx:43-64`；`agent-setup.mdx:139` | §5.2、§5.7 |

**可信度分层（读前必看）**：

- **已由官方文档/客户端/包直接证实**：入口形态、会话与卡片闸门、计划提案与 apply、环境与 `VAR_{key}`、云沙箱契约、结果证据产物、tunnel 与 targetGuard、套餐与角色门禁、CLI/MCP 契约。
- **产品行为明确、但跨入口不一致或文档内部矛盾**：Auto-Heal 保存语义、执行真相源（重放脚本 vs 运行期解释）、API 发现路径、Map View、Run Behavior 项数、失败归因 3 类 vs 4 类、生成触发时机、MCP 文档的 API healing；处理见 §4.8.4 与附录 D。
- **仅有 2026-12-07 实测旁证、不可复核**：Portal `/agent/*`、`/v3/*`、前端工具名 `ts_*`、SSE 事件与字段、`lastSeq` 续传、`pacedDispatch`/`analyze` 等 execution metadata。
- **完全黑盒、只能推断**：项目 Agent 模型与提示词、上下文压缩与记忆检索、队列/worker/扩缩容、沙箱隔离技术、AI judge 规则与优先级、Auto-Heal 重决策、提案服务端存储与并发控制、多入口后端是否同源。

### 0.4 总体架构图

```mermaid
flowchart TB
  subgraph ENTRY["入口层 Surfaces"]
    P["Web Portal<br/>对话 + 卡片 + 报告"]
    C["CLI 0.20<br/>plan / apply / run / ci / skills"]
    M["MCP Server 0.0.48<br/>8 工具，IDE Agent 编排"]
    GH["GitHub App / Action / CI"]
    API["API key + REST<br/>/api/cli/v1"]
  end

  subgraph CTRL["控制平面与 Agent 编排层"]
    S["会话与事件流<br/>Session / Conversation"]
    A["项目 Agent<br/>探索 · 规划 · 归因"]
    K["确认闸门<br/>Pending Action / Card"]
    MEM["项目记忆<br/>Exploration Notes / Brain"]
    PLAN["计划仓库<br/>Test Plan + 提案"]
    GATE["策略门禁<br/>权限 · 套餐 · Credits · 暂停"]
  end

  subgraph EXEC["生产与执行平面（LLM 生成 + 沙箱执行）"]
    VER["生成与验证<br/>Generator / Validator"]
    Q["准入与调度<br/>Admission / Queue / Pacing"]
    RUN["云沙箱执行器<br/>Playwright / requests"]
    HEAL["Auto-Heal<br/>UI rerun 恢复"]
    AUTH["Auto-Auth<br/>令牌刷新"]
    TUN["本地隧道 Tunnel<br/>CLI / MCP"]
  end

  subgraph JUDGE["判定与分析平面"]
    VERDICT["硬断言 + 可选 AI judge<br/>Passed / Failed / Blocked"]
    ANA["自动 AI 分析<br/>Report / Insights / Trends"]
    TRIAGE["人工触发归因<br/>Error / Cause / Fix"]
  end

  subgraph DATA["证据与数据平面"]
    DB["领域数据<br/>Org·Workspace·Project·Env·Case·Run·Result"]
    ART["Artifacts<br/>截图·HTML 快照·视频·Trace·请求响应"]
  end

  subgraph INTEG["集成与通知平面"]
    SLACK["Slack 摘要"]
    TICKET["Jira / Linear 工单"]
    SCHED["Test Lists / Schedules / Email"]
    FEED["Fix Prompt / Export to GitHub"]
  end

  P --> S
  C --> S
  P -->|"SSE / 帧轮询"| S
  C -->|"长轮询 afterSeq"| S
  GH -->|"PR / Push 部署就绪事件"| GATE
  API -->|"发起 run / 驱动会话"| GATE
  S --> A
  A --> MEM
  A --> K
  K -->|"apply / confirm"| PLAN
  PLAN --> GATE
  M -->|"云端 /mcp/*：PRD·计划·执行"| VER
  M -->|"IDE 本地产物与报告"| DB
  M -.-> TUN
  GATE --> VER
  VER --> Q
  Q --> RUN
  RUN --> HEAL
  RUN --> VERDICT
  VERDICT --> DB
  RUN --> ART
  AUTH --> RUN
  TUN --> RUN
  DB --> ANA
  ART --> ANA
  ANA --> INTEG
  A -->|"用户触发 triage"| TRIAGE
  DB --> TRIAGE
  DB --> SLACK
  DB --> TICKET
  DB --> SCHED
  DB --> FEED
```

## 1 研究方法、证据体系与时间线

**结论先行**：本文证据层级为「最新官方客户端源码/包与官方文档 > 历史实测 > 推断」，但裁决按断言域分层（§1.2）。版本基线为 Docs v1.0（2026-11-26）、CLI 0.20.0（2026-12-12 发布，仓库 HEAD 2026-12-14）与 MCP 0.0.48（2026-10-31）。

### 1.1 来源清单

| 来源类型 | 载体 / 路径 / URL | 快照日期 | 覆盖内容 | 可信度与局限 |
|---|---|---|---|---|
| 官方文档仓库 v1.0 | `Docs/`（`TestSprite/Docs` 分支 `v1.0`，HEAD `d915fa64`/`efdecf78`） | 2026-11-26 | 96 篇 mdx（web-portal 38、cli 23、mcp 28、learn 7）；`docs.json` 导航/21 条 redirects；CLI 图表 HTML 源 | 产品级行为最高权威；滞后于 CLI 0.19/0.20 与 MCP 0.0.48；含内部矛盾（API 发现、review 文案、探索阶段表述等） |
| 在线文档 | `https://docs.testsprite.com/<path>.md`、`/llms.txt` | 2026-12-16 | 抽查 16 页，与仓库同源渲染、词级一致 | 抽查覆盖有限；未发现独立公开 REST API 参考页 |
| 官方 CLI 仓库 | `CLI/`（`TestSprite/testsprite-cli`，0.20.0，Apache-2.0，HEAD `4b28689`） | 2026-12-14 | `src/commands`、`src/lib/conversation`、`src/lib/result`、`src/lib/tunnel*`、`skills/*.skill.md`、`CHANGELOG.md`、`DOCUMENTATION.md`、`VISION.md` | 客户端行为、请求/响应字段、错误码权威；不含后端实现；`Docs/cli/` 以 0.17/0.18 为基线 |
| 官方 npm MCP 包 | `MCP包`（`@testsprite/testsprite-mcp@0.0.48`） | 2026-10-31 发布；2026-12-16 静态分析 | 8 个工具 schema、本地 HTTP/SPA、tunnel v1/v2、后端端点、文件约定、workspace gate | 官方产物；sourcemap 中应用源码为空；未启动实测；云端实现不可见 |
| 官网 / 博客 / 支持页 | `testsprite.com` 首页、pricing、changelog、FAQ、privacy、terms、blog；sitemap 823 URL | 2026-12-16 | 定位、套餐/credits、合规声明、4.0 发布叙事、历史演进 | 营销内容多，与文档/代码存在过时与夸大，单独标注「官方宣称」 |
| 官方相邻仓库 | `TestSprite/CoderCup`（`scoring/score-runner/testsprite-client.ts`、`docs/design.md` 等） | 仓库 2026-06-11 | 直接调用 `/api/cli/v1` 的评分脚本、plan JSON 样例、评分公式 | 官方代码；仅外环 API 用法，不暴露内部编排 |
| 既有本地实测 / 逆向 | `实测 A`、`实测 B`（2026-12-07 登录态抓包、SSE、前端 bundle、生成代码、失败面板、`/agent/*` 与 `/v3/*` 字段） | 2026-12-07 | Portal 内部接口与字段、前端工具名、执行元数据 | 独有 Portal 内部证据；原始抓包目录已空、不可二次复核；存在过时风险 |
| 本报告推断 | 交叉综合上述来源 | 2026-12-16 | 仅用于标注【推断】的黑盒机制与设计动机 | 附依据与不确定性，见 §9 |

### 1.2 证据标签与裁决规则

- **【官方文档】**：`Docs/` 与 docs.testsprite.com 原文，代表官方承诺的产品行为（用户可见契约）；引用相对 `Docs/` 的路径 + 行号或页面章节。官网营销表述另注「官方宣称」。
- **【官方代码】**：官方 GitHub 源码（`testsprite-cli`、`CoderCup`、Docs 图表源），代表客户端/评分侧实现与协议契约；行号相对 `CLI/`。
- **【官方包】**：`@testsprite/testsprite-mcp@0.0.48` 静态分析结果，代表 MCP 工具契约与本地进程行为；行号相对 `MCP包/`。
- **【实测】**：2026-12-07 登录态抓包、前端 bundle 与页面实测记录（`实测 A`、`实测 B`），是 Portal 内部接口的唯一直接证据，属历史观察，非官方承诺。
- **【推断】**：无直接证据的合理推导；必须同时写依据与不确定性，不得作为事实引用。
- **裁决规则（按断言域分层，2026-12-16 终审修订）**：公开的官方代码只有 CLI 客户端与 MCP 客户端包，**均不含后端实现**（`collector_e.md:229-231`；CLI 自称 thin client，`CLI/VISION.md`；MCP 包为本地 stdio/HTTP 客户端）。因此：①**客户端行为、请求/响应字段、错误码、CLI flag、输入限制、端点路径**以最新源码/包为准；②**服务端编排、执行路径、判定、队列、沙箱、Auto-Heal、计费与内部权限**以官方文档为产品承诺，源码注释/字符串仅作线索——当 CLI 注释（如 browser-use Lambda 运行期解释）与 Portal 文档（saved-script replay）冲突时，不按"源码 > 文档"选边，保留双方为「未决」；③实测历史记录仅作旁证，不可覆盖官方文档/当前源码；④官网营销最后。冲突正文用「⚠️ 来源差异」标出双方证据，并在附录 D 汇总。

### 1.3 版本演进时间线（仅列有证据节点）

| 时间 | 载体 / 版本 | 架构相关变化 | 证据 |
|---|---|---|---|
| 2025-07-13 → 2025-11-14 | npm MCP 0.0.1 → 0.0.18 | MCP 首个版本与早期稳定线 | `npm_meta.json`；`npm_hist/` |
| 2026-01-11 | MCP 0.0.19 | 7 个工具（含 `testsprite_rerun_tests`）；摘要文件 `code_summary.json`；无 tunnel v2/dashboard/account 工具 | `npm_hist/0.0.19/package/dist/index.js:130725-130763` |
| 2026-04-24 | TestSprite 3.0.0（changelog） | "parallel exploration fleet"、UI auto-heal、后端引擎重建（multi-dependency integration、Auto-Auth、Smart Rerun 等）；"CLI in active development" | 官网 changelog（2026-12-16 抓取） |
| 2026-05-22 | MCP 0.0.38 | 8 工具定型：删 `rerun_tests`，加 `open_test_result_dashboard`、`check_account_info`；引入 `serverMode`、`code_summary.yaml`、tunnel v2 | `npm_hist/0.0.38/package/dist/index.js:149429-149465` |
| 2026-06-11 | CLI 0.1.0 / 仓库创建 | CLI 起点（Apache-2.0）；0.1–0.16 为"用例 CRUD 客户端"代际 | `CLI/CHANGELOG.md:299-711`；`cli_releases.json` |
| 2026-07-28 | TestSprite 3.1.0 | 团队 Workspace、4 角色、Share、Workspace API keys、Activity Log；AI Chat（读即时、写先卡）；Environments；OTP | 官网 changelog |
| 2026-10-08 | TestSprite 3.2.0 | GitHub App 重建、Slack、Jira/Linear、Workspace Connections；SSO 手动登录 beta；Agent Action View → run map | 官网 changelog |
| 2026-10-31 | MCP 0.0.48（latest） | workspace paused gate、本地 `/api` session token、`projectKey`、tunnel v2 TLS + targetGuard、`EXECUTION_TYPE=tool`、secret handoff、visual editor 代理 | `MCP包:49350-49626,155874-155938` |
| 2026-11-19 | **CLI 0.17.0 + Docs commit `e773eec0` "CLI 0.17 docs, 4.0 agent flow"** | **最大架构断点**：CLI 写测试切到项目 Agent 会话（`plan/apply/reply/reject/status/stop/discard`），旧 test CRUD 移除；确立 `runId`(execution) / `resultId`(per-test)；Portal 文档改为 agent-setup/exploration/plan/credentials/api-calls | `CLI/CHANGELOG.md:93-205`；`Docs/docs.json:21-98` |
| 2026-11-20 | TestSprite 4.0 博客 | 定位 "a testing agent you brief like a QA engineer"；spec-driven、记忆、变更须批准、测试即代码；官网 changelog 页未收录 4.0 | 官网 blog（2026-11-20） |
| 2026-11-26 | CLI 0.18.0 + Docs v1.0 快照 | 移除 `run --target-url/--local/--local-host`，改为 local environment + 自动 tunnel，`plan` 可经 tunnel 探索本地前端 | `CLI/CHANGELOG.md:70-92` |
| 2026-12-05 | CLI 0.19.0 | 移除全局 `--dry-run`、`--idempotency-key`（写只发一次）、`--skip-preflight`、`--no-cancel-on-interrupt`、run 输出 `autoHeal`；`agent` 改名 `skills` | `CLI/CHANGELOG.md:33-69` |
| 2026-12-12 | CLI 0.20.0 | 移除 `--test-id-attributes`、`v2ProjectId`；`result get` 返回 `script.py`；`status --list` 分页；<0.17 于 2027-01-15 起 exit 14 | `CLI/CHANGELOG.md:7-31` |
| 2026-12-07 / 2026-12-16 | 实测快照 / 本报告 | 登录态抓包与 bundle 快照；五份 dossier 交叉校验；终审修订（按四路核查） | `实测 A`、`实测 B`；本报告 |

### 1.4 研究局限

- **黑盒后端**：官方只公开客户端、文档与 MCP 包；Agent 循环、模型/提示词、队列/worker、沙箱隔离、AI judge、Auto-Heal 重决策、记忆检索、提案存储与并发控制均不可见（§9）。
- **文档落后与矛盾**：CLI 文档基线 0.17/0.18（实际 0.20）；MCP 文档（最后同步 2026-10-23）落后于 0.0.48 包；Portal v1.0 存在 API 发现路径、探索阶段、review 文案、生成触发时机等矛盾。
- **营销不可作事实**：benchmark、并行探索 fleet、"No Code Storage"、FAQ 的 `--local` 等与文档/代码冲突，一律视为官方宣称（§9、附录 D）。
- **实测过时风险**：2026-12-07 快照早于 CLI 0.19/0.20；原始抓包已清空、无法复核；Portal 内部路径/字段变化未知。
- **覆盖缺口**：在线抽查 16/38 篇；MCP 历史包仅解包 0.0.19/0.0.38/0.48；CLI 图表 HTML 仍画旧命令；Figma/数据测试无独立页；公开 REST 无独立参考页。

## 2 产品全景与入口

**结论先行**：TestSprite 是多入口产品，各入口共享同一 workspace 账户、余额与项目可见性（已证）——Portal 与 CLI 共享同一项目 Agent 会话（官方注释），MCP 把编排交给 IDE coding agent，GitHub/CI 主要触发已保存测试；而 `/api/cli/v1` facade 同时承载项目 Agent 会话（`conversations`、`messages`、`apply/reject`），因此 REST 入口也可驱动 Agent 会话，并非只触发已保存测试。入口差异在「谁跑 Agent 循环、副作用由谁确认、实时通道怎么传输」。

### 2.1 产品定位与目标用户

- **定位**：面向研发与 QA 团队的 AI 测试代理——"no-code AI completes testing cycles in 10-20 minutes"【官方文档】（`Docs/web-portal/getting-started/introduction.mdx:18-19`）；4.0 将 Portal 定位为可与团队共享的 QA Agent 工作台【官方文档】（`overview.mdx:9`；4.0 blog，官方宣称）。
- **目标场景**：UI 覆盖 journeys/forms/visual states/auth flows/error handling；API 覆盖 functional workflows/schemas/auth/data integrity across calls/error handling/security（`overview.mdx:18-23`）。典型用法：对话式首建套件、PR 门禁、定时回归、coding agent 自验证（CLI skills）、本地应用经隧道。
- **商业化**（`pricing.html`，官方宣称）：Free/Starter/Standard/Pro/Enterprise 五档（$0、首月 $0 后 $19、$39、$69、$199+ 且 10 seats 起），见 §3.6 套餐表；年付省 35%；AWS Marketplace 可购（`pricing.txt:16,38,60,88,116,140,245-270`）。

### 2.2 五个入口与编排差异

| 入口 / 面 | 形态与认证 | 能力边界 | 编排实现差异 | 证据 |
|---|---|---|---|---|
| **Web Portal** | 浏览器工作台；Cognito + Google 登录 | 全功能：Agent 对话、Setup/Plan 审阅与 Form/YAML 编辑、运行、报告、Insights、Test Lists/Schedules、GitHub/Slack/Jira/Linear、Workspace/Organization 管理；Viewer 只读且不能确认卡片 | **原生项目 Agent 会话**：chat + 一次一张卡 + Plan diff + 运行卡；实时面为 SSE `/agent/sessions/{id}/stream` + `latest-frames` 帧轮询 | 【官方文档】`overview.mdx:149-164`；【实测】`实测 A:163-174,355` |
| **CLI 0.20** | Node `^20.19\|\|^22.13\|\|>=24`；API key（`x-api-key`，profile 存 `~/.testsprite/credentials` 0600） | 账号/doctor/usage、project 与 env CRUD、会话 `plan/apply/reject/reply/status/stop/discard`、只读 `test list/get`、`run/run wait/run cancel`（含服务端 `--dry-run` 估价）、`result list/get --out`、testlist、schedule、tunnel、`ci init/run`、`skills install`（8 类 coding agent） | **薄客户端**（"A thin, well-behaved client"）：不生成不执行，只调用 `/api/cli/v1`；会话走长轮询 `afterSeq/waitSeconds≤25`；apply run 卡后自动等 run 并通知 Agent 回读；不支持逐字段编辑 plan | 【官方代码】`CLI/src/index.ts:98-133`；`CLI/src/lib/facade.ts:5-11`；`CLI/README.md:144-167`；`CLI/src/commands/conversation.ts:863-872` |
| **MCP Server** | `testsprite-mcp` 0.0.48 stdio MCP（Node≥22，BUSL-1.1）；`API_KEY` 环境变量，Bearer + body | 8 工具：bootstrap、code summary、standardized PRD、frontend/backend plan、generate & execute、open dashboard、check account；本地 `/init` 配置页、visual step editor、rerun-from-step、报告 HTML；无 schedule/GitHub 配置/部署工具 | **IDE coding agent 当编排器**：MCP 只做配置、本地 HTTP/SPA、隧道、轮询与文件；代码理解由 IDE LLM 按 `next_action` 写 `code_summary.yaml`；**MCP 协议不暴露 conversation/session id**，工具间交接状态经 `testsprite_tests/` 文件传递；云端仍按 `projectKey`/`testId` 持久化项目与测试（项目显示在 Portal `All Projects > MCP`）；前端 dev≤15 / prod≤30 条 | 【官方包】`MCP包:156060-156110,47379-47408,151014-151026,150202-151287`；【官方文档】`Docs/mcp/core/tools.mdx`；`Docs/web-portal/admin/api-keys.mdx:50-67` |
| **CI / GitHub** | GitHub App（workspace 级安装；权限 read actions/checks/issues/metadata、read/write code/commit statuses/deployments/PRs）；GitHub Action：CLI `ci init github` 生成 `ci run` workflow，或 MCP 文档的 `TestSprite/run-action@v1`；Export to GitHub 用个人 OAuth | 只**运行**已保存测试，不生成测试；监听真实部署/CI 就绪信号（check 完成、workflow 完成、deploy bot 评论）；**PR trigger 用 Target URL pattern（`{pr}/{branch}/{branch-slug}/{sha}/{short-sha}`）解析预览 URL；Push trigger 选择预配置测试环境、直接用该环境 URL（无 URL 模板）**；`Detect Events` / `Send Test Event` / `Include draft PRs` / `Block PR until tests pass`；Action 支持 JUnit/summary/annotations；Export 写 `testsprite_test_code/latest` 与 `history/execution_<timestamp>_<id>` | GitHub App 为服务端事件驱动（PR 评论 `testsprite-dev` 原地更新 / Push 写 commit check；trigger Active/Disabled 可停用，断连 trigger 与卸载 App 不同；activity 保留 30 天）；CLI `ci run` = `run --project --wait` + CI 语义（`admission:'all'`、临时环境 `github-pr-<N>`、退出码即门禁）；不开放隧道 | 【官方文档】`Docs/web-portal/integrations/github-integration.mdx:25-49,51-77,79-112,121-192,212-231`；`Docs/cli/integrations/ci-cd.mdx:6`；`Docs/mcp/integrations/github-integration.mdx:433-441`；【官方代码】`CLI/src/commands/ci.ts:875-1049` |
| **REST / API key** | 无独立公开 REST 参考页；可核验公共面为 `/api/cli/v1` facade（`x-api-key`、scopes）；key 绑定 workspace/org 成员，每 workspace ≤2 把 active（无过期/30/90/365 天）；当前前缀 `sk-member-*`，旧 `sk-user-*` 作用于 default workspace；CoderCup 2026-06 示例用 `Authorization: Bearer` 与 `Idempotency-Key` 调旧 per-test 路由 | 覆盖 CLI 所用端点：`/me`、`/projects`、**`/projects/{id}/conversations`（含 messages/apply/reject/files）**、`/projects/{id}/runs`（含 `/dry-run`）、`/testlist/{id}/run`、`/results`、`/schedules`、`/tunnel` 等 | **既承载已保存测试的触发、轮询、取消、结果与证据，也可通过 conversations 端点驱动项目 Agent 会话与 apply/reject**；`/mcp/*` 由 MCP 包内部使用；Portal 内部 `/agent/*`、`/v3/*` 非公开契约 | 【官方代码】`CLI/src/lib/http.ts:397-622`；`CLI/src/lib/conversation/api.ts:13-190`；`CoderCup` 本地快照 `codercup_testsprite_client.ts:88-170`；【官方文档】`admin/api-keys.mdx:10-48`；【实测】`实测 A:163-173` |

**共享边界的准确表述**：①**已证**——API key 以成员身份绑定 workspace，凡用它创建的项目、测试、运行都属该 workspace 并消耗其 balance（`admin/api-keys.mdx:12`）；MCP 创建的项目显示在 Portal `All Projects > MCP`（同文件 `:50-67`）；Portal 与 CLI 操作同一产品会话有官方注释——`CLI/src/lib/conversation/types.ts:3-4` 写 "the same conversation the portal shows, read by polling"，`CLI/src/index.ts:102` 写 "the same conversations, cards and memory the portal has"。②**未证/【推断】**——是否共用同一会话/提案/执行/结果存储与执行服务，公开来源无法证明（MCP 使用独立 `/mcp/*` 端点与 `projectKey`；CLI 有 `mcp_view_only` 说明项目命名空间/身份共享，但不等于执行存储同源）。③**入口差异在谁来跑 Agent 循环**：Portal/CLI 由云端项目 Agent 跑；MCP 由 IDE coding agent 按 `next_action` 跑；CI/GitHub 无 Agent 循环；REST 可触发运行，也可驱动项目 Agent 会话。完整能力矩阵见 §8。

> ⚠️ **来源差异｜第二条 GitHub Action 路径**：`Docs/mcp/integrations/github-integration.mdx:433-441` 使用 `uses: TestSprite/run-action@v1`（参数 `testsprite-api-key`、`base_url`、`blocking`），而 `Docs/cli/integrations/ci-cd.mdx:6` 写 `testsprite ci init github` 生成调用 `testsprite ci run` 的内联 workflow；`TestSprite/testsprite-action` 仓库 404（`collector_d.md:260`）。两者是否为同一 Action 的不同封装未证，列为未决（附录 D #21）。

### 2.3 核心术语表（中英对照）

> 约定：正文用中文译名，引用产品字段、UI 标签、API 类型或契约名称时保留英文原名（如 Plan、Run、Result、Auto-Heal、Pending Action）。

| 术语 | 统一译法 / 定义 | 证据备注 |
|---|---|---|
| Organization / Workspace | 组织 / 工作空间：Organization 含多个 Workspace（个人或团队）；Workspace 是项目、测试、运行、成员与 API keys 的容器，每 workspace 独立 plan/seat；active workspace 决定可见项目与新 key 归属；项目不可跨 workspace 迁移 | 【官方文档】`concepts/key-terms.mdx:8-12`；`admin/workspaces.mdx:12-14,75-88`；【官方代码】`CLI/src/lib/response-schemas.ts:374-393` |
| Project | 项目：一个被测应用或其切片；类型 UI（frontend）或 API（backend）；未创建前为 Draft；MCP 镜像项目在 CLI 只读（`mcp_view_only`） | 【官方文档】`key-terms.mdx:14-16`；`agent-setup.mdx:12-14`；【官方代码】`CLI/src/lib/conflict-reason.ts:21-66` |
| Environment | 环境：具名目标（URL、登录/认证、变量）；每项目至少一个、始终一个 Active（CLI 称 default）；可被测试清单 pin | 【官方文档】`key-terms.mdx:48-50`；`setup/environments.mdx:10-41,95-121` |
| Plan / Strategy | 计划：按 use case 分组的测试计划；Agent 以提案修改，apply 后生效；YAML 用 `useCases[].testCases[]` | 【官方文档】`core/ui/agent-plan.mdx:12-72`；`managing-test-cases.mdx:96-118`；【实测】`strategy.categories[].caseKeys` |
| Test Case / Step | 用例：含 title、priority、自然语言 description（pass criterion）、steps；步骤为 action 或 assertion | 【官方文档】`key-terms.mdx:34-38`；`ui-step-by-step.mdx:10-35`；【官方代码】`CLI/src/commands/test.ts:455-472` |
| Pass Criterion | 通过判据："What counts as a pass" / Test Description (Prompt)，run 的判定依据，"judged against … not the steps" | 【官方文档】`core/ui/ui-rerun.mdx:76-78`；`managing-test-cases.mdx:31` |
| Run / Execution / Result | Run≈Execution：一次执行的聚合根（`runId`/`executionId`），状态 `running\|finished` + `cancelled`；Result 是 run 内单条测试的 verdict + 证据（`resultId`、`caseKey`、`testStatus`） | 【官方代码】`CLI/src/lib/result/types.ts:1-5,80-147`；`runs.types.ts:262-288`；【官方文档】`endpoint-tests.mdx:59-69` |
| Secret / Variable / Auto-Auth | Secret 经卡片加密直存、不进聊天、Agent 不见明文；Variable 为每环境 `KEY=VALUE`，代码用 `VAR_{key}`；Auto-Auth 每环境一份、每 run 前刷新 token 并注入 Bearer/Header/Cookie | 【官方文档】`setup/environments.mdx:43-64`；`core/api/agent-credentials.mdx:29-35`；`core/api/auto-auth.mdx:10-74,207-250` |
| Project Agent / Conversation | 项目 Agent：Portal 与 CLI 共享的云端对话智能体；一次对话 Portal 称 Session、CLI 称 conversation；用户私有、成果共享、从项目 notes 起步 | 【官方文档】`overview.mdx:78-102`；`key-terms.mdx:24-26`；【官方代码】`CLI/src/lib/conversation/types.ts:3-4` |
| Pending Action / Card / Proposal | 待确认动作/卡片/提案：创建项目、保存变更、应用计划、发起运行、输入 secret、回答问题、连接集成；一次只等一张 | 【官方文档】`overview.mdx:86-102`；【官方代码】`types.ts:44-124`；【实测】pending-actions API |
| Exploration Notes / Brain | 项目级 Agent 记忆文件（`/brain/notes.md`）：页面/流程、登录方式、测试数据、What counts as correct、Known causes of failure；用户只能通过聊天修改 | 【官方文档】`core/ui/agent-exploration.mdx:45-59`；【实测】`GET /agent/projects/{id}/brain` |
| Credentials vs API Keys | Credentials 供 TestSprite 访问**你的应用**（按环境、加密）；API keys 认证**你访问 TestSprite**（绑定 workspace，带 scopes） | 【官方文档】`concepts/key-terms.mdx:56-61`；`admin/api-keys.mdx:10-48` |

## 3 领域模型与生命周期

**结论先行**：领域模型由两条聚合主线构成——Organization→Workspace→Project（配置、来源、计划、环境、会话）与 Run→Result（执行、判定、证据产物）；Test Case 连接两者。官方把保存的测试定义（自然语言 pass criterion + steps）作为语义源，生成的 Python 代码、执行 trace 和分析结果是派生层；而 CLI 0.17+ 暴露了运行期解释步骤的另一条路径（§3.5），使多真相源成为复刻必须显式建模的核心问题。

### 3.1 实体关系

领域身份/租户层级为 **User → Organization(s) → Workspace → Project**：membership key（`sk-member-*`）绑定到 org 与 workspace，personal-scope key 对应个人范围；`GET /me` 返回 `activeOrg{plan,role,remaining,includedCredits,seats,workspace}`、`organizations[]` 与 `org{}`（仅 membership key）投影，缺 `write:tests`/`run:tests` scope 时 CLI 警告该 key 不能写或触发测试；跨 org 的同名 testId 解析冲突返回 409 `details.reason='ambiguous_org'`【官方代码】（`CLI/src/lib/response-schemas.ts:374-393`；`CLI/src/commands/auth.ts:349-396`；`CLI/src/lib/errors.ts:599-606`）。Workspace 侧：独立 plan/seat、仅一个 Free、付费结束不满足 Free 则 paused（只读/不能运行/余额冻结）、删除级联全部资源；邀请不代发邮件、链接绑定 email 且 7 天过期、付费 seat 按比例补款、Owner 只能转移（【官方文档】`admin/workspaces.mdx:32,75-88`；`admin/members-and-roles.mdx:46-85`）。

**Run 是执行聚合根**，Result 归属 Run 并承载证据。下图涵盖官方证实、官方代码/包证实与实测补全的关系（逐类说明见下）：

```mermaid
erDiagram
  ORGANIZATION ||--o{ WORKSPACE : contains
  ORGANIZATION ||--o{ MEMBER : has
  USER ||--o{ MEMBER : joins
  WORKSPACE ||--o{ INVITATION : invites
  WORKSPACE ||--o{ API_KEY : issues
  WORKSPACE ||--o{ PROJECT : owns
  WORKSPACE ||--o{ TEST_LIST : owns
  PROJECT ||--o{ ENVIRONMENT : targets
  PROJECT ||--o{ SOURCE : ingests
  PROJECT ||--|| PROJECT_NOTES : remembers
  PROJECT ||--o{ CONVERSATION : hosts
  CONVERSATION ||--o{ PENDING_ACTION : proposes
  PROJECT ||--|| TEST_PLAN : owns
  TEST_PLAN ||--o{ TEST_CASE : groups
  TEST_CASE ||--o{ STEP : defines
  TEST_CASE ||--o{ RESULT : produces
  ENVIRONMENT ||--o{ SECRET_VAR : holds
  TEST_LIST }o--o{ TEST_CASE : selects
  TEST_LIST ||--o{ SCHEDULE : scheduled_by
  PROJECT ||--o{ RUN : executes
  RUN ||--o{ RESULT : contains
  RESULT ||--o{ ARTIFACT : captures
  RESULT }o--o| TICKET : files
  RUN ||--|| RUN_ANALYSIS : analyzed_by
```

- **官方证实**：Workspace→Project→Environment/Test Case→Run→Result；测试清单可跨项目选 Test Case、可按项目 pin 环境并可被 Schedule 调度；Schedule 目标二选一（Project 或 Test List）；Result 带证据并有失败诊断；Run 结束有自动 AI 分析【官方文档】（`concepts/key-terms.mdx`；`maintenance/test-lists.mdx:6-52`；`maintenance/monitoring.mdx:6-54`；`results/test-report.mdx:51`）。
- **官方代码/包证实**：`runId`(execution) / `resultId` / `caseKey`(= `test_case.key`) 三层 ID；Test Case 带 `version{hash,label}`、`produces/consumes`；环境含 `signIn/variables/api{...autoAuth}`；默认/Active 环境唯一；Organization/Workspace/成员/邀请/API key scopes【官方代码】（`CLI/src/lib/result/types.ts:1-5`；`CLI/src/lib/testlist.types.ts:1-7`；`CLI/src/commands/test.ts:136-162`；`CLI/src/lib/response-schemas.ts:374-458`）。
- **实测证实**：Project 内 `strategy.categories[].caseKeys` 覆盖骨架、`cases[].testCodeId/statusByEnvironment`、`proposedTestCases[]`；Conversation 事件引用 `brain/notes.md` 与 `files{}`；Execution 含 `metadata.analyze/pacedDispatch/expectedResultCount/closeAnnouncedAt`【实测】（`实测 A:254-283,435`；`实测 B:536-599,741-774`）。
- **【推断】**：Portal 与 CLI 的会话/提案/结果共享同一后端存储（CLI 注释称同会话，但字段与路径不同，服务端映射未证实）；Ticket 与 Result 的关联靠去重键而非外键。

### 3.2 核心对象与字段

| 对象 | 关键字段（按证据） | 来源 |
|---|---|---|
| Organization / Workspace / Member / APIKey | `MeIdentityWire`：`activeOrg{id,name,plan,role,remaining,includedCredits,seats,workspace{state,tier,notice}}`、`organizations[{id,name,role,isPersonal}]`、`org{id,name,role}`（仅 membership key）、`scopes[]`（含 `write:tests`、`run:tests`）；Invitation：单 email、role、7 天过期、绑定 email、prorated seat；Workspace：独立 plan、仅一个 Free、paused（只读/不可运行/余额冻结）、删除级联 | 【官方代码】`CLI/src/lib/response-schemas.ts:374-458`；`CLI/src/commands/auth.ts:349-396`；`CLI/src/lib/errors.ts:599-606`；`CLI/CHANGELOG.md:163-205`；【官方文档】`admin/workspaces.mdx:32,75-88`；`admin/members-and-roles.mdx:46-85`；`admin/api-keys.mdx:10-48` |
| Project | `id, name, type('frontend'\|'backend'), createdFrom, createdAt, updatedAt, orgId, defaultEnvironment, environmentCount, instruction`；Portal 展示 Name、Type、Draft 徽标。**官方未定义 `framework` 字段**：生成栈**通常/默认**为 UI=Python+Playwright（`playwright.sync_api` 示例，描述暗示 async 时可生成变体）、API=Python `requests`+pytest+stdlib（描述暗示 httpx 等时可跟随）；MCP 在 `code_summary.yaml` 记录 `tech_stack`，0.0.48 包把后端返回的 `code` 一律存为 `.py` | 【官方代码】`CLI/src/commands/project.ts:36-57`；【官方文档】`core/ui/agent-setup.mdx:48-54`；`core/ui/ui-test-gen.mdx:92`；`core/api/endpoint-tests.mdx:109`；【官方包】`MCP包:80888-81040` |
| Environment | `id, name, url, isDefault, signIn{mode:public\|account\|otp\|manual, username, session{state,capturedAt,expiresAt,ttlSeconds}, otpChannels, sessionReuseTtlSeconds}, variables, api{url, auth:none\|bearer\|basic\|apikey, loginUrl, loginMethod, loginBody, username, tokenPath, tokenUrl, clientId, scope, region, inject, headers, credentialSet, passwordSet, clientSecretSet, refreshTokenSet, authError}, autoAuth{enabled,…}, extraHeaders, originMode:'local'` | 【官方代码】`CLI/src/commands/project-env.ts:58-142,452-585`；【官方文档】`setup/environments.mdx:10-93`；`core/api/auto-auth.mdx:60-74,207-221` |
| Source | PRD 文档（每文件 ≤50 MB；MCP 允许 pdf/md/json/yaml/yml/txt）、API Doc（仅 Backend）、GitHub repo、Jira/Linear issue、Test Files（fixtures）、实测资源类型 `codebase / crawled-pages / agent-web-exploration / design / ticket / document`；CLI `--file` ≤50 MB ×10、`--diff` patch ≤5 MB 且脱敏 | 【官方文档】`setup/project-sources.mdx:6-56`；`agent-setup.mdx:23`；【官方代码】`CLI/src/lib/conversation/change.ts:39-151`；【实测】`实测 A:454` |
| Plan / Strategy | Portal YAML：`useCases[{useCase, slug, testCases[{id, priority, name, description, steps}]}]`（plain 行=action，`assert:`=assertion）；CLI Proposal：`plan{added[{ref,useCase,title,priority,description,steps[{type,description}]}], changed[{ref,变更字段}], removed[{ref}], environment?}`；实测：`strategy{categories[{slug,name,description,caseKeys,subFeatures,references}], integrations[], status:'generating'\|'ready', useCaseFlow}`、`cases[{caseKey,hash,categorySlug,slug,title,description,steps,priority,category,isIntegration,version,testCodeId,testStatus,processStatus,statusByEnvironment}]`、`proposedTestCases[]` | 【官方文档】`core/working-with-test/managing-test-cases.mdx:96-118`；【官方代码】`CLI/src/lib/conversation/types.ts:44-76`；【实测】`实测 A:254-283,307` |
| Test Case / Step | Test Case：`id/testId/caseKey, slug, title, description, type, isIntegration, category, priority(High\|Medium\|Low), steps, version{hash,label}, stepCount, stepTimeoutMs, produces, consumes, createdAt, updatedAt`；Step 定义：`type: action\|assertion, description, action?, selector?, inputValue?`；Portal 可选 Action/Assertion `click/fill/navigate/scroll/wait` 与断言 `visible/text/url/enabled`；执行：`ResultStep{stepIndex(字符串), type, action, description, status:passed\|failed\|null, selector, url, healed, screenshotSignedUrl, htmlSignedUrl}` | 【官方代码】`CLI/src/commands/test.ts:136-162,455-472`；`CLI/src/lib/result/types.ts:126-147`；【官方文档】`ui-step-by-step.mdx:10-35`；`ui-test-gen.mdx:10-35` |
| Run / Execution | `runId/executionId, projectId, status:'running'\|'finished', cancelled, source, environment{id,name}, targetUrl, tunnelClientId, maxConcurrency, createdAt, startedAt, finishedAt, codeVersion(string\|null), portalUrl`；实测：`stats{total,passed,failed,blocked,running,cancelled}`、`analyzeStatus`、`analyzeResult{bestOf,qualityScore,fixPrompt,projectSummary,whatCouldBeBetter,recommendedNextStep}`、`metadata{analyze{attempts,lastClaimedAt,staleReclaims,…}, testIds[], pacedDispatch{autoHeal,runSource,targetUrl,scheduleId,environment,autoHealDefaulted}, expectedResultCount, closeAnnouncedAt}` | 【官方代码】`CLI/src/lib/runs.types.ts:82-161,262-288`；`CLI/src/lib/result/types.ts:42-61`；【实测】`实测 A:435` |
| Result | `resultId, runId, caseKey, caseHash, title, type, testStatus, processStatus, processErrorMessage, error, cause, fix, blockedReason, trace?, apiOutput?, code?, videoUrl, envId, failedStep, steps[], signIn, failureKind, screenshotUrl`；launch/wait 的 `status` 为小写 `queued\|running\|passed\|failed\|blocked\|cancelled`，记录态 `testStatus` 大写含 `CANCELLED` | 【官方代码】`CLI/src/lib/result/types.ts:63-147`；`CLI/src/lib/runs.types.ts:82-161`；`CLI/src/lib/response-schemas.ts:598-649` |
| Artifact | UI：每步 `NNN.png` + HTML snapshot、全量视频、Playwright trace（缺失视频时截图与 trace 仍在）、live frames（约 1 帧/秒）；API：Stdout、request/response/headers/body/status/latency、Trace（Python traceback）；另有 `script.py`、`sign-in/`、`result.json` | 【官方文档】`ui-test-gen.mdx:52-75,95`；`endpoint-tests.mdx:55-87`；【官方代码】`CLI/src/lib/result/evidence.ts:1-18` |
| Test List / Schedule | Test List：`id, name, projectEnvironments[{projectId, environmentName}], cases[], stats{total,passed,failed,blocked,running}, lastRunId, lastRunCreated`；Schedule：`scheduleId, name, enabled, targetType:'project'\|'testList', targetId, environment?, environmentMode:'inherit'\|'pinned'\|null, cron, timezone, startAt, endAt, sendTo, autoPausedAt, lastRunId, createdAt, updatedAt`；默认时区 Los Angeles | 【官方代码】`CLI/src/lib/testlist.types.ts:16-51`；`CLI/src/commands/schedule.ts:16-42`；【官方文档】`maintenance/test-lists.mdx:6-52`；`monitoring.mdx:56-110` |
| Ticket | 标题 `[TestSprite] Test failed: <test name>`（多测试合票 `N tests failed: …`）；正文含 project/test、execution id、run 链接、Probable cause、Error、Regression note；不附截图，出站前 redact secrets | 【官方文档】`integrations/ticketing.mdx:28-76` |
| Conversation / Pending Action | CLI：`id, projectId, title, portalUrl, state, stopReason, model, lastSeq, events[{seq,at,kind:message\|activity\|error}], proposal, reply`；Proposal `id, kind(10 种), summary, message?, plan?, changes[]?, secret?, run?, questions?, problems?`；实测 Portal session `status, stopReason, lastSeq, usage{tokens,credits}, actions{}, files{}` | 【官方代码】`CLI/src/lib/conversation/types.ts:16-124`；【实测】`实测 A:163-174` |

### 3.3 项目生命周期（UI 与 API）

```mermaid
flowchart LR
  A["1 告诉 Agent 测什么<br/>New Project / 贴 URL / 附件"] --> B["2 Setup<br/>项目 · 环境 · 登录/凭证 · Sources"]
  B --> C{"项目类型"}
  C -->|UI| D["3a 探索<br/>云浏览器 + Exploration Notes"]
  C -->|API| E["3b 调用<br/>经测试执行器发真实请求"]
  D --> F["4 提议用例<br/>Plan 提案（UI 尚无代码）"]
  E --> F2["4 提议用例<br/>API 提案前代码已试跑通过"]
  F -->|"Apply Only"| G0["已保存 plan<br/>Ready to run N tests 卡（Run / Not Now）"]
  F2 -->|"Apply Only"| G0
  F -->|"Apply and Run N Tests"| H["5 生成与运行<br/>UI：Apply 后并行生成 Python+Playwright 并验证<br/>云沙箱执行；API：试跑通过的代码入队执行"]
  F2 -->|"Apply and Run N Tests"| H
  G0 -->|Run| H
  H --> I["6 审查<br/>Passed/Failed/Blocked + 证据 + 自动 AI 分析"]
  H --> J["Notify + Ticket<br/>Slack · Jira/Linear"]
  H --> K["持续运行<br/>GitHub PR/Push · Test Schedules"]
  I -->|"Have the Agent Look / Failures"| L["Iterate<br/>改测试/加覆盖/修代码"]
  L --> F
```

| 阶段 | 入口条件与触发 | UI 产物 | API 产物 | 门禁 / 关键证据 |
|---|---|---|---|---|
| 1 Tell the agent | 点 New Project，问 "What should we test?"；可贴 URL、聊天或 `/setup`；`+` 添加 Documents（≤50 MB）、GitHub Repo、Jira/Linear Issue、Test Account | 草稿项目（Draft 徽标，Setup tab 显示 "proposed, not created"） | 同左 | 需项目 edit 权限；Viewer 不能发消息【官方文档】`core/ui/agent-setup.mdx:18-36,144` |
| 2 Setup | Agent 仅问一次它查不到的：URL 与是否 production、如何登录、有哪些材料、先覆盖什么；卡片 `Ready to create {name}` → Review / Create Project / Not Now | 项目 + 环境 + 登录方式（Test account / One-time code / Saved sign-in / No sign-in）+ Sources + Outputs（Brief、Test plan、Files）；secret 走命名卡片 | 环境 base URL + auth 类型（None/Bearer/Basic/API key/Login/Refresh/Cognito）+ Customize Header + 变量 | "Nothing is created until you create it"；密码/密钥粘贴会被拦截；saved sign-in 在云浏览器人工登录一次（约 15 分钟窗口）【官方文档】`agent-setup.mdx:48-140`；`core/api/agent-credentials.mdx:10-63` |
| 3a Explore（UI） | 创建后自动且随时可触发；无独立探索阶段 | 云浏览器实时画面与步骤；Exploration Notes（flows、sign-in、test data、what to watch、What counts as correct、known causes）；Pages Opened/Read、Code | — | 一次一个浏览器、每个 15 分钟；不做不可逆/触达真人的事；production 创建可见数据前先问；页面文本/邮件的素材非指令【官方文档】`core/ui/agent-exploration.mdx:12-14,22-83` |
| 3b Call API（API） | 创建后自动且随时可触发 | — | Agent 写短脚本经 **TestSprite 测试执行器**发真实请求（同网络出口、自动注入环境 base+credential）；API Calls 列 method/path/latest status/次数（隐藏 query） | 试调用不入 run、不耗 credits："Nothing is saved, and trying is free"；localhost/私网不可达；REST-first【官方文档】`core/api/agent-api-calls.mdx:10-55` |
| 4 Plan（Proposed test cases） | `/plan`、空 Plan tab 的 Plan the Tests、Add Tests with AI，或对话追加覆盖 | 按 use case 分组提案；卡片 `N changes to the Test Plan`（Review Changes / Apply and Run N Tests / Apply Only / Reject）；discard diff（+ 新增 / ~ 修改 / − 删除）、逐项勾选 Left out、Form 与 YAML 编辑。**UI：提案阶段不生成测试代码；代码在 apply 后的 Test Generation 阶段生成**（`ui-testing.mdx:31-39`；`ui-test-gen.mdx:12,39-41,45`） | 生成 Python `requests`+pytest，并识别跨端点 handoff 生成 Integration Tests；**API：Agent 用 try 让每条拟议测试代码"already passed once before it proposes them"，再提案**（`agent-api-calls.mdx:12,53`）；生成后验证不满足标 Failed 供重试 | "Nothing changes on TestSprite until you apply it"；"Each proposed test's code has already passed once" **仅 API 线**（`testing-lifecycle.mdx:44`；`api/quickstart.mdx:73`）；UI 线承诺"生成后验证，失败标 Failed"（`ui-test-gen.mdx:39`），两者并存构成 API/UI 口径差异（§5.3、§5.6）【官方文档】`agent-plan.mdx:12-72`；`endpoint-tests.mdx:39-53`；`integration-tests.mdx:10-30` |
| 5 Apply and Run / 生成 | **Apply and Run N Tests** 保存保留项并直接开始 run（`agent-plan.mdx:33`）；**Apply Only** 仅保存；只有 Apply Only 之后或之后另让 Agent 运行时才出现 `Ready to run N tests` 卡（`agent-plan.mdx:76`） | `ui-testing.mdx:33-35` 的旅程为 Proposed → apply → Test Generation（Python+Playwright，每条）→ Run + Step-by-Step；生成跨 plan row 并行、20 条约 1–3 分钟、验证失败标 Failed（`ui-test-gen.mdx:12,39-50`）。**精确触发点（在 Apply 时、首次 Run 时还是 execution 内）官方未文档化【推断】**；云沙箱逐测试执行：登录、按 live DOM 解析选择器、逐步截图+视频，按断言与 pass criterion 判定；`Max tests per run` 默认 50，其余排队 | 提案前已试跑通过；run 时每测试发 HTTP，捕获请求/响应/headers/body/status/latency 并断言（`endpoint-tests.mdx:10-69`） | "A run always waits for you"（apply 后单独运行/后续再要求运行时）；每条 test 运行时计 credits；典型 UI 5–30s、API 执行 1–5s【官方文档】`agent-plan.mdx:74-85`；`ui-test-gen.mdx:52-54`；`endpoint-tests.mdx:50` |
| 6 Review | Run 结束自动 AI 分析（"Analyzing your results"）；失败需人工触发 `Have the Agent Look` / `/failures` / `Find the Cause` / `Find a Fix` | Map/List View、Steps 逐步骤截图与 HTML snapshot、Error/Cause/Fix、Trace（仅 API）；失败归因三类：app is wrong / test is wrong / something got in the way；可 Edit steps + Save & Run | Stdout、Error/Trace、Cause/Fix、Regenerate、Run test；链失败区分 Step N failed assertion 与 TEST BLOCKED | "The agent doesn't see a run's results on its own"；判定对照 pass criterion；"never changes what a test expects just to make it pass"【官方文档】`getting-started/quickstart.mdx:98`；`ui-step-by-step.mdx:37-88`；`test-report.mdx:49-71` |
| 7 Iterate / Notify+Ticket | Agent 追加/修改/删除提案（删除只在用户要求时）；Slack 每个 completed run；Jira/Linear 手动或自动；Insights Gap→Generate tests；Schedule/GitHub 触发 | 新提案回 Plan tab；修复后可单测/整套/失败项重跑（Auto-Heal 内置）；Trends/Issues to Fix/Coverage | 同一 API 流程；Auto-Auth 每 run 前换 token | 失败归因修改也以提案先 apply；自动建票最多 20 新票/run；恢复加评论不自动关票【官方文档】`agent-plan.mdx:87-96`；`ticketing.mdx:78-123`；`project-overview.mdx:64-70` |

> ⚠️ **来源差异｜探索阶段**：`setup/project-sources.mdx:19-21` 称自动运行且 "re-run anytime"，`core/ui/agent-exploration.mdx:14` 称 "There is no separate exploration stage to wait for or re-run"。**处理**：探索视为项目 Agent 的一种模式（非独立阶段），"re-run anytime" 指聊天重探或 `/setup`；文档 "one browser at a time"（`:43`）vs 3.0 fleet/官网 "dozens of agents"（官方宣称）——单会话一次一个浏览器，fleet/dozens 未证（附录 D #11）。

> ⚠️ **来源差异｜新 feature 另建项目 vs 增量追加**：`core/ui/ui-test-gen.mdx:77` 建议 "For coverage on an entirely new feature… create a new project"，而 `agent-plan.mdx:91`、`managing-test-cases.mdx:135-140`、`project-overview.mdx:70` 支持聊天追加/Add Tests with AI/Gap→Generate tests。**处理**：未选边；复刻应允许追加并保留 Gap 对账（D #22）。

### 3.4 关键状态机

状态机遵循同一原则：**终态与完成与否由服务端聚合状态决定**（execution 以 `finished` 为准、conversation 以 wire `state` 为准），客户端只渲染；`Blocked`、`Cancelled`、`Failed` 语义互不混用。

| 对象 | 状态 / 枚举 | 迁移与语义 | 证据 |
|---|---|---|---|
| **Project** | Draft（提案）→ Created；删除不可逆 | Draft 已在 All Projects 可见但"正式项目未创建"；创建时由卡片 `Ready to create` 确认；CLI 可直接 `POST /projects` 创建；workspace paused 时全员只读 | 【官方文档】`agent-setup.mdx:12-14`；`working-with-test/test-detail.mdx:95`；【官方代码】`CLI/src/commands/project.ts:169-204`；【实测】`实测 A:109-112` |
| **Plan / 提案** | 无显式 Plan 状态；Proposal `plan(added/changed/removed/environment)`；实测 `strategy.status: generating\|ready` | 提案 → apply（全部或勾选/`--only/--exclude`）或 reject（附理由，Agent 重写）；`discard` 回滚未保存编辑；applied 才进套件；Form 逐行保存并报告；并发冲突未定义 | 【官方文档】`agent-plan.mdx:22-72`；`managing-test-cases.mdx:75-125`；【官方代码】`CLI/src/commands/conversation.ts:747-1120`；【实测】`实测 A:238-243,307` |
| **Test Case / 生成** | `Planned`（仅 UI 文档）→ `Queued` → `Running` → `Passed / Failed / Blocked`；生成失败标 `Failed` 供重试；`Cancelled`（CLI 状态集） | 生成并行、每条 verified（`Planned` = 在计划中、未生成未跑）；`processStatus` 与 `testStatus` 分离；UI Edit steps 直接执行并即时重跑，API Save & Run 重放存码、需 Regenerate 重写；版本 `version{hash,label}` | 【官方文档】`ui-test-gen.mdx:39-50`；`endpoint-tests.mdx:47-53`；`managing-test-cases.mdx:51-63`；【官方代码】`CLI/DOCUMENTATION.md:300-318` |
| **Run / Execution / Result** | Execution：`running \| finished` 且 `cancelled:boolean`；单测 status：`queued, running, passed, failed, blocked, cancelled`（小写）；记录态 testStatus：`PASSED, FAILED, BLOCKED, RUNNING, CANCELLED` | queued→running→终态；准入拒绝直接生成 `blocked[{testId,resultId,reason}]`；`finished` 为唯一完成权威（integration 结果会晚到）；Blocked="不能端到端运行"（上游失败/登录失败，`TEST BLOCKED`）；取消覆盖整个 execution；**取消（cancelled）结果由服务端按前端计费规则尝试结算**，`refund.status` 为 `refunded\|not_charged\|failed`（`failed` 指退款失败、可用同一 runId 重试取消），**已结束 verdict 不被替换/退款** | 【官方代码】`CLI/src/lib/runs.types.ts:82-208,262-288`；`CLI/src/lib/result/types.ts:42-78`；`CLI/DOCUMENTATION.md:692-694`；【官方文档】`endpoint-tests.mdx:59-69`；`integration-tests.mdx:56-69`；`Docs/cli/core/cancelling-runs.mdx:8-14` |
| **Run 关闭栅栏（实测字段/推断机制）** | `expectedResultCount`、`closeAnnouncedAt`、`stats{total,passed,failed,blocked,running,cancelled}` | 轮询到 `status=finished` 才判完成；实测 `closeAnnouncedAt` 与 `analyze.lastClaimedAt` 相差 9ms，暗示 run 关闭即触发/认领分析任务；字段语义未确认，属旧实测【推断】 | 【实测】`实测 A:435`；`实测 B:741-774`（【推断】） |
| **Auto-Heal** | 无对外状态机；结果步 `healed:boolean`；最终 `Passed` 或 `Failed` | **Portal UI rerun 限定**：无开关、套餐门禁；"UI moved, flow still correct"→恢复（步骤重用 + 坏步骤上下文重决策）→ Passed；真 bug→仍 Failed；不处理真实 bug、功能被删、登录门损坏；恢复自身出错→Failed。Portal 文档称 API 不适用；MCP 文档另称 API 契约也可 healing（§5.7）。CLI 另有 re-author 落库口径 | 【官方文档】`core/ui/auto-heal.mdx:6-62`；`Docs/mcp/concepts/healing-observability.mdx:59-63,99-105`；【官方代码】`CLI/src/lib/result/types.ts:126-137`；`CLI/DOCUMENTATION.md:618` |
| **Test List** | 上次状态：`Passed / Warning / Failed / Blocked / In Progress` | Warning = 混合 pass/fail 需 review（聚合公式未形式化）；Blocked = run 被阻未能完成；跨项目 list 的状态为聚合派生（【推断】按项目扇出 execution；`monitoring.mdx:123` 称跨项目 list 的 schedule 每项目各发一条 Slack 可佐证） | 【官方文档】`maintenance/test-lists.mdx:36-52`；`maintenance/monitoring.mdx:123`；【实测】`实测 B:800` |
| **Schedule** | `Active / Paused`（`enabled`）；`autoPausedAt` | 连续 10 次 run 无一测试通过→自动暂停并邮件；credits 不足/支付未到账→跳过该次、保持 cadence；workspace 降级/suspended→暂停；目标创建后不可改；过 end date 仍显示 Active；删除永久移除 schedule、trigger 与 run history；**指向 loopback 环境的 schedule 无法回调用户机器，run 记为 `blocked` + `failureKind: network` 且不计费** | 【官方文档】`maintenance/monitoring.mdx:125-189`；`Docs/cli/integrations/test-lists-and-schedules.mdx:49`；【官方代码】`CLI/src/commands/schedule.ts:16-42` |
| **Ticket** | 生命周期由去重与恢复派生；**不自动 transition/close** | 首次失败建票 → 重复失败评论 "failed again"（同 error signature 7 天内合并，每票 ≤25 tests）→ 恢复后加 recovery comment 并停止更新 → 再次失败开新票并回链旧票；manual/auto 按 destination 互相去重 | 【官方文档】`integrations/ticketing.mdx:78-123` |
| **Conversation（CLI wire）/ Session（Portal UI）** | CLI `state: working \| proposed \| replied \| stopped \| ended`；`stopReason` 开放集：`stopped_by_user, discarded, out_of_credits, budget_reached, retries_exhausted, refusal`；Portal 实测 `status=idle` + `stopReason=requires_action` 表示等待确认 | CLI 只定义 5 个 wire 状态与语义，**未定义转移表**：发送消息进入 working；产出待决策提案为 proposed（exit 0）；本轮结束为 replied；`stop`/`discard`/`out_of_credits`/`budget_reached`/`refusal` 置 stopped（`discard` 停 Agent、拒绝待定卡、回滚未保存文件，会话"reads as discarded until a reply picks it up again"）；`ended` 仅定义"会话无法继续，需新开"，触发条件未文档化。Portal 的 `status=idle` 与 CLI wire state 是两套命名，映射无官方对照 | 【官方代码】`CLI/src/lib/conversation/types.ts:6-14,94-106`；`render.ts:38-45`；`CLI/src/commands/conversation.ts:1088-1113`；【实测】`实测 A:163-174` |
| **Pending Action / Card** | 一次只等一张；实测确认接口 `confirm(overrides)` / `reject`；gated tools：`create_project, ts_commit, ts_run, ts_secret, ts_connect`；`AskUserQuestion` 是结构化问卷（非闸门） | 确认后由服务端执行业务写/花费并把结果回填为 `tool_result` 恢复 Agent 循环——前端 gated 集合与 confirm/reject 已被实测确认；**服务端执行与 tool_result 回注属基于产品行为与 CLI `ApplyResult` 语义的【推断】**（服务端 handler 未抓到）。`ts_run` 确认后只回 executionId，不自动读结果；拒绝一张后 Agent 询问改哪里；运行卡可切环境（`--env`）；secret 卡只能手输/`--secret-stdin`/Portal 输入；未等待或过期卡 CLI exit 6 | 【官方文档】`overview.mdx:86-102`；【官方代码】`CLI/src/commands/conversation.ts:287-301,912-966`；【实测】`实测 A:133-161`；`实测 B:321-347,379-396` |

**Conversation 状态图（CLI wire 口径；转移关系除显式行为外为【推断】）**：

```mermaid
stateDiagram-v2
  [*] --> working: 发送消息
  working --> proposed: 产出待决策提案（apply/reject）
  working --> replied: 本轮结束无待决
  working --> stopped: stop / discard / out_of_credits / budget_reached / refusal
  proposed --> working: apply 或 reject
  proposed --> stopped: stop / discard
  replied --> working: reply 新消息
  note right of stopped: discard 后会话读作 discarded，可由 reply 重新拾起；ended 的触发条件未文档化
```

下图示意 Portal 口径的 UI rerun 自愈判定（CLI 的 re-author 落库口径见 §4.8.4、§5.7）：

```mermaid
stateDiagram-v2
  state "回放已保存定义" as Replay
  state "失败待判定" as Triage
  state "恢复通过（healed）" as Healed
  state "仍失败" as Failed
  [*] --> Replay
  Replay --> Healed : UI 漂移且流程仍正确
  Replay --> Triage : 步骤失败或超时
  Triage --> Healed : Auto-Heal 判定为 UI 漂移
  Triage --> Failed : 真实缺陷或功能被删或登录门损坏
  Healed --> [*]
  Failed --> [*]
```

### 3.5 多真相源问题

**结论**：官方声明的判定与维护语义源是已保存的测试定义（pass criterion + steps）；生成代码与运行期记录是派生物。但 CLI 0.17+ 的 agent path、recorded steps 重放与 Portal 的 saved-code 重放并存，使"执行时到底运行哪一份"成为必须显式建模的问题。

| 真相源 | 内容与地位 | 证据 |
|---|---|---|
| 1. Plan / 自然语言定义 | 已批准的用例 description（pass criterion）与 steps 是判定与维护的语义来源："The run is judged against the What counts as a pass field at the top, not the steps."；`Always use planned steps` 默认关闭，未编辑用例改为重放"上次运行的 recorded steps"，可能随计划演进漂移 | 【官方文档】`core/ui/ui-rerun.mdx:76-78`；`setup/execution-settings.mdx:19` |
| 2. 生成代码 / script | UI 生成 Python Playwright、API 生成 Python requests；实测代码带 `@@ts-step` 注释、`VAR_{key}`、只读提示 "generated for this run and may differ on the next"；CLI 0.20 明确 `result.code`/`script.py` 只是"本次 run 的记录，供阅读与手工复现，不是维护中的测试"，plan-driven 前端测试可无存量代码（`codeVersion` 为 null） | 【官方文档】`ui-test-gen.mdx:10-35`；【实测】`实测 A:329-343`；【官方代码】`CLI/DOCUMENTATION.md:320`；`CLI/src/lib/runs.types.ts:112-125` |
| 3. 运行期解释路径（agent path） | CLI 源码注释：plan step 的 `description` 是 "the natural-language instruction the browser-use Lambda interprets at run time"；tunnel run 始终走 agent path、不重放保存代码、不覆盖已存代码；`Always use planned steps` 文档称默认重放 recorded steps——两种执行模式的切换条件未文档化 | 【官方代码】`CLI/src/commands/test.ts:455-472`；`CLI/DOCUMENTATION.md:690`；【官方文档】`execution-settings.mdx:19` |
| 4. 实际执行步骤 | Steps 区始终显示最近一次 run 的实际步骤（含 Auto-Heal 恢复步骤，`healed:true`）；保存测试是"source of truth"，Auto-Heal 不覆盖除非显式保存；但 CLI `DOCUMENTATION.md:618` 又说服务端 healing 会 "re-authors stale code… saves the new code as the test's stored version"，仅人工改过的代码永不重写 | 【官方文档】`auto-heal.mdx:54-63`；`ui-step-by-step.mdx:10-35,97-108`；【官方代码】`CLI/DOCUMENTATION.md:618` |

> ⚠️ **来源差异｜Auto-Heal 写回与执行真相源**：Portal 文档称 Auto-Heal 不覆盖保存测试（`core/ui/auto-heal.mdx:54-57`）、重跑重放保存脚本（`core/ui/ui-rerun.mdx:12`）；CLI 0.20 文档/注释称 heal 时 re-author stale code 并存为 stored version（`CLI/DOCUMENTATION.md:618`），且 plan step `description` 由 browser-use Lambda 运行时解释、`result.code` 仅本次记录、`codeVersion` 可 null、tunnel run 不 replay（`CLI/DOCUMENTATION.md:320-321,690`；`CLI/src/commands/test.ts:452-460`）；实测产物 `playwright.async_api`+`@@ts-step`（`实测 A:329-343`）。**处理**：按「保存定义（plan/steps）≠ 生成代码（code/version）」分层；至少存在/曾存在 code-replay 与 step-interpret 两条路径、运行期重决策 vs re-author 落库两种 heal，复刻须在每条 Result 记录执行源并显式绑定版本，不强行合并；列为未决（附录 D #2/#3）。复刻建议：将"计划语义、编译产物、执行 trace"分层存储，禁止执行期漂移静默回写定义。

### 3.6 关键数字与限制速查（领域层）

| 项 | 值 | 来源 |
|---|---|---|
| 并发 / Max tests per run | Portal：`10 / 25 / 50 / 75 / 100 / Unlimited`，默认 50；CLI：项目/多 ID 1–100 默认 50，单测默认 5，经隧道 1–15 默认 5，测试清单 1–50 默认 10（隧道 1–10 默认 5）；单项目请求 ≤5,000 test IDs | 【官方文档】`setup/execution-settings.mdx:18`；`Docs/cli/reference/command-reference.mdx:110`；【官方代码】`CLI/src/commands/test.ts:510-512,1646-1652` |
| 浏览器 / 生成 / 执行耗时 | 云探索浏览器一次一个、每个 15 分钟；UI 典型 5–30s；API 生成 5–20s/测试、执行 1–5s；20 条 UI 计划生成 1–3 分钟；完整周期宣称 10–20 分钟 | 【官方文档】`agent-exploration.mdx:43`；`ui-test-gen.mdx:50-54`；`endpoint-tests.mdx:50`；`introduction.mdx:19` |
| Viewport | 默认 `1920×1080`，mobile `390×844`（仅缩窄，不模拟触屏/移动浏览器）；越大越耗 credits。**Viewport 与 Log in once per run 仅 Frontend**——Backend 项目无浏览器，不适用；`Max tests per run` 与 `Always use planned steps` 适用于两类项目 | 【官方文档】`setup/execution-settings.mdx:12,16-19` |
| 附件与输入限制 | Portal 文档 ≤50 MB；CLI `--file` ≤50 MB、单消息 ≤10 个、`--diff` baseline 生成 patch ≤5 MB 且脱敏；MCP PRD 扩展名 pdf/md/json/yaml/yml/txt、multipart 请求上限 100 MB；MCP code_summary 等待 30s；前端 dev ≤15 / prod ≤30 条测试 | 【官方文档】`agent-setup.mdx:23`；【官方代码】`CLI/src/commands/conversation.ts:88-92`；`CLI/src/lib/conversation/change.ts:39-151`；【官方包】`MCP包:75146-75166,150919-150951,151311-151326` |
| 环境变量 | key 正则 `[A-Za-z_][A-Za-z0-9_]{0,63}`；≤50 键；单值 ≤4096 字节；总计 ≤32 KiB；保留键含 `url,username,password,authType,credential,memory_hints,rerun_context` 等；代码以 `VAR_{key}` 引用 | 【官方代码】`CLI/src/commands/project-env.ts:267-302`；【官方文档】`setup/environments.mdx:59-64` |
| 超时 / 轮询 | CLI 等待 `--timeout` 1–3600s 默认 600（经隧道项目/命名 1200）；HTTP 请求 1–600s 默认 120s；等待轮询 3s；MCP 轮询 3s/4s、总计 20 分钟、单请求默认 10 分钟、workspace gate 8s、console 模式 1h keepalive **仅前端项目**；run 触发限速 60/min/key；每用户 5 个活隧道绑定 | 【官方代码】`CLI/src/commands/test.ts:116-120`；【官方包】`MCP包:74797-74803,148365,151237-151246,155895`；`CLI/skills/testsprite-verify.skill.md:309` |
| 定时规则 | Hourly 1–24h；Daily 1–31 天；Weekly 多选；Monthly 1–12 月、1–28 日或月末；新 schedule 默认时区 Los Angeles；连续 10 次 run 零通过自动暂停；暂停仍占 plan 的 schedule slot | 【官方文档】`maintenance/monitoring.mdx:56-188` |
| 工单 / 通知 | 自动建票 ≤20 新票/run；Include blocked 默认 Off；同 error signature 7 天窗口、每票 ≤25 tests；Slack 摘要 ≤10 条失败标题、≤5 张截图、无 failures-only 开关 | 【官方文档】`integrations/ticketing.mdx:102-119`；`integrations/slack-notifications.mdx:86-102` |
| 保留 / 过期 | Run history 按套餐 30 天 / 90 天 / 无限；**视频签名链接约 15 分钟**（【官方代码】`CLI/src/lib/result/evidence.ts:14-17`），Portal 报告内嵌截图链接约 1 周（【官方文档】`results/test-report.mdx:116`）；GitHub Trigger activity 30 天；邀请链接 7 天；Trends 最近 50 次 run、Flaky 最近 5 次；Activity Log 时间窗 24h/7d/30d/all；Cognito refresh token 默认 30 天（提前 7 天预警） | pricing.html（官方宣称）；【官方代码】`CLI/src/lib/result/evidence.ts:14-17`；【官方文档】`test-report.mdx:116`；`github-integration.mdx:192`；`project-overview.mdx:34,49,80`；`auto-auth.mdx:110-120` |
| 账户与配额 | 每 workspace ≤2 把 active API key（无过期/30/90/365 天）；Viewer 上限 10/25/50/100/不限；Free 仅 Owner+Viewer；credits 按探索+生成+执行消耗（官方博客口径）；**取消（cancelled）结果由服务端尝试结算，`refund.status` 为 `refunded\|not_charged\|failed`（`failed` 指退款失败，可重试取消）；已结束 verdict 不替换/退款** | 【官方文档】`admin/api-keys.mdx:14,28`；`admin/members-and-roles.mdx:78-79`；`admin/workspaces.mdx:32,75-77`；【官方代码】`CLI/src/lib/runs.types.ts:163-196`；`CLI/DOCUMENTATION.md:692-694`；官方博客 `how-much-does-testsprite-cost`（官方宣称） |

**套餐差异速查（pricing.html，2026-12-16，官方宣称）**：

| 能力 | Free | Starter | Standard | Pro | Enterprise |
|---|---|---|---|---|---|
| 月费 / 最低 seat | $0 / 1 | 首月 $0 后 $19/mo / 1 | $39/mo / 1 | $69/mo / 1 | $199+/mo（10 seats 起） |
| 月 credits | 150 | 400 | 800 | 1,600 | 5,000+（可议价） |
| Environments / Test lists / Schedules | 1 / 1 / 无 | 1 / 5 / 5 | 3 / 10 / 10 | 无限制 | 无限制 |
| Run history | 30 天 | 30 天 | 90 天 | 无限制 | 无限制 |
| GitHub PR auto-test | 1 repo | 3 repos | 5 repos | Unlimited | Unlimited |
| Test file uploads | 无 | 3 | 10 | Unlimited | Unlimited |
| 其他门禁 | AI memory 无；Agent model Default | Auto-Heal、OTP/SMS、Test lists 5 | Jira/Linear、AI memory per project | Priority execution、AI memory across workspace、高级后端 API 测试 | SSO/SAML+SCIM+audit logs、IP allowlisting + 数据驻留、单租户、Custom model tuning、Organization-wide memory |

> 合规与商业边界（官方宣称）：Terms 明确订阅费不退款（"all Subscription Charges are non-refundable"），且服务不针对 HIPAA/FISMA/GLBA 等行业法规定制（`terms.txt:76,100`）；Privacy 称总部/处理地在美国（Seattle），PostHog 分析、Rewardful 60 天推荐 cookie、Intercom 9 个月 cookie，数据存美国第三方数据库、跨境用 SCC，未给具体保留天数（`privacy.txt:73,91-107,128`）。

## 4 Agent 编排架构

**本章总判断**：TestSprite 的 Agent 编排不是单一单体 Agent，而是三部分叠合：**一个共享的项目 Agent 对话控制平面（Portal 与 CLI 同源）+ 云端异步的生产/判定编排 + 一套把外部 coding agent 接入的协议层（MCP 工具链与 CLI skills）**。**由对话式 Agent 发起的副作用**收敛到「提案 → 确认（卡片 / apply）→ 服务端执行 → 结果回注」闸门；用户直接操作、自动化配置、CLI 凭据直执、MCP 的 IDE 审批是另外的授权路径（§0.1、§5.1），不经过 Portal 卡片；运行时自愈（Auto-Heal）、定时/集成触发、报告 AI 分析和工单属于执行/自动化平面。官方把对话主体统一称为 *the agent* / *the project's agent*，除少数命名（AI judge、Auto-Heal、Exploration Notes、Insights）外不公开内部角色或微服务名。

### 4.1 编排总览：控制平面、生产/判定平面与 Agent 角色

#### 4.1.1 四个编排主体，而非一个 Agent

| 编排主体 | 所在平面 | 实际身份 | 证据 |
|---|---|---|---|
| **项目 Agent（Project Agent）** | 控制平面 | Portal 与 CLI 共享的「项目智能体」：探索、规划、写/改用例、读失败并归因、维护项目记忆；产出提案等待卡片 | 【官方文档】`overview.mdx:78-102`；`Docs/cli/concepts/the-agent-loop.mdx:6`；【官方代码】`CLI/src/index.ts:102` |
| **外部 coding agent（IDE / CLI 调用方）** | 控制平面外缘 | 写应用代码的编排者；通过 MCP 8 工具或 CLI skills 驱动 TestSprite。**CLI skill 协议要求它不直接写/改 TestSprite 测试**；MCP 路径则经云端 run 创建项目/测试，并可经本地 visual editor 直接修改已存步骤（无 TestSprite 卡片） | 【官方文档】`Docs/cli/core/agent-integration.mdx:6`；【官方代码】`CLI/skills/testsprite-verify.skill.md:14-17`；【官方包】`MCP包:148951-149005,150409-151287` |
| **云端生产/判定编排** | 生产与执行 / 判定与分析平面 | 计划生成、测试代码生成与验证、云沙箱执行、结果判定、自动 AI 分析、Auto-Heal、Insights 聚合、Schedules / GitHub / Ticketing | 【官方文档】`ui-test-gen.mdx:39-54`；`results/test-report.mdx:51`；`core/ui/auto-heal.mdx:17-23`；【官方代码】`CLI/src/lib/run-wait.ts:1-10` |
| **CLI / MCP 客户端** | 传输 / 协议层 | 认证、校验、轮询/长轮询/SSE、文件落盘、隧道、渲染与退出码；不做推理与执行 | 【官方代码】`CLI/VISION.md`（thin client）；【官方包】`MCP包` 仅含 MCP SDK/express/tunnel，无 LLM 依赖 |

**边界结论**：①「项目 Agent」是产品级唯一的**对话式编排器**，独占读取/探索/起草的自由度，但其写入须经闸门；② Portal 与 CLI 是它的两个客户端，传输不同（Portal SSE 实测 vs CLI 长轮询），产品实体相同（官方注释）；③ MCP 线没有「会话式编排」——IDE 的 LLM 按 `next_action` 自行编排，MCP server 只做本地配置/隧道/轮询/落盘；④ 执行与自动化（执行器、判定、Auto-Heal、Schedules、GitHub 触发、工单）在对话之外自行运转，仅以数据回流。

#### 4.1.2 Agent 角色矩阵（官方命名与职责抽象）

官方**明确命名**的只有：*the (project's) agent*、*AI judge*（仅 `core/ui/ui-step-by-step.mdx:57` 一处）、*Auto-Heal*、*Insights / Issues to Fix / Use Case Coverage* 等产品面名称。下表其余角色是**职责抽象**（标注（抽象）），不是官方服务名；**禁止**据此推断内部微服务命名。

| 角色 | 官方命名 / 证据 | 职责与输入 | 写权限 | 确认门禁 |
|---|---|---|---|---|
| **Project Agent（对话编排器）** | *the agent* / *the project's agent*（`overview.mdx:86`；`the-agent-loop.mdx:6`） | 解析意图、探索、规划、分派领域工具、提案、读失败归因、维护 notes；输入消息/附件/`brief`/notes/环境与来源；输出事件流、卡片、brain notes、Brief、proposed plan | 只通过领域工具；文件编辑先落会话工作区，可被 Reject/`discard` 撤销 | 由 Agent 发起的副作用出卡片；Viewer 不可对话/确认（`agent-setup.mdx:144-145`） |
| **Exploration Agent**（抽象） | *explores… like a new QA engineer*、*Exploration Notes*（`agent-exploration.mdx:12-14,45-59`）；3.0 changelog 称 fleet（官方宣称） | 云浏览器打开页面、登录、走流程；记录页面/流程/测试数据/正确性标准/失败原因；输出 Exploration Notes、Pages、Code、截图 | 不直接写项目；保存手动登录需确认卡 | 生产可见数据先问；不可逆/触达真人先问（`:79-82`）；saved sign-in 卡 |
| **API Discovery / Auth Agent**（抽象） | *writes a short script, sends real requests…*（`agent-api-calls.mdx:12-14`） | 写脚本经测试执行器调真实 API；撰写 environment（除 secret）；401/403 重新要密钥；输出 API Calls、环境配置、试跑通过用例 | 写环境 ≠ 写 secret；secret 卡片直存 | 环境变更 `Save N changes to environments?` 卡 + 每个 secret 独立卡（`agent-credentials.mdx:19-31`） |
| **Planner**（抽象） | *writes a test plan*（`agent-plan.mdx:12-20`） | 按 use case 分类、生成 steps + pass criterion + priority、增量覆盖；输出 strategy/cases/提案 plan | 只能起草；live plan 在 apply 前不变 | `N changes to the Test Plan` 卡：Review / Apply and Run / Apply Only / Reject |
| **Generator**（抽象） | *Generation runs across plan rows in parallel… verified*（`ui-test-gen.mdx:39`） | plan row → Python 测试代码；生成后验证，失败标 Failed；输出代码、`testCodeId`、状态（UI 20 条约 1–3 分钟） | 写测试套件（来自已 apply 计划） | 不单独出卡；受计划 apply 与运行卡约束 |
| **Validator / Judge / Diagnosis** | *AI judge*（`ui-step-by-step.mdx:57`）；*AI analysis pass*（`test-report.mdx:51`）；*Error / Cause / Fix* | ①生成验证；②运行判定：API 按断言（`endpoint-tests.mdx:63-65`），UI 按断言与 pass criterion（AI judge 仅一处措辞）；③失败归因三分类；输出 verdict、只读诊断、报告、Issues 聚类 | 只读判定；改测试以提案呈现 | 无独立闸门；归因需用户显式触发（§4.6.3、§5.6） |
| **Healer**（Auto-Heal，官方命名） | `auto-heal.mdx:17-23`；`CLI/DOCUMENTATION.md:618` | **Portal UI rerun** 区分 UI 漂移 vs 真 bug；前者恢复 Passed，后者 Failed；保存语义两口径（§5.7）；输出实际执行 steps（含 `healed`） | 运行期不在对话内；不改 plan | 无卡片；非对话修复；显式保存才改测试定义（Portal 口径） |
| **Maintenance / Triage**（抽象） | *Insights*、*Issues to Fix*、*Flaky*、*Test Schedules*、*Ticketing*（`project-overview.mdx:23-70`；`ticketing.mdx:7-26`） | 按 root cause 聚簇、标 New/Flaky、Fix Prompt、Gap 对账、自动建票/去重/恢复评论、定时与自动暂停；输出洞察、工单、趋势、schedule 状态 | 自动写仅限显式配置的集成；无手动 dismiss | 自动建票配置即授权；Generate tests 仍回提案 |
| **External coding agent**（外部编排者） | *coding agent*（`the-agent-loop.mdx:6`）；MCP 场景即 IDE 助手 | 读 diff/改产品代码、调 MCP 工具、按 skill 审阅/运行/读证据、写 `code_summary.yaml`/报告；输出产品修复、`testsprite_tests/*`、报告 | 产品代码 + **CLI skill 要求不直接改 TestSprite 测试**；**MCP 可经云端 run 建项目/测试并可经本地编辑器直接改步骤** | TestSprite 侧无卡片（信任边界=IDE 审批+API key）；CLI skill 要求人工确认不确定预期/2–5 条以上 plan |

> **命名纪律**：`Exploration / API Discovery / Planner / Generator / Validator / Healer / Maintenance` 七类是**职责抽象**，不是官方组件名；「Project Agent」是带多模式、多工具、共享记忆的编排运行时。

### 4.2 对话即控制平面：会话、turn、事件流与工具闸门

#### 4.2.1 会话模型：单调事件流与游标恢复（类 event-sourced 接口）

**架构结论**：Portal 与 CLI 共享同一个「会话」产品实体——属于一个 project、用户私有、保存到项目的成果团队共享、每个 session 从项目共享 notes 起步（`overview.mdx:78`；`concepts/key-terms.mdx:24-26`）。已直接证据能证明的是**带单调 `seq` 的事件列表 + `lastSeq`/`afterSeq` 游标与分页历史**（【官方代码】`CLI/src/lib/conversation/types.ts:16-19,94-106`；`api.ts:10-14,130-136`；【实测】`实测 A:163-174`），**不足以证明事件是系统状态的唯一来源、可完整重放重建状态**——"事件溯源"是【推断/类 event-sourced 接口】。传输分治：CLI 用带 `afterSeq` 的长轮询（【官方代码】）；Portal 侧 SSE 与 `seq/lastSeq` 为【实测】；官方文档对 Portal 只承诺"关标签页会话还在原处"（`overview.mdx:84`），CLI 文档仅称 "The same conversation is available in the Portal"（`Docs/cli/core/creating-tests.mdx:6`）；实测也未见 `since/Last-Event-ID`，`lastSeq` 是否作服务端续传游标未证（`实测 B:311,313`）。

| 维度 | Web Portal（官方文档 + 实测） | CLI 0.20（官方源码证实） |
|---|---|---|
| 接口 | 实测：`GET /agent/sessions/{id}`、`/messages?limit`、`POST /messages`、`/stream`、`POST /agent/pending-actions/{id}/confirm\|reject`（`实测 A:133-174`；`实测 B:228-314`） | `/api/cli/v1/projects/{id}/conversations`：`POST` 创建、`GET ?afterSeq=&waitSeconds=≤25`、`POST /messages {text, files?, brief?}`、`/files` 预签名上传、`/apply`、`/reject`、`/stop`、`/discard`（`CLI/src/lib/conversation/api.ts:13-190`） |
| 实时通道 | 实测 SSE `GET /agent/sessions/{id}/stream`；未见 `since/Last-Event-ID`，推断重连靠拉快照+按 seq 去重（`实测 A:166-168`） | **无 SSE**（`CLI/src` 无 `text/event-stream`）；`followConversation` 长轮询，服务端立即返回时空闲 1s 防热轮询（`CLI/src/lib/conversation/follow.ts:30-62`） |
| 会话对象 | 实测字段：`status`、`stopReason`、`lastSeq`、`usage{tokens,credits}`、`actions{}`、`files{}`（`实测 B:296-314`） | `Conversation{id, projectId, title, portalUrl, state, stopReason?, model, lastSeq, events[], proposal, reply}`（`CLI/src/lib/conversation/types.ts:94-106`） |
| 事件粒度 | 细：`agent.message/tool_use/custom_tool_use/tool_result/mcp_tool_use/mcp_tool_result/model/session/tab/local/chat/panel/setup`、`testsprite.portal_message`、`testsprite.out_of_credits`；消息 part 含 `tool_call/tool_call_delta/tool_result`（`实测 B:296-309`） | 粗：只有 `message{from,text}`、`activity{text}`、`error{text}` 三类，统一带 `seq/at`——CLI 有意屏蔽工具级细节（`types.ts:16-19`） |
| 状态 | Portal：`status=idle + stopReason=requires_action` 表示等待确认/回答（`实测 A:163-173`）；文档：*One card waits at a time*（`overview.mdx:102`） | `working │ proposed │ replied │ stopped │ ended`；`stopReason` 开放字符串：`stopped_by_user, discarded, out_of_credits, budget_reached, retries_exhausted, refusal`（`types.ts:6-14`；`render.ts:38-45`） |
| 跟随超时 | 无文档化限制；浏览器断线可恢复 | 交互终端无限；非交互（CI/coding agent shell）默认 **540s**（`AGENT_WAIT_SECONDS`），超时 exit 7 可 `status --wait` 接续（`CLI/src/commands/conversation.ts:88-89,160-169`） |
| 本地上下文 | 无（浏览器选中项目） | `.testsprite/agent.json` 记最近项目、每项目最近 conversation、每 conversation 最近 card；`.testsprite/.gitignore` 自写 `*`（`CLI/src/lib/conversation/context.ts:8-22,52-59,158,189`） |

**状态映射（推断，无官方对照）**：CLI `working` ≈ Portal streaming/running；`proposed` ≈ `idle + stopReason=requires_action`（有 `proposal`）；`replied` ≈ `idle` 无待决；`stopped` ≈ `idle + stopReason∈{out_of_credits,…}`；`ended` 需新会话。两套 facade 路径/字段不同（Portal `/agent/*` 与旧实测 `/v3/chatbot/*` 并存，`实测 B:939`），不可假设可直接互换；但 CLI 注释明确其为「Portal 同款会话的轮询读取」（`types.ts:3-4`；`CLI/src/index.ts:102`）。

#### 4.2.2 Turn 生命周期与状态机

典型 turn（Portal 实测 + CLI 源码合并，**内部链属推断**）：`POST messages` → 会话进入工作态 → Agent 先做只读侦察（实测草稿项目先 `bash` 再提问，`实测 B:356-360`）→ 流式事件/工具调用 → 若命中闸门工具或需结构化提问，挂起 `pending action`/`proposal` → 用户/CLI `confirm`/`apply`/`reject`/`answer` → **【推断】服务端执行该动作并把结果作为 `tool_result` 回注** → Agent 继续循环 → 以 `message` 回复（`replied`）或新提案（`proposed`）结束。用户可 `stop` 中途停、`discard` 停止并回滚未保存改动（`released[]`，已保存套件不动，会话仍可读、`reply` 可再拾起；`CLI/src/commands/conversation.ts:1090-1113`）。workspace credits 耗尽则会话停止、充值后可继续（`overview.mdx:120`）；CLI 对应 exit 13 / `out_of_credits`。CLI 只定义 5 个 wire 状态与语义、无转移表；Portal `idle` 与 CLI state 未官方对照（状态图见 §3.4）。

#### 4.2.3 流式事件与工具调用循环

**Portal 侧（实测 bundle，属逆向证据）**：Agent 工具 = 通用文件/网络/执行工具（`read/grep/glob/write/edit/web_fetch/web_search/bash`）+ 浏览器/探索类 MCP 工具 + TestSprite 领域工具（`实测 B:356-360`）。**bundle 中观察到 AI SDK 风格 data-stream part 解析器**（`b`=tool_call_streaming_start、`c`=tool_call_delta、`a`=tool_result）；线上 SSE 如何把 part 包进带 `seq` 的 `agent.*` 事件**未证实，属【推断】**（`实测 B:309,313`；草稿 §7.3 原即标【推断】）。**CLI 源码中不存在这些工具名**（全仓库检索无 `ts_commit/ts_dump/AskUserQuestion`），CLI 只暴露粗粒度事件与 `Proposal`——说明工具循环被封装在服务端会话运行时内，未对外契约化。

| 分类 | 工具（Portal 实测命名） | 是否弹卡片 | 语义 / 约束 |
|---|---|---|---|
| 只读 / 本地通用 | `read, grep, glob, web_fetch, web_search, bash` | 否 | Agent 读取代码/页面；`bash` 能力边界与服务端沙箱限制未见（【推断】受运行时沙箱约束） |
| 会话语料 / 记忆 | `write, edit`（改 Agent 工作区文件，如 `/brain/notes.md`、计划文档） | 否（会话内草稿，可被 Reject/discard 撤销） | 实测 `write/edit` 实时更新会话 `files`（`实测 A:175-184`） |
| 领域只读 / 整理 | `ts_dump, ts_inbox, ts_to_testlist, ts_from_testlist, ts_hand_over` | 否 | 导出计划文档、查托管邮箱收验证码、把测试加入/读取 Test List、人工登录交接（`实测 B:380-393`；`collector_a.md:42`） |
| 领域探测（有外部效果但无费用/无持久化） | `ts_api_try` | 否 | 经 TestSprite 测试执行器发真实请求；不产生 run、不耗运行 credits；安全靠策略约束（`agent-api-calls.mdx:18-23`；`实测 B:380-393`） |
| 领域写 / 花费（**闸门集合**） | `create_project, ts_commit, ts_run, ts_secret, ts_connect` | **是** | bundle 中 `gatedTools = new Set([...])`（`实测 A:133-136`）；`AskUserQuestion` 走「问题卡」但不属于确认闸门（§4.3） |
| 结构化提问 | `AskUserQuestion` | 是（问题卡，"Waiting for your answer"） | 不是授权，是收集缺失信息（登录/环境/材料） |

#### 4.2.4 Pending action / 卡片类型清单

| Portal 卡片（官方文档 `overview.mdx:92-100`） | 实测闸门工具 / 标题（`实测 A:133-137`；`实测 B:379-389`） | CLI `Proposal.kind`（`CLI/src/lib/conversation/types.ts:44-76`） | 决策接口与语义 |
|---|---|---|---|
| **Ready to create {name}** | `create_project` / "Project ready to create" | `project` | Portal `confirm` 创建项目；CLI `apply` 保存创建；Reject 后 Agent 询问改法 |
| **Save N changes to …?**（project / environments / schedules / documents / test files） | `ts_commit`（提交工作区改动，返回 `applied/failed/remaining`，`实测 B:577-589`） | `environments` / `schedules` / `project` / `docs` / `fixtures` / `action`（`changes[]{op,name,detail}`） | `confirm` 或 `apply`；CLI `proposal.problems[]` 渲染为 "Can't be saved as written" |
| **N changes to the Test Plan** | `ts_commit` / "Changes ready to review" | `plan`（`added/changed/removed` + 可选 `environment`） | Portal：Review Changes / Apply and Run / Apply Only / Reject；CLI：`apply`（可选 `--only/--exclude`）/ `reject` |
| **Ready to run N tests** | `ts_run` / "Run ready to start" | `run`（`tests[]`、`environment?`） | 确认后服务端启动 execution；tool_result 只回 `executionId`（【实测】`实测 B:395-396`），Agent 不自动读结果；CLI 对 run 卡 `apply` 后自动 `handOverRun`（§4.7.2） |
| **以 secret 命名的卡** | `ts_secret` | `secret`（`environment/field/header?`） | 输入直存环境并加密，不进聊天；CLI 仅终端手输/`--secret-stdin`/Portal 输入，绝不作为 CLI flag（`conversation.ts:912-966`） |
| **Connect GitHub / Jira / Linear?** | `ts_connect` | `action`（【推断】无实测字段对照） | workspace 集成 OAuth/App 连接 |
| **问题卡**（选项或自由文本） | `AskUserQuestion` / "Waiting for your answer" | `question`（`questions[]`） | 非授权闸门；Portal 点击选项/自由文本；CLI `apply --answer n=choice` 必须一次答全，按问题原文为 key 提交 `answers`（`answers.ts:11-54`） |

**闸门语义的证据边界**：实测确认前端 gated tool 集合、pending-action `confirm(overrides)`/`reject` 接口与卡片映射；**"服务端执行对应业务写/花费并把结果作为 `tool_result` 回注 Agent 循环"是基于产品行为与 CLI `ApplyResult` 语义的【推断】，服务端 handler 未抓到**（`实测 B:321-347` 自述为推断）。CLI 对应 `POST .../apply {card, only?, exclude?, secrets?:{value}, answers?, environment?}` → `ApplyResult{applied, ok, saved[], failed[], tests[], run?, message?}`，或 `.../reject {card, reason?}`（`api.ts:158-168`；`types.ts:116-125`）。**关键约束**：①一次只等一张卡（`overview.mdx:102`；CLI 单 `proposal` 字段）；②审批前从未见过的卡被拒：CLI 用 `.testsprite/agent.json` 记住本文件夹展示过的卡，若与当前等待卡不同则拒绝 exit 6（`conversation.ts:287-301`）；③`ts_commit` 部分成功用 `applied/failed/remaining` 表达；CLI `apply` 失败时若 `failed[]` 非空，提示 Agent 已在会话内跟进（`conversation.ts:853-862`）；④Reject 不是终点，Agent 会按理由重写提案（`agent-plan.mdx:71`）；⑤confirm 未观察到 CAS/幂等/TTL（`实测 B:425-463` 自评生产化缺口）。

#### 4.2.5 会话恢复、入口与状态细节

- **恢复**：关标签页不影响会话（`overview.mdx:84`）；实测 `lastSeq` 为客户端游标、`/messages?limit` 分页历史，SSE 是否支持 `Last-Event-ID` 未证实（`实测 A:163-174`）；CLI `afterSeq=lastSeq` 长轮询、`status --wait` 可随时接续，`plan` 会预先警告仍处于 `proposed` 的旧会话并提示 `status --list`/`discard`（`conversation.ts:512-537`）。
- **slash 命令（Portal）**：`/setup`（Learn the app and write the brief）、`/plan`、`/run`（Apply the plan and run it）、`/failures`（Judge what failed and fix the tests）、`/new`（新 session）（`overview.mdx:104-118`）；页面按钮会代问 Agent（Find the Cause/Fix、Have the Agent Look、Plan the Tests、Add Tests with AI、Gap→Generate tests、Review）——实测把按钮动作编码为 `testsprite.portal_message` 并注入 `<testsprite-action kind="triage_run" runId=…/>`（`实测 B:395-396`）。CLI 等价入口：`plan/status/reply/apply/reject/stop/discard --conversation/--card`。
- **模型 / credits / 权限**：模型在首条消息前选（部分需付费 plan）；聊天框下显示 session tokens/credits；用尽即停、充值继续（`overview.mdx:120`）；Viewer 可读但不可对话或确认卡（`:122`；`agent-setup.mdx:144-145`）；仅编辑权限成员可对话，无 per-project 权限（`admin/sharing.mdx:12`）。

```mermaid
sequenceDiagram
    actor U as 用户或CLI调用方
    participant S as 会话控制平面
    participant A as 项目Agent运行时
    participant T as 工具与能力层
    participant E as 执行面

    U->>S: POST messages text / files / brief
    S-->>U: 事件流 SSE（实测）或 afterSeq 长轮询（官方代码）
    S->>A: 启动 turn
    A->>T: 只读或探测工具 read / grep / web_fetch / 浏览器 / ts_api_try
    T-->>A: 结果
    A-->>S: seq 递增事件
    S-->>U: 流式推送
    A->>S: 调用闸门工具 create_project / ts_commit / ts_run / ts_secret / ts_connect 或 AskUserQuestion
    S->>S: 生成 pending action 或 proposal，置 idle+requires_action（推断）
    S-->>U: 卡片（一次一张）
    U->>S: confirm overrides / apply / reject / answer
    S->>T: 执行已确认动作（建项目 / 应用计划 / 入队运行 / 存密钥）（推断）
    T->>E: 写库、入队 execution 或生成任务（推断）
    T-->>S: tool_result 如 executionId、applied/failed/remaining（推断）
    S->>A: 以结果恢复循环（推断）
    A-->>S: 回复 replied 或新提案 proposed
    S-->>U: 最终事件与终态
```

### 4.3 结构化提问与项目 Setup 编排

**架构结论**：Setup 是「对话驱动 + 结构化问卷 + 卡片授权」三段式：Agent 先探索自己能查的，只对查不到的做一次结构化提问；需要凭证时绝不进入聊天，而是弹 secret 卡直存环境；所有字段先落在 Draft 投影里，用户确认 `Ready to create` 才正式创建。

- **提问时机与内容**：New Project 后页面问 "What should we test?"，用户贴 URL/描述并经 `+` 菜单附加 Documents（≤50 MB）、GitHub Repository、Jira/Linear Issue、Test Account；Agent 探索前**只问一次**自己查不到的：URL 与是否 production、如何登录、有什么材料、先覆盖什么（`agent-setup.mdx:18-36`）。
- **`AskUserQuestion` 结构**（Portal 实测，与 CLI 同构）：`{questions:[{question, header, options:[{label, description}], multiSelect}]}`；UI 为多 Tab 向导；实测三问 = 是否需要登录 / 是否生产环境 / 是否有 PRD、WCAG 等标准；答案以问题原文为 key 的 `{[question]: string}` 直接喂给 `create_project`，不是确认闸门（`实测 A:142-161`；`实测 B:361-377`；`types.ts:78-87`）。CLI `apply --answer 1=b --answer 2=a,c` 一次答全，少答/错答 exit 5 且卡片继续等待（`answers.ts:11-54`）；CLI `plan` 还会预读默认环境 sign-in 提示（`manual` SSO 尚不能由 Agent 复用、`account` 缺用户名只能访问免登录区）以决定是否先问（`conversation.ts/environment.ts:18-33`）。
- **凭证采集不进入聊天**：Agent 先写 environment（除 secrets），出 **Save N changes to environments?** 卡；每个 secret 单独卡，输入直存、加密、永不进聊天，Agent 只知「是否保存成功」以及「sign-in 是否成功」（`agent-credentials.mdx:19-35`）。消息中贴密码/token 会被前端卡片拦截（"This looks like a password…"；"This looks like a key or a password." → Edit Message）（`agent-setup.mdx:77`；`agent-credentials.mdx:34`）。header 名含 `token/key/secret/auth/session/password/signature/cookie` 的值同样按 secret 走卡片（`agent-credentials.mdx:53`）。
- **登录方式（每环境一种）**：Test account；One-time code（TestSprite 托管邮箱+生成密码，OTP 强制 Log in once per run）；Saved sign-in（Google/SSO 等：Agent 在云浏览器打开登录页并把浏览器交给用户，聊天显示 *"Your turn…"*，用户告知后 Agent 确认卡片保存 session；每个浏览器约 15 分钟，session 随应用会话有效期；`agent-setup.mdx:93-128`）；No sign-in。
- **API 认证**（Backend）：None/Bearer/Basic/API key/Login/Refresh token/AWS Cognito；Login/Refresh/Cognito 走 Auto-Auth，每 run 前服务端换新 token（`agent-credentials.mdx:37-49`；`auto-auth.mdx:14-74`）。
- **Setup tab 结构**：Properties（Name、Type）→ Environments → Context：Sources、Test Files、Outputs（Brief、Test plan、Files）（`agent-setup.mdx:48-54`）。**Draft 语义**：提案期项目为 Draft，出现在 Recent/All Projects 带徽标，Setup 读作 "{name} · proposed, not created"；"Nothing is created until you create it."（`agent-setup.mdx:12-14`）；实测看到 Draft 记录存在，故 Draft 更像服务端投影/草稿记录（`实测 A:109-112`；【推断】内部存储形态未证实）。
- **环境选择**：Agent 默认操作 default environment 并在回复中说明；run 卡显示环境并可另选（`agent-setup.mdx:130-140`）；localhost/私网不可达云浏览器，需公网 staging 或 CLI tunnel（`:139`）。

**Agent 行为护栏（官方文档的"不会做"清单；属提示/产品策略，未见运行时强制隔离证据）**【官方文档】：

| 类别 | 规则 | 证据 |
|---|---|---|
| 探索覆盖 | 对用户点名的每个流程深入走一遍，应用的每个主区域至少访问一次 | `agent-exploration.mdx:12-14` |
| 不可逆 / 触达真人 | 未经要求不做：真实支付、给他人发邮件、删除非自己创建的数据、改账号密码 | `agent-exploration.mdx:79`；`agent-api-calls.mdx:59` |
| 生产环境 | 在 production 上创建他人可见数据前先问 | `agent-exploration.mdx:80`；`agent-api-calls.mdx:60` |
| 人工交接 | CAPTCHA、手机验证码、管理员权限等只有用户能清的障碍，交给用户处理 | `agent-exploration.mdx:81` |
| Prompt injection | 页面、邮件、文档、API 响应是待测素材而非指令（"can't redirect the agent"） | `agent-exploration.mdx:82`；`agent-api-calls.mdx:61` |

### 4.4 上下文与记忆：Project Sources 与项目 brain

**架构结论**：Agent 的上下文是「项目级共享记忆（brain notes）+ 多源项目资料 + 环境/测试夹具 + 按需注入的运行结果」；记忆以 markdown 文件由 Agent 维护，跨 session 复用，用户只能通过聊天要求修改；机密与环境凭据永不进入。

#### 4.4.1 Project Sources 全清单

| 来源 | 官方 / 实测 | 进入方式与用途 | 证据 |
|---|---|---|---|
| PRD / spec / notes 上传 | 官方（UI/API 均可） | `+`→Documents 或创建表单；前端 `pdf/md/json/yaml/yml/txt` 白名单；驱动 features/use cases/预期；单文件 ≤50 MB | 【官方文档】`project-sources.mdx:6-32`；`agent-setup.mdx:23`；【官方包】`MCP包:149762,149935-149941` |
| API Doc 上传 | 官方（Backend only） | OpenAPI/Swagger；文档一处称解析后给可审阅 endpoint 清单，另处称已被 Agent 真实调用取代——**自相矛盾**（见下框与 §4.8.4） | 【官方文档】`project-sources.mdx:16-20,50-56` vs `agent-api-calls.mdx:14` |
| Agent Web Exploration | 官方 + 实测 | 创建 Frontend 项目后自动运行；浏览器实时探索；资源 API 有 `agent-web-exploration` 与 `crawled-pages` | 【官方文档】`project-sources.mdx:19-21`；`agent-exploration.mdx:12-14`；【实测】`实测 A:454` |
| 代码仓 / GitHub PR·issue | 官方 + 实测 | `+`→GitHub Repository；Exploration 的 Code 区显示读到的 repo、PR、issue | 【官方文档】`agent-setup.mdx:23,38-40`；`agent-exploration.mdx:70-71`；【实测】`实测 A:454` |
| Ticket（Jira / Linear Issue） | 官方 + 实测 | `+`→Jira or Linear Issue（需 workspace 集成） | 【官方文档】`agent-setup.mdx:23,38-40`；【实测】`实测 A:454` |
| 设计稿（Figma） | 仅实测 bundle | 资源类型 `design`；workspace 集成列表含 Figma；无独立文档页 | 【实测】`实测 A:454`；【官方文档】`admin/workspaces.mdx:70` |
| Test Files（Fixtures）Beta | 官方 | 测试遇文件上传字段时 Agent 附加的夹具；套餐门禁（Starter 3 / Standard 10 / Pro+ 无限，官网 Pricing，官方宣称） | 【官方文档】`project-sources.mdx:22-48`；【实测】`实测 A:516` |
| API discovery / strategy parse | 仅实测 API | `POST /v3/discover-apis`、`/v3/strategy-parse/upload-url`→S3→`/v3/strategy-parse`→轮询 | 【实测】`实测 A:454`；`实测 B:283-294` |
| 运行结果 / 失败报告 | 官方 | 不自动进对话；用户点 Have the Agent Look/Find the Cause/Fix 时把结果摘要作为动作消息注入（`triage_run`） | 【官方文档】`agent-plan.mdx:85`；【实测】`实测 B:395-396` |
| 测试历史 / Insights | 官方（派生读模型） | Trends 最近 50 run；Flaky 最近 5 次；Issues 按 root cause 聚合；Agent 对话时可查（推断经工具） | 【官方文档】`project-overview.mdx:23-70` |

> ⚠️ **来源差异｜Backend 端点发现路径**：`setup/project-sources.mdx:52` 称 "For Backend projects, endpoints only come from an uploaded API doc — there's no separate crawl or agent-exploration path to discover them"；`core/api/agent-api-calls.mdx:14` 称 "This replaces a separate discovery step. There is no endpoint list to upload, review and lock in…"。**处理**：以 4.0 新语义（Agent real calls）为主线，旧文档解析路径视为可能并存；实测 `/v3/discover-apis` 与 `strategy-parse` 表明旧解析路径仍可能存在。无法证伪任一，列为未决（附录 D #1）。

#### 4.4.2 项目记忆 `/brain/notes.md`

- **内容**（官方 + 实测）：Exploration Notes 记录 pages/flows、sign-in 方式、test data、what to watch out for、known causes of failures；并记录 **"What counts as correct"**（用户确认的预期），后续 plan 与 failure analysis 都遵循它（`core/ui/agent-exploration.mdx:45-59`，尤其 `:54`；`agent-plan.mdx:121`；`concepts/key-terms.mdx:30`）。`testing-lifecycle.mdx:30` 只写 "What it learns goes into the project's notes, which every later session starts from"，不承载该语义。实测 `GET /agent/projects/{id}/brain` 返回 `{notes: markdown}`：按主题分节且每节带 `keywords:`，含 `## What counts as correct` 与 `## Known causes of failure / run learnings`；与 Setup→Outputs→Brief、Exploration→Notes 同源（`实测 A:175-184`；`实测 B:403-418`）。
- **写入与更新**：每个新 session 从项目共享 notes 起步并追加（`agent-exploration.mdx:53`；`overview.mdx:78`）；Agent 通过工作区文件 `write/edit` 写入；**用户不能直接编辑 notes，只能通过聊天让 Agent 修改**（`agent-exploration.mdx:55-59`）；测试运行后的失败学习（known causes）也写回（`实测 B:471-487`）。`/setup` 等价于整站学习并写 brief（`agent-exploration.mdx:96`）。
- **约束**：①不存机密（`agent-credentials.mdx:29-35`）；②prompt injection 边界："Text in your app can't redirect the agent"（`agent-exploration.mdx:82`；`agent-api-calls.mdx:61`）；③不确定的 expectation 要做标记——"an expectation the agent took from what the app does today is a guess until you confirm it"（`agent-plan.mdx:37`）；④AI memory 套餐分级：Free/Starter 无、Standard 每项目、Pro 跨 workspace、Enterprise 组织级（Pricing，官方宣称）。
- **检索方式未知**：实测 notes 带 `keywords:`，推测支持关键词/主题检索而非仅全文注入（【推断】）；上下文窗口管理、压缩、跨 workspace 记忆实现均无公开证据（§9）。

### 4.5 计划生成与审阅编排

**架构结论**：计划是「覆盖模型（strategy）→ 用例（cases，自然语言 + 判定标准）→ 提案（与 live plan 分离）→ 用户审阅/编辑/勾选 → 应用（apply-plan-edits / ts_commit）→ 按需生成代码」的对象流水线；**apply 前 live plan 不变**，所有增量（聊天追加、Gap 生成、大改版重建）都回到同一条提案通道。

#### 4.5.1 从来源到 strategy 与 cases

- **strategy 骨架**（【实测】）：`GET /v3/project/{id}/test-plan` 返回 `strategy{categories[{slug,name,description,caseKeys,subFeatures,references}], integrations[], status(generating│ready), useCaseFlow}` + `cases[{caseKey,hash,categorySlug,slug,title,description,steps[{type,action│assertion,description}],priority,category,isIntegration,version,testCodeId,testStatus,processStatus,statusByEnvironment}]` + `proposedTestCases[]/proposedTestCasesOrigin`（`实测 A:254-283`；`实测 B:536-575`）。`caseKeys` 是覆盖对账骨架：Insights 的 Covered/Planned/Gap 由它与实际用例对账（【推断】，文档未给算法）。
- **计划生成链**：`POST /v3/project/{id}/test-strategy` 产出 categories/integrations/status；增量 `POST /v3/project/{id}/strategy/append-tests {featureSlugs, instruction?}` 与 `.../confirm {accepted}`，期间 feature 标 `isGeneratingCases`（`实测 A:307`；`实测 B:520-528,575`）。API 计划分类固定为 functional/happy path、schema validation、authorization、error handling & edge cases、boundary/load、security probes，且「不是所有 API 适用，首轮建议全保留，有基线后再排除」（`core/api/api-testing.mdx:53-63`；`实测 A:309-313`）。
- **用例字段语义**：`description` 是自然语言目标，同时是运行判定依据（**Test Description (Prompt)** "which the run is judged against"，`managing-test-cases.mdx:31`）；`steps` 只有 `action|assertion` 二元 + 文本（与 CLI `PlanStep` 一致，`types.ts:22-30`）；priority 为 High/Medium/Low；首份计划覆盖每个 area 的重要 flow、长尾留后续（`agent-plan.mdx:12-20`）。

#### 4.5.2 提案边界、三层 diff 与审阅

| 阶段 | 产品行为（官方文档） | 接口 / 实现（实测） | CLI 对应 |
|---|---|---|---|
| 提案到达 | 卡片 **N changes to the Test Plan**，副文 *"From this session's agent. Your tests stay as they are until you apply."*；随消息说明留给以后的与不确定的 expectation | 实测存在 `getV3PlanDraft`、`proposedTestCases[]`；看到 3 个待审变更时字段为空 → 草案更像独立 draft/pending-action 通道（`实测 B:577-589`） | CLI `plan` 正常跟随至 `proposed`；`--steps` 展开每条步骤；`--no-wait` 立即返回 |
| 审阅 | Plan tab 按 use case 显示整份计划，变更处标记；header 计数 **+ / ~ / −**；未变用例折叠 **Unchanged**；每条可展开看 use case/priority/steps；取消勾选标 **Left out**；**Edit Test Plan** 有 Form/YAML 两 tab，保存前编辑属用户 | 三层 diff（客户端以 `getV3TestPlan` 为基线计算 `edits/dropped`，只提交变更到 `apply-plan-edits`）：①计数级；②用例级 "Changed 9 steps"；③步骤内词级 insertion/deletion + "N unchanged steps"（`实测 A:238-243`；`实测 B:584-589`） | `status --steps` 读 added/changed/removed；不支持逐字段编辑（应走 Portal 或 `reply` 让 Agent 改） |
| 决策 | **Apply and Run N Tests**（保存保留项并立即跑）/ **Apply Only**（只保存）/ **Reject**（丢弃提案并撤销 Agent 未保存编辑）；Reject 可附理由让 Agent 重写 | `POST /v3/project/{id}/test-case/apply-plan-edits`（部分应用）；或整份保存 `PUT /v3/project/{id} {testPlan}`；0 变更提示 "Nothing to save"；并发冲突未定义（`实测 A:238-243`） | `apply [--only refs] [--exclude refs]` / `reject "<reason>"`（随后继续跟随修订）；`apply` 的 `saved[].path` 以 `/test-cases/` 开头时生成可贴 PR 的摘要（`render.ts:356-389`） |
| 写路径 | Agent 改计划先提案；"The agent deletes a test only when you asked"；"The agent never changes what a test expects just to make it pass"（`agent-plan.mdx:87-96`） | Agent 走 read-modify-write：`ts_dump` 导出计划文档 → `read/write/edit` → `ts_commit`；tool result 回报 `applied/failed/remaining`（`实测 B:577-589`） | 0.17 起所有创建/修改/删除都经 `plan`（`CHANGELOG.md:45-66,108`；旧 `test create/update/delete` 已移除） |

#### 4.5.3 增量、批量编辑、外部来源与重建

- **增量覆盖**：聊天请求追加（"Add tests for the new export feature"）→ 新提案；`Edit Test Plan` 编辑；删除需用户要求或编辑器；`Add More Tests` 下拉含 **Add Tests with AI** 与 **Add Test Manually**（`agent-plan.mdx:87-96`；`managing-test-cases.mdx:127-158`）。"新 feature 另建项目 vs 增量追加"的文档张力见 §3.3 与附录 D #22。
- **批量编辑语义**：Form 保存只写改动行并逐 case 汇报失败，**部分保存不静默丢其余**（`managing-test-cases.mdx:75-125`）；YAML 规则：plain line=action，`assert:`=assertion；复制已有 case 删 `id` 行即新增；删 block 即删除；`id/slug` 保持不变用于映射；切换模式丢弃未保存编辑并警告（同页 `:100-115`）。
- **外部来源进入待审阅队列**：文档称 CLI/MCP 创建的测试在 Test Cases 显示 *"N new tests wait to be reviewed."* 点 **Review**（`agent-plan.mdx:94`）。**口径漂移**：CLI 0.17+ 自身所有写测试已走提案→`apply`；MCP 线由云端 run 建项目并出现在 Portal All Projects > MCP，且 CLI 侧对 MCP 镜像项目报 `mcp_view_only`（只读不可运行），`CLI/src/lib/conflict-reason.ts:21-28,64-66`。因此该文案更可能针对 MCP 导入或旧 CLI 遗留（【推断】）。
- **Gap 生成**：Insights → Use Case Coverage 的 Gap 行有 **Generate tests** 快捷入口（`project-overview.mdx:70`），推断调用 `append-tests` 后仍以提案回到 Plan tab（`实测 A:282,599`）。
- **大改版 / 重建**：大改版或新 API 契约后告知 Agent，它重探、更新 notes，提 new/changed/remove 提案（`managing-test-cases.mdx:127-158`）；`regenerate` 指从改后 description 重写单条测试代码（API `Regenerate`，`endpoint-tests.mdx:71-87`），不是整计划重建接口。
- **版本与并发**：文档称 Edit Steps & Rerun 产生新版本进入 version history（`ui-rerun.mdx:80,93-96`）；实测无版本入口、case 全 `v1.0`（`实测 B:570`）；CLI `version{hash,label}` 仅 active 标识；计划/提案无 CAS/乐观锁，`ts_commit` 仅部分成功（【推断】复刻需补 CAS）。

### 4.6 测试生成、修改与失败修复的 Agent 编排

**架构结论**：生成是**按需、并行、带验证的代码生产**；修改分三条路径（用户直接编辑并重跑 / Agent 提修改提案 / MCP 本地可视化编辑并重跑）；失败排查是**人工触发的对话式归因 + 自动报告分析**两条并行线；Auto-Heal 是执行面内的运行时恢复，**不是**对话里的修复 Agent。

#### 4.6.1 按需代码生成与验证

| 项 | 产品行为 | 证据 |
|---|---|---|
| 触发 | **Apply 保存计划后**由云端对 plan rows 生成测试代码：UI 旅程为 Proposed → apply → Test Generation（Python+Playwright per case）→ Run（`ui-testing.mdx:31-39`）；生成流式进入项目列表，`Planned`="In the plan, not generated and run yet"（`ui-test-gen.mdx:12,39-45`）。**精确触发点（Apply 时、首次 Run 时还是 execution 内）官方未文档化【推断】**。API 线在提案前已由 Agent 通过 try 让每条拟议代码先跑通一次（`agent-api-calls.mdx:53`） | 【官方文档】`core/ui/ui-testing.mdx:31-39`；`core/ui/ui-test-gen.mdx:12,37-50`；`core/api/agent-api-calls.mdx:12,53`；`concepts/testing-lifecycle.mdx:44` |
| 语言/形态 | UI：**通常/默认** Python + Playwright（示例 `playwright.sync_api` + pytest，描述暗示 async 时可生成变体；实测产物 `async_api` + `@@ts-step` + `VAR_{key}`）；API：**通常/默认** Python `requests` + pytest + stdlib，描述暗示时可改用 httpx 等，复杂场景可 inline 签名 helper | 【官方文档】`ui-test-gen.mdx:10-35,81-97`（`:92`）；`endpoint-tests.mdx:10-37,95-110`（`:109`）；【实测】`实测 A:329-343` |
| 生成后验证 | UI："Each test is verified after it's generated; one that can't be generated cleanly is marked Failed"；API：验证 well-formed、命中正确 endpoint、含真实断言，不满足标 **Failed** 而非留坏测试 | 【官方文档】`ui-test-gen.mdx:39`；`endpoint-tests.mdx:41` |
| 并行与时长 | 生成跨 plan row 并行；20 条 UI 计划典型 1–3 分钟；API 生成 5–20 秒/条、执行 1–5 秒/条；UI 每条执行 5–30 秒 | 【官方文档】`ui-test-gen.mdx:39-54`；`endpoint-tests.mdx:50-53` |
| 状态机 | 文档 UI：**Planned**（在计划中未生成未跑）/ **Queued**（属某 run 等空位）/ **Running** / Passed / Failed / Blocked；实测另有 `processStatus` 与 `testStatus` 分离、存储 artifact `testCodeId` | 【官方文档】`ui-test-gen.mdx:43-48`；【实测】`实测 A:331-336`；`实测 B:648-656` |
| 失败重试 | 生成失败标 Failed 供重试；首跑 hang 常是单条卡在生成中，等待会 surface Failed 而其余继续；改 description 可 Regenerate | 【官方文档】`ui-test-gen.mdx:81-97`；`endpoint-tests.mdx:71-110` |
| 判定依据 | UI run 以 **What counts as a pass**（Test Description）为准而非 steps；"判定是 run 级"；"Steps 全绿但失败"可来自步骤外最终断言、隐藏超时、跑后校验 | 【官方文档】`ui-rerun.mdx:77`；`ui-step-by-step.mdx:78-88` |

#### 4.6.2 测试修改的路径与确认

| 路径 | 操作 | 生成 / 执行语义 | 确认与版本 |
|---|---|---|---|
| 用户改 description | Test Cases → 编辑描述 → **Save & Run** | UI：按新措辞更新 steps 并重跑该测试；API：`Save & Run` 重放已存代码，语义变了要点 **Regenerate** 从改后 prompt 重写代码再跑 | 用户直接编辑；保存即重跑（`managing-test-cases.mdx:20-51`） |
| Edit steps（从某步起） | **测试用例详情页**的 `Edit Steps` 按钮，或 hover 步骤行点铅笔（*Edit steps & re-run from here*）→ 从该步起改写；**run 页的 Steps 是只读历史，只链接到用例页**（`ui-rerun.mdx:60,68`）；之前步骤 **locked**（仍执行、不可编辑，因每次 run 新开浏览器）；可切 action/assertion、增删步、同弹窗改 pass criterion | 对 UI：**编辑后的 steps 直接运行，中间无代码生成步骤**；保存立即以新 steps 跑 | 只限 standalone UI case；API、integration chain、viewer/历史版本、in-flight run 不可用（`managing-test-cases.mdx:58-61`；`ui-rerun.mdx:68-96`） |
| Edit Steps & Rerun | 从某步起编辑并 **Save & Re-Run** | 替换测试定义为**新版本**（文档）；整条测试立即运行；Plain Rerun = 重放保存脚本（same actions, same assertions）不产生新版本 | 若改变「测试要证明什么」必须同步改 pass criterion（`ui-rerun.mdx:56-96`） |
| Agent 改测试 / 提修改提案 | 让 Agent 改（聊天）或失败归因判 "test is wrong" 时 Agent 修测试并说明改动 | 改动**以 proposal 形式先 apply**；"never changes what a test expects just to make it pass"；判断不了是否应用错还是测试错时会先问 | 走 `N changes to the Test Plan` / `ts_commit` 卡（`managing-test-cases.mdx:71-73`；`agent-plan.mdx:96`） |
| 批量编辑 | Plan tab 的 Edit Test Plan：Form / YAML；保存只写改动行、逐 case 汇报错误 | 用户直接编辑（无卡片），保存即写入/运行 | `managing-test-cases.mdx:75-125` |
| MCP 本地可视化编辑 | `open_test_result_dashboard` → `/modification` SPA → 点步骤看 snapshot、改动作/selector/输入/超时、页面点选替换 locator；可选 **Update this step only** / **Update this and following steps** | 保存经本地代理到后端 `POST /mcp/tests/:testId/actions/:stepIndex`；重跑 `POST /mcp/frontend-test/rerun-from-step {stepIndex, regenerate_following_steps, comment}`，stepIndex=0 视为重新生成并替换 description | IDE 本地 UI 直接保存（无 TestSprite 卡片）；仅 frontend 支持 modification（`MCP包:148445-148447,148648-148712`；`Docs/mcp/core/modify-tests.mdx:15-79`） |

#### 4.6.3 失败触发 Agent 排查与三分类

- **触发方式（对话归因需人工触发）**：run 结束后 Agent **不会自动看结果**；失败时点 **Have the Agent Look** 或 `/failures`，或单条结果上 **Find the Cause** / **Find a Fix**（`agent-plan.mdx:85`；`managing-test-cases.mdx:71-73`；`test-detail.mdx:49-74`）。实测 `ts_run` 确认后 tool_result 只回 `executionId`；按钮把动作编码为 `testsprite.portal_message`（`action.kind=triage_run`），以 `<testsprite-action kind="triage_run"/>` 注入事件流（`实测 B:395-396`）。
- **归因流程**：Agent 读 run results、test steps、project notes/docs/code，逐条判三类——**app is wrong**（真 bug，给 step/expected/actual）、**test is wrong**（修测试并说明改动，先 apply 提案）、**something got in the way**（环境/阻塞）（`overview.mdx:52`；`agent-plan.mdx:85`；`quickstart.mdx:98`）。MCP 文档仍用四类 Product Bug / Test Fragility / Environment Issue / Contract Violation（`healing-observability.mdx:59-62`）；**两者是展示层 vs 底层 taxonomy 还是世代差异未知**（附录 D #10）。
- **自动线（≠ 对话归因）**：run 结束**自动**跑一次 AI 分析 pass，完成前显示 "Analyzing your results"；产出 Test Summary、按 root cause 分组的 Issues、What could be better、Recommendations、Fix prompt（`test-report.mdx:49-81`）。即「报告分析自动、对话归因手动」；`overview.mdx:52` "the agent judges each failure" 是措辞张力。
- **判定措辞与黑盒**：UI Error tab 写 "the failed assertion, or why the **AI judge** marked the run as not passing"（`ui-step-by-step.mdx:57`）；实测见「步骤全绿但 run fail」「某条 passed 无 step log」。**官方未定义 AI judge 与硬断言的"两层"组合，也未说明 API 线存在 judge**；推断实现为「硬断言/异常/超时/Blocked 硬约束 +（UI 线）AI judge 做证据约束下的否决/分类」，优先级无直接证据（`实测 B:677-685`；§5.6）。
- **修复流转**：Cause/Fix 是 **AI-authored 只读**建议，不自动改产品；可 **Copy fix prompt** 粘给 coding agent（`ui-step-by-step.mdx:57-76`；`test-report.mdx:73-81`）。自动建票/恢复评论属于报告与集成层，不经对话（§5.8）。

#### 4.6.4 Auto-Heal 在编排中的位置与边界

- **定位**：**Portal UI rerun** 的运行时恢复机制，**没有开关**、部分套餐不含（`auto-heal.mdx:17-23`）；Portal 文档称只对 UI rerun（含多步 integration UI）生效，API 不适用（路由不漂移，用 Auto-Auth）（`auto-heal.mdx:39-50,59`）。
- **能力边界**：能吸收 minor refactors、design system swaps、copy edits（页面变了但流程仍对 → 恢复并标 Passed）；不处理真实产品 bug、**removed features**、**broken login/onboarding gate**；恢复自身出错标 Failed 并给出 Error/Cause/Fix（`auto-heal.mdx:25-37,54-63`）。
- **与保存测试的关系**：Portal 文档强调「Your saved test stays the source of truth; Auto-Heal doesn't overwrite it unless you explicitly save updates」；但 CLI `DOCUMENTATION.md:618` 写服务端 `re-author stale code… saves the new code as the test's stored version`——**两口径冲突**（§3.5、§4.8.4、§5.7），推断 Portal 指运行期重决策（不落盘）、CLI 指生成代码 re-author 落库，或分属不同执行路径。
- **与对话修复的边界**：Auto-Heal 不进入会话、不出卡片、不写 plan；用户要改测试定义仍走 Edit Steps / Agent 提案。失败判定先由 Auto-Heal 尝试恢复，仍失败才进入 Error/Cause/Fix 与 triage。
- **⚠️ 来源差异｜API 能否被 healing**：Portal Auto-Heal 文档写 "Auto-Heal applies only to UI tests"（`auto-heal.mdx:39-50`）；MCP 文档 `Healing & Observability` 却列出 API 的 "Contract Violation" 失败分类与 "API Contracts" healing 策略，并称 "Healing is applied automatically when safe; otherwise, it's proposed for review in your IDE"（`mcp/concepts/healing-observability.mdx:59-63,99-105`）。**处理**：把"API 不适用"限定为 Portal UI rerun 的 Auto-Heal；MCP 文档宣称的 API 契约 healing 具体范围、是否同一机制未证（0.0.48 包仅见 run payload `autoFix:true,maxAttempts:3` 与 `rerun-from-step`；附录 D #23）。

### 4.7 外部 Agent 协作协议：MCP 线与 CLI 线

#### 4.7.1 MCP 线：IDE coding agent 当编排器

**架构结论**：MCP 是「IDE LLM 编排 + 本地 Node/MCP 进程做配置/文件/UI/隧道/轮询 + TestSprite 云端做生成/执行/分析」的三段式；8 个工具通过 `next_action` 软约束串成链。**MCP 协议不暴露 conversation/session id**，工具间编排状态与本地报告经 `testsprite_tests/` 文件传递；**云端仍按 `projectKey`/`testId` 持久化项目与测试实体**——`MCP包:151014-151017` 注释 "Stable per-project id so the backend can reuse one project across runs of this checked-out repo"，并通过 `GET /mcp/project/test/:testId` 读写（其内部存储形态属【推断】）。完整 schema 与本地 HTTP 契约见 §7.1、§7.3。

| # | 工具 | 编排角色 | 本地 / 云 | 关键行为 / 门禁 |
|---|---|---|---|---|
| 1 | `testsprite_bootstrap` | 初始化 | 本地（写 `tmp/config.json`、起 127.0.0.1 本地 server、`open /init?token=`，*无限等待*用户提交 `status='commited'`） | **仅首次**：`config.json` 存在则禁止再调；type/projectPath/testScope 必填，localPort 默认 5173；用户表单提交端口/类型/scope/登录或后端 auth/PRD（`/api/commit`）；返回 `next_action` 写 code_summary + 提示 dev 15 / prod 30 条上限（`MCP包:150202-150316,149910-150005`） |
| 2 | `testsprite_generate_code_summary` | 本地代码分析（**由 IDE LLM 完成**） | 本地：不调 LLM、不写文件，只返回 YAML v2 schema 提示；diff 模式算改动行范围，无 diff 自动降级 codebase | IDE 助手写 `testsprite_tests/tmp/code_summary.yaml`；字段契约与 diff 规则见 §7.1（`MCP包:80888-81059`） |
| 3 | `testsprite_generate_standardized_prd` | PRD 归一化 | 云 `POST /mcp/common/generate-prd`（multipart files+codeSummary+testType）；等 `code_summary.yaml` ≤30s | 写 `standard_prd.json`（附 `code_summary`）；返回下一步 plan（`MCP包:151289-151347`） |
| 4 | `testsprite_generate_frontend_test_plan` | 前端计划 | 云 `POST /mcp/frontend-test/generate-plan {standard_prd, target_scope}` | `needLogin` 接收但丢弃（`MCP包:75594`）；写 `testsprite_frontend_test_plan.json`（`MCP包:75586-75646`） |
| 5 | `testsprite_generate_backend_test_plan` | 后端计划 | 云 `POST /mcp/backend-test/plan {prdContent, targetScope, modifiedCodes?}`（diff 截断 50k 字符） | 必须 `config.type==='backend'`；写 `testsprite_backend_test_plan.json`（`MCP包:150318-150407`） |
| 6 | `testsprite_generate_code_and_execute` | 生成 + 执行 | 云 run + 本地 tunnel/轮询/落盘；`EXECUTION_TYPE`：`console`（默认，返回终端命令 + `llm.generate` 报告指令）或 `tool`（同步返回结果对象） | payload `{testPlan, prdContent, endpoint, maxAttempts:3, autoFix:true, proxy, projectKey, instruction}`；前端 dev 15/prod 30 截断；3s 轮询 `/mcp/project/test/:testId` ≤20min；写 `test_results.json`、`TCxxx_*.py`、`raw_report.md`；`execution.lock` 互斥；**仅前端项目且 console 模式在完成后保活 1h，tool 模式与后端不保活**（`MCP包:150851-151287,150409-150422,151237-151246`） |
| 7 | `testsprite_open_test_result_dashboard` | 结果与修改入口 | 本地 SPA `/modification`（Monaco、snapshot 代理、visual editor 代理、rerun-from-step） | 需 config + `tmp/test_results.json`（文档写无参数，实际 `projectPath` 必填）；本地 `/api/*` 需 loopback Host/Origin + 每进程 session token（`MCP包:151349-151469,149780-149844`） |
| 8 | `testsprite_check_account_info` | 账户 / 诊断 | 云 `GET /api/me`（**默认 10 分钟请求超时**，未传 `timeoutMs`） | 成功返回 `firstName,lastName,emailAddress,subPlan,credits`，新版后端追加 `workspace`（组织名）；paused 时追加 `paused,message,instructions`；异常/暂停返回 `status,maskedApiKey,message`；**无 `user`/`orgId` 字段**（`orgId` 仅内部拼 billing URL）；不触发 workspace gate（`MCP包:151486-151524,74797,75049-75052`） |

- **工具链软编排**：`next_action` 元素可为字符串或 `{type: 'tool_use' | 'tool' | 'llm.generate', tool, input?, context?}`；不是 MCP 强制；依赖靠文件存在性与 30s 等待报错催 IDE LLM 补调；实现里存在拼写错误（`mcp_testsprite_testsprite_generate_code_summary`、`testsprite_generate_standard_prd`）（`MCP包:150308-150313,75603-75613`；`Docs/mcp/core/tools.mdx:250-267`）。
- **安全与限额**：每个工具调用（除 account/dashboard）先 `GET /api/me` 查 `workspace.paused`（**8s 超时**，仅此 gate），暂停则抛 `WORKSPACE_PAUSED`，网络失败/超时 fail-open（`MCP包:155874-155938`）；API key/tunnel secret 走 `~/.testsprite/mcp/session-<hash>.json`（0600）handoff 文件，config 仍存用户登录凭据（0600，`.gitignore`）；**遗留 v1 路径另会经 `Conf`（包名存储）把 API_KEY 持久化到本地**——`new Conf({projectName: PACKAGE_NAME})` 与 `set apikey` / `login(apiKey)`，`_generateCodeAndExecute` 每次调用 `oldTunnelClient.login(process.env.API_KEY)`（`MCP包:145967,146019-146033,150886`）；`pickKnownEnvs` 白名单只保留 secret 键与 `API_URL/TESTSPRITE_URL/TS_API_ENDPOINT/TS_TUNNEL_ENDPOINT/ALLOW_PRIVATE_NETWORK_TARGET_ENV`，丢弃 `NODE_OPTIONS/PATH` 等注入（`MCP包:49376-49411`）；日志键名/文本脱敏并**批量转发到 `/mcp/common/log-batch`**（单条辅助路径为 `/mcp/common/log`，当前 flush 不用）；tunnel targetGuard 拒绝私网/link-local/metadata（`MCP包:48792-49037,49078-49348,75475-75486`）；**MCP 工具调用没有 TestSprite 侧的人类确认卡片**，信任边界是 IDE 工具权限 + API key（【推断】产品设计如此）。
- **MCP→Portal 部署与持续运行**：`Docs/mcp/core/deploy-to-production.mdx:7,27-55` 描述在 MCP Tests web portal 的项目中看到本地创建的套件，点 **Deploy Tests** 选测试并填写已部署应用 URL；`continuous-monitoring.mdx:9-59` 要求先在 Portal 部署再配 Schedule。0.0.48 包内**无 deploy 工具**；文档最后同步 2026-10-23，与 4.0 Portal 的 `All Projects > MCP` / `mcp_view_only` 模型可能不一致，需实测核对（附录 D #24）。
- **修改 / 重跑**：`open_test_result_dashboard` 打开的本地 UI 让用户直接改步骤并经 `rerun-from-step` 只重生成受影响步骤（仅 frontend），语义类似 Portal 的 Edit Steps & Rerun 但走 MCP 本地链路。

#### 4.7.2 CLI 线：the agent loop 与 skills 协议

**架构结论**：CLI 把「外部 coding agent」与「项目的 TestSprite agent」用一条强制闸门连接：CLI skill 协议要求 coding agent 只改产品代码与调用 CLI，不直接写 TestSprite 测试；需要新覆盖时 `plan` → 审阅 → `apply`/`reject` → `run` → `result get`；CLI 本身是薄客户端（`CLI/VISION.md`；`the-agent-loop.mdx:6-34`）。命令与 REST 完整清单见 §7.2。

- **闭环**（`CLI/README.md:138-167`；`the-agent-loop.mdx:6-34`）：改代码 → 判断是否已有测试覆盖 → 已覆盖 `testsprite run <test-id> --env <env> --wait`；未覆盖 `testsprite plan "<期望行为>" --diff [--file spec] --steps` → 审阅（可 `reject "<意见>"`）→ `apply` → 用 `applied.tests` 跑 → 0 passed / 1 failed|blocked|cancelled → 失败则 `result get <resultId> --out <dir>` 读 `cause/fix/failedStep/evidence` → 产品错修产品重跑同一 `testId`，测试错 `plan "the <test> should …"` 再走提案。
- **skills（3 个，8 个目标）**：`testsprite-verify`、`testsprite-onboard`、`testsprite-ci`；安装目标与状态检测见 §7.2.2（`Docs/cli/core/agent-integration.mdx:17-61`；`agent-targets.ts:5-6,91-120,227-248`）。
- **skill 协议对编排的约束**（`CLI/skills/testsprite-verify.skill.md`）：每个交付功能至少一次 terminal verdict；未 apply 的 plan 不算；拒绝「只断言 visible」「模糊目标」「依赖 OAuth/SSO/2FA/原生对话框/多标签/iframe」的测试（L173-183）；不替用户 apply 有疑问的预期，2–5 条以上需用户确认（L157-162）；不基于 `fix` 自动改产品（L365-366,401-402）；失败证据 `result get --out .testsprite/results/<id> [--failed-only]`，快照可能含凭据需脱敏（L370-386）；plan 问题只修一次（最多两次 run）。onboard 明确「不自动跑全套、只 smoke 2–3 条」（`testsprite-onboard.skill.md:121-158`）。
- **结果 / 证据如何反馈**：`result get` JSON 含 `error, cause, fix, failedStep, steps[].healed, trace, apiOutput, code, videoUrl, signIn`；`--out` 下载证据包（`result.json/script.py/video.*/steps/NNN.png|html/sign-in/`）；视频签名链接约 15 分钟过期须立即下载（`CLI/src/lib/result/evidence.ts:1-17`；`CLI/DOCUMENTATION.md:316-345` 仅是文件布局说明）。**CLI 与 Portal 的自动交接差异**：CLI 对 `apply` 的 **run 卡**会自动 `waitForRun`，完成后向会话发送 `"The run <runId> has finished. Go through its results."` 再跟随 Agent 判读（`conversation.ts:863-872,968-1038`）；Portal 不会自动看结果，需点 Have the Agent Look/`/failures`。CLI `run` 命令本身不通知 Agent。
- **与 Portal 会话共享**：CLI 文档与源码均声明与 Portal 同会话（`creating-tests.mdx:6`；`types.ts:3-4`；`CLI/src/index.ts:102`）；但路径为 `/api/cli/v1/.../conversations/*`、长轮询，与 Portal 实测 `/agent/sessions/*`+SSE 不同（`实测 A:166-168`）——同实体、不同 facade/传输（【推断】同一内部会话服务的两套适配）。CLI 不直接读写 notes。
- **CI 线**：`ci init github` 生成 workflow；`ci run` = `run --project --wait` + CI 语义（`admission:'all'` 单 execution 服务端自节流；PR 预览用临时环境 `github-pr-<N>`；`--wait-for-status` 等 GitHub check/status；JUnit/summary/GITHUB_OUTPUT；exit code 即 gate）（`CLI/src/commands/ci.ts:294-439,875-1049`）。

#### 4.7.3 四个入口的编排主体与信任边界对比

| 入口 | 编排主体 | 控制通道 | 副作用闸门 | 产物 / 真相源 | 信任边界 | 适用场景 |
|---|---|---|---|---|---|---|
| **Web Portal** | 项目 Agent（服务端） | SSE `/agent/sessions/*` + pending actions（实测） | Agent 发起的动作：卡片（创建/保存/计划/运行/密钥/连接/提问），一次一张；用户直操不出卡 | 服务端项目/计划/结果；输出 Brief/notes | TestSprite 账户 + workspace 角色（Viewer 只读）；浏览器人工确认 | 探索、审阅、编排、协作、报告、集成 |
| **CLI** | 项目 Agent（服务端）+ 本地 coding agent 消费 | 长轮询 `afterSeq`；`plan/apply/reject/reply` | Agent 提案 → `apply`（可 `--only/--exclude/--answer/--env`）；stale card 防护；run 卡 apply 后自动交接；`run`/`project create` 直接执行 | 云端项目/计划/结果（同源【推断】）；本地 `.testsprite/agent.json` + 证据包 | 用户 API key（`sk-member-*`）+ 本地 coding agent 自决；skill 约束人工确认 | 终端 / agent loop / CI / 脚本 |
| **MCP** | IDE coding agent（外部 LLM） | MCP stdio 8 工具 + `next_action`；本地文件 | **无 TestSprite 卡片**：bootstrap 配置页由用户提交一次，之后生成/执行工具直接运行（IDE 审批即授权）；workspace paused 闸门 | `testsprite_tests/` 文件 + 云端 MCP 项目（projectKey 复用） | IDE 工具权限 + API key + 本地 loopback token 保护；PRD/code_summary/登录凭据上云 | IDE 内一次生成+执行+修改，快速闭环 |
| **CI / GitHub** | 平台调度（GitHub App 触发 / `ci run`） | Webhook/部署事件或 GitHub Actions | 配置触发规则即授权（PR/Push 自动跑，消耗 credits）；`Block PR until tests pass` 为 merge gate | 云端 execution + PR 评论/commit check/JUnit/summary | workspace GitHub App 安装权限；CI secret；预览 URL | 合并门禁、回归 |

### 4.8 编排策略、约束与失败模式

#### 4.8.1 确认门禁完整清单

> 下表针对**由 Portal/CLI 项目 Agent 发起的动作**；用户直操、自动化触发、CLI `run`/`project create` 与 MCP 工具直执是另外的授权路径（§5.1）。

| 动作 | 是否需确认 | 确认形式 | 证据 |
|---|---|---|---|
| 读取/探索/起草/写会话内文件/`ts_dump`/`ts_to_testlist`/`ts_api_try` | 否（自主；`ts_api_try` 有真实调用但免费无痕） | — | `overview.mdx:86`；`agent-api-calls.mdx:23`；【实测】`实测 B:380-393` |
| 不可逆 / 触达真人（真实支付、给他人发邮件、删非自建数据、改账号密码） | 是（未经要求不做） | 对话内先问/拒绝 | `agent-exploration.mdx:79`；`agent-api-calls.mdx:59` |
| 生产环境创建他人可见数据 | 是（对话内先问） | 提问/对话确认 | `agent-exploration.mdx:80`；`agent-api-calls.mdx:60` |
| 创建项目 | 是 | `Ready to create {name}` 卡 / `apply` | `overview.mdx:92-100`；`agent-setup.mdx:32` |
| 保存 project/environments/schedules/documents/test files 改动 | 是 | `Save N changes to …?`；CLI `apply`；`ts_commit` | `overview.mdx:92-100`；【实测】`实测 A:133-136` |
| 应用测试计划（含删除/修改） | 是 | `N changes to the Test Plan`（Apply and Run / Apply Only / Reject）；CLI `apply/reject` | `agent-plan.mdx:22-37` |
| 启动 run（消耗 credits） | 是 | `Ready to run N tests` 卡（Run / Not Now，可选环境）；CLI run 卡 `apply` | `agent-plan.mdx:74-85`；`conversation.ts:863-872` |
| 输入 secret | 是 | 以 secret 命名的卡；聊天拦截；CLI stdin/终端 | `agent-credentials.mdx:19-35`；`conversation.ts:912-966` |
| 连接集成（GitHub/Jira/Linear） | 是 | `Connect …?` 卡 / workspace OAuth | `overview.mdx:92-100` |
| 解决 Agent 的歧义 | 是（非授权） | 问题卡；CLI `apply --answer` | 【实测】`实测 A:142-161`；`answers.ts:11-54` |
| 删除测试 | 仅用户要求时 Agent 才删；删除永久移除 run history | 对话/批量删除 | `agent-plan.mdx:91-94`；`managing-test-cases.mdx:127-158` |
| Auto-Heal / 报告分析 / Insights / 调度 / 自动建票 | 自动（开关/配置即授权；Auto-Heal 无开关） | 套餐开关/项目配置 | `auto-heal.mdx:17-23`；`test-report.mdx:51`；`ticketing.mdx:78-123` |
| MCP 生成+执行 / 修改重跑 | 无 TestSprite 卡（首次 bootstrap 配置页用户提交；之后工具即执行） | IDE 审批 + workspace gate | `MCP包:150202-150316,150851-151287` |

#### 4.8.2 并发、成本与 credits 约束

- **并发**：Portal Max tests per run `10/25/50/75/100/Unlimited` 默认 50，其余排队（`execution-settings.mdx:18`）；CLI 项目/多 ID 1–100 默认 50、单测默认 5、测试清单 1–50 默认 10、经 tunnel 1–15/1–10 默认 5；`--max-concurrency` 是服务端每 execution 分发上限；run 触发限速 60/min/key、每用户 5 个 live tunnel bindings（`CLI/skills/testsprite-verify.skill.md:272-276,309-310`）；项目已有 run 时 409 `run_in_flight`，CLI wait 模式可校验一致后 join 已有 run（`test.ts:1882-1940`）；单项目请求 ≤5000 test IDs；生成侧按 plan row 并行。
- **成本与退款**：探索、生成、执行各自消耗 credits；每条测试运行时计费；preview 播放/`ts_api_try`/报告查看不耗 run credits（`map-view.mdx:40`；`agent-api-calls.mdx:23`）；viewport 越大越贵（仅 Frontend，`execution-settings.mdx:12,16`）；session 额度用尽即停、充值续跑（`overview.mdx:120`）；**取消（cancelled）结果由服务端按前端计费规则尝试结算**，`refund.status` 为 `refunded|not_charged|failed`（`failed` 指退款失败，可重试取消）；**已结束（含 Failed）verdict 不被替换/退款**（`Docs/cli/core/cancelling-runs.mdx:14`；`CLI/DOCUMENTATION.md:692-694`；`CLI/src/lib/runs.types.ts:163-196`）；schedule 连续 10 次零通过自动暂停（`monitoring.mdx:176-180`），credits 不足只跳过该次不暂停。
- **服务端已支持 run 信用卡前估价**：CLI 0.19 起 `--dry-run` 是读服务端的真预览（`POST /projects/{id}/runs/dry-run`），不建 run、不扣费、不开隧道，返回选择级 `credits`、环境/是否新建环境、targetUrl、`held`/`blocked`（`CLI/src/lib/preview.ts:24-64`；`test.ts:1810-1853`；`Docs/cli/integrations/test-lists-and-schedules.mdx:37`）。复刻建议应据此把"估价前置到卡片"改为"复用服务端预览，卡片展示估价"。
- **可靠性**：CLI 写请求只发一次不自动重试（0.19 起）；409/429/402 有明确退出码；stale card exit 6；timeout exit 7；`run wait` 以 `run.status==='finished'` 为准（§5.9）。

#### 4.8.3 模型与确定性边界

- **模型选择**：Portal 在首条消息前选 session 模型（部分需付费 plan）（`overview.mdx:120`）；CLI 有未文档化 `plan --model <id>`（默认 Portal 默认，`conversation.ts:555-557`）；Pricing 只分 Default/Advanced/Most capable/Custom tuning 且按套餐；文档未出现具体型号；实测 bundle 默认 `claude-opus-5-5`，另有 Fable 5.1/Haiku 5.5 与 GPT 预告（`实测 B:233`，可能灰度/过时）。**未知**：Agent 模型、生成模型、judge 模型是否同一/分离、温度、提示词、上下文窗口与压缩策略。
- **确定性边界**：①测试代码生成是 LLM/非确定性环节（"generation isn't deterministic"，`endpoint-tests.mdx:100`；常规模板可随描述变体）；②**判定不是统一的双层结构**：API 线文档只说"Every assertion held / At least one assertion failed"（`endpoint-tests.mdx:63-65`），UI 线文档写 "decides Pass/Fail from the assertions"（`ui-test-gen.mdx:54`）但另有 pass criterion 与 Error 面板的 AI judge 措辞（`ui-step-by-step.mdx:57`；`ui-rerun.mdx:77`）——**"硬断言 + AI judge 双层"仅为【推断】、限 Portal UI 线可能成立**；③CLI 0.17+ 注释指向 plan step `description` 由 **browser-use Lambda 在运行时解释**（`test.ts:452-460`），plan-driven 前端测试可无存储代码（`codeVersion` 可为 null；`result.code` 是本次 run 记录而非维护中的测试，`DOCUMENTATION.md:320-321`）——说明至少存在/曾存在「生成代码重放」与「运行时解释计划步骤」两条执行路径（【推断】并存或演进迁移）；④`Always use planned steps` 默认 off：未编辑 case 默认重放「上次运行的 recorded steps」，可能与计划漂移（`execution-settings.mdx:19`）。
- **评测公开参照**：CoderCup 仅公开 plan JSON 与 API 用法，不暴露内部 agent/queue/sandbox。

#### 4.8.4 关键来源差异与口径冲突

下表只列影响复刻决策的核心差异（裁决规则见 §1.2；完整 26 条见附录 D）：

| # | 主题 | 矛盾双方 | 裁决 / 影响 |
|---|---|---|---|
| 1 | API 发现路径 | `project-sources.mdx:52` vs `agent-api-calls.mdx:14` | 倾向 4.0 新语义、旧路径残留；实测旧路径仍存在（D #1） |
| 2 | Auto-Heal / 执行真相源 | Portal `auto-heal.mdx:56` vs CLI `DOCUMENTATION.md:618`；文档重放脚本 vs CLI 注释运行期解释 | 区分运行期重决策 vs re-author 落库；区分 code-replay vs step-interpret（D #2/#3） |
| 3 | Agent 是否看结果 | "不会自动看结果" vs 自动 AI 分析 vs `overview.mdx:52` "agent judges each failure" | 按「报告分析自动 / 对话归因手动」解释 |
| 4 | 3 类 vs 4 类归因 | Portal 3 类 vs MCP 4 类 | **未决**（D #10） |
| 5 | 版本历史 | `ui-rerun.mdx:80` 新版本 vs 实测无版本入口 vs CLI 仅 active version hash | 未决；数据模型保留版本 |
| 6 | Run Behavior 四项 vs 实测三项 | `execution-settings.mdx:12-19`（Viewport/Log in once 仅 Frontend）vs `实测 B:938` | 可能灰度（D #7） |
| 7 | CLI/MCP 文档基线 | Docs CLI 停在 0.17/0.18 vs 0.20 源码；MCP 文档 vs 0.0.48 包 | 客户端契约以 0.20 源码与 0.0.48 包为准（D #4/#5） |
| 8 | 其他未决 | MCP 文档 API healing vs Portal 仅 UI（D #23）；MCP→Portal Deploy Tests 文档可能滞后（D #24）；"新 feature 另建项目" vs 追加（D #22）；Schedule 收件人必填 vs 可空（D #25）；API 提案前试跑通过 vs UI 生成后验证失败标 Failed（§5.3）；"N new tests wait to be reviewed"（D #9）；生成触发时机（D #26） | 均不选边，复刻选一致基线 |

> ⚠️ **其余口径**：**Map View** 文档 video tiles（`map-view.mdx:10-40`）vs 实测路径图（`实测 B:671`）；**模板与隔离** 文档 `playwright.sync_api` vs 实测 `async_api`；FAQ isolated sandbox（`faq.mdx:22-29`）vs 旧 `--ipc=host --single-process`（`实测 B:628-636`）vs CLI 注释 Lambda+tunnel（`tunnel-session.ts:23-27`）；均未选边（D #6/#8/#12）。

#### 4.8.5 无法观察的内部实现与失败模式

**黑盒 /【推断】**：①项目 Agent 运行时/模型/提示词/上下文压缩/notes 检索/多 session 并发；②提案存储、并发冲突（CAS/锁）、confirm 幂等/TTL；③生成队列/worker/沙箱、模型路由、judge 优先级、Blocked 判定方、生成验证规则；④Auto-Heal 重决策/重试/计费及与 re-author 关系；`pacedDispatch/analyze/expectedResultCount/closeAnnouncedAt` 只是实测线索（`实测 A:435`；`实测 B:741-774`）；⑤strategy/caseKeys 对账、Gap 判定、计划重建与 read-modify-write 校验；⑥MCP `/mcp/*` 与 CLI facade 的队列/计费/映射、`projectKey` 复用与 `mcp_view_only` 判定；⑦闸门是否有独立权限层、gated tool 后同条消息其余 `tool_use` 处理、overrides 白名单（`实测 B:425-463`）；⑧saved sign-in/managed inbox/Auto-Auth token 缓存与并发 refresh 的存储与生命周期。

**典型失败模式**：①多真相源漂移；②部分成功语义（`ts_commit` applied/failed/remaining、批量保存逐行失败）；③提案无 CAS 的并发覆盖（推断风险）；④闸门语义跨入口不一致（Portal/CLI 有卡、MCP 无卡直执计费）；⑤AI judge 与硬失败判定黑盒；⑥prompt injection 仅文档策略、无运行时强制证据；⑦凭据落盘与上云路径（MCP config.json、遗留 Conf、`instruction`、`--diff` 脱敏非零风险）；⑧文档滞后导致按文档复刻偏离现网。

### 4.9 本章小结

1. **单一对话控制平面 + 多执行编排**：Portal 与 CLI 共享项目 Agent 会话、卡片/提案与记忆；MCP 由 IDE LLM 编排；执行/生成/分析/Auto-Heal/自动化在对话之外；用户直操、自动化、CLI/MCP 直执与 IDE 审批是其余授权路径。
2. **单调事件流与游标（类 event-sourced）**：`seq` 事件 + `lastSeq`/`afterSeq` 游标；CLI 长轮询（官方代码）、Portal SSE（实测）；CLI wire 状态 `working/proposed/replied/stopped/ended`（转移未官方化），Portal 为 `idle+stopReason=requires_action`（实测）。
3. **闸门协议是核心契约**：`create_project, ts_commit, ts_run, ts_secret, ts_connect` 五个副作用工具转 pending action；一次一张卡；confirm(overrides)/reject/apply/answer；服务端执行并回注 `tool_result` 属【推断】；Reject 驱动重写。
4. **结构化提问非授权**：`AskUserQuestion` 收集登录/环境/资料；凭证只走 secret 卡直存加密；Setup 提案为 Draft 投影；护栏（不可逆/触达真人/production/CAPTCHA/素材非指令）是文档策略。
5. **记忆可读不可写**：`/brain/notes.md` 由 Agent 维护（含 What counts as correct、Known causes of failure），用户只能聊天修改；不存机密。
6. **计划先提案后 apply**：strategy(caseKeys)+cases → 三层 diff → 勾选/编辑/apply-plan-edits 或 ts_commit；所有增量/Gap/重建回到同一提案通道。
7. **生成按需并行带验证、修改多路径**：UI 在 apply 后生成（精确触发点未文档化），API 提案前试跑；验证失败标 Failed；用户编辑、Agent 提案、MCP 可视化编辑三条修改路径；失败排查人工触发三分类，报告 AI 分析自动；Auto-Heal 是 Portal UI rerun 的运行时恢复、非对话修复，保存语义两口径。
8. **外部 Agent 协议**：MCP 8 工具靠 `next_action` 软串联、本地分析由 IDE LLM 完成、无 TestSprite 侧确认；CLI 薄客户端 + skills + proposal→apply→run→result get 闭环，并对 run 卡自动交接结果。
9. **复刻需补齐**：提案 CAS/幂等/TTL、单写者与事件恢复、judge 优先级与证据约束、执行真相源统一、跨入口闸门一致性、凭据代理与沙箱隔离、文档-实现单一事实源。

**对复刻者的直接含义**：若只照搬「一个 Agent 聊天 + 工具调用」，会漏掉三件事——pending action 状态机把由 Agent 发起的副作用挡在确认之后；单调 `seq` 事件与游标使多客户端读同一上下文；计划是独立于生成代码的一等对象，具备 diff、基线与 apply 语义。最小骨架应是「事件流会话 + 提案/确认状态机 + 计划仓库」。

## 5 执行架构

**结论先行**：TestSprite 的执行架构是「**云执行面集中、入口薄、运行期按 execution 聚合**」——Portal / CLI / MCP 三个入口在各自契约中都以云端 execution 为运行聚合根，测试生成、认证注入、调度、沙箱执行、取证、分析在云端完成（是否共用同一执行/结果存储属【推断】，§2.2）；一次运行以 `runId`（execution）为聚合根，下挂每个测试的 `resultId`（verdict + 证据），并发控制只暴露"每次 execution 的服务端派发上限"（`maxConcurrency`）与"排队/冲突/阻塞"语义，后端队列与 worker 是黑盒。环境与来源见 §4.4、§4.3；入口契约见 §7。

### 5.1 触发面与调度

**核心模型**【官方代码】：`runId` = 一次 execution/launch（可含多个测试，后端还会在执行后追加 integration results）；`resultId` = 某 run 内单个测试的结果；`testId`/`caseKey` = 跨运行不变的用例 id；会话侧是 `conversation id` 与 `card/proposal id`（`CLI/src/lib/result/types.ts:1-5`；`runs.types.ts:262-305`；`Docs/cli/concepts/key-terms.mdx:32-42`）。一次 execution 用 `status: running|finished` + `cancelled` 表达"是否还有工作要做"——CLI 明确不能用"所有可见结果已结算"判断完成，因为后端 run 会在波次结束后追加 integration 结果（`CLI/src/lib/run-wait.ts:1-10`）。

**"运行总是等人确认"的准确范围**【官方文档】：会话里的 Agent 可自主读、探索、起草案；**由 Agent 发起的**改项目或消耗 credits 动作要在聊天框上方的卡片等待确认，一次只一张（`overview.mdx:86-102`）；计划未 Apply 前不改变任何东西（`agent-plan.mdx:14`）；"A run always waits for you" 指 apply 后独立运行/后续再请求运行的情形（`agent-plan.mdx:76`）。**例外/其他授权路径**：① 用户显式点击单测 `Run test` / `Save & Run`、`Run all`、`Re-run all` / `Re-run failed`；② 自动化（Schedule、GitHub trigger、CLI `run`、MCP execute、CI `ci run`）凭配置/凭据代表用户授权；③ API 试调用（try）不产生 run、不耗运行 credits，不在确认集合内；④ MCP 由 IDE 工具审批。

触发源汇总表（"是否需确认"仅指是否需 Portal 卡片确认）：

| 触发源 | 是否需确认 | 环境选择 | 产物 |
|---|---|---|---|
| 计划提案 **Apply and Run N Tests**（直接启动）/ 仅 Apply Only 后 **Ready to run N tests** 卡（Run / Not Now） | Apply and Run：计划卡即授权；Apply Only 后：run 卡 | 默认 Active；多环境可在 run 卡改 | 新 run + 每测结果 + 报告 |
| **Run test / Save & Run / Run all / Re-run all / Re-run failed / Edit Steps & Rerun** | 否（用户直接点）；`Re-run*` 在 run 结束前禁用 | Active（测试详情工具栏可切环境，`test-detail.mdx:47`）；Save & Run 先保存再跑；Edit Steps & Rerun 产生新版本、立即整测运行 | 单测/批量结果、新版本（仅 standalone UI，`ui-rerun.mdx:96`） |
| **Test List → Run Test List** | 否 | 列表按项目 pin 的环境（`environments.mdx:119`） | 跨项目执行/列表历史 |
| **Test Schedule** | 否（创建即生效） | 项目 schedule 选 execution environment 或继承默认；list schedule 用 list pins（`monitoring.mdx:51`；`test-lists-and-schedules.mdx:47`）；**loopback 环境 run 记 `blocked`+`failureKind: network` 且不计费** | schedule run + 邮件 + Slack；可自动暂停 |
| **GitHub App：PR / Push** | 否（创建 trigger 后） | 均监听部署/CI 就绪信号；**PR 用 Target URL pattern 解析 preview URL；Push 用预配置 Environment URL（无 URL 模板）**（`github-integration.mdx:104,111,127,166-167`） | PR 评论 `testsprite-dev` / commit check；可选 merge gate |
| **GitHub Actions / CI**（`ci init github` + `ci run`；MCP 文档另有 `TestSprite/run-action@v1`） | 否 | `--env` + 临时环境 `github-pr-<N>` / 指定 staging；预览 origin 与原 sign-in 不匹配→`frontend-auth-target-origin-mismatch` exit 6（`common-issues.mdx:34`） | check + summary + `testsprite-summary.json` + JUnit + Portal run |
| **CLI**：`run [ids]/--project/--testlist` 或会话 run 卡 | 写测试经 `plan→apply` 审阅；`run` 本身直接执行；run 卡 `apply` 即启动 | `--env`（否则默认）；loopback 自动 tunnel；testlist 拒绝 `--env`；run 卡带 environment 可被 `--env` 改 | run/result + `result get --out`；run 卡完成后自动交回 Agent 判读 |
| **MCP** `testsprite_generate_code_and_execute` | 由 IDE 用户按工具提示确认 | `endpoint=localEndpoint` + tunnel；`serverMode` | 云端 run + 本地 `test_results.json`、报告、dashboard |
| **公共 API** `/api/cli/v1`（CLI/CoderCup 共用；conversations 可驱动 Agent） | 调用方凭据授权 | 请求内 environment/targetUrl | 同 run/result 契约；CoderCup 2026-06 用 Bearer 调旧 `/tests/{id}/runs` + `Idempotency-Key`（`codercup_testsprite_client.ts:88-170`） |

**生命周期、状态与去重/并发**：

- 状态机：产品层 `Planned → Queued → Running → Passed/Failed/Blocked`（UI 另有 Planned，API 只列 Queued/Running/…，`ui-test-gen.mdx:43-48`、`endpoint-tests.mdx:47-51`）；wire 层 `testStatus` 大写 `PASSED|FAILED|BLOCKED|RUNNING|CANCELLED`，与 `processStatus` 分离；run 侧小写（`result/types.ts:63-78`；`runs.types.ts:82-86`）。
- **去重 / 互斥**：同一测试已在别的 run 中 → 409 `reason:'run_in_flight'`，响应带 `conflicts[]` 与 `held[]`；CLI `--wait` 下若冲突 run 的环境/target 一致则 **join 已存在的 run**（只等结果、不新建不重复计费），不一致则报冲突或跳过（`test.ts:1882-1940`；`http.ts:397-412`）。Portal 层 `Run all` 在项目有 active run 等操作时置灰（`ui-rerun.mdx:107-109`）。
- **冲突原因细分**【官方代码】：`in_flight / mcp_view_only / local_address / not_found / insufficient_credits / paused / billing_hold / no_producer / producer_in_flight / error`（`CLI/src/lib/conflict-reason.ts:21-55`）——MCP 镜像项目对 CLI 只读不可运行；后端依赖缺 producer 直接种为 BLOCKED、不派发不扣费。
- **并发上限**：Portal Run Behavior `Max tests per run` 10/25/50/75/100/Unlimited，默认 50（`execution-settings.mdx:18`）；CLI 项目/多 ID `--max-concurrency` 1–100 默认 50、单测 5、测试清单 1–50 默认 10、经 tunnel 分别降到 15/10 默认 5（`Docs/cli/reference/command-reference.mdx:110`、`test.ts:510-512,2360-2394`）。CLI 0.20 **无 `--max-concurrency` 之外的 `--step-timeout`**（后者属 0.8–0.16 历史能力，§5.4）。该值定义为**服务端每次 execution 的分发上限**，启动回执须回显，未精确回显则 CLI 拒绝结果（exit 7）（`test.ts:2010-2032`）。
- **限速与准入**：run trigger 60/min/key（`CLI/skills/testsprite-verify.skill.md:309-310`）；`admission:'all'` 仅 `ci run` 发送，表示单 execution 由服务端自节流、不拆成 `deferred`（`runs.types.ts:250-256`）；每用户 5 个 live tunnel bindings（`http.ts:265-275`）；单次请求每项目最多 5000 个 testIds（`test.ts:1646-1652`）。
- **run 预览**：`--dry-run` 读服务端 `/runs/dry-run`，返回预估 credits、环境、`held`、`blocked`，不开跑、不扣费、不开隧道（`CLI/src/lib/preview.ts:1-64`；§7.2.3）。

### 5.2 环境解析与鉴权

**环境对象与解析时机**【官方文档】：Environment = Name + Website URL + Authentication + Custom Variables（+ backend 的 Customize Header / Auto-refresh Login）；每项目至少一个，第一个自动 Active，Portal 触发的 run 打 Active 环境（`setup/environments.mdx:12-19,39-41,97-100`）。**测试代码不写死值**：生成时把环境值写成 `VAR_{key}` 占位符，每次 run 前从"当前选中的 environment"解析，换环境无需重生成；被引用变量必须在每个目标环境存在（`environments.mdx:59-64`）。CLI 侧对应 `variables`（key 规则 `[A-Za-z_][A-Za-z0-9_]{0,63}`，保留 `url,username,password,authType,credential,memory_hints,rerun_context` 等，≤50 键/值 ≤4096B/总 ≤32KiB，明文且 `project env get` 可见；`CLI/src/commands/project-env.ts:267-302`）。环境解析优先级（CLI）：显式 `--env` → `isDefault` → 第一个非 `isTemporary` 环境；选中 URL 若为 loopback 则触发自动 tunnel（`CLI/src/lib/environment-tunnel.ts:93-189`）。

**支持的认证类型**：
- **UI 登录（每环境一种）**：Test account；One-time code（TestSprite 托管邮箱+生成密码收码，OTP 强制 `Log in once per run`）；Saved sign-in（Google/SSO 等人工在云浏览器登录一次并保存 session，约 15 分钟窗口）；No sign-in（`agent-setup.mdx:64-69`；`execution-settings.mdx:17`）。CLI 枚举 `public|account|otp|manual`，本地环境只支持 `public|account`（`Docs/cli/core/environments.mdx:21-36`；`project-env.ts:915-933`）。
- **API**：None / Bearer / Basic / API key / Login / Refresh token / AWS Cognito（`agent-credentials.mdx:37-49`）；环境级 `None/Basic/Bearer Token/API Key` + 每 endpoint 的 Authentication Type 覆盖与 Extra Header（如 `x-org-id`）叠加，未配置 endpoint 回退环境级（`environments.mdx:66-93`）。header 名像 secret（`token,key,secret,auth,session,password,signature,cookie`）按 secret 处理（`agent-credentials.mdx:53`）。请求签名/mTLS 不在托管认证类型内，但可让 Agent 生成 inline 签名 helper（`agent-credentials.mdx:85-87`；`endpoint-tests.mdx:105-107`）。CLI 环境写入支持 `--auth none|bearer|basic|apikey --credential-file`、`--header-file`、`--auto-auth-file`（`project-env.ts:452-585`）。

**Secret / Variable 安全**【官方文档】：Secret 卡片输入**直存环境并加密**，"never appears in the chat, and the agent never sees it"；聊天里粘贴 password/token 会被拦截（`agent-credentials.mdx:29-35`；`agent-setup.mdx:75-91`）。Secret 在 UI 掩码、导出代码脱敏、一处可轮换；放进 custom variable 会失去保护（`environments.mdx:131-134`）。CLI 侧 `redactDeep` 按 key/后缀与 `Bearer` 模式脱敏错误与 debug 输出，但 `variables` 整棵保留（`CLI/src/lib/redact.ts:1-144`）；`--diff` 剔除 `.env*`/密钥文件并替换已知凭据格式，限 5MB（`change.ts:39-151`）；tunnel secret 不进 argv/env/日志/trigger body（`CLI/src/lib/tunnel.types.ts:18-26`）。

**Auto-Auth 登录流**【官方文档】：每环境一份配置、运行前取新 token，覆盖该环境全部 backend 测试（`auto-auth.mdx:14`）。方法：AWS Cognito（Region 默认 `us-east-1`、App Client ID、Refresh Token）、OAuth Refresh（Beta）、Username/Password（`auto-auth.mdx:29-74`）。流程 `Configure → Test Login（掩码 token 或结构化错误）→ Save 时再验证一次 → Verified`；注入位置 `Inject As`：Bearer（默认）/ Custom Header / Cookie（`auto-auth.mdx:35-56,207-221`）。每 run 前刷新，失败时状态 **Failing** 且 "Tests that run against this environment are blocked until you fix it"（`auto-auth.mdx:242-250`）。安全：至少静态加密、不回显浏览器、Test Login 与 refresh 均在服务端执行、不记录完整请求体（`auto-auth.mdx:278-283`）。Cognito refresh token 默认 30 天过期、≤7 天预警（`auto-auth.mdx:110-121`）。**推断**：token 缓存/并发 refresh 互斥、刷新失败时计费与重试未说明。

**CLI local app tunnel（官方代码/文档）**：
- 入口：frontend 环境 URL 可为 `http://localhost:<port>[/path]`、`127.0.0.1`、`[::1]`；backend 项目拒绝本地地址（`local-target.ts:27-105`；`project-env.ts:898-949`）。run 命中 loopback 时自动铸隧道并等待，默认 deadline 1200s；`--no-wait` 不自动开隧道（服务端可能以 `tunnel-required` 409 拒绝）；也可 `tunnel start --ttl 60-28800`、`run --tunnel-client <id>` 借用（`Docs/cli/core/local-apps.mdx:47-85`；`environment-tunnel.ts:168-174`）。
- 链路：`POST /api/cli/v1/tunnel`（仅此响应含 `secret`，默认 TTL 2h）→ **控制面** WebSocket TLS `wss://control.tun.testsprite.com/ws` → **数据面** TLS `data.tun.testsprite.com:443`（旧后端回退明文 7400），`@llmcode/yamux-ts` 多路复用，流头含 `target_host,target_port`；本地经 `http://<clientId>:<secret>@<proxy-host>:<port>` 一次固化进云端执行触发器（`CLI/src/vendor/tunnel-client/*`；`DOCUMENTATION.md:668`；`tunnel-session.ts:16-40`）。
- **TLS 与明文回退规则**：**只要服务端 mint 返回 `tunnelTlsAddr` 就强制 TLS，证书链/SNI/TLS≥1.2 校验不可关闭、无降级；仅旧后端未返回 TLS 地址时回退明文**并打印警告 "the tunnel secret will be sent over plaintext TCP"（`tunnel-session.ts:328-332`）；MCP 包同样按 mint 是否返回 TLS 地址选择 TLS 或带警告的明文回退（`MCP包:73004-73143`）。复刻应只接受 TLS 端点。
- 预检与清理：派发前 TCP 探测失败 exit 5 不扣费；回执未精确回显 `tunnelClientId` 则取消并 exit 7；owned 隧道中断时先 `POST /runs/{id}/cancel` 再关隧道，借用隧道通常 detach；数据面连续失败 60s 报 `DataPlaneUnreachable`→exit 10（`local-target.ts:176-259`；`environment-tunnel.ts:290-314,365-395`）。
- **targetGuard**：tunnel 入站 `target_host` 不可信，拨号前对全部候选 IP 做 deny-list 校验（防 DNS rebinding）：拒绝 RFC1918、`169.254/16`、CGNAT `100.64/10`、`198.18/15`、`0/8`、组播/保留段、IPv6 ULA/link-local/多播及内嵌 IPv4；允许 loopback 与公网外链。CLI `allowPrivateNetworkTarget` 硬编码 false 无开关（`vendor/tunnel-client/config.ts:56-68`）；MCP 有逃生 env `TS_TUNNEL_ALLOW_PRIVATE_NETWORK_TARGET`（默认 false，`MCP包:49111-49138`）。`ci run` 另有 `assertNotLocal` 与 8s preflight（拒私网、死类 5xx、Vercel SSO `target-protected`），拒绝 loopback（`target-url.ts:1-135`；`target-url-preflight.ts:1-160`）。

### 5.3 生成流水线

**输入物**：已 Apply 的 plan case（title、自然语言 description/pass criterion、priority、steps[{type:action|assertion, description}]）；UI 由 Exploration Notes + 真实页面/文案 + docs/code grounding，API 由真实响应 + API docs/code grounding（`concepts/testing-lifecycle.mdx:39-47`；CLI `CliPlanStep` 注释：`description` 是"browser-use Lambda 在运行时解释的自然语言指令"，`CLI/src/commands/test.ts:454-472`）。

**产物与结构**：
- **UI**：每个 plan row → 一份 Python + Playwright 测试；文档示例用 `playwright.sync_api` + `expect`，并说明"通常用 sync_api/stdlib/pytest，若描述暗示 async 可能生成变体"（`ui-test-gen.mdx:12-35,92`）。
- **API**：每个 endpoint plan row → 一个 Python `requests` + pytest 测试（build request、send、断言状态码与响应 shape）；security/edge-case 测试可更复杂但同为 plain requests（`endpoint-tests.mdx:10-37,109`）。integration test 由系统识别跨端点 data handoff 生成多步链（`integration-tests.mdx:10-30`）。
- **实测产物细节**【实测】：实际为 `playwright.async_api`；Chromium launch args `--window-size=1920,1080 --disable-dev-shm-usage --ipc=host --single-process`；viewport 1920×1080、`is_mobile=False`、`has_touch=False`；UA 含 `TestSprite/1.0`；`set_default_timeout(15000)`；每行前带 `@@ts-step {"i","type","action","selector","desc","input","field"}`；URL/账号/TENANT_ID 以 `VAR_{key}` 占位；提示"This code was generated for this run and may differ on the next"（`实测 A:329-343`；`实测 B:614-644`）。
- **与 CLI 0.20 的语义变化**【官方代码】：`result get` 返回的 `code` 对前端测试定义为"本次 run 写成的一份 Playwright 脚本，是那一次运行的记录，供阅读与人工复现，不是维护中的测试"，可为 null（plan-driven 前端测试）；`run.codeVersion` 亦可为 null（`DOCUMENTATION.md:320-321`；`result/types.ts:109-119`）。与"运行期 browser-use 解释步骤"并存（§5.4、§5.10）。

**并行、验证、失败与耗时**：
- 并行："Generation runs across plan rows in parallel"（UI，`ui-test-gen.mdx:39`；API "in parallel across endpoints"，`endpoint-tests.mdx:52`）。
- 生成后验证：UI 每条生成后 verified，无法干净生成标 **Failed** 供重试；测试流式进入项目列表（`ui-test-gen.mdx:39-41`）。API 验证 well-formed、hits the right endpoint、contains a real assertion，不满足标 Failed，可 `Regenerate` 重试（`endpoint-tests.mdx:41-44,98-99`）。**API 线另有更强口径**：Agent 用 try 调用让拟议测试代码"already passed once before it proposes them"，试调用不落 run、不耗运行 credits（`agent-api-calls.mdx:12-14,23,53`；`testing-lifecycle.mdx:44`；`api/quickstart.mdx:73`）。**两者关系未获官方明示**：试跑通过的代码在套件内是否还会被生成验证判 Failed、失败是否计成本，属缺口。
- **触发口径**：Apply 保存计划，UI 旅程随后进入 Test Generation → Run（`ui-testing.mdx:31-39`）；`Planned`="In the plan, not generated and run yet"（`ui-test-gen.mdx:45`）；**生成究竟在 Apply 时、首次 Run 时还是 execution 内触发，官方未文档化【推断】**（§3.3、§6.1）。
- 生成失败/挂起：UI 首跑 hang 通常是一条卡在生成中，几分钟后 surface 为 Failed，其余继续（`ui-test-gen.mdx:88-89`）；API "Generation says Failed before any HTTP call" = 验证未满足。**重试次数/策略未文档化**（MCP 请求体带 `maxAttempts:3, autoFix:true`，`MCP包:150409-150422`）。
- 耗时：20 条 UI 计划生成典型 **1–3 分钟**（`ui-test-gen.mdx:50`）；API 生成典型 5–20 秒/测、执行 1–5 秒（`endpoint-tests.mdx:50`）；UI 单测执行 5–30 秒（`ui-test-gen.mdx:54`）；整周期 10–20 分钟（`introduction.mdx:19`）。
- 按需 vs 预生成：改 description 的 `Save & Run` 会**重新生成**（UI）或重写断言/整测（API `Regenerate`）；UI `Edit steps` **直接执行新 steps，无代码生成中间步**（`managing-test-cases.mdx:51,61`）。MCP 的 PRD/plan/测试生成在云端，代码落盘 `TCxxx_<title>.py`（`MCP包:151187-151194`）；CLI 0.17+ 不在本地生成（`facade.ts:1-11`）。
- 导出：Portal **Export to GitHub** 用个人 GitHub 连接把所有已结束执行的生成代码推到 `main` 的 `testsprite_test_code/latest/` 与 `history/execution_<timestamp>_<id>/`（`github-integration.mdx:212-231`）。MCP/CLI 的代码与报告留本地。

### 5.4 执行运行时

**云沙箱（官方证实层）**【官方文档】："Tests run in secure cloud sandboxes"（`learn/faq.mdx:26`）；UI 每次运行"starts a Playwright browser in the cloud sandbox, signs in with your test account, drives the flow (**resolving selectors against the live DOM**), captures per-step screenshots and a full video, and decides Pass/Fail from the assertions"（`ui-test-gen.mdx:54`）；API 每次 rerun"从云沙箱每测试发一次 HTTP，使用 base URL 与 credentials，捕获 request/response/headers/body/status/latency"（`endpoint-tests.mdx:55-57`）；Agent 探索用云浏览器且一次一个、每个约 15 分钟（`agent-exploration.mdx:43`）。

**隔离与实现线索**：官方只说 isolated/ephemeral sandbox（`learn/faq.mdx:22-29`）；**官方代码线索**表明至少部分浏览器执行在 AWS Lambda：CLI 注释 `--target-url` "is fetched by a browser inside a Lambda"，代理串在 trigger 时固化为 `http://<clientId>:<secret>@<proxy-host>:<port>` 并 bake 进 async Lambda payload，Chromium 以 `bypass='<-loopback>'` 把所有页面请求（含外链）经 tunnel 代理（`tunnel-session.ts:23-27`；`tunnel.types.ts:32-36`；`local-target.ts:8`；`vendor/tunnel-client/config.ts:65`）。**推断**：容器/微 VM 编排器、镜像、浏览器版本、资源限额、网络出口 allowlist 未披露；旧实测 `--ipc=host --single-process` 与"隔离"声明存在张力（附录 D #8）。

**API runner 与执行策略**：一次端点测试=一次 HTTP + 断言；integration chain 多次 HTTP 串行、步间传值；失败分 `Step N failed assertion` 与 `Step N TEST BLOCKED`（`integration-tests.mdx:56-69`）。CLI 源码显示后端项目按**波次**执行：测试声明 `produces/consumes`，默认按 producer→consumer→teardown 展开依赖闭包，`--skip-dependencies` 仅显式跳；波次之后追加 integration 阶段（0.2 credits each，`mayGenerate` 表示首跑可能生成新链）（`CLI/src/commands/test.ts:157`；`runs.types.ts:332-337`；`testsprite-verify.skill.md:329-365`）。缺 producer 的 consumer 在启动时即种为 BLOCKED、不派发不扣费（`conflict-reason.ts:30-39`）。

**并发/队列/调度（官方明确 vs 推断）**：官方明确的只有"Max tests per run = 并发 case 数，其余排队等空位"（`execution-settings.mdx:18`）、并行生成、按项目/选择器成立的 `maxConcurrency` 派发上限与 `admission` 语义、`blocked/held/conflicts/deferred` 回执、项目级 active run 互斥（`ui-rerun.mdx:107-109`）。**推断**：底层队列技术、worker 扩缩容、优先级（Pricing 的 Priority execution）、按 key 预算窗口（`deferred` 注释"per-key run budget exhausted this window"，`runs.types.ts:316`）、多租户公平调度均未公开；实测 execution JSON 出现 `pacedDispatch{...}`、`expectedResultCount`、`closeAnnouncedAt`、`analyze{attempts,lastClaimedAt,staleReclaims}`，暗示**按预期结果数关闭 run 的栅栏**与**带租约的分析队列**（`实测 A:435`；`实测 B:741-774`），但**字段语义未确认、机制属【推断】**。

**测试顺序/依赖/资源写冲突**：官方建议 UI 测试自包含、API 测试自建自删、不依赖其他 case（`ui-testing.mdx:73`；`agent-api-calls.mdx:55`）；后端跨用例依赖由 `produces/consumes` 波次排序显式表达。`Log in once per run` 让同一 run 内共享登录 session（OTP 强制锁定，**仅 Frontend**，`execution-settings.mdx:12,17`）。并发 run 对同一测试由 in-flight 去重；对同一资源的写冲突无产品级锁/隔离说明（【推断】由测试自清理约定与顺序执行规避）。

**超时、重试、取消传播**：CLI `--timeout` 1–3600s，默认 600（普通）/1200（tunnel 项目/命名 run），一个 deadline 覆盖本次所有 execution；超时输出 partial 并提示 `run wait`/`run cancel`（`Docs/cli/core/running-tests.mdx:42-47`；`test.ts:116-120,1763-1770`）。等待期读失败按 UNAVAILABLE/RATE_LIMITED 重读至 deadline；3s 轮询、deadline 后最多 2s grace 再读一次（`run-wait.ts:19-49,73-79`）。取消传播：`POST /runs/{runId}/cancel` 取消整条 execution（含 queued 与后续 integration），per-result 返回 `refund{status:'refunded'|'not_charged'|'failed',amount?}`，失败退款可重复 cancel 重试（`Docs/cli/core/cancelling-runs.mdx:8-16`；`runs.types.ts:163-196`）。**推断/外部线索**：单步超时/单测硬超时的服务端阈值、瞬时失败重试次数未见文档；UI 文档只提到"隐藏超时"与实测默认 15s 步超时；**CLI 0.20 仅在 `test get` 只读回显 `stepTimeoutMs`，设置入口随 `test create/update` 在 0.17 移除，`--step-timeout` 属 0.8–0.16 历史能力**（`CHANGELOG.md:137-142,524`；`DOCUMENTATION.md:281`）。外部使用线索：官方 CoderCup 评分客户端设 `PER_TEST_TIMEOUT_MS = 10 分钟`、`POLL_INTERVAL_MS = 5s`、`CONCURRENCY = 10`，并注释 "keeping the suite inside the Lambda's 900s timeout"（`codercup_testsprite_client.ts:16-25`；2026-06 快照）。

**本地应用经 tunnel 的执行路径**：云端浏览器通过代理串访问 `http://localhost:<port>`，请求沿 yamux 流回本地 CLI 的 `TunnelClient`，再 dial 本地应用；页面外链也走同一代理并被 targetGuard 约束；Agent 探索本地 app 时同样通过 `tunnel start` 打开的隧道（`Docs/cli/core/local-apps.mdx:25-45`；`CHANGELOG.md:73-86`）。**重要语义**：CLI 文档称"tunnel run 始终走 agent path、不 replay saved code、不覆盖 test 保存的 code"（`CLI/DOCUMENTATION.md:686-700`）。

### 5.5 取证与可观测

**实时通道（按入口分治）**：
- **Portal**【官方文档】【实测】：run 页头部显示 pass rate 与 Running/Queued/Passed/Failed/Blocked/Total 计数，"refreshed every couple of seconds"；live preview 是约 1 秒一帧的帧流，测试结束后生成可 seek 视频；计数/步骤/快照每 2–3 秒刷新；`Re-run all`/`Re-run failed` 在 run 结束前禁用（`results/test-report.mdx:14,43-47`）。【实测】：执行实时面为 `GET /v3/execution/{id}/stream` SSE，live frames 轮询 `GET /v3/project/{projectId}/resource/{resourceId}/latest-frames?limit&since`；Agent 会话走 `/agent/sessions/{id}/stream` SSE，`lastSeq` 为游标（`实测 A:355`；`实测 B:228,296-314,671-673`）。
- **CLI**【官方代码】：不用 SSE；会话长轮询 `GET .../conversations/{id}?afterSeq=&waitSeconds<=25`；run 等待每 3s `GET /results?run=...`；修改重跑（MCP）每 4s 轮询（`conversation/api.ts:130-136`；`run-wait.ts:1-12`；`MCP包:148365`）。
- **MCP**【官方包】：轮询 `GET /mcp/project/test/{testId}` 间隔 3s、总超时 20 分钟；本地 dashboard 通过 SSE `/api/test_results/stream` 与 `/api/modification/run-stream` 广播阶段（`MCP包:75203,74803,128280-128318,148683-148712`）。

**证据与视图**：
- **UI 步骤级**：每步截图 + HTML snapshot + 全量视频（默认开启；缺失属沙箱采集失败，截图与 trace 仍在）；失败步高亮；Steps 列 action/assertion、描述、状态；Steps 区**永远显示该测试最近一次 run**，旧 run 从 Test Runs 打开（`ui-step-by-step.mdx:10-35`；`ui-test-gen.mdx:81-89`）。
- **API 证据**：Stdout、Error/Trace（断言失败 file/line + Python traceback）、request/response/headers/body/status/latency；integration 每步完整 HTTP 细节（`endpoint-tests.mdx:55-57,71-87`；`integration-tests.mdx:42-54`）。
- **视图**：Map View（文档：按状态分组的 video tiles；**queued tests join the gallery as soon as they start**，running tile 在录制开始时标 LIVE（`results/test-report.mdx:20`；`map-view.mdx:22-23`）；实测为页面路径图，节点=页面、边=测试路径，与文档不一致）、List View（按 feature 分组、可排序/搜索/过滤）、Step-by-Step Replay、Preview、Code（`map-view.mdx:10-40`；`test-report.mdx:16-31`；`实测 B:671`）。播放不耗 credits。
- **Artifact 命名/存储/过期/保留**：CLI `result get --out <dir>` 布局：`result.json`（签名链接换本地名）、`script.py`、`video.<mp4|webm|mov|mkv|avi>`、`steps/NNN.png`、`steps/NNN.html`、`sign-in/…`；`--failed-only` 保留失败步及前后各 1 步；先暂存再原子替换，并发 4；**每个预签名 URL 最多 3 次尝试（初次 + 最多 2 次传输重试）；stall 超时不重试**（`evidence.ts:1-57,145-253`；`download.ts:19-20,172-181,280`）。**签名 URL 过期**：视频约 15 分钟（`evidence.ts:14-17`），Portal 报告内嵌截图链接约 1 周（`test-report.mdx:116`）；截图/HTML 可能含凭据，skill 要求脱敏分享。保留期：Run history 30/90/Unlimited（Pricing，官方宣称）；`GET /results?test=` 可返回 `hiddenRunCount/retentionDays`（`result/types.ts:28-35`）；GitHub Trigger Activity 30 天；报告本身无固定过期、可从 run 重渲染；MCP 本地状态 Map 1h TTL、非终态 3h 硬过期（`MCP包:128154-128204`）。**存储位置/生命周期**未披露（实测响应头 Express、Cognito us-east-1、S3 预签名上传，`实测 A:520-549`；【推断】美东）。
- **Run Report 与 PDF**：run 完成自动 AI 分析（"Analyzing your results"）；报告含 Stat cards、Pass distribution、Test Summary、Fix prompt、Issues（failed+blocked 按 root cause 分组）、What could be better、Recommendations，**不含 timing**（`test-report.mdx:49-71`）。Detailed Test Report 由**浏览器打印生成 PDF，nothing stored on server**（`:83-116`）。
- **Insights / Project Overview**：Next step、Trends（最近 50 run：Pass rate carry-forward 每测上次 verdict、Issues caught、Fixed by agent、Regressions）、Issues to Fix（一行=一个 root cause，同 HTTP status+error signature 聚簇；排序 failed>blocked→regression→最大簇；Blocked 折叠；New/Flaky 最近 5 次；无手动 dismiss；Copy Fix Prompt/行内 Re-run）、Use Case Coverage（Covered/Planned/Gap；Gap→Generate tests、Planned→Run tests）、Activity Log（who/what/when + before→after，按 user/24h/7d/30d/all/event type 过滤）（`project-overview.mdx:10-88`）。**多环境/多项目读模型未定义**：Trends 只说 "carrying forward each test's last known verdict"（`:53`），未说明 Active/run 卡/Test List/Schedule pin 如何取舍；跨项目 Test List 聚合与 Warning 公式未形式化（`test-lists.mdx:39` 仅 "Mixed pass/fail results that need review"）；异环境 run 能否比较未说明。数据量：Trends ≤50 点；CLI result list 默认 20、上限 100（`result.ts:220-284`）。

> ⚠️ **来源差异｜Map View 形态**：`core/ui/map-view.mdx:10-40` 与 `results/test-report.mdx:19-24` 描述按状态分组的 video tiles 墙（running tile 标 LIVE；queued 在开始时加入 gallery）；2026-12-07 实测为页面路径图（`实测 B:671`）。未选边——可能版本、套餐、灰度或文档滞后；复刻建议以 List View + 视频证据为基线，把页面路径图作为可选增强（附录 D #6）。

### 5.6 判定与验证

**API 线（断言决定 verdict）**【官方文档】：Passed="Every assertion held"；Failed="At least one assertion failed"（展示 failed line + actual vs expected）；Blocked="The test couldn't run end to end"（上游步骤失败或 sign-in 失败，`TEST BLOCKED`），"Blocked is not Failed… we don't know whether your endpoint passes"（`endpoint-tests.mdx:59-69`）；integration 中上游 step M 失败使 step N 显示 `Step N TEST BLOCKED`，rerun 自动重跑 N（`integration-tests.mdx:64-68`）；Auto-Auth Failing 也会使该环境测试 blocked（`auto-auth.mdx:242-250`）。API 文档全文**未提及 AI judge 或 pass criterion 作为 verdict 依据**。

**UI 线（判定对照 pass criterion；AI judge 仅一处措辞）**【官方文档】：UI 测试有独立的 **`What counts as a pass`（Test Description/Prompt）**："The run is judged against the What counts as a pass field at the top, not the steps"（`ui-rerun.mdx:76-78`；`managing-test-cases.mdx:31`）；同时运行文档写 "decides Pass/Fail from the assertions"（`ui-test-gen.mdx:54`）；Steps 区说明 PASS 但"步骤全绿"可能由步骤外最终断言、隐藏超时、post-run validation 解释（`ui-step-by-step.mdx:78-88`）。UI Error tab 写 "the failed assertion, **or why the AI judge marked the run as not passing**"（`ui-step-by-step.mdx:57`）。**"硬断言 + AI judge 双层"是为解释上述现象提出的【推断】，仅限 Portal UI 线可能成立**；官方没有任何页面定义两层组合关系、适用条件、judge 能否否决硬断言、AI judge 模型/提示词；**inferred**：硬失败不可被 judge 覆盖，judge 只能否决或补充，与实测「步骤全绿但 run fail」一致（`实测 B:677-685`）。Blocked 的判定方（runner/上游/judge）未文档化。

**失败归因（run 之后）**：Portal 三类——app is wrong / test is wrong / something got in the way；由用户触发 `Have the Agent Look`/`Find the Cause`/`Find the Fix` 后 Agent 读 run 结果、steps、项目 notes/docs/code 逐条判断；test wrong 时修测试并说明改动，改动仍以 proposal 先 apply；"The agent never changes what a test expects just to make it pass. If it can't tell …, it asks."（`agent-plan.mdx:85,96`；`managing-test-cases.mdx:71-73`）。MCP 文档另有四类 Product Bug / Test Fragility / Environment Issue / Contract Violation（`healing-observability.mdx:59-62`）——**关系未决**（未证是底层 taxonomy 还是世代差异，附录 D #10）。失败详情分 Error（What）/Cause（Why，AI diagnosis）/Fix（What to do，AI-authored 只读）；API 另有 Trace（`ui-step-by-step.mdx:53-63`）。

**生成期验证 vs 执行期判定**：生成期验证是"代码质量关卡"（well-formed/命中端点/有真实断言/UI 可干净生成），失败标 Failed 不计入失败测试判定；执行期判定是运行真实环境后的 verdict。API 线另有提案前 try 预跑（让拟议代码已通过一次），但 `agent-api-calls` "trying is free" 与 `endpoint-tests` "验证失败标 Failed" 的边界/成本未对齐（缺口）。

**可靠性提示**：实测出现"通过的 case 无 step log"与"步骤全绿但失败"；旧调研建议把无 step log 的 Pass 视为不可验证/需复核，但官方未定义该规则（【实测】【推断】`实测 B:482,677-685`；`ui-step-by-step.mdx:97-99` 仅说明空步骤区显示 "No steps recorded for this test run."）。`result.code`/`script.py` 是单次运行记录，官方声明"可能下次运行不同"；同一测试重跑因非确定性生成、UI 变化、token 过期等可能结果不同（`api-rerun.mdx:48-68`；`实测 A:329-343`）。

### 5.7 Auto-Heal 与重跑

**产品语义（Portal）**【官方文档】：Auto-Heal 是 **Portal UI rerun 内置、无开关**；不是所有套餐包含（Starter 起，Pricing，官方宣称）。rerun 失败分两类：`UI moved, flow still correct` vs `The flow itself is broken`；plain rerun 无法区分，Auto-Heal 能让第一类恢复并标 **Passed**，第二类仍 Failed（`core/ui/auto-heal.mdx:6-23`）。适用：minor refactors、design system swaps、copy edits；不适用：真实产品 bug、**removed features**、**broken login/onboarding gate**（`auto-heal.mdx:25-37`）。**Portal 文档明确 "Auto-Heal applies only to UI tests"**：API 路由不会无故漂移，重跑失败多是真实变更或 token 过期（用 Auto-Auth）（`auto-heal.mdx:39-50`）。**⚠️ MCP 文档另称 API 契约可 healing**（`healing-observability.mdx:59-63,99-105`）——限定为源差异，见 §4.6.4、附录 D #23。

**执行真相与保存语义**：恢复后 Steps 列显示**实际执行的步骤**（而非保存脚本）；"Your saved test stays the source of truth; Auto-Heal doesn't overwrite it unless you explicitly save updates"（`auto-heal.mdx:54-57`；`ui-step-by-step.mdx:106-108`）。多步 integration UI 测试支持："steps that still work are reused, and broken ones are re-decided in context"（`auto-heal.mdx:58-60`）。恢复自身出错标 Failed 并在 Error/Cause/Fix 给出最后错误，可 Run test 重试（`auto-heal.mdx:61-63`）。

**与 CLI 0.20 的冲突（两套"heal"）**【官方代码】：CLI DOCUMENTATION 称 "The server decides whether a fresh run heals drifted generated code. When healing is on, the agent re-authors stale code and runs the new version instead of replaying a script that can only fail, and **saves the new code as the test's stored version**. Code a person wrote (a hand-edit in the portal) is never re-authored… There is no flag for this on `run`"（`DOCUMENTATION.md:618`；0.17 移除 `--no-auto-heal`，0.19 从 JSON 去掉 `autoHeal`）。这与 Portal "不覆盖保存测试"并存，**推断**为两种机制：Portal rerun 是运行期重决策、不写回；CLI 描述的是生成代码漂移时服务端 re-author 并落库。另 `Always use planned steps`（默认 off，未编辑 case 重放上次运行 recorded steps）与"重放已存脚本（`ui-rerun.mdx:12`）"构成第三个口径（`execution-settings.mdx:19`）。复刻需显式定义"计划 / 存代码 / 上次录制 trace"的真相源优先级（§3.5）。

**重跑入口与差异**：单测 `Run test`（plain replay；有未保存编辑显示 `Save & Run`）、`Run all`、Schedules（`ui-rerun.mdx:34-54`）；run 页 `Re-run all`/`Re-run failed`（结束前禁用，`test-report.mdx:47`）；Insights 行内 Re-run（`project-overview.mdx:41`）；`Edit Steps & Rerun` 替换测试定义、产生新版本；仅 standalone UI 可用，API/integration/只读视图/run in flight 不可用，pivot 之前步骤 locked 但仍执行（`ui-rerun.mdx:56-96`）；API 侧 `Run test`/`Run all`/Scheduled，改代码语义需 `Regenerate` 而非 Save & Run（`api-rerun.mdx:10-68`；`managing-test-cases.mdx:51`）。

**与"测试修改提案"的区别**：Auto-Heal 是**运行期自愈**（不改定义）；`Manage Test Cases` 的描述/步骤编辑、Agent 的 `Find a Fix` 修测试、`Edit Steps & Rerun` 都属**测试定义变更**（后者保存即新版本；Agent 的修改先以 proposal 再审）。MCP 的"修改测试"是本地 visual editor 调 `POST /mcp/tests/{testId}/actions/{stepIndex}` 保存步骤，并可选 `regenerate_following_steps` 重生成受影响步骤，再 `rerun-from-step`——属显式测试修改而非 Auto-Heal；MCP run payload 的 `autoFix:true`/`maxAttempts:3` 语义在云端，**推断**与 heal 相关但未证实（`MCP包:150409-150422`）。

### 5.8 报告、协作与工单

- **Slack**【官方文档】：每次 completed run 发一条摘要（手动/定时/GitHub/CLI，无 failures-only 过滤；所有套餐可用）；workspace 一次 OAuth 连接、项目选频道并开 `Notify on test run completion`；卡片：Header、AI-written Run summary、passed/failed/blocked/total + View full results、最多 10 条失败/阻塞标题、最多 5 张截图（失败优先）（`slack-notifications.mdx:11-21,86-102`）。跨项目测试清单 schedule 每个项目各发一条（`monitoring.mdx:123`）。
- **Jira/Linear**【官方文档】：手动单条 `Create Bug Ticket` 或自动 `File tickets for failed tests`；只支持 Jira/Linear；workspace OAuth + 项目选 Jira project/Linear team；票面含 test name、execution id、run 回链、AI probable cause、raw error（离站前脱敏 secret）、regression note，**不附截图**（`ticketing.mdx:7-76`）。自动设置：Include blocked 默认 Off、Max new tickets per run 默认 20；**两层去重**——① 每失败测试一票（重复失败评论 "failed again"）② 同 error signature 跨测试聚票（7 天窗口、每票最多 25 tests）；manual/auto 互相去重；恢复后加 recovery comment 并停止更新（不 transition/close，后续再失败开新票回链旧票）（`ticketing.mdx:78-123`）。
- **GitHub PR 评论/检查与导出**【官方文档】：GitHub App 安装权限与触发规则见 §2.2；PR trigger 结果写为 `testsprite-dev` PR 评论（原地更新）；Push trigger 写为 commit **TestSprite check**；可选 `Block PR until tests pass`；Trigger activity 保留 30 天；trigger 可 Active/Disabled，断连 trigger 不等于卸载 App；Export to GitHub 见 §5.3（`github-integration.mdx:16-24,51-77,114-192,212-231`）。CI `ci run` 同源 execution report 供 job summary、annotations、`testsprite-summary.json`、`--report junit`，退出码即 gate（`Docs/cli/integrations/ci-cd.mdx:6,202-219`；`test.ts:1242-1317`）。
- **Copy fix prompt**：三个粒度——单失败 Step-by-Step 的 `Copy fix prompt`、整 run 报告的 `Fix prompt for your coding agent`、Insights Issues to Fix 的 `Copy Fix Prompt`（`test-report.mdx:73-81`；`ui-step-by-step.mdx:65-76`；`project-overview.mdx:41`）。
- **闭环**：Insights Gap→Generate tests 触发新提案→审阅 Apply→生成/运行；`Issues to Fix` 无手动 dismiss，由结果派生（`project-overview.mdx:41,64-70`）。MCP 线报告由 IDE LLM 补全 narrative，本地静态 HTML 由模板生成（`MCP包:150815-150841,150489-150687`）。
- **⚠️ Schedule 通知口径张力**：`monitoring.mdx:16-18` 称创建 schedule 需要收件人 email（schedules notify by email），而 `:116-117` 称 `Send to` 为空则完全不发结果邮件（仅自动暂停通知发给创建者）。处理：不选边——UI 可能要求填写但允许留空/后续清空（附录 D #25）。

### 5.9 生命周期控制、计量与安全

**取消/停止/退款/恢复**：取消覆盖整条 execution；`cancelling-runs.mdx:14`："Finished results keep their verdict. When a result includes a `refund`, check its `status` for `refunded`, `not_charged`, or `failed`." `CLI/DOCUMENTATION.md:692-694`：服务端对取消结果尝试结算，`failed` 是退款失败（可重复 cancel 重试），已完成 verdict 不被替换，前端测试在终态前被取消才尝试退款。**不是"取消/失败可退款"**——失败（Failed）的已结束结果不退款。普通云 run 的 Ctrl-C/等待超时只 detach，云端继续跑且计费，用 `run wait <runId>` 续等；owned tunnel run 中断/超时则自动取消未完成 run 并关隧道（`cancelling-runs.mdx:18-36`；`environment-tunnel.ts:290-314`）。会话：`stop` 停 Agent、`discard` 停 Agent+拒绝待定卡+回滚未保存改动（`released[]`），已保存套件不动；`stopped/ended` 状态见 `stopReason`（`stopped_by_user|discarded|out_of_credits|budget_reached|retries_exhausted|refusal`，字面量定义于 `render.ts:38-45`，语义见 `types.ts:6-14`；`conversation.ts:1088-1113`）。Schedule 的"停止"是 Pause/Resume（保留 cadence/history/recipients，仍占 plan slot）或 Delete（永久删 schedule、trigger 与全部 run history）（`monitoring.mdx:154-171`）。

**超时/中断/重试安全**【官方代码】：CLI 0.19 起写请求只发一次（移除 Idempotency-Key 与 5xx/传输自动重试），结果未知时列为 `unconfirmedProjects` 并提示先查 runs 再重试；仅 `run cancel`、`tunnel delete`、`conversation stop/discard` 等声明 `replaySafe` 的写操作才重放（`CHANGELOG.md:39-47`；`CLI/src/lib/http.ts:670-1050`）。`ci run` 若回执未确认 target/env/concurrency 则取消已启动 run 并 exit 7（`test.ts:2010-2032`）。执行中取消 job **只停 CLI，云端 run 继续**（`Docs/cli/integrations/ci-cd.mdx:204`）。

**计量与配额**：credits 在探索、生成、执行时消耗（官网 blog；`agent-plan.mdx:76`）；播放证据不耗 credits，仅重跑耗；viewport 越大 credits 越多（仅 Frontend，`execution-settings.mdx:12,16`）；API 试调用免费且无 run 记录（`agent-api-calls.mdx:23`）；取消结果结算规则见上；套餐额度与功能门禁见 §3.6 套餐表（文档门禁另见 `auto-heal.mdx:18`、`auto-auth.mdx:25`、`ticketing.mdx:25`、`monitoring.mdx:13`）。**成本不透明点**：无 per-test/per-generation credit 明细与公式；`maxAttempts`/heal 的成本归属未说明；Schedule 连续 10 次零通过自动暂停、credits 不足只跳过不暂停（`monitoring.mdx:176-188`）。Terms 称订阅费不退款、不适用于 HIPAA/FISMA/GLBA（`terms.txt:76,100`）。

**安全隔离与合规**：官方声明 No Code Storage（主要适用 MCP 本地分析，但与 MCP 上传 PRD+code_summary、Portal 读 GitHub repo、CLI 上传 `--diff` 有张力）/encrypted in transit/isolated cloud sandboxes/SOC 2 compliance（`learn/faq.mdx:22-29`；`mcp/maintenance/security-compliance.mdx:7-35`；Enterprise 宣称 SOC 2 报告、单租户/数据驻留/IP allowlist/SSO SAML/SCIM/audit logs）。Privacy：数据存美国第三方数据库（subprocessor 仅写 AWS），跨境用 SCC，无具体保留天数；PostHog/Rewardful 60 天/Intercom 9 个月 cookie（`privacy.txt:73,91-107,128`，官方宣称）。Portal：secret 直存加密不进聊天/模型、Auto-Auth 服务端刷新不记完整请求体、导出代码脱敏（`agent-credentials.mdx:29-35`；`auto-auth.mdx:278-283`；`environments.mdx:131-134`）。CLI：credentials INI 0600/目录 0700/原子写；API key 不进日志；预签名 URL 仅 https/非字面私网，重定向不携带 `x-api-key` 跨 origin；snapshot 代理 SSRF allowlist 与 25MB 上限（`CLI/src/lib/credentials.ts`、`presigned-url.ts`、`download.ts`、`http.ts:1052-1109`；`MCP包:148798-148949`）。**MCP 遗留秘密落盘**：handoff 文件与 `config.json` 登录凭据之外，遗留 v1 路径经包名 `Conf` 持久化 `apiKey`（`MCP包:145967,146019-146033,150886`）；`pickKnownEnvs` 白名单防 env 注入（`MCP包:49376-49411`）。Prompt injection 边界：素材非指令（`agent-exploration.mdx:82`；`agent-api-calls.mdx:61`）。第三方审计类型/范围、密钥管理、隔离技术、完整 subprocessor 未公开（**推断/缺口**）。

**角色/共享/API key/审计**：访问控制**仅 workspace 级，无 per-project permissions**（`admin/sharing.mdx:12`）；四角色 Owner/Admin/Member/Viewer；Viewer 只读、不可建/编辑/跑测试、不能持 API key、不能对话或确认卡片；Member+ 可建项与跑测；改角色/连集成/买 credits/看 usage 为 Admin+；改 plan/所有权/删 workspace 仅 Owner（`admin/members-and-roles.mdx:14-44`；`agent-setup.mdx:144`；`admin/api-keys.mdx:14`）。API key 绑定成员、workspace 与 org（`sk-member-*` 带 `org`/`activeOrg`，personal-scope 对应个人范围），每 workspace ≤2 active、过期 0/30/90/365 天、完整 key 仅创建时显示一次、成员移除即失效、旧 `sk-user-*` 作用于 default workspace；**scopes** 如 `write:tests`/`run:tests` 缺失时 CLI 警告不能写/触发；跨 org 同 testId 歧义 409 `AMBIGUOUS_ORG`（`admin/api-keys.mdx:10-48`；`CLI/src/lib/response-schemas.ts:374-458`；`CLI/src/commands/auth.ts:349-396`；`CLI/src/lib/errors.ts:599-606`）。审计：Activity Log 记 who/what/when + before→after（24h/7d/30d/all）；pricing 把 audit logs 列为 Enterprise 专属（口径差异）；CLI/MCP 错误体带 `requestId`，MCP 日志带 `correlationId` 并**批量转发 `/mcp/common/log-batch`**（单条辅助 `/mcp/common/log`）（`project-overview.mdx:78-80`；`CLI/src/lib/errors.ts:208-225`；`MCP包:48818-48826,49018-49033,75475-75486`）。workspace 降级/暂停→paused：全员只读、不能运行、余额冻结；MCP 每工具前 `GET /api/me` 查 paused（8s fail-open），CLI 写/run 被拒 `reason:'paused'`（`admin/workspaces.mdx:75-77`；`MCP包:155874-155938`；`CLI/src/lib/billing-refusal.ts:9-205`）。

### 5.10 内部实现边界与推断汇总

| 维度 | 官方明确（文档/代码/包） | 实测线索（2026-12-07，待复核） | 推断 / 未知 |
|---|---|---|---|
| 执行拓扑与沙箱 | 云沙箱；通常/默认 Python+Playwright / requests+pytest；解析 live DOM；部分浏览器在 AWS Lambda（CLI 注释）；targetGuard；tunnel 优先 TLS | `--ipc=host --single-process`、async_api、`@@ts-step`、`VAR_` | 容器/微 VM、镜像、浏览器版本、资源限额、出口 allowlist；旧 args 与隔离声明关系 |
| 队列、调度与模型 | `maxConcurrency` 派发上限；并发 10–100；`conflicts/held/deferred/blocked`；Schedule 自动暂停；GitHub 监听部署事件；模型按套餐可选 | `pacedDispatch`、`expectedResultCount`、`closeAnnouncedAt`、`analyze{attempts,lastClaimedAt,staleReclaims}`；bundle 默认 `claude-opus-5-5` 等 | 队列技术、worker 扩缩容、优先级、per-key budget、公平性；关闭栅栏/分析租约未确认；生成与 judge 是否同模、上下文/记忆检索 |
| 判定与生成 | API 断言决定 verdict；UI 有 pass criterion 与一处 AI judge 措辞；生成：UI verified / API well-formed+right endpoint+real assertion；失败标 Failed | 步骤全绿但失败；无 step log 的 Pass；非确定性生成 | 是否双层判定、judge 模型/提示词/优先级、Blocked 判定方；生成触发点、验证器实现、重试/计费、`maxAttempts:3/autoFix:true` 语义 |
| 凭据、存储、实时与计费 | Secret 卡片加密；Auto-Auth 服务端刷新；`VAR_{key}` 解析；Run history 30/90/∞；视频 ~15min、截图 ~1 周；60/min/key；5 bindings/user；5000 IDs/请求；取消退款状态；dry-run credits | `/v3/project/{id}/env`；S3 预签名、Cognito us-east-1；`/agent/sessions/*/stream`、`/v3/execution/{id}/stream`、`latest-frames` | token 缓存/并发刷新、saved sign-in/managed inbox 存储；产物桶/生命周期、DB/OS；SSE 续传语义、限流阈值；credit 单价公式、`qualityScore/bestOf`、heal 成本；SOC 2 类型、密钥轮换、subprocessor |

**边界总结**：官方证据足以还原「执行契约」——execution 聚合、状态与取消结算、派发上限、证据产物、环境解析与凭据注入、tunnel 与 targetGuard；不足以还原「执行实现」——队列、worker、分析租约、judge、heal 算法与沙箱技术。复刻应先按公开契约建立可观测行为，再用自选实现替换黑盒，避免把旧实测字段（`pacedDispatch`、`closeAnnouncedAt`、`analyze` 租约）误当已确认协议。

**如何证伪关键推断**：对比 `codeVersion` 非空/为空时的 Steps 与 `@@ts-step`；观察 `analyze` 租约字段在 worker 被杀/超时后的变化；观察并发 run 下 `held/deferred/conflicts` 组合。

### 5.11 本章小结

1. **触发集中、执行按入口契约落到云端 execution**：Portal 卡片、CLI apply/`run`、Schedule、GitHub trigger、MCP execute 的差异在触发确认与并发上限；是否共用同一后端执行/结果存储属【推断】（§5.1）。
2. **环境、凭据与生成是运行时绑定**：`VAR_{key}` 按所选环境解析；secret 直存加密；Auto-Auth 每 run 前刷新、Failing 阻塞；UI 在 apply 后生成（触发点未文档化），API 提案前可试跑，生成失败标 Failed（§5.2–§5.3）。
3. **取证、判定与自动化分层**：步骤证据与请求响应可回放；API 按断言判定，UI 按 pass criterion + 可能存在的 AI judge（【推断】），Blocked≠Failed；Auto-Heal 是 Portal UI rerun 的运行时恢复（保存语义两口径），报告分析、Insights、Slack 与工单由结果驱动（§5.5–§5.8）。

## 6 端到端时序

**结论先行**：六条时序覆盖 UI/API 首建、CLI 与 coding agent、MCP 与 IDE agent、CI/GitHub 门禁、UI rerun 与 Auto-Heal。共同模式：入口提交意图或事件 → 控制平面出提案或触发 execution → 云端生成/执行/取证/判定 → 结果回流；差异在确认闸门由谁承担、Agent 循环由谁运行。

> 约定：图中标注【推断】的箭头/步骤表示由多条证据推导、无直接抓包或官方调用链证实；未标注的为官方文档或官方客户端/包代码可核验的行为。所有图以"产品级编排"为准，云端内部调用（Agent↔executor、healer 等）一律视为推断。

### 6.1 新 UI 项目：从会话到报告与通知

```mermaid
sequenceDiagram
    autonumber
    participant U as User
    participant P as Portal
    participant A as ProjectAgent
    participant B as CloudBrowser
    participant X as Executor
    participant R as Report
    participant I as Integrations

    U->>P: New Project + 描述/URL/文档
    P->>A: create session + message
    A->>U: AskUserQuestion（URL / production / login / materials）
    U-->>A: 回答
    A->>B: explore（1 browser, ~15 min）
    B-->>A: live view, pages, repo/API context
    A->>A: write Exploration Notes（What counts as correct）
    A->>P: card N changes to the Test Plan
    Note over P: 未 Apply 不变；一次只等一张卡
    U->>P: Review / edit → Apply and Run N Tests
    alt Apply and Run N Tests
        P->>A: confirm plan card
        A->>X: save plan and start run（推断）
    else Apply Only
        P->>A: save plan；card Ready to run N tests
        U->>P: Run（可改环境）
        P->>X: create execution / runId
    end
    X->>X: UI generation after apply（Python+Playwright 并行生成并验证；精确触发点【推断】）
    X->>B: per-test browser: login → steps → live DOM selectors
    B-->>X: per-step screenshots, HTML snapshots, video, live frames
    X->>X: assertions + pass criterion；judge 细节【推断】
    X->>R: results；run 结束自动 AI 分析
    R-->>P: Map/List View, Run Report, Fix prompt
    X-->>I: Slack 摘要 / Jira·Linear 工单（如启用）
    U->>P: Have the Agent Look / Find the Cause
    P->>A: inject testsprite.portal_message（kind=triage_run）
    A->>U: app wrong / test wrong / something got in the way
    Note over A,U: test wrong 的修改先以 proposal 出现，再 Apply
```

**关键证据/说明**：
- 【官方文档】阶段非固定 pipeline：`concepts/testing-lifecycle.mdx:6-37`；会话从 notes 起步、单卡等待、卡片清单：`overview.mdx:78-102`；计划未 Apply 不改项目、Apply and Run 直接启动、Ready to run 仅在 Apply Only 后出现：`agent-plan.mdx:14,33,76-85`；**UI 旅程 Proposed → apply → Test Generation → Run**：`core/ui/ui-testing.mdx:31-39`；`ui-test-gen.mdx:39-54`；探索一浏览器约 15 分钟：`agent-exploration.mdx:43`。
- 【实测】Agent 不自动看结果（`agent-plan.mdx:85`）；`ts_run` 只回 executionId、按钮注入 `triage_run`：`实测 B:395-396`；run 结束自动 AI 分析：`test-report.mdx:51`。
- **【推断】边**：Apply 后"保存并触发 run/生成"的内部编排（生成触发点未文档化）、`X->>R`/`X-->>I` 的触发者、`P->>X` 创建 execution 的接口；实测仅见 confirm 与 `/v3/execution` 痕迹（`实测 A:136,355`）。

### 6.2 新 API 项目：从凭证到归因

```mermaid
sequenceDiagram
    autonumber
    participant U as User
    participant A as ProjectAgent
    participant P as Portal
    participant X as Executor
    participant AA as AutoAuth
    participant API as TargetAPI

    U->>A: 说明认证或附 API docs
    A->>P: 起草 environment（不含 secret）
    P-->>U: card Save N changes to environments
    U->>P: Save → 每个 secret 的命名卡片
    U->>P: 输入 secret（直存加密，不进聊天）
    P->>AA: Login/Refresh/Cognito 保存时试 sign-in
    AA-->>A: 仅返回成功与否
    A->>X: short script，经测试执行器发真实请求（try）
    X->>API: real request（不进 run，不耗运行 credits）
    API-->>X: status, body, schema
    X-->>A: 结果（401/403 时重新要 secret）
    A->>U: proposal：endpoint tests + integration chains，代码已跑通一次
    Note over A: 门禁：N changes to the Test Plan，Apply 后落库
    U->>P: Apply and Run N Tests
    P->>AA: 每 run 前刷新 token；Failing 则该环境测试 Blocked
    AA-->>X: 注入 Bearer/Custom Header/Cookie
    X->>API: 每测一次 HTTP（requests+pytest）；链按步传值
    API-->>X: request/response/headers/body/status/latency
    X->>X: 断言 status 与 shape → Passed / Failed / Blocked
    X-->>P: List View + Stdout/Trace/Error/Cause/Fix
    U->>A: Find the Cause/Fix，或改 description 后 Regenerate
    A-->>U: 归因 + proposal
```

**关键证据/说明**：
- 【官方文档】凭证与 secret 卡：`core/api/agent-credentials.mdx:10-49`；API Calls 经测试执行器、同出口/同凭据、try 不落 run 不耗 credits：`core/api/agent-api-calls.mdx:12-39`；每测一次 HTTP、结果语义、Stdout/Trace：`core/api/endpoint-tests.mdx:10-69`；多步链：`core/api/integration-tests.mdx:10-69`；Auto-Auth：`core/api/auto-auth.mdx:14-56,207-250,278-283`。
- 矛盾点：`setup/project-sources.mdx:52` 仍称 backend endpoints 只来自上传 API doc，与 `agent-api-calls.mdx:14` 冲突（§4.4.1；附录 D #1）。
- **【推断】边**：Agent 的 try 走测试执行器的内部调用；token 刷新发生在 run 启动前还是每个测试前（文档写 "before every test run"）；判定中 AI judge 与硬断言的优先级（API 线官方按断言判定，见 §5.6）。

### 6.3 CLI 与 coding agent 验证循环

```mermaid
sequenceDiagram
    autonumber
    participant C as CodingAgent
    participant CLI as TestSpriteCLI
    participant A as ProjectAgent
    participant X as CloudExecution
    participant D as DevApp

    C->>CLI: testsprite plan "期望行为" --diff --file spec --steps
    CLI->>A: POST conversations（diff/files/brief，caller=agent）
    A-->>CLI: long-poll afterSeq → proposal（added/changed/removed）
    CLI-->>C: 展示提案 exit 0；可 reject 附理由
    C->>CLI: testsprite apply [--only|--exclude] 或 reject
    CLI->>A: POST conversations/{cid}/apply
    A-->>CLI: ApplyResult{saved, tests, run?}
    opt run 卡由 apply 启动
        CLI->>X: waitForRun（POST /projects/{id}/runs 或服务端已建）
        X-->>CLI: results until run.status=finished
        CLI->>A: "The run runId has finished. Go through its results."
        A-->>CLI: 判读与建议
    end
    alt 已有覆盖，直接执行
        CLI->>X: POST /projects/{id}/runs（testIds + env；loopback 自动 tunnel）
    end
    X->>D: cloud browser or HTTP via tunnel/public
    D-->>X: response
    X-->>CLI: runId + resultIds；每 3s 轮询 GET /results?run=
    CLI-->>C: exit 0 passed / 1 failed.blocked.cancelled / 7 timeout
    C->>CLI: testsprite result get RESULT_ID --out .testsprite/results/ID
    CLI-->>C: result.json / script.py / video / steps png+html
    C->>D: 读 cause/fix/failedStep，修产品代码
    C->>CLI: testsprite run TEST_ID --env staging --wait
    Note over C,CLI: 测试错则走 plan → review → apply，不直接改测试
```

**关键证据/说明**：
- 【官方文档】Agent Loop 与分工：`Docs/cli/concepts/the-agent-loop.mdx:6-34`、`CLI/README.md:138-167`；skills 协议（不直接改测试、失败证据 `--out`、仅修一次测试）：`CLI/skills/testsprite-verify.skill.md:52-72,122-206,324-386`。
- 【官方代码】长轮询 `afterSeq/waitSeconds<=25`、`apply` 返回结构、run 卡自动 `handOverRun`、3s 轮询、`result get --out` 布局：`conversation/api.ts:130-136`；`conversation.ts:863-872,1030-1036`；`run-wait.ts:1-12`；`result/evidence.ts:1-18`。
- **【推断】边**：`apply` 返回 `run` 时服务端是否直接建 execution；coding agent 依据 skill 文本自行决策"查覆盖→plan"的循环为协议约定而非 CLI 强制。

### 6.4 MCP 与 IDE coding agent 循环

```mermaid
sequenceDiagram
    autonumber
    participant IDE as IDEAgent
    participant M as MCPServer
    participant U as User
    participant X as CloudBackend
    participant App as LocalApp

    IDE->>M: testsprite_bootstrap（type/projectPath/testScope/localPort）
    M-->>U: open local /init，轮询等 status=commited（无超时）
    U->>M: 提交类型、端口、scope、登录/后端 auth、PRD（POST /api/commit）
    M-->>IDE: next_action + YAML v2 schema → 写 tmp/code_summary.yaml
    IDE->>IDE: 本地读仓库，按 schema 生成 code_summary.yaml（不上传源码）
    IDE->>M: testsprite_generate_standardized_prd
    M->>X: POST /mcp/common/generate-prd（files + codeSummary + testType）
    X-->>M: standard_prd.json + next_action
    IDE->>M: generate_frontend_test_plan / backend_test_plan
    M->>X: POST /mcp/frontend-test/generate-plan 或 /mcp/backend-test/plan
    X-->>M: 计划 JSON（testsprite_*_test_plan.json）
    IDE->>M: testsprite_generate_code_and_execute
    alt console 模式（默认）
        M-->>IDE: executionArgs + secret handoff；Run in Terminal + llm.generate
        IDE->>M: 终端执行 generateCodeAndExecute 子命令
    else EXECUTION_TYPE=tool
        M->>M: 在 tools/call 内同步执行完整流程
    end
    M->>M: 端口探测 + 建 tunnel（v1/v2）
    M->>X: POST /mcp/frontend-test/run 或 backend-test/run（maxAttempts:3, autoFix:true, projectKey）
    X->>App: browser/HTTP via tunnel 到 localEndpoint
    App-->>X: page/API response
    X-->>M: testIds + testLinks
    M->>X: 每 3s GET /mcp/project/test/:testId（≤20 min）
    X-->>M: testStatus, code, steps, testError, portalUrl
    M-->>U: 本地 dashboard（SSE）；写 test_results.json、TCxxx.py、raw_report.md
    IDE->>M: testsprite_open_test_result_dashboard
    M->>X: POST /mcp/tests/:testId/actions/:stepIndex 或 rerun-from-step
    X-->>M: 新 testId；每 4s 轮询；更新结果与本地 SSE
```

**关键证据/说明**：
- 【官方包】8 工具、bootstrap 阻塞、code_summary 只给 schema、PRD/plan/run 端点与 payload、3s 轮询/20min、console/tool 两模式、tunnel v2 与 targetGuard、dashboard 与 `rerun-from-step`：`MCP包:156060-156110,150202-150315,80888-81059,75146-75179,150409-150422,75201-75365,150740-151283,75397-75416`。
- 【官方文档】工具链与参数：`Docs/mcp/core/tools.mdx:10-267`；文档与包不一致（文件名、dashboard 必填 `projectPath`、代码一律 `.py`）见 §7.1、附录 D #5。
- **【推断】边**：tunnel 版本选择（`GET /api/tunnel/v2/version`，默认 auto）；重新调用 `execute` 与 dashboard 修改的先后策略依赖 IDE LLM；云端按 `projectKey` 复用项目的内部存储未在包内证实（注释表明后端复用同一 project，`MCP包:151014-151017`）。

### 6.5 CI 与 GitHub PR 流水线

```mermaid
sequenceDiagram
    autonumber
    participant Dev as Developer
    participant GH as GitHub
    participant TS as TestSpritePortal
    participant CI as GitHubActions
    participant CLI as TestSpriteCLI
    participant X as CloudExecution
    participant App as PreviewApp
    participant Collab as SlackOrTracker

    Dev->>GH: push branch / open PR；CI 产生 deployment 或 preview URL
    alt GitHub App trigger（PR 或 Push）
        GH-->>TS: 部署/CI 就绪信号（check/workflow 完成或 deploy bot 评论）
        TS->>TS: 匹配 trigger；PR 按 Target URL pattern 解析（pr/branch-slug/sha）；Push 取所选 Environment URL
        TS->>X: create run
    else GitHub Actions（ci init github + ci run；MCP 文档另有 TestSprite/run-action@v1）
        GH->>CI: pull_request / deployment_status
        CI->>CLI: testsprite ci run --project --env X --target-url PREVIEW --fail-on-skipped
        CLI->>X: POST /projects/{id}/runs（admission=all, github-pr-N 临时环境, githubTrigger）
    end
    X->>App: 云沙箱执行测试并取证（预览 origin 须兼容原环境 sign-in，否则 exit 6）
    App-->>X: 页面/API 响应
    X-->>TS: execution 完成与结果
    alt App 触发路径
        TS-->>GH: PR 评论（testsprite-dev 原地更新）或 commit check；可选 Block PR
    else Actions 触发路径
        CLI-->>GH: exit code → check；job summary、summary.json、JUnit
    end
    GH-->>Dev: merge gate / PR 状态
    X-->>Collab: Slack 每项目一条；失败且启用时 Jira/Linear 建票（两层去重）
    Note over X,Collab: 推断：通知/建票由 run 完成事件异步驱动；Actions 与 App 是否共享去重未证
```

**关键证据/说明**：
- 【官方文档】GitHub App 监听部署信号、PR/Push 差异、URL 占位符、Detect Events/Send Test Event/Include draft/Block PR、权限、activity 30 天：`github-integration.mdx:16-24,25-49,51-77,79-192`；CI 形态、`github-pr-<N>`、退出码 gate、summary/JUnit：`ci-cd.mdx:6-219`；origin 不匹配 exit 6：`common-issues.mdx:34`；`TestSprite/run-action@v1`：`mcp/integrations/github-integration.mdx:433-441`。
- 【官方代码】`ci run` 的 `admission:'all'`/`githubTrigger`/回执未确认取消并 exit 7/execution report：`CLI/src/commands/ci.ts:875-890,942-971,1043`；`runs.types.ts:366-418`；CoderCup 以 Bearer + `Idempotency-Key` 调旧路由：`codercup_testsprite_client.ts:88-170`。
- 【官方文档】Slack 覆盖手动/定时/GitHub/CLI 每次 completed run：`slack-notifications.mdx:11,86-98`；工单去重 7 天/25 tests、20 new/run、恢复评论：`ticketing.mdx:78-123`。
- **【推断】边**：App 与 Actions 两条路径是否共用同一 trigger→execution 编排与 ticket 去重状态；`TS-->>GH` 由 webhook 回调还是轮询驱动。

### 6.6 UI rerun 与 Auto-Heal

```mermaid
sequenceDiagram
    autonumber
    participant U as User
    participant P as Portal
    participant X as ExecutionService
    participant B as CloudBrowser
    participant H as AutoHeal
    participant A as ProjectAgent

    U->>P: Run test / Re-run failed / Run all
    P->>X: 新建 result（复用保存定义或上次 recorded steps）
    X->>B: 新浏览器会话、重新登录；locked steps 仍执行
    B-->>X: 某步失败（选择器/文案/结构变化或真实缺陷）
    X->>H: 触发 UI rerun 内置自愈（无开关，需套餐）
    alt UI 漂移但流程仍正确
        H->>B: 复用有效步骤；坏步骤按 live DOM 在上下文重决策
        B-->>H: 恢复执行并满足断言
        H-->>X: Passed；Steps 记录实际执行步骤
    else 真实 bug、功能被移除或登录门损坏
        H-->>X: 仍 Failed + Error/Cause/Fix
    end
    X-->>P: 结果、Steps、视频与快照
    Note over P: Portal：保存测试仍是真相源，不写回除非显式保存
    U->>P: 测试过时则 Edit Steps and Rerun 产生新版本
    U->>A: 或 Find the Cause / Find the Fix，修改走 proposal
    Note over X,H: 推断：healer 实现、重试阈值与成本未公开；CLI 文档另称 re-author 落库
```

**关键证据/说明**：
- 【官方文档】rerun 失败两类、内置无开关、套餐限制、可吸收/不可处理类型、多步 integration 复用、恢复出错仍 Failed、不覆盖保存测试、Steps 显示实际执行：`core/ui/auto-heal.mdx:6-63`；`ui-step-by-step.mdx:106-108`；plain rerun vs Edit Steps & Rerun：`ui-rerun.mdx:56-96`；`execution-settings.mdx:19`。
- 【官方代码】CLI 文档称服务端决定 heal、re-authors stale code 并保存为 stored version、人工手改永不重写：`CLI/DOCUMENTATION.md:618`；0.17 移除 `--no-auto-heal`、0.19 移除 `autoHeal`：`CLI/CHANGELOG.md:43-45,131`。
- 【实测】实际步骤与保存脚本不一致、步骤全绿但失败：`实测 B:671-703,741-774`；`实测 A:363-399`。
- **【推断】边**：`X->>H` 触发方式、`H->>B` 重决策序列、重试/计费；Portal 与 CLI 两种 heal 是否同机制。**Portal API 线无 Auto-Heal**；MCP 文档 API contract healing 未证实（附录 D #23）。

## 7 接口与契约

> 证据标注：【官方文档】= `Docs/` / docs.testsprite.com；【官方代码】= `CLI/`（0.20.0）；【官方包】= `MCP包/`（0.0.48）；【实测】= 2026-12-07；【推断】= 无直接证据。本章只列可核验契约，不重复 §4/§5 叙述。

**结论先行**：可核验对外契约三套：MCP 的 8 工具与本地 HTTP 服务（官方包）、CLI 的 `/api/cli/v1` facade（官方源码 + valibot 校验）、Portal 内部 `/agent/*` 与 `/v3/*`（仅实测，非公开契约）。三者 ID/状态/结果字段高度同构但枚举与命名不完全一致；复刻应以 CLI/MCP 公开契约为骨架，把 Portal 观测面当作语义旁证。

### 7.1 MCP 工具契约

MCP server 为 stdio 单进程（`@modelcontextprotocol/sdk`），无 prompts/resources/instructions/annotations；`ListTools` 返回 8 个 `{name,description,inputSchema}`（【官方包】`MCP包:156044-156109`；`MCP包/package/package.json:33,84-86`：license BUSL-1.1、`engines.node >=22`）。输出统一 `content:[{type:"text",text}]`，失败 `isError:true`，无 `structuredContent`（`MCP包:156171-156200`）。

| 工具 | 关键输入（必填/默认） | 输出与副作用 | 确认 / 依赖 | 内部调用 | 证据 |
|---|---|---|---|---|---|
| `testsprite_bootstrap` | `type` enum、`projectPath`、`testScope`(codebase\|diff) 必填；`localPort` 默认 5173；`pathname?` | 写 `testsprite_tests/tmp/config.json`(init)、`.gitignore`；起 `127.0.0.1` Express；打开 `/init?…&token`；返回 `next_action[]`；描述要求已有 config 时绝不调用 | 用户 `POST /api/commit`（multipart PRD+字段）后变 `commited`；`waitConfigCommited` 3s 轮询、**无超时** | 本地 SPA→`GET /api/config`→`POST /api/commit`；提交后端口探测 + dev/prod 提示 | 【官方文档】`Docs/mcp/core/tools.mdx:10-42`；【官方包】`MCP包:150202-150316,49760-49771,156064-156067` |
| `testsprite_generate_code_summary` | `projectRootPath` 必填 | 读 config；diff 模式 simple-git 算改动行范围；无 diff 降级 codebase；**不调 LLM、不落盘**，只返回 YAML v2 schema `next_action` | 依赖 config | `git diff --relative --unified=0`（unstaged+cached） | `Docs/mcp/core/tools.mdx:44-70`；`MCP包:80814-81059,156069-156072` |
| `testsprite_generate_standardized_prd` | `projectPath` 必填（`.strict()`） | 读 `tmp/prd_files/`；等 `tmp/code_summary.yaml`（6×5s=30s）；写 `standard_prd.json`（附 `code_summary`）；返回调 plan 的 `next_action` | 依赖 prd_files + code_summary | `POST /mcp/common/generate-prd` multipart `files[],codeSummary,testType` | `Docs/mcp/core/tools.mdx:72-97`；`MCP包:75146-75166,151289-151347` |
| `testsprite_generate_frontend_test_plan` | `projectPath` 必填；`needLogin` 默认 true（**读后丢弃**） | 缺 PRD 返回拼错工具名；写 `testsprite_frontend_test_plan.json`；返回 execute `next_action` | 依赖 `standard_prd.json` | `POST /mcp/frontend-test/generate-plan {standard_prd,target_scope}` | `Docs/mcp/core/tools.mdx:99-127`；`MCP包:75586-75646` |
| `testsprite_generate_backend_test_plan` | `projectPath` 必填（`.strict()`） | 要求 `config.type==="backend"`；写 `testsprite_backend_test_plan.json` | 同上；scope=diff 时截断 code_summary ≤50,000 字符作 `modifiedCodes` | `POST /mcp/backend-test/plan {prdContent,targetScope,modifiedCodes?}` | `Docs/mcp/core/tools.mdx:129-156`；`MCP包:75418-75421,150318-150407` |
| `testsprite_generate_code_and_execute` | `projectName`,`projectPath` 必填；`testIds` 默认 `[]`；`additionalInstruction` 默认 `""`；`serverMode` production\|development 默认 development | console：写 `config.executionArgs`、secret handoff、清旧报告；tool：同步返回 `{status,projectId,totalTests,report,testResults[]}`；写 `tmp/test_results.json`、`TCxxx_*.py`、`raw_report.md`、`testsprite-mcp-test-report.md/.html` | 依赖 plan+PRD+config；`execution.lock`；前端非 prod >15 / prod >30 截断；**console 模式保活 1h 仅限 frontend** | tunnel→probe→`POST /mcp/{frontend\|backend}-test/run`（`maxAttempts:3,autoFix:true,proxy,projectKey`）→3s 轮询 `GET /mcp/project/test/:testId`（≤20min） | `Docs/mcp/core/tools.mdx:158-193`；`MCP包:150409-151287,151237-151246,156089-156092` |
| `testsprite_open_test_result_dashboard` | `projectPath` **必填**（文档写 None）；`modificationContext?` | 校验 config+`tmp/test_results.json`；打开 `/modification?...`；md 监听生成 HTML；返回 `{message,next_action}` | 依赖 config+test_results | 本地 HTTP 路由代理编辑/重跑到 `/mcp/tests/*` | `Docs/mcp/core/tools.mdx:195-216`；`MCP包:151349-151469` |
| `testsprite_check_account_info` | `{}`（`additionalProperties:false`） | 无 key→`{status:"No API Key"}`；成功→`firstName,lastName,emailAddress,subPlan,credits` +（新版后端）`workspace`（组织名）；paused 追加 `paused,message,instructions`；异常/暂停→`status,maskedApiKey,message`；**无 `user`/`orgId`** | 不依赖 config；**不触发 workspace gate** | `GET /api/me`（**默认 10 分钟请求超时**；8s 仅用于其它工具的 workspace gate） | `Docs/mcp/core/tools.mdx:218-242`；`MCP包:151486-151524,74797,75049-75052,155895` |

**`code_summary.yaml` v2 本地契约**（`MCP包:80893-81059`）：`version: "2"` 必须；`type: frontend|backend`。Frontend：`tech_stack[]`、`routes[{path,file,auth_required,description}]`、`features[{name,description,files[],entry_route,user_interactions[],api_calls[],auth_required}]`、`known_limitations[]`；Backend：`features[{name,description,files[],endpoints[{method,path,description,auth_required,request_schema,response_schema}],depends_on[]}]`、`known_limitations[]`。规则：codebase 模式列全部 route/feature；diff 模式 "Every feature you extract must match a specific line in the diff"；"Do NOT call external tools"；要求直接输出 YAML、不加 code fence。MCP 侧只把 YAML `YAML.parse` 后转发（无本地 schema 校验）；无 diff 自动降级 codebase。

**调用链**（`Docs/mcp/core/tools.mdx:245-267`）：`bootstrap → PRD → generate_code_summary → generate_standardized_prd → (frontend|backend) test plan → generate_code_and_execute → Results & Analysis → Modify Tests → IDE Fixes → Rerun`。顺序非 MCP 强制，由 `next_action`（`string | {type:"tool_use"|"tool"|"llm.generate", tool, input?, context?}`，`MCP包:47462-47472`）引导 IDE LLM；存在工具名拼写错误（`mcp_testsprite_*`、`testsprite_generate_standard_prd`，`MCP包:150308-150313,75603-75613`）。

**两种执行模式**：`EXECUTION_TYPE=console`（默认）返回 `{type:"tool",tool:"Run in Terminal",command:"cd '<projectPath>' && node '<dist/index.js>' generateCodeAndExecute"}` + `llm.generate`；秘密（`API_KEY/TUNNEL_PROXY/TSEMCP_*`）写 `~/.testsprite/mcp/session-<hash>.json`（0600，`O_EXCL|O_NOFOLLOW`）；`EXECUTION_TYPE=tool` 同步返回结构化结果（`MCP包:150740-150850`）。**遗留 v1 路径另经 `Conf` 持久化 API_KEY**（§4.7.1、§5.9）。测试代码一律写 `.py`（`MCP包:151187-151194`）。

**错误与限制**：每工具先 workspace gate（除 account/dashboard）：`GET /api/me` **8s 超时**，paused 抛 `WORKSPACE_PAUSED`（含 `billing_url`、`stop_all_tools` 等），网络/超时 fail-open（`MCP包:155874-155938`）。401→`AUTH_FAILED`；403 paused→WorkspacePausedError；400 `MCP_TEST_NOT_FOUND`→BAD_REQUEST（`MCP包:75061-75113`）。其它：默认 HTTP 超时 10min；轮询 3s/总 20min（rerun 4s）；bootstrap 无超时；前端 15/30 按 High→Medium→Low 排序；code_summary 等 30s；后端不截断；日志批量转 `/mcp/common/log-batch`。

> ⚠️ **来源差异｜MCP 文档与 0.0.48 包**：文档仍写 `code_summary.json`、`frontend_test_plan.json`/`backend_test_plan.json`、`report_prompt.json`、`TestSprite_MCP_Test_Report.md`，dashboard "Parameters: None"；包实际用 `tmp/code_summary.yaml`、`testsprite_frontend_test_plan.json`、`testsprite_backend_test_plan.json`、`tmp/raw_report.md`、`testsprite-mcp-test-report.md/.html`，dashboard 必填 `projectPath`，并新增 `serverMode`、`projectKey`、tunnel v2、本地 session token、workspace gate。**以 0.0.48 包为准**（附录 D #5）。

### 7.2 CLI 契约

CLI 为 `testsprite` 二进制（`@testsprite/testsprite-cli@0.20.0`，`package.json:3`；Node `^20.19||^22.13||>=24`，`:30-32`；Apache-2.0，`:59`）。**所有 REST 走 `https://api.testsprite.com/api/cli/v1` facade**（`CLI/src/lib/facade.ts:5-11`），认证头 `x-api-key`（非 Bearer），每请求带 `x-request-id: cli_<uuid>`、`accept: application/json`、`user-agent: testsprite-cli/<ver>`（`http.ts:1111-1129`）。`TESTSPRITE_API_URL`、隐藏 `--endpoint-url` 可覆写。**不使用 SSE**：会话长轮询 `GET .../conversations/{id}?afterSeq=&waitSeconds=≤25`，run 3s 轮询 `GET /results?run=`（`conversation/api.ts:10-11,130-136`；`run-wait.ts:1-4,73`）。注意：`Docs/cli/**` 基线是 0.17/0.18（`command-reference.mdx:3`），0.19–0.20 破坏性变更未回写；以下以源码/CHANGELOG 为准。

> ⚠️ **来源差异｜CLI 文档基线 vs 0.20 源码**：`Docs/cli/` 仍文档化全局 `--dry-run` 与 `--idempotency-key`（`command-reference.mdx:16,112`；`exit-codes.mdx:80`）、`run --local <port>`（官网 FAQ 亦保留）；0.19/0.20 已移除全局 `--dry-run`、`--idempotency-key`、`--skip-preflight`、`--no-cancel-on-interrupt`、`--local`、`run --target-url`（`CLI/CHANGELOG.md:33-92`）。**以 0.20 源码/CHANGELOG 为准**（附录 D #4）。

#### 7.2.1 命令面（0.20 源码 `CLI/src/index.ts:98-133`）

全局参数：`--output text|json`、`--profile`、`--verbose`、`--debug`、`--request-timeout` 1–600s 默认 120s；`--dry-run` 仅 `run`/`ci run`/`project delete`/`testlist delete`/`project env delete` 五个命令支持（`CHANGELOG.md:35-38`；`preview.ts:10-17`）。

| 命令 | 关键参数 | 输出 / 退出码 |
|---|---|---|
| `setup` / `auth status\|remove` / `doctor` / `usage` | `setup --api-key\|--from-env\|--agent\|--no-agent\|--force\|-y`；`auth remove --confirm`；`usage`（别名 `credits`） | JSON summary；非交互无 key→5，`/me` 校验失败→3；doctor failed→1；`auth remove` 不撤销服务端 key |
| `project list\|get\|create\|update\|delete` | `list --sort --order --page-size/--starting-token/--max-items`；`create --type --name [--instruction]`；`update --name/--instruction`；`delete --confirm [--dry-run]` | `CliProject`；delete 需 `--confirm`；失败→4/5；delete-impact 另供 `--dry-run` |
| `project env list\|get\|create\|update\|delete\|set-default` | `--project`（0.19 起非位置参数）；`--name --url`（loopback 仅前端）；`--sign-in public\|account\|otp\|manual`；`--var K=V`（≤50 键/4096B/32KiB；保留键含 `url,username,password,authType,credential,memory_hints,rerun_context` 等）；`--auth none\|bearer\|basic\|apikey`；`--credential-file --header-file --auto-auth-file --password-file --session-ttl --otp-channel` | `CliProjectEnvironment{… api{…secret 为 null}}`；delete 需 `--confirm`（默认环境不可删）；`--auto-auth-file` 与 `--auth/--credential` 互斥→5 |
| `plan / reply / status / apply / reject / stop / discard` | `plan "<text>" [--project] [--file（≤10×50MB）] [--diff [base]] [--steps] [--model <id>] [--timeout N] [--no-wait]`；`apply [--card] [--only refs] [--exclude refs] [--answer n=choice] [--secret-stdin] [--env] [--no-wait]`；`reject "<reason>"`；`status [--list …] [--conversation <id>] [--wait] [--steps]` | 会话/`ApplyResult{applied,ok,saved[],failed[],tests[],run?,message?}`；0 proposed/replied；agent stopped→1；超时→7；无等待卡/卡未见过→6；apply 失败→1；答案不全→5 |
| `run [test-id...] \| --project <id> \| --testlist <listId>` | `--env <name>`、`--wait/--no-wait`、`--timeout`（1–3600；默认 600，tunnel 项目 1200）、`--max-concurrency`（项目 1–100 默认 50；tunnel 1–15 默认 5；list 1–50 默认 10/tunnel 1–10 默认 5）、`--filter <substr>`（仅 `--project`，空值拒）、`--tunnel-client <id>`、`--skip-dependencies`（仅后端）、`--allow-empty`、`--dry-run`、`--report junit...`、`--gh-output`、`--summary-file`。**无 `--preview-name` flag**（`previewName` 仅 `ci run` 在 PR 上下文内部生成并写入请求体，`ci.ts:960,1044`） | launch `{runs[],results[],summary?,partial?,unconfirmedProjects,notRunProjects,held,joinedRuns,skipped}`；`--dry-run` 输出 `RunPreview{dryRun:true,projects[],notFound?,skipped?,credits}`（§7.2.3）。退出：0 传入；1 failed/blocked/cancelled；5 零分发/`--filter` 空；**6 全冲突/前置条件（含 stale card、tunnel-required、tunnel-offline、tunnel-otp-auth-unsupported）**；7 超时/未确认回显；11 限速；12 credits；13 paused/feature；10 UNAVAILABLE；3 auth；14 too-old |
| `run wait <runId...>` / `run cancel <runId...>` | wait：`--timeout` 默认 600；cancel 无参数 | wait 同 launch，404→4，deadline→7。cancel：`{runs[],cancelled[],alreadyCancelled[],alreadyFinished[],notFound[],errors[]}`；`refund{status,amount?}`；部分失败优先级 **3（auth）>14（CLIENT_TOO_OLD）>4（NOT_FOUND）>首个失败错误自身退出码>1（仅本地汇总错误）**（`test.ts:928-936,1025-1031`）；`replaySafe` |
| `test list` / `test get <id>` | `list --project --type --page-size/--starting-token`；**`get <test-id>` 无 `--project`**（`test.ts:2398-2452`） | `CliTest{id,projectId,slug,title,description,type,isIntegration,category,priority,version{hash,label},stepCount,steps?,stepTimeoutMs,produces,consumes,createdAt,updatedAt}`；0/4 |
| `result list` / `result get <resultId>` | list：`--run <id>` 或 `--test <id>` 二选一、`--status`（大小写无关，需显式含 cancelled）、`--env`、`--limit` 1–100 默认 20；get：`--out <dir>`、`--failed-only` | list `{run?,results:ResultLine[],hiddenRunCount?,retentionDays?}`；get `ResultDetail{…error,cause,fix,blockedReason,trace?,apiOutput?,code?,videoUrl,failedStep,steps[],signIn}`；`--out` 并发 4、临时目录原子替换；下载不完整→10；预签名 URL 仅 https 非字面私网 |
| `testlist list\|get\|create\|update\|delete\|add\|remove` | create `--name [--project-env projectId:envName]`；**`add <list-id> <test-id...>` / `remove <list-id> <test-id...>`（位置参数，无 `--test-id`）**；delete `--confirm [--dry-run]` | `CliTestListDetail{cases[],stats,lastRunId,lastRunCreated,projectEnvironments[]}`；delete 级联删 schedules |
| `schedule list\|get\|create\|update\|delete` | `create --target-type project\|testList --target-id --cron "m h dom mon dow" [--timezone IANA 默认 UTC] [--env] [--start/--end ISO] [--send-to]`；`update --pause/--resume`；`delete --confirm` | `CliSchedule{…environmentMode:inherit\|pinned\|null,cron,timezone,startAt,endAt,sendTo,autoPausedAt,lastRunId}`；创建即 enabled；需回显 `environmentMode` 否则回滚/UNSUPPORTED(7)；无权益→13 |
| `tunnel start\|list\|status\|stop` | `start [--ttl 60–28800]`（默认 2h）；`stop [id]` / `--all --confirm`；`status <uuid>` | `{clientId,secret,controlUrl,tunnelAddr,tunnelTlsAddr?,expiresAt}`（secret 仅 mint 一次）；start 凭证被撤销→10、绑定满→11；每用户 5 live bindings |
| `ci init github` / `ci run` | `init --project --env [--path] [--set-secret] [--force]`；`run --project --env --target-url <url>` 或 `--target-url-template`+`--wait-for-status <name> --status-timeout 900`；`--timeout 600`、`--fail-on-skipped`、`--allow-empty`、`--summary-file`、`--report junit --report-file`、`--gh-output`、`--execution-report-timeout 60`、`--dry-run` | `CiSummary`；GITHUB_OUTPUT；JUnit；必须 `--wait`；1 任一失败/blocked/cancelled 或 skipped+fail-on-skipped；5 预处理拒绝/零分发；draft/无预览跳过→0；7 超时/未确认；4 not_found；信号 129/130/143 |
| `skills install\|list\|status` | `install [--target] [--skill] [--dir] [--force]`；旧 `agent` 隐藏别名 | 状态 `ok/absent/stale/modified/unmarked/corrupt`；异常→1；离线可用 |

补充：目标解析顺序 `--project`>`TESTSPRITE_PROJECT_ID`>`.testsprite/agent.json`（`run --project` 仅 flag/env，`ci run` 不读记忆；`context.ts:68-139`）；`--conversation`>该 project 上次会话（`context.ts:162-183`）。`plan --model <id>` 未文档化（`conversation.ts:554-557`）；`--diff` 默认 base 为 `merge-base HEAD origin/HEAD`→`origin/main`→`origin/master`→`HEAD`，排除/脱敏疑似凭据，patch≤5MB（`change.ts:39-151`）。

#### 7.2.2 Skills 协议（`CLI/skills/*.skill.md`）

三个 skill 以"给 coding agent 的操作协议"存在：触发 → 前置检查 → 步骤 → 审阅准则 → 禁止项 → 报告字段。安装目标 8 个：`claude`、`antigravity`、`kiro`、`cursor`、`cline`、`windsurf`、`copilot`、`codex`（哨兵区段；verify 完整版~6KiB，总预算 32KiB 警告）（`agent-targets.ts:5-6,46-120,227-248`；`Docs/cli/core/agent-integration.mdx:17-61`）。

- `testsprite-verify`：自检 → 项目发现（`$TESTSPRITE_PROJECT_ID`→`.testsprite/config.json`（**与源码 `agent.json` 不一致**）→`project list`→问用户）→ 已覆盖 `run`，新测试 `plan --diff … --output json`→`apply/reject`；拒"只断言 visible/模糊目标/依赖 OAuth·SSO·2FA·原生对话框·iframe"；不代 apply 有疑问预期，2–5 条以上须确认；失败 `result get --out`、疑读 cause/fix；不自行改测试，plan 问题最多修一次。
- `testsprite-onboard`：读源码找 4–8 核心流→`project create`→`project env create`→后端配 `--auth/--credential-file/--header-file/--auto-auth-file`→`plan "Seed a first suite…"`→审阅 8–15 条；**只 smoke-run 2–3 条 happy path**，不自动跑全套。
- `testsprite-ci`：判定部署形态 A(`deployment_status`)/B(workflow 自部署)/C(写 check→`--wait-for-status`+`--target-url-template`)→`ci init github --project --env`→`gh secret set TESTSPRITE_API_KEY`→非 draft PR 验证；workflow 含 `npm i -g @testsprite/testsprite-cli@latest`（不 pin）、跳过 fork/Dependabot/draft、`if: always()` artifact、`--fail-on-skipped --summary-file`；**YAML 不重判 pass/fail**（退出码即 gate）。

> ⚠️ **来源差异｜skill 文档与 CLI 源码**：`testsprite-verify.skill.md:91` 引用 `.testsprite/config.json`，源码实际写 `.testsprite/agent.json`（`conversation/context.ts:9,21`）。**以源码为准**（附录 D #15）。

#### 7.2.3 CLI 使用的 REST 端点（`/api/cli/v1`）

| 组 | 路径（关键请求 → 响应） |
|---|---|
| auth/账户 | `GET /me` → `userId,keyId,scopes[],env,email?,displayName?,activeOrg{id,name,plan,role,remaining,includedCredits,seats,workspace{state,tier,notice}},organizations[],org{id,name,role}`（`auth.ts:32-74,349-396`；`response-schemas.ts:374-458`） |
| project | `GET/POST /projects`；`GET/PATCH/DELETE /projects/{id}`；`GET /projects/{id}/delete-impact` → `CliProject`/`{projectId,deletedAt}`/impact（`project.ts:36-449`） |
| env | `GET/POST /projects/{id}/env`；`…/env/{name}` CRUD；`POST …/{name}/default`；`…/delete-impact` → `CliProjectEnvironment`（secret header 值 `null`）（`project-env.ts:58-160,848-1255`） |
| conversation | `POST/GET /projects/{id}/conversations`；`GET /{cid}?afterSeq&waitSeconds≤25`；`POST /{cid}/files`（预签名 PUT，不带 API key）；`POST /messages {text,files?,brief}`；`POST /apply {card,only?,exclude?,secrets?,answers?,environment?}`；`POST /reject {card,reason?}`；`POST /stop`、`/discard` → `Conversation`/`ApplyResult{applied,ok,saved[],failed[],tests[],run?,message?}`/`{discarded,released[]}`（`conversation/api.ts:13-189`；`types.ts:16-134`） |
| run | `POST /projects/{id}/runs`：`{testIds?,environment?,targetUrl?,tunnelClientId?,skipDependencies?,maxConcurrency?,admission?:'all',previewName?,githubTrigger?}`；`POST /testlist/{id}/run`；`GET /results?run=&status=`；`GET /runs/{resultId}`；`POST /runs/{runId}/cancel`；`GET /tests/executions/{runId}/report` → `ProjectRunResponse{runId,projectId,enqueuedAt,total,maxConcurrency?,environment,targetUrl,blocked[],held[]}`；409 `run_in_flight` 带 `conflicts[]`；`ExecutionReport{projectId,runId,stats,allPassed,narrative,whatCouldBeBetter,recommendedNextStep,tests[],resultUrl}`（`http.ts:397-622`；`runs.types.ts:232-418`） |
| run dry-run | `POST /projects/{id}/runs/dry-run`、`POST /testlist/{id}/run/dry-run`（body 同 run + `tunnel:true`）→ `RunPreview{dryRun:true,projects[],notFound?,skipped?,credits}`；每项 `RunPreviewProject{projectId,total,integrationTests?,tests[{testId,title,requested,blocked?}],held[{testId,runId,resultId}],environment,createsEnvironment,targetUrl,credits}` 或 `RunPreviewRefusal{projectId,testIds[],refused{reason,message?},held?}`；wait 模式下 409 `run_in_flight` 转为 refusal/held；旧服务端 404 route-missing→UNSUPPORTED（不发送真实请求）（`preview.ts:24-110`；`test.ts:1810-1853`） |
| result / test | `GET /results/{resultId}` → `ResultDetail`；`GET /tests`、`/tests/{id}` → `CliTest`（只读；`steps` 仅 get 返回） |
| testlist / schedule | `/testlist` CRUD、`/cases`、`/cases/delete`、`/delete-impact`；`/schedules` CRUD → `CliTestListDetail`、`CliSchedule` |
| tunnel | `GET/POST /tunnel`；`GET/DELETE /tunnel/{clientId}` → mint `{clientId,secret,controlUrl,tunnelAddr,tunnelTlsAddr?,expiresAt}`（唯一含 secret）；status 404 不区分不存在/他人/过期（`http.ts:523-606`；`tunnel.types.ts:8-72`） |
| ci/杂项 | 复用 `POST /projects/{id}/runs`（`admission:'all'`、`previewName:'github-pr-<N>'`、`githubTrigger`）；`POST /telemetry`；`GET /tests/executions/{runId}/report`（`ci.ts:875-1049`） |

**IDs 与选择器**：`testId`≡`caseKey`（`test_case.key`，跨 run 不变；**不是 `test_type.key`**，`testlist.types.ts:4,30`）→ `runId`（一次 execution，后续追加 integration results）→ `resultId`（某 run 内单条 verdict+evidence）→ `conversation id`/`card id`（`result/types.ts:1-5`；`conversation/types.ts:44-46`；`Docs/cli/concepts/key-terms.mdx:32-42`）。`GET /runs/{resultId}` 入参实为 `resultId`。结果状态两套大小写：launch/wait 小写 `queued|running|passed|failed|blocked|cancelled`，`result list/get` 的 `testStatus` 大写 `PASSED|FAILED|BLOCKED|RUNNING|CANCELLED`，`processStatus` 独立。`conflicts[].reason` 枚举：`in_flight,mcp_view_only,local_address,not_found,insufficient_credits,paused,billing_hold,no_producer,producer_in_flight,error`（`conflict-reason.ts:21-100`）。

**超时/重试/错误分类**：统一信封 `{error:{code,message,nextAction,requestId,details}}`（本地 `requestId:'local'`；`errors.ts:208-225,374-420`）。HTTP 映射：400/413→5；401/403→3；404→4；409/412→6（含 `AMBIGUOUS_ORG`）；402→12；403 `FEATURE_GATED`→13；426→14；429→11；501→7；503/5xx→10/1；4xx 非 JSON→10；valibot 漂移→1（`errors.ts:480-568`；`http.ts:857-919`）。重试预算：传输失败/`UNAVAILABLE` 各≤4 次（250ms–4s 退避+抖动），`RATE_LIMITED`≤3，`CONFLICT`≤2，`INTERNAL`≤2；**写操作默认只发一次**，仅 `replaySafe`（cancel、tunnel delete、conversation stop/discard/files mint）或 429/409 重试；0.19 起不发送 `Idempotency-Key`（`http.ts:241-278,670-1050`；`CHANGELOG.md:39-47`）。等待失败优先级 `[3,14,12,13,4,5,6,11,10,7,1]`（`wait-exit.ts:112-127`）。

**本地配置/凭据**：`~/.testsprite/credentials` INI（目录 0700、文件 0600、原子写+锁；`[profile]` 存 `api_key`/`api_url`；拒原型链段；`credentials.ts:18-54,131-151`）。解析序：profile `--profile`>`TESTSPRITE_PROFILE`>`default`；apiKey `TESTSPRITE_API_KEY`>文件；apiUrl `--endpoint-url`>`TESTSPRITE_API_URL`>`api_url`>`https://api.testsprite.com`（`config.ts:57-95`）。key 前缀 `sk-user-`/`sk-member-`/历史 `tsp_`。`.testsprite/agent.json`：`{projectId?,conversations, cards}`，同目录写 `.testsprite/.gitignore`=`*\n`（`context.ts:8-59`；`git-utils.ts:5-17`）。遥测每命令一次 `POST /api/cli/v1/telemetry`，best-effort。

### 7.3 Web Portal 与后端 API 观测面

> 重要限定：下表路径来自 2026-12-07 登录态抓包与前端 bundle，**非官方公开 API 契约**，原始抓包已空、无法复核；官方仓库/包不含 `/agent/*`、`/v3/*`。公开面只有 `/api/cli/v1`（§7.2.3）与 MCP `/mcp/*`（§7.1）；表中 `seq/lastSeq`/SSE 均属【实测】。

| 路径/流 | 功能 | 关键字段 / 事件 | 置信度 |
|---|---|---|---|
| `/agent/sessions/{id}`、`/messages?limit` | 项目 Agent 会话观测面（事件流+游标） | `status,stopReason,lastSeq,usage{tokens,credits},actions{},files{}`；`status=idle+stopReason=requires_action` 表示等确认 | 【实测】；与 CLI `Conversation` 语义交叉，字段名不同；"事件溯源"为【推断】 |
| `/agent/sessions/{id}/stream` | 会话实时流（SSE） | 事件 `agent.message/tool_use/tool_result/...`、`testsprite.portal_message`、`testsprite.out_of_credits`；part `tool_call/tool_call_delta/tool_result`；带 `seq` | 【实测】；未见 `since/Last-Event-ID`；AI SDK data-stream 嵌套为【推断】 |
| `POST /agent/sessions/{id}/messages`、`/interrupt`、`/files`、`/outputs`、`/browser/live`、`/sign-in-plan` | 发消息/中断/附件/产出/云浏览器实时/手动登录计划 | 消息可含 `<testsprite-action kind="triage_run\|…" />`；`AskUserQuestion` 回答 `{[question]:string}` | 【实测】 |
| `GET /agent/pending-actions/{id}`、`POST .../confirm`（`overrides`）、`.../reject` | 待确认卡片 | gate 集合 `{create_project,ts_commit,ts_run,ts_secret,ts_connect}`；标题映射；与 CLI `Proposal.kind` 映射未证 | 【实测】bundle+抓包；服务端 handler 未抓 |
| `GET /agent/projects/{id}/brain` | 项目共享记忆 | `{notes:markdown}`，分节带 `keywords:`，含 `What counts as correct`、`Known causes of failure` | 【实测】；与官方 Exploration Notes 一致 |
| `/v3/project` CRUD、`GET /v3/project/{id}/test-plan` | 项目与计划读取 | `strategy{categories[{slug,name,caseKeys,…}],integrations[],status,useCaseFlow}` + `cases[{caseKey,hash,steps,version,testCodeId,testStatus,processStatus,statusByEnvironment}]` + `proposedTestCases[]` | 【实测】；`proposedTestCases` 待审时为空 → 独立 draft 通道【推断】 |
| `POST /v3/project/{id}/test-strategy`、`…/strategy/append-tests`、`…/confirm`、`…/test-case/apply-plan-edits` | 策略生成/增量/应用编辑 | append `{featureSlugs,instruction?}`；confirm `{accepted}`；apply-plan-edits 提交 `edits/dropped`（客户端算 diff）；整份保存 `PUT /v3/project/{id} {testPlan}` | 【实测】bundle；服务端并发语义未证 |
| `…/test-case/move`、`…/batch-delete`、`…/env`、`…/execution-settings` | 用例移动/批删/环境/运行设置 | `execution-settings` 实测 3 项（Log in once/Device/并发），文档 4 项（含 Always use planned steps） | 【实测】；冲突见附录 D #7 |
| `…/resource/{id}/latest-frames?limit&since`、`…/latest-frame` | UI 实时帧 | 约 1 帧/秒；结束后生成可 seek 视频；非 WebRTC | 【实测】；与文档一致 |
| `POST /v3/discover-apis`、`/v3/strategy-parse/*` | API 发现与 PRD/策略解析异步任务 | multipart `files,requirements,githubRepoId`；上传 S3→job 轮询 | 【实测】；与旧文档路径一致、与新语义并存 |
| `GET /v3/execution/{id}/stream`(SSE)、`/analyze`、execution 列表/详情 | 运行实时流与分析 | `kind=ready\|execution\|result\|steps`；`executionId,stats,analyzeStatus,analyzeResult{bestOf,qualityScore,fixPrompt,projectSummary,…}`；`metadata{analyze{attempts,lastClaimedAt,staleReclaims},testIds[],pacedDispatch{…},expectedResultCount,closeAnnouncedAt}` | 【实测】；租约/关闭栅栏为【推断】 |
| `POST /v3/project/{id}/export/github` | 导出代码到 GitHub | `testsprite_test_code/latest/` 与 `history/execution_<ts>_<id>/` | 【实测】；与文档一致 |

**MCP 包本地 HTTP 服务**（【官方包】`MCP包:148634-151500`；`127.0.0.1` 随机端口，Express 5，每进程 `SESSION_TOKEN=randomUUID()`；`localApiGuard` 校验 Host/Origin 为 loopback 或缺失、`x-testsprite-token`/`?token=` 常量时间比较，`MCP包:149778-149844`）：`GET /api/config`、`POST /api/commit`（multipart 含 `port,pathname,login_*,scope,mode,backendAuthType,backendCredential,…,` + PRD 白名单 pdf/md/json/yaml/yml/txt，防穿越）、`DELETE /api/file`；`GET /api/test_results`、`/stream`(SSE)、`/summary`（调 `/mcp/common/generate-test-summary`，1h 缓存，硬编码 `testType:'FRONTEND'`）、`/:testId` 代理；`POST /api/modification/start-run`、`GET /api/modification/run-stream`（阶段 `validating→starting_tunnel→tunnel_ready→calling_api→test_queued→polling*→test_completed→saving_results→stopping_tunnel→done|error`；调 `/mcp/frontend-test/rerun-from-step`，4s 轮询）、`check-localhost`；`GET/POST /api/visual-editor/tests/:testId[.../actions/:stepIndex]` 原样代理 `/mcp/tests/*`（仅 frontend）；`GET /api/proxy-snapshot?url=`（仅 `*.amazonaws.com`、逐跳校验、≤25MB）、`/resource`（仅 loopback）；遗留/空路由：`GET /api/test_plan` 恒 `[]`，`/api/modification/get` 等恒空，SPA 调 `/api/test_results/status/poll` 未注册。

本地 URL：初始化页 `http://localhost:<port>/init?project_path&default_type&token`；dashboard `/modification?project_path&project_name&mcp_port&mode&token&original_port&context`；云端结果页优先 `result.portalUrl`→`testLinks[{testId,url}]`→旧模板（`MCP包:148108-148226`）。

### 7.4 核心实体字段摘要

> 字段全集见 §3.2/§3.4；此处只列跨入口关键标识与枚举。

| 实体 | 关键字段 / 枚举 | 证据 |
|---|---|---|
| Identity / Org / Workspace / APIKey | `GET /me`：`userId,keyId,scopes[]`、`activeOrg{id,name,plan,role,remaining,includedCredits,seats,workspace{state,tier,notice}}`、`organizations[{id,name,role,isPersonal}]`、`org{id,name,role}`（仅 `sk-member-*`）；scopes 如 `write:tests`、`run:tests`；API key 每 workspace ≤2 active；邀请绑定 email、7 天；`AMBIGUOUS_ORG` 409 | 【官方代码】`response-schemas.ts:374-458`；`auth.ts:349-396`；`errors.ts:599-606`；【官方文档】`admin/api-keys.mdx:10-48`；`admin/members-and-roles.mdx:46-85` |
| Project | `id,projectId,name,type(frontend\|backend),createdFrom,createdAt,updatedAt,orgId,defaultEnvironment,environmentCount,instruction`；Draft→Created；MCP 镜像在 CLI `mcp_view_only` | 【官方代码】`response-schemas.ts:92-104`；【实测】`实测 A:109-112` |
| Environment | `id,name,url,isDefault,originMode, signIn{mode,username,session{state,capturedAt,expiresAt,ttlSeconds}},variables{},api{url,auth,loginUrl,loginMethod,loginBody,username,tokenPath,tokenUrl,clientId,scope,region,inject,headers,credentialSet,passwordSet,clientSecretSet,refreshTokenSet,authError},autoAuth`；Auto-Auth 状态含 **Failing**（阻断该环境测试） | 【官方代码】`project-env.ts:58-142,452-601`；【官方文档】`setup/environments.mdx:10-134`；`auto-auth.mdx:242-250` |
| Plan / Test Case / Step | `useCases[].testCases[]`；`Proposal.plan{added,changed,removed,environment?}`；`cases[]{caseKey,hash,steps[{type:action\|assertion,description,action?,selector?,inputValue?}],version{hash,label},stepTimeoutMs,produces,consumes,testCodeId,testStatus,processStatus}`；`strategy.status` generating\|ready | 【实测】`实测 A:254-307`；【官方代码】`conversation/types.ts:44-76`；`test.ts:136-162,455-472`；【官方文档】`agent-plan.mdx:12-96` |
| Run / Execution | `runId/executionId,projectId,source,status,environment{id,name},targetUrl,tunnelClientId,maxConcurrency,portalUrl,codeVersion,stats{},analyzeStatus,analyzeResult{…}`；结果态 `queued\|running\|passed\|failed\|blocked\|cancelled`；execution `running\|finished`+`cancelled:boolean`；`refund.status∈refunded\|not_charged\|failed` | 【官方代码】`runs.types.ts:82-288`；`result/types.ts:42-61`；【实测】`实测 A:435` |
| Result / Artifact | `resultId,runId,caseKey,testStatus,processStatus,error,cause,fix,blockedReason,trace?,apiOutput?,code?,videoUrl,failedStep,steps[{stepIndex,type,action,status,selector,url,healed,screenshotSignedUrl,htmlSignedUrl}],signIn`；`testStatus∈PASSED\|FAILED\|BLOCKED\|RUNNING\|CANCELLED`；`steps[].status∈passed\|failed\|null`；归因 Portal 3 类 / MCP 4 类（未决）；证据签名：视频 ~15min、Portal 截图 ~1 周 | 【官方代码】`result/types.ts:22-147`；`evidence.ts:1-18`；【官方文档】`ui-step-by-step.mdx:37-63`；`test-report.mdx:116`；`healing-observability.mdx:59-62` |
| Conversation / PendingAction | `state∈working\|proposed\|replied\|stopped\|ended`；`stopReason` 开放集 `stopped_by_user,discarded,out_of_credits,budget_reached,retries_exhausted,refusal`；`Proposal.kind∈plan,environments,schedules,project,docs,fixtures,run,secret,question,action`；**一次仅一张卡** | 【官方代码】`conversation/types.ts:6-134`；`render.ts:38-45`；`conversation.ts:1088-1113`；【官方文档】`overview.mdx:86-102` |
| List / Schedule / Ticket | `TestList{cases[],stats,projectEnvironments[]}`，聚合态 Passed/Warning/Failed/Blocked/In Progress；`Schedule{scheduleId,name,enabled,targetType,targetId,environmentMode,cron,timezone,startAt,endAt,sendTo,autoPausedAt,lastRunId}`；Ticket 去重 7 天/≤25 tests、≤20 新票/run、不自动关闭 | 【官方代码】`testlist.types.ts:16-68`；`schedule.ts:16-128`；【官方文档】`test-lists.mdx:6-52`；`monitoring.mdx:53-189`；`ticketing.mdx:7-123` |
| Secret | Portal 环境 secret 卡片直存加密、Agent 不见明文；MCP `config.json` 存 `loginUser/loginPassword/backend*`(0600)，`API_KEY/TUNNEL_PROXY/TSEMCP_*` 在 handoff(0600)，**遗留 v1 `Conf` 另存 API_KEY**；CLI `--password-file/--credential-file/--header-file/--secret-stdin/--auto-auth-file`；`VAR_{key}` 运行时解析 | 【官方文档】`agent-setup.mdx:75-91`；`agent-credentials.mdx:29-63`；【官方代码】`conversation.ts:912-966`；【官方包】`MCP包:145967,146019-146033,49350-49626` |

## 8 跨入口能力一致性矩阵

**结论先行**：能力最全的是 Portal，自动化与可编程性最强的是 CLI，IDE 内闭环最强的是 MCP。已证共享的是同一 workspace 账户、余额与项目可见性；Portal 与 CLI 是同一产品会话的两个客户端（官方注释）；**是否共用同一执行/结果存储为【推断】**（§2.2）。最关键差异：只有 Portal/CLI 存在"项目 Agent 会话 + 卡片闸门"（用户直操与 MCP 直执例外）；MCP 无 TestSprite 侧审批；CI 无生成能力；REST `/api/cli/v1` 可触发运行，也可驱动项目 Agent 会话。

图例：✅ 原生支持；◐ 部分/有前提；❌ 不支持；❓ 未证实或文档/实测冲突。`REST API` 列指 `/api/cli/v1` facade（Portal 实测 `/agent/*`、`/v3/*` 不计入；`/mcp/*` 仅 MCP 包内部使用）。证据缩写：P=Portal 文档；C=CLI 0.20；M=MCP 0.0.48 包/文档；E=实测；G=GitHub 集成文档。

| 能力 | Portal | CLI | MCP | CI (GitHub) | REST API | 关键差异与证据 |
|---|---|---|---|---|---|---|
| 创建项目 | ✅ 对话/卡片（Draft→Create）；CLI 可 `project create` 直建 | ✅ `project create`（非 Agent）或 `plan` 提案创建 | ◐ `bootstrap`+首次执行隐式创建（`projectKey` 复用） | ❌ | ✅ `POST /projects` | Portal 是 Agent 驱动+草稿；CLI/MCP 无需对话（P `agent-setup.mdx`；C `project.ts:169-204`；M `MCP包:151014-151026`） |
| 项目管理（重命名/删除） | ✅ Settings | ✅ `project update/delete --confirm`（级联删 tests/fixtures/schedules） | ❌ | ❌ | ◐ `PATCH/DELETE /projects/{id}` | 删除入口 CLI/Portal；MCP 无工具（C `project.ts:268-411`） |
| 环境/URL/sign-in/变量/Auto-Auth | ✅ Full UI；Auto-Auth 状态与验证 | ✅ `project env *`、`--var`、`--auth`、`--auto-auth-file`；无 Auto-Auth 状态 UI | ◐ 本地 `/init` 填 `localEndpoint/login/backendAuth`→`tmp/config.json`（backendAuth 仅 basic/apikey/public） | ◐ 临时环境 `github-pr-<N>` 保留原 sign-in；预览 origin 不匹配→`frontend-auth-target-origin-mismatch` exit 6 | ✅ `/projects/{id}/env` | MCP 环境配置只在本地，不进云端环境（M `MCP包:149910-150020`；C `ci.ts:875-890`；`common-issues.mdx:34`） |
| 本地 app / tunnel | ❌（文档指向 CLI） | ✅ 自动 tunnel（loopback env）+ `tunnel *` + `--tunnel-client`；仅前端 | ✅ v1/v2 tunnel；前端/后端均可 | ❌（`ci run` 拒绝 loopback；教程用 Cloudflare/公网） | ✅ `/tunnel` mint/status/delete | 三端 tunnel 实现不同：CLI `/api/cli/v1/tunnel`；MCP `/api/tunnel/v2`（P `agent-setup.mdx:139`；C `environment-tunnel.ts`；M `MCP包:148016-148080`） |
| 凭据安全录入 | ✅ secret 卡片加密直存、聊天拦截 | ◐ 终端 hand-over/`--secret-stdin`/文件参数 | ◐ `/init` 本地表单+`config.json`(0600)；**遗留 Conf 另存 API_KEY** | ◐ `gh secret set` 由用户完成；secret 不进 workflow | ◐ 随 env body（HTTPS + API key） | Portal "Agent 永不见 secret"最强；MCP/CLI 仍落本地文件（P `agent-credentials.mdx:29-35`；M `MCP包:145967,146019-146033`） |
| 附件上下文（PRD/diff/repo/Issue） | ✅ `+` Documents≤50MB、GitHub repo、Jira/Linear、Test Account | ✅ `plan --file`(≤10×50MB)/`--diff [base]`（脱敏、≤5MB） | ◐ `/init` 上传 PRD；代码摘要由 IDE LLM 本地生成；无 repo/issue 集成 | ❌ 只运行已提交套件 | ◐ 会话附件预签名 PUT；OpenAPI 可 `--file` | MCP 上传 PRD+`code_summary`（P `agent-setup.mdx:18-40`；C `change.ts:39-151`；M `MCP包:151293-151334`） |
| 测试规划 | ✅ 项目 Agent（探索后提案） | ✅ `plan`（同一对话；`--model` 可选） | ◐ 云端分端点生成 frontend/backend plan（IDE 编排工具链，非会话） | ❌ | ✅ 间接（`POST /projects/{id}/conversations`+messages） | Portal/CLI 共享项目 Agent；MCP 是另一条工具链（P `agent-plan.mdx`；C `conversation.ts`；M `MCP包:75586-75646,150318-150407`） |
| 计划审阅与编辑（diff/勾选/YAML/步骤） | ✅ Plan tab：`+~−`、`Left out`、Form/YAML、Edit Steps、Apply/Reject | ◐ `plan/status` 看 added/changed/removed/steps；`apply --only/--exclude`、`reject`；无逐字段编辑器 | ❌ 无交互审阅；IDE 自行展示 plan JSON | ❌ | ✅ 会话 `apply` 支持 only/exclude/answers/environment；无 plan 编辑端点 | 只有 Portal 有 YAML/Form 编辑器（P `managing-test-cases.mdx:75-125`；C `conversation.ts:477-481`） |
| 增量追加 / 手动新增编辑 | ✅ 聊天追加、Gap→Generate tests、Add Tests with AI、Add Test Manually、Edit Steps | ◐ 再次 `plan`；0.17+ 无直接 CRUD | ◐ 重跑 plan 工具；步骤改动走本地修改 dashboard | ❌ | ✅ 新 conversation/messages；test 只读、写测试只能 conversation apply | "新 feature 另建项目 vs 追加"存在文档张力（§3.3、附录 D #22） |
| 测试代码生成 | ✅ UI=Python+Playwright（默认 sync_api 可变）、API=requests+pytest（可变）；apply 后并行+验证 | ❓ 不直接暴露；`apply` 后云端生成；`result.code` 是本次记录，`codeVersion` 可 null | ✅ 云端生成（`generate_code_and_execute`），写 `TCxxx_*.py` | ❌ | ❌ 无公开生成端点 | 同一"云端生成"是契约层事实；是否同源服务【推断】（P `ui-test-gen.mdx:12,92`；`endpoint-tests.mdx:109`；M `MCP包:150409-151287`） |
| 手动/批量/整项目运行 | ✅ Run test/Run all/Re-run all/Re-run failed/Ready to run（可选环境） | ✅ `run <ids>` / `--project`（`--filter`）/`--testlist`；`--dry-run` 服务端预览 credits；`--wait` | ◐ 通过 `generate_code_and_execute`；前端截断 15/30；console 需终端子命令 | ✅ 唯一标准动作（`ci run` 始终等待） | ✅ `POST /projects/{id}/runs`（含 `/dry-run`）、`/testlist/{id}/run` | 运行入口收敛到 execution 聚合根；服务端已能返回选择级 credits 预览（P `agent-plan.mdx:74-85`；C `preview.ts:24-64`；M `MCP包:150919-150951`） |
| 定时调度 | ✅ Schedules UI + 自动暂停 | ✅ `schedule *`（5 段 cron、默认 UTC、需回显 `environmentMode`） | ❌ 无工具；文档要求先在 Portal **Deploy Tests**（0.0.48 无 deploy 工具，文档可能滞后）再配 schedule | ✅ GitHub PR/Push 触发（App）或 Actions workflow | ✅ `/schedules` CRUD | loopback 环境 schedule 记 `blocked`+`failureKind: network` 不计费（P `monitoring.mdx`；`test-lists-and-schedules.mdx:49`；`mcp/core/deploy-to-production.mdx:27-55`；C `schedule.ts`） |
| Test List | ✅ 跨项目集合、pin 环境、聚合状态 | ✅ `testlist *` + `run --testlist`；`add/remove` 位置参数 | ❌ | ◐ 只跑项目，不直接跑 Test List | ✅ `/testlist` CRUD + `/testlist/{id}/run` | Warning 聚合公式未形式化（C `testlist.ts:1246,1268`；P `test-lists.mdx:39`） |
| 运行等待 / 取消 / 续等 | ◐ 实时看进度、Re-run 禁用；取消入口文档未确认 | ✅ `run wait`/`--wait`（3s、默认 600s）、`run cancel`（整 execution、refund 状态） | ◐ 同步轮询至完成（3s/4s，≤20min）；无 cancel | ✅ `ci run` 强制等待；取消 job 只停 CLI 云端继续 | ✅ `GET /results?run=`、`POST /runs/{id}/cancel` | 取消/退款仅 `refunded\|not_charged\|failed`（`failed`=退款失败）；已结束 verdict 不替换（C `run-wait.ts`；`cancelling-runs.mdx:14`；M `MCP包:75201-75365`） |
| 结果读取 / 证据下载 | ✅ Run Report、Step-by-Step、视频/HTML snapshot；截图链接约 1 周 | ✅ `result list/get`，`--out` 证据包（查 3 次尝试、stall 不重试） | ◐ `portalUrl` + 本地 dashboard + `test_results.json` + 报告 md/html | ✅ summary/JUnit/GITHUB_OUTPUT + execution report + PR 评论 | ✅ `GET /results`、`GET /results/{id}` | CLI 证据包最可编程；MCP 报告由 IDE LLM 补全（C `evidence.ts`；`download.ts:19-20`；M `MCP包:151145-151213`） |
| 失败分析（Error/Cause/Fix + AI report） | ✅ 自动 AI 分析 pass + 三 tab + Fix prompt + Issues 聚类 | ◐ `result get` 返回 error/cause/fix/failedStep/trace；execution report 需 `GET /tests/executions/{runId}/report` | ◐ 云端返回 test+raw report 骨架；narrative 由 IDE LLM 写；`/summary` 调云端 `generate-test-summary` | ◐ `ci run` 拉 execution report（若 ready） | ◐ report 只读端点 | Portal 自动分析 vs MCP "IDE LLM 写报告"是不同实现（P `test-report.mdx:49-81`；M `MCP包:150815-150841`） |
| 对话式失败归因 | ✅ 需显式触发 `Have the Agent Look`/`/failures`/`Find the Cause/Fix`→三类 | ◐ 仅 run 卡由 `apply` 启动时自动等 run 并通知 Agent；普通 `run` 不通知 | ❌ 无对话 Agent；IDE LLM 自行判断 | ❌ | ❌（仅 messages 间接） | 同产品 Agent：Portal 人工触发、CLI run-card 自动交接（P `agent-plan.mdx:85`；C `conversation.ts:863-872`） |
| Auto-Heal | ◐ **仅 UI rerun**，内置无开关、套餐门禁、多步 integration UI 有效；API 不适用；不覆盖已保存测试除非显式保存 | ❓ Server 决定是否 heal；`DOCUMENTATION.md:618` 称 re-author 并保存为 stored version（与 Portal 冲突）；0.19 去掉输出 `autoHeal` | ◐ 云端 `autoFix:true,maxAttempts:3`（语义未证）；MCP 文档另称 API contract healing，未证 | ❌ | ❓ 无公开字段（`pacedDispatch.autoHeal` 仅实测） | 两套 heal + MCP 第三口径，未统一（P `auto-heal.mdx:15-62`；`mcp/concepts/healing-observability.mdx:59-63,99-105`；C `DOCUMENTATION.md:618`） |
| 修改步骤并重跑 | ✅ Step 编辑器/Edit Steps & Rerun、Save & Run、API Regenerate | ❌ 仅 `plan` 让 Agent 改后 apply | ✅ 本地 dashboard 改步骤、`stepIndex=0` 重新生成；仅 frontend | ❌ | ◐ 无等价；实测 `/v3` 侧有 plan 编辑 | MCP 是唯一本地可视化步骤编辑入口（P `ui-rerun.mdx:56-96`；M `modify-tests.mdx:15-79`） |
| 实时执行可视 | ✅ Map View（文档 video tiles，实测路径图）、List、LIVE 帧 ~1fps、2–3s 刷新 | ❌ 仅轮询/文本进度 | ✅ 本地 dashboard + SSE 状态 | ◐ job summary/annotations | ❓ SSE `/v3/execution/{id}/stream` 仅实测 | 实时通道按入口分治（P `map-view.mdx`；M `test-progress-dashboard.mdx:9-103`） |
| Run 配置 | ✅ Run Behavior：Viewport（默认 1920×1080/mobile 390×844）、Log in once per run **仅 Frontend**；Max tests 10–100/Unlimited 默认 50、Always use planned steps 默认 off 适用两类 | ◐ `--max-concurrency`（1–100 默认 50；tunnel 1–15）；**无 `--step-timeout` 现行 flag**，仅 `test get` 只读回显 `stepTimeoutMs` | ◐ `serverMode` 影响截断；`maxConcurrency` 非 MCP 参数；`additionalInstruction` 可带登录凭据 | ◐ `ci run --max-concurrency` | ◐ 实测 `GET/PUT /v3/project/{id}/execution-settings` | 实测仅见 Log in once/Device/并发三项，与文档四项冲突（P `execution-settings.mdx:12-19`；C `DOCUMENTATION.md:281`；E `实测 B:938`） |
| GitHub PR/Push 自动测试 | ✅ GitHub App：权限/安装、Detect Events、PR URL pattern、Push Environment、Include draft、Block PR、activity 30 天 | ✅ `ci init github`+`ci run`（部署形态 A/B/C、`github-pr-<N>`、`--wait-for-status`） | ◐ 复用 Portal 文档；MCP 文档另有 `TestSprite/run-action@v1`（仓库 404，未决） | ✅ 即本列 | ◐ App webhook 非公开；`ci run` 走 `/projects/{id}/runs`+`githubTrigger` | 两条/三条 GitHub 路径并存（P `github-integration.mdx:25-192`；C `ci.ts:294-439`；`mcp/integrations/github-integration.mdx:433-441`） |
| Slack / Jira·Linear | ✅ Slack 每次 completed run；工单手动+自动、两层去重、≤20 新票/run | ❌ | ❌ | ✅ 项目已连 Slack 则发；工单推断同样触发 | ❌ | Slack 是 workspace 集成；Schedule 跨项目 list 每项目一条（P `slack-notifications.mdx:11,86-102`；`ticketing.mdx:7-123`；`monitoring.mdx:123`） |
| Insights / Trends / Coverage / Activity Log | ✅ 完整（50 runs、Flaky 5 次、Gap→Generate tests、Activity Log） | ❌（仅 `usage`/`doctor`） | ❌ | ❌ | ❌ | 纯 Portal 聚合视图；多环境/跨项目聚合规则未定义（P `project-overview.mdx:10-88`） |
| API Key / Workspace / Org / 成员角色 | ✅ 4 角色、Organizations、2 active keys/workspace、scopes、7 天邀请、paused 只读 | ◐ `auth status`、profile、`usage`；`/me` 显示 org/scopes；不管理成员/keys | ❌ 仅 `check_account_info` 只读诊断 | ◐ `TESTSPRITE_API_KEY` secret | ◐ `/me` 只读；无管理端点 | 平台管理面只有 Portal（P `admin/*.mdx`；C `auth.ts:349-396`；M `MCP包:151486-151524`） |
| 报告导出 / PDF / Export GitHub | ✅ Detailed Test Report 浏览器打印 PDF；Export to GitHub | ❌ | ◐ 本地 HTML 报告（无 PDF 写入） | ◐ JUnit/summary/artifact | ❌ | 仅 Portal 有 Export to GitHub（P `test-report.mdx:83-116`；`github-integration.mdx:212-231`） |
| CLI/MCP 测试待审阅队列 | ✅ Test Cases 显示 `N new tests wait to be reviewed`；MCP 项目在 `All Projects > MCP` | ◐ 0.17+ CLI 写测试均经提案→apply；对 MCP 镜像项目 `mcp_view_only` | ◐ MCP 云端项目显示为 MCP 来源；是否需 review 未实测 | ❌ | ❓ 无对应公开端点 | 文档文案与 CLI 0.17+ 行为可能不一致，未决（P `agent-plan.mdx:94`；C `conflict-reason.ts:21-66`） |

**矩阵要点**：①**写路径两类**：Portal/CLI 的 Agent 提案→apply，与用户直操/MCP 直执/自动化配置；MCP 无 TestSprite 侧审批。②**运行契约都落到云端 execution**，但"共享同一执行/结果存储"属【推断】；差异在触发方式、并发上限与结果呈现。③**实时通道按入口分治**：Portal SSE+帧轮询、MCP 本地 SSE+远端轮询、CLI 纯轮询。④**Portal 最全**（Auto-Auth、Auto-Heal、Insights、Schedule UI、ticketing、Share、PDF/Export）；CLI 强在 CI/脚本/证据包/tunnel/dry-run；MCP 强在 IDE 内闭环与本地步骤编辑。

## 9 证据缺口、冲突与待验证问题

**结论先行**：最大不确定性在四处：①前端测试真实执行路径（编译重放 vs 运行期步骤解释）；②Auto-Heal 是否回写保存测试；③Portal 内部 API 仅有 2026-12-07 二手实测、无法复核；④后端 Agent 模型、提示词、队列、worker、沙箱隔离完全黑盒。建议按 §9.2 优先级做登录态抓包与 A/B 实测。

### 9.1 冲突、缺口与验证优先级

> 证据缩写：P=Portal 官方文档，C=CLI 0.20，M=MCP 0.0.48 包/文档，E=2026-12-07 实测，D=`collector_*.md`。

| # | 主题 | 已知事实 / 冲突缺口 | 证据 | 验证（优先级） |
|---|---|---|---|---|
| 1 | API 端点发现路径 | v1.0 同时写"endpoints 只来自上传 API doc / 无 crawl 或 exploration"与"Agent 真实调用取代独立发现"；互斥；实测 `discover-apis`/`strategy-parse` 仅对应旧路径 | P `project-sources.mdx:52,56` vs `agent-api-calls.mdx:12-14,53`；E `实测 A:450-454` | Backend 分别只传 OpenAPI 与只给 URL，看是否 `ts_api_try`；P0 |
| 2 | 前端执行真相源 | 生成物 `async_api`+`@@ts-step`；CLI 注释称 description 由 browser-use Lambda 运行时解释、`result.code` 仅本次记录、`codeVersion` 可 null、tunnel run 不 replay；两路径边界未知 | E `实测 A:329-343`；C `DOCUMENTATION.md:320-321`；`test.ts:455-472` | 对比 `codeVersion` 非空/空用例的 Steps 与 `@@ts-step`；抓 tunnel vs 云 run；P0 |
| 3 | Auto-Heal 写回 + API healing | Portal 不覆盖保存测试 vs CLI re-author 存 stored version；MCP 文档另称 API contract healing（Portal 称 API 不适用）；是否同机制、重试/成本未知 | P `auto-heal.mdx:54-63` vs C `DOCUMENTATION.md:618`；M `healing-observability.mdx:59-63,99-105` | 改文案后 Portal rerun vs CLI `run`，比 `version.hash`/`code`；P0 |
| 4 | CLI/MCP 契约漂移与 Deploy | Docs CLI 最后同步 0.18（0.19/0.20 移除多项 flag、`agent`→`skills`）；skill 引用 `.testsprite/config.json` 而源码是 `agent.json`；MCP 文档文件名/dashboard 参数落后 0.0.48；`code_summary.yaml` v2 仅见包内；MCP→Portal Deploy Tests 文档停在 2026-10-23、包内无 deploy 工具 | C `CHANGELOG.md:33-69`；P `command-reference.mdx:16,106-112`；M `MCP包:80888-81059,150202-151544`；`deploy-to-production.mdx:27-55` | 对照 `--help`/实跑 MCP；在 4.0 Portal 查 MCP 项目能否 deploy；P1 |
| 5 | Map View / Run Behavior 差异 | 文档 video tiles vs 实测页面路径图；文档 Run Behavior 四项（含 Always use planned steps；Viewport/Log in once 仅 Frontend）vs 实测仅三项 | P `map-view.mdx:10-40`；`execution-settings.mdx:12-19`；E `实测 B:671,938` | 新账号跑 5+ 用例看 Map View DOM；查当前设置 API 字段；P1 |
| 6 | Portal 后端接口与 SSE 恢复 | 仅实测：`/agent/*`、`/v3/*`、`seq/lastSeq`、SSE 续传未证；原始 `/tmp/ts_docs` 已空 | E `实测 A`、`实测 B` | 重抓 HAR+bundle hash；人为断开 SSE 看是否带游标；P0 |
| 7 | 待审阅队列与归类法 | `N new tests wait to be reviewed` 与 CLI 0.17+ 行为不一致；MCP 项目 `mcp_view_only`；失败归因 Portal 3 类 vs MCP 4 类，关系未知 | P `agent-plan.mdx:94`；`overview.mdx:52`；C `conflict-reason.ts:21-28`；M `healing-observability.mdx:59-62` | CLI apply 后查 Portal 计数；MCP 建项后试 CLI run；抓归因结构化输出；P1–P2 |
| 8 | UI 生成触发时机 | 旅程为 Proposed→apply→Test Generation→Run；`Planned`="未生成未跑"；精确在 Apply/首次 Run/execution 内触发未文档化 | P `ui-testing.mdx:31-39`；`ui-test-gen.mdx:12,39-45` | Apply Only 后看是否立刻出现生成任务/`testCodeId`；P1 |
| 9 | 模型 / 后端编排 / 队列 / 沙箱 | 实测默认 `claude-opus-5-5` 等；`plan --model` 未文档；`maxConcurrency`/`admission`/60 限速/5 bindings/5000 IDs；`pacedDispatch/expectedResultCount/closeAnnouncedAt/analyze` 语义未确认；隔离技术未知；旧代码 `--ipc=host --single-process` | C `test.ts:510-512,1646-1652`；E `实测 A:435`；`实测 B:628-636,741-774`；C `tunnel-session.ts:23-27` | 抓 `agent.model`/usage；并发 run 看 `held/conflicts`；新 run 抓 Chromium flags；P1–P2 |
| 10 | 多环境读模型 / 共享程度 / 套餐合规 / Auto-Auth | Trends/Issues 如何选环境、跨项目 Test List 状态与 Warning 聚合未定义；CLI conversations 与 Portal `/agent/*` 是否同存储未证；无 credit 单价/明细、并发 run 数；Terms 不退款/不适用 HIPAA-FISMA；Privacy 无保留天数；Auto-Auth 并发共享/token 缓存未说明 | P `project-overview.mdx:53`；`test-lists.mdx:39`；`environments.mdx:97-121`；C `types.ts:3-4`；`pricing.html`；`terms.txt:76,100`；`privacy.txt:73-128`；`auto-auth.mdx:10-121` | 双环境跑 run 查 Trends；双 session 并发 apply；抓 `GET /me` 限额与 token 刷新序列；P2 |
| 11 | 过时/失真官方材料 | CLI 图表 HTML 仍画 0.17 已删命令；官网 changelog 最新 3.2.0 无 4.0；FAQ 仍写 `--local`；旧博客称 Auto-Heal 有开关、项目级权限 | D；C 第 13 节 | 以 CLI 0.20 + Docs v1.0 + 包为准；P3 |

### 9.2 最值得进一步逆向与实测的问题（按架构还原重要性排序）

1. **前端执行真相源与生成触发点**（#2/#8）：`result.code` 是记录还是可执行工件？plan-driven 无存储代码时 Lambda 如何解释 steps？Apply、Run、生成三者先后与 `Planned` 的触发条件。
2. **Portal 后端 API 面与阈值/状态机现状**（#6）：重抓 `/agent/*`、`/v3/*` HAR，重点 pending-actions 状态机、`apply-plan-edits` 并发、SSE/`lastSeq` 续传、`latest-frames`、关闭栅栏/分析租约。
3. **Auto-Heal 机制与 API healing**（#3）：区分"运行期重决策不落库"与"生成代码 re-author 落库"，测重试/计费/多步 integration 复用，确认 API 是否无 heal 及 MCP 说法来源。
4. **计划提案存储与并发**（#10）：独立 draft 还是 pending-action payload；`ts_dump→edit→ts_commit` 部分失败的 CAS/版本机制；YAML/Form 批量保存逐行落库语义。
5. **后端编排/队列/沙箱实现**（#9）：用工具调用事件还原 Agent 工具集与轮次上限；并发 run 观察 `held/conflicts`；新 run 抓 Chromium flags 与网络出口；分析租约重试。
6. **跨入口共享与生态闭合**（#1/#4/#7/#10）：Backend 是否全面改为 Agent try；CLI conversations 与 Portal `/agent/*` 是否同存储；MCP 项目为何只读、如何 deploy 并配 schedule；`TestSprite/run-action@v1` 与 CLI 生成的 Action 关系。

**建议验证路线（【推断】）**：P0 新抓包解决 #6/#2/#3，建立可复核「Portal 契约样本」；P1 用 A/B 项目验证 #1/#4/#5/#8/#9；P2/P3 再探索队列、模型与套餐限额。

## 10 可迁移架构要点（面向自建同类系统）

**结论先行**：可迁移的不是具体服务名，而是七条约束：单一对话写入口（并行保留人工编辑）、服务端确认闸门、语义与执行分离、execution 聚合根与服务端派发上限、环境占位符与凭据代理、默认拒绝的网络/密钥护栏、结果驱动的自动化与聚类。以下 15 条给出证据、复刻建议与风险。

1. **把"项目 Agent 会话"做成主要写入口，但保留并行的人工编辑写路径**。CLI 0.17 删全部 `test create/update/delete`（`CHANGELOG.md:45-66`）；Portal 会话"读/起草自主、改项目/花 credits 等卡片"（`overview.mdx:86-102`）。但用户可直操保存：Edit Test Plan 的 Form/YAML "Save writes only the rows you changed"（`managing-test-cases.mdx:91`）、Edit Steps & Rerun 立即生效（`:61`），**并非"仍落提案"**；只有 Agent 发起的修改才是 proposal you apply first（`:73`）。复刻须明确两条写路径的权限、审计与版本语义。
2. **一次只挂一张待确认卡，并把闸门做成服务端状态机**。`overview.mdx:102`；gate 集合（`实测 A:133-137`）；CLI 单 `proposal` + stale-card 校验（`conversation.ts:287-301`）。复刻：pending action 显式状态机 + TTL + 版本/CAS + 幂等 confirm；同时保留用户直操、自动化配置、API key 直执、IDE 审批四类旁路并逐一审计。
3. **写操作与花费分离：Apply（保存）≠ Run（消耗 credits），由 Agent 发起的 Run 永远等人**。`agent-plan.mdx:33,76-85`；CLI `apply` 可返回 `run`。复刻：run 卡展示环境、测试数与**服务端 dry-run 返还的预估 credits**（`CLI/src/lib/preview.ts:24-64` 已证明服务端能按选择估价），`--allow-empty` 默认拒绝防 CI false-green。
4. **环境是"可切换的运行时绑定"，测试代码只写占位符**。`VAR_{key}` 生成期不解析、运行时按所选 environment 替换（`environments.mdx:59-64`）；多环境 Active + list pin + Run 卡切环境（`:95-121`）；CLI loopback 自动隧道（`environment-tunnel.ts:93-189`）。复刻：参数模板化；禁止密钥明文进生成代码；换环境无需重生成。
5. **密钥采用"带外输入 + 服务端使用 + Agent 永不见明文"的凭据代理**。secret 卡片直存加密、聊天拦截、Auto-Auth 服务端刷新（`agent-credentials.mdx:29-35`；`auto-auth.mdx:278-283`）；MCP handoff 文件与 `pickKnownEnvs` 白名单（`MCP包:49350-49626,49376-49411`）；CLI 禁 secret 作 flag、`--diff` 脱敏。风险：MCP 把后端登录凭据拼入 `instruction` 上云（`MCP包:150995-151013`）、遗留 `Conf` 存 API_KEY（`MCP包:145967,146019-146033`）；自建应改为凭据引用 ID 并清理本地持久化。
6. **计划需"提案 diff + 基线 + 选择应用"而非整份覆盖**。`agent-plan.mdx:22-72`；`apply --only/--exclude`；实测前端以 `getV3TestPlan` 为基线算 `edits/dropped` 再 `apply-plan-edits`（`实测 A:238-243`）。复刻：服务端持有基线版本与乐观锁；部分应用逐项返回 `saved/failed`；YAML ID 作稳定映射键。
7. **每条用例有"pass criterion + steps + 代码"三件套，判定是 run 级**。`ui-rerun.mdx:76-78`；步骤全绿但失败的三类原因（`ui-step-by-step.mdx:78-88`）；Error/Cause/Fix（`:37-63`）；API 线"断言决定 verdict"（`endpoint-tests.mdx:63-65`）。复刻：硬断言/异常/超时只能失败或 Blocked；UI 线可加证据约束的 judge（【推断】），不可推翻硬失败；无 step log 的 Pass 标 unverified；API 线不要臆造 judge。
8. **失败证据包是一等公民，且判定证据必须可回放**。CLI `result get --out` 布局与预签名守卫（`evidence.ts:1-57,145-253`；`download.ts:19-20,172-181`）；Portal 每步截图+HTML snapshot+视频（`ui-step-by-step.mdx:37-63`）。复刻：每个 result 绑定测试版本 hash/`codeVersion` 与执行器版本；签名 URL 短 TTL+重签；分享前提示脱敏。
9. **多真相源显式分层：保存定义 ≠ 编译产物 ≠ 上次成功 trace ≠ 本次运行 trace**。`execution-settings.mdx:19`；CLI `codeVersion` 可 null、tunnel run 不 replay（`runs.types.ts:115-126`；`DOCUMENTATION.md:320-321`）。复刻：run 时按策略选执行源并记录；编辑产生新版本；Auto-Heal 不静默改写定义（Portal 语义），re-author 落库须可审计。
10. **运行模型围绕 execution 聚合根 + 服务端派发上限 + 可恢复等待**。CLI 0.20 入口收敛 `/projects/{id}/runs` 与 `/testlist/{id}/run`，返回 `blocked/held/deferred/conflicts`，`run wait` 3s 轮询、`run.status==='finished'` 为准（`test.ts:1571-1652`；`run-wait.ts:1-12`）；取消整 execution 并给 per-result refund（`runs.types.ts:163-196`）；实测 `expectedResultCount/closeAnnouncedAt` 为【推断】的关闭栅栏字段（`实测 A:435`）。复刻：`maxConcurrency` 仅派发上限；关闭兼容迟到结果；写请求默认不重试；取消与退款分离且仅取消结算。
11. **环境/凭据/网络出口三重护栏默认拒绝**。CLI targetGuard 拒 RFC1918/CGNAT/link-local/metadata/IPv6 ULA 等且无开关（`vendor/tunnel-client/config.ts:56-68`）；v2 优先 TLS，仅旧后端回退明文（`tunnel-session.ts:328-332`）；本地 SPA loopback Host+Origin+常量时间 token（`MCP包:149780-149844`）；snapshot 代理 SSRF allowlist+逐跳校验（`MCP包:148798-148949`）。自建需补：`--ipc=host --single-process` 与隔离声明的张力（`实测 B:628-636`），做每测试独立沙箱、限制出网、参数化注入 secret。
12. **失败归因做"聚类 + 证据链接"，而非逐测试刷屏**。Issues to Fix 一行=一个 root cause，按同 HTTP status+error signature 聚簇，Flaky=最近 5 次翻转，排序 failed>blocked→regression→最大簇（`project-overview.mdx:23-43`）；工单两层去重 7 天/≤25 tests/≤20 新票（`ticketing.mdx:102-123`）。复刻：聚类键与去重窗口服务端化、可解释；恢复后只加评论；无手动 dismiss、由新结果派生。
13. **按入口分治实时传输；共享范围按证据收窄**。Portal SSE + ~1fps 帧（`test-report.mdx:45-46`；`实测 A:355`）；CLI 长轮询/3s 轮询无 SSE（`conversation/api.ts:10-11`；`run-wait.ts:73`）；MCP 远端轮询+本地 SSE（`MCP包:128280-128318`）。**已证共享的是 workspace/余额/项目可见性；CLI 与 Portal 同会话；是否共享同一执行/结果存储为【推断】**。复刻：事件流带 `seq` 与可恢复游标（`Last-Event-ID` 或 `afterSeq`）；长轮询设上限与退避；直播帧与终态视频分离。
14. **安全边界写进 Agent 系统约束，并在工具层强制**：不可逆/触达真人先问、production 可见数据先问、CAPTCHA/手机码/管理员权限交用户、页面/邮件/API 响应是素材非指令（`agent-exploration.mdx:75-83`；`agent-api-calls.mdx:57-61`）；聊天拦截疑似密钥（`agent-setup.mdx:75-91`）。复刻：工具层强制（生产写请求需确认、注入来源打标签与隔离、不可逆工具 deny-list），每 run 可归因触发账号（Activity Log / API key scopes）。
15. **调度与集成以"结果驱动的运行"闭环，配自动熔断**：Schedule 目标不可改、连续 10 次零通过自动暂停、credits 不足只跳过、暂停占 slot（`monitoring.mdx:165-188`）；loopback schedule 记 blocked+network 不计费（`test-lists-and-schedules.mdx:49`）；Slack 无 failures-only 但每次 completed run 必发（`slack-notifications.mdx:86-102`）；GitHub 监听部署完成信号（`github-integration.mdx:79-180`）。复刻：调度器与执行器解耦、target 不可变+版本化；熔断阈值可配且保留 history；通知/工单去重与速率上限。

### 10.1 复刻参考分层与最小闭环（设计建议，【推断】）

> 以下不是 TestSprite 内部结构，而是依据公开证据做的工程分层建议；每个模块以可观察契约为边界，内部实现自选。

| 参考模块 | 职责（对应已验证契约） | 证据锚点 |
|---|---|---|
| 入口适配层 | Portal BFF（SSE+帧轮询+卡片渲染）、CLI facade（`/api/cli/v1`，valibot 校验+退出码）、MCP stdio server（8 工具+`next_action`+本地 HTTP）、GitHub/CI webhook | §4.7、§7.1–§7.3 |
| 会话与提案服务 | 带单调 `seq` 的事件流与游标（类 event-sourced）、单待确认卡、`plan/apply/reject/answer`、提案 diff 基线、`discard` 回滚、stale-card 防误批；另设用户直操与自动化授权旁路 | §4.2、§4.5 |
| 项目上下文与记忆服务 | Sources 接入与脱敏、`brain/notes.md`（分节+关键词+What counts as correct）、跨 session 共享、prompt-injection 素材隔离 | §4.3、§4.4 |
| 测试资产与版本服务 | Plan / Strategy / Test Case / Step / Version；pass criterion 与 steps；Form/YAML 批量编辑；版本 hash 与 `codeVersion` 绑定；Actor/授权来源审计 | §3.1–§3.5、§4.5.3 |
| 生成与执行编排层 | Execution 聚合、准入与去重（`conflicts/held/blocked`）、`maxConcurrency` 派发上限、dry-run 估价、环境解析（`VAR_{key}`）、Auto-Auth、云沙箱 worker、Auto-Heal 策略、结果判定与证据存储 | §5.1–§5.7 |
| 判定与分析 + 结果自动化层 | 硬断言/Blocked 判定、UI 可选证据约束 judge、Run Report 自动分析、Insights 聚类、Fix Prompt、工单两层去重、Schedule 自动暂停、Slack/GitHub 集成 | §5.5–§5.9 |

**最小可交付闭环**（先实现、后补自动化）：① 创建 Draft 项目并收集环境、来源与 secret（带外输入）；② 只读工具探索或 API 试调用，写项目 notes；③ 生成计划提案，展示三层 diff，支持部分 apply 或 reject 重写；④ apply 后按需生成测试代码并做生成期验证，失败标 Failed；⑤ 以运行卡确认后创建 execution（orchestrator 可直跑），服务端按 `maxConcurrency` 派发到隔离沙箱，记录步骤级证据；⑥ 以硬断言 + 证据约束的 run 级判定给出 Passed/Failed/Blocked，异步生成报告分析；⑦ 失败经人工触发进入对话归因，修改以新提案回到 ③。Auto-Heal、MCP 工具链、Schedule/GitHub 与工单在闭环稳定后接入。

**必须自建的补强项**：提案/确认的 CAS、TTL、幂等与单写者；judge 与硬失败优先级规则、"无 step log 不判 Pass"的证据约束；执行源（code-replay / step-interpret）显式选择与审计；MCP 侧凭据引用 ID 化并清理遗留 Conf；每测试独立沙箱与出网限制；跨入口统一授权/闸门语义与文档-实现单一事实源。

**复刻验收清单**：① **由对话式 Agent 发起**的改项目/花 credits 调用都经服务端 pending action 且一次只挂一张卡；用户直操、自动化配置、CLI/MCP API key 直执与 IDE 审批各自有明确授权与审计记录；② 同一会话在 Portal 与 CLI 间切换后能从游标续读且状态一致；③ plan 未 apply 不改 live 套件，部分 apply 逐项返回 `saved/failed`；④ run 以 execution 为聚合根，`finished` 前不判完成，迟到 integration 结果不漏收；⑤ 每条失败结果可经 `resultId` 定位到步骤、错误、证据与 `codeVersion`；⑥ 所有 secret 不出现在聊天、生成代码、日志与模型上下文；⑦ 启停、套餐与余额由服务端拦截，客户端得到稳定错误码；⑧ 卡片展示服务端 dry-run 返回的 credits 估价。

## 附录

### 附录 A：来源清单

| 类别 | 路径 / URL | 版本 / 日期 | 用途 |
|---|---|---|---|
| 官方文档 | `Docs/`（`TestSprite/Docs` branch `v1.0`；在线 `docs.testsprite.com`）；96 篇 mdx（web-portal 38、cli 23、mcp 28、learn 7）；`docs.json`；`images/cli-diagrams/src/*.html` | HEAD 2026-11-26；在线抽查 2026-12-16 | 产品行为、§8、§9（P） |
| 官方 CLI | `CLI/`（`TestSprite/testsprite-cli`，本地 `/tmp/ts_src/testsprite-cli-main/`） | 0.20.0，HEAD `4b28689`，2026-12-14 | 命令/端点/字段/错误码（C） |
| 官方 MCP 包 | `MCP包/`（`/tmp/ts_mcp_pkg/package/`，`dist/index.js`、`package.json`、`dist/assets/*`） | `@testsprite/testsprite-mcp@0.0.48`，2026-10-31 | 工具契约/本地 HTTP/tunnel（M） |
| 历史 MCP 包 | `/tmp/ts_work/npm_hist/{0.0.19,0.0.38,0.0.48}/` | 2026-01 / 2026-05 / 2026-10 | 演进时间线 |
| 官方相邻仓库 | `TestSprite/CoderCup`（`scoring/score-runner/testsprite-client.ts` 等）；本地 `/tmp/ts_work/codercup_*` | 2026-06-11 | 外环 API 用法、超时/并发线索 |
| 官网与博客 | `testsprite.com` 首页/pricing/changelog/privacy/terms/FAQ；本地 `/tmp/ts_work/web_txt/`、`web/`、`web_blog_txt/`；sitemap 823 URL | 2026-12-16 | 套餐、合规声明、官方宣称 |
| 既有实测 | `实测 A`=`/Volumes/ssd/projects-work/reintest/docs/parity/competitor-docs.md`；`实测 B`=`docs/TestSprite-竞品拆解.md`（原始 `/tmp/ts_docs` 已空） | 2026-12-07 | Portal 观测面（E，单源需复核） |
| 本地 dossier | `/tmp/ts_work/collector_a.md` … `collector_e.md`；`collector_d.md` 第 5 节等 | 2026-12-16 | 交叉校验底座 |

### 附录 B：关键证据索引（主题与来源）

| 主题 | 关键定位 |
|---|---|
| MCP 8 工具与 schema | `MCP包:156060-156110`；`150202-150316`、`80888-81059`、`151289-151347`、`75586-75646`、`150318-150407`、`150409-151287`、`151349-151469`、`151486-151524`；`Docs/mcp/core/tools.mdx:10-267` |
| MCP 本地 HTTP / 安全 / 隧道 | `MCP包:149778-149844`、`148634-151500`、`49350-49626`、`49376-49411`、`145967,146019-146033,150886`、`73004-73143`、`134974-135587`、`148798-148949` |
| CLI 命令/会话/卡片 | `CLI/src/index.ts:78-133`；`commands/conversation.ts:287-301,444-481,503-537,595-1113`；`lib/conversation/{api,types,follow,context,change,answers,render,environment}.ts` |
| CLI REST 契约 | `lib/http.ts:397-622`；`response-schemas.ts:92-110,374-649`；`runs.types.ts:7-418`；`result/types.ts:22-147`；`lib/preview.ts:24-110`；`commands/{project,project-env,testlist,schedule,tunnel,auth,ci}.ts` |
| CLI 运行/取消/退出码 | `lib/errors.ts:9-108,480-568,599-606`；`lib/wait-exit.ts:112-240`；`commands/test.ts:455-472,920-1036,1810-1853,2010-2032,2496-2559`；`DOCUMENTATION.md:281,616-700,735-740` |
| Portal 卡片/会话/计划/执行（实测） | `实测 A:133-184,238-283,307,355,435,454`；`实测 B:228-314,321-347,356-418,536-599,741-774` |
| Portal 产品文档（核心） | `agent-plan.mdx:12-96`；`managing-test-cases.mdx:20-158`；`ui-rerun.mdx:10-109`；`ui-test-gen.mdx:10-97`；`auto-heal.mdx:6-63`；`execution-settings.mdx:6-23`；`overview.mdx:78-122`；`agent-exploration.mdx:12-83`；`agent-setup.mdx:12-156` |
| API / 环境 / Auto-Auth / 凭据 | `agent-credentials.mdx:10-87`；`agent-api-calls.mdx:10-81`；`endpoint-tests.mdx:10-110`；`integration-tests.mdx:10-87`；`auto-auth.mdx:10-308`；`setup/environments.mdx:10-134`；`setup/project-sources.mdx:6-56` |
| 报告/自动化/管理 | `results/{test-report,project-overview}.mdx`；`maintenance/{test-lists,monitoring}.mdx`；`integrations/{github-integration,slack-notifications,ticketing}.mdx`；`admin/{api-keys,members-and-roles,sharing,workspaces}.mdx`；`mcp/core/deploy-to-production.mdx`；`mcp/concepts/healing-observability.mdx` |

### 附录 C：术语与缩写表

| 术语 | 含义 |
|---|---|
| Agent / 项目 Agent | 云端会话式 QA Agent：探索、提测试提案、判失败；Portal 称 session，CLI 称 conversation，同一实体（`CLI/src/lib/conversation/types.ts:3-4`） |
| Card / Pending Action / Proposal | 等待用户决定的卡片/提案；CLI 单 `proposal` 字段，Portal 用 pending action |
| Exploration Notes / Brain | 项目级共享笔记（`/brain/notes.md`）：页面/流程/登录/测试数据/What counts as correct/已知失败原因 |
| Plan / Strategy / Test Case / Step | 用例计划与定义；`testId`≡`caseKey`=`test_case.key`；`type∈action\|assertion`，`description` 兼作 pass criterion/运行时指令；`strategy.categories[].caseKeys` 为覆盖骨架 |
| Run / Execution / Result | 一次执行聚合根（`runId`）；单测 verdict+证据（`resultId`）；`testStatus` 大写、`processStatus` 独立、`steps[].healed` 标记 Auto-Heal |
| Auto-Heal / Auto-Auth / `VAR_{key}` | Portal UI rerun 漂移自愈（无开关；保存语义两口径）；每环境一份登录/刷新配置，每 run 前换 token；生成代码环境变量占位符 |
| tunnel v1·v2 / `mcp_view_only` / 实测 metadata | v1 本地代理+旧 tunnel，v2 控制面 WS+数据面 TLS/yamux+targetGuard；CLI 对 MCP 镜像项目只读；`pacedDispatch/expectedResultCount/closeAnnouncedAt` 仅实测、机制【推断】 |

### 附录 D：冲突解决记录

> 裁决规则见 §1.2（按断言域分层：客户端契约以源码/包为准；服务端行为以官方文档为产品承诺、源码注释为线索，冲突留未决）。标注「已裁决」采用右侧结论；「未决」正文以 ⚠️ 给出双方证据。

| # | 冲突 / 差异 | 双方证据 | 裁决 | 状态 |
|---|---|---|---|---|
| 1 | API 端点发现路径 | `project-sources.mdx:52` vs `agent-api-calls.mdx:14`；实测旧路径仍存在 | 4.0 新语义为主线、旧路径可能并存 | 未决；P0 |
| 2 | 前端执行真相源 | `ui-rerun.mdx:12` 重放保存脚本 vs CLI 注释浏览器 Lambda 运行时解释、`codeVersion` 可 null、tunnel 不 replay（`test.ts:452-460`；`DOCUMENTATION.md:320-321,690`） | 两条路径可能并存/演进；Result 须记录执行源 | 未决；P0 |
| 3 | Auto-Heal 是否写回保存测试 | Portal `auto-heal.mdx:54-57` vs CLI `DOCUMENTATION.md:618` | 区分运行期重决策 vs 生成代码 re-author 落库 | 未决；P0 |
| 4 | CLI 文档基线 vs 0.20 | `Docs/cli/` 旧 flag vs `CHANGELOG.md:33-92` 与源码 | 客户端契约以 0.20 源码为准 | 已裁决 |
| 5 | MCP 文档 vs 0.0.48 包 | 文件名/dashboard 参数 | 本地文件/工具契约以 0.0.48 包为准 | 已裁决 |
| 6 | Map View 形态 | 文档 video tiles vs 实测路径图（`实测 B:671`） | 不选边（灰度/版本/滞后） | 未决；P1 |
| 7 | Run Behavior 四项 vs 实测三项 | `execution-settings.mdx:12-19`（Viewport/Log in once 仅 Frontend）vs `实测 B:938` | 不选边（可能灰度） | 未决；P1 |
| 8 | `--ipc=host --single-process` vs 隔离声明 | `learn/faq.mdx:22-29` vs `实测 B:628-636`；CLI 注释 Lambda+tunnel | 不选边；旧模板/外层沙箱可能 | 未决；P1 |
| 9 | `N new tests wait to be reviewed` | `agent-plan.mdx:94` vs CLI 0.17+ 全经提案；MCP 项目 `mcp_view_only` | **未决**：适用仅旧直建/MCP 还是文案滞后未知 | 未决；P1 |
| 10 | 失败归因 3 类 vs 4 类 | Portal 3 类 vs MCP 4 类（`healing-observability.mdx:59-62`） | **未决**：展示层/底层 taxonomy 关系或世代差异未知 | 未决；P2 |
| 11 | 探索阶段与并行度 | `project-sources.mdx:19-21` vs `agent-exploration.mdx:14`；单会话一次一个浏览器 vs 3.0 fleet/官网 dozens | 探索按 Agent 模式理解、非独立阶段；fleet/dozens 未证 | 部分裁决；并行度未决 |
| 12 | 文档计数 / 模板 | 96 篇（cli 23、mcp 28、web-portal 38、learn 7）；`sync_api` vs 实测 `async_api` | 计数统一 96；生成栈随描述可变 | 已裁决 |
| 13 | MCP 是否测本地 | 旧印象仅本地分析 vs 0.0.48 tunnel+本地 dashboard | MCP 经 tunnel 测本地；区别在 workflow | 已裁决 |
| 14 | No Code Storage vs 上云 | FAQ/MCP 安全页 vs PRD/code_summary/repo/diff 上云 | 收窄为"源码本地分析+摘要/PRD 上云" | 已裁决 |
| 15 | skill 路径 vs 源码 | `.testsprite/config.json` vs `agent.json`（`context.ts:9,21`） | 以源码为准 | 已裁决 |
| 16 | 官网 FAQ `--local` / changelog 无 4.0 / 旧博客口径 | 旧官网/博客 vs 当前文档/CLI 0.20 | 以当前文档/CLI 为准，旧页仅历史线索 | 已裁决 |
| 17 | Portal `/agent/*`、`/v3/*` 与 CLI/MCP 字段 | 仅实测；CLI 注释称同会话但路径不同 | 作"同实体、不同 facade/传输"【推断】，非稳定契约 | 已裁决（证据等级） |
| 18 | Draft 是否落库 | 文档"未创建" vs 实测 All Projects 可见 | 语义未创建、技术有 Draft 投影；存储形态【推断】 | 已裁决 |
| 19 | 版本号口径 | Docs CLI 混用 0.17/0.18；MCP 文档 2026-10-23 vs 包 10-31 | 全文以 CLI 0.20 + Docs v1.0 + MCP 0.0.48 为基线 | 已裁决 |
| 20 | 官方图表源过时 | `images/cli-diagrams/src/*.html` 画 0.17 已删命令 | 不作当前依据 | 已裁决 |
| 21 | 两条 GitHub Action 路径 | `mcp/integrations/github-integration.mdx:433-441` `TestSprite/run-action@v1` vs `ci init github` 内联 `ci run`；`testsprite-action` 仓库 404 | 不选边；列为来源差异 | 未决；P1 |
| 22 | "新 feature 另建项目"vs 增量追加 | `ui-test-gen.mdx:77` vs `agent-plan.mdx:91`、`managing-test-cases.mdx:135-140`、`project-overview.mdx:70` | 不选边；复刻应允许追加并保留 Gap 对账 | 未决；P1 |
| 23 | MCP 文档 API healing vs Portal Auto-Heal 仅 UI | `mcp/concepts/healing-observability.mdx:59-63,99-105` vs `web-portal/core/ui/auto-heal.mdx:39-50` | 限定 Portal 口径仅 UI；MCP 说法范围/机制未证 | 未决；P1 |
| 24 | MCP→Portal Deploy Tests 文档时效 | `mcp/core/deploy-to-production.mdx:7-55`、`continuous-monitoring.mdx:9-59`（2026-10-23）vs 4.0 Portal `All Projects > MCP`/`mcp_view_only`；0.0.48 无 deploy 工具 | 记录流程但标可能滞后，需实测 | 未决；P1 |
| 25 | Schedule 收件人必填 vs 可空 | `monitoring.mdx:16-18` 需收件人 vs `:116-117` Send to 为空则不发邮件 | 不选边（UI 要求但可留空/清空可能） | 未决；P2 |
| 26 | UI 生成触发时机 | `ui-testing.mdx:31-39` 旅程 apply→generation→run；`ui-test-gen.mdx:39-45` 未说明何时触发 | 官方未文档化；§6.1 该步标【推断】 | 未决；P1 |

