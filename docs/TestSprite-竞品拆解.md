# TestSprite 竞品拆解：功能地图与关键技术实现

> 调研时间：2026-12-07
> 调研方式：官方文档 93 页 + 登录态深度试用（Web Portal 真实项目/草稿项目）+ 浏览器抓包（API/SSE/响应体）+ 前端 JS bundle 静态分析
> 标注：**【确认】**= 文档明写、UI 可见、抓包响应或前端代码直接证实；**【推断】**= 由多处证据合理推导，未直接看到后端实现。
> 校验：报告经过证据审计、架构审查、完整性审查三轮交叉验证；blocking/important 问题已修正（如"代码生成非确定性"、"闸门只覆盖 TestSprite 写操作"、"ts_commit 提案通道未定"），并补充 §11.2 生产化注意事项。

**目录**：0 一页结论 · 1 定位 · 2 功能地图 · 3 领域模型 · 4 技术架构 · 5 对话式建项目 · 6 测试计划生成 · 7 UI 执行/取证/Auto-Heal · 8 API 测试 · 9 运行/分析/报告 · 10 自动化与集成 · 11 平台/安全/计费 · 12 设计模式 · 13 优劣势与启示 · 14 证据/未解问题 · 15 一句话回答

---

## 0. 一页结论

**TestSprite 是什么？**
一个 AI 驱动的端到端测试平台。它把"测试"包装成一个加入项目的 **QA Agent**：你用自然语言告诉它测什么，它自己去探索真实应用、写测试计划、生成可执行的 Playwright / requests 代码、在云端跑、对失败做归因，并通过 CI/定时任务持续回归。核心卖点是 **no test code、spec-driven、计划可审、结果可回放**。

**它的产品闭环（6 步）：**
1. 对话创建项目（URL + PRD/仓库/测试账号）
2. Agent 探索（UI 用云浏览器，API 发真实请求）
3. 生成测试计划（按 use case 分组，自然语言步骤）
4. 人工审阅/编辑 → Apply → 生成代码并执行
5. 逐条判定 Passed / Failed / Blocked，AI 归因（应用错 / 测试错 / 环境阻塞）
6. 自动回归（GitHub PR、定时 Schedule、Test List），Slack/Jira/Linear 通知

**技术架构一句话：**
> **LLM 产出提案性 artifact（计划、代码、判定、分析）；确定性服务负责校验、提交、执行、计量。所有 TestSprite 项目/计划/运行/密钥写入和 credits 花费经过 typed tool + 人工确认闸门；执行面（队列、云沙箱、SSE、结果聚合）是确定性的。**

注意：代码生成与 AI judge 本身是 LLM 驱动的、非确定性的，不属于"确定性执行面"；它们的产物需要生成后验证/版本固定。

**最值得学的三点：**
1. **对话即控制平面**：Agent 不是"聊天机器人"，而是一个能调用 `create_project` / `ts_commit` / `ts_run` / `ts_secret` 等业务工具的编排器；UI 是会话事件流的投影。
2. **副作用闸门（pending action）**：Agent 可以自由读/探索/起草，但 **TestSprite 项目/计划/运行/密钥写入与 credits 花费**（创建项目、改计划、发起运行、写密钥、连集成）必须弹卡片等用户确认。这解决了"AI 自动改平台数据"的信任问题；被测应用的真实写操作（如 `ts_api_try` 的 POST/DELETE）由另一套策略约束，不过闸门。
3. **计划与代码分离**：用例是自然语言 action/assertion + pass criterion，代码是按需生成、可重新生成、带 `@@ts-step` 映射的产物。计划可审、可 diff、可人改；代码可替换、可导出。

**最大风险/软肋：**
- 多真相源（plan / generated code / recorded steps / actual steps）会漂移，靠 Auto-Heal 与 "Always use planned steps" 兜底；
- LLM 生成不确定，存在生成失败/误判；官方笔记里甚至出现"某条 PASS 没有 step log，视为不可靠"的自我警告；
- 依赖 credits 与模型供应商，成本不透明；
- 文档在 API 发现路径上存在自相矛盾（见 §14）。

---

## 1. 竞品定位：它到底解决什么问题

### 1.1 目标用户与痛点

| 用户 | 痛点 | TestSprite 的承诺 |
|---|---|---|
| 开发者 | 写 E2E 样板代码、维护选择器、跑一次太慢 | 零测试代码，几分钟得到真实浏览器里的回归结果 |
| QA 团队 | 手工用例多、回归靠人、脚本脆 | Agent 从实时应用派生计划，持续跑、自动修 |
| 工程负责人 | 发布前不知道质量、失败无法归因 | 可复现报告、按根因分组的失败、severity/priority |
| 平台/DevOps | 测试与 CI/CD 割裂 | GitHub App、PR 评论、merge gate、定时任务 |

### 1.2 与同类产品的差异

TestSprite 同时踩了三条线：

1. **AI 测试生成（如 Testim/Mabl/Applitools 的 AI 能力）**：但 TestSprite 更强调"Agent 加入项目、用对话完成一切"，且计划是自然语言、可审阅的。
2. **录制回放（Playwright/Cypress 生态）**：TestSprite 生成的是标准 Python + Playwright / requests 代码，可导出到 GitHub，不锁定专有 DSL。
3. **Coding Agent 的验证器（MCP/CLI）**：它把自己嵌进 Cursor/Claude Code 的工作流，让 coding agent 在改完代码后调用外部 E2E 验证。

一句话定位：**"给 AI 编码时代的外置 QA 工程师 + 可审计的 E2E 回归基础设施"**。

### 1.3 三个入口，同一后端

| 入口 | 形态 | 主要场景 |
|---|---|---|
| Web Portal | Next.js 工作台 | 团队共享项目、计划审阅、运行/报告、集成 |
| CLI | `testsprite` 命令 | 终端/CI、本地 localhost 隧道、coding agent 调用 |
| MCP Server | 8 个 MCP 工具 | Cursor/Claude Code 在 IDE 内触发测试、读结果、改用例 |

【确认】三者共享同一套 **project / test-plan / execution / result 数据面与云执行**；但**不共享同一个 Agent 编排器**：Portal 与 CLI 共享项目 Agent 会话（CLI 的 `plan/status/reply/apply/reject` 操作同一 conversation + pending action），MCP 则由 IDE 里的 coding agent 用 8 个工具编排、本地代码分析后回云执行。不要把"同一后端"理解为"同一 Agent 实现"。

---

## 2. 功能地图（按模块）

| 层 | 模块 | 关键功能 |
|---|---|---|
| 账户/组织 | Workspace | 多 workspace、邀请、角色（Viewer/Member/Admin/Owner）、计划/用量/计费/API Keys |
| 项目 | Project | UI/API 二选一、Draft→Created、环境、Sources、Run Behavior、Test Files、GitHub Action、通知/工单 |
| 对话 | Agent Session | 多 session、私有对话、共享项目记忆、模型选择、tokens/credits、`/` 命令、卡片确认、中断/恢复 |
| 上下文 | Sources | PRD/文档、代码仓库、Jira/Linear Issue、设计稿/Figma、爬取页面、Agent 探索、测试夹具、API 文档/发现 |
| 探索 | Exploration | UI 实时云浏览器（Live/Last seen/screenshot/as agent reads it）、步骤流、Pages Opened、Code、Notes；API Calls 列表 |
| 计划 | Plan | 按 use case 分组、优先级、自然语言步骤、proposal/diff、Apply Only / Apply and Run、批量编辑（Form/YAML） |
| 用例 | Test Cases | Planned/Generated/Running/Passed/Failed/Blocked、搜索/筛选/排序、单条/批量运行、加入 Test List |
| 生成 | Codegen | Python + Playwright（UI）/ requests + pytest（API）、生成后验证、状态流、代码只读/可导出 |
| 执行 | Run | 云沙箱、并发、环境/凭据、逐步截图 + HTML snapshot + 视频、live frame 流、SSE 状态 |
| 取证 | Replay/Map | Step-by-step Replay、Screen recording、Map View（实测为页面路径图 + 测试轨迹，文档描述为视频 tile 分组）、List View |
| 自愈 | Auto-Heal | UI 漂移时重决策并恢复；真实 bug 仍失败；不改写保存的测试 |
| 分析 | Report/Insights | 自动 AI 分析、pass rate、失败按 root cause 分组、fix prompt、qualityScore、趋势、覆盖 Gap、Activity Log |
| 自动化 | Test List/Schedule | 跨项目用例集合、hourly/daily/weekly/monthly、时区、邮件、Active/Paused |
| 集成 | GitHub/Slack/Jira/Linear | 部署事件触发、URL 模板、PR 评论原地更新、merge gate；Slack 摘要；工单去重/回写 |
| 平台 | 计费/安全 | credits、套餐、feature flags、加密凭据、沙箱隔离、PostHog/Intercom |

### 2.1 模块 → 技术方案速查

