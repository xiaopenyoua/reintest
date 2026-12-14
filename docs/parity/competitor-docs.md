# TestSprite 官方文档证据清单（Web Portal 线）

> 调研日期：2026-12-07
> 调研对象：docs.testsprite.com 的 Web Portal 文档线（Getting Started / Concepts / Core UI / Core API / Working with Tests / Results / Setup / Integrations / Maintenance / Admin）
> 调研方式：登录态实测资料（`/tmp/ts_docs/evidence.md`、`/tmp/ts_docs/mdtext/**`、`/tmp/ts_docs/*.vom`、前端 bundle 分析）复核 + **bsk 现场重放官方文档**（浏览器扩展实测）
> 标注约定：
> - **【文档确认】**：官方文档原文明确写出，附 URL + 章节标题。
> - **【实测确认】**：来自登录态 UI 快照、抓包响应或前端 bundle（保存于 `/tmp/ts_docs/**`），本次未重新抓包，但作为既有证据引用。
> - **【推断】**：由文档行为、API 形态、前端代码合理推导，未直接看到后端实现。
>
> 目的：给 1:1 复刻提供“用户可见流程 + 证据锚点 + 可能实现逻辑”的特征底稿。本文只描述竞品文档可证事实，不替代码库现状做判断。

---

## 0. 现场重放（Live Trial）记录

### 0.1 环境与结果

- bsk CLI：`/Users/wangq/.local/bin/bsk`，daemon 0.6.0，protocol 2.0。
- 浏览器：Chrome 158.0.0.0，browser-skill 扩展 0.6.0，已连接；`bsk doctor` 全部 ok。
- scope：`reintest-parity-docs`；session `wgwy`。
- 动作：`bsk open https://docs.testsprite.com/web-portal/getting-started/overview --scope reintest-parity-docs` → `bsk get-html` → 逐页 `bsk sync --json` 取 observation → `bsk navigate <url> --observation ...` → `bsk get-html`。
- 覆盖：**26 个 Web Portal 文档页**，均成功加载。为拿到干净文本，对每页再访问其 Mintlify 原生 `.md` 端点（`https://docs.testsprite.com/web-portal/<path>.md`），用 `bsk get-html` 提取 `<pre>` 内 Markdown。
- 落盘：`/tmp/ts_docs/live/*.md`（现场版）与 `/tmp/ts_docs/live/*.html`（原始 HTML）。
- 一致性：现场版与 `/tmp/ts_docs/mdtext/web-portal__*.md` 逐页对比，**所有页面除结尾换行外内容完全一致**。说明保存的文档不是旧版，结论可直接复用。

### 0.2 现场访问页面（标题与主要锚点）

| # | URL（省略 `https://docs.testsprite.com/web-portal/`） | 页面标题 |
|---|---|---|
| 1 | `getting-started/overview` | Overview |
| 2 | `concepts/key-terms` | Key Terms |
| 3 | `concepts/testing-lifecycle` | Testing Lifecycle |
| 4 | `core/ui/quickstart` | Quickstart |
| 5 | `core/ui/agent-setup` | Setup |
| 6 | `core/ui/agent-exploration` | Exploration & Notes |
| 7 | `core/ui/agent-plan` | Proposed Test Cases |
| 8 | `core/ui/ui-test-gen` | Test Generation & Execution (UI) |
| 9 | `core/ui/ui-step-by-step` | Step-by-Step Replay |
| 10 | `core/ui/map-view` | Map View |
| 11 | `core/ui/ui-rerun` | Edit & Rerun |
| 12 | `core/ui/auto-heal` | Auto-Heal |
| 13 | `core/working-with-test/test-detail` | Test Detail Page |
| 14 | `core/working-with-test/managing-test-cases` | Managing Test Cases |
| 15 | `results/test-report` | Test Runs & Reports |
| 16 | `results/project-overview` | Insights |
| 17 | `setup/environments` | Environments |
| 18 | `setup/project-sources` | Project Sources |
| 19 | `setup/execution-settings` | Run Behavior |
| 20 | `core/api/api-testing` | Overview（API 测试总览） |
| 21 | `core/api/agent-credentials` | Credentials Setup |
| 22 | `core/api/auto-auth` | Auto-Auth |
| 23 | `integrations/github-integration` | GitHub Integration |
| 24 | `maintenance/test-lists` | Test Lists |
| 25 | `maintenance/monitoring` | Test Schedules |
| 26 | `admin/api-keys` | API Keys |

补充页面（仅引用保存版，未在本次 26 页内重放）：`getting-started/introduction`、`core/ui/ui-testing`、`core/api/quickstart`、`core/api/agent-api-calls`、`core/api/endpoint-tests`、`core/api/integration-tests`、`core/api/api-rerun`、`integrations/slack-notifications`、`integrations/ticketing`、`admin/members-and-roles`、`admin/sharing`、`admin/workspaces`、CLI / MCP 文档线。

> 结论：**liveTrial = true**。文档线上内容与保存版一致，无文档漂移；下文证据以现场页 URL/标题为准。

---

## 1. 产品闭环与页面地图（复刻基线）

### 1.1 六步闭环

【文档确认】Overview › `How It Works`：

1. **Tell the agent what to test**：New Project → 输入 App 地址；可附 PRD（强烈建议）、仓库、测试账号。
2. **Create the project**：Agent 先问“只有你知道”的信息 → Setup tab 出提案 → 点 Create Project 才真正创建。
3. **Watch it explore**：UI 用云浏览器在 Exploration tab 实时走查；API 发真实请求；产出项目笔记。
4. **Review the proposed test cases**：Plan tab 以提案呈现，保留/排除/编辑后 Apply and Run。
5. **Run and review**：云端执行，每条 Passed / Failed / Blocked；失败由 Agent 判定三类归因。
6. **Keep it running**：GitHub PR/push 自动触发，或 Test Schedule 定时回归。

同页 `What It Tests` 明确：项目创建时二选一 **UI (frontend)** / **API (backend)**，测试计划分别来自文档 + 代码 + 实时探索/真实调用。

### 1.2 工作台布局

【文档确认】Test Detail Page › `The Left Nav at a Glance` 与 Overview › `What's Inside the Dashboard`：

- 左侧固定 Chat；项目页面以 tab 形式在右侧打开：**Sources / Test Cases / Test Runs / Insights / Settings / Share / Sessions / Activity Log**。
- Settings 下：General / Environment / Run Behavior / Test Files / GitHub Action / Notifications & Ticketing。
- 测试用例以 drawer 覆盖列表，可展开全页；左侧定义（priority、description、steps），右侧证据（Preview / Code），底部历史 runs。
- 一条会话属于一个项目；会话私有，但保存到项目的内容团队共享。新会话从项目共享 notes 起步。

### 1.3 术语

【文档确认】Key Terms：Workspace、Project（UI/API，Draft→Created）、Agent、Session、Card、Exploration Notes、Test Case、Test Run、Test Plan（按 use case 分组）、Environment、Test List、Test Schedule、Credentials vs API Keys。

---

## 2. 模块 A：对话式创建项目

### 2.1 用户可见流程（端到端）

【文档确认】Setup › `Starting a Project`；Quickstart › `Step 1`、`Step 2`；Overview › `Working with the Agent`：

1. 点 **New Project**；页面问 **“What should we test?”**。
2. 在聊天框粘贴 App 地址，或用 **+** 菜单添加：**Documents**（PRD/spec/notes，单个 ≤ 50 MB）、**GitHub Repository**、**Jira/Linear Issue**、**Test Account**。
3. Agent 在探索前**只问一次**它查不到的信息：地址是否 production、用户如何登录、手上有何材料、先覆盖什么。若它给选项，以卡片形式出现，可点选，也可自由文本回答。
4. Agent 先在沙箱里做轻量侦察（实测：先跑 bash/web_fetch，再提问），随后调用 `create_project`，聊天框上方出现 **“Ready to create {name}”** 卡片；右侧 Setup tab 显示提案：
   - **Properties**：Name、Type（Frontend / Backend）；
   - **Environments**：每个环境的地址与登录方式；
   - **Context → Sources**：Code（GitHub repo）、Docs（PRD/spec）；
   - **Context → Test Files**：测试上传用的夹具；
   - **Context → Outputs**：Brief、Test plan、Agent 生成的文件（可读/可下载）。
