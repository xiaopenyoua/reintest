# TestSprite 竞品现场试用：对话式建项 / Pending Card / 计划提案 / Draft vs Created

> 试用日期：2026-12-07
> 工具：browser-skill CLI `bsk 0.6.0`（daemon protocol 2.0），Chrome 158.0.0.0 + browser-skill 扩展 0.6.0
> scope：`reintest-ts-ui`；本次 session：`evwr`；tab：`1973456669`
> 账号：已登录的 workspace `s-workspace-fe995f4c`（测试工作区）
> 性质：**只读试用**。只做页面导航、DOM/VOM 读取、截图；**未发送消息、未点选项、未确认/拒绝卡片、未创建/运行/删除任何东西**。
> 结论标记：**liveTrial = true**（bsk 可用且完成现场读取）。

## 0. 本次现场覆盖与限制

### 0.1 实际打开的页面（均为导航/只读）

| 页面 | URL | 现场结果 |
|---|---|---|
| 工作台首页 | `https://www.testsprite.com/dashboard` | 成功；看到 3 个 Recent Projects 及各自 pending 状态 |
| 草稿会话 | `.../o/s-workspace-fe995f4c/agent/61b8e198-5cfb-4458-b5c9-5bb9fd2fbbd5` | 成功；Draft + AskUserQuestion 卡片 |
| All Projects | `.../o/s-workspace-fe995f4c/projects` | 成功；Draft 行与 Created 行并排 |
| New Project 落地页 | `.../o/s-workspace-fe995f4c/agent/new` | 成功；“What should we test?” + composer |
| Created 项目 example.com | `.../projects/73178be7-0baf-47e7-a209-fc91ade96285/agent` | 成功；默认新建空会话页 |
| Plan 提案会话 | `.../projects/73178be7-0baf-47e7-a209-fc91ade96285/agent/d2ffe6be-b278-4e3d-b2c1-8a1852389da4` | 成功；**现场命中 Plan pending card + Plan tab** |
| Created 项目 orz.md | `.../projects/6a0615ff-8637-41a2-9d0e-c6b8f104a1ed/agent` | 成功；2 个会话均为 “Changes ready to review” |

### 0.2 限制（影响结论强度的地方）

1. **bsk click 被运行环境权限分类器拦截**（auto mode classifier，非 bsk 故障）。因此无法现场执行“点选项 / 切 tab / 勾选 checkbox / 点卡片按钮”这些动作；所有“动作之后”的状态改用官方文档 + 已保存 bundle 证据补足，并在文中单独标注。
2. 当前 workspace **没有处于 “Ready to create” 状态的会话**：唯一的 Draft 会话停在 AskUserQuestion；example.com / orz 的会话都已创建完成，pending 的是 Plan 变更。故 “Ready to create” 卡片的现场外观未复现，用文档原文 + 已存前端 bundle 证据描述。
3. 未创建新会话、未回答现有问卷，避免触发 Agent 继续跑、消耗 credits 或写入竞品。
4. 本次现场只读取当前 active tab；未接管其他 agent 的 session（`yczm`），用独立 scope 新开了 `evwr`。

---

## 1. 对话式创建项目

### 1.1 入口：New Project 落地页（现场）

【实测】URL：`/dashboard-v3/o/s-workspace-fe995f4c/agent/new`（VOM ctx `c8`）。

- 标题区：`What should we test?`，副标题 “Point the agent at your app. It sets up the project and writes the tests.”（截图 `ts-new-project.png`）。
- Composer（`@e343`）：
  - placeholder：`Paste your app’s address or GitHub repo, or say what to test`
  - 左侧 `+`（`@e344`，“Add documents, code or an issue”，has-submenu）
  - `Commands`（`@e345`）
  - 模型选择器 `Claude Opus 5.5`（`@e346`）
  - 右侧 `Send`（`@e347`）**disabled**（空输入）
- 下方 “Start from what you have” 三张快捷卡（`@e348–@e350`）：**A live app** / **A repository** / **What matters most**；底部 `Or start with the CLI`。