| 模块 | 背后技术方案（一句话） |
|---|---|
| 对话 Agent | 事件溯源 session（seq/lastSeq）+ SSE（AI SDK 风格 data 流：tool_call_streaming_start/delta/result）+ LLM tool-use 循环 |
| 副作用控制 | typed custom tools + pending action 闸门；confirm 可带 overrides，一次一张卡 |
| 对话式建项目 | `AskUserQuestion` 结构化问卷 → `create_project` 提案 → 人工确认 → `POST /v3/project` 确定性落库 |
| 项目记忆 | `/brain/notes.md` markdown，按主题+keywords 分节，跨 session 注入/检索 |
| 测试计划 | Resource 多模态输入 → `strategy-parse` / `test-strategy` → use case + NL action/assertion cases |
| 计划审阅 | proposal 与 live plan 分离；前端三层 diff（计数/用例/步骤词级）→ `apply-plan-edits` |
| UI 代码生成 | LLM + 固定 Playwright 脚手架；`@@ts-step` 行级映射；生成后验证，失败不进套件 |
| UI 执行 | 云沙箱 Chromium；每步截图 + HTML snapshot + 视频；`latest-frames` 增量帧轮询 |
| 判定 | Playwright 断言 + AI judge 对照 pass criterion 双层 |
| Auto-Heal | 重跑时在 live DOM 上下文重新决策定位/步骤；不改保存的测试 |
| API 测试 | `discover-apis` / Agent 真实试调用 → requests+pytest；集成链识别跨端点 handoff |
| Auto-Auth | 每环境一份 refresh 配置，运行前换 token；服务端注入，Agent 不见 secret |
| 运行编排 | execution 聚合根 + expectedResultCount/closeAnnouncedAt + 队列/并发 + SSE |
| 失败分析 | 运行关闭后租约队列认领 analyze；LLM 产出根因分组/qualityScore/fixPrompt |
| 自动化 | Test List（跨项目，可能按项目扇出）+ Schedule cron + GitHub App 部署事件 + Slack/Jira/Linear 扇出 |
| 三层入口 | Portal/CLI 共用 Agent 会话；CLI 用 workspace API Key + tunnel；MCP 用 8 tools 本地分析+云执行 |

---

## 3. 领域模型与生命周期

### 3.1 实体关系（简化）

```mermaid
flowchart LR
  W[Workspace] --> P[Project UI/API]
  P --> S[Agent Session]
  P --> B[Brain / Exploration Notes]
  P --> R[Sources / Resources]
  P --> E[Environment]
  P --> TP[Test Plan: categories + cases]
  TP --> TC[Test Case: NL steps + pass criterion]
  TC --> CG[Generated Code: testCodeId]
  P --> X[Execution / Run]
  X --> RES[Test Result]
  RES --> AR[Analyze Report]
  P --> L[Test List]
  L --> SCH[Schedule]
  P --> GH[GitHub Trigger]
```

### 3.2 关键对象与字段（实测/文档）

**Project**：`id/name/type(frontend|backend)/status(draft)/createdFrom/creator`；`environments[]`；`execution settings`；`instructions`（Extra Instructions，Agent 每次探索/写用例/运行时都遵守）。

**Environment**：`id/name/url/config/auth/testAccount`；`custom variables` 以 `VAR_{KEY}` 注入测试；后端可按 endpoint 覆盖 credential/header；一个 Active 环境。

**Test Case**（实测 `/v3/project/{id}/test-plan`）：
```json
{
  "caseKey": "23907bd7-...", "slug": "LOCALIZATION-007",
  "title": "...", "description": "...",           // 运行判定依据 / pass criterion
  "steps": [{"type":"action","description":"..."},
            {"type":"assertion","description":"..."}],
  "priority": "High|Medium|Low",
  "category": "Localization", "categorySlug": "localization",
  "isIntegration": false, "version": "v1.0",
  "hash": "ccb2c1e8...", "testCodeId": "a4e2140d-...",
  "testStatus": "PASSED", "processStatus": "Idle",
  "statusByEnvironment": [{"environmentId":"...","testStatus":"PASSED",...}],
  "results": [{"resultId":"...","testStatus":"PASSED","environmentId":"..."}]
}
```

**Strategy / Plan**：`categories[]`（slug/name/description/caseKeys/subFeatures/references）+ `integrations[]` + `status` + `useCaseFlow`；`proposedTestCases[]` 是待确认提案；`proposedTestCasesOrigin` = platform/agent。

**Session**：`id/orgId/userId/projectId/title/status/stopReason/model/lastSeq/usage{tokens,credits}`；事件 `seq` 单调递增，`user.message` / `agent.message` / `testsprite.portal_message` / tool_call / tool_result。

**Execution**：`executionId/type/trigger/testExecutionStatus/metadata/stats/analyzeStatus/analyzeResult`；`metadata` 含 `analyze.attempts/lastClaimedAt/staleReclaims`、`testIds[]`、`pacedDispatch`、`expectedResultCount`、`closeAnnouncedAt`。

### 3.3 测试生命周期

```mermaid
flowchart LR
  A[Tell the agent] --> B[Setup: project/env/auth]
  B --> C{UI or API?}
  C -->|UI| D[Explore in cloud browser]
  C -->|API| E[Call API for real]
  D --> F[Propose plan]
  E --> F
  F --> G[Apply & Run]
  G --> H[Review: Passed/Failed/Blocked + AI triage]
  H --> I[Notify/Ticket]
  H --> J[Iterate: edit/heal/re-run]
  J --> F
```

关键设计：**"探索"不是一个一次性阶段**。Agent 在需要时会重新探索（新功能、失败定位），计划不是固定流水线产物。

---

## 4. 技术架构总览

### 4.1 四个平面

```mermaid
flowchart TB
  subgraph Control[控制面]
    UI[Next.js Portal] -->|POST messages| AG[Agent Orchestrator]
    AG -->|SSE events| UI
    AG -->|typed tools| GATE[Pending Action Gate]
    GATE -->|confirm| DOM[Domain APIs /v3]
  end
  subgraph Plan[计划面]
    SRC[Sources/Resources] --> STRAT[Strategy / Plan Store]
    STRAT --> CASE[Test Cases]
  end
  subgraph Exec[执行面]
    CASE --> GEN[Codegen Workers]
    GEN --> Q[Execution Queue]
    Q --> SBX[Cloud Sandbox: Playwright / requests]
    SBX --> ART[S3 Artifacts: screenshots/video/HTML]
    SBX --> SSESTREAM[Execution SSE]
  end
  subgraph Analyze[分析面]
    SSESTREAM --> AN[Analyze Worker: lease/claim]
    AN --> RPT[Report / qualityScore / fixPrompt]
  end
  DOM --> Plan
  Q --> Exec
```

### 4.2 技术栈证据

| 层 | 技术 | 证据 |
|---|---|---|
| 前端 | Next.js App Router + React + Tailwind + Radix/shadcn | `_next/static/chunks/app/...`、RSC `?_rsc=`、`self.__next_f`、`--tw-*`、dialog/combobox 组件 |
| 前端数据 | SWR 风格 hooks + 乐观更新 | `revalidateOnFocus`、`refreshInterval`、`mutate`、`optimisticData/rollbackOnError` |
| 前端实时 | SSE（fetch + ReadableStream） | `Accept: text/event-stream`、`getReader()`、`/agent/sessions/{id}/stream`、`/v3/execution/{id}/stream` |
| 认证 | AWS Cognito + Google OAuth | `cognito-idp.us-east-1.amazonaws.com` 与 `cognito-identity.us-east-1.amazonaws.com`、Google 头像 |
| API | Node.js / Express | 响应头 `x-powered-by: Express`、`x-request-id`、CORS 限定 |
| 存储 | S3 预签名直传 | `/agent/sessions/{id}/files`、`/v3/project/.../document/upload-url`、XHR PUT |
| 观测 | PostHog + Intercom + Rewardful | `/ingest/`、`posthog-recorder`、`widget.intercom.io` |
| 模型 | Claude Opus 5.5 默认；Fable 5.1 / Haiku 5.5；GPT 预告 | bundle 模型清单，默认 `claude-opus-5-5` |

### 4.3 关键 API 面（实测/前端代码）

**Agent（对话）**
```
POST   /agent/sessions
GET    /agent/sessions?projectId=
GET    /agent/sessions/{id}
PATCH  /agent/sessions/{id} {title}
DELETE /agent/sessions/{id}
POST   /agent/sessions/{id}/messages
GET    /agent/sessions/{id}/messages?limit
POST   /agent/sessions/{id}/interrupt
POST   /agent/sessions/{id}/files
GET    /agent/sessions/{id}/outputs
GET    /agent/sessions/{id}/outputs/{path}
GET    /agent/sessions/{id}/stream            # SSE
GET    /agent/sessions/{id}/browser/live
POST   /agent/pending-actions/{id}/confirm
POST   /agent/pending-actions/{id}/reject
GET    /agent/pending-actions/{id}
POST   /agent/projects/{id}/sign-in-plan
GET    /agent/projects/{id}/brain
```

**领域（/v3）**
```
POST   /v3/project
GET    /v3/project/{id}
PATCH  /v3/project/{id}
POST   /v3/project/{id}/test-strategy
POST   /v3/project/{id}/strategy/append-tests
POST   /v3/project/{id}/strategy/append-tests/confirm
GET    /v3/project/{id}/test-plan
POST   /v3/project/{id}/test-case/apply-plan-edits
POST   /v3/project/{id}/test-case/move
POST   /v3/project/{id}/test-case/batch-delete
GET    /v3/project/{id}/env
GET    /v3/project/{id}/execution-settings
GET    /v3/execution?projectId=
GET    /v3/execution/{id}
GET    /v3/execution/{id}/stream              # SSE
POST   /v3/execution/{id}/analyze
POST   /v3/discover-apis
POST   /v3/strategy-parse/upload-url
POST   /v3/strategy-parse
GET    /v3/strategy-parse/{jobId}
```

**资源**
```
POST /v3/project/{id}/resource/codebase {githubRepoId}
POST /v3/project/{id}/resource/crawled-pages {environment}
POST /v3/project/{id}/resource/agent-web-exploration {environment,instruction}
POST /v3/project/{id}/resource/design {url,selectedPageIds}
POST /v3/project/{id}/resource/design/{rid}/reprocess
POST /v3/project/{id}/resource/ticket {linearProjectId}
POST /v3/project/{id}/resource/document/upload-url
GET  /v3/project/{id}/resource/{rid}/latest-frames?limit&since
POST /v3/project/{id}/export/github
```

### 4.4 事件模型

前端 bundle 中确认的消息 part / 事件类型：

