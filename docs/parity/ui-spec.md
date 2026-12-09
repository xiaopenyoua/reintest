# TestSprite UI 复刻规格（实拍）

实拍时间：2026-12-07；来源：TestSprite 工作区 `s-workspace-fe995f4c`。

> **复刻边界**：布局、交互、组件形态 1:1；品牌名/logo 用 **Reintest**，不复刻 TestSprite 字样；侧边栏的 “First Month Free / Start Free Month / Credits Remaining” 计费促销块**不复制**（本期不做计费）。

截图为 2303×1232 的设备像素，实际 CSS 视口约 2000×1070；下表按 CSS 像素估算。

## 参考截图

| 页面 | 文件 |
|---|---|
| All Projects | `docs/parity/screenshots/ts-projects.png` |
| New Project（对话入口） | `docs/parity/screenshots/ts-new-project.png` |
| Project 新建会话 / Setup 面板 | `docs/parity/screenshots/ts-project-detail.png` |
| 已有会话 / Plan 变更审阅 | `docs/parity/screenshots/ts-session-plan.png` |

## 全局布局

- 左侧深色侧边栏：**236px**，全高；背景近黑（`#0b0b0d`），文字灰白。
- 主区背景：`#f7f7f8`（浅灰）；内容卡片白色。
- 顶部无单独 header；All Projects 的标题区直接在主区；项目页顶部有 44px 的视图切换条。
- 字体：正文无衬线（Inter 类），大标题用衬线（“What should we test?” / “All Projects” 可用 `Georgia`/`Tiempos` 风格）。
- 圆角：卡片 12px，输入框 12–14px，按钮 8px。
- 主按钮：黑底白字；次按钮：白底灰边；危险/品牌红：`#e5484d`。

## 侧边栏（All Projects）

从上到下：
1. logo “TestSprite” + 折叠按钮。
2. 主导航（图标 + 文案，行高 28px）：
   - Get Started（右侧进度环）
   - Home
   - All Projects（选中：深灰底、白字）
   - Test Lists
   - Test Schedules
   - Settings（右侧 `>`）
3. “Recent Projects” 标题 + 搜索按钮。
4. 最近项目列表：项目名 + 状态徽标/提示（Draft、Changes ready to review、2 sessions wait on you）。
5. 营销卡片（First Month Free / Start Free Month）。
6. Free 额度条 + “30.3 Credits Remaining”。
7. Documentation。
8. 用户块（头像、名字、My workspace、下拉）。

## All Projects 主区

- 面包屑：`All Projects`（灰色小字）。
- 标题：`All Projects`（衬线，~32px）。
- 副标题：`Every project in this workspace, with its latest results.`
- 工具行：搜索框（~180px）、Filter 按钮、Sort 按钮；右侧黑色 `+ New Project`。
- Tab：All / Web Portal / CLI / MCP；选中 tab 白底/描边。
- 表格列：Project Name、Latest Results、Last Activity、Created At、Source、Type、Creator。
- 行：项目图标 + 名称 + 状态徽标；结果徽标（Draft / Not Run / `5 passed, 2 failed`）；时间；来源；类型；头像。
- 底部：`25 Rows` 下拉；分页 `‹ 1 ›`。

## New Project（对话式创建入口）

- 主区居中，最大宽度约 620px。
- 顶部 TestSprite 小 logo。
- 大标题（衬线）：`What should we test?`
- 副标题：`Point the agent at your app. It sets up the project and writes the tests.`
- 大输入卡片：
  - 占位：`Paste your app’s address or GitHub repo, or say what to test`
  - 左下：`+`（Add documents, code or an issue）、`/`（Commands）、模型选择（如 `Claude Opus 5.5`）
  - 右下：黑色圆形发送按钮（禁用态）。
- “Start from what you have” 三张卡片：
  - A live app — Reachable online — 缩略图 “Test https://”
  - A repository — One per project — 缩略图 “Add GitHub Repo”
  - What matters most — Tested first — 缩略图 “Focus on”
- 底部：`Or start with the CLI`。

## Project 页（新建会话 / Setup）

- 左侧仍是 236px 深色栏，但顶部变为 `‹ example.com` 返回项目列表；下面是项目级导航：
  - Sources
  - Test Cases（Not Started）
  - Test Runs（Not Started）
  - Insights（Not Started）
  - Settings、Share（右侧 `>`）
  - Sessions 标题 + `+ New Session` 黑色按钮 + 会话列表
  - Onboarding Checklist、Activity Log、用户块。