5. 用户点 **Review**（去 Setup tab 检查）/ **Create Project** / **Not Now**（继续聊）。创建前项目是 **Draft**：在 Recent Projects / All Projects 可见，带 Draft 徽标，Setup tab 标题为 `{name} · proposed, not created`。
6. 创建后聊天显示 **Setup confirmed**；Agent 继续探索并提计划。

> 文档明确：“Nothing is created until you click Create Project.” 与实测 Draft 列表可见并存；产品语义是“正式 Created 之前只存在 draft/提案投影”，不是“完全没有任何记录”。

### 2.2 卡片（Pending Action）类型与语义

【文档确认】Overview › `Working with the Agent` 的卡片表；Key Terms › `Card`；Setup 页面多处：

| 卡片 | 在问什么 | 用户动作 |
|---|---|---|
| **Ready to create {name}** | 是否创建 Agent 提案的项目 | Review / Create Project / Not Now |
| **Save N changes to …?** | 保存对 project / environments / schedules / documents / test files 的修改 | Save / 取消 |
| **N changes to the Test Plan** | 是否应用计划提案，可只保存或保存并运行 | Review Changes / Apply and Run N Tests / Apply Only / Reject |
| **Ready to run N tests** | 是否发起运行，卡片显示并可切换 environment | Run / Not Now |
| 以 secret 命名的卡片 | 输入 password / token / key（加密直存环境） | Save / Not Now |
| **Connect GitHub / Jira / Linear?** | 是否连接集成 | 连接 / 拒绝 |
| 一个问题（AskUserQuestion） | 选项或自由回答 | 选择 / Submit |

规则【文档确认】：
- **一次只有一张卡在等**；答完聊天框才解锁。
- 拒绝后 Agent 会问要改什么，而不是重来。
- “Agent reads, explores and drafts on its own. Anything that changes your project or spends credits waits on a card.”——闸门边界是**项目写入 + credits 花费**。

【实测确认】前端 bundle（`/tmp/ts_docs/evidence.md` §3.4、§3.8）：
- 需确认的 tool 集合：`create_project, ts_commit, ts_run, ts_secret, ts_connect`。
- 卡片状态映射：`create_project → "Project ready to create"`；`ts_run → "Run ready to start"`；`ts_commit → "Changes ready to review"`；`AskUserQuestion → "Waiting for your answer"`。
- 确认接口 `POST /agent/pending-actions/{id}/confirm` 支持 `overrides`（确认时可改参数），`.../reject` 拒绝。

### 2.3 结构化提问 `AskUserQuestion`

【文档确认】Setup/Quickstart 只描述“asks once… how to sign in, what material, what to cover first”；UI 会把选项渲染成卡片。

【实测确认】bundle 中的结构（`/tmp/ts_docs/evidence.md` §3.5）：

```json
{
  "questions": [{
    "question": "测试时需要登录吗？",
    "header": "登录",
    "options": [
      {"label": "无需登录 (Recommended)", "description": "公开页面，直接访问即可测试"},
      {"label": "需要账号登录", "description": "之后通过安全卡片提供测试账号"}
    ],
    "multiSelect": false
  }]
}
// 回答：{ [question]: string }
```

- UI 渲染为多 Tab 向导（登录 / 环境 / 资料），支持 Recommended、说明、自由文本、Next / Back / Submit。
- 实测草稿项目三问：是否需要登录；是否生产环境（只读 vs 可操作）；是否有 PRD / WCAG 标准。
- 与 pending action 的区别：**AskUserQuestion 不是确认闸门**，是问题卡片；答案以结构化 `answers` 回传，直接喂给后续 `create_project` 参数。

### 2.4 会话是事件溯源 + SSE（可直接复用的实现约束）

【实测确认】`/tmp/ts_docs/evidence.md` §3.1–3.3：
- REST：`POST /agent/sessions`、`GET /agent/sessions?projectId=`、`GET/PATCH/DELETE /agent/sessions/{id}`、`POST .../messages`、`GET .../messages?limit`、`POST .../interrupt`、`POST .../files`、`GET .../outputs`、`GET .../stream`、`GET .../browser/live`。
- 会话对象：`status`、`stopReason`、`lastSeq`、`usage{tokens,credits}`、`actions{}`、`files{}`。
- `status=idle + stopReason=requires_action` = Agent 暂停等确认/回答；`lastSeq` 是断线续传游标。
- 事件类型：`agent.message`、`agent.tool_use`、`agent.custom_tool_use`、`agent.tool_result`、`agent.mcp_tool_use`、`agent.mcp_tool_result`、`agent.model`、`agent.session`、`agent.tab`、`agent.local`、`agent.chat`、`agent.panel`、`agent.setup`、`testsprite.portal_message`、`testsprite.out_of_credits`。
- 消息 part：`text`、`tool_call {toolCallId,toolName,args}`、`tool_call_streaming_start`、`tool_call_delta {argsTextDelta}`、`tool_result {toolCallId,result}`。
- 所有事件带单调 `seq`；UI 按钮动作也编码为 `testsprite.portal_message` 或 `user.message`（如 `<testsprite-action kind="triage_run"/>`）写回事件流，保证可回放、可审计。

【推断】复刻时应按“transport delta（瞬态）/ durable domain events（带 seq）/ ephemeral UI control（回放抑制）”三层拆分；SSE 需支持 `since`/`Last-Event-ID` 恢复与 seq 去重，前端不能只依赖 live tail。

### 2.5 项目记忆（Exploration Notes / Brain）

【文档确认】Exploration & Notes › `Exploration Notes`：
- 记录页面与流程、登录方式、测试数据、注意事项、已知失败原因。
- **每个新 session 从 notes 起步**，不重复学习；会追加。
- 记录 **“What counts as correct”**：用户确认过的验收标准（金额精确到分、错别字不算失败等），后续计划与失败分析遵循。
- notes 是 Agent 自己的文件，用户只能在聊天里让 Agent 改。

【实测确认】`GET /agent/projects/{id}/brain` 返回 `{notes: markdown}`；实测每节带 `keywords:`，结构含 App parts / 发现 / Known causes of failure / What counts as correct；与 Setup→Outputs→Brief、Exploration Notes 是同一份 markdown。

### 2.6 入口按钮、命令与模型

【文档确认】Overview › `Working with the Agent`：

| `/` 命令 | 作用 |
|---|---|
| `/setup` | 学习 App 并写 brief |
| `/plan` | 计划测试 |
| `/run` | 应用计划并运行 |
| `/failures` | 判定失败并修复测试 |
| `/new` | 新会话 |

- 模型选择在聊天框上方，部分模型需付费计划；聊天框下方显示 session 的 tokens / credits；credits 用尽会停，充值后继续。
- 需要项目 edit 权限才能向 Agent 发消息/确认卡片；Viewer 只读。

---

## 3. 模块 B：测试计划创建、提案与审阅

### 3.1 计划从哪里来

【文档确认】Proposed Test Cases › `How a Plan Comes About`：
- Agent 探索后写计划：按 **use case** 分组的测试用例，每条含 title、steps、priority（按失败对客户的影响定）。
- 三种触发：
  - 聊天输入 `/plan`（可带备注，如 `/plan the billing settings page`）；
  - 空 Plan tab 点 **Plan the Tests**；
  - Test Cases 页点 **Add Tests with AI**，请求交给 Agent，结果以提案回到 Plan tab。