- part：`tool_call {toolCallId,toolName,args}`、`tool_call_streaming_start`、`tool_call_delta {argsTextDelta}`、`tool_result {toolCallId,result}`
- 事件：`agent.message`、`agent.tool_use`、`agent.custom_tool_use`、`agent.tool_result`、`agent.mcp_tool_use`、`agent.mcp_tool_result`、`agent.model`、`agent.session`、`agent.tab`、`agent.local`、`agent.chat`、`agent.panel`、`agent.setup`、`testsprite.portal_message`、`testsprite.out_of_credits`

会话状态对象（bundle）：
```js
{ items:[], status:null, stopReason:null, usage:null, lastSeq:0, files:{}, actions:{} }
// files: agent 工作区写/编辑的文件；/brain/notes.md 为项目记忆
```

**流协议细节（bundle 确认）**：Agent SSE 不是裸 JSON，而是复用了 **AI SDK 风格的 data-stream 协议**：`tool_call_streaming_start`（code `b`）、`tool_call_delta`（code `c`，`argsTextDelta`）、`tool_result`（code `a`），以及 `finish_step` / `finish_message` / `usage(completionTokens,promptTokens)`。服务端再把这层 part 包进带 `seq` 的 agent 事件。所以前端可以用流式 UI 原语渲染工具调用，同时保留自己的事件溯源语义。 【确认（协议形状）】

这解释了"关掉页面回来还在"：**会话是事件溯源的，客户端保存 `lastSeq` 作为本地高水位；`status + stopReason=requires_action` 表示等待用户确认/回答。** 注意：抓到的 `/stream` 没有 `since`/`Last-Event-ID` 参数，`lastSeq` 是否作为服务端续传游标**未被证实**；更可能是重连后先拉快照/历史，再按 seq 去重。

**事件分层建议（复刻时）**：token 级 `text delta` / `tool_call_delta` 是瞬态的，不应进 durable seq（否则存储膨胀、重放半截参数）；应分三层：transport parts（瞬态，按 toolCallId 合并）、durable domain events（message/tool_use/tool_result/portal_message，带 seq）、ephemeral UI control（tab/panel/model/out_of_credits，历史回放时抑制）。本次 bundle 只证明 part 解析器存在，未证明线上 SSE 的嵌套方式。 【推断】

---

## 5. 核心机制 A：对话式创建项目怎么实现

### 5.1 端到端时序

```mermaid
sequenceDiagram
  participant U as User
  participant UI as Next.js Chat UI
  participant A as Agent Orchestrator
  participant T as Tool Runtime
  participant G as Pending Action Gate
  participant D as Domain API (/v3)

  U->>UI: "测试 https://app 的登录与结算"
  UI->>A: POST /agent/sessions/{id}/messages
  A->>A: LLM 读取 brain/notes + 工具定义
  A-->>UI: SSE: tool_call(bash/web_fetch/browser) → tool_result
  A->>UI: SSE: tool_call(AskUserQuestion){questions[]}
  U->>UI: 选择：非生产 / 需要登录 / 无 PRD
  UI->>A: POST messages {answers}
  A->>T: tool_call(create_project){name,type,env,auth,sources}
  T->>G: 有副作用 → 创建 pending action
  G-->>UI: SSE: agent.custom_tool_use → 卡片 "Ready to create"
  U->>G: POST /agent/pending-actions/{id}/confirm
  G->>D: POST /v3/project {...}
  D-->>G: projectId
  G->>A: tool_result(projectId) + 恢复 agent loop
  A-->>UI: SSE: "Created ..." / 继续探索
```

> 说明：`confirm → POST /v3/project → 回填 tool_result` 这条链是根据文档 + UI 行为拼出的**【推断】**；前端确实有 `createV3Project` 封装，但 pending-action 服务端 handler 的内部调用未直接抓到。

### 5.2 关键实现点

**(1) 会话是"事件日志 + 状态机"，不是普通聊天记录。**
- 每条事件有 `seq`；`GET /messages?limit` 分页取历史；`GET /stream` 从游标续传。
- `stopReason=requires_action` 是暂停点：Agent 发起了一个需要人确认的 custom tool。
- UI 的"Finished in N steps"、"Waiting for you · N steps" 都是事件流的折叠视图。

**(2) Agent 运行在带工作区的沙箱里，不只是聊天。**
- 工具集（bundle 确认）：`read/grep/glob/write/edit/web_fetch/web_search/bash` + 浏览器/探索类 MCP 工具 + TestSprite 领域工具。
- 它能读代码、搜代码、写文件、跑命令；`/brain/notes.md` 是项目级共享记忆文件，`write/edit` 工具会实时更新会话的 `files` 状态。
- 实测草稿项目里，Agent 先执行 "Running a command"（`bash`）再提问，说明它先做轻量侦察而不是直接问。

**(3) 结构化提问 `AskUserQuestion` 是"工具"，不是提示词技巧。**
```json
{
  "questions": [{
    "question": "https://example.com 测试时需要登录吗？",
    "header": "登录",
    "options": [
      {"label": "无需登录 (Recommended)", "description": "公开页面，直接访问即可测试"},
      {"label": "需要账号登录", "description": "之后通过安全卡片提供测试账号"}
    ],
    "multiSelect": false
  }]
}
```
- 前端把多题渲染成 Tab 向导（登录/环境/资料），支持推荐项、说明、自由文本、Next/Back/Submit。
- 答案以 `answers` 回传，Agent 拿到的是结构化值，直接用于 `create_project` 参数，减少多轮歧义。
- 实测三问：是否需要登录、是否生产环境（只读 vs 可操作）、是否有 PRD/WCAG 标准。

**(4) TestSprite 项目数据的写操作走 `pending action` 闸门。**
Agent 可以自由读/探索/起草，但以下 5 个工具必须人工确认（bundle 中 `new Set([create_project, ts_commit, ts_run, ts_secret, ts_connect])`）：
| 工具 | 语义 | 卡片 |
|---|---|---|
| `create_project` | 创建项目/环境 | Ready to create |
| `ts_commit` | 提交变更（不限于计划；kind 可为 project/environments/schedules/test-cases/docs/fixtures） | N changes to ... |
| `ts_run` | 发起运行 | Ready to run N tests |
| `ts_secret` | 请求密码/Token | 以 secret 命名的卡片 |
| `ts_connect` | 连接 GitHub/Jira/Linear | Connect ...? |

`AskUserQuestion` **不是**确认闸门：它走"问题卡片"（Waiting for your answer），答案以 `answers` 回传，不需要 confirm/reject。确认接口支持 `overrides`：用户可以在确认时改参数（例如改项目名/环境），而不是拒绝重来。

**闸门边界（重要）**：
- `ts_api_try` 会对被测 API 发**真实**请求（POST 可创建、DELETE 可删除数据），但它**不在**确认集合里；其安全依赖 Agent 的策略约束（生产环境创建可见数据前先问、不做不可逆操作）。因此"所有副作用"的说法不成立——实际保证是"**TestSprite 项目/计划/运行/密钥写入与 credits 花费**被门控，被测应用的副作用由独立策略治理"。
- `ts_inbox`（读托管邮箱验证码）、`ts_dump`、`ts_to_testlist`/`ts_from_testlist` 也不弹确认卡；`ts_hand_over` 不弹卡，但改变浏览器控制权，UI 用 "Your turn in the browser" 状态表达。

**(4.1) Agent 不自动订阅运行结果。**
`ts_run` 确认后由确定性代码启动 run，`tool_result` 只返回 `executionId`；Agent 不会自动看结果，也不会在每轮运行后烧 token。用户必须点 "Have the Agent Look" / "Find the Cause" / "Find a Fix"，前端把动作编码成 `testsprite.portal_message`（携带 `action.kind=triage_run`、`runId`、`report{total,failed,passed,blocked}`），再以 `user.message` 的文本 `<testsprite-action kind="triage_run"/>` 注入对话，Agent 才去拉报告并逐条判定。这样"按钮"和"对话"是同一事件流，可回放、可审计。 【确认】

**(5) "Draft 项目"是产品语义，不是数据库事务。**
- UI 在确认前显示 "Draft" 徽标、Setup tab "{name} · proposed, not created"。
- 文档说 "Nothing is created until you click Create Project"，但 Draft 已能在 All Projects 列出；因此更准确地说：**确认前已存在一个 Draft 记录/投影，确认后转 Created**。它是预建数据库行还是前端虚拟条目，本次未证实。
- 这样 Agent 可以在不产生正式项目副作用的情况下反复修改方案。

**(6) 项目记忆（Brain）是跨 session 的长期上下文。**
`GET /agent/projects/{id}/brain` 返回 markdown notes，实测结构：
```md
# orz.md AI Novel Writer (Pagekin) — notes
## App parts (keywords: pagekin, orz.md, structure)
- ...
## Language switching findings (keywords: i18n, language, 中英文, switch) — explored 1st conversation
- ...
## Known causes of failure / run learnings (keywords: triage, run, flaky)
- Run d119bebc ... LOCALIZATION-002 failed = real bug ...
## What counts as correct
- 用户说：非生产、无需登录、无 spec，按常规经验判断
```
- 每节带 `keywords:`，明显是为检索/召回设计；新 session 从这份 notes 起步，避免重新探索。
- 同一份内容在 Setup→Outputs→Brief 与 Exploration→Notes 展示。
- Session 私有，但写入项目的 notes 团队共享。

**(7) 失败/中断可恢复。**
- `POST /interrupt` 中断当前 agent 回合；SSE 断线重连；`lastSeq` 作为客户端游标（服务端续传参数未证实）。
- 卡片一次只等一张；拒绝后 agent 会问"要改什么"。
- 会话列表显示 `status/stopReason`，所以刷新后能精确恢复"等你回答"而不是重放。

### 5.3 后端 Agent 循环的伪代码（由事件/工具行为推断）