【推断】这是“新建会话”的入口，真正发送后即进入 `agent/sessions`（projectId 为空）的建项流程；发送后才会出现 `Running a command` 等侦察步骤。

### 1.2 AskUserQuestion 卡片（现场，核心）

【实测】草稿会话 URL：`/dashboard-v3/o/s-workspace-fe995f4c/agent/61b8e198-5cfb-4458-b5c9-5bb9fd2fbbd5`（VOM ctx `c3`）。页面为左侧栏 + 中间聊天，标题栏显示会话名 `测试 https://example.com 的页面标题、示例链接和基本可访问性` 与状态 `Waiting for your answer`。

#### 1.2.1 左侧与顶部状态

- 项目名：`New project`，旁边是 **`Draft`** chip（`@e67` aria-label = `New project, draft, back to All Projects`）。
- 左侧导航 `Sources / Test Cases / Test Runs / Insights / Settings / Share` 全部是 **StaticText（不可点）**，只有 `Sessions` 区可用。
- `New Session` 按钮（`@e68`）**disabled**。
- 会话列表项：`测试 https://example.com 的页面标题、示例链接和基本可访问性`，副状态 `Waiting for your answer`（`@e69`），右侧有 Delete（`@e70`）。
- 聊天头部：`Hide Panel`（`@e73`）。

#### 1.2.2 Transcript 中的等待块

【实测】消息流里先出现一个可折叠块：

```
Waiting for you · 2 steps          (@e74)
  ✓ Running a command              (@e75，已完成)
  • Asking you 3 questions         (@e76)
    Waiting for your answer
```

即：被闸门拦下的工具调用在 transcript 中以 **“Waiting for you · N steps”** 折叠块出现；“Asking you 3 questions” 是当前等待项。真正的交互卡不在可滚动消息流里，而是 **固定在输入框上方的 dock 区**（见 1.4）。

#### 1.2.3 卡片本体

【实测】卡片结构（VOM + DOM）：

- 多 Tab 向导（`tablist aria-label="The agent's questions"`）：
  - `登录`（`@e77`，selected）
  - `环境`（`@e78`）
  - `资料`（`@e79`）
- 当前问题（h2）：`https://example.com 测试时需要登录吗？`
- 选项按钮（`aria-pressed="false"`，可点选）：
  - `无需登录 (Recommended)` / `公开页面，直接访问即可测试`（`@e80`）
  - `需要账号登录` / `之后通过安全卡片提供测试账号`（`@e81`）
- 底部提示：`Or type your own answer below`
- 右下 `Next`（`@e82`）**disabled**（未选项时）。
- 选项按钮的 DOM：`<button type="button" aria-pressed="false" class="... border-[var(--color-border-default)] ...">`，说明是“可选中”而非提交按钮。

【实测】只渲染当前 tab 的问题；`环境` / `资料` 两题的正文不在当前 DOM 中（只有 tab 标签），切换 tab 才加载。`js`/DOM 里搜不到 “生产环境”“只读”“可操作”“WCAG”。

【既有证据】保存的登录态实测（`/tmp/ts_docs/evidence.md` §3.5、§6.x）记录了三问：是否登录；是否生产环境（只读 vs 可操作）；是否有 PRD / WCAG 标准。与现场三 Tab 的语义一致。

#### 1.2.4 此时 Composer 的真实行为（重要修正）

【实测】当 AskUserQuestion 卡片等待时，composer **不是整行禁用**，而是被“征用为自由文本回答框”：

| 控件 | 状态 | 现场证据 |
|---|---|---|
| textarea | **enabled** | `placeholder="Type your own answer"`，`aria-label="Message the agent"`（`@e83`），无 `disabled` |
| `+` Add documents | **enabled** | `@e84` 无 disabled |
| `Commands` | **enabled** | `@e85` 无 disabled |
| 模型 `Claude Opus 5.5` | enabled | 文案可见 |
| `Send` | **disabled** | `@e86` disabled；输入为空时不发送 |
| 卡片 `Next` | **disabled** | 未选项时 disabled |