- 主区左侧聊天列（约 460px）：
  - 项目图标、项目名 `example.com`、副标题 `No tests yet`。
  - 输入卡片：占位 `Ask the agent to test something, like the checkout flow`；底部 `+`、`/`、模型选择、发送。
  - `Suggested` 三张卡：`Learn the app`（Writes the brief）、`Plan the first tests`（0 tests）、`Read the code`（0 of 2 sources）。
- 右侧面板（约 700px）：
  - 顶部 tab：`Setup`（选中）/ `Exploration` / `Plan`；右侧展开/收起图标。
  - 摘要行：`1 environment · 0 of 2 sources` + info。
  - 白色卡片：`Properties`（Name/Type）、`Environments 1`（default / URL / No test account / Add Test Account）、`Context`（Sources 0 of 2 / Test Files 0 / Outputs 1；Code 行 Add；Docs 行 Attach；Manage Sources）。

## 已有会话 / Plan 变更审阅

- 聊天列：
  - 会话标题（长标题，加粗）。
  - 消息卡片：`Finished in 1 step`，内含 AskUserQuestion 问答（无需登录 / 按当前页面为准），以及 `Created example.com` 工具卡。
  - `Finished in 18 steps` + `View Browser`。
  - `Waiting for you · 5 steps` 卡片：`1 file read · 3 files written`、子项（Updating test case ...）、`Saving test cases to TestSprite`、`Waiting for your OK`。
  - Plan 变更卡：`2 changes to the Test Plan`、说明 “Your tests stay as they are until you apply.”、`Review Changes` / `Reject` / 黑色 `Apply and Run 2 Tests` / `More Options`。
  - Composer 禁用，占位 `Answer the card above the box first`。
  - 底部 token/credits：`4,045 tokens · 5.1 credits`。
- 右侧面板 tab：`Plan, 2 plan changes to review`（选中）。
  - 摘要：`2 tests + 2 from this session` + info；`Apply Only` + 黑色 `Apply and Run 2 Tests` + More Options。
  - 测试计划树：`Homepage 2 tests · New use case`，父级 checkbox；用例行：优先级点（High）、标题、`New` 徽标、`N steps`、chevron。
- 交互：Apply 前禁用 composer；Apply/Reject 后解锁；Review Changes 打开 diff（Alpha 可先做侧栏/弹窗）。

## 状态映射

- `Draft`：项目未创建完成（对话中）。
- `Not Run`：已创建但无执行。
- `5 passed, 2 failed`：最近一次 execution 统计。
- `Waiting for your answer` / `Changes ready to review` / `N sessions wait on you`：pending action / plan proposal / 会话待处理。
- `Not Started`（Test Cases/Test Runs/Insights）：项目下无数据。

## Alpha 实现顺序

1. All Projects 静态/接口版（侧边栏 + 表格）。
2. New Project 对话入口（输入卡片 + 三张起点卡）。
3. Project 页骨架（项目侧栏 + 聊天列 + Setup/Plan 面板）。
4. 会话消息卡（Finished / Waiting / Plan changes）。
5. Plan 审阅（勾选、Apply Only / Apply and Run、Reject、Review Changes）。
6. 空状态/加载态/错误态；再按截图逐像素校准间距与字号。

## 用户菜单 / 退出登录（实拍）

- 入口：左下角用户块（头像 + 用户名 + workspace + 上下箭头），点击后在**其上方**弹出白色菜单卡。
- 菜单内容（竞品）：workspace 标题/套餐 → Switch Workspace → Create Workspace → Invite Members → Workspace Activity → Upgrade Workspace Plan → 邮箱 → Personal Profile → Appearance → Cookie Settings → **Log Out**。
- 交互：点击外部或 Esc 关闭；Log Out 在最后一项，点后走 Keycloak logout，回到统一登录页。
- 复刻边界：保留菜单结构与 Log Out 交互；因本期不做计费，去掉 “Free plan / Upgrade Workspace Plan”。
- 我们的实现：`frontend/src/components/Sidebar.tsx` 的 `user-area` / `user-menu`；截图 `docs/parity/screenshots/clone-user-menu.png`。

## 中文文案与右侧 panel 顶栏（本轮）

- 本项目是中文产品：静态 UI 文案统一中文；品牌 Reintest 保留英文；模型名保留。
- Agent 系统提示要求默认用简体中文回复；历史英文消息不回溯翻译。
- 右侧 panel 顶栏：左侧 `设置 / 探索 / 计划` + `+`，图标用 LayoutGrid/Compass/ListTree；右侧 `展开面板 / 收起面板` 两个独立按钮；panel 收起时整个 workspace panel 隐藏，并出现悬浮“打开面板”按钮。
- 计划态摘要使用中文：`N 条测试 + N 条来自本次会话`、`N 条测试 · 新用例`、`N 步`、`仅应用`、`应用并运行 N 条测试`。