```python
# 会话事件流是事实源；LLM 只产出 tool_call
def on_user_message(session, msg):
    log.append(session.id, "user.message", msg)
    run_agent_loop(session)

def run_agent_loop(session):
    while True:
        resp = llm.stream(
            context = session.events + project.brain_notes + selected_sources,
            tools   = BUILTIN_TOOLS + TESTSPRITE_TOOLS,
        )
        for part in resp:
            if part.type == "text":
                log.append(session.id, "agent.message", part)
            elif part.type == "tool_call":
                if part.toolName in GATED:          # create_project/ts_commit/ts_run/ts_secret/ts_connect
                    action = pending_actions.create(session, part)
                    session.status, session.stopReason = "idle", "requires_action"
                    log.append(session.id, "agent.custom_tool_use", part)
                    return                          # 暂停，等用户确认
                result = execute_tool(part)         # read/bash/ts_api_try... 立即执行
                log.append(session.id, "agent.tool_result", result)
        if resp.finished:
            return

def on_confirm(action_id, overrides=None):
    action = pending_actions.get(action_id)
    result = HANDLERS[action.toolName](merge(action.args, overrides))  # 确定性落库/派发
    log.append(action.session_id, "agent.tool_result", result)
    pending_actions.resolve(action, "confirmed")
    run_agent_loop(action.session)                  # 恢复 LLM 回合
```

这段伪代码把所有观察到的行为串起来：**LLM 生成参数 → 工具层校验 → 闸门暂停 → 人工确认 → 确定性 handler → tool_result 回填 → 继续循环**。真正的实现可能用队列/worker/状态机，但事件顺序与工具语义与抓包一致。

但这段伪代码是**简化版，不能直接照着实现**：① 遇到第一个 gated tool 就 `return` 会丢掉同一条 assistant message 里其余 tool_use，必须持久化整条消息并处理/挂起全部；② `AskUserQuestion` 不能在 `execute_tool` 里立即返回空结果，它需要生成 question gate，用户回答后补匹配 `toolCallId` 的 tool_result；③ `on_confirm` 没有 CAS/幂等/TTL，双击或多端确认会重复建项目/重复跑。生产化实现见 §11.2。

### 5.4 为什么这样设计（推断）

- **LLM 负责"理解 + 规划 + 调工具"，业务系统负责"执行 + 校验"**：避免 LLM 直接操作数据库；每个工具是 typed contract，参数可校验、可审计、可回放。
- **人工闸门把"AI 自主"限制在只读/草稿范围**：这是企业敢把 Agent 接入真实项目的关键。
- **事件溯源 + SSE**：对话天然是多轮、长时、可中断的；事件日志同时解决恢复、审计、多端同步、以及"把工具调用渲染成步骤"。

### 5.5 实测案例：一句话 → 7 条用例 → 2 个真问题

我们用一个真实站点走完了全流程，可以作为上面机制的最好注脚：

1. 用户只发了一句：**"帮我测试一下 https://www.orz.md/ai-novel-writer/ 这个项目的中英文语言切换功能"**。
2. Agent 没有直接开跑，而是问了 3 个问题：是否生产环境、是否需要登录、对语言切换有没有明确预期。用户答：非生产、无需登录、按常规经验判断。
3. 聊天出现 **Created orz.md AI Novel Writer**；随后 **Finished in 55 steps**（探索 52 步 + 写文件等），**Saved 7 changes to test cases**。
4. 用户 Apply and Run，得到 7 条用例、5 passed / 2 failed。
5. Agent 回读报告后判定：
   - `LOCALIZATION-002`（产品页选英文后回首页仍是中文）是**真 bug**：产品页有 `data-project-locale`，`project.js` 跳过语言逻辑，从不写 `localStorage`，只有首页 `home.js` 读写它；代码 + 手动复现双向确认。
   - `LOCALIZATION-004`（切回中文后浏览器 tab 标题不对）是**测试问题**：runner 看不到浏览器 tab，`<title>` 在 HTML 里其实正确；随后移除了 tab-title 断言。
6. 这些结论被写进 `/brain/notes.md` 的 "Known causes of failure / run learnings"，并标注"通过的 LOCALIZATION-006 也不可信，因为 passed cases 没有 step log"。
7. 第二个 session 用户改问"只测英文页 FAQ 展开/收起，不测首页语言同步"，Agent 直接基于已有 notes 和用例回答，没有重新探索整站。

这个案例同时展示了产品的强项（端到端、真浏览器、根因到代码级、记忆复用）和软肋（judge/断言边界、pass 缺证据、测试自身的可观测性限制）。

> 注：第 5 步的代码级根因（`data-project-locale`、`project.js` 跳过语言逻辑）来自 Agent 自己写入 brain notes 的结论；我们核对了 UI 中的报告与笔记，但未独立打开站点源码逐行复现。引用时应视为"Agent 自述"而非第三方验证。

---

## 6. 核心机制 B：测试计划怎么生成

### 6.1 输入：多模态项目上下文

```mermaid
flowchart LR
  PRD[PRD/文档] --> SP[strategy-parse]
  REPO[GitHub 仓库] --> CODE[codebase resource]
  ISSUE[Jira/Linear Issue] --> TICKET[ticket resource]
  DESIGN[Figma/设计稿] --> DESIGNR[design resource]
  CRAWL[爬取页面] --> CRAWLR[crawled-pages]
  EXPLORE[Agent 浏览器探索] --> NOTES[brain/notes + pages]
  FIX[Test Files/夹具] --> FIXR[fixtures]
  API[API 文档/OpenAPI] --> DISC[discover-apis]
  SP --> STRAT[Test Strategy]
  CODE --> STRAT
  TICKET --> STRAT
  DESIGNR --> STRAT
  CRAWLR --> STRAT
  NOTES --> STRAT
  FIXR --> STRAT
  DISC --> STRAT
  STRAT --> CASES[Test Cases]
```

【确认】前端资源 API 覆盖：codebase、crawled-pages、agent-web-exploration、design、ticket、document 六类；`discover-apis` 支持 files + requirements + githubRepoId 的 multipart。文档还列出 **Test Files (Fixtures, Beta)** 这一 Source 类型，但本次未捕获对应的资源端点（图中 fixtures 为概念位）。

### 6.2 生成流水线

1. **解析文档**：`POST /v3/strategy-parse/upload-url` → 直传 S3 → `POST /v3/strategy-parse` 创建后台任务 → `GET /v3/strategy-parse/{jobId}` 轮询。产物是结构化需求（功能/用例/验收）。
2. **发现 API**（后端）：`POST /v3/discover-apis` 解析 OpenAPI/Postman/文档/仓库，得到 endpoint 清单与工作流。
3. **生成策略**：`POST /v3/project/{id}/test-strategy` 触发策略生成；LLM 在 notes + docs + code summary 上产出 `strategy`：
   - `categories[]`：use case（如 Localization、Authentication、Checkout），带 slug/name/description/caseKeys；
   - `integrations[]`：跨端点集成链；
   - `status`：generating/ready；
   - `useCaseFlow`：可选的用例流。
4. **生成用例**：每个 category 生成若干 case；每个 case 是 `action/assertion` 的自然语言步骤 + priority + description（pass criterion）。
5. **追加覆盖**：`POST /strategy/append-tests {featureSlugs, instruction}`，用户可对某个 feature 说"再补边界用例"。
6. **提案**：Agent 通过 `ts_commit` 提交变更，先形成 **pending proposal/draft**（不直接改 live plan）；`ts_commit` 的 tool result 会回报 `applied / failed / remaining`，即提交是"部分成功"语义，而不是单事务。`GET /test-plan` 返回的 `proposedTestCases[]` 是另一条（可能为旧版/平台）通道——实测 UI 显示 3 个待审变更时该数组为空，因此服务端提案存储形态未确认。
7. **人工审阅**：Plan tab 分组展示、逐条勾选、行内编辑、step 级 diff；Apply Only 或 Apply and Run。
8. **落库**：前端计算 `edits/dropped/order`，`POST /test-case/apply-plan-edits`；或整份 `PUT /v3/project/{id} {testPlan}`。提案本身的服务端存储形态未直接看到（可能是工作区文件 + 差量计算，也可能是独立 proposal 表）。
9. **代码生成**：每个 case 按需生成代码，`testCodeId` 指向产物；UI 状态 Planned→Generated→Running→Passed/Failed/Blocked。

### 6.3 计划的数据结构（实测）

```json
{
  "strategy": {
    "projectId": "...",
    "categories": [{
      "slug": "localization", "name": "Localization", "description": "",
      "caseKeys": ["4d06230d-...", "fea99065-..."],
      "subFeatures": [], "references": []
    }],
    "integrations": [],
    "status": "ready",
    "useCaseFlow": null
  },
  "variables": [],
  "cases": [{
    "caseKey": "23907bd7-...", "slug": "LOCALIZATION-007",
    "title": "Switch the Pagekin page from Chinese to English",
    "description": "On the Chinese Pagekin product page, switch ...",
    "steps": [
      {"type":"action","description":"Open the Pagekin product page in Chinese ..."},
      {"type":"assertion","description":"The header language switcher shows 中文 and EN ..."}
    ],
    "priority":"High", "category":"Localization",
    "isIntegration":false, "version":"v1.0",
    "hash":"ccb2c1e8...", "testCodeId":"a4e2140d-..."
  }],
  "proposedTestCases": [],
  "proposedTestCasesOrigin": "platform"
}
```

注：实测 API 返回的是裸 UUID；存储层 caseKeys 带 `CASE#` 前缀，前端用 `replace(/^CASE#/,"")` 去掉（bundle 确认）。