底部计量：`715 tokens · 0.6 credits`。

【推断】交互逻辑：
1. 点选某个选项 → 该按钮 `aria-pressed=true`、`Next` 解禁；
2. `Next` 进入下一 Tab（环境 → 资料）；
3. 每一题的答案以结构化 `answers` 通过 messages 回传（不是 confirm pending action）；
4. 全部答完后卡片消失，Agent 继续侦察并调用 `create_project`。
> 由于 click 被权限拦截，“点选后 Next 解禁 / 下一 Tab”属于推断（与 `disabled` 属性、文档“choices arrive on a card you can click”一致），未现场点击验证。

### 1.3 “Ready to create” 卡片（文档 + 既有 bundle 证据，未现场复现）

> 现场唯一 Draft 会话停在 AskUserQuestion，未进入 create_project 阶段；为避免写竞品，未回答问题推进。因此本节 **不是 live 截图**，而是官方文档原文 + 已保存前端 bundle 证据。

【文档确认】`docs.testsprite.com/web-portal/core/ui/agent-setup.md`：

- Draft 定义：“**Nothing is created until you create it.** While the project is a proposal it is a **Draft**: it shows in **Recent Projects** and **All Projects** with a `Draft` badge, and the Setup tab reads *"{name} · proposed, not created"*.”
- Review and create：“A card above the chat box reads **Ready to create {name}**. Click `Review` to check it on the Setup tab, `Create Project` to create it, or `Not Now` to keep talking.”
- 创建后：“Once the project exists, the chat shows **Setup confirmed**, and the agent goes on to explore the app and propose test cases.”

【文档确认】`core/ui/quickstart.md` Step 2 同文；`getting-started/overview.md` 也写 “Nothing is created until you click Create Project”。

【既有 bundle 证据】`/tmp/ts_docs/analyses.json`、`evidence.md` §3.1/§3.8：

- 需确认的 custom tool 白名单：`create_project, ts_commit, ts_run, ts_secret, ts_connect`。
- 文案映射：`create_project → "Project ready to create"`；`ts_commit → "Changes ready to review"`；`ts_run → "Run ready to start"`；`AskUserQuestion → "Waiting for your answer"`。
- `create_project` 参数：`name / type / environment / url / auth / sources`；后端只落 pending action，不创建项目。
- 确认接口：`POST /agent/pending-actions/{id}/confirm`，body 可带 `overrides`；前端在 `Create Project` 时把 Setup 草案编辑结果作为 overrides 一并提交。
- `Review` 的作用：打开 Setup tab 预审 Name / Type / Environments（地址、登录方式）/ Context（Sources、Test Files、Outputs）。
- `Not Now`：不确认，卡片收起，继续对话；Agent 会问要改什么。
- 真实创建：confirm 后由服务端确定性 handler 执行 `POST /v3/project`（+ default environment + sources），返回 `projectId`，随后 chat 出现 `Created {name}`，Agent 转入探索。

【推断】“Ready to create” 卡片与 Plan 卡一样，是 dock 在 composer 上方的 pending action 卡；创建前项目只以 Draft 投影存在（列表 + 会话 + Setup 草案），不是“完全没有记录”。

### 1.4 Composer 锁定矩阵（现场两类卡片对比）

【实测】两类卡片的 composer 行为不同：

| Pending 类型 | Composer 文本区 | placeholder | `+` / `Commands` / 模型 | `Send` | 卡片自身按钮 |
|---|---|---|---|---|---|
| **AskUserQuestion**（问卷） | **enabled**，作为“自由文本回答” | `Type your own answer` | enabled | disabled（空输入） | 选项 + `Next` |
| **确认类卡片**（Plan / create / run / secret / connect） | **disabled** | `Answer the card above the box first` | **全部 disabled** | disabled | Review / Reject / Apply and Run / More Options 等 |

【实测】确认类卡片的现场证据（Plan 会话）：textarea `@e160` disabled，placeholder `Answer the card above the box first`；`+` `@e161`、`Commands` `@e162`、模型 `@e163`、`Send` `@e164` 全部 disabled。