- **计划先到提案**：Plan tab 显示项目计划，Agent 的变更先显示在这里，“Nothing changes on TestSprite until you apply it.”

### 3.2 提案卡片与按钮

【文档确认】Proposed Test Cases › `The Proposal Card`：

| 按钮 | 行为 |
|---|---|
| **Review Changes** | 在 Plan tab 打开提案 |
| **Apply and Run N Tests** | 保存勾选保留的变更并立即运行这些测试 |
| **Apply Only**（箭头下） | 只保存，不运行 |
| **Reject** | 丢弃提案并撤销 Agent 未保存的编辑 |

- 卡片文案：**“N changes to the Test Plan”** + “From this session's agent. Your tests stay as they are until you apply.”
- Agent 会说明“留到以后的内容”和“不确定的预期”；文档提醒：Agent 从当前 App 行为推断的 expectation 只是猜测，需人工确认。

### 3.3 审阅与三层 diff

【文档确认】Proposed Test Cases › `Reviewing the Changes`：
- 头部计数是 diff：**+ 新增 / ~ 修改 / − 删除**；聊天里也会写 “7 tests ~ 3 from this session”。
- 每条变更带 badge，展开显示 use case、priority、steps；未变用例折叠在 **Unchanged** 下。
- 每条变更有勾选；取消勾选标 **Left out**，不应用；所在 use case 的勾选显示半选。
- **Edit Test Plan** 进入编辑器：**Form** tab（字段逐条改）与 **YAML** tab（整份计划作为文件）。
- 应用：**Apply and Run**（保存 + 运行）或 **Apply**（仅保存）。
- 不满整体提案：Reject 并说明改法（如“登录负例太多，改覆盖密码重置”），Agent 重写而不是逐行修剪。

【实测确认】前端 diff 在客户端计算（`/tmp/ts_docs/evidence.md` §4.2）：
- `getV3TestPlan` 取基线；用户编辑/勾选后计算 `edits` / `dropped`，再生成 `plan` + `diff`；
- 只提交变更：`POST /v3/project/{id}/test-case/apply-plan-edits`；另有整份 `PUT /v3/project/{id} {testPlan}`；
- 0 变更提示 “Nothing to save”；删除的用例已在别处删除会提示 “N edits no longer applied”。

【实测确认】diff 粒度（§6.4 of 竞品拆解）：计数级 `+N/~N/−N`、用例级（“Changed 9 steps”）、步骤内词级 insertion/deletion；未变步骤合并 “N unchanged steps”。

### 3.4 计划数据模型（用例/步骤/分类）

【文档确认】Proposed Test Cases › `What a Good Test Case Looks Like`、`Changing the Plan Later`；Managing Test Cases › `Batch Editing`：

- 计划按 **use case / category** 分组；每条用例有 title、priority（High/Medium/Low）、description（pass criterion）、steps。
- 步骤只有两类：**action** 与 **assertion**；UI 可切换，YAML 中 plain line = action，`assert: ...` = assertion。
- 用例要求可独立执行：自己创建所需数据、结束后删除；不依赖别的用例先跑；production 上避免保存真实数据的步骤。
- Agent **不会为了让测试通过而改 expectation**；判断不了 App 错还是测试错时会问。

【实测确认】`GET /v3/project/{id}/test-plan` 结构（`/tmp/ts_docs/evidence.md` §4.1）：

```json
{
  "strategy": {
    "categories": [{
      "slug": "localization", "name": "Localization", "description": "",
      "caseKeys": ["..."], "subFeatures": [], "references": []
    }],
    "integrations": [], "status": "ready", "useCaseFlow": null
  },
  "cases": [{
    "caseKey": "...", "hash": "64hex", "categorySlug": "localization",
    "slug": "LOCALIZATION-007", "title": "...", "description": "...",
    "steps": [{"type":"action","description":"..."},
              {"type":"assertion","description":"..."}],
    "priority": "High", "category": "Localization", "isIntegration": false,
    "version": "v1.0", "testCodeId": "...",
    "testStatus": "PASSED", "processStatus": "Idle",
    "statusByEnvironment": [{"environmentId":"...","testStatus":"PASSED"}]
  }],
  "proposedTestCases": [], "proposedTestCasesOrigin": "platform"
}
```

要点：
- `caseKey` 稳定标识、`slug` 人类可读编号、`hash` 内容指纹（疑似 sha256）、`version` 定义字段（实测均为 `v1.0`，不是用户可见的用例版本入口）。
- `testStatus`（最近结果）与 `processStatus`（Idle/生成中/运行中）分离；`statusByEnvironment[]` 支持同一用例多环境不同结果。
- `strategy.categories[].caseKeys` 是覆盖模型骨架，不只是分组；Insights 的 Gap 用它和实际用例对账（【推断】基于结构证据）。
- `strategy.integrations[]` 为跨端点集成链留位（API 项目）。

### 3.5 计划编辑的三张面

【文档确认】Proposed Test Cases › `Reviewing the Changes`；Managing Test Cases › `Batch Editing`、`Editing steps`：

| 面 | 能力 | 约束 |
|---|---|---|
| 单条编辑 | 改 description（pass criterion）→ Save & Run，重新生成 steps/code | API 测试改代码需 Regenerate |
| Step 编辑器 | 从某步起改写；之前步骤锁定但仍执行；可 toggle action/assert、增删步；保存即新版本并立即跑 | UI 编辑后的 steps 直接执行，无代码生成中间步 |
| 批量编辑 | Form：逐行改 name/priority/description/steps；YAML：整份计划文档 | 保存只写变更行，按 case 报告部分失败；切模式丢弃未保存编辑并警告 |

YAML 规则：plain line = action，`assert:` = assertion；复制已有 case 并删 `id` 即新增；删整个 block 即删除；`id`/`slug` 保持不变以映射回现有用例。

### 3.6 后续变更与增量覆盖

【文档确认】Proposed Test Cases › `Changing the Plan Later`、`Troubleshooting`；Insights › `Use Case Coverage`：

- 追加覆盖：聊天说 “Add tests for the new export feature” → 新提案；也可从 Insights 的 **Gap** 行点 **Generate tests**。
- 改测试：让 Agent 改，或 Edit Test Plan 保存。
- 删除：让 Agent 删（只在用户要求时删），或编辑器删除。
- 从 CLI/MCP 创建的测试不直接进计划：Test Cases 显示 **“N new tests wait to be reviewed”**，点 Review 审阅。
- `Troubleshooting` 明确：Plan tab 显示 “The plan comes after setup” 表示项目未建或未探索；某功能没用例就去 Exploration 告诉 Agent 位置。

【实测确认】增量覆盖 API：`POST /v3/project/{id}/strategy/append-tests {featureSlugs, instruction?}`、`.../confirm {accepted}`；策略状态可标 `generating/ready`。

### 3.7 API 项目的计划分类

【文档确认】API Testing › `What a Plan Covers`：
- 计划按 API 适配的 category 分组：functional / happy path、schema validation、authorization、error handling & edge cases、boundary / load、security probes。
- 首次运行建议全保留；有基线后再排除不适用项（如内部服务的 security probes）。

---

## 4. 模块 C：测试生成、执行、取证与 Auto-Heal

### 4.1 运行触发与闸门

【文档确认】Proposed Test Cases › `Running the Tests`；Overview；Quickstart：

- 运行总是等人：只 Apply 未 Run，或之后让 Agent 跑，会出现 **“Ready to run N tests”** 卡片，列出测试并显示 environment；每个测试运行消耗 credits。
- 多环境时卡片可选择目标环境；点 **Run** 开始，**Not Now** 暂缓。
- 运行 dock 在聊天框下方，带进度与 **Watch / View Run**。
- 其他入口：Test Case 详情页 **Run test** / **Save & Run**；Test Cases 工具栏 **Run all**（批量）；Schedule 定时；GitHub 触发；CLI/MCP。
- 文档明确：Agent **不会自动看运行结果**；有失败要用户点 **Have the Agent Look** / **Find the Cause** / **Find a Fix** 或输入 `/failures`，它才逐条判定。