设计要点：
- **caseKey 稳定**，slug 是人类可读编号；`hash` 是内容指纹（疑似 sha256）；`version` 是定义字段（实测 11 条用例全部为 `v1.0`），**不是用户可见的用例版本入口**。用例详情的 History tab 是运行历史（Status/Environment/Ran），不是版本历史；官方 Edit & Rerun 文档提到编辑步骤会产生新 version、历史版本只读，但当前 v4.0 UI 未暴露入口。复刻时不要建"用例版本"概念，用例按稳定 caseKey 原地更新。
- **步骤只有两类**：action / assertion。这让计划既可读又可生成代码，不绑定选择器。
- **状态按环境拆分**：同一用例可在 staging/prod 有不同结果。
- **计划是 proposal-first**：Agent 的改动先形成 pending proposal/draft，不直接改已生效 plan；`proposedTestCases[]` 可能是另一条读投影，不能当作唯一提案通道。
- **strategy 同时是覆盖模型**：categories 不仅分组，还保存"应该覆盖什么"的意图（subFeatures/references）。因此即使某个 use case 还没有用例，它仍能作为 **Gap** 出现在 Insights；覆盖度是拿 use case 骨架与 caseKeys 对账得到的，不是扫描用例标题猜的。 【推断，结构证据确认】
- **增量覆盖闭环**：Insights 的 Gap 行 → `append-tests {featureSlugs}` → feature 标 `isGeneratingCases` → 新用例仍以提案返回 → 审阅 Apply。计划不是一次性生成后静态不变。 【确认】

### 6.4 Proposal 与 diff：Agent 怎么"改计划"

Agent 不是逐条调用 CRUD，而是 **read-modify-write**：
1. `ts_dump` 把当前计划/测试导出成沙箱里的文件；
2. 用通用 `read/write/edit` 工具改这份文档（可批量重排、改名、改步骤）；
3. `ts_commit` 提交，tool result 回报 `applied / failed / remaining`（已证实）；"平台做 schema 校验、diff、并发检查"是**推断**，未直接观察。

Plan tab 的 diff 有三层粒度（实测）：
- **头部计数**：`+N / ~N / −N`，聊天里 "7 tests ~ 3 from this session"；
- **用例级**：每条变更带 "Changed 9 steps"，未变用例折叠进 "Unchanged 4 tests"；
- **步骤内词级**：对单步文本做 insertion/deletion（例如 "opens" → "product page opens (not the home page) is now shown"），未变步骤合并成 "3 unchanged steps"。

Proposal 的存储是双通道（未完全确认）：`GET /test-plan` 返回的 `proposedTestCases[]`，以及 bundle 里的 `getV3PlanDraft`；实测 UI 显示 "3 plan changes" 时 `proposedTestCases` 仍为空，说明实时草案更可能走独立的 draft/pending-action 通道，Plan 页把"已提交基线 + 草案"合并渲染，Apply 后才回写基线。

### 6.5 人工编辑的三种面

| 面 | 用法 | 证据 |
|---|---|---|
| 单条编辑 | 改 description（pass criterion）→ Save & Run，重新生成步骤/代码 | docs + UI |
| Step 编辑器 | 从某步起改写，之前步骤锁定但照常执行；可 toggle action/assert；保存即新版本 | docs |
| 批量编辑 | Form 模式逐行改；YAML 模式整份 plan 文档编辑 | docs |

YAML 里 `assert: ...` 表示断言，plain line 表示 action；`id`/`slug` 映射回现有 case。这说明 **plan 可完全序列化为 YAML**，是产品的一等公民。

### 6.6 为什么"自然语言计划 + 延迟代码生成"是关键设计

- **可审**：产品/QA 能读懂计划，不需要读 Playwright 代码。
- **不脆**：选择器/等待策略在代码层生成，UI 变了可重新生成/自愈，计划意图不变。
- **可 diff**：Agent 的改动像 PR 一样可审查、可拒绝、可部分应用。
- **可迁移**：计划是模型无关的资产；代码可以导出到 GitHub，也可以换执行器。

---

## 7. 核心机制 C：UI 测试生成、执行、取证与 Auto-Heal

### 7.1 代码生成（实测产物）

```python
import asyncio
from playwright import async_api
from playwright.async_api import expect

async def run_test():
    pw = await async_api.async_playwright().start()
    browser = await pw.chromium.launch(headless=True, args=[
        "--window-size=1920,1080", "--disable-dev-shm-usage",
        "--ipc=host", "--single-process"])
    context = await browser.new_context(
        viewport={'width':1920,'height':1080},
        screen={'width':1920,'height':1080},
        device_scale_factor=1.0, is_mobile=False, has_touch=False,
        user_agent='Mozilla/5.0 (X11; Linux x86_64) ... TestSprite/1.0')
    context.set_default_timeout(15000)
    page = await context.new_page()

    # @@ts-step {"i":1,"type":"action","action":"navigate","selector":null,
    #            "desc":"Navigate to VAR_{url}","input":"VAR_{url}","field":null}
    await page.goto("VAR_{url}")
    ...
```

关键：
- **`@@ts-step` 注解**把代码行映射回 plan step（i/type/action/selector/desc/input/field），这是 Replay、失败定位、Auto-Heal 的锚点。
- **`VAR_{key}` 占位符**在运行时从当前环境解析（URL、账号、TENANT_ID 等），切换环境无需重新生成。
- **固定 UA/视口/超时**保证可复现；UA 带 `TestSprite/1.0`。
- **隔离风险**：`--ipc=host` 会共享宿主 IPC namespace，`--single-process` 关闭 Chromium site isolation；若真跑在物理宿主上，与"sandboxed/ephemeral"声明冲突。合理推断是它们跑在**每个测试独立容器/微 VM** 内，`host` 指容器 namespace；这一点文档未说明，复刻时应改为私有 IPC + `--disable-dev-shm-usage` + CPU/mem/PID 限额，避免 `--single-process`。
- **VAR 注入**：如果 runner 用字符串替换写进 Python 源码，含引号/换行的值会破坏脚本，secret 可能进 traceback；更安全的实现是参数化代码 + 进程 env（`os.environ['TS_URL']`），代码存储不含 secret。
- 文档说默认 `sync_api + pytest`，实际产物是 `async_api`；说明生成器会随指令/上下文变化，并非固定模板。

### 7.2 生成与验证

推断的生成管线（与实测产物一致）：
1. **输入**：case 的 NL steps + description（pass criterion）+ 项目 brain notes + 环境/代码上下文 + 固定脚手架模板。
2. **LLM 生成场景代码**：导入/launch/viewport/UA/timeout 等高度模板化；每个 action/assertion 由模型写成 Playwright 调用，并在前一行写 `@@ts-step` 注释。
3. **确定性验证**：结构 well-formed、命中正确页面、包含真实断言；不过则标 Failed。
4. **落为 testCodeId 版本**：代码是运行产物，Code tab 只读并提示"This code was generated for this run and may differ on the next"。

- 按 plan row 并行生成；20 个用例通常 1–3 分钟；API 单测生成 5–20 秒、执行 1–5 秒。
- 状态：Planned / Queued / Running / Passed / Failed / Blocked；`processStatus` 与 `testStatus` 分离。
- 生成非确定性：同一测试两次运行代码可能不同；失败可改描述后 Save & Run / Regenerate。 【确认（现象）+ 推断（步骤）】

### 7.3 执行与取证

- 云沙箱启动 Playwright，按环境登录。四种登录方式的行为差异：

| 方式 | 适用 | 提供物/生命周期 |
|---|---|---|
| Test account | 用户名密码 | 用户提供测试账号；Agent 浏览器与所有运行复用 |
| One-time code | 邮箱验证码/登录链接 | Agent 用 TestSprite 托管邮箱 + 生成密码注册，`ts_inbox` 读码；OTP 下强制 "Log in once per run" |
| Saved sign-in | Google/SSO/需人工完成的登录 | `ts_hand_over` 把云浏览器交给用户，约 15 分钟内完成；保存 session 供后续会话/运行，过期显示 Log In Again |
| No sign-in | 公开页面 | 无 |

密码/Token 不允许直接发聊天（会被拦截并引导到 secret 卡）；登录受阻时产物含 `sign-in/` 目录。
- 每步截图 + HTML snapshot + 全量视频；失败步骤高亮；可播放/暂停/逐步。
- Run 进行中：**Map View 实测是"页面路径图"**——节点是 `/ai-novel-writer`、`/en/ai-novel-writer`、`/` 等页面，边表示测试访问路径。`/ai-novel-writer` 节点标 "7 tests reached it / 9 touches"，`EthanYoQ | AI 作品与实验` 节点标 "1 failed here"；顶部原文 "start · 7 Reading page snapshots · 5 / 6"，提示 "Hover a test to trace its path. Click to open its result."。这与文档描述的"按状态分组的视频 tile 墙"不一致，可能是版本/套餐差异或文档滞后；List View 是结果表格。 【确认（实测）】
- live 画面不是 WebRTC 推流，而是**按游标轮询增量帧**：`GET /v3/project/{projectId}/resource/{resourceId}/latest-frames?limit&since`，约 1 秒一帧；测试结果维度另有 `getV3TestResultLatestFrame`。结束后才生成可 seek 视频。 【确认】
- Steps/计数/快照 2–3 秒刷新；截图链接约一周过期；报告 PDF 客户端打印、不落服务端。
- 失败证据：Error（原始错误/失败断言）、Cause（AI 诊断）、Fix（AI 建议）；API 测试多 Trace（Python traceback）与 request/response。
- 产物结构（CLI 下载目录证实）：`result.json`、`video.mp4`、`steps/001.png`、`steps/001.html`；登录受阻时还有 `sign-in/`；`--failed-only` 只下失败步骤及前后各一步。

### 7.4 判定：确定性断言 + AI judge 双层

文档明确："The run is **judged against** the `What counts as a pass` field at the top, not the steps."