【文档确认】“A card above the chat box is waiting for your decision. Only one waits at a time; answer it, and the chat box opens again.”（agent-setup.md）

---

## 2. Pending Card 生命周期

### 2.1 出现位置

【实测 + DOM】pending card 不是 transcript 里的消息气泡，而是 **固定在输入框上方的 dock 区**：

- Plan 会话 DOM 中，卡片位于 `div.shrink-0.px-[var(--chat-gutter)].pb-4.pt-2` 容器内，位于可滚动消息流之后、composer 之前。
- 同一结构也出现在 AskUserQuestion 卡片上（草稿会话 DOM 同样只有这个 `shrink-0 ... pt-2` 容器包住卡片）。
- 消息流里对应的是 **`Waiting for you · N steps`** 折叠块：展示被闸门拦下的 tool call 及其内部步骤，末尾状态为 `Waiting for your answer`（问卷）或 `Waiting for your OK`（提交类）。
- 因此“卡片在哪里”应理解为：**底部 dock 的 single pending action**；transcript 只展示被阻塞的工具调用摘要。

### 2.2 一次只等一张

【实测】草稿会话：`Asking you 3 questions` 等待时 `New Session` 被禁用。Plan 会话：Plan 卡等待时 composer 整行禁用。工作台首页也按项目聚合 pending：
- Draft 项目卡片：`Draft` + `Waiting for your answer`
- example.com 卡片：`Changes ready to review`
- orz 卡片：`2 sessions wait on you`（按钮 `@e240`）

【文档确认】“一次只有一张卡在等；答完聊天框才解锁。” / “Only one waits at a time; answer it, and the chat box opens again.”

### 2.3 什么解锁 composer

【文档 + 推断】以下任一动作完成后，卡片消失、composer 恢复 `Message the agent` 默认态，Agent 继续：

- **AskUserQuestion**：所有问题答完并提交 → Agent 继续侦察/create_project。
- **Plan 卡**：`Apply and Run N Tests` / `Apply Only` / `Reject` 任一 → 解除阻塞（Apply/Reject 都推进会话）。
- **Ready to create 卡**：`Create Project`（confirm）/ `Not Now`（reject/继续聊）。
- **Run 卡**：`Run` / `Not Now`。
- **Secret / Connect 卡**：保存 / 拒绝。

【现场验证】解锁后的状态未直接复现（只读限制）。但 Plan 卡等待时 composer 的 `disabled` + 固定 placeholder 是“未解锁”的直接证据。

### 2.4 各按钮作用

| 卡片 | 按钮 | 行为 |
|---|---|---|
| AskUserQuestion | 选项按钮 | 选中当前题答案（`aria-pressed`），`Next` 解禁 |
| AskUserQuestion | `Next` | 进入下一题 Tab；最后一题提交全部答案 |
| Ready to create | `Review` | 打开右侧 Setup tab 预审草案（可改 Name/Type/Env/Sources） |
| Ready to create | `Create Project` | `POST /agent/pending-actions/{id}/confirm`，带 overrides；真正创建项目 + 环境 |
| Ready to create | `Not Now` | 不创建，继续对话；Agent 询问要改什么 |
| Plan | `Review Changes` | 打开/聚焦右侧 Plan tab 的提案 diff |
| Plan | `Reject` | 丢弃提案，撤销 Agent 未保存编辑 |
| Plan | `Apply and Run N Tests` | 保存勾选保留的变更并立即运行 |
| Plan | `More Options` → `Apply Only` | 只保存，不运行 |
| Run | `Run` / `Not Now` | 发起运行 / 暂不运行 |

---

## 3. 计划提案卡（现场命中）

### 3.1 命中状态

【实测】会话：`example.com` 项目下的 `测试 https://example.com 首页的标题和 More information 链接是否正常`，URL `.../projects/73178be7-.../agent/d2ffe6be-b278-4e3d-b2c1-8a1852389da4`（VOM ctx `c5`）。