### 4.2 代码生成

【文档确认】Test Generation & Execution › `What Test Generation Does`、`Watching Generation Live`：
- 每条 plan case 生成 **Python + Playwright** 测试，在云沙箱真实浏览器执行，按可见状态断言。
- 生成按 plan row 并行；每条生成后验证；无法干净生成的标 **Failed**，让用户重试。
- 20 条计划通常 1–3 分钟生成完。
- 状态：Planned / Queued / Running / Passed / Failed / Blocked。
- 文档示例用 `playwright.sync_api` + pytest + 标准库；`Troubleshooting` 说明如果描述暗示 async 可能生成 async 变体。

【实测确认】`/tmp/ts_docs/evidence.md` §5：
- 实际产物为 `async_api` 变体，非固定模板；启动参数含 `--ipc=host --single-process`（复刻时需改为隔离容器/私有 IPC，见 §7.1 of 竞品拆解）。
- 每行代码前有 `@@ts-step {"i","type","action","selector","desc","input","field"}` 注释，映射回 plan step；这是 Replay/失败定位/Auto-Heal 的锚点。
- URL/账号/TENANT_ID 等写成 `VAR_{key}`，运行时从 **当前 environment** 解析；换环境无需重新生成。
- 固定视口 1920×1080、UA 带 `TestSprite/1.0`、默认超时 15s。

### 4.3 运行与实时状态

【文档确认】Test Runs & Reports › `Watching a Run`；Map View；Test Generation & Execution › `What "Run" Does`：
- 每次运行启动云沙箱 Playwright，用测试账号登录，按 live DOM 解析选择器，驱动流程，截每步截图与全量视频，按断言判 Pass/Fail；典型 UI 测试 5–30 秒。
- Run Report 头部实时显示 pass rate 与 Running / Queued / Passed / Failed / Blocked / Total，**每 2–3 秒刷新**；页面显示的是“本次 run”的结果，不是每条测试的最新状态。
- 两个视图：**Map View**（UI 默认，一测试一视频 tile，运行中 LIVE，结束可回放）；**List View**（API 默认，也可用于 UI，状态表，可按 status 排序/搜索/过滤）。
- 测试一失败就立刻进 Failed 组，可在整轮结束前开始 triage。
- 打开测试可看 step list 实时填充；点 step 显示该时刻 HTML snapshot。
- live preview 是约 **1 秒一帧**的帧流；seekable video 在测试结束后生成；截图链接约一周过期。
- **Re-run all / Re-run failed** 在当前 run 结束前禁用。

【实测确认】`GET /v3/execution/{id}/stream` SSE，事件含 `executionId`、`kind=ready|execution|result|steps`、`resultId`；前端断线重连（首 1s 退避）。live frame 走 `GET /v3/project/{projectId}/resource/{resourceId}/latest-frames?limit&since` 轮询增量帧。

### 4.4 每条/每步结果与失败证据

【文档确认】Test Generation & Execution › `Reviewing a Failed Test`；Step-by-Step Replay：
- 测试详情左侧 **Steps** 列出本次 run 的每个 action/assertion，顶部 **Test Result** 显示 PASSED/FAILED/BLOCKED/RUNNING；点 step 在右侧加载该时刻 HTML snapshot。
- Step 字段：step number、Action/Assertion 类型（click/fill/navigate/scroll/wait；visible/text/url/enabled）、Description、Status（绿/红/中性）。
- 右侧 **Preview** 放全量视频，**Code** 放测试代码；点 Test Result 回到视频。
- **Steps 区永远显示该测试最近一次 run**；旧 run 去 Test Runs 打开。
- 失败详情三 tab：
  - **Error**：什么错了——失败断言，或 AI judge 判 run 不通过；常见问题（UI drift、登录失败）给 plain-English headline。
  - **Cause**：AI 诊断，比原始错误深一层。
  - **Fix**：AI 建议，标 AI-generated，只读，由用户自己应用。
- UI 测试只有 Error/Cause/Fix；API 测试另有 **Trace**（Python stack trace）与 request/response。
- 每步截图 + HTML snapshot + 全量视频；可复制 **Copy fix prompt** 给 coding agent。

【文档确认】`When the Steps Look Fine but the Test Failed`：
- 常见原因：final assertion 在 step list 之外；隐藏超时；run 后校验。
- 这说明“步骤全绿 ≠ 测试通过”，判定是 run 级而非 step 级。

### 4.5 判定：pass criterion + 双层证据

【文档确认】Edit & Rerun › `Edit Steps & Rerun` step 3；Managing Test Cases › `Editing steps`：
- **“The run is judged against the ‘What counts as a pass’ field at the top, not the steps.”**
- 若改步骤改变了测试要证明的东西，必须同步改 pass criterion，否则“做对了也会失败”。

【文档确认】Overview / Quickstart：失败由 Agent 分三类：
1. 你的 App 错（真实 bug，给 step、expected、actual）；
2. 测试错（Agent 修测试并说明改了什么，变更以提案呈现）；
3. 其他东西挡住了（环境/登录/网络等）。

【推断】更安全的生产实现：Playwright 硬断言负责客观证据，AI judge 只能做“证据约束下的否决/分类”，不能把断言异常/超时/非零退出/崩溃/Blocked 判 Pass；无 step log 的 Pass 应标 unverified。文档只证明 judge 对照 pass criterion，不证明 judge 可推翻硬失败。

### 4.6 Auto-Heal

【文档确认】Auto-Heal 全页：
- 只在 **UI rerun** 生效，内置无开关；部分套餐不含。
- 两种重跑失败：UI 动了但流程仍正确（改名、加字段、菜单重排）→ Auto-Heal 恢复并标 Passed；流程本身坏了（真实 bug）→ 仍 Failed。
- 能吸收：minor refactors、design system swaps、copy edits；不能处理：真实产品 bug、功能被有意删除、登录/引导门损坏。
- **不改写保存的测试**，除非用户显式保存更新。
- 支持多步 integration UI 测试：可用步骤复用，坏步骤在上下文重新决策。
- Step 列表显示**实际执行步骤**，可能不同于保存脚本。
- API 测试不适用（路由不会无故漂移；重跑失败多半是真实变更或 token 过期，用 Auto-Auth）。

【推断】实现核心是“保存的测试是 source of truth；重跑在 live DOM 上重新决策定位/步骤；只在运行 trace 中记录恢复过程，不写回测试定义”。需要把每次 result 绑定到产生它的 artifact/plan hash，否则多真相源会漂移。

### 4.7 编辑步骤、重跑与版本

【文档确认】Edit & Rerun › `Edit Steps & Rerun`、`Edit-and-Rerun vs. Plain Rerun`；Managing Test Cases：
- **Plain rerun**：从保存脚本重放，不改测试定义，不产生新版本。
- **Edit Steps & Rerun**：从选中步骤起可改 text、toggle Action/Assert、增删步；之前步骤锁定但**仍执行**；保存后成为测试新定义，产生新版本并立即跑。
- 适用于 standalone UI case；API 测试、integration chain、只读视图（viewer/历史版本）、运行中不可用。
- **注意**：这里的"版本历史"只出现在官方文档，v4.0 实测 UI 的用例详情只有 Preview / Code / History(runs)，没有版本入口；`GET /test-plan` 的 `version` 均为 `v1.0`。不要把 History tab 误认为用例版本。
- 锁定 ≠ 跳过：每次 run 从全新浏览器开始，锁定步照常执行。
- Run settings 可覆盖 Step timeout 与 Device（默认 Inherit from project / Full HD 1920×1080），保存在测试上，与 plan 分离（【实测确认】）。