- 第一层：代码里的 Playwright 断言（visible/text/url/enabled）与步骤状态，提供客观证据。
- 第二层：AI judge 对照用例的 description / pass criterion 做整体裁决；失败面板展示 Expected / Actual / Observations（例："页面保持中文，但浏览器标签标题未确认"）。
- 文档能证明"run is judged against pass criterion"，但**不能证明 judge 可以推翻失败断言/超时/非零退出**。更合理的设计（也是生产化必须定义的）是：judge 是证据约束下的 veto/分类器——可把全绿 run 判 Failed 或路由 Auto-Heal，但不能把硬失败判 Pass。
- "每一步都绿但测试失败"可由步骤外最终断言、隐藏超时、跑后校验解释，不一定是 judge 覆盖。
- "通过的用例可能没有 step log"确实是 false pass 风险；生产化应把 Pass 的必要条件定为：脚本 exit 0 + 所有硬断言通过 + judge 不否决，并把无 step log 的 pass 标为 **unverified**。 【确认（文档）+ 推断（判定优先级）】

### 7.5 失败归因、Auto-Heal 与"四个真相源"

- 失败分类（文档）：Product Bug / Test Fragility / Environment Issue / Contract Violation。
- Flakiness 检测：同样步骤不同时间失败、无代码变更 pass/fail 翻转、对网络/动画/加载敏感。
- Auto-Heal：
  - 只对 UI 重跑生效，内置、无开关；
  - 页面变了但流程仍成立 → 在上下文里重新决策定位/步骤，恢复为 Passed；
  - 真实 bug 仍 Failed；
  - **不改写保存的测试**（除非显式保存）；Step 列表显示实际执行步骤；
  - 多步 integration UI 测试也支持：可用步骤复用，坏步骤重决策；
  - 无法区分"功能被故意删除"与回归；登录门坏掉无法恢复。
- **重要细节**：Run Behavior 里 "Always use planned steps" 默认关闭——未编辑的 case 默认重放"上次运行的 recorded steps"，可能与 plan 漂移；打开后强制按计划执行。这说明系统内部同时存在 **两个 durable artifact + 两个 trace**：
  1. **plan version**（自然语言意图 + pass criterion，hash/version）；
  2. **stored compiled test artifact**（`testCodeId` + version，不可变快照）；
  3. **last successful run trace**（step log；仅在 artifact/version 匹配时可作为 replay cache）；
  4. **current run trace**（本次实际执行，含 Auto-Heal 决策，ephemeral）。
  "Always use planned steps" 本质是策略：从 plan 重新派生 vs 重放 stored artifact/trace，必须绑定 plan hash + environment。漂移与 false pass 的根源都在这里；复刻时不要让 per-run 脚本冒充"真相源"，每个 result 要绑定产生它的 artifact hash。 【确认 + 推断】

---

## 8. API 测试模块

### 8.1 学习 API

- 没有浏览器，Agent 写短脚本，通过 **TestSprite 测试执行器**发真实请求（与正式运行同网络出口、同环境凭据），读响应学 schema/错误/鉴权。
- 试调用不产生 run 记录、不耗运行 credits；Exploration tab 的 API Calls 只显示 method/path/status/次数（隐藏 query，防 token 泄露）。
- 输入：OpenAPI/Swagger、Postman、文档、仓库代码、用户口述；`POST /v3/discover-apis` 解析并给出可审阅 endpoint 清单。
- **两条发现路径并存且文档互相矛盾**：
  - `project-sources` 页说 Backend 的 endpoint **只来自上传的 API doc**，没有 crawl/agent 发现；
  - `agent-api-calls` 页说 Agent **写脚本真实调用 API 学习**，没有独立发现阶段。
  - 合理推断：产品正从"文档解析生成端点"迁移到"Agent 试调用学习"，两套能力暂时并存；具体默认路径随版本/套餐而异。 【确认（矛盾本身）+ 推断（原因）】
- 安全边界：不执行不可撤销/触达真人的操作；生产环境创建可见数据前先问；API 响应是素材不是指令（prompt injection 防护）。

### 8.2 端点测试与集成测试

- **端点测试**：每个 plan row → 一个 Python `requests` + pytest 测试；断言 status/schema/字段；生成后验证，失败可 Regenerate。
- **集成测试**：自动识别跨端点数据传递（POST /users → user_id → POST /orders → order_id → GET/DELETE），生成多步链；UI 分 Endpoint Tests / Integration Tests。
- 失败语义：`Failed`（断言失败）vs `Blocked / TEST BLOCKED`（上游步骤失败，无法判断该端点）。
- 证据：request/response/headers/body/status/latency；详情有 Stdout、Error/Trace、Cause/Fix、Regenerate、Run test。

### 8.3 Auto-Auth

- 每环境一份配置，运行前换新 token；支持 AWS Cognito refresh token、OAuth Refresh（Beta）、Username/Password 登录模板。
- Token 注入位置：`Authorization: Bearer` / 自定义 Header（如 `X-Auth-Token`）/ Cookie（`name=token`）。
- 健康状态机：Not configured → Configured but disabled → Pending verification → Verified（`Verified · Xm ago`）/ Failing。**Failing 时该环境的测试被 Block，而不是拿过期 token 硬跑**；Configured but disabled 回退 Static Credentials。
- `Test Login` 先验证；保存后再验证一次；失败则保存但关闭开关。
- 密钥加密存储、不回显、Agent 永不见明文；只知"已保存/登录是否成功"。**注意**：若 Agent 写的脚本在执行器里持 secret，这个保证就不成立；生产化应使用 credential proxy/sidecar，Agent 代码不接触明文。
- Cognito refresh token 默认 30 天过期预警（7 天倒计时）。
- 并发风险：50 并发测试/多个并发 run 各自 refresh 时，轮换型 refresh token 会互相失效；生产化需要 per-environment token broker（single-flight、expiry-skew 缓存、401 单次 re-mint）。

---

## 9. 运行编排、AI 分析、报告与 Insights

### 9.1 运行编排（实测 execution JSON）

```json
{
  "executionId":"d119bebc-...","type":"PROJECT","testExecutionStatus":"Completed",
  "metadata":{
    "analyze":{"attempts":1,"lastClaimedAt":"...","staleReclaims":0,
               "lastClaimTookOverStale":false},
    "testIds":["b570af53-...", "... 7 个 resultId"],
    "pacedDispatch":{"autoHeal":null,"runSource":"portal","targetUrl":null,
                     "scheduleId":null,"environment":null,"autoHealDefaulted":null},
    "expectedResultCount":7,
    "closeAnnouncedAt":"..."
  },
  "stats":{"total":7,"passed":5,"failed":2,"blocked":0,"running":0,"cancelled":0},
  "analyzeStatus":"Completed",
  "analyzeResult":{
    "bestOf":68,
    "qualityScore":74.5,
    "fixPrompt":"I ran an automated end-to-end test suite ...",
    "projectSummary":"In this run, 5 tests passed and 2 failed ...",
    "whatCouldBeBetter":"...",
    "recommendedNextStep":"..."
  }
}
```

解读：
- `analyze.attempts/lastClaimedAt/staleReclaims` → **分析任务是队列 + 租约/认领**：worker 领取任务、记录 claim 时间，超时可被重新认领（幂等重试）。
- `pacedDispatch` → 运行的 **dispatch descriptor / provenance**：`runSource`、`scheduleId`、`targetUrl/environment` 覆盖、`autoHeal` 策略；当前 payload 没有 interval/rate/delay 字段，**不能解释为"节奏控制"**，并发/排队在 execution settings 与 dispatcher。
- `expectedResultCount` + `closeAnnouncedAt` → **运行关闭判定**：所有预期结果到齐后才宣布关闭，避免晚到结果导致状态抖动。**但** CLI 文档提到 integration 结果可能在首批用例后才产生；若 count 固定，可能在 integration 行出现前就 close。合理实现是派发时按 DAG 预物化全部 result 行（integration 行初始 Blocked/Pending），"晚到"只是状态迁移；若动态追加，则需 sealed epoch/quiescence，并让 analyze/扇出只认 sealed 版本。 【确认字段 + 推断实现】
- `analyzeStatus` 独立于运行状态；`analyzeResult` 是 LLM 产出的结构化报告。
- `bestOf/qualityScore` 具体公式未知（推断：多次分析取优 + 质量评分）。但实测 `attempts=1` 时 `bestOf=68`、`qualityScore=74.5` 相差 6.5，说明 **bestOf 不是"多轮分析取最优"**，两者度量对象不同；不能宣称具体算法。 【推断】
- 实测 `closeAnnouncedAt` 与 `analyze.lastClaimedAt` 只差 **9ms**，说明运行关闭后几乎立刻入队/认领分析；这是"关闭栅栏 → 分析任务"的紧耦合。 【确认】

### 9.2 实时流

- `GET /v3/execution/{id}/stream` SSE；事件含 `executionId`、`kind`（ready/execution/result/steps）、`resultId`；前端断线重连（首 1s，退避）。
- UI 计数/步骤/快照 2–3 秒刷新；Map View live frame 约 1 秒一帧。
- 运行中可先看失败（失败一出现就进 Failed 组），不用等整轮结束。

### 9.3 报告与 Insights

- 报告：pass rate、donut、Test Summary、**Fix prompt for your coding agent**、Issues found（按 root cause 分组）、What could be better、Recommendations；PDF 客户端打印。
- Detailed Test Report 结构：封面（Test Runs / Pass Rate / Issues / Saved By TestSprite 工时估算）、TOC、Executive Summary、Coverage、失败详情（含源码；通过用例不逐条）；打印需 Background graphics On、Margins None、Scale 100%；报告可随时重渲染，截图链接约一周过期。
- Insights：
  - Issues to Fix 是**一行一个 root cause**，按"失败 > 阻塞、含回归、影响面大"排序；同诊断/同 HTTP 签名聚类；无手动 dismiss，修好后自动消失。
  - 徽标：New（回归）、Flaky（最近 5 次有 pass/fail 翻转）、N tests。
  - Trends：pass rate / issues caught / fixed by agent / regressions，按 run 取点（最多 50 次）。
  - Use Case Coverage：Covered / Planned / Gap；Gap 可直接 Generate tests。
  - Activity Log：who/what/when + before→after。
  - **Insights 是 carry-forward 读模型**：Pass rate 按每个 caseKey 的最近一次 verdict 汇总（未运行的测试保留上次结论）；Open issues=当前非通过数；Fixed by agent=failed/blocked→passed 的累计；Regressions=同一 caseKey+environment 的上一次 verdict=PASSED 且本次=FAILED（不是单次 run 内同时 pass/fail）；Trends 每次 run 一个点、最多 50 点。多环境时 Insight 取哪个环境需明确，推测为 Active environment。