- 会话头部：标题 + `2 plan changes to review` + 右侧 `New`（`@e155`，即 “+ New” 新会话）。
- 左侧会话项：`2 plan changes to review`（`@e145`）。
- 聊天 transcript 现场可见完整前序：
  1. `Finished in 1 step`
  2. 两轮 AskUserQuestion 的已答结果：`https://example.com 是公开页面，我按“无需登录”来建项目，可以吗？` → `无需登录 (Recommended)`；`“正常”的标准按哪种来判断？` → `按当前页面为准 (Recommended)`
  3. **`Created example.com`**（项目名 `example.com`）
  4. `Finished in 18 steps` + `View Browser`
  5. 追问：`首页已没有“More information”链接，现在唯一的链接是“Learn more”…测试用例怎么写？` → `改测 Learn more (Recommended)`
  6. `Waiting for you · 5 steps`：
     - `1 file read · 3 files written`
       - `Updating test case HOME-TITLE`
       - `Updating test case HOME-LEARN-MORE-LINK`
       - `Reading the project's notes`
       - `Updating the project's notes`
     - `Saving test cases to TestSprite` — `Waiting for your OK`
  7. 底部 dock：Plan 提案卡

> 说明：`Created example.com` 是聊天里的创建完成事件。文档写的是 “Setup confirmed”；现场实际文案为 `Created {name}` + 项目名卡片。（复刻时以现场为准，或两者都兼容。）

### 3.2 卡片文案与按钮（现场）

【实测】dock 卡片：

- 标题：**`2 changes to the Test Plan`**
- 说明：**`From this session’s agent. Your tests stay as they are until you apply.`**
- 按钮（按 VOM 顺序）：
  - `Review Changes`（`@e156`）
  - `Reject`（`@e157`）
  - `Apply and Run 2 Tests`（`@e158`，主按钮）
  - `More Options`（`@e159`，下拉箭头）
- 下拉内是 `Apply Only`（DOM 中唯一一次出现 `Apply Only`，位于 dropdown 内容里）。

### 3.3 右侧 Plan tab（现场）

【实测】右侧 “Beside the chat” tablist：

- `Setup`（`@e165`）
- `Exploration`（`@e166`）
- **`Plan, 2 plan changes to review`**（`@e167`，selected）
- 右上还有 `Open a Page` / `Expand Panel` / `Hide Panel`。

Plan tab 内容：

- 顶部统计：**`2 tests` `+` `2 from this session`** + ⓘ 信息按钮。
- 顶部操作：`Apply Only`（`@e185`）+ `Apply and Run 2 Tests`（`@e186`）+ `More Options`（`@e187`）。
- 分组：
  - 组 checkbox：**`Include every change in Homepage`**（`@e188`，checked）
  - 组标题：`Homepage` `+2` `2 tests · New use case`
  - 用例 1：checkbox **`Include Learn more 链接跳转到 IANA 说明页`**（`@e189`，checked）；按钮 `High priority Learn more 链接跳转到 IANA 说明页 New 5 steps`（`@e190`）
  - 用例 2：checkbox **`Include 首页标题正确显示`**（`@e191`，checked）；按钮 `High priority 首页标题正确显示 New 3 steps`（`@e192`）

【实测 DOM】3 个 checkbox 均为：

```html
<button type="button" role="checkbox" aria-checked="true" data-state="checked" value="on" data-slot="checkbox">
```

即 Radix `role=checkbox`，组/用例两级都可勾选；组勾选对子项做全选/半选控制。

### 3.4 Left out / 勾选语义（文档确认，未现场点选）

【文档确认】`core/ui/agent-plan.md`：

- 每条变更都有 tick；“Untick one and it is marked **Left out**: it isn't applied, and the rest still are.”
- 取消某用例后，其所属 use case 的 tick 显示 **part-ticked（半选）**。
- 顶部计数是 diff：`+新增 / ~修改 / −删除`；未变用例折叠在 `Unchanged` 下。
- `Apply and Run` 保存并运行；`Apply`（卡片下拉里的 `Apply Only`）只保存。

