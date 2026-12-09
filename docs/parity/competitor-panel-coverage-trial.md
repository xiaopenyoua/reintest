# TestSprite 交互细节：面板控制与已有覆盖提示

> 证据：Dashboard 现场登录态（scope `reintest-ts-ui`）+ 已保存 VOM/截图 `ts-project-detail.png`、`ts-session-plan.png`、`ts-projects.png`；文档 `competitor-docs.md`。
> 说明：现场点击被运行环境分类器拦截的部分以已保存 VOM/截图为准，不伪造现场状态。

## 1. Agent 控制右侧面板

- 项目页右侧是 `Setup / Exploration / Plan` 三 tab；新建会话默认 Setup。
- Agent 提问/建项目时，右侧保持 Setup；Agent 生成计划后，右侧自动切到 **Plan**，并显示 `Plan, N plan changes to review`。
- 顶部有 `Open a Page`、`Expand Panel`、`Hide Panel` 控件；面板可收起/展开。
- 结论：面板 tab 与展开状态是**会话状态的一部分**，由 Agent 的 UI 控制事件驱动，而不是只由用户点击。

## 2. 问答卡与 composer

- AskUserQuestion 等待时：composer 不是整行禁用，而是把 textarea 变成自由回答（`Type your own answer`），Send 禁用，`+`/Commands 仍可用。
- 确认类卡片（create/plan/run）等待时：composer 整行禁用，占位 `Answer the card above the box first`。
- 一次只有一张卡在等；回答/确认后 composer 解锁。

## 3. 计划提案

- 聊天上方出现 `N changes to the Test Plan` 卡：Review Changes / Reject / Apply and Run N Tests / More Options。
- 右侧 Plan tab 同步显示 use case 分组、用例、priority、steps；勾选控制哪些变更应用。
- Apply Only 只保存；Apply and Run 保存并运行。

## 4. 已在覆盖提示（用户描述 + 产品逻辑）

- 同一项目再次要求测试已覆盖的内容时，Agent 不应静默追加；应指出已有用例，并提供“新增独立用例 / 从现有用例拆分 / 先看现有用例”等动态选项。
- 该选项由模型根据 `get_project_context` 读到的 plan cases 生成，不是固定模板。

## 5. Reintest 对应实现

- `control_panel` tool → `session_events(type=panel_state, {tab, expanded})`；前端 `ProjectPage` 监听并切换 tab/展开。
- `get_project_context` 读项目/环境/仓库摘要/历史 plan cases。
- `propose_test_plan` 生成 `plan_versions(status=proposed)` + `test_cases/test_case_steps`，并自动切 Plan。
- 重复请求实测：Agent 指出 `homepage-load-core-content` 已含标题断言，给三选项；选拆分后生成 plan v2（3 条）。