【文档确认】Run Behavior › `Always use planned steps`：
- **默认关闭**：未编辑的 case 重放“上次运行的 recorded steps”，可能随计划演进而漂移。
- 打开后强制按 authored plan 执行。
- 这是“计划 / 已编译产物 / 上次成功 trace / 本次 trace”多真相源的显式策略开关。

### 4.8 Run Behavior（执行设置）

【文档确认】Run Behavior 页：

| 设置 | 作用 | 何时改 |
|---|---|---|
| Viewport | 项目内所有 UI 测试的浏览器窗口大小；preset 含 1920×1080 默认、390×844 iPhone；mobile preset 只缩页面，不模拟 touch/mobile browser；越大越耗 credits | 检查特定断点布局 |
| Log in once per run | 一次登录，run 内所有 case 共享 session；OTP 登录强制开启并锁定 | App 限流/重复登录锁号 |
| Max tests per run | 并发数，其余排队；10/25/50/75/100/Unlimited，默认 50 | 目标环境扛不住时调低 |
| Always use planned steps | 强制按 authored plan；默认 off | 发现 case 偏离 plan |

### 4.9 报告与修复提示

【文档确认】Test Runs & Reports › `Reading the Report`、`The AI Fix Prompt`、`Downloading the PDF`：
- Run 结束自动跑一次 AI 分析；完成前显示 **“Analyzing your results”**。
- 报告：Stat cards（Total API Tested/Base URL、Total Features、Total Test Cases）、pass/fail/blocked donut、Test Summary、**Fix prompt for your coding agent**、Issues found（按 root cause 分组）、What could be better、Recommendations。
- Fix prompt 列出每个具体问题与改法，可复制给 Claude Code / Cursor 等；无行动项时为空。
- Detailed Test Report 生成可打印 PDF：封面（Test Runs / Pass Rate / Issues / Saved By TestSprite）、TOC、Executive Summary、Coverage、失败详情（仅 failed/blocked，含 error/cause/fix 与源码）；打印设置 Background graphics On、Margins None、Scale 100%；PDF 由浏览器打印，不存服务端。

【实测确认】`GET /v3/execution?projectId=&limit=1` 的 `analyzeResult` 含 `qualityScore`、`bestOf`、`fixPrompt`、`projectSummary`、`whatCouldBeBetter`、`recommendedNextStep`；`metadata.analyze{attempts,lastClaimedAt,staleReclaims}` 表明分析是**队列 + 租约认领**；`expectedResultCount` + `closeAnnouncedAt` 表明运行按预期结果数关闭。

---

## 5. 模块 D：仓库集成与 Sources

### 5.1 Sources（项目上下文）

【文档确认】Project Sources 全页：
- **PRD Upload**：需求文档 → 生成功能/用例/覆盖；UI、API 项目都可。
- **API Doc Upload**：OpenAPI/Swagger 或端点文档；**仅 Backend**，解析出可审阅的 endpoint 清单，可删/手动加/修覆盖缺口，再保存。
- **Agent Web Exploration**：Agent 浏览 live frontend 并点击流程；Frontend 项目创建后自动跑，可随时重跑。
- **Test Files (Fixtures)**：Beta；测试遇到文件上传字段时 Agent 附加的文件。
- 后续在 **Setup → Sources → + Add Source** 可继续加；同页显示 Live Site Exploration 状态与已抓页面。

【文档确认】Project Sources › `Endpoint Discovery & Selection`：
- Backend endpoints **只来自上传的 API doc**，没有单独 crawl/agent-exploration 发现路径。
- （注意：另有 `core/api/agent-api-calls` 文档说 Agent 写脚本真实调用 API 学习，两条路径在文档层面并存/略有张力；复刻时应统一为 resource + discovery 管线，见 §14 of 竞品拆解。）

【实测确认】资源 API（`/tmp/ts_docs/evidence.md` §4.2、§10）：`codebase`、`crawled-pages`、`agent-web-exploration`、`design`（Figma）、`ticket`（Jira/Linear）、`document`、`latest-frames`；`POST /v3/discover-apis` multipart 支持 files/requirements/githubRepoId。

### 5.2 仓库作为探索上下文

【文档确认】Exploration & Notes › `What Else Is on the Tab`、`Tips for a Good First Exploration`：
- **Code** 区显示 Agent 读到的 Repository、GitHub 上读到的 PR/issue、Jira/Linear issue。
- 没仓库时明确提示；接仓库后 Agent 能读点击到不了的 routes/components，并为它们规划测试。

### 5.3 GitHub App 自动化

【文档确认】GitHub Integration 全页：
- 前置：仓库必须产生 **deployment** 信号（push 分支有 deploy check + live URL；PR 有 preview deployment bot 评论）。
- Step 1 workspace 级安装 GitHub App：读 actions/checks/issues/metadata，读写 code/commit statuses/deployments/pull requests。
- Step 2 项目级 **GitHub Action** tab：
  - **Pull Request** 触发：结果以 PR 评论呈现；**Push to Branch** 触发：结果以 commit check 呈现。
  - 用 sample PR/分支 **Detect Events** 列出 CI/CD 事件（check/workflow/deploy bot 评论），选“部署完成”的事件。
  - PR 用 Target URL pattern，占位符 `{pr}`、`{branch}`、`{branch-slug}`、`{sha}`、`{short-sha}`（Vercel 风格示例）。
  - Push 直接选 **Environment to test**，用该环境已配置 URL。
  - 可选 **Include draft PRs**、**Block PR until tests pass**（merge gate）。
- 触发列表每项有 Active/Disabled、Last matched、开关、删除；**Trigger activity** 保留 30 天，显示匹配的 PR/branch、check、outcome、execution 链接、short SHA、时间。
- 后果：GitHub 侧评论原地更新（testsprite-dev 评论从 in progress → 完成结果）；commit 上出现 TestSprite check。

### 5.4 导出生成代码到 GitHub

【文档确认】GitHub Integration › `Exporting Test Code to GitHub`：
- All Projects → 项目行 ⋮ → **Export to GitHub**。
- 使用**个人 GitHub 登录连接**，不是上面的 GitHub App；没连过会先提示 Connect GitHub。
- 无 linked repo 时自动创建 repo 并加用户为 collaborator；代码直接提交到 `main`：
  - `testsprite_test_code/latest/`：最近一次执行的测试；
  - `testsprite_test_code/history/execution_<timestamp>_<id>/`：每个已结束执行（通过或失败）的历史。
- 导出是**项目级**，推所有已结束执行的生成代码；目前不能改目标分支/路径。

---

## 6. 模块 E：环境、登录与密钥

### 6.1 Environment 模型

【文档确认】Environments 全页：
- 每个项目至少一个 environment；字段：
  - **Name**（dev/staging/production）；
  - **Website URL**（测试基地址）；
  - **Authentication**（backend：Bearer/API Key/Basic；frontend：test account login）；
  - **Custom Variables**（KEY=value，按环境不同）。
- 测试描述“验证什么”，环境提供“在哪、用什么值”；一套测试可跑多部署。
- 第一个环境自动成为 **Active**；一个环境始终 Active；从 portal 触发的 run 跑 Active 环境；可 Set As Active；最后一个环境不能删；删除环境不影响测试，下次按当时 Active 解析。
- **Auto-refresh Login / Auto-Auth** 可创建时配置，每次 run 前换新 token。
- 测试代码中的环境值写成 `VAR_{key}`，run 前从当前环境解析；换环境不需重生成；被引用的变量必须在每个目标环境存在。
- Backend 还支持 **Customize Header**：按 endpoint 配 Authentication Type（Bearer/API Key/Basic）与 Extra Header（如 `x-org-id`），不同 header set 可叠加；chip 显示 “61 in use”；Apply 打开 endpoint picker。
- 规则：base URL 放 URL 字段；tenant/region/feature toggle 放 Custom Variables；token/key/password 放 Customize Header → Authentication Type 或 Auto-Auth（UI 掩码、导出脱敏、可轮换）；每请求都要的 tenant header 放 Extra Header。