【既有证据】`/tmp/ts_docs/evidence.md` §4.2：diff 在客户端算，`edits`/`dropped` → `plan + diff`；只提交变更 `POST /v3/project/{id}/test-case/apply-plan-edits`；0 变更提示 “Nothing to save”。

【实测旁证】保存的 `ts-live-plan-diff-orz.png` 展示了 `Changed / 9 steps / 3 unchanged steps`、步骤内词级红绿 diff、`Unchanged 4 tests` 折叠、顶部 `7 tests · ~3 from this session` 与 `Apply Only / Apply and Run 3 Tests`。可作为 diff 视觉与交互的补充现场证据。

> 本次未点 checkbox（只读限制 + click 被权限拦截），所以 “Left out” 的取消后视觉未现场复现；语义以文档与既有 bundle 为准。

### 3.5 Plan 提案的触发与数据（既有证据）

- 触发：聊天 `/plan`、空 Plan tab 的 `Plan the Tests`、Test Cases 的 `Add Tests with AI`；Agent 探索后自动提案。
- 计划按 use case 分组；每条含 title / description / priority / steps（action 与 assertion 两类）。
- 提案是 pending action：`toolName=ts_commit → "Changes ready to review"`；session `idle + stopReason=requires_action`。
- 应用：`apply-plan-edits`（只提交变更）；整份覆盖走 `PUT /v3/project/{id} {testPlan}`。
- 数据模型：`strategy.categories[].caseKeys` + `cases[]`（caseKey/hash/slug/version/testStatus/processStatus/statusByEnvironment）。

---

## 4. Draft 项目 vs Created 项目的 UI 差异

### 4.1 列表层（工作台 / All Projects）

【实测】工作台 Recent Projects（VOM ctx `c2`）：

| 项目 | 卡片文案 | 状态 |
|---|---|---|
| orz.md AI Novel Writer | `2 sessions wait on you` | Created |
| example.com | `Changes ready to review` | Created |
| New project | **`Draft`** + `Waiting for your answer` | Draft |

【实测】All Projects 表格（VOM ctx `c7`）：

| 行 | Project Name | Latest Results | Type | Source |
|---|---|---|---|---|
| Draft | `New project` + `Draft` chip（`@e269`） | `—` | `—` | Web Portal |
| Created | `example.com` | `Not Run` | `Frontend` | Web Portal |
| Created | `orz.md AI Novel Writer` | `5 passed, 2 failed` | `Frontend` | Web Portal |

差异结论：
- Draft 在 Project Name 单元格后有 **Draft chip**；
- Draft 的 Latest Results 与 Type 都为 `—`（尚未确定类型/未运行）；
- Created 有明确 `Frontend` 类型和运行状态（`Not Run` 或 passed/failed）。
- 两者都可出现在 Recent Projects / All Projects，说明 **Draft 已是可见记录**（不是完全不存在）。

### 4.2 项目页层

【实测】Draft 页（草稿会话，ctx `c3`）：

- 头部：`New project` + **`Draft`** chip；返回链接 aria-label = `New project, draft, back to All Projects`。
- 左侧导航：`Sources / Test Cases / Test Runs / Insights / Settings / Share` 全部 **StaticText（禁用/不可点）**；只有 `Sessions` 可用。
- `New Session` **disabled**。
- 会话区：唯一会话 `Waiting for your answer`。
- 右栏：现场为折叠/不显示；其 Setup 占位 DOM 文案为：
  - **`No project yet`**
  - **`The agent proposes one in the chat. Its name, type and environment show here.`**
- 没有可见的 `Setup / Exploration / Plan` 项目面板内容。

【实测】Created 页（example.com / orz）：