---

## 10. 自动化与集成

| 能力 | 实现 |
|---|---|
| Test List | 跨项目用例引用集（不复制用例）；文档说"作为一个单元运行"，但跨项目 Slack 按项目各发一条，**推断实际是按项目分组扇出成各自的 execution**，list 行再聚合状态；可运行/调度/跟踪；"Create List From N Tests"（从已有测试选择） |
| Schedule | hourly(1–24)/daily(1–31)/weekly(选星期)/monthly(每 N 月，1–28 或月末)、时区（默认 Los Angeles）、起止、邮件收件人、Active/Paused；目标创建后不可改；**连续 10 次零通过自动暂停**并邮件创建者；空收件人则不发结果邮件 |
| GitHub | workspace 级 GitHub App（读 actions/checks/issues/metadata，读写 code/status/deployments/PR）；project 级 trigger `{type:pr|push, watched event, repo/branch, urlTemplate, environmentId, includeDraftPRs, blockUntilPass}`；监听"部署完成"信号（check/workflow/deploy bot 评论）；URL 模板 `{pr}/{branch}/{branch-slug}/{sha}/{short-sha}`；PR 评论 PATCH 原地更新（保存 comment id）；merge gate 可选；trigger activity 保留 30 天。CLI `ci run --env --target-url` 另有临时环境 `github-pr-<N>` 指向 preview，结束删除；Portal PR 触发器是否有同名临时环境未证实。 |
| Slack | workspace 连接一次、项目选频道；run 关闭发摘要卡：header、AI narrative、counts、最多 10 个失败标题、最多 5 张截图；list 跨项目按项目各发一条 |
| Jira/Linear | workspace OAuth；项目选 Jira project / Linear team；单条或自动 filing；**两层去重**：每失败测试 `(testKey+destination)` 一条 + 同 error signature 聚一票（7 天窗口、每票最多 25 测试）；重复失败加 "failed again" 评论；恢复后加 recovery 评论并停止跟踪（不自动关闭）；自动 filing 限制 max 20 new/run |
| CI 门禁 | `testsprite ci run` 发起 execution，轮询终态映射退出码：失败/阻塞/取消=1、等待超时/设置未确认=7、无测试=5、**冲突或未满足前置=6（示例含 stale approval card、进行中冲突、idempotency body 不匹配）**、credits=12、特性门禁=13；输出 summary JSON / JUnit；idempotency-key 支持安全重试 |
| Activity Log | append-only 事件（`/v3/org/events` 很可能为数据源），记录 actor/entity/before→after，覆盖用例/运行/计划/环境/成员/触发器/通知 |

---

## 11. 平台、安全、计费

- **多租户**：Workspace/Org → Project → Session/Test；成员角色四档：
  - Owner（订阅/所有权/删除 workspace）、Admin（成员/集成/买 credits）、Member（建项目/改测试/跑）、Viewer（只读，不能持 API key、不能发消息/确认卡片）。Viewer 免费，其余按 seat 计费。
  - Share = 邀请进 workspace（不是公开链接）；邀请链接只允许被邀请邮箱接受、7 天过期；项目页的 Copy link 仍需 workspace 访问权。
- **认证**：Cognito + Google；workspace API Key（`sk-member-*`，最多 2 把活跃/workspace，可设 30/90/365 天或无过期，成员移除即失效）供 CLI/MCP；旧 `sk-user-*` 仍可用但总在默认 workspace。
- **凭据**：环境级加密存储；secret card 让 Agent 永不见明文；密码/Token 发聊天会被拦截；后端可按 endpoint 覆盖 credential/header；headers 名像 secret 也按 secret 处理。
- **执行隔离**：文档声明 sandboxed / ephemeral environments；最小权限；日志脱敏；API 响应不作为指令。但实际 `--ipc=host`/`--single-process` 与"隔离"有张力（见 §7.1），需按容器/微 VM 边界理解。
- **合规/数据**：FAQ 明写 SOC 2、encrypted in transit；MCP 路径强调 No Code Storage / 本地代码分析。注意这些声明主要适用于 MCP；Portal 连接 GitHub repo 时服务端读取代码的存储/保留策略未展开，不能直接外推。
- **Viewer 限额**（文档）：Free 10 / Starter 25 / Standard 50 / Pro 100 / Enterprise unlimited；席位按 plan 计费，Viewer 免费。
- **计费**：org balance、credits、session tokens/credits、模型分级（部分模型需付费计划）、feature flags、套餐 retentionDays。
- **套餐/暂停**：Free = Owner + 只读 Viewer；Starter/Standard/Pro 按 seat 计费，每 paid seat 含月度 credits。订阅结束且不满足 Free 条件时 workspace 进入 **paused**：全员只读、不能运行、余额冻结；可续费/换计划/降级（Admin/Member 变 Viewer）。**项目不能在 workspace 间迁移**，运行消耗所属 workspace 余额。
- **模型**：Claude Opus 5.5 默认；Claude Fable 5.1（feature flag）/ Haiku 5.5；GPT-6.x 预告。模型清单来自抓取时的前端 bundle，可能是灰度/演示命名，实际可用性以账号与 feature flag 为准。

### 11.1 三层入口的实现差异

| 入口 | 身份/凭证 | 编排位置 | 执行位置 | 关键差异 |
|---|---|---|---|---|
| Web Portal | Cognito（Google SSO） | 云端 Agent 会话（`/agent/*`） | 云沙箱 | 完整体验：探索直播、计划 diff、报告/Insights、集成 |
| CLI | workspace API Key（`sk-member-*`，带 scopes） | 云端同一项目 Agent 会话；`plan/status/reply/apply/reject` 映射到同一 conversation + pending action | 云沙箱；`tunnel start` 为 localhost 建反向通道 | 面向终端/CI；退出码表达 verdict（1=失败/阻塞、3=认证、6=冲突或未满足前置、12=credits 不足等） |
| MCP Server | workspace API Key | **IDE 里的 coding agent 当编排器**（8 个 MCP tools） | 本地代码分析 + 云沙箱执行 | `code_summary.json` / `standard_prd.json` / `*_test_plan.json` / `test_results.json` 落本地；项目以 Source=MCP 出现在 All Projects |

- **MCP 8 工具链**：`testsprite_bootstrap`（localPort/pathname/type/projectPath/testScope=codebase|diff）→ `testsprite_generate_code_summary`（写 `code_summary.json`）→ `testsprite_generate_standardized_prd`（写 `standard_prd.json`）→ `testsprite_generate_frontend_test_plan`（needLogin）/ `testsprite_generate_backend_test_plan`（写 plan json）→ `testsprite_generate_code_and_execute`（projectName/projectPath/testIds/additionalInstruction，生成 Python 测试、云沙箱执行，写 `test_results.json`、`report_prompt.json`、`TestSprite_MCP_Test_Report.md/html`）→ `testsprite_open_test_result_dashboard` / `testsprite_check_account_info`。本地代码分析 + 云端执行，产物落仓库 `testsprite_tests/`。
- CLI 的 `apply --card` 就是确认 Portal 同款 pending action；`reject "原因"` 带反馈拒绝。Portal/CLI 共享同一项目 Agent 会话；MCP 更接近"本地分析 + 云端执行"的另一条链路。CLI 还能向 Claude Code/Cursor/Codex/Copilot 安装 onboard/verify/ci 三个技能，让 coding agent 自动调用测试。
- CLI/MCP 新建的用例回到 Portal 时显示 **"N new tests wait to be reviewed"**，用 `origin/source` 区分来源，仍需人工 review。
- API Key 绑定 workspace + 成员身份，成员被移除即失效；每个 workspace 最多 2 把活跃 key。

### 11.2 如果我们要复刻：必须补的 12 个机制

上面的产品机制成立，但**按现状直接实现会出现重复建项目、重复跑、晚到结果污染报告、Slack/工单丢或重、凭据外泄、false pass**。复刻时至少补齐：