### 6.2 UI 项目的登录方式

【文档确认】Setup › `How the Agent Signs In`：

| 方式 | 适用 | 提供物 / 生命周期 |
|---|---|---|
| **Test account** | 用户名密码登录 | 用户提供测试账号用户名+密码；Agent 浏览器与所有 run 复用 |
| **One-time code** | 邮件验证码/登录链接 | 不提供：Agent 用 TestSprite 托管邮箱+生成密码注册，读 App 发来的码（`ts_inbox`）；OTP 下强制 “Log in once per run” |
| **Saved sign-in (manual login)** | Google/SSO、只能人完成的登录（手机确认、审批） | 用户在 Agent 云浏览器里登录一次；TestSprite 保存 session 给后续会话/run，过期显示 Log In Again |
| **No sign-in** | 公开页面 | 无 |

- Agent 绝不让用户把密码直接发聊天：检测到密码会拦截 “This looks like a password. Use the test account for it…” 并引导用 Test Account 卡片。
- 需要它没有的 secret 时，弹出以 secret 命名的卡片；输入后直存环境并加密，**不在聊天出现**。
- 没有登录方式时，Agent 可注册 TestSprite-managed 账号（TestSprite 邮箱+生成密码），保存为环境登录；managed 账号不能用 Google/GitHub SSO。
- 手动登录流程：用户说“我来登录” → Agent 打开登录页并交还浏览器（“Your turn…”）→ 用户在 Exploration tab 的 live browser 登录 → 告诉 Agent 已登录 → Agent 保存 session（若出卡则确认）；聊天显示 “Saved 1 change to environments”。
- 每个浏览器约 **15 分钟**；保存的 sign-in 跟随 App session 有效期，过期重登。
- Viewer 不能创建/确认卡片；需要 edit 权限。

### 6.3 API 项目的认证与 secret

【文档确认】Credentials Setup 全页：

流程：
1. 用户自然语言说明认证方式，或附 API docs。
2. Agent 写 environment（除 secrets），出卡 **“Save N changes to environments?”** → Save。
3. 每个 secret 弹以其命名的卡片，密码输入 → Save。
4. 登录流会试一次 sign-in，Agent 只知道成功/失败；随后用凭据调 API。

**Secret 永不经过聊天**：卡片输入直存环境、加密、聊天不出现；Agent 永不见明文，只知道是否保存、登录是否成功。粘贴 token/key/password 到消息会被卡片拦截：“This looks like a key or a password.” → Edit Message / 用 secret 卡片。

支持 auth 类型：

| Auth | 何时用 | Agent 设置 | 用户卡片输入 |
|---|---|---|---|
| None | 开放 API | 无 | 无 |
| Bearer | 长期 token 放 `Authorization: Bearer …` | auth type | token |
| Basic | HTTP Basic | auth type | credential |
| API key | 静态 key | auth type | key |
| Login | 登录端点发 token | login URL、method POST/PUT、content type JSON/form、body 含 `{{username}}`/`{{password}}`、username、token 的 JSONPath | password |
| Refresh token | OAuth 风格刷新 | token URL、client ID、scope | client secret + refresh token |
| AWS Cognito | Cognito user pool | region、client ID | client secret + refresh token |

- Login / Refresh / Cognito 还要设置新 token 放哪：bearer、命名 header、命名 cookie；这三类走 **Auto-Auth**，每次 run 前取新 token，受套餐可用性限制。
- Header 名像 secret（token/key/secret/auth/session/password/signature/cookie）即按 secret 处理：值走卡片，之后只显示 set/unset。
- 401/403 时 Agent 检查 auth 配置，secret 问题会再出卡；登录失败记录错误供 Agent 读；用户也可在 Setup tab 或 Settings → Environment 自己改。
- 建议给专用测试账号长期凭据，Agent 调用与所有 run 共用。

### 6.4 Auto-Auth（运行前刷新 token）

【文档确认】Auto-Auth 页（保存版）：每环境一份配置；支持 AWS Cognito refresh token、OAuth Refresh（Beta）、Username/Password 登录模板；token 注入 Authorization Bearer / 自定义 Header / Cookie；健康状态 Not configured → Configured but disabled → Pending verification → Verified/Failing；Failing 时该环境测试被 Block，不拿过期 token 硬跑；Test Login 先验证，保存后再验证，失败则保存但关闭开关；Cognito refresh token 默认 30 天过期，7 天倒计时预警。
- 【推断】并发 run 同时刷新轮换型 refresh token 会互相失效；生产实现需要 per-environment single-flight token broker、expiry-skew 缓存、401 单次 re-mint、run 级 token 快照。

---

## 7. 模块 F：Insights（项目健康度）

【文档确认】Insights 全页（URL `results/project-overview`，页面标题 **Insights**）：

### 7.1 页面结构

- 位于项目侧栏 **Analytics → Insights**；回答“现在要修什么 / 质量趋势 / 最近发生了什么”。
- 顶部 **Next step card**：当前最有用的单一动作（生成测试、重跑失败、无事可做）。
- 条件提示：仓库有变更时 **“We noticed changes in your repo” + Re-run all tests**；已连仓库时可建议启用 GitHub Action。
- 四个区块：**Trends / Issues to Fix / Use Case Coverage** + 独立 **Activity Log** 页。

### 7.2 Issues to Fix（triage queue）

- 列出**最新结果**为 failed/blocked 的测试；**一行 = 一个 root cause，不是一条测试**。
- 同诊断（同 HTTP status + 同 error signature）的失败聚成一簇；一个后端 bug 打挂 8 条测试只显示 1 行，标 “8 tests”。
- 排序：failed 组在 blocked 之上 → 含 **regression** 的组 → 簇最大的（一次修复清最多测试）。
- Blocked 收在 “Blocked · N tests that could not run” 折叠下。
- 徽标：**New** = 回归（曾经 pass，现在 fail）；**Flaky** = 最近 5 次 run 内既 pass 又 fail；**N tests** = 共享根因的测试数。
- 清队：展开顶行看 **Suggested fix** 与受影响测试（点 pill 打开 detail drawer）；判断真 bug/flaky/过时；点 **Copy Fix Prompt** 复制覆盖全队列的 prompt，粘给 coding agent；修复后点行内 **Re-run** 一次重跑所有受影响测试。
- **没有手动 dismiss**：队列由结果派生，测试重跑通过即消失；空队列显示 “Nothing to fix.”

### 7.3 Trends

- 每次 run 一个点，最多最近 **50 次 run**（不是日历时间）；四张卡：当前值、sparkline、相对上一 run 的 delta 箭头（绿色 = 向好）。

| 指标 | 定义 | 好方向 |
|---|---|---|
| Pass rate | 通过率；每条测试沿用**最近一次已知 verdict** | Up |
| Issues caught | 当前未通过的测试数 | Down |
| Fixed by agent | failed/blocked → passed 的累计数 | Up |
| Regressions | 本次 run 中 passed → failed 的测试 | Down |

- 连续多轮失败 → 真实回归（查 Activity Log）；pass/fail 交替 → flaky/环境；大面积同时下跌 → 环境或认证问题。

### 7.4 Use Case Coverage

- 把 use-case map 分成 **Covered / Planned / Gap** tabs，带每 suite pass rate。
- **Gap** 行有 **Generate tests** 快捷入口；**Planned** 行有 **Run tests**；低通过率行着色。
- 【推断】Coverage 由 `strategy.categories[].caseKeys` 与实际用例对账得出，不是扫标题猜；Gap → `append-tests` → 新用例仍走提案 Apply。

### 7.5 Activity Log