- 头部：`example.com`（无 Draft chip）；返回链接 aria-label = `example.com, back to All Projects`。
- 左侧导航：`Sources` 是 **link**（可点）；`Settings`、`Share` 是 **button**（可点）；`Test Cases / Test Runs / Insights` 显示 `Not Started`（StaticText，未开始/暂不可点）。
- `New Session` 是 link（可点）。
- 右栏（example.com 新建会话页，ctx `c4`）：
  - tablist `Setup`（selected）/ `Exploration` / `Plan`
  - Setup 内容：Properties（Name=`example.com`, Type=`Frontend`）、Environments 1（`https://example.com/`、`No test account`、`default`）、Context（Sources 0 of 2 / Test Files 0 / Outputs 1）、`Add code` / `Attach docs` / `Manage Sources`。
- Plan 会话（ctx `c5`）右栏选中 `Plan, 2 plan changes to review`，展示 diff 与勾选项（见第 3 节）。

【文档确认】Draft 期间 Setup tab 标题为 `{name} · proposed, not created`；Create Project 后 chat 显示 `Setup confirmed`（现场看到的是 `Created {name}`）。

### 4.3 创建前后的语义差异（复刻要点）

1. **记录存在性**：Draft 已出现在 Recent Projects / All Projects / 会话列表，带 Draft chip；但尚未执行正式创建 handler。文档的 “Nothing is created until you click Create Project” 是**业务语义**上的“未创建”，不是“列表里查不到”。
2. **可编辑性**：Draft 阶段 Setup 的 Name/Type/Env/Sources 可预审、可改，改动作为 confirm 的 overrides 提交。
3. **导航可用性**：Draft 页除 Sessions 外全部禁用；Created 页 Sources/Settings/Share 可用，Test Cases/Runs/Insights 视数据状态显示 `Not Started`。
4. **pending 状态贯通**：Draft 卡片显示 `Waiting for your answer`；创建后同一项目卡片可显示 `Changes ready to review` / `N sessions wait on you`。
5. **创建事件**：创建成功后 transcript 出现 `Created {name}`（现场），项目名卡片附在下方；Draft chip 消失，Setup 获得真实 Name/Type/Environment。

---

## 5. 对复刻实现的直接约束（从本次现场归纳）

1. **Pending action 单卡互斥**：会话同一时刻最多一张待确认卡；用 `status=idle + stopReason=requires_action` 表达，卡片由 `pendingAction.toolName` 映射（create_project / ts_commit / ts_run / ts_secret / ts_connect / AskUserQuestion）。
2. **卡片位置**：所有 pending 卡固定 dock 在 composer 上方（不在 transcript 滚动区）；transcript 用 `Waiting for you · N steps` 展示被拦下的工具调用与内部步骤。
3. **Composer 锁定分两类**：
   - AskUserQuestion：文本框改为自由回答（`Type your own answer`），`Send` disabled，`+/Commands` 仍可用；
   - 确认类：整行 disabled，placeholder `Answer the card above the box first`。
4. **一次答题/确认后解锁**：卡片消失，composer 恢复；Agent 继续或询问修改。
5. **Plan 提案**：dock 卡 + 右侧 Plan tab 同源；卡按钮 `Review Changes / Reject / Apply and Run N Tests / More Options→Apply Only`；Plan tab 顶部同样有 `Apply Only / Apply and Run N Tests`；两级 checkbox（use case 组 + 单用例），取消即 `Left out`，组半选。
6. **Draft 投影**：Draft 在列表可见并带 chip，Latest Results/Type 为 `—`；项目页导航仅 Sessions 可用；Setup 显示 `No project yet` 或 `{name} · proposed, not created`；确认后才落库并出现 `Created {name}`。
7. **事件流**：会话事件带单调 `seq`；答案/卡片动作也写回事件流（`user.message` / `testsprite.portal_message`），保证回放与审计。

---

## 6. 证据索引

### 6.1 本次新增截图（绝对路径）

- `/Volumes/ssd/projects-work/reintest/docs/parity/screenshots/ts-live-draft-askcard.png` — Draft + AskUserQuestion 卡（登录 Tab、两个选项、Next disabled、composer 自由回答）
- `/Volumes/ssd/projects-work/reintest/docs/parity/screenshots/ts-live-plan-card-example.png` — example.com Plan 提案卡 + Plan tab（2 个 checked 用例）
- `/Volumes/ssd/projects-work/reintest/docs/parity/screenshots/ts-live-all-projects.png` — All Projects 表格（Draft 行 vs Created 行）