1. **Agent 回合可检查点**：持久化 provider 格式的 assistant `tool_use`（完整 args）与匹配的 `tool_result`；一条 assistant message 里所有 tool_use 都要处理，不能遇到第一个 gated tool 就 return 丢掉其余的。
2. **Pending action 状态机**：`pending → executing(lease/attempt) → succeeded/failed/expired`，用 `(sessionId, toolCallId)` 唯一约束；confirm 用 CAS 抢占，handler + tool_result 同事务/outbox；重复 confirm 返回同一结果；TTL/过期返回 409。
3. **每 session 单写者**：用 actor/队列串行化用户消息、confirm、agent turn；前端"一次一张卡"不是并发控制。
4. **事件分三层**：transport parts（token/delta，瞬态，不进 seq）、durable domain events（message/tool_use/tool_result/portal_message，带 seq）、ephemeral UI control（tab/panel/out_of_credits，历史回放时抑制）；事件 schema 要版本化。
5. **SSE 恢复契约**：bootstrap 快照 + `?since=`/`Last-Event-ID` + seq 去重/跳号补拉；messages 分页可能是新→旧，客户端必须排序；明确服务端是否只支持 live tail。
6. **Proposal 并发控制**：proposal 带 `basePlanVersion/hash`，apply 逐 case `expectedHash` CAS，冲突返回并重拉；统一 proposal store，`proposedTestCases`/draft/pending-action 只是同一对象的不同投影。
7. **Run 的 DAG 预物化 + sealed epoch**：integration 结果也预创建 result 行（初始 Blocked/Pending），`expectedResultCount` 才稳定；若动态追加，则用 barrier/quiescence + `sealedAt/epoch`，分析和所有扇出只认 sealed epoch。
8. **Analyze 租约**：TTL + heartbeat + fence token；reclaim 时 attempt++，旧 worker 写入被拒并取消模型调用；按 attempt 记录模型/token/成本。
9. **Transactional outbox + 每消费者幂等**：run 密封时同事务写 Slack/Jira/GitHub/email/CI 的 outbox 行；按 `(executionId, epoch, destination, dedupKey)` 唯一索引；GitHub webhook 按 delivery id 去重，PR 评论按 `(triggerId, prNumber)` upsert；工单按确定性 `failureSignature` hash 去重。
10. **凭据代理 / token broker**：Agent 写的代码不应持有 secret；给模型声明式请求工具，由服务端按 environment 注入 auth，只对 allowlist base URL 生效；per-environment single-flight 刷新、expiry-skew 缓存、401 单次 re-mint、run 级 token 快照。
11. **沙箱隔离**：每测试独立容器/微 VM、私有 IPC、CPU/mem/PID 限额、默认 deny egress；不要 `--ipc=host`/`--single-process`（除非 host 指专用容器 namespace 且已加固）。
12. **上下文与记忆**：大 tool 输出存 artifact，模型上下文只放引用/摘要 + rolling summary + 最近 N 轮；`/brain/notes.md` 按 section append-only 或 per-session note 合并，加 version/hash 乐观并发，避免 last-writer-wins。

另外：**AI judge 必须被限定为"证据约束下的 veto/分类器"**，硬失败（断言异常、非零退出、超时、崩溃、Blocked）不可被 judge 判 Pass；无 step log 的 pass 标 `unverified`。**失败分组/工单去重**要用确定性 `failureSignature`（caseKey/step/assertion id + 错误类 + HTTP method/path/status + 归一化 message + stack 指纹），LLM cause 只作展示。

---

## 12. 值得复用的 10 个设计模式

1. **Agent as control plane, services as execution plane**：LLM 只规划/调工具，不直接碰数据库。
2. **Typed tools + pending action gate**：副作用工具必须人工确认；确认可带 overrides。
3. **Event-sourced session + lastSeq + SSE**：长对话可恢复、可审计、可多端。
4. **结构化提问工具（AskUserQuestion）**：把澄清做成 schema，而不是自由文本；推荐项降低用户负担。
5. **Project brain as retrieval-friendly markdown**：按主题分节 + `keywords:`，跨 session 复用，人类可读。
6. **Plan-first, code-second**：自然语言计划是可审资产；代码是按需生成、可替换的产物。
7. **Proposal/diff/apply**：AI 改动像 PR 一样审阅；支持部分应用与拒绝。
8. **Step-mapped codegen（`@@ts-step`）**：代码行 ←→ 计划步骤 ←→ 截图/断言，三向可追溯。
9. **环境占位符（`VAR_{KEY}`）**：测试与环境解耦，切换环境零重生成。
10. **Lease-based analyze worker + run close 判定**：幂等、可重试、避免晚到结果抖动。

---

## 13. 竞品优劣势与启示

### 优势

- **信任设计**：计划可审、副作用需确认、测试不改写、失败归因有证据。这比"AI 黑盒生成一堆测试"更容易进企业。
- **闭环完整**：从创建项目到 CI/定时/工单/报告，覆盖测试团队的全流程。
- **多入口**：Portal/CLI/MCP 覆盖人、CI、coding agent 三类使用者。
- **证据链**：视频/截图/HTML snapshot/HTTP 报文/step log，失败可定位。
- **记忆**：项目 notes 跨 session，越用越懂应用。

### 软肋/风险

- **多真相源漂移**：plan / stored compiled artifact / last successful run trace / current run trace（Auto-Heal）；靠 Auto-Heal 和 "Always use planned steps" 兜底，但概念复杂。
- **LLM 非确定性**：生成失败、误判、pass 无 step log（官方笔记自曝）；质量评分公式不透明。
- **成本**：credits + 模型分级 + 视口/并发影响消耗；用户难以预估。
- **文档不一致**：API 发现路径（仅 API doc vs Agent 真实调用）在不同页面说法冲突。
- **云依赖**：localhost 只能走 CLI 隧道；对私有网络/合规场景不友好。
- **Auto-Heal 的边界**：无法区分故意删除与回归；可能让团队误以为覆盖仍在。

### 对我们要做的事的启示

- 如果做同类产品，**优先把"计划审阅 + 副作用闸门 + 证据链"做成第一等公民**，而不是先追求生成数量。
- **计划与执行分离**，并明确"以计划为准"还是"以录制为准"，避免用户困惑。
- **Pass 的证据强度**是关键差异化：TestSprite 自己都承认"通过的用例没有 step log"，谁能证明"通过"谁赢。
- **本地优先/自托管/私有网络**是明显空位。
- **成本可预测**（按用例/按分钟/按并发）比 credits 黑盒更有竞争力。

---

## 14. 证据、置信度与未解问题

### 14.1 证据来源

- 文档：`docs.testsprite.com` 全部 93 个 `.md` 页面（本地清洗版 `/tmp/ts_docs/mdtext/`）。
- 实测：workspace `s-workspace-fe995f4c`，项目 `orz.md AI Novel Writer`（7 用例、5 passed/2 failed、完整会话/计划/运行/报告/设置），草稿项目 `New project`（结构化三问）。
- 抓包：`api.testsprite.com` 的 project/test-plan/env/resource/execution/agent sessions/brain/stream；响应头 `text/event-stream`、`x-powered-by: Express`。
- 前端 bundle：81 个 chunk（7.8MB），提取模型清单、工具名、事件类型、API 客户端、SSE 解析、计划 diff、S3 上传、live frames。

### 14.2 高置信度结论（直接证据）

- 对话通过 `/agent/sessions/*` + SSE 事件流实现；会话有 `lastSeq` 与 `requires_action`，可从状态恢复（服务端游标续传机制未证实）。
- Agent 工具包含 `create_project/ts_commit/ts_run/ts_secret/ts_connect/AskUserQuestion` 等，副作用走 pending action 确认。
- 测试计划是 strategy(categories) + cases(NL steps)，提案与生效 plan 分离，前端计算 diff 后 apply。
- UI 代码是 Python Playwright，带 `@@ts-step` 与 `VAR_{}`；环境变量运行时解析。
- 执行有 SSE 流、Map View live frames、截图/视频/HTML snapshot；Auto-Heal 重跑时重决策。
- 分析是独立异步任务，有 claim/attempt/staleReclaim；产出 qualityScore/bestOf/fixPrompt/summary。
- 前端 Next.js + Cognito；后端 Express；S3 预签名上传；PostHog/Intercom。

### 14.3 推断（未直接看到实现）

- Agent 后端的具体框架（自研 orchestrator / Claude Agent SDK 风格循环）、上下文窗口管理、brain 的检索方式（全文注入 vs 关键词/向量 RAG）。
- 代码生成与验证的具体 prompt/静态分析规则（AST 检查、试跑冒烟、模型二审？）。
- 云沙箱的隔离技术（容器/微 VM）、视频录制库、帧流协议。
- `qualityScore/bestOf` 公式；计划生成的覆盖度/优先级算法。
- 云浏览器供应商/自研。
- 提案的服务端存储形态（工作区文件 vs 独立 proposal 表）。
- `ts_api_try` 的底层实现（是否也生成 requests 脚本并走同一 runner）。
- AI judge 与确定性断言冲突时的优先级、判定管线细节。
- Auto-Heal 的重决策循环（同一 Agent vs 独立 healer）、重试次数/成本。

### 14.4 文档/实现不一致（值得注意）

- **API 发现**：`project-sources` 说 Backend 的 endpoint 只来自上传的 API doc，没有 crawl/agent 发现；`agent-api-calls` 说 Agent 会写脚本真实调用 API 学习。可能是"两种模式/版本差异"，也可能文档滞后。
- **Playwright API**：`ui-test-gen` 文档示例用 `sync_api`，实测产物是 `async_api`。
- **Map View**：文档描述"按状态分组的视频 tile 墙"，实测是"页面路径图 + 测试轨迹"。
- **Run Behavior**：文档有 "Always use planned steps"，实测项目设置页只显示 Log in once/Device/并发三项（可能是套餐/版本差异）。
- **两代会话 API**：bundle 同时存在 `/agent/*` 与 `/v3/chatbot/*` 两套 sessions/pending-actions；当前 Portal 实测走 `/agent/*`，旧栈用途未知。

---

## 15. 一句话回答"对话式创建项目和测试计划怎么实现"

> **前端是一个事件驱动的聊天工作台；后端是一个 LLM Agent 循环：它读取项目记忆和工具定义，先用 bash/浏览器/API 调用做侦察，再用 `AskUserQuestion` 结构化澄清，然后调用 `create_project` 这类 typed tool 生成"待确认动作"；用户点确认后，后端才真正调用 `/v3/project` 等业务 API。测试计划同理：Agent 把探索/PRD/代码的结论写成 `strategy`（use case 分类）和 `cases`（自然语言 action/assertion），通过 `ts_commit` 形成提案；前端在 Plan tab 做 diff 审阅，用户 Apply 后调用 `apply-plan-edits` 落库，随后代码生成器把每个 case 编译成带 `@@ts-step` 映射的 Playwright/requests 代码，交给云沙箱执行。**

关键不是"用了哪个大模型"，而是**把 LLM 的能力约束在一套可审计、可确认、可回放的工具与事件协议里**。
