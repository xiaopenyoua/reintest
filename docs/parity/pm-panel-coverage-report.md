# 项目感知交互迭代报告：面板控制 / 覆盖检测 / 计划卡片 / 执行

> 日期：2026-12-07 晚间
> 结论：竞品最关键的“项目感知对话”交互已在本项目跑通：Agent 控制右侧面板、动态提问、读取已有计划、重复覆盖提示、计划变更卡、Apply and Run、Runs 详情。

## 已交付

1. **Agent 控制右侧面板**：`control_panel` 写 `session_events(panel_state)`；前端自动切 Setup/Exploration/Plan 并展开/收起。
2. **项目上下文**：`get_project_context` 读取项目、环境、仓库摘要、历史 plan cases。
3. **动态提问**：AskUserQuestion 由模型按项目生成；真实 UI 已答 4 题并 resume。
4. **计划提案**：`propose_test_plan` 写 plans/plan_versions/test_cases/test_case_steps；`GET /v1/projects/:id/plan`；Plan tab 真实分组/步骤/勾选。
5. **重复覆盖检测**：同项目再次请求标题用例时，Agent 识别 p0 已含标题断言，给新增/拆分/查看三选项；拆分后生成 plan v2。
   再次请求链接导航时，Agent 识别 v2 已覆盖，给后退/href/多标签/更新四选项；选后退生成 plan v3（4 条）。
6. **计划变更卡**：聊天出现“N 条测试变更待应用”，按钮查看变更/拒绝/仅应用/应用并运行；composer 锁定。
7. **执行链路**：Plan apply/apply-and-run → execution + case results → pg-boss execution.run → runner 生成临时 Midscene config/YAML → runTestProject → 写 case 状态/report artifact → execution completed。
8. **Runs 列表/详情**：2.5s 轮询，显示状态/进度/失败分类/HTML report。
9. **中文 UI**：静态文案中文化；Agent 默认中文；品牌 Reintest；不复制计费促销块。

## 实测证据

- 创建闭包：Example.com Smoke 由 Draft→Created；AskUserQuestion 4 题；create_project 确认；resume。
- 面板事件：DB `panel_state` 多条 `{tab:"plan", expanded:true}`。
- 计划版本：v1 2 条 → v2 3 条 → v3 4 条；Plan tab 实时更新。
- 执行：execution `69c55fa3` completed 2/2；新 execution `210e2711` 4 条入队。
- 失败原因：旧断言基于 example.com 旧页面文案，当前页面已变化；执行链路本身成功。

## 仍未 1:1

- 三层 diff、勾选 Left out、Form/YAML 编辑。
- Run 前独立确认卡 + environment 选择。
- Step 级截图/HTML/result_steps。
- Test Cases / Insights 页面。
- Gitea 代码工具注册、Secret 卡片、Draft 清理、CI/Docker。

## 后续补充（同日晚间）

- **执行链路**：Plan Apply/Apply and Run → execution + case results → pg-boss `execution.run` → runner 生成临时 Midscene config/YAML → runTestProject → 写 case 状态/report artifact/result_steps → execution completed。
- **Runs 页**：列表/详情 2.5s 轮询；实测 execution 4/4 完成，详情显示 9 条 step（aiAct/aiAssert、状态、耗时）。
- **计划变更卡**：聊天“N 条测试变更待应用”，查看/拒绝/仅应用/应用并运行；composer 锁定；应用后切 Plan。
- **Gitea 工具**：`get_repo_summary/gitea_tree/gitea_read_file/gitea_search_code`；真实会话读取 README/main.go/Dockerfile 并引用源码。
- **中文**：静态 UI 与 Agent 新回复中文。