### 6.2 既有截图（复用）

- `ts-live-draft-questions.png` — 同 Draft 问卷卡的另一张现场图
- `ts-live-plan-diff-orz.png` — Plan diff（Changed / Left out / Unchanged / Apply and Run）
- `ts-session-plan.png` — example.com Plan 卡与 Plan tab
- `ts-project-detail.png` — Created example.com 的 Setup 面板
- `ts-new-project.png` — New Project 落地页 composer 与快捷卡

### 6.3 本次保存的 HTML（绝对路径）

- `/tmp/parity_trial/dashboard.html` — 工作台 + Recent Projects pending 状态
- `/tmp/parity_trial/draft-session.html` — Draft 会话（问卷卡、composer、No project yet）
- `/tmp/parity_trial/example-agent.html` — Created example.com 新会话页（Setup）
- `/tmp/parity_trial/plan-session.html` — Plan 提案会话（卡、Plan tab、checkboxes、Apply Only）
- `/tmp/parity_trial/orz-agent.html` — orz 项目会话列表（两个 “Changes ready to review”）

### 6.4 现场关键 VOM refs

| 场景 | refs |
|---|---|
| Draft 页头/导航 | `@e67` New project＋Draft；`@e68` New Session disabled |
| Draft 等待块 | `@e74` Waiting for you · 2 steps；`@e75` Running a command；`@e76` Asking you 3 questions |
| Draft 问卷卡 | `@e77–@e79` tabs 登录/环境/资料；`@e80/@e81` 选项；`@e82` Next disabled；`@e83` 自由回答 textarea；`@e86` Send disabled |
| Plan 卡 | `@e156` Review Changes；`@e157` Reject；`@e158` Apply and Run 2 Tests；`@e159` More Options；`@e160` composer disabled |
| Plan tab | `@e167` Plan selected；`@e185` Apply Only；`@e186` Apply and Run 2 Tests；`@e188/@e189/@e191` checkboxes |
| All Projects | `@e267–@e269` Draft row；`@e282–@e290` Created example.com row |
| New Project | `@e343` composer placeholder；`@e347` Send disabled；`@e348–@e350` 三张起始卡 |

### 6.5 文档与既有 bundle 出处

- `docs.testsprite.com/web-portal/core/ui/agent-setup.md` — Draft 定义、`{name} · proposed, not created`、Ready to create 三按钮、Setup confirmed、单卡互斥
- `docs.testsprite.com/web-portal/core/ui/quickstart.md` — Step 1/2 建项、Step 4 Plan 卡与 Left out
- `docs.testsprite.com/web-portal/core/ui/agent-plan.md` — Review Changes / Apply and Run / Apply Only / Left out / 组半选
- `/tmp/ts_docs/live/*.md` — 上述文档的现场版本
- `/tmp/ts_docs/evidence.md` §3.1–§3.8、§4.1–§4.2 — pending action 映射、confirm/reject、SSE、plan 数据模型
- `/tmp/ts_docs/analyses.json` — create_project 卡片文案、overrides、Draft 投影、`Answer the card above the box first`

---

## 7. 未现场验证项（明确清单）

1. `Ready to create {name}` 卡片的实际 DOM/视觉（当前无处于该状态的会话）。
2. AskUserQuestion 点选后 `Next` 解禁、Tab 前进、最后一题提交后的文案（click 被权限拦截）。
3. Plan checkbox 取消后的 `Left out` 视觉、组 checkbox 半选（只读限制）。
4. confirm/reject/apply 之后 composer 解锁与 Agent 继续的具体时序（只读限制）。
5. “Setup confirmed” 文案（现场只看到 `Created {name}`；文档写 Setup confirmed）。

以上均已在正文标注来源（文档 / bundle / 推断），未伪称现场实测。