- 项目侧栏 **Activity → Activity Log**，新→旧列出所有项目活动：谁、对哪个实体、何时、before → after。
- 覆盖：test cases、use cases、runs、schedules、environments、sources、members/roles、GitHub triggers、Slack/email 通知。
- 过滤：user、时间窗（24h/7d/30d/all）、event type；用于回答“谁改了这个测试”“通过率下跌前发生了什么”。

### 7.6 报告的 Insights 关系

- Test Report 是**单次 run** 的结果报告；Insights 是**跨 run 的 carry-forward 读模型**（Pass rate 用每条 case 最近 verdict，Open issues 用当前非通过数，Regressions 用同 case+environment 上一次 PASSED 且本次 FAILED）。

---

## 8. 外围模块（自动化/通知）

### 8.1 Test Lists

【文档确认】Test Lists：
- 可复用测试集合，可跨项目、前后端混合；作为一个单元运行、跟踪历史、被 Schedule 调度。
- 页面显示名称、上次执行时间、测试数（total/frontend/backend）、上次状态：Passed / Warning（混合）/ Failed / Blocked / In Progress；可搜索、过滤、排序。
- 动作：Add Tests、Run Test List、Delete Test List（确认）。
- Environment 可**按项目 pin** 到 list 中；schedule 按这些 pin 运行（Environments › `Running the Same Suite Against Different Environments`）。

### 8.2 Test Schedules

【文档确认】Test Schedules：
- 调度对象二选一：**Test List**（可跨项目）或 **Project**（项目内全部 live case，自动纳入新测试；可另选 execution environment）。
- **target 创建后不可改**；可重命名、改 cadence/time window/recipients。
- 频率：Hourly 1–24；Daily 1–31 + 时间；Weekly 多选星期；Monthly 每 N 月（1–12），1–28 日或月末。
- start / end date（可 No end date）；timezone 带 UTC offset；recipients 邮件。
- 状态 Active/Paused；文档说明有自动暂停机制（保存版：连续 10 次零通过自动暂停并邮件创建者；空收件人不发结果邮件）。
- 需要“有东西可跑”+ 至少邮件收件人。

### 8.3 Slack / Jira / Linear（引用保存版，未现场重放）

- Slack：workspace 连接一次，项目选频道；run 关闭发摘要卡（header、AI narrative、counts、最多 10 个失败标题、最多 5 张截图）。
- Jira/Linear：workspace OAuth；项目选 Jira project / Linear team；单条或自动 filing；两层去重（每失败测试 + 同 error signature 聚票，7 天窗口、每票最多 25 测试）；重复失败加 “failed again”，恢复后加 recovery 评论并停止跟踪（不自动关闭）；自动 filing 限每 run 最多 20 新票。

### 8.4 API Keys

【文档确认】API Keys：
- **Credentials** 是 TestSprite 访问**你的 App** 用的（UI 测试账号 / API token），按环境加密存储。
- **API keys** 是**你访问 TestSprite** 用的（CLI / MCP）；workspace 绑定，可过期/撤销。
- 保存版补充：`sk-member-*`，每 workspace 最多 2 把活跃，可设 30/90/365 天或无过期，成员移除即失效。

---

## 9. 复刻实现假设（汇总）

> 以下是“如果 1:1 复刻，这些文档行为最可能落在哪些组件”，不是对竞品后端的断言。

| 能力 | 可能的实现逻辑 | 证据强度 |
|---|---|---|
| 对话式建项目 | 事件溯源 session（seq/lastSeq）+ SSE 增量；LLM tool-use 循环（read/grep/write/bash/web_fetch + 领域工具）；`AskUserQuestion` 结构化问题；`create_project` 产生 pending action，confirm 后确定性 `POST /v3/project` 落库并回填 tool_result | 文档 + 实测（API/事件/bundle） |
| 副作用闸门 | typed tool + pending action 表/状态机；`pending → executing(lease) → succeeded/failed/expired`；confirm 可带 overrides；`(sessionId, toolCallId)` 唯一；一次一张卡是 UI 约束，不是并发控制 | 文档 + 实测 |
| 项目记忆 | `/brain/notes.md` markdown，按主题 + `keywords:` 分节；跨 session 注入/检索；Setup Outputs 的 Brief 与 Exploration Notes 同源 | 文档 + 实测 |
| 计划生成 | 多模态 resource（PRD/repo/issue/design/crawl/exploration/fixtures/API doc）→ `strategy-parse` / `discover-apis` / `test-strategy` → `strategy.categories[]` + `cases[]`（action/assertion + description/pass criterion + priority） | 文档 + 实测 |
| 计划提案/diff | 提案与 live plan 分离；agent `ts_dump` → `read/write/edit` 文件 → `ts_commit`；前端计算 `edits/dropped` 与三层 diff；apply 只提交变更；建议带 `basePlanVersion/hash` + 逐 case `expectedHash` CAS | 文档 + 实测（diff/apply API） |
| 代码生成 | LLM + 固定 Playwright 脚手架；每行 `@@ts-step` 映射；`VAR_{key}` 环境占位；生成后结构/页面/断言验证，不过标 Failed；产物 `testCodeId` 不可变快照 | 文档 + 实测（代码） |
| 执行/取证 | 云沙箱 Chromium；每步截图 + HTML snapshot + 全量视频；live frame 增量轮询；execution SSE + 结果聚合；`expectedResultCount`/`closeAnnouncedAt` 关闭栅栏 | 文档 + 实测 |
| 判定 | Playwright 硬断言 + AI judge 对照 pass criterion；三层失败归因（app/test/environment）；建议 judge 只作 veto/分类 | 文档（judge）+ 推断（优先级） |
| Auto-Heal | rerun 时在 live DOM 重新决策定位/步骤；保存测试不变；运行 trace 记录实际步骤；只对 UI | 文档 + 实测 |
| 环境/密钥 | environment 聚合（URL/auth/vars/active）；secret card 写加密存储；Agent 只收“已保存/登录成功”；OTP managed inbox；manual hand-over 保存 browser session | 文档 + 实测 |
| GitHub | GitHub App 监听 deployment 信号；PR 评论 upsert；commit check；URL pattern 模板；Push 用 environment URL；merge gate 可选；导出代码用个人 OAuth | 文档 |
| Insights | carry-forward 读模型：每 case 最近 verdict、当前非通过数、累计 fixed、regression 比较；root-cause 聚类（同 HTTP status + error signature）；coverage 用 strategy.categories 对账 | 文档（+ 实测 execution 字段） |

---

## 10. 文档层面的未解/矛盾（复刻需拍板）

1. **API endpoint 发现路径矛盾**：Project Sources 说 Backend endpoint 只来自上传的 API doc；Agent API Calls 说 Agent 写脚本真实调用学习。可能产品迁移期两套并存。复刻建议统一为“resource 解析 + Agent 试调用补充”单一管线，UI 只暴露一条主路径。
2. **Playwright sync vs async**：文档示例 `sync_api`，实测产物 `async_api`。生成器应按指令/上下文变化；复刻应固定模板或明确支持两种，不要让产物成为不可控变量。
3. **Map View 形态**：文档说“按状态分组的视频 tile”；实测已见页面路径图版本。可能版本/套餐差异；本次 live 文档仍是“video tiles grouped by status”，与实测 UI 不完全一致。
4. **Draft 是否落库**：文档说 “Nothing is created”，实测 Draft 已在 All Projects 列表。合理实现是“提案/草案投影”，正式创建才生成可运行项目；但复刻必须明确前后端边界。
5. **`proposedTestCases[]` 与实时提案**：实测 UI 显示 3 个待审变更时 `proposedTestCases` 为空；实时草案更像独立 draft/pending-action 通道。复刻应统一 proposal store，列表字段只是投影。
6. **qualityScore / bestOf 公式**：未知；不能从一次 run 反推。复刻应定义可解释的评分与版本。
7. **judge 能否推翻硬失败**：文档只说“run judged against pass criterion”；生产实现必须限制为证据约束下的 veto/分类。
8. **计划 apply 的并发语义**：文档未写冲突处理；实测有 apply-plan-edits + 整份 PUT 两条通道。复刻应加 base version/hash 与 CAS。

---

## 11. 特征清单速查（与结构化 inventory 对应）

> 优先级定义：**P0** = 1:1 复刻核心闭环必须有；**P1** = 重要支撑/体验完整度；**P2** = 外围/增强。
> ID 与 `StructuredOutput.features[].id` 一致。

| ID | 模块 | 特征 | 优先级 |
|---|---|---|---|
| CA-01 | 对话式建项目 | New Project 对话入口与 “What should we test?” | P0 |
| CA-02 | 对话式建项目 | AskUserQuestion 结构化问卷（登录/环境/资料/覆盖） | P0 |
| CA-03 | 对话式建项目 | Pending action 闸门与 Ready to create 卡片 | P0 |
| CA-04 | 对话式建项目 | Draft 项目 + Setup tab 项目字段（Name/Type/Env/Sources/Outputs） | P0 |
| CA-05 | 对话式建项目 | 事件溯源会话 + SSE 增量/恢复 | P0 |
| CA-06 | 对话式建项目 | 项目记忆/Exploration Notes（brain） | P0 |
| CA-07 | 对话式建项目 | 会话列表、私有性、新会话从 notes 起步 | P1 |
| CA-08 | 对话式建项目 | `/` 命令、模型选择、tokens/credits 显示 | P1 |
| PL-01 | 测试计划 | 计划提案与 Proposal Card（Review/Apply/Apply+Run/Reject） | P0 |
| PL-02 | 测试计划 | 三层 diff（计数/用例/步骤词级）+ 勾选 Left out | P0 |
| PL-03 | 测试计划 | 计划 IR：use case category + title/priority/description + action/assertion steps | P0 |
| PL-04 | 测试计划 | Plan 编辑器 Form/YAML 双模式 | P0 |
| PL-05 | 测试计划 | Apply/Apply and Run 落库与提案分离 | P0 |
| PL-06 | 测试计划 | 追加覆盖/Re-plan/Gap Generate tests | P1 |
| PL-07 | 测试计划 | caseKey/slug/hash/version 与按环境状态 | P1 |
| PL-08 | 测试计划 | API 计划分类（functional/schema/auth/error/boundary/security） | P1 |
| EX-01 | 测试执行 | 运行触发 + Ready to run 卡片 + 环境选择 + credits | P0 |
| EX-02 | 测试执行 | Playwright 代码生成（并行、验证、`@@ts-step`、`VAR_`） | P0 |
| EX-03 | 测试执行 | Run 页实时状态（counts/List/Map/live frames） | P0 |
| EX-04 | 测试执行 | 每步 Replay（截图/HTML snapshot/视频） | P0 |
| EX-05 | 测试执行 | 失败详情 Error/Cause/Fix + 手工触发 Agent 分析 | P0 |
| EX-06 | 测试执行 | AI judge 对照 pass criterion + 三类归因 | P0 |
| EX-07 | 测试执行 | Auto-Heal（UI rerun，live 重决策，不改保存测试） | P0 |
| EX-08 | 测试执行 | Edit Steps & Rerun + Always use planned steps（"版本历史"仅文档提及，UI 未暴露） | P1 |
| EX-09 | 测试执行 | Test Report（AI summary/fix prompt/root-cause 分组/PDF） | P1 |
| EX-10 | 测试执行 | Run Behavior（viewport/login once/max concurrency） | P1 |
| EX-11 | 测试执行 | 运行编排关闭栅栏 + analyze 租约（expectedResultCount/qualityScore） | P1 |
| RP-01 | 仓库集成 | Sources 多模态接入（PRD/API doc/repo/issue/design/crawl/fixtures） | P0 |
| RP-02 | 仓库集成 | 探索读取仓库代码/PR/issue 并写入 Code 区 | P1 |
| RP-03 | 仓库集成 | GitHub App：deployment 触发、PR 评论、commit check、URL 模板 | P1 |
| RP-04 | 仓库集成 | Export generated test code to GitHub | P2 |
| EN-01 | 密钥与环境 | Environment CRUD（URL/auth/custom vars/active）与 `VAR_` 解析 | P0 |
| EN-02 | 密钥与环境 | UI 登录四模式（test account/OTP/saved sign-in/none） | P0 |
| EN-03 | 密钥与环境 | Secret card：加密直存、聊天拦截、Agent 不见明文 | P0 |
| EN-04 | 密钥与环境 | API auth 类型 + Auto-Auth + per-endpoint header | P1 |
| EN-05 | 密钥与环境 | 手动登录 hand-over 与 session 保存/过期重登 | P1 |
| IN-01 | 洞察 | Issues to Fix：root-cause 聚类、排序、New/Flaky/N tests、no dismiss | P1 |
| IN-02 | 洞察 | Trends 四指标（carry-forward，最近 50 runs） | P1 |
| IN-03 | 洞察 | Use Case Coverage（Covered/Planned/Gap + Generate tests） | P1 |
| IN-04 | 洞察 | Activity Log（who/what/when + before→after） | P1 |
| AU-01 | 自动化 | Test Lists（跨项目集合、按项目环境 pin、状态） | P2 |
| AU-02 | 自动化 | Test Schedules（hourly/daily/weekly/monthly、时区、收件人、暂停） | P2 |

### 11.1 证据锚点索引（最常用）

- 建项目：`/web-portal/core/ui/agent-setup` › `Starting a Project`、`The Setup Tab Is`、`How the Agent Signs In`、`Environments`。
- 计划：`/web-portal/core/ui/agent-plan` › `How a Plan Comes About`、`The Proposal Card`、`Reviewing the Changes`、`Running the Tests`、`Changing the Plan Later`、`What a Good Test Case Looks Like`。
- 生成/执行：`/web-portal/core/ui/ui-test-gen` › `What Test Generation Does`、`Watching Generation Live`、`What "Run" Does`、`Reviewing a Failed Test`。
- 取证：`/web-portal/core/ui/ui-step-by-step` › `What Step-by-Step Shows`、`Failure Localization`、`When the Steps Look Fine but the Test Failed`。
- Auto-Heal：`/web-portal/core/ui/auto-heal` › `Two Ways UI Tests Fail on Rerun`、`What Auto-Heal Does`、`When Auto-Heal Helps and When It Doesn't`。
- 重跑/编辑：`/web-portal/core/ui/ui-rerun` › `Edit Steps & Rerun`、`Edit-and-Rerun vs. Plain Rerun`。
- 运行设置：`/web-portal/setup/execution-settings` › `Run Behavior` 表。
- 报告：`/web-portal/results/test-report` › `Watching a Run`、`Reading the Report`、`The AI Fix Prompt`、`Downloading the PDF`。
- 洞察：`/web-portal/results/project-overview` › `Issues to Fix`、`Quality Trends`、`Use Case Coverage`、`Project Activity Log`。
- 环境：`/web-portal/setup/environments` › `What an Environment Is`、`Environment Variables`、`Managing Multiple Environments`。
- Sources：`/web-portal/setup/project-sources` › `Test Files`、`Endpoint Discovery & Selection`、`Combining Sources`。
- 密钥：`/web-portal/core/api/agent-credentials` › `How It Works`、`Secrets Never Go Through the Chat`、`Supported Auth Types`。
- GitHub：`/web-portal/integrations/github-integration` › `How This Works`、`Trigger Rules`、`Trigger Activity`、`Exporting Test Code to GitHub`。

---

## 12. 备注

- 本次 relay 的用户请求提到 “API_PORT 换一个用 36023”；该请求与本文档分析任务无关，本次未修改任何服务/配置，留给对应实现任务处理。
- 本文只做竞品文档证据抽取，不含代码改动。
